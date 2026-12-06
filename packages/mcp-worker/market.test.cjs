const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {readFileSync}=require('node:fs');
const {load}=require('../../scripts/model-audit.cjs');
const {persistCatalog}=load('packages/mcp-worker/src/market-scan.ts');
const {readPage,identity}=load('packages/mcp-worker/src/market-reader.ts');
const {estimate,marketPage}=load('packages/mcp-worker/src/market-page.ts');
const {marketSources}=load('packages/mcp-worker/src/market-sources.ts');

function database(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(__dirname+'/migrations/0009_market.sql','utf8'));
  return {prepare(sql){
    const stmt=sqlite.prepare(sql);
    const bound=(args)=>({
      bind:(...args)=>bound(args),first:()=>stmt.get(...args)??null,
      run:()=>stmt.run(...args),all:()=>({results:stmt.all(...args)})
    });
    return bound([]);
  },batch(stmts){sqlite.exec('BEGIN');try{for(const stmt of stmts)stmt.run();sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
}
const offer={id:'grok-4',key:'xai/grok-4',family:'grok',inputs:['text'],outputs:['text'],url:'https://example.org',evidence:'sample',rate:{prompt:'0.000001',completion:'0.000002'}};
test('reads same-origin model references in the Google Markdown catalogue',()=>{
  const s=marketSources.find(x=>x.id==='google');
  const text='[Gemini](/docs/models/gemini-4-carbon) [other](https://elsewhere.example/docs/models/gemini-4-other)';
  assert.deepEqual(readPage(s,text,s.page).map(row=>row.id),['gemini-4-carbon']);
});
test('parses official model links, ignores navigation and embedded scripts',()=>{
  const s=marketSources.find(x=>x.id==='openai');
  const html='<nav><a href="/api/docs/models/gpt-111">old</a></nav><main><script>href="/api/docs/models/gpt-222"</script><a href="/api/docs/models/gpt-333">sample</a><a href="https://other.site/api/docs/models/gpt-555">other</a></main>';
  assert.deepEqual(readPage(s,html,s.page).map(o=>o.id),['gpt-333']);
  assert.equal(identity('x-ai/grok-4'),identity('grok-4','xai'));
  assert.notEqual(identity('vendor-a/model-1'),identity('vendor-b/model-1'));
});
test('cost comparison keeps zero pricing, refuses missing and conditional rates',()=>{
  assert.equal(estimate('openrouter',offer,10000,5000),0.02);
  assert.equal(estimate('openrouter',{...offer,rate:{prompt:'0',completion:'0'}},10,10),0);
  assert.equal(estimate('openrouter',{...offer,rate:{prompt:null,completion:'1'}},10,10),undefined);
  assert.equal(estimate('infron',{...offer,rate:{cost_type:1,input_price:1,output_price:2,discount_rules:{'price::gt::5000':1}}},10,10),undefined);
});
test('hourly view separates newly discovered models from baseline imports',async()=>{
  const db=database();
  const hour=new Date();hour.setUTCMinutes(0,0,0);
  await persistCatalog(db,'openrouter',new Date(hour.getTime()-1000).toISOString(),[offer]);
  await persistCatalog(db,'openrouter',hour.toISOString(),[offer,{...offer,id:'grok-new',key:'xai/grok-new'}]);
  const url=new URL('https://example.org/market?tab=hourly');
  url.searchParams.set('hour',hour.toISOString());
  const request=new Request(url,{headers:{authorization:'Bearer test-only'}});
  const page=await(await marketPage(request,{SIRAYA_METADATA:db,ADMIN_TOKEN:'test-only'},async()=>({models:[]}))).text();
  assert.match(page,/1 of 16 sources completed/);
  assert.match(page,/1 new models/);
  assert.match(page,/xai\/grok-new/);
  assert.doesNotMatch(page,/Baseline import/);
});
test('atomic D1 baseline, retry, revisions and authenticated candidate view',async()=>{
  const db=database(),t='2026-12-05T00:00:00Z',later='2026-12-05T01:00:00Z';
  await persistCatalog(db,'openrouter',t,[offer]);
  await persistCatalog(db,'openrouter',t,[offer]);
  const other={...offer,id:'grok-5',key:'xai/grok-5'};
  await persistCatalog(db,'openrouter',later,[{...offer,evidence:'changed'},other]);
  assert.equal(db.prepare('SELECT count(*) n FROM market_revisions').first().n,3);
  assert.equal(db.prepare("SELECT baseline FROM market_offers WHERE id='grok-5'").first().baseline,0);
  await assert.rejects(persistCatalog(db,'openrouter',later,[]));
  const env={SIRAYA_METADATA:db,ADMIN_TOKEN:'test-only'};
  const get=()=>new Request('https://example.org/market?source=aggregators',{headers:{authorization:'Bearer test-only'}});
  const live=()=>Promise.resolve({models:[{id:'grok-4'}]});
  assert.equal((await marketPage(new Request('https://example.org/market'),env,live)).status,302);
  const page=await(await marketPage(get(),env,live)).text();
  assert.equal((page.match(/class="report-filter"/g)??[]).length,14);
  assert.match(page,/Select all<\/button>/);
  assert.match(page,/class="report-table"/);
  assert.doesNotThrow(()=>new Function(page.match(/<script>([\s\S]*?)<\/script>/)[1]));
  assert.match(page,/xai\/grok-5/);assert.doesNotMatch(page,/xai\/grok-4/);
  const offline=await(await marketPage(get(),env,()=>Promise.reject(new Error()))).text();
  assert.match(offline,/Candidate checks are paused/);assert.doesNotMatch(offline,/xai\/grok-5/);
  await persistCatalog(db,'openrouter','2026-12-05T02:00:00Z',[offer,{...other,lifecycle:'Retired'}]);
  const candidates=await(await marketPage(get(),env,live)).text();
  assert.doesNotMatch(candidates,/xai\/grok-5/);
  const all=new Request(get().url+'&tab=all',{headers:get().headers});
  const allModels=await(await marketPage(all,env,live)).text();
  assert.match(allModels,/xai\/grok-5/);
  assert.match(allModels,/<td>Retired<\/td>/);
});
