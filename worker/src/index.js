/**
 * «Город ЧУДЕС» API Worker.
 * All privileged credentials stay in Worker secrets. Never expose them to the browser.
 */
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const SESSION_TTL = 60 * 60 * 12;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extra } });
}
function fail(message, status = 400) { return json({ error: message }, status); }
function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = new Set([
    "https://gorogchudes12.github.io",
    ...(env.EXTRA_ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean)
  ]);
  return allowed.has(origin) ? origin : "";
}
function cors(request, env) {
  const origin = allowedOrigin(request, env);
  return origin ? {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-setup-secret",
    "vary": "Origin"
  } : {};
}
function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  for (const [k,v] of Object.entries(cors(request, env))) headers.set(k,v);
  return new Response(response.body, { status: response.status, headers });
}
function cookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const part = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "="));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : "";
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(x => x.toString(16).padStart(2,"0")).join("");
}
async function sha256(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2,"0")).join("");
}
async function passwordHash(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 310000, hash: "SHA-256" }, material, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2,"0")).join("");
}
async function rateLimited(request, env, action, limit, windowSeconds) {
  const ip=request.headers.get("cf-connecting-ip") || "unknown";
  const secret=env.RATE_LIMIT_SECRET;
  if (!secret) throw new Error("RATE_LIMIT_SECRET is not configured");
  const bucketKey=await sha256(secret+"|"+action+"|"+ip);
  const now=Math.floor(Date.now()/1000), windowStart=Math.floor(now/windowSeconds)*windowSeconds;
  await env.DB.prepare(
    "INSERT INTO api_rate_limits(bucket_key,action,window_start,request_count) VALUES(?,?,?,1) " +
    "ON CONFLICT(bucket_key) DO UPDATE SET " +
    "window_start=CASE WHEN api_rate_limits.window_start<>excluded.window_start THEN excluded.window_start ELSE api_rate_limits.window_start END, " +
    "request_count=CASE WHEN api_rate_limits.window_start<>excluded.window_start THEN 1 ELSE api_rate_limits.request_count+1 END"
  ).bind(bucketKey,action,windowStart).run();
  const row=await env.DB.prepare("SELECT request_count FROM api_rate_limits WHERE bucket_key=?").bind(bucketKey).first();
  return (row?.request_count||0)>limit;
}
async function admin(request, env) {
  const authorization=request.headers.get("Authorization")||"";
  const bearer=authorization.match(/^Bearer\s+([a-f0-9]{64})$/i);
  const token = bearer?.[1] || cookie(request, "gorod_admin");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    "SELECT s.username, u.full_name FROM admin_sessions s JOIN admin_users u ON u.username=s.username WHERE s.token_hash=? AND s.expires_at>? AND u.is_active=1"
  ).bind(tokenHash, Math.floor(Date.now()/1000)).first();
  return row || null;
}
async function callPushBridge(env, payload) {
  const endpoint=env.SUPABASE_PUSH_BRIDGE_URL;
  const secret=env.PUSH_BRIDGE_SECRET;
  if(!endpoint||!secret||!env.SUPABASE_PUBLISHABLE_KEY) throw new Error("Push bridge is not configured.");
  const body=JSON.stringify(payload);
  const timestamp=String(Math.floor(Date.now()/1000));
  const nonce=randomToken();
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(timestamp+"."+nonce+"."+body));
  const hex=[...new Uint8Array(signature)].map(x=>x.toString(16).padStart(2,"0")).join("");
  const response=await fetch(endpoint,{
    method:"POST",
    headers:{
      "content-type":"application/json",
      "apikey":env.SUPABASE_PUBLISHABLE_KEY,
      "x-gorod-timestamp":timestamp,
      "x-gorod-nonce":nonce,
      "x-gorod-signature":hex
    },
    body
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||"Push bridge returned HTTP "+response.status);
  return result;
}
async function saveBroadcastHistory(env, item) {
  const content=await readContent(env);
  const history=Array.isArray(content.broadcasts)?content.broadcasts:[];
  content.broadcasts=[item,...history].slice(0,100);
  await writeContent(env,content);
  return content.broadcasts;
}
async function githubRequest(env, path, init = {}) {
  const url = "https://api.github.com/repos/" + env.GITHUB_OWNER + "/" + env.GITHUB_REPO + "/contents/" + path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url, {
    ...init,
    headers: {
      "authorization": "Bearer " + env.GITHUB_TOKEN,
      "accept": "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "gorod-chudes-worker",
      ...(init.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || "GitHub API error " + response.status);
  return body;
}
async function readContent(env) {
  const item = await githubRequest(env, env.GITHUB_CONTENT_PATH);
  const bytes = Uint8Array.from(atob(item.content.replace(/\n/g,"")), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function writeContent(env, data) {
  const path = env.GITHUB_CONTENT_PATH;
  let current = null;
  try { current = await githubRequest(env, path); } catch (e) { if (!String(e.message).includes("Not Found")) throw e; }
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2) + "\n");
  let binary = "";
  for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i,i+0x8000));
  const body = { message: "Update site content via admin", content: btoa(binary), branch: env.GITHUB_BRANCH };
  if (current?.sha) body.sha = current.sha;
  await githubRequest(env, path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
function safeFileName(name) {
  const base = String(name || "upload").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g,"-").replace(/^-+|-+$/g,"").slice(-80);
  return base || "upload";
}
async function uploadFile(request, env) {
  const form = await request.formData();
  const file = form.get("file");
  const folder = String(form.get("folder") || "uploads").replace(/^\/+|\/+$/g,"");
  if (!/^uploads(?:\/[a-zA-Z0-9_-]+)*$/.test(folder)) return fail("Недопустимая папка для загрузки.");
  if (!(file instanceof File)) return fail("Файл не получен.");
  const video = file.type === "video/mp4" || file.type === "video/webm";
  if (!(file.type.startsWith("image/") || video)) return fail("Поддерживаются изображения, MP4 и WebM.");
  if (file.size > (video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) return fail(video ? "Видео больше 20 МБ. Для GitHub-хранилища это слишком большой файл." : "Изображение больше 8 МБ.");
  const path = folder + "/" + Date.now() + "-" + crypto.randomUUID().slice(0,8) + "-" + safeFileName(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i=0;i<bytes.length;i+=0x8000) binary += String.fromCharCode(...bytes.subarray(i,i+0x8000));
  const content = btoa(binary);
  await githubRequest(env, path, { method:"PUT", headers:{"content-type":"application/json"}, body:JSON.stringify({message:"Upload site media via admin",content,branch:env.GITHUB_BRANCH}) });
  return json({ url:"https://" + env.GITHUB_OWNER + ".github.io/" + env.GITHUB_REPO + "/" + path, path });
}
function collectSupabaseMediaUrls(value, urls=new Set()) {
  if(typeof value==="string"&&value.startsWith("https://zbiuqqggfiyjmkpbxoes.supabase.co/storage/v1/object/public/site-images/uploads/"))urls.add(value);
  else if(Array.isArray(value))value.forEach(item=>collectSupabaseMediaUrls(item,urls));
  else if(value&&typeof value==="object")Object.values(value).forEach(item=>collectSupabaseMediaUrls(item,urls));
  return [...urls];
}
function replaceMediaUrls(value, mapping) {
  if(typeof value==="string")return mapping.get(value)||value;
  if(Array.isArray(value))return value.map(item=>replaceMediaUrls(item,mapping));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replaceMediaUrls(item,mapping)]));
  return value;
}
function bytesToBase64(bytes) {
  let binary="";
  for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return btoa(binary);
}
async function migrateSupabaseMedia(env) {
  const content=await readContent(env);
  const urls=collectSupabaseMediaUrls(content);
  if(!urls.length)return {migrated:0,updated:0,total_bytes:0,files:[]};
  if(urls.length>50)throw new Error("Too many legacy media files for one migration batch.");
  const mapping=new Map(),files=[];
  let totalBytes=0;
  for(const oldUrl of urls) {
    const source=new URL(oldUrl);
    if(source.hostname!=="zbiuqqggfiyjmkpbxoes.supabase.co"||!source.pathname.startsWith("/storage/v1/object/public/site-images/uploads/"))throw new Error("Unexpected legacy storage URL.");
    const response=await fetch(oldUrl,{redirect:"error"});
    if(!response.ok)throw new Error("Could not download a legacy media file (HTTP "+response.status+").");
    const mime=(response.headers.get("content-type")||"").split(";")[0].toLowerCase();
    if(!mime.startsWith("image/")&&!mime.startsWith("video/"))throw new Error("Unsupported legacy media type: "+mime);
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(!bytes.length||bytes.length>8*1024*1024)throw new Error("A legacy media file exceeds the 8 MB migration limit.");
    totalBytes+=bytes.length;
    if(totalBytes>40*1024*1024)throw new Error("The migration batch exceeds 40 MB.");
    const originalName=decodeURIComponent(source.pathname.split("/").pop()||"media");
    const filePath="uploads/migrated/"+(await sha256(oldUrl)).slice(0,12)+"-"+safeFileName(originalName);
    let current=null;
    try{current=await githubRequest(env,filePath);}catch(error){if(!String(error.message).includes("Not Found"))throw error;}
    const body={message:"Migrate media from Supabase Storage",content:bytesToBase64(bytes),branch:env.GITHUB_BRANCH};
    if(current?.sha)body.sha=current.sha;
    await githubRequest(env,filePath,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    const newUrl="https://"+env.GITHUB_OWNER.toLowerCase()+".github.io/"+env.GITHUB_REPO+"/"+filePath;
    mapping.set(oldUrl,newUrl);
    files.push({path:filePath,url:newUrl,bytes:bytes.length,type:mime});
  }
  const checks=await Promise.all(files.map(async file=>{
    const probe=await fetch(file.url,{method:"HEAD",cache:"no-store"});
    return {path:file.path,ok:probe.ok,status:probe.status};
  }));
  const unpublished=checks.filter(check=>!check.ok);
  if(unpublished.length)throw new Error("GitHub Pages ещё не опубликовал новые файлы. Ссылки на сайте не менялись; настройте Pages для migration/github-storage или повторите перенос после публикации.");
  const updatedContent=replaceMediaUrls(content,mapping);
  await writeContent(env,updatedContent);
  return {migrated:files.length,updated:mapping.size,total_bytes:totalBytes,files};
}
async function deleteUploadedFile(env, path) {
  const clean = String(path || "");
  if (!/^uploads\/[a-zA-Z0-9._/-]+$/.test(clean) || clean.includes("..") || clean.startsWith("/") || clean.endsWith("/")) {
    return fail("Недопустимый путь к файлу.");
  }
  const content = await readContent(env);
  const targetUrl = "https://" + env.GITHUB_OWNER + ".github.io/" + env.GITHUB_REPO + "/" + clean;
  const references = [];
  const walk = (value, at = "$") => {
    if (typeof value === "string") {
      const normalized = value.split("?")[0].split("#")[0];
      if (normalized === targetUrl || normalized.endsWith("/" + clean)) references.push(at);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, at + "[" + index + "]"));
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) walk(item, at + "." + key);
    }
  };
  walk(content);
  if (references.length) return fail("Файл ещё используется опубликованным материалом и не может быть удалён.",409);
  const item = await githubRequest(env, clean);
  await githubRequest(env, clean, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "Delete unused site media via admin", sha: item.sha, branch: env.GITHUB_BRANCH })
  });
  return json({ ok: true, path: clean });
}
async function handle(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (path.startsWith("/api/admin/") && request.method !== "GET" && !allowedOrigin(request,env)) {
    return fail("Недопустимый источник запроса.",403);
  }
  if (request.method === "OPTIONS") {
    const origin = allowedOrigin(request, env);
    return new Response(null, { status: origin ? 204 : 403, headers: cors(request, env) });
  }
  if (path === "/health" && request.method === "GET") return json({ ok:true, service:"gorod-chudes-api", version:1 });
  if (path === "/api/content" && request.method === "GET") {
    try { return json(await readContent(env), 200, { "cache-control":"public, max-age=30, s-maxage=60" }); }
    catch (e) { return fail("Не удалось загрузить содержимое сайта: " + e.message, 502); }
  }
  if (path === "/api/setup/admin" && request.method === "POST") {
    if (!env.ADMIN_SETUP_SECRET || request.headers.get("x-setup-secret") !== env.ADMIN_SETUP_SECRET) return fail("Недостаточно прав.",403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM admin_users").first();
    if ((count?.count || 0) > 0) return fail("Первичная настройка уже выполнена.",409);
    const body = await request.json().catch(() => null);
    const username = String(body?.username || "").trim();
    const fullName = String(body?.full_name || "").trim();
    const password = String(body?.password || "");
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username) || fullName.length < 2 || fullName.length > 120 || password.length < 12 || password.length > 200) return fail("Логин, имя или пароль не соответствуют требованиям.");
    const salt = randomToken();
    const hash = await passwordHash(password,salt);
    const now = Math.floor(Date.now()/1000);
    await env.DB.prepare("INSERT INTO admin_users(username,full_name,password_hash,password_salt,is_active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)").bind(username,fullName,hash,salt,now,now).run();
    return json({ok:true});
  }
  if (path === "/api/admin/login" && request.method === "POST") {
    if (await rateLimited(request,env,"admin-login",8,900)) return fail("Слишком много попыток входа. Подождите 15 минут.",429);
    const body = await request.json().catch(() => null);
    const username = String(body?.username || "").trim();
    const password = String(body?.password || "");
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username) || password.length < 1 || password.length > 200) return fail("Неверный логин или пароль.", 401);
    const row = await env.DB.prepare("SELECT username,password_hash,password_salt,full_name FROM admin_users WHERE username=? COLLATE NOCASE AND is_active=1").bind(username).first();
    if (!row || (await passwordHash(password,row.password_salt)) !== row.password_hash) return fail("Неверный логин или пароль.", 401);
    const token = randomToken(), now = Math.floor(Date.now()/1000);
    await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at<=?").bind(now).run();
    await env.DB.prepare("INSERT INTO admin_sessions(token_hash,username,expires_at,created_at) VALUES(?,?,?,?)").bind(await sha256(token),row.username,now+SESSION_TTL,now).run();
    return json({ ok:true, username:row.username, full_name:row.full_name, access_token:token });
  }
  if (path === "/api/admin/logout" && request.method === "POST") {
    const authorization=request.headers.get("Authorization")||"";
    const bearer=authorization.match(/^Bearer\s+([a-f0-9]{64})$/i);
    const token=bearer?.[1]||cookie(request,"gorod_admin");
    if (token) await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({ok:true},200,{"set-cookie":"gorod_admin=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0"});
  }
  if (path === "/api/admin/me" && request.method === "GET") {
    const user = await admin(request,env);
    return user ? json({authenticated:true,...user}) : json({authenticated:false},401);
  }
  const user = await admin(request,env);
  if (path.startsWith("/api/admin/") && !user) return fail("Требуется вход администратора.",401);
  if (path === "/api/admin/password" && request.method === "PUT") {
    const body = await request.json().catch(() => null);
    const oldPassword = String(body?.old_password || "");
    const newPassword = String(body?.new_password || "");
    if (newPassword.length < 12 || newPassword.length > 200) return fail("Новый пароль должен содержать от 12 до 200 символов.");
    const row = await env.DB.prepare("SELECT password_hash,password_salt FROM admin_users WHERE username=? COLLATE NOCASE AND is_active=1").bind(user.username).first();
    if (!row || (await passwordHash(oldPassword,row.password_salt)) !== row.password_hash) return fail("Текущий пароль указан неверно.",401);
    const salt = randomToken(), hash = await passwordHash(newPassword,salt);
    await env.DB.prepare("UPDATE admin_users SET password_hash=?,password_salt=?,updated_at=? WHERE username=? COLLATE NOCASE").bind(hash,salt,Math.floor(Date.now()/1000),user.username).run();
    return json({ok:true});
  }
  if (path === "/api/admin/users" && request.method === "POST") {
    const body = await request.json().catch(() => null);
    const username=String(body?.username||"").trim(), fullName=String(body?.full_name||"").trim(), password=String(body?.password||"");
    if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username) || fullName.length<2 || fullName.length>120 || password.length<12 || password.length>200) return fail("Проверьте логин, имя и пароль. Пароль должен содержать не менее 12 символов.");
    const salt=randomToken(), hash=await passwordHash(password,salt), now=Math.floor(Date.now()/1000);
    try {
      await env.DB.prepare("INSERT INTO admin_users(username,full_name,password_hash,password_salt,is_active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)").bind(username,fullName,hash,salt,now,now).run();
      return json({ok:true});
    } catch { return fail("Такой логин уже существует.",409); }
  }
  if (path === "/api/admin/content" && request.method === "GET") {
    try { return json(await readContent(env)); }
    catch(e) { return fail("Не удалось загрузить данные: "+e.message,502); }
  }
  if (path === "/api/admin/content" && request.method === "PUT") {
    const data = await request.json().catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return fail("Некорректные данные.");
    if ("committees" in data) delete data.committees;
    try { await writeContent(env,data); return json({ok:true}); }
    catch(e) { return fail("Не удалось опубликовать данные: "+e.message,502); }
  }
  if (path === "/api/admin/push-subscription" && request.method === "POST") {
    const body=await request.json().catch(()=>null),sub=body?.subscription||{},keys=sub.keys||{};
    if(typeof sub.endpoint!=="string"||!sub.endpoint.startsWith("https://")||sub.endpoint.length>2048||typeof keys.p256dh!=="string"||typeof keys.auth!=="string")return fail("Некорректная push-подписка.");
    try{return json(await callPushBridge(env,{action:"register-admin",username:user.username,subscription:sub}));}
    catch(error){return fail("Не удалось зарегистрировать уведомления: "+error.message,502);}
  }
  if (path === "/api/ideas/push-subscription" && request.method === "POST") {
    if(await rateLimited(request,env,"idea-push-registration",10,3600))return fail("Слишком много попыток регистрации уведомлений.",429);
    const body=await request.json().catch(()=>null),ideaId=String(body?.idea_id||""),sub=body?.subscription||{},keys=sub.keys||{};
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ideaId)||typeof sub.endpoint!=="string"||!sub.endpoint.startsWith("https://")||sub.endpoint.length>2048||typeof keys.p256dh!=="string"||typeof keys.auth!=="string")return fail("Некорректная push-подписка.");
    const idea=await env.DB.prepare("SELECT id,status FROM ideas WHERE id=?").bind(ideaId).first();
    if(!idea||idea.status!=="pending")return fail("Предложение не найдено или уже обработано.",404);
    try{return json(await callPushBridge(env,{action:"register-idea",idea_id:ideaId,subscription:sub}));}
    catch(error){return fail("Не удалось зарегистрировать уведомление: "+error.message,502);}
  }
  if (path === "/api/admin/notifications/change" && request.method === "POST") {
    const body=await request.json().catch(()=>null);
    const action=String(body?.action||"изменил данные сайта").replace(/[<>]/g,"").slice(0,120);
    const details=String(body?.details||"").replace(/[<>]/g,"").slice(0,240);
    try{return json(await callPushBridge(env,{action:"admin-change",username:user.username,full_name:user.full_name,action_text:action,details}));}
    catch(error){return fail("Не удалось отправить уведомление администраторам: "+error.message,502);}
  }
  if (path === "/api/admin/notifications/broadcast" && request.method === "POST") {
    const body=await request.json().catch(()=>null);
    const title=String(body?.title||"").trim().slice(0,80),message=String(body?.message||"").trim().slice(0,180);
    let target;
    try{const parsed=new URL(String(body?.url||"./"),"https://gorogchudes12.github.io/gorodchudes3/");if(parsed.origin!=="https://gorogchudes12.github.io")throw new Error();target=parsed.href;}
    catch{return fail("Ссылка должна вести на сайт «Город ЧУДЕС».");}
    if(!title||!message)return fail("Заполните заголовок и текст уведомления.");
    try{
      const result=await callPushBridge(env,{action:"broadcast",title,message,url:target});
      const item={id:crypto.randomUUID(),title,message,url:target,sent:Number(result.sent)||0,failed:Number(result.failed)||0,removed:Number(result.removed)||0,created_at:new Date().toISOString()};
      try{await saveBroadcastHistory(env,item);}catch(error){console.error("Broadcast history save failed:",error.message);}
      return json({...result,history_item:item});
    }catch(error){return fail("Не удалось отправить рассылку: "+error.message,502);}
  }
  if (path === "/api/admin/migrate-storage-media" && request.method === "POST") {
    if(await rateLimited(request,env,"media-migration",5,3600))return fail("Повторный перенос можно запустить не чаще пяти раз в час.",429);
    try{return json(await migrateSupabaseMedia(env));}
    catch(error){return fail("Перенос старых фотографий не завершён: "+error.message,502);}
  }
  if (path === "/api/admin/delete-upload" && request.method === "POST") {
    const body = await request.json().catch(() => null);
    try { return await deleteUploadedFile(env, body?.path); }
    catch(e) { return fail("Удаление не удалось: " + e.message, 502); }
  }
  if (path === "/api/admin/upload" && request.method === "POST") {
    try { return await uploadFile(request,env); } catch(e) { return fail("Загрузка не удалась: "+e.message,502); }
  }
  if (path === "/api/ideas" && request.method === "POST") {
    if (await rateLimited(request,env,"idea-submit",5,3600)) return fail("Слишком много предложений за короткое время. Попробуйте позже.",429);
    const body = await request.json().catch(() => null);
    const name=String(body?.name||"").trim(), message=String(body?.message||"").trim(), category=String(body?.category||"school");
    if (!name || name.length>100 || !message || message.length>2000 || !["school","website"].includes(category)) return fail("Проверьте заполнение формы.");
    const id=crypto.randomUUID(), now=new Date().toISOString();
    const schoolClass=String(body?.school_class||"").slice(0,30);
    await env.DB.prepare("INSERT INTO ideas(id,name,school_class,category,message,status,created_at,updated_at) VALUES(?,?,?,?,?,'pending',?,?)")
      .bind(id,name,schoolClass,category,message,Math.floor(Date.now()/1000),Math.floor(Date.now()/1000)).run();
    let adminNotification={sent:0};
    try {
      adminNotification=await callPushBridge(env,{action:"idea-created",name,school_class:schoolClass,category,idea_id:id});
      if((adminNotification.sent||0)>0)await env.DB.prepare("UPDATE ideas SET notification_sent_at=? WHERE id=?").bind(Math.floor(Date.now()/1000),id).run();
    } catch(error) { console.warn("Admin idea push was not sent:",error.message); }
    return json({idea_id:id,created_at:now,admin_notified:(adminNotification.sent||0)>0},201);
  }
  if (path === "/api/ideas/approved" && request.method === "GET") {
    const rows=await env.DB.prepare("SELECT id,name,school_class,category,message,datetime(created_at,'unixepoch') AS created_at FROM ideas WHERE status='approved' ORDER BY created_at DESC LIMIT 60").all();
    return json(rows.results||[]);
  }
  if (path === "/api/admin/ideas" && request.method === "GET") {
    const rows=await env.DB.prepare("SELECT id,name,school_class,category,message,status,datetime(created_at,'unixepoch') AS created_at FROM ideas ORDER BY created_at DESC").all();
    return json(rows.results||[]);
  }
  const ideaMatch=path.match(/^\/api\/admin\/ideas\/([a-f0-9-]+)$/i);
  if (ideaMatch && request.method === "PATCH") {
    const body=await request.json().catch(()=>null), status=String(body?.status||"");
    if (!["approved","rejected"].includes(status)) return fail("Недопустимый статус.");
    const idea=await env.DB.prepare("SELECT id,name,status,author_notification_sent_at FROM ideas WHERE id=?").bind(ideaMatch[1]).first();
    if(!idea)return fail("Предложение не найдено.",404);
    await env.DB.prepare("UPDATE ideas SET status=?,updated_at=? WHERE id=?").bind(status,Math.floor(Date.now()/1000),ideaMatch[1]).run();
    let notification={sent:0};
    if(status==="approved"&&idea.status!=="approved"&&!idea.author_notification_sent_at){
      try{
        notification=await callPushBridge(env,{action:"idea-approved",idea_id:idea.id});
        if((notification.sent||0)>0)await env.DB.prepare("UPDATE ideas SET author_notification_sent_at=? WHERE id=?").bind(Math.floor(Date.now()/1000),idea.id).run();
      }catch(error){notification={sent:0,error:error.message};}
    }
    return json({ok:true,notification});
  }
  if (ideaMatch && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM ideas WHERE id=?").bind(ideaMatch[1]).run();
    return json({ok:true});
  }
  if (path === "/api/likes" && request.method === "GET") {
    const ids=(url.searchParams.get("story_ids")||"").split(",").map(x=>x.trim()).filter(Boolean).slice(0,100);
    const visitor=String(url.searchParams.get("visitor_id")||"").slice(0,128);
    const visitorHash=visitor?await sha256(visitor):"";
    if (!ids.length) return json({counts:{},liked:[]});
    const marks=ids.map(()=>"?").join(",");
    const rows=await env.DB.prepare("SELECT story_id,COUNT(*) AS count,SUM(CASE WHEN visitor_id=? THEN 1 ELSE 0 END) AS mine FROM story_likes WHERE story_id IN ("+marks+") GROUP BY story_id").bind(visitorHash,...ids).all();
    const counts={},liked=[];
    for (const row of (rows.results||[])) { counts[row.story_id]=row.count; if (row.mine) liked.push(row.story_id); }
    return json({counts,liked});
  }
  if (path === "/api/likes" && request.method === "POST") {
    if(await rateLimited(request,env,"story-like",60,3600))return fail("Слишком много попыток поставить лайк.",429);
    const body=await request.json().catch(()=>null), storyId=String(body?.story_id||""), visitor=String(body?.visitor_id||"");
    if (!storyId || !visitor || storyId.length>128 || visitor.length>128) return fail("Некорректный запрос.");
    const visitorHash=await sha256(visitor);
    const exists=await env.DB.prepare("SELECT 1 FROM story_likes WHERE story_id=? AND visitor_id=?").bind(storyId,visitorHash).first();
    if (exists) await env.DB.prepare("DELETE FROM story_likes WHERE story_id=? AND visitor_id=?").bind(storyId,visitorHash).run();
    else await env.DB.prepare("INSERT INTO story_likes(story_id,visitor_id,created_at) VALUES(?,?,?)").bind(storyId,visitorHash,Math.floor(Date.now()/1000)).run();
    return json({liked:!exists});
  }
  if (path === "/api/analytics/visit" && request.method === "POST") {
    if(await rateLimited(request,env,"analytics-visit",120,3600))return fail("Слишком много запросов аналитики.",429);
    const body=await request.json().catch(()=>null), visitor=String(body?.visitor_id||"").slice(0,128), page=String(body?.page_path||"/").slice(0,200);
    if (!visitor) return fail("visitor_id required");
    const visitorHash=await sha256(visitor);
    await env.DB.prepare("INSERT INTO site_visits(visitor_id,page_path,visited_at) VALUES(?,?,?)").bind(visitorHash,page,Math.floor(Date.now()/1000)).run();
    return json({ok:true});
  }
  if (path === "/api/admin/analytics" && request.method === "GET") {
    const since=Math.floor(Date.now()/1000)-30*86400;
    const sinceDay=new Date(since*1000).toISOString().slice(0,10);
    const [total,recent,sessions,daily,pages,legacyTotal,legacyRecent,legacyDaily,legacyPages]=await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS count FROM site_visits").first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM site_visits WHERE visited_at>=?").bind(since).first(),
      env.DB.prepare("SELECT COUNT(DISTINCT visitor_id) AS count FROM (SELECT visitor_id FROM site_visits WHERE visited_at>=? UNION SELECT visitor_hash AS visitor_id FROM legacy_site_visit_sessions WHERE last_seen_at>=?)").bind(since,since).first(),
      env.DB.prepare("SELECT date(visited_at,'unixepoch') AS day,COUNT(*) AS count FROM site_visits WHERE visited_at>=? GROUP BY day ORDER BY day DESC LIMIT 30").bind(since).all(),
      env.DB.prepare("SELECT page_path,COUNT(*) AS count FROM site_visits WHERE visited_at>=? GROUP BY page_path ORDER BY count DESC LIMIT 20").bind(since).all(),
      env.DB.prepare("SELECT COALESCE(SUM(views),0) AS count FROM legacy_site_visit_summary WHERE page_path='__all__'").first(),
      env.DB.prepare("SELECT COALESCE(SUM(views),0) AS count FROM legacy_site_visit_summary WHERE page_path='__all__' AND day>=?").bind(sinceDay).first(),
      env.DB.prepare("SELECT day,views AS count FROM legacy_site_visit_summary WHERE page_path='__all__' AND day>=? ORDER BY day DESC LIMIT 30").bind(sinceDay).all(),
      env.DB.prepare("SELECT page_path,SUM(views) AS count FROM legacy_site_visit_summary WHERE page_path<>'__all__' AND day>=? GROUP BY page_path ORDER BY count DESC LIMIT 20").bind(sinceDay).all()
    ]);
    const dailyMap=new Map();
    for(const row of legacyDaily.results||[])dailyMap.set(row.day,Number(row.count)||0);
    for(const row of daily.results||[])dailyMap.set(row.day,(dailyMap.get(row.day)||0)+(Number(row.count)||0));
    const pageMap=new Map();
    for(const row of legacyPages.results||[])pageMap.set(row.page_path,Number(row.count)||0);
    for(const row of pages.results||[])pageMap.set(row.page_path,(pageMap.get(row.page_path)||0)+(Number(row.count)||0));
    const combinedDaily=[...dailyMap.entries()].map(([day,count])=>({day,count})).sort((a,b)=>b.day.localeCompare(a.day)).slice(0,30);
    const combinedPages=[...pageMap.entries()].map(([page_path,count])=>({page_path,count})).sort((a,b)=>b.count-a.count).slice(0,20);
    return json({
      total:(total?.count||0)+(legacyTotal?.count||0),
      recent:(recent?.count||0)+(legacyRecent?.count||0),
      sessions:sessions?.count||0,
      daily:combinedDaily,
      pages:combinedPages
    });
  }
  return fail("Маршрут не найден.",404);
}
export default {
  async fetch(request,env) {
    try { return withCors(await handle(request,env),request,env); }
    catch(e) { return withCors(fail("Внутренняя ошибка API: "+e.message,500),request,env); }
  }
};
