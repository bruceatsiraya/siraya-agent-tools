export const marketClassificationModel = "deepseek-v4.1-flash";

// Register new Worker inference features here and send their requests through callAi.
export const aiFeatures = {
  chat: { label: "MCP chat completions", kind: "chat" },
  responses: { label: "MCP responses", kind: "responses" },
  image: { label: "MCP image generation", kind: "image" },
  video: { label: "MCP video generation", kind: "video" },
  research: { label: "Model metadata research", kind: "chat" },
  discovery: { label: "Market source discovery", kind: "chat" },
  classification: { label: "Market model classification", kind: "chat" },
  marketLaunch: { label: "Market launch briefs", kind: "chat" },
  alibaba: { label: "Alibaba Cloud verification", kind: "probe" },
  tencent: { label: "Tencent Cloud verification", kind: "probe" }
} as const;

export type AiFeature = keyof typeof aiFeatures;

export function isAiFeature(value: string): value is AiFeature {
  return Object.hasOwn(aiFeatures, value);
}

export async function aiModelSettings(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db.prepare("SELECT feature, model FROM ai_model_settings").all<{feature: string; model: string}>();
  return new Map(results.map(row => [row.feature, row.model]));
}

export async function configuredAiModel(db: D1Database, feature: AiFeature): Promise<string | undefined> {
  const row = await db.prepare("SELECT model FROM ai_model_settings WHERE feature = ?")
    .bind(feature).first<{model: string}>();
  return row?.model;
}

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject =>
  value && typeof value === "object" ? value as JsonObject : {};

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function identifier(value: unknown): string | null {
  return typeof value === "string" && value.length <= 256 && /^[\w./:@+~-]+$/.test(value) ? value : null;
}

export async function callAi(
  db: D1Database,
  feature: AiFeature,
  url: string,
  init: Omit<RequestInit, "body" | "method">,
  fallback: JsonObject
): Promise<Response> {
  // Research preserves its existing setting; probes may only narrow their account allowlist.
  const model = feature === "research" || aiFeatures[feature].kind === "probe"
    ? undefined : await configuredAiModel(db, feature);
  const body = model ? {...fallback, model} : fallback;
  const started = Date.now();
  let response: Response;
  let responseModel: string | null = null;
  let input: number | null = null;
  let output: number | null = null;
  let total: number | null = null;

  function observe(value: unknown) {
    const payload = object(value);
    const nested = object(payload.response);
    const usage = object(payload.usage ?? nested.usage);
    responseModel = identifier(payload.model ?? nested.model) ?? responseModel;
    input = tokenCount(usage.input_tokens ?? usage.prompt_tokens) ?? input;
    output = tokenCount(usage.output_tokens ?? usage.completion_tokens) ?? output;
    total = tokenCount(usage.total_tokens) ?? total;
  }

  async function log(status: string, upstream?: Response) {
    try {
      await db.prepare(`INSERT INTO ai_call_log
        (started_at,feature,requested_model,response_model,status,http_status,duration_ms,input_tokens,output_tokens,total_tokens,upstream_request_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(new Date(started).toISOString(), feature, identifier(body.model), responseModel, status,
          upstream?.status ?? null, Date.now() - started, input, output,
          total ?? (input !== null && output !== null ? input + output : null),
          identifier(upstream?.headers.get("x-request-id") ?? upstream?.headers.get("request-id"))).run();
    } catch {
      console.error("AI usage record could not be saved", feature);
    }
  }

  try {
    response = await fetch(url, { ...init, method: "POST", body: JSON.stringify(body) });
  } catch (error) {
    await log("network_error");
    throw error;
  }

  if (!response.ok) {
    await log("http_error", response);
    return response;
  }

  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    if (response.body) {
      try { observe(await response.clone().json()); } catch { /* Usage is unavailable. */ }
    }
    await log("ok", response);
    return response;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let streamStatus = "ok";
  let terminal = false;
  let logged = false;
  async function finish(status: string) {
    if (logged) return;
    logged = true;
    await log(status, response);
  }

  function observeFrames(chunk: string, end = false) {
    const frames = (buffer + chunk).split(/\r?\n\r?\n/);
    buffer = end ? "" : (frames.pop() ?? "");
    if (buffer.length > 1_048_576) buffer = "";
    for (const frame of frames) {
      const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart()).join("\n");
      if (!data) continue;
      if (data === "[DONE]") {
        terminal = true;
        continue;
      }
      try {
        const payload = object(JSON.parse(data));
        observe(payload);
        if (payload.error || payload.type === "error" || payload.type === "response.failed") streamStatus = "stream_error";
      } catch { /* Forward unfamiliar SSE frames as received. */ }
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) {
          observeFrames(decoder.decode(), true);
          await finish(streamStatus);
          controller.close();
          return;
        }
        observeFrames(decoder.decode(chunk.value, {stream: true}));
        if (terminal) await finish(streamStatus);
        controller.enqueue(chunk.value);
      } catch (error) {
        await finish("stream_error");
        controller.error(error);
      }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { await finish("cancelled"); }
    }
  });

  return new Response(stream, {status: response.status, statusText: response.statusText, headers: response.headers});
}

export function agentAiFeature(path: string): AiFeature {
  switch (path) {
    case "/chat/completions": return "chat";
    case "/responses": return "responses";
    case "/images/generations": return "image";
    case "/videos/generations": return "video";
    default: throw new Error("Unregistered AI inference endpoint");
  }
}

export async function callAgentAi(
  db: D1Database,
  baseUrl: string,
  path: string,
  apiKey: string,
  body: JsonObject
): Promise<Response> {
  const feature = agentAiFeature(path);
  const request = feature === "chat" && body.stream === true && body.stream_options !== null
    ? {...body, stream_options: {include_usage: true, ...object(body.stream_options)}} : body;
  return callAi(db, feature, baseUrl + path, {
    headers: {
      authorization: "Bearer " + apiKey,
      "content-type": "application/json",
      ...(body.stream === true ? {accept: "text/event-stream"} : {})
    }
  }, request);
}
