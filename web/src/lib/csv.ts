import { type Application, type ApplicationStatus } from "./types";
import { normalizeStatus, todayISO } from "./utils";

export interface ParsedSheetRow {
  company: string;
  role: string;
  req_id: string;
  /** Null when the sheet doesn't say. */
  status: ApplicationStatus | null;
  applied_date: string;
  /** Empty when the sheet has no date at all for the row. */
  last_update: string;
  latest_email: string;
  notes: string;
  job_url: string;
}

/** Something wrong with the file itself, in words for the owner. */
export class CsvError extends Error {}

/** RFC-4180 compliant CSV parser handling quoted newlines and escaped quotes. */
export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      // Only at the start of a cell: 5" pipe is just an inch mark.
      if (ch === '"' && field === "") {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (src[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }

  if (inQuotes) throw new CsvError("A quotation mark is opened and never closed, so the rows can't be told apart.");

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "2026-12-05", "12/5/2026", "12/5/26", "12/5", "Dec 5, 2026", "5 December"
    and the same with a time after them. Months come before days in numbers, as
    in the US. Null when it can't be read. */
export function readDate(raw: string, today = todayISO()): string | null {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/, "")
    .replace(/(?:,?\s+(?:at\s+)?|t)\d{1,2}:\d{2}.*$/, "");
  let m: RegExpMatchArray | null;
  let y: string | undefined, mo: number, d: number;
  const month = (word: string) => MONTHS.indexOf(word.slice(0, 3)) + 1;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, mo, d] = [m[1], +m[2], +m[3]];
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}|\d{2}))?$/))) [y, mo, d] = [m[3], +m[1], +m[2]];
  else if ((m = s.match(/^([a-z]{3,9})\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?(?:(?:,\s*|[\s-]+)(\d{4}|\d{2}))?$/)))
    [y, mo, d] = [m[3], month(m[1]), +m[2]];
  else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?(?:(?:,\s*|[\s-]+)(\d{4}|\d{2}))?$/)))
    [y, mo, d] = [m[3], month(m[2]), +m[1]];
  else return null;

  const iso = (year: number) => {
    const at = new Date(Date.UTC(year, mo - 1, d));
    const real = at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
    return real ? at.toISOString().slice(0, 10) : null;
  };
  if (y) return iso(y.length === 2 ? 2000 + +y : +y);
  // No year: the last time that day came round.
  const year = +today.slice(0, 4);
  const now = iso(year);
  return now && now <= today ? now : iso(year - 1);
}

export function parseSheetApplicationsCsv(csvText: string): ParsedSheetRow[] {
  const matrix = parseCsvMatrix(csvText);
  if (!matrix.length) return [];

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) =>
    headers.findIndex((h) => names.includes(h));

  const idxCompany = col("company", "company name", "employer");
  const idxRole = col("role", "title", "job title", "position");
  const idxReq = col("req id", "req_id", "requisition id", "job id", "req");
  const idxStatus = col("status", "stage");
  const idxApplied = col("applied", "applied date", "date applied", "date");
  const idxUpdated = col("last update", "last_update", "updated", "last updated");
  const idxEmail = col("latest email", "latest_email", "email", "email link", "thread");
  const idxNotes = col("notes", "note", "comments");
  const idxUrl = col("job url", "job_url", "url", "link", "posting");

  const missing = [idxCompany < 0 && "Company", idxRole < 0 && "Role"].filter(Boolean);
  if (missing.length) {
    const found = matrix[0].map((h) => h.trim()).filter(Boolean).slice(0, 8).join(", ").slice(0, 200);
    throw new CsvError(
      `The first row needs the column names, and ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} missing. It has: ${found}.`
    );
  }

  const today = todayISO();
  const out: ParsedSheetRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const get = (idx: number) => (idx >= 0 ? (cells[idx] || "").trim() : "");
    const company = get(idxCompany);
    if (!company) continue;

    const role = get(idxRole) || "(role not named in email)";
    const date = (idx: number, blank: string) => {
      const raw = get(idx);
      const read = raw ? readDate(raw, today) : blank;
      if (!read) throw new CsvError(`The date "${raw.slice(0, 40)}" for ${company} can't be read. Write it like 2026-12-05.`);
      return read;
    };
    const applied_date = date(idxApplied, today);
    const last_update = get(idxUpdated) || get(idxApplied) ? date(idxUpdated, applied_date) : "";

    out.push({
      company,
      role,
      req_id: get(idxReq),
      status: get(idxStatus) ? normalizeStatus(get(idxStatus)) : null,
      applied_date,
      last_update,
      latest_email: get(idxEmail),
      notes: get(idxNotes),
      job_url: get(idxUrl),
    });
  }

  return out;
}

export function extractGoogleSheetCsvUrl(input: string): string | null {
  const trimmed = (input || "").trim();
  if (!trimmed) return null;

  // Raw sheet ID
  if (/^[a-zA-Z0-9-_]{25,60}$/.test(trimmed)) {
    return `https://docs.google.com/spreadsheets/d/${trimmed}/export?format=csv`;
  }

  // "Publish to web" links hold another kind of ID.
  const published = trimmed.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9-_]+)/);
  const match = published || trimmed.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9-_]+)/);
  if (!match) return null;
  const sheetId = match[1];
  const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
  const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : "";
  return published
    ? `https://docs.google.com/spreadsheets/d/e/${sheetId}/pub?output=csv${gidParam}`
    : `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;
}

function escCsv(val: string): string {
  const s = val ?? "";
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeApplicationsCsv(apps: Application[]): string {
  const header = [
    "Company",
    "Role",
    "Req ID",
    "Status",
    "Applied",
    "Last update",
    "Latest email",
    "Notes",
    "Job URL",
  ];
  const lines = [header.join(",")];
  for (const a of apps) {
    lines.push(
      [
        a.company,
        a.role,
        a.req_id || "",
        a.status,
        a.applied_date || "",
        a.last_update || "",
        a.latest_email || "",
        a.notes || "",
        a.job_url || "",
      ]
        .map(escCsv)
        .join(",")
    );
  }
  return lines.join("\n");
}
