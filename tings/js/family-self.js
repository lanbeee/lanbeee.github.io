// My own list, for the shared display only, so it can plan my day while this
// phone is off. Sent when "show my own plans" is on and a screen exists; taken
// back when either ends. Split into parts, so one tick sends a few kilobytes.

const FAMILY_SELF_BUCKETS = 8;
const FAMILY_SELF_LOGS = 60;
const FAMILY_SELF_MAX = 60 * 1024;

function familySelfHash(text){
  let hash = 2166136261;
  for(let i = 0;i < text.length;i++) hash = Math.imul(hash ^ text.charCodeAt(i),16777619);
  return (hash >>> 0).toString(36);
}
function familySelfWanted(){
  const f = familyStore();
  return Boolean(f && familyBridgeOn() && familyBridge().share && familyMe() && (f.devices || []).some(d=>d.role === 'display'));
}

// What planning needs and nothing else: no notes, links, addresses or keys.
const FAMILY_SELF_KEPT_HERE = ['note','notes','description','links','sample','source','externalId','importedAt','emojiBgColor'];
function familySelfItem(h,logs){
  const out = Object.assign({},h,{logs:(h.logs || []).slice(-logs).map(log=>{
    if(!log || typeof log !== 'object' || !log.note) return log;
    const copy = Object.assign({},log); delete copy.note; return copy;
  })});
  if(h.showOnSharedDisplay === false){ out.name = 'Private'; out.emoji = ''; out.topics = []; }
  return out;
}
// Planning needs to know where a hidden thing is and what weather it needs, not what
// those are called.
function familySelfHide(data,settings,bridge){
  const shared = new Set(Object.values(bridge.items).filter(link=>!link.ghost).map(link=>link.hid)), of = h=>[h].concat(h.scheduleOptions || []), seen = {place:new Set(),sky:new Set()}, kept = {place:new Set(),sky:new Set()};
  for(const h of data){
    const to = h.showOnSharedDisplay === false && !shared.has(h.hid) ? kept : seen;
    for(const id of (h.locationIds || []).concat(of(h).map(x=>x.locationId))) if(id) to.place.add(id);
    for(const x of of(h)) if(x.weatherProfileId) to.sky.add(x.weatherProfileId);
  }
  for(const block of settings.blockedTimes || []) if(block && block.locationId) seen.place.add(block.locationId);
  const hide = (list,on)=>(list || []).map(x=>kept[on].has(x.id) && !seen[on].has(x.id) ? Object.assign({},x,{name:'Private'},x.emoji ? {emoji:''} : {}) : x);
  settings.locations = hide(settings.locations,'place');
  for(const place of settings.locations) if(place.weatherProfileId) (place.name === 'Private' ? kept : seen).sky.add(place.weatherProfileId);
  if(settings.weatherProfiles) settings.weatherProfiles = hide(settings.weatherProfiles,'sky');
}
function familySelfParts(){
  const data = load(), settings = JSON.parse(JSON.stringify(loadSortSettings())), bridge = familyBridge(), storage = plannerWorkerStorageSnapshot();
  for(const key of Object.keys(settings)) if(key[0] === '_' || /^(localAssistant|show(?!Due|Planned|Scheduled)|minimalShow|color|font|theme|sound|push|map|reminders|focus$|lastRetention)/.test(key)) delete settings[key];
  settings.locations = (settings.locations || []).map(place=>{ const copy = Object.assign({},place); delete copy.address; delete copy.notes; return copy; });
  // Nor does what was planned before say what it was.
  for(const key of Object.keys(storage)) try{ storage[key] = JSON.stringify(JSON.parse(storage[key],(field,value)=>field === 'name' ? undefined : value)); }catch(_){ }
  familySelfHide(data,settings,bridge);
  const items = {};
  for(const id of Object.keys(bridge.items)) items[id] = {hid:bridge.items[id].hid,skip:bridge.items[id].skip || [],...(bridge.items[id].own ? {own:bridge.items[id].own} : {})};
  const parts = {main:{settings,storage,order:data.map(h=>h.hid),bridge:{items,extra:bridge.extra,done:bridge.done,skip:bridge.skip,at:bridge.at}}};
  // The plan it goes with, so the screen carries on from it instead of starting over.
  parts.week = bridge.trail || {};
  for(let n = 0;n < FAMILY_SELF_BUCKETS;n++) parts[`h${n}`] = [];
  for(const h of data){
    const own = Object.assign({},h);
    for(const field of FAMILY_SELF_KEPT_HERE) delete own[field];
    // A phone calendar event that is shown stays an event on the screen.
    if(h.source === 'device' && h.showOnSharedDisplay !== false) own.source = 'device';
    parts[`h${parseInt(familySelfHash(h.hid),36) % FAMILY_SELF_BUCKETS}`].push(own);
  }
  return parts;
}
async function familySelfSeal(f,rid,part,value,revision){
  let bytes = null, envelope = null;
  for(const logs of [FAMILY_SELF_LOGS,25,8]){
    bytes = new TextEncoder().encode(JSON.stringify({t:'self',part,j:JSON.stringify(part === 'main' || part === 'week' ? value : value.map(h=>familySelfItem(h,logs)))}));
    envelope = await familySeal(f,rid,bytes,revision);
    if(envelope.ciphertext.length <= FAMILY_SELF_MAX) break;
  }
  return envelope;
}

// My list goes out together with the plan that belongs to it. Without that the
// screen would work out a day of its own, in another order than this phone's.
const FAMILY_HOLD_MS = 45 * 1000;
let _familyHeldSince = 0;
let _familyHeldTimer = null;
function familySelfHeld(){
  const now = Date.now();
  // Nor while somebody waits for a device they are setting up.
  if(familyHurry(now) || typeof familyPlanPending !== 'function' || !familyPlanPending()){ _familyHeldSince = 0; return false; }
  if(!_familyHeldSince || now < _familyHeldSince) _familyHeldSince = now;
  const left = _familyHeldSince + FAMILY_HOLD_MS - now;
  if(left <= 0) return false;
  // No plan after all: then the list goes alone.
  if(!_familyHeldTimer) _familyHeldTimer = setTimeout(()=>{ _familyHeldTimer = null; void familySend(); },left + 50);
  return true;
}

// The parts the screen does not have yet, [{rid, part, value, hash}].
async function familySelfChanges(f){
  if(!familyIsMember()) return [];
  const known = f.self = f.self || {}, wanted = familySelfWanted(), out = [];
  if(!wanted && !Object.values(known).some(sent=>sent.revision && !sent.gone)) return out;
  const parts = wanted ? familySelfParts() : {};
  for(const part of ['main','week'].concat(Array.from({length:FAMILY_SELF_BUCKETS},(_,n)=>`h${n}`))){
    const rid = await familyRecordId(`self|${f.principalId}|${part}`), sent = known[rid] || {revision:0,gone:true};
    const hash = wanted ? familySelfHash(JSON.stringify(parts[part])) : '';
    if(wanted ? sent.gone || sent.hash !== hash : !sent.gone) out.push({rid,part,value:parts[part],hash,wanted,revision:sent.revision || 0});
  }
  return out;
}
async function familySelfRecords(f,next){
  const {rid,hash,wanted,revision} = next, body = {id:rid,scope:'self',expectedRevision:revision};
  if(wanted) body.record = await familySelfSeal(f,rid,next.part,next.value,revision + 1); else body.deleted = true;
  return {body,settle:result=>{
    if(result.status === 200) f.self[rid] = {revision:result.revision,hash,gone:!wanted};
    // Sent before from this phone, but it forgot (a restore): the relay said the number.
    else if(result.status === 409) f.self[rid] = {revision:result.revision,gone:!wanted};
  }};
}
// My list may have changed. Nothing is sent when it did not.
function familySelfSoon(){ if(familyIsMember()) familySyncSoon(); }
