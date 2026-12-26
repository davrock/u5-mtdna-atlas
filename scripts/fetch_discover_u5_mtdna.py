#!/usr/bin/env python3
"""
Deep U5 Mitotree fetcher for FTDNA Discover:
  https://discover.familytreedna.com/resources/mtdna/<CLADE>.json

Design:
- Reuses all cached JSONs in raw_cache/discover/ at zero network cost.
- Expands all five primary U5 branches (U5a1, U5a2, U5b1, U5b2, U5b3) uniformly
  using branch-balanced, tester-count-prioritized expansion — zero personal subclade bias.
- Polite 1.1s pacing with 30/60/90s backoff on 429; aborts after 4 consec 429s.
- Harvests ALL unique non-archaic U5 ancient genomes across every cached JSON file.
"""
import collections
import hashlib
import heapq
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE_DIR = os.path.join(ROOT_DIR, "raw_cache", "discover")
OUT_PATH = os.path.join(ROOT_DIR, "raw_cache", "discover_u5_mtdna_summary.json")
os.makedirs(CACHE_DIR, exist_ok=True)

CTX = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) U5-MTDNA-Atlas/1.0"}
DELAY_SEC = 1.1
MAX_NEW_NETWORK_FETCHES = 220

SEED_U5 = [
    "U5", "U5a'b", "U5a", "U5b^", "U5b", "U5b1'2'3",
    "U5a1", "U5a2", "U5b1", "U5b2", "U5b3",
    "U5a1a", "U5a1b", "U5a1c", "U5a1d", "U5a1e", "U5a1f", "U5a1g", "U5a1h'w", "U5a1i'n'v",
    "U5a2b", "U5a2c", "U5a2d", "U5a2g", "U5a2k", "U5a2a'f'i'j'l", "U5a2e'h'm",
    "U5b1b", "U5b1c", "U5b1c1", "U5b1c1a", "U5b1c1a2", "U5b1d", "U5b1h",
    "U5b2a", "U5b2b", "U5b2c", "U5b2c1", "U5b2c4", "U5b2d", "U5b2e",
]

EXPAND_ALWAYS = {
    "U5", "U5a'b", "U5a", "U5b^", "U5b", "U5b1'2'3",
    "U5a1", "U5a1a", "U5a1b", "U5a2", "U5a2b", "U5a2c", "U5a2d", "U5a2a'f'i'j'l",
    "U5b1", "U5b1b", "U5b1c", "U5b1d", "U5b2", "U5b2a", "U5b2b", "U5b2c", "U5b3",
}


def primary_branch(name: str) -> str:
    for prefix in ("U5a1", "U5a2", "U5b1", "U5b2", "U5b3"):
        if name.startswith(prefix):
            return prefix
    return "U5*"


def safe_filename(clade: str) -> str:
    s = clade.replace("/", "_sl_").replace('"', "_dq_").replace("'", "_sq_")
    s = s.replace("*", "_st_").replace("?", "_qm_").replace("+", "_pl_").replace("^", "_ct_")
    s = re.sub(r"[^A-Za-z0-9_.-]", "_", s)
    return s or hashlib.sha1(clade.encode("utf-8")).hexdigest()[:12]


def is_archaic_outgroup(sample: dict) -> bool:
    root_mt = (sample.get("root_mt") or "").strip().upper()
    name = (sample.get("name") or "").lower()
    hg = (sample.get("haplogroup_mt") or "").lower()
    if root_mt in ("AA", "AB"):
        return True
    for tok in ("neanderthal", "denisova", "vindija", "altai", "chagyrskaya"):
        if tok in name or tok in hg:
            return True
    return False


def total_testers(d: dict) -> int:
    return sum(int(c.get("count") or 0) for c in (d.get("countries") or []))


def fetch_clade(clade: str, consec_429: list[int], budget: list[int]):
    cpath = os.path.join(CACHE_DIR, f"{safe_filename(clade)}.json")
    if os.path.exists(cpath) and os.path.getsize(cpath) > 20:
        with open(cpath, "r", encoding="utf-8") as f:
            return clade, json.load(f), True
    if budget[0] <= 0:
        return clade, None, False
    url = f"https://discover.familytreedna.com/resources/mtdna/{urllib.parse.quote(clade, safe='')}.json"
    backoffs = [30, 60, 90]
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=15, context=CTX) as r:
                raw = r.read().decode("utf-8")
            data = json.loads(raw)
            with open(cpath, "w", encoding="utf-8") as f:
                f.write(raw)
            consec_429[0] = 0
            budget[0] -= 1
            time.sleep(DELAY_SEC)
            return clade, data, False
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                budget[0] -= 1
                return clade, None, False
            if e.code == 429:
                consec_429[0] += 1
                wait_s = backoffs[min(attempt, len(backoffs) - 1)]
                print(f"  [429 on {clade} (#{consec_429[0]})] backing off {wait_s}s...", flush=True)
                if consec_429[0] >= 4:
                    raise RuntimeError(f"Aborting: {consec_429[0]} consecutive 429s at {clade}")
                time.sleep(wait_s)
            else:
                time.sleep(3 * (attempt + 1))
        except Exception as e:
            print(f"  [err on {clade}: {e}] retry {attempt + 1}...", flush=True)
            time.sleep(3 * (attempt + 1))
    return clade, None, False


def is_u5_sample(a: dict) -> bool:
    hg = (a.get("haplogroup_mt") or "").strip().upper()
    mrca = (a.get("haplogroup_mrca") or "").strip().upper()
    return hg.startswith("U5") or mrca.startswith("U5")


def record_ancient(ancient_map: dict, samples: list):
    for a in samples:
        code = a.get("code")
        if not code or is_archaic_outgroup(a) or not is_u5_sample(a):
            continue
        prev = ancient_map.get(code)
        if prev is None or (len(a.get("haplogroup_mt") or "") > len(prev.get("haplogroup_mt") or "")):
            ancient_map[code] = {
                "code": code,
                "name": a.get("name") or code,
                "haplogroup_mt": a.get("haplogroup_mt"),
                "haplogroup_mrca": a.get("haplogroup_mrca"),
                "root_mt": a.get("root_mt"),
                "haplogroup_y": a.get("haplogroup_y"),
                "sex": a.get("sex"),
                "latitude": a.get("latitude"),
                "longitude": a.get("longitude"),
                "site": a.get("site") or a.get("geography"),
                "country_name": a.get("country_name"),
                "age_estimate_mean": a.get("age_estimate_mean"),
                "age_estimate_upper": a.get("age_estimate_upper"),
                "age_estimate_lower": a.get("age_estimate_lower"),
                "culture": a.get("culture"),
                "time_period": a.get("time_period"),
                "studies": a.get("studies") or [],
                "uncertain_placement": bool(a.get("uncertain_placement")),
            }


def main():
    t0 = time.time()
    seen = set()
    heap: list[tuple[int, int, str]] = []
    seq = 0

    def enqueue(clade: str, priority: int):
        nonlocal seq
        if clade and clade.startswith("U5") and clade not in seen:
            seen.add(clade)
            seq += 1
            heapq.heappush(heap, (-priority, seq, clade))

    for c in SEED_U5:
        enqueue(c, 900000)

    # Also enqueue any U5*.json already sitting in cache
    for fn in sorted(os.listdir(CACHE_DIR)):
        if fn.endswith(".json") and fn.startswith("U5"):
            try:
                cd = json.load(open(os.path.join(CACHE_DIR, fn), encoding="utf-8"))
                nm = (cd.get("haplogroup") or {}).get("name")
                if nm:
                    enqueue(nm, 400000)
            except Exception:
                pass

    clades = {}
    missing = []
    cached_cnt = 0
    fetched_cnt = 0
    branch_net = collections.Counter()
    consec_429 = [0]
    budget = [MAX_NEW_NETWORK_FETCHES]

    while heap:
        _, _, clade = heapq.heappop(heap)
        cpath = os.path.join(CACHE_DIR, f"{safe_filename(clade)}.json")
        is_cached = os.path.exists(cpath) and os.path.getsize(cpath) > 20
        if not is_cached and budget[0] <= 0:
            continue
        clade_name, data, was_cached = fetch_clade(clade, consec_429, budget)
        if was_cached:
            cached_cnt += 1
        elif data is not None or budget[0] >= 0:
            fetched_cnt += 1
            if data is not None:
                branch_net[primary_branch(clade_name)] += 1
        if data is None:
            missing.append(clade_name)
            continue
        clades[clade_name] = data

        # Parent-chain closure back to U5
        parent = (data.get("haplogroup") or {}).get("parent_name")
        if parent and parent.startswith("U5") and parent not in seen:
            enqueue(parent, 950000)

        tot_t = total_testers(data)
        children = (data.get("descendants") or {}).get("children") or []
        if clade_name in EXPAND_ALWAYS and len(children) <= 25:
            for ch in children:
                if ch not in seen:
                    ch_cached = os.path.exists(os.path.join(CACHE_DIR, f"{safe_filename(ch)}.json"))
                    if ch_cached:
                        enqueue(ch, 300000 + tot_t)
                    elif budget[0] > 0:
                        enqueue(ch, 600000 + tot_t)
        elif clade_name in EXPAND_ALWAYS or tot_t >= 80:
            enqueued_new = 0
            for ch in children:
                if ch not in seen:
                    ch_cached = os.path.exists(os.path.join(CACHE_DIR, f"{safe_filename(ch)}.json"))
                    if ch_cached:
                        enqueue(ch, 300000 + tot_t)
                    elif budget[0] > 0 and enqueued_new < 20:
                        prio = int((tot_t * 100) / (1 + branch_net[primary_branch(ch)]))
                        enqueue(ch, prio)
                        enqueued_new += 1

        if not was_cached and (fetched_cnt % 20 == 0):
            print(
                f"  progress: {len(clades)} U5 clades ({fetched_cnt} net, {cached_cnt} cached), "
                f"budget left={budget[0]}, queue={len(heap)}, by_branch={dict(sorted(branch_net.items()))} ({time.time() - t0:.1f}s)",
                flush=True,
            )

    # Load global denominators from cached L.json
    l_path = os.path.join(CACHE_DIR, "L.json")
    l_data = json.load(open(l_path, encoding="utf-8"))
    tree_ver = l_data.get("tree") or {}
    version_str = f"{tree_ver.get('version_major')}.{tree_ver.get('version_minor')}.{tree_ver.get('version_micro')}"
    tree_name = tree_ver.get("name") or f"Mitotree {version_str}"

    denominators = {}
    for c in (l_data.get("countries") or []):
        nm, tot = c.get("name"), c.get("total")
        if nm and nm != "Unknown Origin" and tot:
            denominators[nm] = int(tot)
    for g in (l_data.get("geochart_countries") or []):
        nm, tot = g.get("name"), g.get("total")
        if nm and nm != "Unknown Origin" and tot and nm not in denominators:
            denominators[nm] = int(tot)

    # Harvest U5 ancient genomes across EVERY cached JSON file
    ancient_map = {}
    for fn in sorted(os.listdir(CACHE_DIR)):
        if not fn.endswith(".json"):
            continue
        try:
            cd = json.load(open(os.path.join(CACHE_DIR, fn), encoding="utf-8"))
            record_ancient(ancient_map, cd.get("ancient") or [])
        except Exception:
            pass

    # Verify parent closure back to U5
    for name in list(clades.keys()):
        if name == "U5":
            continue
        cur = (clades[name].get("haplogroup") or {}).get("parent_name")
        while cur and cur.startswith("U5") and cur not in clades:
            cpath = os.path.join(CACHE_DIR, f"{safe_filename(cur)}.json")
            if os.path.exists(cpath) and os.path.getsize(cpath) > 20:
                pd = json.load(open(cpath, encoding="utf-8"))
                clades[cur] = pd
                cur = (pd.get("haplogroup") or {}).get("parent_name")
            else:
                break

    nodes = {}
    for name, d in clades.items():
        hg = d.get("haplogroup") or {}
        tm = d.get("time") or {}
        countries = d.get("countries") or []
        geo = d.get("geochart_countries") or []
        tot_t = sum(c.get("count", 0) for c in countries)
        known_t = sum(c.get("count", 0) for c in countries if c.get("name") != "Unknown Origin")

        all_vars = d.get("variants") or []
        own_vars = []
        coding_cnt = hvr_cnt = fast_cnt = slow_cnt = 0
        for v in all_vars:
            reg = (v.get("region") or "").strip()
            rc = (v.get("rate_class") or "").strip()
            if reg.lower() == "coding":
                coding_cnt += 1
            elif reg.lower().startswith("hvr"):
                hvr_cnt += 1
            if rc.lower() == "fast":
                fast_cnt += 1
            elif rc.lower() == "slow":
                slow_cnt += 1
            if v.get("haplogroup") == name:
                nm = v.get("name") or ""
                own_vars.append({
                    "name": nm,
                    "region": reg or "Unknown",
                    "rate_class": rc or "Unknown",
                    "position": v.get("position"),
                    "weight": v.get("weight"),
                    "is_back_mutation": "!" in nm,
                })

        children = (d.get("descendants") or {}).get("children") or []
        nodes[name] = {
            "name": name,
            "parent": hg.get("parent_name") if name != "U5" else None,
            "root": hg.get("root") or "U5",
            "color": hg.get("color") or "",
            "formed": tm.get("formed"),
            "tmrca": tm.get("tmrca"),
            "children": children,
            "expanded": any(ch in clades for ch in children),
            "testers_total": tot_t,
            "testers_known_origin": known_t,
            "countries": [
                {"name": c.get("name"), "code": c.get("code"), "count": c.get("count", 0), "total": c.get("total")}
                for c in countries
            ],
            "geochart_countries": [
                {"name": g.get("name"), "count": g.get("count", 0), "total": g.get("total"), "frequency": g.get("frequency")}
                for g in geo
            ],
            "variants_count": len(all_vars),
            "own_variants": own_vars[:12],
            "coding_count": coding_cnt,
            "hvr_count": hvr_cnt,
            "fast_count": fast_cnt,
            "slow_count": slow_cnt,
        }

    summary = {
        "fetched_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tree_version": version_str,
        "tree_name": tree_name,
        "clade_count": len(nodes),
        "expanded_count": sum(1 for n in nodes.values() if n["expanded"]),
        "missing_count": len(missing),
        "missing_sample": missing[:25],
        "country_denominators": denominators,
        "nodes": nodes,
        "ancient_samples_raw": list(ancient_map.values()),
    }

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(summary, f, separators=(",", ":"))

    print(
        f"\nDONE in {time.time() - t0:.1f}s!\n"
        f"  Tree: {tree_name} (v{version_str})\n"
        f"  Connected U5 clades: {len(nodes)} ({summary['expanded_count']} expanded, {len(missing)} 404/skipped)\n"
        f"  Network fetched: {fetched_cnt}, cached: {cached_cnt}, budget remaining: {budget[0]}\n"
        f"  New fetches by primary branch: {dict(sorted(branch_net.items()))}\n"
        f"  Unique U5 ancient samples: {len(ancient_map)}\n"
        f"  Output: {OUT_PATH} ({os.path.getsize(OUT_PATH):,} bytes)",
        flush=True,
    )


if __name__ == "__main__":
    main()
