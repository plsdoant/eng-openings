"use client";

import React, { useEffect, useState } from "react";
import type { ApplicationStatus } from "@/lib/types";
import { BeltEnd, Curtain, Parted, Trough } from "./Art";
import { CompaniesView } from "./CompaniesView";
import { Credit } from "./controls";
import { FeedView } from "./feed/FeedView";
import { watchVisit } from "./feed/visit";
import { keysBusy, useEvent } from "./hooks";
import { ImportView } from "./ImportView";
import { TrackerView } from "./tracker/TrackerView";
import type { Filter } from "./tracker/status";
import { useWorkspace } from "./useWorkspace";
import { agoWords, plural } from "./words";

type TabId = "feed" | "tracker" | "companies" | "import";

const TABS: [TabId, string][] = [
  ["feed", "Feed"],
  ["tracker", "Tracker"],
  ["companies", "Companies"],
  ["import", "Import"],
];

const LOADING: Record<TabId, string> = {
  feed: "Loading jobs.",
  tracker: "Loading applications.",
  companies: "Loading companies.",
  import: "Loading your applications.",
};

const TOLD = "eo_guest_told";
const THEME = "eo_theme";

/** The machine with nothing on it, for loading and for a failed load. */
function EmptyMachine({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="feed">
      <div className="machine">
        <header className="hood alone">
          <h1>{title}</h1>
        </header>
        <div className="run">
          <div className={children ? "belt bare" : "belt bare still"}>
            <Curtain id="empty" />
            {children}
            <div className="belt-foot">
              <BeltEnd />
            </div>
          </div>
        </div>
        <Trough list={[]} />
      </div>
    </div>
  );
}

export function WorkspaceShell({ guest = false }: { guest?: boolean }) {
  const ws = useWorkspace();
  const [tab, setTab] = useState<TabId>("feed");
  /** Where the Tracker opens: at one application, or at one status. */
  const [focusAppId, setFocusAppId] = useState<string | null>(null);
  const [stage, setStage] = useState<Filter | null>(null);
  const [dark, setDark] = useState(false);
  const [, tick] = useState(0);
  const [told, setTold] = useState(true);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    const t = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some(([id]) => id === t)) setTab(t as TabId);
    if (guest) {
      try {
        setTold(localStorage.getItem(TOLD) === "yes");
      } catch {
        setTold(false);
      }
    }
    // keeps "Checked 9 min ago" true
    const clock = setInterval(() => tick((n) => n + 1), 60_000);
    const stop = watchVisit();
    return () => {
      clearInterval(clock);
      stop();
    };
  }, [guest]);

  const go = useEvent((next: TabId) => {
    if (next !== tab) {
      setTab(next);
      const url = new URL(window.location.href);
      if (next === "feed") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    }
    window.scrollTo(0, 0);
  });

  // "/" goes to this page's search, wherever that is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || keysBusy(e)) return;
      const field = document.querySelector<HTMLInputElement>("main input[type=search]");
      const sheet = document.querySelector<HTMLElement>("main [data-filters]");
      if (!field && !sheet) return;
      e.preventDefault();
      if (!field) return sheet!.click();
      field.focus();
      field.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem(THEME, next ? "dark" : "light");
    } catch {
      /* lasts until the page closes */
    }
  }

  const checked = ws.pollMeta?.generated_at;
  const scanned = ws.pollMeta?.scanned;
  const unanswered = scanned?.unanswered || 0;
  const boards = scanned?.answered ?? (scanned?.boards || ws.companiesPolled.length) - unanswered;
  const ready = ws.loadedAt !== null;
  const retry = (again: boolean) => (
    <button type="button" className={again ? "link" : "button on-belt"} disabled={ws.refreshing} onClick={() => ws.load(again)}>
      {ws.refreshing ? "Trying again" : "Try again"}
    </button>
  );

  return (
    <div className="site" data-tab={tab}>
      <header className="top">
        <button type="button" className="wordmark" onClick={() => go("feed")}>
          Engineering Openings
        </button>
        <nav aria-label="Pages">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="top-end">
          <button
            type="button"
            aria-label={checked ? `Refresh. Checked ${agoWords(checked)}` : "Refresh"}
            title="Refresh"
            disabled={ws.refreshing || ws.loading}
            onClick={() => ws.load(true)}
          >
            {ws.refreshing ? (
              "Checking"
            ) : checked ? (
              <>
                <span className="lg">Checked </span>
                <span className="ago">{agoWords(checked)}</span>
                <span className="xs">Refresh</span>
                {boards > 0 && <span className="lg">, {boards.toLocaleString("en-US")} boards</span>}
              </>
            ) : (
              "Refresh"
            )}
          </button>
          <button type="button" title="Change theme" onClick={toggleTheme}>
            {dark ? "Light" : "Dark"}
          </button>
          {guest && <a href="/login">Sign in</a>}
          {ws.configured && ws.userEmail && (
            <form action="/auth/signout" method="post">
              <button type="submit" title={`Signed in as ${ws.userEmail}`}>
                Sign out
              </button>
            </form>
          )}
        </div>
      </header>

      {ready && guest && !told && (
        <p className="notice">
          You&apos;re looking around without an account. What you pass on, save and track is kept in this browser only.{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setTold(true);
              try {
                localStorage.setItem(TOLD, "yes");
              } catch {
                /* it will say so again next time */
              }
            }}
          >
            Got it
          </button>
        </p>
      )}
      {ready && !ws.configured && (
        <p className="notice">
          This is a read-only preview of <code>data/jobs.json</code>. Open{" "}
          <a className="link" href="/browse">
            /browse
          </a>{" "}
          to sort jobs in this browser, or set up Supabase in <code>web/.env.local</code>.
        </p>
      )}
      {ready && ws.loadError && (
        <p className="notice" role="alert">
          Couldn&apos;t refresh. {ws.loadError} Showing what loaded {agoWords(ws.loadedAt! / 1000)}. {retry(true)}
        </p>
      )}
      {ready && !ws.loadError && tab === "feed" && unanswered > 0 && (
        <p className="notice">
          {plural(unanswered, "company board")} didn&apos;t answer. Everything else is up to date.
        </p>
      )}

      <main>
        {ready ? (
          <>
            {tab === "feed" && (
              <FeedView
                ws={ws}
                onTrack={(id) => {
                  setStage(null);
                  setFocusAppId(id);
                  go("tracker");
                }}
                onStage={(status: ApplicationStatus) => {
                  setStage(status);
                  go("tracker");
                }}
                onChooseCompanies={() => go("companies")}
                onSeeTracker={() => go("tracker")}
              />
            )}
            {tab === "tracker" && (
              <TrackerView
                ws={ws}
                focusId={focusAppId}
                stage={stage}
                onArrived={() => {
                  setFocusAppId(null);
                  setStage(null);
                }}
              />
            )}
            {tab === "companies" && <CompaniesView ws={ws} />}
            {tab === "import" && <ImportView ws={ws} guest={guest} />}
          </>
        ) : ws.loading ? (
          tab === "feed" ? (
            <div role="status">
              <EmptyMachine title={LOADING.feed} />
            </div>
          ) : (
            <p className="waiting" role="status">
              {LOADING[tab]}
            </p>
          )
        ) : (
          <div role="alert">
            {tab === "feed" ? (
              <EmptyMachine title="The jobs didn't load.">
                <p>{ws.loadError} Your applications are safe.</p>
                {retry(false)}
                <Parted />
              </EmptyMachine>
            ) : (
              <div className="waiting">
                <h1>Your applications didn&apos;t load.</h1>
                <p>{ws.loadError} Nothing is lost.</p>
                <button type="button" className="button" onClick={() => ws.load(false)}>
                  Try again
                </button>
              </div>
            )}
          </div>
        )}
        {(tab !== "feed" || !ready) && (
          <div className="foot-credit">
            <Credit />
          </div>
        )}
      </main>

      {ws.toast && (
        <div className="toast" role={ws.toast.isError ? "alert" : "status"}>
          <span>{ws.toast.msg}</span>
          {ws.toast.actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                ws.closeToast();
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
