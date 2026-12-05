import { inferCapabilities } from "@siraya/agent";
import type { MarketSource } from "./market-sources.js";

export interface Offer {
  id: string;
  key: string;
  family: string;
  inputs: string[];
  outputs: string[];
  url: string;
  evidence: string;
  rate?: Record<string, unknown>;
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
  const owner = ({ zai: "z-ai", xai: "x-ai", alibaba: "qwen", moonshot: "moonshotai" } as Record<string,string>)[source.id] ??
    (["openrouter","infron","aws","azure"].includes(source.id) ? undefined : source.id);
  return { id, key: identity(id, owner), family: model.family, inputs: model.inputModalities,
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
    if (!rows.has(key)) rows.set(key, offer(source,id,link,evidence.slice(0,1400)));
  }
  if (source.id === "aws") {
    for (const match of html.matchAll(/\[([^\]]+)\]\((model-card-([\w-]+)\.md)\)/g)) {
      add(match[3],match[1],new URL(match[2],url).href);
    }
  } else if (source.links) {
    for (const match of clean.matchAll(/\bhref=["']([^"'<>]+)["']/gi)) {
      let link: URL;
      try { link = new URL(match[1],url); } catch { continue; }
      if (link.origin !== new URL(url).origin) continue;
      const id = source.links.exec(link.pathname)?.[1];
      if (id) add(id,id,link.href);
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
  if (!response.ok) throw Error(new URL(url).hostname+" HTTP "+response.status);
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
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}
async function catalogApi(source: MarketSource) {
  const infron = source.id === "infron";
  const rows = new Map<string,Offer>();
  let received = 0;
  for (let page=1;page<=30;page++) {
    const url = source.api! + (infron ? "?page="+page+"&page_size=100" : "");
    const payload = await (await request(url)).json() as {data: Record<string,unknown>[]; total?:number};
    if (!Array.isArray(payload.data)) throw Error("Unexpected catalog format");
    for (const item of payload.data) {
      const id = infron ? item.model_id_str : item.id;
      if (typeof id !== "string" || !id) throw Error("Missing model ID");
      if (infron && item.deprecated === true) continue;
      const row = offer(source,id,url,String(item.nickname || item.name || id));
      const arch = item.architecture as Record<string,unknown> | undefined;
      const input = modalities(infron ? item.input_type : arch?.input_modalities);
      const output = modalities(infron ? item.output_type : arch?.output_modalities);
      if (input.length) row.inputs = input;
      if (output.length) row.outputs = output;
      row.rate = infron ? Object.fromEntries(Object.entries(item).filter(([key]) =>
        /price|_rules$|^(cost_type|is_free|currency)$/.test(key))) : item.pricing as Offer["rate"];
      if (infron && typeof item.model_family_name === "string") row.family = item.model_family_name;
      rows.set(id.toLowerCase(),row);
    }
    received += payload.data.length;
    if (!infron || received === payload.total || (payload.total == null && payload.data.length<100)) return [...rows.values()];
    if (payload.data.length === 0) break;
  }
  throw Error("Incomplete catalog pagination");
}
export async function collect(source: MarketSource) {
  const api = source.id==="openrouter" || source.id==="infron";
  let offers: Offer[], page: Awaited<ReturnType<typeof getPage>> | undefined;
  if (api) offers = await catalogApi(source);
  else {
    page = await getPage(source.page);
    offers = readPage(source,page.body,page.url);
  }
  if (!offers.length) throw Error("No model entries found");
  return {offers, page};
}
