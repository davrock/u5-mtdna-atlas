#!/usr/bin/env python3
"""Automated integrity & EU GDPR zero-PII verification gate for public/data/u5-mtdna-atlas.json."""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ATLAS_PATH = os.path.join(ROOT, "public", "data", "u5-mtdna-atlas.json")


def clade_slug(clade: str) -> str:
    return (
        clade.replace('"', "_to_")
        .replace("'", "_")
        .replace("+", "_p")
        .replace("^", "_c")
        .replace("*", "_s")
        .replace("/", "_")
    )


def main():
    with open(ATLAS_PATH, "r", encoding="utf-8") as f:
        raw = f.read()
    d = json.loads(raw)
    meta = d["meta"]

    assert "Mitotree" in meta.get("tree_name", ""), f"Bad tree_name: {meta.get('tree_name')}"
    assert meta["u5_global_testers"] >= 20000, f"Low U5 testers: {meta['u5_global_testers']}"
    assert meta["u5a_testers"] + meta["u5b_testers"] == meta["u5_global_testers"], (
        f"U5a ({meta['u5a_testers']}) + U5b ({meta['u5b_testers']}) != U5 ({meta['u5_global_testers']})"
    )

    by_clade = {c["clade"]: c for c in d["lookup"]}
    # Confirm balanced coverage across all 5 primary U5 branches and major secondary branches
    for primary in ("U5a1", "U5a2", "U5b1", "U5b2", "U5b3"):
        assert primary in by_clade, f"Missing primary U5 branch: {primary}"

    children_by_parent = {}
    for c in d["lookup"]:
        par = c.get("parent")
        if par:
            children_by_parent.setdefault(par, []).append(c["clade"])

    for maj in ("U5a1a", "U5a1b", "U5a2", "U5b1b", "U5b1c", "U5b1d", "U5b2a", "U5b2b", "U5b2c", "U5b3"):
        assert maj in by_clade, f"Missing major branch: {maj}"
        assert len(children_by_parent.get(maj, [])) >= 1, f"Major branch {maj} has no mapped children!"

    assert "u5b1d_ladder" not in d, "Personal u5b1d_ladder key should be removed in favor of dynamic lookup!"
    vs = d["variant_stats"]
    assert vs["total_own_variants"] >= 200, f"Low own_variants count: {vs['total_own_variants']}"
    assert vs["back_mutation_count"] >= 5, f"Low back_mutation_count: {vs['back_mutation_count']}"

    # Slug collision gate
    slugs = [clade_slug(c["clade"]) for c in d["lookup"]]
    assert len(slugs) == len(set(slugs)), "Slug collision detected among U5 clades!"

    # Ancient DNA gate
    all_anc = d["ancient"]["geocoded"] + d["ancient"]["pending_coords"]
    codes = [a["code"] for a in all_anc]
    assert len(codes) == len(set(codes)), "Duplicate ancient sample codes!"
    assert meta["ancient_geocoded"] >= 100, f"Too few U5 geocoded burials: {meta['ancient_geocoded']}"
    assert meta["ancient_female_count"] > 20
    assert meta["ancient_male_count"] > 20

    # Heatmap completeness
    hm = d["heatmap"]
    assert len(hm["cells"]) == len(hm["countries"]) * len(hm["clades"]), "Incomplete heatmap!"

    # EU GDPR Zero-PII gate
    assert '"surname"' not in raw, "GDPR VIOLATION: surname key!"
    assert '"kit"' not in raw, "GDPR VIOLATION: kit key!"
    emails = re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", raw)
    assert not emails, f"PRIVACY VIOLATION: emails found: {emails[:5]}"
    for forbidden in ["genealogy.db", "gmail.com"]:
        assert forbidden.lower() not in raw.lower(), f"PRIVACY VIOLATION: forbidden token '{forbidden}'"

    print(
        f"PASS: All U5 mtDNA integrity & EU GDPR zero-PII checks passed!\n"
        f"  {meta['tree_name']}: U5={meta['u5_global_testers']:,} ({meta['clades_mapped']} clades) | "
        f"U5a={meta['u5a_testers']:,} / U5b={meta['u5b_testers']:,}\n"
        f"  Balanced branch coverage verified across U5a1/U5a2/U5b1/U5b2/U5b3 & 10 major subclades\n"
        f"  Variants: {vs['total_own_variants']} own ({vs['back_mutation_count']} back-mutations '!')\n"
        f"  Ancient U5: {meta['ancient_geocoded']} geocoded + {meta['ancient_pending_count']} pending "
        f"(♀ {meta['ancient_female_count']} / ♂ {meta['ancient_male_count']})\n"
        f"  Heatmap: {len(hm['countries'])} x {len(hm['clades'])}"
    )


if __name__ == "__main__":
    main()
