import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-worker-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function createVapidKeyPair(publicKey: string, privateKey: string) {
  const rawPublic = decodeBase64Url(publicKey);
  const rawPrivate = decodeBase64Url(privateKey);
  if (rawPublic.length !== 65 || rawPublic[0] !== 4 || rawPrivate.length !== 32) throw new Error("Invalid VAPID key format.");
  const x = encodeBase64Url(rawPublic.slice(1, 33));
  const y = encodeBase64Url(rawPublic.slice(33, 65));
  const d = encodeBase64Url(rawPrivate);
  return await webpush.importVapidKeys({
    publicKey: { kty: "EC", crv: "P-256", x, y, ext: true, key_ops: ["verify"] },
    privateKey: { kty: "EC", crv: "P-256", x, y, d, ext: true, key_ops: ["sign"] },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });
  try {
    const url = Deno.env.get("PROJECT_URL");
    const serviceKey = Deno.env.get("SERVICE_ROLE_KEY");
    const vapidSubject = Deno.env.get("VAPID_SUBJECT");
    const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    if (!url || !serviceKey || !vapidSubject || !vapidPublicKey || !vapidPrivateKey) throw new Error("Missing Edge Function secrets.");

    const adminClient = createClient(url, serviceKey);
    const workerSecret = Deno.env.get("WORKER_SHARED_SECRET") || "";
    const workerAuthorized = !!workerSecret && req.headers.get("x-worker-secret") === workerSecret;
    if (!workerAuthorized) {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
      if (!token) return new Response("Unauthorized", { status: 401, headers: cors });
      const { data: { user }, error: userError } = await adminClient.auth.getUser(token);
      if (userError || !user) return new Response("Unauthorized", { status: 401, headers: cors });
      const { data: admin, error: adminError } = await adminClient.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
      if (adminError) throw adminError;
      if (!admin) return new Response("Forbidden", { status: 403, headers: cors });
    }

    const body = await req.json();
    const ideaId = String(body.idea_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ideaId)) {
      return new Response(JSON.stringify({ error: "Invalid idea id." }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
    }
    if (!workerAuthorized) {
      const { data: idea, error: ideaError } = await adminClient.from("idea_submissions")
        .select("id,status,author_notification_sent_at").eq("id", ideaId).maybeSingle();
      if (ideaError) throw ideaError;
      if (!idea || idea.status !== "approved") return new Response(JSON.stringify({ error: "Idea is not approved." }), { status: 409, headers: { ...cors, "Content-Type": "application/json" } });
      if (idea.author_notification_sent_at) return new Response(JSON.stringify({ sent: 0, duplicate: true }), { headers: { ...cors, "Content-Type": "application/json" } });
    }
    const { data: sub, error: subError } = await adminClient.from("idea_push_subscriptions")
      .select("endpoint,p256dh,auth").eq("idea_id", ideaId).maybeSingle();
    if (subError) throw subError;
    if (!sub) return new Response(JSON.stringify({ sent: 0, subscribed: false, message: "No author subscription." }), { headers: { ...cors, "Content-Type": "application/json" } });

    if (!workerAuthorized) {
      const { data: claimed, error: claimError } = await adminClient.from("idea_submissions")
        .update({ author_notification_sent_at: new Date().toISOString() })
        .eq("id", ideaId).is("author_notification_sent_at", null).select("id").maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) return new Response(JSON.stringify({ sent: 0, duplicate: true }), { headers: { ...cors, "Content-Type": "application/json" } });
    }

    try {
      const vapidKeys = await createVapidKeyPair(vapidPublicKey, vapidPrivateKey);
      const appServer = await webpush.ApplicationServer.new({ contactInformation: vapidSubject, vapidKeys });
      const subscriber = appServer.subscribe({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } });
      await subscriber.pushTextMessage(JSON.stringify({
        title: "Твою идею одобрили!",
        body: "Команда «Город ЧУДЕС» опубликовала твоё предложение в ленте идей.",
        url: "https://gorogchudes12.github.io/gorodchudes3/ideas.html"
      }), { ttl: 86400, urgency: webpush.Urgency.High });
      return new Response(JSON.stringify({ sent: 1 }), { headers: { ...cors, "Content-Type": "application/json" } });
    } catch (pushError) {
      if (!workerAuthorized) await adminClient.from("idea_submissions").update({ author_notification_sent_at: null }).eq("id", ideaId);
      if (pushError instanceof webpush.PushMessageError && pushError.isGone()) {
        await adminClient.from("idea_push_subscriptions").delete().eq("idea_id", ideaId);
      }
      throw pushError;
    }
  } catch (error) {
    console.error("send-idea-approval error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Push failed." }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});