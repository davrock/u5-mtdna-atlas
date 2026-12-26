import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildFullPaths,
  cladeSlug,
  csvCell,
  findNearestBurials,
  isSafeSlug,
  matchClades,
  mtGroupOf,
  normalizeYdnaPrefix,
  orientRootFirst,
  parseUrlState,
  summarizeAncientSites,
  summarizeDualLineagePairs,
  ydnaOf,
  type AncientSiteRecord,
} from '../src/utils/lineage.ts';
import { resolveMtdnaAlias } from '../src/utils/editorialAtlas.ts';

test('cladeSlug creates safe, reversible-looking unique slugs for Mitotree special characters', () => {
  assert.equal(cladeSlug('U5b1d1a5'), 'U5b1d1a5');
  assert.equal(cladeSlug('L1"7'), 'L1_to_7');
  assert.equal(cladeSlug("L2'3'4'6"), 'L2_3_4_6');
  assert.equal(cladeSlug("U5a'b"), 'U5a_b');
  assert.equal(cladeSlug('N+8701'), 'N_p8701');
  for (const s of ['U5b1d1a5', 'L1"7', "L2'3'4'6", "U5a'b", 'N+8701', 'H', 'L0']) {
    assert.equal(isSafeSlug(cladeSlug(s)), true, `unsafe slug for ${s}`);
  }
});

test('cladeSlug produces zero collisions across all loaded Mitotree clades', () => {
  const data = JSON.parse(readFileSync('public/data/u5-mtdna-atlas.json', 'utf8')) as {
    lookup: { clade: string }[];
  };
  const seen = new Map<string, string>();
  for (const c of data.lookup) {
    const slug = cladeSlug(c.clade);
    assert.equal(isSafeSlug(slug), true, `unsafe slug: ${slug}`);
    const prev = seen.get(slug);
    assert.equal(prev, undefined, `collision: ${prev} vs ${c.clade} -> ${slug}`);
    seen.set(slug, c.clade);
  }
  assert.ok(seen.size >= 50, `expected >= 50 U5 clades, got ${seen.size}`);
});

test('matchClades and resolveMtdnaAlias work for mtDNA queries', () => {
  const sample = [{ clade: 'L' }, { clade: 'U5' }, { clade: 'U5b1' }, { clade: 'U5b1d1a5' }, { clade: 'H' }];
  assert.equal(matchClades(sample, 'u5b1d1a5')[0].clade, 'U5b1d1a5');
  assert.equal(resolveMtdnaAlias('mt-eve'), 'U5');
  assert.equal(resolveMtdnaAlias('Cheddar Man'), 'U5b1');
  assert.equal(resolveMtdnaAlias('Loschbour'), 'U5a1a');
  assert.equal(resolveMtdnaAlias('Killuragh'), 'U5b2a');
  assert.equal(resolveMtdnaAlias('louth'), null);
});

test('orientRootFirst, buildFullPaths, and findNearestBurials handle Mitotree root L', () => {
  assert.deepEqual(orientRootFirst(['U5b1d1a5', 'U5b1d1a', 'U5', 'L'], 'U5b1d1a5'), ['L', 'U5', 'U5b1d1a', 'U5b1d1a5']);
  const paths = buildFullPaths([
    { clade: 'L', parent: null },
    { clade: 'U5', parent: 'L' },
    { clade: 'U5b1', parent: 'U5' },
  ]);
  assert.deepEqual(paths.get('U5b1'), ['L', 'U5', 'U5b1']);
  const nearest = findNearestBurials(
    ['L', 'U5', 'U5b1'],
    [{ code: 'CHED', name: 'Cheddar Man', haplogroup: 'U5b1', year_mean: -8330, country: 'UK', ancestors: ['U5b1', 'U5', 'L'] }],
    (k) => paths.get(k),
  );
  assert.equal(nearest?.shared, 'U5b1');
  assert.equal(nearest?.total, 1);
});

test('csvCell neutralizes spreadsheet formulas and parseUrlState parses compare/sample params', () => {
  assert.equal(csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvCell('U5b1d1a5'), 'U5b1d1a5');
  const st = parseUrlState('?tab=compare&a=H&b=U5&sample=I123');
  assert.equal(st.tab, 'compare');
  assert.equal(st.a, 'H');
  assert.equal(st.b, 'U5');
  assert.equal(st.sample, 'I123');
});

test('ydnaOf, mtGroupOf, and normalizeYdnaPrefix keep Tier 3 primary U5 branches split rather than collapsing to U5', () => {
  for (const blank of ['', 'unknown', 'N/A', 'na', 'n.s.', '?', '-', '—', undefined, null]) {
    assert.equal(ydnaOf({ code: 'X', name: 'X', haplogroup: 'U5', year_mean: null, haplogroup_y: blank }), '');
  }
  assert.equal(mtGroupOf({ code: 'A', name: 'A', haplogroup: 'U5a1a1', year_mean: null, group: 'U5a1', major_clade: 'U5' }), 'U5a1');
  assert.equal(mtGroupOf({ code: 'B', name: 'B', haplogroup: 'U5b2a', year_mean: null, group: 'U5b2', major_clade: 'U5' }), 'U5b2');
  assert.equal(mtGroupOf({ code: 'C', name: 'C', haplogroup: 'U5b3b', year_mean: null, group: 'U5b3', major_clade: 'U5' }), 'U5b3');
  assert.equal(normalizeYdnaPrefix('I-L758'), 'I');
  assert.equal(normalizeYdnaPrefix('I2a1b'), 'I2');
  assert.equal(normalizeYdnaPrefix('R-M269'), 'R1b');
  assert.equal(normalizeYdnaPrefix('R1a1a1'), 'R1a');
  assert.equal(normalizeYdnaPrefix('c1a2'), 'C1a');
  assert.equal(normalizeYdnaPrefix('123'), null);
});

test('summarizeAncientSites and summarizeDualLineagePairs preserve U5 subclade splits and site|country disambiguation', () => {
  const fixture: AncientSiteRecord[] = [
    { code: 'P1', name: 'P1', haplogroup: 'U5a1', group: 'U5a1', year_mean: -2500, country: 'Poland', site: 'None', sex: 'M', haplogroup_y: 'R1a1' },
    { code: 'P2', name: 'P2', haplogroup: 'U5a1', group: 'U5a1', year_mean: -2500, country: 'Poland', site: 'None', sex: 'M', haplogroup_y: 'R1a1' },
    { code: 'A1', name: 'A1', haplogroup: 'U5a1a', group: 'U5a1', year_mean: -7000, country: 'Germany', site: 'Bad Durrenberg', sex: 'F' },
    { code: 'A2', name: 'A2', haplogroup: 'U5b1b', group: 'U5b1', year_mean: -6800, country: 'Germany', site: 'Bad Durrenberg', sex: 'M', haplogroup_y: 'I2a' },
    { code: 'B1', name: 'B1', haplogroup: 'U5a2', group: 'U5a2', year_mean: -3000, country: 'Russia', site: 'Kurgan', sex: 'M', haplogroup_y: 'R1a1' },
    { code: 'B2', name: 'B2', haplogroup: 'U5b2', group: 'U5b2', year_mean: -2900, country: 'Ukraine', site: 'Kurgan', sex: 'M', haplogroup_y: 'I2a' },
    { code: 'B3', name: 'B3', haplogroup: 'U5b3', group: 'U5b3', year_mean: -2800, country: 'Ukraine', site: 'Kurgan', sex: 'F' },
    { code: 'C1', name: 'C1', haplogroup: 'U5a1', group: 'U5a1', year_mean: -5500, country: 'Sweden', site: 'SingleBranch', sex: 'M', haplogroup_y: 'I2a1' },
    { code: 'C2', name: 'C2', haplogroup: 'U5a1', group: 'U5a1', year_mean: -5400, country: 'Sweden', site: 'SingleBranch', sex: 'M', haplogroup_y: 'I2a2' },
    { code: 'C3', name: 'C3', haplogroup: 'U5a1', group: 'U5a1', year_mean: -5300, country: 'Sweden', site: 'SingleBranch', sex: 'F' },
  ];

  const sites = summarizeAncientSites(fixture);
  assert.equal(sites.length, 3);
  assert.equal(sites[0].clades.length, 2);
  assert.equal(sites[1].clades.length, 2);
  assert.equal(sites[2].site, 'SingleBranch');

  const pairs = summarizeDualLineagePairs(fixture, 12);
  const mtSet = new Set(pairs.map((p) => p.mtdna));
  assert.ok(mtSet.has('U5a1') && mtSet.has('U5a2') && mtSet.has('U5b1') && mtSet.has('U5b2'), 'pairs must preserve U5 branch split');
  assert.equal(mtSet.has('U5'), false, 'must not collapse branch groups to U5');
});

test('summarizeAncientSites ignores invalid numeric Y-DNA and defaults missing country to empty string', () => {
  const fixture: AncientSiteRecord[] = [
    { code: 'Y1', name: 'Y1', haplogroup: 'U5a1', group: 'U5a1', year_mean: -2100, country: null, site: 'TestCemetery', sex: 'M', haplogroup_y: '123' },
    { code: 'Y2', name: 'Y2', haplogroup: 'U5b1', group: 'U5b1', year_mean: -2000, country: undefined, site: 'TestCemetery', sex: 'M', haplogroup_y: 'R-DF13' },
  ];
  const sites = summarizeAncientSites(fixture);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].country, '');
  assert.equal(sites[0].pairedYCount, 1);
  assert.deepEqual(sites[0].ydnaTop, [{ clade: 'R1b', count: 1 }]);
});
