// Snooze sheet one-tap returns (hours, days, next turn), and unsnooze from Home + the sheet.
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/snooze-options-test.js
const { chromium } = require('playwright');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

let pass = 0, fail = 0;
function assert(cond, msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

(async () => {
  const browser = await chromium.launch({ headless:true });
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true });
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  await page.addInitScript(() => {
    try{
      if(navigator.serviceWorker){
        navigator.serviceWorker.register = () => Promise.resolve({
          unregister:() => Promise.resolve(true),
          update:() => Promise.resolve()
        });
        navigator.serviceWorker.getRegistrations?.().then(rs => rs.forEach(r => r.unregister()));
      }
    }catch{ /* ignore */ }
    localStorage.setItem('tings_v2', JSON.stringify([
      { name:'Snooze item', hid:'snooze-item', type:'keepup', target:1, logs:[], emoji:'', pinned:false, snoozedUntil:null, createdAt:Date.now() }
    ]));
    localStorage.setItem('tings_app_settings_v2', JSON.stringify({
      preset:'todayFirst', minimalMode:false, showSnoozed:true, showSnoozedUntilOnCards:true, showWeekOnHome:false
    }));
  });
  await page.goto(baseUrl, { waitUntil:'load' });
  await page.waitForSelector('#open-add');
  assert(pageErrors.length === 0, 'no page errors on boot (' + pageErrors.length + ')');

  async function habitState(){
    return page.evaluate(() => {
      const h = load().find(item => item.hid === 'snooze-item');
      return {
        snoozedUntil:h ? h.snoozedUntil : null,
        isSnoozed:typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : Boolean(h && h.snoozedUntil && Date.now() < h.snoozedUntil),
        endOfDay:typeof snoozeUntilEndOfDay === 'function' ? snoozeUntilEndOfDay() : (dayStart(Date.now()) + 86400000),
        now:Date.now()
      };
    });
  }

  async function resetSnooze(){
    await page.evaluate(() => {
      const data = load();
      const h = data.find(item => item.hid === 'snooze-item');
      if(h)h.snoozedUntil = null;
      save(data);
      render();
    });
  }

  // ── A. Six one-tap returns, each showing when the item comes back ──
  console.log('\n[A] snooze sheet options');
  await page.evaluate(() => {
    const idx = load().findIndex(h => h.hid === 'snooze-item');
    openSnooze(idx);
  });
  await page.waitForSelector('#snooze-sheet.open', { timeout:3000 });
  const optionState = await page.evaluate(() => ({
    keys:[...document.querySelectorAll('[data-snooze-choice]')].map(btn => btn.dataset.snoozeChoice),
    whens:[...document.querySelectorAll('[data-snooze-choice] small')].every(el => el.textContent.trim()),
    statusHidden:document.getElementById('snooze-status').hidden,
    calendarHidden:document.getElementById('snooze-step-calendar').hidden,
    fits:(() => { const el = document.querySelector('.snooze-sheet'); return el.scrollHeight <= el.clientHeight + 1; })()
  }));
  assert(optionState.keys.length === 6 && optionState.keys.slice(0,3).join(',') === 'hour,hours,tomorrow', 'six returns lead with 1h, 3h, tomorrow');
  assert(optionState.whens, 'every return says when the item comes back');
  assert(optionState.statusHidden, 'show now hidden when not snoozed');
  assert(optionState.calendarHidden && optionState.fits, 'first step has no calendar and needs no scrolling');

  // Fixed clocks: weekends collapse, next turn follows the rhythm, late returns are flagged.
  const pure = await page.evaluate(() => {
    const at = (y,m,d,h = 9) => new Date(y,m - 1,d,h).getTime();
    const list = (h,now) => snoozeChoices({ ...load()[0], ...h },now).slice(2).map(c => `${c.key}:${dateKey(c.ts)}`);
    const task = { ...load()[0], type:'task', eventTime:null, dueDate:at(2026,6,12,0) };
    return {
      wed:list({ target:1 },at(2026,6,10)),
      fri:list({ target:1 },at(2026,6,12)),
      sun:list({ target:1 },at(2026,6,14)),
      turn:list({ target:3, lastLog:at(2026,6,9) },at(2026,6,10)),
      overdue:list({ target:3, lastLog:at(2026,6,1) },at(2026,6,10)),
      weekdays:list({ target:7 / 3, allowedWeekdays:[2,5,6] },at(2026,6,12)),
      due:list(task,at(2026,6,10)),
      late:[at(2026,6,12,0),at(2026,6,13,0)].map(ts => snoozeMissesDue(task,ts,at(2026,6,10))),
      month:list({ target:1 },at(2026,1,30)).length
    };
  });
  assert(pure.wed.join() === 'tomorrow:2026-06-11,weekend:2026-06-13,week:2026-06-15,fortnight:2026-06-24', 'midweek day returns');
  assert(pure.fri.join() === 'tomorrow:2026-06-13,week:2026-06-15,fortnight:2026-06-26,month:2026-07-12', 'Friday drops the duplicate weekend');
  assert(pure.sun.join() === 'tomorrow:2026-06-15,weekend:2026-06-20,fortnight:2026-06-28,month:2026-07-14', 'Sunday drops the duplicate next week');
  assert(pure.turn.includes('turn:2026-06-15') || pure.turn.includes('week:2026-06-15'), 'next turn skips the one coming up');
  assert(pure.overdue.includes('turn:2026-06-13'), 'an overdue habit skips only the overdue turn');
  assert(pure.weekdays.includes('tomorrow:2026-06-13'), 'next turn lands on the next allowed day');
  assert(pure.due.includes('due:2026-06-12') && pure.late.join() === 'false,true', 'tasks offer the due day and flag later returns');
  assert(pure.month === 4, 'month ends still offer four day returns');

  // ── B. 3h preset ──
  console.log('\n[B] hide for 3 hours');
  await page.locator('[data-snooze-hours="3"]').click();
  await page.waitForFunction(() => !document.getElementById('snooze-sheet')?.classList.contains('open'));
  let state = await habitState();
  assert(state.isSnoozed, 'habit is snoozed after 3h');
  assert(Math.abs(state.snoozedUntil - state.now - 3 * 3600000) < 8000, 'snoozedUntil is about 3 hours from now');

  // ── C. Home swipe/card becomes show and unsnoozes ──
  console.log('\n[C] unsnooze from home');
  await page.waitForSelector('.swipe-action[data-action="unsnooze"]', { state:'attached' });
  const homeShow = await page.evaluate(() => {
    const swipe = document.querySelector('.swipe-action[data-action="unsnooze"]');
    const card = document.querySelector('.card-action-btn[data-action="unsnooze"]');
    return {
      swipeLabel:(swipe?.textContent || '').replace(/\s+/g,' ').trim(),
      hasCardShow:Boolean(card)
    };
  });
  assert(homeShow.swipeLabel === 'show', 'swipe action labeled show');
  assert(homeShow.hasCardShow, 'card action is show');
  await page.evaluate(() => {
    document.querySelector('.swipe-action[data-action="unsnooze"]')?.click();
  });
  state = await habitState();
  assert(!state.isSnoozed && state.snoozedUntil == null, 'show swipe clears snoozedUntil');
  const undoText = await page.locator('#action-text').textContent();
  assert(/Showing/.test(undoText || ''), 'unsnooze toast says Showing');

  // ── D. tomorrow = the start of tomorrow, not 24 hours from now ──
  console.log('\n[D] come back tomorrow');
  await resetSnooze();
  await page.evaluate(() => {
    const idx = load().findIndex(h => h.hid === 'snooze-item');
    openSnooze(idx);
  });
  await page.waitForSelector('#snooze-sheet.open');
  await page.locator('[data-snooze-choice="tomorrow"]').click();
  await page.waitForFunction(() => !document.getElementById('snooze-sheet')?.classList.contains('open'));
  state = await habitState();
  assert(state.snoozedUntil === state.endOfDay, 'tomorrow returns at the start of the day');

  // ── E. later today through the calendar ──
  console.log('\n[E] later today');
  await resetSnooze();
  await page.evaluate(() => {
    const idx = load().findIndex(h => h.hid === 'snooze-item');
    openSnooze(idx);
  });
  await page.waitForSelector('#snooze-sheet.open');
  await page.locator('[data-snooze-step="until"]').click();
  await page.locator(`[data-snooze-cal-day="${await page.evaluate(() => dateKey(Date.now()))}"]`).click();
  if(new Date().getHours() < 22){
    assert(await page.locator('#snooze-until-time').inputValue() !== '', 'picking today suggests a time');
    assert(await page.locator('#snooze-dates-apply').isEnabled(), 'suggested time can be applied');
  }
  await page.evaluate(() => { $('snooze-until-time').value = '00:00'; $('snooze-until-time').dispatchEvent(new Event('input',{ bubbles:true })); });
  assert(await page.locator('#snooze-dates-apply').isDisabled(), 'a time already gone cannot be applied');
  await page.keyboard.press('Escape');
  assert(await page.locator('#snooze-step-choices').isVisible(), 'Escape steps back to the choices');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('snooze-sheet').classList.contains('open') && snoozeIdx === null);
  await page.evaluate(() => doSnoozeHours(load().findIndex(h => h.hid === 'snooze-item'),2));

  // ── F. show now on the sheet ──
  console.log('\n[F] show now on the snooze sheet');
  await page.evaluate(() => {
    const idx = load().findIndex(h => h.hid === 'snooze-item');
    openDetail(idx);
    if(typeof scrollDetailToNav === 'function')scrollDetailToNav('actions');
  });
  await page.waitForSelector('#detail-sheet.open, #pane-detail .detail-sheet');
  const detailShow = await page.evaluate(() => {
    const btn = document.getElementById('detail-snooze');
    return {
      title:btn?.querySelector('b')?.textContent || '',
      sub:btn?.querySelector('small')?.textContent || ''
    };
  });
  assert(detailShow.title === 'snoozed', 'detail action reads snoozed');
  assert(/^Until \S/.test(detailShow.sub), 'detail subtitle says when it returns');
  await page.locator('#detail-snooze').click({ force:true });
  await page.waitForSelector('#snooze-sheet.open');
  const showNowVisible = await page.locator('#snooze-show-now').isVisible();
  assert(showNowVisible, 'show now is visible on the sheet while snoozed');
  await page.locator('#snooze-show-now').click();
  await page.waitForFunction(() => !document.getElementById('snooze-sheet')?.classList.contains('open'));
  state = await habitState();
  assert(!state.isSnoozed && state.snoozedUntil == null, 'show now clears the snooze');

  // ── G. undo hide restores the previous snooze ──
  console.log('\n[G] unsnooze undo restores hide');
  const undoLabel = await page.locator('#action-undo').textContent();
  assert(undoLabel.trim() === 'hide', 'unsnooze toast undo is hide');
  await page.locator('#action-undo').click();
  state = await habitState();
  assert(state.isSnoozed, 'undo hide restores the snooze');

  // ── H. snooze until planned date from toast ──
  console.log('\n[H] snooze until planned date');
  const future = new Date(Date.now() + 3 * 86400000);
  const futureKey = future.toISOString().slice(0, 10);
  const futureTs = new Date(futureKey + 'T12:00:00').getTime();
  await page.evaluate(({ futureKey }) => {
    const s = loadSortSettings();
    s.showSnoozed = false;
    saveSortSettings(s);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings, loadSortSettings());
    const data = load();
    const idx = data.findIndex(item => item.hid === 'snooze-item');
    if(idx === -1)throw new Error('snooze-item not found');
    data[idx].snoozedUntil = null;
    save(data);
    render();
    const ok = planTingOnDay(idx, futureKey);
    if(!ok)throw new Error('planTingOnDay returned false');
  }, { futureKey });
  const snoozePlannedBtn = page.locator('#snooze-until-planned');
  await snoozePlannedBtn.waitFor({ state:'visible', timeout:5000 });
  assert((await snoozePlannedBtn.textContent()) === 'snooze until planned', 'snooze-until-planned button text matches');
  assert(await page.locator('#action-toast.show').isVisible(), 'undo toast visible with snooze-until-planned');
  await snoozePlannedBtn.click();
  await page.waitForFunction((expectedTs) => {
    const h = load().find(item => item.hid === 'snooze-item');
    return h && h.snoozedUntil === expectedTs;
  }, futureTs, { timeout:5000 });
  state = await habitState();
  assert(state.snoozedUntil === futureTs, 'snooze-until-planned sets snoozedUntil to planned timestamp');
  await page.waitForFunction(() => ![...document.querySelectorAll('#list .ting-card')]
    .some(card => card.textContent.includes('Snooze item')), null, { timeout:5000 });
  const emptyText = await page.locator('#empty').textContent();
  assert(Boolean(emptyText && emptyText.includes('hidden for now')), 'empty state shows hidden for now');
  await resetSnooze();
  await page.locator('#list .ting-card', { hasText:'Snooze item' }).first().waitFor({ state:'visible', timeout:5000 });
  state = await habitState();
  assert(state.snoozedUntil === null, 'clearing snoozedUntil restores card visibility');

  if(pageErrors.length){
    fail += 1;
    console.error('  FAIL: page errors — ' + pageErrors.join(' | '));
  }else{
    pass += 1;
    console.log('  ok: no page errors');
  }

  await browser.close();
  console.log(`\nsnooze-options-test: ${pass} passed, ${fail} failed`);
  if(fail)process.exit(1);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
