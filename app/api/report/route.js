// The weekly report for /report: ?week=YYYY-MM-DD (any day of the week; default this week).
// Behind the site passcode like every other route. Worked out in code from this app's own tables
// (lib/report.js): no model call, and nothing is read from or written to ClickUp, so it costs nothing.
import { getSql } from "../../../lib/db";
import { ensureTables } from "../../../lib/sync";
import { weeklyReport } from "../../../lib/report";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const sql = getSql();
  if (!sql) return Response.json({ ok: false, problem: "DATABASE_URL is not set in Vercel." });
  const w = new URL(req.url).searchParams.get("week");
  const week = w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? `${w}T12:00:00Z` : new Date();
  try {
    await ensureTables(sql);
    const rows = await sql.query(`select task_id, task_name, task_url, fm, store, job, status, quote_hash, answer, quote, ok, checked_at,
      field_written_at, now_hash, now_t2_hours, followed_at from auto_checks`);
    const versions = await sql.query(`select task_id, quote_hash, line, t2_hours, status, checked_at from check_versions order by checked_at`);
    return Response.json({ ok: true, ...weeklyReport({ rows, versions, week }) });
  } catch (e) {
    return Response.json({ ok: false, problem: `Could not build the report: ${String(e?.message || e).slice(0, 200)}` });
  }
}
