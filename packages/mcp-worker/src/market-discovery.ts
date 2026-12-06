import {readPage} from "./market-reader.js";
import {marketSources,type MarketSource} from "./market-sources.js";

type Definition={id:string;name:string;page:string;pricing:string;docs:string;api?:string;documentedIds?:boolean};
/** New vendors use structured model-detail links until a specialised connector is added. */
const modelLinks=/\/(?:models?|model-library)\/([a-z0-9][a-z0-9._-]*\d[a-z0-9._-]*)\/?$/i;
// Versioned API identifiers in documentation, such as family_variant_v2.
const documentedIds=/\b[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)*_v\d+(?:_\d+)*\b/g;
function marketSource(definition:Definition):MarketSource {
  return definition.documentedIds?{...definition,pattern:documentedIds}:{...definition,links:modelLinks};
}
export function isKlingRequest(value:string){
  return /^(?:kling(?: ai)?|(?:https?:\/\/)?(?:app\.)?kling(?:ai)?\.(?:ai|com)\/?|可灵|可靈)$/i.test(value.trim());
}
export async function sourcesFor(db:D1Database):Promise<MarketSource[]> {
  const rows=await db.prepare("SELECT definition FROM market_source_requests WHERE definition IS NOT NULL ORDER BY name").all<{definition:string}>();
  return marketSources.concat(rows.results.map(r=>marketSource(JSON.parse(r.definition) as Definition)));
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
function onDomain(url:URL,domain:string) {
  return url.protocol==="https:" && !url.port && !url.username && !url.password &&
    (url.hostname===domain || url.hostname.endsWith("."+domain));
}
function siteLinks(html:string,base:string,domain:string) {
  return [...new Set([...html.matchAll(/href=["']([^"'<> ]+)["']/gi)].flatMap(m=>{
    try{const url=new URL(m[1].replace(/&amp;/g,"&"),base);url.hash="";
      if(onDomain(url,domain))return [url.href];
    }catch{}
    return [];
  }))];
}
async function read(address:string,domain:string) {
  let url=new URL(address);
  const signal=AbortSignal.timeout(12000);
  for(let redirects=0;redirects<=4;redirects++){
    if(!onDomain(url,domain))throw Error("Discovery redirect left the verified domain");
    const res=await fetch(url,{redirect:"manual",signal});
    const location=res.headers.get("location");
    if([301,302,303,307,308].includes(res.status) && location){
      await res.body?.cancel();
      url=new URL(location,url);
      continue;
    }
    if(!res.ok)throw Error("Discovery HTTP "+res.status);
    return {url:url.href,body:await res.text()};
  }
  throw Error("Too many discovery redirects");
}
export async function discover(db:D1Database,name:string) {
  try{
    const input=name.trim().toLowerCase();
    if(isKlingRequest(input)){
      await db.prepare("UPDATE market_source_requests SET detail=? WHERE name=?").bind("Enabled as Kling AI",name).run();
      return;
    }
    const providers=await directory();
    const p=providers.find(provider=>{
      if([provider.name.toLowerCase(),provider.slug].includes(input))return true;
      const official=officialOrigin(provider);
      if(!official)return false;
      try{
        const supplied=new URL(input.includes("://")?input:"https://"+input);
        return onDomain(supplied,new URL(official).hostname.replace(/^www\./,""));
      }catch{return false;}
    });
    const origin=p && officialOrigin(p);
    if(!origin || !p)throw Error("Official domain needs verification");
    const domain=new URL(origin).hostname.replace(/^www\./,"");
    const home=await read(origin,domain);
    const links=siteLinks(home.body,home.url,domain);
    const docsLinks=links.filter(address=>{
      const url=new URL(address);
      return /^docs\./.test(url.hostname)||/^\/(?:docs|developers|documentation|api-reference)(?:\/|$)/.test(url.pathname);
    }).slice(0,6);
    const docs=await Promise.allSettled(docsLinks.map(address=>read(address,domain)));
    for(const result of docs){
      if(result.status==="fulfilled")links.push(...siteLinks(result.value.body,result.value.url,domain));
    }
    // Sitemaps expose documentation routes that aren't linked in the rendered navigation.
    const sitemap=await read(new URL("/sitemap.xml",home.url).href,domain).catch(()=>undefined);
    if(sitemap){
      for(const match of sitemap.body.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)){
        try{
          const url=new URL(match[1].replace(/&amp;/g,"&"));
          if(onDomain(url,domain))links.push(url.href);
        }catch{}
      }
    }
    const paths=[...new Set(links)];
    const candidates=paths.filter(address=>
      /\/(?:models|model-(?:list|library|catalog|catalogue|overview|reference))(?:\.md)?\/?$/.test(new URL(address).pathname)
    ).sort((a,b)=>Number(/\/docs\//.test(b))-Number(/\/docs\//.test(a))).slice(0,8);
    const pricing=paths.find(address=>/\/(?:pricing|api-pricing|model-pricing)\/?$/.test(new URL(address).pathname));
    if(!candidates.length || !pricing)throw Error("Official website found at "+origin+"; catalogue or pricing page needs verification");
    const pricingPage=await read(pricing,domain);
    const pages=await Promise.allSettled(candidates.map(address=>read(address,domain)));
    const identity={id:"vendor-"+p.slug,name:p.name};
    for(const result of pages){
      if(result.status==="rejected")continue;
      const page=result.value;
      const definition:Definition={...identity,page:page.url,pricing:pricingPage.url,docs:docsLinks[0]??home.url};
      if(!readPage(marketSource(definition),page.body,page.url).length){
        definition.documentedIds=true;
        if(!readPage(marketSource(definition),page.body,page.url).length)continue;
      }
      await db.prepare("UPDATE market_source_requests SET definition=?,detail=? WHERE name=?").bind(JSON.stringify(definition),"Enabled",name).run();
      return;
    }
    throw Error("No supported model identifiers found on the official catalogue pages");
  }catch(error){
    await db.prepare("UPDATE market_source_requests SET detail=? WHERE name=?").bind(error instanceof Error?error.message:"Discovery failed",name).run();
  }
}
