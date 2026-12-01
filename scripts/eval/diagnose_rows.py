#!/usr/bin/env python3
"""Print a health summary of a replay rows file (used by the monthly job's log)."""
import collections, json, sys, platform
R = json.load(open(sys.argv[1]))
print("python", platform.python_version(), "rows", len(R))
c = collections.Counter(r["d"] for r in R)
print("first months", sorted(c.items())[:3], "last months", sorted(c.items())[-4:])
last = max(c)
cur = [r for r in R if r["d"] == last]
print("latest", last, "rows", len(cur), "liq>=5", sum((r.get("liq") or 0) >= 5 for r in cur),
      "F", sum(r.get("F") is not None for r in cur), "pe", sum(r["x"].get("pe") is not None for r in cur),
      "mom12", sum(r["x"].get("mom12") is not None for r in cur), "ind", sum(bool(r.get("ind")) for r in cur))
print("r1 present", sum(r.get("r1") is not None for r in R), "r3", sum(r.get("r3") is not None for r in R),
      "liq>=1", sum((r.get("liq") or 0) >= 1 for r in R))
print("sample", json.dumps(cur[0])[:600])
