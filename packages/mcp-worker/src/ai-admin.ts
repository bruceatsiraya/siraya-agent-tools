import type { SirayaRegistry, SirayaModelCapability } from "@siraya/agent";
import { aiFeatures, aiModelSettings, isAiFeature, type AiFeature } from "./ai-usage.js";
import { probeModelIds } from "./market-account-access.js";
import { saveResearchModel } from "./metadata.js";
import { siteSidebar, siteStyles } from "./site-shell.js";

interface AiAdminEnv {
  SIRAYA_METADATA: D1Database;
  SIRAYA_ENRICHMENT_MODEL?: string;
  MARKET_PROVIDER_ACCOUNTS?: string;
}

const escape = (value: unknown) => String(value ?? "—").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]!);

function supports(model: SirayaModelCapability, feature: AiFeature): boolean {
  switch (aiFeatures[feature].kind) {
    case "chat":
      return model.apiFormats.includes("openai_chat") &&
        ((feature !== "research" && feature !== "discovery") || model.category === "text");
    case "responses": return model.apiFormats.includes("openai_responses");
    case "image": return model.capabilityTags.includes("image_generation");
    case "video": return model.capabilityTags.includes("video_generation");
    case "probe": return false;
  }
}

function options(feature: AiFeature, env: AiAdminEnv, registry: SirayaRegistry | undefined): string[] {
  if (feature === "alibaba" || feature === "tencent") {
    return probeModelIds(env.MARKET_PROVIDER_ACCOUNTS, feature);
  }
  return (registry?.models ?? []).filter(model => supports(model, feature)).map(model => model.id).sort();
}

const features = Object.keys(aiFeatures).filter(isAiFeature);
const pageSize = 50;

export async function aiAdminPage(request: Request, env: AiAdminEnv, url: URL,
  loadRegistry: () => Promise<SirayaRegistry>): Promise<Response> {
  const db = env.SIRAYA_METADATA;
  if (request.method === "POST") {
    const form = await request.formData();
    const feature = form.get("feature");
    const model = form.get("model");
    if (typeof feature !== "string" || !isAiFeature(feature) || typeof model !== "string" || model.length > 256) {
      return new Response("Invalid AI model setting.", {status: 400});
    }
    if (model && !options(feature, env, aiFeatures[feature].kind === "probe" ? undefined : await loadRegistry().catch(() => undefined)).includes(model)) {
      return new Response("Select a model available for this feature.", {status: 400});
    }
    if (feature === "research") {
      await saveResearchModel(db, model || null);
    } else if (model) {
      await db.prepare("INSERT INTO ai_model_settings(feature,model) VALUES(?,?) ON CONFLICT(feature) DO UPDATE SET model=excluded.model")
        .bind(feature, model).run();
    } else {
      await db.prepare("DELETE FROM ai_model_settings WHERE feature=?").bind(feature).run();
    }
    return Response.redirect(new URL("/admin/ai?saved=1", url), 303);
  }
  if (request.method !== "GET") return new Response("Method not allowed.", {status: 405, headers: {Allow: "GET, POST"}});

  const before = Number(url.searchParams.get("before"));
  const cursor = Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER;
  const filter = url.searchParams.get("feature") ?? "";
  const featureFilter = isAiFeature(filter) ? filter : "";
  const query = db.prepare(`SELECT * FROM ai_call_log WHERE id < ? ${featureFilter ? "AND feature = ?" : ""} ORDER BY id DESC LIMIT ?`);
  const [registry, settings, research, log] = await Promise.all([
    loadRegistry().catch(() => undefined), aiModelSettings(db),
    db.prepare("SELECT analysis_model FROM model_research_settings WHERE id=1").first<{analysis_model: string}>(),
    query.bind(...(featureFilter ? [cursor, featureFilter, pageSize + 1] : [cursor, pageSize + 1]))
      .all<{id: number; feature: string} & Record<string, unknown>>()
  ]);
  const defaultModel = env.SIRAYA_ENRICHMENT_MODEL ?? "deepseek-v4-pro";
  const rows = log.results.slice(0, pageSize);
  const settingsRows = features.map(feature => {
    const selected = feature === "research" ? research?.analysis_model : settings.get(feature);
    const available = options(feature, env, registry);
    const defaultLabel = feature === "research" || feature === "discovery" ? "Deployment default (" + defaultModel + ")" :
      aiFeatures[feature].kind === "probe" ? "All configured probe models" : "Use the caller’s requested model";
    return `<form method="post" action="/admin/ai"><input type="hidden" name="feature" value="${feature}">
      <label for="model-${feature}">${escape(aiFeatures[feature].label)}</label>
      <select name="model" id="model-${feature}">
        <option value="">${escape(defaultLabel)}</option>
        ${selected && !available.includes(selected) ? `<option selected disabled>${escape(selected)} (unavailable)</option>` : ""}
        ${available.map(model => `<option value="${escape(model)}"${model === selected ? " selected" : ""}>${escape(model)}</option>`).join("")}
      </select><button type="submit">Save</button></form>`;
  }).join("");
  const next = new URLSearchParams({before: String(rows.at(-1)?.id ?? "")});
  if (featureFilter) next.set("feature", featureFilter);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>AI usage · SIRAYA Admin</title>
    <style>${siteStyles}
    main{padding:clamp(1rem,3vw,2.5rem);min-width:0}section{margin-block:1.5rem;padding:1rem;border:1px solid var(--line);border-radius:var(--radius-md);background:var(--panel)}
    p{color:var(--muted)}form{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap;margin:.65rem 0}
    form label{min-width:14rem}select{max-width:100%;min-width:13rem;padding:.4rem;background:var(--surface);color:var(--ink);border:1px solid var(--field-line)}
    button{padding:.45rem .9rem;background:var(--teal);color:var(--on-accent);border:0;border-radius:var(--radius-sm);cursor:pointer}
    .table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:.55rem;border-bottom:1px solid var(--line);white-space:nowrap}
    td.model{max-width:20rem;white-space:normal;overflow-wrap:anywhere}.pagination{display:flex;gap:1rem;margin-top:1rem}
    </style></head><body>${siteSidebar("/admin")}<main id="site-main"><a href="/admin">Back to administration</a>
    <h1>AI usage</h1>${url.searchParams.has("saved") ? '<p role="status">Model setting saved.</p>' : ""}
    <section><h2>Models by feature</h2>
    <p>An MCP override replaces the caller’s model for that endpoint, including streaming. Cloud verification choices are limited to the models configured for the provider accounts.</p>
    ${registry ? "" : "<p role=\"status\">The SIRAYA model catalog is temporarily unavailable.</p>"}
    ${settingsRows}</section>
    <section><h2>Inference calls</h2>
    <p>Times are in UTC. A dash indicates that the upstream did not report the value. Media charges may use other units.</p>
    <form method="get" action="/admin/ai"><label for="feature">Feature</label><select id="feature" name="feature"><option value="">All features</option>
    ${features.map(feature => `<option value="${feature}"${featureFilter === feature ? " selected" : ""}>${escape(aiFeatures[feature].label)}</option>`).join("")}
    </select><button type="submit">Filter</button></form>
    <div class="table-wrap"><table><thead><tr>${["Started (UTC)", "Feature", "Sent model", "Reported model", "Status", "HTTP", "Input", "Output", "Total", "Duration (ms)", "Upstream request ID"].map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody>
    ${rows.map(row => `<tr><td>${escape(row.started_at)}</td><td>${escape(isAiFeature(row.feature) ? aiFeatures[row.feature].label : row.feature)}</td>
      <td class="model">${escape(row.requested_model)}</td><td class="model">${escape(row.response_model)}</td>
      ${["status", "http_status", "input_tokens", "output_tokens", "total_tokens", "duration_ms", "upstream_request_id"].map(key => `<td>${escape(row[key])}</td>`).join("")}</tr>`).join("") ||
      '<tr><td colspan="11">No calls recorded.</td></tr>'}</tbody></table></div>
    <div class="pagination">${cursor < Number.MAX_SAFE_INTEGER ? `<a href="/admin/ai${featureFilter ? "?feature=" + featureFilter : ""}#feature">Newest calls</a>` : ""}
      ${log.results.length > pageSize ? `<a href="/admin/ai?${escape(next.toString())}#feature">Older calls</a>` : ""}</div>
    </section></main></body></html>`, {
    headers: {"content-type": "text/html; charset=utf-8", "cache-control": "no-store"}
  });
}
