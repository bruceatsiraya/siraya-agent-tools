type Model = {id:string;vendor:string;category:string;name:string;factor:number;source?:string;selected?:boolean};
const html = (value:unknown) => String(value ?? '').replace(/[&<>"']/g,
  c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export function pricingGroups(models:Model[], selectable=false) {
  const options = (values:string[])=>[...new Set(values)].sort().map(value=>`<option>${html(value)}</option>`).join('');
  const vendors = new Map<string,Map<string,Model[]>>();
  for (const model of models) {
    const categories = vendors.get(model.vendor) ?? new Map<string,Model[]>();
    if (!vendors.has(model.vendor)) vendors.set(model.vendor,categories);
    const members = categories.get(model.category) ?? [];
    if (!categories.has(model.category)) categories.set(model.category,members);
    members.push(model);
  }
  const group = (name:string,key:string,level:number,parent='') =>
    `<tr class="pricing-group level-${level}" data-group="${key}" data-parent="${parent}"${parent?' hidden':''}>
      ${selectable?'<td></td>':''}<td><button type="button" data-toggle aria-expanded="false"><span aria-hidden="true">▸</span> ${html(name)} <span data-count></span></button></td>
      <td><input class="group-factor" type="number" min="0" max="1" step="any" placeholder="Factor" aria-label="Factor for ${html(name)}"></td>
      <td data-group-info></td><td><button type="button" data-group-factor="${level}" aria-label="Apply factor to ${html(name)}">Apply</button></td></tr>`;
  const rows = [...vendors].sort(([a],[b])=>a.localeCompare(b)).map(([vendor,categories],i)=>{
    const family = 'v'+i;
    return group(vendor,family,1)+[...categories].sort(([a],[b])=>a.localeCompare(b)).map(([category,members],j)=>{
      const key = family+'c'+j;
      return group(category,key,2,family)+members.sort((a,b)=>a.name.localeCompare(b.name)).map(m=>
        `<tr class="pricing-model" hidden data-model="${html(m.id)}" data-vendor="${html(vendor)}"
          data-category="${html(category)}" data-family="${family}" data-category-key="${key}">
          ${selectable?`<td><input type="checkbox" aria-label="Include ${html(m.id)}" ${m.selected?'checked':''}></td>`:''}
          <td class="model-name">${html(m.name)}<small>${html(m.id)}</small></td>
          <td><input class="factor" type="number" min="0" max="1" step="any" value="${m.factor}"
            aria-label="${selectable?'Factor':'New factor'} for ${html(m.id)}" data-model="${html(m.id)}"></td>
          <td>${selectable?'':`Effective ${m.factor} · ${html(m.source)} `}<small data-source></small></td>
          <td><button type="button" data-reset hidden aria-label="Reset factor for ${html(m.id)}">Reset</button></td></tr>`).join('');
    }).join('');
  }).join('');
  return `<div class="pricing-groups">
    <div class="tools"><input type="search" data-group-search aria-label="Search models" placeholder="Search models or model families">
    <select data-vendor-filter aria-label="Filter model family"><option value="">All model families</option>${options(models.map(m=>m.vendor))}</select>
    <select data-category-filter aria-label="Filter category"><option value="">All categories</option>${options(models.map(m=>m.category))}</select>
    ${selectable?'<label class="pricing-inline"><input type="checkbox" data-selected-only>Selected only</label>':''}
    <small class="pricing-count" data-model-count></small></div>
    <div class="tools"><button type="button" data-expand>Expand all</button><button type="button" data-collapse>Collapse all</button></div>
    <p data-group-status role="status"></p>
    <div class="scroll pricing-table"><table><thead><tr>${selectable?'<th>Select</th>':''}<th>Model family / Category / Model</th>
    <th>Discount factor</th><th>Price source</th><th>Actions</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="${selectable?5:4}">No models available</td></tr>`}</tbody></table></div></div>
    <script>
    (()=>{
      const root=document.currentScript.previousElementSibling;
      const $=selector=>root.querySelector(selector);
      const groups=new Map(Array.from(root.querySelectorAll('tr[data-group]'),row=>[row.dataset.group,{row,open:false,models:[]}]));
      const models=Array.from(root.querySelectorAll('tr[data-model]'),row=>{
        const family=groups.get(row.dataset.family);
        const category=groups.get(row.dataset.categoryKey);
        const model={row,family,category,factor:row.querySelector('.factor'),selected:row.querySelector('input[type=checkbox]'),level:0};
        family.models.push(model);
        category.models.push(model);
        return model;
      });
      const search=$('[data-group-search]'), vendor=$('[data-vendor-filter]'), category=$('[data-category-filter]');
      const selectedOnly=$('[data-selected-only]'), status=$('[data-group-status]');
      function matches(model){
        const {row}=model;
        const term=search.value.trim().toLowerCase();
        return (!vendor.value||vendor.value===row.dataset.vendor)&&(!category.value||category.value===row.dataset.category)
          &&(!selectedOnly?.checked||model.selected.checked)
          &&[row.querySelector('.model-name').textContent,row.dataset.vendor,row.dataset.category].some(value=>value.toLowerCase().includes(term));
      }
      function render(expand=false){
        const visible=new Set(models.filter(matches));
        $('[data-model-count]').textContent='Showing '+visible.size+' / '+models.length;
        for(const group of groups.values()){
          const {row}=group;
          const list=group.models.filter(model=>visible.has(model));
          const level=Number(row.querySelector('[data-group-factor]').dataset.groupFactor);
          const eligible=list.filter(model=>model.level<=level).length;
          if(expand&&list.length) group.open=true;
          row.hidden=!list.length||!!(row.dataset.parent&&!groups.get(row.dataset.parent).open);
          const toggle=row.querySelector('[data-toggle]');
          toggle.setAttribute('aria-expanded',String(group.open));
          toggle.firstElementChild.textContent=group.open?'▾':'▸';
          toggle.querySelector('[data-count]').textContent='('+list.length+')';
          row.querySelector('[data-group-info]').textContent='Applies to '+eligible+' of '+list.length+' models';
        }
        for(const model of models){
          model.row.hidden=!visible.has(model)||!model.family.open||!model.category.open;
          model.row.querySelector('[data-source]').textContent=['','Model family factor','Category factor','Model override'][model.level];
          model.row.querySelector('[data-reset]').hidden=!model.level;
        }
      }
      $('[data-expand]').onclick=()=>{for(const group of groups.values())group.open=true;render()};
      $('[data-collapse]').onclick=()=>{for(const group of groups.values())group.open=false;render()};
      search.oninput=vendor.onchange=category.onchange=()=>render(!!(search.value||vendor.value||category.value));
      if(selectedOnly)selectedOnly.onchange=()=>render(selectedOnly.checked);
      for(const model of models){
        model.factor.oninput=()=>{model.level=3;render()};
        if(model.selected)model.selected.onchange=()=>render();
        model.row.querySelector('[data-reset]').onclick=()=>{
          model.level=0;
          model.factor.value=model.factor.defaultValue;
          render();
        };
      }
      for(const group of groups.values()){
        const {row}=group;
        row.querySelector('[data-toggle]').onclick=()=>{group.open=!group.open;render()};
        const apply=row.querySelector('[data-group-factor]');
        apply.onclick=()=>{
          const input=row.querySelector('.group-factor');
          if(!Number.isFinite(input.valueAsNumber)||!input.validity.valid){
            status.textContent='Enter a factor between 0 and 1.';
            input.focus();
            return;
          }
          const targets=group.models.filter(model=>matches(model)&&model.level<=Number(apply.dataset.groupFactor));
          for(const model of targets){
            model.factor.value=input.value;
            model.level=Number(apply.dataset.groupFactor);
            if(model.selected)model.selected.checked=true;
          }
          status.textContent=targets.length+' model factors updated in this edit.';
          render();
        };
      }
      root.addEventListener('pricing-reveal',event=>{
        const model=models.find(entry=>entry.factor===event.target);
        if(!model)return;
        search.value=vendor.value=category.value='';
        if(selectedOnly)selectedOnly.checked=false;
        model.family.open=model.category.open=true;
        render();
        model.factor.focus();
      });
      render();
    })();
    </script>`;
}
