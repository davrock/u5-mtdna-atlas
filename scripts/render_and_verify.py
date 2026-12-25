#!/usr/bin/env python3
"""Headless Chrome visual & functional QA for u5-mtdna-atlas."""
import functools, http.server, os, shutil, socketserver, subprocess, tempfile, threading

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
POSTER_DIR = os.path.join(ROOT, "poster")
QA_DIR = "/tmp/u5-mtdna-verify"
os.makedirs(POSTER_DIR, exist_ok=True)
os.makedirs(QA_DIR, exist_ok=True)

def find_chrome():
    for c in ("google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(c)
        if p: return p
    raise RuntimeError("No Chrome binary found")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def main():
    chrome = find_chrome()
    httpd = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=DIST))
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    js = r"""
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const CHROME = process.env.CHROME_BIN, PORT = process.env.SITE_PORT, QA = process.env.QA_DIR, PD = process.env.POSTER_DIR, PUB = process.env.PUBLIC_DIR;
const BASE = `http://127.0.0.1:${PORT}`, CDP = 19231;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJ = u => new Promise((res, rej) => http.get(u, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))); }).on('error', rej));
async function client(wsUrl) {
  const ws = new WebSocket(wsUrl); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
  let id=0; const p=new Map(), evs=[];
  ws.onmessage=m=>{const x=JSON.parse(m.data); if(x.id&&p.has(x.id)){const{r,j}=p.get(x.id);p.delete(x.id);x.error?j(new Error(x.error.message)):r(x.result);}else if(x.method)evs.push(x);};
  const send=(m,pa={})=>new Promise((r,j)=>{const i=++id;p.set(i,{r,j});ws.send(JSON.stringify({id:i,method:m,params:pa}));});
  const ev=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result.value;
  return {ws,send,ev,evs};
}
async function main(){
  const prof = fs.mkdtempSync('/tmp/u5-mt-chrome-');
  const proc = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',`--remote-debugging-port=${CDP}`,`--user-data-dir=${prof}`,'--window-size=1440,900','about:blank'], {stdio:'ignore'});
  for(let i=0;i<30;i++){try{await getJ(`http://127.0.0.1:${CDP}/json/version`);break;}catch{await sleep(200);}}
  const page = (await getJ(`http://127.0.0.1:${CDP}/json/list`)).find(t=>t.type==='page');
  const c = await client(page.webSocketDebuggerUrl);
  await c.send('Page.enable'); await c.send('Runtime.enable'); await c.send('Network.enable');
  const pe=[], ae=[]; let b=pe;
  c.evs.push = (o => function(x){
    if(x.method==='Runtime.exceptionThrown') b.push(x.params.exceptionDetails.text);
    if(x.method==='Runtime.consoleAPICalled'&&x.params.type==='error') b.push((x.params.args||[]).map(a=>a.value||a.description).join(' '));
    if(x.method==='Network.responseReceived'&&x.params.response.status>=400&&x.params.response.url.startsWith(BASE)) b.push(`HTTP ${x.params.response.status}: ${x.params.response.url}`);
    return o.call(this,x);
  })(c.evs.push);

  await c.send('Emulation.setDeviceMetricsOverride',{width:1580,height:980,deviceScaleFactor:1,mobile:false});
  await c.send('Page.navigate',{url:`${BASE}/poster.html`});
  for(let i=0;i<40;i++){if(await c.ev('document.body&&document.body.dataset.posterReady==="true"'))break;await sleep(250);}
  fs.writeFileSync(path.join(PD,'U5-MTDNA-Atlas-2026-12.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  fs.copyFileSync(path.join(PD,'U5-MTDNA-Atlas-2026-12.png'), path.join(QA,'00-poster.png'));
  fs.writeFileSync(path.join(PD,'U5-MTDNA-Atlas-2026-12.pdf'), Buffer.from((await c.send('Page.printToPDF',{landscape:true,printBackground:true,scale:0.68})).data,'base64'));
  console.log('Poster Errors:', pe);

  b=ae;
  await c.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await c.send('Page.navigate',{url:`${BASE}/`});
  for(let i=0;i<40;i++){if(await c.ev('document.body&&document.body.dataset.atlasReady==="true"'))break;await sleep(250);}
  await sleep(500);
  fs.writeFileSync(path.join(PUB,'og.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1200,height:630,scale:1}})).data,'base64'));
  fs.writeFileSync(path.join(QA,'01-ltt.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  const fc = await c.ev(`({hitsImg:!!document.querySelector('footer img[src*="hits.sh"]'),links:document.querySelectorAll('.footer-right a:not(.hits-badge)').length,companions:document.querySelectorAll('.companion-card').length,varBack:document.getElementById('variant-search-results').textContent.includes('Back-mutation')})`);
  console.log('CHECKS:', fc);

  await c.ev(`document.getElementById('tab-phylo').click()`); await sleep(500);
  await c.ev(`document.getElementById('tree-sunburst').scrollIntoView({block:'center'})`); await sleep(300);
  fs.writeFileSync(path.join(QA,'02-tree.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.getElementById('tab-ancient').click()`);
  for(let i=0;i<30;i++){if(await c.ev('document.body.dataset.ancientReady==="true"'))break;await sleep(250);}
  await c.ev(`document.getElementById('anc-show-modern').click(); document.getElementById('ancient-map-chart').scrollIntoView({block:'center'})`); await sleep(500);
  fs.writeFileSync(path.join(QA,'03-ancient.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.getElementById('tab-geo').click()`); await sleep(400);
  await c.ev(`document.getElementById('u5-bias-chart').scrollIntoView({block:'center'})`); await sleep(300);
  fs.writeFileSync(path.join(QA,'04-geo.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.getElementById('tab-variants').click()`); await sleep(400);
  await c.ev(`document.getElementById('u5b1d-ladder').scrollIntoView({block:'center'})`); await sleep(300);
  fs.writeFileSync(path.join(QA,'05-variants.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.querySelector('footer').scrollIntoView({block:'end'})`); await sleep(500);
  fs.writeFileSync(path.join(QA,'06-footer.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.getElementById('tab-ltt').click(); window.scrollTo(0,0); document.getElementById('theme-toggle-btn').click()`); await sleep(350);
  fs.writeFileSync(path.join(QA,'07-dusk.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));

  await c.ev(`document.getElementById('theme-toggle-btn').click()`);
  await c.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true}); await sleep(450);
  const ov = await c.ev(`Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth)`);
  fs.writeFileSync(path.join(QA,'08-mobile.png'), Buffer.from((await c.send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  console.log(`Mobile 390px overflow: ${ov}px | App errors:`, ae);

  c.ws.close(); proc.kill();
  try { fs.rmSync(prof, {recursive:true,force:true}); } catch {}
  if (pe.length || ae.length || ov > 2 || !fc.hitsImg || fc.companions !== 4 || !fc.varBack) process.exit(1);
}
main().catch(e=>{console.error(e);process.exit(1);});
"""
    env = os.environ.copy()
    env.update({"CHROME_BIN": chrome, "SITE_PORT": str(port), "QA_DIR": QA_DIR, "POSTER_DIR": POSTER_DIR, "PUBLIC_DIR": os.path.join(ROOT, "public")})
    with tempfile.NamedTemporaryFile("w", suffix=".cjs", delete=False) as tf:
        tf.write(js); sp = tf.name
    try:
        r = subprocess.run(["node", sp], env=env, text=True)
        if r.returncode != 0: raise SystemExit(r.returncode)
    finally:
        os.unlink(sp); httpd.shutdown()

if __name__ == "__main__":
    main()
