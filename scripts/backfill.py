#!/usr/bin/env python3
"""
Historical backfill for the Tier 2 backtest. Runs in GitHub Actions (the
sandbox and Vercel can't do long scrapes; GitHub runners can reach the sources).

  PART=news    Google News RSS, one query x one week at a time, for the
               engine's own sector queries plus a few broad ones.
               -> data/backfill/news/<YYYY-MM-DD>.jsonl.gz   (one file per week)
  PART=prices  Yahoo daily OHLC + adjusted close for every Indian company in
               the universe, plus Nifty 50 / Nifty 500.
               -> data/backfill/prices/<SYMBOL>.json
  PART=bhav    Official NSE end-of-day bhavcopy for every weekday since BHAV_FROM,
               plus NSE index closes. Used as the price source for the event
               study (Yahoo answers GitHub runners with 429) and to audit Yahoo.
               -> data/backfill/bhav/<YYYYMMDD>.csv.gz, idx_<YYYYMMDD>.csv.gz

Look-ahead caveat, written down on purpose: headlines found today for a past
week are the ones Google still indexes now. Stories that were deleted or
re-dated are missing, and pubDate is Google's, not the moment a trader saw it.
"""
import argparse, datetime as dt, gzip, io, json, os, re, sys, time, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


def get(url, attempts=4, headers=None):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:
            last = e
            code = getattr(e, "code", None)
            if code == 404:
                return None
            time.sleep(5 * (i + 1) * (3 if code == 429 else 1))
    print(f"  give up {url[:120]}: {last}", file=sys.stderr)
    return None


def sector_queries(sources_ts):
    src = open(sources_ts, encoding="utf-8").read()
    block = src[src.index("const SECTOR_QUERIES"):src.index("export const SECTOR_FEEDS")]
    out = []
    for m in re.finditer(r'sector:\s*"([^"]+)",\s*queries:\s*\[(.*?)\]', block, re.S):
        for q in re.findall(r'"([^"]+)"', m.group(2)):
            out.append((m.group(1), q))
    return out


BROAD = [("Broad", q) for q in [
    "bags order crore", "wins order worth crore", "secures contract crore shares",
    "shares surge order win", "acquires stake crore", "to acquire company India crore",
    "stake sale block deal shares", "promoter sells stake", "QIP raises crore",
    "capacity expansion crore investment", "board approves fund raising",
    "USFDA warning letter shares", "order cancelled contract terminated India",
    "Q2 results profit crore", "NSE listed company announces",
]]


def news(out, weeks, end):
    queries = sector_queries("src/nlp/sources.ts") + BROAD
    root = os.path.join(out, "data", "backfill", "news")
    os.makedirs(root, exist_ok=True)
    total = 0
    for w in range(weeks):
        hi = end - dt.timedelta(days=7 * w)
        lo = hi - dt.timedelta(days=7)
        path = os.path.join(root, lo.isoformat() + ".jsonl.gz")
        if os.path.exists(path):
            continue
        rows, saturated = {}, 0
        for sector, q in queries:
            full = f"{q} after:{lo.isoformat()} before:{hi.isoformat()}"
            url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
                {"q": full, "hl": "en-IN", "gl": "IN", "ceid": "IN:en"})
            body = get(url)
            time.sleep(1.2)
            if not body:
                continue
            try:
                items = ET.fromstring(body).findall("./channel/item")
            except ET.ParseError:
                continue
            if len(items) >= 95:
                saturated += 1
            for it in items:
                title = (it.findtext("title") or "").strip()
                src_el = it.find("source")
                source = src_el.text.strip() if src_el is not None and src_el.text else ""
                if source and title.endswith(" - " + source):
                    title = title[: -len(source) - 3]
                key = title.lower()
                if key in rows:
                    continue
                rows[key] = {"title": title, "source": source, "url": it.findtext("link"),
                             "publishedAt": it.findtext("pubDate"), "sector": sector, "query": q}
        with gzip.open(path, "wt", encoding="utf-8") as f:
            for r in rows.values():
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        total += len(rows)
        print(f"week {lo}: {len(rows)} headlines, {saturated}/{len(queries)} queries hit the 100 cap", flush=True)
    print(f"done: {total} headlines")


def prices(out, rng):
    rows = json.load(open("src/nlp/eval/fixtures/universe.json"))
    syms = [r[0] for r in rows if r[3] == "IN"] + ["^NSEI", "^CRSLDX", "^BSESN"]
    root = os.path.join(out, "data", "backfill", "prices")
    os.makedirs(root, exist_ok=True)
    ok = 0
    for i, s in enumerate(syms):
        path = os.path.join(root, s.replace("^", "_") + ".json")
        if os.path.exists(path):
            ok += 1
            continue
        url = f"https://query2.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?range={rng}&interval=1d&events=div%2Csplits"
        body = get(url)
        time.sleep(0.35)
        if not body:
            continue
        try:
            res = json.loads(body)["chart"]["result"][0]
            q = res["indicators"]["quote"][0]
            adj = (res["indicators"].get("adjclose") or [{}])[0].get("adjclose")
            rec = {"symbol": s, "t": res.get("timestamp", []), "o": q.get("open"), "h": q.get("high"),
                   "l": q.get("low"), "c": q.get("close"), "v": q.get("volume"), "adj": adj,
                   "events": res.get("events", {})}
        except Exception:
            continue
        with open(path, "w") as f:
            json.dump(rec, f, separators=(",", ":"))
        ok += 1
        if i % 200 == 0:
            print(f"{i}/{len(syms)}", flush=True)
    print(f"prices: {ok}/{len(syms)} symbols")


def bhav(out, dates):
    root = os.path.join(out, "data", "backfill", "bhav")
    os.makedirs(root, exist_ok=True)
    h = {"Referer": "https://www.nseindia.com/", "Accept": "*/*"}
    for d in dates:
        ymd = d.strftime("%Y%m%d")
        if os.path.exists(os.path.join(root, ymd + ".csv.gz")):
            continue
        url = f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{ymd}_F_0000.csv.zip"
        body = get(url, headers=h)
        if not body:
            print(f"{ymd}: unavailable")
            continue
        try:
            z = zipfile.ZipFile(io.BytesIO(body))
            csv = z.read(z.namelist()[0])
        except Exception as e:
            print(f"{ymd}: bad zip {e}")
            continue
        with gzip.open(os.path.join(root, ymd + ".csv.gz"), "wb") as f:
            f.write(csv)
        print(f"{ymd}: {len(csv)} bytes")
        time.sleep(1)
    # NSE index closes (Nifty 50, Nifty 500...) for the benchmark
    for d in dates:
        path = os.path.join(root, "idx_" + d.strftime("%Y%m%d") + ".csv.gz")
        if os.path.exists(path):
            continue
        body = get(f"https://nsearchives.nseindia.com/content/indices/ind_close_all_{d.strftime('%d%m%Y')}.csv", headers=h)
        if body:
            with gzip.open(path, "wb") as f:
                f.write(body)
        time.sleep(0.5)


def yahoo_audit(out, n=200, seed=20261128):
    """The bars the app shows, fetched through the app itself (Vercel can reach
    Yahoo; GitHub runners can't), for a seeded random sample of stocks."""
    import random
    rows = json.load(open("src/nlp/eval/fixtures/universe.json"))
    ind = sorted(r[0] for r in rows if r[3] == "IN")
    core = [r[0] for r in rows if r[3] == "IN" and r[4]]
    pick = sorted(set(random.Random(seed).sample(ind, n - 40) + core[:40]))
    base = os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app").rstrip("/")
    root = os.path.join(out, "data", "backfill", "yahoo")
    os.makedirs(root, exist_ok=True)
    got = 0
    for i in range(0, len(pick), 20):
        batch = pick[i:i + 20]
        body = get(f"{base}/api/audit?kind=prices&range=1y&symbols={','.join(batch)}")
        if not body:
            continue
        bars = json.loads(body)["data"]["bars"]
        for s, b in bars.items():
            if b:
                json.dump(b, open(os.path.join(root, s + ".json"), "w"), separators=(",", ":"))
                got += 1
        time.sleep(2)
    print(f"yahoo audit: {got}/{len(pick)} symbols")


def history(out, per_call=10):
    """5y daily bars + raw dated fundamentals for every Indian company, through
    the app (Vercel reaches Yahoo, runners don't). Resumable: existing files skip."""
    rows = json.load(open("src/nlp/eval/fixtures/universe.json"))
    syms = sorted(r[0] for r in rows if r[3] == "IN" and r[0].endswith(".NS"))
    base = os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app").rstrip("/")
    root = os.path.join(out, "data", "backfill", "history")
    os.makedirs(root, exist_ok=True)
    refresh = os.environ.get("HISTORY_REFRESH") == "1"   # monthly run: fetch everything again
    todo = syms if refresh else [s for s in syms if not os.path.exists(os.path.join(root, s + ".json.gz"))]
    print(f"history: {len(todo)} of {len(syms)} to fetch", flush=True)
    got = empty = 0
    started = time.time()
    for i in range(0, len(todo), per_call):
        if time.time() - started > 150 * 60:      # leave time to commit
            print("time budget reached; rerun to resume"); break
        batch = todo[i:i + per_call]
        body = get(f"{base}/api/audit?kind=history&symbols={','.join(batch)}")
        time.sleep(2.5)
        if not body:
            continue
        try:
            hist = json.loads(body)["data"]["history"]
        except Exception:
            continue
        for s, h in hist.items():
            if not h.get("bars"):
                empty += 1
                continue
            with gzip.open(os.path.join(root, s + ".json.gz"), "wt") as f:
                json.dump(h, f, separators=(",", ":"))
            got += 1
        if (i // per_call) % 20 == 0:
            print(f"{i + len(batch)}/{len(todo)} fetched={got} empty={empty}", flush=True)
    print(f"history: saved {got}, empty {empty}")


def nse_probe(out):
    """Can a runner reach NSE's financial-results index and the XBRL files?"""
    import http.cookiejar
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    hdr = {"User-Agent": UA, "Accept": "application/json,text/html,*/*", "Accept-Language": "en-US,en;q=0.9",
           "Referer": "https://www.nseindia.com/companies-listing/corporate-filings-financial-results"}
    root = os.path.join(out, "data", "backfill", "nseprobe")
    os.makedirs(root, exist_ok=True)
    def fetch(url):
        try:
            with op.open(urllib.request.Request(url, headers=hdr), timeout=40) as r:
                return r.status, r.read()
        except Exception as e:
            return getattr(e, "code", str(e)), b""
    print("home", fetch("https://www.nseindia.com/")[0])
    print("page", fetch("https://www.nseindia.com/companies-listing/corporate-filings-financial-results")[0])
    # Integrated filings (2025 onward): try likely endpoints, report sizes.
    for u in ["https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol=HDFCBANK",
              "https://www.nseindia.com/api/integrated-filing-results?symbol=HDFCBANK&type=Integrated%20Filing-%20Financials",
              "https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol=HDFCBANK&type=Integrated%20Filing-%20Financials&period=Quarterly",
              "https://www.nseindia.com/api/corporates-integrated-filing?index=equities&symbol=HDFCBANK",
              "https://www.nseindia.com/api/integrated-filing?index=equities&symbol=HDFCBANK",
              "https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol=HDFCBANK&period=Annual&from_date=01-01-2025&to_date=29-11-2026",
              "https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=HDFCBANK&subject=Integrated%20Filing"]:
        st_, body = fetch(u)
        print("IF", st_, len(body), u[30:], body[:400])
        if body and st_ == 200:
            open(os.path.join(root, "if_" + str(abs(hash(u)) % 10**6) + ".json"), "wb").write(body)
        time.sleep(1)
    for sym in []:
        for period in ["Annual", "Quarterly"]:
            st_, body = fetch(f"https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol={sym}&period={period}")
            print(sym, period, st_, len(body), body[:300])
            if body:
                open(os.path.join(root, f"{sym}_{period}.json"), "wb").write(body)
                try:
                    items = json.loads(body)
                    for it in (items if isinstance(items, list) else items.get("data", []))[:2]:
                        x = it.get("xbrl") or it.get("xbrlFile") or ""
                        print("  item", {k: it.get(k) for k in list(it)[:14]})
                        if x and x.startswith("http"):
                            s2, b2 = fetch(x)
                            print("  xbrl", s2, len(b2), b2[:200])
                            if b2:
                                open(os.path.join(root, os.path.basename(x)), "wb").write(b2)
                except Exception as e:
                    print("  parse", e)
        time.sleep(1)


# --------------------------------------------------------------------------
# NSE official financial results (XBRL), the second source for fundamentals.

def _nse_session():
    import http.cookiejar
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    hdr = {"User-Agent": UA, "Accept": "application/json,text/html,*/*", "Accept-Language": "en-US,en;q=0.9",
           "Referer": "https://www.nseindia.com/companies-listing/corporate-filings-financial-results"}

    def fetch(url, tries=3):
        for i in range(tries):
            try:
                with op.open(urllib.request.Request(url, headers=hdr), timeout=40) as r:
                    return r.read()
            except Exception as e:
                code = getattr(e, "code", None)
                if code == 404:
                    return None
                if code in (401, 403):   # cookie expired: refresh from the listing page
                    try:
                        op.open(urllib.request.Request(hdr["Referer"], headers=hdr), timeout=40).read()
                    except Exception:
                        pass
                time.sleep(3 * (i + 1))
        return None

    fetch(hdr["Referer"])
    return fetch


def parse_xbrl(body):
    """Numeric facts in a results XBRL for contexts without dimensions (the
    company-level figures), keyed by tag then by context id, plus each
    context's period. Context ids matter: filers often give the quarter
    ("OneD") and the year-to-date ("FourD") the same dates, and only the id
    tells them apart (One = this quarter, Two = previous quarter, Three = same
    quarter last year, Four = this year to date, Five = last year to date;
    ...I = balance-sheet instants)."""
    import xml.etree.ElementTree as ET
    root = ET.fromstring(body)
    ns_x = "{http://www.xbrl.org/2003/instance}"
    ctx = {}
    for c in root.iter(ns_x + "context"):
        if c.find(f"{ns_x}entity/{ns_x}segment") is not None or c.find(f"{ns_x}scenario") is not None:
            continue
        per = c.find(ns_x + "period")
        inst = per.find(ns_x + "instant")
        if inst is not None:
            ctx[c.get("id")] = inst.text.strip()
        else:
            ctx[c.get("id")] = per.find(ns_x + "startDate").text.strip() + ":" + per.find(ns_x + "endDate").text.strip()
    facts = {}
    for el in root:
        cref = el.get("contextRef")
        if cref not in ctx or el.text is None:
            continue
        try:
            v = float(el.text.strip())
        except ValueError:
            continue
        facts.setdefault(el.tag.split("}")[-1], {})[cref] = v
    return {"ctx": ctx, "facts": facts}


def nsefin(out):
    """For every NSE stock in the universe: the annual results (FY2014 on, one
    per year, consolidated if filed, else standalone) and every integrated
    financial filing since 2025, parsed to facts. Keeps the exact broadcast
    time of each filing, which is what point-in-time tests need.
    Resumable; NSEFIN_LIMIT=n restricts to the first n symbols (testing)."""
    rows = json.load(open("src/nlp/eval/fixtures/universe.json"))
    syms = sorted(r[0][:-3] for r in rows if r[3] == "IN" and r[0].endswith(".NS"))
    lim = int(os.environ.get("NSEFIN_LIMIT", "0") or 0)
    only = os.environ.get("NSEFIN_SYMBOLS")
    if only:
        syms = [s for s in only.split(",") if s]
    elif lim:
        syms = syms[:lim]
    root = os.path.join(out, "data", "backfill", "nsefin")
    os.makedirs(root, exist_ok=True)
    fetch = _nse_session()
    started, done, files = time.time(), 0, 0
    today = dt.date.today().strftime("%d-%m-%Y")
    for sym in syms:
        path = os.path.join(root, sym + ".json.gz")
        incremental = os.environ.get("NSEFIN_INCREMENTAL") == "1"
        if os.path.exists(path) and not only and not incremental:
            continue
        existing = {}
        if incremental and os.path.exists(path):
            try:
                existing = {f["url"]: f for f in json.load(gzip.open(path, "rt"))["filings"]}
            except Exception:
                existing = {}
        if time.time() - started > 150 * 60:
            print("time budget reached; rerun to resume"); break
        q = urllib.parse.quote(sym)
        legacy = fetch(f"https://www.nseindia.com/api/corporates-financial-results?index=equities&symbol={q}&period=Annual") or b"[]"
        integ = fetch(f"https://www.nseindia.com/api/integrated-filing-results?index=equities&symbol={q}"
                      f"&type=Integrated%20Filing-%20Financials&from_date=01-01-2025&to_date={today}") or b"{}"
        time.sleep(0.6)
        try:
            legacy = json.loads(legacy)
            integ = json.loads(integ)
            integ = integ.get("data", []) if isinstance(integ, dict) else integ
        except Exception:
            continue
        picks = {}
        for it in legacy if isinstance(legacy, list) else []:
            to = it.get("toDate") or ""
            if not it.get("xbrl", "").startswith("http") or len(to) < 11 or int(to[-4:]) < 2014:
                continue
            key = ("legacy", to)
            cons = it.get("consolidated") == "Consolidated"
            if key not in picks or (cons and not picks[key]["consolidated"]):
                picks[key] = {"source": "legacy", "periodEnd": to, "from": it.get("fromDate"), "consolidated": cons,
                              "audited": it.get("audited"), "broadcast": it.get("broadCastDate"), "url": it["xbrl"], "indAs": it.get("indAs")}
        for it in integ:
            if not (it.get("xbrl") or "").startswith("http"):
                continue
            key = ("integrated", it.get("qe_Date"))
            cons = it.get("consolidated") == "Consolidated"
            if key not in picks or (cons and not picks[key]["consolidated"]):
                picks[key] = {"source": "integrated", "periodEnd": it.get("qe_Date"), "from": None, "consolidated": cons,
                              "audited": it.get("audited"), "broadcast": it.get("broadcast_Date"), "url": it["xbrl"]}
        filings = []
        new = 0
        for f in picks.values():
            if f["url"] in existing and "facts" in existing[f["url"]]:
                filings.append(existing[f["url"]])   # already parsed
                continue
            new += 1
            body = fetch(f["url"])
            time.sleep(0.35)
            if not body:
                continue
            try:
                f["facts"] = parse_xbrl(body)
            except Exception as e:
                f["error"] = str(e)[:120]
            filings.append(f)
            files += 1
        if incremental and existing and new == 0:
            done += 1
            continue
        with gzip.open(path, "wt", encoding="utf-8") as fh:
            json.dump({"symbol": sym, "fetched": today, "filings": filings}, fh, separators=(",", ":"))
        done += 1
        if done % 25 == 0:
            print(f"{done} symbols, {files} filings, {int(time.time() - started)}s", flush=True)
    remaining = [] if os.environ.get("NSEFIN_INCREMENTAL") == "1" else \
        [s for s in syms if not os.path.exists(os.path.join(root, s + ".json.gz"))]
    print(f"nsefin: {done} symbols, {files} filings; {len(remaining)} still to fetch")
    if remaining and not only:
        open("NSEFIN_CONTINUE", "w").write(str(len(remaining)))


def nseindustry(out):
    """NSE's own four-level industry classification (macro / sector / industry /
    basic industry) for every listed equity. The Nifty 500 list carries the
    sector level; the other ~2,100 stocks had none, which left them out of
    sector-relative value. Writes data/portfolio/industries.json.
    NSEFIN_SYMBOLS=A,B restricts to those symbols (testing; prints, no write)."""
    rows = json.load(open("src/nlp/eval/fixtures/universe.json"))
    syms = sorted(r[0][:-3] for r in rows if r[3] == "IN" and r[0].endswith(".NS"))
    only = os.environ.get("NSEFIN_SYMBOLS")
    if only:
        syms = [x for x in only.split(",") if x]
    import http.cookiejar
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    base_hdr = {"User-Agent": UA, "Accept": "application/json,text/html,*/*", "Accept-Language": "en-US,en;q=0.9"}

    def raw(url, referer=None):
        h = dict(base_hdr)
        if referer:
            h["Referer"] = referer
        try:
            with op.open(urllib.request.Request(url, headers=h), timeout=40) as r:
                return r.status, r.read()
        except Exception as e:
            return getattr(e, "code", str(e)), b""

    print("home", raw("https://www.nseindia.com/")[0], "quote page", raw("https://www.nseindia.com/get-quotes/equity?symbol=SBIN")[0])
    def fetch(url, tries=3):
        sym_ = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("symbol", [""])[0]
        page = f"https://www.nseindia.com/get-quotes/equity?symbol={sym_}"
        for i in range(tries):
            st_, b = raw(url, page)
            if st_ == 200 and b:
                return b
            if st_ in (401, 403):
                raw("https://www.nseindia.com/"); raw(page)
            time.sleep(2 * (i + 1))
        return None
    path = os.path.join(out, "data", "portfolio", "industries.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    result = {}
    if os.path.exists(path) and not only:
        try:
            result = json.load(open(path)).get("symbols", {})
        except Exception:
            result = {}
    started, miss = time.time(), 0
    for i, sym in enumerate(syms):
        if f"{sym}.NS" in result and not only:
            continue
        if time.time() - started > 150 * 60:
            print("time budget reached; rerun to resume"); break
        found = {}

        def walk(o):
            if isinstance(o, dict):
                for k, v in o.items():
                    if k in ("macro", "sector", "industryInfo", "basicIndustry") and isinstance(v, str) and k not in found:
                        found[k] = v.strip()
                    else:
                        walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        for series in ("EQ", "BE", "SM", "ST", "BZ"):   # SME and trade-to-trade stocks
            body = fetch("https://www.nseindia.com/api/NextApi/apiClient/GetQuoteApi?functionName=getSymbolData"
                         f"&marketType=N&series={series}&symbol={urllib.parse.quote(sym)}")
            try:
                walk(json.loads(body) if body else {})
            except Exception:
                pass
            if any(found.values()):
                break
        levels = [found.get(k, "") for k in ("macro", "sector", "industryInfo", "basicIndustry")]
        if only:
            print(sym, levels)
        if any(levels):
            result[f"{sym}.NS"] = levels
        else:
            miss += 1
        if i % 200 == 0:
            print(f"{i}/{len(syms)} classified {len(result)} missing {miss}", flush=True)
        time.sleep(0.25)
    if only:
        return
    # A few filers come back in capitals ("AUTOMOBILE", "TEXTILES"); map them onto
    # the title-case names everyone else uses, so a sector is one bucket.
    names = {v[1] for v in result.values() if v[1] and not v[1].isupper()}
    for v in result.values():
        if v[1].isupper():
            hit = [n for n in names if n.lower().startswith(v[1].lower())]
            if hit:
                v[1] = min(hit, key=len)
    json.dump({"generatedAt": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
               "source": "NSE getSymbolData industry classification",
               "levels": ["macro", "sector", "industry", "basicIndustry"],
               "symbols": dict(sorted(result.items()))}, open(path, "w"), separators=(",", ":"))
    print("wrote", len(result), "classifications;", miss, "missing")


def smelist(out):
    """NSE Emerge (SME) listings -> data/portfolio/sme.json [[symbol.NS, name], ...]."""
    import csv as _csv
    body = None
    for url in ("https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv",
                "https://archives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"):
        body = get(url, headers={"Referer": "https://www.nseindia.com/", "Accept": "*/*"})
        if body:
            break
    if not body:
        print("SME list unavailable"); return
    rows = list(_csv.DictReader(io.StringIO(body.decode("utf-8", "replace"))))
    print("columns:", list(rows[0].keys()) if rows else None)
    key = lambda r, *names: next((r[k] for k in r if k and k.strip().upper() in names), "")
    sme = [[key(r, "SYMBOL").strip() + ".NS", key(r, "NAME OF COMPANY", "NAME_OF_COMPANY").strip()] for r in rows]
    sme = [x for x in sme if x[0] != ".NS" and x[1]]
    path = os.path.join(out, "data", "portfolio", "sme.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump({"generatedAt": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "NSE SME_EQUITY_L.csv",
               "companies": sme}, open(path, "w"), separators=(",", ":"))
    print("wrote", len(sme), "SME listings; e.g.", sme[:5])


def freshcheck(base):
    """Time a fresh Intel sweep (core feeds, then all) and the collector's audit route."""
    for p in ("/api/intel?fresh=1&depth=core", "/api/intel?fresh=1", "/api/audit?kind=collect"):
        t = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{base}{p}", headers={"User-Agent": UA}), timeout=120) as r:
                body = json.load(r)
            d = body.get("data", body)
            st = d.get("stats", {})
            print(f"FRESH {p} {round(time.time() - t, 1)}s elapsedMs={st.get('elapsedMs')} unique={st.get('uniqueHeadlines')} "
                  f"feeds={st.get('feedsOk')}/{st.get('feedsTried')} failures={[f.get('source') for f in st.get('failures', [])][:10]}")
        except Exception as e:
            print(f"FRESH {p} FAILED after {round(time.time() - t, 1)}s: {e}")


def nexusdump(base):
    """Each theme's headlines and the companies each one names (to check theme rings)."""
    with urllib.request.urlopen(urllib.request.Request(f"{base}/api/nexus", headers={"User-Agent": UA}), timeout=120) as r:
        d = json.load(r)
    d = d.get("data", d)
    for t in d["themes"]:
        print(f"NX THEME {t['label']} count={t['count']} ring={[c['symbol'] + ':' + str(c['mentions']) for c in t['companies']]}")
        for h in t["headlines"]:
            print(f"NX   [{len(h['companies'])}] {h['title'][:120]} | {','.join(h['companies'])[:160]}")


def timing(base):
    """Wall-clock time of the main API routes, three calls each (first is often cold)."""
    paths = ["/api/stock/HDFCBANK.NS", "/api/stock/AAPL", "/api/intel", "/api/market", "/api/nexus",
             "/api/quotes?symbols=RELIANCE.NS,TCS.NS,INFY.NS", "/api/search?q=tata"]
    for p in paths:
        times = []
        for _ in range(3):
            t = time.time()
            body = get(f"{base}{p}", attempts=1)
            times.append(round(time.time() - t, 2))
        print(f"TIME {p:45s}", times, "bytes", len(body or b""))
    t = time.time(); algocheck(base); print("TIME /api/algo (factor bot)", round(time.time() - t, 2))
    algocheck2(base)
    try:
        t = time.time()
        with urllib.request.urlopen(urllib.request.Request(f"{base}/api/intel", headers={"User-Agent": UA}), timeout=120) as r:
            r.read()
            print("INTEL headers", round(time.time() - t, 2), "s |", r.headers.get("x-intel-source"),
                  "| x-vercel-cache", r.headers.get("x-vercel-cache"), "| age", r.headers.get("age"))
    except Exception as e:
        print("INTEL headers failed", e)


SWEEP = ("RELIANCE.NS TCS.NS HDFCBANK.NS INFY.NS ICICIBANK.NS SBIN.NS BHARTIARTL.NS ITC.NS LT.NS HINDUNILVR.NS "
         "BAJFINANCE.NS KOTAKBANK.NS AXISBANK.NS MARUTI.NS SUNPHARMA.NS TITAN.NS ASIANPAINT.NS NTPC.NS POWERGRID.NS ONGC.NS "
         "TATASTEEL.NS JSWSTEEL.NS ADANIENT.NS ADANIPORTS.NS ULTRACEMCO.NS WIPRO.NS HCLTECH.NS TECHM.NS M&M.NS TMPV.NS "
         "HAL.NS BEL.NS IRCTC.NS DMART.NS ETERNAL.NS PAYTM.NS NYKAA.NS POLYCAB.NS DIXON.NS KTKBANK.NS AAPL MSFT NVDA").split()


def stocksweep(base):
    """Pitch-readiness pass: every stock page's key numbers, plus anything that looks broken."""
    import urllib.parse as _up
    def num(x):
        return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None
    pick = [x.strip() for x in os.environ.get("NSEFIN_SYMBOLS", "").split(",") if x.strip()]
    for sym in (pick or SWEEP):
        t0 = time.time()
        raw = get(f"{base}/api/stock/{_up.quote(sym)}", attempts=2)
        dt_ = round(time.time() - t0, 1)
        if not raw:
            print(f"SW {sym:14s} NO RESPONSE ({dt_}s)"); continue
        txt = raw.decode("utf8", "replace") if isinstance(raw, bytes) else raw
        bad = [w for w in ("NaN", "Infinity", "undefined", "[object Object]") if w in txt]
        d = (json.loads(txt).get("data") or {})
        q = d.get("quote") or {}
        f = d.get("fundamentals") or {}
        comp = d.get("composite") or {}
        fp = d.get("factorProfile") or {}
        dcf = (d.get("dcf") or {}).get("result") or {}
        risk = d.get("risk") or {}
        price = num(q.get("price"))
        iv = num(dcf.get("intrinsicValue"))
        flags = []
        if not price: flags.append("no price")
        pe = num(f.get("peRatio") or f.get("pe"))
        if pe is not None and not (0 < pe < 400): flags.append(f"pe={pe}")
        if iv and price and not (0.1 < iv / price < 10): flags.append(f"dcf/price={iv/price:.2f}")
        beta = num(risk.get("beta"))
        if beta is not None and not (-1 < beta < 4): flags.append(f"beta={beta}")
        pcts = [x.get("percentile") for x in fp.get("factors", [])]
        if any(p is not None and not (0 <= p <= 100) for p in pcts): flags.append(f"percentiles={pcts}")
        if not (d.get("priceHistory") or []): flags.append("no history")
        if bad:
            flags.append("text:" + ",".join(bad))
            for w in bad:
                k = txt.find(w); print(f"   context {sym} {w}: ...{txt[max(0, k - 160):k + 60]}...")
        print(f"SW {sym:14s} {dt_:5.1f}s price {price} pe {pe and round(pe, 1)} score {num(comp.get('totalScore'))} {comp.get('signal')} factors {len(pcts)} "
              f"dcf {round(iv, 1) if iv else None} beta {beta} news {len(d.get('news') or [])} notes {len(d.get('notes') or [])} "
              f"class {(d.get('classification') or {}).get('sector')} | FLAGS {flags}")
        if pick:
            for h in ((d.get("news") or {}).get("headlines") or [])[:6]:
                print(f"   news {sym}: {h.get('title', '')[:110]}")
        if sym in ("RELIANCE.NS", "TMPV.NS", "AAPL"):
            print("   risk:", json.dumps(risk)[:300]); print("   fundamentals:", json.dumps(f)[:500]); print("   dcf:", json.dumps({k: v for k, v in dcf.items() if k != "projectedFCF"}))


def topstories(base, cutoff="2026-12-03T18:30:00Z", n=120):
    """Live stories published before the cutoff (heldout4 uses later news): one line each, for a misread audit."""
    d = (json.loads(get(f"{base}/api/intel?fresh=1", attempts=2) or "{}").get("data") or {})
    start = int(os.environ.get("TOP_FROM") or (os.environ.get("PART", "").removeprefix("topstories") or "0"))
    arts = [a for a in d.get("articles") or [] if (a.get("publishedAt") or "9") < cutoff][start:start + n]
    for i, a in enumerate(arts, start):
        ev = (a.get("event") or {}).get("label") if a.get("event") else None
        amt = (a.get("amount") or {}).get("raw") if a.get("amount") else None
        prim = ",".join(p["symbol"] for p in a.get("primary") or [])
        flags = ("R" if a.get("isRoundup") else "") + ("O" if a.get("isOpinion") else "")
        print(f"STORY {i:02d} {a['materiality']['score']:3d} [{flags:2s}] {ev} | {amt} | {prim} || {a['title'][:150]}")
        print(f"      -> {a.get('summary','')[:160]}")


def intelsize(base):
    """Where the /api/intel payload's bytes go: top-level keys, then article fields."""
    body = get(f"{base}/api/intel", attempts=2) or b"{}"
    d = (json.loads(body).get("data") or {})
    size = lambda x: len(json.dumps(x, separators=(",", ":")))
    print("SIZE total", len(body))
    for k, v in d.items():
        print(f"SIZE key {k:12s} {size(v):>9,}", f"n={len(v)}" if isinstance(v, list) else "")
    arts = d.get("articles") or []
    fields = {}
    for a in arts:
        for k, v in a.items():
            fields[k] = fields.get(k, 0) + size(v)
    for k, v in sorted(fields.items(), key=lambda kv: -kv[1]):
        print(f"SIZE article.{k:18s} {v:>9,}")
    for sub in ("primary", "mentioned", "implications", "coverage", "materiality"):
        sample = [a.get(sub) for a in arts if a.get(sub)]
        if sample:
            print(f"SAMPLE {sub}:", json.dumps(sample[0])[:600])
    try:
        req = urllib.request.Request(f"{base}/api/intel", headers={"User-Agent": UA, "Accept-Encoding": "br, gzip"})
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            print("WIRE encoding", r.headers.get("content-encoding"), "bytes", len(raw))
    except Exception as e:
        print("WIRE failed", e)
    comp = d.get("companies") or []
    if comp:
        print("SAMPLE companies[0]:", json.dumps(comp[0])[:800])


def ydebug(base):
    """What Yahoo returns for a few symbols (through Vercel): which series exist and their latest points."""
    syms = os.environ.get("NSEFIN_SYMBOLS") or "TCS.NS,LT.NS"
    body = get(f"{base}/api/audit?kind=history&symbols={syms}")
    d = (json.loads(body) if body else {}).get("data", {}).get("history", {})
    for sym, v in d.items():
        bars = v.get("bars") or []
        print(sym, "bars", len(bars), "last", bars[-1] if bars else None)
        ser = v.get("series") or {}
        print("  currencies:", v.get("currencies"))
        for k in sorted(ser):
            pts = ser[k]
            print("  ", k, len(pts), pts[-1] if pts else None)


def algocheck2(base):
    """The second factor bot (Rs 2 cr floor) as the live API runs it."""
    payload = json.dumps({"bots": [{"id": "chk2", "name": "check 2cr", "strategy": "factor-vm-2cr", "symbols": [],
                                    "startingCapital": 1000000, "startDate": "2026-11-30", "costBps": 20, "currency": "INR"}]}).encode()
    req = urllib.request.Request(f"{base}/api/algo", data=payload, headers={"User-Agent": UA, "Content-Type": "application/json"})
    try:
        r = json.loads(urllib.request.urlopen(req, timeout=60).read())["data"]["results"][0]
        p = r.get("portfolio") or {}
        print("algo 2cr: warning", r.get("warning"), "| forwardMonths", p.get("forwardMonths"), "latest", (p.get("latest") or {}).get("asOf"),
              "published", (p.get("latest") or {}).get("published"), "eligible", (p.get("latest") or {}).get("eligible"),
              "trades", len(r.get("trades", [])), "from", r.get("from"))
        print("algo 2cr picks:", ", ".join(x.get("s", "") for x in ((p.get("latest") or {}).get("picks") or [])))
    except Exception as e:  # noqa: BLE001
        print("algo 2cr check failed:", e)


def algocheck(base):
    """The factor-portfolio bot as the live API runs it."""
    payload = json.dumps({"bots": [{"id": "chk", "name": "check", "strategy": "factor-vm", "symbols": [],
                                    "startingCapital": 1000000, "startDate": "2026-11-30", "costBps": 20, "currency": "INR"}]}).encode()
    req = urllib.request.Request(f"{base}/api/algo", data=payload, headers={"User-Agent": UA, "Content-Type": "application/json"})
    try:
        r = json.loads(urllib.request.urlopen(req, timeout=60).read())["data"]["results"][0]
        p = r.get("portfolio") or {}
        print("algo: forwardMonths", p.get("forwardMonths"), "revisions", [(x.get("previousEligible"), len(x.get("previousPicks") or [])) for x in p.get("revisions") or []], "latest", (p.get("latest") or {}).get("asOf"),
              "published", (p.get("latest") or {}).get("published"), "trades", len(r.get("trades", [])),
              "curve", len(r.get("equityCurve", [])), "from", r.get("from"))
        # Cross-check fills against NSE's own closing prices for that day.
        nse_close = {}
        for day in sorted({t.get("date") for t in r.get("trades", []) if t.get("date")}):
            ymd = day.replace("-", "")
            body = get(f"https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{ymd}_F_0000.csv.zip",
                       headers={"Referer": "https://www.nseindia.com/", "Accept": "*/*"})
            if not body:
                print("  bhavcopy unavailable for", day); continue
            import csv as _csv
            z = zipfile.ZipFile(io.BytesIO(body))
            for row in _csv.DictReader(io.StringIO(z.read(z.namelist()[0]).decode())):
                if row.get("SctySrs") in ("EQ", "BE", "BZ", "SM", "ST"):
                    nse_close[(day, row["TckrSymb"] + ".NS")] = float(row["ClsPric"])
        for t in r.get("trades", []):
            c = nse_close.get((t.get("date"), t.get("symbol")))
            if c:
                print("  vs NSE close", t.get("symbol"), c, "diff %.3f%%" % (100 * ((t.get("price") or 0) / c - 1)))
        for t in r.get("trades", []):
            print("  trade", t.get("date"), t.get("side"), t.get("symbol"), "shares", t.get("shares"),
                  "price", t.get("price"), "value", round(t.get("value") or 0), "fees", round(t.get("fees") or 0, 2))
        for pt in r.get("equityCurve", [])[-5:]:
            print("  curve", json.dumps(pt))
        print("  equity", r.get("equity"), "cash", r.get("cash"), "return", r.get("totalReturn"),
              "bench", r.get("benchmarkReturn"), "skipped", r.get("skipped"))
    except Exception as e:
        print("algo check failed", e)


def apicheck():
    """Print key fields from the live stock API for a few symbols (deploy check)."""
    base = os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app").rstrip("/")
    algocheck(base)
    algocheck2(base)
    try:
        items = (json.loads(get(f"{base}/api/intel") or "{}").get("data") or {}).get("articles") or []
        print("intel items", len(items))
        for it in items:
            blob = json.dumps(it)
            if "APL" in blob and "Apollo" in blob:
                print("  APL:", (it.get("title") or "")[:110], "|", it.get("summary"), "| events",
                      (it.get("event") or {}).get("type"), "| coverage", json.dumps(it.get("coverage"))[:200],
                      "| mat", (it.get("materiality") or {}).get("score"))
        sme_hits = [it for it in items if re.search(r"Oriana|Kheria|Simca|Rachana|Sahaj Solar|Patil Automation|Konstelec|ABS Marine|Rama Telecom|TechEra", it.get("title") or "", re.I)]
        print("  sme-like stories:", len(sme_hits), [((it.get("primary") or [{}])[0].get("symbol"), (it.get("title") or "")[:60]) for it in sme_hits[:5]])
        for it in items[:6]:
            print("  top:", it.get("summary"))
            peers = [i for i in it.get("implications", []) if i.get("relation") == "sector-peer"]
            if peers:
                print("     peers:", ", ".join(p.get("symbol", "") for p in peers), "|", peers[0].get("why"))
    except Exception as e:
        print("intel check failed", e)
    for sym in (os.environ.get("NSEFIN_SYMBOLS") or "HDFCBANK.NS,TCS.NS,KEC.NS,ADANIPORTS.NS").split(","):
        body = get(f"{base}/api/stock/{sym}")
        if not body:
            print(sym, "no response"); continue
        d = json.loads(body).get("data") or {}
        f = d.get("fundamentals") or {}
        fp = d.get("factorProfile") or {}
        q = d.get("quote") or {}
        print(sym, "mcap_cr", round(q["marketCap"] / 1e7) if q.get("marketCap") else None,
              {k: (round(f[k], 4) if isinstance(f.get(k), float) else f.get(k)) for k in ("roe", "peRatio", "priceToBook", "fcfYield", "debtToEquity", "netMargin", "altmanZScore")})
        print("   provenance:", json.dumps(d.get("fundamentalsProvenance"))[:600])
        print("   factors:", [(x["key"], x["percentile"]) for x in fp.get("factors", [])])
        print("   classification:", d.get("classification"), "| value ranked against:",
              next((x.get("rankedAgainst") for x in fp.get("factors", []) if x.get("key") == "value"), None))
        print("   notes:", [n[:160] for n in d.get("notes", []) if "NSE" in n or "disagree" in n])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--weeks", type=int, default=26)
    ap.add_argument("--range", default="2y")
    a = ap.parse_args()
    part = os.environ.get("PART", "news")
    today = dt.date.today()
    if part == "news":
        news(a.out, a.weeks, today - dt.timedelta(days=today.weekday()))  # weeks end on Mondays
    elif part == "prices":
        prices(a.out, a.range)
    elif part == "apicheck":
        apicheck()
    elif part == "smelist":
        smelist(a.out)
    elif part == "stocksweep":
        stocksweep(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part.startswith("topstories"):
        topstories(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "intelsize":
        intelsize(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "nexusdump":
        nexusdump(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "freshcheck":
        freshcheck(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "timing":
        timing(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "ydebug":
        ydebug(os.environ.get("BASE_URL", "https://quantiq-kappa.vercel.app"))
    elif part == "nseindustry":
        nseindustry(a.out)
    elif part == "nsefin":
        nsefin(a.out)
    elif part == "nseprobe":
        nse_probe(a.out)
    elif part == "history":
        history(a.out)
    elif part == "yahoo":
        yahoo_audit(a.out)
    elif part == "bhav":
        # Every weekday since the news backfill starts, plus a margin for the
        # pre-event window. Official NSE closes: Yahoo rate-limits GitHub runners.
        start = dt.date.fromisoformat(os.environ.get("BHAV_FROM", "2026-05-01"))
        days = [start + dt.timedelta(days=k) for k in range((today - start).days + 1)]
        bhav(a.out, [d for d in days if d.weekday() < 5])
