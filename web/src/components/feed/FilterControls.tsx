"use client";

import React, { useState } from "react";
import { FAMILIES } from "@/lib/families";
import { Small } from "../Art";
import { Dialog, SearchField, WordSelect } from "../controls";
import { plural } from "../words";
import { countFilters, type Filters, type Sort } from "./model";
import { AGES, MODES, ONLY, SORTS, SOURCES } from "./options";

export interface FilterProps {
  filters: Filters;
  change: (patch: Partial<Filters>) => void;
  clear: () => void;
  regions: { name: string; count: number }[];
  /** How many jobs of each kind the other filters leave. */
  kinds: Map<string, number>;
  /** Jobs matching right now. */
  matching: number;
}

const SEARCH = "Search title, company, skill or req ID";

/** The kinds of role. This is also the key to the packages. */
function KindList({ filters: f, change, kinds }: FilterProps) {
  return (
    <ul className="families" aria-label="Kind of role">
      {FAMILIES.map(({ key, label }) => (
        <li key={key}>
          <button type="button" aria-pressed={f.role === key} onClick={() => change({ role: f.role === key ? "" : key })}>
            <Small kind={key} />
            <span>{label}</span>
            <span className="n">{kinds.get(key) || 0}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Sentence({ filters: f, change, clear, regions }: FilterProps) {
  const places = [
    ["", "anywhere in the US"],
    ...regions.map((r) => [r.name, r.name === "United States" ? "United States, no state given" : r.name]),
  ] as [string, string][];
  return (
    <p className="sentence">
      Posted <WordSelect label="Posted" value={f.age} changed={!!f.age} options={AGES} onChange={(age) => change({ age })} />,{" "}
      <WordSelect label="Place" value={f.where} changed={!!f.where} options={places} onChange={(where) => change({ where })} />,{" "}
      <WordSelect label="Work mode" value={f.mode} changed={!!f.mode} options={MODES} onChange={(mode) => change({ mode })} />,
      from{" "}
      <WordSelect label="Source" value={f.source} changed={!!f.source} options={SOURCES} onChange={(source) => change({ source })} />
      . Only{" "}
      {ONLY.map(([key, text], i) => (
        <React.Fragment key={key}>
          <button type="button" className="toggle" aria-pressed={f[key]} onClick={() => change({ [key]: !f[key] })}>
            {text}
          </button>
          {i < ONLY.length - 1 ? ", " : ". "}
        </React.Fragment>
      ))}
      {f.view !== "passed" && (
        <>
          <WordSelect
            label="Order"
            value={f.sort}
            changed={f.sort !== "smart"}
            options={SORTS}
            onChange={(sort) => change({ sort: sort as Sort })}
          />
          .
        </>
      )}
      {countFilters(f) > 0 && (
        <>
          {" "}
          <button type="button" className="link" onClick={clear}>
            Clear filters
          </button>
        </>
      )}
    </p>
  );
}

/** Beside the belt. */
export function FilterControls(p: FilterProps) {
  return (
    <>
      <SearchField label="Search jobs" placeholder={SEARCH} value={p.filters.q} onChange={(q) => p.change({ q })} />
      <KindList {...p} />
      <Sentence {...p} />
    </>
  );
}

/** Where there's no room beside the belt: a link that opens the same choices. */
export function FilterLink(p: FilterProps) {
  const [open, setOpen] = useState(false);
  const on = countFilters(p.filters);
  return (
    <>
      <button type="button" className="link" data-filters onClick={() => setOpen(true)}>
        {on ? `Filter (${on})` : "Filter"}
      </button>
      {open && (
        <Dialog className="panel sheet" label="Search and filter" onClose={() => setOpen(false)}>
          <h2 tabIndex={-1} autoFocus>
            Filter
          </h2>
          <FilterControls {...p} />
          <button type="button" className="button" onClick={() => setOpen(false)}>
            Show {plural(p.matching, "job")}
          </button>
        </Dialog>
      )}
    </>
  );
}
