"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { draw, html } from "../Art";
import { plural } from "../words";
import { JobDetail, type JobActions } from "./JobDetail";
import { Facts } from "./JobRow";
import type { Item, KnownJob } from "./model";
import { unbroken } from "../words";

const DRAWN = 108; // packages in the bin, latest ones
const WORTH_DRAWING = 12; // fewer than this look lost in it

/** The bin, seen from above. Oldest first, so the latest lie on top. */
function Bin({ list }: { list: Item[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  const rows = Math.min(6, Math.ceil(list.length / Math.max(1, Math.floor(width / 40))));
  const height = 40 + 13 * rows;
  const heap = useMemo(
    () => (width ? draw.heap(list.map((i) => ({ id: i.job.id, kind: i.job.role })).reverse(), width, height, 13) : ""),
    [list, width, height]
  );
  return (
    <div className="bin" aria-hidden="true" ref={ref}>
      <svg width="100%" height={height} dangerouslySetInnerHTML={html(heap)} />
    </div>
  );
}

export interface Hidden {
  key: string;
  name: string;
  jobs: number;
}

export function HiddenFrom({
  hidden,
  configured,
  onUnhide,
}: {
  hidden: Hidden[];
  configured: boolean;
  onUnhide: (key: string, name: string) => void;
}) {
  if (!hidden.length) return null;
  return (
    <section className="hidden-from">
      <h2>From companies you hid</h2>
      <ul className="passed">
        {hidden.map((c) => (
          <li key={c.key}>
            <div>
              <b>{c.name}</b>, {plural(c.jobs, "open job")}
            </div>
            {configured && (
              <button type="button" className="link" aria-label={`Stop hiding ${c.name}`} onClick={() => onUnhide(c.key, c.name)}>
                Stop hiding
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was passed on, latest first, then the companies whose jobs are hidden. */
export function PassedPage({
  headline,
  items,
  hidden,
  selectedId,
  openId,
  busyId,
  others,
  inline,
  configured,
  act,
  onUnhide,
  children,
}: {
  headline: string;
  items: Item[];
  hidden: Hidden[];
  selectedId: string | null;
  openId: string | null;
  busyId: string | null;
  others: KnownJob[];
  /** Details open in the list, because there's no room beside it. */
  inline: boolean;
  configured: boolean;
  act: JobActions;
  onUnhide: (key: string, name: string) => void;
  children?: React.ReactNode;
}) {
  const latest = useMemo(() => items.slice(0, DRAWN), [items]);
  return (
    <div className="passed-page">
      <h1 aria-live="polite" tabIndex={-1}>
        {headline}
      </h1>
      {items.length >= WORTH_DRAWING && <Bin list={latest} />}
      {children}
      <ul className="passed">
        {items.map((item) => {
          const { job } = item;
          const open = job.id === openId;
          return (
            <li key={job.id} data-job={job.id} data-flip={"j:" + job.id} data-sel={job.id === selectedId || undefined}>
              <div>
                <h3>
                  <button type="button" data-job-title={job.id} aria-expanded={open} onClick={() => act.open(job.id)}>
                    {unbroken(job.name)}
                  </button>
                </h3>
                <Facts item={{ ...item, isNew: false }} />
              </div>
              {configured && (
                <button
                  type="button"
                  className="link"
                  data-cross={job.id}
                  aria-label={`Restore ${job.name} at ${job.company}`}
                  onClick={() => act.pass(job.id, "button")}
                >
                  Restore
                </button>
              )}
              {open && inline && (
                <JobDetail item={item} beside={false} configured={configured} busy={busyId === job.id} others={others} act={act} />
              )}
            </li>
          );
        })}
      </ul>
      <HiddenFrom hidden={hidden} configured={configured} onUnhide={onUnhide} />
    </div>
  );
}
