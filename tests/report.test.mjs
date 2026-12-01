// The weekly report (lib/report.js), with the tables faked. No network, no credit:
//   node tests/report.test.mjs
import { weekOf, weeklyReport, checksOf } from "../lib/report.js";

let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; if (!ok) console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };

eq("a Wednesday belongs to the Monday before", weekOf("2026-11-26T15:00:00Z"), "2026-11-23");
eq("a Monday is its own week", weekOf("2026-11-30T00:00:00Z"), "2026-11-30");
eq("a Sunday night belongs to the week before", weekOf("2026-11-29T23:59:00Z"), "2026-11-23");

const RED = "This quote doesn't show a reason for a second tech.\nOSHA: No | Safety: No | Two-person step: No";
const Q = (t2, extra = "") => `Tech reported: door drags\nRequired is to: rehang door\n4 hours labor Tech 1\n${t2} hours labor Tech 2\nGrand Total $[removed]${extra}`;
const row = (id, o = {}) => ({ task_id: id, task_name: `WO ${id}`, task_url: null, fm: o.fm || "EMCOR", ok: true, answer: o.answer || RED, quote: o.quote || Q(4), quote_hash: o.hash || `h-${id}`, checked_at: o.at || "2026-11-25T11:00:00Z", field_written_at: o.fw || null, store: o.store || null, now_hash: null, now_t2_hours: null, followed_at: null });
const v = (id, line, t2, at, hash) => ({ task_id: id, quote_hash: hash || `h-${id}`, line, t2_hours: t2, checked_at: at });

const rows = [
  row("a", { fw: "2026-11-25T11:02:00Z" }),
  row("b", { fm: "Flynn", hash: "h-b2", quote: Q(0) }),
  row("c", { fm: "Flynn", at: "2026-11-18T11:00:00Z" }),          // a week earlier
  row("d", { quote: "Tech reported: leak\nRequired is to: fix it" }),  // incomplete: no labor, no total
];
const versions = [
  v("a", "NO REASON: remove Tech 2 or add a two-person step", 4, "2026-11-25T11:00:00Z"),
  v("b", "NO REASON: remove Tech 2 or add a two-person step", 4, "2026-11-24T11:00:00Z", "h-b1"),
  v("b", "ONE TECH: no Tech 2 on this quote", 0, "2026-11-27T11:00:00Z", "h-b2"),   // fixed: Tech 2 removed
  v("c", "NO REASON: remove Tech 2 or add a two-person step", 4, "2026-11-18T11:00:00Z"),
];
const r = weeklyReport({ rows, versions, week: "2026-11-26" });
eq("the week is Monday to Sunday", [r.week, r.week_end], ["2026-11-23", "2026-11-29"]);
eq("checks this week, one per quote version, and the one checked before versions were kept", [r.totals.checks, r.totals.quotes], [4, 3]);
eq("verdict split (d has no Tech 2, so ONE TECH)", [r.verdicts["NO REASON"], r.verdicts["ONE TECH"]], [2, 2]);
eq("Tech 2 hours on NO REASON quotes", r.totals.t2_hours_flagged, 8);
eq("fixed this week, and how", r.fixed.map((f) => [f.task_id, f.how, f.hours_cut]), [["b", "Tech 2 removed", 4]]);
eq("fields written this week", r.totals.fields_written, 1);
eq("a quote checked the week before is not in this week", r.no_reason_quotes.some((q) => q.task_id === "c"), false);
eq("incomplete quote listed with what is missing", r.incomplete.map((i) => [i.task_id, i.missing]), [["d", ["Labor lines", "A total"]]]);
eq("clients, most checks first", r.clients.map((c) => [c.client, c.checked, c.no_reason]), [["EMCOR", 2, 1], ["Flynn", 2, 1]]);
eq("trend has 8 weeks ending with this one", [r.trend.length, r.trend[7].week, r.trend[7].checked, r.trend[6].checked], [8, "2026-11-23", 4, 1]);
eq("first week with data", r.first_week, "2026-11-16");
eq("a row checked before versions were kept still counts once", checksOf([row("z")], []).length, 1);
const dupRows = [row("x", { store: "Dollar Tree | 12 Main St", at: "2026-11-24T11:00:00Z" }), row("y", { store: "Dollar Tree | 12 Main St", at: "2026-11-25T11:00:00Z" })].map((r) => ({ ...r, job: "Door repair or replacement" }));
eq("possible duplicates this week", weeklyReport({ rows: dupRows, versions: [], week: "2026-11-24" }).duplicates.map((d) => d.task_id).sort(), ["x", "y"]);
// edges: a check at midnight on the next Monday belongs to the next week; a fix counts in its own week
{
  const rows2 = [row("e", { hash: "h-e2", quote: Q(0), at: "2026-11-30T00:00:00Z" })];
  const versions2 = [v("e", "NO REASON: remove Tech 2 or add a two-person step", 4, "2026-11-29T23:59:59Z", "h-e1"),
    v("e", "ONE TECH: no Tech 2 on this quote", 0, "2026-11-30T00:00:00Z", "h-e2")];
  const w1 = weeklyReport({ rows: rows2, versions: versions2, week: "2026-11-23" });
  const w2 = weeklyReport({ rows: rows2, versions: versions2, week: "2026-11-30" });
  eq("Sunday 23:59 is this week, Monday 00:00 the next", [w1.totals.checks, w2.totals.checks], [1, 1]);
  eq("the fix is counted in the week it happened, not the week of the flag", [w1.totals.fixed, w2.totals.fixed], [0, 1]);
}
eq("an empty week", weeklyReport({ rows, versions, week: "2026-10-05" }).totals.checks, 0);

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
