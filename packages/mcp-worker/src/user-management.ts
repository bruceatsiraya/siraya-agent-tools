export const userManagementStyles = `
  .users-portal .actions,.staff-toolbar,.staff-tabs,.staff-row-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:end}
  .users-portal .actions{margin:18px 0 28px}.staff-tabs{border-bottom:1px solid var(--line);padding-bottom:12px}
  .staff-tabs [aria-selected=true]{background:var(--teal);border-color:var(--teal);color:var(--on-accent)}
  .staff-toolbar{margin:16px 0}.staff-toolbar form{display:contents}.staff-toolbar .primary{margin-left:auto}
  .users-portal select{min-height:42px;padding:5px 9px;border:1px solid var(--field-line);background:var(--surface);color:var(--ink)}
  .staff-table{overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--ink);margin-bottom:18px}
  .staff-table table{width:100%;border-collapse:collapse;text-align:left;font-size:.9rem}
  .staff-table th,.staff-table td{padding:12px 14px;border-bottom:1px solid var(--line);vertical-align:top}
  .staff-table th{white-space:nowrap}.staff-table td small{display:block;color:var(--muted)}
  .staff-table tbody tr:last-child td{border-bottom:0}
  .staff-row-actions button{min-height:30px;padding:4px 8px;font-size:.82rem}
  .users-portal dialog{width:min(440px,calc(100% - 28px));border:1px solid var(--line);border-radius:12px;padding:22px;background:var(--panel);color:var(--ink)}
  .users-portal dialog::backdrop{background:var(--shadow-color)}.users-portal [hidden]{display:none!important}
  #staff-feedback:empty{margin:0}#staff-feedback[data-error=true]{color:var(--coral)}
`;

export const userManagement = `
  <nav class="staff-tabs" aria-label="User management">
    <button type="button" data-panel="accounts" aria-selected="true">User accounts</button>
    <button type="button" data-panel="activity" aria-selected="false">Login activity</button>
    <button type="button" data-panel="permissions" aria-selected="false">Role permissions</button>
  </nav>
  <p id="staff-feedback" role="status"></p>
  <section id="staff-accounts">
    <div class="staff-toolbar">
      <label>Search<input id="staff-search" type="search" placeholder="Username or work email"></label>
      <label>Role<select id="staff-role-filter"><option value="">All roles</option><option value="sales">Sales</option><option value="product">PM</option><option value="technical">Technical</option><option value="superadmin">Super administrator</option></select></label>
      <label>Status<select id="staff-status-filter"><option value="">Current accounts</option><option value="active">Enabled</option><option value="disabled">Disabled</option><option value="archived">Archived</option></select></label>
      <label>Sort<select id="staff-sort"><option value="username">Username</option><option value="created_at">Newest created</option><option value="last_login_at">Latest login</option></select></label>
      <button type="button" class="primary" id="staff-new">Create user</button>
    </div>
    <div class="staff-table"><table><thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Created (UTC)</th><th>Last login (UTC)</th><th>Actions</th></tr></thead><tbody id="staff-rows"></tbody></table></div>
  </section>
  <section id="staff-activity" hidden>
    <form id="activity-filters" class="staff-toolbar">
      <label>Account<input type="search" name="username"></label>
      <label>Event<select name="action"><option value="">All events</option><option value="success">Success</option><option value="failure">Failure</option><option value="logout">Logout</option><option value="sessions_revoked">Sessions revoked</option></select></label>
      <label>From (UTC)<input type="date" name="from"></label><label>To (UTC)<input type="date" name="to"></label>
      <button type="submit">Filter</button>
    </form>
    <div class="staff-table"><table><thead><tr><th>Time (UTC)</th><th>Account</th><th>Event</th><th>Source IP</th><th>Client</th></tr></thead><tbody id="login-rows"></tbody></table></div>
    <button type="button" id="activity-more" hidden>Older events</button>
    <h2>Recent account changes</h2>
    <div class="staff-table"><table><thead><tr><th>Time (UTC)</th><th>Account</th><th>Changed by</th><th>Action</th><th>Change</th></tr></thead><tbody id="audit-rows"></tbody></table></div>
  </section>
  <section id="staff-permissions" hidden>
    <div class="staff-table"><table><thead><tr><th>Permission</th><th>Sales</th><th>PM</th><th>Technical</th><th>Super administrator</th></tr></thead>
    <tbody>
      <tr><th>Manage quotes and request discounts</th><td>Own quotes</td><td>—</td><td>—</td><td>All quotes</td></tr>
      <tr><th>Maintain catalog and publish verified models</th><td>—</td><td>Allowed</td><td>—</td><td>Allowed</td></tr>
      <tr><th>Sync, verify and pause models</th><td>—</td><td>—</td><td>Allowed</td><td>Allowed</td></tr>
      <tr><th>Propose prices and review prices or discounts</th><td>—</td><td>Allowed</td><td>—</td><td>Allowed</td></tr>
      <tr><th>Manage accounts and view account activity</th><td>By delegation</td><td>By delegation</td><td>By delegation</td><td>Allowed</td></tr>
    </tbody></table></div><p>Pricing and discount approvals require a different account from the submitter.</p>
  </section>
  <dialog id="staff-dialog"><h2 id="staff-dialog-title"></h2><p id="staff-dialog-note"></p>
    <form id="staff-form">
      <label data-field="username">Username<input name="username" minlength="3" maxlength="64" required></label>
      <label data-field="email">Work email (optional)<input name="email" type="email" maxlength="254"></label>
      <label data-field="role">Role<select name="role"><option value="sales">Sales</option><option value="product">PM</option><option value="technical">Technical</option></select></label>
      <label data-field="password">Temporary password<input name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password" required></label>
      <p id="staff-dialog-feedback" role="status"></p>
      <button type="submit" id="staff-confirm">Save</button><button type="button" id="staff-cancel">Cancel</button>
    </form>
  </dialog>
  <script>
  (() => {
    const get = id => document.getElementById(id);
    const roles = {sales:'Sales',product:'PM',technical:'Technical',superadmin:'Super administrator'};
    const actorStatus = value => value ? 'Enabled' : 'Disabled';
    const dialog = get('staff-dialog'), form = get('staff-form');
    let accounts = [], cursor = null, target, operation;
    const time = value => value ? new Date(value.includes(' ') ? value.replace(' ','T')+'Z' : value)
      .toLocaleString('en-GB',{timeZone:'UTC'}) : '—';
    const feedback = (message, error=false) => {
      get('staff-feedback').textContent=message;
      get('staff-feedback').dataset.error=String(error);
    };
    async function api(path, options) {
      const response=await fetch('/admin/accounts'+path,options);
      const data=await response.json();
      if(!response.ok) throw Error(data.error || 'Could not complete the request.');
      return data;
    }
    const submit = (path,method,data) => api(path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(data)});
    const cell = (row,value) => {const td=row.insertCell();td.textContent=value ?? '—';return td};
    function entries(body, listing, columns, render) {
      if(!listing.length){const blank=cell(body.insertRow(),'No matching records.');blank.colSpan=columns;return}
      for(const item of listing) render(body.insertRow(),item);
    }
    function button(parent,text,handler) {
      const element=document.createElement('button');
      element.type='button';element.textContent=text;element.onclick=handler;parent.append(element);
    }
    function renderAccounts(){
      const query=get('staff-search').value.trim().toLowerCase(),role=get('staff-role-filter').value;
      const filter=get('staff-status-filter').value,sort=get('staff-sort').value;
      const results=accounts.filter(account=>{
        const status=account.archived_at?'archived':account.active?'active':'disabled';
        return (filter ? filter===status : status!=='archived') && (!role||role===account.pricing_role) &&
          (!query || [account.username,account.email].some(value=>value?.toLowerCase().includes(query)));
      }).sort((a,b)=> sort==='username'?a.username.localeCompare(b.username):String(b[sort]??'').localeCompare(String(a[sort]??'')));
      const body=get('staff-rows');body.replaceChildren();
      entries(body,results,6,(row,account)=>{
        const id=cell(row,account.username);
        if(account.email){const email=document.createElement('small');email.textContent=account.email;id.append(email)}
        cell(row,roles[account.pricing_role]);cell(row,account.archived_at?'Archived':
          actorStatus(account.active)+(account.active&&account.must_change_password?' · Password change required':'')+
          (account.active&&account.locked_until&&new Date(account.locked_until)>new Date()?' · Temporarily locked':''));
        cell(row,time(account.created_at));cell(row,account.last_login_at?time(account.last_login_at):'Never signed in');
        const actions=document.createElement('div');actions.className='staff-row-actions';cell(row,'').append(actions);
        button(actions,'Activity',()=>{get('activity-filters').elements.username.value=account.username;select('activity')});
        if(account.pricing_role==='superadmin'){actions.append('Protected');return}
        if(account.archived_at)return;
        button(actions,'Edit role',()=>open('role',account));
        button(actions,'Reset password',()=>open('reset_password',account));
        button(actions,'Sign out devices',()=>open('revoke_sessions',account));
        button(actions,account.active?'Disable':'Enable',()=>open('toggle',account));
        if(!account.active)button(actions,'Archive',()=>open('archive',account));
      });
    }
    async function refreshAccounts(){
      accounts=(await api('')).accounts;renderAccounts();
    }
    function open(action,account){
      operation=action;target=account;form.reset();get('staff-dialog-feedback').textContent='';
      const definitions={
        create:['Create user','The user must change the temporary password at first sign-in.',['username','email','role','password']],
        role:['Change role','The new permissions apply to the next request.',['role']],
        reset_password:['Reset password','This revokes all sessions and requires a password change at next sign-in.',['password']],
        revoke_sessions:['Sign out all devices','This ends all current sessions.',[]],
        toggle:[account?.active?'Disable user':'Enable user',account?.active?'This ends all current sessions.':'The user can sign in again.',[]],
        archive:['Archive user','This hides the disabled account from the current list and preserves its history.',[]]
      };
      const [title,note,fields]=definitions[action];
      for(const field of form.querySelectorAll('[data-field]')){
        field.hidden=!fields.includes(field.dataset.field);field.firstElementChild.disabled=field.hidden;
      }
      if(account&&action==='role')form.elements.role.value=account.pricing_role;
      get('staff-dialog-title').textContent=account?title+' · '+account.username:title;
      get('staff-dialog-note').textContent=note;get('staff-confirm').textContent=title;dialog.showModal();
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault();const button=event.submitter;button.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(form));
        if(operation==='create')await submit('/create','POST',data);
        else if(operation==='role'||operation==='toggle')await submit('','PATCH',{
          id:target.id,expectedRole:target.pricing_role,expectedActive:target.active,
          role:operation==='role'?data.role:target.pricing_role,active:operation==='toggle'?1-target.active:target.active
        });
        else await submit('/lifecycle','POST',{id:target.id,action:operation,...data});
        form.reset();dialog.close();await refreshAccounts();feedback('Account updated.');
      }catch(error){get('staff-dialog-feedback').textContent=error.message;feedback(error.message,true)}
      finally{button.disabled=false}
    });
    function clientSummary(value){
      if(!value)return '—';
      const browser=value.includes('Edg/')?'Edge':value.includes('Firefox/')?'Firefox':value.includes('Chrome/')?'Chrome':value.includes('Safari/')?'Safari':'Other client';
      const system=/Windows/.test(value)?'Windows':/Android/.test(value)?'Android':/iPhone|iPad/.test(value)?'iOS':/Macintosh/.test(value)?'macOS':/Linux/.test(value)?'Linux':'';
      return system?browser+' · '+system:browser;
    }
    async function activity(older=false){
      const params=new URLSearchParams(new FormData(get('activity-filters')));
      if(older&&cursor)params.set('before',cursor);
      const data=await api('/activity?'+params), log=get('login-rows'), audit=get('audit-rows');
      if(!older){log.replaceChildren();audit.replaceChildren()}
      entries(log,data.events,5,(row,item)=>[time(item.created_at),item.username,item.action.replaceAll('_',' '),item.ip,clientSummary(item.client)].forEach(value=>cell(row,value)));
      if(!older)entries(audit,data.audit,5,(row,item)=>{
        const change=item.action==='account_updated'?[roles[item.previous_role]+' → '+roles[item.new_role],
          actorStatus(item.previous_active)+' → '+actorStatus(item.new_active)].join(' · '):'—';
        [time(item.created_at),item.username,item.actor,item.action.replaceAll('_',' '),change].forEach(value=>cell(row,value));
      });
      cursor=data.next;get('activity-more').hidden=!cursor;
    }
    function safe(promise){promise.catch(error=>feedback(error.message,true))}
    function select(panel){
      feedback('');
      for(const item of document.querySelectorAll('[data-panel]')){
        item.setAttribute('aria-selected',String(item.dataset.panel===panel));
        get('staff-'+item.dataset.panel).hidden=item.dataset.panel!==panel;
      }
      if(panel==='activity')safe(activity());
    }
    document.querySelectorAll('[data-panel]').forEach(item=>item.onclick=()=>select(item.dataset.panel));
    for(const id of ['staff-search','staff-role-filter','staff-status-filter','staff-sort'])get(id).oninput=renderAccounts;
    get('staff-new').onclick=()=>open('create');
    get('staff-cancel').onclick=()=>{form.reset();dialog.close()};
    dialog.addEventListener('close',()=>form.reset());
    get('activity-filters').onsubmit=event=>{event.preventDefault();safe(activity())};
    get('activity-more').onclick=()=>safe(activity(true));
    safe(refreshAccounts());
  })();
  </script>
`;
