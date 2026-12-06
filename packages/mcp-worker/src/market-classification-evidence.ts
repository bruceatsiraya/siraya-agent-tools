import {publicSearchUrls,reader,siteDomain,siteLinks,sourcesFor} from "./market-discovery.js";
import {discoverPublisherWebsite,originLookupKeys,originPublisherNames,resolveCatalogueAliases} from "./market-aggregator-aliases.js";
import type {Offer} from "./market-reader.js";
import type {MarketEnv} from "./market-scan.js";
import {isAggregatorSource,type MarketSource} from "./market-sources.js";

type Page={url:string;body:string};
type SearchTarget={source:MarketSource;offers:Offer[]};
const docPath=/docs?|api|model|pricing|changelog|release|updates|announcement|guide|speech|audio|video|music|voice/i;
const normalize=(text:string)=>text.toLowerCase().replace(/[\s_.-]+/g,"-");

export function officialModelAliases(offer:Offer) {
  const identifiers=[offer.id,offer.apiId,offer.key,...originLookupKeys(offer),...(offer.upstreamCandidates??[]).map(item=>item.id)].flatMap(value=>value?[value,value.split("/").at(-1)!]:[]);
  const aliases=identifiers.flatMap(id=>[id,id.replace(/_/g," "),id.replace(/(?<=\d)-(?=\d)/g,".")]);
  return [...new Set(aliases)].filter(id=>/^[\w .:/+-]{2,160}$/.test(id));
}

export async function researchOfficialPages(env:MarketEnv,source:MarketSource,offers:Offer[],initial:Page[]) {
  if(!isAggregatorSource(source)){
    const pages=await researchTarget({source,offers},initial);
    return new Map(offers.map(offer=>[offer.id,pages]));
  }
  await resolveCatalogueAliases(env,source,offers).catch(()=>undefined);
  const originals=(await sourcesFor(env.SIRAYA_METADATA)).filter(item=>!isAggregatorSource(item));
  const exact=(await env.SIRAYA_METADATA.prepare(
    "SELECT source,model_key FROM market_offers WHERE source IN (SELECT value FROM json_each(?)) "+
    "AND model_key IN (SELECT value FROM json_each(?))"
  ).bind(JSON.stringify(originals.map(item=>item.id)),JSON.stringify([...new Set(offers.flatMap(originLookupKeys))]))
    .all<{source:string;model_key:string}>()).results;
  const owners=new Map(exact.map(item=>[item.model_key,item.source]));
  const targets:SearchTarget[]=[];
  const unresolved=new Map<string,Offer[]>();
  const publisherKey=(value:string)=>value.toLowerCase().replace(/[^a-z0-9]/g,"");
  const registered=originals.map(item=>({
    source:item, names:[item.id,item.name,new URL(item.docs).hostname.split(".").at(-2)??""].map(publisherKey)
  }));
  for(const offer of offers){
    const exactSource=originLookupKeys(offer).map(key=>owners.get(key)).find(Boolean);
    const names=originPublisherNames(offer).filter(name=>name!==publisherKey(source.id)&&!/^(?:vendor|aggregator)domain/.test(name));
    const owner=registered.find(item=>item.source.id===exactSource)??registered.find(item=>item.names.some(name=>names.includes(name)));
    if(owner){
      const target=targets.find(item=>item.source.id===owner.source.id);
      if(target)target.offers.push(offer);
      else targets.push({source:owner.source,offers:[offer]});
    }else if(names.length){
      const key=names[0];
      unresolved.set(key,[...(unresolved.get(key)??[]),offer]);
    }
  }
  const found=await Promise.allSettled([...unresolved].slice(0,6).map(async ([name,pending])=>{
    const cacheKey="market:publisher-domain:v1:"+name;
    let domain=await env.SIRAYA_REGISTRY.get(cacheKey);
    if(domain===null){
      domain=(await discoverPublisherWebsite(name))?.domain??"unresolved";
      await env.SIRAYA_REGISTRY.put(cacheKey,domain,{expirationTtl:3600});
    }
    if(domain==="unresolved"||!domain)return;
    const url="https://"+domain;
    return {source:{id:name,name,page:url,docs:url,pricing:url},offers:pending};
  }));
  for(const item of found)if(item.status==="fulfilled"&&item.value)targets.push(item.value);
  const researched=await Promise.allSettled(targets.map(async target=>{
    const pages=await researchTarget(target,[]);
    return target.offers.map(offer=>[offer.id,pages] as const);
  }));
  return new Map(researched.flatMap(result=>result.status==="fulfilled"?result.value:[]));
}

async function researchTarget(target:SearchTarget,initial:Page[]) {
  const {source,offers}=target;
  const roots=[...new Set([source.docs,source.page,source.pricing,...initial.map(page=>page.url)].map(url=>new URL(url).origin))];
  const domains=[...new Set(roots.map(url=>siteDomain(new URL(url).hostname)))];
  const readers=new Map(domains.map(domain=>[domain,reader(domain)]));
  const trusted=(url:URL)=>url.protocol==="https:"&&!url.port&&!url.username&&!url.password&&
    domains.some(domain=>url.hostname===domain||url.hostname.endsWith("."+domain));
  const read=(value:string)=>{
    const url=new URL(value);
    const domain=domains.find(domain=>url.hostname===domain||url.hostname.endsWith("."+domain));
    if(!domain||!trusted(url))throw Error("URL is outside the official documentation domains");
    return readers.get(domain)!(url.href);
  };
  const direct=[...new Set([source.docs,source.page,source.pricing,
    ...roots.slice(0,2).flatMap(root=>["/llms.txt","/docs/llms.txt","/sitemap.xml"].map(path=>new URL(path,root).href))
  ])].filter(url=>!initial.some(page=>page.url===url));
  const queries=[];
  const terms=offers.map(offer=>{
    const slug=(offer.upstreamCandidates?.find(item=>item.field!=="catalogue ID + publisher")?.id??offer.apiId??offer.id).split("/").at(-1)!;
    const label=slug.replace(/_/g," ");
    return label===slug?'"'+slug+'"':'("'+slug+'" OR "'+label+'")';
  }).filter(term=>/^[\w .:/+"()-]+$/.test(term));
  for(let offset=0;offset<terms.length;offset+=3){
    queries.push(terms.slice(offset,offset+3).join(" OR "));
  }
  const docsHost=new URL(source.docs).hostname;
  const [rootResults,search]=await Promise.all([
    Promise.allSettled(direct.map(read)),
    Promise.allSettled(queries.slice(0,4).map(query=>publicSearchUrls("site:"+docsHost+" ("+query+") documentation API release notes")))
  ]);
  const pages=[...initial,...rootResults.flatMap(result=>result.status==="fulfilled"?[result.value]:[])];
  const searched=search.flatMap(result=>result.status==="fulfilled"?result.value:[]).filter(trusted).map(url=>url.href);
  const linksFrom=(page:Page)=>domains.flatMap(domain=>siteLinks(page.body,page.url,domain));
  const links=[...new Set([...searched,...pages.flatMap(linksFrom)])];
  const sitemaps=links.filter(url=>/sitemap[^/]*\.xml$/i.test(url)&&!pages.some(page=>page.url===url)).slice(0,2);
  const children=await Promise.allSettled(sitemaps.map(read));
  links.push(...children.flatMap(result=>result.status==="fulfilled"?linksFrom(result.value):[]));
  const normalized=offers.flatMap(offer=>officialModelAliases(offer).map(alias=>normalize(alias.split("/").at(-1)!)));
  const topics=[...new Set(normalized.flatMap(alias=>alias.split("-").filter(word=>/^[a-z]{4,}$/.test(word))))];
  const ranked=[...new Set(links)].filter(url=>!pages.some(page=>page.url===url)&&docPath.test(new URL(url).pathname))
    .map(url=>{
      const label=normalize(url);
      const score=normalized.some(alias=>label.includes(alias))?12:topics.filter(topic=>label.includes(topic)).length*3;
      return {url,score:score+(searched.includes(url)?5:0)+(/changelog|release|updates|api-reference/i.test(label)?1:0)};
    }).sort((a,b)=>b.score-a.score).slice(0,10);
  const linked=await Promise.allSettled(ranked.map(({url})=>read(url)));
  return [...pages,...linked.flatMap(result=>result.status==="fulfilled"?[result.value]:[])]
    .filter(page=>!/\/(?:sitemap[^/]*\.xml|llms\.txt)$/.test(new URL(page.url).pathname));
}
