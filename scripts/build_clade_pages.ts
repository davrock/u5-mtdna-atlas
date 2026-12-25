/**
 * Generate static SEO-friendly clade pages (`dist/clade/<slug>/index.html`),
 * interactive searchable/filterable/sortable A–Z directory (`dist/clade/index.html`),
 * `dist/clade/clade.css`, and `dist/sitemap.xml`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { LookupClade, U5AtlasData } from '../src/types.ts';
import { cladeSlug } from '../src/utils/lineage.ts';

const ROOT = process.cwd();
const DATA_PATH = path.join(ROOT, 'public', 'data', 'u5-mtdna-atlas.json');
const DIST = path.join(ROOT, 'dist');
const CLADE_DIR = path.join(DIST, 'clade');
const BASE_URL = 'https://davrock.github.io/u5-mtdna-atlas';

const esc = (s: string) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch);
const fmtY = (y: number | null | undefined) => y === null || y === undefined ? 'n.d.' : y < 0 ? `${Math.abs(Math.round(y)).toLocaleString()} BCE` : `${Math.round(y).toLocaleString()} CE`;

const CSS = `:root{--bg:#faf9f6;--surface:#fff;--alt:#f4f3ef;--border:#e2e8f0;--ink:#0f172a;--muted:#475569;--accent:#7c3aed;--warn-bg:#fffbeb;--warn-ink:#92400e;}
html[data-theme="dusk"]{--bg:#131720;--surface:#1b212d;--alt:#232b3a;--border:#334155;--ink:#e2e8f0;--muted:#94a3b8;--accent:#a78bfa;--warn-bg:#3b2f13;--warn-ink:#fde68a;}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;line-height:1.5}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.top{background:#0f172a;color:#e2e8f0;padding:.55rem 1.25rem;font-size:.82rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.75rem}
.top a{color:#ddd6fe;margin-right:.75rem}.btn-t{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:.2rem .6rem;cursor:pointer;font-size:.78rem}
.wrap{max-width:1040px;margin:0 auto;padding:1.5rem 1.25rem 3rem}.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:1.25rem;margin-bottom:1.15rem}
h1{margin:0;font-family:Georgia,serif;font-size:1.9rem}h2{margin:0 0 .65rem;font-size:1.1rem}.muted{color:var(--muted);font-size:.9rem}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.75rem;margin:1rem 0}.kpi{background:var(--alt);border:1px solid var(--border);border-radius:8px;padding:.7rem .85rem}.kpi span{display:block;font-size:.72rem;text-transform:uppercase;color:var(--muted);font-weight:700}.kpi strong{font-size:1.25rem}
.chips{display:flex;flex-wrap:wrap;gap:.4rem}.chip{font-family:monospace;font-size:.75rem;background:var(--alt);border:1px solid var(--border);border-radius:999px;padding:.2rem .55rem}.chip-w{background:var(--warn-bg);color:var(--warn-ink)}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.8rem}.btn{display:inline-block;padding:.45rem .85rem;border-radius:7px;font-size:.82rem;font-weight:700;border:1px solid var(--border);background:var(--alt);color:var(--ink)}.btn-p{background:var(--accent);color:#fff;border-color:var(--accent)}
table{width:100%;border-collapse:collapse;font-size:.86rem}th,td{padding:.48rem .6rem;border-bottom:1px solid var(--border);text-align:left}th{background:var(--alt);font-size:.75rem;text-transform:uppercase;color:var(--muted)}
.controls{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;margin-bottom:.85rem}input,select{border:1px solid var(--border);border-radius:7px;padding:.42rem .65rem;background:var(--surface);color:var(--ink);font-size:.86rem}
footer{margin-top:2rem;padding-top:1rem;border-top:1px solid var(--border);font-size:.8rem;color:var(--muted);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.75rem}`;

const THEME_JS = `<script>(function(){var b=document.getElementById('tb'),k='mtdna-atlas-theme';function ap(t){if(t==='dusk'){document.documentElement.setAttribute('data-theme','dusk');if(b)b.textContent='☀ Paper';}else{document.documentElement.removeAttribute('data-theme');if(b)b.textContent='◐ Dusk';}try{localStorage.setItem(k,t);}catch(e){}}var s=null;try{s=localStorage.getItem(k);}catch(e){}ap(s==='dusk'?'dusk':'paper');if(b)b.onclick=function(){ap(document.documentElement.getAttribute('data-theme')==='dusk'?'paper':'dusk');};})();</script>`;
const HITS = `<a href="https://hits.sh/davrock.github.io/u5-mtdna-atlas/" target="_blank" rel="noopener"><img src="https://hits.sh/davrock.github.io/u5-mtdna-atlas.svg?style=flat-square&amp;label=Visits&amp;color=7c3aed&amp;labelColor=0f172a" alt="Page visits counter" height="20"/></a>`;

function renderPage(c: LookupClade, data: U5AtlasData): string {
  const slug = cladeSlug(c.clade);
  const pathHtml = c.ancestors.map((a) => a === c.clade ? `<strong>${esc(a)}</strong>` : `<a href="../${encodeURIComponent(cladeSlug(a))}/">${esc(a)}</a>`).join(' &rsaquo; ');
  const varsHtml = c.own_variants.length ? `<div class="chips">${c.own_variants.map((v) => `<span class="chip${v.is_back_mutation || v.region.startsWith('HVR') ? ' chip-w' : ''}">${esc(v.name)} · ${esc(v.region)} (${esc(v.rate_class)})</span>`).join('')}</div>` : '<p class="muted">No own mutations listed in this snapshot.</p>';
  const rows = c.countries.slice(0, 10).map((r) => `<tr><td>${esc(r.country)}</td><td>${r.count.toLocaleString()}</td><td>${r.prevalence_pct !== null ? `${r.prevalence_pct.toFixed(2)}%` : '—'}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(c.clade)} — U5 mtDNA Atlas</title>
<link rel="canonical" href="${BASE_URL}/clade/${encodeURIComponent(slug)}/"/><link rel="stylesheet" href="../clade.css"/></head><body>
<nav class="top"><div><a href="../../">← U5 mtDNA Atlas</a><a href="../">A–Z Directory</a><a href="https://davrock.github.io/mtdna-world-atlas/">World mtDNA</a><a href="https://davrock.github.io/ireland-mtdna-atlas/">Ireland mtDNA</a></div><button type="button" class="btn-t" id="tb">◐ Dusk</button></nav>
<main class="wrap"><div class="card"><p class="muted" style="margin:0 0 .35rem">${esc(c.group)} · ${esc(data.meta.tree_name)}</p><h1>${esc(c.clade)}</h1><p class="muted">${esc(c.label)}</p>
<div class="kpis"><div class="kpi"><span>Global U5</span><strong>${c.global_testers.toLocaleString()}</strong></div><div class="kpi"><span>Ireland-EKA</span><strong>${c.ie_count}</strong></div><div class="kpi"><span>TMRCA</span><strong>${esc(fmtY(c.tmrca_mean))}</strong></div><div class="kpi"><span>Formed</span><strong>${esc(fmtY(c.formed_mean))}</strong></div></div>
<p style="font-size:.86rem"><strong>Lineage:</strong> ${pathHtml}</p>
<div class="actions"><a class="btn btn-p" href="../../?tab=phylo&amp;clade=${encodeURIComponent(c.clade)}">Open in Tree</a><a class="btn" href="../../?tab=compare&amp;a=${encodeURIComponent(c.clade)}&amp;b=U5b1d1a5">Compare MRCA</a><a class="btn" href="https://www.familytreedna.com/groups/u-5b/about" target="_blank" rel="noopener">U5 mtDNA Project ↗</a><a class="btn" href="https://discover.familytreedna.com/mtdna/${encodeURIComponent(c.clade)}/story" target="_blank" rel="noopener">Discover ↗</a><a class="btn" href="https://www.yfull.com/mtree/${encodeURIComponent(c.clade)}/" target="_blank" rel="noopener">YFull ↗</a></div></div>
<div class="card"><h2>Defining Mutations (${c.coding_count} Coding / ${c.hvr_count} HVR)</h2>${varsHtml}</div>
<div class="card"><h2>Top Country Prevalence</h2><table><thead><tr><th>Country</th><th>Count</th><th>Prevalence</th></tr></thead><tbody>${rows}</tbody></table></div>
<footer><span>Aggregate public Mitotree data — zero PII (EU GDPR-clean).</span>${HITS}</footer></main>${THEME_JS}</body></html>`;
}

function renderDir(data: U5AtlasData): string {
  const groups = Array.from(new Set(data.lookup.map((c) => c.group))).sort();
  const rowsJson = JSON.stringify(data.lookup.map((c) => ({ c: c.clade, s: cladeSlug(c.clade), g: c.group, gl: c.global_testers, ie: c.ie_count, t: c.tmrca_mean, v: c.own_variants.length })));
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>U5 Clade Directory (${data.lookup.length}) — U5 mtDNA Atlas</title>
<link rel="canonical" href="${BASE_URL}/clade/"/><link rel="stylesheet" href="./clade.css"/></head><body>
<nav class="top"><div><a href="../">← U5 mtDNA Atlas</a><a href="https://davrock.github.io/mtdna-world-atlas/">World mtDNA</a><a href="https://davrock.github.io/ireland-mtdna-atlas/">Ireland mtDNA</a></div><button type="button" class="btn-t" id="tb">◐ Dusk</button></nav>
<main class="wrap"><div class="card"><h1>U5 mtDNA Clade Directory (${data.lookup.length} Clades)</h1>
<div class="controls"><input type="search" id="q" placeholder="Filter U5 clade (e.g. U5b1d)..." style="flex:1 1 200px"/><select id="grp"><option value="">All Branches</option>${groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('')}</select><select id="so"><option value="gl">Sort: Global ↓</option><option value="ie">Sort: Ireland ↓</option><option value="az">Sort: A–Z</option><option value="old">Sort: Oldest TMRCA</option></select><button type="button" class="btn" id="csv">Export CSV</button></div>
<p class="muted" id="cnt"></p><table><thead><tr><th>Clade</th><th>Branch</th><th>Global</th><th>Ireland</th><th>TMRCA</th><th>Vars</th></tr></thead><tbody id="tbdy"></tbody></table></div>
<footer><span>Aggregate public Mitotree data — zero PII (EU GDPR-clean).</span>${HITS}</footer></main>${THEME_JS}
<script>const R=${rowsJson};const e=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const fy=y=>y==null?'n.d.':y<0?Math.abs(Math.round(y)).toLocaleString()+' BCE':Math.round(y)+' CE';
function filt(){const q=document.getElementById('q').value.trim().toLowerCase(),g=document.getElementById('grp').value,so=document.getElementById('so').value;let l=R.filter(r=>(!g||r.g===g)&&(!q||r.c.toLowerCase().includes(q)));if(so==='az')l.sort((a,b)=>a.c.localeCompare(b.c));else if(so==='ie')l.sort((a,b)=>b.ie-a.ie);else if(so==='old')l.sort((a,b)=>(a.t??99999)-(b.t??99999));else l.sort((a,b)=>b.gl-a.gl);return l;}
function draw(){const l=filt();document.getElementById('cnt').textContent='Showing '+l.length+' of '+R.length+' U5 clades';document.getElementById('tbdy').innerHTML=l.map(r=>'<tr><td><a href="./'+encodeURIComponent(r.s)+'/"><strong>'+e(r.c)+'</strong></a></td><td>'+e(r.g)+'</td><td>'+r.gl.toLocaleString()+'</td><td>'+r.ie+'</td><td>'+fy(r.t)+'</td><td>'+r.v+'</td></tr>').join('');}
['q','grp','so'].forEach(id=>document.getElementById(id).addEventListener('input',draw));
document.getElementById('csv').onclick=()=>{const sc=v=>{let s=v==null?'':String(v);if(/^[=+\\-@\\t\\r]/.test(s))s="'"+s;return /[",\\r\\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};const l=filt();const txt=[['Clade','Branch','Global','Ireland','TMRCA','Vars'].map(sc).join(','),...l.map(r=>[r.c,r.g,r.gl,r.ie,r.t??'',r.v].map(sc).join(','))].join('\\r\\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'text/csv'}));a.download='u5-mtdna-directory.csv';a.click();};draw();</script></body></html>`;
}

function main() {
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf-8')) as U5AtlasData;
  fs.mkdirSync(CLADE_DIR, { recursive: true });
  fs.writeFileSync(path.join(CLADE_DIR, 'clade.css'), CSS, 'utf-8');
  const urls = [`${BASE_URL}/`, `${BASE_URL}/poster.html`, `${BASE_URL}/clade/`];
  for (const c of data.lookup) {
    const slug = cladeSlug(c.clade);
    const d = path.join(CLADE_DIR, slug);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'index.html'), renderPage(c, data), 'utf-8');
    urls.push(`${BASE_URL}/clade/${encodeURIComponent(slug)}/`);
  }
  fs.writeFileSync(path.join(CLADE_DIR, 'index.html'), renderDir(data), 'utf-8');
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`, 'utf-8');
  process.stdout.write(`Wrote ${data.lookup.length} U5 clade pages, interactive A-Z directory, clade.css, and sitemap.xml (${urls.length} URLs)\n`);
}
main();
