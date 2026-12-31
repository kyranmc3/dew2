// Sends the "Did you go?" emails that are due. The database calls this each morning. See
// supabase/migrations for the schedule and for which events are due.
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { buildEmail, type Due } from "./email.ts";

// Without a domain of your own, Resend only delivers to the address that owns the account.
const FROM = Deno.env.get("EMAIL_FROM") ?? "dew <onboarding@resend.dev>";

const db = createClient(Deno.env.get("SUPABASE_URL")!, JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!)["default"], { auth: { persistSession: false } });

// Tries twice with the same key. If the first try got through but its reply was lost, Resend
// recognizes the key and doesn't send a second copy.
async function send(due: Due, appUrl: string, idempotencyKey: string) {
  try {
    await post(due, appUrl, idempotencyKey);
  } catch (reason) {
    console.error(reason);
    await new Promise((done) => setTimeout(done, 2000));
    await post(due, appUrl, idempotencyKey);
  }
}

async function post(due: Due, appUrl: string, idempotencyKey: string) {
  const { subject, html, text } = buildEmail(due, appUrl);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ from: FROM, to: [due.email], subject, html, text }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Resend said ${response.status}: ${(await response.text()).slice(0, 300)}`);
}

Deno.serve(async (request) => {
  // Anyone can reach this address, so only the database's own key gets any further.
  const { data: allowed } = await db.rpc("is_went_email_key", { candidate: request.headers.get("x-job-key") ?? "" });
  if (allowed !== true) return Response.json({ error: "Not allowed" }, { status: 401 });
  if (!Deno.env.get("RESEND_API_KEY")) return Response.json({ error: "RESEND_API_KEY isn't set" }, { status: 503 });

  const { app_url: appUrl, test_event: testEvent } = await request.json();
  const { data, error } = await db.rpc("went_emails_due", testEvent ? { test_event: testEvent } : {});
  if (error) return Response.json({ error: error.message }, { status: 500 });

  let sent = 0;
  const failed: string[] = [];
  for (const due of data as Due[]) {
    if (due.email.endsWith("@example.com")) continue; // the browser test's temporary accounts
    try {
      if (testEvent) {
        await send(due, appUrl, crypto.randomUUID());
      } else {
        // Recorded before sending, so two runs at once can't both send it. Taken back if it
        // fails, so the next morning tries again.
        const rows = due.events.map((e) => ({ user_id: due.user_id, event_id: e.id }));
        const claim = await db.from("went_emails").insert(rows);
        if (claim.error) throw new Error(claim.error.message);
        try {
          await send(due, appUrl, `went/${due.days_ago}/${due.user_id}/${due.events.map((e) => e.id).join("+")}`.slice(0, 256));
        } catch (reason) {
          await db.from("went_emails").delete().eq("user_id", due.user_id).in("event_id", rows.map((r) => r.event_id));
          throw reason;
        }
      }
      sent++;
    } catch (reason) {
      console.error(reason);
      failed.push(String(reason));
    }
  }
  return Response.json({ sent, failed }, { status: failed.length ? 502 : 200 });
});
