import {readPage} from "./market-reader.js";
import {marketSources,type MarketSource} from "./market-sources.js";

type Definition={id:string;name:string;page:string;pricing:string;docs:string;api?:string;documentedIds?:boolean;domain?:string};
const modelLinks=/\/(?:models?|model-library)\/([a-z0-9][a-z0-9._-]*\d[a-z0-9._-]*)\/?$/i;
const documentedIds=/\b(?:[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)*_v\d+(?:_\d+)*|v\d+(?:\.\d+)+-\d{8})\b/g;
const docsPath=/\b(?:docs?|developers?|documentation|api-reference|openapi|llms\.txt)\b/i;
const cataloguePath=/(?:^|[/_-])(?:models?|model-(?:list|library|catalog|catalogue|overview|reference)|changelog|release-notes)(?:[/.?#_-]|$)/i;
const pricingPath=/(?:^|[/_-])(?:pricing|credits|pay-as-you-go)(?:[/.?#_-]|$)/i;

function marketSource(definition:Definition):MarketSource {
  const domain=definition.domain;
  return {...definition,
    ...(definition.documentedIds?{pattern:documentedIds}:{links:modelLinks}),
    ...(domain?{read:(address:string)=>reader(domain)(address)}:{})
  };
}

export function isKlingRequest(value:string){
  return /^(?:kling(?: ai)?|(?:https?:\/\/)?(?:app\.)?kling(?:ai)?\.(?:ai|com)\/?|可灵|可靈)$/i.test(value.trim());
}
export async function sourcesFor(db:D1Database):Promise<MarketSource[]> {
  const rows=await db.prepare("SELECT definition FROM market_source_requests WHERE definition IS NOT NULL ORDER BY requested DESC").all<{definition:string}>();
  const sources=new Map(marketSources.map(source=>[source.id,source]));
  for(const row of rows.results){
    const definition=JSON.parse(row.definition) as Definition;
    if(!sources.has(definition.id))sources.set(definition.id,marketSource(definition));
  }
  return [...sources.values()];
}

interface Provider{name:string;slug:string;privacy_policy_url?:string;terms_of_service_url?:string}
async function directory() {
  const res=await fetch("https://openrouter.ai/api/v1/providers",{signal:AbortSignal.timeout(5000)});
  if(!res.ok)throw Error("Provider directory unavailable");
  return (await res.json() as {data:Provider[]}).data;
}
function officialOrigin(p:Provider) {
  try{
    const a=new URL(p.privacy_policy_url!),b=new URL(p.terms_of_service_url!);
    if(a.origin===b.origin && publicHttps(a))return a.origin;
  }catch{}
}
function publicHttps(url:URL) {
  return url.protocol==="https:" && !url.port && !url.username && !url.password &&
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) &&
    !/\.(?:local|localhost|internal|test|invalid|example|onion|home|lan|arpa)$/i.test(url.hostname);
}
function siteDomain(host:string) {
  return host.replace(/^(?:www|docs|developers|developer|api|platform)\./,"");
}
function onDomain(url:URL,domain:string) {
  return publicHttps(url) && (url.hostname===domain || url.hostname.endsWith("."+domain));
}
function decode(value:string) {
  return value.replace(/&amp;|&#38;/g,"&").replace(/&quot;/g,'"');
}
function siteLinks(content:string,base:string,domain:string) {
  return [...new Set([...content.matchAll(/(?:href\s*=\s*["']([^"'<> ]+)|\]\(([^)\s]+)\)|<loc>\s*([^<]+?)\s*<\/loc>)/gi)].flatMap(match=>{
    try{
      const url=new URL(decode(match[1]??match[2]??match[3]),base);
      if(onDomain(url,domain))return [url.href];
    }catch{}
    return [];
  }))];
}
function publicIPv4(address:string) {
  const [a,b,c]=address.split(".").map(Number);
  return a>0 && a<224 && a!==10 && a!==127 && !(a===100&&b>=64&&b<=127) &&
    !(a===169&&b===254) && !(a===172&&b>=16&&b<=31) &&
    !(a===192&&(b===168||b===0||b===88&&c===99)) &&
    !(a===198&&(b===18||b===19||b===51&&c===100)) && !(a===203&&b===0&&c===113);
}
async function verifyPublicDns(host:string) {
  const answers=await Promise.all([1,28].map(async type=>{
    const response=await fetch("https://cloudflare-dns.com/dns-query?name="+encodeURIComponent(host)+"&type="+type,
      {headers:{accept:"application/dns-json"},redirect:"manual",signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error("Public DNS verification unavailable");
    const result=await response.json() as {Status:number;Answer?:{type:number;data:string}[]};
    if(result.Status!==0)throw Error("Website did not resolve in public DNS");
    return (result.Answer??[]).filter(answer=>answer.type===type).map(answer=>answer.data);
  }));
  if(!answers.flat().length || answers[0].some(ip=>!publicIPv4(ip)) ||
    answers[1].some(ip=>!/^[23][0-9a-f]{3}:/i.test(ip)||/^(?:2001:[0-9a-f]{0,2}:|2001:db8:|2002:|3fff:)/i.test(ip))){
    throw Error("Website must resolve to public addresses");
  }
}
function reader(domain:string) {
  const verified=new Map<string,Promise<void>>();
  return async function read(address:string) {
    let url=new URL(address);
    const signal=AbortSignal.timeout(10000);
    for(let redirects=0;redirects<=4;redirects++){
      if(!onDomain(url,domain))throw Error("Discovery redirect left the verified domain");
      url.hash="";
      const check=verified.get(url.hostname)??verifyPublicDns(url.hostname);
      verified.set(url.hostname,check);
      await check;
      const res=await fetch(url,{redirect:"manual",signal});
      const location=res.headers.get("location");
      if([301,302,303,307,308].includes(res.status) && location){
        await res.body?.cancel();
        url=new URL(location,url);
        continue;
      }
      if(!res.ok)throw Error("Discovery HTTP "+res.status+" at "+url.hostname);
      return {url:url.href,body:await res.text()};
    }
    throw Error("Too many discovery redirects");
  };
}

async function searchOrigins(name:string) {
  const query=encodeURIComponent(name+" official AI developer API documentation");
  const endpoints=["https://www.bing.com/search?format=rss&q="+query,"https://html.duckduckgo.com/html/?q="+query];
  const responses=await Promise.allSettled(endpoints.map(async endpoint=>{
    const res=await fetch(endpoint,{signal:AbortSignal.timeout(7000),headers:{"user-agent":"Mozilla/5.0"}});
    if(!res.ok)return [];
    const body=await res.text();
    const matches=endpoint.includes("bing.com")
      ? body.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>/gi)
      : body.matchAll(/class="result__a"[^>]*href="([^"]+)"/gi);
    return Array.from(matches,match=>{
      try{
        const link=new URL(decode(match[1]),endpoint);
        return new URL(link.searchParams.get("uddg")??link.href);
      }catch{return null;}
    });
  }));
  const brand=name.toLowerCase().replace(/[^a-z0-9]/g,"").replace(/ai$/,"");
  return [...new Set(responses.flatMap(result=>result.status==="fulfilled"?result.value:[]).flatMap(url=>{
    if(!url||!publicHttps(url)||!brand)return [];
    const domain=siteDomain(url.hostname);
    const label=domain.split(".")[0].replace(/-/g,"");
    return label.startsWith(brand)?["https://"+domain]:[];
  }))].slice(0,4);
}
function website(value:string) {
  if(!/^(?:https?:\/\/|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::|\/|$))/i.test(value))return;
  const url=new URL(/^https?:\/\//i.test(value)?value:"https://"+value);
  if(!publicHttps(url))throw Error("Use a public HTTPS website without credentials or a custom port");
  return url;
}
function title(body:string,domain:string) {
  const label=body.match(/<meta\b[^>]*property=["']og:site_name["'][^>]*content=["']([^"'<>]+)["']/i)?.[1]
    ?? body.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.split(/\s+[|:–—-]\s+/)[0];
  return (label?decode(label).trim():domain).slice(0,80);
}
async function inspect(origin:string,provider?:Provider) {
  const domain=siteDomain(new URL(origin).hostname);
  const read=reader(domain);
  const home=await read(origin);
  const paths=new Set(siteLinks(home.body,home.url,domain));
  const support=[...paths].filter(address=>docsPath.test(new URL(address).hostname+new URL(address).pathname))
    .sort((a,b)=>new URL(a).pathname.length-new URL(b).pathname.length).slice(0,6);
  const homeOrigin=new URL(home.url).origin;
  const documents=await Promise.allSettled([...new Set([
    ...support, new URL("/sitemap.xml",homeOrigin).href,
    ...[...new Set(support.map(address=>new URL(address).origin))].slice(0,3).map(address=>new URL("/llms.txt",address).href)
  ])].map(read));
  const docPages=documents.flatMap(result=>result.status==="fulfilled"?[result.value]:[]);
  for(const doc of docPages){
    for(const address of siteLinks(doc.body,doc.url,domain))paths.add(address);
  }
  const candidates=[...paths].filter(address=>cataloguePath.test(new URL(address).pathname))
    .sort((a,b)=>Number(docsPath.test(b))-Number(docsPath.test(a))).slice(0,10);
  const prices=[...paths].filter(address=>pricingPath.test(new URL(address).pathname+new URL(address).hash)).slice(0,6);
  if(!prices.length)throw Error("Official website found at "+homeOrigin+"; pricing page needs verification");
  const [pages,pricing]=await Promise.all([
    Promise.allSettled(candidates.map(read)),Promise.allSettled(prices.map(read))
  ]);
  const price=pricing.find(result=>result.status==="fulfilled")?.value;
  if(!price)throw Error("Official pricing page could not be read");
  const identity={id:provider?"vendor-"+provider.slug:"vendor-domain-"+domain,name:provider?.name??title(home.body,domain)};
  for(const page of [...pages.flatMap(result=>result.status==="fulfilled"?[result.value]:[]),...docPages,home]){
    if(/\/(?:sitemap\.xml|llms\.txt)$/.test(new URL(page.url).pathname))continue;
    const definition:Definition={...identity,page:page.url,pricing:price.url,docs:docPages.find(doc=>support.includes(doc.url))?.url??page.url,domain};
    if(readPage(marketSource(definition),page.body,page.url).length)return definition;
    definition.documentedIds=true;
    if(readPage(marketSource(definition),page.body,page.url).length)return definition;
  }
  throw Error("Official website found at "+homeOrigin+"; catalogue has no readable model identifiers");
}
export async function discover(db:D1Database,name:string):Promise<MarketSource|undefined> {
  try{
    if(isKlingRequest(name)){
      await db.prepare("UPDATE market_source_requests SET detail=? WHERE name=?").bind("Enabled as Kling AI",name).run();
      return marketSources.find(source=>source.id==="kling");
    }
    const supplied=website(name);
    const providers=await directory().catch(()=>[]);
    const provider=providers.find(candidate=>{
      const origin=officialOrigin(candidate);
      return origin && (supplied
        ? onDomain(supplied,siteDomain(new URL(origin).hostname))
        : [candidate.name.toLowerCase(),candidate.slug].includes(name.toLowerCase()));
    });
    const official=provider&&officialOrigin(provider);
    const origins=supplied?[supplied.origin]:official?[official]:await searchOrigins(name);
    if(!origins.length)throw Error("Official domain could not be found; enter the vendor's HTTPS website");
    let error:unknown;
    for(const origin of origins){
      try{
        const definition=await inspect(origin,provider);
        // Preserve the existing source ID when a verified domain is rediscovered through another input.
        const existing=await db.prepare("SELECT definition FROM market_source_requests WHERE definition IS NOT NULL AND (json_extract(definition,'$.domain')=? OR json_extract(definition,'$.id')=?) ORDER BY requested LIMIT 1")
          .bind(definition.domain,definition.id).first<{definition:string}>();
        if(existing)definition.id=(JSON.parse(existing.definition) as Definition).id;
        await db.prepare("UPDATE market_source_requests SET definition=?,detail=? WHERE name=?")
          .bind(JSON.stringify(definition),"Enabled as "+definition.name+" ("+definition.domain+")",name).run();
        return marketSource(definition);
      }catch(reason){error=reason;}
    }
    throw error;
  }catch(error){
    await db.prepare("UPDATE market_source_requests SET detail=? WHERE name=?").bind(error instanceof Error?error.message.slice(0,350):"Discovery failed",name).run();
  }
}
