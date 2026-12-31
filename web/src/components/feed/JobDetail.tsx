"use client";

import React from "react";
import type { CompanyRuleKind } from "@/lib/types";
import {
  agoWords,
  dayName,
  daysAgo,
  gradWords,
  longDate,
  MODE_WORDS,
  payWords,
  placeWords,
  safeUrl,
  sourceWords,
  unbroken,
} from "../words";
import type { Item, KnownJob } from "./model";

export interface JobActions {
  open: (id: string) => void;
  /** From the row's own button, or from the open job. */
  pass: (id: string, from: "button" | "detail") => void;
  apply: (id: string, status?: "Waiting response" | "Saved") => void;
  rule: (id: string, rule: CompanyRuleKind | null) => void;
  track: (appId: string) => void;
  goTo: (id: string) => void;
}

const MORE = 6;

/** Everything known about one job: beside the belt, or inside its label. */
export function JobDetail({
  item,
  beside,
  configured,
  busy,
  others,
  simple = false,
  act,
}: {
  item: Item;
  beside: boolean;
  configured: boolean;
  busy: boolean;
  others: KnownJob[];
  /** The simple view has Pass on the row, and leaves out what isn't known. */
  simple?: boolean;
  act: JobActions;
}) {
  const { job, app, rule, passed } = item;
  const d = job.details;
  const degrees = d?.degrees?.length ? d.degrees : job.degrees;
  const rules = [
    d?.citizenship === "citizen" && "US citizens only",
    d?.citizenship === "person" && "US persons only (citizens, green card holders, refugees and asylees)",
    d?.clearance && "Security clearance needed",
    d?.sponsorship === "no" && "No visa sponsorship",
    d?.sponsorship === "yes" && "Sponsorship available",
  ].filter(Boolean);
  const facts: [string, string | undefined | false | null][] = [
    ["Pay", payWords(d?.pay) || (!simple && "Not listed")],
    ["Where", job.locations.join("; ") || "Not given"],
    ["Arrangement", job.mode && MODE_WORDS[job.mode]],
    ["Degrees", degrees.join(", ")],
    ["Graduation", gradWords(d?.grad)],
    ["GPA", d?.gpa ? `${d.gpa} or higher` : ""],
    ["Experience", d?.years ? `${d.years}+ years mentioned` : ""],
    ["Work rules", rules.join(", ") || job.sponsorship],
    ["Skills", d?.skills?.join(", ")],
    ["Term", job.terms.join(", ")],
    ["Posted", job.posted_ts ? dayName(daysAgo(job.posted_ts)) : !simple && "Not listed"],
    ["Reposted", job.reposted_ts ? `${longDate(job.reposted_ts)}, ${agoWords(job.reposted_ts)}` : ""],
    ["Found", `${longDate(job.first_seen_ts)}, ${agoWords(job.first_seen_ts)}`],
    ["Source", sourceWords(job)],
    ["Req ID", job.req_id],
  ];

  return (
    <section className="slip" aria-label={`Details of ${job.name} at ${job.company}`}>
      {beside && (
        <>
          <h2>{unbroken(job.name)}</h2>
          <p className="slip-co">{job.company}</p>
        </>
      )}
      <div className="slip-acts">
        <a className="button" href={safeUrl(job.url)} target="_blank" rel="noopener noreferrer">
          Open posting
        </a>
        {app ? (
          <button type="button" className="link" data-track onClick={() => act.track(app.id)}>
            {app.status}, see in Tracker
          </button>
        ) : (
          configured && (
            <>
              <button type="button" className="button quiet" data-apply disabled={busy} onClick={() => act.apply(job.id)}>
                Mark applied
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => act.apply(job.id, "Saved")}>
                Save
              </button>
              {!simple && (passed || rule !== "hide") && (
                <button type="button" className="link" onClick={() => act.pass(job.id, "detail")}>
                  {passed ? "Restore" : "Pass"}
                </button>
              )}
            </>
          )
        )}
      </div>
      <dl>
        {facts.map(([k, v]) =>
          v ? (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ) : null
        )}
      </dl>
      {others.length > 0 && (
        <>
          <p className="more-h">Also open at {job.company}</p>
          <ul className="more">
            {others.slice(0, MORE).map((o) => (
              <li key={o.id}>
                <button type="button" className="link" onClick={() => act.goTo(o.id)}>
                  {unbroken(o.name)}
                </button>{" "}
                <span className="muted">{placeWords(o)}</span>
              </li>
            ))}
            {others.length > MORE && <li className="muted">and {others.length - MORE} more</li>}
          </ul>
        </>
      )}
      {configured && (
        <p className="slip-rules">
          <button type="button" className="link" onClick={() => act.rule(job.id, rule === "prefer" ? null : "prefer")}>
            {rule === "prefer" ? "Stop preferring" : "Prefer"} {job.company}
          </button>
          <button type="button" className="link" onClick={() => act.rule(job.id, rule === "hide" ? null : "hide")}>
            {rule === "hide" ? "Stop hiding" : "Hide"} {job.company}
          </button>
        </p>
      )}
    </section>
  );
}
