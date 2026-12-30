#!/usr/bin/env python3
"""
What counts: which titles, and which places are in the US.

The words live in words.json. The places live here. Nothing in this file
touches the network, so all of it is covered by tests/test_filters.py.

Try one:  python3 filters.py "Process Engineer Co-op" "Boise, ID"
"""

import json
import re
import sys
from datetime import date
from pathlib import Path

WORDS_FILE = Path(__file__).parent / "words.json"


# ---------------------------------------------------------------------------
# TITLES
# ---------------------------------------------------------------------------

def compile_words(words):
    """One pattern for any of the words, each from the start of a word on. A
    space at the end of one asks for the end of a word there."""
    if not words:
        return re.compile(r"(?!)")
    parts = [re.escape(w.lower().rstrip()) + (r"(?![a-z0-9])" if w.endswith(" ") else "") for w in words]
    return re.compile(r"(?<![a-z0-9])(?:" + "|".join(parts) + ")")


def _company(name):
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


class Words:
    def __init__(self, data):
        self.families = [(f["key"], compile_words(f["words"])) for f in data["families"]]
        plain = data["plain_engineering"]
        self.plain, self.plain_title = plain["key"], re.compile(plain["title"])
        self.plain_boards = frozenset(b.lower() for b in plain["boards"])
        dev = data["product_development"]
        self.dev, self.dev_title = dev["family"], compile_words(dev["words"])
        self.dev_companies = frozenset(map(_company, dev["companies"]))
        self.core = compile_words(data["core"])
        self.exclude = compile_words(data["exclude"])
        self.unless_core = compile_words(data["exclude_unless_core"])


WORDS = Words(json.loads(WORDS_FILE.read_text()))

# Whole words only, so "International" and "Internal" don't count as intern.
INTERN_RE = re.compile(r"\b(intern(ship)?s?|co[\s-]?ops?)\b", re.I)


def clean_title(title):
    t = (title or "").lower()
    t = re.sub(r"[\u2010-\u2015]", "-", t).replace("&amp;", "&")
    return re.sub(r"\bph\.\s?d\.?", "phd", t)


def family_of(title, board="", company="", words=None):
    """The family a title belongs to ('mechanical', 'design', ...), or None if
    it isn't one of ours. board is "kind/slug", for titles that only say
    "Engineering Intern"; company is for ones that only say "Product
    Development Intern". Doesn't check that it's an internship."""
    w = words or WORDS
    t = clean_title(title)
    if w.exclude.search(t) or (w.unless_core.search(t) and not w.core.search(t)):
        return None
    for key, words_re in w.families:
        if words_re.search(t):
            return key
    if w.dev_title.search(t) and (re.search(r"\bengineer", t) or _company(company) in w.dev_companies):
        return w.dev
    return w.plain if board.lower() in w.plain_boards and w.plain_title.match(t) else None


# The last month in which a term is still worth applying to.
_LAST_MONTH = {"winter": 15, "spring": 3, "summer": 7, "fall": 10, "autumn": 10}   # 15: next March
_TERM_YEAR = re.compile(r"\b(20[2-9]\d)\b|\b(winter|spring|summer|fall|autumn)\b", re.I)


def is_past(job, today=None):
    """Whether every season the listing names is over: a "Fall 2026" co-op
    that's still on the board in December. False when it names no year."""
    today = today or date.today()
    text = job.get("title") or ""
    if not re.search(r"\b20[2-9]\d\b", text):
        text = " / ".join(job.get("terms") or [])
    seasons, waiting = [], []
    for m in _TERM_YEAR.finditer(text):
        if m[2]:
            waiting.append(m[2].lower())
        else:           # "Spring/Summer 2027": the year belongs to both
            seasons += [(int(m[1]), _LAST_MONTH[t]) for t in waiting] or [(int(m[1]), 12)]
            waiting = []
    # "2027 Summer": a season after the last year belongs to it.
    if waiting and seasons:
        year = seasons[-1][0]
        seasons = [s for s in seasons if s != (year, 12)] + [(year, _LAST_MONTH[t]) for t in waiting]
    now = today.year * 12 + today.month
    return bool(seasons) and all(y * 12 + m < now for y, m in seasons)


# ---------------------------------------------------------------------------
# PLACES
# Each location is judged by itself, and one US location is enough. A state
# beats a foreign name, because the towns this bot cares about are often
# called Warsaw, Peru, Dublin or Melbourne. The exception is a two-letter code
# that is also the foreign city's own country: "Hamburg, DE" is Germany.
# ---------------------------------------------------------------------------

_STATES = {
    "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR",
    "california": "CA", "colorado": "CO", "connecticut": "CT", "delaware": "DE",
    "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID",
    "illinois": "IL", "indiana": "IN", "iowa": "IA", "kansas": "KS",
    "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
    "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
    "mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE",
    "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
    "new mexico": "NM", "new york": "NY", "north carolina": "NC",
    "north dakota": "ND", "ohio": "OH", "oklahoma": "OK", "oregon": "OR",
    "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC",
    "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT",
    "vermont": "VT", "virginia": "VA", "washington": "WA",
    "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
    "puerto rico": "PR", "district of columbia": "DC",
}
STATE_CODES = frozenset(_STATES.values())

# City names that mean the US when nothing else is said. Not here: names that
# are at least as well known abroad (Cambridge, Birmingham, Richmond).
_US_CITIES = {
    "new york city": "NY", "nyc": "NY", "san francisco": "CA", "sf": "CA", "sf bay area": "CA",
    "bay area": "CA", "seattle": "WA", "boston": "MA", "chicago": "IL",
    "austin": "TX", "atlanta": "GA", "denver": "CO", "dallas": "TX",
    "houston": "TX", "miami": "FL", "philadelphia": "PA", "phoenix": "AZ",
    "san diego": "CA", "los angeles": "CA", "portland": "OR", "pittsburgh": "PA",
    "detroit": "MI", "minneapolis": "MN", "st. paul": "MN", "charlotte": "NC",
    "nashville": "TN", "cincinnati": "OH", "columbus": "OH", "cleveland": "OH",
    "st. louis": "MO", "saint louis": "MO", "kansas city": "MO",
    "salt lake city": "UT", "las vegas": "NV", "orlando": "FL", "tampa": "FL",
    "raleigh": "NC", "bentonville": "AR", "sunnyvale": "CA",
    "mountain view": "CA", "palo alto": "CA", "santa clara": "CA",
    "cupertino": "CA", "redwood city": "CA", "san jose": "CA", "berkeley": "CA", "ashburn": "VA", "redmond": "WA", "bellevue": "WA", "hoboken": "NJ",
    "jersey city": "NJ", "mclean": "VA", "reston": "VA", "bethesda": "MD",
    # Where things are made:
    "grand rapids": "MI", "auburn hills": "MI", "dearborn": "MI", "warren": "MI",
    "ann arbor": "MI", "kalamazoo": "MI", "midland": "MI", "milwaukee": "WI",
    "racine": "WI", "oshkosh": "WI", "green bay": "WI", "waukesha": "WI",
    "peoria": "IL", "moline": "IL", "decatur": "IL", "rockford": "IL",
    "indianapolis": "IN", "fort wayne": "IN", "evansville": "IN",
    "elkhart": "IN", "lafayette": "IN", "dayton": "OH", "akron": "OH",
    "toledo": "OH", "evendale": "OH", "louisville": "KY", "memphis": "TN",
    "knoxville": "TN", "chattanooga": "TN", "huntsville": "AL", "mobile": "AL",
    "tuscaloosa": "AL", "greenville": "SC", "spartanburg": "SC",
    "savannah": "GA", "jacksonville": "FL", "cape canaveral": "FL",
    "wichita": "KS", "omaha": "NE", "tulsa": "OK", "oklahoma city": "OK",
    "fort worth": "TX", "san antonio": "TX", "el paso": "TX", "plano": "TX",
    "tucson": "AZ", "chandler": "AZ", "tempe": "AZ", "mesa": "AZ",
    "boise": "ID", "albuquerque": "NM", "colorado springs": "CO",
    "boulder": "CO", "ogden": "UT", "spokane": "WA", "everett": "WA",
    "renton": "WA", "hawthorne": "CA", "el segundo": "CA", "long beach": "CA",
    "irvine": "CA", "fremont": "CA", "sacramento": "CA", "palmdale": "CA",
    "hartford": "CT", "groton": "CT", "providence": "RI", "rochester": "NY",
    "syracuse": "NY", "buffalo": "NY", "schenectady": "NY", "allentown": "PA",
    "harrisburg": "PA", "newport news": "VA", "minnetonka": "MN",
}

# Foreign places, each with the two-letter codes that would only confirm it.
# A country wins outright when it comes last: "Joinville, SC, Brazil".
_COUNTRIES = {
    "canada": "CA", "mexico": "MX", "brazil": "BR", "argentina": "AR",
    "chile": "CL", "colombia": "CO", "peru": "PE", "costa rica": "CR",
    "united kingdom": "GB", "england": "GB", "scotland": "GB", "wales": "GB",
    "northern ireland": "GB", "ireland": "IE", "france": "FR", "germany": "DE",
    "deutschland": "DE", "spain": "ES", "portugal": "PT", "italy": "IT",
    "netherlands": "NL", "belgium": "BE", "luxembourg": "LU", "sweden": "SE",
    "norway": "NO", "denmark": "DK", "finland": "FI", "poland": "PL",
    "romania": "RO", "hungary": "HU", "czech republic": "CZ", "czechia": "CZ",
    "slovakia": "SK", "slovenia": "SI", "serbia": "RS", "bulgaria": "BG",
    "switzerland": "CH", "austria": "AT", "greece": "GR", "turkey": "TR",
    "türkiye": "TR", "israel": "IL", "india": "IN", "china": "CN",
    "japan": "JP", "korea": "KR", "taiwan": "TW", "singapore": "SG",
    "malaysia": "MY", "indonesia": "ID", "thailand": "TH", "vietnam": "VN",
    "philippines": "PH", "australia": "AU", "new zealand": "NZ",
    "south africa": "ZA", "morocco": "MA", "tunisia": "TN", "egypt": "EG",
    "nigeria": "NG", "kenya": "KE", "uae": "AE", "emirates": "AE",
    "qatar": "QA", "saudi arabia": "SA", "dominican republic": "DO",
    "emea": "", "apac": "", "latam": "", "europe": "", "uk": "GB",
}
_ABROAD = {
    # Indian and German states are here because Workday writes
    # "IN-Karnataka-Bangalore", which would otherwise pass as Indiana.
    "quebec": "CA", "alberta": "CA",
    "british columbia": "CA", "karnataka": "IN", "maharashtra": "IN",
    "tamil nadu": "IN", "telangana": "IN", "haryana": "IN", "gujarat": "IN",
    "uttar pradesh": "IN", "bavaria": "DE", "bayern": "DE", "hessen": "DE",
    "baden": "DE", "wuerttemberg": "DE", "württemberg": "DE", "sachsen": "DE",
    # Cities.
    "london": "GB", "dublin": "IE", "cork": "IE",
    "galway": "IE", "limerick": "IE", "paris": "FR", "toulouse": "FR",
    "lyon": "FR", "berlin": "DE", "munich": "DE", "münchen": "DE",
    "hamburg": "DE", "stuttgart": "DE", "frankfurt": "DE", "cologne": "DE",
    "amsterdam": "NL", "eindhoven": "NL", "zurich": "CH", "geneva": "CH",
    "madrid": "ES", "barcelona": "ES", "milan": "IT", "turin": "IT",
    "warsaw": "PL", "krakow": "PL", "wroclaw": "PL", "prague": "CZ",
    "brno": "CZ", "budapest": "HU", "bucharest": "RO", "stockholm": "SE",
    "gothenburg": "SE", "copenhagen": "DK", "istanbul": "TR",
    "toronto": "CA", "vancouver": "CA", "montreal": "CA", "ottawa": "CA",
    "calgary": "CA", "mississauga": "CA", "winnipeg": "CA",
    "bangalore": "IN", "bengaluru": "IN", "hyderabad": "IN", "mumbai": "IN",
    "delhi": "IN", "new delhi": "IN", "gurgaon": "IN", "gurugram": "IN",
    "pune": "IN", "chennai": "IN", "noida": "IN", "ahmedabad": "IN",
    "kolkata": "IN", "tokyo": "JP", "osaka": "JP", "yokohama": "JP",
    "seoul": "KR", "beijing": "CN", "shanghai": "CN", "shenzhen": "CN",
    "suzhou": "CN", "wuxi": "CN", "guangzhou": "CN", "taipei": "TW",
    "hsinchu": "TW", "hong kong": "HK", "sydney": "AU", "melbourne": "AU",
    "brisbane": "AU", "perth": "AU WA", "adelaide": "AU SA",
    "auckland": "NZ", "tel aviv": "IL", "haifa": "IL", "jerusalem": "IL",
    "sao paulo": "BR", "são paulo": "BR", "guadalajara": "MX",
    "monterrey": "MX", "tijuana": "MX", "juarez": "MX", "queretaro": "MX",
    "querétaro": "MX", "mexicali": "MX", "bogota": "CO", "bogotá": "CO",
    "medellin": "CO", "buenos aires": "AR", "cordoba": "AR", "santiago": "CL",
    "lima": "PE", "manila": "PH", "jakarta": "ID", "bangkok": "TH",
    "kuala lumpur": "MY", "penang": "MY", "ho chi minh": "VN", "hanoi": "VN",
    "dubai": "AE", "johannesburg": "ZA", "casablanca": "MA",
}
_FOREIGN = {**_COUNTRIES, **_ABROAD}

_words = lambda names: re.compile(
    r"(?<![^\W_])(" + "|".join(sorted(map(re.escape, names), key=len, reverse=True)) + r")(?![^\W_])")
_FOREIGN_RE = _words(_FOREIGN)
_STATE_RE = _words(_STATES)
_CITY_RE = _words(_US_CITIES)
_US_RE = re.compile(r"\b(united states( of america)?|usa|u\.s\.a?\.?|continental us|nationwide)(?!\w)", re.I)
_US_CODE_RE = re.compile(r"(?<![A-Za-z])US(?![A-Za-z])")
_CODE_RE = re.compile(r"(?<![A-Za-z])(" + "|".join(sorted(STATE_CODES)) + r")(?![A-Za-z])")
# Codes that aren't a US state, where a board puts a country: first ("MX-NLE-
# Monterrey", "CAN - Guelph") or last ("Cork, IE").
_CC = ("AE|AT|AU|BE|BG|BR|CH|CL|CN|CR|CZ|DK|EG|ES|FI|FR|GB|GR|HK|HU|IE|IT|JP|KR|"
       "LU|MX|MY|NL|NO|NZ|PH|PL|PT|QA|RO|RS|SE|SG|SK|TH|TR|TW|UK|VN|ZA|"
       "ARE|AUS|AUT|BEL|BRA|CAN|CHE|CHN|CZE|DEU|DNK|ESP|FRA|GBR|HUN|IDN|IND|IRL|"
       "ISR|ITA|JPN|KOR|MEX|MYS|NLD|NOR|PHL|POL|PRT|ROU|SGP|SWE|THA|TUR|TWN|VNM|ZAF")
_CC_RE = re.compile(rf"^\s*({_CC})\s*[-:,_]|[-,(]\s*({_CC})\)?\s*$")
_PROVINCE_RE = re.compile(r"(?<![A-Za-z])(ON|QC|BC|AB|MB|SK|NS|NB)(?![A-Za-z])")

_VAGUE_RE = re.compile(r"^\s*(\d+\s+locations?|multiple locations?|various( locations?)?|see (job )?description)?\s*$", re.I)


def split_places(locations):
    """One string per place. Boards also pack several into one string."""
    out = []
    for loc in locations or []:
        for part in re.split(r"\s*[;|•\n]\s*|\s+or\s+", str(loc or "")):
            if part.strip(" ,-"):
                out.append(part.strip(" ,"))
    return out


def place_state(place):
    """The US state code named in one place, or None."""
    low = place.lower()
    if codes := _CODE_RE.findall(place):
        return codes[-1]
    if names := _STATE_RE.findall(low):
        return _STATES[names[-1]]
    if m := _CITY_RE.search(low):
        return _US_CITIES[m[1]]
    return None


def judge_place(place):
    """'us', 'foreign', or None when it can't be told."""
    low = place.lower()
    if _US_RE.search(low) or _US_CODE_RE.search(place):
        return "us"
    masked = low.replace("new mexico", " ")
    foreign = _FOREIGN_RE.findall(masked)
    last = re.split(r"[,(]", masked)[-1].strip(" )")
    if foreign and last in _COUNTRIES and "," in masked:
        return "foreign"
    if _CC_RE.search(place) or (_PROVINCE_RE.search(place) and not _STATE_RE.search(low)):
        return "foreign"
    codes = set(_CODE_RE.findall(place))
    if foreign:
        own = {c for name in foreign for c in _FOREIGN[name].split()}
        if codes - own or _STATE_RE.search(low):
            return "us"
        return "foreign"
    if codes or _STATE_RE.search(low) or _CITY_RE.search(low):
        return "us"
    # Bare "Remote" with no country attached: usually US on these boards.
    return "us" if "remote" in low else None


def judge(job):
    """'us' if any of the listing's places is, 'foreign' if all of them are
    known not to be, and None when it can't be told ("2 Locations")."""
    seen = {judge_place(p) for p in split_places(job.get("locations"))}
    if "us" in seen:
        return "us"
    return "foreign" if seen == {"foreign"} else None


def is_us(job):
    return judge(job) == "us"


def path_place(url):
    """The place in a Workday link, /job/<place>/<title>_<number>, or ''."""
    m = re.search(r"/job/([^/]+)/[^/]+$", (url or "").split("?")[0])
    return m[1] if m and "myworkday" in url else ""


def is_vague(job):
    """No location worth the name: empty, or only "4 Locations"."""
    return all(_VAGUE_RE.match(str(l or "")) for l in job.get("locations") or [""])


_NOISE = re.compile(r"\b(united states( of america)?|usa|us|u\.s\.a?\.?|remote|hybrid|on-?site|county|"
                    r"greater|in|metro(politan)?|area|campus|plant|office|hq|headquarters)\b|\d+", re.I)


def place_key(place):
    """'Boise, ID, United States', 'US-ID-Boise' and 'Boise, Idaho' -> 'boise|ID'."""
    state = place_state(place) or ""
    s = _CODE_RE.sub(" ", place).lower()
    s = re.sub(r"\bst\.?\s", "saint ", s)
    s = _NOISE.sub(" ", s)
    if state:
        bare = _STATE_RE.sub(" ", s)
        # "New York, New York" and "New York, NY" are the same place.
        s = bare if bare.strip(" ,-()./") else s
    city = " ".join(sorted(set(re.sub(r"[^a-z]+", " ", s).split())))
    return f"{city}|{state}"


def place_keys(job):
    """Where a listing is, for telling plants apart."""
    return {k for p in split_places(job.get("locations"))
            if not _VAGUE_RE.match(p) and (k := place_key(p)) != "|"}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit('usage: python3 filters.py "<title>" ["<location>" ...]')
    title, places = sys.argv[1], sys.argv[2:]
    print("family:    ", family_of(title) or "none, so it's rejected")
    print("internship:", "yes" if INTERN_RE.search(title) else "not by its title")
    for p in places:
        print(f"{p}: {judge_place(p) or 'unknown'}, key {place_key(p)}")
