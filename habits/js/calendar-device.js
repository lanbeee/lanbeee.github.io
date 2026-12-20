// The phone supplies complete, read-only snapshots. This merge also runs in the
// background planner's private mirror; it never needs OAuth or a Tings server.
const DEVICE_CALENDARS_KEY = 'tings_device_calendars_v1';
function deviceCalendarPreferences({ensureSourceId=false}={}){
  try{
    const p = JSON.parse(localStorage.getItem(DEVICE_CALENDARS_KEY) || '{}');
    // The provider's numeric ids are local to one Android installation.
    // Keep this namespace with the local connection, never in clone settings.
    if(ensureSourceId && p.enabled === true && !/^[0-9a-f]{16}$/.test(p.sourceId || '')){
      p.sourceId=Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>b.toString(16).padStart(2,'0')).join('');
      localStorage.setItem(DEVICE_CALENDARS_KEY,JSON.stringify(p));
    }
    return {adoptLegacy:typeof replicaEnrollmentActive==='function' ? !replicaEnrollmentActive() : p.adoptLegacy !== false,sourceId:/^[0-9a-f]{16}$/.test(p.sourceId || '') ? p.sourceId : '',enabled:p.enabled === true,calendarIds:Array.isArray(p.calendarIds)
      ? [...new Set(p.calendarIds.filter(id=>typeof id === 'string' && id.length > 0 && id.length <= 256))] : [],updatedAt:Number(p.updatedAt) || 0};
  }catch{return {enabled:false,calendarIds:[],updatedAt:0,sourceId:'',adoptLegacy:false};}
}
function deviceCalendarHabitId(externalId,sourceId){
  if(!sourceId)return externalId;
  let a=2166136261,b=5381;
  for(const c of externalId){a=Math.imul(a^c.charCodeAt(0),16777619);b=Math.imul(b,33)^c.charCodeAt(0);}
  return `device:${sourceId}:${(a>>>0).toString(16).padStart(8,'0')}${(b>>>0).toString(16).padStart(8,'0')}`;
}
function isDeviceCalendarTask(h){return h?.source === 'device';}
// Preferences are separate from provider-owned event fields and outlive the
// rolling import window. A series key is supplied by Android, never by title.
const DEVICE_CALENDAR_STYLES_KEY='tings_device_calendar_styles_v1';
function deviceCalendarStyles(){
  try{const value=JSON.parse(localStorage.getItem(DEVICE_CALENDAR_STYLES_KEY)||'{}');return value && typeof value==='object' && !Array.isArray(value) ? value : {};}catch{return {};}
}
function deviceCalendarSeriesKey(h){return h?.calendarSeriesId ? `series:${h.calendarSeriesId}` : '';}
function deviceCalendarStyle(h,styles=deviceCalendarStyles()){
  return {...styles[deviceCalendarSeriesKey(h)],...styles[h.externalId]};
}
function applyDeviceCalendarStyle(h,styles){
  const style=deviceCalendarStyle(h,styles);
  h.emoji=typeof style.emoji==='string' ? cleanMark(style.emoji) : '';
  h.emojiBgColor=normalizeEmojiBgColor(style.emojiBgColor);
}
function saveDeviceCalendarStyle(h,scope,patch){
  const styles=deviceCalendarStyles(),key=scope==='series' ? deviceCalendarSeriesKey(h) : h.externalId;
  if(!key)return;
  if(patch===null)delete styles[key];else styles[key]={...styles[key],...patch};
  localStorage.setItem(DEVICE_CALENDAR_STYLES_KEY,JSON.stringify(styles));
  const data=load();for(const item of data)if(isDeviceCalendarTask(item))applyDeviceCalendarStyle(item,styles);
  save(data);
  const scopeOpen=document.getElementById('detail-calendar-personalization')?.querySelector('select')?.value;
  if(typeof refreshOpenViews==='function')refreshOpenViews();
  const panel=document.getElementById('detail-calendar-personalization');
  if(panel && scopeOpen){const select=panel.querySelector('select');select.value=scope;select.dispatchEvent(new Event('change'));}
  showToast('icon saved');
  if(typeof queueNativeBackgroundSnapshot==='function')queueNativeBackgroundSnapshot();
}
// Reuse the detail sheet's icon picker and Save action for local preferences.
function renderDeviceCalendarPersonalization(h){
  document.getElementById('detail-calendar-personalization')?.remove();
  if(!isDeviceCalendarTask(h))return;
  const box=document.createElement('div');box.id='detail-calendar-personalization';box.className='appointment-editor';
  const label=document.createElement('label');label.className='planning-field';label.textContent='edit icon for';
  const scope=document.createElement('select');scope.className='settings-select';scope.setAttribute('aria-label','edit icon for');
  for(const [value,text] of (h.calendarSeriesId ? [['series','all dates'],['occurrence','this date']] : [['occurrence','this date']])){
    const option=document.createElement('option');option.value=value;option.textContent=text;scope.append(option);
  }
  scope.value=h.calendarSeriesId && !deviceCalendarStyles()[h.externalId] ? 'series' : 'occurrence';
  label.append(scope);label.hidden=!h.calendarSeriesId;box.append(label);
  const reset=document.createElement('button');reset.type='button';reset.className='mini-text-btn';reset.textContent='use the usual icon for this date';box.append(reset);
  const paint=()=>{
    const styles=deviceCalendarStyles(),style=scope.value==='series' ? styles[deviceCalendarSeriesKey(h)]||{} : deviceCalendarStyle(h,styles);
    $('detail-emoji').value=style.emoji||'';renderEmojiBgSwatches('detail-emoji-bg',style.emojiBgColor||'');
    reset.hidden=scope.value!=='occurrence' || !h.calendarSeriesId || !styles[h.externalId];
    setDetailDirty(false);
  };
  scope.addEventListener('change',paint);
  reset.addEventListener('click',()=>{saveDeviceCalendarStyle(h,'occurrence',null);refreshDetailView();});
  $('detail-appearance-disclosure').before(box);paint();
  $('detail-appearance-disclosure').open=true;
}
function deviceCalendarDetailDirty(h){
  const scope=$('detail-calendar-personalization')?.querySelector('select')?.value;
  if(!scope)return false;
  const styles=deviceCalendarStyles(),style=scope==='series' ? styles[deviceCalendarSeriesKey(h)]||{} : deviceCalendarStyle(h,styles);
  return cleanMark($('detail-emoji').value)!==(style.emoji||'') || selectedEmojiBgColor('detail-emoji-bg')!==normalizeEmojiBgColor(style.emojiBgColor);
}
function saveDeviceCalendarDetail(h){
  const scope=$('detail-calendar-personalization')?.querySelector('select')?.value;
  if(!scope)return;
  saveDeviceCalendarStyle(h,scope,{emoji:cleanMark($('detail-emoji').value),emojiBgColor:selectedEmojiBgColor('detail-emoji-bg')});
  refreshDetailView();render();
}
function syncDeviceCalendarDetail(h){
  const synced=isDeviceCalendarTask(h),sheet=getSheetInner('detail-sheet');
  for(const nav of ['schedule','identity'])sheet.querySelector(`[data-detail-nav="${nav}"]`).inert=false;
  sheet.querySelector('[data-detail-nav="schedule"]').hidden=synced;
  sheet.querySelector('[data-detail-nav="identity"]').hidden=false;
  sheet.querySelector('[data-detail-nav="availability"]').hidden=synced || isEventItem(h);
  for(const id of ['detail-name','detail-habit-message'])$(id).disabled=synced;
  $('detail-delete').disabled=false;$('detail-mark-edit-emoji').disabled=false;
  let hint=$('detail-device-calendar-hint');
  if(!hint){hint=document.createElement('p');hint.id='detail-device-calendar-hint';hint.className='field-hint';sheet.querySelector('.detail-page-nav').before(hint);}
  hint.textContent='Title, time and links come from your phone calendar. Your icon and reminders are saved here.';
  hint.hidden=!synced;
  renderDeviceCalendarPersonalization(h);
}
function reconcileDeviceCalendarSnapshot(data,snapshot,options={}){
  const ids = options.calendarIds || snapshot?.calendarIds;
  if(!snapshot || snapshot.complete !== true || !Array.isArray(snapshot.events) || !Array.isArray(snapshot.calendarIds)
    || !Array.isArray(ids) || !Number.isFinite(snapshot.from) || !Number.isFinite(snapshot.to) || snapshot.to <= snapshot.from
    || ids.length !== snapshot.calendarIds.length || ids.some(id=>!snapshot.calendarIds.includes(id))){
    throw new Error('Calendar refresh was incomplete. Existing meetings were kept.');
  }
  const sourceId=options.sourceId ?? deviceCalendarPreferences().sourceId;
  const adoptLegacy=options.adoptLegacy ?? deviceCalendarPreferences().adoptLegacy;
  const owns=h=>isDeviceCalendarTask(h) && (!sourceId ? !h.calendarDeviceId
    : h.calendarDeviceId===sourceId || (!h.calendarDeviceId && adoptLegacy));
  const now = options.now ?? Date.now(), selected = new Set(ids), seen = new Map(), imported = new Set();
  const before = JSON.stringify(data), next = data.map(h=>({...h,logs:[...(h.logs || [])]}));
  const byExternal = new Map(next.filter(owns).map(h=>[h.externalId,h]));
  const restoredRows=adoptLegacy ? Storage.read(RESTORED_DEVICE_CALENDAR_KEY) : null;
  const restoredIds=new Set(Array.isArray(restoredRows) ? restoredRows : []),restoredByExternal=new Map();
  for(const h of next){
    if(!isDeviceCalendarTask(h) || owns(h) || !restoredIds.has(h.hid))continue;
    if(!restoredByExternal.has(h.externalId))restoredByExternal.set(h.externalId,[]);
    restoredByExternal.get(h.externalId).push(h);
  }
  let added=0,updated=0,removed=0,skippedAllDay=0;
  for(const ev of snapshot.events){
    if(!ev || typeof ev.id !== 'string' || !ev.id.startsWith('device:') || !selected.has(ev.calendarId)
      || !Number.isFinite(ev.start) || !Number.isFinite(ev.end) || ev.end <= ev.start
      || ev.end <= snapshot.from || ev.start >= snapshot.to){
      throw new Error('Calendar refresh contained invalid meetings. Existing meetings were kept.');
    }
    const signature=JSON.stringify([ev.calendarId,ev.subject,ev.start,ev.end,Boolean(ev.isAllDay),ev.seriesId,ev.joinUrl]);
    if(seen.has(ev.id)){
      if(seen.get(ev.id)!==signature)throw new Error('Calendar refresh returned conflicting copies. Existing meetings were kept.');
      continue;
    }
    seen.set(ev.id,signature);
    if(ev.isAllDay && options.allDayMode !== 'tasks'){skippedAllDay++;continue;}
    imported.add(ev.id);
    const mapped=mapEventToTask(ev,'device');
    Object.assign(mapped,{calendarDeviceId:sourceId || null,calendarId:ev.calendarId,calendarStart:ev.start,calendarEnd:ev.end,
      calendarSeriesId:typeof ev.seriesId==='string' && ev.seriesId.startsWith(`device:${ev.calendarId}:`) ? ev.seriesId : null,
      links:typeof ev.joinUrl==='string' && /^https:\/\//i.test(ev.joinUrl) ? normalizeLinks([{kind:'link',value:ev.joinUrl}]) : [],
      showOnSharedDisplay:false,allowSharedDisplayCompletion:false});
    applyDeviceCalendarStyle(mapped,options.styles);
    const restored=(restoredByExternal.get(ev.id) || []).filter(h=>h.calendarId===ev.calendarId &&
      h.calendarStart===ev.start && h.calendarEnd===ev.end && h.name===mapped.name && h.eventTime===mapped.eventTime);
    const existing=byExternal.get(ev.id) || (restored.length===1 ? restored[0] : null);
    if(!existing){
      // The foreground and private background mirror must produce the same id.
      mapped.hid=deviceCalendarHabitId(ev.id,sourceId);
      next.push(normalize([mapped])[0]);added++;
    }else{
      const moved=existing.calendarStart !== ev.start || existing.calendarEnd !== ev.end;
      const changed=moved || existing.name !== mapped.name || existing.eventTime !== mapped.eventTime || JSON.stringify(existing.links)!==JSON.stringify(mapped.links) || existing.calendarSeriesId!==mapped.calendarSeriesId || existing.calendarDeviceId!==mapped.calendarDeviceId;
      const logs=moved && ev.end > now ? [] : existing.logs;
      Object.assign(existing,mapped,{hid:existing.hid,logs,importedAt:changed ? now : existing.importedAt});
      existing.lastLog=latestActualLog(logs);
      if(changed)updated++;
    }
  }
  const kept=next.filter(h=>{
    if(!owns(h))return true;
    const start=h.calendarStart ?? h.eventTime ?? h.dueDate;
    const end=h.calendarEnd ?? (start + (h.durationMinutes || 30)*60000);
    // Keep completed history and its work credit as the rolling window advances.
    if(end <= now)return true;
    const inWindow=start < snapshot.to && end > snapshot.from;
    const missing=!selected.has(h.calendarId) || (inWindow && !imported.has(h.externalId));
    const skippedAllDay=h.eventTime == null && options.allDayMode !== 'tasks';
    if(missing || skippedAllDay){removed++;return false;}
    return true;
  });
  rebuildCalendarCredits(kept,options.creditHabitId,{settings:options.settings,preserveBefore:snapshot.from});
  const normalized=normalize(kept);
  const byId=new Map(normalized.map(h=>[h.hid,h]));
  const hidden=normalized.filter(h=>owns(h) && imported.has(h.externalId) && isCalendarIgnored(h,options.settings,byId)).length;
  return {data:normalized,added,updated,removed,hidden,skippedAllDay,changed:before !== JSON.stringify(normalized)};
}
function applyDeviceCalendarSnapshot(snapshot,options={}){
  const settings=loadSortSettings();
  const result=reconcileDeviceCalendarSnapshot(load(),snapshot,{allDayMode:settings.calendarAllDayMode,
    creditHabitId:settings.calendarCreditHabitId,settings,...options});
  if(result.changed && !save(result.data))throw new Error('Could not save calendar refresh on this device.');
  return result;
}

let deviceCalendarRefresh=null,deviceCalendarRefreshAgain=false,deviceCalendarChoices=[];
function deviceCalendarStatus(message){const el=document.getElementById('calendar-device-status');if(el)el.textContent=message;}
function calendarAccessHelp(){
  const ios=window.TingsNative?.platform==='ios';
  const button=document.getElementById('calendar-device-settings');
  if(button)button.hidden=!ios;
  deviceCalendarStatus(ios ? 'Allow Tings to read Calendars in Settings. Choose Full Access if asked. Existing meetings were kept.' : 'Calendar access is off. Allow it in Android app settings to connect.');
}
function renderDeviceCalendarControls(){
  const host=document.getElementById('calendar-device-controls');
  if(!host || !window.TingsNative?.isNative || !window.TingsNative.calendars)return;
  if(window.TingsNative.platform==='ios'){
    host.closest('.settings-full-only')?.classList.remove('settings-full-only');
    const label=document.querySelector('#settings-calendar-head .settings-label');
    if(label)label.textContent='Calendars & phone sync';
  }
  if(!host.children.length)host.innerHTML=`${uiSettingsHelpHtml({id:'calendar-device-help',title:'phone calendar sync',body:'<p>Tings reads titles, times and available meeting links locally. Descriptions are scanned on the phone for supported meeting links and are not stored. Events update from your calendar and leave the agenda when they end. Outlook needs “Sync calendars” enabled in its account settings.</p><p>Refreshes on open and on calendar changes while open. '+(window.TingsNative?.platform === 'ios' ? 'While the app is closed, the agenda keeps its last calendar snapshot; closed-app refresh is not on iOS yet.' : 'For updates while closed, enable “refresh agenda while closed” under phone reminders and choose at least one reminder; Android may delay background updates.')+' Tings reminders start off. Your calendar app may also notify you.</p>'})}
              <p class="field-hint">${window.TingsNative.platform==='ios' ? 'Show the next two weeks from Apple Calendar. Choose Full Access when asked. Tings only reads your selected calendars.' : 'Meetings from calendars on this phone, for the next two weeks.'}</p>
              <button class="btn" id="calendar-device-settings" type="button" hidden>open Tings settings</button>
              <div class="btn-row">
                <button class="btn primary" id="calendar-device-choose" type="button">choose phone calendars</button>
                <button class="btn" id="calendar-device-refresh" type="button" hidden>refresh</button>
                <button class="btn" id="calendar-device-stop" type="button" hidden>stop</button>
              </div>
              <div id="calendar-device-picker" hidden>
                <div id="calendar-device-list"></div>
                <div class="btn-row">
                  <button class="btn primary" id="calendar-device-save" type="button">save calendars</button>
                  <button class="btn" id="calendar-device-cancel" type="button">cancel</button>
                </div>
              </div>
              <p class="field-hint" id="calendar-device-status" role="status" aria-live="polite"></p><p class="field-hint" id="calendar-device-changes"></p>`;
  host.hidden=false;
  const prefs=deviceCalendarPreferences({ensureSourceId:true});
  document.getElementById('calendar-device-refresh').hidden=!prefs.enabled;
  document.getElementById('calendar-device-stop').hidden=!prefs.enabled;
  if(!deviceCalendarRefresh)deviceCalendarStatus(prefs.enabled
    ? `${prefs.calendarIds.length} calendar${prefs.calendarIds.length===1?'':'s'}${prefs.updatedAt ? ' · updated '+new Date(prefs.updatedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) : ''}`
    : 'Choose which calendars to show in Tings.');
}
async function refreshDeviceCalendars(){
  const api=window.TingsNative?.calendars,prefs=deviceCalendarPreferences({ensureSourceId:true});
  if(!api || !prefs.enabled || !prefs.calendarIds.length)return;
  if(deviceCalendarRefresh){deviceCalendarRefreshAgain=true;return deviceCalendarRefresh;}
  const selection=JSON.stringify(prefs.calendarIds);
  deviceCalendarRefresh=(async()=>{
    deviceCalendarStatus('Refreshing calendars…');
    try{
      const snapshot=await api.read(prefs.calendarIds);
      document.getElementById('calendar-device-settings')?.setAttribute('hidden','');
      const current=deviceCalendarPreferences();
      if(!current.enabled || JSON.stringify(current.calendarIds)!==selection)return;
      const result=applyDeviceCalendarSnapshot(snapshot,{calendarIds:prefs.calendarIds,sourceId:prefs.sourceId});
      localStorage.setItem(DEVICE_CALENDARS_KEY,JSON.stringify({...current,updatedAt:Date.now()}));
      if(result.changed){
        if(typeof sweepAutoDoneTasks==='function')sweepAutoDoneTasks();
        if(typeof refreshOpenViews==='function')refreshOpenViews();
      }
      if(typeof queueNativeBackgroundSnapshot==='function')queueNativeBackgroundSnapshot();
      deviceCalendarStatus(`${prefs.calendarIds.length} calendar${prefs.calendarIds.length===1?'':'s'} · updated ${new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}`);
      const changes=document.getElementById('calendar-device-changes');
      if(changes){
        const notes=[];
        if(result.added || result.updated || result.removed)notes.push(`${result.added} new, ${result.updated} changed, ${result.removed} no longer on the calendar.`);
        if(result.hidden)notes.push(`${result.hidden} hidden in Tings. See Hidden from Tings below.`);
        if(result.skippedAllDay)notes.push(`${result.skippedAllDay} all-day events skipped. Use All-day events below to show them as tasks.`);
        changes.textContent=notes.join(' ');
      }
      renderIgnoredCalendarItems();renderCalendarDuplicateReview();
    }catch(error){if(error.code==='CALENDAR_ACCESS')calendarAccessHelp();else deviceCalendarStatus(error.message || 'Calendar refresh failed. Existing meetings were kept.');return {error:error.message || 'Calendar refresh failed'};}
    finally{deviceCalendarRefresh=null;}
  })();
  const refreshResult=await deviceCalendarRefresh;
  if(deviceCalendarRefreshAgain){deviceCalendarRefreshAgain=false;return refreshDeviceCalendars();}
  return refreshResult;
}
async function chooseDeviceCalendars(){
  const api=window.TingsNative?.calendars;if(!api)return;
  try{
    if(!(await api.requestAccess()).granted){calendarAccessHelp();return;}
    document.getElementById('calendar-device-settings').hidden=true;
    const result=await api.list();deviceCalendarChoices=result.calendars || [];
    const selected=new Set(deviceCalendarPreferences().calendarIds),list=document.getElementById('calendar-device-list');
    list.replaceChildren();
    for(const calendar of deviceCalendarChoices){
      const label=document.createElement('label');label.className='calendar-device-option';
      const input=document.createElement('input');input.type='checkbox';input.value=calendar.id;input.checked=selected.has(calendar.id);
      const body=document.createElement('span'),name=document.createElement('strong'),account=document.createElement('small');
      name.textContent=calendar.name || 'Calendar';account.textContent=calendar.account || '';
      body.append(name,account);label.append(input,body);list.append(label);
    }
    document.getElementById('calendar-device-picker').hidden=false;
    deviceCalendarStatus(deviceCalendarChoices.length ? 'Select calendars, then save.' : 'No phone calendars found. Enable calendar sync for your Google or Outlook account first.');
  }catch(error){if(error.code==='CALENDAR_ACCESS')calendarAccessHelp();else deviceCalendarStatus(error.message);}
}
function initDeviceCalendars(){
  if(!window.TingsNative?.isNative || !window.TingsNative.calendars)return;
  renderDeviceCalendarControls();
  document.getElementById('calendar-device-settings').addEventListener('click',async()=>{
    try{await window.TingsNative.calendars.openSettings();}
    catch(error){deviceCalendarStatus(error.message);}
  });
  document.getElementById('calendar-device-choose').addEventListener('click',()=>void chooseDeviceCalendars());
  document.getElementById('calendar-device-save').addEventListener('click',()=>{
    const calendarIds=[...document.querySelectorAll('#calendar-device-list input:checked')].map(el=>el.value);
    if(!calendarIds.length){deviceCalendarStatus('Choose at least one calendar, or use stop sync.');return;}
    localStorage.setItem(DEVICE_CALENDARS_KEY,JSON.stringify({...deviceCalendarPreferences(),enabled:true,calendarIds,updatedAt:0}));
    document.getElementById('calendar-device-picker').hidden=true;renderDeviceCalendarControls();void refreshDeviceCalendars();
  });
  document.getElementById('calendar-device-cancel').addEventListener('click',()=>{document.getElementById('calendar-device-picker').hidden=true;renderDeviceCalendarControls();});
  document.getElementById('calendar-device-refresh').addEventListener('click',()=>void refreshDeviceCalendars());
  document.getElementById('calendar-device-stop').addEventListener('click',()=>{
    if(!window.confirm('Stop phone calendar sync? Upcoming phone meetings leave Tings. Past meetings stay.'))return;
    const prefs=deviceCalendarPreferences();
    localStorage.setItem(DEVICE_CALENDARS_KEY,JSON.stringify({sourceId:prefs.sourceId,enabled:false,calendarIds:[],updatedAt:0}));
    const from=dayStart(Date.now()),to=new Date(new Date(from).setDate(new Date(from).getDate()+14)).getTime();
    applyDeviceCalendarSnapshot({complete:true,calendarIds:[],events:[],from,to},{calendarIds:[],sourceId:prefs.sourceId});
    $('calendar-device-changes').textContent='';renderDeviceCalendarControls();if(typeof refreshOpenViews==='function')refreshOpenViews();
    if(typeof queueNativeBackgroundSnapshot==='function')queueNativeBackgroundSnapshot();
  });
  window.TingsNative.calendars.onChange(()=>{if(!document.hidden)void refreshDeviceCalendars();}).catch(()=>{});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshDeviceCalendars();});
  setInterval(()=>{if(!document.hidden)void refreshDeviceCalendars();},5*60000);
  void refreshDeviceCalendars();
}
document.addEventListener('DOMContentLoaded',initDeviceCalendars);
