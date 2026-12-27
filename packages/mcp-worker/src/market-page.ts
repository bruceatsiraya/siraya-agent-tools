import type { SirayaRegistry } from "@siraya/agent";
import { authenticateAdmin, type AuthEnv } from "./auth.js";
import { siteSidebar, siteStyles } from "./site-shell.js";
import { identity, knownOutput, modelCatalogueUrls, modelFamily, type Offer } from "./market-reader.js";
import { sourcesFor, discover, isKlingRequest, sourceAcceptsScan } from "./market-discovery.js";
import { marketClassificationProgress, queueMarketClassification, runMarketClassificationBatch } from "./market-classification-backfill.js";
import { isAggregatorSource, type MarketSource } from "./market-sources.js";
import { bedrockModelPage, matchingMarketOffers } from "./market-model-matches.js";
import type { LaunchBrief } from "./market-launch-brief.js";
import { auditSource, scanSource, type MarketEnv } from "./market-scan.js";
import {officialPrices, priceDetails} from "./siraya-prices.js";
import {accountScoped} from "./market-account-access.js";

const modelLabel=(key:string)=>key.replace(/^vendor-(?:domain-)?(?=[^/]+\/)/,"").replace(/^dev\.meta\.ai\//i,"meta/");
const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const link=(url:string,label:string)=>'<a href="'+esc(url)+'">'+esc(label)+'</a>';
const parameter=(k:string,v:string)=>"/market?"+new URLSearchParams({[k]:v});
const response=(body:string)=>new Response(body,{headers:{"content-type":"text/html; charset=utf-8","cache-control":"private, no-store"}});
type UpdateTab="additions"|"changes";
function layout(body:string,write:boolean,updates?:{tab:UpdateTab;period:string}) {
  const updateTab=(tab:UpdateTab,label:string)=>{
    const params=new URLSearchParams({tab});
    if(updates)params.set("period",updates.period);
    return '<a href="/market?'+esc(params)+'"'+(updates?.tab===tab?' aria-current="page"':'')+'>'+label+'</a>';
  };
  return response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Model market · SIRAYA</title><style>'+siteStyles+
    '*{box-sizing:border-box}.market nav,.market form{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:12px 0}.market a{color:var(--teal)}.market table{border-collapse:collapse;width:100%;background:var(--panel)}.market td,.market th{padding:10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.market section{overflow:auto}.market pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.85rem}.market input,.market select,.market button{padding:7px;border:1px solid var(--field-line)}.market details{margin:8px 0}.market .muted{color:var(--muted)}.market code{overflow-wrap:anywhere}.market nav [aria-current=page]{font-weight:700}.market-diff{margin:0;padding-inline-start:1.2em;min-width:14em;overflow-wrap:anywhere}.market-diff li+li{margin-top:.45em}.market-diff del,.market-diff ins{padding:.1em .25em;border-radius:3px}.market-diff del{background:var(--danger-bg)}.market-diff ins{background:var(--success-bg);text-decoration:none}</style><body class="site-app">'+siteSidebar("/market")+
    '<main id="site-main" class="market"><h1>Model market</h1><nav>'+updateTab("additions","Model additions")+updateTab("changes","Model changes")+link("/market","Unlisted candidates")+link("/market?tab=all","All models")+(write?link("/market?tab=sources","Sources and scan history"):"")+'</nav>'+body+'</main></body></html>');
}
const table=(cols:string[],rows:string[][])=>'<div class="table-scroll table-region" role="region" aria-label="Model market results" tabindex="0"><table><thead><tr>'+cols.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
type Run={source:string;kind:string;at:string;status:string;count:number;detail:string};
type Doc={source:string;kind:string;at:string;url:string;digest:string};
type Review={decision:string;note:string;actor:string;updated:string};
const decisions=["待評估","評估中","計畫上架","暫緩"];
const reviewLabels=["Pending review","In review","Planned","Deferred"];
const decisionLabel=(value:string)=>reviewLabels[decisions.indexOf(value)]??value;
const originMatches=(source:string,vendor:string)=>(originalVendors[source]??source)===vendor||source==="vendor-"+vendor;
const originalVendors:Record<string,string>={anthropic:"anthropic",google:"google",openai:"openai",xai:"xai",deepseek:"deepseek",minimax:"minimax",zai:"zhipu",moonshot:"moonshot",byteplus:"byteplus",alibaba:"alibaba",tencent:"tencent",kling:"kuaishou"};
const reportHeaders=["Model","Family","Output","Origin providers","Aggregators","Origin verification","Router status","Listed date","Date source","Deprecation","EOL","Discovery","Review","Lifecycle","ID type"];
function report(rows:string[][],showAggregators:boolean) {
  const columns=reportHeaders.map((_,i)=>i).filter(i=>i!==(showAggregators?3:4));
  const headers=columns.map(i=>reportHeaders[i]);
  return `<style>
    body.site-app main.market{max-width:none;padding:18px clamp(12px,1.3vw,24px) 48px;font-size: var(--fs-13);line-height:1.4}
    .market h1,.market h2{margin:0 0 8px}.market p{margin:8px 0}
    .market .report-table .table-scroll{max-height:72vh}
    .market .report-table table{table-layout:fixed;min-width:860px;font-size: var(--fs-12)}
    .market .report-table th,.market .report-table td{padding:6px;overflow-wrap:anywhere}
    .report-table thead th:first-child{width:15%}
    .market .report-toolbar,.market .report-filters{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:8px 0}
    .market .report-filter{position:relative;margin:0}
    .report-filter summary{cursor:pointer;background:var(--panel);border:1px solid var(--field-line);border-radius: var(--radius-sm);padding:4px 7px}
    .report-filter[open] summary,.report-filter[data-active] summary{border-color:var(--teal);color:var(--teal)}
    .report-filter-panel{position:fixed;z-index:50;width:min(280px,80vw);padding:8px;background:var(--panel);border:1px solid var(--field-line);border-radius: var(--radius-md);box-shadow:0 6px 20px var(--shadow-color)}
    body.site-app .report-filter-panel input[type=search],body.site-app .market .report-toolbar button,body.site-app .report-filter-panel button{font-size: var(--fs-12);padding:4px 6px}
    .report-filter-panel input[type=search]{width:100%;margin-bottom:6px}
    .report-options{max-height:220px;overflow:auto;margin-top:5px}
    .report-options label{display:flex;align-items:flex-start;gap:6px;padding:3px;overflow-wrap:anywhere}
  </style><div class="report-toolbar"><input id="market-search" type="search" aria-label="Search all columns" placeholder="Search all columns"><label><input type="checkbox" id="group-family"> Group by family</label><button id="clear-filters" type="button">Clear filters</button><span id="row-count" aria-live="polite"></span></div>`+
    '<section class="report-table">'+table(headers,rows.map(row=>columns.map(i=>row[i]))).replace(/<thead>.*?<\/thead>/,
      '<thead><tr>'+headers.map(h=>'<th><details class="report-filter"><summary>'+esc(h)+'</summary><div class="report-filter-panel"><input type="search" aria-label="Search '+esc(h)+'" placeholder="Search values"><div><button type="button" data-action="all">Select all</button> <button type="button" data-action="invert">Invert</button> <button type="button" data-action="clear">Clear</button></div><div class="report-options"></div></div></details></th>').join("")+'</tr></thead>')+
    `</section><script>
    const grid=document.querySelector('.report-table table'), body=grid.tBodies[0];
    const rows=Array.from(body.rows);
    const values=rows.map(row=>Array.from(row.cells,(cell,i)=>{
      const value=cell.textContent.trim();
      return [2,3,8,9].includes(i)&&value?value.split(', '):[value];
    }));
    const filters=Array.from(document.querySelectorAll('.report-filter'),(menu,i)=>{
      const search=menu.querySelector('input'), summary=menu.querySelector('summary'), title=summary.textContent;
      const options=[...new Set(values.flatMap(row=>row[i]))].sort((a,b)=>a.localeCompare(b));
      const selected=new Set();
      let queries=[];
      let selectionActive=false;
      function render(){
        const matching=options.filter(value=>!queries.length||queries.some(q=>(value||'(Blank)').toLowerCase().includes(q)));
        const list=menu.querySelector('.report-options');
        list.replaceChildren(...matching.map(value=>{
          const label=document.createElement('label'), check=document.createElement('input');
          check.type='checkbox';check.checked=selected.has(value);
          check.onchange=()=>{selectionActive=true;if(check.checked)selected.add(value);else selected.delete(value);refresh();};
          label.append(check,value||'(Blank)');return label;
        }));
      }
      function refresh(){
        const active=selectionActive||queries.length>0;
        menu.toggleAttribute('data-active',active);
        summary.textContent=title+(active?' ('+(selected.size+queries.length)+')':'');
        update();
      }
      search.oninput=()=>{queries=search.value.toLowerCase().split(/[,;\\n]+/).map(q=>q.trim()).filter(Boolean);render();refresh();};
      menu.querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>{
        const action=button.dataset.action;
        selectionActive=action!=='clear';
        if(action==='clear'){selected.clear();}
        else for(const value of options){if(action==='invert'&&selected.has(value))selected.delete(value);else selected.add(value);}
        search.value='';queries=[];render();refresh();
      });
      menu.addEventListener('toggle',()=>{
        if(!menu.open)return;
        document.querySelectorAll('.report-filter[open]').forEach(other=>{if(other!==menu)other.open=false;});
        render();
        const panel=menu.querySelector('.report-filter-panel');
        const anchor=summary.getBoundingClientRect();
        panel.style.left=Math.max(8,Math.min(anchor.left,document.documentElement.clientWidth-panel.offsetWidth-8))+'px';
        panel.style.top=Math.max(8,anchor.bottom+panel.offsetHeight<=innerHeight?anchor.bottom:anchor.top-panel.offsetHeight)+'px';
      });
      return {matches:cells=>cells.some(value=>(!selectionActive&&!queries.length)||selected.has(value)||queries.some(q=>(value||'(Blank)').toLowerCase().includes(q))),
        clear:()=>{selected.clear();selectionActive=false;search.value='';queries=[];menu.removeAttribute('data-active');summary.textContent=title;}};
    });
    document.addEventListener('click',event=>document.querySelectorAll('.report-filter[open]').forEach(menu=>{if(!menu.contains(event.target))menu.open=false;}));
    window.addEventListener('scroll',event=>{if(!event.target.closest?.('.report-filter-panel'))document.querySelectorAll('.report-filter[open]').forEach(menu=>menu.open=false);},true);
    document.addEventListener('keydown',event=>{if(event.key==='Escape'){const menu=document.querySelector('.report-filter[open]');if(menu){menu.open=false;menu.querySelector('summary').focus();}}});
    const rowValues=new Map(rows.map((row,i)=>[row,values[i]]));
    const grouping=document.getElementById('group-family');
    const globalSearch=document.getElementById('market-search');
    function update(){
      body.querySelectorAll('[data-family]').forEach(row=>row.remove());
      const ordered=grouping.checked?[...rows].sort((a,b)=>a.cells[1].textContent.localeCompare(b.cells[1].textContent)):rows;
      let count=0,last;
      const terms=globalSearch.value.toLowerCase().split(/[,;]+/).map(term=>term.trim()).filter(Boolean);
      for(const row of ordered){
        row.hidden=!filters.every((filter,i)=>filter.matches(rowValues.get(row)[i]))||
          (terms.length>0&&!terms.some(term=>row.textContent.toLowerCase().includes(term)));
        body.append(row);
        if(row.hidden)continue;
        count++;
        const family=row.cells[1].textContent;
        if(grouping.checked&&family!==last){
          const heading=body.insertRow(row.sectionRowIndex);
          heading.dataset.family=family;
          const cell=document.createElement('th');cell.colSpan=filters.length;cell.scope='rowgroup';cell.textContent=family;heading.append(cell);
          last=family;
        }
      }
      document.getElementById('row-count').textContent=count+' of '+rows.length+' models';
    }
    grouping.addEventListener('change',update);
    globalSearch.addEventListener('input',update);
    document.getElementById('clear-filters').onclick=()=>{globalSearch.value='';filters.forEach(filter=>filter.clear());update();};
    update();
    </script>`;
}
function form(action:string,fields:string,button:string) {
  return '<form method="post" action="/market"><input type="hidden" name="action" value="'+esc(action)+'">'+fields+'<button>'+esc(button)+'</button></form>';
}
async function sourcesPage(env:MarketEnv,write:boolean) {
  const db=env.SIRAYA_METADATA;
  const marketSources=await sourcesFor(db);
  const runs=(await db.prepare("SELECT * FROM (SELECT *,row_number() OVER(PARTITION BY source,kind ORDER BY at DESC) n FROM market_runs) WHERE n=1").all<Run>()).results;
  const docs=(await db.prepare("SELECT * FROM (SELECT *,row_number() OVER(PARTITION BY source,kind ORDER BY at DESC) n FROM market_documents) WHERE n<=2").all<Doc>()).results;
  const requests=(await db.prepare("SELECT name,requested,detail,json_extract(definition,'$.id') AS source FROM market_source_requests ORDER BY requested DESC").all<{name:string;requested:string;detail:string;source:string|null}>()).results;
  const disabled=new Set(marketSources.filter(source=>source.disabled).map(source=>source.id));
  const sourceTable=(isAggregator:boolean)=>table(["Source","Catalogue, pricing and API","Model scan URLs","Latest scan (UTC)","Recent snapshots","Actions"],marketSources.filter(s=>isAggregatorSource(s)===isAggregator).map(s=>{
    const runsFor=runs.filter(r=>r.source===s.id);
    const hidden='<input type="hidden" name="source" value="'+esc(s.id)+'">';
    const actions=s.disabled?form("enable",hidden,"Enable"):form("scan",hidden,"Rescan")+form("disable",hidden,"Disable");
    const move=s.removable&&isAggregator?form("move-to-original",hidden,"Move to Original providers"):"";
    const remove=s.removable?'<details><summary>Delete</summary><p>Delete this source, its discovery requests, and its scan history?</p>'+
      form("delete",hidden,"Delete source")+'</details>':"";
    const [primaryUrl="",...otherUrls]=modelCatalogueUrls(s);
    const extraUrls=otherUrls.length?'<details><summary>More scan URLs ('+otherUrls.length+')</summary>'+
      otherUrls.map(url=>'<div><code>'+link(url,url)+'</code></div>').join('')+'</details>':"";
    return [esc(s.name)+(s.disabled?'<br><span class="muted">Disabled</span>':""),[link(s.page,"Catalogue"),link(s.pricing,"Pricing"),link(s.docs,"API documentation"),s.api?'<code>'+esc(s.api)+'</code>':'Public web'].join('<br>'),
      '<code>'+link(primaryUrl,primaryUrl)+'</code>'+extraUrls,
      runsFor.map(r=>esc([r.kind,r.status,r.kind==="catalog"?r.count+" records":"",r.at,r.detail].filter(Boolean).join(" · "))).join('<br>')||"Awaiting first scan",
      docs.filter(d=>d.source===s.id).map(d=>link(parameter("snapshot",d.digest),d.kind+" · "+d.at)).join("<br>"),
      write?actions+move+remove:""];
  }));
  const rescanAll=write?`<button type="button" id="rescan-all">Rescan all</button> <span id="rescan-progress" role="status"></span>
    <script>
      document.getElementById('rescan-all').onclick=async event=>{
        const button=event.currentTarget, status=document.getElementById('rescan-progress');
        const forms=[...document.querySelectorAll('form')].filter(form=>form.elements.action?.value==='scan');
        const failed=[];
        button.disabled=true;
        for(const [index,form] of forms.entries()){
          const data=new FormData(form);
          status.textContent='Scanning '+(index+1)+' of '+forms.length+' · '+form.closest('tr').cells[0].textContent;
          try{
            const result=await fetch(form.getAttribute('action'),{method:'POST',body:data,headers:{Accept:'application/json'}});
            const snapshot=await result.json();
            if(!result.ok||!snapshot.ok)failed.push(data.get('source'));
            form.closest('tr').cells[3].textContent=snapshot.summary;
          }catch{failed.push(data.get('source'));}
        }
        status.textContent=(forms.length-failed.length)+' of '+forms.length+' sources completed'+(failed.length?' · Review '+failed.join(', '):'');
        button.disabled=false;
      };
    </script>`:"";
  const classification=write?'<label>Model IDs for classification <input id="classify-models" maxlength="1000" placeholder="All unclassified if blank"></label> '+
    '<button type="button" id="classify-pending">Classify pending models</button> <button type="button" id="resolve-aliases">Resolve unmatched model aliases</button> '+
    '<span id="classification-progress" role="status"></span>'+link("/market?tab=classification","Classification results")+
    '<script>const runClassification=async event=>{'+
    'const button=event.currentTarget,status=document.getElementById("classification-progress"); button.disabled=true;'+
    'const request=async action=>{const response=await fetch("/market",{method:"POST",body:new URLSearchParams({action,models:document.getElementById("classify-models").value,scope:button.id==="resolve-aliases"?"unmatched":""})});'+
    'if(!response.ok)throw Error("Classification request failed");return response.json();};'+
    'try{status.textContent="Queuing classification"; let progress=await request("classify-start");'+
    'while(progress.pending){status.textContent=progress.pending+" pending · "+progress.classified+" classified";'+
    'progress=await request("classify-batch");} status.textContent="Classification pass complete · "+progress.classified+" classified";'+
    '}catch{status.textContent="Automatic classification will continue on the schedule";}finally{button.disabled=false;}};document.getElementById("classify-pending").onclick=runClassification;document.getElementById("resolve-aliases").onclick=runClassification;</script>':"";
  const input=(label:string)=>'<label>'+label+' <input name="name" maxlength="240" required></label>';
  return layout('<h2>Sources and scan history</h2>'+rescanAll+classification+'<h3>Original providers</h3>'+sourceTable(false)+
    (write?form("request",input("Provider name or official website"),"Discover source"):"")+
    '<h3>Aggregators</h3>'+sourceTable(true)+
    (write?form("request-aggregator",input("Aggregator name or official website"),"Discover aggregator"):"")+
    requests.map(r=>{
      const kling=isKlingRequest(r.name);
      const inactive=disabled.has(kling?"kling":r.source??"");
      return '<p>'+esc(r.name)+' · '+(inactive?"Disabled · ":"")+esc(kling?"Discovered Kling AI":r.detail)+' · '+esc(r.requested)+'</p>';
    }).join(""),write);
}
const updatePeriodMs=12*60*60*1000;
const singaporeOffsetMs=8*60*60*1000;
const updatePeriodStart=(ms:number)=>Math.floor((ms+singaporeOffsetMs)/updatePeriodMs)*updatePeriodMs-singaporeOffsetMs;

const changeFields=[
  ["inputs","Input modalities"],["outputs","Output modalities"],["listed","Listing date"],
  ["deprecated","Deprecation date"],["eol","End-of-life date"],["lifecycle","Lifecycle"],
  ["idType","ID type"],["apiId","API model ID"]
] as const;

function changeValue(value:unknown):string {
  if(value===undefined)return "—";
  if(typeof value==="string")return value || '""';
  return JSON.stringify(value,(_key,item)=>item && typeof item==="object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]]))
    : item);
}

function offerChanges(previous:Offer,current:Offer) {
  const fields:{label:string;before:unknown;after:unknown}[]=changeFields.map(([field,label])=>({
    label,
    before:Array.isArray(previous[field])?[...previous[field]].sort():previous[field],
    after:Array.isArray(current[field])?[...current[field]].sort():current[field]
  }));
  const oldRates=previous.rate??{}, newRates=current.rate??{};
  for(const key of new Set([...Object.keys(oldRates),...Object.keys(newRates)].sort())){
    fields.push({label:"Pricing · "+key,before:oldRates[key],after:newRates[key]});
  }
  return fields.flatMap(({label,before,after})=>{
    const oldValue=changeValue(before), newValue=changeValue(after);
    return oldValue===newValue?[]:[{label,oldValue,newValue}];
  });
}

async function updatesPage(env:MarketEnv,params:URLSearchParams,tab:UpdateTab,write:boolean) {
  const db=env.SIRAYA_METADATA;
  const latest=updatePeriodStart(Date.now());
  const periods=Array.from({length:15},(_,i)=>new Date(latest-i*updatePeriodMs).toISOString());
  const requested=Date.parse(params.get("period")??params.get("hour")??"");
  const selected=Number.isFinite(requested)?new Date(updatePeriodStart(requested)).toISOString():"";
  const start=periods.includes(selected)?selected:periods[0];
  const end=new Date(Date.parse(start)+updatePeriodMs).toISOString();
  const time=new Intl.DateTimeFormat("en-SG",{timeZone:"Asia/Singapore",dateStyle:"medium",timeStyle:"short"});
  const periodLabel=(from:string)=>time.formatRange(new Date(from),new Date(Date.parse(from)+updatePeriodMs));
  const [sources,runs,changes,documents]=await Promise.all([
    sourcesFor(db),
    write?db.prepare("SELECT * FROM market_runs WHERE kind='catalog' AND at>=? AND at<? ORDER BY at DESC").bind(start,end).all<Run>():{results:[]},
    db.prepare(`SELECT r.source,r.at,r.payload,o.model_key,o.baseline,v.decision,
      (SELECT min(first_seen) FROM market_offers WHERE model_key=o.model_key) model_first,
      (SELECT p.payload FROM market_revisions p WHERE p.source=r.source AND p.id=r.id AND p.at<r.at ORDER BY p.at DESC LIMIT 1) previous
      FROM market_revisions r JOIN market_offers o ON o.source=r.source AND o.id=r.id
      LEFT JOIN market_reviews v ON v.model_key=o.model_key
      WHERE r.at>=? AND r.at<? AND (o.baseline=0 OR r.at<>o.first_seen)
      ORDER BY r.at DESC,r.source,r.id`).bind(start,end)
      .all<{source:string;at:string;payload:string;model_key:string;decision:string|null;model_first:string;previous:string|null}>(),
    write?db.prepare("SELECT source,kind,at,digest FROM market_documents WHERE at>=? AND at<? ORDER BY at DESC").bind(start,end).all<Doc>():{results:[]}
  ]);
  const names=new Map(sources.map(s=>[s.id,s.name]));
  const catalogues=new Map<string,Run>();
  for(const run of runs.results)if(!catalogues.has(run.source))catalogues.set(run.source,run);
  const completed=sources.filter(s=>catalogues.get(s.id)?.status==="ok").length;
  const failed=sources.filter(s=>catalogues.get(s.id)?.status==="failed").length;
  const pending=sources.length-completed-failed;

  const additions=[];
  const revisions=[];
  for(const row of changes.results){
    const current=JSON.parse(row.payload) as Offer;
    const event={...row,key:current.key||row.model_key};
    if(!row.previous){
      additions.push({...event,isNew:row.at===row.model_first});
      continue;
    }
    const fields=offerChanges(JSON.parse(row.previous) as Offer,current);
    if(fields.length)revisions.push({...event,fields});
  }
  additions.sort((a,b)=>Number(b.isNew)-Number(a.isNew));
  const newModels=new Set(additions.filter(e=>e.isNew).map(e=>e.key));
  const newListings=additions.filter(e=>!e.isNew).length;
  const docs=documents.results;
  const isAdditions=tab==="additions";
  const count=isAdditions?additions.length:revisions.length;
  const pageSize=25;
  const lastPage=Math.max(1,Math.ceil(count/pageSize));
  const requestedPage=Number(params.get("page"));
  const page=Number.isSafeInteger(requestedPage)?Math.min(lastPage,Math.max(1,requestedPage)):1;
  const offset=(page-1)*pageSize;
  const pageLink=(number:number,label:string)=>link("/market?"+new URLSearchParams({tab,period:start,page:String(number)}),label);
  const pagination=lastPage>1?'<nav aria-label="Update pages">'+
    (page>1?pageLink(page-1,"Previous"):"")+'<span>Page '+page+' of '+lastPage+'</span>'+
    (page<lastPage?pageLink(page+1,"Next"):"")+'</nav>':"";
  const eventCells=(e:{at:string;key:string;source:string;decision:string|null})=>[
    esc(time.format(new Date(e.at))),link(parameter("model",e.key),e.key),esc(names.get(e.source)??e.source),
    esc(decisionLabel(e.decision??decisions[0]))
  ];
  const columns=["Time (SGT)","Model","Source","PM review"];
  const results=isAdditions
    ? table([...columns,"Addition"],additions.slice(offset,offset+pageSize).map(e=>[
      ...eventCells(e),e.isNew?"New model":"New source for model"
    ]))
    : table([...columns,"Changed fields"],revisions.slice(offset,offset+pageSize).map(e=>[
      ...eventCells(e),'<ul class="market-diff">'+e.fields.map(({label,oldValue,newValue})=>
        '<li><strong>'+esc(label)+'</strong> <del>'+esc(oldValue)+'</del> <span aria-hidden="true">→</span> <ins>'+esc(newValue)+'</ins></li>').join("")+'</ul>'
    ]));
  const periodIndex=periods.indexOf(start);
  const periodButton=(period:string|undefined,label:string)=>
    '<button type="submit" name="period"'+(period?' value="'+period+'"':' disabled')+'>'+label+'</button>';
  const periodForm='<form action="/market" aria-label="12-hour period (SGT)">'+
    '<input type="hidden" name="tab" value="'+tab+'">'+
    periodButton(periods[periodIndex+1],"Previous period")+
    '<span>12-hour period (SGT): '+esc(periodLabel(start))+'</span>'+
    periodButton(periods[periodIndex-1],"Next period")+'</form>';
  return layout('<h2>'+(isAdditions?"Model additions":"Model changes")+'</h2>'+periodForm+
    '<p>'+ (isAdditions
      ? newModels.size+' new models · '+newListings+' new source listings'
      : revisions.length+' model changes'+(write?' · '+docs.length+' document updates':''))+'</p>'+
    (count?results+pagination:'<p>No '+(isAdditions?"model additions":"model changes")+' recorded in this period.</p>')+
    (write&&!isAdditions?'<h3>Pricing and API documents</h3>'+(docs.length?table(["Time (SGT)","Source","Document"],docs.map(d=>[
      esc(time.format(new Date(d.at))),esc(names.get(d.source)??d.source),link(parameter("snapshot",d.digest),d.kind)
    ])):'<p>No document changes recorded in this period.</p>'):"")+
    (write?'<details><summary>Source status · '+completed+' of '+sources.length+' sources completed · '+failed+' failed · '+pending+
    (start===periods[0]?' pending':' had no scan in this period')+'</summary>'+
    table(["Source","Latest catalogue status","Records","Time (SGT)","Details"],sources.map(s=>{
      const run=catalogues.get(s.id);
      return [esc(s.name),esc(run?.status??(start===periods[0]?"Pending":"No scan")),esc(run?.count),run?esc(time.format(new Date(run.at))):"",esc(run?.detail)];
    }))+'</details>':''),write,{tab,period:start});
}
function money(rate:unknown) { return (typeof rate==="number" || typeof rate==="string" && rate.trim()) && Number.isFinite(Number(rate)) && Number(rate)>=0 ? Number(rate):undefined; }
export function estimate(source:string,offer:Offer,input:number,output:number) {
  const r=offer.rate;
  if(!r || !offer.outputs.includes("text")) return;
  let i:number|undefined,o:number|undefined,scale=1;
  if(source==="openrouter") {
    if(Object.keys(r).some(k=>!["prompt","completion","input_cache_read","input_cache_write","image","audio","web_search"].includes(k) && Number(r[k])!==0))return;
    i=money(r.prompt);o=money(r.completion);
  } else if(source==="infron" && Number(r.cost_type)===1) {
    // Conditional prices require interpreting every tier before quoting.
    if(Object.entries(r).some(([k,v])=>k.endsWith("_rules") && v && /::|threshold|operator/.test(JSON.stringify(v))))return;
    if(r.tier_rules && Object.keys(Object(r.tier_rules)).length)return;
    i=money(r.input_price);o=money(r.output_price);scale=1e6;
  }
  if(i!==undefined && o!==undefined) return (input*i+output*o)/scale;
}
interface Row {source:string;id:string;model_key:string;payload:string;first_seen:string;last_seen:string;baseline:number}
const officialModelPages = new Map([
  ["mistral/mistral-5-flash", "https://docs.mistral.ai/models/mistral-5-flash"],
  ["mistral/mistral-5-nano", "https://docs.mistral.ai/models/mistral-5-nano"],
  ["anthropic/claude-sonnet-4-6", "https://platform.claude.com/docs/en/models/sonnet-4-6/overview"],
  ["anthropic/claude-sonnet-5-5", "https://platform.claude.com/docs/en/models/sonnet-5-5/overview"],
]);

function modelPageUrl(source: MarketSource, offer: Offer) {
  const modelUrl = URL.parse(offer.modelUrl ?? "");
  if (modelUrl?.protocol === "https:" && !modelUrl.username && !modelUrl.password) return modelUrl.href;
  const url = URL.parse(offer.url);
  if (url?.protocol === "https:" && !url.username && !url.password &&
      source.links?.exec(url.pathname)?.[1]?.toLowerCase() === offer.id.toLowerCase()) {
    return url.href;
  }
  if (source.id === "aws") return bedrockModelPage(offer.id);
  // These platforms use the catalogue ID as the public detail route.
  if (source.id === "infron" && /^[a-z0-9][\w.-]*\/[a-z0-9][\w.:-]*(?:\/[a-z0-9][\w.:-]*)?$/i.test(offer.id)) {
    return "https://infron.ai/models/" + offer.id;
  }
  if (source.id === "openrouter" && /^[a-z0-9][\w.-]*\/[a-z0-9][\w.:-]*$/i.test(offer.id)) {
    return "https://openrouter.ai/" + offer.id;
  }
}

const modelPageLink = (url: string) => '<a style="overflow-wrap:anywhere" href="'+esc(url)+'">'+esc(url)+'</a>';

function launchBriefSection(brief:LaunchBrief,write:boolean) {
  const text=(value:string)=>'<p style="white-space:pre-wrap">'+esc(value)+'</p>';
  return '<h2 id="launch-coverage" style="scroll-margin-top:6rem">Launch coverage</h2>'+text(brief.summary)+
    '<ol>'+brief.articles.map(article=>'<li>'+esc(article.title)+'<br>'+modelPageLink(article.url)+'</li>').join("")+'</ol>'+
    (write?'<h2>Comparable models and promotional draft</h2>'+text(brief.comparison)+
      (brief.peers.length?'<ul>'+brief.peers.map(peer=>'<li>'+link(parameter("model",peer.key),peer.key)+'</li>').join("")+'</ul>':'')+
      '<h3 id="promotional-draft" style="scroll-margin-top:6rem">Promotional draft</h3>'+text(brief.draft):
      '<h3 id="promotional-draft" style="scroll-margin-top:6rem">宣傳稿</h3>'+
      '<p>請使用產品管理員帳號登入，然後回到此頁查看宣傳稿與同品類比較。 '+link("/admin","登入管理後台")+'</p>');
}

async function details(env:MarketEnv,requested:string,params:URLSearchParams,write:boolean) {
  const db=env.SIRAYA_METADATA;
  const marketSources=await sourcesFor(db);
  const match=await matchingMarketOffers(db,marketSources,requested);
  const key=match.key;
  if(key!==requested){
    const target=new URLSearchParams(params);
    target.set("model",key);
    return new Response(null,{status:302,headers:{location:"/market?"+target,"cache-control":"no-store"}});
  }
  const records=JSON.stringify(match.rows.map(({source,id})=>[source,id]));
  const keys=JSON.stringify([...new Set([key,...match.rows.map(row=>row.model_key)])]);
  const selected="SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)";
  const rows=(await db.prepare("SELECT * FROM market_offers WHERE (source,id) IN ("+selected+") ORDER BY source,id")
    .bind(records).all<Row>()).results;
  if(!rows.length)return layout("Model not found",write);
  const launch=await db.prepare("SELECT payload FROM market_launch_briefs WHERE payload IS NOT NULL "+
    "AND model_key IN (SELECT value FROM json_each(?)) ORDER BY model_key=? DESC, updated DESC LIMIT 1")
    .bind(keys,key).first<{payload:string}>();
  const count=(k:string,defaultValue:number)=>Math.min(1e9,Math.max(0,Math.floor(Number(params.get(k)??defaultValue)||0)));
  const input=count("input",10000),output=count("output",1000);
  const review=await db.prepare("SELECT * FROM market_reviews WHERE model_key IN (SELECT value FROM json_each(?)) "+
    "ORDER BY model_key=? DESC, updated DESC LIMIT 1").bind(keys,key).first<Review>();
  const history=write?(await db.prepare("SELECT source,at,payload FROM market_revisions WHERE (source,id) IN ("+selected+") ORDER BY at DESC LIMIT 50")
    .bind(records).all<{source:string;at:string;payload:string}>()).results:[];
  const parts=await Promise.all(rows.map(async row=>{
    const s=marketSources.find(x=>x.id===row.source)!;
    const o=JSON.parse(row.payload) as Offer;
    const modelPage = modelPageUrl(s, o);
    const official = URL.parse(o.classification?.url ?? "");
    const officialPage = official?.protocol === "https:" && !official.username && !official.password &&
      official.pathname.replace(/\/$/, "").replace(/\.md$/, "").split("/").at(-1)?.toLowerCase() === match.normalized.split("/").at(-1)
      ? official.href : undefined;
    const doc=write?await db.prepare("SELECT digest FROM market_documents WHERE source=? AND kind='pricing' ORDER BY at DESC LIMIT 1").bind(s.id).first<{digest:string}>():null;
    const prices=doc?await env.SIRAYA_REGISTRY.get("market:document:"+doc.digest):null;
    const needle=o.id.split("/").at(-1)!.toLowerCase();
    const fragments:string[]=[];
    if(prices){
      const lines=prices.split("\n");
      for(let i=0;i<lines.length && fragments.length<5;i++){
        if(!lines[i].toLowerCase().includes(needle))continue;
        fragments.push(lines.slice(Math.max(0,i-2),i+3).join("\n").slice(0,1800));
      }
    }
    const cost=estimate(s.id,o,input,output);
    const related=o.apiId&&o.idType&&row.source!=="kling"?link(parameter("model",identity(o.apiId,row.source)),o.apiId):esc(o.apiId);
    const accountAccess=write&&accountScoped(row.source)?'<br>'+esc(o.accountCalls?.length?"Inference verified: "+o.accountCalls.map(r=>r.scope+" · "+r.at).join(", "):
      o.accountListings?.length?"Listed by account API: "+o.accountListings.join(", "):"Account access unverified"):"";
    const cells = [esc(s.name),esc(o.id)+(modelPage?'<br>'+modelPageLink(modelPage):'')+(o.apiId?'<br>'+esc(o.idType&&row.source!=="kling" ? 'Equivalent / migration target' : 'API ID')+' — '+related:'')+accountAccess,esc([...o.inputs].join(", ")+" → "+(o.classification?o.outputs.join(", "):knownOutput(o.key)??o.outputs.join(", "))),cost===undefined?"Review billing terms":"USD "+Number(cost.toPrecision(8)),
      link(o.url,"Source evidence")+" · "+link(s.pricing,"Official pricing")+(doc?" · "+link(parameter("snapshot",doc.digest),"Pricing snapshot"):"")+
      '<details><summary>Billing evidence and discounts</summary><pre>'+esc(o.evidence)+(o.classification?"\n"+esc(o.classification.quote)+" · "+link(o.classification.url,"Classification evidence")+(o.classification.upstream?" · "+link(o.classification.upstream.url,"Aggregator mapping: "+o.classification.upstream.id):""):"")+(o.rate?'\n'+esc(JSON.stringify(o.rate,null,2)):"")+esc(fragments.length?"\n\n"+fragments.join("\n…\n"):"")+'</pre></details>',
      esc(o.listed??row.first_seen.slice(0,10))+(o.listed?" (source)":" (first scan)"),esc(o.deprecated??"Unknown"),esc(o.eol??"Unknown"),esc(o.idType??"—")];
    return {cells, modelPage, officialPage};
  }));
  const vendor=match.normalized.split("/")[0];
  const aggregators=new Set(marketSources.filter(isAggregatorSource).map(source=>source.id));
  const verified=rows.some(row=>!aggregators.has(row.source)&&originMatches(row.source,vendor));
  const offerHeaders=["Channel","Model ID","Input → output","Text estimate","Terms and sources","Listed","Deprecation","EOL","ID type"];
  const origins=parts.filter((_,i)=>!aggregators.has(rows[i].source)).map(part=>part.cells);
  const platforms=parts.filter((_,i)=>aggregators.has(rows[i].source))
    .map(part=>[...part.cells,verified?"Origin confirmed":"Needs verification"]);
  const knownOfficial=officialModelPages.get(match.normalized);
  const officialPages=[...new Set([knownOfficial,...parts.map(part=>part.officialPage)].filter((url):url is string=>!!url))]
    .filter(url=>!parts.some(part=>part.modelPage===url));
  const hidden='<input type="hidden" name="model" value="'+esc(key)+'">';
  const siraya=Object.entries(await officialPrices(env.SIRAYA_REGISTRY)).find(([id])=>identity(id)===key);
  const sirayaPrice=siraya?'<h2>SIRAYA list prices</h2>'+priceDetails(siraya[1],esc):'';
  return layout('<h2>'+esc(modelLabel(match.normalized))+'</h2>'+
    (launch?'<nav aria-label="上市資料">'+link("#launch-coverage","上市摘要與來源")+link("#promotional-draft","查看宣傳稿")+'</nav>':'')+
    (officialPages.length?'<p>Official model documentation<br>'+officialPages.map(modelPageLink).join('<br>')+'</p>':'')+
    '<form>'+hidden+'<label>Uncached text input tokens <input type="number" min="0" name="input" value="'+input+'"></label><label>Output tokens <input type="number" min="0" name="output" value="'+output+'"></label><button>Compare request cost</button></form>'+
    (origins.length?'<h3>Original providers</h3>'+table(offerHeaders,origins):'')+
    (platforms.length?'<h3>Aggregators</h3>'+table([...offerHeaders,"Origin verification"],platforms):'')+
    '<details><summary>Review checklist</summary><ol><li>Verify the exact model version and lifecycle dates against official documentation. Record ambiguous aliases and supporting URLs.</li><li>Verify availability for the target region and account, then run a representative request.</li><li>Compare billing for the same workload. Record price, limits, expected margin and any commercial or privacy constraints.</li><li>Record the proposed decision, owner, evidence and follow-up date in the review rationale.</li></ol></details>'+
    (launch?launchBriefSection(JSON.parse(launch.payload) as LaunchBrief,write):"")+
    sirayaPrice+'<h2>Listing review</h2><p>'+esc(review?(write?[decisionLabel(review.decision),review.note,review.actor,review.updated].join(" · "):decisionLabel(review.decision)):"Pending review")+'</p>'+
    (write?form("review",hidden+'<select name="decision">'+decisions.map(d=>'<option '+(review?.decision===d?'selected':'')+' value="'+d+'">'+decisionLabel(d)+'</option>').join('')+'</select><input name="note" maxlength="2000" placeholder="Review rationale" value="'+esc(review?.note)+'">',"Save review"):"")+
    (write?'<h2>Change history</h2>'+history.map(h=>'<details><summary>'+esc(h.at+" · "+h.source)+'</summary><pre>'+esc(JSON.stringify(JSON.parse(h.payload),null,2))+'</pre></details>').join(""):""),write);
}
export async function marketPage(request:Request,env:MarketEnv & AuthEnv,registry:()=>Promise<SirayaRegistry>) {
  const url=new URL(request.url), params=url.searchParams;
  const user=await authenticateAdmin(request,env);
  const write=user?.pricing_role==="product"||user?.pricing_role==="superadmin", db=env.SIRAYA_METADATA;
  if(request.method==="POST"){
    if(!user || !write || user.method==="session" && request.headers.get("origin")!==url.origin)return new Response("Forbidden",{status:403});
    const data=await request.formData(), action=data.get("action"), at=new Date().toISOString();
    let next="/market?tab=sources";
    if(action==="classify-start"){
      const ids=String(data.get("models")??"").slice(0,1000).toLowerCase().split(/[\s,]+/).filter(Boolean);
      await queueMarketClassification(env,ids.length?new Set(ids):undefined,data.get("scope")==="unmatched");
      return Response.json(await marketClassificationProgress(db));
    }else if(action==="classify-batch"){
      return Response.json(await runMarketClassificationBatch(env));
    }else if(action==="scan"){
      const s=(await sourcesFor(db)).find(x=>x.id===data.get("source"));
      if(!s)return new Response("Unknown source",{status:400});
      if(s.disabled)return new Response("Source is disabled",{status:409});
      await scanSource(env,s,at);await auditSource(env,s,at);
      if(request.headers.get("accept")==="application/json"){
        const run=(await db.prepare("SELECT * FROM market_runs WHERE source=? AND at=? ORDER BY kind").bind(s.id,at).all<Run>()).results;
        return Response.json({ok:run.length>0&&run.every(r=>r.status==="ok"),summary:run.map(r=>[r.kind,r.status,r.kind==="catalog"?r.count+" records":"",r.at,r.detail].filter(Boolean).join(" · ")).join("\n")},{headers:{"cache-control":"no-store"}});
      }
    }else if(action==="move-to-original"){
      const source=(await sourcesFor(db)).find(item=>item.id===data.get("source"));
      if(!source?.removable||!source.aggregator)return new Response("Source cannot be moved",{status:400});
      const newId=source.id.replace(/^aggregator-domain-/,"vendor-domain-");
      if(newId===source.id)return new Response("Source cannot be moved",{status:400});
      await db.prepare("INSERT OR IGNORE INTO market_source_renames(old_source,new_source,moved_at) VALUES(?,?,?)")
        .bind(source.id,newId,at).run();
    }else if(action==="disable"||action==="enable"||action==="delete"){
      const source=(await sourcesFor(db)).find(item=>item.id===data.get("source"));
      if(!source || action==="delete"&&!source.removable)return new Response("Unknown or non-removable source",{status:400});
      if(action==="delete"){
        await db.batch([
          db.prepare("INSERT INTO market_source_controls(source,status,updated) VALUES(?,'deleted',?) ON CONFLICT(source) DO UPDATE SET status='deleted',updated=excluded.updated").bind(source.id,at),
          db.prepare("DELETE FROM market_source_requests WHERE json_extract(definition,'$.id')=?").bind(source.id),
          ...["market_revisions","market_offers","market_documents","market_runs"].map(table=>db.prepare("DELETE FROM "+table+" WHERE source=?").bind(source.id))
        ]);
      }else{
        await db.prepare("INSERT INTO market_source_controls(source,status,updated) VALUES(?,?,?) ON CONFLICT(source) DO UPDATE SET status=excluded.status,updated=excluded.updated WHERE status<>'deleted'")
          .bind(source.id,action==="disable"?"disabled":"active",at).run();
      }
    }else if(action==="review"){
      const key=String(data.get("model")), decision=String(data.get("decision"));
      if(!decisions.includes(decision)||!await db.prepare("SELECT 1 FROM market_offers WHERE model_key=? LIMIT 1").bind(key).first())return new Response("Invalid review",{status:400});
      await db.prepare("INSERT OR REPLACE INTO market_reviews VALUES(?,?,?,?,?)").bind(key,decision,String(data.get("note")??"").slice(0,2000),user.username,at).run();
      next=parameter("model",key);
    }else if(action==="request"||action==="request-aggregator"){
      const name=String(data.get("name")??"").trim();
      if(!name||name.length>240)return new Response("Invalid source",{status:400});
      await db.prepare("INSERT OR IGNORE INTO market_source_requests(name,actor,requested) VALUES(?,?,?)").bind(name,user.username,at).run();
      const source=await discover(db,name,env,at,action==="request-aggregator");
      if(source&&await sourceAcceptsScan(db,source.id,at)){
        await scanSource(env,source,at);
        await auditSource(env,source,at);
        const runs=(await db.prepare("SELECT kind,status,count,detail FROM market_runs WHERE source=? AND at=? ORDER BY kind").bind(source.id,at).all<Run>()).results;
        const summary=runs.map(run=>run.kind+" "+run.status+(run.kind==="catalog"&&run.status==="ok"?" ("+run.count+" records)":"")+(run.detail?" "+run.detail:"")).join(" · ");
        await db.prepare("UPDATE market_source_requests SET requested=?,detail=? WHERE name=?")
          .bind(at,"Enabled as "+source.name+" ["+source.id+"] · "+summary,name).run();
      }
    }else return new Response("Unknown action",{status:400});
    return Response.redirect(url.origin+next,303);
  }
  if(request.method!=="GET")return new Response("Method not allowed",{status:405});
  const tab=params.get("tab");
  if(!write&&(tab==="sources"||tab==="classification"||params.has("snapshot"))){
    return user
      ? new Response("Forbidden",{status:403,headers:{"cache-control":"private, no-store"}})
      : Response.redirect(url.origin+"/admin",302);
  }
  if(params.has("snapshot")){
    const digest=params.get("snapshot")!;
    if(!/^[a-f0-9]{64}$/.test(digest))return new Response("Invalid snapshot",{status:400});
    if(!await db.prepare("SELECT 1 FROM market_documents WHERE digest=? LIMIT 1").bind(digest).first()){
      return new Response("Snapshot unavailable",{status:404});
    }
    const body=await env.SIRAYA_REGISTRY.get("market:document:"+digest);
    return new Response(body??"Snapshot unavailable",{status:body?200:404,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
  }
  if(params.get("tab")==="classification"){
    const progress=await marketClassificationProgress(db);
    const rows=(await db.prepare("SELECT b.source,b.model_id,b.result,json_extract(o.payload,'$.upstreamCandidates') candidates FROM market_classification_backfill b LEFT JOIN market_offers o ON o.source=b.source AND o.id=b.model_id ORDER BY b.source,b.model_id").all<{source:string;model_id:string;result:string;candidates:string|null}>()).results;
    const names=new Map((await sourcesFor(db)).map(source=>[source.id,source.name]));
    return layout("<h2>Classification results</h2><p>"+progress.total+" submitted · "+progress.pending+" pending · "+
      progress.classified+" classified</p>"+table(["Source","Model","Outcome","Aggregator ID evidence"],rows.map(row=>[
        esc(names.get(row.source)??row.source),esc(row.model_id),esc(row.result||"Pending"),
        ((row.candidates?JSON.parse(row.candidates):[]) as {id:string;url:string}[]).map(candidate=>link(candidate.url,candidate.id)).join("<br>")
      ])),write);
  }
  if(params.get("tab")==="sources")return sourcesPage(env,write);
  if(tab==="additions" || tab==="hourly")return updatesPage(env,params,"additions",write);
  if(tab==="changes")return updatesPage(env,params,"changes",write);
  if(params.has("model")){
    const key=params.get("model")!;
    const separator=key.indexOf("/");
    if(separator>0&&key.startsWith("aggregator-domain-")){
      const moved=await db.prepare("SELECT new_source FROM market_source_renames WHERE old_source=?")
        .bind(key.slice(0,separator)).first<{new_source:string}>();
      if(moved){
        params.set("model",moved.new_source+key.slice(separator));
        return Response.redirect(url.href,302);
      }
    }
    return details(env,key,params,write);
  }
  const live=await registry().catch(()=>null);
  const router=new Set(live?.models.flatMap(m=>[m.id.toLowerCase(),identity(m.id)])??[]);
  const looseId=(id:string)=>id.split("/").at(-1)!.toLowerCase().replace(/^(?:(?:fw|dola|siraya)-)+/,"").replace(/[^a-z0-9]/g,"");
  const similar=new Set(live?.models.map(m=>looseId(m.id))??[]);
  const rows=(await db.prepare("SELECT o.model_key,json_extract(o.payload,'$.family') family,json_extract(o.payload,'$.classification') classification,json_extract(o.payload,'$.outputs') outputs,json_extract(o.payload,'$.listed') listed,json_extract(o.payload,'$.deprecated') deprecated,json_extract(o.payload,'$.eol') eol,json_extract(o.payload,'$.lifecycle') lifecycle,json_extract(o.payload,'$.idType') id_type,json_extract(o.payload,'$.accountCalls') account_calls,json_extract(o.payload,'$.apiId') api_id,o.source,o.first_seen,o.baseline,r.decision FROM market_offers o LEFT JOIN market_reviews r USING(model_key) JOIN (SELECT source,max(at) at FROM market_runs WHERE kind='catalog' AND status='ok' GROUP BY source) s ON s.source=o.source AND s.at=o.last_seen ORDER BY o.first_seen DESC,o.model_key").all<{model_key:string;family:string;classification:string|null;outputs:string;listed:string|null;deprecated:string|null;eol:string|null;lifecycle:string|null;id_type:string|null;account_calls:string|null;api_id:string|null;source:string;first_seen:string;baseline:number;decision:string|null}>()).results;
  const groups=new Map<string,{classified:boolean;sources:string[];family:string;outputs:Set<string>;seen:string;baseline:boolean;decision:string;dates:typeof rows}>();
  for(const r of rows){
    const g=groups.get(r.model_key)??{classified:false,sources:[],family:r.family,outputs:new Set<string>(),seen:r.first_seen,baseline:false,decision:r.decision??decisions[0],dates:[]};
    g.dates.push(r);
    if(!g.sources.includes(r.source))g.sources.push(r.source);
    if(r.classification&&!g.classified){
      g.classified=true;
      g.family=r.family;
      g.outputs.clear();
    }
    if(Boolean(r.classification)===g.classified)for(const v of JSON.parse(r.outputs))g.outputs.add(v);
    if(r.first_seen<=g.seen){g.seen=r.first_seen;g.baseline=Boolean(r.baseline);}
    groups.set(r.model_key,g);
  }
  const all=params.get("tab")==="all";
  function state(key:string,sources:string[]) {
    if(!live?.models.length)return "Router unavailable";
    if(router.has(key))return "Listed";
    if(similar.has(looseId(key)) || sources.every(s=>s==="aws"))return "Identity needs review";
    return "Unmatched";
  }
  const marketSources=await sourcesFor(db);
  const aggregators=new Set(marketSources.filter(isAggregatorSource).map(source=>source.id));
  const showAggregators=params.get("source")==="aggregators";
  const sourceTab=(value:string,label:string,current:boolean)=>'<a '+(current?'aria-current="page" style="font-weight:700" ':'')+'href="/market?'+esc(new URLSearchParams({tab:all?"all":"candidates",source:value}).toString())+'">'+label+'</a>';
  const sourceTabs='<nav aria-label="Model source type">'+sourceTab("origin","Origin providers",!showAggregators)+sourceTab("aggregators","Aggregators",showAggregators)+'</nav>';
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Singapore",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  function lifecycleStatus(key:string, dates:typeof rows) {
    const original=dates.filter(row=>!aggregators.has(row.source)&&originMatches(row.source,key.split("/")[0]));
    const statusFor=(r:typeof rows[number])=>{
      if(r.lifecycle==="Retired"||r.eol && r.eol<=today)return "Retired";
      if(r.lifecycle==="Deprecated"||r.deprecated && r.deprecated<=today||r.eol)return "Deprecated";
      return r.lifecycle==="Unknown"?"Unknown":r.lifecycle==="Legacy"?"Legacy":"Active";
    };
    const states=(original.length?original:dates.filter(r=>aggregators.has(r.source)===showAggregators)).map(statusFor);
    return (["Active","Legacy","Deprecated","Retired"] as const).find(state=>states.includes(state))??"Unknown";
  }
  function qualifies(key:string,dates:typeof rows){
    const provider=key.split("/")[0];
    const lifecycle=lifecycleStatus(key,dates);
    if(!accountScoped(provider))return !["Retired","Unknown"].includes(lifecycle);
    return lifecycle==="Active"&&dates.some(row=>row.source===provider&&!row.api_id&&row.id_type!=="Historical API ID"&&
      (JSON.parse(row.account_calls??"[]") as {at:string}[]).some(probe=>{
        const age=Date.now()-Date.parse(probe.at);
        return age>=0&&age<=2*60*60*1000;
      }));
  }
  const cards=[...groups].filter(([key,g])=>(all||state(key,g.sources)==="Unmatched"&&qualifies(key,g.dates))&&g.sources.some(s=>aggregators.has(s)===showAggregators)).sort((a,b)=>b[1].seen.localeCompare(a[1].seen));
  const names=new Map((marketSources).map(s=>[s.id,s.name]));
  return layout('<h2>'+(all?'All models':'Unlisted candidates')+'</h2><p>'+(!live?.models.length?'The live Router catalogue is unavailable. Candidate checks are paused.':'Router status uses the live catalogue. Origin verification requires an exact model key in the original provider catalogue.')+'</p>'+
    sourceTabs+report(cards.map(([key,g])=>{
      const vendor=key.split("/")[0];
      const origin=g.sources.filter(s=>!aggregators.has(s)), platform=g.sources.filter(s=>aggregators.has(s));
      const verified=origin.some(s=>originMatches(s,vendor));
      const family=g.classified?g.family:modelFamily(key,g.family);
      const date=g.dates.filter(r=>r.listed).sort((a,b)=>Number(!aggregators.has(b.source)&&originMatches(b.source,vendor))-Number(!aggregators.has(a.source)&&originMatches(a.source,vendor))||a.listed!.localeCompare(b.listed!))[0];
      const lifecycle=(field:"deprecated"|"eol")=>[...new Set(g.dates.filter(r=>r[field]).map(r=>r[field]+" ("+(names.get(r.source)??r.source)+")"))].join(", ")||"Unknown";
      return [link(parameter("model",key),modelLabel(key)),...[
        family,g.classified?[...g.outputs].join(", "):knownOutput(key)??[...g.outputs].join(", "),origin.map(s=>names.get(s)??s).join(", "),
        platform.map(s=>names.get(s)??s).join(", "),verified?"Origin confirmed":"Needs verification",
        state(key,g.sources),date?.listed??g.seen.slice(0,10),date?names.get(date.source)??date.source:"First scan",
        lifecycle("deprecated"),lifecycle("eol"),g.baseline?"Baseline":"New discovery",decisionLabel(g.decision),lifecycleStatus(key,g.dates),[...new Set(g.dates.filter(r=>r.id_type).map(r=>r.id_type))].join(", ")||"—"
      ].map(esc)];
    }),showAggregators),write);
}
