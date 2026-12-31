"""
Supabase REST client for job_bot.py and details.py.

Uses Python's standard-library urllib so GitHub Actions needs zero pip
dependencies. Activated automatically whenever SUPABASE_URL and
SUPABASE_SERVICE_ROLE_KEY are set in the environment.
"""

import gzip
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

def _clean_supabase_url(raw):
    u = (raw or "").strip().rstrip("/")
    return re.sub(r"/(?:rest|auth|storage)/v1$", "", u, flags=re.I)


SUPABASE_URL = _clean_supabase_url(os.environ.get("SUPABASE_URL", ""))
SUPABASE_SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()

BATCH_SIZE = 500
_TIMEOUT = 30
# Must NOT start with "Mozilla/": Supabase blocks sb_secret_ keys when User-Agent looks like a browser.
_UA = "eng-openings-python/1.0"


def enabled():
    return bool(SUPABASE_URL and SUPABASE_SERVICE_KEY)


def _headers(extra=None):
    h = {
        "apikey": SUPABASE_SERVICE_KEY,
        "Content-Type": "application/json",
        "Accept-Encoding": "gzip",      # the free plan limits what is downloaded
        "User-Agent": _UA,
    }
    # Legacy JWT service_role keys (eyJ...) require Authorization: Bearer;
    # newer opaque sb_secret_... keys are passed solely in the apikey header.
    if not SUPABASE_SERVICE_KEY.startswith(("sb_secret_", "sb_publishable_")):
        h["Authorization"] = f"Bearer {SUPABASE_SERVICE_KEY}"
    if extra:
        h.update(extra)
    return h


def verify_connection(ctx, write=False):
    """Fail fast in <1s before spending minutes polling boards. With write,
    also prove that what's about to be posted can be remembered."""
    _request("GET", "watcher_meta", ctx, query={"select": "key", "limit": "1"})
    if write:
        set_meta("last_start", {"at": int(time.time())}, ctx)


def _request(method, path, ctx, query=None, body=None, prefer=None):
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    if query:
        url += "?" + urllib.parse.urlencode(query, safe="(),.*:")
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    extra = {"Prefer": prefer} if prefer else None
    req = urllib.request.Request(url, data=data, method=method, headers=_headers(extra))
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT, context=ctx) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            raw = raw.decode("utf-8", "replace")
            return json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:400]
        raise RuntimeError(f"Supabase {method} {path} HTTP {e.code}: {detail}") from e


def _call(function, ctx, **args):
    """One of the bot_ functions at the end of the schema. They look things up
    inside the database, so that a run downloads what it needs and not whole
    tables. Each returns a single JSON value: a list of rows would be cut off
    at 1,000."""
    return _request("POST", f"rpc/{function}", ctx, body=args)


def upsert_batches(table, rows, on_conflict, ctx, ignore_duplicates=False):
    if not rows:
        return
    resolution = "ignore-duplicates" if ignore_duplicates else "merge-duplicates"
    prefer = f"resolution={resolution},return=minimal"
    for i in range(0, len(rows), BATCH_SIZE):
        chunk = rows[i:i + BATCH_SIZE]
        _request(
            "POST",
            table,
            ctx,
            query={"on_conflict": on_conflict},
            body=chunk,
            prefer=prefer,
        )


# ---------------------------------------------------------------------------
# Requisition ID helper (aligns ATS listings with email Req IDs)
# ---------------------------------------------------------------------------

_WD_ID_RE = re.compile(r"^wd-[^-]+-(.+)$", re.I)
_WD_URL_RE = re.compile(r"/job/[^/]+/[^/?#]*?_([A-Za-z0-9-]+?)(?:-\d+)?(?:[/?#]|$)")
_GH_URL_RE = re.compile(r"greenhouse\.io/.*?/jobs/(\d+)|[?&]gh_jid=(\d+)", re.I)
_SR_URL_RE = re.compile(r"smartrecruiters\.com/[^/]+/(\d+)", re.I)
_OR_URL_RE = re.compile(r"/sites/[^/]+/(?:requisitions/preview|job)/(\d+)", re.I)
_TITLE_REQ_RE = re.compile(r"\b((?:JR|REQ|R)-?\d{4,})\b", re.I)


def extract_req_id(job_id, url, title=""):
    """Best-effort requisition ID from an ATS job id, URL, or title."""
    jid = str(job_id or "")
    u = str(url or "")
    if m := _WD_ID_RE.match(jid):
        return m[1]
    if m := _WD_URL_RE.search(u):
        return m[1]
    if m := _GH_URL_RE.search(u):
        return m[1] or m[2]
    if m := _SR_URL_RE.search(u):
        return m[1]
    if m := _OR_URL_RE.search(u):
        return m[1]
    if m := _TITLE_REQ_RE.search(str(title or "")):
        return m[1]
    return ""


# ---------------------------------------------------------------------------
# Watcher state (seen_keys + watcher_meta)
# ---------------------------------------------------------------------------

def get_meta(key, ctx):
    rows = _request("GET", "watcher_meta", ctx, query={"select": "value", "key": f"eq.{key}"}) or []
    return rows[0]["value"] if rows else None


def set_meta(key, value, ctx):
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    _request(
        "POST",
        "watcher_meta",
        ctx,
        query={"on_conflict": "key"},
        body=[{"key": key, "value": value, "updated_at": now_iso}],
        prefer="resolution=merge-duplicates,return=minimal",
    )


def _iso(ts):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts))


def load_watcher_state(ctx, cutoff):
    """The heartbeat message ids. Keys not needed since cutoff (epoch seconds)
    are deleted: see SEEN_DAYS in job_bot.py."""
    _request("DELETE", "seen_keys", ctx, query={"last_seen_ts": f"lt.{int(cutoff)}"},
             prefer="return=minimal")
    return dict(get_meta("heartbeat", ctx) or {})


def look_up_seen(lookups, keys, touch_before, ctx):
    """(the jobs none of whose keys are remembered, which of `keys` to save
    because they aren't stored or were last saved before touch_before).
    lookups is {job: its lookup keys}."""
    found = _call("bot_unseen", ctx, lookups=lookups, keys=sorted(keys), touch_before=int(touch_before))
    return set(found["jobs"]), set(found["keys"])


def save_seen(keys, ctx, tries=4):
    """Save {key: epoch}. Called right after the jobs were posted, so it tries
    hard: a key that isn't saved is a job posted twice."""
    rows = [{"key": k, "last_seen_ts": t} for k, t in sorted(keys.items())]
    for attempt in range(tries):
        try:
            upsert_batches("seen_keys", rows, on_conflict="key", ctx=ctx)
            return
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(2 ** attempt)


# ---------------------------------------------------------------------------
# Details cache (job_details_cache)
# ---------------------------------------------------------------------------

def load_details_cache(ids, ctx):
    """{id: entry} in the shape details.py expects, without the details
    themselves: those go from the cache to the jobs inside the database."""
    from details import _BUSY
    cache = _call("bot_details", ctx, ids=sorted(ids)) or {}
    for e in cache.values():
        if _BUSY.search(e.get("error") or ""):
            e["busy"] = True
    return cache


def save_details_entries(entries, ctx, fields):
    """Upsert modified details cache entries ({job_id: entry}) to Supabase."""
    if not entries:
        return
    rows = []
    for jid, e in entries.items():
        ok = bool(e.get("ok"))
        details_obj = {k: e[k] for k in fields if k in e} if ok else None
        rows.append({
            "job_id": jid,
            "fetched_at": int(e.get("at") or 0),
            "ok": ok,
            "tries": int(e.get("tries") or (1 if ok else 0)),
            "via": e.get("via") if ok else None,
            "error": None if ok else e.get("error"),
            "details": details_obj,
        })
    upsert_batches("job_details_cache", rows, on_conflict="job_id", ctx=ctx)


# ---------------------------------------------------------------------------
# Jobs feed sync
# ---------------------------------------------------------------------------

_records_on = None


def has_records(ctx):
    """Whether 002_job_records.sql has been run. Asked once a run."""
    global _records_on
    if _records_on is None:
        try:
            _request("GET", "jobs", ctx, query={"select": "misses,merged_into", "limit": "1"})
            _records_on = True
        except RuntimeError as e:
            if "42703" not in str(e):       # anything but "no such column"
                raise
            _records_on = False
    return _records_on


def records(lookups, owns, ctx):
    """Every stored job that lookups match, an entry for each match. lookups is
    {job: its lookup keys}, owns {job: the ids it will be saved with}."""
    return _call("bot_records", ctx, lookups=lookups, owns=owns) or []


def similar(companies, since, ctx):
    """Stored jobs, listed since then, at companies starting with these words."""
    return _call("bot_similar", ctx, companies=companies, since=int(since)) or []


def known_jobs(lookups, ctx):
    """{key: (id, first seen)} for the listings already stored, open or closed.
    lookups is {job: its lookup keys}; one key per match is enough."""
    rows = _call("bot_known_jobs", ctx, lookups=lookups) or []
    known = {}
    for jid, first_seen, key in rows:           # the oldest first
        known.setdefault(key or jid, (jid, first_seen))
    # A key that is a stored job's own id means that job.
    known.update({jid: (jid, first_seen) for jid, first_seen, key in rows if not key})
    return known


def unlisted_jobs(live, ctx):
    """The open listings that weren't found this run."""
    return _call("bot_unlisted_jobs", ctx, live=sorted(live)) or []


def _update_jobs(ids, change, ctx):
    ids = sorted(ids)
    for i in range(0, len(ids), 100):
        in_list = ",".join('"' + jid.replace('"', "") + '"' for jid in ids[i:i + 100])
        _request("PATCH", "jobs", ctx, query={"id": f"in.({in_list})"},
                 body=change, prefer="return=minimal")


def sync_jobs(rows, keys, closed_ids, held, scanned, companies_polled, now_ts, ctx,
              expired=frozenset(), merged=None, missed=None):
    """Upsert active listings, close the ones that are gone, and update the
    poll metadata. keys is {listing id: its id in the details cache}, expired
    the ids of rows too old to show, merged {retired id: the job it became} and
    missed {times in a row not listed: ids}."""
    on = has_records(ctx)
    skip = {"details"} if on else {"details", "reposted", "source_dates"}
    more = {"misses": 0, "merged_into": None} if on else {}
    renamed = {"reposted": "reposted_ts", "posted": "posted_ts", "updated": "updated_ts", "first_seen": "first_seen_ts"}
    upsert_batches("jobs", [
        {**{renamed.get(k, k): v for k, v in r.items() if k not in skip}, **more,
         "last_seen_ts": now_ts, "is_active": r["id"] not in expired}
        for r in rows], on_conflict="id", ctx=ctx)
    _call("bot_fill_details", ctx, listings=keys)

    if on and merged:
        # After the upsert, so the surviving job exists.
        n = _call("bot_merge_jobs", ctx, merges=merged)
        print(f"  merged {n['jobs']} saved copies into their jobs, carrying over"
              f" {n['passes']} passes and {n['applications']} applications")
    if on:
        set_meta("records", {"at": now_ts}, ctx)

    _update_jobs(closed_ids, {"is_active": False}, ctx)
    for n, ids in (missed or {}).items():
        _update_jobs(ids, {"misses": n}, ctx)

    active = len(rows) - len(expired) + held
    set_meta("last_poll", {"generated_at": now_ts, "scanned": scanned, "active_jobs": active}, ctx)
    set_meta("companies_polled", {"companies": companies_polled, "count": len(companies_polled)}, ctx)
    print(f"  synced {active} active jobs to Supabase"
          + (f" ({len(closed_ids)} closed)" if closed_ids else ""))


def prune(closed_before, read_before, ctx):
    """Delete listings that closed long ago, unless they were applied to, saved
    or passed on, and cached details nothing uses. What was alerted on is
    remembered separately, in seen_keys."""
    gone = _call("bot_prune", ctx, closed_before=int(closed_before), read_before=int(read_before))
    if any(gone.values()):
        print(f"  deleted {gone['jobs']} old closed jobs and {gone['details']} cached details")
