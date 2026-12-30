"use client";

import React, { memo, useMemo, useState } from "react";
import type { CompanyRuleKind } from "@/lib/types";
import { familyOf } from "@/lib/families";
import { companyKey } from "@/lib/utils";
import { SearchField } from "./controls";
import { Kinds } from "./feed/DayGroup";
import { useEvent } from "./hooks";
import type { Workspace } from "./useWorkspace";
import { plural } from "./words";

interface Entry {
  /** What a rule on this company is stored under. */
  key: string;
  name: string;
  /** The kind of each open job. */
  kinds: string[];
  rule: CompanyRuleKind | null;
}

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];
const letterOf = (name: string) => {
  const c = name.charAt(0).toUpperCase();
  return /[A-Z]/.test(c) ? c : "#";
};

const Row = memo(function Row({
  entry: e,
  first,
  canChange,
  onRule,
}: {
  entry: Entry;
  /** The first of its letter, which the letters at the side jump to. */
  first: string | null;
  canChange: boolean;
  onRule: (e: Entry, rule: CompanyRuleKind) => void;
}) {
  return (
    <tr id={first ? `letter-${first}` : undefined} data-hidden={e.rule === "hide" || undefined}>
      <td>
        <span className="name">{e.name}</span>
        {e.rule === "prefer" && <span className="note strap">Preferred</span>}
        {e.rule === "hide" && <span className="note">Hidden</span>}
      </td>
      <td className="num">{e.kinds.length}</td>
      <td className="kinds">
        <Kinds kinds={e.kinds} />
      </td>
      <td className="c-acts">
        {canChange && (
          <>
            <button type="button" className="link" aria-label={`${e.rule === "prefer" ? "Stop preferring" : "Prefer"} ${e.name}`} onClick={() => onRule(e, "prefer")}>
              {e.rule === "prefer" ? "Stop preferring" : "Prefer"}
            </button>
            <button type="button" className="link" aria-label={`${e.rule === "hide" ? "Stop hiding" : "Hide"} ${e.name}`} onClick={() => onRule(e, "hide")}>
              {e.rule === "hide" ? "Stop hiding" : "Hide"}
            </button>
          </>
        )}
      </td>
    </tr>
  );
});

export function CompaniesView({ ws }: { ws: Workspace }) {
  const [find, setFind] = useState("");
  const [everyone, setEveryone] = useState(false);

  // One entry per company, even where a job, a rule and the list of boards
  // spell its name or key differently.
  const entries = useMemo(() => {
    const found = new Map<string, Entry>();
    const add = (name: string, key?: string) => {
      const id = companyKey(name);
      let e = found.get(id);
      if (!e) found.set(id, (e = { key: key ?? id, name, kinds: [], rule: null }));
      return e;
    };
    for (const j of ws.jobs) add(j.company, j.company_key).kinds.push(familyOf(j.family));
    for (const r of ws.companyRules) {
      const e = add(r.company_name, r.company_key);
      e.key = r.company_key;
      e.rule = r.rule;
    }
    for (const c of ws.companiesPolled) add(c);
    return [...found.values()].sort(
      (a, b) =>
        LETTERS.indexOf(letterOf(a.name)) - LETTERS.indexOf(letterOf(b.name)) ||
        a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true })
    );
  }, [ws.jobs, ws.companiesPolled, ws.companyRules]);

  const hiring = useMemo(() => entries.filter((e) => e.kinds.length > 0), [entries]);
  const typed = find.trim();
  const q = typed.toLowerCase();
  const shown = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : everyone ? entries : hiring;
  const listed = entries.some((e) => e.name.toLowerCase() === q || e.key === companyKey(typed));
  const starts = new Map<string, Entry>();
  for (const e of shown) if (!starts.has(letterOf(e.name))) starts.set(letterOf(e.name), e);

  const onRule = useEvent((e: Entry, rule: CompanyRuleKind) =>
    ws.setCompanyRule(e.name, e.key, e.rule === rule ? null : rule)
  );
  const rules = (kind: CompanyRuleKind, title: string, stop: string) => {
    const mine = ws.companyRules
      .filter((r) => r.rule === kind)
      .sort((a, b) => a.company_name.localeCompare(b.company_name));
    return (
      <p>
        <b>{title}</b>{" "}
        {mine.length ? (
          mine.map((r) => (
            <span key={r.company_key}>
              {r.company_name}
              {ws.configured && (
                <>
                  {" "}
                  <button type="button" className="link" aria-label={`${stop} ${r.company_name}`} onClick={() => ws.setCompanyRule(r.company_name, r.company_key, null)}>
                    Remove
                  </button>
                </>
              )}
            </span>
          ))
        ) : (
          <span className="muted">None</span>
        )}
      </p>
    );
  };

  return (
    <div className="companies">
      <div className="c-head">
        <h1 aria-live="polite">
          {q
            ? shown.length === 1
              ? "1 company matches."
              : `${shown.length ? plural(shown.length, "company", "companies") : "No companies"} match.`
            : hiring.length
              ? `${plural(hiring.length, "company", "companies")} hiring now.`
              : "No companies are hiring right now."}
        </h1>
        <SearchField label="Find a company" placeholder="Find a company" value={find} onChange={setFind} />
      </div>

      <div className="rules">
        {rules("prefer", "Preferred", "Stop preferring")}
        {rules("hide", "Hidden", "Stop hiding")}
        {!ws.companyRules.length && (
          <p className="muted">
            Prefer a company to keep its jobs at the top, or hide one to keep it out of your Inbox. Discord alerts
            don&apos;t change.
          </p>
        )}
      </div>

      {q && !listed && ws.configured && (
        <p className="c-add">
          {shown.length ? "Not the one you mean? " : `No company called ${typed} is being checked. `}
          <button type="button" className="link" onClick={() => ws.setCompanyRule(typed, companyKey(typed), "prefer")}>
            Prefer {typed} anyway
          </button>
          , or{" "}
          <button type="button" className="link" onClick={() => ws.setCompanyRule(typed, companyKey(typed), "hide")}>
            hide it
          </button>
          .
        </p>
      )}

      {shown.length > 0 && (
        <div className="c-body">
          <nav className="letters" aria-label="Jump to a letter">
            {LETTERS.map((l) =>
              starts.has(l) ? (
                <button key={l} type="button" aria-label={l === "#" ? "Numbers" : l} onClick={() => document.getElementById(`letter-${l}`)?.scrollIntoView()}>
                  {l}
                </button>
              ) : (
                <span key={l} aria-hidden="true">
                  {l}
                </span>
              )
            )}
          </nav>
          <table>
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col" className="num">Open jobs</th>
                <th scope="col" className="kinds">What they are</th>
                <th scope="col">
                  <span className="sr">Your rule</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const l = letterOf(e.name);
                return <Row key={e.key} entry={e} first={starts.get(l) === e ? l : null} canChange={ws.configured} onRule={onRule} />;
              })}
            </tbody>
          </table>
        </div>
      )}

      {!q && entries.length > hiring.length && (
        <p>
          <button type="button" className="link" onClick={() => setEveryone(!everyone)}>
            {everyone ? "Show only companies hiring now" : `Show all ${entries.length.toLocaleString("en-US")} companies checked`}
          </button>
        </p>
      )}
    </div>
  );
}
