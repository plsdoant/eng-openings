"""
coawp.com's list of US engineering internships, CC BY 4.0. The licence asks for
credit: the website links to coawp.com, and that link has to stay.

A JSON array of the roles open now, each linking to the employer's own posting.
"""

import re
from datetime import datetime, timezone

URL = ("https://raw.githubusercontent.com/coawp-com/"
       "US-Engineering-Internships-2027/main/listings.json")

# Titles arrive as "Mechanical Engineering, Intern".
_COMMA = re.compile(r",\s+(?=(?:intern(?:ship)?|co-?op)\b)", re.I)


def _epoch(day):
    try:
        return int(datetime.strptime(day or "", "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())
    except ValueError:
        return 0


def parse(rows):
    """The feed's rows in the shape everything else uses."""
    out = []
    for r in rows:
        if not (r.get("id") and r.get("title") and r.get("company")):
            continue
        places = [p for p in r.get("locations") or [] if p]
        if r.get("work_mode") == "remote" and not any("remote" in p.lower() for p in places):
            places = [f"Remote, {p}" for p in places] or ["Remote"]
        out.append({
            "id": f"cw-{r['id']}",
            "company_name": r["company"].strip(),
            "title": _COMMA.sub(" ", r["title"]).strip(),
            "locations": places,
            "url": r.get("apply_url") or "",
            "date_posted": _epoch(r.get("posted")),
            "terms": r.get("terms") or [],
            "active": True,
            "is_visible": True,
            "source": "coawp",
        })
    if not out:
        raise ValueError("no listings; has the format changed?")
    return out
