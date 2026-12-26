import * as d3 from 'd3';
import type { U5AtlasData } from '../types';
import { cladeSlug } from '../utils/lineage';
import { downloadCsv, downloadJson, exportSvgWithCitation } from '../utils/researchExport';
import { escapeHtml, fmtYear, type TipFn } from './ltt';

export function initGeoExplorer(
  data: U5AtlasData,
  showTip: TipFn,
  hideTip: () => void,
  onZoom: (c: string) => void,
  onCompare?: (c: string) => void,
  onOpenAncient?: (c: string) => void,
) {
  const hmWrap = document.getElementById('u5-heatmap-wrap');
  const barEl = document.getElementById('geo-bar-chart');
  const biasEl = document.getElementById('u5-bias-chart');
  const selEl = document.getElementById('geo-clade-select') as HTMLSelectElement | null;
  const diaChk = document.getElementById('geo-include-diaspora') as HTMLInputElement | null;
  const spotEl = document.getElementById('clade-regional-spotlight');
  const matrixEl = document.getElementById('u5-branches-table');
  const lookupSet = new Set(data.lookup.map((c) => c.clade));

  let mode: 'prev' | 'pop' | 'raw' = 'prev';
  let selClade = 'U5';
  let barSvg: SVGSVGElement | null = null;

  const restClades = data.lookup
    .filter((c) => c.countries.some((r) => r.count > 0))
    .sort((a, b) => b.global_testers - a.global_testers)
    .map((c) => c.clade);
  const selectableClades = [
    ...data.heatmap.clades,
    ...data.branches.map((b) => b.clade),
    ...restClades,
  ].filter((c, i, a) => a.indexOf(c) === i && lookupSet.has(c));

  if (selEl) {
    selEl.innerHTML = selectableClades.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    selEl.value = selClade;
    selEl.onchange = () => { selClade = selEl.value; renderHeatmap(); renderBars(); renderSpotlight(); };
  }

  function selectClade(cl: string) {
    if (!lookupSet.has(cl)) return;
    selClade = cl;
    if (selEl) selEl.value = cl;
    renderHeatmap();
    renderBars();
    renderSpotlight();
  }

  function renderHeatmap() {
    if (!hmWrap) return;
    const { countries, clades, cells } = data.heatmap;
    const map = new Map(cells.map((c) => [`${c.clade}__${c.country}`, c]));
    const rowMax = new Map(clades.map((cl) => [cl, d3.max(countries, (ct) => map.get(`${cl}__${ct}`)?.prevalence_pct ?? 0) || 1]));
    hmWrap.innerHTML = `<table class="heatmap-table"><thead><tr><th>Clade</th>${countries.map((c) => `<th${c === 'Ireland' ? ' class="is-ireland-col"' : ''}>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${clades.map((cl) => {
      const mx = rowMax.get(cl) || 1;
      const isRowActive = cl === selClade;
      return `<tr${isRowActive ? ' class="heatmap-row-active"' : ''}><th data-cl="${escapeHtml(cl)}" style="cursor:pointer;font-family:var(--font-mono);">${escapeHtml(cl)}</th>${countries.map((ct) => {
        const c = map.get(`${cl}__${ct}`); if (!c) return '<td>—</td>';
        const r = Math.min(1, c.prevalence_pct / mx);
        const bg = r > 0 ? `rgba(124, 58, 237, ${(0.06 + r * 0.36).toFixed(3)})` : 'transparent';
        const lbl = c.prevalence_pct >= 1 ? `${c.prevalence_pct.toFixed(1)}%` : `${c.prevalence_pct.toFixed(2)}%`;
        return `<td${ct === 'Ireland' ? ' class="ie-heatmap-ie-col"' : ''} data-cl="${escapeHtml(cl)}" data-ct="${escapeHtml(ct)}" style="background:${bg};color:var(--ink);font-weight:${r > 0.45 ? 700 : 500};cursor:pointer;">${lbl}</td>`;
      }).join('')}</tr>`;
    }).join('')}</tbody></table>`;
    hmWrap.querySelectorAll<HTMLElement>('[data-cl]').forEach((el) => {
      const cl = el.dataset.cl!, ct = el.dataset.ct;
      el.onclick = () => selectClade(cl);
      if (ct) {
        const cell = map.get(`${cl}__${ct}`);
        if (cell) {
          el.onmousemove = (ev) => showTip(ev, `<strong>${escapeHtml(cl)} · ${escapeHtml(ct)}</strong><br/>Kits: ${cell.count.toLocaleString()} / ${cell.denominator?.toLocaleString()}<br/>Share: <b>${cell.prevalence_pct.toFixed(2)}%</b> (95% CI: ${cell.ci95_low}–${cell.ci95_high}%)${cell.est_living_carriers ? `<br/>Est. living (1.0&times;): ~${Math.round(cell.est_living_carriers).toLocaleString()}` : ''}`);
          el.onmouseleave = hideTip;
        }
      }
    });
  }

  function renderBars() {
    if (!barEl) return;
    const node = data.lookup.find((c) => c.clade === selClade) ?? data.lookup.find((c) => c.clade === 'U5');
    if (!node) return;
    const incDia = Boolean(diaChk?.checked);
    const rows = node.countries.filter((r) => (incDia || !r.is_diaspora) && r.count > 0)
      .sort((a, b) => mode === 'pop' ? (b.est_living_carriers ?? 0) - (a.est_living_carriers ?? 0) : mode === 'raw' ? b.count - a.count : (b.prevalence_pct ?? 0) - (a.prevalence_pct ?? 0))
      .slice(0, 12);
    const title = document.getElementById('geo-chart-title');
    if (title) title.textContent = `${node.clade} — ${mode === 'pop' ? 'Est. Living Carriers (1.0×)' : mode === 'raw' ? 'Raw Kits' : 'Adjusted Share %'}`;
    const sub = document.getElementById('geo-chart-sub');
    if (sub) {
      const tmrcaStr = node.tmrca_mean !== null ? `TMRCA ${fmtYear(node.tmrca_mean)}` : 'TMRCA n.d.';
      const popNote = mode === 'pop' ? ' · 1.0× full national population weighting' : '';
      sub.textContent = `${node.global_testers.toLocaleString()} global testers · ${node.ie_count.toLocaleString()} Ireland-EKA · ${tmrcaStr} · ${incDia ? 'Including diaspora pools' : 'Homelands only (diaspora excluded)'}${popNote}`;
    }
    barEl.innerHTML = '';
    if (!rows.length) {
      barEl.innerHTML = '<p class="small-note" style="padding:1rem 0;">No non-zero country records under current filter (try enabling Diaspora).</p>';
      return;
    }
    const W = Math.max(260, barEl.clientWidth || 440), m = { top: 12, right: 64, bottom: 26, left: 108 }, H = m.top + m.bottom + rows.length * 22;
    const val = (r: typeof rows[0]) => mode === 'pop' ? (r.est_living_carriers ?? 0) : mode === 'raw' ? r.count : (r.prevalence_pct ?? 0);
    const highVal = (r: typeof rows[0]) => mode === 'prev' && r.ci95_high !== null ? r.ci95_high : val(r);
    const x = d3.scaleLinear().domain([0, (d3.max(rows, highVal) ?? 1) * 1.15]).range([m.left, W - m.right]);
    const y = d3.scaleBand().domain(rows.map((r) => r.country)).range([m.top, H - m.bottom]).padding(0.2);
    const svg = d3.select(barEl).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', 'auto');
    barSvg = svg.node();
    svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y)).selectAll('text').style('fill', 'var(--ink)').style('font-size', '10.5px');
    const barG = svg.selectAll('g.bar-row').data(rows).join('g').attr('class', 'bar-row')
      .on('mousemove', (ev, d) => {
        const ciStr = d.ci95_low !== null && d.ci95_high !== null ? `<br/>95% CI: ${d.ci95_low.toFixed(2)}%–${d.ci95_high.toFixed(2)}%` : '';
        const livStr = d.est_living_carriers ? `<br/>Est. living (1.0&times;): ~${Math.round(d.est_living_carriers).toLocaleString()}` : '';
        showTip(ev, `<strong>${escapeHtml(node.clade)} · ${escapeHtml(d.country)}</strong><br/>Kits: ${d.count.toLocaleString()}${d.denominator ? ` / ${d.denominator.toLocaleString()}` : ''}<br/>Adjusted share: <b>${(d.prevalence_pct ?? 0).toFixed(2)}%</b>${ciStr}${livStr}`);
      })
      .on('mouseleave', hideTip);
    barG.append('rect').attr('x', m.left).attr('y', (d) => y(d.country) ?? 0).attr('width', (d) => Math.max(2, x(val(d)) - m.left)).attr('height', y.bandwidth()).attr('rx', 3).attr('fill', node.color || '#7c3aed');
    if (mode === 'prev') {
      barG.filter((d) => d.ci95_low !== null && d.ci95_high !== null).each(function (d) {
        const cy = (y(d.country) ?? 0) + y.bandwidth() / 2;
        const g = d3.select(this);
        const x1 = x(d.ci95_low!), x2 = x(d.ci95_high!);
        g.append('line').attr('x1', x1).attr('x2', x2).attr('y1', cy).attr('y2', cy).attr('stroke', 'var(--ink)').attr('stroke-width', 1.3).attr('opacity', 0.72);
        g.append('line').attr('x1', x1).attr('x2', x1).attr('y1', cy - 3.5).attr('y2', cy + 3.5).attr('stroke', 'var(--ink)').attr('stroke-width', 1.2).attr('opacity', 0.72);
        g.append('line').attr('x1', x2).attr('x2', x2).attr('y1', cy - 3.5).attr('y2', cy + 3.5).attr('stroke', 'var(--ink)').attr('stroke-width', 1.2).attr('opacity', 0.72);
      });
    }
    svg.selectAll('text.v').data(rows).join('text').attr('x', (d) => x(highVal(d)) + 6).attr('y', (d) => (y(d.country) ?? 0) + y.bandwidth() / 2 + 4).style('font-size', '10px').style('font-weight', '600').style('fill', 'var(--ink-muted)')
      .text((d) => mode === 'pop' ? `~${Math.round(val(d) / 1000).toLocaleString()}k` : mode === 'raw' ? val(d).toLocaleString() : `${val(d).toFixed(2)}%`);
  }

  function renderBias() {
    if (!biasEl) return;
    biasEl.innerHTML = '';
    const rows = data.bias_comparison;
    const W = Math.max(260, biasEl.clientWidth || 440), H = 260, m = { top: 28, right: 20, bottom: 32, left: 42 };
    const x0 = d3.scaleBand().domain(rows.map((r) => r.clade)).range([m.left, W - m.right]).padding(0.25);
    const x1 = d3.scaleBand().domain(['kits', 'living']).range([0, x0.bandwidth()]).padding(0.1);
    const mx = d3.max(rows, (r) => Math.max(r.kits_share_pct, r.living_share_pct)) || 40;
    const y = d3.scaleLinear().domain([0, mx * 1.18]).range([H - m.bottom, m.top]);
    const svg = d3.select(biasEl).append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', 'auto');
    svg.append('g').attr('transform', `translate(0,${H - m.bottom})`).call(d3.axisBottom(x0)).selectAll('text').style('fill', 'var(--ink)').style('font-family', 'var(--font-mono)').style('font-weight', '700');
    svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((d) => `${d}%`)).selectAll('text').style('fill', 'var(--ink-muted)').style('font-size', '10px');
    svg.selectAll('g.grp').data(rows).join('g').attr('transform', (d) => `translate(${x0(d.clade)},0)`)
      .style('cursor', 'pointer')
      .on('click', (_ev, d) => selectClade(d.clade))
      .on('mousemove', (ev, d) => {
        const diff = d.living_share_pct - d.kits_share_pct;
        showTip(ev, `<strong>${escapeHtml(d.clade)}</strong><br/>FTDNA kits: <b>${d.kits_share_pct.toFixed(1)}%</b> (${d.kits.toLocaleString()})<br/>Est. living carriers (1.0&times;): <b>${d.living_share_pct.toFixed(1)}%</b> (~${Math.round(d.est_living / 1000).toLocaleString()}k)<br/>Shift: <b>${diff >= 0 ? '+' : ''}${diff.toFixed(1)} pts</b>`);
      })
      .on('mouseleave', hideTip)
      .selectAll('rect').data((d) => [{ k: 'kits', v: d.kits_share_pct, c: '#94a3b8' }, { k: 'living', v: d.living_share_pct, c: d.color }])
      .join('rect').attr('x', (d) => x1(d.k) ?? 0).attr('y', (d) => y(d.v)).attr('width', x1.bandwidth()).attr('height', (d) => Math.max(1, y(0) - y(d.v))).attr('rx', 2).attr('fill', (d) => d.c);
    svg.append('text').attr('x', m.left).attr('y', 14).style('font-size', '10.5px').style('fill', 'var(--ink-muted)').text('Gray = FTDNA kit share · Color = Est. living carriers (1.0×)');
  }

  function renderSpotlight() {
    if (!spotEl) return;
    const node = data.lookup.find((c) => c.clade === selClade) ?? data.lookup.find((c) => c.clade === 'U5');
    if (!node) return;
    const homelands = node.countries
      .filter((r) => !r.is_diaspora && r.count > 0 && r.prevalence_pct !== null)
      .sort((a, b) => (b.prevalence_pct ?? 0) - (a.prevalence_pct ?? 0));
    const u5Node = data.lookup.find((c) => c.clade === 'U5');
    const u5PrevByCountry = new Map((u5Node?.countries ?? []).map((r) => [r.country, r.prevalence_pct ?? 0]));
    const top4 = homelands.slice(0, 4);
    const top1 = top4[0] ?? null;
    const topLiving = [...homelands]
      .filter((r) => (r.est_living_carriers ?? 0) > 0)
      .sort((a, b) => (b.est_living_carriers ?? 0) - (a.est_living_carriers ?? 0))[0] ?? null;
    const clShareOfU5 = data.meta.u5_global_testers > 0 ? (node.global_testers / data.meta.u5_global_testers) * 100 : 0;

    const cardsHtml = top4.length
      ? top4.map((r, idx) => {
          const prev = r.prevalence_pct ?? 0;
          const u5Base = u5PrevByCountry.get(r.country) ?? 0;
          const mult = node.clade !== 'U5' && u5Base > 0 && clShareOfU5 > 0 ? ((prev / u5Base) / (clShareOfU5 / 100)).toFixed(1) : null;
          const denStr = r.denominator ? ` / ${r.denominator.toLocaleString()}` : '';
          const livStr = r.est_living_carriers ? `~${Math.round(r.est_living_carriers).toLocaleString()} est. living (1.0&times;)` : '';
          return `<div class="spotlight-step${idx === 0 ? ' is-peak' : ''}">
            <div class="spotlight-step-top">
              <strong>${escapeHtml(r.country)}</strong>
              <strong>${prev >= 1 ? prev.toFixed(2) : prev.toFixed(3)}%</strong>
            </div>
            <div class="spotlight-step-meta">${r.count.toLocaleString()}${denStr} kits${mult ? ` (${mult}&times; U5 base)` : ''}</div>
            <div class="spotlight-step-meta">${livStr || (r.ci95_low !== null && r.ci95_high !== null ? `95% CI: ${r.ci95_low.toFixed(2)}–${r.ci95_high.toFixed(2)}%` : '&nbsp;')}</div>
          </div>`;
        }).join('')
      : `<p class="small-note" style="margin:0;">No non-diaspora homeland counts above zero for <code>${escapeHtml(node.clade)}</code> in this snapshot.</p>`;

    const summary = top1
      ? `Top homeland: <strong>${escapeHtml(top1.country)}</strong> (${(top1.prevalence_pct ?? 0).toFixed(2)}% adjusted share${top1.ci95_low !== null && top1.ci95_high !== null ? `, 95% CI ${top1.ci95_low.toFixed(2)}–${top1.ci95_high.toFixed(2)}%` : ''}) · <strong>${node.global_testers.toLocaleString()}</strong> global testers${topLiving ? ` · Largest 1.0&times; pool: <strong>${escapeHtml(topLiving.country)}</strong> (~${Math.round(topLiving.est_living_carriers! / 1000).toLocaleString()}k)` : ''}.`
      : `${node.global_testers.toLocaleString()} global testers · TMRCA ${fmtYear(node.tmrca_mean)}.`;

    const u5IeBase = data.meta.u5_ie_testers / Math.max(1, data.meta.u5_global_testers);
    const ieEnrichment = u5IeBase > 0 ? (node.ie_count / Math.max(1, node.global_testers)) / u5IeBase : 0;
    const ieBadge = `<span class="${ieEnrichment >= 1.5 ? 'badge-accent' : 'badge-neutral'}" id="spot-ie-enrichment" title="Ireland-EKA rate vs. overall U5 Ireland baseline (${data.meta.u5_ie_testers.toLocaleString()} / ${data.meta.u5_global_testers.toLocaleString()})">IE Enrichment: ${ieEnrichment.toFixed(2)}&times; (${node.ie_count.toLocaleString()} / ${data.meta.u5_ie_testers.toLocaleString()} U5 IE)</span>`;

    spotEl.innerHTML = `
      <div class="card-head-row" style="gap:0.75rem;flex-wrap:wrap;">
        <div>
          <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
            <h3 style="margin:0;">Regional Homeland Spotlight: <code>${escapeHtml(node.clade)}</code></h3>
            ${ieBadge}
          </div>
          <p class="small-note" style="margin:0.2rem 0 0;">${summary}</p>
        </div>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
          <a class="btn-secondary" href="./clade/${encodeURIComponent(cladeSlug(node.clade))}/" style="padding:0.32rem 0.65rem;font-size:0.78rem;">${escapeHtml(node.clade)} Page</a>
          <button type="button" class="btn-primary" id="spot-zoom" style="padding:0.35rem 0.72rem;font-size:0.78rem;">Zoom in Tree</button>
          ${onOpenAncient ? `<button type="button" class="btn-secondary" id="spot-ancient" style="padding:0.32rem 0.65rem;font-size:0.78rem;">Ancient Burials</button>` : ''}
          ${onCompare ? `<button type="button" class="btn-secondary" id="spot-compare" style="padding:0.32rem 0.65rem;font-size:0.78rem;">Compare MRCA</button>` : ''}
        </div>
      </div>
      <div class="spotlight-ladder">${cardsHtml}</div>`;
    spotEl.querySelector('#spot-zoom')?.addEventListener('click', () => onZoom(node.clade));
    spotEl.querySelector('#spot-ancient')?.addEventListener('click', () => onOpenAncient?.(node.clade));
    spotEl.querySelector('#spot-compare')?.addEventListener('click', () => onCompare?.(node.clade));
  }

  document.querySelectorAll<HTMLButtonElement>('#geo-mode-toggle .seg-btn').forEach((b) => {
    b.onclick = () => { mode = (b.dataset.mode as 'prev' | 'pop' | 'raw') || 'prev'; document.querySelectorAll('#geo-mode-toggle .seg-btn').forEach((x) => x.classList.toggle('active', x === b)); renderBars(); };
  });
  diaChk?.addEventListener('change', renderBars);
  document.getElementById('export-geo-csv')?.addEventListener('click', () => {
    downloadCsv('u5-24nation-heatmap.csv', ['Clade', 'Country', 'Count', 'Denominator', 'Prevalence_Pct', 'CI95_Low', 'CI95_High', 'Est_Living_1x'], data.heatmap.cells.map((c) => [c.clade, c.country, c.count, c.denominator ?? '', c.prevalence_pct, c.ci95_low ?? '', c.ci95_high ?? '', c.est_living_carriers ?? '']));
  });
  document.getElementById('export-geo-svg')?.addEventListener('click', () => { void exportSvgWithCitation(barSvg, 'u5-country-share', 'svg', `U5 Global Homelands · ${data.meta.tree_name}`); });
  document.getElementById('export-geo-png')?.addEventListener('click', () => { void exportSvgWithCitation(barSvg, 'u5-country-share', 'png', `U5 Global Homelands · ${data.meta.tree_name}`); });
  document.getElementById('export-geo-json')?.addEventListener('click', () => { downloadJson('u5-heatmap.json', { atlas: 'u5-mtdna-atlas', source: data.meta.tree_name }, data.heatmap); });

  function renderMatrix() {
    if (!matrixEl) return;
    matrixEl.innerHTML = `<thead><tr><th>Branch</th><th>TMRCA</th><th>Global Kits</th><th>% of U5</th><th>Ireland-EKA</th><th>Top Homeland</th><th>Links</th></tr></thead><tbody>${data.branches.map((b) => {
      const top = [...b.countries].filter((r) => !r.is_diaspora && r.count > 0 && r.prevalence_pct !== null).sort((a, c) => (c.prevalence_pct ?? 0) - (a.prevalence_pct ?? 0))[0];
      const topStr = top ? `${escapeHtml(top.country)} (${top.prevalence_pct!.toFixed(2)}%)` : '—';
      const hasPg = lookupSet.has(b.clade);
      return `<tr class="clickable" data-bcl="${escapeHtml(b.clade)}">
        <td><span class="clade-tag"><span class="legend-dot" style="background:${escapeHtml(b.color)}"></span><strong>${escapeHtml(b.clade)}</strong></span><div class="muted" style="font-size:0.74rem;">${escapeHtml(b.label.replace(/^[^—]+—\s*/, ''))}</div></td>
        <td>${fmtYear(b.tmrca_mean)}</td>
        <td><strong>${b.global_testers.toLocaleString()}</strong></td>
        <td>${b.share_of_u5_pct.toFixed(1)}%</td>
        <td>${b.ie_count.toLocaleString()}</td>
        <td>${topStr}</td>
        <td style="white-space:nowrap;">${hasPg ? `<a href="./clade/${encodeURIComponent(cladeSlug(b.clade))}/">Clade page</a> &middot; ` : ''}${onCompare ? `<button type="button" class="clade-link-btn" data-compare="${escapeHtml(b.clade)}">Compare</button> &middot; ` : ''}<a href="${escapeHtml(b.discover_url)}" target="_blank" rel="noopener">Discover &nearr;</a></td>
      </tr>`;
    }).join('')}</tbody>`;
    matrixEl.querySelectorAll<HTMLTableRowElement>('tr[data-bcl]').forEach((tr) => {
      tr.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).closest('a, button')) return;
        selectClade(tr.dataset.bcl!);
        barEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    matrixEl.querySelectorAll<HTMLButtonElement>('button[data-compare]').forEach((btn) => {
      btn.addEventListener('click', () => onCompare?.(btn.dataset.compare!));
    });
  }

  renderHeatmap(); renderBars(); renderBias(); renderSpotlight(); renderMatrix();
  return { redraw: () => { renderHeatmap(); renderBars(); renderBias(); renderSpotlight(); renderMatrix(); } };
}
