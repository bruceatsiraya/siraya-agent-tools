const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {readFileSync}=require('node:fs');
const {load}=require('../../scripts/model-audit.cjs');
const {persistCatalog}=load('packages/mcp-worker/src/market-scan.ts');
const {collect,readPage,identity}=load('packages/mcp-worker/src/market-reader.ts');
const {estimate,marketPage}=load('packages/mcp-worker/src/market-page.ts');
const {marketSources}=load('packages/mcp-worker/src/market-sources.ts');
const {buildNextLaunchBrief}=load('packages/mcp-worker/src/market-launch-brief.ts');

function database(){
  const sqlite=new DatabaseSync(':memory:');
  for(const migration of ['0009_market.sql','0013_market_source_controls.sql','0014_ai_usage.sql','0015_market_source_renames.sql','0016_market_classification_backfill.sql','0020_market_launch_briefs.sql']){
    sqlite.exec(readFileSync(__dirname+'/migrations/'+migration,'utf8'));
  }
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
test('ModelArk reads the full serialized model catalogue when pricing has no model rows',async t=>{
  const source=marketSources.find(source=>source.id==='byteplus');
  const models=['dreamina-seedance-2-6-261215','dola-seedream-5-5-261028','dola-seed-audio-1-5-261128'];
  t.mock.method(globalThis,'fetch',async url=>{
    if(url===source.page)return new Response('<script>'+JSON.stringify({catalogue:models})+'</script>');
    if(url===source.pricing||url.endsWith('/lts-mechanism'))return new Response('<p>ModelArk</p>');
    if(url.endsWith('/unidirectional_tts_http'))return new Response('<p>Seed Speech</p>');
    if(url.endsWith('/asraudiofile'))return new Response(null,{status:403});
    throw Error('Unexpected request: '+url);
  });
  const {offers}=await collect(source);
  const byId=new Map(offers.map(row=>[row.id,row]));
  assert.equal(offers.length,8);
  assert.deepEqual(models.map(id=>byId.get(id).outputs),[['video'],['image'],['audio']]);
  assert.deepEqual(byId.get('volc.seedasr.auc').inputs,['audio']);
  assert.deepEqual(byId.get('seed-tts-2.0').outputs,['audio']);
  assert.deepEqual(byId.get('volc.service_type.1000009').outputs,['audio']);
});
test('Bedrock keeps prices and verified media metadata when model cards return 403',async t=>{
  const source=marketSources.find(source=>source.id==='aws');
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.hostname==='docs.aws.amazon.com')return new Response(null,{status:403});
    assert.equal(url.hostname,'pricing.us-east-1.amazonaws.com');
    const regionCode=url.pathname.split('/').at(-2);
    return Response.json({
      products:{
        CANVAS:{sku:'CANVAS',attributes:{model:'Nova Canvas',regionCode}},
        SONIC:{sku:'SONIC',attributes:{model:'Nova 2.5 Sonic',regionCode}}
      },
      terms:{OnDemand:{
        CANVAS:{term:{effectiveDate:'2026-01-01',priceDimensions:{unit:{unit:'Image',pricePerUnit:{USD:'0.01'}}}}},
        SONIC:{term:{effectiveDate:'2026-01-01',priceDimensions:{unit:{unit:'Second',pricePerUnit:{USD:'0.02'}}}}}
      }}
    });
  });
  const {offers}=await collect(source);
  const canvas=offers.find(row=>row.id==='Nova Canvas');
  const sonic=offers.find(row=>row.id==='Nova 2.5 Sonic');
  assert.equal(offers.length,2);
  assert.equal(canvas.apiId,'amazon.nova-canvas-v1:0');
  assert.equal(canvas.eol,'2026-09-30');
  assert.equal(canvas.lifecycle,'Retired');
  assert.deepEqual(canvas.outputs,['image']);
  assert.equal(canvas.rate.CANVAS.terms[0].price.USD,'0.01');
  assert.deepEqual(sonic.inputs,['text','audio']);
  assert.deepEqual(sonic.outputs,['audio']);
  assert.equal(sonic.rate.SONIC.terms[0].price.USD,'0.02');
});
test('Azure joins documented video and speech IDs to the marketplace catalogue',async t=>{
  const source=marketSources.find(source=>source.id==='azure');
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,source.page);
    return new Response('<p>GPT-image-2. Sora-2 is in preview.</p><table><tr><td><code>sora-2</code></td></tr>'+
      '<tr><td><code>tts</code></td></tr><tr><td><code>whisper</code></td></tr></table>');
  });
  const {offers}=await collect(source);
  const byId=new Map(offers.map(row=>[row.id.toLowerCase(),row]));
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(byId.get('sora-2').key,'openai/sora-2');
  assert.deepEqual(byId.get('sora-2').outputs,['video']);
  assert.deepEqual(byId.get('gpt-image-2').outputs,['image']);
  assert.deepEqual(byId.get('tts').outputs,['audio']);
  assert.deepEqual(byId.get('whisper').inputs,['audio']);
  assert.deepEqual(byId.get('whisper').outputs,['text']);
});
test('OpenRouter scans all modalities and deduplicates specialized catalogues',async t=>{
  const source=marketSources.find(source=>source.id==='openrouter');
  const muse='meta/muse-video-2';
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.pathname==='/api/v1/models'){
      assert.equal(url.searchParams.get('output_modalities'),'all');
      return Response.json({data:[{id:muse,created:1797379200},{id:'test/decision'}]});
    }
    if(url.pathname==='/api/v1/videos/models')return Response.json({data:[
      {id:muse,input_modalities:[{type:'image'},{type:'audio'}],output_modalities:[{type:'video'}],pricing_skus:{video_output_seconds_720p:'0.08'}},
      {id:'test/video-only',output_modalities:[{type:'video'}]}
    ]});
    return Response.json({data:[{id:'test'+url.pathname.replace('/api/v1',''),output_modalities:['audio']}]});
  });
  const {offers}=await collect(source);
  assert.equal(fetch.mock.callCount(),1+source.supplementalApis.length);
  assert.equal(offers.filter(row=>row.id===muse).length,1);
  assert.ok(offers.some(row=>row.id==='test/decision'));
  assert.ok(offers.some(row=>row.id==='test/video-only'));
  const row=offers.find(row=>row.id===muse);
  assert.deepEqual(row.inputs,['image','audio']);
  assert.deepEqual(row.outputs,['video']);
  assert.equal(row.rate.video_output_seconds_720p,'0.08');
  assert.match(row.url,/\/videos\/models$/);
  assert.ok(row.listed);
});
test('new model launch coverage saves sources and keeps the promotional draft in the editor view',async t=>{
  const db=database(),key='xai/grok-5';
  await persistCatalog(db,'openrouter','2026-12-17T00:00:00Z',[offer]);
  await persistCatalog(db,'openrouter','2026-12-18T00:00:00Z',[offer,{...offer,key,id:'grok-5'}]);
  const article='https://press.example.com/blog/grok-5';
  t.mock.method(globalThis,'fetch',async raw=>{
    const url=new URL(raw);
    if(url.hostname==='www.bing.com')return new Response('<item><link>'+article+'</link></item>');
    if(url.hostname==='html.duckduckgo.com')return new Response('');
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:[{type:1,data:'93.184.216.34'}]});
    if(url.href===article)return new Response('<title>Grok-5 launch</title><article>'+('Grok-5 release notes. '.repeat(25))+'</article>');
    if(url.pathname==='/v1/chat/completions')return Response.json({choices:[{message:{content:JSON.stringify({
      summary:'Launch summary [1]',comparison:'Compare grok-4',draft:'Draft for review'
    })}}]});
    throw Error('Unexpected request: '+url.href);
  });
  const env={SIRAYA_METADATA:db,SIRAYA_API_KEY:'test',ADMIN_TOKEN:'staff'};
  const at=Date.parse('2026-12-18T00:04:00Z');
  await buildNextLaunchBrief(env,at);
  const calls=fetch.mock.callCount();
  await buildNextLaunchBrief(env,at+240000);
  assert.equal(fetch.mock.callCount(),calls);
  const path='https://example.org/market?'+new URLSearchParams({model:key});
  const render=async (headers)=> (await marketPage(new Request(path,{headers}),env,async()=>({models:[]}))).text();
  const publicPage=await render();
  assert.ok(publicPage.includes('href="'+article+'">'+article+'</a>'));
  assert.match(publicPage,/Launch summary \[1\]/);
  assert.match(publicPage,/href="#promotional-draft">查看宣傳稿/);
  assert.match(publicPage,/href="\/admin">登入管理後台/);
  assert.doesNotMatch(publicPage,/Draft for review/);
  assert.match(await render({authorization:'Bearer staff'}),/Compare grok-4[\s\S]+Draft for review/);
});
test('public details show full links for official and platform model pages',async()=>{
  const db=database(),at='2026-12-18T00:00:00Z';
  const key='mistral/mistral-5-flash';
  const vendorKey='vendor-mistral/mistral-5-flash';
  const official='https://docs.mistral.ai/models/mistral-5-flash';
  db.prepare("INSERT INTO market_source_requests(name,requested,actor,definition) VALUES(?,?,?,?)").bind('Mistral',at,'test',JSON.stringify({
    id:'vendor-mistral',name:'Mistral',page:'https://docs.mistral.ai/models',pricing:'https://mistral.ai/pricing',docs:official
  })).run();
  await persistCatalog(db,'vendor-mistral',at,[{...offer,key:vendorKey,id:'mistral-5-flash',url:official}]);
  await persistCatalog(db,'infron',at,[{...offer,key,id:key,url:'https://infron.ai/api/market/all/models?page=1'}]);
  const openRouterId='mistralai/mistral-5-flash';
  await persistCatalog(db,'openrouter',at,[{...offer,key:openRouterId,id:openRouterId,url:'https://openrouter.ai/api/v1/models'}]);
  const request=new Request('https://example.org/market?'+new URLSearchParams({model:key}));
  const html=await (await marketPage(request,{SIRAYA_METADATA:db},async()=>({models:[]}))).text();
  for(const url of [
    'https://docs.mistral.ai/models/mistral-5-flash',
    'https://infron.ai/models/mistral/mistral-5-flash',
    'https://openrouter.ai/mistralai/mistral-5-flash'
  ]) assert.ok(html.includes('href="'+url+'">'+url+'</a>'),url);
  assert.match(html,/<td>OpenRouter<\/td><td>mistralai\/mistral-5-flash/);
  assert.match(html,/<td>Mistral<\/td><td>mistral-5-flash/);
  assert.match(html,/Origin confirmed/);
  const oldUrl=new URL(request.url);
  oldUrl.searchParams.set('model',vendorKey);
  oldUrl.searchParams.set('input','2000');
  const redirect=await marketPage(new Request(oldUrl),{SIRAYA_METADATA:db},async()=>({models:[]}));
  assert.equal(redirect.status,302);
  assert.equal(redirect.headers.get('location'),'/market?model=mistral%2Fmistral-5-flash&input=2000');
  assert.doesNotMatch(html,/>https:\/\/openrouter\.ai\/api\/v1\/models<\/a>/);
});
test('opens verified models on the same details from provider and platform IDs',async()=>{
  const db=database(),at='2026-12-18T00:00:00Z';
  const key='anthropic/claude-sonnet-5-5';
  const openRouterId='anthropic/claude-sonnet-5.5';
  const bedrockKey='aws/claude sonnet 5.5';
  const platformUrl='https://openrouter.ai/'+openRouterId;
  const bedrockUrl='https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-5.html';
  const originalUrl='https://platform.claude.com/docs/en/models/sonnet-5-5/overview';
  const mapping=(id,field='upstream_model_id')=>({id,field,url:'https://infron.ai/api/market/all/models'});
  const original=(id)=>({...offer,id,key:'anthropic/'+id,url:originalUrl});
  await persistCatalog(db,'anthropic',at,[original('claude-sonnet-5-5'),original('claude-sonnet-5')]);
  await persistCatalog(db,'aws',at,[{...offer,id:'Claude Sonnet 5.5',key:bedrockKey}]);
  await persistCatalog(db,'openrouter',at,[{...offer,id:openRouterId,key:openRouterId,
    upstreamCandidates:[mapping('anthropic/claude-sonnet-5.5-20260928','canonical_slug')]}]);
  await persistCatalog(db,'infron',at,[
    {...offer,id:openRouterId,key:openRouterId},
    {...offer,id:'routing/sonnet-premium',key:'routing/sonnet-premium',upstreamCandidates:[mapping(key)]},
    {...offer,id:'routing/conflicting',key:'routing/conflicting',upstreamCandidates:[mapping(key),mapping('anthropic/claude-sonnet-5')]},
    {...offer,id:'routing/replaced',key:'routing/replaced',apiId:'claude-sonnet-5-5',idType:'Replacement'},
    {...offer,id:'another/claude-sonnet-5-5',key:'another/claude-sonnet-5-5',upstreamCandidates:[mapping(key,'hugging_face_id')]}
  ]);
  for(const id of [key,openRouterId,bedrockKey,'routing/sonnet-premium']){
    const req=new Request('https://example.org/market?'+new URLSearchParams({model:id}));
    const render=request=>marketPage(request,{SIRAYA_METADATA:db},async()=>({models:[]}));
    let response=await render(req);
    if(id!==key){
      assert.equal(response.status,302);
      assert.equal(response.headers.get('location'),'/market?model='+encodeURIComponent(key));
      response=await render(new Request(new URL(response.headers.get('location'),req.url)));
    }
    const html=await response.text();
    assert.ok(html.includes('<h2>'+key+'</h2>'),id);
    for(const url of [originalUrl,platformUrl,bedrockUrl,'https://infron.ai/models/routing/sonnet-premium']){
      assert.ok(html.includes('href="'+url+'">'+url+'</a>'),url);
    }
    assert.doesNotMatch(html,/routing\/(?:conflicting|replaced)|another\/claude-sonnet-5-5/);
  }
});
test('shows a direct Infron model link for a three-segment catalogue ID',async()=>{
  const db=database();
  const id='meta-ai/muse-video-2.0/text-to-video';
  const url='https://infron.ai/models/'+id;
  await persistCatalog(db,'infron','2026-12-26T00:00:00Z',[
    {...offer,id,key:id,url:'https://infron.ai/api/market/all/models'}
  ]);
  const request=new Request('https://example.org/market?'+new URLSearchParams({model:id}));
  const response=await marketPage(request,{SIRAYA_METADATA:db},async()=>({models:[]}));
  assert.equal(response.status,200);
  assert.ok((await response.text()).includes('href="'+url+'">'+url+'</a>'));
});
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
test('12-hour additions aggregate scan hours and paginate independently of changes',async()=>{
  const db=database();
  const baseline='2026-01-01T00:00:00.000Z';
  const start=Math.floor((Date.now()+8*3600000)/(12*3600000))*12*3600000-8*3600000-12*3600000;
  const at=hours=>new Date(start+hours*3600000).toISOString();
  await persistCatalog(db,'openrouter',baseline,[offer]);
  await persistCatalog(db,'infron',baseline,[{...offer,id:'infron-baseline',key:'xai/infron-baseline'}]);
  const added=Array.from({length:26},(_,i)=>({...offer,id:'new-'+i,key:'xai/new-'+i}));
  await persistCatalog(db,'openrouter',at(0),[offer,added[0]]);
  await persistCatalog(db,'openrouter',at(7),[
    {...offer,lifecycle:'Deprecated',rate:{...offer.rate,prompt:'0.000003'}},...added
  ]);
  await persistCatalog(db,'infron',at(8),[offer]);
  await persistCatalog(db,'openrouter',at(9),[
    {...offer,evidence:'edited source note',lifecycle:'Deprecated',rate:{completion:'0.000002',prompt:'0.000003'}},...added
  ]);
  await persistCatalog(db,'openrouter',at(12),[...added,{...offer,id:'after-window',key:'xai/after-window'}]);

  const loadTab=async query=>{
    const request=new Request('https://example.org/market?'+query,{headers:{authorization:'Bearer test-only'}});
    return (await marketPage(request,{SIRAYA_METADATA:db,ADMIN_TOKEN:'test-only'},async()=>({models:[]}))).text();
  };
  const first=await loadTab('tab=hourly&hour='+encodeURIComponent(at(7)));
  assert.match(first,/<h2>Model additions<\/h2>/);
  assert.match(first,/2 of 16 sources completed/);
  assert.match(first,/26 new models · 1 new source listings/);
  assert.match(first,/Page 1 of 2/);
  assert.match(first,/xai\/new-25/);
  assert.doesNotMatch(first,/xai\/new-0<\/a>|xai\/after-window|<del>/);
  assert.match(first,/tab=changes&amp;period=[^"]+"[^>]*>Model changes/);
  assert.ok(first.includes('name="period" value="'+at(-12)+'">Previous period'));
  assert.ok(first.includes('name="period" value="'+at(12)+'">Next period'));
  assert.doesNotMatch(first,/View period|<select name="period">/);
  const latest=await loadTab('tab=additions&period='+encodeURIComponent(at(12)));
  assert.match(latest,/name="period" disabled>Next period/);
  const oldest=await loadTab('tab=changes&period='+encodeURIComponent(at(-156)));
  assert.match(oldest,/name="period" disabled>Previous period/);
  assert.ok(oldest.includes('name="period" value="'+at(-144)+'">Next period'));
  const period=encodeURIComponent(at(0));
  const second=await loadTab('tab=additions&period='+period+'&page=2');
  assert.match(second,/Page 2 of 2/);
  assert.match(second,/xai\/new-0<\/a>/);
  assert.match(second,/New source for model/);
  assert.doesNotMatch(second,/xai\/new-25<\/a>/);

  const changes=await loadTab('tab=changes&period='+period);
  assert.match(changes,/<h2>Model changes<\/h2>/);
  assert.match(changes,/1 model changes · 0 document updates/);
  assert.match(changes,/<strong>Pricing · prompt<\/strong> <del>0\.000001<\/del> .*<ins>0\.000003<\/ins>/);
  assert.match(changes,/<strong>Lifecycle<\/strong> <del>—<\/del> .*<ins>Deprecated<\/ins>/);
  assert.doesNotMatch(changes,/xai\/new-|Pricing · completion|edited source note/);
});
test('atomic D1 baseline, retry, revisions and public candidate view and protected source history',async()=>{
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
  const publicResponse=await marketPage(new Request(get().url),env,live);
  assert.equal(publicResponse.status,200);
  const page=await publicResponse.text();
  assert.doesNotMatch(page,/Sources and scan history/);
  for(const query of ['tab=sources','tab=classification','snapshot='+'a'.repeat(64)]){
    const protectedResponse=await marketPage(new Request('https://example.org/market?'+query),env,live);
    assert.equal(protectedResponse.status,302);
    assert.equal(protectedResponse.headers.get('location'),'https://example.org/admin');
  }
  const pmResponse=await marketPage(get(),env,live);
  assert.match(await pmResponse.text(),/Sources and scan history/);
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

test('source controls disable all aliases, preserve history, and delete discovered sources',async()=>{
  const db=database();
  const id='vendor-domain-sample.ai';
  const definition=JSON.stringify({id,name:'Sample AI',page:'https://sample.ai/models',pricing:'https://sample.ai/pricing',docs:'https://sample.ai/docs'});
  const at='2026-01-01T00:00:00.000Z';
  for(const name of ['Sample AI','https://sample.ai/']){
    db.prepare('INSERT INTO market_source_requests VALUES(?,?,?,?,?)').bind(name,'test',at,definition,'Enabled').run();
  }
  await persistCatalog(db,id,at,[offer]);
  const env={SIRAYA_METADATA:db,ADMIN_TOKEN:'test-only'};
  const registry=async()=>({models:[]});
  const route='https://example.org/market?tab=sources';
  const headers={authorization:'Bearer test-only'};
  const page=async()=>await (await marketPage(new Request(route,{headers}),env,registry)).text();
  const action=(action,source=id)=>marketPage(new Request(route,{
    method:'POST',headers,body:new URLSearchParams({action,source})
  }),env,registry);

  const sources=await page();
  assert.ok(sources.includes('>Model scan URLs</th>'));
  assert.ok(sources.includes('<code><a href="https://platform.claude.com/docs/en/about-claude/model-deprecations">https://platform.claude.com/docs/en/about-claude/model-deprecations</a></code>'));
  assert.ok(sources.includes('<code><a href="https://platform.minimax.io/docs/faq/models.md">https://platform.minimax.io/docs/faq/models.md</a></code>'));
  assert.ok(sources.includes('<code><a href="https://openrouter.ai/api/v1/videos/models">https://openrouter.ai/api/v1/videos/models</a></code>'));

  assert.match(await page(),/<button>Disable<\/button>/);
  assert.equal((await action('disable')).status,303);
  const disabled=await page();
  assert.match(disabled,/Sample AI · Disabled/);
  assert.match(disabled,/https:\/\/sample.ai\/ · Disabled/);
  assert.match(disabled,/<button>Enable<\/button>/);
  assert.equal((await action('scan')).status,409);
  assert.equal(db.prepare('SELECT count(*) n FROM market_source_requests').first().n,2);
  await persistCatalog(db,id,'2026-01-02T00:00:00.000Z',[{...offer,id:'stale'}]);
  assert.equal(db.prepare('SELECT count(*) n FROM market_offers WHERE source=?').bind(id).first().n,1);
  assert.equal((await action('enable')).status,303);
  assert.doesNotMatch(await page(),/Sample AI · Disabled/);

  assert.equal((await action('delete','openrouter')).status,400);
  assert.equal((await action('delete')).status,303);
  assert.doesNotMatch(await page(),/Sample AI|sample\.ai/);
  for(const table of ['market_source_requests','market_runs','market_offers','market_revisions']){
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).first().n,0);
  }
  await persistCatalog(db,id,'2026-01-02T00:00:00.000Z',[offer]);
  assert.equal(db.prepare('SELECT count(*) n FROM market_runs').first().n,0);
});

test('self-service aggregator discovery stores rates and maps only supported original model identities',async()=>{
  const db=database();
  const at='2026-01-01T00:00:00.000Z';
  await persistCatalog(db,'xai',at,[offer]);
  const headers={authorization:'Bearer test-only'};
  const env={ADMIN_TOKEN:'test-only',SIRAYA_METADATA:db,SIRAYA_REGISTRY:{put:async()=>{},get:async()=>null}};
  const registry=async()=>({models:[]});
  const api='https://api.sample.ai/v1/models';
  const payload={data:[
    {id:'grok-4',pricing:{prompt:'0.000001'}},
    {id:'grok-alias',upstream_model_id:'x-ai/grok-4',pricing:{completion:'0.000002'}},
    {id:'unverified-1',pricing:{prompt:'0.000001'}}
  ]};
  const fetchBefore=global.fetch;
  global.fetch=async address=>{
    const url=new URL(address);
    if(url.hostname==='cloudflare-dns.com'){
      return Response.json({Status:0,Answer:[{type:1,data:'104.16.1.2'}]});
    }
    if(url.hostname==='openrouter.ai')return Response.json({data:[]});
    if(url.hostname==='www.bing.com')return new Response('<item><link>https://sample.ai/</link></item>');
    if(url.href===api)return Response.json(payload);
    if(url.href==='https://sample.ai/'){
      return new Response('<title>Sample AI</title><a href="'+api+'">Models API</a>');
    }
    return new Response('Unavailable',{status:404});
  };
  try{
    const routes='https://example.org/market?tab=sources';
    const get=async()=>await (await marketPage(new Request(routes,{headers}),env,registry)).text();
    for(const name of ['Sample','https://sample.ai/']){
      const response=await marketPage(new Request(routes,{
        method:'POST',headers,body:new URLSearchParams({action:'request-aggregator',name})
      }),env,registry);
      assert.equal(response.status,303);
    }
    const source='aggregator-domain-sample.ai';
    const rows=db.prepare('SELECT model_key,payload FROM market_offers WHERE source=? ORDER BY id').bind(source).all().results;
    assert.deepEqual(rows.map(row=>row.model_key),['xai/grok-4','xai/grok-4',source+'/unverified-1']);
    assert.equal(JSON.parse(rows[0].payload).rate.prompt,'0.000001');
    assert.equal(db.prepare('SELECT count(*) n FROM market_source_requests WHERE json_extract(definition,\'$.id\')=?').bind(source).first().n,2);
    const page=await get();
    assert.match(page,/<h3>Aggregators<\/h3>[\s\S]*Sample AI/);
    assert.match(page,/<button>Discover aggregator<\/button>/);
    assert.match(page,/catalog ok \(3 records\)/);
    const report=await (await marketPage(new Request('https://example.org/market?tab=all&source=aggregators',{headers}),env,registry)).text();
    assert.match(report,/Origin confirmed/);
    assert.match(report,/Needs verification/);
    const oldKey=source+'/unverified-1';
    const newSource='vendor-domain-sample.ai';
    const newKey=newSource+'/unverified-1';
    db.prepare('INSERT INTO market_reviews VALUES(?,?,?,?,?)').bind(oldKey,'待評估','Keep review','test',at).run();
    const moved=await marketPage(new Request(routes,{
      method:'POST',headers,body:new URLSearchParams({action:'move-to-original',source})
    }),env,registry);
    assert.equal(moved.status,303);
    assert.equal(db.prepare('SELECT count(*) n FROM market_offers WHERE source=?').bind(source).first().n,0);
    const renamed=db.prepare('SELECT payload FROM market_offers WHERE source=? AND model_key=?').bind(newSource,newKey).first();
    assert.equal(JSON.parse(renamed.payload).key,newKey);
    assert.equal(db.prepare('SELECT note FROM market_reviews WHERE model_key=?').bind(newKey).first().note,'Keep review');
    assert.ok(db.prepare('SELECT 1 FROM market_revisions WHERE source=?').bind(newSource).first());
    assert.ok(db.prepare('SELECT 1 FROM market_runs WHERE source=?').bind(newSource).first());
    assert.ok(db.prepare('SELECT 1 FROM market_documents WHERE source=?').bind(newSource).first());
    assert.doesNotMatch(await get(),/aggregator-domain-sample\.ai/);
    const oldLink=new Request('https://example.org/market?model='+encodeURIComponent(oldKey),{headers});
    const redirect=await marketPage(oldLink,env,registry);
    assert.equal(redirect.status,302);
    assert.equal(new URL(redirect.headers.get('location')).searchParams.get('model'),newKey);
  }finally{
    global.fetch=fetchBefore;
  }
});

test('reads explicitly published model IDs when the catalogue is an official document',()=>{
  const {readDocumentCatalogue}=load('packages/mcp-worker/src/market-reader.ts');
  const source={id:'aggregator-domain-sample.ai',name:'Sample',aggregator:true};
  const body='<table><tr><th>Model ID</th><th>Price</th></tr><tr><td>nova-2</td><td>$0.03</td></tr></table>'+
    '<pre>{"model_id":"vendor/pixel-3","modelId":"your-model-id"}</pre><p>Model identifier: video-v2</p>';
  const offers=readDocumentCatalogue(source,body,'https://sample.ai/pricing');
  assert.deepEqual(offers.map(row=>row.id),['vendor/pixel-3','nova-2','video-v2']);
  assert.equal(offers.find(row=>row.id==='nova-2').evidence,'nova-2 | $0.03');
});

test('market classification validates official excerpts before persisting model metadata',async()=>{
  const {classifyMarketOffers}=load('packages/mcp-worker/src/market-classification.ts');
  const db=database(), url='https://sample.ai/models';
  const source={id:'vendor-domain-sample.ai',name:'Sample',page:url,docs:url,pricing:url};
  const env={SIRAYA_METADATA:db,SIRAYA_ENRICHMENT_API_KEY:'test-only',SIRAYA_REGISTRY:{get:async()=>null,put:async()=>{}}};
  const input=[
    {...offer,id:'nova-2',key:source.id+'/nova-2',family:'other'},
    {...offer,id:'nova-3',key:source.id+'/nova-3',family:'other'}
  ];
  const fetchBefore=global.fetch;
  global.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify({models:[
    {id:'nova-2',family:'Nova',inputs:['text'],outputs:['video'],url,quote:'Nova-2: generates video from text'},
    {id:'nova-3',family:'Nova',inputs:['text'],outputs:['video'],url,quote:'Nova-3: generates video from text'}
  ]})}}]});
  try{
    await classifyMarketOffers(env,source,input,{url,body:'<p>Nova-2: generates video from text</p><p>Nova-3: Preview</p>'});
    assert.deepEqual(input[0].classification,{url,quote:'Nova-2: generates video from text'});
    assert.deepEqual(input[0].outputs,['video']);
    assert.equal(input[1].classification,undefined);

    const {queueMarketClassification,runMarketClassificationBatch}=load('packages/mcp-worker/src/market-classification-backfill.ts');
    db.prepare('INSERT INTO market_source_requests VALUES(?,?,?,?,?)').bind('Sample','test','2026-01-01',JSON.stringify(source),'Enabled').run();
    await persistCatalog(db,source.id,'2026-01-01T00:00:00.000Z',input.map(item=>({...item,classification:undefined,family:'other'})));
    const classify=global.fetch;
    global.fetch=async address=>String(address)===url
      ?new Response('<p>Nova-2: generates video from text</p><p>Nova-3: Preview</p>'):classify();
    await queueMarketClassification(env);
    const progress=await runMarketClassificationBatch(env);
    assert.deepEqual({...progress},{total:2,pending:0,classified:1});
    const unresolved=db.prepare("SELECT result FROM market_classification_backfill WHERE model_id='nova-3'").first();
    assert.match(unresolved.result,/family or output could not be verified/);
    const stored=db.prepare("SELECT payload FROM market_offers WHERE id='nova-2'").first();
    assert.equal(JSON.parse(stored.payload).family,'Nova');
  }finally{
    global.fetch=fetchBefore;
  }
});

test('aggregator alias classification uses API mappings and quotes the registered original provider',async()=>{
  const {classifyMarketOffers}=load('packages/mcp-worker/src/market-classification.ts');
  const db=database();
  const api='https://relay.example.org/v1/models', docs='https://sample.ai/models';
  const relay={id:'aggregator-domain-relay.example.org',name:'Relay',aggregator:true,catalogueFormat:'json',api,page:api,pricing:api,docs:api};
  const original={id:'vendor-domain-sample.ai',name:'Sample',page:docs,pricing:docs,docs};
  const body='<p>sample-core-2: a model that generates video from text.</p>';
  db.prepare('INSERT INTO market_source_requests VALUES(?,?,?,?,?)').bind('Sample','test','2026-01-01',JSON.stringify(original),'Enabled').run();
  const env={SIRAYA_METADATA:db,SIRAYA_ENRICHMENT_API_KEY:'test-only',SIRAYA_REGISTRY:{get:async()=>null,put:async()=>{}}};
  const data=[{...offer,id:'relay-xyz',key:relay.id+'/relay-xyz',family:'other'}];
  const fetchBefore=global.fetch;
  global.fetch=async address=>{
    const url=new URL(address);
    if(url.href===api)return Response.json({data:[{id:'relay-xyz',upstream_model_id:'sample-core-2',publisher:'Sample'}]});
    if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:[{type:1,data:'104.16.1.2'}]});
    if(url.href===docs)return new Response(body);
    if(url.pathname==='/v1/chat/completions'){
      return Response.json({choices:[{message:{content:JSON.stringify({models:[
        {id:'relay-xyz',family:'Sample Core',inputs:['text'],outputs:['video'],url:docs,quote:'sample-core-2: a model that generates video from text.'}
      ]})}}]});
    }
    return new Response('',{status:404});
  };
  try{
    await classifyMarketOffers(env,relay,data,undefined,true);
    assert.equal(data[0].family,'Sample Core');
    assert.equal(data[0].classification.url,docs);
    assert.equal(data[0].classification.upstream.id,'sample-core-2');
    assert.equal(data[0].classification.upstream.url,api);
  }finally{
    global.fetch=fetchBefore;
  }
});
