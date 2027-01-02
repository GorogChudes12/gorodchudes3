import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-worker-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });
  try {
    const url = Deno.env.get("PROJECT_URL");
    const serviceKey = Deno.env.get("SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("Missing server configuration.");

    const body = await req.json();
    const ideaId = String(body.idea_id || "");
    const sub = body.subscription || {};
    const keys = sub.keys || {};
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ideaId)) {
      return new Response(JSON.stringify({ error: "Invalid idea id." }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
    }
    if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") ||
        typeof keys.p256dh !== "string" || typeof keys.auth !== "string" ||
        sub.endpoint.length > 2048 || keys.p256dh.length > 256 || keys.auth.length > 256) {
      return new Response(JSON.stringify({ error: "Invalid push subscription." }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
    }

    const adminClient = createClient(url, serviceKey);
    const workerSecret = Deno.env.get("WORKER_SHARED_SECRET") || "";
    const workerAuthorized = !!workerSecret && req.headers.get("x-worker-secret") === workerSecret;
    if (!workerAuthorized) {
      const { data: idea, error: ideaError } = await adminClient.from("idea_submissions").select("id,status").eq("id", ideaId).maybeSingle();
      if (ideaError) throw ideaError;
      if (!idea || idea.status !== "pending") return new Response(JSON.stringify({ error: "Idea not found or no longer pending." }), { status: 404, headers: { ...cors, "Content-Type": "application/json" } });
    }

    const { error } = await adminClient.from("idea_push_subscriptions").upsert({
      idea_id: ideaId,
      endpoint: sub.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
    }, { onConflict: "idea_id" });
    if (error) throw error;

    return new Response(JSON.stringify({ registered: true }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (error) {
    console.error("register-idea-push error:", error);
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Registration failed." }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});