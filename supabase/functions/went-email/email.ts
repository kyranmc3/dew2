// The "Did you go?" email. This file has no imports, so the function and the tests can both
// use it as it is.

export type EmailEvent = {
  id: string;
  name: string;
  start_time: string | null; // "19:00:00", in New York
  end_time: string | null;
  place: string;
  poster: string | null;
};

// One person's events on one day.
export type Due = { user_id: string; email: string; event_date: string; days_ago: number; events: EmailEvent[] };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const weekday = (date: string) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

const time12 = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
};

// "Thu, Jan 7, 6:00–9:00 PM", the way dew writes it.
export function when(date: string, e: Pick<EmailEvent, "start_time" | "end_time">) {
  const day = new Date(`${date}T00:00:00Z`);
  const start = e.start_time && time12(e.start_time);
  const end = e.end_time && time12(e.end_time);
  const time = !start ? "" : !end ? start : `${start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start}–${end}`;
  return [weekday(date).slice(0, 3), `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}`, time].filter(Boolean).join(", ");
}

// A long name loses its subtitle, so the subject fits on a phone.
const shortName = (name: string) => (name.length > 40 ? name.split(": ")[0] : name).replace(/[?!.\s]+$/, "");

// Names the event, because Gmail groups emails that share a subject.
export function subject({ event_date, events }: Pick<Due, "event_date" | "events">) {
  if (events.length > 2) return `How were your ${events.length} events on ${weekday(event_date)}?`;
  return `How ${events.length === 1 ? "was" : "were"} ${events.map((e) => shortName(e.name)).join(" and ")}?`;
}

export const answerUrl = (appUrl: string, eventId: string, answer: "yes" | "no") => `${appUrl}/went/${encodeURIComponent(eventId)}?answer=${answer}`;

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = `font-family:Nunito,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#2A2028;`;
// Resend's shared address sends links through a click tracker, which some networks block.
// It delivers through Amazon SES, where ses:no-track leaves a link as it is.
const button = (href: string, label: string) =>
  `<td width="50%" style="padding:0 4px;"><a ses:no-track href="${esc(href)}" style="${FONT}display:block;padding:15px 6px;border:1px solid #C9C1B8;border-radius:8px;background:#F6F1E8;font-size:16px;line-height:20px;font-weight:700;text-align:center;text-decoration:none;">${label}</a></td>`;

// Tables and inline styles, because that's what email apps understand. It still reads well
// with images turned off.
const eventBlock = (due: Due, e: EmailEvent, appUrl: string) => `
<tr><td style="padding:20px 20px 0;">
  ${e.poster ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="background:#F1E9DA;border-radius:10px;padding:10px;"><img src="${esc(e.poster)}" alt="" style="display:block;width:auto;height:auto;max-width:100%;max-height:220px;border:0;border-radius:6px;"></td></tr></table>` : ""}
  <p style="${FONT}margin:${e.poster ? 14 : 0}px 0 2px;font-size:17px;line-height:23px;font-weight:800;">${esc(e.name)}</p>
  <p style="${FONT}margin:0 0 14px;font-size:14px;line-height:20px;color:#6E646B;">${esc(when(due.event_date, e))}${e.place ? `<br>${esc(e.place)}` : ""}</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${button(answerUrl(appUrl, e.id, "yes"), "I went")}${button(answerUrl(appUrl, e.id, "no"), "Didn&#39;t make it")}</tr></table>
</td></tr>`;

export function buildEmail(due: Due, appUrl: string) {
  const title = subject(due);
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F8F2E6;">
<div style="display:none;max-height:0;overflow:hidden;">Did you go? One tap is enough.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F2E6;"><tr><td align="center" style="padding:20px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFCF6;border-radius:12px;">
<tr><td style="padding:22px 20px 0;"><h1 style="${FONT}font-family:'Baloo 2',Nunito,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;margin:0;font-size:28px;line-height:34px;font-weight:700;">Did you go?</h1></td></tr>${due.events.map((e) => eventBlock(due, e, appUrl)).join("")}
<tr><td style="padding:20px;"><p style="${FONT}margin:0;font-size:13px;line-height:18px;color:#6E646B;">You&#39;re getting this because you committed to ${due.events.length === 1 ? "this event" : "these events"} in dew.</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    "Did you go?",
    ...due.events.map((e) => [e.name, when(due.event_date, e), e.place, `I went: ${answerUrl(appUrl, e.id, "yes")}`, `Didn't make it: ${answerUrl(appUrl, e.id, "no")}`].filter(Boolean).join("\n")),
  ].join("\n\n");
  return { subject: title, html, text };
}
