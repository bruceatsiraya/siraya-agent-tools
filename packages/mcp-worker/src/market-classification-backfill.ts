import {classifyMarketOffers} from "./market-classification.js";
import {sourceAcceptsScan,sourcesFor} from "./market-discovery.js";
import {modelFamily,type Offer} from "./market-reader.js";
import type {MarketEnv} from "./market-scan.js";

export async function queueMarketClassification(env:MarketEnv,models?:ReadonlySet<string>,unmatchedOnly=false) {
  const db=env.SIRAYA_METADATA;
  const active=new Set((await sourcesFor(db)).filter(source=>!source.disabled).map(source=>source.id));
  const rows=(await db.prepare(
    "SELECT o.source,o.id,o.payload FROM market_offers o JOIN "+
    "(SELECT source,max(at) at FROM market_runs WHERE kind='catalog' AND status='ok' GROUP BY source) latest "+
    "ON o.source=latest.source AND o.last_seen=latest.at WHERE json_type(o.payload,'$.classification') IS NULL "+
    (unmatchedOnly?"AND EXISTS (SELECT 1 FROM market_classification_backfill b WHERE b.source=o.source AND b.model_id=o.id "+
      "AND (b.result='No matching model identifier in the official pages checked' OR b.result LIKE 'Aggregator supplied a candidate original ID%') )":"")
  ).all<{source:string;id:string;payload:string}>()).results;
  const ids=rows.filter(row=>{
    if(!active.has(row.source)||models&&!models.has(row.id.toLowerCase()))return false;
    const offer=JSON.parse(row.payload) as Offer;
    return modelFamily(offer.key,offer.family)==="Unclassified";
  });
  for(let index=0;index<ids.length;index+=50){
    await db.batch(ids.slice(index,index+50).map(row=>db.prepare(
      "INSERT INTO market_classification_backfill(source,model_id) VALUES(?,?) "+
      "ON CONFLICT(source,model_id) DO UPDATE SET result='',lease_until='',claim='' WHERE result<>''"
    ).bind(row.source,row.id)));
  }
}

export async function marketClassificationProgress(db:D1Database) {
  return (await db.prepare(
    "SELECT count(*) total,count(*) FILTER(WHERE result='') pending,"+
    "count(*) FILTER(WHERE result='Classified') classified FROM market_classification_backfill"
  ).first<{total:number;pending:number;classified:number}>())??{total:0,pending:0,classified:0};
}

export async function runMarketClassificationBatch(env:MarketEnv) {
  const db=env.SIRAYA_METADATA, now=new Date(), at=now.toISOString();
  const claim=crypto.randomUUID();
  const lease=new Date(now.getTime()+120000).toISOString();
  const rows=(await db.prepare(
    "UPDATE market_classification_backfill SET claim=?,lease_until=? WHERE result='' AND lease_until<=? AND source=("+
    "SELECT source FROM market_classification_backfill WHERE result='' AND lease_until<=? "+
    "ORDER BY CASE WHEN source LIKE 'vendor-%' THEN 0 ELSE 1 END,source LIMIT 1) "+
    "AND model_id IN (SELECT model_id FROM market_classification_backfill pending "+
    "WHERE pending.source=market_classification_backfill.source AND result='' AND lease_until<=? ORDER BY model_id LIMIT 12) "+
    "RETURNING source,model_id"
  ).bind(claim,lease,at,at,at).all<{source:string;model_id:string}>()).results;
  if(!rows.length)return marketClassificationProgress(db);
  const sourceId=rows[0].source;
  const source=(await sourcesFor(db)).find(item=>item.id===sourceId&&!item.disabled);
  const offers=(await db.prepare(
    "SELECT payload FROM market_offers WHERE source=? AND id IN (SELECT value FROM json_each(?))"
  ).bind(sourceId,JSON.stringify(rows.map(row=>row.model_id))).all<{payload:string}>()).results.map(row=>JSON.parse(row.payload) as Offer);
  let outcomes:Map<string,string>|undefined;
  let failure=source?"AI model or source documentation unavailable":"Source disabled or removed";
  if(source){
    try{outcomes=await classifyMarketOffers(env,source,offers,undefined,true);}
    catch(error){failure=error instanceof Error?error.message.slice(0,180):"Classification request failed";}
  }
  const eligible=source&&await sourceAcceptsScan(db,sourceId,at);
  const byId=new Map(offers.map(offer=>[offer.id.toLowerCase(),offer]));
  await db.batch(rows.flatMap(row=>{
    const offer=byId.get(row.model_id.toLowerCase());
    const classified=eligible&&offer?.classification;
    const candidates=eligible&&offer?.upstreamCandidates?.length?offer.upstreamCandidates:undefined;
    const fields=offer&&classified?{family:offer.family,inputs:offer.inputs,outputs:offer.outputs,classification:offer.classification}:{};
    const statements=classified||candidates?[db.prepare(
      "UPDATE market_offers SET payload=json_patch(payload,?) WHERE source=? AND id=? AND "+
      "EXISTS (SELECT 1 FROM market_classification_backfill WHERE source=? AND model_id=? AND claim=?) "+
      "AND NOT EXISTS (SELECT 1 FROM market_source_controls WHERE source=? AND (status<>'active' OR updated>?))"
    ).bind(JSON.stringify({...fields,upstreamCandidates:candidates}),
      sourceId,row.model_id,sourceId,row.model_id,claim,sourceId,at)]:[];
    statements.push(db.prepare(
      "UPDATE market_classification_backfill SET result=?,claim='',lease_until='' WHERE source=? AND model_id=? AND claim=?"
    ).bind(classified?"Classified":outcomes?.get(row.model_id)??failure,sourceId,row.model_id,claim));
    return statements;
  }));
  return marketClassificationProgress(db);
}
