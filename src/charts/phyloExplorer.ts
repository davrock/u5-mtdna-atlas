import * as d3 from 'd3';
import type { LookupClade, U5AtlasData } from '../types';
import { discoverMtUrl, yfullMtUrl } from '../utils/editorialAtlas';
import { cladeSlug } from '../utils/lineage';
import { exportSvgWithCitation } from '../utils/researchExport';
import { escapeHtml, fmtYear, type TipFn } from './ltt';

type ColorMode = 'branch' | 'era' | 'bottleneck';

const QUICK = ['U5', 'U5a', 'U5a1', 'U5a1a', 'U5a2', 'U5b', 'U5b1', 'U5b1b', 'U5b1c', 'U5b1d', 'U5b1d1', 'U5b1d1a', 'U5b1d1a5', 'U5b2', 'U5b2a', 'U5b3'];
const ERA_BINS: [number, string, string][] = [
  [-18000, '#57534e', 'Paleolithic (>18k BCE)'],
  [-10000, '#7c2d12', 'Late Ice Age (18k–10k BCE)'],
  [-4500, '#7c3aed', 'Mesolithic (10k–4.5k BCE)'],
  [-2000, '#0f766e', 'Neolithic (4.5k–2k BCE)'],
  [400, '#d97706', 'BA / Iron Age'],
  [Infinity, '#2563eb', 'Historical (>400 CE)'],
];
const GAP_BINS: [number, string, string][] = [
  [10000, '#991b1b', '10,000+ yrs'],
  [5000, '#dc2626', '5,000–9,999 yrs'],
  [2000, '#ea580c', '2,000–4,999 yrs'],
  [0, '#94a3b8', 'Under 2,000 yrs'],
];

interface TNode { clade: string; data: LookupClade; children: TNode[]; ownWeight: number; }
type Wedge = d3.HierarchyRectangularNode<TNode>;

export function initPhyloExplorer(
  data: U5AtlasData,
  paths: Map<string, string[]>,
  showTip: TipFn,
  hideTip: () => void,
  onCompare: (clade: string) => void,
  onSelect?: (clade: string) => void,
) {
  const sbEl = document.getElementById('tree-sunburst');
  const bcEl = document.getElementById('tree-breadcrumb');
  const lgEl = document.getElementById('tree-legend');
  const dtEl = document.getElementById('tree-detail');
  const scEl = document.getElementById('tree-scatter');
  const qzEl = document.getElementById('tree-quick-zoom');
  if (!sbEl || !bcEl || !dtEl) return { zoomToClade: () => {}, redraw: () => {} };

  const byClade = new Map(data.lookup.map((c) => [c.clade, c]));
  const chMap = new Map<string, LookupClade[]>();
  for (const c of data.lookup) {
    if (c.parent && byClade.has(c.parent)) {
      const a = chMap.get(c.parent);
      if (a) a.push(c); else chMap.set(c.parent, [c]);
    }
  }
  function mk(cl: string): TNode {
    const info = byClade.get(cl)!;
    const ch = (chMap.get(cl) ?? []).sort((a, b) => b.global_testers - a.global_testers).map((x) => mk(x.clade));
    const sum = d3.sum(ch, (n) => n.data.global_testers);
    return { clade: cl, data: info, children: ch, ownWeight: Math.max(ch.length === 0 ? Math.max(1, info.global_testers) : 0, info.global_testers - sum) };
  }

  let colorMode: ColorMode = 'branch';
  let focus = 'U5';
  const fillOf = (w: Wedge) => {
    if (colorMode === 'era') return (ERA_BINS.find(([m]) => (w.data.data.tmrca_mean ?? 0) <= m) ?? ERA_BINS[5])[1];
    if (colorMode === 'bottleneck') return (GAP_BINS.find(([m]) => (w.data.data.bottleneck_yrs ?? 0) >= m) ?? GAP_BINS[3])[1];
    return w.data.data.color || '#64748b';
  };

  function renderDetail(cl: string) {
    const c = byClade.get(cl); if (!c) return;
    dtEl!.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
        <div><h3 style="margin:0;font-family:var(--font-mono);">${escapeHtml(c.clade)}</h3><div class="muted" style="font-size:0.8rem;">${escapeHtml(c.label)}</div></div>
        <span class="badge-neutral">${escapeHtml(c.group)}</span>
      </div>
      <div class="lookup-metrics" style="margin:0.65rem 0;">
        <span>Global: <strong>${c.global_testers.toLocaleString()}</strong></span>
        <span>Ireland: <strong>${c.ie_count}</strong></span>
        <span>TMRCA: <strong>${fmtYear(c.tmrca_mean)}</strong></span>
        ${c.bottleneck_yrs ? `<span>Bottleneck: <strong>${c.bottleneck_yrs.toLocaleString()} yrs</strong></span>` : ''}
      </div>
      ${c.own_variants.length ? `<div style="display:flex;flex-wrap:wrap;gap:0.3rem;margin-bottom:0.65rem;">${c.own_variants.map((v) => {
        const warn = v.is_back_mutation || v.rate_class.toLowerCase() === 'fast' || v.region.toLowerCase().startsWith('hvr');
        return `<span class="${warn ? 'badge-warn' : 'badge-neutral'}" style="font-family:var(--font-mono);font-size:0.7rem;">${escapeHtml(v.name)} (${escapeHtml(v.region)})</span>`;
      }).join('')}</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:0.45rem;">
        <a class="btn-primary" href="./clade/${encodeURIComponent(cladeSlug(c.clade))}/" style="padding:0.34rem 0.72rem;font-size:0.78rem;">Clade Page</a>
        <button type="button" class="btn-secondary" id="pd-cmp" style="padding:0.34rem 0.72rem;font-size:0.78rem;">Compare MRCA</button>
        <a class="btn-ghost" href="${escapeHtml(discoverMtUrl(c.clade))}" target="_blank" rel="noopener" style="padding:0.34rem 0.65rem;font-size:0.78rem;">Discover &nearr;</a>
        <a class="btn-ghost" href="${escapeHtml(yfullMtUrl(c.clade))}" target="_blank" rel="noopener" style="padding:0.34rem 0.65rem;font-size:0.78rem;">YFull &nearr;</a>
      </div>`;
    dtEl!.querySelector('#pd-cmp')?.addEventListener('click', () => onCompare(c.clade));
  }

  function renderSunburst() {
    sbEl!.innerHTML = '';
    const hier = d3.hierarchy<TNode>(mk(focus), (d) => d.children).sum((d) => Math.max(0, d.ownWeight)).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const maxD = Math.min(5, Math.max(1, hier.height));
    const size = Math.min(560, Math.max(280, sbEl!.clientWidth || 500));
    const R = size / 2 - 12;
    const root = d3.partition<TNode>().size([2 * Math.PI, maxD + 1])(hier) as Wedge;
    const arc = d3.arc<Wedge>().startAngle((d) => d.x0).endAngle((d) => d.x1).padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.008)).innerRadius((d) => Math.max(0, (d.y0 / (maxD + 1)) * R)).outerRadius((d) => Math.max(0, ((Math.min(d.y1, maxD + 1) - 0.04) / (maxD + 1)) * R));
    const svg = d3.select(sbEl!).append('svg').attr('viewBox', `${-size / 2} ${-size / 2} ${size} ${size}`).style('width', '100%').style('max-width', `${size}px`).style('height', 'auto').style('display', 'block').style('margin', '0 auto');
    const vis = root.descendants().filter((d) => d.depth > 0 && d.depth <= maxD && d.x1 - d.x0 > 0.012);
    svg.selectAll('path').data(vis).join('path').attr('d', (d) => arc(d) ?? '').attr('fill', fillOf).attr('fill-opacity', (d) => Math.max(0.45, 0.92 - d.depth * 0.08)).attr('stroke', 'var(--surface)').attr('stroke-width', 1).style('cursor', 'pointer')
      .on('mousemove', (ev, d) => showTip(ev, `<strong>${escapeHtml(d.data.clade)}</strong><br/>Global: <b>${d.data.data.global_testers.toLocaleString()}</b> · IE: <b>${d.data.data.ie_count}</b><br/>TMRCA: ${fmtYear(d.data.data.tmrca_mean)}`))
      .on('mouseleave', hideTip)
      .on('click', (_ev, d) => zoomToClade(d.data.clade));
    svg.selectAll('text.wl').data(vis.filter((d) => (d.x1 - d.x0) * (d.y0 + 1) > 0.42 && d.depth <= 3)).join('text')
      .attr('transform', (d) => { const a = (((d.x0 + d.x1) / 2) * 180) / Math.PI; const r = (((d.y0 + d.y1) / 2) / (maxD + 1)) * R; return `rotate(${a - 90}) translate(${r},0) rotate(${a < 180 ? 0 : 180})`; })
      .attr('dy', '0.35em').attr('text-anchor', 'middle').style('font-size', '9.5px').style('font-weight', '700').style('fill', '#fff').style('pointer-events', 'none')
      .text((d) => d.data.clade.length > 9 ? `${d.data.clade.slice(0, 8)}…` : d.data.clade);
    const par = byClade.get(focus)?.parent;
    const ctr = svg.append('g').style('cursor', par ? 'pointer' : 'default');
    ctr.append('circle').attr('r', Math.max(30, R / (maxD + 1) - 2)).attr('fill', 'var(--surface-alt)').attr('stroke', 'var(--border-strong)');
    ctr.append('text').attr('text-anchor', 'middle').attr('dy', par ? '-0.1em' : '0.35em').style('font-size', '11px').style('font-weight', '800').style('font-family', 'var(--font-mono)').style('fill', 'var(--ink)').text(focus);
    if (par && byClade.has(par)) { ctr.append('text').attr('text-anchor', 'middle').attr('dy', '1.15em').style('font-size', '9px').style('fill', 'var(--ink-muted)').text(`↑ ${par}`); ctr.on('click', () => zoomToClade(par)); }

    const chain = paths.get(focus) ?? [focus];
    bcEl!.innerHTML = chain.filter((c) => byClade.has(c)).map((c, i, a) => i === a.length - 1 ? `<strong>${escapeHtml(c)}</strong>` : `<button type="button" class="bc-btn" data-bc="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join(' <span class="muted">&rsaquo;</span> ');
    bcEl!.querySelectorAll<HTMLButtonElement>('[data-bc]').forEach((b) => { b.onclick = () => zoomToClade(b.dataset.bc!); });
    if (qzEl) { qzEl.innerHTML = QUICK.filter((c) => byClade.has(c)).map((c) => `<button type="button" class="ie-pill ${c === focus ? 'active' : ''}" data-qz="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join(''); qzEl.querySelectorAll<HTMLButtonElement>('[data-qz]').forEach((b) => { b.onclick = () => zoomToClade(b.dataset.qz!); }); }
    if (lgEl) {
      lgEl.innerHTML = colorMode === 'branch'
        ? [['U5a1', '#2563eb'], ['U5a2', '#0284c7'], ['U5b1', '#7c3aed'], ['U5b2', '#0f766e'], ['U5b3', '#d97706']].map(([l, c]) => `<span class="legend-item"><span class="ie-swatch" style="background:${c};"></span>${l}</span>`).join('')
        : (colorMode === 'era' ? ERA_BINS : GAP_BINS).map(([, c, l]) => `<span class="legend-item"><span class="ie-swatch" style="background:${c};"></span>${l}</span>`).join('');
    }
    renderDetail(focus);
  }

  function renderScatter() {
    if (!scEl) return;
    scEl.innerHTML = '';
    const pts = data.lookup.filter((c) => c.clade !== 'U5' && c.global_testers >= 5 && c.bottleneck_yrs !== null && c.bottleneck_yrs >= 200);
    const W = Math.max(260, scEl.clientWidth || 380), H = 240, m = { top: 14, right: 16, bottom: 34, left: 46 };
    const x = d3.scaleLog().domain([Math.max(150, (d3.min(pts, (d) => d.bottleneck_yrs!) ?? 200) * 0.8), (d3.max(pts, (d) => d.bottleneck_yrs!) ?? 15000) * 1.15]).range([m.left, W - m.right]);
    const y = d3.scaleLog().domain([Math.max(1, (d3.min(pts, (d) => d.global_testers) ?? 5) * 0.6), (d3.max(pts, (d) => d.global_testers) ?? 15000) * 1.35]).range([H - m.bottom, m.top]);
    const svg = d3.select(scEl).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', 'auto');
    svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x).ticks(4, '~s')).selectAll('text').style('fill', 'var(--ink-muted)').style('font-size', '10px');
    svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(4, '~s')).selectAll('text').style('fill', 'var(--ink-muted)').style('font-size', '10px');
    svg.selectAll('circle').data(pts).join('circle').attr('cx', (d) => x(d.bottleneck_yrs!)).attr('cy', (d) => y(d.global_testers)).attr('r', (d) => d.clade === focus ? 6.5 : 4).attr('fill', (d) => d.color).attr('fill-opacity', (d) => d.clade === focus ? 1 : 0.72).attr('stroke', (d) => d.clade === focus ? 'var(--ink)' : 'var(--surface)').style('cursor', 'pointer')
      .on('mousemove', (ev, d) => showTip(ev, `<strong>${escapeHtml(d.clade)}</strong><br/>Global: ${d.global_testers.toLocaleString()} · IE: ${d.ie_count}<br/>Bottleneck: ${d.bottleneck_yrs!.toLocaleString()} yrs`))
      .on('mouseleave', hideTip).on('click', (_ev, d) => zoomToClade(d.clade));
    const labels = new Set(['U5a1', 'U5a2', 'U5b1', 'U5b2', 'U5b3', 'U5b1d', 'U5b1d1a5']);
    svg.selectAll('text.sl').data(pts.filter((d) => labels.has(d.clade))).join('text').attr('x', (d) => x(d.bottleneck_yrs!) + 6).attr('y', (d) => y(d.global_testers) + 3).style('font-size', '9.5px').style('font-weight', '700').style('font-family', 'var(--font-mono)').style('fill', 'var(--ink)').style('pointer-events', 'none').text((d) => d.clade);
  }

  function zoomToClade(cl: string) { if (!byClade.has(cl)) return; focus = cl; onSelect?.(cl); renderSunburst(); renderScatter(); }
  document.querySelectorAll<HTMLButtonElement>('[data-tree-color]').forEach((b) => { b.onclick = () => { colorMode = (b.dataset.treeColor as ColorMode) || 'branch'; document.querySelectorAll('[data-tree-color]').forEach((x) => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', String(on)); }); renderSunburst(); }; });
  document.getElementById('export-sunburst-svg')?.addEventListener('click', () => { void exportSvgWithCitation(sbEl!.querySelector('svg'), 'u5-mtdna-tree', 'svg', `U5 Family Tree Sunburst · ${data.meta.tree_name}`); });
  document.getElementById('export-sunburst-png')?.addEventListener('click', () => { void exportSvgWithCitation(sbEl!.querySelector('svg'), 'u5-mtdna-tree', 'png', `U5 Family Tree Sunburst · ${data.meta.tree_name}`); });
  renderSunburst(); renderScatter();
  return { zoomToClade, redraw: () => { renderSunburst(); renderScatter(); } };
}
