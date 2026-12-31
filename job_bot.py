#!/usr/bin/env python3
"""
Engineering internship watcher.

Polls the Simplify, coawp and Jobright feeds and company job boards, keeps US
mechanical, design and manufacturing internships and co-ops, and posts new
ones to Discord. The words that decide what counts are in words.json, the
boards in boards/.

Look around:  python3 job_bot.py --export    (writes data/jobs.json, posts nothing)
Every run:    python3 job_bot.py             (the first one posts nothing, only remembers)
Dry run:      python3 job_bot.py --dry-run   (prints instead of posting, remembers nothing)
Start over:   python3 job_bot.py --seed      (marks everything open now as seen)
New boards:   python3 job_bot.py --suggest-boards  (adds feed companies' boards;
              --open-prs proposes them as pull requests instead)
"""

import argparse
import json
import os
import re
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timezone
from itertools import combinations
from pathlib import Path

import ats
import coawp
import details
import filters
import jobright
import supabase_sync

# ---------------------------------------------------------------------------
# CONFIG
# ---------------------------------------------------------------------------

try:
    import certifi
    SSL_CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    SSL_CTX = ssl.create_default_context()

WEBHOOK_URL = os.environ.get("WEBHOOK_URL", "")
# Optional: separate channel for direct-ATS alerts. Falls back to WEBHOOK_URL.
WEBHOOK_URL_ATS = os.environ.get("WEBHOOK_URL_ATS", "")
WEBHOOK_KIND = os.environ.get("WEBHOOK_KIND", "discord")  # "discord" or "slack"

SIMPLIFY = ("https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/"
            "dev/.github/scripts/listings.json")

# Alert only about jobs posted in the last ALERT_DAYS. A board read for the
# first time, or a feed flagging an old listing as open again, is full of jobs
# that aren't news.
ALERT_DAYS = 14

# Show jobs on the website for this long after they were posted, as long as
# they're still open.
SITE_DAYS = int(os.environ.get("SITE_DAYS") or 60)

# A job is remembered this long after it was last listed, then forgotten. Short
# enough that next year's opening alerts again even if the company reopens the
# same posting, long enough that nothing comes back within one season.
SEEN_DAYS = 270

# In Supabase, closed jobs are deleted this long after they were last listed,
# except the ones that were applied to, saved or passed on. Cached details go
# this long after they were read, once no open job needs them.
CLOSED_DAYS = 90

# A listing closes once its source has been read this many times without it.
MISSES_TO_CLOSE = 3

# A source's new date counts as a repost only when it moves by this much.
REPOST_GAP = 2 * 86400

# After this long unlisted, a similar title is a new opening, not a repost.
FORGET_DAYS = 180

# Dates only need to be roughly right, so a key is saved again this often.
TOUCH_DAYS = 30

STATE_FILE = Path(__file__).parent / "seen.json"
# Everything currently matching, for running the website without Supabase.
SITE_FILE = Path(__file__).parent / "data" / "jobs.json"
UA = {"User-Agent": "Mozilla/5.0 (compatible; eng-openings)"}


# ---------------------------------------------------------------------------
# FETCH + FILTER
# ---------------------------------------------------------------------------

def get_json(url, timeout=60):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as r:
        return json.loads(r.read().decode())


def fetch_feeds(failed=None, read=None):
    """The three feeds' listings, without the company boards."""
    read = set() if read is None else read
    jobs = []
    for name, get in (("simplify", lambda: get_json(SIMPLIFY)),
                      ("coawp", lambda: coawp.parse(get_json(coawp.URL)))):
        try:
            data = get()
            jobs.extend({**j, "_board": f"feed/{name}"} for j in data)
            read.add(f"feed/{name}")
            print(f"  fetched {len(data):,} from {name}")
        except Exception as e:
            print(f"  WARN: {name} failed: {type(e).__name__}: {e}", file=sys.stderr)
            if failed is not None:
                failed.add(name)
    rows = jobright.fetch_jobright(SSL_CTX, failed=failed)
    if rows:
        read.add("feed/jobright")
    jobs.extend({**j, "_board": "feed/jobright"} for j in rows)
    return jobs


def fetch_all(failed, boards, read, workday=None):
    """Every listing from every source whose turn it is. `failed` collects the
    ones that didn't answer: "simplify", "coawp", or how the ids of a source's
    jobs begin. `boards` is when each board was last tried, updated here, and
    `read` collects the feeds and boards that did answer."""
    return fetch_feeds(failed, read) + ats.fetch_ats(
        SSL_CTX, failed=failed, polled=boards, read=read, workday=workday)


def is_ats(job):
    return str(job.get("source", "")).startswith("ats:")


def family(job):
    """Which group of roles a listing belongs to, or None if it isn't for us.
    A feed's copy counts as being on the board it links to."""
    board = job.get("_board") or ""
    if not is_ats(job):
        board = "/".join(filter(None, ats.board_for_link(job.get("url"))))
    return filters.family_of(job.get("title") or "", board, job.get("company") or "")


def fits(job):
    """The right kind of role, wherever it is. The feeds list nothing but
    internships; a board has to say so, in the title or in its job type."""
    title = job.get("title") or ""
    if is_ats(job) and not (job.get("intern") or filters.INTERN_RE.search(title)):
        return False
    return family(job) is not None and not filters.is_past(job)


def relevant(job):
    """The title and location filters, whether or not the listing is still
    open or recent."""
    return fits(job) and filters.is_us(job)


def current(job):
    """Open, and recent enough to show. No date passes: some boards never give one."""
    if not (job.get("active") and job.get("is_visible", True)):
        return False
    return younger(job, SITE_DAYS)


def younger(job, days):
    posted = job.get("date_posted") or 0
    return not posted or time.time() - posted <= days * 86400


def matches(job):
    return current(job) and relevant(job)


# Postings opened per run just to learn where they are. The rest wait.
PLACES_PER_RUN = 60


def find_places(jobs, cache, limit=PLACES_PER_RUN):
    """Workday lists a job in several places as "4 Locations", and some plants
    by a name alone. For jobs that otherwise fit, ask the posting. Until it has
    answered, the first place in the link will do; failing that the job is kept
    with no location. One whose link starts abroad waits for the posting."""
    def unclear(j):
        return filters.judge(j) is None and "myworkday" in (j.get("url") or "")

    def read(j):
        return (cache.get(job_key(j)) or {}).get("places")

    todo = [j for j in jobs if unclear(j) and not read(j)]
    if todo:
        print(f"  {len(todo)} listings don't say where they are; asking their postings")
    cache = details.update([(job_key(j), j["url"]) for j in todo], SSL_CTX,
                           limit=limit, cache=cache, prune=False)
    out, unknown = [], 0
    for j in jobs:
        if unclear(j):
            first = filters.path_place(j["url"])
            if read(j):
                j = {**j, "locations": read(j)}
            elif filters.judge_place(first) == "us":
                j = {**j, "locations": [" ".join(first.replace("-", " ").split())]}
            else:
                unknown += 1
                if filters.is_vague(j) and filters.judge_place(first) is None:
                    j = {**j, "locations": [], "_unplaced": True}
        out.append(j)
    if unknown:
        print(f"  {unknown} of them still don't")
    return out, cache


def find_matches(all_jobs, places=PLACES_PER_RUN):
    """(what to show, the details cache as it stands)."""
    fitting = [j for j in all_jobs if current(j) and fits(j)]
    cache = details.load(SSL_CTX if supabase_sync.enabled() else None, [job_key(j) for j in fitting])
    fitting, cache = find_places(fitting, cache, places)
    hits = [j for j in fitting if filters.is_us(j) or j.get("_unplaced")]
    unknown = [j for j in fitting if filters.judge(j) is None and not j.get("_unplaced")]
    print(f"  {len(fitting)} titles fit; {len(hits)} in the US, "
          f"{len(unknown)} with no place we recognize")
    if unknown:
        shown = sorted({l for j in unknown for l in j.get("locations") or [] if l})
        print("    unrecognized: " + "; ".join(shown[:12]) + (" ..." if len(shown) > 12 else ""))
    deduped = drop_cross_source_dupes(hits)
    print(f"  {len(deduped)} listings match your filters"
          + (f" ({len(hits) - len(deduped)} duplicates merged)" if len(deduped) < len(hits) else ""))
    return deduped, cache


def job_key(job):
    """Stable identity. Falls back to company+title if the feed has no id."""
    return job.get("id") or f"{job.get('company_name')}::{job.get('title')}"


# Simplify rewrites titles ("Reliability Data Analyst Intern- CO" becomes
# "Data Analyst Intern") but links straight to the company's own posting, so
# the posting id in the URL is the surest cross-source match there is.
_POSTING_IDS = [
    # Workday, on {tenant}.wdN.myworkdayjobs.com or wdN.myworkdaysite.com/
    # recruiting/{tenant}: tenant plus the requisition number, which follows
    # the last underscore. Requiring the underscore keeps "/apply" out.
    (re.compile(r"//(?:([a-z0-9-]+)\.)?wd\d+\.myworkday(?:jobs|site)\.com/"
                r"(?:[a-z]{2}-[a-z]{2}/)?(?:recruiting/([^/]+)/)?"
                r"[^/]+/job/(?:[^/]+/)?[^/?#]*_([^/?#_]+)", re.I),
     lambda m: f"wd:{m[1] or m[2]}:{_REPOST.sub(lambda x: x[1], m[3])}"),
    (re.compile(r"greenhouse\.io/.*?jobs/(\d+)|[?&]gh_jid=(\d+)", re.I),
     lambda m: f"gh:{m[1] or m[2]}"),
    (re.compile(r"(?:lever\.co|ashbyhq\.com)/[^/]+/([0-9a-f-]{36})", re.I),
     lambda m: f"uuid:{m[1]}"),
    (re.compile(r"smartrecruiters\.com/[^/]+/(\d{6,})", re.I),
     lambda m: f"sr:{m[1]}"),
    (re.compile(r"//([a-z0-9.-]+)\.oraclecloud\.com/.*?/(?:job|requisitions/preview)/(\d+)", re.I),
     lambda m: f"or:{m[1]}:{m[2]}"),
    # Not polled, but the feeds link to them, and two numbers are two jobs.
    (re.compile(r"//([a-z0-9.-]+)\.icims\.com/jobs/(\d+)", re.I),
     lambda m: f"ic:{m[1]}:{m[2]}"),
    (re.compile(r"//([a-z0-9.-]+\.(?:successfactors\.(?:com|eu)|taleo\.net|eightfold\.ai))/"
                r".*?(?:job_?(?:req)?_?id|job|pid)[=/](\d+)", re.I),
     lambda m: f"{m[1]}:{m[2]}"),
]

# Workday adds -1, -2 when a requisition is posted again: "R5045059-1".
_REPOST = re.compile(r"^(.*\d{5,})-\d{1,2}$")

_CO_SUFFIXES = re.compile(
    r"\b(inc|llc|ltd|corp|corporation|co|company|group|holdings|technologies|"
    r"technology|usa|us|the)\b")
_SEASON = re.compile(
    r"\b(summer|fall|autumn|winter|spring)\b|\b20\d\d\b|\bfy\d\d\b")
_REQ_ID = re.compile(r"\b[a-z]?\d{4,}\b")
_FILLER = {"a", "an", "and", "at", "for", "in", "of", "the", "to", "with",
           "u", "s", "usa"}
# "Mechanical Intern - TX", "Quality Co-op CO, MN". Case-sensitive, so
# "Intern - IT" keeps its IT.
_TRAILING_STATES = re.compile(
    r"(?:[^A-Za-z0-9]+(?:" + "|".join(sorted(filters.STATE_CODES)) + r")\b)+[^A-Za-z0-9]*$")
_TERM = re.compile(r"\b(summer|fall|autumn|winter|spring)\b", re.I)
_YEAR = re.compile(r"\b(20[2-9]\d)\b")


def posting_id(url):
    """'https://x.wd5.myworkdayjobs.com/en-US/Site/job/City/Title_R123' ->
    'wd:x:title_r123'. None for URLs not on a board we recognize."""
    for rx, fmt in _POSTING_IDS:
        m = rx.search(url or "")
        if m:
            return fmt(m).lower()
    return None


def _norm(s, extra=None):
    s = (s or "").lower()
    s = re.sub(r"[‐-―]", "-", s)      # unicode dashes -> ascii
    s = s.replace("&", " and ")
    if extra:
        s = extra(s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def _title_words(title):
    t = _norm(title, lambda s: _REQ_ID.sub(" ", _SEASON.sub(" ", s)))
    t = re.sub(r"\binternships?\b", "intern", t)
    return re.sub(r"\b(co op|coop)\b", "intern", t)


def season(job):
    """The hiring season: '2027' for summer 2027, '2027-fall' for a fall
    co-op. From the title or the feed's term, else from the posting date: from
    July on, companies hire for next summer."""
    text = " ".join([job.get("title") or "", *(job.get("terms") or [])])
    years = _YEAR.findall(text)
    if years:
        year = min(years)
    else:
        d = datetime.fromtimestamp(job.get("date_posted") or time.time(), timezone.utc)
        year = str(d.year + (d.month >= 7))
    # The title says it best; a feed may tag one job with several terms.
    names = _TERM.findall(job.get("title") or "") or _TERM.findall(text)
    terms = {t.lower().replace("autumn", "fall") for t in names}
    return year if not terms or "summer" in terms else f"{year}-{'-'.join(sorted(terms))}"


def role_key(job):
    """Company, title and season, the same from every source. None if there's
    too little to go on.

    Normalizes away what differs between sources: company suffixes, season and
    year tags in the title, requisition ids, and 'internship' vs 'intern'.
    These end up in the stored keys, so changing what this returns re-alerts
    roles."""
    company = _norm(job.get("company_name"), lambda s: _CO_SUFFIXES.sub(" ", s))
    title = _title_words(job.get("title"))
    if not company or not title:
        return None
    return f"{company.replace(' ', '')}::{title}::{season(job)}"


def place_role_keys(job):
    """role_key at each of the listing's places: the same title at twelve
    plants is twelve jobs."""
    role = role_key(job)
    return {f"{role}::{p}" for p in filters.place_keys(job) or {"?"}} if role else set()


def dedupe_key(job):
    """One readable key per listing, stored with it."""
    return min(place_role_keys(job), default=f"!{job_key(job)}")


def _company(job):
    """'The Hartford' -> ('hartford',). Unlike dedupe_key, suffixes stay:
    _same_role matches on prefixes, and with 'Group' stripped, Capital Group
    would be a prefix of Capital One."""
    words = _norm(job.get("company_name")).split()
    return tuple(words[1:] if words[:1] == ["the"] else words)


def _loose_title(job):
    """dedupe_key's title, loosened for _same_role: trailing state codes and
    filler words dropped and the rest sorted, so 'Summer 2027 Intern - Quality
    Engineer' and 'Quality Engineer Intern - WI' both become 'engineer intern quality'."""
    t = _title_words(_TRAILING_STATES.sub("", job.get("title") or ""))
    return " ".join(sorted(set(t.split()) - _FILLER))


# Words that say nothing about which job it is. Not "graduate" or "masters":
# employers post those as separate jobs.
_GENERIC = _FILLER | {"program", "programme", "opportunity", "opportunities",
                      "student", "students", "university", "hybrid", "remote",
                      "onsite", "new"}


def _core_words(job):
    """The title's words that identify the job, in any order. Beyond
    _loose_title, places and generic words go too, so 'Quality Intern - Moline,
    IL' and 'Quality Internship Program' are equal when both are in Moline.
    None if fewer than two words are left: too little to go on."""
    places = set(_norm(" ".join(l for l in job.get("locations") or [] if l)).split())
    words = frozenset(_loose_title(job).split()) - _GENERIC - places
    return words if len(words) > 1 else None


def _states(job):
    """US state codes named in the listing's locations."""
    return {k.rsplit("|", 1)[1] for k in filters.place_keys(job)} - {""}


# What's remembered about a job once it has been posted:
#   its id, and pid:<number> where the link carries a posting number
#   dk:<role at a place>
#   dn:<role at a place>, only if the listing had no number
#
# Two numbers are two jobs, so a numbered listing is only known by its number,
# or by an unnumbered copy (a feed's) of the same role at the same place. An
# unnumbered listing is known by any copy of the role at its place.

def _own_keys(job):
    pid = posting_id(job.get("url"))
    keys = {job_key(job)} | {f"dk:{k}" for k in place_role_keys(job)}
    return keys | ({f"pid:{pid}"} if pid else {f"dn:{k}" for k in place_role_keys(job)})


def _own_lookup(job):
    pid = posting_id(job.get("url"))
    kind = "dn" if pid else "dk"
    keys = {job_key(job)} | {f"{kind}:{k}" for k in place_role_keys(job)}
    return keys | ({f"pid:{pid}"} if pid else set())


def seen_keys(job):
    """Every key to remember this job by. A listing that absorbed duplicates
    carries their keys too."""
    return job.get("_keys") or _own_keys(job)


def lookup_keys(job):
    """The keys that mean this job was seen before, if any is remembered."""
    return job.get("_lookup") or _own_lookup(job)


def _same_role(a, b):
    """The looser match, for two listings with the same _loose_title. The
    company names must agree as far as the shorter one goes ('Corning' /
    'Corning Incorporated'), and the seasons and places must agree as far as
    both are known: the town if both name one, else the state."""
    ca, cb = _company(a), _company(b)
    n = min(len(ca), len(cb))
    if not n or ca[:n] != cb[:n] or season(a) != season(b):
        return False
    pa, pb = filters.place_keys(a), filters.place_keys(b)
    if not pa or not pb or pa & pb:
        return True
    towns = lambda ps: all(p.split("|")[0] for p in ps)
    if towns(pa) and towns(pb):
        return False
    sa, sb = _states(a), _states(b)
    return not sa or not sb or bool(sa & sb)


def drop_cross_source_dupes(jobs):
    """Within one run, keep one copy of each role. Prefer the direct-ATS
    version: it links to the company's own posting.

    Listings are the same role if they share an id or posting number, or an
    unnumbered one matches another by role and place. Matches chain, so a
    Simplify copy can tie a board copy to a Jobright copy, but two groups with
    different posting numbers are never joined, however alike the titles. The
    kept copy carries every copy's keys."""
    parent = list(range(len(jobs)))
    pids = [{p} if (p := posting_id(j.get("url"))) else set() for j in jobs]

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def join(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
            pids[rb] |= pids[ra]

    def may_join(a, b):
        pa, pb = pids[find(a)], pids[find(b)]
        return not (pa and pb and not pa & pb)

    owner, by_role, by_title = {}, defaultdict(list), defaultdict(list)
    for i, j in enumerate(jobs):
        join(i, owner.setdefault(job_key(j), i))
        for p in pids[i] and [posting_id(j.get("url"))]:
            join(i, owner.setdefault(f"pid:{p}", i))
        for k in place_role_keys(j):
            by_role[k].append(i)
        if t := _core_words(j) or _loose_title(j):
            by_title[t].append(i)
    for idxs in by_role.values():
        for a, b in combinations(idxs, 2):
            if may_join(a, b):
                join(a, b)
    for idxs in by_title.values():
        for a, b in combinations(idxs, 2):
            if may_join(a, b) and _same_role(jobs[a], jobs[b]):
                join(a, b)

    groups = defaultdict(list)
    for i, j in enumerate(jobs):
        groups[find(i)].append(j)
    return [_combine(copies) for copies in groups.values()]


def _combine(copies):
    """One listing for several copies of a job, carrying every copy's keys."""
    keep = next((c for c in copies if is_ats(c)), copies[0])
    if len(copies) == 1:
        return keep
    dates = defaultdict(int)
    for c in copies:
        for source, day in _source_dates(c).items():
            dates[source] = max(dates[source], day)
    keep = {**keep, "_keys": set().union(*map(seen_keys, copies)),
            "_lookup": set().union(*map(lookup_keys, copies)),
            "_boards": set().union(*(c.get("_boards") or {c.get("_board")} for c in copies)),
            "_dates": dict(dates)}
    if _pids(keep["_keys"]):
        _drop_unnumbered(keep)
    # A feed copy often knows the term, which boards never give.
    keep["terms"] = keep.get("terms") or next(
        (c["terms"] for c in copies if c.get("terms")), [])
    return keep


def _drop_unnumbered(job):
    """We know which number the unnumbered copies stand for."""
    job["_keys"] = {k for k in job["_keys"] if not k.startswith("dn:")}
    job["_lookup"] = {k for k in job["_lookup"] if not k.startswith("dk:")}


def _pids(keys):
    return {k for k in keys if k.startswith("pid:")}


def _source_dates(job):
    """{source: the date it gives now}, for each source with a copy."""
    if "_dates" in job:
        return job["_dates"]
    day = job.get("date_posted") or 0
    return {_site_source(job)[0]: day} if day else {}


# ---------------------------------------------------------------------------
# JOB RECORDS
# ---------------------------------------------------------------------------
# A job gets one id and one posting date the first time any source lists it,
# and keeps both. Reposts and copies found later attach to it, so they can't
# move it up the list, get it past ALERT_DAYS or undo a pass.

def attach_records(hits):
    """Match this run's jobs to the stored ones. Returns (the jobs to list,
    jobs reposted after SITE_DAYS, {retired id: the job it became}). Saves
    nothing: export_site does."""
    now = int(time.time())
    on, stale = True, set()
    found = defaultdict(list)                    # job -> [(how sure, record)]
    lookups = {job_key(j): sorted(lookup_keys(j)) for j in hits}
    if supabase_sync.enabled():
        on = supabase_sync.has_records(SSL_CTX)
        if on:
            owns = {job_key(j): sorted(k for k in seen_keys(j) if not k.startswith(("dk:", "dn:")))
                    for j in hits}
            for r in supabase_sync.records(lookups, owns, SSL_CTX):
                if r["last_seen"] < now - FORGET_DAYS * 86400:
                    stale.add(r["id"])      # last year's opening
                    continue
                found[r["job"]].append((_sureness(r["job"], r["id"], r["key"]), r))
        else:
            print("  job records are off: reposts can come back until"
                  " supabase/migrations/002_job_records.sql has been run")
            known = supabase_sync.known_jobs(lookups, SSL_CTX)
            for key, keys in lookups.items():
                for k in keys:
                    if k in known:
                        rid, first = known[k]
                        found[key].append((_sureness(key, rid, k), {"id": rid, "first_seen": first}))
    else:
        by_key = defaultdict(list)
        for r in _site_records():
            for k in {r["id"], *(r.get("seen_keys") or [])}:
                by_key[k].append(r)
        for key, keys in lookups.items():
            for k in keys:
                for r in by_key.get(k, ()):
                    found[key].append((_sureness(key, r["id"], k), r))
    if on:
        _find_reworded(hits, found, now)
    out, merged = _settle(hits, found, now, on, stale)
    listed = [j for j in out if younger(j, SITE_DAYS)]
    old = [j for j in out if not younger(j, SITE_DAYS)]
    if merged or old:
        print(f"  {len(merged)} saved copies turned out to be known jobs,"
              f" {len(old)} listings are reposts of jobs older than {SITE_DAYS} days")
    return listed, old, merged


def _sureness(job, record_id, key):
    """0 for its own record, 1 for a shared id or number, 2 for role and place."""
    return 0 if record_id == job else 2 if key.startswith(("dk:", "dn:")) else 1


def _find_reworded(hits, found, now):
    """For jobs nothing matched, look for a stored job with the same words in
    another order. The first run with records does this for every job, to merge
    the copies saved before."""
    if supabase_sync.enabled():
        ask = hits if supabase_sync.get_meta("records", SSL_CTX) is None else \
            [j for j in hits if job_key(j) not in found]
        firsts = {w[0] for j in ask if (w := _company_words(j.get("company_name")))}
        stored = supabase_sync.similar(sorted(firsts), now - FORGET_DAYS * 86400, SSL_CTX) if firsts else []
    else:
        ask, stored = [j for j in hits if job_key(j) not in found], _site_records()
    by_words = defaultdict(list)
    for r in stored:
        c = {"title": r["title"], "company_name": r["company"], "locations": r.get("locations"),
             "terms": r.get("terms"), "date_posted": r.get("posted") or r.get("first_seen")}
        if w := _core_words(c):
            by_words[w].append((c, r))
    for j in ask:
        same = [r for c, r in by_words.get(_core_words(j), ()) if _same_role(j, c)]
        if not filters.place_keys(j):
            same = same[:1]              # without a place it fits every plant
        had = {r["id"] for _, r in found.get(job_key(j), ())}
        for r in same:
            if r["id"] not in had:
                found[job_key(j)].append((3, r))


def _settle(hits, found, now, merge=True, stale=frozenset()):
    """Give each job its record: (jobs, {retired id: surviving id}). The surest
    matches go first. Two employer numbers never share a record. Without merge,
    a job takes one record and the others stay as they are. stale ids belong to
    openings long gone, so a job that would get one gets a new id."""
    root = list(range(len(hits)))
    pids = [_pids(seen_keys(j)) for j in hits]
    at = {job_key(j): i for i, j in enumerate(hits)}
    owner, mine = {}, defaultdict(list)

    def find(i):
        while root[i] != i:
            i = root[i]
        return i

    def clash(a, b):
        return bool(a and b and not a & b)

    age = lambda r: (r.get("first_seen") or now, r["id"])
    pairs = [(sure, *age(r), at[key], r) for key, rs in found.items() for sure, r in rs]
    for sure, _, rid, i, r in sorted(pairs, key=lambda p: p[:4]):
        i, theirs = find(i), _pids(r.get("ids") or ())
        if rid not in owner:
            if (sure and clash(pids[i], theirs)) or (mine[i] and not merge):
                continue
            owner[rid] = i
            mine[i].append(r)
            pids[i] |= theirs
        elif merge and (o := find(owner[rid])) != i and not clash(pids[i], pids[o]):
            root[i] = o                 # one job, listed under two titles
            mine[o] += mine.pop(i, [])
            pids[o] |= pids[i]

    groups, out, merged = defaultdict(list), [], {}
    for i, j in enumerate(hits):
        groups[find(i)].append(j)
    for i, copies in groups.items():
        j = {**_combine(copies)}
        dates = _source_dates(j)
        j["_keys"], j["_lookup"] = set(seen_keys(j)), set(lookup_keys(j))
        records = sorted(mine.get(i, ()), key=age)
        fresh_id = job_key(j)
        if fresh_id in stale:
            fresh_id += f"~{season(j)}"
        j["_id"] = records[0]["id"] if records else fresh_id
        j["_first_seen"] = (records and records[0].get("first_seen")) or now
        j["_reposted"], j["_dates"] = 0, dict(dates)
        for r in records:
            merged.update({r["id"]: j["_id"]} if r["id"] != j["_id"] else {})
            ids = {r["id"], *(r.get("ids") or ())}
            j["_keys"] |= ids
            j["_lookup"] |= ids
            j["_reposted"] = max(j["_reposted"], r.get("reposted") or 0)
            for source, first in (r.get("dates") or {}).items():
                if first and dates.get(source, 0) - first >= REPOST_GAP:
                    j["_reposted"] = max(j["_reposted"], dates[source])
                j["_dates"][source] = min(first, j["_dates"].get(source) or first)
        if _pids(j["_keys"]):
            _drop_unnumbered(j)
        if records and "posted" in records[0]:
            first = next((r["posted"] for r in records if r.get("posted")), 0)
            j["date_posted"] = first or min(j.get("date_posted") or 0, j["_first_seen"])
        out.append(j)
    return out, merged


# ---------------------------------------------------------------------------
# NOTIFY
# ---------------------------------------------------------------------------

class HookGone(Exception):
    """The webhook itself is wrong or deleted, so nothing more will post."""


SENT, REFUSED, FAILED = "sent", "refused", "failed"
_SEND_TRIES = 5
_MAX_WAIT = 90          # longest rate limit waited out; past it, try next run


def _retry_after(e, body):
    try:
        return float(json.loads(body).get("retry_after"))
    except (ValueError, TypeError, AttributeError):
        pass
    try:
        return float(e.headers.get("Retry-After"))
    except (ValueError, TypeError, AttributeError):
        return 5.0


def send(payload, hook, sleep=time.sleep):
    """Post one message. SENT only once the service has confirmed it; REFUSED
    if this message can never be accepted; FAILED if it's worth another go on
    the next run. Raises HookGone if the webhook doesn't exist.

    A reply that gets lost on the way back is the one case that can't be told
    apart from a message that never arrived. Those aren't sent again within a
    run, but count as FAILED, since a repeat beats a lost job."""
    url = hook
    if WEBHOOK_KIND == "discord":       # answer only once the message exists
        url += ("&" if "?" in hook else "?") + "wait=true"
    for attempt in range(_SEND_TRIES):
        req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json", **UA})
        try:
            with urllib.request.urlopen(req, timeout=30, context=SSL_CTX) as r:
                return SENT if r.status < 300 else FAILED
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace") if e.fp else ""
            if e.code == 429:
                wait = _retry_after(e, body)
                if wait > _MAX_WAIT or attempt == _SEND_TRIES - 1:
                    print(f"  WARN: rate limited for {wait:.0f}s, trying again next run", file=sys.stderr)
                    return FAILED
                sleep(wait + 0.5)
            elif e.code in (401, 403, 404):
                raise HookGone(f"the webhook answered {e.code}: {body[:200]}")
            elif e.code >= 500:
                if attempt >= 2:
                    print(f"  ERROR posting: HTTP {e.code}", file=sys.stderr)
                    return FAILED
                sleep(2 * (attempt + 1))
            else:
                print(f"  ERROR posting: HTTP {e.code} {body[:300]}", file=sys.stderr)
                return REFUSED
        except Exception as e:
            print(f"  ERROR posting: {type(e).__name__}: {e}", file=sys.stderr)
            return FAILED
    return FAILED


def human_age(ts):
    """'3h ago' style, for Slack and dry-run output."""
    if not ts:
        return "unknown"
    secs = time.time() - ts
    if secs < 0:
        return "just posted"
    mins = secs / 60
    if mins < 60:
        return "just posted" if mins < 5 else f"{int(mins)}m ago"
    hours = mins / 60
    if hours < 24:
        return f"{int(hours)}h ago"
    days = hours / 24
    if days < 14:
        return f"{int(days)}d ago"
    return f"{int(days / 7)}w ago"


def freshness_color(ts):
    """Green under a day, amber under three, grey beyond."""
    if not ts:
        return 0x95A5A6
    hrs = (time.time() - ts) / 3600
    return 0x2ECC71 if hrs < 24 else 0xF1C40F if hrs < 72 else 0x95A5A6


def fmt_line(job):
    loc = ", ".join((job.get("locations") or ["Location not given"])[:3])
    terms = "/".join(job.get("terms") or [])
    return (job["company_name"], job["title"], loc, terms,
            job.get("url", ""), job.get("date_posted") or 0)


def _discord_message(jobs):
    embeds = []
    for j in jobs:
        company, title, loc, terms, url, posted = fmt_line(j)
        embed = {
            "title": (title or "Untitled")[:200],
            "color": freshness_color(posted),
            "fields": [
                {"name": "Company", "value": (company or "")[:100] or "\u2014", "inline": True},
                {"name": "Location", "value": loc[:100] or "\u2014", "inline": True},
                {"name": "Term", "value": terms[:100] or "\u2014", "inline": True},
                {"name": "Posted", "value": (
                    f"<t:{posted}:d>, <t:{posted}:R>" if posted else "unknown"
                ), "inline": False},
            ],
        }
        if re.match(r"https?://\S+$", url or ""):   # Discord refuses anything else
            embed["url"] = url
        embeds.append(embed)
    n = len(jobs)
    return {"content": f"**{n} new engineering {'role' if n == 1 else 'roles'}**", "embeds": embeds}


def _slack_message(jobs):
    lines = []
    for j in jobs:
        company, title, loc, terms, url, posted = fmt_line(j)
        lines.append(f"\u2022 <{url}|*{title}*>, {company} \u00b7 {loc} \u00b7 {terms}"
                     f" \u00b7 _posted {human_age(posted)}_")
    n = len(jobs)
    return {
        "text": f"{n} new engineering {'role' if n == 1 else 'roles'}",
        "blocks": [{"type": "section",
                    "text": {"type": "mrkdwn", "text": "\n".join(lines)[:2900]}}],
    }


def _send_one(job, make, hook, sleep):
    """One job by itself, as plain text if Discord won't have it any other way."""
    result = send(make([job]), hook, sleep)
    if result == REFUSED:
        text = f"New: {job.get('title')} at {job.get('company_name')} {job.get('url') or ''}"
        result = send({"text" if WEBHOOK_KIND == "slack" else "content": text[:1900]}, hook, sleep)
    return result


def notify(jobs, hook, delivered, sleep=time.sleep):
    """Post jobs in batches, calling delivered(batch) as soon as each one is
    confirmed. Returns the jobs that didn't go out."""
    make = _slack_message if WEBHOOK_KIND == "slack" else _discord_message
    size = 10          # Discord's limit on embeds per message
    missed = []
    for i in range(0, len(jobs), size):
        batch = jobs[i:i + size]
        result = send(make(batch), hook, sleep)
        if result == REFUSED and len(batch) > 1:
            # One bad job shouldn't hold back nine others.
            for j in batch:
                if _send_one(j, make, hook, sleep) == SENT:
                    delivered([j])
                else:
                    missed.append(j)
                sleep(1)
        elif result == SENT or (result == REFUSED
                                and _send_one(batch[0], make, hook, sleep) == SENT):
            delivered(batch)
        else:
            missed += batch
            if result == FAILED:      # it's down or limiting us; stop here
                missed += jobs[i + size:]
                break
        sleep(1)  # stay under Discord's rate limit
    return missed


# ---------------------------------------------------------------------------
# SITE EXPORT
# ---------------------------------------------------------------------------

_BOARD_NAMES = {"gh": "Greenhouse", "lv": "Lever", "as": "Ashby",
                "sr": "SmartRecruiters", "wd": "Workday", "or": "Oracle"}


def _site_source(job):
    """('simplify' | 'jobright' | 'ats', board name or None)."""
    src = str(job.get("source", ""))
    if is_ats(job):
        return "ats", _BOARD_NAMES.get(str(job.get("id", ""))[:2])
    return src if src in ("jobright", "coawp") else "simplify", None


_BOARD_ID = re.compile(r"^(gh|lv|as|sr|wd|or)-")


def _site_rows():
    """The listings in data/jobs.json, for running without Supabase."""
    try:
        return json.loads(SITE_FILE.read_text())["jobs"]
    except (OSError, ValueError, KeyError, TypeError):
        return []


def _site_records():
    """The same, with what bot_records in the database would give."""
    return [{**r, "dates": r.get("source_dates") or {},
             "ids": [k for k in r.get("seen_keys") or [] if not k.startswith(("dk:", "dn:"))]}
            for r in _site_rows()]


def _why_gone(row, failed, ended):
    """What it means that a listing wasn't found this run: "unknown" if its
    source wasn't read or can't tell, "closed" if that's certain, or "missed".
    Its company's board knows best, if it was ever seen on one. Jobright only
    shows its newest hundred, so missing there says nothing. ended holds the
    ids that are marked closed or listed but no longer a match."""
    ids = {row["id"], *(row.get("seen_keys") or [])}
    on_boards = {i for i in ids if _BOARD_ID.match(i)}
    if any(i.startswith(p) for i in on_boards for p in failed if p.endswith("-")):
        return "unknown"
    if (on_boards or ids) & ended:
        return "closed"
    if on_boards:
        return "missed"
    if row.get("title") and row.get("family") != filters.WORDS.plain \
            and filters.family_of(row["title"], company=row.get("company") or "") is None:
        return "closed"             # words.json has changed its mind
    if row.get("source") in failed or any(i.startswith("jr-") for i in ids):
        return "unknown"
    return "missed"


def export_site(hits, all_jobs, cache, failed=frozenset(), read=frozenset(), old=(), merged=None):
    """Write every listing that currently passes the filters, to Supabase when
    it's configured, otherwise to data/jobs.json. hits, old and merged are from
    attach_records. A listing closes once its source has been read
    MISSES_TO_CLOSE times without it."""
    use_sb = supabase_sync.enabled()
    counting = not use_sb or supabase_sync.has_records(SSL_CTX)
    now = int(time.time())
    merged = merged or {}
    before = [] if use_sb else [b for b in _site_rows() if b["id"] not in merged]

    rows, cached_as = [], {}
    for j in sorted([*hits, *old], key=lambda x: x.get("date_posted") or 0, reverse=True):
        jid = j["_id"]
        cached_as[jid] = job_key(j)
        source, board = _site_source(j)
        company, title, url = j.get("company_name", ""), j.get("title", ""), j.get("url", "")
        rows.append({
            "id": jid,
            "dedupe_key": dedupe_key(j),
            "req_id": supabase_sync.extract_req_id(job_key(j), url, title) or None,
            "title": title,
            "company": company,
            "company_key": _company_key(company) or _norm(company).replace(" ", "") or "unknown",
            "locations": filters.split_places(j.get("locations")),
            "terms": [t for t in (j.get("terms") or []) if t.strip().lower() not in ("n/a", "na", "")],
            "url": url,
            "posted": j.get("date_posted") or 0,
            "updated": j.get("date_updated") or 0,
            "first_seen": j["_first_seen"],
            "reposted": j["_reposted"],
            "source": source,
            "board": board,
            "family": family(j) or filters.WORDS.plain,
            "category": j.get("category"),
            "sponsorship": j.get("sponsorship"),
            "degrees": j.get("degrees") or [],
            "company_url": j.get("company_url"),
            "details": details.public(cache.get(job_key(j))),
            "source_dates": j["_dates"],
            "seen_keys": sorted(seen_keys(j) | {jid}),
        })

    expired = {j["_id"] for j in old}
    live = {r["id"] for r in rows}
    gone = supabase_sync.unlisted_jobs(live | set(merged), SSL_CTX) if use_sb else \
        [b for b in before if b["id"] not in live]
    matched = set().union(*map(seen_keys, [*hits, *old]))
    ended = {job_key(j) for j in all_jobs} - matched
    held, missed = [], defaultdict(list)
    for b in gone:
        why = _why_gone(b, failed, ended)
        if why == "closed" or now - (b.get("posted") or b.get("first_seen") or 0) > SITE_DAYS * 86400:
            continue
        if why == "missed":
            b["misses"] = (b.get("misses") or 0) + 1
            if not counting or b["misses"] >= MISSES_TO_CLOSE:
                continue
            missed[b["misses"]].append(b["id"])
        held.append(b)
    if held:
        print(f"  {len(held)} listings kept open because their source wasn't read, can't tell,"
              " or only just dropped them")
    # Every board is one of three this run: it answered, it was asked and didn't,
    # or it wasn't its turn.
    boards = {ats.tag(*c) for c in ats.COMPANIES}
    answered = len(boards & read)
    unanswered = len(boards & {f[len("no answer "):] for f in failed if f.startswith("no answer ")})
    scanned = {
        "feeds": sum(1 for j in all_jobs if not is_ats(j)),
        "ats": sum(1 for j in all_jobs if is_ats(j)),
        "boards": len(boards),
        "answered": answered,
        "unanswered": unanswered,
        "waiting": len(boards) - answered - unanswered,
    }
    names = ats.company_names()
    if use_sb:
        held_ids = {b["id"] for b in held}
        closed = [b["id"] for b in gone if b["id"] not in held_ids]
        supabase_sync.sync_jobs(rows, cached_as, closed, len(held), scanned, names, now, SSL_CTX,
                                expired=expired, merged=merged, missed=missed)
        cutoff = now - CLOSED_DAYS * 86400
        supabase_sync.prune(cutoff, cutoff, SSL_CTX)
        return
    SITE_FILE.parent.mkdir(exist_ok=True)
    SITE_FILE.write_text(json.dumps({
        "generated_at": now, "scanned": scanned, "companies_polled": names,
        "jobs": [r for r in rows if r["id"] not in expired] + held,
    }, indent=0, ensure_ascii=False))
    print(f"  exported {len(rows) - len(expired) + len(held)} listings to {SITE_FILE.relative_to(Path(__file__).parent)}")


# ---------------------------------------------------------------------------
# BOARD DISCOVERY
# ---------------------------------------------------------------------------

# A board that didn't respond when checked is tried again after this long.
RETRY_FAILED_DAYS = 7

# Queued companies checked per run, so a long board_queue.json opens its pull
# requests over a few runs instead of all at once.
QUEUE_PER_RUN = 10

# New boards the feeds link to, checked per run, most listings first.
LINKED_PER_RUN = 10


def _company_words(name):
    return _norm(name, lambda s: _CO_SUFFIXES.sub(" ", s)).split()


def _company_key(name):
    """'Expedia Group, Inc.' -> 'expedia': dedupe_key's company half."""
    return "".join(_company_words(name))


def _file_stem(name):
    """'Bank of Montreal' -> 'bank-of-montreal', the company's file in boards/."""
    return _norm(name).replace(" ", "-")


def _tag_board(tag):
    """'workday/geico.wd1/External' -> ('workday', 'geico.wd1/external')."""
    kind, _, slug = tag.partition("/")
    return kind, slug.lower()


def suggest_boards(mode="write"):
    """Find the job boards of feed companies that aren't polled directly yet.

    Every visible feed listing that passes the title and location filters
    counts, open or closed: a company that posted a matching internship this
    season is worth watching for its next one. Simplify links straight to the
    company's posting, so the link names the board. Each new board is fetched
    once first. One that fails is noted under "failed" in board_notes.json and
    tried again after RETRY_FAILED_DAYS. A company whose links all point
    somewhere ats.py can't poll (iCIMS, Taleo, its own careers site, or
    Jobright, which never links out) is noted under "unsupported" and left to
    the feeds, which keep fetching its listings either way.

    Boards in board_queue.json count as if a feed had linked to them, for up
    to QUEUE_PER_RUN companies a run. A queued board leaves the queue once it's polled or
    proposed; one that fails stays and is retried like any other.

    mode "write" adds the new boards to boards/ directly, "dry-run" only
    prints them, and "prs" opens a pull request per company (the Friday
    workflow). A board already proposed in a pull request isn't proposed
    again, whether that pull request was merged or closed."""
    notes = ats.load_notes()
    today = date.today()
    polled = {(kind, slug.lower()) for kind, slug in ats.COMPANIES}
    proposed = {_tag_board(tag) for tag in notes["proposed"]}
    polled_names = {_company_key(n) for n in ats.company_names()}

    boards, elsewhere, names = defaultdict(set), defaultdict(set), {}
    links = defaultdict(list)          # board -> a few feed listings naming it
    for j in fetch_feeds():
        if not (j.get("is_visible", True) and relevant(j)):
            continue
        key = _company_key(j.get("company_name"))
        if not key:
            continue
        names.setdefault(key, j["company_name"].strip())
        kind, where = ats.board_for_link(j.get("url"))
        if not kind:
            elsewhere[key].add(where)
            continue
        boards[key].add((kind, where))
        if len(refs := links[(kind, where.lower())]) < 5:
            refs.append(j)

    # Boards queued by hand, with the reason each was picked.
    queue = ats.load_queue()
    feed_boards = {(kind, slug.lower()) for bs in boards.values() for kind, slug in bs}
    why = {}
    for tag, q in queue.items():
        kind, _, slug = tag.partition("/")
        key = _company_key(q.get("company") or "")
        if not key or not slug or kind not in ats._FETCHERS:
            continue
        names.setdefault(key, q["company"].strip())
        boards[key].add((kind, slug))
        why[(kind, slug.lower())] = q.get("why") or "added to board_queue.json"

    def due(kind, slug):
        failed = notes["failed"].get(f"{kind}/{slug}")
        return not failed or (today - date.fromisoformat(failed["checked"])).days \
            >= RETRY_FAILED_DAYS

    # Links spell some slugs in more than one case ("BoschGroup", "boschgroup"),
    # and one board can be linked from two companies' listings: check it once.
    todo, queued, from_queue, linked = [], set(), set(), 0
    weight = lambda key: -max(len(links.get((k, s.lower()), ())) for k, s in boards[key])
    for key in sorted(boards, key=lambda k: (weight(k), k)):
        for kind, slug in sorted(boards[key]):
            board = (kind, slug.lower())
            if board in polled or board in proposed or board in queued \
                    or not due(kind, slug):
                continue
            if board not in feed_boards:
                if key not in from_queue and len(from_queue) >= QUEUE_PER_RUN:
                    continue
                from_queue.add(key)
            else:
                if linked >= LINKED_PER_RUN:
                    continue
                linked += 1
            queued.add(board)
            todo.append((key, kind, slug))
    print(f"  {len(boards)} feed or queued companies have a board; "
          f"{len(todo)} new board(s) to check, {len(from_queue)} queued"
          f" companies among them")
    results = ats.probe_boards(SSL_CTX, [(kind, slug) for _, kind, slug in todo])

    new = defaultdict(list)            # company key -> [(kind, slug, listings)]
    failed = busy = 0
    for (key, kind, slug), (jobs, err) in zip(todo, results):
        tag = f"{kind}/{slug}"
        if err and ("Refused" in err or "429" in err):
            busy += 1               # not the board's fault; ask again next time
            continue
        if err:
            failed += 1
            notes["failed"][tag] = {"company": names[key], "error": err[:200],
                                    "checked": today.isoformat()}
            print(f"    failed  {names[key]}: {tag} ({err[:120]})")
            continue
        notes["failed"].pop(tag, None)
        new[key].append((kind, slug, jobs))
        print(f"    found   {names[key]}: {tag} ({len(jobs)} open roles, "
              f"{sum(map(matches, jobs))} pass the filters)")

    # Unsupported: no board link at all, and not already polled under its name.
    # A company that gets a board later comes off the list.
    has_board = set(boards) | polled_names
    unsupported = {name: v for name, v in notes["unsupported"].items()
                   if _company_key(name) not in has_board}
    listed = {_company_key(name): name for name in unsupported}
    noted = 0
    for key in sorted(elsewhere.keys() - has_board):
        name = listed.get(key, names[key])
        entry = unsupported.get(name)
        if entry is None:
            noted += 1
            entry = unsupported[name] = {"via": [], "noted": today.isoformat()}
        entry["via"] = sorted(set(entry.get("via") or []) | elsewhere[key])
    notes["unsupported"] = dict(sorted(unsupported.items(), key=lambda kv: kv[0].lower()))
    notes["failed"] = {tag: v for tag, v in sorted(notes["failed"].items())
                       if _tag_board(tag) not in polled | proposed}

    print(f"  {sum(map(len, new.values()))} new board(s) at {len(new)} companies,"
          f" {failed} failed, {busy} not checked because the provider was busy; {len(unsupported)} companies can't be polled"
          f" directly ({noted} new), left to the feeds")
    if mode == "dry-run":
        print("  dry run: boards/ and board_notes.json not written")
        return

    # Each company's file in boards/ after its new boards are added. A company
    # that already has one (a second board turned up) keeps its file name.
    found = ats.load_found()
    stems = {_company_key(d.get("company")): stem for stem, d in found.items()}
    files = {}
    for key, found_boards in new.items():
        stem = stems.get(key) or _file_stem(names[key])
        data = found.get(stem) or {"company": names[key], "boards": []}
        data["boards"] = sorted(
            data["boards"] + [{"kind": kind, "slug": slug, "added": today.isoformat()}
                              for kind, slug, _ in found_boards],
            key=lambda b: (b["kind"], b["slug"].lower()))
        files[key] = (stem, data)

    missed = 0
    if mode == "prs":
        missed = _open_board_prs(new, files, names, links, notes, today, why)
    else:
        for stem, data in files.values():
            ats.save_found(stem, data)
            polled |= {(b["kind"], b["slug"].lower()) for b in data["boards"]}
    ats.save_notes(notes)

    # Drop queued boards that are now polled or offered in a pull request.
    done = polled | {_tag_board(tag) for tag in notes["proposed"]}
    left = {tag: q for tag, q in queue.items() if _tag_board(tag) not in done}
    if left != queue:
        ats.save_queue(left)
        print(f"  board_queue.json: {len(queue) - len(left)} done,"
              f" {len(left)} still queued")
    return missed


def _run(*cmd, stdin=None):
    """Run git or gh and return its output. Raises RuntimeError on failure."""
    r = subprocess.run(cmd, input=stdin, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f"{' '.join(cmd[:3])}: {(r.stderr or r.stdout).strip()[:300]}")
    return r.stdout.strip()


def _md(text):
    """Feed text that's safe inside a markdown link label."""
    return str(text or "").replace("[", "(").replace("]", ")").strip()


def _pr_body(company, found_boards, links, why=None):
    why = why or {}
    reasons = [why[(kind, slug.lower())] for kind, slug, _ in found_boards
               if (kind, slug.lower()) in why]
    fed = any(links[(kind, slug.lower())] for kind, slug, _ in found_boards)
    if reasons and not fed:
        intro = (f"{company} was queued for review in board_queue.json: "
                 f"{reasons[0]}")
    else:
        intro = (f"A feed links {company}'s engineering internships to "
                 f"{'a board' if len(found_boards) == 1 else 'boards'} the"
                 f" watcher doesn't poll yet.")
    lines = [intro, "",
             "| Board | Open roles | Pass your filters now |", "|---|---|---|"]
    hits = []
    for kind, slug, jobs in found_boards:
        ok = [j for j in jobs if matches(j)]
        hits += ok
        lines.append(f"| [{kind} `{slug}`]({ats.board_url(kind, slug)}) "
                     f"| {len(jobs)} | {len(ok)} |")
    if hits:
        lines += ["", "Roles on it that pass your filters:"]
        for j in hits[:10]:
            where = ", ".join(l for l in j.get("locations") or [] if l)
            lines.append(f"- [{_md(j.get('title'))}]({j.get('url')})"
                         + (f" ({where})" if where else ""))
        if len(hits) > 10:
            lines.append(f"- and {len(hits) - 10} more")
    if fed:
        lines += ["", "Feed listings that link here:"]
        for kind, slug, _ in found_boards:
            for j in links[(kind, slug.lower())]:
                lines.append(f"- [{_md(j.get('title'))}]({j.get('url')})")
    lines += ["", "Merge to start polling on the next run. Closing declines it:"
              " board_notes.json records this pull request, so the board isn't"
              " proposed again."]
    return "\n".join(lines)


def _open_board_prs(new, files, names, links, notes, today, why=None):
    """One branch and pull request per company, each adding or updating that
    company's file in boards/. Expects a clean checkout of the base branch,
    git push access, and an authenticated gh; leaves the base checked out. A
    company whose pull request couldn't be opened isn't recorded, so the next
    run tries again. Returns how many companies didn't get one."""
    base = _run("git", "rev-parse", "--abbrev-ref", "HEAD")
    opened = 0
    for key in sorted(new):
        stem, data = files[key]
        company = names[key]
        noun = "job board" if len(new[key]) == 1 else "job boards"
        branch = f"boards/{stem}-{today:%Y%m%d}"
        pushed, url = False, None
        try:
            _run("git", "switch", "-c", branch)
            _run("git", "add", str(ats.save_found(stem, data)))
            _run("git", "commit", "-m", f"poll {company}'s {noun}")
            _run("git", "push", "-f", "origin", branch)
            pushed = True
            url = _run("gh", "pr", "create", "--base", base, "--head", branch,
                       "--title", f"Poll {company}'s {noun}", "--body-file", "-",
                       stdin=_pr_body(company, new[key], links, why))
        except RuntimeError as e:
            print(f"  WARN: no pull request for {company}: {e}", file=sys.stderr)
        finally:
            subprocess.run(["git", "switch", "-f", base], capture_output=True)
            subprocess.run(["git", "branch", "-D", branch], capture_output=True)
            if pushed and not url:
                subprocess.run(["git", "push", "origin", "--delete", branch],
                               capture_output=True)
        if url:
            opened += 1
            for kind, slug, _ in new[key]:
                notes["proposed"][f"{kind}/{slug}"] = {
                    "company": company, "pr": url, "proposed": today.isoformat()}
            print(f"    opened  {company}: {url}")
    notes["proposed"] = dict(sorted(notes["proposed"].items()))
    print(f"  {opened} pull request(s) opened")
    return len(new) - opened


# ---------------------------------------------------------------------------
# MAIN
# ---------------------------------------------------------------------------

def dispatch(jobs, delivered, sleep=None):
    """Post jobs to Discord, company-board ones to their own channel when one
    is set. Returns (the jobs that didn't go out, what's wrong with the setup)."""
    sleep = sleep or time.sleep
    routes = [(WEBHOOK_URL_ATS or WEBHOOK_URL, [j for j in jobs if is_ats(j)]),
              (WEBHOOK_URL, [j for j in jobs if not is_ats(j)])]
    if routes[0][0] == routes[1][0]:
        routes = [(WEBHOOK_URL, jobs)]
    missed, problems = [], []
    for hook, batch in routes:
        if not batch:
            continue
        done = set()

        def note(sent):
            done.update(map(job_key, sent))
            delivered(sent)

        if not hook:
            problems.append("WEBHOOK_URL is not set")
        else:
            try:
                notify(batch, hook, note, sleep)
            except HookGone as e:
                problems.append(str(e))
        missed += [j for j in batch if job_key(j) not in done]
    return missed, problems


class Seen:
    """The jobs already alerted on: seen.json, or Supabase when configured.
    Each key carries the day it was last needed, so old ones can expire.

    Also which boards have been read: `boards` is {tag: when last tried}, for
    taking turns, and `ready` the boards and feeds whose open jobs have been
    remembered once, so that a first look at a board doesn't alert on it all."""

    def __init__(self):
        self.remote = supabase_sync.enabled()
        cutoff = int(time.time()) - SEEN_DAYS * 86400
        if self.remote:
            self.keys, self.unseen = {}, set()      # look_up() asks about this run's jobs
            self.heartbeat = supabase_sync.load_watcher_state(SSL_CTX, cutoff)
            boards = supabase_sync.get_meta("boards", SSL_CTX) or {}
        else:
            data = json.loads(STATE_FILE.read_text()) if STATE_FILE.exists() else {}
            self.keys = {k: t for k, t in (data.get("seen") or {}).items() if t >= cutoff}
            self.heartbeat = data.get("heartbeat") or {}
            boards = data.get("boards") or {}
        self.boards, self.ready = boards.get("tried") or {}, set(boards.get("ready") or [])

    def first_look(self, job):
        """Whether every board or feed the job is on is being read for the
        first time."""
        return not self.ready & (job.get("_boards") or {job.get("_board")})

    def look_up(self, jobs):
        """Ask Supabase which of these are new, instead of downloading every key."""
        if not self.remote:
            return
        now = int(time.time())
        keys = {k for j in jobs for k in seen_keys(j)}
        self.unseen, due = supabase_sync.look_up_seen(
            {job_key(j): sorted(lookup_keys(j)) for j in jobs}, keys, now - TOUCH_DAYS * 86400, SSL_CTX)
        self.keys = {k: now for k in keys - due}

    def has(self, job):
        if self.remote:
            return job_key(job) not in self.unseen
        return any(k in self.keys for k in lookup_keys(job))

    def add(self, jobs):
        """Remember jobs, and save at once: whatever goes wrong later in the
        run, these have been posted."""
        now = int(time.time())
        new = {k: now for j in jobs for k in seen_keys(j)
               if now - self.keys.get(k, 0) > TOUCH_DAYS * 86400}
        self.keys.update(new)
        if self.remote:
            supabase_sync.save_seen(new, SSL_CTX)
        else:
            self._write()

    def _board_state(self):
        return {"tried": self.boards, "ready": sorted(self.ready)}

    def save_boards(self):
        if self.remote:
            supabase_sync.set_meta("boards", self._board_state(), SSL_CTX)
        else:
            self._write()

    def save_heartbeat(self):
        if self.remote:
            supabase_sync.set_meta("heartbeat", self.heartbeat, SSL_CTX)
        else:
            self._write()

    def _write(self):
        tmp = STATE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps({"seen": self.keys, "heartbeat": self.heartbeat,
                                   "boards": self._board_state()}, sort_keys=True))
        tmp.replace(STATE_FILE)


def _discord_heartbeat(msg, hook, ids, key, repost=False):
    """Post the heartbeat once, then edit that same message every later run.

    With repost=True (channel just got new job posts), delete and re-post
    instead, so the heartbeat stays the newest message in the channel.
    """
    if not hook:
        return
    body = json.dumps({"content": msg}).encode()
    headers = {"Content-Type": "application/json", **UA}

    mid = ids.get(key)
    if mid and repost:  # drop the old message; fresh one lands below the jobs
        req = urllib.request.Request(f"{hook}/messages/{mid}",
                                     method="DELETE", headers=dict(UA))
        try:
            with urllib.request.urlopen(req, timeout=30, context=SSL_CTX):
                pass
        except Exception:
            pass  # already gone — fine either way
        mid = None

    if mid:  # try editing the existing message
        req = urllib.request.Request(f"{hook}/messages/{mid}", data=body,
                                     method="PATCH", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30, context=SSL_CTX):
                return
        except Exception:
            pass  # message deleted or id stale — post a fresh one

    sep = "&" if "?" in hook else "?"
    req = urllib.request.Request(f"{hook}{sep}wait=true", data=body,
                                 headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30, context=SSL_CTX) as r:
            ids[key] = json.loads(r.read().decode()).get("id")
    except Exception as e:
        print(f"ERROR heartbeat: {e}", file=sys.stderr)


def company_summary(budget=1200):
    """Company names for the heartbeat, trimmed to fit. Discord caps a message
    at 2,000 characters and the full list is now longer than that, so name as
    many as fit and count the rest. The site lists all of them."""
    names = ats.company_names()
    shown, used = [], 0
    for n in names:
        if used + len(n) + 2 > budget:
            break
        shown.append(n)
        used += len(n) + 2
    rest = len(names) - len(shown)
    return ", ".join(shown) + (f", and {rest} more" if rest else "")


def post_status(fresh, all_jobs, ids):
    """Self-editing heartbeat per channel: what was checked, and when. fresh
    is what was posted this run, ids the messages' ids, updated in place."""
    ats_new = sum(1 for j in fresh if is_ats(j))
    feed_new = len(fresh) - ats_new
    feed_total = sum(1 for j in all_jobs if not is_ats(j))
    stamp = f"<t:{int(time.time())}:R>"

    ats_msg = (f"Watching {len(ats.COMPANIES)} company boards for engineering "
               f"internships, last run {stamp}: {company_summary()}")
    if ats_new:
        ats_msg = f"**{ats_new} new this run.** " + ats_msg
    feed_msg = (f"Checked {feed_total:,} feed listings"
                f" for engineering internships, last run {stamp}")
    if feed_new:
        feed_msg = f"**{feed_new} new this run.** " + feed_msg

    if WEBHOOK_KIND == "slack":  # Slack webhooks can't edit; post plainly
        for msg, hook in ((ats_msg, WEBHOOK_URL_ATS or WEBHOOK_URL), (feed_msg, WEBHOOK_URL)):
            if hook:
                send({"text": msg}, hook)
        return
    _discord_heartbeat(ats_msg, WEBHOOK_URL_ATS or WEBHOOK_URL, ids, "ats",
                       repost=ats_new > 0)
    _discord_heartbeat(feed_msg, WEBHOOK_URL, ids, "main",
                       repost=feed_new > 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", action="store_true",
                    help="mark everything currently open as seen, send nothing")
    ap.add_argument("--dry-run", action="store_true",
                    help="print matches instead of posting")
    ap.add_argument("--check-ats", action="store_true",
                    help="verify every configured ATS slug responds, then exit")
    ap.add_argument("--test", type=int, metavar="N", nargs="?", const=3,
                    help="post the N newest matches to check formatting; "
                         "does not modify seen.json")
    ap.add_argument("--export", action="store_true",
                    help="write current listings to Supabase (or data/jobs.json) "
                         "and exit; posts nothing, leaves seen state alone")
    ap.add_argument("--details", action="store_true",
                    help="like --export, but first read every matching posting "
                         "that hasn't been read, with no limit")
    ap.add_argument("--workday", type=int, metavar="N",
                    help=f"Workday boards to read this run (default {ats.WORKDAY_PER_RUN}); "
                         "0 leaves Workday alone")
    ap.add_argument("--suggest-boards", action="store_true",
                    help="add boards/ files for feed companies that aren't "
                         "polled directly yet, then exit (with --dry-run, "
                         "print them without writing)")
    ap.add_argument("--open-prs", action="store_true",
                    help="with --suggest-boards: open a pull request per "
                         "company instead of writing boards/ (needs gh)")
    args = ap.parse_args()

    if args.check_ats:
        sys.exit(0 if ats.check_ats(SSL_CTX) else 1)
    if args.suggest_boards:
        print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}] looking for new boards...")
        mode = "dry-run" if args.dry_run else "prs" if args.open_prs else "write"
        sys.exit(1 if suggest_boards(mode) else 0)   # a PR that didn't open

    print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}] polling...")
    posting = not (args.dry_run or args.test or args.export or args.details or args.seed)
    if supabase_sync.enabled():
        # Before minutes of polling, and before posting anything that couldn't
        # then be remembered.
        supabase_sync.verify_connection(SSL_CTX, write=posting)
    seen, failed, read = Seen(), set(), set()
    all_jobs = fetch_all(failed, seen.boards, read, args.workday)
    hits, cache = find_matches(all_jobs, PLACES_PER_RUN if args.workday is None else args.workday)
    hits, old, merged = attach_records(hits)
    if not (args.dry_run or args.test):
        seen.save_boards()

    if args.export or args.details:
        if args.details:
            cache = details.update([(job_key(j), j.get("url")) for j in hits],
                                   SSL_CTX, limit=None, cache=cache)
        export_site(hits, all_jobs, cache, failed, read, old, merged)
        return 0

    seen.look_up(hits + old)
    new = [j for j in hits if not seen.has(j)]
    fresh = [j for j in new if younger(j, ALERT_DAYS) and not seen.first_look(j)]
    fresh.sort(key=lambda j: j.get("date_posted") or 0, reverse=True)
    print(f"  {len(new)} are new since last run, {len(fresh)} of them to post"
          + ("" if len(new) == len(fresh) else " (the rest are old, or on a board read for the first time)"))

    if args.test:
        sample = sorted(hits, key=lambda j: j.get("date_posted") or 0, reverse=True)[:args.test]
        print(f"  TEST: posting {len(sample)} newest match(es), state untouched")
        missed, problems = dispatch(sample, lambda sent: None)
        for p in problems:
            print(f"  ERROR: {p}", file=sys.stderr)
        return 1 if missed else 0

    if args.dry_run:
        for j in fresh:
            company, title, loc, terms, url, posted = fmt_line(j)
            print(f"    [{human_age(posted):>12}] {company} | {title} | {loc}")
        return 0

    if args.seed:
        seen.ready |= read
        seen.add(hits + old)
        seen.save_boards()
        print(f"  seeded {len(hits)} listings. Future runs alert on new ones only.")
        return 0

    missed, problems = dispatch(fresh, seen.add) if fresh else ([], [])
    gone = {job_key(j) for j in missed}
    posted = [j for j in fresh if job_key(j) not in gone]
    print(f"  posted {len(posted)}" + (f", {len(missed)} waiting for the next run" if missed else ""))
    # Remember everything else on the list too, so a role that briefly drops
    # off a feed doesn't alert again when it comes back.
    seen.add([j for j in hits + old if job_key(j) not in gone])
    seen.ready |= read
    seen.save_boards()

    try:
        cache = details.update([(job_key(j), j.get("url")) for j in hits], SSL_CTX, cache=cache)
    except Exception as e:
        print(f"  WARN: reading postings failed: {e}", file=sys.stderr)
    export_site(hits, all_jobs, cache, failed, read, old, merged)
    post_status(posted, all_jobs, seen.heartbeat)
    seen.save_heartbeat()

    for p in problems:
        print(f"  ERROR: {p}", file=sys.stderr)
    return 1 if missed else 0     # shows up as a failed run, so it's noticed


if __name__ == "__main__":
    sys.exit(main())
