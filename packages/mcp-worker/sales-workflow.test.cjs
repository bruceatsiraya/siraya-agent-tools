const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs');
const ts = require('typescript');

test('migrated database enforces quote approval, immutable revisions and template versions', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const migrate = name => sqlite.exec(fs.readFileSync(__dirname+'/migrations/'+name,'utf8'));
  migrate('0002_admin_accounts.sql');
  migrate('0004_sales_quotes.sql');
  sqlite.prepare("INSERT INTO sales_quotes VALUES (?,'Legacy','rep','2026','2999',0,'','[]')").run('a'.repeat(48));
  migrate('0005_sales_pricing.sql');
  migrate('0006_research_settings.sql');
  migrate('0007_research_settings_access.sql');
  migrate('0008_account_role_management.sql');
  migrate('0010_release_and_pricing.sql');
  sqlite.exec(`INSERT INTO admin_users (username,password_hash,password_salt,created_at,updated_at)
    VALUES ('bruce','fixture','fixture','2026','2026')`);
  migrate('0011_super_admin.sql');
  migrate('0012_staff_lifecycle.sql');
  migrate('0017_quote_workflow.sql');
  sqlite.prepare("INSERT INTO sales_templates(name,version,items_json,author) VALUES ('Legacy template',1,'[]','pm')").run();
  migrate('0018_template_display_names.sql');
  migrate('0019_template_history_audit.sql');
  assert.equal(sqlite.prepare("SELECT display_name FROM sales_templates WHERE name='Legacy template'").get().display_name,'Legacy template');
  const db = {
    prepare(sql) {
      const stmt=sqlite.prepare(sql); let args=[];
      return {
        bind(...values){args=values;return this},
        first(){return stmt.get(...args)},
        all(){return {results:stmt.all(...args)}},
        run(){return {meta:stmt.run(...args)}}
      };
    },
    batch(stmts){return stmts.map(s=>s.run())}
  };
  let role='sales', username='rep';
  const compile=file=>ts.transpileModule(fs.readFileSync(__dirname+'/src/'+file+'.ts','utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  }).outputText;
  const release={}, sales={}, auth={};
  new Function('require','exports',compile('auth'))(()=>({}),auth);
  const owner = { id: 1, username: 'bruce', method: 'session', pricing_role: 'superadmin' };
  const accountRequest = (method, body) => new Request('https://example.com/admin/accounts', {
    method, body: body ? JSON.stringify(body) : undefined
  });
  const env = { SIRAYA_METADATA:db };
  const ownerRow = sqlite.prepare("SELECT id,is_super_admin FROM admin_users WHERE username='bruce'").get();
  assert.equal(ownerRow.is_super_admin,1);
  assert.equal((await auth.createStaffAccount(accountRequest('POST',{username:'new-tech',password:'fixture-password',role:'technical'}),env,owner)).status,201);
  assert.equal((await auth.createStaffAccount(accountRequest('POST',{username:'new-owner',password:'fixture-password',role:'superadmin'}),env,owner)).status,400);
  assert.equal((await auth.manageAccountRoles(accountRequest('PATCH',{id:ownerRow.id,role:'sales',expectedRole:'sales',active:0,expectedActive:1}),env,owner)).status,409);
  assert.equal((await auth.manageAccountRoles(accountRequest('POST'),env,{...owner,pricing_role:'technical'})).status,403);
  const accounts=(await (await auth.manageAccountRoles(accountRequest('POST'),env,owner)).json()).accounts;
  assert.equal(accounts[0].pricing_role,'superadmin');
  assert.equal(accounts[1].pricing_role,'technical');
  assert.equal(Object.hasOwn(accounts[1],'password_hash'),false);
  new Function('require','exports',compile('release'))(()=>({
    canManageModels: identity => ['product','technical'].includes(identity.pricing_role),
    canManagePricing: identity => identity.pricing_role === 'product',
    canOperateModels: identity => identity.pricing_role === 'technical'
  }),release);
  new Function('require','exports',compile('sales'))(name=>name.includes('auth')?
    {authenticateAdmin:async()=>({method:'session',username,pricing_role:role})}:
    name.includes('release')?release:{headers:['No.','Vendor','Name','ID','Factor'],correctQuoteIdentity:c=>c},sales);
  const call=(path,body)=>sales.salesRoute(new Request('https://example.com'+path, body?
    {method:'POST',headers:{origin:'https://example.com'},body:JSON.stringify(body)}:{}),
    {SIRAYA_METADATA:db},async()=>[{cells:[1,'Vendor','Model','model',0.8]}]);
  const items=[{id:'model',factor:0.7}];
  const quote={customer:'C',days:30,note:'',items};
  assert.equal((await call('/quote/'+'a'.repeat(48))).status,200);
  assert.equal((await call('/sales/floors',{items})).status,403);
  assert.equal((await call('/sales/templates',{name:'Partner',items})).status,403);
  role='technical';
  assert.equal((await call('/sales/quotes',quote)).status,403);
  role='product'; username='pm';
  assert.equal((await call('/sales/floors',{items})).status,202);
  assert.equal((await call('/sales/policies/1/approve',{})).status,409);
  username='pm-reviewer';
  assert.equal((await call('/sales/policies/1/approve',{})).status,200);
  username='pm';
  assert.equal((await call('/sales/defaults',{items:[{id:'model',factor:0.85}]})).status,202);
  username='pm-reviewer';
  assert.equal((await call('/sales/policies/2/approve',{})).status,200);
  const settings = await release.priceSettings(db);
  assert.equal(settings.salesDefault.get('model'),0.85);
  assert.equal(settings.floor.get('model'),0.7);
  assert.equal(settings.publicPrice.has('model'),false);
  for(const factor of [0.70,0.69]){
    assert.equal((await call('/sales/templates',{name:'Partner',description:'Partner customers',items:[{id:'model',factor}]})).status,200);
  }
  assert.equal(sqlite.prepare('SELECT MAX(version) AS v FROM sales_templates').get().v,2);
  assert.deepEqual(sqlite.prepare("SELECT operation FROM sales_templates WHERE display_name='Partner' ORDER BY version").all().map(row=>row.operation),['created','edited']);
  role='sales'; username='rep';
  const issued=await call('/sales/quotes',{...quote,templateId:1});
  assert.equal(issued.status,201);
  const parentId=new URL((await issued.json()).url).pathname.split('/')[2];
  const revision={...quote,parentId,discountReason:'Internal volume commitment',items:[{id:'model',factor:0.65}]};
  assert.equal((await call('/sales/quotes',{...revision,discountReason:''})).status,400);
  const pending=await call('/sales/quotes',revision);
  assert.equal(pending.status,202);
  const {id}=await pending.json();
  const sibling = await call('/sales/quotes',revision);
  assert.equal(sibling.status,202);
  const siblingId = (await sibling.json()).id;
  assert.equal(sqlite.prepare('SELECT version FROM sales_quotes WHERE id=?').get(siblingId).version,3);
  assert.equal((await call('/quote/'+id)).status,404);
  assert.equal((await call('/sales/quotes/'+id+'/approve',{})).status,403);
  role='product'; username='pm';
  assert.equal((await call('/sales/quotes/'+id+'/approve',{})).status,200);
  const publicPage=await call('/quote/'+id);
  const publicHtml = await publicPage.text();
  assert.match(publicHtml,/0\.65/);
  assert.doesNotMatch(publicHtml,/Internal volume commitment/);
  assert.match(await (await call('/quote/'+parentId)).text(),/0\.7/);
  const snapshot=sqlite.prepare('SELECT * FROM sales_quotes WHERE id=?').get(id);
  assert.equal(snapshot.version,2);assert.equal(snapshot.approved_by,'pm');
  assert.equal((await call('/sales/quotes/'+id+'/approve',{})).status,409);
  role='sales'; username='rep';
  const next = await call('/sales/quotes',{...revision,parentId:id});
  const nextId = (await next.json()).id;
  role='product'; username='pm';
  assert.equal((await call('/sales/quotes/'+nextId+'/return',{note:'Confirm volume'})).status,200);
  assert.equal((await call('/quote/'+nextId)).status,404);
  await release.existingModels(db,['model']);
  const catalog = [{cells:[1,'Vendor','Model','model',0.8]}, {cells:[2,'Vendor','New','new',1],officialPrice:{}}];
  const visibleIds = async () => (await release.visibleRows(db,catalog)).map(row=>row.cells[3]);
  const change = (role,status,expected) => release.modelReleaseRoute(
    new Request('https://example.com/admin/model-release',{method:'POST',
      body:JSON.stringify({model:'new',status,expected,note:'Verified billing and model ID'})}),
    db,{pricing_role:role,username:role},catalog);
  assert.deepEqual(await visibleIds(),['model']);
  assert.equal((await change('product','published','discovered')).status,409);
  assert.equal((await change('technical','verified','discovered')).status,200);
  assert.equal((await change('product','published','verified')).status,409);
  sqlite.prepare(`INSERT INTO price_policies(items_json,effective_at,created_by,created_at,status)
      VALUES (?,'2020','pm','2020','approved')`).run(JSON.stringify([{id:'new',factor:0.9,kind:'public'}]));
  assert.equal((await change('technical','published','verified')).status,403);
  assert.equal((await change('product','published','verified')).status,200);
  assert.deepEqual(await visibleIds(),['model','new']);
  assert.equal((await change('technical','paused','published')).status,200);
  assert.deepEqual(await visibleIds(),['model']);
  role='superadmin'; username='bruce';
  assert.equal((await call('/sales/quotes',{...quote,items:[{id:'model',factor:1}]})).status,201);
  const ownerQuote = await call('/sales/quotes',{...revision,parentId:null});
  const ownerQuoteId = (await ownerQuote.json()).id;
  assert.equal(ownerQuote.status,202);
  assert.equal((await call('/sales/quotes/'+ownerQuoteId+'/approve',{})).status,403);
  sqlite.close();
});
