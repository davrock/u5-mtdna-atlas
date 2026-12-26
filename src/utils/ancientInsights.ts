/**
 * Lazy-loaded Ancient Co-Burial Site Explorer & Dual-Lineage (mtDNA x Y-DNA) Strip.
 * Imported SOLELY from src/charts/ancientMap.ts so it stays in the lazy-loaded map chunk.
 */
import {
  summarizeAncientSites,
  summarizeDualLineagePairs,
  type AncientSiteRecord,
  type AncientSiteSummary,
} from './lineage';
import { downloadCsv } from './researchExport';
import { esc, year } from './suite';

export interface AncientInsightsOptions {
  containerId?: string;
  atlasSlug: string;
  samples: AncientSiteRecord[];
  mappedClades?: Set<string>;
  defaultMultiClade?: boolean;
  onFilterSite: (site: AncientSiteSummary) => void;
  onComparePair: (cladeA: string, cladeB: string) => void;
  onFilterDual: (mtGroup: string, yPrefix: string) => void;
}

export interface AncientInsightsController {
  setActiveDual: (pair: { mt: string; y: string } | null) => void;
  refresh: () => void;
}

const PAGE_STEP = 10;

export function mountAncientInsights(opts: AncientInsightsOptions): AncientInsightsController {
  const root = document.getElementById(opts.containerId ?? 'anc-sites-explorer');
  if (!root) return { setActiveDual: () => {}, refresh: () => {} };

  const allSites = summarizeAncientSites(opts.samples, { minSamples: 2, multiCladeOnly: false, limit: 250 });
  const dualPairs = summarizeDualLineagePairs(opts.samples, 12);

  let query = '';
  let multiOnly = Boolean(opts.defaultMultiClade);
  let shownLimit = PAGE_STEP;
  let activeDual: { mt: string; y: string } | null = null;

  const resolveMappedClade = (raw: string): string | null => {
    if (!opts.mappedClades) return raw;
    if (opts.mappedClades.has(raw)) return raw;
    const base = raw.replace(/\*+$/, '');
    if (opts.mappedClades.has(base)) return base;
    return null;
  };

  const dualAnnotation = (mtdna: string, ydna: string): string => {
    if (ydna === 'I' || ydna === 'I2' || ydna === 'I1') return 'WHG / Meso-Neo';
    if (ydna === 'R1b' || ydna === 'R1a' || ydna === 'R') return 'Steppe / BA+';
    return `${mtdna} × ${ydna}`;
  };

  const filteredSites = () => {
    const q = query.trim().toLowerCase();
    return allSites.filter((st) => {
      if (multiOnly && st.clades.length < 2) return false;
      if (!q) return true;
      return (
        st.site.toLowerCase().includes(q) ||
        st.country.toLowerCase().includes(q) ||
        st.clades.some((c) => c.clade.toLowerCase().includes(q)) ||
        st.ydnaTop.some((y) => y.clade.toLowerCase().includes(q))
      );
    });
  };

  const renderDualStrip = () => {
    if (!dualPairs.length) return '';
    return `
      <div class="anc-dual-strip">
        <div class="anc-dual-head">
          <div>
            <span class="mini-kicker">Dual-Lineage Co-Occurrence (mtDNA &times; Paired Y-DNA)</span>
            <p class="small-note" style="margin:0.12rem 0 0;">Click any pairing to filter ancient burials (e.g. WHG <code>U5 &times; I/I2</code> vs. Steppe/BA <code>U5 &times; R/R1a/R1b</code>).</p>
          </div>
          <span class="cc-muted">${dualPairs.length} top maternal&ndash;paternal pairings</span>
        </div>
        <div class="anc-dual-chips">
          ${dualPairs
            .map((p) => {
              const isAct = activeDual?.mt === p.mtdna && activeDual?.y === p.ydna;
              const eraStr = p.eras.length ? p.eras.join(' · ') : dualAnnotation(p.mtdna, p.ydna);
              return `<button type="button" class="anc-dual-chip${isAct ? ' active' : ''}" aria-pressed="${isAct}" data-dual-mt="${esc(p.mtdna)}" data-dual-y="${esc(p.ydna)}" title="${esc(dualAnnotation(p.mtdna, p.ydna))}: ${p.count} burials (${esc(eraStr)})">
                <span class="dual-pair">${esc(p.mtdna)} &times; ${esc(p.ydna)}</span>
                <span class="badge-neutral">${p.count}</span>
                <span class="dual-meta">${esc(eraStr)}</span>
              </button>`;
            })
            .join('')}
        </div>
      </div>
    `;
  };

  const renderCards = () => {
    const gridEl = root.querySelector('#anc-sites-grid');
    const moreWrap = root.querySelector('#anc-sites-more-wrap');
    const countEl = root.querySelector('#anc-sites-count');
    if (!gridEl || !moreWrap) return;

    const list = filteredSites();
    const visible = list.slice(0, shownLimit);
    if (countEl) {
      countEl.textContent = `${list.length} multi-burial ${list.length === 1 ? 'site' : 'sites'}${multiOnly ? ' (multi-clade)' : ''}`;
    }

    if (!visible.length) {
      gridEl.innerHTML = '<p class="small-note">No ancient cemetery sites match the current site filter.</p>';
      moreWrap.innerHTML = '';
      return;
    }

    gridEl.innerHTML = visible
      .map((st) => {
        const span =
          st.minYear !== null && st.maxYear !== null
            ? st.minYear === st.maxYear
              ? year(st.minYear)
              : `${year(st.minYear)} &ndash; ${year(st.maxYear)}`
            : 'undated';
        const yPill = st.ydnaTop.length
          ? `<span class="anc-site-pill is-ydna" title="${st.pairedYCount} burials with paired Y-DNA">Y: ${st.ydnaTop
              .slice(0, 3)
              .map((y) => `${esc(y.clade)} (${y.count})`)
              .join(', ')}</span>`
          : '';
        const barHtml = st.clades
          .map((c) => {
            const pct = Math.max(4, (c.count / Math.max(1, st.count)) * 100);
            return `<span style="width:${pct.toFixed(1)}%;background:${esc(c.color)};" title="${esc(c.clade)}: ${c.count}"></span>`;
          })
          .join('');
        const legHtml = st.clades
          .slice(0, 5)
          .map(
            (c) => `<span class="site-clade-chip"><i style="background:${esc(c.color)}"></i><code>${esc(c.clade)}</code> (${c.count})</span>`,
          )
          .join('');

        const mappedPair: string[] = [];
        for (const c of st.clades) {
          const resolved = resolveMappedClade(c.clade);
          if (resolved && !mappedPair.includes(resolved)) mappedPair.push(resolved);
          if (mappedPair.length >= 2) break;
        }
        const canCompare = mappedPair.length >= 2;

        return `<article class="anc-site-card" data-site-key="${esc(st.key)}">
          <div class="anc-site-top">
            <div>
              <strong>${esc(st.site)}</strong>${st.country ? `<span class="cc-muted"> &middot; ${esc(st.country)}</span>` : ''}
            </div>
            <div class="anc-site-badges">
              <span class="anc-site-pill">${st.count} burials</span>
              <span class="anc-site-pill">&#9792; ${st.femaleCount} / &#9794; ${st.maleCount}</span>
              ${yPill}
            </div>
          </div>
          <div class="anc-site-meta">${span} &middot; ${st.clades.length} ${st.clades.length === 1 ? 'branch' : 'branches'}</div>
          <div class="site-clade-bar">${barHtml}</div>
          <div class="site-clade-legend">${legHtml}</div>
          <div class="anc-site-actions">
            <button type="button" class="btn-secondary" data-site-filter="${esc(st.key)}">Filter on Map</button>
            ${
              canCompare
                ? `<button type="button" class="btn-secondary" data-cmp-a="${esc(mappedPair[0])}" data-cmp-b="${esc(mappedPair[1])}">Compare ${esc(mappedPair[0])} vs ${esc(mappedPair[1])}</button>`
                : ''
            }
          </div>
        </article>`;
      })
      .join('');

    moreWrap.innerHTML =
      list.length > shownLimit
        ? `<button type="button" id="anc-sites-more-btn" class="btn-secondary">Show More (${list.length - shownLimit} remaining)</button>`
        : '';

    const byKey = new Map(list.map((s) => [s.key, s]));
    gridEl.querySelectorAll<HTMLButtonElement>('[data-site-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hit = byKey.get(btn.dataset.siteFilter!);
        if (hit) opts.onFilterSite(hit);
      });
    });
    gridEl.querySelectorAll<HTMLButtonElement>('[data-cmp-a][data-cmp-b]').forEach((btn) => {
      btn.addEventListener('click', () => {
        opts.onComparePair(btn.dataset.cmpA!, btn.dataset.cmpB!);
      });
    });
    moreWrap.querySelector('#anc-sites-more-btn')?.addEventListener('click', () => {
      shownLimit += PAGE_STEP;
      renderCards();
    });
  };

  const renderShell = () => {
    root.innerHTML = `
      ${renderDualStrip()}
      <div class="anc-sites-head">
        <div>
          <h3 style="margin:0;">Co-Burial Cemeteries &amp; Multi-Clade U5 Sites</h3>
          <p class="small-note" id="anc-sites-count" style="margin:0.15rem 0 0;"></p>
        </div>
        <div class="anc-sites-toolbar">
          <input type="search" id="anc-site-filter" class="text-input" placeholder="Search site, country, Y-DNA..." value="${esc(query)}" aria-label="Filter ancient burial sites" />
          <button type="button" id="anc-site-multi-toggle" class="btn-secondary anc-multi-toggle" aria-pressed="${multiOnly}">Multi-Clade Only</button>
          <button type="button" id="anc-site-export-csv" class="export-btn">Export Sites CSV</button>
        </div>
      </div>
      <div id="anc-sites-grid" class="anc-sites-grid"></div>
      <div id="anc-sites-more-wrap" class="anc-sites-more-wrap"></div>
    `;

    root.querySelectorAll<HTMLButtonElement>('.anc-dual-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mt = btn.dataset.dualMt!;
        const y = btn.dataset.dualY!;
        if (activeDual?.mt === mt && activeDual?.y === y) {
          activeDual = null;
        } else {
          activeDual = { mt, y };
        }
        syncDualButtons();
        if (activeDual) opts.onFilterDual(activeDual.mt, activeDual.y);
        else opts.onFilterDual('', '');
      });
    });

    const filterInput = root.querySelector('#anc-site-filter') as HTMLInputElement | null;
    filterInput?.addEventListener('input', () => {
      query = filterInput.value;
      shownLimit = PAGE_STEP;
      renderCards();
    });

    const multiBtn = root.querySelector('#anc-site-multi-toggle') as HTMLButtonElement | null;
    multiBtn?.addEventListener('click', () => {
      multiOnly = !multiOnly;
      multiBtn.setAttribute('aria-pressed', String(multiOnly));
      shownLimit = PAGE_STEP;
      renderCards();
    });

    root.querySelector('#anc-site-export-csv')?.addEventListener('click', () => {
      const rows = filteredSites().map((st) => [
        st.site,
        st.country,
        st.count,
        st.femaleCount,
        st.maleCount,
        st.pairedYCount,
        st.minYear ?? '',
        st.maxYear ?? '',
        st.clades.map((c) => `${c.clade}:${c.count}`).join('; '),
        st.ydnaTop.map((y) => `${y.clade}:${y.count}`).join('; '),
      ]);
      downloadCsv(
        `${opts.atlasSlug}-ancient-sites.csv`,
        ['Site', 'Country', 'Burials', 'Female', 'Male', 'Paired_Y_Count', 'Min_Year', 'Max_Year', 'mtDNA_Branches', 'Paired_Y_Branches'],
        rows,
      );
    });

    renderCards();
  };

  const syncDualButtons = () => {
    root.querySelectorAll<HTMLButtonElement>('.anc-dual-chip').forEach((btn) => {
      const on = activeDual?.mt === btn.dataset.dualMt && activeDual?.y === btn.dataset.dualY;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  };

  renderShell();

  return {
    setActiveDual(pair) {
      activeDual = pair;
      syncDualButtons();
    },
    refresh: renderShell,
  };
}
