let _agendaPublishTimer = null;
let _agendaPublishInFlight = false;
let _agendaPublishGate = Promise.resolve();
let _lastAgendaProjectionSig = '';
let _agendaUnsent = false;
let _agendaPairApproval = null;
let _agendaPairScannerStream = null;
let _agendaPairScannerFrame = null;
let _agendaPairScannerGeneration = 0;
let _agendaPairScannerBusy = false;
let _agendaAskedAt = 0;
let _agendaLastPublish = null;

function agendaLastPublishSummary(){
  return _agendaLastPublish;
}

function noteAgendaPublish(reason, details){
  _agendaLastPublish = { at:Date.now(), reason, ...(details || {}) };
  if(typeof tingsShareLog === 'function') tingsShareLog(`agenda.publish.${reason}`, _agendaLastPublish);
}

const HOUSEHOLD_AGENDA_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const HOUSEHOLD_AGENDA_CHECK_MS = 60 * 1000;
// The linked devices speak at most this often; the first change after a quiet
// while goes within seconds, and what is left goes when the app is put away.
const SHARED_DISPLAY_COMPLETION_POLL_MS = 3 * 60 * 1000;
const HOUSEHOLD_AGENDA_GATHER_MS = 4 * 1000;
// The relay says when a linked device sent something; this is only in case.
const SHARED_DISPLAY_LIVE_CHECK_MS = 30 * 60 * 1000;
const SHARED_DISPLAY_ROW_MAP_REVISIONS = 12;
// Replica ciphertext is stored beside the snapshot, not nested inside it.
// AES-GCM adds a 16-byte tag; stay under the Worker's 512 KiB replica cap.
const SHARED_REPLICA_SNAPSHOT_MAX_PLAINTEXT_BYTES = 480 * 1024;
const HOUSEHOLD_AGENDA_CURRENT_WEATHER_MS = 15 * 60 * 1000;
const HOUSEHOLD_AGENDA_MAX_DEVICES = 2;
const HOUSEHOLD_AGENDA_QUEUE_LIMIT = 100;
let _agendaPublishQueued = false;
let _agendaPublishQueuedForce = false;

function householdAgendaSettings(opts = {}){
  if(opts && opts.settings) return opts.settings;
  if(typeof sortSettings !== 'undefined' && sortSettings) return sortSettings;
  if(typeof loadSortSettings === 'function') return loadSortSettings();
  return {};
}

// Display-safe weather only: emoji + already-converted feels-like text. No
// place names — the owner knows which city they live in, and coordinates,
// location ids, and forecast samples stay on the owner phone.
function householdAgendaPublicWeather(summary){
  if(!summary || !summary.condition) return null;
  const emoji = String(summary.condition.emoji || '').slice(0,8);
  const temperature = typeof weatherPeriodTemperatureRange === 'function'
    ? String(weatherPeriodTemperatureRange(summary) || '').slice(0,16)
    : '';
  if(!emoji && !temperature) return null;
  const cue = {};
  if(emoji) cue.emoji = emoji;
  if(temperature) cue.temperature = temperature;
  return cue;
}

function householdAgendaWeatherCue(start,end,locationId,settings,now){
  if(!settings || settings.minimalMode) return null;
  if(typeof weatherPeriodSummary !== 'function') return null;
  const from = Number(start);
  const to = Number(end);
  if(!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  const summary = weatherPeriodSummary(from,to,settings,locationId || null,now);
  return householdAgendaPublicWeather(summary);
}

function householdAgendaCurrentWeather(settings,now){
  return householdAgendaWeatherCue(now,now + HOUSEHOLD_AGENDA_CURRENT_WEATHER_MS,null,settings,now);
}

function householdAgendaRememberedWeather(cue){
  if(!cue || typeof cue !== 'object') return null;
  const emoji = String(cue.emoji || '').slice(0,8);
  const temperature = String(cue.temperature || '').slice(0,16);
  if(!emoji && !temperature) return null;
  const out = {};
  if(emoji) out.emoji = emoji;
  if(temperature) out.temperature = temperature;
  return out;
}

function householdAgendaResolvedWeather(settings,now,previous){
  const live = householdAgendaCurrentWeather(settings,now);
  if(live) return live;
  if(!settings || settings.minimalMode) return null;
  return householdAgendaRememberedWeather(previous);
}

function replicaStableValue(value){
  if(Array.isArray(value)) return value.map(replicaStableValue);
  if(value && typeof value === 'object'){
    return Object.keys(value).sort().reduce((out,key)=>{
      out[key] = replicaStableValue(value[key]);
      return out;
    },{});
  }
  return value;
}

function replicaOmitEmpty(value){
  if(Array.isArray(value)) return value.map(replicaOmitEmpty);
  if(value && typeof value === 'object'){
    const out = {};
    for(const key of Object.keys(value)){
      const next = replicaOmitEmpty(value[key]);
      if(next == null || next === '') continue;
      if(Array.isArray(next) && !next.length) continue;
      out[key] = next;
    }
    return out;
  }
  return value;
}

// Definition identity deliberately excludes activity and short-lived planner
// state. It is used as an optimistic-concurrency token when a personal clone
// edits a task or habit from an older encrypted snapshot.
function replicaHabitDefinition(habit){
  const copy = JSON.parse(JSON.stringify(habit || {}));
  delete copy.logs;
  delete copy.lastLog;
  delete copy.snoozedUntil;
  delete copy.snoozedDates;
  return replicaStableValue(copy);
}

function replicaHabitDefinitionHash(habit){
  const text = JSON.stringify(replicaHabitDefinition(habit));
  let hash = 2166136261;
  for(let i=0;i<text.length;i++){
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash,16777619);
  }
  return (hash >>> 0).toString(16).padStart(8,'0');
}

function buildHouseholdAgendaProjection(opts = {}){
  const feed = opts.feed || agendaFeedRecord();
  const now = opts.now || Date.now();
  const data = opts.data || load();
  const settings = householdAgendaSettings(opts);
  const currentWeather = householdAgendaResolvedWeather(settings,now,feed && feed.lastCurrentWeather);
  const rowMap = {};
  const projection = {
    schemaVersion:SHARE_SCHEMA_VERSION,
    feedId:feed && feed.feedId,
    revision:(feed && Number(feed.lastRevision) || 0) + 1,
    generatedAt:now
  };
  projection.replica = buildHouseholdReplica(data,settings,feed,rowMap,now);
  Object.defineProperty(projection,'_replicaRowIds',{ value:projection.replica._rowIds,enumerable:false });
  if(currentWeather) projection.currentWeather = currentWeather;
  fitHouseholdProjectionPayload(projection);
  Object.defineProperty(projection,'_rowMap',{ value:rowMap,enumerable:false });
  return projection;
}

function householdAgendaOwnerControlsBlocked(){
  return typeof replicaDisplayRequested === 'function' && replicaDisplayRequested();
}

function householdAgendaDevices(feed){
  const list = Array.isArray(feed && feed.devices) ? feed.devices : [];
  const out = [];
  const seen = new Set();
  for(const item of list){
    const pairingId = String(item && item.pairingId || '');
    if(!/^[0-9a-f]{32}$/.test(pairingId) || seen.has(pairingId)) continue;
    seen.add(pairingId);
    out.push({
      pairingId,
      pairedAt:Number(item && item.pairedAt) || 0
    });
    if(out.length >= HOUSEHOLD_AGENDA_MAX_DEVICES) break;
  }
  return out;
}

function reconcileHouseholdAgendaDevices(feed,sessions){
  if(!Array.isArray(sessions)) return householdAgendaDevices(feed);
  const live = [];
  const seen = new Set();
  for(const item of sessions){
    const pairingId = String(item && item.pairingId || '');
    if(!/^[0-9a-f]{32}$/.test(pairingId) || seen.has(pairingId)) continue;
    seen.add(pairingId);
    live.push(pairingId);
  }
  // Keep a device just linked: a GET can race ahead of the Worker's session row
  // right after QR approval.
  // After that grace period a screen missing from the relay has signed out.
  const kept = householdAgendaDevices(feed).filter(device=>
    live.includes(device.pairingId) || !device.pairedAt || Date.now() - device.pairedAt < 10 * 60 * 1000);
  const known = new Set(kept.map(device=>device.pairingId));
  for(const pairingId of live){
    if(kept.length >= HOUSEHOLD_AGENDA_MAX_DEVICES) break;
    if(known.has(pairingId)) continue;
    kept.push({ pairingId,pairedAt:Date.now() });
    known.add(pairingId);
  }
  return kept;
}

// A publish that started before QR approval must not write its captured feed
// back over the live pairing list or keys.
function householdAgendaAdoptLiveFeed(feed){
  const live = agendaFeedRecord();
  if(!feed) return live;
  if(!live || live.feedId !== feed.feedId) return feed;
  const liveRevision = Number(live.lastRevision) || 0;
  const feedRevision = Number(feed.lastRevision) || 0;
  return {
    ...live,
    lastRevision:feedRevision > liveRevision ? feed.lastRevision : live.lastRevision,
    completionReceipts:feed.completionReceipts || live.completionReceipts,
    definitionReceipts:feed.definitionReceipts || live.definitionReceipts,
    cloneDefinitionChains:feed.cloneDefinitionChains || live.cloneDefinitionChains,
    lastCurrentWeather:feed.lastCurrentWeather || live.lastCurrentWeather
  };
}

function commitAgendaFeedPublish(feed,fields){
  const next = { ...(householdAgendaAdoptLiveFeed(feed) || feed || {}), ...(fields || {}) };
  saveAgendaFeedRecord(next);
  return next;
}

// Background publication changes transport metadata, never definitions or
// pairing credentials. Preserve its row maps for later completions.
function adoptAgendaPublication(publication){
  const feed=agendaFeedRecord();
  if(!publication || !feed || publication.feedId!==feed.feedId || publication.ownerId!==feed.ownerId)return feed;
  const maps=new Map();
  for(const map of [...(publication.rowMaps || []),...(feed.rowMaps || [])]){
    if(!maps.has(Number(map.revision)))maps.set(Number(map.revision),map);
  }
  const fields={rowMaps:[...maps.values()].sort((a,b)=>b.revision-a.revision).slice(0,SHARED_DISPLAY_ROW_MAP_REVISIONS)};
  if(Number(publication.lastRevision)>Number(feed.lastRevision || 0)){
    for(const key of ['lastRevision','lastPublishedAt','lastProjectionSig','replicaRowIds'])fields[key]=publication[key];
  }
  const next={...feed,...fields};
  if(JSON.stringify(next)!==JSON.stringify(feed))saveAgendaFeedRecord(next);
  return next;
}

function householdAgendaWithDevices(feed,devices){
  if(!feed) return feed;
  return { ...feed,devices:householdAgendaDevices({ devices }) };
}

// The only settings a personal clone adopts from a published library, and the
// only ones sent. Everything outside this list is device-local: theme, density, planner choice, assistant
// endpoints, GPS-derived ids… each installation keeps its own value. Absent
// keys keep the local value too (the publisher omits empty registries).
const CLONE_SHARED_SETTING_KEYS = [
  'locations',
  'blockedTimes','cancelledBlocks','blockedTimeOverrides',
  'weatherProfiles',
  'homeCityName','homeCityLat','homeCityLng','homeCityCountry'
];

function sharedReplicaSettings(settings){
  if(!settings || typeof settings !== 'object') return null;
  const out = {};
  for(const key of CLONE_SHARED_SETTING_KEYS){
    if(Object.prototype.hasOwnProperty.call(settings,key)) out[key] = settings[key];
  }
  return Object.keys(out).length ? out : null;
}

// The second device is a real Tings installation, not merely a renderer: it
// gets the whole library and plans for itself.
function buildHouseholdReplica(data,settings,feed,rowMap,now = Date.now()){
  const previousRowIds = feed && feed.replicaRowIds && typeof feed.replicaRowIds === 'object'
    ? feed.replicaRowIds
    : {};
  const nextRowIds = {};
  const items = (Array.isArray(data) ? data : []).filter(Boolean).map(h=>{
    const previousRowId = String(previousRowIds[h.hid] || '');
    const rowId = /^[0-9a-f]{16}$/.test(previousRowId) ? previousRowId : shareRandomHex(8);
    nextRowIds[h.hid] = rowId;
    rowMap[rowId] = {
      hid:h.hid,
      dayBase:dayStart(now),
      start:0,
      minutes:Math.max(1,Math.min(720,Math.round(Number(h.durationMinutes) || 30))),
      occurrenceKey:'',scheduleOptionId:'',scheduledDay:'',replica:true
    };
    const copy = replicaOmitEmpty(JSON.parse(JSON.stringify(h)));
    copy.logs = normalizeLogs(h.logs);
    return {
      rowId,habit:copy,
      definitionOwnerId:feed && feed.ownerId,
      definitionRevision:(feed && Number(feed.lastRevision) || 0) + 1,
      definitionHash:replicaHabitDefinitionHash(h)
    };
  });
  const replica = {
    schemaVersion:1,mode:'clone',generatedAt:now,
    definitionOwnerId:feed && feed.ownerId,
    definitionReceipts:Array.isArray(feed && feed.definitionReceipts)
      ? feed.definitionReceipts.slice(-CLONE_RECEIPT_LIMIT)
      : [],
    completionReceipts:Array.isArray(feed && feed.completionReceipts)
      ? feed.completionReceipts.slice(-CLONE_RECEIPT_LIMIT)
      : [],
    items,
    // Only what the other device takes over. The rest is this device's own, and
    // a change in it is no reason to send everything again.
    settings:replicaOmitEmpty(JSON.parse(JSON.stringify(sharedReplicaSettings(settings) || {}))),
    truncated:false,
    fullHistory:true
  };
  Object.defineProperty(replica,'_rowIds',{ value:nextRowIds,enumerable:false });
  return replica;
}

function householdProjectionByteSize(projection){
  return new TextEncoder().encode(JSON.stringify(projection)).byteLength;
}

// History is the only lossy part of a bounded latest-state snapshot: it is
// compressed, then trimmed if it still does not fit (fitReplicaForTransport).
// Never remove a task or habit to make the payload fit: a clone interprets
// absence as deletion. If definitions alone are too large, keep the last
// complete cloud snapshot and surface a useful sync error instead.
function fitHouseholdProjectionPayload(projection){
  const replica = projection.replica;
  const bytes = householdProjectionByteSize({...replica,items:replica.items.map(item=>({...item,habit:{...item.habit,logs:[]}}))});
  if(bytes <= SHARED_REPLICA_SNAPSHOT_MAX_PLAINTEXT_BYTES) return projection;
  const error = new Error('replica_too_large');
  error.code = 'replica_too_large';
  error.payloadBytes = bytes;
  error.limitBytes = SHARED_REPLICA_SNAPSHOT_MAX_PLAINTEXT_BYTES;
  throw error;
}

// Send the whole history when it fits the relay after compression. Otherwise
// drop the oldest entries of the longest histories first and say so.
async function fitReplicaForTransport(replica){
  const encode = value=>new TextEncoder().encode(JSON.stringify(value));
  for(const keep of [MAX_LOGS,250,120,80,40,15,0]){
    if(keep < MAX_LOGS){
      let trimmed = false;
      for(const item of replica.items || []){
        const logs = item.habit && item.habit.logs;
        if(Array.isArray(logs) && logs.length > keep){ item.habit.logs = keep ? logs.slice(-keep) : []; trimmed = true; }
      }
      if(!trimmed) continue;
      replica.truncated = true;
      replica.historyTruncated = true;
    }
    const plain = encode(replica);
    const packed = plain.byteLength > 2048 ? await shareGzip(plain) : null;
    const bytes = packed || plain;
    if(bytes.byteLength <= SHARED_REPLICA_SNAPSHOT_MAX_PLAINTEXT_BYTES) return bytes;
  }
  const error = new Error('replica_too_large');
  error.code = 'replica_too_large';
  error.payloadBytes = encode(replica).byteLength;
  error.limitBytes = SHARED_REPLICA_SNAPSHOT_MAX_PLAINTEXT_BYTES;
  throw error;
}

async function householdAgendaTransportProjection(projection,feed){
  const { replica,...snapshotPlain } = projection;
  if(!/^[0-9a-f]{64}$/.test(String(feed && feed.replicaKey || ''))){
    throw new Error('invalid_replica_key');
  }
  const replicaEnvelope = await shareEncrypt(feed.replicaKey,await fitReplicaForTransport(replica),{
    schemaVersion:SHARE_SCHEMA_VERSION,
    recordKind:'agenda_replica',
    objectId:feed.feedId,
    revision:projection.revision
  });
  return { snapshotPlain, replicaEnvelope };
}

// What the other device would take over. The same as last time: nothing to send.
function householdAgendaSignature(projection){
  const { items,settings,definitionReceipts,completionReceipts,definitionOwnerId } = projection.replica;
  return JSON.stringify(replicaStableValue({
    definitionOwnerId:definitionOwnerId || null,definitionReceipts,completionReceipts,settings,
    items:items.map(item=>item.habit)
  }));
}

async function createHouseholdAgendaFeed(){
  if(householdAgendaOwnerControlsBlocked()) return null;
  if(!shareConfigured()) throw new Error('share_unconfigured');
  const secrets = shareNewAgendaSecrets();
  await shareFetch('/v1/agendas', {
    method:'POST',
    body:{
      id:secrets.id,
      ownerCredential:secrets.ownerCredential
    }
  });
  const feed = {
    feedId:secrets.id,
    contentKey:secrets.contentKey,
    replicaKey:secrets.replicaKey,
    ownerCredential:secrets.ownerCredential,
    ownerId:shareRandomHex(8),
    lastRevision:0,
    lastPublishedAt:null,
    status:'active',
    devices:[],
    rowMaps:[]
  };
  saveAgendaFeedRecord(feed);
  return feed;
}

function parseHouseholdAgendaPairingHash(hash){
  const params = new URLSearchParams(String(hash || '').replace(/^#/,''));
  const pairingId = params.get('agendaPair') || '';
  const x = params.get('x') || '';
  const y = params.get('y') || '';
  const displayPublicKey = { kty:'EC',crv:'P-256',x,y,ext:true };
  if(!/^[0-9a-f]{32}$/.test(pairingId) || !shareAgendaPairPublicKeyValid(displayPublicKey)) return null;
  // k marks a family code: s for a screen, m for someone's phone.
  const kind = params.get('k');
  return kind === 's' || kind === 'm' ? { pairingId,displayPublicKey,kind } : { pairingId,displayPublicKey };
}

function parseHouseholdAgendaPairingUrl(value){
  let scanned;
  try{ scanned = new URL(String(value || '').trim()); }
  catch(_){ return null; }
  const app = sharePairingDirectoryUrl().href, from = scanned.origin + scanned.pathname;
  if(from !== app && !(SHARE_PUBLIC_APP_URLS.includes(app) && SHARE_PUBLIC_APP_URLS.includes(from))
    || scanned.search
    || scanned.username
    || scanned.password){
    return null;
  }
  return parseHouseholdAgendaPairingHash(scanned.hash);
}

function stopHouseholdAgendaQrScanner(){
  _agendaPairScannerGeneration += 1;
  _agendaPairScannerBusy = false;
  if(_agendaPairScannerFrame != null){
    cancelAnimationFrame(_agendaPairScannerFrame);
    _agendaPairScannerFrame = null;
  }
  if(_agendaPairScannerStream){
    for(const track of _agendaPairScannerStream.getTracks()) track.stop();
    _agendaPairScannerStream = null;
  }
  const video = $('agenda-pair-scanner-video');
  if(video){
    video.pause();
    video.srcObject = null;
  }
  const modal = $('agenda-pair-scanner');
  if(modal) modal.hidden = true;
}

async function handleHouseholdAgendaScannedValue(value){
  const pairing = parseHouseholdAgendaPairingUrl(value);
  if(!pairing) return false;
  stopHouseholdAgendaQrScanner();
  if(pairing.kind) await openFamilyApproval(pairing);
  else if(agendaFeedRecord()) await openHouseholdAgendaPairingApproval(pairing);
  else if(typeof showToast === 'function') showToast('That code is for “use on two devices”. On the other device, choose “join one” under shared calendar.');
  return true;
}

function scanHouseholdAgendaQrFrame(generation){
  if(generation !== _agendaPairScannerGeneration || !_agendaPairScannerStream) return;
  const video = $('agenda-pair-scanner-video');
  const canvas = $('agenda-pair-scanner-canvas');
  const status = $('agenda-pair-scanner-status');
  if(video && canvas && !_agendaPairScannerBusy && video.readyState >= 2 && video.videoWidth && video.videoHeight){
    const scale = Math.min(1,960 / video.videoWidth);
    canvas.width = Math.max(1,Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1,Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d',{ willReadFrequently:true });
    if(context){
      let decoded = null;
      try{
        context.drawImage(video,0,0,canvas.width,canvas.height);
        const pixels = context.getImageData(0,0,canvas.width,canvas.height);
        decoded = jsQR(pixels.data,pixels.width,pixels.height,{ inversionAttempts:'dontInvert' });
      }catch(_){ decoded = null; }
      if(decoded && decoded.data){
        const pairing = parseHouseholdAgendaPairingUrl(decoded.data);
        if(pairing){
          _agendaPairScannerBusy = true;
          if(status) status.textContent = 'Got it. Checking…';
          void handleHouseholdAgendaScannedValue(decoded.data);
          return;
        }
        if(status) status.textContent = 'That is not a Tings code.';
      }
    }
  }
  _agendaPairScannerFrame = requestAnimationFrame(()=>scanHouseholdAgendaQrFrame(generation));
}

async function startHouseholdAgendaQrScanner(opts = {}){
  if(householdAgendaOwnerControlsBlocked()) return false;
  const modal = $('agenda-pair-scanner');
  const status = $('agenda-pair-scanner-status');
  const video = $('agenda-pair-scanner-video');
  if(!modal || !status || !video) return false;
  stopHouseholdAgendaQrScanner();
  if(!opts.family && !agendaFeedRecord()){
    status.textContent = 'Set this up in Settings first.';
    modal.hidden = false;
    return false;
  }
  const generation = _agendaPairScannerGeneration;
  modal.hidden = false;
  status.textContent = 'Waiting for camera permission…';
  if(typeof jsQR !== 'function' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function'){
    status.textContent = 'This browser cannot scan codes. Update it, then try again.';
    return false;
  }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({
      audio:false,
      video:{ facingMode:{ ideal:'environment' } }
    });
    if(generation !== _agendaPairScannerGeneration){
      for(const track of stream.getTracks()) track.stop();
      return false;
    }
    _agendaPairScannerStream = stream;
    video.srcObject = stream;
    await video.play();
    status.textContent = 'Hold the code inside the square.';
    _agendaPairScannerFrame = requestAnimationFrame(()=>scanHouseholdAgendaQrFrame(generation));
    return true;
  }catch(error){
    if(generation !== _agendaPairScannerGeneration) return false;
    if(_agendaPairScannerStream){
      for(const track of _agendaPairScannerStream.getTracks()) track.stop();
      _agendaPairScannerStream = null;
    }
    video.srcObject = null;
    status.textContent = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      ? 'Camera access was not allowed. Enable camera permission for Tings in your phone settings, then try again.'
      : 'Tings could not start the camera. Close other camera apps and try again.';
    return false;
  }
}

function clearHouseholdAgendaPairingHash(){
  try{ history.replaceState(null,'',location.pathname + location.search); }
  catch(_){}
}

function closeHouseholdAgendaPairingApproval(){
  const modal = $('agenda-pair-approval');
  if(modal) modal.hidden = true;
  _agendaPairApproval = null;
}

async function openHouseholdAgendaPairingApproval(pairing){
  if(householdAgendaOwnerControlsBlocked()) return;
  const feed = agendaFeedRecord();
  const modal = $('agenda-pair-approval');
  const status = $('agenda-pair-approval-status');
  const input = $('agenda-pair-approval-code');
  const approve = $('agenda-pair-approval-confirm');
  if(!modal || !status || !input || !approve) return;
  modal.hidden = false;
  approve.hidden = false;
  approve.disabled = true;
  input.disabled = true;
  input.value = '';
  status.textContent = feed ? 'Checking the code…' : 'Set this up in Settings first.';
  if(!feed) return;
  try{
    const result = await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}`);
    const remoteKey = result.body && result.body.displayPublicKey;
    if(!shareAgendaPairPublicKeyValid(remoteKey)
      || remoteKey.x !== pairing.displayPublicKey.x
      || remoteKey.y !== pairing.displayPublicKey.y){
      throw new Error('pairing_key_mismatch');
    }
    const expiresAt = Number(result.body && result.body.expiresAt);
    if(!expiresAt || expiresAt <= Date.now()) throw new Error('pairing_unavailable');
    const protocolVersion = Number(result.body && result.body.protocolVersion) || 1;
    if(protocolVersion < AGENDA_PAIR_PROTOCOL_VERSION) throw new Error('pairing_update_required');
    _agendaPairApproval = { ...pairing,expiresAt,protocolVersion };
    input.disabled = false;
    approve.disabled = false;
    status.textContent = '';
    input.focus();
  }catch(error){
    status.textContent = error && error.message === 'pairing_key_mismatch'
      ? 'This code does not match the device. Do not link it.'
      : (error && error.message === 'pairing_update_required'
        ? 'Update Tings on the other device, then scan its new code.'
        : 'That code expired. Make a new one on the other device.');
  }
}

function sharedDisplayCompletionRevisionKnown(feed,envelope){
  const revision = Number(envelope && envelope.revision);
  if(!Number.isInteger(revision) || revision < 1) return false;
  const maps = Array.isArray(feed && feed.rowMaps) ? feed.rowMaps : [];
  return maps.some(entry=>Number(entry && entry.revision) === revision);
}

function sharedDisplayCompletionMap(feed,envelope){
  const revision = Number(envelope && envelope.revision);
  const rowId = String(envelope && envelope.logId || '');
  const maps = Array.isArray(feed && feed.rowMaps) ? feed.rowMaps : [];
  const revisionMap = maps.find(entry=>Number(entry && entry.revision) === revision);
  const mapped = revisionMap && revisionMap.rows && revisionMap.rows[rowId];
  if(!mapped || !cleanHabitId(mapped.hid)) return null;
  return {
    hid:cleanHabitId(mapped.hid),
    dayBase:Number(mapped.dayBase) || 0,
    start:Number(mapped.start) || 0,
    minutes:Math.max(0,Math.min(720,Math.round(Number(mapped.minutes) || 0))),
    occurrenceKey:String(mapped.occurrenceKey || '').slice(0,160),
    scheduleOptionId:String(mapped.scheduleOptionId || '').slice(0,64),
    scheduledDay:/^\d{4}-\d{2}-\d{2}$/.test(String(mapped.scheduledDay || '')) ? String(mapped.scheduledDay) : '',
    replica:Boolean(mapped.replica)
  };
}

function adoptReplicaDefinitionRow(feed,hid,rowId){
  if(!feed || cleanHabitId(hid) !== hid || !/^[0-9a-f]{16}$/.test(String(rowId || ''))) return feed;
  const replicaRowIds = { ...(feed.replicaRowIds && typeof feed.replicaRowIds === 'object' ? feed.replicaRowIds : {}) };
  if(!replicaRowIds[hid]) replicaRowIds[hid] = rowId;
  const adopted = replicaRowIds[hid];
  const maps = (Array.isArray(feed.rowMaps) ? feed.rowMaps : []).map(entry=>{
    if(!entry || !entry.rows || typeof entry.rows !== 'object' || entry.rows[adopted]) return entry;
    return {
      ...entry,
      rows:{
        ...entry.rows,
        [adopted]:{
          hid,
          dayBase:typeof dayStart === 'function' ? dayStart(Date.now()) : Date.now(),
          start:0,
          minutes:30,
          occurrenceKey:'',
          scheduleOptionId:'',
          scheduledDay:'',
          replica:true
        }
      }
    };
  });
  return { ...feed,replicaRowIds,rowMaps:maps };
}

function replicaCompletionFallbackMap(feed,payload,record){
  const hid = payload && cleanHabitId(payload.hid);
  const rowId = String((payload && payload.rowId) || '');
  let mappedHid = hid === (payload && payload.hid) ? hid : '';
  if(!mappedHid && feed && feed.replicaRowIds && typeof feed.replicaRowIds === 'object'){
    mappedHid = Object.keys(feed.replicaRowIds).find(id=>feed.replicaRowIds[id] === rowId) || '';
  }
  if(cleanHabitId(mappedHid) !== mappedHid) return null;
  const createdAt = Number(record && record.createdAt);
  const serverTime = Number.isFinite(createdAt) && createdAt > 0 ? Math.min(createdAt,Date.now()) : Date.now();
  const reportedAt = Number(payload && payload.completedAt);
  const completionTime = Number.isFinite(reportedAt) && reportedAt > 0
    ? Math.min(reportedAt,Date.now())
    : serverTime;
  const scheduledDay = /^\d{4}-\d{2}-\d{2}$/.test(String(payload && payload.scheduledDay || ''))
    ? String(payload.scheduledDay)
    : '';
  return {
    hid:mappedHid,
    dayBase:typeof dayStart === 'function' ? dayStart(completionTime) : completionTime,
    start:Number(payload && payload.start) || 0,
    minutes:Math.max(0,Math.min(720,Math.round(Number(payload && payload.minutes) || 0))),
    occurrenceKey:String(payload && payload.occurrenceKey || '').slice(0,160),
    scheduleOptionId:String(payload && payload.scheduleOptionId || '').slice(0,64),
    scheduledDay,
    replica:true
  };
}

function applyPayloadCompletionIdentity(mapped,payload){
  if(!mapped || !payload) return mapped;
  const occurrenceKey = String(payload.occurrenceKey || '').slice(0,160);
  const scheduleOptionId = String(payload.scheduleOptionId || '').slice(0,64);
  const scheduledDay = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.scheduledDay || ''))
    ? String(payload.scheduledDay)
    : '';
  const minutes = Math.max(0,Math.min(720,Math.round(Number(payload.minutes) || 0)));
  const start = Number(payload.start) || 0;
  return {
    ...mapped,
    occurrenceKey:occurrenceKey || mapped.occurrenceKey,
    scheduleOptionId:scheduleOptionId || mapped.scheduleOptionId,
    scheduledDay:scheduledDay || mapped.scheduledDay,
    minutes:minutes > 0 ? minutes : mapped.minutes,
    start:start > 0 ? start : mapped.start
  };
}

function sharedDisplayCompletionAlreadyLogged(data,operationId){
  return data.some(h=>normalizeLogs(h && h.logs).some(log=>
    log && typeof log === 'object'
      && log.source === 'shared_display'
      && log.operationId === operationId
  ));
}

function householdAgendaQueueRecords(body){
  const completions = Array.isArray(body && body.completions) ? body.completions : [];
  const listedDefinitions = Array.isArray(body && body.definitions) ? body.definitions : [];
  const isDefinition = record=>Boolean(record && record.envelope && record.envelope.recordKind === 'agenda_definition');
  return {
    definitions:[...listedDefinitions,...completions.filter(isDefinition)].slice(0,HOUSEHOLD_AGENDA_QUEUE_LIMIT),
    completions:completions.filter(record=>!isDefinition(record)).slice(0,HOUSEHOLD_AGENDA_QUEUE_LIMIT)
  };
}

async function syncHouseholdAgendaCompletions(feed,opts = {}){
  const base = feed || agendaFeedRecord();
  if(!base || !base.ownerCredential) return { feed:base,operationIds:[],changed:false };
  const path = `/v1/agendas/${base.feedId}`;
  if(!opts.force && !opts.heard && !householdAgendaLookDue(path)){
    return { feed:base,operationIds:[],changed:false };
  }
  let result = {body:opts.heard};
  if(!opts.heard){
    householdAgendaAsked(path);
    householdAgendaLive();
    result = await shareFetch(path,{ credential:base.ownerCredential });
    if(result.live && typeof shareLiveHeard === 'function') shareLiveHeard(path,true);
  }
  const remoteRevision = Number(result.body && result.body.revision);
  let nextFeed = Number.isInteger(remoteRevision) && remoteRevision >= 0
    ? { ...base,lastRevision:remoteRevision }
    : base;
  if(Array.isArray(result.body && result.body.sessions)){
    nextFeed = householdAgendaWithDevices(nextFeed,reconcileHouseholdAgendaDevices(nextFeed,result.body.sessions));
  }
  const queued = householdAgendaQueueRecords(result.body);
  // A disposable native mirror only imports completions. Definition edits
  // remain queued until the editable store can durably apply them.
  // Taken in before and only not yet forgotten by the relay. Doing it again
  // could undo what was changed here since.
  const kept = agendaFeedRecord(), known = kept && kept.feedId === base.feedId ? kept : base;
  const before = new Set([...(known.ackIds || []),...(known.completionReceipts || []),...(known.definitionReceipts || []).map(item=>item && item.operationId)]);
  const again = [];
  const isNew = record=>{
    const id = record && record.envelope && record.envelope.operationId;
    if(!before.has(id)) return true;
    again.push(id);
    return false;
  };
  const pendingDefinitions = opts.completionsOnly ? [] : queued.definitions.filter(isNew);
  const pending = queued.completions.filter(isNew);
  if(!pendingDefinitions.length && !pending.length){
    if(JSON.stringify(householdAgendaDevices(base)) !== JSON.stringify(householdAgendaDevices(nextFeed))
      || Number(base.lastRevision) !== Number(nextFeed.lastRevision)){
      saveAgendaFeedRecord(nextFeed);
      if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
    }
    return { feed:nextFeed,operationIds:again,changed:false };
  }

  // Opened first, all of them: from load() to save() nothing may wait, or an
  // edit made here in between would be overwritten.
  const opened = new Map();
  await Promise.all([...pendingDefinitions.map(record=>[record,nextFeed.replicaKey]),...pending.map(record=>[record,nextFeed.contentKey])].map(async([record,key])=>{
    try{ opened.set(record,await shareDecrypt(key,record.envelope)); }catch(_){ /* Not readable: left out below. */ }
  }));
  const data = load();
  const safeToAck = again;
  const applied = [];
  let changed = false;
  const decrypted = new Map();
  const definitionOps = new Map();
  const changeOps = [];
  const undoneOperationIds = new Set();
  const definitionOperationIds = new Set();
  const definitionChains = nextFeed.cloneDefinitionChains && typeof nextFeed.cloneDefinitionChains === 'object'
    ? {...nextFeed.cloneDefinitionChains}
    : {};
  for(const record of pendingDefinitions){
    const envelope = record && record.envelope;
    const operationId = String(envelope && envelope.operationId || '');
    if(!/^[0-9a-f]{32}$/.test(operationId)) continue;
    if(!opened.has(record)) continue;
    const payload = opened.get(record);
    decrypted.set(operationId,payload);
    if(payload && payload.schemaVersion === 1 && payload.operationId === operationId
      && (payload.action === 'settings' && payload.changes
        || payload.action === 'activity' && payload.change && cleanHabitId(payload.hid) === payload.hid)){
      safeToAck.push(operationId);
      definitionOperationIds.add(operationId);
      changeOps.push(payload);
      continue;
    }
    if(!payload || payload.schemaVersion !== 1 || payload.operationId !== operationId
      || !['upsert','delete'].includes(payload.action)
      || cleanHabitId(payload.hid) !== payload.hid) continue;
    safeToAck.push(operationId);
    definitionOperationIds.add(operationId);
    const prior = definitionOps.get(payload.hid);
    const createdAt = Number(record && record.createdAt) || 0;
    if(!prior || createdAt >= prior.createdAt) definitionOps.set(payload.hid,{record,payload,createdAt});
  }
  const receipts = [];
  for(const {payload} of definitionOps.values()){
    const index = data.findIndex(h=>h && h.hid === payload.hid);
    const current = index >= 0 ? data[index] : null;
    const baseHash = String(payload.baseDefinitionHash || '');
    const currentHash = current ? replicaHabitDefinitionHash(current) : '';
    const priorChain = definitionChains[payload.hid];
    const chained = priorChain
      && String(priorChain.baseHash || '') === baseHash
      && String(priorChain.resultHash || '') === currentHash;
    let accepts = (current ? currentHash === baseHash : !baseHash) || chained;
    let accepted = false;
    let resultHash = currentHash;
    if(!accepts && current && payload.action === 'delete' && payload.createdAt) accepts = cloneDeleteIsLatest(payload);
    if(!accepts && current && payload.action === 'upsert' && payload.habit && Array.isArray(payload.changed)){
      payload.habit = mergeCloneDefinition(current,payload);
      accepts = true;
    }
    if(accepts && payload.action === 'delete'){
      if(index >= 0) data.splice(index,1);
      accepted = true;
      resultHash = '';
      changed = true;
    }else if(accepts && payload.action === 'upsert' && payload.habit
      && cleanHabitId(payload.habit.hid) === payload.hid){
      const candidate = normalize([{
        ...payload.habit,
        hid:payload.hid,
        logs:current ? normalizeLogs(current.logs) : [],
        snoozedUntil:current ? current.snoozedUntil : null,
        snoozedDates:current ? current.snoozedDates : []
      }])[0];
      if(candidate){
        if(index >= 0) data[index] = candidate;
        else data.push(candidate);
        accepted = true;
        resultHash = replicaHabitDefinitionHash(candidate);
        changed = true;
        nextFeed = adoptReplicaDefinitionRow(nextFeed,payload.hid,payload.rowId);
      }
    }
    if(accepted) definitionChains[payload.hid] = {baseHash,resultHash};
    receipts.push({operationId:payload.operationId,hid:payload.hid,accepted});
  }
  for(const payload of changeOps.sort((a,b)=>a.createdAt - b.createdAt)){
    let accepted = true;
    if(payload.action === 'activity'){
      const habit = data.find(h=>h && h.hid === payload.hid);
      for(const id of cloneRemovedOperationIds(payload.change)) undoneOperationIds.add(id);
      accepted = Boolean(habit);
      if(habit && applyCloneActivity(habit,payload.change)) changed = true;
    }else applyCloneSettingsPayload(payload);
    receipts.push({operationId:payload.operationId,hid:payload.hid,accepted});
  }
  if(receipts.length){
    const ids = new Set(receipts.map(item=>item.operationId));
    nextFeed = {
      ...nextFeed,
      cloneDefinitionChains:definitionChains,
      definitionReceipts:[
        ...(Array.isArray(nextFeed.definitionReceipts) ? nextFeed.definitionReceipts : [])
          .filter(item=>item && !ids.has(item.operationId)),
        ...receipts
      ].slice(-CLONE_RECEIPT_LIMIT)
    };
  }
  for(const record of pending){
    const envelope = record && record.envelope;
    const operationId = String(envelope && envelope.operationId || '');
    const rowId = String(envelope && envelope.logId || '');
    if(!/^[0-9a-f]{32}$/.test(operationId) || !/^[0-9a-f]{16}$/.test(rowId)) continue;
    let payload = decrypted.get(operationId);
    if(!payload){
      if(!opened.has(record)) continue;
      payload = opened.get(record);
    }
    if(payload && ['upsert','delete'].includes(payload.action)) continue;
    if(undoneOperationIds.has(operationId)){ safeToAck.push(operationId); continue; }
    let mapped = sharedDisplayCompletionMap(nextFeed,envelope);
    if(!mapped && payload && payload.action === 'complete'){
      mapped = replicaCompletionFallbackMap(nextFeed,payload,record);
      if(mapped && !data.some(h=>h && h.hid === mapped.hid)){
        if(nextFeed.replicaRowIds && nextFeed.replicaRowIds[mapped.hid]) safeToAck.push(operationId);
        continue;
      }
    }
    if(!mapped){
      if(payload && payload.action === 'complete' && cleanHabitId(payload.hid) === payload.hid) continue;
      if(sharedDisplayCompletionRevisionKnown(nextFeed,envelope)) safeToAck.push(operationId);
      continue;
    }
    mapped = applyPayloadCompletionIdentity(mapped,payload);
    if(sharedDisplayCompletionAlreadyLogged(data,operationId)){
      safeToAck.push(operationId);
      continue;
    }
    if(!payload
      || payload.schemaVersion !== 1
      || payload.action !== 'complete'
      || payload.operationId !== operationId
      || payload.rowId !== rowId){
      safeToAck.push(operationId);
      continue;
    }
    const index = data.findIndex(h=>h && h.hid === mapped.hid);
    const h = index >= 0 ? data[index] : null;
    const createdAt = Number(record && record.createdAt);
    const serverTime = Number.isFinite(createdAt) && createdAt > 0 ? Math.min(createdAt,Date.now()) : Date.now();
    const reportedAt = Number(payload && payload.completedAt);
    const completionTime = Number.isFinite(reportedAt) && reportedAt > 0
      ? Math.min(reportedAt,Date.now())
      : serverTime;
    if(mapped.replica) mapped.dayBase = dayStart(completionTime);
    const todayBase = dayStart(completionTime);
    const tomorrow = new Date(todayBase);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowBase = tomorrow.getTime();
    const completingTomorrowTask = h && h.type === 'task'
      && mapped.dayBase > todayBase
      && mapped.dayBase <= tomorrowBase;
    if(!h || h.type === 'zero'
      || (mapped.dayBase > todayBase && !completingTomorrowTask)){
      safeToAck.push(operationId);
      continue;
    }
    const mappedDone = mapped.occurrenceKey
      ? normalizeLogs(h.logs).some(log=>logOccurrenceKey(log) === mapped.occurrenceKey)
      : (typeof completedOnDay === 'function' && completedOnDay(h,mapped.dayBase));
    // Someone's own second device may log the same item twice in a day.
    const cloneLog = payload.log && logTime(payload.log) ? payload.log : null;
    if(mappedDone && (!cloneLog || h.type === 'task')){
      safeToAck.push(operationId);
      continue;
    }
    const logs = normalizeLogs(h.logs);
    const planTargetTs = completingTomorrowTask ? (mapped.start || mapped.dayBase) : completionTime;
    const consumedPlanTs = typeof planToConsumeForEntry === 'function'
      ? planToConsumeForEntry(logs,planTargetTs)
      : null;
    if(consumedPlanTs !== null && typeof findEntryByKind === 'function'){
      const pos = findEntryByKind(logs,consumedPlanTs,true);
      if(pos >= 0) logs.splice(pos,1);
    }
    let minutes = null;
    if(h.breakable && !cloneLog){
      const remaining = typeof breakableBudgetMinutes === 'function'
        ? breakableBudgetMinutes(h,mapped.dayBase)
        : mapped.minutes;
      const credited = Math.max(0,Math.round(Number(mapped.minutes) || 0));
      minutes = Math.max(0,Math.min(credited,Math.round(Number(remaining) || 0)));
      if(minutes <= 0){
        safeToAck.push(operationId);
        continue;
      }
    }
    const entryTs = typeof snapLogTimestamp === 'function' ? snapLogTimestamp(h,completionTime) : completionTime;
    const entry = cloneLog ? {...cloneLog,ts:Math.min(logTime(cloneLog),Date.now()),plan:undefined,source:'shared_display',operationId} : makeActualLog(entryTs,{
      minutes,source:'shared_display',operationId,
      occurrenceKey:mapped.occurrenceKey,
      scheduleOptionId:mapped.scheduleOptionId,
      scheduledDay:mapped.scheduledDay
    });
    h.logs = normalizeLogs([...logs,entry]);
    h.lastLog = latestActualLog(h.logs);
    h.snoozedUntil = null;
    if(typeof clearSnoozedDateForDay === 'function')clearSnoozedDateForDay(h,entryTs);
    if(typeof clearPlanByDateOnLog === 'function') clearPlanByDateOnLog(h);
    if(typeof pruneOrderConstraintsOnLog === 'function') pruneOrderConstraintsOnLog(h);
    applied.push(operationId);
    changed = true;
  }
  _cloneApplyingAt = changeOps.concat([...definitionOps.values()].map(op=>op.payload))
    .reduce((at,payload)=>Math.max(at,Number(payload.createdAt) || 0),0);
  let stored = true;
  try{ if(changed && opts.persist !== false) stored = save(data); }
  finally{ _cloneApplyingAt = 0; }
  if(!stored){
    // Do not publish acceptance receipts or acknowledge definition operations
    // whose data never reached durable local storage. Returning the pre-fold
    // feed makes the Worker retain and retry them on the next sync. Completion
    // operations already known to be invalid/no-ops remain safe to discard.
    return {
      feed:{ ...base,lastRevision:nextFeed.lastRevision },
      operationIds:safeToAck.filter(id=>!definitionOperationIds.has(id)),
      changed:false
    };
  }
  if(changed && opts.persist !== false && typeof cancelPush === 'function' && typeof reminderSignature === 'function'){
    data.forEach(h=>{
      if(h && h.type === 'task' && isTaskDone(h)) cancelPush(reminderSignature(h));
    });
  }
  const operationIds = [...new Set([...safeToAck,...applied])];
  const completionReceipts = operationIds.filter(id=>!definitionOperationIds.has(id) && !before.has(id));
  if(completionReceipts.length){
    const ids = new Set(completionReceipts);
    nextFeed = {
      ...nextFeed,
      completionReceipts:[
        ...(Array.isArray(nextFeed.completionReceipts) ? nextFeed.completionReceipts : [])
          .filter(id=>!ids.has(id)),
        ...completionReceipts
      ].slice(-CLONE_RECEIPT_LIMIT)
    };
  }
  return {
    feed:nextFeed,
    ...(opts.persist === false ? {data} : {}),
    operationIds,
    changed
  };
}

// This device said or asked something just now. news: something was new, too.
function householdAgendaAsked(path,news){
  _agendaAskedAt = Date.now();
  if(typeof sharePace === 'function') sharePace(path,news ? {asked:_agendaAskedAt,news:_agendaAskedAt} : {asked:_agendaAskedAt});
}
// With an open connection the relay passes on what the other device sends.
function householdAgendaLookDue(path){
  const asked = Math.max(_agendaAskedAt,typeof sharePace === 'function' && sharePace(path).asked || 0);
  if(typeof shareLiveHeard === 'function' && shareLiveHeard(path)) return Date.now() - asked >= SHARED_DISPLAY_LIVE_CHECK_MS;
  return typeof sharePaceDue === 'function' ? sharePaceDue(path,_agendaAskedAt) : Date.now() - asked >= SHARED_DISPLAY_COMPLETION_POLL_MS;
}
// What was taken in is stored here before the relay may forget it; saying so
// goes along with the next library.
function keepHouseholdAgendaSync(synced){
  if(!synced.operationIds.length) return synced.feed;
  const kept = agendaFeedRecord();
  return commitAgendaFeedPublish(synced.feed,{
    ...(synced.feed.replicaRowIds ? {replicaRowIds:synced.feed.replicaRowIds} : {}),
    ackIds:[...new Set([...(kept && kept.ackIds || []),...synced.operationIds])].slice(-1000)
  });
}
let _agendaHeard = null;
// The relay passed on what the other device did. Taking it in costs nothing.
function hearHouseholdAgenda(body){
  const waiting = Boolean(_agendaHeard);
  _agendaHeard = _agendaHeard || {completions:[],definitions:[]};
  _agendaHeard.completions.push(...(body.completions || []));
  _agendaHeard.definitions.push(...(body.definitions || []));
  if(!waiting) setTimeout(()=>void takeHeardHouseholdAgenda().catch(()=>{}),400);
}
async function takeHeardHouseholdAgenda(){
  const previous = _agendaPublishGate;
  let release = ()=>{};
  _agendaPublishGate = new Promise(resolve=>{ release = resolve; });
  try{
    await previous;
    const feed = agendaFeedRecord(), heard = _agendaHeard;
    _agendaHeard = null;
    if(!feed || !heard) return;
    // More than is taken in at once: the relay still has all of it.
    if(Math.max(heard.completions.length,heard.definitions.length) > HOUSEHOLD_AGENDA_QUEUE_LIMIT) shareLiveHeard(`/v1/agendas/${feed.feedId}`,false);
    const synced = await syncHouseholdAgendaCompletions(feed,{heard});
    keepHouseholdAgendaSync(synced);
    sharePace(`/v1/agendas/${feed.feedId}`,{news:Date.now()});
    if(synced.changed && typeof refreshOpenViews === 'function') try{ refreshOpenViews(); }catch(_){ /* Already saved. */ }
  }finally{ release(); }
  scheduleHouseholdAgendaPublish();
}

async function acknowledgeHouseholdAgendaCompletions(feed,operationIds){
  const ids = [...new Set((operationIds || []).filter(id=>/^[0-9a-f]{32}$/.test(id)))];
  if(!feed || !ids.length) return;
  for(let i = 0;i < ids.length;i += 50){
    await shareFetch(`/v1/agendas/${feed.feedId}/completion-acks`,{
      method:'POST',
      credential:feed.ownerCredential,
      body:{ operationIds:ids.slice(i,i + 50) }
    });
  }
}

async function approveHouseholdAgendaPairing(){
  if(householdAgendaOwnerControlsBlocked()) return false;
  const pairing = _agendaPairApproval;
  let feed = agendaFeedRecord();
  const status = $('agenda-pair-approval-status');
  const input = $('agenda-pair-approval-code');
  const approve = $('agenda-pair-approval-confirm');
  if(!pairing || !feed || !status || !input || !approve) return false;
  const confirmationCode = shareNormalizeAgendaPairCode(input.value);
  if(confirmationCode.length !== AGENDA_PAIR_CODE_DIGITS){
    status.textContent = 'Enter all 8 digits.';
    return false;
  }
  if(pairing.expiresAt <= Date.now()){
    status.textContent = 'That code expired. Make a new one on the other device.';
    return false;
  }
  approve.disabled = true;
  input.disabled = true;
  status.textContent = 'Linking…';
  try{
    try{
      const completionSync = await syncHouseholdAgendaCompletions(feed,{ force:true });
      feed = completionSync.feed || feed;
    }
    catch(_){ /* A fresh snapshot below reflects any completion that was reachable. */ }
    if(householdAgendaDevices(feed).length){
      status.textContent = 'A second device is already linked. Unlink it first.';
      input.disabled = false;
      approve.disabled = false;
      input.focus();
      return false;
    }
    const nextContentKey = shareRandomHex(SHARE_KEY_BYTES);
    // Too large to send is better known before linking.
    buildHouseholdAgendaProjection({ feed });
    const transfer = await shareAgendaPairEncrypt(
      nextContentKey,
      feed.feedId,
      pairing.pairingId,
      pairing.displayPublicKey,
      feed.replicaKey
    );
    if(typeof tingsShareLog === 'function'){
      tingsShareLog('agenda.approve.transfer', {
        replicaKey:typeof tingsShareKeyInfo === 'function' ? tingsShareKeyInfo(feed.replicaKey) : { present:Boolean(feed.replicaKey) },
        pairingId:typeof tingsShareIdTail === 'function' ? tingsShareIdTail(pairing.pairingId) : null
      });
    }
    await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/approve`,{
      method:'POST',
      credential:feed.ownerCredential,
      body:{
        feedId:feed.feedId,
        confirmationCode,
        protocolVersion:Math.min(AGENDA_PAIR_PROTOCOL_VERSION,Number(pairing.protocolVersion) || 1),
        sessionTtlMs:HOUSEHOLD_AGENDA_MONTH_MS,
        renew:true,
        transfer
      }
    });
    saveAgendaFeedRecord(householdAgendaWithDevices({ ...feed,contentKey:nextContentKey },[
      { pairingId:pairing.pairingId,pairedAt:Date.now() }
    ]));
    _lastAgendaProjectionSig = '';
    if(typeof tingsShareLog === 'function') tingsShareLog('agenda.approve.saved',{});
    status.textContent = 'Linked. Sending your items…';
    try{
      await publishHouseholdAgendaNow({ manual:true,forceCompletionSync:true });
      status.textContent = 'Linked. Your items will appear on the other device.';
    }catch(error){
      if(error && error.message === 'replica_too_large') throw error;
      scheduleHouseholdAgendaPublish({ forceCompletionSync:true,now:true });
      status.textContent = 'Linked. Your items will be sent when this device is online.';
    }
    if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
    approve.hidden = true;
    return true;
  }catch(error){
    if(error && error.message === 'replica_too_large'){
      status.textContent = 'This Tings is too large to sync. Shorten very long notes, then try again.';
    }else if(error && error.message === 'invalid_confirmation'){
      status.textContent = 'That code did not match. Check it and try again.';
    }else if(error && (error.status === 410 || error.message === 'pairing_unavailable')){
      status.textContent = 'That code expired. Make a new one on the other device.';
    }else if(error && error.status === 409 && error.message === 'session_limit'){
      status.textContent = 'Two devices are already linked. Unlink one first.';
    }else if(error && error.status === 409){
      status.textContent = 'Still working on another request. Wait a moment, then try again.';
    }else{
      status.textContent = 'Could not link. Check the internet and try again.';
    }
    input.disabled = false;
    approve.disabled = false;
    input.focus();
    return false;
  }
}

async function revokeHouseholdAgendaDevice(pairingId){
  const feed = agendaFeedRecord();
  const id = String(pairingId || '');
  if(!feed || !/^[0-9a-f]{32}$/.test(id)) return feed;
  try{
    await shareFetch(`/v1/agendas/${feed.feedId}/display-access`,{
      method:'DELETE',
      credential:feed.ownerCredential,
      body:{ pairingId:id }
    });
  }catch(error){
    if(!(error && (error.status === 404 || error.status === 410))) throw error;
  }
  const next = householdAgendaWithDevices(feed,householdAgendaDevices(feed).filter(device=>device.pairingId !== id));
  saveAgendaFeedRecord(next);
  _lastAgendaProjectionSig = '';
  if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
  scheduleHouseholdAgendaPublish({ forceCompletionSync:true,now:true });
  return next;
}

async function publishHouseholdAgendaNow(opts = {}){
  if(!opts.nested){
    const previous = _agendaPublishGate;
    let release = ()=>{};
    _agendaPublishGate = new Promise(resolve=>{ release = resolve; });
    try{
      await previous;
      return await publishHouseholdAgendaNow({ ...opts,nested:true });
    }finally{
      release();
    }
  }
  if(typeof refreshNativeCompletionPublication==='function')await refreshNativeCompletionPublication();
  let feed = agendaFeedRecord();
  if(!feed || !shareConfigured()){
    noteAgendaPublish('skipped_unconfigured', { hasFeed:Boolean(feed), configured:Boolean(shareConfigured()) });
    return null;
  }
  let completionSync = { feed,operationIds:[],changed:false };
  try{
    // A disposable native mirror may publish its durable action journal, but
    // must leave inbound changes queued for the editable foreground store. It
    // knows the last revision; a conflict below finds a newer one.
    if(!opts.sayOnly && !opts.outboundOnly){
      const heard = typeof shareLiveHeard === 'function' && shareLiveHeard(`/v1/agendas/${feed.feedId}`);
      completionSync = await syncHouseholdAgendaCompletions(feed,{ force:Boolean(opts.forceCompletionSync && (opts.manual || !heard)) });
      completionSync.feed = keepHouseholdAgendaSync(completionSync);
    }
    feed = completionSync.feed || feed;
  }catch(_){ /* Foreground can publish during a transient read failure. */ }
  feed = householdAgendaAdoptLiveFeed(feed) || feed;
  if(completionSync.changed && typeof refreshOpenViews === 'function'){
    try{ refreshOpenViews(); }
    catch(_){ /* Local logs already saved; the next home render still republishes. */ }
  }
  let projection;
  try{
    projection = buildHouseholdAgendaProjection({ feed,data:completionSync.changed ? load() : opts.data });
  }catch(error){
    noteAgendaPublish(error && error.message === 'replica_too_large' ? 'replica_too_large' : 'build_failed', {
      payloadBytes:error && error.payloadBytes || null,
      limitBytes:error && error.limitBytes || null,
      error:typeof tingsShareErrorSummary === 'function' ? tingsShareErrorSummary(error) : String(error && error.message || error)
    });
    if(error && error.message === 'replica_too_large'){
      commitAgendaFeedPublish(feed,{ lastSyncError:'replica_too_large',lastSyncErrorAt:Date.now() });
      if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
    }
    throw error;
  }
  const sig = await shareSha256Hex(householdAgendaSignature(projection));
  const priorSig = _lastAgendaProjectionSig || String(feed.lastProjectionSig || '');
  const acks = opts.outboundOnly ? [] : (feed.ackIds || []);
  if(!opts.manual && !acks.length && sig === priorSig && feed.lastPublishedAt){
    noteAgendaPublish('skipped_unchanged', {
      replicaItems:projection.replica.items.length,
      lastRevision:Number(feed.lastRevision) || 0
    });
    return householdAgendaAdoptLiveFeed(feed) || feed;
  }
  const transportProjection = await householdAgendaTransportProjection(projection,feed);
  const envelope = await shareEncrypt(feed.contentKey, transportProjection.snapshotPlain, {
    schemaVersion:SHARE_SCHEMA_VERSION,
    recordKind:'agenda_snapshot',
    objectId:feed.feedId,
    revision:projection.revision
  });
  try{
    householdAgendaAsked(`/v1/agendas/${feed.feedId}`,true);
    householdAgendaLive();
    // Both at once: over an open connection that is a single message.
    const thanked = acknowledgeHouseholdAgendaCompletions(feed,acks).then(()=>true,()=>false);
    const result = await shareFetch(`/v1/agendas/${feed.feedId}`, {
      method:'PUT',
      credential:feed.ownerCredential,
      ifMatch:feed.lastRevision,
      body:{
        snapshot:envelope,
        replica:transportProjection.replicaEnvelope,
        expectedRevision:feed.lastRevision
      }
    });
    const live = householdAgendaAdoptLiveFeed(feed) || feed;
    const next = commitAgendaFeedPublish(feed,{
      lastRevision:result.body.revision,
      lastPublishedAt:projection.generatedAt,
      lastProjectionSig:sig,
      status:result.body.status || live.status,
      lastCurrentWeather:projection.currentWeather || live.lastCurrentWeather || null,
      replicaRowIds:projection._replicaRowIds,
      rowMaps:[
        { revision:Number(result.body.revision),rows:projection._rowMap || {} },
        ...(Array.isArray(live.rowMaps) ? live.rowMaps : [])
          .filter(entry=>Number(entry && entry.revision) !== Number(result.body.revision))
      ].slice(0,SHARED_DISPLAY_ROW_MAP_REVISIONS)
    });
    delete next.lastSyncError;
    delete next.lastSyncErrorAt;
    saveAgendaFeedRecord(next);
    _lastAgendaProjectionSig = sig;
    noteAgendaPublish('put_ok', {
      revision:Number(result.body.revision) || 0,
      replicaItems:projection.replica.items.length
    });
    // Not sent: they go again next time, which is harmless.
    if(acks.length && await thanked){
      const kept = agendaFeedRecord(), done = new Set(acks);
      if(kept && kept.feedId === feed.feedId) saveAgendaFeedRecord({...kept,ackIds:(kept.ackIds || []).filter(id=>!done.has(id))});
    }
    if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
    return next;
  }catch(error){
    if(error && error.status === 409 && !opts.retried){
      noteAgendaPublish('conflict_409', {
        lastRevision:Number(feed.lastRevision) || 0
      });
      _lastAgendaProjectionSig = '';
      const current = await shareFetch(`/v1/agendas/${feed.feedId}`, { credential:feed.ownerCredential });
      const currentRevision = Number(current.body && current.body.revision);
      if(!Number.isInteger(currentRevision) || currentRevision < 0) throw error;
      commitAgendaFeedPublish(feed,{ lastRevision:currentRevision });
      return publishHouseholdAgendaNow({ ...opts,retried:true,manual:true,nested:true });
    }
    noteAgendaPublish('put_failed', {
      error:typeof tingsShareErrorSummary === 'function' ? tingsShareErrorSummary(error) : String(error && error.message || error)
    });
    throw error;
  }
}

function startHouseholdAgendaPublish(sayOnly = false){
  if(_agendaPublishInFlight){
    _agendaPublishQueued = true;
    return;
  }
  _agendaUnsent = false;
  const force = _agendaPublishQueuedForce;
  _agendaPublishQueuedForce = false;
  _agendaPublishQueued = false;
  _agendaPublishInFlight = true;
  Promise.resolve(publishHouseholdAgendaNow({ forceCompletionSync:force,sayOnly }))
    .catch(()=>{})
    .finally(()=>{
      _agendaPublishInFlight = false;
      if(_agendaPublishQueued || _agendaPublishQueuedForce) startHouseholdAgendaPublish();
    });
}

function householdAgendaLive(){
  const feed = agendaFeedRecord();
  if(!feed || typeof shareLiveStart !== 'function' || globalThis.TingsNative?.isHeadless) return;
  shareLiveStart(`/v1/agendas/${feed.feedId}`,feed.ownerCredential,(kind,message)=>{
    if(message && message.body){ hearHouseholdAgenda(message.body); return; }
    if(kind === 'ring') shareLiveHeard(`/v1/agendas/${feed.feedId}`,false);
    // The sync that opened it looks already.
    if(kind !== 'open' || Date.now() - _agendaAskedAt > 5000) scheduleHouseholdAgendaPublish({ forceCompletionSync:true });
  });
}

function scheduleHouseholdAgendaPublish(opts = {}){
  if(!agendaFeedRecord() || !shareConfigured() || householdAgendaOwnerControlsBlocked()) return;
  // Nobody is linked: nobody to tell or hear.
  if(!opts.now && !householdAgendaDevices(agendaFeedRecord()).length) return;
  const path = `/v1/agendas/${agendaFeedRecord().feedId}`;
  // Opening the app again is no reason by itself to ask again.
  if(opts.forceCompletionSync && (opts.now || householdAgendaLookDue(path))) _agendaPublishQueuedForce = true;
  if(_agendaPublishTimer && !opts.now) return;
  clearTimeout(_agendaPublishTimer);
  const since = Date.now() - Math.max(_agendaAskedAt,typeof sharePace === 'function' && sharePace(path).asked || 0);
  _agendaPublishTimer = setTimeout(()=>{
    _agendaPublishTimer = null;
    startHouseholdAgendaPublish();
  }, opts.now ? 1200 : Math.max(HOUSEHOLD_AGENDA_GATHER_MS,since >= 0 ? SHARED_DISPLAY_COMPLETION_POLL_MS - since : 0));
}
// Something was saved here: a linked device hears of it when it is this one's turn.
function householdAgendaSaved(){
  if(globalThis.TingsNative?.isHeadless || globalThis.TingsNative?.sharingEnabled === false) return;
  try{ if(agendaFeedRecord()){ _agendaUnsent = true; scheduleHouseholdAgendaPublish(); } }catch(_){ }
}
// Put away with something unsent: it goes now. Looking for news can wait.
function flushHouseholdAgendaPublish(){
  const feed = agendaFeedRecord();
  if(!_agendaPublishTimer || !feed || !_agendaUnsent && !(feed.ackIds || []).length) return;
  clearTimeout(_agendaPublishTimer);
  _agendaPublishTimer = null;
  _agendaPublishQueuedForce = false;
  startHouseholdAgendaPublish(true);
}

async function revokeHouseholdAgendaFeed(){
  const feed = agendaFeedRecord();
  if(!feed) return;
  try{
    await shareFetch(`/v1/agendas/${feed.feedId}`, {
      method:'DELETE',
      credential:feed.ownerCredential
    });
  }catch(error){
    if(!(error && (error.status === 404 || error.status === 410))) throw error;
  }
  if(typeof shareLiveStop === 'function') shareLiveStop(`/v1/agendas/${feed.feedId}`);
  saveAgendaFeedRecord(null);
  _lastAgendaProjectionSig = '';
  if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
}

function rejectExternalHouseholdAgendaPairingHash(){
  // The launch build never opens the scanner, including from an #agendaPair=
  // link on startup or hashchange; the link simply opens the planner.
  if(window.TingsNative?.sharingEnabled === false) return;
  const pairing = parseHouseholdAgendaPairingHash(location.hash);
  if(pairing){
    clearHouseholdAgendaPairingHash();
    const modal = $('agenda-pair-scanner');
    const status = $('agenda-pair-scanner-status');
    if(modal) modal.hidden = false;
    if(status) status.textContent = 'For your safety, scan this code from inside Tings: Settings → Shared calendar, or Settings → Use on two devices.';
  }
}

window.addEventListener('hashchange',rejectExternalHouseholdAgendaPairingHash);
document.addEventListener('DOMContentLoaded',()=>{
  // Skip share-specific startup listeners and publish polling entirely in the
  // launch build; the scanner controls stay unbound and no interval runs.
  if(window.TingsNative?.sharingEnabled === false)return;
  if(window.TingsNative?.isHeadless)return;
  rejectExternalHouseholdAgendaPairingHash();
  $('settings-agenda-scan-qr')?.addEventListener('click',()=>{
    void startHouseholdAgendaQrScanner();
  });
  $('agenda-pair-scanner-cancel')?.addEventListener('click',stopHouseholdAgendaQrScanner);
  $('agenda-pair-approval-code')?.addEventListener('input',event=>{
    event.target.value = shareFormatAgendaPairCode(event.target.value);
  });
  $('agenda-pair-approval-confirm')?.addEventListener('click',()=>{
    void approveHouseholdAgendaPairing();
  });
  $('agenda-pair-approval-cancel')?.addEventListener('click',closeHouseholdAgendaPairingApproval);
  setInterval(()=>{
    if(document.visibilityState === 'visible' && agendaFeedRecord()) scheduleHouseholdAgendaPublish();
  },HOUSEHOLD_AGENDA_CHECK_MS);
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && _agendaPairScannerStream) stopHouseholdAgendaQrScanner();
  if(document.hidden) flushHouseholdAgendaPublish();
  if(!document.hidden && agendaFeedRecord()) scheduleHouseholdAgendaPublish({ forceCompletionSync:true });
});
window.addEventListener('pageshow',()=>{
  if(window.TingsNative?.isHeadless)return;
  if(agendaFeedRecord()) scheduleHouseholdAgendaPublish({ forceCompletionSync:true });
});
window.addEventListener('pagehide',stopHouseholdAgendaQrScanner);
window.addEventListener('online',()=>{
  if(agendaFeedRecord()) scheduleHouseholdAgendaPublish({ forceCompletionSync:true });
});
window.addEventListener('keydown',event=>{
  if(event.key === 'Escape' && !$('agenda-pair-scanner')?.hidden) stopHouseholdAgendaQrScanner();
});
