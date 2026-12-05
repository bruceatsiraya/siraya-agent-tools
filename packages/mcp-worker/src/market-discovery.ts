import {marketSources,type MarketSource} from "./market-sources.js";

type Definition={id:string;name:string;page:string;pricing:string;docs:string;api?:string};
/** New vendors use structured model-detail links until a specialised connector is added. */
const modelLinks=/\/(?:models?|model-library)\/([a-z0-9][a-z0-9._-]*\d[a-z0-9._-]*)\/?$/i;
export async function sourcesFor(db:D1Database):Promise<MarketSource[]> {
  const rows=await db.prepare("SELECT definition FROM market_source_requests WHERE definition IS NOT NULL ORDER BY name").all<{definition:string}>();
  return marketSources.concat(rows.results.map(r=>({...JSON.parse(r.definition) as Definition,links:modelLinks})));
}
interface Provider{name:string;slug:string;privacy_policy_url?:string;terms_of_service_url?:string}
async function directory() {
  const res=await fetch("https://openrouter.ai/api/v1/providers",{signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error("Provider directory unavailable");
  return (await res.json() as {data:Provider[]}).data;
}
function officialOrigin(p:Provider) {
  // Both independently published legal links must point to the same public host.
  try{
    const a=new URL(p.privacy_policy_url!),b=new URL(p.terms_of_service_url!);
    if(a.origin===b.origin && a.protocol==="https:" && !a.port && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(a.hostname))return a.origin;
  }catch{}
}
function siteLinks(html:string,base:string) {
  const domain=new URL(base).hostname.replace(/^www\./,"");
  return [...new Set([...html.matchAll(/href=["']([^"'<> ]+)["']/gi)].flatMap(m=>{
    try{const url=new URL(m[1].replace(/&amp;/g,"&"),base);url.hash="";
      if(url.protocol==="https:" && !url.port && !url.username && !url.password && (url.hostname===domain || url.hostname.endsWith("."+domain)))return [url.href];
    }catch{}
    return [];
  }))];
}
async function read(url:string) {
  const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error("Discovery HTTP "+res.status);
  return res.text();
}
export async function discover(db:D1Database,name:string) {
  try{
    const input=name.trim().toLowerCase();
    const providers=await directory();
    const p=providers.find(p=>[p.name.toLowerCase(),p.slug,officialOrigin(p),officialOrigin(p)+"/"].includes(input));
    const origin=p && officialOrigin(p);
    if(!origin || !p)throw Error("官方網域尚待核實，可由維護者補充專用來源");
    const home=await read(origin);
    const links=siteLinks(home,origin);
    const docs=links.find(u=>/\/\/docs\.|\/docs\/?$|\/developers\/?$/.test(u))??origin;
    if(docs!==origin)links.push(...siteLinks(await read(docs),docs));
    const page=links.find(u=>/\/(?:models|model-library|model-catalog)\/?$/.test(u));
    const pricing=links.find(u=>/\/pricing\/?$/.test(u));
    if(!page || !pricing)throw Error("已找到官方網站 "+origin+"，模型目錄或價格頁待核對");
    if(!siteLinks(await read(page),page).some(u=>modelLinks.test(new URL(u).pathname)))throw Error("目錄使用特殊格式，需要專用解析器");
    const api=links.find(u=>/\/v\d+\/models\/?$/.test(u));
    const definition={id:"vendor-"+p.slug,name:p.name,page,pricing,docs,api};
    await db.prepare("UPDATE market_source_requests SET definition=?,detail=? WHERE name=?").bind(JSON.stringify(definition),"已啟用",name).run();
  }catch(error){
    await db.prepare("UPDATE market_source_requests SET detail=? WHERE name=?").bind(error instanceof Error?error.message:"探索失敗",name).run();
  }
}
