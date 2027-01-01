// Shared agenda-to-reminder projection; OS delivery is supplied by the native shell.
// Preferences are device-local and intentionally separate from clone settings.
const NATIVE_REMINDERS_KEY = 'tings_native_reminders_v1';
const NATIVE_REMINDER_DEFAULTS = {version:4,enabled:false,items:{}};
const NATIVE_REMINDER_EDGES = [['start','start'],['startSecond','second reminder'],['end','end'],['due','due date'],['travelStart','travel: departure'],['travelEnd','travel: arrival'],['missed','drop warning']];
const NATIVE_START_REMINDER_LEADS = [[0,'at the start'],[5,'5 min before'],[10,'10 min before'],[15,'15 min before'],[30,'30 min before'],[60,'1 hour before']];
const NATIVE_EVENT_REMINDER_LEADS = [...NATIVE_START_REMINDER_LEADS,[120,'2 hours before'],[1440,'1 day before'],[2880,'2 days before']];
function nativeBusyReminderKey(block,index){
  return block ? `busy:${block.reminderId || JSON.stringify([index,block.label,block.start,block.end,block.days])}` : '';
}
function nativeReminderPreferences(){
  try{
    const saved = JSON.parse(localStorage.getItem(NATIVE_REMINDERS_KEY) || 'null');
    if(!saved)return {...NATIVE_REMINDER_DEFAULTS,items:{},firstReminderPrompt:'available'};
    if(saved.version === 4)return {...NATIVE_REMINDER_DEFAULTS,...saved,
      daily:nativeCatchupRule(saved.daily),weekly:nativeCatchupRule(saved.weekly,true),
      items:saved.items && typeof saved.items==='object' && !Array.isArray(saved.items) ? saved.items : {}};
    if(saved.version === 2 || saved.version === 3){
      // Version 3 always used fifteen minutes, ignoring older stored leads.
      // Preserve that effective timing and the existing delivery choice.
      const items=Object.fromEntries(Object.entries(saved.items || {}).map(([owner,choice])=>
        [owner,{...choice,missedLeadMinutes:15,dates:Object.fromEntries(Object.entries(choice.dates || {})
          .map(([day,patch])=>[day,{...patch,...('missedLeadMinutes' in patch ? {missedLeadMinutes:15} : {})}]))}]));
      const next={...NATIVE_REMINDER_DEFAULTS,...saved,version:4,items};
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(next));return next;
    }
    // Materialize the old blanket choices once. New items never inherit them.
    const legacy = {taskStart:true,habitStart:true,travelStart:true,...saved};
    const items = {};
    const modes = kind=>Object.fromEntries(NATIVE_REMINDER_EDGES.map(([edge])=>{
      const oldKey = edge.startsWith('travel') ? edge : kind + edge[0].toUpperCase() + edge.slice(1);
      return [edge,legacy[oldKey] ? (legacy.alarmTypes?.[oldKey] ? 'alarm' : 'notification') : 'off'];
    }));
    for(const h of load())items[`item:${h.hid}`] = modes(h.type === 'task' ? 'task' : 'habit');
    normalizeBlockedTimes(sortSettings.blockedTimes).forEach((block,i)=>items[nativeBusyReminderKey(block,i)] = modes('busy'));
    const next = {version:4,enabled:Boolean(saved.enabled),items};
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(next));return next;
  }catch(_){return {...NATIVE_REMINDER_DEFAULTS,items:{}};}
}
let _nativeDeliveryPrefs={key:'',value:null};
// Resolve series inheritance at delivery time, including instances first seen
// by the background worker. Never persist expanded defaults as overrides.
function nativeCalendarReminderPreferences(prefs,data){
  const items={...prefs.items},raw=prefs.calendarOverrides || prefs.items || {};
  if(prefs.calendarOverrides)for(const owner of Object.keys(items))if(owner.startsWith('item:device:'))delete items[owner];
  for(const h of data || []){
    if(h.source!=='device')continue;
    const owner=`item:${h.hid}`,series=h.calendarSeriesId ? raw[`calendar-series:${h.calendarSeriesId}`] : null;
    if(series || raw[owner])items[owner]={...series,...raw[owner]};
  }
  return {...prefs,items};
}
function nativeCalendarReminderScope(h){
  const body=document.createElement('div');
  const label=document.createElement('label');label.className='planning-field';label.textContent='edit reminders for';
  const scope=document.createElement('select');scope.className='mini-select';scope.setAttribute('aria-label','edit reminders for');
  for(const [value,text] of [['series','all dates'],['occurrence','this date']]){
    const option=document.createElement('option');option.value=value;option.textContent=text;scope.append(option);
  }
  label.append(scope);body.append(label);
  const controls=document.createElement('div');body.append(controls);
  const paint=()=>{
    const owner=scope.value==='series' ? `calendar-series:${h.calendarSeriesId}` : `item:${h.hid}`;
    const nodes=[];
    if(window.TingsNative.quiet)nodes.push(nativeDndControl(owner,'DND during this event'));
    nodes.push(nativeItemReminderControls(owner,h.name,{meeting:true,hideMissed:true}));
    controls.replaceChildren(...nodes);
  };
  scope.addEventListener('change',paint);paint();
  const reset=document.createElement('button');reset.type='button';reset.className='btn';reset.textContent='use the usual reminders for this date';
  reset.addEventListener('click',async()=>{
    const prefs=nativeReminderPreferences();delete prefs.items[`item:${h.hid}`];
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    nativeReminderLastSignature='';await reconcileNativeReminders();await reconcileNativeQuiet();paint();showToast('reminders reset');
  });body.append(reset);
  const hint=document.createElement('p');hint.className='field-hint';hint.textContent='Your calendar app may also notify you.';body.append(hint);
  return body;
}
function nativeReminderDeliveryPreferences(data,prefs,now=Date.now()){
  prefs=nativeCalendarReminderPreferences(prefs,data);
  const rev=typeof plannerDataRevision==='function'?plannerDataRevision():(data||[]).length;
  const key=`${rev}\n${dateKey(now)}\n${prefs.enabled}\n${JSON.stringify(prefs.items||{})}\n${JSON.stringify(prefs.calendarOverrides||{})}`;
  if(_nativeDeliveryPrefs.key===key)return _nativeDeliveryPrefs.value;
  const items={};
  for(const [owner,choices] of Object.entries(prefs.items || {})){
    if(!owner.startsWith('item:')){items[owner]=choices;continue;}
    const h=data.find(h=>`item:${h.hid}`===owner);
    if(!h || isCalendarIgnored(h) || h.type==='zero' || (h.type==='task' && isTaskDone(h)))continue;
    const resolvedDays=[];
    const separate=!isOpportunityHabit(h) && normalizeHabitScheduleOptions(h.scheduleOptions).some(o=>habitScheduleOptionSameDayMode(o)==='separate');
    for(let offset=-7;offset<=7;offset++){
      const day=offsetCalendarDay(now,offset);
      if(!separate && completedOnDay(h,day))resolvedDays.push(dateKey(day));
    }
    const actualLogs=normalizeLogs(h.logs).filter(log=>!isPlanLog(log));
    const resolvedOccurrences=actualLogs.map(logOccurrenceKey).filter(Boolean);
    const lastCompletedAtByDay={};
    if(h.breakable){
      for(const log of actualLogs){
        const ts=logTime(log),dk=dateKey(ts);
        if(!resolvedDays.includes(dk) && (!lastCompletedAtByDay[dk] || ts>lastCompletedAtByDay[dk])){
          lastCompletedAtByDay[dk]=ts;
        }
      }
    }
    items[owner]={...choices,resolvedDays,resolvedOccurrences,
      ...(Object.keys(lastCompletedAtByDay).length ? {lastCompletedAtByDay} : {})};
  }
  const value={...prefs,items};
  _nativeDeliveryPrefs={key,value};
  return value;
}
function nativeReminderOwner(row,data,settings,dataById=null){
  if(!row)return '';
  if(row.kind === 'blocked')return nativeBusyReminderKey(normalizeBlockedTimes(settings.blockedTimes)[row.blockIndex],row.blockIndex);
  const hid = row.h?.hid || data[row.i]?.hid;
  return hid && (dataById ? dataById.has(hid) : data.some(h=>h.hid === hid)) ? `item:${hid}` : '';
}
// Give busy times a stable identity without tying reminders to names or list positions.
function nativeEnsureBusyReminderIds(){
  if(!window.TingsNative?.isNative)return;
  const prefs = nativeReminderPreferences();
  const blocks = normalizeBlockedTimes(sortSettings.blockedTimes);
  let changed = false;
  blocks.forEach((block,i)=>{
    if(block.reminderId)return;
    const old = nativeBusyReminderKey(block,i);
    block.reminderId = crypto.randomUUID();changed = true;
    if(prefs.items[old]){prefs.items[nativeBusyReminderKey(block,i)] = prefs.items[old];delete prefs.items[old];}
  });
  if(changed){
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    updateSortSetting({blockedTimes:blocks},{renderNow:false});
  }
}
// Date patches replace individual edges; the owner and event identity never change.
function nativeReminderChoices(prefs,owner,dayKey){
  const h=owner.startsWith('item:device:') ? load().find(h=>`item:${h.hid}`===owner) : null;
  const choice={...(h?.calendarSeriesId ? prefs.items?.[`calendar-series:${h.calendarSeriesId}`] : {}),...prefs.items?.[owner]};
  return {...choice,...(dayKey ? choice.dates?.[dayKey] : {})};
}
function nativeSaveReminderPatch(prefs,owner,patch,dayKey){
  const choice={...prefs.items[owner]};
  if(dayKey)choice.dates={...choice.dates,[dayKey]:{...choice.dates?.[dayKey],...patch}};
  else Object.assign(choice,patch);
  prefs.items[owner]=choice;
  localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
}
async function nativeResetReminderDate(owner,dayKey,{travelOnly=false}={}){
  const prefs=nativeReminderPreferences(),choice={...prefs.items[owner]},dates={...choice.dates};
  const patch={...dates[dayKey]};
  for(const edge of travelOnly ? ['travelStart','travelEnd','travelLeadMinutes'] : [...NATIVE_REMINDER_EDGES.map(([edge])=>edge),'startLeadMinutes','secondStartLeadMinutes','dueDaysBefore','dueMinute','travelLeadMinutes','missedLeadMinutes','sound','dnd'])delete patch[edge];
  if(Object.keys(patch).length)dates[dayKey]=patch;else delete dates[dayKey];
  prefs.items[owner]={...choice,dates};localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
  nativeReminderLastSignature='';await reconcileNativeReminders();await reconcileNativeQuiet();
}
function nativeCardReminderControls(owner,name,dayKey,{travelOnly=false}={}){
  const host=document.createElement('details');host.className='utility-sheet-disclosure native-card-reminders';
  const summary=document.createElement('summary');
  const title=document.createElement('span');title.textContent='reminders';
  const chevron=document.createElement('i');chevron.className='ti ti-chevron-down';chevron.setAttribute('aria-hidden','true');
  summary.append(title,chevron);host.append(summary);
  const content=document.createElement('div');content.className='utility-disclosure-body';host.append(content);
  const scope=document.createElement('select');scope.className='native-reminder-choice';scope.dataset.reminderScope=owner;
  scope.tabIndex=-1;scope.setAttribute('aria-hidden','true');
  const dateLabel=new Date(`${dayKey}T12:00:00`).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const scopeRow=document.createElement('div');scopeRow.className='native-reminder-row';
  const scopeSeg=document.createElement('div');scopeSeg.className='seg native-reminder-seg';scopeSeg.setAttribute('role','group');scopeSeg.setAttribute('aria-label','edit reminders for');
  for(const [value,text] of [['date',dateLabel],['series','all dates']]){
    const option=document.createElement('option');option.value=value;option.textContent=text;scope.append(option);
    const btn=document.createElement('button');btn.type='button';btn.className='seg-opt';btn.dataset.value=value;btn.textContent=text;
    btn.addEventListener('click',()=>{if(scope.value===value)return;scope.value=value;scope.dispatchEvent(new Event('change'));});
    scopeSeg.append(btn);
  }
  scope.value='date';
  const syncScope=()=>scopeSeg.querySelectorAll('.seg-opt').forEach(btn=>{
    const on=btn.dataset.value===scope.value;btn.classList.toggle('on',on);btn.setAttribute('aria-pressed',String(on));
  });
  scopeRow.append(scopeSeg,scope);content.append(scopeRow);
  const body=document.createElement('div');content.append(body);
  const paint=()=>{
    body.replaceChildren(nativeItemReminderControls(owner,name,{compact:true,travelOnly,
      dayKey:scope.value==='date' ? dayKey : null}));
    if(scope.value!=='date')return;
    const reset=document.createElement('button');reset.type='button';reset.className='mini-text-btn';reset.textContent='use the usual reminders for this date';
    reset.addEventListener('click',async()=>{
      reset.disabled=true;
      try{
        await nativeResetReminderDate(owner,dayKey,{travelOnly});paint();showToast('reminders reset');
      }finally{reset.disabled=false;}
    });body.append(reset);
  };
  scope.addEventListener('change',()=>{syncScope();paint();});syncScope();paint();return host;
}
function renderNativeBlockEditorReminders(block,dayKey){
  document.getElementById('block-edit-reminders')?.remove();
  if(!window.TingsNative?.isNative || !block)return;
  const controls=nativeCardReminderControls(nativeBusyReminderKey(block),block.label,dayKey);
  controls.id='block-edit-reminders';
  document.querySelector('#block-edit-sheet .utility-sheet-actions')?.before(controls);
}
function renderNativeTravelEditorReminders(destination,dayKey){
  document.getElementById('travel-edit-reminders')?.remove();
  if(!window.TingsNative?.isNative || !destination || !dayKey)return;
  nativeEnsureBusyReminderIds();
  const data=load(),owner=nativeReminderOwner(destination,data,sortSettings);
  if(!owner)return;
  const name=destination.kind==='blocked' ? destination.label : (destination.h?.name || data[destination.i]?.name || 'destination');
  const controls=nativeCardReminderControls(owner,name,dayKey,{travelOnly:true});controls.id='travel-edit-reminders';
  document.querySelector('#travel-edit-sheet .utility-sheet-actions')?.before(controls);
}
function nativeReminderFace(edge,meeting){
  if(meeting && edge==='start')return 'first reminder';
  if(meeting && edge==='startSecond')return 'second reminder';
  return {start:'when it starts',end:'when it ends',due:'on the due date',travelStart:'when you leave',travelEnd:'when you arrive',missed:'if it may not fit'}[edge] || edge;
}
const nativeItemSoundRefreshers = new WeakMap();
let _nativeItemSoundHelpSeq = 0;
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)document.querySelectorAll('.native-reminder-sound').forEach(host=>nativeItemSoundRefreshers.get(host)?.());
});
function nativeItemSoundControl(owner,dayKey){
  const api=window.TingsNative?.sounds;
  if(!window.TingsNative?.isNative || !api || typeof api.status!=='function')return null;
  const host=document.createElement('div');host.className='native-reminder-sound';
  const select=document.createElement('select');select.className='mini-select';select.dataset.reminderSound=owner;
  select.setAttribute('aria-label','notification sound');select.disabled=true;
  const sources = ['a built-in tone'];
  if(typeof api.addPick==='function')sources.push('a phone sound');
  if(typeof api.addFile==='function')sources.push('an audio file');
  const helpId = `native-item-sound-help-${++_nativeItemSoundHelpSeq}`;
  const helpHtml = typeof uiSettingsHelpHtml === 'function'
    ? uiSettingsHelpHtml({id:helpId,title:'notification sound',body:`<p>${dayKey ? 'For this date.' : 'For this item.'} Use the default or choose ${sources.join(', ')}. Ringing alarms keep the phone’s alarm tone.</p>`,labelClass:'native-reminder-name'})
    : '<span class="native-reminder-name">notification sound</span>';
  const headerWrap=document.createElement('div');headerWrap.innerHTML=helpHtml;
  const actions=document.createElement('div');actions.className='native-sound-actions';
  const preview=document.createElement('button');preview.type='button';preview.className='btn';preview.textContent='Preview';preview.disabled=true;
  const stop=document.createElement('button');stop.type='button';stop.className='btn';stop.textContent='Stop preview';
  const links=document.createElement('div');links.className='settings-actions';
  const phone=document.createElement('button');phone.type='button';phone.className='mini-text-btn';phone.textContent='Choose phone sound';
  const file=document.createElement('button');file.type='button';file.className='mini-text-btn';file.textContent='Choose audio file';
  const android=document.createElement('button');android.type='button';android.className='mini-text-btn';android.textContent='Android sound settings';
  let busy=false,revision=0;
  const draft=()=>{
    if(!host.closest('#detail-sheet') || typeof detailUnsavedReminders==='undefined')return null;
    const pending=detailUnsavedReminders;
    const staged=pending?.hid && `item:${pending.hid}`===owner ? pending.session : null;
    const stagedDate=staged?.eventScope==='occurrence' ? staged.occurrenceDate : null;
    return (dayKey || null)===stagedDate ? staged : null;
  };
  const savedId=()=>{
    const pending=draft()?.changes.find(change=>change.field==='reminderSound');
    if(pending)return pending.op==='clear' ? '' : pending.value;
    const choice=nativeReminderPreferences().items[owner];
    return nativeReminderSoundId(dayKey ? choice?.dates?.[dayKey] : choice);
  };
  const defaultId=()=>{
    const prefs = nativeReminderPreferences();
    const choice = {...prefs.items[owner]};
    if(!dayKey)delete choice.sound;
    prefs.items[owner] = choice;
    const inherited = nativeReminderSoundId(nativeReminderChoices(prefs,owner));
    return inherited || (/^item:sample-prayer-(fajr|dhuhr|asr|maghrib|isha)$/.test(owner) ? 'warm' : '');
  };
  const effectiveId=()=>savedId() || defaultId() || undefined;
  async function persist(id){
    const staged=draft();
    if(staged){
      staged.changes=staged.changes.filter(change=>change.field!=='reminderSound');
      staged.changes.push({field:'reminderSound',op:id ? 'set' : 'clear',value:id || null});
      return;
    }
    const prefs=nativeReminderPreferences();
    const choice={...(prefs.items[owner] || {})};
    if(dayKey){
      const dates={...choice.dates};
      const entry={...dates[dayKey]};
      if(id)entry.sound=id;else delete entry.sound;
      if(Object.keys(entry).length)dates[dayKey]=entry;else delete dates[dayKey];
      if(Object.keys(dates).length)choice.dates=dates;else delete choice.dates;
    }else if(id)choice.sound=id;else delete choice.sound;
    prefs.items[owner]=choice;
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    nativeReminderLastSignature='';
    await reconcileNativeReminders();
    showToast('notification sound saved',2800);
  }
  function paint(state){
    const current=savedId();
    const inherited=defaultId();
    const defaultName=(state.choices || []).find(choice=>choice.id===inherited)?.name || state.effectiveName;
    const options=[{id:'',name:defaultName ? `Use the default (${defaultName})` : 'Use the default'}];
    for(const choice of state.choices || [])if(nativeReminderItemSoundChoice(choice))options.push(choice);
    if(current && !options.some(option=>option.id===current))options.push({id:current,name:'Saved sound'});
    select.replaceChildren(...options.map(choice=>{
      const option=document.createElement('option');option.value=choice.id;option.textContent=choice.name || choice.id;return option;
    }));
    select.value=current;select.disabled=busy;
    const effective=current || inherited;
    preview.disabled=busy || (effective ? effective==='silent' : state.silent)
      || (window.TingsNative.platform==='ios' && (effective || state.selected)==='default');
  }
  async function refresh(){
    if(busy || !host.isConnected)return;
    const request=++revision;
    try{
      const state=await api.status();
      if(host.isConnected && !busy && request===revision)paint(state);
    }catch{
      if(request===revision){select.disabled=true;preview.disabled=true;}
    }
  }
  async function change(action){
    if(busy)return;
    const sheet=host.closest('.sheet-wrap.open');
    const previous=savedId();
    busy=true;revision++;
    [select,preview,phone,file,android].forEach(control=>control.disabled=true);
    try{
      if(typeof api.stopPreview==='function')await api.stopPreview();
      const next=await action();
      if(next != null && host.isConnected && (!sheet || sheet.classList.contains('open')) && savedId()===previous)await persist(next);
    }catch(error){select.value=savedId();showToast(error.message || 'Could not change notification sound.',5000);}
    finally{
      busy=false;[phone,file,android].forEach(control=>control.disabled=false);
      await refresh();
    }
  }
  select.addEventListener('change',()=>{
    const next=select.value;
    void change(()=>next);
  });
  if(typeof api.addPick==='function'){phone.addEventListener('click',()=>void change(async()=>(await api.addPick())?.savedId));links.append(phone);}
  if(typeof api.addFile==='function'){file.addEventListener('click',()=>void change(async()=>(await api.addFile())?.savedId));links.append(file);}
  if(typeof api.openSettings==='function'){
    android.addEventListener('click',async()=>{
      try{if(typeof api.stopPreview==='function')await api.stopPreview();await api.openSettings(effectiveId());}
      catch(error){showToast(error.message);}
    });
    links.append(android);
  }
  preview.addEventListener('click',async()=>{
    try{await api.preview(effectiveId());}
    catch(error){showToast(error.message);}
  });
  stop.addEventListener('click',()=>{if(typeof api.stopPreview==='function')void api.stopPreview().catch(()=>{});});
  actions.append(preview,stop);
  host.append(...headerWrap.childNodes,select,actions);
  if(links.childElementCount)host.append(links);
  nativeItemSoundRefreshers.set(host,refresh);
  queueMicrotask(()=>void refresh());
  return host;
}
function nativeSyncReminderControl(select){
  const row=select?.closest?.('.native-reminder-row');if(!row)return;
  const locked=select.dataset.reminderLocked==='true';
  row.querySelectorAll('.native-reminder-seg .seg-opt').forEach(btn=>{
    const on=btn.dataset.value===select.value;
    btn.classList.toggle('on',on);btn.setAttribute('aria-pressed',String(on));btn.disabled=select.disabled || locked;
  });
  const timing=row.querySelector('.native-reminder-timing');
  if(timing)timing.hidden=locked || !select.value || select.value==='off';
  const more=select.closest('.native-reminder-more');
  const summary=more?.querySelector(':scope > summary');
  if(summary){
    const on=[...more.querySelectorAll('select[data-reminder-edge]')].filter(el=>el.value && el.value!=='off').length;
    summary.firstChild.textContent=on ? `other reminders · ${on} on` : 'other reminders';
  }
}
function nativeItemReminderControls(owner,name,opts = {}){
  const box = document.createElement('div');
  box.className = 'habit-options-block' + (opts.compact ? ' native-busy-reminders' : '');
  const heading = document.createElement('span');heading.className = 'settings-sublabel';heading.textContent = 'reminders';box.append(heading);
  const choices=()=>nativeReminderChoices(nativeReminderPreferences(),owner,opts.dayKey);
  const item=owner.startsWith('item:') ? load().find(h=>`item:${h.hid}`===owner) : null;
  const meeting=!opts.travelOnly && (opts.meeting ?? isEventItem(item));
  const dueTask=item?.type==='task' && !meeting;
  const optionalItem = meeting || (opts.hideMissed ?? (owner.startsWith('item:')
    && isOpportunityHabit(item)));
  const rows=new Map();
  const addTiming=(row,node)=>{
    let timing=row.querySelector('.native-reminder-timing');
    if(!timing){timing=document.createElement('div');timing.className='native-reminder-timing';row.append(timing);}
    timing.append(node);return timing;
  };
  for(const [edge] of NATIVE_REMINDER_EDGES){
    if(opts.travelOnly && !edge.startsWith('travel'))continue;
    if(meeting && !['start','startSecond','end'].includes(edge))continue;
    if(edge==='startSecond' && !meeting)continue;
    if(edge==='due' && !dueTask)continue;
    if(edge==='missed' && !owner.startsWith('item:'))continue;
    if(edge==='missed' && optionalItem)continue;
    const face=nativeReminderFace(edge,meeting);
    const row=document.createElement('div');row.className='native-reminder-row';
    const title=document.createElement('span');title.className='native-reminder-name';title.textContent=face;
    const seg=document.createElement('div');seg.className='seg native-reminder-seg';seg.setAttribute('role','group');seg.setAttribute('aria-label',`${name}: ${face}`);
    const select = document.createElement('select');select.className='native-reminder-choice';select.tabIndex=-1;select.setAttribute('aria-hidden','true');
    select.dataset.reminderOwner = owner;select.dataset.reminderEdge = edge;
    for(const [value,text] of [['off','off'],['notification','notify'],['alarm','alarm']]){
      const option = document.createElement('option');option.value = value;option.textContent = text;select.append(option);
      const btn=document.createElement('button');btn.type='button';btn.className='seg-opt';btn.dataset.value=value;btn.textContent=text;
      btn.addEventListener('click',()=>{
        if(select.disabled || select.value===value)return;
        select.value=value;select.dispatchEvent(new Event('change'));
      });
      seg.append(btn);
    }
    select.value = choices()[edge] || 'off';
    if(edge==='due' && !Number.isFinite(item.dueDate)){select.disabled=true;select.dataset.reminderLocked='true';}
    select.addEventListener('change',async ()=>{
      select.disabled = true;nativeSyncReminderControl(select);
      try{
        const mode = select.value;
        if(mode !== 'off'){
          const api = window.TingsNative.notifications;
          let permission = await api.permissions();
          if(permission.display !== 'granted')permission = await api.requestPermissions();
          if(permission.display !== 'granted')throw new Error('Notifications were not allowed. The reminder was not changed.');
          if(mode === 'alarm' || edge === 'missed'){
            let exact = await api.exactAlarmPermission();
            if(exact.exact_alarm !== 'granted')exact = await api.requestExactAlarmPermission();
            if(exact.exact_alarm !== 'granted')throw new Error('Exact timing access was not allowed. The reminder was not changed.');
          }
        }
        // Permission screens can suspend the app. Merge into the latest saved
        // choices on return so another control's edits are not overwritten.
        const prefs = nativeReminderPreferences();
        if(mode !== 'off')prefs.enabled = true;
        nativeSaveReminderPatch(prefs,owner,{[edge]:mode},opts.dayKey);
        document.querySelector('#native-reminder-controls [aria-label="enable phone reminders"]')?.setAttribute('aria-pressed',String(prefs.enabled));
        nativeReminderLastSignature = '';await reconcileNativeReminders();
        if(typeof render === 'function')render();
        showToast('reminder saved', 2800);
      }catch(error){select.value = choices()[edge] || 'off';showToast(error.message, 5000);}
      finally{select.disabled = false;nativeSyncReminderControl(select);}
    });
    row.append(title,seg,select);rows.set(edge,row);
    if((edge==='start' && (meeting || item)) || edge==='startSecond'){
      const timing=document.createElement('select');
      timing.setAttribute('aria-label',!meeting ? 'start reminder timing' : edge==='start' ? 'event reminder timing' : 'second event reminder timing');
      const field=edge==='start'?'startLeadMinutes':'secondStartLeadMinutes';
      for(const [minutes,text] of meeting ? NATIVE_EVENT_REMINDER_LEADS : NATIVE_START_REMINDER_LEADS){const option=document.createElement('option');option.value=String(minutes);option.textContent=text;timing.append(option);}
      timing.value=String(nativeStartLeadMinutes(choices(),meeting,edge==='startSecond'));
      timing.addEventListener('change',async()=>{
        timing.disabled=true;
        try{
          nativeSaveReminderPatch(nativeReminderPreferences(),owner,{[field]:Number(timing.value)},opts.dayKey);
          nativeReminderLastSignature='';await reconcileNativeReminders();showToast('reminder timing saved');
        }finally{timing.disabled=false;}
      });
      const when=addTiming(row,timing);
      const caption=document.createElement('span');caption.className='native-reminder-caption';caption.textContent='how early';
      when.prepend(caption);
    }
    if(edge==='due'){
      const when=document.createElement('div');when.className='native-reminder-when';
      const day=document.createElement('select');day.setAttribute('aria-label',`${name}: due date reminder day`);
      for(const [days,text] of [[0,'on the due date'],[1,'1 day before'],[2,'2 days before'],[7,'1 week before']]){
        const option=document.createElement('option');option.value=String(days);option.textContent=text;day.append(option);
      }
      day.value=String(nativeDueReminderDays(choices()));day.disabled=!Number.isFinite(item.dueDate);
      const time=document.createElement('input');time.type='time';time.className='plan-time-input';time.setAttribute('aria-label',`${name}: due date reminder time`);
      time.value=minutesToTimeInput(nativeDueReminderMinute(choices()));time.required=true;time.disabled=day.disabled;
      const saveTiming=async()=>{
        if(!time.value || !time.validity.valid)return;
        nativeSaveReminderPatch(nativeReminderPreferences(),owner,{dueDaysBefore:Number(day.value),dueMinute:timeInputToMinutes(time.value)},opts.dayKey);
        nativeReminderLastSignature='';await reconcileNativeReminders();showToast('due date reminder timing saved');
      };
      day.addEventListener('change',saveTiming);time.addEventListener('change',saveTiming);
      when.append(day,time);addTiming(row,when);
      if(!Number.isFinite(item.dueDate)){
        const note=document.createElement('p');note.className='field-hint native-reminder-note';note.textContent='Add a due date under Schedule.';
        row.append(note);
      }
    }
  }
  const travel=rows.get('travelStart');
  if(travel && !meeting){
    const lead=document.createElement('select');lead.dataset.reminderLead=owner;
    lead.setAttribute('aria-label',`${name}: departure reminder lead time`);
    for(const minutes of [0,5,10,15,30,60]){
      const option=document.createElement('option');option.value=String(minutes);option.textContent=minutes ? `${minutes} min before` : 'when you leave';lead.append(option);
    }
    lead.value=String(nativeReminderLeadMinutes(choices()));
    lead.addEventListener('change',async()=>{
      lead.disabled=true;
      try{
        const prefs=nativeReminderPreferences();nativeSaveReminderPatch(prefs,owner,{travelLeadMinutes:Number(lead.value)},opts.dayKey);
        nativeReminderLastSignature='';await reconcileNativeReminders();
        showToast('departure reminder timing saved');
      }finally{lead.disabled=false;}
    });
    const when=addTiming(travel,lead);
    const caption=document.createElement('span');caption.className='native-reminder-caption';caption.textContent='how early';
    when.prepend(caption);
  }
  const missed=rows.get('missed');
  if(missed){
    const select=document.createElement('select');select.dataset.reminderMissedLead=owner;
    select.setAttribute('aria-label',`${name}: drop warning lead time`);
    for(const minutes of [5,15]){
      const option=document.createElement('option');option.value=String(minutes);option.textContent=`${minutes} min before`;select.append(option);
    }
    select.value=String(nativeReminderMissedLeadMinutes(choices()));
    select.addEventListener('change',async()=>{
      select.disabled=true;
      try{
        nativeSaveReminderPatch(nativeReminderPreferences(),owner,{missedLeadMinutes:Number(select.value)},opts.dayKey);
        nativeReminderLastSignature='';await reconcileNativeReminders();showToast('drop warning timing saved');
      }finally{select.disabled=false;}
    });
    const when=addTiming(missed,select);
    const caption=document.createElement('span');caption.className='native-reminder-caption';caption.textContent='how early';
    when.prepend(caption);
  }
  const list=document.createElement('div');list.className='native-reminder-list';
  const primary=(opts.travelOnly ? ['travelStart','travelEnd'] : meeting ? ['start'] : dueTask ? ['due','start'] : owner.startsWith('busy:') ? ['start','end'] : ['start']).filter(edge=>rows.has(edge));
  for(const edge of primary)list.append(rows.get(edge));
  const extra=[...rows.keys()].filter(edge=>!primary.includes(edge));
  if(extra.length){
    const more=document.createElement('details');more.className='native-reminder-more';
    const summary=document.createElement('summary');summary.append(document.createTextNode('other reminders'));
    const mark=document.createElement('i');mark.className='ti ti-chevron-down';mark.setAttribute('aria-hidden','true');summary.append(mark);
    more.append(summary);
    for(const edge of extra)more.append(rows.get(edge));
    more.open=extra.some(edge=>(choices()[edge] || 'off')!=='off');
    list.append(more);
  }
  const sound = opts.travelOnly ? null : nativeItemSoundControl(owner,opts.dayKey);
  box.append(list);
  if(sound)box.append(sound);
  // The first permission dialog may finish after the editor has opened.
  box.addEventListener('reminder-defaults-applied',()=>{
    box.replaceWith(nativeItemReminderControls(owner,name,opts));
  });
  box.querySelectorAll('select[data-reminder-edge]').forEach(nativeSyncReminderControl);
  return box;
}
function renderNativeDetailReminders(h){
  document.getElementById('detail-native-reminders')?.remove();
  // Draft choices are staged until the item is saved.
  if(typeof detailUnsavedCreate !== 'undefined' && detailUnsavedCreate === h)return;
  if(!window.TingsNative?.isNative || h.type === 'zero')return;
  const host = document.querySelector(`[data-detail-nav="${h.source === 'device' ? 'identity' : 'schedule'}"]`);
  if(host){
    const section = document.createElement('details');section.className = 'detail-disclosure';section.id = 'detail-native-reminders';
    section.open = nativeReminderAnyOn(`item:${h.hid}`) || nativeReminderChoices(nativeReminderPreferences(),`item:${h.hid}`)?.dnd === true;
    const summary = document.createElement('summary');summary.textContent = 'reminders';
    section.append(summary);
    if(window.TingsNative.quiet && !(h.source==='device' && h.calendarSeriesId)){
      section.append(nativeDndControl(`item:${h.hid}`,isEventItem(h) ? 'DND during this event' : 'DND during session'));
    }
    section.append(h.source==='device' && h.calendarSeriesId ? nativeCalendarReminderScope(h) : nativeItemReminderControls(`item:${h.hid}`,h.name,{hideMissed:isEventItem(h) || isOpportunityHabit(h),meeting:isEventItem(h)}));
    host.append(section);
  }
}
function renderNativeBusyReminders(wrap,blocks){
  if(!window.TingsNative?.isNative)return;
  // New or restored blocks need an identity before rendering device choices.
  // The migration rerenders these controls with the saved IDs.
  if(blocks.some(block=>!block.reminderId)){nativeEnsureBusyReminderIds();return;}
  blocks.forEach((block,i)=>{
    const row = wrap.querySelector(`[data-blocked-row="${i}"]`);
    if(row){row.append(nativeItemReminderControls(nativeBusyReminderKey(block,i),block.label,{compact:true}));if(window.TingsNative.quiet)row.append(nativeDndControl(nativeBusyReminderKey(block,i),'DND during this busy time'));}
  });
}
function nativeReminderAnyOn(owner){
  const choice = nativeReminderChoices(nativeReminderPreferences(),owner);
  if(!choice)return false;
  return [choice,...Object.values(choice.dates || {})].some(c=>NATIVE_REMINDER_EDGES.some(([edge])=>c[edge] && c[edge] !== 'off'));
}
function nativeReminderUsesAlarm(owner){
  const choice = nativeReminderChoices(nativeReminderPreferences(),owner);
  if(!choice)return false;
  return [choice,...Object.values(choice.dates || {})].some(c=>NATIVE_REMINDER_EDGES.some(([edge])=>c[edge] === 'alarm'));
}
function nativeReminderCardPill(h){
  if(!window.TingsNative?.isNative || !h || !h.hid || h.type === 'zero')return '';
  if(sortSettings && sortSettings.showRemindersOnCards === false)return '';
  const owner = `item:${h.hid}`;
  if(!nativeReminderAnyOn(owner))return '';
  const alarm = nativeReminderUsesAlarm(owner);
  const label = alarm ? 'ringing alarm on' : 'notification on';
  return `<span class="context-pill reminder-pill icon-only" aria-label="${label}" title="${label}"><i class="ti ${alarm ? 'ti-bell-ringing' : 'ti-bell'}" aria-hidden="true"></i></span>`;
}
function nativeClearItemReminders(owner){
  if(!owner)return;
  const prefs = nativeReminderPreferences();
  const blank = {travelLeadMinutes:0,dnd:prefs.items[owner]?.dnd===true};
  const sound = nativeReminderSoundId(prefs.items[owner]);
  if(sound)blank.sound = sound;
  const dates = Object.fromEntries(Object.entries(prefs.items[owner]?.dates || {})
    .filter(([,choice])=>nativeReminderSoundId(choice)).map(([day,choice])=>[day,{sound:choice.sound}]));
  if(Object.keys(dates).length)blank.dates = dates;
  for(const [edge] of NATIVE_REMINDER_EDGES)blank[edge] = 'off';
  prefs.items[owner] = blank;
  localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
  nativeReminderLastSignature = '';
  void reconcileNativeReminders();
  if(typeof render === 'function')render();
  showToast('phone reminders off for this item', 2800);
}
// Quick reminder setup behind the swipe tray's remind shortcut: the same
// controls as the detail editor, opened without leaving home.
let quickReminderHid = '';
function openQuickReminders(i){
  const h = load()[i];
  if(!h || !h.hid)return;
  quickReminderHid = h.hid;
  const nameEl = document.getElementById('reminder-quick-name');
  if(nameEl)nameEl.textContent = h.name;
  const body = document.getElementById('reminder-quick-body');
  if(body){
    const nodes = [];
    if(window.TingsNative?.quiet && h.type !== 'zero' && !(h.source==='device' && h.calendarSeriesId)){
      nodes.push(nativeDndControl(`item:${h.hid}`,isEventItem(h) ? 'DND during this event' : 'DND during session'));
    }
    nodes.push(nativeItemReminderControls(`item:${h.hid}`,h.name,
      {hideMissed:isEventItem(h) || isOpportunityHabit(h),meeting:isEventItem(h)}));
    body.replaceChildren(...nodes);
  }
  openSheet('reminder-quick-sheet',{reopen:()=>{
    const idx = load().findIndex(item=>item.hid === quickReminderHid);
    if(idx >= 0)openQuickReminders(idx);
  }});
}
function nativeStartLeadMinutes(choices,meeting,second=false){
  const n=Number(choices?.[second?'secondStartLeadMinutes':'startLeadMinutes']);
  const options=meeting ? NATIVE_EVENT_REMINDER_LEADS : NATIVE_START_REMINDER_LEADS;
  return options.some(([minutes])=>minutes===n)?n:second?1440:0;
}
function nativeDueReminderDays(choices){const n=Number(choices?.dueDaysBefore);return [0,1,2,7].includes(n)?n:0;}
function nativeDueReminderMinute(choices){const n=choices?.dueMinute;return Number.isInteger(n) && n>=0 && n<1440?n:540;}
// Calendar-day offsets retain the local clock across daylight-saving changes.
function nativeReminderBefore(at,minutes){
  if(minutes<1440)return at-minutes*60000;
  const date=new Date(at);date.setDate(date.getDate()-minutes/1440);return date.getTime();
}
function nativeReminderLeadMinutes(choices){
  const minutes=Number(choices?.travelLeadMinutes);
  return [0,5,10,15,30,60].includes(minutes) ? minutes : 0;
}
function nativeReminderMissedLeadMinutes(choices){return Number(choices?.missedLeadMinutes)===5 ? 5 : 15;}
const NATIVE_SOUND_IDS = ['default','calm','warm','deep','gentle','silent','calendar','custom'];
function nativeReminderSoundKnown(id){
  return NATIVE_SOUND_IDS.includes(id) || /^lib:[A-Za-z0-9]{4,64}$/.test(String(id || ''));
}
function nativeReminderItemSoundChoice(choice){
  // The legacy custom slot changes whenever Settings imports a new default.
  return choice?.id !== 'custom' && nativeReminderSoundKnown(choice?.id);
}
function nativeReminderSoundId(choices){
  const id = choices && typeof choices.sound === 'string' ? choices.sound : '';
  return nativeReminderSoundKnown(id) ? id : '';
}
function nativeReminderWithSound(event,choices){
  const sound = nativeReminderSoundId(choices);
  if(sound && event.delivery !== 'alarm')event.sound = sound;
  return event;
}
// A simple window check, never placement or a planner build on the UI thread.
function nativeReminderAllowedWarningAt(h,row,day,settings,now){
  const option=normalizeHabitScheduleOptions(h.scheduleOptions).find(o=>o.id===row.scheduleOptionId);
  const subject=option ? habitBoundToScheduleOption(h,option) : h;
  const loc=(settings.locations || []).find(place=>place.id===row.locationId) || null;
  const intervals=effectiveLocationWindow(subject,loc,new Date(day.dayBase).getDay(),day.dayBase);
  const relevant=intervals.map(w=>({start:dayClock(day.dayBase,w.start),end:dayClock(day.dayBase,w.end)}))
    .filter(w=>w.end>now);
  const opening=relevant.length ? Math.min(...relevant.map(w=>w.start)) : Infinity;
  const fixed=h.type==='task' && !h.breakable && Number.isFinite(h.eventTime) ? h.eventTime : null;
  return Math.max(opening,fixed || day.dayBase)-60*60000;
}
// Missing worker annotations must not turn a suggested start into a deadline.
// Keep week-wide coverage with a cheap estimate of the last contiguous window
// around the saved commitments. No placement, travel lookup or solve in paint.
function nativeReminderProvisionalDropAt(h,row,day,settings,data,dataById){
  const base=day.dayBase;
  if(h.type==='task' && !h.breakable && Number.isFinite(h.eventTime))
    return h.eventTime+clampDuration(h.durationMinutes)*60000;
  const plan=timedPlanLogForDay(h,dateKey(base));
  if(plan)return logTime(plan)+clampDuration(h.durationMinutes)*60000;
  // Window geometry cannot prove a later opportunity for linked, traveling or
  // weather-guided work. Keep its existing early coverage until worker refresh.
  if(plannerOrderConstraintsForDay(base).some(e=>e.beforeHid===h.hid || e.afterHid===h.hid)
    || (day.timeline || []).some(r=>r.kind==='travel')
    || weatherHabitHasActiveGuidance(h,settings))return row.start;
  const option=normalizeHabitScheduleOptions(h.scheduleOptions).find(o=>o.id===row.scheduleOptionId);
  const subject=option && habitScheduleOptionSameDayMode(option)==='separate' ? habitBoundToScheduleOption(h,option) : h;
  const loc=(settings.locations || []).find(place=>place.id===row.locationId) || null;
  const windows=effectiveLocationWindow(subject,loc,new Date(base).getDay(),base);
  const cost=(h.breakable ? minViableSessionMinutes(h,base) : clampDuration(h.durationMinutes))*60000;
  if(cost<=0)return null;
  const blockers=(day.timeline || []).filter(r=>{
    if(!['fill','scheduled'].includes(r.kind))return false;
    const other=dataById.get(r.hid || r.h?.hid || data[r.i]?.hid);
    return other && other.hid!==h.hid
      && (r.kind==='scheduled' || r.hard || effectivePriority(other)<=effectivePriority(h));
  });
  const state={slots:buildOpenAgendaSlots(dateKey(base),[],settings,{clipAfter:base}),
    rows:[],fills:blockers.map(r=>({fit:{placeStart:r.start,placeEnd:r.end}}))};
  let latest=null;
  for(const window of windows){
    const segments=freeSegmentsInWindow(state,dayClock(base,window.start),dayClock(base,window.end));
    for(const segment of segments){
      if(segment.end-segment.start<cost)continue;
      const start=Math.floor((segment.end-cost)/(5*60000))*(5*60000);
      latest=Math.max(latest ?? -Infinity,start+1);
    }
  }
  // A saved feasible row still gets coverage if its windows cannot be resolved.
  return latest ?? (Number.isFinite(row.start) ? row.start : null);
}
function nativeReminderOccurrence(row,data,day,dataById = null){
  const dayKey=day.dayKey || dateKey(day.dayBase);
  if(row?.kind==='blocked')return `busy:${dayKey}`;
  const hid=row?.h?.hid || data[row?.i]?.hid;
  const h=dataById ? dataById.get(hid) : data.find(item=>item.hid===hid);
  if(!h)return '';
  // A dismissal is for this occurrence, even if the next rebuild moves it.
  // Split end and travel edges use the concrete slot. Movable start
  // notifications use the session order below so a clock change isn't a retry.
  const occurrenceDay=isLocalAppointment(h) ? dateKey(row.start) : dayKey;
  return `${h.hid}:${occurrenceDay}:${row.occurrenceKey || row.scheduleOptionId || 'main'}${h.breakable ? ':'+row.start : ''}`;
}
// No row exists to forecast for work that never fit. Use the last start
// allowed by its own clock and venue, even when busy time covers the whole
// window. This is a warning to intervene, never a reservation or a start.
function nativeUnplacedDropWarning(h,day,settings,choices,now,session){
  const base=day.dayBase,dayKey=dateKey(base),owner='item:'+h.hid;
  const registry=settings.locations || [];
  const ids=habitLocationIdsForDay(h,base,registry);
  const places=registry.filter(loc=>ids.includes(loc.id));
  if(!ids.length || habitHasAnywhereForDay(h,base,registry))places.push(null);
  const minutes=h.breakable ? minViableSessionMinutes(h,base) : clampDuration(h.durationMinutes);
  if(!(minutes>0))return null;
  const windows=places.flatMap(loc=>effectiveLocationWindow(h,loc,new Date(base).getDay(),base));
  const leadMinutes=nativeReminderMissedLeadMinutes(choices);
  let agendaAt=0,at=0;
  for(const window of windows){
    if(window.end-window.start<minutes)continue;
    const latest=h.allowedTimeFixedStart ? window.start : window.end-minutes;
    // Use the planner's five-minute boundary unless the window opens later.
    const cutoff=dayClock(base,Math.max(window.start,Math.floor(latest/5)*5))+1;
    if(cutoff<=agendaAt)continue;
    agendaAt=cutoff;
    at=Math.max(now+2000,cutoff-leadMinutes*60000,dayClock(base,window.start-60));
  }
  if(!agendaAt || at>=agendaAt || at>now+7*86400000)return null;
  const occurrenceKey=session.occurrenceKey || h.hid+':'+dayKey+':general';
  const scheduleOptionId=session.scheduleOptionId || '';
  const identity=h.breakable ? h.hid+':'+dayKey+':remaining'
    : nativeReminderOccurrence({h,occurrenceKey,scheduleOptionId},[h],day);
  const kind=h.type==='task' ? 'task' : 'habit';
  const clock=new Date(agendaAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  return nativeReminderWithSound({
    key:owner+':'+kind+':'+identity+':Missed',owner,dayKey,at,agendaAt,leadMinutes,
    title:h.name || 'Ting',body:'Not placed · start by '+clock,
    reminderEdge:'missed',delivery:choices.missed,estimated:true,upNext:false,
    notificationGroup:owner+':'+dayKey+':missed',expiresAt:agendaAt+15*60000,
    ...(!h.breakable ? {completion:{hid:h.hid,dayKey,occurrenceKey,scheduleOptionId,minutes:0}} : {})
  },choices);
}

function nativeReminderEvents(week,data,settings,prefs,now = Date.now(),previousWeek = null,warningNow = now){
  prefs=nativeCalendarReminderPreferences(prefs,data);
  const events = new Map();
  if(!prefs.enabled)return [];
  const dataById=new Map(data.filter(h=>!isCalendarIgnored(h,settings)).map(h=>[h.hid,h]));
  // A deadline belongs to the task, independently of its suggested work slots.
  for(const h of dataById.values()){
    if(h.type!=='task' || isEventItem(h) || isTaskDone(h) || !Number.isFinite(h.dueDate))continue;
    const owner=`item:${h.hid}`,dayKey=dateKey(h.dueDate),choices=nativeReminderChoices(prefs,owner,dayKey);
    if(!['notification','alarm'].includes(choices.due))continue;
    const daysBefore=nativeDueReminderDays(choices),minute=nativeDueReminderMinute(choices);
    const date=new Date(h.dueDate);date.setDate(date.getDate()-daysBefore);date.setHours(Math.floor(minute/60),minute%60,0,0);
    const desiredAt=date.getTime();
    // A newly enabled due-today alert still helps after its chosen clock. Older
    // advance alerts and past deadlines do not produce a burst of catch-ups.
    const at=daysBefore===0 && dateKey(now)===dayKey ? Math.max(desiredAt,now+2000) : desiredAt;
    if(at<=now || at>now+7*86400000)continue;
    const key=`${owner}:Due:${dayKey}`;
    events.set(key,nativeReminderWithSound({key,at,agendaAt:desiredAt,owner,dayKey,title:h.name || 'Task',
      body:`Due ${new Date(h.dueDate).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}`,
      reminderEdge:'due',delivery:choices.due,upNext:false,notificationGroup:key,
      ...(!h.breakable ? {completion:{hid:h.hid,dayKey,occurrenceKey:'',scheduleOptionId:'',minutes:0}} : {}),
      expiresAt:Math.max(at,desiredAt)+15*60000},choices));
  }
  if(!week || !Array.isArray(week.days))return [...events.values()].sort((a,b)=>a.at-b.at || a.key.localeCompare(b.key));
  const todayBase=dayStart(now),forecast=week.dropForecast;
  const planKey=agendaForecastPlanKey(week,data);
  const validForecast=Boolean(forecast?.futureWeek && forecast.revision===week.forecastRevision
    && forecast.targetAt>warningNow && forecast.checkedAt<=warningNow
    && forecast.targetAt-forecast.checkedAt>0 && forecast.targetAt-forecast.checkedAt<=AGENDA_DROP_WARNING_MINUTES*60000+1
    && forecast.planKey===planKey);
  for(const day of week.days){
    const rows = (day.timeline || []).filter(row=>row && ['fill','scheduled'].includes(row.kind));
    const groups = new Map();
    for(const row of rows){
      const hid = row.h?.hid || data[row.i]?.hid;
      if(!groups.has(hid))groups.set(hid,[]);
      groups.get(hid).push(row);
    }
    const active = [], splitStarts = new Map();
    for(const [hid,items] of groups){
      const h = dataById.get(hid);
      if(!h || (h.type === 'task' && isTaskDone(h)))continue;
      const remaining = agendaRowsAfterCompletions(h,items,day.dayBase);
      active.push(...remaining);
      if(h.breakable && remaining.length){
        // Both engines can resize, reorder or renumber chunks. Count the
        // sessions already logged so the next one keeps its receipt slot.
        const key = day.dayKey || dateKey(day.dayBase);
        let index = normalizeLogs(h.logs).filter(log=>!isPlanLog(log) && log.minutes>0 && dateKey(logTime(log))===key).length;
        for(const row of [...remaining].sort((a,b)=>a.start-b.start)){
          splitStarts.set(row,`${hid}:${key}:session:${++index}`);
        }
      }
    }
    // Resolve busy-time overrides/relative clocks without Home's 'clip to now'.
    const sequence = homeDaySequence({...day,timeline:active},settings);
    sequence.forEach((row,i)=>{
      if(row.kind !== 'travel')return;
      const destination = sequence.slice(i+1).find(next=>next.kind !== 'travel' && next.start === row.end && next.locationId === row.to);
      active.push({...row,reminderOwner:nativeReminderOwner(destination,data,settings,dataById),
        reminderOccurrence:nativeReminderOccurrence(destination,data,day,dataById),
        reminderFixedStart:destination?.kind==='scheduled' || destination?.hard===true});
    });
    active.push(...blockedTimelineRows(day.dayKey || dateKey(day.dayBase),settings,day.dayBase,{clipAfter:null}));
    const provisionalDrops=new Map();
    for(const r of active){
      if(!['fill','scheduled'].includes(r.kind))continue;
      const item=dataById.get(r.h?.hid || data[r.i]?.hid);if(!item || isLocalAppointment(item) || isOpportunityHabit(item))continue;
      if(!['notification','alarm'].includes(nativeReminderChoices(prefs,`item:${item.hid}`,day.dayKey || dateKey(day.dayBase)).missed)
        || (Number.isFinite(r.dropAt) && r.dropAt>warningNow))continue;
      const key=`${item.hid}:${item.breakable ? 'remaining' : r.scheduleOptionId || 'main'}`;
      const cutoff=nativeReminderProvisionalDropAt(item,r,{...day,timeline:active},settings,data,dataById);
      if(Number.isFinite(cutoff))provisionalDrops.set(key,Math.max(provisionalDrops.get(key) ?? -Infinity,cutoff));
    }
    for(const row of active){
      if(!row || !['fill','scheduled','blocked','travel'].includes(row.kind))continue;
      const destinationHabit=row.kind==='travel' ? dataById.get(row.reminderOwner?.slice(5)) : null;
      let owner = row.kind === 'travel' ? row.reminderOwner : nativeReminderOwner(row,data,settings,dataById);
      if(!owner)continue;
      let kind = 'busy', title = row.label || 'Busy time', identity = nativeReminderOccurrence(row,data,day,dataById);
      if(row.kind === 'travel'){
        kind = 'travel';
        const destination = row.toName || settings.locations?.find(location=>location.id === row.to)?.name;
        title = destination ? `Travel to ${destination}` : 'Time to leave';
        identity = `travel:${row.reminderOccurrence}`;
      }else if(row.kind !== 'blocked'){
        // Never bind a removed item's stale row to a new item at the same index.
        const hid = row.h?.hid || data[row.i]?.hid;
        const h = dataById.get(hid);
        if(!h || h.type === 'zero')continue;
        if(h.type === 'task' && isTaskDone(h))continue;
        kind = h.type === 'task' ? 'task' : 'habit';
        title = h.name || 'Ting';
        identity = nativeReminderOccurrence(row,data,day,dataById);
      }
      const h=kind==='habit' || kind==='task' ? dataById.get(owner.slice(5)) : null;
      const reminderDayKey=isLocalAppointment(h) ? dateKey(row.start) : day.dayKey || dateKey(day.dayBase);
      const completion=h && !isEventItem(h) ? {hid:h.hid,dayKey:reminderDayKey,
        occurrenceKey:row.occurrenceKey || '',scheduleOptionId:row.scheduleOptionId || '',
        minutes:h.breakable ? Math.max(1,Math.round((row.end-row.start)/60000)) : 0} : null;
      const choices=nativeReminderChoices(prefs,owner,reminderDayKey);
      const currentDay=day.dayBase===todayBase;
      if(h && !isEventItem(h) && !isOpportunityHabit(h) && ['notification','alarm'].includes(choices?.missed) && day.dayBase>=todayBase && day.dayBase<now+7*86400000){
        const forecastKey=agendaForecastIdentity(row,data),risk=validForecast && currentDay ? forecast.risks?.[forecastKey] : null;
        // A later sample can restore an item after an earlier opportunity
        // has already passed. Never postpone the current estimate merely
        // because that future pack still contains it; adopt that pack first.
        const estimate=row.dropAt;
        // Every enabled displayed occurrence gets an early schedule. If the
        // constraint-aware estimate is unavailable, the last compatible window
        // is the provisional opportunity. Future days need no extra cutoff
        // probes or solves: pre-arm from their saved rows, then refine when
        // each day becomes current. No placement runs in projection.
        const fallback=provisionalDrops.get(`${h.hid}:${h.breakable ? 'remaining' : row.scheduleOptionId || 'main'}`);
        const estimatedAt=Number.isFinite(estimate) && estimate>warningNow ? estimate : fallback;
        // The forecast sample is an upper bound on loss, not its exact instant.
        // Never replace an earlier usable cutoff with that later sample clock.
        const agendaAt=risk ? Math.min(risk.at,Number.isFinite(estimatedAt) ? estimatedAt : Infinity) : estimatedAt;
        const leadMinutes=nativeReminderMissedLeadMinutes(choices);
        const earliest=nativeReminderAllowedWarningAt(h,row,day,settings,now);
        // A lookahead confirms loss at its sample clock; it must still honor
        // the selected lead. Keep a due confirmed trigger stable across polls.
        const at=Math.max(agendaAt-leadMinutes*60000,
          risk ? (forecast.warningAt ?? forecast.checkedAt+2000) : warningNow+2000,
          earliest,Number(h.snoozedUntil) || 0);
        if(Number.isFinite(agendaAt) && agendaAt>at && at<=now+7*86400000){
          const occurrence=h.breakable ? `${h.hid}:${reminderDayKey}:remaining` : identity;
          const key=`${owner}:${kind}:${occurrence}:Missed`;
          const clock=new Date(agendaAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
          const event={key,at,agendaAt,title,owner,dayKey:reminderDayKey,
            reminderEdge:'missed',delivery:choices.missed,leadMinutes,upNext:false,estimated:!risk,expiresAt:agendaAt+15*60000,
            notificationGroup:`${owner}:${reminderDayKey}:missed`,
            ...(!h.breakable && completion ? {completion} : {}),
            body:risk ? `May drop by ${clock}` : `May drop around ${clock}`};
          nativeReminderWithSound(event,choices);
          // Split work has one remaining-opportunity alarm, using the latest
          // available provisional start if no shared estimate exists.
          events.set(key,event);
        }
      }
      const edgeTimes=new Set();
      for(const edge of isEventItem(h) ? ['Start','StartSecond','End'] : ['Start','End']){
        const isStart=edge!=='End',reminderEdge=edge==='StartSecond'?'startSecond':kind==='travel'?'travel'+edge:edge.toLowerCase();
        const agendaAt=Number(row[isStart?'start':'end']);
        const lead = !isStart ? 0 : kind==='travel' ? nativeReminderLeadMinutes(choices)
          : h ? nativeStartLeadMinutes(choices,isEventItem(h),edge==='StartSecond') : 0;
        const desiredAt=nativeReminderBefore(agendaAt,lead);
        const movableStart=edge==='Start' && (kind==='travel' ? !row.reminderFixedStart && destinationHabit && !(destinationHabit.type==='task' && !destinationHabit.breakable && Number.isFinite(destinationHabit.eventTime)) : h && !(h.type==='task' && !h.breakable && Number.isFinite(h.eventTime)) && row.hard!==true && row.kind!=='scheduled');
        const mode = choices[reminderEdge] || 'off';
        const fluid = movableStart && kind!=='travel' && mode==='notification';
        // A solve can finish seconds after the first row starts. Cover that
        // boundary without replaying old sessions when the app reopens.
        const justStarted = fluid && agendaAt<=now && now-agendaAt<120000 && row.end>now+2000;
        const at = justStarted || (lead>0 && isStart && agendaAt>now) ? Math.max(desiredAt,now+2000) : desiredAt;
        if(!['notification','alarm'].includes(mode) || !Number.isFinite(at) || at <= now || at > now + 7*86400000)continue;
        if(isStart && edgeTimes.has(at))continue;
        if(isStart)edgeTimes.add(at);
        const occurrence = fluid && splitStarts.has(row) ? splitStarts.get(row) : identity;
        const key = `${owner}:${kind}:${occurrence}:${edge}`;
        const clock=new Date(agendaAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
        events.set(key,nativeReminderWithSound({key,at,agendaAt,title,owner,
          ...(fluid ? {leadMinutes:lead} : {}),
          upNext:Boolean(movableStart),upNextBody:`Up next · ${clock}`,notificationGroup:`${owner}:${reminderDayKey}:${kind === 'travel' ? 'travel'+edge : edge.toLowerCase()}`,
          expiresAt:isStart && kind!=='travel' ? Math.max(at,Number(row.end))+15*60000 : agendaAt+15*60000,
          dayKey:reminderDayKey,...(completion ? {completion} : {}),reminderEdge,delivery:mode,
          body:h && isStart && lead>0 ? `Starts · ${new Date(agendaAt).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})} · ${clock}` : `${kind === 'travel' ? isStart ? 'Leave' : 'Arrive' : isStart ? 'Start' : 'End'} · ${clock}`},choices));
      }
    }
  }
  // A saved, displayed item can enter Missed immediately when a new pack drops
  // it, even with an open clock window. Warn once while it is still actionable.
  const today=dayStart(now),currentDay=week.days.find(day=>day.dayBase===today);
  const priorDay=previousWeek?.days?.find(day=>day.dayBase===today);
  if(currentDay && priorDay){
    const present=new Set((currentDay.timeline || []).filter(r=>['fill','scheduled'].includes(r.kind))
      .map(r=>r.h?.hid || data[r.i]?.hid));
    for(const row of priorDay.timeline || []){
      if(!['fill','scheduled'].includes(row.kind))continue;
      const hid=row.hid || row.h?.hid || data[row.i]?.hid,h=dataById.get(hid),owner=`item:${hid}`;
      const choices=nativeReminderChoices(prefs,owner,dateKey(today));
      if(!h || isEventItem(h) || isOpportunityHabit(h) || h.type==='zero' || present.has(hid) || !['notification','alarm'].includes(choices.missed)
        || completedOnDay(h,today) || (typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h,now) : Number(h.snoozedUntil)>now)
        || (hasDaySchedule(h) && !isDateEligibleForHabit(h,today))
        || !windowStillDoableToday(h,now,settings))continue;
      if(now+2000<nativeReminderAllowedWarningAt(h,row,currentDay,settings,now))continue;
      // A predicted drop already warned; reserve this alert for sudden losses.
      if(Number.isFinite(row.warnedDropAt) && row.warnedDropAt<=now+60000)continue;
      const missedAt=now+15*60000;
      const key=`${owner}:Slipped:${dateKey(today)}`;
      events.set(key,nativeReminderWithSound({key,at:now+2000,agendaAt:missedAt,title:h.name || 'Ting',body:'Slipped · still time',owner,
        dayKey:dateKey(today),reminderEdge:'missed',delivery:choices.missed,upNext:false,slipped:true,expiresAt:missedAt,
        notificationGroup:`${owner}:${dateKey(today)}:missedDrop`,
        ...(!h.breakable ? {completion:{hid,dayKey:dateKey(today),minutes:0}} : {})},choices));
    }
  }
  // Pre-arm independent daily windows overnight. Sparse work and tasks
  // have one obligation, so never repeat their warning on every catch-up day.
  const bounded=[];
  for(const h of dataById.values()){
    if(!prefs.items?.['item:'+h.hid] || isOpportunityHabit(h) || isFixedAppointment(h)
      || !hasTimeWindow(h))continue;
    bounded.push(h);
  }
  const covered=new Set();
  for(const day of week.days){
    if(!bounded.length)break;
    const base=day.dayBase,dayKey=dateKey(base);
    if(base<todayBase || base>=now+7*86400000)continue;
    const rowsByHid=new Map();
    for(const row of day.timeline || []){
      if(row.kind!=='fill' && row.kind!=='scheduled')continue;
      const hid=row.hid || row.h?.hid || data[row.i]?.hid;
      if(!rowsByHid.has(hid))rowsByHid.set(hid,[]);
      rowsByHid.get(hid).push(row);
    }
    for(const h of bounded){
      const owner='item:'+h.hid;
      if(covered.has(h.hid) && (h.type==='task' || (h.target>1 && !rhythmFillsEveryEligibleDay(h))))continue;
      const rows=rowsByHid.get(h.hid) || [];
      if(rows.length)covered.add(h.hid);
      const choices=nativeReminderChoices(prefs,owner,dayKey);
      if(!['notification','alarm'].includes(choices.missed) || events.has(owner+':Slipped:'+dayKey))continue;
      const missing=unaccountedAgendaSessions(h,base,rows);
      if(!missing.length || !agendaDayObligation(h,settings,base,now).due)continue;
      covered.add(h.hid);
      for(const session of missing){
        const warning=nativeUnplacedDropWarning(session.subject || h,day,settings,choices,warningNow,session);
        if(warning)events.set(warning.key,warning);
      }
    }
  }
  // The future normal result also prepares ordinary edges beyond its clock.
  // Current edges due before that clock retain their existing schedule.
  if(validForecast){
    const futurePrefs={...prefs,items:Object.fromEntries(Object.entries(prefs.items || {})
      .map(([owner,choice])=>[owner,{...choice,missed:'off',dates:Object.fromEntries(Object.entries(choice.dates || {}).map(([day,patch])=>[day,{...patch,missed:'off'}]))}]))};
    const futureEvents=nativeReminderEvents({...forecast.futureWeek,dropForecast:null},data,settings,futurePrefs,now,null,warningNow);
    // A speculative pack can move a start across the lead boundary, or
    // remove it entirely. Only adoption should change a live movable alert.
    const liveStart = e=>e.upNext && e.reminderEdge==='start' && e.delivery==='notification';
    for(const [key,event] of events)if(!liveStart(event) && event.reminderEdge!=='missed' && event.at>=forecast.targetAt)events.delete(key);
    for(const event of futureEvents){
      if(liveStart(event) || event.at<forecast.targetAt || events.has(event.key))continue;
      events.set(event.key,event);
    }
  }
  return [...events.values()].sort((a,b)=>a.at-b.at || a.key.localeCompare(b.key));
}
let nativeReminderTimer;
let nativeReminderLastSignature = '';
let nativeReminderLastWeek = null;
let nativeReminderPublishedWeek = null;
let nativeBackgroundSnapshotTimer;
let nativeBackgroundInputSignature = '';
let nativeBackgroundLastApplied = 0;
let nativeBackgroundLastPlan = 0;
let nativeAgendaChannelEnabled = true;
let nativeBackgroundWaitingWeek = null;
let nativeBackgroundWaitingSince = 0;
let nativeForecastTimer;
let nativeBackgroundStatusAt = 0;
let nativeBackgroundLastState = null;
function nativeReminderSettingsOpen(){
  const host=document.getElementById('settings-reminders-body');
  return Boolean(host && !host.hidden);
}
function scheduleNativeAgendaForecast(week,data,settings,prefs,revision){
  if(!prefs.enabled || typeof forecastAgendaOffMain!=='function')return;
  if(document.visibilityState==='hidden' || _optimizerHomeRequestKey || _optimizerHomeRefinementKey)return;
  const owners=data.filter(h=>!isOpportunityHabit(h) && Object.values({series:prefs.items?.[`item:${h.hid}`],...prefs.items?.[`item:${h.hid}`]?.dates}).some(choice=>['notification','alarm'].includes(choice?.missed))).map(h=>h.hid);
  if(!owners.length || reusableAgendaDropForecast(week,data,revision))return;
  clearTimeout(nativeForecastTimer);
  nativeForecastTimer=setTimeout(async()=>{
    if(document.visibilityState==='hidden' || _optimizerHomeRequestKey || _optimizerHomeRefinementKey)return;
    const mode=settings.agendaOptimizer===false || agendaPlannerForcedFast() ? 'fast' : 'exact';
    const forecastSettings={...settings,_plannerLiveLocationId:typeof liveLocationId==='function' ? liveLocationId() : null,
      _plannerCurrentCoord:typeof currentCoordLocation==='function' ? currentCoordLocation() : null,
      _weatherContext:typeof weatherPlannerContext==='function' ? weatherPlannerContext(settings) : null};
    const forecast=await forecastAgendaOffMain(week,data,forecastSettings,mode,revision,owners);
    if(!forecast?.futureWeek || document.visibilityState==='hidden' || homePlannerDirtyKey(load())!==revision
      || _homeRenderedWeek!==week || forecast.targetAt<=Date.now())return;
    applyAgendaRiskForecast(week,forecast,data);week.forecastRevision=revision;
    saveHomeAgendaCache(data,week);
    void reconcileNativeReminders();
  },400);
}
function nativeBackgroundSharingOff(){
  return window.TingsNative?.sharingEnabled === false;
}
function nativeBackgroundFamily(){
  return window.TingsNative?.platform === 'ios' && !nativeBackgroundSharingOff() && typeof familyBridgeOn === 'function' && familyBridgeOn();
}
function nativeBackgroundSnapshot(){
  locationVisitEpoch();
  const storage = {};
  for(const key of [KEY,SORT_SETTINGS_KEY,LOCATION_VISIT_STATE_KEY,LOCATION_VISIT_EPOCH_KEY,...PLANNER_WORKER_STORAGE_KEYS,MISSED_HIDDEN_KEY,WEATHER_CACHE_KEY,RESTORED_DEVICE_CALENDAR_KEY,'tings_device_calendars_v1','tings_device_calendar_styles_v1']){
    const value = localStorage.getItem(key);if(value != null)storage[key] = value;
  }
  // Last-refresh display text is not a planner input.
  if(typeof deviceCalendarPreferences==='function'){
    const {enabled,calendarIds,sourceId,adoptLegacy,sharedIds}=deviceCalendarPreferences({ensureSourceId:true});
    storage.tings_device_calendars_v1=JSON.stringify({enabled,calendarIds,sourceId,adoptLegacy,sharedIds});
  }
  const data=load(),mounted=typeof _homeRenderedWeek !== 'undefined' ? _homeRenderedWeek : null;
  // Memoized future days are safe only when this agenda matches saved inputs.
  const compatible=mounted && typeof _optimizerHomeReadyDirtyKey !== 'undefined'
    && _optimizerHomeReadyDirtyKey === homePlannerDirtyKey(data);
  const rawPrefs=nativeReminderPreferences();
  const saved=nativeReminderDeliveryPreferences(data,rawPrefs);
  const owners=new Set(data.filter(h=>h.type!=='zero' && !(h.type==='task' && isTaskDone(h))).map(h=>`item:${h.hid}`));
  normalizeBlockedTimes(sortSettings.blockedTimes).forEach((block,i)=>owners.add(nativeBusyReminderKey(block,i)));
  // Native cancellation uses resolved current choices. Background imports use
  // the raw overrides so new/moved occurrences inherit without stale completion.
  const calendarOverrides=Object.fromEntries(Object.entries(rawPrefs.items).filter(([owner])=>owner.startsWith('calendar-series:') || owner.startsWith('item:device:')));
  const prefs={...saved,calendarOverrides,items:Object.fromEntries(Object.entries(saved.items).filter(([owner])=>owners.has(owner) || owner.startsWith('calendar-series:')))};
  // Sharing off ships no pairing credentials in the snapshot: the Android
  // completion worker reads them here to schedule paired-device work, and an
  // empty sync object keeps that job unscheduled. The key mirrors the same
  // effective inputs so relay-side churn cannot re-upload the snapshot.
  const sync=nativeBackgroundSharingOff() ? {} : {shareState:localStorage.getItem(SHARE_STATE_KEY),enrollment:localStorage.getItem(AGENDA_DISPLAY_KEY)};
  // The iPhone tells the shared calendar itself while the app is closed.
  if(nativeBackgroundFamily()){
    sync.family=localStorage.getItem(FAMILY_KEY);sync.familyBridge=localStorage.getItem(FAMILY_BRIDGE_KEY);
  }
  const visitEnabledIds = data.filter(h=>h.autoCompleteOnVisit && locationVisitSupported(h) && !(h.type === 'task' && isTaskDone(h))
    && habitPrefLocationIds(h,sortSettings.locations).length > 0).map(h=>h.hid);
  const visitLocationIds = [...new Set(data.filter(h=>visitEnabledIds.includes(h.hid))
    .flatMap(h=>habitPrefLocationIds(h,sortSettings.locations)))];
  return {storage,prefs,sync,visitEnabledIds,visitLocationIds,quiet:compileNativeQuietSchedule(data,sortSettings,rawPrefs),week:compatible ? leanAgendaWeek(mounted) : null,
    widgets:compileNativeWidgetSnapshot(compatible ? mounted : null,data,sortSettings),
    weatherRevision:sortSettings?._weatherContext?.revision || '',
    coord:typeof currentCoordLocation === 'function' ? currentCoordLocation() : null};
}
function nativeBackgroundSnapshotKey(){
  const data=typeof load==='function'?load():[];
  const prefs=nativeReminderPreferences();
  const mounted=typeof _homeRenderedWeek!=='undefined'?_homeRenderedWeek:null;
  const sharingOff=nativeBackgroundSharingOff();
  return [
    typeof homePlannerDirtyKey==='function'?homePlannerDirtyKey(data):'',
    Boolean(sortSettings?.locationOptIn),
    localStorage.getItem(LOCATION_VISIT_STATE_KEY) || '',
    nativeBackgroundFamily()?JSON.stringify([familyStore().seq,Object.keys(familyStore().outbox),familyBridge().planOf]):'',
    sharingOff?'':localStorage.getItem(SHARE_STATE_KEY),sharingOff?'':localStorage.getItem(AGENDA_DISPLAY_KEY),
    prefs.enabled,JSON.stringify([prefs.daily,prefs.weekly]),
    missedHideSignature(),
    JSON.stringify(loadTodaySuggested()),
    JSON.stringify(prefs.items||{}),
    typeof deviceCalendarPreferences==='function'
      ? JSON.stringify([deviceCalendarPreferences().enabled,deviceCalendarPreferences().calendarIds,deviceCalendarPreferences().sharedIds,deviceCalendarStyles()]) : '',
    typeof _optimizerHomeReadyDirtyKey!=='undefined'?_optimizerHomeReadyDirtyKey:'',
    sortSettings?._weatherContext?.revision||'',
    mounted && typeof homeAgendaPlanSignature==='function'?homeAgendaPlanSignature(mounted,data):''
  ].join('\n');
}
function queueNativeBackgroundSnapshot(){
  if(!window.TingsNative?.isNative || !window.TingsNative.background)return;
  clearTimeout(nativeBackgroundSnapshotTimer);
  nativeBackgroundSnapshotTimer=setTimeout(()=>{
    const key=nativeBackgroundSnapshotKey();
    if(key===nativeBackgroundInputSignature)return;
    const snapshot=nativeBackgroundSnapshot();
    window.TingsNative.background.snapshot(snapshot).then(()=>{nativeBackgroundInputSignature=key;})
      .catch(()=>{});
  },100);
}
async function refreshNativeBackgroundStatus(force=false){
  const api=window.TingsNative?.background;if(!api)return;
  if(!force && !nativeBackgroundWaitingSince && Date.now()-nativeBackgroundStatusAt<60000
    && !nativeReminderSettingsOpen())return;
  nativeBackgroundStatusAt=Date.now();
  const state=await api.status(),node=document.getElementById('native-background-status');
  nativeBackgroundLastState=state;
  nativeAgendaChannelEnabled=state.notificationChannelEnabled!==false;
  if(typeof renderLocationAccessControl==='function')renderLocationAccessControl(state);
  const toggle=document.getElementById('native-background-toggle');
  toggle?.setAttribute('aria-pressed',String(state.enabled));
  const detail=document.getElementById('native-background-detail');
  const refreshCadence=window.TingsNative.platform === 'ios'
    ? ' iOS schedules updates based on usage and battery. Saved-place changes can trigger an earlier update.'
    : ' About 15 minutes with drop reminders enabled; 30 minutes otherwise. Android may delay it.';
  const refreshPlace=(state.background && sortSettings?.locationOptIn ? ' Background location is allowed.' : ' Uses the last saved place. Allow background location to detect movement.');
  // iOS has no DND control API; drop warnings use time-sensitive delivery
  // and the app reports honestly when the user turned that off.
  const focusNote=window.TingsNative.platform === 'ios' && state.timeSensitiveSetting === 'disabled'
    ? ' Time-sensitive alerts are off in iOS Settings → Notifications → Tings, so Focus can hide drop warnings.'
    : '';
  if(detail)detail.textContent=state.enabled
    ? `Closed refresh:${refreshCadence}${refreshPlace}${focusNote}${state.plannedAt ? ` Last background update: ${new Date(state.plannedAt).toLocaleString()}.` : ''}${state.dropEstimated ? ` ${state.dropEstimated} estimated drop warnings.` : ''}${state.dropConfirmed ? ` ${state.dropConfirmed} confirmed drop warnings.` : ''}${state.exact===false && state.dropEstimated+state.dropConfirmed>0 ? ' Exact timing access is off: ringing drops cannot fire and drop notifications may arrive late.' : ''}${state.error ? ` ${state.error}` : ''}`
    : 'Background planning is off. The phone follows its last saved agenda.';
  if(detail && state.completionSyncEnabled)detail.textContent+=` Paired-device sync checks about every 15 minutes, independently of background planning. ${window.TingsNative.platform === 'ios' ? 'iOS' : 'Android'} may delay it.${state.completionSyncAt ? ` Last paired-device sync: ${new Date(state.completionSyncAt).toLocaleString()}.` : ' Waiting for the first background sync.'}${state.completionSyncError ? ` ${state.completionSyncError}` : ''}`;
  if(node)node.textContent=state.error ? `Refresh needs attention: ${state.error}` : state.enabled
    ? (window.TingsNative.platform === 'ios'
      ? `iOS schedules refreshes · ${state.background && sortSettings?.locationOptIn ? 'place detection on' : 'uses saved place'}${state.plannedAt ? ' · updated '+new Date(state.plannedAt).toLocaleString() : ''}`
      : `Updates about every 15–30 min · ${state.background ? 'background location allowed' : 'uses saved place'}${state.exact===false && state.dropEstimated+state.dropConfirmed>0 ? ' · allow exact timing for drop alerts' : ''}`)
    : 'Off · reminders use the last saved agenda.';
  const liveLocationOptIn=Boolean((sortSettings || {}).locationOptIn);
  const fix=state.location;
  const fixFresh=Boolean(fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lng)
    && Number.isFinite(fix.at) && Date.now()-fix.at<=30*60000);
  const currentAt=typeof currentCoord!=='undefined' && currentCoord && Number.isFinite(currentCoord.at) ? currentCoord.at : 0;
  if(liveLocationOptIn && !sortSettings.pinnedLocationId && fixFresh && fix.at>nativeBackgroundLastApplied && fix.at>=currentAt){
    nativeBackgroundLastApplied=fix.at;
    applyGeoPosition({
      coords:{
        latitude:fix.lat,
        longitude:fix.lng,
        accuracy:Number.isFinite(fix.accuracy) ? fix.accuracy : undefined
      },
      timestamp:fix.at
    },{updateAnchor:true});
  }else if(liveLocationOptIn && !sortSettings.pinnedLocationId && state.lastLocationId && state.lastLocationId!==sortSettings.lastKnownLocationId
    && !currentAt && (sortSettings.locations || []).some(place=>place.id===state.lastLocationId)){
    setAutoLocationId(state.lastLocationId);
  }
  // Returning to a background-updated schedule must not immediately replace
  // it with yesterday's mounted UI cache. Wait for the foreground rebuild.
  const updated=Number(localStorage.getItem('tings_native_reminders_updated'));
  if(state.plannedAt>updated && state.plannedAt>nativeBackgroundLastPlan){
    nativeBackgroundLastPlan=state.plannedAt;
    nativeBackgroundWaitingWeek=typeof _homeRenderedWeek !== 'undefined' ? _homeRenderedWeek : null;
    nativeBackgroundWaitingSince=Date.now();
    if(typeof renderHomeIfChanged === 'function')renderHomeIfChanged(true,{locationChanged:true,__forceReplan:true});
  }
}
function queueNativeReminders(){
  if(!window.TingsNative?.isNative)return;
  queueNativeBackgroundSnapshot();
  clearTimeout(nativeReminderTimer);
  nativeReminderTimer = setTimeout(()=>{void reconcileNativeReminders();void reconcileNativeQuiet();},250);
}
let nativeReminderReconcileQueue = Promise.resolve();
function reconcileNativeReminders(){
  nativeReminderReconcileQueue = nativeReminderReconcileQueue.catch(()=>{}).then(reconcileNativeRemindersNow);
  return nativeReminderReconcileQueue;
}
// A durable operation ID makes replay safe in both the foreground and the
// disposable background mirror. Never acknowledge until the caller saves.
function applyNativeCompletion(data,action){
  if(!/^[0-9a-f]{32}$/.test(action.id) || !/^\d{4}-\d{2}-\d{2}$/.test(action.dayKey))return false;
  const h=data.find(h=>h.hid===action.hid);
  // Remote logs have already passed the encrypted sync importer. Retain their
  // exact identity (including legacy numeric logs) so foreground sync can fold
  // the same operation without duplicating it or sending it back to the relay.
  if(action.source === 'location_visit'){
    const result = applyLocationVisitCompletion(h,action);
    if(result){
      Object.defineProperty(action,'_visitChange',{value:result,configurable:true});
      const state = locationVisitState();
      const stay = state[action.locationId];
      if(!stay || stay.id === action.visitId){
        state[action.locationId] = {id:action.visitId,credited:[...new Set([...(stay?.credited || []),h.hid])]};
        localStorage.setItem(LOCATION_VISIT_STATE_KEY,JSON.stringify(state));
      }
    }
    return Boolean(result);
  }
  if(action.source==='shared_display' && action.remoteLog !== undefined){
    if(!h)return false;
    const log=normalizeLogs([action.remoteLog])[0];
    if(log === undefined || isPlanLog(log) || logTime(log)>Date.now()+60000)return false;
    const logs=normalizeLogs(h.logs);
    const same=entry=>!isPlanLog(entry) && (log?.operationId
      ? entry?.operationId===log.operationId : JSON.stringify(entry)===JSON.stringify(log));
    if(logs.some(same))return false;
    const consumed=planToConsumeForEntry(logs,logTime(log));
    if(consumed!==null){const pos=findEntryByKind(logs,consumed,true);if(pos>=0)logs.splice(pos,1);}
    h.logs=normalizeLogs([...logs,log]);h.lastLog=latestActualLog(h.logs);h.snoozedUntil=null;
    if(typeof clearSnoozedDateForDay==='function')clearSnoozedDateForDay(h,logTime(log));
    if(typeof clearPlanByDateOnLog==='function')clearPlanByDateOnLog(h);
    if(typeof pruneOrderConstraintsOnLog==='function')pruneOrderConstraintsOnLog(h);
    return true;
  }
  if(!h || isCalendarIgnored(h) || h.type==='zero')return false;
  const logs=normalizeLogs(h.logs),base=dayStart(new Date(`${action.dayKey}T12:00:00`).getTime());
  const already=logs.some(log=>log?.operationId===action.id)
    || (h.type==='task' && isTaskDone(h))
    || (!h.breakable && (action.occurrenceKey
      ? logs.some(log=>!isPlanLog(log) && logOccurrenceKey(log)===action.occurrenceKey && dateKey(logTime(log))===action.dayKey)
      : completedOnDay(h,base)));
  if(already)return false;
  const remaining=h.breakable ? Math.max(0,breakableTotalMinutes(h)-breakableProgressMinutes(h,base)) : 0;
  if(h.breakable && remaining===0)return false;
  const minutes=h.breakable ? Math.min(Math.max(1,Number(action.minutes) || 1),remaining) : undefined;
  const at=Math.min(Number(action.at),Date.now(),new Date(`${action.dayKey}T23:59:59.999`).getTime());
  if(!Number.isFinite(at) || at<=0)throw new Error('Invalid completion time.');
  recordHabitCompletion(h,{at,minutes,occurrenceKey:action.occurrenceKey || undefined,
    scheduleOptionId:action.scheduleOptionId || undefined,scheduledDay:action.dayKey,
    source:action.source==='native_widget' ? 'native_widget' : 'native_alarm',operationId:action.id});
  return true;
}
async function refreshNativeCompletionPublication(){
  const api=window.TingsNative?.alarms;
  if(!api?.completions)return;
  const {publication}=await api.completions();
  if(publication && typeof adoptAgendaPublication==='function')adoptAgendaPublication(publication);
}
async function consumeNativeAlarmCompletions(){
  const api=window.TingsNative?.alarms;
  if(!api?.completions || !api.acknowledge)return;
  const {actions,publication}=await api.completions();let changed=false;const visitChanges=[];
  if(publication && typeof adoptAgendaPublication==='function')adoptAgendaPublication(publication);
  for(const action of actions || []){
    const data=load();
    if(applyNativeCompletion(data,action)){
      if(action.source==='shared_display'){
        Storage.writeRaw(KEY,JSON.stringify(normalize(data)));bumpPlannerDataRevision();
        if(typeof householdAgendaSaved === 'function')householdAgendaSaved();
      }else if(!save(data))throw new Error('Could not save completion.');
      const index=data.findIndex(h=>h.hid===action.hid);
      if(typeof onHabitCompletionSaved==='function')onHabitCompletionSaved(data[index],index);
      if(action._visitChange)visitChanges.push({hid:action.hid,action,...action._visitChange});
      changed=true;
    }
    await api.acknowledge(action.id,nativeBackgroundSnapshot());
  }
  if(changed){nativeReminderLastSignature='';refreshOpenViews();queueNativeBackgroundSnapshot();}
  if(visitChanges.length && typeof showActionToast === 'function'){
    showActionToast('Visit marked items done',{type:'location-visit',changes:visitChanges,toastOnlyUndo:true});
  }
}
async function reconcileNativeRemindersNow(){
  const api = window.TingsNative?.notifications;
  if(!api || !window.TingsNative.isNative)return;
  try{
    await consumeNativeAlarmCompletions();
    await refreshNativeBackgroundStatus();
    const prefs = nativeReminderDeliveryPreferences(load(),nativeReminderPreferences());
    const mounted = typeof _homeRenderedWeek !== 'undefined' ? _homeRenderedWeek : null;
    if(mounted)nativeReminderLastWeek = mounted;
    if(prefs.enabled && nativeBackgroundWaitingSince && (!mounted || mounted===nativeBackgroundWaitingWeek)){
      if(Date.now()-nativeBackgroundWaitingSince<70000){
        clearTimeout(nativeReminderTimer);nativeReminderTimer=setTimeout(()=>void reconcileNativeReminders(),1000);
      }
      return;
    }
    nativeBackgroundWaitingWeek=null;
    nativeBackgroundWaitingSince=0;
    const week = mounted || nativeReminderLastWeek;
    // Preserve OS alarms during temporary render transitions and while closed.
    if(prefs.enabled && !week)return;
    const liveData=load(),revision=homePlannerDirtyKey(liveData);
    // Mirrored selections cancel done/deleted/disabled work immediately. Keep
    // the remaining native schedules while the mounted pack has old inputs;
    // projecting new settings onto old rows can move an alarm speculatively.
    if(prefs.enabled && mounted && _optimizerHomeReadyDirtyKey!==revision){
      queueNativeBackgroundSnapshot();await renderNativeReminderStatus();return;
    }
    if(week)week.forecastRevision=revision;
    const events = nativeReminderEvents(week,liveData,sortSettings,prefs,Date.now(),nativeReminderPublishedWeek);
    const signature = JSON.stringify({events,enabled:prefs.enabled,items:prefs.items});
    if(signature !== nativeReminderLastSignature){
      // Ringing alarms require exact access. Do not silently downgrade them.
      const alarms = window.TingsNative.alarms;
      const ringing = events.filter(e=>e.delivery === 'alarm');
      if(ringing.length && !alarms)throw new Error('Update the app to use ringing alarms.');
      if(window.TingsNative.background)await window.TingsNative.background.publish(nativeBackgroundSnapshot(),events);
      else{
        if(alarms)await alarms.replaceAgenda(ringing,prefs.enabled,prefs.items);
        await api.replaceAgenda(events.filter(e=>e.delivery !== 'alarm'));
      }
      nativeReminderLastSignature = signature;
      // Keep stable item identities across delete/reorder edits.
      nativeReminderPublishedWeek = {forecastRevision:revision,days:(week?.days || []).map(day=>({dayBase:day.dayBase,dayKey:day.dayKey,
        timeline:(day.timeline || []).filter(row=>['fill','scheduled'].includes(row.kind)).map(row=>({
          kind:row.kind,hid:row.hid || row.h?.hid,i:row.i,start:row.start,end:row.end,
          occurrenceKey:row.occurrenceKey,scheduleOptionId:row.scheduleOptionId,
          riskCheckedAt:row.riskCheckedAt,
          warnedDropAt:events.find(e=>e.owner===`item:${row.hid || row.h?.hid}` && e.dayKey===(day.dayKey || dateKey(day.dayBase)) && e.reminderEdge==='missed' && !e.slipped
            && (e.completion?.scheduleOptionId || 'main')===(row.scheduleOptionId || 'main'))?.agendaAt,
          riskAt:events.find(e=>e.owner===`item:${row.hid || row.h?.hid}` && e.dayKey===(day.dayKey || dateKey(day.dayBase)) && e.reminderEdge==='missed' && !e.slipped
            && (e.completion?.scheduleOptionId || 'main')===(row.scheduleOptionId || 'main'))?.agendaAt ?? row.riskAt ?? row.dropAt
        }))}))};
      localStorage.setItem('tings_native_reminders_updated',String(Date.now()));
    }
    await renderNativeReminderStatus();
    if(week)scheduleNativeAgendaForecast(week,liveData,sortSettings,prefs,revision);
  }catch(error){
    const status = document.getElementById('native-reminder-status');
    if(status)status.textContent = `Reminders need attention: ${error.message}`;
  }
}
async function renderNativeReminderStatus(){
  const node = document.getElementById('native-reminder-status');
  if(!node || !nativeReminderSettingsOpen())return;
  const api = window.TingsNative.notifications;
  if(window.TingsNative.lockScreen){
    const state=await window.TingsNative.lockScreen.status();
    const toggle=document.getElementById('native-lock-screen-toggle');
    toggle?.setAttribute('aria-pressed',String(state.enabled));
    const detail=document.getElementById('native-lock-screen-status');
    if(detail)detail.textContent=state.unsupported ? 'Requires iOS 17 or later.' : !state.enabled ? 'Off.'
      : window.TingsNative.platform==='ios' ? (state.available ? 'Live Activity on. Updates when Tings refreshes.' : 'Allow Live Activities for Tings in iPhone Settings.')
      : !state.available
      ? 'Allow Current & next item in Android notification settings, including lock-screen notifications.'
      : `Lock-screen agenda on.${state.exact===false ? ' Android may delay updates without exact timing access.' : ''}`;
  }
  const permission = await api.permissions();
  const exact = await api.exactAlarmPermission();
  const pending = await api.pending();
  const updated = Number(localStorage.getItem('tings_native_reminders_updated'));
  const count = pending.notifications.filter(n=>n.extra?.tingsAgenda === true).length;
  const alarms = window.TingsNative.alarms ? await window.TingsNative.alarms.status() : null;
  const detail=document.getElementById('native-reminder-detail');
  if(detail)detail.textContent = `${exact.exact_alarm === 'granted' ? 'Exact timing allowed' : 'Timing may be delayed'}${updated ? ` · updated ${new Date(updated).toLocaleString()}` : ''}. Reminders follow the latest saved agenda.`;
  node.textContent = `${permission.display === 'granted' ? `${count} notifications${alarms ? ` · ${alarms.pending} alarms` : ''} scheduled` : 'Notification permission needed'}${exact.exact_alarm !== 'granted' ? ' · allow exact timing' : ''}${alarms && !alarms.fullScreen ? (window.TingsNative.platform === 'ios' ? ' · ringing alarms use notifications' : ' · allow full-screen alarms for lock-screen controls') : ''}${alarms && alarms.channelEnabled === false ? ' · ringing alarms are off in '+phoneSettingsName() : ''}${window.TingsNative.background && nativeAgendaChannelEnabled===false ? ' · agenda notifications are off in '+phoneSettingsName() : ''}`;
}
function openBackgroundLocationDisclosure(){
  const copy = document.getElementById('background-location-disclosure-copy');
  if(copy && typeof BACKGROUND_LOCATION_DISCLOSURE === 'string')copy.textContent = BACKGROUND_LOCATION_DISCLOSURE;
  if(typeof openSheet === 'function')openSheet('background-location-disclosure-sheet');
}
function closeBackgroundLocationDisclosure(){
  if(typeof closeSheet === 'function')closeSheet('background-location-disclosure-sheet');
}
async function requestBackgroundLocationFromUser(){
  const api = window.TingsNative && window.TingsNative.background;
  if(!api || !api.requestLocation)return;
  if(!sortSettings?.locationOptIn){showToast('Turn on live location first.');return;}
  try{
    const state = typeof api.status === 'function' ? await api.status() : {};
    if(state.background){
      showToast('Background location is already allowed.');
      if(typeof refreshNativeBackgroundStatus === 'function')await refreshNativeBackgroundStatus(true);
      return;
    }
    openBackgroundLocationDisclosure();
  }catch(error){showToast(error.message);}
}
async function confirmBackgroundLocationDisclosure(){
  const api = window.TingsNative && window.TingsNative.background;
  if(!api || !api.requestLocation){
    closeBackgroundLocationDisclosure();
    return;
  }
  try{
    const state = await api.requestLocation();
    closeBackgroundLocationDisclosure();
    if(window.TingsNative.platform==='ios'){
      if(state.openSettings){
        showToast('In Settings → Location, choose Always and enable Precise Location.');
        await api.openLocationSettings();
      }else if(!state.background)showToast('Choose Always for background updates. You can also change this in Settings → Location.');
      await refreshNativeBackgroundStatus(true);
      return;
    }
    if(!state.fine){showToast('Allow precise location to use saved-place detection.');return;}
    if(state.background){
      showToast('Background location is already allowed.');
      if(typeof refreshNativeBackgroundStatus === 'function')await refreshNativeBackgroundStatus(true);
      return;
    }
    showToast('In Android settings → Permissions → Location, choose Allow all the time.');
    if(typeof api.openLocationSettings === 'function')await api.openLocationSettings();
  }catch(error){
    closeBackgroundLocationDisclosure();
    showToast(error.message);
  }
}
function nativeNotificationSoundControls(){
  const api=window.TingsNative?.sounds;
  if(!window.TingsNative?.isNative || !api)return null;
  const host=document.createElement('div');host.id='native-notification-sounds';
  const select=document.createElement('select');select.id='native-notification-sound';select.disabled=true;
  const soundHelpWrap=document.createElement('div');
  soundHelpWrap.innerHTML=typeof uiSettingsHelpHtml === 'function'
    ? uiSettingsHelpHtml({id:'native-notification-sound-help',title:'default notification sound',labelFor:'native-notification-sound',body:'<p>Calm is the default for habit, task, busy-time and travel notifications. The five prayer samples use Warm until you pick a sound on that item. Preview uses notification volume. Ringing alarms use your phone’s alarm tone.</p>'})
    : '<label class="settings-sublabel" for="native-notification-sound">default notification sound</label>';
  const status=document.createElement('p');status.className='field-hint';status.setAttribute('role','status');
  const actions=document.createElement('div');actions.className='settings-actions';
  const preview=document.createElement('button');preview.type='button';preview.className='btn';preview.textContent='Preview';preview.disabled=true;
  const stop=document.createElement('button');stop.type='button';stop.className='btn';stop.textContent='Stop preview';
  const phone=document.createElement('button');phone.type='button';phone.className='mini-text-btn';phone.textContent='Choose phone sound';
  const file=document.createElement('button');file.type='button';file.className='mini-text-btn';file.textContent='Choose audio file';
  const android=document.createElement('button');android.type='button';android.className='mini-text-btn';android.textContent='Android sound settings';
  let current='',busy=false;
  function paint(state){
    current=state.selected;
    select.replaceChildren(...state.choices.filter(choice=>!choice.itemOnly).map(choice=>{
      const option=document.createElement('option');option.value=choice.id;
      option.textContent=choice.name+(choice.description ? ` · ${choice.description}` : '');return option;
    }));
    select.value=current;select.disabled=busy;
    preview.disabled=busy || state.silent || (window.TingsNative.platform==='ios' && state.selected==='default');
    status.textContent=`Current sound: ${state.effectiveName}.${state.enabled ? '' : ` Notifications are off in ${phoneSettingsName()}.`}`;
  }
  async function refresh(){
    if(busy || !host.isConnected)return;
    try{paint(await api.status());}
    catch{select.disabled=true;preview.disabled=true;status.textContent='Notification sounds are unavailable. Update the app.';}
  }
  async function change(action){
    if(busy)return;
    busy=true;[select,preview,phone,file,android].forEach(control=>control.disabled=true);
    try{await api.stopPreview();paint(await action());}
    catch(error){select.value=current;showToast(error.message || 'Could not change notification sound.',5000);}
    finally{
      busy=false;[phone,file,android].forEach(control=>control.disabled=false);
      await refresh();
    }
  }
  select.addEventListener('change',()=>void change(()=>api.select(select.value)));
  phone.addEventListener('click',()=>void change(()=>api.pick()));
  file.addEventListener('click',()=>void change(()=>api.pickFile()));
  preview.addEventListener('click',async()=>{try{await api.preview();}catch(error){showToast(error.message);}});
  stop.addEventListener('click',()=>void api.stopPreview().catch(()=>{}));
  android.addEventListener('click',async()=>{try{await api.stopPreview();await api.openSettings();}catch(error){showToast(error.message);}});
  const primary=document.createElement('div');primary.className='native-sound-actions';
  primary.append(preview,stop);
  // Platform-aware buttons: iOS ships only the bundled choices + preview,
  // so the phone/file pickers and the Android settings shortcut stay hidden
  // when the facade omits those methods.
  if(typeof api.pick==='function')actions.append(phone);
  if(typeof api.pickFile==='function')actions.append(file);
  if(typeof api.openSettings==='function')actions.append(android);
  host.append(...soundHelpWrap.childNodes,select,primary,actions,status);
  const resume=()=>{if(!document.hidden)void refresh();};
  document.addEventListener('visibilitychange',resume);
  document.getElementById('settings-reminders-head')?.addEventListener('click',()=>queueMicrotask(()=>void refresh()));
  queueMicrotask(()=>void refresh());
  return host;
}
// Seed ordinary, editable choices once, after save has assigned stable IDs.
// Imported calendars, duplicates, edits and restores keep their own choices.
// Earlier versions stored boolean switches. A numeric zero means at start.
function nativeDefaultLead(defaults,key){
  const value = defaults?.[key];
  if(value === false)return 'off';
  const options = key === 'events' ? NATIVE_EVENT_REMINDER_LEADS : NATIVE_START_REMINDER_LEADS;
  if(options.some(([minutes])=>minutes===value))return value;
  return key === 'events' ? 15 : 0;
}

// "At 6 PM" is an exact time, or hours that leave no real choice.
function nativeHasSetTime(h){
  return Number.isFinite(h.eventTime) || h.allowedTimeFixedStart === true && Number.isFinite(h.allowedTimeStart) || Number.isFinite(h.allowedTimeStart) && Number.isFinite(h.allowedTimeEnd)
    && h.allowedTimeEnd > h.allowedTimeStart && h.allowedTimeEnd - h.allowedTimeStart <= Math.max(60,h.durationMinutes || 0);
}
// Events, and whatever has a set time or a due date, remind from the start. So do
// P0 and P1 items. The rest would only be noise. The add screen, adding several at
// once, the voice assistant and Siri all use this rule. `asked` is somebody who
// said "remind me", which counts for every item.
function nativeNewItemReminder(h,defaults,{asked = false,alarm = false} = {}){
  const event = isLocalAppointment(h), timed = nativeHasSetTime(h), due = h.type === 'task' && Number.isFinite(h.dueDate);
  if(!event && (h.type === 'zero' || !asked && !timed && !due && h.priority !== 0 && h.priority !== 1))return null;
  const key = event ? 'events' : h.type === 'task' ? 'tasks' : 'habits', mode = alarm ? 'alarm' : 'notification';
  let lead = nativeDefaultLead(defaults,key);
  if(lead === 'off'){
    if(!asked)return null;
    lead = nativeDefaultLead({},key);
  }
  if(!event && due && !timed){
    // Avoid an immediate burst for a batch saved after 9 AM.
    const morning = new Date(h.dueDate).setHours(9,0,0,0);
    if(morning > Date.now())return {due:mode,dueDaysBefore:0,dueMinute:540};
  }
  // An event that is closer than the usual lead still gets its reminder.
  const start = event && h.appointment.repeat === 'once' ? appointmentOccurrence(h,h.appointment.startDate)?.start : null;
  if(start && start - lead*60000 <= Date.now())lead = 0;
  return lead ? {start:mode,startLeadMinutes:lead} : {start:mode};
}

async function nativeApplyNewItemReminders(items){
  const api = window.TingsNative?.notifications;
  if(!window.TingsNative?.isNative || !api)return;
  try{
    let prefs = nativeReminderPreferences();
    if(!prefs.enabled && prefs.firstReminderPrompt !== 'available')return;
    const additions = new Map();
    for(const h of items){
      const owner = `item:${h.hid}`;
      if(!h.hid || prefs.items[owner])continue;
      const choice = nativeNewItemReminder(h,prefs.newItemDefaults);
      if(choice)additions.set(owner,choice);
    }
    if(!additions.size)return;
    const ask = !prefs.enabled;
    if(ask){
      // Consume the first prompt before leaving the app. Neither a denial
      // nor an interrupted request should prompt on every subsequent save.
      prefs.firstReminderPrompt = 'requested';
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
      let permission = await api.permissions();
      if(permission.display === 'prompt' || permission.display === 'prompt-with-rationale'){
        permission = await api.requestPermissions();
      }
      if(permission.display !== 'granted'){
        showToast('Phone reminders are off. You can enable them in Settings → Reminders.',5000);
        return;
      }
      // Merge with any edits made while Android had control, including a
      // manual change to the master switch.
      prefs = nativeReminderPreferences();
      if(prefs.firstReminderPrompt !== 'requested' && !prefs.enabled)return;
      prefs.enabled = true;
    }
    for(const [owner,choice] of additions){
      if(!prefs.items[owner])prefs.items[owner] = choice;
    }
    delete prefs.firstReminderPrompt;
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    if(ask){
      document.querySelector('#native-reminder-controls [aria-label="enable phone reminders"]')?.setAttribute('aria-pressed','true');
      const select = document.querySelector('#detail-native-reminders [data-reminder-owner]');
      if(select && additions.has(select.dataset.reminderOwner)){
        select.closest('.habit-options-block')?.dispatchEvent(new Event('reminder-defaults-applied'));
      }
      renderHomePresentationOnly();
    }
    queueNativeReminders();
  }catch(_){
    showToast('Item saved. Check phone reminders in Settings.',5000);
  }
}

function initNativeReminderDefaults(){
  const host = document.getElementById('settings-defaults-body');
  if(!host || document.getElementById('native-reminder-defaults'))return;
  document.querySelector('#settings-defaults-head .settings-label').textContent = 'new item defaults';
  const group = document.createElement('div');
  group.id = 'native-reminder-defaults';
  group.className = 'settings-grid';
  group.innerHTML = typeof uiSettingsHelpHtml === 'function'
    ? uiSettingsHelpHtml({id:'native-reminder-defaults-help',title:'notifications on this phone',body:'<p>Tasks get a reminder when they have a time or a due date, and habits when they have a set time. P0 and P1 items always get one.</p><p>Tasks with only a due date use 9 AM that day if it’s still ahead. You can change reminders on each item.</p>'})
    : '<span class="settings-sublabel">notifications on this phone</span>';
  const defaults = nativeReminderPreferences().newItemDefaults;
  for(const [key,label] of [['events','events'],['tasks','tasks'],['habits','habits']]){
    const row = document.createElement('div');
    row.className = 'native-default-timing';
    const title = document.createElement('label');
    title.className = 'settings-sublabel';
    title.textContent = label;
    const select = document.createElement('select');
    select.id = title.htmlFor = 'default-reminder-'+key;
    select.className = 'settings-select';
    select.add(new Option('off','off'));
    const options = key === 'events' ? NATIVE_EVENT_REMINDER_LEADS : NATIVE_START_REMINDER_LEADS;
    for(const [minutes,text] of options)select.add(new Option(text,String(minutes)));
    select.value = String(nativeDefaultLead(defaults,key));
    select.addEventListener('change',()=>{
      const prefs = nativeReminderPreferences();
      const value = select.value === 'off' ? false : Number(select.value);
      prefs.newItemDefaults = {...prefs.newItemDefaults,[key]:value};
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    });
    row.append(title,select);
    group.append(row);
  }
  host.querySelector('.field-hint').after(group);
}

function initNativeReminders(){
  if(!window.TingsNative?.isNative)return;
  // The reminders section ships hidden so the PWA (no phone reminders) never
  // shows the option; only the native wrapper reveals it here.
  document.getElementById('settings-reminders')?.removeAttribute('hidden');
  const host = document.getElementById('settings-reminders-body');
  if(!host)return;
  initNativeReminderDefaults();
  const panel = document.createElement('div');
  panel.id = 'native-reminder-controls';
  const prefs = nativeReminderPreferences();
  const toggle = document.createElement('div');toggle.className='settings-toggle-row';
  const title = document.createElement('span');title.innerHTML = '<b>enable phone reminders</b><small>Use the reminders chosen on each item.</small>';
  const input = document.createElement('button');input.type = 'button';input.className = 'setting-toggle setting-switch compact-toggle';input.setAttribute('aria-pressed',String(prefs.enabled));input.setAttribute('aria-label','enable phone reminders');
  input.append(title);
  input.insertAdjacentHTML('beforeend','<span class="switch-ui" aria-hidden="true"></span>');
  input.addEventListener('click',async ()=>{
    input.disabled = true;
    try{
      const current = nativeReminderPreferences(),enabled = !current.enabled;
      if(enabled){
        const permission = await window.TingsNative.notifications.requestPermissions();
        if(permission.display !== 'granted'){
          showToast(`Notifications were not allowed. You can turn them on in ${phoneSettingsName()} if you change your mind.`,5000);
          return;
        }
      }
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({...current,enabled,firstReminderPrompt:undefined}));
      input.setAttribute('aria-pressed',String(enabled));nativeReminderLastSignature = '';await reconcileNativeReminders();
      showToast(enabled ? 'phone reminders on' : 'phone reminders off');
    }catch(error){showToast(error.message,5000);}finally{input.disabled = false;}
  });toggle.append(input);
  toggle.insertAdjacentHTML('beforeend',uiSettingsHelpButtonHtml('native-reminders-help','phone reminders')+'<div class="settings-help-body" id="native-reminders-help" hidden><p>Choose reminders in each habit or task’s schedule settings — events: date & time, phone-calendar items: name & type — or under each busy time. Choose which new items get notifications under new item defaults. These choices stay on this phone.</p><p id="native-reminder-detail"></p></div>');
  panel.append(toggle);
  const sounds=nativeNotificationSoundControls();if(sounds)panel.append(sounds);
  const help=toggle.querySelector('#native-reminders-help');
  if(window.TingsNative.lockScreen){
    const lock=document.createElement('button');lock.type='button';lock.id='native-lock-screen-toggle';
    lock.className='setting-toggle setting-switch compact-toggle';lock.disabled=true;
    lock.setAttribute('aria-pressed','false');lock.setAttribute('aria-label','show current or next item on lock screen');
    const ios=window.TingsNative.platform==='ios';
    lock.innerHTML='<span><b>lock-screen agenda</b><small>Show your current or next item.</small></span><span class="switch-ui" aria-hidden="true"></span>';
    const detail=document.createElement('p');detail.id='native-lock-screen-status';detail.className='field-hint';detail.setAttribute('role','status');
    const privacy=document.createElement('p');privacy.className='field-hint';
    if(ios)lock.querySelector('b').textContent='Live Activity';
    privacy.textContent=ios ? 'Your current or next item and its time can appear on the Lock Screen and Dynamic Island. Updates when Tings refreshes. Open Tings to start again after a session ends.' : 'A quiet card shows the current item, or the next item when you are free. Tap it to open Tings. Works even when item reminders are off. Item names and times can appear while your phone is locked. Android’s lock-screen notification settings control visibility. Updates follow the last saved agenda while Tings is closed.';
    lock.addEventListener('click',async()=>{
      lock.disabled=true;
      try{
        const enabled=lock.getAttribute('aria-pressed')!=='true';
        if(enabled && !ios && (await window.TingsNative.notifications.requestPermissions()).display!=='granted'){
          showToast('Allow notifications in Android settings to show the lock-screen agenda.',5000);return;
        }
        await window.TingsNative.lockScreen.configure(enabled);
        await renderNativeReminderStatus();
        showToast(enabled ? 'lock-screen agenda on' : 'lock-screen agenda off');
      }catch(error){showToast(error.message,5000);}finally{lock.disabled=false;}
    });
    const lockRow=document.createElement('div');lockRow.className='settings-toggle-row native-lock-screen-row';
    lockRow.append(lock);
    lockRow.insertAdjacentHTML('beforeend',uiSettingsHelpButtonHtml('native-lock-screen-help','lock-screen agenda')+'<div class="settings-help-body" id="native-lock-screen-help" hidden></div>');
    lockRow.querySelector('.settings-help-body').append(privacy);
    panel.append(lockRow,detail);
    window.TingsNative.lockScreen.status().then(state=>{
      lock.setAttribute('aria-pressed',String(state.enabled));lock.disabled=!!state.unsupported;
    }).catch(()=>{detail.textContent='Lock-screen agenda is unavailable. Update Tings.';});
  }
  const exact = document.createElement('button');exact.type = 'button';exact.className = 'mini-text-btn';exact.textContent = 'Allow exact timing';
  exact.addEventListener('click',async ()=>{
    try{await window.TingsNative.notifications.requestExactAlarmPermission();}
    catch(error){showToast(error.message);}
  });
  const test = document.createElement('button');test.type = 'button';test.className = 'mini-text-btn';test.textContent = 'Test notification · 10s';
  test.addEventListener('click',async ()=>{
    try{
      await window.TingsNative.notifications.requestPermissions();
      if(window.TingsNative.notifications.testAgenda)await window.TingsNative.notifications.testAgenda();
      else await window.TingsNative.notifications.schedule({id:900001,title:'Tings test',body:'Phone notifications are working.',at:Date.now()+10000});
      showToast('Test scheduled in 10 seconds');
    }catch(error){showToast(error.message);}
  });
  const policy = document.createElement('p');policy.textContent='When a flexible start or departure stays within 5 minutes, its notification keeps the earlier reminder time and shows the latest agenda time. Each occurrence alerts once; repeat notifications for the same item and reminder type are quiet for 30 minutes. Remind in 5 min is your explicit exception.';help.append(policy);
  const status = document.createElement('p');status.id = 'native-reminder-status';status.className = 'field-hint';
  const actions = document.createElement('div');actions.className = 'settings-actions';
  // iOS always delivers at the exact time, so it has nothing to allow.
  if(window.TingsNative.platform !== 'ios')actions.append(exact);
  actions.append(test);
  if(window.TingsNative.notifications.openSettings){
    const settings=document.createElement('button');settings.type='button';settings.className='mini-text-btn';settings.textContent=window.TingsNative.platform === 'ios' ? 'Notification settings' : 'Android notification settings';
    settings.addEventListener('click',()=>window.TingsNative.notifications.openSettings().catch(error=>showToast(error.message)));actions.append(settings);
  }
  const tools = document.createElement('details');tools.className = 'settings-disclosure';
  tools.innerHTML = '<summary>permissions & tests</summary>';
  tools.append(actions);
  if(window.TingsNative.alarms){
    const hint = document.createElement('p');hint.className = 'field-hint';
    hint.textContent = 'Ringing alarms use your phone’s alarm volume and continue until you act. Snooze rings again in 5 minutes. Notifications have Remind in 5 minutes, Dismiss for today, and Mark done. Stop/Dismiss for today silences this item’s reminders today, even if its schedule moves. Mark done works without unlocking or opening Tings: it saves the completion and silences today’s reminders. Completions sync in the background when online; split habits log only this session. Events, travel and busy time have no completion action.';
    const fullScreen = document.createElement('button');fullScreen.type = 'button';fullScreen.className = 'mini-text-btn';fullScreen.textContent = window.TingsNative.platform === 'ios' ? 'Allow ringing alarms' : 'Allow full-screen alarms';
    fullScreen.addEventListener('click',async ()=>{try{await window.TingsNative.alarms.requestFullScreen();}catch(error){showToast(error.message);}});
    const alarmTest = document.createElement('button');alarmTest.type = 'button';alarmTest.className = 'mini-text-btn';alarmTest.textContent = 'Test ringing alarm · 10s';
    alarmTest.addEventListener('click',async ()=>{
      try{await window.TingsNative.notifications.requestPermissions();await window.TingsNative.alarms.test();showToast('Alarm will ring in 10 seconds. Snooze or stop to end it.');}
      catch(error){showToast(error.message);}
    });help.append(hint);actions.append(fullScreen);
    if(typeof window.TingsNative.alarms.openChannelSettings==='function'){
      const alarmChannel=document.createElement('button');alarmChannel.type='button';alarmChannel.className='mini-text-btn';alarmChannel.textContent='Alarm notification settings';
      alarmChannel.addEventListener('click',async ()=>{try{await window.TingsNative.alarms.openChannelSettings();}catch(error){showToast(error.message);}});
      actions.append(alarmChannel);
    }
    actions.append(alarmTest);
  }
  if(window.TingsNative.background){
    const background=document.createElement('button');background.id='native-background-toggle';background.type='button';
    background.className='setting-toggle setting-switch compact-toggle';background.setAttribute('aria-pressed','false');
    background.innerHTML='<span><b>refresh agenda while closed</b><small>Update your saved agenda.</small></span><span class="switch-ui" aria-hidden="true"></span>';
    background.addEventListener('click',async()=>{
      background.disabled=true;
      try{
        const state=await window.TingsNative.background.status();
        await window.TingsNative.background.snapshot(nativeBackgroundSnapshot());
        await window.TingsNative.background.configure(!state.enabled);
        await refreshNativeBackgroundStatus(true);
      }catch(error){showToast(error.message);await refreshNativeBackgroundStatus(true);}finally{background.disabled=false;}
    });
    const hint=document.createElement('p');hint.className='field-hint';
    hint.textContent='Updates the agenda and your chosen reminders using time, saved data, and weather. One brief location check can update your place. No continuous GPS tracking. Works even when reminders are off.';
    const location=document.createElement('button');location.id='native-background-location';location.type='button';location.className='mini-text-btn';location.textContent='Allow background location';
    location.addEventListener('click',()=>{void requestBackgroundLocationFromUser();});
    const backgroundStatus=document.createElement('p');backgroundStatus.id='native-background-status';backgroundStatus.className='field-hint';
    const backgroundRow=document.createElement('div');backgroundRow.className='settings-toggle-row native-background-row';
    backgroundRow.append(background);
    backgroundRow.insertAdjacentHTML('beforeend',uiSettingsHelpButtonHtml('native-background-help','closed-app refresh')+'<div class="settings-help-body" id="native-background-help" hidden><p id="native-background-detail"></p></div>');
    backgroundRow.querySelector('.settings-help-body').prepend(hint);
    panel.append(backgroundRow,backgroundStatus);
    actions.append(location);
    let inputRevision=homePlannerDirtyKey(load());
    window.addEventListener('tings-native-input',()=>queueMicrotask(()=>{
      const revision=homePlannerDirtyKey(load());
      if(revision!==inputRevision){
        cancelAgendaRiskForecast('saved inputs changed');inputRevision=revision;
        if(_optimizerHomeReadyDirtyKey!==revision && typeof renderHomeIfChanged==='function')
          renderHomeIfChanged(true,{__forceReplan:true});
      }
      queueNativeReminders();
    }));
  }
  if(window.TingsNative.quiet)panel.append(nativeCatchupControls());
  panel.append(status,tools);
  host.replaceChildren(panel);
  nativeEnsureBusyReminderIds();
  renderBlockedTimeControls();
  void reconcileNativeQuiet();
  void nativeConsumeCatchupRoute();
  window.addEventListener('tings-native-input',()=>void reconcileNativeQuiet());
  document.getElementById('settings-reminders-head')?.addEventListener('click',()=>{
    queueMicrotask(()=>{
      if(!nativeReminderSettingsOpen())return;
      void renderNativeReminderStatus().catch(()=>{});
      void refreshNativeBackgroundStatus(true).catch(()=>{});
    });
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){nativeReminderLastSignature = '';nativeBackgroundStatusAt=0;queueNativeReminders();}else queueNativeBackgroundSnapshot();});
  window.addEventListener('focus',queueNativeReminders);
  // Covers edits received by clone reconciliation and same-plan provenance updates.
  // Completions stay cheap; placement/forecast work is cached after the first pass.
  setInterval(()=>{if(!document.hidden)queueNativeReminders();},15000);
  queueNativeReminders();
  if(localStorage.getItem('tings_drop_alarm_migration')){
    localStorage.removeItem('tings_drop_alarm_migration');
    showToast('Drop warnings now offer notification or ringing alarm, with 5 or 15 minutes of notice.');
  }
  void refreshNativeBackgroundStatus(true).catch(()=>{});
}
document.addEventListener('DOMContentLoaded',initNativeReminders);

function nativeCatchupRule(raw,weekly=false){
  const minute=Number(raw?.minute),day=Number(raw?.day);
  return {enabled:raw?.enabled===true,minute:Number.isInteger(minute)&&minute>=0&&minute<1440?minute:weekly?1080:540,day:Number.isInteger(day)&&day>=0&&day<=6?day:0};
}
function compileNativeQuietSchedule(data,settings,prefs,now=Date.now()){
  const resolvedPrefs=nativeCalendarReminderPreferences(prefs || nativeReminderPreferences(),data);
  const intervals=[],blocks=normalizeBlockedTimes(settings.blockedTimes);
  const selected=new Set(blocks.map((b,i)=>resolvedPrefs.items?.[nativeBusyReminderKey(b,i)]?.dnd ? i : -1).filter(i=>i>=0));
  // Wall clocks are retained for timezone/reboot recovery before a new solve.
  const local=ts=>{const d=new Date(ts);return `${dateKey(ts)}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:00`;};
  if(selected.size)for(let offset=0;offset<42;offset++){
    const base=offsetCalendarDay(dayStart(now),offset),end=offsetCalendarDay(base,1);
    for(const row of agendaBlockedIntervals(dateKey(base),settings,base,end)){
      if(!selected.has(row.blockIndex))continue;
      const clock=minute=>{const d=new Date(base);d.setHours(0,minute,0,0);return d.getTime();};
      const start=clock(row.startMin),finish=clock(row.endMin);
      if(finish<=now)continue;
      intervals.push({start,end:finish,startLocal:local(start),endLocal:local(finish)});
    }
  }
  let eventSelected=false;
  const horizonEnd=offsetCalendarDay(dayStart(now),42);
  for(const item of data || []){
    if(!item || !isEventItem(item) || isCalendarIgnored(item,settings))continue;
    const owner=`item:${item.hid}`;
    const ownerChoice=resolvedPrefs.items?.[owner];
    const anyDnd=ownerChoice?.dnd===true || Object.values(ownerChoice?.dates || {}).some(entry=>entry?.dnd===true);
    if(!anyDnd)continue;
    if(isLocalAppointment(item)){
      for(let offset=0;offset<42;offset++){
        const base=offsetCalendarDay(dayStart(now),offset),key=dateKey(base);
        const occ=appointmentOccurrence(item,key);
        if(!occ || occ.end<=now)continue;
        const choice=nativeReminderChoices(resolvedPrefs,owner,key);
        if(choice?.dnd!==true)continue;
        eventSelected=true;
        intervals.push({start:occ.start,end:occ.end,startLocal:local(occ.start),endLocal:local(occ.end)});
      }
    }else if(Number.isFinite(item.eventTime)){
      const start=item.eventTime,finish=start+clampDuration(item.durationMinutes)*60000;
      if(finish<=now || start>=horizonEnd)continue;
      const choice=nativeReminderChoices(resolvedPrefs,owner,dateKey(start));
      if(choice?.dnd!==true)continue;
      eventSelected=true;
      intervals.push({start,end:finish,startLocal:local(start),endLocal:local(finish)});
    }
  }
  const doing=typeof getDoingNow==='function'?getDoingNow():null,h=doing && data.find(h=>h.hid===doing.hid);
  if(h && !isEventItem(h) && h.type!=='zero' && !(h.type==='task' && isTaskDone(h)) && isDoingNowActive(doing,now) && resolvedPrefs.items?.[`item:${h.hid}`]?.dnd){
    const midnight=offsetCalendarDay(dayStart(now),1);
    intervals.push({start:doing.startedAt,end:doing.completionMode==='auto'?Math.min(midnight,doing.targetAt):midnight,session:true});
  }
  intervals.sort((a,b)=>a.start-b.start || a.end-b.end);
  return {timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,daily:nativeCatchupRule(resolvedPrefs.daily),weekly:nativeCatchupRule(resolvedPrefs.weekly,true),busySelected:selected.size>0 || eventSelected,intervals};
}
let nativeQuietQueue=Promise.resolve();
function reconcileNativeQuiet(){
  const api=window.TingsNative?.quiet;if(!api)return Promise.resolve();
  const config=compileNativeQuietSchedule(load(),loadSortSettings(),nativeReminderPreferences());
  nativeQuietQueue=nativeQuietQueue.catch(()=>{}).then(()=>api.reconcile(config));
  return nativeQuietQueue.catch(error=>{console.warn('Quiet schedule reconciliation failed',error);});
}
function nativeDndControl(owner,name,dayKey=null){
  const label=document.createElement('label');label.className='native-dnd-field';
  const input=document.createElement('input');input.type='checkbox';
  input.checked=nativeReminderChoices(nativeReminderPreferences(),owner,dayKey)?.dnd===true;
  input.setAttribute('aria-label',name);
  input.title='Needs Do Not Disturb access. Your other exceptions stay. Sessions and events still work without it.';
  input.addEventListener('change',async()=>{
    const prefs=nativeReminderPreferences();
    nativeSaveReminderPatch(prefs,owner,{dnd:input.checked},dayKey);
    try{
      if(input.checked && window.TingsNative.quiet && !(await window.TingsNative.quiet.status()).granted){
        showToast('Allow Do Not Disturb access. Your other exceptions stay.',6000);
        await window.TingsNative.quiet.openSettings();
      }
      await reconcileNativeQuiet();queueNativeBackgroundSnapshot();
    }catch(error){showToast(error.message);}
  });
  const text=document.createElement('span');text.textContent=name;
  const hint=document.createElement('small');hint.className='field-hint';hint.textContent='Needs Do Not Disturb access.';
  text.append(hint);label.append(text,input);return label;
}
function nativeCatchupControls(){
  const host=document.createElement('div');host.id='native-catchup-controls';
  if(typeof uiSettingsHelpHtml === 'function'){
    host.insertAdjacentHTML('beforeend',uiSettingsHelpHtml({id:'native-catchup-help',title:'daily & weekly check-ins',body:'<p>Daily opens today. Weekly opens the calendar. Separate from item reminders.</p>'}));
  }
  const titles={daily:'Daily reminder',weekly:'Weekly review'};
  for(const kind of ['daily','weekly']){
    const weekly=kind==='weekly',rule=nativeCatchupRule(nativeReminderPreferences()[kind],weekly);
    const row=document.createElement('div');row.className='settings-control-block';
    const label=document.createElement('label');label.className='native-catchup-toggle';
    const title=document.createElement('span');title.textContent=titles[kind];
    const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=rule.enabled;toggle.setAttribute('aria-label',titles[kind]);
    label.append(title,toggle);row.append(label);
    const fields=document.createElement('div');fields.className='native-catchup-fields'+(weekly?' has-day':'');
    const time=document.createElement('input');time.type='time';time.value=minutesToTimeInput(rule.minute);time.setAttribute('aria-label',`${titles[kind]} time`);
    const day=document.createElement('select');day.className='mini-select';day.setAttribute('aria-label','Weekly review day');
    if(weekly){for(const [i,name] of ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].entries()){const option=document.createElement('option');option.value=String(i);option.textContent=name;day.append(option);}day.value=String(rule.day);fields.append(day);}
    fields.append(time);row.append(fields);host.append(row);
    const save=async()=>{
      const minute=timeInputToMinutes(time.value);if(minute===null)return;
      toggle.disabled=true;
      try{
        if(toggle.checked && (await window.TingsNative.notifications.requestPermissions()).display!=='granted'){toggle.checked=false;showToast('Allow notifications to use this reminder.');return;}
        const prefs=nativeReminderPreferences();prefs[kind]={enabled:toggle.checked,minute,day:weekly?Number(day.value):0};localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));await reconcileNativeQuiet();queueNativeBackgroundSnapshot();
      }catch(error){showToast(error.message);}finally{toggle.disabled=false;}
    };
    toggle.addEventListener('change',save);time.addEventListener('change',save);day.addEventListener('change',save);
  }
  return host;
}
async function nativeConsumeCatchupRoute(){
  const api=window.TingsNative?.quiet;if(!api?.consumeRoute)return;
  try{
    const {route}=await api.consumeRoute();if(!['daily','weekly'].includes(route))return;
    for(const sheet of document.querySelectorAll('.sheet-wrap.open'))closeSheet(sheet.id);
    closeSearch();window.scrollTo({top:0,behavior:'instant'});
    if(route==='weekly'){overviewMonthOffset=0;overviewRecentOffset=0;if(typeof clearSharedFilters==='function')clearSharedFilters();else clearOverviewFilters();overviewRangeFilter='recent';overviewListPane='plan';renderOverview();if(typeof syncSharedFilterSurfaces==='function')syncSharedFilterSurfaces('calendar');openSheet('overview-sheet');}
    else render();
  }catch(error){console.warn('Catchup navigation failed',error);}
}
window.addEventListener('tings-catchup-route',()=>void nativeConsumeCatchupRoute());
window.addEventListener('focus',()=>{void reconcileNativeQuiet();void nativeConsumeCatchupRoute();});
