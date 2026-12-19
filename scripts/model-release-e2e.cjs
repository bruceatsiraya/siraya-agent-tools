const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { load } = require('./model-audit.cjs');

const directory = path.join(__dirname, '../packages/mcp-worker');
const worker = load(path.join(directory, 'src/index.ts')).default;
const { passwordRecord } = load(path.join(directory, 'src/auth.ts'));
const { buildRegistry } = load(path.join(__dirname, '../packages/sdk/src/index.ts'));
const model = 'gpt-4o-isolated-release-fixture';
const baseline = { id: 'gpt-4o-isolated-baseline', owned_by: 'openai' };
const discovered = { id: model, owned_by: 'openai' };

async function main() {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let params = [];
      return {
        bind(...args) { params = args; return this; },
        first() { return stmt.get(...params) ?? null; },
        all() { return { results: stmt.all(...params) }; },
        run() { return { meta: stmt.run(...params) }; }
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const result = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    }
  };
  const prices = Object.fromEntries([baseline.id, model].map(id => [id, {
    checkedAt: new Date().toISOString(),
    scenarios: [{ currency: 'USD', name: 'Standard', conditions: [],
      units: [{ billingUnit: 'Input tokens', salePrice: '5', unitScale: '1000000', unit: 'tokens' }] }]
  }]));
  let origin;
  const server = createServer(async (incoming, outgoing) => {
    try {
      if (incoming.url === '/fixture/models') {
        outgoing.setHeader('content-type', 'application/json');
        outgoing.end(JSON.stringify({ data: [baseline, discovered] }));
        return;
      }
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new Request(origin + incoming.url, {
        method: incoming.method, headers: incoming.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined
      });
      const result = await worker.fetch(request, {
        SIRAYA_METADATA: db, SIRAYA_API_KEY: 'isolated-fixture', SIRAYA_BASE_URL: origin + '/fixture',
        SIRAYA_REGISTRY: { get: async key => key === 'siraya:official-prices:v1' ? prices :
          buildRegistry([baseline, discovered], origin + '/fixture/models') }
      });
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      outgoing.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) {
      outgoing.writeHead(500).end(String(error));
    }
  });
  try {
    const password = randomBytes(24).toString('base64url');
    const record = await passwordRecord(password);
    const migrationDir = path.join(directory, 'migrations');
    for (const file of readdirSync(migrationDir).filter(name => name.endsWith('.sql')).sort()) {
      if (file === '0011_super_admin.sql') {
        for (const [username, role] of [['bruce', 'product'], ['reviewer', 'product'], ['engineering', 'technical'], ['sales', 'sales'], ['other-sales', 'sales']]) {
          sqlite.prepare(`INSERT INTO admin_users
            (username,password_hash,password_salt,password_iterations,pricing_role,staff_role,created_at,updated_at)
            VALUES (?,?,?,?,?,?,datetime('now'),datetime('now'))`)
            .run(username, record.hash, record.salt, record.iterations, role === 'technical' ? 'sales' : role, role);
        }
      }
      sqlite.exec(readFileSync(path.join(migrationDir, file), 'utf8'));
    }
    sqlite.prepare('INSERT INTO model_release_baseline VALUES (1,?)').run(JSON.stringify([baseline.id]));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;

    async function call(method, pathname, status, { cookie, data } = {}) {
      const headers = { origin };
      if (cookie) headers.cookie = cookie;
      if (data) headers['content-type'] = 'application/json';
      const response = await fetch(origin + pathname, { method, headers, body: data ? JSON.stringify(data) : undefined, redirect: 'manual' });
      const body = await response.text();
      assert.equal(response.status, status, `${method} ${pathname}: ${body.slice(0, 400)}`);
      return { body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    const login = async username => (await call('POST', '/admin/auth/login', 200, { data: { username, password } })).cookie;
    const bruce = await login('bruce');
    const reviewer = await login('reviewer');
    const tech = await login('engineering');
    const sales = await login('sales');
    const otherSales = await login('other-sales');
    const profile = await call('GET', '/admin/auth/me', 200, { cookie: bruce });
    assert.equal(JSON.parse(profile.body).user.pricing_role, 'superadmin');

    const indexed = async () => JSON.parse((await call('GET', '/api/models', 200)).body).data.map(item => item.id);
    const release = (cookie, status, expected, code) => call('POST', '/admin/model-release', code,
      { cookie, data: { model, status, expected, note: 'Isolated model release validation' } });
    assert.deepEqual(await indexed(), [baseline.id]);
    const catalog = await call('GET', '/model-list', 200);
    const ids = [...catalog.body.matchAll(/<tr data-factor="[^"]*" data-id="([^"]+)"/g)].map(match => match[1]).sort();
    assert.deepEqual(ids, [baseline.id, model].sort());
    for (const path of ['/sales', '/sales?mode=pricing']) {
      const pricing = await call('GET', path, 200, { cookie: bruce });
      const data = pricing.body.match(/<script id="pricing-data" type="application\/json">([\s\S]*?)<\/script>/);
      assert.deepEqual(JSON.parse(data[1]).map(row => row.id).sort(), ids);
    }
    await release(bruce, 'published', 'discovered', 409);
    await release(tech, 'verified', 'discovered', 200);
    await release(tech, 'published', 'verified', 403);
    await release(bruce, 'published', 'verified', 409);

    await call('POST', '/sales/public-prices', 202, { cookie: bruce, data: { items: [{ id: model, factor: 0.9 }] } });
    await call('POST', '/sales/policies/1/approve', 409, { cookie: bruce, data: {} });
    await call('POST', '/sales/policies/1/approve', 200, { cookie: reviewer, data: {} });
    await release(bruce, 'published', 'verified', 200);
    assert.ok((await indexed()).includes(model));
    assert.equal(sqlite.prepare("SELECT actor FROM model_release_events WHERE model_id=? AND status='published'").get(model).actor, 'bruce');
    const pricing = await call('GET', '/sales?mode=pricing', 200, { cookie: reviewer });
    assert.match(pricing.body, /href="\/sales\/defaults"/);
    assert.match(pricing.body, /href="\/sales\/floors"/);
    for (const [path, factor] of [['defaults',0.95],['floors',0.9]]) {
      const factorShown = (body, value) => assert.match(body, new RegExp(
        'value="' + String(value).replace('.', '\\.') + '"\\s+aria-label="New factor for ' + model + '"'));
      const inherited = path === 'defaults' ? 0.9 : 0.95;
      await call('GET', '/sales/' + path, 403, { cookie: sales });
      const before = await call('GET', '/sales/' + path, 200, { cookie: bruce });
      factorShown(before.body, inherited);
      assert.match(before.body, /data-expand>Expand all/);
      assert.match(before.body, /data-group-factor="2"/);
      assert.match(before.body, /<table><thead><tr><th>Model family \/ Category \/ Model<\/th>/);
      assert.match(before.body, /data-vendor-filter/);
      assert.match(before.body, /data-category-filter/);
      for (const script of before.body.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(script[1]));
      await call('POST', '/sales/' + path, 403, { cookie: sales, data: {items:[{id:model,factor}]} });
      await call('POST', '/sales/' + path, 201, { cookie: bruce, data: {items:[{id:model,factor}]} });
      factorShown((await call('GET', '/sales/' + path, 200, { cookie: bruce })).body, factor);
    }
    const publicCatalog = await call('GET', '/model-list', 200);
    await call('GET', '/sales/templates', 403, { cookie: sales });
    const management = await call('GET', '/sales/templates', 200, { cookie: reviewer });
    assert.match(management.body, /New template/);
    assert.doesNotMatch(management.body, /id="template-form"/);
    const newTemplate = await call('GET', '/sales/templates?new=1', 200, { cookie: reviewer });
    assert.match(newTemplate.body, /data-group-factor="1"/);
    assert.match(newTemplate.body, /data-collapse>Collapse all/);
    for (const script of management.body.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(script[1]));
    const template = {name:'Isolated Enterprise',description:'Enterprise accounts',items:[{id:model,factor:0.94}],expectedId:null};
    await call('POST', '/sales/templates', 403, { cookie: sales, data: template });
    await call('POST', '/sales/templates', 200, { cookie: reviewer, data: template });
    const firstTemplate = sqlite.prepare('SELECT id,name,version FROM sales_templates WHERE display_name=?').get(template.name);
    assert.match((await call('GET', '/sales', 200, { cookie: sales })).body, /Isolated Enterprise · v1/);
    const editor = await call('GET', '/sales/templates?edit=' + firstTemplate.id, 200, { cookie: reviewer });
    assert.match(editor.body, /value="0.94"/);
    const adjusted = await call('POST', '/sales/quotes', 201, { cookie: sales,
      data:{customer:'Template adjustment fixture',days:1,note:'',templateId:firstTemplate.id,items:[{id:model,factor:0.92}]} });
    const editTemplate = {...template,name:'Isolated Enterprise Plus',expectedId:firstTemplate.id,
      items:[{id:model,factor:0.93},{id:baseline.id,factor:0.85}]};
    await call('POST', '/sales/templates', 200, { cookie: reviewer, data: editTemplate });
    await call('POST', '/sales/templates', 409, { cookie: reviewer, data: editTemplate });
    const latestTemplate = sqlite.prepare('SELECT id,version FROM sales_templates WHERE name=? ORDER BY version DESC LIMIT 1').get(firstTemplate.name);
    assert.equal(latestTemplate.version, 2);
    const history = await call('GET', '/sales/templates?history=' + latestTemplate.id, 200, { cookie: reviewer });
    assert.match(history.body, /<td>v2<\/td><td>Isolated Enterprise Plus<\/td>/);
    assert.match(history.body, /<td>v1<\/td><td>Isolated Enterprise<\/td>/);
    assert.match(history.body, /<td>reviewer<\/td><td><time datetime="[^"]+">[^<]+ SGT<\/time><\/td>/);
    assert.match(history.body, /首次發佈/);
    assert.match(history.body, /改名並修改/);
    assert.match(history.body, /Added 1 · Removed 0\s+· Discount changed 1/);
    const comparison = await call('GET', '/sales/templates?history=' + latestTemplate.id + '&compare=' + latestTemplate.id, 200, {cookie:reviewer});
    assert.match(comparison.body, /<td>0\.94<\/td><td>0\.93<\/td><td>Discount changed<\/td>/);
    const legacy = sqlite.prepare("INSERT INTO sales_templates(name,display_name,version,items_json,author,retired) VALUES ('Legacy audit fixture','Legacy audit fixture',1,'[]','legacy-pm',1)").run().lastInsertRowid;
    const legacyHistory = await call('GET', '/sales/templates?history=' + legacy, 200, {cookie:reviewer});
    assert.match(legacyHistory.body, /<td>legacy-pm<\/td><td>未記錄<\/td>\s*<td>未記錄/);
    assert.match(legacyHistory.body, /<td>停用<\/td><td>未記錄<\/td><td>未記錄<\/td>/);
    const salesPage = await call('GET', '/sales', 200, { cookie: sales });
    assert.match(salesPage.body, /Isolated Enterprise Plus · v2<\/option>/);
    assert.doesNotMatch(salesPage.body, /Isolated Enterprise · v1<\/option>/);
    assert.match(salesPage.body, /<td>Isolated Enterprise · v1<\/td>/);
    assert.match((await call('GET', new URL(JSON.parse(adjusted.body).url).pathname, 200)).body, />0.92</);
    await call('POST', '/sales/retire', 200, { cookie: reviewer, data:{id:latestTemplate.id} });
    await call('POST', '/sales/retire', 409, { cookie: reviewer, data:{id:latestTemplate.id} });
    assert.doesNotMatch((await call('GET', '/sales', 200, { cookie: sales })).body, /Isolated Enterprise Plus · v2<\/option>/);
    assert.match((await call('GET', '/sales/templates', 200, { cookie: reviewer })).body, /Retired/);
    assert.match(history.body, /Preview restoration/);
    assert.doesNotMatch(history.body, /Publish restored version/);
    const previewPath = '/sales/templates?history=' + latestTemplate.id + '&preview=' + firstTemplate.id;
    await call('GET', previewPath, 403, {cookie:sales});
    const preview = await call('GET', previewPath, 200, {cookie:reviewer});
    assert.match(preview.body, /Current v2<\/strong> · Isolated Enterprise Plus/);
    assert.match(preview.body, /Selected v1<\/strong> · Isolated Enterprise/);
    assert.match(preview.body, /<td>0\.93<\/td><td>0\.94<\/td><td>Discount changed<\/td>/);
    assert.match(preview.body, /<td>0\.85<\/td><td>—<\/td><td>Removed<\/td>/);
    assert.match(preview.body, /Publish restored version/);
    assert.equal(sqlite.prepare('SELECT MAX(version) AS version FROM sales_templates WHERE name=?').get(firstTemplate.name).version,2);
    const restorePath = '/sales/templates/' + firstTemplate.id + '/restore';
    const restoreRequest = {expectedId:latestTemplate.id,expectedName:template.name};
    await call('POST', restorePath, 403, {cookie:sales,data:restoreRequest});
    const restored = JSON.parse((await call('POST', restorePath, 201, {cookie:reviewer,data:restoreRequest})).body);
    assert.equal(restored.version, 3);
    assert.equal(restored.display_name, template.name);
    const restoredRow = sqlite.prepare('SELECT name,description,items_json,retired FROM sales_templates WHERE id=?').get(restored.id);
    assert.equal(restoredRow.name, firstTemplate.name);
    assert.equal(restoredRow.description, template.description);
    assert.deepEqual(JSON.parse(restoredRow.items_json), template.items);
    assert.equal(restoredRow.retired, 0);
    await call('POST', restorePath, 409, {cookie:reviewer,data:restoreRequest});
    const restoredSales = await call('GET', '/sales', 200, {cookie:sales});
    const restoredHistory = await call('GET', '/sales/templates?history=' + restored.id, 200, {cookie:reviewer});
    assert.match(restoredHistory.body, new RegExp('恢復舊版<small><a href="#template-version-' + firstTemplate.id + '">從 v1 恢復'));
    assert.match(restoredHistory.body, /Retirement events/);
    assert.match(restoredHistory.body, /<td>停用<\/td><td>reviewer<\/td><td><time /);
    await call('POST', '/sales/templates', 200, {cookie:reviewer,data:{...template,name:editTemplate.name}});
    const reversePreview = await call('GET', '/sales/templates?history=' + restored.id + '&preview=' + latestTemplate.id, 200, {cookie:reviewer});
    assert.match(reversePreview.body, /<td>—<\/td><td>0\.85<\/td><td>Added<\/td>/);
    assert.match(reversePreview.body, /Will publish as v4<\/strong> · Isolated Enterprise<\/p>/);
    await call('POST', '/sales/templates/' + latestTemplate.id + '/restore', 409,
      {cookie:reviewer,data:{expectedId:restored.id,expectedName:editTemplate.name}});
    const conflictingRestore = await call('POST', '/sales/templates/' + latestTemplate.id + '/restore', 201,
      {cookie:reviewer,data:{expectedId:restored.id}});
    assert.equal(JSON.parse(conflictingRestore.body).display_name, template.name);
    const v4 = JSON.parse(conflictingRestore.body);
    await call('POST', '/sales/templates', 200, {cookie:reviewer,data:{...editTemplate,name:'Isolated Enterprise Final',expectedId:v4.id}});
    assert.equal(sqlite.prepare('SELECT operation FROM sales_templates WHERE name=? AND version=5').get(firstTemplate.name).operation,'renamed');
    assert.match(restoredSales.body, /Isolated Enterprise · v3<\/option>/);
    assert.match(restoredSales.body, /<td>Isolated Enterprise · v1<\/td>/);
    assert.match(publicCatalog.body, /data-factor="0.9" data-id="gpt-4o-isolated-release-fixture"/);
    console.log('PASS: Bruce published the verified model after independent approval of its public pricing.');

    const draft = { customer: 'Isolated test customer', days: 1, note: 'Fixture terms',
      discountReason: 'Internal usage forecast', items: [{ id: model, factor: 0.75 }] };
    const pending = await call('POST', '/sales/quotes', 202, { cookie: sales, data: draft });
    const { id } = JSON.parse(pending.body);
    sqlite.prepare("UPDATE sales_quotes SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(id);
    await call('GET', '/sales/quotes/' + id + '/revise', 404, { cookie: otherSales });
    await call('DELETE', '/sales/quotes/' + id, 404, { cookie: otherSales });
    assert.doesNotMatch((await call('GET', '/sales', 200, { cookie: otherSales })).body, /Isolated test customer/);
    assert.match((await call('GET', '/sales?status=pending', 200, { cookie: reviewer })).body, /Isolated test customer/);
    await call('GET', '/quote/' + id, 404);
    await call('POST', '/sales/quotes/' + id + '/approve', 403, { cookie: sales, data: {} });
    await call('POST', '/sales/quotes/' + id + '/approve', 200, { cookie: bruce, data: {} });
    const issued = sqlite.prepare('SELECT issued_at,expires_at FROM sales_quotes WHERE id=?').get(id);
    assert.equal(Date.parse(issued.expires_at) - Date.parse(issued.issued_at), 86400000);
    const formal = await call('GET', '/quote/' + id, 200);
    assert.match(formal.body, /Isolated test customer/);
    assert.match(formal.body, /gpt-4o-isolated-release-fixture/);
    assert.match(formal.body, />0.75</);
    assert.doesNotMatch(formal.body, /Internal usage forecast/);
    const contractPath = '/sales/quotes/' + id + '/contract';
    await call('POST', contractPath, 404, { cookie: otherSales, data: {} });
    await call('POST', contractPath, 200, { cookie: sales, data: {} });
    await call('POST', contractPath, 200, { cookie: sales, data: {} });
    const revision = { ...draft, parentId: id, items: [{ id: model, factor: 0.9 }] };
    await call('POST', '/sales/quotes', 400, { cookie: otherSales, data: revision });
    await call('POST', '/sales/quotes', 201, { cookie: bruce, data: revision });
    await call('POST', '/sales/quotes', 201, { cookie: sales, data: revision });
    const revisions = sqlite.prepare('SELECT version,owner FROM sales_quotes WHERE parent_id=? ORDER BY version').all(id);
    assert.deepEqual(revisions.map(row=>[row.version,row.owner]), [[2,'sales'],[3,'sales']]);
    const savedDraft = await call('POST', '/sales/quotes', 201, { cookie: sales, data: {...revision,draft:true} });
    await call('GET', '/quote/' + JSON.parse(savedDraft.body).id, 404);
    assert.match((await call('GET', '/sales?q=Isolated&status=draft', 200, { cookie: sales })).body, /Isolated test customer/);
    await call('DELETE', '/sales/quotes/' + id, 200, { cookie: sales });
    await call('GET', '/quote/' + id, 404);
    assert.match((await call('GET', contractPath, 200, { cookie: sales })).body, />0.75</);
    await release(bruce, 'retired', 'published', 200);
    assert.deepEqual(await indexed(), [baseline.id]);
    console.log('PASS: Sales requested a discount, Bruce approved it, and the anonymous customer link worked until revoked.');

    const users = await call('GET', '/admin/users', 200, { cookie: bruce });
    assert.match(users.body, /User accounts|Role permissions/);
    for (const script of users.body.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(script[1]));
    await call('GET', '/admin/users', 403, { cookie: sales });
    const username = 'isolated-staff';
    const temporary = randomBytes(20).toString('base64url');
    const changed = randomBytes(20).toString('base64url');
    const reset = randomBytes(20).toString('base64url');
    const finalPassword = randomBytes(20).toString('base64url');
    const staffLogin = async (password, code=200) => call('POST','/admin/auth/login',code,{data:{username,password}});
    await call('POST','/admin/accounts/create',201,{cookie:bruce,data:{username,password:temporary,role:'technical',email:'fixture@example.test'}});
    const listed = JSON.parse((await call('GET','/admin/accounts',200,{cookie:bruce})).body).accounts;
    const staff = listed.find(account=>account.username===username);
    const owner = listed.find(account=>account.username==='bruce');
    assert.equal(staff.email,'fixture@example.test');
    assert.equal(staff.last_login_at,null);
    assert.equal(listed.filter(account=>account.pricing_role==='superadmin').length,1);
    await call('POST','/admin/accounts/lifecycle',409,{cookie:bruce,data:{id:owner.id,action:'reset_password',password:reset}});
    const first = await staffLogin(temporary);
    assert.equal(JSON.parse(first.body).mustChangePassword,true);
    await call('GET','/admin/auth/me',401,{cookie:first.cookie});
    await call('GET','/admin/password',200,{cookie:first.cookie});
    await call('POST','/admin/auth/password',200,{cookie:first.cookie,data:{currentPassword:temporary,password:changed}});
    await staffLogin(temporary,401);
    const existing = (await staffLogin(changed)).cookie;
    await call('GET','/admin/auth/me',200,{cookie:existing});
    await call('POST','/admin/accounts/lifecycle',200,{cookie:bruce,data:{id:staff.id,action:'reset_password',password:reset}});
    await call('GET','/admin/auth/me',401,{cookie:existing});
    await staffLogin(changed,401);
    const resetSession = await staffLogin(reset);
    assert.equal(JSON.parse(resetSession.body).mustChangePassword,true);
    await call('POST','/admin/auth/password',200,{cookie:resetSession.cookie,data:{currentPassword:reset,password:finalPassword}});
    const logoutSession = (await staffLogin(finalPassword)).cookie;
    await call('POST','/admin/auth/logout',200,{cookie:logoutSession});
    const activeSession = (await staffLogin(finalPassword)).cookie;
    await call('PATCH','/admin/accounts',200,{cookie:bruce,data:{id:staff.id,role:'technical',expectedRole:'technical',active:0,expectedActive:1}});
    await call('GET','/admin/auth/me',401,{cookie:activeSession});
    await call('POST','/admin/accounts/lifecycle',200,{cookie:bruce,data:{id:staff.id,action:'archive'}});
    await staffLogin(finalPassword,401);
    await call('PATCH','/admin/accounts',409,{cookie:bruce,data:{id:staff.id,role:'technical',expectedRole:'technical',active:1,expectedActive:0}});
    const activity = JSON.parse((await call('GET','/admin/accounts/activity?username='+username,200,{cookie:bruce})).body);
    for (const action of ['success','failure','logout','sessions_revoked']) assert.ok(activity.events.some(row=>row.action===action),action);
    for (const action of ['account_created','password_changed','password_reset','account_updated','archived']) assert.ok(activity.audit.some(row=>row.action===action),action);
    console.log('PASS: Bruce managed the isolated account through creation, forced change, password reset, session revocation, disable and archive. Login and audit events were verified.');
  } finally {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    sqlite.close();
    console.log('Isolated server stopped and in-memory database discarded.');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
