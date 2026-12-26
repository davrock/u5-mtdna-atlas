import * as d3 from 'd3';
import { feature } from 'topojson-client';
import countriesAtlas from 'world-atlas/countries-110m.json';
import type { U5AtlasData } from './types';

const fmtYr = (y: number | null) => y === null ? 'n.d.' : y < 0 ? `${Math.abs(Math.round(y)).toLocaleString()} BCE` : `${Math.round(y).toLocaleString()} CE`;

async function renderPoster() {
  const core = (await fetch('./data/u5-mtdna-atlas.core.json').then((r) => r.json())) as Omit<U5AtlasData, 'ancient'>;
  const rest = (await fetch('./data/u5-mtdna-atlas.rest.json').then((r) => r.json())) as Pick<U5AtlasData, 'ancient'>;
  const data: U5AtlasData = { ...core, ...rest };
  const m = data.meta;

  document.getElementById('p-sub')!.textContent = `Aggregate synthesis of ${m.u5_global_testers.toLocaleString()} U5 testers across ${m.clades_mapped} subclades (${m.tree_name}).`;
  document.getElementById('pk-u5')!.textContent = m.u5_global_testers.toLocaleString();
  document.getElementById('pk-split')!.textContent = `${m.u5a_pct}% / ${m.u5b_pct}%`;
  document.getElementById('pk-anc')!.textContent = `${m.ancient_geocoded} sites`;
  document.getElementById('pk-clades')!.textContent = `${m.clades_mapped} clades`;
  document.getElementById('p-anc-badge')!.textContent = `♀ ${m.ancient_female_count} · ♂ ${m.ancient_male_count}`;
  document.getElementById('p-foot-l')!.textContent = `U5 mtDNA Atlas · ${m.tree_name} (${m.generated_at_utc.slice(0, 10)}) · Zero PII (EU GDPR-clean).`;

  const bins = data.ltt.centuries, keys = ['U5a1', 'U5a2', 'U5b1', 'U5b2', 'U5b3'].filter((k) => data.ltt.series[k]);
  document.getElementById('p-ltt-lg')!.innerHTML = keys.map((k) => `<span><i class="lg-dot" style="background:${data.ltt.series[k].color}"></i>${k}</span>`).join('');
  const W = 720, H = 305, mg = { top: 18, right: 16, bottom: 32, left: 42 };
  const x = d3.scaleLinear().domain([bins[0], bins[bins.length - 1]]).range([mg.left, W - mg.right]);
  const y = d3.scaleLinear().domain([0, (d3.max(keys, (k) => d3.max(data.ltt.series[k].ci) ?? 0) ?? 1) * 1.12]).nice().range([H - mg.bottom, mg.top]);
  const svgA = d3.select('#p-ltt').append('svg').attr('viewBox', `0 0 ${W} ${H}`).style('width', '100%').style('height', '100%');
  for (const k of keys) svgA.append('path').datum(data.ltt.series[k].ci).attr('d', d3.line<number>().x((_, i) => x(bins[i])).y((d) => y(d)).curve(d3.curveMonotoneX)).attr('fill', 'none').attr('stroke', data.ltt.series[k].color).attr('stroke-width', 2.2);
  svgA.append('g').attr('transform', `translate(0,${H - mg.bottom})`).call(d3.axisBottom(x).ticks(7).tickFormat((d) => fmtYr(Number(d))));
  svgA.append('g').attr('transform', `translate(${mg.left},0)`).call(d3.axisLeft(y).ticks(5));

  const mW = 720, mH = 305, proj = d3.geoMercator().center([14, 53]).scale(500).translate([mW / 2, mH / 2]), pg = d3.geoPath(proj);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const world = feature(countriesAtlas as any, (countriesAtlas as any).objects.countries) as any;
  const svgB = d3.select('#p-map').append('svg').attr('viewBox', `0 0 ${mW} ${mH}`).style('width', '100%').style('height', '100%');
  svgB.append('rect').attr('width', mW).attr('height', mH).attr('fill', '#e0f2fe');
  svgB.selectAll('path').data(world.features).join('path').attr('d', pg as never).attr('fill', '#f1f5f9').attr('stroke', '#cbd5e1').attr('stroke-width', 0.55);
  document.getElementById('p-map-lg')!.innerHTML = keys.map((k) => `<span><i class="lg-dot" style="background:${data.ltt.series[k].color}"></i>${k}</span>`).join('');
  svgB.selectAll('circle').data(data.ancient.geocoded).join('circle').attr('cx', (d) => (proj([d.lon!, d.lat!]) || [0, 0])[0]).attr('cy', (d) => (proj([d.lon!, d.lat!]) || [0, 0])[1]).attr('r', (d) => d.country === 'Ireland' ? 4.8 : 3.2).attr('fill', (d) => d.color).attr('fill-opacity', 0.8).attr('stroke', '#fff').attr('stroke-width', 0.45);

  const br = data.branches.slice(0, 8), maxSh = d3.max(br, (b) => b.share_of_u5_pct) || 1;
  const biasByClade = new Map(data.bias_comparison.map((x) => [x.clade, x]));
  document.getElementById('p-branches')!.innerHTML = br.map((b) => {
    const liv = biasByClade.get(b.clade)?.est_living;
    const livTxt = liv ? ` (~${Math.round(liv / 1000).toLocaleString()}k 1.0×)` : '';
    return `<div class="bar-row"><strong>${b.clade}</strong><span class="bar-track"><div class="bar-fill" style="width:${Math.max(2, (b.share_of_u5_pct / maxSh) * 100)}%;background:${b.color};"></div></span><span class="bar-val">${b.global_testers.toLocaleString()}${livTxt}</span></div>`;
  }).join('');

  const byClade = new Map(data.lookup.map((c) => [c.clade, c]));
  const backboneKeys = ['U5', 'U5a', 'U5a1', 'U5a2', 'U5b', 'U5b1', 'U5b2', 'U5b3'];
  const backboneHtml = backboneKeys.map((name) => {
    const st = byClade.get(name);
    if (!st) return '';
    const vars = st.own_variants.slice(0, 6).map((v) => `<span class="${v.is_back_mutation || v.region.startsWith('HVR') ? 'warn' : 'ok'}">${v.name}</span>`).join(' ');
    return `<div class="ladder-row"><strong>${st.clade}</strong> <span style="color:#64748b;">${fmtYr(st.tmrca_mean)}</span> <span>${vars || '—'}</span></div>`;
  }).join('');
  const trapsHtml = data.variant_stats.top_recurrent_traps.slice(0, 4).map((t) =>
    `<div class="ladder-row"><span class="warn">${t.variant}${t.has_back_mutation ? '!' : ''}</span> <span style="color:#64748b;">${t.region} · ${t.rate_class}</span> <span style="color:#475569;">${t.clades.slice(0, 3).join(', ')}</span></div>`
  ).join('');
  document.getElementById('p-ladder')!.innerHTML = backboneHtml +
    `<div style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:#6d28d9;margin:8px 0 3px;">Top Recurrent &amp; Back-Mutation Traps</div>` +
    trapsHtml;

  document.body.dataset.posterReady = 'true';
}
void renderPoster();
