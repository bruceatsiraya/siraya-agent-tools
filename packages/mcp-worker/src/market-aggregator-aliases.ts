import {publicSearchUrls,reader,siteDomain} from "./market-discovery.js";
import {collect,documentedTables,getPage,identity,type Offer,type UpstreamModelCandidate} from "./market-reader.js";
import type {MarketEnv} from "./market-scan.js";
import type {MarketSource} from "./market-sources.js";

const comparable=(value:string)=>value.toLowerCase().replace(/[\s_.-]+/g,"-");
const providerLabel=(value:string)=>value.toLowerCase().replace(/[^a-z0-9]/g,"");

export async function resolveCatalogueAliases(env:MarketEnv,source:MarketSource,offers:Offer[]) {
  const cacheKey="market:upstream-catalogue:v1:"+source.id;
  const cached=await env.SIRAYA_REGISTRY.get(cacheKey);
  let catalogue:Map<string,UpstreamModelCandidate[]>;
  if(cached)catalogue=new Map(JSON.parse(cached));
  else{
    catalogue=new Map();
    if(source.catalogueFormat==="json"||source.id==="openrouter"||source.id==="infron"){
      const rows=await collect(source).then(result=>result.offers).catch(()=>[]);
      for(const row of rows){
        if(row.upstreamCandidates?.length)catalogue.set(row.id.toLowerCase(),row.upstreamCandidates);
      }
      if(rows.length)await env.SIRAYA_REGISTRY.put(cacheKey,JSON.stringify([...catalogue]),{expirationTtl:3600}).catch(()=>undefined);
    }
  }
  for(const offer of offers){
    const published=catalogue.get(offer.id.toLowerCase());
    if(published?.length)offer.upstreamCandidates=published;
  }
  const unresolved=offers.filter(offer=>!offer.upstreamCandidates?.length);
  if(unresolved.length&&(source.id==="aws"||source.id==="azure"||source.aggregator&&source.catalogueFormat!=="json")){
    const tableKey="market:upstream-table:v1:"+source.id;
    const stored=await env.SIRAYA_REGISTRY.get(tableKey);
    const listed=new Map<string,UpstreamModelCandidate[]>(stored?JSON.parse(stored):[]);
    if(!stored){
    const where=new URL(source.docs).hostname;
    const read=source.read??getPage;
    const addresses=[source.docs,source.pricing,source.page].filter(url=>!/\.(?:json|ya?ml)$/i.test(new URL(url).pathname));
    const found=await publicSearchUrls("site:"+where+" "+source.name+" supported models model ID model provider catalogue");
    const trusted=new Set([source.docs,source.page,source.pricing].map(url=>new URL(url).origin));
    const selected=found.filter(url=>url.protocol==="https:"&&trusted.has(url.origin)&&!url.username&&!url.password&&
      /models?|catalog|supported/i.test(url.pathname)).slice(0,3);
    const pages=await Promise.allSettled([...new Set([...addresses,...selected.map(url=>url.href)])].slice(0,5).map(read));
    for(const result of pages){
      if(result.status!=="fulfilled")continue;
      for(const [header,...rows] of documentedTables(result.value.body)){
        const idCol=header?.findIndex(cell=>/^(?:(?:foundation |original |upstream |provider |api )?model id|model identifier)$/i.test(cell))??-1;
        const aliasCol=header?.findIndex(cell=>/^(?:model(?: name)?|display name|alias|catalog(?:ue)? name)$/i.test(cell))??-1;
        const providerCol=header?.findIndex(cell=>/^(?:provider|model provider|publisher|developer)$/i.test(cell))??-1;
        if(idCol<0||aliasCol<0)continue;
        for(const row of rows){
          const name=row[aliasCol], id=row[idCol]?.replace(/^["']|["']$/g,"");
          if(!name||!id||!/^[a-z0-9][\w./:-]{1,199}$/i.test(id))continue;
          const provider=providerCol>=0?row[providerCol]:undefined;
          const key=comparable(name);
          const entries=listed.get(key)??[];
          if(!entries.some(item=>item.id===id&&item.provider===provider)){
            entries.push({id,provider,url:result.value.url,field:"published model catalogue alias"});
            listed.set(key,entries);
          }
        }
      }
    }
    if(pages.some(page=>page.status==="fulfilled")){
      await env.SIRAYA_REGISTRY.put(tableKey,JSON.stringify([...listed]),{expirationTtl:3600}).catch(()=>undefined);
    }
    }
    for(const offer of unresolved){
      const published=listed.get(comparable(offer.id))??listed.get(comparable(offer.id.split("/").at(-1)!));
      if(published?.length)offer.upstreamCandidates=published;
    }
  }
}

export function originLookupKeys(offer:Offer) {
  const keys=new Set([offer.key,identity(offer.id)]);
  for(const candidate of offer.upstreamCandidates??[]){
    keys.add(identity(candidate.id,candidate.provider?.toLowerCase()));
    if(candidate.provider&&candidate.id.includes(".")){
      const [prefix,...parts]=candidate.id.split(".");
      if(providerLabel(prefix)===providerLabel(candidate.provider))keys.add(identity(parts.join("."),candidate.provider.toLowerCase()));
    }
  }
  return [...keys];
}

export function originPublisherNames(offer:Offer) {
  const names=[...originLookupKeys(offer).flatMap(key=>key.includes("/")?[key.split("/")[0]]:[]),
    ...(offer.upstreamCandidates??[]).flatMap(candidate=>candidate.provider?[candidate.provider]:[])];
  const aliases:Record<string,string>={zhipu:"zai",kuaishou:"kling","x-ai":"xai"};
  return [...new Set(names.map(value=>providerLabel(aliases[value.toLowerCase()]??value)))];
}

export async function discoverPublisherWebsite(publisher:string) {
  if(!/^[a-z0-9]{4,40}$/.test(publisher))return;
  const found=await publicSearchUrls(publisher+" official AI model publisher developer documentation");
  for(const url of found){
    const domain=siteDomain(url.hostname);
    if(url.protocol!=="https:"||url.port||url.username||url.password||
      providerLabel(domain.split(".")[0])!==publisher)continue;
    const home=await reader(domain)("https://"+domain).catch(()=>undefined);
    if(!home)continue;
    const title=home.body.match(/<title[^>]*>([^<]+)/i)?.[1];
    if(title&&providerLabel(title).includes(publisher))return {domain,home};
  }
}
