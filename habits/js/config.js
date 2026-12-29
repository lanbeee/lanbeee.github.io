// App-wide constants and UI state. Loaded before every other script.

const KEY = 'tings_v2';
const SORT_SETTINGS_KEY = 'tings_app_settings_v2';
const MAX_LOGS = 500;
const MAX_TINGS = 300;
const QUOTA_WARN_KB = 4096;
const QUOTA_HARD_KB = 4800;
const PUSH_WORKER_URL = 'https://habits-push.YOUR-ACCOUNT.workers.dev';
const VAPID_PUBLIC_KEY = 'YOUR_VAPID_PUBLIC_KEY_HERE';
const SHARE_WORKER_PRODUCTION_URL = 'https://habits-share.contactnabilkhan.workers.dev';
const SHARE_WORKER_STAGING_URL = 'https://habits-share-staging.contactnabilkhan.workers.dev';
// Capacitor serves the installed app at https://localhost. It pairs with
// the public PWA; only an ordinary local development server uses staging.
const SHARE_WORKER_URL = !globalThis.TingsNative?.isNative && !globalThis.Capacitor?.isNativePlatform?.()
  && typeof location !== 'undefined' && ['localhost','127.0.0.1'].includes(location.hostname)
  ? SHARE_WORKER_STAGING_URL
  : SHARE_WORKER_PRODUCTION_URL;
const SHARE_STATE_KEY = 'tings_share_v1';
const AGENDA_DISPLAY_KEY = 'tings_agenda_display_v4';
const AGENDA_SHARE_DAYS = 2;
// Published Google Form (/viewform or forms.gle). The YOUR_ prefix hides the About button.
const FEEDBACK_FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdsyYNO66PKY-lVV1rWoXZM3oBLoVWA10cKtjUQ1_CTxiH_mA/viewform';
// Entry ids from the published form. Choice values must match its option text.
// Leave rating, the day-plan questions, email, and "what's confusing" unset
// unless the person typed them. `diagnostics` receives the full report.
const FEEDBACK_FORM_ENTRIES = {
  tenure:'entry.457400724',
  uses:'entry.593100343',
  working:'entry.285325873',
  confusing:'entry.1563652333',
  fixNext:'entry.1988333965',
  email:'entry.1260316969',
  plan:'entry.1530293007',
  planDetail:'entry.247866906',
  diagnostics:'entry.1567617731'
};
const FEEDBACK_TENURE_LOOKING = 'Just looking around';
const FEEDBACK_TENURE_DAYS = 'A few days';
const FEEDBACK_TENURE_WEEKS = 'A few weeks';
const FEEDBACK_TENURE_MONTH = 'A month or more';
const FEEDBACK_USE_HABITS = 'Daily Habits';
const FEEDBACK_USE_TASKS = 'Tasks & Deadlines';
const FEEDBACK_USE_SPLIT = 'Work/Tasks that splits across the day';
const FEEDBACK_USE_PLACES = 'Places and travel';
const FEEDBACK_USE_PRAYER = 'Prayer-time windows';
const FEEDBACK_USE_DISPLAY = 'Shared Display';
const FEEDBACK_USE_SLEEP = 'Sleep and routine planning';
const FEEDBACK_USE_NONE = 'None of these yet';
// Stay under the size Google accepts for one answer, including the part label.
const FEEDBACK_TEXT_BYTES = 20000;
function feedbackFormUrl(fields){
  const url = new URL(FEEDBACK_FORM_URL);
  url.search = '';
  url.searchParams.set('usp','pp_url');
  for(const pair of fields || []){
    if(!pair || pair[1] == null || pair[1] === '')continue;
    url.searchParams.append(String(pair[0]), String(pair[1]));
  }
  return url;
}
const PRIVACY_POLICY_URL = 'https://aretefoundry.github.io/tings/privacy';
// Play background-location disclosure. Must include "location" and
// "even when the app is closed or not in use", and name those features.
const BACKGROUND_LOCATION_DISCLOSURE = 'Tings uses location data to enable place-aware agenda and reminder updates even when the app is closed or not in use. This includes a brief location check during closed-app refresh, and saved-place arrival or departure that can trigger an earlier refresh. There is no continuous GPS tracking. Tings does not sell location or keep a location history off this phone. Driving estimates send coordinates to OSRM, an open routing service, for that route. The latest fix is kept on this phone for up to ten minutes for those checks.';

// ── Locations / travel-time ──
const MAPS_API_KEY = 'YOUR_MAPS_API_KEY_HERE';   // optional Google provider; 'YOUR_' prefix => disabled (see mapsConfigured())
const OSRM_BASE = 'https://router.project-osrm.org';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const PHOTON_BASE = 'https://photon.komoot.io';
const MAX_LOCATIONS = 64;
const MAX_TRAVEL_EDGES = 2048;                     // 64²/2 upper bound
const TRAVEL_TTL_MS = 30 * 86400000;               // cached edges revalidate after 30 days
const TRAVEL_FETCH_TIMEOUT_MS = 3000;              // hard cap on travel routing calls
const GEOCODE_FETCH_TIMEOUT_MS = 8000;             // address search / reverse can be slower
const DEFAULT_LOCATION_RADIUS_M = 75;              // geofence radius for "you are here" matching
// City reverse-geocode grid (~1.1 km). Presence is calculated on-device;
// only this coarsened pin is sent to Photon/Nominatim for the one-time city fill.
const CITY_LOOKUP_COORD_DECIMALS = 2;
const TRAVEL_MODES = ['driving','walking','bicycling','transit'];
const DEFAULT_TRAVEL_MODE = 'driving';
const ESRI_WORLD_IMAGERY_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
// Parking, walking to the car, and starting the trip — charged in the
// objective only, not as extra clock duration on the timeline.
const TRAVEL_LEG_OVERHEAD_SECONDS = 5 * 60;
// Slightly favor a coherent route over equivalent clock placements. Kept near
// one so an ordinary short trip still beats leaving a useful multi-hour gap.
const AGENDA_TRAVEL_COST_SCALE = 1.2;
// While-open home loop: cheap clock-shift most minutes; a real re-solve only
// when the next pending row is this close. Cold open keeps the existing
// 4-second GLPK cap and never uses the imminent budget.
const HOME_AGENDA_REFRESH_MS = 60 * 1000;
const HOME_AGENDA_IMMINENT_MS = 3 * 60 * 1000;
const HOME_AGENDA_SHIFT_MAX_MS = 15 * 60 * 1000;
const HOME_AGENDA_TICK_GLPK_LIMIT_SECONDS = 10;
// After the agenda is on screen, keep searching in the background while the
// app stays visible and the fixed-item ILP is not yet a GLPK proof. Cold open
// still uses the 4-second cap; these only bound the off-main refine worker.
const HOME_AGENDA_REFINEMENT_RETRY_MS = 8 * 1000;
const HOME_AGENDA_REFINEMENT_IDLE_TIMEOUT_MS = 1500;
const HOME_AGENDA_REFINEMENT_MAX_PASSES = 4;
const HOME_AGENDA_REFINEMENT_FIRST_BUDGET_MS = 30 * 1000;
const HOME_AGENDA_REFINEMENT_LATER_BUDGET_MS = 55 * 1000;

// ── Weather guidance (Open-Meteo; no API key) ──
const WEATHER_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const WEATHER_AIR_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const WEATHER_CACHE_KEY = 'tings_weather_cache_v1';
const WEATHER_WEEKLY_TTL_MS = 6 * 60 * 60 * 1000;
const WEATHER_NEAR_TTL_MS = 15 * 60 * 1000;
const WEATHER_NEAR_TRIGGER_MS = 90 * 60 * 1000;
const WEATHER_NEAR_MIN_HORIZON_MS = 2 * 60 * 60 * 1000;
const WEATHER_NEAR_AFTER_END_MS = 30 * 60 * 1000;
const WEATHER_NEAR_MAX_HORIZON_MS = 4 * 60 * 60 * 1000;
const WEATHER_SAME_PLACE_M = 40000;               // reuse home/other forecast inside ~25 miles
const MAX_WEATHER_PROFILES = 10;
const WEATHER_FETCH_BATCH_SIZE = 8;               // provider-supported multi-coordinate request chunk
const WEATHER_PERIOD_RANGE_MIN_MS = 2 * 60 * 60 * 1000; // range on a card only after ~2h
const WEATHER_PERIOD_RANGE_DELTA_C = 2;                 // and only when feels-like actually moves
const WEATHER_STABLE_MARGINS = {
  precipitation_probability:20,
  precipitation:0.2,
  snowfall:0.1,
  temperature_2m:3,
  apparent_temperature:3,
  wind_speed_10m:8,
  wind_gusts_10m:10,
  uv_index:1.5,
  us_aqi:20,
  european_aqi:15
};

// ── Prayer times (dynamic habit windows) ──
// Prayer-time anchors a habit's allowed/preferred time endpoint can be tied to.
// 'maghrib' is the same moment as sunset; both keys are accepted as aliases.
const PRAYER_ANCHORS = ['fajr','sunrise','dhuhr','asr','maghrib','isha','midnight'];
const PRAYER_ANCHOR_LABELS = {
  fajr:'Fajr', sunrise:'Sunrise', dhuhr:'Dhuhr',
  asr:'Asr', maghrib:'Maghrib (sunset)', isha:'Isha', midnight:'Islamic midnight'
};
const PRAYER_GENERIC_LABELS = {
  fajr:'Dawn', sunrise:'Sunrise', dhuhr:'Solar noon',
  asr:'Afternoon', maghrib:'Sunset', isha:'Night', midnight:'Night midpoint'
};
// Calculation methods exposed in Settings. Keys mirror adhan.CalculationMethod
// factory names; labels are the friendly strings users recognise. The default
// matches the user's request: North American (ISNA).
const PRAYER_METHODS = [
  {key:'NorthAmerica',  label:'North America (ISNA)'},
  {key:'MuslimWorldLeague', label:'Muslim World League'},
  {key:'Egyptian',      label:'Egyptian General Authority'},
  {key:'Karachi',       label:'University of Karachi'},
  {key:'UmmAlQura',     label:'Umm al-Qura (Makkah)'},
  {key:'Dubai',         label:'Dubai'},
  {key:'MoonsightingCommittee', label:'Moonsighting Committee Worldwide'},
  {key:'Kuwait',        label:'Kuwait'},
  {key:'Qatar',         label:'Qatar'},
  {key:'Singapore',     label:'Singapore'},
  {key:'Tehran',        label:'Tehran'},
  {key:'Turkey',        label:'Turkey (Diyanet)'},
  {key:'Other',         label:'Other'}
];
const DEFAULT_PRAYER_METHOD = 'NorthAmerica';
const DEFAULT_PRAYER_MADHAB = 'shafi';
// Cap on the offset (signed minutes) a user can attach to an anchor. ±12 h is
// well past any sane "sunrise + a few hours" / "isha - 30 min" use case but
// keeps typos from producing nonsense like 99999.
const PRAYER_OFFSET_MAX_MIN = 720;

const MAX_RHYTHM_DAYS = 183;
const MIN_RHYTHM_DAYS = 0.2;
const DEFAULT_TOAST_MS = 2800;
const DEFAULT_MIN_GAP_MINUTES = 0;
const MAX_MIN_GAP_MINUTES = 720;
const DEFAULT_DURATION_MINUTES = 30;
const DEFAULT_MIN_CHUNK_MINUTES = 30;
const DEFAULT_EARLY_WINDOW_DAYS = 1;
const DEFAULT_DELAY_ALLOWANCE_DAYS = 0;
const TIME_PICKER_STEP_MINUTES = 5;
const MIN_BREAKABLE_CHUNK_MINUTES = 15;
const MAX_NOTE_CHARS = 200;
/** Soft location preference among allowed places. */
const LOCATION_PREF_LEVELS = ['avoid','little','high'];
const LOCATION_PREF_SCORE = {avoid:-40, little:12, high:36};
const DEFAULT_PRIORITY = 2; // P0 (critical) .. P5 (someday); new items default to P2
const PRIORITY_LABELS = ['P0','P1','P2','P3','P4','P5'];
const DEFAULT_AVAILABILITY_MINUTES = [400,200,200,200,200,200,400];
const DEFAULT_BLOCKED_TIMES = [
  {label:'sleep',days:[0,1,2,3,4,5,6],start:1380,end:300}
];
const WEEKDAY_LABELS = ['sun','mon','tue','wed','thu','fri','sat'];
const SWIPE_THRESHOLD = 60;
const SWIPE_ACTION_WIDTH = 68;
// A tray shows every action up to this many. Past that, the last slot is More.
const SWIPE_VISIBLE_MAX = 4;
// The revealed action panel is anchored at the row edge, so it must extend this
// far under the card's rounded corner (matches --card-radius:20px) or the card's
// round corner leaves a blank gap with a sharp panel corner showing through.
const SWIPE_CORNER_PAD = 20;
const SNAP_TRANSITION = 'transform 190ms cubic-bezier(.3,.7,.2,1)';
// Collapse the backing only once the card has covered it.
const WIDTH_TRANSITION = 'width 0s 190ms';
const SORT_PRESETS = {
  balanced:{
    focus:'balanced',planWindowDays:3,
    planWeight:100,dueWeight:100,progressWeight:70,trendWeight:55,rhythmWeight:55,
    buildWeight:100,limitWeight:70,stopWeight:130,newWeight:90,
    newBuildMode:'gentle',dueMode:'relative',buildLookAheadDays:3,buildRiseAt:75,limitMode:'overdue',stopMode:'watch',rhythmBias:0,locationWeight:70
  },
  build:{
    focus:'build',planWindowDays:3,
    planWeight:95,dueWeight:135,progressWeight:105,trendWeight:75,rhythmWeight:60,
    buildWeight:140,limitWeight:50,stopWeight:12,newWeight:125,
    newBuildMode:'rise',dueMode:'relative',buildLookAheadDays:7,buildRiseAt:65,limitMode:'quiet',stopMode:'quiet',rhythmBias:12,locationWeight:60
  },
  planned:{
    focus:'balanced',planWindowDays:7,
    planWeight:175,dueWeight:85,progressWeight:55,trendWeight:40,rhythmWeight:40,
    buildWeight:95,limitWeight:65,stopWeight:35,newWeight:70,
    newBuildMode:'gentle',dueMode:'date',buildLookAheadDays:3,buildRiseAt:80,limitMode:'overdue',stopMode:'recent',rhythmBias:0,locationWeight:75
  },
  todayFirst:{
    focus:'balanced',planWindowDays:3,
    planWeight:120,dueWeight:140,progressWeight:60,trendWeight:50,rhythmWeight:50,
    buildWeight:110,limitWeight:80,stopWeight:110,newWeight:100,
    newBuildMode:'gentle',dueMode:'relative',buildLookAheadDays:3,buildRiseAt:70,limitMode:'overdue',stopMode:'watch',rhythmBias:0,locationWeight:80
  }
};
const DEFAULT_SORT_SETTINGS = {
  ...SORT_PRESETS.todayFirst,
  preset:'todayFirst',
  cardDetailLevel:'simple',
  customCardDetails:null,
  showSnoozed:false,
  showSampleOnCards:true,
  showPinnedOnCards:true,
  showTaskDateOnCards:true,
  showPlansOnCards:true,
  showDayScheduleOnCards:false,
  showTimeWindowOnCards:false,
  showSnoozedUntilOnCards:true,
  showDurationOnCards:false,
  showRepetitionOnCards:true,
  showFlexibilityOnCards:false,
  showTopicsOnCards:false,
  showLocationOnCards:false,
  showRemindersOnCards:true,

  // The fast graph planner is the default. The exact ILP packer (lazy-loads
  // GLPK) remains available for saved settings that opt into it.
  agendaOptimizer:false,
  mapBaseLayer:'street',
  // Unified agenda placement score (lower = better). All soft signals share
  // one comparable scale — no special-case overrides for due/near/tonight.
  //   travel       — per minute of commute for this placement
  //   cluster      — per unit of on-site / co-locate savings
  //   day          — multiplier on day-offset (ASAP / on-time) penalty
  //   asap         — per minute later than the earliest fit that day
  //   scarce       — per ms overlapping a scarce allowed window
  //   preference   — multiplier on soft preferred time/place/weekday penalty
  agendaScoreWeights:{
    travel:1,
    cluster:1,
    day:1,
    // Within-day clock delay — weak vs preference/scarce; day-offset carries ASAP.
    asap:0.12,
    scarce:0.05,
    preference:1.5
  },
  reminders:false,
  pushDetailed:false,
  defaultType:'keepup',
  defaultTarget:7,
  defaultPriority:DEFAULT_PRIORITY,
  defaultDurationMinutes:DEFAULT_DURATION_MINUTES,
  defaultEarlyWindowDays:DEFAULT_EARLY_WINDOW_DAYS,
  defaultDelayAllowanceDays:DEFAULT_DELAY_ALLOWANCE_DAYS,
  defaultBreakable:false,
  defaultMinChunkMinutes:DEFAULT_MIN_CHUNK_MINUTES,
  defaultTopics:[],
  defaultAutoMarkMinutes:null,
  defaultAutoMarkMode:'manual',
  defaultAllowedWeekdays:[],
  defaultAllowedTimeStart:null,
  defaultAllowedTimeEnd:null,
  defaultLocationIds:[],
  defaultAnywhereAllowed:true,
  // Separate creation profile; legacy shared defaults migrate on load/save.
  taskDefaults:null,

  // Simple keeps early indicators; progress and order marks are Custom options.
  // Activity dots remain a separate choice.
  showStatusOnCards:false,
  showEarlyOnCards:true,
  // Right-side scheduled time on each item: 'time' = clock + time,
  // 'icon' = symbol only, 'hide' = nothing.
  showAgendaTimesOnCards:'time',
  // Two-week dot history under each item.
  showTrailOnCards:true,
  // Minimal mode keeps the card quiet: dots and the scheduled time stay off
  // until switched on under Appearance → on each card. The status line stays on.
  minimalShowTrailOnCards:false,
  minimalShowAgendaTimeOnCards:false,
  minimalShowCueOnCards:true,
  // One-line status ("due today", "on track", ...) on the full card.
  showCueOnCards:true,
  // Before/after, doing-now, and linked marks between items.
  showOrderPillsOnCards:false,

  // Simplified surface: strips home cards, detail panes, and calendar overview
  // chrome. Does not change scoring, packing, or what is due. Opt-in from
  // Settings — new users start on the full surface (see loadSortSettings).
  minimalMode:false,

  // Today's progress card pinned to the top of Home. Off until someone asks:
  // the card waits in Calendar, so a new user's Home stays just the agenda.
  showTodayStats:false,

  soundEffects:true,
  compactMode:false,
  fontScale:'medium',
  themeMode:'system',
  colorPalette:'default',

  homeCityName:'',
  homeCityLat:null,
  homeCityLng:null,
  weatherProfiles:[],
  // Keep ambient forecast chrome icon-only unless the user explicitly wants
  // the low/high range beside each day.
  showWeatherTemperatureRanges:true,
  // Optional interval forecasts on busy/travel agenda surfaces. Habit and
  // task cards opt in per item (`showWeather`). These are presentation only:
  // they never opt an item into weather-guided placement. Travel keeps its
  // forecast on by default because conditions directly affect the leg.
  showWeatherOnBusyTimes:false,
  showWeatherOnTravel:true,
  // Temperature unit for weather display: 'auto' infers from the home city's
  // country (Fahrenheit countries → °F, else °C); 'c'/'f' override. Forecast
  // data and rule bounds are always stored in °C — display-only: the profile
  // editor converts rule bounds to/from this unit at the last step.
  weatherTempUnit:'auto',
  // Precipitation (and snowfall) display unit: 'auto' infers from the home
  // city's country (US-aligned measure countries → in, else mm); 'mm'/'in'
  // override. Forecast data and rule bounds are always stored in mm/cm;
  // the profile editor converts rule bounds to/from this unit.
  weatherPrecipUnit:'auto',
  // Wind display unit (speeds and gusts): 'auto' infers from the home city's
  // country ('mph' regions, else km/h); 'kmh'/'mph' override. Forecast data
  // and rule bounds are always stored in km/h; the profile editor converts
  // rule bounds to/from this unit.
  weatherWindUnit:'auto',
  // Two-letter country code of the home city, captured from the geocoder when
  // the city is set (and backfilled once for existing cities) to drive 'auto'.
  homeCityCountry:'',
  prayerIslamicNames:false,

  topics:[],
  locations:[],
  travel:{},
  defaultTravelMode:DEFAULT_TRAVEL_MODE,
  prayerMethod:DEFAULT_PRAYER_METHOD,           // adhan.CalculationMethod key
  prayerMadhab:DEFAULT_PRAYER_MADHAB,           // 'shafi' | 'hanafi'
  lastKnownLocationId:null,
  locationOptIn:false,           // user granted geolocation (coords never persisted)
  pinnedLocationId:null,         // a manually-pinned "I am at" id; takes precedence over auto detection
  availabilityMinutes:DEFAULT_AVAILABILITY_MINUTES,
  availabilityOverrides:{},
  blockedTimes:DEFAULT_BLOCKED_TIMES,
  /** Per-day cancelled block instances: {'YYYY-MM-DD':['label|start|end', ...]} */
  cancelledBlocks:{},
  /** Per-day clock edits for one block instance: {'YYYY-MM-DD':{'label|start|end':{start,end}}} */
  blockedTimeOverrides:{},
  /** Breakable habit that receives imported calendar minutes as progress (null = off). */
  calendarCreditHabitId:null,
  /** All-day calendar rows: 'skip' (default) or 'tasks' (dated untimed). */
  calendarAllDayMode:'skip',

  /** Auto-delete completed tasks older than this many days (2 | 3 | 7); 0 = never. */
  completedTaskRetentionDays:0,
  /** Keep newest N actual logs per non-task habit; 0 = all (12 | 30 | 60 | 0). */
  habitLogKeepCount:0,
  /** 2 = cleanup is opt-in. Older saves carried 7 / 30 as defaults nobody chose. */
  retentionVersion:2,
  /** Timestamp of last monthly auto retention cleanup (0 = never). */
  lastRetentionCleanupAt:0,

  // On by default with on-device Needle 3, or an existing Ollama / LM Studio
  // server. URLs stay on this machine or a private LAN/Tailscale address —
  // habit names never go to a public cloud model from this toggle. A public
  // HTTPS origin (GitHub Pages) can still call that local server if Ollama
  // allows the site and the browser grants local-network access. Turning the
  // assistant on never downloads model assets; that stays an explicit action.
  localAssistant:true,
  localAssistantProvider:'needle',
  // v2 flips installs that never configured an assistant to enabled Needle 3.
  // Persisted on every save so the migration runs at most once.
  localAssistantSetupVersion:2,
  localAssistantUrl:'',
  localAssistantModel:'',
  localAssistantDebug:false,
  // Thinking depth asked of the model: 'high', 'low', or 'off'.
  localAssistantReasoning:'high',
  // On-device fallback tier for the open-item Summary chat: 'auto' answers
  // unmatched questions and rescues dead-end edits with the native tiny LLM;
  // 'off' keeps every turn on the deterministic + Needle path. The model id
  // must exist in the native manifest's model list; blank uses the native
  // recommendation.
  localAssistantFallback:'auto',
  localAssistantFallbackModel:'',
  // Retained for settings compatibility. Natural-language routing is always
  // model-first; deterministic code validates tool calls and app data only.
  localAssistantModelOnly:true,
  localAssistantRoutingVersion:2
};

const ASSISTANT_OLLAMA_ORIGIN = 'http://127.0.0.1:11434';
const ASSISTANT_LMSTUDIO_ORIGIN = 'http://127.0.0.1:1234';
const ASSISTANT_DEFAULT_MODEL = 'qwen3.8:27b-mlx';
const ASSISTANT_LOOPBACK_HOSTS = ['127.0.0.1','localhost','[::1]','::1'];

function normalizeLocalAssistantProvider(value){
  return ['needle','auto','ollama','lmstudio'].includes(value) ? value : 'needle';
}
function normalizeLocalAssistantModel(value){
  return String(value || '').trim().replace(/\s+/g,' ').slice(0,80);
}
// The on-device fallback only toggles off; an unknown value stays on (auto).
function normalizeLocalAssistantFallback(value){
  return value === 'off' ? 'off' : 'auto';
}
function normalizeLocalAssistantFallbackModel(value){
  return String(value || '').trim().replace(/\s+/g,' ').slice(0,80);
}
function normalizeLocalAssistantReasoning(value){
  return value === 'low' || value === 'off' ? value : 'high';
}
function assistantNormalizeHostname(host){
  return String(host || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
}
function assistantIpv4Octets(host){
  const parts = String(host || '').split('.');
  if(parts.length !== 4)return null;
  const out = [];
  for(let i = 0; i < 4; i++){
    if(!/^\d{1,3}$/.test(parts[i]))return null;
    const n = Number(parts[i]);
    if(!Number.isInteger(n) || n > 255)return null;
    out.push(n);
  }
  return out;
}
function assistantHostIsLoopback(host){
  const h = assistantNormalizeHostname(host);
  if(h === 'localhost' || h === '::1' || h.endsWith('.localhost'))return true;
  const parts = assistantIpv4Octets(h);
  return Boolean(parts && parts[0] === 127);
}
function assistantIpv4IsPrivateLan(host){
  const parts = assistantIpv4Octets(host);
  if(!parts)return false;
  const a = parts[0], b = parts[1];
  if(a === 10)return true;
  if(a === 127)return true;
  if(a === 192 && b === 168)return true;
  if(a === 172 && b >= 16 && b <= 31)return true;
  if(a === 169 && b === 254)return true;
  if(a === 100 && b >= 64 && b <= 127)return true;
  return false;
}
function assistantHostLooksTailscale(host){
  const h = assistantNormalizeHostname(host);
  if(h === 'ts.net' || h.endsWith('.ts.net'))return true;
  const parts = assistantIpv4Octets(h);
  return Boolean(parts && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127);
}
function assistantHostIsPrivateLan(host){
  const h = assistantNormalizeHostname(host);
  if(assistantHostIsLoopback(h))return true;
  if(h === 'ts.net' || h.endsWith('.ts.net') || h.endsWith('.local'))return true;
  if(assistantIpv4IsPrivateLan(h))return true;
  if(h.includes(':')){
    if(h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd'))return true;
  }
  return false;
}
function assistantRejectedUrlHint(){
  return 'That address was not saved. Use this computer (127.0.0.1), a private Wi-Fi URL, or preferably the HTTPS .ts.net URL printed by Tailscale Serve.';
}
// The client appends /api/... or /v1/... itself, so a pasted endpoint tail is
// dropped rather than doubled.
const ASSISTANT_URL_ENDPOINT_TAIL = /\/(?:v1(?:\/(?:chat\/completions|completions|models))?|api(?:\/(?:chat|generate|tags|show))?)$/i;
/** Base path of a private gateway that fronts several model servers on one origin. */
function assistantUrlBasePath(pathname){
  let path = String(pathname || '');
  for(let i = 0; i < 3; i++){
    const next = path.replace(/\/+$/, '').replace(ASSISTANT_URL_ENDPOINT_TAIL, '');
    if(next === path)break;
    path = next;
  }
  const parts = path.split('/').filter(seg => seg && seg !== '.' && seg !== '..');
  if(!parts.length)return '';
  return `/${parts.slice(0,4).join('/')}`.slice(0,64).replace(/\/+$/, '');
}
function normalizeLocalAssistantUrl(value){
  const s = String(value || '').trim();
  if(!s)return '';
  try{
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(s);
    const bareHost = s.split(/[/:?#]/,1)[0].toLowerCase();
    const raw = hasScheme ? s : `${bareHost.endsWith('.ts.net') ? 'https' : 'http'}://${s}`;
    const u = new URL(raw);
    if(u.protocol !== 'http:' && u.protocol !== 'https:')return '';
    if(!assistantHostIsPrivateLan(u.hostname))return '';
    if(u.protocol === 'http:' && !u.port)u.port = '11434';
    return `${u.origin}${assistantUrlBasePath(u.pathname)}`;
  }catch(_){
    return '';
  }
}
function assistantUrlIsLoopback(url){
  try{
    const base = (typeof location !== 'undefined' && location.href) ? location.href : 'http://127.0.0.1/';
    return assistantHostIsLoopback(new URL(String(url || ''), base).hostname);
  }catch(_){
    return false;
  }
}
function assistantUrlAddressSpace(url){
  try{
    const base = (typeof location !== 'undefined' && location.href) ? location.href : 'http://127.0.0.1/';
    const host = new URL(String(url || ''), base).hostname;
    if(assistantHostIsLoopback(host))return 'loopback';
    if(assistantHostIsPrivateLan(host))return 'local';
  }catch(_){}
  return '';
}
function assistantPublicPageOrigin(){
  try{
    if(typeof location === 'undefined' || !location.origin || location.origin === 'null')return '';
    if(location.protocol !== 'http:' && location.protocol !== 'https:')return '';
    if(assistantHostIsLoopback(location.hostname))return '';
    return location.origin;
  }catch(_){
    return '';
  }
}
function assistantHostPlatform(){
  try{
    const hint = (typeof navigator !== 'undefined' && navigator.userAgentData && navigator.userAgentData.platform)
      || (typeof navigator !== 'undefined' && navigator.platform)
      || (typeof navigator !== 'undefined' && navigator.userAgent)
      || '';
    const p = String(hint);
    if(/Win/i.test(p))return 'windows';
    if(/Linux/i.test(p) && !/Android/i.test(p))return 'linux';
    return 'mac';
  }catch(_){
    return 'mac';
  }
}
function assistantGuideOrigin(origin){
  if(origin != null && String(origin).trim())return String(origin).trim();
  const page = assistantPublicPageOrigin();
  return page || 'https://lanbeee.github.io';
}
function assistantOllamaOriginsAllowText(origin, platform){
  const page = assistantGuideOrigin(origin);
  const which = platform || assistantHostPlatform();
  if(which === 'windows')return `setx OLLAMA_ORIGINS "${page}"`;
  if(which === 'linux')return `OLLAMA_ORIGINS="${page}" ollama serve`;
  return `launchctl setenv OLLAMA_ORIGINS "${page}"`;
}
function assistantOllamaHostAllowText(platform){
  const which = platform || assistantHostPlatform();
  if(which === 'windows')return 'setx OLLAMA_HOST "0.0.0.0:11434"';
  if(which === 'linux')return 'OLLAMA_HOST="0.0.0.0:11434" ollama serve';
  return 'launchctl setenv OLLAMA_HOST "0.0.0.0:11434"';
}
function assistantOllamaSetupCommands(origin, platform){
  const which = platform || assistantHostPlatform();
  const page = assistantGuideOrigin(origin);
  if(which === 'linux')return `OLLAMA_ORIGINS="${page}" OLLAMA_HOST="0.0.0.0:11434" ollama serve`;
  return `${assistantOllamaOriginsAllowText(origin, which)}\n${assistantOllamaHostAllowText(which)}`;
}
function assistantOllamaRestartHint(platform){
  const which = platform || assistantHostPlatform();
  if(which === 'windows')return 'Fully quit Ollama from the taskbar, then open it again. The commands do nothing until you do this.';
  if(which === 'linux')return 'Stop the running Ollama process, then start it again. The commands do nothing until you do this.';
  return 'Fully quit Ollama from the menu bar at the top of the screen, then open it again. The commands do nothing until you do this.';
}
/** Minimum gap between automatic retention cleanup passes (≈1 month). */
const RETENTION_CLEANUP_INTERVAL_MS = 30 * 86400000;
const COMPLETED_TASK_RETENTION_DAYS = [2,3,7,0];
const HABIT_LOG_KEEP_COUNTS = [12,30,60,0];
const LIMIT_MODE_POLICY = {
  quiet:{readyAt:1.8,threshold:2.1,ceiling:54,base:8,earlyBase:0,earlyRise:1,progress:0.08,progressEarly:0.01,trend:0.08,trendEarly:0},
  overdue:{readyAt:1,threshold:1.25,ceiling:66,base:14,earlyBase:0,earlyRise:2,progress:0.16,progressEarly:0.02,trend:0.22,trendEarly:0.02},
  near:{readyAt:0.8,threshold:1,ceiling:74,base:18,earlyBase:4,earlyRise:12,progress:0.38,progressEarly:0.12,trend:0.42,trendEarly:0.14},
  active:{readyAt:0.45,threshold:0.7,ceiling:86,base:26,earlyBase:12,earlyRise:22,progress:0.62,progressEarly:0.3,trend:0.68,trendEarly:0.34}
};
const STOP_MODE_POLICY = {
  quiet:{steps:[[1,12],[3,8],[7,4]],fallback:0,progress:0.08,mix:{due:0.38,progress:0.12,trend:0.12},cap:12,offset:-16,focus:1},
  watch:{steps:[[1,34],[2,24],[4,14],[7,6]],fallback:1,progress:0.18,mix:{due:0.62,progress:0.22,trend:0.22},focus:1},
  recent:{steps:[[1,58],[2,44],[4,28],[7,14]],fallback:3,progress:0.34,mix:{due:0.78,progress:0.28,trend:0.3},focus:1},
  active:{steps:[[1,92],[2,78],[4,58],[7,34]],fallback:8,progress:0.62,mix:{due:1.5,progress:0.85,trend:0.65},focus:1}
};
const BASE_SORT_MIX = {now:0.82,plan:1.45,due:1.35,progress:0.72,trend:0.7,rhythm:1,newness:1,location:0.85};
const FOCUS_TYPE_SCALE = {
  balanced:{keepup:1,reduce:1,zero:1,task:1},
  build:{keepup:1.22,reduce:0.78,zero:1,task:0.92},
  space:{keepup:0.88,reduce:1.22,zero:1.12,task:0.92}
};

const $ = id => document.getElementById(id);

// TRUE when a Google Maps API key has been configured. Mirrors pushConfigured()
// in push-client.js: the 'YOUR_' prefix is the disabled sentinel.
function mapsConfigured(){
  return Boolean(MAPS_API_KEY) && !MAPS_API_KEY.includes('YOUR_');
}

function feedbackFormConfigured(){
  return Boolean(FEEDBACK_FORM_URL) && !String(FEEDBACK_FORM_URL).includes('YOUR_') && /^https:\/\//i.test(FEEDBACK_FORM_URL);
}

// "Is the layout wide enough to mount sheets in side panes?"  True whenever
// the viewport can fit 2+ panes (>= 960px). Driven by body[data-pane-count]
// which viewport.js keeps in sync with the window size.
function paneTierActive() {
  const count = document.body && document.body.dataset ? document.body.dataset.paneCount : '';
  return count === '2' || count === '3';
}

function isThreePaneTier() {
  return document.body && document.body.dataset && document.body.dataset.paneCount === '3';
}

let detailIdx = null;
let snoozeIdx = null;
let snoozeFromDetail = false;
let snoozeStep = 'choices'; // choices | until | days
let snoozeCalOffset = 0;
let snoozeCalUntilKey = '';
let snoozeTimeSuggested = false; // time filled for the user, not typed by them
let snoozeCalSelectedDates = new Set();
let activityIdx = null;
let detailStripOffset = 0; // 14-day strip window shifts (see detailStripWindow)
let detailVizMode = 'calendar'; // merged pane slot: 'calendar' strip | 'gaps' graph
let overviewMonthOffset = 0;
let overviewRecentOffset = 0;
let overviewTopicFilter = 'all';
let overviewLocationFilter = 'all';
let overviewTypeFilter = 'all';
let overviewWhenFilter = 'all';
let overviewPriorityFilter = 'all';
let overviewDurationFilter = 'all';
let overviewTraitFilter = 'all';
let overviewRangeFilter = 'recent';
let homeTopicFilter = 'all';
let homeLocationFilter = 'all';
let homeTypeFilter = 'all';
let homeWhenFilter = 'all';
let homePriorityFilter = 'all';
let homeDurationFilter = 'all';
let homeTraitFilter = 'all';
let dayLogsKey = null;
let dayLogsStep = 'list'; // list | item | add | avail
let dayLogsItemIndex = null;
let dayLogsMoving = false;
let overviewListPane = 'plan'; // plan | care | past (around-today only)
let _overviewStretchCache = null;
// Week snapshot for calendar overlay when home skipped week mode (minimal).
// Independent of `_homeRenderedWeek` so a category-grouped home render cannot
// wipe it and force a synchronous rebuild on the next calendar tap.
let _overviewWeekSnapshot = null;
let _overviewWeekSnapshotKey = '';
let _overviewWeekFillToken = 0;
let _overviewWeekFillInflightKey = '';
let _overviewWeekFillCoverDays = 0;
// Week calendar view (overview-week.js): offset of the leftmost visible day
// from today. 0 = today. 7+ is still inside the 14-day plan (preview).
// daySel is a local date key.
let weekViewOffset = 0;
let weekViewDaySel = null;
let weekViewGen = 0;
let selectedType = 'keepup';
let sortSettings = null;
let searchQuery = '';

let swipeOpenCard = null;
let toastTimer = null;
let actionToastTimer = null;
let navSuppressTimer = null;
let pendingAction = null;
let lastScrollY = 0;
let headerHidden = false;
let headerRevealPull = 0;
let buttonPointer = null;
let suppressNativeButton = null;
let settingsPointer = null;
let detailTuneOriginal = null;
let detailScheduleView = 'allowed';
let calendarPointer = null;
let searchDismissPointer = null;
