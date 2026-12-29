// Secure shared-display projection + QR-only display pairing.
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
    const dayBase = dayStart(now);
    const active = {
      name:'Medication',emoji:'💊',hid:'active-hid',type:'keepup',target:1,
      logs:[],lastLog:null,breakable:false,durationMinutes:30,locationIds:[]
    };
    const completed = {
      name:'Already logged',emoji:'✅',hid:'completed-hid',type:'keepup',target:1,
      logs:[now],lastLog:now,breakable:false,durationMinutes:30,locationIds:[]
    };
    const privateHabit = {
      name:'Private appointment',emoji:'🔒',hid:'private-hid',type:'task',target:null,
      logs:[],lastLog:null,breakable:false,durationMinutes:30,locationIds:[],showOnSharedDisplay:false
    };
    const extras = Array.from({ length:60 },(_,index)=>({
      name:`Extra ${index + 1}`,emoji:'',hid:`extra-${index}`,type:'keepup',target:1,
      logs:[],lastLog:null,breakable:false,durationMinutes:10,locationIds:[],
      allowSharedDisplayCompletion:index !== 0
    }));
    const data = [active,completed,privateHabit,...extras];
    const timeline = [
      { kind:'scheduled',start:now + 60 * 60000,end:now + 90 * 60000,h:{ ...active,notes:'stale private row' },i:0,locationId:'home' },
      { kind:'scheduled',start:now + 90 * 60000,end:now + 120 * 60000,h:{ ...completed,logs:[],lastLog:null },i:1 },
      { kind:'scheduled',start:now + 120 * 60000,end:now + 125 * 60000,h:privateHabit,i:2 },
      ...extras.map((habit,index)=>({
        kind:'fill',start:now + (130 + index * 11) * 60000,end:now + (140 + index * 11) * 60000,
        h:habit,i:index + 3
      })),
      { kind:'blocked',start:now + 20 * 3600000,end:now + 21 * 3600000,label:'Deep Work Session Project Alpha' },
      { kind:'travel',start:now + 21 * 3600000,end:now + 21.25 * 3600000,fromName:'Home',toName:'Clinic' }
    ];
    const week = {
      optimized:true,plannerSolveStatus:'optimal',days:[
        { dayBase,dayKey:dateKey(dayBase),weekday:new Date(dayBase).getDay(),isToday:true,usedMinutes:45,remainingMinutes:30,timeline },
        { dayBase:dayBase + 86400000,dayKey:dateKey(dayBase + 86400000),weekday:new Date(dayBase + 86400000).getDay(),isToday:false,usedMinutes:0,remainingMinutes:120,timeline:[] },
        { dayBase:dayBase + 2 * 86400000,dayKey:dateKey(dayBase + 2 * 86400000),timeline:[] }
      ]
    };
    const feed = { feedId:'abcd'.repeat(8),title:'Family',lastRevision:3,scopeMode:'count',scopeValue:10 };
    const quietSettings = {
      blockedTimes:[],locations:[],homeExtraMode:'cards',minimalMode:false,
      showWeatherOnTravel:false,showWeatherOnBusyTimes:false,
      homeCityName:'',homeCityLat:null,homeCityLng:null
    };
    const projection = buildHouseholdAgendaProjection(week,{ feed,data,now,dayCount:7,settings:quietSettings });
    const daysOnly = buildHouseholdAgendaProjection(week,{
      feed,data,now,dayCount:2,settings:quietSettings,omitReplica:true
    });
    const repeatedProjection = buildHouseholdAgendaProjection(week,{ feed,data,now:now + 1000,dayCount:7,settings:quietSettings });
    const stableRowProjection = buildHouseholdAgendaProjection(week,{
      feed:{ ...feed,replicaRowIds:projection._replicaRowIds },data,now:now + 1000,dayCount:7,settings:quietSettings
    });
    const maxProjection = buildHouseholdAgendaProjection(week,{ feed:{ ...feed,scopeValue:50 },data,now,dayCount:2,settings:quietSettings });
    const hourProjection = buildHouseholdAgendaProjection(week,{ feed:{ ...feed,scopeMode:'hours',scopeValue:2 },data,now,dayCount:2,settings:quietSettings });
    const labeledWeek = {
      optimized:true,plannerSolveStatus:'optimal',days:[{
        dayBase,dayKey:dateKey(dayBase),weekday:new Date(dayBase).getDay(),isToday:true,
        usedMinutes:45,remainingMinutes:0,
        timeline:[
          { kind:'blocked',start:now + 20 * 60000,end:now + 50 * 60000,label:'Deep Work Session Project Alpha' },
          { kind:'travel',start:now + 50 * 60000,end:now + 60 * 60000,fromName:'Home',toName:'Clinic' },
          { kind:'scheduled',start:now + 60 * 60000,end:now + 90 * 60000,h:{ ...active },i:0 }
        ]
      }]
    };
    const labeledProjection = buildHouseholdAgendaProjection(labeledWeek,{ feed:{ ...feed,scopeValue:10 },data,now,settings:quietSettings });
    const json = JSON.stringify(projection);
    const agendaJson = JSON.stringify(projection.days);
    const firstItem = projection.days.flatMap(day=>day.rows).find(row=>row.kind === 'item');
    const viewOnlyItem = projection.days.flatMap(day=>day.rows).find(row=>row.title === 'Extra 1');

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
      key,projection.feedId,pairing.pairingId,pairing.displayPublicKey,'clone',replicaKey
    );
    const transferredKey = await shareAgendaPairDecrypt(
      transfer,pairing.privateKey,projection.feedId,pairing.pairingId
    );
    const glancePairing = await shareNewAgendaPairingRequest();
    const glanceTransfer = await shareAgendaPairEncrypt(
      key,projection.feedId,glancePairing.pairingId,glancePairing.displayPublicKey,'glance',replicaKey
    );
    const glanceTransferred = await shareAgendaPairDecrypt(
      glanceTransfer,glancePairing.privateKey,projection.feedId,glancePairing.pairingId
    );
    const sealed = await householdAgendaTransportProjection({ ...projection },{
      feedId:projection.feedId,replicaKey
    });
    let glanceOpenedReplica = false;
    try{ await shareDecrypt(key,sealed.replicaEnvelope); glanceOpenedReplica = true; }
    catch(_){ glanceOpenedReplica = false; }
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
    const expandedProjection = buildHouseholdAgendaProjection({ days:[{
      dayBase,dayKey:dateKey(dayBase),usedMinutes:0,remainingMinutes:0,timeline:[]
    }] },{ feed,data:expandedLibrary,now,settings:quietSettings });
    const historyHeavy = Array.from({length:220},(_,index)=>({
      ...active,hid:`history-heavy-${index}`,name:`History heavy ${index}`,
      logs:Array.from({length:80},(__,logIndex)=>({
        ts:now - (80 - logIndex) * 60000,
        note:'n'.repeat(48)
      }))
    }));
    const historyProjection = buildHouseholdAgendaProjection({ days:[{
      dayBase,dayKey:dateKey(dayBase),usedMinutes:0,remainingMinutes:0,timeline:[]
    }] },{ feed,data:historyHeavy,now,settings:quietSettings });
    let oversizedRejected = false;
    try{
      buildHouseholdAgendaProjection({ days:[{
        dayBase,dayKey:dateKey(dayBase),usedMinutes:0,remainingMinutes:0,timeline:[]
      }] },{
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
    const fatProjection = buildHouseholdAgendaProjection({ days:[{
      dayBase,dayKey:dateKey(dayBase),usedMinutes:0,remainingMinutes:0,timeline:[]
    }] },{ feed,data:fatLibrary,now,settings:fatSettings });
    const fatReplicaBytes = householdProjectionByteSize(fatProjection.replica);

    return {
      dayCount:projection.days.length,
      titles:projection.days.flatMap(day=>day.rows.map(row=>row.title)),
      itemCount:projection.days.flatMap(day=>day.rows).filter(row=>row.kind === 'item').length,
      maxRows:maxProjection.days.reduce((sum,day)=>sum + day.rows.length,0),
      hourTitles:hourProjection.days.flatMap(day=>day.rows.map(row=>row.title)),
      labeledTitles:labeledProjection.days.flatMap(day=>day.rows.map(row=>row.title)),
      json,agendaJson,provenance:projection.plannerProvenance,
      replicaCount:projection.replica && projection.replica.items.length,
      replicaHasOwner:projection.replica && projection.replica.ownershipPolicy === 'personal-clone-multi-writer-definition_additive-completions',
      stableSignature:householdAgendaSignature(projection) === householdAgendaSignature(repeatedProjection),
      stableReplicaRows:projection.replica.items.every(item=>{
        const next = stableRowProjection.replica.items.find(candidate=>candidate.habit.hid === item.habit.hid);
        return next && next.rowId === item.rowId;
      }),
      expandedItemCount:expandedProjection.replica.items.length,
      expandedBytes:householdProjectionByteSize(expandedProjection),
      historyItemCount:historyProjection.replica.items.length,
      historyTrimmed:Boolean(historyProjection.replica.historyTruncated),
      oversizedRejected,
      fatItemCount:fatProjection.replica.items.length,
      fatReplicaBytes,
      fatHasTravel:Boolean(fatProjection.replica.settings && fatProjection.replica.settings.travel),
      fatCompactName:fatProjection.replica.items[0] && fatProjection.replica.items[0].habit.name,
      omitReplicaHasReplica:Boolean(daysOnly.replica),
      omitReplicaDays:daysOnly.days.length,
      omitReplicaHasMedication:daysOnly.days.some(day=>(day.rows || []).some(row=>row.title === 'Medication')),
      rowMapCount:Object.keys(projection._rowMap || {}).length,
      mappedHid:firstItem && projection._rowMap[firstItem.rowId] && projection._rowMap[firstItem.rowId].hid,
      completable:firstItem && firstItem.completable,
      viewOnlyCompletable:viewOnlyItem && viewOnlyItem.completable,
      viewOnlyMapped:Boolean(viewOnlyItem && projection._rowMap[viewOnlyItem.rowId]),
      crypto:{
        title:back.title,tamperRejected,
        codeLength:shareNormalizeAgendaPairCode(pairing.confirmationCode).length,
        proofLooksHashed:/^[0-9a-f]{64}$/.test(pairing.confirmationProof),
        transferMatches:transferredKey.contentKey === key
          && transferredKey.replicaKey === replicaKey
          && transferredKey.syncMode === 'clone',
        glanceOmitsReplicaKey:glanceTransferred.replicaKey == null
          && glanceTransferred.syncMode === 'glance',
        sealedHasPlainReplica:Boolean(sealed.snapshotPlain && sealed.snapshotPlain.replica),
        sealedHasEnvelope:Boolean(sealed.replicaEnvelope && sealed.replicaEnvelope.ciphertext),
        sealedSnapshotHasNestedEnvelope:Boolean(sealed.snapshotPlain && sealed.snapshotPlain.replicaEnvelope),
        glanceOpenedReplica,
        cloneOpenedMode:cloneOpenedReplica && cloneOpenedReplica.mode,
        wrongDisplayRejected,
        rawCredentialHidden:pairing.deviceCredentialHash !== pairing.deviceCredential
      }
    };
  });

  console.log('\n--- Agenda share projection ---\n');
  assert(result.dayCount === 2,'hard-caps projection to today and tomorrow');
  assert(result.provenance === 'glpk-opt','maps optimal GLPK week to glpk-opt');
  assert(result.itemCount === 10,'next-activity scope caps projected habits');
  assert(result.maxRows <= 50,'hard-caps every snapshot at 50 total rows');
  assert(!result.titles.includes('Already logged'),'fresh logs remove a stale completed planner row');
  assert(!result.titles.includes('Private appointment'),'an item-level privacy switch removes the item from the shared display');
  assert(!result.hourTitles.some(title=>title.startsWith('Extra')),'hours-ahead scope excludes later activity');
  assert(result.labeledTitles.includes('Deep Work Session Project Alpha'),'busy times keep their labels on the shared display');
  assert(result.labeledTitles.includes('Travel'),'travel rows stay in the published snapshot');
  assert(result.agendaJson.includes('"hid":"active-hid"') && !result.agendaJson.includes('completed-hid'),
    'completable glance rows publish hid for live dones; completed local ids stay off the compatibility agenda');
  assert(result.replicaCount > 0 && result.replicaHasOwner,'adds an encrypted full-app personal clone with multi-device definition ownership');
  assert(result.stableSignature && result.stableReplicaRows,'keeps unchanged replica content and per-habit identities stable across refreshes');
  assert(result.expandedItemCount === 52 && result.expandedBytes > 120 * 1024,
    'accepts a realistic complete library that exceeded the former 120 KiB ceiling');
  assert(result.historyItemCount === 220 && result.historyTrimmed,'shortens history without silently removing any task or habit');
  assert(result.oversizedRejected,'rejects an unrepresentable full clone instead of publishing a partial deletion-shaped snapshot');
  assert(result.rowMapCount > 0 && result.mappedHid === 'active-hid' && result.completable,'keeps the completion target only in the owner-side non-enumerable row map');
  assert(result.viewOnlyCompletable === false && !result.viewOnlyMapped,'view-only items are visible without a completion target or capability');
  assert(!result.json.includes('stale private row'),'omits private local row fields');
  assert(result.crypto.title === 'Family','AES-GCM round-trip restores the projection');
  assert(result.crypto.tamperRejected,'tampered agenda ciphertext is rejected');
  assert(result.crypto.codeLength === 8 && result.crypto.proofLooksHashed,'uses a separate 8-digit display code and stores only its proof');
  assert(result.crypto.transferMatches,'ECDH transfers the content key to the exact display key');
  assert(result.crypto.glanceOmitsReplicaKey,'glance pairing transfer never includes the clone-only replica key');
  assert(!result.crypto.sealedHasPlainReplica && result.crypto.sealedHasEnvelope
    && !result.crypto.sealedSnapshotHasNestedEnvelope
    && !result.crypto.glanceOpenedReplica && result.crypto.cloneOpenedMode === 'clone',
    'clone library is a sibling replica envelope, not nested inside the glance snapshot');
  assert(result.fatItemCount === 59 && result.fatReplicaBytes < 480 * 1024 && !result.fatHasTravel
    && result.fatCompactName === 'Fat 0',
    'a 59-habit owner library fits the replica budget after dropping travel cache and empty fields');
  assert(!result.omitReplicaHasReplica && result.omitReplicaDays === 2 && result.omitReplicaHasMedication,
    'a clone can build glance days without sealing the habit library');
  assert(result.crypto.wrongDisplayRejected,'a different display private key cannot decrypt the transfer');
  assert(result.crypto.rawCredentialHidden,'display device credential is represented to the Worker only by its hash');

  const weatherShare = await page.evaluate(() => {
    const now = Date.now();
    const dayBase = dayStart(now);
    const walk = {
      name:'Park walk',emoji:'🚶',hid:'walk-hid',type:'keepup',target:1,logs:[],
      lastLog:null,breakable:false,durationMinutes:30,locationIds:['park'],
      showWeather:true,showWeatherAtLocation:true
    };
    const quiet = {
      name:'Desk stretch',emoji:'🧘',hid:'desk-hid',type:'keepup',target:1,logs:[],
      lastLog:null,breakable:false,durationMinutes:15,locationIds:[],showWeather:false
    };
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const sample = (ts,apparent,code)=>({
      ts,temperature_2m:apparent,apparent_temperature:apparent,precipitation_probability:5,
      precipitation:0,snowfall:0,wind_speed_10m:6,weather_code:code,source:'weekly'
    });
    const homeSamples = [-1,0,1,2].map(hour=>sample(now + hour * 3600000,18,0));
    const parkSamples = [-1,0,1,2].map(hour=>sample(now + hour * 3600000,12,61));
    const settings = {
      ...DEFAULT_SORT_SETTINGS,
      blockedTimes:[],
      locations:[
        { id:'home',name:'Home',lat:40.7128,lng:-74.006 },
        { id:'park',name:'Park',lat:40.7829,lng:-73.9654 }
      ],
      homeExtraMode:'cards',minimalMode:false,weatherTempUnit:'c',
      showWeatherOnTravel:true,showWeatherOnBusyTimes:true,
      homeCityName:'New York',homeCityLat:40.7128,homeCityLng:-74.006,
      _weatherContext:{
        timezone:tz,weeklyFetchedAt:now - 60000,samples:homeSamples,days:[],
        places:{ park:{ timezone:tz,weeklyFetchedAt:now - 60000,samples:parkSamples,days:[] } }
      }
    };
    const week = {
      optimized:false,days:[{
        dayBase,dayKey:dateKey(dayBase),weekday:new Date(dayBase).getDay(),isToday:true,
        usedMinutes:45,remainingMinutes:0,
        timeline:[
          { kind:'blocked',start:now + 30 * 60000,end:now + 75 * 60000,label:'Focus block',locationId:'home' },
          { kind:'travel',start:now + 80 * 60000,end:now + 90 * 60000,fromName:'Home',toName:'Park',to:'park' },
          { kind:'scheduled',start:now + 90 * 60000,end:now + 120 * 60000,h:walk,locationId:'park' },
          { kind:'scheduled',start:now + 150 * 60000,end:now + 165 * 60000,h:quiet }
        ]
      }]
    };
    const feed = { feedId:'abcd'.repeat(8),title:'Family',lastRevision:1,scopeMode:'count',scopeValue:20 };
    const projection = buildHouseholdAgendaProjection(week,{ feed,data:[walk,quiet],now,settings });
    const json = JSON.stringify(projection.days);
    const rows = projection.days.flatMap(day=>day.rows);
    const busy = rows.find(row=>row.kind === 'busy');
    const travel = rows.find(row=>row.kind === 'travel');
    const walkRow = rows.find(row=>row.title === 'Park walk');
    const quietRow = rows.find(row=>row.title === 'Desk stretch');
    return {
      json,
      city:projection.currentWeather && projection.currentWeather.city || null,
      currentEmoji:projection.currentWeather && projection.currentWeather.emoji,
      currentTemp:projection.currentWeather && projection.currentWeather.temperature,
      busyTitle:busy && busy.title,
      busyLocation:busy && busy.locationLabel,
      busyWeather:busy && busy.weather,
      travelWeather:travel && travel.weather,
      walkWeather:walkRow && walkRow.weather,
      quietWeather:quietRow && quietRow.weather || null,
      leakedCoords:/homeCityLat|homeCityLng|"lat"|"lng"|40\.7128|-74\.006|40\.7829|-73\.9654/.test(json),
      leakedLocationId:/"locationId"/.test(json),
      walkHid:walkRow && walkRow.hid
    };
  });
  assert(weatherShare.currentEmoji && weatherShare.currentTemp && !weatherShare.city,
    `current feels-like and condition emoji are published beside the clock, with no home city name (${JSON.stringify({city:weatherShare.city,emoji:weatherShare.currentEmoji,temp:weatherShare.currentTemp})})`);
  assert(weatherShare.busyTitle === 'Focus block' && weatherShare.busyLocation === 'Home',
    'busy times and their location names appear on the shared display');
  assert(weatherShare.busyWeather && weatherShare.busyWeather.emoji && weatherShare.busyWeather.temperature,
    'busy times that opt into weather receive the same emoji + feels-like cue');
  assert(weatherShare.travelWeather && weatherShare.walkWeather && !weatherShare.quietWeather,
    'travel and weather-opted items get interval weather; items that did not opt in stay plain');
  assert(!weatherShare.leakedCoords && !weatherShare.leakedLocationId,
    'the compatibility agenda never includes coordinates or location ids');
  assert(weatherShare.walkHid === 'walk-hid','completable glance rows carry hid so another display can apply a live done');

  const weatherCarry = await page.evaluate(()=>{
    const week = householdAgendaEmptyWeek();
    const feed = { feedId:'abcd'.repeat(8),title:'Family',lastRevision:1 };
    const settings = { ...DEFAULT_SORT_SETTINGS,minimalMode:false,homeCityLat:40.71,homeCityLng:-74 };
    const previous = { emoji:'☀️',temperature:'64°' };
    const carried = buildHouseholdAgendaProjection(week,{
      feed,settings,omitReplica:true,previousWeather:previous
    });
    const hidden = buildHouseholdAgendaProjection(week,{
      feed,settings:{ ...settings,minimalMode:true },omitReplica:true,previousWeather:previous
    });
    return {
      emoji:carried.currentWeather && carried.currentWeather.emoji,
      temp:carried.currentWeather && carried.currentWeather.temperature,
      hidden:Boolean(hidden.currentWeather)
    };
  });
  assert(weatherCarry.emoji === '☀️' && weatherCarry.temp === '64°' && !weatherCarry.hidden,
    `a clone without a live forecast still republishes the last weather cue, and minimal mode does not (${JSON.stringify(weatherCarry)})`);

  let createRequestBody = null;
  await page.route('**/v1/agendas',async route=>{
    createRequestBody = route.request().postDataJSON();
    route.fulfill({ status:201,contentType:'application/json',body:JSON.stringify({ id:createRequestBody.id,status:'active',revision:0 }) });
  });
  const ownerFeed = await page.evaluate(async () => {
    saveAgendaFeedRecord(null);
    return createHouseholdAgendaFeed('Secure family agenda');
  });
  // The remainder of this file exercises the glance display sync style, where
  // the phone deliberately withholds the replica so the screen keeps rendering
  // agenda-display.html. New feeds default to full-app clone mode and have
  // their replica contract asserted above.
  ownerFeed.syncMode = 'glance';
  const glanceContract = await page.evaluate(()=>{
    const feed = agendaFeedRecord();
    feed.syncMode = 'glance';
    saveAgendaFeedRecord(feed);
    const now = Date.now();
    const dayBase = dayStart(now);
    const habit = {
      name:'Medication',emoji:'💊',hid:'glance-hid',type:'keepup',target:1,
      logs:[],lastLog:null,breakable:false,durationMinutes:30,locationIds:[]
    };
    const week = { optimized:true,plannerSolveStatus:'optimal',days:[{
      dayBase,dayKey:dateKey(dayBase),weekday:new Date(dayBase).getDay(),isToday:true,
      usedMinutes:30,remainingMinutes:60,
      timeline:[{ kind:'scheduled',start:now + 60 * 60000,end:now + 90 * 60000,h:habit,i:0 }]
    }] };
    const projection = buildHouseholdAgendaProjection(week,{ feed,data:[habit],now });
    return {
      normalized:[
        householdAgendaSyncMode({ syncMode:'glance' }),
        householdAgendaSyncMode({ syncMode:'legacy' }),
        householdAgendaSyncMode({ syncMode:'selected' }),
        householdAgendaSyncMode({ syncMode:'clone' }),
        householdAgendaSyncMode(null)
      ].join(','),
      hasReplica:'replica' in projection,
      dayCount:(projection.days || []).length,
      rowCount:(projection.days || []).reduce((sum,day)=>sum + (day.rows || []).length,0),
      rowMapCount:Object.keys(projection._rowMap || {}).length,
      itemHid:((projection.days || []).flatMap(day=>day.rows || []).find(row=>row.kind === 'item') || {}).hid || '',
      signs:typeof householdAgendaSignature(projection) === 'string'
    };
  });
  assert(glanceContract.normalized === 'glance,glance,selected,clone,clone',
    'glance is a first-class sync style and the old legacy value normalizes onto it');
  assert(!glanceContract.hasReplica,
    'a glance feed publishes no replica block, so the display never installs a Tings library');
  assert(glanceContract.dayCount > 0 && glanceContract.rowCount > 0,
    'a glance feed still publishes the readable agenda projection');
  assert(glanceContract.rowMapCount > 0 && glanceContract.signs,
    'glance rows keep their completion row map, so marking done on the display still reaches the phone');
  assert(glanceContract.itemHid === 'glance-hid','glance rows publish hid for live completion matching');
  assert(createRequestBody && !('viewerCredential' in createRequestBody),'feed creation never registers a permanent viewer credential');
  assert(ownerFeed.currentInvite === undefined,'owner creates no enrollment link or fallback code');
  assert(ownerFeed.reauthDays === 30,'display reauthorization defaults to 30 days');

  const displayContext = await browser.newContext({ timezoneId:'Asia/Tokyo',serviceWorkers:'block',reducedMotion:'reduce' });
  const displayPage = await displayContext.newPage();
  // Shorten only the 5-second undo window (AGENDA_COMPLETION_UNDO_MS = 5000) so
  // expiry and cancel checks run fast without disturbing polling/fetch timers.
  const FAST_UNDO_MS = 400;
  await displayPage.addInitScript(fastMs => {
    const origSetTimeout = window.setTimeout;
    window.setTimeout = function(fn, delay, ...args){
      const ms = Number(delay);
      const mapped = (ms === 5000) ? fastMs : delay;
      return origSetTimeout.call(window, fn, mapped, ...args);
    };
  }, FAST_UNDO_MS);
  let pairingRequest = null;
  let approvalRequest = null;
  let publishedSnapshot = null;
  let agendaReads = 0;
  let completionRequest = null;
  const completionRequests = [];
  // Fake server state: completions stay queued until the owner acks them, and
  // every agenda read returns the queue — that is what lets the display
  // rebuild its completionRowIds after a refresh.
  const serverCompletions = [];
  let completionGate = null;
  let completionResponseStatus = 201;
  let displayAuthorized = true;
  let displayWaiting = false;
  let displayAccessRevokes = 0;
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
  await displayPage.route(`${workerUrl}/v1/agendas/${ownerFeed.feedId}`,route=>{
    agendaReads += 1;
    if(!displayAuthorized){
      route.fulfill({ status:401,contentType:'application/json',body:JSON.stringify({ error:'reauth_required' }) });
      return;
    }
    route.fulfill({ status:200,contentType:'application/json',headers:{ ETag:'"1"' },body:JSON.stringify({
      id:ownerFeed.feedId,status:'active',revision:1,
      sessionExpiresAt:Date.now() + 30 * 86400000,snapshot:displayWaiting ? null : publishedSnapshot,
      pairingId:pairingRequest && pairingRequest.pairingId || null,
      completions:serverCompletions.map(envelope=>({ createdAt:Date.now(),envelope }))
    }) });
  });
  await displayPage.route(`${workerUrl}/v1/agendas/${ownerFeed.feedId}/completions`,async route=>{
    completionRequest = route.request().postDataJSON();
    completionRequests.push(completionRequest);
    if(completionGate) await completionGate;
    // A 201 queues the completion server-side even if the display never learns
    // of it; a failure leaves the server queue untouched.
    if(completionResponseStatus === 201) serverCompletions.push(completionRequest.completion);
    route.fulfill({ status:completionResponseStatus,contentType:'application/json',body:JSON.stringify({
      operationId:completionRequest.completion.operationId,
      rowId:completionRequest.completion.logId,
      createdAt:Date.now()
    }) });
  });
  await displayPage.route(`${workerUrl}/v1/agendas/${ownerFeed.feedId}/display-access`,route=>{
    displayAccessRevokes += 1;
    displayAuthorized = false;
    route.fulfill({ status:200,contentType:'application/json',body:JSON.stringify({ revoked:true }) });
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
      publishedSnapshot = route.request().postDataJSON().snapshot;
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
    return location.hash === '' && approvalHidden && /cannot authorize/i.test(status);
  },ownerPairUrl.href);
  assert(externalCameraRejected,'a system-Camera link is rejected instead of becoming a browser approval fallback');
  const handledInApp = await page.evaluate(url=>handleHouseholdAgendaScannedValue(url),ownerPairUrl.href);
  await page.waitForSelector('#agenda-pair-approval:not([hidden])');
  await page.waitForFunction(()=>!document.getElementById('agenda-pair-approval-code')?.disabled
    || /expired|failed|does not own/i.test(document.getElementById('agenda-pair-approval-status')?.textContent || ''));
  const afterScanLocation = await page.evaluate(()=>location.href);
  assert(handledInApp && afterScanLocation === scannerChecks.before,'in-app scanning opens approval without navigating out of the installed PWA');
  await page.evaluate(() => {
    const now = Date.now();
    const base = dayStart(now);
    const tomorrow = new Date(base);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowBase = tomorrow.getTime();
    saveSortSettings({ ...loadSortSettings(), blockedTimes:[] });
    weekSnapshotForExport = () => ({ optimized:false,days:[{
      dayBase:base,dayKey:dateKey(base),isToday:true,usedMinutes:30,remainingMinutes:0,
      timeline:[
        { kind:'scheduled',start:now + 3600000,end:now + 5400000,h:{
          name:'Medication',emoji:'💊',hid:'med',type:'keepup',target:1,logs:[],breakable:false,locationIds:[]
        }},
        { kind:'scheduled',start:now + 2 * 3600000,end:now + 2 * 3600000 + 1800000,h:{
          name:'Water plants',emoji:'🌱',hid:'water',type:'keepup',target:1,logs:[],breakable:false,locationIds:[]
        }},
        { kind:'scheduled',start:now + 4 * 3600000,end:now + 4 * 3600000 + 1800000,h:{
          name:'Tidy desk',emoji:'🧹',hid:'desk',type:'keepup',target:1,logs:[],breakable:false,locationIds:[]
        }},
        { kind:'scheduled',start:now + 6 * 3600000,end:now + 6 * 3600000 + 1800000,h:{
          name:'Stretch back',emoji:'🧘',hid:'stretch',type:'keepup',target:1,logs:[],breakable:false,locationIds:[]
        }}
      ]
    },{
      dayBase:tomorrowBase,dayKey:dateKey(tomorrowBase),isToday:false,usedMinutes:60,remainingMinutes:0,
      timeline:[
        { kind:'scheduled',start:tomorrowBase + 10 * 3600000,end:tomorrowBase + 10.5 * 3600000,h:{
          name:'Pack tomorrow',emoji:'🎒',hid:'pack',type:'task',logs:[],lastLog:null,breakable:false,locationIds:[]
        }},
        { kind:'scheduled',start:tomorrowBase + 11 * 3600000,end:tomorrowBase + 11.5 * 3600000,h:{
          name:'Tomorrow rhythm',emoji:'🔁',hid:'rhythm',type:'keepup',target:1,logs:[],breakable:false,locationIds:[]
        }}
      ]
    }] });
  });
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
  await page.waitForFunction(()=>document.getElementById('agenda-pair-approval-status')?.textContent.includes('Display authorized')
    && document.getElementById('agenda-pair-approval-confirm')?.hidden);
  assert(approvalRequest && !JSON.stringify(approvalRequest).includes(ownerFeed.contentKey),'owner rotates the content key and sends it only inside the ECDH ciphertext');
  assert(publishedSnapshot && publishedSnapshot.recordKind === 'agenda_snapshot','owner publishes a fresh snapshot under the rotated key');

  await displayPage.evaluate(()=>pollDisplayPairing());
  await displayPage.waitForFunction(()=>document.getElementById('agenda-title')?.textContent === 'Secure family agenda');
  const displayState = await displayPage.evaluate(() => ({
    path:location.pathname,hash:location.hash,title:document.getElementById('agenda-title')?.textContent,
    appLoaded:Boolean(document.getElementById('app')),
    enrollment:localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4') || ''
  }));
  assert(displayState.path.endsWith('/agenda-display.html'),'canonical shared-display URL loads the standalone display');
  assert(displayState.hash === '','display address contains no enrollment secret');
  assert(!displayState.enrollment.includes(displayCode.replace('-','')),'display does not keep the visible confirmation code');
  assert(JSON.parse(displayState.enrollment).pairingId === pairingRequest.pairingId,'display stores the pairing id so a later approval can detect rotation');
  assert(displayState.title === 'Secure family agenda' && !displayState.appLoaded,'standalone display decrypts the feed without loading the main app');
  const tomorrowCompletionUi = await displayPage.evaluate(()=>{
    const rows = [...document.querySelectorAll('.agenda-row')];
    const task = rows.find(row=>row.textContent.includes('Pack tomorrow'));
    const rhythm = rows.find(row=>row.textContent.includes('Tomorrow rhythm'));
    return {
      taskMarkable:Boolean(task && task.querySelector('[data-complete-row]:not([disabled])')),
      rhythmMarkable:Boolean(rhythm && rhythm.querySelector('[data-complete-row]'))
    };
  });
  assert(tomorrowCompletionUi.taskMarkable && !tomorrowCompletionUi.rhythmMarkable,
    `tomorrow tasks can be marked done early while tomorrow recurring habits remain view-only (${JSON.stringify(tomorrowCompletionUi)})`);
  const displayWeatherUi = await displayPage.evaluate(()=>{
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = Date.now();
    renderDisplay({
      title:'Family',
      timezone:tz,
      currentWeather:{ emoji:'☀️', temperature:'64°', city:'Boston' },
      days:[{
        dateKey:displayDateKey(now,tz),weekdayLabel:'today',dateLabel:'Sunday',
        rows:[
          { rowId:'aa'.repeat(8),kind:'busy',title:'Sleep',start:now,end:now + 3600000,locationLabel:'Home',weather:{ emoji:'☁️', temperature:'52°' } },
          { rowId:'bb'.repeat(8),kind:'item',title:'Walk',completable:false,start:now + 3600000,end:now + 5400000,weather:{ emoji:'☀️', temperature:'64°' } }
        ]
      }]
    },{ generatedAt:now },[]);
    const weather = document.getElementById('agenda-weather');
    const busy = document.querySelector('.agenda-row.busy');
    const walk = [...document.querySelectorAll('.agenda-row.item')].find(row=>row.textContent.includes('Walk'));
    return {
      clockWeather:(weather && !weather.hidden && (weather.textContent || '').replace(/\s+/g,' ').trim()) || '',
      clockLabel:weather && weather.getAttribute('aria-label') || '',
      busyTitle:busy && busy.querySelector('b')?.textContent || '',
      busyPlace:busy && busy.querySelector('small')?.textContent || '',
      busyWeather:(busy && busy.querySelector('.agenda-weather-cue')?.textContent || '').replace(/\s+/g,' ').trim(),
      walkWeather:(walk && walk.querySelector('.agenda-weather-cue')?.textContent || '').replace(/\s+/g,' ').trim()
    };
  });
  assert(/☀️/.test(displayWeatherUi.clockWeather) && displayWeatherUi.clockWeather.includes('64°') && !displayWeatherUi.clockWeather.includes('Boston'),
    `the clock shows current feels-like and the condition emoji, never the city name (${displayWeatherUi.clockWeather})`);
  assert(/feels like/.test(displayWeatherUi.clockLabel),'current weather is announced as feels-like');
  assert(displayWeatherUi.busyTitle === 'Sleep' && displayWeatherUi.busyPlace === 'Home' && /☁️/.test(displayWeatherUi.busyWeather) && displayWeatherUi.busyWeather.includes('52°'),
    'busy times render with their label, place name, and weather cue');
  assert(/☀️/.test(displayWeatherUi.walkWeather) && displayWeatherUi.walkWeather.includes('64°'),
    'opted-in items render the same emoji + feels-like cue');
  await displayPage.evaluate(()=>refreshDisplay());
  await displayPage.waitForFunction(()=>document.getElementById('agenda-title')?.textContent === 'Secure family agenda');

  const fullscreenControl = await displayPage.evaluate(()=>({
    standaloneButton:Boolean(document.getElementById('agenda-fullscreen')),
    menuRowHidden:document.getElementById('agenda-menu-fullscreen-row')?.hidden,
    menuButtonLabel:(document.getElementById('agenda-menu-fullscreen')?.textContent || '').trim()
  }));
  assert(!fullscreenControl.standaloneButton && fullscreenControl.menuRowHidden === false && /full screen/i.test(fullscreenControl.menuButtonLabel),
    'fullscreen lives inside the ⋯ menu instead of a standalone header button when the browser supports it');

  await displayPage.click('[data-complete-row]');
  await displayPage.waitForSelector('.agenda-mark.is-done');
  const pendingUi = await displayPage.evaluate(() => ({
    done:Boolean(document.querySelector('.agenda-row.is-complete .agenda-mark.is-done')),
    toastVisible:!document.getElementById('agenda-undo').hidden,
    toastText:document.getElementById('agenda-undo-text')?.textContent || '',
    toastBottom:document.getElementById('agenda-undo').getBoundingClientRect().bottom,
    viewportHeight:window.innerHeight,
    stored:JSON.parse(localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4') || 'null')?.completionRowIds || []
  }));
  assert(pendingUi.done && pendingUi.toastVisible && /Marked .+ done/.test(pendingUi.toastText)
    && !pendingUi.stored.length && !completionRequest,
    'marking done renders the row optimistically behind an undo toast and does not push yet');
  assert(pendingUi.toastBottom <= pendingUi.viewportHeight
    && pendingUi.toastBottom >= pendingUi.viewportHeight - 120,
    'the undo toast stays inside the viewport on the standalone display');

  await displayPage.click('#agenda-undo-button');
  const undoneUi = await displayPage.evaluate(() => ({
    done:Boolean(document.querySelector('.agenda-row.is-complete .agenda-mark.is-done')),
    toastVisible:!document.getElementById('agenda-undo').hidden,
    markable:Boolean(document.querySelector('[data-complete-row]')) && !document.querySelector('[data-complete-row]').disabled
  }));
  assert(!undoneUi.done && !undoneUi.toastVisible && undoneUi.markable && !completionRequest,
    'tapping undo within the window restores the row and no completion is ever sent');

  await displayPage.click('[data-complete-row]');
  await displayPage.waitForSelector('.agenda-mark.is-done');
  await displayPage.waitForFunction(() => {
    const key = typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4';
    const stored = JSON.parse(localStorage.getItem(key) || 'null')?.completionRowIds || [];
    return Boolean(document.getElementById('agenda-undo')?.hidden && stored.length > 0 && document.querySelector('.agenda-row.is-complete .agenda-mark.is-done:not(.is-saving)'));
  }, null, { timeout:3000 });
  const completionUi = await displayPage.evaluate(()=>({
    done:Boolean(document.querySelector('.agenda-row.is-complete .agenda-mark.is-done')),
    label:document.querySelector('.agenda-row.is-complete .agenda-mark.is-done')?.getAttribute('aria-label'),
    toastVisible:!document.getElementById('agenda-undo').hidden,
    stored:JSON.parse(localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4') || 'null')?.completionRowIds || []
  }));
  assert(completionRequest && completionRequest.completion.recordKind === 'agenda_completion','the display submits only an encrypted completion envelope');
  assert(completionRequest.completion.revision === 1 && completionRequest.completion.logId.length === 16,'the completion is bound to the current snapshot and opaque displayed row');
  assert(completionUi.done && /is done/i.test(completionUi.label || '') && completionUi.stored.includes(completionRequest.completion.logId) && !completionUi.toastVisible,'once the undo window expires the display pushes the completion and keeps the row marked done');

  const drainedQueue = serverCompletions.splice(0,serverCompletions.length);
  await displayPage.evaluate(()=>refreshDisplay());
  const keptAfterAckGap = await displayPage.evaluate(()=>{
    const key = typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4';
    return {
      done:Boolean(document.querySelector('.agenda-row.is-complete .agenda-mark.is-done')),
      stored:JSON.parse(localStorage.getItem(key) || 'null')?.completionRowIds || []
    };
  });
  serverCompletions.push(...drainedQueue);
  assert(keptAfterAckGap.done && keptAfterAckGap.stored.includes(completionRequest.completion.logId),
    `a refresh after the queue is drained still keeps the row marked until a newer snapshot drops it (${JSON.stringify(keptAfterAckGap)})`);

  // The undo toast is position:fixed. The screen-fit squash transforms the
  // page content, and a transformed ancestor would otherwise become the
  // toast's containing block — re-anchoring and squashing it to the page box
  // instead of leaving it pinned to the real screen.
  await displayPage.evaluate(()=>{
    const settings = readAgendaAppearance();
    settings.squish = 85;
    writeAgendaAppearance(settings);
    applyAgendaAppearance(settings);
  });
  await displayPage.click('.agenda-day article.agenda-row:nth-of-type(2) [data-complete-row]');
  const squishedToast = await displayPage.evaluate(()=>{
    const toast = document.getElementById('agenda-undo');
    const rect = toast.getBoundingClientRect();
    return {
      squashed:getComputedStyle(document.getElementById('agenda-page')).transform !== 'none',
      visible:!toast.hidden,
      pinnedToViewport:rect.bottom <= window.innerHeight && rect.bottom >= window.innerHeight - 120,
      unsquashed:Math.abs(rect.height / toast.offsetHeight - 1) < 0.05
    };
  });
  await displayPage.click('#agenda-undo-button');
  await displayPage.evaluate(()=>{
    localStorage.removeItem('tings_agenda_appearance_v1');
    applyAgendaAppearance(readAgendaAppearance());
  });
  assert(squishedToast.squashed && squishedToast.visible && squishedToast.pinnedToViewport && squishedToast.unsquashed,
    `the undo toast stays pinned to the viewport at full height while screen fit squashes the page (${JSON.stringify(squishedToast)})`);

  // --- Undo robustness: flush, refresh races, unpublished snapshots, and de-pair races. ---
  completionRequests.length = 0;
  completionRequest = null;
  const waitForRoute = async condition => {
    for(let i = 0;i < 200;i++){
      if(condition()) return true;
      await displayPage.waitForTimeout(25);
    }
    return false;
  };
  const enrollmentKey = await displayPage.evaluate(
    "typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4'"
  );
  const rowIds = await displayPage.evaluate(()=>[...document.querySelectorAll('[data-complete-row]')].map(b=>b.dataset.completeRow));
  const undoState = () => displayPage.evaluate(key=>({
    doneRows:document.querySelectorAll('.agenda-row.is-complete').length,
    toastVisible:!document.getElementById('agenda-undo').hidden,
    stored:JSON.parse(localStorage.getItem(key) || 'null')?.completionRowIds || []
  }),enrollmentKey);

  // Marking a second row must push the first one at once (one pending mark),
  // and undoing the newest mark must leave exactly the flushed push behind.
  await displayPage.click('.agenda-day article.agenda-row:nth-of-type(2) [data-complete-row]');
  let robustnessState = await undoState();
  assert(robustnessState.doneRows === 2 && robustnessState.toastVisible && !completionRequest,
    'a second mark stays pending behind its own undo toast');
  await displayPage.click('.agenda-day article.agenda-row:nth-of-type(3) [data-complete-row]');
  assert(await waitForRoute(()=>completionRequests.length === 1) && completionRequest.completion.logId === rowIds[1],
    'marking another row pushes the previous pending completion immediately');
  robustnessState = await undoState();
  assert(robustnessState.doneRows === 3 && robustnessState.toastVisible,'the flushed row stays done while the newest mark stays undoable');
  await displayPage.click('#agenda-undo-button');
  await displayPage.waitForTimeout(FAST_UNDO_MS + 250);
  robustnessState = await undoState();
  assert(completionRequests.length === 1 && robustnessState.doneRows === 2 && robustnessState.stored.length === 2 && !robustnessState.toastVisible,
    'undoing the newest mark never pushes it while the flushed one stays pushed');

  // A snapshot refresh during the undo window must keep the optimistic state
  // and still push the completion bound to the same snapshot revision.
  await displayPage.click('.agenda-day article.agenda-row:nth-of-type(4) [data-complete-row]');
  await displayPage.evaluate(()=>refreshDisplay());
  robustnessState = await undoState();
  assert(robustnessState.doneRows === 3 && robustnessState.toastVisible,'a refresh during the undo window keeps the row marked and the toast up');
  await displayPage.waitForFunction(key => {
    const stored = JSON.parse(localStorage.getItem(key) || 'null')?.completionRowIds || [];
    return stored.length === 3 && Boolean(document.getElementById('agenda-undo')?.hidden);
  }, enrollmentKey, { timeout:3000 });
  assert(await waitForRoute(()=>completionRequests.length === 2) && completionRequest.completion.logId === rowIds[3]
    && completionRequest.completion.revision === 1 && (await undoState()).stored.length === 3,
    'after a mid-window refresh the delayed push still carries the displayed row and snapshot revision');

  // Clearing the published snapshot mid-window must drop the toast and never push.
  await displayPage.click('.agenda-day article.agenda-row:nth-of-type(3) [data-complete-row]');
  robustnessState = await undoState();
  assert(robustnessState.doneRows === 4 && robustnessState.toastVisible,'the unmarked row accepts a fresh pending mark');
  displayWaiting = true;
  await displayPage.evaluate(()=>refreshDisplay());
  robustnessState = await undoState();
  // Waiting for a publish renders no rows, so the dropped mark must also take
  // the optimistic done styling with it.
  assert(!robustnessState.toastVisible && robustnessState.doneRows === 0,'an unpublished snapshot drops a pending mark, its toast, and the done styling');
  await displayPage.waitForTimeout(FAST_UNDO_MS + 250);
  assert(completionRequests.length === 2,'a pending mark dropped by an unpublished snapshot is never pushed');
  displayWaiting = false;
  await displayPage.evaluate(()=>refreshDisplay());
  assert(await displayPage.evaluate(()=>Boolean(document.querySelector('.agenda-day article.agenda-row:nth-of-type(3) [data-complete-row]:not([disabled])'))),
    'republishing makes the dropped row markable again');

  // Authorization cleared while the push is in flight: neither a 201 nor a
  // failure may resurrect the cleared enrollment or repaint the agenda.
  const enrollmentBeforeRace = await displayPage.evaluate(key=>localStorage.getItem(key),enrollmentKey);
  const raceCheck = () => displayPage.evaluate(key=>({
    enrollment:localStorage.getItem(key),
    rows:document.querySelectorAll('.agenda-row').length,
    toastVisible:!document.getElementById('agenda-undo').hidden
  }),enrollmentKey);
  for(const raceStatus of [500,201]){
    completionResponseStatus = raceStatus;
    const pushesBefore = completionRequests.length;
    let gateRelease;
    completionGate = new Promise(resolve=>{ gateRelease = resolve; });
    await displayPage.click('.agenda-day article.agenda-row:nth-of-type(3) [data-complete-row]');
    await displayPage.waitForSelector('.agenda-mark.is-saving');
    assert(await waitForRoute(()=>completionRequests.length === pushesBefore + 1),'the delayed push is in flight');
    await displayPage.evaluate(()=>{
      window.__origBeginDisplayPairing = beginDisplayPairing;
      beginDisplayPairing = async ()=>{};
      clearDisplayAuthorization('reauth');
    });
    let raceState = await raceCheck();
    assert(raceState.enrollment === null && raceState.rows === 0 && !raceState.toastVisible,'clearing authorization mid-push removes the enrollment and the agenda');
    gateRelease();
    completionGate = null;
    await displayPage.waitForTimeout(300);
    raceState = await raceCheck();
    assert(raceState.enrollment === null && raceState.rows === 0,
      `a push finishing ${raceStatus === 201 ? 'successfully' : 'in failure'} after de-pairing does not resurrect the enrollment or repaint the agenda`);
    await displayPage.evaluate(()=>{ beginDisplayPairing = window.__origBeginDisplayPairing; });
    await displayPage.evaluate(({ key,enrollment })=>{
      localStorage.setItem(key,enrollment);
      _displayFeed = JSON.parse(enrollment);
      return refreshDisplay();
    },{ key:enrollmentKey,enrollment:enrollmentBeforeRace });
  }
  completionResponseStatus = 201;
  robustnessState = await undoState();
  assert(robustnessState.doneRows === 4 && robustnessState.stored.length === 4 && !robustnessState.toastVisible,
    `the display recovers normally once the enrollment is restored after the de-pair races (${JSON.stringify(robustnessState)})`);

  // A hung push must hit the deadline and surface as a retryable error
  // instead of leaving the row in the saving state forever.
  await displayPage.route('**/hang-forever',()=>{});
  const hungFetch = await displayPage.evaluate(async ()=>{
    try{
      await shareFetch('/v1/hang-forever',{ credential:'probe',timeoutMs:150 });
      return { threw:false };
    }catch(error){
      return { threw:true,timedOut:Boolean(error && error.timedOut),code:error && error.message };
    }
  });
  await displayPage.unroute('**/hang-forever');
  assert(hungFetch.threw && hungFetch.timedOut && hungFetch.code === 'share_timeout',
    `a hung push aborts at the deadline into a retryable error instead of pending forever (${JSON.stringify(hungFetch)})`);

  const displayPresentation = await displayPage.evaluate(() => {
    const rowTime = document.querySelector('.agenda-row time');
    const firstRow = document.querySelector('.agenda-row');
    const rowChildren = firstRow ? [...firstRow.children].map(child=>child.className || child.tagName.toLowerCase()) : [];
    const startLine = rowTime ? rowTime.querySelector('.agenda-time-start') : null;
    const endLine = rowTime ? rowTime.querySelector('.agenda-time-end') : null;
    const hide = document.getElementById('agenda-hide');
    hide.click();
    const wallpaper = document.getElementById('agenda-wallpaper');
    const hiddenAfterTap = !wallpaper.hidden && document.getElementById('agenda-page').hidden;
    wallpaper.click();
    wallpaper.click();
    const stillHiddenAfterTwoTaps = !wallpaper.hidden;
    wallpaper.click();
    return {
      columnStack:rowTime ? getComputedStyle(rowTime).flexDirection === 'column' : false,
      startCopy:startLine ? startLine.textContent : '',
      endCopy:endLine ? endLine.textContent : '',
      endSmallerThanStart:Boolean(startLine && endLine) &&
        parseFloat(getComputedStyle(startLine).fontSize) > parseFloat(getComputedStyle(endLine).fontSize),
      clockCopy:(document.getElementById('agenda-clock')?.textContent || '').trim(),
      rowChildren,
      hiddenAfterTap,
      stillHiddenAfterTwoTaps,
      restoredAfterTripleTap:wallpaper.hidden && !document.getElementById('agenda-page').hidden,
      wallpaperPreferenceCleared:localStorage.getItem('tings_agenda_wallpaper_v1') === null
    };
  });
  assert(/\d{1,2}:\d{2}/.test(displayPresentation.startCopy) && /^→ \d{1,2}:\d{2}/.test(displayPresentation.endCopy),'the start time leads and the end time follows it on its own muted line');
  assert(displayPresentation.columnStack && displayPresentation.endSmallerThanStart,'the end time renders below the start time in a smaller size');
  assert(/\d{1,2}:\d{2}/.test(displayPresentation.clockCopy),'the agenda header shows the current time');
  assert(/^agenda-mark/.test(displayPresentation.rowChildren[0] || '') && displayPresentation.rowChildren[1] === 'agenda-row-copy' && displayPresentation.rowChildren[2] === 'time','shared rows follow the Tings order: emoji, item copy, then schedule time');
  assert(displayPresentation.hiddenAfterTap && displayPresentation.stillHiddenAfterTwoTaps && displayPresentation.restoredAfterTripleTap && displayPresentation.wallpaperPreferenceCleared,
    'one tap hides the agenda and three taps on the night clock restore it and clear the persisted privacy screen');

  const displaySwipe = await displayPage.evaluate(async () => {
    if(typeof TouchEvent !== 'function' || typeof Touch !== 'function') return { skipped:true };
    const make = (x,y) => {
      try{ return new Touch({ identifier:1,target:document.body,clientX:x,clientY:y }); }
      catch(_){ return null; }
    };
    const swipe = (fromX,toX) => {
      const start = make(fromX,300);
      const end = make(toX,300);
      if(!start || !end) return false;
      document.body.dispatchEvent(new TouchEvent('touchstart',{ touches:[start],bubbles:true }));
      document.body.dispatchEvent(new TouchEvent('touchend',{ changedTouches:[end],bubbles:true }));
      return true;
    };
    if(!swipe(420,140)) return { skipped:true };
    const wallpaper = document.getElementById('agenda-wallpaper');
    const agendaPage = document.getElementById('agenda-page');
    const nightShown = !wallpaper.hidden && agendaPage.hidden;
    if(!swipe(140,420)) return { skipped:true };
    const stillHiddenAfterSwipeRight = !wallpaper.hidden && agendaPage.hidden;
    setDisplayWallpaper(false,{ focus:false });
    return { skipped:false,nightShown,stillHiddenAfterSwipeRight,restored:wallpaper.hidden };
  });
  assert(displaySwipe.skipped || (displaySwipe.nightShown && displaySwipe.stillHiddenAfterSwipeRight && displaySwipe.restored),
    'swiping left hides the agenda behind the night clock and a swipe never brings it back');

  const displaySettings = await displayPage.evaluate(() => {
    const storedBefore = JSON.parse(localStorage.getItem('tings_agenda_appearance_v1') || 'null');
    const defaultDark = document.documentElement.dataset.theme === 'dark';
    const moreLabel = (document.getElementById('agenda-more').textContent || '').trim();
    document.getElementById('agenda-more').click();
    const menu = document.getElementById('agenda-menu');
    const opened = !menu.hidden && document.getElementById('agenda-more').getAttribute('aria-expanded') === 'true';
    document.querySelector('[data-theme-opt="light"]').click();
    const lightApplied = document.documentElement.dataset.theme === 'light';
    const fontBefore = document.documentElement.dataset.font;
    document.getElementById('agenda-font-plus').click();
    const fontStepped = {
      applied:document.documentElement.dataset.font,
      stored:JSON.parse(localStorage.getItem('tings_agenda_appearance_v1') || 'null')?.font
    };
    document.getElementById('agenda-font-minus').click();
    document.getElementById('agenda-fit-minus').click();
    const fitStepped = {
      applied:document.documentElement.dataset.squish,
      squashed:getComputedStyle(document.getElementById('agenda-page')).transform !== 'none'
    };
    document.getElementById('agenda-fit-plus').click();
    const fitRestored = document.documentElement.dataset.squish === '100' && getComputedStyle(document.getElementById('agenda-page')).transform === 'none';
    return {
      nothingStored:!storedBefore,defaultDark,moreLabel,fontBefore,
      opened,lightApplied,fontStepped,fitStepped,fitRestored,
      persistedTheme:JSON.parse(localStorage.getItem('tings_agenda_appearance_v1') || 'null')?.theme
    };
  });
  assert(displaySettings.nothingStored && displaySettings.defaultDark && displaySettings.opened && displaySettings.lightApplied &&
    displaySettings.persistedTheme === 'light' && displaySettings.moreLabel === '⋯' &&
    displaySettings.fontBefore === '100' && displaySettings.fontStepped.applied === '105' && displaySettings.fontStepped.stored === 105 &&
    displaySettings.fitStepped.applied === '99' && displaySettings.fitStepped.squashed && displaySettings.fitRestored,
    'fresh displays default to dark at 100% text; the ⋯ menu switches theme and the − / + steppers adjust text size and screen fit');

  const toggleFullscreenFromMenu = async () => {
    await displayPage.click('#agenda-menu-fullscreen');
    try{ await displayPage.waitForFunction(() => document.fullscreenElement !== null,null,{ timeout:3000 }); }catch(_){}
    const on = await displayPage.evaluate(()=>({
      pressed:document.getElementById('agenda-menu-fullscreen').getAttribute('aria-pressed'),
      active:document.fullscreenElement !== null
    }));
    await displayPage.click('#agenda-menu-fullscreen');
    try{ await displayPage.waitForFunction(() => document.fullscreenElement === null,null,{ timeout:3000 }); }catch(_){}
    const off = await displayPage.evaluate(()=>({
      pressed:document.getElementById('agenda-menu-fullscreen').getAttribute('aria-pressed'),
      active:document.fullscreenElement === null
    }));
    return { on,off };
  };
  const displayFullscreen = await toggleFullscreenFromMenu();
  assert(displayFullscreen.on.pressed === 'true' && displayFullscreen.on.active &&
    displayFullscreen.off.pressed === 'false' && displayFullscreen.off.active,
    'the ⋯ menu fullscreen control enters and leaves fullscreen');

  await displayPage.click('#agenda-updated');
  const menuClosedAfterOutsideClick = await displayPage.evaluate(()=>document.getElementById('agenda-menu').hidden);
  assert(menuClosedAfterOutsideClick,'clicking outside the ⋯ menu closes it');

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
      feedId,contentKey,ownerCredential,lastRevision:4,title:'Shared display',
      rowMaps:[{ revision:4,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:4,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:4,completions:[{ createdAt:now,envelope }] } });
    _agendaCompletionSyncAt = 0;
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      const saved = load()[0];
      const log = normalizeLogs(saved.logs).find(entry=>entry && typeof entry === 'object' && entry.operationId === operationId);
      return {
        changed:synced.changed,
        ack:synced.operationIds.includes(operationId),
        done:isTaskDone(saved),
        source:log && log.source,
        rowExcluded:synced.completedRowKeys.has(`${habit.hid}|${now}`)
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(inboundSync.changed && inboundSync.ack && inboundSync.done,'the owner turns an authenticated display completion into a real local task completion');
  assert(inboundSync.source === 'shared_display' && inboundSync.rowExcluded,`the imported log is idempotently tagged and its old displayed row is suppressed during republish (${JSON.stringify(inboundSync)})`);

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
      feedId,contentKey,ownerCredential,lastRevision:5,title:'Shared display',
      rowMaps:[{ revision:5,rows:{ [rowId]:{ hid:habit.hid,dayBase:tomorrowBase,start:plannedAt,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:5,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:5,completions:[{ createdAt:now,envelope }] } });
    _agendaCompletionSyncAt = 0;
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
      feedId,contentKey,ownerCredential,lastRevision:8,title:'Shared display',
      rowMaps:[{ revision:8,rows:{ [rowId]:{ hid:habit.hid,dayBase:dayStart(now),start:now,minutes:20 } } }]
    };
    saveAgendaFeedRecord(feed);
    const payload = { schemaVersion:1,action:'complete',operationId,rowId };
    const envelope = await shareEncrypt(contentKey,payload,{
      schemaVersion:1,recordKind:'agenda_completion',objectId:feedId,revision:4,operationId,logId:rowId
    });
    const original = shareFetch;
    shareFetch = async ()=>({ body:{ revision:8,completions:[{ createdAt:now,envelope }] } });
    _agendaCompletionSyncAt = 0;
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
      feedId,contentKey,ownerCredential,lastRevision:4,title:'Shared display',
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
    _agendaCompletionSyncAt = Date.now();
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

  const queuedPublish = await page.evaluate(async ()=>{
    const now = Date.now();
    const base = dayStart(now);
    const contentKey = shareRandomHex(32);
    const feed = {
      feedId:'abba'.repeat(8),contentKey,ownerCredential:'77'.repeat(32),lastRevision:0,
      title:'Queue test',lastPublishedAt:null,scopeMode:'count',scopeValue:20,rowMaps:[]
    };
    const makeWeek = name=>({ optimized:false,days:[{
      dayBase:base,dayKey:dateKey(base),isToday:true,usedMinutes:20,remainingMinutes:0,
      timeline:[{ kind:'scheduled',start:now + 3600000,end:now + 4800000,h:{
        hid:`${name}-hid`,name,type:'task',logs:[],lastLog:null,breakable:false,locationIds:[]
      }}]
    }] });
    const originalFetch = shareFetch;
    const originalFeed = agendaFeedRecord();
    const published = [];
    let revision = 0;
    let releaseFirst;
    const firstGate = new Promise(resolve=>{ releaseFirst = resolve; });
    shareFetch = async (_path,opts={})=>{
      if(opts.method === 'PUT'){
        const projection = await shareDecrypt(contentKey,opts.body.snapshot);
        published.push(projection.days.flatMap(day=>day.rows.map(row=>row.title)));
        if(published.length === 1) await firstGate;
        revision += 1;
        return { body:{ revision,status:'active' } };
      }
      return { body:{ revision,completions:[] } };
    };
    saveAgendaFeedRecord(feed);
    _agendaPublishInFlight = false;
    _agendaPublishQueued = false;
    _agendaPublishQueuedForce = false;
    _pendingAgendaWeek = makeWeek('first');
    startHouseholdAgendaPublish();
    while(published.length < 1) await new Promise(resolve=>setTimeout(resolve,0));
    _pendingAgendaWeek = makeWeek('latest');
    startHouseholdAgendaPublish();
    releaseFirst();
    const deadline = Date.now() + 3000;
    while((_agendaPublishInFlight || _agendaPublishQueued || _pendingAgendaWeek) && Date.now() < deadline){
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    const result = { published,revision,inFlight:_agendaPublishInFlight,pending:Boolean(_pendingAgendaWeek) };
    shareFetch = originalFetch;
    saveAgendaFeedRecord(originalFeed);
    return result;
  });
  assert(queuedPublish.published.length === 2
    && queuedPublish.published[0].includes('first')
    && queuedPublish.published[1].includes('latest')
    && queuedPublish.revision === 2 && !queuedPublish.inFlight && !queuedPublish.pending,
  `a newer agenda queued during an in-flight publish is sent after it instead of being dropped (${JSON.stringify(queuedPublish)})`);

  const unchangedPublish = await page.evaluate(async ()=>{
    const now = Date.now();
    const base = dayStart(now);
    const contentKey = shareRandomHex(32);
    const habit = normalize([{
      hid:generateHabitId(),name:'Stable sync',type:'task',logs:[],lastLog:null,
      durationMinutes:20,breakable:false,locationIds:[]
    }])[0];
    const week = { optimized:false,days:[{
      dayBase:base,dayKey:dateKey(base),isToday:true,usedMinutes:20,remainingMinutes:0,
      timeline:[{kind:'scheduled',start:now + 3600000,end:now + 4800000,h:habit}]
    }] };
    const feed = {
      feedId:'faded00dfaded00dfaded00dfaded00d',contentKey,ownerCredential:'88'.repeat(32),ownerId:'99'.repeat(8),
      lastRevision:0,title:'Stable test',lastPublishedAt:null,scopeMode:'count',scopeValue:20,syncMode:'clone',rowMaps:[]
    };
    const originalFetch = shareFetch;
    const originalFeed = agendaFeedRecord();
    let revision = 0;
    let puts = 0;
    shareFetch = async (_path,opts={})=>{
      if(opts.method === 'PUT'){
        puts += 1;
        revision += 1;
        return {body:{revision,status:'active'}};
      }
      return {body:{revision,completions:[]}};
    };
    saveAgendaFeedRecord(feed);
    _lastAgendaProjectionSig = '';
    _agendaCompletionSyncAt = 0;
    try{
      const first = await publishHouseholdAgendaNow(week,{data:[habit],forceCompletionSync:true});
      _lastAgendaProjectionSig = '';
      _agendaCompletionSyncAt = 0;
      const second = await publishHouseholdAgendaNow(week,{data:[habit],forceCompletionSync:true});
      return {
        puts,
        revision:Number(second && second.lastRevision),
        persistedDigest:/^[0-9a-f]{64}$/.test(String(first && first.lastProjectionSig || '')),
        stableRowId:first && second && first.replicaRowIds[habit.hid] === second.replicaRowIds[habit.hid]
      };
    }finally{
      shareFetch = originalFetch;
      saveAgendaFeedRecord(originalFeed);
      _lastAgendaProjectionSig = '';
    }
  });
  assert(unchangedPublish.puts === 1 && unchangedPublish.revision === 1
    && unchangedPublish.persistedDigest && unchangedPublish.stableRowId,
  `an unchanged periodic check reuses its persisted digest and does not upload another snapshot (${JSON.stringify(unchangedPublish)})`);

  const cloneLibraryRace = await page.evaluate(async ()=>{
    const now = Date.now();
    const base = dayStart(now);
    const contentKey = shareRandomHex(32);
    const replicaKey = shareRandomHex(32);
    const glanceId = 'aa'.repeat(16);
    const cloneId = 'bb'.repeat(16);
    const habit = normalize([{
      hid:generateHabitId(),name:'Cloned library',type:'keepup',target:1,logs:[],lastLog:null,
      durationMinutes:20,breakable:false,locationIds:[]
    }])[0];
    const week = { optimized:false,days:[{
      dayBase:base,dayKey:dateKey(base),isToday:true,usedMinutes:20,remainingMinutes:0,
      timeline:[{kind:'scheduled',start:now + 3600000,end:now + 4800000,h:habit}]
    }] };
    const feed = {
      feedId:'c1c1'.repeat(8),contentKey,replicaKey,ownerCredential:'11'.repeat(32),
      ownerId:'22'.repeat(8),lastRevision:0,title:'Race test',lastPublishedAt:null,
      scopeMode:'count',scopeValue:20,syncMode:'glance',rowMaps:[],
      devices:[{ pairingId:glanceId,syncMode:'glance',pairedAt:now }]
    };
    const originalFetch = shareFetch;
    const originalFeed = agendaFeedRecord();
    const published = [];
    let revision = 0;
    let releaseFirst;
    const firstGate = new Promise(resolve=>{ releaseFirst = resolve; });
    shareFetch = async (_path,opts={})=>{
      if(opts.method === 'PUT'){
        const projection = await shareDecrypt(contentKey,opts.body.snapshot);
        published.push({
          hasReplica:Boolean(projection.replica),
          hasEnvelope:Boolean(opts.body.replica && opts.body.replica.ciphertext),
          nestedEnvelope:Boolean(projection.replicaEnvelope && projection.replicaEnvelope.ciphertext)
        });
        if(published.length === 1) await firstGate;
        revision += 1;
        return { body:{ revision,status:'active' } };
      }
      return { body:{ revision,completions:[],sessions:[
        { pairingId:glanceId },{ pairingId:cloneId }
      ] } };
    };
    saveAgendaFeedRecord(feed);
    _lastAgendaProjectionSig = '';
    _agendaCompletionSyncAt = 0;
    try{
      const first = publishHouseholdAgendaNow(week,{ data:[habit],manual:true });
      while(published.length < 1) await new Promise(resolve=>setTimeout(resolve,0));
      const live = agendaFeedRecord();
      live.syncMode = 'clone';
      live.devices = [
        { pairingId:glanceId,syncMode:'glance',pairedAt:now },
        { pairingId:cloneId,syncMode:'clone',pairedAt:now }
      ];
      saveAgendaFeedRecord(live);
      releaseFirst();
      await first;
      const devicesAfter = householdAgendaDevices(agendaFeedRecord()).map(item=>item.syncMode).sort();
      _agendaCompletionSyncAt = 0;
      const second = await publishHouseholdAgendaNow(week,{ data:[habit],manual:true });
      const last = published[published.length - 1] || {};
      return {
        devicesAfter,
        firstHadEnvelope:Boolean(published[0] && published[0].hasEnvelope),
        lastHadEnvelope:Boolean(last.hasEnvelope),
        lastHadPlainReplica:Boolean(last.hasReplica),
        revision:Number(second && second.lastRevision),
        liveStyle:householdAgendaLibraryStyle(agendaFeedRecord())
      };
    }finally{
      shareFetch = originalFetch;
      saveAgendaFeedRecord(originalFeed);
      _lastAgendaProjectionSig = '';
    }
  });
  assert(cloneLibraryRace.devicesAfter.join(',') === 'clone,glance',
    `a glance publish in flight does not wipe a clone pairing that landed while it was encrypting (${JSON.stringify(cloneLibraryRace)})`);
  assert(cloneLibraryRace.liveStyle === 'clone' && cloneLibraryRace.lastHadEnvelope && !cloneLibraryRace.lastHadPlainReplica,
    `after clone pairing the next snapshot carries a sibling sealed library instead of a glance-only agenda (${JSON.stringify(cloneLibraryRace)})`);

  const cloneWithoutWeek = await page.evaluate(async ()=>{
    const contentKey = shareRandomHex(32);
    const replicaKey = shareRandomHex(32);
    const habit = normalize([{
      hid:generateHabitId(),name:'No week yet',type:'keepup',target:1,logs:[],lastLog:null,
      durationMinutes:15,breakable:false,locationIds:[]
    }])[0];
    const feed = {
      feedId:'d2d2'.repeat(8),contentKey,replicaKey,ownerCredential:'33'.repeat(32),
      ownerId:'44'.repeat(8),lastRevision:0,title:'Pending week',syncMode:'clone',
      devices:[{ pairingId:'cc'.repeat(16),syncMode:'clone',pairedAt:Date.now() }],
      rowMaps:[]
    };
    const originalFetch = shareFetch;
    const originalFeed = agendaFeedRecord();
    const originalWeek = weekSnapshotForExport;
    let sealed = null;
    let sealedReplica = null;
    shareFetch = async (_path,opts={})=>{
      if(opts.method === 'PUT'){
        sealed = opts.body.snapshot;
        sealedReplica = opts.body.replica || null;
        return { body:{ revision:1,status:'active' } };
      }
      return { body:{ revision:0,completions:[] } };
    };
    weekSnapshotForExport = ()=>null;
    saveAgendaFeedRecord(feed);
    _lastAgendaProjectionSig = '';
    _agendaCompletionSyncAt = 0;
    try{
      const published = await publishHouseholdAgendaNow(null,{ data:[habit],manual:true });
      const projection = sealed ? await shareDecrypt(contentKey,sealed) : null;
      const replica = sealedReplica
        ? await shareDecrypt(replicaKey,sealedReplica)
        : (projection && projection.replicaEnvelope
          ? await shareDecrypt(replicaKey,projection.replicaEnvelope)
          : null);
      return {
        published:Boolean(published),
        nestedEnvelope:Boolean(projection && projection.replicaEnvelope),
        name:replica && replica.items && replica.items[0] && replica.items[0].habit
          ? replica.items[0].habit.name : '',
        mode:replica && replica.mode
      };
    }finally{
      shareFetch = originalFetch;
      weekSnapshotForExport = originalWeek;
      saveAgendaFeedRecord(originalFeed);
      _lastAgendaProjectionSig = '';
    }
  });
  assert(cloneWithoutWeek.published && cloneWithoutWeek.mode === 'clone' && cloneWithoutWeek.name === 'No week yet'
    && !cloneWithoutWeek.nestedEnvelope,
    `a personal clone still receives the library when the owner week planner is not ready (${JSON.stringify(cloneWithoutWeek)})`);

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
      feedId,contentKey,ownerCredential,lastRevision:9,title:'Shared display',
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
    _agendaCompletionSyncAt = 0;
    try{
      const synced = await syncHouseholdAgendaCompletions(feed,{ force:true });
      const saved = load()[0];
      return {
        changed:synced.changed,
        acknowledged:synced.operationIds.includes(operationId),
        rowExcluded:synced.completedRowKeys.has(`${habit.hid}|${now}`),
        completed:completedOnDay(saved,dayStart(now))
      };
    }finally{
      shareFetch = original;
    }
  });
  assert(!corruptInbound.changed && !corruptInbound.acknowledged && !corruptInbound.rowExcluded && !corruptInbound.completed,
    `corrupt encrypted completions fail closed without hiding or completing the row (${JSON.stringify(corruptInbound)})`);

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

  await displayPage.click('#agenda-more');
  await displayPage.click('#agenda-passcode-set');
  await displayPage.fill('#agenda-passcode-input','2468');
  await displayPage.fill('#agenda-passcode-confirm','2468');
  await displayPage.click('#agenda-passcode-submit');
  await displayPage.waitForFunction(()=>document.getElementById('agenda-passcode-modal')?.hidden);
  const storedPasscode = await displayPage.evaluate(()=>localStorage.getItem('tings_agenda_passcode_v1') || '');
  assert(/^[\s\S]+$/.test(storedPasscode) && !storedPasscode.includes('2468') && /^[0-9a-f]{64}$/.test(JSON.parse(storedPasscode).hash),
    'the optional four-digit passcode is salted and hashed instead of stored as plaintext');

  const openUnlock = () => displayPage.evaluate(()=>{
    _displaySwipedAt = 0;
    document.getElementById('agenda-hide').click();
    const wallpaper = document.getElementById('agenda-wallpaper');
    wallpaper.click();wallpaper.click();wallpaper.click();
  });
  await openUnlock();
  const lockedAfterTripleTap = await displayPage.evaluate(()=>({
    modal:!document.getElementById('agenda-passcode-modal').hidden,
    wallpaper:!document.getElementById('agenda-wallpaper').hidden,
    page:document.getElementById('agenda-page').hidden
  }));
  assert(lockedAfterTripleTap.modal && lockedAfterTripleTap.wallpaper && lockedAfterTripleTap.page,
    `three taps request the passcode without revealing the agenda when the option is enabled (${JSON.stringify(lockedAfterTripleTap)})`);
  await displayPage.fill('#agenda-passcode-input','2468');
  await displayPage.click('#agenda-passcode-submit');
  await displayPage.waitForFunction(()=>document.getElementById('agenda-wallpaper')?.hidden);
  assert(await displayPage.evaluate(()=>JSON.parse(localStorage.getItem('tings_agenda_passcode_v1')).failures === 0),
    'the correct passcode reveals the agenda and resets the attempt counter');

  await openUnlock();
  for(const [index,wrong] of ['1111','2222'].entries()){
    await displayPage.fill('#agenda-passcode-input',wrong);
    await displayPage.click('#agenda-passcode-submit');
    await displayPage.waitForFunction(expected=>{
      const stored = JSON.parse(localStorage.getItem('tings_agenda_passcode_v1') || 'null');
      return stored && stored.failures === expected;
    },index + 1);
  }
  const twoFailures = await displayPage.evaluate(()=>({
    failures:JSON.parse(localStorage.getItem('tings_agenda_passcode_v1')).failures,
    enrollment:Boolean(localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4')),
    status:document.getElementById('agenda-passcode-status').textContent || ''
  }));
  assert(twoFailures.failures === 2 && twoFailures.enrollment && /1 attempt remaining/.test(twoFailures.status),
    'the first two wrong passcodes keep the display paired and show the remaining attempt');
  await displayPage.fill('#agenda-passcode-input','3333');
  await displayPage.click('#agenda-passcode-submit');
  await displayPage.waitForFunction(key=>localStorage.getItem(key) === null,
    typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4');
  // The revoke fetch and the failure counter settle independently of the local
  // erase; give both a moment before reading the lockout state.
  await displayPage.waitForFunction(()=>{
    try{return (JSON.parse(localStorage.getItem('tings_agenda_passcode_v1') || 'null') || {}).failures === 3;}catch(_){return false;}
  });
  for(let i = 0; i < 100 && displayAccessRevokes === 0; i++)await new Promise(r=>setTimeout(r,20));
  const passcodeLockout = await displayPage.evaluate(()=>({
    enrollment:localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4'),
    agendaHidden:document.getElementById('agenda-page').hidden,
    pairingVisible:!document.getElementById('agenda-enroll').hidden,
    failures:JSON.parse(localStorage.getItem('tings_agenda_passcode_v1')).failures
  }));
  assert(displayAccessRevokes === 1 && passcodeLockout.enrollment === null && !passcodeLockout.agendaHidden
    && passcodeLockout.pairingVisible && passcodeLockout.failures === 3,
  'the third wrong passcode revokes the Worker session, erases local access, and requires pairing again');

  displayAuthorized = false;
  await displayPage.evaluate(()=>refreshDisplay());
  const clearedState = await displayPage.evaluate(() => ({
    text:document.getElementById('agenda-root')?.textContent || '',
    enrollment:localStorage.getItem(typeof AGENDA_DISPLAY_KEY !== 'undefined' ? AGENDA_DISPLAY_KEY : 'tings_agenda_display_v4'),
    pairingVisible:!document.getElementById('agenda-enroll')?.hidden
  }));
  assert(clearedState.enrollment === null && !clearedState.text.includes('Medication'),'reauthorization failure erases the cached credential, key, and agenda');
  assert(clearedState.pairingVisible,'expired access immediately returns to QR reauthorization');
  await displayContext.close();

  const legacyConfig = fs.readFileSync(path.join(__dirname,'../js/config.js'),'utf8')
    .replace(/\nconst SHARE_WORKER_PRODUCTION_URL[\s\S]*?const AGENDA_SHARE_DAYS = 2;\n/,'\n');
  const skewContext = await browser.newContext();
  const skewPage = await skewContext.newPage();
  const skewErrors = [];
  skewPage.on('pageerror',error=>skewErrors.push(String(error)));
  await skewPage.route('**/js/config.js',route=>route.fulfill({ status:200,contentType:'application/javascript',body:legacyConfig }));
  await skewPage.goto(baseUrl,{ waitUntil:'load' });
  await skewPage.waitForFunction(()=>typeof shareWorkerBaseUrl === 'function' && typeof agendaFeedRecord === 'function');
  await skewPage.waitForTimeout(100);
  const skewWorkerUrl = await skewPage.evaluate(()=>shareWorkerBaseUrl());
  assert(skewErrors.every(message=>!/SHARE_STATE_KEY|SHARE_WORKER_URL|AGENDA_SHARE_DAYS|AGENDA_DISPLAY_KEY/.test(message)),'survives one-version cached config skew');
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
  const migratePage = await guardContext.newPage();
  await migratePage.route(/habits-share/,route=>{
    const url = route.request().url();
    if(url.includes('/v1/agenda-pairings') && route.request().method() === 'POST'){
      route.fulfill({
        status:201,contentType:'application/json',
        body:JSON.stringify({ pairingId:'00'.repeat(16),expiresAt:Date.now() + 30000 })
      });
      return;
    }
    route.fulfill({
      status:200,contentType:'application/json',
      body:JSON.stringify({ snapshot:null,revision:0,status:'active',sessionExpiresAt:Date.now() + 86400000 })
    });
  });
  await migratePage.goto(displayUrl,{ waitUntil:'load' });
  await migratePage.evaluate(()=>{
    localStorage.setItem('tings_agenda_display_v1',JSON.stringify({
      feedId:'a'.repeat(32),contentKey:'b'.repeat(64),viewerCredential:'legacy-link'
    }));
    localStorage.setItem('tings_agenda_display_v2',JSON.stringify({
      feedId:'c'.repeat(32),contentKey:'d'.repeat(64),deviceCredential:'e'.repeat(64)
    }));
    localStorage.setItem('tings_agenda_display_v3',JSON.stringify({
      feedId:'c'.repeat(32),contentKey:'d'.repeat(64),deviceCredential:'e'.repeat(64)
    }));
    localStorage.removeItem('tings_agenda_display_v4');
  });
  await migratePage.reload({ waitUntil:'load' });
  const migrated = await migratePage.evaluate(()=>({
    v1:localStorage.getItem('tings_agenda_display_v1'),
    v2:localStorage.getItem('tings_agenda_display_v2'),
    v3:localStorage.getItem('tings_agenda_display_v3'),
    v4:JSON.parse(localStorage.getItem('tings_agenda_display_v4') || 'null')
  }));
  assert(!migrated.v1 && !migrated.v2 && !migrated.v3,'legacy display keys including v3 are deleted on boot');
  assert(!migrated.v4,'stale v3 sessions fail closed instead of migrating a displaced display');

  await migratePage.evaluate(()=>{
    localStorage.setItem('tings_agenda_display_v2',JSON.stringify({
      feedId:'f'.repeat(32),contentKey:'g'.repeat(64),deviceCredential:'h'.repeat(64),viewerCredential:'link'
    }));
    localStorage.removeItem('tings_agenda_display_v4');
  });
  await migratePage.reload({ waitUntil:'load' });
  const rejectedLegacy = await migratePage.evaluate(()=>({
    v2:localStorage.getItem('tings_agenda_display_v2'),
    v4:localStorage.getItem('tings_agenda_display_v4')
  }));
  assert(!rejectedLegacy.v2 && !rejectedLegacy.v4,'link-based v2 enrollments are not migrated');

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
