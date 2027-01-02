const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_MEDIA_BYTES = 6 * 1024 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (!origin || allowed.includes(origin)) {
    return {
      "access-control-allow-origin": origin || "*",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": "content-type,authorization,x-file-name,x-file-sha256,x-file-size",
      "access-control-max-age": "86400",
      "vary": "Origin"
    };
  }
  return {};
}
function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
function base64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function base64url(bytes) {
  return base64(bytes).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
function siteUrl(value, env) {
  const base = env.SITE_BASE_URL || "https://gorogchudes12.github.io/gorodchudes3/";
  try { return new URL(String(value || "./"), base).href; }
  catch { return base; }
}
function safeName(value) {
  return String(value || "file").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "file";
}
function id() {
  return crypto.randomUUID();
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function issueSession(admin, env) {
  const jti = crypto.randomUUID();
  const expires = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    sub: admin.username, name: admin.fullName, uid: admin.supabaseUserId || "", jti, exp: Math.floor(Date.parse(expires) / 1000)
  })));
  const signature = base64url(await sign(payload, env.SESSION_SECRET));
  return { token: payload + "." + signature, jti, expires };
}
async function requireAdmin(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || !env.SESSION_SECRET) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = base64url(await sign(payload, env.SESSION_SECRET));
  if (signature.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < signature.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromBase64(payload.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - payload.length % 4) % 4))));
    if (!data.sub || !data.exp || !data.jti || data.exp < Math.floor(Date.now() / 1000)) return null;
    const active = await env.DB.prepare("SELECT token_id FROM admin_sessions WHERE token_id = ? AND expires_at > ?").bind(data.jti, new Date().toISOString()).first();
    if (!active) return null;
    return { username: data.sub, fullName: data.name || data.sub, supabaseUserId: data.uid || "", jti: data.jti };
  } catch { return null; }
}
function fromBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(normalized + "=".repeat((4 - normalized.length % 4) % 4));
}
async function verifyProof(proof, username, nonce, record) {
  if (!record?.hash) return false;
  const key = await crypto.subtle.importKey("raw", fromBase64(record.hash), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(username + "." + nonce)));
  const actual = fromBase64Url(proof);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}
async function githubRequest(path, env, options = {}) {
  if (!env.GITHUB_TOKEN) throw new Error("Worker secret GITHUB_TOKEN is not configured");
  const response = await fetch("https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + path, {
    ...options,
    headers: {
      "accept": "application/vnd.github+json",
      "authorization": "Bearer " + env.GITHUB_TOKEN,
      "x-github-api-version": "2022-11-28",
      "user-agent": "gorod-chudes-migration-worker",
      ...(options.headers || {})
    }
  });
  const body = await response.text();
  let data = {};
  try { data = body ? JSON.parse(body) : {}; } catch {}
  if (!response.ok) throw new Error("GitHub API " + response.status + ": " + (data.message || body.slice(0, 300)));
  return data;
}
async function supabaseRest(path, env, options = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Worker secrets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not configured");
  const supabaseBase = env.SUPABASE_URL.endsWith("/") ? env.SUPABASE_URL.slice(0, -1) : env.SUPABASE_URL;
  const response = await fetch(supabaseBase + path, {
    ...options,
    headers: {
      "apikey": env.SUPABASE_SERVICE_ROLE_KEY,
      "authorization": "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      "content-type": "application/json",
      ...(options.headers || {})
    }
  });
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch {}
  if (!response.ok) throw new Error("Supabase API " + response.status + ": " + (data?.message || body.slice(0, 300)));
  return data;
}
async function callSupabaseFunction(name, body, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_WORKER_SECRET) {
    throw new Error("Worker push integration secrets are not configured");
  }
  const supabaseBase = env.SUPABASE_URL.endsWith("/") ? env.SUPABASE_URL.slice(0, -1) : env.SUPABASE_URL;
  const response = await fetch(supabaseBase + "/functions/v1/" + name, {
    method: "POST",
    headers: {
      "apikey": env.SUPABASE_SERVICE_ROLE_KEY,
      "authorization": "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY,
      "x-worker-secret": env.SUPABASE_WORKER_SECRET,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok) throw new Error("Push function " + name + " returned " + response.status + ": " + (data.error || raw.slice(0, 250)));
  return data;
}
async function readManifest(env, uncached = false) {
  const branch = encodeURIComponent(env.GITHUB_BRANCH || "main");
  const path = encodeURIComponent(env.GITHUB_MANIFEST_PATH || "data/site-content.json").replace(/%2F/g, "/");
  const url = "https://raw.githubusercontent.com/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/" + branch + "/" + path;
  const response = await fetch(url, { cf: { cacheTtl: uncached ? 0 : 5, cacheEverything: true } });
  if (response.status === 404) return { members: [], committees: [], projects: [], gallery: [], albums: [], stories: [], settings: {} };
  if (!response.ok) throw new Error("Не удалось загрузить публичные данные сайта: HTTP " + response.status);
  return response.json();
}
async function writeManifest(data, env, admin) {
  const path = env.GITHUB_MANIFEST_PATH || "data/site-content.json";
  const current = await githubRequest("/contents/" + path.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(env.GITHUB_BRANCH || "main"), env);
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2) + "\n");
  const result = await githubRequest("/contents/" + path.split("/").map(encodeURIComponent).join("/"), env, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      message: "content: update public site data (" + admin.username + ")",
      content: base64(bytes),
      sha: current.sha,
      branch: env.GITHUB_BRANCH || "main"
    })
  });
  return result.commit?.sha || null;
}
async function mediaIsReferenced(key, env) {
  const manifest = await readManifest(env, true);
  return JSON.stringify(manifest).includes("/media/" + key);
}
async function putMedia(env, key, body, size, contentType, metadata = {}) {
  const existing = await env.MEDIA.head(key);
  if (existing) {
    await env.DB.prepare("INSERT OR IGNORE INTO media_assets (object_key, size_bytes, content_type, created_at) VALUES (?, ?, ?, ?)")
      .bind(key, existing.size, contentType, new Date().toISOString()).run();
    return true;
  }
  const usage = await env.DB.prepare("SELECT COALESCE(SUM(size_bytes), 0) AS bytes FROM media_assets").first();
  if (Number(usage?.bytes || 0) + size > MAX_MEDIA_BYTES) throw new Error("Достигнут лимит хранилища проекта (6 ГБ). Удалите ненужные материалы.");
  try {
    await env.MEDIA.put(key, body, { httpMetadata: { contentType }, customMetadata: metadata });
    await env.DB.prepare("INSERT INTO media_assets (object_key, size_bytes, content_type, created_at) VALUES (?, ?, ?, ?)")
      .bind(key, size, contentType, new Date().toISOString()).run();
    return false;
  } catch (error) {
    await env.MEDIA.delete(key).catch(() => {});
    throw error;
  }
}
async function handleMedia(request, env, key) {
  if (!/^[a-zA-Z0-9/_-]+\.(?:jpg|jpeg|png|webp|gif|mp4|webm)$/i.test(key) || key.includes("..")) return json({ error: "Некорректный ключ файла" }, 400);
  const range = request.headers.get("Range");
  let object;
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) return new Response(null, { status: 416 });
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Number(match[2]) : null;
    const length = end === null ? undefined : end - start + 1;
    object = await env.MEDIA.get(key, { range: { offset: start, ...(length ? { length } : {}) } });
  } else object = await env.MEDIA.get(key);
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=86400, stale-while-revalidate=604800");
  headers.set("accept-ranges", "bytes");
  if (range) {
    const start = Number(range.match(/^bytes=(\d*)-(\d*)$/)[1] || 0);
    const end = start + (object.range?.length || object.size) - 1;
    headers.set("content-range", "bytes " + start + "-" + end + "/" + object.size);
    headers.set("content-length", String(object.range?.length || object.size));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(object.body, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), request, env);
    try {
      if (request.method === "GET" && path === "/api/health") {
        return withCors(json({ ok: true, service: "gorod-chudes-api", stage: "migration" }), request, env);
      }
      if (request.method === "GET" && path === "/api/content") {
        const data = await readManifest(env);
        return withCors(json(data, 200, { "cache-control": "public, max-age=5, stale-while-revalidate=5" }), request, env);
      }
      if (request.method === "GET" && path.startsWith("/media/")) {
        return withCors(await handleMedia(request, env, decodeURIComponent(path.slice(7))), request, env);
      }
      if (request.method === "POST" && path === "/api/auth/challenge") {
        const body = await request.json();
        const username = String(body.username || "").trim();
        await env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(new Date(Date.now() - 86400000).toISOString()).run();
        await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at < ?").bind(new Date().toISOString()).run();
        await env.DB.prepare("DELETE FROM auth_attempts WHERE attempted_at < ?").bind(new Date(Date.now() - 86400000).toISOString()).run();
        let admins = [];
        try { admins = JSON.parse(env.ADMIN_USERS_JSON || "[]"); } catch {}
        const record = admins.find(item => item.username === username);
        if (!record?.salt || !record?.hash) return withCors(json({ error: "Неверный логин или пароль" }, 401), request, env);
        const nonce = crypto.randomUUID();
        const now = new Date();
        await env.DB.prepare("INSERT INTO auth_challenges (nonce, username, expires_at, created_at) VALUES (?, ?, ?, ?)")
          .bind(nonce, username, new Date(now.getTime() + 2 * 60 * 1000).toISOString(), now.toISOString()).run();
        return withCors(json({ nonce, salt: record.salt, iterations: Number(record.iterations) || 310000 }), request, env);
      }
      if (request.method === "POST" && path === "/api/auth/login") {
        const body = await request.json();
        const username = String(body.username || "").trim();
        const nonce = String(body.nonce || "");
        const proof = String(body.proof || "");
        if (!username || !nonce || !proof || proof.length > 200) return withCors(json({ error: "Введите логин и повторите вход" }, 400), request, env);
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
        const attempts = await env.DB.prepare("SELECT COUNT(*) AS count FROM auth_attempts WHERE ip_address = ? AND attempted_at >= ?").bind(ip, since).first();
        if (Number(attempts?.count || 0) >= 5) return withCors(json({ error: "Слишком много попыток. Подождите 15 минут." }, 429), request, env);
        await env.DB.prepare("INSERT INTO auth_attempts (ip_address, attempted_at) VALUES (?, ?)").bind(ip, new Date().toISOString()).run();
        const challenge = await env.DB.prepare("SELECT nonce,username,expires_at,used_at FROM auth_challenges WHERE nonce = ? AND username = ?").bind(nonce, username).first();
        if (!challenge || challenge.used_at || challenge.expires_at <= new Date().toISOString()) return withCors(json({ error: "Срок входа истёк. Повторите попытку." }, 401), request, env);
        await env.DB.prepare("UPDATE auth_challenges SET used_at = ? WHERE nonce = ? AND used_at IS NULL").bind(new Date().toISOString(), nonce).run();
        let admins = [];
        try { admins = JSON.parse(env.ADMIN_USERS_JSON || "[]"); } catch {}
        const admin = admins.find(item => item.username === username);
        if (!admin || !(await verifyProof(proof, username, nonce, admin))) return withCors(json({ error: "Неверный логин или пароль" }, 401), request, env);
        if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return withCors(json({ error: "Сервер авторизации ещё не настроен" }, 503), request, env);
        const session = await issueSession(admin, env);
        await env.DB.prepare("INSERT INTO admin_sessions (token_id, username, expires_at, created_at) VALUES (?, ?, ?, ?)")
          .bind(session.jti, admin.username, session.expires, new Date().toISOString()).run();
        return withCors(json({ token: session.token, user: { username: admin.username, fullName: admin.fullName }, expires_at: session.expires }), request, env);
      }
      const admin = await requireAdmin(request, env);
      if (request.method === "GET" && path === "/api/auth/me") {
        return withCors(admin ? json({ user: { username: admin.username, fullName: admin.fullName, supabaseUserId: admin.supabaseUserId } }) : json({ error: "Требуется вход" }, 401), request, env);
      }
      if (request.method === "POST" && path === "/api/auth/logout") {
        if (!admin) return withCors(json({ error: "Требуется вход" }, 401), request, env);
        await env.DB.prepare("DELETE FROM admin_sessions WHERE token_id = ?").bind(admin.jti).run();
        return withCors(json({ ok: true }), request, env);
      }
      if (path.startsWith("/api/admin/") && !admin) return withCors(json({ error: "Требуется вход администратора" }, 401), request, env);

      if (request.method === "GET" && path === "/api/ideas/approved") {
        const result = await env.DB.prepare("SELECT id, name, school_class, category, message, created_at FROM ideas WHERE status = 'approved' ORDER BY created_at DESC LIMIT 60").all();
        return withCors(json(result.results || []), request, env);
      }
      if (request.method === "GET" && path === "/api/admin/broadcasts") {
        const result = await env.DB.prepare("SELECT id, title, message, url, created_at, created_by FROM broadcasts ORDER BY created_at DESC LIMIT 100").all();
        return withCors(json(result.results || []), request, env);
      }
      if (request.method === "POST" && path === "/api/admin/broadcasts") {
        const body = await request.json();
        const title = String(body.title || "").trim().slice(0, 80);
        const message = String(body.message || "").trim().slice(0, 180);
        const target = String(body.url || "./").slice(0, 500);
        if (!title || !message) return withCors(json({ error: "Заполните заголовок и текст" }, 400), request, env);
        const push = await callSupabaseFunction("send-notifications", { title, message, url: target }, env);
        const broadcastId = id(), createdAt = new Date().toISOString();
        await env.DB.prepare("INSERT INTO broadcasts (id, title, message, url, sent, failed, removed, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(broadcastId, title, message, target, Number(push.sent || 0), Number(push.failed || 0), Number(push.removed || 0), createdAt, admin.username).run();
        return withCors(json({ ok: true, id: broadcastId, created_at: createdAt, push }), request, env);
      }

      if (request.method === "POST" && path === "/api/admin/push-subscription") {
        if (!admin.supabaseUserId) return withCors(json({ error: "Для этого администратора не настроен идентификатор push-подписки" }, 400), request, env);
        const body = await request.json(), sub = body.subscription || {}, keys = sub.keys || {};
        if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") {
          return withCors(json({ error: "Некорректная push-подписка" }, 400), request, env);
        }
        await supabaseRest("/rest/v1/admin_push_subscriptions?on_conflict=endpoint", env, {
          method: "POST",
          headers: { "Prefer": "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ admin_user_id: admin.supabaseUserId, endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth })
        });
        return withCors(json({ ok: true }), request, env);
      }
      if (request.method === "GET" && path === "/api/admin/content") {
        return withCors(json(await readManifest(env, true)), request, env);
      }
      if (request.method === "PUT" && path === "/api/admin/content") {
        const payload = await request.json();
        const data = payload.data || payload;
        const notification = payload.notification || {};
        const required = ["members", "committees", "projects", "gallery", "albums", "stories", "settings"];
        if (!data || required.some(key => !(key in data))) return withCors(json({ error: "Неполная структура данных сайта" }, 400), request, env);
        if (JSON.stringify(data).length > 2_000_000) return withCors(json({ error: "Данные сайта слишком большие" }, 413), request, env);
        const previousManifest = await readManifest(env, true);
        const commit = await writeManifest(data, env, admin);
        const currentStoryIds = new Set((data.stories || []).map(story => String(story.id)));
        const removedStoryIds = (previousManifest.stories || []).map(story => String(story.id)).filter(storyId => !currentStoryIds.has(storyId));
        for (const storyId of removedStoryIds) await env.DB.prepare("DELETE FROM story_likes WHERE story_id = ?").bind(storyId).run();
        await env.DB.prepare("INSERT INTO admin_activity (id, username, action, details, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(id(), admin.username, "update_content", "Обновлены публичные данные сайта", new Date().toISOString()).run();
        let adminPush = null, visitorPush = null;
        if (notification.notifyAdmin && admin.supabaseUserId) {
          try { adminPush = await callSupabaseFunction("notify-admin-change", { actor_user_id: admin.supabaseUserId, full_name: admin.fullName, action: String(notification.action || "изменил контент сайта").slice(0, 120), details: String(notification.details || "Опубликованы изменения на сайте").slice(0, 240) }, env); }
          catch (pushError) { adminPush = { error: pushError.message }; console.warn("Admin activity push was not sent:", pushError.message); }
        }
        if (notification.sendSubscribers) {
          try {
            visitorPush = await callSupabaseFunction("send-notifications", {
              title: String(notification.title || "Обновление сайта «Город ЧУДЕС»").slice(0, 80),
              message: String(notification.message || "На сайте появились новости и обновления.").slice(0, 180),
              url: siteUrl(notification.url || "./", env).slice(0, 500)
            }, env);
          } catch (pushError) { visitorPush = { error: pushError.message }; console.warn("Visitor push was not sent:", pushError.message); }
        }
        return withCors(json({ ok: true, commit, adminPush, visitorPush }), request, env);
      }
      if (request.method === "POST" && path === "/api/admin/migrate-media") {
        const manifest = await readManifest(env, true);
        const sourceHost = "https://zbiuqqggfiyjmkpbxoes.supabase.co/storage/v1/object/public/site-images/";
        const found = new Set();
        const scan = value => {
          if (typeof value === "string" && value.startsWith(sourceHost)) found.add(value);
          else if (Array.isArray(value)) value.forEach(scan);
          else if (value && typeof value === "object") Object.values(value).forEach(scan);
        };
        scan(manifest);
        if (!found.size) return withCors(json({ ok: true, files: 0, bytes: 0, message: "Старых файлов Supabase не найдено." }), request, env);
        const replacements = new Map(), created = [];
        let totalBytes = 0;
        try {
          for (const source of found) {
            const response = await fetch(source);
            if (!response.ok) throw new Error("Не удалось получить старый файл: HTTP " + response.status);
            const type = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
            const isImage = ALLOWED_IMAGE_TYPES.has(type), isVideo = ALLOWED_VIDEO_TYPES.has(type);
            const length = Number(response.headers.get("content-length") || 0);
            if ((!isImage && !isVideo) || !length || length > (isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
              throw new Error("Файл не подходит для переноса или превышает лимит: " + source.split("/").pop());
            }
            const originalName = source.split("/").pop().split("?")[0];
            const ext = type.split("/")[1].replace("jpeg", "jpg");
            const sourceHash = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))));
            const key = "uploads/migrated/" + sourceHash + "." + ext;
            const deduplicated = await putMedia(env, key, response.body, length, type, { migratedFrom: "supabase-storage", originalName: safeName(originalName) });
            if (!deduplicated) {
              created.push(key);
              totalBytes += length;
            }
            replacements.set(source, new URL("/media/" + key, request.url).href);
          }
          const replace = value => {
            if (typeof value === "string") return replacements.get(value) || value;
            if (Array.isArray(value)) return value.map(replace);
            if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, replace(child)]));
            return value;
          };
          const updated = replace(manifest);
          const commit = await writeManifest(updated, env, admin);
          return withCors(json({ ok: true, files: replacements.size, bytes: totalBytes, commit }), request, env);
        } catch (error) {
          await Promise.all(created.map(async key => { await env.MEDIA.delete(key).catch(() => {}); await env.DB.prepare("DELETE FROM media_assets WHERE object_key = ?").bind(key).run().catch(() => {}); }));
          throw error;
        }
      }
      if (request.method === "POST" && path === "/api/admin/media") {
        const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const filename = safeName(request.headers.get("x-file-name") || "upload");
        const isImage = ALLOWED_IMAGE_TYPES.has(type), isVideo = ALLOWED_VIDEO_TYPES.has(type);
        if (!isImage && !isVideo) return withCors(json({ error: "Поддерживаются JPG, PNG, WebP, GIF, MP4 и WebM" }, 415), request, env);
        const max = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        const declared = Number(request.headers.get("content-length") || request.headers.get("x-file-size") || 0);
        if (declared > max) return withCors(json({ error: "Файл превышает допустимый размер" }, 413), request, env);
        if (!declared) return withCors(json({ error: "Не удалось определить размер файла. Повторите загрузку." }, 411), request, env);
        const ext = type.split("/")[1].replace("jpeg", "jpg");
        const digest = String(request.headers.get("x-file-sha256") || "").toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(digest)) return withCors(json({ error: "Не удалось проверить файл. Повторите загрузку." }, 400), request, env);
        const key = "uploads/" + digest + "." + ext;
        const deduplicated = await putMedia(env, key, request.body, declared, type, { uploadedBy: admin.username, originalName: filename });
        if (!deduplicated) {
          await env.DB.prepare("INSERT INTO admin_activity (id, username, action, details, created_at) VALUES (?, ?, ?, ?, ?)")
            .bind(id(), admin.username, "upload_media", key, new Date().toISOString()).run();
        }
        return withCors(json({ key, url: new URL("/media/" + key, request.url).href, ok: true, deduplicated }), request, env);
      }
      if (request.method === "POST" && path === "/api/admin/cleanup-media") {
        const manifest = await readManifest(env, true);
        const serialized = JSON.stringify(manifest);
        const assets = await env.DB.prepare("SELECT object_key,size_bytes FROM media_assets").all();
        let deleted = 0, bytes = 0;
        for (const asset of (assets.results || [])) {
          if (serialized.includes("/media/" + asset.object_key)) continue;
          await env.MEDIA.delete(asset.object_key);
          await env.DB.prepare("DELETE FROM media_assets WHERE object_key = ?").bind(asset.object_key).run();
          deleted++;
          bytes += Number(asset.size_bytes || 0);
        }
        return withCors(json({ ok: true, deleted, bytes }), request, env);
      }
      if (request.method === "DELETE" && path.startsWith("/api/admin/media/")) {
        const key = decodeURIComponent(path.slice("/api/admin/media/".length));
        if (await mediaIsReferenced(key, env)) return withCors(json({ error: "Сначала уберите файл из всех материалов сайта" }, 409), request, env);
        await env.MEDIA.delete(key);
        await env.DB.prepare("DELETE FROM media_assets WHERE object_key = ?").bind(key).run();
        return withCors(json({ ok: true }), request, env);
      }
      if (request.method === "POST" && path === "/api/ideas") {
        const body = await request.json();
        const name = String(body.name || "").trim().slice(0, 60);
        const schoolClass = String(body.school_class || "").trim().slice(0, 20);
        const category = body.category === "website" ? "website" : "school";
        const message = String(body.message || "").trim().slice(0, 1200);
        if (!name || !message) return withCors(json({ error: "Укажите имя и текст предложения" }, 400), request, env);
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        const recent = await env.DB.prepare("SELECT COUNT(*) AS count FROM idea_rate_limits WHERE ip_address = ? AND submitted_at >= ?").bind(ip, since).first();
        if (Number(recent?.count || 0) >= 3) return withCors(json({ error: "Слишком много предложений. Попробуйте позже." }, 429), request, env);
        const now = new Date().toISOString(), ideaId = id();
        await env.DB.prepare("DELETE FROM idea_rate_limits WHERE submitted_at < ?").bind(new Date(Date.now() - 86400000).toISOString()).run();
        await env.DB.prepare("INSERT INTO idea_rate_limits (ip_address, submitted_at) VALUES (?, ?)").bind(ip, now).run();
        await env.DB.prepare("INSERT INTO ideas (id, name, school_class, category, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)")
          .bind(ideaId, name, schoolClass, category, message, now, now).run();
        let adminNotificationSent = false;
        try {
          await callSupabaseFunction("send-idea-notification", { idea_id: ideaId, name, school_class: schoolClass, category, url: env.SITE_ADMIN_URL || siteUrl("admin.html", env) }, env);
          adminNotificationSent = true;
        } catch (pushError) { console.warn("Admin idea notification was not sent:", pushError.message); }
        return withCors(json({ ok: true, idea_id: ideaId, adminNotificationSent, message: "Идея отправлена на модерацию" }), request, env);
      }
      if (request.method === "POST" && path.startsWith("/api/ideas/") && path.endsWith("/push")) {
        const ideaId = decodeURIComponent(path.slice("/api/ideas/".length, -"/push".length));
        const body = await request.json(), sub = body.subscription || {}, keys = sub.keys || {};
        if (!/^[0-9a-f-]{36}$/i.test(ideaId) || typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") {
          return withCors(json({ error: "Некорректная подписка" }, 400), request, env);
        }
        const idea = await env.DB.prepare("SELECT id,status,author_notification_sent_at FROM ideas WHERE id = ?").bind(ideaId).first();
        if (!idea || idea.status !== "pending") return withCors(json({ error: "Идея не найдена или уже рассмотрена" }, 404), request, env);
        const result = await callSupabaseFunction("register-idea-push", { idea_id: ideaId, subscription: sub }, env);
        return withCors(json({ ok: true, registered: !!result.registered }), request, env);
      }
      if (request.method === "GET" && path === "/api/admin/backup") {
        const [ideas, likes, visits, broadcasts, activity, media] = await Promise.all([
          env.DB.prepare("SELECT * FROM ideas ORDER BY created_at DESC LIMIT 5000").all(),
          env.DB.prepare("SELECT * FROM story_likes ORDER BY created_at DESC LIMIT 5000").all(),
          env.DB.prepare("SELECT * FROM site_visits ORDER BY visited_at DESC LIMIT 5000").all(),
          env.DB.prepare("SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT 1000").all(),
          env.DB.prepare("SELECT * FROM admin_activity ORDER BY created_at DESC LIMIT 5000").all(),
          env.DB.prepare("SELECT object_key,size_bytes,content_type,created_at FROM media_assets ORDER BY created_at DESC LIMIT 20000").all()
        ]);
        return withCors(json({
          version: 2, exported_at: new Date().toISOString(), content: await readManifest(env, true),
          private: {
            ideas: ideas.results || [], story_likes: likes.results || [], site_visits: visits.results || [],
            broadcasts: broadcasts.results || [], admin_activity: activity.results || []
          },
          media: media.results || []
        }), request, env);
      }
      if (request.method === "POST" && path === "/api/admin/restore") {
        const backup = await request.json();
        const content = backup?.version === 2 ? backup.content : backup;
        const required = ["members", "committees", "projects", "gallery", "albums", "stories", "settings"];
        if (!content || required.some(key => !(key in content))) return withCors(json({ error: "Файл резервной копии не распознан" }, 400), request, env);
        if (backup?.version === 2) {
          const requiredPrivate = ["ideas","story_likes","site_visits","broadcasts","admin_activity"];
          if (!backup.private || requiredPrivate.some(key => !Array.isArray(backup.private[key])) || !Array.isArray(backup.media)) {
            return withCors(json({ error: "Неполная резервная копия приватных данных" }, 400), request, env);
          }
        }
        const keys = new Set();
        const scanMedia = value => {
          if (typeof value === "string") {
            for (const segment of value.split("/media/").slice(1)) {
              const key = segment.split("?")[0].split("#")[0].split('"')[0].split("'")[0].split(" ")[0];
              const lower = key.toLowerCase();
              if ([".jpg",".jpeg",".png",".webp",".gif",".mp4",".webm"].some(ext => lower.endsWith(ext))) keys.add(key);
            }
          } else if (Array.isArray(value)) value.forEach(scanMedia);
          else if (value && typeof value === "object") Object.values(value).forEach(scanMedia);
        };
        scanMedia(content);
        const missing = [], mediaHeads = new Map();
        for (const key of keys) {
          const head = await env.MEDIA.head(key);
          if (!head) missing.push(key);
          else mediaHeads.set(key, head);
        }
        if (missing.length) return withCors(json({ error: "В резервной копии есть ссылки на отсутствующие медиафайлы: " + missing.slice(0, 5).join(", ") + (missing.length > 5 ? " и другие" : "") + ". Файлы не входят в JSON-резервную копию." }, 409), request, env);
        await writeManifest(content, env, admin);
        for (const [key, head] of mediaHeads) {
          const oldMeta = (backup.media || []).find(item => item.object_key === key);
          await env.DB.prepare("INSERT OR REPLACE INTO media_assets (object_key,size_bytes,content_type,created_at) VALUES (?,?,?,?)")
            .bind(key, head.size, head.httpMetadata?.contentType || oldMeta?.content_type || "application/octet-stream", oldMeta?.created_at || new Date().toISOString()).run();
        }
        if (backup?.version === 2) {
          const p = backup.private;
          const statements = [
            env.DB.prepare("DELETE FROM ideas"), env.DB.prepare("DELETE FROM story_likes"),
            env.DB.prepare("DELETE FROM site_visits"), env.DB.prepare("DELETE FROM broadcasts"),
            env.DB.prepare("DELETE FROM admin_activity")
          ];
          await env.DB.batch(statements);
          const inserts = [];
          for (const item of (p.ideas || [])) inserts.push(env.DB.prepare("INSERT OR REPLACE INTO ideas (id,name,school_class,category,message,status,author_notification_sent_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(item.id,item.name,item.school_class||"",item.category==="website"?"website":"school",item.message||"",["pending","approved","rejected"].includes(item.status)?item.status:"pending",item.author_notification_sent_at||null,item.created_at||new Date().toISOString(),item.updated_at||item.created_at||new Date().toISOString()));
          for (const item of (p.story_likes || [])) inserts.push(env.DB.prepare("INSERT OR REPLACE INTO story_likes (story_id,visitor_id,created_at) VALUES (?,?,?)")
            .bind(item.story_id,item.visitor_id,item.created_at||new Date().toISOString()));
          for (const item of (p.site_visits || [])) inserts.push(env.DB.prepare("INSERT OR REPLACE INTO site_visits (id,source_id,visitor_id,page_path,visited_at) VALUES (?,?,?,?,?)")
            .bind(item.id,item.source_id||null,item.visitor_id,item.page_path||"/",item.visited_at||new Date().toISOString()));
          for (const item of (p.broadcasts || [])) inserts.push(env.DB.prepare("INSERT OR REPLACE INTO broadcasts (id,title,message,url,sent,failed,removed,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(item.id,item.title,item.message,item.url||"./",Number(item.sent||0),Number(item.failed||0),Number(item.removed||0),item.created_at||new Date().toISOString(),item.created_by||"backup"));
          for (const item of (p.admin_activity || [])) inserts.push(env.DB.prepare("INSERT OR REPLACE INTO admin_activity (id,username,action,details,created_at) VALUES (?,?,?,?,?)")
            .bind(item.id,item.username,item.action,item.details||"",item.created_at||new Date().toISOString()));
          for (let i=0;i<inserts.length;i+=100) await env.DB.batch(inserts.slice(i,i+100));
        }
        await env.DB.prepare("INSERT INTO admin_activity (id,username,action,details,created_at) VALUES (?,?,?,?,?)")
          .bind(id(),admin.username,"restore_backup","Восстановлена резервная копия",new Date().toISOString()).run();
        return withCors(json({ ok: true, restoredPrivate: backup?.version === 2 }), request, env);
      }
      if (request.method === "POST" && path === "/api/admin/migrate-private-data") {
        const [legacyIdeas, legacyLikes, legacyVisits, legacyContent] = await Promise.all([
          supabaseRest("/rest/v1/idea_submissions?select=id,name,school_class,category,message,status,created_at,author_notification_sent_at&order=created_at.asc&limit=10000", env),
          supabaseRest("/rest/v1/story_likes?select=story_id,visitor_id,created_at&limit=10000", env),
          supabaseRest("/rest/v1/site_visits?select=id,visitor_id,page_path,visited_at&order=id.asc&limit=10000", env),
          supabaseRest("/rest/v1/site_content?select=broadcasts&id=eq.1", env)
        ]);
        const legacyBroadcasts = Array.isArray(legacyContent?.[0]?.broadcasts) ? legacyContent[0].broadcasts : [];
        const statements = [];
        for (const idea of (legacyIdeas || [])) {
          const created = idea.created_at || new Date().toISOString();
          statements.push(env.DB.prepare("INSERT OR IGNORE INTO ideas (id, name, school_class, category, message, status, author_notification_sent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(String(idea.id), idea.name || "Ученик", idea.school_class || "", idea.category === "website" ? "website" : "school", idea.message || "", ["pending","approved","rejected"].includes(idea.status) ? idea.status : "pending", idea.author_notification_sent_at || null, created, created));
        }
        for (const like of (legacyLikes || [])) {
          statements.push(env.DB.prepare("INSERT OR IGNORE INTO story_likes (story_id, visitor_id, created_at) VALUES (?, ?, ?)")
            .bind(String(like.story_id), String(like.visitor_id), like.created_at || new Date().toISOString()));
        }
        for (const visit of (legacyVisits || [])) {
          statements.push(env.DB.prepare("INSERT OR IGNORE INTO site_visits (source_id, visitor_id, page_path, visited_at) VALUES (?, ?, ?, ?)")
            .bind("supabase:" + String(visit.id), String(visit.visitor_id), String(visit.page_path || "/"), visit.visited_at || new Date().toISOString()));
        }
        for (const item of legacyBroadcasts) {
          const broadcastId = String(item.id || id());
          statements.push(env.DB.prepare("INSERT OR IGNORE INTO broadcasts (id, title, message, url, sent, failed, removed, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(broadcastId, String(item.title || "Рассылка"), String(item.message || ""), String(item.url || "./"), Number(item.sent || 0), Number(item.failed || 0), Number(item.removed || 0), item.created_at || new Date().toISOString(), "legacy"));
        }
        for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
        return withCors(json({ ok: true, imported: { ideas: (legacyIdeas || []).length, likes: (legacyLikes || []).length, visits: (legacyVisits || []).length, broadcasts: legacyBroadcasts.length }, note: "Повторный запуск безопасен: записи импортируются с защитой от дублей." }), request, env);
      }
      if (request.method === "GET" && path === "/api/admin/ideas") {
        const result = await env.DB.prepare("SELECT id, name, school_class, category, message, status, created_at FROM ideas ORDER BY created_at DESC LIMIT 500").all();
        return withCors(json(result.results || []), request, env);
      }
      if (request.method === "PATCH" && path.startsWith("/api/admin/ideas/")) {
        const ideaId = decodeURIComponent(path.slice("/api/admin/ideas/".length));
        const body = await request.json();
        if (!["approved", "rejected"].includes(body.status)) return withCors(json({ error: "Недопустимый статус" }, 400), request, env);
        const idea = await env.DB.prepare("SELECT id,status FROM ideas WHERE id = ?").bind(ideaId).first();
        if (!idea) return withCors(json({ error: "Идея не найдена" }, 404), request, env);
        await env.DB.prepare("UPDATE ideas SET status = ?, updated_at = ? WHERE id = ?")
          .bind(body.status, new Date().toISOString(), ideaId).run();
        let push = null;
        if (body.status === "approved") {
          if (idea.author_notification_sent_at) push = { sent: 0, duplicate: true };
          else {
            try {
              push = await callSupabaseFunction("send-idea-approval", { idea_id: ideaId }, env);
              if (Number(push?.sent || 0) > 0) await env.DB.prepare("UPDATE ideas SET author_notification_sent_at = ? WHERE id = ?")
                .bind(new Date().toISOString(), ideaId).run();
            } catch (error) { push = { error: error.message }; }
          }
        }
        return withCors(json({ ok: true, push }), request, env);
      }
      if (request.method === "DELETE" && path.startsWith("/api/admin/ideas/")) {
        const ideaId = decodeURIComponent(path.slice("/api/admin/ideas/".length));
        await env.DB.prepare("DELETE FROM ideas WHERE id = ?").bind(ideaId).run();
        try { await supabaseRest("/rest/v1/idea_push_subscriptions?idea_id=eq." + encodeURIComponent(ideaId), env, { method: "DELETE" }); } catch (error) { console.warn("Could not remove stale author push subscription:", error.message); }
        return withCors(json({ ok: true }), request, env);
      }
      if (request.method === "GET" && path === "/api/likes") {
        const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean).slice(0, 100);
        const visitorId = String(url.searchParams.get("visitor_id") || "").slice(0, 120);
        if (!ids.length) return withCors(json({ counts: {}, likedIds: [] }), request, env);
        const placeholders = ids.map(() => "?").join(",");
        const rows = await env.DB.prepare("SELECT story_id, COUNT(*) AS likes FROM story_likes WHERE story_id IN (" + placeholders + ") GROUP BY story_id").bind(...ids).all();
        const counts = Object.fromEntries((rows.results || []).map(row => [row.story_id, row.likes]));
        let likedIds = [];
        if (visitorId) {
          const liked = await env.DB.prepare("SELECT story_id FROM story_likes WHERE visitor_id = ? AND story_id IN (" + placeholders + ")").bind(visitorId, ...ids).all();
          likedIds = (liked.results || []).map(row => row.story_id);
        }
        return withCors(json({ counts, likedIds }), request, env);
      }
      if (request.method === "POST" && path === "/api/likes") {
        const body = await request.json();
        const storyId = String(body.story_id || "").slice(0, 120);
        const visitorId = String(body.visitor_id || "").slice(0, 120);
        if (!storyId || !visitorId) return withCors(json({ error: "Некорректный лайк" }, 400), request, env);
        const existing = await env.DB.prepare("SELECT 1 FROM story_likes WHERE story_id = ? AND visitor_id = ?").bind(storyId, visitorId).first();
        if (existing) await env.DB.prepare("DELETE FROM story_likes WHERE story_id = ? AND visitor_id = ?").bind(storyId, visitorId).run();
        else await env.DB.prepare("INSERT INTO story_likes (story_id, visitor_id, created_at) VALUES (?, ?, ?)").bind(storyId, visitorId, new Date().toISOString()).run();
        const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM story_likes WHERE story_id = ?").bind(storyId).first();
        return withCors(json({ liked: !existing, count: count?.count || 0 }), request, env);
      }
      if (request.method === "POST" && path === "/api/visits") {
        const body = await request.json();
        const visitorId = String(body.visitor_id || "").slice(0, 120);
        const pagePath = String(body.page_path || "/").slice(0, 200);
        const now = new Date(), nowIso = now.toISOString();
        if (visitorId) {
          const recent = await env.DB.prepare("SELECT id FROM site_visits WHERE visitor_id = ? AND page_path = ? AND visited_at >= ? LIMIT 1")
            .bind(visitorId, pagePath, new Date(now.getTime() - 60 * 1000).toISOString()).first();
          if (!recent) await env.DB.prepare("INSERT INTO site_visits (visitor_id, page_path, visited_at) VALUES (?, ?, ?)")
            .bind(visitorId, pagePath, nowIso).run();
          const maintenance = await env.DB.prepare("SELECT last_run FROM maintenance WHERE task = 'visits'").first();
          if (!maintenance || Date.parse(maintenance.last_run) < now.getTime() - 24 * 60 * 60 * 1000) {
            await env.DB.prepare("DELETE FROM site_visits WHERE visited_at < ?").bind(new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()).run();
            await env.DB.prepare("INSERT OR REPLACE INTO maintenance (task,last_run) VALUES ('visits',?)").bind(nowIso).run();
          }
        }
        return withCors(json({ ok: true }), request, env);
      }
      if (request.method === "GET" && path === "/api/admin/analytics") {
        const total = await env.DB.prepare("SELECT COUNT(*) AS count FROM site_visits").first();
        const since = new Date(Date.now() - 30 * 86400000).toISOString();
        const recent = await env.DB.prepare("SELECT visitor_id, page_path, visited_at FROM site_visits WHERE visited_at >= ? ORDER BY visited_at DESC LIMIT 5000").bind(since).all();
        return withCors(json({ total: total?.count || 0, rows: recent.results || [] }), request, env);
      }
      if (path.startsWith("/api/")) return withCors(json({ error: "Маршрут не найден" }, 404), request, env);
      return withCors(json({ error: "Not found" }, 404), request, env);
    } catch (error) {
      console.error("Worker error:", error);
      return withCors(json({ error: error?.message || "Внутренняя ошибка сервера" }, 500), request, env);
    }
  }
};
