"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Application,
  ApplicationStatus,
  CompanyRule,
  CompanyRuleKind,
  DismissedJob,
  Job,
  WatcherPollMeta,
} from "@/lib/types";
import { companyKey, todayISO } from "@/lib/utils";
import { guestFetch, isGuest } from "./guest";
import { isSimple } from "./hooks";
import { plural } from "./words";

export interface ToastAction {
  label: string;
  run: () => void;
}
export interface Toast {
  msg: string;
  isError?: boolean;
  actions: ToastAction[];
}

/** What a form needs to know: null when saved, otherwise why it wasn't. */
export type SaveResult = Promise<string | null>;

export interface NewApplication {
  company: string;
  role: string;
  req_id: string;
  status: ApplicationStatus;
  applied_date: string;
  job_url: string;
  locations: string[];
  source: string;
  notes: string;
}

const NETWORK_ERROR = "Can't reach the server.";
const AT_ONCE = 5;
/** Where a job is when it isn't passed on. */
const where = () => (isSimple() ? "list" : "belt");

/** Fetch JSON without ever throwing, so no failed action goes unreported. */
export async function requestJson(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: any; error: string }> {
  let res: Response;
  try {
    res = await (isGuest() ? guestFetch : fetch)(url, init);
  } catch {
    return { ok: false, status: 0, data: {}, error: NETWORK_ERROR };
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return { ok: true, status: res.status, data, error: "" };
  return {
    ok: false,
    status: res.status,
    data: data || {},
    error:
      res.status === 401
        ? "You've been signed out. Reload to sign in again."
        : data?.error || `The server returned an error (${res.status}).`,
  };
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** The one reason that trying again won't fix. */
const signedOut = (reason: string) => (/signed out/.test(reason) ? ` ${reason}` : "");

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : s + ".");

export function useWorkspace() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [companyRules, setCompanyRules] = useState<CompanyRule[]>([]);
  const [dismissedJobs, setDismissedJobs] = useState<DismissedJob[]>([]);
  const [pollMeta, setPollMeta] = useState<WatcherPollMeta | null>(null);
  const [companiesPolled, setCompaniesPolled] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  /** Applied or saved since the last load: these stay on the list. */
  const [handledHere, setHandledHere] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<Toast | null>(null);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The feed notes where everything is just before the list changes. After an
      undo it is given the jobs concerned, and moves the focus to the first. */
  const beforeChange = useRef<((undone?: string[]) => void) | null>(null);
  const undoStack = useRef<{ run: () => void }[]>([]);
  /** Requests for one job run in order, so an undo can't overtake its pass. */
  const lanes = useRef(new Map<string, Promise<unknown>>());
  const wanted = useRef(new Map<string, boolean>());
  const failed = useRef<{ jobs: Job[]; undo: boolean } | null>(null);
  const latest = useRef({ applications, companyRules });
  latest.current = { applications, companyRules };

  // --- messages ---

  const say = useCallback(
    (msg: string, actions: ToastAction[] = [], isError = false) => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      if (!isError) failed.current = null;
      setToast({ msg, actions, isError });
      toastTimer.current = setTimeout(
        () => {
          setToast(null);
          failed.current = null;
        },
        isError ? 12000 : actions.length ? 7000 : 3000
      );
    },
    []
  );

  const closeToast = useCallback(() => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    failed.current = null;
    setToast(null);
  }, []);

  function remember(run: () => void): ToastAction & { forget: () => void } {
    const entry = { run };
    undoStack.current = [...undoStack.current.slice(-49), entry];
    const forget = () => {
      undoStack.current = undoStack.current.filter((e) => e !== entry);
    };
    return {
      label: "Undo",
      forget,
      run: () => {
        forget();
        run();
      },
    };
  }

  function undoLast() {
    const entry = undoStack.current.pop();
    if (entry) {
      closeToast();
      entry.run();
    }
    else say("Nothing to undo.");
  }

  // --- loading ---

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    const { ok, status, data, error } = await requestJson("/api/workspace", {
      cache: "no-store",
    });
    if (status === 401) {
      window.location.href = "/login";
      return;
    }
    if (ok) {
      if (isRefresh) beforeChange.current?.();
      setConfigured(Boolean(data.configured));
      setUserEmail(data.userEmail || null);
      setJobs(data.jobs || []);
      setApplications(data.applications || []);
      setCompanyRules(data.companyRules || []);
      setDismissedJobs(data.dismissedJobs || []);
      setPollMeta(data.pollMeta || null);
      setCompaniesPolled(data.companiesPolled || []);
      setHandledHere(new Set());
      setLoadedAt(Date.now());
      setLoadError(null);
    } else {
      setLoadError(error);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  // --- passing ---

  function setDismissedLocally(list: Job[], dismissed: boolean, isUndo = false) {
    const ids = new Set(list.map((j) => j.id));
    beforeChange.current?.(isUndo ? [...ids] : undefined);
    setDismissedJobs((prev) => {
      const rest = prev.filter((d) => !ids.has(d.job_id));
      if (!dismissed) return rest;
      const at = new Date().toISOString();
      return [
        ...list.map((j) => ({
          job_id: j.id,
          company: j.company,
          title: j.title,
          dismissed_at: at,
        })),
        ...rest,
      ];
    });
  }

  function sendDismiss(job: Job, undo: boolean) {
    const send = () =>
      undo
        ? requestJson(`/api/jobs/dismiss?job_id=${encodeURIComponent(job.id)}`, {
            method: "DELETE",
          })
        : requestJson(
            "/api/jobs/dismiss",
            jsonInit("POST", {
              job_id: job.id,
              company: job.company,
              title: job.title,
            })
          );
    const next = (lanes.current.get(job.id) || Promise.resolve()).then(send);
    lanes.current.set(job.id, next);
    return next;
  }

  /** Pass on (or bring back) any number of jobs as one action. */
  async function dismiss(list: Job[], undo = false, from?: string, isUndo = false) {
    if (!list.length) return;
    list.forEach((j) => wanted.current.set(j.id, !undo));
    setDismissedLocally(list, !undo, isUndo);
    const many = list.length > 1;
    const back = remember(() => dismiss(list, !undo, from, true));
    if (isUndo) {
      back.forget();
      say("Undone.");
    } else if (undo)
      say(many ? `${plural(list.length, "job")} are back on the ${where()}.` : `${list[0].company} is back on the ${where()}.`, [back]);
    else
      say(many ? `Passed on ${list.length}${from ? ` from ${from}` : ""}.` : `Passed on ${list[0].company}.`, [back]);

    const lost: Job[] = [];
    let reason = "";
    const queue = [...list];
    await Promise.all(
      Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const { ok, error } = await sendDismiss(job, undo);
          if (!ok) {
            lost.push(job);
            reason = error;
          }
        }
      })
    );
    // Leave alone anything the owner has changed again in the meantime.
    const kept = lost.filter((j) => wanted.current.get(j.id) === !undo);
    if (!kept.length) return;
    setDismissedLocally(kept, undo);

    // Several quick failures become one message and one Try again.
    const sofar = failed.current?.undo === undo ? failed.current.jobs : [];
    const all = [...sofar.filter((j) => !kept.some((b) => b.id === j.id)), ...kept];
    const what = all.length === 1 ? all[0].company : plural(all.length, "job");
    say(
      (undo
        ? `Couldn't bring back ${what}.`
        : `Couldn't save that, so ${what} ${all.length === 1 ? "is" : "are"} back on the ${where()}.`) + signedOut(reason),
      [{ label: "Try again", run: () => dismiss(all, undo, many ? from : undefined) }],
      true
    );
    failed.current = { jobs: all, undo };
  }

  // --- applications ---

  function upsert(saved: Application) {
    setApplications((prev) =>
      prev.some((a) => a.id === saved.id)
        ? prev.map((a) => (a.id === saved.id ? saved : a))
        : [saved, ...prev]
    );
  }

  /** An undo writes to the record too, so the state it leaves counts as the
      one before. That keeps several undos in a row working. */
  const sameAs = useRef(new Map<string, string>());

  /** The record as the server has it now, or why it must be left alone. */
  async function untouched(
    after: Application
  ): Promise<{ now?: Application; missing?: boolean; error?: string; changed?: boolean }> {
    const { ok, data, error } = await requestJson("/api/applications", {
      cache: "no-store",
    });
    if (!ok || !Array.isArray(data.applications)) return { error: error || "The server's answer made no sense" };
    const now = (data.applications as Application[]).find((a) => a.id === after.id);
    if (!now) return { missing: true };
    let stamp = now.updated_at;
    for (let i = 0; i < 50 && stamp !== after.updated_at && sameAs.current.has(stamp); i++)
      stamp = sameAs.current.get(stamp)!;
    return stamp === after.updated_at ? { now } : { now, changed: true };
  }

  /** Take back one Applied or Save. Only a record that action created is ever
      deleted; one it updated gets its earlier values back. Either way, not if
      anything else has changed it since. */
  async function undoApply(
    name: string,
    after: Application,
    before: Application | null
  ): Promise<void> {
    const lane = "app:" + after.id;
    const work = async () => {
      const retry = [{ label: "Try again", run: () => void undoApply(name, after, before) }];
      const check = await untouched(after);
      if (check.error) {
        say(`Couldn't undo ${name}. ${sentence(check.error)} It's still in the Tracker.`, retry, true);
        return;
      }
      if (check.missing) {
        beforeChange.current?.();
        setApplications((prev) => prev.filter((a) => a.id !== after.id));
        say(`${name} is no longer in the Tracker.`);
        return;
      }
      if (check.changed) {
        beforeChange.current?.();
        upsert(check.now!);
        say(`${name} has changed in the Tracker since, so it was left as it is.`);
        return;
      }
      if (!before) {
        const { ok, error } = await requestJson(`/api/applications/${after.id}`, {
          method: "DELETE",
        });
        if (!ok) {
          say(`Couldn't undo ${name}. ${sentence(error)} It's still in the Tracker.`, retry, true);
          return;
        }
        beforeChange.current?.([after.job_id || ""]);
        setApplications((prev) => prev.filter((a) => a.id !== after.id));
        say("Undone.");
        return;
      }
      const { ok, data, error } = await requestJson(
        `/api/applications/${after.id}`,
        jsonInit("PATCH", {
          status: before.status,
          last_update: before.last_update,
          req_id: before.req_id || "",
          job_url: before.job_url || "",
          role: before.role,
        })
      );
      if (!ok || !data.application) {
        say(`Couldn't undo ${name}. ${sentence(error || "The server's answer made no sense")}`, retry, true);
        return;
      }
      const restored = data.application as Application;
      sameAs.current.set(restored.updated_at, before.updated_at);
      beforeChange.current?.([after.job_id || ""]);
      upsert(restored);
      say(`${restored.company} is back to ${restored.status}.`);
    };
    const next = (lanes.current.get(lane) || Promise.resolve()).then(work);
    lanes.current.set(lane, next);
    await next;
  }

  async function quickApply(
    job: Job,
    status: "Waiting response" | "Saved" = "Waiting response"
  ) {
    // On the list from the start, so an undo pressed before the answer comes
    // takes back this and not whatever was done before it.
    let settled: (undo: (() => void) | null) => void = () => {};
    const outcome = new Promise<(() => void) | null>((done) => (settled = done));
    let early = false;
    const undo = remember(() => {
      early = true;
      void outcome.then((run) => run?.());
    });
    const { ok, data, error } = await requestJson(
      "/api/applications",
      jsonInit("POST", {
        job_id: job.id,
        company: job.company,
        role: job.title,
        req_id: job.req_id || "",
        status,
        applied_date: todayISO(),
        last_update: todayISO(),
        job_url: job.url,
        locations: job.locations,
        source: job.source,
      })
    );
    if (!ok || !data.application) {
      undo.forget();
      settled(null);
      say(
        `Couldn't save that, so ${job.company} isn't ${status === "Saved" ? "saved" : "marked applied"}.${signedOut(error)}`,
        [{ label: "Try again", run: () => quickApply(job, status) }],
        true
      );
      return;
    }
    const after = data.application as Application;
    const known = latest.current.applications.find((a) => a.id === after.id) || null;
    // Without a sure record of how it was, there is nothing safe to go back to.
    const back =
      data.action === "created" && !known
        ? () => void undoApply(job.company, after, null)
        : data.action === "updated" && known && known.status === data.from_status
          ? () => void undoApply(job.company, after, known)
          : null;
    beforeChange.current?.();
    setHandledHere((prev) => new Set(prev).add(job.id));
    upsert(after);
    if (!back) undo.forget();
    settled(back);
    if (early && back) return;
    const actions = back ? [undo] : [];
    if (data.action === "unchanged")
      say(`${job.company} is already in the Tracker as ${after.status}.`);
    else if (data.action === "updated")
      say(
        `${job.company} was already in the Tracker, ${
          data.from_status && data.from_status !== after.status
            ? `and is now ${after.status}`
            : "and now has this job's details"
        }.`,
        actions
      );
    else
      say(
        status === "Saved" ? `Saved ${job.company}.` : `Marked applied at ${job.company}.`,
        actions
      );
  }

  async function addApplication(payload: NewApplication): SaveResult {
    const { ok, data, error } = await requestJson(
      "/api/applications",
      jsonInit("POST", payload)
    );
    if (!ok) return sentence(error);
    const saved = data.application as Application;
    upsert(saved);
    say(`Added ${saved.role} at ${saved.company}.`);
    return null;
  }

  async function updateApplication(
    id: string,
    patch: Partial<Application>
  ): SaveResult {
    const before = latest.current.applications.find((a) => a.id === id);
    setApplications((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              ...patch,
              company_key: patch.company
                ? companyKey(patch.company)
                : a.company_key,
              last_update:
                patch.last_update ||
                (patch.status && patch.status !== a.status
                  ? todayISO()
                  : a.last_update),
            }
          : a
      )
    );
    const { ok, data, error } = await requestJson(
      `/api/applications/${id}`,
      jsonInit("PATCH", patch)
    );
    if (!ok) {
      if (before)
        setApplications((prev) => prev.map((a) => (a.id === id ? before : a)));
      return sentence(error);
    }
    upsert(data.application as Application);
    say(
      patch.status && patch.status !== before?.status
        ? `${data.application.company} is now ${patch.status}.`
        : `Saved changes to ${data.application.company}.`
    );
    return null;
  }

  /** A status picked straight from a row, where there is no form to show errors. */
  async function setStatus(id: string, status: ApplicationStatus) {
    const name =
      latest.current.applications.find((a) => a.id === id)?.company ||
      "the application";
    const error = await updateApplication(id, { status });
    if (error)
      say(
        `Couldn't change ${name} to ${status}. ${error}`,
        [{ label: "Try again", run: () => setStatus(id, status) }],
        true
      );
  }

  async function deleteApplication(id: string): SaveResult {
    const gone = latest.current.applications.find((a) => a.id === id);
    const { ok, error } = await requestJson(`/api/applications/${id}`, {
      method: "DELETE",
    });
    if (!ok) return sentence(error);
    setApplications((prev) => prev.filter((a) => a.id !== id));
    say(gone ? `Deleted ${gone.role} at ${gone.company}.` : "Deleted the application.");
    return null;
  }

  // --- company rules ---

  function setRuleLocally(name: string, key: string, rule: CompanyRuleKind | null, isUndo = false) {
    beforeChange.current?.(isUndo ? jobs.filter((j) => j.company_key === key).map((j) => j.id) : undefined);
    setCompanyRules((prev) => {
      const rest = prev.filter((r) => r.company_key !== key);
      return rule
        ? [{ company_key: key, company_name: name, rule, notes: "" }, ...rest]
        : rest;
    });
  }

  async function setCompanyRule(
    name: string,
    key: string,
    rule: CompanyRuleKind | null,
    isUndo = false
  ) {
    const before =
      latest.current.companyRules.find((r) => r.company_key === key)?.rule || null;
    setRuleLocally(name, key, rule, isUndo);
    const { ok, error } = rule
      ? await requestJson(
          "/api/companies/rules",
          jsonInit("POST", { company_key: key, company_name: name, rule })
        )
      : await requestJson(
          `/api/companies/rules?company_key=${encodeURIComponent(key)}`,
          { method: "DELETE" }
        );
    if (!ok) {
      setRuleLocally(name, key, before);
      say(
        `Couldn't change the rule for ${name}. ${sentence(error)}`,
        [{ label: "Try again", run: () => setCompanyRule(name, key, rule) }],
        true
      );
      return;
    }
    say(
      isUndo
        ? "Undone."
        : rule === "prefer"
          ? `Preferring ${name}.`
          : rule === "hide"
            ? `Hiding ${name}.`
            : `Removed the rule for ${name}.`,
      isUndo ? [] : [remember(() => setCompanyRule(name, key, before, true))]
    );
  }

  return {
    loading,
    refreshing,
    configured,
    userEmail,
    jobs,
    applications,
    companyRules,
    dismissedJobs,
    pollMeta,
    companiesPolled,
    loadError,
    loadedAt,
    handledHere,
    toast,
    say,
    closeToast,
    beforeChange,
    load,
    dismiss,
    undoLast,
    quickApply,
    addApplication,
    updateApplication,
    setStatus,
    deleteApplication,
    setCompanyRule,
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;
