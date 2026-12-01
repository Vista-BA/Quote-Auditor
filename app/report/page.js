"use client";
// The weekly report: what the tool did in one week (Monday to Sunday, UTC). Read only, from this
// app's own tables (lib/report.js): no model call, nothing read from or written to ClickUp.
// Print or save as PDF from the browser for the manager.
import { useEffect, useState } from "react";

const DAY = 86400000;
const fmt = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const short = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });
const shift = (d, weeks) => new Date(new Date(`${d}T00:00:00Z`).getTime() + weeks * 7 * DAY).toISOString().slice(0, 10);
const hrs = (h) => `${Number(h || 0).toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
const name = (q) => (q.task_url ? <a href={q.task_url} target="_blank" rel="noreferrer">{q.task_name || q.task_id}</a> : q.task_name || q.task_id);
const LABEL = { "NO REASON": "No reason for Tech 2", "ASK FIRST": "Ask first", OSHA: "OSHA requires Tech 2", "OK SAFETY": "OK for safety", "OK TWO-PERSON": "OK, a step needs two", "ONE TECH": "One tech, no Tech 2", other: "No verdict (quote too thin)" };

export default function Report() {
  const [week, setWeek] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  async function load(w) {
    setLoading(true);
    try { setData(await (await fetch(`/api/report${w ? `?week=${w}` : ""}`, { cache: "no-store" })).json()); }
    catch { setData({ ok: false, problem: "Could not load the report." }); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(week); }, [week]);

  const t = data?.totals;
  const total = t?.checks || 0;
  const maxTrend = Math.max(1, ...(data?.trend || []).map((w) => w.checked));
  return (
    <div className="report">
      <div className="page-head">
        <div>
          <div className="eyebrow">Report</div>
          <h1>Weekly report</h1>
          <p>{data?.ok ? `${fmt(data.week)} to ${fmt(data.week_end)} (UTC)` : "What the tool checked and flagged in one week."}</p>
        </div>
        <div className="act no-print">
          <button className="btn" onClick={() => setWeek(shift(data?.week, -1))} disabled={!data?.ok || loading || (data.first_week && data.week <= data.first_week)}>Previous week</button>
          <button className="btn" onClick={() => setWeek(shift(data?.week, 1))} disabled={!data?.ok || loading || shift(data.week, 1) > new Date().toISOString().slice(0, 10)}>Next week</button>
          <button className="btn" onClick={() => window.print()} disabled={!data?.ok}>Print or save as PDF</button>
        </div>
      </div>

      {loading && <div className="small muted"><span className="spin" /> Loading</div>}
      {data && !data.ok && <div className="lint bad">{data.problem}</div>}

      {data?.ok && <>
        <div className="grid g4 report-tiles">
          <div className="card tile"><div className="lbl">Quotes checked</div><div className="val">{t.quotes}</div><div className="sub">{t.checks} checks, counting edits</div></div>
          <div className="card tile focus"><div className="lbl">No reason for Tech 2</div><div className="val">{t.no_reason}</div><div className="sub">{t.no_reason_share != null ? `${t.no_reason_share}% of checks with a Tech 2` : "no Tech 2 quotes"}</div></div>
          <div className="card tile"><div className="lbl">Tech 2 hours flagged</div><div className="val">{hrs(t.t2_hours_flagged)}</div><div className="sub">on no-reason quotes</div></div>
          <div className="card tile"><div className="lbl">Fixed this week</div><div className="val">{t.fixed}</div><div className="sub">{hrs(t.hours_cut)} of Tech 2 taken off</div></div>
        </div>
        <div className="small muted">OSHA Check field written in ClickUp this week: {t.fields_written} · Incomplete quotes: {t.incomplete} · Possible duplicates: {t.duplicates}</div>

        <section className="card">
          <div className="hd"><h3>Verdicts</h3><span className="small muted">What the OSHA Check field said, one per check</span></div>
          <div className="bd">
            {total === 0 ? <div className="empty">No checks in this week.</div> : (
              <div className="tbl-wrap"><table>
                <thead><tr><th>Verdict</th><th className="num">Checks</th><th className="num">Share</th></tr></thead>
                <tbody>{Object.entries(data.verdicts).filter(([, n]) => n > 0).map(([k, n]) => (
                  <tr key={k}><td>{LABEL[k] || k}</td><td className="num">{n}</td><td className="num">{Math.round((100 * n) / total)}%</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="hd"><h3>Clients</h3><span className="small muted">Most checks first, top 10</span></div>
          <div className="bd">
            {data.clients.length === 0 ? <div className="empty">No checks in this week.</div> : (
              <div className="tbl-wrap"><table>
                <thead><tr><th>Client (FM)</th><th className="num">Checks</th><th className="num">No reason</th><th className="num">Share</th><th className="num">Tech 2 hours flagged</th></tr></thead>
                <tbody>{data.clients.map((c) => (
                  <tr key={c.client}><td>{c.client}</td><td className="num">{c.checked}</td><td className="num">{c.no_reason}</td><td className="num">{c.no_reason_share != null ? `${c.no_reason_share}%` : "-"}</td><td className="num">{hrs(c.t2_hours_flagged)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        </section>

        <section className="card">
          <div className="hd"><h3>Last 8 weeks</h3><span className="small muted">Checks, and the share with no reason for Tech 2</span></div>
          <div className="bd"><div className="tbl-wrap"><table>
            <thead><tr><th>Week of</th><th>Checks</th><th className="num">No reason</th></tr></thead>
            <tbody>{data.trend.map((w) => (
              <tr key={w.week}><td>{short(w.week)}</td>
                <td><span style={{ display: "inline-block", height: 8, borderRadius: 4, background: "var(--signal)", width: `${Math.round((100 * w.checked) / maxTrend)}%`, minWidth: w.checked ? 4 : 0, marginRight: 8, verticalAlign: "middle", maxWidth: "70%" }} />{w.checked}</td>
                <td className="num">{w.no_reason_share != null ? `${w.no_reason_share}%` : "-"}</td></tr>
            ))}</tbody>
          </table></div>
          {data.first_week && <div className="note">The tool has kept checks since the week of {short(data.first_week)}; earlier weeks show nothing.</div>}
          </div>
        </section>

        <section className="card">
          <div className="hd"><h3>Fixed this week</h3><span className="small muted">Flagged no reason, then changed</span></div>
          <div className="bd">
            {data.fixed.length === 0 ? <div className="empty">None this week.</div> : (
              <div className="tbl-wrap"><table>
                <thead><tr><th>Work order</th><th>Client</th><th>What changed</th><th className="num">Tech 2 taken off</th></tr></thead>
                <tbody>{data.fixed.map((f) => <tr key={f.task_id}><td>{name(f)}</td><td>{f.fm || "-"}</td><td>{f.how}</td><td className="num">{hrs(f.hours_cut)}</td></tr>)}</tbody>
              </table></div>
            )}
            <div className="note">This counts what changed after the flag, not why it changed.</div>
          </div>
        </section>

        <section className="card">
          <div className="hd"><h3>No reason for Tech 2</h3><span className="small muted">{data.no_reason_quotes.length} checks this week</span></div>
          <div className="bd">
            {data.no_reason_quotes.length === 0 ? <div className="empty">None this week.</div> : (
              <div className="tbl-wrap"><table>
                <thead><tr><th>Work order</th><th>Client</th><th className="num">Tech 2 hours</th></tr></thead>
                <tbody>{data.no_reason_quotes.map((q, i) => <tr key={`${q.task_id}-${i}`}><td>{name(q)}</td><td>{q.fm || "-"}</td><td className="num">{hrs(q.t2)}</td></tr>)}</tbody>
              </table></div>
            )}
          </div>
        </section>

        {(data.incomplete.length > 0 || data.duplicates.length > 0) && (
          <section className="card">
            <div className="hd"><h3>Quotes to look at</h3><span className="small muted">Found in code, no AI</span></div>
            <div className="bd"><div className="tbl-wrap"><table>
              <thead><tr><th>Work order</th><th>Why</th></tr></thead>
              <tbody>
                {data.incomplete.map((q) => <tr key={`i-${q.task_id}`}><td>{name(q)}</td><td>Incomplete: no {q.missing.join(", ").toLowerCase()}</td></tr>)}
                {data.duplicates.map((q) => <tr key={`d-${q.task_id}`}><td>{name(q)}</td><td>Possible duplicate of {q.with.join(", ")}</td></tr>)}
              </tbody>
            </table></div></div>
          </section>
        )}
        <div className="small muted">Worked out from the checks the tool has stored. Nothing here calls the AI or ClickUp, so opening this page costs nothing. Checks run on keyword search only.</div>
      </>}
    </div>
  );
}
