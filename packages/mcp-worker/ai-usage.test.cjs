const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const {test} = require("node:test");
const {load} = require("../../scripts/model-audit.cjs");
const worker = load(path.join(__dirname, "src/index.ts")).default;
const {buildRegistry} = load(path.join(__dirname, "../sdk/src/index.ts"));

test("Admin controls model overrides and sees JSON, streaming, and failed calls", async t => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of ["0006_research_settings.sql", "0014_ai_usage.sql"]) {
    sqlite.exec(readFileSync(path.join(__dirname, "migrations", name), "utf8"));
  }
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      let params = [];
      return {
        bind(...values) { params = values; return this; },
        first() { return statement.get(...params) ?? null; },
        all() { return {results: statement.all(...params)}; },
        run() { return statement.run(...params); }
      };
    }
  };
  const registry = buildRegistry([{id: "gpt-4o", owned_by: "openai"}, {id: "deepseek-v4-pro", owned_by: "deepseek"}], "fixture");
  const env = {SIRAYA_METADATA: db, SIRAYA_REGISTRY: {get: async () => registry}, ADMIN_TOKEN: "admin-fixture"};
  const call = (route, init) => worker.fetch(new Request("https://worker.example" + route, init), env);
  const admin = {authorization: "Bearer admin-fixture"};
  const proposal = (feature, model) => call("/admin/ai", {
    method: "POST", headers: admin, body: new URLSearchParams({feature, model})
  });
  assert.equal((await call("/admin/ai")).status, 401);
  assert.equal((await call("/admin/ai", {headers: {authorization: "Bearer agent-fixture"}})).status, 401);
  assert.equal((await proposal("chat", "unknown")).status, 400);
  assert.equal((await proposal("chat", "gpt-4o")).status, 303);
  assert.equal((await proposal("research", "deepseek-v4-pro")).status, 303);
  assert.equal(sqlite.prepare("SELECT analysis_model FROM model_research_settings").get().analysis_model, "deepseek-v4-pro");

  t.mock.method(globalThis, "fetch", async (url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(init.headers.authorization, "Bearer agent-fixture");
    if (request.stream) {
      assert.equal(request.stream_options.include_usage, true);
      assert.equal(request.model, "gpt-4o");
      return new Response([
        'data: {"choices":[],"model":"gpt-4o-2024-08-06"}',
        'data: {"choices":[],"usage":{"prompt_tokens":14,"completion_tokens":0,"total_tokens":14}}',
        'data: [DONE]'
      ].join("\r\n\r\n") + "\r\n\r\n", {
        headers: {"content-type": "text/event-stream", "x-request-id": "stream-test"}
      });
    }
    if (url.endsWith("/responses")) return new Response("failure", {status: 429});
    assert.equal(request.model, "gpt-4o");
    return Response.json({model: "gpt-4o-2024-08-06", usage: {prompt_tokens: 7, completion_tokens: 2}});
  });
  const agent = {authorization: "Bearer agent-fixture", "content-type": "application/json"};
  const inference = name => call("/mcp", {
    method: "POST", headers: agent,
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "tools/call",
      params: {name, arguments: {request: {model: "client-model", messages: [{role: "user", content: "private prompt"}]}}}})
  });
  assert.ok((await (await inference("siraya_chat_completion")).json()).result);
  assert.equal((await (await inference("siraya_responses")).json()).error.code, -32000);
  const raw = await call("/stream/chat/completions", {
    method: "POST", headers: agent, body: JSON.stringify({model: "client-model"})
  });
  assert.match(await raw.text(), /\[DONE\]/);
  const stream = await inference("siraya_chat_completion_stream");
  assert.match(await stream.text(), /"streamed":true/);

  const logs = sqlite.prepare("SELECT * FROM ai_call_log ORDER BY id").all();
  assert.deepEqual(logs.map(row => [row.feature, row.status, row.input_tokens, row.output_tokens, row.total_tokens]), [
    ["chat", "ok", 7, 2, 9],
    ["responses", "http_error", null, null, null],
    ["chat", "ok", 14, 0, 14],
    ["chat", "ok", 14, 0, 14]
  ]);
  assert.equal(logs[0].requested_model, "gpt-4o");
  assert.equal(logs[1].requested_model, "client-model");
  assert.equal(logs[2].upstream_request_id, "stream-test");
  const page = await call("/admin/ai?feature=chat", {headers: admin});
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = await page.text();
  assert.match(html, /<body class="site-app">/);
  assert.match(html, /class="table-scroll ai-log"/);
  assert.match(html, /Inference calls/);
  assert.match(html, /stream-test/);
  assert.doesNotMatch(html, /http_error|private prompt|agent-fixture/);
  assert.equal((await proposal("chat", "")).status, 303);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM ai_model_settings").get().count, 0);
});
