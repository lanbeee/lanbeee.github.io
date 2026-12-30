// In-memory share relay for tests. It mirrors the parts of the Worker contract
// the app relies on (revisions, conflicts, per-device delivery, roles) and
// never opens an envelope: a test that needs plaintext asks the page.
const json = (route,status,body)=>route.answer ? route.answer(status,body) : route.fulfill({
  status,contentType:'application/json',
  headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'},
  body:JSON.stringify(body)
});

function createShareRelay(){
  const agendas = new Map(), families = new Map(), pairings = new Map();
  const relay = {
    // live: whether a device may keep a connection open. opened, messages and
    // rings count what the real relay would bill, or not.
    agendas,families,pairings,offline:false,requests:[],live:true,opened:0,plain:0,messages:0,pings:0,rings:0,sockets:new Set(),
    addAgendaDevice(feedId,credential,pairingId){ agendas.get(feedId).sessions.set(credential,pairingId); },
    async attach(context){
      await context.route(/habits-share[^/]*\.workers\.dev/,route=>handle(route));
      await context.routeWebSocket(/habits-share[^/]*\.workers\.dev/,ws=>connect(ws));
    },
    // For something that is not a page: {request(), answer(status, body), abort()}.
    handle:route=>handle(route),
    // The internet goes away for everybody.
    cut(){ for(const seat of [...relay.sockets]) seat.end(1012); }
  };
  const hashOf = value=>require('crypto').createHash('sha256').update(value).digest('hex');
  function seatOf(base,credential){
    const parts = base.split('/').filter(Boolean);
    if(parts[1] === 'families'){ const hub = families.get(parts[2]), device = hub && hub.devices.get(hashOf(credential)); return device && {device:device.id,group:device.role}; }
    const feed = agendas.get(parts[2]), pairingId = feed && (feed.sessions.get(credential) || (feed.hashes || {})[hashOf(credential)]);
    return feed && (credential === feed.owner ? {device:'owner',group:'owner'} : pairingId && {device:pairingId,group:'viewer'});
  }
  function connect(ws){
    const base = new URL(ws.url()).pathname.replace(/\/live$/,''), credential = String([].concat(ws.protocols ? ws.protocols() : [])[1] || '');
    const found = !relay.offline && relay.live && seatOf(base,credential);
    if(!found){ void ws.close({code:1011}); return; }
    relay.opened += 1;
    const seat = {base,...found,ring(message){ relay.rings += 1; ws.send(JSON.stringify(message || {ring:1})); },end(code){ relay.sockets.delete(seat); void ws.close({code}); }};
    relay.sockets.add(seat);
    ws.onClose(()=>relay.sockets.delete(seat));
    ws.onMessage(raw=>{
      if(raw === 'ping'){ relay.pings += 1; return ws.send('pong'); }
      relay.messages += 1;
      const ask = JSON.parse(raw), answers = [];
      for(const one of ask.all || [ask]){
        const url = new URL(one.p,'https://relay.invalid');
        void handle({request:()=>({url:()=>url.href,method:()=>one.m,headers:()=>({authorization:`Bearer ${one.c}`}),postData:()=>JSON.stringify(one.b || {})}),
          abort:()=>seat.end(1012),answer:(status,body)=>answers.push({s:status,b:body})});
      }
      if(answers.length) ws.send(JSON.stringify(ask.all ? {n:ask.n,all:answers} : {n:ask.n,...answers[0]}));
    });
  }
  function ring(base,by,group,body){ for(const seat of relay.sockets) if(seat.base === base && seat.device !== by && (!group || seat.group === group)) seat.ring(body && {ring:1,body}); }
  function drop(base,device){ for(const seat of [...relay.sockets]) if(seat.base === base && (!device || seat.device === device)) seat.end(4001); }
  async function handle(route){
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if(relay.offline) return route.abort('internetdisconnected');
    if(method === 'OPTIONS') return json(route,204,{});
    const credential = String(request.headers().authorization || '').replace(/^Bearer /,'');
    let body = {};
    try{ body = JSON.parse(request.postData() || '{}'); }catch(_){ }
    relay.requests.push(`${method} ${url.pathname}`);
    if(!route.answer) relay.plain += 1;
    const parts = url.pathname.split('/').filter(Boolean);
    if(parts[1] === 'agendas') return agenda(route,method,parts,credential,body,url);
    if(parts[1] === 'agenda-pairings') return pairing(route,method,parts,credential,body);
    if(parts[1] === 'families') return family(route,method,parts,credential,body);
    return json(route,404,{error:'not_found'});
  }

  function agenda(route,method,parts,credential,body,url){
    if(parts.length === 2){
      agendas.set(body.id,{owner:body.ownerCredential,sessions:new Map(),revision:0,snapshot:null,replica:null,queue:new Map(),receipts:new Set()});
      return json(route,201,{id:body.id,revision:0,status:'active'});
    }
    const feed = agendas.get(parts[2]);
    if(!feed) return json(route,404,{error:'not_found'});
    const owner = credential === feed.owner, pairingId = feed.sessions.get(credential);
    if(!owner && !pairingId) return json(route,401,{error:'reauth_required'});
    const consumer = owner ? 'owner' : pairingId, action = parts[3] || '';
    if(!action && method === 'GET'){
      const queued = [...feed.queue.values()].filter(item=>item.targets.has(consumer)).map(item=>item.record);
      const isDefinition = record=>record.envelope.recordKind === 'agenda_definition';
      return json(route,200,{
        id:parts[2],status:'active',revision:feed.revision,snapshot:feed.snapshot,
        ...(url.searchParams.get('library') === '1' ? {replica:feed.replica} : {}),
        pairingId:pairingId || null,sessionExpiresAt:Date.now() + 86400000,
        sessions:owner ? [...feed.sessions.values()].map(id=>({pairingId:id})) : undefined,
        completions:queued.filter(record=>!isDefinition(record)).slice(0,100),
        definitions:queued.filter(isDefinition).slice(0,100)
      });
    }
    if(!action && method === 'PUT'){
      if(Number(body.expectedRevision) !== feed.revision) return json(route,409,{error:'conflict'});
      if(!owner && body.replica) return json(route,403,{error:'forbidden'});
      feed.revision += 1; feed.snapshot = body.snapshot;
      if(owner){ feed.replica = body.replica || null; ring(`/v1/agendas/${parts[2]}`,'owner','',{revision:feed.revision,snapshot:feed.snapshot,replica:feed.replica}); }
      return json(route,200,{id:parts[2],status:'active',revision:feed.revision});
    }
    if(!action && method === 'DELETE'){ agendas.delete(parts[2]); drop(`/v1/agendas/${parts[2]}`); return json(route,200,{}); }
    if((action === 'completions' || action === 'definitions') && method === 'POST'){
      const envelope = body.completion || body.definition, id = envelope.operationId;
      if(!feed.receipts.has(id)){
        if(envelope.revision !== feed.revision) return json(route,409,{error:'stale_snapshot'});
        feed.receipts.add(id);
        const targets = new Set(['owner',...feed.sessions.values()]); targets.delete(consumer);
        const record = {envelope,createdAt:Date.now()}, definition = action === 'definitions';
        feed.queue.set(id,{targets,record});
        ring(`/v1/agendas/${parts[2]}`,consumer,definition ? 'owner' : '',{completions:definition ? [] : [record],definitions:definition ? [record] : []});
      }
      return json(route,201,{operationId:id});
    }
    if(action === 'completion-acks'){
      for(const id of body.operationIds || []) feed.queue.get(id)?.targets.delete(consumer);
      for(const [id,item] of feed.queue) if(!item.targets.size) feed.queue.delete(id);
      return json(route,200,{acknowledged:1});
    }
    if(action === 'display-access' && method === 'DELETE'){
      for(const [key,id] of feed.sessions) if(id === (owner ? body.pairingId : pairingId)) feed.sessions.delete(key);
      drop(`/v1/agendas/${parts[2]}`,owner ? body.pairingId : pairingId);
      return json(route,200,{});
    }
    return json(route,200,{});
  }

  function pairing(route,method,parts,credential,body){
    if(parts.length === 2){
      pairings.set(body.pairingId,{...body,expiresAt:Date.now() + 120000,state:'pending'});
      return json(route,201,{pairingId:body.pairingId,expiresAt:Date.now() + 120000});
    }
    const item = pairings.get(parts[2]), action = parts[3] || '';
    if(!item) return json(route,410,{error:'pairing_unavailable'});
    if(!action) return json(route,200,{pairingId:parts[2],displayPublicKey:item.displayPublicKey,confirmationProof:item.confirmationProof,protocolVersion:item.protocolVersion,expiresAt:item.expiresAt});
    if(action === 'approve'){
      Object.assign(item,{state:'approved',feedId:body.feedId,transfer:body.transfer,familyRole:body.familyRole});
      const hub = families.get(body.feedId), feed = agendas.get(body.feedId);
      if(hub) hub.devices.set(item.deviceCredentialHash,{id:parts[2],role:body.familyRole,createdAt:Date.now(),lastSeenAt:Date.now()});
      else if(feed) feed.hashes = {...(feed.hashes || {}),[item.deviceCredentialHash]:parts[2]};
      ring(`/v1/${hub ? 'families' : 'agendas'}/${body.feedId}`,parts[2]);
      return json(route,200,{approved:true,sessionExpiresAt:Date.now() + 86400000});
    }
    if(action === 'status') return json(route,item.state === 'approved' ? 200 : 202,{
      state:item.state,feedId:item.feedId,transfer:item.transfer,sessionExpiresAt:Date.now() + 86400000
    });
    return json(route,200,{});
  }

  function put(hub,device,body,now){
    const current = hub.records.get(body.id), revision = current ? current.revision : 0, no = status=>({status,revision});
    if(!['item','plan','mark','self','desk'].includes(body.scope) || !/^[0-9a-f]{32}$/.test(body.id)) return no(400);
    if(!(device.role === 'display' ? ['mark','desk'] : ['item','plan','mark','self']).includes(body.scope)) return no(403);
    if(current && ['plan','self'].includes(current.scope) && current.writer !== device.id) return no(403);
    if(Number(body.expectedRevision) !== revision) return no(409);
    if(!current && body.deleted) return no(404);
    hub.seq += 1;
    hub.records.set(body.id,{id:body.id,scope:body.scope,writer:device.id,revision:revision + 1,seq:hub.seq,updatedAt:now,deleted:Boolean(body.deleted),record:body.deleted ? null : body.record});
    return {status:200,revision:revision + 1};
  }
  function family(route,method,parts,credential,body){
    const hash = require('crypto').createHash('sha256').update(credential).digest('hex');
    if(parts.length === 2){
      const own = require('crypto').createHash('sha256').update(body.credential).digest('hex');
      families.set(body.id,{seq:0,records:new Map(),devices:new Map([[own,{id:body.principalId,role:'member',createdAt:Date.now(),lastSeenAt:Date.now()}]])});
      return json(route,201,{id:body.id});
    }
    const hub = families.get(parts[2]), device = hub && hub.devices.get(hash);
    if(!hub) return json(route,404,{error:'not_found'});
    if(!device) return json(route,401,{error:'unauthorized'});
    if(parts[3] === 'sync' && method === 'POST'){
      // One time for all of it, as the relay does: the answer tells when it was stored.
      const after = Number(body.after) || 0, before = hub.seq, now = Date.now();
      const results = (body.records || []).map(record=>({id:record.id,...put(hub,device,record,now)}));
      if(hub.seq > before) for(const seat of relay.sockets) if(seat.base === `/v1/families/${parts[2]}` && seat.device !== device.id)
        seat.ring({ring:1,from:before,seq:hub.seq,records:[...hub.records.values()].filter(row=>row.seq > before && (row.scope !== 'self' || seat.group === 'display')).sort((a,b)=>a.seq - b.seq)});
      const rows = [...hub.records.values()].filter(row=>row.seq > after && (row.scope !== 'self' || row.writer === device.id || device.role === 'display')).sort((a,b)=>a.seq - b.seq);
      const page = rows.slice(0,200), more = rows.length > 200;
      return json(route,200,{seq:more ? page[page.length - 1].seq : hub.seq,more,reset:after > hub.seq,now,results,role:device.role,deviceId:device.id,
        devices:device.role === 'member' ? [...hub.devices.values()] : [],records:page.filter(row=>row.seq <= before)});
    }
    if(parts[3] === 'devices' && method === 'DELETE'){
      for(const [key,item] of hub.devices) if(item.id === parts[4]) hub.devices.delete(key);
      if(![...hub.devices.values()].some(item=>item.role === 'member')) families.delete(parts[2]);
      drop(`/v1/families/${parts[2]}`,families.has(parts[2]) ? parts[4] : '');
      ring(`/v1/families/${parts[2]}`,device.id);
      return json(route,200,{removed:true});
    }
    return json(route,405,{error:'method_not_allowed'});
  }
  return relay;
}

module.exports = {createShareRelay};
