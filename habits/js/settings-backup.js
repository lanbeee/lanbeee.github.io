// HANDLER: write a text file through the Android share/Downloads path when
// present, otherwise trigger a browser download. WebView `<a download>` is a
// no-op, which is why export used to toast success with no file.
async function downloadOrShareTextFile(filename,text,mimeType,successMessage){
  const mime = mimeType || 'application/json';
  const name = filename || 'tings-export.txt';
  if(window.TingsNative?.files?.shareTextFile){
    try{
      const result = await window.TingsNative.files.shareTextFile({filename:name,text,mimeType:mime});
      // iOS answers after the share sheet closes; `completed` is false when the
      // user dismissed it, so nothing was saved.
      if(result && result.completed === false)return {native:true,cancelled:true};
      const saved = result && result.downloads;
      const msg = saved ? `saved to Downloads as ${saved}` : (result && result.completed ? (successMessage || 'file exported') : 'pick where to save');
      if(typeof showToast === 'function')showToast(msg,5000);
      return {native:true,downloads:saved || '',completed:Boolean(result && result.completed)};
    }catch(error){
      if(typeof showToast === 'function')showToast((error && error.message) || 'could not save file',5000);
      return {native:true,error:true};
    }
  }
  const blob = new Blob([text],{type:`${mime};charset=utf-8`});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  if(typeof showToast === 'function')showToast(successMessage || 'file exported');
  return {native:false};
}

// HANDLER: export all habits + settings as a downloadable JSON file. This is
// the only backup mechanism — everything otherwise lives only in this browser.
async function exportBackupFile(){
  const backup = buildBackup();
  const json = JSON.stringify(backup,null,2);
  const filename = `tings-backup-${todayIso()}.json`;
  const status = $('backup-status');
  if(status)status.textContent = 'Exporting backup…';
  const result = await downloadOrShareTextFile(filename,json,'application/json','backup exported');
  if(status){
    if(result && result.error)status.textContent = 'Backup could not be saved.';
    else if(result && result.downloads)status.textContent = `Backup saved to Downloads as ${result.downloads}.`;
    else if(result && result.cancelled)status.textContent = 'Backup not saved.';
    else if(result && result.native && !result.completed)status.textContent = 'Backup ready — pick an app or Files to save it.';
    else status.textContent = 'Backup exported.';
  }
}

// HYBRID: read a chosen backup file, validate it, and stage it behind a
// confirmation (importing replaces everything currently on this device).
let pendingImportPayload = null;
function handleBackupFileChosen(file){
  if(!file)return;
  const status = $('backup-status');
  if(status)status.textContent = '';
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseBackup(reader.result);
    if(!parsed.ok){
      pendingImportPayload = null;
      if(status)status.textContent = parsed.reason;
      return;
    }
    pendingImportPayload = reader.result;
    const summary = $('backup-import-summary');
    const keepPhone=$('backup-keep-phone-calendar');
    const today=dayStart(Date.now());
    const phoneCopies=parsed.habits.filter(h=>isPhoneCalendarSnapshotRow(h,today)).length;
    keepPhone.checked=false;
    keepPhone.parentElement.hidden=!phoneCopies;
    const updateSummary=()=>{
      if(!summary)return;
      const current = load().length;
      const count=parsed.habits.length-(keepPhone.checked ? 0 : phoneCopies);
      summary.textContent = `Replace ${current} habit${current === 1 ? '' : 's'} currently on this device with ${count} from this file? This cannot be undone — export a backup first if you are not sure.`;
    };
    keepPhone.onchange=updateSummary;
    updateSummary();
    const confirmBox = $('backup-import-confirm');
    const keepHides=$('backup-keep-calendar-hides');
    keepHides.checked=false;
    keepHides.parentElement.hidden=!normalizeCalendarIgnores(parsed.settings?.calendarIgnores).some(r=>r.scope!=='item');
    if(confirmBox)confirmBox.hidden = false;
  };
  reader.onerror = () => {
    pendingImportPayload = null;
    if(status)status.textContent = 'Could not read that file.';
  };
  reader.readAsText(file);
}

// HANDLER: confirm the staged import and replace local data.
function confirmBackupImport(){
  if(!pendingImportPayload)return;
  const result = restoreBackup(pendingImportPayload,{
    keepCalendarHides:$('backup-keep-calendar-hides').checked,
    keepPhoneCalendarCopies:$('backup-keep-phone-calendar').checked
  });
  pendingImportPayload = null;
  const confirmBox = $('backup-import-confirm');
  if(confirmBox)confirmBox.hidden = true;
  const fileInput = $('backup-file-input');
  if(fileInput)fileInput.value = '';
  const status = $('backup-status');
  if(result.ok){
    syncSettingsControls();
    if(typeof render === 'function')render();
    if(status)status.textContent = `Imported ${result.count} habit${result.count === 1 ? '' : 's'}.`;
    if(typeof showToast === 'function')showToast('backup imported');
    if(typeof refreshDeviceCalendars==='function')void refreshDeviceCalendars();
    if(typeof refreshWeatherForecast==='function')void refreshWeatherForecast();
  }else if(status){
    status.textContent = result.reason;
  }
}

// HANDLER: cancel a staged import without changing anything.
function cancelBackupImport(){
  pendingImportPayload = null;
  const fileInput = $('backup-file-input');
  if(fileInput)fileInput.value = '';
  const confirmBox = $('backup-import-confirm');
  if(confirmBox)confirmBox.hidden = true;
}

// ── Calendar file import (PDF + ICS) ──
let pendingCalendarEvents = null;
let calendarFileReadVersion = 0;
// Selected event keys. Ended events start unchecked; users can override this.
let pendingCalendarSelection = null;

function calendarPdfSelectionKey(ev, index){
  const id = ev && ev.id;
  return (id != null && id !== '') ? `id:${id}` : `idx:${index}`;
}

function clearCalendarPdfPreview({keepStatus = true} = {}){
  calendarFileReadVersion++;
  pendingCalendarEvents = null;
  pendingCalendarSelection = null;
  const preview = $('calendar-pdf-preview');
  if(preview){ preview.hidden = true; preview.innerHTML = ''; }
  const actions = $('calendar-pdf-actions');
  if(actions)actions.hidden = true;
  const fileInput = $('calendar-pdf-input');
  if(fileInput)fileInput.value = '';
  if(!keepStatus){
    const status = $('calendar-pdf-status');
    if(status)status.textContent = '';
  }
}

function formatCalendarEventPreview(ev, allDayMode, index){
  const mode = typeof normalizeCalendarAllDayMode === 'function'
    ? normalizeCalendarAllDayMode(allDayMode)
    : (allDayMode === 'tasks' ? 'tasks' : 'skip');
  const allDay = Boolean(ev && ev.isAllDay);
  const start = Number(ev.start);
  const end = Number(ev.end);
  let when = '';
  if(allDay){
    when = `${new Date(start).toLocaleDateString()} · ${mode === 'skip' ? 'all day · skipped' : 'all day · dated task'}`;
  }else{
    when = (typeof scheduledWhenLabel === 'function' && Number.isFinite(start))
      ? scheduledWhenLabel(start)
      : (Number.isFinite(start) ? new Date(start).toLocaleString() : '');
    const mins = Number.isFinite(end - start) ? Math.round((end - start) / 60000) : 0;
    if(mins)when += ` · ${mins}m`;
  }
  const key = calendarPdfSelectionKey(ev, index);
  const checked = !pendingCalendarSelection || pendingCalendarSelection.has(key);
  return `<li class="calendar-pdf-row${checked ? '' : ' calendar-pdf-deselected'}">
    <label class="calendar-pdf-item">
      <input type="checkbox" data-calendar-select="${escapeHtml(key)}"${checked ? ' checked' : ''} />
      <span class="calendar-pdf-item-body"><strong>${escapeHtml(ev.subject || 'untitled')}</strong><span>${escapeHtml(when)}</span></span>
    </label>
  </li>`;
}

function currentCalendarAllDayMode(){
  return typeof normalizeCalendarAllDayMode === 'function'
    ? normalizeCalendarAllDayMode((sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {})).calendarAllDayMode)
    : 'skip';
}

function calendarPdfSelectionSummary(mode){
  if(!pendingCalendarEvents || !pendingCalendarSelection)return '';
  const selected = pendingCalendarEvents.filter((ev,i)=>pendingCalendarSelection.has(calendarPdfSelectionKey(ev,i)));
  const timed = selected.filter(e=>!e.isAllDay).length;
  const allDay = selected.length - timed;
  let s = `${selected.length} of ${pendingCalendarEvents.length} selected`;
  if(timed)s += ` · ${timed} timed`;
  if(allDay)s += ` · ${allDay} all-day (${mode === 'skip' ? 'will skip' : 'will import'})`;
  return s;
}

function refreshCalendarPdfSelectionUI(){
  const preview = $('calendar-pdf-preview');
  if(!preview || !pendingCalendarEvents || !pendingCalendarSelection)return;
  preview.querySelectorAll('li.calendar-pdf-row').forEach(li=>{
    const input = li.querySelector('input[data-calendar-select]');
    const key = input && input.dataset.calendarSelect;
    const on = !!key && pendingCalendarSelection.has(key);
    if(input)input.checked = on;
    li.classList.toggle('calendar-pdf-deselected', !on);
  });
  const hint = preview.querySelector('.calendar-pdf-summary');
  if(hint)hint.textContent = calendarPdfSelectionSummary(currentCalendarAllDayMode());
}

function onCalendarPdfSelectChange(e){
  const input = e.target;
  if(!input || !input.dataset || !input.dataset.calendarSelect)return;
  const key = input.dataset.calendarSelect;
  if(input.checked)pendingCalendarSelection.add(key);
  else pendingCalendarSelection.delete(key);
  refreshCalendarPdfSelectionUI();
}

function onCalendarPdfSelectAll(){
  if(!pendingCalendarEvents)return;
  pendingCalendarSelection = new Set(pendingCalendarEvents.map((ev,i)=>calendarPdfSelectionKey(ev,i)));
  refreshCalendarPdfSelectionUI();
}

function onCalendarPdfSelectNone(){
  if(!pendingCalendarEvents)return;
  pendingCalendarSelection = new Set();
  refreshCalendarPdfSelectionUI();
}

function renderCalendarImportControls(items = load()){
  const settings = sortSettings || loadSortSettings();
  if(typeof renderCalendarDuplicateReview === 'function')renderCalendarDuplicateReview(items,settings);
  // Keep a user's chosen range while settings re-render.
  try{calendarIcsDateRange();}catch(_){}
  const select = $('calendar-credit-habit');
  if(!select)return;
  const selected = settings.calendarCreditHabitId || '';
  // Keepup/reduce with a duration — not only already-breakable — so Work shows
  // up even if the breakable toggle was never flipped on.
  const habits = items.filter(h=>h && (h.type === 'keepup' || h.type === 'reduce')
    && !isEventItem(h) && Number(h.durationMinutes) > 0);
  const options = [`<option value="">none</option>`].concat(
    habits.map(h=>{
      const label = `${h.emoji ? `${h.emoji} ` : ''}${h.name || 'untitled'}${h.breakable ? '' : ' (can split across sessions)'}`;
      return `<option value="${escapeHtml(h.hid)}"${h.hid === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    })
  );
  select.innerHTML = options.join('');
  const hint = $('calendar-credit-hint');
  if(hint){
    hint.hidden = habits.length > 0;
    hint.textContent = habits.length ? '' : 'Needs a build or limit habit with daily hours.';
  }
  const allDaySelect = $('calendar-allday-mode');
  if(allDaySelect){
    const mode = normalizeCalendarAllDayMode(settings.calendarAllDayMode);
    allDaySelect.value = mode;
  }
  const imported = items.filter(h=>h && (h.source === 'pdf' || h.source === 'ics')).length;
  const status = $('calendar-pdf-status');
  if(status && !pendingCalendarEvents){
    status.textContent = imported
      ? `${imported} imported file meeting${imported === 1 ? '' : 's'} on this device.`
      : '';
  }
  if(pendingCalendarEvents)showCalendarPdfPreview(pendingCalendarEvents);
}

function showCalendarPdfPreview(events){
  pendingCalendarEvents = events || [];
  if(!pendingCalendarSelection){
    // Keep ended meetings and distant PDF rows visible for explicit selection.
    // ICS already expands only the chosen range (90 days by default).
    const now = Date.now(), until = new Date(dayStart(now));
    until.setDate(until.getDate()+CALENDAR_IMPORT_DEFAULT_DAYS+1);
    pendingCalendarSelection = new Set(pendingCalendarEvents.flatMap((ev,i)=>
      Number(ev.end) > now && (ev.source === 'ics' || Number(ev.start) < until.getTime())
        ? [calendarPdfSelectionKey(ev,i)] : []));
  }
  const settings = sortSettings || loadSortSettings();
  const mode = normalizeCalendarAllDayMode(settings.calendarAllDayMode);
  const preview = $('calendar-pdf-preview');
  const actions = $('calendar-pdf-actions');
  const status = $('calendar-pdf-status');
  if(preview){
    preview.hidden = false;
    preview.innerHTML = `<p class="field-hint calendar-pdf-summary">${escapeHtml(calendarPdfSelectionSummary(mode))}</p>
      <div class="calendar-pdf-toolbar">
        <button type="button" class="calendar-pdf-select-all" data-calendar-select-all>select all</button>
        <button type="button" class="calendar-pdf-select-none" data-calendar-select-none>none</button>
      </div>
      <ul class="calendar-pdf-list">${pendingCalendarEvents.map((ev,i)=>formatCalendarEventPreview(ev, mode, i)).join('')}</ul>`;
  }
  if(actions)actions.hidden = false;
  if(status)status.textContent = '';
}

async function handleCalendarPdfChosen(file){
  const status = $('calendar-pdf-status');
  if(!file){
    if(status)status.textContent = 'No file selected.';
    return;
  }
  clearCalendarPdfPreview();
  const version = calendarFileReadVersion;
  const ics = /\.ics$/i.test(file.name || '') || /^text\/calendar(?:;|$)/i.test(file.type || '');
  if(status)status.textContent = ics ? 'Reading ICS…' : 'Reading PDF…';
  try{
    if(!ics && !/\.pdf$/i.test(file.name || '') && file.type !== 'application/pdf'){
      throw new Error('Choose an .ics or .pdf file. For a Google export ZIP, extract it and choose the .ics file inside.');
    }
    const {events} = ics ? await parseCalendarIcsFile(file,calendarIcsDateRange()) : await parseCalendarPdfFile(file);
    if(version !== calendarFileReadVersion)return;
    pendingCalendarSelection = null;
    showCalendarPdfPreview(events);
    if(typeof showToast === 'function')showToast(`${events.length} event${events.length === 1 ? '' : 's'} ready`);
  }catch(err){
    if(version !== calendarFileReadVersion)return;
    clearCalendarPdfPreview({keepStatus:true});
    const msg = (err && err.message) || 'Could not read that calendar file.';
    if(status)status.textContent = msg;
    if(typeof showToast === 'function')showToast(msg);
  }
}

function confirmCalendarPdfImport(){
  if(!pendingCalendarEvents || !pendingCalendarEvents.length)return;
  const selected = pendingCalendarEvents.filter((ev,i)=>{
    return !pendingCalendarSelection || pendingCalendarSelection.has(calendarPdfSelectionKey(ev,i));
  });
  if(!selected.length){
    const status = $('calendar-pdf-status');
    if(status)status.textContent = 'Select at least one meeting to import.';
    return;
  }
  const select = $('calendar-credit-habit');
  const allDaySelect = $('calendar-allday-mode');
  const creditHabitId = select && select.value ? select.value : null;
  const allDayMode = normalizeCalendarAllDayMode(allDaySelect && allDaySelect.value);
  const settings = loadSortSettings();
  saveSortSettings({
    ...settings,
    calendarCreditHabitId:creditHabitId || null,
    calendarAllDayMode:allDayMode
  });
  sortSettings = loadSortSettings();
  let result;
  try{result = applyCalendarImport(selected, {
    source:selected[0].source || 'pdf',
    creditHabitId,
    allDayMode
  });}catch(error){
    const status = $('calendar-pdf-status');
    if(status)status.textContent = error.message || 'Could not save calendar import.';
    return;
  }
  clearCalendarPdfPreview({keepStatus:true});
  if(typeof sweepAutoDoneTasks === 'function')sweepAutoDoneTasks();
  renderCalendarImportControls();
  if(typeof render === 'function')render();
  const status = $('calendar-pdf-status');
  const parts = [];
  if(result.added)parts.push(`added ${result.added}`);
  if(result.updated)parts.push(`updated ${result.updated}`);
  if(result.skippedAllDay)parts.push(`skipped ${result.skippedAllDay} all-day`);
  else if(result.skipped)parts.push(`skipped ${result.skipped}`);
  if(result.removedAllDay)parts.push(`cleared ${result.removedAllDay} all-day`);
  if(result.creditedMinutes && result.creditHabitName){
    const hrs = (result.creditedMinutes / 60);
    const hrsLabel = Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
    parts.push(`counted ${hrsLabel} toward ${result.creditHabitName}`);
  }
  if(status)status.textContent = parts.length ? parts.join(' · ') : 'Nothing to import.';
  if(typeof showToast === 'function')showToast(parts.length ? `imported · ${parts[0]}` : 'imported');
}

function cancelCalendarPdfImport(){
  clearCalendarPdfPreview({keepStatus:false});
  renderCalendarImportControls();
}

function clearImportedCalendarMeetings(source = 'pdf'){
  const label = source.toUpperCase();
  const result = clearCalendarImport(source);
  clearCalendarPdfPreview({keepStatus:true});
  const status = $('calendar-pdf-status');
  if(status)status.textContent = result.removed
    ? `Removed ${result.removed} ${label} meeting${result.removed === 1 ? '' : 's'}.`
    : `No ${label} meetings to remove.`;
  if(typeof showToast === 'function')showToast(result.removed ? `${label} meetings removed` : 'nothing to clear');
  renderCalendarImportControls();
  if(typeof render === 'function')render();
}

function onCalendarCreditHabitChange(){
  const select = $('calendar-credit-habit');
  if(!select)return;
  const settings = loadSortSettings();
  saveSortSettings({...settings, calendarCreditHabitId:select.value || null});
  sortSettings = loadSortSettings();
  const data=load();rebuildCalendarCredits(data,sortSettings.calendarCreditHabitId);save(data);
  if(typeof refreshOpenViews==='function')refreshOpenViews();
}

function onCalendarAllDayModeChange(){
  const select = $('calendar-allday-mode');
  if(!select)return;
  const settings = loadSortSettings();
  saveSortSettings({...settings, calendarAllDayMode:normalizeCalendarAllDayMode(select.value)});
  sortSettings = loadSortSettings();
  if(pendingCalendarEvents)showCalendarPdfPreview(pendingCalendarEvents);
  if(typeof refreshDeviceCalendars==='function')void refreshDeviceCalendars();
}
