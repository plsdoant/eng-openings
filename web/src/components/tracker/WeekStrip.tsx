"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Application } from "@/lib/types";
import { draw, html } from "../Art";
import { plural, shortDate } from "../words";
import { daysBetween, isClosed } from "./status";

export interface Range {
  from: string;
  to: string;
}

const DAY = 864e5;
const LABELS = 22; // height of the dates under the rollers

/** A local date, some days back. */
export const isoAgo = (days: number) => {
  const d = new Date(Date.now() - days * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Week 0 is the seven days up to today. */
const weekOf = (a: Application, now: number) => Math.max(0, Math.floor(daysBetween(a.applied_date, now) / 7));
const rangeOf = (a: number, b: number): Range => ({
  from: isoAgo(Math.max(a, b) * 7 + 6),
  to: isoAgo(Math.min(a, b) * 7),
});

/** Applications on gravity rollers, one box each, by the week they were sent.
    Open ones stand, closed ones lie flat underneath. Drag, tap, or use the
    arrow keys and Enter to see only some weeks. */
export function WeekStrip({
  applications,
  range,
  onRange,
  phone,
}: {
  applications: Application[];
  range: Range | null;
  onRange: (r: Range | null) => void;
  phone: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const [reach, setReach] = useState(0); // the week the Tab key stops at
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const strip = useMemo(() => {
    const now = Date.now();
    const dated = applications.filter((a) => a.applied_date);
    const oldest = dated.reduce((n, a) => Math.max(n, weekOf(a, now)), 0);
    const most = phone ? Math.max(10, Math.min(14, Math.floor(width / 24))) : 26; // 24px to tap
    const count = Math.min(most, Math.max(phone ? 10 : 16, oldest + 1));
    const weeks = Array.from({ length: count }, () => ({ flat: [] as Application[], up: [] as Application[] }));
    let earlier = 0;
    for (const a of dated) {
      const w = weeks[weekOf(a, now)];
      if (!w) earlier++;
      else (isClosed(a) ? w.flat : w.up).push(a);
    }
    const wide = width / count;
    const bw = phone ? 6 : 13;
    const bh = phone ? 6 : 10;
    const across = Math.max(1, Math.floor((wide - 3) / (bw + 1.5)));
    const high = ({ flat, up }: (typeof weeks)[number]) =>
      Math.ceil(flat.length / across) * 3.1 + Math.ceil(up.length / across) * (bh + 1);
    const base = Math.round(Math.max(64, Math.max(...weeks.map(high)) + 8));
    const art = weeks.map(({ flat, up }, w) => {
      const x = width - (w + 1) * wide + 2;
      const under = Math.ceil(flat.length / across) * 3.1;
      const at = (i: number) => x + (i % across) * (bw + 1.5);
      // Waiting ones at the bottom, so those further on can be seen.
      const sorted = [...up].sort(
        (a, b) => Number(a.status !== "Waiting response") - Number(b.status !== "Waiting response")
      );
      return (
        flat.map((a, i) => draw.stage(a.status, at(i), base - bh - Math.floor(i / across) * 3.1, bw, bh)).join("") +
        sorted.map((a, i) => draw.stage(a.status, at(i), base - under - bh - Math.floor(i / across) * (bh + 1), bw, bh)).join("")
      );
    });
    return { weeks, count, earlier, wide, base, art };
  }, [applications, width, phone]);

  const { count, wide, base } = strip;
  const name = (w: number) => {
    const { flat, up } = strip.weeks[w];
    const r = rangeOf(w, w);
    return `${shortDate(r.from)} to ${shortDate(r.to)}, ${flat.length + up.length} sent, ${up.length} still open`;
  };
  const at = (clientX: number) => {
    const left = box.current!.getBoundingClientRect().left;
    return Math.max(0, Math.min(count - 1, Math.floor((width - (clientX - left)) / wide)));
  };
  const chosen = (w: number) => {
    if (drag) return w >= Math.min(...drag) && w <= Math.max(...drag);
    if (!range) return true;
    const r = rangeOf(w, w);
    return r.from <= range.to && r.to >= range.from;
  };
  const every = phone ? 5 : 3;

  return (
    <div ref={box}>
      {width > 0 && (
        <svg
          className="weeks"
          width={width}
          height={base + 8 + LABELS}
          role="group"
          aria-label="Applications by the week they were sent. Arrow keys move between weeks, Enter shows only that week. The list below has them all."
          onPointerDown={(e) => {
            if (e.button) return;
            if (e.pointerType !== "touch") e.currentTarget.setPointerCapture(e.pointerId);
            const w = at(e.clientX);
            setDrag([w, w]);
          }}
          onPointerMove={(e) => drag && e.pointerType !== "touch" && setDrag([drag[0], at(e.clientX)])}
          onPointerUp={() => {
            if (drag) onRange(rangeOf(...drag));
            setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
          onKeyDown={(e) => {
            const step = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
            if (step) {
              e.preventDefault();
              const next = Math.max(0, Math.min(count - 1, reach + step));
              setReach(next);
              e.currentTarget.querySelector<SVGElement>(`[data-week="${next}"]`)?.focus();
            } else if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onRange(rangeOf(reach, reach));
            } else if (e.key === "Escape" && range) onRange(null);
          }}
        >
          {strip.art.map((art, w) => (
            <g
              key={w}
              data-week={w}
              role="button"
              tabIndex={w === reach ? 0 : -1}
              aria-label={name(w)}
              aria-pressed={!!range && chosen(w)}
              opacity={chosen(w) ? undefined : 0.3}
              onFocus={() => setReach(w)}
            >
              <rect x={width - (w + 1) * wide} width={wide} height={base + 8} fill="transparent" />
              <g dangerouslySetInnerHTML={html(art)} />
            </g>
          ))}
          <g dangerouslySetInnerHTML={html(draw.rollers(width, base))} />
          {strip.art.map((_, w) => {
            if (w % every) return null;
            // The last one ends at the edge, so it is never cut.
            const last = w === 0 && wide < 44;
            return (
              <text key={w} x={last ? width : width - (w + 1) * wide + 2} y={base + 24} textAnchor={last ? "end" : "start"}>
                {shortDate(isoAgo(w * 7 + 6))}
              </text>
            );
          })}
        </svg>
      )}
      <p className="weeks-say" role="status">
        {range ? (
          <>
            Applied {shortDate(range.from)} to {shortDate(range.to)},{" "}
            {plural(
              applications.filter((a) => a.applied_date >= range.from && a.applied_date <= range.to).length,
              "application"
            )}
            .{" "}
            <button type="button" className="link" onClick={() => onRange(null)}>
              Clear dates
            </button>
          </>
        ) : (
          <>
            One box for each application, by the week you sent it. Flat ones are closed. {phone ? "Tap a week" : "Drag across weeks"} to
            see only {phone ? "that one" : "those"}.
            {strip.earlier > 0 && ` ${plural(strip.earlier, "older one")} ${strip.earlier === 1 ? "is" : "are"} only in the list.`}
          </>
        )}
      </p>
    </div>
  );
}
