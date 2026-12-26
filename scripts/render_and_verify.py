#!/usr/bin/env python3
"""Headless Chrome visual & functional QA for u5-mtdna-atlas (Light, Soft Dusk, Mobile 390px, Clade Pages, Poster)."""
import functools
import http.server
import os
import shutil
import socket
import socketserver
import subprocess
import tempfile
import threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
POSTER_DIR = os.path.join(ROOT, "poster")
QA_DIR = os.environ.get("VERIFY_DIR") or os.path.join(tempfile.gettempdir(), "u5-mtdna-verify")
os.makedirs(POSTER_DIR, exist_ok=True)
os.makedirs(QA_DIR, exist_ok=True)


def find_chrome():
    for c in ("google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(c)
        if p:
            return p
    raise RuntimeError("No Chrome binary found")


def free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    chrome = find_chrome()

    class ReusableServer(socketserver.TCPServer):
        allow_reuse_address = True

    httpd = ReusableServer(("127.0.0.1", 0), functools.partial(Quiet, directory=DIST))
    port = httpd.server_address[1]
    cdp_port = free_port()
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    js = r"""
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHROME = process.env.CHROME_BIN;
const PORT = process.env.SITE_PORT;
const CDP = Number(process.env.CDP_PORT);
const QA = process.env.QA_DIR || process.env.VERIFY_DIR || path.join(os.tmpdir(), 'u5-mtdna-verify');
const PD = process.env.POSTER_DIR;
const PUB = process.env.PUBLIC_DIR;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJ = (u) => new Promise((res, rej) =>
  http.get(u, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(JSON.parse(d))); }).on('error', rej),
);

async function client(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  let closed = false;
  const p = new Map();
  const listeners = [];
  const rejectAll = (err) => {
    closed = true;
    for (const [, entry] of p) entry.j(err);
    p.clear();
  };
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = () => j(new Error('CDP WebSocket connection error'));
    ws.onclose = () => j(new Error('CDP WebSocket closed before open'));
  });
  ws.onclose = () => rejectAll(new Error('CDP WebSocket closed unexpectedly'));
  ws.onerror = () => rejectAll(new Error('CDP WebSocket error'));
  ws.onmessage = (m) => {
    const x = JSON.parse(m.data);
    if (x.id && p.has(x.id)) {
      const { r, j } = p.get(x.id);
      p.delete(x.id);
      x.error ? j(new Error(x.error.message)) : r(x.result);
    } else if (x.method) {
      for (const fn of listeners) fn(x);
    }
  };
  const send = (m, pa = {}) => new Promise((r, j) => {
    if (closed) {
      j(new Error(`CDP WebSocket already closed when sending ${m}`));
      return;
    }
    const i = ++id;
    p.set(i, { r, j });
    ws.send(JSON.stringify({ id: i, method: m, params: pa }));
  });
  const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.value;
  const key = async (keyName, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: keyName, code: code || keyName, windowsVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: keyName, code: code || keyName, windowsVirtualKeyCode: vk });
  };
  return { ws, send, ev, key, rejectAll, onEvent: (fn) => listeners.push(fn) };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

let finished = false;

async function main() {
  fs.mkdirSync(QA, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'u5-mt-chrome-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
      '--no-first-run', '--no-default-browser-check',
      `--remote-debugging-port=${CDP}`, `--user-data-dir=${prof}`, '--window-size=1440,900', 'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let activeClient = null;
  let earlyExitErr = null;
  proc.on('exit', (code, signal) => {
    if (!finished) {
      earlyExitErr = new Error(`Chrome exited unexpectedly (code=${code}, signal=${signal})`);
      activeClient?.rejectAll(earlyExitErr);
    }
  });
  proc.on('error', (err) => {
    if (!finished) {
      earlyExitErr = err;
      activeClient?.rejectAll(err);
    }
  });
  try {
    let cdpReady = false;
    for (let i = 0; i < 40; i++) {
      if (earlyExitErr) throw earlyExitErr;
      try { await getJ(`http://127.0.0.1:${CDP}/json/version`); cdpReady = true; break; } catch { await sleep(200); }
    }
    if (!cdpReady) throw earlyExitErr || new Error(`Chrome CDP did not become ready on port ${CDP}`);
    const page = (await getJ(`http://127.0.0.1:${CDP}/json/list`)).find((t) => t.type === 'page');
    if (!page || !page.webSocketDebuggerUrl) throw new Error('No Chrome page target found on CDP');
    const c = await client(page.webSocketDebuggerUrl);
    activeClient = c;
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    await c.send('Log.enable');
    await c.send('Network.enable');

    const pe = [], ae = [], se = [];
    let bucket = pe;
    c.onEvent((x) => {
      if (x.method === 'Runtime.exceptionThrown') bucket.push(x.params.exceptionDetails.text || 'Exception');
      if (x.method === 'Runtime.consoleAPICalled' && x.params.type === 'error') {
        bucket.push((x.params.args || []).map((a) => a.value || a.description).join(' '));
      }
      if (x.method === 'Log.entryAdded' && x.params.entry?.level === 'error') {
        bucket.push(x.params.entry.text || 'Console error');
      }
      if (x.method === 'Network.responseReceived' && x.params.response.status >= 400 && x.params.response.url.startsWith(BASE)) {
        bucket.push(`HTTP ${x.params.response.status}: ${x.params.response.url}`);
      }
    });

    // 1. Poster PNG (2x) + PDF
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1580, height: 980, deviceScaleFactor: 2, mobile: false });
    await c.send('Page.navigate', { url: `${BASE}/poster.html` });
    for (let i = 0; i < 40; i++) {
      if (await c.ev('document.body && document.body.dataset.posterReady === "true"')) break;
      await sleep(250);
    }
    await sleep(300);
    assert(await c.ev('(document.body.innerText || "").includes("1.0×")'), 'Poster missing 1.0x weighting note');
    const posterPng = Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    fs.writeFileSync(path.join(PD, 'U5-MTDNA-Atlas-2026-12.png'), posterPng);
    fs.copyFileSync(path.join(PD, 'U5-MTDNA-Atlas-2026-12.png'), path.join(QA, '00-poster.png'));
    const posterPdf = Buffer.from((await c.send('Page.printToPDF', { landscape: true, printBackground: true, scale: 0.68 })).data, 'base64');
    fs.writeFileSync(path.join(PD, 'U5-MTDNA-Atlas-2026-12.pdf'), posterPdf);
    console.log(`Poster PNG (${posterPng.length} bytes) & PDF (${posterPdf.length} bytes) | Errors:`, pe);
    assert(pe.length === 0, `Poster errors: ${pe.join('; ')}`);

    // 2. Main App Light Theme + Functional Checks
    bucket = ae;
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.navigate', { url: `${BASE}/` });
    for (let i = 0; i < 40; i++) {
      if (await c.ev('document.body && document.body.dataset.atlasReady === "true"')) break;
      await sleep(250);
    }
    await sleep(500);
    fs.writeFileSync(path.join(PUB, 'og.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1200, height: 630, scale: 1 } })).data, 'base64'));
    fs.writeFileSync(path.join(QA, '01-ltt.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    const fc = await c.ev(`({
      hitsImg: !!document.querySelector('footer img[src*="hits.sh/davrock.github.io/u5-mtdna-atlas.svg"]'),
      links: document.querySelectorAll('.footer-right a:not(.hits-badge)').length,
      companions: document.querySelectorAll('.companion-card').length,
      varBack: document.getElementById('variant-search-results').textContent.includes('Back-mutation'),
      hasTablist: !!document.querySelector('.nav-wrap > .tablist[role="tablist"]'),
      hasKbdHint: !!document.querySelector('.search-input-wrap > .search-kbd-hint kbd'),
    })`);
    console.log('STRUCTURE CHECK:', fc);
    assert(fc.hitsImg && fc.companions === 4 && fc.varBack && fc.hasTablist && fc.hasKbdHint, `Structure check failed: ${JSON.stringify(fc)}`);

    // Universal Search 2.0 (mutation hit + ArrowDown + Enter + ?clade=&via= propagation)
    await c.ev(`(() => {
      const i = document.getElementById('atlas-lookup-input');
      i.focus();
      i.value = 'T3197C';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);
    const dd = await c.ev(`({
      visible: !document.getElementById('usearch-listbox').hidden,
      hasCat: document.querySelectorAll('.usearch-cat').length > 0,
      hasVarHit: !!document.querySelector('.usearch-opt[data-kind="variant"]'),
      hasFoot: !!document.querySelector('.usearch-foot'),
    })`);
    assert(dd.visible && dd.hasCat && dd.hasVarHit && dd.hasFoot, `Universal search dropdown failed: ${JSON.stringify(dd)}`);
    await c.key('ArrowDown', 'ArrowDown', 40);
    await sleep(150);
    const actId = await c.ev(`document.getElementById('atlas-lookup-input').getAttribute('aria-activedescendant')`);
    assert(actId && await c.ev(`document.getElementById(${JSON.stringify(actId)})?.getAttribute('aria-selected') === 'true'`), 'ArrowDown aria-selected failed');
    await c.key('Enter', 'Enter', 13);
    await sleep(350);
    const cardChk = await c.ev(`({
      open: !document.getElementById('atlas-lookup-results').hidden,
      title: document.getElementById('cc-title')?.textContent || '',
      hasBurials: (document.getElementById('atlas-lookup-results')?.innerText || '').includes('Closest ancient burials'),
      tierHref: document.querySelector('.tier-crumbs a.tier-link')?.getAttribute('href') || '',
    })`);
    assert(cardChk.open && cardChk.title.length > 0 && cardChk.hasBurials, `Mutation Enter clade card failed: ${JSON.stringify(cardChk)}`);
    assert(cardChk.tierHref.includes('clade='), `Sibling tier-link missing ?clade=: ${JSON.stringify(cardChk)}`);
    await c.ev(`document.querySelector('[data-cc="close"]')?.click()`);
    await sleep(150);

    // Check nearest-ancestor-first via on U5b1b
    await c.ev(`document.querySelector('.example-chip[data-try="U5b1b"]')?.click()`);
    await sleep(250);
    const u5Href = await c.ev(`document.querySelector('.tier-crumbs a.tier-link')?.getAttribute('href') || ''`);
    assert(u5Href.includes('clade=U5b1b') && u5Href.includes('via=U5b1%2C'), `via not nearest-ancestor-first: ${u5Href}`);
    await c.ev(`document.querySelector('[data-cc="close"]')?.click()`);
    await sleep(150);

    // Ensure no personal brand string remains anywhere
    const bodyBrand = await c.ev(`document.title + ' ' + document.body.innerText`);
    assert(!bodyBrand.includes('U5 & U5b1d1a5'), 'Old personal title still present!');

    // Tab 1 LTT: splits raw backdrop bars, SVG/JSON exports, and 5-Act Ancient Map jump
    assert(await c.ev(`!!document.getElementById('export-ltt-svg') && !!document.getElementById('export-ltt-json')`), 'LTT SVG/JSON export buttons missing');
    await c.ev(`document.querySelector('#ltt-metric-toggle [data-metric="splits"]').click()`);
    await sleep(250);
    assert(await c.ev(`document.querySelectorAll('#ltt-chart rect.raw-backdrop').length > 10`), 'LTT splits raw-backdrop bars missing');
    await c.ev(`document.querySelector('#ltt-metric-toggle [data-metric="share"]').click()`);
    await sleep(200);
    await c.ev(`document.querySelector('#story-act-strip [data-act="2"]').click()`);
    await sleep(200);
    assert(await c.ev(`!!document.getElementById('act-jump-tree') && !!document.getElementById('act-jump-ancient')`), '5-Act spotlight quick jump buttons missing');
    await c.ev(`document.getElementById('act-jump-ancient').click()`);
    for (let i = 0; i < 40; i++) {
      if (await c.ev('document.body.dataset.ancientReady === "true"')) break;
      await sleep(200);
    }
    await sleep(250);
    assert(await c.ev(`document.getElementById('tab-ancient')?.getAttribute('aria-selected') === 'true' && !document.getElementById('anc-active-filter-badge')?.hidden`), '5-Act View Era in Ancient Map failed');
    await c.ev(`document.getElementById('anc-filter-reset')?.click()`);
    await sleep(150);
    await c.ev(`document.getElementById('tab-ltt').click()`);
    await sleep(200);

    // Tab 2 Phylo Tree
    await c.ev(`document.getElementById('tab-phylo').click()`);
    await sleep(450);
    assert(await c.ev(`document.querySelectorAll('#tree-sunburst svg path').length > 20 && document.querySelectorAll('#tree-scatter circle').length > 20`), 'Phylo sunburst/scatter incomplete');
    await c.ev(`document.getElementById('tree-sunburst').scrollIntoView({ block: 'center' })`);
    await sleep(250);
    fs.writeFileSync(path.join(QA, '02-tree.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    // Tab 3 Ancient Map: deep-links, co-burial chip, full-width #anc-sites-explorer, .anc-dual-chip, focusSample reset
    await c.ev(`document.getElementById('tab-ancient').click()`);
    for (let i = 0; i < 40; i++) {
      if (await c.ev('document.body.dataset.ancientReady === "true"')) break;
      await sleep(250);
    }
    await sleep(350);
    const ancChk = await c.ev(`({
      hasDeepLinks: !!document.querySelector('#anc-detail .anc-deep-links'),
      hasCopyBtn: !!document.querySelector('#anc-detail [data-anc-action="copy"]'),
      hasCardBtn: !!document.querySelector('#anc-detail [data-anc-action="card"]'),
      hasTreeBtn: !!document.querySelector('#anc-detail [data-anc-action="tree"]'),
      hasCmpBtn: !!document.querySelector('#anc-detail [data-anc-action="compare"]'),
      cobCount: document.querySelectorAll('#anc-detail .anc-coburial-chip').length,
      hasExplorer: !!document.getElementById('anc-sites-explorer'),
      explorerOutsideMapLayout: !document.querySelector('.map-layout #anc-sites-explorer'),
      dualChipCount: document.querySelectorAll('#anc-sites-explorer .anc-dual-chip').length,
      siteCardCount: document.querySelectorAll('#anc-sites-explorer .anc-site-card').length,
      hasSiteTools: !!document.getElementById('anc-site-filter') && !!document.getElementById('anc-site-multi-toggle') && !!document.getElementById('anc-site-export-csv'),
    })`);
    assert(ancChk.hasDeepLinks && ancChk.hasCopyBtn && ancChk.hasCardBtn && ancChk.hasTreeBtn && ancChk.hasCmpBtn, `Ancient detail deep-links missing: ${JSON.stringify(ancChk)}`);
    assert(ancChk.hasExplorer && ancChk.explorerOutsideMapLayout && ancChk.dualChipCount >= 4 && ancChk.siteCardCount >= 4 && ancChk.hasSiteTools, `Ancient sites explorer / dual-lineage checks failed: ${JSON.stringify(ancChk)}`);

    // Dual-lineage chip toggle & reset
    await c.ev(`document.querySelector('#anc-sites-explorer .anc-dual-chip')?.click()`);
    await sleep(200);
    assert(await c.ev(`document.querySelector('#anc-sites-explorer .anc-dual-chip')?.getAttribute('aria-pressed') === 'true' && !document.getElementById('anc-active-filter-badge')?.hidden`), 'Dual-lineage chip filter failed');
    await c.ev(`document.getElementById('anc-filter-reset')?.click()`);
    await sleep(200);
    assert(await c.ev(`document.querySelector('#anc-sites-explorer .anc-dual-chip')?.getAttribute('aria-pressed') === 'false'`), 'Dual-lineage reset failed');

    assert(ancChk.cobCount > 0, 'Expected at least 1 co-burial chip on initial #anc-detail');
    // First pin a sample via co-burial chip so #anc-detail remains pinned even when rows.length === 0
    const beforePin = await c.ev(`document.querySelector('#anc-detail h3')?.textContent || ''`);
    await c.ev(`(() => { const ch = document.querySelector('#anc-detail .anc-coburial-chip'); if (!ch) throw new Error('Initial co-burial chip missing'); ch.click(); })()`);
    await sleep(200);
    const afterPin = await c.ev(`document.querySelector('#anc-detail h3')?.textContent || ''`);
    assert(afterPin !== beforePin && await c.ev(`document.querySelectorAll('#anc-detail .anc-coburial-chip').length > 0`), 'Pinning co-burial chip did not update #anc-detail');

    // Now apply a text & culture filter that hides all rows, verify co-burial chip remains in pinned #anc-detail, and click it
    await c.ev(`(() => {
      const si = document.getElementById('anc-search-input');
      si.value = 'NonexistentFilterXYZ';
      si.dispatchEvent(new Event('input', { bubbles: true }));
      const cult = document.querySelector('#anc-culture-grid .culture-card');
      if (!cult) throw new Error('Culture card missing');
      cult.click();
    })()`);
    await sleep(150);
    assert(await c.ev(`document.getElementById('anc-count-label')?.textContent?.startsWith('0 ')`), 'Expected 0 shown under NonexistentFilterXYZ');
    await c.ev(`(() => {
      const ch = document.querySelector('#anc-detail .anc-coburial-chip');
      if (!ch) throw new Error('Co-burial chip disappeared from pinned #anc-detail under filter');
      ch.click();
    })()`);
    await sleep(250);
    const resetChk = await c.ev(`({
      qVal: document.getElementById('anc-search-input')?.value || '',
      activeCult: document.querySelectorAll('#anc-culture-grid .culture-card.active').length,
      shown: document.getElementById('anc-count-label')?.textContent || '',
    })`);
    assert(resetChk.qVal === '' && resetChk.activeCult === 0 && parseInt(resetChk.shown, 10) > 0, `focusSample did not clear text/culture filters: ${JSON.stringify(resetChk)}`);
    await c.ev(`document.getElementById('anc-show-modern').click(); document.getElementById('ancient-map-chart').scrollIntoView({ block: 'center' })`);
    await sleep(450);
    fs.writeFileSync(path.join(QA, '03-ancient.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    // Tab 4 Global Homelands: heatmap -> #geo-clade-select sync, CI whiskers, #geo-chart-sub, bias chart, dynamic spotlight, IE enrichment & Ancient Burials jump
    await c.ev(`document.getElementById('tab-geo').click()`);
    await sleep(400);
    assert(await c.ev(`!!document.getElementById('export-geo-svg')`), 'Geo SVG export button missing');
    await c.ev(`document.querySelector('#u5-heatmap-wrap th[data-cl="U5a2"]').click()`);
    await sleep(200);
    assert(await c.ev(`document.getElementById('geo-clade-select').value === 'U5a2'`), 'U5a2 heatmap -> select sync failed');
    const spotA2 = await c.ev(`document.getElementById('clade-regional-spotlight')?.innerText || ''`);
    assert(spotA2.includes('U5a2'), `Dynamic spotlight failed to update to U5a2: ${spotA2}`);
    await c.ev(`document.querySelector('#u5-heatmap-wrap th[data-cl="U5b1b"]').click()`);
    await sleep(200);
    assert(await c.ev(`document.getElementById('geo-clade-select').value === 'U5b1b'`), 'U5b1b heatmap -> select sync failed');
    const geoChk = await c.ev(`({
      subLen: (document.getElementById('geo-chart-sub')?.textContent || '').length,
      ciLines: document.querySelectorAll('#geo-bar-chart g.bar-row line').length,
      biasRects: document.querySelectorAll('#u5-bias-chart svg rect').length,
      spotTxt: document.getElementById('clade-regional-spotlight')?.innerText || '',
      hasIeEnrich: !!document.getElementById('spot-ie-enrichment'),
      hasAncientBtn: !!document.getElementById('spot-ancient'),
    })`);
    assert(geoChk.subLen > 20 && geoChk.ciLines >= 6 && geoChk.biasRects >= 10 && geoChk.hasIeEnrich && geoChk.hasAncientBtn, `Geo chart checks failed: ${JSON.stringify(geoChk)}`);
    assert(geoChk.spotTxt.includes('U5b1b') && geoChk.spotTxt.includes('Regional Homeland Spotlight') && geoChk.spotTxt.includes('IE Enrichment:'), `Dynamic spotlight missing U5b1b / IE Enrichment: ${geoChk.spotTxt}`);
    await c.ev(`document.getElementById('clade-regional-spotlight').scrollIntoView({ block: 'center' })`);
    await sleep(250);
    fs.writeFileSync(path.join(QA, '04-geo.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await c.ev(`document.getElementById('spot-ancient').click()`);
    await sleep(250);
    assert(await c.ev(`document.getElementById('tab-ancient')?.getAttribute('aria-selected') === 'true' && (document.getElementById('anc-active-filter-badge')?.textContent || '').includes('U5b1b')`), 'Geo Ancient Burials jump filterByClade failed');
    await c.ev(`document.getElementById('anc-filter-reset')?.click()`);
    await sleep(150);

    // Tab 5 Variant Triage: interactive any-clade backbone ladder + CSV exports + hit row Clade page / Compare MRCA + clickable trap clade buttons + filter toggle
    await c.ev(`document.getElementById('tab-variants').click()`);
    await sleep(350);
    assert(await c.ev(`!!document.getElementById('export-ladder-csv') && !!document.getElementById('export-traps-csv')`), 'Variant Triage CSV export buttons missing');
    assert(await c.ev(`document.querySelectorAll('#variant-search-results .var-hit-row a[href*="./clade/"]').length > 0 && document.querySelectorAll('#variant-search-results .var-hit-row [data-vcmp]').length > 0`), 'Variant hit row Clade page / Compare MRCA links missing');
    const ladderB1b = await c.ev(`document.getElementById('ladder-summary')?.innerText || ''`);
    assert(ladderB1b.includes('U5b1b'), `Default ladder should show U5b1b: ${ladderB1b}`);
    await c.ev(`(() => { const s = document.getElementById('ladder-clade-select'); s.value = 'U5a1a'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(200);
    const ladderA1a = await c.ev(`document.getElementById('ladder-summary')?.innerText || ''`);
    assert(ladderA1a.includes('U5a1a'), `Ladder selector failed to switch to U5a1a: ${ladderA1a}`);
    const trapAll = await c.ev(`document.querySelectorAll('#var-traps-table tbody tr').length`);
    const trapBtns = await c.ev(`document.querySelectorAll('#var-traps-table .clade-link-btn').length`);
    assert(trapAll > 0 && trapBtns > 0, `Variant traps clickable buttons missing: rows=${trapAll}, btns=${trapBtns}`);
    await c.ev(`document.querySelector('#var-traps-filter [data-tf="coding"]').click()`);
    await sleep(150);
    await c.ev(`document.querySelector('#var-traps-filter [data-tf="hvr"]').click()`);
    await sleep(150);
    const trapHvr = await c.ev(`document.querySelectorAll('#var-traps-table tbody tr').length`);
    assert(trapHvr > 0, 'HVR trap filter returned 0 rows');
    await c.ev(`document.querySelector('#var-traps-filter [data-tf="all"]').click()`);
    await c.ev(`document.getElementById('backbone-ladder').scrollIntoView({ block: 'center' })`);
    await sleep(250);
    fs.writeFileSync(path.join(QA, '05-variants.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    // Tab 6 MRCA Compare + Footer
    await c.ev(`document.getElementById('tab-compare').click(); window.scrollTo(0, 0);`);
    await sleep(350);
    const mrcaChk = await c.ev(`({
      hasTimeline: !!document.querySelector('.mrca-timeline'),
      stepBtns: document.querySelectorAll('.mrca-step-btn').length,
      hasCladePage: !!document.querySelector('.mrca-links a[href*="./clade/"]'),
      hasCopyMd: !!document.getElementById('mrca-copy-md'),
      hasPairedYCol: (document.querySelector('#mrca-output table thead')?.textContent || '').includes('Paired Y-DNA'),
    })`);
    assert(mrcaChk.hasTimeline && mrcaChk.stepBtns > 0 && mrcaChk.hasCladePage && mrcaChk.hasCopyMd && mrcaChk.hasPairedYCol, `MRCA compare checks failed: ${JSON.stringify(mrcaChk)}`);
    fs.writeFileSync(path.join(QA, '06-compare.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await c.ev(`document.querySelector('footer').scrollIntoView({ block: 'end' })`);
    await sleep(350);
    fs.writeFileSync(path.join(QA, '06b-footer.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    // 3. Soft Dusk Theme across all 6 tabs
    await c.ev(`window.scrollTo(0, 0); document.getElementById('theme-toggle-btn').click();`);
    await sleep(250);
    assert(await c.ev(`document.documentElement.getAttribute('data-theme') === 'dusk'`), 'Theme toggle did not activate dusk');
    const allTabs = ['tab-ltt', 'tab-phylo', 'tab-ancient', 'tab-geo', 'tab-variants', 'tab-compare'];
    for (const tid of allTabs) {
      await c.ev(`document.getElementById(${JSON.stringify(tid)}).click()`);
      await sleep(300);
      if (tid === 'tab-ltt') fs.writeFileSync(path.join(QA, '07-dusk.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (tid === 'tab-geo') fs.writeFileSync(path.join(QA, '07b-geo-dusk.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (tid === 'tab-compare') fs.writeFileSync(path.join(QA, '07c-compare-dusk.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }

    // 4. Mobile 390px overflow check across ALL 6 tabs
    await c.ev(`document.getElementById('theme-toggle-btn').click(); window.scrollTo(0, 0);`);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(350);
    for (const tid of allTabs) {
      await c.ev(`document.getElementById(${JSON.stringify(tid)}).click()`);
      await sleep(400);
      const ov = await c.ev(`Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)`);
      console.log(`Mobile 390px ${tid} overflow: ${ov}px`);
      assert(ov <= 2, `Mobile overflow > 2px on ${tid}: ${ov}px`);
      if (tid === 'tab-ltt') fs.writeFileSync(path.join(QA, '08-mobile.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (tid === 'tab-geo') fs.writeFileSync(path.join(QA, '08b-mobile-geo.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (tid === 'tab-compare') fs.writeFileSync(path.join(QA, '08c-mobile-compare.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    console.log('App Errors:', ae);
    assert(ae.length === 0, `App errors: ${ae.join('; ')}`);

    // 4b. Deep-link restoration check (?tab=phylo&clade=U5b1b)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.navigate', { url: `${BASE}/?tab=phylo&clade=U5b1b` });
    for (let i = 0; i < 40; i++) {
      if (await c.ev('document.body && document.body.dataset.atlasReady === "true"')) break;
      await sleep(200);
    }
    await sleep(300);
    const phyloDeep = await c.ev(`({
      selected: document.getElementById('tab-phylo')?.getAttribute('aria-selected'),
      treeDetail: document.querySelector('#tree-detail h3')?.textContent || '',
      cardTitle: document.getElementById('cc-title')?.textContent || '',
    })`);
    assert(phyloDeep.selected === 'true' && phyloDeep.treeDetail.includes('U5b1b') && phyloDeep.cardTitle.includes('U5b1b'), `Phylo deep-link failed: ${JSON.stringify(phyloDeep)}`);
    assert(ae.length === 0, `Phylo deep-link errors: ${ae.join('; ')}`);

    // 5. Static /clade/ Directory + Balanced Representative Clade Pages
    bucket = se;
    const expectedClades = JSON.parse(fs.readFileSync(path.join(PUB, 'data', 'u5-mtdna-atlas.json'), 'utf8')).lookup.length;
    for (const [route, label] of [['/clade/', 'clade-dir'], ['/clade/U5/', 'clade-U5'], ['/clade/U5a1/', 'clade-U5a1'], ['/clade/U5b1b/', 'clade-U5b1b'], ['/clade/U5b2a/', 'clade-U5b2a'], ['/clade/U5b3/', 'clade-U5b3']]) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await c.send('Page.navigate', { url: `${BASE}${route}` });
      for (let i = 0; i < 30; i++) {
        if (await c.ev('document.readyState === "complete"')) break;
        await sleep(150);
      }
      await sleep(250);
      const stChk = await c.ev(`({
        hasYdna: (document.querySelector('.suite-bar')?.innerText || '').includes('Y-DNA Suite'),
        hasHits: !!document.querySelector('footer img[src*="hits.sh/davrock.github.io/u5-mtdna-atlas.svg"]'),
        noOldBrand: !(document.title + ' ' + document.body.innerText).includes('U5 & U5b1d1a5'),
      })`);
      assert(stChk.hasYdna && stChk.hasHits && stChk.noOldBrand, `Static ${route} header/footer/brand check failed: ${JSON.stringify(stChk)}`);
      if (route === '/clade/') {
        const cnt = await c.ev(`document.querySelectorAll('#grid .ranked-card').length`);
        assert(cnt === expectedClades, `Directory count ${cnt} != expected ${expectedClades}`);
      }
      await c.ev(`document.getElementById('tb')?.click()`);
      await sleep(150);
      assert(await c.ev(`document.documentElement.getAttribute('data-theme') === 'dusk'`), `Dusk toggle failed on ${route}`);
      if (['clade-dir', 'clade-U5a1', 'clade-U5b1b', 'clade-U5b2a', 'clade-U5b3'].includes(label)) {
        fs.writeFileSync(path.join(QA, `09-${label}-dusk.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      }
      await c.ev(`document.getElementById('tb')?.click()`);
      await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(250);
      const cov = await c.ev(`Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)`);
      console.log(`Static ${route} mobile 390px overflow: ${cov}px | Errors:`, se);
      assert(cov <= 2, `Static ${route} mobile overflow > 2px: ${cov}px`);
      assert(se.length === 0, `Static ${route} errors: ${se.join('; ')}`);
    }

    finished = true;
    c.ws.close();
  } finally {
    proc.kill();
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
}

main()
  .then(() => {
    if (!finished) {
      console.error('Verification harness did not reach completion flag');
      process.exit(1);
    }
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
"""
    env = os.environ.copy()
    env.update({
        "CHROME_BIN": chrome,
        "SITE_PORT": str(port),
        "CDP_PORT": str(cdp_port),
        "QA_DIR": QA_DIR,
        "POSTER_DIR": POSTER_DIR,
        "PUBLIC_DIR": os.path.join(ROOT, "public"),
    })
    with tempfile.NamedTemporaryFile("w", suffix=".cjs", delete=False) as tf:
        tf.write(js)
        sp = tf.name
    try:
        r = subprocess.run(["node", sp], env=env, text=True)
        if r.returncode != 0:
            raise SystemExit(r.returncode)
    finally:
        os.unlink(sp)
        httpd.shutdown()


if __name__ == "__main__":
    main()
