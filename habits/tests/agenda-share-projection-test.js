// What the main device sends its second one, and the scan-to-link approval.
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/agenda-share-projection-test.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

let pass = 0, fail = 0;
function assert(cond,msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

(async () => {
  const browser = await chromium.launch({ headless:true });
  const ownerContext = await browser.newContext({
    viewport:{ width:390,height:844 },isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'
  });
  const page = await ownerContext.newPage();
  const cspViolations = [];
  page.on('console', msg => {
    const text = msg.text();
    if(/Content Security Policy/i.test(text))cspViolations.push(text);
  });
  await page.addInitScript(()=>{
    // This fixture tests an existing user's controls, outside first-run onboarding.
    localStorage.setItem('tings_coach_essentials_v2','done');
    localStorage.setItem('tings_coach_install_v2','done');
  });
  await page.goto(baseUrl,{ waitUntil:'load' });

  const result = await page.evaluate(async () => {
    const now = Date.now();
    const active = {
      name:'Medication',emoji:'💊',hid:'active-hid',type:'keepup',target:1,
      logs:[],lastLog:null,breakable:false,durationMinutes:30,locationIds:[]
    };
    const data = [active,...Array.from({ length:20 },(_,index)=>({
      name:`Extra ${index + 1}`,emoji:'',hid:`extra-${index}`,type:'keepup',target:1,
      logs:[now - 86400000],lastLog:null,breakable:false,durationMinutes:10,locationIds:[],
      showOnSharedDisplay:index !== 0
    }))];
    const feed = { feedId:'abcd'.repeat(8),lastRevision:3 };
    const quietSettings = {
      blockedTimes:[],locations:[],homeExtraMode:'cards',minimalMode:false,
      showWeatherOnTravel:false,showWeatherOnBusyTimes:false,
      homeCityName:'',homeCityLat:null,homeCityLng:null
    };
    const projection = buildHouseholdAgendaProjection({ feed,data,now,settings:quietSettings });
    const again = buildHouseholdAgendaProjection({
      feed:{ ...feed,replicaRowIds:projection._replicaRowIds },data,now:now + 1000,settings:quietSettings
    });
    const changed = buildHouseholdAgendaProjection({ feed,data:data.map((h,i)=>i ? h : {...h,name:'Vitamins'}),now,settings:quietSettings });

    const key = shareRandomHex(32);
    const envelope = await shareEncrypt(key,projection,{
      schemaVersion:1,recordKind:'agenda_snapshot',objectId:projection.feedId,revision:projection.revision
    });
    const back = await shareDecrypt(key,envelope);
    let tamperRejected = false;
    try{ await shareDecrypt(key,{ ...envelope,ciphertext:btoa('tampered') }); }
    catch(_){ tamperRejected = true; }

    const pairing = await shareNewAgendaPairingRequest();
    const replicaKey = shareRandomHex(32);
    const transfer = await shareAgendaPairEncrypt(
      key,projection.feedId,pairing.pairingId,pairing.displayPublicKey,replicaKey
    );
    const transferredKey = await shareAgendaPairDecrypt(
      transfer,pairing.privateKey,projection.feedId,pairing.pairingId
    );
    const sealed = await householdAgendaTransportProjection({ ...projection },{
      feedId:projection.feedId,replicaKey
    });
    let contentKeyOpens = true;
    try{ await shareDecrypt(key,sealed.replicaEnvelope); }
    catch(_){ contentKeyOpens = false; }
    const cloneOpenedReplica = await shareDecrypt(replicaKey,sealed.replicaEnvelope);
    let wrongDisplayRejected = false;
    try{
      const other = await shareNewAgendaPairingRequest();
      await shareAgendaPairDecrypt(transfer,other.privateKey,projection.feedId,pairing.pairingId);
    }catch(_){ wrongDisplayRejected = true; }

    const expandedLibrary = Array.from({length:52},(_,index)=>({
      ...active,hid:`expanded-${index}`,name:`Expanded ${index}`,
      notes:'x'.repeat(2500),logs:[]
    }));
    const expandedProjection = buildHouseholdAgendaProjection({ feed,data:expandedLibrary,now,settings:quietSettings });
    const historyHeavy = Array.from({length:220},(_,index)=>({
      ...active,hid:`history-heavy-${index}`,name:`History heavy ${index}`,
      logs:Array.from({length:80},(__,logIndex)=>({
        ts:now - (80 - logIndex) * 60000,
        note:shareRandomHex(48)
      }))
    }));
    const historyProjection = buildHouseholdAgendaProjection({ feed,data:historyHeavy,now,settings:quietSettings });
    const historyTrimmedEarly = Boolean(historyProjection.replica.historyTruncated);
    const historyBytes = await fitReplicaForTransport(historyProjection.replica);
    const historySent = {items:historyProjection.replica.items.length,trimmed:Boolean(historyProjection.replica.historyTruncated),bytes:historyBytes.byteLength};
    let oversizedRejected = false;
    try{
      buildHouseholdAgendaProjection({ 
        feed,data:[{ ...active,hid:'oversized-definition',notes:'x'.repeat(520 * 1024) }],now,settings:quietSettings
      });
    }catch(error){ oversizedRejected = error && error.message === 'replica_too_large'; }

    const fatLibrary = Array.from({length:59},(_,index)=>normalize([{
      ...active,hid:`fat-${String(index).padStart(2,'0')}-hid`,name:`Fat ${index}`,
      logs:Array.from({length:40},(__,logIndex)=>now - (40 - logIndex) * 86400000)
    }])[0]);
    const fatSettings = {
      ...quietSettings,
      travel:Object.fromEntries(Array.from({length:24},(_,index)=>[
        `loc${index}|loc${index + 1}`,
        { durationSeconds:480,mode:'driving',cachedAt:now,polyline:'x'.repeat(400) }
      ]))
    };
    const fatProjection = buildHouseholdAgendaProjection({ feed,data:fatLibrary,now,settings:fatSettings });
    const fatReplicaBytes = householdProjectionByteSize(fatProjection.replica);

    return {
      hasDays:'days' in projection,
      count:projection.replica.items.length,total:data.length,
      stable:householdAgendaSignature(projection) === householdAgendaSignature(again)
        && projection.replica.items.every((item,index)=>item.rowId === again.replica.items[index].rowId),
      changed:householdAgendaSignature(projection) !== householdAgendaSignature(changed),
      mapped:projection.replica.items.every(item=>projection._rowMap[item.rowId].hid === item.habit.hid),
      sentMap:/_rowMap|_replicaRowIds/.test(JSON.stringify(projection)),
      expandedItemCount:expandedProjection.replica.items.length,
      expandedBytes:householdProjectionByteSize(expandedProjection),
      historyItemCount:historyProjection.replica.items.length,
      historyTrimmed:historyTrimmedEarly,historySent,
      oversizedRejected,
      fatItemCount:fatProjection.replica.items.length,
      fatReplicaBytes,
      fatHasTravel:Boolean(fatProjection.replica.settings && fatProjection.replica.settings.travel),
      fatCompactName:fatProjection.replica.items[0] && fatProjection.replica.items[0].habit.name,
      crypto:{
        back:back.replica.items.length,tamperRejected,
        codeLength:shareNormalizeAgendaPairCode(pairing.confirmationCode).length,
        proofLooksHashed:/^[0-9a-f]{64}$/.test(pairing.confirmationProof),
        transferMatches:transferredKey.contentKey === key
          && transferredKey.replicaKey === replicaKey,
        sealedHasPlainReplica:Boolean(sealed.snapshotPlain && sealed.snapshotPlain.replica),
        sealedHasEnvelope:Boolean(sealed.replicaEnvelope && sealed.replicaEnvelope.ciphertext),
        contentKeyOpens,
        cloneOpenedMode:cloneOpenedReplica && cloneOpenedReplica.mode,
        wrongDisplayRejected,
        rawCredentialHidden:pairing.deviceCredentialHash !== pairing.deviceCredential
      }
    };
  });

  console.log('\n--- Agenda share projection ---\n');
  assert(!result.hasDays,'planned times stay on the device that made them');
  assert(result.count === result.total,'every task and habit goes to the second device');
  assert(result.stable && result.changed,'nothing new gives the same signature and row ids; an edit gives another signature');
  assert(result.mapped && !result.sentMap,'the row map stays on the main device');
  assert(result.expandedItemCount === 52 && result.expandedBytes > 120 * 1024,
    'accepts a realistic complete library that exceeded the former 120 KiB ceiling');
  assert(result.historyItemCount === 220 && !result.historyTrimmed
    && result.historySent.items === 220 && result.historySent.trimmed && result.historySent.bytes <= 512 * 1024,
    `history too large even after compression is shortened without removing any task or habit (${JSON.stringify(result.historySent)})`);
  assert(result.oversizedRejected,'rejects an unrepresentable full clone instead of publishing a partial deletion-shaped snapshot');
  assert(result.crypto.back === result.total,'AES-GCM round-trip restores the projection');
  assert(result.crypto.tamperRejected,'tampered agenda ciphertext is rejected');
  assert(result.crypto.codeLength === 8 && result.crypto.proofLooksHashed,'uses a separate 8-digit display code and stores only its proof');
  assert(result.crypto.transferMatches,'ECDH transfers the content key to the exact display key');
  assert(!result.crypto.sealedHasPlainReplica && result.crypto.sealedHasEnvelope
    && !result.crypto.contentKeyOpens && result.crypto.cloneOpenedMode === 'clone',
    'the library has its own envelope and key');
  assert(result.fatItemCount === 59 && result.fatReplicaBytes < 480 * 1024 && !result.fatHasTravel
    && result.fatCompactName === 'Fat 0',
    'a 59-habit owner library fits the replica budget after dropping travel cache and empty fields');
  assert(result.crypto.wrongDisplayRejected,'a different display private key cannot decrypt the transfer');
  assert(result.crypto.rawCredentialHidden,'display device credential is represented to the Worker only by its hash');

  const weather = await page.evaluate(()=>{
    const now = Date.now();
    const samples = [-1,0,1,2].map(hour=>({
      ts:now + hour * 3600000,temperature_2m:18,apparent_temperature:18,precipitation_probability:5,
      precipitation:0,snowfall:0,wind_speed_10m:6,weather_code:0,source:'weekly'
    }));
    const settings = {
      ...DEFAULT_SORT_SETTINGS,blockedTimes:[],locations:[],minimalMode:false,weatherTempUnit:'c',
      homeCityName:'New York',homeCityLat:40.7128,homeCityLng:-74.006
    };
    const live = {...settings,_weatherContext:{
      timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,weeklyFetchedAt:now - 60000,samples,days:[],places:{}
    }};
    const feed = { feedId:'abcd'.repeat(8),lastRevision:1,lastCurrentWeather:{ emoji:'☀️',temperature:'64°' } };
    const cue = settings=>buildHouseholdAgendaProjection({ feed,data:[],now,settings }).currentWeather || null;
    return { live:cue(live),carried:cue(settings),hidden:cue({...settings,minimalMode:true}) };
  });
  assert(weather.live && weather.live.emoji && /18/.test(weather.live.temperature) && Object.keys(weather.live).length === 2,
    `the current weather goes along without a city or coordinates (${JSON.stringify(weather.live)})`);
  assert(weather.carried && weather.carried.temperature === '64°' && !weather.hidden,
    'without a forecast the last weather stays, and minimal mode sends none');

  let createRequestBody = null;
  await page.route('**/v1/agendas',async route=>{
    createRequestBody = route.request().postDataJSON();
    route.fulfill({ status:201,contentType:'application/json',body:JSON.stringify({ id:createRequestBody.id,status:'active',revision:0 }) });
  });
  const ownerFeed = await page.evaluate(async () => {
    saveAgendaFeedRecord(null);
    return createHouseholdAgendaFeed();
  });
  assert(createRequestBody && !('viewerCredential' in createRequestBody),'feed creation never registers a permanent viewer credential');
  assert(ownerFeed.currentInvite === undefined,'owner creates no enrollment link or fallback code');

  const displayContext = await browser.newContext({ timezoneId:'Asia/Tokyo',serviceWorkers:'block',reducedMotion:'reduce' });
  const displayPage = await displayContext.newPage();
  let pairingRequest = null;
  let approvalRequest = null;
  let publishedSnapshot = null;
  let publishedLibrary = null;
  let agendaReads = 0;
  const workerUrl = await page.evaluate(()=>shareWorkerBaseUrl());

  await displayPage.route(`${workerUrl}/v1/agenda-pairings`,async route=>{
    pairingRequest = route.request().postDataJSON();
    route.fulfill({ status:201,contentType:'application/json',body:JSON.stringify({
      pairingId:pairingRequest.pairingId,expiresAt:Date.now() + 30 * 1000
    }) });
  });
  await displayPage.route(`${workerUrl}/v1/agenda-pairings/*/status`,route=>{
    if(!approvalRequest){
      route.fulfill({ status:202,contentType:'application/json',body:JSON.stringify({ state:'pending',expiresAt:Date.now() + 60000 }) });
      return;
    }
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
      state:'approved',feedId:ownerFeed.feedId,sessionExpiresAt:Date.now() + 30 * 86400000,
      transfer:approvalRequest.transfer,expiresAt:Date.now() + 60000
    }) });
  });
  await displayPage.route(`${workerUrl}/v1/agenda-pairings/*/consume`,route=>{
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({ consumed:true }) });
  });
  await displayPage.routeWebSocket(/habits-share/,ws=>ws.close());
  await displayPage.route(url=>url.href.startsWith(`${workerUrl}/v1/agendas/${ownerFeed.feedId}`),route=>{
    agendaReads += 1;
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
      id:ownerFeed.feedId,status:'active',revision:1,snapshot:publishedSnapshot,replica:publishedLibrary,
      pairingId:pairingRequest && pairingRequest.pairingId || null,completions:[],definitions:[]
    }) });
  });
  await displayPage.goto(new URL('agenda-display.html',baseUrl).href,{ waitUntil:'load' });
  await displayPage.waitForFunction(()=>document.getElementById('agenda-pair-code')?.textContent.length === 9);
  const displayCode = await displayPage.textContent('#agenda-pair-code');
  assert(pairingRequest && !JSON.stringify(pairingRequest).includes(displayCode.replace('-','')),'QR request does not send or encode the visible confirmation code');
  assert(agendaReads === 0,'an unapproved QR request cannot read the agenda');

  await page.route('**/v1/agenda-pairings/**',route=>{
    if(route.request().url().endsWith('/approve')){
      approvalRequest = route.request().postDataJSON();
      if(approvalRequest.confirmationCode !== displayCode.replace('-','')){
        route.fulfill({ status:401,contentType:'application/json',body:JSON.stringify({ error:'invalid_confirmation' }) });
        return;
      }
      route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
        state:'approved',sessionExpiresAt:Date.now() + 30 * 86400000
      }) });
      return;
    }
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
      pairingId:pairingRequest.pairingId,
      displayPublicKey:pairingRequest.displayPublicKey,
      protocolVersion:Number(pairingRequest.protocolVersion) || 2,
      expiresAt:Date.now() + 60000
    }) });
  });
  await page.route(`${workerUrl}/v1/agendas/${ownerFeed.feedId}`,route=>{
    if(route.request().method() === 'PUT'){
      ({ snapshot:publishedSnapshot,replica:publishedLibrary } = route.request().postDataJSON());
      route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
        id:ownerFeed.feedId,status:'active',revision:publishedSnapshot.revision
      }) });
      return;
    }
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({
      id:ownerFeed.feedId,status:'active',revision:0,snapshot:null,sessionExpiresAt:null
    }) });
  });

  const ownerPairUrl = new URL(baseUrl);
  ownerPairUrl.hash = new URLSearchParams({
    agendaPair:pairingRequest.pairingId,x:pairingRequest.displayPublicKey.x,y:pairingRequest.displayPublicKey.y
  }).toString();
  const scannerChecks = await page.evaluate(validUrl=>{
    const crossOrigin = new URL(validUrl);
    crossOrigin.hostname = 'attacker.example';
    const queryBearing = new URL(validUrl);
    queryBearing.search = '?redirect=1';
    const wrongPath = new URL(validUrl);
    wrongPath.pathname += 'agenda-display.html';
    return {
      button:Boolean(document.getElementById('settings-agenda-scan-qr')),
      modal:Boolean(document.getElementById('agenda-pair-scanner')),
      decoder:typeof jsQR === 'function',
      valid:Boolean(parseHouseholdAgendaPairingUrl(validUrl)),
      rejectsCrossOrigin:parseHouseholdAgendaPairingUrl(crossOrigin.href) === null,
      rejectsQuery:parseHouseholdAgendaPairingUrl(queryBearing.href) === null,
      rejectsWrongPath:parseHouseholdAgendaPairingUrl(wrongPath.href) === null,
      before:location.href
    };
  },ownerPairUrl.href);
  assert(scannerChecks.button && scannerChecks.modal && scannerChecks.decoder,'installed Tings includes an offline in-app QR scanner');
  assert(scannerChecks.valid && scannerChecks.rejectsCrossOrigin && scannerChecks.rejectsQuery && scannerChecks.rejectsWrongPath,'scanner accepts only an exact same-origin Tings pairing URL');
  const scannerLifecycle = await page.evaluate(async ()=>{
    const original = navigator.mediaDevices.getUserMedia;
    const canvas = document.createElement('canvas');
    const stream = canvas.captureStream(1);
    const video = document.getElementById('agenda-pair-scanner-video');
    const originalPlay = video.play;
    video.play = async ()=>{};
    let requested = null;
    navigator.mediaDevices.getUserMedia = async constraints=>{
      requested = constraints;
      return stream;
    };
    try{
      const started = await startHouseholdAgendaQrScanner();
      const visibleWhileActive = !document.getElementById('agenda-pair-scanner').hidden;
      stopHouseholdAgendaQrScanner();
      return {
        started,visibleWhileActive,
        noAudio:requested && requested.audio === false,
        rearCamera:requested && requested.video && requested.video.facingMode.ideal === 'environment',
        stopped:stream.getTracks().every(track=>track.readyState === 'ended'),
        hiddenAfterStop:document.getElementById('agenda-pair-scanner').hidden
      };
    }finally{
      navigator.mediaDevices.getUserMedia = original;
      video.play = originalPlay;
    }
  });
  assert(scannerLifecycle.started && scannerLifecycle.visibleWhileActive && scannerLifecycle.noAudio && scannerLifecycle.rearCamera,'scanner requests only the rear-facing camera and never requests microphone access');
  assert(scannerLifecycle.stopped && scannerLifecycle.hiddenAfterStop,'closing the scanner stops its camera track immediately');
  const externalCameraRejected = await page.evaluate(url=>{
    history.replaceState(null,'',url);
    rejectExternalHouseholdAgendaPairingHash();
    const status = document.getElementById('agenda-pair-scanner-status').textContent;
    const approvalHidden = document.getElementById('agenda-pair-approval').hidden;
    stopHouseholdAgendaQrScanner();
    return location.hash === '' && approvalHidden && /from inside Tings/.test(status);
  },ownerPairUrl.href);
  assert(externalCameraRejected,'a system-Camera link is rejected instead of becoming a browser approval fallback');
  const handledInApp = await page.evaluate(url=>handleHouseholdAgendaScannedValue(url),ownerPairUrl.href);
  await page.waitForSelector('#agenda-pair-approval:not([hidden])');
  await page.waitForFunction(()=>!document.getElementById('agenda-pair-approval-code')?.disabled
    || /expired|failed|does not own/i.test(document.getElementById('agenda-pair-approval-status')?.textContent || ''));
  const afterScanLocation = await page.evaluate(()=>location.href);
  assert(handledInApp && afterScanLocation === scannerChecks.before,'in-app scanning opens approval without navigating out of the installed PWA');
  await page.evaluate(()=>save(normalize([{ hid:'med',name:'Medication',type:'keepup',target:1,logs:[] }])));
  assert(approvalRequest === null,'in-app scanning still requires explicit owner approval');
  await page.fill('#agenda-pair-approval-code','0000-0000');
  await page.click('#agenda-pair-approval-confirm');
  await page.waitForFunction(()=>document.getElementById('agenda-pair-approval-status')?.textContent.includes('did not match'));
  assert(approvalRequest && approvalRequest.confirmationCode === '00000000','owner submits the manually entered display code for exact server verification');

  approvalRequest = null;
  await page.fill('#agenda-pair-approval-code',displayCode);
  await page.click('#agenda-pair-approval-confirm');
  // Authorization appears before encryption/upload finishes. Wait for the
  // completed approval action before asserting on its published snapshot.
  await page.waitForFunction(()=>document.getElementById('agenda-pair-approval-status')?.textContent.startsWith('Linked')
    && document.getElementById('agenda-pair-approval-confirm')?.hidden);
  assert(approvalRequest && !JSON.stringify(approvalRequest).includes(ownerFeed.contentKey),'owner rotates the content key and sends it only inside the ECDH ciphertext');
  assert(publishedSnapshot && publishedSnapshot.recordKind === 'agenda_snapshot','owner publishes a fresh snapshot under the rotated key');

  await displayPage.waitForURL(/index\.html\?display=1/,{ timeout:12000 });
  await displayPage.waitForFunction(()=>typeof load === 'function' && load().some(h=>h.name === 'Medication'));
  const linkedState = await displayPage.evaluate(()=>({ hash:location.hash,enrollment:localStorage.getItem(AGENDA_DISPLAY_KEY) || '' }));
  assert(linkedState.hash === '' && !linkedState.enrollment.includes(displayCode.replace('-','')),'neither the address nor the saved link holds the code');
  assert(JSON.parse(linkedState.enrollment).pairingId === pairingRequest.pairingId,'the second device keeps its pairing id and opens the full app');

  // A request that never answers must end in an error that can be retried.
  await displayPage.route('**/hang-forever',()=>{});
  const hungFetch = await displayPage.evaluate(async ()=>{
    try{ await shareFetch('/v1/hang-forever',{ credential:'probe',timeoutMs:150 }); return null; }
    catch(error){ return { timedOut:Boolean(error && error.timedOut),code:error && error.message }; }
  });
  assert(hungFetch && hungFetch.timedOut && hungFetch.code === 'share_timeout','a request that hangs stops at its deadline');
  await displayContext.close();

  const inboundSync = await page.evaluate(async ()=>{
    const now = Date.now();
    const contentKey = shareRandomHex(32);
    const feedId = 'face'.repeat(8);
    const ownerCredential = 'ab'.repeat(32);
    const rowId = '12'.repeat(8);
    const operationId = '34'.repeat(16);
    const habit = normalize([{
      hid:'shared-completion-hid',name:'Fridge task',type:'task',logs:[],lastLog:null,
      durationMinutes:20,breakable:false,showOnSharedDisplay:true
    }])[0];
    save([habit]);
    const feed = {
      feedId,contentKey,ownerCredential,lastRevision:4,
      rowMaps:[{ revision:4,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:4,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:4,completions:[{ createdAt:now,envelope }] } });
    _agendaAskedAt = 0; localStorage.removeItem(SHARE_PACE_KEY);
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      const saved = load()[0];
      const log = normalizeLogs(saved.logs).find(entry=>entry && typeof entry === 'object' && entry.operationId === operationId);
      return {
        changed:synced.changed,
        ack:synced.operationIds.includes(operationId),
        done:isTaskDone(saved),
        source:log && log.source
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(inboundSync.changed && inboundSync.ack && inboundSync.done,'the owner turns an authenticated display completion into a real local task completion');
  assert(inboundSync.source === 'shared_display',`the imported log is tagged (${JSON.stringify(inboundSync)})`);

  const tomorrowTaskSync = await page.evaluate(async ()=>{
    const now = Date.now();
    const tomorrow = new Date(dayStart(now));
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowBase = tomorrow.getTime();
    const plannedAt = tomorrowBase + 10 * 3600000;
    const contentKey = shareRandomHex(32);
    const feedId = 'f00d'.repeat(8);
    const ownerCredential = '44'.repeat(32);
    const rowId = '55'.repeat(8);
    const operationId = '66'.repeat(16);
    const habit = normalize([{
      hid:'tomorrow-task-hid',name:'Pack early',type:'task',logs:[{ ts:plannedAt,plan:true }],lastLog:null,
      dueDate:tomorrowBase,durationMinutes:20,breakable:false,showOnSharedDisplay:true
    }])[0];
    save([habit]);
    const feed = {
      feedId,contentKey,ownerCredential,lastRevision:5,
      rowMaps:[{ revision:5,rows:{ [rowId]:{ hid:habit.hid,dayBase:tomorrowBase,start:plannedAt,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:5,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:5,completions:[{ createdAt:now,envelope }] } });
    _agendaAskedAt = 0; localStorage.removeItem(SHARE_PACE_KEY);
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      const saved = load()[0];
      const logs = normalizeLogs(saved.logs);
      return {
        changed:synced.changed,
        ack:synced.operationIds.includes(operationId),
        done:isTaskDone(saved),
        futurePlanKept:logs.some(log=>isPlanLog(log) && logTime(log) === plannedAt),
        actualTime:logs.map(logTime).filter(ts=>ts <= now).sort((a,b)=>b-a)[0] || 0
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(tomorrowTaskSync.changed && tomorrowTaskSync.ack && tomorrowTaskSync.done
    && !tomorrowTaskSync.futurePlanKept && tomorrowTaskSync.actualTime > 0,
  `a tomorrow task completion logs it early and consumes its future plan (${JSON.stringify(tomorrowTaskSync)})`);

  const staleMapSync = await page.evaluate(async ()=>{
    const now = Date.now();
    const contentKey = shareRandomHex(32);
    const feedId = 'cafe'.repeat(8);
    const ownerCredential = 'ef'.repeat(32);
    const rowId = '9a'.repeat(8);
    const operationId = 'bc'.repeat(16);
    const habit = normalize([{
      hid:'stale-map-hid',name:'Keep queued',type:'task',logs:[],lastLog:null,
      durationMinutes:20,breakable:false,showOnSharedDisplay:true
    }])[0];
    save([habit]);
    const feed = {
      feedId,contentKey,ownerCredential,lastRevision:8,
      rowMaps:[{ revision:8,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:4,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:8,completions:[{ createdAt:now,envelope }] } });
    _agendaAskedAt = 0; localStorage.removeItem(SHARE_PACE_KEY);
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      return {
        changed:synced.changed,
        ack:synced.operationIds.includes(operationId),
        done:isTaskDone(load()[0])
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(!staleMapSync.changed && !staleMapSync.ack && !staleMapSync.done,
    `completions bound to a dropped row-map revision stay queued instead of being acked unread (${JSON.stringify(staleMapSync)})`);

  const forcedOpenSync = await page.evaluate(async ()=>{
    const now = Date.now();
    const contentKey = shareRandomHex(32);
    const feedId = 'd00d'.repeat(8);
    const ownerCredential = '11'.repeat(32);
    const rowId = '22'.repeat(8);
    const operationId = '33'.repeat(16);
    const habit = normalize([{
      hid:'force-sync-hid',name:'Open phone',type:'task',logs:[],lastLog:null,
      durationMinutes:20,breakable:false,showOnSharedDisplay:true
    }])[0];
    save([habit]);
    const feed = {
      feedId,contentKey,ownerCredential,lastRevision:4,
      rowMaps:[{ revision:4,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:4,operationId,logId:rowId
    });
    const original = shareFetch;
    let pulls = 0;
    shareFetch = async ()=>{
      pulls += 1;
      return { body:{ revision:4,completions:[{ createdAt:now,envelope }] } };
    };
    _agendaAskedAt = Date.now();
    try{
      const throttled = await syncHouseholdAgendaCompletions(feed);
      const forced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      return {
        pulls,
        throttledChanged:throttled.changed,
        forcedChanged:forced.changed,
        done:isTaskDone(load()[0])
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(!forcedOpenSync.throttledChanged && forcedOpenSync.forcedChanged && forcedOpenSync.done && forcedOpenSync.pulls === 1,
    `opening the phone forces a completion pull even inside the 30s poll window (${JSON.stringify(forcedOpenSync)})`);

  const publishing = await page.evaluate(async ()=>{
    const item = name=>normalize([{ hid:'only',name,type:'keepup',target:1,logs:[],durationMinutes:20 }])[0];
    const originalFetch = shareFetch, originalFeed = agendaFeedRecord();
    const contentKey = shareRandomHex(32), replicaKey = shareRandomHex(32);
    const names = [], settle = ()=>new Promise(resolve=>setTimeout(resolve,10));
    let revision = 0, releaseFirst;
    const firstGate = new Promise(resolve=>{ releaseFirst = resolve; });
    shareFetch = async (_path,opts={})=>{
      if(opts.method !== 'PUT') return { body:{ revision,completions:[] } };
      names.push((await shareDecrypt(replicaKey,opts.body.replica)).items[0].habit.name);
      if(names.length === 1) await firstGate;
      return { body:{ revision:++revision,status:'active' } };
    };
    const fresh = ()=>{ _lastAgendaProjectionSig = ''; _agendaAskedAt = 0; localStorage.removeItem(SHARE_PACE_KEY); };
    try{
      Storage.writeRaw(KEY,JSON.stringify([item('first')]));
      saveAgendaFeedRecord({
        feedId:'abba'.repeat(8),contentKey,replicaKey,ownerCredential:'77'.repeat(32),ownerId:'99'.repeat(8),lastRevision:0,
        devices:[{ pairingId:'9a'.repeat(16),pairedAt:1 }],rowMaps:[]
      });
      _agendaPublishInFlight = _agendaPublishQueued = _agendaPublishQueuedForce = false;
      fresh();
      startHouseholdAgendaPublish();
      while(names.length < 1) await settle();
      Storage.writeRaw(KEY,JSON.stringify([item('latest')]));
      startHouseholdAgendaPublish();
      releaseFirst();
      const deadline = Date.now() + 3000;
      while((_agendaPublishInFlight || _agendaPublishQueued) && Date.now() < deadline) await settle();
      const after = agendaFeedRecord();
      fresh();
      await publishHouseholdAgendaNow({ forceCompletionSync:true });
      const same = agendaFeedRecord();
      return {
        names,revision,inFlight:_agendaPublishInFlight,
        digest:/^[0-9a-f]{64}$/.test(String(after.lastProjectionSig || '')),
        rowId:Boolean(after.replicaRowIds.only) && after.replicaRowIds.only === same.replicaRowIds.only
      };
    }finally{
      shareFetch = originalFetch;
      saveAgendaFeedRecord(originalFeed);
      fresh();
    }
  });
  assert(publishing.names.join() === 'first,latest' && publishing.revision === 2 && !publishing.inFlight,
    `a change made while sending goes out after it, and an unchanged library is not sent again (${JSON.stringify(publishing)})`);
  assert(publishing.digest && publishing.rowId,'what was sent is remembered by its digest, with stable row ids');

  const corruptInbound = await page.evaluate(async ()=>{
    const now = Date.now();
    const contentKey = shareRandomHex(32);
    const feedId = 'bead'.repeat(8);
    const ownerCredential = 'cd'.repeat(32);
    const rowId = '56'.repeat(8);
    const operationId = '78'.repeat(16);
    const habit = normalize([{
      hid:'corrupt-completion-hid',name:'Still visible',type:'keepup',target:7,logs:[],lastLog:null,
      durationMinutes:15,breakable:false,showOnSharedDisplay:true
    }])[0];
    save([habit]);
    const feed = {
      feedId,contentKey,ownerCredential,lastRevision:9,
      rowMaps:[{ revision:9,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:15 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const encrypted = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:9,operationId,logId:rowId
    });
    const tail = encrypted.ciphertext.slice(-1);
    const envelope = { ...encrypted,ciphertext:`${encrypted.ciphertext.slice(0,-1)}${tail === 'A' ? 'B' : 'A'}` };
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:9,completions:[{ createdAt:now,envelope }] } });
    _agendaAskedAt = 0; localStorage.removeItem(SHARE_PACE_KEY);
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      const saved = load()[0];
      return {
        changed:synced.changed,
        acknowledged:synced.operationIds.includes(operationId),
        completed:completedOnDay(saved,dayStart(now))
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(!corruptInbound.changed && !corruptInbound.acknowledged && !corruptInbound.completed,
    `corrupt encrypted completions fail closed without completing the item (${JSON.stringify(corruptInbound)})`);

  const displayModes = await page.evaluate(()=>{
    const data = load();
    data[0].showOnSharedDisplay = undefined;
    data[0].allowSharedDisplayCompletion = undefined;
    save(data);
    openDetail(0);
    const defaultMode = currentDetailSharedDisplayMode();
    document.querySelector('[data-shared-display-mode="view"]')?.click();
    const view = currentDetailTune();
    document.querySelector('[data-shared-display-mode="hidden"]')?.click();
    const hidden = currentDetailTune();
    setDetailSharedDisplayMode('complete');
    setDetailTypeUi('zero');
    const stop = {
      mode:currentDetailSharedDisplayMode(),
      completionDisabled:document.querySelector('[data-shared-display-mode="complete"]')?.disabled
    };
    closeDetail();
    return { defaultMode,view,hidden,stop };
  });
  assert(displayModes.defaultMode === 'complete'
    && displayModes.view.showOnSharedDisplay && !displayModes.view.allowSharedDisplayCompletion
    && !displayModes.hidden.showOnSharedDisplay
    && displayModes.stop.mode === 'view' && displayModes.stop.completionDisabled,
  'each item defaults to markable and can be changed to view-only or hidden from its detail Actions page');

  const legacyConfig = fs.readFileSync(path.join(__dirname,'../js/config.js'),'utf8')
    .replace(/\nconst SHARE_WORKER_PRODUCTION_URL[\s\S]*?const AGENDA_DISPLAY_KEY = [^\n]*\n/,'\n');
  const skewContext = await browser.newContext();
  const skewPage = await skewContext.newPage();
  const skewErrors = [];
  skewPage.on('pageerror',error=>skewErrors.push(String(error)));
  await skewPage.route('**/js/config.js',route=>route.fulfill({ status:200,contentType:'application/javascript',body:legacyConfig }));
  await skewPage.goto(baseUrl,{ waitUntil:'load' });
  await skewPage.waitForFunction(()=>typeof shareWorkerBaseUrl === 'function' && typeof agendaFeedRecord === 'function');
  await skewPage.waitForTimeout(100);
  const skewWorkerUrl = await skewPage.evaluate(()=>shareWorkerBaseUrl());
  assert(skewErrors.every(message=>!/SHARE_STATE_KEY|SHARE_WORKER_URL|AGENDA_DISPLAY_KEY/.test(message)),'survives one-version cached config skew');
  assert(skewWorkerUrl.includes('habits-share-staging'),'cached-config fallback keeps localhost on staging');
  await skewContext.close();

  const swSource = fs.readFileSync(path.join(__dirname,'../sw.js'),'utf8');
  assert(/if \(isShareWorkerRequest\(req\)\) return;/.test(swSource),'share Worker GETs bypass Cache Storage');
  assert(swSource.includes('isAgendaDisplayPath'),'display navigations do not fall back to the owner app shell');
  assert(swSource.includes('./js/sw-register.js'),'service worker precaches the external SW boot script');
  const displayHtml = fs.readFileSync(path.join(__dirname,'../agenda-display.html'),'utf8');
  assert(displayHtml.includes("frame-ancestors 'none'"),'display CSP forbids framing');
  assert(displayHtml.includes('agenda-display-boot.js'),'display loads the frame-bust first');
  assert(await page.evaluate(()=>AGENDA_DISPLAY_KEY === 'tings_agenda_display_v4'),'active display storage key is v4');

  const ownerHtml = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const ownerCsp = (ownerHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
  const ownerScriptSrc = (ownerCsp.split(';').map(part=>part.trim()).find(part=>part.startsWith('script-src')) || '');
  assert(ownerScriptSrc.length > 0,'owner CSP includes script-src');
  assert(!/\bunsafe-inline\b/.test(ownerScriptSrc),'owner CSP script-src does not allow unsafe-inline');
  assert(cspViolations.length === 0,`owner page has no CSP console violations${cspViolations.length ? ` (${cspViolations.join(' | ')})` : ''}`);
  const ownerInlineScripts = (ownerHtml.match(/<script\b[\s\S]*?<\/script>/gi) || [])
    .filter(block => !/\bsrc\s*=/.test(block.slice(0, block.indexOf('>'))));
  assert(ownerInlineScripts.length === 0,'owner index has no inline boot scripts');
  assert(ownerHtml.includes('<script src="./js/agenda-display-boot.js"></script>'),'owner page loads the frame-bust from the head');
  assert(!ownerScriptSrc.includes('https://unpkg.com ') && !ownerScriptSrc.includes('https://cdn.jsdelivr.net '),'owner CSP does not trust entire CDN script hosts');
  // Third-party CSS/JS is vendored into the repo, so nothing cross-origin
  // needs an integrity attribute; assert the self-hosted form instead.
  assert(/<link rel="stylesheet" href="\.\/css\/vendor\/tabler-icons\.min\.css" \/>/.test(ownerHtml),'Tabler CSS is vendored from css/vendor');
  assert(/<link rel="stylesheet" href="\.\/css\/vendor\/leaflet.css" \/>/.test(ownerHtml),'Leaflet CSS is vendored from css/vendor');
  assert(/<script src="\.\/lib\/js\/leaflet\.js" defer><\/script>/.test(ownerHtml),'Leaflet JS is vendored from lib/js');
  assert(fs.existsSync(path.join(__dirname,'../css/vendor/tabler-icons.min.css')) && fs.existsSync(path.join(__dirname,'../lib/js/leaflet.js')),'vendored third-party assets exist in the repo');
  const calendarImport = fs.readFileSync(path.join(__dirname,'../js/calendar-import.js'),'utf8');
  assert(/CALENDAR_PDF_JS = '\.\/lib\/js\/pdf\.min\.js'/.test(calendarImport) && /CALENDAR_PDF_WORKER = '\.\/lib\/js\/pdf\.worker\.min\.js'/.test(calendarImport),'pdf.js and its worker load from the bundle');
  const vendoredSha = file => require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../lib/js',file))).digest('base64');
  assert(vendoredSha('pdf.min.js') === 'W1eZ5vjGgGYyB6xbQu4U7tKkBvp69I9QwVTwwLFWaUY=','bundled pdf.js matches the reviewed release');
  assert(vendoredSha('pdf.worker.min.js') === '/qvfMJdw7SS7oxpUZ4Ns3Iz2OccFryfVK1hbBBu4Uns=','bundled pdf.js worker matches the reviewed release');
  assert(/isEvalSupported\s*:\s*false/.test(calendarImport),'pdf.js parsing disables its vulnerable dynamic-code path');

  const guardContext = await browser.newContext({ serviceWorkers:'block' });
  const displayUrl = new URL('agenda-display.html',baseUrl).href;
  const framePage = await guardContext.newPage();
  await framePage.goto('about:blank');
  const framed = await framePage.evaluate(async url=>{
    const iframe = document.createElement('iframe');
    iframe.src = url;
    document.body.appendChild(iframe);
    await new Promise(resolve=>{
      iframe.onload = resolve;
      setTimeout(resolve,2500);
    });
    const doc = iframe.contentDocument;
    return {
      html:doc ? doc.documentElement.innerHTML : '',
      pairing:Boolean(doc && doc.getElementById('agenda-pair-code'))
    };
  },displayUrl);
  assert(!framed.pairing && !/agenda-pair-qr|agenda-pair-code/.test(framed.html),'a framed display is blanked before pairing UI appears');
  const framedOwner = await framePage.evaluate(async url=>{
    const iframe = document.createElement('iframe');
    iframe.src = url;
    document.body.appendChild(iframe);
    await new Promise(resolve=>{
      iframe.onload = resolve;
      setTimeout(resolve,2500);
    });
    const doc = iframe.contentDocument;
    return doc ? doc.documentElement.innerHTML : '';
  },baseUrl);
  assert(!/settings-agenda-scan-qr|agenda-pair-approval/.test(framedOwner),'a framed owner app is blanked before sensitive controls appear');
  await guardContext.close();

  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err=>{
  console.error(err);
  process.exit(1);
});
