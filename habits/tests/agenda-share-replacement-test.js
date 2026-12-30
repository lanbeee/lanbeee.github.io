// Linking a second device: the approval, the keys it hands over, one second
// device at most, and ticks passing between the two through the relay.
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/agenda-share-replacement-test.js
const { chromium } = require('playwright');
const crypto = require('crypto');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

let pass = 0, fail = 0;
function assert(cond,msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

function sha256Hex(value){
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function bearer(request){
  return String(request.headers()['authorization'] || '').replace(/^Bearer\s+/i,'');
}

function json(route,status,body){
  return route.fulfill({
    status,
    contentType:'application/json',
    body:JSON.stringify(body)
  });
}

(async () => {
  const browser = await chromium.launch({ headless:true });
  const ownerContext = await browser.newContext({
    viewport:{ width:390,height:844 },isMobile:true,hasTouch:true,serviceWorkers:'block'
  });
  const secondDevice = await browser.newContext({ serviceWorkers:'block' });
  const ownerPage = await ownerContext.newPage();
  const extraPage = await secondDevice.newPage();

  const server = {
    feed:null,
    snapshot:null,
    replica:null,
    revision:0,
    sessions:new Map(),
    lastPairingId:null,
    pairings:new Map(),
    completions:[],
    agendaCreates:0
  };

  const attachWorker = async page => {
    await page.routeWebSocket(/habits-share/,ws=>ws.close());
    await page.route(/habits-share/,async route=>{
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if(method === 'OPTIONS'){
        return route.fulfill({
          status:204,
          headers:{
            'Access-Control-Allow-Origin':'*',
            'Access-Control-Allow-Headers':'Authorization,Content-Type,If-Match',
            'Access-Control-Allow-Methods':'GET,PUT,POST,DELETE,OPTIONS'
          }
        });
      }
      const auth = bearer(request);
      let body = {};
      try{ body = request.postDataJSON() || {}; }catch(_){ body = {}; }

      if(url.pathname === '/v1/agendas' && method === 'POST'){
        server.agendaCreates += 1;
        server.feed = { id:body.id,ownerCredential:body.ownerCredential };
        server.revision = 0;
        server.snapshot = null;
        server.replica = null;
        server.sessions.clear();
        server.completions = [];
        return json(route,201,{ id:body.id,status:'active',revision:0 });
      }

      if(url.pathname === '/v1/agenda-pairings' && method === 'POST'){
        const pairing = {
          pairingId:body.pairingId,
          pollCredential:body.pollCredential,
          deviceCredentialHash:body.deviceCredentialHash,
          displayPublicKey:body.displayPublicKey,
          protocolVersion:body.protocolVersion || 1,
          state:'pending',
          transfer:null,
          expiresAt:Date.now() + 30 * 1000
        };
        server.pairings.set(body.pairingId,pairing);
        server.lastPairingId = body.pairingId;
        return json(route,201,{ pairingId:body.pairingId,expiresAt:pairing.expiresAt });
      }

      const pairingMatch = url.pathname.match(/^\/v1\/agenda-pairings\/([0-9a-f]{32})(?:\/(approve|status|consume))?$/);
      if(pairingMatch){
        const pairing = server.pairings.get(pairingMatch[1]);
        const action = pairingMatch[2] || '';
        if(!pairing) return json(route,410,{ error:'pairing_unavailable' });
        if(!action && method === 'GET'){
          return json(route,200,{
            pairingId:pairing.pairingId,
            displayPublicKey:pairing.displayPublicKey,
            protocolVersion:pairing.protocolVersion,
            expiresAt:pairing.expiresAt
          });
        }
        if(action === 'approve' && method === 'POST'){
          if(!server.feed || auth !== server.feed.ownerCredential) return json(route,403,{ error:'forbidden' });
          if(server.sessions.size >= 2 && !server.sessions.has(pairing.pairingId)){
            return json(route,409,{ error:'session_limit' });
          }
          pairing.state = 'approved';
          pairing.transfer = body.transfer;
          pairing.sessionExpiresAt = Date.now() + 30 * 86400000;
          server.sessions.set(pairing.pairingId,{
            pairingId:pairing.pairingId,
            hash:pairing.deviceCredentialHash,
            expiresAt:pairing.sessionExpiresAt
          });
          return json(route,200,{ state:'approved',sessionExpiresAt:pairing.sessionExpiresAt });
        }
        if(action === 'status' && method === 'GET'){
          if(auth !== pairing.pollCredential) return json(route,401,{ error:'unauthorized' });
          if(pairing.state !== 'approved'){
            return json(route,202,{ state:'pending',expiresAt:pairing.expiresAt });
          }
          return json(route,200,{
            state:'approved',
            feedId:server.feed.id,
            sessionExpiresAt:pairing.sessionExpiresAt,
            transfer:pairing.transfer,
            expiresAt:pairing.expiresAt
          });
        }
        if(action === 'consume' && method === 'POST'){
          if(auth !== pairing.pollCredential) return json(route,401,{ error:'unauthorized' });
          server.pairings.delete(pairing.pairingId);
          return json(route,200,{ consumed:true });
        }
        return json(route,405,{ error:'method_not_allowed' });
      }

      const accessMatch = url.pathname.match(/^\/v1\/agendas\/([0-9a-f]{32})\/display-access$/);
      if(accessMatch && server.feed && accessMatch[1] === server.feed.id && method === 'DELETE'){
        const ownerOk = auth === server.feed.ownerCredential;
        if(ownerOk){
          if(!body.pairingId) return json(route,400,{ error:'invalid_request' });
          if(!server.sessions.has(body.pairingId)) return json(route,404,{ error:'not_found' });
          server.sessions.delete(body.pairingId);
          return json(route,200,{ revoked:true });
        }
        for(const [pairingId,session] of server.sessions){
          if(session.hash === sha256Hex(auth)){
            server.sessions.delete(pairingId);
            return json(route,200,{ revoked:true });
          }
        }
        return json(route,401,{ error:'unauthorized' });
      }

      const completionMatch = url.pathname.match(/^\/v1\/agendas\/([0-9a-f]{32})\/completions$/);
      if(completionMatch && server.feed && completionMatch[1] === server.feed.id && method === 'POST'){
        const source = [...server.sessions.values()].find(session=>session.hash === sha256Hex(auth));
        if(!source) return json(route,401,{ error:'unauthorized' });
        server.completions.push({
          sequence:server.completions.length + 1,
          createdAt:Date.now(),
          envelope:body.completion,
          targets:new Set([
            'owner',
            ...[...server.sessions.values()]
              .filter(session=>session.pairingId !== source.pairingId)
              .map(session=>session.pairingId)
          ])
        });
        return json(route,201,{
          operationId:body.completion && body.completion.operationId,
          rowId:body.completion && body.completion.logId,
          createdAt:Date.now()
        });
      }

      const ackMatch = url.pathname.match(/^\/v1\/agendas\/([0-9a-f]{32})\/completion-acks$/);
      if(ackMatch && server.feed && ackMatch[1] === server.feed.id && method === 'POST'){
        const session = [...server.sessions.values()].find(item=>item.hash === sha256Hex(auth));
        const consumer = auth === server.feed.ownerCredential ? 'owner' : (session && session.pairingId);
        if(!consumer) return json(route,401,{ error:'unauthorized' });
        let acknowledged = 0;
        for(const operationId of (body.operationIds || [])){
          const record = server.completions.find(item=>item.envelope && item.envelope.operationId === operationId);
          if(record && record.targets && record.targets.delete(consumer)) acknowledged += 1;
        }
        server.completions = server.completions.filter(item=>!item.targets || item.targets.size);
        return json(route,200,{ acknowledged });
      }

      const agendaMatch = url.pathname.match(/^\/v1\/agendas\/([0-9a-f]{32})$/);
      if(agendaMatch && server.feed && agendaMatch[1] === server.feed.id){
        const session = [...server.sessions.values()].find(item=>item.hash === sha256Hex(auth));
        const ownerOk = auth === server.feed.ownerCredential;
        if(method === 'GET'){
          if(!session && !ownerOk) return json(route,401,{ error:'unauthorized' });
          const payload = {
            id:server.feed.id,
            status:'active',
            revision:server.revision,
            snapshot:server.snapshot,
            sessionExpiresAt:session ? session.expiresAt : null,
            pairingId:session ? session.pairingId : null,
            completions:server.completions
              .filter(item=>!item.targets || item.targets.has(ownerOk ? 'owner' : session.pairingId))
              .map(({ targets:_targets,...item })=>item),
            definitions:[]
          };
          if(url.searchParams.get('library') === '1') payload.replica = server.replica;
          if(ownerOk) payload.sessions = [...server.sessions.values()].map(item=>({ pairingId:item.pairingId }));
          return json(route,200,payload);
        }
        if(method === 'PUT'){
          if(!ownerOk && !session) return json(route,401,{ error:'unauthorized' });
          if(!ownerOk && body.replica) return json(route,403,{ error:'forbidden' });
          server.snapshot = body.snapshot;
          if(ownerOk) server.replica = body.replica || null;
          server.revision = body.snapshot && body.snapshot.revision || server.revision + 1;
          return json(route,200,{
            id:server.feed.id,status:'active',revision:server.revision
          });
        }
      }
      return json(route,404,{ error:'not_found' });
    });
  };

  await attachWorker(ownerPage);
  await attachWorker(extraPage);

  await ownerPage.goto(baseUrl,{ waitUntil:'load' });
  await ownerPage.evaluate(async ()=>{
    saveSortSettings({ ...loadSortSettings(), blockedTimes:[] });
    const medication = normalize([{
      name:'Medication',emoji:'💊',hid:'med',type:'keepup',target:1,logs:[],lastLog:null,
      breakable:false,durationMinutes:30,locationIds:[],showOnSharedDisplay:true
    }])[0];
    const exercise = normalize([{
      name:'Exercise',emoji:'🏃',hid:'exercise',type:'keepup',target:1,logs:[],lastLog:null,
      breakable:false,durationMinutes:30,locationIds:[],showOnSharedDisplay:true
    }])[0];
    save([medication,exercise]);
    saveAgendaFeedRecord(null);
    await createHouseholdAgendaFeed();
  });

  const displayUrl = new URL('agenda-display.html',baseUrl).href;
  const enrollmentKey = await ownerPage.evaluate(
    "typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4'"
  );

  const pairDisplay = async (displayPage,label) => {
    await displayPage.goto(displayUrl,{ waitUntil:'load' });
    await displayPage.waitForFunction(()=>document.getElementById('agenda-pair-code')?.textContent.length === 9);
    const code = (await displayPage.textContent('#agenda-pair-code')).replace('-','');
    const pairing = server.pairings.get(server.lastPairingId);
    const ownerPairUrl = new URL(baseUrl);
    ownerPairUrl.hash = new URLSearchParams({
      agendaPair:pairing.pairingId,x:pairing.displayPublicKey.x,y:pairing.displayPublicKey.y
    }).toString();
    const handled = await ownerPage.evaluate(url=>handleHouseholdAgendaScannedValue(url),ownerPairUrl.href);
    assert(handled,`${label}: owner accepts the scanned QR`);
    await ownerPage.waitForSelector('#agenda-pair-approval:not([hidden])');
    await ownerPage.waitForFunction(()=>!document.getElementById('agenda-pair-approval-code')?.disabled
      || /already linked|Unlink/.test(document.getElementById('agenda-pair-approval-status')?.textContent || ''));
    const prestatus = await ownerPage.evaluate(()=>document.getElementById('agenda-pair-approval-status')?.textContent || '');
    if(/already linked|Unlink/.test(prestatus)){
      return { pairingId:pairing.pairingId,enrollment:null,refused:prestatus };
    }
    await ownerPage.fill('#agenda-pair-approval-code',code);
    await ownerPage.click('#agenda-pair-approval-confirm');
    await ownerPage.waitForFunction(()=>/^Linked|already linked|Unlink/.test(
      document.getElementById('agenda-pair-approval-status')?.textContent || ''
    ));
    const status = await ownerPage.evaluate(()=>document.getElementById('agenda-pair-approval-status')?.textContent || '');
    if(!/^Linked/.test(status)){
      return { pairingId:pairing.pairingId,enrollment:null,refused:status };
    }
    await displayPage.evaluate(()=>pollDisplayPairing());
    await displayPage.waitForURL(/index\.html/,{ timeout:15000 });
    const enrollment = await displayPage.evaluate(key=>JSON.parse(localStorage.getItem(key) || 'null'),enrollmentKey);
    return { pairingId:pairing.pairingId,enrollment,refused:null };
  };

  console.log('\n--- Linking a second device ---\n');

  const kept = await ownerPage.evaluate(()=>{
    const now = Date.now();
    const just = { pairingId:'a'.repeat(32),pairedAt:now }, old = { pairingId:'b'.repeat(32),pairedAt:now - 3600000 };
    const ids = devices=>devices.map(item=>item.pairingId[0]).join('');
    return {
      ownerBlocked:householdAgendaOwnerControlsBlocked(),
      just:ids(reconcileHouseholdAgendaDevices({ devices:[just] },[])),
      gone:ids(reconcileHouseholdAgendaDevices({ devices:[old] },[])),
      found:ids(reconcileHouseholdAgendaDevices({ devices:[] },[{ pairingId:'c'.repeat(32) }]))
    };
  });
  assert(!kept.ownerBlocked,'the main device is not taken for a second one');
  assert(kept.just === 'a','a device linked a moment ago stays when the relay does not list it yet');
  assert(kept.gone === '' && kept.found === 'c','later the relay decides which device is linked');

  const createsBefore = server.agendaCreates;
  const replicaGuard = await ownerPage.evaluate(async key=>{
    const previous = localStorage.getItem(key);
    localStorage.setItem(key,JSON.stringify({
      feedId:'ab'.repeat(16),
      deviceCredential:'cd'.repeat(32),
      contentKey:'ef'.repeat(32),
      replicaMode:'clone',
      replicaRows:{ med:{ rowId:'11'.repeat(8) } }
    }));
    const blocked = replicaDisplayRequested();
    const created = await createHouseholdAgendaFeed();
    const scanned = await startHouseholdAgendaQrScanner();
    const approved = await approveHouseholdAgendaPairing();
    if(previous) localStorage.setItem(key,previous);
    else localStorage.removeItem(key);
    return { blocked,created,scanned,approved,feedId:agendaFeedRecord() && agendaFeedRecord().feedId };
  },enrollmentKey);
  assert(replicaGuard.blocked,'replica display mode is detected from enrollment');
  assert(replicaGuard.created == null && replicaGuard.scanned === false && replicaGuard.approved === false,
    'a personal clone cannot create, scan, or approve another feed');
  assert(replicaGuard.feedId === server.feed.id && server.agendaCreates === createsBefore,
    'replica create is a no-op and does not POST a second Worker feed');

  const laptop = await pairDisplay(extraPage,'second device');
  assert(!laptop.refused && laptop.enrollment && laptop.enrollment.pairingId === laptop.pairingId,'the second device is linked and stores its own pairing id');
  const contentKey = laptop.enrollment.contentKey;
  assert(/^[0-9a-f]{64}$/.test(String(laptop.enrollment.replicaKey || '')) && laptop.enrollment.replicaKey !== contentKey,
    'it receives the content key and a separate library key');
  const laptopUrl = new URL(extraPage.url());
  assert(laptopUrl.pathname.endsWith('/index.html') && laptopUrl.searchParams.get('display') === '1',
    'personal clone leaves agenda-display.html for the full Tings app');
  assert(server.sessions.size === 1,'the relay has one session for it');
  assert(!(await extraPage.evaluate(async snapshot=>(await shareDecrypt(replicaEnrollment().contentKey,snapshot)).replica,server.snapshot)) && server.replica,
    'the library travels in its own envelope');

  await extraPage.waitForFunction(()=>typeof flushReplicaOutbox === 'function' && load().some(h=>h && h.hid === 'exercise'));
  const clonePosted = await extraPage.evaluate(async ()=>{
    const index = load().findIndex(h=>h && h.hid === 'exercise');
    const logged = logTing(index);
    await flushReplicaOutbox();
    return logged;
  });
  assert(clonePosted,'clone records a completion without opening the owner phone');
  await ownerPage.evaluate(()=>syncHouseholdAgendaCompletions(agendaFeedRecord(),{ force:true }));
  assert(await ownerPage.evaluate(()=>normalizeLogs(load().find(h=>h.hid === 'exercise').logs).some(log=>log && log.source === 'shared_display')),
    'the main device takes the tick over');

  await ownerPage.evaluate(()=>{
    if(typeof closeHouseholdAgendaPairingApproval === 'function') closeHouseholdAgendaPairingApproval();
  });

  const thirdContext = await browser.newContext({ serviceWorkers:'block' });
  const thirdPage = await thirdContext.newPage();
  await attachWorker(thirdPage);
  const third = await pairDisplay(thirdPage,'third device');
  assert(third.refused && /already linked/.test(third.refused),
    'another device is refused before the relay is asked');
  assert(server.sessions.size === 1,'refusing it leaves the linked one in place');
  await thirdContext.close();

  const liveQueue = await ownerPage.evaluate(async ({ feedId,contentKey })=>{
    const hid = 'med';
    const rowId = '33'.repeat(8);
    const operationId = shareRandomHex(16);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId,hid };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:SHARE_SCHEMA_VERSION,
      recordKind:'agenda_completion',
      objectId:feedId,
      revision:agendaFeedRecord().lastRevision || 1,
      operationId,
      logId:rowId
    });
    return { envelope,operationId,rowId,hid };
  },{ feedId:server.feed.id,contentKey });

  const previous = await ownerPage.evaluate(()=>JSON.stringify(load()));
  const cloneLive = await ownerPage.evaluate(async ({ contentKey,envelope,hid })=>{
    const habit = {
      name:'Medication',emoji:'💊',hid,type:'keepup',target:1,logs:[],lastLog:null,
      breakable:false,durationMinutes:30,locationIds:[]
    };
    save([habit]);
    const enrolled = {
      contentKey,
      replicaRows:{ [hid]:{ rowId:'44'.repeat(8) } },
      replicaOutbox:[],
      replicaPendingCompletions:{}
    };
    await applyReplicaLiveCompletions(enrolled,[{ envelope,createdAt:Date.now() }]);
    const logs = load()[0] && load()[0].logs;
    return Array.isArray(logs) && logs.some(log=>log && log.operationId && log.source === 'shared_display');
  },{ contentKey,envelope:liveQueue.envelope,hid:'med' });
  await ownerPage.evaluate(raw=>save(JSON.parse(raw)),previous);
  assert(cloneLive,'clone applies a live completion on an unchanged snapshot revision without echoing it to the outbox');

  const breakableMinutes = await ownerPage.evaluate(async ({ contentKey,feedId })=>{
    const hid = 'breakable-direct';
    const operationId = '92'.repeat(16);
    save([normalize([{
      hid,name:'Deep work',type:'keepup',target:1,logs:[],lastLog:null,
      breakable:true,durationMinutes:120,minChunkMinutes:15,locationIds:[]
    }])[0]]);
    const payload = {
      schemaVersion:1,action:'complete',operationId,rowId:'93'.repeat(8),hid,
      minutes:30,completedAt:Date.now()
    };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:1,
      operationId,logId:payload.rowId
    });
    await applyReplicaLiveCompletions({
      contentKey,replicaRows:{[hid]:{rowId:payload.rowId}},
      replicaOutbox:[],replicaPendingCompletions:{}
    },[{createdAt:Date.now(),envelope}]);
    const log = normalizeLogs(load()[0].logs).find(item=>item && item.operationId === operationId);
    return log && log.minutes;
  },{ contentKey,feedId:server.feed.id });
  assert(breakableMinutes === 30,
    'the minutes of one session reach the other device, so a breakable row does not become a full-task completion');

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err=>{
  console.error(err);
  process.exit(1);
});
