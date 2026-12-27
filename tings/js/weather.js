// Keyless Open-Meteo forecasts and pure weather placement guidance.
// Forecast data is cached separately from personal backups. Open-Meteo receives
// the home-city coordinate plus the effectively guided scheduled places.

const WEATHER_METRICS = {
  temperature_2m:{label:'temperature',unit:'°C',aggregate:'mean',range:'−20–40',hint:'°C · 0 freezes · 20 mild · 30+ hot'},
  apparent_temperature:{label:'feels like',unit:'°C',aggregate:'mean',range:'−20–40',hint:'°C · temperature adjusted for wind and humidity'},
  precipitation_probability:{label:'rain chance',unit:'%',aggregate:'max',range:'0–100',hint:'% chance · 0–20 dry · 30–60 unsettled · 70+ wet'},
  precipitation:{label:'precipitation',unit:'mm',aggregate:'sum',range:'0–10',hint:'mm during the item · under 2.5 light · over 7.5 heavy'},
  snowfall:{label:'snowfall',unit:'cm',aggregate:'sum',range:'0–10',hint:'cm during the item'},
  wind_speed_10m:{label:'wind',unit:'km/h',aggregate:'max',range:'0–60',hint:'km/h · under 12 light · 20 fresh · 35+ strong'},
  wind_gusts_10m:{label:'gusts',unit:'km/h',aggregate:'max',range:'0–90',hint:'km/h peak gusts · 60+ feels stormy'},
  uv_index:{label:'UV',unit:'',aggregate:'max',range:'0–11',hint:'UV index · 0–2 low · 3–5 moderate · 6–7 high · 8+ very high'},
  us_aqi:{label:'US AQI',unit:'',aggregate:'max',air:true,range:'0–300',hint:'air quality · 0–50 good · 51–100 moderate · 101+ unhealthy'},
  european_aqi:{label:'EU AQI',unit:'',aggregate:'max',air:true,range:'0–100',hint:'air quality · 0–20 good · 21–40 fair · 41–60 moderate · 61+ poor'}
};
let _weatherRefreshLocks=[];
const WEATHER_FORECAST_MAX_AGE_MS = 8 * 60 * 60 * 1000;
const WEATHER_SAVED_DAY_MAX_AGE_MS = 48 * 60 * 60 * 1000;

// ── Temperature display unit ────────────────────────────────────────────
// Forecast payloads, rule bounds, and margins are always °C (what Open-Meteo
// returns and what the planner scores). These helpers convert only at the
// last formatting step, so flipping the unit needs no refetch or replan.
const WEATHER_FAHRENHEIT_COUNTRY_CODES = new Set([
  'US','AS','GU','MP','PR','VI', // United States + territories
  'BS','KY','TC','PW','FM','MH','LR','MM'
]);

function normalizeWeatherTempUnit(value){
  return value === 'c' || value === 'f' ? value : 'auto';
}

function weatherTempUnitForCountry(countryCode){
  return WEATHER_FAHRENHEIT_COUNTRY_CODES.has(String(countryCode || '').trim().toUpperCase()) ? 'f' : 'c';
}

//PURE: effective unit for the given settings ('auto' resolves via the home
// city's country; unknown country defaults to Celsius).
function weatherEffectiveTempUnit(settings){
  const mode=normalizeWeatherTempUnit(settings && settings.weatherTempUnit);
  return mode === 'auto' ? weatherTempUnitForCountry(settings && settings.homeCityCountry) : mode;
}

function weatherUsesFahrenheit(settings){
  const s=settings || weatherSettings();
  return weatherEffectiveTempUnit(s)==='f';
}

//PURE: raw °C → display-unit number (unrounded; callers round as before).
function weatherTempConverted(celsius){
  const c=Number(celsius);
  if(!Number.isFinite(c))return c;
  return weatherUsesFahrenheit() ? c*9/5+32 : c;
}

function weatherTempDisplay(celsius){
  return Math.round(weatherTempConverted(celsius));
}

function weatherTempUnitLabel(){
  return weatherUsesFahrenheit() ? '°F' : '°C';
}

function weatherTempUnitWord(){
  return weatherUsesFahrenheit() ? 'Fahrenheit' : 'Celsius';
}

// ── Precipitation + wind display units ──────────────────────────────────
// Same contract as temperature: forecast payloads and rule bounds stay in
// the API's metric units (mm, cm, km/h); these helpers convert only at the
// last formatting step. Snowfall follows the precipitation setting (cm↔in).
// The measure country set drops Liberia and Myanmar from the Fahrenheit list:
// both use °F for temperature but officially use metric distance and precipitation.
const WEATHER_IMPERIAL_MEASURE_COUNTRY_CODES = new Set([
  'US','AS','GU','MP','PR','VI', // United States + territories
  'BS','KY','TC','PW','FM','MH'
]);

function normalizeWeatherPrecipUnit(value){
  return value === 'mm' || value === 'in' ? value : 'auto';
}

function normalizeWeatherWindUnit(value){
  return value === 'kmh' || value === 'mph' ? value : 'auto';
}

function weatherMeasureUnitForCountry(countryCode){
  return WEATHER_IMPERIAL_MEASURE_COUNTRY_CODES.has(String(countryCode || '').trim().toUpperCase()) ? 'imperial' : 'metric';
}

//PURE: effective units for the given settings ('auto' resolves via the home
// city's country; unknown countries default to metric).
function weatherEffectivePrecipUnit(settings){
  const mode=normalizeWeatherPrecipUnit(settings && settings.weatherPrecipUnit);
  if(mode !== 'auto')return mode;
  return weatherMeasureUnitForCountry(settings && settings.homeCityCountry) === 'imperial' ? 'in' : 'mm';
}

function weatherEffectiveWindUnit(settings){
  const mode=normalizeWeatherWindUnit(settings && settings.weatherWindUnit);
  if(mode !== 'auto')return mode;
  return weatherMeasureUnitForCountry(settings && settings.homeCityCountry) === 'imperial' ? 'mph' : 'kmh';
}

function weatherSettings(){
  return (typeof sortSettings!=='undefined' && sortSettings ? sortSettings : null)
    || (typeof loadSortSettings==='function' ? loadSortSettings() : {});
}

function weatherUsesInches(settings){
  const s=settings || weatherSettings();
  return weatherEffectivePrecipUnit(s)==='in';
}

function weatherWindUsesMph(settings){
  const s=settings || weatherSettings();
  return weatherEffectiveWindUnit(s)==='mph';
}

//PURE: metric display values → display-unit numbers (unrounded; callers
// round exactly as they did before).
function weatherPrecipConverted(mm){
  const value=Number(mm);
  if(!Number.isFinite(value))return value;
  return weatherUsesInches() ? value/25.4 : value;
}

function weatherSnowConverted(cm){
  const value=Number(cm);
  if(!Number.isFinite(value))return value;
  return weatherUsesInches() ? value/2.54 : value;
}

function weatherWindConverted(kmh){
  const value=Number(kmh);
  if(!Number.isFinite(value))return value;
  return weatherWindUsesMph() ? value*0.621371 : value;
}

function weatherPrecipUnitLabel(){
  return weatherUsesInches() ? 'in' : 'mm';
}

function weatherSnowUnitLabel(){
  return weatherUsesInches() ? 'in' : 'cm';
}

function weatherWindUnitLabel(){
  return weatherWindUsesMph() ? 'mph' : 'km/h';
}

//PURE: one metric sample in raw API units → the display-unit number for its
// class, so rule summaries and cards convert the same way per metric.
function weatherMetricValueConverted(metric,value){
  if(metric==='temperature_2m' || metric==='apparent_temperature')return weatherTempConverted(value);
  if(metric==='wind_speed_10m' || metric==='wind_gusts_10m')return weatherWindConverted(value);
  if(metric==='precipitation')return weatherPrecipConverted(value);
  if(metric==='snowfall')return weatherSnowConverted(value);
  return Number(value);
}

function weatherMetricUnitLabel(metric){
  if(metric==='temperature_2m' || metric==='apparent_temperature')return weatherTempUnitLabel();
  if(metric==='wind_speed_10m' || metric==='wind_gusts_10m')return weatherWindUnitLabel();
  if(metric==='precipitation')return weatherPrecipUnitLabel();
  if(metric==='snowfall')return weatherSnowUnitLabel();
  return WEATHER_METRICS[metric]?.unit || '';
}

//PURE: display-unit number → raw API units (inverse of
// weatherMetricValueConverted), so the profile editor accepts bounds in the
// user's display unit while storage and the planner stay metric. Non-numeric
// input (including '' for "no bound") passes through untouched.
function weatherMetricValueToStored(metric,value){
  if(value === '' || value == null)return value;
  const n=Number(value);
  if(!Number.isFinite(n))return value;
  if(metric==='temperature_2m' || metric==='apparent_temperature')return weatherUsesFahrenheit() ? (n-32)*5/9 : n;
  if(metric==='wind_speed_10m' || metric==='wind_gusts_10m')return weatherWindUsesMph() ? n/0.621371 : n;
  if(metric==='precipitation')return weatherUsesInches() ? n*25.4 : n;
  if(metric==='snowfall')return weatherUsesInches() ? n*2.54 : n;
  return n;
}

//PURE: stored metric number → the display-unit number shown in rule fields
// (rounded to a typable precision; storage keeps full precision).
function weatherMetricDisplayValue(metric,value){
  const converted=weatherMetricValueConverted(metric,value);
  if(!Number.isFinite(converted))return converted;
  const decimals=(metric==='precipitation' || metric==='snowfall') && weatherUsesInches() ? 2 : 1;
  return Math.round(converted*10**decimals)/10**decimals;
}

//PURE: the suggested min–max placeholder range for a rule, converted to the
// effective display unit (meta.range is written against stored API units).
function weatherMetricRangeText(metric){
  const meta=WEATHER_METRICS[metric] || {};
  const parts=String(meta.range || '').split('–');
  if(parts.length!==2)return meta.range || '';
  const toDisplay=text=>weatherMetricDisplayValue(metric,String(text).replace('−','-'));
  const lo=toDisplay(parts[0]);
  const hi=toDisplay(parts[1]);
  if(!Number.isFinite(lo) || !Number.isFinite(hi))return meta.range || '';
  const fmt=n=>String(n).replace('-','−');
  return `${fmt(lo)}–${fmt(hi)}`;
}

// The rule-field scale hint, written against the effective display unit so
// the thresholds match what the user types. Unitless metrics (% / index
// scales) reuse their canonical wording.
function weatherMetricHintText(metric){
  const meta=WEATHER_METRICS[metric] || {};
  const unit=weatherMetricUnitLabel(metric);
  const fmt=v=>{const n=weatherMetricDisplayValue(metric,v);return Number.isFinite(n) ? String(Math.round(n*100)/100).replace('-','−') : String(v);};
  switch(metric){
    case 'temperature_2m':case 'apparent_temperature':
      return `${unit} · ${fmt(0)} freezes · ${fmt(20)} mild · ${fmt(30)}+ hot`;
    case 'precipitation':
      return `${unit} during the item · under ${fmt(2.5)} light · over ${fmt(7.5)} heavy`;
    case 'snowfall':
      return `${unit} during the item`;
    case 'wind_speed_10m':
      return `${unit} · under ${fmt(12)} light · ${fmt(20)} fresh · ${fmt(35)}+ strong`;
    case 'wind_gusts_10m':
      return `${unit} peak gusts · ${fmt(60)}+ feels stormy`;
    default:
      return meta.hint || '';
  }
}

// Home cities set before homeCityCountry existed have no stored country, so
// 'auto' cannot infer. Reverse-geocode the home coords once per session
// (offline-safe: failure just leaves the metric defaults until next boot).
// Runs on the boot-time settings snapshot: installs without a home city bail
// out before any request, and tests seed cities only after page load.
let _homeCityCountryBackfillAttempted=false;
async function maybeBackfillHomeCityCountry(){
  if(_homeCityCountryBackfillAttempted)return;
  _homeCityCountryBackfillAttempted=true;
  if(typeof reverseGeocodeCity!=='function')return;
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const anyAuto=normalizeWeatherTempUnit(settings.weatherTempUnit)==='auto'
    || normalizeWeatherPrecipUnit(settings.weatherPrecipUnit)==='auto'
    || normalizeWeatherWindUnit(settings.weatherWindUnit)==='auto';
  if(!anyAuto)return;
  if(String(settings.homeCityCountry || '').trim())return;
  // Number.isFinite on the raw fields: Number(null) is 0, and a home city is
  // genuinely required here — never infer from (0, 0).
  if(!Number.isFinite(settings.homeCityLat) || !Number.isFinite(settings.homeCityLng))return;
  try{
    const city=await reverseGeocodeCity(settings.homeCityLat,settings.homeCityLng);
    const code=String(city && city.countryCode || '').trim().toUpperCase().slice(0,2);
    if(!code || code===String(settings.homeCityCountry || '').toUpperCase())return;
    if(typeof updateSortSetting==='function'){
      updateSortSetting({homeCityCountry:code},{sync:false,renderNow:false});
    }else{
      saveSortSettings({...loadSortSettings(),homeCityCountry:code});
    }
    // Presentation-only change: refresh the mounted surfaces without a replan.
    if(typeof renderHomePresentationOnly==='function')renderHomePresentationOnly();
    else if(typeof render==='function')render();
  }catch{ /* stays Celsius until a later session */ }
}

function cleanWeatherProfileId(value){
  return typeof value === 'string' ? value.trim().slice(0,48) : '';
}

// A rule constrains only once it has a bound or a relative preference;
// otherwise it is kept (so bounds can be added later) but ignored.
function weatherRuleActive(rule){
  return Boolean(rule && (rule.min != null || rule.max != null || rule.relative !== 'none'));
}

function normalizeWeatherRuleImportance(value){
  if(value==='low' || value==='high')return value;
  return 'medium';
}

function weatherRuleImportanceWeight(rule){
  const importance=normalizeWeatherRuleImportance(rule && rule.importance);
  return importance==='high' ? 2 : (importance==='low' ? 0.5 : 1);
}

function normalizeWeatherRule(raw){
  const metric = raw && WEATHER_METRICS[raw.metric] ? raw.metric : 'precipitation_probability';
  const boundMode=raw && raw.boundMode==='percentile' ? 'percentile' : 'absolute';
  const numberOrNull = value=>{
    if(value === '' || value == null)return null;
    const n = Number(value);
    if(!Number.isFinite(n))return null;
    return boundMode==='percentile' ? Math.max(0,Math.min(100,n)) : Math.max(-500,Math.min(5000,n));
  };
  const relative = ['low','high'].includes(raw && raw.relative) ? raw.relative : 'none';
  return {
    metric,
    min:numberOrNull(raw && raw.min),
    max:numberOrNull(raw && raw.max),
    hard:Boolean(raw && raw.hard),
    relative,
    importance:normalizeWeatherRuleImportance(raw && raw.importance),
    boundMode
  };
}

function normalizeWeatherProfiles(raw){
  if(!Array.isArray(raw))return [];
  const out = [];
  const seen = new Set();
  for(const item of raw){
    if(!item || typeof item !== 'object')continue;
    let id = cleanWeatherProfileId(item.id);
    if(!id || seen.has(id))id = `weather-${Date.now().toString(36)}-${out.length}`;
    seen.add(id);
    // Never drop configured rules here: selecting "no preference" before
    // typing bounds must not delete the rule out from under the editor.
    const rules = (Array.isArray(item.rules) ? item.rules : [])
      .slice(0,8).map(normalizeWeatherRule);
    out.push({id,name:String(item.name || `Profile ${out.length + 1}`).trim().slice(0,32) || `Profile ${out.length + 1}`,rules});
    if(out.length >= MAX_WEATHER_PROFILES)break;
  }
  return out;
}

function weatherProfileById(id,settings){
  const clean = cleanWeatherProfileId(id);
  if(!clean)return null;
  const cached=settings?._weatherContext?.profiles;
  if(Array.isArray(cached))return cached.find(profile=>profile.id===clean) || null;
  return normalizeWeatherProfiles(settings && settings.weatherProfiles).find(profile=>profile.id === clean) || null;
}

function weatherCacheRead(){
  try{
    const raw = Storage.read(WEATHER_CACHE_KEY);
    return raw && typeof raw === 'object' ? raw : {};
  }catch{return {};}
}

function weatherCacheWrite(cache){
  try{
    Storage.write(WEATHER_CACHE_KEY,cache || {});
    if(!cache || !cache.weekly)weatherHeaderCacheWrite(null);
    return true;
  }
  catch{return false;}
}

let _weatherHeaderCacheRaw=undefined;
let _weatherHeaderCacheVal=null;

function weatherHeaderCacheRead(){
  try{
    if(typeof localStorage!=='undefined' && typeof Storage!=='undefined'
      && (typeof _defaultStorageRead==='undefined' || Storage.read===_defaultStorageRead)){
      const raw=localStorage.getItem(WEATHER_HEADER_CACHE_KEY);
      if(raw===_weatherHeaderCacheRaw)return _weatherHeaderCacheVal;
      _weatherHeaderCacheRaw=raw;
      const parsed=raw ? JSON.parse(raw) : null;
      _weatherHeaderCacheVal=parsed && typeof parsed==='object' && parsed.days && typeof parsed.days==='object' ? parsed : null;
      return _weatherHeaderCacheVal;
    }
    const raw=Storage.read(WEATHER_HEADER_CACHE_KEY);
    return raw && typeof raw==='object' && raw.days && typeof raw.days==='object' ? raw : null;
  }catch{return null;}
}

function weatherHeaderCacheWrite(entry){
  try{
    if(entry){
      Storage.write(WEATHER_HEADER_CACHE_KEY,entry);
      if(typeof localStorage!=='undefined'){
        _weatherHeaderCacheRaw=localStorage.getItem(WEATHER_HEADER_CACHE_KEY);
        _weatherHeaderCacheVal=entry;
      }
    }else{
      if(typeof localStorage!=='undefined')localStorage.removeItem(WEATHER_HEADER_CACHE_KEY);
      _weatherHeaderCacheRaw=null;
      _weatherHeaderCacheVal=null;
    }
    return true;
  }catch{return false;}
}

// Pre-compute and persist lightweight daily header snapshots for today,
// tomorrow, and the rest of the forecast week so cold-opening the weather
// page (including tomorrow morning before a fresh fetch returns) paints the
// real header immediately with no placeholder flash.
function weatherPrepHeaderCache(settings,weeklyBucket=null){
  const s=settings || weatherSettings();
  const home=weatherHomeCoords(s);
  if(!home)return null;
  const source=weeklyBucket && weatherSameCoords(weeklyBucket,home.lat,home.lng)
    ? weeklyBucket
    : s?._weatherContext;
  const fetchedAt=Number(source?.fetchedAt || source?.weeklyFetchedAt);
  const dayList=Array.isArray(source?.days) ? source.days : [];
  if(!Number.isFinite(fetchedAt) || fetchedAt<=0 || !dayList.length)return null;
  const cityName=String(s?.homeCityName || '').trim() || 'home city';
  const existing=weatherHeaderCacheRead();
  if(existing && weatherCoordsClose(existing.lat,existing.lng,home.lat,home.lng)
    && Number(existing.fetchedAt)===fetchedAt && existing.cityName===cityName
    && dayList.every(day=>{
      const key=day.key || forecastSampleDate(day.ts,source.timezone);
      return !key || Boolean(existing.days?.[key]);
    })){
    return existing;
  }
  const samples=Array.isArray(source.samples) ? source.samples : [];
  const samplesByKey=new Map();
  for(const sample of samples){
    if(!sample)continue;
    const key=forecastSampleDate(sample.ts,source.timezone);
    if(!key)continue;
    let bucket=samplesByKey.get(key);
    if(!bucket){bucket=[];samplesByKey.set(key,bucket);}
    bucket.push(sample);
  }
  const days={};
  for(const daily of dayList){
    const key=daily.key || forecastSampleDate(daily.ts,source.timezone);
    if(!key)continue;
    const cond=weatherRefineConditionGlyph(weatherCodePresentation(daily.weather_code),samplesByKey.get(key) || []);
    days[key]={code:cond.code,tone:cond.tone,glyph:cond.glyph,label:cond.label};
  }
  if(!Object.keys(days).length)return null;
  const entry={lat:home.lat,lng:home.lng,cityName,fetchedAt,days};
  weatherHeaderCacheWrite(entry);
  return entry;
}

function weatherPreppedHeaderForDay(dayBase,settings,now=Date.now()){
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return null;
  const key=weatherRequestedDayKey(ts);
  if(!key || key<weatherRequestedDayKey(now))return null;
  const s=settings || weatherSettings();
  const home=weatherHomeCoords(s);
  if(!home)return null;
  const maxAge=s?.minimalMode ? WEATHER_FORECAST_MAX_AGE_MS : WEATHER_SAVED_DAY_MAX_AGE_MS;
  const cityName=String(s?.homeCityName || '').trim() || 'home city';
  const prepped=weatherHeaderCacheRead();
  const preppedMatches=Boolean(prepped && weatherCoordsClose(prepped.lat,prepped.lng,home.lat,home.lng));
  const ctx=s?._weatherContext;
  if(ctx && Number(ctx.weeklyFetchedAt) && now-Number(ctx.weeklyFetchedAt)<=WEATHER_FORECAST_MAX_AGE_MS){
    const fetchedAt=Number(ctx.weeklyFetchedAt);
    if(preppedMatches && Number(prepped.fetchedAt)===fetchedAt && prepped.days[key]){
      const item=prepped.days[key];
      return {
        cityName,
        condition:{code:item.code,tone:item.tone,glyph:item.glyph,label:item.label},
        fetchedAt,saved:false
      };
    }
    const daily=(ctx.days || []).find(day=>day.key===key || forecastSampleDate(day.ts,ctx.timezone)===key);
    if(daily){
      return {cityName,condition:weatherCodePresentation(daily.weather_code),fetchedAt,saved:false};
    }
  }
  if(preppedMatches && prepped.days[key]){
    const fetchedAt=Number(prepped.fetchedAt);
    const age=now-fetchedAt;
    if(Number.isFinite(fetchedAt) && age<=maxAge){
      const item=prepped.days[key];
      return {
        cityName:String(s?.homeCityName || '').trim() || prepped.cityName || 'home city',
        condition:{code:item.code,tone:item.tone,glyph:item.glyph,label:item.label},
        fetchedAt,saved:age>WEATHER_FORECAST_MAX_AGE_MS
      };
    }
  }
  return null;
}

function weatherApplySheetHeader(dayBase,header){
  const date=new Date(dayBase).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  const title=document.getElementById('weather-context-title');
  const sub=document.getElementById('weather-context-sub');
  const eyebrow=document.getElementById('weather-context-eyebrow');
  const icon=document.getElementById('weather-context-icon');
  const head=icon?.closest('.context-sheet-head');
  if(!header){
    if(head && head.dataset.sky!=='cloud')head.dataset.sky='cloud';
    if(eyebrow && eyebrow.textContent!=='Forecast')eyebrow.textContent='Forecast';
    if(title && title.textContent!=='weather')title.textContent='weather';
    const unavailable=`${date} · forecast unavailable`;
    if(sub && sub.textContent!==unavailable)sub.textContent=unavailable;
    const emptyIcon='<i class="ti ti-cloud-off" aria-hidden="true"></i>';
    if(icon && icon.innerHTML!==emptyIcon)icon.innerHTML=emptyIcon;
    return;
  }
  const sky=header.condition?.tone || 'cloud';
  const eyebrowText=header.cityName || 'Forecast';
  const titleText=header.condition?.label || 'weather';
  const subText=`${date} · ${weatherDayFreshnessText(header)}`;
  const sceneHtml=forecastSceneHtml(header.condition);
  if(head && head.dataset.sky!==sky)head.dataset.sky=sky;
  if(eyebrow && eyebrow.textContent!==eyebrowText)eyebrow.textContent=eyebrowText;
  if(title && title.textContent!==titleText)title.textContent=titleText;
  if(sub && sub.textContent!==subText)sub.textContent=subText;
  if(icon && icon.innerHTML!==sceneHtml)icon.innerHTML=sceneHtml;
}

function weatherSeries(payload,section){
  const source = payload && payload[section];
  if(!source || !Array.isArray(source.time))return [];
  return source.time.map((rawTs,index)=>{
    const ts = Number(rawTs) * 1000;
    if(!Number.isFinite(ts))return null;
    const sample = {ts};
    for(const metric of Object.keys(WEATHER_METRICS)){
      const values = source[metric];
      const value = Array.isArray(values) ? Number(values[index]) : NaN;
      if(Number.isFinite(value))sample[metric] = value;
    }
    for(const field of ['weather_code','is_day']){
      const value=Array.isArray(source[field]) ? Number(source[field][index]) : NaN;
      if(Number.isFinite(value))sample[field]=value;
    }
    return sample;
  }).filter(Boolean);
}

const WEATHER_DAILY_FIELDS = [
  'weather_code','temperature_2m_min','temperature_2m_max',
  'apparent_temperature_min','apparent_temperature_max',
  'precipitation_probability_max','precipitation_sum','snowfall_sum',
  'wind_speed_10m_max','wind_gusts_10m_max','uv_index_max'
];

function weatherDailySeries(payload){
  const source=payload && payload.daily;
  if(!source || !Array.isArray(source.time))return [];
  const utcOffsetSeconds=Number(payload?.utc_offset_seconds) || 0;
  return source.time.map((rawTs,index)=>{
    const unixSeconds=Number(rawTs);
    const ts=unixSeconds*1000;
    if(!Number.isFinite(ts))return null;
    // Open-Meteo documents daily Unix timestamps as GMT+0 and asks clients to
    // apply utc_offset_seconds to recover the forecast location's date.
    const localClock=new Date((unixSeconds+utcOffsetSeconds)*1000);
    const key=`${localClock.getUTCFullYear()}-${String(localClock.getUTCMonth()+1).padStart(2,'0')}-${String(localClock.getUTCDate()).padStart(2,'0')}`;
    const day={ts,key};
    for(const field of WEATHER_DAILY_FIELDS){
      const value=Array.isArray(source[field]) ? Number(source[field][index]) : NaN;
      if(Number.isFinite(value))day[field]=value;
    }
    return day;
  }).filter(Boolean);
}

function weatherNormalizePayload(payload,kind,now = Date.now()){
  const section = kind === 'near' ? 'minutely_15' : 'hourly';
  const samples = weatherSeries(payload,section);
  if(kind === 'near' && payload && payload.current && Number.isFinite(Number(payload.current.time))){
    const current = {ts:Number(payload.current.time) * 1000};
    for(const metric of Object.keys(WEATHER_METRICS)){
      const value = Number(payload.current[metric]);
      if(Number.isFinite(value))current[metric] = value;
    }
    for(const field of ['weather_code','is_day']){
      const value=Number(payload.current[field]);
      if(Number.isFinite(value))current[field]=value;
    }
    samples.push(current);
    samples.sort((a,b)=>a.ts-b.ts);
  }
  return {
    fetchedAt:now,
    timezone:typeof payload?.timezone === 'string' ? payload.timezone : '',
    utcOffsetSeconds:Number(payload?.utc_offset_seconds) || 0,
    samples,
    days:kind === 'weekly' ? weatherDailySeries(payload) : []
  };
}

function weatherSameCoords(entry,lat,lng){
  if(!entry || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng)))return false;
  return Math.abs(Number(entry.lat) - Number(lat)) < 0.001
    && Math.abs(Number(entry.lng) - Number(lng)) < 0.001;
}

function weatherSameCity(entry,settings){
  return weatherSameCoords(entry,settings && settings.homeCityLat,settings && settings.homeCityLng);
}

function weatherLocationById(id,settings){
  const clean = typeof cleanLocationId === 'function' ? cleanLocationId(id) : String(id || '').trim().slice(0,64);
  if(!clean)return null;
  const list = Array.isArray(settings && settings.locations) ? settings.locations : [];
  return list.find(loc=>loc && loc.id === clean) || null;
}

function weatherCoordsClose(aLat,aLng,bLat,bLng){
  if(![aLat,aLng,bLat,bLng].every(Number.isFinite))return false;
  if(typeof haversineMetres === 'function')return haversineMetres(aLat,aLng,bLat,bLng) <= WEATHER_SAME_PLACE_M;
  return Math.abs(aLat-bLat) < 0.35 && Math.abs(aLng-bLng) < 0.35;
}

function weatherHomeCoords(settings){
  if(!settings || !Number.isFinite(settings.homeCityLat) || !Number.isFinite(settings.homeCityLng))return null;
  return {lat:settings.homeCityLat,lng:settings.homeCityLng,locationId:null};
}

// PURE: ambient interval weather is a display preference, separate from the
// named profiles that steer planning. Minimal mode never turns it on.
function weatherItemShowsAmbient(h){
  return Boolean(h && h.showWeather);
}

function weatherAmbientEnabled(settings,data){
  if(!settings || settings.minimalMode)return false;
  if(settings.showWeatherOnBusyTimes || settings.showWeatherOnTravel)return true;
  const list=Array.isArray(data) ? data : (typeof load === 'function' ? load() : []);
  return list.some(weatherItemShowsAmbient);
}

function weatherCoordsForLocation(locationId,settings){
  const home=weatherHomeCoords(settings);
  const loc=weatherLocationById(locationId,settings);
  if(!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng))return home;
  if(home && weatherCoordsClose(loc.lat,loc.lng,home.lat,home.lng))return home;
  return {lat:loc.lat,lng:loc.lng,locationId:loc.id};
}

function weatherDisplayLocationId(h,row){
  if(!h || !h.showWeatherAtLocation)return null;
  if(row && row.locationId)return row.locationId;
  const ids = typeof habitResolvedLocationIds === 'function' ? habitResolvedLocationIds(h) : (Array.isArray(h.locationIds) ? h.locationIds : []);
  return ids[0] || null;
}

function weatherCoordsForHabit(h,settings){
  const home = weatherHomeCoords(settings);
  const loc = weatherLocationById(h && h.weatherLocationId,settings);
  if(loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)){
    if(!home || !weatherCoordsClose(loc.lat,loc.lng,home.lat,home.lng)){
      return {lat:loc.lat,lng:loc.lng,locationId:loc.id};
    }
  }
  return home;
}

function weatherMergePlaceParts(weekly,near,air,now = Date.now()){
  const weeklyFresh = weekly && now - Number(weekly.fetchedAt) <= WEATHER_FORECAST_MAX_AGE_MS;
  const nearFresh = near && now - Number(near.fetchedAt) <= 30 * 60 * 1000;
  const airFresh = air && now - Number(air.fetchedAt) <= WEATHER_FORECAST_MAX_AGE_MS;
  if(!weeklyFresh && !nearFresh)return null;
  const byTs = new Map();
  if(weeklyFresh)for(const sample of weekly.samples || [])byTs.set(sample.ts,{...sample,source:'weekly'});
  if(airFresh){
    for(const sample of air.samples || []){
      const nearest = [...byTs.values()].reduce((best,row)=>!best || Math.abs(row.ts-sample.ts) < Math.abs(best.ts-sample.ts) ? row : best,null);
      if(nearest && Math.abs(nearest.ts-sample.ts) <= 45 * 60 * 1000){
        if(Number.isFinite(sample.us_aqi))nearest.us_aqi=sample.us_aqi;
        if(Number.isFinite(sample.european_aqi))nearest.european_aqi=sample.european_aqi;
      }
      else byTs.set(sample.ts,{...sample,source:'air'});
    }
  }
  if(nearFresh)for(const sample of near.samples || []){
    const existing = byTs.get(sample.ts) || {};
    const enriched={...existing,...sample,source:'near'};
    if(airFresh){
      const nearestAir=(air.samples || []).reduce((best,row)=>!best || Math.abs(row.ts-sample.ts)<Math.abs(best.ts-sample.ts)?row:best,null);
      if(nearestAir && Math.abs(nearestAir.ts-sample.ts)<=45*60*1000){
        if(Number.isFinite(nearestAir.us_aqi))enriched.us_aqi=nearestAir.us_aqi;
        if(Number.isFinite(nearestAir.european_aqi))enriched.european_aqi=nearestAir.european_aqi;
      }
    }
    byTs.set(sample.ts,enriched);
  }
  return {
    timezone:near?.timezone || weekly?.timezone || '',
    samples:[...byTs.values()].sort((a,b)=>a.ts-b.ts),
    days:Array.isArray(weekly?.days) ? weekly.days.slice() : [],
    weeklyFetchedAt:weekly?.fetchedAt || 0,
    nearFetchedAt:near?.fetchedAt || 0,
    airFetchedAt:air?.fetchedAt || 0
  };
}

function weatherContextFromBucket(bucket,lat,lng,now = Date.now()){
  if(!bucket)return null;
  const weekly = weatherSameCoords(bucket.weekly,lat,lng) ? bucket.weekly : null;
  const near = weatherSameCoords(bucket.near,lat,lng) ? bucket.near : null;
  const air = weatherSameCoords(bucket.air,lat,lng) ? bucket.air : null;
  return weatherMergePlaceParts(weekly,near,air,now);
}

function weatherPlannerContext(settings,now = Date.now()){
  const profiles = normalizeWeatherProfiles(settings && settings.weatherProfiles);
  if(!profiles.length && settings?.minimalMode)return null;
  const homeCoords = weatherHomeCoords(settings);
  if(!homeCoords && !profiles.length)return null;
  const cache = weatherCacheRead();
  const home = homeCoords
    ? weatherMergePlaceParts(
      weatherSameCoords(cache.weekly,homeCoords.lat,homeCoords.lng) ? cache.weekly : null,
      weatherSameCoords(cache.near,homeCoords.lat,homeCoords.lng) ? cache.near : null,
      weatherSameCoords(cache.air,homeCoords.lat,homeCoords.lng) ? cache.air : null,
      now)
    : null;
  const places = {};
  const placeCache = cache.places && typeof cache.places === 'object' ? cache.places : {};
  for(const [locationId,bucket] of Object.entries(placeCache)){
    const loc = weatherLocationById(locationId,settings);
    if(!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng))continue;
    const merged = weatherContextFromBucket(bucket,loc.lat,loc.lng,now);
    if(merged)places[locationId] = merged;
  }
  if(!home && !Object.keys(places).length)return null;
  const revision = [
    home?.weeklyFetchedAt || 0,
    home?.nearFetchedAt || 0,
    home?.airFetchedAt || 0,
    ...Object.keys(places).sort().flatMap(id=>[
      places[id].weeklyFetchedAt || 0,
      places[id].nearFetchedAt || 0,
      places[id].airFetchedAt || 0
    ])
  ].join(':');
  return {
    profiles,
    timezone:home?.timezone || Object.values(places)[0]?.timezone || '',
    samples:home?.samples || [],
    days:home?.days || [],
    weeklyFetchedAt:home?.weeklyFetchedAt || 0,
    nearFetchedAt:home?.nearFetchedAt || 0,
    airFetchedAt:home?.airFetchedAt || 0,
    places,
    locks:_weatherRefreshLocks.slice(),
    revision
  };
}

function weatherContextForHabit(h,settings){
  const root = settings && settings._weatherContext;
  if(!root)return null;
  const coords = weatherCoordsForHabit(h,settings);
  if(!coords || !coords.locationId)return root;
  return (root.places && root.places[coords.locationId]) || null;
}

function weatherContextForLocation(locationId,settings){
  const root=settings && settings._weatherContext;
  if(!root)return null;
  const coords=weatherCoordsForLocation(locationId,settings);
  if(!coords || !coords.locationId)return root;
  return (root.places && root.places[coords.locationId]) || null;
}

// PURE: resolve one placement's weather policy. The schedule-option fields are
// stamped onto bound planner variants by habitBoundToScheduleOption; callers
// inspecting a published/original row may instead pass scheduleOptionId.
function effectiveWeatherGuidance(h,locationId,settings,opts={}){
  const cache = typeof _plannerGuidanceCache === 'undefined' ? null : _plannerGuidanceCache;
  if(!cache || !h || !settings)return effectiveWeatherGuidanceUncached(h,locationId,settings,opts);
  let contexts = cache.get(h);
  if(!contexts){contexts=new WeakMap();cache.set(h,contexts);}
  let variants = contexts.get(settings);
  if(!variants){variants=new Map();contexts.set(settings,variants);}
  const key = `${locationId || ''}:${opts.scheduleOptionId || ''}`;
  if(!variants.has(key))variants.set(key,effectiveWeatherGuidanceUncached(h,locationId,settings,opts));
  return {...variants.get(key)};
}

function effectiveWeatherGuidanceUncached(h,locationId,settings,opts={}){
  if(!h)return {profile:null,profileId:null,source:null,disabled:false,forecastLocationId:null,inherited:false};
  const cfg=settings || (typeof loadSortSettings==='function'
    ? loadSortSettings()
    : (typeof sortSettings!=='undefined' ? sortSettings : {}));
  const chosenLocationId=typeof cleanLocationId==='function' ? cleanLocationId(locationId) || null : (locationId || null);
  let optionMode=h._scheduleOptionWeatherProfileMode;
  let optionProfileId=h._scheduleOptionWeatherProfileId;
  if(optionMode==null && opts.scheduleOptionId && Array.isArray(h.scheduleOptions)){
    const option=normalizeHabitScheduleOptions(h.scheduleOptions,cfg.locations)
      .find(item=>item.id===opts.scheduleOptionId);
    if(option){optionMode=option.weatherProfileMode;optionProfileId=option.weatherProfileId;}
  }
  const finish=(profileId,source,disabled=false)=>{
    const clean=cleanWeatherProfileId(profileId);
    const forecastLocationId=chosenLocationId || (typeof cleanLocationId==='function' ? cleanLocationId(h.weatherLocationId) || null : null);
    return {
      profile:clean?weatherProfileById(clean,cfg):null,
      profileId:clean || null,
      source,
      disabled,
      forecastLocationId,
      inherited:source==='location'
    };
  };
  if(optionMode!=null){
    const mode=normalizeWeatherProfileMode(optionMode,optionProfileId);
    if(mode==='none')return finish(null,'option',true);
    if(mode==='profile')return finish(optionProfileId,'option');
  }
  const itemMode=normalizeWeatherProfileMode(h.weatherProfileMode,h.weatherProfileId);
  if(itemMode==='none')return finish(null,'item',true);
  if(itemMode==='profile')return finish(h.weatherProfileId,'item');
  const loc=chosenLocationId?weatherLocationById(chosenLocationId,cfg):null;
  if(loc && cleanWeatherProfileId(loc.weatherProfileId))return finish(loc.weatherProfileId,'location');
  return finish(null,null,false);
}

function weatherGuidanceForFit(fill,fit,settings){
  const locationId=fit && Object.prototype.hasOwnProperty.call(fit,'locId')
    ? fit.locId
    : (fill && Object.prototype.hasOwnProperty.call(fill,'locationId') ? fill.locationId : null);
  return effectiveWeatherGuidance(fill && fill.h,locationId,settings,{
    scheduleOptionId:(fit && fit.scheduleOptionId) || fill?._scheduleOptionId || fill?.h?._scheduleOptionId || null
  });
}

function weatherContextForGuidance(guidance,settings){
  if(!guidance)return null;
  return guidance.forecastLocationId
    ? weatherContextForLocation(guidance.forecastLocationId,settings)
    : settings && settings._weatherContext;
}

function weatherAggregate(samples,metric){
  const values = (samples || []).map(sample=>Number(sample && sample[metric])).filter(Number.isFinite);
  if(!values.length)return null;
  const kind = WEATHER_METRICS[metric]?.aggregate || 'mean';
  if(kind === 'max')return Math.max(...values);
  if(kind === 'sum')return values.reduce((sum,value)=>sum+value,0);
  return values.reduce((sum,value)=>sum+value,0) / values.length;
}

function weatherSamplesForInterval(context,start,end){
  if(!context || !Array.isArray(context.samples))return [];
  let rows = context.samples.filter(sample=>sample.ts < end && sample.ts >= start - 15 * 60 * 1000);
  if(rows.length){
    // Fresh 15-minute values replace the coarser weekly hour inside their
    // overlap; the hour remains the fallback outside near-term coverage.
    const near=rows.filter(row=>row.source==='near');
    return near.length ? near : rows;
  }
  const nearest = context.samples.reduce((best,row)=>!best || Math.abs(row.ts-start) < Math.abs(best.ts-start) ? row : best,null);
  return nearest && Math.abs(nearest.ts-start) <= 90 * 60 * 1000 ? [nearest] : [];
}

// PURE: display intervals need the hourly sample that covers a partial hour.
// Keep later hourly rows when near-term detail covers only the start, while
// suppressing an hourly duplicate at the same forecast timestamp.
function weatherSamplesForDisplayInterval(context,start,end){
  if(!context || !Array.isArray(context.samples))return [];
  const rows=context.samples.filter(sample=>{
    const lead=sample.source==='near' ? 15*60*1000 : 60*60*1000;
    return sample.ts<end && sample.ts>=start-lead;
  });
  const near=rows.filter(sample=>sample.source==='near');
  const merged=near.length ? rows.filter(sample=>sample.source!=='weekly'
    || !near.some(detail=>Math.abs(detail.ts-sample.ts)<10*60*1000)) : rows;
  if(merged.length)return merged.sort((a,b)=>a.ts-b.ts);
  const nearest=context.samples.reduce((best,row)=>!best || Math.abs(row.ts-start)<Math.abs(best.ts-start)?row:best,null);
  return nearest && Math.abs(nearest.ts-start)<=90*60*1000 ? [nearest] : [];
}

function weatherPlannerLocks(now = Date.now()){
  const data=typeof load==='function'?load():[];
  const limit=now+15*60*1000;
  return weatherAgendaRows().filter(row=>{
    const h=row && row.i!=null?data[row.i]:null;
    // Breakables are multi-chunk resources placed after fixed items in GLPK and
    // split across gaps in both engines; locking one by hid cannot protect a
    // single chunk without blocking or reordering other work.
    return h && !h.breakable && (row.kind==='fill' || row.kind==='scheduled')
      && Number(row.start)>=now && Number(row.start)<=limit && Number(row.end)>Number(row.start);
  }).map(row=>({hid:data[row.i].hid,start:Number(row.start),end:Number(row.end)})).slice(0,24);
}

function weatherAgendaRows(){
  if(typeof _homeRenderedWeek!=='undefined' && _homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)){
    // The planner timeline owns fills/blocks; Home's presentation timeline
    // additionally owns synthesized travel legs. Preserve both without
    // duplicating the shared fill row objects.
    return [...new Set(_homeRenderedWeek.days.flatMap(day=>[
      ...(day.timeline || []),...(day.homeDisplayedTimeline || [])
    ]))];
  }
  if(typeof homeAgendaRows==='function' && typeof load==='function'){
    try{return homeAgendaRows(load());}catch{return [];}
  }
  return [];
}

function weatherLockedPlacement(fill,state,settings){
  const locks=settings?._weatherContext?.locks;
  if(!fill?.h?.hid || fill.h.breakable || !Array.isArray(locks))return null;
  return locks.find(lock=>lock.hid===fill.h.hid
    && (!state?.dayBase || (lock.start>=state.dayBase && lock.start<state.dayBase+86400000))) || null;
}

const _weatherDayFormatters = new Map();
function weatherDayKey(ts,timezone){
  try{
    const key = timezone || null;
    let formatter = key ? _weatherDayFormatters.get(key) : null;
    if(!formatter){
      formatter = new Intl.DateTimeFormat('en-CA',{timeZone:timezone || undefined,year:'numeric',month:'2-digit',day:'2-digit'});
      if(key){
        if(_weatherDayFormatters.size>=16)_weatherDayFormatters.delete(_weatherDayFormatters.keys().next().value);
        _weatherDayFormatters.set(key,formatter);
      }
    }
    const parts = formatter.formatToParts(new Date(ts));
    const read=type=>parts.find(part=>part.type===type)?.value || '';
    return `${read('year')}-${read('month')}-${read('day')}`;
  }catch{return new Date(ts).toISOString().slice(0,10);}
}

function weatherPercentile(value,values,sortedValues = null){
  const list = sortedValues || values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!list.length || !Number.isFinite(value))return 0.5;
  let lo = 0,hi = list.length;
  while(lo<hi){const mid = (lo+hi)>>>1;if(list[mid]<value)lo=mid+1;else hi=mid;}
  return list.length <= 1 ? 0.5 : lo / (list.length - 1);
}

function weatherMetricStats(context,metric){
  if(!context._weatherStats)context._weatherStats={};
  if(context._weatherStats[metric])return context._weatherStats[metric];
  const values=[];
  const byDay=new Map();
  for(const sample of context.samples || []){
    const value=Number(sample[metric]);
    if(!Number.isFinite(value))continue;
    values.push(value);
    const key=forecastSampleDate(sample.ts,context.timezone);
    if(!byDay.has(key))byDay.set(key,[]);
    byDay.get(key).push(sample);
  }
  const dayValues=[...byDay.values()].map(rows=>weatherAggregate(rows,metric)).filter(Number.isFinite);
  return context._weatherStats[metric]={values,byDay,dayValues};
}

function weatherRuleResult(rule,intervalSamples,context,start){
  const value = weatherAggregate(intervalSamples,rule.metric);
  if(value == null)return {known:false,penalty:0,pass:true,value:null};
  const stats=(rule.relative !== 'none' || rule.boundMode==='percentile')
    ? weatherMetricStats(context,rule.metric) : null;
  // Forecast stats already live on the immutable forecast context. Sort once,
  // then rank each speculative fit without allocating another hourly list.
  if(stats && !stats.sortedValues)stats.sortedValues=stats.values.slice().sort((a,b)=>a-b);
  if(stats && !stats.sortedDayValues)stats.sortedDayValues=stats.dayValues.slice().sort((a,b)=>a-b);
  const intervalRank=stats ? weatherPercentile(value,stats.values,stats.sortedValues) : null;
  const boundValue=rule.boundMode==='percentile' ? intervalRank*100 : value;
  let pass = true;
  let penalty = 0;
  if(rule.min != null && boundValue < rule.min){
    pass = false;
    penalty += 100 + Math.min(200,Math.abs(boundValue-rule.min) * 4);
  }
  if(rule.max != null && boundValue > rule.max){
    pass = false;
    penalty += 100 + Math.min(200,Math.abs(boundValue-rule.max) * 4);
  }
  if(rule.relative !== 'none'){
    const day = weatherDayKey(start,context.timezone);
    const dayValue = weatherAggregate(stats.byDay.get(day) || [],rule.metric);
    const dayRank = weatherPercentile(dayValue,stats.dayValues,stats.sortedDayValues);
    const intervalBadness = rule.relative === 'low' ? intervalRank : 1-intervalRank;
    const dayBadness = rule.relative === 'low' ? dayRank : 1-dayRank;
    penalty += 100 * (intervalBadness * 0.5 + dayBadness * 0.5);
  }
  return {known:true,pass,penalty,value,percentile:Number.isFinite(intervalRank)?Math.round(intervalRank*100):null};
}

function weatherCommitmentOverride(fill,state){
  if(!fill || !fill.h)return false;
  if(fill.pinned === true)return true;
  if(state && typeof fillIsPlannedOnDay === 'function'
    && fillIsPlannedOnDay(fill.h,state.dayBase,state.settings))return true;
  if(typeof mustPlaceCriticalOccurrence === 'function' && mustPlaceCriticalOccurrence(fill))return true;
  if(typeof doingNowForDay === 'function'){
    const doing = doingNowForDay(state);
    if(doing && doing.hid === fill.h.hid)return true;
  }
  if(fill.h.hid && typeof plannerOrderConstraintsForDay === 'function'){
    return plannerOrderConstraintsForDay(state.dayBase).some(edge=>edge && edge.adjacency === 'direct'
      && (edge.beforeHid === fill.h.hid || edge.afterHid === fill.h.hid));
  }
  return false;
}

function weatherFitAssessment(fill,fit,state,settings){
  const guidance=weatherGuidanceForFit(fill,fit,settings);
  const profile=guidance.profile;
  if(!profile || !Array.isArray(profile.rules) || !profile.rules.some(weatherRuleActive))return null;
  const context=weatherContextForGuidance(guidance,settings);
  const cache=typeof _plannerWeatherCache === 'undefined' ? null : _plannerWeatherCache;
  if(!cache || !context)return weatherFitAssessmentUncached(fill,fit,state,settings,guidance,context);
  let profiles=cache.get(context);
  if(!profiles){profiles=new WeakMap();cache.set(context,profiles);}
  let intervals=profiles.get(profile);
  if(!intervals){intervals=new Map();profiles.set(profile,intervals);}
  // Commitment overrides depend on the current fill/day, not on the forecast.
  // Include that decision rather than allowing a cached flexible rejection to
  // displace an active, planned, critical or direct-linked occurrence.
  const key=`${fit.placeStart}:${fit.placeEnd}:${weatherCommitmentOverride(fill,state) ? 1 : 0}`;
  let result=intervals.get(key);
  if(!intervals.has(key)){
    result=weatherFitAssessmentUncached(fill,fit,state,settings,guidance,context);
    if(_plannerWeatherCacheEntries<1024){intervals.set(key,result);_plannerWeatherCacheEntries++;}
  }
  return result && {...result,guidance,results:result.results && result.results.map(row=>({...row}))};
}

function weatherFitAssessmentUncached(fill,fit,state,settings,guidance,context){
  const profile = guidance.profile;
  const activeRules = (profile && Array.isArray(profile.rules) ? profile.rules : []).filter(weatherRuleActive);
  if(!activeRules.length)return null;
  if(!context)return {profile,guidance,status:'unknown',hardFail:false,penalty:0,summary:'forecast unavailable · planned normally'};
  const samples = weatherSamplesForInterval(context,fit.placeStart,fit.placeEnd);
  if(!samples.length)return {profile,guidance,status:'unknown',hardFail:false,penalty:0,summary:'forecast unavailable for this time · planned normally'};
  const results = activeRules.map(rule=>({rule,...weatherRuleResult(rule,samples,context,fit.placeStart)}));
  const known = results.filter(result=>result.known);
  if(!known.length)return {profile,guidance,status:'unknown',hardFail:false,penalty:0,summary:'forecast metrics unavailable · planned normally'};
  const failing = known.filter(result=>!result.pass);
  const hardFail = failing.some(result=>result.rule.hard);
  const overridden = hardFail && weatherCommitmentOverride(fill,state);
  const describe = result=>{
    const meta = WEATHER_METRICS[result.rule.metric];
    const value = weatherMetricValueConverted(result.rule.metric,result.value);
    const unit = weatherMetricUnitLabel(result.rule.metric);
    const percentile=result.rule.boundMode==='percentile' && Number.isFinite(result.percentile)
      ? ` · ${result.percentile}th percentile` : '';
    return `${meta.label} ${Math.round(value * 10) / 10}${unit}${percentile}`;
  };
  const totalWeight=known.reduce((sum,result)=>sum+weatherRuleImportanceWeight(result.rule),0) || 1;
  const combinedBadness=known.reduce((sum,result)=>sum+Math.min(100,result.penalty)*weatherRuleImportanceWeight(result.rule),0)/totalWeight;
  const score=Math.max(0,Math.min(100,Math.round(100-combinedBadness)));
  const summary = failing.length
    ? `${score}/100 · ${overridden ? 'weather override' : 'weather caution'} · ${failing.map(describe).join(' · ')}`
    : `${score}/100 · good for ${profile.name} · ${known.slice(0,2).map(describe).join(' · ')}`;
  return {
    profile,
    guidance,
    status:overridden ? 'override' : (hardFail ? 'blocked' : (failing.length ? 'caution' : 'good')),
    hardFail:hardFail && !overridden,
    // Weather guidance outranks ordinary ASAP/preference tie-breaking, while
    // all planned/critical/order guarantees remain hard constraints upstream.
    // The weighted average makes profiles comparable even when they contain
    // different numbers of rules. Hard limits stay mandatory regardless of a
    // rule's relative priority or whether the limit uses values/percentiles.
    penalty:combinedBadness * 10,
    score,
    summary,
    results
  };
}

function weatherCandidateAnchors(fill,state,start,end,durationMs,settings,fit=null){
  const lock=weatherLockedPlacement(fill,state,settings);
  if(lock)return lock.start>=start && lock.start+durationMs<=end ? [lock.start] : [];
  const guidance=weatherGuidanceForFit(fill,fit,settings);
  const profile = guidance.profile;
  const context = weatherContextForGuidance(guidance,settings);
  if(!profile || !context)return [];
  const candidates = context.samples
    .map(sample=>sample.ts)
    .filter(ts=>ts >= start && ts + durationMs <= end)
    .map(ts=>{
      const assessment = weatherFitAssessment(fill,{
        ...(fit || {}),placeStart:ts,placeEnd:ts+durationMs
      },state,settings);
      return {ts,score:assessment ? assessment.penalty + (assessment.hardFail ? 100000 : 0) : 0};
    })
    .sort((a,b)=>a.score-b.score || a.ts-b.ts);
  return candidates.slice(0,12).map(candidate=>candidate.ts);
}

function weatherPenaltyForFit(fill,fit,state,settings){
  if(!fit)return 0;
  const assessment=fit.weather || weatherFitAssessment(fill,fit,state,settings);
  return assessment ? Number(assessment.penalty) || 0 : 0;
}

function weatherBestPenaltyForDay(candidate,state,settings){
  if(!state)return null;
  if(typeof tryPlaceOnDay==='function' && typeof clonePlacementState==='function'){
    const fill={h:candidate.h,i:candidate.i,priority:candidate.priority,scarcity:candidate.scarcity};
    const fit=tryPlaceOnDay(clonePlacementState(state),fill,{settings,allowNetwork:false});
    if(!fit)return null;
    const assessment=fit.weather || weatherFitAssessment(fill,fit,state,settings);
    return assessment ? weatherPenaltyForFit(fill,fit,state,settings) : null;
  }
  return null;
}

function weatherHabitHasActiveGuidance(h,settings){
  if(!h || !settings || typeof effectiveWeatherGuidance !== 'function')return false;
  const active = guidance=>guidance && guidance.profile
    && (guidance.profile.rules || []).some(weatherRuleActive);
  const locIds = [];
  const seenLoc = new Set();
  const addLoc = id=>{
    const key = id || '';
    if(seenLoc.has(key))return;
    seenLoc.add(key);
    locIds.push(id || null);
  };
  addLoc(null);
  if(h.weatherLocationId)addLoc(h.weatherLocationId);
  const resolvedIds = typeof habitResolvedLocationIds === 'function'
    ? habitResolvedLocationIds(h, settings && settings.locations)
    : (h.locationIds || []);
  for(const id of resolvedIds)addLoc(id);
  for(const option of h.scheduleOptions || []){
    if(option && option.locationId)addLoc(option.locationId);
  }
  const optionIds = (h.scheduleOptions || []).map(option=>option && option.id).filter(Boolean);
  if(!optionIds.length)optionIds.push(null);
  for(const scheduleOptionId of optionIds){
    for(const locationId of locIds){
      if(active(effectiveWeatherGuidance(h,locationId,settings,{scheduleOptionId})))return true;
    }
  }
  return false;
}

// PURE: fractional rhythms have real short-term slack when their rolling
// quota is already satisfied. Weather may spend that slack even when the
// alternating cadence's nominal due day has arrived; once an old completion
// falls out of the window, the occurrence becomes mandatory again.
function weatherRollingRhythmQuotaSatisfied(candidate,state,dayStates=[]){
  const h=candidate && candidate.h;
  if(!h || h.type==='task' || h.breakable || state?.dayBase==null)return false;
  const parts=typeof rhythmParts==='function' ? rhythmParts(h.target) : null;
  if(!parts || parts.times<=1 || parts.days<=1)return false;
  const end=dayStart(state.dayBase);
  const start=end-(parts.days-1)*86400000;
  const completionDays=new Set();
  if(typeof actualLogs==='function'){
    for(const ts of actualLogs(h.logs || [])){
      const base=dayStart(ts);
      if(base>=start && base<=end)completionDays.add(base);
    }
  }
  for(const other of dayStates || []){
    if(!other || other.dayBase<start || other.dayBase>end)continue;
    if((other.fills || []).some(entry=>entry && entry.fill && entry.fill.i===candidate.i)){
      completionDays.add(dayStart(other.dayBase));
    }
  }
  return completionDays.size>=parts.times;
}

function weatherShouldDeferCandidate(candidate,state,settings,dayStates=[]){
  if(!candidate?.h || candidate.pinned===true)return false;
  if(state && typeof fillIsPlannedOnDay === 'function'
    && fillIsPlannedOnDay(candidate.h,state.dayBase,settings))return false;
  if(!settings || !settings._weatherContext || !weatherHabitHasActiveGuidance(candidate.h,settings))return false;
  const rollingSlack=weatherRollingRhythmQuotaSatisfied(candidate,state,dayStates);
  if(typeof mustPlaceCriticalOccurrence==='function' && mustPlaceCriticalOccurrence(candidate) && !rollingSlack)return false;
  if(typeof mustPlaceOccurrenceByDay==='function'
    && mustPlaceOccurrenceByDay(candidate,state && state.dayBase) && !rollingSlack)return false;
  if(candidate.h.hid && typeof plannerOrderConstraintsForDay==='function'
    && plannerOrderConstraintsForDay(state.dayBase).some(edge=>edge && edge.adjacency==='direct'
      && (edge.beforeHid===candidate.h.hid || edge.afterHid===candidate.h.hid)))return false;
  const today=weatherBestPenaltyForDay(candidate,state,settings);
  if(today==null)return false;
  let future=Infinity;
  // A rolling quota's current slack is permission to wait only until the
  // first day on which that quota would become short without this occurrence.
  // Compare weather only across that reachable horizon. Looking past the
  // deadline can claim "better weather later" even though cadence forces the
  // planner to place the item sooner on a barely different day.
  const historyAtDecision=(dayStates || []).filter(other=>other
    && other.dayBase<=state.dayBase);
  const futureStates=(dayStates || []).filter(other=>other
    && other.dayBase>state.dayBase).sort((a,b)=>a.dayBase-b.dayBase);
  for(const other of futureStates){
    const quotaStillSatisfied=!rollingSlack
      || weatherRollingRhythmQuotaSatisfied(candidate,other,historyAtDecision);
    const eligible=!candidate.eligible || candidate.eligible.has(other.dayBase);
    if(eligible){
      const penalty=weatherBestPenaltyForDay(candidate,other,settings);
      if(penalty!=null)future=Math.min(future,penalty);
    }
    if(rollingSlack && !quotaStillSatisfied)break;
  }
  return Number.isFinite(future) && future+100<today;
}

function weatherConditionIcon(status){
  if(status === 'good')return 'ti-sun';
  if(status === 'unknown')return 'ti-cloud-question';
  if(status === 'override')return 'ti-shield-exclamation';
  return 'ti-cloud-rain';
}

function weatherConditionEmoji(status){
  if(status==='good')return '☀️';
  if(status==='unknown')return '☁️';
  if(status==='override')return '⚠️';
  return '🌧️';
}

function weatherStatusGlyph(status){
  if(status==='good')return 'clear';
  if(status==='unknown')return 'overcast';
  if(status==='override')return 'override';
  if(status==='caution' || status==='blocked')return 'caution';
  return 'rain';
}

function weatherStatusForRow(h,row,settings){
  if(!h || !row)return null;
  const dayBase = typeof dayStart === 'function' ? dayStart(row.start) : row.start;
  const state = {dayBase,fills:[]};
  const planned = row.kind === 'scheduled'
    || (typeof fillIsPlannedOnDay === 'function' && fillIsPlannedOnDay(h,dayBase,settings));
  return weatherFitAssessment({h,i:row.i,pinned:planned},
    {placeStart:row.start,placeEnd:row.end,locId:row.locationId,scheduleOptionId:row.scheduleOptionId},state,settings || sortSettings || loadSortSettings());
}

function weatherCodePresentation(value){
  const code=Math.round(Number(value));
  if(code===0)return {code,label:'clear',icon:'ti-sun',emoji:'☀️',glyph:'clear',rank:0,tone:'sun'};
  if(code===1)return {code,label:'mostly clear',icon:'ti-sun-low',emoji:'🌤️',glyph:'mostly-clear',rank:1,tone:'sun'};
  if(code===2)return {code,label:'partly cloudy',icon:'ti-cloud-sun',emoji:'⛅',glyph:'partly-cloudy',rank:2,tone:'cloud'};
  if(code===3)return {code,label:'overcast',icon:'ti-cloud',emoji:'☁️',glyph:'overcast',rank:3,tone:'cloud'};
  if(code===45 || code===48)return {code,label:'fog',icon:'ti-mist',emoji:'🌫️',glyph:'fog',rank:4,tone:'fog'};
  if(code===51)return {code,label:'light drizzle',icon:'ti-cloud-rain',emoji:'🌦️',glyph:'drizzle',rank:5,tone:'rain'};
  if(code===53)return {code,label:'drizzle',icon:'ti-cloud-rain',emoji:'🌦️',glyph:'drizzle',rank:5.5,tone:'rain'};
  if(code===55)return {code,label:'heavy drizzle',icon:'ti-cloud-rain',emoji:'🌧️',glyph:'rain',rank:6,tone:'rain'};
  if(code===56 || code===57)return {code,label:code===56?'light freezing drizzle':'freezing drizzle',icon:'ti-cloud-rain',emoji:'🌧️❄️',glyph:'mixed-precip',rank:8,tone:'ice'};
  if(code===61)return {code,label:'light rain',icon:'ti-cloud-rain',emoji:'🌦️',glyph:'light-rain',rank:6,tone:'rain'};
  if(code===63)return {code,label:'rain',icon:'ti-cloud-rain',emoji:'🌧️',glyph:'rain',rank:7,tone:'rain'};
  if(code===65)return {code,label:'heavy rain',icon:'ti-cloud-rain',emoji:'🌧️🌧️',glyph:'heavy-rain',rank:8,tone:'rain'};
  if(code===66 || code===67)return {code,label:code===66?'light freezing rain':'freezing rain',icon:'ti-cloud-rain',emoji:'🌧️❄️',glyph:'mixed-precip',rank:8.5,tone:'ice'};
  if(code===71)return {code,label:'light snow',icon:'ti-snowflake',emoji:'🌨️',glyph:'light-snow',rank:6,tone:'snow'};
  if(code===73 || code===77)return {code,label:code===77?'snow grains':'snow',icon:'ti-snowflake',emoji:'🌨️',glyph:'snow',rank:7,tone:'snow'};
  if(code===75)return {code,label:'heavy snow',icon:'ti-snowflake',emoji:'🌨️❄️',glyph:'heavy-snow',rank:8,tone:'snow'};
  if(code===80)return {code,label:'light rain showers',icon:'ti-cloud-rain',emoji:'🌦️',glyph:'sun-shower',rank:6,tone:'rain'};
  if(code===81)return {code,label:'rain showers',icon:'ti-cloud-rain',emoji:'🌧️',glyph:'rain',rank:7,tone:'rain'};
  if(code===82)return {code,label:'heavy rain showers',icon:'ti-cloud-rain',emoji:'🌧️🌧️',glyph:'heavy-rain',rank:8.5,tone:'rain'};
  if(code===85)return {code,label:'snow showers',icon:'ti-snowflake',emoji:'🌨️',glyph:'snow',rank:7,tone:'snow'};
  if(code===86)return {code,label:'heavy snow showers',icon:'ti-snowflake',emoji:'🌨️❄️',glyph:'heavy-snow',rank:8.5,tone:'snow'};
  if(code===95)return {code,label:'thunderstorms',icon:'ti-cloud-storm',emoji:'⛈️',glyph:'storm',rank:10,tone:'storm'};
  if(code===96 || code===99)return {code,label:code===99?'thunderstorms with heavy hail':'thunderstorms with hail',icon:'ti-cloud-storm',emoji:'⛈️🧊',glyph:'storm-hail',rank:11,tone:'storm'};
  return {code:Number.isFinite(code)?code:null,label:'forecast',icon:'ti-cloud',emoji:'☁️',glyph:'overcast',rank:0,tone:'cloud'};
}

// PURE: detect genuine mixed rain+snow combinations from hourly WMO codes and
// optional night state (for evening/night interval pills) without losing the
// underlying forecast label or storm priority.
function weatherRefineConditionGlyph(condition,samples,{allowNight=false}={}){
  if(!condition || !Array.isArray(samples) || !samples.length)return condition;
  let out=condition;
  const codes=samples.map(s=>Math.round(Number(s?.weather_code))).filter(Number.isFinite);
  if(codes.length && out.tone!=='storm' && out.tone!=='ice'){
    const hasRain=codes.some(c=>(c>=51 && c<=67) || (c>=80 && c<=82));
    const hasSnow=codes.some(c=>(c>=71 && c<=77) || c===85 || c===86);
    if(hasRain && hasSnow)out={...out,glyph:'mixed-precip',tone:'ice'};
    else if(out.code===3 && codes.some(c=>c===0 || c===1 || c===2))out={...out,glyph:'partly-cloudy'};
  }
  if(allowNight){
    const dayFlags=samples.map(s=>s?.is_day).filter(v=>v===0 || v===1 || typeof v==='boolean');
    const isNight=dayFlags.length>0 && dayFlags.every(v=>v===0 || v===false);
    if(isNight){
      const nightMap={
        clear:'clear-night',
        'mostly-clear':'mostly-clear-night',
        'partly-cloudy':'partly-cloudy-night',
        'sun-shower':'moon-shower'
      };
      if(nightMap[out.glyph])out={...out,glyph:nightMap[out.glyph]};
    }
  }
  return out;
}

// Bespoke layered 24x24 weather glyphs styled with app theme tokens. Every
// condition — including sun/moon breaks, heavy downpours, rain+snow mixes,
// heavy snow, and storm+hail — fits a single crisp square with clear silhouette.
function weatherGlyphSvg(conditionOrGlyph){
  const glyph=typeof conditionOrGlyph==='string'
    ? conditionOrGlyph
    : (conditionOrGlyph?.glyph || weatherCodePresentation(conditionOrGlyph?.code).glyph || 'overcast');
  const cloudTop='<path class="wx-cloud" d="M6.2 14.3h11.4a3.35 3.35 0 0 0 .38-6.68 4.9 4.9 0 0 0-9.38-1.22A3.65 3.65 0 0 0 6.2 14.3Z"/>';
  const cloudHeavyBack='<path class="wx-cloud-back" d="M11 10.6h6.9a2.55 2.55 0 0 0 .25-5.08 3.65 3.65 0 0 0-6.85-.9A2.6 2.6 0 0 0 11 10.6Z"/>';
  const cloudHeavyFront='<path class="wx-cloud wx-cloud-heavy" d="M5.9 14.5h11.3a3.3 3.3 0 0 0 .38-6.58 4.85 4.85 0 0 0-9.3-1.22A3.6 3.6 0 0 0 5.9 14.5Z"/>';
  let body='';
  switch(glyph){
    case 'clear':
      body='<circle class="wx-sun-glow" cx="12" cy="12" r="8.2"/>'
        +'<g class="wx-sun-ray"><path d="M12 2.4v2.1M12 19.5v2.1M2.4 12h2.1M19.5 12h2.1M5.2 5.2l1.5 1.5M17.3 17.3l1.5 1.5M18.8 5.2l-1.5 1.5M6.7 17.3l-1.5 1.5"/></g>'
        +'<circle class="wx-sun" cx="12" cy="12" r="4.5"/>';
      break;
    case 'clear-night':
      body='<path class="wx-moon" d="M12.6 5.5a6.5 6.5 0 1 0 5.6 8.5 5.4 5.4 0 0 1-5.6-8.5Z"/>'
        +'<circle class="wx-star" cx="17.8" cy="6.6" r="1.05"/><circle class="wx-star" cx="19.6" cy="9.8" r=".72"/>';
      break;
    case 'mostly-clear':
      body='<circle class="wx-sun-glow" cx="10" cy="10.2" r="7"/>'
        +'<g class="wx-sun-ray"><path d="M10 2.3v1.9M2.3 10.2h1.9M4.6 4.8l1.3 1.3M15.4 4.8l-1.3 1.3M4.6 15.6l1.3-1.3"/></g>'
        +'<circle class="wx-sun" cx="10" cy="10.2" r="4.1"/>'
        +'<path class="wx-cloud" d="M10.8 19.8h8.1a2.75 2.75 0 0 0 .3-5.48 3.9 3.9 0 0 0-7.45-1.05A2.7 2.7 0 0 0 10.8 19.8Z"/>';
      break;
    case 'mostly-clear-night':
      body='<path class="wx-moon" d="M10.4 4.2a5.6 5.6 0 1 0 4.8 7.3 4.6 4.6 0 0 1-4.8-7.3Z"/>'
        +'<circle class="wx-star" cx="15.8" cy="5.8" r=".9"/>'
        +'<path class="wx-cloud" d="M10.8 19.8h8.1a2.75 2.75 0 0 0 .3-5.48 3.9 3.9 0 0 0-7.45-1.05A2.7 2.7 0 0 0 10.8 19.8Z"/>';
      break;
    case 'partly-cloudy':
      body='<circle class="wx-sun-glow" cx="16.2" cy="8.4" r="5.8"/>'
        +'<g class="wx-sun-ray"><path d="M16.2 2.3v1.6M21.9 8.4h-1.6M20.3 4.3l-1.1 1.1M12.2 4.3l1.1 1.1"/></g>'
        +'<circle class="wx-sun" cx="16.2" cy="8.4" r="3.5"/>'
        +'<path class="wx-cloud" d="M6 19.2h11a3.65 3.65 0 0 0 .4-7.28 5.2 5.2 0 0 0-10-1.35A3.9 3.9 0 0 0 6 19.2Z"/>';
      break;
    case 'partly-cloudy-night':
      body='<path class="wx-moon" d="M17.3 2.5a4.5 4.5 0 1 0 4.2 5.7 3.7 3.7 0 0 1-4.2-5.7Z"/>'
        +'<circle class="wx-star" cx="21.2" cy="3.6" r=".72"/>'
        +'<path class="wx-cloud" d="M5.6 19.4h11a3.6 3.6 0 0 0 .4-7.18 5.15 5.15 0 0 0-9.9-1.32A3.85 3.85 0 0 0 5.6 19.4Z"/>';
      break;
    case 'overcast':
      body='<path class="wx-cloud-back" d="M10.6 13.4h8.5a3.05 3.05 0 0 0 .35-6.08 4.4 4.4 0 0 0-8.4-1.15A3.2 3.2 0 0 0 10.6 13.4Z"/>'
        +'<path class="wx-cloud" d="M5.2 19.3h11.3a3.6 3.6 0 0 0 .4-7.18 5.15 5.15 0 0 0-9.9-1.3A3.85 3.85 0 0 0 5.2 19.3Z"/>';
      break;
    case 'fog':
      body='<path class="wx-cloud" d="M6.4 13.5h11a3.1 3.1 0 0 0 .35-6.18 4.6 4.6 0 0 0-8.85-1.15A3.4 3.4 0 0 0 6.4 13.5Z"/>'
        +'<g class="wx-fog"><path d="M4.2 16.8h14.4"/><path d="M6.4 20h12.2" opacity=".7"/></g>';
      break;
    case 'drizzle':
      body=cloudTop
        +'<g class="wx-rain-dot"><circle cx="8.4" cy="17.8" r="1.15"/><circle cx="12.1" cy="20.1" r="1.15"/><circle cx="15.8" cy="17.8" r="1.15"/></g>';
      break;
    case 'light-rain':
      body=cloudTop
        +'<g class="wx-rain"><path d="M9.8 16.8l-1.1 3.4M15 16.8l-1.1 3.4"/></g>';
      break;
    case 'sun-shower':
      body='<circle class="wx-sun-glow" cx="17" cy="7.5" r="5"/>'
        +'<g class="wx-sun-ray"><path d="M17 2.2v1.4M22 7.5h-1.4M20.6 3.9l-1 1"/></g>'
        +'<circle class="wx-sun" cx="17" cy="7.5" r="3.1"/>'
        +'<path class="wx-cloud" d="M5.2 14.5h10.8a3.2 3.2 0 0 0 .36-6.38 4.7 4.7 0 0 0-9-1.18A3.5 3.5 0 0 0 5.2 14.5Z"/>'
        +'<g class="wx-rain"><path d="M9 16.9l-1 3.3M13.8 16.9l-1 3.3"/></g>';
      break;
    case 'moon-shower':
      body='<path class="wx-moon" d="M17.5 2.1a4 4 0 1 0 3.7 5.1 3.3 3.3 0 0 1-3.7-5.1Z"/>'
        +'<path class="wx-cloud" d="M5 14.7h10.8a3.2 3.2 0 0 0 .36-6.38 4.7 4.7 0 0 0-9-1.18A3.5 3.5 0 0 0 5 14.7Z"/>'
        +'<g class="wx-rain"><path d="M8.8 17l-1 3.3M13.6 17l-1 3.3"/></g>';
      break;
    case 'rain':
      body=cloudTop
        +'<g class="wx-rain"><path d="M8.3 16.6l-1.1 3.7M12.3 16.6l-1.2 4.5M16.3 16.6l-1.1 3.7"/></g>';
      break;
    case 'heavy-rain':
      body=cloudHeavyBack+cloudHeavyFront
        +'<g class="wx-rain wx-rain-heavy"><path d="M7.2 16.2l-1.4 4.4M10.7 16.8l-1.4 4.8M14.3 16.2l-1.4 4.4M17.8 16.8l-1.4 4.8"/></g>';
      break;
    case 'mixed-precip':
      body=cloudTop
        +'<g class="wx-rain"><path d="M7.5 16.7l-1.2 4.1M17.4 16.7l-1.2 4.1"/></g>'
        +'<g class="wx-flake"><path d="M12.3 16.3v4.8M10.2 17.5l4.2 2.4M14.4 17.5l-4.2 2.4"/></g>';
      break;
    case 'light-snow':
      body=cloudTop
        +'<g class="wx-snow"><circle cx="9.6" cy="18.3" r="1.45"/><circle cx="14.9" cy="19.1" r="1.45"/></g>';
      break;
    case 'snow':
      body=cloudTop
        +'<g class="wx-snow"><circle cx="8.2" cy="17.8" r="1.4"/><circle cx="12.2" cy="20.3" r="1.45"/><circle cx="16.2" cy="17.8" r="1.4"/></g>';
      break;
    case 'heavy-snow':
      body=cloudHeavyBack+cloudHeavyFront
        +'<g class="wx-snow"><circle cx="7.4" cy="17.5" r="1.35"/><circle cx="12" cy="17.5" r="1.35"/><circle cx="16.6" cy="17.5" r="1.35"/><circle cx="9.6" cy="20.6" r="1.35"/><circle cx="14.4" cy="20.6" r="1.35"/></g>';
      break;
    case 'storm':
      body=cloudHeavyBack+cloudHeavyFront
        +'<g class="wx-rain"><path d="M7.5 16.6l-.9 3.1M17.4 16.6l-.9 3.1"/></g>'
        +'<path class="wx-bolt" d="M12.9 14.3l-2.8 4.4h2.2l-1 3.7 3.9-5h-2.3l1.3-3.1Z"/>';
      break;
    case 'storm-hail':
      body=cloudHeavyBack+cloudHeavyFront
        +'<path class="wx-bolt" d="M12.9 14.3l-2.8 4.4h2.2l-1 3.7 3.9-5h-2.3l1.3-3.1Z"/>'
        +'<g class="wx-ice"><path d="M7.3 17.2l1.4 1.5-1.4 1.5-1.4-1.5Z"/><path d="M17.3 17.4l1.4 1.5-1.4 1.5-1.4-1.5Z"/></g>';
      break;
    case 'override':
    case 'caution':
      body='<path class="wx-warn-bg" d="M10.4 4.4a1.85 1.85 0 0 1 3.2 0l7.1 12.3a1.85 1.85 0 0 1-1.6 2.77H4.9a1.85 1.85 0 0 1-1.6-2.77Z"/>'
        +'<path class="wx-warn-mark" d="M12 9.2v4.4M12 16.6h.01"/>';
      break;
    default:
      body='<path class="wx-cloud" d="M5.6 18.8h12.2a3.7 3.7 0 0 0 .4-7.38 5.25 5.25 0 0 0-10.1-1.32A3.95 3.95 0 0 0 5.6 18.8Z"/>';
      break;
  }
  return `<svg class="weather-glyph weather-glyph-${escapeHtml(glyph)}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

function weatherGlyphSpanHtml(conditionOrGlyph){
  const glyph=typeof conditionOrGlyph==='string'
    ? conditionOrGlyph
    : (conditionOrGlyph?.glyph || weatherCodePresentation(conditionOrGlyph?.code).glyph || 'overcast');
  return `<span class="weather-condition-emoji" data-weather-glyph="${escapeHtml(glyph)}" aria-hidden="true">${weatherGlyphSvg(glyph)}</span>`;
}

function weatherDayTimestamp(dayBase){
  if(typeof dayBase==='string'){
    const parsed=new Date(`${dayBase}T12:00:00`).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }
  const value=Number(dayBase);
  return Number.isFinite(value) ? value : null;
}

function weatherRequestedDayKey(dayBase){
  if(typeof dayBase==='string' && /^\d{4}-\d{2}-\d{2}$/.test(dayBase))return dayBase;
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return '';
  return typeof dateKey==='function' ? dateKey(ts) : new Date(ts).toISOString().slice(0,10);
}

// Cache only the local date of a sample, never its readings or freshness.
// New payloads often overlap the previous one. Even across cities the
// same timestamp in the same named zone always belongs to the same day.
const forecastDateKeys = new Map();
function forecastSampleDate(ts,zone){
  if(!zone || !Number.isFinite(ts))return weatherDayKey(ts,zone);
  let dates = forecastDateKeys.get(zone);
  if(!dates){
    if(forecastDateKeys.size >= 8)forecastDateKeys.delete(forecastDateKeys.keys().next().value);
    dates = new Map();
    forecastDateKeys.set(zone,dates);
  }
  if(dates.has(ts))return dates.get(ts);
  const key = weatherDayKey(ts,zone);
  if(dates.size >= 512)dates.delete(dates.keys().next().value);
  dates.set(ts,key);
  return key;
}

function weatherDayRows(context,dayBase){
  const ts=weatherDayTimestamp(dayBase);
  if(!context || ts==null)return [];
  const key=weatherRequestedDayKey(dayBase);
  return (context.samples || []).filter(sample=>forecastSampleDate(sample.ts,context.timezone)===key);
}

function weatherDayFallback(context,dayBase){
  const rows=weatherDayRows(context,dayBase);
  if(!rows.length)return null;
  const values=field=>rows.map(row=>Number(row && row[field])).filter(Number.isFinite);
  const low=values('temperature_2m');
  const apparent=values('apparent_temperature');
  const probabilities=values('precipitation_probability');
  const wind=values('wind_speed_10m');
  const gusts=values('wind_gusts_10m');
  const uv=values('uv_index');
  const codes=values('weather_code').map(weatherCodePresentation).sort((a,b)=>b.rank-a.rank);
  let weatherCode=codes[0]?.code;
  if(!Number.isFinite(weatherCode)){
    const snow=weatherAggregate(rows,'snowfall') || 0;
    const rain=weatherAggregate(rows,'precipitation') || 0;
    const chance=probabilities.length ? Math.max(...probabilities) : 0;
    weatherCode=snow>0 ? 71 : (rain>0 || chance>=50 ? 61 : 0);
  }
  return {
    ts:weatherDayTimestamp(dayBase),weather_code:weatherCode,
    temperature_2m_min:low.length?Math.min(...low):null,
    temperature_2m_max:low.length?Math.max(...low):null,
    apparent_temperature_min:apparent.length?Math.min(...apparent):null,
    apparent_temperature_max:apparent.length?Math.max(...apparent):null,
    precipitation_probability_max:probabilities.length?Math.max(...probabilities):null,
    precipitation_sum:weatherAggregate(rows,'precipitation'),
    snowfall_sum:weatherAggregate(rows,'snowfall'),
    wind_speed_10m_max:wind.length?Math.max(...wind):null,
    wind_gusts_10m_max:gusts.length?Math.max(...gusts):null,
    uv_index_max:uv.length?Math.max(...uv):null
  };
}

function weatherDaySummary(context,dayBase,settings,now=Date.now(),maxAge=WEATHER_FORECAST_MAX_AGE_MS){
  const ts=weatherDayTimestamp(dayBase);
  if(!context || ts==null || !Number(context.weeklyFetchedAt))return null;
  if(now-Number(context.weeklyFetchedAt)>maxAge)return null;
  const key=weatherRequestedDayKey(dayBase);
  if(key<weatherRequestedDayKey(now))return null;
  const daily=(context.days || []).find(day=>day.key===key || forecastSampleDate(day.ts,context.timezone)===key)
    || weatherDayFallback(context,ts);
  if(!daily)return null;
  const condition=weatherRefineConditionGlyph(weatherCodePresentation(daily.weather_code),weatherDayRows(context,ts));
  const finite=value=>Number.isFinite(Number(value)) ? Number(value) : null;
  return {
    key,dayBase:ts,condition,
    low:finite(daily.temperature_2m_min),high:finite(daily.temperature_2m_max),
    apparentLow:finite(daily.apparent_temperature_min),apparentHigh:finite(daily.apparent_temperature_max),
    precipitationChance:finite(daily.precipitation_probability_max),
    precipitation:finite(daily.precipitation_sum),snowfall:finite(daily.snowfall_sum),
    wind:finite(daily.wind_speed_10m_max),gusts:finite(daily.wind_gusts_10m_max),
    uv:finite(daily.uv_index_max),
    fetchedAt:Number(context.weeklyFetchedAt),timezone:context.timezone || '',
    cityName:String(settings?.homeCityName || '').trim() || 'home city'
  };
}

// The day header can show saved daily conditions during an outage. The
// planner and hourly views still use the normal freshness limit.
function weatherDisplayDaySummary(dayBase,settings){
  const fresh = weatherDaySummary(settings?._weatherContext,dayBase,settings);
  if(fresh || settings?.minimalMode)return fresh;
  const home = weatherHomeCoords(settings);
  if(!home)return null;
  const weekly = weatherCacheRead().weekly;
  if(!weatherSameCoords(weekly,home.lat,home.lng))return null;
  const now = Date.now();
  if(now - Number(weekly.fetchedAt) <= WEATHER_FORECAST_MAX_AGE_MS)return null;
  const saved = weatherDaySummary({
    days:weekly.days,timezone:weekly.timezone,weeklyFetchedAt:weekly.fetchedAt
  },dayBase,settings,now,WEATHER_SAVED_DAY_MAX_AGE_MS);
  return saved ? {...saved,saved:true} : null;
}

function weatherContextDayRows(dayBase,dayContext=null){
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return [];
  const candidates=[];
  if(dayContext){
    candidates.push(...(dayContext.homeDisplayedTimeline || dayContext.timeline || []));
  }else if(typeof _homeRenderedWeek!=='undefined' && _homeRenderedWeek?.days){
    const day=_homeRenderedWeek.days.find(item=>dayStart(item.dayBase)===dayStart(ts));
    if(day)candidates.push(...(day.homeDisplayedTimeline || day.timeline || []));
  }
  if(!candidates.length && typeof weekForOverviewDay==='function' && typeof load==='function'){
    const key=typeof dateKey==='function' ? dateKey(ts) : '';
    const week=weekForOverviewDay(load(),key);
    const day=week?.days?.find(item=>dayStart(item.dayBase)===dayStart(ts));
    if(day)candidates.push(...(day.homeDisplayedTimeline || day.timeline || []));
  }
  if(!candidates.length && typeof weatherAgendaRows==='function')candidates.push(...weatherAgendaRows());
  return candidates.filter(row=>row && Number.isFinite(Number(row.start)) && dayStart(Number(row.start))===dayStart(ts));
}

function weatherGuidedItemsForDay(dayBase,dayContext,settings,data=null){
  const list=Array.isArray(data) ? data : (typeof load==='function' ? load() : []);
  return weatherContextDayRows(dayBase,dayContext).map(row=>{
    if(row.kind!=='fill' && row.kind!=='scheduled')return null;
    const h=row.h || (row.i!=null ? list[row.i] : null);
    if(!h)return null;
    const assessment=weatherStatusForRow(h,row,settings);
    if(!assessment || assessment.guidance?.source==='location')return null;
    const coords=assessment.guidance?.forecastLocationId
      ? weatherCoordsForLocation(assessment.guidance.forecastLocationId,settings)
      : weatherHomeCoords(settings);
    const loc=coords?.locationId ? weatherLocationById(coords.locationId,settings) : null;
    return {h,row,assessment,locationName:loc?.name || String(settings?.homeCityName || '').trim() || 'home city'};
  }).filter(Boolean).sort((a,b)=>Number(a.row.start)-Number(b.row.start));
}

function weatherExceptionForDay(dayBase,dayContext,settings,data=null){
  const rank={override:3,blocked:2,caution:2,unknown:0,good:0};
  return weatherGuidedItemsForDay(dayBase,dayContext,settings,data)
    .filter(item=>(rank[item.assessment.status] || 0)>0)
    .sort((a,b)=>(rank[b.assessment.status] || 0)-(rank[a.assessment.status] || 0))[0] || null;
}

function weatherFeelsBounds(summary){
  if(!summary)return null;
  const low=summary.apparentLow ?? summary.low;
  const high=summary.apparentHigh ?? summary.high;
  if(!Number.isFinite(Number(low)) && !Number.isFinite(Number(high)))return null;
  const a=Math.round(Number.isFinite(Number(low)) ? Number(low) : Number(high));
  const b=Math.round(Number.isFinite(Number(high)) ? Number(high) : Number(low));
  return {low:Math.min(a,b),high:Math.max(a,b)};
}

function weatherTemperatureRange(summary){
  const bounds=weatherFeelsBounds(summary);
  if(!bounds)return '';
  const low=weatherTempDisplay(bounds.low);
  const high=weatherTempDisplay(bounds.high);
  return low===high ? `${low}°` : `${low}–${high}°`;
}

function weatherPeriodTemperatureRange(summary){
  const bounds=weatherFeelsBounds(summary);
  if(!bounds)return '';
  // Range-vs-single is decided in °C so WEATHER_PERIOD_RANGE_DELTA_C keeps its
  // meaning; only the rendered numbers are converted.
  const duration=Number(summary && summary.end)-Number(summary && summary.start);
  const longEnough=duration>=WEATHER_PERIOD_RANGE_MIN_MS;
  const varied=bounds.high-bounds.low>=WEATHER_PERIOD_RANGE_DELTA_C;
  if(longEnough && varied){
    const low=weatherTempDisplay(bounds.low);
    const high=weatherTempDisplay(bounds.high);
    return low===high ? `${low}°` : `${low}–${high}°`;
  }
  if(Number.isFinite(Number(summary.apparentMean)))return `${weatherTempDisplay(Number(summary.apparentMean))}°`;
  return `${weatherTempDisplay(bounds.low)}°`;
}

// PURE: summarize only the clock interval occupied by a card. The most
// consequential WMO condition wins, while temperatures span the sampled
// period. This is presentation-only and never feeds planner scoring.
function weatherPeriodSummary(start,end,settings,locationId=null,now=Date.now()){
  const from=Number(start);const to=Number(end);
  if(!settings || settings.minimalMode || !Number.isFinite(from) || !Number.isFinite(to) || to<=from)return null;
  if(weatherRequestedDayKey(from)<weatherRequestedDayKey(now))return null;
  const context=weatherContextForLocation(locationId,settings);
  if(!context || !Number(context.weeklyFetchedAt) || now-Number(context.weeklyFetchedAt)>WEATHER_FORECAST_MAX_AGE_MS)return null;
  const samples=weatherSamplesForDisplayInterval(context,from,to);
  if(!samples.length)return null;
  const numbers=field=>samples.map(sample=>Number(sample && sample[field])).filter(Number.isFinite);
  const apparent=numbers('apparent_temperature');
  const temps=numbers('temperature_2m');
  const feel=apparent.length ? apparent : temps;
  const chances=numbers('precipitation_probability');
  const snow=numbers('snowfall');
  const rain=numbers('precipitation');
  const wind=numbers('wind_speed_10m');
  const codes=numbers('weather_code').map(weatherCodePresentation).sort((a,b)=>b.rank-a.rank);
  let condition=codes[0] || null;
  if(!condition){
    const snowTotal=snow.reduce((sum,value)=>sum+value,0);
    const rainTotal=rain.reduce((sum,value)=>sum+value,0);
    const chance=chances.length?Math.max(...chances):0;
    condition=weatherCodePresentation(snowTotal>0?71:(rainTotal>0||chance>=50?61:0));
  }
  condition=weatherRefineConditionGlyph(condition,samples,{allowNight:true});
  const coords=weatherCoordsForLocation(locationId,settings);
  const loc=coords?.locationId ? weatherLocationById(coords.locationId,settings) : null;
  return {
    start:from,end:to,condition,
    low:temps.length?Math.min(...temps):null,
    high:temps.length?Math.max(...temps):null,
    apparentLow:feel.length?Math.min(...feel):null,
    apparentHigh:feel.length?Math.max(...feel):null,
    apparentMean:feel.length?feel.reduce((sum,value)=>sum+value,0)/feel.length:null,
    precipitationChance:chances.length?Math.max(...chances):null,
    precipitation:rain.length?rain.reduce((sum,value)=>sum+value,0):null,
    snowfall:snow.length?snow.reduce((sum,value)=>sum+value,0):null,
    wind:wind.length?Math.max(...wind):null,
    fetchedAt:Number(context.weeklyFetchedAt),
    timezone:context.timezone || '',
    placeName:loc?.name || String(settings.homeCityName || '').trim() || 'home city'
  };
}

function weatherPeriodPillHtml(start,end,settings,options={}){
  const summary=weatherPeriodSummary(start,end,settings,options.locationId || null,options.now || Date.now());
  if(!summary)return '';
  const temp=weatherPeriodTemperatureRange(summary);
  const wet=['rain','ice','snow','storm'].includes(summary.condition.tone);
  const snow=summary.snowfall>0 ? `${Math.round(weatherSnowConverted(summary.snowfall)*10)/10}${weatherSnowUnitLabel()}` : '';
  const chance=wet && summary.precipitationChance!=null ? `${Math.round(summary.precipitationChance)}%` : '';
  const signal=snow || chance;
  const assessment=options.assessment || null;
  const warning=assessment && ['caution','blocked','override'].includes(assessment.status)
    ? `<i class="ti ${assessment.status==='override'?'ti-shield-exclamation':'ti-alert-triangle'} weather-guidance-mark" aria-hidden="true"></i>` : '';
  const detail=[
    `${summary.condition.label} in ${summary.placeName}`,
    temp?`feels like ${temp} ${weatherTempUnitWord()}`:'',
    summary.precipitationChance==null?'':`${Math.round(summary.precipitationChance)}% precipitation`,
    summary.snowfall>0?`${Math.round(weatherSnowConverted(summary.snowfall)*10)/10} ${weatherSnowUnitLabel()} snow`:'',
    summary.wind==null?'':`${Math.round(weatherWindConverted(summary.wind))} ${weatherWindUnitLabel()} wind`,
    assessment?.summary || '',weatherFreshnessText(summary.fetchedAt,options.now || Date.now())
  ].filter(Boolean).join(', ');
  const cls=`context-pill weather-period-pill weather-tone-${summary.condition.tone}${assessment?` guidance-${assessment.status || 'unknown'}`:''}${options.className?` ${options.className}`:''}`;
  const inside=`${weatherGlyphSpanHtml(summary.condition)}${temp?`<span class="weather-period-temperature">${escapeHtml(temp)}</span>`:''}${signal?`<span class="weather-period-signal">${escapeHtml(signal)}</span>`:''}${warning}`;
  if(options.interactive){
    const dayBase=typeof dayStart==='function'?dayStart(Number(start)):Number(start);
    return `<button type="button" class="${escapeHtml(cls)}" data-weather-info="${escapeHtml(detail)}" data-weather-day="${dayBase}"${options.hid?` data-weather-hid="${escapeHtml(options.hid)}"`:''} title="${escapeHtml(detail)}" aria-label="${escapeHtml(detail)}">${inside}</button>`;
  }
  return `<span class="${escapeHtml(cls)}" title="${escapeHtml(detail)}" role="img" aria-label="${escapeHtml(detail)}">${inside}</span>`;
}

function weatherDayPresentation(dayBase,dayContext,settings,data=null,{homeHeader=false}={}){
  const s=settings || (typeof sortSettings!=='undefined' ? sortSettings : null) || (typeof loadSortSettings==='function' ? loadSortSettings() : {});
  const context=s?._weatherContext;
  const summary=homeHeader ? weatherDisplayDaySummary(dayBase,s) : weatherDaySummary(context,dayBase,s);
  if(!summary)return null;
  const minimal=Boolean(s.minimalMode);
  if(minimal){
    const exception=weatherExceptionForDay(dayBase,dayContext,s,data);
    if(!exception)return null;
    const status=exception.assessment.status || 'caution';
    return {summary,status,icon:weatherConditionIcon(status),emoji:weatherConditionEmoji(status),glyph:weatherStatusGlyph(status),label:exception.assessment.summary,showTemperature:false};
  }
  return {
    summary,status:'forecast',tone:summary.condition.tone,icon:summary.condition.icon,emoji:summary.condition.emoji,glyph:summary.condition.glyph,
    label:`${summary.condition.label} in ${summary.cityName}`,
    showTemperature:Boolean(s.showWeatherTemperatureRanges)
  };
}

function weatherDayCueHtml(dayBase,dayContext,settings,options={}){
  const presentation=weatherDayPresentation(dayBase,dayContext,settings,options.data || null,options);
  if(!presentation){
    if(!options.homeHeader || settings?.minimalMode || !weatherHomeCoords(settings)
      || weatherRequestedDayKey(dayBase)!==weatherRequestedDayKey(Date.now()))return '';
    return '<span class="weather-day-cue weather-tone-fog" data-weather-tone="fog" title="Weather forecast unavailable"><i class="ti ti-cloud-off" aria-hidden="true"></i></span>';
  }
  const compact=Boolean(options.compact);
  const minimal=presentation.status!=='forecast';
  const temp=presentation.showTemperature ? weatherTemperatureRange(presentation.summary) : '';
  const summary=presentation.summary;
  const wet=summary.condition.tone==='rain' || summary.condition.tone==='ice' || summary.condition.tone==='snow' || summary.condition.tone==='storm';
  const chance=!minimal && wet && summary.precipitationChance!=null ? `${Math.round(summary.precipitationChance)}%` : '';
  const detail=[
    presentation.label,
    temp ? `feels like ${temp} ${weatherTempUnitWord()}` : '',
    summary.precipitationChance==null ? '' : `${Math.round(summary.precipitationChance)}% precipitation`,
    summary.wind==null ? '' : `${Math.round(weatherWindConverted(summary.wind))} ${weatherWindUnitLabel()} wind`,
    weatherDayFreshnessText(summary)
  ].filter(Boolean).join(', ');
  const tone=presentation.tone || presentation.status;
  const cls=`${options.className ? ` ${options.className}` : ''}${compact?' is-compact':''}`;
  const glyph=presentation.glyph || summary?.condition?.glyph || weatherStatusGlyph(presentation.status);
  // Compact cues (Overview strip) stay glyph-only: the chip already carries an
  // open-minutes figure, so the wet chance lives in the tooltip, not as a
  // second number competing with it. Day headers keep the droplet + chance.
  const signal=compact || !chance ? '' : `<span class="weather-signal"><i class="ti ti-droplet" aria-hidden="true"></i>${escapeHtml(chance)}</span>`;
  const saved=summary.saved ? '<span>saved</span>' : '';
  return `<span class="weather-day-cue${cls} ${escapeHtml(presentation.status)} weather-tone-${escapeHtml(tone)}" data-weather-tone="${escapeHtml(tone)}" title="${escapeHtml(detail)}">${weatherGlyphSpanHtml(glyph)}${saved}${signal}${temp?`<span class="weather-temperature">${escapeHtml(temp)}</span>`:''}</span>`;
}

function weatherDayFreshnessText(summary){
  return summary.saved
    ? `saved forecast, ${weatherFreshnessText(summary.fetchedAt)}`
    : weatherFreshnessText(summary.fetchedAt);
}

function weatherFreshnessText(ts,now=Date.now()){
  const mins=Math.max(0,Math.round((now-Number(ts || 0))/60000));
  if(mins<1)return 'updated just now';
  if(mins<60)return `updated ${mins}m ago`;
  return `updated ${Math.round(mins/60)}h ago`;
}

// Hourly drill-down behind the context sheet's summary cards: the sample
// field each card summarises (primary is required for a row, secondary is
// shown as the dim right-hand detail).
const WEATHER_METRIC_DETAILS={
  temp:{icon:'ti-temperature',label:'feels like',primary:'apparent_temperature',secondary:'temperature_2m'},
  precip:{icon:'ti-umbrella',label:'precipitation',primary:'precipitation_probability',secondary:'precipitation',snow:'snowfall'},
  wind:{icon:'ti-wind',label:'wind',primary:'wind_speed_10m',secondary:'wind_gusts_10m'},
  uv:{icon:'ti-sun-high',label:'UV',primary:'uv_index'}
};

// Horizontal context lines per metric: thresholds that give the curve meaning
// without a y-axis. Only thresholds strictly inside the day's domain draw.
const WEATHER_METRIC_REF_LINES={
  temp:[{v:0,label:'freezing'},{v:30,label:'hot'}],
  precip:[{v:50,label:'even 50%'}],
  // Thresholds stay in the plotted km/h domain; the label's number converts.
  wind:[{v:39,label:'strong'},{v:62,label:'gale'}],
  uv:[{v:3,label:'moderate 3'},{v:6,label:'high 6'},{v:8,label:'very high 8'},{v:11,label:'extreme 11'}]
};

function weatherMetricRefText(metricKey,ref){
  if(metricKey==='temp')return `${ref.label} ${weatherTempDisplay(ref.v)}°`;
  if(metricKey==='wind')return `${ref.label} ${Math.round(weatherWindConverted(ref.v))}`;
  return ref.label;
}

// Cards with a metricKey render as buttons that open the hourly detail sheet;
// pass metricKey only when hourly data exists for that metric.
function weatherMetricCard(icon,label,value,metricKey=null){
  if(value==null || value==='')return '';
  const tag=metricKey ? 'button' : 'div';
  const attrs=metricKey ? ` type="button" data-weather-metric="${escapeHtml(metricKey)}"` : '';
  return `<${tag}${attrs} class="weather-context-metric"><i class="ti ${icon}" aria-hidden="true"></i><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></${tag}>`;
}

// Keep time linear along each Bézier segment. The same controls drive
// both the SVG and the readout, with flat tangents at local extrema.
function weatherCurveControls(values,i){
  const a=values[i],b=values[i+1],d=b-a;
  const tangent=other=>{
    if(!Number.isFinite(other))return d;
    return d*other>0 ? 2*d*other/(d+other) : 0;
  };
  return [a+tangent(a-values[i-1])/3,b-tangent(values[i+2]-b)/3];
}

function weatherSmoothPath(points){
  if(points.length<3)return `M${points.map(p=>`${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}`;
  const ys=points.map(p=>p[1]);
  let d=`M${points[0][0].toFixed(1)} ${ys[0].toFixed(1)}`;
  for(let i=0;i<points.length-1;i++){
    const [a,b]=weatherCurveControls(ys,i);
    const x=points[i][0],end=points[i+1][0],step=(end-x)/3;
    d+=`C${(x+step).toFixed(1)} ${a.toFixed(1)} ${(end-step).toFixed(1)} ${b.toFixed(1)} ${end.toFixed(1)} ${ys[i+1].toFixed(1)}`;
  }
  return d;
}

function weatherMetricMarkText(metricKey,value){
  if(metricKey==='temp')return `${weatherTempDisplay(value)}°`;
  if(metricKey==='precip')return `${Math.round(value)}%`;
  if(metricKey==='wind')return String(Math.round(weatherWindConverted(value)));
  return String(Math.round(value));
}

// Daylight bounds for the charted day, from the shared adhan computation.
// Null when adhan or home coords are unavailable — the chart stays clean.
function weatherSunTimesFor(summary){
  try{
    if(!summary || typeof prayerTimesFor!=='function' || typeof prayerParams!=='function')return null;
    const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
    const lat=Number(settings.homeCityLat),lng=Number(settings.homeCityLng);
    if(!Number.isFinite(lat) || !Number.isFinite(lng))return null;
    const times=prayerTimesFor({latitude:lat,longitude:lng},new Date(summary.dayBase),prayerParams(settings));
    const rise=times && Object.prototype.toString.call(times.sunrise)==='[object Date]' ? times.sunrise.getTime() : NaN;
    const set=times && Object.prototype.toString.call(times.sunset)==='[object Date]' ? times.sunset.getTime() : NaN;
    return Number.isFinite(rise) && Number.isFinite(set) ? {sunrise:rise,sunset:set} : null;
  }catch{ return null; }
}

// Hero chart for the hourly drill-down: hand-rolled SVG (no chart library),
// one smooth accent line with a soft gradient fill, min/max callouts, an hour
// axis, and a 'now' line when the day is today. Precipitation renders as
// 0–100% bars instead of a line. Temp/wind draw their secondary series
// (actual temperature / gusts) as a dashed background line; UV overlays
// night shading and sunrise/sunset. The scrub group + _weatherChartMeta back
// the pointer/keyboard readout bound in weatherBindMetricChartScrub.
let _weatherChartMeta=null;
let _weatherPageChartMeta=null;
let _weatherOverlayKeys=['temp'];
let _weatherMetricOverlays=[];
let _weatherFocusHid='';
let _weatherDayContext=null;

const WEATHER_OVERLAY_SHORT={temp:'feels',precip:'rain',wind:'wind',uv:'UV'};
const WEATHER_OVERLAY_DRAW_ORDER=['precip','temp','wind','uv'];

function weatherNormalizeOverlayKeys(keys,available){
  const allow=new Set(available && available.length ? available : Object.keys(WEATHER_METRIC_DETAILS));
  const picked=new Set((keys || []).filter(key=>allow.has(key)));
  return WEATHER_OVERLAY_DRAW_ORDER.filter(key=>picked.has(key));
}

function weatherOverlayPickerHtml(available,selected,attr,opts={}){
  const order=Object.keys(WEATHER_METRIC_DETAILS).filter(key=>available.includes(key));
  const locked=new Set(opts.locked || []);
  return `<div class="weather-overlay-picker free-weather-picker" role="group" aria-label="${escapeHtml(opts.label || 'hourly weather graphs')}">${order.map(key=>{
    const detail=WEATHER_METRIC_DETAILS[key],on=selected.includes(key) || locked.has(key);
    const hold=locked.has(key);
    return `<button type="button" ${attr}="${escapeHtml(key)}" aria-pressed="${on?'true':'false'}"${hold?' aria-current="true"':''}><i class="ti ${detail.icon}" aria-hidden="true"></i>${escapeHtml(WEATHER_OVERLAY_SHORT[key])}</button>`;
  }).join('')}</div>`;
}

function weatherOverlaySeriesPoints(metricKey,rows,domainStart,domainEnd){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  if(!detail)return [];
  return (rows || []).map(row=>({
    ts:Number(row.ts),v:Number(row[detail.primary]),
    s:Number(row[detail.secondary]),w:detail.snow ? Number(row[detail.snow]) : NaN
  })).filter(point=>Number.isFinite(point.ts) && Number.isFinite(point.v)
    && point.ts<=domainEnd && point.ts+3600000>domainStart).sort((a,b)=>a.ts-b.ts);
}

function weatherOverlayValueLabel(metricKey,value){
  if(!Number.isFinite(value))return '';
  if(metricKey==='temp')return `${weatherChartNumber(weatherTempConverted(value))}${weatherTempUnitLabel()}`;
  if(metricKey==='precip')return `${Math.round(value)}%`;
  if(metricKey==='wind')return `${weatherChartNumber(weatherWindConverted(value))} ${weatherWindUnitLabel()}`;
  return `UV ${weatherChartNumber(value)}`;
}

function weatherChartNumber(value){
  return Math.round(value*10)/10;
}

// Timezone-aware 12-hour (default, Apple Maps / Apple Weather feel) or 24-hour
// formatters shared across all weather charts, stat chips, and readouts.
function weatherTimeFormatters(timeZone,settings){
  const use24=Boolean((settings || weatherSettings())?.use24HourTime);
  const h24=new Intl.DateTimeFormat('en-US',{
    timeZone:timeZone || undefined,hour:'numeric',minute:'2-digit',hourCycle:'h23'
  });
  const partsOf=ts=>{
    let hour=0,minute=0;
    for(const part of h24.formatToParts(ts)){
      if(part.type==='hour')hour=Number(part.value)%24;
      else if(part.type==='minute')minute=Number(part.value);
    }
    return {hour,minute};
  };
  const hourOf=ts=>partsOf(ts).hour;
  const formatAxisHour=ts=>{
    const {hour}=partsOf(ts);
    if(use24)return String(hour).padStart(2,'0');
    return `${hour%12 || 12}${hour>=12 ? 'PM' : 'AM'}`;
  };
  const formatClock=ts=>{
    const {hour,minute}=partsOf(ts);
    const mm=String(minute).padStart(2,'0');
    if(use24)return `${String(hour).padStart(2,'0')}:${mm}`;
    return `${hour%12 || 12}:${mm} ${hour>=12 ? 'PM' : 'AM'}`;
  };
  const formatCompactClock=ts=>{
    const {hour,minute}=partsOf(ts);
    if(use24)return `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
    const period=hour>=12 ? 'PM' : 'AM';
    const h12=hour%12 || 12;
    return minute===0 ? `${h12} ${period}` : `${h12}:${String(minute).padStart(2,'0')} ${period}`;
  };
  return {hourOf,formatAxisHour,formatClock,formatCompactClock,hourFull:{format:formatClock}};
}

// Sparse Apple Maps / Apple Weather x-axis ticks: 12AM, 6AM, 12PM, 6PM on a
// full day, adapting gracefully to shorter partial-day windows without crowding.
function weatherAxisTickIndices(points,xOfTs,hourOf){
  const n=points.length;
  if(!n)return [];
  const spanHours=(points[n-1].ts-points[0].ts)/3600000;
  const pickByStep=step=>{
    const kept=[];
    let lastX=-Infinity;
    for(let i=0;i<n;i++){
      if(hourOf(points[i].ts)%step!==0)continue;
      const px=xOfTs(points[i].ts);
      if(px-lastX<44)continue;
      kept.push(i);
      lastX=px;
    }
    return kept;
  };
  let idxs=[];
  if(spanHours>=18){
    idxs=pickByStep(6);
  }else if(spanHours>=10){
    idxs=pickByStep(4);
    if(idxs.length<2)idxs=pickByStep(3);
  }else if(spanHours>=5){
    idxs=pickByStep(2);
  }else{
    idxs=[0];
    if(n>1 && Math.abs(xOfTs(points[n-1].ts)-xOfTs(points[0].ts))>=36)idxs.push(n-1);
  }
  if(!idxs.length){
    idxs=[0];
    if(n>1 && Math.abs(xOfTs(points[n-1].ts)-xOfTs(points[0].ts))>=44)idxs.push(n-1);
  }
  return idxs;
}

function weatherMetricOverlayParts(overlayKeys,tsList,xOfTs,geom,summary){
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const dayBase=summary?.dayBase;
  const back=[],front=[],dots=[],meta=[];
  const keys=weatherNormalizeOverlayKeys(overlayKeys);
  if(!keys.length || !tsList.length)return {back:'',front:'',dots:'',meta};
  for(const key of keys){
    const rows=weatherHourlyRowsForDayMetric(dayBase,key,settings);
    const points=weatherOverlaySeriesPoints(key,rows,geom.domainStart,geom.domainEnd);
    if(!points.length)continue;
    const domain=weatherMetricVisualDomain(key,points.map(point=>point.v),weatherWeekMetricRange(key,settings));
    const yAt=value=>geom.bottom-((value-domain.min)/(domain.max-domain.min))*(geom.bottom-geom.top);
    const values=tsList.map(ts=>{
      const hit=points.find(point=>point.ts===ts);
      return hit ? hit.v : NaN;
    });
    meta.push({key,values,yAt,domain});
    if(key==='precip'){
      const span=Math.max(1,geom.domainEnd-geom.domainStart);
      const hourWidth=(geom.W-geom.left-geom.right)/Math.max(1,span/3600000);
      back.push(points.map(point=>{
        const start=Math.max(geom.domainStart,point.ts);
        const end=Math.min(geom.domainEnd,point.ts+3600000);
        if(end<=start)return '';
        const bx=xOfTs(start),bw=Math.max(2,Math.min(hourWidth*.7,xOfTs(end)-bx));
        const by=yAt(point.v);
        return `<rect class="overlay-bar series-precip" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1,geom.bottom-by).toFixed(1)}" rx="2"/>`;
      }).join(''));
    }else{
      const linePts=tsList.map((ts,index)=>Number.isFinite(values[index]) ? [xOfTs(ts),yAt(values[index])] : null).filter(Boolean);
      if(linePts.length>1)front.push(`<path class="overlay-line series-${escapeHtml(key)}" d="${weatherSmoothPath(linePts)}"/>`);
      else if(linePts.length===1)front.push(`<circle class="overlay-dot series-${escapeHtml(key)}" cx="${linePts[0][0].toFixed(1)}" cy="${linePts[0][1].toFixed(1)}" r="3"/>`);
    }
    dots.push(`<circle class="scrubdot overlay series-${escapeHtml(key)}" r="3" style="display:none"/>`);
  }
  return {back:back.join(''),front:front.join(''),dots:dots.join(''),meta};
}

function weatherMetricExtra(meta,ts,secondary,cm){
  if(meta.metricKey==='uv')return meta.sun && (ts<meta.sun.sunrise || ts>meta.sun.sunset) ? 'night' : '';
  if(meta.metricKey==='precip'){
    const parts=[];
    if(Number.isFinite(secondary) && (secondary>0 || !(cm>0)))parts.push(`${weatherChartNumber(weatherPrecipConverted(secondary))} ${weatherPrecipUnitLabel()}`);
    if(Number.isFinite(cm) && cm>0)parts.push(`${weatherChartNumber(weatherSnowConverted(cm))} ${weatherSnowUnitLabel()} snow`);
    return parts.join(' · ');
  }
  if(!Number.isFinite(secondary))return '';
  return meta.metricKey==='temp' ? `actual ${weatherChartNumber(weatherTempConverted(secondary))}°`
    : `gusts ${weatherChartNumber(weatherWindConverted(secondary))}`;
}

function weatherMetricChartHtml(metricKey,rows,summary,overlayKeys=[]){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const W=340,H=152,top=24,bottom=128,left=8,right=8;
  const pts=rows.map(row=>({ts:Number(row.ts),v:Number(row[detail.primary]),s:Number(row[detail.secondary]),
    w:detail.snow ? Number(row[detail.snow]) : NaN}))
    .filter(p=>Number.isFinite(p.v)).sort((a,b)=>a.ts-b.ts);
  if(pts.length<2){_weatherChartMeta=null;return '';}
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const zeroBased=metricKey==='precip' || metricKey==='uv';
  let vMin=Math.min(...pts.map(p=>p.v)),vMax=Math.max(...pts.map(p=>p.v));
  // The dashed background series must stay inside the frame too, so the
  // domain spans both series whenever that line is actually drawn.
  const hasSecondary=(metricKey==='temp' || metricKey==='wind') && Boolean(detail.secondary);
  if(hasSecondary){
    const secs=pts.map(p=>p.s).filter(Number.isFinite);
    if(secs.length>1){vMin=Math.min(vMin,...secs);vMax=Math.max(vMax,...secs);}
  }
  const weekRange=weatherWeekMetricRange(metricKey,settings,{includeSecondary:hasSecondary});
  if(weekRange){
    vMin=Math.min(vMin,weekRange.min);
    vMax=Math.max(vMax,weekRange.max);
  }
  if(zeroBased)vMin=0;
  // Probability has a natural 0–100 scale; scaling to the day's max would
  // render a 3% chance as a near-full-height bar.
  if(metricKey==='precip')vMax=100;
  if(vMax<=vMin)vMax=vMin+1;
  const pad=metricKey==='precip' ? 0 : (vMax-vMin)*0.18;
  vMax+=pad;
  // Lift the floor to 0 only for all-positive data; clamping a sub-zero day
  // to 0 would push its whole curve below the plot.
  if(!zeroBased)vMin=vMin<0 ? vMin-pad : Math.max(0,vMin-pad);
  const hasBars=metricKey==='precip' || overlayKeys.includes('precip');
  const domainStart=pts[0].ts,domainEnd=pts[pts.length-1].ts+(hasBars ? 3600000 : 0);
  const xOfTs=ts=>left+Math.max(0,Math.min(1,(Number(ts)-domainStart)/Math.max(1,domainEnd-domainStart)))*(W-left-right);
  const yAt=v=>bottom-((v-vMin)/(vMax-vMin))*(bottom-top);
  const xs=pts.map(p=>xOfTs(p.ts));
  const maxIdx=pts.reduce((best,p,i)=>p.v>pts[best].v?i:best,0);
  const minIdx=pts.reduce((best,p,i)=>p.v<pts[best].v?i:best,0);
  const {hourOf,formatAxisHour,formatCompactClock,hourFull}=weatherTimeFormatters(summary.timezone,settings);
  const hourIdxs=weatherAxisTickIndices(pts,xOfTs,hourOf);
  // The readout starts at "now" on today, else on the day's peak.
  let idx0=maxIdx;
  if(weatherRequestedDayKey(Date.now())===summary.key){
    const now=Date.now();
    if(now>=domainStart && now<=domainEnd){
      idx0=pts.reduce((best,p,i)=>Math.abs(p.ts-now)<Math.abs(pts[best].ts-now)?i:best,0);
    }
  }
  // Sun context on UV (its whole scale is daylight) and temp (overnight lows
  // read against the night); wind/precip stay clean.
  const sun=metricKey==='uv' || metricKey==='temp' ? weatherSunTimesFor(summary) : null;
  const overlayParts=weatherMetricOverlayParts(
    (overlayKeys || []).filter(key=>key!==metricKey),
    pts.map(p=>p.ts),
    xOfTs,
    {W,H,top,bottom,left,right,domainStart,domainEnd},
    summary
  );
  _weatherChartMeta={metricKey,ts:pts.map(p=>p.ts),xs,
    hourFull,
    primary:pts.map(p=>p.v),secondary:pts.map(p=>p.s),snow:detail.snow ? pts.map(p=>p.w) : null,
    geom:{W,H,top,bottom,left,right,yMin:vMin,yMax:vMax,domainStart,domainEnd},idx0,idx:idx0,sun,
    overlays:overlayParts.meta
  };
  let inner='';
  for(const i of hourIdxs){
    const gx=xs[i].toFixed(1);
    inner+=`<line class="axis-grid" x1="${gx}" y1="${top}" x2="${gx}" y2="${bottom}"/>`;
  }
  inner+=`<line class="axis-baseline" x1="${left}" y1="${bottom}" x2="${W-right}" y2="${bottom}"/>`;
  if(sun){
    // Shade the night bookends and mark sunrise/sunset with their times.
    const riseX=xOfTs(sun.sunrise),setX=xOfTs(sun.sunset);
    if(riseX-left>1)inner+=`<rect class="night" x="${left}" y="${top-4}" width="${(riseX-left).toFixed(1)}" height="${bottom-top+4}"/>`;
    if(W-right-setX>1)inner+=`<rect class="night" x="${setX.toFixed(1)}" y="${top-4}" width="${(W-right-setX).toFixed(1)}" height="${bottom-top+4}"/>`;
    for(const [x,arrow] of [[riseX,'↑'],[setX,'↓']]){
      const anchor=x<52 ? 'start' : x>W-52 ? 'end' : 'middle';
      const label=`${arrow} ${formatCompactClock(arrow==='↑' ? sun.sunrise : sun.sunset)}`;
      // Inside the plot (below the top edge) so it never collides with the
      // 'now' label, which owns the strip above the chart.
      inner+=`<line class="sunline" x1="${x.toFixed(1)}" y1="${top-4}" x2="${x.toFixed(1)}" y2="${bottom}"/><text class="sunmark" x="${x.toFixed(1)}" y="${top+11}" text-anchor="${anchor}">${escapeHtml(label)}</text>`;
    }
  }
  inner+=overlayParts.back;
  if(metricKey==='precip'){
    const step=(W-left-right)/pts.length;
    pts.forEach((p,i)=>{
      const h=((p.v-vMin)/(vMax-vMin))*(bottom-top);
      if(h<1.5)return; // 0% hours stay silent instead of stubbing the baseline
      const snowing=p.w>0; // snow hours get their own tint and a snow-unit readout
      const barW=Math.min(12,Math.max(3,step*0.6));
      inner+=`<rect class="bar${snowing?' snow':''}" x="${(xs[i]-barW/2).toFixed(1)}" y="${(bottom-h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3"><title>${escapeHtml(`${hourFull.format(p.ts)} · ${Math.round(p.v)}%${snowing ? ` · ${Math.round(weatherSnowConverted(p.w)*10)/10} ${weatherSnowUnitLabel()} snow` : ''}`)}</title></rect>`;
    });
  }else{
    const line=weatherSmoothPath(pts.map((p,i)=>[xs[i],yAt(p.v)]));
    inner+=`<path class="area" fill="url(#weather-grad-${escapeHtml(metricKey)})" d="${line}L${xs[xs.length-1].toFixed(1)} ${bottom}L${left} ${bottom}Z"/>`;
    inner+=`<path class="line" d="${line}"/>`;
    if((metricKey==='temp' || metricKey==='wind') && detail.secondary){
      const secPts=pts.map((p,i)=>Number.isFinite(p.s) ? [xs[i],yAt(p.s)] : null).filter(Boolean);
      if(secPts.length>1)inner+=`<path class="line secondary" d="${weatherSmoothPath(secPts)}"/>`;
    }
  }
  inner+=overlayParts.front;
  // Threshold context lines (freezing / UV levels / breeze strength / even
  // chance): dashed, labelled at the left edge (the right corner is the now
  // line's and sunset mark's), skipped outside the domain.
  for(const ref of WEATHER_METRIC_REF_LINES[metricKey] || []){
    if(ref.v<=vMin || ref.v>=vMax)continue;
    const ry=yAt(ref.v).toFixed(1);
    inner+=`<g class="ref"><line class="refline" x1="${left}" y1="${ry}" x2="${W-right}" y2="${ry}"/>`
      +`<text class="reflabel" x="${left+3}" y="${(yAt(ref.v)-2.5).toFixed(1)}" text-anchor="start">${escapeHtml(weatherMetricRefText(metricKey,ref))}</text></g>`;
  }
  const mark=(idx,cls,dy)=>{
    const px=xs[idx],py=yAt(pts[idx].v);
    const anchor=px<32 ? 'start' : px>W-32 ? 'end' : 'middle';
    return `<circle class="dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.2"><title>${escapeHtml(`${hourFull.format(pts[idx].ts)} · ${weatherMetricMarkText(metricKey,pts[idx].v)}`)}</title></circle>`
      +`<text class="mark ${cls}" x="${px.toFixed(1)}" y="${(py+dy).toFixed(1)}" text-anchor="${anchor}">${escapeHtml(weatherMetricMarkText(metricKey,pts[idx].v))}</text>`;
  };
  inner+=mark(maxIdx,'max',-7);
  if(minIdx!==maxIdx && (metricKey==='temp' || metricKey==='wind'))inner+=mark(minIdx,'min',13);
  // Sparse Apple Maps / Apple Weather hour ticks (12AM, 6AM, 12PM, 6PM on full days).
  for(const i of hourIdxs){
    const px=xs[i];
    const anchor=px<28?'start':px>W-28?'end':'middle';
    inner+=`<text class="hour" x="${px.toFixed(1)}" y="${H-8}" text-anchor="${anchor}">${escapeHtml(formatAxisHour(pts[i].ts))}</text>`;
  }
  if(weatherRequestedDayKey(Date.now())===summary.key){
    const t=(Date.now()-domainStart)/Math.max(1,domainEnd-domainStart);
    if(t>=0 && t<=1){
      const nx=left+t*(W-left-right);
      inner+=`<line class="nowline" x1="${nx.toFixed(1)}" y1="${top-4}" x2="${nx.toFixed(1)}" y2="${bottom}"/><text class="now" x="${nx.toFixed(1)}" y="${top-9}" text-anchor="${nx>W-40 ? 'end' : 'middle'}">now</text>`;
    }
  }
  const sVal=pts[idx0].s;
  inner+=`<g class="scrub"><line class="scrubline" x1="${xs[idx0].toFixed(1)}" y1="${top-4}" x2="${xs[idx0].toFixed(1)}" y2="${bottom}"/>`
    +`<circle class="scrubhalo" cx="${xs[idx0].toFixed(1)}" cy="${yAt(pts[idx0].v).toFixed(1)}" r="9"/>`
    +`<circle class="scrubdot" cx="${xs[idx0].toFixed(1)}" cy="${yAt(pts[idx0].v).toFixed(1)}" r="3.6"/>`
    +(Number.isFinite(sVal) && metricKey!=='precip' && metricKey!=='uv' ? `<circle class="scrubdot secondary" cx="${xs[idx0].toFixed(1)}" cy="${yAt(sVal).toFixed(1)}" r="3"/>` : `<circle class="scrubdot secondary" r="3" style="display:none"/>`)
    +overlayParts.dots
    +`</g>`;
  const overlayNames=overlayParts.meta.map(item=>WEATHER_METRIC_DETAILS[item.key]?.label).filter(Boolean);
  const overlayNote=overlayNames.length ? `, overlaid with ${overlayNames.join(', ')}` : '';
  return `<svg class="weather-metric-chart metric-${escapeHtml(metricKey)}${overlayNames.length?' has-overlay':''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`${detail.label} by hour${overlayNote}, hold and drag to inspect time, swipe to change day`)}"><defs><linearGradient id="weather-grad-${escapeHtml(metricKey)}" x1="0" y1="0" x2="0" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient></defs><g class="weather-chart-stage">${inner}</g></svg>`;
}

function weatherAgendaMetricSummary(row,metricKey,weatherRows){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  if(!detail)return '';
  const ordered=(weatherRows || []).slice().sort((a,b)=>Number(a.ts)-Number(b.ts));
  let samples=ordered.map((sample,index)=>{
    const start=Number(sample.ts);
    const next=Number(ordered[index+1]?.ts);
    const end=Number.isFinite(next) && next>start ? next : start+3600000;
    const overlap=Math.max(0,Math.min(row.end,end)-Math.max(row.start,start));
    return {sample,weight:overlap/Math.max(1,end-start)};
  }).filter(entry=>entry.weight>0);
  if(!samples.length && weatherRows?.length){
    const mid=row.start+(row.end-row.start)/2;
    const nearest=weatherRows.reduce((best,sample)=>Math.abs(Number(sample.ts)-mid)<Math.abs(Number(best.ts)-mid)?sample:best,weatherRows[0]);
    if(Math.abs(Number(nearest.ts)-mid)<=3600000)samples=[{sample:nearest,weight:1}];
  }
  const values=field=>samples.map(entry=>Number(entry.sample[field])).filter(Number.isFinite);
  const primary=values(detail.primary);
  if(!primary.length)return 'forecast unavailable in this window';
  const low=Math.min(...primary),high=Math.max(...primary);
  if(metricKey==='temp'){
    const range=weatherTempDisplay(low)===weatherTempDisplay(high)
      ? `${weatherTempDisplay(low)}°` : `${weatherTempDisplay(low)}–${weatherTempDisplay(high)}°`;
    return `feels ${range}${weatherUsesFahrenheit()?'F':'C'}`;
  }
  if(metricKey==='precip'){
    const weightedTotal=field=>samples.reduce((sum,entry)=>{
      const value=Number(entry.sample[field]);
      return sum+(Number.isFinite(value)?value*entry.weight:0);
    },0);
    const amount=weightedTotal(detail.secondary);
    const snow=weightedTotal(detail.snow);
    return [`rain ${Math.round(high)}%`,snow>0?`${Math.round(weatherSnowConverted(snow)*10)/10} ${weatherSnowUnitLabel()} snow`:(amount>0?`${Math.round(weatherPrecipConverted(amount)*10)/10} ${weatherPrecipUnitLabel()}`:'')].filter(Boolean).join(' · ');
  }
  if(metricKey==='wind'){
    const gusts=values(detail.secondary);
    return [`up to ${Math.round(weatherWindConverted(high))} ${weatherWindUnitLabel()}`,gusts.length?`gusts ${Math.round(weatherWindConverted(Math.max(...gusts)))}`:''].filter(Boolean).join(' · ');
  }
  return `UV up to ${Math.round(high)}`;
}

// Lanes split overlapping blocks into side-by-side columns. `gapAfter(row)`
// lets a row claim extra room past its end: a short block grows to a readable
// height, so the next block in its lane must start below that growth or take
// the next lane — otherwise the grown block is painted over and its name lost.
function weatherAgendaAssignLanes(rows,gapAfter){
  const laneEnds=[];
  const placed=rows.map(row=>{
    let lane=laneEnds.findIndex(end=>end<=row.start);
    if(lane<0)lane=laneEnds.length;
    laneEnds[lane]=row.end+(typeof gapAfter==='function'?gapAfter(row):0);
    return {...row,lane};
  });
  return {rows:placed,count:Math.max(1,laneEnds.length)};
}

function weatherAgendaTraceLabel(metricKey,value){
  if(metricKey==='temp')return `${weatherTempDisplay(value)}°`;
  if(metricKey==='wind')return String(Math.round(weatherWindConverted(value)));
  if(metricKey==='uv')return `UV ${Math.round(value)}`;
  return `${Math.round(value)}%`;
}

// Semantic colour ramps shared by the narrow agenda trace and the compact
// charts in the open-time sheet. Values stay in the API's native units
// (temperature °C, wind km/h); the units display setting converts labels.
function weatherMetricToneStops(metricKey){
  if(metricKey==='temp')return [
    {from:-Infinity,tone:'blue'},{from:0,tone:'cyan'},{from:10,tone:'green'},
    {from:26,tone:'amber'},{from:32,tone:'red'}
  ];
  if(metricKey==='wind')return [
    {from:-Infinity,tone:'green'},{from:20,tone:'amber'},
    {from:39,tone:'orange'},{from:62,tone:'red'}
  ];
  if(metricKey==='uv')return [
    {from:-Infinity,tone:'green'},{from:3,tone:'amber'},{from:6,tone:'orange'},
    {from:8,tone:'red'},{from:11,tone:'purple'}
  ];
  return [
    {from:-Infinity,tone:'blue'},{from:30,tone:'purple'},
    {from:60,tone:'orange'},{from:80,tone:'red'}
  ];
}

function weatherMetricTone(metricKey,value){
  const stops=weatherMetricToneStops(metricKey);
  let tone=stops[0].tone;
  for(const stop of stops){
    if(Number(value)>=stop.from)tone=stop.tone;
    else break;
  }
  return tone;
}

function weatherWeekMetricRange(metricKey,settings,{includeSecondary=false}={}){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const context=settings?._weatherContext;
  if(!detail || !context || !Array.isArray(context.samples) || !context.samples.length)return null;
  const todayKey=weatherRequestedDayKey(Date.now());
  const useSecondary=includeSecondary && Boolean(detail.secondary) && (metricKey==='temp' || metricKey==='wind');
  const cacheKey=`${todayKey}:${context.samples.length}:${metricKey}:${useSecondary?1:0}`;
  if(!context._weekMetricRanges)context._weekMetricRanges={};
  if(Object.prototype.hasOwnProperty.call(context._weekMetricRanges,cacheKey)){
    return context._weekMetricRanges[cacheKey];
  }
  const weekKeys=new Set(plannerDaySwitchKeys(todayKey,'weather'));
  let min=Infinity,max=-Infinity;
  let secMin=Infinity,secMax=-Infinity,secCount=0;
  for(const sample of context.samples){
    if(!sample)continue;
    const key=forecastSampleDate(sample.ts,context.timezone);
    if(weekKeys.size && !weekKeys.has(key))continue;
    const v=Number(sample[detail.primary]);
    if(Number.isFinite(v)){
      if(v<min)min=v;
      if(v>max)max=v;
    }
    if(useSecondary){
      const s=Number(sample[detail.secondary]);
      if(Number.isFinite(s)){
        secCount++;
        if(s<secMin)secMin=s;
        if(s>secMax)secMax=s;
      }
    }
  }
  if(useSecondary && secCount>1){
    if(secMin<min)min=secMin;
    if(secMax>max)max=secMax;
  }
  const range=Number.isFinite(min) && Number.isFinite(max) ? {min,max} : null;
  context._weekMetricRanges[cacheKey]=range;
  return range;
}

function weatherMetricVisualDomain(metricKey,values,weekRange=null){
  let min=Math.min(...values),max=Math.max(...values);
  if(weekRange){
    if(Number.isFinite(weekRange.min))min=Math.min(min,weekRange.min);
    if(Number.isFinite(weekRange.max))max=Math.max(max,weekRange.max);
  }
  if(metricKey==='uv')return {min:0,max:Math.max(11,max)};
  if(metricKey==='wind')return {min:0,max:Math.max(30,max*1.08)};
  if(metricKey==='precip')return {min:0,max:100};
  const spread=Math.max(4,max-min);
  return {min:min-spread*.18,max:max+spread*.18};
}

function weatherMetricGradientStopsHtml(metricKey,min,max){
  const range=Math.max(.0001,max-min);
  const stops=weatherMetricToneStops(metricKey);
  let active=weatherMetricTone(metricKey,min);
  const html=[`<stop class="tone-${active}" offset="0%"/>`];
  for(const stop of stops){
    if(!Number.isFinite(stop.from) || stop.from<=min || stop.from>=max)continue;
    const offset=((stop.from-min)/range*100).toFixed(2);
    html.push(`<stop class="tone-${active}" offset="${offset}%"/><stop class="tone-${stop.tone}" offset="${offset}%"/>`);
    active=stop.tone;
  }
  html.push(`<stop class="tone-${active}" offset="100%"/>`);
  return html.join('');
}

function weatherMetricZoneRectsHtml(metricKey,min,max,left,right,height){
  const range=Math.max(.0001,max-min);
  const boundaries=[min,...weatherMetricToneStops(metricKey).map(stop=>stop.from)
    .filter(value=>Number.isFinite(value) && value>min && value<max),max];
  return boundaries.slice(0,-1).map((start,index)=>{
    const end=boundaries[index+1];
    const x=left+(start-min)/range*(right-left);
    const width=Math.max(0,(end-start)/range*(right-left));
    return `<rect class="trace-zone tone-${weatherMetricTone(metricKey,(start+end)/2)}" x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="${height}"/>`;
  }).join('');
}

function weatherAgendaTraceHtml(metricKey,weatherRows,domainStart,domainEnd,height){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const span=Math.max(1,domainEnd-domainStart);
  const hourly=(weatherRows || []).map(row=>({
    ts:Number(row.ts),value:Number(row[detail.primary]),amount:Number(row[detail.secondary]),snow:Number(row[detail.snow])
  })).filter(point=>Number.isFinite(point.ts) && Number.isFinite(point.value)
    && point.ts<=domainEnd && point.ts+3600000>domainStart).sort((a,b)=>a.ts-b.ts);
  if(!hourly.length)return '<p class="weather-context-empty">No forecast in this part of the day.</p>';
  if(metricKey==='precip'){
    return hourly.map(point=>{
      const start=Math.max(point.ts,domainStart),end=Math.min(point.ts+3600000,domainEnd);
      const top=(start-domainStart)/span*height;
      const cellHeight=Math.max(1,(end-start)/span*height);
      const amount=point.snow>0 ? `${Math.round(weatherSnowConverted(point.snow)*10)/10} ${weatherSnowUnitLabel()}` : (point.amount>0 ? `${Math.round(weatherPrecipConverted(point.amount)*10)/10} ${weatherPrecipUnitLabel()}` : 'dry');
      const tone=weatherMetricTone(metricKey,point.value);
      return `<div class="weather-agenda-rain-hour tone-${tone}" style="top:${top.toFixed(1)}px;height:${cellHeight.toFixed(1)}px" aria-label="${escapeHtml(`${Math.round(point.value)}% rain, ${amount}`)}"><span class="weather-agenda-rain-fill" style="width:${Math.max(1,Math.min(100,point.value)).toFixed(1)}%"></span><b>${Math.round(point.value)}%</b><small>${escapeHtml(amount)}</small></div>`;
    }).join('');
  }
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const values=hourly.map(point=>point.value);
  const domain=weatherMetricVisualDomain(metricKey,values,weatherWeekMetricRange(metricKey,settings));
  const min=domain.min,max=domain.max,left=8,right=92;
  const x=value=>left+(value-min)/(max-min)*(right-left);
  const y=ts=>(Math.max(domainStart,Math.min(domainEnd,ts+1800000))-domainStart)/span*height;
  const points=hourly.map(point=>[x(point.value),y(point.ts)]);
  const path=weatherSmoothPath(points);
  const gradientId=`weather-agenda-gradient-${metricKey}`;
  const zones=weatherMetricZoneRectsHtml(metricKey,min,max,left,right,height);
  const mid=(left+right)/2;
  const area=`${path}L${left} ${points[points.length-1][1].toFixed(1)}L${left} ${points[0][1].toFixed(1)}Z`;
  const marks=hourly.map(point=>{
    const px=x(point.value),py=y(point.ts),right=px>64;
    const tone=weatherMetricTone(metricKey,point.value);
    return `<circle class="trace-dot tone-${tone}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.8"/><text class="trace-label" x="${(px+(right?-5:5)).toFixed(1)}" y="${(py+3).toFixed(1)}" text-anchor="${right?'end':'start'}">${escapeHtml(weatherAgendaTraceLabel(metricKey,point.value))}</text>`;
  }).join('');
  return `<svg class="weather-agenda-weather-svg metric-${escapeHtml(metricKey)}" viewBox="0 0 100 ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(`${detail.label} changing down the day; colour indicates low to high conditions`)}"><defs><linearGradient id="${gradientId}" gradientUnits="userSpaceOnUse" x1="${left}" y1="0" x2="${right}" y2="0">${weatherMetricGradientStopsHtml(metricKey,min,max)}</linearGradient></defs>${zones}<line class="scale-line" x1="${mid}" y1="0" x2="${mid}" y2="${height}"/><path class="trace-area" d="${area}" fill="url(#${gradientId})"/><path class="trace-halo" d="${path}" vector-effect="non-scaling-stroke"/><path class="trace" d="${path}" stroke="url(#${gradientId})" vector-effect="non-scaling-stroke"/>${marks}</svg>`;
}

function weatherAgendaTimelineHtml(rows,summary,metricKey,weatherRows,nowTs){
  if(!Array.isArray(rows) || !rows.length)return '<p class="weather-context-empty">No timed agenda or busy times are available for this day.</p>';
  const HOUR=3600000;
  // Give the shortest item enough vertical room for its name and direct
  // time/weather line, without making a day of ordinary 30–60 minute blocks
  // unnecessarily long.
  const shortestHours=Math.max(1/12,Math.min(...rows.map(row=>(row.end-row.start)/HOUR)));
  const PX_PER_HOUR=Math.min(112,Math.max(72,28/shortestHours));
  const {formatAxisHour,formatClock,formatCompactClock}=weatherTimeFormatters(summary.timezone);
  let domainStart=Math.floor(Math.min(...rows.map(row=>row.start))/HOUR)*HOUR;
  let domainEnd=Math.ceil(Math.max(...rows.map(row=>row.end))/HOUR)*HOUR;
  // Today's comparison is anchored to the current time, so the domain grows
  // to reach it even when the agenda has already ended (or not yet begun).
  const nowActive=Number.isFinite(nowTs);
  if(nowActive){
    domainStart=Math.min(domainStart,Math.floor(nowTs/HOUR)*HOUR);
    domainEnd=Math.max(domainEnd,Math.ceil(nowTs/HOUR)*HOUR);
  }
  const span=Math.max(1,domainEnd-domainStart);
  const height=Math.max(240,Math.round(span/HOUR*PX_PER_HOUR));
  const pxPerMs=height/span;
  // Very short items (a 5-minute coffee) would render as a clipped sliver, so
  // each block grows to this minimum readable height — capped at the next
  // block in the same lane, which lane assignment guarantees starts below.
  const MIN_BLOCK_PX=22;
  const {rows:placed,count:laneCount}=weatherAgendaAssignLanes(rows,row=>
    Math.max(0,MIN_BLOCK_PX-(row.end-row.start)*pxPerMs)/pxPerMs);
  const hours=[];
  for(let ts=domainStart;ts<=domainEnd;ts+=HOUR)hours.push(ts);
  const hourLabels=hours.map(ts=>{
    const top=(ts-domainStart)/span*height;
    return `<span class="weather-agenda-hour" style="top:${top.toFixed(1)}px">${escapeHtml(formatAxisHour(ts))}</span>`;
  }).join('');
  const hourLines=hours.map(ts=>{
    const top=(ts-domainStart)/span*height;
    return `<span class="weather-agenda-hour-line" style="top:${top.toFixed(1)}px"></span>`;
  }).join('');
  const nextStartInLane=new Array(placed.length).fill(null);
  const laneLast=new Map();
  placed.forEach((row,i)=>{
    if(laneLast.has(row.lane))nextStartInLane[laneLast.get(row.lane)]=row.start;
    laneLast.set(row.lane,i);
  });
  const tops=placed.map(row=>(row.start-domainStart)/span*height);
  const heights=placed.map((row,i)=>{
    const blockHeight=Math.max(1,(row.end-row.start)/span*height);
    const capPx=nextStartInLane[i]!=null ? (nextStartInLane[i]-row.start)/span*height : Infinity;
    return Math.max(blockHeight,Math.min(Number.isFinite(capPx)?capPx-1:Infinity,MIN_BLOCK_PX));
  });
  // A block stretches right across lanes that are empty over its painted
  // extent (grown short blocks included) — one overlap elsewhere in the day
  // must not shrink unrelated blocks to a slice of the column.
  const spans=placed.map((row,i)=>{
    const top=tops[i],bottom=top+heights[i];
    let spanCols=1;
    for(let lane=row.lane+1;lane<laneCount;lane++){
      const taken=placed.some((other,j)=>other.lane===lane && tops[j]<bottom && tops[j]+heights[j]>top);
      if(taken)break;
      spanCols++;
    }
    return spanCols;
  });
  const items=placed.map((row,i)=>{
    const colWidth=100/laneCount,left=row.lane*colWidth;
    const current=nowActive && nowTs>=row.start && nowTs<row.end;
    const cls=(heights[i]<25?' tiny':heights[i]<39?' compact':'')+(row.blocked?' blocked':'')+(current?' current':'');
    const weather=weatherAgendaMetricSummary(row,metricKey,weatherRows);
    const exact=`${formatCompactClock(row.start)}–${formatCompactClock(row.end)}`;
    const spoken=`${row.blocked?'busy time ':''}${row.label}, ${exact}, ${weather}${current?', happening now':''}`;
    return `<div class="weather-agenda-item${cls}" style="top:${tops[i].toFixed(1)}px;height:${heights[i].toFixed(1)}px;left:calc(${left.toFixed(3)}% + ${row.lane?2:0}px);right:auto;width:calc(${(spans[i]*colWidth).toFixed(3)}% - ${laneCount>1?2:0}px)" aria-label="${escapeHtml(spoken)}"><b>${escapeHtml(row.label)}</b><small>${escapeHtml(`${exact} · ${weather}`)}</small></div>`;
  }).join('');
  const nowHtml=nowActive
    ? `<div class="weather-agenda-now" style="top:${((nowTs-domainStart)/span*height).toFixed(1)}px" aria-hidden="true"><span>${escapeHtml(`now · ${formatClock(nowTs)}`)}</span></div>`
    : '';
  const first=formatCompactClock(Math.min(...rows.map(row=>row.start)));
  const last=formatCompactClock(Math.max(...rows.map(row=>row.end)));
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const weatherValues=(weatherRows || []).map(row=>Number(row[detail.primary])).filter(Number.isFinite);
  const scale=metricKey==='precip' ? '0–100% chance'
    : metricKey==='uv' && weatherValues.length ? `${Math.round(Math.min(...weatherValues))}–${Math.round(Math.max(...weatherValues))}`
    : weatherValues.length ? `${weatherAgendaTraceLabel(metricKey,Math.min(...weatherValues))}–${weatherAgendaTraceLabel(metricKey,Math.max(...weatherValues))}` : '';
  const busyCount=rows.filter(row=>row.blocked).length;
  const itemCount=rows.length-busyCount;
  const countLabel=[`${itemCount} ${itemCount===1?'item':'items'}`,busyCount?`${busyCount} busy ${busyCount===1?'time':'times'}`:''].filter(Boolean).join(' · ');
  return `<div class="weather-agenda-overview"><b>${escapeHtml(countLabel)}</b><span>${escapeHtml(`${first}–${last}`)}</span></div>
    <div class="weather-agenda-column-head" aria-hidden="true"><span>time</span><span>agenda</span><span>${escapeHtml(`${detail.label} ${scale}`)}</span></div>
    <div class="weather-agenda-vertical" style="height:${height}px" role="group" aria-label="${escapeHtml(`${itemCount} agenda items${busyCount?` and ${busyCount} busy ${busyCount===1?'time':'times'}`:''} aligned vertically with ${detail.label} from ${first} to ${last}`)}">
      <div class="weather-agenda-hour-lines" aria-hidden="true">${hourLines}</div>
      <div class="weather-agenda-hours" aria-hidden="true">${hourLabels}</div>
      <div class="weather-agenda-items">${items}${nowHtml}</div>
      <div class="weather-agenda-weather">${weatherAgendaTraceHtml(metricKey,weatherRows,domainStart,domainEnd,height)}</div>
    </div>
  `;
}

function weatherBindMetricChartScrub(){
  weatherBindChart(_weatherChartMeta,document.querySelector('#weather-metric-content svg.weather-metric-chart'),
    document.getElementById('weather-metric-readout'),false);
}

// Apple Weather-style chart gestures:
// - Horizontal drag/swipe immediately slides the chart and switches days.
// - Touch-and-hold (~180ms) engages scrub mode (with a visual halo) so the
//   finger can inspect minute-by-minute across the whole graph without turning
//   the day. Tapping a point jumps straight to that minute; mouse hover scrubs.
function weatherChartDayTarget(direction,page){
  const key=dateKey(_weatherContextDay);
  const days=plannerDaySwitchKeys(key,'weather');
  const index=days.indexOf(key);
  const next=days[index+direction];
  if(index<0 || !next)return null;
  const day=weatherDayTimestamp(next);
  const keys=page ? _weatherOverlayKeys : [_weatherMetricKey];
  if(!weatherDaySummary(sortSettings?._weatherContext,day,sortSettings)
    || !keys.some(k=>weatherHourlyRowsForDayMetric(day,k,sortSettings).length>=(page ? 1 : 2)))return null;
  return next;
}

const _weatherChartResetters=new WeakMap();

function weatherResetChartStage(svg){
  if(!svg)return;
  const reset=_weatherChartResetters.get(svg);
  if(reset){reset();return;}
  svg.classList.remove('is-scrubbing','is-swiping');
  const stage=svg.querySelector('.weather-chart-stage') || svg;
  try{stage.getAnimations?.().forEach(anim=>anim.cancel());}catch{ /* unsupported */ }
  stage.style.transition='';
  stage.style.transform='';
  stage.style.opacity='';
}

function weatherChartDayStep(direction,page){
  const next=weatherChartDayTarget(direction,page);
  if(!next)return;
  const selector=page ? '#weather-overlay-host svg.weather-overlay-chart' : '#weather-metric-content svg.weather-metric-chart';
  const prevChart=document.querySelector(selector);
  const prevTop=prevChart ? prevChart.getBoundingClientRect().top : null;
  const panel=prevChart?.closest('.context-sheet') || null;
  if(prevChart)weatherResetChartStage(prevChart);
  switchWeatherContextDay(next);
  const chart=document.querySelector(selector);
  if(!chart)return;
  weatherResetChartStage(chart);
  if(panel && prevTop!=null){
    const delta=chart.getBoundingClientRect().top-prevTop;
    if(Math.abs(delta)>0.5)panel.scrollTop=Math.max(0,panel.scrollTop+delta);
  }
  chart.focus({preventScroll:true});
  const rect=chart.getBoundingClientRect();
  const head=chart.closest('.context-sheet')?.querySelector('.context-sheet-head');
  const headBottom=head?.getBoundingClientRect().bottom || 0;
  // Only adjust scroll if the chart is actually clipped off-screen (e.g. keyboard navigation).
  if(rect.bottom<headBottom+24 || rect.top>window.innerHeight-24){
    chart.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    const stage=chart.querySelector('.weather-chart-stage') || chart;
    stage.animate?.([
      {opacity:.72,transform:`translateX(${direction*16}px)`},
      {opacity:1,transform:'translateX(0px)'}
    ],{duration:190,easing:'cubic-bezier(.22,1,.36,1)'});
  }
}

function weatherBindChart(meta,svg,readout,page){
  if(!meta || !svg || !readout)return;
  const {geom,xs,ts,metricKey}=meta;
  const last=xs.length-1;
  const line=svg.querySelector('.scrubline');
  const halo=svg.querySelector('.scrubhalo');
  const main=svg.querySelector('.scrubdot:not(.overlay):not(.secondary)');
  const secondary=svg.querySelector('.scrubdot.secondary');
  const yAt=meta.yAt || (v=>geom.bottom-((v-geom.yMin)/(geom.yMax-geom.yMin))*(geom.bottom-geom.top));
  const overlays=meta.overlays.map(series=>({...series,dot:svg.querySelector(`.scrubdot.overlay.series-${series.key}`)}));
  const bar=metricKey==='precip';
  const end=bar ? geom.W-geom.right : xs[last];
  const reducedMotion=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const show=x=>{
    x=Math.max(xs[0],Math.min(end,x));
    let i=0;
    while(i<last && xs[i+1]<=x)i++;
    const nextX=xs[i+1] ?? end;
    const t=nextX>xs[i] ? (x-xs[i])/(nextX-xs[i]) : 0;
    const step=(ts[i+1] ?? geom.domainEnd)-ts[i];
    const minute=Math.round(t*step/60000);
    const time=Math.min(ts[i]+minute*60000,bar ? geom.domainEnd-60000 : ts[last]);
    meta.idx=i;
    const sample=(values,key)=>{
      // Rain and snow are hourly buckets, never fractions of a total.
      if(key==='precip'){
        if(time===ts[i+1])return values[i+1];
        return time<ts[i]+3600000 ? values[i] : NaN;
      }
      if(!t || i===last)return values[i];
      if(step>3600000 || !Number.isFinite(values[i]) || !Number.isFinite(values[i+1]))return NaN;
      const [a,b]=weatherCurveControls(values,i);
      const u=1-t;
      return u*u*u*values[i]+3*u*u*t*a+3*u*t*t*b+t*t*t*values[i+1];
    };
    const move=(dot,value,y)=>{
      if(!dot)return;
      dot.style.display=Number.isFinite(value) ? '' : 'none';
      if(!Number.isFinite(value))return;
      dot.setAttribute('cx',x);
      dot.setAttribute('cy',y(value));
    };
    line.setAttribute('x1',x);
    line.setAttribute('x2',x);
    const value=sample(meta.primary,metricKey);
    const second=sample(meta.secondary,metricKey);
    move(main,value,yAt);
    move(halo,value,yAt);
    if(metricKey==='temp' || metricKey==='wind')move(secondary,second,yAt);
    const label=(key,v)=>{
      const text=weatherOverlayValueLabel(key,v);
      if(!text)return '';
      const name=key==='uv' || (!page && key===metricKey && key==='precip') ? '' : WEATHER_OVERLAY_SHORT[key]+' ';
      const cls=page || key!==metricKey ? `overlay-readout series-${key}` : '';
      return `<span class="${cls}">${escapeHtml(name+text)}</span>`;
    };
    const extra=page ? '' : weatherMetricExtra(meta,time,second,meta.snow?.[time===ts[i+1] ? i+1 : i]);
    let html=`<b>${meta.hourFull.format(time)}</b>`+(label(metricKey,value) || '<span>No data</span>');
    if(extra)html+=`<span class="dim">${escapeHtml(extra)}</span>`;
    for(const series of overlays){
      const v=sample(series.values,series.key);
      move(series.dot,v,series.yAt);
      html+=label(series.key,v);
    }
    const estimated=time!==ts[i] && time!==ts[i+1] && Number.isFinite(value);
    html+=`<span class="dim weather-precision"${estimated || bar ? '' : ' aria-hidden="true"'}>${bar ? 'hourly' : 'est.'}</span>`;
    if(html!==lastHtml){
      readout.innerHTML=html;
      lastHtml=html;
      svg.setAttribute('aria-valuetext',Array.from(readout.querySelectorAll(':scope > :not([aria-hidden])'),el=>el.textContent).join(', '));
      svg.setAttribute('aria-valuenow',Math.round((time-ts[0])/60000));
    }
  };
  const HOLD_MS=180;
  const MOVE_SLOP=10;
  const SWIPE_COMMIT_PX=42;
  const SWIPE_FLICK_PX=26;
  const SWIPE_FLICK_VEL=0.32;
  let lastHtml='',gesture=null;
  svg.tabIndex=0;
  svg.setAttribute('role','slider');
  svg.setAttribute('aria-valuemin','0');
  svg.setAttribute('aria-valuemax',Math.round(((bar ? geom.domainEnd-60000 : ts[last])-ts[0])/60000));
  svg.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight PageUp PageDown Home End');
  show(xs[meta.idx0]);
  const svgXFrom=e=>{
    const matrix=svg.getScreenCTM();
    return matrix?.a ? (e.clientX-matrix.e)/matrix.a : null;
  };
  const inspect=e=>{
    const x=svgXFrom(e);
    if(x!=null)show(x);
  };
  const stage=svg.querySelector('.weather-chart-stage') || svg;
  const cancelStageAnimations=()=>{
    try{stage.getAnimations?.().forEach(anim=>anim.cancel());}catch{ /* unsupported */ }
  };
  const clearVisualSwipe=animate=>{
    svg.classList.remove('is-swiping');
    const prevTransform=stage.style.transform;
    const prevOpacity=stage.style.opacity;
    stage.style.transition='';
    stage.style.transform='';
    stage.style.opacity='';
    cancelStageAnimations();
    if(animate && !reducedMotion() && (prevTransform || prevOpacity)){
      stage.animate?.([
        {transform:prevTransform || 'translateX(0px)',opacity:prevOpacity ? Number(prevOpacity) : 1},
        {transform:'translateX(0px)',opacity:1}
      ],{duration:160,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
  };
  const scrollHost=svg.closest('.sheet') || document.scrollingElement;
  let scrollLocked=false;
  const preventTouchScroll=e=>{
    if(!gesture || gesture.mode==='scroll')return;
    if(gesture.mode==='scrub' || gesture.mode==='swipe'){
      if(e.cancelable)e.preventDefault();
      return;
    }
    if(gesture.mode==='pending' && e.touches?.length===1){
      const t=e.touches[0];
      const dx=t.clientX-gesture.x,dy=t.clientY-gesture.y;
      if(Math.hypot(dx,dy)>=6 && Math.abs(dx)>=Math.abs(dy)*1.15){
        if(e.cancelable)e.preventDefault();
      }
    }
  };
  const lockVerticalScroll=()=>{
    if(!gesture || (gesture.mode!=='scrub' && gesture.mode!=='swipe'))return;
    if(scrollHost && Number.isFinite(gesture.scrollTop) && scrollHost.scrollTop!==gesture.scrollTop){
      scrollHost.scrollTop=gesture.scrollTop;
    }
  };
  const engageScrollLock=()=>{
    if(scrollLocked || !scrollHost)return;
    scrollLocked=true;
    scrollHost.addEventListener('scroll',lockVerticalScroll,{passive:true});
  };
  const releaseScrollLock=()=>{
    if(!scrollLocked || !scrollHost)return;
    scrollLocked=false;
    scrollHost.removeEventListener('scroll',lockVerticalScroll);
  };
  let windowBound=false;
  const detachWindowFallback=()=>{
    if(!windowBound)return;
    windowBound=false;
    window.removeEventListener('pointerup',onPointerUp);
    window.removeEventListener('pointercancel',onCancel);
  };
  const attachWindowFallback=()=>{
    if(windowBound)return;
    windowBound=true;
    window.addEventListener('pointerup',onPointerUp);
    window.addEventListener('pointercancel',onCancel);
  };
  svg.addEventListener('touchmove',preventTouchScroll,{passive:false});
  const endGesture=(g,animateReset)=>{
    if(g)clearTimeout(g.holdTimer);
    detachWindowFallback();
    releaseScrollLock();
    svg.classList.remove('is-scrubbing');
    clearVisualSwipe(animateReset);
  };
  _weatherChartResetters.set(svg,()=>{
    const g=gesture;
    gesture=null;
    endGesture(g,false);
  });
  svg.addEventListener('pointerdown',e=>{
    if(gesture || e.button>0)return;
    cancelStageAnimations();
    const isTouch=e.pointerType==='touch';
    const g={
      id:e.pointerId,pointerType:e.pointerType,x:e.clientX,y:e.clientY,
      svgX:svgXFrom(e),start:e.timeStamp,mode:isTouch ? 'pending' : 'scrub',
      scrollTop:scrollHost ? scrollHost.scrollTop : 0,
      maxAbsDx:0,pulledBack:false,lastEvent:e,holdTimer:0
    };
    gesture=g;
    attachWindowFallback();
    try{svg.setPointerCapture(e.pointerId);}catch{ /* synthetic pointer */ }
    if(!isTouch){
      svg.classList.add('is-scrubbing');
      engageScrollLock();
      if(g.svgX!=null)show(g.svgX);
      return;
    }
    g.holdTimer=setTimeout(()=>{
      if(gesture!==g || g.mode!=='pending')return;
      g.mode='scrub';
      g.scrollTop=scrollHost ? scrollHost.scrollTop : 0;
      svg.classList.add('is-scrubbing');
      engageScrollLock();
      try{navigator.vibrate?.(8);}catch{ /* unsupported */ }
      if(g.svgX!=null)show(g.svgX);
      else inspect(g.lastEvent);
    },HOLD_MS);
  });
  svg.addEventListener('pointermove',e=>{
    if(!gesture){
      if(e.pointerType==='mouse')inspect(e);
      return;
    }
    if(gesture.id!==e.pointerId)return;
    gesture.lastEvent=e;
    if(gesture.mode==='scrub'){
      inspect(e);
      return;
    }
    if(gesture.mode==='scroll')return;
    const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
    if(gesture.mode==='pending'){
      const sx=svgXFrom(e);
      if(sx!=null)gesture.svgX=sx;
      if(Math.hypot(dx,dy)<MOVE_SLOP)return;
      clearTimeout(gesture.holdTimer);
      if(Math.abs(dx)>=Math.abs(dy)*1.35){
        gesture.mode='swipe';
        gesture.scrollTop=scrollHost ? scrollHost.scrollTop : 0;
        svg.classList.add('is-swiping');
        engageScrollLock();
        cancelStageAnimations();
        stage.style.transition='none';
      }else{
        gesture.mode='scroll';
        try{svg.releasePointerCapture(e.pointerId);}catch{ /* synthetic pointer */ }
        return;
      }
    }
    if(gesture.mode==='swipe'){
      const absDx=Math.abs(dx);
      if(absDx>=gesture.maxAbsDx){
        gesture.maxAbsDx=absDx;
        gesture.pulledBack=false;
      }else if(gesture.maxAbsDx>24 && absDx<gesture.maxAbsDx-20){
        gesture.pulledBack=true;
      }
      if(!reducedMotion()){
        const dir=dx<0 ? 1 : -1;
        const canMove=Boolean(weatherChartDayTarget(dir,page));
        const visualDx=canMove ? Math.max(-56,Math.min(56,dx*0.38)) : Math.max(-18,Math.min(18,dx*0.16));
        stage.style.transform=`translateX(${visualDx.toFixed(1)}px)`;
        stage.style.opacity=canMove ? String(Math.max(0.76,1-Math.abs(visualDx)/280)) : '1';
      }
    }
  });
  function onPointerUp(e){
    if(gesture?.id!==e.pointerId)return;
    const g=gesture;
    gesture=null;
    if(g.mode==='pending'){
      endGesture(g,false);
      inspect(e);
      return;
    }
    if(g.mode==='scrub'){
      endGesture(g,false);
      inspect(e);
      return;
    }
    if(g.mode==='swipe'){
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      const elapsed=Math.max(1,e.timeStamp-g.start);
      const vel=Math.abs(dx)/elapsed;
      const dir=dx<0 ? 1 : -1;
      const committed=!g.pulledBack
        && Math.abs(dx)>=Math.abs(dy)
        && (Math.abs(dx)>=SWIPE_COMMIT_PX || (Math.abs(dx)>=SWIPE_FLICK_PX && vel>=SWIPE_FLICK_VEL))
        && Boolean(weatherChartDayTarget(dir,page));
      if(committed){
        endGesture(g,false);
        weatherChartDayStep(dir,page);
      }else{
        endGesture(g,true);
      }
      return;
    }
    endGesture(g,false);
  }
  function onCancel(e){
    if(gesture?.id!==e.pointerId)return;
    const g=gesture;
    gesture=null;
    endGesture(g,true);
  }
  svg.addEventListener('pointerup',onPointerUp);
  svg.addEventListener('pointercancel',onCancel);
  svg.addEventListener('lostpointercapture',onCancel);
  svg.addEventListener('keydown',e=>{
    const key=e.key;
    if(!['ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(key))return;
    e.preventDefault();
    if(key==='PageUp' || key==='PageDown')return weatherChartDayStep(key==='PageDown' ? 1 : -1,page);
    const index=key==='Home' ? 0 : key==='End' ? last : meta.idx+(key==='ArrowLeft' ? -1 : 1);
    show(xs[Math.max(0,Math.min(last,index))]);
  });
}

// A few glanceable facts instead of a full table: the extremes (with their
// hour) and per-metric totals, formatted like the summary card above.
function weatherMetricStatsHtml(metricKey,rows,summary){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const {formatCompactClock}=weatherTimeFormatters(summary.timezone);
  const pick=field=>rows.map(row=>({ts:Number(row.ts),v:Number(row[field])}))
    .filter(p=>Number.isFinite(p.v)).sort((a,b)=>a.ts-b.ts);
  const primary=pick(detail.primary);
  if(!primary.length)return '';
  const chip=(label,value)=>`<div class="weather-metric-stat"><small>${escapeHtml(label)}</small><b>${escapeHtml(value)}</b></div>`;
  const at=p=>` · ${formatCompactClock(p.ts)}`;
  const peakOf=list=>list.reduce((a,p)=>p.v>a.v?p:a);
  const lowOf=list=>list.reduce((a,p)=>p.v<a.v?p:a);
  let chips='';
  if(metricKey==='temp'){
    const low=lowOf(primary),high=peakOf(primary);
    chips=chip('coolest',`${weatherTempDisplay(low.v)}°${at(low)}`)+chip('warmest',`${weatherTempDisplay(high.v)}°${at(high)}`);
  }else if(metricKey==='precip'){
    const chance=peakOf(primary);
    const total=pick(detail.secondary).reduce((sum,p)=>sum+p.v,0);
    chips=chip('chance up to',`${Math.round(chance.v)}%`)+chip('total',`${Math.round(weatherPrecipConverted(total)*10)/10} ${weatherPrecipUnitLabel()}`);
    const snowTotal=pick(detail.snow).reduce((sum,p)=>sum+p.v,0);
    if(snowTotal>0)chips+=chip('snow',`${Math.round(weatherSnowConverted(snowTotal)*10)/10} ${weatherSnowUnitLabel()}`);
  }else if(metricKey==='wind'){
    const peak=peakOf(primary);
    const gusts=pick(detail.secondary);
    chips=chip('wind up to',`${Math.round(weatherWindConverted(peak.v))} ${weatherWindUnitLabel()}${at(peak)}`);
    if(gusts.length)chips+=chip('gusts up to',`${Math.round(weatherWindConverted(peakOf(gusts).v))} ${weatherWindUnitLabel()}`);
  }else{
    const peak=peakOf(primary);
    chips=chip('peak',`${Math.round(peak.v)}${at(peak)}`);
    const sun=weatherSunTimesFor(summary);
    if(sun){
      const mins=Math.max(0,Math.round((sun.sunset-sun.sunrise)/60000));
      chips+=chip('daylight',`${Math.floor(mins/60)}h ${String(mins%60).padStart(2,'0')}m`);
    }
  }
  return `<div class="weather-metric-stats">${chips}</div>`;
}

function plannerShiftDateKey(key,days){
  const d=new Date(`${key}T12:00:00`);
  if(!Number.isFinite(d.getTime()) || typeof dateKey!=='function')return key;
  // Calendar days can be 23 or 25 hours when the local clocks change.
  d.setDate(d.getDate()+days);
  return dateKey(d.getTime());
}

function plannerDaySwitchChipCopy(key){
  const d=new Date(`${key}T12:00:00`);
  const today=typeof todayIso==='function' ? todayIso() : '';
  const tomorrow=today ? plannerShiftDateKey(today,1) : '';
  const weekday=key===today ? 'today' : (key===tomorrow ? 'tmrw'
    : (typeof weekdayShort==='function' ? weekdayShort(d.getDay()) : d.toLocaleDateString(undefined,{weekday:'short'})));
  return {weekday,date:String(d.getDate())};
}

// Weather is the seven-day forecast starting today, so those chips fill the
// row. Open hours starts at today — past days are not offered — and runs two
// weeks ahead, further if the day you opened is later than that.
function plannerDaySwitchKeys(dayKey,fact){
  const today=typeof dateKey==='function' ? dateKey(Date.now()) : dayKey;
  if(fact==='weather'){
    return Array.from({length:7},(_,i)=>plannerShiftDateKey(today,i));
  }
  const horizon=plannerShiftDateKey(today,13);
  const end=dayKey>horizon ? dayKey : horizon;
  const keys=[];
  for(let key=today,guard=0;guard<90;guard+=1){
    keys.push(key);
    if(key>=end)break;
    const next=plannerShiftDateKey(key,1);
    if(!next || next===key)break;
    key=next;
  }
  while(keys.length<7){
    const next=plannerShiftDateKey(keys[keys.length-1],1);
    if(!next || next===keys[keys.length-1])break;
    keys.push(next);
  }
  return keys;
}

function plannerDaySwitchWeatherFact(key,day,settings,data){
  if(typeof weatherDayPresentation!=='function')return null;
  const presentation=weatherDayPresentation(key,day||null,settings,data);
  if(!presentation)return null;
  const summary=presentation.summary;
  const temp=presentation.showTemperature ? weatherTemperatureRange(summary) : '';
  const tone=summary?.condition?.tone || presentation.tone || presentation.status || '';
  const wet=tone==='rain' || tone==='ice' || tone==='snow' || tone==='storm';
  const chance=!temp && wet && summary?.precipitationChance!=null ? `${Math.round(summary.precipitationChance)}%` : '';
  const extra=temp || chance;
  const unit=temp && typeof weatherTempUnitWord==='function' ? weatherTempUnitWord() : '';
  const detail=[
    presentation.label || '',
    temp ? `feels like ${temp}${unit ? ` ${unit}` : ''}` : '',
    summary?.precipitationChance==null ? '' : `${Math.round(summary.precipitationChance)}% precipitation`
  ].filter(Boolean).join(', ');
  const glyph=presentation.glyph || summary?.condition?.glyph || weatherStatusGlyph(presentation.status);
  return {
    detail,
    html:`<span class="free-day-wx${tone?` weather-tone-${escapeHtml(tone)}`:''}">${weatherGlyphSpanHtml(glyph)}${extra?`<small>${escapeHtml(extra)}</small>`:''}</span>`
  };
}

function plannerDaySwitchOpenFact(day,settings){
  if(!day || typeof computeDayFreeGaps!=='function')return null;
  const info=computeDayFreeGaps(day,settings);
  if(info.windowStart==null)return null;
  const minutes=Math.max(0,Math.round(Number(info.totalFreeMinutes)||0));
  const label=typeof formatOpenHours==='function'
    ? formatOpenHours(minutes)
    : (typeof formatFreeDuration==='function' ? formatFreeDuration(minutes) : (minutes<60 ? `${minutes}m` : `${Math.round(minutes/60)}h`));
  const tone=minutes>=120 ? 'open' : minutes<=30 ? 'tight' : 'mid';
  return {
    detail:`${label} open`,
    html:`<small class="free-day-open tone-${tone}">${escapeHtml(label)}</small>`
  };
}

function plannerDaySwitchHtml(dayKey,attrName,ariaLabel,fact){
  if(!dayKey || typeof dateKey!=='function' || typeof dayStart!=='function')return '';
  const selectedBase=dayStart(new Date(`${dayKey}T12:00:00`).getTime());
  if(!Number.isFinite(selectedBase))return '';
  const today=dateKey(Date.now());
  const showWeather=fact==='weather';
  const showOpen=fact==='open';
  const keys=plannerDaySwitchKeys(dayKey,fact);
  const settings=(typeof sortSettings!=='undefined' && sortSettings) || (typeof loadSortSettings==='function' ? loadSortSettings() : {});
  let data=[];
  if(showWeather || showOpen){
    try{data=typeof loadReadonly==='function' ? loadReadonly() : load();}catch(_){}
  }
  const plans=(showWeather || showOpen) && typeof overviewDaysForKeys==='function'
    ? overviewDaysForKeys(keys,data) : new Map();
  const attr=attrName || 'data-day';
  const chips=keys.map(key=>{
    const on=key===dayKey;
    const copy=plannerDaySwitchChipCopy(key);
    const day=plans.get(key) || null;
    const weather=showWeather ? plannerDaySwitchWeatherFact(key,day,settings,data) : null;
    const open=showOpen ? plannerDaySwitchOpenFact(day,settings) : null;
    const described=[`${copy.weekday} ${copy.date}`,weather?.detail || '',open?.detail || ''].filter(Boolean).join(', ');
    const facts=[weather?.html || '',open?.html || ''].filter(Boolean).join('');
    return `<button type="button" class="free-day-chip${on?' on':''}${facts?' has-facts':''}" ${attr}="${escapeHtml(key)}"${key===today?' data-switch-today="1"':''} aria-pressed="${on?'true':'false'}"${on?' aria-current="date"':''} aria-label="${escapeHtml(described)}"><span class="free-day-name">${escapeHtml(copy.weekday)}</span><b>${escapeHtml(copy.date)}</b>${facts}</button>`;
  }).join('');
  return `<div class="free-day-switch${showWeather?' is-fixed':''}" aria-label="${escapeHtml(ariaLabel || 'choose another day')}">
    <div class="free-day-chips" role="group">${chips}</div>
  </div>`;
}

// Seven chips fill the scroller. When the chosen day is inside the planning
// week, that week stays pinned to the left so tapping within it does not
// slide the row. Otherwise the chosen day leads, unless it sits in the last
// seven, which stay together.
function plannerDaySwitchReveal(root){
  const scroller=root?.classList?.contains('free-day-chips')
    ? root
    : root?.querySelector?.('.free-day-chips');
  if(!scroller)return;
  let tries=0;
  const align=()=>{
    if(!scroller.isConnected)return;
    if(!scroller.clientWidth){
      if(tries++<4)requestAnimationFrame(align);
      return;
    }
    const chips=[...scroller.querySelectorAll('.free-day-chip')];
    if(!chips.length)return;
    const selected=chips.find(chip=>chip.classList.contains('on')) || chips[0];
    const today=chips.find(chip=>chip.dataset.switchToday==='1');
    const todayIdx=today ? chips.indexOf(today) : -1;
    const selectedIdx=Math.max(0,chips.indexOf(selected));
    let anchor=selected;
    if(today && selectedIdx>=todayIdx && selectedIdx<todayIdx+7)anchor=today;
    else if(selectedIdx>chips.length-7)anchor=chips[Math.max(0,chips.length-7)];
    scroller.scrollLeft=Math.max(0,anchor.offsetLeft);
  };
  align();
}

// Update an already-mounted day switcher in place so switching days never
// destroys the strip or teleports scrollLeft back to 0. If the selected chip
// is already visible inside the scroller, keep the strip completely still.
function plannerDaySwitchSync(existingSwitch,dayKey,attrName,freshHtml){
  if(!existingSwitch || !freshHtml)return false;
  const tpl=document.createElement('template');
  tpl.innerHTML=freshHtml.trim();
  const nextSwitch=tpl.content.firstElementChild;
  if(!nextSwitch)return false;
  const curChips=[...existingSwitch.querySelectorAll(`[${attrName}]`)];
  const nextChips=[...nextSwitch.querySelectorAll(`[${attrName}]`)];
  if(!curChips.length || curChips.length!==nextChips.length)return false;
  for(let i=0;i<curChips.length;i++){
    if(curChips[i].getAttribute(attrName)!==nextChips[i].getAttribute(attrName))return false;
  }
  let selectedEl=null;
  for(let i=0;i<curChips.length;i++){
    const cur=curChips[i],next=nextChips[i];
    const on=next.classList.contains('on');
    cur.className=next.className;
    cur.setAttribute('aria-pressed',on ? 'true' : 'false');
    if(on){
      cur.setAttribute('aria-current','date');
      selectedEl=cur;
    }else{
      cur.removeAttribute('aria-current');
    }
    const label=next.getAttribute('aria-label');
    if(label!=null && cur.getAttribute('aria-label')!==label)cur.setAttribute('aria-label',label);
    if(cur.innerHTML!==next.innerHTML)cur.innerHTML=next.innerHTML;
  }
  const scroller=existingSwitch.querySelector('.free-day-chips');
  if(selectedEl && scroller && scroller.scrollWidth>scroller.clientWidth+1){
    const viewLeft=scroller.scrollLeft;
    const viewRight=viewLeft+scroller.clientWidth;
    const chipLeft=selectedEl.offsetLeft;
    const chipRight=chipLeft+selectedEl.offsetWidth;
    if(chipLeft<viewLeft || chipRight>viewRight){
      const target=chipLeft<viewLeft ? chipLeft : Math.max(0,chipRight-scroller.clientWidth);
      const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      scroller.scrollTo?.({left:target,behavior:reduced ? 'instant' : 'smooth'});
    }
  }
  return true;
}

function weatherDayContextFor(dayBase){
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return null;
  if(typeof freeTimeDayForKey==='function' && typeof dateKey==='function'){
    const day=freeTimeDayForKey(dateKey(ts));
    if(day)return day;
  }
  return null;
}

function weatherOverlayChartHtml(opts){
  const keys=weatherNormalizeOverlayKeys(opts.keys,opts.available);
  const rowsByKey=opts.rowsByKey || {};
  const domainStart=Number(opts.domainStart),domainEnd=Number(opts.domainEnd);
  if(!keys.length || !(domainEnd>domainStart))return '';
  const mode=opts.mode || 'page';
  const compact=mode==='free';
  const W=compact ? 320 : 340;
  const H=compact ? 64 : 140;
  const left=compact ? 0 : 8;
  const right=compact ? 0 : 8;
  const top=compact ? 5 : 18;
  const bottom=compact ? 48 : 118;
  const idPrefix=opts.idPrefix || (compact ? 'free-weather' : 'weather-page');
  const settings=opts.settings || (typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings());
  const series=keys.map(key=>{
    const points=weatherOverlaySeriesPoints(key,rowsByKey[key],domainStart,domainEnd);
    const weekRange=points.length ? weatherWeekMetricRange(key,settings) : null;
    return {key,points,domain:points.length ? weatherMetricVisualDomain(key,points.map(point=>point.v),weekRange) : null};
  }).filter(item=>item.points.length);
  if(!series.length)return '';
  const x=ts=>left+Math.max(0,Math.min(1,(ts-domainStart)/(domainEnd-domainStart)))*(W-left-right);
  const yFor=(item,value)=>bottom-(value-item.domain.min)/(item.domain.max-item.domain.min)*(bottom-top);
  const single=series.length===1;
  const defs=series.map(item=>{
    if(!(single || item.key==='precip'))return '';
    return `<linearGradient id="${idPrefix}-gradient-${escapeHtml(item.key)}" gradientUnits="userSpaceOnUse" x1="0" y1="${bottom}" x2="0" y2="${top}">${weatherMetricGradientStopsHtml(item.key,item.domain.min,item.domain.max)}</linearGradient>`;
  }).join('');
  let marks='';
  for(const item of series){
    const y=value=>yFor(item,value);
    if(item.key==='precip'){
      const hourWidth=(W-left-right)/Math.max(1,(domainEnd-domainStart)/3600000);
      marks+=item.points.map(point=>{
        const start=Math.max(domainStart,point.ts),end=Math.min(domainEnd,point.ts+3600000);
        const bx=x(start),bw=Math.max(2,Math.min(hourWidth*.78,x(end)-bx));
        const by=y(point.v),tone=weatherMetricTone(item.key,point.v);
        const cls=single ? `free-weather-bar tone-${tone}` : 'overlay-bar series-precip';
        return `<rect class="${cls}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1,bottom-by).toFixed(1)}" rx="2"/>`;
      }).join('');
      continue;
    }
    const points=item.points.map(point=>[x(Math.max(domainStart,Math.min(domainEnd,point.ts+(compact ? 1800000 : 0)))),y(point.v)]);
    if(points.length===1){
      const tone=weatherMetricTone(item.key,item.points[0].v);
      const cls=single ? `free-weather-dot tone-${tone}` : `overlay-dot series-${item.key}`;
      marks+=`<circle class="${cls}" cx="${points[0][0].toFixed(1)}" cy="${points[0][1].toFixed(1)}" r="3"/>`;
      continue;
    }
    const path=weatherSmoothPath(points);
    if(single){
      const gid=`${idPrefix}-gradient-${item.key}`;
      const area=`${path}L${points[points.length-1][0].toFixed(1)} ${bottom}L${points[0][0].toFixed(1)} ${bottom}Z`;
      marks+=`<path class="free-weather-area" d="${area}" fill="url(#${gid})"/><path class="free-weather-line-halo" d="${path}"/><path class="free-weather-line" d="${path}" stroke="url(#${gid})"/>`;
    }else{
      marks+=`<path class="overlay-line series-${escapeHtml(item.key)}" d="${path}"/>`;
    }
  }
  let busy='';
  if(compact && Array.isArray(opts.busy)){
    busy=opts.busy.map(block=>{
      const start=Math.max(domainStart,block.start),end=Math.min(domainEnd,block.end);
      if(end<=start)return '';
      return `<rect class="free-weather-busy" x="${x(start).toFixed(1)}" y="${top}" width="${Math.max(1,x(end)-x(start)).toFixed(1)}" height="${bottom-top}"/>`;
    }).join('');
  }
  const selection=opts.selection;
  let selectionBack='',selectionFront='';
  if(compact && selection && selection.end>selection.start){
    const start=Math.max(domainStart,selection.start),end=Math.min(domainEnd,selection.end);
    if(end>start){
      const sx=x(start),ex=x(end),width=Math.max(1,ex-sx);
      selectionBack=`<rect class="free-weather-selection-band" x="${sx.toFixed(1)}" y="${top}" width="${width.toFixed(1)}" height="${bottom-top}" rx="2"/>`;
      selectionFront=`${sx>left?`<rect class="free-weather-selection-shade" x="${left}" y="${top}" width="${(sx-left).toFixed(1)}" height="${bottom-top}"/>`:''}${ex<W-right?`<rect class="free-weather-selection-shade" x="${ex.toFixed(1)}" y="${top}" width="${(W-right-ex).toFixed(1)}" height="${bottom-top}"/>`:''}<line class="free-weather-selection-edge" x1="${sx.toFixed(1)}" y1="${top}" x2="${sx.toFixed(1)}" y2="${bottom}"/><line class="free-weather-selection-edge" x1="${ex.toFixed(1)}" y1="${top}" x2="${ex.toFixed(1)}" y2="${bottom}"/>`;
    }
  }
  let axis='',grid='';
  const timeFmt=compact ? null : weatherTimeFormatters(opts.summary?.timezone,settings);
  if(compact){
    const startLabel=typeof freeDayClockLabel==='function' ? freeDayClockLabel(domainStart) : '';
    const endLabel=typeof freeDayClockLabel==='function' ? freeDayClockLabel(domainEnd) : '';
    axis=`<line class="free-weather-baseline" x1="${left}" y1="${bottom}" x2="${W-right}" y2="${bottom}"/>`
      +`<text class="free-weather-time" x="${left}" y="${H-3}" text-anchor="start">${escapeHtml(startLabel)}</text>`
      +`<text class="free-weather-time" x="${W-right}" y="${H-3}" text-anchor="end">${escapeHtml(endLabel)}</text>`;
  }else{
    const summary=opts.summary;
    const ticks=series[0].points;
    const hourIdxs=weatherAxisTickIndices(ticks,x,timeFmt.hourOf);
    grid=hourIdxs.map(index=>{
      const gx=x(ticks[index].ts).toFixed(1);
      return `<line class="axis-grid" x1="${gx}" y1="${top}" x2="${gx}" y2="${bottom}"/>`;
    }).join('')+`<line class="axis-baseline" x1="${left}" y1="${bottom}" x2="${W-right}" y2="${bottom}"/>`;
    axis=hourIdxs.map(index=>{
      const px=x(ticks[index].ts);
      const anchor=px<28?'start':px>W-28?'end':'middle';
      return `<text class="hour" x="${px.toFixed(1)}" y="${H-6}" text-anchor="${anchor}">${escapeHtml(timeFmt.formatAxisHour(ticks[index].ts))}</text>`;
    }).join('');
    if(summary && weatherRequestedDayKey(Date.now())===summary.key){
      const t=(Date.now()-domainStart)/Math.max(1,domainEnd-domainStart);
      if(t>=0 && t<=1){
        const nx=left+t*(W-left-right);
        axis+=`<line class="nowline" x1="${nx.toFixed(1)}" y1="${top-4}" x2="${nx.toFixed(1)}" y2="${bottom}"/><text class="now" x="${nx.toFixed(1)}" y="${top-8}" text-anchor="${nx>W-40?'end':'middle'}">now</text>`;
      }
    }
  }
  let scrub='';
  if(!compact){
    const primary=series.find(item=>item.key!=='precip') || series[0];
    const tsList=primary.points.map(point=>point.ts);
    const xs=tsList.map(x);
    const hourFull=timeFmt.hourFull;
    let idx0=primary.points.reduce((best,point,index)=>point.v>primary.points[best].v?index:best,0);
    if(opts.summary && weatherRequestedDayKey(Date.now())===opts.summary.key){
      const now=Date.now();
      if(now>=domainStart && now<=domainEnd){
        idx0=tsList.reduce((best,ts,index)=>Math.abs(ts-now)<Math.abs(tsList[best]-now)?index:best,0);
      }
    }
    const overlays=series.map(item=>({
      key:item.key,
      values:tsList.map(ts=>{
        const hit=item.points.find(point=>point.ts===ts);
        return hit ? hit.v : NaN;
      }),
      yAt:value=>yFor(item,value),
      domain:item.domain
    }));
    _weatherPageChartMeta={
      metricKey:primary.key,ts:tsList,xs,
      hourFull,
      primary:overlays.find(item=>item.key===primary.key)?.values || primary.points.map(point=>point.v),
      secondary:primary.points.map(()=>NaN),snow:null,
      geom:{W,H,top,bottom,left,right,yMin:primary.domain.min,yMax:primary.domain.max,domainStart,domainEnd},idx0,idx:idx0,sun:null,
      yAt:value=>yFor(primary,value),
      overlays:overlays.filter(item=>item.key!==primary.key)
    };
    const y0=yFor(primary,primary.points[idx0].v);
    const extraDots=overlays.filter(item=>item.key!==primary.key)
      .map(item=>`<circle class="scrubdot overlay series-${escapeHtml(item.key)}" r="3" style="display:none"/>`).join('');
    scrub=`<g class="scrub"><line class="scrubline" x1="${xs[idx0].toFixed(1)}" y1="${top-4}" x2="${xs[idx0].toFixed(1)}" y2="${bottom}"/>`
      +`<circle class="scrubhalo" cx="${xs[idx0].toFixed(1)}" cy="${y0.toFixed(1)}" r="9"/>`
      +`<circle class="scrubdot" cx="${xs[idx0].toFixed(1)}" cy="${y0.toFixed(1)}" r="3.6"/>`
      +extraDots
      +`</g>`;
  }else{
    _weatherPageChartMeta=null;
  }
  const names=series.map(item=>WEATHER_METRIC_DETAILS[item.key].label).join(', ');
  const ariaBusy=compact ? '; shaded spans are busy' : '';
  const selectionLabel=compact && selection && selection.end>selection.start && typeof freeDayClockLabel==='function'
    ? `${freeDayClockLabel(selection.start)}–${freeDayClockLabel(selection.end)}` : '';
  const ariaSelection=selectionLabel ? `; ${selectionLabel} is selected` : '';
  const svgClass=compact
    ? `free-weather-chart-svg${series.length>1?' is-overlay':''}`
    : `weather-overlay-chart${series.length>1?' is-overlay':''}`;
  const preserve=compact ? ' preserveAspectRatio="none"' : '';
  const metricClass=single ? ` metric-${escapeHtml(series[0].key)}` : '';
  return `<svg class="${svgClass}${metricClass}" viewBox="0 0 ${W} ${H}"${preserve} role="img" aria-label="${escapeHtml(`${names} by hour${ariaBusy}${ariaSelection}`)}"><defs>${defs}</defs><g class="weather-chart-stage">${grid}${busy}${selectionBack}${marks}${selectionFront}${axis}${scrub}</g></svg>`;
}

function weatherOverlayCaptionHtml(keys,rowsByKey,selection){
  const labels=keys.map(key=>{
    const detail=WEATHER_METRIC_DETAILS[key];
    const rows=rowsByKey[key] || [];
    const focus=selection && selection.end>selection.start
      ? rows.filter(row=>Number(row.ts)<selection.end && Number(row.ts)+3600000>selection.start)
      : rows;
    return {label:detail.label,summary:weatherFreeTimeMetricSummary(key,focus.length ? focus : rows)};
  }).filter(item=>item.summary);
  if(!labels.length)return '';
  const title=labels.map(item=>item.label).join(' · ');
  const summary=labels.map(item=>item.summary).join(' · ');
  const icons=keys.map(key=>`<i class="ti ${WEATHER_METRIC_DETAILS[key].icon}" aria-hidden="true"></i>`).join('');
  return `<figcaption><span>${icons}${escapeHtml(title)}</span><b>${escapeHtml(summary)}</b></figcaption>`;
}

function weatherContextSheetModel(dayBase,dayContext=null,focusHid=''){
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return null;
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const summary=weatherDisplayDaySummary(dayBase,settings);
  return {
    summary,
    dayBase:summary?.dayBase ?? ts,
    dayRows:summary && !summary.saved ? weatherDayRows(settings?._weatherContext,summary.dayBase) : [],
    items:summary && !summary.saved ? weatherGuidedItemsForDay(dayBase,dayContext,settings) : [],
    focusHid:String(focusHid || '')
  };
}

function weatherContextItemHtml(item,focusHid){
  const status=item.assessment.status || 'unknown';
  const start=new Date(Number(item.row.start)).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const end=new Date(Number(item.row.end)).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const focused=focusHid && item.h.hid===focusHid ? ' focused' : '';
  return `<div class="weather-context-item ${escapeHtml(status)}${focused}"${item.h.hid?` data-weather-context-hid="${escapeHtml(item.h.hid)}"`:''}>
    <span class="weather-context-item-icon"><i class="ti ${weatherConditionIcon(status)}" aria-hidden="true"></i></span>
    <div><b>${escapeHtml(item.h.name || 'item')}</b><small>${escapeHtml(`${start}–${end} · ${item.locationName} · ${item.assessment.profile?.name || 'weather guided'}`)}</small><p>${escapeHtml(item.assessment.summary || 'forecast guidance')}</p></div>
  </div>`;
}

// Heavy rain is encoded as two clouds in compact calendar summaries.
function weatherSingleGlyph(emoji){
  return emoji==='🌧️🌧️' ? '🌧️' : emoji || '☁️';
}

function forecastSceneHtml({tone,code,glyph}){
  const g=glyph || weatherCodePresentation(code).glyph;
  const sun = g==='clear' || g==='mostly-clear' || g==='partly-cloudy' || g==='sun-shower';
  const cloud = g!=='clear';
  const heavy = g==='heavy-rain' || g==='heavy-snow' || g==='storm' || g==='storm-hail';
  const rain = g==='drizzle' || g==='light-rain' || g==='sun-shower' || g==='rain' || g==='heavy-rain' || g==='mixed-precip' || g==='storm';
  const snow = g==='light-snow' || g==='snow' || g==='heavy-snow' || g==='mixed-precip';
  const hail = g==='storm-hail';
  const sunPos = g==='mostly-clear' ? {cx:76,cy:40,r:25,gr:36} : (g==='partly-cloudy' || g==='sun-shower' ? {cx:92,cy:34,r:20,gr:30} : {cx:83,cy:42,r:26,gr:36});
  return `<svg viewBox="0 0 140 104" aria-hidden="true">
    <path fill="currentColor" opacity=".1" d="M0 104Q55 51 140 52V104Z"/>
    <path fill="currentColor" opacity=".16" d="M30 104Q82 65 140 78V104Z"/>
    ${sun ? `<circle cx="${sunPos.cx}" cy="${sunPos.cy}" r="${sunPos.gr}" fill="#ffcd66" opacity=".28"/><circle cx="${sunPos.cx}" cy="${sunPos.cy}" r="${sunPos.r}" fill="#f9b840"/>` : ''}
    ${cloud ? `<g transform="translate(${g==='mostly-clear'?12:(sun?-10:0)} ${g==='mostly-clear'?18:(sun?12:0)}) scale(${g==='mostly-clear'?0.76:1})">
      <path fill="currentColor" opacity="${heavy?'.46':'.32'}" d="M58 49a14 14 0 1 1 3-28 22 22 0 0 1 41 5 12 12 0 1 1 4 23Z"/>
      <path fill="${heavy?'#e5edf6':'#fafcff'}" stroke="currentColor" stroke-opacity=".16" d="M37 64a15 15 0 0 1 0-30 22 22 0 0 1 42-2 17 17 0 1 1 7 32Z"/>
    </g>` : ''}
    ${rain ? (g==='heavy-rain'
      ? '<path stroke="currentColor" stroke-width="4" stroke-linecap="round" d="M34 70l-7 16m21-14-7 18m21-18-7 16m21-14-7 18"/>'
      : g==='drizzle'
        ? '<g fill="currentColor"><circle cx="44" cy="76" r="2.6"/><circle cx="62" cy="84" r="2.6"/><circle cx="80" cy="76" r="2.6"/></g>'
        : g==='mixed-precip'
          ? '<path stroke="currentColor" stroke-width="4" stroke-linecap="round" d="M40 72l-5 12m44-12-5 12"/>'
          : '<path stroke="currentColor" stroke-width="4" stroke-linecap="round" d="M42 72l-5 10m22-9-7 14m25-14-4 8"/>') : ''}
    ${snow ? (g==='heavy-snow'
      ? '<g fill="currentColor"><circle cx="38" cy="74" r="3.2"/><circle cx="58" cy="73" r="3.2"/><circle cx="78" cy="75" r="3.2"/><circle cx="48" cy="86" r="3.2"/><circle cx="68" cy="87" r="3.2"/><circle cx="88" cy="86" r="3.2"/></g>'
      : g==='mixed-precip'
        ? '<path stroke="currentColor" stroke-width="3.4" stroke-linecap="round" d="M61 72v14M55 75.5l12 7M67 75.5l-12 7"/>'
        : '<g fill="currentColor"><circle cx="45" cy="80" r="3"/><circle cx="68" cy="73" r="3"/><circle cx="87" cy="86" r="3"/></g>') : ''}
    ${tone==='storm' ? '<path fill="#f9b840" d="M63 52 46 77h13l-6 20 27-31H65l9-14Z"/>' : ''}
    ${hail ? '<g fill="currentColor"><path d="M38 74l4 4.5-4 4.5-4-4.5Z"/><path d="M88 76l4 4.5-4 4.5-4-4.5Z"/></g>' : ''}
    ${tone==='fog' ? '<path stroke="currentColor" stroke-width="4" stroke-linecap="round" d="M24 72h62M44 82h57"/>' : ''}
  </svg>`;
}

// Use the same hourly source and time zone as the chart. Skip elapsed
// hours so the highlight is useful even when the daily peak has passed.
function weatherPrecipHighlight(model){
  const {summary,dayBase}=model;
  if(summary.saved)return '';
  const rows=weatherHourlyRowsForDayMetric(dayBase,'precip',sortSettings,model.dayRows)
    .filter(row=>Number(row.ts)+3600000>Date.now() && row.precipitation_probability!=null);
  if(!rows.length)return '';
  const peak=rows.reduce((best,row)=>Number(row.precipitation_probability)>Number(best.precipitation_probability) ? row : best);
  if(peak.precipitation_probability<40)return '';
  const hour=new Intl.DateTimeFormat(undefined,{hour:'numeric',timeZone:summary.timezone || undefined}).format(peak.ts).replace(/ /g,'\u00a0');
  return `<button type="button" class="weather-highlight" data-weather-metric="precip"><i class="ti ti-umbrella" aria-hidden="true"></i>${Math.round(peak.precipitation_probability)}% chance of precipitation at ${escapeHtml(hour)}<i class="ti ti-chevron-right" aria-hidden="true"></i></button>`;
}

function renderWeatherContextSheet(model){
  if(!model || model.dayBase==null)return false;
  const {summary,items=[],focusHid,dayRows=[]}=model;
  const dayKey=typeof dateKey==='function' ? dateKey(model.dayBase) : '';
  const content=document.getElementById('weather-context-content');
  const panel=content?.closest('.context-sheet') || null;
  const prevScroll=panel ? panel.scrollTop : 0;
  const switchHtml=plannerDaySwitchHtml(dayKey,'data-weather-day','see this forecast on another day','weather');
  const mountBody=(bodyHtml)=>{
    if(!content)return;
    const existingSwitch=content.querySelector(':scope > .free-day-switch');
    const existingBody=content.querySelector(':scope > .weather-day-body');
    if(existingSwitch && plannerDaySwitchSync(existingSwitch,dayKey,'data-weather-day',switchHtml)){
      if(existingBody)existingBody.innerHTML=bodyHtml;
      else{
        const body=document.createElement('div');
        body.className='weather-day-body';
        body.innerHTML=bodyHtml;
        content.appendChild(body);
      }
    }else{
      content.innerHTML=`${switchHtml}<div class="weather-day-body">${bodyHtml}</div>`;
      plannerDaySwitchReveal(content);
    }
    if(panel && prevScroll>0)panel.scrollTop=prevScroll;
  };
  weatherApplySheetHeader(model.dayBase,summary);
  if(!summary){
    mountBody('<p class="weather-context-empty">No forecast is available for this day.</p>');
    return true;
  }
  if(!summary.saved)weatherPrepHeaderCache(weatherSettings());
  if(content){
    const range=weatherTemperatureRange(summary);
    const snowCm=Number(summary.snowfall);
    const precipitation=[
      summary.precipitationChance==null?'':`${Math.round(summary.precipitationChance)}%`,
      summary.precipitation==null?'':`${Math.round(weatherPrecipConverted(summary.precipitation)*10)/10} ${weatherPrecipUnitLabel()}`,
      Number.isFinite(snowCm) && snowCm>0 ? `${Math.round(weatherSnowConverted(snowCm)*10)/10} ${weatherSnowUnitLabel()} snow` : ''
    ].filter(Boolean).join(' · ');
    const wind=[
      summary.wind==null?'':`${Math.round(weatherWindConverted(summary.wind))} ${weatherWindUnitLabel()}`,
      summary.gusts==null?'':`gusts ${Math.round(weatherWindConverted(summary.gusts))}`
    ].filter(Boolean).join(' · ');
    // The drill-down prefers the weekly forecast's hourly grid and falls back
    // to near detail per hour, so any row with the field makes it tappable.
    const hasHourly=field=>dayRows.some(row=>Number.isFinite(Number(row[field])));
    const metrics=[
      weatherMetricCard('ti-temperature', 'feels like', range ? `${range}${weatherUsesFahrenheit() ? 'F' : 'C'}` : '', hasHourly(WEATHER_METRIC_DETAILS.temp.primary)?'temp':null),
      weatherMetricCard('ti-umbrella', 'precipitation', precipitation, hasHourly(WEATHER_METRIC_DETAILS.precip.primary)?'precip':null),
      weatherMetricCard('ti-wind', 'wind', wind, hasHourly(WEATHER_METRIC_DETAILS.wind.primary)?'wind':null),
      weatherMetricCard('ti-sun-high', 'UV', summary.uv==null?'':String(Math.round(summary.uv)), hasHourly(WEATHER_METRIC_DETAILS.uv.primary)?'uv':null)
    ].filter(Boolean).join('');
    const itemHtml=items.map(item=>weatherContextItemHtml(item,focusHid)).join('');
    // Place the optional precipitation callout below the hourly chart so
    // switching between dry and wet days never shifts the metric cards or chart.
    mountBody(`<div class="weather-context-metrics">${metrics}</div>
      <section class="weather-overlay-panel" id="weather-overlay-host" aria-label="hourly overlay"></section>
      ${weatherPrecipHighlight(model)}
      ${itemHtml?`<section class="weather-context-items"><p class="overview-section-title">weather-guided plan</p>${itemHtml}</section>`:''}`);
    if(!summary.saved)weatherFillOverlayHost(model);
  }
  return true;
}

// The day the forecast context sheet is showing; the metric drill-down reads
// it so it always describes the same day as the summary cards.
let _weatherContextDay=null;
let _weatherContextAgendaRows=null;
let _weatherMetricKey='';

// Bounded in-memory cache of rendered weather context days so reopening the
// same day (or switching back and forth between days) paints immediately with
// no skeleton flash or SVG rebuild. Stale hour ticks refresh quietly post-slide.
const WEATHER_CONTEXT_CACHE_LIMIT=8;
const _weatherContextCache=new Map();
let _weatherContextActiveCache=null;

function ensureWeatherContextAgendaRows(){
  if(_weatherContextAgendaRows===null && _weatherContextDay!=null){
    _weatherContextAgendaRows=weatherAgendaComparisonRows(_weatherContextDay,_weatherDayContext);
  }
  return _weatherContextAgendaRows || [];
}

function weatherContextCacheKey(dayBase,focusHid,overlayKeys,settings){
  const key=weatherRequestedDayKey(dayBase);
  if(!key)return null;
  const ctx=settings?._weatherContext;
  const todayKey=typeof dateKey==='function' ? dateKey(Date.now()) : '';
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const rev=typeof plannerDataRevision==='function' ? plannerDataRevision() : 0;
  const weekSig=(typeof _homeRenderedWeek!=='undefined' && _homeRenderedWeek)
    ? (_homeRenderedWeek.generatedAt || _homeRenderedWeek.days?.length || 1) : 0;
  const ovWeekSig=(typeof _overviewWeekSnapshot!=='undefined' && _overviewWeekSnapshot)
    ? (_overviewWeekSnapshot.generatedAt || _overviewWeekSnapshot.days?.length || 1) : 0;
  return JSON.stringify([
    key,todayKey,zone,String(focusHid || ''),(overlayKeys || ['temp']).join(','),
    ctx?.revision || 0,ctx?.weeklyFetchedAt || 0,ctx?.nearFetchedAt || 0,
    ctx?.timezone || '',String(settings?.homeCityName || ''),
    weatherEffectiveTempUnit(settings),weatherEffectivePrecipUnit(settings),weatherEffectiveWindUnit(settings),
    Boolean(settings?.use24HourTime),
    typeof isMinimalMode==='function' ? isMinimalMode() : Boolean(settings?.minimalMode),
    rev,weekSig,ovWeekSig
  ]);
}

function weatherContextReadCache(dayBase,focusHid,overlayKeys,settings){
  const key=weatherContextCacheKey(dayBase,focusHid,overlayKeys,settings);
  if(!key)return null;
  const entry=_weatherContextCache.get(key);
  if(!entry)return null;
  const dataRef=typeof loadReadonly==='function' ? loadReadonly() : null;
  const weekRef=typeof _homeRenderedWeek!=='undefined' ? _homeRenderedWeek : null;
  const ovWeekRef=typeof _overviewWeekSnapshot!=='undefined' ? _overviewWeekSnapshot : null;
  if(entry.settingsRef!==settings || entry.dataRef!==dataRef
    || entry.weekRef!==weekRef || entry.ovWeekRef!==ovWeekRef){
    _weatherContextCache.delete(key);
    return null;
  }
  _weatherContextCache.delete(key);
  _weatherContextCache.set(key,entry);
  return entry;
}

function weatherContextParkActive(){
  if(!_weatherContextActiveCache)return;
  const content=document.getElementById('weather-context-content');
  const body=content?.querySelector(':scope > .weather-day-body');
  if(body && body===_weatherContextActiveCache.bodyNode && body.isConnected){
    body.querySelectorAll('svg.weather-overlay-chart,svg.weather-metric-chart').forEach(weatherResetChartStage);
    body.remove();
  }
  _weatherContextActiveCache=null;
}

function weatherContextSaveCache(model,settings,overlayKeys){
  const content=document.getElementById('weather-context-content');
  const bodyNode=content?.querySelector(':scope > .weather-day-body');
  if(!model || !bodyNode || !settings)return;
  const key=weatherContextCacheKey(model.dayBase,model.focusHid,overlayKeys,settings);
  if(!key)return;
  const headEl=document.getElementById('weather-context-icon')?.closest('.context-sheet-head');
  const entry={
    key,
    settingsRef:settings,
    dataRef:typeof loadReadonly==='function' ? loadReadonly() : null,
    weekRef:typeof _homeRenderedWeek!=='undefined' ? _homeRenderedWeek : null,
    ovWeekRef:typeof _overviewWeekSnapshot!=='undefined' ? _overviewWeekSnapshot : null,
    dayBase:model.dayBase,
    focusHid:String(model.focusHid || ''),
    overlayKeys:(overlayKeys || ['temp']).slice(),
    hourBucket:Math.floor(Date.now()/3600000),
    isToday:typeof dateKey==='function' && weatherRequestedDayKey(model.dayBase)===dateKey(Date.now()),
    summary:model.summary,
    head:{
      sky:headEl?.dataset.sky || 'cloud',
      iconHtml:document.getElementById('weather-context-icon')?.innerHTML || '',
      eyebrow:document.getElementById('weather-context-eyebrow')?.textContent || 'Forecast',
      title:document.getElementById('weather-context-title')?.textContent || 'weather',
      sub:document.getElementById('weather-context-sub')?.textContent || ''
    },
    bodyNode,
    chartMeta:_weatherPageChartMeta
  };
  _weatherContextCache.delete(key);
  _weatherContextCache.set(key,entry);
  while(_weatherContextCache.size>WEATHER_CONTEXT_CACHE_LIMIT){
    const oldest=_weatherContextCache.keys().next().value;
    _weatherContextCache.delete(oldest);
  }
  _weatherContextActiveCache=entry;
}

function weatherContextMountCached(entry,dayContext,{keepView = false} = {}){
  const content=document.getElementById('weather-context-content');
  if(!content || !entry?.bodyNode)return false;
  const icon=document.getElementById('weather-context-icon');
  const eyebrow=document.getElementById('weather-context-eyebrow');
  const title=document.getElementById('weather-context-title');
  const sub=document.getElementById('weather-context-sub');
  const date=new Date(entry.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  if(icon){
    icon.closest('.context-sheet-head').dataset.sky=entry.head.sky;
    if(icon.innerHTML!==entry.head.iconHtml)icon.innerHTML=entry.head.iconHtml;
  }
  if(eyebrow)eyebrow.textContent=entry.head.eyebrow;
  if(title)title.textContent=entry.head.title;
  if(sub)sub.textContent=entry.summary
    ? `${date} · ${weatherDayFreshnessText(entry.summary)}`
    : entry.head.sub;
  content.removeAttribute('aria-busy');
  const dayKey=typeof dateKey==='function' ? dateKey(entry.dayBase) : '';
  const existingSwitch=content.querySelector(':scope > .free-day-switch');
  const existingBody=content.querySelector(':scope > .weather-day-body');
  if(existingBody!==entry.bodyNode){
    weatherContextParkActive();
    entry.bodyNode.querySelectorAll('svg.weather-overlay-chart,svg.weather-metric-chart').forEach(weatherResetChartStage);
    const switchHtml=plannerDaySwitchHtml(dayKey,'data-weather-day','see this forecast on another day','weather');
    if(existingSwitch && plannerDaySwitchSync(existingSwitch,dayKey,'data-weather-day',switchHtml)){
      if(existingBody && existingBody.isConnected)existingBody.replaceWith(entry.bodyNode);
      else content.appendChild(entry.bodyNode);
    }else{
      content.innerHTML=switchHtml;
      content.appendChild(entry.bodyNode);
      plannerDaySwitchReveal(content);
    }
  }else{
    entry.bodyNode.querySelectorAll('svg.weather-overlay-chart,svg.weather-metric-chart').forEach(weatherResetChartStage);
  }
  _weatherContextActiveCache=entry;
  _weatherContextDay=entry.dayBase;
  _weatherFocusHid=entry.focusHid;
  _weatherDayContext=dayContext;
  _weatherContextAgendaRows=null;
  _weatherOverlayKeys=entry.overlayKeys.slice();
  if(!keepView){
    _weatherMetricOverlays=[];
    _weatherMetricKey='';
  }
  _weatherPageChartMeta=entry.chartMeta || null;
  return true;
}

// Timed habit/task rows shown in the day's agenda, regardless of whether the
// item opted into weather guidance. Blocked (busy) times are included so the
// chart spans the whole day — sleep anchored at midnight must be visible and
// the time domain must reach it. Blocked rows live outside the planner week
// timelines (Home's displayed timeline intentionally drops them), so when the
// day's rows carry none they are resolved here from settings. This is
// intentionally presentation-only: it lets a person spot a rainy walk or windy
// errand without changing planner eligibility or inferring that an item is
// outdoors.
function weatherAgendaComparisonRows(dayBase,dayContext=null,data=null){
  const list=Array.isArray(data) ? data : (typeof load==='function' ? load() : []);
  const rows=weatherContextDayRows(dayBase,dayContext).map((row,index)=>{
    const blocked=row.kind==='blocked';
    if(!blocked && row.kind!=='fill' && row.kind!=='scheduled')return null;
    const start=Number(row.start),end=Number(row.end);
    if(!Number.isFinite(start) || !Number.isFinite(end) || end<=start)return null;
    const h=blocked ? null : (row.h || (row.i!=null ? list[row.i] : null));
    const label=String(h?.name || row.label || (blocked?'busy time':'agenda item')).trim() || (blocked?'busy time':'agenda item');
    return {start,end,label,hid:String(h?.hid || ''),kind:row.kind,blocked,index};
  }).filter(Boolean);
  const ts=weatherDayTimestamp(dayBase);
  if(ts!=null && typeof blockedTimelineRows==='function' && !rows.some(row=>row.blocked)){
    const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings
      : (typeof loadSortSettings==='function' ? loadSortSettings() : null);
    const key=settings && typeof dateKey==='function' ? dateKey(ts) : '';
    // No clipAfter: the comparison describes the whole day, so a block that
    // already ran (last night's sleep side) still bounds the chart.
    const blocked=key ? blockedTimelineRows(key,settings,ts,{clipAfter:null}) : [];
    for(const row of blocked){
      const start=Number(row.start),end=Number(row.end);
      if(!Number.isFinite(start) || !Number.isFinite(end) || end<=start)continue;
      rows.push({start,end,label:String(row.label || '').trim() || 'busy time',hid:'',kind:'blocked',blocked:true,index:rows.length});
    }
  }
  return rows.sort((a,b)=>a.start-b.start || a.end-b.end || a.index-b.index);
}

function syncWeatherAgendaCompareButton(){
  const button=document.getElementById('weather-metric-agenda');
  if(!button)return;
  const count=ensureWeatherContextAgendaRows().length;
  button.hidden=!count;
  button.disabled=!count;
  button.innerHTML=`<i class="ti ti-calendar-time" aria-hidden="true"></i> day × weather${count>1?` (${count})`:''}`;
}

// Interactive entry can wait for the slide. Day changes and direct renders
// still update synchronously so metric drill-downs see the new forecast.
function showWeatherContextPage(dayBase,dayContext=null,focusHid=''){
  const ts=weatherDayTimestamp(dayBase);
  if(ts==null)return;
  const sheet=document.getElementById('weather-context-sheet');
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  if(!sheet?.classList.contains('open')){
    const cached=weatherContextReadCache(ts,focusHid,['temp'],settings);
    if(cached && weatherContextMountCached(cached,dayContext)){
      if(typeof openSheet==='function'){
        openSheet('weather-context-sheet',{reopen:()=>showWeatherContextPage(dayBase,dayContext,focusHid)});
      }
      const staleHour=cached.isToday && cached.hourBucket!==Math.floor(Date.now()/3600000);
      const sequence=sheet?.dataset.backSequence;
      if(staleHour && typeof afterSheetEntry==='function'){
        afterSheetEntry('weather-context-sheet',()=>{
          if(!sheet?.classList.contains('open') || sequence!==sheet.dataset.backSequence)return;
          openWeatherContextSheet(dayBase,dayContext,focusHid,{fromEntry:true,keepView:true});
        });
      }
      if(focusHid)requestAnimationFrame(()=>document.querySelector(`#weather-context-content [data-weather-context-hid="${CSS.escape(focusHid)}"]`)?.scrollIntoView({block:'nearest'}));
      return;
    }
    weatherContextParkActive();
  }
  openDayContextPage('weather-context',()=>{
    _weatherOverlayKeys=['temp'];
    _weatherMetricOverlays=[];
    _weatherMetricKey='';
    const prepped=weatherPreppedHeaderForDay(ts,settings);
    if(prepped){
      weatherApplySheetHeader(ts,prepped);
    }else{
      const icon=document.getElementById('weather-context-icon');
      const head=icon?.closest('.context-sheet-head');
      if(head)head.dataset.sky='cloud';
      if(icon)icon.innerHTML='<i class="ti ti-cloud" aria-hidden="true"></i>';
      const eyebrow=document.getElementById('weather-context-eyebrow');
      const title=document.getElementById('weather-context-title');
      const sub=document.getElementById('weather-context-sub');
      if(eyebrow)eyebrow.textContent='Forecast';
      if(title)title.textContent='weather';
      if(sub)sub.textContent='';
    }
  },()=>openWeatherContextSheet(dayBase,dayContext,focusHid,{fromEntry:true}));
}

function openWeatherContextSheet(dayBase,dayContext=null,focusHid='',opts={}){
  const model=weatherContextSheetModel(dayBase,dayContext,focusHid);
  if(!model)return false;
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const sheet=document.getElementById('weather-context-sheet');
  const alreadyOpen=Boolean(sheet?.classList.contains('open'));
  if(!alreadyOpen && !opts.keepView){
    _weatherOverlayKeys=['temp'];
    _weatherMetricOverlays=[];
  }
  weatherContextParkActive();
  if(!renderWeatherContextSheet(model))return false;
  _weatherContextDay=model.dayBase;
  _weatherFocusHid=String(focusHid || '');
  _weatherDayContext=dayContext;
  _weatherContextAgendaRows=null;
  if(!alreadyOpen)_weatherMetricKey='';
  weatherContextSaveCache(model,settings,_weatherOverlayKeys);
  if(!alreadyOpen && typeof openSheet==='function'){
    openSheet('weather-context-sheet');
    const panel=sheet?.querySelector('.weather-context-sheet');
    if(panel)panel.scrollTop=0;
  }
  if(!opts.fromEntry && typeof armSheetBackdropGuard==='function')armSheetBackdropGuard('weather-context-sheet');
  if(focusHid && !opts.keepView)requestAnimationFrame(()=>document.querySelector(`#weather-context-content [data-weather-context-hid="${CSS.escape(focusHid)}"]`)?.scrollIntoView({block:'nearest'}));
  return true;
}

function switchWeatherContextDay(nextKey){
  const nextBase=weatherDayTimestamp(nextKey);
  if(nextBase==null || nextBase===_weatherContextDay)return;
  const dayContext=weatherDayContextFor(nextBase);
  const metricOpen=document.getElementById('weather-metric-sheet')?.classList.contains('open');
  const agendaOpen=document.getElementById('weather-agenda-sheet')?.classList.contains('open');
  const metricKey=_weatherMetricKey;
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const cached=weatherContextReadCache(nextBase,_weatherFocusHid,_weatherOverlayKeys,settings);
  const freshCache=cached && (!cached.isToday || cached.hourBucket===Math.floor(Date.now()/3600000));
  if(freshCache && weatherContextMountCached(cached,dayContext,{keepView:true})){
    // Mounted cached day body in-place.
  }else if(!openWeatherContextSheet(nextBase,dayContext,_weatherFocusHid,{keepView:true})){
    return;
  }
  if(metricOpen && metricKey){
    if(!renderWeatherMetricSheet(metricKey) && typeof closeSheet==='function')closeSheet('weather-metric-sheet');
  }
  if(agendaOpen && metricKey){
    if(!renderWeatherAgendaSheet(metricKey) && typeof closeSheet==='function')closeSheet('weather-agenda-sheet');
  }
}

function weatherOverlayAvailableKeys(dayBase,settings,rows=weatherDayRows(settings?._weatherContext,dayBase)){
  return Object.keys(WEATHER_METRIC_DETAILS).filter(key=>
    rows.some(row=>Number.isFinite(Number(row[WEATHER_METRIC_DETAILS[key].primary]))));
}

function weatherPageOverlayInnerHtml(model){
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  // The model already filtered the forecast by local date. Reuse that slice
  // instead of formatting the entire forecast again for every metric.
  const rowsByKey=Object.fromEntries(Object.keys(WEATHER_METRIC_DETAILS).map(key=>
    [key,weatherHourlyRowsForDayMetric(model.dayBase,key,settings,model.dayRows)]));
  const available=Object.keys(rowsByKey).filter(key=>rowsByKey[key].length);
  const selected=weatherNormalizeOverlayKeys(_weatherOverlayKeys,available);
  _weatherOverlayKeys=selected;
  const points=selected.flatMap(key=>rowsByKey[key] || []);
  const domainStart=points.length ? Math.min(...points.map(row=>Number(row.ts))) : 0;
  const last=points.length ? Math.max(...points.map(row=>Number(row.ts))) : 0;
  const domainEnd=last+(selected.includes('precip') || last===domainStart ? 3600000 : 0);
  const chart=selected.length
    ? weatherOverlayChartHtml({
      keys:selected,rowsByKey,available,domainStart,domainEnd,mode:'page',
      summary:model.summary,idPrefix:'weather-page'
    })
    : '';
  const hint=selected.length>1 ? `${selected.length} of ${available.length} metrics` : available.length>1 ? 'Select metrics to compare' : '';
  const readout=selected.length ? '<div class="weather-metric-readout" id="weather-overlay-readout"></div>' : '';
  const empty=available.length
    ? (selected.length ? '' : '<p class="weather-overlay-hint">Select a metric to see its hourly forecast.</p>')
    : '<p class="weather-context-empty">No hourly forecast is available for this day.</p>';
  return `<div class="weather-overlay-head"><b>Hourly forecast</b><em>${escapeHtml(hint)}</em></div>
    ${available.length ? weatherOverlayPickerHtml(available,selected,'data-weather-overlay',{label:'overlay hourly graphs'}) : ''}
    ${readout}${chart || empty}`;
}

function weatherBindPageOverlayScrub(){
  weatherBindChart(_weatherPageChartMeta,document.querySelector('#weather-overlay-host svg.weather-overlay-chart'),
    document.getElementById('weather-overlay-readout'),true);
}

function weatherFillOverlayHost(model){
  const host=document.getElementById('weather-overlay-host');
  if(!host || !model?.summary){
    _weatherPageChartMeta=null;
    if(host && !model?.summary)host.innerHTML='';
    return;
  }
  host.innerHTML=weatherPageOverlayInnerHtml(model);
  weatherBindPageOverlayScrub();
}

function weatherHourlyRowsForDayMetric(dayBase,metricKey,settings,dayRows){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  if(!detail || dayBase==null)return [];
  // Prefer the weekly hourly sample over the near-term refresh when both
  // represent the same hour; this keeps the comparison's day coverage whole.
  const byHour=new Map();
  for(const row of (dayRows || weatherDayRows(settings?._weatherContext,dayBase))){
    if(!Number.isFinite(Number(row[detail.primary])))continue;
    const bucket=Math.floor(Number(row.ts)/3600000);
    const prev=byHour.get(bucket);
    if(!prev || (prev.source==='near' && row.source!=='near'))byHour.set(bucket,row);
  }
  return [...byHour.values()].sort((a,b)=>a.ts-b.ts);
}

function weatherHourlyRowsForMetric(metricKey,settings){
  return weatherHourlyRowsForDayMetric(_weatherContextDay,metricKey,settings);
}

function weatherFreeTimeMetricSummary(metricKey,rows){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const values=(rows || []).map(row=>Number.isFinite(Number(row?.value)) ? Number(row.value) : Number(row?.[detail.primary])).filter(Number.isFinite);
  if(!values.length)return '';
  const low=Math.min(...values),high=Math.max(...values);
  if(metricKey==='temp'){
    const a=weatherTempDisplay(low),b=weatherTempDisplay(high);
    return `${a===b?a:`${a}–${b}`}°${weatherUsesFahrenheit()?'F':'C'}`;
  }
  if(metricKey==='precip')return `up to ${Math.round(high)}%`;
  if(metricKey==='wind')return `up to ${Math.round(weatherWindConverted(high))} ${weatherWindUnitLabel()}`;
  return `up to ${Math.round(high)}`;
}

// A compact shared-time-axis weather strip for the open-time sheet. Busy spans
// sit behind the weather marks, so the chart answers both "what is it doing?"
// and "is this time already occupied?" without another interaction. Several
// measures overlay on one clock instead of stacking separate charts.
function weatherFreeTimeChartHtml(metricKeys,info,selection=null){
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const dayBase=typeof dayStart==='function' ? dayStart(info?.windowStart) : null;
  const keys=weatherNormalizeOverlayKeys(Array.isArray(metricKeys)?metricKeys:[metricKeys]);
  if(!keys.length || !(info.windowEnd>info.windowStart) || dayBase==null)return '';
  const dayRows=weatherDayRows(settings?._weatherContext,dayBase);
  const rowsByKey=Object.fromEntries(keys.map(key=>[key,weatherHourlyRowsForDayMetric(dayBase,key,settings,dayRows)]));
  const chart=weatherOverlayChartHtml({
    keys,rowsByKey,domainStart:info.windowStart,domainEnd:info.windowEnd,
    mode:'free',busy:info.busy || [],selection,idPrefix:'free-weather'
  });
  if(!chart)return '';
  const caption=weatherOverlayCaptionHtml(keys,rowsByKey,selection);
  const selectionLabel=selection && selection.end>selection.start && typeof freeDayClockLabel==='function'
    ? `${freeDayClockLabel(selection.start)}–${freeDayClockLabel(selection.end)}` : '';
  const metricClass=keys.length===1 ? ` metric-${escapeHtml(keys[0])}` : ' is-overlay';
  return `<figure class="free-weather-chart${metricClass}${selectionLabel?' has-selection':''}"${selection?.tone?` data-selection-tone="${escapeHtml(selection.tone)}"`:''}>${caption}${chart}</figure>`;
}

// RENDER: optional weather context inside the free-time sheet. It starts off;
// the cloud button in the sheet header adds overlay graphs so dense
// free-time details remain compact until the person explicitly asks for
// forecast context. The header button is the single toggle: hidden when no
// forecast exists, pressed while the section is open. Chosen graphs persist
// when switching days.
function renderFreeTimeWeatherContext(info,view){
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const dayBase=typeof dayStart==='function' ? dayStart(info?.windowStart) : null;
  const summary=dayBase==null ? null : weatherDaySummary(settings?._weatherContext,dayBase,settings);
  const headerButton=document.getElementById('free-time-weather');
  const syncHeader=active=>{
    if(!headerButton)return;
    headerButton.hidden=!summary;
    headerButton.setAttribute('aria-expanded',active?'true':'false');
    headerButton.setAttribute('aria-label',active?'hide weather context':'add weather context');
    headerButton.innerHTML=`<i class="ti ${active?'ti-cloud':'ti-cloud-plus'}" aria-hidden="true"></i>`;
  };
  if(!summary){syncHeader(false);return null;}
  const available=weatherOverlayAvailableKeys(dayBase,settings);
  if(!available.length){syncHeader(false);return null;}
  const section=document.createElement('section');
  section.className='free-weather-context';
  section.setAttribute('aria-label','weather context for open time');
  let selected=weatherNormalizeOverlayKeys(view?.weatherKeys,available);
  let choosing=Boolean(view?.weatherOpen) || selected.length>0;
  let selection=null;
  const draw=()=>{
    const active=choosing || selected.length>0;
    syncHeader(active);
    section.hidden=!active;
    if(!active){section.innerHTML='';return;}
    const focusCopy=selection ? `${freeDayClockLabel(selection.start)}–${freeDayClockLabel(selection.end)} selected` : 'busy time is shaded';
    const chart=selected.length ? weatherFreeTimeChartHtml(selected,info,selection) : '';
    section.innerHTML=`<div class="free-weather-head"><span><b>weather</b><small>${escapeHtml(focusCopy)}</small></span><em>${selected.length}/4</em></div>${weatherOverlayPickerHtml(available,selected,'data-free-weather-metric',{label:'weather charts'})}<div class="free-weather-charts">${chart}</div>`;
    section.querySelectorAll('[data-free-weather-metric]').forEach(button=>button.addEventListener('click',()=>{
      const key=button.dataset.freeWeatherMetric;
      selected=selected.includes(key) ? selected.filter(item=>item!==key) : weatherNormalizeOverlayKeys([...selected,key],available);
      if(!selected.length)choosing=false;
      draw();
    }));
  };
  if(headerButton)headerButton.onclick=()=>{
    if(choosing || selected.length){choosing=false;selected=[];}
    else choosing=true;
    draw();
  };
  section.setSelection=(start,end,tone='active')=>{
    selection=Number.isFinite(start) && Number.isFinite(end) && end>start ? {start,end,tone} : null;
    draw();
  };
  section.getWeatherView=()=>({weatherKeys:selected.slice(),weatherOpen:choosing || selected.length>0});
  draw();
  return section;
}

function renderWeatherMetricSheet(metricKey){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  if(!detail || !_weatherContextDay)return false;
  _weatherMetricKey=metricKey;
  _weatherMetricOverlays=weatherNormalizeOverlayKeys(_weatherMetricOverlays).filter(key=>key!==metricKey);
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const summary=weatherDaySummary(settings?._weatherContext,_weatherContextDay,settings);
  if(!summary)return false;
  const dayRows=weatherDayRows(settings?._weatherContext,_weatherContextDay);
  const rows=weatherHourlyRowsForDayMetric(_weatherContextDay,metricKey,settings,dayRows);
  const title=document.getElementById('weather-metric-title');
  const sub=document.getElementById('weather-metric-sub');
  const eyebrow=document.getElementById('weather-metric-eyebrow');
  const icon=document.getElementById('weather-metric-icon');
  const content=document.getElementById('weather-metric-content');
  if(title)title.textContent=detail.label;
  if(eyebrow)eyebrow.textContent='hourly forecast';
  if(icon)icon.innerHTML=`<i class="ti ${detail.icon}" aria-hidden="true"></i>`;
  const date=new Date(summary.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  if(sub)sub.textContent=`${date} · ${summary.cityName} · ${weatherFreshnessText(summary.fetchedAt)}`;
  if(content){
    const panel=content.closest('.context-sheet');
    const prevScroll=panel ? panel.scrollTop : 0;
    if(!rows.length){
      content.innerHTML='<p class="weather-context-empty">No hourly forecast is available for this day.</p>';
    }else{
      const stats=weatherMetricStatsHtml(metricKey,rows,summary);
      const available=weatherOverlayAvailableKeys(_weatherContextDay,settings,dayRows);
      const overlayKeys=_weatherMetricOverlays.filter(key=>available.includes(key) && key!==metricKey);
      _weatherMetricOverlays=overlayKeys;
      const chart=weatherMetricChartHtml(metricKey,rows,summary,overlayKeys);
      const dual=metricKey==='temp' ? ['feels like','actual']
        : metricKey==='wind' ? ['wind','gusts'] : null;
      const dualReady=dual && chart
        && rows.filter(row=>Number.isFinite(Number(row[WEATHER_METRIC_DETAILS[metricKey].secondary]))).length>1;
      const legend=dualReady ? `<p class="weather-metric-legend"><span class="key solid"></span>${dual[0]}<span class="key dash"></span>${dual[1]}</p>` : '';
      const overlayLegend=overlayKeys.length
        ? `<p class="weather-metric-legend overlay">${overlayKeys.map(key=>`<span class="key series-${escapeHtml(key)}"></span>${escapeHtml(WEATHER_METRIC_DETAILS[key].label)}`).join('')}</p>`
        : '';
      const picker=available.length>1
        ? `<div class="weather-overlay-row"><span>overlay</span>${weatherOverlayPickerHtml(available,[metricKey,...overlayKeys],'data-weather-metric-overlay',{label:'overlay more graphs',locked:[metricKey]})}</div>`
        : '';
      content.innerHTML=`${stats}${picker}<div class="weather-metric-readout" id="weather-metric-readout"></div>${chart || '<p class="weather-context-empty">Not enough hourly data to chart this day.</p>'}${legend}${overlayLegend}`;
      weatherBindMetricChartScrub();
    }
    if(panel && prevScroll>0)panel.scrollTop=prevScroll;
  }
  syncWeatherAgendaCompareButton();
  return true;
}

function renderWeatherAgendaSheet(metricKey){
  const detail=WEATHER_METRIC_DETAILS[metricKey];
  const agendaRows=ensureWeatherContextAgendaRows();
  if(!detail || !_weatherContextDay || !agendaRows.length)return false;
  _weatherMetricKey=metricKey;
  const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
  const summary=weatherDaySummary(settings?._weatherContext,_weatherContextDay,settings);
  if(!summary)return false;
  const dayRows=weatherDayRows(settings?._weatherContext,_weatherContextDay);
  const rows=weatherHourlyRowsForDayMetric(_weatherContextDay,metricKey,settings,dayRows);
  const title=document.getElementById('weather-agenda-title');
  const sub=document.getElementById('weather-agenda-sub');
  const icon=document.getElementById('weather-agenda-icon');
  const metrics=document.getElementById('weather-agenda-metrics');
  const content=document.getElementById('weather-agenda-content');
  if(title)title.textContent=`agenda × ${detail.label}`;
  if(icon)icon.innerHTML=`<i class="ti ${detail.icon}" aria-hidden="true"></i>`;
  const date=new Date(summary.dayBase).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  if(sub)sub.textContent=`${date} · ${summary.cityName}`;
  if(metrics){
    const keys=weatherOverlayAvailableKeys(_weatherContextDay,settings,dayRows);
    metrics.innerHTML=Object.entries(WEATHER_METRIC_DETAILS).map(([key,value])=>{
      const available=keys.includes(key);
      return `<button type="button" data-weather-agenda-metric="${escapeHtml(key)}" aria-pressed="${key===metricKey?'true':'false'}"${available?'':' disabled'}>${escapeHtml(value.label)}</button>`;
    }).join('');
  }
  if(content){
    const nowTs=todayIso()===dateKey(_weatherContextDay) ? Date.now() : null;
    content.innerHTML=weatherAgendaTimelineHtml(agendaRows,summary,metricKey,rows,nowTs);
    content.scrollTop=0;
    if(nowTs!=null)weatherScrollAgendaToNow(content);
  }
  return true;
}

// Today's comparison opens anchored to the current time: the now line lands
// just below the sticky column head rather than at the top of the day.
function weatherScrollAgendaToNow(content){
  requestAnimationFrame(()=>{
    const line=content.querySelector('.weather-agenda-now');
    if(!line)return;
    const head=content.querySelector('.weather-agenda-column-head');
    const headH=head?head.getBoundingClientRect().height:28;
    const target=line.getBoundingClientRect().top-content.getBoundingClientRect().top
      +content.scrollTop-headH-6;
    content.scrollTop=Math.max(0,Math.round(target));
  });
}

function openWeatherAgendaSheet(metricKey){
  if(!renderWeatherAgendaSheet(String(metricKey || _weatherMetricKey || 'precip')))return false;
  const wrap=document.getElementById('weather-agenda-sheet');
  if(wrap)wrap.style.zIndex='150';
  if(typeof openSheet==='function')openSheet('weather-agenda-sheet');
  if(typeof armSheetBackdropGuard==='function')armSheetBackdropGuard('weather-agenda-sheet');
  return true;
}

function openWeatherMetricSheet(metricKey){
  if(!renderWeatherMetricSheet(String(metricKey || '')))return false;
  // Inline fallback for the stylesheet rule: a stale service-worker cache
  // could serve sheets.css without the new z-index tier, leaving this sheet
  // painted behind the context sheet it drills into. The style travels with
  // this JS, so the stacking can't decouple from the feature.
  const wrap=document.getElementById('weather-metric-sheet');
  if(wrap)wrap.style.zIndex='140';
  if(typeof openSheet==='function')openSheet('weather-metric-sheet');
  if(typeof armSheetBackdropGuard==='function')armSheetBackdropGuard('weather-metric-sheet');
  return true;
}

if(typeof document!=='undefined')document.addEventListener('click',event=>{
  const opener=event.target.closest('[data-open-weather-context]');
  if(opener){
    event.preventDefault();
    event.stopPropagation();
    showWeatherContextPage(opener.dataset.openWeatherContext,null,opener.dataset.weatherHid || '');
    return;
  }
  if(event.target.closest('#weather-context-close,#weather-context-done')){
    if(typeof closeSheet==='function')closeSheet('weather-context-sheet');
    _weatherOverlayKeys=['temp'];
    _weatherMetricOverlays=[];
    _weatherPageChartMeta=null;
    return;
  }
  const weatherDay=event.target.closest('[data-weather-day]');
  if(weatherDay){
    event.preventDefault();
    event.stopPropagation();
    switchWeatherContextDay(weatherDay.dataset.weatherDay);
    return;
  }
  const overlayBtn=event.target.closest('[data-weather-overlay]');
  if(overlayBtn){
    event.preventDefault();
    event.stopPropagation();
    const key=overlayBtn.dataset.weatherOverlay;
    const settings=typeof sortSettings!=='undefined' && sortSettings ? sortSettings : loadSortSettings();
    const available=weatherOverlayAvailableKeys(_weatherContextDay,settings);
    _weatherOverlayKeys=_weatherOverlayKeys.includes(key)
      ? _weatherOverlayKeys.filter(item=>item!==key)
      : weatherNormalizeOverlayKeys([..._weatherOverlayKeys,key],available);
    // Changing overlays mutates the mounted body; drop the old entry so a fresh
    // reopen with ['temp'] never sees an altered overlay selection.
    if(_weatherContextActiveCache){
      _weatherContextCache.delete(_weatherContextActiveCache.key);
      _weatherContextActiveCache=null;
    }
    const model=weatherContextSheetModel(_weatherContextDay,_weatherDayContext,_weatherFocusHid);
    weatherFillOverlayHost(model);
    if(model)weatherContextSaveCache(model,settings,_weatherOverlayKeys);
    return;
  }
  const metricOverlay=event.target.closest('[data-weather-metric-overlay]');
  if(metricOverlay){
    event.preventDefault();
    event.stopPropagation();
    const key=metricOverlay.dataset.weatherMetricOverlay;
    if(key && key!==_weatherMetricKey){
      _weatherMetricOverlays=_weatherMetricOverlays.includes(key)
        ? _weatherMetricOverlays.filter(item=>item!==key)
        : weatherNormalizeOverlayKeys([..._weatherMetricOverlays,key]);
      renderWeatherMetricSheet(_weatherMetricKey);
    }
    return;
  }
  const metricCard=event.target.closest('[data-weather-metric]');
  if(metricCard){
    event.preventDefault();
    event.stopPropagation();
    openWeatherMetricSheet(metricCard.dataset.weatherMetric);
    return;
  }
  if(event.target.closest('#weather-metric-agenda')){
    if(!ensureWeatherContextAgendaRows().length || !_weatherMetricKey)return;
    openWeatherAgendaSheet(_weatherMetricKey);
    return;
  }
  const agendaMetric=event.target.closest('[data-weather-agenda-metric]');
  if(agendaMetric){
    renderWeatherAgendaSheet(agendaMetric.dataset.weatherAgendaMetric);
    return;
  }
  if(event.target.closest('#weather-agenda-close,#weather-agenda-done')){
    if(typeof closeSheet==='function')closeSheet('weather-agenda-sheet');
    return;
  }
  // Home exits the whole weather drill-down (comparison → hourly → context) and
  // puts the user back at the top of the home list, like the day sheet's home.
  if(event.target.closest('#weather-agenda-home')){
    if(typeof closeSheet==='function'){
      closeSheet('weather-agenda-sheet');
      closeSheet('weather-metric-sheet');
      closeSheet('weather-context-sheet');
    }
    requestAnimationFrame(()=>{
      const pane=document.querySelector('.pane-list');
      if(pane)pane.scrollTop=0;
      window.scrollTo({top:0,left:0,behavior:'auto'});
    });
    return;
  }
  const agendaWrap=event.target.closest('#weather-agenda-sheet');
  if(agendaWrap && event.target===agendaWrap){
    if(typeof closeSheet==='function')closeSheet('weather-agenda-sheet');
    return;
  }
  if(event.target.closest('#weather-metric-close,#weather-metric-done')){
    if(typeof closeSheet==='function')closeSheet('weather-metric-sheet');
    return;
  }
  const metricWrap=event.target.closest('#weather-metric-sheet');
  if(metricWrap && event.target===metricWrap){
    if(typeof closeSheet==='function')closeSheet('weather-metric-sheet');
    return;
  }
  if(event.target.closest('#weather-context-settings')){
    if(typeof closeSheet==='function')closeSheet('weather-context-sheet');
    if(document.getElementById('day-logs-sheet')?.classList.contains('open') && typeof closeSheet==='function')closeSheet('day-logs-sheet');
    if(typeof openSheet==='function')openSheet('settings-sheet');
    if(typeof syncSettingsControls==='function')syncSettingsControls();
    const head=document.getElementById('settings-weather-head');
    if(head && head.getAttribute('aria-expanded')!=='true')head.click();
    return;
  }
  const wrap=event.target.closest('#weather-context-sheet');
  if(wrap && event.target===wrap){
    if(typeof closeSheet==='function')closeSheet('weather-context-sheet');
  }
});

function weatherProfileNeedsAir(profile){
  return Boolean(profile && profile.rules && profile.rules.some(rule=>weatherRuleActive(rule) && WEATHER_METRICS[rule.metric]?.air));
}

function weatherPotentialGuidancesForHabit(h,settings){
  if(!h)return [];
  const registry=normalizeLocationRegistry(settings && settings.locations);
  const out=[];
  const seen=new Set();
  const add=(locationId,scheduleOptionId=null)=>{
    const guidance=effectiveWeatherGuidance(h,locationId,settings,{scheduleOptionId});
    if(!guidance.profile)return;
    const key=`${guidance.profileId}:${guidance.forecastLocationId || 'home'}:${guidance.source}`;
    if(seen.has(key))return;
    seen.add(key);
    out.push(guidance);
  };
  const generalIds=typeof habitResolvedLocationIds==='function'
    ? habitResolvedLocationIds(h,registry)
    : normalizeLocationIds(h.locationIds,registry);
  generalIds.forEach(id=>add(id));
  if(Boolean(h.anywhereAllowed) || !generalIds.length)add(null);
  for(const option of normalizeHabitScheduleOptions(h.scheduleOptions,registry))add(option.locationId,option.id);
  return out;
}

function weatherNeedsAir(settings,locationId){
  const data = typeof load === 'function' ? load() : [];
  return data.some(h=>weatherPotentialGuidancesForHabit(h,settings).some(guidance=>
    (guidance.forecastLocationId || null)===(locationId || null)
      && weatherProfileNeedsAir(guidance.profile)));
}

function weatherLinkedUpcomingRows(now = Date.now(),settings=sortSettings || loadSortSettings()){
  const data = typeof load === 'function' ? load() : [];
  return weatherAgendaRows().filter(row=>{
    const h = row?.h || (row && row.i != null ? data[row.i] : null);
    const guidance=h?effectiveWeatherGuidance(h,row.locationId,settings,{scheduleOptionId:row.scheduleOptionId}):null;
    return guidance?.profile && (row.kind === 'fill' || row.kind === 'scheduled')
      && Number(row.end) >= now && Number(row.start) <= now + WEATHER_NEAR_TRIGGER_MS;
  });
}

function weatherNeededExtraPlaces(settings,data){
  const out = [];
  const seen = new Set();
  const addLocation=id=>{
    const coords=weatherCoordsForLocation(id,settings);
    if(!coords || !coords.locationId || seen.has(coords.locationId))return;
    seen.add(coords.locationId);
    out.push(coords);
  };
  const list=Array.isArray(data) ? data : [];
  for(const h of list){
    for(const guidance of weatherPotentialGuidancesForHabit(h,settings))addLocation(guidance.forecastLocationId);
  }
  if(weatherAmbientEnabled(settings,list)){
    for(const row of weatherAgendaRows()){
      if(row.kind==='fill' || row.kind==='scheduled'){
        const h=row.h || (row.i!=null ? list[row.i] : null);
        if(weatherItemShowsAmbient(h))addLocation(weatherDisplayLocationId(h,row));
      }else if(row.kind==='blocked' && settings.showWeatherOnBusyTimes){
        addLocation(row.locationId);
      }else if(row.kind==='travel' && settings.showWeatherOnTravel){
        addLocation(row.to);
      }
    }
  }
  return out;
}

function weatherWatchSamples(samples,start,end,now,timezone){
  const day = weatherDayKey(now,timezone);
  const itemEnd = Math.max(Number(end) || 0,Number(start) || 0) + WEATHER_NEAR_AFTER_END_MS;
  return (samples || []).filter(sample=>{
    if(!sample || !Number.isFinite(sample.ts))return false;
    if(sample.ts >= now && forecastSampleDate(sample.ts,timezone) === day)return true;
    return sample.ts >= now - 15 * 60 * 1000 && sample.ts < itemEnd;
  });
}

function weatherPrecipMetricClear(samples,metric){
  const values = (samples || []).map(sample=>Number(sample && sample[metric])).filter(Number.isFinite);
  return values.length > 0 && Math.max(...values) <= 0;
}

function weatherForecastIsDecisive(profile,samples,start,end,now,timezone){
  if(!profile || !Array.isArray(profile.rules) || !profile.rules.length)return true;
  const watch = weatherWatchSamples(samples,start,end,now,timezone);
  const itemCover = weatherSamplesForInterval({samples},start,end);
  const use = watch.length ? watch : itemCover;
  if(!use.length)return false;
  const margins = typeof WEATHER_STABLE_MARGINS === 'object' && WEATHER_STABLE_MARGINS ? WEATHER_STABLE_MARGINS : {};
  for(const rule of profile.rules){
    if(rule.relative !== 'none' && rule.min == null && rule.max == null)continue;
    const values = use.map(sample=>Number(sample && sample[rule.metric])).filter(Number.isFinite);
    if(!values.length)return false;
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const precip = rule.metric === 'precipitation_probability' || rule.metric === 'precipitation' || rule.metric === 'snowfall';
    if(precip && weatherPrecipMetricClear(use,rule.metric))continue;
    const margin = Number.isFinite(margins[rule.metric]) ? margins[rule.metric] : 0;
    if(rule.max != null){
      if(hi <= rule.max - margin || lo > rule.max + margin)continue;
      return false;
    }
    if(rule.min != null){
      if(lo >= rule.min + margin || hi < rule.min - margin)continue;
      return false;
    }
  }
  return true;
}

// Settings-screen transparency: expose exactly what the planner sees — the
// merged home-city samples (hourly 7-day forecast + near-term 15-minute
// detail), how old each source is, and where the detail horizon ends — so a
// forecast dispute can be checked against another weather app before
// debugging the planner itself.
function weatherInspectorModel(settings,now = Date.now()){
  const home = weatherHomeCoords(settings);
  if(!home)return {error:'no-home'};
  const cache = weatherCacheRead();
  const stored = weatherSameCoords(cache.weekly,home.lat,home.lng) ? cache.weekly : null;
  // The planner gates its context on profiles existing; the inspector shows
  // the stored home forecast regardless, so it stays truthful about what is
  // cached even before (or after) a profile is attached.
  const context = weatherContextFromBucket(cache,home.lat,home.lng,now);
  if(!context || !Array.isArray(context.samples) || !context.samples.length){
    return {error:stored ? 'stale' : 'empty',lastFetchedAt:stored ? Number(stored.fetchedAt) : 0};
  }
  const nearUntil = (context.samples || []).reduce((max,sample)=>sample.source === 'near' ? Math.max(max,Number(sample.ts) || 0) : max,0);
  const rows = (context.samples || [])
    .filter(sample=>Number(sample.ts) >= now - 60 * 60 * 1000 && Number(sample.ts) <= now + 24 * 60 * 60 * 1000)
    // Inside the near-term horizon the planner reads 15-minute rows, so the
    // display mirrors that instead of showing the superseded hourly value.
    .filter(sample=>!(nearUntil && sample.source === 'weekly' && Number(sample.ts) <= nearUntil))
    .sort((a,b)=>a.ts-b.ts)
    .map(sample=>{
      const values = {};
      for(const metric of Object.keys(WEATHER_METRICS)){
        const value = Number(sample[metric]);
        if(Number.isFinite(value))values[metric] = value;
      }
      return {ts:Number(sample.ts),source:sample.source === 'near' ? 'near' : 'hourly',values};
    });
  if(!rows.length)return {error:'window'};
  return {
    error:null,
    timezone:context.timezone || '',
    cityName:typeof settings.homeCityName === 'string' ? settings.homeCityName.trim() : '',
    weeklyFetchedAt:context.weeklyFetchedAt || 0,
    nearFetchedAt:context.nearFetchedAt || 0,
    airFetchedAt:context.airFetchedAt || 0,
    nearUntil,
    rows
  };
}

function weatherNearRefreshNeeded(rows,data,settings,context,now = Date.now()){
  if(!Array.isArray(rows) || !rows.length)return false;
  if(!context || !Array.isArray(context.samples) || !context.samples.length)return true;
  for(const row of rows){
    const h = (row && row.h) || (row && row.i != null && Array.isArray(data) ? data[row.i] : null);
    const profile = h?effectiveWeatherGuidance(h,row.locationId,settings,{scheduleOptionId:row.scheduleOptionId}).profile:null;
    if(!profile)continue;
    if(!weatherForecastIsDecisive(profile,context.samples,Number(row.start),Number(row.end),now,context.timezone))return true;
  }
  return false;
}

function weatherFetchJson(url,timeoutMs = 10000){
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(()=>controller.abort(),timeoutMs) : null;
  return fetch(url,{credentials:'omit',cache:'no-store',signal:controller?.signal})
    .then(response=>{if(!response.ok)throw new Error(`weather ${response.status}`);return response.json();})
    .finally(()=>{if(timer)clearTimeout(timer);});
}

async function weatherFetchPlaceBatches(base,places,params,apply,batchSize=WEATHER_FETCH_BATCH_SIZE){
  for(let index=0;index<places.length;index+=batchSize){
    const batch=places.slice(index,index+batchSize);
    const payload=await weatherFetchJson(weatherUrl(base,batch.map(place=>place.lat),batch.map(place=>place.lng),params));
    const rows=Array.isArray(payload)?payload:[payload];
    batch.forEach((place,offset)=>{if(rows[offset])apply(place,rows[offset]);});
  }
}

function weatherUrl(base,lat,lng,params){
  const url = new URL(base);
  url.searchParams.set('latitude',String(lat));
  url.searchParams.set('longitude',String(lng));
  url.searchParams.set('timezone','auto');
  url.searchParams.set('timeformat','unixtime');
  for(const [key,value] of Object.entries(params))url.searchParams.set(key,String(value));
  return url.toString();
}

function weatherEnsurePlaceBucket(cache,locationId){
  if(!locationId)return cache;
  if(!cache.places || typeof cache.places !== 'object')cache.places = {};
  if(!cache.places[locationId] || typeof cache.places[locationId] !== 'object')cache.places[locationId] = {};
  return cache.places[locationId];
}

function weatherNearParamsForRows(rows,now){
  const latestEnd = Math.max(...rows.map(row=>Number(row.end) || now));
  const horizon = Math.min(WEATHER_NEAR_MAX_HORIZON_MS,Math.max(WEATHER_NEAR_MIN_HORIZON_MS,latestEnd-now+WEATHER_NEAR_AFTER_END_MS));
  const count = Math.max(8,Math.min(16,Math.ceil(horizon / (15*60*1000))));
  return {horizon,count};
}

let _weatherRefreshPromise = null;
async function refreshWeatherForecast(options = {}){
  if(_weatherRefreshPromise){
    const pending=_weatherRefreshPromise;
    if(!options.force)return pending;
    await pending;
    return refreshWeatherForecast(options);
  }
  const force = Boolean(options.force);
  const settings = typeof loadSortSettings === 'function' ? loadSortSettings() : (sortSettings || {});
  const profiles = normalizeWeatherProfiles(settings.weatherProfiles);
  const home = weatherHomeCoords(settings);
  if(!home || (!profiles.length && settings.minimalMode))return false;
  _weatherRefreshPromise = (async()=>{
    const now = Date.now();
    const cache = weatherCacheRead();
    weatherPrepHeaderCache(settings,cache.weekly);
    const data = typeof load === 'function' ? load() : [];
    const extras = weatherNeededExtraPlaces(settings,data);
    let changed = false;
    cache.lastError = '';
    cache.lastAttemptAt = now;
    const common = 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,uv_index,weather_code,is_day';
    const daily = 'weather_code,temperature_2m_min,temperature_2m_max,apparent_temperature_min,apparent_temperature_max,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max';
    const fetchWeekly = async(bucket,lat,lng)=>{
      const displayReady=Array.isArray(bucket.weekly?.days) && bucket.weekly.days.some(day=>Number.isFinite(Number(day?.weather_code)));
      if(force || !displayReady || !weatherSameCoords(bucket.weekly,lat,lng) || now-Number(bucket.weekly?.fetchedAt) >= WEATHER_WEEKLY_TTL_MS){
        const payload = await weatherFetchJson(weatherUrl(WEATHER_FORECAST_URL,lat,lng,{hourly:common,daily,forecast_days:7}));
        bucket.weekly = {...weatherNormalizePayload(payload,'weekly',now),lat,lng};
        changed = true;
      }
    };
    const fetchAir = async(bucket,lat,lng,need)=>{
      if(!need)return;
      if(force || !weatherSameCoords(bucket.air,lat,lng) || now-Number(bucket.air?.fetchedAt) >= WEATHER_WEEKLY_TTL_MS){
        try{
          const payload = await weatherFetchJson(weatherUrl(WEATHER_AIR_URL,lat,lng,{hourly:'us_aqi,european_aqi',forecast_days:7}));
          bucket.air = {...weatherNormalizePayload(payload,'weekly',now),lat,lng};
          changed = true;
        }catch(error){ cache.lastError=String(error && error.message || error); }
      }
    };
    await fetchWeekly(cache,home.lat,home.lng);
    await fetchAir(cache,home.lat,home.lng,weatherNeedsAir(settings));
    const weeklyExtras=extras.filter(place=>{
      const bucket=weatherEnsurePlaceBucket(cache,place.locationId);
      const displayReady=Array.isArray(bucket.weekly?.days) && bucket.weekly.days.some(day=>Number.isFinite(Number(day?.weather_code)));
      return force || !displayReady || !weatherSameCoords(bucket.weekly,place.lat,place.lng)
        || now-Number(bucket.weekly?.fetchedAt)>=WEATHER_WEEKLY_TTL_MS;
    });
    try{
      await weatherFetchPlaceBatches(WEATHER_FORECAST_URL,weeklyExtras,{hourly:common,daily,forecast_days:7},(place,payload)=>{
        const bucket=weatherEnsurePlaceBucket(cache,place.locationId);
        bucket.weekly={...weatherNormalizePayload(payload,'weekly',now),lat:place.lat,lng:place.lng};
        changed=true;
      });
    }catch(error){cache.lastError=String(error && error.message || error);}
    const airExtras=extras.filter(place=>{
      if(!weatherNeedsAir(settings,place.locationId))return false;
      const bucket=weatherEnsurePlaceBucket(cache,place.locationId);
      return force || !weatherSameCoords(bucket.air,place.lat,place.lng)
        || now-Number(bucket.air?.fetchedAt)>=WEATHER_WEEKLY_TTL_MS;
    });
    try{
      await weatherFetchPlaceBatches(WEATHER_AIR_URL,airExtras,{hourly:'us_aqi,european_aqi',forecast_days:7},(place,payload)=>{
        const bucket=weatherEnsurePlaceBucket(cache,place.locationId);
        bucket.air={...weatherNormalizePayload(payload,'weekly',now),lat:place.lat,lng:place.lng};
        changed=true;
      });
    }catch(error){cache.lastError=String(error && error.message || error);}
    const upcoming = weatherLinkedUpcomingRows(now,settings);
    const groups = new Map();
    for(const row of upcoming){
      const h = row.h || data[row.i];
      const guidance=effectiveWeatherGuidance(h,row.locationId,settings,{scheduleOptionId:row.scheduleOptionId});
      const coords = guidance.forecastLocationId
        ? weatherCoordsForLocation(guidance.forecastLocationId,settings)
        : home;
      if(!coords)continue;
      const key = coords.locationId || 'home';
      if(!groups.has(key))groups.set(key,{coords,rows:[]});
      groups.get(key).rows.push(row);
    }
    for(const [key,group] of groups){
      const bucket = key === 'home' ? cache : weatherEnsurePlaceBucket(cache,key);
      const context = weatherContextFromBucket(bucket,group.coords.lat,group.coords.lng,now);
      if(!force && !weatherNearRefreshNeeded(group.rows,data,settings,context,now))continue;
      if(!force && weatherSameCoords(bucket.near,group.coords.lat,group.coords.lng)
        && now-Number(bucket.near?.fetchedAt) < WEATHER_NEAR_TTL_MS)continue;
      const params = weatherNearParamsForRows(group.rows,now);
      try{
        const payload = await weatherFetchJson(weatherUrl(WEATHER_FORECAST_URL,group.coords.lat,group.coords.lng,{
          current:common,minutely_15:common,forecast_minutely_15:params.count
        }));
        bucket.near = {...weatherNormalizePayload(payload,'near',now),lat:group.coords.lat,lng:group.coords.lng,horizonMs:params.horizon};
        changed = true;
      }catch(error){cache.lastError=String(error && error.message || error);}
    }
    const keep = new Set(extras.map(place=>place.locationId));
    if(cache.places && typeof cache.places === 'object'){
      for(const id of Object.keys(cache.places)){
        if(!keep.has(id))delete cache.places[id];
      }
    }
    weatherCacheWrite(cache);
    weatherPrepHeaderCache(settings,cache.weekly);
    if(changed){
      _weatherRefreshLocks=weatherPlannerLocks(now);
      if(typeof sortSettings !== 'undefined')sortSettings = loadSortSettings();
      if(typeof bumpPlannerDataRevision === 'function')bumpPlannerDataRevision();
      if(typeof renderHomeIfChanged === 'function')renderHomeIfChanged(true,{__weatherChanged:true,__forceReplan:true});
      else if(typeof render === 'function')render();
      if(typeof renderWeatherControls === 'function'){
        renderWeatherControls({includeManager:Boolean(document.getElementById('weather-manager-sheet')?.classList.contains('open'))});
      }
      setTimeout(()=>{_weatherRefreshLocks=[];},0);
    }
    return changed;
  })().catch(error=>{
    const cache = weatherCacheRead();
    cache.lastError = String(error && error.message || error);
    cache.lastAttemptAt = Date.now();
    weatherCacheWrite(cache);
    weatherPrepHeaderCache(settings,cache.weekly);
    if(typeof renderWeatherControls === 'function'){
      renderWeatherControls({includeManager:Boolean(document.getElementById('weather-manager-sheet')?.classList.contains('open'))});
    }
    return false;
  }).finally(()=>{
    _weatherRefreshPromise=null;
    if(typeof syncHomeDayHeaderWeather === 'function')syncHomeDayHeaderWeather();
  });
  return _weatherRefreshPromise;
}

let _weatherLoopId = null;
function startWeatherLifecycle(){
  const tick=()=>{if(typeof document === 'undefined' || !document.hidden)void refreshWeatherForecast();};
  tick();
  if(_weatherLoopId == null)_weatherLoopId=setInterval(tick,WEATHER_NEAR_TTL_MS);
  if(typeof document !== 'undefined'){
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
    window.addEventListener('online',async()=>{
      await _weatherRefreshPromise;
      tick();
    });
  }
}
