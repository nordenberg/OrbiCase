// Composes one notification email from a person's pending notifications (pure: no I/O).
import { createI18n, INTL_LOCALE, isLocale, DEFAULT_LOCALE, type Locale } from "@orbicase/shared";

/** One row of notification_digest() (migration 0028). */
export type DigestRow = {
  id: string;
  case_id: string;
  case_title: string;
  kind: "message" | "assigned" | "invited";
  actor_name: string | null;
  preview: string | null;
  created_at: Date;
  address: string | null;
};

export type Email = { to: string; subject: string; text: string; html: string };

/** At most this many posts per case are quoted; the rest are counted. */
export const MAX_POSTS_PER_CASE = 5;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

type Line = { kind: "notice"; text: string } | { kind: "post"; who: string; text: string } | { kind: "more"; text: string };

/**
 * One email with everything new, grouped per case. Null when there is nothing to send
 * or nowhere to send it.
 */
export function composeDigest(
  rows: readonly DigestRow[],
  opts: { locale: string | null; appUrl: string; timeZone?: string },
): Email | null {
  const to = rows.find((r) => r.address)?.address;
  if (!rows.length || !to) return null;

  const locale: Locale = isLocale(opts.locale) ? opts.locale : DEFAULT_LOCALE;
  const { t } = createI18n(locale);
  const time = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    hour: "2-digit", minute: "2-digit", timeZone: opts.timeZone ?? "Europe/Stockholm",
  });
  const base = opts.appUrl.replace(/\/+$/, "");
  const actor = (r: DigestRow) => r.actor_name?.trim() || t("email.someone");

  // Group per case, in the order the rows come (notification_digest sorts them).
  const cases = new Map<string, { title: string; rows: DigestRow[] }>();
  for (const r of rows) {
    const c = cases.get(r.case_id) ?? { title: r.case_title, rows: [] };
    c.rows.push(r);
    cases.set(r.case_id, c);
  }

  const sections = [...cases].map(([caseId, c]) => {
    const lines: Line[] = [];
    for (const r of c.rows.filter((r) => r.kind !== "message")) {
      lines.push({ kind: "notice", text: t(r.kind === "assigned" ? "email.assigned" : "email.invited", { actor: actor(r) }) });
    }
    const posts = c.rows.filter((r) => r.kind === "message");
    // The latest posts, oldest first, so they read like the thread.
    for (const r of posts.slice(-MAX_POSTS_PER_CASE)) {
      lines.push({ kind: "post", who: t("email.wrote", { actor: actor(r), time: time.format(r.created_at) }), text: r.preview ?? "" });
    }
    if (posts.length > MAX_POSTS_PER_CASE) {
      lines.splice(lines.length - MAX_POSTS_PER_CASE, 0,
        { kind: "more", text: t("email.moreMessages", { count: posts.length - MAX_POSTS_PER_CASE }) });
    }
    return { title: c.title, url: `${base}/cases/${caseId}`, lines };
  });

  const only = rows.length === 1 ? rows[0] : undefined;
  const first = sections[0]!;
  const subject =
    only?.kind === "message" ? t("email.subjectMessage", { actor: actor(only), title: first.title })
    : sections.length === 1 ? t("email.subjectOne", { title: first.title })
    : t("email.subjectMany", { count: sections.length });

  const settingsUrl = `${base}/settings`;

  const text = [
    ...sections.flatMap((s) => [
      s.title,
      ...s.lines.map((l) => (l.kind === "post" ? `${l.who}\n  ${l.text.replace(/\n/g, "\n  ")}` : l.text)),
      `${t("email.open")}: ${s.url}`,
      "",
    ]),
    "—",
    t("email.footer"),
    `${t("email.settings")}: ${settingsUrl}`,
  ].join("\n");

  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#18181b">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
${sections.map((s) => `<div style="background:#fff;border:1px solid #e4e4e7;border-radius:8px;margin-bottom:16px">
<div style="padding:12px 16px;border-bottom:1px solid #e4e4e7;font-weight:600">${escapeHtml(s.title)}</div>
<div style="padding:12px 16px;font-size:14px;line-height:1.5">
${s.lines.map((l) => l.kind === "post"
    ? `<p style="margin:0 0 4px;color:#71717a;font-size:12px">${escapeHtml(l.who)}</p><p style="margin:0 0 12px;white-space:pre-wrap">${escapeHtml(l.text)}</p>`
    : `<p style="margin:0 0 12px${l.kind === "more" ? ";color:#71717a" : ""}">${escapeHtml(l.text)}</p>`).join("\n")}
<a href="${escapeHtml(s.url)}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;padding:8px 14px;border-radius:6px;font-size:14px">${escapeHtml(t("email.open"))}</a>
</div></div>`).join("\n")}
<p style="font-size:12px;color:#71717a">${escapeHtml(t("email.footer"))}<br><a href="${escapeHtml(settingsUrl)}" style="color:#71717a">${escapeHtml(t("email.settings"))}</a></p>
</div></body></html>`;

  return { to, subject, text, html };
}
