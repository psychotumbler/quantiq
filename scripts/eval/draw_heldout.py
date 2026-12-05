"""Draw a blind evaluation sample (heldoutN) from the data-branch news archive.

    python3 scripts/eval/draw_heldout.py --archive <data-branch checkout> \
        --after 2026-12-03T18:30:00 --n 200 --seed 20261205 --out heldout4.json

Takes articles published after --after (a pool nobody has tuned on), drops
duplicate titles, and samples --n with a fixed seed, spread across sectors in
proportion (every sector present gets at least one). Writes {articles, gold:{},
sym:{}}: labels are written by hand, blind, and committed BEFORE the engine is
run on the set (see docs/VALIDATION.md).
"""
import argparse, glob, gzip, json, os, random, re


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive", required=True)
    ap.add_argument("--after", required=True)
    ap.add_argument("--before", default="9999")
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--seed", type=int, required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--exclude-tests", default="src", help="drop headlines already used in *.test.ts (tuned on)")
    a = ap.parse_args()

    # Headlines quoted in tests were tuned on; a republished copy would flatter the score.
    def toks(t):
        return {w for w in re.sub(r"[^a-z0-9 ]", " ", t.lower()).split() if len(w) > 2}
    tuned = []
    for f in glob.glob(os.path.join(a.exclude_tests, "**/*.test.ts"), recursive=True):
        for q in re.findall(r'"([^"\n]{25,})"', open(f, encoding="utf8").read()):
            tuned.append(toks(q))
    def was_tuned(title):
        t = toks(title)
        return any(len(t & q) / max(1, len(t | q)) >= 0.6 for q in tuned if q)

    rows = []
    for f in sorted(glob.glob(os.path.join(a.archive, "data/intel/**/*.jsonl.gz"), recursive=True)):
        with gzip.open(f, "rt") as fh:
            rows += [json.loads(l) for l in fh]
    seen, pool = set(), []
    for r in sorted(rows, key=lambda r: (r.get("publishedAt") or "", r["title"])):
        if not (a.after <= (r.get("publishedAt") or "") < a.before):
            continue
        key = " ".join(r["title"].lower().split())
        if key in seen or was_tuned(r["title"]):
            continue
        seen.add(key)
        pool.append(r)

    rng = random.Random(a.seed)
    by = {}
    for r in pool:
        by.setdefault(r.get("sector") or "General", []).append(r)
    total = len(pool)
    alloc = {s: max(1, round(a.n * len(v) / total)) for s, v in by.items()}
    while sum(alloc.values()) > a.n:  # trim the largest buckets
        alloc[max(alloc, key=lambda s: alloc[s])] -= 1
    while sum(alloc.values()) < a.n:
        alloc[max(by, key=lambda s: len(by[s]) - alloc[s])] += 1
    picked = []
    for s in sorted(by):
        picked += rng.sample(by[s], min(alloc[s], len(by[s])))
    rng.shuffle(picked)

    articles = [{"sid": f"s{i:03d}", "title": r["title"], "body": r.get("body") or "", "source": r.get("source") or "",
                 "publishedAt": r.get("publishedAt"), "sector": r.get("sector"), "trust": r.get("trust")}
                for i, r in enumerate(picked)]
    json.dump({"articles": articles, "gold": {}, "sym": {}}, open(a.out, "w"), ensure_ascii=False, indent=1)
    print(f"pool {total} unique after {a.after}; drew {len(articles)} (seed {a.seed}) -> {a.out}")


if __name__ == "__main__":
    main()
