import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/supabase/auth";
import {
  CsvError,
  extractGoogleSheetCsvUrl,
  parseSheetApplicationsCsv,
} from "@/lib/csv";
import { fetchAllRows, planSheetImport } from "@/lib/applications";
import type { Application, Job } from "@/lib/types";

export async function POST(request: Request) {
  const session = await requireOwnerSession();
  if (!session.ok) return session.response;
  const { supabase } = session;

  try {
    const body = await request.json();
    let csvText = typeof body.csvText === "string" ? body.csvText : "";

    if (!csvText && body.sheetUrl) {
      const exportUrl = extractGoogleSheetCsvUrl(body.sheetUrl);
      if (!exportUrl) {
        return NextResponse.json(
          { error: "Invalid Google Sheets link or ID." },
          { status: 400 }
        );
      }
      const res = await fetch(exportUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; eng-openings-import)" },
        cache: "no-store",
      });
      if (!res.ok) {
        return NextResponse.json(
          {
            error: `Could not fetch Google Sheet (HTTP ${res.status}). Make sure link sharing is set to "Anyone with the link can view", or upload a CSV export.`,
          },
          { status: 400 }
        );
      }
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("text/html")) {
        return NextResponse.json(
          {
            error:
              'Google Sheet requires sign-in. Set sharing to "Anyone with the link can view" or download it as CSV and upload the file.',
          },
          { status: 400 }
        );
      }
      csvText = await res.text();
    }

    if (!csvText.trim()) {
      return NextResponse.json(
        { error: "Provide either a Google Sheet URL or CSV content." },
        { status: 400 }
      );
    }

    const parsedRows = parseSheetApplicationsCsv(csvText);
    if (!parsedRows.length) {
      return NextResponse.json(
        { error: "No application rows found in CSV." },
        { status: 400 }
      );
    }

    const [existingApps, allJobs] = await Promise.all([
      fetchAllRows<Application>(supabase, "applications", "applied_date", false),
      fetchAllRows<
        Pick<Job, "id" | "company_key" | "title" | "req_id" | "url" | "locations" | "merged_into">
      >(supabase, "jobs", "posted_ts", false),
    ]);
    // A copy that was merged away is not a job to match with.
    const knownJobs = allJobs.filter((j) => !j.merged_into);

    const { save, ...counts } = planSheetImport(existingApps, knownJobs, parsedRows);

    // One request, so it's all saved or nothing is.
    if (save.length) {
      const { error } = await supabase.from("applications").upsert(save);
      if (error) throw error;
    }

    return NextResponse.json({ ok: true, total: parsedRows.length, ...counts });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Sheet import failed" },
      { status: err instanceof CsvError ? 400 : 500 }
    );
  }
}
