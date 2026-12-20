import { inferCapabilities } from "@siraya/agent";
import type { MarketSource } from "./market-sources.js";

export interface UpstreamModelCandidate {
  id:string;
  provider?:string;
  url:string;
  field:string;
}
export interface Offer {
  id: string;
  key: string;
  family: string;
  inputs: string[];
  outputs: string[];
  url: string;
  modelUrl?: string;
  evidence: string;
  listed?: string;
  listedUrl?: string;
  deprecated?: string;
  eol?: string;
  lifecycle?: string;
  apiId?: string;
  idType?: string;
  accountListings?: string[];
  accountCalls?: {scope:string;at:string}[];
  rate?: Record<string, unknown>;
  classification?: {url:string;quote:string;upstream?:UpstreamModelCandidate};
  upstreamCandidates?: UpstreamModelCandidate[];
}
export function modelFamily(key:string,fallback:string){
  const id=key.split("/").at(-1)!.toLowerCase();
  const families:[RegExp,string][]=[
    [/^(?:dola-)?seedream/,"Seedream"],[/^(?:dola-)?seededit/,"SeedEdit"],
    [/^cogvideox/,"CogVideoX"],[/^cogview/,"CogView"],[/^cosyvoice/,"CosyVoice"],[/^paraformer/,"Paraformer"],
    [/^music-\d/,"MiniMax Music"],[/^image-\d/,"MiniMax Image"],[/^video-\d/,"MiniMax Video"],
    [/^chatgpt-image/,"GPT Image"],[/^chatgpt-4o/,"GPT"],[/^codex-/,"Codex"],[/^computer-use-/,"Computer Use"],
    [/^whisper-/,"Whisper"],[/^tts-/,"OpenAI TTS"],[/moderation/,"OpenAI Moderation"],
    [/^(?:babbage|davinci)-/,"GPT (legacy)"],
    [/^claude-/,"Claude"],[/^(gemini|gemma|imagen|veo|lyria)(?:-|\d)/,""],[/^gpt-/,"GPT"],
    [/^o[1-9](?:-|$)/,"OpenAI o-series"],[/^deepseek-/,"DeepSeek"],[/^grok-/,"Grok"],
    [/^qwen/,"Qwen"],[/^wan(?:\d|-)/,"Wan"],[/^glm-/,"GLM"],[/^(kimi|moonshot)-/,"Kimi"],
    [/^minimax-h|^hailuo/,"Hailuo"],[/^minimax-/,"MiniMax"],[/^speech-/,"MiniMax Speech"],
    [/^(?:dreamina-)?seedance/,"Seedance"],[/^(?:dreamina-)?seedream/,"Seedream"],[/^(?:dola-)?seed-/,"Seed"],[/^(hy\d|hy-|hunyuan)/,"Hunyuan"],[/^yt-video-/,"YT Video"],
    [/^llama-/,"Llama"],[/^(mistral|ministral|mixtral)-/,"Mistral"]
  ];
  if(/^text-embedding/.test(id))return key.startsWith("alibaba/")?"Alibaba Text Embeddings":"OpenAI Text Embeddings";
  const known=families.find(([pattern])=>pattern.test(id));
  if(known)return known[1]||id.split("-")[0].replace(/^./,c=>c.toUpperCase());
  const label=fallback.trim().toLowerCase().replace(/^(?:openai |anthropic |google |alibaba )/,"");
  if(!label||/^(?:other|audio|image|video|text|embedding|rerank|unknown)$/.test(label))return "Unclassified";
  return label.replace(/\b\w/g,c=>c.toUpperCase());
}
export function knownOutput(key:string):string|undefined {
  const id=key.split("/").at(-1)!.toLowerCase();
  if(/text-embedding|(?:^|-)embedding(?:-|$)/.test(id))return "embedding";
  if(/moderation/.test(id))return "classification";
  if(/^(?:(?:dola-|dreamina-)?seed(?:ream|edit)|cogview|glm-image|chatgpt-image|mai-image|hy-image|imagen-|image-\d|wanx?[\d.]+-(?:image|[ti]2i))/.test(id))return "image";
  if(/^(?:(?:dola-|dreamina-)?seedance|cogvideox|video-\d|veo-|sora-|hy-video-|yt-video-|happyhorse-|wanx?[\d.]+-(?:video|[tirk]f?2v|vace))/.test(id))return "video";
  if(/^(?:music-\d|speech-\d|tts(?:-|$)|cosyvoice-|lyria-|(?:dola-)?seed-audio-)|(?:^|-)tts(?:-|$)/.test(id))return "audio";
  if(/^(?:whisper-|paraformer-)|(?:^|-)(?:asr|transcribe)(?:-|$)/.test(id))return "text";
}
export function identity(id: string, owner?: string) {
  const full = id.toLowerCase();
  const [namespace, slug] = full.includes("/") ? full.split(/\/(.*)/s) : [owner || inferCapabilities({ id }).provider, full];
  const aliases: Record<string,string> = { "z-ai":"zhipu", "zai":"zhipu", "x-ai":"xai", "qwen":"alibaba", "moonshotai":"moonshot", "bytedance":"byteplus" };
  const vendor = namespace && (aliases[namespace] ?? namespace);
  return vendor && vendor !== "unknown" ? vendor + "/" + slug : full;
}
function offer(source: MarketSource, id: string, url: string, evidence: string): Offer {
  const slug = id.split("/").at(-1)!;
  const model = inferCapabilities({ id: slug });
  const owner = (source.id==="azure" && /^(?:sora-|whisper-|tts(?:-|$))/i.test(id) ? "openai" : undefined) ??
    ({ zai: "z-ai", xai: "x-ai", alibaba: "qwen", moonshot: "moonshotai" } as Record<string,string>)[source.id] ??
    (source.aggregator || ["openrouter","infron","aws","azure"].includes(source.id) ? undefined : source.id);
  return { id, key: source.aggregator&&!id.includes("/")?source.id+"/"+id.toLowerCase():identity(id,owner), family: model.family, inputs: model.inputModalities,
    outputs: model.outputModalities, url, evidence };
}
export function visibleText(html: string) {
  return html.replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/(?:h[1-6]|p|tr|li|section|div)>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi," | ").replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ")
    .replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"')
    .replace(/[^\S\n]+/g," ").replace(/ *\n\s*/g,"\n").trim();
}
export function readPage(source: MarketSource, html: string, url: string) {
  const clean = html.replace(/<(script|style|nav|aside|footer|header|svg)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
  const rows = new Map<string,Offer>();
  function add(id: string, evidence: string, link = url) {
    if (!id || id.length > 200 || /-(?:models|quickstart)$/.test(id)) return;
    const key = id.toLowerCase();
    const row=rows.get(key)??offer(source,id,link,evidence.slice(0,1400));
    // Require an explicit lifecycle label on a line mentioning only this model.
    if(source.pattern && [...evidence.matchAll(source.pattern)].length===1){
      row.listed??=dateOnly(evidence.match(/(?:release date|launched on|listed on)\s*[:|]?\s*(\d{4}-\d{2}-\d{2})/i)?.[1]);
      row.deprecated??=dateOnly(evidence.match(/(?:deprecation date|deprecated on)\s*[:|]?\s*(\d{4}-\d{2}-\d{2})/i)?.[1]);
      row.eol??=dateOnly(evidence.match(/(?:end of life|shutdown date|retires on|EOL)\s*[:|]?\s*(\d{4}-\d{2}-\d{2})/i)?.[1]);
    }
    rows.set(key,row);
  }
  if (source.links) {
    for (const match of clean.matchAll(/\bhref=["']([^"'<>]+)["']|\]\(([^\s)]+)\)/gi)) {
      let link: URL;
      try { link = new URL(match[1] ?? match[2],url); } catch { continue; }
      if (link.origin !== new URL(url).origin) continue;
      const id = source.links.exec(link.pathname)?.[1];
      if (id) {
        add(id,id,link.href);
        const row=rows.get(id.toLowerCase());
        if(row && link.protocol==="https:")row.modelUrl=link.href;
      }
    }
  } else if (source.pattern) {
    for (const line of visibleText(clean).split("\n")) {
      for (const m of line.matchAll(source.pattern)) add(m[0].replace(/[.-]+$/,""),line);
    }
  }
  return [...rows.values()];
}
async function request(url: string) {
  const response = await fetch(url,{signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw Error(new URL(url).host+new URL(url).pathname+" HTTP "+response.status);
  return response;
}
export async function getPage(url: string) {
  const response = await request(url);
  return { url:response.url || url, body:await response.text() };
}
function modalities(value: unknown) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value) ? value
    .map(item => typeof item === "string" ? item : item?.type)
    .filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}
const infronPageUrl=(api:string,page:number)=>api+"?page="+page+"&page_size=100";
async function catalogApi(source: MarketSource, api = source.api!) {
  const infron = source.id === "infron";
  const rows = new Map<string,Offer>();
  let received = 0;
  for (let page=1;page<=30;page++) {
    const url = infron ? infronPageUrl(api,page) : api;
    const payload = await (await request(url)).json() as {data: Record<string,unknown>[]; total?:number};
    if (!Array.isArray(payload.data)) throw Error("Unexpected catalog format");
    for (const item of payload.data) {
      const id = infron ? item.model_id_str : item.id;
      if (typeof id !== "string" || !id) throw Error("Missing model ID");
      if (infron && item.deprecated === true) continue;
      const row = offer(source,id,url,String(item.nickname || item.name || id));
      row.upstreamCandidates=aggregatorModelReferences(item,url);
      row.listed=dateOnly(infron ? item.create_time : item.created);
      row.deprecated=dateOnly(item.deprecated_at ?? item.deprecation_date);
      row.eol=dateOnly(item.eol_at ?? item.end_of_life ?? item.shutdown_date);
      const arch = item.architecture as Record<string,unknown> | undefined;
      const input = modalities(infron ? item.input_type : item.input_modalities ?? arch?.input_modalities);
      const output = modalities(infron ? item.output_type : item.output_modalities ?? arch?.output_modalities);
      if (input.length) row.inputs = input;
      if (output.length) row.outputs = output;
      row.rate = infron ? Object.fromEntries(Object.entries(item).filter(([key]) =>
        /price|_rules$|^(cost_type|is_free|currency)$/.test(key))) : (item.pricing_skus ?? item.pricing) as Offer["rate"];
      if (infron && typeof item.model_family_name === "string") row.family = item.model_family_name;
      rows.set(id.toLowerCase(),row);
    }
    received += payload.data.length;
    if (!infron || received === payload.total || (payload.total == null && payload.data.length<100)) return [...rows.values()];
    if (payload.data.length === 0) break;
  }
  throw Error("Incomplete catalog pagination");
}
const openRouterApiUrls=(source:MarketSource)=>[source.api!, ...source.supplementalApis ?? []];
async function openRouterCatalog(source: MarketSource) {
  const apis = openRouterApiUrls(source);
  const catalogs = await Promise.all(apis.map(async api => {
    const offers = await catalogApi(source, api);
    if (!offers.length) throw Error("Empty catalog: " + api);
    return offers;
  }));
  const rows = new Map<string, Offer>();
  for (const catalog of catalogs) {
    for (const row of catalog) {
      const id = row.id.toLowerCase();
      const existing = rows.get(id);
      if (!existing) rows.set(id, row);
      else if (row.url.endsWith("/videos/models")) {
        existing.url = row.url;
        existing.inputs = row.inputs;
        existing.outputs = row.outputs;
        if (row.rate) existing.rate = { ...existing.rate, ...row.rate };
      }
    }
  }
  return [...rows.values()];
}
export function readAggregatorCatalogue(source:MarketSource,body:string,url:string):Offer[] {
  const payload:unknown=JSON.parse(body);
  const envelope=payload as {data?:unknown;models?:unknown}|null;
  const items=Array.isArray(payload)?payload:envelope?.data??envelope?.models;
  if(!Array.isArray(items))return [];
  const rows=new Map<string,Offer>();
  for(const item of items){
    if(!item||typeof item!=="object")continue;
    const id=item.id??item.model_id??item.model_id_str;
    if(typeof id!=="string"||!validModelId(id))continue;
    const row=offer(source,id,url,typeof item.name==="string"?item.name.slice(0,400):id);
    row.upstreamCandidates=aggregatorModelReferences(item,url);
    const upstream=item.upstream_model_id??item.canonical_slug;
    const vendor=item.provider??item.publisher;
    if(typeof upstream==="string"&&validModelId(upstream)&&upstream.includes("/")){
      row.key=identity(upstream);
      row.evidence+=" · upstream model: "+upstream;
    }else if(!id.includes("/")&&typeof vendor==="string"&&/^[\w.-]+$/.test(vendor)){
      row.key=identity(id,vendor.toLowerCase());
      row.evidence+=" · provider: "+vendor;
    }
    const rate=item.pricing;
    if(rate&&typeof rate==="object"&&!Array.isArray(rate)&&Object.keys(rate).length)row.rate=rate;
    const input=modalities(item.architecture?.input_modalities);
    const output=modalities(item.architecture?.output_modalities);
    if(input.length)row.inputs=input;
    if(output.length)row.outputs=output;
    rows.set(id.toLowerCase(),row);
  }
  return [...rows.values()];
}
export function readDocumentCatalogue(source:MarketSource,body:string,url:string):Offer[] {
  const rows=new Map<string,Offer>();
  function add(id:string,evidence:string){
    if(!validModelId(id)||!(/[\/_.-]/.test(id)||/\d/.test(id)))return;
    if(!rows.has(id.toLowerCase()))rows.set(id.toLowerCase(),offer(source,id,url,evidence.slice(0,400)));
  }
  for(const row of readPage(source,body,url))rows.set(row.id.toLowerCase(),row);
  const content=body.replace(/\\+"/g,'"').replace(/&quot;|&#34;/g,'"');
  for(const match of content.matchAll(/(?:["'](?:model_id|modelId|model_slug|modelSlug|model_version|modelVersion)["']\s*:\s*|data-model-(?:id|slug)\s*=\s*)["']([^"'<>]+)["']/gi)){
    if(!/^(?:model[-_](?:id|name|version)|your[-_][\w.-]+)$/i.test(match[1]))add(match[1],match[0]);
  }
  for(const [header,...items] of documentedTables(body)){
    const column=header?.findIndex(cell=>/^(?:model(?:\s+(?:id|identifier|name|version))?|api model id)$/i.test(cell))??-1;
    if(column<0)continue;
    for(const row of items){
      const id=row[column]?.trim().replace(/^["'\x60]|["'\x60]$/g,"");
      if(id)add(id,row.join(" | "));
    }
  }
  for(const line of visibleText(body).split("\n")){
    for(const id of source.documentIds??[]){
      if(line.split(/[^a-z0-9_.\/:-]+/i).includes(id))add(id,line);
    }
    const id=line.match(/\b(?:api\s+)?model\s+(?:id|identifier|slug)\s*[:=]\s*["'\x60]?([\w./:-]+)/i)?.[1];
    if(id)add(id,line);
  }
  return [...rows.values()];
}
export function aggregatorModelReferences(item:Record<string,unknown>,url:string):UpstreamModelCandidate[]|undefined {
  const publisher=item.upstream_provider??item.original_provider??item.publisher??item.provider;
  const publisherName=typeof publisher==="string"?publisher:
    publisher&&typeof publisher==="object"?((publisher as {id?:unknown;name?:unknown}).id??(publisher as {name?:unknown}).name):undefined;
  const provider=typeof publisherName==="string"&&/^[\w .-]{2,80}$/.test(publisherName)?publisherName:undefined;
  const candidates:UpstreamModelCandidate[]=[];
  for(const field of ["upstream_model_id","original_model_id","provider_model_id","canonical_slug","hugging_face_id","huggingface_id"]){
    const id=item[field];
    if(typeof id==="string"&&validModelId(id))candidates.push({id,provider,url,field});
  }
  if(provider){
    const id=item.id??item.model_id_str??item.model_id;
    if(typeof id==="string"&&validModelId(id))candidates.push({id,provider,url,field:"catalogue ID + publisher"});
  }
  return candidates.length?candidates:undefined;
}
export function validModelId(id:string) {
  return id.length<=200&&/^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i.test(id);
}
function dateOnly(value:unknown) {
  if(typeof value==="number" && value>0 && value<253402300800) return new Date(value*1000).toISOString().slice(0,10);
  if(typeof value!=="string")return;
  const date=value.match(/^\d{4}-\d{2}-\d{2}(?=$|T| )/)?.[0];
  if(date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date)return date;
}
interface PriceProduct {sku:string;attributes:{model?:string;regionCode?:string;provider?:string;usagetype?:string}}
interface PriceTerm {effectiveDate:string;priceDimensions:Record<string,{unit:string;pricePerUnit:Record<string,string>;description:string}>}
const bedrockPriceCatalogues=["us-east-1","us-west-2","ap-southeast-1"].flatMap(region =>
  ["AmazonBedrock","AmazonBedrockFoundationModels"].map(service=>({
    region,service,url:"https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/"+service+"/current/"+region+"/index.json"
  })));
const bedrockMediaCards = [
  {name:"nova canvas",slug:"canvas",id:/\bamazon\.nova-canvas-v\d+:\d+\b/,verifiedApiId:"amazon.nova-canvas-v1:0",
    verifiedEol:"2026-09-30",inputs:["text","image"],output:"image"},
  {name:"nova reel",slug:"reel",id:/\bamazon\.nova-reel-v\d+:\d+\b/,verifiedApiId:"amazon.nova-reel-v1:0",
    verifiedEol:"2026-09-30",inputs:["text","image"],output:"video"},
  {name:"nova sonic 2.0",slug:"2-sonic",id:/\bamazon\.nova-2-sonic-v\d+:\d+\b/,verifiedApiId:"amazon.nova-2-sonic-v1:0",
    inputs:["audio"],output:"audio"},
  {name:"nova 2.5 sonic",slug:"2-5-sonic",id:/\bamazon\.nova-2-5-sonic-v\d+:\d+\b/,inputs:["text","audio"],output:"audio"}
];

const bedrockMediaCardUrl=(slug:string)=>"https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-"+slug+".html";
async function bedrockPriceCatalog(source:MarketSource) {
  const rows=new Map<string,Offer>();
  for(const {region,service,url} of bedrockPriceCatalogues) {
    const data=await (await request(url)).json() as {products:Record<string,PriceProduct>;terms:{OnDemand:Record<string,Record<string,PriceTerm>>}};
    let found=0;
    for(const p of Object.values(data.products)){
      const name=p.attributes.model?.trim();
      if(!name || p.attributes.regionCode!==region)continue;
      const terms=Object.values(data.terms.OnDemand[p.sku]??{});
      if(!terms.length)continue;
      found++;
      const id=name.toLowerCase(), row=rows.get(id)??offer(source,name,url,"AWS Price List · "+name);
      row.key="aws/"+id;
      row.rate??={};
      row.rate[p.sku]={region,source:url,usage:p.attributes.usagetype,terms:terms.flatMap(t=>Object.values(t.priceDimensions).map(d=>({date:t.effectiveDate,unit:d.unit,price:d.pricePerUnit,description:d.description})))};
      rows.set(id,row);
    }
    if(!found)throw Error("Empty AWS price catalogue for "+service+" / "+region);
  }
  await Promise.all(bedrockMediaCards.map(async card=>{
    const url=bedrockMediaCardUrl(card.slug);
    // Keep the regional price catalog usable when a public model card is blocked or unavailable.
    const doc=await getPage(url).catch(()=>undefined);
    const text=doc?visibleText(doc.body):"";
    const documentedId=text.match(card.id)?.[0];
    const existing=rows.get(card.name);
    const row=existing??(documentedId?offer(source,documentedId,url,card.name):undefined);
    if(!row)return;
    row.inputs=card.inputs;
    row.outputs=[card.output];
    row.apiId=documentedId??card.verifiedApiId;
    row.modelUrl=doc?.url??url;
    row.eol=publishedDate(text.match(/Model EOL date:\s*([A-Z][a-z]+ \d{1,2}, \d{4}|\d{4}-\d{2}-\d{2})/)?.[1]??"")??card.verifiedEol;
    if(row.eol&&Date.parse(row.eol)<=Date.now())row.lifecycle="Retired";
    rows.set(card.name,row);
  }));
  const sonic=rows.get("nova sonic");
  if(sonic){sonic.inputs=["audio"];sonic.outputs=["audio"];}
  const stability=rows.get("stability ai image services");
  if(stability)stability.outputs=["image"];
  return [...rows.values()];
}
function publishedDate(value:string){
    const iso=dateOnly(value);
    if(iso)return iso;
    if(!/^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(value))return;
    const date=new Date(value+" UTC");
    if(Number.isFinite(date.getTime()))return date.toISOString().slice(0,10);
}
export function readClaudeLifecycle(source:MarketSource, html:string, url:string) {
  const offers:Offer[]=[];
  for(const line of visibleText(html).split("\n")){
    const [id,status,deprecated,eol]=line.split("|").map(cell=>cell.trim().replace(/^`|`$/g,""));
    if(!/^claude-[\w.-]+$/.test(id)||!["Active","Legacy","Deprecated","Retired"].includes(status))continue;
    const row=offer(source,id,url,line);
    row.lifecycle=status;
    row.deprecated=publishedDate(deprecated??"");
    row.eol=publishedDate(eol??"");
    offers.push(row);
  }
  return offers;
}
function applyLifecycle(source:MarketSource, offers:Offer[], page:{body:string;url:string}) {
  const rows=new Map(offers.map(row=>[row.id.toLowerCase(),row]));
  function add(id:string, changes:Partial<Offer>, evidence:string){
    const row=rows.get(id)??offer(source,id,page.url,evidence);
    Object.assign(row,changes,{url:page.url,evidence});
    if(changes.listed)row.listedUrl=page.url;
    rows.set(id,row);
  }
  if(source.id==="google"){
    for(const table of page.body.matchAll(/{% table %}([\s\S]*?){% \/table %}/g)){
      if(!/\* Release date\s+\* Shutdown date/.test(table[1]))continue;
      for(const block of table[1].split(/^\s*---\s*$/m).slice(1)){
        const cells=Array.from(block.matchAll(/^\s*\* *(.*)$/gm),m=>m[1].trim());
        const id=cells[0]?.match(/^`((?:gemini|veo|imagen|lyria|gemma)-[\w.-]+)`$/)?.[1];
        if(id)add(id,{listed:publishedDate(cells[1]??""),eol:publishedDate(cells[2]??"")},block.trim());
      }
    }
  }else if(source.id==="openai"){
    for(const tr of page.body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
      const cells=Array.from(tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>visibleText(m[1]));
      const [end,models,status,,notice]=cells;
      if(!end||!models)continue;
      const eol=publishedDate(end);
      if(!eol||!["Deprecated","Shutdown","Retired"].includes(status))continue;
      for(const id of models.matchAll(/\b(?:gpt|chatgpt|o[1-9]|sora|tts|whisper|text|dall-e|davinci|babbage|omni|computer-use)[\w.-]*/g)){
        add(id[0],{eol,deprecated:publishedDate(notice??""),lifecycle:status==="Deprecated"?status:"Retired"},cells.join(" | "));
      }
    }
  }else{
    for(const tr of page.body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
      const cells=Array.from(tr[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>visibleText(m[1]).replace(/\u200b/g,""));
      const [id,version]=cells;
      const listed=publishedDate(version??"");
      if(/^seed[\w.-]+$/.test(id)&&listed)add(id,{listed},cells.join(" | "));
    }
  }
  return [...rows.values()];
}
export function documentedTables(html:string){
  return Array.from(html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi),table=>
    Array.from(table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),row=>
      Array.from(row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi),cell=>visibleText(cell[1]).trim())));
}
async function cloudVendorCatalogue(source:MarketSource){
  const alibaba=source.id==="alibaba";
  const page=await getPage(cloudCatalogueUrl(source));
  const rows=new Map<string,Offer>();
  const supported=(id:string)=>alibaba
    ? /^(?:qwen|qwq|qvq|wan|happyhorse-|cosyvoice|paraformer|sambert|fun-|gte-|text-embedding-|multimodal-embedding-|qwen-image|z-image)[a-z0-9._-]*$/i.test(id)
    : /^(?:hy\d|hy-|hunyuan)[a-z0-9._-]*$/i.test(id);
  const firstToken=(cell:string)=>cell?.match(/^[a-z][a-z0-9._-]*(?=\s|$)/i)?.[0];
  for(const [header,...body] of documentedTables(page.body)){
    const column=header?.findIndex(c=>alibaba?/^Model ID$/i.test(c):/model\s*[（(]调用参数[）)]/i.test(c))??-1;
    if(column<0)continue;
    for(const cells of body){
      const id=firstToken(cells[column]);
      if(!id||!supported(id))continue;
      const evidence=cells.join(" | ").slice(0,1400);
      const row=rows.get(id.toLowerCase())??offer(source,id,page.url,evidence);
      const target=cells[column].match(/(?:equivalent to|automatically routed to)\s+([a-z][\w.-]+)/i)?.[1];
      row.idType=target&&target.toLowerCase()!==id.toLowerCase()?"Alias / equivalent":
        row.idType??(/-(?:20\d{2}-\d{2}-\d{2}|\d{8})(?:-|$)/.test(id)?"Snapshot":"Documented API ID");
      if(target)row.apiId=target.replace(/\.$/,"");
      row.lifecycle="Active";
      rows.set(id.toLowerCase(),row);
    }
  }
  if(!rows.size)throw Error("No models read from official API ID columns");
  const notice=await getPage(cloudNoticeUrl(source));
  const tencentDate=visibleText(notice.body).match(/下线时间[：:]\s*北京时间\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  for(const [header,...body] of documentedTables(notice.body)){
    if(!header||!(alibaba?header[0]==="Date"&&header[1]==="Model IDs":/下线模型\s*model/.test(header[0])))continue;
    for(const cells of body){
      const date=alibaba?publishedDate(cells[0]?.match(/^[A-Z][a-z]+ \d{1,2}, \d{4}/)?.[0]??""):
        tencentDate&&[tencentDate[1],tencentDate[2].padStart(2,"0"),tencentDate[3].padStart(2,"0")].join("-");
      if(!date)continue;
      for(const value of alibaba?(cells[1]??"").split(/[,，](?![^()]*\))/):[cells[0]]){
        const id=firstToken(value?.trim());
        if(!id||!supported(id))continue;
        const existing=rows.get(id.toLowerCase());
        const scoped=/only|Token Plan/i.test(value);
        const row=existing??offer(source,id,notice.url,value);
        row.evidence=(row.evidence+" | "+notice.url+" | "+date+" | "+value).slice(-1400);
        if(!scoped){
          row.lifecycle="Deprecated";row.eol=date;
          if(!existing)row.idType="Historical API ID";
        }else if(!existing){
          row.lifecycle="Unknown";row.idType="Historical API ID";
        }
        const reroute=alibaba?value.match(/automatically routed to\s+([a-z][\w.-]+)/i)?.[1]:
          cells[2]==="是"?cells[1]:undefined;
        if(reroute){row.idType="Migration alias";row.apiId=reroute;}
        rows.set(id.toLowerCase(),row);
      }
    }
  }
  return {offers:[...rows.values()],page};
}
const vendorDocs:Record<string,string[]> = {
    deepseek:["https://api-docs.deepseek.com/updates/"],
    moonshot:["https://platform.kimi.ai/docs/models.md","https://platform.kimi.ai/blog/posts/changelog"],
    minimax:["https://platform.minimax.io/docs/faq/models.md"],
    zai:["https://docs.z.ai/api-reference/image/generate-image.md","https://docs.z.ai/api-reference/video/generate-video.md"],
  };

const modelArkIds=/\b(?:(?:dreamina-|dola-)?seed(?:ance|ream|edit)?-[\w.-]+-\d{6}|dola-seed-evolving)\b/gi;
function additionalCataloguesFor(source:MarketSource):Record<string,{url:string;ids:RegExp;format?:"code"|"modelark"|"resource-id";verifiedIds?:readonly string[];inputs?:string[];outputs?:string[]}[]> {
  return {
    azure:[
      {url:source.page,ids:/^sora-\d[\w.-]*$/i,format:"code",outputs:["video"]},
      {url:source.page,ids:/^tts(?:-hd)?$/i,format:"code",inputs:["text"],outputs:["audio"]},
      {url:source.page,ids:/^whisper(?:-\d+)?$/i,format:"code",inputs:["audio"],outputs:["text"]}
    ],
    google:[
      {url:"https://docs.cloud.google.com/gemini/platform/models/consumption-options/provisioned-throughput/supported-models?hl=en",
        ids:/^veo-\d[\w.-]*-generate-\d+$/i,format:"code",inputs:["text","image"],outputs:["video"]},
      {url:"https://docs.cloud.google.com/gemini/platform/models/gemini/omni-1-2-flash?hl=en",
        ids:/^gemini-omni-\d[\w.-]*-flash$/i,format:"code",inputs:["text","image","video"],outputs:["text","video"]},
      {url:"https://docs.cloud.google.com/gemini/platform/models/lyria/lyria-002?hl=en",
        ids:/^lyria-\d+$/i,format:"code",inputs:["text"],outputs:["audio"]}
    ],
    tencent:[
      {url:"https://cloud.tencent.com/document/product/1823/135738",ids:/^hy-video-[\w.-]+$/i,format:"code",inputs:["text","image"],outputs:["video"]},
      {url:"https://cloud.tencent.com/document/product/1823/135738",ids:/^yt-video-humanactor$/i,format:"code",inputs:["text","image","audio"],outputs:["video"]},
      {url:"https://cloud.tencent.com/document/product/1823/135745",ids:/^hy-image-v[\d.]+(?:-preview)?$/i,format:"code",inputs:["text","image"],outputs:["image"]},
      {url:"https://cloud.tencent.com/document/product/1823/141837",ids:/^hy-asr-[\d.]+(?:-preview)?$/i,format:"code",inputs:["audio","video"],outputs:["text"]}
    ],
    zai:[
      {url:"https://docs.z.ai/api-reference/audio/audio-transcriptions.md",ids:/\bglm-asr-\d[\w.-]*/gi,inputs:["audio"],outputs:["text"]}
    ],
    alibaba:[
      {url:"https://docs.modelstudio.console.alibabacloud.com/en/model-studio/newly-released-models",
        ids:/\bhappyhorse-\d+(?:\.\d+)+-(?:t2v|i2v|r2v|video-edit)\b/gi,outputs:["video"]}
    ],
    xai:[
      {url:source.pricing,ids:/\bgrok-(?:\d[\w.-]*|imagine-[\w.-]+|voice-[\w.-]+|embedding-[\w.-]+)/gi},
      {url:"https://docs.grok.com/developers/models/speech-to-text",ids:/\bgrok-voice-transcribe-[\w.-]+/gi}
    ],
    byteplus:[
      {url:source.page,ids:modelArkIds,format:"modelark"},
      {url:source.pricing,ids:modelArkIds,format:"modelark"},
      {url:"https://docs.byteplus.com/en/docs/byteplusvoice/unidirectional_tts_http",
        ids:/\b(?:seed-tts-\d+(?:\.\d+)+|volc\.service_type\.1000009)\b/gi,format:"resource-id",
        verifiedIds:["seed-tts-1.0","seed-tts-2.0","volc.service_type.1000009"],inputs:["text"],outputs:["audio"]},
      {url:"https://docs.byteplus.com/en/docs/byteplusvoice/asraudiofile",
        ids:/\bvolc\.(?:bigasr|seedasr)\.auc\b/gi,format:"resource-id",
        verifiedIds:["volc.bigasr.auc","volc.seedasr.auc"],inputs:["audio"],outputs:["text"]}
    ]
  };
}

const googleFallbackCatalogue="https://aistudio.google.com/llms.txt";
const modelArkFallbackCatalogue="https://docs.byteplus.com/zh-CN/docs/modelark/model-list?redirect=1";
const cloudCatalogueUrl=(source:MarketSource)=>source.id==="alibaba"?source.pricing:source.page;
const cloudNoticeUrl=(source:MarketSource)=>source.id==="alibaba"
  ?"https://www.alibabacloud.com/help/en/model-studio/model-depreciation":"https://cloud.tencent.com/announce/detail/2602";

export function modelCatalogueUrls(source:MarketSource):string[] {
  const urls = source.id==="aws" ? bedrockPriceCatalogues.map(entry=>entry.url)
    : source.id==="openrouter" ? openRouterApiUrls(source)
    : source.id==="infron" ? [infronPageUrl(source.api!,1)]
    : [cloudCatalogueUrl(source)];
  if(source.id==="aws")urls.push(...bedrockMediaCards.map(card=>bedrockMediaCardUrl(card.slug)));
  if(source.id==="google")urls.push(googleFallbackCatalogue);
  if(source.id==="byteplus")urls.push(modelArkFallbackCatalogue);
  if(source.id==="alibaba"||source.id==="tencent")urls.push(cloudNoticeUrl(source));
  urls.push(...(vendorDocs[source.id]??[]), ...(additionalCataloguesFor(source)[source.id]??[]).map(entry=>entry.url));
  return [...new Set(urls)];
}

export async function collect(source: MarketSource) {
  const api = source.id==="openrouter" || source.id==="infron";
  let offers: Offer[], page: Awaited<ReturnType<typeof getPage>> | undefined;
  if(source.id==="kling"){
    page=await getPage(source.page);
    const docs=[...new Set(page.body.match(/https:\/\/kling\.ai\/document-api\/api\/(?:image|video)\/[\w/-]+\/(?:text-to-video|video-omni|image-generation)\.md/g)??[])];
    const models=new Map<string,Offer>();
    for(let i=0;i<docs.length;i+=4){
      const batch=await Promise.all(docs.slice(i,i+4).map(getPage));
      for(const doc of batch){
        const output=doc.url.includes("/api/image/")?"image":"video";
        for(const m of doc.body.matchAll(/(?:\bPath:\s*[`'"]+|https:\/\/api-singapore\.klingai\.com)\/(text-to-video|omni-video|image-generation)\/(kling-[a-z0-9][\w.-]*)[`'"]/gi)){
          const apiId=m[2].toLowerCase();
          const id=output==="image"&&!apiId.startsWith("kling-image-")?apiId.replace(/^kling-/,"kling-image-"):apiId;
          if(models.has(id))continue;
          const row=offer(source,id,doc.url,"POST "+source.api+"/"+m[1]+"/"+apiId);
          row.key=identity(id,"kuaishou");
          row.family="Kling";
          row.inputs=["text"];
          row.outputs=[output];
          row.apiId=apiId;
          row.lifecycle="Unknown";
          row.idType="Documented endpoint";
          models.set(id,row);
        }
      }
    }
    offers=[...models.values()];
  }
  else if(source.id==="alibaba"||source.id==="tencent"){
    ({offers,page}=await cloudVendorCatalogue(source));
  }
  else if(source.id==="anthropic"){
    page=await getPage(source.page);
    offers=readClaudeLifecycle(source,page.body,page.url);
  }
  else if(source.id==="aws") offers=await bedrockPriceCatalog(source);
  else if (source.id==="openrouter") offers = await openRouterCatalog(source);
  else if (api) offers = await catalogApi(source);
  else if(source.id==="google") {
    offers=[];
    for(const url of [source.page,googleFallbackCatalogue]) {
      page=await getPage(url).catch(()=>undefined);
      if(page) offers=readPage(source,page.body,page.url);
      if(offers.length)break;
    }
  }
  else {
    page = await (source.read??getPage)(source.page);
    offers = source.catalogueFormat==="json"?readAggregatorCatalogue(source,page.body,page.url):
      source.catalogueFormat==="document"?readDocumentCatalogue(source,page.body,page.url):readPage(source,page.body,page.url);
  }
  if(vendorDocs[source.id]){
    const merged=new Map(offers.map(row=>[row.id.toLowerCase(),row]));
    for(const url of vendorDocs[source.id]){
      const doc=await getPage(url);
      const content=doc.body.includes("<html")?visibleText(doc.body):doc.body;
      let section="";
      let publicationDate:string|undefined;
      for(const line of content.split("\n")){
        if(/^\s*#{1,6} /.test(line))section=line.trim();
        const headingDate=line.trim().match(/^(?:#{1,6}\s+)?(?:Date:\s*)?(\d{4}-\d{2}-\d{2})(?:\s|$)/)?.[1];
        if(headingDate)publicationDate=dateOnly(headingDate);
        // Catalogue rows and explicit version identifiers exclude article slugs and prose.
        const ids=source.id==="moonshot"?line.match(/(?<=`)(?:kimi-|moonshot-v)[\w.-]+(?=`)/gi)
          :source.id==="minimax"?line.match(/(?<=\|\s|\[)(?:MiniMax-[MH][\w.-]+|(?:speech|music|image|video)-\d[\w.-]*)(?=\s*\||\])/gi)
          :source.pattern?line.match(source.pattern):null;
        if(!ids||(!/\||`/.test(line)&&!["zai","deepseek","alibaba"].includes(source.id)))continue;
        for(const raw of ids){
          const id=raw.toLowerCase().replace(/[.-]+$/,"");
          if(/(?:-models|-series|-quickstart|-api|-latest-model)$/.test(id)||id.length>70)continue;
          if(source.id==="deepseek"&&!/^deepseek-(?:chat|reasoner|flash|v\d[^ ]*\d|v\d(?:\.\d+)*-(?:pro|flash))$/.test(id))continue;
          const existing=merged.get(id);
          const row=existing??offer(source,raw,doc.url,line.slice(0,1400));
          if(source.id==="moonshot"&&/deprecated models/i.test(section)){
            row.lifecycle="Deprecated";row.url=doc.url;row.evidence=line.slice(0,1400);
          }
          if((source.id==="alibaba"&&/release-notes/.test(url)||source.id==="deepseek")&&
             publicationDate&&/\b(?:officially release|launched|now available|has been upgraded to)\b/i.test(line)&&!row.listed){
            row.listed=publicationDate;row.listedUrl=doc.url;
          }
          if(source.id==="deepseek"&&id==="deepseek-v4.1-flash-1017"&&/use\s+[`"]?deepseek-flash/i.test(line)){
            row.apiId="deepseek-flash";row.evidence=line.slice(0,1400);row.url=doc.url;
          }
          merged.set(id,row);
        }
      }
    }
    if(source.id==="minimax"){
      const notes=await getPage(vendorDocs.minimax[0]);
      if(/November 18, 2026:\*\* These models will be retired/i.test(notes.body)){
        for(const [id,row] of merged)if(/^minimax-m2\.[57](?:-highspeed)?$/.test(id)){
          row.eol="2026-11-18";row.url=notes.url;
          row.evidence="Pay-as-you-go API retirement notice: November 18, 2026.";
        }
      }
    }
    offers=[...merged.values()].filter(row=>!/^music-\d[\d.]*-[a-z]+-[a-z]+/i.test(row.id));
  }
  const additionalCatalogues=additionalCataloguesFor(source);
  if(additionalCatalogues[source.id]){
    const merged=new Map(offers.map(row=>[row.key,row]));
    const docs=new Map<string,{url:string;body:string}>();
    if(page)docs.set(source.page,page);
    for(const extra of additionalCatalogues[source.id]){
      let doc=docs.get(extra.url)??await getPage(extra.url).catch(error=>{
        if(!extra.verifiedIds?.length)throw error;
        return {url:extra.url,body:""};
      });
      if(extra.format==="modelark"&&extra.url===source.page&&!doc.body.match(extra.ids)){
        doc=await getPage(modelArkFallbackCatalogue);
      }
      docs.set(extra.url,doc);
      // ModelArk serves model IDs inside serialized tables as well as rendered markup.
      const content=doc.body;
      const ids=extra.format==="code"
        ? Array.from(content.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/gi),m=>visibleText(m[1])).filter(id=>extra.ids.test(id))
        : extra.format==="resource-id"||extra.format==="modelark" ? content.match(extra.ids)??[] : undefined;
      // Keep documented resource IDs when the docs host serves an empty page shell.
      const entries=ids ? [...new Set([...ids,...extra.verifiedIds??[]])].map(id=>offer(source,id,doc.url,id))
        : readPage({...source,links:undefined,pattern:extra.ids},content,doc.url);
      for(const entry of entries){
        const row=merged.get(entry.key)??entry;
        if(extra.inputs)row.inputs=extra.inputs;
        if(extra.outputs)row.outputs=extra.outputs;
        if(extra.format==="resource-id")row.idType="API resource ID";
        merged.set(entry.key,row);
      }
    }
    offers=[...merged.values()];
    for(const row of offers){
      if(/^grok-imagine-image|^(?:dreamina-)?seed(?:ream|edit)-/.test(row.id.toLowerCase()))row.outputs=["image"];
      if(/^grok-imagine-video|^(?:dreamina-)?seedance-/.test(row.id.toLowerCase()))row.outputs=["video"];
      if(/^grok-voice-transcribe-/.test(row.id.toLowerCase())){row.inputs=["audio"];row.outputs=["text"];}
      else if(/^grok-voice-/.test(row.id.toLowerCase()))row.outputs=["audio"];
      if(/^grok-embedding-/.test(row.id.toLowerCase()))row.outputs=["embedding"];
    }
  }
  if (!offers.length) throw Error("No model entries found");
  const supplement:Record<string,string>={google:"https://aistudio.google.com/docs/deprecations.md",openai:"https://developers.openai.com/api/docs/deprecations",byteplus:"https://docs.byteplus.com/en/docs/modelark/lts-mechanism"};
  if(supplement[source.id])offers=applyLifecycle(source,offers,await getPage(supplement[source.id]));
  if(source.id==="anthropic"){
    const notes=await getPage("https://platform.claude.com/docs/en/release-notes/overview.md");
    let date:string|undefined;
    const byId=new Map(offers.map(row=>[row.id,row]));
    for(const line of notes.body.split("\n")){
      const heading=line.match(/^#{2,4}\s+(.+)$/);
      if(heading)date=publishedDate(heading[1].trim())??date;
      if(!date)continue;
      const model=line.match(/(?:launched|released|introducing)[^`\n]{0,120}\(`(claude-[\w.-]+)`\)/i);
      const row=model&&byId.get(model[1]);
      if(row&&!row.listed){row.listed=date;row.listedUrl=notes.url;}
    }
  }
  for(const row of offers){
    const output=knownOutput(row.key);
    if(output)row.outputs=[output];
  }
  return {offers, page};
}
