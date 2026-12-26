/**
 * Pure, dependency-free lineage, URL, slug, and search helpers for the mtDNA Atlas Suite.
 */

export type AtlasId = 'mtdna-world' | 'mtdna-ireland' | 'mtdna-u5';

export const MAX_VIA = 25;

/** Filesystem- and URL-safe unique slug for any Mitotree clade name. */
export function cladeSlug(clade: string): string {
  return clade
    .replace(/"/g, '_to_')
    .replace(/'/g, '_')
    .replace(/\+/g, '_p')
    .replace(/\^/g, '_c')
    .replace(/\*/g, '_s')
    .replace(/\//g, '_');
}

export function isSafeSlug(slug: string): boolean {
  if (!slug || slug.includes('..')) return false;
  return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(slug);
}

/** Root -> leaf chain. Input may be leaf-first, root-first, or truncated. */
export function orientRootFirst(ancestors: string[], leaf: string): string[] {
  if (!ancestors.length) return [leaf];
  const last = ancestors[ancestors.length - 1];
  const first = ancestors[0];
  let chain: string[];
  if (first === leaf && last !== leaf) chain = [...ancestors].reverse();
  else if (last === leaf) chain = [...ancestors];
  else chain = [...ancestors, leaf];
  const rootIdx = chain.indexOf('L');
  return rootIdx > 0 ? chain.slice(rootIdx) : chain;
}

export interface LineageSample {
  code: string;
  name: string;
  haplogroup: string;
  year_mean: number | null;
  country: string | null;
  ancestors: string[];
}

/** Deepest ancestor shared between the target clade path and any ancient burial. */
export function findNearestBurials<T extends LineageSample>(
  path: string[],
  burials: T[],
  pathOf: (clade: string) => string[] | undefined,
  limit = 4,
): { shared: string; samples: T[]; total: number } | null {
  const depth = new Map<string, number>();
  path.forEach((c, i) => depth.set(c, i));

  let bestDepth = -1;
  let bestNode = '';
  let matches: T[] = [];

  for (const b of burials) {
    const bp = pathOf(b.haplogroup) ?? orientRootFirst(b.ancestors, b.haplogroup);
    let d = -1;
    let node = '';
    for (let i = bp.length - 1; i >= 0; i--) {
      const idx = depth.get(bp[i]);
      if (idx !== undefined && idx > d) {
        d = idx;
        node = bp[i];
        break;
      }
    }
    if (d < 0) continue;
    if (d > bestDepth) {
      bestDepth = d;
      bestNode = node;
      matches = [b];
    } else if (d === bestDepth) {
      matches.push(b);
    }
  }
  if (!matches.length) return null;
  matches.sort((a, b) => (a.year_mean ?? 99999) - (b.year_mean ?? 99999));
  return { shared: bestNode, samples: matches.slice(0, limit), total: matches.length };
}

export function buildQuery(
  tab: string | null,
  clade: string | null,
  via: string[] = [],
  extra?: { a?: string | null; b?: string | null; sample?: string | null },
): string {
  const p = new URLSearchParams();
  if (tab) p.set('tab', tab);
  if (clade) p.set('clade', clade);
  if (via.length) p.set('via', via.slice(0, MAX_VIA).join(','));
  if (extra?.a) p.set('a', extra.a);
  if (extra?.b) p.set('b', extra.b);
  if (extra?.sample) p.set('sample', extra.sample);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export interface UrlState {
  tab: string | null;
  clade: string | null;
  via: string[];
  a?: string | null;
  b?: string | null;
  sample?: string | null;
}

export function parseUrlState(search: string): UrlState {
  const p = new URLSearchParams(search);
  const tab = p.get('tab');
  const clade = p.get('clade');
  const viaRaw = p.get('via');
  const via = viaRaw ? viaRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, MAX_VIA) : [];
  return {
    tab: tab || null,
    clade: clade || null,
    via,
    a: p.get('a') || null,
    b: p.get('b') || null,
    sample: p.get('sample') || null,
  };
}

/** mtDNA haplogroup/clade search matching (exact first, then prefix). */
export function matchClades<T extends { clade: string }>(all: T[], query: string, limit = 8): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exact: T[] = [];
  const prefix: T[] = [];
  for (const c of all) {
    const full = c.clade.toLowerCase();
    if (full === q) exact.push(c);
    else if (full.startsWith(q)) prefix.push(c);
  }
  return [...exact, ...prefix].slice(0, limit);
}

/** Looks like an mtDNA haplogroup token (L0, H1a, U5b1d1a5, K1f, etc.). */
export function looksLikeHaplogroup(q: string): boolean {
  const s = q.trim();
  if (!s || s.length > 22) return false;
  return /^[A-Z][0-9a-z'"^+*-]*$/i.test(s);
}

export function selectDefaultPartner(cladeA: string, defaultA: string, defaultB: string): string {
  const cleanA = cladeA.trim().toLowerCase();
  if (cleanA && cleanA === defaultB.trim().toLowerCase()) return defaultA;
  return defaultB;
}

/** RFC 4180 CSV cell formatter with Excel formula-injection neutralization. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildCsv(headers: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n');
}

export interface AggregateJsonMeta {
  atlas: string;
  source?: string;
  generated_at_utc?: string;
  [k: string]: unknown;
}

export function buildAggregateJson(meta: AggregateJsonMeta, data: unknown): Record<string, unknown> {
  return { _meta: meta, data };
}

export interface UniversalSearchBurial {
  code: string;
  name: string;
  haplogroup: string;
  year_mean: number | null;
  country?: string | null;
  site?: string | null;
  culture?: string | null;
  sex?: string | null;
}

export interface UniversalSearchCountry {
  country: string;
  testers?: number;
  topClade?: string;
}

export interface UniversalSearchVariant {
  variant: string;
  clade: string;
  region: string;
  rate_class: string;
  testers: number;
}

export interface UniversalSearchResults<
  TClade extends { clade: string },
  TBurial extends UniversalSearchBurial,
  TCountry extends UniversalSearchCountry,
> {
  clades: TClade[];
  burials: TBurial[];
  countries: TCountry[];
  variants: UniversalSearchVariant[];
}

export function normalizeVariantToken(raw: string): string {
  return raw.trim().replace(/^\((.*)\)$/, '$1').replace(/!+$/, '').toLowerCase();
}

export function matchUniversalSearch<
  TClade extends { clade: string },
  TBurial extends UniversalSearchBurial,
  TCountry extends UniversalSearchCountry,
>(
  query: string,
  clades: TClade[],
  burials: TBurial[],
  countries: TCountry[],
  resolveAlias?: (q: string) => string | null,
  variants: UniversalSearchVariant[] = [],
): UniversalSearchResults<TClade, TBurial, TCountry> {
  const q = query.trim().toLowerCase();
  if (!q) return { clades: [], burials: [], countries: [], variants: [] };

  const aliasTarget = resolveAlias?.(q);
  const cladeHits = matchClades(clades, aliasTarget ?? q, 6);

  const burialHits = q.length >= 2
    ? burials
        .filter((b) =>
          b.code.toLowerCase().includes(q) ||
          b.name.toLowerCase().includes(q) ||
          (b.site || '').toLowerCase().includes(q) ||
          (b.culture || '').toLowerCase().includes(q) ||
          (b.country || '').toLowerCase().includes(q),
        )
        .sort((a, b) => {
          const aExact = a.code.toLowerCase() === q || a.name.toLowerCase().startsWith(q) ? 0 : 1;
          const bExact = b.code.toLowerCase() === q || b.name.toLowerCase().startsWith(q) ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          return (a.year_mean ?? 99999) - (b.year_mean ?? 99999);
        })
        .slice(0, 5)
    : [];

  const countryHits = q.length >= 2
    ? countries
        .filter((c) => c.country.toLowerCase().includes(q))
        .sort((a, b) => {
          const aStart = a.country.toLowerCase().startsWith(q) ? 0 : 1;
          const bStart = b.country.toLowerCase().startsWith(q) ? 0 : 1;
          if (aStart !== bStart) return aStart - bStart;
          return (b.testers ?? 0) - (a.testers ?? 0);
        })
        .slice(0, 4)
    : [];

  const vq = normalizeVariantToken(query);
  const variantHits: UniversalSearchVariant[] = [];
  if (vq.length >= 2 && variants.length) {
    const seen = new Set<string>();
    const scored: { item: UniversalSearchVariant; rank: number }[] = [];
    for (const v of variants) {
      const nv = normalizeVariantToken(v.variant);
      if (!nv) continue;
      let rank = -1;
      if (nv === vq) rank = 0;
      else if (nv.startsWith(vq)) rank = 1;
      else if (nv.includes(vq)) rank = 2;
      if (rank < 0) continue;
      const dedupKey = `${v.variant.toLowerCase()}|${v.clade.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      scored.push({ item: v, rank });
    }
    scored.sort((a, b) => a.rank - b.rank || b.item.testers - a.item.testers);
    for (const s of scored.slice(0, 5)) variantHits.push(s.item);
  }

  return { clades: cladeHits, burials: burialHits, countries: countryHits, variants: variantHits };
}

/** Build full ancestor paths (root 'L' -> leaf) for all clades. */
export function buildFullPaths(
  clades: { clade: string; parent?: string | null; ancestors?: string[] }[],
  rootClade = 'L',
): Map<string, string[]> {
  const byName = new Map(clades.map((c) => [c.clade, c]));
  const memo = new Map<string, string[]>();

  function resolve(name: string, seen: Set<string>): string[] {
    if (memo.has(name)) return memo.get(name)!;
    if (seen.has(name)) return [name];
    seen.add(name);
    const node = byName.get(name);
    if (!node) return [name];
    if (name === rootClade) {
      memo.set(name, [name]);
      return [name];
    }
    if (node.parent && byName.has(node.parent)) {
      const pPath = resolve(node.parent, seen);
      const out = [...pPath, name];
      memo.set(name, out);
      return out;
    }
    if (node.ancestors && node.ancestors.length) {
      const out = orientRootFirst(node.ancestors, name);
      memo.set(name, out);
      return out;
    }
    memo.set(name, [name]);
    return [name];
  }

  for (const c of clades) resolve(c.clade, new Set());
  return memo;
}

export interface AncientSiteRecord {
  code: string;
  name: string;
  haplogroup: string;
  year_mean: number | null;
  country?: string | null;
  site?: string | null;
  culture?: string | null;
  time_period?: string | null;
  sex?: string | null;
  ydna?: string | null;
  haplogroup_y?: string | null;
  major_clade?: string | null;
  group?: string | null;
  color?: string;
  ancestors?: string[];
}

export interface AncientSiteSummary {
  key: string;
  site: string;
  country: string;
  count: number;
  femaleCount: number;
  maleCount: number;
  pairedYCount: number;
  minYear: number | null;
  maxYear: number | null;
  clades: { clade: string; count: number; color: string }[];
  ydnaTop: { clade: string; count: number }[];
  samples: { code: string; name: string; haplogroup: string; sex: string | null; year_mean: number | null }[];
}

const PLACEHOLDER_TOKENS = new Set(['', 'unknown', 'n/a', 'na', 'n.s.', 'site n.s.', 'none', '—', '-', '?', 'unspecified']);

export function ydnaOf(s: Pick<AncientSiteRecord, 'ydna' | 'haplogroup_y'>): string {
  const raw = (s.ydna ?? s.haplogroup_y ?? '').trim();
  if (!raw || PLACEHOLDER_TOKENS.has(raw.toLowerCase())) return '';
  return raw;
}

export function mtGroupOf(s: Pick<AncientSiteRecord, 'group' | 'major_clade' | 'haplogroup'>): string {
  return (s.group || s.major_clade || s.haplogroup || '').trim();
}

export function normalizeYdnaPrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\([^)]*\)/g, ' ').trim();
  if (!cleaned || PLACEHOLDER_TOKENS.has(cleaned.toLowerCase())) return null;
  const token = cleaned.split(/\s+/)[0] || '';
  if (!token || !/^[A-Za-z]/.test(token)) return null;
  if (/^R1b/i.test(token) || /^R-(?:L21|M269|DF13|U106|P312)\b/i.test(token)) return 'R1b';
  if (/^R1a/i.test(token)) return 'R1a';
  if (/^R(?:$|[^0-9A-Za-z]|[0-9a-z])/i.test(token)) return 'R';
  if (/^I2/i.test(token)) return 'I2';
  if (/^I1/i.test(token)) return 'I1';
  if (/^I(?:$|[^0-9A-Za-z]|[0-9a-z])/i.test(token)) return 'I';
  if (/^G2a/i.test(token)) return 'G2a';
  if (/^J2/i.test(token)) return 'J2';
  if (/^J1/i.test(token)) return 'J1';
  if (/^E1b/i.test(token)) return 'E1b';
  if (/^N1/i.test(token)) return 'N1';
  if (/^Q1/i.test(token)) return 'Q1';
  const normalizedToken = token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
  const m = /^([A-Z][0-9]?[a-z]?)/.exec(normalizedToken);
  return m ? m[1] : null;
}

export function summarizeAncientSites(
  samples: AncientSiteRecord[],
  opts?: { minSamples?: number; multiCladeOnly?: boolean; limit?: number },
): AncientSiteSummary[] {
  const minSamples = opts?.minSamples ?? 2;
  const multiCladeOnly = opts?.multiCladeOnly ?? false;
  const limit = opts?.limit ?? 60;

  interface SiteBucket {
    key: string;
    site: string;
    country: string;
    records: AncientSiteRecord[];
  }
  const buckets = new Map<string, SiteBucket>();

  for (const s of samples) {
    const siteRaw = (s.site ?? '').trim();
    if (!siteRaw || PLACEHOLDER_TOKENS.has(siteRaw.toLowerCase())) continue;
    const countryRaw = (s.country ?? '').trim();
    const key = `${siteRaw.toLowerCase()}|${countryRaw.toLowerCase() || 'unspecified'}`;
    let b = buckets.get(key);
    if (!b) {
      b = { key, site: siteRaw, country: countryRaw, records: [] };
      buckets.set(key, b);
    }
    b.records.push(s);
  }

  const summaries: AncientSiteSummary[] = [];
  for (const b of buckets.values()) {
    if (b.records.length < minSamples) continue;
    let femaleCount = 0;
    let maleCount = 0;
    let pairedYCount = 0;
    let minYear: number | null = null;
    let maxYear: number | null = null;
    const cladeMap = new Map<string, { count: number; color: string }>();
    const yMap = new Map<string, number>();

    for (const r of b.records) {
      if (r.sex === 'F') femaleCount += 1;
      else if (r.sex === 'M') maleCount += 1;

      const yRaw = ydnaOf(r);
      const yPref = normalizeYdnaPrefix(yRaw);
      if (yRaw && yPref) {
        pairedYCount += 1;
        yMap.set(yPref, (yMap.get(yPref) ?? 0) + 1);
      }

      if (r.year_mean !== null && Number.isFinite(r.year_mean)) {
        if (minYear === null || r.year_mean < minYear) minYear = r.year_mean;
        if (maxYear === null || r.year_mean > maxYear) maxYear = r.year_mean;
      }

      const cl = mtGroupOf(r) || r.haplogroup || 'Unknown';
      const prev = cladeMap.get(cl);
      if (prev) prev.count += 1;
      else cladeMap.set(cl, { count: 1, color: r.color || '#64748b' });
    }

    const clades = Array.from(cladeMap.entries())
      .map(([clade, v]) => ({ clade, count: v.count, color: v.color }))
      .sort((a, c) => c.count - a.count || a.clade.localeCompare(c.clade));

    if (multiCladeOnly && clades.length < 2) continue;

    const ydnaTop = Array.from(yMap.entries())
      .map(([clade, count]) => ({ clade, count }))
      .sort((a, c) => c.count - a.count || a.clade.localeCompare(c.clade));

    const sortedSamples = [...b.records]
      .sort((a, c) => (a.year_mean ?? 99999) - (c.year_mean ?? 99999) || a.name.localeCompare(c.name))
      .map((r) => ({
        code: r.code,
        name: r.name,
        haplogroup: r.haplogroup,
        sex: r.sex ?? null,
        year_mean: r.year_mean,
      }));

    summaries.push({
      key: b.key,
      site: b.site,
      country: b.country,
      count: b.records.length,
      femaleCount,
      maleCount,
      pairedYCount,
      minYear,
      maxYear,
      clades,
      ydnaTop,
      samples: sortedSamples,
    });
  }

  summaries.sort((a, b) => {
    const aMulti = a.clades.length >= 2 ? 1 : 0;
    const bMulti = b.clades.length >= 2 ? 1 : 0;
    if (aMulti !== bMulti) return bMulti - aMulti;
    if (b.count !== a.count) return b.count - a.count;
    if (b.clades.length !== a.clades.length) return b.clades.length - a.clades.length;
    return a.site.localeCompare(b.site);
  });

  return summaries.slice(0, Math.max(0, limit));
}

const DUAL_ERA_ORDER = ['Paleolithic', 'Mesolithic', 'Neolithic', 'Bronze Age', 'Iron Age', 'Medieval+'] as const;

function classifyDualEra(y: number | null | undefined): string | null {
  if (y === null || y === undefined || !Number.isFinite(y)) return null;
  if (y <= -9700) return 'Paleolithic';
  if (y <= -4000) return 'Mesolithic';
  if (y <= -2500) return 'Neolithic';
  if (y <= -800) return 'Bronze Age';
  if (y <= 400) return 'Iron Age';
  return 'Medieval+';
}

export function summarizeDualLineagePairs(
  samples: AncientSiteRecord[],
  limit = 12,
): { mtdna: string; ydna: string; count: number; eras: string[]; exampleCode: string }[] {
  interface PairBucket {
    mtdna: string;
    ydna: string;
    count: number;
    eraSet: Set<string>;
    exampleCode: string;
    oldestYear: number;
  }
  const map = new Map<string, PairBucket>();

  for (const s of samples) {
    const yRaw = ydnaOf(s);
    const yPrefix = normalizeYdnaPrefix(yRaw);
    if (!yPrefix) continue;
    if (s.sex !== 'M' && !yRaw) continue;
    const mt = mtGroupOf(s);
    if (!mt) continue;
    const key = `${mt}|${yPrefix}`;
    const yr = s.year_mean ?? 99999;
    let b = map.get(key);
    if (!b) {
      b = { mtdna: mt, ydna: yPrefix, count: 0, eraSet: new Set(), exampleCode: s.code, oldestYear: yr };
      map.set(key, b);
    }
    b.count += 1;
    if (yr < b.oldestYear) {
      b.oldestYear = yr;
      b.exampleCode = s.code;
    }
    const era = classifyDualEra(s.year_mean);
    if (era) b.eraSet.add(era);
  }

  return Array.from(map.values())
    .map((b) => ({
      mtdna: b.mtdna,
      ydna: b.ydna,
      count: b.count,
      eras: DUAL_ERA_ORDER.filter((e) => b.eraSet.has(e)).slice(0, 3),
      exampleCode: b.exampleCode,
    }))
    .sort((a, b) => b.count - a.count || a.mtdna.localeCompare(b.mtdna) || a.ydna.localeCompare(b.ydna))
    .slice(0, Math.max(0, limit));
}
