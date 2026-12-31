"use client";

import React, { memo } from "react";
import { Pack } from "../Art";
import { payParts, placeWords, safeUrl, shortDate, unbroken } from "../words";
import { JobDetail, type JobActions } from "./JobDetail";
import type { Item, KnownJob } from "./model";

/** The one work rule worth reading before the job is opened. */
export function limit({ job }: Item): string {
  const d = job.details;
  if (d?.citizenship === "citizen") return "US citizens only";
  if (d?.citizenship === "person") return "US persons only";
  if (d?.clearance) return "Clearance needed";
  if (d?.sponsorship === "no") return "No sponsorship";
  return "";
}

/** The second line. What the group's own name says, its rows don't repeat. */
export function Facts({ item, group = "", said = "" }: { item: Item; group?: string; said?: string }) {
  const { job, rule, isNew } = item;
  const pay = payParts(job.details?.pay);
  const rest = [
    said || (isNew && !group.startsWith("new") && <b>New</b>),
    rule === "prefer" && group !== "preferred" && "Preferred",
    limit(item),
  ].filter(Boolean);
  return (
    <p className="facts">
      <span>
        <b>{job.company}</b>, {placeWords(job)}
      </span>
      {pay && <span className="pay-in">{pay.join(" ")}</span>}
      {rest.map((x, i) => (
        <span key={i}>{x}</span>
      ))}
    </p>
  );
}

interface Props {
  item: Item;
  group: string;
  selected: boolean;
  open: boolean;
  busy: boolean;
  configured: boolean;
  /** Other jobs at the company, when the details open inside the label. */
  others: KnownJob[] | null;
  act: JobActions;
}

/** One package on the belt, with the pusher that takes it off. */
export const JobRow = memo(function JobRow({ item, group, selected, open, busy, configured, others, act }: Props) {
  const { job, app, rule, passed, isNew } = item;
  const hidden = rule === "hide";
  const off = !app && (passed || hidden);
  const pay = payParts(job.details?.pay);
  return (
    <li
      className="job"
      data-job={job.id}
      data-flip={"j:" + job.id}
      data-sel={selected || undefined}
      data-open={open || undefined}
      data-off={off || undefined}
    >
      {app || !configured || (hidden && !passed) ? (
        <span className="pusher idle" aria-hidden="true" />
      ) : (
        <button
          type="button"
          className="pusher"
          data-cross={job.id}
          aria-label={`${passed ? "Restore" : "Pass on"} ${job.name} at ${job.company}`}
          onClick={() => act.pass(job.id, "button")}
        >
          <i />
          <b />
          <span>{passed ? "Restore" : "Pass"}</span>
        </button>
      )}
      <div className="pkg">
        {!off && <Pack id={job.id} kind={job.role} fresh={isNew} preferred={rule === "prefer"} />}
        <div className="label">
          <div className="words">
            <h3>
              <button type="button" data-job-title={job.id} aria-expanded={open} onClick={() => act.open(job.id)}>
                {unbroken(job.name)}
              </button>
            </h3>
            <Facts item={item} group={group} said={off ? (hidden ? "Company hidden" : "Passed") : ""} />
          </div>
          {pay && (
            <p className="pay" aria-hidden="true">
              <b>{pay[0]}</b>
              <span>{pay[1]}</span>
            </p>
          )}
          {app && (
            <p className="routing">
              <b>{app.status === "Saved" ? "Saved" : "Applied"}</b>
              <span>{shortDate(app.applied_date)}</span>
            </p>
          )}
          {open && others && (
            <JobDetail item={item} beside={false} configured={configured} busy={busy} others={others} act={act} />
          )}
        </div>
      </div>
      {!open && (
        <div className="acts">
          <a href={safeUrl(job.url)} target="_blank" rel="noopener noreferrer" aria-label={`Posting for ${job.name} at ${job.company}`}>
            Posting
          </a>
          {app ? (
            <button type="button" data-track onClick={() => act.track(app.id)}>
              Tracker
            </button>
          ) : (
            configured && (
              <button type="button" data-apply disabled={busy} onClick={() => act.apply(job.id)}>
                Applied
              </button>
            )
          )}
          {configured && (
            <button type="button" onClick={() => act.rule(job.id, rule === "prefer" ? null : "prefer")}>
              {rule === "prefer" ? "Unprefer" : "Prefer"}
            </button>
          )}
        </div>
      )}
    </li>
  );
});
