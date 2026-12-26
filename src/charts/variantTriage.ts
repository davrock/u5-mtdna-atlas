import type { LookupClade, U5AtlasData } from '../types';
import { cladeSlug, orientRootFirst } from '../utils/lineage';
import { downloadCsv } from '../utils/researchExport';
import { escapeHtml, fmtYear } from './ltt';

type TrapFilter = 'all' | 'coding' | 'hvr';

export function initVariantTriage(
  data: U5AtlasData,
  onZoom: (c: string) => void,
  onCompare?: (c: string) => void,
) {
  const ladderEl = document.getElementById('backbone-ladder');
  const ladderSel = document.getElementById('ladder-clade-select') as HTMLSelectElement | null;
  const ladderSummary = document.getElementById('ladder-summary');
  const barsEl = document.getElementById('var-stats-bars');
  const trapsEl = document.getElementById('var-traps-table');
  const input = document.getElementById('variant-search-input') as HTMLInputElement | null;
  const out = document.getElementById('variant-search-results');

  const byClade = new Map(data.lookup.map((c) => [c.clade, c]));
  const sortedClades = [...data.lookup].sort((a, b) => b.global_testers - a.global_testers || a.clade.localeCompare(b.clade));
  const defaultLadder = byClade.has('U5b1b') ? 'U5b1b' : (sortedClades[0]?.clade ?? 'U5');

  if (ladderSel) {
    ladderSel.innerHTML = sortedClades
      .map((c) => `<option value="${escapeHtml(c.clade)}">${escapeHtml(c.clade)} (${c.global_testers.toLocaleString()})</option>`)
      .join('');
    ladderSel.value = defaultLadder;
  }

  let currentLadderClade = defaultLadder;
  let currentChain: LookupClade[] = [];

  function renderLadder(cladeName: string) {
    if (!ladderEl) return;
    const target = byClade.get(cladeName) ?? byClade.get(defaultLadder);
    if (!target) return;
    currentLadderClade = target.clade;
    if (ladderSel && ladderSel.value !== target.clade) ladderSel.value = target.clade;
    document.querySelectorAll<HTMLButtonElement>('.ladder-chip[data-lclade]').forEach((b) => {
      b.classList.toggle('active', b.dataset.lclade === target.clade);
    });
    const chain = orientRootFirst(target.ancestors, target.clade)
      .map((name) => byClade.get(name))
      .filter((c): c is LookupClade => Boolean(c));
    currentChain = chain;

    let codingOwn = 0;
    let warnOwn = 0;
    for (const st of chain) {
      for (const v of st.own_variants) {
        const isBack = Boolean(v.is_back_mutation || v.name.includes('!'));
        const isFast = v.rate_class.toLowerCase() === 'fast' || v.region.toLowerCase().startsWith('hvr');
        if (isBack || isFast) warnOwn += 1;
        else if (v.region.toLowerCase() === 'coding') codingOwn += 1;
      }
    }
    if (ladderSummary) {
      ladderSummary.innerHTML = `${chain.length} ${chain.length === 1 ? 'step' : 'steps'} from <code>U5</code> &rarr; <code>${escapeHtml(target.clade)}</code> &middot; <strong>${codingOwn}</strong> slow Coding SNPs &middot; <strong>${warnOwn}</strong> fast HVR / back-mutations (&lsquo;!&rsquo;)`;
    }
    ladderEl.innerHTML = `<div class="table-scroll"><table class="data-table"><thead><tr><th>Clade</th><th>Global / IE</th><th>Formed &rarr; TMRCA</th><th>Defining Mutations</th></tr></thead><tbody>${chain.map((st) => `<tr>
      <td style="white-space:nowrap;"><button type="button" class="clade-link-btn" data-lz="${escapeHtml(st.clade)}">${escapeHtml(st.clade)}</button> <a href="./clade/${encodeURIComponent(cladeSlug(st.clade))}/" class="muted" style="font-size:0.72rem;" title="Open ${escapeHtml(st.clade)} clade page">&rarr;</a></td>
      <td>${st.global_testers.toLocaleString()} / <strong>${st.ie_count}</strong></td>
      <td>${fmtYear(st.formed_mean)} &rarr; ${fmtYear(st.tmrca_mean)}</td>
      <td><div style="display:flex;flex-wrap:wrap;gap:0.3rem;">${st.own_variants.length ? st.own_variants.map((v) => {
        const isBack = Boolean(v.is_back_mutation || v.name.includes('!'));
        const isFast = v.rate_class.toLowerCase() === 'fast' || v.region.toLowerCase().startsWith('hvr');
        return `<span class="${isBack || isFast ? 'badge-warn' : 'badge-neutral'}" style="font-family:var(--font-mono);font-size:0.72rem;">${escapeHtml(v.name)} · ${escapeHtml(v.region)}${isBack ? ' (Back-mut!)' : ''}</span>`;
      }).join('') : '<span class="muted">—</span>'}</div></td>
    </tr>`).join('')}</tbody></table></div>`;
    ladderEl.querySelectorAll<HTMLButtonElement>('[data-lz]').forEach((b) => { b.onclick = () => onZoom(b.dataset.lz!); });
  }

  ladderSel?.addEventListener('change', () => renderLadder(ladderSel.value));
  document.querySelectorAll<HTMLButtonElement>('.ladder-chip[data-lclade]').forEach((b) => {
    b.onclick = () => { if (b.dataset.lclade) renderLadder(b.dataset.lclade); };
  });
  document.getElementById('export-ladder-csv')?.addEventListener('click', () => {
    const rows = currentChain.map((st, idx) => [
      idx + 1,
      st.clade,
      st.global_testers,
      st.ie_count,
      st.formed_mean ?? '',
      st.tmrca_mean ?? '',
      st.own_variants.map((v) => `${v.name} (${v.region}/${v.rate_class}${v.is_back_mutation || v.name.includes('!') ? '!' : ''})`).join('; '),
    ]);
    downloadCsv(
      `u5-ladder-${cladeSlug(currentLadderClade)}.csv`,
      ['Step', 'Clade', 'Global_Testers', 'Ireland_EKA', 'Formed_Mean', 'TMRCA_Mean', 'Defining_Mutations'],
      rows,
    );
  });
  renderLadder(defaultLadder);

  if (barsEl) {
    const vs = data.variant_stats;
    const tot = Math.max(1, vs.total_own_variants);
    const cols: Record<string, string> = { Coding: '#0f766e', HVR1: '#dc2626', HVR2: '#d97706', HVR3: '#7c3aed', Slow: '#166534', Medium: '#b45309', Fast: '#b91c1c' };
    const section = (title: string, rows: [string, number][]) => `<div class="mini-kicker" style="margin:0.65rem 0 0.35rem;">${title}</div>` + rows.map(([k, v]) => `<div style="display:grid;grid-template-columns:72px 1fr 56px;gap:8px;align-items:center;font-size:0.82rem;margin:4px 0;"><strong>${escapeHtml(k)}</strong><span style="background:var(--surface-alt);height:12px;border-radius:4px;overflow:hidden;"><i style="display:block;height:100%;width:${Math.max(2, (v / tot) * 100)}%;background:${cols[k] || '#64748b'};"></i></span><span style="text-align:right;">${((v / tot) * 100).toFixed(1)}%</span></div>`).join('');
    barsEl.innerHTML = section(`By Region (${tot} defining variants, ${vs.back_mutation_count} back-mutations '!')`, Object.entries(vs.by_region)) + section('By Rate Class', Object.entries(vs.by_rate));
  }

  let trapFilter: TrapFilter = 'all';
  if (trapsEl && trapsEl.parentElement) {
    const tableScroll = trapsEl.closest('.table-scroll') ?? trapsEl;
    let bar = trapsEl.closest('.card')?.querySelector('.var-filter-bar') as HTMLElement | null;
    if (!bar && tableScroll.parentElement) {
      bar = document.createElement('div');
      bar.className = 'var-filter-bar';
      bar.innerHTML = `<span class="small-note">Click any clade chip to zoom in the tree</span>
        <div class="seg-control" role="group" aria-label="Filter recurrent traps" id="var-traps-filter">
          <button type="button" class="seg-btn active" data-tf="all" aria-pressed="true">All</button>
          <button type="button" class="seg-btn" data-tf="coding" aria-pressed="false">Coding Slow</button>
          <button type="button" class="seg-btn" data-tf="hvr" aria-pressed="false">HVR Fast &amp; Back-Mutations !</button>
        </div>`;
      tableScroll.parentElement.insertBefore(bar, tableScroll);
      bar.querySelectorAll<HTMLButtonElement>('[data-tf]').forEach((b) => {
        b.onclick = () => {
          trapFilter = (b.dataset.tf as TrapFilter) || 'all';
          bar!.querySelectorAll<HTMLButtonElement>('[data-tf]').forEach((x) => {
            const on = x === b;
            x.classList.toggle('active', on);
            x.setAttribute('aria-pressed', String(on));
          });
          renderTraps();
        };
      });
    }
  }

  function getFilteredTraps() {
    const allTraps = data.variant_stats.top_recurrent_traps;
    return allTraps.filter((t) => {
      if (trapFilter === 'coding') return t.region.toLowerCase() === 'coding' && !t.has_back_mutation;
      if (trapFilter === 'hvr') return t.has_back_mutation || t.rate_class.toLowerCase() === 'fast' || t.region.toLowerCase().startsWith('hvr');
      return true;
    });
  }

  function renderTraps() {
    if (!trapsEl) return;
    const filtered = getFilteredTraps().slice(0, 14);
    trapsEl.innerHTML = `<thead><tr><th>Mutation</th><th>Region / Rate</th><th>Clades (${filtered.length} shown)</th></tr></thead><tbody>${
      filtered.length
        ? filtered.map((t) => `<tr>
            <td><code><strong>${escapeHtml(t.variant)}</strong></code> ${t.has_back_mutation ? '<span class="badge-warn">!</span>' : ''}</td>
            <td>${escapeHtml(t.region)} / ${escapeHtml(t.rate_class)}</td>
            <td style="font-size:0.78rem;"><div style="display:flex;flex-wrap:wrap;gap:0.25rem 0.45rem;">${t.clades.map((c) => `<button type="button" class="clade-link-btn" data-tz="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('')}</div></td>
          </tr>`).join('')
        : '<tr><td colspan="3" class="small-note">No recurrent traps match this filter.</td></tr>'
    }</tbody>`;
    trapsEl.querySelectorAll<HTMLButtonElement>('[data-tz]').forEach((b) => {
      b.onclick = () => onZoom(b.dataset.tz!);
    });
  }
  document.getElementById('export-traps-csv')?.addEventListener('click', () => {
    const rows = getFilteredTraps().map((t) => [
      t.variant,
      t.region,
      t.rate_class,
      t.has_back_mutation ? 'yes' : 'no',
      t.clade_count,
      t.clades.join('; '),
    ]);
    downloadCsv(
      `u5-recurrent-traps-${trapFilter}.csv`,
      ['Variant', 'Region', 'Rate_Class', 'Back_Mutation', 'Clade_Count', 'Clades'],
      rows,
    );
  });
  renderTraps();

  function runLookup(raw: string) {
    if (!out) return;
    const q = raw.trim().toUpperCase().replace(/!+$/, '');
    if (!q) { out.innerHTML = '<p class="small-note" style="margin:0;">Enter a mutation or click a chip above to check back-mutation and HVR1 recurrence risk across all loaded U5 clades.</p>'; return; }
    const hits: { clade: string; gt: number; v: LookupClade['own_variants'][number] }[] = [];
    for (const c of data.lookup) for (const v of c.own_variants) if (v.name.toUpperCase().includes(q)) hits.push({ clade: c.clade, gt: c.global_testers, v });
    hits.sort((a, b) => b.gt - a.gt);
    if (!hits.length) { out.innerHTML = `<p class="small-note" style="margin:0;">No U5 mutation matching <code>${escapeHtml(q)}</code> found. Try <code>C16189T</code>, <code>T16192C</code>, <code>C150T</code>, or <code>T3197C</code>.</p>`; return; }
    out.innerHTML = hits.slice(0, 14).map((h) => {
      const isBack = Boolean(h.v.is_back_mutation || h.v.name.includes('!'));
      const isFast = h.v.rate_class.toLowerCase() === 'fast' || h.v.region.toLowerCase().startsWith('hvr');
      return `<div class="var-hit-row"><div><code style="font-weight:700;">${escapeHtml(h.v.name)}</code> &rarr; <button type="button" class="clade-link-btn" data-vz="${escapeHtml(h.clade)}">${escapeHtml(h.clade)}</button> <span class="muted" style="font-size:0.76rem;">(${h.gt.toLocaleString()} global)</span></div><div class="var-hit-actions"><span class="badge-neutral">${escapeHtml(h.v.region)}</span><span class="${isBack || isFast ? 'badge-warn' : 'badge-neutral'}">${isBack ? '⚠ Back-mutation trap!' : isFast ? '⚠ Fast / recurrent!' : `✓ ${escapeHtml(h.v.rate_class)}`}</span><a class="btn-secondary" href="./clade/${encodeURIComponent(cladeSlug(h.clade))}/" style="padding:0.18rem 0.5rem;font-size:0.74rem;text-decoration:none;">Clade page</a>${onCompare ? `<button type="button" class="btn-secondary" data-vcmp="${escapeHtml(h.clade)}" style="padding:0.18rem 0.5rem;font-size:0.74rem;">Compare MRCA</button>` : ''}</div></div>`;
    }).join('');
    out.querySelectorAll<HTMLButtonElement>('[data-vz]').forEach((b) => { b.onclick = () => onZoom(b.dataset.vz!); });
    out.querySelectorAll<HTMLButtonElement>('[data-vcmp]').forEach((b) => { b.onclick = () => onCompare?.(b.dataset.vcmp!); });
  }

  input?.addEventListener('input', () => runLookup(input.value));
  document.querySelectorAll<HTMLButtonElement>('.var-chip').forEach((c) => {
    c.onclick = () => { if (input) input.value = c.dataset.var || ''; runLookup(c.dataset.var || ''); };
  });
  runLookup('C16189T');
}
