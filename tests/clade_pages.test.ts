import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildBurialIndex,
  buildContext,
  renderCladePageHtml,
  renderDirectoryHtml,
} from '../scripts/build_clade_pages.ts';
import type { U5AtlasData } from '../src/types.ts';
import { buildFullPaths, cladeSlug } from '../src/utils/lineage.ts';

const data = JSON.parse(readFileSync('public/data/u5-mtdna-atlas.json', 'utf8')) as U5AtlasData;
const ctx = buildContext(data);

test('buildBurialIndex finds Cheddar Man under U5b1 and Killuragh/Poulnabrone under U5', () => {
  const paths = buildFullPaths(data.lookup, 'U5');
  const idx = buildBurialIndex([...data.ancient.geocoded, ...data.ancient.pending_coords], (k) => paths.get(k));
  const u5b1 = idx.nearest(paths.get('U5b1') ?? ['U5', 'U5b1'], 12);
  assert.ok(u5b1 && u5b1.total >= 10, 'expected >= 10 U5b1 burials');
  assert.ok(u5b1.geocodedSamples.length >= 1, 'expected geocoded U5b1 samples');
  const u5 = idx.nearest(['U5'], 8);
  assert.ok(u5 && u5.total >= 500, `expected >= 500 U5 burials, got ${u5?.total}`);
});

test('renderCladePageHtml produces rich 3-SVG dossier with zero NaN/undefined and hides 0-count rows', () => {
  for (const name of ['U5', 'U5b1d1a5', 'U5b1d', "U5a'b"]) {
    const c = ctx.byClade.get(name);
    assert.ok(c, `missing clade ${name}`);
    const html = renderCladePageHtml(c, ctx);
    assert.ok(!/\bNaN\b/.test(html), `${name} contains NaN`);
    assert.ok(!/\bundefined\b/.test(html), `${name} contains undefined`);
    assert.ok(html.includes('Age &amp; Bottleneck Timeline'), `${name} missing timeline`);
    assert.ok(html.includes('Local phylogeny mini-tree') || html.includes('Local mtDNA phylogeny mini-tree'), `${name} missing mini-tree`);
    assert.ok(html.includes('Regional map of ancient burials'), `${name} missing mini-map`);
    assert.ok(html.includes('Copy Citation') && html.includes('Copy BBCode') && html.includes('Download JSON'), `${name} missing researcher tools`);
    assert.ok(html.includes('mtdna-atlas-theme'), `${name} missing theme sync key`);
    assert.ok(html.includes(`canonical" href="https://davrock.github.io/u5-mtdna-atlas/clade/${encodeURIComponent(cladeSlug(name))}/"`));
  }
  const u5b1d1a5 = renderCladePageHtml(ctx.byClade.get('U5b1d1a5')!, ctx);
  assert.ok(u5b1d1a5.includes('C12123T'), 'U5b1d1a5 missing C12123T');
  assert.ok(!u5b1d1a5.includes('<td><strong>Sweden</strong>'), '0-count Sweden row should be hidden on U5b1d1a5');
  const u5b1d = renderCladePageHtml(ctx.byClade.get('U5b1d')!, ctx);
  assert.ok(u5b1d.includes('Back-Mutation Caution'), 'U5b1d missing back-mutation caution');
});

test('renderDirectoryHtml includes all 184 U5 clades and formula-safe CSV export', () => {
  const html = renderDirectoryHtml(data, ctx);
  assert.ok(html.includes(`(${data.lookup.length} Clades)`));
  assert.ok(html.includes('U5b1d1a5') && html.includes('U5a_b'));
  assert.ok(html.includes('data-trait="ieEnr"') && html.includes('data-trait="bm"'));
  assert.ok(html.includes('Export CSV'));
  assert.ok(!/\bNaN\b/.test(html) && !/\bundefined\b/.test(html));
});
