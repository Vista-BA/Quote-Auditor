// The weekly report (/report): what the tool did in one week, worked out in code from this app's
// own tables (auto_checks, check_versions). No model call, nothing read from or written to ClickUp,
// so opening it costs nothing. Weeks run Monday to Sunday, UTC.
import { crewCheckLine } from "./fieldline.js";
import { secondTechHours } from "./answer.js";
import { verdictOf } from "./clients.js";
import { outcomeOf } from "./impact.js";
import { completenessOf, duplicatesOf } from "./audit.js";

const DAY = 86400000;
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null);
const round1 = (n) => Math.round(n * 10) / 10;

// The Monday (UTC) of the week holding `d`, as YYYY-MM-DD.
export function weekOf(d) {
  const t = new Date(d);
  const day = (t.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - day)).toISOString().slice(0, 10);
}
const inWeek = (at, start) => { const t = new Date(at).getTime(), s = new Date(`${start}T00:00:00Z`).getTime(); return t >= s && t < s + 7 * DAY; };

// Every check made, one per quote version: the stored versions, plus a latest check made before
// versions were kept (Nov 13).
export function checksOf(rows, versions) {
  const out = versions.map((v) => ({ task_id: v.task_id, hash: v.quote_hash, verdict: verdictOf(v.line), t2: Number(v.t2_hours) || 0, at: v.checked_at }));
  const have = new Set(out.map((c) => `${c.task_id}|${c.hash}`));
  for (const r of rows) {
    if (!r.ok || !r.answer || have.has(`${r.task_id}|${r.quote_hash}`)) continue;
    out.push({ task_id: r.task_id, hash: r.quote_hash, verdict: verdictOf(crewCheckLine(r.answer, r.quote)), t2: secondTechHours(r.quote) || 0, at: r.checked_at });
  }
  return out;
}

export const VERDICTS = ["NO REASON", "ASK FIRST", "OSHA", "OK SAFETY", "OK TWO-PERSON", "ONE TECH"];

export function weeklyReport({ rows, versions, week, weeksBack = 8 }) {
  const start = weekOf(week || new Date());
  const checks = checksOf(rows, versions);
  const byTask = new Map(rows.map((r) => [r.task_id, r]));
  const wk = checks.filter((c) => inWeek(c.at, start));

  const verdicts = Object.fromEntries(VERDICTS.map((v) => [v, 0]));
  let other = 0;
  for (const c of wk) c.verdict in verdicts ? verdicts[c.verdict]++ : other++;
  const red = wk.filter((c) => c.verdict === "NO REASON");
  const withT2 = wk.filter((c) => c.t2 > 0).length;

  // Fixed this week: flagged NO REASON at some point, and the change that fixed it is this week.
  const fixed = [];
  for (const r of rows) {
    if (!r.ok || !r.answer) continue;
    const o = outcomeOf(r, versions);
    if (!o.fixed) continue;
    const last = o.versions[o.versions.length - 1];
    const at = o.unchecked_change ? r.followed_at : last?.at;
    if (at && inWeek(at, start)) fixed.push({ task_id: r.task_id, task_name: r.task_name, task_url: r.task_url || null, fm: r.fm || null, how: o.how, hours_cut: o.hours_cut });
  }

  // By client (the FM), for the quotes checked this week.
  const clients = new Map();
  for (const c of wk) {
    const fm = byTask.get(c.task_id)?.fm || "(no client)";
    const k = clients.get(fm) || { client: fm, checked: 0, no_reason: 0, t2_hours_flagged: 0 };
    k.checked++;
    if (c.verdict === "NO REASON") { k.no_reason++; k.t2_hours_flagged += c.t2; }
    clients.set(fm, k);
  }
  const topClients = [...clients.values()].map((k) => ({ ...k, t2_hours_flagged: round1(k.t2_hours_flagged), no_reason_share: pct(k.no_reason, k.checked) }))
    .sort((a, b) => b.checked - a.checked || a.client.localeCompare(b.client)).slice(0, 10);

  // Quotes checked this week: the latest stored row for each, for the incomplete and duplicate lists.
  const ids = new Set(wk.map((c) => c.task_id));
  const weekRows = rows.filter((r) => ids.has(r.task_id));
  const incomplete = weekRows.map((r) => ({ r, c: completenessOf(r.quote) })).filter((x) => !x.c.complete)
    .map(({ r, c }) => ({ task_id: r.task_id, task_name: r.task_name, task_url: r.task_url || null, missing: c.missing }));
  const dupes = duplicatesOf(rows.filter((r) => r.store));
  const duplicates = weekRows.filter((r) => dupes[r.task_id]).map((r) => ({ task_id: r.task_id, task_name: r.task_name, task_url: r.task_url || null, with: dupes[r.task_id].map((d) => d.task_name) }));

  const fieldsWritten = rows.filter((r) => r.field_written_at && inWeek(r.field_written_at, start)).length;

  // The weeks before, for the trend: checks and the NO REASON share.
  const trend = [];
  for (let i = weeksBack - 1; i >= 0; i--) {
    const s = new Date(new Date(`${start}T00:00:00Z`).getTime() - i * 7 * DAY).toISOString().slice(0, 10);
    const w = checks.filter((c) => inWeek(c.at, s));
    const nr = w.filter((c) => c.verdict === "NO REASON").length;
    trend.push({ week: s, checked: w.length, no_reason: nr, no_reason_share: pct(nr, w.length) });
  }
  const first = checks.reduce((m, c) => (!m || c.at < m ? c.at : m), null);

  return {
    week: start,
    week_end: new Date(new Date(`${start}T00:00:00Z`).getTime() + 6 * DAY).toISOString().slice(0, 10),
    first_week: first ? weekOf(first) : null,
    totals: {
      checks: wk.length, quotes: ids.size, with_t2: withT2,
      no_reason: red.length, no_reason_share: pct(red.length, withT2),
      t2_hours_flagged: round1(red.reduce((n, c) => n + c.t2, 0)),
      fixed: fixed.length, hours_cut: round1(fixed.reduce((n, f) => n + f.hours_cut, 0)),
      fields_written: fieldsWritten, incomplete: incomplete.length, duplicates: duplicates.length,
    },
    verdicts: { ...verdicts, other },
    clients: topClients, fixed, incomplete, duplicates, trend,
    no_reason_quotes: red.map((c) => { const r = byTask.get(c.task_id) || {}; return { task_id: c.task_id, task_name: r.task_name, task_url: r.task_url || null, fm: r.fm || null, t2: c.t2 }; }),
  };
}
