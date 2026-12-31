export interface JobPay {
  min: number;
  max: number;
  per: "hour" | "week" | "month" | "year";
}

export interface JobGradWindow {
  from?: string;
  to?: string;
}

export interface JobDetails {
  degrees?: string[];
  grad?: JobGradWindow;
  sponsorship?: "yes" | "no";
  /** "citizen": US citizens only. "person": US persons, so green card holders,
      refugees and asylees too (ITAR and similar). */
  citizenship?: "citizen" | "person";
  clearance?: boolean;
  pay?: JobPay;
  mode?: "remote" | "hybrid" | "onsite";
  skills?: string[];
  gpa?: number;
  years?: number;
}

export interface Job {
  id: string;
  dedupe_key: string | null;
  req_id: string | null;
  title: string;
  company: string;
  company_key: string;
  locations: string[];
  terms: string[];
  url: string;
  posted_ts: number;
  /** When a source last posted it anew. Missing before migration 002. */
  reposted_ts?: number;
  updated_ts: number;
  first_seen_ts: number;
  last_seen_ts: number;
  source: "ats" | "simplify" | "coawp" | "jobright" | string;
  board: string | null;
  /** Which group of roles, from words.json by way of the bot. */
  family: string | null;
  category: string | null;
  sponsorship: string | null;
  degrees: string[];
  company_url: string | null;
  details: JobDetails | null;
  seen_keys: string[];
  /** The job this row turned out to be another copy of. */
  merged_into?: string | null;
  is_active: boolean;
}

export type CompanyRuleKind = "prefer" | "hide";

export interface CompanyRule {
  company_key: string;
  company_name: string;
  rule: CompanyRuleKind;
  notes: string;
  created_at?: string;
  updated_at?: string;
}

export interface DismissedJob {
  job_id: string;
  company: string | null;
  title: string | null;
  dismissed_at: string;
}

export const APPLICATION_STATUSES = [
  "Saved",
  "Waiting response",
  "Assessment",
  "Interviewing",
  "Offer",
  "No response",
  "Rejected",
  "Withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export interface ApplicationEvent {
  id: string;
  application_id: string;
  actor: "manual" | "agent" | "sheet_import";
  from_status: string | null;
  to_status: string | null;
  note: string;
  email_url: string;
  created_at: string;
}

export interface Application {
  id: string;
  job_id: string | null;
  company: string;
  company_key: string;
  role: string;
  req_id: string;
  status: ApplicationStatus;
  applied_date: string;
  last_update: string;
  latest_email: string;
  job_url: string;
  locations: string[];
  source: string;
  notes: string;
  created_at: string;
  updated_at: string;
  events?: ApplicationEvent[];
}

export interface WatcherPollMeta {
  generated_at: number;
  scanned?: {
    feeds?: number;
    ats?: number;
    boards?: number;
    /** Boards tried in the last check that gave no answer. */
    unanswered?: number;
    /** Boards that answered in the last check. Missing from older data. */
    answered?: number;
    /** Boards left for a later check. */
    waiting?: number;
  };
  active_jobs?: number;
}
