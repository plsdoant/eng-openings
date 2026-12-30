"use client";

import React, { memo } from "react";
import { FAMILIES } from "@/lib/families";
import { Curtain, Lacing, Small } from "../Art";
import { plural, shortName } from "../words";
import type { JobActions } from "./JobDetail";
import { JobRow } from "./JobRow";
import type { KnownJob, Segment } from "./model";

/** How many there are of each kind: one small package and a number for each. */
export function Kinds({ kinds }: { kinds: string[] }) {
  return FAMILIES.map((f) => {
    const n = kinds.filter((k) => k === f.key).length;
    return (
      n > 0 && (
        <span key={f.key} title={f.label}>
          <Small kind={f.key} />
          {n}
          <span className="sr"> {f.label} </span>
        </span>
      )
    );
  });
}

interface Props {
  segment: Segment;
  /** The first group's name sits in the lip of the chute. */
  first: boolean;
  shut: boolean;
  phone: boolean;
  selectedId: string | null;
  openId: string | null;
  busyId: string | null;
  others: KnownJob[] | null;
  configured: boolean;
  act: JobActions;
  onFold: (key: string) => void;
  onPassRest: (key: string) => void;
}

/** One length of belt: a day, a week, or whatever the feed is sorted by. */
export const DayGroup = memo(function DayGroup(p: Props) {
  const { segment: s, first, shut, phone } = p;
  // The chute counts what's new in its name: "9 new since last night".
  const counted = first && s.key.startsWith("new");
  const name = counted
    ? `${s.left === s.total ? s.total : `${s.left} left of ${s.total}`} ${s.name.replace("New", "new").replace("Found", "found")}`
    : phone
      ? shortName(s.name)
      : s.name;
  return (
    <section data-segment={s.key} className={first ? "first" : undefined}>
      <div className="day-bar" data-flip={first ? undefined : "s:" + s.key}>
        {!first && <Lacing id={s.key} />}
        <h2>
          <button type="button" aria-expanded={!shut} onClick={() => p.onFold(s.key)}>
            {name}
          </button>
        </h2>
        {!counted && (
          <span className="left">
            {(shut && phone) || s.left === s.total ? plural(s.left, "job") : `${s.left} left of ${s.total}`}
          </span>
        )}
        {shut && (
          <button type="button" className="show" aria-label={`Show ${s.name}`} onClick={() => p.onFold(s.key)}>
            Show
          </button>
        )}
        {p.configured && s.left > 1 && (
          <button type="button" className="rest" onClick={() => p.onPassRest(s.key)}>
            {!shut ? "Pass the rest" : phone ? "Pass all" : `Pass all ${s.left}`}
            <span className="sr"> of {s.name}</span>
          </button>
        )}
        {first && <Curtain id="lip" />}
      </div>
      {shut ? (
        <p className="mix" data-flip={"m:" + s.key}>
          <Kinds kinds={s.items.map((i) => i.job.role)} />
        </p>
      ) : (
        <ol style={{ "--n": s.items.length } as React.CSSProperties}>
          {s.items.map((i) => {
            const id = i.job.id;
            return (
              <JobRow
                key={id}
                item={i}
                group={s.key}
                selected={id === p.selectedId}
                open={id === p.openId}
                busy={id === p.busyId}
                configured={p.configured}
                others={id === p.openId ? p.others : null}
                act={p.act}
              />
            );
          })}
        </ol>
      )}
    </section>
  );
});
