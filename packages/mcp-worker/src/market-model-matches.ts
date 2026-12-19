import {identity,validModelId,type UpstreamModelCandidate} from "./market-reader.js";
import {isAggregatorSource,type MarketSource} from "./market-sources.js";

interface ModelReference {
  source: string;
  id: string;
  model_key: string;
  upstream: string | null;
  verified_upstream: string | null;
  api_id: string | null;
  id_type: string | null;
}

const documentedModelIds = new Map([
  // https://docs.mistral.ai/resources/release-notes/2026-12-17-mistral-5-nano-and-flash-public-preview
  ["mistral/mistral-5-0-flash", "mistral/mistral-5-flash"],
  ["mistral/mistral-5-0-nano", "mistral/mistral-5-nano"],
]);

// Bedrock Price List labels and the exact IDs from the publisher's model cards.
// https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards-anthropic.html
const bedrockCards = new Map([
  ["claude 3 haiku","claude-3-haiku-20240307"],
  ["claude sonnet 4","claude-sonnet-4-20250514"],
  ["claude opus 4.1","claude-opus-4-1-20250805"],
  ["claude haiku 4.5","claude-haiku-4-5-20251001"],
  ["claude sonnet 4.5","claude-sonnet-4-5-20250929"],
  ["claude opus 4.5","claude-opus-4-5-20251101"],
  ["claude sonnet 4.6","claude-sonnet-4-6"],
  ["claude opus 4.6","claude-opus-4-6"],
  ["claude opus 4.7","claude-opus-4-7"],
  ["claude opus 4.8","claude-opus-4-8"],
  ["claude sonnet 5","claude-sonnet-5"],
  ["claude opus 5","claude-opus-5"],
  ["claude fable 5","claude-fable-5"],
  ["claude mythos 5","claude-mythos-5"],
  ["claude fable 5.1","claude-fable-5-1"],
  ["claude mythos 5.1","claude-mythos-5-1"],
  ["claude fable 5.2","claude-fable-5-2"],
  ["claude mythos 5.2","claude-mythos-5-2"],
  ["claude haiku 5.5","claude-haiku-5-5"],
  ["claude sonnet 5.5","claude-sonnet-5-5"],
  ["claude opus 5.5","claude-opus-5-5"],
]);

export function bedrockModelPage(id: string) {
  const name = id.trim().toLowerCase();
  const baseId = bedrockClaudeKey(id)?.split("/")[1];
  const label = bedrockCards.has(name) ? name : [...bedrockCards].find(([,model]) => model === baseId)?.[0];
  if (label) {
    return "https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-" + label.replace(/[ .]/g,"-") + ".html";
  }
}

function modelKey(key: string) {
  // https://openrouter.ai/mistralai
  const normalized = key.includes("/") ? identity(key.replace(/^mistralai\//i, "mistral/")) : key.toLowerCase();
  return documentedModelIds.get(normalized) ?? normalized;
}

function referencedKey(reference: UpstreamModelCandidate) {
  if (!validModelId(reference.id)) return;
  if (reference.id.includes("/")) return modelKey(reference.id);
  if (reference.provider && /^[a-z0-9][\w.-]*$/i.test(reference.provider)) {
    return modelKey(reference.provider + "/" + reference.id);
  }
}

function openRouterKey(id: string, references: UpstreamModelCandidate[]) {
  const canonical = references.find(reference => reference.field === "canonical_slug");
  if (!canonical) return;
  const claude = /^anthropic\/claude-(?:(\d)\.(\d+)-(opus|sonnet|haiku)|(opus|sonnet|haiku)-(\d)(?:\.(\d+))?)-(\d{8})$/.exec(canonical.id);
  if (claude && id.startsWith("anthropic/claude-")) {
    const [,beforeMajor,beforeMinor,beforeName,afterName,afterMajor,afterMinor,date] = claude;
    const major = beforeMajor ?? afterMajor;
    const minor = beforeMinor ?? afterMinor;
    const dated = Number(major) < 4 || (major === "4" && Number(minor ?? 0) < 6);
    const version = minor ? major + "-" + minor : major;
    return "anthropic/claude-" + (beforeName ?? afterName) + "-" + version + (dated ? "-" + date : "");
  }
  return referencedKey(canonical);
}

function bedrockClaudeKey(id: string) {
  const card = bedrockCards.get(id.trim().toLowerCase());
  if (card) return "anthropic/" + card;
  // https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions
  const match = /^anthropic\.(claude-(?:opus|sonnet|haiku|fable|mythos)-\d+(?:-\d+)?(?:-\d{8})?)(?:-v1(?::0)?)?$/i.exec(id);
  if (match) return "anthropic/" + match[1].toLowerCase();
}

export async function matchingMarketOffers(db: D1Database, sources: MarketSource[], requested: string) {
  const sourceById = new Map(sources.map(source => [source.id, source]));
  const records = (await db.prepare(
    "SELECT source,id,model_key,json_extract(payload,'$.upstreamCandidates') upstream," +
    "json_extract(payload,'$.classification.upstream') verified_upstream," +
    "json_extract(payload,'$.apiId') api_id,json_extract(payload,'$.idType') id_type FROM market_offers ORDER BY source,id"
  ).all<ModelReference>()).results.filter(row => sourceById.has(row.source));
  const isOriginal = (row: ModelReference) => !isAggregatorSource(sourceById.get(row.source)!);
  const ownKey = (row: ModelReference) => {
    // Discovery adds vendor- to named first-party sources. Strip that prefix
    // only from their own exact catalogue IDs, never from an unrelated listing.
    const publisher = /^vendor-(?!domain-)([\w.-]+)$/.exec(row.source)?.[1];
    if (publisher && isOriginal(row) && row.model_key === row.source+"/"+row.id.toLowerCase()) {
      return modelKey(publisher+"/"+row.id);
    }
    return modelKey(row.model_key);
  };
  const originals = new Set(records.filter(isOriginal).map(ownKey));
  const grouped = records.map(row => {
    const own = ownKey(row);
    // Claude 4.6 and later use pinned, dateless official IDs. Some
    // aggregators spell the same version with a dot instead of a hyphen.
    const dottedClaude = /^anthropic\/claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)\.(\d+)$/.exec(own);
    if (!isOriginal(row) && dottedClaude &&
      (Number(dottedClaude[1])>4 || (dottedClaude[1]==="4" && Number(dottedClaude[2])>=6))) {
      const official = own.replace(".","-");
      if(originals.has(official))return {row,key:official};
    }
    if (row.id_type === "Alias / equivalent" && row.api_id && validModelId(row.api_id) && own.includes("/")) {
      const target = modelKey(row.api_id.includes("/") ? row.api_id : own.split("/")[0]+"/"+row.api_id);
      if (originals.has(target)) return {row, key: target};
    }
    if (isOriginal(row) || originals.has(own)) return {row, key: own};

    const bedrock = row.source === "aws" ? bedrockClaudeKey(row.id) : undefined;
    if (bedrock) return {row, key: bedrock};

    const candidates: UpstreamModelCandidate[] = row.upstream ? JSON.parse(row.upstream) : [];
    const verified: UpstreamModelCandidate | null = row.verified_upstream ? JSON.parse(row.verified_upstream) : null;
    const targets = new Set<string>();
    for (const candidate of candidates.filter(candidate =>
      ["upstream_model_id","original_model_id","provider_model_id"].includes(candidate.field))) {
      const target = referencedKey(candidate);
      if (target) targets.add(target);
    }
    // A documented catalogue alias also needs the original provider evidence saved by classification.
    if (verified?.field === "published model catalogue alias") {
      const target = referencedKey(verified);
      if (target) targets.add(target);
    }
    const [explicit] = targets;
    const target = targets.size === 1 ? explicit : targets.size === 0 && row.source === "openrouter"
      ? openRouterKey(row.id,candidates) : undefined;
    return {row, key: target && originals.has(target) ? target : own};
  });

  const exact = grouped.filter(({row}) => row.model_key === requested);
  const keys = new Set(exact.map(({key}) => key));
  const [matchedKey] = keys;
  const normalized = matchedKey ?? modelKey(requested);
  const matches = keys.size > 1 ? exact : grouped.filter(({key}) => key === normalized);
  const rows = matches.map(({row}) => row);
  const primary = rows.find(row => row.model_key === normalized) ?? rows.find(isOriginal) ?? rows[0];
  return {rows, key: keys.size > 1 ? requested : primary?.model_key ?? requested, normalized: keys.size > 1 ? requested : normalized};
}
