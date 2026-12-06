import { priceDetails } from "./siraya-prices.js";
import { estimatePanel, estimateScript } from "./sales-estimate.js";
import { type modelListRows } from './model-list.js';
import { applyVendor, effectiveFactor, restoreDraft, validFactor, vendorChanges } from './sales-pricing.js';
const html = (v: unknown) => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function salesEditor(rows: Awaited<ReturnType<typeof modelListRows>>, username: string, floors:Record<string,number>={}, templates:{id:number;name:string;version:number;items_json:string;description:string}[]=[], product=false, canQuote=!product): string {
  const models=rows.map(r=>({id:String(r.cells[3]),vendor:String(r.cells[1]),family:r.modelFamily,name:String(r.cells[2]),category:String(r.cells[5]),officialPrice:r.officialPrice,floor:floors[String(r.cells[3])]??(typeof r.cells[4]==='number'?r.cells[4]:1),base:typeof r.cells[4]==='number'?r.cells[4]:1}));
  const options=(items:string[])=>[...new Set(items)].sort().map(s=>`<option value="${html(s)}">${html(s)}</option>`).join('');
  return `<div id="sales-workbench" data-owner="${html(username)}"><div class="sales-heading"><h1>Pricing management</h1>${product ? '<a href="/model-list?manage=1">Manage catalog specifications</a>' : ""}<span id="draft-status" role="status">Drafts are stored in this browser only</span></div>
  <form id="form"><h2>Customer details</h2><section class="quote-settings"><label>Customer name<input id="customer" maxlength="120" required placeholder="e.g. Acme Technologies"></label><label>Valid for (days)<input id="days" type="number" min="1" max="365" value="30" required></label><label class="quote-note">Quote notes<input id="note" maxlength="2000" placeholder="Payment terms, service scope, or contact details"></label></section>
  <div class="draft-tools"><button id="save-draft" type="button">Save draft</button><select id="draft-list" aria-label="Saved drafts"><option value="">Saved drafts</option></select><button id="load-draft" type="button">Load draft</button><button id="new-draft" type="button">New draft</button><button id="undo" type="button" disabled>Undo</button></div>
  <section class="pricing-panel"><h2>Models & pricing</h2><div class="pricing-filters"><input id="search" type="search" placeholder="Search models or model families"><select id="vendor" aria-label="Filter model family"><option value="">All model families</option>${options(models.map(m=>m.vendor))}</select><select id="category" aria-label="Filter category"><option value="">All categories</option>${options(models.map(m=>m.category))}</select><label class="inline"><input id="selected-only" type="checkbox">Selected only</label><label class="inline"><input id="custom-only" type="checkbox">Custom prices only</label><span id="visible-count"></span></div>
  <details class="pricing-card pricing-advanced">
    <summary>More pricing actions and templates</summary>
    <fieldset><legend>Model families to update</legend>
      <div class="batch-vendors">${[...new Set(models.map(m=>m.vendor))].sort().map(v=>`<label class="inline"><input type="checkbox" class="batch-vendor" value="${html(v)}">${html(v)}</label>`).join('')}</div>
    </fieldset>
    <div class="pricing-actions">
      <label>Adjustment mode<select id="adjust-mode"><option value="set">Set a fixed factor</option><option value="delta">Adjust current prices</option></select></label>
      <label class="adjustment-value">Adjustment<input type="number" id="adjust-value" step="0.01" value="0.80" form="batch-adjust"></label>
      <button type="button" id="multi-apply">Preview bulk update</button>
    </div>
    <div class="pricing-actions">
      <select id="template" aria-label="Pricing template"><option value="">Choose a pricing template</option><option value="catalog">Platform defaults (all models)</option><option value="vendor">Defaults for selected model families</option>${templates.map(t=>`<option value="${t.id}">${html(t.name)} · v${t.version}</option>`).join('')}</select>
      <button id="use-template" type="button">Preview template</button>
      <span id="template-description"></span>
      ${product?`<button id="save-template" type="button">Save selected prices as template</button><button id="retire-template" type="button">Retire template</button>`:''}
    </div>
    ${product?`<div class="pricing-actions">
      <label>Effective at (local time)<input type="datetime-local" id="policy-effective-at"></label>
      <button id="set-floor" type="button">Propose sales floors</button>
      <button id="set-default" type="button">Propose sales defaults</button>
      <button id="set-public-price" type="button">Propose public pricing factors</button>
    </div>`:''}
  </details>
  <script type="application/json" id="template-data">${JSON.stringify(templates).replace(/</g,'\\u003c')}</script>
  <details class="pricing-card"><summary>Bulk model actions</summary><div class="pricing-actions"><label class="inline">Discount Factor<input id="batch" type="number" min="0" max="1" step="any" value="0.88"></label><label class="inline"><input id="auto-select" type="checkbox" checked>Also select models</label><span class="action-divider"></span><select id="scope" aria-label="Bulk pricing scope"><option value="filtered">Current filter results</option><option value="selected">All selected models</option><option value="selected-filtered">Selected within filter</option></select><button id="apply" type="button">Apply bulk pricing</button><button id="reset-prices" type="button">Use inherited prices</button></div>
  <div class="pricing-help"><span>Pricing priority: model override &gt; category discount &gt; model family discount &gt; catalog default.</span><span>A factor of 0.88 means 88% of list price.</span><button id="select" type="button">Select filtered models</button><button id="clear" type="button">Deselect filtered models</button></div>
  </details><div id="vendor-rules" aria-label="Configured vendor discounts"></div>
  <button type="button" id="expand-models">Expand all</button> <button type="button" id="collapse-models">Collapse all</button><div class="scroll models"><table><thead><tr><th>Select</th><th>Model family / Category / Model</th><th>Discount Factor</th><th>Price source</th><th>Actions</th></tr></thead><tbody id="models">${models.map(m=>`<tr data-id="${html(m.id)}"><td><input type="checkbox" class="pick" aria-label="Select ${html(m.id)}"></td><td><span class="model-title" data-no-translate>${html(m.name)}</span><small data-no-translate>${html(m.id)}</small></td><td><input class="factor" type="number" min="0" max="1" step="any" value="${m.base}" aria-label="${html(m.id)} discount"></td><td class="price-source"></td><td><button type="button" class="reset-model">Use inherited price</button>${m.officialPrice?`<details><summary>Siraya list price</summary>${priceDetails(m.officialPrice,html)}<strong>Quoted price</strong>${priceDetails(m.officialPrice,html,true)}</details>`:""}</td></tr>`).join('')}</tbody></table></div>
  </section><p id="status" role="status"></p>${estimatePanel}<section${canQuote ? '' : ' hidden'}><h2>Review and publish</h2><label>Internal discount reason and estimated usage<textarea id="discount-reason" maxlength="2000"></textarea></label><p id="quote-status" role="status"></p><div class="quote-submit"><span id="count"></span><button class="primary" id="create" type="submit" aria-describedby="quote-status"${canQuote ? '' : ' disabled'}>Publish quote / Request approval</button></div><div id="result" hidden><label>Customer quote link<input id="link" readonly></label><button id="copy" type="button">Copy link</button> <a id="open" target="_blank" rel="noopener">View customer quote</a></div></section></form></div>
  <script id="pricing-data" type="application/json">${JSON.stringify(models).replace(/</g,'\\u003c')}</script>`;
}
export const salesEditorStyles = `
#sales-workbench .pricing-advanced fieldset{min-inline-size:0;padding:8px 12px 12px;border-radius:var(--radius-sm)}
#sales-workbench .pricing-advanced legend{padding:0 4px;font-size:var(--fs-13)}
#sales-workbench .batch-vendors{display:flex;flex-wrap:wrap;gap:8px 16px}
#sales-workbench .pricing-advanced .pricing-actions{align-items:flex-end}
#sales-workbench .pricing-advanced .pricing-actions label{display:grid;gap:3px;min-width:0;max-width:100%}
#sales-workbench .pricing-advanced .pricing-actions label input{margin:0}
#sales-workbench .pricing-advanced .pricing-actions select{max-width:100%}
#sales-workbench .adjustment-value{width:8rem}
body.site-app:has(#sales-workbench) main{max-width:none;padding:16px 22px 36px}#sales-workbench{font-size: var(--fs-14);line-height:1.4}body.site-app #sales-workbench h1{font-size:22px;margin:0}.sales-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}#draft-status{font-size: var(--fs-12);color:var(--muted)}
#sales-workbench section{margin:10px 0;padding:12px;border-radius: var(--radius-md)}#sales-workbench label{font-size: var(--fs-13);font-weight:500}body.site-app #sales-workbench input,body.site-app #sales-workbench select,body.site-app #sales-workbench button{font-size: var(--fs-13);line-height:1.3;padding:5px 8px;border:1px solid var(--field-line);border-radius: var(--radius-sm);min-width:0;height:30px}#sales-workbench input[type=checkbox]{height:16px;width:16px;padding:0;margin:0;flex:0 0 16px}#sales-workbench button{white-space:nowrap}#sales-workbench .primary{border-color:var(--teal)}.quote-settings{display:grid;grid-template-columns:minmax(180px,1fr) 100px minmax(250px,2fr);gap:12px}#sales-workbench label input{margin-top:3px}#sales-workbench .inline{display:flex;align-items:center;gap:6px;white-space:nowrap}#sales-workbench .inline input{margin:0;width:auto}#sales-workbench #batch{width:82px}.draft-tools,.pricing-filters,.pricing-actions,.pricing-help{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.draft-tools{margin:8px 0}.draft-tools select{max-width:340px}.pricing-actions{margin:10px 0 6px}.pricing-help{color:var(--muted);font-size: var(--fs-12);gap:10px}.pricing-help button{margin-left:0}#sales-workbench #search{width:240px}#visible-count{margin-left:auto;font-size: var(--fs-12)}.action-divider{height:20px;border-left:1px solid var(--line);margin:0 4px}#vendor-rules{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}#vendor-rules:empty{display:none}.vendor-rule{display:inline-flex;align-items:center;gap:5px;background:var(--success-bg);border:1px solid var(--field-line);padding:2px 6px;border-radius: var(--radius-sm);font-size: var(--fs-12)}#sales-workbench .vendor-rule button{height:22px;padding:0 4px;border:0;background:transparent}
#sales-workbench .pricing-group{background:var(--raised)}#sales-workbench .pricing-group input{width:82px}#sales-workbench tr[data-id] td:nth-child(2){padding-left:48px}#sales-workbench .models [hidden]{display:none}
#sales-workbench .models{max-height:none;height:clamp(320px,calc(100vh - 315px),1000px);margin:8px 0;border:1px solid var(--line);border-radius: var(--radius-sm)}#sales-workbench td,#sales-workbench th{padding:4px 8px;font-size: var(--fs-13);line-height:1.25}#sales-workbench th{height:30px}#sales-workbench td{height:38px}#sales-workbench td input.factor{height:26px;width:82px;padding:3px 7px}#sales-workbench td small{display:inline;margin-left:10px;font-size: var(--fs-11);color:var(--muted)}#sales-workbench td .model-title{font-size: var(--fs-13)}#sales-workbench tr[data-custom=true]{background:var(--info-bg)}#sales-workbench .price-source{font-size: var(--fs-12);color:var(--muted)}#sales-workbench .reset-model{height:24px;padding:2px 6px;font-size: var(--fs-12)}#sales-workbench .quote-submit{display:flex;align-items:center;gap:12px;flex-wrap:wrap}#sales-workbench #status{margin:0;font-size:var(--fs-13)}#sales-workbench #quote-status{margin:0;font-size:var(--fs-13)}#sales-workbench #quote-status:not(:empty){margin:8px 0}#sales-workbench #quote-status[data-error]{color:var(--coral)}#sales-workbench #result{padding:8px;background:var(--success-bg)}#sales-workbench #result label{display:flex;gap:8px;align-items:center}#sales-workbench #result input{flex:1}body:has(#sales-workbench) main>details{margin-top:12px;border:1px solid var(--line);border-radius: var(--radius-md);background:var(--panel);padding:10px}body:has(#sales-workbench) main>details summary{font-size: var(--fs-14);font-weight:600;cursor:pointer}
#sales-workbench{min-width:0}#sales-workbench h2{font-size: var(--fs-17);margin:10px 0}#sales-workbench .pricing-card{margin:10px 0;padding:10px;border:1px solid var(--line);border-radius: var(--radius-md)}#sales-workbench summary{font-weight:650;cursor:pointer}#sales-workbench fieldset{margin:10px 0;border:1px solid var(--line)}.estimate-grid{display:grid;grid-template-columns:minmax(200px,1fr) minmax(0,2fr);gap:24px}.estimate-grid label{margin:8px 0}.estimate-grid select,.estimate-grid input,.estimate-grid canvas{display:block;width:100%}.estimate-grid strong{color:var(--teal);font-size:23px}@media(max-width:850px){.estimate-grid{grid-template-columns:1fr}}@media(min-width:1500px){#sales-workbench .models{height:calc(100vh - 300px)}}@media(max-width:1000px){#sales-workbench td small{display:block;margin:2px 0 0}.quote-settings{grid-template-columns:1fr 90px}.quote-note{grid-column:1/-1}#sales-workbench .models{height:55vh;min-height:300px}.sales-heading{align-items:flex-start;flex-direction:column;gap:4px}body.site-app:has(#sales-workbench) main{padding:12px}#visible-count{margin-left:0}}
`;

export const salesEditorScript = `(()=>{
${validFactor.toString()}
${effectiveFactor.toString()}
${applyVendor.toString()}
${restoreDraft.toString()}
${vendorChanges.toString()}
const $=s=>document.querySelector(s),models=JSON.parse($('#pricing-data').textContent),rows=[...document.querySelectorAll('#models tr')],byId=new Map(models.map(m=>[m.id,m]));
const owner=$('#sales-workbench').dataset.owner,key='siraya:sales:drafts:v2:'+owner;const empty=()=>({customer:'',days:30,note:'',vendors:{},models:{}});let state=empty(),history=[],saved=[],timer;
function notify(text){$('#status').textContent=text}
function notifyQuote(text, error=false){
  const status=$('#quote-status');
  status.toggleAttribute('data-error',error);
  status.textContent=text;
}
function clearQuoteResult(){
  $('#result').hidden=true;
  notifyQuote('');
}
function fields(){state.customer=$('#customer').value;const days=Number($('#days').value);if(Number.isInteger(days)&&days>=1&&days<=365)state.days=days;state.note=$('#note').value}
function storage(){return {version:2,working:state,saved:saved}}
function persist(){clearTimeout(timer);try{localStorage.setItem(key,JSON.stringify(storage()));$('#draft-status').textContent='Automatically saved in this browser'}catch{$('#draft-status').textContent='Could not save: browser storage is unavailable'}}
function autoSave(){clearTimeout(timer);timer=setTimeout(persist,350)}
function checkpoint(){fields();history.push(structuredClone(state));if(history.length>30)history.shift();$('#undo').disabled=false;clearQuoteResult()}
function item(id){return state.models[id]??{selected:false,override:null}}
function matches(m){const query=$('#search').value.trim().toLowerCase();return(!$('#vendor').value||m.vendor===$('#vendor').value)&&(!$('#category').value||m.category===$('#category').value)&&(!query||(m.name+' '+m.id+' '+m.vendor).toLowerCase().includes(query))&&(!$('#selected-only').checked||item(m.id).selected)&&(!$('#custom-only').checked||item(m.id).override!==null)}
function scope(){return models.filter(m=>$('#scope').value==='selected'?item(m.id).selected:matches(m)&&($('#scope').value!=='selected-filtered'||item(m.id).selected))}
function renderFields(){$('#customer').value=state.customer;$('#days').value=state.days;$('#note').value=state.note;$('#customer').dispatchEvent(new Event('estimate-customer'))}
const groups=new Map(), expanded=new Set();
function addGroup(vendor,category){
  const key=JSON.stringify(category===null?[vendor]:[vendor,category]);
  if(groups.has(key))return groups.get(key);
  const row=document.createElement('tr');row.className='pricing-group';
  const title=row.insertCell();title.colSpan=2;
  title.style.paddingLeft=category===null?'8px':'32px';
  const toggle=document.createElement('button');toggle.type='button';title.append(toggle);
  toggle.onclick=()=>{if(expanded.has(key))expanded.delete(key);else expanded.add(key);render()};
  const input=document.createElement('input');
  input.type='number';input.min='0';input.max='1';input.step='any';input.placeholder='Default';
  input.setAttribute('aria-label',[vendor,category,'discount factor'].filter(Boolean).join(' '));
  row.insertCell().append(input);
  const info=row.insertCell(),actions=row.insertCell();
  const save=document.createElement('button'),reset=document.createElement('button');
  save.type=reset.type='button';save.textContent='Apply';reset.textContent='Use inherited price';actions.append(save,reset);
  function update(clear){
    const value=input.valueAsNumber;
    if(!clear&&!validFactor(value)){notify('Enter a discount factor between 0 and 1');input.focus();return}
    checkpoint();
    const rules=category===null?state.vendors:(state.categories??={});
    const ruleKey=category===null?vendor:key;
    if(clear)delete rules[ruleKey];else rules[ruleKey]=value;
    render();persist();
  }
  save.onclick=()=>update(false);reset.onclick=()=>update(true);
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();update(false)}};
  const group={key,vendor,category,row,toggle,input,info,reset,members:[]};
  groups.set(key,group);$('#models').append(row);return group;
}
for(const row of [...rows].sort((a,b)=>{
  const x=byId.get(a.dataset.id),y=byId.get(b.dataset.id);
  return x.vendor.localeCompare(y.vendor)||x.category.localeCompare(y.category)||x.name.localeCompare(y.name);
})){
  const m=byId.get(row.dataset.id);
  addGroup(m.vendor,null).members.push(m);addGroup(m.vendor,m.category).members.push(m);
  $('#models').append(row);
}
function renderGroups(){
  for(const g of groups.values()){
    const family=g.category===null,matched=g.members.filter(matches).length;
    g.row.hidden=!matched||(!family&&!expanded.has(JSON.stringify([g.vendor])));
    const open=expanded.has(g.key);
    g.toggle.setAttribute('aria-expanded',String(open));
    g.toggle.textContent=(open?'▾ ':'▸ ')+(g.category??g.vendor)+' ('+matched+')';
    const own=family?state.vendors[g.vendor]:state.categories?.[g.key];
    g.input.value=own??state.vendors[g.vendor]??'';
    g.reset.hidden=own===undefined;
    const exceptions=g.members.filter(m=>item(m.id).override!==null).length;
    const affected=g.members.filter(m=>item(m.id).override===null&&(!family||state.categories?.[JSON.stringify([m.vendor,m.category])]==null)).length;
    const source=own!==undefined?(family?'Family discount':'Category discount'):!family&&state.vendors[g.vendor]!==undefined?'Inherited from '+g.vendor:'Catalog default';
    g.info.textContent=source+' · Applies to '+affected+' of '+g.members.length+' models · '+exceptions+' model overrides retained';
  }
}
$('#expand-models').onclick=()=>{for(const key of groups.keys())expanded.add(key);render()};
$('#collapse-models').onclick=()=>{expanded.clear();render()};
function render(){renderGroups();let count=0,visible=0;for(const row of rows){const m=byId.get(row.dataset.id),v=item(m.id);const matched=matches(m);if(matched)visible++;row.hidden=!matched||!expanded.has(JSON.stringify([m.vendor]))||!expanded.has(JSON.stringify([m.vendor,m.category]));row.querySelector(".reset-model").hidden=v.override===null;for(const rate of row.querySelectorAll("[data-rate]"))rate.textContent=String(Number((Number(rate.dataset.rate)*effectiveFactor(m,state)).toPrecision(12)));if(v.selected)count++;row.querySelector('.pick').checked=v.selected;row.querySelector('.factor').value=effectiveFactor(m,state);row.dataset.custom=String(v.override!==null);row.querySelector('.price-source').textContent=(v.override!==null?'Model override':state.categories?.[JSON.stringify([m.vendor,m.category])]!=null?'Category discount':Object.hasOwn(state.vendors,m.vendor)?'Model family discount':'Catalog default')+' · Floor '+m.floor+((effectiveFactor(m,state)<m.floor||effectiveFactor(m,state)===0)?' · Awaiting approval':'')}$('#count').textContent=(state.parentId?'Revision · ':'')+''+count+' models selected';$('#visible-count').textContent='Showing '+visible+' / '+models.length;$('#undo').disabled=!history.length;
if(document.querySelector('#estimate')?.dataset.ready)renderEstimate();
const rules=$('#vendor-rules');rules.replaceChildren();for(const vendor of Object.keys(state.vendors)){const tag=document.createElement('span');tag.className='vendor-rule';const text=document.createElement('span');text.dataset.noTranslate='';text.textContent=vendor+' · '+state.vendors[vendor];tag.append(text);const button=document.createElement('button');button.type='button';button.textContent='×';button.setAttribute('aria-label','Remove '+vendor+' discount');button.onclick=()=>{checkpoint();delete state.vendors[vendor];render();persist()};tag.append(button);rules.append(tag)}}
function list(){const select=$('#draft-list');select.replaceChildren(new Option('Saved drafts',''));for(const d of saved){const option=new Option(d.name,d.id);option.dataset.noTranslate='';select.add(option)}}
try{const data=JSON.parse(localStorage.getItem(key)||'null');if(data?.version===2){state=restoreDraft(data.working,models);saved=Array.isArray(data.saved)?data.saved.slice(0,30).flatMap(d=>{try{return[{id:String(d.id),name:String(d.name).slice(0,160),draft:restoreDraft(d.draft,models)}]}catch{return[]}}):[];$('#draft-status').textContent='Last working draft restored'}}catch{$('#draft-status').textContent='Could not read draft. Check browser storage.'}renderFields();render();list();
${estimateScript}
$('#estimate').dataset.ready='true';
for(const id of ['search','vendor','category','selected-only','custom-only'])$('#'+id).addEventListener(id==='search'?'input':'change',()=>{if($('#search').value.trim()||$('#category').value){for(const g of groups.values())if(g.members.some(matches))expanded.add(g.key)}render();if(id==='vendor'&&Object.hasOwn(state.vendors,$('#vendor').value))$('#batch').value=state.vendors[$('#vendor').value]});
$('#models').addEventListener('input',e=>{if(!e.target.classList.contains('factor'))return;const row=e.target.closest('tr'),id=row.dataset.id,n=e.target.value===''?null:Number(e.target.value);if(!validFactor(n))return;if(!e.target.dataset.editing){checkpoint();e.target.dataset.editing='true'}state.models[id]={...item(id),override:n};row.dataset.custom='true';row.querySelector('.price-source').textContent='Model override';autoSave()});
$('#models').addEventListener('change',e=>{const row=e.target.closest('tr');if(!row?.dataset.id)return;const id=row.dataset.id;const current=item(id);if(e.target.classList.contains('factor')){const n=e.target.value===''?null:Number(e.target.value);if(!validFactor(n)){delete e.target.dataset.editing;notify('Invalid model or discount. Discount factors must be between 0 and 1.');render();return}if(!e.target.dataset.editing)checkpoint();delete e.target.dataset.editing;state.models[id]={...current,override:n}}else{checkpoint();state.models[id]={...current,selected:e.target.checked}}render();persist()});
$('#models').addEventListener('click',e=>{if(!e.target.closest('.reset-model'))return;const id=e.target.closest('tr').dataset.id;checkpoint();state.models[id]={...item(id),override:null};render();persist()});
function factor(){const n=$('#batch').value===''?null:Number($('#batch').value);if(!validFactor(n)){notify('Invalid model or discount. Discount factors must be between 0 and 1.');return null}return n}

$('#apply').onclick=()=>{const n=factor(),targets=scope();if(n===null)return;if(!targets.length)return notify('No models in the current scope');checkpoint();for(const m of targets)state.models[m.id]={selected:$('#auto-select').checked||item(m.id).selected,override:n};render();persist();notify('Bulk pricing saved')};
$('#reset-prices').onclick=()=>{const targets=scope();if(!targets.length)return;checkpoint();for(const m of targets)state.models[m.id]={...item(m.id),override:null};render();persist()};
for(const [id,selected] of [['select',true],['clear',false]])$('#'+id).onclick=()=>{const targets=models.filter(matches);if(!targets.length)return;checkpoint();for(const m of targets)state.models[m.id]={...item(m.id),selected};render();persist()};
for(const id of ['customer','days','note'])$('#'+id).addEventListener('input',()=>{fields();clearQuoteResult();autoSave()});
$('#undo').onclick=()=>{if(!history.length)return;state=history.pop();clearQuoteResult();renderFields();render();persist()};
$('#save-draft').onclick=()=>{fields();try{restoreDraft(state,models)}catch{return notify('Enter a valid number of days')}if(saved.length>=30)return notify('You can save up to 30 drafts');const name=(state.customer||'Untitled draft')+' · '+new Date().toLocaleString();saved.unshift({id:crypto.randomUUID(),name,draft:structuredClone(state)});list();$('#draft-list').value=saved[0].id;persist();notify('Draft saved. Continue configuring other model families.')};
$('#load-draft').onclick=()=>{const d=saved.find(d=>d.id===$('#draft-list').value);if(!d)return;checkpoint();state=restoreDraft(d.draft,models);renderFields();render();persist();notify('Draft loaded')};
$('#new-draft').onclick=()=>{checkpoint();state=empty();renderFields();render();persist();notify('New draft created. Use Undo to restore the previous draft.')};
window.addEventListener('pagehide',()=>{fields();persist()});
const templates=JSON.parse($('#template-data').textContent);
const picked=()=>models.filter(m=>item(m.id).selected).map(m=>({id:m.id,factor:effectiveFactor(m,state)}));
const vendors=()=>new Set([...document.querySelectorAll('.batch-vendor:checked')].map(e=>e.value));
function preview(changes,title){
  if(!changes.length){notify('No models match. Check the scope and override settings.');return false}
  const invalid=changes.find(c=>!validFactor(c.factor));
  if(invalid){notify(invalid.id+' is outside the 0–1 range after adjustment');return false}
  return confirm(title+' · '+changes.length+' models\\n'+changes.map(c=>{
    const m=byId.get(c.id);
    return m.id+'  '+effectiveFactor(m,state)+' → '+c.factor+(c.factor<m.floor||!c.factor?' (requires approval)':'');
  }).join('\\n'));
}
function applyChanges(changes){
  for(const c of changes)state.models[c.id]={selected:$('#auto-select').checked||item(c.id).selected,override:c.factor};
  render();persist();
}
$('#adjust-mode').onchange=()=>{$('#adjust-value').value=$('#adjust-mode').value==='delta'?'0.01':'0.80'};
$('#multi-apply').onclick=()=>{
  const group=vendors(),n=$('#adjust-value').valueAsNumber,delta=$('#adjust-mode').value==='delta';
  const changes=vendorChanges(state,models,group,n,delta,false);
  if(!preview(changes,'Bulk update'))return;
  checkpoint();
  if(delta)applyChanges(changes);
  else {for(const v of new Set(changes.map(c=>byId.get(c.id).vendor)))state=applyVendor(state,models,v,n,false,$('#auto-select').checked);render();persist()}
};
$('#use-template').onclick=()=>{
  const value=$('#template').value,group=vendors(),t=templates.find(t=>String(t.id)===value);
  const entries=t?JSON.parse(t.items_json):models.filter(m=>value==='catalog'||(value==='vendor'&&group.has(m.vendor))).map(m=>({id:m.id,factor:m.base}));
  const changes=entries.filter(c=>byId.has(c.id)&&(item(c.id).override===null&&!Object.hasOwn(state.vendors,byId.get(c.id).vendor)&&state.categories?.[JSON.stringify([byId.get(c.id).vendor,byId.get(c.id).category])]==null));
  if(!preview(changes,'Apply template'))return;
  checkpoint();state.templateId=t?.id??null;applyChanges(changes);
};
async function post(path,body){
  const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw Error(data.error);return data;
}
function action(button,fn){if(button)button.onclick=async()=>{button.disabled=true;try{await fn()}catch(e){notify(e.message)}finally{button.disabled=false}}}
$('#template').onchange=()=>{$('#template-description').textContent=templates.find(t=>String(t.id)===$('#template').value)?.description??''};
action($('#save-template'),async()=>{
  const name=prompt('Template name (reusing a name creates a new version)');if(!name)return;
  const description=prompt('Template audience or description (optional)');if(description===null)return;
  await post('/sales/templates',{name,description,items:picked()});location.reload();
});
for(const [id,path,title] of [['set-floor','floors','sales floors'],['set-default','defaults','sales defaults'],['set-public-price','public-prices','public pricing factors']]){
  action($('#'+id),async()=>{const items=picked();if(!preview(items,'Propose '+title))return;
    const effective=$('#policy-effective-at').value;
    await post('/sales/'+path,{items,effectiveAt:effective?new Date(effective).toISOString():undefined});location.reload();
  });
}
action($('#retire-template'),async()=>{const id=Number($('#template').value);if(!id)return notify('Choose a pricing template');if(confirm('Retire template?')){await post('/sales/retire',{id});location.reload()}});
document.querySelectorAll('[data-approve]').forEach(b=>action(b,async()=>{await post('/sales/quotes/'+b.dataset.approve+'/approve',{});location.reload()}));
document.querySelectorAll('[data-contract]').forEach(b=>action(b,async()=>{
  const summary=b.dataset.summary+(Number(b.dataset.modelCount)>5?'\\n… '+b.dataset.modelCount+' models total':'');
  if(!confirm('Create a contract record using '+b.dataset.label+'?\\n\\n'+summary))return;
  const data=await post('/sales/quotes/'+b.dataset.contract+'/contract',{});
  location.assign(data.url);
}));
document.querySelectorAll('[data-return]').forEach(b=>action(b,async()=>{const note=prompt('Reason for returning this quote');if(!note?.trim())return;await post('/sales/quotes/'+b.dataset.return+'/return',{note});location.reload()}));
for(const verb of ['approve','return']){
  document.querySelectorAll('[data-policy-'+verb+']').forEach(b=>action(b,async()=>{
    const note=verb==='return'?prompt('Reason for returning this policy'):'';
    if(verb==='return'&&!note?.trim())return;
    await post('/sales/policies/'+b.getAttribute('data-policy-'+verb)+'/'+verb,{note});location.reload();
  }));
}
document.querySelectorAll('[data-revise]').forEach(b=>action(b,async()=>{
  const r=await fetch('/sales/quotes/'+b.dataset.revise+'/revise'),q=await r.json();if(!r.ok)throw Error(q.error);
  const unavailable=q.items.filter(c=>!byId.has(c.id));
  if(unavailable.length && !confirm('These models are unavailable and will be omitted: '+unavailable.map(c=>c.id).join(', ')+'. Load the remaining prices?'))return;
  checkpoint();state={...empty(),customer:q.customer,days:q.days,note:q.note,parentId:b.dataset.revise,templateId:q.templateId};
  for(const c of q.items)state.models[c.id]={selected:true,override:c.factor};
  $('#discount-reason').value=q.discountReason??'';
  renderFields();render();persist();window.scrollTo(0,0);notify('Revision draft loaded');
}));
$('#form').onsubmit=async event=>{
  event.preventDefault();
  const submit=$('#create');
  if(submit.disabled)return;
  fields();
  const items=picked();
  if(!items.length){
    notifyQuote('Select at least one model',true);
    return;
  }
  submit.disabled=true;
  $('#result').hidden=true;
  notifyQuote('Saving quote…');
  try{
    const data=await post('/sales/quotes',{
      parentId:state.parentId,templateId:state.templateId,customer:state.customer,days:state.days,
      note:state.note,discountReason:$('#discount-reason').value,items
    });
    if(data.status==='pending'){
      notifyQuote('Submitted for product approval. The link will appear in recent quotes after approval.');
      persist();
      return;
    }
    $('#link').value=data.url;
    $('#open').href=data.url;
    $('#result').hidden=false;
    persist();
    notifyQuote('Quote saved. Refresh to see the latest quote history.');
  }catch(error){
    notifyQuote(error.message||'Could not save. Please try again.',true);
  }finally{
    submit.disabled=false;
  }
};
if(!$('#create').disabled){
  const save=document.createElement('button');
  save.type='button';
  save.textContent='Save to quote history';
  $('#create').before(save);
  action(save,async()=>{
    if(!$('#form').reportValidity())return;
    fields();
    const data=await post('/sales/quotes',{
      parentId:state.parentId,templateId:state.templateId,customer:state.customer,days:state.days,
      note:state.note,discountReason:$('#discount-reason').value,items:picked(),draft:true
    });
    state.parentId=data.id;
    persist();
    location.assign('/sales?status=draft');
  });
}
$('#copy').onclick=async()=>{try{await navigator.clipboard.writeText($('#link').value);notifyQuote('Link copied')}catch{$('#link').select();notifyQuote('Please copy the selected link')}};
document.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const r=await fetch('/sales/quotes/'+b.dataset.revoke,{method:'DELETE'});if(!r.ok)throw Error('Could not revoke quote');location.reload()}catch(e){notify(e.message);b.disabled=false}});
})();`;
