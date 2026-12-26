/**
 * Generates flagship static HTML dossier pages (`dist/clade/<slug>/index.html`),
 * an interactive sortable/filterable directory (`dist/clade/index.html`) with URL sync
 * and formula-safe RFC 4180 CSV export, shared Calm Editorial + Soft Dusk + @media print
 * stylesheet (`dist/clade/clade.css`), and `dist/sitemap.xml` for all indexed U5 mtDNA clades.
 *
 * Pure aggregate Mitotree & published academic ancient DNA data only — zero PII (EU GDPR-clean).
 * Strictly erasable TypeScript for Node 22 compatibility.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as d3 from 'd3';
import { feature } from 'topojson-client';
import type { AncientSample, CountryStat, LookupClade, U5AtlasData } from '../src/types.ts';
import { discoverMtUrl, getAncientCitation, MTDNA_CLIMATE_HORIZONS, yfullMtUrl } from '../src/utils/editorialAtlas.ts';
import { buildFullPaths, cladeSlug, csvCell, orientRootFirst, selectDefaultPartner } from '../src/utils/lineage.ts';

export const BASE_URL = 'https://davrock.github.io/u5-mtdna-atlas';
export const ROOT_CLADE = 'U5';

export function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch,
  );
}

export function escJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function fmtYear(y: number | null | undefined): string {
  if (y === null || y === undefined || !Number.isFinite(y)) return 'undated';
  const r = Math.round(y);
  return r < 0 ? `${Math.abs(r).toLocaleString('en')} BCE` : `${r.toLocaleString('en')} CE`;
}

export function fmtYearShort(y: number): string {
  const r = Math.round(y);
  const abs = Math.abs(r);
  if (abs >= 10000) return `${(abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k ${r < 0 ? 'BCE' : 'CE'}`;
  return `${abs.toLocaleString('en')} ${r < 0 ? 'BCE' : 'CE'}`;
}

export function fmtPct(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  if (p >= 10) return `${p.toFixed(1)}%`;
  if (p >= 1) return `${p.toFixed(2)}%`;
  if (p >= 0.01) return `${p.toFixed(2)}%`;
  if (p > 0) return '<0.01%';
  return '0%';
}

export function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return Math.round(n).toLocaleString('en');
}

export function classifyEra(year: number | null | undefined): string {
  if (year === null || year === undefined || !Number.isFinite(year)) return 'Undated';
  if (year <= -18000) return 'Paleolithic';
  if (year <= -10000) return 'Late Ice Age';
  if (year <= -4500) return 'Mesolithic';
  if (year <= -2000) return 'Neolithic';
  if (year <= -800) return 'Bronze Age';
  if (year <= 400) return 'Iron Age & Roman';
  if (year <= 1000) return 'Early Medieval';
  return 'Medieval & Later';
}

export function estimateMaternalGenerations(tmrcaMean: number | null | undefined, refYear = 2026): number | null {
  if (tmrcaMean === null || tmrcaMean === undefined || !Number.isFinite(tmrcaMean)) return null;
  return Math.max(1, Math.round((refYear - tmrcaMean) / 25));
}

export function hasBackMutation(c: LookupClade): boolean {
  return c.own_variants.some((v) => Boolean(v.is_back_mutation || v.name.includes('!')));
}

export function hasValidCoords(s: AncientSample): boolean {
  return (
    s.lat !== null &&
    s.lat !== undefined &&
    Number.isFinite(s.lat) &&
    s.lon !== null &&
    s.lon !== undefined &&
    Number.isFinite(s.lon)
  );
}

export interface BurialMatch {
  shared: string;
  samples: AncientSample[];
  geocodedSamples: AncientSample[];
  total: number;
}

export interface BurialIndex {
  nearest: (cladePath: string[], limit?: number) => BurialMatch | null;
}

export function buildBurialIndex(
  samples: AncientSample[],
  fullPathOf: (clade: string) => string[] | undefined,
): BurialIndex {
  const buckets = new Map<string, AncientSample[]>();
  for (const s of samples) {
    const rawAnc = s.ancestors?.length ? s.ancestors : [s.mrca || s.haplogroup];
    const rootFirst = orientRootFirst(rawAnc, s.haplogroup);
    const above = rootFirst.length ? fullPathOf(rootFirst[0]) : undefined;
    const chain = above && above.length > 1 ? [...above.slice(0, -1), ...rootFirst] : rootFirst;
    const unique = new Set(chain);
    for (const clade of unique) {
      let arr = buckets.get(clade);
      if (!arr) {
        arr = [];
        buckets.set(clade, arr);
      }
      arr.push(s);
    }
  }
  for (const arr of buckets.values()) {
    arr.sort((a, b) => (a.year_mean ?? 9999) - (b.year_mean ?? 9999));
  }
  return {
    nearest(cladePath: string[], limit = 8): BurialMatch | null {
      for (let i = cladePath.length - 1; i >= 0; i--) {
        const clade = cladePath[i];
        const hits = buckets.get(clade);
        if (hits && hits.length > 0) {
          const top = hits.slice(0, limit);
          const hasTopCoords = top.some(hasValidCoords);
          const geocodedSamples = hasTopCoords
            ? top.filter(hasValidCoords)
            : hits.slice(limit).filter(hasValidCoords).slice(0, limit);
          return { shared: clade, samples: top, geocodedSamples, total: hits.length };
        }
      }
      return null;
    },
  };
}

export interface CladeContext {
  data: U5AtlasData;
  byClade: Map<string, LookupClade>;
  childrenByParent: Map<string, LookupClade[]>;
  fullPaths: Map<string, string[]>;
  burialIndex: BurialIndex;
  starburstSet: Set<string>;
  bottleneckSet: Set<string>;
  worldFeatures: d3.GeoPermissibleObjects;
}

let cachedWorldCountries: d3.GeoPermissibleObjects | null = null;
const featureBoundsCache = new WeakMap<object, [[number, number], [number, number]]>();

export function loadWorldCountriesGeoJson(): d3.GeoPermissibleObjects {
  if (cachedWorldCountries) return cachedWorldCountries;
  const req = createRequire(import.meta.url);
  const jsonPath = req.resolve('world-atlas/countries-110m.json');
  const topo = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as Parameters<typeof feature>[0] & {
    objects: { countries: Parameters<typeof feature>[1] };
  };
  cachedWorldCountries = feature(topo, topo.objects.countries) as unknown as d3.GeoPermissibleObjects;
  return cachedWorldCountries;
}

function getFeatureBounds(f: object): [[number, number], [number, number]] {
  let b = featureBoundsCache.get(f);
  if (!b) {
    b = d3.geoBounds(f as d3.GeoPermissibleObjects);
    featureBoundsCache.set(f, b);
  }
  return b;
}

function filterWorldForBounds(
  world: d3.GeoPermissibleObjects,
  minLon: number,
  maxLon: number,
  minLat: number,
  maxLat: number,
): d3.GeoPermissibleObjects {
  const fc = world as { type?: string; features?: object[] };
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) return world;
  const vMinLon = minLon - 28;
  const vMaxLon = maxLon + 28;
  const vMinLat = minLat - 18;
  const vMaxLat = maxLat + 18;
  const kept = fc.features.filter((f) => {
    const [[bMinLon, bMinLat], [bMaxLon, bMaxLat]] = getFeatureBounds(f);
    if (bMaxLat < vMinLat || bMinLat > vMaxLat) return false;
    if (bMinLon > bMaxLon) return true;
    return bMaxLon >= vMinLon && bMinLon <= vMaxLon;
  });
  return { type: 'FeatureCollection', features: kept } as unknown as d3.GeoPermissibleObjects;
}

function roundSvgPath(d: string | null | undefined): string {
  if (!d) return '';
  return d.replace(/-?\d+\.\d+/g, (m) => Number(m).toFixed(1));
}

function truncTreeLabel(name: string, maxLen = 22): string {
  return name.length > maxLen ? `${name.slice(0, maxLen - 1)}…` : name;
}

export function buildContext(data: U5AtlasData): CladeContext {
  const byClade = new Map<string, LookupClade>(data.lookup.map((c) => [c.clade, c]));
  const childrenByParent = new Map<string, LookupClade[]>();
  for (const c of data.lookup) {
    if (!c.parent) continue;
    let arr = childrenByParent.get(c.parent);
    if (!arr) {
      arr = [];
      childrenByParent.set(c.parent, arr);
    }
    arr.push(c);
  }
  for (const arr of childrenByParent.values()) {
    arr.sort((a, b) => b.global_testers - a.global_testers || a.clade.localeCompare(b.clade));
  }
  const fullPaths = buildFullPaths(data.lookup, ROOT_CLADE);
  const allAnc = [...data.ancient.geocoded, ...data.ancient.pending_coords];
  const burialIndex = buildBurialIndex(allAnc, (k) => fullPaths.get(k));
  const starburstSet = new Set(data.ltt.starbursts.map((s) => s.clade));
  const bottleneckSet = new Set(data.ltt.bottlenecks.map((b) => b.clade));
  return {
    data,
    byClade,
    childrenByParent,
    fullPaths,
    burialIndex,
    starburstSet,
    bottleneckSet,
    worldFeatures: loadWorldCountriesGeoJson(),
  };
}

export function renderTimelineSvg(
  c: LookupClade,
): { svg: string; renderedHorizons: typeof MTDNA_CLIMATE_HORIZONS } {
  if (c.formed_mean === null && c.tmrca_mean === null) {
    return { svg: '', renderedHorizons: [] };
  }
  const pts: number[] = [];
  if (c.formed_mean !== null) pts.push(c.formed_mean);
  if (c.tmrca_mean !== null) pts.push(c.tmrca_mean);
  if (c.tmrca_oldest !== null) pts.push(c.tmrca_oldest);
  if (c.tmrca_youngest !== null) pts.push(c.tmrca_youngest);

  const minRaw = Math.min(...pts);
  const maxRaw = Math.max(...pts);
  const coreSpan = Math.max(800, maxRaw - minRaw);
  const extendToPresent = minRaw >= -15000 && 2026 - minRaw <= Math.max(5000, coreSpan * 4.5);
  const domMin = minRaw - coreSpan * 0.14;
  const domMax = extendToPresent ? 2026 : maxRaw + coreSpan * 0.18;
  const xMin = 36;
  const xMax = 804;
  const trackW = xMax - xMin;
  const xOf = (y: number) => xMin + ((y - domMin) / Math.max(1, domMax - domMin)) * trackW;

  const trackY = 74;
  const axisY = 130;
  const color = c.color || '#7c3aed';
  const renderedHorizons: typeof MTDNA_CLIMATE_HORIZONS = [];

  const parts: string[] = [
    `<svg viewBox="0 0 840 148" role="img" aria-labelledby="tl-title tl-desc">`,
    `<title id="tl-title">Estimated age and bottleneck timeline for mtDNA ${esc(c.clade)}</title>`,
    `<desc id="tl-desc">Formed around ${esc(fmtYear(c.formed_mean))}, shared maternal ancestor around ${esc(fmtYear(c.tmrca_mean))}.</desc>`,
    `<rect x="${xMin}" y="${trackY - 18}" width="${trackW}" height="36" rx="6" class="svg-bg"/>`,
  ];

  for (const h of MTDNA_CLIMATE_HORIZONS) {
    if (h.end < domMin || h.start > domMax) continue;
    const x1 = Math.max(xMin, xOf(h.start));
    const x2 = Math.min(xMax, xOf(h.end));
    if (x2 - x1 < 2) continue;
    renderedHorizons.push(h);
    parts.push(`<rect x="${x1.toFixed(1)}" y="${trackY - 18}" width="${(x2 - x1).toFixed(1)}" height="36" fill="${esc(h.color)}" class="svg-horizon"><title>${esc(h.label)}: ${esc(h.note)}</title></rect>`);
  }

  parts.push(`<line x1="${xMin}" y1="${trackY}" x2="${xMax}" y2="${trackY}" stroke-width="2" class="svg-line"/>`);
  if (extendToPresent) {
    const xNow = xOf(2026);
    parts.push(
      `<line x1="${xNow.toFixed(1)}" y1="${trackY - 16}" x2="${xNow.toFixed(1)}" y2="${trackY + 18}" stroke-width="1.5" class="svg-line"/>`,
      `<text x="${xNow.toFixed(1)}" y="${axisY}" text-anchor="end" font-size="10.5" class="svg-muted">Present</text>`,
    );
  } else {
    parts.push(
      `<line x1="792" y1="${trackY}" x2="808" y2="${trackY}" stroke-width="1.5" stroke-dasharray="3 3" class="svg-line"/>`,
      `<text x="${xMax}" y="${axisY}" text-anchor="end" font-size="10.5" class="svg-muted">${esc(fmtYearShort(domMax))}</text>`,
    );
  }

  parts.push(`<text x="${xMin}" y="${axisY}" text-anchor="start" font-size="10.5" class="svg-muted">${esc(fmtYearShort(domMin))}</text>`);
  if (extendToPresent) {
    parts.push(`<text x="${((xMin + xMax) / 2).toFixed(1)}" y="${axisY}" text-anchor="middle" font-size="10.5" class="svg-muted">${esc(fmtYearShort((domMin + domMax) / 2))}</text>`);
  }

  const gap = c.formed_mean !== null && c.tmrca_mean !== null ? Math.max(0, c.tmrca_mean - c.formed_mean) : 0;
  if (c.formed_mean !== null && c.tmrca_mean !== null) {
    const xf = xOf(c.formed_mean);
    const xt = xOf(c.tmrca_mean);
    const spanW = Math.max(2, xt - xf);
    parts.push(`<rect x="${xf.toFixed(1)}" y="${trackY - 6}" width="${spanW.toFixed(1)}" height="12" rx="4" fill="${esc(color)}" opacity="${gap >= 1500 ? '0.45' : '0.32'}"/>`);
    if (gap >= 800 && spanW > 82) {
      parts.push(`<text x="${((xf + xt) / 2).toFixed(1)}" y="${trackY - 10}" text-anchor="middle" font-size="10" font-weight="600" class="svg-text">${esc(fmtCompact(gap))} yr gap</text>`);
    }
  }

  if (c.tmrca_oldest !== null && c.tmrca_youngest !== null) {
    const xl = xOf(Math.min(c.tmrca_oldest, c.tmrca_youngest));
    const xh = xOf(Math.max(c.tmrca_oldest, c.tmrca_youngest));
    parts.push(
      `<line x1="${xl.toFixed(1)}" y1="${trackY + 15}" x2="${xh.toFixed(1)}" y2="${trackY + 15}" stroke="${esc(color)}" stroke-width="2.5" stroke-linecap="round"/>`,
      `<line x1="${xl.toFixed(1)}" y1="${trackY + 11}" x2="${xl.toFixed(1)}" y2="${trackY + 19}" stroke="${esc(color)}" stroke-width="2"/>`,
      `<line x1="${xh.toFixed(1)}" y1="${trackY + 11}" x2="${xh.toFixed(1)}" y2="${trackY + 19}" stroke="${esc(color)}" stroke-width="2"/>`,
    );
  }

  const hasFormed = c.formed_mean !== null;
  const hasTmrca = c.tmrca_mean !== null;
  const xfRaw = hasFormed ? xOf(c.formed_mean!) : 0;
  const xtRaw = hasTmrca ? xOf(c.tmrca_mean!) : 0;
  const tooClose = hasFormed && hasTmrca && Math.abs(xtRaw - xfRaw) < 170;

  let formedLblX = xfRaw;
  let formedLblY = 24;
  let formedAnchor = 'middle';
  let tmrcaLblX = xtRaw;
  let tmrcaLblY = 24;
  let tmrcaAnchor = 'middle';

  if (tooClose) {
    if (xfRaw < 155) {
      formedLblY = 20;
      formedAnchor = 'start';
      formedLblX = Math.max(16, xfRaw);
      tmrcaLblY = 44;
      tmrcaAnchor = 'start';
      tmrcaLblX = Math.min(824, Math.max(xtRaw, formedLblX + 10));
    } else if (xtRaw > 685) {
      tmrcaLblY = 20;
      tmrcaAnchor = 'end';
      tmrcaLblX = Math.min(824, xtRaw);
      formedLblY = 44;
      formedAnchor = 'end';
      formedLblX = Math.max(16, Math.min(xfRaw, tmrcaLblX - 10));
    } else {
      formedLblY = 20;
      formedAnchor = 'end';
      formedLblX = Math.max(16, xfRaw);
      tmrcaLblY = 44;
      tmrcaAnchor = 'start';
      tmrcaLblX = Math.min(824, Math.max(xtRaw, xfRaw + 8));
    }
  } else {
    if (hasFormed) {
      formedAnchor = xfRaw < 120 ? 'start' : xfRaw > 720 ? 'end' : 'middle';
      formedLblX = Math.max(16, Math.min(824, xfRaw));
    }
    if (hasTmrca) {
      tmrcaAnchor = xtRaw < 120 ? 'start' : xtRaw > 720 ? 'end' : 'middle';
      tmrcaLblX = Math.max(16, Math.min(824, xtRaw));
    }
  }

  if (hasFormed) {
    parts.push(
      `<circle cx="${xfRaw.toFixed(1)}" cy="${trackY}" r="6" fill="var(--surface)" stroke="${esc(color)}" stroke-width="2.5"/>`,
      `<line x1="${xfRaw.toFixed(1)}" y1="${trackY - 7}" x2="${formedLblX.toFixed(1)}" y2="${formedLblY + 5}" stroke="${esc(color)}" stroke-width="1" stroke-dasharray="2 2"/>`,
      `<text x="${formedLblX.toFixed(1)}" y="${formedLblY}" text-anchor="${formedAnchor}" font-size="11" font-weight="600" class="svg-text">Formed ${esc(fmtYearShort(c.formed_mean!))}</text>`,
    );
  }
  if (hasTmrca) {
    parts.push(
      `<circle cx="${xtRaw.toFixed(1)}" cy="${trackY}" r="6.5" fill="${esc(color)}" stroke="var(--surface)" stroke-width="2"/>`,
      `<line x1="${xtRaw.toFixed(1)}" y1="${trackY - 7}" x2="${tmrcaLblX.toFixed(1)}" y2="${tmrcaLblY + 5}" stroke="${esc(color)}" stroke-width="1" stroke-dasharray="2 2"/>`,
      `<text x="${tmrcaLblX.toFixed(1)}" y="${tmrcaLblY}" text-anchor="${tmrcaAnchor}" font-size="11" font-weight="700" class="svg-text">TMRCA ${esc(fmtYearShort(c.tmrca_mean!))}</text>`,
    );
  }

  parts.push('</svg>');
  return { svg: parts.join(''), renderedHorizons };
}

export function renderMiniTreeSvg(
  c: LookupClade,
  parentModel: LookupClade | null,
  siblings: LookupClade[],
  children: LookupClade[],
  hasPage: Set<string>,
): string {
  const shownSiblings = siblings.slice(0, 4);
  const extraSiblings = Math.max(0, siblings.length - shownSiblings.length);
  const col2Nodes = [c, ...shownSiblings];
  const shownChildren = children.slice(0, 5);
  const extraChildren = Math.max(0, children.length - shownChildren.length);

  const nodeH = 46;
  const gapY = 10;
  const stepY = nodeH + gapY;
  const topY = 34;

  const col2H = col2Nodes.length * nodeH + Math.max(0, col2Nodes.length - 1) * gapY + (extraSiblings > 0 ? 24 : 0);
  const col3Count = Math.max(1, shownChildren.length);
  const col3H = col3Count * nodeH + Math.max(0, col3Count - 1) * gapY + (extraChildren > 0 ? 24 : 0);
  const bodyH = Math.max(col2H, col3H, 58);
  const svgH = topY + bodyH + 14;

  const col1X = 16;
  const col1W = 210;
  const col2X = 305;
  const col2W = 230;
  const col3X = 614;
  const col3W = 210;

  const allNodes = [c, ...(parentModel ? [parentModel] : []), ...shownSiblings, ...shownChildren];
  const maxTesters = Math.max(1, ...allNodes.map((n) => n.global_testers));

  const renderCard = (node: LookupClade, x: number, y: number, w: number, isCurrent: boolean): string => {
    const barTrackW = w - 18;
    const barW = node.global_testers > 0 ? Math.max(4, Math.round((barTrackW * node.global_testers) / maxTesters)) : 4;
    const tmrcaStr = node.tmrca_mean !== null ? ` · ${fmtYearShort(node.tmrca_mean)}` : '';
    const sub = `${fmtCompact(node.global_testers)} ${node.global_testers === 1 ? 'tester' : 'testers'}${tmrcaStr}`;
    const boxCls = isCurrent ? 'tree-box-cur' : 'tree-box';
    const titleFill = isCurrent ? 'var(--accent)' : 'var(--ink)';
    const inner = `<rect x="${x}" y="${y}" width="${w}" height="${nodeH}" rx="8" class="${boxCls}"/>
<title>${esc(node.clade)} (${node.global_testers.toLocaleString('en')} global testers)</title>
<text x="${x + 10}" y="${y + 18}" font-size="11.5" font-weight="700" fill="${titleFill}">${esc(truncTreeLabel(node.clade))}</text>
<text x="${x + 10}" y="${y + 32}" font-size="9.8" class="svg-muted">${esc(sub)}</text>
<rect x="${x + 9}" y="${y + 38}" width="${barTrackW}" height="4" rx="2" class="tree-bar-track"/>
<rect x="${x + 9}" y="${y + 38}" width="${barW}" height="4" rx="2" fill="${esc(node.color || '#7c3aed')}" opacity="${node.global_testers > 0 ? '0.9' : '0.35'}"/>`;
    if (!isCurrent && hasPage.has(node.clade)) {
      return `<a href="../${encodeURIComponent(cladeSlug(node.clade))}/" class="tree-link">${inner}</a>`;
    }
    return inner;
  };

  const parts: string[] = [
    `<div class="svg-wrap tree-wrap"><svg viewBox="0 0 840 ${svgH}" role="img" aria-label="Local mtDNA phylogeny mini-tree around ${esc(c.clade)}">`,
    `<text x="${col1X}" y="20" font-size="10" font-weight="700" class="svg-muted">PARENT</text>`,
    `<text x="${col2X}" y="20" font-size="10" font-weight="700" class="svg-muted">${shownSiblings.length ? 'CLADE &amp; SIBLINGS' : 'CURRENT CLADE'}</text>`,
    `<text x="${col3X}" y="20" font-size="10" font-weight="700" class="svg-muted">SUB-BRANCHES</text>`,
  ];

  const parentY = topY + Math.max(0, Math.round((col2Nodes.length * nodeH + Math.max(0, col2Nodes.length - 1) * gapY - nodeH) / 2));
  const parentMidY = parentY + nodeH / 2;
  const curMidY = topY + nodeH / 2;

  col2Nodes.forEach((_, idx) => {
    const nMidY = topY + idx * stepY + nodeH / 2;
    const x1 = col1X + col1W;
    const cx = (x1 + col2X) / 2;
    parts.push(`<path d="M ${x1} ${parentMidY} C ${cx} ${parentMidY}, ${cx} ${nMidY}, ${col2X} ${nMidY}" class="${idx === 0 ? 'tree-edge-cur' : 'tree-edge'}"/>`);
  });

  if (shownChildren.length > 0) {
    shownChildren.forEach((_, idx) => {
      const cMidY = topY + idx * stepY + nodeH / 2;
      const x1 = col2X + col2W;
      const cx = (x1 + col3X) / 2;
      parts.push(`<path d="M ${x1} ${curMidY} C ${cx} ${curMidY}, ${cx} ${cMidY}, ${col3X} ${cMidY}" class="tree-edge-cur"/>`);
    });
  } else {
    parts.push(`<line x1="${col2X + col2W}" y1="${curMidY}" x2="${col3X}" y2="${curMidY}" class="tree-edge" stroke-dasharray="4 3"/>`);
  }

  if (parentModel) {
    parts.push(renderCard(parentModel, col1X, parentY, col1W, false));
  } else if (c.parent) {
    const box = `<rect x="${col1X}" y="${parentY}" width="${col1W}" height="${nodeH}" rx="8" class="tree-box-muted"/>
<text x="${col1X + 10}" y="${parentY + 19}" font-size="11.5" font-weight="700" class="svg-text">${esc(truncTreeLabel(c.parent))}</text>
<text x="${col1X + 10}" y="${parentY + 33}" font-size="9.8" class="svg-muted">Upstream Mitotree parent</text>`;
    parts.push(hasPage.has(c.parent) ? `<a href="../${encodeURIComponent(cladeSlug(c.parent))}/" class="tree-link">${box}</a>` : box);
  } else {
    parts.push(
      `<rect x="${col1X}" y="${parentY}" width="${col1W}" height="${nodeH}" rx="8" class="tree-box-muted"/>`,
      `<text x="${col1X + 10}" y="${parentY + 19}" font-size="11" font-weight="600" class="svg-muted">Root of U5 atlas</text>`,
      `<text x="${col1X + 10}" y="${parentY + 33}" font-size="9.8" class="svg-muted">Descends from mtDNA U</text>`,
    );
  }

  col2Nodes.forEach((n, idx) => parts.push(renderCard(n, col2X, topY + idx * stepY, col2W, idx === 0)));
  if (extraSiblings > 0) {
    parts.push(`<a href="#sec-siblings" class="tree-link"><text x="${col2X + 4}" y="${topY + col2Nodes.length * stepY + 12}" font-size="10.5" font-weight="600" fill="var(--accent)">+${extraSiblings} more siblings ↓</text></a>`);
  }

  if (shownChildren.length > 0) {
    shownChildren.forEach((ch, idx) => parts.push(renderCard(ch, col3X, topY + idx * stepY, col3W, false)));
    if (extraChildren > 0) {
      parts.push(`<a href="#sec-kids" class="tree-link"><text x="${col3X + 4}" y="${topY + shownChildren.length * stepY + 12}" font-size="10.5" font-weight="600" fill="var(--accent)">+${extraChildren} more sub-branches ↓</text></a>`);
    }
  } else {
    parts.push(
      `<rect x="${col3X}" y="${topY}" width="${col3W}" height="${nodeH}" rx="8" class="tree-box-muted"/>`,
      `<text x="${col3X + 10}" y="${topY + 19}" font-size="11" font-weight="600" class="svg-muted">Terminal leaf</text>`,
      `<text x="${col3X + 10}" y="${topY + 33}" font-size="9.8" class="svg-muted">0 sub-branches in snapshot</text>`,
    );
  }
  parts.push('</svg></div>');
  return parts.join('');
}

export function renderBurialTimelineSvg(samples: AncientSample[], shared: string, accentColor: string): string {
  const dated = samples.filter((s) => s.year_mean !== null && Number.isFinite(s.year_mean));
  if (dated.length < 2) return '';
  const years = dated.map((s) => s.year_mean!);
  const minY = Math.min(...years);
  const maxY = Math.max(...years);
  const span = Math.max(200, maxY - minY);
  const domMin = minY - span * 0.08;
  const domMax = maxY + span * 0.08;
  const xOf = (y: number) => 36 + ((y - domMin) / Math.max(1, domMax - domMin)) * 768;
  const dots = dated
    .map((s) => {
      const cx = xOf(s.year_mean!).toFixed(1);
      return `<circle cx="${cx}" cy="30" r="6" fill="${esc(s.color || accentColor)}" stroke="var(--surface)" stroke-width="1.8" opacity="0.9"><title>${esc(s.name)} (${esc(fmtYear(s.year_mean))}${s.country ? `, ${esc(s.country)}` : ''})</title></circle>`;
    })
    .join('');
  return `<div class="svg-wrap"><svg viewBox="0 0 840 68" role="img" aria-label="Timeline of oldest ancient burials sharing ${esc(shared)}">
<rect x="36" y="16" width="768" height="28" rx="6" class="svg-bg"/>
<line x1="36" y1="30" x2="804" y2="30" stroke-width="1.5" class="svg-line"/>
${dots}
<text x="36" y="60" text-anchor="start" font-size="10.5" class="svg-muted">${esc(fmtYearShort(minY))}</text>
<text x="420" y="60" text-anchor="middle" font-size="10.5" class="svg-muted">Oldest mapped U5 burials sharing ${esc(shared)}</text>
<text x="804" y="60" text-anchor="end" font-size="10.5" class="svg-muted">${esc(fmtYearShort(maxY))}</text>
</svg></div>`;
}

export function renderMiniMapSvg(
  nearest: BurialMatch | null,
  accentColor: string,
  worldFeatures: d3.GeoPermissibleObjects,
): string {
  if (!nearest || nearest.total === 0) return '';
  const listedPins: { sample: AncientSample; label: string }[] = [];
  nearest.samples.forEach((s, idx) => {
    if (hasValidCoords(s)) listedPins.push({ sample: s, label: String(idx + 1) });
  });
  const usingFallback = listedPins.length === 0 && nearest.geocodedSamples.length > 0;
  const pins = usingFallback
    ? nearest.geocodedSamples.map((s, idx) => ({ sample: s, label: `G${idx + 1}` }))
    : listedPins;

  if (!pins.length) {
    return `<p class="map-fallback muted">No geocoded coordinates recorded at or below <strong>${esc(nearest.shared)}</strong> yet &mdash; ${nearest.total} pending-coordinate ${nearest.total === 1 ? 'record is' : 'records are'} listed below.</p>`;
  }

  const W = 840;
  const H = 290;
  const lons = pins.map((p) => p.sample.lon!);
  const lats = pins.map((p) => p.sample.lat!);
  const rawMinLon = Math.min(...lons);
  const rawMaxLon = Math.max(...lons);
  const rawMinLat = Math.min(...lats);
  const rawMaxLat = Math.max(...lats);
  const lonSpan = rawMaxLon - rawMinLon;
  const latSpan = rawMaxLat - rawMinLat;

  const padLon = Math.max(9, lonSpan * 0.25);
  const padLat = Math.max(5.5, latSpan * 0.28);
  const minLon = Math.max(-175, rawMinLon - padLon);
  const maxLon = Math.min(175, rawMaxLon + padLon);
  const minLat = Math.max(-60, rawMinLat - padLat);
  const maxLat = Math.min(78, rawMaxLat + padLat);

  const bbox: d3.GeoPermissibleObjects = lonSpan > 180
    ? { type: 'Sphere' }
    : {
        type: 'Feature',
        geometry: {
          type: 'MultiPoint',
          coordinates: [[minLon, minLat], [maxLon, maxLat]],
        },
        properties: {},
      };
  const scopedWorld = lonSpan > 180 ? worldFeatures : filterWorldForBounds(worldFeatures, minLon, maxLon, minLat, maxLat);
  const proj = (lonSpan > 180 ? d3.geoNaturalEarth1() : d3.geoMercator()).fitExtent(
    [[18, 16], [W - 18, H - 16]],
    bbox,
  );
  const pathGen = d3.geoPath(proj);
  const landD = roundSvgPath(pathGen(scopedWorld));

  const seenXY = new Map<string, number>();
  const pinMarkup = pins
    .map(({ sample: s, label }) => {
      const raw = proj([s.lon!, s.lat!]) || [W / 2, H / 2];
      const key = `${Math.round(raw[0] / 8)}_${Math.round(raw[1] / 8)}`;
      const dup = seenXY.get(key) ?? 0;
      seenXY.set(key, dup + 1);
      const ang = dup * 2.3999632;
      const rad = dup ? Math.sqrt(dup) * 11 : 0;
      const cx = raw[0] + Math.cos(ang) * rad;
      const cy = raw[1] + Math.sin(ang) * rad;
      const r = label.length > 1 ? 10.5 : 9;
      return `<g><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${esc(s.color || accentColor)}" stroke="var(--surface)" stroke-width="1.8"><title>${esc(label)}: ${esc(s.name)} (${esc(fmtYear(s.year_mean))}, ${esc(s.site || s.country || '')})</title></circle><text x="${cx.toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" text-anchor="middle" font-size="${label.length > 1 ? '8.5' : '9.5'}" font-weight="700" fill="#fff">${esc(label)}</text></g>`;
    })
    .join('');

  const keyNote = usingFallback
    ? `<p class="map-key faint">Pins <strong>G1–G${pins.length}</strong> show nearest geocoded burials under <strong>${esc(nearest.shared)}</strong> (oldest listed rows lack coordinates).</p>`
    : `<p class="map-key faint">Numbered pins match the burial list below (<strong>${pins.length}</strong> geocoded of ${nearest.total} sharing <strong>${esc(nearest.shared)}</strong>).</p>`;

  return `${keyNote}<div class="svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Regional map of ancient burials sharing ${esc(nearest.shared)}">
<rect x="0" y="0" width="${W}" height="${H}" rx="10" class="mm-ocean"/>
<path d="${landD}" class="mm-land"/>
${pinMarkup}
</svg></div>`;
}

export function buildResearchGuidance(c: LookupClade, data: U5AtlasData): string[] {
  const tips: string[] = [];
  const gap = c.bottleneck_yrs ?? (c.formed_mean !== null && c.tmrca_mean !== null ? Math.max(0, c.tmrca_mean - c.formed_mean) : null);
  if (hasBackMutation(c)) {
    const bm = c.own_variants.filter((v) => v.is_back_mutation || v.name.includes('!')).map((v) => v.name).join(', ');
    tips.push(`Back-mutation alert (${bm}): HVR1/HVR2 reversals flip back and forth across unrelated lines. Never assign a tester to ${c.clade} from HVR results alone — confirm with a slow Coding SNP on mtFull Sequence.`);
  }
  const coding = c.own_variants.filter((v) => v.region.toLowerCase() === 'coding').map((v) => v.name);
  if (coding.length) {
    tips.push(`Coding SNP verification anchor: ${coding.join(', ')} provides stable, low-recurrence confirmation for placing mtFull Sequence kits on ${c.clade}.`);
  }
  if (gap !== null && gap >= 1500) {
    tips.push(`Deep maternal bottleneck (${gap.toLocaleString('en')} yrs from formation to TMRCA): the older formation date does not pinpoint when this line arrived in a modern country. Only younger subclades and ancient burials narrow regional arrival.`);
  }
  if (c.children_count === 0) {
    tips.push(`Terminal leaf (${c.global_testers.toLocaleString('en')} global testers): recruiting a known maternal-line cousin for FTDNA mtFull Sequence testing can split private variants into a younger genealogical branch.`);
  }
  if (c.ie_count >= 1 && c.global_testers > 0) {
    const ieShare = (c.ie_count / c.global_testers) * 100;
    if (ieShare >= 15) {
      tips.push(`Notable Ireland enrichment: ${c.ie_count} of ${c.global_testers} global ${c.clade} testers (${ieShare.toFixed(1)}%) report Ireland as Earliest Known Ancestor, well above U5's overall Ireland baseline.`);
    }
  }
  tips.push(`Compare upstream & macro context in the U5 mtDNA Project (FTDNA), World mtDNA Atlas (Mitotree L), and Ireland mtDNA Atlas (${data.meta.tree_name}).`);
  return tips;
}

export function buildCitationText(c: LookupClade, data: U5AtlasData): string {
  const day = data.meta.generated_at_utc.slice(0, 10);
  const slug = cladeSlug(c.clade);
  return `mtDNA Haplogroup ${c.clade} — U5 Deep mtDNA Atlas. Aggregate view of FTDNA Discover ${data.meta.tree_name} (snapshot ${day}) and published academic ancient DNA records. ${BASE_URL}/clade/${encodeURIComponent(slug)}/`;
}

export function buildForumSummary(
  c: LookupClade,
  data: U5AtlasData,
  nearest: BurialMatch | null,
): { markdown: string; bbcode: string } {
  const slug = cladeSlug(c.clade);
  const url = `${BASE_URL}/clade/${encodeURIComponent(slug)}/`;
  const vars = c.own_variants.map((v) => `${v.name} (${v.region})`).join(', ') || 'none listed';
  const topCountries = c.countries.filter((r) => r.count > 0 && !r.is_diaspora).slice(0, 3).map((r) => `${r.country} ${fmtPct(r.prevalence_pct)}`).join(', ');
  const ancLine = nearest ? `${nearest.total} ancient burials share ${nearest.shared} (oldest: ${nearest.samples[0].name}, ${fmtYear(nearest.samples[0].year_mean)})` : 'no ancient burials mapped yet';
  const md = [
    `**mtDNA ${c.clade}** (${c.group})`,
    `- Global testers: **${c.global_testers.toLocaleString('en')}** · Ireland-EKA: **${c.ie_count}**`,
    `- Formed: **${fmtYear(c.formed_mean)}** · TMRCA: **${fmtYear(c.tmrca_mean)}**${c.bottleneck_yrs ? ` (${c.bottleneck_yrs.toLocaleString('en')} yr span)` : ''}`,
    `- Defining mutations: \`${vars}\``,
    topCountries ? `- Top homelands: ${topCountries}` : null,
    `- Ancient DNA: ${ancLine}`,
    `- Full dossier: ${url}`,
  ].filter(Boolean).join('\n');
  const bb = [
    `[b]mtDNA ${c.clade}[/b] (${c.group})`,
    `• Global testers: [b]${c.global_testers.toLocaleString('en')}[/b] | Ireland-EKA: [b]${c.ie_count}[/b]`,
    `• Formed: [b]${fmtYear(c.formed_mean)}[/b] | TMRCA: [b]${fmtYear(c.tmrca_mean)}[/b]`,
    `• Defining mutations: [font=monospace]${vars}[/font]`,
    topCountries ? `• Top homelands: ${topCountries}` : null,
    `• Ancient DNA: ${ancLine}`,
    `• Full dossier: [url=${url}]${url}[/url]`,
  ].filter(Boolean).join('\n');
  return { markdown: md, bbcode: bb };
}

export function buildStylesheet(): string {
  const duskVars = `--bg:#16181d;--surface:#1e2128;--surface-alt:#252932;--border:#2e3440;--border-strong:#3e4554;--ink:#e6e2da;--ink-muted:#b6b3aa;--ink-faint:#9a978f;--accent:#a78bfa;--accent-soft:#251f3d;--warn-bg:#382b12;--warn-fg:#fcd34d;--warn-line:#d97706;--mm-ocean:#19202b;--mm-land:#2b303a;--mm-border:#475569;--ok-bg:#143326;--ok-fg:#6ee7b7`;
  return `:root{color-scheme:light;--bg:#faf9f6;--surface:#ffffff;--surface-alt:#f4f3ef;--border:#e2e8f0;--border-strong:#cbd5e1;--ink:#0f172a;--ink-muted:#475569;--ink-faint:#5a6672;--accent:#7c3aed;--accent-soft:#f3e8ff;--warn-bg:#fef3c7;--warn-fg:#92400e;--warn-line:#f59e0b;--mm-ocean:#edf3f8;--mm-land:#e5e2d9;--mm-border:#cbd5e1;--ok-bg:#dcfce7;--ok-fg:#166534;--font-serif:Georgia,"Iowan Old Style","Palatino Linotype",serif;--font-sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--font-mono:ui-monospace,SFMono-Regular,Menlo,monospace}
html[data-theme="dusk"]{color-scheme:dark;${duskVars}}
@media(prefers-color-scheme:dark){html:not([data-theme="light"]){color-scheme:dark;${duskVars}}}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 var(--font-sans);-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-underline-offset:2px}
a:hover{text-decoration-thickness:2px}
a:focus-visible,button:focus-visible,summary:focus-visible,input:focus-visible,select:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
code{font-family:var(--font-mono);font-size:.9em}
.suite-bar{background:var(--surface);border-bottom:1px solid var(--border);font-size:.82rem}
.suite-inner,.wrap{max-width:940px;margin:0 auto;padding:0 1.25rem}
.suite-inner{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-height:42px;flex-wrap:wrap;padding-block:.35rem}
.suite-links,.suite-actions{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}
.suite-label{font-weight:700;color:var(--ink-faint);margin-right:.2rem}
.suite-links a,.suite-dir{padding:.2rem .5rem;border-radius:6px;text-decoration:none;white-space:nowrap;color:var(--ink-muted)}
.suite-dir{font-weight:600}
.suite-links a:hover,.suite-dir:hover{background:var(--surface-alt);color:var(--ink)}
.suite-cur{padding:.2rem .5rem;border-radius:6px;background:var(--accent-soft);color:var(--accent);font-weight:600;white-space:nowrap}
.theme-btn{display:inline-flex;align-items:center;gap:.25rem;min-height:32px;padding:.2rem .6rem;border-radius:6px;border:1px solid var(--border-strong);background:var(--surface-alt);color:var(--ink);font:600 .8rem/1.2 var(--font-sans);cursor:pointer;white-space:nowrap}
.theme-btn:hover{border-color:var(--accent);color:var(--accent)}
.crumbs{padding:1rem 0 .25rem;font-size:.85rem;color:var(--ink-muted);display:flex;flex-wrap:wrap;gap:.3rem;align-items:center}
.crumbs a{color:var(--ink-muted);text-decoration:none}
.crumbs a:hover{color:var(--accent);text-decoration:underline}
.hero{padding:.75rem 0 1.2rem;border-bottom:1px solid var(--border)}
.badges{display:flex;flex-wrap:wrap;gap:.4rem;margin-bottom:.6rem;align-items:center}
.badge{display:inline-flex;align-items:center;gap:.35rem;font-size:.76rem;font-weight:600;padding:.18rem .58rem;border-radius:999px;background:var(--surface-alt);color:var(--ink-muted);border:1px solid var(--border)}
.badge-dot{width:.5rem;height:.5rem;border-radius:50%;flex:none}
.badge-accent{background:var(--accent-soft);color:var(--accent);border-color:transparent}
.badge-warn{background:var(--warn-bg);color:var(--warn-fg);border-color:var(--warn-line)}
.badge-ok{background:var(--ok-bg);color:var(--ok-fg);border-color:transparent}
h1{font:700 clamp(1.75rem,4vw,2.45rem)/1.15 var(--font-serif);margin:.15rem 0 .35rem;letter-spacing:-.015em}
h2{font:700 1.22rem/1.3 var(--font-serif);margin:0 0 .55rem}
.subtitle{margin:0 0 .4rem;font-size:1.03rem;color:var(--ink-muted)}
.lead{margin:.4rem 0 1rem;max-width:74ch;font-size:1rem;line-height:1.6}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.8rem}
.cite-actions{display:flex;flex-wrap:wrap;align-items:center;gap:.45rem;margin-top:.6rem}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.35rem;min-height:40px;padding:.48rem .92rem;border-radius:8px;font:600 .88rem/1.2 var(--font-sans);text-decoration:none;border:1px solid var(--border-strong);background:var(--surface);color:var(--ink)}
.btn:hover{background:var(--surface-alt)}
.btn-primary{background:var(--accent);color:#fff;border-color:transparent}
html[data-theme="dusk"] .btn-primary{color:#0f172a}
@media(prefers-color-scheme:dark){html:not([data-theme="light"]) .btn-primary{color:#0f172a}}
.btn-primary:hover{filter:brightness(1.06)}
.btn-ghost{background:transparent;border-color:var(--border);color:var(--accent)}
.btn-tool{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:.35rem .72rem;border-radius:7px;border:1px solid var(--border-strong);background:var(--surface-alt);color:var(--ink);font:600 .82rem/1.2 var(--font-sans);cursor:pointer}
.btn-tool:hover{border-color:var(--accent);color:var(--accent)}
.copy-status{font-size:.82rem;font-weight:600;color:var(--accent);min-height:1.2em}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:.65rem;margin:1.2rem 0}
.kpis[data-kpi-count="6"]{grid-template-columns:repeat(3,minmax(0,1fr))}
.kpi{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:.72rem .88rem;min-width:0}
.kpi-val{font-size:1.18rem;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25}
.kpi-lbl{font-size:.76rem;color:var(--ink-faint);margin-top:.15rem}
.kpi-sub{font-size:.75rem;color:var(--ink-muted);margin-top:.12rem;line-height:1.25}
.panel{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:1.15rem 1.25rem;margin:1.05rem 0}
.panel-head{display:flex;justify-content:space-between;align-items:baseline;gap:.75rem;flex-wrap:wrap;margin-bottom:.55rem}
.panel-head h2{margin:0}
.muted{color:var(--ink-muted);font-size:.9rem}
.faint{color:var(--ink-faint);font-size:.82rem}
.note{background:var(--accent-soft);border-left:3px solid var(--accent);border-radius:6px;padding:.55rem .8rem;font-size:.88rem;margin:.55rem 0}
.note-warn{background:var(--warn-bg);color:var(--warn-fg);border-left:3px solid var(--warn-line)}
.svg-wrap{width:100%;overflow-x:auto;margin:.35rem 0 .25rem}
.svg-wrap svg{display:block;width:100%;height:auto;max-width:100%;font-family:var(--font-sans)}
.svg-bg{fill:var(--surface-alt)}
.svg-line{stroke:var(--border-strong)}
.svg-text{fill:var(--ink)}
.svg-muted{fill:var(--ink-faint)}
.svg-horizon{opacity:.28}
.horizon-legend{display:flex;flex-wrap:wrap;gap:.35rem .55rem;margin:.55rem 0 .2rem}
.horizon-chip{display:inline-flex;align-items:center;gap:.35rem;padding:.18rem .52rem;border-radius:999px;border:1px solid var(--border);background:var(--surface-alt);font-size:.78rem;color:var(--ink-muted)}
.horizon-swatch{width:.62rem;height:.62rem;border-radius:2px;flex:none;opacity:.85}
.tree-wrap{margin-top:.7rem}
.tree-box{fill:var(--surface-alt);stroke:var(--border-strong);stroke-width:1.1}
.tree-box-cur{fill:var(--accent-soft);stroke:var(--accent);stroke-width:2}
.tree-box-muted{fill:var(--surface-alt);stroke:var(--border-strong);stroke-width:1;stroke-dasharray:4 3}
.tree-link{text-decoration:none;cursor:pointer}
.tree-link:hover .tree-box{stroke:var(--accent);stroke-width:1.6}
.tree-edge{fill:none;stroke:var(--border-strong);stroke-width:1.5}
.tree-edge-cur{fill:none;stroke:var(--accent);stroke-width:2;opacity:.75}
.tree-bar-track{fill:var(--border);opacity:.65}
.mm-ocean{fill:var(--mm-ocean)}
.mm-land{fill:var(--mm-land);stroke:var(--mm-border);stroke-width:.7;stroke-linejoin:round}
.map-key{margin:.35rem 0 .45rem}
.map-fallback{padding:.6rem .8rem;border-radius:8px;background:var(--surface-alt);border:1px solid var(--border);margin:.4rem 0 .6rem;font-size:.88rem}
.burial-num{display:inline-flex;align-items:center;justify-content:center;min-width:1.45rem;height:1.35rem;padding:0 .35rem;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:.74rem;font-weight:700;margin-right:.4rem;vertical-align:middle}
.geo-callouts{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:.6rem;margin:.45rem 0 .8rem}
.geo-callout{background:var(--surface-alt);border:1px solid var(--border);border-radius:9px;padding:.58rem .78rem}
.geo-callout-lbl{font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--ink-faint);font-weight:700}
.geo-callout-val{font-size:1rem;font-weight:700;margin-top:.12rem}
.geo-callout-sub{font-size:.78rem;color:var(--ink-muted);margin-top:.1rem}
.geo-pill{display:inline-block;margin-left:.38rem;padding:.08rem .42rem;border-radius:999px;font-size:.7rem;font-weight:600;vertical-align:middle}
.geo-pill-homeland{background:var(--ok-bg);color:var(--ok-fg)}
.geo-pill-diaspora{background:var(--surface-alt);color:var(--ink-muted);border:1px solid var(--border)}
.scroll-x{overflow-x:auto;-webkit-overflow-scrolling:touch}
table{width:100%;border-collapse:collapse;font-size:.89rem}
th,td{padding:.46rem .55rem .46rem 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:middle}
th{font-size:.76rem;text-transform:uppercase;letter-spacing:.03em;color:var(--ink-faint);font-weight:600}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr:last-child td{border-bottom:none}
.bar-cell{width:26%;min-width:96px;padding-right:.65rem}
.bar-track{height:9px;background:var(--surface-alt);border-radius:5px;overflow:hidden}
.bar-fill{height:100%;border-radius:5px;background:var(--accent)}
.chain{font-family:var(--font-mono);font-size:.86rem;line-height:1.9;overflow-wrap:anywhere;margin:.2rem 0}
.chain a{text-decoration:none;padding:.08rem .28rem;border-radius:4px;background:var(--surface-alt)}
.chain strong{padding:.08rem .32rem;border-radius:4px;background:var(--accent-soft);color:var(--accent)}
.chain .sep{color:var(--ink-faint);margin:0 .12rem}
.chips{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.4rem}
.chip{display:inline-flex;align-items:center;gap:.35rem;padding:.24rem .6rem;border-radius:999px;border:1px solid var(--border);background:var(--surface-alt);color:var(--ink);font-size:.82rem;text-decoration:none}
.chip-warn{background:var(--warn-bg);color:var(--warn-fg);border-color:var(--warn-line)}
.chip-ok{background:var(--ok-bg);color:var(--ok-fg);border-color:transparent}
.chip-pair{display:inline-flex;align-items:stretch;border-radius:999px;border:1px solid var(--border);background:var(--surface-alt);overflow:hidden}
.chip-pair a{display:inline-flex;align-items:center;gap:.3rem;padding:.22rem .52rem;color:var(--ink);font-size:.82rem;text-decoration:none}
.chip-pair a:hover{color:var(--accent);background:var(--accent-soft)}
.chip-pair .chip-vs{padding:.22rem .46rem;border-left:1px solid var(--border);color:var(--accent);font-size:.72rem;font-weight:700;text-transform:uppercase}
.vs-link{display:inline-flex;align-items:center;padding:.12rem .42rem;border-radius:6px;border:1px solid var(--border);background:var(--surface-alt);color:var(--accent);font-size:.74rem;font-weight:700;text-decoration:none;text-transform:uppercase}
.vs-link:hover{border-color:var(--accent);background:var(--accent-soft)}
.burial-list{list-style:none;margin:.5rem 0 0;padding:0}
.burial-list li{padding:.62rem 0;border-bottom:1px solid var(--border)}
.burial-list li:last-child{border-bottom:none}
.burial-top{display:flex;justify-content:space-between;align-items:baseline;gap:.75rem;flex-wrap:wrap}
.burial-meta{font-size:.85rem;color:var(--ink-muted);margin-top:.14rem}
.burial-cite{font-size:.79rem;color:var(--ink-faint);margin-top:.1rem}
.guidance-list{margin:.35rem 0 0;padding-left:1.2rem;font-size:.92rem}
.guidance-list li{margin:.28rem 0;color:var(--ink-muted)}
.also-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.65rem;margin-top:.45rem}
.also-card{display:block;padding:.68rem .85rem;border:1px solid var(--border);border-radius:8px;text-decoration:none;background:var(--surface-alt);color:var(--ink)}
.also-card:hover{border-color:var(--accent)}
.also-card strong{display:block;color:var(--accent);font-size:.92rem}
.also-card span{display:block;font-size:.8rem;color:var(--ink-muted);margin-top:.1rem}
.idx-controls{display:flex;flex-wrap:wrap;gap:.55rem;align-items:center;margin:.9rem 0 .6rem}
.idx-controls input[type="search"]{flex:1 1 220px;max-width:360px;min-height:40px;padding:.42rem .8rem;border:2px solid var(--accent);border-radius:9px;background:var(--surface);color:var(--ink);font:500 .92rem var(--font-sans)}
.idx-controls select{min-height:40px;padding:.38rem .6rem;border:1px solid var(--border-strong);border-radius:9px;background:var(--surface);color:var(--ink);font:500 .86rem var(--font-sans);cursor:pointer}
.idx-traits{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .75rem;align-items:center}
.trait-btn{min-height:32px;padding:.2rem .7rem;border-radius:999px;border:1px solid var(--border-strong);background:var(--surface);color:var(--ink-muted);font:600 .8rem var(--font-sans);cursor:pointer}
.trait-btn[aria-pressed="true"]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}
.ranked-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.55rem}
.ranked-card{display:flex;align-items:center;gap:.65rem;padding:.55rem .72rem;border:1px solid var(--border);border-radius:9px;background:var(--surface);text-decoration:none;color:var(--ink);min-width:0}
.ranked-card:hover{border-color:var(--accent);background:var(--accent-soft)}
.rank-num{flex:none;min-width:2.2rem;text-align:center;font:700 .78rem var(--font-mono);color:var(--ink-faint);background:var(--surface-alt);border-radius:6px;padding:.18rem .32rem}
.ranked-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:.12rem}
.ranked-top strong{color:var(--accent);font-family:var(--font-mono);font-size:.9rem;overflow-wrap:anywhere}
.ranked-sub{font-size:.78rem;color:var(--ink-muted);line-height:1.3;overflow-wrap:anywhere}
.metric-pill{flex:none;padding:.18rem .5rem;border-radius:999px;background:var(--accent-soft);color:var(--accent);font:700 .76rem var(--font-sans);white-space:nowrap}
.idx-empty{padding:1.1rem;border:1px dashed var(--border-strong);border-radius:10px;background:var(--surface-alt);color:var(--ink-muted);text-align:center}
footer{margin-top:2rem;padding:1.1rem 0 2.2rem;border-top:1px solid var(--border);font-size:.82rem;color:var(--ink-faint);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.75rem}
@media(max-width:640px){
  .suite-inner,.wrap{padding:0 .9rem}
  .panel{padding:.92rem}
  .kpis,.kpis[data-kpi-count="6"]{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ranked-grid{grid-template-columns:minmax(0,1fr)}
  .actions .btn,.cite-actions .btn-tool{flex:1 1 45%}
  .idx-controls input[type="search"]{flex:1 1 100%;max-width:none}
  .idx-controls select{flex:1 1 45%;min-width:0}
}
@page{size:auto;margin:11mm}
@media print{
  :root,html[data-theme="dusk"],html[data-theme="light"]{color-scheme:light;--bg:#fff;--surface:#fff;--surface-alt:#f6f6f4;--border:#cbd5e1;--border-strong:#94a3b8;--ink:#0f172a;--ink-muted:#334155;--ink-faint:#475569;--accent:#7c3aed;--accent-soft:#f3e8ff;--warn-bg:#fef3c7;--warn-fg:#92400e;--warn-line:#f59e0b;--mm-ocean:#edf3f8;--mm-land:#e5e2d9;--mm-border:#cbd5e1;--ok-bg:#dcfce7;--ok-fg:#166534}
  body{background:#fff;color:#0f172a;font-size:10pt;line-height:1.4}
  a{color:#0f172a;text-decoration:none}
  .suite-bar,.crumbs,.actions,.cite-actions,.vs-link,.chip-vs,.also-grid,footer{display:none!important}
  .wrap{max-width:100%;padding:0}
  .panel,.kpi{break-inside:avoid}
}`;
}

const THEME_JS = `<script>(function(){var b=document.getElementById('tb'),k='mtdna-atlas-theme';function ap(t){if(t==='dusk'){document.documentElement.setAttribute('data-theme','dusk');if(b)b.textContent='☀ Paper';}else{document.documentElement.removeAttribute('data-theme');if(b)b.textContent='◐ Dusk';}try{localStorage.setItem(k,t);}catch(e){}}var s=null;try{s=localStorage.getItem(k);}catch(e){}ap(s==='dusk'?'dusk':'paper');if(b)b.onclick=function(){ap(document.documentElement.getAttribute('data-theme')==='dusk'?'paper':'dusk');};})();</script>`;

const HITS_BADGE = `<a href="https://hits.sh/davrock.github.io/u5-mtdna-atlas/" target="_blank" rel="noopener"><img src="https://hits.sh/davrock.github.io/u5-mtdna-atlas.svg?style=flat-square&amp;label=Visits&amp;color=7c3aed&amp;labelColor=0f172a" alt="Page visits counter" height="20"/></a>`;

const SUITE_BAR = (isDir = false) => `<nav class="suite-bar" aria-label="mtDNA Atlas Suite"><div class="suite-inner"><div class="suite-links"><span class="suite-label">mtDNA</span><a href="https://davrock.github.io/mtdna-world-atlas/">World</a><a href="https://davrock.github.io/ireland-mtdna-atlas/">Ireland</a><a href="${isDir ? '../' : '../../'}" class="suite-cur">U5 mtDNA</a><a href="https://davrock.github.io/ydna-world-atlas/" target="_blank" rel="noopener">Y-DNA Suite &nearr;</a></div><div class="suite-actions">${isDir ? '' : '<a href="../" class="suite-dir">A–Z Directory</a>'}<button type="button" class="theme-btn" id="tb">◐ Dusk</button></div></div></nav>`;

export function renderCladePageHtml(c: LookupClade, ctx: CladeContext): string {
  const { data, byClade, childrenByParent, fullPaths, burialIndex, starburstSet, bottleneckSet, worldFeatures } = ctx;
  const slug = cladeSlug(c.clade);
  const canon = `${BASE_URL}/clade/${encodeURIComponent(slug)}/`;
  const pathList = fullPaths.get(c.clade) ?? orientRootFirst(c.ancestors, c.clade);
  const parentModel = c.parent ? byClade.get(c.parent) ?? null : null;
  const siblings = c.parent ? (childrenByParent.get(c.parent) ?? []).filter((x) => x.clade !== c.clade) : [];
  const children = childrenByParent.get(c.clade) ?? [];
  const hasPage = new Set(byClade.keys());
  const nearest = burialIndex.nearest(pathList, 8);
  const era = classifyEra(c.tmrca_mean);
  const refYear = Number(data.meta.generated_at_utc.slice(0, 4)) || 2026;
  const gens = estimateMaternalGenerations(c.tmrca_mean, refYear);
  const u5Share = (100 * c.global_testers) / Math.max(1, data.meta.u5_global_testers);
  const iePctOfClade = c.global_testers > 0 ? (100 * c.ie_count) / c.global_testers : 0;
  const isBackMut = hasBackMutation(c);
  const gap = c.bottleneck_yrs ?? (c.formed_mean !== null && c.tmrca_mean !== null ? Math.max(0, c.tmrca_mean - c.formed_mean) : null);
  const day = data.meta.generated_at_utc.slice(0, 10);

  const tl = renderTimelineSvg(c);
  const miniTree = renderMiniTreeSvg(c, parentModel, siblings, children, hasPage);
  const miniMap = renderMiniMapSvg(nearest, c.color || '#7c3aed', worldFeatures);
  const burialTl = nearest ? renderBurialTimelineSvg(nearest.samples, nearest.shared, c.color || '#7c3aed') : '';

  const nonZeroCountries: CountryStat[] = c.countries.filter((r) => r.count > 0);
  const maxPrev = Math.max(...nonZeroCountries.map((r) => r.prevalence_pct ?? 0), 0.001);
  const topHomeland = nonZeroCountries.find((r) => !r.is_diaspora && r.prevalence_pct !== null) ?? null;
  const topLiving = [...nonZeroCountries]
    .filter((r) => !r.is_diaspora && r.est_living_carriers !== null && r.est_living_carriers > 0)
    .sort((a, b) => (b.est_living_carriers ?? 0) - (a.est_living_carriers ?? 0))[0] ?? null;

  const citation = buildCitationText(c, data);
  const forum = buildForumSummary(c, data, nearest);
  const guidance = buildResearchGuidance(c, data);

  const jsonPayload = {
    _provenance: {
      atlas: 'u5-mtdna-atlas',
      tree: data.meta.tree_name,
      snapshotDate: day,
      url: canon,
      privacy: 'aggregate-zero-pii',
    },
    clade: c.clade,
    group: c.group,
    parent: c.parent,
    ancestors: pathList,
    global_testers: c.global_testers,
    ie_count: c.ie_count,
    formed_mean: c.formed_mean,
    tmrca_mean: c.tmrca_mean,
    tmrca_oldest: c.tmrca_oldest,
    tmrca_youngest: c.tmrca_youngest,
    bottleneck_yrs: gap,
    own_variants: c.own_variants,
    countries: nonZeroCountries,
    closest_ancient: nearest ? { shared: nearest.shared, total: nearest.total, samples: nearest.samples.map((s) => ({ code: s.code, name: s.name, haplogroup: s.haplogroup, sex: s.sex, year_mean: s.year_mean, site: s.site, country: s.country })) } : null,
  };

  const jsonLd = escJsonLd({
    '@context': 'https://schema.org',
    '@type': 'DefinedTerm',
    name: `mtDNA Haplogroup ${c.clade}`,
    description: `${c.global_testers.toLocaleString('en')} global U5 testers, Ireland-EKA ${c.ie_count}, TMRCA ~${fmtYear(c.tmrca_mean)}.`,
    url: canon,
  });

  const badges = [
    `<span class="badge"><span class="badge-dot" style="background:${esc(c.color || '#7c3aed')}"></span>${esc(c.group)}</span>`,
    `<span class="badge badge-accent">${esc(era)}</span>`,
    starburstSet.has(c.clade) ? `<span class="badge badge-ok">Starburst (${c.children_count})</span>` : '',
    bottleneckSet.has(c.clade) ? `<span class="badge badge-warn">Deep Bottleneck</span>` : '',
    isBackMut ? `<span class="badge badge-warn">Back-Mutation (!)</span>` : '',
  ].filter(Boolean).join('');

  const horizonLegend = tl.renderedHorizons.length
    ? `<div class="horizon-legend">${tl.renderedHorizons.map((h) => `<span class="horizon-chip" title="${esc(h.note)}"><span class="horizon-swatch" style="background:${esc(h.color)}"></span>${esc(h.label)}</span>`).join('')}</div>`
    : '';

  const varsHtml = c.own_variants.length
    ? `<div class="chips">${c.own_variants.map((v) => {
        const isWarn = Boolean(v.is_back_mutation || v.name.includes('!') || v.region.toLowerCase().startsWith('hvr') || v.rate_class.toLowerCase() === 'fast');
        return `<span class="chip ${isWarn ? 'chip-warn' : 'chip-ok'}"><code>${esc(v.name)}</code> &middot; ${esc(v.region)} (${esc(v.rate_class)})${v.is_back_mutation || v.name.includes('!') ? ' ⚠ Reversal' : ''}</span>`;
      }).join('')}</div>`
    : `<p class="muted">No branch-specific own mutations listed in this cached Mitotree snapshot.</p>`;

  const backMutCallout = isBackMut
    ? `<p class="note note-warn"><strong>HVR Back-Mutation Caution:</strong> Because fast control-region positions flip backward across unrelated branches, always verify placement on <strong>${esc(c.clade)}</strong> using slow Coding SNPs rather than HVR1/HVR2 matches alone.</p>`
    : '';

  const pathHtml = pathList
    .map((step) => step === c.clade ? `<strong>${esc(step)}</strong>` : hasPage.has(step) ? `<a href="../${encodeURIComponent(cladeSlug(step))}/">${esc(step)}</a>` : `<span>${esc(step)}</span>`)
    .join('<span class="sep">&rsaquo;</span>');

  const kidsHtml = children.length
    ? `<div class="scroll-x" id="sec-kids" style="margin-top:.85rem"><h3 style="margin:0 0 .35rem;font-size:.95rem">Direct Sub-branches (${children.length})</h3><table><thead><tr><th>Sub-branch</th><th class="num">Global</th><th class="num">IE</th><th class="num">TMRCA</th><th class="num">Compare</th></tr></thead><tbody>${children.map((ch) => `<tr><td><a href="../${encodeURIComponent(cladeSlug(ch.clade))}/"><code><strong>${esc(ch.clade)}</strong></code></a></td><td class="num">${ch.global_testers.toLocaleString('en')}</td><td class="num">${ch.ie_count}</td><td class="num">${esc(fmtYear(ch.tmrca_mean))}</td><td class="num"><a class="vs-link" href="../../?tab=compare&amp;a=${encodeURIComponent(c.clade)}&amp;b=${encodeURIComponent(ch.clade)}">vs</a></td></tr>`).join('')}</tbody></table></div>`
    : '';

  const sibsHtml = siblings.length
    ? `<div id="sec-siblings" style="margin-top:.85rem"><h3 style="margin:0 0 .3rem;font-size:.95rem">Sibling Branches (${siblings.length})</h3><div class="chips">${siblings.slice(0, 14).map((s) => `<span class="chip-pair"><a href="../${encodeURIComponent(cladeSlug(s.clade))}/"><code>${esc(s.clade)}</code></a><a class="chip-vs" href="../../?tab=compare&amp;a=${encodeURIComponent(c.clade)}&amp;b=${encodeURIComponent(s.clade)}" title="Compare ${esc(c.clade)} vs ${esc(s.clade)}">vs</a></span>`).join('')}</div></div>`
    : '';

  const burialsListHtml = nearest
    ? `<ul class="burial-list">${nearest.samples.map((s, idx) => {
        const cit = getAncientCitation(s);
        const sexStr = s.sex === 'F' ? '♀ Female' : s.sex === 'M' ? '♂ Male' : '';
        const yStr = s.haplogroup_y ? `Y-DNA <code>${esc(s.haplogroup_y)}</code>` : '';
        const metaParts = [fmtYear(s.year_mean), sexStr, s.site, s.country, s.culture, s.time_period].filter(Boolean).map((x) => esc(String(x)));
        return `<li><div class="burial-top"><div><span class="burial-num">${idx + 1}</span><strong>${esc(s.name)}</strong> <code class="faint">${esc(s.code)}</code></div><div><code>${esc(s.haplogroup)}</code>${yStr ? ` &middot; ${yStr}` : ''} &middot; <a href="../../?tab=ancient&amp;sample=${encodeURIComponent(s.code)}">Focus on map</a></div></div><div class="burial-meta">${metaParts.join(' &middot; ')}</div><div class="burial-cite">Source: <a href="${esc(cit.doiUrl)}" target="_blank" rel="noopener">${esc(cit.citation)} &nearr;</a></div></li>`;
      }).join('')}</ul>`
    : `<p class="muted">No ancient U5 burials sit below <strong>${esc(c.clade)}</strong> in this cached snapshot.</p>`;

  const countriesSection = nonZeroCountries.length
    ? `<div class="geo-callouts">
        ${topHomeland ? `<div class="geo-callout"><div class="geo-callout-lbl">Top Non-Diaspora Homeland</div><div class="geo-callout-val">${esc(topHomeland.country)}</div><div class="geo-callout-sub">${fmtPct(topHomeland.prevalence_pct)} adjusted share (${topHomeland.count.toLocaleString('en')} kits)</div></div>` : ''}
        <div class="geo-callout"><div class="geo-callout-lbl">Ireland-EKA Footprint</div><div class="geo-callout-val">${c.ie_count.toLocaleString('en')} ${c.ie_count === 1 ? 'kit' : 'kits'}</div><div class="geo-callout-sub">${iePctOfClade.toFixed(1)}% of global ${esc(c.clade)}</div></div>
        ${topLiving ? `<div class="geo-callout"><div class="geo-callout-lbl">Largest Living Pool (1.0&times;)</div><div class="geo-callout-val">${esc(topLiving.country)}</div><div class="geo-callout-sub">~${fmtCompact(topLiving.est_living_carriers!)} est. carriers (1.0&times; full national pop.)</div></div>` : ''}
      </div>
      <div class="scroll-x"><table><thead><tr><th>Country</th><th class="num">Kits</th><th class="num">Share %</th><th class="bar-cell">Relative</th><th class="num">95% CI</th><th class="num">Est. Living (1.0&times;)</th></tr></thead><tbody>${nonZeroCountries.slice(0, 14).map((r) => {
        const w = r.prevalence_pct ? Math.min(100, Math.max(3, (r.prevalence_pct / maxPrev) * 100)) : 0;
        const ci = r.ci95_low !== null && r.ci95_high !== null ? `${fmtPct(r.ci95_low)}–${fmtPct(r.ci95_high)}` : '—';
        const pill = r.is_diaspora ? '<span class="geo-pill geo-pill-diaspora">Diaspora</span>' : '<span class="geo-pill geo-pill-homeland">Homeland</span>';
        return `<tr><td><strong>${esc(r.country)}</strong>${pill}</td><td class="num">${r.count.toLocaleString('en')}</td><td class="num">${fmtPct(r.prevalence_pct)}</td><td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:${w.toFixed(1)}%"></div></div></td><td class="num faint">${ci}</td><td class="num">${r.est_living_carriers ? `~${fmtCompact(r.est_living_carriers)}` : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>`
    : `<p class="muted">No country-origin counts above zero in this snapshot.</p>`;

  const comparePartner = siblings.length
    ? siblings[0].clade
    : selectDefaultPartner(c.clade, 'U5a1', 'U5b1');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>mtDNA ${esc(c.clade)} — U5 Deep mtDNA Atlas</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230f172a'/%3E%3Ccircle cx='16' cy='16' r='9' fill='none' stroke='%23a78bfa' stroke-width='3'/%3E%3Ccircle cx='16' cy='7' r='2.8' fill='%232dd4bf'/%3E%3C/svg%3E" />
<meta name="description" content="Explore mtDNA haplogroup ${esc(c.clade)}: ${c.global_testers.toLocaleString('en')} global testers (${u5Share.toFixed(2)}% of U5), Ireland-EKA ${c.ie_count}, TMRCA ~${esc(fmtYear(c.tmrca_mean))}, defining mutations, local phylogeny tree, and ancient DNA map."/>
<link rel="canonical" href="${esc(canon)}"/>
<link rel="stylesheet" href="../clade.css"/>
<script type="application/ld+json">${jsonLd}</script>
</head>
<body>
${SUITE_BAR(false)}
<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="../../">U5 mtDNA Atlas</a><span>&rsaquo;</span><a href="../">A–Z Directory</a><span>&rsaquo;</span><span>${esc(c.clade)}</span></nav>
  <header class="hero">
    <div class="badges">${badges}</div>
    <h1>${esc(c.clade)}</h1>
    <p class="subtitle">${esc(c.label)}</p>
    <p class="lead"><strong>${c.global_testers.toLocaleString('en')}</strong> global testers (${u5Share >= 0.01 ? u5Share.toFixed(2) : '<0.01'}% of U5) and <strong>${c.ie_count.toLocaleString('en')}</strong> Ireland-EKA testers belong to <strong>${esc(c.clade)}</strong>, splitting around <strong>${esc(fmtYear(c.formed_mean))}</strong> with a shared maternal ancestor around <strong>${esc(fmtYear(c.tmrca_mean))}</strong>${gens ? ` (~${gens.toLocaleString('en')} maternal generations ago at ~25 yrs/gen)` : ''}.</p>
    <div class="actions">
      <a class="btn btn-primary" href="../../?tab=phylo&amp;clade=${encodeURIComponent(c.clade)}">Open in Interactive Tree</a>
      <a class="btn" href="../../?tab=compare&amp;a=${encodeURIComponent(c.clade)}&amp;b=${encodeURIComponent(comparePartner)}">Compare MRCA</a>
      <a class="btn btn-ghost" href="https://www.familytreedna.com/groups/u-5b/about" target="_blank" rel="noopener">U5 Project &nearr;</a>
      <a class="btn btn-ghost" href="${esc(discoverMtUrl(c.clade))}" target="_blank" rel="noopener">Discover &nearr;</a>
      <a class="btn btn-ghost" href="${esc(yfullMtUrl(c.clade))}" target="_blank" rel="noopener">YFull &nearr;</a>
    </div>
    <div class="cite-actions">
      <button type="button" class="btn-tool" id="btn-cite">Copy Citation</button>
      <button type="button" class="btn-tool" id="btn-md">Copy Markdown</button>
      <button type="button" class="btn-tool" id="btn-bb">Copy BBCode</button>
      <button type="button" class="btn-tool" id="btn-json">Download JSON</button>
      <button type="button" class="btn-tool" id="btn-print">Print 1-Page Dossier</button>
      <span class="copy-status" id="copy-status" aria-live="polite"></span>
    </div>
  </header>

  <section class="kpis" data-kpi-count="6" aria-label="Key metrics for ${esc(c.clade)}">
    <div class="kpi"><div class="kpi-val">${c.global_testers.toLocaleString('en')}</div><div class="kpi-lbl">Global U5 Testers</div><div class="kpi-sub">${u5Share >= 0.01 ? u5Share.toFixed(2) : '<0.01'}% share of U5</div></div>
    <div class="kpi"><div class="kpi-val">${c.ie_count.toLocaleString('en')}</div><div class="kpi-lbl">Ireland-EKA Testers</div><div class="kpi-sub">${iePctOfClade.toFixed(1)}% of ${esc(c.clade)}</div></div>
    <div class="kpi"><div class="kpi-val">${esc(fmtYear(c.formed_mean))}</div><div class="kpi-lbl">Formed From Parent</div></div>
    <div class="kpi"><div class="kpi-val">${esc(fmtYear(c.tmrca_mean))}</div><div class="kpi-lbl">Shared Ancestor (TMRCA)</div>${c.tmrca_oldest !== null && c.tmrca_youngest !== null ? `<div class="kpi-sub">CI ${esc(fmtYearShort(c.tmrca_oldest))}–${esc(fmtYearShort(c.tmrca_youngest))}</div>` : ''}</div>
    <div class="kpi"><div class="kpi-val">${gap !== null ? `${gap.toLocaleString('en')} yrs` : '—'}</div><div class="kpi-lbl">Bottleneck Span</div><div class="kpi-sub">${gens ? `~${gens.toLocaleString('en')} mat. gens` : 'Estimated'}</div></div>
    <div class="kpi"><div class="kpi-val">${c.children_count.toLocaleString('en')}</div><div class="kpi-lbl">Direct Sub-branches</div><div class="kpi-sub">${c.own_variants.length} own ${c.own_variants.length === 1 ? 'mutation' : 'mutations'}</div></div>
  </section>

  ${tl.svg ? `<section class="panel"><div class="panel-head"><h2>Age &amp; Bottleneck Timeline</h2><span class="faint">${esc(era)}</span></div><div class="svg-wrap">${tl.svg}</div>${horizonLegend}</section>` : ''}

  <section class="panel">
    <div class="panel-head"><h2>Branch-Defining Mutations</h2><span class="faint">${c.own_variants.length} on ${esc(c.clade)} &middot; ${c.coding_count} Coding / ${c.hvr_count} HVR cumulative from L</span></div>
    ${varsHtml}
    ${backMutCallout}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Local Phylogeny &amp; Lineage Path</h2><span class="faint">Click any clade box to navigate</span></div>
    <div class="chain">${pathHtml}</div>
    ${miniTree}
    ${kidsHtml}
    ${sibsHtml}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Closest Ancient U5 Burials</h2>${nearest ? `<span class="faint">${nearest.total.toLocaleString('en')} sharing ${esc(nearest.shared)}</span>` : ''}</div>
    ${miniMap}
    ${burialTl}
    ${burialsListHtml}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Modern Country Prevalence &amp; Homelands</h2><span class="faint">Adjusted tester share &middot; 1.0&times; full national population weighting (0-count countries hidden)</span></div>
    ${countriesSection}
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Maternal Research Notes &amp; Next Steps</h2><span class="faint">~25 yrs/generation</span></div>
    <ul class="guidance-list">${guidance.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
  </section>

  <section class="panel">
    <h2>Explore Companion Atlases</h2>
    <div class="also-grid">
      <a class="also-card" href="https://davrock.github.io/mtdna-world-atlas/"><strong>World mtDNA Atlas (Mitotree L)</strong><span>Compare U5 against H, K, J, T, V, I, W &amp; X worldwide.</span></a>
      <a class="also-card" href="https://davrock.github.io/ireland-mtdna-atlas/"><strong>Ireland mtDNA Atlas</strong><span>Ireland-EKA maternal landscape &amp; subclade router.</span></a>
      <a class="also-card" href="https://www.familytreedna.com/groups/u-5b/about" target="_blank" rel="noopener"><strong>U5 mtDNA Project (FTDNA) &nearr;</strong><span>Join 5,000+ volunteer researchers tracking U5, U5a, and U5b subclades.</span></a>
    </div>
  </section>

  <footer><span>Aggregate public ${esc(data.meta.tree_name)} (${esc(day)}) &amp; published ancient genomes &middot; 1.0&times; full-population maternal carrier weighting &mdash; zero PII (EU GDPR-clean).</span>${HITS_BADGE}</footer>
</main>
${THEME_JS}
<script>(function(){
var C=${JSON.stringify(citation).replace(/</g, '\\u003c')};
var M=${JSON.stringify(forum.markdown).replace(/</g, '\\u003c')};
var B=${JSON.stringify(forum.bbcode).replace(/</g, '\\u003c')};
var J=${JSON.stringify(jsonPayload).replace(/</g, '\\u003c')};
var st=document.getElementById('copy-status');
function say(msg){if(!st)return;st.textContent=msg;setTimeout(function(){if(st.textContent===msg)st.textContent='';},2400);}
function cp(txt,msg){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(function(){say(msg);}).catch(function(){say('Copy failed');});}else{say('Clipboard unavailable');}}
var bc=document.getElementById('btn-cite');if(bc)bc.onclick=function(){cp(C,'Citation copied');};
var bm=document.getElementById('btn-md');if(bm)bm.onclick=function(){cp(M,'Markdown summary copied');};
var bb=document.getElementById('btn-bb');if(bb)bb.onclick=function(){cp(B,'BBCode summary copied');};
var bj=document.getElementById('btn-json');if(bj)bj.onclick=function(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(J,null,2)],{type:'application/json'}));a.download=${JSON.stringify(`u5-${slug}.json`).replace(/</g, '\\u003c')};a.click();say('Downloaded JSON');};
var bp=document.getElementById('btn-print');if(bp)bp.onclick=function(){window.print();};
})();</script>
</body>
</html>`;
}

export function renderDirectoryHtml(data: U5AtlasData, ctx: CladeContext): string {
  const groups = Array.from(new Set(data.lookup.map((c) => c.group))).sort();
  const eras = ['Paleolithic', 'Late Ice Age', 'Mesolithic', 'Neolithic', 'Bronze Age', 'Iron Age & Roman', 'Early Medieval', 'Medieval & Later', 'Undated'];
  const rowsData = data.lookup.map((c) => ({
    c: c.clade,
    s: cladeSlug(c.clade),
    g: c.group,
    e: classifyEra(c.tmrca_mean),
    gl: c.global_testers,
    ie: c.ie_count,
    t: c.tmrca_mean,
    ch: c.children_count,
    bn: c.bottleneck_yrs ?? 0,
    sb: ctx.starburstSet.has(c.clade) ? 1 : 0,
    bk: ctx.bottleneckSet.has(c.clade) ? 1 : 0,
    bm: hasBackMutation(c) ? 1 : 0,
    ieEnr: c.global_testers > 0 && c.ie_count >= 1 && c.ie_count / c.global_testers >= 0.15 ? 1 : 0,
    v: c.own_variants.length,
  }));
  const rowsJson = JSON.stringify(rowsData).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>U5 Clade Directory (${data.lookup.length}) — U5 Deep mtDNA Atlas</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%230f172a'/%3E%3Ccircle cx='16' cy='16' r='9' fill='none' stroke='%23a78bfa' stroke-width='3'/%3E%3Ccircle cx='16' cy='7' r='2.8' fill='%232dd4bf'/%3E%3C/svg%3E" />
<meta name="description" content="Sortable, filterable directory of all ${data.lookup.length} U5 mtDNA clades with era filters, trait pills, URL state, and formula-safe CSV export."/>
<link rel="canonical" href="${BASE_URL}/clade/"/>
<link rel="stylesheet" href="./clade.css"/>
</head>
<body>
${SUITE_BAR(true)}
<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="../">U5 mtDNA Atlas</a><span>&rsaquo;</span><span>Clade Directory</span></nav>
  <header class="hero">
    <h1>U5 mtDNA Clade Directory (${data.lookup.length} Clades)</h1>
    <p class="subtitle">Search, sort, and filter every indexed U5 subclade across <code>U5a1</code>, <code>U5a2</code>, <code>U5b1</code>, <code>U5b2</code>, and <code>U5b3</code>. Every clade links to a full dossier with timeline, phylogeny mini-tree, ancient DNA mini-map, and mutation triage.</p>
    <div class="idx-controls">
      <input type="search" id="q" placeholder="Filter U5 clade (e.g. U5b1d, U5a1a)…" aria-label="Filter clades"/>
      <select id="grp" aria-label="Filter by branch"><option value="">All Branches</option>${groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select>
      <select id="era" aria-label="Filter by era"><option value="">All Eras</option>${eras.map((er) => `<option value="${esc(er)}">${esc(er)}</option>`).join('')}</select>
      <select id="so" aria-label="Sort clades">
        <option value="gl">Sort: Most Global ↓</option>
        <option value="ie">Sort: Most Ireland-EKA ↓</option>
        <option value="old">Sort: Oldest TMRCA</option>
        <option value="new">Sort: Youngest TMRCA</option>
        <option value="ch">Sort: Most Sub-branches</option>
        <option value="bn">Sort: Longest Bottleneck</option>
        <option value="az">Sort: A–Z</option>
      </select>
      <button type="button" class="btn-tool" id="csv">Export CSV</button>
    </div>
    <div class="idx-traits" role="group" aria-label="Trait filters">
      <button type="button" class="trait-btn" data-trait="sb" aria-pressed="false">Starbursts</button>
      <button type="button" class="trait-btn" data-trait="bk" aria-pressed="false">Deep Bottlenecks</button>
      <button type="button" class="trait-btn" data-trait="ieEnr" aria-pressed="false">Ireland-Enriched</button>
      <button type="button" class="trait-btn" data-trait="bm" aria-pressed="false">Back-Mutation (!)</button>
    </div>
    <p class="faint" id="cnt" aria-live="polite"></p>
  </header>
  <ul class="ranked-grid" id="grid"></ul>
  <p class="idx-empty" id="empty" hidden>No U5 clades match those filters. Clear a trait pill or widen your search.</p>
  <footer><span>Aggregate public ${esc(data.meta.tree_name)} &middot; 1.0&times; full-population maternal carrier weighting &mdash; zero PII (EU GDPR-clean).</span>${HITS_BADGE}</footer>
</main>
${THEME_JS}
<script>(function(){
var R=${rowsJson};
var e=function(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var fy=function(y){return y==null?'undated':y<0?Math.abs(Math.round(y)).toLocaleString('en')+' BCE':Math.round(y).toLocaleString('en')+' CE';};
var qEl=document.getElementById('q'),gEl=document.getElementById('grp'),eEl=document.getElementById('era'),sEl=document.getElementById('so');
var traits=new Set();
function readUrl(){var p=new URLSearchParams(location.search);if(p.get('q'))qEl.value=p.get('q');if(p.get('branch'))gEl.value=p.get('branch');if(p.get('era'))eEl.value=p.get('era');if(p.get('sort'))sEl.value=p.get('sort');var t=p.get('trait');if(t)t.split(',').forEach(function(k){if(k)traits.add(k);});document.querySelectorAll('.trait-btn').forEach(function(b){b.setAttribute('aria-pressed',traits.has(b.dataset.trait)?'true':'false');});}
function syncUrl(){var p=new URLSearchParams();if(qEl.value.trim())p.set('q',qEl.value.trim());if(gEl.value)p.set('branch',gEl.value);if(eEl.value)p.set('era',eEl.value);if(sEl.value&&sEl.value!=='gl')p.set('sort',sEl.value);if(traits.size)p.set('trait',[...traits].join(','));var s=p.toString();history.replaceState(null,'',s?'?'+s:location.pathname);}
function filt(){var q=qEl.value.trim().toLowerCase(),g=gEl.value,er=eEl.value,so=sEl.value;var l=R.filter(function(r){if(g&&r.g!==g)return false;if(er&&r.e!==er)return false;if(q&&r.c.toLowerCase().indexOf(q)===-1)return false;for(var k of traits){if(!r[k])return false;}return true;});if(so==='az')l.sort(function(a,b){return a.c.localeCompare(b.c);});else if(so==='ie')l.sort(function(a,b){return b.ie-a.ie||b.gl-a.gl;});else if(so==='old')l.sort(function(a,b){return(a.t??99999)-(b.t??99999);});else if(so==='new')l.sort(function(a,b){return(b.t??-99999)-(a.t??-99999);});else if(so==='ch')l.sort(function(a,b){return b.ch-a.ch||b.gl-a.gl;});else if(so==='bn')l.sort(function(a,b){return b.bn-a.bn||b.gl-a.gl;});else l.sort(function(a,b){return b.gl-a.gl;});return l;}
function pill(r,so){if(so==='ie')return r.ie+' IE';if(so==='old'||so==='new')return fy(r.t);if(so==='ch')return r.ch+' sub';if(so==='bn')return r.bn.toLocaleString('en')+' yr';return r.gl.toLocaleString('en');}
function draw(){var l=filt(),so=sEl.value;document.getElementById('cnt').textContent='Showing '+l.length+' of '+R.length+' U5 clades';document.getElementById('empty').hidden=l.length>0;document.getElementById('grid').innerHTML=l.map(function(r,i){var tags=r.g+' · '+fy(r.t)+' · '+r.ie+' IE'+(r.bm?' · !':'');return '<li><a class="ranked-card" href="./'+encodeURIComponent(r.s)+'/"><span class="rank-num">#'+(i+1)+'</span><span class="ranked-body"><span class="ranked-top"><strong>'+e(r.c)+'</strong></span><span class="ranked-sub">'+e(tags)+'</span></span><span class="metric-pill">'+e(pill(r,so))+'</span></a></li>';}).join('');syncUrl();}
[qEl,gEl,eEl,sEl].forEach(function(el){el.addEventListener('input',draw);});
document.querySelectorAll('.trait-btn').forEach(function(b){b.onclick=function(){var k=b.dataset.trait;if(traits.has(k))traits.delete(k);else traits.add(k);b.setAttribute('aria-pressed',traits.has(k)?'true':'false');draw();};});
document.getElementById('csv').onclick=function(){var sc=function(v){var s=v==null?'':String(v);if(/^[=+\\-@\\t\\r]/.test(s))s="'"+s;return /[",\\r\\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};var l=filt();var txt=[['Clade','Branch','Era','Global','Ireland_EKA','TMRCA','Sub_Branches','Bottleneck_Yrs','Back_Mutation','Own_Vars'].map(sc).join(','),...l.map(function(r){return[r.c,r.g,r.e,r.gl,r.ie,r.t??'',r.ch,r.bn,r.bm?'yes':'no',r.v].map(sc).join(',');})].join('\\r\\n');var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'text/csv'}));a.download='u5-mtdna-directory.csv';a.click();};
readUrl();draw();
})();</script>
</body>
</html>`;
}

export function main(): void {
  const ROOT = process.cwd();
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'u5-mtdna-atlas.json'), 'utf-8')) as U5AtlasData;
  const ctx = buildContext(data);
  const cladeDir = path.join(ROOT, 'dist', 'clade');
  fs.mkdirSync(cladeDir, { recursive: true });
  fs.writeFileSync(path.join(cladeDir, 'clade.css'), buildStylesheet(), 'utf-8');

  const urls = [`${BASE_URL}/`, `${BASE_URL}/poster.html`, `${BASE_URL}/clade/`];
  for (const c of data.lookup) {
    const slug = cladeSlug(c.clade);
    const outDir = path.join(cladeDir, slug);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.html'), renderCladePageHtml(c, ctx), 'utf-8');
    urls.push(`${BASE_URL}/clade/${encodeURIComponent(slug)}/`);
  }
  fs.writeFileSync(path.join(cladeDir, 'index.html'), renderDirectoryHtml(data, ctx), 'utf-8');
  fs.writeFileSync(
    path.join(ROOT, 'dist', 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`,
    'utf-8',
  );
  // Sanity reference to csvCell so Node import stays tree-clean
  void csvCell;
  process.stdout.write(`Wrote ${data.lookup.length} flagship U5 clade pages, interactive directory, clade.css, and sitemap.xml (${urls.length} URLs)\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
