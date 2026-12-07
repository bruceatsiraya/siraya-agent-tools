type PricingModel = { id:string; vendor:string; category:string; name:string; factor:number; source?:string; selected?:boolean };
const escape = (value:unknown) => String(value ?? '').replace(/[&<>"']/g,
  c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export function pricingGroups(models:PricingModel[], selectable = false) {
  const vendors = new Map<string,Map<string,PricingModel[]>>();
  for (const model of models) {
    const categories = vendors.get(model.vendor) ?? new Map<string,PricingModel[]>();
    vendors.set(model.vendor,categories);
    const members = categories.get(model.category) ?? [];
    categories.set(model.category,members);
    members.push(model);
  }
  const header = (name:string,count:number,level:number) => `<summary>${escape(name)} <small>${count} models</small></summary>
    <div class="tools group-controls"><label><span>Factor for ${escape(name)}</span>
    <input type="number" min="0" max="1" step="any" class="group-factor"></label>
    <button type="button" data-group-factor="${level}">Apply to group</button></div>`;
  const groups = [...vendors].sort(([a],[b])=>a.localeCompare(b)).map(([vendor,categories])=>
    `<details class="price-group">${header(vendor,[...categories.values()].reduce((n,list)=>n+list.length,0),1)}
      ${[...categories].sort(([a],[b])=>a.localeCompare(b)).map(([category,members])=>
        `<details class="price-group price-subgroup">${header(category,members.length,2)}
          <div class="scroll"><table><thead><tr>${selectable?'<th>Include</th>':''}<th>Model</th>
          ${selectable?'':'<th>Effective factor</th>'}<th>${selectable?'Discount factor':'New factor'}</th></tr></thead>
          <tbody>${members.sort((a,b)=>a.name.localeCompare(b.name)).map(model=>
            `<tr data-model="${escape(model.id)}"><td${selectable?'':' class="model-name"'}>${selectable?
              `<input type="checkbox" aria-label="Include ${escape(model.id)}" ${model.selected?'checked':''}></td><td class="model-name">`:''}
              ${escape(model.name)}<small>${escape(model.id)}</small></td>
              ${selectable?'':`<td>${model.factor}<small>${escape(model.source)}</small></td>`}
              <td><input class="factor" type="number" min="0" max="1" step="any" value="${model.factor}"
                aria-label="${selectable?'Factor':'New factor'} for ${escape(model.id)}" data-model="${escape(model.id)}"></td></tr>`).join('')}</tbody>
          </table></div></details>`).join('')}
    </details>`).join('');
  return `<div class="pricing-groups"><div class="tools">
    <input type="search" data-group-search aria-label="Search models" placeholder="Search model, ID, vendor, or category">
    <button type="button" data-expand>Expand all</button><button type="button" data-collapse>Collapse all</button>
    </div><p>Vendor and category factors fill model values. In this edit, category changes take priority over vendor changes, and individual changes take priority over both.</p>
    <p data-group-status role="status"></p>${groups || '<p>No models available.</p>'}</div>
    <script>
    (()=>{
      const root = document.currentScript.previousElementSibling;
      const groups = Array.from(root.querySelectorAll('details'));
      const search = root.querySelector('[data-group-search]');
      const status = root.querySelector('[data-group-status]');
      const rows = Array.from(root.querySelectorAll('tr[data-model]'));
      let openBeforeSearch;
      root.querySelector('[data-expand]').onclick = () => {for(const group of groups) if(!group.hidden) group.open=true;};
      root.querySelector('[data-collapse]').onclick = () => {for(const group of groups) group.open=false;};
      search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        if(query && !openBeforeSearch) openBeforeSearch = groups.map(group=>group.open);
        for(const row of rows){
          const category = row.closest('details');
          const vendor = category.parentElement;
          row.hidden = !!query && ![row.querySelector('.model-name').textContent,category.firstElementChild.textContent,
            vendor.firstElementChild.textContent].some(value=>value.toLowerCase().includes(query));
        }
        for(const [index,group] of groups.entries()){
          group.hidden = !!query && !group.querySelector('tr[data-model]:not([hidden])');
          if(query) group.open = !group.hidden;
          else if(openBeforeSearch) group.open = openBeforeSearch[index];
        }
        if(!query) openBeforeSearch = undefined;
      };
      for(const row of rows) row.querySelector('.factor').oninput = event => {event.target.dataset.priority='3';};
      for(const button of root.querySelectorAll('[data-group-factor]')){
        button.onclick = () => {
          const input = button.parentElement.querySelector('.group-factor');
          if(!Number.isFinite(input.valueAsNumber) || !input.validity.valid){
            status.textContent='Enter a factor between 0 and 1.';
            input.focus();
            return;
          }
          const group = button.closest('details');
          const level = Number(button.dataset.groupFactor);
          const targets = [...group.querySelectorAll('tr[data-model]:not([hidden])')]
            .filter(row=>Number(row.querySelector('.factor').dataset.priority || 0)<=level);
          for(const row of targets){
            const factor = row.querySelector('.factor');
            factor.value = input.value;
            factor.dataset.priority = String(level);
            const selected=row.querySelector('input[type=checkbox]');
            if(selected) selected.checked=true;
          }
          group.open = true;
          status.textContent = targets.length+' model factors updated in this edit.';
        };
      }
    })();
    </script>`;
}
