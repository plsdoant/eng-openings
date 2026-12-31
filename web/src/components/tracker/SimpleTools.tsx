"use client";

import React, { useState } from "react";
import type { ApplicationStatus } from "@/lib/types";
import { Dialog, SearchField, Views } from "../controls";
import { plural } from "../words";
import { SORTS, type Filter, type Sort } from "./status";
import type { Range } from "./WeekStrip";

type Layout = "table" | "board";

const MORE: ApplicationStatus[] = ["Waiting response", "Saved", "No response", "Rejected", "Withdrawn"];

/** What narrows and orders the Tracker in the simple view. The dates set the
    same range that is picked on the rollers. */
export function SimpleTools({
  count,
  active,
  total,
  shown,
  phone,
  filter,
  setFilter,
  search,
  setSearch,
  range,
  setRange,
  sort,
  setSort,
  layout,
  setLayout,
}: {
  count: (s: ApplicationStatus) => number;
  active: number;
  total: number;
  shown: number;
  phone: boolean;
  filter: Filter;
  setFilter: (f: Filter) => void;
  search: string;
  setSearch: (s: string) => void;
  range: Range | null;
  setRange: (r: Range | null) => void;
  sort: Sort;
  setSort: (s: Sort) => void;
  layout: Layout;
  setLayout: (l: Layout) => void;
}) {
  const [open, setOpen] = useState(false);
  // Dates already chosen are never out of sight.
  const [dating, setDating] = useState(!!range);
  const from = range?.from || "";
  const to = range?.to || "";
  const pick = (r: Range) => setRange(r.from || r.to ? r : null);
  const more = MORE.find((s) => s === filter);

  const dates = (
    <span className="dates">
      <label>
        Applied from
        <input type="date" value={from} max={to || undefined} onChange={(e) => pick({ from: e.target.value, to })} />
      </label>
      <label>
        to
        <input type="date" value={to} min={from || undefined} onChange={(e) => pick({ from, to: e.target.value })} />
      </label>
    </span>
  );
  const clearDates = range && (
    <button type="button" className="link" onClick={() => setRange(null)}>
      Clear dates
    </button>
  );
  const order = (
    <select className="field" aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
      {SORTS.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );

  return (
    <>
      {layout === "table" && (
        <div className="simple-status">
          <Views<Filter>
            label="Status"
            value={filter}
            onChange={setFilter}
            items={[
              ["all", "All", total],
              ["active", "Open", active],
              ["Assessment", "Assessment", count("Assessment")],
              ["Interviewing", "Interviewing", count("Interviewing")],
              ["Offer", "Offer", count("Offer")],
            ]}
          />
          <select
            className="field"
            aria-label="More statuses"
            data-on={more ? "" : undefined}
            value={more || ""}
            onChange={(e) => setFilter((e.target.value as ApplicationStatus) || "active")}
          >
            <option value="">More</option>
            {MORE.map((s) => (
              <option key={s} value={s}>
                {s} {count(s).toLocaleString("en-US")}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="simple-tools">
        <SearchField
          label="Search applications"
          placeholder={phone ? "Search" : "Company, role, req ID, notes"}
          value={search}
          onChange={setSearch}
        />
        {phone ? (
          <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(true)}>
            Filter
          </button>
        ) : (
          <>
            {order}
            <button type="button" className="link" onClick={() => setLayout(layout === "table" ? "board" : "table")}>
              {layout === "table" ? "Show as board" : "Show as table"}
            </button>
            <button type="button" className="link" aria-expanded={dating} onClick={() => setDating(!dating)}>
              Dates
            </button>
            {dating && dates}
            {clearDates}
          </>
        )}
        {phone && clearDates}
      </div>
      {open && phone && (
        <Dialog className="panel sheet" label="Filter" onClose={() => setOpen(false)}>
          <h2 tabIndex={-1} autoFocus>
            Filter
          </h2>
          <div className="simple-filters">
            {dates}
            <label className="across">Order{order}</label>
            <label className="across">
              Shown as
              <select className="field" value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>
                <option value="table">List</option>
                <option value="board">Board</option>
              </select>
            </label>
          </div>
          <button type="button" className="button" onClick={() => setOpen(false)}>
            Show {plural(shown, "application")}
          </button>
        </Dialog>
      )}
    </>
  );
}
