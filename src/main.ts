import { initGeoExplorer } from './charts/geoExplorer';
import { escapeHtml, initLttModule } from './charts/ltt';
import { initPhyloExplorer } from './charts/phyloExplorer';
import { initVariantTriage } from './charts/variantTriage';
import type { U5AtlasData } from './types';
import { enableHistory, mountCiteButton, readUrlState, syncUrlState, wireKeyboardShortcuts, wireShareButton } from './utils/atlasTools';
import { initThemeToggle } from './utils/editorialAtlas';
import { buildFullPaths, findNearestBurials, orientRootFirst, type UniversalSearchVariant, type UrlState } from './utils/lineage';
import { initMrcaCalculator, type MrcaCompareController } from './utils/mrcaCompare';
import { initCladeSearch, mountSuiteNav, setSuiteClade, type CladeSearch } from './utils/suite';

function createTooltip() {
  const tip = document.getElementById('tooltip')!;
  const showTip = (ev: MouseEvent, html: string) => {
    tip.innerHTML = html; tip.hidden = false;
    const pad = 14, r = tip.getBoundingClientRect();
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + r.width > window.innerWidth - 10) x = ev.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 10) y = ev.clientY - r.height - pad;
    tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${Math.max(8, y)}px`;
  };
  const showTipAtEl = (el: HTMLElement, html: string) => {
    tip.innerHTML = html; tip.hidden = false;
    const r = el.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - tr.width - 10)}px`;
    tip.style.top = `${r.bottom + 8 + tr.height < window.innerHeight ? r.bottom + 8 : Math.max(8, r.top - tr.height - 8)}px`;
  };
  return { showTip, showTipAtEl, hideTip: () => { tip.hidden = true; } };
}

let DATA: U5AtlasData;
let activeTab = 'ltt';
const TABS = ['ltt', 'phylo', 'ancient', 'geo', 'variants', 'compare'];
let paths = new Map<string, string[]>();
let restReady = false;
let restPromise: Promise<void> = Promise.resolve();
let lttCtrl: ReturnType<typeof initLttModule> | null = null;
let phyloCtrl: ReturnType<typeof initPhyloExplorer> | null = null;
let geoCtrl: ReturnType<typeof initGeoExplorer> | null = null;
type MapCtrl = {
  redraw: () => void;
  focusSample: (code: string) => void;
  filterByClade: (clade: string | null) => void;
  filterByEra: (minYear: number | null, maxYear: number) => void;
  filterByDualLineage: (mtGroup: string, yPrefix: string) => void;
};
let mapCtrl: MapCtrl | null = null;
let mapPromise: Promise<MapCtrl> | null = null;
let compareCtrl: MrcaCompareController | null = null;
let search: CladeSearch | null = null;
let tipApi: ReturnType<typeof createTooltip>;
let activeSample: string | null = null;
let treeClade: string | null = null;

function switchTab(tab: string, push = true) {
  activeTab = TABS.includes(tab) ? tab : 'ltt';
  document.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((b) => {
    const on = b.dataset.panel === `panel-${activeTab}`;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll<HTMLElement>('[role="tabpanel"]').forEach((p) => { p.hidden = p.id !== `panel-${activeTab}`; });
  tipApi.hideTip();
  if (activeTab === 'ltt') lttCtrl = lttCtrl ?? initLttModule(DATA, tipApi.showTip, tipApi.hideTip, zoomClade, openAncientEra);
  else if (activeTab === 'phylo') {
    phyloCtrl = phyloCtrl ?? initPhyloExplorer(
      DATA,
      paths,
      tipApi.showTip,
      tipApi.hideTip,
      openCompare,
      (c) => {
        treeClade = c;
        setSuiteClade(c, paths.get(c) ?? []);
        syncUrlState('phylo', c);
      },
    );
  } else if (activeTab === 'geo') geoCtrl = geoCtrl ?? initGeoExplorer(DATA, tipApi.showTip, tipApi.hideTip, zoomClade, openCompare, openAncientClade);
  else if (activeTab === 'ancient') void ensureMap();
  if (activeTab === 'ltt' && lttCtrl) lttCtrl.redraw();
  if (activeTab === 'phylo' && phyloCtrl) phyloCtrl.redraw();
  if (activeTab === 'geo' && geoCtrl) geoCtrl.redraw();

  if (push) {
    const activeClade = search?.getActiveClade() ?? (activeTab === 'phylo' ? treeClade : null);
    if (activeTab === 'compare' && compareCtrl) syncUrlState('compare', search?.getActiveClade() ?? null, compareCtrl.getPair());
    else if (activeTab === 'ancient' && activeSample) syncUrlState('ancient', search?.getActiveClade() ?? null, { sample: activeSample });
    else syncUrlState(activeTab, activeClade);
  }
}

function zoomTreeWithFallback(clade: string, via: string[] = []): boolean {
  for (const c of [clade, ...via]) {
    if (phyloCtrl?.zoomToClade(c)) return true;
  }
  return false;
}

function zoomClade(clade: string, via: string[] = []) {
  switchTab('phylo', true);
  zoomTreeWithFallback(clade, via);
  document.getElementById('panel-phylo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openCompare(clade: string) {
  switchTab('compare', true);
  compareCtrl?.setPair(clade, '', true);
  document.getElementById('panel-compare')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openComparePair(cladeA: string, cladeB: string) {
  switchTab('compare', true);
  compareCtrl?.setPair(cladeA, cladeB, true);
  document.getElementById('panel-compare')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openAncientClade(clade: string) {
  switchTab('ancient', true);
  void ensureMap({ clade });
  document.getElementById('panel-ancient')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openAncientEra(minYear: number, maxYear: number) {
  switchTab('ancient', true);
  void ensureMap({ minYear, maxYear });
  document.getElementById('panel-ancient')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ensureMap(target?: string | { sample?: string; clade?: string; minYear?: number | null; maxYear?: number }): Promise<MapCtrl> {
  const opts = typeof target === 'string' ? { sample: target } : (target ?? {});
  if (!mapPromise) {
    mapPromise = (async () => {
      await restPromise;
      const mod = await import('./charts/ancientMap');
      const ctrl = await mod.initAncientMapModule(
        DATA,
        tipApi.showTip,
        tipApi.hideTip,
        {
          onSelectSample: (code) => {
            activeSample = code;
            if (activeTab === 'ancient') syncUrlState('ancient', search?.getActiveClade() ?? null, { sample: code });
          },
          onOpenClade: (clade, ancestors = []) => {
            if (!search?.openFromUrl(clade, [...ancestors].reverse())) {
              search?.open('U5', '', true);
            }
          },
          onZoomTree: (clade, ancestors = []) => {
            zoomClade(clade, [...ancestors].reverse());
          },
          onCompare: openCompare,
          onComparePair: openComparePair,
        },
      );
      mapCtrl = ctrl;
      document.body.dataset.ancientReady = 'true';
      return ctrl;
    })();
  }
  return mapPromise.then((ctrl) => {
    if (opts.sample) {
      activeSample = opts.sample;
      ctrl.focusSample(opts.sample);
    } else if (opts.clade) {
      activeSample = null;
      ctrl.filterByClade(opts.clade);
    } else if (opts.maxYear !== undefined) {
      activeSample = null;
      ctrl.filterByEra(opts.minYear ?? null, opts.maxYear);
    } else {
      ctrl.redraw();
    }
    return ctrl;
  });
}

function hydrateOverview() {
  const m = DATA.meta;
  const bar = document.getElementById('overview-root-bar');
  if (bar) {
    bar.innerHTML = `<button type="button" class="root-seg" data-ov="U5a" style="width:${m.u5a_pct}%;background:#2563eb;"><span>U5a ${m.u5a_pct.toFixed(1)}%</span></button><button type="button" class="root-seg" data-ov="U5b" style="width:${m.u5b_pct}%;background:#7c3aed;"><span>U5b ${m.u5b_pct.toFixed(1)}%</span></button>`;
    bar.querySelectorAll<HTMLButtonElement>('[data-ov]').forEach((b) => { b.onclick = () => zoomClade(b.dataset.ov!); });
  }
  const grid = document.getElementById('overview-branches');
  if (grid) {
    grid.innerHTML = DATA.branches.slice(0, 10).map((b) => `<button type="button" class="branch-mini-card" data-ov="${escapeHtml(b.clade)}" style="border-top:3px solid ${escapeHtml(b.color)};text-align:left;"><div class="bm-name">${escapeHtml(b.clade)}</div><div class="bm-val">${b.global_testers.toLocaleString()}</div><div class="bm-sub">IE: ${b.ie_count} · ${b.share_of_u5_pct.toFixed(1)}%</div></button>`).join('');
    grid.querySelectorAll<HTMLButtonElement>('[data-ov]').forEach((b) => { b.onclick = () => zoomClade(b.dataset.ov!); });
  }
}

async function boot() {
  tipApi = createTooltip();
  initThemeToggle();
  mountSuiteNav('mtdna-u5');

  const core = (await fetch('./data/u5-mtdna-atlas.core.json').then((r) => r.json())) as Omit<U5AtlasData, 'ancient'>;
  DATA = { ...core, ancient: { geocoded: [], pending_coords: [] } };
  paths = buildFullPaths(DATA.lookup, 'U5');

  const m = DATA.meta;
  document.getElementById('hdr-u5-testers')!.textContent = m.u5_global_testers.toLocaleString();
  document.getElementById('hdr-tree-ver')!.textContent = m.tree_name;
  document.getElementById('ov-total')!.textContent = m.u5_global_testers.toLocaleString();
  document.getElementById('kpi-u5-total')!.textContent = m.u5_global_testers.toLocaleString();
  document.getElementById('kpi-u5-sub')!.textContent = `U5a ${m.u5a_pct}% · U5b ${m.u5b_pct}%`;
  document.getElementById('kpi-clades')!.textContent = String(m.clades_mapped);
  document.getElementById('kpi-ancient')!.textContent = String(m.ancient_geocoded);
  document.getElementById('kpi-ancient-sub')!.textContent = `♀ ${m.ancient_female_count} · ♂ ${m.ancient_male_count} (+${m.ancient_pending_count} pending)`;
  document.getElementById('kpi-homeland')!.textContent = m.top_homeland;
  document.getElementById('kpi-homeland-sub')!.textContent = `${m.top_homeland_pct}% of ${m.top_homeland} kits`;
  document.getElementById('kpi-variants')!.textContent = DATA.variant_stats.total_own_variants.toLocaleString();
  document.getElementById('kpi-variants-sub')!.textContent = `${DATA.variant_stats.back_mutation_count} back-mutations '!'`;
  document.getElementById('ftr-ver')!.textContent = m.tree_name;
  document.getElementById('ftr-date')!.textContent = m.generated_at_utc.slice(0, 10);

  document.querySelectorAll<HTMLElement>('.kpi-card.has-tip').forEach((card) => {
    const t = card.dataset.tip; if (!t) return;
    card.addEventListener('mousemove', (ev) => tipApi.showTip(ev, t));
    card.addEventListener('mouseleave', tipApi.hideTip);
    card.addEventListener('focus', () => tipApi.showTipAtEl(card, t));
    card.addEventListener('blur', tipApi.hideTip);
  });
  hydrateOverview();
  initVariantTriage(DATA, zoomClade, openCompare);
  const tabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  tabBtns.forEach((b, idx) => {
    b.onclick = () => switchTab((b.dataset.panel || 'panel-ltt').replace('panel-', ''), true);
    b.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowRight') {
        const next = tabBtns[(idx + 1) % tabBtns.length];
        next.focus();
        switchTab((next.dataset.panel || 'panel-ltt').replace('panel-', ''), true);
      } else if (ev.key === 'ArrowLeft') {
        const prev = tabBtns[(idx - 1 + tabBtns.length) % tabBtns.length];
        prev.focus();
        switchTab((prev.dataset.panel || 'panel-ltt').replace('panel-', ''), true);
      }
    });
  });
  document.getElementById('glossary-toggle-btn')?.addEventListener('click', () => { const g = document.getElementById('glossary-panel'); if (g) g.hidden = !g.hidden; });
  document.getElementById('glossary-close-btn')?.addEventListener('click', () => { const g = document.getElementById('glossary-panel'); if (g) g.hidden = true; });

  restPromise = fetch('./data/u5-mtdna-atlas.rest.json')
    .then((r) => r.json())
    .then((rest: Pick<U5AtlasData, 'ancient'>) => {
      DATA.ancient = rest.ancient;
      restReady = true;
      search?.refresh();
      compareCtrl?.refresh();
    })
    .catch(() => {
      restReady = true;
    });

  const variants: UniversalSearchVariant[] = [];
  for (const c of DATA.lookup) {
    for (const v of c.own_variants) {
      variants.push({
        variant: v.name,
        clade: c.clade,
        region: v.region,
        rate_class: v.rate_class,
        testers: c.global_testers,
      });
    }
  }

  search = initCladeSearch({
    current: 'mtdna-u5',
    clades: DATA.lookup,
    testersOf: (c) => c.global_testers,
    scope: `Index holds ${DATA.lookup.length} connected U5 subclades.`,
    examples: ['U5a1', 'U5a2', 'U5b1b', 'U5b1c', 'U5b2a', 'U5b3'],
    surprise: ['U5a1a', 'U5a1b', 'U5a2b', 'U5b1b', 'U5b1c', 'U5b1h', 'U5b2a', 'U5b2b', 'U5b2c', 'U5b3'],
    getBurials: () => [...DATA.ancient.geocoded, ...DATA.ancient.pending_coords].map((s) => ({ code: s.code, name: s.name, haplogroup: s.haplogroup, year_mean: s.year_mean, country: s.country, site: s.site, culture: s.culture, sex: s.sex })),
    getCountries: () => DATA.heatmap.countries.map((country) => ({ country })),
    getVariants: () => variants,
    onSelectBurial: (code) => { switchTab('ancient', true); void ensureMap(code); },
    onSelectCountry: () => switchTab('geo', true),
    onCompare: openCompare,
    onClose: () => {
      if (activeTab === 'phylo' && treeClade) {
        setSuiteClade(treeClade, paths.get(treeClade) ?? []);
      }
    },
    model: (clade) => {
      const c = DATA.lookup.find((x) => x.clade.toLowerCase() === clade.toLowerCase());
      if (!c) return null;
      const p = paths.get(c.clade) ?? [c.clade];
      const allAnc = [...DATA.ancient.geocoded, ...DATA.ancient.pending_coords];
      const nearest = restReady ? findNearestBurials(p, allAnc, (k) => paths.get(k), 4) : undefined;
      return {
        clade: c.clade, title: c.clade, region: c.label, formed: c.formed_mean, tmrca: c.tmrca_mean,
        ci: c.tmrca_oldest !== null && c.tmrca_youngest !== null ? [c.tmrca_oldest, c.tmrca_youngest] : null,
        testers: c.global_testers, testersLabel: 'Global U5 testers',
        extraStat: { value: String(c.ie_count), label: 'Ireland-EKA' },
        path: p, nearest,
        countries: { of: 'country', rows: c.countries.filter((r) => r.prevalence_pct !== null).slice(0, 6).map((r) => ({ country: r.country, pct: r.prevalence_pct!, count: r.count, living: r.est_living_carriers })) },
        actions: [{ label: 'Zoom in Tree', run: () => zoomClade(c.clade) }],
      };
    },
  });

  compareCtrl = initMrcaCalculator({
    atlasId: 'mtdna-u5', rootClade: 'U5', testersLabel: 'Global testers',
    defaultA: 'U5a1', defaultB: 'U5b1',
    refYear: Number(m.generated_at_utc.slice(0, 4)) || 2026,
    presets: [
      { a: 'U5a1', b: 'U5b1', label: 'U5a1 vs. U5b1' },
      { a: 'U5a1a', b: 'U5a2', label: 'U5a1a vs. U5a2' },
      { a: 'U5b1b', b: 'U5b1c', label: 'U5b1b vs. U5b1c' },
      { a: 'U5b2a', b: 'U5b3', label: 'U5b2a vs. U5b3' },
    ],
    getClades: () => DATA.lookup.map((c) => ({ clade: c.clade, label: c.label, testers: c.global_testers, tmrcaMean: c.tmrca_mean, formedMean: c.formed_mean, color: c.color, ancestors: c.ancestors, discoverUrl: c.discover_url })),
    getBurials: () => [...DATA.ancient.geocoded, ...DATA.ancient.pending_coords].map((s) => ({ code: s.code, name: s.name, haplogroup: s.haplogroup, year_mean: s.year_mean, country: s.country, ancestors: s.ancestors, site: s.site, culture: s.culture, sex: s.sex, ydna: s.haplogroup_y })),
    getCountriesForPath: (_p, cl) => { const c = DATA.lookup.find((x) => x.clade === cl); return c ? { ofClade: c.clade, isInherited: false, rows: c.countries.map((r) => ({ country: r.country, count: r.count, prevalencePct: r.prevalence_pct })) } : null; },
    onOpenClade: (clade) => {
      const hit = DATA.lookup.find((c) => c.clade.toLowerCase() === clade.trim().toLowerCase());
      const via = hit ? [...orientRootFirst(hit.ancestors, hit.clade)].filter((p) => p !== hit.clade).reverse() : [];
      search?.openFromUrl(clade, via);
    },
    onOpenBurial: (code) => { switchTab('ancient', true); void ensureMap(code); },
  });

  mountCiteButton(`U5 Deep mtDNA Atlas (FTDNA Discover ${m.tree_name}, snapshot ${m.generated_at_utc.slice(0, 10)}). https://davrock.github.io/u5-mtdna-atlas/`);
  wireShareButton('share-view-btn');
  wireKeyboardShortcuts();

  let resizeTimer: number | null = null;
  window.addEventListener('resize', () => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (activeTab === 'ltt') lttCtrl?.redraw();
      else if (activeTab === 'phylo') phyloCtrl?.redraw();
      else if (activeTab === 'ancient') mapCtrl?.redraw();
      else if (activeTab === 'geo') geoCtrl?.redraw();
    }, 150);
  });

  const applyState = (st: UrlState) => {
    switchTab(st.tab || 'ltt', false);
    if (st.tab === 'compare' && (st.a || st.b)) compareCtrl?.setPair(st.a || 'U5a1', st.b || 'U5b1', false);
    if (st.tab === 'ancient' && st.sample) void ensureMap(st.sample);
    if (st.tab === 'phylo' && st.clade) zoomTreeWithFallback(st.clade, st.via);
    if (st.clade) search?.openFromUrl(st.clade, st.via);
    else if (st.tab !== 'phylo') setSuiteClade(null);
  };

  applyState(readUrlState());
  enableHistory(applyState);

  document.body.dataset.atlasReady = 'true';
}

void boot();
