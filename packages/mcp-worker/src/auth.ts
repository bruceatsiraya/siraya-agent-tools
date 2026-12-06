import { siteSidebar, siteStyles } from "./site-shell.js";
export interface AuthEnv {
  ADMIN_TOKEN?: string;
  SIRAYA_METADATA: D1Database;
}

export type StaffRole = "sales" | "product" | "technical";
const staffRoles: readonly unknown[] = ["sales", "product", "technical"];

export interface AdminIdentity {
  id: number;
  username: string;
  method: "session" | "token";
  pricing_role: StaffRole | "superadmin";
  can_manage_research_settings?: number;
  can_manage_accounts?: number;
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  active: number;
  failed_attempts: number;
  locked_until: string | null;
}

const COOKIE_NAME = "siraya_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;

export async function authenticateAdmin(request: Request, env: AuthEnv): Promise<AdminIdentity | null> {
  const bearer = bearerToken(request);
  if (bearer && env.ADMIN_TOKEN && timingSafeEqual(bearer, env.ADMIN_TOKEN)) {
    return { id: 0, username: "token-admin", method: "token", pricing_role: "product" };
  }
  const token = cookieValue(request, COOKIE_NAME);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.SIRAYA_METADATA.prepare(`SELECT u.id, u.username,
    CASE WHEN u.is_super_admin=1 THEN 'superadmin' ELSE COALESCE(u.staff_role, u.pricing_role) END AS pricing_role,
    u.can_manage_research_settings, u.can_manage_accounts
    FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`)
    .bind(tokenHash, new Date().toISOString()).first<Omit<AdminIdentity, "method">>();
  if (!row) return null;
  await env.SIRAYA_METADATA.prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?")
    .bind(new Date().toISOString(), tokenHash).run();
  return { ...row, method: "session" };
}

export function canManageModels(identity: AdminIdentity | null): boolean {
  return canManagePricing(identity) || canOperateModels(identity);
}

export function canOperateModels(identity: AdminIdentity | null): boolean {
  return identity?.pricing_role === "technical" || identity?.pricing_role === "superadmin" || identity?.method === "token";
}

export function canManagePricing(identity: AdminIdentity | null): boolean {
  return identity?.pricing_role === "product" || identity?.pricing_role === "superadmin";
}

export function canManageAccounts(identity: AdminIdentity | null): boolean {
  return identity?.pricing_role === "superadmin" || identity?.method === "token" || identity?.can_manage_accounts === 1;
}

export function canManageResearchSettings(identity: AdminIdentity | null): boolean {
  return canManageModels(identity) || identity?.can_manage_research_settings === 1;
}

export async function login(request: Request, env: AuthEnv): Promise<Response> {
  try {
  const input = await request.json().catch(() => ({})) as Record<string, unknown>;
  const username = String(input.username ?? "").trim();
  const password = String(input.password ?? "");
  if (!username || !password) return authJson({ error: "invalid_credentials" }, 401);
  const user = await env.SIRAYA_METADATA.prepare("SELECT * FROM admin_users WHERE username = ?")
    .bind(username).first<UserRow>();
  const now = new Date();
  if (!user || !user.active || (user.locked_until && new Date(user.locked_until) > now)) {
    return authJson({ error: "invalid_credentials" }, 401);
  }
  const expected = await pbkdf2(password, user.password_salt, user.password_iterations);
  if (!timingSafeEqual(expected, user.password_hash)) {
    const failures = user.failed_attempts + 1;
    const lockedUntil = failures >= 5 ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;
    await env.SIRAYA_METADATA.prepare("UPDATE admin_users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?")
      .bind(failures >= 5 ? 0 : failures, lockedUntil, now.toISOString(), user.id).run();
    return authJson({ error: "invalid_credentials" }, 401);
  }
  let sessionToken: string;
  let tokenHash: string;
  try {
    sessionToken = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "");
    tokenHash = await sha256(sessionToken);
  } catch {
    return authJson({ error: "session_token_failed" }, 500);
  }
  const expiresAt = new Date(now.getTime() + SESSION_SECONDS * 1000).toISOString();
  try {
    await env.SIRAYA_METADATA.prepare(`INSERT INTO admin_sessions
      (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`)
      .bind(tokenHash, user.id, now.toISOString(), expiresAt, now.toISOString()).run();
  } catch {
    return authJson({ error: "session_create_failed" }, 500);
  }
  try {
    await env.SIRAYA_METADATA.prepare(`UPDATE admin_users SET failed_attempts = 0, locked_until = NULL,
      last_login_at = ?, updated_at = ? WHERE id = ?`)
      .bind(now.toISOString(), now.toISOString(), user.id).run();
    await env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?")
      .bind(now.toISOString()).run();
  } catch {
    await env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return authJson({ error: "session_finalize_failed" }, 500);
  }
  try {
    const response = authJson({ ok: true, username: user.username, expiresAt });
    response.headers.append("set-cookie", `${COOKIE_NAME}=${sessionToken}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`);
    return response;
  } catch {
    await env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return authJson({ error: "session_cookie_failed" }, 500);
  }
  } catch (error) {
    console.error("Admin login failed", error);
    return authJson({ error: "login_failed" }, 500);
  }
}

export async function logout(request: Request, env: AuthEnv): Promise<Response> {
  const token = cookieValue(request, COOKIE_NAME);
  if (token) {
    await env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  }
  const response = authJson({ ok: true });
  response.headers.append("set-cookie", `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
  return response;
}

export async function manageAccountRoles(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) {
    return authJson({ error: "Account management access required." }, 403);
  }
  if (request.method === "POST") {
    const { results } = await env.SIRAYA_METADATA.prepare(
      `SELECT id, username, active,
        CASE WHEN is_super_admin=1 THEN 'superadmin' ELSE COALESCE(staff_role, pricing_role) END AS pricing_role
        FROM admin_users ORDER BY is_super_admin DESC, username`
    ).all();
    return authJson({ accounts: results });
  }
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = input?.id;
  const role = input?.role;
  const expected = input?.expectedRole;
  const active = input?.active;
  const expectedActive = input?.expectedActive;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 ||
      !staffRoles.includes(role) || !staffRoles.includes(expected) ||
      (active !== 0 && active !== 1) || (expectedActive !== 0 && expectedActive !== 1)) {
    return authJson({ error: "Choose an account and a valid role." }, 400);
  }
  const db = env.SIRAYA_METADATA;
  const now = new Date().toISOString();
  const [result] = await db.batch([
    db.prepare(`UPDATE admin_users SET staff_role=?,pricing_role=?,active=?,updated_at=?
      WHERE id=? AND is_super_admin=0 AND COALESCE(staff_role,pricing_role)=? AND active=?
      AND (?=1 OR can_manage_accounts=0 OR EXISTS(
        SELECT 1 FROM admin_users AS other WHERE other.id<>? AND other.active=1 AND other.can_manage_accounts=1
      ))`).bind(role, role === "product" ? "product" : "sales", active, now, id, expected, expectedActive, active, id),
    db.prepare(`INSERT INTO staff_access_events
      (user_id,actor,previous_role,new_role,previous_active,new_active,created_at)
      SELECT ?,?,?,?,?,?,? WHERE changes()=1`).bind(id, identity.username, expected, role, expectedActive, active, now)
  ]);
  if (!result.meta.changes) return authJson({ error: "The account changed, is protected, or is the last active account manager." }, 409);
  return authJson({ ok: true });
}

export async function createStaffAccount(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) return authJson({ error: "Account management access required." }, 403);
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const { username, password, role } = input ?? {};
  if (typeof username !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}$/.test(username) ||
      username.toLowerCase() === "bruce" || typeof password !== "string" ||
      password.length < 12 || password.length > 128 || !staffRoles.includes(role)) {
    return authJson({ error: "Enter a valid username, password of 12–128 characters, and staff role." }, 400);
  }
  const { hash, salt, iterations } = await passwordRecord(password);
  const now = new Date().toISOString();
  const db = env.SIRAYA_METADATA;
  const [result] = await db.batch([
    db.prepare(`INSERT INTO admin_users (username,password_hash,password_salt,password_iterations,pricing_role,staff_role,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING`)
      .bind(username, hash, salt, iterations, role === "product" ? "product" : "sales", role, now, now),
    db.prepare(`INSERT INTO staff_access_events
      (user_id,actor,previous_role,new_role,previous_active,new_active,created_at)
      SELECT id,?,'',?,0,1,? FROM admin_users WHERE username=? AND changes()=1`)
      .bind(identity.username, role, now, username)
  ]);
  return result.meta.changes ? authJson({ ok: true }, 201) : authJson({ error: "This username already exists." }, 409);
}

export function renderAdminPortal(identity: AdminIdentity | null, analysisModel?: string, usersPage = false): Response {
  const body = identity ? `
    <main class="portal" id="site-main">
      <p class="eyebrow">SIRAYA internal</p>
      <h1>${usersPage ? "User management" : "Model administration"}</h1>
      <p class="welcome">Signed in as <strong>${escapeHtml(identity.username)}</strong></p>
      <div class="actions">
        ${usersPage ? '<a href="/admin">Back to administration</a>' : ""}
        ${!usersPage && canManageAccounts(identity) ? '<a href="/admin/users">User management</a>' : ""}
        ${identity.pricing_role !== "technical" ? '<a class="primary" href="/sales">Pricing management</a>' : ""}

        ${canManageModels(identity) ? `<a href="/models?manage=1">Manage model metadata</a>
        <a href="/admin/model-release">Model release</a>
        <a href="/models?manage=1&pending=1">Models pending review</a>
        <a href="/docs/metadata">Administration guide</a>` : ""}
        <button id="logout" type="button">Sign out</button>
      </div>
      ${usersPage ? accountRoleControls : ""}
      ${canManageResearchSettings(identity) && analysisModel !== undefined ? `
        <form id="research-settings" aria-labelledby="research-settings-title" method="post">
          <h2 id="research-settings-title" style="margin:0;font-size:19px">Research model settings</h2>
          <label>Analysis model ID
            <input name="model" value="${escapeHtml(analysisModel)}" maxlength="256" required>
          </label>
          <a href="/models">Browse SIRAYA models</a>
          <button type="submit" value="save">Save research model</button>
          <button type="submit" value="reset" formnovalidate>Restore deployment default</button>
          <p id="research-feedback" role="status" style="margin:0"></p>
        </form>
        <script>
          document.getElementById("research-settings").addEventListener("submit", async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const feedback = document.getElementById("research-feedback");
            const model = event.submitter?.value === "reset" ? null : new FormData(form).get("model");
            const buttons = form.querySelectorAll("button");
            buttons.forEach(button => button.disabled = true);
            feedback.textContent = "Saving…";
            try {
              const response = await fetch("/admin/settings/research-model", {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ model })
              });
              const result = await response.json();
              if (!response.ok) {
                feedback.textContent = result.message || "Could not save. Sign in again if your session has expired.";
                return;
              }
              form.elements.namedItem("model").value = result.model;
              feedback.textContent = model === null ? "Deployment default restored." : "Research model saved.";
            } catch {
              feedback.textContent = "Could not save. Please try again.";
            } finally {
              buttons.forEach(button => button.disabled = false);
            }
          });
        </script>
      ` : ""}
    </main>
    <script>document.getElementById("logout").addEventListener("click", async () => {
      await fetch("/admin/auth/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      ${usersPage ? 'location.assign("/admin");' : 'location.reload();'}
    });</script>` : `
    <main class="login" id="site-main">
      <p class="eyebrow">SIRAYA internal</p>
      <h1>Sign in</h1>
      <p>Use your model administration account.</p>
      <form id="login-form">
        <label>Username<input name="username" autocomplete="username" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <p id="feedback" role="status"></p>
        <button type="submit">Sign in</button>
      </form>
      <a class="public-link" href="/models">Return to public models</a>
    </main>
    <script>document.getElementById("login-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const response = await fetch("/admin/auth/login", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }) });
      if (response.ok) location.reload();
      else {
        const result = await response.json().catch(() => ({}));
        document.getElementById("feedback").textContent = result.error === "invalid_credentials"
          ? "Username or password was not accepted."
          : "Sign in failed (" + (result.error || response.status) + ").";
      }
    });</script>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>SIRAYA Administration</title><style>${portalStyles()}${siteStyles}</style></head><body class="site-app">${siteSidebar("/admin")}${body}</body></html>`, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
  });
}

const accountRoleControls = `
<section aria-labelledby="account-roles-title" style="margin-top:24px">
  <h2 id="account-roles-title">Staff accounts</h2>
  <form id="create-account">
    <label>Username<input name="username" autocomplete="off" required minlength="3" maxlength="64"></label>
    <label>Initial password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label>
    <label>Role<select name="role"><option value="sales">Sales</option><option value="product">PM</option><option value="technical">Technical</option></select></label>
    <button type="submit">Create account</button>
  </form>
  <div id="account-roles"></div>
  <p id="account-roles-status" role="status"></p>
</section>
<script>
  const accountRoles = document.getElementById("account-roles");
  const accountRoleStatus = document.getElementById("account-roles-status");
  async function loadAccountRoles() {
    const response = await fetch("/admin/accounts", { method: "POST" });
    if (!response.ok) throw Error("Could not load accounts.");
    const { accounts } = await response.json();
    accountRoles.replaceChildren();
    for (const account of accounts) {
      const form = document.createElement("form");
      const label = document.createElement("label");
      label.textContent = account.username + (account.active ? "" : " (disabled)");
      if (account.pricing_role === "superadmin") {
        label.textContent += " · Super administrator";
        form.append(label);
        accountRoles.append(form);
        continue;
      }
      const role = document.createElement("select");
      role.add(new Option("Sales", "sales"));
      role.add(new Option("PM", "product"));
      role.add(new Option("Technical", "technical"));
      role.value = account.pricing_role;
      label.append(role);
      const save = document.createElement("button");
      save.textContent = "Save role";
      save.disabled = true;
      const activeLabel = document.createElement("label");
      activeLabel.textContent = "Account active";
      const active = document.createElement("input");
      active.type = "checkbox";
      active.checked = Boolean(account.active);
      activeLabel.append(active);
      const refreshButton = () => { save.disabled = role.value === account.pricing_role && Number(active.checked) === account.active; };
      role.addEventListener("change", refreshButton);
      active.addEventListener("change", refreshButton);
      form.append(label, activeLabel, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = role.disabled = active.disabled = true;
        try {
          const response = await fetch("/admin/accounts", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ id: account.id, role: role.value, expectedRole: account.pricing_role, active: Number(active.checked), expectedActive: account.active })
          });
          const result = await response.json();
          if (!response.ok) throw Error(result.error || "Could not save the role.");
          account.pricing_role = role.value;
          account.active = Number(active.checked);
          accountRoleStatus.textContent = "Role saved for " + account.username + ".";
        } catch (error) {
          accountRoleStatus.textContent = error.message;
        } finally {
          role.disabled = active.disabled = false;
          refreshButton();
        }
      });
      accountRoles.append(form);
    }
  }
  document.getElementById("create-account").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = event.submitter;
    button.disabled = true;
    try {
      const response = await fetch("/admin/accounts/create", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Could not create account.");
      form.reset();
      await loadAccountRoles();
      accountRoleStatus.textContent = "Account created.";
    } catch (error) {
      accountRoleStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  loadAccountRoles().catch(error => { accountRoleStatus.textContent = error.message; });
</script>`;

export async function passwordRecord(password: string, iterations = 100000): Promise<{ hash: string; salt: string; iterations: number }> {
  const salt = randomToken(18);
  return { hash: await pbkdf2(password, salt, iterations), salt, iterations };
}

function portalStyles(): string {
  return `*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--wash);color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif}.login,.portal{width:min(440px,100%);padding:30px;border:1px solid var(--line);border-radius: var(--radius-md);background:var(--panel);box-shadow:0 18px 50px rgba(23,33,29,.12)}.eyebrow{margin:0 0 8px;color:var(--teal);font-size: var(--fs-12);font-weight:800;text-transform:uppercase}h1{margin:0 0 8px;font-size:30px}p{color:var(--muted)}form{display:grid;gap:16px;margin-top:22px}label{display:grid;gap:6px;font-size: var(--fs-13);font-weight:700}input{height:42px;padding:0 11px;border:1px solid var(--field-line);border-radius: var(--radius-sm);font:inherit}button,.actions a{min-height:40px;padding:9px 14px;border:1px solid var(--line);border-radius: var(--radius-sm);background:var(--panel);color:var(--ink);font:inherit;font-weight:750;text-decoration:none;cursor:pointer}form button,.actions .primary{border-color:var(--teal);background:var(--teal);color:var(--on-accent)}#feedback{min-height:22px;margin:0;color:var(--coral);font-size: var(--fs-13)}.public-link{display:inline-block;margin-top:18px;color:var(--teal)}.actions{display:grid;gap:10px;margin-top:24px}.welcome{margin-bottom:0}`;
}

async function pbkdf2(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations }, key, 256);
  return bytesToBase64Url(new Uint8Array(bits));
}

async function sha256(value: string): Promise<string> {
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

function randomToken(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) diff |= (a[index % a.length] ?? 0) ^ (b[index % b.length] ?? 0);
  return diff === 0;
}

function cookieValue(request: Request, name: string): string | undefined {
  const cookies = request.headers.get("cookie") ?? "";
  return cookies.split(";").map(value => value.trim()).find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}

function bearerToken(request: Request): string | undefined {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
}

function authJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
