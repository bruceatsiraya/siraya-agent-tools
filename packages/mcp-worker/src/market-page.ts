import type { SirayaRegistry } from "@siraya/agent";
import { authenticateAdmin, type AuthEnv } from "./auth.js";
import { siteSidebar, siteStyles } from "./site-shell.js";
import { identity, type Offer } from "./market-reader.js";
import { sourcesFor, discover } from "./market-discovery.js";
import { auditSource, scanSource, type MarketEnv } from "./market-scan.js";
import {officialPrices, priceDetails} from "./siraya-prices.js";

const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const link=(url:string,label:string)=>'<a href="'+esc(url)+'">'+esc(label)+'</a>';
const parameter=(k:string,v:string)=>"/market?"+new URLSearchParams({[k]:v});
const response=(body:string)=>new Response(body,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"private, no-store"}});
function layout(body:string) {
  return response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模型市場 · SIRAYA</title><style>'+siteStyles+
    '*{box-sizing:border-box}.market nav,.market form{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:12px 0}.market a{color:#12675e}.market table{border-collapse:collapse;width:100%;background:white}.market td,.market th{padding:10px;border-bottom:1px solid #dae1e9;text-align:left;vertical-align:top}.market section{overflow:auto}.market pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem}.market input,.market select,.market button{padding:7px;border:1px solid #bac8d4}.market details{margin:8px 0}.market .muted{color:#54677d}.market code{overflow-wrap:anywhere}</style><body class="site-app">'+siteSidebar("/market")+
    '<main id="site-main" class="market"><h1>模型市場</h1><nav>'+link("/market","未上架候選")+link("/market?tab=all","全部模型")+link("/market?tab=sources","來源與掃描紀錄")+'</nav>'+body+'</main></body></html>');
}
const table=(cols:string[],rows:string[][])=>'<section><table><thead><tr>'+cols.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></section>';
type Run={source:string;kind:string;at:string;status:string;count:number;detail:string};
type Doc={source:string;kind:string;at:string;url:string;digest:string};
type Review={decision:string;note:string;actor:string;updated:string};
const decisions=["待評估","評估中","計畫上架","暫緩"];
function form(action:string,fields:string,button:string) {
  return '<form method="post" action="/market"><input type="hidden" name="action" value="'+esc(action)+'">'+fields+'<button>'+esc(button)+'</button></form>';
}
async function sourcesPage(env:MarketEnv,write:boolean) {
  const db=env.SIRAYA_METADATA;
  const marketSources=await sourcesFor(db);
  const runs=(await db.prepare("SELECT * FROM (SELECT *,row_number() OVER(PARTITION BY source,kind ORDER BY at DESC) n FROM market_runs) WHERE n=1").all<Run>()).results;
  const docs=(await db.prepare("SELECT * FROM (SELECT *,row_number() OVER(PARTITION BY source,kind ORDER BY at DESC) n FROM market_documents) WHERE n<=2").all<Doc>()).results;
  const requests=(await db.prepare("SELECT name,requested,detail FROM market_source_requests ORDER BY requested DESC").all<{name:string;requested:string;detail:string}>()).results;
  return layout('<h2>來源與掃描紀錄</h2>'+table(["來源","目錄、價格、API","最近掃描（UTC）","最近文件版本","操作"],marketSources.map(s=>{
    const runsFor=runs.filter(r=>r.source===s.id);
    return [esc(s.name),[link(s.page,"目錄"),link(s.pricing,"價格"),link(s.docs,"介面文件"),s.api?'<code>'+esc(s.api)+'</code>':'公開網頁'].join('<br>'),
      runsFor.map(r=>esc([r.kind,r.status,r.kind==="catalog"?r.count+" 筆":"",r.at,r.detail].filter(Boolean).join(" · "))).join('<br>')||"等待首掃",
      docs.filter(d=>d.source===s.id).map(d=>link(parameter("snapshot",d.digest),d.kind+" · "+d.at)).join("<br>"),
      write?form("scan",'<input type="hidden" name="source" value="'+s.id+'">',"重掃"):""];
  }))+(write?form("request",'<label>新增來源名稱或官網 <input name="name" maxlength="240" required></label>',"探索並接入"):"")+
    requests.map(r=>'<p>'+esc(r.name)+' · '+esc(r.detail)+' · '+esc(r.requested)+'</p>').join(""));
}
function money(rate:unknown) { return (typeof rate==="number" || typeof rate==="string" && rate.trim()) && Number.isFinite(Number(rate)) && Number(rate)>=0 ? Number(rate):undefined; }
export function estimate(source:string,offer:Offer,input:number,output:number) {
  const r=offer.rate;
  if(!r || !offer.outputs.includes("text")) return;
  let i:number|undefined,o:number|undefined,scale=1;
  if(source==="openrouter") {
    if(Object.keys(r).some(k=>!["prompt","completion","input_cache_read","input_cache_write","image","audio","web_search"].includes(k) && Number(r[k])!==0))return;
    i=money(r.prompt);o=money(r.completion);
  } else if(source==="infron" && Number(r.cost_type)===1) {
    // Conditional prices require interpreting every tier before quoting.
    if(Object.entries(r).some(([k,v])=>k.endsWith("_rules") && v && /::|threshold|operator/.test(JSON.stringify(v))))return;
    if(r.tier_rules && Object.keys(Object(r.tier_rules)).length)return;
    i=money(r.input_price);o=money(r.output_price);scale=1e6;
  }
  if(i!==undefined && o!==undefined) return (input*i+output*o)/scale;
}
interface Row {source:string;id:string;model_key:string;payload:string;first_seen:string;last_seen:string;baseline:number}
async function details(env:MarketEnv,key:string,params:URLSearchParams,write:boolean) {
  const db=env.SIRAYA_METADATA;
  const marketSources=await sourcesFor(db);
  const rows=(await db.prepare("SELECT * FROM market_offers WHERE model_key=? ORDER BY source").bind(key).all<Row>()).results;
  if(!rows.length)return layout("找不到模型");
  const count=(k:string,defaultValue:number)=>Math.min(1e9,Math.max(0,Math.floor(Number(params.get(k)??defaultValue)||0)));
  const input=count("input",10000),output=count("output",1000);
  const review=await db.prepare("SELECT * FROM market_reviews WHERE model_key=?").bind(key).first<Review>();
  const history=(await db.prepare("SELECT source,at,payload FROM market_revisions WHERE (source,id) IN (SELECT source,id FROM market_offers WHERE model_key=?) ORDER BY at DESC LIMIT 50").bind(key).all<{source:string;at:string;payload:string}>()).results;
  const parts=await Promise.all(rows.map(async row=>{
    const s=marketSources.find(x=>x.id===row.source)!;
    const o=JSON.parse(row.payload) as Offer;
    const doc=await db.prepare("SELECT digest FROM market_documents WHERE source=? AND kind='pricing' ORDER BY at DESC LIMIT 1").bind(s.id).first<{digest:string}>();
    const prices=doc?await env.SIRAYA_REGISTRY.get("market:document:"+doc.digest):null;
    const needle=o.id.split("/").at(-1)!.toLowerCase();
    const fragments:string[]=[];
    if(prices){
      const lines=prices.split("\n");
      for(let i=0;i<lines.length && fragments.length<5;i++){
        if(!lines[i].toLowerCase().includes(needle))continue;
        fragments.push(lines.slice(Math.max(0,i-2),i+3).join("\n").slice(0,1800));
      }
    }
    const cost=estimate(s.id,o,input,output);
    return [esc(s.name),esc(o.id),esc([...o.inputs].join(", ")+" → "+o.outputs.join(", ")),cost===undefined?"需核對條款":"USD "+Number(cost.toPrecision(8)),
      link(o.url,"擷取來源")+" · "+link(s.pricing,"官方價格")+(doc?" · "+link(parameter("snapshot",doc.digest),"價目快照"):"")+
      '<details><summary>計價證據與折扣</summary><pre>'+esc(o.evidence)+(o.rate?'\n'+esc(JSON.stringify(o.rate,null,2)):"")+esc(fragments.length?"\n\n"+fragments.join("\n…\n"):"")+'</pre></details>',
      esc(row.first_seen)+"<br>"+esc(row.last_seen)];
  }));
  const hidden='<input type="hidden" name="model" value="'+esc(key)+'">';
  const siraya=Object.entries(await officialPrices(env.SIRAYA_REGISTRY)).find(([id])=>identity(id)===key);
  const sirayaPrice=siraya?'<h2>SIRAYA 牌價</h2>'+priceDetails(siraya[1],esc):'';
  return layout('<h2>'+esc(key)+'</h2><form>'+hidden+'<label>未快取文字輸入 tokens <input type="number" min="0" name="input" value="'+input+'"></label><label>輸出 tokens <input type="number" min="0" name="output" value="'+output+'"></label><button>比較單次請求</button></form>'+
    table(["通路","模型 ID","輸入 → 輸出","文字估價","條款與來源","首次／最近發現（UTC）"],parts)+
    sirayaPrice+'<h2>上架評估</h2><p>'+esc(review?[review.decision,review.note,review.actor,review.updated].join(" · "):"待評估")+'</p>'+
    (write?form("review",hidden+'<select name="decision">'+decisions.map(d=>'<option '+(review?.decision===d?'selected':'')+'>'+d+'</option>').join('')+'</select><input name="note" maxlength="2000" placeholder="評估理由" value="'+esc(review?.note)+'">',"儲存評估"):"")+
    '<h2>變更紀錄</h2>'+history.map(h=>'<details><summary>'+esc(h.at+" · "+h.source)+'</summary><pre>'+esc(JSON.stringify(JSON.parse(h.payload),null,2))+'</pre></details>').join(""));
}
export async function marketPage(request:Request,env:MarketEnv & AuthEnv,registry:()=>Promise<SirayaRegistry>) {
  const url=new URL(request.url), params=url.searchParams;
  const user=await authenticateAdmin(request,env);
  if(!user)return Response.redirect(url.origin+"/admin",302);
  const write=user.pricing_role==="product", db=env.SIRAYA_METADATA;
  if(request.method==="POST"){
    if(!write || user.method==="session" && request.headers.get("origin")!==url.origin)return new Response("Forbidden",{status:403});
    const data=await request.formData(), action=data.get("action"), at=new Date().toISOString();
    let next="/market?tab=sources";
    if(action==="scan"){
      const s=(await sourcesFor(db)).find(x=>x.id===data.get("source"));
      if(!s)return new Response("Unknown source",{status:400});
      await scanSource(env,s,at);await auditSource(env,s,at);
    }else if(action==="review"){
      const key=String(data.get("model")), decision=String(data.get("decision"));
      if(!decisions.includes(decision)||!await db.prepare("SELECT 1 FROM market_offers WHERE model_key=? LIMIT 1").bind(key).first())return new Response("Invalid review",{status:400});
      await db.prepare("INSERT OR REPLACE INTO market_reviews VALUES(?,?,?,?,?)").bind(key,decision,String(data.get("note")??"").slice(0,2000),user.username,at).run();
      next=parameter("model",key);
    }else if(action==="request"){
      const name=String(data.get("name")??"").trim();
      if(!name||name.length>240)return new Response("Invalid source",{status:400});
      await db.prepare("INSERT OR IGNORE INTO market_source_requests(name,actor,requested) VALUES(?,?,?)").bind(name,user.username,at).run();
      await discover(db,name);
    }else return new Response("Unknown action",{status:400});
    return Response.redirect(url.origin+next,303);
  }
  if(request.method!=="GET")return new Response("Method not allowed",{status:405});
  if(params.has("snapshot")){
    const digest=params.get("snapshot")!;
    if(!/^[a-f0-9]{64}$/.test(digest))return new Response("Invalid snapshot",{status:400});
    const body=await env.SIRAYA_REGISTRY.get("market:document:"+digest);
    return new Response(body??"Snapshot unavailable",{status:body?200:404,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
  }
  if(params.get("tab")==="sources")return sourcesPage(env,write);
  if(params.has("model"))return details(env,params.get("model")!,params,write);
  const live=await registry().catch(()=>null);
  const router=new Set(live?.models.flatMap(m=>[m.id.toLowerCase(),identity(m.id)])??[]);
  const looseId=(id:string)=>id.split("/").at(-1)!.toLowerCase().replace(/^(?:(?:fw|dola|siraya)-)+/,"").replace(/[^a-z0-9]/g,"");
  const similar=new Set(live?.models.map(m=>looseId(m.id))??[]);
  const rows=(await db.prepare("SELECT o.model_key,json_extract(o.payload,'$.family') family,json_extract(o.payload,'$.outputs') outputs,o.source,o.first_seen,o.baseline,r.decision FROM market_offers o LEFT JOIN market_reviews r USING(model_key) JOIN (SELECT source,max(at) at FROM market_runs WHERE kind='catalog' AND status='ok' GROUP BY source) s ON s.source=o.source AND s.at=o.last_seen ORDER BY o.first_seen DESC,o.model_key").all<{model_key:string;family:string;outputs:string;source:string;first_seen:string;baseline:number;decision:string|null}>()).results;
  const groups=new Map<string,{sources:string[];family:string;outputs:Set<string>;seen:string;baseline:boolean;decision:string}>();
  for(const r of rows){
    const g=groups.get(r.model_key)??{sources:[],family:r.family,outputs:new Set<string>(),seen:r.first_seen,baseline:false,decision:r.decision??decisions[0]};
    g.sources.push(r.source);for(const v of JSON.parse(r.outputs))g.outputs.add(v);
    if(r.first_seen<=g.seen){g.seen=r.first_seen;g.baseline=Boolean(r.baseline);}
    groups.set(r.model_key,g);
  }
  const all=params.get("tab")==="all", q=(params.get("q")??"").trim().toLowerCase();
  function state(key:string,sources:string[]) {
    if(!live?.models.length)return "待同步";
    if(router.has(key))return "已上架";
    if(similar.has(looseId(key)) || sources.every(s=>s==="aws"))return "身分待核對";
    return "未匹配";
  }
  const cards=[...groups].filter(([key,g])=>(all||state(key,g.sources)==="未匹配")&&[key,g.family,...g.outputs,...g.sources].join(" ").toLowerCase().includes(q)).sort((a,b)=>b[1].seen.localeCompare(a[1].seen));
  const page=Math.min(Math.max(1,Math.ceil(cards.length/100)),Math.max(1,Math.floor(Number(params.get("p")))||1));
  const pageLink=(n:number)=>"/market?"+new URLSearchParams({q,tab:all?"all":"candidates",p:String(n)});
  return layout('<h2>'+(all?'全部模型':'未上架候選')+'</h2><p>'+(!live?.models.length?'Router 清單無法確認，未上架判定暫停。':'依即時 Router 清單及完整模型 ID 比對。候選需 PM 核對版本與別名。')+'</p><form><input type="hidden" name="tab" value="'+(all?'all':'candidates')+'"><input aria-label="搜尋" name="q" placeholder="搜尋模型、family、模態、通路" value="'+esc(q)+'"><button>搜尋</button></form><p>'+cards.length+' 筆 · 第 '+page+' 頁</p>'+
    table(["模型","Family／輸出","通路","Router","首次發現（UTC）","評估"],cards.slice((page-1)*100,page*100).map(([key,g])=>[link(parameter("model",key),key),esc(g.family+" · "+[...g.outputs].join(", ")),esc(g.sources.join(", ")),state(key,g.sources),esc(g.seen)+(g.baseline?" · 首掃":" · 新發現"),esc(g.decision)]))+
    '<nav>'+(page>1?link(pageLink(page-1),"上一頁"):"")+(page*100<cards.length?link(pageLink(page+1),"下一頁"):"")+'</nav>');
}
