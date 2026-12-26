import * as d3 from 'd3';
import type { U5AtlasData } from '../types';
import { MTDNA_CLIMATE_HORIZONS } from '../utils/editorialAtlas';
import { downloadCsv, downloadJson, exportSvgWithCitation } from '../utils/researchExport';

export type TipFn = (evt: MouseEvent, html: string) => void;
export function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch,
  );
}
export function fmtYear(y: number | null | undefined): string {
  if (y === null || y === undefined) return 'n.d.';
  return y < 0 ? `${Math.abs(Math.round(y)).toLocaleString()} BCE` : `${Math.round(y).toLocaleString()} CE`;
}

interface U5Act {
  num: string; title: string; range: string; start: number; end: number; accent: string; focusClade: string; headline: string; narrative: string;
}

const U5_ACTS: U5Act[] = [
  { num: 'Act I', title: 'Paleolithic Origin', range: '24k–18k BCE', start: -24000, end: -18000, accent: '#7c3aed', focusClade: 'U5', headline: 'Early U5a & U5b diverge during Ice Age Eurasia', narrative: 'After splitting from U (~41,700 BCE), <strong>U5a</strong> and <strong>U5b</strong> establish the maternal backbone of Upper Paleolithic European hunter-gatherers across steppe and tundra fringes.' },
  { num: 'Act II', title: 'LGM Refugia & Bichon', range: '18k–10k BCE', start: -18000, end: -10000, accent: '#2563eb', focusClade: 'U5b1', headline: 'Glacial retreats shelter U5b1, U5b2, and U5a1', narrative: 'As the Last Glacial Maximum ended, U5b1h (<strong>Grotte du Bichon</strong>) and Magdalenian U5b2 lines expanded northward out of southwestern European refugia.' },
  { num: 'Act III', title: 'Mesolithic Golden Age', range: '10k–4500 BCE', start: -10000, end: -4500, accent: '#0f766e', focusClade: 'U5a1a', headline: 'Cheddar Man, Loschbour, Killuragh & La Braña', narrative: 'Western Hunter-Gatherers carried U5 at ~80%+ frequency: <strong>Cheddar Man</strong> (U5b1), <strong>Loschbour</strong> (U5a1a), <strong>La Braña</strong> (U5b2c1), and Ireland’s <strong>Killuragh Cave KGH6</strong> (U5b2a).' },
  { num: 'Act IV', title: 'Neolithic Survival', range: '4500–2000 BCE', start: -4500, end: -2000, accent: '#d97706', focusClade: 'U5b1c', headline: 'U5 persists beside Anatolian farmers & megaliths', narrative: 'Even as incoming Neolithic farmers brought H, K, J, and T, local hunter-gatherer women integrated into farming societies — visible at Ireland’s <strong>Poulnabrone</strong> (U5b1c) and <strong>Primrose Grange</strong> (U5b2c4).' },
  { num: 'Act V', title: 'Historical Subclades', range: '2000 BCE–1600 CE', start: -2000, end: 1600, accent: '#db2777', focusClade: 'U5a1', headline: 'Regional Iron Age, Migration & Medieval subclades', narrative: 'Deep Mesolithic trunks continued branching into fine-scale regional subclades across Nordic, Baltic, Central European, Atlantic, and Mediterranean populations — while full-sequence mtDNA testing reveals distinct local expansions across both <strong>U5a</strong> and <strong>U5b</strong>.' },
];

const SERIES_KEYS = ['U5a1', 'U5a2', 'U5b1', 'U5b2', 'U5b3'];

export function initLttModule(
  data: U5AtlasData,
  showTip: TipFn,
  hideTip: () => void,
  onZoom: (c: string) => void,
  onOpenEraAncient?: (start: number, end: number) => void,
) {
  const chartEl = document.getElementById('ltt-chart');
  const cumEl = document.getElementById('ltt-cum-chart');
  const insightsEl = document.getElementById('ltt-insights');
  const pillsEl = document.getElementById('ltt-pills');
  const stripEl = document.getElementById('story-act-strip');
  const spotEl = document.getElementById('story-spotlight');
  const clearBtn = document.getElementById('story-clear-btn') as HTMLButtonElement | null;
  const playBtn = document.getElementById('story-play-btn') as HTMLButtonElement | null;
  const climateChk = document.getElementById('ltt-show-climate') as HTMLInputElement | null;

  let metric: 'share' | 'splits' = 'share';
  let smooth: 'ci' | 'light' | 'raw' = 'ci';
  let showClimate = Boolean(climateChk?.checked ?? true);
  let activeAct: number | null = null;
  let timer: number | null = null;
  let mainSvg: SVGSVGElement | null = null;
  const keys = SERIES_KEYS.filter((k) => Boolean(data.ltt.series[k]));
  const visible = new Set(keys);

  function renderPills() {
    if (!pillsEl) return;
    pillsEl.innerHTML = keys
      .map((k) => `<button type="button" class="pill-btn ${visible.has(k) ? 'active' : ''}" data-sk="${k}"><span class="swatch" style="background:${data.ltt.series[k].color};"></span>${k} (${data.ltt.series[k].clade_count})</button>`)
      .join('');
    pillsEl.querySelectorAll<HTMLButtonElement>('[data-sk]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.sk!;
        if (visible.has(k) && visible.size > 1) visible.delete(k); else visible.add(k);
        renderPills(); redraw();
      };
    });
  }

  function renderActs() {
    if (!stripEl || !spotEl) return;
    stripEl.innerHTML = U5_ACTS.map((a, i) => `<button type="button" class="act-pill ${activeAct === i ? 'active' : ''}" data-act="${i}" style="--act-accent:${a.accent};"><span class="act-num">${a.num}</span><strong>${a.title}</strong><span class="act-range">${a.range}</span></button>`).join('');
    stripEl.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) => {
      b.onclick = () => { const i = Number(b.dataset.act); activeAct = activeAct === i ? null : i; renderActs(); redraw(); };
    });
    if (activeAct !== null) {
      const a = U5_ACTS[activeAct];
      spotEl.innerHTML = `<div class="act-spotlight-card" style="border-left:4px solid ${a.accent};">
        <strong>${a.num} · ${a.title} (${a.range})</strong>
        <div class="act-spot-headline">${a.headline}</div>
        <p>${a.narrative}</p>
        <div class="act-spot-actions">
          <button type="button" class="btn-secondary" id="act-jump-tree">Explore ${escapeHtml(a.focusClade)} in Tree</button>
          ${onOpenEraAncient ? `<button type="button" class="btn-secondary" id="act-jump-ancient">View Era in Ancient Map</button>` : ''}
        </div>
      </div>`;
      spotEl.querySelector('#act-jump-tree')?.addEventListener('click', () => onZoom(a.focusClade));
      spotEl.querySelector('#act-jump-ancient')?.addEventListener('click', () => onOpenEraAncient?.(a.start, a.end));
      spotEl.hidden = false; if (clearBtn) clearBtn.hidden = false;
    } else {
      spotEl.innerHTML = ''; spotEl.hidden = true; if (clearBtn) clearBtn.hidden = true;
    }
  }

  function redraw() {
    if (!chartEl) return;
    const bins = data.ltt.centuries;
    const vis = keys.filter((k) => visible.has(k));
    const badge = document.getElementById('ltt-mode-badge');
    const title = document.getElementById('ltt-chart-title');
    if (badge) badge.textContent = metric === 'share' ? '100% stacked share' : 'Branch splits / 400 yrs';
    if (title) title.textContent = metric === 'share' ? 'U5 Subclade Branching Share Over Time' : 'U5 New Branch Splits Over Time';

    const rows = bins.map((yr, i) => {
      const r: Record<string, number> = { year: yr };
      let sum = 0;
      let rawSum = 0;
      for (const k of vis) {
        const arr = smooth === 'raw' ? data.ltt.series[k].raw : smooth === 'light' ? data.ltt.series[k].light : data.ltt.series[k].ci;
        r[k] = Math.max(0, arr[i] ?? 0); sum += r[k];
        rawSum += Math.max(0, data.ltt.series[k].raw[i] ?? 0);
      }
      r._rawSum = rawSum;
      if (metric === 'share' && sum > 0) for (const k of vis) r[k] = (r[k] / sum) * 100;
      return r;
    });

    chartEl.innerHTML = '';
    const W = Math.max(300, chartEl.clientWidth || 880), H = 360, m = { top: 28, right: 20, bottom: 40, left: 50 };
    const x = d3.scaleLinear().domain([bins[0], bins[bins.length - 1]]).range([m.left, W - m.right]);
    const maxSmooth = d3.max(rows, (r) => d3.sum(vis, (k) => r[k])) ?? 1;
    const maxRaw = metric === 'splits' ? (d3.max(rows, (r) => r._rawSum) ?? 0) : 0;
    const maxY = metric === 'share' ? 100 : Math.max(maxSmooth, maxRaw, 1) * 1.12;
    const y = d3.scaleLinear().domain([0, maxY]).range([H - m.bottom, m.top]);
    const svg = d3.select(chartEl).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', 'auto');
    mainSvg = svg.node();

    if (showClimate) {
      for (const hz of MTDNA_CLIMATE_HORIZONS) {
        if (hz.end < bins[0] || hz.start > bins[bins.length - 1]) continue;
        const x0 = Math.max(m.left, x(hz.start)), x1 = Math.min(W - m.right, x(hz.end));
        if (x1 - x0 < 2) continue;
        svg.append('rect').attr('x', x0).attr('y', m.top).attr('width', x1 - x0).attr('height', H - m.top - m.bottom).attr('fill', hz.color).attr('fill-opacity', 0.16);
        svg.append('text').attr('x', (x0 + x1) / 2).attr('y', m.top - 7).attr('text-anchor', 'middle').style('font-size', '9px').style('font-weight', '600').style('fill', 'var(--ink-muted)').text(hz.label);
      }
    }

    if (metric === 'splits' && smooth !== 'raw') {
      const bw = Math.max(2, (W - m.left - m.right) / Math.max(1, bins.length) - 1.5);
      svg.selectAll('rect.raw-backdrop')
        .data(rows)
        .join('rect')
        .attr('class', 'raw-backdrop')
        .attr('x', (d) => x(d.year) - bw / 2)
        .attr('y', (d) => y(d._rawSum))
        .attr('width', bw)
        .attr('height', (d) => Math.max(0, y(0) - y(d._rawSum)))
        .attr('fill', 'var(--ink-muted)')
        .attr('fill-opacity', 0.14);
    }

    const stacked = d3.stack<Record<string, number>>().keys(vis)(rows);
    const area = d3.area<d3.SeriesPoint<Record<string, number>>>().x((d) => x(d.data.year)).y0((d) => y(d[0])).y1((d) => y(d[1])).curve(d3.curveMonotoneX);
    svg.selectAll('path.w').data(stacked).join('path').attr('d', area).attr('fill', (d) => data.ltt.series[d.key].color).attr('fill-opacity', 0.8).attr('stroke', 'var(--surface)').attr('stroke-width', 0.6);

    // Interactive vertical crosshair showing exact hovered bin across all visible series
    const crosshair = svg.append('line').attr('y1', m.top).attr('y2', H - m.bottom).attr('stroke', 'var(--ink)').attr('stroke-width', 1.2).attr('stroke-dasharray', '3 3').style('opacity', 0).style('pointer-events', 'none');
    const bisect = d3.bisector<Record<string, number>, number>((d) => d.year).center;
    svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(1, W - m.left - m.right)).attr('height', Math.max(1, H - m.top - m.bottom)).attr('fill', 'transparent').style('cursor', 'crosshair')
      .on('mousemove', (ev) => {
        const [mx] = d3.pointer(ev);
        const yr = x.invert(mx);
        const idx = Math.max(0, Math.min(rows.length - 1, bisect(rows, yr)));
        const row = rows[idx];
        crosshair.attr('x1', x(row.year)).attr('x2', x(row.year)).style('opacity', 0.65);
        const lines = vis
          .map((k) => `<div style="display:flex;justify-content:space-between;gap:12px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${data.ltt.series[k].color};margin-right:4px;"></span>${escapeHtml(k)}</span><strong>${metric === 'share' ? `${row[k].toFixed(1)}%` : row[k].toFixed(2)}</strong></div>`)
          .join('');
        const rawFooter = metric === 'splits' && smooth !== 'raw' ? `<div style="margin-top:4px;padding-top:3px;border-top:1px solid var(--border);font-size:0.74rem;color:var(--ink-muted);">Raw bin splits: <strong>${Math.round(row._rawSum)}</strong></div>` : '';
        showTip(ev, `<div style="font-weight:700;margin-bottom:3px;">${fmtYear(row.year)}</div>${lines}${rawFooter}`);
      })
      .on('mouseleave', () => { crosshair.style('opacity', 0); hideTip(); });

    if (activeAct !== null) {
      const a = U5_ACTS[activeAct];
      const ax0 = Math.max(m.left, x(a.start)), ax1 = Math.min(W - m.right, x(a.end));
      svg.append('rect').attr('x', m.left).attr('y', m.top).attr('width', Math.max(0, ax0 - m.left)).attr('height', H - m.top - m.bottom).attr('fill', 'var(--bg)').attr('fill-opacity', 0.5);
      svg.append('rect').attr('x', ax1).attr('y', m.top).attr('width', Math.max(0, W - m.right - ax1)).attr('height', H - m.top - m.bottom).attr('fill', 'var(--bg)').attr('fill-opacity', 0.5);
      svg.append('rect').attr('x', ax0).attr('y', m.top).attr('width', Math.max(2, ax1 - ax0)).attr('height', H - m.top - m.bottom).attr('fill', 'none').attr('stroke', a.accent).attr('stroke-width', 2).attr('stroke-dasharray', '5,3');
    }

    svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).ticks(7).tickFormat((d) => fmtYear(Number(d)))).selectAll('text').style('fill', 'var(--ink-muted)');
    svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((d) => metric === 'share' ? `${d}%` : String(d))).selectAll('text').style('fill', 'var(--ink-muted)');

    if (cumEl) {
      cumEl.innerHTML = '';
      const cW = Math.max(260, cumEl.clientWidth || 420), cH = 240, cm = { top: 14, right: 16, bottom: 32, left: 42 };
      const cx = d3.scaleLinear().domain([bins[0], bins[bins.length - 1]]).range([cm.left, cW - cm.right]);
      const cumMap = new Map(vis.map((k) => { let run = 0; return [k, data.ltt.series[k].raw.map((v) => (run += v))]; }));
      const cy = d3.scaleLinear().domain([0, (d3.max(vis, (k) => d3.max(cumMap.get(k)!) ?? 0) ?? 1) * 1.1]).nice().range([cH - cm.bottom, cm.top]);
      const cSvg = d3.select(cumEl).append('svg').attr('viewBox', `0 0 ${cW} ${cH}`).style('width', '100%').style('height', 'auto');
      for (const k of vis) cSvg.append('path').datum(cumMap.get(k)!).attr('d', d3.line<number>().x((_, i) => cx(bins[i])).y((d) => cy(d)).curve(d3.curveMonotoneX)).attr('fill', 'none').attr('stroke', data.ltt.series[k].color).attr('stroke-width', 2);
      cSvg.append('g').attr('transform', `translate(0,${cH - cm.bottom})`).call(d3.axisBottom(cx).ticks(5).tickFormat((d) => fmtYear(Number(d)))).selectAll('text').style('fill', 'var(--ink-muted)').style('font-size', '10px');
      cSvg.append('g').attr('transform', `translate(${cm.left},0)`).call(d3.axisLeft(cy).ticks(4)).selectAll('text').style('fill', 'var(--ink-muted)').style('font-size', '10px');
    }
    if (insightsEl) {
      const mInfo = data.meta;
      insightsEl.innerHTML = `
        <li><strong>Balanced Primary Split:</strong> <strong>U5a</strong> holds <strong>${mInfo.u5a_pct}%</strong> (${mInfo.u5a_testers.toLocaleString()}) and <strong>U5b</strong> holds <strong>${mInfo.u5b_pct}%</strong> (${mInfo.u5b_testers.toLocaleString()}) of all ${mInfo.u5_global_testers.toLocaleString()} U5 testers.</li>
        <li><strong>Deep Hunter-Gatherer Archive:</strong> ${mInfo.ancient_geocoded} mapped ancient U5 genomes (♀ ${mInfo.ancient_female_count} / ♂ ${mInfo.ancient_male_count}) document continuity across 30,000+ years.</li>
        <li><strong>Regional Diversity Across Europe:</strong> <strong>${escapeHtml(mInfo.top_homeland)}</strong> leads overall U5 prevalence (${mInfo.top_homeland_pct}%), while distinct subclades peak across Nordic, Baltic, Atlantic/British Isles, Central European, and Mediterranean populations.</li>
        <li><strong>Watch Back-Mutations:</strong> Fast HVR1/HVR2 positions (such as 16189, 16519, and 150) flip recurrently across unrelated branches (<code>!</code>/<code>!!</code>) — inspect any clade&rsquo;s full Coding vs. HVR mutation ladder in Tab 5.</li>`;
    }
  }

  const sbEl = document.getElementById('starburst-table');
  if (sbEl) {
    sbEl.innerHTML = `<thead><tr><th>Clade</th><th>Group</th><th>Children</th><th>Global</th><th>IE</th><th>TMRCA</th></tr></thead><tbody>${data.ltt.starbursts.slice(0, 14).map((r) => `<tr><td><button type="button" class="clade-link-btn" data-cl="${escapeHtml(r.clade)}">${escapeHtml(r.clade)}</button></td><td>${escapeHtml(r.group)}</td><td>${r.children_count}</td><td>${r.global_testers.toLocaleString()}</td><td>${r.ie_count}</td><td>${fmtYear(r.tmrca_mean)}</td></tr>`).join('')}</tbody>`;
    sbEl.querySelectorAll<HTMLButtonElement>('[data-cl]').forEach((b) => { b.onclick = () => onZoom(b.dataset.cl!); });
  }
  const bnEl = document.getElementById('bottleneck-table');
  if (bnEl) {
    bnEl.innerHTML = `<thead><tr><th>Clade</th><th>Span</th><th>Formed &rarr; TMRCA</th><th>Global</th></tr></thead><tbody>${data.ltt.bottlenecks.slice(0, 14).map((r) => `<tr><td><button type="button" class="clade-link-btn" data-cl="${escapeHtml(r.clade)}">${escapeHtml(r.clade)}</button></td><td><strong>${r.bottleneck_yrs.toLocaleString()} yrs</strong></td><td>${fmtYear(r.formed_mean)} &rarr; ${fmtYear(r.tmrca_mean)}</td><td>${r.global_testers.toLocaleString()}</td></tr>`).join('')}</tbody>`;
    bnEl.querySelectorAll<HTMLButtonElement>('[data-cl]').forEach((b) => { b.onclick = () => onZoom(b.dataset.cl!); });
  }

  function stop() { if (timer) { window.clearInterval(timer); timer = null; } if (playBtn) playBtn.innerHTML = '&#9654; Play 5-Act Story'; }
  document.getElementById('story-prev-btn')?.addEventListener('click', () => { stop(); activeAct = activeAct === null ? U5_ACTS.length - 1 : (activeAct - 1 + U5_ACTS.length) % U5_ACTS.length; renderActs(); redraw(); });
  document.getElementById('story-next-btn')?.addEventListener('click', () => { stop(); activeAct = activeAct === null ? 0 : (activeAct + 1) % U5_ACTS.length; renderActs(); redraw(); });
  clearBtn?.addEventListener('click', () => { stop(); activeAct = null; renderActs(); redraw(); });
  playBtn?.addEventListener('click', () => {
    if (timer) { stop(); return; }
    activeAct = activeAct === null ? 0 : (activeAct + 1) % U5_ACTS.length; renderActs(); redraw();
    playBtn.innerHTML = '&#10074;&#10074; Pause';
    timer = window.setInterval(() => { activeAct = ((activeAct ?? 0) + 1) % U5_ACTS.length; renderActs(); redraw(); }, 3500);
  });
  document.querySelectorAll<HTMLButtonElement>('#ltt-metric-toggle .seg-btn').forEach((b) => { b.onclick = () => { metric = (b.dataset.metric as 'share' | 'splits') || 'share'; document.querySelectorAll('#ltt-metric-toggle .seg-btn').forEach((x) => x.classList.toggle('active', x === b)); redraw(); }; });
  document.querySelectorAll<HTMLButtonElement>('#ltt-smooth-toggle .seg-btn').forEach((b) => { b.onclick = () => { smooth = (b.dataset.smooth as 'ci' | 'light' | 'raw') || 'ci'; document.querySelectorAll('#ltt-smooth-toggle .seg-btn').forEach((x) => x.classList.toggle('active', x === b)); redraw(); }; });
  climateChk?.addEventListener('change', () => { showClimate = Boolean(climateChk.checked); redraw(); });
  document.getElementById('export-ltt-svg')?.addEventListener('click', () => { void exportSvgWithCitation(mainSvg, 'u5-mtdna-waves', 'svg', `U5 Diversification Waves · ${data.meta.tree_name}`); });
  document.getElementById('export-ltt-png')?.addEventListener('click', () => { void exportSvgWithCitation(mainSvg, 'u5-mtdna-waves', 'png', `U5 Diversification Waves · ${data.meta.tree_name}`); });
  document.getElementById('export-ltt-csv')?.addEventListener('click', () => {
    const outRows = data.ltt.centuries.flatMap((yr, i) =>
      keys.map((k) => [yr, k, data.ltt.series[k].clade_count, data.ltt.series[k].raw[i] ?? 0, data.ltt.series[k].light[i] ?? 0, data.ltt.series[k].ci[i] ?? 0]),
    );
    downloadCsv('u5-mtdna-ltt-series.csv', ['Year', 'Series', 'Clade_Count', 'Raw', 'Light_Smoothed', 'CI68_Smoothed'], outRows);
  });
  document.getElementById('export-ltt-json')?.addEventListener('click', () => {
    downloadJson('u5-mtdna-ltt-series.json', { atlas: 'u5-mtdna-atlas', source: data.meta.tree_name }, { centuries: data.ltt.centuries, series: data.ltt.series });
  });

  renderPills(); renderActs(); redraw();
  return { redraw };
}
