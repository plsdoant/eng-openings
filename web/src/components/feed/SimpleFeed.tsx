"use client";

import React, { memo, useRef, useState } from "react";
import { FAMILIES } from "@/lib/families";
import { Dialog, SearchField, Views } from "../controls";
import { payWords, placeWords, plural, safeUrl, shortDate, unbroken, upWords } from "../words";
import type { FilterProps } from "./FilterControls";
import { JobDetail, type JobActions } from "./JobDetail";
import { limit } from "./JobRow";
import { NO_FILTERS, type Filters, type Item, type KnownJob, type Segment, type Sort, type View } from "./model";
import { AGES, MODES, ONLY, SORTS, SOURCES } from "./options";

/* The feed in the simple view: what FeedView puts in place of the belt. It
   keeps nothing itself but whether the filters are open. */

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const wordsOf = (options: readonly (readonly [string, string])[], value: string) =>
  options.find(([v]) => v === value)?.[1] ?? value;
const placeName = (region: string) => (region === "United States" ? "United States, no state given" : region);

/** The filters in use but for the search, which its own field shows. */
function filtersOn(f: Filters): { key: keyof typeof NO_FILTERS; text: string }[] {
  const on: [keyof typeof NO_FILTERS, string][] = [
    ["role", FAMILIES.find((x) => x.key === f.role)?.label ?? f.role],
    ["age", f.age && `Posted ${wordsOf(AGES, f.age)}`],
    ["where", placeName(f.where)],
    ["mode", f.mode && capital(wordsOf(MODES, f.mode))],
    ["source", f.source && capital(wordsOf(SOURCES, f.source))],
    ...ONLY.map(([k, text]): [keyof typeof NO_FILTERS, string] => [k, f[k] ? capital(text) : ""]),
  ];
  return on.filter(([, text]) => text).map(([key, text]) => ({ key, text }));
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {capital(text)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Fields({ filters: f, change, regions, kinds }: FilterProps) {
  return (
    <>
      <Choice
        label="Kind of role"
        value={f.role}
        options={[["", "any kind"], ...FAMILIES.map((x): [string, string] => [x.key, `${x.label}, ${kinds.get(x.key) || 0}`])]}
        onChange={(role) => change({ role })}
      />
      <Choice label="Posted" value={f.age} options={AGES} onChange={(age) => change({ age })} />
      <Choice
        label="Place"
        value={f.where}
        options={[["", "anywhere in the US"], ...regions.map((r): [string, string] => [r.name, placeName(r.name)])]}
        onChange={(where) => change({ where })}
      />
      <Choice label="Work mode" value={f.mode} options={MODES} onChange={(mode) => change({ mode })} />
      <Choice label="Source" value={f.source} options={SOURCES} onChange={(source) => change({ source })} />
      <fieldset>
        <legend>Only</legend>
        {ONLY.map(([key, text]) => (
          <label key={key}>
            <input type="checkbox" checked={f[key]} onChange={(e) => change({ [key]: e.target.checked })} />
            {capital(text)}
          </label>
        ))}
      </fieldset>
    </>
  );
}

export function SimpleHead({
  headline,
  views,
  phone,
  any,
  onView,
  ...props
}: FilterProps & {
  headline: string;
  views: [View, string, number][];
  phone: boolean;
  /** Whether there are jobs to filter at all. */
  any: boolean;
  onView: (v: View) => void;
}) {
  const { filters, change, clear, matching } = props;
  const [open, setOpen] = useState(false);
  const on = filtersOn(filters);
  // Taking a filter off also takes away the button that did it.
  const filter = useRef<HTMLButtonElement>(null);
  const take = (off: () => void) => () => {
    off();
    filter.current?.focus();
  };
  const order = filters.view !== "passed" && (
    <select className="field" aria-label="Order" value={filters.sort} onChange={(e) => change({ sort: e.target.value as Sort })}>
      {SORTS.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
  return (
    <header className="simple-head">
      <h1 aria-live="polite" tabIndex={-1}>
        {headline}
      </h1>
      <Views label="Which jobs to show" value={filters.view} onChange={onView} items={views} />
      {any && (
        <div className="simple-tools">
          <SearchField
            label="Search jobs"
            placeholder={phone ? "Search" : "Title, company, skill or req ID"}
            value={filters.q}
            onChange={(q) => change({ q })}
          />
          <button ref={filter} type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
            Filter
          </button>
          {!phone && order}
        </div>
      )}
      {open && phone && (
        <Dialog className="panel sheet" label="Filter" onClose={() => setOpen(false)}>
          <h2 tabIndex={-1} autoFocus>
            Filter
          </h2>
          <div className="simple-filters">
            <Fields {...props} />
            {order && <label className="across">Order{order}</label>}
          </div>
          <button type="button" className="button" onClick={() => setOpen(false)}>
            Show {plural(matching, "job")}
          </button>
        </Dialog>
      )}
      {open && !phone && (
        <div className="simple-filters">
          <Fields {...props} />
        </div>
      )}
      {on.length > 0 && (
        <p className="filters-on">
          <span className="muted">Filtered by</span>
          {on.map(({ key, text }) => (
            <span key={key}>
              {text}{" "}
              <button
                type="button"
                className="link"
                aria-label={`Remove ${text}`}
                onClick={take(() => change({ [key]: NO_FILTERS[key] }))}
              >
                Remove
              </button>
            </span>
          ))}
          <button type="button" className="link" onClick={take(clear)}>
            Clear filters
          </button>
        </p>
      )}
    </header>
  );
}

interface Rows {
  selectedId: string | null;
  openId: string | null;
  busyId: string | null;
  others: KnownJob[];
  configured: boolean;
  /** Two lines to a job, for want of width. */
  stacked: boolean;
  phone: boolean;
  act: JobActions;
}

export function SimpleDays({
  segments,
  shut,
  oldFrom,
  oldWords,
  preferredOnly,
  onFold,
  onPassRest,
  ...rows
}: Rows & {
  segments: Segment[];
  shut: Set<string>;
  /** The first of the older weeks, and what to say above it. */
  oldFrom?: string;
  oldWords: string;
  preferredOnly: boolean;
  onFold: (key: string) => void;
  onPassRest: (key: string) => void;
}) {
  return segments.map((s) => {
    const folded = shut.has(s.key);
    return (
      <React.Fragment key={s.key}>
        {s.key === oldFrom && <p className="simple-old">{oldWords}</p>}
        <section className="simple-day" data-segment={s.key} aria-labelledby={"day-" + s.key}>
          <div className="simple-date">
            <h2 id={"day-" + s.key}>
              <button type="button" aria-expanded={!folded} onClick={() => onFold(s.key)}>
                {s.name}
              </button>
            </h2>
            <span>{s.left && s.left < s.total ? `${s.left} left of ${s.total}` : plural(s.total, "job")}</span>
            {folded && (
              <button type="button" className="link" aria-label={`Show ${s.name}`} onClick={() => onFold(s.key)}>
                Show
              </button>
            )}
            {rows.configured && s.left > 1 && (
              <button type="button" className="link" onClick={() => onPassRest(s.key)}>
                {!folded ? "Pass the rest" : rows.phone ? "Pass all" : `Pass all ${s.left}`}
                <span className="sr"> of {s.name}</span>
              </button>
            )}
          </div>
          {!folded && (
            <SimpleList
              items={s.items}
              unsaid={s.key.startsWith("new") ? "New" : preferredOnly || s.key === "preferred" ? "Preferred" : ""}
              {...rows}
            />
          )}
        </section>
      </React.Fragment>
    );
  });
}

export function SimpleList({
  items,
  unsaid = "",
  selectedId,
  openId,
  busyId,
  others,
  ...rest
}: Rows & { items: Item[]; unsaid?: string }) {
  return (
    <ul>
      {items.map((item) => {
        const { id } = item.job;
        return (
          <SimpleRow
            key={id}
            item={item}
            unsaid={unsaid}
            selected={id === selectedId}
            open={id === openId}
            busy={id === busyId}
            others={id === openId ? others : null}
            {...rest}
          />
        );
      })}
    </ul>
  );
}

interface RowProps extends Pick<Rows, "configured" | "stacked" | "phone" | "act"> {
  item: Item;
  /** The note that the heading or the view has already made. */
  unsaid: string;
  selected: boolean;
  open: boolean;
  busy: boolean;
  others: KnownJob[] | null;
}

const SimpleRow = memo(function SimpleRow({
  item,
  unsaid,
  selected,
  open,
  busy,
  configured,
  stacked,
  phone,
  others,
  act,
}: RowProps) {
  const { job, app, rule, passed, isNew } = item;
  const hidden = rule === "hide";
  const at = `${job.name} at ${job.company}`;
  // What rules a job out comes early, and "New" last.
  const says = [
    payWords(job.details?.pay),
    limit(item),
    app
      ? `${app.status === "Saved" ? "Saved" : "Applied"} ${shortDate(app.applied_date)}`
      : hidden
        ? "Company hidden"
        : passed && "Passed",
    rule === "prefer" && "Preferred",
    isNew && !passed && "New",
  ]
    .filter((text): text is string => !!text && text !== unsaid)
    .map((text) => (
      <React.Fragment key={text}>
        {" "}
        <span className={text === "New" ? "says is-new" : "says"}>{text}</span>
      </React.Fragment>
    ));
  const place = <span className="row-place">{placeWords(job)}</span>;
  // Without a posting date, it is the day the bot found it.
  const up = (
    <span className="row-up">
      <span className="sr">{job.posted_ts ? "Posted " : "Found "}</span>
      {upWords(job.days)}
    </span>
  );
  return (
    <li
      className="simple-row"
      data-job={job.id}
      data-flip={"j:" + job.id}
      data-sel={selected || undefined}
      data-open={open || undefined}
      data-off={(!app && (passed || hidden) && unsaid !== "Passed") || undefined}
    >
      {!stacked && <b className="row-company">{job.company}</b>}
      <h3>
        <button type="button" data-job-title={job.id} aria-expanded={open} onClick={() => act.open(job.id)}>
          <span className="row-title">{unbroken(job.name)}</span>
          {!stacked && says}
        </button>
      </h3>
      {stacked ? (
        <p className="row-facts">
          <b>{job.company}</b> {place} {up}
          {says}
        </p>
      ) : (
        <>
          {place}
          {up}
        </>
      )}
      <div className="row-acts">
        {!open && !phone && (
          <>
            <a href={safeUrl(job.url)} target="_blank" rel="noopener noreferrer" className="link at-need" aria-label={`Posting for ${at}`}>
              Posting
            </a>
            {app ? (
              <button type="button" className="link at-need" data-track onClick={() => act.track(app.id)}>
                Tracker
              </button>
            ) : (
              configured &&
              !passed &&
              !hidden && (
                <button type="button" className="link at-need" data-apply disabled={busy} onClick={() => act.apply(job.id)}>
                  {busy ? "Saving" : "Applied"}
                </button>
              )
            )}
          </>
        )}
        {configured && hidden && !passed && (
          <button type="button" className="link" aria-label={`Stop hiding ${job.company}`} onClick={() => act.rule(job.id, null)}>
            Stop hiding
          </button>
        )}
        {configured && !app && (passed || !hidden) && (
          <button
            type="button"
            className="link row-pass"
            data-cross={job.id}
            aria-label={`${passed ? "Restore" : "Pass on"} ${at}`}
            onClick={() => act.pass(job.id, open ? "detail" : "button")}
          >
            {passed ? "Restore" : "Pass"}
          </button>
        )}
      </div>
      {open && (
        <JobDetail item={item} beside={false} simple configured={configured} busy={busy} others={others || []} act={act} />
      )}
    </li>
  );
});
