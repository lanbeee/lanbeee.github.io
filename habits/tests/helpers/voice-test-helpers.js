// A home page with one of everything, at Wednesday 4 March 2026, 10 AM New York.
const { chromium, webkit, firefox } = require('playwright');
const { BASE, baseHabit } = require('./planner-test-helpers');

const NOW = '2026-03-04T10:00:00-05:00';
const launchVoiceBrowser = () => ({ chromium, webkit, firefox })[process.env.BROWSER || 'chromium'].launch();

// Options are Playwright's, and `init`: a function that runs before the page's own scripts.
// `outside` adds a home city with a forecast, opening hours, travel times and the
// weather profile "Comfy". Nothing is fetched then.
// `evening` is the same day at 9 PM, after the morning's plan: some of it is done,
// some was missed, and some no longer fits.
// `phone` is the phone app with notifications allowed, so reminders can be set.
const EVENING = '2026-03-04T21:00:00-05:00';
async function openVoicePage(browser, { init, outside = false, evening = false, phone = false, ...options } = {}){
  const context = await browser.newContext({
    serviceWorkers:'block', timezoneId:'America/New_York', locale:'en-US',
    viewport:{ width:390, height:844 }, reducedMotion:'reduce', ...options
  });
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => { if(/\[tings voice\]/.test(message.text()))page.problems.push(message.text()); });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(() => {
    localStorage.setItem('tings_coach_essentials_v2', 'done');
    localStorage.setItem('tings_coach_install_v2', 'done');
  });
  if(init)await page.addInitScript(init);
  if(outside)await context.route(url => !/^(?:127\.0\.0\.1|localhost)$/.test(url.hostname), route => route.abort());
  await page.goto(process.env.HABITS_URL || BASE, { waitUntil:'load' });
  await page.waitForFunction(() => window.tingsLoadAssistant?.loaded && window.tingsVoice);
  const day = { base:baseHabit({ createdAt:0 }), outside, evening };
  if(evening)await page.clock.setFixedTime(new Date(NOW.replace('T10', 'T07')));
  await page.evaluate(makeDay, day);
  if(evening){
    await page.clock.setFixedTime(new Date(EVENING));
    await page.evaluate(makeEvening);
  }
  if(phone)await page.evaluate(() => {
    window.TingsNative = { isNative:true, platform:'ios', notifications:{ permissions:async () => ({ display:'granted' }), exactAlarmPermission:async () => ({ exact_alarm:'granted' }) } };
  });
  await page.evaluate(makeFacts);
  await page.evaluate(makeLab);
  return page;
}

async function makeDay({ base, outside, evening }){
    const now = Date.now(), today = new Date(now).setHours(0, 0, 0, 0);
    const day = n => { const at = new Date(today); at.setDate(at.getDate() + n); return at.getTime(); };
    const done = (n, hour = 8) => ({ ts:new Date(day(-n)).setHours(hour, 0, 0, 0), type:'log' });
    const habit = (hid, name, target, more = {}) => ({ ...base, hid, name, type:'keepup', target, ...more });
    const task = (hid, name, due, more = {}) => ({ ...base, hid, name, type:'task', target:null, dueDate:due == null ? null : day(due), ...more });
    const event = (hid, name, on, startMinute, minutes, more = {}) => ({ ...base, hid, name, type:'task', target:null, durationMinutes:minutes, ...more,
      appointment:{ repeat:'once', startDate:dateKey(day(on)), until:'', weekdays:[], ordinalWeekdays:[], startMinute, exceptions:{}, ...more.appointment } });
    updateSortSetting({ topics:['Health', 'Work', 'Home', 'Errands'], locations:[
      { id:'home', name:'Home', lat:40.7, lng:-74, type:'home' }, { id:'office', name:'Office', lat:40.75, lng:-73.98 },
      { id:'gym', name:'Gym', lat:40.71, lng:-74.01 }, { id:'super', name:'Supermarket', lat:40.72, lng:-74.02 }] });
    save([
      task('groceries', 'Buy groceries', 1, { topics:['Errands'], durationMinutes:45, locationIds:['super'], anywhereAllowed:false }),
      task('rent', 'Pay rent', 5, { priority:1, durationMinutes:10, topics:['Home'] }),
      task('passport', 'Renew passport', null, { durationMinutes:60 }),
      task('mom', 'Call mom', -2, { durationMinutes:20 }),
      task('flights', 'Book flights', 2, { priority:0, durationMinutes:30 }),
      task('report', 'Finish report', 0, { priority:1, durationMinutes:90, topics:['Work'], breakable:true }),
      task('expenses', 'Submit expenses', -5, { priority:4, durationMinutes:15, topics:['Work'] }),
      task('milk', 'Buy milk', -3, { logs:[done(3)], lastLog:done(3).ts }),
      habit('stretch', 'Stretch', 1, { durationMinutes:10, topics:['Health'], allowedTimeStart:360, allowedTimeEnd:660, logs:[done(1), done(2)], lastLog:done(1).ts }),
      habit('meditate', 'Meditate', 1, { durationMinutes:15, topics:['Health'], logs:[done(1)], lastLog:done(1).ts }),
      habit('read', 'Read', 7 / 3, { durationMinutes:30, logs:[done(2, 21)], lastLog:done(2, 21).ts }),
      habit('gym', 'Gym', 7 / 3, { durationMinutes:60, topics:['Health'], locationIds:['gym'], anywhereAllowed:false, logs:[done(4, 18)], lastLog:done(4, 18).ts }),
      habit('plants', 'Water plants', 7, { durationMinutes:10, topics:['Home'], logs:[done(9)], lastLog:done(9).ts }),
      habit('vacuum', 'Vacuum', 7, { durationMinutes:30, topics:['Home'], logs:[done(3)], lastLog:done(3).ts }),
      habit('vitamins', 'Take vitamins', 1, { durationMinutes:5, topics:['Health'], logs:[done(1)], lastLog:done(1).ts }),
      event('dentist', 'Dentist', 2, 900, 45, { topics:['Health'] }),
      event('omar', 'Lunch with Omar', 1, 720, 60),
      event('standup', 'Team standup', -7, 570, 15, { topics:['Work'], appointment:{ repeat:'weekly', weekdays:[1, 2, 3, 4, 5] } })
    ]);
    if(outside){
      // Wednesday mild with rain at night, Thursday rain, Friday sunny, Saturday
      // warm and windy, Sunday grey, Monday snow, Tuesday clear and cold.
      const week = [
        { low:5, high:14, sky:2, rain:hour => hour >= 20 ? 70 : 10 }, { low:6, high:10, sky:3, rain:hour => hour >= 12 && hour < 19 ? 80 : 25, wet:61 },
        { low:7, high:19, sky:0, rain:() => 0 }, { low:10, high:22, sky:1, rain:() => 5, gusts:60 }, { low:8, high:15, sky:3, rain:() => 20 },
        { low:-5, high:0, sky:3, rain:hour => hour < 15 ? 75 : 10, wet:73 }, { low:-3, high:5, sky:0, rain:() => 0 }, { low:0, high:9, sky:2, rain:() => 10 }];
      const samples = [], days = [];
      for(const [n, { low, high, sky, rain, wet = 61, gusts = 25 }] of week.entries()){
        for(let hour = 0; hour < 24; hour++){
          // Coldest at 5 AM, warmest at 3 PM.
          const temp = Math.round((low + (high - low) * (hour < 5 ? .2 : hour <= 15 ? (hour - 5) / 10 : Math.max(.1, 1 - (hour - 15) / 10))) * 10) / 10, chance = rain(hour), falls = chance >= 50;
          samples.push({ ts:new Date(day(n)).setHours(hour, 0, 0, 0), temperature_2m:temp, apparent_temperature:temp - 2, precipitation_probability:chance, precipitation:falls && wet < 70 ? 1.2 : 0, snowfall:falls && wet > 70 ? .8 : 0,
            wind_speed_10m:gusts / 2, wind_gusts_10m:gusts, uv_index:sky < 2 && hour > 8 && hour < 17 ? 5 - Math.abs(hour - 13) * .8 : hour > 8 && hour < 17 ? 1 : 0, weather_code:falls ? wet : sky, is_day:hour >= 6 && hour < 18 ? 1 : 0 });
        }
        days.push({ ts:day(n), key:dateKey(day(n)), weather_code:[0, 1].includes(sky) ? sky : rain(12) >= 50 || rain(21) >= 50 ? wet : sky, temperature_2m_min:low, temperature_2m_max:high, apparent_temperature_min:low - 2, apparent_temperature_max:high - 2,
          precipitation_probability_max:Math.max(...samples.slice(-24).map(row => row.precipitation_probability)), wind_speed_10m_max:gusts / 2, wind_gusts_10m_max:gusts, uv_index_max:sky < 2 ? 5 : 1 });
      }
      localStorage.setItem('tings_weather_cache_v1', JSON.stringify({ weekly:{ lat:40.7, lng:-74, fetchedAt:now - 600000, timezone:'America/New_York', utcOffsetSeconds:-18000, samples, days } }));
      const edge = (a, b, minutes, metres) => ({ [edgeKey(a, b)]:{ a:a < b ? a : b, b:a < b ? b : a, seconds:minutes * 60, metres, provider:'osrm', fetchedAt:now } });
      updateSortSetting({ homeCityLat:40.7, homeCityLng:-74, homeCityName:'Newark', weatherTempUnit:'f', weatherWindUnit:'mph', weatherPrecipUnit:'in',
        weatherProfiles:[{ id:'comfy', name:'Comfy', rules:[{ metric:'precipitation_probability', max:40, hard:false }, { metric:'apparent_temperature', min:10, max:26.7, hard:true }, { metric:'uv_index', max:6, hard:false }] }],
        locations:[
          { id:'home', name:'Home', lat:40.7, lng:-74, address:'1 Elm Street' }, { id:'office', name:'Office', lat:40.75, lng:-73.98, address:'200 Broad Street' },
          { id:'gym', name:'Gym', lat:40.71, lng:-74.01, allowedTimeStart:300, allowedTimeEnd:1380, hoursByDay:{ 0:{ start:480, end:1080 } } },
          { id:'super', name:'Supermarket', lat:40.72, lng:-74.02, allowedTimeStart:480, allowedTimeEnd:1260 },
          { id:'library', name:'Library', lat:40.73, lng:-74.01, allowedTimeStart:600, allowedTimeEnd:1080, closedDays:[0], hoursByDay:{ 5:{ start:600, end:1020 } } },
          { id:'diner', name:'Night Owl Diner', lat:40.74, lng:-74.03, allowedTimeStart:1080, allowedTimeEnd:120, closedDays:[1] },
          { id:'mosque', name:'Mosque', lat:40.705, lng:-74.005, hoursByDay:{ 5:{ start:780, end:840 }, 0:null, 1:null, 2:null, 3:null, 4:null, 6:null } },
          { id:'dentistry', name:'Smile Dental', lat:40.69, lng:-74.03, address:'12 Main Street' }, { id:'park', name:'River Park', lat:40.72, lng:-74.05 }],
        travel:{ ...edge('home', 'office', 35, 24000), ...edge('home', 'gym', 12, 6200), ...edge('home', 'super', 8, 3400), ...edge('home', 'library', 15, 7000), ...edge('home', 'diner', 20, 11000), ...edge('home', 'mosque', 5, 1900),
          ...edge('home', 'dentistry', 18, 9000), ...edge('home', 'park', 14, 6800), ...edge('gym', 'super', 7, 2600), ...edge('office', 'gym', 30, 21000) } });
      // Every other pair too, or the plan would go looking for it.
      const { locations, travel } = sortSettings;
      updateSortSetting({ travel:Object.assign({}, ...locations.flatMap(a => locations.filter(b => b.id > a.id && !travel[edgeKey(a.id, b.id)]).map(b => edge(a.id, b.id, 10, 5000))), travel) });
      const data = load(), dentist = data.find(h => h.hid === 'dentist');
      Object.assign(dentist, { locationIds:['dentistry'], anywhereAllowed:false });
      data.push(habit('walk', 'Walk', 1, { durationMinutes:40, topics:['Health'], weatherProfileId:'comfy', weatherProfileMode:'profile', logs:[done(1)], lastLog:done(1).ts }),
        task('lawn', 'Mow the lawn', 4, { durationMinutes:60, weatherProfileId:'comfy', weatherProfileMode:'profile' }),
        task('books', 'Return library books', 3, { durationMinutes:15, locationIds:['library'], anywhereAllowed:false }));
      save(data);
    }
    if(evening){
      const data = load();
      data.push(
        habit('water', 'Drink water', 1 / 4, { durationMinutes:5, minGapMinutes:120, allowedTimeStart:480, allowedTimeEnd:1200, topics:['Health'] }),
        habit('journal', 'Journal', 1, { durationMinutes:20, allowedTimeStart:1290, allowedTimeEnd:1410, logs:[done(1, 22)], lastLog:done(1, 22).ts }),
        habit('eatout', 'Eating out', 7, { durationMinutes:90, allowedTimeStart:1020, allowedTimeEnd:1320, logs:[done(8, 19)], lastLog:done(8, 19).ts }),
        task('fence', 'Paint the fence', 0, { durationMinutes:300, topics:['Home'] }),
        task('library', 'Return library books', 0, { durationMinutes:15, allowedTimeStart:600, allowedTimeEnd:1080 }));
      save(data);
      // What the app writes down when it shows a plan, and the two days before.
      const week = buildWeekAgenda(data, sortSettings), plan = renderedPlannerExpectationMap(data, now, true, week);
      localStorage.removeItem('tings_today_suggested_v1');
      recordTodaySuggested(data, plan[dateKey(now)].hids, now, null, 'test', plan);
      const saved = loadTodaySuggested();
      for(const [n, hids] of [[1, ['stretch', 'meditate', 'gym', 'vitamins', 'expenses', 'plants']], [2, ['stretch', 'meditate', 'read', 'vitamins', 'mom']], [5, ['gym', 'plants', 'stretch']]])
        saved.expectations[dateKey(day(-n))] = { hids, renderedHids:hids, occurrences:[], fingerprint:'', recordedAt:day(-n) };
      localStorage.setItem('tings_today_suggested_v1', JSON.stringify(saved));
    }
}

// From the morning to 9 PM: what was done today.
function makeEvening(){
  const data = load(), log = (hid, ...hours) => {
    const h = data.find(h => h.hid === hid);
    for(const hour of hours)h.logs = [...(h.logs || []), { ts:new Date().setHours(hour, 0, 0, 0), type:'log' }];
    h.lastLog = h.logs.at(-1).ts;
  };
  log('meditate', 8); log('vitamins', 9); log('rent', 12); log('water', 9);
  save(data);
}

// The saved data as short facts, and what is different between two of them. `seed`
// is the data of the day, so a new item has another name than an old one.
function makeFacts(){
  const seed = localStorage.getItem(KEY);
  // A short account of what is different, in the words of the saved data.
  const clock = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const range = (from, to) => from == null && to == null ? 'any' : `${from == null ? '' : clock(from)}-${to == null ? '' : clock(to)}`;
  const stamp = ts => ts == null ? 'none' : dateKey(ts) + (new Date(ts).getHours() || new Date(ts).getMinutes() ? ' ' + clock(new Date(ts).getHours() * 60 + new Date(ts).getMinutes()) : '');
  const facts = h => ({
    name:h.name, type:h.type, target:h.target == null ? null : Math.round(h.target * 100) / 100, priority:h.priority, minutes:h.durationMinutes,
    ...(h.appointment ? { event:`${h.appointment.startDate} ${clock(h.appointment.startMinute)} ${h.appointment.repeat}${h.appointment.until ? ' until ' + h.appointment.until : ''}`,
      days:(h.appointment.weekdays || []).join(','), dates:Object.entries(h.appointment.exceptions || {}).map(([key, value]) => key + (value?.cancelled || value === null ? '' : '*')).join(',') }
      : { due:stamp(h.dueDate), at:stamp(h.eventTime), hours:range(h.allowedTimeStart, h.allowedTimeEnd), days:(h.allowedWeekdays || []).join(','), monthdays:(h.allowedMonthDays || []).join(',') }),
    prefers:range(h.preferredTimeStart, h.preferredTimeEnd), prefersdays:(h.preferredWeekdays || []).join(','),
    topics:(h.topics || []).join(','), places:(h.locationIds || []).join(',') + (h.locationIds?.length && h.anywhereAllowed && !h.appointment ? ',anywhere' : ''),
    weather:h.weatherProfileMode === 'profile' ? h.weatherProfileId : 'any', pinned:!!h.pinned, snoozed:stamp(h.snoozedUntil), skips:(h.snoozedDates || []).join(','), split:!!h.breakable, late:h.delayAllowanceDays || 0,
    order:(h.scheduleLinks || []).map(link => `${link.direction} ${link.anchorHid}${link.adjacency === 'direct' ? ' directly' : ''}`).join(','),
    logs:(h.logs || []).map(log => typeof log === 'object' ? `${isPlanLog(log) ? 'plan ' : ''}${stamp(logTime(log)).slice(0, 10)}${log.durationMinutes || log.minutes ? ' ' + (log.durationMinutes || log.minutes) + 'm' : ''}` : stamp(log).slice(0, 10)).join(',')
  });
  const text = pairs => pairs.map(([key, value]) => `${key}=${value === '' || value == null ? 'none' : value}`).join(' ');
  // Opening hours: "gym: 06:00-22:00, closed 1, 0=08:00-18:00".
  const place = loc => [`${loc.id}: ${range(loc.allowedTimeStart, loc.allowedTimeEnd)}`, ...(loc.closedDays?.length ? [`closed ${loc.closedDays.join('')}`] : []), ...Object.entries(loc.hoursByDay || {}).map(([day, row]) => `${day}=${row ? range(row.start, row.end) : 'closed'}`)].join(', ');
  // Reminders: "start 60" is an hour before it starts, "due 1 09:00" the day before at 9.
  const reminders = () => Object.fromEntries(Object.entries(nativeReminderPreferences().items).map(([owner, row]) => [owner.slice(5), ['start', 'due'].filter(edge => ['notification', 'alarm'].includes(row[edge]))
    .map(edge => `${row[edge] === 'alarm' ? 'alarm ' : ''}${edge} ${edge === 'start' ? row.startLeadMinutes || 0 : `${row.dueDaysBefore || 0} ${clock(row.dueMinute ?? 540)}`}`).join(', ')]));
  const plain = value => typeof value === 'object' && value ? JSON.stringify(value) : String(value);
  const state = () => ({ reminders:reminders(), items:Object.fromEntries(load().map(h => [h.hid, facts(h)])), settings:JSON.parse(JSON.stringify(sortSettings)) });
  function changes(before, after = state()){
    const known = JSON.parse(seed).map(h => h.hid), id = hid => known.includes(hid) ? hid : 'new';
    const rows = [];
    for(const [hid, now] of Object.entries(after.items)){
      const was = before.items[hid], keys = Object.keys(now).filter(key => was ? was[key] !== now[key] : key !== 'name' && now[key] && !['none', 'any', 'once'].includes(now[key]) && !(key === 'priority' && now[key] === 2));
      if(!was)rows.push(`+ ${now.name}: ${text(keys.map(key => [key, now[key]]))}`);
      else if(keys.length)rows.push(`* ${id(hid)}: ${text(keys.map(key => [key, now[key]]))}`);
    }
    for(const hid of Object.keys(before.items))if(!after.items[hid])rows.push(`- ${before.items[hid].name}`);
    for(const hid of Object.keys({ ...before.reminders, ...after.reminders }))if((before.reminders[hid] || '') !== (after.reminders[hid] || ''))rows.push(`! ${id(hid)}: ${after.reminders[hid] || 'no reminder'}`);
    const settings = Object.keys({ ...before.settings, ...after.settings }).filter(key => !['taskDefaults', 'travel'].includes(key) && key[0] !== '_' && JSON.stringify(before.settings[key]) !== JSON.stringify(after.settings[key]));
    if(settings.length)rows.push('$ ' + settings.map(key => `${key}=${key === 'locations' ? after.settings[key].filter((loc, i) => JSON.stringify(loc) !== JSON.stringify(before.settings[key][i])).map(place).join('; ') : key === 'blockedTimes' ? after.settings[key].map(block => `${block.label} ${range(block.start, block.end)} ${block.days.join('')}`).join('; ') : plain(after.settings[key])}`).join(' '));
    return rows;
  }
  globalThis.voiceFacts = { state, changes };
}

async function makeLab(){
    render();
    // The app answers from the plan on the home screen once that is ready, and from
    // the engine's own quick plan before that. Only the second is the same every time.
    const settle = () => { _homeRenderedWeek = null; };
    const SHOWN = 'tings_today_suggested_v1', seed = { data:localStorage.getItem(KEY), settings:localStorage.getItem(SORT_SETTINGS_KEY), shown:localStorage.getItem(SHOWN) };
    const { createTalk } = await import('./js/voice/talk.js');

    const { state, changes } = window.voiceFacts;
    window.voiceLab = {
      fresh(){
        // The order on the screen follows that plan too.
        homeSelectVisibleHids = () => load().filter(h => !isTaskDone(h)).map(h => h.hid);
        if(habitTimer)stopHabitTimer(false);
        localStorage.setItem(KEY, seed.data);
        if(window.TingsNative?.isNative)localStorage.removeItem(ASSISTANT_FOCUS_REMINDER_KEY);
        localStorage.setItem(SORT_SETTINGS_KEY, seed.settings);
        if(seed.shown)localStorage.setItem(SHOWN, seed.shown);
        sortSettings = loadSortSettings();
        applyAppearanceSettings();
        bumpPlannerDataRevision();
        document.querySelectorAll('.sheet-wrap.open').forEach(sheet => closeSheet(sheet.id));
        clearSharedFilters();
        if(isSearchOpen() || searchQuery)closeSearch();
        return voiceLab.talk = createTalk({});
      },
      state, changes,
      // What the screen shows: the filter, the open pages and the search.
      screen(){
        const picked = Object.entries(homeFilterSelection()).filter(([key, value]) => value !== 'all' && key !== 'treatAnywhere').map(([key, value]) => key + '=' + [].concat(value).join('+'));
        return { filter:picked.join(' ') || 'none', page:[...document.querySelectorAll('.sheet-wrap.open')].map(sheet => sheet.id.replace('-sheet', '')).join('+') || 'home', search:searchQuery || 'none' };
      },
      // One sentence: what was answered and what changed. Rows end with what is locked.
      async say(sentence, agree){
        settle();
        const before = voiceLab.state(), screen = voiceLab.screen(), locked = voiceLab.talk.locked().join(','), out = [];
        let reply = await voiceLab.talk.hear(sentence);
        out.push((reply.confirm ? '? ' : '') + reply.say.replace(/\n/g, ' '));
        // Not understood: the buttons the panel shows then.
        if(reply.missed){
          reply = await voiceLab.talk.rescue(sentence, reply);
          if(reply.choices)out.push(`[${reply.choices.map(choice => choice.label).join(' | ')}]`);
        }
        if(agree && reply.confirm){
          reply = await voiceLab.talk.hear('yes');
          out.push(reply.say);
        }
        out.push(...voiceLab.changes(before));
        // What moved on the screen: "~ filter when=overdue", "~ page settings".
        const moved = Object.entries(voiceLab.screen()).filter(([key, value]) => value !== screen[key]);
        if(moved.length)out.push('~ ' + moved.map(([key, value]) => `${key} ${value}`).join(', '));
        const now = reply.locked.map(hid => seed.data.includes(`"hid":"${hid}"`) ? hid : 'new').join(',');
        if(now !== locked && !(now === 'new' && locked && !seed.data.includes(`"hid":"${locked}"`)))out.push('@ ' + (now || 'nothing'));
        return out;
      }
    };
}

module.exports = { launchVoiceBrowser, openVoicePage, VOICE_NOW:NOW, makeDay, makeEvening, makeFacts, EVENING };
