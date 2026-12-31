// The shared display: a clock, today's shared list, and a tick for what's done.
// It keeps the whole family calendar and works out each day by itself, so it
// runs for weeks with every phone off. Built for old, small devices: one page,
// no libraries, and the list is only touched when something really changed.

if(window.top !== window.self){ document.documentElement.textContent = ''; throw new Error('page_not_framable'); }

const SCREEN_PREFS_KEY = 'tings_family_screen_v1';
const SCREEN_WEATHER_KEY = 'tings_family_weather_v1';
const el = id=>document.getElementById(id);
let screenDay = '';            // '' follows today
let screenPerson = '';
let screenShowPast = false;
let screenLastHtml = {};
let screenDaySince = 0;
let screenStopJoin = null;
const hour24 = familyUses24();

function esc(value){
  return String(value == null ? '' : value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function paint(id,html){
  if(screenLastHtml[id] === html) return;
  screenLastHtml[id] = html;
  el(id).innerHTML = html;
}
function screenPrefs(){
  try{ return JSON.parse(localStorage.getItem(SCREEN_PREFS_KEY) || '{}') || {}; }catch(_){ return {}; }
}
function saveScreenPrefs(patch){
  try{ localStorage.setItem(SCREEN_PREFS_KEY,JSON.stringify(Object.assign(screenPrefs(),patch))); }catch(_){ }
  applyScreenPrefs();
}
function applyScreenPrefs(){
  const prefs = screenPrefs(), root = document.documentElement, alone = Boolean(familyStore()) && familyState().members.length < 2;
  if(prefs.size) root.setAttribute('data-size',prefs.size); else root.removeAttribute('data-size');
  root.classList.toggle('tight',window.innerWidth < (alone ? 26 : 36) * (parseFloat(getComputedStyle(root).fontSize) || 16));
  root.classList.toggle('alone',alone);
  root.classList.toggle('dark',prefs.theme === 'dark' || (prefs.theme !== 'light' && screenIsNight()));
}

function face(member,count){
  const part = count && count[1] ? Math.round(count[0] / count[1] * 100) : 0, color = esc(member.color);
  return `<span class="face"${count ? ` style="background:conic-gradient(${color} ${part}%,${color}40 0)"` : ''}><i style="background:${color}">${esc(member.emoji || member.name.slice(0,1).toUpperCase())}</i></span>`;
}

// ---- the clock in front: hidden from guests, and at night ------------------------------

const SCREEN_NIGHTS = {'':[22,6],'9':[21,6],'11':[23,7]};
let screenAwakeUntil = 0;
let screenTaps = [];
let screenHintTimer = null;
function screenIsNight(){
  const hours = SCREEN_NIGHTS[screenPrefs().night || ''], hour = new Date().getHours();
  return Boolean(hours) && (hour >= hours[0] || hour < hours[1]);
}
function cover(on){
  saveScreenPrefs({cover:on});
  if(on) closeSheet();
  closePad();
  el('cover-hint').classList.remove('on');
  screenTaps = [];
  draw();
}
// For the sky: when the sun rises and sets, and today's weather.
function screenSky(today){
  const saved = storedWeather(), index = saved && saved.days ? saved.days.indexOf(today) : -1;
  const at = (list,usual)=>{ const m = /T(\d\d):(\d\d)/.exec(list && list[index] || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : usual; };
  const rise = at(saved && saved.rise,390), set = at(saved && saved.set,1170);
  return {rise,set:set > rise + 200 ? set : rise + 780,code:index < 0 ? 0 : Number(saved.code[index]) || 0};
}
function drawCover(joined,today,clock,date,sky){
  const night = joined && screenIsNight() && Date.now() > screenAwakeUntil, hidden = joined && !night && Boolean(screenPrefs().cover);
  el('night').hidden = !night;
  if(night || hidden) closeSheet();
  if(night || (screenPad && screenPad.goal === 'open') !== hidden) closePad();
  el('cover').hidden = !hidden;
  el('cover').setAttribute('aria-label',`The list is hidden.${screenPrefs().code ? ' Tap to type the code.' : screenPrefs().hint === 'off' ? '' : ' Tap three times to show it.'}`);
  if(joined) el('home').hidden = night || hidden;
  if(night){
    paint('night-clock',esc(clock)); paint('night-date',esc(date));
    // Never the same dots all night.
    const minute = new Date().getMinutes();
    for(const id of ['night-clock','night-date']) el(id).style.transform = `translate(${minute % 7 - 3}vw,${(minute % 5 - 2) * 2}vh)`;
  }
  if(!hidden) return;
  paint('cover-clock',esc(clock)); paint('cover-date',esc(date)); paint('cover-weather',esc(sky));
  const canvas = el('scene'), box = el('cover').getBoundingClientRect(), dense = Math.min(2,window.devicePixelRatio || 1);
  canvas.width = Math.round(box.width * dense); canvas.height = Math.round(box.height * dense);
  const now = new Date();
  familyScene(canvas.getContext('2d'),canvas.width,canvas.height,familyDayNumber(today) % 997,now.getHours() * 60 + now.getMinutes(),screenSky(today));
}
// At night the first touch only wakes the screen, for a minute.
window.addEventListener('pointerdown',event=>{
  const asleep = !el('night').hidden;
  screenAwakeUntil = Date.now() + 60 * 1000;
  screenTouched = Date.now();
  if(!asleep) return;
  event.stopPropagation(); event.preventDefault();
  // The click that follows must not land on what appears now.
  setTimeout(draw,350);
  setTimeout(draw,61 * 1000);
},true);
function tapCover(){
  if(screenPrefs().code){ openPad('open'); return; }
  const now = Date.now();
  screenTaps = screenTaps.filter(at=>now - at < 1200).concat(now);
  if(screenTaps.length >= 3){ cover(false); return; }
  if(screenPrefs().hint === 'off') return;
  el('cover-hint').classList.add('on');
  clearTimeout(screenHintTimer);
  screenHintTimer = setTimeout(()=>el('cover-hint').classList.remove('on'),3000);
}

// ---- the code that opens the lock ------------------------------------------------------

// Five wrong tries are free. Then each one costs a wait: 1, 2, 4, 8, 15 minutes.
let screenPad = null;
let screenPadTimer = null;
const screenCodeHash = (salt,code)=>shareSha256Hex(`${salt}:${code}`);
const screenWaitFor = wrong=>wrong < 5 ? 0 : Math.min(15,2 ** (wrong - 5)) * 60000;
function screenCodeWait(){
  const prefs = screenPrefs();
  return Math.max(0,Math.min((prefs.wrongUntil || 0) - Date.now(),screenWaitFor(prefs.wrong || 0)));
}
function openPad(goal){
  screenPad = {goal,typed:'',first:'',say:''};
  drawPad();
}
function closePad(){
  clearTimeout(screenPadTimer);
  screenPad = null;
  el('pad').hidden = true;
  el('cover').classList.remove('typing');
}
function drawPad(){
  const pad = screenPad, wait = pad.goal === 'open' ? screenCodeWait() : 0;
  paint('pad-title',esc(wait ? `Try again in ${Math.ceil(wait / 60000)} min` : pad.say || (pad.goal === 'open' ? 'Type the code' : pad.first ? 'Type it once more' : 'Choose 4 digits')));
  paint('pad-help',wait ? 'Forgot it? On a phone, open Settings → Shared calendar, remove this display, then add it again.' : '');
  paint('pad-dots','<i class="on"></i>'.repeat(pad.typed.length) + '<i></i>'.repeat(4 - pad.typed.length));
  el('pad').classList.toggle('waiting',wait > 0);
  el('pad').hidden = false;
  el('cover').classList.toggle('typing',pad.goal === 'open');
  // Left alone, it goes away by itself.
  clearTimeout(screenPadTimer);
  screenPadTimer = setTimeout(()=>{ if(screenPad === pad) closePad(); },30000);
}
function pressPad(key){
  const pad = screenPad;
  if(!pad || pad.busy) return;
  if(key === 'close'){ closePad(); if(pad.goal === 'set') openOptions(); return; }
  if(key === 'back') pad.typed = pad.typed.slice(0,-1);
  else if(pad.goal !== 'open' || !screenCodeWait()){ pad.typed += key; pad.say = ''; }
  drawPad();
  if(pad.typed.length === 4){ pad.busy = true; void donePad(pad); }
}
async function donePad(pad){
  const prefs = screenPrefs(), typed = pad.typed;
  if(pad.goal === 'open'){
    const right = await screenCodeHash(prefs.code.salt,typed) === prefs.code.hash;
    if(screenPad !== pad) return;
    const wrong = right ? 0 : (prefs.wrong || 0) + 1;
    saveScreenPrefs({wrong,wrongUntil:right ? 0 : Date.now() + screenWaitFor(wrong)});
    if(right){ cover(false); return; }
    pad.say = 'That is not the code';
  }else if(!pad.first) pad.first = typed;
  else if(pad.first !== typed){ pad.first = ''; pad.say = 'Not the same. Choose 4 digits'; }
  else{
    const salt = shareRandomHex(8), hash = await screenCodeHash(salt,typed);
    if(screenPad !== pad) return;
    saveScreenPrefs({code:{salt,hash},wrong:0,wrongUntil:0});
    closePad();
    openOptions();
    return;
  }
  pad.typed = '';
  pad.busy = false;
  drawPad();
}
window.addEventListener('keydown',event=>{
  if(!screenPad) return;
  const key = /^\d$/.test(event.key) ? event.key : event.key === 'Backspace' ? 'back' : event.key === 'Escape' ? 'close' : '';
  if(key){ event.preventDefault(); pressPad(key); }
});

// ---- drawing ---------------------------------------------------------------------

const SCREEN_TICK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const canTick = row=>row.canDone && row.key <= familyDayKey(Date.now());
function drawRow(row,state,index){
  const people = familyRowPeople(row,state.members), one = people.length === 1 && state.members.find(m=>m.id === people[0]);
  const busy = row.kind === 'busy', tick = canTick(row), cls = ['row'];
  if(row.done) cls.push('done');
  if(busy) cls.push('busy');
  if(row.urgent) cls.push('urgent'); else if(row.now) cls.push('now'); else if(row.past && row.canDone && !row.done) cls.push('missed');
  const mark = row.done ? SCREEN_TICK : row.emoji ? esc(row.emoji) : busy ? '🔒' : row.kind === 'event' ? '📅' : '';
  const tile = `<i${mark ? '' : ' class="todo"'}${one && !busy ? ` style="--who:${esc(one.color)}2b"` : ''}>${mark}</i>`;
  const time = row.start == null ? '' : `<time>${esc(familyClock(row.start,hour24))}${busy ? ' ' : '<small>'}${esc(familySpanText(row,hour24))}${busy ? '' : '</small>'}</time>`;
  // Being busy is background: one line.
  const about = familyRowHtml(row,state,hour24,esc), words = busy ? `<b>${esc(row.name)}${about ? `&ensp;·&ensp;${about}` : ''}</b>` : `<b>${esc(row.name)}</b><small>${about}</small>`;
  return `<div class="${cls.join(' ')}"><button type="button" class="tile" ${tick ? `data-tick="${index}" aria-label="${row.done ? 'Not done' : 'Done'}: ${esc(row.name)}"` : `data-open="${index}" aria-hidden="true" tabindex="-1"`}>${tile}</button>`
    + `<button type="button" class="what" data-open="${index}"><span>${words}</span>${time}</button></div>`;
}

// As many columns as fit. Down the first one, then the next; the rest is below.
function layList(parts){
  const list = el('list'), rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16, height = list.clientHeight;
  const columns = Math.max(1,Math.min(3,Math.floor(list.clientWidth / (rem * 20))));
  const key = `${columns}|${height}|${parts.join('')}`;
  if(screenLastHtml.list === key) return;
  screenLastHtml.list = key;
  const page = ()=>{ const p = document.createElement('div'); p.className = 'page'; for(let i = 0;i < columns;i++) p.appendChild(document.createElement('div')); list.appendChild(p); return p; };
  list.textContent = '';
  let at = page(), column = 0, used = 0;
  at.children[0].innerHTML = parts.join('');
  if(columns === 1) return;
  const nodes = [...at.children[0].children], tops = nodes.map(n=>n.offsetTop), end = at.children[0].offsetHeight;
  const heights = nodes.map((n,i)=>(i + 1 < nodes.length ? tops[i + 1] : tops[0] + end) - tops[i]);
  nodes.forEach((node,i)=>{
    // A heading stays with what is under it.
    const need = heights[i] + (node.tagName === 'H2' ? heights[i + 1] || 0 : 0);
    if(used && used + need > height + 6){
      used = 0;
      if(++column === columns){ at = page(); column = 0; }
    }
    at.children[column].appendChild(node);
    used += heights[i];
  });
}

let screenRows = [];
let screenTouched = 0;
let screenJustDone = {};     // ticked a moment ago: stays in its place until the hand is gone
let screenSettle = null;
function draw(){
  const store = familyStore();
  const joined = Boolean(store);
  el('home').hidden = !joined;
  el('join').hidden = joined;
  applyScreenPrefs();
  const now = Date.now(), date = new Date(now), today = familyDayKey(now), state = joined ? familyState() : null;
  const clock = familyClock(date.getHours() * 60 + date.getMinutes(),hour24).replace(/ [ap]m$/,'');
  drawCover(joined,today,clock,date.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'}),joined ? weatherText(state,today) : '');
  if(!joined){
    // Taken out of the family: the next one starts without the old lock.
    if(screenPrefs().cover || screenPrefs().code){ closePad(); saveScreenPrefs({cover:false,code:null,wrong:0,wrongUntil:0}); }
    if(!screenStopJoin) join();
    return;
  }
  if(screenStopJoin){ screenStopJoin(); screenStopJoin = null; }
  if(el('home').hidden) return;
  // A wall screen goes back to today by itself.
  if((screenDay || screenPerson || screenShowPast) && now - screenDaySince > 3 * 60 * 1000){ screenDay = ''; screenPerson = ''; screenShowPast = false; }
  if(screenDay && screenDay <= today) screenDay = '';
  const key = screenDay || today, day = familyDay(state,key,now), shownDate = familyKeyDate(key).toLocaleDateString(undefined,screenDay ? {weekday:'short'} : {weekday:'short',month:'short',day:'numeric'});
  paint('clock',esc(clock));
  paint('date',esc(screenDay ? `Tomorrow, ${shownDate}` : shownDate));
  paint('weather',esc(weatherText(state,key)));
  paint('day',screenDay ? 'Today' : 'Tomorrow');

  const counts = {};
  for(const row of day.timed.concat(day.anytime)){
    if(!row.canDone) continue;
    for(const id of familyRowPeople(row,state.members)){
      counts[id] = counts[id] || [0,0];
      counts[id][1] += 1;
      if(row.done) counts[id][0] += 1;
    }
  }
  el('people').hidden = state.members.length < 2;
  paint('people',state.members.map(m=>`<button type="button" data-person="${esc(m.id)}" class="${screenPerson === m.id ? 'on' : ''}" aria-pressed="${screenPerson === m.id}" aria-label="${esc(m.name)}${counts[m.id] ? `, ${counts[m.id][0]} of ${counts[m.id][1]} done` : ''}">${face(m,counts[m.id] || [0,0])}${screenPerson === m.id ? esc(m.name) : ''}</button>`).join(''));

  const alert = familyAlertText(state,day,now,hour24);
  el('alert').hidden = !alert;
  paint('alert',esc(alert));

  const mine = row=>!screenPerson || familyRowPeople(row,state.members).indexOf(screenPerson) >= 0 || row.doer === screenPerson
    || (row.kind === 'event' && familyIncludes(row,screenPerson)) || (row.doer === 'any');
  const over = row=>day.today && (row.done ? !screenJustDone[`${row.id}|${row.key}`] : row.past && !row.canDone);
  const timed = day.timed.filter(mine), anytime = day.anytime.filter(mine), finished = timed.concat(anytime).filter(over);
  const first = timed.filter(row=>!over(row)), any = anytime.filter(row=>!over(row));
  screenRows = first.concat(any,screenShowPast ? finished : []);
  const parts = first.map((row,i)=>drawRow(row,state,i));
  if(any.length) parts.push(`<h2>${day.today ? 'Any time today' : 'Any time'}</h2>`,...any.map((row,i)=>drawRow(row,state,first.length + i)));
  if(!parts.length) parts.push(`<p class="empty">${state.items.length || Object.keys(state.plans).length ? (finished.length ? 'All done for today.' : day.today ? 'Nothing else today.' : 'Nothing planned.') : 'Add events and jobs from Settings → Shared calendar on a phone. They appear here.'}</p>`);
  if(finished.length) parts.push(`<button type="button" class="quiet finished" data-past>${screenShowPast ? 'hide finished' : `${finished.length} finished`}</button>`,...(screenShowPast ? finished.map((row,i)=>drawRow(row,state,first.length + any.length + i)) : []));
  layList(parts);
}

// ---- weather ------------------------------------------------------------------------

function weatherIcon(code){
  if(code === 0) return '☀️';
  if(code <= 2) return '⛅';
  if(code === 3) return '☁️';
  if(code <= 48) return '🌫️';
  if(code >= 71 && code <= 77 || code === 85 || code === 86) return '🌨️';
  if(code >= 95) return '⛈️';
  return '🌧️';
}
function storedWeather(){
  try{ return JSON.parse(localStorage.getItem(SCREEN_WEATHER_KEY) || 'null'); }catch(_){ return null; }
}
function weatherText(state,key){
  const saved = storedWeather(), index = saved && saved.days ? saved.days.indexOf(key) : -1;
  if(!state.info.home || index < 0) return '';
  const fresh = key === familyDayKey(Date.now()) && Date.now() - saved.at < 3 * 3600000;
  return `${weatherIcon(saved.code[index])} ${fresh ? `${Math.round(saved.now)}°  ·  ` : ''}${Math.round(saved.high[index])}°/${Math.round(saved.low[index])}°`;
}
async function refreshWeather(){
  const store = familyStore(), home = store && familyState().info.home, saved = storedWeather();
  if(!home || navigator.onLine === false) return;
  const place = `${home.lat},${home.lon},${home.units}`;
  if(saved && saved.place === place && saved.rise && Date.now() - saved.at < 3600000) return;
  try{
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${home.lat}&longitude=${home.lon}&current=temperature_2m&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset&forecast_days=${FAMILY_DAYS + 1}&timezone=auto${home.units === 'us' ? '&temperature_unit=fahrenheit' : ''}`,{credentials:'omit',referrerPolicy:'no-referrer'});
    if(!res.ok) return;
    const body = await res.json();
    localStorage.setItem(SCREEN_WEATHER_KEY,JSON.stringify({place,at:Date.now(),now:body.current.temperature_2m,days:body.daily.time,
      code:body.daily.weather_code,high:body.daily.temperature_2m_max,low:body.daily.temperature_2m_min,rise:body.daily.sunrise || [],set:body.daily.sunset || []}));
    draw();
  }catch(_){ /* The last forecast stays until the next try. */ }
}

// ---- touching -------------------------------------------------------------------------

async function tick(row){
  const slot = `${row.id}|${row.key}`;
  if(row.done) delete screenJustDone[slot]; else screenJustDone[slot] = true;
  await familyMark(row.id,row.key,{done:row.done ? null : Date.now(),by:row.done ? '' : (row.doer && row.doer !== 'any' ? row.doer : (row.who.length === 1 ? row.who[0] : ''))});
  draw();
  settle();
  screenDeskNews += 1; screenPlan();
}
// Nothing moves under a hand that is still ticking.
function settle(){
  clearTimeout(screenSettle);
  screenSettle = setTimeout(()=>{
    if(Date.now() - screenTouched < 5000){ settle(); return; }
    screenJustDone = {};
    draw();
  },6000);
}

let screenOpenRow = null;
function openRow(row){
  screenOpenRow = row;
  const state = familyState(), adults = state.members.filter(m=>!familyIsChild(m)), family = !row.own;
  const when = row.start == null ? 'any time' : `${familyClock(row.start,hour24)} to ${familyClock(row.end,hour24)}`;
  const canPass = family && !(row.item && row.item.ghost) && (row.doer || row.kind === 'job' && row.who.length === 1) && adults.length > 1;
  el('sheet-card').innerHTML = `<h2>${esc(`${row.emoji ? row.emoji + ' ' : ''}${row.name}`)}</h2><p>${esc(when)}</p><p>${familyRowHtml(row,state,hour24,esc)}</p>${row.note ? `<p>${esc(row.note)}</p>` : ''}`
    + (canPass ? `<h3>${row.kind === 'job' ? 'Who does it' : 'Who takes this'}${row.key === familyDayKey(Date.now()) ? ' today' : ' that day'}</h3><div class="choices">${adults.map(m=>`<button type="button" data-doer="${esc(m.id)}" class="${row.doer === m.id ? 'on' : ''}">${face(m)}${esc(m.name)}</button>`).join('')}</div>` : '')
    + (row.canDone && row.key <= familyDayKey(Date.now()) ? `<button type="button" class="wide main" data-done>${row.done ? 'not done after all' : 'done'}</button>` : '')
    + (row.canDone && !row.done && row.key <= familyDayKey(Date.now()) ? '<button type="button" class="wide" data-later>not today</button>' : '')
    + '<button type="button" class="wide quiet" data-close>close</button>';
  el('sheet').hidden = false;
}
function openOptions(){
  screenOpenRow = null;
  const prefs = screenPrefs(), store = familyStore();
  const choice = (name,value,label)=>`<button type="button" data-pref="${name}" data-value="${value}" class="${(prefs[name] || '') === value ? 'on' : ''}">${label}</button>`;
  const age = store.lastOk ? Math.round((Date.now() - store.lastOk) / 60000) : null;
  el('sheet-card').innerHTML = `<h2>This display</h2><p>${age == null ? 'Not connected yet' : (age < 3 || familyIsLive() ? 'Up to date' : `Last connected ${age < 90 ? age + ' min' : Math.round(age / 60) + ' h'} ago. It keeps working without the internet.`)}</p>`
    + `<h3>Text size</h3><div class="choices">${choice('size','s','small')}${choice('size','','normal')}${choice('size','l','large')}${choice('size','xl','largest')}</div>`
    + `<h3>Colours</h3><div class="choices">${choice('theme','','dark at night')}${choice('theme','light','light')}${choice('theme','dark','dark')}</div>`
    + `<h3>Only a dim clock at night</h3><div class="choices">${choice('night','9','9 pm to 6 am')}${choice('night','','10 pm to 6 am')}${choice('night','11','11 pm to 7 am')}${choice('night','off','never')}</div>`
    + `<h3>Opening the lock</h3><div class="choices"><button type="button" data-open-by="taps" class="${prefs.code ? '' : 'on'}">three taps</button><button type="button" data-open-by="code" class="${prefs.code ? 'on' : ''}">4-digit code</button></div>`
    + (prefs.code ? '<div class="choices"><button type="button" data-open-by="new">change the code</button></div>'
      : `<h3>After one tap on the lock screen</h3><div class="choices">${choice('hint','','say how to open it')}${choice('hint','off','say nothing')}</div>`)
    + '<button type="button" class="wide quiet" data-leave>remove this display from the calendar</button><button type="button" class="wide" data-close>close</button>';
  el('sheet').hidden = false;
}
function closeSheet(){ el('sheet').hidden = true; screenOpenRow = null; }

document.addEventListener('click',event=>{
  const hit = event.target.closest('button');
  if(event.target === el('sheet')) return closeSheet();
  if(!hit) return;
  screenDaySince = Date.now();
  const data = hit.dataset;
  if(data.tick != null) void tick(screenRows[data.tick]);
  else if(data.open != null) openRow(screenRows[data.open]);
  else if(hit.id === 'day'){ screenDay = screenDay ? '' : familyAddDays(familyDayKey(Date.now()),1); screenShowPast = false; draw(); el('list').scrollTop = 0; }
  else if(hit.id === 'cover-on') cover(true);
  else if(hit.id === 'cover') tapCover();
  else if(data.person){ screenPerson = screenPerson === data.person ? '' : data.person; draw(); }
  else if('past' in data){ screenShowPast = !screenShowPast; draw(); }
  else if('done' in data){ const row = screenOpenRow; closeSheet(); void tick(row); }
  else if('later' in data){ const row = screenOpenRow; closeSheet(); void familyMark(row.id,row.key,{skip:familyDayKey(Date.now())}).then(()=>{ draw(); screenDeskNews += 1; screenPlan(); }); }
  else if(data.doer){ const row = screenOpenRow; closeSheet(); void familyMark(row.id,row.key,{doer:data.doer}).then(()=>{ draw(); screenDeskNews += 1; screenPlan(); }); }
  else if(data.pref){ saveScreenPrefs({[data.pref]:data.value}); draw(); openOptions(); }
  else if(data.key) pressPad(data.key);
  else if(data.openBy){
    if(data.openBy === 'taps'){ saveScreenPrefs({code:null,wrong:0,wrongUntil:0}); openOptions(); }
    else if(data.openBy === 'new' || !screenPrefs().code) openPad('set');
  }
  else if('close' in data) closeSheet();
  else if('leave' in data){
    if(data.leave === 'sure') familyLeave().catch(()=>{ hit.textContent = 'could not remove; check the internet'; }).then(closeSheet);
    else{ data.leave = 'sure'; hit.textContent = 'tap again to remove'; }
  }
  else if(hit.id === 'more') openOptions();
  else if(hit.id === 'join-again') join();
  else if(hit.id === 'join-full'){
    if(screenStopJoin) screenStopJoin();
    try{ localStorage.removeItem('tings_family_screen'); }catch(_){ }
    location.href = './index.html';
  }
});

// ---- joining ----------------------------------------------------------------------------

function join(){
  if(screenStopJoin) screenStopJoin();
  el('join-again').hidden = true;
  screenStopJoin = familyStartJoin('screen',step=>{
    if(step.state === 'making') el('join-status').textContent = 'Making a code…';
    else if(step.state === 'ready'){
      familyQrSvg(step.href).then(svg=>{
        el('join-qr').innerHTML = svg;
        el('join-code').textContent = step.code;
        el('join-status').textContent = '';
      }).catch(()=>{ el('join-status').textContent = 'Could not show a code. Try again.'; el('join-again').hidden = false; });
    }else if(step.state === 'joined'){
      el('join-qr').innerHTML = ''; el('join-code').textContent = '';
      el('join-status').textContent = 'Getting the shared calendar…';
      try{ localStorage.setItem('tings_family_screen','1'); }catch(_){ }
    }else{
      el('join-qr').innerHTML = ''; el('join-code').textContent = '';
      el('join-status').textContent = step.state === 'expired' ? 'That code ran out.' : 'Could not connect. Check the internet.';
      el('join-again').hidden = false;
    }
  });
}

// ---- planning for people whose phone is away ---------------------------------------------------

const SCREEN_DESK_KEY = 'tings_family_desk_v1';
let screenDesk = null;
let screenDeskSeen = '';
let screenDeskNews = 1;
let screenDeskTimer = null;
let screenDeskRest = {until:0,news:0};
function screenDeskStore(){
  try{ return JSON.parse(localStorage.getItem(SCREEN_DESK_KEY) || 'null') || {}; }catch(_){ return {}; }
}
// Times moving along with the clock are shown here at once; phones get them with
// the next real change, or after half an hour.
const SCREEN_DRIFT_MS = 30 * 60000;
const screenToldAt = {};
function screenFirm(plan){
  const waited = familyState().items.filter(i=>i.before).map(i=>Object.keys(plan.fam || {}).filter(slot=>slot.indexOf(`${i.id}|`) === 0).sort().map(slot=>[slot,Math.ceil(plan.fam[slot][1] / 15)]));
  return JSON.stringify([Object.keys(plan.days || {}).sort().map(key=>[key,plan.days[key].filter(c=>c[0] !== 'busy' && c[0] !== 'gap').map(c=>JSON.stringify([c[1],c[2],c[3],c[6]])).sort()]),Object.keys(plan.fam || {}).sort(),waited,plan.defs,plan.open,familyPlanOrder(plan,familyDayKey(Date.now()))]);
}
// A plan that came out the same is kept, but is no news for the phones.
function screenSettled(rid,data){
  const f = familyStore(), had = f.records[rid], plain = d=>JSON.stringify(Object.assign({},d,{at:0,sig:''}));
  if(data.t === 'plan' && had && had.data && !f.outbox[rid] && plain(had.data) === plain(data)){ had.data = data; familySave(); return; }
  if(data.t === 'plan'){
    if(had && had.data && !f.outbox[rid] && Date.now() - screenToldAt[rid] < SCREEN_DRIFT_MS && screenFirm(had.data) === screenFirm(data)){ had.data = data; familySave(); return; }
    screenToldAt[rid] = Date.now();
  }
  familyPut(rid,'desk',data);
}
// The planner is big, so it only lives while there is something to work out. When
// things will stop fitting in a few minutes, it works that out ahead; that plan
// takes over at its minute, unless something changed until then.
const SCREEN_AHEAD_MAX = 10;
let screenDeskTook = 60000;
let screenDeskNext = null;
const screenWake = at=>`${screenDeskNews}|${familyWakeKey(familyState(),at)}`;
function screenDue(){
  const now = Date.now();
  if(screenWake(now) !== screenDeskSeen) return {at:now,ahead:false};
  if(screenDeskNext) return null;
  for(let n = 1;n <= Math.min(SCREEN_AHEAD_MAX,Math.ceil(screenDeskTook * 1.3 / 60000));n++){
    const at = (Math.floor(now / 60000) + n) * 60000 + 1;
    if(screenWake(at) !== screenDeskSeen) return {at,ahead:true};
  }
  return null;
}
function screenPlan(){
  if(!familyStore() || typeof Worker !== 'function') return;
  if(screenDeskNext && screenDeskNext.news !== screenDeskNews) screenDeskNext = null;
  if(screenDesk && screenDesk.ahead && screenDesk.news !== screenDeskNews) screenDesk.stop();
  if(screenDesk || screenDeskTimer) return;
  if(screenDeskNext && screenDeskNext.at <= Date.now() + 1000){
    const next = screenDeskNext;
    screenDeskNext = null;
    for(const put of next.puts) screenSettled(put.rid,put.data);
    screenDeskSeen = screenWake(next.at);
    draw();
  }
  // A slow device that needs a minute or two rests in between, unless something really changed.
  if(performance.now() < screenDeskRest.until && screenDeskNews === screenDeskRest.news || !screenDue()) return;
  screenDeskTimer = setTimeout(()=>{
    screenDeskTimer = null;
    const due = familyStore() && screenDue();
    if(!due) return;
    const {at,ahead} = due, news = screenDeskNews, began = performance.now(), puts = [];
    if(!ahead) screenDeskSeen = screenWake(at);
    let desk = null;
    try{ desk = screenDesk = new Worker('./js/family-planner-worker.js'); }catch(_){ return; }
    const stop = ()=>{ clearTimeout(limit); desk.terminate(); if(screenDesk === desk) screenDesk = null; };
    const limit = setTimeout(stop,10 * 60000);
    Object.assign(desk,{ahead,news,stop});
    desk.onerror = stop;
    desk.onmessage = event=>{
      const message = event.data || {};
      if(!familyStore() || screenDesk !== desk) return stop();
      if(message.put){ if(ahead) puts.push(message.put); else{ screenSettled(message.put.rid,message.put.data); draw(); } return; }
      if(!message.done) return;
      if(message.weather) try{ localStorage.setItem(SCREEN_DESK_KEY,JSON.stringify(message.weather)); }catch(_){ }
      if(message.error) console.warn('[family] planning failed',message.error);
      stop();
      const took = performance.now() - began;
      if((message.log || []).length) screenDeskTook = took;
      screenDeskRest = {until:performance.now() + 3 * took,news};
      if(ahead) screenDeskNext = message.error ? null : {at,news,puts};
      // What is still late now cannot move; looking again would change nothing.
      else if(!message.error) screenDeskSeen = `${news}|${familyWakeKey(familyState(),at)}`;
      screenPlan();
    };
    desk.postMessage({family:familyStore(),weather:screenDeskStore(),online:navigator.onLine !== false,now:ahead ? at : Date.now(),ahead});
  },3000);
}

// ---- staying current ------------------------------------------------------------------------

function beat(force){
  if(!familyStore()) return;
  if(force || familyCheckDue(Date.now())) familySyncNow().catch(()=>{});
  void refreshWeather();
}
onFamilyChange(reason=>{
  if(reason === 'removed' || reason === 'left'){
    try{ localStorage.removeItem(SCREEN_WEATHER_KEY); localStorage.removeItem(SCREEN_DESK_KEY); }catch(_){ }
    screenLastHtml = {};
    closeSheet();
  }
  if(reason !== 'ok' && reason !== 'error') draw();
  if(reason === 'joined'){ void refreshWeather(); settleIn(14); }
  if(reason === 'data' || reason === 'joined'){ screenDeskNews += 1; screenPlan(); }
});
// Just joined: the phones send their lists in the next moments, so look often.
function settleIn(times){
  if(!familyStore() || familyIsLive()) return;
  beat(true);
  if(times > 0) setTimeout(()=>settleIn(times - 1),8000);
}
function minute(){
  draw();
  screenPlan();
  beat(false);
  setTimeout(minute,60000 - Date.now() % 60000 + 50);
}
// Where the browser allows it, the screen stays on.
function stayAwake(){
  if(navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').catch(()=>{});
}
window.addEventListener('resize',()=>draw());
window.addEventListener('online',()=>familySyncSoon(true));
document.addEventListener('visibilitychange',()=>{ if(!document.hidden){ draw(); beat(); stayAwake(); } });
document.addEventListener('click',stayAwake,{once:true});
minute();
familySyncSoon(true);
stayAwake();
if(globalThis.TingsNative && globalThis.TingsNative.finishLaunch) globalThis.TingsNative.finishLaunch(true).catch(()=>{});
if('serviceWorker' in navigator && location.protocol === 'https:' && !(globalThis.TingsNative && globalThis.TingsNative.isNative)){
  navigator.serviceWorker.register('./family-sw.js',{scope:'./family-display.html'}).catch(()=>{});
}
