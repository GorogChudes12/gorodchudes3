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
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function vapidKeys(publicKey: string, privateKey: string) {
  const pub = decodeBase64Url(publicKey), priv = decodeBase64Url(privateKey);
  if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32) throw new Error("Invalid VAPID keys.");
  return await webpush.importVapidKeys({
    publicKey: { kty:"EC", crv:"P-256", x:encodeBase64Url(pub.slice(1,33)), y:encodeBase64Url(pub.slice(33,65)), ext:true, key_ops:["verify"] },
    privateKey: { kty:"EC", crv:"P-256", x:encodeBase64Url(pub.slice(1,33)), y:encodeBase64Url(pub.slice(33,65)), d:encodeBase64Url(priv), ext:true, key_ops:["sign"] },
  });
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers:cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status:405, headers:cors });
  try {
    const url = Deno.env.get("PROJECT_URL"), serviceKey = Deno.env.get("SERVICE_ROLE_KEY");
    const subject = Deno.env.get("VAPID_SUBJECT"), publicKey = Deno.env.get("VAPID_PUBLIC_KEY"), privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    if (!url || !serviceKey || !subject || !publicKey || !privateKey) throw new Error("Notification secrets are not configured.");
    const client = createClient(url, serviceKey);
    const workerSecret = Deno.env.get("WORKER_SHARED_SECRET") || "";
    const workerAuthorized = !!workerSecret && req.headers.get("x-worker-secret") === workerSecret;
    let actorId = "", profileName = "Администратор", body: any, log: any = null;
    if (workerAuthorized) {
      body = await req.json();
      actorId = String(body.actor_user_id || "");
      profileName = String(body.full_name || "Администратор").replace(/[<>]/g, "").slice(0, 100);
      if (!/^[0-9a-f-]{36}$/i.test(actorId)) return new Response("Invalid actor", { status: 400, headers: cors });
    } else {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
      if (!token) return new Response("Unauthorized", {status:401,headers:cors});
      const {data:{user},error:userError} = await client.auth.getUser(token);
      if (userError || !user) return new Response("Unauthorized", {status:401,headers:cors});
      const {data:admin,error:adminError} = await client.from("admin_users").select("user_id").eq("user_id",user.id).maybeSingle();
      if (adminError) throw adminError;
      if (!admin) return new Response("Forbidden", {status:403,headers:cors});
      const {data:profile,error:profileError} = await client.from("admin_profiles").select("full_name").eq("user_id",user.id).single();
      if (profileError) throw profileError;
      actorId = user.id;
      profileName = profile.full_name || "Администратор";
      body = await req.json();
    }
    const action = String(body.action || "изменил данные сайта").replace(/[<>]/g,"").slice(0,120);
    const details = String(body.details || "").replace(/[<>]/g,"").slice(0,240);
    if (!workerAuthorized) {
      const {data:logRow,error:logError} = await client.from("admin_activity_log").insert({
        actor_user_id:actorId, action, details
      }).select("id").single();
      if (logError) throw logError;
      log = logRow;
    }
    const {data:subs,error:subsError} = await client.from("admin_push_subscriptions")
      .select("admin_user_id,endpoint,p256dh,auth").neq("admin_user_id",actorId);
    if (subsError) throw subsError;
    let sent = 0, failed = 0;
    if (subs?.length) {
      const keys = await vapidKeys(publicKey,privateKey);
      const server = await webpush.ApplicationServer.new({contactInformation:subject,vapidKeys:keys});
      await Promise.all(subs.map(async sub => {
        try {
          const subscriber = server.subscribe({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}});
          await subscriber.pushTextMessage(JSON.stringify({
            title:"Изменение на сайте «Город ЧУДЕС»",
            body:"Администратор " + profileName + ": " + action + (details ? " · " + details : ""),
            url:"https://gorogchudes12.github.io/gorodchudes3/admin.html"
          }),{ttl:86400,urgency:webpush.Urgency.High});
          sent++;
        } catch (error) {
          failed++;
          if (error instanceof webpush.PushMessageError && error.isGone()) {
            await client.from("admin_push_subscriptions").delete().eq("endpoint",sub.endpoint);
          }
          console.error("Admin push failed:",error instanceof Error?error.message:String(error));
        }
      }));
    }
    return new Response(JSON.stringify({logged:!workerAuthorized,sent,failed,log_id:log?.id||null}),{headers:{...cors,"Content-Type":"application/json"}});
  } catch (error) {
    console.error("notify-admin-change error:",error);
    return new Response(JSON.stringify({error:"Could not record or send admin activity."}),{status:500,headers:{...cors,"Content-Type":"application/json"}});
  }
});