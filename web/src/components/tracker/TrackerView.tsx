"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Application, ApplicationStatus } from "@/lib/types";
import { draw, html, Mark } from "../Art";
import { SearchField, Views, WordSelect } from "../controls";
import { keysBusy, useEvent, useMedia } from "../hooks";
import type { Workspace } from "../useWorkspace";
import { fullDate, plural, safeUrl, shortDate, unbroken } from "../words";
import { ApplicationPanel } from "./ApplicationPanel";
import { SimpleTools } from "./SimpleTools";
import { isClosed, roleWords, SORTS, waited, type Filter, type Sort } from "./status";
import { StatusSelect } from "./StatusSelect";
import { isoAgo, WeekStrip, type Range } from "./WeekStrip";

const COLUMNS: { name: string; has: ApplicationStatus[] }[] = [
  { name: "Saved", has: ["Saved"] },
  { name: "Waiting", has: ["Waiting response"] },
  { name: "Assessment", has: ["Assessment"] },
  { name: "Interviewing", has: ["Interviewing"] },
  { name: "Offer", has: ["Offer"] },
  { name: "Rejected", has: ["Rejected"] },
  { name: "Closed", has: ["No response", "Withdrawn"] },
];

/** Only a wait that is still going on has a length worth reading. */
const waits = (a: Application) => !isClosed(a) && a.status !== "Saved" && a.status !== "Offer" && !!a.applied_date;

interface Props {
  ws: Workspace;
  simple: boolean;
  /** Sent here to see one application, or one status. */
  focusId: string | null;
  stage: Filter | null;
  onArrived: () => void;
}

export function TrackerView({ ws, simple, focusId, stage, onArrived }: Props) {
  const { applications, configured } = ws;
  const phone = useMedia("(max-width: 639px)");
  const [layout, setLayout] = useState<"table" | "board">("table");
  const [filter, setFilter] = useState<Filter>(stage ?? (focusId ? "all" : "active"));
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("updated");
  const [range, setRange] = useState<Range | null>(null);
  const [openId, setOpenId] = useState<string | null>(focusId);
  const [adding, setAdding] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusId || stage) onArrived();
  }, [focusId, stage, onArrived]);

  const count = useMemo(() => {
    const n: Partial<Record<ApplicationStatus, number>> = {};
    let week = 0;
    const from = isoAgo(6);
    for (const a of applications) {
      n[a.status] = (n[a.status] || 0) + 1;
      if (a.applied_date >= from && a.status !== "Saved") week++;
    }
    return { of: (s: ApplicationStatus) => n[s] || 0, week, active: applications.filter((a) => !isClosed(a)).length };
  }, [applications]);

  /** The dates chosen, first one first. In the simple view either can be left
      out, or typed the wrong way round. */
  const ends = useMemo(
    () => (range?.from && range.to && range.from > range.to ? { from: range.to, to: range.from } : range),
    [range]
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = applications.filter(
      (a) =>
        (layout === "board" || filter === "all" || (filter === "active" ? !isClosed(a) : a.status === filter)) &&
        (!ends || (!!a.applied_date && a.applied_date >= ends.from && (!ends.to || a.applied_date <= ends.to))) &&
        (!q || `${a.company} ${a.role} ${a.req_id} ${a.notes} ${a.status}`.toLowerCase().includes(q))
    );
    const by = (k: "last_update" | "applied_date") => (a: Application, b: Application) =>
      (b[k] || "").localeCompare(a[k] || "");
    return rows.sort((a, b) =>
      sort === "company"
        ? a.company.localeCompare(b.company)
        : sort === "applied"
          ? by("applied_date")(a, b) || by("last_update")(a, b)
          : by("last_update")(a, b) || by("applied_date")(a, b)
    );
  }, [applications, layout, filter, search, ends, sort]);

  const onKey = useEvent((e: KeyboardEvent) => {
    if (keysBusy(e) || (e.key !== "j" && e.key !== "k")) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("[data-app]") || [])];
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "j" ? 1 : -1)))];
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest" });
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  // The strip shows closed applications too, so choosing weeks on it has to
  // list them, or most of what was chosen would seem to be missing.
  const pickWeeks = (r: Range | null) => {
    setRange(r);
    if (r && filter === "active") setFilter("all");
  };

  // The rollers need both ends, so one left open runs to the last date there is.
  const span = useMemo(() => {
    if (!ends || (ends.from && ends.to)) return ends;
    const dates = applications.map((a) => a.applied_date).filter(Boolean).sort();
    const from = ends.from || [dates[0] || ends.to, ends.to].sort()[0];
    return { from, to: ends.to || [dates[dates.length - 1] || from, from].sort()[1] };
  }, [ends, applications]);

  const open = openId ? applications.find((a) => a.id === openId) || null : null;

  /** After a delete: the rows to go to, nearest first. */
  const goNext = useRef<string[] | null>(null);
  async function remove(id: string) {
    const ids = [...(list.current?.querySelectorAll<HTMLElement>("[data-app]") || [])].map((el) => el.dataset.app!);
    const at = ids.indexOf(id);
    goNext.current = at < 0 ? [] : [...ids.slice(at + 1), ...ids.slice(0, at).reverse()];
    const why = await ws.deleteApplication(id);
    if (why) goNext.current = null;
    return why;
  }
  useEffect(() => {
    if (open || !goNext.current) return;
    const rows = goNext.current.map((id) => document.querySelector<HTMLElement>(`[data-app="${CSS.escape(id)}"]`));
    goNext.current = null;
    (rows.find(Boolean) || document.querySelector<HTMLElement>(".tracker h1"))?.focus();
  }, [open]);

  const further = [
    count.of("Offer") && plural(count.of("Offer"), "offer"),
    count.of("Interviewing") && `${count.of("Interviewing")} interviewing`,
    count.of("Assessment") && plural(count.of("Assessment"), "assessment"),
  ].filter(Boolean);
  const headline = !applications.length
    ? "No applications yet."
    : `${count.active} still open${further.length ? `, ${further.join(", ")}` : ""}. ${count.week} sent this week.`;

  /** "Dec 22, 8 days": when, and how long it has been waiting. */
  const applied = (a: Application) => {
    const days = waits(a) ? waited(a, Date.now()) : 0;
    return shortDate(a.applied_date) + (days ? `, ${plural(days, "day")}` : "");
  };
  const role = (a: Application) => unbroken(roleWords(a.role));
  const links = (a: Application) => (
    <>
      {safeUrl(a.job_url) && (
        <a className="link" href={a.job_url} target="_blank" rel="noopener noreferrer" aria-label={`Posting at ${a.company}`} onClick={(e) => e.stopPropagation()}>
          Posting
        </a>
      )}
      {safeUrl(a.latest_email) && (
        <a className="link" href={a.latest_email} target="_blank" rel="noopener noreferrer" aria-label={`Latest email from ${a.company}`} onClick={(e) => e.stopPropagation()}>
          Email
        </a>
      )}
    </>
  );
  const name = (a: Application) => (
    <button
      type="button"
      className="name"
      data-app={a.id}
      aria-label={`Open ${a.company}, ${roleWords(a.role)}`}
      onClick={(e) => {
        e.stopPropagation();
        setOpenId(a.id);
      }}
    >
      {a.company}
    </button>
  );
  const status = (a: Application) => (
    <StatusSelect value={a.status} label={`Status for ${a.company}`} disabled={!configured} onChange={(s) => ws.setStatus(a.id, s)} />
  );

  return (
    <div className="tracker">
      <div className="t-head">
        <h1 tabIndex={-1}>{headline}</h1>
        {configured && (
          <button type="button" className="button" onClick={() => setAdding(true)}>
            Add application
          </button>
        )}
      </div>

      {!applications.length ? (
        <>
          <svg className="weeks" width="100%" height="24" aria-hidden="true">
            <EmptyRollers />
          </svg>
          <p className="weeks-say">
            Mark a job applied in the Feed and it shows up here. You can also add one yourself, or bring in a Google
            Sheet from Import.
          </p>
        </>
      ) : simple ? (
        <SimpleTools
          count={count.of}
          active={count.active}
          total={applications.length}
          shown={shown.length}
          phone={phone}
          filter={filter}
          setFilter={setFilter}
          search={search}
          setSearch={setSearch}
          range={range}
          setRange={pickWeeks}
          sort={sort}
          setSort={setSort}
          layout={layout}
          setLayout={setLayout}
        />
      ) : (
        <>
          <WeekStrip applications={applications} range={span} onRange={pickWeeks} phone={phone} />
          <div className="t-tools">
            {layout === "table" ? (
              <Views<Filter>
                label="Status"
                value={filter}
                onChange={setFilter}
                items={[
                  ["active", "Open", count.active],
                  ["Interviewing", "Interviewing", count.of("Interviewing")],
                  ["Assessment", "Assessment", count.of("Assessment")],
                  ["Waiting response", "Waiting", count.of("Waiting response")],
                  ["Offer", "Offer", count.of("Offer")],
                  ["Saved", "Saved", count.of("Saved")],
                  ["No response", "No response", count.of("No response")],
                  ["Rejected", "Rejected", count.of("Rejected")],
                  ["Withdrawn", "Withdrawn", count.of("Withdrawn")],
                  ["all", "All", applications.length],
                ]}
              />
            ) : (
              <span />
            )}
            <div className="t-find">
              <SearchField label="Search applications" placeholder="Search applications" value={search} onChange={setSearch} />
              <span className="t-order">
                <WordSelect label="Order" value={sort} options={SORTS} onChange={(v) => setSort(v as Sort)} />
                <button type="button" className="link" onClick={() => setLayout(layout === "table" ? "board" : "table")}>
                  {layout === "table" ? "Show as board" : "Show as table"}
                </button>
              </span>
            </div>
          </div>
        </>
      )}

      <div ref={list}>
        {!applications.length ? null : layout === "board" ? (
          <div className="board">
            {COLUMNS.map((col) => {
              const rows = shown.filter((a) => col.has.includes(a.status));
              return (
                <section key={col.name} aria-label={col.name}>
                  <h2>
                    <Mark status={col.has[0]} />
                    {col.name} <span>{rows.length}</span>
                  </h2>
                  <ul>
                    {rows.map((a) => (
                      <li key={a.id} onClick={() => setOpenId(a.id)}>
                        {name(a)}
                        <p>{role(a)}</p>
                        <p className="muted">
                          {col.name === "Closed" && `${a.status}, `}
                          {simple ? applied(a) : shortDate(a.last_update || a.applied_date)}
                          {a.notes && `. ${a.notes}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : !shown.length ? (
          <p className="t-none">
            {search.trim() || range ? "Nothing matches. " : "None with this status."}
            {(search.trim() || range) && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  setSearch("");
                  setRange(null);
                }}
              >
                Clear search and dates
              </button>
            )}
          </p>
        ) : phone ? (
          <ul className="app-list">
            {shown.map((a) => (
              <li key={a.id} onClick={() => setOpenId(a.id)}>
                <div>
                  {name(a)}
                  <span>{simple ? applied(a) : shortDate(a.applied_date)}</span>
                </div>
                <p>{role(a)}</p>
                <div>
                  {status(a)}
                  <span className="t-links">{links(a)}</span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Company</th>
                  <th scope="col">Role</th>
                  {!simple && <th scope="col" className="wide">Req ID</th>}
                  <th scope="col">Applied</th>
                  {!simple && (
                    <>
                      <th scope="col" className="num">Days waiting</th>
                      <th scope="col" className="wide">Updated</th>
                    </>
                  )}
                  <th scope="col">Notes</th>
                  <th scope="col">Links</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.id} className="app" onClick={() => setOpenId(a.id)}>
                    <td>{status(a)}</td>
                    <td>{name(a)}</td>
                    <td>{role(a)}</td>
                    {!simple && <td className="wide muted">{a.req_id}</td>}
                    <td className="date" title={fullDate(a.applied_date)}>{simple ? applied(a) : shortDate(a.applied_date)}</td>
                    {!simple && (
                      <>
                        <td className="num">{waits(a) ? waited(a, Date.now()) : ""}</td>
                        <td className="date wide" title={fullDate(a.last_update)}>{shortDate(a.last_update)}</td>
                      </>
                    )}
                    <td className="muted">{a.notes}</td>
                    <td className="t-links">{links(a)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(open || adding) && (
        <ApplicationPanel
          key={open?.id || "new"}
          app={open}
          configured={configured}
          onClose={() => {
            setOpenId(null);
            setAdding(false);
          }}
          onAdd={ws.addApplication}
          onSave={ws.updateApplication}
          onDelete={remove}
        />
      )}
    </div>
  );
}

/** The roller line with nothing on it. */
function EmptyRollers() {
  return <g dangerouslySetInnerHTML={html(draw.rollers(1300, 6))} />;
}
