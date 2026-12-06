import { siteSidebar, siteStyles } from "./site-shell.js";
import { userManagement, userManagementStyles } from "./user-management.js";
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
  must_change_password?: number;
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
  must_change_password: number;
}

const COOKIE_NAME = "siraya_admin_session";
const SESSION_SECONDS = 8 * 60 * 60;

export async function authenticateAdmin(request: Request, env: AuthEnv, allowPendingPassword = false): Promise<AdminIdentity | null> {
  const bearer = bearerToken(request);
  if (bearer && env.ADMIN_TOKEN && timingSafeEqual(bearer, env.ADMIN_TOKEN)) {
    return { id: 0, username: "token-admin", method: "token", pricing_role: "product" };
  }
  const token = cookieValue(request, COOKIE_NAME);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.SIRAYA_METADATA.prepare(`SELECT u.id, u.username,
    CASE WHEN u.is_super_admin=1 THEN 'superadmin' ELSE COALESCE(u.staff_role, u.pricing_role) END AS pricing_role,
    u.can_manage_research_settings, u.can_manage_accounts, u.must_change_password
    FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1 AND u.archived_at IS NULL`)
    .bind(tokenHash, new Date().toISOString()).first<Omit<AdminIdentity, "method">>();
  if (!row || (row.must_change_password && !allowPendingPassword)) return null;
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

export function canManageAi(identity: AdminIdentity | null): boolean {
  return identity?.pricing_role === "superadmin" || identity?.method === "token";
}

export function canManageResearchSettings(identity: AdminIdentity | null): boolean {
  return canManageModels(identity) || identity?.can_manage_research_settings === 1;
}

function loginEvent(db: D1Database, request: Request, username: string, userId: number | null,
  action: "success" | "failure" | "logout" | "sessions_revoked") {
  return db.prepare(`INSERT INTO staff_login_events(user_id,username,action,created_at,ip,client) VALUES(?,?,?,?,?,?)`)
    .bind(userId, username.slice(0, 64), action, new Date().toISOString(),
      request.headers.get("cf-connecting-ip")?.slice(0, 64) ?? null,
      request.headers.get("user-agent")?.slice(0, 240) ?? null);
}

export async function pruneStaffLoginEvents(db: D1Database) {
  await db.prepare("DELETE FROM staff_login_events WHERE created_at<?").bind(loginRetentionCutoff()).run();
}

function loginRetentionCutoff() {
  return new Date(Date.now() - 90 * 86400000).toISOString();
}

export async function login(request: Request, env: AuthEnv): Promise<Response> {
  try {
  const input = await request.json().catch(() => ({})) as Record<string, unknown>;
  const username = String(input.username ?? "").trim();
  const password = String(input.password ?? "");
  if (!username || username.length > 64 || !password || password.length > 128) return authJson({ error: "invalid_credentials" }, 401);
  const user = await env.SIRAYA_METADATA.prepare("SELECT * FROM admin_users WHERE username = ?")
    .bind(username).first<UserRow>();
  const now = new Date();
  if (!user || !user.active || (user.locked_until && new Date(user.locked_until) > now)) {
    await loginEvent(env.SIRAYA_METADATA, request, user?.username ?? username, user?.id ?? null, "failure").run();
    return authJson({ error: "invalid_credentials" }, 401);
  }
  const expected = await pbkdf2(password, user.password_salt, user.password_iterations);
  if (!timingSafeEqual(expected, user.password_hash)) {
    const failures = user.failed_attempts + 1;
    const lockedUntil = failures >= 5 ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;
    await env.SIRAYA_METADATA.batch([
      env.SIRAYA_METADATA.prepare("UPDATE admin_users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ? AND password_hash=?")
        .bind(failures >= 5 ? 0 : failures, lockedUntil, now.toISOString(), user.id, user.password_hash),
      loginEvent(env.SIRAYA_METADATA, request, user.username, user.id, "failure")
    ]);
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
    const result = await env.SIRAYA_METADATA.prepare(`INSERT INTO admin_sessions
      (token_hash, user_id, created_at, expires_at, last_seen_at)
      SELECT ?, id, ?, ?, ? FROM admin_users WHERE id=? AND active=1 AND archived_at IS NULL AND password_hash=?`)
      .bind(tokenHash, now.toISOString(), expiresAt, now.toISOString(), user.id, user.password_hash).run();
    if (!result.meta.changes) return authJson({ error: "invalid_credentials" }, 401);
  } catch {
    return authJson({ error: "session_create_failed" }, 500);
  }
  try {
    await env.SIRAYA_METADATA.batch([
      env.SIRAYA_METADATA.prepare(`UPDATE admin_users SET failed_attempts = 0, locked_until = NULL,
        last_login_at = ?, updated_at = ? WHERE id = ? AND password_hash=?`)
        .bind(now.toISOString(), now.toISOString(), user.id, user.password_hash),
      env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now.toISOString()),
      loginEvent(env.SIRAYA_METADATA, request, user.username, user.id, "success")
    ]);
  } catch {
    await env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return authJson({ error: "session_finalize_failed" }, 500);
  }
  try {
    const response = authJson({ ok: true, username: user.username, expiresAt, mustChangePassword: Boolean(user.must_change_password) });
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
    const identity = await authenticateAdmin(request, env, true);
    const remove = env.SIRAYA_METADATA.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token));
    if (identity?.method === "session") await env.SIRAYA_METADATA.batch([
      remove, loginEvent(env.SIRAYA_METADATA, request, identity.username, identity.id, "logout")
    ]);
    else await remove.run();
  }
  const response = authJson({ ok: true });
  response.headers.append("set-cookie", `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
  return response;
}

export async function manageAccountRoles(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) {
    return authJson({ error: "Account management access required." }, 403);
  }
  if (request.method !== "PATCH") {
    const { results } = await env.SIRAYA_METADATA.prepare(
      `SELECT id, username, email, active, created_at, last_login_at, locked_until, archived_at, must_change_password,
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
      WHERE id=? AND is_super_admin=0 AND archived_at IS NULL AND COALESCE(staff_role,pricing_role)=? AND active=?
      AND (?=1 OR can_manage_accounts=0 OR EXISTS(
        SELECT 1 FROM admin_users AS other WHERE other.id<>? AND other.active=1 AND (other.is_super_admin=1 OR other.can_manage_accounts=1)
      ))`).bind(role, role === "product" ? "product" : "sales", active, now, id, expected, expectedActive, active, id),
    db.prepare(`INSERT INTO staff_access_events
      (user_id,actor,previous_role,new_role,previous_active,new_active,created_at)
      SELECT ?,?,?,?,?,?,? WHERE changes()=1`).bind(id, identity.username, expected, role, expectedActive, active, now),
    db.prepare(`INSERT INTO staff_login_events(user_id,username,action,created_at)
      SELECT id,username,'sessions_revoked',? FROM admin_users WHERE id=? AND changes()=1 AND ?=0 AND ?=1`)
      .bind(now,id,active,expectedActive)
  ]);
  if (!result.meta.changes) return authJson({ error: "The account changed, is protected, or is the last active account manager." }, 409);
  return authJson({ ok: true });
}

export async function createStaffAccount(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) return authJson({ error: "Account management access required." }, 403);
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const { username, password, role } = input ?? {};
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  if (typeof username !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}$/.test(username) ||
      username.toLowerCase() === "bruce" || typeof password !== "string" ||
      !validStaffPassword(password) || !staffRoles.includes(role) ||
      (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) {
    return authJson({ error: "Enter a valid username, password of 12–128 characters, and staff role." }, 400);
  }
  const { hash, salt, iterations } = await passwordRecord(password);
  const now = new Date().toISOString();
  const db = env.SIRAYA_METADATA;
  const [result] = await db.batch([
    db.prepare(`INSERT INTO admin_users (username,password_hash,password_salt,password_iterations,pricing_role,staff_role,created_at,updated_at,email,must_change_password)
      VALUES (?,?,?,?,?,?,?,?,?,1) ON CONFLICT(username) DO NOTHING`)
      .bind(username, hash, salt, iterations, role === "product" ? "product" : "sales", role, now, now, email || null),
    db.prepare(`INSERT INTO staff_access_events
      (user_id,actor,previous_role,new_role,previous_active,new_active,created_at,action)
      SELECT id,?,'',?,0,1,?,'account_created' FROM admin_users WHERE username=? AND changes()=1`)
      .bind(identity.username, role, now, username)
  ]);
  return result.meta.changes ? authJson({ ok: true }, 201) : authJson({ error: "This username already exists." }, 409);
}

function validStaffPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

export async function changeOwnPassword(request: Request, env: AuthEnv): Promise<Response> {
  const identity = await authenticateAdmin(request, env, true);
  if (identity?.method !== "session") return authJson({ error: "unauthorized" }, 401);
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const { currentPassword, password } = input ?? {};
  if (typeof currentPassword !== "string" || currentPassword.length > 128 || !validStaffPassword(password)) {
    return authJson({ error: "Enter your current password and a new password of 12–128 characters." }, 400);
  }
  const db = env.SIRAYA_METADATA;
  const user = await db.prepare("SELECT * FROM admin_users WHERE id=?").bind(identity.id).first<UserRow>();
  if (!user || !timingSafeEqual(await pbkdf2(currentPassword, user.password_salt, user.password_iterations), user.password_hash)) {
    return authJson({ error: "Current password was not accepted." }, 403);
  }
  if (password === currentPassword) return authJson({ error: "Choose a different password." }, 400);
  const record = await passwordRecord(password);
  const now = new Date().toISOString();
  const [result] = await db.batch([
    db.prepare(`UPDATE admin_users SET password_hash=?,password_salt=?,password_iterations=?,
      must_change_password=0,failed_attempts=0,locked_until=NULL,updated_at=?
      WHERE id=? AND active=1 AND archived_at IS NULL AND password_hash=?
      AND EXISTS(SELECT 1 FROM admin_sessions WHERE token_hash=? AND user_id=? AND expires_at>?)`)
      .bind(record.hash, record.salt, record.iterations, now, user.id, user.password_hash,
        await sha256(cookieValue(request, COOKIE_NAME)!), user.id, now),
    staffAudit(db, user.id, identity.username, "password_changed", now),
    sessionRevocationEvent(db, user.id, now)
  ]);
  return result.meta.changes ? authJson({ ok: true }) : authJson({ error: "Sign in again and retry." }, 409);
}

function staffAudit(db: D1Database, id: number, actor: string, action: string, now: string) {
  return db.prepare(`INSERT INTO staff_access_events
    (user_id,actor,previous_role,new_role,previous_active,new_active,created_at,action)
    SELECT id,?,COALESCE(staff_role,pricing_role),COALESCE(staff_role,pricing_role),
    active,active,?,? FROM admin_users WHERE id=? AND changes()=1`).bind(actor, now, action, id);
}

function sessionRevocationEvent(db: D1Database, id: number, now: string) {
  return db.prepare(`INSERT INTO staff_login_events(user_id,username,action,created_at)
    SELECT id,username,'sessions_revoked',? FROM admin_users WHERE id=? AND changes()=1`).bind(now, id);
}

export async function manageStaffLifecycle(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) return authJson({ error: "Account management access required." }, 403);
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const { id, action, password } = input ?? {};
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 ||
      (action !== "archive" && action !== "reset_password" && action !== "revoke_sessions")) {
    return authJson({ error: "Choose an account and a valid action." }, 400);
  }
  const db = env.SIRAYA_METADATA;
  const now = new Date().toISOString();
  let update: D1PreparedStatement;
  let audit: string;
  if (action === "reset_password") {
    if (!validStaffPassword(password)) return authJson({ error: "Use a temporary password of 12–128 characters." }, 400);
    const record = await passwordRecord(password);
    update = db.prepare(`UPDATE admin_users SET password_hash=?,password_salt=?,password_iterations=?,
      must_change_password=1,failed_attempts=0,locked_until=NULL,updated_at=?
      WHERE id=? AND is_super_admin=0 AND archived_at IS NULL`)
      .bind(record.hash, record.salt, record.iterations, now, id);
    audit = "password_reset";
  } else if (action === "archive") {
    update = db.prepare(`UPDATE admin_users SET archived_at=?,updated_at=?
      WHERE id=? AND is_super_admin=0 AND archived_at IS NULL AND active=0`).bind(now, now, id);
    audit = "archived";
  } else {
    update = db.prepare(`UPDATE admin_users SET updated_at=? WHERE id=? AND is_super_admin=0 AND archived_at IS NULL`).bind(now, id);
    audit = "sessions_revoked";
  }
  const [result] = await db.batch([
    update, staffAudit(db, id, identity.username, audit, now), sessionRevocationEvent(db, id, now),
    db.prepare("DELETE FROM admin_sessions WHERE user_id=? AND changes()=1").bind(id)
  ]);
  return result.meta.changes ? authJson({ ok: true }) :
    authJson({ error: "The account is protected, already archived, or must be disabled before archiving." }, 409);
}

export async function getStaffActivity(request: Request, env: AuthEnv, identity: AdminIdentity): Promise<Response> {
  if (!canManageAccounts(identity)) return authJson({ error: "Account management access required." }, 403);
  const params = new URL(request.url).searchParams;
  const username = (params.get("username") ?? "").trim().slice(0, 64);
  const action = (params.get("action") ?? "").slice(0, 32);
  const before = Number(params.get("before")) || Number.MAX_SAFE_INTEGER;
  const dateStart = params.get("from") ?? "";
  const dateEnd = params.get("to") ?? "";
  const db = env.SIRAYA_METADATA;
  const [login, audit] = await Promise.all([
    db.prepare(`SELECT id,username,action,created_at,ip,client FROM staff_login_events
      WHERE id<? AND created_at>=? AND (?='' OR instr(lower(username),lower(?))>0)
      AND (?='' OR action=?) AND (?='' OR substr(created_at,1,10)>=?)
      AND (?='' OR substr(created_at,1,10)<=?) ORDER BY id DESC LIMIT 51`)
      .bind(before, loginRetentionCutoff(), username, username, action, action, dateStart, dateStart, dateEnd, dateEnd)
      .all<{ id: number; ip: string | null }>(),
    db.prepare(`SELECT e.id,u.username,e.actor,e.action,e.previous_role,e.new_role,
      e.previous_active,e.new_active,e.created_at FROM staff_access_events e JOIN admin_users u ON u.id=e.user_id
      WHERE (?='' OR instr(lower(u.username),lower(?))>0) ORDER BY e.id DESC LIMIT 50`)
      .bind(username, username).all()
  ]);
  const events = login.results.slice(0, 50);
  return authJson({
    events: events.map(row => ({ ...row, ip: identity.pricing_role === "superadmin" ? row.ip :
      row.ip ? (row.ip.includes(":") ? "IPv6 · masked" : row.ip.replace(/\.[^.]+$/, ".×")) : null })),
    next: login.results.length > 50 ? events.at(-1)?.id : null,
    audit: audit.results
  });
}

export function renderAdminPortal(identity: AdminIdentity | null, analysisModel?: string, usersPage = false): Response {
  const body = identity ? `
    <main class="${usersPage ? 'users-portal' : 'portal'}" id="site-main">
      <p class="eyebrow">SIRAYA internal</p>
      <h1>${usersPage ? "User management" : "Model administration"}</h1>
      <p class="welcome">Signed in as <strong>${escapeHtml(identity.username)}</strong></p>
      <div class="actions">
        ${usersPage ? '<a href="/admin">Back to administration</a>' : ""}
        ${!usersPage && canManageAccounts(identity) ? '<a href="/admin/users">User management</a>' : ""}
        ${!usersPage && canManageAi(identity) ? '<a href="/admin/ai">AI usage and models</a>' : ""}
        ${!usersPage ? '<a href="/admin/password">Change my password</a>' : ""}
        ${identity.pricing_role !== "technical" ? '<a class="primary" href="/sales">Pricing management</a>' : ""}

        ${canManageModels(identity) ? `<a href="/models?manage=1">Manage model metadata</a>
        <a href="/admin/model-release">Model release</a>
        <a href="/models?manage=1&pending=1">Models pending review</a>
        <a href="/docs/metadata">Administration guide</a>` : ""}
        <button id="logout" type="button">Sign out</button>
      </div>
      ${usersPage ? userManagement : ""}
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
      if (response.ok) {
        const result = await response.json();
        if (result.mustChangePassword) location.assign("/admin/password");
        else location.reload();
      }
      else {
        const result = await response.json().catch(() => ({}));
        document.getElementById("feedback").textContent = result.error === "invalid_credentials"
          ? "Username or password was not accepted."
          : "Sign in failed (" + (result.error || response.status) + ").";
      }
    });</script>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>SIRAYA Administration</title><style>${portalStyles()}${siteStyles}${usersPage ? userManagementStyles : ""}</style></head><body class="site-app">${siteSidebar("/admin")}${body}</body></html>`, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
  });
}

export function renderPasswordPage(identity: AdminIdentity): Response {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>Change password | SIRAYA</title>
    <style>${portalStyles()}${siteStyles}</style></head><body class="site-app">${siteSidebar("/admin")}
    <main class="login" id="site-main"><h1>Change password</h1>
      ${identity.must_change_password ? '<p>Choose a new password before continuing.</p>' : ""}
      <form id="change-password"><label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128"></label>
      <label>New password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label>
      <button type="submit">Change password and sign in again</button><p id="password-feedback" role="status"></p></form></main>
    <script>document.querySelector('form').addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,button=event.submitter;button.disabled=true;
      try{
        const response=await fetch('/admin/auth/password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});
        if(response.ok){location.assign('/admin');return}
        document.querySelector('#password-feedback').textContent=(await response.json()).error;
      }catch{document.querySelector('#password-feedback').textContent='Could not update your password.'}
      finally{button.disabled=false}
    });</script></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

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
