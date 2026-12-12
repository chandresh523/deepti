import * as http from "node:http";

/** Local test site served to the app during e2e runs (port 4567). */
let echoSeen = ""; let echoCount = 0;
export function createFixture() {
  return http.createServer((req, res) => {
  if (req.url.startsWith("/api/boom")) { res.writeHead(500, { "content-type": "application/json", "set-cookie": "s=1" }); return res.end('{"error":"kaboom"}'); }
  if (req.url === "/rec") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Rec</title><body><label>Nickname <input id=nick name=nickname></label><br><label>Password <input id=pw type=password name=password></label><br><label>Verification code <input id=otp name=otp autocomplete=one-time-code></label><br><button id=add onclick=\"window.n=(window.n||0)+1;document.getElementById('out').textContent='Added '+window.n+' for '+document.getElementById('nick').value\">Add item</button><p id=out>Nothing yet</p></body>");
  }
  if (req.url === "/api/echo") { echoSeen = String(req.headers["x-flow-token"] ?? ""); echoCount += 1; res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ ok: true, token: echoSeen })); }
  if (req.url === "/api/echo-seen") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ seen: echoSeen, count: echoCount })); }
  if (req.url === "/nocors") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("no cors header"); }
  if (req.url === "/bugs") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>Bugs</title><button>Report me</button><script>
fetch('/api/boom?token=abc123&q=1',{method:'POST',headers:{authorization:'Bearer sekret-token','x-trace':'ok','content-type':'application/json'},body:JSON.stringify({password:'hunter2',name:'ann'})});
fetch('http://127.0.0.1:4567/nocors');
fetch('http://localhost:1/refused').catch(()=>{});
for(let i=0;i<3;i++)console.error('Widget exploded');console.warn('deprecated thing');</script>`);
  }
  if (req.url === "/missing.json") { res.writeHead(404); return res.end("no"); }
  if (req.url === "/popup-child") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Child</title><script>window.opener.postMessage('signed-in','*');setTimeout(()=>window.close(),50)</script>");
  }
  if (req.url === "/popup-parent") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Parent</title><button onclick=\"window.w=window.open('/popup-child','p','width=420,height=520');if(!window.w)document.title='popup-null'\">go</button><script>addEventListener('message',e=>{if(e.data==='signed-in')document.title='got-signin'})</script>");
  }
  if (req.url === "/adpage") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Ads</title><body><p id=real>Real article text that must stay</p><div class=ad-slot>SPONSORED</div><a id=float href=# style='position:fixed;right:10px;bottom:10px;width:300px;height:250px;display:block'><img src='http://adhost.test:4567/banner.png' width=300 height=250></a><button id=pop onclick=\"var w=window.open('http://adhost.test:4567/ad','_blank','width=400,height=300');document.title=w?'popup-open':'popup-null'\">pop</button></body>");
  }
  if (req.url === "/setcookie") {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "sid=abc123; Path=/" });
    return res.end("<!doctype html><title>Cookie set</title>");
  }
  if (req.url === "/whoami") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>${(req.headers.cookie ?? "").includes("sid=abc123") ? "cookie-shared" : "cookie-missing"}</title>${req.headers["user-agent"]}`);
  }
  if (req.url === "/themed") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Themed</title><body style='background:#fff;color:#222;font-family:Georgia'><p>Hello</p><a href='/x'>link</a><button style='background:#0a66c2;color:#fff'>Go</button><img alt='px' src='data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='></body>");
  }
  if (req.url === "/canvas") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Canvas</title><body style='margin:0'><canvas id=c width=400 height=300 style='background:#222;display:block'></canvas><script>const c=document.getElementById('c');let t=0,sx=0;c.onmousedown=e=>{t=Date.now();sx=e.offsetX};c.onmouseup=e=>{document.title='drag:'+sx+'>'+e.offsetX+':'+(Date.now()-t>=300?'held':'quick')};c.onclick=e=>{if(Math.abs(e.offsetX-sx)<3)document.title='click:'+e.offsetX+','+e.offsetY}</script></body>");
  }
  if (req.url === "/lichess") {
    res.writeHead(200, { "content-type": "text/html" });
    const mk = (cls, c, r) => `<piece class='${cls}' style='position:absolute;width:50px;height:50px;transform:translate(${c * 50}px,${r * 50}px)'></piece>`;
    return res.end(`<!doctype html><title>Chess</title><body style='margin:0'><div class='cg-wrap orientation-black' style='width:400px;height:400px;position:relative'><cg-board style='display:block;position:relative;width:400px;height:400px' onclick='var r=this.getBoundingClientRect();document.title=Math.floor((event.clientX-r.x)/50)+","+Math.floor((event.clientY-r.y)/50)'>${mk("white king", 3, 0)}${mk("black king", 4, 7)}${mk("white rook", 7, 0)}</cg-board></div></body>`);
  }
  if (req.url === "/swatch") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Swatch</title><body style='margin:0;height:3000px'><button style='display:block;width:200px;height:100px;background:#f00;border:0;margin:1500px 0 0 40px'>Red swatch</button></body>");
  }
  if (req.url === "/heavy") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>Heavy</title><body style='margin:0'>
<div id=glow style='width:100px;height:60px;box-shadow:0 0 10px red,0 0 20px blue,0 0 60px green'></div>
<div class=panel style='width:80px;height:40px;filter:blur(2px)'></div>
<div id=big style='display:flex;flex-wrap:wrap'>${"<span>x</span>".repeat(220)}</div>
<div id=spinner style='width:60px;height:60px;will-change:transform'></div>
<div id=content style='height:500px'>content</div>
<script>setInterval(()=>{document.getElementById('spinner').style.background='hsl('+(Date.now()/5%360)+',80%,50%)'},16);
setTimeout(()=>{const b=document.createElement('div');b.style.height='300px';b.textContent='late banner';document.body.insertBefore(b,document.getElementById('content'))},200)</script></body>`);
  }
  if (req.url === "/form") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Form</title><body style='height:4000px'><input id=q aria-label='Search box' oninput=\"document.title='typed:'+this.value\" onkeydown=\"if(event.key==='Enter')document.title+='|enter'\"><input type=password aria-label='Secret'><button>Go</button><script>addEventListener('scroll',()=>{document.body.dataset.s=scrollY})</script></body>");
  }
  if (req.url === "/leak") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<!doctype html><title>Leak</title><script>window.keep=[];for(let i=0;i<10;i++)window.keep.push(Array.from({length:1e6},Math.random))</script>");
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Fixture</title><h1>Fixture App</h1>
  <input id=name placeholder="Your name"><button id=save onclick="document.title='Saved'">Save</button>
  <button id=del onclick="document.title='Deleted'">Delete account</button>
  <a href="/other" target="_blank">popup</a>
  <script>console.error("boom from fixture");fetch("/missing.json").catch(()=>{});
  setTimeout(()=>{throw new Error("uncaught fixture")},50)</script>`);
}).listen(4567, "127.0.0.1");
}
