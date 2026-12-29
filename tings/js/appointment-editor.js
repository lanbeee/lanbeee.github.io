// Event controls over the existing item/agenda model.
let addAppointmentMode=false;
function appointmentWeekdayForIso(iso){
  const ts = iso ? new Date(`${iso}T12:00:00`).getTime() : NaN;
  return Number.isFinite(ts) ? new Date(ts).getDay() : new Date().getDay();
}
function setAppointmentWeekdayChips(host,weekdays){
  const list = Array.isArray(weekdays) && weekdays.length ? weekdays : [new Date().getDay()];
  host?.querySelectorAll('[data-appointment-day]').forEach(el=>{
    const on = list.includes(Number(el.dataset.appointmentDay));
    el.classList.toggle('on',on);
    el.setAttribute('aria-pressed',String(on));
  });
}
// PURE: a start the user can still make. New events begin at the next full hour
// (never before 9 AM), or 9 AM tomorrow once the evening is nearly over.
function defaultEventStart(startDate = '',now = Date.now()){
  const at = new Date(now);
  const nextHour = Math.max(540,(at.getHours() + 1) * 60);
  if(startDate && startDate !== todayIso())return {startDate,startTime:minutesToTimeInput(540)};
  if(startDate)return {startDate,startTime:minutesToTimeInput(Math.min(nextHour,1410))};
  if(nextHour > 1260){
    return {startDate:dateKey(dayStart(now) + 36 * 3600000),startTime:minutesToTimeInput(540)};
  }
  return {startDate:todayIso(),startTime:minutesToTimeInput(nextHour)};
}
function defaultAppointmentFields(){
  const {startDate,startTime} = defaultEventStart();
  return {repeat:'once',startDate,weekdays:[appointmentWeekdayForIso(startDate)],startMinute:timeInputToMinutes(startTime),until:''};
}
function appointmentFields(prefix,a=defaultAppointmentFields()){
  const timeHtml = prefix === 'add-appt'
    ? `<label class="planning-field">Starts at<input type="time" id="${prefix}-time" class="plan-time-input" value="${minutesToTimeInput(a.startMinute)}" required></label>`
    : `<div class="planning-field appointment-time-field"><span class="appointment-time-label">Starts at</span>${typeof uiTimeEndpointHtml === 'function'
      ? uiTimeEndpointHtml({field:'start',inputId:`${prefix}-time`,prefix:'event start',endpointLabel:'at',fixedClass:'plan-time-input'})
      : `<input type="time" id="${prefix}-time" class="plan-time-input" value="${minutesToTimeInput(a.startMinute)}" required>`}</div>`;
  return `<label class="planning-field">Repeats<select id="${prefix}-repeat" class="settings-select"><option value="once"${a.repeat==='once'?' selected':''}>once</option><option value="weekly"${a.repeat==='weekly'?' selected':''}>every week</option><option value="monthly"${a.repeat==='monthly'?' selected':''}>every month</option></select></label>
    <div id="${prefix}-monthly">${ordinalWeekdayEditor(a.ordinalWeekdays)}</div>
    <label class="planning-field">Starts<input type="date" id="${prefix}-date" class="plan-date-input" value="${a.startDate}" required></label>
    <div id="${prefix}-weekly"><span class="settings-sublabel">On these days</span><div class="schedule-chip-row" role="group" aria-label="Repeat weekdays">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((name,d)=>`<button type="button" class="schedule-chip${a.weekdays.includes(d)?' on':''}" data-appointment-day="${d}" aria-pressed="${a.weekdays.includes(d)}">${name}</button>`).join('')}</div>
    <label class="planning-field">Until<input type="date" id="${prefix}-until" class="plan-date-input" value="${a.until}" min="${a.startDate}"></label></div>
    ${timeHtml}`;
}
function eventPlaceOptionsHtml(selectedIds){
  const ids=selectedIds || [];
  return '<option value="">no place</option>' + selectableLocationsForDisplay(sortSettings.locations,ids).map(loc=>
    `<option value="${escapeHtml(loc.id)}"${ids.includes(loc.id) ? ' selected' : ''}>${escapeHtml(loc.name)}${loc.temporary ? ' (one-off)' : ''}</option>`
  ).join('');
}
function eventPlaceFieldHtml(prefix,selectedIds=[]){
  return `<label class="planning-field" id="${prefix}-place-row"><span>${prefix==='add-appt' ? 'Place' : 'place'} <small>(optional)</small></span><span class="appt-place-control"><select id="${prefix}-place" class="settings-select">${eventPlaceOptionsHtml(selectedIds)}</select><button type="button" class="mini-text-btn" id="${prefix}-add-place" title="add a new or one-off place">+ place</button></span></label>`;
}
function wireEventPlaceField(prefix,onCreated){
  $(`${prefix}-add-place`)?.addEventListener('click',()=>openLocationPicker({
    allowTemporary:true,
    temporary:true,
    onCreated:id=>{
      const select=$(`${prefix}-place`);
      if(!select)return;
      select.innerHTML=eventPlaceOptionsHtml([id]);
      select.value=id;
      onCreated?.(id);
    }
  }));
}
function addEventFieldsHtml(fields,placeId=''){
  return appointmentFields('add-appt',fields)+eventPlaceFieldHtml('add-appt',placeId ? [placeId] : [])+eventHelpHtml('add-event-help');
}
function wireAddEventFields(host){
  wireAppointmentFields(host,'add-appt');
  wireEventPlaceField('add-appt',id=>{if(locationById(id)?.temporary)addSessionTempLocationIds.push(id);});
}
function appointmentTimeEndpoint(prefix){
  return $(`${prefix}-time`)?.closest('.time-endpoint') || null;
}
function appointmentRuleFromEndpoint(prefix,fallbackMinute=540){
  const input=$(`${prefix}-time`);
  const endpoint=appointmentTimeEndpoint(prefix);
  const clockMin=timeInputToMinutes(input?.value);
  const safeFallback=Number.isInteger(fallbackMinute) && fallbackMinute>=0 && fallbackMinute<1440 ? fallbackMinute : 540;
  if(!endpoint || !endpoint.classList.contains('is-dynamic')){
    return {
      isDynamic:false,
      startMinute:clockMin,
      startAnchor:null,startOffsetMin:0,startDayOffset:0,
      startCombine:null,startAnchor2:null,startOffsetMin2:0,startFixedMin2:null,startDayOffset2:0,
      rawCombine:null,rawAnchor2:null,rawFixed2Value:''
    };
  }
  const anchor=typeof cleanPrayerAnchor === 'function' ? cleanPrayerAnchor(endpoint.querySelector('.time-anchor')?.value) : null;
  const offset=typeof readSignedOffset === 'function' ? readSignedOffset(endpoint.querySelector('.time-offset')) : 0;
  const dayOffset=endpoint.querySelector('.time-day-next')?.getAttribute('aria-pressed') === 'true' ? 1 : 0;
  const rawCombine=typeof cleanTimeCombine === 'function' ? cleanTimeCombine(endpoint.querySelector('.time-combine')?.value) : null;
  const rawAnchor2=typeof cleanBlockedAnchor2 === 'function' ? cleanBlockedAnchor2(endpoint.querySelector('.time-anchor2')?.value) : null;
  const rawFixed2Value=endpoint.querySelector('.time-fixed2')?.value || '';
  const fixedMin2=rawAnchor2 === 'fixed' ? timeInputToMinutes(rawFixed2Value) : null;
  const offset2=rawAnchor2 && rawAnchor2 !== 'fixed' && typeof readSignedOffset === 'function'
    ? readSignedOffset(endpoint.querySelector('.time-offset2')) : 0;
  const dayOffset2=rawAnchor2 && rawAnchor2 !== 'fixed'
    && endpoint.querySelector('.time-day-next2')?.getAttribute('aria-pressed') === 'true' ? 1 : 0;
  const validCombine=Boolean(rawCombine && rawAnchor2 && (rawAnchor2 !== 'fixed' || fixedMin2 != null));
  return {
    isDynamic:true,
    startMinute:clockMin != null ? clockMin : safeFallback,
    startAnchor:anchor,
    startOffsetMin:anchor ? offset : 0,
    startDayOffset:anchor ? dayOffset : 0,
    startCombine:validCombine ? rawCombine : null,
    startAnchor2:validCombine ? rawAnchor2 : null,
    startOffsetMin2:validCombine && rawAnchor2 !== 'fixed' ? offset2 : 0,
    startFixedMin2:validCombine && rawAnchor2 === 'fixed' ? fixedMin2 : null,
    startDayOffset2:validCombine && rawAnchor2 !== 'fixed' ? dayOffset2 : 0,
    rawCombine,rawAnchor2,rawFixed2Value
  };
}
function syncAppointmentExprControls(endpoint){
  if(!endpoint)return;
  const a1=endpoint.querySelector('.time-anchor')?.value || '';
  const day1=endpoint.querySelector('.time-day-next');
  if(day1)day1.hidden=!a1;
  const combine=typeof cleanTimeCombine === 'function' ? cleanTimeCombine(endpoint.querySelector('.time-combine')?.value) : null;
  const expr2=endpoint.querySelector('.time-expr2');
  if(expr2)expr2.hidden=!combine;
  const a2=endpoint.querySelector('.time-anchor2')?.value || '';
  const isFixed=a2 === 'fixed';
  const fixed2=endpoint.querySelector('.time-fixed2');
  if(fixed2)fixed2.hidden=!isFixed;
  const day2=endpoint.querySelector('.time-day-next2');
  if(day2)day2.hidden=!a2 || isFixed;
  if(expr2){
    expr2.querySelectorAll('.time-offset2, .time-offset-sign-btn, .time-offset-unit, .time-adjust-label').forEach(el=>{
      el.hidden=isFixed;
    });
  }
}
function refreshAppointmentTimeEndpoint(endpoint){
  const ep=endpoint || appointmentTimeEndpoint('detail-appt');
  if(!ep)return;
  syncAppointmentExprControls(ep);
  if(typeof syncTimeRuleSummary === 'function')syncTimeRuleSummary(ep);
  const node=ep.querySelector('.time-resolved');
  const city=ep.querySelector('.time-set-city');
  if(city)city.hidden=true;
  if(!ep.classList.contains('is-dynamic')){
    if(node){node.textContent='';node.dataset.dayLabel='';}
    if(typeof syncTimeRulePreviewVisibility === 'function')syncTimeRulePreviewVisibility(ep);
    return;
  }
  const rule=appointmentRuleFromEndpoint('detail-appt');
  if(!rule.startAnchor){
    if(node){node.textContent='';node.dataset.dayLabel='';}
    if(typeof syncTimeRulePreviewVisibility === 'function')syncTimeRulePreviewVisibility(ep);
    return;
  }
  const placeId=$('detail-appt-place')?.value || '';
  const draftHabit={locationIds:placeId ? [placeId] : [],appointment:{repeat:'once',startDate:todayIso(),weekdays:[],ordinalWeekdays:[],exceptions:{},...rule}};
  const settings=sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const loc=typeof habitPrayerLocation === 'function' ? habitPrayerLocation(draftHabit,settings) : null;
  if(!loc){
    if(node){node.textContent='Set your home city to calculate this time.';node.dataset.dayLabel='';}
    if(city)city.hidden=false;
    if(typeof syncTimeRulePreviewVisibility === 'function')syncTimeRulePreviewVisibility(ep);
    return;
  }
  const previewDay=($('detail-appt-scope')?.value === 'date' && $('detail-appt-occurrence')?.value)
    || $('detail-appt-date')?.value || todayIso();
  const resolved=typeof resolveAppointmentStartMinute === 'function'
    ? resolveAppointmentStartMinute(draftHabit,previewDay,{}) : null;
  if(!resolved){
    if(node){node.textContent='—';node.dataset.dayLabel='';}
  }else{
    // The computed start may differ from the anchor after offsets or comparisons.
    if(node){
      const date=new Date(previewDay+'T12:00:00');
      date.setDate(date.getDate()+Math.floor(resolved.minute/1440));
      node.dataset.dayLabel='';
      node.textContent=date.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' · '+formatTimeShort(((resolved.minute%1440)+1440)%1440);
    }
  }
  if(typeof syncTimeRulePreviewVisibility === 'function')syncTimeRulePreviewVisibility(ep);
}
function paintAppointmentTimeEndpoint(endpoint,rule,fallbackMinute=540){
  if(!endpoint)return;
  const fixedInput=endpoint.querySelector('.time-fixed');
  const dynWrap=endpoint.querySelector('.time-dynamic');
  const anchorSel=endpoint.querySelector('.time-anchor');
  const offsetInput=endpoint.querySelector('.time-offset');
  const dayBtn=endpoint.querySelector('.time-day-next');
  const combineSel=endpoint.querySelector('.time-combine');
  const anchor2Sel=endpoint.querySelector('.time-anchor2');
  const offset2Input=endpoint.querySelector('.time-offset2');
  const fixed2Input=endpoint.querySelector('.time-fixed2');
  const day2Btn=endpoint.querySelector('.time-day-next2');
  const anchor=typeof cleanPrayerAnchor === 'function' ? cleanPrayerAnchor(rule && rule.startAnchor) : null;
  const minute=Number.isInteger(rule?.startMinute) ? rule.startMinute : fallbackMinute;
  if(fixedInput)fixedInput.value=minutesToTimeInput(minute);
  if(anchor){
    endpoint.classList.add('is-dynamic');
    if(fixedInput){fixedInput.hidden=true;fixedInput.required=false;}
    if(dynWrap)dynWrap.hidden=false;
    if(anchorSel)anchorSel.value=anchor;
    if(offsetInput){
      const off=normalizePrayerOffset(rule.startOffsetMin);
      offsetInput.value=Math.abs(off) || '';
      if(typeof syncOffsetSign === 'function')syncOffsetSign(offsetInput,off);
    }
    if(dayBtn)dayBtn.setAttribute('aria-pressed',normalizeAnchorDayOffset(rule.startDayOffset)===1?'true':'false');
    const combine=cleanTimeCombine(rule.startCombine);
    if(combineSel)combineSel.value=combine || '';
    const a2=combine && typeof cleanBlockedAnchor2 === 'function' ? cleanBlockedAnchor2(rule.startAnchor2) : '';
    if(anchor2Sel)anchor2Sel.value=a2 || '';
    if(offset2Input){
      const off2=normalizePrayerOffset(rule.startOffsetMin2);
      offset2Input.value=Math.abs(off2) || '';
      if(typeof syncOffsetSign === 'function')syncOffsetSign(offset2Input,off2);
    }
    if(fixed2Input){
      const f2=normalizeTimeMinutes(rule.startFixedMin2);
      fixed2Input.value=minutesToTimeInput(f2 != null ? f2 : 1200);
    }
    if(day2Btn)day2Btn.setAttribute('aria-pressed',normalizeAnchorDayOffset(rule.startDayOffset2)===1?'true':'false');
  }else{
    endpoint.classList.remove('is-dynamic');
    if(fixedInput){fixedInput.hidden=false;fixedInput.required=true;}
    if(dynWrap)dynWrap.hidden=true;
    if(anchorSel)anchorSel.value='';
    if(offsetInput){offsetInput.value='';if(typeof syncOffsetSign === 'function')syncOffsetSign(offsetInput,0);}
    if(dayBtn)dayBtn.setAttribute('aria-pressed','false');
    if(combineSel)combineSel.value='';
    if(anchor2Sel)anchor2Sel.value='';
    if(offset2Input){offset2Input.value='';if(typeof syncOffsetSign === 'function')syncOffsetSign(offset2Input,0);}
    if(day2Btn)day2Btn.setAttribute('aria-pressed','false');
  }
  if(typeof syncTimeModeWord === 'function')syncTimeModeWord(endpoint);
  const advanced=endpoint.querySelector('.time-advanced');
  if(advanced)advanced.open=Boolean(anchor && (rule.startCombine || rule.startDayOffset));
  refreshAppointmentTimeEndpoint(endpoint);
}
function wireAppointmentFields(host,prefix){
  const sync=()=>{
    const repeat=$(`${prefix}-repeat`).value;
    $(`${prefix}-weekly`).hidden=repeat==='once';
    $(`${prefix}-monthly`).hidden=repeat!=='monthly';
    $(`${prefix}-weekly`).querySelector('.settings-sublabel')?.toggleAttribute('hidden',repeat==='monthly');
    $(`${prefix}-weekly`).querySelector('.schedule-chip-row')?.toggleAttribute('hidden',repeat==='monthly');
  };
  const weekly = $(`${prefix}-weekly`);
  weekly?.addEventListener('click',e=>{
    const day=e.target.closest('[data-appointment-day]');
    if(day){
      const on=day.getAttribute('aria-pressed')!=='true';
      day.setAttribute('aria-pressed',String(on));
      day.classList.toggle('on',on);
      host.dataset.weekdaysEdited='1';
      host.dispatchEvent(new Event('change',{bubbles:true}));
    }
  });
  $(`${prefix}-repeat`).addEventListener('change',sync);
  $(`${prefix}-date`).addEventListener('change',()=>{
    const value=$(`${prefix}-date`).value;
    $(`${prefix}-until`).min=value;
    if(prefix==='add-appt' && host.dataset.weekdaysEdited!=='1' && value){
      setAppointmentWeekdayChips(host,[appointmentWeekdayForIso(value)]);
    }
    if(prefix!=='add-appt')refreshAppointmentTimeEndpoint(appointmentTimeEndpoint(prefix));
  });
  const endpoint=appointmentTimeEndpoint(prefix);
  if(endpoint && prefix !== 'add-appt'){
    if(typeof populateAnchorOptions === 'function')populateAnchorOptions();
    const onDyn=()=>{refreshAppointmentTimeEndpoint(endpoint);if(typeof setDetailDirty === 'function')setDetailDirty(true);};
    const toggle=endpoint.querySelector('.time-mode-toggle');
    if(toggle)toggle.addEventListener('click',e=>{
      const currently=endpoint.classList.contains('is-dynamic');
      const wantDynamic=typeof timeModeClickWantsDynamic === 'function' ? timeModeClickWantsDynamic(e,currently) : !currently;
      if(wantDynamic === currently)return;
      endpoint.classList.toggle('is-dynamic',wantDynamic);
      const fixedInput=endpoint.querySelector('.time-fixed');
      const dynWrap=endpoint.querySelector('.time-dynamic');
      if(fixedInput){fixedInput.hidden=wantDynamic;fixedInput.required=!wantDynamic;}
      if(dynWrap)dynWrap.hidden=!wantDynamic;
      if(wantDynamic){
        const anchor=endpoint.querySelector('.time-anchor');
        if(anchor && !anchor.value)anchor.value='maghrib';
      }
      if(typeof syncTimeModeWord === 'function')syncTimeModeWord(endpoint);
      onDyn();
    });
    endpoint.querySelector('.time-anchor')?.addEventListener('change',onDyn);
    endpoint.querySelector('.time-offset')?.addEventListener('input',onDyn);
    endpoint.querySelector('.time-combine')?.addEventListener('change',()=>{
      const combineSel=endpoint.querySelector('.time-combine');
      const anchor2Sel=endpoint.querySelector('.time-anchor2');
      if(cleanTimeCombine(combineSel?.value) && anchor2Sel && !anchor2Sel.value)anchor2Sel.value='sunrise';
      onDyn();
    });
    endpoint.querySelector('.time-anchor2')?.addEventListener('change',()=>{
      const a2=endpoint.querySelector('.time-anchor2');
      const f2=endpoint.querySelector('.time-fixed2');
      if(a2?.value === 'fixed' && f2 && !f2.value)f2.value=minutesToTimeInput(1200);
      onDyn();
    });
    endpoint.querySelector('.time-offset2')?.addEventListener('input',onDyn);
    endpoint.querySelector('.time-fixed2')?.addEventListener('input',onDyn);
    for(const sel of ['.time-day-next','.time-day-next2']){
      const btn=endpoint.querySelector(sel);
      if(btn)btn.addEventListener('click',()=>{
        btn.setAttribute('aria-pressed',btn.getAttribute('aria-pressed')==='true'?'false':'true');
        onDyn();
      });
    }
  }
  sync();
}
function readAddAppointmentDraft(){
  const host=$('add-appointment-fields');
  if(!host || !host.children.length)return null;
  return {
    repeat:$('add-appt-repeat').value,
    startDate:$('add-appt-date').value,
    startTime:$('add-appt-time').value,
    until:$('add-appt-until').value,
    placeId:$('add-appt-place').value,
    weekdays:[...$('add-appt-weekly').querySelectorAll('[data-appointment-day][aria-pressed="true"]')].map(el=>Number(el.dataset.appointmentDay)),
    weekdaysEdited:host.dataset.weekdaysEdited==='1',
    ordinalWeekdays:readOrdinalWeekdays($('add-appt-monthly'))
  };
}
function applyAddAppointmentDraft(draft){
  const host=$('add-appointment-fields');
  if(!host)return;
  const fallback = defaultEventStart(draft?.startDate);
  const startDate = fallback.startDate;
  const startTime = draft?.startTime || fallback.startTime;
  const startMinute = timeInputToMinutes(startTime) ?? 540;
  const repeat = draft?.repeat || 'once';
  const until = draft?.until || '';
  const weekdaysEdited = Boolean(draft?.weekdaysEdited);
  const weekdays = weekdaysEdited && Array.isArray(draft?.weekdays) && draft.weekdays.length
    ? draft.weekdays : [appointmentWeekdayForIso(startDate)];
  const ordinalWeekdays = Array.isArray(draft?.ordinalWeekdays) ? draft.ordinalWeekdays : [];
  if(!host.children.length){
    host.innerHTML=addEventFieldsHtml({repeat,startDate,weekdays,startMinute,until,ordinalWeekdays},draft?.placeId);
    host.dataset.weekdaysEdited = weekdaysEdited ? '1' : '';
    wireAddEventFields(host);
    return;
  }
  $('add-appt-repeat').value = repeat;
  $('add-appt-date').value = startDate;
  $('add-appt-time').value = startTime;
  $('add-appt-until').value = until;
  $('add-appt-until').min = startDate;
  $('add-appt-place').innerHTML = eventPlaceOptionsHtml(draft?.placeId ? [draft.placeId] : []);
  host.dataset.weekdaysEdited = weekdaysEdited ? '1' : '';
  setAppointmentWeekdayChips(host,weekdays);
  const monthlyEditor = $('add-appt-monthly')?.querySelector('.ordinal-editor');
  if(monthlyEditor && typeof paintOrdinalWeekdays === 'function')paintOrdinalWeekdays(monthlyEditor,ordinalWeekdays);
  $('add-appt-repeat').dispatchEvent(new Event('change'));
}
function readAppointmentFields(prefix,exceptions={},fallbackMinute=540){
  const timeRule=appointmentRuleFromEndpoint(prefix,fallbackMinute);
  return normalizeAppointment({repeat:$(`${prefix}-repeat`).value,startDate:$(`${prefix}-date`).value,
    until:$(`${prefix}-repeat`).value!=='once' ? $(`${prefix}-until`).value : '',
    startMinute:timeRule.startMinute,
    startAnchor:timeRule.startAnchor,
    startOffsetMin:timeRule.startOffsetMin,
    startDayOffset:timeRule.startDayOffset,
    startCombine:timeRule.startCombine,
    startAnchor2:timeRule.startAnchor2,
    startOffsetMin2:timeRule.startOffsetMin2,
    startFixedMin2:timeRule.startFixedMin2,
    startDayOffset2:timeRule.startDayOffset2,
    ordinalWeekdays:readOrdinalWeekdays($(`${prefix}-monthly`)),
    weekdays:[...$(`${prefix}-weekly`).querySelectorAll('[data-appointment-day][aria-pressed="true"]')].map(el=>Number(el.dataset.appointmentDay)),exceptions});
}
function validateAppointmentTimeRule(prefix,placeId=''){
  const rule=appointmentRuleFromEndpoint(prefix);
  if(!rule.isDynamic){
    const field=$(`${prefix}-time`);
    if(field && !field.checkValidity()){field.reportValidity();return false;}
    if(rule.startMinute == null){showToast('Choose a start time.');return false;}
    return true;
  }
  if(!rule.startAnchor){showToast('Choose a relative time event.');return false;}
  if(rule.rawCombine && !rule.rawAnchor2){showToast('pick a time to compare with');return false;}
  if(rule.rawCombine && rule.rawAnchor2 === 'fixed' && timeInputToMinutes(rule.rawFixed2Value) == null){
    showToast('pick a clock time to compare with');return false;
  }
  if(!placeId){
    const s=sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
    const hasCity=Number.isFinite(s.homeCityLat) && Number.isFinite(s.homeCityLng);
    const registry=normalizeLocationRegistry(s.locations);
    if(!hasCity && !registry.length){showToast('set your city to use relative times');return false;}
  }
  return true;
}
function validateAppointmentFields(prefix,placeId=''){
  const fields=[$(`${prefix}-date`)];
  if(!appointmentTimeEndpoint(prefix)?.classList.contains('is-dynamic'))fields.push($(`${prefix}-time`));
  if($(`${prefix}-repeat`).value!=='once')fields.push($(`${prefix}-until`));
  for(const field of fields)if(!field.checkValidity()){field.reportValidity();return false;}
  if(!validateAppointmentTimeRule(prefix,placeId))return false;
  if(prefix==='add-appt' && !$('ting-duration').checkValidity()){$('ting-duration').reportValidity();return false;}
  if(!readAppointmentFields(prefix)){showToast('Choose a date, time, and when it repeats.');return false;}
  return true;
}
function resetAppointmentShortcut(){
  addAppointmentMode=false;
  const host=$('add-appointment-fields');
  if(host){host.replaceChildren();delete host.dataset.weekdaysEdited;}
  syncAppointmentShortcut();
}
function syncAppointmentShortcut(){
  const active=addAppointmentMode;
  $('add-sheet').classList.toggle('appointment-add',active);
  $('add-appointment-fields').hidden=!active;
  document.querySelectorAll('#type-seg [data-v]').forEach(el=>{const on=el.dataset.v===(active?'event':selectedType==='task'?'task':'keepup');el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));});
  $('ting-duration').required=active;
  if(!active)return;
  const host=$('add-appointment-fields');
  if(!host.children.length){host.innerHTML=addEventFieldsHtml();wireAddEventFields(host);}
  $('add-title').textContent='new event';$('do-save').textContent='add event';
  document.querySelector('label[for="ting-message"]').textContent='What’s it called?';
  $('ting-message').placeholder='e.g. Biology class';$('add-duration-label').textContent='How long';
  $('add-frequency').hidden=true;$('task-due-row').hidden=true;$('add-conditions').hidden=true;
  $('add-minimal-effort').hidden=false;
}
function eventHelpHtml(id){
  const extra=id==='add-event-help' ? '<p>For times like sunset, edit the event after adding it.</p>' : '';
  const alerts=window.TingsNative?.isNative ? '<p>Set alerts under Actions.</p>' : '';
  return uiSettingsHelpHtml({id,title:'Reserves this time',labelClass:'field-hint',body:'<p>Other plans fit around this event. It leaves the agenda when it ends. Attendance isn’t tracked.</p>'+extra+alerts});
}
function setEventPlace(h,placeId){
  h.locationIds=placeId ? [placeId] : [];
  h.anywhereAllowed=!placeId;
}
function applyAppointmentToAddRecord(record){
  if(!addAppointmentMode)return record;
  record.appointment=readAppointmentFields('add-appt');
  record.type=record.appointment?.repeat==='once'?'task':'keepup';
  record.repeatMode='routine';record.target=record.type==='keepup'?1:null;
  setEventPlace(record,$('add-appt-place').value);record.locationTypes=[];record.locationPrefs={};record.preferredLocationId=null;
  record.breakable=false;record.autoMarkMinutes=null;record.weatherProfileMode='none';record.weatherProfileId=null;
  record.earlyWindowDays=0;record.delayAllowanceDays=0;record.allowedTimeFixedStart=true;
  record.allowedTimeStart=record.appointment?.startMinute ?? null;record.allowedTimeEnd=null;
  record.allowedWeekdays=record.appointment?.weekdays || [];record.allowSharedDisplayCompletion=false;
  return record;
}
function nextAppointmentDate(h){
  const d=new Date(`${todayIso()}T12:00:00`);
  if(h.appointment.startDate>todayIso())d.setTime(new Date(`${h.appointment.startDate}T12:00:00`).getTime());
  for(let i=0;i<370;i++){const key=dateKey(d.getTime()),o=appointmentOccurrence(h,key);if(o && o.end>Date.now())return key;d.setDate(d.getDate()+1);}
  return h.appointment.startDate;
}
function renderLocalAppointmentDetail(h){
  const sheet=getSheetInner('detail-sheet');
  $('detail-sheet').classList.toggle('local-appointment',isLocalAppointment(h));
  sheet.classList.toggle('local-appointment',isLocalAppointment(h));
  $('detail-appointment-editor')?.remove();
  $('detail-habit-message').disabled=false;
  for(const id of ['detail-link-field','detail-topic-chips','detail-shared-display','detail-pinned'])$(id).inert=false;
  for(const nav of ['calendar','effort','tracking'])sheet.querySelector(`[data-detail-nav="${nav}"]`).hidden=isEventItem(h) || isMinimalMode();
  sheet.querySelector('[data-detail-nav="availability"]').hidden=isEventItem(h);
  updateDetailPagerDots();
  if(!isLocalAppointment(h))return;
  const host=document.createElement('div');host.id='detail-appointment-editor';host.className='appointment-editor';
  host.innerHTML=`
    <label class="planning-field"${h.appointment.repeat==='once'?' hidden':''}>edit<select id="detail-appt-scope" class="settings-select"><option value="series">${h.appointment.repeat!=='once'?'all dates':'this date'}</option>${h.appointment.repeat!=='once'?'<option value="date">this date</option>':''}</select></label>
    <label class="planning-field" id="detail-appt-occurrence-row" hidden>date<input type="date" id="detail-appt-occurrence" class="plan-date-input" value="${nextAppointmentDate(h)}"></label>
    <div id="detail-appt-rule">${appointmentFields('detail-appt',h.appointment)}</div>
    <label class="planning-field">how long <span><input type="number" id="detail-appt-duration" class="mini-time-input" min="1" max="720" required value="${h.durationMinutes}" inputmode="numeric" enterkeyhint="done"> min</span></label>
    ${eventPlaceFieldHtml('detail-appt',h.locationIds)}
    <button type="button" class="setting-toggle setting-switch compact-toggle" id="detail-appt-weather" aria-pressed="${h.showWeather ? 'true' : 'false'}"><span>show weather</span><span class="switch-ui" aria-hidden="true"></span></button>
    <p class="field-hint" id="detail-appt-help"></p>
    <div id="detail-appt-date-actions" class="add-presets" hidden><button type="button" id="detail-appt-skip">cancel this date</button><button type="button" id="detail-appt-reset">use the usual time and icon</button></div>
    ${eventHelpHtml('detail-event-help')}`;
  sheet.querySelector('[data-detail-nav="schedule"]').prepend(host);wireAppointmentFields(host,'detail-appt');
  const paint=()=>{
    const one=$('detail-appt-scope').value==='date',key=$('detail-appt-occurrence').value;
    const patch=one ? h.appointment.exceptions[key] || {} : {};
    $('detail-appt-occurrence-row').hidden=!one;
    for(const id of ['detail-appt-repeat','detail-appt-date'])$(id).closest('label').hidden=one;
    $('detail-appt-weekly').hidden=one || $('detail-appt-repeat').value==='once';
    $('detail-appt-monthly').hidden=one || $('detail-appt-repeat').value!=='monthly';
    $('detail-appt-date-actions').hidden=!one;
    const effectiveTimeRule = one && (patch.startAnchor || Number.isInteger(patch.startMinute)) ? patch : h.appointment;
    const ep=appointmentTimeEndpoint('detail-appt');
    if(ep)paintAppointmentTimeEndpoint(ep,effectiveTimeRule,h.appointment.startMinute);
    else $('detail-appt-time').value=minutesToTimeInput(patch.startMinute ?? h.appointment.startMinute);
    $('detail-appt-duration').value=patch.durationMinutes ?? h.durationMinutes;
    $('detail-emoji').value=patch.emoji ?? h.emoji;
    renderEmojiBgSwatches('detail-emoji-bg',patch.emojiBgColor ?? h.emojiBgColor);
    $('detail-habit-message').disabled=one;
    $('detail-appt-place-row').hidden=one;
    $('detail-appt-weather').hidden=one || isMinimalMode();
    for(const id of ['detail-link-field','detail-topic-chips','detail-shared-display','detail-pinned'])$(id).inert=one;
    $('detail-appt-help').textContent=one ? (patch.cancelled?'This date is cancelled.':'Time and icon changes apply to this date.') : Object.keys(h.appointment.exceptions).length ? 'Dates you changed individually keep their changes.' : '';
    $('detail-appt-help').hidden=!$('detail-appt-help').textContent;
    $('detail-appt-skip').textContent=patch.cancelled?'restore this date':'cancel this date';
    if(window.TingsNative?.isNative){
      const section=$('detail-native-reminders');
      if(section){
        section.replaceChildren();const title=document.createElement('summary');title.textContent='phone notifications & alarms';section.append(title);
        if(!one || appointmentOccursOn(h,key)){
          if(window.TingsNative.quiet)section.append(nativeDndControl(`item:${h.hid}`,'DND during this event',one?key:null));
          section.append(nativeItemReminderControls(`item:${h.hid}`,h.name,{meeting:true,hideMissed:true,dayKey:one?key:null}));
          if(one){const reset=document.createElement('button');reset.type='button';reset.className='mini-text-btn';reset.textContent='use the usual reminders for this date';
            reset.addEventListener('click',async()=>{await nativeResetReminderDate(`item:${h.hid}`,key);paint();showToast('reminders reset');});section.append(reset);}
        }else{const hint=document.createElement('p');hint.className='field-hint';hint.textContent='Choose a date in this schedule.';section.append(hint);}
      }
    }
  };
  $('detail-appt-scope').addEventListener('change',paint);$('detail-appt-occurrence').addEventListener('change',paint);
  $('detail-appt-place')?.addEventListener('change',()=>refreshAppointmentTimeEndpoint(appointmentTimeEndpoint('detail-appt')));
  wireEventPlaceField('detail-appt',()=>{
    refreshAppointmentTimeEndpoint(appointmentTimeEndpoint('detail-appt'));
    setDetailDirty(true);
  });
  $('detail-appt-weather').addEventListener('click',e=>{
    const button=e.currentTarget;
    button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    setDetailDirty(true);
  });
  host.addEventListener('input',()=>setDetailDirty(true));host.addEventListener('change',()=>setDetailDirty(true));
  const changeException=reset=>{
    const key=$('detail-appt-occurrence').value;
    // Occurrence patches need the saved record; queued drafts edit the series only.
    if(detailIdx === null){showToast('save the event first');return;}
    if(!appointmentOccursOn(h,key)){showToast('choose a date in this schedule');return;}
    const data=load(),item=data[detailIdx],patch={...item.appointment.exceptions[key]};
    if(reset){for(const field of ['startMinute','durationMinutes','emoji','emojiBgColor',...(typeof APPOINTMENT_TIME_FIELDS !== 'undefined' ? APPOINTMENT_TIME_FIELDS : [])])delete patch[field];}
    else if(patch.cancelled)delete patch.cancelled;else patch.cancelled=true;
    if(Object.keys(patch).length)item.appointment.exceptions[key]=patch;else delete item.appointment.exceptions[key];
    if(save(data)){
      openDetail(detailIdx);
      $('detail-appt-scope').value='date';$('detail-appt-occurrence').value=key;
      $('detail-appt-scope').dispatchEvent(new Event('change'));
      setDetailDirty(false);render();showToast(reset?'time and icon reset':patch.cancelled?'date cancelled':'date restored');
    }
  };
  $('detail-appt-skip').addEventListener('click',()=>changeException(false));$('detail-appt-reset').addEventListener('click',()=>changeException(true));
  paint();
}
function saveLocalAppointmentDetail(data,h){
  const one=$('detail-appt-scope').value==='date',duration=$('detail-appt-duration');
  if(!duration.checkValidity()){duration.reportValidity();return;}
  const emoji=cleanMark($('detail-emoji').value),emojiBgColor=selectedEmojiBgColor('detail-emoji-bg');
  const placeId=$('detail-appt-place')?.value || (h.locationIds && h.locationIds[0]) || '';
  if(one){
    const key=$('detail-appt-occurrence').value;
    if(!appointmentOccursOn(h,key)){showToast('choose a date and start time');return;}
    if(!validateAppointmentTimeRule('detail-appt',placeId))return;
    const rule=appointmentRuleFromEndpoint('detail-appt',h.appointment.startMinute);
    const patch={...h.appointment.exceptions[key]};
    const timeKeys=['startMinute',...(typeof APPOINTMENT_TIME_FIELDS !== 'undefined' ? APPOINTMENT_TIME_FIELDS : [])];
    for(const k of timeKeys)delete patch[k];
    const base=h.appointment;
    const sameAsSeries = rule.isDynamic
      ? Boolean(base.startAnchor) && APPOINTMENT_TIME_FIELDS.every(k=>(rule[k] ?? null)===(base[k] ?? null))
      : !base.startAnchor && rule.startMinute === base.startMinute;
    if(!sameAsSeries){
      if(rule.isDynamic){
        for(const k of APPOINTMENT_TIME_FIELDS)patch[k]=rule[k];
      }else{
        patch.startMinute=rule.startMinute;
      }
    }
    for(const [field,value,baseVal] of [['durationMinutes',Number(duration.value),h.durationMinutes],['emoji',emoji,h.emoji],['emojiBgColor',emojiBgColor,h.emojiBgColor]]){
      if(value===baseVal)delete patch[field];else patch[field]=value;
    }
    if(Object.keys(patch).length)h.appointment.exceptions[key]=patch;else delete h.appointment.exceptions[key];
  }else{
    if(!validateAppointmentFields('detail-appt',placeId))return;
    const name=$('detail-habit-message').value.trim();if(!name){$('detail-habit-message').focus();return;}
    h.name=name.slice(0,60);h.emoji=emoji;h.emojiBgColor=emojiBgColor;h.links=normalizeLinks(currentDetailLinks());
    h.appointment=readAppointmentFields('detail-appt',h.appointment.exceptions,h.appointment.startMinute);h.durationMinutes=Number(duration.value);
    setEventPlace(h,$('detail-appt-place').value);
    h.showWeather=$('detail-appt-weather').getAttribute('aria-pressed')==='true';h.showWeatherAtLocation=h.showWeather && h.locationIds.length>0;
    h.topics=selectedTopicsFrom('detail-topic-chips');
    const current=currentDetailTune();h.pinned=current.pinned;h.showOnSharedDisplay=current.showOnSharedDisplay;h.allowSharedDisplayCompletion=false;
  }
  if(detailUnsavedCreate === h && !data.includes(h)){
    if(activeItemCount(data)>=MAX_TINGS){showToast(`${MAX_TINGS} habits max`);return;}
    h.createdAt=Date.now();
    data.push(h);
    detailIdx = data.length - 1;
  }
  if(save(data)){
    detailUnsavedCreate = null;
    if(typeof detailCommitUnsavedReminders === 'function')detailCommitUnsavedReminders(h.hid);
    refreshDetailView();render();showToast('event saved');
  }else if(detailUnsavedCreate === h)detailIdx = null;
}

function renderEventDetailUi(h){
  const event=isEventItem(h),synced=isDeviceCalendarTask(h),sheet=getSheetInner('detail-sheet');
  for(const el of [sheet,$('detail-sheet')]){el.classList.toggle('event-detail',event);el.classList.toggle('phone-calendar-detail',synced);}
  for(const nav of ['calendar','effort','tracking'])sheet.querySelector(`[data-detail-nav="${nav}"]`).hidden=event || isMinimalMode();
  sheet.querySelector('[data-detail-nav="availability"]').hidden=event;
  $('detail-mark').setAttribute('aria-label',event ? `edit icon for ${h.name}` : `add entry for ${h.name}`);
  $('detail-mark-log').hidden=event;
  const completion=$('detail-shared-display').querySelector('[data-shared-display-mode="complete"]');
  completion.hidden=event;completion.disabled=event;
  if(event && sharedDisplayModeForHabit(h)==='complete')setDetailSharedDisplayMode('view');
  $('detail-delete-question').textContent=synced ? 'Hide this event in Tings? You can restore it in calendar settings.' : `Remove this ${event?'event':h.type==='task'?'task':'habit'}?`;
  $('detail-name-disclosure').querySelector('summary').textContent=event?'name':'name & type';
  $('detail-priority-disclosure').querySelector('summary').textContent='topics';
  $('detail-emoji').setAttribute('aria-label',event?'event emoji, optional':'habit emoji, optional');
  updateDetailPagerDots();
}
