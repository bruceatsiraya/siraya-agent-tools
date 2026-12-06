import { canManageModels, canManagePricing, canOperateModels, type AdminIdentity } from "./auth.js";
import { siteSidebar, siteStyles } from "./site-shell.js";
import type { modelListRows } from "./model-list.js";

type Rows = Awaited<ReturnType<typeof modelListRows>>;
type ReleaseStatus = "verified" | "published" | "paused" | "retired";
type Release = { model_id: string; status: ReleaseStatus };
type PriceItem = { id: string; factor: number; kind: "floor" | "public" | "default" };
type Policy = {
  id: number; items_json: string; effective_at: string; created_by: string;
  status: string; reviewed_by: string | null; review_note: string | null;
};

export const escapeText = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export async function latestReleases(db: D1Database) {
  const { results } = await db.prepare(`SELECT model_id, status FROM model_release_events
    WHERE id IN (SELECT MAX(id) FROM model_release_events GROUP BY model_id)`).all<Release>();
  return new Map(results.map(row => [row.model_id, row.status]));
}

export async function existingModels(db: D1Database, initialIds: string[] = []) {
  const read = () => db.prepare("SELECT model_ids FROM model_release_baseline WHERE singleton=1")
    .first<{model_ids: string}>();
  const existing = await read();
  if (existing) return new Set(JSON.parse(existing.model_ids) as string[]);
  if (!initialIds.length) return new Set<string>();
  await db.prepare("INSERT OR IGNORE INTO model_release_baseline VALUES (1,?)")
    .bind(JSON.stringify(initialIds)).run();
  return new Set(JSON.parse((await read())!.model_ids) as string[]);
}

export function isPublished(id: string, releases: Map<string, ReleaseStatus>, legacy: Set<string>) {
  return releases.has(id) ? releases.get(id) === "published" : legacy.has(id);
}

export async function priceSettings(db: D1Database) {
  const { results: floors } = await db.prepare("SELECT model_id, factor FROM sales_floors").all<{model_id: string; factor: number}>();
  const { results: policies } = await db.prepare(`SELECT items_json FROM price_policies
    WHERE status='approved' AND effective_at<=? ORDER BY effective_at, id`)
    .bind(new Date().toISOString()).all<Policy>();
  const floor = new Map(floors.map(item => [item.model_id, item.factor]));
  const publicPrice = new Map<string, number>();
  const salesDefault = new Map<string, number>();
  for (const policy of policies) {
    for (const item of JSON.parse(policy.items_json) as PriceItem[]) {
      (item.kind === "public" ? publicPrice : item.kind === "default" ? salesDefault : floor).set(item.id, item.factor);
    }
  }
  return { floor, publicPrice, salesDefault };
}

export async function visibleRows(db: D1Database, rows: Rows, includePrivate = false): Promise<Rows> {
  const [releases, prices, legacy] = await Promise.all([latestReleases(db), priceSettings(db), existingModels(db)]);
  return rows.filter(row => {
    return includePrivate || isPublished(String(row.cells[3]), releases, legacy);
  }).map(row => {
    const factor = prices.publicPrice.get(String(row.cells[3]));
    if (factor === undefined) return row;
    const cells = [...row.cells];
    cells[4] = factor;
    return { ...row, cells };
  });
}

export async function modelReleaseRoute(request: Request, db: D1Database, identity: AdminIdentity, rows: Rows) {
  if (!canManageModels(identity)) return Response.json({ error: "model_management_required" }, { status: 403 });
  const technical = canOperateModels(identity);
  const releases = await latestReleases(db);
  const legacy = await existingModels(db);
  if (request.method === "POST") {
    const input = await request.json().catch(() => null) as Record<string, unknown> | null;
    const { model, status, expected, note } = input ?? {};
    const row = rows.find(row => row.cells[3] === model);
    if (typeof model !== "string" || !row || typeof note !== "string" || !note.trim() || note.length > 1000) {
      return Response.json({ error: "Select a model and provide verification or release notes." }, { status: 400 });
    }
    const current = releases.get(model) ?? (legacy.has(model) ? "legacy" : "discovered");
    const allowed = ((status === "verified" || status === "paused") && technical) ||
      ((status === "published" || status === "retired") && canManagePricing(identity));
    if (!allowed) return Response.json({ error: "release_permission_required" }, { status: 403 });
    if (expected !== current || (status === "published" && current !== "verified") ||
        (status === "verified" && current === "published")) {
      return Response.json({ error: "The model status changed or this transition requires verification first." }, { status: 409 });
    }
    if (status === "published" && (!row.officialPrice ||
        (!legacy.has(model) && !(await priceSettings(db)).publicPrice.has(model)))) {
      return Response.json({ error: "An official billing price and an effective public pricing policy are required before publication." }, { status: 409 });
    }
    const result = await db.prepare(`INSERT INTO model_release_events (model_id,status,note,actor,created_at)
      SELECT ?,?,?,?,? WHERE COALESCE((SELECT status FROM model_release_events WHERE model_id=? ORDER BY id DESC LIMIT 1),?)=?`)
      .bind(model, status, note.trim(), identity.username, new Date().toISOString(), model, legacy.has(model) ? "legacy" : "discovered", current).run();
    return result.meta.changes ? Response.json({ ok: true }) : Response.json({ error: "Reload the model list." }, { status: 409 });
  }
  if (request.method !== "GET") return new Response(null, { status: 405 });
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Model release</title>
    <style>${siteStyles} form{display:grid;max-width:36rem;gap:12px}label{display:grid;gap:4px}input,select,button{font:inherit}</style>
    <body class="site-app">${siteSidebar("/admin")}<main id="site-main"><h1>Model release</h1>
    <form id="release"><label>Model<select name="model" required>${rows.map(row => {
      const id = String(row.cells[3]);
      const status = releases.get(id) ?? (legacy.has(id) ? "legacy" : "discovered");
      return `<option data-status="${status}" value="${escapeText(id)}">${escapeText(id)} · ${status}</option>`;
    }).join("")}</select></label><label>Action<select name="status">
    ${technical ? '<option value="verified">Record verification</option><option value="paused">Pause supply</option>' : ""}
    ${canManagePricing(identity) ? '<option value="published">Publish verified model</option><option value="retired">Retire model</option>' : ""}
    </select></label><label>Notes<input name="note" required maxlength="1000"></label>
    <button>Save</button><p id="feedback" role="status"></p></form></main>
    <script>document.querySelector('form').onsubmit=async event=>{
      event.preventDefault();const form=event.currentTarget;
      const body=Object.fromEntries(new FormData(form));body.expected=form.elements.model.selectedOptions[0].dataset.status;
      try{const response=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      if(response.ok) location.reload(); else document.querySelector('#feedback').textContent=(await response.json()).error;}
      catch{document.querySelector('#feedback').textContent='Could not save the model status.'}
    }</script></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function reviewPricePolicy(db: D1Database, id: string, actor: string, status: "approved" | "returned", note: string) {
  const now = new Date().toISOString();
  return db.prepare(`UPDATE price_policies SET status=?,reviewed_by=?,reviewed_at=?,review_note=?
    WHERE id=? AND status='pending' AND created_by<>?`).bind(status, actor, now, note, id, actor).run();
}

export async function pricePolicyList(db: D1Database) {
  return (await db.prepare("SELECT * FROM price_policies ORDER BY id DESC LIMIT 50").all<Policy>()).results;
}
