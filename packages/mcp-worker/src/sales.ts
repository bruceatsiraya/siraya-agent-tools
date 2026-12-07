import { priceSummary } from './siraya-prices.js';
import { salesEditor, salesEditorScript, salesEditorStyles } from './sales-editor.js';
import { siteSidebar, siteStyles } from "./site-shell.js";
import { authenticateAdmin, type AuthEnv } from './auth.js';
import { correctQuoteIdentity, headers, type Cell, type modelListRows } from './model-list.js';
import { pricePolicyList, priceSettings, reviewPricePolicy } from './release.js';
import { pricingGroups } from './pricing-groups.js';
type Rows = Awaited<ReturnType<typeof modelListRows>>;
interface Template {
  id:number; name:string; display_name:string; version:number; description:string; items_json:string; retired:number;
  author:string; published_at:string|null; operation:string|null; restored_from_id:number|null;
  retired_by?:string|null; retired_at?:string|null;
}
const latestTemplate = 't.version=(SELECT MAX(version) FROM sales_templates WHERE name=t.name)';
type TemplateItem = {id:string;factor:number};
const pricingTabs = (product:boolean, active:string) => {
  const tabs = [['workbench','/sales','Pricing workbench'],['history','/sales?view=history','Quote history']];
  if (product) tabs.push(['defaults','/sales/defaults','Default quote prices'],['floors','/sales/floors','Sales Floor'],
    ['templates','/sales/templates','Custom quote templates'],['policies','/sales?view=policies','Price policy approvals']);
  return `<nav class="pricing-tabs" aria-label="Pricing management">${tabs.map(([id,href,label])=>
    `<a href="${href}" data-pricing-tab="${id}"${active===id?' aria-current="page"':''}>${label}</a>`).join('')}</nav>`;
};
const pricingGroupStyles = `
  body.site-app #site-main{max-width:none;padding:16px 22px 36px;font-size:var(--fs-14);line-height:1.4;min-width:0}
  #site-main h1{font-size:22px;margin:0 0 10px}
  #site-main h2{font-size:var(--fs-17);margin:10px 0}
  #site-main section{padding:12px;margin:10px 0;border-radius:var(--radius-md)}
  #site-main .tools{gap:8px}
  #site-main :is(input,select,button):not([type=checkbox]){font-size:var(--fs-13);min-height:30px;padding:5px 8px;border-radius:var(--radius-sm)}
  #site-main :is(td,th){padding:4px 8px;font-size:var(--fs-13);line-height:1.25}
  #site-main th{height:30px;z-index:1}
  #site-main td{height:38px}
  #site-main .scroll{border:1px solid var(--line);border-radius:var(--radius-sm);margin:8px 0}
  #site-main .pricing-tabs{gap:6px;border-bottom:1px solid var(--line);margin-bottom:20px;flex-wrap:nowrap;overflow-x:auto}
  .pricing-tabs a{padding:8px 12px;text-decoration:none;border-bottom:2px solid transparent}
  .pricing-tabs a[aria-current]{border-color:var(--teal);font-weight:700;color:var(--ink)}
  .pricing-tabs a{white-space:nowrap}
  .pricing-panel-heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px}
  #site-main .pricing-panel-heading h2{margin:0}
  .pricing-groups .tools{margin:8px 0}
  .pricing-groups [type=search]{width:min(100%,240px)}
  .pricing-count{margin-left:auto}
  .pricing-inline{display:inline-flex;align-items:center;gap:6px}
  .pricing-inline input{width:16px;height:16px;margin:0}
  .pricing-table{max-height:65vh}
  .pricing-table table{min-width:580px}
  .pricing-table .pricing-group{background:var(--raised)}
  #site-main .pricing-table .level-2 button[data-toggle]{margin-left:20px}
  #site-main .pricing-table td.model-name{padding-left:48px}
  .pricing-table td small{display:inline;margin-left:8px;font-size:var(--fs-11)}
  .pricing-table .pricing-group td[data-group-info],.pricing-table .pricing-model td:nth-last-child(2){color:var(--muted)}
  .pricing-table :is(.group-factor,.factor){width:82px}
  .pricing-groups [data-group-status]:empty{display:none}
  @media(max-width:1000px){body.site-app #site-main{padding:12px}.pricing-count{margin-left:0}}
`;
interface Quote { version:number; status:string; created_by:string; owner:string; series_id:string; validity_days:number; issued_at:string|null; template_id:number|null; id: string; customer: string; created_at: string; expires_at: string; revoked: number; note: string; rows_json: string; discount_reason: string | null; review_note: string | null; pricing_snapshot: string | null }
const expiresAfter = (date: Date, days: number) => new Date(date.getTime() + days * 86400000).toISOString();
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {status, headers:{'content-type':'application/json','cache-control':'no-store'}});
export function validateQuote(input: unknown, rows: Rows, maxModels = 500) {
  const b = input as {customer?: unknown; days?: unknown; note?: unknown; items?: unknown};
  if (!b || typeof b.customer !== 'string' || !b.customer.trim() || b.customer.length > 120 || typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > 365 || typeof b.note !== 'string' || b.note.length > 2000 || !Array.isArray(b.items) || !b.items.length || b.items.length > maxModels) throw new Error('Enter a customer name, a validity of 1–365 days, and at least one model.');
  const byId = new Map(rows.map(r => [String(r.cells[3]), r.officialPrice ? [...r.cells,priceSummary(r.officialPrice)] : r.cells])); const seen = new Set<string>();
  const cells = b.items.map((item: {id?: unknown; factor?: unknown}) => {
    if (!item || typeof item.id !== 'string' || seen.has(item.id) || !byId.has(item.id) || typeof item.factor !== 'number' || !Number.isFinite(item.factor) || item.factor < 0 || item.factor > 1) throw new Error('Invalid model or discount. Discount factors must be between 0 and 1.');
    seen.add(item.id); const c = [...byId.get(item.id)!]; c[0] = seen.size; c[4] = item.factor; return c;
  });
  return {customer:b.customer.trim(), days:b.days, note:b.note.trim(), cells};
}
function pricingSnapshot(cells: Cell[][], rows: Rows, limits: Record<string, number>) {
  const byId = new Map(rows.map(row => [row.cells[3], row]));
  return JSON.stringify(cells.map(item => {
    const row = byId.get(item[3]);
    const factor = row?.cells[4] ?? 1;
    return [item[3], factor, limits[String(item[3])] ?? factor];
  }));
}

export async function salesRoute(request: Request, env: AuthEnv, loadCatalogRows: (includePrivate?: boolean) => Promise<Rows>): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/quote/')) {
    if (request.method !== 'GET') return json({error:'method_not_allowed'},405);
    const id = url.pathname.split('/')[2];
    if (!/^[a-f0-9]{48}$/.test(id ?? '')) return page('Quote unavailable','<p>Invalid link.</p>',404);
    const q = await env.SIRAYA_METADATA.prepare('SELECT * FROM sales_quotes WHERE id = ?').bind(id).first<Quote>();
    if (!q || (q.status && q.status !== "issued") || q.revoked || q.expires_at <= new Date().toISOString()) return page('Quote unavailable','<p>This quote has expired, been revoked, or does not exist. Contact your sales representative.</p>',404);
    const cells = (JSON.parse(q.rows_json) as Cell[][]).map(correctQuoteIdentity);
    return page(q.customer+' — Customer quote', `<div class="tag">Your model proposal</div><h1 data-no-translate>${esc(q.customer)}</h1><p>v${q.version ?? 1} · Quoted ${esc((q.issued_at ?? q.created_at).slice(0,10))} · Valid until ${esc(q.expires_at.slice(0,10))} UTC</p><section><h2>Your model quote</h2><p>A factor of 0.8 means 80% of list price. The billing basis is subject to mutual agreement.</p>${table(headers,cells)}</section>${q.note ? `<section><h2>Quote notes</h2><p data-no-translate style="white-space:pre-wrap">${esc(q.note)}</p></section>` : ''}<button onclick="window.print()">Print / Save as PDF</button><p>Anyone with this link can view the quote. Keep it private.</p>`);
  }
  const identity = await authenticateAdmin(request, env);
  if (!identity) return request.method === 'GET' && url.pathname === '/sales' ? Response.redirect(url.origin+'/admin',302) : json({error:'unauthorized'},401);
  if (request.method !== 'GET' && identity.method === 'session' && request.headers.get('origin') !== url.origin) return json({error:'invalid_origin'},403);
  const db=env.SIRAYA_METADATA;
  const superAdmin = identity.pricing_role === 'superadmin';
  const product = identity.pricing_role === 'product' || superAdmin;
  const canQuote = identity.pricing_role === 'sales' || superAdmin;
  const canViewAll = product || identity.can_manage_accounts === 1;
  if (!canViewAll && !canQuote) return json({error:'sales_or_pm_required'},403);
  const settings = priceSettings(db);
  const floors = async () => Object.fromEntries((await settings).floor);
  const loadRows = async (includePrivate = false) => {
    const [rows, { salesDefault }] = await Promise.all([loadCatalogRows(includePrivate), settings]);
    return rows.map(row => {
      const factor = salesDefault.get(String(row.cells[3]));
      if (factor === undefined) return row;
      const cells = [...row.cells];
      cells[4] = factor;
      return {...row,cells};
    });
  };
  if (request.method === 'GET' && ['/sales/defaults','/sales/floors'].includes(url.pathname)) {
    if (!product) return json({error:'PM approval access required'},403);
    const [rows, prices] = await Promise.all([loadRows(true), settings]);
    return page('Pricing management', priceManagement(rows, prices, url.pathname === '/sales/defaults',url.searchParams.has('published')));
  }
  if (url.pathname === '/sales/templates' && request.method === 'GET') {
    if (!product) return json({error:'PM account required'},403);
    const {results} = await db.prepare(`SELECT * FROM sales_templates t WHERE ${latestTemplate} ORDER BY display_name`).all<Template>();
    const edit = url.searchParams.get('edit');
    const template = results.find(t=>String(t.id)===edit);
    if (edit !== null && !template) return json({error:'Open the latest template version to edit it.'},404);
    const historyId = url.searchParams.get('history');
    const history = historyId === null ? [] : (await db.prepare(`SELECT t.*,r.actor AS retired_by,r.retired_at
      FROM sales_templates t LEFT JOIN sales_template_retirements r ON r.template_id=t.id
      WHERE t.name=(SELECT name FROM sales_templates WHERE id=?) ORDER BY t.version DESC`).bind(historyId).all<Template>()).results;
    if (historyId !== null && !history.length) return json({error:'Template history not found.'},404);
    const previewId = url.searchParams.get('preview');
    const preview = history.slice(1).find(t=>String(t.id)===previewId);
    if (previewId !== null && !preview) return json({error:'Select an older version from this template’s history.'},404);
    const compareId = url.searchParams.get('compare');
    const compareIndex = history.findIndex(t=>String(t.id)===compareId);
    const compare = history[compareIndex];
    const previous = compareIndex < 0 ? undefined : history[compareIndex+1];
    if (compareId !== null && (!compare || !previous)) return json({error:'Select a version with a previous publication.'},404);
    const editing = !!template || url.searchParams.get('new') === '1';
    const rows = editing || preview || compare ? await loadRows() : [];
    return page('Pricing management', templateManagement(results, rows, template, history, editing, preview,
      compare && previous ? {compare,previous} : undefined));
  }
  const restoreTemplate = url.pathname.match(/^\/sales\/templates\/(\d+)\/restore$/);
  if (request.method === 'POST' && restoreTemplate) {
    if (!product) return json({error:'PM account required'},403);
    const body = await request.json().catch(() => null) as {expectedId?:number;expectedName?:string}|null;
    const sourceId = Number(restoreTemplate[1]);
    if (!Number.isSafeInteger(sourceId) || sourceId < 1 || !body ||
        typeof body.expectedId !== 'number' || !Number.isSafeInteger(body.expectedId) || body.expectedId < 1 ||
        (body.expectedName !== undefined && typeof body.expectedName !== 'string')) {
      return json({error:'Select a valid historical version and reload the template history.'},400);
    }
    const restored = await db.prepare(`WITH candidate AS (
      SELECT old.name,t.version+1 AS version,
        CASE WHEN EXISTS (SELECT 1 FROM sales_templates other
          WHERE other.name<>t.name AND other.display_name=old.display_name
            AND other.version=(SELECT MAX(version) FROM sales_templates WHERE name=other.name))
          THEN t.display_name ELSE old.display_name END AS display_name,
        old.items_json,old.description
      FROM sales_templates old JOIN sales_templates t ON t.name=old.name
      WHERE old.id=? AND t.id=? AND old.version<t.version AND ${latestTemplate}
      )
      INSERT INTO sales_templates(name,version,display_name,items_json,author,description,published_at,operation,restored_from_id)
      SELECT name,version,display_name,items_json,?,description,?,'restored',? FROM candidate
      WHERE (? IS NULL OR display_name=?)
      RETURNING id,version,display_name`)
      .bind(sourceId,body.expectedId,identity.username,new Date().toISOString(),sourceId,body.expectedName??null,body.expectedName??null)
      .first<{id:number;version:number;display_name:string}>();
    if (!restored) return json({error:'The template changed or the source is not an older version. Open the preview again.'},409);
    return json(restored,201);
  }
  const policyReview = url.pathname.match(/^\/sales\/policies\/(\d+)\/(approve|return)$/);
  if (request.method === 'POST' && policyReview) {
    if (!product || identity.method !== 'session') return json({error:'PM account required'},403);
    const body = await request.json().catch(() => null) as {note?: unknown} | null;
    const approved = policyReview[2] === 'approve';
    const note = typeof body?.note === 'string' ? body.note.trim() : '';
    if ((!approved && !note) || note.length > 2000) return json({error:'Enter a reason up to 2000 characters'},400);
    const result = await reviewPricePolicy(db, policyReview[1], identity.username, approved ? 'approved' : 'returned', note);
    return result.meta.changes ? json({ok:true}) : json({error:'Review requires another PM and a pending proposal'},409);
  }
  if(request.method==='POST' && ['/sales/templates','/sales/floors','/sales/defaults','/sales/public-prices','/sales/retire'].includes(url.pathname)){
    if(!product) return json({error:'PM approval access required'},403);
    try{
      const body=await request.json() as {name:string;description?:string;items:unknown;id:number;expectedId?:number|null;effectiveAt?: string};
      if(url.pathname==='/sales/retire') {
        const eligible = `id=? AND retired=0 AND ${latestTemplate}`;
        const [,result] = await db.batch([
          db.prepare(`INSERT INTO sales_template_retirements(template_id,actor,retired_at)
            SELECT id,?,? FROM sales_templates t WHERE ${eligible}`).bind(identity.username,new Date().toISOString(),body.id),
          db.prepare(`UPDATE sales_templates AS t SET retired=1 WHERE ${eligible}`).bind(body.id)
        ]);
        if (!result.meta.changes) return json({error:'The template changed. Reload and try again.'},409);
      }
      else {
        const rows=await loadRows(url.pathname !== '/sales/templates');
        const directPricing = url.pathname === '/sales/defaults' || url.pathname === '/sales/floors';
        const items=validateQuote({customer:'Configure',days:1,note:'',items:body.items},rows,directPricing?rows.length:500)
          .cells.map(c=>({id:String(c[3]),factor:Number(c[4])}));
        if(url.pathname==='/sales/templates'){
          const name=body.name.trim();
          if(!name || name.length>100) throw Error('Enter a template name (up to 100 characters)');
          const description = body.description?.trim() ?? '';
          if (description.length > 500) throw Error('Use a template description of up to 500 characters.');
          if (body.expectedId != null && (!Number.isSafeInteger(body.expectedId) || body.expectedId < 1)) {
            throw Error('Select a valid template version.');
          }
          const result = await db.prepare(`WITH input(display_name,items_json,description) AS (VALUES (?,?,?)),
            current_versions AS (
              SELECT t.id,t.name,t.display_name,t.version,t.items_json,t.description FROM sales_templates t WHERE ${latestTemplate}
            ), target AS (
              SELECT * FROM current_versions WHERE id=? OR (?=1 AND display_name=?)
            )
            INSERT INTO sales_templates(name,version,display_name,items_json,author,description,published_at,operation)
            SELECT COALESCE(target.name,?),COALESCE(target.version,0)+1,input.display_name,input.items_json,?,input.description,?,
              CASE WHEN target.id IS NULL THEN 'created'
                WHEN target.display_name=input.display_name THEN 'edited'
                WHEN target.description<>input.description OR json_array_length(target.items_json)<>json_array_length(input.items_json)
                  OR EXISTS(SELECT json_extract(value,'$.id'),json_extract(value,'$.factor') FROM json_each(target.items_json)
                    EXCEPT SELECT json_extract(value,'$.id'),json_extract(value,'$.factor') FROM json_each(input.items_json))
                  THEN 'renamed_and_edited'
                ELSE 'renamed' END
            FROM input LEFT JOIN target ON 1=1
            WHERE (? IS NULL OR target.id IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM current_versions WHERE display_name=? AND id<>COALESCE(target.id,0))`)
            .bind(name,JSON.stringify(items),description,body.expectedId??null,Number(body.expectedId===undefined),name,
              crypto.randomUUID(),identity.username,new Date().toISOString(),body.expectedId??null,name).run();
          if (!result.meta.changes) return json({error:'The template name already exists or its version changed. Reload the template list.'},409);
        }else{
          const kind = url.pathname === '/sales/floors' ? 'floor' : url.pathname === '/sales/defaults' ? 'default' : 'public';
          const now = new Date().toISOString();
          if (kind !== 'public') {
            await db.prepare(`INSERT INTO price_policies(items_json,effective_at,created_by,created_at,status,reviewed_by,reviewed_at)
              VALUES(?,?,?,?,'approved',?,?)`)
              .bind(JSON.stringify(items.map(item=>({...item,kind}))),now,identity.username,now,identity.username,now).run();
            return json({status:'published'},201);
          }
          const effective = body.effectiveAt ? new Date(body.effectiveAt) : new Date();
          if (!Number.isFinite(effective.getTime()) || (body.effectiveAt && !body.effectiveAt.endsWith('Z'))) {
            throw Error('Enter an effective date as a UTC timestamp.');
          }
          if (items.some(item => item.factor === 0)) throw Error('Public prices must be greater than zero.');
          await db.prepare('INSERT INTO price_policies(items_json,effective_at,created_by,created_at) VALUES(?,?,?,?)')
            .bind(JSON.stringify(items.map(item => ({...item,kind}))),effective.toISOString(),identity.username,new Date().toISOString()).run();
          return json({status:'pending'},202);
        }
      }
      return json({ok:true});
    }catch(e){return json({error:e instanceof Error?e.message:'Invalid settings'},400)}
  }
  const action=url.pathname.match(/^\/sales\/quotes\/([a-f0-9]{48})\/(approve|return|revise|contract)$/);
  if(action){
    const q=await db.prepare('SELECT * FROM sales_quotes WHERE id=?').bind(action[1]).first<Quote>();
    if(!q || (!canViewAll && q.owner!==identity.username)) return json({error:'Quote not found'},404);
    if(action[2]==='revise' && request.method==='GET' && canQuote && (superAdmin || q.owner===identity.username)) return json({customer:q.customer,note:q.note,days:q.validity_days,items:(JSON.parse(q.rows_json) as Cell[][]).map(c=>({id:c[3],factor:c[4]})),templateId:q.template_id,discountReason:q.discount_reason});
    if (action[2] === 'contract') {
      if (request.method === 'POST' && canQuote && (superAdmin || q.owner === identity.username)) {
        const now = new Date().toISOString();
        const result = await db.prepare(`INSERT INTO sales_contracts(quote_id,created_by,created_at,snapshot_json)
          SELECT id,?,?,? FROM sales_quotes WHERE id=? AND status='issued' AND revoked=0 AND expires_at>?
          ON CONFLICT(quote_id) DO NOTHING`).bind(identity.username,now,JSON.stringify(q),q.id,now).run();
        if (!result.meta.changes && !await db.prepare('SELECT quote_id FROM sales_contracts WHERE quote_id=?').bind(q.id).first()) {
          return json({error:'Select an active quote version.'},409);
        }
        return json({url:url.pathname});
      }
      if (request.method === 'GET') {
        const contract = await db.prepare('SELECT * FROM sales_contracts WHERE quote_id=?').bind(q.id)
          .first<{created_at:string;created_by:string;snapshot_json:string}>();
        if (!contract) return json({error:'Contract record not found'},404);
        const source = JSON.parse(contract.snapshot_json) as Quote;
        return page('Contract record', `<h1>${esc(source.customer)}</h1><p>Quote v${source.version} · ${esc(source.id)}</p><p>Created ${esc(contract.created_at)} by ${esc(contract.created_by)}</p>${table(headers,JSON.parse(source.rows_json))}<p style="white-space:pre-wrap">${esc(source.note)}</p><button onclick="window.print()">Print / Save as PDF</button>`);
      }
    }
    if(action[2]==='return' && product && request.method==='POST'){
      if (q.created_by === identity.username) return json({error:'A different account must review this quote'},403);
      const body = await request.json().catch(() => null) as {note?: unknown} | null;
      const note = typeof body?.note === 'string' ? body.note.trim() : '';
      if (!note || note.length > 2000) return json({error:'Enter a return reason up to 2000 characters'},400);
      const result = await db.prepare("UPDATE sales_quotes SET status='returned',review_note=?,approved_by=?,approved_at=? WHERE id=? AND status='pending' AND revoked=0")
        .bind(note,identity.username,new Date().toISOString(),q.id).run();
      return result.meta.changes?json({ok:true}):json({error:'This version changed'},409);
    }
    if(action[2]==='approve' && product && request.method==='POST'){
      const now=new Date().toISOString();
      if (q.created_by === identity.username) return json({error:'A different account must review this quote'},403);
      const rows = await loadRows();
      const quoted = JSON.parse(q.rows_json) as Cell[][];
      const available = new Map(rows.map(row => [row.cells[3],row]));
      if ((q.pricing_snapshot && q.pricing_snapshot !== pricingSnapshot(quoted, rows, await floors())) || quoted.some(cells => {
        const row = available.get(cells[3]);
        return !row || (row.officialPrice ? priceSummary(row.officialPrice) : undefined) !== cells[headers.length];
      })) return json({error:'Model availability or billing changed. Return this version for revision.'},409);
      const result=await db.prepare("UPDATE sales_quotes SET status='issued',approved_by=?,approved_at=?,issued_at=?,expires_at=? WHERE id=? AND status='pending' AND revoked=0")
        .bind(identity.username,now,now,expiresAfter(new Date(now),q.validity_days),q.id).run();
      return result.meta.changes?json({ok:true}):json({error:'This version changed'},409);
    }
    return json({error:'PM approval access required'},403);
  }
  if (url.pathname === '/sales' && request.method === 'GET') {
    const view = url.searchParams.get('view');
    const active = view==='policies' && product ? 'policies' :
      view==='history' || ['q','status','page'].some(key=>url.searchParams.has(key)) ? 'history' : 'workbench';
    const pricingMode = product && (!canQuote || url.searchParams.get('mode') === 'pricing');
    const rows = await loadRows(pricingMode);
    const search = (url.searchParams.get('q') ?? '').trim().slice(0,120);
    const statusFilter = url.searchParams.get('status') ?? '';
    const pageNumber = Math.min(1_000_000, Math.max(1, parseInt(url.searchParams.get('page') ?? '', 10) || 1));
    const pageSize = 50;
    const saved = await db.prepare(`SELECT q.*, t.display_name AS template_name, t.version AS template_version, c.quote_id AS contract_id
      FROM sales_quotes q LEFT JOIN sales_templates t ON t.id=q.template_id LEFT JOIN sales_contracts c ON c.quote_id=q.id
      WHERE (? OR q.owner=?) AND (instr(lower(q.customer),lower(?))>0 OR instr(lower(q.owner),lower(?))>0 OR instr(q.series_id,?)>0)
      AND (?='' OR (q.status=? AND q.revoked=0) OR (?='revoked' AND q.revoked=1))
      ORDER BY q.created_at DESC,q.id DESC LIMIT ? OFFSET ?`)
      .bind(Number(canViewAll),identity.username,search,search,search,statusFilter,statusFilter,statusFilter,pageSize+1,(pageNumber-1)*pageSize)
      .all<Quote & {template_name:string|null;template_version:number|null;contract_id:string|null}>();
    const templates=(await db.prepare(`SELECT id,display_name AS name,version,items_json,description FROM sales_templates t WHERE retired=0 AND ${latestTemplate} ORDER BY display_name`)
      .all<{id:number;name:string;version:number;items_json:string;description:string}>()).results;
    const policies = product ? await pricePolicyList(db) : [];
    const policyPanel = product ? `<section id="price-policy-approvals"><h2>Price policy approvals</h2><div class="scroll"><table><thead><tr><th>Proposal</th><th>Effective UTC</th><th>Status</th><th>Review</th></tr></thead><tbody>${policies.map(policy =>
      `<tr><td>#${policy.id} · ${esc(policy.created_by)}<details><summary>Proposed factors</summary><pre>${esc(JSON.stringify(JSON.parse(policy.items_json), null, 2))}</pre></details></td>
      <td>${esc(policy.effective_at)}</td><td>${esc(policy.status)} ${esc(policy.reviewed_by)} ${esc(policy.review_note)}</td>
      <td>${policy.status === 'pending' && policy.created_by !== identity.username ? `<button data-policy-approve="${policy.id}">Approve</button> <button data-policy-return="${policy.id}">Return</button>` : ''}</td></tr>`).join('')}</tbody></table></div></section>` : '';
    const history = saved.results.slice(0,pageSize).map(q => {
      const live = !q.revoked && q.status === 'issued' && q.expires_at > new Date().toISOString();
      const canEdit = canQuote && !pricingMode && (superAdmin || q.owner===identity.username);
      const status = q.revoked ? 'Revoked' : ({pending:'Awaiting approval',returned:'Returned',issued:live?'Active':'Expired',draft:'Draft'})[q.status] ?? q.status;
      const cells = JSON.parse(q.rows_json) as Cell[][];
      const submittedFloors = new Map((JSON.parse(q.pricing_snapshot ?? '[]') as [Cell,number,number][]).map(([id,,floor])=>[id,floor]));
      const exceptions = cells.filter(c=>Number(c[4])===0 || Number(c[4])<(submittedFloors.get(c[3]) ?? 0));
      return `<tr><td data-no-translate>${esc(q.customer)} · v${q.version}<br><a href="?q=${encodeURIComponent(q.series_id)}">All versions</a></td><td>${esc(q.owner)}</td>
        <td>${q.template_name ? `${esc(q.template_name)} · v${q.template_version}` : '—'}</td><td>${esc(q.created_at.slice(0,10))}</td>
        <td>${esc(q.issued_at ? q.expires_at.slice(0,10) : '—')}</td><td>${esc(status)} ${esc(q.review_note)}</td><td>
        <details><summary>View saved prices</summary>${table(headers,JSON.parse(q.rows_json))}</details>
        ${canEdit ? `<button data-revise="${q.id}">Create revision</button>` : ''}
        ${q.status === 'pending' ? `<details><summary>Review details</summary><p>${esc(q.discount_reason)}</p><p>${esc(q.note)}</p>
        <ul>${exceptions.map(c=>`<li>${esc(c[3])} · quoted ${esc(c[4])} · floor ${esc(submittedFloors.get(c[3]) ?? '—')}</li>`).join('')}</ul></details>
        ${product && !q.revoked && q.created_by!==identity.username ? `<button data-approve="${q.id}">Approve this version</button> <button data-return="${q.id}">Return</button>` : ''}` : ''}
        ${live && q.status === 'issued' ? `<a href="/quote/${q.id}" target="_blank" rel="noopener">View</a>` : ''}
        ${q.contract_id ? `<a href="/sales/quotes/${q.id}/contract">View contract record</a>` : live && canEdit ? `<button data-contract="${q.id}" data-label="${esc(q.customer)} · v${q.version}" data-summary="${esc(cells.slice(0,5).map(c=>`${c[3]} · factor ${c[4]}`).join('\n'))}" data-model-count="${cells.length}">Use v${q.version} for contract</button>` : ''}
        ${canEdit && !q.revoked ? `<button type="button" data-revoke="${q.id}">Revoke</button>` : ''}</td></tr>`;
    }).join('');
    const switchMode = superAdmin ? `<p><a href="${pricingMode ? '/sales' : '/sales?mode=pricing'}">${pricingMode ? 'Open quote workbench' : 'Open catalog pricing workbench'}</a></p>` : '';
    const historyLink = (offset:number) => '?' + esc(new URLSearchParams({q:search,status:statusFilter,page:String(pageNumber+offset),mode:url.searchParams.get('mode') ?? ''}).toString());
    return page('Pricing management', `${pricingTabs(product,active)}
      <div data-pricing-panel="workbench"${active==='workbench'?'':' hidden'}>${switchMode}${salesEditor(rows, identity.username, await floors(), templates, product, canQuote && !pricingMode)}</div>
      ${product ? `<div data-pricing-panel="policies"${active==='policies'?'':' hidden'}>${policyPanel}</div>` : ''}
      <section data-pricing-panel="history"${active==='history'?'':' hidden'}><h2>Quote history</h2><form class="tools" method="get">
      <input type="hidden" name="mode" value="${esc(url.searchParams.get('mode'))}"><input aria-label="Search quotes" name="q" value="${esc(search)}" placeholder="Customer, owner, or quote series">
      <select name="status" aria-label="Quote status">${Object.entries({'':'All statuses',pending:'Awaiting approval',issued:'Issued',returned:'Returned',draft:'Draft',revoked:'Revoked'}).map(([value,label])=>`<option value="${value}" ${statusFilter===value?'selected':''}>${label}</option>`).join('')}</select><button>Filter</button>
      ${product ? '<a href="?status=pending">PM review queue</a>' : ''}</form>
      <div class="scroll"><table><thead><tr><th>Customer / version</th><th>Owner</th><th>Template</th><th>Created</th><th>Valid until</th><th>Status</th><th>Actions</th></tr></thead><tbody>${history || '<tr><td colspan="7">No matching quotes</td></tr>'}</tbody></table></div>
      <nav>${pageNumber>1?`<a href="${historyLink(-1)}">Previous</a>`:''} Page ${pageNumber} ${saved.results.length>pageSize?`<a href="${historyLink(1)}">Next</a>`:''}</nav></section>
      <script>${salesEditorScript}
      for (const button of document.querySelectorAll('[data-revise]')) button.addEventListener('click',()=>{
        document.querySelector('[data-pricing-panel="history"]').hidden = true;
        document.querySelector('[data-pricing-panel="workbench"]').hidden = false;
        document.querySelector('[data-pricing-tab="history"]').removeAttribute('aria-current');
        document.querySelector('[data-pricing-tab="workbench"]').setAttribute('aria-current','page');
      });</script>`);
  }
  if (url.pathname === '/sales/quotes' && request.method === 'POST') {
    if (!canQuote) return json({error:'Sales account required'},403);
    let q,parent:Quote|null=null,templateId:number|null=null,pending=false,draft=false;
    let reason = '';
    let terms = '';
    try { const text = await request.text(); if(text.length>150000) throw new Error('Content is too long'); const input=JSON.parse(text), rows=await loadRows(); q=validateQuote(input,rows);
      const limits=await floors(), bases=new Map(rows.map(r=>[String(r.cells[3]),typeof r.cells[4]==='number'?r.cells[4]:1]));
      pending=q.cells.some(c=>Number(c[4])===0 || Number(c[4])<(limits[String(c[3])]??bases.get(String(c[3]))!));
      terms = pricingSnapshot(q.cells, rows, limits);
      reason = typeof input.discountReason === 'string' ? input.discountReason.trim() : '';
      draft = input.draft === true;
      if (reason.length > 2000 || (!draft && pending && !reason)) throw Error('Enter an internal discount reason and estimated usage (up to 2000 characters).');
      if(input.parentId){
        parent=await db.prepare('SELECT * FROM sales_quotes WHERE id=?').bind(input.parentId).first<Quote>();
        if(!parent || (!superAdmin && parent.owner!==identity.username) || parent.customer!==q.customer) throw Error('Revisions require the same customer and access to the original quote');
      }
      if(input.templateId!=null){
        const t=await db.prepare('SELECT id FROM sales_templates WHERE id=?').bind(input.templateId).first<{id:number}>();
        if(!t) throw Error('Template version not found'); templateId=t.id;
      } } catch(e) { return json({error:e instanceof Error ? e.message : 'Invalid quote'},400); }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
    const created = new Date();
    const status = draft ? 'draft' : pending ? 'pending' : 'issued';
    const seriesId = parent?.series_id ?? id;
    await db.prepare(`INSERT INTO sales_quotes (id,customer,created_by,owner,created_at,expires_at,note,rows_json,parent_id,series_id,version,status,template_id,discount_reason,pricing_snapshot,validity_days,issued_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,COALESCE(MAX(version),0)+1,?,?,?,?,?,? FROM sales_quotes WHERE series_id=?`)
      .bind(id,q.customer,identity.username,parent?.owner ?? identity.username,created.toISOString(),expiresAfter(created,q.days),q.note,JSON.stringify(q.cells),
        parent?.id ?? null,seriesId,status,templateId,reason || null,terms,q.days,status==='issued'?created.toISOString():null,seriesId).run();
    if(draft) return json({status,id},201);
    if(pending) return json({status:'pending',id},202);
    return json({url:url.origin+'/quote/'+id},201);
  }
  const match = url.pathname.match(/^\/sales\/quotes\/([a-f0-9]{48})$/);
  if (match && request.method === 'DELETE') {
    if (!canQuote) return json({error:'Sales account required'},403);
    const result = await db.prepare('UPDATE sales_quotes SET revoked=1 WHERE id=? AND (? OR owner=?)').bind(match[1],Number(superAdmin),identity.username).run();
    return result.meta.changes ? json({ok:true}) : json({error:'Quote not found'},404);
  }
  return json({error:'not_found'},404);
}
const singaporeTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'
});
const historyTime = (time?:string|null) => time ? `<time datetime="${esc(time)}">${singaporeTime.format(new Date(time))} SGT</time>` : '未記錄';
const templateOperations: Record<string,string> = {
  created:'首次發佈',edited:'修改',renamed:'改名',renamed_and_edited:'改名並修改',restored:'恢復舊版'
};
function templateManagement(templates: Template[], rows: Rows, template: Template|undefined, history: Template[], editing:boolean,
  preview?: Template, comparison?: {compare:Template;previous:Template}) {
  const current = history[0];
  const items = new Map<string,number>(template ? JSON.parse(template.items_json).map((item:{id:string;factor:number})=>[item.id,item.factor]) : []);
  const available = new Set(rows.map(row=>String(row.cells[3])));
  const unavailable = [...items.keys()].filter(id=>!available.has(id));
  const factors = (t:Template) => `<details><summary>View model factors</summary><ul>${(JSON.parse(t.items_json) as {id:string;factor:number}[]).map(item=>`<li>${esc(item.id)} · ${esc(item.factor)}</li>`).join('')}</ul></details>`;
  const list = templates.map(t=>`<tr><td>${esc(t.display_name)} · v${t.version}</td><td>${esc(t.description)}</td>
    <td>${factors(t)}</td>
    <td>${t.retired ? 'Retired' : 'Published'}</td><td><a href="?edit=${t.id}#template-editor">Edit</a>
    <a href="?history=${t.id}#template-history">Version history</a>
    ${t.retired ? '' : `<button type="button" data-retire="${t.id}" data-name="${esc(t.display_name)}">Retire</button>`}</td></tr>`).join('');
  const models = pricingGroups(rows.map(({cells})=>{
    const id = String(cells[3]);
    return {id,vendor:String(cells[1]),category:String(cells[5] ?? 'Other'),name:String(cells[2]),
      factor:items.get(id) ?? (typeof cells[4]==='number' ? cells[4] : 1),selected:items.has(id)};
  }),true);
  const versions = history.map((t,index)=>{
    const previous = history[index+1];
    const changes = previous ? templateDifferences(previous,t) : null;
    const source = t.restored_from_id == null ? undefined : history.find(version=>version.id===t.restored_from_id);
    return `<tr id="template-version-${t.id}"><td>v${t.version}</td><td>${esc(t.display_name)}</td><td>${esc(t.description)}</td>
      <td>${esc(t.author || '未記錄')}</td><td>${historyTime(t.published_at)}</td>
      <td>${templateOperations[t.operation ?? ''] ?? '未記錄'}${source ? `<small><a href="#template-version-${source.id}">從 v${source.version} 恢復</a></small>` : t.operation==='restored' || !t.operation ? '<small>恢復來源：未記錄</small>' : ''}</td>
      <td>${changes ? `Added ${changes.filter(c=>c.change==='Added').length} · Removed ${changes.filter(c=>c.change==='Removed').length}
        · Discount changed ${changes.filter(c=>c.change==='Discount changed').length}
        <small><a href="?history=${current.id}&amp;compare=${t.id}#version-comparison">Compare with previous version</a></small>` : '—'}</td>
      <td>${factors(t)}</td><td>${t.id===current.id ? 'Latest version' : `<a href="?history=${current.id}&amp;preview=${t.id}#restore-preview">Preview restoration</a>`}</td></tr>`;
  }).join('');
  const retirements = history.filter(t=>t.retired).map(t=>`<tr><td><a href="#template-version-${t.id}">v${t.version}</a></td>
    <td>停用</td><td>${esc(t.retired_by || '未記錄')}</td><td>${historyTime(t.retired_at)}</td></tr>`).join('');
  return `${pricingTabs(true,'templates')}<nav aria-label="Template actions"><a href="/sales/templates?new=1#template-editor">New template</a>${editing?'<a href="/sales/templates">Cancel editing</a>':''}</nav>
    <h1>Custom quote templates</h1><p id="template-feedback" role="status"></p>
    <section${editing?' hidden':''}><div class="scroll"><table><thead><tr><th>Template</th><th>Description</th><th>Model factors</th><th>Status</th><th>Actions</th></tr></thead>
    <tbody>${list || '<tr><td colspan="5">No custom templates yet</td></tr>'}</tbody></table></div></section>
    ${history.length ? `<section id="template-history"><h2>Version history</h2><div class="scroll">
      <table><thead><tr><th>Version</th><th>Name at publication</th><th>Description</th><th>Published by</th><th>Published at (SGT)</th>
      <th>Operation</th><th>Changes from previous version</th><th>Model factors</th><th>Actions</th></tr></thead>
      <tbody>${versions}</tbody></table></div>
      ${retirements ? `<h3>Retirement events</h3><div class="scroll"><table><thead><tr><th>Version</th><th>Operation</th><th>Operated by</th><th>Time (SGT)</th></tr></thead><tbody>${retirements}</tbody></table></div>` : ''}
      </section>` : ''}
    ${comparison ? `<section id="version-comparison"><h2>Compare template versions</h2>
      <p>v${comparison.previous.version} · ${esc(comparison.previous.display_name)} → v${comparison.compare.version} · ${esc(comparison.compare.display_name)}</p>
      ${templateDifferenceTable(comparison.previous,comparison.compare,rows,'Previous factor','Published factor')}</section>` : ''}
    ${preview ? templateRestorePreview(current, preview, templates, rows) : ''}
    ${editing?`<section id="template-editor"><h2>${template ? `Edit ${esc(template.display_name)} · v${template.version}` : 'New template'}</h2>
    <form id="template-form" data-version="${template?.id ?? ''}" novalidate>
    <div class="grid"><label>Template name<input name="templateName" maxlength="100" required value="${esc(template?.display_name)}"></label>
    <label>Description<input name="description" maxlength="500" value="${esc(template?.description)}"></label></div>
    <p>Publishing makes this version available to Sales immediately. A factor of 0.8 means 80% of list price.</p>
    ${unavailable.length ? `<p>Unavailable models omitted from the next version: ${unavailable.map(esc).join(', ')}.</p>` : ''}
    <div class="tools"><button class="primary" type="submit">${template?'Publish new version':'Publish template'}</button></div>
    <p id="template-editor-feedback" role="status"></p>
    ${models}
    </form></section>`:''}
    <script>
    const form = document.querySelector('#template-form');
    const rows = form ? Array.from(form.querySelectorAll('tr[data-model]')) : [];
    const listFeedback = document.querySelector('#template-feedback');
    const editorFeedback = document.querySelector('#template-editor-feedback');
    async function save(button, path, body, feedback) {
      button.disabled = true;
      feedback.textContent = 'Saving…';
      try {
        const response = await fetch(path, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        location.assign(result.version ? '/sales/templates?history='+result.id+'#template-history' : '/sales/templates');
      } catch (error) {
        feedback.textContent = error.message || 'Could not save the template.';
        button.disabled = false;
      }
    }
    if(form) form.onsubmit = event => {
      event.preventDefault();
      const name = form.elements.templateName.value.trim();
      const selected = rows.filter(row=>row.querySelector('input[type=checkbox]').checked);
      if (!name || !selected.length || selected.length > 500) {
        editorFeedback.textContent = 'Enter a template name and select 1 to 500 models.';
        return;
      }
      const items = selected.map(row=>({id:row.dataset.model,factor:row.querySelector('.factor').valueAsNumber}));
    const invalid = items.findIndex(item=>!Number.isFinite(item.factor) || item.factor<0 || item.factor>1);
      if (invalid!==-1) {
        selected[invalid].querySelector('.factor').dispatchEvent(new Event('pricing-reveal',{bubbles:true}));
        editorFeedback.textContent = 'Enter a factor between 0 and 1 for ' + items[invalid].id + '.';
        return;
      }
      save(form.querySelector('[type=submit]'),'/sales/templates',{
        name,description:form.elements.description.value,items,expectedId:Number(form.dataset.version)||null
      },editorFeedback);
    };
    for (const button of document.querySelectorAll('[data-retire]')) {
      button.onclick = () => {
        if (confirm('Retire ' + button.dataset.name + '? Sales will no longer see it in the template menu.')) {
          save(button,'/sales/retire',{id:Number(button.dataset.retire)},listFeedback);
        }
      };
    }
    const restore = document.querySelector('[data-restore]');
    if (restore) restore.onclick = () => save(restore,'/sales/templates/'+restore.dataset.restore+'/restore',
      {expectedId:Number(restore.dataset.latest),expectedName:restore.dataset.name},document.querySelector('#restore-feedback'));
    </script>`;
}

function templateDifferences(from: Template, to: Template) {
  const fromItems = new Map((JSON.parse(from.items_json) as TemplateItem[]).map(item=>[item.id,item.factor]));
  const toItems = new Map((JSON.parse(to.items_json) as TemplateItem[]).map(item=>[item.id,item.factor]));
  return [...new Set([...fromItems.keys(),...toItems.keys()])].sort().map(id=>{
    const before = fromItems.get(id);
    const after = toItems.get(id);
    const change = before===undefined ? 'Added' : after===undefined ? 'Removed' : before===after ? 'Unchanged' : 'Discount changed';
    return {id,before,after,change};
  });
}
function templateDifferenceTable(from:Template,to:Template,rows:Rows,fromLabel:string,toLabel:string) {
  const names = new Map(rows.map(({cells})=>[String(cells[3]),String(cells[2])]));
  const differences = templateDifferences(from,to).map(({id,before,after,change})=>
    `<tr><td>${esc(names.get(id) ?? id)}${names.has(id) ? `<small>${esc(id)}</small>` : ''}</td>
      <td>${before ?? '—'}</td><td>${after ?? '—'}</td><td>${change}</td></tr>`).join('');
  return `<div class="scroll"><table><thead><tr><th>Model</th><th>${fromLabel}</th><th>${toLabel}</th><th>Change</th></tr></thead>
    <tbody>${differences || '<tr><td colspan="4">No models in either version</td></tr>'}</tbody></table></div>`;
}
function templateRestorePreview(current: Template, old: Template, templates: Template[], rows: Rows) {
  const nameInUse = templates.some(other=>other.name!==current.name && other.display_name===old.display_name);
  const publishedName = nameInUse ? current.display_name : old.display_name;
  return `<section id="restore-preview"><h2>Preview template restoration</h2>
    <p><strong>Current v${current.version}</strong> · ${esc(current.display_name)}<br>
    <strong>Selected v${old.version}</strong> · ${esc(old.display_name)}<br>
    <strong>Will publish as v${current.version+1}</strong> · ${esc(publishedName)}</p>
    ${nameInUse ? '<p>Another template uses the selected name. Publishing keeps the current name.</p>' : ''}
    ${current.retired ? '<p>Publishing will make the template available to Sales again.</p>' : ''}
    ${templateDifferenceTable(current,old,rows,'Current factor','Restored factor')}
    <div class="tools"><button type="button" class="primary" data-restore="${old.id}" data-latest="${current.id}"
      data-name="${esc(publishedName)}">Publish restored version</button><a href="?history=${current.id}#template-history">Cancel</a></div>
    <p id="restore-feedback" role="status"></p></section>`;
}

function priceManagement(rows: Rows, prices: Awaited<ReturnType<typeof priceSettings>>, defaults: boolean, published:boolean) {
  const title = defaults ? 'Default quote prices' : 'Sales Floor';
  const grouped = pricingGroups(rows.map(({cells}) => {
    const id = String(cells[3]);
    const base = typeof cells[4] === 'number' ? cells[4] : 1;
    const configured = (defaults ? prices.salesDefault : prices.floor).get(id);
    const current = configured ?? base;
    const source = configured !== undefined ? 'Pricing policy' : defaults ? 'Catalog price' : 'Default quote price';
    return {id,vendor:String(cells[1]),category:String(cells[5] ?? 'Other'),name:String(cells[2]),factor:current,source};
  }));
  return `${pricingTabs(true,defaults?'defaults':'floors')}
    <h1>${title}</h1>
    <p>${defaults ? 'These factors are used when Sales starts a quote with default prices.' : 'Quotes below the effective floor require PM approval.'}
    A factor of 0.8 means 80% of list price. Published changes take effect immediately.</p>
    <form id="price-management"><section>
      <div class="pricing-panel-heading"><h2>Models &amp; pricing</h2><button class="primary" type="submit">Publish pricing changes</button></div>
      <p id="price-feedback" role="status">${published?'Pricing changes published.':''}</p>
      ${grouped}
    </section></form>
    <script>
    const form = document.querySelector('#price-management');
    const feedback = document.querySelector('#price-feedback');
    const fields = Array.from(form.querySelectorAll('input[data-model]'));
    form.noValidate = true;
    form.onsubmit = async event => {
      event.preventDefault();
      const changed = fields.filter(field => field.valueAsNumber !== Number(field.defaultValue));
      if (!changed.length) {
        feedback.textContent = 'Change at least one model factor.';
        return;
      }
      const invalid = changed.find(field => !Number.isFinite(field.valueAsNumber) || !field.validity.valid);
      if (invalid) {
        invalid.dispatchEvent(new Event('pricing-reveal',{bubbles:true}));
        feedback.textContent = 'Enter a factor between 0 and 1 for ' + invalid.dataset.model + '.';
        return;
      }
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      feedback.textContent = 'Submitting pricing changes…';
      try {
        const response = await fetch(location.pathname, {
          method: 'POST', headers: {'content-type':'application/json'},
          body: JSON.stringify({
            items: changed.map(field => ({id:field.dataset.model,factor:field.valueAsNumber}))
          })
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        location.replace(location.pathname+'?published=1');
      } catch (error) {
        feedback.textContent = error.message || 'Could not submit pricing changes.';
      } finally {
        button.disabled = false;
      }
    };
    </script>`;
}
function table(names: string[], cells: Cell[][]) {
  if(cells.some(row=>row.length===names.length+1) && names.length>5){
    names=[...names,"Siraya list price"];
    cells=cells.map(row=>row.length<names.length?[...row,null]:row);
  }
  return `<div class="scroll"><table><thead><tr>${names.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${cells.map(row=>`<tr>${row.map(c=>`<td data-no-translate style="white-space:pre-line">${esc(c ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
function page(title: string, body: string, status=200) {
  const internal = title === "Pricing management";
  if (internal) body = `<style>${pricingGroupStyles}</style>` + body;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)} | SIRAYA</title><style>*{box-sizing:border-box}body{margin:0;background:var(--wash);color:var(--ink);font:16px/1.6 system-ui,sans-serif}main{max-width:1440px;margin:auto;padding:32px clamp(18px,4vw,64px)}header{background:var(--teal);color:var(--on-accent);padding:18px 4vw;font-weight:750;letter-spacing:.12em}h1{font-size:clamp(28px,4vw,44px);line-height:1.25;letter-spacing:-.03em}h2{font-size:22px;margin:0 0 8px}p{color:var(--muted)}section{background:var(--panel);border:1px solid var(--line);border-radius: var(--radius-lg);padding:24px;margin:24px 0}nav,.tools{display:flex;gap:16px;align-items:center;flex-wrap:wrap}nav{margin-bottom:28px}.tag{color:var(--teal);font-weight:700;letter-spacing:.1em}.grid{display:grid;grid-template-columns:2fr 1fr;gap:20px}.wide{grid-column:1/-1}label{display:block;font-weight:600}input,textarea,button{background:var(--surface);font:inherit;padding:10px 12px;border:1px solid var(--field-line);border-radius: var(--radius-md);color:inherit}label input,textarea{display:block;width:100%;margin-top:6px}textarea{height:90px}input[type=checkbox]{width:20px;height:20px;accent-color:var(--teal)}button{cursor:pointer;background:var(--panel)}.primary{background:var(--teal);color:var(--on-accent);border-color:var(--teal)}button:disabled{opacity:.6}a{color:var(--blue)}small{display:block;color:var(--muted)}.scroll{overflow:auto;margin:20px 0}.models{max-height:480px}table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{text-align:left;border-bottom:1px solid var(--line);padding:12px}th{position:sticky;top:0;background:var(--raised)}td input.factor{width:115px}#link{width:100%}[hidden]{display:none!important}@media(max-width:650px){.grid{grid-template-columns:1fr}section{padding:16px}}@media print{button,nav{display:none}section{border:0;padding:0}.scroll{overflow:visible}table{white-space:normal;font-size:10px}main{padding:0}}${siteStyles}${internal ? salesEditorStyles : ''}</style></head><body class="${internal ? 'site-app' : 'customer-quote'}">${internal ? siteSidebar("/sales") : '<header>SIRAYA Model Router</header>'}<main id="site-main">${body}</main></body></html>`,{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
}
