"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FAMILIES } from "@/lib/families";
import type { ApplicationStatus, CompanyRuleKind } from "@/lib/types";
import { todayISO } from "@/lib/utils";
import { BeltEnd, Curtain, Trough } from "../Art";
import { Credit, Views } from "../controls";
import { keysBusy, useEvent, useMedia } from "../hooks";
import type { Workspace } from "../useWorkspace";
import { CHECK_EVERY, plural, safeUrl, sinceWords } from "../words";
import { DayGroup } from "./DayGroup";
import { DayList, KeyLine, KeyList } from "./DayList";
import { FilterControls, FilterLink } from "./FilterControls";
import { JobDetail, type JobActions } from "./JobDetail";
import {
  buildSegments,
  compare,
  countFilters,
  inView,
  isRecent,
  know,
  matchApplications,
  matches,
  NO_FILTERS,
  RECENT,
  readingOrder,
  type Item,
  type KnownJob,
  type Segment,
  type View,
} from "./model";
import { finish, groupOf, run, settle, shove, snapshot, type Snapshot } from "./motion";
import { HiddenFrom, PassedPage } from "./PassedPage";
import { SimpleDays, SimpleHead, SimpleList } from "./SimpleFeed";
import { Stations } from "./Stations";
import { useFilters } from "./useFilters";
import { lastVisit, leadWithNew, readFolds, saveFolds } from "./visit";

/** A row above this is under the bar that stays at the top. */
const UNDER_BAR = 24;
/** The same in the simple view, whose rows are half as high. */
const UNDER_DATE = 36;
/** With no more than this many matching, nothing is folded. */
const FEW = 80;
/** Refreshing this near the top shows the new jobs arriving. */
const NEAR_TOP = 200;
/** What the bin beside the belt holds. */
const IN_BIN = 34;

const num = (n: number) => n.toLocaleString("en-US");
const opened = Date.now();

interface Props {
  ws: Workspace;
  /** Words only: the same jobs and actions without the machine. */
  simple: boolean;
  onTrack: (appId: string) => void;
  onStage: (status: ApplicationStatus) => void;
  onChooseCompanies: () => void;
  onSeeTracker: () => void;
}

export function FeedView({ ws, simple, onTrack, onStage, onChooseCompanies, onSeeTracker }: Props) {
  const { filters, change, clear } = useFilters();
  const { view } = filters;
  const phone = useMedia("(max-width: 639px)");
  const wide = useMedia("(min-width: 1200px)");
  const beside = wide && !simple;
  const stacked = useMedia("(max-width: 999px)");
  const [before30] = useState(lastVisit);
  // On a first visit nothing is new until something arrives.
  const since = before30 ?? opened;
  const [folds, setFolds] = useState(() => readFolds(todayISO()));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // --- what is on the belt ---

  const known = useMemo(() => ws.jobs.map(know), [ws.jobs]);
  const keptItems = useRef(new Map<string, Item>());
  const { items, lead, fresh } = useMemo(() => {
    const rules = new Map(ws.companyRules.map((r) => [r.company_key, r.rule]));
    const passed = new Set(ws.dismissedJobs.map((d) => d.job_id));
    const apps = matchApplications(ws.jobs, ws.applications);
    const state = (job: KnownJob) => {
      const rule = rules.get(job.company_key) || null;
      const app = apps.get(job.id) || null;
      const gone = passed.has(job.id);
      return { rule, app, gone, open: !gone && rule !== "hide" && !app };
    };
    const found = (job: KnownJob) => job.first_seen_ts > since / 1000;
    const recent = known.filter((j) => (j.days < RECENT || found(j)) && state(j).open);
    const fresh = recent.filter(found).length;
    // When most jobs are new, marking them says nothing.
    const lead = leadWithNew(fresh, recent.length);
    const items = known.map((job): Item => {
      const { rule, app, gone, open } = state(job);
      const isNew = lead && found(job);
      // The same object while nothing about it changed, so its row can skip.
      const was = keptItems.current.get(job.id);
      if (was && was.job === job && was.rule === rule && was.app === app && was.passed === gone && was.isNew === isNew)
        return was;
      const item = { job, rule, app, passed: gone, isNew, open };
      keptItems.current.set(job.id, item);
      return item;
    });
    return { items, lead, fresh: lead ? fresh : recent.filter((j) => found(j) && j.days < RECENT).length };
  }, [known, ws.jobs, ws.companyRules, ws.dismissedJobs, ws.applications, since]);
  const byId = useMemo(() => new Map(items.map((i) => [i.job.id, i])), [items]);

  const totals = useMemo(() => {
    const open = items.filter((i) => i.open);
    const inbox = open.filter((i) => isRecent(i, lead)).length;
    return {
      inbox,
      older: open.length - inbox,
      preferred: open.filter((i) => i.rule === "prefer").length,
      passed: items.filter((i) => i.passed).length,
    };
  }, [items, lead]);

  const regions = useMemo(() => {
    const n = new Map<string, number>();
    for (const j of known) for (const r of j.regions) n.set(r, (n.get(r) || 0) + 1);
    const states = [...n.keys()].filter((r) => r !== "Remote" && r !== "United States").sort((a, b) => a.localeCompare(b));
    return ["Remote", ...states, "United States"].filter((r) => n.has(r)).map((name) => ({ name, count: n.get(name)! }));
  }, [known]);

  const filtered = countFilters(filters) > 0;
  const { shown, all, kinds } = useMemo(() => {
    const now = Date.now() / 1000;
    const all = items.filter((i) => matches(i, filters, now));
    const shown = all.filter((i) => inView(i, view, ws.handledHere)).sort(compare(filters.sort));
    if (view === "passed") {
      const at = new Map(ws.dismissedJobs.map((d) => [d.job_id, d.dismissed_at]));
      shown.sort((a, b) => (at.get(b.job.id) || "").localeCompare(at.get(a.job.id) || ""));
    }
    // Each kind is counted as if it were the only one chosen.
    const others = { ...filters, role: "" };
    const kinds = new Map<string, number>();
    for (const i of items) {
      if (!inView(i, view, ws.handledHere) || (view === "inbox" && !i.open) || !matches(i, others, now)) continue;
      if (view === "inbox" && !countFilters(others) && !isRecent(i, lead)) continue;
      kinds.set(i.job.role, (kinds.get(i.job.role) || 0) + 1);
    }
    return { shown, all: all.filter((i) => view !== "preferred" || i.rule === "prefer"), kinds };
  }, [items, filters, view, ws.handledHere, ws.dismissedJobs, lead]);

  // Settled when the filters change, so weeks don't open while jobs are passed.
  const few = useMemo(() => filtered && shown.length <= FEW, [filters, ws.jobs]); // eslint-disable-line react-hooks/exhaustive-deps

  const keptSegments = useRef(new Map<string, Segment>());
  const segments = useMemo(() => {
    if (view === "passed") return [];
    return buildSegments(shown, all, filters, since, lead).map((s) => {
      const was = keptSegments.current.get(s.key);
      const same =
        was &&
        was.name === s.name &&
        was.total === s.total &&
        was.items.length === s.items.length &&
        was.items.every((i, n) => i === s.items[n]);
      if (same) return was;
      keptSegments.current.set(s.key, s);
      return s;
    });
  }, [shown, all, filters, since, lead, view]);

  /** Weeks start folded and days open. `folds` holds the ones changed by hand. */
  const foldKey = (key: string) => (few ? "few:" : "") + key;
  const shut = useMemo(
    () => new Set(segments.filter((s) => (s.old && !few) !== folds.has((few ? "few:" : "") + s.key)).map((s) => s.key)),
    [segments, folds, few]
  );
  const order = useMemo(
    () => (view === "passed" ? shown.map((i) => i.job.id) : readingOrder(segments, shut)),
    [view, shown, segments, shut]
  );

  const openItem = openId ? byId.get(openId) : undefined;
  const others = useMemo<KnownJob[]>(() => {
    const job = openItem?.job;
    return job ? known.filter((j) => j.company_key === job.company_key && j.id !== job.id) : [];
  }, [known, openItem]);

  const bin = useMemo(
    () =>
      ws.dismissedJobs
        .flatMap((d) => byId.get(d.job_id) || [])
        .slice(0, IN_BIN)
        .map((i) => ({ id: i.job.id, kind: i.job.role }))
        .reverse(),
    [ws.dismissedJobs, byId]
  );
  const hidden = useMemo(() => {
    const now = Date.now() / 1000;
    const jobs = new Map<string, number>();
    for (const i of items)
      if (i.rule === "hide" && matches(i, filters, now)) jobs.set(i.job.company_key, (jobs.get(i.job.company_key) || 0) + 1);
    return ws.companyRules
      .filter((r) => jobs.has(r.company_key))
      .map((r) => ({ key: r.company_key, name: r.company_name, jobs: jobs.get(r.company_key)! }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items, filters, ws.companyRules]);

  // --- keeping the page still while the belt changes ---

  const before = useRef<
    (Snapshot & { order: Set<string>; had: { id: string; what: string } | null; undone: string[] | null }) | null
  >(null);
  const holdStill = useRef<{ id: string; top: number } | null>(null);
  /** An empty id means nothing is left to go to. */
  const focusNext = useRef<{ id: string; what: "title" | "cross"; scroll: boolean } | null>(null);
  const lastIndex = useRef(-1);
  /** Applied by a button that then goes away: where the focus belongs next. */
  const focusApplied = useRef<{ id: string; area: string } | null>(null);
  const flight = useRef<(() => void) | null>(null);
  const loadedJobs = useRef(ws.jobs);

  const row = (id: string) => root.current?.querySelector<HTMLElement>(`[data-job="${CSS.escape(id)}"]`) || null;
  const note = (undone?: string[]) => {
    if (!root.current) return;
    const el = document.activeElement;
    const id = el?.closest<HTMLElement>("[data-job]")?.dataset.job;
    const had = id ? { id, what: el!.matches("[data-cross]") ? "[data-cross]" : "[data-job-title]" } : null;
    before.current = { ...snapshot(root.current), order: new Set(order), had, undone: undone || null };
  };
  /** The row in hand stays 35 to 50% down the window, with the next in view. */
  const intoView = (el: HTMLElement) => {
    const { top } = el.getBoundingClientRect();
    const h = window.innerHeight;
    if (top > h * 0.5) window.scrollBy(0, top - h * 0.5);
    else if (top < h * 0.35) window.scrollBy(0, top - h * 0.35);
  };
  const noteChange = useEvent(note);
  useEffect(() => {
    ws.beforeChange.current = noteChange;
    return () => {
      ws.beforeChange.current = null;
    };
  }, [ws.beforeChange, noteChange]);

  useLayoutEffect(() => {
    const was = before.current;
    const hold = holdStill.current;
    const focus = focusNext.current;
    before.current = null;
    holdStill.current = null;
    focusNext.current = null;
    const page = root.current!;

    let arrived: Item[] = [];
    if (loadedJobs.current !== ws.jobs) {
      const had = new Set(loadedJobs.current.map((j) => j.id));
      arrived = had.size ? items.filter((i) => i.open && !had.has(i.job.id)) : [];
      loadedJobs.current = ws.jobs;
    }
    const atTop = window.scrollY < NEAR_TOP;

    if (hold) {
      const el = row(hold.id);
      if (el) window.scrollBy(0, el.getBoundingClientRect().top - hold.top);
    }
    if (was) {
      // Whatever was being read stays put if something changed above it.
      const kept = !hold && !(arrived.length && atTop) && was.hold && row(was.hold.id);
      if (kept && groupOf(kept) === was.hold!.group)
        window.scrollBy(0, kept.getBoundingClientRect().top - was.hold!.top);
      if (!simple && !(arrived.length && atTop && run(page, was.tops))) settle(page, was.tops);
    }
    flight.current?.();
    flight.current = null;

    if (focus) {
      const el = row(focus.id);
      const target =
        (focus.what === "cross" && el?.querySelector<HTMLElement>("[data-cross]")) ||
        el?.querySelector<HTMLElement>("[data-job-title]") ||
        page.querySelector<HTMLElement>("h1");
      target?.focus({ preventScroll: true });
      if (focus.scroll && el) intoView(el);
      lastIndex.current = Math.max(0, order.indexOf(focus.id));
    } else if (was?.undone) {
      // After an undo: the first of the jobs that came back.
      const back = order.find((id) => was.undone!.includes(id) && !was.order.has(id));
      const id = back ?? order.find((id) => was.undone!.includes(id));
      const el = id && row(id);
      if (el) {
        el.querySelector<HTMLElement>("[data-job-title]")!.focus({ preventScroll: true });
        const { top, bottom } = el.getBoundingClientRect();
        if (top < 60 || bottom > window.innerHeight - 60) intoView(el);
        lastIndex.current = order.indexOf(id);
        // The keys act on the job in hand, so it has to be this one.
        if (selectedId !== id) setSelectedId(id);
        if (openId && beside) setOpenId(id);
      } else {
        const home = segments.find((s) => s.items.some((i) => was.undone!.includes(i.job.id)));
        const name = home && page.querySelector<HTMLElement>(`[data-segment="${CSS.escape(home.key)}"] h2 button`);
        (name || page.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: true });
      }
    } else if (was?.had && document.activeElement === document.body && !(simple && focusApplied.current))
      (
        row(was.had.id)?.querySelector<HTMLElement>(was.had.what) ||
        row(was.had.id)?.querySelector<HTMLElement>("[data-job-title]") ||
        page.querySelector<HTMLElement>("h1")
      )?.focus({ preventScroll: true });

    const at = selectedId ? order.indexOf(selectedId) : -1;
    if (at >= 0) lastIndex.current = at;
    const applied = focusApplied.current;
    if (applied) {
      const now = document.activeElement as HTMLElement | null;
      const area = applied.area === ".slip" ? page.querySelector(".slip") : row(applied.id)?.querySelector(applied.area);
      const track = area?.querySelector<HTMLElement>("[data-track]");
      const again = busyId !== applied.id && area?.querySelector<HTMLElement>("[data-apply]");
      if (!area || (now !== document.body && !now?.closest(applied.area))) focusApplied.current = null;
      else if (track || again) {
        focusApplied.current = null;
        (track || (again as HTMLElement)).focus({ preventScroll: true });
      }
    }

    if (arrived.length)
      ws.say(
        `${plural(arrived.length, "new job")}.`,
        atTop ? [] : [{ label: "Show them", run: () => goTo(arrived[0].job.id, false) }]
      );
  });

  // --- moving around ---

  function moveTo(id: string | undefined) {
    if (!id || id === selectedId) return;
    if (openId && !beside) {
      const top = row(openId)?.getBoundingClientRect().top;
      if (top !== undefined) holdStill.current = { id, top };
    }
    focusNext.current = { id, what: "title", scroll: true };
    setSelectedId(id);
    if (openId) setOpenId(id);
  }

  function nextOf(id: string, gone: Set<string>): string | undefined {
    const at = order.indexOf(id);
    return (
      order.slice(at + 1).find((x) => !gone.has(x)) ?? order.slice(0, Math.max(0, at)).findLast((x) => !gone.has(x))
    );
  }

  /** `gone` are about to leave: go on to whatever takes this one's place. */
  function leave(id: string, gone: Set<string>, how: "button" | "detail" | "key") {
    if (root.current) finish(root.current);
    const next = nextOf(id, gone);
    const wasOpen = openId === id;
    if (!next) {
      setSelectedId(null);
      setOpenId(null);
      focusNext.current = { id: "", what: "title", scroll: false };
      return;
    }
    // It arrives where this one was, so the pointer or the eye can stay.
    const top = row(id)?.getBoundingClientRect().top;
    if (top !== undefined) holdStill.current = { id: next, top };
    focusNext.current = { id: next, what: how === "button" ? "cross" : "title", scroll: how === "key" };
    setSelectedId(how === "button" ? null : next);
    if (wasOpen) setOpenId(how === "button" ? null : next);
  }

  // --- actions ---

  function pass(id: string, how: "button" | "detail" | "key") {
    const item = byId.get(id);
    if (!item || !ws.configured || (item.app && !item.passed) || (item.rule === "hide" && !item.passed)) return;
    const undo = item.passed;
    const leaves = undo ? view === "passed" : view === "inbox" || view === "preferred";
    if (leaves) {
      if (!undo && !simple) flight.current = shove(row(id), root.current);
      leave(id, new Set([id]), how);
    }
    ws.dismiss([item.job], undo);
  }

  async function apply(id: string, status: "Waiting response" | "Saved" = "Waiting response") {
    const item = byId.get(id);
    if (!item || item.app || busyId === id) return;
    const from = document.activeElement?.closest<HTMLElement>(".slip, .acts, .row-acts");
    if (from) focusApplied.current = { id, area: [".acts", ".row-acts"].find((a) => from.matches(a)) || ".slip" };
    setBusyId(id);
    try {
      await ws.quickApply(item.job, status);
    } finally {
      setBusyId((b) => (b === id ? null : b));
    }
  }

  function setRule(id: string, rule: CompanyRuleKind | null, how: "detail" | "key" = "detail") {
    const item = byId.get(id);
    if (!item || !ws.configured) return;
    const key = item.job.company_key;
    const drops = rule === "hide" && (view === "inbox" || view === "preferred");
    // Preferring moves the company's jobs to the top, or out of this view.
    const moves =
      view === "preferred"
        ? rule !== "prefer"
        : view === "inbox" && filters.sort === "smart" && (rule === "prefer") !== (item.rule === "prefer");
    const gone = new Set(items.filter((i) => i.job.company_key === key).map((i) => i.job.id));
    // With only this company listed, there's nothing for them to move past.
    if (drops || (moves && (view === "preferred" || nextOf(id, gone)))) {
      leave(id, gone, how);
      if (how === "detail") {
        // Nobody asked for the next job, so it only takes the place.
        setSelectedId(null);
        setOpenId(null);
      }
    }
    ws.setCompanyRule(item.job.company, key, rule);
  }

  function toggleOpen(id: string) {
    if (root.current) finish(root.current);
    const top = row(id)?.getBoundingClientRect().top;
    note();
    if (top !== undefined) holdStill.current = { id, top };
    setSelectedId(id);
    setOpenId(openId === id ? null : id);
  }

  // Details of a job the filters just took off the belt.
  useEffect(() => {
    if (!openId || shown.some((i) => i.job.id === openId)) return;
    setOpenId(null);
    setSelectedId(null);
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps

  const wanted = useRef<{ id: string; open: boolean; tries: number } | null>(null);
  function goTo(id: string, open = true, tries = 0) {
    if (order.includes(id)) {
      wanted.current = null;
      focusNext.current = { id, what: "title", scroll: true };
      setSelectedId(id);
      setOpenId(open ? id : null);
      return;
    }
    if (tries > 2) return void (wanted.current = null);
    wanted.current = { id, open, tries: tries + 1 };
    const home = segments.find((s) => s.items.some((i) => i.job.id === id));
    if (home) fold(home.key);
    else change({ ...NO_FILTERS, view: byId.get(id)?.open ? "inbox" : "all" });
  }
  useEffect(() => {
    const w = wanted.current;
    if (w) goTo(w.id, w.open, w.tries);
  });

  function fold(key: string) {
    note();
    if (before.current) before.current.hold = null;
    const next = new Set(folds);
    if (!next.delete(foldKey(key))) next.add(foldKey(key));
    setFolds(next);
    saveFolds(todayISO(), next);
  }

  function passRest(key: string) {
    const segment = segments.find((s) => s.key === key);
    if (!segment) return;
    if (root.current) finish(root.current);
    // From here down, or all of it when it's folded.
    const rest = segment.items.filter(
      (i) => i.open && (shut.has(key) || (row(i.job.id)?.getBoundingClientRect().top ?? 0) > (simple ? UNDER_DATE : UNDER_BAR))
    );
    if (!rest.length) return;
    const gone = new Set(rest.map((i) => i.job.id));
    if (view !== "all") {
      const next = order.find((id) => order.indexOf(id) > order.indexOf(rest[rest.length - 1].job.id) && !gone.has(id));
      focusNext.current = { id: next || nextOf(rest[0].job.id, gone) || "", what: "title", scroll: false };
      if (selectedId && gone.has(selectedId)) setSelectedId(null);
    }
    if (openId && gone.has(openId)) setOpenId(null);
    ws.dismiss(
      rest.map((i) => i.job),
      false,
      segment.name
    );
  }

  const doOpen = useEvent(toggleOpen);
  const doPass = useEvent(pass);
  const doApply = useEvent(apply);
  const doRule = useEvent((id: string, rule: CompanyRuleKind | null) => setRule(id, rule));
  const doTrack = useEvent(onTrack);
  const doGo = useEvent((id: string) => goTo(id));
  const act = useMemo<JobActions>(
    () => ({ open: doOpen, pass: doPass, apply: doApply, rule: doRule, track: doTrack, goTo: doGo }),
    [doOpen, doPass, doApply, doRule, doTrack, doGo]
  );
  const onFold = useEvent(fold);
  const onPassRest = useEvent(passRest);
  const onStation = useEvent(onStage);
  const onJump = useEvent((key: string) => {
    const el = root.current?.querySelector(`[data-segment="${CSS.escape(key)}"]`);
    if (el) window.scrollBy(0, el.getBoundingClientRect().top);
  });

  const onKey = useEvent((e: KeyboardEvent) => {
    if (keysBusy(e)) return;
    if (e.key === "?") {
      e.preventDefault();
      return setShowKeys(true);
    }
    if (e.key === "Escape") {
      if (openId) {
        const id = openId;
        toggleOpen(id);
        focusNext.current = { id, what: "title", scroll: false };
      }
      return;
    }
    if (e.key === "u" && !e.repeat) return ws.undoLast();
    if (!order.length) return;
    const at = selectedId ? order.indexOf(selectedId) : -1;
    const step = (i: number) => {
      e.preventDefault();
      moveTo(order[Math.max(0, Math.min(i, order.length - 1))]);
    };
    if (e.key === "j" || e.key === "ArrowDown") return step(at >= 0 ? at + 1 : Math.max(0, lastIndex.current));
    if (e.key === "k" || e.key === "ArrowUp") return step((at >= 0 ? at : lastIndex.current) - 1);
    // After the Pass button nothing is chosen, but keys act on the row in hand.
    const id = selectedId ?? (e.target as HTMLElement).closest<HTMLElement>("[data-job]")?.dataset.job;
    const item = id ? byId.get(id) : undefined;
    if (!id || !item || !order.includes(id) || e.repeat) return;
    if (e.key === "Enter") {
      // A focused button or link handles its own Enter.
      if ((e.target as HTMLElement).closest("button, a, summary")) return;
      e.preventDefault();
      toggleOpen(id);
    } else if (e.key === "o") {
      const url = safeUrl(item.job.url);
      if (url) window.open(url, "_blank", "noopener");
    } else if (!ws.configured) return;
    else if (e.key === "a") apply(id);
    else if (e.key === "x") pass(id, "key");
    else if (e.key === "p") setRule(id, item.rule === "prefer" ? null : "prefer", "key");
    else if (e.key === "h") setRule(id, item.rule === "hide" ? null : "hide", "key");
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  // --- the page ---

  const recent = shown.filter((i) => isRecent(i, lead)).length;
  const none = !segments.length;
  // The belt can be cleared: older weeks don't count, and stay below.
  const cleared = view === "inbox" && !filtered && ws.jobs.length > 0 && segments.every((s) => s.old);
  const bare = none || cleared;
  const newLeads = !bare && segments[0]?.key.startsWith("new") && !shut.has(segments[0].key);
  const ofWhich = recent < shown.length ? `, ${recent ? num(recent) : "none"} from the past two weeks` : "";
  /** Otherwise old and new are mixed, and the headline counts them all. */
  const byDay = filters.sort !== "pay" && filters.sort !== "company";
  const headline = !ws.jobs.length
    ? "No openings yet."
    : filtered
      ? shown.length
        ? `${num(shown.length)} ${shown.length === 1 ? "matches" : "match"}${view === "inbox" ? ofWhich : ""}.`
        : "Nothing matches."
      : view === "passed"
        ? totals.passed
          ? `Passed on ${num(totals.passed)}.`
          : "Nothing passed yet."
        : view === "preferred"
          ? totals.preferred
            ? `${num(totals.preferred)} to sort at companies you prefer.`
            : "No preferred jobs."
        : view === "all"
          ? `${plural(items.length, "open job")}.`
        : !byDay && shown.length
          ? `${num(shown.length)} to sort${ofWhich}.`
        : !totals.inbox
          ? "Nothing left to sort."
          : `${num(totals.inbox)} to sort${
              newLeads || (!before30 && !fresh)
                ? ""
                : `, ${fresh ? `${num(fresh)} new` : "nothing new"} since ${sinceWords(since)}`
            }.`;

  const views: [View, string, number][] = [
    ["inbox", "Inbox", totals.inbox],
    ["preferred", "Preferred", totals.preferred],
    ["all", "All open", items.length],
    ["passed", "Passed", totals.passed],
  ];
  const onView = (v: View) => {
    setOpenId(null);
    setSelectedId(null);
    change({ view: v });
  };
  const viewWords = (
    <Views
      label="Which jobs to show"
      value={view}
      items={views}
      brief={["all", "passed"]}
      onChange={onView}
    />
  );
  const filterProps = { filters, change, clear, regions, kinds, matching: view === "inbox" && !filtered ? totals.inbox : shown.length };
  const clearLink = (
    <button type="button" className="link" onClick={clear}>
      Clear filters
    </button>
  );
  const nothing = !ws.jobs.length ? (
    <p>
      {simple ? "Openings appear here" : "Jobs come down the belt"} after the next check, which runs every {CHECK_EVERY} minutes.
    </p>
  ) : filtered ? (
    <>
      <p>
        None of the{" "}
        {num(view === "all" ? items.length : view === "preferred" ? totals.preferred : totals.inbox + totals.older)}{" "}
        open jobs match.
      </p>
      {clearLink}
    </>
  ) : view === "preferred" ? (
    <>
      <p>Nothing open at companies you prefer.</p>
      <button type="button" className="link" onClick={onChooseCompanies}>
        Choose companies
      </button>
    </>
  ) : (
    <Done ws={ws} older={totals.older} onPassed={() => change({ view: "passed" })} onTracker={onSeeTracker} />
  );
  const nonePassed =
    !shown.length &&
      (filtered ? (
        <p>None of the {plural(totals.passed, "job")} you passed on match. {clearLink}</p>
      ) : (
        <p>You haven&apos;t passed on anything. Passed jobs land here, and you can bring them back.</p>
      ));
  const oldWords = `Older than two weeks, still open.${view === "inbox" ? " Not counted above." : ""}`;
  const onUnhide = (key: string, name: string) => ws.setCompanyRule(name, key, null);
  const firstOld = !byDay ? undefined : segments.find((s) => s.old)?.key;

  if (simple) {
    const rows = { selectedId, openId, busyId, others, configured: ws.configured, stacked, phone, act };
    return (
      <div className="feed" ref={root}>
        <SimpleHead
          {...filterProps}
          headline={headline}
          views={views}
          phone={phone}
          any={ws.jobs.length > 0}
          onView={onView}
        />
        {view === "passed" ? (
          <>
            {nonePassed && <div className="simple-none">{nonePassed}</div>}
            <SimpleList items={shown} unsaid="Passed" {...rows} />
            <HiddenFrom hidden={hidden} configured={ws.configured} onUnhide={onUnhide} />
          </>
        ) : (
          <>
            {bare && <div className="simple-none">{nothing}</div>}
            <SimpleDays
              segments={segments}
              shut={shut}
              oldFrom={filtered ? undefined : firstOld}
              oldWords={oldWords}
              preferredOnly={view === "preferred"}
              onFold={onFold}
              onPassRest={onPassRest}
              {...rows}
            />
          </>
        )}
        {!phone && shown.length > 0 && <KeyLine onAll={() => setShowKeys(true)} />}
        <div className="foot-credit">
          <Credit />
        </div>
        {showKeys && <KeyList onClose={() => setShowKeys(false)} />}
      </div>
    );
  }

  return (
    <div className="feed" ref={root}>
      {!beside && (
        <div className="bar">
          {viewWords}
          {ws.jobs.length > 0 && <FilterLink {...filterProps} />}
        </div>
      )}

      {view === "passed" ? (
        <PassedPage
          headline={headline}
          items={shown}
          hidden={hidden}
          selectedId={selectedId}
          openId={openId}
          busyId={busyId}
          others={others}
          inline={!beside}
          configured={ws.configured}
          act={act}
          onUnhide={onUnhide}
        >
          {nonePassed}
        </PassedPage>
      ) : (
        <div className="machine">
          <header className={bare ? "hood alone" : "hood"}>
            <h1 aria-live="polite" tabIndex={-1}>
              {headline}
            </h1>
          </header>
          <div className="run">
            <div className="belt">
              {bare && (
                <div className="bare">
                  <Curtain id="bare" />
                  {nothing}
                </div>
              )}
              {segments.map((s, i) => {
                const mine = (id: string | null) => (id && s.items.some((x) => x.job.id === id) ? id : null);
                return (
                  <React.Fragment key={s.key}>
                    {s.key === firstOld && !filtered && (
                      <p className="old-say">{oldWords}</p>
                    )}
                    <DayGroup
                      segment={s}
                      first={i === 0 && !bare}
                      shut={shut.has(s.key)}
                      phone={phone}
                      selectedId={mine(selectedId)}
                      openId={mine(openId)}
                      busyId={mine(busyId)}
                      others={!beside && mine(openId) ? others : null}
                      configured={ws.configured}
                      act={act}
                      onFold={onFold}
                      onPassRest={onPassRest}
                    />
                  </React.Fragment>
                );
              })}
              <div className="belt-foot" data-flip="end">
                <BeltEnd />
              </div>
            </div>
          </div>
          <Trough list={bin} />
          <div className="fly" aria-hidden="true" />
        </div>
      )}

      {beside && (
        <aside className="side" aria-label="Views, filters and details">
          <div className="controls">
            {viewWords}
            {ws.jobs.length > 0 && <FilterControls {...filterProps} />}
          </div>
          <div className="stick" key={openItem ? openItem.job.id : "days"}>
            {openItem ? (
              <JobDetail item={openItem} beside configured={ws.configured} busy={busyId === openId} others={others} act={act} />
            ) : (
              segments.length > 0 && (
                <>
                  <DayList segments={segments} onJump={onJump} />
                  <KeyLine onAll={() => setShowKeys(true)} />
                </>
              )
            )}
            <Credit />
          </div>
        </aside>
      )}

      {view !== "passed" && ws.jobs.length > 0 && (
        <Stations applications={ws.applications} phone={phone} onStage={onStation} />
      )}
      {!beside && (
        <div className="foot-credit">
          <Credit />
        </div>
      )}
      {showKeys && <KeyList onClose={() => setShowKeys(false)} />}
    </div>
  );
}

/** Nothing left to sort. */
function Done({
  ws,
  older,
  onPassed,
  onTracker,
}: {
  ws: Workspace;
  older: number;
  onPassed: () => void;
  onTracker: () => void;
}) {
  const today = todayISO();
  const day = new Date().toDateString();
  const passed = ws.dismissedJobs.filter((d) => new Date(d.dismissed_at).toDateString() === day).length;
  const applied = ws.applications.filter((a) => a.applied_date === today && a.status !== "Saved").length;
  const next = ws.pollMeta?.generated_at
    ? Math.ceil((ws.pollMeta.generated_at + CHECK_EVERY * 60 - Date.now() / 1000) / 60)
    : 0;
  const did = [passed && `passed on ${num(passed)}`, applied && `applied to ${num(applied)}`].filter(Boolean);
  return (
    <>
      <p>
        {did.length > 0 && `Today you ${did.join(" and ")}. `}
        {next > 0 && `Next check in about ${plural(next, "minute")}. `}
        {older > 0 && `${num(older)} older ${older === 1 ? "job is" : "jobs are"} still open below.`}
      </p>
      <button type="button" className="link" onClick={onPassed}>
        See passed
      </button>{" "}
      <button type="button" className="link" onClick={onTracker}>
        Open Tracker
      </button>
    </>
  );
}
