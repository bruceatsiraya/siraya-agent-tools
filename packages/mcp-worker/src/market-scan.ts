import { classifyMarketOffers } from "./market-classification.js";
import { collect, getPage, visibleText, type Offer } from "./market-reader.js";
import { verifyAccountAccess } from "./market-account-access.js";
import { sourcesFor, sourceAcceptsScan } from "./market-discovery.js";
import { isAggregatorSource, type MarketSource } from "./market-sources.js";

export interface MarketEnv { SIRAYA_METADATA:D1Database; SIRAYA_REGISTRY:KVNamespace; MARKET_PROVIDER_ACCOUNTS?:string; SIRAYA_ENRICHMENT_API_KEY?:string; SIRAYA_API_KEY?:string; SIRAYA_ENRICHMENT_MODEL?:string; SIRAYA_BASE_URL?:string }
function errorMessage(error: unknown) { return error instanceof Error ? error.message.slice(0,350) : "Scan failed"; }
async function documentSnapshot(env:MarketEnv, source:MarketSource, kind:string, at:string, page:{url:string;body:string}) {
  let text = visibleText(page.body);
  if (kind === "api") {
    const urls = [...new Set(Array.from(page.body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"")
      .matchAll(/(?:href=["']|https?:\/\/)[^"'<> \n\\]+/g), m=>m[0].replace(/^href=["']/,""))
      .filter(u=>/api|model|pricing|changelog|release|openapi/i.test(u)).map(u=>{
        try{return new URL(u,page.url).href;}catch{return "";}
      }).filter(u=>/^https:/.test(u)))].sort();
    text = JSON.stringify({configuredApi:source.api ?? null, supplementalApis:source.supplementalApis, discoveredUrls:urls, documentation:text});
  }
  if (!text.trim()) throw Error("Empty "+kind+" document");
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),
    x=>x.toString(16).padStart(2,"0")).join("");
  const previous = await env.SIRAYA_METADATA.prepare("SELECT digest,url FROM market_documents WHERE source=? AND kind=? ORDER BY at DESC LIMIT 1")
    .bind(source.id,kind).first<{digest:string;url:string}>();
  if (previous?.digest !== digest || previous.url !== page.url) {
    await env.SIRAYA_REGISTRY.put("market:document:"+digest,text);
    await env.SIRAYA_METADATA.prepare("INSERT OR IGNORE INTO market_documents VALUES(?,?,?,?,?)")
      .bind(source.id,kind,at,page.url,digest).run();
  }
}
export async function auditSource(env:MarketEnv,source:MarketSource,at:string) {
  if(!await sourceAcceptsScan(env.SIRAYA_METADATA,source.id,at))return;
  const db=env.SIRAYA_METADATA;
  try {
    await documentSnapshot(env,source,"api",at,await (source.read??getPage)(source.docs));
    await db.prepare("INSERT OR REPLACE INTO market_runs(source,kind,at,status) VALUES(?,'api',?,'ok')").bind(source.id,at).run();
  } catch(error) {
    await db.prepare("INSERT OR REPLACE INTO market_runs(source,kind,at,status,detail) VALUES(?,'api',?,'failed',?)")
      .bind(source.id,at,errorMessage(error)).run();
  }
}
const upsert = "INSERT INTO market_offers(source,id,model_key,payload,first_seen,last_seen,baseline) "+
  "SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.key'),value,?,?, "+
  "NOT EXISTS (SELECT 1 FROM market_runs WHERE source=? AND kind='catalog' AND status='ok') FROM json_each(?) WHERE true "+
  "ON CONFLICT(source,id) DO UPDATE SET model_key=excluded.model_key,payload=excluded.payload,last_seen=excluded.last_seen "+
  "WHERE excluded.last_seen>market_offers.last_seen";
export async function persistCatalog(db:D1Database,source:string,at:string,offers:Offer[]) {
  if (!offers.length) throw Error("Empty catalogue");
  const last=await db.prepare("SELECT count FROM market_runs WHERE source=? AND kind='catalog' AND status='ok' ORDER BY at DESC LIMIT 1")
    .bind(source).first<{count:number}>();
  if(last && offers.length < last.count / 2) throw Error("Catalogue shrank by more than half; retained previous snapshot");
  const statements:D1PreparedStatement[]=[];
  for(let i=0;i<offers.length;i+=15) statements.push(db.prepare(upsert).bind(source,at,at,source,JSON.stringify(offers.slice(i,i+15))));
  statements.push(db.prepare("INSERT OR IGNORE INTO market_runs(source,at,kind,status,count) VALUES(?,?,'catalog','ok',?)").bind(source,at,offers.length));
  await db.batch(statements);
}
async function matchOriginalModels(db:D1Database,source:MarketSource,offers:Offer[]) {
  const unqualified=offers.filter(offer=>offer.key===source.id+"/"+offer.id.toLowerCase());
  if(!unqualified.length)return;
  const origins=(await sourcesFor(db)).filter(candidate=>!isAggregatorSource(candidate)).map(candidate=>candidate.id);
  const original=(await db.prepare(
    "SELECT DISTINCT lower(id) id,model_key FROM market_offers WHERE source IN (SELECT value FROM json_each(?)) "+
    "AND lower(id) IN (SELECT value FROM json_each(?))"
  ).bind(JSON.stringify(origins),JSON.stringify(unqualified.map(offer=>offer.id.toLowerCase())))
    .all<{id:string;model_key:string}>()).results;
  const matches=new Map<string,string|null>();
  for(const row of original){
    matches.set(row.id,matches.has(row.id)?null:row.model_key);
  }
  for(const offer of unqualified){
    const key=matches.get(offer.id.toLowerCase());
    if(key)offer.key=key;
  }
}
export async function scanSource(env:MarketEnv,source:MarketSource,at:string) {
  if(!await sourceAcceptsScan(env.SIRAYA_METADATA,source.id,at))return;
  let page: Awaited<ReturnType<typeof getPage>> | undefined;
  let catalogueHasRates=false;
  try {
    const data = await collect(source);
    page = data.page;
    catalogueHasRates=data.offers.some(offer=>offer.rate);
    if(source.aggregator)await matchOriginalModels(env.SIRAYA_METADATA,source,data.offers);
    if(!isAggregatorSource(source)){
      await classifyMarketOffers(env,source,data.offers,page).catch(()=>console.warn("Market classification unavailable",source.id));
    }
    const access=await verifyAccountAccess(env.SIRAYA_METADATA,env.MARKET_PROVIDER_ACCOUNTS,source.id,data.offers,at);
    await persistCatalog(env.SIRAYA_METADATA,source.id,at,data.offers);
    if(access)await env.SIRAYA_METADATA.prepare("INSERT OR REPLACE INTO market_runs(source,at,kind,status,count,detail) VALUES(?,?,'account',?,?,?)")
      .bind(source.id,at,access.status,access.count,access.detail).run();
  } catch(error) {
    await env.SIRAYA_METADATA.prepare("INSERT OR IGNORE INTO market_runs(source,at,kind,status,detail) VALUES(?,?,'catalog','failed',?)")
      .bind(source.id,at,errorMessage(error)).run();
  }
  // Structured aggregator prices are already versioned with the offers.
  if (source.id==="openrouter" || source.id==="infron") return;
  try {
    if(source.catalogueFormat==="json"&&source.page===source.pricing&&!catalogueHasRates)throw Error("Catalogue no longer contains model pricing");
    const prices = page && source.page===source.pricing ? page : await (source.read??getPage)(source.pricing);
    await documentSnapshot(env,source,"pricing",at,prices);
    if(source.id==="kling")await documentSnapshot(env,source,"pricing-image",at,await getPage("https://kling.ai/document-api/pricing/base/image.md"));
    await env.SIRAYA_METADATA.prepare("INSERT OR REPLACE INTO market_runs(source,at,kind,status) VALUES(?,?,'pricing','ok')")
      .bind(source.id,at).run();
  } catch(error) {
    await env.SIRAYA_METADATA.prepare("INSERT OR REPLACE INTO market_runs(source,at,kind,status,detail) VALUES(?,?,'pricing','failed',?)")
      .bind(source.id,at,errorMessage(error)).run();
  }
}
export async function marketTick(env:MarketEnv,time:number) {
  const date=new Date(time), at=date.toISOString();
  // Each slot runs once per hour. Additional sources share slots.
  const slot=Math.floor(date.getUTCMinutes()/4);
  const marketSources=await sourcesFor(env.SIRAYA_METADATA);
  for(let i=slot;i<marketSources.length;i+=15) {
    const source=marketSources[i];
    if(source.disabled)continue;
    await scanSource(env,source,at);
    if(date.getUTCHours()===18 || !await env.SIRAYA_METADATA.prepare("SELECT 1 FROM market_runs WHERE source=? AND kind='api' LIMIT 1").bind(source.id).first()) {
      await auditSource(env,source,at);
    }
  }
}

export async function logRouterSnapshot(db:D1Database, time:number, load:()=>Promise<{models:{id:string}[]}>) {
  const at=new Date(time).toISOString();
  try {
    const ids=[...new Set((await load()).models.map(m=>m.id))].sort();
    if(!ids.length)throw Error("Empty Router catalogue");
    const payload=JSON.stringify(ids);
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO market_router_snapshots SELECT ?,? WHERE COALESCE((SELECT model_ids FROM market_router_snapshots ORDER BY at DESC LIMIT 1),'')<>?").bind(at,payload,payload),
      db.prepare("INSERT OR REPLACE INTO market_runs(source,at,kind,status,count) VALUES('siraya',?,'router','ok',?)").bind(at,ids.length)
    ]);
  } catch(error) {
    await db.prepare("INSERT OR REPLACE INTO market_runs(source,at,kind,status,detail) VALUES('siraya',?,'router','failed',?)").bind(at,errorMessage(error)).run();
  }
}
