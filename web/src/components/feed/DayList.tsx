"use client";

import React, { memo } from "react";
import { Dialog } from "../controls";
import { shortName } from "../words";
import type { Segment } from "./model";

/** The whole belt at a glance: a line for each group, as long as its jobs,
    with what's new in yellow. Choosing one goes there. */
export const DayList = memo(function DayList({ segments, onJump }: { segments: Segment[]; onJump: (key: string) => void }) {
  const most = Math.max(20, ...segments.map((s) => s.items.length));
  return (
    <nav className="days" aria-label="Days">
      {segments.map((s) => {
        const fresh = s.items.filter((i) => i.isNew).length;
        const width = (n: number) => `${((n / most) * 100).toFixed(1)}%`;
        return (
          <button key={s.key} type="button" onClick={() => onJump(s.key)}>
            <span>{shortName(s.name)}</span>
            <svg aria-hidden="true" width="100%" height="12">
              <rect y="2" height="8" width={width(s.items.length)} style={{ minWidth: 3 }} />
              {fresh > 0 && <rect className="fresh" y="2" height="8" width={width(fresh)} />}
            </svg>
            <span className="n">{s.left}</span>
          </button>
        );
      })}
    </nav>
  );
});

const KEYS: [string, string][] = [
  ["j or down", "Next job"],
  ["k or up", "Previous job"],
  ["Enter", "Open or close the job"],
  ["o", "Go to the posting"],
  ["a", "Mark applied"],
  ["x", "Pass, or restore"],
  ["u", "Undo, up to 50 times"],
  ["p", "Prefer the company, or stop"],
  ["h", "Hide the company, or stop"],
  ["/", "Search"],
  ["Esc", "Close"],
  ["?", "This list"],
];

export function KeyList({ onClose }: { onClose: () => void }) {
  return (
    <Dialog className="keylist" label="All keys" onClose={onClose}>
      <h2>All keys</h2>
      <dl>
        {KEYS.map(([k, what]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="button quiet" onClick={onClose}>
        Close
      </button>
    </Dialog>
  );
}

export function KeyLine({ onAll }: { onAll: () => void }) {
  return (
    <p className="keys">
      j and k move, Enter opens, x passes, a marks applied, u undoes.{" "}
      <button type="button" className="link" onClick={onAll}>
        All keys
      </button>
    </p>
  );
}
