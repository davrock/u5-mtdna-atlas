import { initGeoExplorer } from './charts/geoExplorer';
import { escapeHtml, initLttModule } from './charts/ltt';
import { initPhyloExplorer } from './charts/phyloExplorer';
import { initVariantTriage } from './charts/variantTriage';
import type { U5AtlasData } from './types';
import { enableHistory, mountCiteButton, readUrlState, syncUrlState, wireKeyboardShortcuts, wireShareButton } from './utils/atlasTools';
import { initThemeToggle } from './utils/editorialAtlas';
import { buildFullPaths, findNearestBurials, type UrlState } from './utils/lineage';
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
type MapCtrl = { redraw: () => void; focusSample: (code: string) => void };
let mapCtrl: MapCtrl | null = null;
let mapPromise: Promise<MapCtrl> | null = null;
let compareCtrl: MrcaCompareController | null = null;
let search: CladeSearch | null = null;
let tipApi: ReturnType<typeof createTooltip>;

function switchTab(tab: string) {
  activeTab = TABS.includes(tab) ? tab : 'ltt';
  document.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((b) => {
    const on = b.dataset.panel === `panel-${activeTab}`;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll<HTMLElement>('[role="tabpanel"]').forEach((p) => { p.hidden = p.id !== `panel-${activeTab}`; });
  tipApi.hideTip();
  if (activeTab === 'ltt') lttCtrl = lttCtrl ?? initLttModule(DATA, tipApi.showTip, tipApi.hideTip, zoomClade);
  else if (activeTab === 'phylo') phyloCtrl = phyloCtrl ?? initPhyloExplorer(DATA, paths, tipApi.showTip, tipApi.hideTip, openCompare, (c) => { setSuiteClade(c, paths.get(c) ?? []); syncUrlState('phylo', c); });
  else if (activeTab === 'geo') geoCtrl = geoCtrl ?? initGeoExplorer(DATA, tipApi.showTip, tipApi.hideTip, zoomClade, openCompare);
  else if (activeTab === 'ancient') void ensureMap();
  if (activeTab === 'ltt' && lttCtrl) lttCtrl.redraw();
  if (activeTab === 'phylo' && phyloCtrl) phyloCtrl.redraw();
  if (activeTab === 'geo' && geoCtrl) geoCtrl.redraw();
  syncUrlState(activeTab, null);
}

function zoomClade(clade: string) {
  switchTab('phylo');
  phyloCtrl?.zoomToClade(clade);
  document.getElementById('panel-phylo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openCompare(clade: string) {
  switchTab('compare');
  compareCtrl?.setPair(clade, '', true);
  document.getElementById('panel-compare')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ensureMap(): Promise<MapCtrl> {
  if (mapCtrl) { mapCtrl.redraw(); return Promise.resolve(mapCtrl); }
  if (!mapPromise) {
    mapPromise = (async () => {
      await restPromise;
      const mod = await import('./charts/ancientMap');
      const ctrl = await mod.initAncientMapModule(
        DATA,
        tipApi.showTip,
        tipApi.hideTip,
        (code) => { if (activeTab === 'ancient') syncUrlState('ancient', null, { sample: code }); },
        openCompare,
      );
      mapCtrl = ctrl;
      document.body.dataset.ancientReady = 'true';
      return ctrl;
    })();
  }
  return mapPromise;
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
  document.getElementById('kpi-focus')!.textContent = `${m.u5b1d1a5_ie_testers} / ${m.u5b1d1a5_testers}`;
  document.getElementById('kpi-focus-sub')!.textContent = `Ireland kits (U5b1d1a5, C12123T)`;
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
  initVariantTriage(DATA, zoomClade);
  document.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((b) => { b.onclick = () => switchTab((b.dataset.panel || 'panel-ltt').replace('panel-', '')); });
  document.getElementById('glossary-toggle-btn')?.addEventListener('click', () => { const g = document.getElementById('glossary-panel'); if (g) g.hidden = !g.hidden; });
  document.getElementById('glossary-close-btn')?.addEventListener('click', () => { const g = document.getElementById('glossary-panel'); if (g) g.hidden = true; });

  restPromise = fetch('./data/u5-mtdna-atlas.rest.json')
    .then((r) => r.json())
    .then((rest: Pick<U5AtlasData, 'ancient'>) => {
      DATA.ancient = rest.ancient;
      restReady = true;
      search?.refresh();
      compareCtrl?.refresh();
    });

  search = initCladeSearch({
    current: 'mtdna-u5',
    clades: DATA.lookup,
    testersOf: (c) => c.global_testers,
    scope: `Index holds ${DATA.lookup.length} connected U5 subclades.`,
    examples: ['U5b1d1a5', 'U5b1d', 'U5b1b', 'U5a1a', 'U5b2a', 'U5b3'],
    surprise: ['U5b1d1a5', 'U5b1b', 'U5b1c', 'U5b1h', 'U5b2a', 'U5b2c', 'U5a1a', 'U5b3'],
    getBurials: () => DATA.ancient.geocoded.map((s) => ({ code: s.code, name: s.name, haplogroup: s.haplogroup, year_mean: s.year_mean, country: s.country, site: s.site, culture: s.culture, sex: s.sex })),
    getCountries: () => DATA.heatmap.countries.map((country) => ({ country })),
    onSelectBurial: (code) => { switchTab('ancient'); void ensureMap().then((ctrl) => ctrl?.focusSample(code)); },
    onSelectCountry: () => switchTab('geo'),
    onCompare: openCompare,
    model: (clade) => {
      const c = DATA.lookup.find((x) => x.clade.toLowerCase() === clade.toLowerCase());
      if (!c) return null;
      const p = paths.get(c.clade) ?? [c.clade];
      const nearest = restReady ? findNearestBurials(p, DATA.ancient.geocoded, (k) => paths.get(k), 4) : undefined;
      return {
        clade: c.clade, title: c.clade, region: c.label, formed: c.formed_mean, tmrca: c.tmrca_mean,
        ci: c.tmrca_oldest !== null && c.tmrca_youngest !== null ? [c.tmrca_oldest, c.tmrca_youngest] : null,
        testers: c.global_testers, testersLabel: 'Global U5 testers',
        extraStat: { value: String(c.ie_count), label: 'Ireland-EKA' },
        path: p, nearest,
        countries: { of: 'country', rows: c.countries.filter((r) => r.prevalence_pct !== null).slice(0, 6).map((r) => ({ country: r.country, pct: r.prevalence_pct!, count: r.count })) },
        actions: [{ label: 'Zoom in Tree', run: () => zoomClade(c.clade) }],
      };
    },
  });

  compareCtrl = initMrcaCalculator({
    atlasId: 'mtdna-u5', rootClade: 'U5', testersLabel: 'Global testers',
    defaultA: 'U5b1d1a5', defaultB: 'U5b1c',
    presets: [
      { a: 'U5b1d1a5', b: 'U5b1c', label: 'U5b1d1a5 vs. U5b1c' },
      { a: 'U5b1d', b: 'U5b1b', label: 'U5b1d vs. U5b1b' },
      { a: 'U5a1a', b: 'U5b2a', label: 'U5a1a vs. U5b2a' },
      { a: 'U5b1', b: 'U5b3', label: 'U5b1 vs. U5b3' },
    ],
    getClades: () => DATA.lookup.map((c) => ({ clade: c.clade, label: c.label, testers: c.global_testers, tmrcaMean: c.tmrca_mean, formedMean: c.formed_mean, color: c.color, ancestors: c.ancestors, discoverUrl: c.discover_url })),
    getBurials: () => DATA.ancient.geocoded.map((s) => ({ code: s.code, name: s.name, haplogroup: s.haplogroup, year_mean: s.year_mean, country: s.country, ancestors: s.ancestors, site: s.site, culture: s.culture, sex: s.sex, ydna: s.haplogroup_y })),
    getCountriesForPath: (_p, cl) => { const c = DATA.lookup.find((x) => x.clade === cl); return c ? { ofClade: c.clade, isInherited: false, rows: c.countries.map((r) => ({ country: r.country, count: r.count, prevalencePct: r.prevalence_pct })) } : null; },
    onOpenClade: zoomClade,
    onOpenBurial: (code) => { switchTab('ancient'); void ensureMap().then((ctrl) => ctrl?.focusSample(code)); },
  });

  mountCiteButton(`U5 & U5b1d1a5 Deep mtDNA Atlas (FTDNA Discover ${m.tree_name}, snapshot ${m.generated_at_utc.slice(0, 10)}). https://davrock.github.io/u5-mtdna-atlas/`);
  wireShareButton('share-view-btn');
  wireKeyboardShortcuts();
  enableHistory((st: UrlState) => { if (st.tab) switchTab(st.tab); if (st.clade) search?.openFromUrl(st.clade, st.via); });

  const init = readUrlState();
  switchTab(init.tab || 'ltt');
  if (init.clade) search?.openFromUrl(init.clade, init.via);
  if (init.a || init.b) compareCtrl?.setPair(init.a || 'U5b1d1a5', init.b || 'U5b1c', false);
  if (init.sample && init.tab === 'ancient') void ensureMap().then((ctrl) => ctrl?.focusSample(init.sample!));

  document.body.dataset.atlasReady = 'true';
}

void boot();
