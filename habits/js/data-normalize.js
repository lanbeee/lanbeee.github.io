// ─────────────────────────────────────────────────────────────────────────
// NORMALIZATION — PURE (no I/O). Validates and coerces raw parsed JSON into
// the canonical Habit / Settings shapes declared above.
// ─────────────────────────────────────────────────────────────────────────

// ── Habit links ──────────────────────────────────────────────────────────
// Whatever you launch when you actually do the habit: a phone or WhatsApp
// number, a FaceTime call, an app shortcut, or a meeting/web link (Zoom,
// Teams, Meet, Webex, or anything else). Any habit can carry a few. The first
// one is primary and appears first among the detail link buttons.

const LINK_KINDS = ['phone','whatsapp','facetime','app','link'];
const MAX_HABIT_LINKS = 4;

/** PURE: 'phone' | 'whatsapp' | 'facetime' | 'app' | 'link'. */
function normalizeLinkKind(value){
  return LINK_KINDS.includes(value) ? value : 'link';
}

/** PURE: compact user-facing name for an app shortcut. */
function normalizeLinkLabel(value){
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g,' ')
    .replace(/\s+/g,' ')
    .trim()
    .slice(0,30);
}

/** PURE: kinds whose value is a phone number rather than a URL. */
function linkKindIsNumber(kind){
  return kind === 'phone' || kind === 'whatsapp' || kind === 'facetime';
}

/**
 * PURE: keep a dialable number — digits with an optional leading '+'.
 * Spaces, dashes and brackets are stripped so tel:, wa.me and facetime: all
 * accept it. Returns '' when there aren't enough digits to dial.
 */
function normalizePhoneValue(value){
  if(typeof value !== 'string' && typeof value !== 'number')return '';
  const raw = String(value).trim();
  const plus = raw.startsWith('+');
  const digits = raw.replace(/\D/g,'').slice(0,15);
  if(digits.length < 4)return '';
  return (plus ? '+' : '') + digits;
}

/**
 * PURE: keep a launchable URL. A bare host ("meet.google.com/abc") gets https,
 * app schemes (zoommtg://, msteams://) pass through, and script-ish schemes are
 * dropped so a pasted link can never execute anything.
 */
function normalizeUrlValue(value){
  const raw = String(value ?? '').trim();
  if(!raw)return '';
  if(/^(javascript|data|vbscript|file):/i.test(raw))return '';
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const candidate = hasScheme ? raw : `https://${raw}`;
  try{
    const url = new URL(candidate);
    // A web URL needs a host; app schemes (zoommtg:, msteams:) carry their
    // payload in the opaque part instead.
    const webish = /^https?:$/i.test(url.protocol);
    if(webish && !url.hostname)return '';
    // App Store share links sometimes arrive as itms-apps: URLs, which only
    // Apple devices can open — the https form works everywhere.
    if(/^itms-apps:?$/i.test(url.protocol) && /^(apps|itunes)\.apple\.com$/i.test(url.hostname)){
      return `https://apps.apple.com${url.pathname}${url.search}`.slice(0,600);
    }
    return url.href.slice(0,600);
  }catch{
    return '';
  }
}

/** PURE: normalize one link's value for its kind. '' means unusable. */
function normalizeLinkValue(kind,value){
  return linkKindIsNumber(normalizeLinkKind(kind))
    ? normalizePhoneValue(value)
    : normalizeUrlValue(value);
}

/**
 * PURE: a valid direct-open target that differs from the stored value, or ''.
 * The value stays the link's identity (store page); the launch target is
 * only ever a second, different place to try first.
 */
function directLaunchValue(launch,value){
  const clean = normalizeUrlValue(launch);
  return clean && clean !== value ? clean : '';
}

/** PURE: clean a habit's snoozedDates list — sorted unique YYYY-MM-DD local calendar dates. */
function normalizeSnoozedDates(raw){
  if(!Array.isArray(raw))return [];
  const seen = new Set();
  for(const item of raw){
    const key = typeof item === 'string' ? item.trim() : '';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(key))continue;
    const [y,m,d] = key.split('-').map(Number);
    const dt = new Date(y,m - 1,d);
    if(dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d)continue;
    seen.add(key);
  }
  return [...seen].sort().slice(0,366);
}

/** PURE: clean a habit's link list — drops unusable and duplicate entries. */
function normalizeLinks(raw){
  if(!Array.isArray(raw))return [];
  const out = [];
  for(const item of raw){
    if(!item || typeof item !== 'object')continue;
    const kind = normalizeLinkKind(item.kind);
    const value = normalizeLinkValue(kind,item.value);
    if(!value)continue;
    if(out.some(l => l.kind === kind && l.value === value))continue;
    const label = kind === 'app' ? normalizeLinkLabel(item.label) : '';
    // App shortcuts may carry the app's own scheme (spotify:) to open the
    // installed app directly; the stored value remains the fallback.
    const launch = kind === 'app' ? directLaunchValue(item.launch,value) : '';
    const entry = label ? {kind,value,label} : {kind,value};
    if(launch)entry.launch = launch;
    out.push(entry);
    if(out.length >= MAX_HABIT_LINKS)break;
  }
  return out;
}

/**
 * PURE: the numeric app id inside an App Store link (apps.apple.com,
 * itunes.apple.com, or an itms-apps: share URL), else ''. The store page and
 * the public listing lookup both key off just this number.
 */
function appStoreIdFromUrl(value){
  const clean = normalizeUrlValue(value);
  if(!clean)return '';
  let url;
  try{ url = new URL(clean); }catch{ return ''; }
  if(!/^(apps|itunes)\.apple\.com$/i.test(url.hostname))return '';
  const match = url.pathname.match(/\/id(\d{3,20})/);
  return match ? match[1] : '';
}

/**
 * PURE: an offline fallback name from a full App Store URL's slug, e.g.
 * /us/app/roku-smart-home/id1626186138 → "Roku Smart Home". Short share
 * links (/app/id…) carry no slug and return ''.
 */
function appStoreSlugName(value){
  const clean = normalizeUrlValue(value);
  if(!clean)return '';
  let url;
  try{ url = new URL(clean); }catch{ return ''; }
  if(!/^(apps|itunes)\.apple\.com$/i.test(url.hostname))return '';
  const match = url.pathname.match(/\/app\/([^/]+)\/id\d+/);
  if(!match)return '';
  let slug = match[1];
  try{ slug = decodeURIComponent(slug); }catch{ /* keep the raw slug */ }
  const words = slug.replace(/\+/g,'-').split('-')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1));
  return normalizeLinkLabel(words.join(' '));
}

// Hosts worth naming on the button. Anything unlisted falls back to its own
// hostname, so a self-hosted room still reads as something recognisable.
const LINK_PROVIDERS = [
  {host:/(^|\.)zoom\.us$/i, label:'zoom'},
  {host:/(^|\.)teams\.(microsoft|live)\.com$/i, label:'teams'},
  {host:/^meet\.google\.com$/i, label:'meet'},
  {host:/(^|\.)webex\.com$/i, label:'webex'},
  {host:/(^|\.)whatsapp\.com$/i, label:'whatsapp'},
  {host:/(^|\.)meet\.jit\.si$/i, label:'jitsi'},
  {host:/(^|\.)discord\.(gg|com)$/i, label:'discord'},
  {host:/(^|\.)slack\.com$/i, label:'slack'},
  {host:/(^|\.)skype\.com$/i, label:'skype'},
  {host:/^mail\.google\.com$/i, label:'gmail'},
  {host:/(^|\.)outlook\.(live|office)\.com$/i, label:'outlook'},
  {host:/(^|\.)facebook\.com$/i, label:'facebook'},
  {host:/(^|\.)instagram\.com$/i, label:'instagram'},
  {host:/(^|\.)(youtube\.com|youtu\.be)$/i, label:'youtube'},
  {host:/(^|\.)reddit\.com$/i, label:'reddit'},
  {host:/(^|\.)linkedin\.com$/i, label:'linkedin'},
  {host:/(^|\.)(x\.com|twitter\.com)$/i, label:'x'},
  {host:/^apps\.apple\.com$/i, label:'app store'},
  {host:/^itunes\.apple\.com$/i, label:'app store'},
  {host:/^play\.google\.com$/i, label:'play store'}
];

/** PURE: short name for a URL — the meeting service, else its host. */
function linkProviderLabel(url){
  const clean = normalizeUrlValue(url);
  if(!clean)return 'link';
  let parsed;
  try{ parsed = new URL(clean); }catch{ return 'link'; }
  const host = (parsed.hostname || '').replace(/^www\./i,'');
  if(!host){
    // App scheme (zoommtg:, msteams:) — name it after the scheme.
    const scheme = parsed.protocol.replace(':','').toLowerCase();
    if(scheme.startsWith('zoom'))return 'zoom';
    if(scheme.startsWith('msteams'))return 'teams';
    return scheme || 'link';
  }
  const match = LINK_PROVIDERS.find(p => p.host.test(host));
  return match ? match.label : host;
}

/** PURE: button/label text for a link. */
function linkLabel(link){
  if(!link)return 'link';
  if(link.kind === 'phone')return 'call';
  if(link.kind === 'whatsapp')return 'whatsapp';
  if(link.kind === 'facetime')return 'facetime';
  if(link.kind === 'app')return normalizeLinkLabel(link.label) || linkProviderLabel(link.value) || 'app';
  return linkProviderLabel(link.value);
}

// Meeting services share the video icon; everything else is a plain link.
const VIDEO_PROVIDERS = ['zoom','teams','meet','webex','jitsi','discord','skype'];
const APP_PROVIDER_ICONS = {
  gmail:'ti-brand-gmail',
  outlook:'ti-mail',
  facebook:'ti-brand-facebook',
  instagram:'ti-brand-instagram',
  youtube:'ti-brand-youtube',
  reddit:'ti-brand-reddit',
  linkedin:'ti-brand-linkedin',
  x:'ti-brand-x',
  'app store':'ti-brand-appstore',
  'play store':'ti-brand-google-play'
};

/** PURE: Tabler icon class for a link. */
function linkIconClass(link){
  if(!link)return 'ti-link';
  if(link.kind === 'phone')return 'ti-phone';
  if(link.kind === 'whatsapp')return 'ti-brand-whatsapp';
  if(link.kind === 'facetime')return 'ti-video';
  const provider = linkProviderLabel(link.value);
  if(APP_PROVIDER_ICONS[provider])return APP_PROVIDER_ICONS[provider];
  if(link.kind === 'app')return 'ti-apps';
  return VIDEO_PROVIDERS.includes(provider) ? 'ti-video' : 'ti-link';
}

/**
 * PURE: the URL a link opens.
 * WhatsApp has no public "place a call" link, so wa.me opens the chat with
 * that contact — its call buttons are one tap away from there.
 */
function linkLaunchUrl(link){
  if(!link)return '';
  const kind = normalizeLinkKind(link.kind);
  const value = normalizeLinkValue(kind,link.value);
  if(!value)return '';
  if(kind === 'phone')return `tel:${value}`;
  if(kind === 'whatsapp')return `https://wa.me/${value.replace(/\D/g,'')}`;
  if(kind === 'facetime')return `facetime://${value}`;
  return value;
}

/**
 * PURE: an app shortcut's optional direct-open target — the app's own scheme
 * (spotify:) or universal link — tried before the stored value at launch.
 * '' for non-app links, unusable values, or targets equal to the value.
 */
function linkDirectLaunchUrl(link){
  if(!link || normalizeLinkKind(link.kind) !== 'app')return '';
  return directLaunchValue(link.launch,normalizeLinkValue('app',link.value));
}

/**
 * PURE: true when the URL hands off to an OS handler rather than opening a
 * page. Those must replace the location — window.open leaves a blank tab.
 */
function linkHandsOffToOs(url){
  return /^(tel:|facetime:|facetime-audio:|sms:|mailto:)/i.test(String(url || ''))
    || (/^[a-z][a-z0-9+.-]*:/i.test(String(url || '')) && !/^https?:/i.test(String(url || '')));
}

/** PURE: the primary link — the first one. */
function habitPrimaryLink(h){
  const links = normalizeLinks(h && h.links);
  return links.length ? links[0] : null;
}

/**
 * PURE: migrate the earlier call-only fields (callNumber + callApp) into links.
 * 'ask' meant "show both buttons", so it becomes two links.
 */
function legacyCallLinks(raw){
  const number = normalizePhoneValue(raw && raw.callNumber);
  if(!number)return [];
  const app = raw.callApp;
  if(app === 'whatsapp')return [{kind:'whatsapp',value:number}];
  if(app === 'ask')return [{kind:'phone',value:number},{kind:'whatsapp',value:number}];
  return [{kind:'phone',value:number}];
}

function normalize(items){
  const normalized = items.map(raw => {
    // Tasks and legacy events are now a single one-off type. Legacy 'event' records
    // migrate to 'task' with eventTime preserved (a timed task = appointment).
    let type = raw.type || 'keepup';
    const wasEvent = type === 'event';
    if(wasEvent)type = 'task';
    const eventTime = type === 'task' ? clampTimestamp(raw.eventTime) : null;
    let dueDate = type === 'task' ? clampDayTimestamp(raw.dueDate) : null;
    if(wasEvent && eventTime !== null && dueDate === null)dueDate = clampDayTimestamp(eventTime);
    const earlyWindowDays = habitEarlyWindowDays(raw);
    const delayAllowanceDays = habitDelayAllowanceDays(raw);
    // A firm deadline is about permission to run late, not permission to start
    // early. A task may therefore have a generous early window and still be
    // firm on its due day.
    const hardDue = type === 'task' && dueDate !== null && delayAllowanceDays === 0;
    // autoMarkMinutes replaces the legacy markDone toggle. null/empty = manual;
    // a number = automatic logging with this delay. Breakables use planner
    // chunk ends; other items use their scheduled trigger. Legacy
    // markDone:false maps to 0 (auto at the trigger); legacy events do too.
    const legacyAuto = wasEvent || raw.markDone === false;
    const autoMarkMinutes = raw.autoMarkMinutes != null
      ? normalizeAutoMark(raw.autoMarkMinutes)
      : (legacyAuto ? 0 : null);
    const logs = normalizeLogs(raw.logs);
    // A past legacy event has already happened — record it as a completed entry so it
    // fades into history instead of nagging as an overdue task.
    if(wasEvent && eventTime !== null && eventTime < Date.now() && !logs.some(l=>logTime(l) === eventTime)){
      logs.push(eventTime);
    }
    // Location ids are de-duped here; the dangling-id sweep (dropping ids no
    // longer present in the registry) happens once at startup via
    // reconcileLocations(), after both habits and settings have loaded.
    const optionLocationState = typeof habitScheduleOptionLocationState === 'function'
      ? habitScheduleOptionLocationState(raw.scheduleOptions)
      : {options:[],locationIds:[],anywhereAllowed:false};
    const scheduleOptions = optionLocationState.options;
    const locationIds = normalizeLocationIds(raw.locationIds);
    const locationTypes = typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(raw.locationTypes) : [];
    const anywhereAllowed = raw.anywhereAllowed == null ? (locationIds.length === 0 && locationTypes.length === 0) : Boolean(raw.anywhereAllowed);
    const importedAt = Number(raw.importedAt);
    // Keep explicitly selected places until reconciliation, even if the
    // current registry cannot resolve them yet (for example during restore).
    const prefIds = typeof habitPrefLocationIds === 'function'
      ? normalizeLocationIds([...locationIds,...habitPrefLocationIds({locationIds,locationTypes,scheduleOptions})])
      : locationIds;
    const locationPrefs = normalizeLocationPrefs(raw.locationPrefs, prefIds, raw.preferredLocationId);
    const preferredLocationId = primaryPreferredLocationId(locationPrefs, prefIds);
    const isRhythmHabit = type === 'keepup' || type === 'reduce';
    const breakable = Boolean(raw.breakable);
    // Stable habit id. Used by other habits' time anchors ("habit B's window opens
    // when habit A is logged"). Generated once on first normalize; legacy records
    // get one transparently so the feature can opt-in on any habit.
    const hid = cleanHabitId(raw.hid) || generateHabitId();
    const scheduleLinkMigration = normalizeScheduleLinksWithMigration(raw,hid);
    const h = {
      hid,
      name: raw.name || '',
      type,
      repeatMode:normalizeRepeatMode(raw.repeatMode,type),
      trackOnly:type === 'reduce' && raw.trackOnly === true,
      conditionTrigger:opportunityTrigger(raw),
      conditionRadiusM:opportunityRadius(raw),
      target: (type === 'zero' || type === 'task')
        ? null
        : (normalizeRepeatMode(raw.repeatMode,type) === 'opportunity'
          ? opportunityGapDays(raw) : clampRhythmValue(raw.target || 7)),
      dueDate,
      hardDue,
      autoMarkMinutes,
      eventTime,
      appointment:normalizeAppointment(raw.appointment),
      planByDate: isRhythmHabit && normalizeRepeatMode(raw.repeatMode,type) !== 'opportunity' ? clampDayTimestamp(raw.planByDate) : null,
      createdAt: raw.createdAt || null,
      logs,
      emoji: raw.emoji || '',
      emojiBgColor:normalizeEmojiBgColor(raw.emojiBgColor),
      pinned:Boolean(raw.pinned),
      showOnSharedDisplay:raw.showOnSharedDisplay !== false,
      allowSharedDisplayCompletion:raw.allowSharedDisplayCompletion !== false,
      sample:Boolean(raw.sample),
      snoozedUntil: raw.snoozedUntil || null,
      snoozedDates: normalizeSnoozedDates(raw.snoozedDates),
      topics:normalizeTopics(raw.topics),
      allowedWeekdays:normalizeAllowedWeekdays(raw.allowedWeekdays),
      allowedMonthDays:normalizeAllowedMonthDays(raw.allowedMonthDays),
      allowedOrdinalWeekdays:normalizeOrdinalWeekdays(raw.allowedOrdinalWeekdays),
      preferredWeekdays:normalizeAllowedWeekdays(raw.preferredWeekdays),
      preferredMonthDays:normalizeAllowedMonthDays(raw.preferredMonthDays),
      preferredOrdinalWeekdays:normalizeOrdinalWeekdays(raw.preferredOrdinalWeekdays),
      allowedTimeStart:normalizeTimeMinutes(raw.allowedTimeStart),
      allowedTimeEnd:normalizeTimeMinutes(raw.allowedTimeEnd),
      allowedTimeFixedStart:raw.allowedTimeFixedStart === true,
      preferredTimeStart:normalizeTimeMinutes(raw.preferredTimeStart),
      preferredTimeEnd:normalizeTimeMinutes(raw.preferredTimeEnd),
      // cleanAnchor accepts prayer keys AND 'habit'. Falls back to cleanPrayerAnchor
      // only if prayer-times.js hasn't loaded yet (shouldn't happen at runtime).
      allowedTimeStartAnchor:typeof cleanAnchor === 'function' ? cleanAnchor(raw.allowedTimeStartAnchor) : cleanPrayerAnchor(raw.allowedTimeStartAnchor),
      allowedTimeStartOffsetMin:normalizePrayerOffset(raw.allowedTimeStartOffsetMin),
      allowedTimeEndAnchor:typeof cleanAnchor === 'function' ? cleanAnchor(raw.allowedTimeEndAnchor) : cleanPrayerAnchor(raw.allowedTimeEndAnchor),
      allowedTimeEndOffsetMin:normalizePrayerOffset(raw.allowedTimeEndOffsetMin),
      preferredTimeStartAnchor:typeof cleanAnchor === 'function' ? cleanAnchor(raw.preferredTimeStartAnchor) : cleanPrayerAnchor(raw.preferredTimeStartAnchor),
      preferredTimeStartOffsetMin:normalizePrayerOffset(raw.preferredTimeStartOffsetMin),
      preferredTimeEndAnchor:typeof cleanAnchor === 'function' ? cleanAnchor(raw.preferredTimeEndAnchor) : cleanPrayerAnchor(raw.preferredTimeEndAnchor),
      preferredTimeEndOffsetMin:normalizePrayerOffset(raw.preferredTimeEndOffsetMin),
      // Habit-id refs only stick when the matching anchor is actually 'habit'.
      allowedTimeStartAnchorHabitId:(raw.allowedTimeStartAnchor === 'habit' ? cleanHabitId(raw.allowedTimeStartAnchorHabitId) : '') || null,
      allowedTimeEndAnchorHabitId:(raw.allowedTimeEndAnchor === 'habit' ? cleanHabitId(raw.allowedTimeEndAnchorHabitId) : '') || null,
      preferredTimeStartAnchorHabitId:(raw.preferredTimeStartAnchor === 'habit' ? cleanHabitId(raw.preferredTimeStartAnchorHabitId) : '') || null,
      preferredTimeEndAnchorHabitId:(raw.preferredTimeEndAnchor === 'habit' ? cleanHabitId(raw.preferredTimeEndAnchorHabitId) : '') || null,
      scheduleLinks:scheduleLinkMigration.links,
      // Combined expressions (later/earlier of two) + optional +1d day shift.
      ...normalizeCombineFields(raw, 'allowedTimeStart'),
      ...normalizeCombineFields(raw, 'allowedTimeEnd'),
      ...normalizeCombineFields(raw, 'preferredTimeStart'),
      ...normalizeCombineFields(raw, 'preferredTimeEnd'),
      autoCompleteOnVisit:raw.autoCompleteOnVisit === true,
      earlyWindowDays,
      delayAllowanceDays,
      // Transitional export alias for older Tings builds. New scheduling code
      // reads earlyWindowDays first, so this cannot grant delay permission.
      flexibilityDays:earlyWindowDays,
      durationMinutes:clampDuration(raw.durationMinutes),
      breakable,
      minChunkMinutes:clampMinChunk(raw.minChunkMinutes),
      minGapMinutes:clampMinGapMinutes(raw.minGapMinutes),
      timerAutoStopMinutes:normalizeTimerAutoStop(raw.timerAutoStopMinutes),
      tapStartsSession:raw.tapStartsSession === true,
      trackValue:Boolean(raw.trackValue),
      priority:clampPriority(raw.priority),
      locationIds,
      locationTypes,
      anywhereAllowed,
      locationPrefs,
      preferredLocationId,
      weatherProfileMode:typeof normalizeWeatherProfileMode === 'function'
        ? normalizeWeatherProfileMode(raw.weatherProfileMode,raw.weatherProfileId)
        : (raw.weatherProfileMode === 'none' ? 'none' : (raw.weatherProfileId ? 'profile' : 'inherit')),
      weatherProfileId:((raw.weatherProfileMode === 'none' || raw.weatherProfileMode === 'inherit') ? '' : (typeof cleanWeatherProfileId === 'function'
        ? cleanWeatherProfileId(raw.weatherProfileId)
        : (typeof raw.weatherProfileId === 'string' ? raw.weatherProfileId.trim().slice(0,48) : ''))) || null,
      weatherLocationId:(typeof cleanLocationId === 'function'
        ? cleanLocationId(raw.weatherLocationId)
        : String(raw.weatherLocationId || '').trim().slice(0,64)) || null,
      showWeather:Boolean(raw.showWeather),
      showWeatherAtLocation:Boolean(raw.showWeatherAtLocation),
      scheduleOptions,
      links:normalizeLinks(Array.isArray(raw.links) && raw.links.length ? raw.links : legacyCallLinks(raw)),
      calendarSeriesId:typeof raw.calendarSeriesId === 'string' ? raw.calendarSeriesId.slice(0,256) : null,
      externalId: typeof raw.externalId === 'string' ? raw.externalId.slice(0,256) || null : null,
      source: (raw.source === 'pdf' || raw.source === 'ics' || raw.source === 'msgraph' || raw.source === 'gcal' || raw.source === 'device') ? raw.source : null,
      ...(raw.source === 'ics' ? {
        calendarSubject:typeof raw.calendarSubject === 'string' ? raw.calendarSubject.slice(0,60) : null,
        calendarStart:Number.isFinite(raw.calendarStart) ? raw.calendarStart : null,
        calendarEnd:Number.isFinite(raw.calendarEnd) ? raw.calendarEnd : null
      } : {}),
      ...(raw.source === 'device' ? {
        calendarDeviceId:typeof raw.calendarDeviceId==='string' && /^[0-9a-f]{16}$/.test(raw.calendarDeviceId) ? raw.calendarDeviceId : null,
        calendarSeriesId:typeof raw.calendarSeriesId === 'string' && raw.calendarSeriesId.startsWith('device:') ? raw.calendarSeriesId.slice(0,256) : null,
        calendarId:typeof raw.calendarId === 'string' ? raw.calendarId.slice(0,256) : null,
        calendarStart:Number.isFinite(raw.calendarStart) ? raw.calendarStart : null,
        calendarEnd:Number.isFinite(raw.calendarEnd) ? raw.calendarEnd : null
      } : {}),
      importedAt:Number.isFinite(importedAt) && importedAt > 0 ? importedAt : null
    };
    // Appointment recurrence is a calendar rule, not a flexible habit cadence.
    if(h.appointment){
      h.type=h.appointment.repeat==='once' ? 'task' : 'keepup';
      h.target=h.type==='keepup' ? 1 : null;
      h.repeatMode='routine';h.breakable=false;h.autoMarkMinutes=null;
      h.earlyWindowDays=0;h.delayAllowanceDays=0;h.planByDate=null;
      h.allowedWeekdays=h.appointment.weekdays;h.allowedMonthDays=[];h.scheduleOptions=[];
      h.allowedTimeFixedStart=true;h.allowedTimeStart=h.appointment.startMinute;h.allowedTimeEnd=null;
      h.allowedTimeStartAnchor=h.appointment.startAnchor || null;
      h.allowedTimeStartOffsetMin=h.appointment.startOffsetMin || 0;
      h.allowedTimeStartDayOffset=h.appointment.startDayOffset || 0;
      h.allowedTimeStartCombine=h.appointment.startCombine || null;
      h.allowedTimeStartAnchor2=h.appointment.startAnchor2 || null;
      h.allowedTimeStartOffsetMin2=h.appointment.startOffsetMin2 || 0;
      h.allowedTimeStartFixedMin2=h.appointment.startFixedMin2 ?? null;
      h.allowedTimeStartDayOffset2=h.appointment.startDayOffset2 || 0;
      if(h.type==='task'){h.eventTime=appointmentOccurrence(h,h.appointment.startDate)?.start ?? null;h.dueDate=dayStart(new Date(`${h.appointment.startDate}T12:00:00`).getTime());}
      else {h.eventTime=null;h.dueDate=null;}
    }
    // Move exact legacy start anchors to planner-order links.
    for(const field of scheduleLinkMigration.migratedFields){
      h[field + 'Anchor'] = null;
      h[field + 'OffsetMin'] = 0;
      h[field + 'AnchorHabitId'] = null;
      h[field + 'Combine'] = null;
      h[field + 'Anchor2'] = null;
      h[field + 'OffsetMin2'] = 0;
      h[field + 'AnchorHabitId2'] = null;
      h[field + 'FixedMin2'] = null;
      h[field + 'DayOffset'] = 0;
      h[field + 'DayOffset2'] = 0;
    }
    // Migration: a degenerate 0/0 fixed window with no anchor is the signature
    // of the Number(null)===0 render bug in detail-view.js (an empty time
    // input rendered as "00:00" and got saved back as 0/0). hasTimeWindow
    // treated 0/0 as a valid 24h window, which silently shadowed rhythm
    // placement for affected habits. Collapse it back to "no window set".
    if(!h.allowedTimeFixedStart && h.allowedTimeStart === 0 && h.allowedTimeEnd === 0
      && !h.allowedTimeStartAnchor && !h.allowedTimeEndAnchor){
      h.allowedTimeStart = null;
      h.allowedTimeEnd = null;
    }
    if(h.preferredTimeStart === 0 && h.preferredTimeEnd === 0
      && !h.preferredTimeStartAnchor && !h.preferredTimeEndAnchor){
      h.preferredTimeStart = null;
      h.preferredTimeEnd = null;
    }
    h.lastLog = latestActualLog(h.logs);
    return h;
  });
  const validHids = new Set(normalized.map(h=>h.hid));
  for(const h of normalized){
    h.scheduleLinks = normalizeScheduleLinks(h.scheduleLinks,h.hid)
      .filter(link=>validHids.has(link.anchorHid));
  }
  return normalized;
}

// PURE: true when this item has automatic logging enabled. Breakables use each
// captured agenda chunk end; other items keep their event/day trigger.
function isAutoMark(h){
  return Boolean(h) && h.autoMarkMinutes !== null;
}

// PURE: the effective "when" for a one-off task — its fixed time if set, else its due date. null = someday.
function taskWhen(h){
  if(h.type !== 'task')return null;
  return h.eventTime !== null ? h.eventTime : h.dueDate;
}
// PURE: a task with a fixed clock time (an appointment), as opposed to dated/someday.
function isTimedTask(h){
  return h.type === 'task' && h.eventTime !== null;
}
// PURE: a timed non-breakable task is a literal appointment. A breakable task
// retains a hard first session at eventTime independently of capacity, then
// splits the remaining duration around obligations inside Allowed times.
// Early/delay windows govern dates; neither unlocks an entered event clock.
function isFixedTimedTask(h){
  return isTimedTask(h) && !h.breakable;
}
function isBreakableTimedTask(h){
  return isTimedTask(h) && h.breakable;
}
// PURE: one-off soft "plan by" date on a rhythm habit (keepup/reduce).
function habitPlanByDate(h){
  if(!h || isOpportunityHabit(h) || (h.type !== 'keepup' && h.type !== 'reduce'))return null;
  return h.planByDate != null ? clampDayTimestamp(h.planByDate) : null;
}
// PURE: Sunday (or today if already Sunday) — handy "end of this week" preset.
function endOfWeekDate(now = Date.now()){
  const base = dayStart(now);
  const weekday = new Date(base).getDay();
  const add = weekday === 0 ? 0 : 7 - weekday;
  return offsetCalendarDay(base,add);
}
// HYBRID-safe: clear a habit's one-off plan-by after an actual log fulfills it.
function clearPlanByDateOnLog(h){
  if(!h || (h.type !== 'keepup' && h.type !== 'reduce'))return;
  if(h.planByDate != null)h.planByDate = null;
}

function save(data){
  let previous = [];
  try{
    previous = Storage.read(KEY) || [];
    let next = normalize(data);
    if(typeof beforeReplicaDeviceDataSave === 'function'){
      try{ next = normalize(beforeReplicaDeviceDataSave(previous,next)); }catch(_){ }
    }
    let str = JSON.stringify(next);
    const kb = Math.round((str.length * 2) / 1024);
    if(kb >= QUOTA_HARD_KB){
      next = pruneForStorage(next,QUOTA_HARD_KB - 120);
      str = JSON.stringify(next);
    }
    Storage.writeRaw(KEY, str);
    bumpPlannerDataRevision();
    updateQuotaBar(sizeKb(next));
    if(typeof onReplicaDeviceDataSaved === 'function'){
      try{ onReplicaDeviceDataSaved(previous,next); }catch(_){ }
    }
    if(typeof cloneNoteOwnerItems === 'function'){
      try{ cloneNoteOwnerItems(previous,next); }catch(_){ }
    }
    if(typeof familyNoteItems === 'function'){
      try{ familyNoteItems(next); }catch(_){ }
    }
    if(typeof householdAgendaSaved === 'function') householdAgendaSaved();
    return true;
  }catch(e){
    try{
      let fallback = normalize(data);
      if(typeof beforeReplicaDeviceDataSave === 'function'){
        try{ fallback = normalize(beforeReplicaDeviceDataSave(previous,fallback)); }catch(_){ }
      }
      const pruned = pruneForStorage(fallback,QUOTA_HARD_KB - 360);
      const str = JSON.stringify(pruned);
      Storage.writeRaw(KEY, str);
      bumpPlannerDataRevision();
      updateQuotaBar(sizeKb(pruned));
      if(typeof onReplicaDeviceDataSaved === 'function'){
        try{ onReplicaDeviceDataSaved(previous,pruned); }catch(_){ }
      }
      showToast('old dense activity compacted');
      return true;
    }catch{
      alert('storage full - remove some habits first');
      return false;
    }
  }
}

// Local appointments keep a weekly calendar rule, independent of habit cadence.
// Dates and clocks are local wall time: recurrence keeps its clock across DST.
function appointmentDateKey(value){
  if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))return '';
  const d=new Date(`${value}T12:00:00`);
  return Number.isFinite(d.getTime()) && dateKey(d.getTime())===value ? value : '';
}
const APPOINTMENT_TIME_FIELDS = ['startAnchor','startOffsetMin','startDayOffset','startCombine','startAnchor2','startOffsetMin2','startFixedMin2','startDayOffset2'];
function normalizeAppointmentTimeFields(raw){
  const cleanP = typeof cleanPrayerAnchor === 'function' ? cleanPrayerAnchor : (v=>{
    const s = String(v || '').trim().toLowerCase();
    if(s === 'sunset')return 'maghrib';
    return typeof PRAYER_ANCHORS !== 'undefined' && PRAYER_ANCHORS.includes(s) ? s : null;
  });
  const normOff = typeof normalizePrayerOffset === 'function' ? normalizePrayerOffset : (v=>{
    const n = parseInt(v,10);
    return Number.isFinite(n) ? Math.max(-720, Math.min(720, n)) : 0;
  });
  const normDay = typeof normalizeAnchorDayOffset === 'function' ? normalizeAnchorDayOffset : (v=>parseInt(v,10) === 1 ? 1 : 0);
  const cleanComb = typeof cleanTimeCombine === 'function' ? cleanTimeCombine : (v=>v === 'earlier' || v === 'later' ? v : null);
  const cleanA2 = typeof cleanBlockedAnchor2 === 'function' ? cleanBlockedAnchor2 : (v=>v === 'fixed' ? 'fixed' : cleanP(v));
  const startAnchor = cleanP(raw && raw.startAnchor);
  if(!startAnchor){
    return {
      startAnchor:null, startOffsetMin:0, startDayOffset:0,
      startCombine:null, startAnchor2:null, startOffsetMin2:0, startFixedMin2:null, startDayOffset2:0
    };
  }
  const combine = cleanComb(raw && raw.startCombine);
  const anchor2 = combine ? cleanA2(raw && raw.startAnchor2) : null;
  const fixedMin2 = anchor2 === 'fixed' ? (normalizeTimeMinutes(raw && raw.startFixedMin2) ?? 1200) : null;
  return {
    startAnchor,
    startOffsetMin:normOff(raw && raw.startOffsetMin),
    startDayOffset:normDay(raw && raw.startDayOffset),
    startCombine:combine && anchor2 ? combine : null,
    startAnchor2:anchor2,
    startOffsetMin2:anchor2 && anchor2 !== 'fixed' ? normOff(raw && raw.startOffsetMin2) : 0,
    startFixedMin2:fixedMin2,
    startDayOffset2:anchor2 && anchor2 !== 'fixed' ? normDay(raw && raw.startDayOffset2) : 0
  };
}
function normalizeAppointment(raw){
  if(!raw || !['once','weekly','monthly'].includes(raw.repeat))return null;
  const startDate=appointmentDateKey(raw.startDate),until=appointmentDateKey(raw.until);
  const timeRule=normalizeAppointmentTimeFields(raw);
  const rawMinute=raw.startMinute==='' || raw.startMinute==null ? NaN : Number(raw.startMinute);
  const hasClock=Number.isInteger(rawMinute) && rawMinute>=0 && rawMinute<=1439;
  const minute=hasClock ? rawMinute : (timeRule.startAnchor ? 540 : NaN);
  // Keep all seven explicit: ordinary habit windows collapse that to an empty
  // unrestricted set, but an appointment needs at least one selected day.
  const weekdays=[...new Set((Array.isArray(raw.weekdays)?raw.weekdays:[]).map(Number).filter(d=>Number.isInteger(d) && d>=0 && d<=6))].sort((a,b)=>a-b);
  if((raw.repeat==='monthly' && !normalizeOrdinalWeekdays(raw.ordinalWeekdays).length) || !startDate || (raw.until && !until) || (!timeRule.startAnchor && !hasClock)
    || (raw.repeat==='weekly' && !weekdays.length) || (until && until<startDate))return null;
  const exceptions={};
  for(const [key,patch] of Object.entries(raw.exceptions || {}).slice(0,1000)){
    if(!appointmentDateKey(key) || !patch || typeof patch!=='object')continue;
    const entry={};
    if(patch.cancelled===true)entry.cancelled=true;
    const patchTime=normalizeAppointmentTimeFields(patch);
    if(patchTime.startAnchor){
      Object.assign(entry, patchTime);
    }else if(Number.isInteger(patch.startMinute) && patch.startMinute>=0 && patch.startMinute<1440){
      entry.startMinute=patch.startMinute;
    }
    if(Number.isFinite(patch.durationMinutes))entry.durationMinutes=clampDuration(patch.durationMinutes);
    if(typeof patch.emoji==='string')entry.emoji=cleanMark(patch.emoji);
    if(typeof patch.emojiBgColor==='string')entry.emojiBgColor=normalizeEmojiBgColor(patch.emojiBgColor);
    if(Object.keys(entry).length)exceptions[key]=entry;
  }
  return {ordinalWeekdays:normalizeOrdinalWeekdays(raw.ordinalWeekdays),repeat:raw.repeat,startDate,until:until || '',weekdays,startMinute:minute,...timeRule,exceptions};
}
function isLocalAppointment(h){return Boolean(h && h.appointment);}
// UI identity: a timed calendar meeting is an event; a manually timed task
// and an all-day calendar task still have ordinary task actions.
function isEventItem(h){return isLocalAppointment(h) || (['device','pdf','ics','gcal','msgraph'].includes(h?.source) && isFixedTimedTask(h));}
function isFixedAppointment(h){return isLocalAppointment(h) || isFixedTimedTask(h);}
function appointmentOccursOn(h,key){
  const a=h?.appointment;
  if(!a || key<a.startDate || (a.until && key>a.until))return false;
  return a.repeat==='once' ? key===a.startDate : a.repeat==='monthly' ? matchesOrdinalWeekdays(a.ordinalWeekdays,new Date(`${key}T12:00:00`).getTime()) : a.weekdays.includes(new Date(`${key}T12:00:00`).getDay());
}
function appointmentOccurrence(h,key){
  if(!appointmentOccursOn(h,key))return null;
  const patch=h.appointment.exceptions[key] || {};
  if(patch.cancelled)return null;
  let start;
  if(typeof resolveAppointmentStartMinute === 'function'){
    const resolved = resolveAppointmentStartMinute(h, key, patch);
    if(!resolved)return null;
    if(resolved.dynamic){
      start = dayClock(dayStart(new Date(`${key}T12:00:00`).getTime()),resolved.minute);
    }else{
      const clock=new Date(`${key}T00:00:00`);clock.setHours(Math.floor(resolved.minute/60),resolved.minute%60,0,0);
      start = clock.getTime();
    }
  }else{
    if(patch.startAnchor || (!Number.isInteger(patch.startMinute) && h.appointment.startAnchor))return null;
    const minute=patch.startMinute ?? h.appointment.startMinute;
    const clock=new Date(`${key}T00:00:00`);clock.setHours(Math.floor(minute/60),minute%60,0,0);
    start = clock.getTime();
  }
  const durationMinutes=patch.durationMinutes ?? h.durationMinutes;
  return {start,end:start+durationMinutes*60000,durationMinutes,dayKey:key,
    occurrenceKey:`appointment:${h.hid}:${key}`,
    emoji:patch.emoji ?? h.emoji,emojiBgColor:patch.emojiBgColor ?? h.emojiBgColor};
}
function appointmentSummary(h){
  const a=h.appointment;
  if(!a)return '';
  const clock=new Date(`${a.startDate}T12:00:00`);clock.setHours(Math.floor(a.startMinute/60),a.startMinute%60);
  const days=a.repeat==='once' ? clock.toLocaleDateString(undefined,{month:'short',day:'numeric'}) : a.repeat==='monthly' ? ordinalWeekdaySummary(a.ordinalWeekdays) : `every ${a.weekdays.map(d=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ')}`;
  const timeText = a.startAnchor && typeof appointmentStartLabel === 'function'
    ? appointmentStartLabel(a)
    : clock.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const duration=h.durationMinutes<60 ? `${h.durationMinutes}m` : `${Math.round(h.durationMinutes/6)/10}h`;
  return `${days} · ${timeText} · ${duration}`;
}
