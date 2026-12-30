// Checks the CSV and Google Sheet import: the real parsing, matching and route,
// with a pretend database and no network. Run: node dev/import.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const src = new URL("../src/", import.meta.url);
const db = { applications: [], jobs: [], writes: 0, refuse: false };
globalThis.fakeSupabase = {
  from: (table) => {
    const read = { select: () => read, order: () => read, range: async () => ({ data: structuredClone(db[table]), error: null }) };
    return {
      ...read,
      upsert: async (rows) => {
        db.writes++;
        if (db.refuse) return { error: { message: "refused" } };
        for (const row of structuredClone(rows)) {
          const was = db[table].find((r) => r.id === row.id);
          if (was) Object.assign(was, row);
          else db[table].push(row);
        }
        return { error: null };
      },
    };
  },
};
registerHooks({
  resolve(name, context, next) {
    if (name === "@/lib/supabase/auth")
      return { url: "data:text/javascript,export const requireOwnerSession = async () => ({ ok: true, supabase: globalThis.fakeSupabase })", shortCircuit: true };
    if (name === "next/server") return next("next/server.js", context);
    const url = name.startsWith("@/") ? new URL(name.slice(2), src) : name.startsWith(".") && context.parentURL ? new URL(name, context.parentURL) : null;
    if (url && fs.existsSync(fileURLToPath(url) + ".ts")) return next(pathToFileURL(fileURLToPath(url) + ".ts").href, context);
    return next(name, context);
  },
});
const { extractGoogleSheetCsvUrl, parseSheetApplicationsCsv, readDate, serializeApplicationsCsv } = await import("../src/lib/csv.ts");
const { POST } = await import("../src/app/api/import/sheet/route.ts");
const { todayISO } = await import("../src/lib/utils.ts");

const send = async (body) => {
  const res = await POST(new Request("http://localhost/api/import/sheet", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, ...(await res.json()) };
};
const load = (csvText) => send({ csvText });
const reset = () => Object.assign(db, { applications: [], jobs: [], writes: 0, refuse: false });
const HEAD = "Company,Role,Req ID,Status,Applied,Last update,Notes\n";

test("a good file, with quoted commas, quotes and line breaks", async () => {
  reset();
  db.jobs = [{ id: "j1", company_key: "acme", title: "Mechanical Engineering Intern", req_id: "R1", url: "https://acme.test/1", locations: ["Boise, ID"] }];
  const r = await load(
    "\uFEFF" + HEAD.replace(/\n/, "\r\n") +
      '"Acme, Inc.","Mechanical Engineering Intern",R1,Interviewing,12/5/2026,2026-12-20,"Said ""hi"", then\nleft"\r\n' +
      'Pipe Co,5" Pipe Intern,,applied,"Dec 7, 2026",,\r\n,,,,,,\r\n'
  );
  assert.deepEqual([r.status, r.total, r.added, r.updated, r.unchanged, r.repeated], [200, 2, 2, 0, 0, 0]);
  const [a, b] = db.applications;
  assert.equal(a.company, "Acme, Inc.");
  assert.equal(a.notes, 'Said "hi", then\nleft');
  assert.deepEqual([a.job_id, a.job_url, a.status, a.applied_date, a.last_update], ["j1", "https://acme.test/1", "Interviewing", "2026-12-05", "2026-12-20"]);
  assert.deepEqual([b.role, b.status, b.applied_date, b.last_update], ['5" Pipe Intern', "Waiting response", "2026-12-07", "2026-12-07"]);
});

test("the site's own export comes back unchanged, however often", async () => {
  const csv = serializeApplicationsCsv(db.applications);
  for (let i = 0; i < 2; i++) {
    const before = structuredClone(db.applications);
    const r = await load(csv);
    assert.deepEqual([r.added, r.updated, r.unchanged], [0, 0, 2]);
    assert.deepEqual(db.applications, before);
  }
});

test("wrong columns say what is missing and save nothing", async () => {
  reset();
  for (const [csv, says] of [
    ["Name,Amount\nRent,500", /Company and Role are missing\. It has: Name, Amount/],
    ["Company,Amount\nAcme,500", /Role is missing/],
    ["Name,Amount", /missing/],
    ["Company;Role\nAcme;Intern", /missing/],
    [HEAD, /No application rows/],
    ["  \n", /Provide either/],
    [HEAD + 'Acme,"Intern,,,,,\nBeta,Intern,,,,,', /never closed/],
    [HEAD + "Good,Intern,,,2026-12-01,,\nAcme,Intern,,,soon,,", /date "soon" for Acme/],
    [HEAD + "Acme,Intern,,,2026-02-30,,", /2026-02-30/],
  ]) {
    const r = await load(csv);
    assert.equal(r.status, 400, csv);
    assert.match(r.error, says);
  }
  assert.deepEqual([db.writes, db.applications.length], [0, 0]);
});

test("dates", () => {
  const today = "2026-12-29";
  for (const [raw, want] of [
    ["2026-12-05", "2026-12-05"], ["2026/1/5", "2026-01-05"], ["12/5/26", "2026-12-05"], ["12/31", "2025-12-31"],
    ["Dec 5", "2026-12-05"], ["Sept. 9, 2026", "2026-09-09"], ["5 December 2026", "2026-12-05"], ["5-Dec-26", "2026-12-05"],
    ["Mon, Dec 7, 2026", "2026-12-07"], ["2026-12-05T23:30:00Z", "2026-12-05"], ["12/5/2026 23:30:00", "2026-12-05"],
    ["13/5/2026", null], ["2026-02-30", null], ["soon", null], ["46000", null],
  ])
    assert.equal(readDate(raw, today), want, raw);
});

test("repeated rows become one application with the later status", async () => {
  reset();
  const r = await load(
    HEAD + "Acme,Design Intern,,Waiting response,2026-12-01,2026-12-01,first\nACME Inc,Design Intern,,Rejected,2026-12-01,2026-12-15,second\n" +
      "Acme,Design Intern,,Waiting response,2026-12-01,2026-12-01,first\nAcme,Test Intern,,,,,"
  );
  assert.deepEqual([r.total, r.added, r.updated, r.unchanged, r.repeated], [4, 2, 0, 0, 2]);
  assert.deepEqual([db.applications.length, db.applications[0].status, db.applications[0].notes], [2, "Rejected", "first\nsecond"]);
  assert.equal(db.applications[1].applied_date, todayISO());
});

test("an existing application: old rows and blank cells take nothing away", async () => {
  const [a] = db.applications;
  await load(HEAD + "Acme,Design Intern,,Interviewing,2026-12-01,2026-12-02,");
  assert.deepEqual([a.status, a.last_update], ["Rejected", "2026-12-15"]);
  const r = await load("Company,Role\nAcme,Design Intern");
  assert.deepEqual([r.unchanged, a.status], [1, "Rejected"]);
  const u = await load(HEAD + "Acme,Design Intern,R9,Offer,2026-12-01,2026-12-20,");
  assert.deepEqual([u.updated, a.status, a.req_id, a.notes], [1, "Offer", "R9", "first\nsecond"]);
});

test("a refused save is reported", async () => {
  reset();
  db.refuse = true;
  const r = await load(HEAD + "Acme,Design Intern,,,,,");
  assert.deepEqual([r.status, r.error, db.applications.length], [500, "refused", 0]);
});

test("Google Sheet links", async (t) => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
  const base = `https://docs.google.com/spreadsheets/d/${id}/export?format=csv`;
  assert.equal(extractGoogleSheetCsvUrl(id), base);
  assert.equal(extractGoogleSheetCsvUrl(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=7`), base + "&gid=7");
  assert.equal(extractGoogleSheetCsvUrl(`https://docs.google.com/spreadsheets/u/1/d/${id}/edit`), base);
  assert.equal(extractGoogleSheetCsvUrl("https://docs.google.com/spreadsheets/d/e/2PACX-x/pubhtml"), "https://docs.google.com/spreadsheets/d/e/2PACX-x/pub?output=csv");
  assert.equal(extractGoogleSheetCsvUrl("https://example.com/sheet"), null);

  reset();
  let reply;
  t.mock.method(globalThis, "fetch", async () => reply);
  reply = new Response("<html>", { headers: { "content-type": "text/html" } });
  assert.match((await send({ sheetUrl: id })).error, /requires sign-in/);
  reply = new Response("", { status: 404 });
  assert.match((await send({ sheetUrl: id })).error, /HTTP 404/);
  assert.match((await send({ sheetUrl: "nonsense" })).error, /Invalid Google/);
  reply = new Response(HEAD + "Acme,Design Intern,,,,,", { headers: { "content-type": "text/csv" } });
  assert.equal((await send({ sheetUrl: id })).added, 1);
});

test("parsing keeps a blank status apart from a real one", () => {
  const rows = parseSheetApplicationsCsv("Company,Role,Status\nA,x,\nB,x,OA sent");
  assert.deepEqual(rows.map((r) => r.status), [null, "Assessment"]);
});
