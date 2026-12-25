#!/usr/bin/env python3
"""
Compile deep U5 & U5b1d1a5 Mitotree crawl (raw_cache/discover_u5_mtdna_summary.json)
into public/data/u5-mtdna-atlas.json for Tier-3 U5 mtDNA Atlas.

Strictly public aggregate clade statistics & published ancient genomes only —
ZERO living-person PII, ZERO kit IDs, ZERO surnames.

Biological note: Both women and men carry mtDNA, so UN population-weighted living carrier
estimates use FULL national population (1.0x), NOT 0.5x.
"""
import collections
import json
import math
import os
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DISC_PATH = os.path.join(ROOT, "raw_cache", "discover_u5_mtdna_summary.json")
OUT_PATH = os.path.join(ROOT, "public", "data", "u5-mtdna-atlas.json")

BRANCH_COLORS = {
    "U5a1": "#2563eb",
    "U5a2": "#0284c7",
    "U5b1": "#7c3aed",
    "U5b2": "#0f766e",
    "U5b3": "#d97706",
    "U5*": "#64748b",
}

HEATMAP_COUNTRIES = [
    "Finland", "Sweden", "Norway", "Estonia", "Latvia", "Lithuania",
    "Ireland", "Scotland", "England", "Wales", "Denmark", "Germany",
    "Netherlands", "Poland", "Russia", "Ukraine", "France", "Spain",
    "Portugal", "Italy", "Switzerland", "Austria", "Czech Republic", "United States",
]

HEATMAP_CLADES = [
    "U5", "U5a", "U5a1", "U5a2", "U5b", "U5b1",
    "U5b1b", "U5b1c", "U5b1d", "U5b2", "U5b2a", "U5b3",
]

COUNTRY_POP_MILLIONS = {
    "Finland": 5.6, "Sweden": 10.5, "Norway": 5.5, "Estonia": 1.4,
    "Latvia": 1.9, "Lithuania": 2.9, "Ireland": 5.3, "Northern Ireland": 1.9,
    "Scotland": 5.5, "England": 57.7, "Wales": 3.1, "United Kingdom": 68.0,
    "Denmark": 5.9, "Germany": 84.0, "Netherlands": 17.9, "Poland": 37.0,
    "Russia": 144.0, "Ukraine": 37.0, "France": 68.0, "Spain": 48.6,
    "Portugal": 10.6, "Italy": 59.0, "Switzerland": 8.9, "Austria": 9.1,
    "Czech Republic": 10.9, "Hungary": 9.6, "United States": 335.0,
    "Canada": 41.0, "Australia": 27.0, "Brazil": 212.0,
}

DIASPORA = {"United States", "Canada", "Australia", "Brazil"}

U5B1D_LADDER_ORDER = [
    "U5", "U5a'b", "U5b^", "U5b", "U5b1'2'3", "U5b1",
    "U5b1d", "U5b1d1", "U5b1d1a'f", "U5b1d1a", "U5b1d1a5",
]

CLADE_LABELS = {
    "U5": "U5 — Europe's Oldest Maternal Haplogroup",
    "U5a'b": "U5a'b — Basal Split (~30,300 BCE)",
    "U5a": "U5a — Eastern, Nordic & Steppe",
    "U5a1": "U5a1 — Largest U5 Branch (~10,900 BCE)",
    "U5a1a": "U5a1a — Loschbour & Nordic/British",
    "U5a1b": "U5a1b — Post-LGM European Expansion",
    "U5a2": "U5a2 — Finland, Baltic & Russia",
    "U5b^": "U5b^ — Western European Backbone",
    "U5b": "U5b — Atlantic, Nordic & Iberian",
    "U5b1": "U5b1 — Cheddar Man & Sámi/Atlantic",
    "U5b1b": "U5b1b — Sámi & Berber Sister Line",
    "U5b1c": "U5b1c — Poulnabrone Portal Tomb",
    "U5b1d": "U5b1d — Double Back-Mutation Node",
    "U5b1d1": "U5b1d1 — Ireland-Peak Subclade",
    "U5b1d1a'f": "U5b1d1a'f — G15355A Node",
    "U5b1d1a": "U5b1d1a — T742C Coding Branch",
    "U5b1d1a5": "U5b1d1a5 — Ireland-Enriched (~328 CE)",
    "U5b1h": "U5b1h — Bichon Cave Paleolithic",
    "U5b2": "U5b2 — Western & Central Europe",
    "U5b2a": "U5b2a — Killuragh Cave Mesolithic",
    "U5b2b": "U5b2b — Magdalenian & Neolithic",
    "U5b2c": "U5b2c — La Braña & Primrose Grange",
    "U5b3": "U5b3 — Mediterranean & Sardinian",
}


def wilson_ci_pct(k, n, z=1.959964):
    if not n or n <= 0:
        return None, None
    p = k / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    margin = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)) / denom
    return round(max(0.0, center - margin) * 100.0, 4), round(min(1.0, center + margin) * 100.0, 4)


def discover_url(clade: str, tab: str = "story") -> str:
    return f"https://discover.familytreedna.com/mtdna/{urllib.parse.quote(clade, safe='')}/{tab}"


def build_ancestor_map(nodes):
    anc = {}
    for name in nodes:
        chain = []
        cur = name
        seen = set()
        while cur and cur not in seen:
            seen.add(cur)
            chain.append(cur)
            if cur == "U5":
                break
            cur = (nodes.get(cur) or {}).get("parent")
        anc[name] = chain  # leaf-first
    return anc


def get_country_count(node, country: str) -> int:
    for c in (node.get("countries") or []):
        if c.get("name") == country:
            return int(c.get("count") or 0)
    for g in (node.get("geochart_countries") or []):
        if g.get("name") == country:
            return int(g.get("count") or 0)
    return 0


def classify_u5_group(hg: str, anc_map) -> tuple[str, str]:
    chain = set(anc_map.get(hg, [hg]))
    for key in ("U5a1", "U5a2", "U5b1", "U5b2", "U5b3"):
        if key in chain:
            return key, BRANCH_COLORS[key]
    if hg.startswith("U5a1"):
        return "U5a1", BRANCH_COLORS["U5a1"]
    if hg.startswith("U5a2"):
        return "U5a2", BRANCH_COLORS["U5a2"]
    if hg.startswith("U5b1"):
        return "U5b1", BRANCH_COLORS["U5b1"]
    if hg.startswith("U5b2"):
        return "U5b2", BRANCH_COLORS["U5b2"]
    if hg.startswith("U5b3"):
        return "U5b3", BRANCH_COLORS["U5b3"]
    return "U5*", BRANCH_COLORS["U5*"]


def main():
    with open(DISC_PATH, "r", encoding="utf-8") as f:
        disc = json.load(f)

    nodes = dict(disc["nodes"])
    denominators = disc.get("country_denominators") or {}

    # Prune disconnected nodes so d3.stratify back to U5 is 100% connected
    children_idx = collections.defaultdict(list)
    for cname, n in nodes.items():
        par = n.get("parent")
        if par and par in nodes:
            children_idx[par].append(cname)
    connected = {"U5"}
    q = collections.deque(["U5"])
    while q:
        cur = q.popleft()
        for ch in children_idx.get(cur, []):
            if ch not in connected:
                connected.add(ch)
                q.append(ch)
    orphans = [k for k in nodes if k not in connected]
    if orphans:
        print(f"Note: pruning {len(orphans)} disconnected nodes: {orphans[:10]}")
        for k in orphans:
            del nodes[k]

    anc_map = build_ancestor_map(nodes)
    u5_node = nodes["U5"]
    u5_global = int(u5_node["testers_total"])
    u5_known = int(u5_node["testers_known_origin"])
    u5a_tot = int(nodes["U5a"]["testers_total"])
    u5b_tot = int(nodes["U5b"]["testers_total"])
    u5_ie = get_country_count(u5_node, "Ireland")
    ie_denom = denominators.get("Ireland") or 10202

    # Helper: country stats & 1.0x pop-weighted living carriers
    def country_stats_for(nd):
        c_by_name = {}
        for c in (nd.get("countries") or []):
            nm = c.get("name")
            if nm and nm != "Unknown Origin":
                c_by_name[nm] = int(c.get("count") or 0)
        for g in (nd.get("geochart_countries") or []):
            nm = g.get("name")
            if nm and nm != "Unknown Origin" and nm not in c_by_name:
                c_by_name[nm] = int(g.get("count") or 0)

        keep = set(HEATMAP_COUNTRIES)
        for nm, _ in sorted(c_by_name.items(), key=lambda x: -x[1])[:16]:
            keep.add(nm)
        rows = []
        for nm in keep:
            cnt = c_by_name.get(nm, 0)
            den = denominators.get(nm) or 0
            if cnt <= 0 and nm not in HEATMAP_COUNTRIES:
                continue
            prev = round(cnt / den * 100.0, 4) if den else None
            lo, hi = wilson_ci_pct(cnt, den) if den else (None, None)
            pop_m = COUNTRY_POP_MILLIONS.get(nm)
            living = int(round((cnt / den) * pop_m * 1_000_000)) if (den and pop_m) else None
            rows.append({
                "country": nm,
                "count": cnt,
                "denominator": den if den else None,
                "prevalence_pct": prev,
                "ci95_low": lo,
                "ci95_high": hi,
                "est_living_carriers": living,
                "is_diaspora": nm in DIASPORA,
            })
        rows.sort(key=lambda x: (-(x["prevalence_pct"] or 0), -x["count"]))
        return rows

    # Branches summary
    notable_keys = [
        "U5a1", "U5a2", "U5b1", "U5b2", "U5b3",
        "U5a1a", "U5a1b", "U5b1b", "U5b2a", "U5b2b",
        "U5b1c", "U5b2c", "U5b1d", "U5b1d1", "U5b1d1a", "U5b1d1a5",
    ]
    branches = []
    for k in notable_keys:
        if k not in nodes:
            continue
        nd = nodes[k]
        grp, col = classify_u5_group(k, anc_map)
        crows = country_stats_for(nd)
        tm = nd.get("tmrca") or {}
        fm = nd.get("formed") or {}
        branches.append({
            "clade": k,
            "label": CLADE_LABELS.get(k, k),
            "group": grp,
            "is_primary": k in ("U5a1", "U5a2", "U5b1", "U5b2", "U5b3"),
            "color": col,
            "global_testers": int(nd["testers_total"]),
            "share_of_u5_pct": round(int(nd["testers_total"]) / u5_global * 100.0, 2),
            "ie_count": get_country_count(nd, "Ireland"),
            "tmrca_mean": tm.get("mean"),
            "formed_mean": fm.get("mean"),
            "children_count": len(nd.get("children") or []),
            "countries": crows[:24],
            "discover_url": discover_url(k),
        })

    # Bias comparison (mutually exclusive 5 primary branches)
    primary_keys = ["U5a1", "U5a2", "U5b1", "U5b2", "U5b3"]
    prim_kits = {k: int(nodes[k]["testers_total"]) for k in primary_keys if k in nodes}
    prim_living = {}
    for k in primary_keys:
        if k not in nodes:
            continue
        crows = country_stats_for(nodes[k])
        prim_living[k] = sum((r["est_living_carriers"] or 0) for r in crows if not r["is_diaspora"])
    tot_pk = max(1, sum(prim_kits.values()))
    tot_pl = max(1, sum(prim_living.values()))
    bias_comparison = [
        {
            "clade": k,
            "color": BRANCH_COLORS[k],
            "kits_share_pct": round(prim_kits.get(k, 0) / tot_pk * 100.0, 2),
            "living_share_pct": round(prim_living.get(k, 0) / tot_pl * 100.0, 2),
            "kits": prim_kits.get(k, 0),
            "est_living": prim_living.get(k, 0),
        }
        for k in primary_keys
        if k in nodes
    ]

    # 24x12 Heatmap
    hm_clades = [c for c in HEATMAP_CLADES if c in nodes]
    hm_cells = []
    for cl in hm_clades:
        nd = nodes[cl]
        for ctry in HEATMAP_COUNTRIES:
            cnt = get_country_count(nd, ctry)
            den = denominators.get(ctry) or 0
            prev = round(cnt / den * 100.0, 4) if den else 0.0
            lo, hi = wilson_ci_pct(cnt, den) if den else (None, None)
            pop_m = COUNTRY_POP_MILLIONS.get(ctry)
            living = int(round((cnt / den) * pop_m * 1_000_000)) if (den and pop_m) else None
            hm_cells.append({
                "clade": cl,
                "country": ctry,
                "count": cnt,
                "denominator": den,
                "prevalence_pct": prev,
                "ci95_low": lo,
                "ci95_high": hi,
                "est_living_carriers": living,
            })

    # LTT (-24000 to 1600 CE step 400)
    bins = list(range(-24000, 2000, 400))
    clade_pts = []
    for name, n in nodes.items():
        if name == "U5":
            continue
        grp, _ = classify_u5_group(name, anc_map)
        if grp == "U5*":
            continue
        tm = n.get("tmrca") or {}
        mean = tm.get("mean")
        if mean is None or mean < bins[0] or mean > bins[-1]:
            continue
        o68 = tm.get("oldest68") if tm.get("oldest68") is not None else mean - 900
        y68 = tm.get("youngest68") if tm.get("youngest68") is not None else mean + 900
        sigma = max(350.0, (y68 - o68) / 2.0)
        clade_pts.append({"name": name, "grp": grp, "mean": mean, "sigma": sigma})

    ltt_series = {}
    for k in primary_keys:
        pts = [p for p in clade_pts if p["grp"] == k]
        raw = [0] * len(bins)
        light = [0.0] * len(bins)
        ci = [0.0] * len(bins)
        for p in pts:
            idx = int(round((p["mean"] - bins[0]) / 400.0))
            if 0 <= idx < len(bins):
                raw[idx] += 1
            lw = [math.exp(-0.5 * ((b - p["mean"]) / 440.0) ** 2) for b in bins]
            cw = [math.exp(-0.5 * ((b - p["mean"]) / p["sigma"]) ** 2) for b in bins]
            ls = sum(lw) or 1.0
            cs = sum(cw) or 1.0
            for i in range(len(bins)):
                light[i] += lw[i] / ls
                ci[i] += cw[i] / cs
        ltt_series[k] = {
            "label": k,
            "color": BRANCH_COLORS[k],
            "clade_count": len(pts),
            "raw": raw,
            "light": [round(x, 3) for x in light],
            "ci": [round(x, 3) for x in ci],
        }

    # Starbursts & Bottlenecks
    starbursts = []
    bottlenecks = []
    for name, n in nodes.items():
        if name in ("U5", "U5a'b", "U5b^", "U5b1'2'3"):
            continue
        grp, _ = classify_u5_group(name, anc_map)
        tm_m = (n.get("tmrca") or {}).get("mean")
        fm_m = (n.get("formed") or {}).get("mean")
        ch_cnt = len(n.get("children") or [])
        tot_t = int(n.get("testers_total") or 0)
        if ch_cnt >= 3 and tm_m is not None:
            starbursts.append({
                "clade": name,
                "label": CLADE_LABELS.get(name, name),
                "group": grp,
                "children_count": ch_cnt,
                "global_testers": tot_t,
                "ie_count": get_country_count(n, "Ireland"),
                "tmrca_mean": tm_m,
                "discover_url": discover_url(name),
            })
        if tm_m is not None and fm_m is not None and (tm_m - fm_m) >= 600:
            bottlenecks.append({
                "clade": name,
                "label": CLADE_LABELS.get(name, name),
                "group": grp,
                "bottleneck_yrs": int(tm_m - fm_m),
                "formed_mean": fm_m,
                "tmrca_mean": tm_m,
                "global_testers": tot_t,
                "ie_count": get_country_count(n, "Ireland"),
                "discover_url": discover_url(name),
            })
    starbursts.sort(key=lambda x: (-x["children_count"], -x["global_testers"]))
    bottlenecks.sort(key=lambda x: (-x["bottleneck_yrs"], -x["global_testers"]))

    # Ancient DNA (U5 females & males!)
    anc_geo = []
    anc_pend = []
    female_cnt = 0
    male_cnt = 0
    for a in disc["ancient_samples_raw"]:
        code = a.get("code")
        hg = (a.get("haplogroup_mt") or "").strip()
        mrca_hg = (a.get("haplogroup_mrca") or "").strip()
        if not code or not hg:
            continue
        if hg in anc_map:
            chain = anc_map[hg]
        elif mrca_hg in anc_map:
            chain = [hg] + anc_map[mrca_hg]
        else:
            chain = [hg]
        grp, col = classify_u5_group(hg if hg in anc_map else mrca_hg, anc_map)
        sx = (a.get("sex") or "").strip().upper()
        if sx == "F":
            female_cnt += 1
        elif sx == "M":
            male_cnt += 1
        else:
            sx = ""
        studies = a.get("studies") or []
        pub = None
        if studies and isinstance(studies[0], dict):
            pub = studies[0].get("name") or studies[0].get("citation") or studies[0].get("title")
        elif studies and isinstance(studies[0], str):
            pub = studies[0]
        lat, lon = a.get("latitude"), a.get("longitude")
        has_coords = isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and not (lat == 0 and lon == 0)
        rec = {
            "code": code,
            "name": a.get("name") or code,
            "haplogroup": hg,
            "mrca": mrca_hg or hg,
            "group": grp,
            "color": col,
            "year_mean": a.get("age_estimate_mean"),
            "year_upper": a.get("age_estimate_upper"),
            "year_lower": a.get("age_estimate_lower"),
            "country": (a.get("country_name") or "").strip(),
            "site": a.get("site") or "",
            "culture": a.get("culture") or "",
            "time_period": a.get("time_period") or "",
            "lat": round(float(lat), 5) if has_coords else None,
            "lon": round(float(lon), 5) if has_coords else None,
            "sex": sx,
            "haplogroup_y": a.get("haplogroup_y") or None,
            "pub": pub,
            "uncertain_placement": bool(a.get("uncertain_placement")),
            "ancestors": list(reversed(chain)),
            "discover_url": discover_url(hg if hg in nodes else (mrca_hg or "U5"), "ancient"),
        }
        if has_coords:
            anc_geo.append(rec)
        else:
            anc_pend.append(rec)
    anc_geo.sort(key=lambda x: (x["year_mean"] if x["year_mean"] is not None else 99999, x["code"]))
    anc_pend.sort(key=lambda x: (x["year_mean"] if x["year_mean"] is not None else 99999, x["code"]))

    # Lookup + variant stats + recurrent traps
    lookup = []
    by_region = collections.Counter()
    by_rate = collections.Counter()
    var_to_clades = collections.defaultdict(list)
    back_mut_cnt = 0
    total_own_vars = 0

    for name, n in sorted(nodes.items()):
        chain_lf = anc_map.get(name, [name])
        chain_rf = list(reversed(chain_lf))
        grp, col = classify_u5_group(name, anc_map)
        tm = n.get("tmrca") or {}
        fm = n.get("formed") or {}
        tm_m, fm_m = tm.get("mean"), fm.get("mean")
        bneck = int(tm_m - fm_m) if (tm_m is not None and fm_m is not None and tm_m >= fm_m) else None
        own_vars = n.get("own_variants") or []
        for v in own_vars:
            total_own_vars += 1
            by_region[v.get("region") or "Unknown"] += 1
            by_rate[v.get("rate_class") or "Unknown"] += 1
            vname = v.get("name") or ""
            if v.get("is_back_mutation") or "!" in vname:
                back_mut_cnt += 1
            base_pos = vname.rstrip("!")
            var_to_clades[base_pos].append({
                "clade": name,
                "name": vname,
                "region": v.get("region") or "Unknown",
                "rate_class": v.get("rate_class") or "Unknown",
            })

        lookup.append({
            "clade": name,
            "label": CLADE_LABELS.get(name, name),
            "group": grp,
            "color": col,
            "parent": n.get("parent"),
            "ancestors": chain_rf,
            "children_count": len(n.get("children") or []),
            "ie_count": get_country_count(n, "Ireland"),
            "global_testers": int(n.get("testers_total") or 0),
            "formed_mean": fm_m,
            "tmrca_mean": tm_m,
            "tmrca_oldest": tm.get("oldest68"),
            "tmrca_youngest": tm.get("youngest68"),
            "bottleneck_yrs": bneck,
            "own_variants": own_vars,
            "coding_count": int(n.get("coding_count") or 0),
            "hvr_count": int(n.get("hvr_count") or 0),
            "fast_count": int(n.get("fast_count") or 0),
            "slow_count": int(n.get("slow_count") or 0),
            "countries": country_stats_for(n)[:18],
            "discover_url": discover_url(name),
        })

    # Complete U5 -> U5b1d1a5 backbone mutation ladder
    lookup_map = {c["clade"]: c for c in lookup}
    u5b1d_ladder = []
    for cl in U5B1D_LADDER_ORDER:
        c = lookup_map.get(cl)
        if not c:
            continue
        u5b1d_ladder.append({
            "clade": cl,
            "label": c["label"],
            "global_testers": c["global_testers"],
            "ie_count": c["ie_count"],
            "formed_mean": c["formed_mean"],
            "tmrca_mean": c["tmrca_mean"],
            "own_variants": c["own_variants"],
            "children_count": c["children_count"],
        })

    top_recurrent = []
    for base, hits in var_to_clades.items():
        has_bang = any("!" in h["name"] for h in hits)
        if len(hits) >= 2 or has_bang:
            top_recurrent.append({
                "variant": base,
                "clade_count": len(hits),
                "has_back_mutation": has_bang,
                "region": hits[0]["region"],
                "rate_class": hits[0]["rate_class"],
                "clades": [h["clade"] for h in hits[:8]],
            })
    top_recurrent.sort(key=lambda x: (-int(x["has_back_mutation"]), -x["clade_count"], x["variant"]))

    u5_cstats = country_stats_for(u5_node)
    top_home = next((r for r in u5_cstats if not r["is_diaspora"] and (r["prevalence_pct"] or 0) > 0), u5_cstats[0])

    out = {
        "meta": {
            "generated_at_utc": disc["fetched_at_utc"],
            "discover_tree_version": disc["tree_version"],
            "tree_name": disc["tree_name"],
            "u5_global_testers": u5_global,
            "u5_known_origin_testers": u5_known,
            "u5a_testers": u5a_tot,
            "u5a_pct": round(u5a_tot / u5_global * 100.0, 2),
            "u5b_testers": u5b_tot,
            "u5b_pct": round(u5b_tot / u5_global * 100.0, 2),
            "u5_ie_testers": u5_ie,
            "u5_ie_pct": round(u5_ie / ie_denom * 100.0, 2),
            "u5b1d_testers": int(nodes["U5b1d"]["testers_total"]) if "U5b1d" in nodes else 0,
            "u5b1d_ie_testers": get_country_count(nodes["U5b1d"], "Ireland") if "U5b1d" in nodes else 0,
            "u5b1d1a5_testers": int(nodes["U5b1d1a5"]["testers_total"]) if "U5b1d1a5" in nodes else 0,
            "u5b1d1a5_ie_testers": get_country_count(nodes["U5b1d1a5"], "Ireland") if "U5b1d1a5" in nodes else 0,
            "clades_mapped": len(lookup),
            "ancient_total": len(anc_geo) + len(anc_pend),
            "ancient_geocoded": len(anc_geo),
            "ancient_pending_count": len(anc_pend),
            "ancient_female_count": female_cnt,
            "ancient_male_count": male_cnt,
            "top_homeland": top_home["country"],
            "top_homeland_pct": round(top_home["prevalence_pct"] or 0, 2),
        },
        "branches": branches,
        "bias_comparison": bias_comparison,
        "heatmap": {
            "countries": HEATMAP_COUNTRIES,
            "clades": hm_clades,
            "cells": hm_cells,
        },
        "ltt": {
            "centuries": bins,
            "series": ltt_series,
            "starbursts": starbursts[:25],
            "bottlenecks": bottlenecks[:25],
        },
        "ancient": {
            "geocoded": anc_geo,
            "pending_coords": anc_pend,
        },
        "u5b1d_ladder": u5b1d_ladder,
        "variant_stats": {
            "total_own_variants": total_own_vars,
            "by_region": dict(by_region.most_common()),
            "by_rate": dict(by_rate.most_common()),
            "back_mutation_count": back_mut_cnt,
            "top_recurrent_traps": top_recurrent[:24],
        },
        "lookup": lookup,
    }

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))

    print(
        f"BUILT {OUT_PATH} ({os.path.getsize(OUT_PATH):,} bytes)\n"
        f"  {out['meta']['tree_name']} | U5={u5_global:,} (U5a={u5a_tot:,} / U5b={u5b_tot:,}) | clades={len(lookup)}\n"
        f"  Ireland U5={u5_ie:,} ({out['meta']['u5_ie_pct']}%) | U5b1d={out['meta']['u5b1d_testers']} (IE {out['meta']['u5b1d_ie_testers']}) | U5b1d1a5={out['meta']['u5b1d1a5_testers']} (IE {out['meta']['u5b1d1a5_ie_testers']})\n"
        f"  Top homeland: {top_home['country']} ({out['meta']['top_homeland_pct']}%)\n"
        f"  U5 Ancient DNA: {len(anc_geo)} geocoded + {len(anc_pend)} pending (♀ {female_cnt} / ♂ {male_cnt})\n"
        f"  Own variants: {total_own_vars} ({back_mut_cnt} back-mutations '!') | Ladder steps: {len(u5b1d_ladder)}"
    )


if __name__ == "__main__":
    main()
