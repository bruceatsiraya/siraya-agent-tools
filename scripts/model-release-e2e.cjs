const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { load } = require('./model-audit.cjs');

const directory = path.join(__dirname, '../packages/mcp-worker');
const worker = load(path.join(directory, 'src/index.ts')).default;
const { passwordRecord } = load(path.join(directory, 'src/auth.ts'));
const { buildRegistry } = load(path.join(__dirname, '../packages/sdk/src/index.ts'));
const model = 'gpt-4o-isolated-release-fixture';
const baseline = { id: 'gpt-4o-isolated-baseline', owned_by: 'openai' };
const discovered = { id: model, owned_by: 'openai' };

async function main() {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let params = [];
      return {
        bind(...args) { params = args; return this; },
        first() { return stmt.get(...params) ?? null; },
        all() { return { results: stmt.all(...params) }; },
        run() { return { meta: stmt.run(...params) }; }
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const prices = Object.fromEntries([baseline.id, model].map(id => [id, {
    checkedAt: new Date().toISOString(),
    scenarios: [{ currency: 'USD', name: 'Standard', conditions: [],
      units: [{ billingUnit: 'Input tokens', salePrice: '5', unitScale: '1000000', unit: 'tokens' }] }]
  }]));
  let origin;
  const server = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.url === '/fixture/models') {
        outgoing.setHeader('content-type', 'application/json');
        outgoing.end(JSON.stringify({ data: [baseline, discovered] }));
        return;
      }
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new Request(origin + incoming.url, {
        method: incoming.method, headers: incoming.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined
      });
      const result = await worker.fetch(request, {
        SIRAYA_METADATA: db, SIRAYA_API_KEY: 'isolated-fixture', SIRAYA_BASE_URL: origin + '/fixture',
        SIRAYA_REGISTRY: { get: async key => key === 'siraya:official-prices:v1' ? prices :
          buildRegistry([baseline, discovered], origin + '/fixture/models') }
      });
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      outgoing.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) {
      outgoing.writeHead(500).end(String(error));
    }
  });
  try {
    const password = randomBytes(24).toString('base64url');
    const record = await passwordRecord(password);
    const migrationDir = path.join(directory, 'migrations');
    for (const file of readdirSync(migrationDir).filter(name => name.endsWith('.sql')).sort()) {
      if (file === '0011_super_admin.sql') {
        for (const [username, role] of [['bruce', 'product'], ['reviewer', 'product'], ['engineering', 'technical'], ['sales', 'sales']]) {
          sqlite.prepare(`INSERT INTO admin_users
            (username,password_hash,password_salt,password_iterations,pricing_role,staff_role,created_at,updated_at)
            VALUES (?,?,?,?,?,?,datetime('now'),datetime('now'))`)
            .run(username, record.hash, record.salt, record.iterations, role === 'technical' ? 'sales' : role, role);
        }
      }
      sqlite.exec(readFileSync(path.join(migrationDir, file), 'utf8'));
    }
    sqlite.prepare('INSERT INTO model_release_baseline VALUES (1,?)').run(JSON.stringify([baseline.id]));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;

    async function call(method, pathname, status, { cookie, data } = {}) {
      const headers = { origin };
      if (cookie) headers.cookie = cookie;
      if (data) headers['content-type'] = 'application/json';
      const response = await fetch(origin + pathname, { method, headers, body: data ? JSON.stringify(data) : undefined, redirect: 'manual' });
      const body = await response.text();
      assert.equal(response.status, status, `${method} ${pathname}: ${body.slice(0, 400)}`);
      return { body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    const login = async username => (await call('POST', '/admin/auth/login', 200, { data: { username, password } })).cookie;
    const bruce = await login('bruce');
    const reviewer = await login('reviewer');
    const tech = await login('engineering');
    const sales = await login('sales');
    const profile = await call('GET', '/admin/auth/me', 200, { cookie: bruce });
    assert.equal(JSON.parse(profile.body).user.pricing_role, 'superadmin');

    const indexed = async () => JSON.parse((await call('GET', '/api/models', 200)).body).data.map(item => item.id);
    const release = (cookie, status, expected, code) => call('POST', '/admin/model-release', code,
      { cookie, data: { model, status, expected, note: 'Isolated model release validation' } });
    assert.deepEqual(await indexed(), [baseline.id]);
    await release(bruce, 'published', 'discovered', 409);
    await release(tech, 'verified', 'discovered', 200);
    await release(tech, 'published', 'verified', 403);
    await release(bruce, 'published', 'verified', 409);

    await call('POST', '/sales/public-prices', 202, { cookie: bruce, data: { items: [{ id: model, factor: 0.9 }] } });
    await call('POST', '/sales/policies/1/approve', 409, { cookie: bruce, data: {} });
    await call('POST', '/sales/policies/1/approve', 200, { cookie: reviewer, data: {} });
    await release(bruce, 'published', 'verified', 200);
    assert.ok((await indexed()).includes(model));
    assert.equal(sqlite.prepare("SELECT actor FROM model_release_events WHERE model_id=? AND status='published'").get(model).actor, 'bruce');
    const publicCatalog = await call('GET', '/model-list', 200);
    assert.match(publicCatalog.body, /data-factor="0.9" data-id="gpt-4o-isolated-release-fixture"/);
    console.log('PASS: Bruce published the verified model after independent approval of its public pricing.');

    const draft = { customer: 'Isolated test customer', days: 1, note: 'Fixture terms',
      discountReason: 'Internal usage forecast', items: [{ id: model, factor: 0.75 }] };
    const pending = await call('POST', '/sales/quotes', 202, { cookie: sales, data: draft });
    const { id } = JSON.parse(pending.body);
    await call('GET', '/quote/' + id, 404);
    await call('POST', '/sales/quotes/' + id + '/approve', 403, { cookie: sales, data: {} });
    await call('POST', '/sales/quotes/' + id + '/approve', 200, { cookie: bruce, data: {} });
    const formal = await call('GET', '/quote/' + id, 200);
    assert.match(formal.body, /Isolated test customer/);
    assert.match(formal.body, /gpt-4o-isolated-release-fixture/);
    assert.match(formal.body, />0.75</);
    assert.doesNotMatch(formal.body, /Internal usage forecast/);
    await call('DELETE', '/sales/quotes/' + id, 200, { cookie: sales });
    await call('GET', '/quote/' + id, 404);
    await release(bruce, 'retired', 'published', 200);
    assert.deepEqual(await indexed(), [baseline.id]);
    console.log('PASS: Sales requested a discount, Bruce approved it, and the anonymous customer link worked until revoked.');
  } finally {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    sqlite.close();
    console.log('Isolated server stopped and in-memory database discarded.');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
