import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build as esbuild } from 'esbuild';
import {
  buildFullPaths,
  buildQuery,
  cladeSlug,
  isSafeSlug,
  matchUniversalSearch,
  MAX_VIA,
  normalizeVariantToken,
  parseUrlState,
  summarizeAncientSites,
  summarizeDualLineagePairs,
  type AncientSiteRecord,
  type UniversalSearchVariant,
} from '../src/utils/lineage.ts';
import { resolveMtdnaAlias } from '../src/utils/editorialAtlas.ts';

interface U5AtlasJson {
  meta: {
    u5_global_testers: number;
    clades_mapped: number;
  };
  ancient: {
    geocoded: AncientSiteRecord[];
    pending_coords: AncientSiteRecord[];
  };
  heatmap: {
    cells: {
      clade: string;
      country: string;
      count: number;
      denominator: number;
      prevalence_pct: number | null;
      est_living_carriers: number | null;
    }[];
  };
  lookup: {
    clade: string;
    parent: string | null;
    ancestors: string[];
    global_testers: number;
    ie_count: number;
    formed_mean: number | null;
    tmrca_mean: number | null;
    own_variants: { name: string; region: string; rate_class: string }[];
    countries: {
      country: string;
      count: number;
      denominator: number;
      prevalence_pct: number | null;
      est_living_carriers: number | null;
    }[];
  }[];
}

const rawJson = readFileSync('public/data/u5-mtdna-atlas.json', 'utf8');
const atlasData = JSON.parse(rawJson) as U5AtlasJson;

async function loadMrcaCompare() {
  const res = await esbuild({
    entryPoints: ['src/utils/mrcaCompare.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as Promise<{
    computeMrca: typeof import('../src/utils/mrcaCompare.ts').computeMrca;
  }>;
}

test('normalizeVariantToken and matchUniversalSearch handle U5 variants, deduplication, ranking, cap, and omission', () => {
  const tokenCases: [string, string][] = [
    ['T742C!', 't742c'],
    ['C16189T!!', 'c16189t'],
    ['C16519T!!', 'c16519t'],
    ['(C12123T)', 'c12123t'],
    [' (A263G!!) ', 'a263g'],
  ];
  for (const [input, expected] of tokenCases) {
    assert.equal(normalizeVariantToken(input), expected, `token ${input}`);
  }

  const realVariants: UniversalSearchVariant[] = [];
  for (const c of atlasData.lookup) {
    for (const v of c.own_variants) {
      realVariants.push({
        variant: v.name,
        clade: c.clade,
        region: v.region,
        rate_class: v.rate_class,
        testers: c.global_testers,
      });
    }
  }

  // Omission backward compatibility
  const omitted = matchUniversalSearch('U5b1d1a5', atlasData.lookup, [], [], resolveMtdnaAlias);
  assert.deepEqual(omitted.variants, []);
  assert.equal(omitted.clades[0]?.clade, 'U5b1d1a5');

  // Real Tier 3 lookups: T742C! -> U5b1d1a, C12123T -> U5b1d1a5
  const t742Hit = matchUniversalSearch('T742C!', atlasData.lookup, [], [], resolveMtdnaAlias, realVariants);
  assert.ok(t742Hit.variants.some((v) => v.clade === 'U5b1d1a' && v.variant === 'T742C'), 'T742C! -> U5b1d1a');

  const c12123Hit = matchUniversalSearch('C12123T', atlasData.lookup, [], [], resolveMtdnaAlias, realVariants);
  assert.ok(c12123Hit.variants.some((v) => v.clade === 'U5b1d1a5' && v.variant === 'C12123T'), 'C12123T -> U5b1d1a5');

  // Deduplication by (variant, clade), exact-match priority + descending testers, max-5 cap
  const synthetic: UniversalSearchVariant[] = [
    { variant: 'C12123T!', clade: 'U5b1d1a5', region: 'Coding', rate_class: 'Slow', testers: 24 },
    { variant: 'c12123t!', clade: 'U5b1d1a5', region: 'Coding', rate_class: 'Slow', testers: 24 }, // duplicate
    { variant: '(C12123T)', clade: 'U5x', region: 'Coding', rate_class: 'Slow', testers: 500 }, // exact, higher testers
    { variant: 'C12123T1', clade: 'U5a1', region: 'HVR1', rate_class: 'Fast', testers: 9000 }, // prefix
    { variant: 'C12123T2', clade: 'U5a2', region: 'HVR1', rate_class: 'Fast', testers: 8000 },
    { variant: 'C12123T3', clade: 'U5b1', region: 'HVR1', rate_class: 'Fast', testers: 7000 },
    { variant: 'C12123T4', clade: 'U5b2', region: 'HVR1', rate_class: 'Fast', testers: 6000 },
    { variant: 'AC12123T', clade: 'U5b3', region: 'HVR1', rate_class: 'Fast', testers: 9500 }, // substring
  ];
  const ranked = matchUniversalSearch('C12123T!!', atlasData.lookup, [], [], resolveMtdnaAlias, synthetic);
  assert.equal(ranked.variants.length, 5);
  assert.deepEqual(
    ranked.variants.map((v) => v.clade),
    ['U5x', 'U5b1d1a5', 'U5a1', 'U5a2', 'U5b1'],
  );
});

test('buildFullPaths with root U5 and nearest-ancestor-first via query round-trip', () => {
  const paths = buildFullPaths(atlasData.lookup, 'U5');
  const u5b1d1a5Path = paths.get('U5b1d1a5');
  assert.ok(u5b1d1a5Path, 'U5b1d1a5 path present');
  assert.equal(u5b1d1a5Path[0], 'U5', 'root of U5 atlas must be U5, not L');
  assert.equal(u5b1d1a5Path.at(-1), 'U5b1d1a5');

  // Verify the complete U5 -> U5b -> U5b1 -> U5b1d -> U5b1d1 -> U5b1d1a -> U5b1d1a5 ladder order
  const ladder = ['U5', 'U5b', 'U5b1', 'U5b1d', 'U5b1d1', 'U5b1d1a', 'U5b1d1a5'];
  let prevIdx = -1;
  for (const step of ladder) {
    const idx = u5b1d1a5Path.indexOf(step);
    assert.ok(idx > prevIdx, `expected ${step} after index ${prevIdx} in ${u5b1d1a5Path.join(' -> ')}`);
    prevIdx = idx;
  }

  // Nearest-ancestor-first via query construction + round-trip
  const nearestVia = [...u5b1d1a5Path].filter((c) => c !== 'U5b1d1a5').reverse().slice(0, MAX_VIA);
  assert.equal(nearestVia[0], 'U5b1d1a');
  assert.equal(nearestVia.at(-1), 'U5');

  const qs = buildQuery(null, 'U5b1d1a5', nearestVia);
  const parsed = parseUrlState(qs);
  assert.equal(parsed.clade, 'U5b1d1a5');
  assert.deepEqual(parsed.via, nearestVia);

  // MAX_VIA=25 cap
  const longVia = Array.from({ length: 30 }, (_, i) => `U5_step_${29 - i}`);
  const capped = parseUrlState(buildQuery('phylo', 'U5_leaf', longVia));
  assert.equal(capped.via.length, MAX_VIA);
  assert.equal(capped.via[0], 'U5_step_29');
  assert.equal(capped.via[24], 'U5_step_5');

  // Safe slug & special-character query sanitization
  for (const special of ["U5a'b", 'U5b^', "U5b1'2'3", "U5b1d1a'f"]) {
    const slug = cladeSlug(special);
    assert.equal(isSafeSlug(slug), true, `safe slug expected for ${special}`);
    assert.equal(parseUrlState(buildQuery(null, special, ['U5'])).clade, special);
  }
  assert.equal(isSafeSlug('../bad'), false);
});

test('computeMrca resolves real Tier 3 U5 clades and unknown clade edge cases', async () => {
  const { computeMrca } = await loadMrcaCompare();
  const fullPaths = buildFullPaths(atlasData.lookup, 'U5');
  const byClade = new Map(
    atlasData.lookup.map((c) => [
      c.clade,
      {
        clade: c.clade,
        testers: c.global_testers,
        tmrcaMean: c.tmrca_mean,
        formedMean: c.formed_mean,
        ancestors: c.ancestors,
      },
    ]),
  );

  // U5b1d1a5 vs U5a1 share U5 -> U5a'b (Mitotree basal split below U5)
  const u5bVsU5a1 = computeMrca(
    fullPaths.get('U5b1d1a5')!,
    fullPaths.get('U5a1')!,
    byClade.get('U5b1d1a5')!,
    byClade.get('U5a1')!,
    byClade,
    2026,
  );
  assert.equal(u5bVsU5a1.mrca, "U5a'b");
  assert.equal(u5bVsU5a1.sharedPath[0], 'U5');
  assert.equal(u5bVsU5a1.relation, 'parallel');

  // U5 vs U5a1 -> U5 (ancestor-of-b)
  const u5VsU5a1 = computeMrca(
    fullPaths.get('U5')!,
    fullPaths.get('U5a1')!,
    byClade.get('U5')!,
    byClade.get('U5a1')!,
    byClade,
    2026,
  );
  assert.equal(u5VsU5a1.mrca, 'U5');
  assert.equal(u5VsU5a1.relation, 'ancestor-of-b');

  // U5b1d1a vs U5b1d1a5 -> U5b1d1a (ancestor-of-b)
  const parentVsChild = computeMrca(
    fullPaths.get('U5b1d1a')!,
    fullPaths.get('U5b1d1a5')!,
    byClade.get('U5b1d1a')!,
    byClade.get('U5b1d1a5')!,
    byClade,
    2026,
  );
  assert.equal(parentVsChild.mrca, 'U5b1d1a');
  assert.equal(parentVsChild.relation, 'ancestor-of-b');
  assert.deepEqual(parentVsChild.branchA, []);
  assert.deepEqual(parentVsChild.branchB, ['U5b1d1a5']);

  // Unknown clade edge case returns null metadata
  const unknownEntry = { clade: 'UNKNOWN_U5', testers: 0, tmrcaMean: null, formedMean: null, ancestors: [] };
  const unknownRes = computeMrca(
    ['UNKNOWN_U5'],
    fullPaths.get('U5a1')!,
    unknownEntry,
    byClade.get('U5a1')!,
    byClade,
    2026,
  );
  assert.equal(unknownRes.mrcaEntry, null);
  assert.equal(unknownRes.mrcaYear, null);
  assert.equal(unknownRes.yearsAgo, null);
  assert.equal(unknownRes.generations, null);
});

test('Tier 3 dataset upholds EU GDPR zero-PII and 1.0x full-population living carrier invariants', () => {
  assert.equal(rawJson.includes('"surname"'), false, 'forbidden surname key');
  assert.equal(rawJson.includes('"kit"'), false, 'forbidden kit key');
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(rawJson), false, 'forbidden email pattern');
  assert.equal(rawJson.toLowerCase().includes('genealogy.db'), false, 'forbidden genealogy.db ref');
  assert.equal(rawJson.toLowerCase().includes('gmail.com'), false, 'forbidden gmail.com ref');

  const u5 = atlasData.lookup.find((c) => c.clade === 'U5');
  assert.ok(u5, 'U5 present in lookup');

  // Verify 1.0x full national population weighting (Ireland = 5.3M -> ~518,467; Finland = 5.6M -> ~1,085,304)
  const ieU5 = u5.countries.find((r) => r.country === 'Ireland');
  assert.ok(ieU5 && ieU5.est_living_carriers);
  const ieExpected = (ieU5.count / ieU5.denominator) * 5_300_000;
  assert.ok(Math.abs(ieU5.est_living_carriers - ieExpected) / ieExpected < 0.01, 'Ireland U5 must use 1.0x 5.3M population');

  const fiU5 = u5.countries.find((r) => r.country === 'Finland');
  assert.ok(fiU5 && fiU5.est_living_carriers);
  const fiExpected = (fiU5.count / fiU5.denominator) * 5_600_000;
  assert.ok(Math.abs(fiU5.est_living_carriers - fiExpected) / fiExpected < 0.01, 'Finland U5 must use 1.0x 5.6M population');

  // Derive national populations from root U5 and check consistency across all lookup clades and heatmap cells
  const popByCountry = new Map<string, number>();
  for (const r of u5.countries) {
    if (r.est_living_carriers && r.count > 0 && r.denominator > 0) {
      popByCountry.set(r.country, r.est_living_carriers / (r.count / r.denominator));
    }
  }

  let checkedRows = 0;
  for (const c of atlasData.lookup) {
    for (const r of c.countries) {
      const pop = popByCountry.get(r.country);
      if (pop && r.est_living_carriers !== null && r.count > 0 && r.denominator > 0) {
        const exp = (r.count / r.denominator) * pop;
        assert.ok(Math.abs(r.est_living_carriers - exp) / exp < 0.01, `${c.clade}/${r.country} 1.0x mismatch`);
        checkedRows++;
      }
    }
  }
  for (const cell of atlasData.heatmap.cells) {
    const pop = popByCountry.get(cell.country);
    if (pop && cell.est_living_carriers !== null && cell.count > 0 && cell.denominator > 0) {
      const exp = (cell.count / cell.denominator) * pop;
      assert.ok(Math.abs(cell.est_living_carriers - exp) / exp < 0.01, `heatmap ${cell.country}/${cell.clade} 1.0x mismatch`);
      checkedRows++;
    }
  }
  assert.ok(checkedRows >= 500, `expected >= 500 1.0x carrier rows, checked ${checkedRows}`);
});

test('summarizeAncientSites and summarizeDualLineagePairs split U5a1/U5a2/U5b1/U5b2/U5b3 on real Tier 3 burials', async () => {
  const allBurials = [...atlasData.ancient.geocoded, ...atlasData.ancient.pending_coords];
  const sites = summarizeAncientSites(allBurials, { minSamples: 2, limit: 60 });
  assert.ok(sites.length >= 15, `expected >= 15 Tier 3 multi-burial sites, got ${sites.length}`);
  assert.ok(sites[0].clades.length >= 2, 'top Tier 3 site should be multi-clade');
  assert.ok(
    sites.every((s) => s.site && !/^(unknown|n\/a|na|n\.s\.|site n\.s\.|none|—|-|\?|unspecified)$/i.test(s.site)),
    'placeholder sites must be excluded',
  );

  const pairs = summarizeDualLineagePairs(allBurials, 12);
  assert.ok(pairs.length >= 6, `expected >= 6 Tier 3 dual-lineage pairs, got ${pairs.length}`);
  const mtBranches = new Set(pairs.map((p) => p.mtdna));
  const splitBranches = ['U5a1', 'U5a2', 'U5b1', 'U5b2', 'U5b3'].filter((b) => mtBranches.has(b));
  assert.ok(
    splitBranches.length >= 3,
    `expected >= 3 split U5 branches in dual-lineage pairs, got [${[...mtBranches].join(', ')}]`,
  );
  assert.equal(mtBranches.has('U5'), false, 'Tier 3 pairs should split U5 branches rather than collapsing to U5');

  const res = await esbuild({
    entryPoints: ['src/utils/ancientInsights.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`
  )) as Record<string, unknown>;
  assert.equal(typeof mod.mountAncientInsights, 'function');
});

function extractBracedBody(src: string, anchorPattern: RegExp): string {
  const m = anchorPattern.exec(src);
  assert.ok(m, `Missing anchor ${anchorPattern}`);
  const braceStart = src.indexOf('{', m.index + m[0].length - 1);
  assert.ok(braceStart >= 0, `Missing opening brace for ${anchorPattern}`);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(braceStart, i + 1);
    }
  }
  assert.fail(`Unclosed block for ${anchorPattern}`);
}

test('ancientMap.ts clears stale cross-filters across onFilterSite, filterByClade, filterByEra, and filterByDualLineage', async () => {
  const mapRes = await esbuild({
    entryPoints: ['src/charts/ancientMap.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
  });
  assert.ok(mapRes.outputFiles[0].text.length > 0);

  const src = readFileSync('src/charts/ancientMap.ts', 'utf8');
  const resetMatch = /function\s+((?:reset|clear)\w*Filters?)\s*\(/.exec(src);
  const resetFnName = resetMatch?.[1] ?? null;
  if (resetFnName) {
    const resetBody = extractBracedBody(src, new RegExp(`function\\s+${resetFnName}\\s*\\(`));
    assert.match(resetBody, /activeCladeFilter\s*=\s*null/);
    assert.match(resetBody, /activeDualFilter\s*=\s*null/);
    assert.match(resetBody, /activeEraMin\s*=\s*null/);
    assert.match(resetBody, /group\s*=\s*'ALL'/);
    assert.match(resetBody, /culture\s*=\s*null/);
    assert.match(resetBody, /qText\s*=\s*''/);
  }

  const checkClears = (body: string, label: string, requiredInline: RegExp[]) => {
    if (resetFnName && new RegExp(`\\b${resetFnName}\\s*\\(`).test(body)) return;
    for (const pat of requiredInline) {
      assert.match(body, pat, `${label} must clear ${pat}`);
    }
  };

  const onFilterSiteBody = extractBracedBody(src, /onFilterSite\s*:\s*\([^)]*\)\s*=>\s*\{/);
  checkClears(onFilterSiteBody, 'onFilterSite', [
    /activeEraMin\s*=\s*null/,
    /activeCladeFilter\s*=\s*null/,
    /activeDualFilter\s*=\s*null/,
    /group\s*=\s*'ALL'/,
    /culture\s*=\s*null/,
  ]);

  const filterByCladeBody = extractBracedBody(src, /function\s+filterByClade\s*\([^)]*\)(?::\s*void)?\s*\{/);
  checkClears(filterByCladeBody, 'filterByClade', [
    /activeEraMin\s*=\s*null/,
    /activeDualFilter\s*=\s*null/,
    /group\s*=\s*'ALL'/,
    /culture\s*=\s*null/,
    /qText\s*=\s*''/,
  ]);

  const filterByEraBody = extractBracedBody(src, /function\s+filterByEra\s*\([^)]*\)(?::\s*void)?\s*\{/);
  checkClears(filterByEraBody, 'filterByEra', [
    /activeCladeFilter\s*=\s*null/,
    /activeDualFilter\s*=\s*null/,
    /group\s*=\s*'ALL'/,
    /culture\s*=\s*null/,
    /qText\s*=\s*''/,
  ]);

  const filterByDualBody = extractBracedBody(src, /function\s+filterByDualLineage\s*\([^)]*\)(?::\s*void)?\s*\{/);
  checkClears(filterByDualBody, 'filterByDualLineage', [
    /activeEraMin\s*=\s*null/,
    /activeCladeFilter\s*=\s*null/,
    /group\s*=\s*'ALL'/,
    /culture\s*=\s*null/,
    /qText\s*=\s*''/,
  ]);
});
