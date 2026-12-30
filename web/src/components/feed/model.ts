/* What is in the feed and in what order. No drawing and no controls in here. */

import type { Application, CompanyRuleKind, Job } from "@/lib/types";
import {
  hasWorkAuthRestriction,
  hourlyEquivalent,
  isGradOnly,
  normalizeRoleKey,
  placesMeet,
  regionsOf,
  workModeOf,
} from "@/lib/utils";
import { familyOf, type Family } from "@/lib/families";
import { cleanTitle, dayName, daysAgo, sinceWords, weekName } from "../words";

export type View = "inbox" | "preferred" | "all" | "passed";
export type Sort = "smart" | "found" | "newest" | "pay" | "company";

export interface Filters {
  view: View;
  q: string;
  role: string;
  age: string;
  mode: string;
  source: string;
  where: string;
  undergrad: boolean;
  open: boolean;
  pay: boolean;
  sort: Sort;
}

export const NO_FILTERS: Omit<Filters, "view" | "sort"> = {
  q: "",
  role: "",
  age: "",
  mode: "",
  source: "",
  where: "",
  undergrad: false,
  open: false,
  pay: false,
};

export function countFilters(f: Filters): number {
  return (Object.keys(NO_FILTERS) as (keyof typeof NO_FILTERS)[]).filter((k) =>
    typeof f[k] === "string" ? (f[k] as string).trim() : f[k]
  ).length;
}

/** A job plus everything about it that never changes while it is open. */
export interface KnownJob extends Job {
  name: string;
  role: Family;
  regions: string[];
  mode: ReturnType<typeof workModeOf>;
  gradOnly: boolean;
  restricted: boolean;
  hourly: number;
  when: number;
  days: number;
  text: string;
}

export function know(j: Job): KnownJob {
  const when = j.posted_ts || j.first_seen_ts;
  const name = cleanTitle(j.title);
  return {
    ...j,
    name,
    role: familyOf(j.family),
    regions: regionsOf(j.locations),
    mode: workModeOf(j),
    gradOnly: isGradOnly(j),
    restricted: hasWorkAuthRestriction(j),
    hourly: hourlyEquivalent(j.details?.pay),
    when,
    days: daysAgo(when),
    text: [name, j.company, j.req_id || "", ...j.locations, ...(j.details?.skills || [])]
      .join(" ")
      .toLowerCase(),
  };
}

export interface Item {
  job: KnownJob;
  rule: CompanyRuleKind | null;
  passed: boolean;
  app: Application | null;
  isNew: boolean;
  /** Still waiting for a decision, so it counts towards what's left. */
  open: boolean;
}

/** Match jobs to tracked applications by id, then company and req ID, then
    company, title and place. An application made from one listing, or with a
    req ID of its own, is never taken for another. */
export function matchApplications(jobs: Job[], applications: Application[]) {
  const map = new Map<string, Application>();
  const byCompany = new Map<string, Application[]>();
  for (const a of applications) {
    if (a.job_id) map.set(a.job_id, a);
    const list = byCompany.get(a.company_key) || [];
    list.push(a);
    byCompany.set(a.company_key, list);
  }
  for (const j of jobs) {
    if (map.has(j.id)) continue;
    const sameCo = byCompany.get(j.company_key);
    if (!sameCo?.length) continue;
    if (j.req_id) {
      const req = j.req_id.toLowerCase();
      const hit = sameCo.find((a) => a.req_id && a.req_id.toLowerCase() === req);
      if (hit) {
        map.set(j.id, hit);
        continue;
      }
    }
    const role = normalizeRoleKey(j.title);
    if (role) {
      const hit = sameCo.find(
        (a) =>
          normalizeRoleKey(a.role) === role &&
          !a.job_id &&
          !(a.req_id && j.req_id) &&
          placesMeet(a.locations, j.locations)
      );
      if (hit) map.set(j.id, hit);
    }
  }
  return map;
}

export const isPassed = (i: Item) => i.passed || i.rule === "hide";

export function inView(i: Item, view: View, handled: Set<string>): boolean {
  if (view === "all") return true;
  if (view === "passed") return i.passed;
  if (view === "preferred" && i.rule !== "prefer") return false;
  return !isPassed(i) && (!i.app || handled.has(i.job.id));
}

export function matches(i: Item, f: Filters, now: number): boolean {
  const j = i.job;
  const q = f.q.trim().toLowerCase();
  return !(
    (f.role && j.role !== f.role) ||
    (f.age && j.when < now - Number(f.age) * 86400) ||
    (f.mode && j.mode !== f.mode) ||
    (f.source && j.source !== f.source) ||
    (f.where && !j.regions.includes(f.where)) ||
    (f.undergrad && j.gradOnly) ||
    (f.open && j.restricted) ||
    (f.pay && !j.details?.pay) ||
    (q && !j.text.includes(q))
  );
}

export function compare(sort: Sort) {
  return (a: Item, b: Item): number => {
    const x = a.job;
    const y = b.job;
    if (sort === "smart")
      return (
        Number(b.rule === "prefer") - Number(a.rule === "prefer") ||
        y.when - x.when
      );
    if (sort === "found")
      return y.first_seen_ts - x.first_seen_ts || y.posted_ts - x.posted_ts;
    if (sort === "newest")
      return y.posted_ts - x.posted_ts || y.first_seen_ts - x.first_seen_ts;
    if (sort === "pay") return y.hourly - x.hourly || y.posted_ts - x.posted_ts;
    return x.company.localeCompare(y.company) || y.posted_ts - x.posted_ts;
  };
}

/** Days that count as "to sort". Older jobs wait below, folded by week. */
export const RECENT = 14;

/** Whether a job goes with the new ones, above everything else. */
export const leads = (i: Item, f: Filters, lead: boolean) =>
  lead && i.isNew && f.sort === "smart" && f.view === "inbox";

/** Whether a job counts as still to sort: from the past two weeks, or standing
    with the new ones because it was only just found. */
export const isRecent = (i: Item, lead: boolean) => i.job.days < RECENT || (lead && i.isNew);

/** Which group a job belongs to, what it is called, and where it comes. */
function groupOf(i: Item, f: Filters, since: number | null, lead: boolean): [string, string, number] {
  const day = (ts: number): [string, string, number] => {
    const n = daysAgo(ts);
    if (n < RECENT) return ["d" + n, dayName(n), 100 + n];
    const week = Math.floor((n - RECENT) / 7);
    return ["w" + week, weekName(RECENT + week * 7), 200 + week];
  };
  const j = i.job;
  switch (f.sort) {
    case "smart":
      if (since && leads(i, f, lead)) return ["new" + since, `New since ${sinceWords(since)}`, -1];
      return i.rule === "prefer" && f.view !== "preferred" && j.days < RECENT
        ? ["preferred", "Preferred companies", 0]
        : day(j.when);
    case "newest":
      return j.posted_ts ? day(j.posted_ts) : ["undated", "No posting date", 150];
    case "found":
      return since && i.isNew
        ? ["new" + since, `Found since ${sinceWords(since)}`, 0]
        : day(j.first_seen_ts);
    case "pay":
      if (!j.hourly) return ["p0", "Pay not listed", 9];
      if (j.hourly >= 40) return ["p40", "$40 an hour and up", 1];
      if (j.hourly >= 30) return ["p30", "$30 to $40 an hour", 2];
      if (j.hourly >= 20) return ["p20", "$20 to $30 an hour", 3];
      return ["p10", "Under $20 an hour", 4];
    case "company": {
      const c = j.company.trim().charAt(0).toUpperCase();
      return /[A-Z]/.test(c) ? ["c" + c, c, c.charCodeAt(0)] : ["c#", "0 to 9", 1];
    }
  }
}

export interface Segment {
  key: string;
  name: string;
  /** A week from before the days that count. */
  old: boolean;
  items: Item[];
  /** Jobs still to sort, and how many there were to begin with. */
  left: number;
  total: number;
}

/** The feed from top to bottom: one segment per day, or per whatever it is
    sorted by. shown is what passes the filters, in order; all is everything
    in this view, for "3 of 12 left". */
export function buildSegments(
  shown: Item[],
  all: Item[],
  f: Filters,
  since: number | null,
  lead: boolean
): Segment[] {
  const groups = new Map<string, { name: string; rank: number; items: Item[] }>();
  for (const i of shown) {
    const [key, name, rank] = groupOf(i, f, since, lead);
    const g = groups.get(key);
    if (g) g.items.push(i);
    else groups.set(key, { name, rank, items: [i] });
  }
  const totals = new Map<string, number>();
  for (const i of all) {
    const [key] = groupOf(i, f, since, lead);
    totals.set(key, (totals.get(key) || 0) + 1);
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].rank - b[1].rank)
    .map(([key, g]) => ({
      key,
      name: g.name,
      old: key[0] === "w",
      items: g.items,
      left: g.items.filter((i) => i.open).length,
      total: totals.get(key) || g.items.length,
    }));
}

export function readingOrder(segments: Segment[], folded: Set<string>): string[] {
  return segments
    .filter((s) => !folded.has(s.key))
    .flatMap((s) => s.items)
    .map((i) => i.job.id);
}
