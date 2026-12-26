import * as d3 from 'd3';
import { feature } from 'topojson-client';
import countriesAtlas from 'world-atlas/countries-110m.json';
import type { AncientSample, U5AtlasData } from '../types';
import { copyText } from '../utils/atlasTools';
import { discoverMtUrl, getAncientCitation, ISO_NUM_TO_COUNTRY, yfullMtUrl } from '../utils/editorialAtlas';
import { cladeSlug } from '../utils/lineage';
import { downloadCsv, exportSvgWithCitation } from '../utils/researchExport';
import { escapeHtml, fmtYear, type TipFn } from './ltt';

const PRESETS: Record<string, { center: [number, number]; scale: number }> = {
  europe: { center: [14, 53], scale: 520 },
  'north-atlantic': { center: [0, 54], scale: 820 },
  nordic: { center: [20, 62], scale: 760 },
  ireland: { center: [-4.5, 54.4], scale: 2150 },
};

const ERAS = [
  { id: 'paleo', label: 'Paleolithic', cutoff: -10000, min: -99999, max: -10000 },
  { id: 'meso', label: 'Mesolithic', cutoff: -4500, min: -10000, max: -4500 },
  { id: 'neo', label: 'Neolithic', cutoff: -2000, min: -4500, max: -2000 },
  { id: 'ba', label: 'Bronze Age', cutoff: -800, min: -2000, max: -800 },
  { id: 'ia', label: 'Iron Age', cutoff: 400, min: -800, max: 400 },
  { id: 'med', label: 'Viking & Medieval', cutoff: 1600, min: 400, max: 1600 },
];

const CULTURES = [
  { key: 'paleo', label: 'Paleolithic', match: /paleolithic|magdalenian|gravettian|epigravettian|azilian/i },
  { key: 'meso', label: 'Mesolithic WHG', match: /mesolithic|hunter|gatherer|whg|ehg/i },
  { key: 'neo', label: 'Neolithic', match: /neolithic|megalith|portal|passage|lbk|trb|funnel/i },
  { key: 'steppe', label: 'Corded / Beaker', match: /corded|beaker|yamnaya|steppe/i },
  { key: 'ba', label: 'Bronze Age', match: /bronze/i },
  { key: 'med', label: 'Viking & Medieval', match: /viking|norse|medieval|iron/i },
];

export interface AncientMapCallbacks {
  onSelectSample?: (code: string) => void;
  onOpenClade?: (clade: string, ancestors?: string[]) => void;
  onZoomTree?: (clade: string, ancestors?: string[]) => void;
  onCompare?: (clade: string) => void;
}

export async function initAncientMapModule(
  data: U5AtlasData,
  showTip: TipFn,
  hideTip: () => void,
  cbOrFn?: ((code: string) => void) | AncientMapCallbacks,
  onCompareLegacy?: (clade: string) => void,
) {
  const callbacks: AncientMapCallbacks =
    typeof cbOrFn === 'function'
      ? { onSelectSample: cbOrFn, onCompare: onCompareLegacy }
      : (cbOrFn ?? { onCompare: onCompareLegacy });

  const stage = document.getElementById('ancient-map-chart');
  const detailEl = document.getElementById('anc-detail');
  const slider = document.getElementById('anc-year-slider') as HTMLInputElement | null;
  const playBtn = document.getElementById('anc-play-btn') as HTMLButtonElement | null;
  const modernChk = document.getElementById('anc-show-modern') as HTMLInputElement | null;
  const sexSel = document.getElementById('anc-filter-sex') as HTMLSelectElement | null;
  const ydnaSel = document.getElementById('anc-filter-ydna') as HTMLSelectElement | null;
  const resetBtn = document.getElementById('anc-filter-reset') as HTMLButtonElement | null;
  const searchInput = document.getElementById('anc-search-input') as HTMLInputElement | null;
  if (!stage) return { redraw: () => {}, focusSample: () => {} };

  const allGeo = data.ancient.geocoded;
  const allPend = data.ancient.pending_coords;
  const allSamples = [...allGeo, ...allPend];
  const byCodeLower = new Map(allSamples.map((s) => [s.code.toLowerCase(), s]));
  const lookupSet = new Set(data.lookup.map((c) => c.clade));
  const resolveCladePage = (s: AncientSample): string => {
    if (lookupSet.has(s.haplogroup)) return s.haplogroup;
    if (s.mrca && lookupSet.has(s.mrca)) return s.mrca;
    for (let i = (s.ancestors?.length ?? 0) - 1; i >= 0; i--) {
      if (lookupSet.has(s.ancestors[i])) return s.ancestors[i];
    }
    return 'U5';
  };
  document.getElementById('anc-summary')!.textContent = `${data.meta.ancient_geocoded} geocoded U5 burials (+${data.meta.ancient_pending_count} awaiting coords; ♀ ${data.meta.ancient_female_count} / ♂ ${data.meta.ancient_male_count})`;
  document.getElementById('anc-geo-count')!.textContent = String(allGeo.length);
  document.getElementById('anc-pend-count')!.textContent = String(allPend.length);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const world = feature(countriesAtlas as any, (countriesAtlas as any).objects.countries) as any;
  const lookupU5 = data.lookup.find((c) => c.clade === 'U5');
  const hotMap = new Map((lookupU5?.countries ?? []).filter((r) => r.prevalence_pct !== null).map((r) => [r.country, r.prevalence_pct!]));
  const maxHot = d3.max([...hotMap.values()]) || 1;

  let group = 'ALL', culture: string | null = null, qText = '', preset = 'europe', pinned: string | null = null, timer: number | null = null, curSvg: SVGSVGElement | null = null;

  function filtered(): AncientSample[] {
    const cut = slider ? Number(slider.value) : 1600;
    const sx = sexSel?.value || 'all', yd = ydnaSel?.value || 'all', q = qText.trim().toLowerCase();
    const cDef = CULTURES.find((x) => x.key === culture);
    return allGeo.filter((s) => {
      if (s.year_mean !== null && s.year_mean > cut) return false;
      if (group !== 'ALL' && s.group !== group) return false;
      if (sx !== 'all' && s.sex !== sx) return false;
      if (yd === 'has' && !s.haplogroup_y) return false;
      if (yd === 'I' && !(s.haplogroup_y || '').startsWith('I')) return false;
      if (yd === 'R1b' && !(s.haplogroup_y || '').startsWith('R-')) return false;
      if (cDef && !cDef.match.test(`${s.culture} ${s.time_period} ${s.site}`)) return false;
      if (q && !`${s.code} ${s.name} ${s.haplogroup} ${s.site} ${s.country} ${s.culture} ${s.haplogroup_y || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderDetail(s: AncientSample | null) {
    if (!detailEl) return;
    if (!s) { detailEl.innerHTML = '<p class="small-note">Click any U5 burial dot to inspect details.</p>'; return; }
    const cit = getAncientCitation(s);
    const linkedClade = resolveCladePage(s);
    const sameSite = s.site
      ? allSamples.filter((x) => x.code !== s.code && x.site && x.site.toLowerCase() === s.site.toLowerCase() && (!s.country || !x.country || x.country === s.country))
      : [];
    const coburialScope = sameSite.length
      ? `Same-site co-burials (${s.site})`
      : s.country
        ? `Other U5 burials in ${s.country}`
        : '';
    const coBurials = (sameSite.length
      ? sameSite
      : s.country
        ? allSamples.filter((x) => x.code !== s.code && x.country === s.country)
        : []
    ).slice(0, 6);

    const coburialHtml = coBurials.length
      ? `<div class="anc-coburials">
          <div class="mini-kicker" style="margin-bottom:0.35rem;">${escapeHtml(coburialScope)} (${coBurials.length})</div>
          <div class="anc-coburial-list">
            ${coBurials
              .map((cb) => {
                const sx = cb.sex === 'F' ? '♀ ' : cb.sex === 'M' ? '♂ ' : '';
                return `<button type="button" class="anc-coburial-chip" data-cob="${escapeHtml(cb.code)}"><i style="background:${escapeHtml(cb.color)}"></i>${sx}${escapeHtml(cb.name)} <span>${escapeHtml(cb.haplogroup)}</span></button>`;
              })
              .join('')}
          </div>
        </div>`
      : '';

    detailEl.innerHTML = `
      <div class="card-head-row" style="margin-bottom:0.35rem;">
        <div><h3 style="margin:0;">${escapeHtml(s.name)}</h3><div class="muted" style="font-size:0.78rem;"><code>${escapeHtml(s.code)}</code> &middot; ${escapeHtml(s.site || 'Site n.s.')}, ${escapeHtml(s.country)}</div></div>
        <span class="badge-neutral">${s.sex === 'F' ? '♀ Female' : s.sex === 'M' ? '♂ Male' : 'n.s.'}</span>
      </div>
      <div class="lookup-metrics" style="margin:0.55rem 0;">
        <span>mtDNA: <strong style="font-family:var(--font-mono);color:${escapeHtml(s.color)};">${escapeHtml(s.haplogroup)}</strong></span>
        ${s.haplogroup_y ? `<span>Y: <code>${escapeHtml(s.haplogroup_y)}</code></span>` : ''}
        <span>Date: <strong>${fmtYear(s.year_mean)}</strong></span>
      </div>
      <p class="small-note" style="margin:0 0 0.4rem;"><strong>Context:</strong> ${escapeHtml([s.culture, s.time_period].filter(Boolean).join(' · ') || 'Published ancient genome')}</p>
      <p class="small-note" style="margin:0 0 0.4rem;"><strong>Source:</strong> <a href="${escapeHtml(cit.doiUrl)}" target="_blank" rel="noopener">${escapeHtml(cit.citation)} &nearr;</a></p>
      <div class="anc-deep-links">
        <div class="anc-deep-actions">
          ${callbacks.onOpenClade ? `<button type="button" class="btn-secondary" data-anc-action="card">Open Clade Card</button>` : ''}
          ${callbacks.onZoomTree ? `<button type="button" class="btn-secondary" data-anc-action="tree">Zoom in Tree</button>` : ''}
          ${callbacks.onCompare ? `<button type="button" class="btn-secondary" data-anc-action="compare">Compare MRCA</button>` : ''}
          <button type="button" class="btn-secondary anc-copy-link" data-anc-action="copy">Copy link</button>
          <a class="btn-primary" href="./clade/${encodeURIComponent(cladeSlug(linkedClade))}/" style="padding:0.25rem 0.65rem;">Open ${escapeHtml(linkedClade)} Page</a>
          <a class="btn-ghost" href="${escapeHtml(discoverMtUrl(s.mrca || s.haplogroup, 'ancient'))}" target="_blank" rel="noopener" style="padding:0.25rem 0.6rem;">Discover &nearr;</a>
          <a class="btn-ghost" href="${escapeHtml(yfullMtUrl(s.mrca || s.haplogroup))}" target="_blank" rel="noopener" style="padding:0.25rem 0.6rem;">YFull &nearr;</a>
        </div>
        ${coburialHtml}
      </div>`;

    const copyLink = () => {
      const url = `${window.location.origin}${window.location.pathname}?tab=ancient&sample=${encodeURIComponent(s.code)}`;
      copyText(url, 'Copied burial link').catch(() => {});
    };
    detailEl.querySelector('[data-anc-action="copy"]')?.addEventListener('click', copyLink);
    detailEl.querySelector('[data-anc-action="card"]')?.addEventListener('click', () => {
      callbacks.onOpenClade?.(linkedClade, s.ancestors);
    });
    detailEl.querySelector('[data-anc-action="tree"]')?.addEventListener('click', () => {
      callbacks.onZoomTree?.(linkedClade, s.ancestors);
    });
    detailEl.querySelector('[data-anc-action="compare"]')?.addEventListener('click', () => {
      callbacks.onCompare?.(linkedClade);
    });
    detailEl.querySelectorAll<HTMLButtonElement>('[data-cob]').forEach((b) => {
      b.onclick = () => focusSample(b.dataset.cob!);
    });
  }

  function redraw() {
    if (resetBtn) resetBtn.hidden = !(group !== 'ALL' || culture !== null || (sexSel?.value || 'all') !== 'all' || (ydnaSel?.value || 'all') !== 'all' || qText.trim());
    const rows = filtered();
    document.getElementById('anc-year-label')!.textContent = fmtYear(slider ? Number(slider.value) : 1600);
    document.getElementById('anc-count-label')!.textContent = `${rows.length} shown`;

    stage!.innerHTML = '';
    const W = Math.max(300, stage!.clientWidth || 720), H = Math.round(Math.min(480, Math.max(330, W * 0.6)));
    const p = PRESETS[preset] || PRESETS.europe;
    const proj = d3.geoMercator().center(p.center).scale(p.scale * (W / 720)).translate([W / 2, H / 2]);
    const pg = d3.geoPath(proj);
    const svg = d3.select(stage!).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', 'auto').style('border-radius', '8px');
    curSvg = svg.node();
    svg.append('rect').attr('width', W).attr('height', H).attr('class', 'map-ocean');
    const g = svg.append('g');
    const overlay = Boolean(modernChk?.checked);
    g.selectAll('path.land').data(world.features).join('path').attr('class', 'land').attr('d', pg as never)
      .attr('fill', (d: unknown) => {
        if (!overlay) return '';
        const id = String((d as { id?: string | number }).id ?? '').padStart(3, '0');
        const ctry = ISO_NUM_TO_COUNTRY[id];
        const prev = ctry ? hotMap.get(ctry) : undefined;
        return prev ? `rgba(124, 58, 237, ${(0.08 + (prev / maxHot) * 0.44).toFixed(3)})` : '';
      });
    const sc = new Map<string, number>();
    const pts = rows.map((s) => {
      const k = `${(s.lat ?? 0).toFixed(2)}_${(s.lon ?? 0).toFixed(2)}`, i = sc.get(k) ?? 0; sc.set(k, i + 1);
      const a = i * 2.3999632, r = i ? Math.sqrt(i) * 0.08 : 0;
      const xy = proj([(s.lon ?? 0) + Math.cos(a) * r, (s.lat ?? 0) + Math.sin(a) * r]) || [-99, -99];
      return { s, x: xy[0], y: xy[1] };
    });
    g.selectAll('circle.pin').data(pts).join('circle').attr('cx', (d) => d.x).attr('cy', (d) => d.y)
      .attr('r', (d) => d.s.code === pinned ? 7 : d.s.country === 'Ireland' ? 5.2 : 3.9)
      .attr('fill', (d) => d.s.color).attr('fill-opacity', 0.82).attr('stroke', (d) => d.s.code === pinned ? 'var(--ink)' : '#fff').attr('stroke-width', (d) => d.s.code === pinned ? 2 : 0.7).style('cursor', 'pointer')
      .on('mousemove', (ev, d) => showTip(ev, `<strong>${d.s.sex === 'F' ? '♀ ' : d.s.sex === 'M' ? '♂ ' : ''}${escapeHtml(d.s.name)}</strong><br/><code>${escapeHtml(d.s.haplogroup)}</code> · ${fmtYear(d.s.year_mean)}<br/>${escapeHtml(d.s.country)}`))
      .on('mouseleave', hideTip).on('click', (_ev, d) => focusSample(d.s.code));
    const zoom = d3.zoom<SVGSVGElement, unknown>().scaleExtent([0.8, 16]).on('zoom', (ev) => g.attr('transform', ev.transform));
    svg.call(zoom);
    const bar = document.createElement('div'); bar.className = 'map-zoom-controls';
    bar.innerHTML = `<button type="button" data-z="in">+</button><button type="button" data-z="out">&minus;</button><button type="button" data-z="r">&#8634;</button>`;
    stage!.appendChild(bar);
    bar.querySelector('[data-z="in"]')?.addEventListener('click', () => svg.transition().duration(250).call(zoom.scaleBy, 1.45));
    bar.querySelector('[data-z="out"]')?.addEventListener('click', () => svg.transition().duration(250).call(zoom.scaleBy, 1 / 1.45));
    bar.querySelector('[data-z="r"]')?.addEventListener('click', () => svg.transition().duration(250).call(zoom.transform, d3.zoomIdentity));

    const tEl = document.getElementById('anc-table');
    if (tEl) {
      tEl.innerHTML = `<thead><tr><th>Sample</th><th>Sex</th><th>mtDNA</th><th>Date</th><th>Location</th></tr></thead><tbody>${rows.slice(0, 120).map((s) => `<tr data-sc="${escapeHtml(s.code)}" style="cursor:pointer;"><td><strong>${escapeHtml(s.name)}</strong></td><td>${s.sex === 'F' ? '♀' : s.sex === 'M' ? '♂' : '—'}</td><td><code style="color:${escapeHtml(s.color)};font-weight:700;">${escapeHtml(s.haplogroup)}</code></td><td>${fmtYear(s.year_mean)}</td><td>${escapeHtml(s.site ? `${s.site}, ${s.country}` : s.country)}</td></tr>`).join('')}</tbody>`;
      tEl.querySelectorAll<HTMLTableRowElement>('[data-sc]').forEach((tr) => { tr.onclick = () => focusSample(tr.dataset.sc!); });
    }
    const note = document.getElementById('anc-table-note');
    if (note) note.textContent = rows.length > 120 ? `Showing first 120 of ${rows.length} geocoded U5 burials.` : `${rows.length} geocoded U5 burials.`;
    const pEl = document.getElementById('anc-pend-table');
    if (pEl) {
      pEl.innerHTML = `<thead><tr><th>Sample</th><th>mtDNA</th><th>Date</th><th>Country</th></tr></thead><tbody>${allPend.slice(0, 60).map((s) => `<tr data-ps="${escapeHtml(s.code)}" style="cursor:pointer;"><td><strong>${escapeHtml(s.name)}</strong></td><td><code>${escapeHtml(s.haplogroup)}</code></td><td>${fmtYear(s.year_mean)}</td><td>${escapeHtml(s.country)}</td></tr>`).join('')}</tbody>`;
      pEl.querySelectorAll<HTMLTableRowElement>('[data-ps]').forEach((tr) => { tr.onclick = () => focusSample(tr.dataset.ps!); });
    }
    renderDetail(pinned ? byCodeLower.get(pinned.toLowerCase()) ?? null : rows.find((x) => /killuragh|cheddar|loschbour/i.test(x.name)) ?? rows[0] ?? null);
  }

  function focusSample(code: string) {
    const hit = byCodeLower.get(code.toLowerCase());
    if (!hit) return;
    pinned = hit.code;
    if (slider && hit.year_mean !== null && hit.year_mean > Number(slider.value)) {
      slider.value = String(Math.max(1600, Math.ceil(hit.year_mean / 100) * 100));
    }
    if (group !== 'ALL' && hit.group !== group) {
      group = 'ALL';
      drawPills();
    }
    if (sexSel && sexSel.value !== 'all' && hit.sex !== sexSel.value) sexSel.value = 'all';
    if (ydnaSel && ydnaSel.value !== 'all') ydnaSel.value = 'all';
    callbacks.onSelectSample?.(hit.code);
    redraw();
  }

  const pillsEl = document.getElementById('anc-filter-pills');
  const drawPills = () => {
    if (!pillsEl) return;
    pillsEl.innerHTML = ['ALL', 'U5a1', 'U5a2', 'U5b1', 'U5b2', 'U5b3'].map((g) => `<button type="button" class="legend-btn ${group === g ? 'active' : ''}" data-g="${g}">${g === 'ALL' ? 'All U5' : g}</button>`).join('');
    pillsEl.querySelectorAll<HTMLButtonElement>('[data-g]').forEach((b) => { b.onclick = () => { group = b.dataset.g!; drawPills(); redraw(); }; });
  };
  const eraEl = document.getElementById('anc-era-strip');
  if (eraEl) {
    eraEl.innerHTML = ERAS.map((e) => `<button type="button" class="era-chip" data-c="${e.cutoff}"><strong>${e.label}</strong> <span>${allGeo.filter((s) => s.year_mean !== null && s.year_mean > e.min && s.year_mean <= e.max).length}</span></button>`).join('');
    eraEl.querySelectorAll<HTMLButtonElement>('[data-c]').forEach((b) => { b.onclick = () => { if (slider) slider.value = b.dataset.c!; redraw(); }; });
  }
  const cEl = document.getElementById('anc-culture-grid');
  const drawCult = () => {
    if (!cEl) return;
    cEl.innerHTML = CULTURES.map((c) => `<button type="button" class="culture-card ${culture === c.key ? 'active' : ''}" data-ck="${c.key}"><strong>${c.label}</strong><span>${allGeo.filter((s) => c.match.test(`${s.culture} ${s.time_period} ${s.site}`)).length} burials</span></button>`).join('');
    cEl.querySelectorAll<HTMLButtonElement>('[data-ck]').forEach((b) => { b.onclick = () => { culture = culture === b.dataset.ck ? null : b.dataset.ck!; drawCult(); redraw(); }; });
  };
  const sEl = document.getElementById('anc-sites-strip');
  if (sEl) {
    const bm = new Map<string, { n: number; c: string }>();
    for (const s of allGeo) { if (!s.site || s.site.length < 3) continue; const e = bm.get(s.site) ?? { n: 0, c: s.country }; e.n++; bm.set(s.site, e); }
    sEl.innerHTML = [...bm.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([st, v]) => `<button type="button" class="site-chip" data-st="${escapeHtml(st)}"><strong>${escapeHtml(st)}</strong> <span>${v.n} · ${escapeHtml(v.c)}</span></button>`).join('');
    sEl.querySelectorAll<HTMLButtonElement>('[data-st]').forEach((b) => { b.onclick = () => { qText = b.dataset.st!; if (searchInput) searchInput.value = qText; redraw(); }; });
  }

  slider?.addEventListener('input', redraw); modernChk?.addEventListener('change', redraw); sexSel?.addEventListener('change', redraw); ydnaSel?.addEventListener('change', redraw);
  searchInput?.addEventListener('input', () => { qText = searchInput.value; redraw(); });
  resetBtn?.addEventListener('click', () => { group = 'ALL'; culture = null; qText = ''; if (searchInput) searchInput.value = ''; if (sexSel) sexSel.value = 'all'; if (ydnaSel) ydnaSel.value = 'all'; drawPills(); drawCult(); redraw(); });
  document.querySelectorAll<HTMLButtonElement>('[data-map-view]').forEach((b) => { b.onclick = () => { preset = b.dataset.mapView!; document.querySelectorAll('[data-map-view]').forEach((x) => x.classList.toggle('active', x === b)); redraw(); }; });
  playBtn?.addEventListener('click', () => {
    if (!slider) return;
    if (timer) { window.clearInterval(timer); timer = null; playBtn.innerHTML = '&#9654; Play Timeline'; return; }
    if (Number(slider.value) >= 1600) slider.value = '-32000';
    playBtn.innerHTML = '&#10074;&#10074; Pause';
    timer = window.setInterval(() => { const n = Number(slider.value) + 1500; if (n > 1600) { slider.value = '1600'; window.clearInterval(timer!); timer = null; playBtn.innerHTML = '&#9654; Play Timeline'; } else slider.value = String(n); redraw(); }, 450);
  });
  document.getElementById('export-anc-svg')?.addEventListener('click', () => { void exportSvgWithCitation(curSvg, 'u5-ancient-map', 'svg', `U5 Ancient DNA Map · ${data.meta.tree_name}`); });
  document.getElementById('export-anc-png')?.addEventListener('click', () => { void exportSvgWithCitation(curSvg, 'u5-ancient-map', 'png', `U5 Ancient DNA Map · ${data.meta.tree_name}`); });
  document.getElementById('export-anc-csv')?.addEventListener('click', () => {
    downloadCsv('u5-ancient-burials.csv', ['Code', 'Name', 'Sex', 'mtDNA', 'PairedY', 'YearMean', 'Country', 'Site', 'Culture', 'Lat', 'Lon'], filtered().map((r) => [r.code, r.name, r.sex, r.haplogroup, r.haplogroup_y || '', r.year_mean, r.country, r.site, r.culture, r.lat, r.lon]));
  });

  drawPills(); drawCult(); redraw();
  return { redraw, focusSample };
}
