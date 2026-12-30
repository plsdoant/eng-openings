import {
  APPLICATION_STATUSES,
  type ApplicationStatus,
  type Job,
  type JobDetails,
  type JobPay,
} from "./types";

const CO_SUFFIXES =
  /\b(inc|llc|ltd|corp|corporation|co|company|group|holdings|technologies|technology|usa|us|the)\b/g;
const SEASON_RE = /\b(summer|fall|autumn|winter|spring)\b|\b20\d\d\b|\bfy\d\d\b/g;
const REQ_TOKEN_RE = /\b[a-z]?\d{4,}\b/g;

export function normText(s: string, extra?: (x: string) => string): string {
  let out = (s || "")
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/&/g, " and ");
  if (extra) out = extra(out);
  return out
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Matches Python _company_key(name) in job_bot.py */
export function companyKey(name: string): string {
  const cleaned = normText(name, (s) => s.replace(CO_SUFFIXES, " ")).replace(
    /\s+/g,
    ""
  );
  return cleaned || normText(name).replace(/\s+/g, "") || "unknown";
}

export function normalizeRoleKey(title: string): string {
  return normText(title, (s) =>
    s.replace(SEASON_RE, " ").replace(REQ_TOKEN_RE, " ")
  )
    .replace(/\binternships?\b/g, "intern")
    .replace(/\b(co op|coop)\b/g, "intern");
}

/** The plant a listing is at, for telling apart jobs with the same title.
    Same idea as place_key in filters.py: "boise|ID", or "" if there's none. */
export function placeKey(location: string): string {
  const loc = location || "";
  const name = loc.match(STATE_NAME_RE)?.[1].toLowerCase();
  const code =
    loc.match(STATE_RE)?.at(-1) ||
    Object.keys(STATE_NAMES).find((c) => STATE_NAMES[c].toLowerCase() === name) ||
    "";
  const all = loc
    .replace(STATE_RE, " ")
    .toLowerCase()
    .replace(/\b(united states( of america)?|usa|us|remote|hybrid|on-?site)\b|\d+/g, " ");
  const bare = name ? all.replace(name, " ") : all;
  const city = (/[a-z]/.test(bare) ? bare : all)
    .replace(/[^a-z]+/g, " ")
    .trim()
    .split(" ")
    .sort()
    .join(" ");
  return city || code ? `${city}|${code}` : "";
}

/** Whether two listings could be at the same place. Unknown places could. */
export function placesMeet(a: string[] | undefined, b: string[] | undefined): boolean {
  const x = (a || []).map(placeKey).filter(Boolean);
  const y = (b || []).map(placeKey).filter(Boolean);
  return !x.length || !y.length || x.some((k) => y.includes(k));
}

export function isUnnamedRole(role: string): boolean {
  const low = (role || "").trim().toLowerCase();
  return (
    !low ||
    low.includes("not named") ||
    low === "internship" ||
    low === "intern" ||
    low === "unknown"
  );
}

export function normalizeStatus(raw?: string | null): ApplicationStatus {
  const val = (raw || "").trim();
  if (!val) return "Waiting response";
  const exact = APPLICATION_STATUSES.find(
    (s) => s.toLowerCase() === val.toLowerCase()
  );
  if (exact) return exact;

  const low = val.toLowerCase();
  if (low.includes("saved") || low.includes("watch") || low.includes("bookmark"))
    return "Saved";
  if (
    /\boa\b/.test(low) ||
    low.includes("assess") ||
    low.includes("hackerrank") ||
    low.includes("codesignal") ||
    low.includes("hirevue")
  )
    return "Assessment";
  if (low.includes("interview") || low.includes("screen") || low.includes("phone"))
    return "Interviewing";
  if (low.includes("offer") || low.includes("accepted")) return "Offer";
  if (low.includes("reject") || low.includes("declined") || low.includes("closed"))
    return "Rejected";
  if (low.includes("withdraw")) return "Withdrawn";
  if (low.includes("no response") || low.includes("ghost")) return "No response";
  if (low.includes("wait") || low.includes("applied") || low.includes("pending"))
    return "Waiting response";
  return "Waiting response";
}

export function parsePostingLink(
  rawUrl: string,
  title = ""
): {
  canonicalUrl: string;
  source: string;
  reqId: string;
} {
  let s = (rawUrl || "").trim();
  if (!s) return { canonicalUrl: "", source: "manual", reqId: "" };
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;

  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { canonicalUrl: rawUrl.trim(), source: "manual", reqId: "" };
  }

  const host = u.hostname.toLowerCase();
  let source = "company";
  let reqId = "";
  let canonicalUrl = u.href;

  if (host.endsWith("linkedin.com")) {
    source = "linkedin";
    const m = u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/);
    const id = m ? m[1] : u.searchParams.get("currentJobId") || "";
    if (id && /^\d+$/.test(id)) {
      reqId = id;
      canonicalUrl = `https://www.linkedin.com/jobs/view/${id}/`;
    }
  } else if (host.endsWith("joinhandshake.com")) {
    source = "handshake";
    const m = u.pathname.match(/\/(?:jobs|job-search)\/(\d+)/);
    if (m) reqId = m[1];
  } else if (
    host.endsWith("myworkdayjobs.com") ||
    host.endsWith("myworkdaysite.com")
  ) {
    source = "ats";
    const m = u.pathname.match(/\/job\/[^/]+\/[^/?#]*?_([A-Za-z0-9-]+?)(?:-\d+)?$/);
    if (m) reqId = m[1];
  } else if (host.endsWith("greenhouse.io") || u.searchParams.has("gh_jid")) {
    source = "ats";
    const m = u.pathname.match(/\/jobs\/(\d+)/);
    reqId = m ? m[1] : u.searchParams.get("gh_jid") || "";
  } else if (host.endsWith("smartrecruiters.com")) {
    source = "ats";
    const m = u.pathname.match(/\/[^/]+\/(\d+)/);
    if (m) reqId = m[1];
  } else if (host.endsWith("lever.co") || host.endsWith("ashbyhq.com")) {
    source = "ats";
  } else if (host.endsWith("oraclecloud.com")) {
    source = "ats";
    const m = u.pathname.match(/\/(?:requisitions\/preview|job)\/(\d+)/);
    if (m) reqId = m[1];
  }

  if (!reqId && title) {
    const tm = title.match(/\b((?:JR|REQ|R)-?\d{4,})\b/i);
    if (tm) reqId = tm[1];
  }

  return { canonicalUrl, source, reqId };
}

export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "Washington, DC",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
  PR: "Puerto Rico",
};

const STATE_RE = new RegExp(
  `(?<![A-Za-z])(${Object.keys(STATE_NAMES).join("|")})(?![A-Za-z])`,
  "g"
);
// "West Virginia" before "Virginia", so the longer name is found first.
const STATE_NAME_RE = new RegExp(
  `\\b(${Object.values(STATE_NAMES)
    .sort((a, b) => b.length - a.length)
    .join("|")})\\b`,
  "i"
);

const METRO_STATE: [RegExp, string][] = [
  [/\bnyc\b|new york city|manhattan|brooklyn/i, "NY"],
  [
    /san francisco|bay area|palo alto|mountain view|sunnyvale|santa clara|cupertino|san jose|los angeles|san diego/i,
    "CA",
  ],
  [/\bseattle\b|redmond|bellevue/i, "WA"],
  [/\bboston\b|cambridge/i, "MA"],
  [/\bchicago\b/i, "IL"],
  [/\baustin\b|\bdallas\b|\bhouston\b/i, "TX"],
  [/\batlanta\b/i, "GA"],
  [/\bdenver\b/i, "CO"],
  [/\bmiami\b|\borlando\b|\btampa\b/i, "FL"],
  [/philadelphia|pittsburgh/i, "PA"],
  [/\bphoenix\b/i, "AZ"],
  [/mclean|reston|arlington/i, "VA"],
  [/bethesda/i, "MD"],
];

export function regionsOf(locations: string[]): string[] {
  const out = new Set<string>();
  for (const loc of locations || []) {
    if (/remote/i.test(loc)) out.add("Remote");
    const named = loc.match(STATE_NAME_RE)?.[1].toLowerCase();
    const codes = loc.match(STATE_RE);
    if (codes) {
      codes.forEach((c) => out.add(STATE_NAMES[c]));
    } else if (named) {
      out.add(Object.values(STATE_NAMES).find((n) => n.toLowerCase() === named)!);
    } else {
      const metro = METRO_STATE.find(([re]) => re.test(loc));
      if (metro) out.add(STATE_NAMES[metro[1]]);
    }
  }
  if (!out.size) out.add("United States");
  return [...out];
}

export function workModeOf(job: Job): "remote" | "hybrid" | "onsite" | null {
  if (job.details?.mode) return job.details.mode;
  const locStr = (job.locations || []).join(" ").toLowerCase();
  if (/\bhybrid\b/.test(locStr)) return "hybrid";
  if (/\bremote\b/.test(locStr)) return "remote";
  return null;
}

export function isGradOnly(job: Job): boolean {
  const degs = job.details?.degrees?.length
    ? job.details.degrees
    : job.degrees || [];
  const t = (job.title || "").toLowerCase();
  if (/\bundergrad|\bbachelor/.test(t)) return false;
  if (/\bmaster'?s\b|\bmba\b|\bph\.?d|\bgraduate (student|intern)/.test(t))
    return true;
  if (!degs.length) return false;
  const acceptsUndergrad = degs.some((d) => /bachelor|associate/i.test(d));
  return !acceptsUndergrad;
}

export function hasWorkAuthRestriction(job: Job): boolean {
  const d: JobDetails | null = job.details;
  if (d?.citizenship || d?.clearance || d?.sponsorship === "no") return true;
  if (
    job.sponsorship &&
    /does not offer|no sponsor|u\.?s\.? citizen/i.test(job.sponsorship)
  ) {
    return true;
  }
  const t = (job.title || "").toLowerCase();
  return /clearance|ts\/sci|\bu\.?s\.? citizen/.test(t);
}

export function hourlyEquivalent(pay?: JobPay | null): number {
  if (!pay) return 0;
  const mid = ((pay.min || pay.max) + (pay.max || pay.min)) / 2;
  if (pay.per === "hour") return mid;
  if (pay.per === "week") return mid / 40;
  if (pay.per === "month") return mid / 173.33;
  if (pay.per === "year") return mid / 2080;
  return 0;
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

