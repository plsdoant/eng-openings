"""
Direct ATS polling: Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Oracle.

Polls each company's public job-board API and normalizes results into the
same dict shape the Simplify feed uses, so job_bot.py can filter, dedupe,
and notify without knowing where a listing came from.

Slug = the company identifier in their careers URL:
  boards.greenhouse.io/<slug>   or  job-boards.greenhouse.io/<slug>
  jobs.lever.co/<slug>
  jobs.ashbyhq.com/<slug>
  workday: "<tenant>.<wdN>/<SiteName>" from <tenant>.<wdN>.myworkdayjobs.com/<SiteName>
  careers.smartrecruiters.com/<slug>
  oracle: "<host>/<site>" from https://<host>/hcmUI/CandidateExperience/en/sites/<site>

Workday boards are huge (thousands of postings), so we ask Workday for the
job types it calls intern or co-op, plus a search on those words, and let
words.json do the real work.

To find a Workday slug you don't know: POST to
<tenant>.<wdN>.myworkdayjobs.com/wday/cxs/<tenant>/anything/jobs — 404 means
the tenant lives on that wdN, 422 means it doesn't — then read the real site
names out of https://<tenant>.<wdN>.myworkdayjobs.com/robots.txt.

Verify a list with:  python3 job_bot.py --check-ats

The boards are in boards/, one file per company. job_bot.py --suggest-boards
adds the ones the feeds link to.
"""

import concurrent.futures as cf
import json
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlparse

# Every board polled, as ("kind", "slug"), read from boards/ below.
COMPANIES = []


def _name_key(slug):
    """'hcmportal.wd5/Search' -> 'hcmportal'."""
    return slug.split("/", 1)[0].split(".")[0].lower()


def display_name(slug):
    """'hcmportal.wd5/Search' -> 'UPS'. Used for embeds and cross-source dedupe."""
    return _BOARD_NAMES.get(slug.lower()) or _name_key(slug).title()


def company_names(companies=None):
    """Human-readable names for every configured board, alphabetical."""
    names = {display_name(slug) for _kind, slug in (companies or COMPANIES)}
    return sorted(names, key=lambda n: n.lower())


# ---------------------------------------------------------------------------
# BOARDS
# One file per company in boards/, so a pull request adding one company never
# conflicts with another. Each file carries the company name the feeds use, so
# its listings dedupe against the feeds' copies. Deleting a file stops polling
# that company.
#
# board_notes.json holds what isn't polled: boards proposed in a pull request
# ("proposed", kept after merging or closing so a declined board isn't
# offered again), boards that didn't respond ("failed"), and companies whose
# links point somewhere this module can't poll ("unsupported").
#
# board_queue.json holds boards picked by hand, or by an assistant, for review:
# --suggest-boards treats each like a board a feed linked to, so with
# --open-prs every queued company gets its own pull request.
# ---------------------------------------------------------------------------
FOUND_DIR = Path(__file__).parent / "boards"
NOTES_FILE = Path(__file__).parent / "board_notes.json"
QUEUE_FILE = Path(__file__).parent / "board_queue.json"

# Companies by whole slug, not by tenant: one Workday tenant can host several companies' sites (relx is Elsevier and LexisNexis).
_BOARD_NAMES = {}


def _read_json(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def load_found():
    """{file stem: {"company": ..., "boards": [{"kind", "slug", "added"}]}}."""
    found = {}
    for path in sorted(FOUND_DIR.glob("*.json")):
        data = _read_json(path)
        if isinstance(data, dict) and isinstance(data.get("boards"), list):
            found[path.stem] = data
    return found


def save_found(stem, data):
    FOUND_DIR.mkdir(exist_ok=True)
    path = FOUND_DIR / f"{stem}.json"
    path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    return path


def load_notes():
    """board_notes.json, with empty sections if it's missing or unreadable."""
    data = _read_json(NOTES_FILE)
    data = data if isinstance(data, dict) else {}
    for section in ("proposed", "failed", "unsupported"):
        if not isinstance(data.get(section), dict):
            data[section] = {}
    return data


def save_notes(data):
    NOTES_FILE.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")


def load_queue():
    """board_queue.json: {"kind/slug": {"company", "why", "queued"}}, or {}."""
    data = _read_json(QUEUE_FILE)
    return {tag: v for tag, v in data.items() if isinstance(v, dict)} \
        if isinstance(data, dict) else {}


def save_queue(data):
    QUEUE_FILE.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")


def board_url(kind, slug):
    """Where a person would open the board."""
    if kind == "workday":
        host, site = slug.split("/", 1)
        return f"https://{host}.myworkdayjobs.com/{site}"
    if kind == "oracle":
        host, site = slug.split("/", 1)
        return f"https://{host}/hcmUI/CandidateExperience/en/sites/{site}"
    return {"greenhouse": "https://job-boards.greenhouse.io/{}",
            "lever": "https://jobs.lever.co/{}",
            "ashby": "https://jobs.ashbyhq.com/{}",
            "smartrecruiters": "https://jobs.smartrecruiters.com/{}"}[kind].format(slug)


def _add_found(found):
    have = {(kind, slug.lower()) for kind, slug in COMPANIES}
    for data in found.values():
        for b in data["boards"]:
            if not isinstance(b, dict) or b.get("kind") not in _FETCHERS \
                    or not b.get("slug"):
                continue
            if (b["kind"], b["slug"].lower()) in have:
                continue
            have.add((b["kind"], b["slug"].lower()))
            COMPANIES.append((b["kind"], b["slug"]))
            if data.get("company"):
                _BOARD_NAMES[b["slug"].lower()] = data["company"]


# Hosts a feed link can point at that this module can't poll, with the name
# board_notes.json gives them. EU Greenhouse and Lever boards answer on separate
# APIs, so they're listed before the plain hosts below would match them.
_OTHER_BOARDS = [
    ("eu.greenhouse.io", "Greenhouse EU"), ("eu.lever.co", "Lever EU"),
    ("icims.com", "iCIMS"), ("taleo.net", "Taleo"),
    ("successfactors.com", "SuccessFactors"),
    ("successfactors.eu", "SuccessFactors"), ("jobs.sap.com", "SuccessFactors"),
    ("eightfold.ai", "Eightfold"), ("jobvite.com", "Jobvite"),
    ("workable.com", "Workable"), ("rippling.com", "Rippling"),
    ("paylocity.com", "Paylocity"), ("avature.net", "Avature"),
    ("bamboohr.com", "BambooHR"), ("ultipro.com", "UKG"), ("ukg.net", "UKG"),
    ("adp.com", "ADP"), ("dayforcehcm.com", "Dayforce"), ("breezy.hr", "Breezy"),
    ("applytojob.com", "JazzHR"), ("recruitee.com", "Recruitee"),
    ("teamtailor.com", "Teamtailor"), ("pinpointhq.com", "Pinpoint"),
    ("phenompeople.com", "Phenom"), ("brassring.com", "BrassRing"),
    ("csod.com", "Cornerstone"), ("linkedin.com", "LinkedIn"),
    ("simplify.jobs", "Simplify"), ("jobright.ai", "Jobright"),
]

# {tenant}.wdN.myworkdayjobs.com/[locale/]{site}/... or
# wdN.myworkdaysite.com/[locale/]recruiting/{tenant}/{site}/...
_WORKDAY_LINK = re.compile(
    r"//(?:([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com|(wd\d+)\.myworkdaysite\.com)"
    r"/(?:[a-z]{2}-[a-z]{2}/)?(?:recruiting/([^/?#]+)/)?([^/?#]+)", re.I)


def board_for_link(url):
    """Which board a posting link comes from. ('workday', 'hyvee.wd1/HyVeeCareers')
    for one fetch_ats can poll; (None, 'iCIMS') or (None, 'amazon.jobs') for
    one it can't."""
    p = urlparse(url or "")
    host = p.netloc.lower().removeprefix("www.")
    if not host:
        return None, "no link"
    for domain, label in _OTHER_BOARDS:
        if host == domain or host.endswith("." + domain):
            return None, label
    parts = [x for x in p.path.split("/") if x]
    if host.endswith(".oraclecloud.com"):
        if m := re.search(r"/sites/([^/]+)", p.path):
            return "oracle", f"{host}/{m[1]}"
        return None, "Oracle Cloud"
    if m := _WORKDAY_LINK.search(url):
        tenant, site = (m[1] or m[4] or "").lower(), m[5]
        if tenant and site.lower() not in ("job", "details", "apply", "login"):
            return "workday", f"{tenant}.{(m[2] or m[3]).lower()}/{site}"
        return None, "Workday"
    if host.endswith("greenhouse.io"):
        if token := parse_qs(p.query).get("for"):
            return "greenhouse", token[0].lower()
        if parts and parts[0] != "embed":
            return "greenhouse", parts[0].lower()
        return None, "Greenhouse"
    if host == "jobs.lever.co" and parts:
        return "lever", parts[0].lower()
    if host == "jobs.ashbyhq.com" and parts:
        return "ashby", parts[0]
    if host.endswith("smartrecruiters.com") and parts:
        return "smartrecruiters", parts[0]
    if "gh_jid=" in p.query:
        return None, "Greenhouse on its own site"
    return None, host


# Server-side search terms for Workday boards (they're too big to pull whole).
# Each term is a separate query; results are deduped by id.
WORKDAY_SEARCHES = ["intern", "co-op"]
_WD_PAGE = 20      # Workday's max page size
_WD_CAP = 200      # max results per search per board
_WD_FACET_CAP = 400  # ...and per intern or co-op job type, which are all wanted

_TIMEOUT = 25
_UA = "Mozilla/5.0 (compatible; eng-openings)"

# Boards that share a host also share its rate limit, so requests to one
# provider are spaced out by this many seconds. Each Workday server (wd1, wd5,
# ...) has its own limit, shared by every company on it, so each counts as a
# provider of its own: one that refuses doesn't hold up the others.
_GAP = {"workday": 1.0, "oracle": 0.5, "smartrecruiters": 0.1}
_SLOWEST_GAP = 2.0
_TRIES = 3
_WORKERS = 8                # boards read at once, per provider
_WD_WORKERS = 4             # ...and per Workday server

# "Too many requests" is a no, and the bot takes it as one. Everyone asking
# that provider waits, longer each time, then goes on more slowly, and once the
# waits below are used up it is left alone until the next run. A 429 from
# Workday is a Cloudflare check that pushing on only keeps up, so its servers
# get longer waits and a limit on the total, and return to full pace only after
# a run of answers. Boards skipped that way count as failed, so their jobs stay
# open.
_HOLDS = [5, 20, 60]
_WD_HOLDS = [15, 30, 60]
_WD_MAX_HELD = 120          # most seconds one Workday server is waited for per run
_WD_RECOVER = 50            # answers in a row before it's back at full pace

# Workday boards are read a batch per run, the longest unread first: with a run
# every 15 minutes, about 50 an hour. Oracle's are read at most once an hour.
WORKDAY_PER_RUN = 13
_EVERY = {"oracle": 55 * 60}

# A provider that told us to stop is left alone this long, not just until the
# next run.
_PAUSE = 60 * 60


class Refused(Exception):
    """The provider has asked us to stop for now."""


class _Pace:
    """When the next request to one provider may go."""

    def __init__(self, provider):
        self.provider, self.workday = provider, bool(_WD_SERVER.fullmatch(provider))
        self.full_gap = self.gap = _GAP.get("workday" if self.workday else provider, 0)
        self.holds = _WD_HOLDS if self.workday else _HOLDS
        self.lock = threading.Lock()
        self.next_at = self.held_until = 0.0
        self.refusals = self.answers = self.held = 0
        self.requests = self.refused_count = 0      # for the log
        self.closed = False

    def wait(self):
        """Block until the provider may be asked; returns the time of asking."""
        while True:
            with self.lock:
                if self.closed:
                    raise Refused(f"{self.provider} is refusing requests; skipped until the next run")
                now = time.monotonic()
                at = max(self.next_at, self.held_until)
                if at <= now:
                    self.next_at = now + self.gap
                    self.requests += 1
                    return now
            time.sleep(at - now)        # then look again: a hold may have begun

    def refused(self, sent_at, retry_after=0):
        with self.lock:
            self.refused_count += 1
            if self.closed or sent_at < self.held_until:
                return              # sent before the hold: the same refusal
            self.answers = 0
            if self.refusals == len(self.holds):
                self.closed = True
                return
            hold = max(self.holds[self.refusals], min(retry_after, 120))
            if self.workday and self.held + hold > _WD_MAX_HELD:
                self.closed = True
                return
            self.refusals += 1
            self.held += hold
            self.held_until = time.monotonic() + hold
            self.gap = min(max(self.gap, 0.1) * 1.5, _SLOWEST_GAP)

    def answered(self, sent_at):
        with self.lock:
            if self.closed or not self.refusals or sent_at < self.held_until:
                return
            self.answers += 1
            if not self.workday:
                self.refusals = 0
            elif self.answers >= _WD_RECOVER:
                self.refusals, self.gap = 0, self.full_gap


_WD_SERVER = re.compile(r"wd\d+")
_paces, _paces_lock = {}, threading.Lock()


def _server(kind, slug):
    """What a board shares its rate limit with: 'wd1', or 'greenhouse'."""
    return slug.split("/", 1)[0].rpartition(".")[2].lower() if kind == "workday" else kind


def _pace_for(url):
    host = (urlparse(url).hostname or "").lower()
    workday = re.search(r"(?:^|\.)(wd\d+)\.myworkday(?:jobs|site)\.com$", host)
    provider = workday[1] if workday else \
        "oracle" if host.endswith("oraclecloud.com") else \
        "smartrecruiters" if "smartrecruiters" in host else host
    with _paces_lock:
        if provider not in _paces:
            _paces[provider] = _Pace(provider)
        return _paces[provider]


def request_json(url, ssl_ctx, body=None):
    """GET, or POST when there's a body, retrying what's worth retrying."""
    headers = {"User-Agent": _UA, "Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    pace, tries, refused_here = _pace_for(url), 0, 0
    while True:
        sent_at = pace.wait()
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=_TIMEOUT, context=ssl_ctx) as r:
                out = json.loads(r.read().decode())
            pace.answered(sent_at)
            return out
        except urllib.error.HTTPError as e:
            if e.code == 429:
                try:
                    pace.refused(sent_at, float(e.headers.get("Retry-After") or 0))
                except ValueError:
                    pace.refused(sent_at)
                refused_here += 1
                if refused_here > len(pace.holds):
                    raise       # others may get through, but not this board
                continue
            tries += 1
            if e.code not in (500, 502, 503, 504) or tries >= _TRIES:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            tries += 1
            if tries >= _TRIES - 1:
                raise
        time.sleep(2 * tries)


def _get(url, ssl_ctx):
    return request_json(url, ssl_ctx)


_INTERN_WORD = re.compile(r"\b(intern(ship)?s?|co-?ops?)\b", re.I)
_COOP_WORD = re.compile(r"\bco[- ]?ops?\b", re.I)


def _places(*names):
    """The places given, without blanks or repeats."""
    return list(dict.fromkeys(n.strip() for n in names if n and n.strip()))


def _iso_to_epoch(s):
    if not s:
        return 0
    try:
        from datetime import datetime
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())
    except (ValueError, TypeError):
        return 0


# --- per-ATS fetchers: each returns a list of normalized job dicts ----------

def _greenhouse(slug, ctx):
    d = _get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", ctx)
    out = []
    for j in d.get("jobs", []):
        out.append({
            "id": f"gh-{slug}-{j['id']}",
            "company_name": display_name(slug),
            "title": j.get("title", ""),
            "locations": _places((j.get("location") or {}).get("name")),
            "url": j.get("absolute_url", ""),
            "date_posted": _iso_to_epoch(j.get("first_published")
                                         or j.get("updated_at")),
            "terms": [],           # ATS boards don't tag seasons
            "active": True,
            "is_visible": True,
            "source": f"ats:{slug}",
        })
    return out


def _lever(slug, ctx):
    d = _get(f"https://api.lever.co/v0/postings/{slug}?mode=json", ctx)
    out = []
    for j in d if isinstance(d, list) else []:
        cat = j.get("categories") or {}
        out.append({
            "id": f"lv-{slug}-{j.get('id')}",
            "company_name": display_name(slug),
            "title": j.get("text", ""),
            "locations": _places(cat.get("location"), *(cat.get("allLocations") or [])),
            "intern": bool(_INTERN_WORD.search(cat.get("commitment") or "")),
            "url": j.get("hostedUrl", ""),
            "date_posted": int((j.get("createdAt") or 0) / 1000),  # ms epoch
            "terms": [],
            "active": True,
            "is_visible": True,
            "source": f"ats:{slug}",
        })
    return out


def _ashby(slug, ctx):
    d = _get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}", ctx)
    out = []
    for j in d.get("jobs", []):
        if not j.get("isListed", True):
            continue
        out.append({
            "id": f"as-{slug}-{j.get('id')}",
            "company_name": display_name(slug),
            "title": j.get("title", ""),
            "locations": _places(j.get("location"), *(
                x.get("location") for x in j.get("secondaryLocations") or [])),
            "intern": bool(_INTERN_WORD.search(j.get("employmentType") or "")),
            "url": j.get("jobUrl") or j.get("applyUrl", ""),
            "date_posted": _iso_to_epoch(j.get("publishedAt")),
            "terms": [],
            "active": True,
            "is_visible": True,
            "source": f"ats:{slug}",
        })
    return out


# SmartRecruiters gives country as an ISO-2 code. Map the common ones to real
# names so job_bot's US filter can read them — an unmapped foreign location
# just looks unknown, which that filter already rejects. Never emit a bare
# 2-letter code: "ca"/"in"/"de" would collide with US state abbreviations.
_ISO2 = {
    "us": "United States", "ca": "Canada", "mx": "Mexico", "br": "Brazil",
    "ar": "Argentina", "cl": "Chile", "co": "Colombia", "cr": "Costa Rica",
    "gb": "United Kingdom", "uk": "United Kingdom", "ie": "Ireland",
    "fr": "France", "de": "Germany", "es": "Spain", "pt": "Portugal",
    "it": "Italy", "nl": "Netherlands", "be": "Belgium", "ch": "Switzerland",
    "at": "Austria", "se": "Sweden", "no": "Norway", "dk": "Denmark",
    "fi": "Finland", "pl": "Poland", "ro": "Romania", "tr": "Turkey",
    "il": "Israel", "ae": "UAE", "sa": "Saudi Arabia", "za": "South Africa",
    "eg": "Egypt", "ng": "Nigeria", "ke": "Kenya", "in": "India",
    "cn": "China", "hk": "Hong Kong", "tw": "Taiwan", "jp": "Japan",
    "kr": "Korea", "sg": "Singapore", "my": "Malaysia", "th": "Thailand",
    "vn": "Vietnam", "ph": "Philippines", "id": "Indonesia",
    "au": "Australia", "nz": "New Zealand",
}

_SR_PAGE = 100     # SmartRecruiters' max page size
_SR_CAP = 1000     # max US postings per board per run (Bosch has 3,900 worldwide)


def _smartrecruiters(slug, ctx):
    out, offset, total = [], 0, _SR_CAP
    ident = slug
    while offset < min(total, _SR_CAP):
        d = _get("https://api.smartrecruiters.com/v1/companies/"
                 f"{slug}/postings?limit={_SR_PAGE}&offset={offset}&country=us", ctx)
        total = d.get("totalFound", 0)
        posts = d.get("content") or []
        if not posts:
            break
        for j in posts:
            loc = j.get("location") or {}
            ident = (j.get("company") or {}).get("identifier") or ident
            parts = [loc.get("city"), loc.get("region"),
                     _ISO2.get((loc.get("country") or "").lower())]
            where = ", ".join(p for p in parts if p)
            if loc.get("remote") and "remote" not in where.lower():
                where = f"Remote — {where}" if where else "Remote"
            out.append({
                "id": f"sr-{slug}-{j.get('id')}",
                "company_name": display_name(slug),
                "title": j.get("name", "").strip(),
                "locations": _places(where),
                "intern": (j.get("typeOfEmployment") or {}).get("id") == "intern",
                "url": f"https://jobs.smartrecruiters.com/{ident}/{j.get('id')}",
                "date_posted": _iso_to_epoch(j.get("releasedDate")),
                "terms": [],
                "active": True,
                "is_visible": True,
                "source": f"ats:{slug}",
            })
        offset += _SR_PAGE
    return out


def _wd_posted_to_epoch(s):
    """'Posted Today' / 'Posted Yesterday' / 'Posted 7 Days Ago' -> epoch."""
    s = (s or "").lower()
    now = int(time.time())
    if "today" in s:
        return now
    if "yesterday" in s:
        return now - 86400
    for tok in s.replace("+", "").split():
        if tok.isdigit():
            return now - int(tok) * 86400
    return 0


# A board's own job type for interns: "Co-op/Intern (Fixed Term)", "Internship".
# Types that lump interns in with others only widen the search; they don't
# make a job an internship.
_WD_MIXED = re.compile(r"\b(temp(orary)?|seasonal|regular|contingent|contract(or)?|casual|"
                       r"part[- ]time|new grad\w*|graduates?|student worker|apprentice\w*|non)\b", re.I)


def _wd_intern_types(facets):
    """[(facet, value id, is it only interns)] for the job types that name
    interns or co-ops."""
    out = []
    for f in facets or []:
        for v in f.get("values") or []:
            name = v.get("descriptor") or ""
            if v.get("id") and _INTERN_WORD.search(name) and f.get("facetParameter") \
                    and "location" not in f["facetParameter"].lower():
                out.append((f["facetParameter"], v["id"], not _WD_MIXED.search(name)))
    return out


def _wd_req_id(path):
    """'/job/Evendale/Quality-Intern_R5045059-1' -> 'R5045059-1'."""
    tail = path.rstrip("/").rsplit("/", 1)[-1]
    return tail.rsplit("_", 1)[-1] if "_" in tail else tail


def _workday(slug, ctx):
    host, site = slug.split("/", 1)          # "nvidia.wd5", "NVIDIAExternalCareerSite"
    tenant = host.split(".")[0]
    base = f"https://{host}.myworkdayjobs.com"
    api = f"{base}/wday/cxs/{tenant}/{site}/jobs"
    found = {}

    def pull(term, applied, cap, intern=False):
        """Every page of one query. Returns the first page's facets."""
        offset, total, facets = 0, cap, []
        while offset < min(total, cap):
            d = request_json(api, ctx, {"appliedFacets": applied, "limit": _WD_PAGE,
                                        "offset": offset, "searchText": term})
            if offset == 0:      # some sites report 0 on every later page
                total, facets = d.get("total") or 0, d.get("facets") or []
            posts = d.get("jobPostings") or []
            # The intern search already finds nearly everything, so the co-op
            # one goes on only while its pages still have co-op titles.
            if term == "co-op" and not any(_COOP_WORD.search(j.get("title") or "") for j in posts):
                total = 0
            for j in posts:
                path = j.get("externalPath") or ""
                if not path:
                    continue
                jid = f"wd-{tenant}-{_wd_req_id(path)}"
                if jid in found:
                    found[jid]["intern"] = found[jid]["intern"] or intern
                    continue
                found[jid] = {
                    "id": jid,
                    "company_name": display_name(slug),
                    "title": j.get("title") or "",
                    # "4 Locations" for a job in several places; details.py
                    # asks the posting itself which ones.
                    "locations": _places(j.get("locationsText")),
                    "url": f"{base}/en-US/{site}{path}",
                    "date_posted": _wd_posted_to_epoch(j.get("postedOn")),
                    "terms": [],
                    "active": True,
                    "is_visible": True,
                    "intern": intern,
                    "source": f"ats:{tenant}",
                }
            if not posts:
                break
            offset += _WD_PAGE
        return facets

    types = []
    for term in WORKDAY_SEARCHES:
        types += _wd_intern_types(pull(term, {}, _WD_CAP))
    for facet, value, only_interns in dict.fromkeys(types):
        pull("", {facet: [value]}, _WD_FACET_CAP, only_interns)
    return list(found.values())


_OR_PAGE = 200
_OR_CAP = 600      # newest first, per search per board


def _oracle(slug, ctx):
    host, site = slug.split("/", 1)
    found = {}
    for term in WORKDAY_SEARCHES:
        offset, total = 0, _OR_CAP
        while offset < min(total, _OR_CAP):
            d = _get(f"https://{host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions"
                     "?onlyData=true&expand=requisitionList.secondaryLocations"
                     f"&finder=findReqs;siteNumber={site},facetsList=NONE,limit={_OR_PAGE},"
                     f"offset={offset},keyword=%22{term}%22,sortBy=POSTING_DATES_DESC", ctx)
            page = (d.get("items") or [{}])[0]
            total, posts = page.get("TotalJobsCount") or 0, page.get("requisitionList") or []
            if not posts:
                break
            for j in posts:
                jid = f"{id_prefix('oracle', slug)}{j.get('Id')}"
                found[jid] = {
                    "id": jid,
                    "company_name": display_name(slug),
                    "title": (j.get("Title") or "").strip(),
                    "locations": _places(j.get("PrimaryLocation"), *(
                        x.get("Name") for x in j.get("secondaryLocations") or [])),
                    "url": f"{board_url('oracle', slug)}/job/{j.get('Id')}",
                    "date_posted": _iso_to_epoch(j.get("PostedDate")),
                    "terms": [],
                    "active": True,
                    "is_visible": True,
                    "source": f"ats:{_name_key(slug)}",
                }
            offset += len(posts)
    return list(found.values())


_FETCHERS = {"greenhouse": _greenhouse, "lever": _lever, "ashby": _ashby,
             "workday": _workday, "smartrecruiters": _smartrecruiters,
             "oracle": _oracle}

_add_found(load_found())


# --- public API -------------------------------------------------------------

def id_prefix(kind, slug):
    """How the ids of a board's listings begin."""
    if kind == "workday":
        return f"wd-{slug.split('.', 1)[0]}-"
    if kind == "oracle":
        return f"or-{slug.split('/', 1)[0].removesuffix('.oraclecloud.com')}-"
    return {"greenhouse": "gh", "lever": "lv", "ashby": "as",
            "smartrecruiters": "sr"}[kind] + f"-{slug}-"


def tag(kind, slug):
    return f"{kind}/{slug}"


def pick(companies, polled, per_run, now):
    """(the boards to read this run, the ones whose turn it isn't). polled is
    {tag: when last tried}, and {"refused/wd1": when a provider said stop}."""
    last = lambda c: polled.get(tag(*c), 0)
    waiting = {c for c in companies if now - last(c) < _EVERY.get(c[0], 0)
               or now - polled.get("refused/" + _server(*c), 0) < _PAUSE}
    # Turns go to the servers that aren't resting.
    workday = sorted((c for c in companies if c[0] == "workday" and c not in waiting), key=last)
    waiting.update(workday[per_run:])
    return [c for c in companies if c not in waiting], [c for c in companies if c in waiting]


def fetch_ats(ssl_ctx, companies=None, failed=None, polled=None, read=None, workday=None):
    """Fetch the boards whose turn it is, in parallel. Failures are logged, not
    fatal. The id prefix of each board that wasn't read, for whatever reason,
    is added to `failed`, the ones that were to `read`, and the time of each
    one tried to `polled`. One that was tried and didn't answer also adds
    "no answer kind/slug", which the site counts."""
    failed = set() if failed is None else failed
    polled = {} if polled is None else polled
    now = int(time.time())
    todo, waiting = pick(companies or COMPANIES, polled,
                         WORKDAY_PER_RUN if workday is None else workday, now)
    failed.update(id_prefix(*c) for c in waiting)
    # The one read longest ago goes first, for when a provider cuts us off.
    todo.sort(key=lambda c: polled.get(tag(*c), 0))
    jobs, failures, finished = [], [], {}
    start = time.monotonic()

    def one(item):
        kind, slug = item
        try:
            return _FETCHERS[kind](slug, ssl_ctx), None
        except Exception as e:
            return [], f"{type(e).__name__}: {e}"
        finally:
            finished[_server(kind, slug)] = time.monotonic()

    servers, pools, results = {}, [], {}
    for item in todo:
        servers.setdefault(_server(*item), []).append(item)
    try:
        for items in servers.values():
            size = _WD_WORKERS if items[0][0] == "workday" else _WORKERS
            pools.append(ex := cf.ThreadPoolExecutor(min(size, len(items))))
            results.update((item, ex.submit(one, item)) for item in items)
        for item in todo:
            result, err = results[item].result()
            jobs.extend({**j, "_board": tag(*item)} for j in result)
            if err:
                failures.append((*item, err))
                failed |= {id_prefix(*item), "no answer " + tag(*item)}
            elif read is not None:
                read.add(tag(*item))
            if not (err or "").startswith("Refused"):
                polled[tag(*item)] = now
    finally:
        for ex in pools:
            ex.shutdown(cancel_futures=True)

    refused = [f for f in failures if f[2].startswith("Refused")]
    polled.update({"refused/" + _server(kind, slug): now for kind, slug, msg in failures
                   if msg.startswith("Refused") or (kind == "workday" and "HTTP Error 429" in msg)})
    for kind, slug, msg in failures:
        if not msg.startswith("Refused"):
            print(f"  WARN ats {kind}/{slug}: {msg}", file=sys.stderr)
    for msg in sorted({f[2] for f in refused}):
        print(f"  WARN ats: {sum(f[2] == msg for f in refused)} boards skipped, {msg}", file=sys.stderr)
    print(f"  fetched {len(jobs):,} from {len(todo) - len(failures)} company boards"
          f" ({len(failures)} failed, {len(waiting)} waiting their turn)")
    for server in sorted(servers, key=finished.get, reverse=True):
        lost = sum(_server(kind, slug) == server for kind, slug, _ in failures)
        line = f"    {server:<16}{finished[server] - start:>5.0f}s  {len(servers[server])} boards, {lost} failed"
        if pace := _paces.get(server):
            line += f"; {pace.requests} requests, {pace.refused_count} refused"
        print(line)
    return jobs


def probe_boards(ssl_ctx, boards):
    """[(kind, slug)] -> [(listings, None) or (None, error)], in order, for
    deciding whether a board is worth adding."""
    def one(item):
        kind, slug = item
        try:
            return _FETCHERS[kind](slug, ssl_ctx), None
        except Exception as e:
            return None, f"{type(e).__name__}: {e}"

    with cf.ThreadPoolExecutor(min(8, max(1, len(boards)))) as ex:
        return list(ex.map(one, boards))


def check_ats(ssl_ctx, companies=None):
    """Verify every configured slug responds. For --check-ats."""
    companies = companies or COMPANIES
    ok = True
    for kind, slug in companies:
        try:
            n = len(_FETCHERS[kind](slug, ssl_ctx))
            print(f"    OK  {kind:<10} {slug:<28} {n} open roles")
        except Exception as e:
            ok = False
            print(f"  FAIL  {kind:<10} {slug:<28} {type(e).__name__}: {e}")
    return ok
