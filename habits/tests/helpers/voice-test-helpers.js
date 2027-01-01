// A home page with one of everything, at Wednesday 4 March 2026, 10 AM New York.
const { chromium, webkit, firefox } = require('playwright');
const { BASE, baseHabit } = require('./planner-test-helpers');

const NOW = '2026-03-04T10:00:00-05:00';
const launchVoiceBrowser = () => ({ chromium, webkit, firefox })[process.env.BROWSER || 'chromium'].launch();

// Options are Playwright's, and `init`: a function that runs before the page's own scripts.
async function openVoicePage(browser, { init, ...options } = {}){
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
  await page.goto(process.env.HABITS_URL || BASE, { waitUntil:'load' });
  await page.waitForFunction(() => window.tingsLoadAssistant?.loaded && window.tingsVoice);
  await page.evaluate(async base => {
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
    render();
    // The app answers from the plan on the home screen once that is ready, and from
    // the engine's own quick plan before that. Only the second is the same every time.
    const settle = () => { _homeRenderedWeek = null; };
    const seed = { data:localStorage.getItem(KEY), settings:localStorage.getItem(SORT_SETTINGS_KEY) };
    const { createTalk } = await import('./js/voice/talk.js');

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
      pinned:!!h.pinned, snoozed:stamp(h.snoozedUntil), skips:(h.snoozedDates || []).join(','), split:!!h.breakable, late:h.delayAllowanceDays || 0,
      order:(h.scheduleLinks || []).map(link => `${link.direction} ${link.anchorHid}${link.adjacency === 'direct' ? ' directly' : ''}`).join(','),
      logs:(h.logs || []).map(log => typeof log === 'object' ? `${isPlanLog(log) ? 'plan ' : ''}${stamp(logTime(log)).slice(0, 10)}${log.durationMinutes || log.minutes ? ' ' + (log.durationMinutes || log.minutes) + 'm' : ''}` : stamp(log).slice(0, 10)).join(',')
    });
    const text = pairs => pairs.map(([key, value]) => `${key}=${value === '' || value == null ? 'none' : value}`).join(' ');
    const plain = value => typeof value === 'object' && value ? JSON.stringify(value) : String(value);
    window.voiceLab = {
      fresh(){
        // The order on the screen follows that plan too.
        homeSelectVisibleHids = () => load().filter(h => !isTaskDone(h)).map(h => h.hid);
        if(habitTimer)stopHabitTimer(false);
        localStorage.setItem(KEY, seed.data);
        localStorage.setItem(SORT_SETTINGS_KEY, seed.settings);
        sortSettings = loadSortSettings();
        applyAppearanceSettings();
        bumpPlannerDataRevision();
        document.querySelectorAll('.sheet-wrap.open').forEach(sheet => closeSheet(sheet.id));
        clearSharedFilters();
        return voiceLab.talk = createTalk({});
      },
      state:() => ({ items:Object.fromEntries(load().map(h => [h.hid, facts(h)])), settings:JSON.parse(JSON.stringify(sortSettings)) }),
      changes(before, after = voiceLab.state()){
        const known = JSON.parse(seed.data).map(h => h.hid), id = hid => known.includes(hid) ? hid : 'new';
        const rows = [];
        for(const [hid, now] of Object.entries(after.items)){
          const was = before.items[hid], keys = Object.keys(now).filter(key => was ? was[key] !== now[key] : key !== 'name' && now[key] && !['none', 'any', 'once'].includes(now[key]) && !(key === 'priority' && now[key] === 2));
          if(!was)rows.push(`+ ${now.name}: ${text(keys.map(key => [key, now[key]]))}`);
          else if(keys.length)rows.push(`* ${id(hid)}: ${text(keys.map(key => [key, now[key]]))}`);
        }
        for(const hid of Object.keys(before.items))if(!after.items[hid])rows.push(`- ${before.items[hid].name}`);
        const settings = Object.keys({ ...before.settings, ...after.settings }).filter(key => key !== 'taskDefaults' && JSON.stringify(before.settings[key]) !== JSON.stringify(after.settings[key]));
        if(settings.length)rows.push('$ ' + settings.map(key => `${key}=${key === 'blockedTimes' ? after.settings[key].map(block => `${block.label} ${range(block.start, block.end)} ${block.days.join('')}`).join('; ') : plain(after.settings[key])}`).join(' '));
        return rows;
      },
      // One sentence: what was answered and what changed. Rows end with what is locked.
      async say(sentence, agree){
        settle();
        const before = voiceLab.state(), locked = voiceLab.talk.locked().join(','), out = [];
        let reply = await voiceLab.talk.hear(sentence);
        out.push((reply.confirm ? '? ' : '') + reply.say);
        if(agree && reply.confirm){
          reply = await voiceLab.talk.hear('yes');
          out.push(reply.say);
        }
        out.push(...voiceLab.changes(before));
        const now = reply.locked.map(hid => seed.data.includes(`"hid":"${hid}"`) ? hid : 'new').join(',');
        if(now !== locked && !(now === 'new' && locked && !seed.data.includes(`"hid":"${locked}"`)))out.push('@ ' + (now || 'nothing'));
        return out;
      }
    };
  }, baseHabit({ createdAt:0 }));
  return page;
}

module.exports = { launchVoiceBrowser, openVoicePage, VOICE_NOW:NOW };
