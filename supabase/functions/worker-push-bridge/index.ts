import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const encoder = new TextEncoder();
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

function fromHex(value: string): Uint8Array | null {
  if (!/^[a-f0-9]{64}$/i.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
}
function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}
function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function createVapidKeys(publicKey: string, privateKey: string) {
  const rawPublic = decodeBase64Url(publicKey);
  const rawPrivate = decodeBase64Url(privateKey);
  if (rawPublic.length !== 65 || rawPublic[0] !== 4 || rawPrivate.length !== 32) throw new Error("Invalid VAPID key format.");
  return await webpush.importVapidKeys({
    publicKey: { kty: "EC", crv: "P-256", x: encodeBase64Url(rawPublic.slice(1, 33)), y: encodeBase64Url(rawPublic.slice(33, 65)), ext: true, key_ops: ["verify"] },
    privateKey: { kty: "EC", crv: "P-256", x: encodeBase64Url(rawPublic.slice(1, 33)), y: encodeBase64Url(rawPublic.slice(33, 65)), d: encodeBase64Url(rawPrivate), ext: true, key_ops: ["sign"] }
  });
}
function validateSubscription(sub: any) {
  const keys = sub?.keys || {};
  if (typeof sub?.endpoint !== "string" || !sub.endpoint.startsWith("https://") || sub.endpoint.length > 2048 ||
      typeof keys.p256dh !== "string" || keys.p256dh.length > 256 ||
      typeof keys.auth !== "string" || keys.auth.length > 256) throw new Error("Invalid push subscription.");
  return { endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth };
}
async function deliver(client: any, rows: any[], payload: Record<string, unknown>, table: string, keyName = "endpoint", keyValue?: string) {
  if (!rows.length) return { sent: 0, failed: 0, removed: 0 };
  const subject = Deno.env.get("VAPID_SUBJECT");
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!subject || !publicKey || !privateKey) throw new Error("Push delivery is not configured.");
  const keys = await createVapidKeys(publicKey, privateKey);
  const server = await webpush.ApplicationServer.new({ contactInformation: subject, vapidKeys: keys });
  const stale: string[] = [];
  let sent = 0, failed = 0;
  await Promise.all(rows.map(async row => {
    try {
      const subscriber = server.subscribe({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } });
      await subscriber.pushTextMessage(JSON.stringify(payload), { ttl: 86400, urgency: webpush.Urgency.High });
      sent++;
    } catch (error) {
      failed++;
      if (error instanceof webpush.PushMessageError && error.isGone()) stale.push(row.endpoint);
      console.error("Push delivery failed:", error instanceof Error ? error.message : String(error));
    }
  }));
  let removed = 0;
  if (stale.length) {
    let query = client.from(table).delete().in("endpoint", stale);
    if (keyValue) query = query.eq(keyName, keyValue);
    const { error } = await query;
    if (error) console.error("Could not remove expired subscriptions:", error.message);
    else removed = stale.length;
  }
  return { sent, failed, removed };
}

Deno.serve(async request => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const secret = Deno.env.get("PUSH_BRIDGE_SECRET");
    const projectUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!secret || !projectUrl || !serviceKey) return json({ error: "Push bridge is not configured." }, 503);

    const rawBody = await request.text();
    const timestamp = request.headers.get("x-gorod-timestamp") || "";
    const nonce = request.headers.get("x-gorod-nonce") || "";
    const signature = fromHex(request.headers.get("x-gorod-signature") || "");
    const seconds = Number(timestamp);
    if (!Number.isInteger(seconds) || Math.abs(Math.floor(Date.now() / 1000) - seconds) > 300 ||
        !/^[a-f0-9]{64}$/i.test(nonce) || !signature) return json({ error: "Unauthorized." }, 401);

    const hmacKey = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", hmacKey, signature, encoder.encode(timestamp + "." + nonce + "." + rawBody));
    if (!valid) return json({ error: "Unauthorized." }, 401);

    const client = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: nonceError } = await client.from("push_bridge_nonces").insert({ nonce });
    if (nonceError) {
      if (nonceError.code === "23505") return json({ error: "Request already used." }, 409);
      throw nonceError;
    }
    await client.from("push_bridge_nonces").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString());

    const body = JSON.parse(rawBody);
    const action = String(body.action || "");
    if (action === "register-admin") {
      const username = String(body.username || "").trim();
      const sub = validateSubscription(body.subscription);
      const { data: profile, error: profileError } = await client.from("admin_profiles").select("user_id").eq("username", username).maybeSingle();
      if (profileError) throw profileError;
      if (!profile) return json({ error: "Admin profile not found." }, 404);
      const { error } = await client.from("admin_push_subscriptions").upsert({ admin_user_id: profile.user_id, ...sub }, { onConflict: "endpoint" });
      if (error) throw error;
      return json({ registered: true });
    }

    if (action === "register-idea") {
      const ideaId = String(body.idea_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ideaId)) return json({ error: "Invalid idea id." }, 400);
      const sub = validateSubscription(body.subscription);
      const { error } = await client.from("idea_push_subscriptions").upsert({ idea_id: ideaId, ...sub }, { onConflict: "idea_id" });
      if (error) throw error;
      return json({ registered: true });
    }

    if (action === "idea-created") {
      const name = String(body.name || "Посетитель").slice(0, 100);
      const schoolClass = String(body.school_class || "").slice(0, 30);
      const category = body.category === "website" ? "Идея для сайта" : "Идея для школы";
      const { data: subs, error } = await client.from("admin_push_subscriptions").select("endpoint,p256dh,auth");
      if (error) throw error;
      const result = await deliver(client, subs || [], {
        title: "Новая идея — «Город ЧУДЕС»",
        body: name + (schoolClass ? " · " + schoolClass : "") + " · " + category,
        url: "https://gorogchudes12.github.io/gorodchudes3/admin.html"
      }, "admin_push_subscriptions");
      return json(result);
    }

    if (action === "idea-approved") {
      const ideaId = String(body.idea_id || "");
      const { data: sub, error } = await client.from("idea_push_subscriptions").select("endpoint,p256dh,auth").eq("idea_id", ideaId).maybeSingle();
      if (error) throw error;
      if (!sub) return json({ sent: 0, failed: 0, removed: 0, subscribed: false });
      const result = await deliver(client, [sub], {
        title: "Твою идею одобрили!",
        body: "Команда «Город ЧУДЕС» опубликовала твоё предложение в ленте идей.",
        url: "https://gorogchudes12.github.io/gorodchudes3/ideas.html"
      }, "idea_push_subscriptions", "idea_id", ideaId);
      return json({ ...result, subscribed: true });
    }

    if (action === "admin-change") {
      const username = String(body.username || "").trim();
      const actionText = String(body.action_text || "изменил данные сайта").replace(/[<>]/g, "").slice(0, 120);
      const details = String(body.details || "").replace(/[<>]/g, "").slice(0, 240);
      const { data: profile, error: profileError } = await client.from("admin_profiles").select("user_id,full_name").eq("username", username).maybeSingle();
      if (profileError) throw profileError;
      if (!profile) return json({ error: "Admin profile not found." }, 404);
      const { error: logError } = await client.from("admin_activity_log").insert({ actor_user_id: profile.user_id, action: actionText, details });
      if (logError) throw logError;
      const { data: subs, error } = await client.from("admin_push_subscriptions").select("endpoint,p256dh,auth").neq("admin_user_id", profile.user_id);
      if (error) throw error;
      const result = await deliver(client, subs || [], {
        title: "Изменение на сайте «Город ЧУДЕС»",
        body: "Администратор " + profile.full_name + ": " + actionText + (details ? " · " + details : ""),
        url: "https://gorogchudes12.github.io/gorodchudes3/admin.html"
      }, "admin_push_subscriptions");
      return json({ ...result, logged: true });
    }

    if (action === "broadcast") {
      const title = String(body.title || "Город ЧУДЕС").slice(0, 80);
      const message = String(body.message || "На сайте появились обновления.").slice(0, 180);
      const target = new URL(String(body.url || "./"), "https://gorogchudes12.github.io/gorodchudes3/");
      if (target.origin !== "https://gorogchudes12.github.io") return json({ error: "Invalid notification URL." }, 400);
      const { data: subs, error } = await client.from("push_subscriptions").select("endpoint,p256dh,auth");
      if (error) throw error;
      const result = await deliver(client, subs || [], { id: crypto.randomUUID(), title, body: message, url: target.href }, "push_subscriptions");
      return json(result);
    }

    return json({ error: "Unknown bridge action." }, 400);
  } catch (error) {
    console.error("worker-push-bridge error:", error);
    return json({ error: "Push bridge request failed." }, 500);
  }
});