import { callAi, configuredAiModel } from "./ai-usage.js";
import type { Offer } from "./market-reader.js";

type Profile={provider:"alibaba"|"tencent";region:string;account:string;workspace?:string;key:string;probeModels?:string[]};
export const accountScoped=(provider:string)=>provider==="alibaba"||provider==="tencent";
const tencent:Record<string,string>={guangzhou:"tokenhub.tencentmaas.com",singapore:"tokenhub-intl.tencentmaas.com"};
const alibabaRegions=new Set(["ap-southeast-1","cn-beijing","cn-hongkong","eu-central-1","ap-northeast-1","us-east-1"]);
type Model={id?:string;model?:string;status?:string;equivalent_snapshot?:string;published_time?:string;inference_metadata?:{response_modality?:string[]}};

async function catalogue(profile:Profile,host:string,headers:Record<string,string>){
  if(profile.provider==="tencent"){
    const response=await fetch("https://"+host+"/v1/models",{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error("HTTP "+response.status);
    const payload=await response.json() as {data?:Model[]};
    if(!Array.isArray(payload.data))throw Error("Invalid catalogue");
    return payload.data;
  }
  const models:Model[]=[];
  for(let page=1;page<=30;page++){
    const response=await fetch("https://"+host+"/api/v1/models?supports=inference&page_size=100&page_no="+page,{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error("HTTP "+response.status);
    const payload=await response.json() as {success?:boolean;output?:{total:number;models:Model[]}};
    const output=payload.output;
    if(!payload.success||!output||!Array.isArray(output.models)||!Number.isInteger(output.total))throw Error("Invalid catalogue");
    models.push(...output.models);
    if(models.length===output.total)return models;
    if(!output.models.length||models.length>output.total)break;
  }
  throw Error("Incomplete catalogue");
}

export function probeModelIds(config: string | undefined, provider: Profile["provider"]): string[] {
  try {
    const profiles = JSON.parse(config ?? "[]") as Profile[];
    if (!Array.isArray(profiles)) return [];
    return [...new Set(profiles.filter(profile => profile?.provider === provider).flatMap(profile =>
      Array.isArray(profile.probeModels) ? profile.probeModels.filter(id => typeof id === "string") : []))].sort();
  } catch { return []; }
}

export async function verifyAccountAccess(db:D1Database, config:string|undefined,provider:string,offers:Offer[],at:string){
  if(provider !== "alibaba" && provider !== "tencent")return;
  if(!config)return {status:"unconfigured",count:0,detail:"No regional account credentials configured"};
  let profiles:Profile[];
  try{
    const parsed=JSON.parse(config);
    if(!Array.isArray(parsed))throw Error();
    profiles=parsed.filter(p=>p?.provider===provider);
  }catch{return {status:"failed",count:0,detail:"Invalid account configuration"};}
  if(!profiles.length)return {status:"unconfigured",count:0,detail:"No regional account credentials configured"};
  const selected = await configuredAiModel(db, provider);
  const detail:string[]=[];
  let failed=false;
  for(const p of profiles){
    if(!p.key||typeof p.key!=="string"||typeof p.account!=="string"||!/^[\w .-]{1,64}$/.test(p.account)){
      failed=true;detail.push("Invalid account configuration");continue;
    }
    const host=p.provider==="tencent"?tencent[p.region]:
      alibabaRegions.has(p.region)&&typeof p.workspace==="string"&&/^[a-z0-9-]{1,63}$/i.test(p.workspace)?p.workspace+"."+p.region+".maas.aliyuncs.com":undefined;
    if(!host){failed=true;detail.push("Unsupported region or workspace");continue;}
    const scope=p.region+" / "+p.account;
    const headers={authorization:"Bearer "+p.key,"content-type":"application/json"};
    try{
      const models=await catalogue(p,host,headers);
      const byId=new Map(models.map(model=>[(model.id??model.model??"").toLowerCase(),model]));
      let visible=0,callable=0;
      let probeFailures=0;
      const probes=new Set(Array.isArray(p.probeModels)?p.probeModels:[]);
      for(const row of offers){
        const model=byId.get(row.id.toLowerCase());
        if(!model)continue;
        if(model.equivalent_snapshot&&model.equivalent_snapshot.toLowerCase()!==row.id.toLowerCase()){
          row.apiId=model.equivalent_snapshot;
          row.idType="Alias / equivalent";
        }
        const published=model.published_time?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
        if(published)row.listed=published;
        const outputs=model.inference_metadata?.response_modality;
        if(Array.isArray(outputs)&&outputs.length)row.outputs=outputs.map(value=>value.toLowerCase());
        if(p.provider==="tencent"&&model.status!=="online")continue;
        visible++;
        (row.accountListings??=[]).push(scope);
        if(row.lifecycle!=="Active"||!probes.has(row.id)||(selected && row.id!==selected)||!row.outputs.includes("text")||row.outputs.some(output=>output!=="text")||row.apiId)continue;
        try{
          const path=p.provider==="alibaba"?"/compatible-mode/v1/chat/completions":"/v1/chat/completions";
          const res=await callAi(db,provider,"https://"+host+path,{headers,redirect:"error",signal:AbortSignal.timeout(12000)},
            {model:row.id,messages:[{role:"user",content:"Reply OK."}],max_tokens:16});
          if(!res.ok){probeFailures++;continue;}
          const reply=await res.json() as {choices?:{message?:{content?:string}}[];error?:unknown};
          if(reply.error||!reply.choices?.some(choice=>choice.message?.content?.trim())){probeFailures++;continue;}
          (row.accountCalls??=[]).push({scope,at});
          callable++;
        }catch{probeFailures++;}
      }
      detail.push(scope+": "+visible+" listed, "+callable+" inference verified"+(probeFailures?", "+probeFailures+" probes failed":""));
    }catch(error){
      failed=true;
      const message=error instanceof Error&&/^HTTP \d{3}$/.test(error.message)?error.message:"catalogue check failed";
      detail.push(scope+": "+message);
    }
  }
  return {status:failed?"failed":"ok",count:offers.filter(row=>row.accountCalls?.length).length,detail:detail.join(" | ").slice(0,1000)};
}
