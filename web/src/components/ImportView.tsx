"use client";

import React, { useEffect, useRef, useState } from "react";
import { serializeApplicationsCsv } from "@/lib/csv";
import { todayISO } from "@/lib/utils";
import { requestJson, type Workspace } from "./useWorkspace";
import { plural } from "./words";

interface Outcome {
  from: "sheet" | "csv";
  ok: boolean;
  text: string;
}

/** What the sheet's columns are, shown as a row anyone could copy. */
const SAMPLE: [string, string][] = [
  ["Company", "Harrow Pumps"],
  ["Role", "Mechanical Design Intern"],
  ["Req ID", "R204418"],
  ["Status", "Assessment"],
  ["Applied", "2026-12-20"],
  ["Last update", "2026-12-27"],
  ["Latest email", "link"],
  ["Notes", "Due Jan 3"],
];

const FIRST_LINES = 6;

/** The last sheet imported here. Kept in this browser, never in the code. */
const LAST_SHEET = "eo_last_sheet";

export function ImportView({ ws, guest }: { ws: Workspace; guest: boolean }) {
  const { applications, configured } = ws;
  const [sheetUrl, setSheetUrl] = useState("");
  const [busy, setBusy] = useState<Outcome["from"] | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [origin, setOrigin] = useState("https://your-app.vercel.app");
  const [whole, setWhole] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
    try {
      setSheetUrl(localStorage.getItem(LAST_SHEET) || "");
    } catch {
      /* private mode: the link just isn't filled in */
    }
  }, []);

  async function bring(from: Outcome["from"], body: { sheetUrl: string } | { csvText: string }) {
    setBusy(from);
    setOutcome(null);
    const { ok, data, error } = await requestJson("/api/import/sheet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setOutcome({
      from,
      ok,
      text: ok
        ? `${plural(data.total, "row")} read: ${data.added} added, ${data.updated} updated, ${data.unchanged} unchanged${
            data.repeated ? `, ${data.repeated} repeated` : ""
          }.`
        : `Nothing was imported. ${error}`,
    });
    if (ok && "sheetUrl" in body) {
      try {
        localStorage.setItem(LAST_SHEET, body.sheetUrl);
      } catch {
        /* nothing to keep it in */
      }
    }
    if (ok) await ws.load(true);
    setBusy(null);
  }

  async function readCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const picked = input.files?.[0];
    if (!picked) return;
    try {
      await bring("csv", { csvText: await picked.text() });
    } catch {
      setOutcome({ from: "csv", ok: false, text: "That file couldn't be read." });
      setBusy(null);
    }
    input.value = "";
  }

  function saveCsv() {
    const blob = new Blob([serializeApplicationsCsv(applications)], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `engineering-openings-tracker-${todayISO()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const prompt = `Check my Gmail inbox for any new job application confirmations, online assessment invites, interview outreach, or rejections since your last run.

1. First fetch my currently tracked applications so you can match existing rows by id, company, or req_id:
   curl -s "${origin}/api/agent/applications" \\
     -H "Authorization: Bearer YOUR_AGENT_API_KEY"

2. For any new application email or status update found in Gmail, send a single POST request:
   curl -s -X POST "${origin}/api/agent/applications" \\
     -H "Authorization: Bearer YOUR_AGENT_API_KEY" \\
     -H "Content-Type: application/json" \\
     -d '{
       "updates": [
         {
           "id": "optional-existing-uuid",
           "company": "Company Name",
           "role": "Role Title (or \\"(role not named in email)\\")",
           "req_id": "R000699579",
           "status": "Waiting response | Assessment | Interviewing | Offer | Rejected | Withdrawn",
           "applied_date": "YYYY-MM-DD",
           "last_update": "YYYY-MM-DD",
           "latest_email": "https://mail.google.com/mail/?authuser=${ws.userEmail || "YOUR_GMAIL_ADDRESS"}#all/thread-f:...",
           "append_note": "Short note about the email (e.g. HackerRank invite or screening call request)",
           "event_note": "Email update summary"
         }
       ]
     }'`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
    setTimeout(() => setCopied(null), 2500);
  }

  const result = (from: Outcome["from"]) => (
    <p role="status" className={outcome?.from === from && !outcome.ok ? "error" : ""}>
      {outcome?.from === from ? outcome.text : ""}
    </p>
  );

  return (
    <div className="import">
      <h1>Bring in applications from elsewhere.</h1>

      <section>
        <h2>Google Sheet</h2>
        <p>
          Use a sheet laid out like this. Rows already in the Tracker are matched and updated, so you can import it
          again whenever you like.
        </p>
        <div className="scroll" tabIndex={0} role="group" aria-label="An example row">
          <table className="sample">
            <thead>
              <tr>
                {SAMPLE.map(([k]) => (
                  <th key={k} scope="col">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {SAMPLE.map(([k, v]) => (
                  <td key={k}>{v}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {guest ? (
          <p className="slip-acts">
            <a className="button quiet" href="/login">Sign in to import a sheet</a>
          </p>
        ) : (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              if (sheetUrl.trim()) bring("sheet", { sheetUrl: sheetUrl.trim() });
            }}
          >
            <label>
              Sheet link
              <input type="text" inputMode="url" disabled={!configured || !!busy} value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} />
            </label>
            <button type="submit" className="button" disabled={!configured || !!busy}>
              {busy === "sheet" ? "Importing" : "Import sheet"}
            </button>
          </form>
        )}
        {result("sheet")}
      </section>

      <section>
        <h2>CSV file</h2>
        <p>Takes the same columns. Exporting gives you every application in the Tracker, as a backup.</p>
        <div className="slip-acts">
          <button type="button" className="button quiet" disabled={!configured || !!busy} onClick={() => file.current?.click()}>
            {busy === "csv" ? "Importing" : "Choose a CSV file"}
          </button>
          <input ref={file} type="file" accept=".csv,text/csv" onChange={readCsv} hidden aria-label="CSV file" />
          <button type="button" className="link" disabled={!applications.length} onClick={saveCsv}>
            Export {plural(applications.length, "application")}
          </button>
        </div>
        {result("csv")}
      </section>

      <section>
        <h2>Mailbox agent</h2>
        {guest ? (
          <>
            <p>A scheduled Claude task can read your mailbox and keep the Tracker current.</p>
            <p className="slip-acts">
              <a className="button quiet" href="/login">Sign in to set it up</a>
            </p>
          </>
        ) : (
          <>
            <p>
              A scheduled Claude task can read your mailbox and keep the Tracker current. Set{" "}
              <code>AGENT_API_KEY</code> in Vercel, then paste this into the task. A bare &ldquo;thank you
              for applying&rdquo; email is matched to the job you marked applied, so it won&apos;t make a
              second row.
            </p>
            <div className="prompt">
              <button type="button" className="link" onClick={copy}>
                {copied === "yes" ? "Copied" : copied === "no" ? "Couldn't copy, select it instead" : "Copy"}
              </button>
              <pre aria-label="Instructions for the mailbox agent">
                {whole ? prompt : prompt.split("\n").slice(0, FIRST_LINES).join("\n")}
              </pre>
              <button type="button" className="link more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
                {whole ? "Show less" : "Show all"}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
