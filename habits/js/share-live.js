// One connection stays open while this page is on screen, instead of asking the
// relay every minute whether something changed. Waiting costs nothing: the relay
// says so, or what it is, the moment another device has sent something. Requests to that
// family or linked pair travel over it too. Where a connection cannot be made,
// everything still works with ordinary requests, only asked for less often.

const SHARE_LIVE_PROTOCOL = 'tings.live.v1';
const SHARE_LIVE_HIDDEN_MS = 30 * 1000;
const SHARE_LIVE_OPEN_MS = 5 * 1000;
const SHARE_LIVE_PING_MS = 9 * 60 * 1000;
const SHARE_LIVE_MAX_TEXT = 900 * 1000;
const SHARE_LIVE_BATCH = 50;
const SHARE_PACE_KEY = 'tings_sync_pace_v1';
const SHARE_EVERY_MS = 3 * 60 * 1000;
const SHARE_LOOK_MAX_MS = 10 * 60 * 1000;
const _shareLive = {};

// base: "/v1/families/<id>" or "/v1/agendas/<id>". ring(kind, message): 'ring' for
// news from the relay, 'open' when there may have been some, 'closed' when removed.
// Opening one is what costs, so a phone taken out again waits for this call.
function shareLiveStart(base,credential,ring){
  if(typeof WebSocket !== 'function' || typeof shareConfigured !== 'function' || !shareConfigured() || !credential) return;
  let live = _shareLive[base];
  if(live && live.credential === credential){
    live.ring = ring;
    if(live.rest){ live.rest = false; live.fails = 0; shareLiveOpen(live); }
    return;
  }
  if(live) shareLiveStop(base);
  live = _shareLive[base] = {base,credential,ring,ws:null,open:false,wait:null,asks:new Map(),calls:[],heard:0,n:0,fails:0,since:0,pinged:false,retry:null};
  shareLiveOpen(live);
}
function shareLiveStop(base){
  const live = _shareLive[base];
  if(!live) return;
  delete _shareLive[base];
  clearTimeout(live.retry);
  shareLiveClose(live);
}
function shareLiveUp(base){ return Boolean(_shareLive[base] && _shareLive[base].open); }
function shareLiveKnown(live){ return _shareLive[live.base] === live; }

function shareLiveOpen(live){
  clearTimeout(live.retry);
  live.retry = null;
  if(live.ws || !shareLiveKnown(live) || document.hidden || navigator.onLine === false) return;
  let ws;
  try{ ws = new WebSocket(`${shareWorkerBaseUrl().replace(/^http/,'ws')}${live.base}/live`,[SHARE_LIVE_PROTOCOL,live.credential]); }
  catch(_){ live.fails = 9; shareLiveAgain(live); return; }
  live.ws = ws;
  let settle;
  live.wait = new Promise(resolve=>{ settle = resolve; });
  const limit = setTimeout(()=>shareLiveClose(live,ws),SHARE_LIVE_OPEN_MS);
  const ended = code=>{
    clearTimeout(limit);
    if(live.ws !== ws) return;
    const lasted = live.open ? Date.now() - live.since : 0;
    live.ws = null; live.open = false; live.wait = null;
    settle(false);
    for(const ask of [...live.asks.values()]) ask.lost();
    if(!shareLiveKnown(live)) return;
    // Taken off the family or pair: an ordinary request finds out and says so.
    if(code === 4001){ live.fails = 9; live.ring('closed'); }
    // A network that cuts it every few minutes must not mean connecting all day.
    live.fails = lasted > 10 * 60 * 1000 ? 0 : live.fails + 1;
    shareLiveAgain(live);
  };
  live.ended = ended;
  ws.onopen = ()=>{
    clearTimeout(limit);
    if(live.ws !== ws) return;
    const again = live.since > 0;
    live.open = true; live.since = Date.now(); live.pinged = false;
    settle(true);
    // Something may have changed while there was no connection.
    if(again || live.missed) live.ring('open');
    live.missed = false;
  };
  ws.onmessage = event=>{
    if(live.ws !== ws) return;
    live.pinged = false;
    if(event.data === 'pong') return;
    let message = null;
    try{ message = JSON.parse(event.data); }catch(_){ return; }
    if(message.ring){ live.ring('ring',message); return; }
    const ask = live.asks.get(message.n);
    if(ask) ask.done(message);
  };
  ws.onclose = event=>ended(event.code);
  ws.onerror = ()=>{ /* A close always follows. */ };
}
function shareLiveAgain(live){
  if(live.retry || live.rest || document.hidden || !shareLiveKnown(live)) return;
  // 2, 4, 8 seconds… up to about ten minutes, never all devices at once.
  const wait = Math.min(10 * 60 * 1000,2000 * Math.pow(2,Math.max(0,live.fails - 1))) * (.6 + Math.random() * .8);
  live.missed = true;
  live.retry = setTimeout(()=>{ live.retry = null; shareLiveOpen(live); },wait);
}
// A dead connection may take minutes to say so; what waits on it must not.
function shareLiveClose(live,ws = live.ws){
  if(!ws) return;
  const ended = live.ws === ws ? live.ended : null;
  try{ ws.close(); }catch(_){ }
  if(ended) ended(0);
}

// Answers like a request would, or null when an ordinary request should be made.
// What is asked at the same moment travels in one message: messages are what
// counts, not how much is in them.
async function shareLiveCall(path,opts){
  const live = _shareLive[Object.keys(_shareLive).find(base=>path === base || path.startsWith(base + '/') || path.startsWith(base + '?'))];
  if(!live || !live.ws) return null;
  if(!live.open && !(live.wait && await live.wait)) return null;
  const method = opts.method || 'GET';
  const text = JSON.stringify({m:method,p:path,c:opts.credential,b:opts.body == null ? undefined : opts.body,r:opts.ifMatch == null ? undefined : opts.ifMatch});
  if(text.length > SHARE_LIVE_MAX_TEXT) return null;
  return new Promise((resolve,reject)=>{
    // Reading or removing again is harmless. Another change may have arrived, so
    // the caller, who knows how to check, decides.
    const call = {text,resolve,timeoutMs:opts.timeoutMs || 15 * 1000,lost:()=>method === 'GET' || method === 'DELETE' ? resolve(null) : reject(new TypeError('share_connection_lost'))};
    if(live.calls.push(call) === 1) setTimeout(()=>shareLiveSend(live),0);
  });
}
function shareLiveSend(live){
  const calls = live.calls.splice(0), ws = live.ws;
  while(calls.length){
    const part = [];
    let size = 0;
    while(calls.length && part.length < SHARE_LIVE_BATCH && (!part.length || size + calls[0].text.length <= SHARE_LIVE_MAX_TEXT)){ size += calls[0].text.length; part.push(calls.shift()); }
    const lost = ()=>{ live.asks.delete(n); clearTimeout(limit); for(const call of part) call.lost(); };
    const n = ++live.n, limit = setTimeout(()=>shareLiveClose(live,ws),Math.max(...part.map(call=>call.timeoutMs)));
    live.asks.set(n,{lost,done:message=>{
      live.asks.delete(n);
      clearTimeout(limit);
      const answers = message.all || [message];
      part.forEach((call,at)=>{ const answer = answers[at]; if(answer) call.resolve({status:answer.s,body:answer.b}); else call.lost(); });
    }});
    if(!ws || live.ws !== ws || !live.open){ lost(); continue; }
    try{ ws.send(part.length > 1 ? `{"n":${n},"all":[${part.map(call=>call.text).join(',')}]}` : `{"n":${n},${part[0].text.slice(1)}`); }
    catch(_){ lost(); }
  }
}

// When this device last asked its family or linked pair, and last had or heard
// something new. Kept, so starting the app again is not a reason to ask again.
function sharePace(base,note){
  let all = {};
  try{ all = JSON.parse(localStorage.getItem(SHARE_PACE_KEY) || '{}') || {}; }catch(_){ }
  if(!note) return all[base] || {};
  // Only the ones still in use.
  const next = {[base]:Object.assign({},all[base],note)};
  try{ localStorage.setItem(SHARE_PACE_KEY,JSON.stringify(next)); }catch(_){ }
  return next[base];
}
// Looking again: after three minutes when things are happening, up to ten when not.
function sharePaceDue(base,asked = 0){
  const now = Date.now(), pace = sharePace(base), since = now - Math.max(asked,pace.asked || 0), quiet = Math.max(0,now - (pace.news || 0)) / 4;
  return since < 0 || since >= Math.min(SHARE_LOOK_MAX_MS,Math.max(SHARE_EVERY_MS,quiet)) - 5000;
}
// Everything since the connection opened has been heard, so there is nothing to ask.
function shareLiveHeard(base,mark){
  const live = _shareLive[base];
  if(!live || !live.open) return false;
  if(mark !== undefined) live.heard = mark ? live.since : 0;
  return live.heard === live.since;
}

if(typeof document !== 'undefined'){
  let hiddenAt = 0, rest = null;
  const each = act=>{ for(const base of Object.keys(_shareLive)) act(_shareLive[base]); };
  document.addEventListener('visibilitychange',()=>{
    clearTimeout(rest);
    if(document.hidden){
      hiddenAt = Date.now();
      // Switching to another app for a moment keeps it.
      rest = setTimeout(()=>each(live=>{ live.rest = true; shareLiveClose(live); }),SHARE_LIVE_HIDDEN_MS);
      return;
    }
    // A phone that slept may still believe an old connection works.
    if(hiddenAt && Date.now() - hiddenAt > SHARE_LIVE_HIDDEN_MS) each(live=>{ live.rest = true; shareLiveClose(live); });
    each(live=>{ if(!live.rest){ live.fails = 0; shareLiveOpen(live); } });
  });
  window.addEventListener('online',()=>each(live=>{ if(!live.rest){ live.fails = 0; shareLiveOpen(live); } }));
  window.addEventListener('offline',()=>each(live=>shareLiveClose(live)));
  setInterval(()=>each(live=>{
    if(!live.open) return;
    // No word since the last time: it is gone, and only this side does not know.
    if(live.pinged){ shareLiveClose(live); return; }
    live.pinged = true;
    try{ live.ws.send('ping'); }catch(_){ }
  }),SHARE_LIVE_PING_MS);
}
