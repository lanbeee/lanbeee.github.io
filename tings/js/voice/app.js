// What the conversation (talk.js) can do to the open app: ask the engine, save a
// change, take it back, open pages, run the timer. It uses the same functions a
// tap does. Nothing here understands language beyond the names of pages.
import {matchSpoken, readWhen, sayDay, sayLength, sayList, sayWhen, tidy} from './words.js';
import {itemLabel} from './items.js';
import {mergeChanges, mergeReminders, mergeSettings} from './merge.js';
import {settingsCommand} from './settings.js';
import {generalCommand} from './general.js';
import {firstReminder, reminderItem} from './reminders.js';

const rowOf=hid=>{const data=load(), index=data.findIndex(h=>h?.hid===hid);return {data,index,h:data[index]};};
const page=id=>document.getElementById(id);
const openPages=()=>[...document.querySelectorAll('.sheet-wrap.open')].sort((a,b)=>(parseInt(getComputedStyle(b).zIndex,10) || 0)-(parseInt(getComputedStyle(a).zIndex,10) || 0));

// ------------------------------------------------------------------ the engine

let worker=null, serial=0;
const waiting=new Map();
function engineWorker(){
  if(worker)return worker;
  const mine=worker=new Worker('./js/voice-worker.js');
  worker.onmessage=async({data})=>{
    if(data.needle){
      // The engine may have been replaced in the meantime.
      try{
        const result=await assistantNeedleFocusRequest(data.payload,data.type);
        if(worker===mine)mine.postMessage({needle:data.needle,result});
      }catch(error){if(worker===mine)mine.postMessage({needle:data.needle,error:String(error?.message || error)});}
      return;
    }
    const wait=waiting.get(data.id);
    waiting.delete(data.id);
    if(data.error)wait?.reject(new Error(data.error));
    else wait?.resolve(data.result);
  };
  worker.onerror=event=>{
    if(worker!==mine)return;
    for(const wait of waiting.values())wait.reject(new Error(event.message || 'The voice engine stopped.'));
    waiting.clear();worker.terminate();worker=null;
  };
  return worker;
}
export function stopEngine(){
  for(const wait of waiting.values())wait.reject(new Error('stopped'));
  waiting.clear();worker?.terminate();worker=null;
}
// Loading the engine takes a moment. Do it while the person is still talking.
export const warmEngine=()=>void engineWorker();

const needleReady=()=>typeof assistantNeedleState==='function' && sortSettings.localAssistant!==false
  && sortSettings.localAssistantProvider==='needle' && assistantNeedleState().phase==='downloaded';

// Needle 3, to rank which known question is closest. Null when it is not there.
export const ranker=()=>needleReady() ? payload=>assistantNeedleFocusRequest(payload,'rankFields') : null;
export const hasNeedle=needleReady;

async function permission(){
  const native=window.TingsNative;
  if(!native?.isNative)return {};
  try{
    const [show,exact]=await Promise.all([native.notifications?.permissions?.(),native.notifications?.exactAlarmPermission?.()]);
    return {notificationsAllowed:show?.display==='granted',alarmsAllowed:exact?.exact_alarm==='granted'};
  }catch{return {};}
}

// The model may take its time over words that mean nothing. Nobody waits for that.
export const within=(ms,work)=>{
  let timer;
  return Promise.race([work.catch(()=>null),new Promise(done=>{timer=setTimeout(()=>{stopEngine();warmEngine();done(null);},ms);})]).finally(()=>clearTimeout(timer));
};
export async function ask(command,recent){
  const answer=send(command,recent);
  return needleReady() && command.focus ? await within(7000,answer) || {answer:'I didn’t catch that change. Say one change, like “45 minutes” or “high priority”.',updates:[],missed:true} : answer;
}
async function send(command,recent){
  const {storage,prefs}=nativeBackgroundSnapshot(), data=load();
  const settled=typeof _homeRenderedWeek!=='undefined' && _homeRenderedWeek && _optimizerHomeReadyDirtyKey===homePlannerDirtyKey(data);
  const message={now:Date.now(),command:{...command,...await permission()},recent:recent || {},snapshot:{storage,prefs},
    page:{native:window.TingsNative?.isNative ? window.TingsNative.platform : ''},coord:currentCoord && {lat:currentCoord.lat,lng:currentCoord.lng},needle:needleReady(),week:settled ? leanAgendaWeek(_homeRenderedWeek) : null};
  return new Promise((resolve,reject)=>{
    waiting.set(++serial,{resolve,reject});
    engineWorker().postMessage({id:serial,...message});
  });
}

// ------------------------------------------------------------ saving and undoing

function refresh(){
  refreshOpenViews();
  if(window.TingsNative?.isNative && typeof reconcileNativeReminders==='function')void reconcileNativeReminders();
}
// Edits typed on an open page would be lost under a voice change.
export function unsavedEdits(hids){
  const open=typeof detailIdx!=='undefined' && detailIdx!=null && getSheetInner('detail-sheet')?.classList.contains('tune-dirty');
  return Boolean(open && hids.includes(load()[detailIdx]?.hid));
}

// `results` are engine answers for one or more items. Saves them together and
// returns how to take exactly those changes back.
export function saveChanges(results){
  const data=load(), updates=results.flatMap(row=>row.updates), deltas=results.map(row=>row.settingsDelta).filter(Boolean);
  const conflicts=mergeChanges(data,updates);
  if(deltas.length){
    const settings=loadSortSettings();
    if(mergeSettings(settings,deltas))updateSortSetting(settings,{renderNow:false});
  }
  if(!save(data))return {error:'That could not be saved. Your storage may be full.'};
  if(deltas.some(delta=>delta.reminder)){
    const prefs=nativeReminderPreferences();
    if(mergeReminders(prefs,deltas,data,conflicts))localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY,JSON.stringify(prefs));
  }
  for(const {item,fields} of updates){
    if(fields?.includes('logs') && typeof habitTimer!=='undefined' && habitTimer && load()[habitTimer.idx]?.hid===item.hid)clearHabitTimerSilent();
  }
  refresh();
  const undo=()=>{
    const live=load(), added=updates.filter(row=>!row.old), changed=updates.filter(row=>row.old);
    const kept=mergeChanges(live,changed.map(({item,old,fields})=>({item:{...old},old:item,fields})));
    const back=deltas.filter(delta=>delta.reminder).map(({reminder})=>({reminder:{...reminder,old:reminder.item,item:reminder.old}}));
    if(!save(live))return false;
    if(back.length){
      const prefs=nativeReminderPreferences();
      if(mergeReminders(prefs,back,live,kept))localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY,JSON.stringify(prefs));
    }
    for(const {item} of added){
      const {index}=rowOf(item.hid);
      if(index>=0)doNuke(index,{silent:true});
    }
    refresh();
    return kept.length<updates.length;
  };
  return {undo,conflicts};
}

// ------------------------------------------------------------- phone reminders

const phone=()=>window.TingsNative?.isNative && window.TingsNative.notifications || null;
export const onPhone=()=>Boolean(phone());
export const reminderOf=hid=>({item:reminderItem(rowOf(hid).h,Date.now()),now:nativeReminderPreferences().items['item:'+hid] || {}});
// Everything that has a reminder now.
export function reminded(){
  const {items,enabled}=nativeReminderPreferences();
  return enabled ? load().filter(h=>!(h.type==='task' && !isEventItem(h) && isTaskDone(h)) && ['start','due'].some(edge=>/^(?:notification|alarm)$/.test(items['item:'+h.hid]?.[edge] || ''))).map(h=>h.hid) : [];
}
// Ask the phone once, when it is needed. Returns why there can be no reminder, or null.
async function mayRemind(alarm){
  const api=phone(), ok=async(state,ask,key)=>{let now=await api[state]?.();if(now && now[key]!=='granted' && now[key]!=='denied' && api[ask])now=await api[ask]();return !now || now[key]==='granted';};
  try{
    if(!await ok('permissions','requestPermissions','display'))return 'Notifications are off for Tings, so there is no reminder. You can turn them on in your phone’s settings.';
    if(alarm && !await ok('exactAlarmPermission','requestExactAlarmPermission','exact_alarm'))return 'Alarms are off for Tings, so there is no alarm. You can turn them on in your phone’s settings.';
    return null;
  }catch{return 'I couldn’t set the phone reminder.';}
}
const reminderDelta=(hid,patch)=>{
  const prefs=nativeReminderPreferences(), owner='item:'+hid, old=prefs.items[owner] || {};
  return {reminder:{owner,old,item:{...old,...patch},enabled:true,wasEnabled:prefs.enabled}};
};
// `out` is what the engine changed in the same turn, or null for the reminder alone.
export async function remind(hid,patch,{alarm=false,out=null}={}){
  const off=Object.values(patch).every(value=>value==='off'), stop=off ? null : await mayRemind(alarm);
  if(stop)return {stop};
  const name=nameOf(hid), base=out?.updates?.length ? out : {updates:[{item:{hid,name},old:{hid,name},fields:[]}]};
  return {...base,settingsDelta:{...base.settingsDelta,...reminderDelta(hid,patch)}};
}
// "Remind me to call the bank tomorrow", then "at 10": an automatic reminder of 9 AM
// becomes one at 10. Null when it stays, or when somebody chose it.
export function followReminder(hid,out){
  const update=out.updates?.[0], h=rowOf(hid).h, prefs=nativeReminderPreferences(), now=prefs.items['item:'+hid];
  if(!phone() || !now || !update?.old || !h || out.settingsDelta?.reminder)return null;
  const changed={...h,...Object.fromEntries(update.fields.map(key=>[key,update.item[key]]))};
  const on=mode=>/^(?:notification|alarm)$/.test(mode || ''), live=row=>JSON.stringify([on(row.start) && [row.start,row.startLeadMinutes || 0],on(row.due) && [row.due,row.dueDaysBefore || 0,row.dueMinute ?? 540]]);
  const rule=(h,asked)=>firstReminder(h,{asked,alarm:[now.start,now.due].includes('alarm'),prefs},Date.now()), next=rule(changed,true);
  if(!next || live(next.patch)===live(now) || ![true,false].some(asked=>live(rule(h,asked)?.patch || {})===live(now)))return null;
  const patch={...(on(now.start) ? {start:'off'} : {}),...(on(now.due) ? {due:'off'} : {}),...next.patch};
  return {out:{...out,settingsDelta:{...out.settingsDelta,...reminderDelta(hid,patch)}},say:next.say};
}
// A new item's reminder that was waiting for the phone's permission.
export async function addReminder(out,told=false){
  const {minds}=out, hid=out.updates[0].item.hid;
  if(!minds)return out;
  if(!phone())return minds.asked && !told ? {...out,answer:out.answer+' Reminders only come from the Tings phone app.'} : out;
  // Nobody asked for this one, so the phone asks for permission once and never again.
  const prefs=nativeReminderPreferences();
  if(!minds.asked && !prefs.enabled)localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY,JSON.stringify({...prefs,firstReminderPrompt:'requested'}));
  const ready=await remind(hid,minds.patch,{alarm:Object.values(minds.patch).includes('alarm'),out});
  return ready.stop ? minds.asked ? {...out,answer:out.answer+' '+ready.stop} : out : {...ready,answer:out.answer+' '+minds.say};
}

export function remove(hids){
  const data=load(), removed=[], kept=[];
  const entries=hids.map(hid=>({hid,index:data.findIndex(h=>h?.hid===hid)})).filter(row=>row.index>=0).map(row=>({...row,item:structuredClone(data[row.index])}));
  for(const entry of entries){
    const {index}=rowOf(entry.hid);
    if(doNuke(index,{silent:true}))removed.push(entry);
    else kept.push(entry.item.name);
  }
  if(typeof detailIdx!=='undefined' && detailIdx!=null && page('detail-sheet')?.classList.contains('open'))closeSheet('detail-sheet');
  refresh();
  return {count:removed.length,kept,undo:()=>assistantFocusUndoBulkAction({kind:'delete',removed}).ok};
}

// --------------------------------------------------------------- timer and pages

export function startTimer(hid){
  const {index,h}=rowOf(hid);
  if(!h)return {say:'That item is no longer there.'};
  if(!habitTimerEligible(h))return {say:h.name+' can’t be timed.'};
  if(typeof habitTimer!=='undefined' && habitTimer){
    const other=load()[habitTimer.idx];
    return {say:other?.hid===hid ? h.name+' is already running.' : (other?.name || 'Another item')+' is still running. Say “stop the timer” first.'};
  }
  if(!startHabitTimer(index,{toast:false}))return {say:'I couldn’t start '+h.name+'.'};
  return {say:'Started '+h.name+'. Say “stop the timer” when you finish.',undo:()=>{stopHabitTimer(false);return true;}};
}
export function stopTimer(){
  if(typeof habitTimer==='undefined' || !habitTimer)return {say:'No timer is running.'};
  const {hid,name,trackValue}=load()[habitTimer.idx] || {}, minutes=Math.max(1,Math.round((Date.now()-habitTimer.startedAt)/60000));
  if(trackValue){stopHabitTimer(true,true);return {say:'Stopped. Add the value on screen.'};}
  stopHabitTimer(false);
  const {data,index,h}=rowOf(hid);
  if(!h)return {say:'Stopped.'};
  const old=structuredClone(h);
  recordHabitCompletion(data[index],{at:Date.now(),minutes});
  if(!save(data))return {say:'I stopped it, but could not save the time.'};
  refresh();
  return {say:'Stopped. Logged '+sayLength(minutes)+' of '+name+'.',hid,undo:()=>{
    const live=load(), now=rowOf(hid).h;
    const done=assistantFocusUndoBulkAction({kind:'mutate',items:[{hid,before:old,after:now}]});
    return Boolean(done.ok && live);
  }};
}

export function openItem(hid){
  const {index}=rowOf(hid);
  if(index<0)return false;
  openDetail(index);
  return page('detail-sheet')?.classList.contains('open') || paneTierActive();
}
export function duplicate(hid){
  if(!openItem(hid))return {say:'I couldn’t open that item.'};
  page('detail-duplicate').click();
  return {say:'Here is a copy. Change what you like, then add it.'};
}

const places=()=>locationOptions();
function presence(q){
  const gone=/^(?:i(?:'m| am) (?:not|no longer) (?:at|in) .+|i(?:'ve| have)? (?:just )?left .+|use (?:my )?(?:gps|live location|real location|current location)|(?:clear|reset|forget) (?:my )?(?:place|location))$/.test(q);
  if(gone){
    const old=sortSettings.pinnedLocationId;
    if(!old)return /gps|live|real|current/.test(q) ? {say:'Tings is already using your live location when it is on.'} : /^i\b/.test(q) && matchSpoken(places(),q.replace(/^i(?:'ve| have|'m| am)? (?:just )?(?:left|not at|not in|no longer at|no longer in) (?:the |my )?/,'')).rows.length ? {say:'Okay.'} : null;
    clearPinnedLocation();
    return {say:'Okay, I no longer assume you are there.',undo:()=>{setManualLocationId(old);return true;}};
  }
  if(/^(?:where am i|what(?:'s| is) my (?:current )?(?:location|place)|where do you think i am)$/.test(q)){
    const here=places().find(row=>row.id===currentLocationId());
    return {say:here ? 'Tings has you at '+here.name+'.' : 'Tings doesn’t know where you are. Say “I’m at home” or another saved place.'};
  }
  const at=q.match(/^i(?:'m| am| just)?(?: now| back| already| just)* (?:at|in|got to|arrived at|reached|got) (?:the |my )?(.+?)(?: now| already)?$/) || q.match(/^i(?:'m| am)(?: now| back| already)* (home)(?: now)?$/)
    || q.match(/^set my (?:place|location) to (?:the )?(.+)$/);
  if(!at)return null;
  const found=matchSpoken(places(),at[1]);
  if(!found.rows.length || found.rest.length)return null;
  const place=found.rows[0], old=sortSettings.pinnedLocationId;
  setManualLocationId(place.id);
  return {say:'Okay, you’re at '+place.name+'. The plan follows from there.',undo:()=>{old ? setManualLocationId(old) : clearPinnedLocation();return true;}};
}

function scroller(){
  const inner=openPages()[0]?.querySelector('.settings-stack,.sheet,.detail-page') || document.querySelector('.pane-list');
  let node=inner;
  while(node && node!==document.body && node.scrollHeight<=node.clientHeight+4)node=node.parentElement;
  return !node || node===document.body ? document.scrollingElement : node;
}

export const placeName=id=>places().find(place=>place.id===id)?.name;
function map(q){
  const said=q.match(/^open (?:the |a )?(?:maps?|directions|navigation) (?:for|to) (?:the |my )?(.+)$/);
  const found=said && matchSpoken(places(),said[1]);
  return found?.rows.length && !found.rest.length ? openTravelLegInMaps(found.rows[0].id) ? {say:'Here is the map.'} : {say:found.rows[0].name+' has no pin on the map yet.'} : null;
}

function pages(q){
  const go='(?:open|show(?: me)?|go to|take me to|bring up|switch to|see)(?: the| my)? ';
  if(new RegExp(`^(?:${go})?(?:calendar|month(?: view)?|calendar view)$`).test(q) && (q.split(' ').length>1 || q==='calendar')){openCalendarOverview({range:/month/.test(q) ? 'month' : 'recent'});return {say:'Here is the calendar.',quiet:true};}
  if(new RegExp(`^${go}(?:week(?: view| plan| calendar)?|weekly (?:view|plan))$`).test(q)){openWeekView();return {say:'Here is your week.',quiet:true};}
  if(/^(?:go (?:back|home)|home(?: screen)?|back|close (?:this|it|that|the (?:page|window|sheet|calendar|settings))|(?:open|show|take me)(?: to)?(?: the| my)? home(?: screen| page)?|exit)$/.test(q)){
    const open=openPages();
    if(!open.length)return {say:'You are on the home screen.'};
    for(const sheet of /home/.test(q) ? open : open.slice(0,1))sheet.id==='settings-sheet' ? closeSettingsSheet() : closeSheet(sheet.id);
    return {say:/home/.test(q) ? 'Home.' : 'Closed.',quiet:true};
  }
  const scroll=q.match(/^(?:scroll|page|go|move)(?: (?:to|to the|the page|all the way))? (down|up|top|bottom)(?: a (?:bit|little)| more)?$/) || q.match(/^(?:next|previous) page$/);
  if(scroll){
    const node=scroller(), way=scroll[1] || (/next/.test(q) ? 'down' : 'up');
    node.scrollBy({top:(way==='down' ? .7 : way==='up' ? -.7 : way==='top' ? -1e6 : 1e6)*(way==='top' || way==='bottom' ? 1 : node.clientHeight),behavior:'smooth'});
    return {say:'Okay.',quiet:true};
  }
  if(/^(?:(?:please )?(?:replan|re-plan|plan again|refresh|reload|update|recalculate|redo|rebuild)(?: (?:it|my|the|everything|today|home))*(?: (?:plan|agenda|schedule|list|day|week|app))?)$/.test(q)){void refreshHomeAgenda();return {say:'Planning again.',quiet:true};}
  if(/^(?:open|show|go to)(?: the)? (?:add|new item|new task|new habit)(?: page| form| screen)?$/.test(q)){openAddSheetFromChrome();return {say:'Here is the add page.',close:true};}
  const search=q.match(/^(?:search|search for|look up|look for) (?:for )?(.+)$/);
  if(search){
    while(openPages().length)closeSheet(openPages()[0].id);
    setSearchOpen(true,{focus:false});
    searchQuery=search[1];page('habit-search').value=search[1];
    render();updateSearchUi();
    return {say:'Showing results for '+search[1]+'.'};
  }
  if(/^(?:close|clear|stop|end)(?: the)? search$/.test(q)){closeSearch();if(searchQuery){searchQuery='';page('habit-search').value='';render();}return {say:'Search is closed.',quiet:true};}
  if(/^(?:clear|remove|reset|turn off|no)(?: the| all| my| all the)? filters?$|^show (?:everything|all)(?: again| items)?$|^stop filtering$/.test(q)){
    clearSharedFilters();applyHomeFilterChange();
    return {say:'Showing everything.'};
  }
  return null;
}

// Show only these on the home list, when the filter page can say the same.
export function filterHome(filter){
  if(isMinimalMode() || !filter.keys)return false;
  const old=homeFilterSelection();
  clearSharedFilters();
  for(const [kind,keys] of Object.entries(filter.keys))setSharedFilter(kind,keys);
  applyHomeFilterChange();
  return ()=>{clearSharedFilters();for(const kind of ['topic','location','type','when','priority','duration','trait'])setSharedFilter(kind,old[kind]);applyHomeFilterChange();return true;};
}

// App-wide sentences: settings, pages, presence, the timer.
export function appCommand(text,locked){
  const q=tidy(text).toLowerCase().replace(/^(?:(?:can|could|would|will) you (?:please )?|please |let's )/,'').replace(/ (?:please|for me)$/,'');
  if(!locked && /^(?:set|start|run|begin)(?: a| an| the| my)?(?: new)? (?:(?:\d+|\w+)[ -](?:minutes?|hours?|mins?) )?(?:timer|stopwatch|countdown)(?: (?:for|of) (?:\d+|an?|\w+|half an) (?:minutes?|hours?|mins?|seconds?))?$/.test(q))return {say:'I time one of your items. Say “start the timer for” and its name.'};
  if(/^(?:pause|hold|suspend)(?: the| my)? (?:timer|session|stopwatch|clock)(?: for .+)?$/.test(q))return {say:typeof habitTimer!=='undefined' && habitTimer ? 'A timer can’t be paused. Say “stop the timer” to end it.' : 'No timer is running.'};
  if(/^(?:stop|end|finish)(?: the| my)? (?:timer|session|stopwatch|clock)$|^i'm done with (?:the|my) (?:timer|session)$/.test(q))return stopTimer();
  return presence(q) || map(q) || generalCommand(q.replace(/[.?!]+$/,'')) || pages(q) || settingsCommand(text,locked);
}

export const view={
  // Hids the home list shows on a day, for "everything today".
  agenda(hid,day){
    const week=typeof _homeRenderedWeek!=='undefined' ? _homeRenderedWeek : null;
    const row=week?.days?.find(row=>assistantDayBase(row.dayBase)===assistantDayBase(day));
    return Boolean(row && assistantQueryDayRows(row,load()).some(({habit})=>habit?.hid===hid));
  },
  shown:()=>homeSelectVisibleHids(),
};
// What is open and short enough, the most pressing first: late, planned today, then the rest.
export function fitting(minutes){
  const today=assistantDayBase(Date.now()), rank=h=>h.type==='task' && h.dueDate!=null && h.dueDate<today ? 0 : view.agenda(h.hid,today) ? 1 : 2;
  return load().filter(h=>h?.hid && !h.appointment && h.durationMinutes>0 && h.durationMinutes<=minutes && !['reduce','zero'].includes(h.type) && !(h.type==='task' ? isTaskDone(h) : (h.logs || []).some(log=>assistantDayBase(log)===today)))
    .sort((a,b)=>rank(a)-rank(b) || (a.priority ?? 2)-(b.priority ?? 2) || b.durationMinutes-a.durationMinutes).map(h=>h.hid);
}
// Work that repeats every day has its own turn tomorrow.
export const canWait=hid=>{const {h}=rowOf(hid);return Boolean(h) && !h.appointment && (h.type==='task' || h.target>1);};
// The one place an item happens at.
export const placeOf=hid=>{const ids=rowOf(hid).h?.locationIds || [];return ids.length===1 ? placeName(ids[0]) : null;};
export const nameOf=hid=>rowOf(hid).h?.name || '';
// Has it a clock time of its own?
export const timed=hid=>{const {h}=rowOf(hid);return Boolean(h && (h.appointment || h.eventTime!=null || h.type!=='task'));};
export const labelOf=hid=>{const {h}=rowOf(hid);return h ? itemLabel(h) : '';};
// "Dentist, Friday at 3 PM": enough to know it is the right one.
export const brief=hid=>{
  const {h}=rowOf(hid), now=Date.now();
  if(!h)return '';
  const clock=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
  if(h.appointment){
    const once=h.appointment.repeat==='once', day=new Date(h.appointment.startDate+'T12:00:00').getTime();
    return h.name+', '+(once ? sayWhen({day,minute:h.appointment.startMinute},now) : 'repeats at '+sayWhen({day:now,minute:h.appointment.startMinute},now).replace(/^today at /,''));
  }
  if(h.type==='task')return h.name+(isTaskDone(h) ? ', done' : h.eventTime!=null ? ', '+sayWhen({day:h.eventTime,minute:clock(h.eventTime)},now) : h.dueDate!=null ? ', '+(h.dueDate<assistantDayBase(now) ? 'was due ' : 'due ')+sayWhen({day:h.dueDate},now) : '');
  return itemLabel(h).replace(/^the habit /,'');
};
// The day of a repeating event's next occurrence, said as a date.
export function nextDate(hid){
  const {h}=rowOf(hid), today=assistantDayBase(Date.now());
  for(let i=0;i<60;i++){
    const day=assistantAddCalendarDays(today,i), at=appointmentOccurrence(h,dateKey(day));
    if(at && at.end>Date.now())return sayWhen({day},Date.now());
  }
  return 'today';
}
// Whether a one-time event is on the day that was said.
export function isOn(hid,said){
  const {h}=rowOf(hid), when=readWhen(said,Date.now());
  return !when || !h?.appointment || !!appointmentOccurrence(h,dateKey(when.day));
}
// The one day an item is on, or null.
export function dayOf(hid){
  const {h}=rowOf(hid), at=h?.appointment ? h.appointment.repeat==='once' ? appointmentOccurrence(h,h.appointment.startDate)?.start : null : h?.type==='task' ? h.eventTime ?? h.dueDate : null;
  return at==null ? null : assistantDayBase(at);
}
export const repeats=hid=>{const {h}=rowOf(hid);return Boolean(h?.appointment && h.appointment.repeat!=='once');};
export const focusOf=hid=>{const {h}=rowOf(hid);return h && {hid,label:itemLabel(h),name:h.name};};
export const sayNames=(hids,most=4)=>{
  const names=hids.map(nameOf).filter(Boolean);
  return names.length>most ? names.slice(0,most-1).join(', ')+' and '+(names.length-most+1)+' more' : sayList(names);
};
