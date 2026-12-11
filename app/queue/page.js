"use client";
// Vol 2: the daily automatic check's results. Each ClickUp quote waiting for approval is checked
// once a day (and again if its quote text changes). Nothing here writes to ClickUp; the OSHA Check
// field is written by the check itself when switched on (lib/fieldwrite.js).
import { useEffect, useMemo, useState } from "react";
import { parseAnswer, pointsOf, quoteSnippet, toneOf as tone, valueClass } from "../../lib/answer";
import ReasonFinder from "../reason-finder";
import { guideFor } from "../../lib/guide";
import { nteBadge } from "../../lib/quotefacts";

// Same tones as the check page; the queue only needs the short class names.
const CLS = { sig: "sig", warn: "warn", tape: "tape", ok: "ok", wait: "wait" };
// The headline is read from the stored answer (a phased quote opens with the phase name), and
// the quote decides whether "no reason" matters: on a Tech 1 only quote it does not.
const toneOf = (r) => { const t = tone(parseAnswer(r.answer || r.headline || "").headline, r.quote ?? null); return { cls: CLS[t.tone], label: t.label }; };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "tape", label: "Needs a reason" },
  { key: "ok", label: "Justified" },
  { key: "sig", label: "OSHA" },
  { key: "wait", label: "No 2nd tech" },
  { key: "failed", label: "Failed" },
  // Shown in the tool only, never written to ClickUp.
  { key: "nte", label: "NTE increase" },
  { key: "ot", label: "Overtime, no reason" },
  // More checks worked out in code (lib/audit.js), shown in the tool only.
  { key: "incomplete", label: "Incomplete quote" },
  { key: "dupe", label: "Possible duplicate" },
  { key: "waiting", label: "Waiting longest" },
  // Trade check pilot (lib/tradecheck.js), only while TRADE_CHECK=on.
  { key: "trade", label: "Trade check" },
];
const EXTRA = new Set(["nte", "ot", "incomplete", "dupe", "waiting", "trade"]);
const extraOf = (r) => ({ nte: r.nte?.state === "over", ot: !!r.ot?.flag, incomplete: r.complete ? !r.complete.complete : false, dupe: (r.duplicates || []).length > 0, waiting: r.days_waiting != null, trade: (r.trade_check || []).length > 0 });
const highOf = (list) => (list || []).some((f) => f.severity === "high");

// Trade check pilot (Plumbing): proposed rules worked out in code from the quote as ClickUp has it,
// amounts removed. Shown here only; nothing is written to ClickUp.
function TradeCheck({ findings }) {
  return (
    <div className="facts-list">
      <h3>Trade check (pilot)</h3>
      {findings.length === 0 && <div className="small muted">Plumbing rules checked: nothing found.</div>}
      {findings.map((f, i) => (
        <div key={i} className={`note ${f.severity === "high" ? "warn" : ""}`}>
          <div><b>{f.rule}</b> <span className={`pill ${f.severity === "high" ? "warn" : "wait"}`}><i />{f.severity}</span></div>
          <div>{f.message}</div>
          {f.label && <div className="small muted">{f.label}</div>}
          {f.evidence && <div className="small muted">Line: {f.evidence}</div>}
        </div>
      ))}
      <div className="small muted">The rules are proposed, not agreed yet, and this check is a pilot on Plumbing quotes. Shown here only; nothing is written to ClickUp.</div>
    </div>
  );
}

// The stored answer, drawn like the check page's verdict card.
function Answer({ text }) {
  const a = parseAnswer(text);
  if (!a.ok) return <div className="prose">{text}</div>;
  return (
    <>
      <h3>{a.headline}</h3>
      {a.verdicts.length > 0 && (
        <div className="facts">
          {a.verdicts.map((v, i) => <div className="fact" key={i}><div className="lbl">{v.label}</div><div className={`v ${valueClass(v.value)}`}>{v.value}</div></div>)}
        </div>
      )}
      {a.body && <ol className="why-list">{pointsOf(a.body).map((x, i) => <li key={i}>{x}</li>)}</ol>}
      {a.worth && <div className="attn"><b>Check:</b> {a.worth}</div>}
      {a.permit && <div className="note warn"><b>Permit:</b> {a.permit}</div>}
    </>
  );
}

const when = (t) => new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const hookTone = (o) => (/^Checked|^Already/.test(o) ? "ok" : /^Received/.test(o) ? "wait" : /Failed|failed|^Refused/.test(o) ? "close" : "tape");

// The last calls from the ClickUp webhook: folded to one line, opened to see each call's outcome.
function HookLog({ calls }) {
  const last = calls[0];
  return (
    <details className="card fold">
      <summary className="hd">
        <h3>Webhook</h3>
        <span className="small muted">{last ? <>Last call {when(last.received_at)}: {last.outcome}</> : "No calls yet"}</span>
      </summary>
      {calls.length > 0 && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Received</th><th>Task</th><th>Outcome</th><th>Why</th></tr></thead>
            <tbody>
              {calls.map((c) => (
                <tr key={c.id}>
                  <td className="muted small num" style={{ whiteSpace: "nowrap" }}>{when(c.received_at)}</td>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>{c.task_name || c.task_id || <span className="muted">-</span>}</td>
                  <td><span className={`pill ${hookTone(c.outcome)}`}><i />{c.outcome}</span></td>
                  <td className="small">{c.detail || <span className="muted">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

export default function Queue() {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(null);
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState(null);

  // Refresh reloads what is already stored; it shows it is working and when the list was read,
  // so a click with nothing new still visibly did something.
  async function load() {
    setLoading(true);
    try {
      const r = await fetch("/api/clickup/queue", { cache: "no-store" });
      setData(await r.json());
      setLoadedAt(new Date());
    } catch {
      setData({ ok: false, problem: "Could not load the results." });
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, []);

  async function runNow() {
    if (!confirm("Check up to 80 waiting quotes now?")) return;
    setRunning({ busy: true });
    try { setRunning(await (await fetch("/api/clickup/sync?manual=1")).json()); }
    catch { setRunning({ ok: false, problem: "Could not reach the check." }); }
    load();
  }

  const rows = data?.rows || [];
  const keyOf = (r) => (r.ok ? toneOf(r).cls : "failed");
  const counts = useMemo(() => rows.reduce((c, r) => {
    const x = extraOf(r);
    const n = { ...c, [keyOf(r)]: (c[keyOf(r)] || 0) + 1 };
    for (const k of EXTRA) n[k] = (c[k] || 0) + (x[k] ? 1 : 0);
    return n;
  }, {}), [rows]);
  const shown = filter === "all" ? rows
    : filter === "waiting" ? rows.filter((r) => r.days_waiting != null).sort((a, b) => b.days_waiting - a.days_waiting)
    : EXTRA.has(filter) ? rows.filter((r) => extraOf(r)[filter]) : rows.filter((r) => keyOf(r) === filter);
  const sel = rows.find((r) => r.task_id === open);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Quotes</div>
          <h1>Daily queue</h1>
          <p>Waiting ClickUp quotes, checked daily.</p>
        </div>
        <div className="act">
          <button className="btn" onClick={load} disabled={loading} title="Reload the stored results">{loading ? <><span className="spin" />Refreshing</> : "Refresh"}</button>
          {data?.manual && <button className="btn pri" onClick={runNow} disabled={running?.busy} title="Read ClickUp now and check new quotes">{running?.busy ? <><span className="spin" />Checking</> : "Run check now"}</button>}
        </div>
      </div>

      {data?.ok && (
        <div className="small muted">
          {data.history_entities?.length ? `History: ${data.history_entities.join(", ")}` : "No history loaded"}
          {loadedAt && ` · Updated ${loadedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`}
        </div>
      )}
      {data && !data.auto && <div className="attn"><b>Daily run is off.</b> Set CRON_SECRET in Vercel.</div>}
      {running && !running.busy && (running.ok
        ? <div className={`lint ${running.field_not_written ? "bad" : "ok"}`}>
            Checked {running.checked} · failed {running.failed}{running.left_for_next_run ? " · more next run" : ""}
            {running.followed?.read ? ` · read again ${running.followed.read}` : ""}
            {running.field_written ? ` · OSHA Check written ${running.field_written}` : ""}
            {running.field_not_written ? ` · OSHA Check not written ${running.field_not_written}: ${running.field_note}` : ""}
          </div>
        : <div className="lint bad">{running.problem}</div>)}
      {data && !data.ok && <div className="lint bad">{data.problem}</div>}

      <div className="grid g4">
        <div className="card tile"><div className="lbl">Latest checks</div><div className="val">{rows.length}</div></div>
        <div className="card tile focus"><div className="lbl">Needs a reason</div><div className="val">{counts.tape || 0}</div></div>
        <div className="card tile"><div className="lbl">Justified</div><div className="val">{(counts.ok || 0) + (counts.sig || 0)}</div></div>
        <div className="card tile"><div className="lbl">Check one fact</div><div className="val">{counts.warn || 0}</div></div>
      </div>

      <div className="card">
        <div className="hd">
          <h3>Results</h3>
          <div className="row">
            {FILTERS.filter((f) => f.key !== "trade" || data?.trade_check_on).map((f) => (
              <button key={f.key} className={`btn sm ${filter === f.key ? "pri" : "ghost"}`} onClick={() => setFilter(f.key)}>
                {f.label}{f.key !== "all" && counts[f.key] ? ` ${counts[f.key]}` : ""}
              </button>
            ))}
          </div>
        </div>
        <div className="tbl-wrap">
          {!data && <div className="empty"><span className="spin" /></div>}
          {data?.ok && rows.length === 0 && <div className="empty">Nothing checked yet. The first daily run fills this list.</div>}
          {shown.length > 0 && (
            <table>
              <thead><tr><th>Work order</th><th>Quote</th><th>Entity</th><th>Client</th><th>State</th><th>Verdict</th><th>Checked</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const t = toneOf(r);
                  return (
                    <tr key={r.task_id} className="click" onClick={() => setOpen(r.task_id)}>
                      <td className="mono">{r.task_name}</td>
                      <td className="snip">{quoteSnippet(r.quote) || <span className="muted">{r.quote == null ? "Not loaded yet" : "No quote in ClickUp"}</span>}</td>
                      <td>{r.entity || <span className="muted">-</span>}</td>
                      <td>{r.fm || <span className="muted">-</span>}</td>
                      <td>{r.state || <span className="muted">-</span>}</td>
                      <td>
                        {r.ok ? <span className={`pill ${t.cls}`}><i />{t.label}</span> : <span className="pill close"><i />Failed</span>}
                        {nteBadge(r.nte) && <span className={`pill ${nteBadge(r.nte) === "Check NTE" ? "warn" : "wait"}`} title={r.nte.text}><i />{nteBadge(r.nte)}</span>}
                        {r.ot?.flag && <span className="pill wait" title={r.ot.text}><i />{r.ot.rule === "not allowed" ? "OT not allowed" : "OT, no reason"}</span>}
                        {r.complete && !r.complete.complete && <span className="pill warn" title={`Missing: ${r.complete.missing.join(", ")}`}><i />Incomplete</span>}
                        {r.duplicates?.length > 0 && <span className="pill wait" title="Another quote for the same client, store and job in 30 days"><i />Duplicate?</span>}
                        {r.trade_check?.length > 0 && <span className={`pill ${highOf(r.trade_check) ? "warn" : "wait"}`} title={r.trade_check.map((f) => `${f.rule}: ${f.message}`).join("\n")}><i />Trade check {r.trade_check.length}</span>}
                        {filter === "waiting" && r.days_waiting != null && <span className="pill wait"><i />{r.days_waiting} d waiting</span>}
                      </td>
                      <td className="muted small num">{when(r.checked_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {data?.hook && <HookLog calls={data.webhook || []} />}

      <div className={`scrim${sel ? " show" : ""}`} onClick={() => setOpen(null)} />
      <aside className={`drawer${sel ? " show" : ""}`} aria-hidden={!sel}>
        {sel && (
          <>
            <div className="dh">
              <div>
                <div className="eyebrow">{[sel.entity, sel.fm, sel.state, sel.status].filter(Boolean).join(" · ")}</div>
                <h2 className="mono" style={{ fontSize: 18 }}>{sel.task_name}</h2>
              </div>
              <button className="x" aria-label="Close" onClick={() => setOpen(null)}><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
            </div>
            <div className="db">
              {sel.quote
                ? <details className="quote-fold" key={sel.task_id}>
                    <summary><b>Quote</b><span>{quoteSnippet(sel.quote, 70)}</span></summary>
                    <div className="quotebox">{sel.quote}</div>
                  </details>
                : <div className="small muted"><b>Quote:</b> {sel.quote == null ? "not loaded yet, refresh in a moment." : "this task has no Client Quote in ClickUp."}</div>}
              {sel.field && (
                <div className={`cu-field${sel.field_written_at ? " done" : ""}`}>
                  <div className="lbl">ClickUp field: {data?.write?.field || "OSHA Check"}</div>
                  <div className="v">{sel.field}</div>
                  <div className="small muted">
                    {sel.field_written_at
                      ? `Written to ClickUp ${when(sel.field_written_at)}.`
                      : sel.field_note || (data?.write?.on ? "Not written yet." : "Preview only: writing to ClickUp is off.")}
                  </div>
                </div>
              )}
              {guideFor(sel.field) && (
                <div className={`note ${guideFor(sel.field).tone === "tape" || guideFor(sel.field).tone === "warn" ? "warn" : ""}`}>
                  <b>{guideFor(sel.field).decision}. Tell the dispatcher:</b> {guideFor(sel.field).tell}
                </div>
              )}
              {sel.changed_since && <div className="lint warn">The quote in ClickUp changed after this check and has not been checked again yet.</div>}
              {sel.ok && /^NO REASON/.test(sel.field || "") && <ReasonFinder quote={sel.quote || ""} key={sel.task_id} />}
              {(sel.nte || sel.ot || sel.quote_check != null || (sel.complete && !sel.complete.complete) || sel.confirm?.length > 0 || sel.duplicates?.length > 0 || sel.days_waiting != null) && (
                <div className="facts-list">
                  {sel.nte && <div className={`note ${nteBadge(sel.nte) === "Check NTE" ? "warn" : ""}`}><b>NTE:</b> {sel.nte.text}</div>}
                  {sel.ot && <div className={`note ${sel.ot.flag ? "warn" : ""}`}><b>Overtime:</b> {sel.ot.text}</div>}
                  {sel.complete && !sel.complete.complete && <div className="note warn"><b>Incomplete quote, missing:</b> {sel.complete.missing.join(", ")}.</div>}
                  {sel.confirm?.length > 0 && <div className="note"><b>Confirm before sending:</b><ul style={{ margin: "6px 0 0 18px", padding: 0 }}>{sel.confirm.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
                  {sel.duplicates?.length > 0 && <div className="note"><b>Possible duplicate:</b> same client, store and job within 30 days: {sel.duplicates.map((d, i) => <span key={d.task_id}>{i ? ", " : ""}{d.task_url ? <a href={d.task_url} target="_blank" rel="noreferrer">{d.task_name}</a> : d.task_name}</span>)}. Check it is not the same job quoted twice.</div>}
                  {sel.days_waiting != null && <div className="note"><b>Waiting for approval:</b> at least {sel.days_waiting} {sel.days_waiting === 1 ? "day" : "days"} (counted from when the tool first saw it in this status).</div>}
                  {sel.quote_check != null && <div className="note"><b>Quote Check in ClickUp:</b> {sel.quote_check ? "ticked" : "not ticked yet"}.</div>}
                  <div className="small muted">These are shown here only. The tool writes nothing to ClickUp but the OSHA Check field.</div>
                </div>
              )}
              {sel.trade_check && <TradeCheck findings={sel.trade_check} />}
              {sel.versions?.length > 1 && (
                <div>
                  <h3>Versions checked</h3>
                  <ol className="why-list">
                    {sel.versions.map((v, i) => <li key={i}><span className="mono small">{when(v.checked_at)}</span> {v.line} <span className="muted small">(Tech 2: {Number(v.t2_hours) || 0} h)</span></li>)}
                  </ol>
                </div>
              )}
              {sel.ok
                ? <Answer text={sel.answer} />
                : <div className="lint bad">Check failed: {sel.problem}. It is tried again on the next run.</div>}
              {sel.history && <div className="note sig">{sel.history}</div>}
              {sel.task_url && <a className="btn" href={sel.task_url} target="_blank" rel="noreferrer">Open in ClickUp</a>}
            </div>
          </>
        )}
      </aside>
    </>
  );
}
