"""Download community events from approved sources and write events.js for the Orlando events prototype.

Approved sources (terms and robots.txt checked 2026-12-23, see README.md):
  1. City of Orlando events calendar   https://www.orlando.gov/Events
     Terms: https://www.orlando.gov/System-pages/Website-Legal-Notices (non-commercial use)
  2. Orange County Library System       https://ocls.org/classes-events/
     Public data feed: https://ocls.org/wp-json/wp/v2/classes_events

Usage:  python3 tools/build_events.py        (run from the orlando-events folder)
Schedule daily, for example with cron:  15 5 * * *  cd /path/to/orlando-events && python3 tools/build_events.py

Standard library only. The page itself makes no network calls; it reads the events.js this writes.

Rules (no guessing):
  - An event is kept only if the source's own text gives a date, a start time and a place.
  - Each event keeps its link to the original listing.
  - Neighborhood: from the source's map coordinates when given (tested against the dashboard's 125
    boundaries in ../orlando-dashboard/data.js), else from the street address using the dashboard's
    street number table, else from a neighborhood named in the address. Otherwise "Elsewhere in Orlando".
  - Types come only from the source's own categories and words in the title or description.
  - Ended events and occurrences are left out. Events more than DAYS_AHEAD days away are left out.
  - Pages that the city's robots.txt blocks are skipped.
"""
import json, math, re, sys, time, html, unicodedata, datetime as D
import urllib.request, urllib.parse, urllib.robotparser, http.cookiejar

try:
    from zoneinfo import ZoneInfo
    ORL_TZ = ZoneInfo("America/New_York")
except Exception:  # very old Python: fall back to the machine's clock
    ORL_TZ = None

UA = "orlando-community-events-prototype/1.0"
DAYS_AHEAD = 60
MAX_DATES = 40           # most upcoming dates kept for one repeating event
CITY = "https://www.orlando.gov/Events"
CITY_TERMS = "https://www.orlando.gov/System-pages/Website-Legal-Notices"
OCLS_API = "https://ocls.org/wp-json/wp/v2"
OCLS_LIST = "https://ocls.org/classes-events/"
OCLS_TERMS = "https://ocls.org/privacypolicy"
DASH = "../orlando-dashboard"
ALIASES = {"downtown": "Central Business District", "lake eola": "Lake Eola Heights"}

jar = http.cookiejar.CookieJar()
web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
web.addheaders = [("User-Agent", UA)]


def fetch(url, data=None, tries=3):
    url = urllib.parse.quote(url, safe=":/?=&%#+,;@!$'()*~")  # event addresses can hold accents and curly quotes
    for i in range(tries):
        try:
            return web.open(url, data, timeout=60).read().decode("utf-8", "replace")
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(3)


def clean(s):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", str(s or ""))).replace("\xa0", " ").split())


def fold(s):
    return unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().lower()


def now_orlando():
    return D.datetime.now(ORL_TZ).replace(tzinfo=None) if ORL_TZ else D.datetime.now()


def short(text, n=280):
    text = clean(text)
    if len(text) <= n:
        return text
    cut = text[:n].rsplit(" ", 1)[0]
    return cut.rstrip(",;:") + "…"


# ---------- neighborhoods (same boundaries and street table as the dashboard) ----------
def load_dash():
    raw = open(f"{DASH}/data.js", encoding="utf-8").read()
    d = json.loads(raw[raw.index("{"):raw.rstrip().rstrip(";").rindex("}") + 1])
    return d["geo"], d["streets"], d["neighborhoods"]


def in_ring(x, y, ring):
    c, j = False, len(ring) - 1
    for i in range(len(ring)):
        (xi, yi), (xj, yj) = ring[i], ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


SUF = {"AVENUE": "AVE", "STREET": "ST", "ROAD": "RD", "DRIVE": "DR", "BOULEVARD": "BLVD", "LANE": "LN", "COURT": "CT",
       "CIRCLE": "CIR", "PLACE": "PL", "PARKWAY": "PKWY", "TRAIL": "TRL", "TERRACE": "TER", "HIGHWAY": "HWY",
       "NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W"}


class Places:
    def __init__(self):
        self.geo, self.streets, self.names = load_dash()
        self.folded = {fold(n): n for n in self.names}

    def at(self, lon, lat):
        for n, polys in self.geo.items():
            for p in polys:
                if in_ring(lon, lat, p[0]) and not any(in_ring(lon, lat, h) for h in p[1:]):
                    return n
        return None

    def by_address(self, addr):
        """Exact house-number match in the dashboard's street table (same idea as its address search)."""
        for part in re.split(r"[,;]| at | in ", addr):
            s = re.sub(r"[^A-Z0-9 ]", " ", part.upper())
            s = re.sub(r"\b(ORLANDO|FL|FLORIDA|USA|SUITE|STE|UNIT)\b.*$", " ", s)
            m = re.match(r"\s*(\d+)[A-Z]? (.+)$", " ".join(s.split()))
            if not m:
                continue
            num, street = int(m.group(1)), " ".join(SUF.get(w, w) for w in m.group(2).split())
            hits = set()
            for k in (street,) if street in self.streets else [k for k in self.streets if re.sub(r"^(N|S|E|W|NE|NW|SE|SW) ", "", k) == street]:
                for lo, hi, idx in self.streets[k]:
                    if lo <= num <= hi:
                        hits.add(self.names[idx])
            if len(hits) == 1:
                return hits.pop()
        return None

    def by_name(self, text):
        t = fold(text)
        found = {n for k, n in self.folded.items() if len(k) > 4 and re.search(r"\b" + re.escape(k) + r"\b", t)}
        found |= {n for k, n in ALIASES.items() if re.search(r"\b" + k + r"\b", t)}
        return found.pop() if len(found) == 1 else None

    def place(self, lon=None, lat=None, addr="", name=""):
        if lon is not None and lat is not None:
            n = self.at(lon, lat)
            if n:
                return n, "map"
        n = self.by_address(addr) if addr else None
        if n:
            return n, "address"
        n = self.by_name(" ".join([name, addr]))
        return (n, "name") if n else (None, None)


# ---------- types: only from the source's own name for the event and its own categories ----------
TITLE_RULES = [
    ("farmers", r"farmers'? market|farmer'?s market|green ?market|produce market"),
    ("flea", r"flea market|swap meet|yard sale|vintage market|makers'? market|craft market|artisan market|night markets?|pop-?up market|bazaar"),
    ("concert", r"\bconcerts?\b|live music|\bjazz\b|symphony|orchestra|\bband\b|music series|\bchoir\b|gospel"),
    ("festival", r"festival|\bfest\b|parade|\bfairs?\b|block party|street party|celebration"),
    ("family", r"\bkids?\b|children|family|families|storytime|story time|toddler|preschool|all ages|youth"),
]
TAG_TYPES = {"Kids & family": "family", "Youth events": "family", "Markets & popup shops": "flea"}


def types_for(title, desc="", tags=(), extra=()):
    t = fold(title)
    out = [k for k, rx in TITLE_RULES if re.search(rx, t)]
    for tag in tags:
        k = TAG_TYPES.get(tag)
        if k and k not in out and not (k == "flea" and "farmers" in out):
            out.append(k)
    if "Music & arts" in tags and "concert" not in out and re.search(r"live music|\bconcert|\bband\b|live performance", fold(desc)):
        out.append("concert")
    for e in extra:
        if e not in out:
            out.append(e)
    return out


ACCESS_RX = re.compile(r"[^.]*\b(wheelchair|ADA|accessib\w+|sign language|ASL|sensory[- ]friendly|interpret\w+|"
                       r"assistive listening|closed caption\w*|reasonable accommodation\w*)\b[^.]*\.", re.I)


def access_notes(text):
    out = []
    for m in ACCESS_RX.finditer(clean(text)):
        s = m.group(0).strip()
        if s not in out and len(s) < 300:
            out.append(s)
    return " ".join(out[:2])


# ---------- 1. City of Orlando ----------
def city_robots():
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(fetch("https://www.orlando.gov/robots.txt").splitlines())
    return rp


def city_list():
    page = fetch(CITY)
    urls = re.findall(r'<article.*?href="(https://www\.orlando\.gov/Events/[^"]+)"', page, re.S)
    m = re.search(r"Page \d+ of (\d+)", page)
    for n in range(2, int(m.group(1)) + 1 if m else 1):
        hidden = {k: html.unescape(v) for k, v in re.findall(r'<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"', page)}
        sel = re.search(r'<select name="([^"]+)" title="Please select the page here."', page).group(1)
        go = re.search(r'name="([^"]+)" value="Go"', page).group(1)
        page = fetch(CITY, urllib.parse.urlencode(list(hidden.items()) + [(sel, str(n)), (go, "Go")]).encode())
        urls += re.findall(r'<article.*?href="(https://www\.orlando\.gov/Events/[^"]+)"', page, re.S)
        time.sleep(1)
    seen, out = set(), []
    for u in urls:
        u = html.unescape(u)
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def city_dates(page):
    out = []
    for li in re.findall(r"<li class=\"multi-date-item\"([^>]*)>", page):
        a = dict(re.findall(r"data-([a-z-]+)='([^']*)'", li))
        if not (a.get("start-year") and a.get("start-hour")):
            continue  # no start time given: cannot confirm
        s = D.datetime(int(a["start-year"]), int(a["start-month"]), int(a["start-day"]), int(a["start-hour"]), int(a.get("start-mins") or 0))
        e = None
        if a.get("end-hour"):
            ey, em, ed = (a.get("end-year") or a["start-year"]), (a.get("end-month") or a["start-month"]), (a.get("end-day") or a["start-day"])
            e = D.datetime(int(ey), int(em), int(ed), int(a["end-hour"]), int(a.get("end-mins") or 0))
            if e <= s:
                e = None
        out.append((s, e))
    return out


def city_event(url, page, places):
    g = lambda p: (lambda m: m.group(1) if m else "")(re.search(p, page, re.S))
    title = clean(g(r"<h1 class='oc-page-title[^']*'>(.*?)</h1>"))
    body = g(r"<p class=\"event-date\">.*?</p>(.*?)<div class=\"clearfix\">")
    loc = g(r'<h3 class="sub-title">Location</h3>\s*<p>(.*?)<a ')
    loc = clean(loc).strip(" ,")
    ll = re.search(r'gmap-latlong">\s*([-\d.]+),\s*([-\d.]+)', page)
    cost = clean(g(r'<p class="side-box-cost">(.*?)</p>'))
    tags = [clean(x) for x in re.findall(r"<a [^>]*>([^<]+)</a>", (re.findall(r'categories-list.*?</ul>', page, re.S) or [""])[0])]
    dates = city_dates(page)
    if not title or not loc or not dates:
        return None, ("no place" if not loc else "no date or time" if not dates else "no title")
    lat, lon = (float(ll.group(1)), float(ll.group(2))) if ll else (None, None)
    place, addr = (loc.split(",", 1) + [""])[:2] if not re.match(r"\d", loc) else ("", loc)
    nb, how = places.place(lon, lat, loc, title)
    desc = short(body)
    free = bool(re.fullmatch(r"(?i)free\.?( admission| entry| event)?", cost)) or bool(re.search(r"(?i)\bfree (admission|entry|event|and open to the public)\b|\bis free\b", clean(body)))
    return {
        "src": "city", "url": url, "title": title, "desc": desc, "tags": tags,
        "types": types_for(title, clean(body), tags), "free": free, "price": cost if cost and not free else ("" if not free else "Free"),
        "place": clean(place).strip(" ,"), "addr": clean(addr).strip(" ,"), "lat": lat, "lon": lon,
        "nb": nb, "nbHow": how, "access": access_notes(body), "reg": "", "dates": dates,
    }, None


def city(places, now, horizon, log):
    rp = city_robots()
    out = []
    for url in city_list():
        if not rp.can_fetch(UA, url):
            log["city_robots"] = log.get("city_robots", 0) + 1
            continue
        try:
            page = fetch(url)
        except Exception as ex:
            log.setdefault("city_errors", []).append(f"{url}: {ex}")
            continue
        ev, why = city_event(url, page, places)
        time.sleep(1)
        if not ev:
            log.setdefault("city_left_out", []).append(f"{url} ({why})")
            continue
        out.append(ev)
    return out


# ---------- 2. Orange County Library System ----------
OCLS_KEEP_AUD = {"Families", "All Ages", "Kids", "Preschoolers", "Toddlers", "Babies"}
OCLS_KEEP_CAT = {"Music, Movies, Live Performances", "General Events", "Authors, Books, Writing", "History, Culture, Genealogy",
                 "Cooking & Food", "Community & Citizenship", "Storytime", "Arts & Crafting", "Animals & Pets"}
OCLS_DROP_CAT = {"Private - Community Event", "Private - Internal Event", "Private - Offsite", "Melrose Studio Reservation",
                 "Live Online Class", "Board Meetings"}


def ocls_terms(tax):
    return {x["id"]: clean(x["name"]) for x in json.loads(fetch(f"{OCLS_API}/{tax}?per_page=100&_fields=id,name"))}


def ocls_branches(places):
    out = {}
    for x in json.loads(fetch(f"{OCLS_API}/location_page?per_page=50&_fields=id,title,link")):
        page = fetch(x["link"])
        text = clean(re.sub(r"(?s)<(script|style).*?</\1>", " ", page))
        name = clean(x["title"]["rendered"])
        m = re.search(re.escape(name) + r"\s+(\d[^|]{4,80}?,\s*([A-Za-z .]+),\s*FL\s*\d{5})", text)
        addr, cityname = (m.group(1).strip(), m.group(2).strip()) if m else ("", "")
        nb, how = places.place(addr=addr) if addr else (None, None)
        out[name] = {"addr": addr, "city": cityname, "nb": nb, "nbHow": how, "url": x["link"]}
        time.sleep(1)
    return out


def ocls(places, now, horizon, log):
    cats, auds, kinds = ocls_terms("event_category"), ocls_terms("event_audience"), ocls_terms("event_type")
    branches = ocls_branches(places)
    log["ocls_branches"] = {k: v for k, v in branches.items()}
    fields = "id,link,title,excerpt,event_category,event_audience,event_type,acf"
    out, page, pages = [], 1, 1
    while page <= pages:
        req = web.open(f"{OCLS_API}/classes_events?per_page=100&page={page}&_fields={fields}", timeout=90)
        pages = int(req.headers.get("X-WP-TotalPages", "1"))
        batch = json.loads(req.read().decode("utf-8"))
        page += 1
        time.sleep(1)
        for x in batch:
            a = x.get("acf") or {}
            c = {cats.get(i, "") for i in x.get("event_category") or []}
            au = {auds.get(i, "") for i in x.get("event_audience") or []}
            k = {kinds.get(i, "") for i in x.get("event_type") or []}
            title = clean(x["title"]["rendered"])
            desc = clean(x["excerpt"]["rendered"])
            try:
                s = D.datetime.strptime(a.get("eventStart", ""), "%Y-%m-%d %H:%M:%S")
            except ValueError:
                continue
            e = None
            try:
                e = D.datetime.strptime(a.get("eventEnd", ""), "%Y-%m-%d %H:%M:%S")
            except ValueError:
                pass
            if (e or s) < now or s > horizon:
                continue
            if a.get("privateEvent") or c & OCLS_DROP_CAT or "Virtual" in k or "In Person" not in k:
                continue
            if re.search(r"(?i)\bcancel+ed\b|\bpostponed\b", " ".join([title, a.get("subTitle") or "", desc])):
                continue
            if not (au & OCLS_KEEP_AUD or c & OCLS_KEEP_CAT):
                continue
            br = branches.get(clean(a.get("locationName") or ""))
            if not br or not br["addr"]:
                continue  # place cannot be confirmed
            if br["city"].lower() != "orlando" or not br["nb"]:
                continue  # branch is outside the city's 125 neighborhoods
            extra = ["family"] if au & {"Families", "Kids", "Preschoolers", "Toddlers", "Babies"} or "Storytime" in c else []
            out.append({
                "src": "ocls", "url": x["link"], "title": title, "desc": short(desc), "tags": sorted(c | au),
                "types": types_for(title, desc, (), extra), "free": bool(re.search(r"(?i)\bfree\b(?! ?(graphic|app|software|tool|design))", desc) and not re.search(r"(?i)\$\d", desc)),
                "price": "", "place": clean(a.get("locationName")), "room": clean(a.get("roomName")), "addr": br["addr"],
                "lat": None, "lon": None, "nb": br["nb"], "nbHow": br["nbHow"], "access": access_notes(desc),
                "reg": "required" if a.get("registration") else "", "dates": [(s, e)],
            })
    # a program that repeats at the same branch becomes one event with several dates
    grouped = {}
    for ev in out:
        k = (norm_title(ev["title"]), ev["place"], ev["room"])
        if k in grouped:
            grouped[k]["dates"] += ev["dates"]
            if ev["reg"]:
                grouped[k]["reg"] = "required"
        else:
            grouped[k] = ev
    return list(grouped.values())


# ---------- combine ----------
def norm_title(s):
    return re.sub(r"[^a-z0-9]", "", fold(re.sub(r"\b20\d\d\b", "", s)))


def closures_index():
    try:
        raw = open(f"{DASH}/closures.js", encoding="utf-8").read()
        return json.loads(raw[raw.index("{"):raw.rstrip().rstrip(";").rindex("}") + 1])["items"]
    except Exception:
        return []


def closure_for(ev, closures):
    """Link to the dashboard's Street closures tab when the city lists a special-event closure for the same event."""
    stop = {"orlando", "annual", "event", "holiday", "holidays", "city", "park", "downtown", "with", "from", "presented"}
    words = {w for w in re.findall(r"[a-z]{4,}", fold(ev["title"])) if w not in stop}
    if not words or not ev["nb"]:
        return None
    days = {s.date().isoformat() for s, e in ev["dates"]}
    for c in closures:
        if c.get("kind") != "event" or ev["nb"] not in (c.get("nbs") or []):
            continue
        cw = {w for w in re.findall(r"[a-z]{4,}", fold(c.get("title", ""))) if w not in stop}
        need = min(2, len(words), len(cw)) or 1
        if (c.get("start") or "")[:10] in days and len(words & cw) >= need:
            return c.get("id")
    return None


def main():
    sys.stdout.reconfigure(line_buffering=True)
    now = now_orlando()
    horizon = now + D.timedelta(days=DAYS_AHEAD)
    places = Places()
    log, checked = {}, {}
    raw = []
    for key, fn in (("city", city), ("ocls", ocls)):
        try:
            got = fn(places, now, horizon, log)
            raw += got
            checked[key] = now.strftime("%Y-%m-%dT%H:%M")
            print(f"{key}: {len(got)} events read")
        except Exception as ex:  # one source failing should not wipe the others
            print(f"{key}: FAILED ({ex}); keeping the other sources", file=sys.stderr)
            log[f"{key}_failed"] = str(ex)

    # keep only upcoming dates within the window
    items = []
    for ev in raw:
        ds = sorted({(s, e) for s, e in ev["dates"] if (e or s) >= now and s <= horizon}, key=lambda d: d[0])[:MAX_DATES]
        if not ds:
            continue
        ev["dates"] = ds
        items.append(ev)

    # remove duplicates: same title, same first date, same neighborhood (or same address)
    seen, uniq = {}, []
    for ev in items:
        k = (norm_title(ev["title"]), ev["dates"][0][0].date(), ev["nb"] or ev["addr"])
        if k in seen:
            seen[k].setdefault("also", []).append({"src": ev["src"], "url": ev["url"]})
            continue
        seen[k] = ev
        uniq.append(ev)

    closures = closures_index()
    out = []
    for ev in sorted(uniq, key=lambda e: (e["dates"][0][0], e["title"])):
        cl = closure_for(ev, closures)
        out.append({k: v for k, v in {
            "src": ev["src"], "url": ev["url"], "title": ev["title"], "desc": ev["desc"],
            "types": ev["types"], "free": ev["free"], "price": ev["price"],
            "place": ev["place"], "room": ev.get("room", ""), "addr": ev["addr"], "nb": ev["nb"], "nbHow": ev["nbHow"],
            "access": ev["access"], "reg": ev["reg"], "closure": cl, "also": ev.get("also"),
            "dates": [[s.strftime("%Y-%m-%dT%H:%M"), e.strftime("%Y-%m-%dT%H:%M") if e else None] for s, e in ev["dates"]],
        }.items() if v not in (None, "", [], False)})
    for n, ev in enumerate(out):
        ev["id"] = f"ev{n + 1}"

    try:  # keep the last good copy of a source that failed today
        old = open("events.js", encoding="utf-8").read()
        old = json.loads(old[old.index("{"):old.rstrip().rstrip(";").rindex("}") + 1])
    except Exception:
        old = None
    sources = {
        "city": {"name": "City of Orlando events calendar", "url": CITY, "terms": CITY_TERMS},
        "ocls": {"name": "Orange County Library System", "url": OCLS_LIST, "terms": OCLS_TERMS},
    }
    for key in sources:
        if key in checked:
            sources[key]["checked"] = checked[key]
        elif old:
            sources[key]["checked"] = old["sources"].get(key, {}).get("checked")
            keep = [e for e in old["items"] if e["src"] == key and (e["dates"][-1][1] or e["dates"][-1][0]) >= now.strftime("%Y-%m-%dT%H:%M")]
            out += keep
            print(f"{key}: kept {len(keep)} events from the last good download")
    data = {"updated": now.strftime("%Y-%m-%dT%H:%M"), "tz": "America/New_York", "daysAhead": DAYS_AHEAD,
            "neighborhoods": places.names, "sources": sources, "items": out}
    with open("events.js", "w", encoding="utf-8") as fh:
        fh.write("/* Generated by tools/build_events.py from the City of Orlando events calendar and the Orange County Library System. */\n")
        fh.write("window.ORL_EVENTS=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
    with open("tools/last_run.json", "w", encoding="utf-8") as fh:
        json.dump(log, fh, ensure_ascii=False, indent=1, default=str)
    placed = sum(1 for e in out if e.get("nb"))
    print(f"{len(out)} events ({placed} placed in a neighborhood, {len(out) - placed} elsewhere in Orlando) -> events.js")
    print("Left out and why: tools/last_run.json")


if __name__ == "__main__":
    sys.exit(main())
