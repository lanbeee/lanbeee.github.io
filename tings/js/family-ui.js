// The family on a phone: a settings section to set it up, one page with
// everybody's days, and a short form to add something for anyone.

// Shared things are here already, so the list may look further than the plan does.
const FAMILY_LIST_DAYS = 14;
const familyUi = {mode:'days',item:null,day:'',person:'',pairing:null,stopJoin:null};
const familyEsc = value=>escapeHtml(String(value == null ? '' : value));
const familyChip = (attrs,on,label)=>`<button type="button" class="topic-chip${on ? ' on' : ''}" aria-pressed="${Boolean(on)}" ${attrs}>${label}</button>`;
function familyFace(m){ return `<i class="family-face" style="background:${familyEsc(m.color)}" aria-hidden="true">${familyEsc(m.emoji || m.name.slice(0,1).toUpperCase())}</i>`; }
function familyOffer(){
  return (typeof shareConfigured !== 'function' || shareConfigured()) && !(typeof replicaDisplayRequested === 'function' && replicaDisplayRequested());
}

// ---- settings -----------------------------------------------------------------------

function syncFamilySettings(){
  const section = $('settings-family');
  if(!section) return;
  section.hidden = !familyOffer();
  const f = familyStore(), member = familyIsMember();
  $('settings-family-empty').hidden = member;
  $('settings-family-active').hidden = !member;
  syncFamilyAdd();
  if(!member) return;
  const state = familyState(), screens = (f.devices || []).filter(d=>d.role === 'display'), waiting = Object.keys(f.outbox).length;
  $('settings-family-status').textContent = f.error === 'full' ? 'The shared calendar is full. Remove some old items.'
    : f.lastOk && (familyIsLive() || Date.now() - f.lastOk < 5 * 60000) ? 'Up to date' : (f.lastOk ? `Last connected ${householdAgendaAgeLabel(f.lastOk)}${waiting ? '; changes will be sent later' : ''}` : 'Connecting…');
  $('settings-family-people').innerHTML = state.members.map(m=>`<button type="button" class="family-person" data-family-person="${familyEsc(m.id)}">${familyFace(m)}<span><b>${familyEsc(m.name)}</b><small>${m.pid === f.principalId ? 'this phone' : (m.pid ? 'has a phone' : 'no phone')}</small></span><i class="ti ti-pencil" aria-hidden="true"></i></button>`).join('');
  $('settings-family-screens').innerHTML = screens.map(d=>`<div class="settings-agenda-device"><div><strong>Shared display</strong><p class="field-hint">${d.lastSeenAt ? `Seen ${householdAgendaAgeLabel(d.lastSeenAt)}` : ''}</p></div><button type="button" class="btn danger-soft" data-family-screen="${familyEsc(d.id)}">remove</button></div>`).join('');
  const share = $('settings-family-share');
  share.setAttribute('aria-pressed',String(familyBridge().share));
  if(typeof renderFamilyCalendars === 'function') void renderFamilyCalendars();
}

function familyToast(text){ if(typeof showToast === 'function') showToast(text); }

// One small dialog for the few questions this needs.
function familyAsk(options){
  return new Promise(resolve=>{
    const modal = $('family-dialog');
    $('family-dialog-title').textContent = options.title;
    $('family-dialog-body').innerHTML = options.html;
    $('family-dialog-status').textContent = '';
    const ok = $('family-dialog-ok'), cancel = $('family-dialog-cancel');
    ok.textContent = options.ok || 'save';
    ok.hidden = options.ok === null;
    cancel.textContent = options.cancel || 'cancel';
    const finish = value=>{ modal.hidden = true; modal.onclick = null; ok.onclick = null; cancel.onclick = null; modal.onkeydown = null; if(options.closed) options.closed(); resolve(value); };
    modal.onclick = event=>{ if(options.click) options.click(event); };
    modal.onkeydown = event=>{ if(event.key === 'Escape'){ event.stopPropagation(); finish(null); } };
    cancel.onclick = ()=>finish(null);
    ok.onclick = async()=>{
      ok.disabled = true;
      try{ const value = await options.done($('family-dialog-body')); if(value) finish(value); }
      catch(error){ $('family-dialog-status').textContent = error && error.message || 'Could not do that. Try again.'; }
      ok.disabled = false;
    };
    modal.hidden = false;
    const field = modal.querySelector('input');
    if(field) field.focus();
  });
}
const familyPersonFields = m=>`<label class="field-label" for="family-name">Name</label><input type="text" id="family-name" maxlength="30" autocomplete="off" value="${familyEsc(m.name)}" />
  <label class="field-label" for="family-emoji">Emoji <span class="field-optional">(optional)</span></label><input type="text" id="family-emoji" class="emoji-input" maxlength="8" placeholder="🙂" autocomplete="off" value="${familyEsc(m.emoji)}" />
  <div class="topic-chip-row" id="family-care" role="group" aria-label="Jobs and company">${familyChip('data-care=""',!familyIsChild(m),'can do jobs')}${familyChip('data-care="1"',familyIsChild(m),'needs someone with them')}</div>
  <div class="family-colors" role="group" aria-label="Colour">${FAMILY_COLORS.map((c,i)=>`<button type="button" class="${c === m.color ? 'on' : ''}" data-family-color="${c}" style="background:${c}" aria-label="Colour ${i + 1}" aria-pressed="${c === m.color}"></button>`).join('')}</div>`;
const familyColorClick = event=>{
  const care = event.target.closest('[data-care]');
  if(care) familyPickChip(care);
  const button = event.target.closest('[data-family-color]');
  if(button) for(const b of button.parentNode.children){ b.classList.toggle('on',b === button); b.setAttribute('aria-pressed',String(b === button)); }
};
function familyPickChip(chip){ for(const c of chip.parentNode.children){ c.classList.toggle('on',c === chip); c.setAttribute('aria-pressed',String(c === chip)); } }
function familyReadPerson(body){
  const name = familyText(body.querySelector('#family-name').value,30);
  if(!name) throw new Error('Give them a name first.');
  const color = body.querySelector('[data-family-color].on');
  return {name,emoji:familyText(body.querySelector('#family-emoji').value,8),care:Boolean(body.querySelector('[data-care="1"].on')),...(color ? {color:color.dataset.familyColor} : {})};
}

async function familyStart(){
  const name = await familyAsk({title:'Start a shared calendar',ok:'start',html:'<p>One calendar for everyone, on your phones and on a screen at home. Your own plans stay private unless you choose to show them.</p><label class="field-label" for="family-name">Your name</label><input type="text" id="family-name" maxlength="30" autocomplete="given-name" />',
    done:async body=>{
      const value = familyText(body.querySelector('#family-name').value,30);
      if(!value) throw new Error('Type your name first.');
      try{ await familyCreate(value); }catch(_){ throw new Error('Could not connect. Check the internet and try again.'); }
      return value;
    }});
  if(name) syncFamilySettings();
}
function familyJoin(){
  const open = familyAsk({title:'Join a shared calendar',ok:null,html:'<p>On a phone that already has the calendar, open Settings → Shared calendar → Add a phone or screen. Scan this code, then type the number.</p><div id="family-join-qr" class="family-qr"></div><strong id="family-join-code" class="family-code"></strong>',
    closed:()=>{ if(familyUi.stopJoin) familyUi.stopJoin(); familyUi.stopJoin = null; syncFamilySettings(); }});
  const status = $('family-dialog-status');
  familyUi.stopJoin = familyStartJoin('member',async step=>{
    if(step.state === 'ready'){
      try{
        const svg = await familyQrSvg(step.href);
        $('family-join-qr').innerHTML = svg;
        $('family-join-code').textContent = step.code;
        status.textContent = '';
      }catch(_){ status.textContent = 'Could not show a code. Try again.'; }
      return;
    }
    if(step.state === 'joined'){ familyToast('you joined the shared calendar'); $('family-dialog-cancel').click(); return; }
    if($('family-join-qr')){ $('family-join-qr').innerHTML = ''; $('family-join-code').textContent = ''; }
    status.textContent = step.state === 'making' ? 'Making a code…' : (step.state === 'expired' ? 'That code ran out. Close this and try again.' : 'Could not connect. Check the internet and try again.');
  });
  return open;
}
async function familyEditPerson(id){
  const f = familyStore(), old = familyState().members.find(m=>m.id === id), m = old || familyNewMember('');
  const mine = old && old.pid === f.principalId, asked = {remove:false};
  const saved = await familyAsk({title:old ? old.name : 'Add a person',ok:old ? 'save' : 'add',
    html:`${old ? '' : '<p>If they have Tings on a phone or tablet, add that after this. Without a phone, a name is enough.</p>'}${familyPersonFields(m)}${old && !mine ? '<button type="button" class="mini-text-btn family-danger" data-family-remove>remove from the calendar</button>' : ''}`,
    click:event=>{
      familyColorClick(event);
      const remove = event.target.closest('[data-family-remove]');
      if(!remove) return;
      if(asked.remove){ asked.done = true; void familyRemovePerson(old).then(()=>{ $('family-dialog-cancel').click(); syncFamilySettings(); },()=>{ $('family-dialog-status').textContent = 'Could not remove. Check the internet and try again.'; }); }
      else{ asked.remove = true; remove.textContent = old.pid ? 'tap again: their phone stops getting updates' : 'tap again to remove'; }
    },
    done:async body=>familyPutMember(Object.assign({},m,familyReadPerson(body)))});
  if(saved) syncFamilySettings();
  return saved;
}
async function familyRemovePerson(person){
  if(person.pid) await familyRemoveDevice(person.pid);
  for(const item of familyState().items){
    if(item.who.indexOf(person.id) < 0 && item.doers.indexOf(person.id) < 0) continue;
    // What only they had goes with them.
    if(item.ghost){ familyDeleteItem(item.id); continue; }
    const who = item.who.filter(id=>id !== person.id), doers = item.doers.filter(id=>id !== person.id);
    if(item.who.length && !who.length && !doers.length) familyDeleteItem(item.id);
    else await familyPutItem(Object.assign({},item,{who,doers:doers.length || !item.doers.length ? doers : ['any']}));
  }
  familyRemove(familyFindRid('member',person.id));
}

// ---- letting a phone or screen in ------------------------------------------------------

async function openFamilyApproval(pairing){
  if(!familyIsMember()){ familyToast('Start a shared calendar in Settings first.'); return; }
  const screen = pairing.kind === 's', free = familyState().members.filter(m=>!m.pid);
  // A screen for one person is a second Tings; for a family, my own plans are my choice.
  const asksShare = screen && !familyBridge().share, alone = familyState().members.length < 2;
  let remote = null, share = asksShare && alone;
  const chosen = {id:free.length ? free[0].id : ''};
  const people = screen ? '' : `<p>Whose phone is it?</p><div class="topic-chip-row" id="family-whose">${free.map((m,i)=>familyChip(`data-whose="${familyEsc(m.id)}"`,!i,familyEsc(m.name))).join('')}${familyChip('data-whose=""',!free.length,'someone new')}</div><input type="text" id="family-name" maxlength="30" placeholder="Their name" aria-label="Their name" autocomplete="off" ${free.length ? 'hidden' : ''} />`;
  const asked = familyAsk({title:screen ? 'Add this screen?' : 'Add this phone?',ok:'add',
    html:`<p>${screen ? 'It shows the shared calendar and keeps planning when phones are away.' : 'They will see and change the shared calendar.'}</p>${people}${asksShare ? `<button type="button" class="setting-toggle setting-switch compact-toggle" id="family-share-mine" aria-pressed="${alone}"><span>show my own plans on it</span><span class="switch-ui" aria-hidden="true"></span></button><p class="field-hint">Items you hide from shared screens stay hidden.</p>` : ''}<label class="field-label" for="family-code">8-digit number on it</label><input type="text" id="family-code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="1234-5678" />`,
    click:event=>{
      const mine = event.target.closest('#family-share-mine');
      if(mine){ share = !share; mine.setAttribute('aria-pressed',String(share)); return; }
      const chip = event.target.closest('[data-whose]');
      if(!chip) return;
      chosen.id = chip.dataset.whose;
      familyPickChip(chip);
      $('family-name').hidden = Boolean(chosen.id);
      if(!chosen.id) $('family-name').focus();
    },
    done:async body=>{
      const code = shareNormalizeAgendaPairCode(body.querySelector('#family-code').value);
      if(code.length !== 8) throw new Error('Type all 8 digits.');
      let person = null;
      if(!screen){
        person = free.find(m=>m.id === chosen.id);
        if(!person){
          const name = familyText(body.querySelector('#family-name').value,30);
          if(!name) throw new Error('Type their name.');
          person = familyNewMember(name);
        }
      }
      try{
        if(!remote){
          const found = await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}`,{timeoutMs:FAMILY_TIMEOUT_MS});
          remote = found.body && found.body.displayPublicKey;
          if(!remote || remote.x !== pairing.displayPublicKey.x || remote.y !== pairing.displayPublicKey.y) throw new Error('unsafe');
        }
        await familyApprove(pairing,code,screen ? 'display' : 'member',person);
        return true;
      }catch(error){
        const text = String(error && error.message || '');
        throw new Error(text === 'invalid_confirmation' ? 'That number did not match. Check it and try again.'
          : text === 'unsafe' ? 'This code does not match the device. Do not add it.'
          : error && (error.status === 410 || error.status === 404) ? 'That code ran out. Make a new one on the other device.'
          : text === 'session_limit' ? 'This calendar has too many devices. Remove one first.' : 'Could not add it. Check the internet and try again.');
      }
    }});
  $('family-code').addEventListener('input',event=>{ event.target.value = shareFormatAgendaPairCode(event.target.value); });
  $('family-code').focus();
  if(await asked){
    familyToast(screen ? 'screen added' : 'phone added');
    if(share) familySetShare(true);
    const week = typeof weekSnapshotForExport === 'function' ? weekSnapshotForExport() : null;
    if(week) void familyPublishPlan(week);
    syncFamilySettings();
  }
}

// ---- the family page ------------------------------------------------------------------------

function openFamilySheet(opts = {}){
  if(!familyIsMember()) return;
  Object.assign(familyUi,{mode:'days',item:null,day:'',person:'',fold:Boolean(opts.fold)});
  $('family-sheet').inert = false;
  renderFamilySheet();
  openSheet('family-sheet',{reopen:()=>openFamilySheet(opts)});
  if(opts.item) familyEdit(opts.item,opts.day);
  if(!familyIsLive()) familySyncSoon(true);
}
function closeFamilySheet(){
  closeSheet('family-sheet');
  $('family-sheet').inert = true;
  syncFamilySettings();
}
function familyBack(){
  if(familyUi.mode === 'edit'){ familyUi.mode = 'days'; familyUi.item = null; renderFamilySheet(); }
  else closeFamilySheet();
}

// A card as on Home: the emoji is the button for done, the time is on the right.
function familyCard(row,state,hour24,key,today){
  const people = familyRowPeople(row,state.members), one = people.length === 1 && state.members.find(m=>m.id === people[0]);
  const open = row.own || row.item && row.item.ghost ? 'disabled' : `data-open="${familyEsc(row.id)}" data-day="${key}"`, mark = row.done ? '<b class="ti ti-check"></b>' : familyEsc(row.emoji || (row.kind === 'event' ? '📅' : ''));
  return `<div class="family-row${row.done ? ' done' : ''}${row.urgent ? ' urgent' : ''}"${one ? ` style="--who:${familyEsc(one.color)}"` : ''}>`
    + `<button type="button" class="family-tile" ${row.canDone && key === today ? `data-tick="${familyEsc(row.id)}" data-day="${familyEsc(row.key)}" data-done="${row.done ? 1 : ''}" aria-label="${row.done ? 'Not done' : 'Done'}: ${familyEsc(row.name)}"` : `${open} aria-hidden="true" tabindex="-1"`}><i${mark ? '' : ' class="todo"'}>${mark}</i></button>`
    + `<button type="button" class="family-what" ${open}><span><b>${familyEsc(row.name)}</b><small>${familyRowHtml(row,state,hour24,familyEsc)}</small></span>`
    + `${row.start == null ? '' : `<time>${familyEsc(familyClock(row.start,hour24))}<small>${familyEsc(familySpanText(row,hour24))}</small></time>`}</button></div>`;
}

function renderFamilySheet(){
  const edit = familyUi.mode === 'edit';
  $('family-sheet-add').hidden = edit;
  $('family-sheet-title').textContent = edit ? (familyUi.item.id ? familyUi.item.name : 'Add to shared calendar') : 'Shared calendar';
  if(edit) return;
  const state = familyState(), today = familyTodayKey(), hour24 = familyUses24(), person = familyUi.person;
  let html = `<div class="topic-chip-row family-filter" role="group" aria-label="Whose days">${familyChip('data-person=""',!person,'everyone')}${state.members.map(m=>familyChip(`data-person="${familyEsc(m.id)}"`,person === m.id,`${familyFace(m)}${familyEsc(m.name)}`)).join('')}</div>`;
  let any = false;
  for(let n = 0;n < FAMILY_LIST_DAYS;n++){
    const key = familyAddDays(today,n), day = familyDay(state,key,Date.now());
    const rows = day.timed.concat(day.anytime).filter(row=>row.kind !== 'busy' && (!person || row.doer === person || row.doer === 'any' || familyRowPeople(row,state.members).indexOf(person) >= 0 || (row.kind === 'event' && familyIncludes(row,person))));
    const alert = person ? '' : familyAlertText(state,day,Date.now(),hour24);
    if(!rows.length && !alert) continue;
    any = true;
    const label = n === 0 ? 'Today' : (n === 1 ? 'Tomorrow' : familyKeyDate(key).toLocaleDateString(undefined,{weekday:'long',month:'short',day:'numeric'}));
    html += `<h3 class="family-day">${familyEsc(label)}</h3>${alert ? `<p class="family-alert">${familyEsc(alert)}</p>` : ''}${rows.map(row=>familyCard(row,state,hour24,key,today)).join('')}`;
  }
  if(!any) html += '<p class="field-hint family-empty">Nothing here yet. Add dinner, a job or somebody’s plans.</p>';
  $('family-body').innerHTML = html;
}

// ---- adding and changing -------------------------------------------------------------------------

function familyEdit(item,day){
  const today = familyTodayKey();
  familyUi.mode = 'edit';
  familyUi.day = day || '';
  familyUi.item = item && typeof item === 'object' ? item : (familyState().items.find(i=>i.id === item) || Object.assign(familyNormalizeItem({kind:'event',start:18 * 60,duration:60,repeat:'once',date:today}),{id:'',name:''}));
  const first = familyUi.item.id && familyState().items.find(i=>i.id !== familyUi.item.id && i.before === familyUi.item.id);
  familyUi.afterWas = first ? first.id : '';
  familyUi.afterRight = Boolean(first && first.right);
  renderFamilySheet();
  renderFamilyEditor();
  $('family-body').scrollTop = 0;
}
const familyTimeText = minute=>minute == null ? '' : `${familyPad(Math.floor(minute / 60))}:${familyPad(minute % 60)}`;
const familyReadTime = id=>{ const m = /^(\d{1,2}):(\d{2})/.exec($(id) && $(id).value || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

// What came along from the item itself: "after sunset", "weather: Dry".
function familyHoursText(rule,hour24){
  const side = (f,word)=>{
    if(!rule || rule[`${f}Anchor`] == null) return rule && rule[f] != null ? `${word} ${familyClock(rule[f],hour24)}` : '';
    const name = (anchor,offset,day,fixed)=>anchor === 'fixed' ? familyClock(fixed || 0,hour24) : prayerAnchorLabel(anchor,offset || 0,'',day || 0);
    const one = name(rule[`${f}Anchor`],rule[`${f}OffsetMin`],rule[`${f}DayOffset`]), two = rule[`${f}Anchor2`] ? name(rule[`${f}Anchor2`],rule[`${f}OffsetMin2`],rule[`${f}DayOffset2`],rule[`${f}FixedMin2`]) : '';
    return `${word} ${one}${two ? ` or ${two}, whichever is ${rule[`${f}Combine`] === 'earlier' ? 'earlier' : 'later'}` : ''}`;
  };
  return [side('allowedTimeStart','after'),side('allowedTimeEnd','until')].filter(Boolean).join(', ');
}
function familyKeptText(it,event){
  const more = it.more || {}, order = event ? [] : familyOwnOrder(it);
  return [familyHoursText(it.hours,familyUses24()),more.options ? 'its own times for some days or places' : '',it.weather ? `weather: ${it.weather.name}` : '',more.breakable ? 'in parts' : ''].concat(order.map(o=>o.text)).filter(Boolean).join(' · ');
}
// Not shared, or only its place in an order is.
function familyOnlyMine(hid){ const id = familyItemIdOf(hid), item = id && familyState().items.find(i=>i.id === id); return !item || Boolean(item.ghost); }
// What I keep right before or after it that only my own list has.
function familyOwnOrder(it){
  const link = familyBridge().items[it.id], data = link ? load() : [], h = link && data.find(x=>x.hid === link.hid), out = [];
  if(!h) return out;
  const add = (hid,word,l)=>{ const other = data.find(x=>x.hid === hid); if(other && familyOnlyMine(hid)) out.push({name:other.name,shown:familyGhostSight(other) !== 2,text:`${l.adjacency === 'direct' ? 'right ' : ''}${word} ${other.name}`}); };
  for(const l of normalizeScheduleLinks(h.scheduleLinks,h.hid)) add(l.anchorHid,l.direction,l);
  for(const other of data) for(const l of normalizeScheduleLinks(other.scheduleLinks,other.hid)) if(l.anchorHid === h.hid && !out.some(o=>o.name === other.name)) add(other.hid,l.direction === 'after' ? 'before' : 'after',l);
  return out;
}
function familyPlanText(it){
  const only = it.only ? [it.only.w.map(d=>WEEKDAY_LABELS[d]).join(', '),it.only.m.length ? `on the ${it.only.m.join(', ')}.` : ''].filter(Boolean).join(' ') : '';
  const days = it.days.length === 7 ? 'every day' : it.days.map(d=>WEEKDAY_LABELS[d]).join(', '), hour24 = familyUses24();
  const when = it.kind === 'event' ? familyClock(it.start,hour24) : it.hours ? '' : [it.from == null ? '' : `after ${familyClock(it.from,hour24)}`,it.to == null ? '' : `until ${familyClock(it.to,hour24)}`].filter(Boolean).join(', ');
  return [it.repeat === 'weekly' ? days : it.repeat === 'every' ? `every ${it.every} days` : it.repeat === 'monthly' ? 'monthly' : 'once',only,`${it.duration} min`,when,familyKeptText(it)].filter(Boolean).join(' · ');
}

function renderFamilyEditor(){
  const it = familyUi.item, state = familyState(), members = state.members, job = it.kind === 'job', isNew = !it.id;
  const field = (label,body,id)=>`<div class="family-field"><${id ? `label for="${id}"` : 'span'} class="field-label">${label}</${id ? 'label' : 'span'}>${body}</div>`;
  const chips = (name,list,extra)=>`<div class="topic-chip-row" role="group" data-chips="${name}">${extra}${members.map(m=>familyChip(`data-id="${familyEsc(m.id)}"`,list.indexOf(m.id) >= 0,`${familyFace(m)}${familyEsc(m.name)}`)).join('')}</div>`;
  const screens = (familyStore().devices || []).some(d=>d.role === 'display');
  const others = state.items.filter(i=>i.id !== it.id && (i.ghost !== 2 || i.id === it.before) && !familyLeadsTo(i,it.id,state.items) && (i.repeat !== 'once' || i.date >= familyTodayKey()));
  const mineToo = familyOwnOf(state);
  const link = (id,first,value,list)=>`<select id="${id}" class="settings-select">${first}${list.map(i=>`<option value="${familyEsc(i.id)}"${value === i.id ? ' selected' : ''}>${familyEsc(i.name)}${familyWhoseText(i,members)}</option>`).join('')}${mineToo.map(own=>`<optgroup label="${familyEsc(own.member.name)}’s own">${own.items.slice().sort((a,b)=>a.name < b.name ? -1 : 1).map(d=>{ const v = `own:${own.member.id}:${d.id}`; return `<option value="${familyEsc(v)}"${value === v ? ' selected' : ''}>${familyEsc(d.name)}</option>`; }).join('')}</optgroup>`).join('')}</select>`;
  const after = it.after == null ? familyUi.afterWas : it.after;
  const tight = (name,on,word)=>`<div class="topic-chip-row" role="group" data-chips="${name}">${familyChip('data-id=""',!on,word)}${familyChip('data-id="1"',on,`right ${word}`)}</div>`;
  const befores = state.items.filter(i=>i.id !== it.id && (i.ghost !== 2 || i.before === it.id) && (!i.before || i.before === it.id || !state.items.some(o=>o.id === i.before)) && !familyLeadsTo(it,i.id,state.items) && (i.repeat !== 'once' || i.date >= familyTodayKey()));
  const deadline = it.before ? it.before : (it.to != null && !it.hours ? 'time' : ''), group = familyTogether(it,members), kept = familyKeptText(it);
  if($('family-set') && $('family-set').open) familyUi.fold = false;
  const known = !isNew && familyUi.fold;
  let html = '';
  if(!isNew && familyUi.day){
    const key = familyUi.day, on = it.repeat === 'once' ? familyDateOf(it) : key, doer = familyDoerOn(it,on,state.marks[`${it.id}|${on}`]), adults = members.filter(m=>!familyIsChild(m) || it.doers.indexOf(m.id) >= 0);
    const label = key === familyTodayKey() ? 'Only today' : `Only ${familyKeyDate(key).toLocaleDateString(undefined,{weekday:'long'})}`;
    const pass = adults.length > 1 && (job ? !group : it.doers.length), set = group && screens, told = it.changes[key] && it.changes[key].start != null ? it.changes[key].start : it.deskAt && it.deskAt[key];
    if(pass || set || it.repeat !== 'once') html += `<div class="family-once"><b>${familyEsc(label)}</b><div class="topic-chip-row">${pass ? adults.map(m=>familyChip(`data-pass="${familyEsc(m.id)}"`,doer === m.id,`${familyEsc(m.name)} ${job ? 'does it' : 'takes it'}`)).join('') : ''}${it.repeat !== 'once' ? familyChip('data-skip',false,'skip this day') : ''}</div>${set ? `<div class="family-at"><label for="family-at">Time</label><input type="time" id="family-at" class="plan-time-input" step="300" value="${familyTimeText(told)}" />${it.changes[key] && it.changes[key].start != null ? familyChip('data-unset',false,'let the display choose') : ''}</div>` : ''}</div>`;
  }
  html += `<div class="seg" role="group" aria-label="What is it?"><button type="button" class="seg-opt${job ? '' : ' on'}" data-kind="event" aria-pressed="${!job}">event</button><button type="button" class="seg-opt${job ? ' on' : ''}" data-kind="job" aria-pressed="${job}">job</button></div>`;
  html += field('Name',`<div class="family-name-row"><input type="text" id="family-item-emoji" class="emoji-input" maxlength="8" placeholder="🙂" aria-label="Emoji, optional" value="${familyEsc(it.emoji)}" autocomplete="off" /><input type="text" id="family-item-name" maxlength="${FAMILY_NAME_MAX}" placeholder="${job ? 'e.g. Dinner prep' : 'e.g. Dinner'}" value="${familyEsc(it.name)}" autocomplete="off" autocapitalize="sentences" /></div>`,'family-item-name');
  html += field(job ? 'For' : 'Who’s it for',chips('who',it.who,familyChip('data-id=""',!it.who.length,'everyone')));
  const lost = job && it.doers.length && !familyForAnyone(it) && it.doers.indexOf((familyMe() || {}).id) < 0 ? familyOwnOrder(it) : [];
  const alone = it.who.length && it.who.every(id=>{ const m = members.find(x=>x.id === id); return !m || familyIsChild(m); }), free = !job && it.repeat === 'once' && Boolean(it.by);
  if(job || alone || it.doers.length) html += field(job ? 'Who does it' : 'Who takes them',chips('doers',it.doers,(job ? familyChip('data-id="all"',!it.doers.length,'together') : '') + familyChip('data-id="any"',it.doers.indexOf('any') >= 0,'anyone') + familyChip('data-id="auto"',it.doers.indexOf('auto') >= 0,'whoever is free'))
    + (it.doers.length > 1 ? '<p class="field-hint">They take turns, day by day.</p>' : it.doers[0] === 'any' ? `<p class="field-hint">${job ? 'On everyone’s list until one of you does it.' : 'On everyone’s list until one of you takes it.'}</p>`
      : it.doers[0] === 'auto' ? `<p class="field-hint">${screens ? 'The shared display gives it to the person with the most time.' : 'Needs a shared display to choose. Until then it is on everyone’s list.'}</p>`
      : group ? `<p class="field-hint">${screens ? 'The shared display finds a time that suits everyone. It may still move, until about three hours before.' : 'Needs a shared display to find a time that suits everyone.'}</p>` : ''));
  if(lost.length) html += `<p class="field-hint">${familyEsc(lost.map(o=>o.name).join(', '))} ${lost.length > 1 ? 'stay' : 'stays'} on your list, and the order is kept.${lost.some(o=>o.shown) ? ' Others see the name and time.' : ''}</p>`;
  const gone = job ? '' : familyKeptText(it,true);
  if(gone) html += `<p class="field-hint">An event has one set time, so this no longer counts: ${familyEsc(gone)}. As a job done together, it does.</p>`;
  const settings = html.length;
  html += field('Repeats',`<select id="family-repeat" class="settings-select">${[['once','once']].concat(job ? [] : [['free','once, when everyone is free']]).concat([['weekly','on chosen days'],['every','every few days']]).concat(it.repeat === 'monthly' ? [['monthly','monthly']] : []).map(([v,l])=>`<option value="${v}"${(free ? 'free' : it.repeat) === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`,'family-repeat');
  if(it.repeat === 'weekly') html += `<div class="topic-chip-row family-days" role="group" aria-label="Days" data-chips="days">${WEEKDAY_LABELS.map((l,d)=>familyChip(`data-id="${d}"`,it.days.indexOf(d) >= 0,familyEsc(l))).join('')}</div>`;
  if(it.repeat === 'every') html += field('Every',`<label class="range-value"><input type="number" id="family-every" min="2" max="183" inputmode="numeric" value="${Math.max(2,it.every)}" /><span>days</span></label>`,'family-every');
  const latest = `<input type="time" id="family-latest" class="plan-time-input" step="300" value="${familyTimeText(it.latest)}" />`;
  if(free && !screens) html += '<p class="field-hint">Needs a shared display to find the time.</p>';
  html += `<div class="family-two">${field(free ? 'From' : it.repeat === 'once' ? 'Date' : 'From',`<input type="date" id="family-date" class="plan-date-input" value="${familyEsc(it.date)}" />`,'family-date')}${free ? field('Until',`<input type="date" id="family-by" class="plan-date-input" value="${familyEsc(it.by)}" />`,'family-by') : ''}`
    + (job ? '' : field(free ? 'Not before' : 'Start',`<input type="time" id="family-start" class="plan-time-input" step="300" value="${familyTimeText(it.start == null ? 18 * 60 : it.start)}" />`,'family-start') + (free ? field('Start by',latest,'family-latest') : ''))
    + field('Takes',`<label class="range-value"><input type="number" id="family-duration" min="5" max="1440" step="5" inputmode="numeric" value="${it.duration}" /><span>min</span></label>`,'family-duration') + '</div>';
  if(job && kept) html += `<p class="field-hint family-kept">Kept from the item: ${familyEsc(kept)}.</p>${it.hours ? '<button type="button" class="mini-text-btn" data-hours>use other hours</button>' : ''}`;
  if(job) html += `<div class="family-two">${it.hours ? '' : field('Not before <span class="field-optional">(optional)</span>',`<input type="time" id="family-from" class="plan-time-input" step="300" value="${familyTimeText(it.from)}" />`,'family-from')}${field('Done before',link('family-before',`<option value="">no deadline</option>${it.hours ? '' : `<option value="time"${deadline === 'time' ? ' selected' : ''}>a time…</option>`}`,deadline,others) + (it.before ? tight('before-right',it.right,'before') : ''),'family-before')}${deadline === 'time' ? field('Time',`<input type="time" id="family-to" class="plan-time-input" step="300" value="${familyTimeText(it.to == null ? 18 * 60 : it.to)}" />`,'family-to') : ''}</div>`;
  const things = state.items.map(i=>i.uses).filter((v,i,all)=>v && all.indexOf(v) === i);
  html += `<details class="family-more"${it.place || it.note || it.uses || after || (!job && it.before) || (it.latest != null && !free) ? ' open' : ''}><summary>more <i class="ti ti-chevron-down" aria-hidden="true"></i></summary>${job || free ? '' : field('If things run late, start by <span class="field-optional">(optional)</span>',latest,'family-latest')}${field('Waits for',link('family-after','<option value="">nothing</option>',after,befores) + (after ? tight('after-right',it.afterRight == null ? familyUi.afterRight : it.afterRight,'after') : ''),'family-after')}${job ? '' : field('Comes before',link('family-before','<option value="">nothing</option>',it.before,others) + (it.before ? tight('before-right',it.right,'before') : ''),'family-before')}${field('Needs the <span class="field-optional">(one of you at a time)</span>',`<input type="text" id="family-uses" maxlength="20" placeholder="e.g. car" list="family-things" value="${familyEsc(it.uses)}" autocomplete="off" autocapitalize="none" /><datalist id="family-things">${things.map(t=>`<option value="${familyEsc(t)}"></option>`).join('')}</datalist>`,'family-uses')}${field('Place',`<input type="text" id="family-place" maxlength="60" value="${familyEsc(it.place)}" autocomplete="off" />`,'family-place')}${field('Note',`<input type="text" id="family-note" maxlength="200" value="${familyEsc(it.note)}" autocomplete="off" />`,'family-note')}</details>`;
  // Shared from the item itself: how often, how long and when are known already.
  if(known) html = `${html.slice(0,settings)}<details class="family-more" id="family-set"><summary><span>${familyEsc(familyPlanText(it))}</span> <i class="ti ti-chevron-down" aria-hidden="true"></i></summary>${html.slice(settings)}</details>`;
  html += `<p class="field-hint family-error" id="family-error" role="alert"></p><div class="btn-row"><button type="button" class="btn primary" data-save>${isNew ? 'add' : 'save'}</button><button type="button" class="btn" data-cancel>cancel</button></div>`;
  if(!isNew) html += '<button type="button" class="mini-text-btn family-danger" data-delete>delete for everyone</button>';
  $('family-body').innerHTML = html;
}
// "(Noor)", so two people's things with the same name can be told apart.
function familyWhoseText(item,members){
  const ids = item.kind === 'job' && item.doers.length ? item.doers : item.who, names = ids.map(id=>(members.find(m=>m.id === id) || {}).name).filter(Boolean);
  return names.length ? ` (${familyEsc(names.join(', '))})` : '';
}
// A job cannot wait for something that already waits for it.
function familyLeadsTo(item,id,items){
  const seen = {};
  for(let at = item;at && at.before && !seen[at.id];at = items.find(i=>i.id === at.before)){ seen[at.id] = true; if(at.before === id) return true; }
  return false;
}
function familyReadEditor(){
  const it = familyUi.item, value = (id,old)=>$(id) ? $(id).value : old;
  const next = Object.assign({},it,{name:familyText(value('family-item-name',it.name),FAMILY_NAME_MAX),emoji:familyText(value('family-item-emoji',it.emoji),8),
    repeat:value('family-repeat',it.repeat),date:value('family-date',it.date),duration:Math.max(5,Math.min(1440,Math.round(Number(value('family-duration',it.duration)) || 30))),
    place:value('family-place',it.place),note:value('family-note',it.note),every:$('family-every') ? Math.max(2,Math.round(Number($('family-every').value) || 2)) : it.every});
  if($('family-after')) next.after = $('family-after').value;
  if($('family-before') && !next.before) next.right = false;
  if($('family-uses')) next.uses = familyText($('family-uses').value,20).toLowerCase();
  if(next.repeat !== it.repeat) next.only = null;
  if(next.repeat === 'free'){
    next.repeat = 'once';
    next.by = $('family-by') ? $('family-by').value : familyAddDays(next.date || familyTodayKey(),6);
  }else next.by = '';
  if($('family-latest')) next.latest = familyReadTime('family-latest');
  if($('family-start')){
    const start = familyReadTime('family-start');
    if(start !== it.start){ next.start = start; if(start != null){ next.rule = null; next.times = null; } }
  }
  if($('family-before')){
    const before = $('family-before').value;
    next.before = before === 'time' ? '' : before;
    next.to = before === 'time' ? (familyReadTime('family-to') == null ? 18 * 60 : familyReadTime('family-to')) : it.hours ? it.to : null;
    if($('family-from')) next.from = familyReadTime('family-from');
    if(!it.hours && next.to != null && next.from != null && next.from >= next.to) next.from = null;
  }
  const at = familyReadTime('family-at'), day = familyUi.day, now = $('family-at') && (it.changes[day] && it.changes[day].start != null ? it.changes[day].start : it.deskAt && it.deskAt[day]);
  if(at != null && at !== now) next.changes = Object.assign({},it.changes,{[day]:Object.assign({},it.changes[day],{start:at})});
  return next;
}
async function familySaveEditor(){
  const it = familyReadEditor(), error = text=>{ $('family-error').textContent = text; };
  if(!it.name){ $('family-item-name').focus(); return error('Give it a name first.'); }
  if(it.repeat === 'weekly' && !it.days.length) return error('Choose at least one day.');
  if(it.after && it.after === it.before) return error('It cannot come both before and after.');
  if(it.kind === 'event' && it.start == null) return error('Choose a start time.');
  if(it.kind === 'event' && it.repeat === 'once' && !it.date) return error('Choose a date.');
  if($('family-by') && !(it.by > it.date)) return error('“Until” must be after “From”.');
  if(it.latest != null && it.latest <= it.start) return error(it.by ? '“Start by” must be after “not before”.' : 'The late start must be after the start.');
  if(it.repeat !== 'once' && !it.date) it.date = familyTodayKey();
  if(!it.id) it.id = shareRandomHex(6);
  // Somebody's own thing on either side becomes a family item first.
  const real = async id=>{ const own = /^own:([^:]+):(.+)$/.exec(id || ''); if(!own) return id || ''; const made = await familyAdopt(own[1],own[2]); return made ? made.id : ''; };
  const all = familyState().items, turned = it.before && it.after && familyLeadsTo(all.find(i=>i.id === it.before) || {},it.after,all);
  if(turned) return error('It cannot come both before and after.');
  const was = familyUi.afterWas || '', after = it.after == null ? was : it.after, tight = it.afterRight == null ? familyUi.afterRight : it.afterRight;
  it.before = await real(it.before);
  if(after !== was || tight !== familyUi.afterRight){
    const next = await real(after);
    for(const other of familyState().items) if(other.id !== it.id && (other.id === was || other.id === next)) await familyPutItem(Object.assign({},other,{before:other.id === next ? it.id : '',right:other.id === next && tight}));
  }
  await familyPutItem(it);
  familyUi.mode = 'days'; familyUi.item = null;
  familyApply();
  renderFamilySheet();
}
function familyChipTap(chip){
  const group = chip.parentNode.dataset.chips, id = chip.dataset.id, it = familyUi.item = familyReadEditor();
  if(group === 'days'){ const d = Number(id); it.days = (it.days.indexOf(d) >= 0 ? it.days.filter(x=>x !== d) : it.days.concat(d)).sort(); }
  else if(group === 'before-right') it.right = Boolean(id);
  else if(group === 'after-right') it.afterRight = Boolean(id);
  else if(group === 'who') it.who = !id ? [] : (it.who.indexOf(id) >= 0 ? it.who.filter(x=>x !== id) : it.who.concat(id));
  else if(group === 'doers'){
    const open = id === 'any' || id === 'auto';
    it.doers = id === 'all' ? [] : it.doers.indexOf(id) >= 0 ? it.doers.filter(x=>x !== id) : open ? [id] : it.doers.filter(x=>x !== 'any' && x !== 'auto').concat(id);
  }
  renderFamilyEditor();
}

function bindFamilyUi(){
  if(!$('settings-family')) return;
  $('settings-family-start').addEventListener('click',()=>void familyStart());
  $('settings-family-join').addEventListener('click',()=>void familyJoin());
  $('settings-family-open').addEventListener('click',()=>openFamilySheet());
  $('settings-family-add-person').addEventListener('click',()=>void familyEditPerson(''));
  $('settings-family-scan').addEventListener('click',()=>void startHouseholdAgendaQrScanner({family:true}));
  $('settings-family-people').addEventListener('click',event=>{ const b = event.target.closest('[data-family-person]'); if(b) void familyEditPerson(b.dataset.familyPerson); });
  $('settings-family-screens').addEventListener('click',async event=>{
    const b = event.target.closest('[data-family-screen]');
    if(!b || !window.confirm('Remove this screen? It stops showing the shared calendar.')) return;
    try{ await familyRemoveDevice(b.dataset.familyScreen); familyToast('screen removed'); }catch(_){ familyToast('could not remove; check the internet'); }
    syncFamilySettings();
  });
  $('settings-family-share').addEventListener('click',()=>{ familySetShare(!familyBridge().share); syncFamilySettings(); });
  $('settings-family-calendar-list').addEventListener('click',event=>{ const b = event.target.closest('[data-family-calendar]'); if(b) void toggleFamilyCalendar(b); });
  $('settings-family-calendar-connect').addEventListener('click',()=>openSettingsSection('settings-calendar-head'));
  $('settings-family-leave').addEventListener('click',async()=>{
    const last = !familyState().members.some(m=>m.pid && m.pid !== familyStore().principalId);
    if(!window.confirm(last ? 'Delete the shared calendar? Your own copies stay on this phone, and any screen stops.' : 'Leave the shared calendar? Your copies stay on this phone but stop matching.')) return;
    try{ await familyLeaveAsMember(); familyToast(last ? 'shared calendar deleted' : 'you left the shared calendar'); }catch(_){ familyToast('could not leave; check the internet'); }
    syncFamilySettings();
  });
  $('family-sheet-close').addEventListener('click',familyBack);
  $('family-sheet-add').addEventListener('click',()=>familyEdit());
  $('family-sheet').addEventListener('click',event=>{ if(event.target === event.currentTarget && !sheetBackdropArmed('family-sheet')) closeFamilySheet(); });
  $('family-body').addEventListener('click',event=>{
    const b = event.target.closest('button');
    if(!b) return;
    const d = b.dataset;
    if('person' in d){ familyUi.person = d.person; renderFamilySheet(); }
    else if('tick' in d){
      const me = familyMe(), row = familyDay(familyState(),familyTodayKey(),Date.now()).timed.concat(familyDay(familyState(),familyTodayKey(),Date.now()).anytime).find(r=>r.id === d.tick && r.key === d.day);
      const by = d.done ? '' : (row && row.doer && row.doer !== 'any' ? row.doer : (row && row.who.length === 1 ? row.who[0] : (me ? me.id : '')));
      void familyMark(d.tick,d.day,{done:d.done ? null : Date.now(),by}).then(()=>{ familyApply(); renderFamilySheet(); });
    }
    else if('open' in d) familyEdit(d.open,d.day);
    else if('hours' in d){ familyUi.item = Object.assign(familyReadEditor(),{hours:null,froms:{},tos:{}}); renderFamilyEditor(); }
    else if('unset' in d){ const it = familyReadEditor(), day = Object.assign({},it.changes[familyUi.day]); delete day.start; it.changes = Object.assign({},it.changes,{[familyUi.day]:day}); void familyPutItem(it).then(()=>{ familyApply(); familyBack(); }); }
    else if('kind' in d){ familyUi.item = Object.assign(familyReadEditor(),{kind:d.kind}); familyUi.fold = false; if(!familyUi.item.id) familyUi.item.doers = d.kind === 'job' ? ['any'] : []; if(d.kind === 'event' && familyUi.item.start == null) familyUi.item.start = 18 * 60; renderFamilyEditor(); }
    else if('pass' in d){ const on = familyUi.item.repeat === 'once' ? familyDateOf(familyUi.item) : familyUi.day; void familyMark(familyUi.item.id,on,{doer:d.pass}).then(()=>{ familyApply(); familyBack(); }); }
    else if('skip' in d){
      const it = familyUi.item;
      void familyPutItem(Object.assign({},it,{changes:Object.assign({},it.changes,{[familyUi.day]:{off:true}})})).then(()=>{ familyApply(); familyBack(); });
    }
    else if('save' in d) void familySaveEditor();
    else if('cancel' in d) familyBack();
    else if('delete' in d){
      if(d.delete !== 'sure'){ d.delete = 'sure'; b.textContent = 'tap again to delete for everyone'; return; }
      familyDeleteItem(familyUi.item.id); familyApply(); familyBack();
    }
    else if('id' in d) familyChipTap(b);
  });
  $('family-body').addEventListener('change',event=>{
    if(['family-repeat','family-before','family-after'].indexOf(event.target.id) < 0) return;
    const it = familyUi.item = familyReadEditor();
    if(it.repeat === 'weekly' && !it.days.length) it.days = [familyKeyDate(it.date || familyTodayKey()).getDay()];
    if(event.target.id === 'family-repeat' && it.by && it.latest == null) it.latest = Math.min(1435,it.start + 180);
    if(it.repeat === 'every' && it.every < 2) it.every = 7;
    renderFamilyEditor();
  });
  $('add-family-chips').addEventListener('click',event=>{ const chip = event.target.closest('[data-for]'); if(chip) familyAddTap(chip.dataset.for); });
  $('detail-family').addEventListener('click',()=>familyFromDetail());
  onFamilyChange(()=>{
    familyReadyNews();
    syncFamilySettings();
    if($('family-sheet').classList.contains('open') && familyUi.mode === 'days') renderFamilySheet();
  });
  syncFamilySettings();
}
async function familyLeaveAsMember(){
  const f = familyStore(), me = familyMe();
  if(me){ await familyPutMember(Object.assign({},me,{pid:''})); await familySyncNow(); }
  if(familyStore() === f) await familyLeave();
}

// ---- "for" in the Add form --------------------------------------------------------------------------

let familyAddFor = [];
function syncFamilyAdd(){
  const row = $('add-family');
  if(!row) return;
  const on = familyIsMember() && familyBridgeOn() && familyMe();
  row.hidden = !on;
  if(!on){ familyAddFor = []; return; }
  $('add-family-chips').innerHTML = familyChip('data-for=""',!familyAddFor.length,'just me') + familyChip('data-for="all"',familyAddFor[0] === 'all','everyone')
    + familyState().members.map(m=>familyChip(`data-for="${familyEsc(m.id)}"`,familyAddFor.indexOf(m.id) >= 0,`${familyFace(m)}${familyEsc(m.name)}`)).join('');
}
function familyAddTap(id){
  if(!id || id === 'all') familyAddFor = id ? ['all'] : [];
  else familyAddFor = familyAddFor.indexOf(id) >= 0 ? familyAddFor.filter(x=>x !== id) : familyAddFor.filter(x=>x !== 'all').concat(id);
  syncFamilyAdd();
}
function familyResetAdd(){ familyAddFor = []; syncFamilyAdd(); }
// Someone with a phone does the job; someone without one is who it is for.
function familyAddFields(event){
  if(!familyAddFor.length) return null;
  if(familyAddFor[0] === 'all') return event ? {who:[],doers:[]} : {who:[],doers:['any']};
  if(event) return {who:familyAddFor,doers:[]};
  const members = familyState().members, does = id=>{ const m = members.find(x=>x.id === id); return Boolean(m && m.pid); };
  return {who:familyAddFor.filter(id=>!does(id)),doers:familyAddFor.filter(does)};
}
// True when it was added for other people only, so it is not mine to list.
function familyTakeAdd(record){
  const fields = familyBridgeOn() ? familyAddFields(Boolean(record.appointment)) : null;
  if(!fields) return false;
  const me = familyMe(), h = normalize([record])[0];
  record.hid = h.hid;
  const mine = familyIsMine(familyNormalizeItem(Object.assign(familyFromHabit(h),fields)),me.id);
  familyResetAdd();
  if(mine){ setTimeout(()=>{ const saved = load().find(x=>x.hid === h.hid); if(saved) void familyShareHabit(saved,fields); },0); return false; }
  void familyPutItem(Object.assign(familyFromHabit(h),{t:'item',id:shareRandomHex(6)},familyHourTimes(h),fields));
  return true;
}

// ---- from an item's own page ------------------------------------------------------------------------

function syncFamilyDetail(h){
  const button = $('detail-family');
  if(!button) return;
  button.hidden = !h || !familyBridgeOn() || !familyMe();
  const id = button.hidden || familyOnlyMine(h.hid) ? '' : familyItemIdOf(h.hid);
  button.querySelector('span').textContent = id ? 'shared calendar details' : h && h.source === 'device' ? 'choose who it is for' : 'add to shared calendar';
  const own = document.querySelector('.detail-shared-display-control');
  if(own) own.hidden = !(familyIsMember() && familyBridge().share && !id);
}
// On my own cards: what a shared thing waits for, that it can start, or who else it is about.
let _familyCues = {state:null};
function familyCardPill(h,dayBase){
  if(!h || !familyBridgeOn() || !familyMe()) return '';
  const id = familyItemIdOf(h.hid);
  if(!id) return '';
  const state = familyState(), key = familyDayKey(dayBase == null ? Date.now() : dayBase), minute = Math.floor(Date.now() / 60000);
  if(_familyCues.state !== state || _familyCues.minute !== minute) _familyCues = {state,minute,days:{}};
  const day = _familyCues.days[key] || (_familyCues.days[key] = familyDay(state,key,Date.now()));
  const row = day.timed.concat(day.anytime).find(r=>r.id === id);
  if(!row || row.done) return '';
  const needs = familyNeedsText(row,state), ready = needs.indexOf('ready') === 0;
  if(needs){
    const wait = row.needs.find(n=>!n.done), who = wait && state.members.find(m=>m.id === wait.doer);
    return `<span class="context-pill family-cue${ready ? ' ready' : ''}" title="${familyEsc(needs)}">${who ? familyFace(who) : `<i class="ti ${ready ? 'ti-circle-check' : 'ti-users'}" aria-hidden="true"></i>`}<span>${familyEsc(ready ? 'ready' : `after ${wait.name}`)}</span></span>`;
  }
  if(row.doer === 'any') return '<span class="context-pill family-cue" title="anyone"><i class="ti ti-users" aria-hidden="true"></i><span>anyone</span></span>';
  const me = familyMe().id, others = state.members.filter(m=>m.id !== me && (m.id === row.doer || row.who.indexOf(m.id) >= 0));
  if(!others.length) return '';
  return `<span class="family-with" title="${familyEsc(others.map(m=>m.name).join(', '))}">${others.length === 1 ? familyNameHtml(others[0],familyEsc) : others.map(familyFace).join('')}</span>`;
}
// "Dinner is ready", once, when the last thing it waited for gets done elsewhere.
let _familyWaiting = null;
function familyReadyNews(){
  const me = familyIsMember() && familyMe();
  if(!me){ _familyWaiting = null; return; }
  const state = familyState(), day = familyDay(state,familyTodayKey(),Date.now()), waiting = {};
  for(const row of day.timed.concat(day.anytime)){
    if(!row.needs.length || row.done || row.past || !familyConcerns(row.item || row,row.key,me.id,null)) continue;
    const left = row.needs.some(n=>!n.done);
    waiting[row.id] = left;
    if(!left && _familyWaiting && _familyWaiting[row.id] && row.needs.some(n=>n.by !== me.id)) familyToast(`${row.name} is ready: ${row.needs.map(n=>n.name).join(', ')} done`);
  }
  _familyWaiting = waiting;
}
async function familyFromDetail(){
  const h = detailIdx == null ? null : load()[detailIdx];
  if(!h) return;
  let id = familyOnlyMine(h.hid) ? '' : familyItemIdOf(h.hid);
  if(!id){
    const me = familyMe();
    id = (await familyShareHabit(h,h.appointment ? {who:[],doers:[]} : {who:[],doers:[me.id]})).id;
    syncFamilyDetail(h);
  }
  openFamilySheet({item:id,fold:true});
}
document.addEventListener('DOMContentLoaded',bindFamilyUi);
