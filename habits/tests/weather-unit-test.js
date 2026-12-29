// Display units for temperature, precipitation (snowfall follows it), and
// wind: forecast payloads stay in the metric API units (°C, mm, cm, km/h);
// only the rendered numbers convert. 'auto' infers from the home city's
// country, explicit values win. No network: a pre-normalized forecast bucket
// is seeded straight into the weather cache, so every loadSortSettings()
// rebuilds the same context.
const { chromium, BASE } = require('./helpers/planner-test-helpers');

let pass=0,fail=0;
function assert(value,message){
  if(value){pass+=1;console.log('  ok: '+message);}
  else{fail+=1;console.error('  FAIL: '+message);}
}

(async()=>{
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Berlin'});
  // Match the seeded Berlin coordinates so 09:00–11:00 is daylight.
  // Keep "happening now" rows inside one day, away from the midnight edge.
  const clock = new Date();clock.setHours(12,0,0,0);
  await page.clock.setSystemTime(clock);
  // The first-run tour closes sheets it did not ask for, so keep it out.
  await page.addInitScript(()=>localStorage.setItem('tings_coach_essentials_v2','done'));
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.goto(BASE,{waitUntil:'networkidle'});

  // Pure inference helpers.
  const helpers=await page.evaluate(()=>{
    const settings=unit=>({...DEFAULT_SORT_SETTINGS,weatherTempUnit:'auto',homeCityCountry:unit});
    function autoCheck(code){return weatherEffectiveTempUnit(settings(code));}
    return {
      us:weatherTempUnitForCountry('US'),
      usLower:weatherTempUnitForCountry('us'),
      gb:weatherTempUnitForCountry('GB'),
      empty:weatherTempUnitForCountry(''),
      autoDefault:weatherEffectiveTempUnit(settings('')),
      autoUs:weatherEffectiveTempUnit(settings('US')),
      explicitCEverywhere:weatherEffectiveTempUnit({...settings('US'),weatherTempUnit:'c'}),
      explicitFEverywhere:weatherEffectiveTempUnit({...settings('GB'),weatherTempUnit:'f'}),
      junkUnit:normalizeWeatherTempUnit('nonsense'),
      bs:autoCheck('BS'),
      mm:autoCheck('MM'),
      precipUs:weatherEffectivePrecipUnit(settings('US')),
      precipGb:weatherEffectivePrecipUnit(settings('GB')),
      precipEmpty:weatherEffectivePrecipUnit(settings('')),
      windUs:weatherEffectiveWindUnit(settings('US')),
      windGb:weatherEffectiveWindUnit(settings('GB')),
      windEmpty:weatherEffectiveWindUnit(settings('')),
      precipJunk:normalizeWeatherPrecipUnit('nonsense'),
      windJunk:normalizeWeatherWindUnit('nonsense'),
      precipExplicitIn:weatherEffectivePrecipUnit({...settings('GB'),weatherPrecipUnit:'in'}),
      windExplicitKmh:weatherEffectiveWindUnit({...settings('US'),weatherWindUnit:'kmh'}),
      lrTemp:weatherTempUnitForCountry('LR'),
      lrMeasure:weatherMeasureUnitForCountry('LR'),
      mmMeasure:weatherMeasureUnitForCountry('MM')
    };
  });
  assert(helpers.us==='f' && helpers.usLower==='f' && helpers.bs==='f' && helpers.mm==='f','Fahrenheit countries infer °F in auto mode');
  assert(helpers.gb==='c' && helpers.empty==='c' && helpers.autoDefault==='c','unknown or non-Fahrenheit countries keep the °C default');
  assert(helpers.autoUs==='f','auto resolves to °F once a US home city country is stored');
  assert(helpers.explicitCEverywhere==='c' && helpers.explicitFEverywhere==='f','an explicit unit overrides the inferred country default');
  assert(helpers.junkUnit==='auto','junk unit values normalize back to auto');
  assert(helpers.precipUs==='in' && helpers.windUs==='mph','US home cities infer inches and mph in auto mode');
  assert(helpers.precipGb==='mm' && helpers.windGb==='kmh' && helpers.precipEmpty==='mm' && helpers.windEmpty==='kmh',
    'unknown or non-measure countries keep the mm and km/h defaults');
  assert(helpers.precipJunk==='auto' && helpers.windJunk==='auto','junk precip/wind values normalize back to auto');
  assert(helpers.precipExplicitIn==='in' && helpers.windExplicitKmh==='kmh','explicit precip/wind units override the inferred country default');
  assert(helpers.lrTemp==='f' && helpers.lrMeasure==='metric' && helpers.mmMeasure==='metric',
    'Liberia and Myanmar temper in °F but stay on metric precipitation and wind');

  // Seed the persisted forecast at the home coords: daily feels-like 5–13°C,
  // hourly apparent 10–12°C across 9:00–12:00.
  const seeded=await page.evaluate(()=>{
    const now=Date.now();
    const base=dayStart(now);
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const samples=[9,10,11].map(hour=>({ts:base+hour*3600000,temperature_2m:12+hour-9,
      apparent_temperature:10+hour-9,precipitation_probability:20,precipitation:.2,
      wind_speed_10m:9,wind_gusts_10m:14,uv_index:2,weather_code:3,source:'weekly'}));
    const days=[{ts:base,key:dateKey(base),weather_code:3,temperature_2m_min:7,temperature_2m_max:14,
      apparent_temperature_min:5,apparent_temperature_max:13,precipitation_probability_max:20,
      precipitation_sum:.5,wind_speed_10m_max:9,wind_gusts_10m_max:14,uv_index_max:2}];
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify({
      weekly:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples,days}
    }));
    saveSortSettings({...loadSortSettings(),minimalMode:false,showWeatherTemperatureRanges:true,
      weatherTempUnit:'auto',homeCityName:'',homeCityCountry:'',homeCityLat:52.52,homeCityLng:13.405,
      locations:[],weatherProfiles:[]});
    // saveSortSettings strips the transient _weatherContext; loadSortSettings
    // rebuilds it from the seeded cache, so re-read before rendering.
    sortSettings=loadSortSettings();
    return {
      base,
      key:dateKey(base),
      hasContext:Boolean(loadSortSettings()._weatherContext),
      dayCount:(loadSortSettings()._weatherContext?.days || []).length
    };
  });
  assert(seeded.hasContext && seeded.dayCount===1,'seeded cache bucket rebuilds a forecast context with day summaries');

  // Default auto with no stored country must stay exactly as before: °C.
  const celsius=await page.evaluate(({base,key})=>{
    sortSettings=loadSortSettings();
    const settings=sortSettings;
    const cue=weatherDayCueHtml(base,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},settings,{data:[]});
    const sheet=renderWeatherContextSheet(weatherContextSheetModel(base,null,''))!==false
      ? document.querySelector('#weather-context-sheet').textContent : '';
    const block=overviewDayWeatherBlockHtml(key,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},[]);
    const pill=weatherPeriodPillHtml(base+9*3600000,base+12*3600000,settings,{});
    return {cue,sheet,block,pill};
  },seeded);
  assert(/5–13°/.test(celsius.cue),'default auto keeps the °C feels-like range on day cues');
  assert(/5–13°C/.test(celsius.sheet) && !/°F/.test(celsius.sheet),'default auto keeps °C in the context sheet');
  assert(/feels like 5–13°C/.test(celsius.block),'default auto keeps °C in the overview day block');
  assert(!/Fahrenheit/.test(celsius.pill),'default auto keeps Celsius wording in pill accessibility text');

  // Explicit °F converts every rendered temperature; °C data is untouched.
  const fahrenheit=await page.evaluate(({base,key})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'f'});
    sortSettings=loadSortSettings();
    const settings=sortSettings;
    const cue=weatherDayCueHtml(base,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},settings,{data:[]});
    const sheet=renderWeatherContextSheet(weatherContextSheetModel(base,null,''))!==false
      ? document.querySelector('#weather-context-sheet').textContent : '';
    const block=overviewDayWeatherBlockHtml(key,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},[]);
    const longPill=weatherPeriodPillHtml(base+9*3600000,base+12*3600000,settings,{});
    const storedDaily=loadSortSettings()._weatherContext.days[0].apparent_temperature_max;
    return {cue,sheet,block,longPill,storedDaily};
  },seeded);
  assert(/41–55°/.test(fahrenheit.cue),'°F converts the feels-like range (5–13°C → 41–55°F)');
  assert(!/5–13°/.test(fahrenheit.cue),'°F mode no longer shows the °C numbers');
  assert(/41–55°F/.test(fahrenheit.sheet) && !/5–13°C/.test(fahrenheit.sheet),'context sheet labels the range °F');
  assert(/feels like 41–55°F/.test(fahrenheit.block),'overview day block labels the range °F');
  assert(/Fahrenheit/.test(fahrenheit.longPill) && /50–54°/.test(fahrenheit.longPill),'period pills convert numbers and accessibility wording (10–12°C → 50–54°F)');
  assert(fahrenheit.storedDaily===13,'the stored forecast stays °C — conversion is display-only');

  // Auto + a stored US country resolves to °F without an explicit override.
  const autoUs=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'auto',homeCityName:'New York',homeCityCountry:'US'});
    sortSettings=loadSortSettings();
    return {
      range:weatherTemperatureRange(weatherDaySummary(sortSettings._weatherContext,base,sortSettings)),
      word:weatherTempUnitWord()
    };
  },seeded);
  assert(/41–55°/.test(autoUs.range) && autoUs.word==='Fahrenheit','auto + US home city renders Fahrenheit with no explicit override');

  // Settings segs: state syncs, taps persist, and auto explains its inference.
  const seg=await page.evaluate(()=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'auto',weatherPrecipUnit:'auto',weatherWindUnit:'auto',homeCityCountry:'',homeCityName:''});
    openSheet('settings-sheet');
    syncSettingsControls();
    const body=$('settings-weather-body');
    if(body && body.hidden)$('settings-weather-head').click();
    const onValue=segId=>[...document.querySelectorAll(`#${segId} .seg-opt`)]
      .find(btn=>btn.classList.contains('on'))?.dataset.segValue || '';
    const autoOn=onValue('weather-temp-unit-seg');
    const autoHint=$('weather-temp-unit-hint').textContent;
    document.querySelector('#weather-temp-unit-seg [data-seg-value="f"]').click();
    const savedF=loadSortSettings().weatherTempUnit;
    const fOn=onValue('weather-temp-unit-seg');
    const fHint=$('weather-temp-unit-hint').textContent;
    document.querySelector('#weather-temp-unit-seg [data-seg-value="c"]').click();
    const savedC=loadSortSettings().weatherTempUnit;
    const precipAutoOn=onValue('weather-precip-unit-seg');
    const precipAutoHint=$('weather-precip-unit-hint').textContent;
    const windAutoOn=onValue('weather-wind-unit-seg');
    const windAutoHint=$('weather-wind-unit-hint').textContent;
    document.querySelector('#weather-precip-unit-seg [data-seg-value="in"]').click();
    const precipSavedIn=loadSortSettings().weatherPrecipUnit;
    const precipInHint=$('weather-precip-unit-hint').textContent;
    document.querySelector('#weather-wind-unit-seg [data-seg-value="mph"]').click();
    const windSavedMph=loadSortSettings().weatherWindUnit;
    const windMphHint=$('weather-wind-unit-hint').textContent;
    document.querySelector('#weather-precip-unit-seg [data-seg-value="auto"]').click();
    document.querySelector('#weather-wind-unit-seg [data-seg-value="auto"]').click();
    const precipReset=loadSortSettings().weatherPrecipUnit;
    const windReset=loadSortSettings().weatherWindUnit;
    return {autoOn,autoHint,savedF,fOn,fHint,savedC,precipAutoOn,precipAutoHint,windAutoOn,windAutoHint,
      precipSavedIn,precipInHint,windSavedMph,windMphHint,precipReset,windReset};
  });
  assert(seg.autoOn==='auto','the unit segment defaults to auto');
  assert(/°C/.test(seg.autoHint) && !/°F/.test(seg.autoHint),'auto hint admits it falls back to °C while no country is known');
  assert(seg.savedF==='f' && seg.fOn==='f','tapping °F persists and reflects immediately');
  assert(/°F/.test(seg.fHint) && /°C/.test(seg.fHint),'the hint names the active unit and the stored °C data');
  assert(seg.savedC==='c','tapping °C persists too');
  assert(seg.precipAutoOn==='auto' && seg.windAutoOn==='auto','precipitation and wind segments default to auto');
  assert(/snowfall follows this setting/.test(seg.precipAutoHint) && /mm/.test(seg.precipAutoHint),
    'the precipitation auto hint names the mm default and the snowfall coupling');
  assert(/km\/h/.test(seg.windAutoHint),'the wind auto hint names the km/h default');
  assert(seg.precipSavedIn==='in' && /showing in everywhere/.test(seg.precipInHint) && /snowfall follows this setting/.test(seg.precipInHint),
    'tapping in persists and the hint keeps the snowfall note');
  assert(seg.windSavedMph==='mph' && /showing mph everywhere/.test(seg.windMphHint) && /km\/h/.test(seg.windMphHint),
    'tapping mph persists and the hint names the stored km/h data');
  assert(seg.precipReset==='auto' && seg.windReset==='auto','tapping auto restores inference for both new segments');

  // Metric drill-down: summary cards with hourly data are buttons that open
  // the stacked hourly sheet for the day the context sheet is showing.
  const drill=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c'});
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    const cards=[...document.querySelectorAll('#weather-context-content [data-weather-metric]')]
      .map(btn=>btn.dataset.weatherMetric);
    const tempBtn=document.querySelector('[data-weather-metric="temp"]');
    const tempIsButton=Boolean(tempBtn && tempBtn.tagName==='BUTTON');
    tempBtn.click();
    const open=document.getElementById('weather-metric-sheet').classList.contains('open');
    const title=document.getElementById('weather-metric-title').textContent;
    const eyebrow=document.getElementById('weather-metric-eyebrow').textContent;
    const stats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const chart=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    const chartHasLineAndArea=Boolean(chart?.querySelector('path.line') && chart?.querySelector('path.area'));
    const firstDotTitle=chart?.querySelector('circle')?.getAttribute('title') || '';
    const legend=document.querySelector('#weather-metric-content .weather-metric-legend')?.textContent || '';
    document.getElementById('weather-metric-done').click();
    const metricClosed=!document.getElementById('weather-metric-sheet').classList.contains('open');
    const contextStillOpen=document.getElementById('weather-context-sheet').classList.contains('open');
    return {cards,tempIsButton,open,title,eyebrow,stats,chartHasLineAndArea,firstDotTitle,legend,metricClosed,contextStillOpen};
  },seeded);
  assert(drill.cards.includes('temp') && drill.cards.includes('precip')
    && drill.cards.includes('wind') && drill.cards.includes('uv'),'all four seeded metric cards are tappable');
  assert(drill.tempIsButton,'the feels-like card renders as a button');
  assert(drill.open && drill.title==='feels like' && drill.eyebrow==='hourly forecast',
    'tapping feels-like opens the hourly sheet titled feels like');
  assert(drill.chartHasLineAndArea,'the feels-like sheet opens with an SVG trend chart');
  assert(/coolest\s*10°/.test(drill.stats.join(' ')) && /warmest\s*12°/.test(drill.stats.join(' ')),
    'stat chips name the °C coolest and warmest feels-like extremes');
  assert(/feels like/.test(drill.legend) && /actual/.test(drill.legend),'the temp chart legend explains both lines');
  assert(drill.metricClosed && drill.contextStillOpen,'done closes the hourly sheet but keeps the context sheet open');

  // Agenda comparison: all timed agenda rows are available in a dedicated
  // vertical day view, even when the item explicitly has no weather guidance.
  // Names, exact times, and weather are printed without requiring selection.
  const agendaCompare=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c',blockedTimes:[]});
    sortSettings=loadSortSettings();
    const walk={hid:'walk',name:'Park walk',type:'habit',target:1,weatherProfileMode:'none'};
    const day={dayBase:base,dayKey:dateKey(base),isToday:true,timeline:[
      {kind:'fill',h:walk,i:0,start:base+9.5*3600000,end:base+10.5*3600000}
    ]};
    openWeatherContextSheet(base,day,'');
    document.querySelector('[data-weather-metric="temp"]').click();
    const button=document.getElementById('weather-metric-agenda');
    const offered=!button.hidden && /day × weather/.test(button.textContent);
    const cleanBefore=!document.querySelector('#weather-metric-content .weather-agenda-vertical');
    button.click();
    const compared=document.getElementById('weather-agenda-sheet').classList.contains('open');
    const items=document.querySelectorAll('#weather-agenda-content .weather-agenda-item').length;
    const label=document.querySelector('.weather-agenda-item b')?.textContent || '';
    const detail=document.querySelector('.weather-agenda-item small')?.textContent || '';
    const vertical=document.querySelector('.weather-agenda-vertical');
    const trace=document.querySelector('.weather-agenda-weather-svg .trace');
    const metricButtons=document.querySelectorAll('#weather-agenda-metrics button').length;
    document.getElementById('weather-agenda-done').click();
    const hiddenAgain=!document.getElementById('weather-agenda-sheet').classList.contains('open');
    const chartStillOpen=document.getElementById('weather-metric-sheet').classList.contains('open');
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return {offered,cleanBefore,compared,items,label,detail,height:vertical?.getBoundingClientRect().height || 0,trace:Boolean(trace),metricButtons,hiddenAgain,chartStillOpen};
  },seeded);
  assert(agendaCompare.offered && agendaCompare.cleanBefore,'a timed day offers a dedicated comparison without cluttering the default chart');
  assert(agendaCompare.compared && agendaCompare.items===1 && agendaCompare.height>=110 && agendaCompare.trace,
    'day × weather opens a tall time-aligned agenda and weather trace');
  assert(agendaCompare.label==='Park walk' && /9:30 AM–10:30 AM/.test(agendaCompare.detail) && /feels\s+10–11°C/.test(agendaCompare.detail),
    'the agenda block directly prints its name, exact interval, and weather across that interval');
  assert(agendaCompare.metricButtons===4,'the dedicated comparison can switch among all four weather measures');
  assert(agendaCompare.hiddenAgain && agendaCompare.chartStillOpen,'back to chart closes only the comparison and preserves the hourly chart');

  const denseAgenda=await page.evaluate(({base})=>{
    // Today's comparison anchors its domain to the now line, so freeze the
    // clock mid-agenda: otherwise a suite run between midnight and 09:00
    // drags the domain below the packed day and shifts every proportional top.
    const realNow=Date.now;
    const bucketBefore=localStorage.getItem(WEATHER_CACHE_KEY);
    Date.now=()=>base+10.5*3600000;
    try{
      // Re-freshen the seeded fetch against the frozen clock: the context
      // expires once the fetch is more than 8h old (weatherDaySummary).
      const bucket=JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY) || 'null');
      if(bucket?.weekly){
        bucket.weekly.fetchedAt=Date.now()-600000;
        localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify(bucket));
      }
      saveSortSettings({...loadSortSettings(),blockedTimes:[]});
      sortSettings=loadSortSettings();
      const timeline=Array.from({length:12},(_,i)=>({
        kind:'fill',start:base+(9+i*.25)*3600000,end:base+(9+(i+1)*.25)*3600000,
        h:{hid:`dense-${i}`,name:`Packed item ${i+1}`,type:'habit',target:1,weatherProfileMode:'none'}
      }));
      openWeatherContextSheet(base,{dayBase:base,dayKey:dateKey(base),isToday:true,timeline},'');
      document.querySelector('[data-weather-metric="temp"]').click();
      document.getElementById('weather-metric-agenda').click();
      const track=document.querySelector('.weather-agenda-vertical');
      const blocks=[...track.querySelectorAll('.weather-agenda-item')];
      const height=Math.round(track.getBoundingClientRect().height);
      const names=blocks.map(block=>block.querySelector('b')?.textContent || '');
      const directDetails=blocks.every(block=>/\d{1,2}(?::\d{2})? [AP]M–\d{1,2}(?::\d{2})? [AP]M · feels/.test(block.querySelector('small')?.textContent || ''));
      const tenthTop=parseFloat(blocks[9].style.top);
      document.querySelector('[data-weather-agenda-metric="precip"]').click();
      const rainHours=document.querySelectorAll('.weather-agenda-rain-hour').length;
      document.getElementById('weather-agenda-done').click();
      document.getElementById('weather-metric-close').click();
      document.getElementById('weather-context-done').click();
      return {blocks:blocks.length,height,names,directDetails,tenthTop,rainHours};
    }finally{
      Date.now=realNow;
      // The frozen fetchedAt sits ~8h before the real clock, which would
      // expire the forecast for every later section — restore the bucket.
      if(bucketBefore!=null)localStorage.setItem(WEATHER_CACHE_KEY,bucketBefore);
      sortSettings=loadSortSettings();
    }
  },seeded);
  assert(denseAgenda.blocks===12 && denseAgenda.height>=330 && denseAgenda.names.includes('Packed item 10'),
    'a packed day expands vertically so all twelve item names remain directly visible');
  assert(denseAgenda.directDetails && Math.abs(denseAgenda.tenthTop-252)<2,
    'packed items directly print their time/weather and retain exact proportional positions');
  assert(denseAgenda.rainHours>=3,'switching to rain replaces the trace with aligned hourly probability bands');

  // Busy (blocked) times belong in the comparison: sleep anchored at midnight
  // must widen the chart's domain so the block is reachable by scrolling, and
  // very short items must grow to a readable height without covering the next
  // block in the same lane.
  const busyAndTiny=await page.evaluate(({base})=>{
    const timeline=[
      {kind:'blocked',label:'sleep',start:base,end:base+5*3600000,locationId:null},
      {kind:'fill',start:base+9*3600000,end:base+9*3600000+5*60000,
        h:{hid:'tiny-a',name:'Quick check',type:'habit',target:1,weatherProfileMode:'none'}},
      {kind:'fill',start:base+9*3600000+5*60000,end:base+9*3600000+10*60000,
        h:{hid:'tiny-b',name:'Quick follow-up',type:'habit',target:1,weatherProfileMode:'none'}},
      {kind:'fill',start:base+10*3600000,end:base+10.5*3600000,
        h:{hid:'normal-c',name:'Midmorning read',type:'habit',target:1,weatherProfileMode:'none'}}
    ];
    openWeatherContextSheet(base,{dayBase:base,dayKey:dateKey(base),isToday:true,timeline},'');
    document.querySelector('[data-weather-metric="temp"]').click();
    document.getElementById('weather-metric-agenda').click();
    const track=document.querySelector('.weather-agenda-vertical');
    const blocks=[...track.querySelectorAll('.weather-agenda-item')];
    const itemsWidth=track.querySelector('.weather-agenda-items').getBoundingClientRect().width;
    const read=block=>block ? {
      cls:block.className,
      label:block.querySelector('b')?.textContent || '',
      aria:block.getAttribute('aria-label') || '',
      height:parseFloat(block.style.height),
      widthRatio:block.getBoundingClientRect().width/itemsWidth
    } : {cls:'',label:'',aria:'',height:0,widthRatio:0};
    const found={
      sleep:read(blocks.find(block=>block.classList.contains('blocked'))),
      tinyA:read(blocks[1]),tinyB:read(blocks[2]),normal:read(blocks[3])
    };
    const overview=document.querySelector('.weather-agenda-overview b')?.textContent || '';
    const firstHour=track.querySelector('.weather-agenda-hour')?.textContent || '';
    const chartHeight=Math.round(track.getBoundingClientRect().height);
    const homePresent=Boolean(document.getElementById('weather-agenda-home'));
    document.getElementById('weather-agenda-home').click();
    const homeClosesAll=!document.getElementById('weather-agenda-sheet').classList.contains('open')
      && !document.getElementById('weather-metric-sheet').classList.contains('open')
      && !document.getElementById('weather-context-sheet').classList.contains('open');
    return {found,overview,firstHour,chartHeight,homePresent,homeClosesAll};
  },seeded);
  assert(busyAndTiny.found.sleep.cls.includes('blocked') && busyAndTiny.found.sleep.label==='sleep'
    && /^busy time sleep/.test(busyAndTiny.found.sleep.aria),
    'blocked times render as distinct busy blocks whose accessibility name says busy time');
  assert(/3 items · 1 busy time/.test(busyAndTiny.overview),'the overview separates items from busy times');
  assert(busyAndTiny.firstHour==='12AM' && busyAndTiny.chartHeight>=1000,
    'a midnight sleep block pulls the chart domain up to 12AM so earlier hours are scrollable');
  assert(busyAndTiny.found.tinyA.height>=19 && busyAndTiny.found.tinyA.height<40,
    'a tiny item wedged against the next block takes its own lane and still grows tall enough for its name');
  assert(busyAndTiny.found.tinyA.widthRatio<0.6 && busyAndTiny.found.tinyB.widthRatio<0.6,
    'the overlapping tiny pair keeps sharing the column side by side at half width');
  assert(busyAndTiny.found.sleep.widthRatio>0.9 && busyAndTiny.found.normal.widthRatio>0.9,
    'blocks with no neighbour beside them stretch across the free lanes instead of hugging the left half');
  assert(busyAndTiny.found.tinyB.height>=22 && busyAndTiny.found.tinyB.height<40,
    'a tiny item with free room below grows tall enough to print its name');
  assert(busyAndTiny.found.normal.height>=50,'ordinary items keep their proportional height');
  assert(busyAndTiny.homePresent && busyAndTiny.homeClosesAll,
    'home exits the whole comparison → hourly → context stack at once');

  // Home's displayed timeline carries no blocked rows — the comparison must
  // resolve them from settings itself, and skip them when none are defined.
  const busyFromSettings=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),blockedTimes:[{label:'sleep',days:[],start:23*60,end:24*60}]});
    sortSettings=loadSortSettings();
    const day={dayBase:base,dayKey:dateKey(base),isToday:true,timeline:[
      {kind:'fill',start:base+9*3600000,end:base+10*3600000,
        h:{hid:'walk',name:'Park walk',type:'habit',target:1,weatherProfileMode:'none'}}
    ]};
    const withBlock=weatherAgendaComparisonRows(base,day,[]);
    saveSortSettings({...loadSortSettings(),blockedTimes:[]});
    sortSettings=loadSortSettings();
    const withoutBlock=weatherAgendaComparisonRows(base,day,[]);
    return {
      withBlock:withBlock.map(row=>({blocked:row.blocked,label:row.label,start:startOfDayOffset(row.start,base)})),
      withoutCount:withoutBlock.length
    };
    function startOfDayOffset(ts,dayBase){return Math.round((ts-dayBase)/60000);}
  },seeded);
  assert(busyFromSettings.withBlock.length===2
    && busyFromSettings.withBlock[1].blocked===true
    && busyFromSettings.withBlock[1].label==='sleep'
    && busyFromSettings.withBlock[1].start===23*60
    && busyFromSettings.withBlock[0].blocked===false,
    'busy times absent from the day timeline are pulled from settings and sorted into the day');
  assert(busyFromSettings.withoutCount===1,'no configured busy times keeps the comparison items-only');

  // Today's comparison is anchored to the current time: a now line marks the
  // position on the chart, the block it falls inside reads as happening now,
  // and the sheet opens scrolled so the line sits under the sticky head. The
  // marker only exists when the render carries a current timestamp, so other
  // days keep the plain top-down view.
  const agendaNow=await page.evaluate(async ({base})=>{
    const now=Date.now();
    const dayRows=[{start:base+9*3600000,end:base+10*3600000,label:'X',hid:'',kind:'fill',blocked:false}];
    const htmlPlain=weatherAgendaTimelineHtml(dayRows,{timezone:''},'temp',[],null);
    const htmlNow=weatherAgendaTimelineHtml(dayRows,{timezone:''},'temp',[],base+9.5*3600000);
    const timeline=[
      {kind:'fill',start:base+9*3600000,end:base+9.5*3600000,
        h:{hid:'morning',name:'Morning run',type:'habit',target:1,weatherProfileMode:'none'}},
      {kind:'fill',start:now-30*60000,end:now+30*60000,
        h:{hid:'current',name:'Deep work',type:'habit',target:1,weatherProfileMode:'none'}}
    ];
    openWeatherContextSheet(base,{dayBase:base,dayKey:dateKey(base),isToday:true,timeline},'');
    document.querySelector('[data-weather-metric="temp"]').click();
    document.getElementById('weather-metric-agenda').click();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const content=document.getElementById('weather-agenda-content');
    const line=document.querySelector('.weather-agenda-now');
    const current=document.querySelector('.weather-agenda-item.current');
    const track=document.querySelector('.weather-agenda-vertical');
    const result={
      plainMarker:htmlPlain.includes('weather-agenda-now'),
      nowMarker:htmlNow.includes('weather-agenda-now'),
      hasLine:Boolean(line),
      lineText:line ? line.textContent.trim() : '',
      offset:line ? line.getBoundingClientRect().top-content.getBoundingClientRect().top : -1,
      scrolled:content.scrollTop,
      maxScroll:content.scrollHeight-content.clientHeight,
      viewport:content.clientHeight,
      currentLabel:current ? current.querySelector('b')?.textContent || '' : '',
      currentAria:current?.getAttribute('aria-label') || ''
    };
    document.getElementById('weather-agenda-done').click();
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return result;
  },seeded);
  assert(!agendaNow.plainMarker && agendaNow.nowMarker,
    'the now marker renders only when the comparison carries a current timestamp');
  assert(agendaNow.hasLine && /^now · \d{1,2}:\d{2} [AP]M$/.test(agendaNow.lineText),
    'today’s comparison draws a labelled now line at the current time');
  const anchored=Math.abs(agendaNow.offset-31)<=12;
  const clamped=Math.abs(agendaNow.scrolled-agendaNow.maxScroll)<=1
    && agendaNow.offset>0 && agendaNow.offset<agendaNow.viewport;
  assert(anchored || clamped,
    'opening today’s comparison starts at the now position — anchored under the sticky head when the day continues below, fully scrolled toward it otherwise');
  assert(agendaNow.currentLabel==='Deep work' && /happening now/.test(agendaNow.currentAria),
    'the block containing the current time is highlighted as happening now');

  // The narrow comparison traces use semantic value colour, subtle zones,
  // and a filled ribbon instead of one flat-colour legacy line.
  const comparisonColour=await page.evaluate(({base})=>{
    const uvRows=[
      {ts:base+9*3600000,uv_index:1},
      {ts:base+10*3600000,uv_index:5},
      {ts:base+11*3600000,uv_index:9},
      {ts:base+12*3600000,uv_index:12}
    ];
    const html=weatherAgendaTraceHtml('uv',uvRows,base+9*3600000,base+13*3600000,320);
    const host=document.createElement('div');
    host.innerHTML=html;
    const svg=host.querySelector('svg');
    return {
      zones:svg.querySelectorAll('.trace-zone').length,
      ribbon:Boolean(svg.querySelector('.trace-area')),
      halo:Boolean(svg.querySelector('.trace-halo')),
      gradientStroke:svg.querySelector('.trace')?.getAttribute('stroke') || '',
      dotTones:[...svg.querySelectorAll('.trace-dot')].map(dot=>dot.getAttribute('class')),
      aria:svg.getAttribute('aria-label') || '',
      uvLow:weatherMetricTone('uv',1),uvHigh:weatherMetricTone('uv',9),
      windLow:weatherMetricTone('wind',8),windHigh:weatherMetricTone('wind',48),
      tempLow:weatherMetricTone('temp',-4),tempHigh:weatherMetricTone('temp',35)
    };
  },seeded);
  assert(comparisonColour.zones>=4 && comparisonColour.ribbon && comparisonColour.halo
    && /^url\(#weather-agenda-gradient-uv\)$/.test(comparisonColour.gradientStroke),
    'comparison line charts use zoned gradient ribbons with a clean halo');
  assert(comparisonColour.dotTones.some(value=>/tone-green/.test(value))
    && comparisonColour.dotTones.some(value=>/tone-red/.test(value))
    && comparisonColour.dotTones.some(value=>/tone-purple/.test(value)),
    'UV points change colour from low through high and extreme');
  assert(comparisonColour.uvLow==='green' && comparisonColour.uvHigh==='red'
    && comparisonColour.windLow==='green' && comparisonColour.windHigh==='orange'
    && comparisonColour.tempLow==='blue' && comparisonColour.tempHigh==='red'
    && /colour indicates low to high/.test(comparisonColour.aria),
    'temperature, wind, and UV share explicit low-to-high visual semantics');

  // Open-time weather starts hidden; the sheet header's cloud toggle reveals
  // four compact controls that overlay chosen measures on one shared clock.
  const freeWeather=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c'});
    sortSettings=loadSortSettings();
    const info={
      windowStart:base+9*3600000,windowEnd:base+12*3600000,
      gaps:[{start:base+9*3600000,end:base+10*3600000},{start:base+11*3600000,end:base+12*3600000}],
      busy:[{start:base+10*3600000,end:base+11*3600000}],
      totalFreeMinutes:120,largestGapMinutes:60,nextGapStart:base+9*3600000
    };
    const panel=renderFreePanel(info);
    document.body.appendChild(panel);
    const context=panel.querySelector('.free-weather-context');
    const headerButton=document.getElementById('free-time-weather');
    const initialCharts=context.querySelectorAll('.free-weather-chart').length;
    const compact=context.hidden && !context.textContent.trim()
      && !headerButton.hidden && headerButton.getAttribute('aria-expanded')==='false'
      && !context.querySelector('.free-weather-picker');
    headerButton.click();
    const choices=context.querySelectorAll('[data-free-weather-metric]').length;
    const initialCount=context.querySelector('.free-weather-head em')?.textContent || '';
    context.querySelector('[data-free-weather-metric="precip"]').click();
    const oneChart=context.querySelectorAll('.free-weather-chart').length;
    context.querySelector('[data-free-weather-metric="temp"]').click();
    const twoCharts=context.querySelectorAll('.free-weather-chart').length;
    const overlayed=Boolean(context.querySelector('.free-weather-chart.is-overlay .overlay-bar.series-precip'))
      && Boolean(context.querySelector('.free-weather-chart.is-overlay .overlay-line.series-temp'));
    const disabledAtMax=context.querySelectorAll('[data-free-weather-metric]:disabled').length;
    context.querySelector('[data-free-weather-metric="wind"]').click();
    const threeStillOne=context.querySelectorAll('.free-weather-chart').length;
    context.querySelector('[data-free-weather-metric="wind"]').click();
    const start=panel.querySelector('.free-fit-start');
    const end=panel.querySelector('.free-fit-end');
    start.value='09:30';
    start.dispatchEvent(new Event('input',{bubbles:true}));
    end.value='10:30';
    end.dispatchEvent(new Event('input',{bubbles:true}));
    const linkedSelection={
      dayMap:panel.querySelector('.free-day-strip')?.classList.contains('has-selection'),
      dayMapCopy:panel.querySelector('.free-day-focus')?.textContent || '',
      bands:context.querySelectorAll('.free-weather-selection-band').length,
      edges:context.querySelectorAll('.free-weather-selection-edge').length,
      focusHead:context.querySelector('.free-weather-head small')?.textContent || '',
      focusedCaptions:[...context.querySelectorAll('.free-weather-chart figcaption b')].map(node=>node.textContent),
      tones:[...context.querySelectorAll('.free-weather-chart')].map(node=>node.dataset.selectionTone)
    };
    const busyMasks=[...context.querySelectorAll('.free-weather-chart')]
      .map(chart=>chart.querySelectorAll('.free-weather-busy').length);
    const heights=[...context.querySelectorAll('.free-weather-chart svg')]
      .map(svg=>Math.round(svg.getBoundingClientRect().height));
    const kept=context.getWeatherView();
    context.querySelector('[data-free-weather-metric="precip"]').click();
    const afterRemove=context.querySelectorAll('.free-weather-chart').length;
    const enabledAfterRemove=context.querySelectorAll('[data-free-weather-metric]:not(:disabled)').length;
    context.remove();
    context.querySelector('[data-free-weather-metric="temp"]').click();
    const allOff=context.querySelectorAll('.free-weather-chart').length;
    const compactAgain=context.hidden && !context.textContent.trim()
      && headerButton.getAttribute('aria-expanded')==='false'
      && !context.querySelector('.free-weather-picker');
    const restored=renderFreeTimeWeatherContext(info,{weatherKeys:kept.weatherKeys,weatherOpen:true});
    document.body.appendChild(restored);
    const restoredKeys=[...restored.querySelectorAll('[data-free-weather-metric][aria-pressed="true"]')]
      .map(btn=>btn.dataset.freeWeatherMetric);
    restored.remove();
    panel.remove();
    return {initialCharts,compact,initialCount,choices,oneChart,twoCharts,overlayed,threeStillOne,disabledAtMax,linkedSelection,busyMasks,heights,afterRemove,enabledAfterRemove,allOff,compactAgain,kept,restoredKeys};
  },seeded);
  assert(freeWeather.initialCharts===0 && freeWeather.compact && freeWeather.initialCount==='0/4',
    'weather context stays hidden until the header cloud toggle opens it');
  assert(freeWeather.choices===4 && freeWeather.oneChart===1 && freeWeather.twoCharts===1 && freeWeather.overlayed
    && freeWeather.threeStillOne===1 && freeWeather.disabledAtMax===0,
    'open time overlays every chosen measure on one chart instead of stacking a two-chart maximum');
  assert(freeWeather.busyMasks.every(count=>count===1) && freeWeather.heights.every(height=>height<=60),
    'the overlay chart stays short and shades the same occupied time span');
  assert(freeWeather.linkedSelection.dayMap && /9:30.*10:30/i.test(freeWeather.linkedSelection.dayMapCopy)
    && freeWeather.linkedSelection.bands===1 && freeWeather.linkedSelection.edges===2
    && /9:30.*10:30/i.test(freeWeather.linkedSelection.focusHead)
    && freeWeather.linkedSelection.focusedCaptions.some(copy=>/20%/.test(copy))
    && freeWeather.linkedSelection.focusedCaptions.some(copy=>/10–11°C/.test(copy))
    && freeWeather.linkedSelection.tones.every(tone=>tone==='active'),
    `changing the time fields links one exact focus window across the day map and the weather overlay (${JSON.stringify(freeWeather.linkedSelection)})`);
  assert(freeWeather.afterRemove===1 && freeWeather.enabledAfterRemove===4,
    'removing one overlay immediately makes every weather choice available again');
  assert(freeWeather.allOff===0 && freeWeather.compactAgain,
    'removing the final chart folds weather context away behind the header toggle');
  assert(freeWeather.kept.weatherKeys.includes('precip') && freeWeather.kept.weatherKeys.includes('temp')
    && freeWeather.restoredKeys.includes('precip') && freeWeather.restoredKeys.includes('temp'),
    'chosen overlay graphs can be restored when the open-time day changes');

  // °F converts the chart labels and stats too; each metric gets its own shape.
  const drillF=await page.evaluate(()=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'f'});
    sortSettings=loadSortSettings();
    document.querySelector('[data-weather-metric="temp"]').click();
    const tempStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const tempMarks=[...document.querySelectorAll('#weather-metric-content svg .mark')].map(m=>m.textContent);
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="wind"]').click();
    const windTitle=document.getElementById('weather-metric-title').textContent;
    const windStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const windBars=document.querySelectorAll('#weather-metric-content svg rect.bar').length;
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="precip"]').click();
    const precipStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const precipBars=document.querySelectorAll('#weather-metric-content svg rect.bar').length;
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    const allClosed=!document.getElementById('weather-context-sheet').classList.contains('open');
    return {tempStats,tempMarks,windTitle,windStats,windBars,precipStats,precipBars,allClosed};
  });
  assert(/coolest\s*50°/.test(drillF.tempStats.join(' ')) && /warmest\s*54°/.test(drillF.tempStats.join(' ')),
    '°F converts the stat chips (10–12°C → 50–54°F)');
  assert(drillF.tempMarks.includes('50°') && drillF.tempMarks.includes('54°'),'°F converts the on-chart callouts');
  assert(drillF.windTitle==='wind' && /wind\s*up\s*to\s*9\s*km\/h/.test(drillF.windStats.join(' '))
    && /gusts\s*up\s*to\s*14\s*km\/h/.test(drillF.windStats.join(' ')),'wind stats pair the peak speed with the gust figure');
  assert(drillF.windBars===0,'wind renders as a line, not bars');
  assert(/chance\s*up\s*to\s*20%/.test(drillF.precipStats.join(' ')) && /total\s*0\.6\s*mm/.test(drillF.precipStats.join(' ')),
    'precipitation stats pair the chance with the total');
  assert(drillF.precipBars===3,'precipitation renders as one bar per hour');
  assert(drillF.allClosed,'done on the context sheet closes everything');

  // Precipitation + wind imperial mode: every rendered speed and amount
  // converts at the last formatting step; the stored forecast stays metric.
  const imperial=await page.evaluate(({base,key})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c',weatherPrecipUnit:'in',weatherWindUnit:'mph'});
    sortSettings=loadSortSettings();
    const settings=sortSettings;
    const cue=weatherDayCueHtml(base,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},settings,{data:[]});
    const sheet=renderWeatherContextSheet(weatherContextSheetModel(base,null,''))!==false
      ? document.querySelector('#weather-context-sheet').textContent : '';
    const block=overviewDayWeatherBlockHtml(key,{dayBase:base,dayKey:key,isToday:true,timeline:[],homeDisplayedTimeline:[]},[]);
    const pill=weatherPeriodPillHtml(base+9*3600000,base+12*3600000,settings,{});
    const storedDaily=loadSortSettings()._weatherContext.days[0];
    return {
      conversions:{wind:weatherWindConverted(9),mm:weatherPrecipConverted(25.4),cm:weatherSnowConverted(2.54)},
      snowUnit:weatherSnowUnitLabel(),
      cue,sheet,block,pill,
      storedWind:storedDaily.wind_speed_10m_max,storedPrecip:storedDaily.precipitation_sum
    };
  },seeded);
  assert(Math.abs(imperial.conversions.wind-5.592)<0.001 && imperial.conversions.mm===1 && imperial.conversions.cm===1,
    '9 km/h converts to ~5.59 mph; 25.4 mm and 2.54 cm convert to exactly 1 in');
  assert(imperial.snowUnit==='in','snowfall follows the precipitation setting (inches)');
  assert(/6 mph wind/.test(imperial.cue) && !/km\/h/.test(imperial.cue),'mph converts the day-cue wind detail (9 km/h → 6 mph)');
  assert(/6 mph/.test(imperial.sheet) && /gusts 9/.test(imperial.sheet) && /0 in/.test(imperial.sheet) && !/km\/h/.test(imperial.sheet),
    'context sheet cards convert wind, gusts, and the mm total (0.6 mm → 0 in)');
  assert(/6 mph wind/.test(imperial.block),'overview day block converts the wind detail');
  assert(/6 mph wind/.test(imperial.pill),'period pills convert the wind accessibility detail');
  assert(imperial.storedWind===9 && imperial.storedPrecip===0.5,'the stored forecast stays km/h and mm — conversion is display-only');

  // Auto + a stored US country resolves to inches and mph with no override;
  // Liberia stays on metric measures even though it tempers in Fahrenheit.
  const imperialAuto=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherPrecipUnit:'auto',weatherWindUnit:'auto',homeCityName:'New York',homeCityCountry:'US'});
    sortSettings=loadSortSettings();
    const cue=weatherDayCueHtml(base,{dayBase:base,dayKey:dateKey(base),isToday:true,timeline:[],homeDisplayedTimeline:[]},sortSettings,{data:[]});
    return {cue,wind:weatherWindUnitLabel(),precip:weatherPrecipUnitLabel(),snow:weatherSnowUnitLabel()};
  },seeded);
  assert(imperialAuto.wind==='mph' && imperialAuto.precip==='in' && imperialAuto.snow==='in',
    'auto + US home city resolves mph, inches, and snowfall in inches');
  assert(/mph wind/.test(imperialAuto.cue),'auto + US renders mph on day cues with no explicit override');

  // The hourly drill-down converts its stats, marks, and readout too.
  const imperialDrill=await page.evaluate(({base})=>{
    openWeatherContextSheet(base,null,'');
    document.querySelector('[data-weather-metric="wind"]').click();
    const windStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const windMarks=[...document.querySelectorAll('#weather-metric-content svg .mark')].map(m=>m.textContent);
    const windReadout=document.getElementById('weather-metric-readout').textContent.replace(/\s+/g,' ').trim();
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="precip"]').click();
    const precipStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    // Reset to the metric defaults (no stored country) for the later blocks.
    saveSortSettings({...loadSortSettings(),weatherPrecipUnit:'auto',weatherWindUnit:'auto',homeCityName:'',homeCityCountry:''});
    sortSettings=loadSortSettings();
    return {windStats,windMarks,windReadout,precipStats};
  },seeded);
  assert(/wind\s*up\s*to\s*6\s*mph/.test(imperialDrill.windStats.join(' ')) && /gusts\s*up\s*to\s*9\s*mph/.test(imperialDrill.windStats.join(' ')),
    'wind stat chips pair the mph peak with the mph gust figure (9/14 km/h → 6/9 mph)');
  assert(imperialDrill.windMarks.includes('6'),'mph converts the on-chart wind callout');
  assert(/6 mph/.test(imperialDrill.windReadout) && /gusts/.test(imperialDrill.windReadout),'the wind readout pairs mph speed with gusts');
  assert(/total\s*0\s*in/.test(imperialDrill.precipStats.join(' ')),'the precipitation total chip converts mm → in');

  // Interactive scrub: pointer drags and arrow keys move the crosshair and
  // readout; temp/wind draw their secondary series; UV overlays the sun.
  const scrub=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c'});
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    document.querySelector('[data-weather-metric="temp"]').click();
    const readout=()=>document.getElementById('weather-metric-readout').textContent.replace(/\s+/g,' ').trim();
    const svg=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    const focusable=Boolean(svg && svg.getAttribute('tabindex')==='0');
    const hasSecondaryLine=Boolean(svg.querySelector('path.line.secondary'));
    const initial=readout();
    const rect=svg.getBoundingClientRect();
    const midX=rect.left+rect.width*0.5;
    svg.dispatchEvent(new PointerEvent('pointerdown',{clientX:midX,clientY:rect.top+rect.height/2,bubbles:true,pointerId:7}));
    svg.dispatchEvent(new PointerEvent('pointermove',{clientX:midX,clientY:rect.top+rect.height/2,bubbles:true,pointerId:7}));
    const scrubbed=readout();
    svg.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    const afterKey=readout();
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="wind"]').click();
    const windSvg=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    const windSecondary=Boolean(windSvg.querySelector('path.line.secondary'));
    const windLegend=document.querySelector('#weather-metric-content .weather-metric-legend')?.textContent || '';
    const windReadout=readout();
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="uv"]').click();
    const uvSvg=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    const summary=weatherDaySummary(sortSettings._weatherContext,base,sortSettings);
    const sun=weatherSunTimesFor(summary);
    const sunMarks=uvSvg.querySelectorAll('.sunmark').length;
    const nightRects=uvSvg.querySelectorAll('rect.night').length;
    const uvStats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    const uvReadout=readout();
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    const allClosed=!document.getElementById('weather-context-sheet').classList.contains('open');
    return {focusable,hasSecondaryLine,initial,scrubbed,afterKey,windSecondary,windLegend,windReadout,
      sun,sunMarks,nightRects,uvStats,uvReadout,allClosed};
  },seeded);
  assert(scrub.focusable,'the chart is keyboard-focusable for scrubbing');
  assert(scrub.hasSecondaryLine,'the feels-like chart draws the actual temperature behind the main line');
  assert(/feels\s*\d+°/.test(scrub.initial),'the readout names the feels-like value for the opening hour');
  assert(/feels\s*11°/.test(scrub.scrubbed),'scrubbing to mid-chart reads the 11°C hour');
  assert(/feels\s*10°/.test(scrub.afterKey),'arrow keys step the readout an hour back');
  assert(scrub.windSecondary && /wind/.test(scrub.windLegend) && /gusts/.test(scrub.windLegend),
    'the wind chart draws gusts as its secondary line with a legend');
  assert(/km\/h/.test(scrub.windReadout) && /gusts/.test(scrub.windReadout),'the wind readout pairs speed with gusts');
  if(scrub.sun){
    assert(scrub.sunMarks===2,'the UV chart marks sunrise and sunset');
    // The seeded samples span 09:00–11:00 — all daylight — so the night
    // bookends correctly collapse away (full shading verified visually).
    assert(scrub.nightRects===0,'night shading stays off when the charted span is all daylight');
    assert(/daylight/.test(scrub.uvStats.join(' ')),'the UV stats include a daylight chip');
    assert(/UV\s*\d/.test(scrub.uvReadout),'the UV readout names the index');
  }else{
    assert(scrub.sunMarks===0 && scrub.nightRects===0,'without sun times the UV chart stays clean');
  }
  assert(scrub.allClosed,'done on the context sheet closes everything');

  // Near-term refreshes re-stamp the hourly rows they overlap as 'near'; the
  // drill-down must still chart those hours (one row per hour bucket) instead
  // of truncating the day at the refresh horizon. The domain must also span
  // the dashed secondary series, and probability bars keep the 0–100 scale.
  const nearTail=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c',homeCityName:'Berlin',homeCityCountry:''});
    sortSettings=loadSortSettings();
    const now=Date.now();
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const weeklySamples=[9,10].map(hour=>({ts:base+hour*3600000,temperature_2m:12+hour-9,
      apparent_temperature:10+hour-9,precipitation_probability:20,precipitation:.2,
      wind_speed_10m:9,wind_gusts_10m:14,uv_index:2,weather_code:3,source:'weekly'}));
    // Production shape after a near refresh: the weekly rows inside the
    // horizon were enriched and re-sourced, and 15-minute detail was added.
    const nearSamples=[{ts:base+11*3600000,temperature_2m:25,apparent_temperature:11,
      precipitation_probability:20,precipitation:.2,wind_speed_10m:9,wind_gusts_10m:30,
      uv_index:2,weather_code:3,is_day:1},
      {ts:base+11.25*3600000,temperature_2m:25,apparent_temperature:11,
      precipitation_probability:20,precipitation:.2,wind_speed_10m:9,wind_gusts_10m:30,
      uv_index:2,weather_code:3,is_day:1},
      {ts:base+12*3600000,temperature_2m:25,apparent_temperature:11,
      precipitation_probability:20,precipitation:.2,wind_speed_10m:9,wind_gusts_10m:30,
      uv_index:2,weather_code:3,is_day:1},
      {ts:base+13*3600000,temperature_2m:25,apparent_temperature:11,
      precipitation_probability:20,precipitation:.2,wind_speed_10m:9,wind_gusts_10m:30,
      uv_index:2,weather_code:3,is_day:1}].map(sample=>({...sample,source:'near'}));
    const days=[{ts:base,key:dateKey(base),weather_code:3,temperature_2m_min:7,temperature_2m_max:14,
      apparent_temperature_min:5,apparent_temperature_max:13,precipitation_probability_max:20,
      precipitation_sum:.5,wind_speed_10m_max:9,wind_gusts_10m_max:14,uv_index_max:2}];
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify({
      weekly:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples:weeklySamples,days},
      near:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples:nearSamples,horizonMs:14400000}
    }));
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    document.querySelector('[data-weather-metric="temp"]').click();
    const meta=_weatherChartMeta;
    const hours=[...document.querySelectorAll('#weather-metric-content svg .hour')].map(t=>t.textContent);
    const secInBounds=meta.secondary.every(v=>!Number.isFinite(v)||(v>=meta.geom.yMin&&v<=meta.geom.yMax));
    const tempStacked=document.getElementById('weather-metric-sheet').style.zIndex;
    document.getElementById('weather-metric-close').click();
    document.querySelector('[data-weather-metric="precip"]').click();
    const precipMeta=_weatherChartMeta;
    const precipBars=document.querySelectorAll('#weather-metric-content svg rect.bar').length;
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return {count:meta.ts.length,hours,yMax:meta.geom.yMax,secInBounds,tempStacked,
      precipMax:precipMeta.geom.yMax,precipBars};
  },seeded);
  assert(nearTail.count===5,'near-enriched hours stay on the chart (5 hourly points, not 2)');
  assert(nearTail.hours.includes('1PM'),'the axis labels the final hour in 12-hour format on a short window');
  assert(nearTail.yMax>=25 && nearTail.secInBounds,'the chart frame spans the secondary series so gusts/actual stay inside');
  assert(nearTail.tempStacked==='140','the metric sheet pins its stacking tier inline when it opens');
  assert(nearTail.precipMax===100,'precipitation bars use the natural 0–100% scale');
  assert(nearTail.precipBars===5,'every hour keeps its precipitation bar on the shared scale');

  // Winter preview: snowfall rides in the same precipitation drill-down —
  // the card names the day's snow total, snow hours get their own bar tint,
  // the readout switches to centimetres, and a snow chip joins the stats.
  const snowDay=await page.evaluate(({base})=>{
    const now=Date.now();
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const samples=[9,10,11].map((hour,i)=>({ts:base+hour*3600000,temperature_2m:-2+i/10,
      apparent_temperature:-6+i/10,precipitation_probability:40+i*20,
      precipitation:i===0?.2:(i===1?.1:0),snowfall:i===0?0:(i===1?.4:1.2),
      wind_speed_10m:9,wind_gusts_10m:14,uv_index:0,weather_code:73,source:'weekly'}));
    const days=[{ts:base,key:dateKey(base),weather_code:73,temperature_2m_min:-4,temperature_2m_max:0,
      apparent_temperature_min:-8,apparent_temperature_max:-4,precipitation_probability_max:80,
      precipitation_sum:.3,snowfall_sum:1.6,wind_speed_10m_max:9,wind_gusts_10m_max:14,uv_index_max:0}];
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify({
      weekly:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples,days}
    }));
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    const precipCard=[...document.querySelectorAll('#weather-context-content [data-weather-metric="precip"] b')]
      .map(b=>b.textContent).join(' ');
    document.querySelector('[data-weather-metric="precip"]').click();
    const bars=document.querySelectorAll('#weather-metric-content svg rect.bar').length;
    const snowBars=document.querySelectorAll('#weather-metric-content svg rect.bar.snow').length;
    const yMax=_weatherChartMeta.geom.yMax;
    const readout=()=>document.getElementById('weather-metric-readout').textContent.replace(/\s+/g,' ').trim();
    // The scrub starts at the current wall-clock hour, so walk to the last
    // seeded hour first — otherwise this block only passes in the afternoon.
    const chart=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    for(let i=0;i<24;i++)chart.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    const snowyHour=readout();
    document.querySelector('#weather-metric-content svg.weather-metric-chart')
      .dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    const mixedHour=readout();
    const stats=[...document.querySelectorAll('#weather-metric-content .weather-metric-stat')]
      .map(stat=>stat.textContent.replace(/\s+/g,' ').trim());
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return {precipCard,bars,snowBars,yMax,snowyHour,mixedHour,stats};
  },seeded);
  assert(/1\.6\s*cm\s*snow/.test(snowDay.precipCard),'the precipitation card names the day\'s snow total');
  assert(snowDay.bars===3 && snowDay.snowBars===2,'snowfall hours render their bars with the snow tint');
  assert(snowDay.yMax===100,'snowy days keep the 0–100% bar scale');
  assert(/1\.2\s*cm\s*snow/.test(snowDay.snowyHour) && !/0\s*mm/.test(snowDay.snowyHour),
    'a pure-snow hour reads in centimetres instead of 0 mm');
  assert(/cm\s*snow/.test(snowDay.mixedHour),'a mixed hour pairs liquid mm with snow cm');
  assert(/snow\s*1\.6\s*cm/.test(snowDay.stats.join(' ')),'the stats include the day\'s snow total');

  // Reference lines give each curve its meaning (freezing, UV level, breeze
  // strength, even chance); thresholds outside the day's range stay hidden.
  // A sub-zero day must also keep its whole curve inside the frame.
  const refLines=await page.evaluate(({base})=>{
    const now=Date.now();
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const samples=[9,10,11].map((hour,i)=>({ts:base+hour*3600000,temperature_2m:i,
      apparent_temperature:-1+i*1.5,precipitation_probability:20,precipitation:.2,
      snowfall:0,wind_speed_10m:30,wind_gusts_10m:45,uv_index:5,weather_code:71,source:'weekly'}));
    const days=[{ts:base,key:dateKey(base),weather_code:71,temperature_2m_min:-2,temperature_2m_max:1,
      apparent_temperature_min:-3,apparent_temperature_max:2,precipitation_probability_max:20,
      precipitation_sum:.6,snowfall_sum:0,wind_speed_10m_max:30,wind_gusts_10m_max:45,uv_index_max:5}];
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify({
      weekly:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples,days}
    }));
    sortSettings=loadSortSettings();
    const open=metric=>{
      openWeatherContextSheet(base,null,'');
      document.querySelector(`[data-weather-metric="${metric}"]`).click();
      const out={refs:[...document.querySelectorAll('#weather-metric-content svg .reflabel')].map(t=>t.textContent),
        meta:_weatherChartMeta,
        sunMarks:document.querySelectorAll('#weather-metric-content svg .sunmark').length};
      document.getElementById('weather-metric-close').click();
      return out;
    };
    const temp=open('temp');
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'f'});
    sortSettings=loadSortSettings();
    const tempF=open('temp');
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c'});
    sortSettings=loadSortSettings();
    const wind=open('wind');
    saveSortSettings({...loadSortSettings(),weatherWindUnit:'mph'});
    sortSettings=loadSortSettings();
    const windMph=open('wind');
    saveSortSettings({...loadSortSettings(),weatherWindUnit:'auto'});
    sortSettings=loadSortSettings();
    const precip=open('precip');
    const uv=open('uv');
    document.getElementById('weather-context-done').click();
    return {temp,tempF,wind,windMph,precip,uv};
  },seeded);
  assert(refLines.temp.refs.join()==='freezing 0°' && refLines.temp.meta.geom.yMin<0,
    'the freezing line draws inside a sub-zero day and the domain keeps the negative floor');
  assert(refLines.temp.meta.primary.every(v=>v>=refLines.temp.meta.geom.yMin && v<=refLines.temp.meta.geom.yMax),
    'every feels-like sample stays inside the chart frame on a sub-zero day');
  assert(refLines.temp.sunMarks===2,'the feels-like chart carries the sunrise/sunset context too');
  assert(refLines.tempF.refs.join()==='freezing 32°','°F converts the freezing reference label');
  assert(refLines.wind.refs.join()==='strong 39' && refLines.wind.meta.geom.yMax>=45,
    'the wind chart marks the strong-breeze threshold the shared frame still covers gusts');
  assert(refLines.windMph.refs.join()==='strong 24','mph converts the wind reference label (39 km/h → 24 mph)');
  assert(refLines.precip.refs.join()==='even 50%','the precipitation chart marks the even-chance line');
  assert(refLines.uv.refs.join()==='moderate 3','the UV chart marks the moderate level when the peak reaches it');

  const daySwitch=await page.evaluate(({base})=>{
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c'});
    const next=base+86400000;
    const cache=JSON.parse(localStorage.getItem(WEATHER_CACHE_KEY));
    cache.weekly.samples.push(...[9,10,11].map(hour=>({ts:next+hour*3600000,temperature_2m:18,apparent_temperature:16,
      precipitation_probability:80,precipitation:2,wind_speed_10m:20,wind_gusts_10m:30,uv_index:6,weather_code:61,source:'weekly'})));
    cache.weekly.days.push({ts:next,key:dateKey(next),weather_code:61,temperature_2m_min:12,temperature_2m_max:20,
      apparent_temperature_min:11,apparent_temperature_max:18,precipitation_probability_max:80,
      precipitation_sum:4,wind_speed_10m_max:20,wind_gusts_10m_max:30,uv_index_max:6});
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify(cache));
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    const switcher=Boolean(document.querySelector('#weather-context-content .free-day-switch'));
    const selectedChip=document.querySelector('#weather-context-content .free-day-chip.on');
    const chipSummary={
      emoji:Boolean(selectedChip?.querySelector('.weather-condition-emoji')),
      open:Boolean(selectedChip?.querySelector('.free-day-open')),
      label:selectedChip?.getAttribute('aria-label') || ''
    };
    const host=document.getElementById('weather-overlay-host');
    const switchElBefore=document.querySelector('#weather-context-content .free-day-switch');
    const chartTopBefore=Math.round(host?.querySelector('svg')?.getBoundingClientRect().top || 0);
    const defaultChart=Boolean(host?.querySelector('svg'));
    const quietDay=!document.querySelector('.weather-highlight');
    host.querySelector('[data-weather-overlay="precip"]').click();
    const pageOverlay=Boolean(host.querySelector('svg.is-overlay .overlay-bar.series-precip'))
      && Boolean(host.querySelector('svg.is-overlay .overlay-line.series-temp'));
    const nextKey=dateKey(next);
    document.querySelector(`#weather-context-content [data-weather-day="${nextKey}"]`).click();
    const switchPreserved=document.querySelector('#weather-context-content .free-day-switch')===switchElBefore;
    const chartTopAfter=Math.round(document.querySelector('#weather-overlay-host svg')?.getBoundingClientRect().top || 0);
    const switched=document.querySelector('#weather-context-content [data-weather-day][aria-current="date"]')?.dataset.weatherDay;
    const highlight=document.querySelector('.weather-highlight');
    highlight?.click();
    const opensRain=document.getElementById('weather-metric-sheet').classList.contains('open') && _weatherMetricKey==='precip';
    if(opensRain)document.getElementById('weather-metric-close').click();
    const keptOverlay=Boolean(document.querySelector('#weather-overlay-host svg.is-overlay .overlay-bar.series-precip'));
    const sub=document.getElementById('weather-context-sub')?.textContent || '';
    document.querySelector('#weather-context-content [data-weather-metric="temp"]').click();
    document.querySelector('[data-weather-metric-overlay="precip"]').click();
    const metricOverlay=Boolean(document.querySelector('#weather-metric-content svg.has-overlay .overlay-bar'));
    const nextLabel=new Date(next).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return {quietDay,highlight:highlight?.textContent,opensRain,switcher,switchPreserved,chartTopBefore,chartTopAfter,defaultChart,pageOverlay,switched,nextKey,keptOverlay,sub,metricOverlay,nextLabel,chipSummary};
  },seeded);
  assert(daySwitch.switcher && daySwitch.defaultChart,
    'the weather sheet includes a day switcher and starts with an hourly graph');
  assert(daySwitch.switchPreserved && Math.abs(daySwitch.chartTopAfter - daySwitch.chartTopBefore) <= 1,
    `switching from a dry day to a rainy day preserves the day switcher and keeps the chart vertically steady (${daySwitch.chartTopBefore} → ${daySwitch.chartTopAfter})`);
  assert(daySwitch.chipSummary.emoji && !daySwitch.chipSummary.open && /today/i.test(daySwitch.chipSummary.label) && /feels like|precipitation|in /i.test(daySwitch.chipSummary.label) && !/open/i.test(daySwitch.chipSummary.label),
    `the weather day chip carries the forecast without open hours ("${daySwitch.chipSummary.label}")`);
  assert(daySwitch.quietDay && /80%/.test(daySwitch.highlight) && daySwitch.opensRain,
    'the forecast highlights upcoming precipitation and opens its hourly chart');
  assert(daySwitch.pageOverlay,'tapping rain overlays precipitation on the feels-like graph');
  assert(daySwitch.switched===daySwitch.nextKey && daySwitch.keptOverlay,
    'switching days keeps the same overlaid graphs on the new forecast');
  assert(daySwitch.sub.includes(daySwitch.nextLabel),
    'the weather subtitle follows the newly selected day');
  assert(daySwitch.metricOverlay,'the hourly drill-down can overlay another measure on the same chart');
  // Test both charts in SVG coordinates so padding and sheet transitions
  // don't change the time addressed by each synthetic pointer.
  const gestures=await page.evaluate(async({base})=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    openWeatherContextSheet(base,null,'');
    const chart=()=>document.querySelector('#weather-metric-sheet.open .weather-metric-chart') ||
      document.querySelector('#weather-overlay-host .weather-overlay-chart');
    const event=(svg,type,x,y=75)=>{
      const point=new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
      svg.dispatchEvent(new PointerEvent(type,{pointerId:42,pointerType:'touch',bubbles:true,
        clientX:point.x,clientY:point.y}));
    };
    const swipe=(from,to,dy=0)=>{
      const svg=chart();
      event(svg,'pointerdown',from);
      event(svg,'pointermove',to,75+dy);
      event(svg,'pointerup',to,75+dy);
      return dateKey(_weatherContextDay);
    };
    const inspect=async(id,meta)=>{
      const svg=chart(),x=meta.xs[0]+(meta.xs[1]-meta.xs[0])/2;
      event(svg,'pointerdown',x);
      await wait(220);
      const scrubbing=svg.classList.contains('is-scrubbing');
      const first=Number(svg.querySelector('.scrubline').getAttribute('x1'));
      const text=document.getElementById(id).innerText;
      event(svg,'pointermove',x+3);
      const second=Number(svg.querySelector('.scrubline').getAttribute('x1'));
      // Dragging far while scrubbing stays on the same day and locks vertical scroll.
      const beforeDay=dateKey(_weatherContextDay);
      const sheet=svg.closest('.sheet');
      const startScroll=sheet ? sheet.scrollTop : 0;
      const touchEvt=new Event('touchmove',{bubbles:true,cancelable:true});
      svg.dispatchEvent(touchEvt);
      const touchBlocked=touchEvt.defaultPrevented;
      if(sheet){
        sheet.scrollTop=startScroll+120;
        sheet.dispatchEvent(new Event('scroll'));
      }
      const scrollLocked=!sheet || sheet.scrollTop===startScroll;
      event(svg,'pointermove',x+130);
      event(svg,'pointerup',x+130);
      const stayed=dateKey(_weatherContextDay)===beforeDay && !svg.classList.contains('is-scrubbing');
      return scrubbing && touchBlocked && scrollLocked && stayed && Math.abs(first-x)<1.5 && second>first && second-first<6 && /9:30 AM/.test(text) && /est\./.test(text);
    };
    const tapInspect=(id,meta)=>{
      const svg=chart(),x=meta.xs[0]+(meta.xs[1]-meta.xs[0])/2;
      event(svg,'pointerdown',x);
      event(svg,'pointerup',x);
      const lineX=Number(svg.querySelector('.scrubline').getAttribute('x1'));
      return Math.abs(lineX-x)<1.5 && /9:30 AM/.test(document.getElementById(id).innerText);
    };
    const first=dateKey(base);
    const next=plannerShiftDateKey(first,1);
    const tap=tapInspect('weather-overlay-readout',_weatherPageChartMeta);
    const smooth=await inspect('weather-overlay-readout',_weatherPageChartMeta);
    const bounded=swipe(40,280)===first;
    const vertical=swipe(200,120,70)===first;
    const svg=chart();
    event(svg,'pointerdown',295);
    event(svg,'pointermove',40);
    event(svg,'pointermove',140);
    event(svg,'pointerup',140);
    const reversed=dateKey(_weatherContextDay)===first;
    // Relaxed-pace horizontal swipe still changes days (Apple Weather feel).
    const slowSvg=chart();
    event(slowSvg,'pointerdown',240);
    event(slowSvg,'pointermove',200);
    await wait(160);
    event(slowSvg,'pointermove',150);
    await wait(260);
    event(slowSvg,'pointerup',140);
    const slowSwipe=dateKey(_weatherContextDay)===next;
    swipe(40,280); // return to first day
    document.querySelector('[data-weather-overlay="precip"]').click();
    const forward=swipe(280,40)===next && chart().classList.contains('is-overlay');
    document.querySelector('#weather-context-content [data-weather-metric="temp"]').click();
    const detailSmooth=await inspect('weather-metric-readout',_weatherChartMeta);
    document.querySelector('[data-weather-metric-overlay="precip"]').click();
    const back=swipe(40,280)===first && chart().classList.contains('has-overlay');
    chart().dispatchEvent(new KeyboardEvent('keydown',{key:'PageDown',bubbles:true}));
    const keyboard=dateKey(_weatherContextDay)===next;
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    const glyphs={
      clear:weatherGlyphSvg(weatherCodePresentation(0)).includes('weather-glyph-clear'),
      mostlyClear:weatherGlyphSvg(weatherCodePresentation(1)).includes('weather-glyph-mostly-clear'),
      partlyCloudy:weatherGlyphSvg(weatherCodePresentation(2)).includes('weather-glyph-partly-cloudy'),
      heavyRain:weatherGlyphSvg(weatherCodePresentation(65)).includes('weather-glyph-heavy-rain'),
      mixedWmo:weatherGlyphSvg(weatherCodePresentation(66)).includes('weather-glyph-mixed-precip'),
      mixedSamples:weatherRefineConditionGlyph(weatherCodePresentation(63),[{weather_code:63},{weather_code:73}]).glyph==='mixed-precip',
      overcastSunBreak:weatherRefineConditionGlyph(weatherCodePresentation(3),[{weather_code:3},{weather_code:1}]).glyph==='partly-cloudy',
      stormHail:weatherGlyphSvg(weatherCodePresentation(99)).includes('weather-glyph-storm-hail')
    };
    return {tap,smooth,detailSmooth,slowSwipe,bounded,vertical,reversed,forward,back,keyboard,
      glyphs:Object.values(glyphs).every(Boolean)};
  },seeded);
  for(const [key,ok] of Object.entries(gestures))assert(ok,'chart gestures · '+key);

  // Week-scaled y-axis and cached-day swipe stability:
  // 1) All days in the forecast week share the exact same y-axis domain on
  //    both the main hourly chart and the metric drill-down (temp, wind, UV,
  //    and overlays), so a cold/calm day sits visibly lower than a hot/windy
  //    day when swiping between days, and gradients map in userSpaceOnUse.
  // 2) Swiping forward and back across cached days (or tapping a chip back to
  //    a swiped-away day) never leaves the chart stage stuck translated or
  //    partially clipped/invisible once the entrance animation settles.
  const weekScaleAndSwipe=await page.evaluate(async({base})=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const now=Date.now();
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const samples=[],days=[];
    const profiles=[
      {t:3,f:2,w:6,g:10,uv:1,p:10,code:3},
      {t:12,f:11,w:18,g:26,uv:4,p:30,code:2},
      {t:20,f:19,w:28,g:40,uv:7,p:50,code:1},
      {t:30,f:28,w:44,g:58,uv:9,p:20,code:0}
    ];
    for(let d=0;d<profiles.length;d++){
      const dayBase=base+d*86400000;
      const p=profiles[d];
      for(const hour of [9,10,11]){
        const step=hour-9;
        samples.push({
          ts:dayBase+hour*3600000,
          temperature_2m:p.t+step,
          apparent_temperature:p.f+step,
          precipitation_probability:p.p,
          precipitation:0,
          snowfall:0,
          wind_speed_10m:p.w+step,
          wind_gusts_10m:p.g+step,
          uv_index:p.uv+(step===1?1:0),
          weather_code:p.code,
          source:'weekly'
        });
      }
      days.push({
        ts:dayBase,key:dateKey(dayBase),weather_code:p.code,
        temperature_2m_min:p.t,temperature_2m_max:p.t+2,
        apparent_temperature_min:p.f,apparent_temperature_max:p.f+2,
        precipitation_probability_max:p.p,precipitation_sum:0,snowfall_sum:0,
        wind_speed_10m_max:p.w+2,wind_gusts_10m_max:p.g+2,uv_index_max:p.uv+1
      });
    }
    localStorage.setItem(WEATHER_CACHE_KEY,JSON.stringify({
      weekly:{lat:52.52,lng:13.405,fetchedAt:now-600000,timezone:tz,samples,days}
    }));
    saveSortSettings({...loadSortSettings(),weatherTempUnit:'c',weatherWindUnit:'kmh'});
    sortSettings=loadSortSettings();
    const day0Key=dateKey(base);
    const day1Key=dateKey(base+86400000);
    const day2Key=dateKey(base+2*86400000);
    const day3Key=dateKey(base+3*86400000);
    openWeatherContextSheet(base,null,'');
    const pageSvg=()=>document.querySelector('#weather-overlay-host svg.weather-overlay-chart');
    const readPageDomain=()=>({
      yMin:_weatherPageChartMeta.geom.yMin,
      yMax:_weatherPageChartMeta.geom.yMax,
      yVal:_weatherPageChartMeta.yAt(_weatherPageChartMeta.primary[0]),
      gradUnits:pageSvg()?.querySelector('linearGradient')?.getAttribute('gradientUnits') || ''
    });
    const pageTempDay0=readPageDomain();
    switchWeatherContextDay(day3Key);
    const pageTempDay3=readPageDomain();
    // Switch to wind only on the page overlay chart and compare day 0 vs day 3.
    document.querySelector('[data-weather-overlay="wind"]').click();
    document.querySelector('[data-weather-overlay="temp"]').click();
    const pageWindDay3=readPageDomain();
    switchWeatherContextDay(day0Key);
    const pageWindDay0=readPageDomain();
    // Restore temp-only on page overlay chart.
    document.querySelector('[data-weather-overlay="temp"]').click();
    document.querySelector('[data-weather-overlay="wind"]').click();

    // Check metric drill-down domains across day 0 vs day 3 for temp, wind, uv + overlay.
    const readMetric=(metric,overlay=null)=>{
      switchWeatherContextDay(day0Key);
      document.querySelector(`#weather-context-content [data-weather-metric="${metric}"]`).click();
      if(overlay && !_weatherMetricOverlays.includes(overlay)){
        document.querySelector(`[data-weather-metric-overlay="${overlay}"]`).click();
      }
      const d0={yMin:_weatherChartMeta.geom.yMin,yMax:_weatherChartMeta.geom.yMax,
        ov:_weatherChartMeta.overlays.find(o=>o.key===overlay)?.domain || null};
      switchWeatherContextDay(day3Key);
      const d3={yMin:_weatherChartMeta.geom.yMin,yMax:_weatherChartMeta.geom.yMax,
        ov:_weatherChartMeta.overlays.find(o=>o.key===overlay)?.domain || null};
      document.getElementById('weather-metric-close').click();
      return {d0,d3};
    };
    const metricTemp=readMetric('temp','wind');
    const metricWind=readMetric('wind');
    const metricUv=readMetric('uv');

    // Check cached-day swiping: swipe 0 -> 1 -> 2 -> 1 (cache hit) -> 0 (cache hit) -> chip to 1 (cache hit).
    switchWeatherContextDay(day0Key);
    const ptr=(svg,type,x,y=75)=>{
      const pt=new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
      svg.dispatchEvent(new PointerEvent(type,{pointerId:99,pointerType:'touch',bubbles:true,clientX:pt.x,clientY:pt.y}));
    };
    const swipeAndCheck=async(from,to,dy=0)=>{
      const svg=pageSvg();
      ptr(svg,'pointerdown',from);
      ptr(svg,'pointermove',Math.round((from+to)/2),75+Math.round(dy/2));
      ptr(svg,'pointermove',to,75+dy);
      ptr(svg,'pointerup',to,75+dy);
      await wait(240);
      const cur=pageSvg();
      const stage=cur?.querySelector('.weather-chart-stage');
      const cs=stage ? getComputedStyle(stage) : null;
      return {
        day:dateKey(_weatherContextDay),
        inlineTransform:stage?.style.transform || '',
        inlineOpacity:stage?.style.opacity || '',
        inlineTransition:stage?.style.transition || '',
        computedTransform:cs?.transform || '',
        computedOpacity:cs?.opacity || '',
        swipingClass:Boolean(cur?.classList.contains('is-swiping'))
      };
    };
    const s1=await swipeAndCheck(280,40); // day 0 -> day 1
    const s2=await swipeAndCheck(280,40); // day 1 -> day 2
    const s3=await swipeAndCheck(40,280); // day 2 -> day 1 (cached!)
    const s4=await swipeAndCheck(40,280); // day 1 -> day 0 (cached!)
    // Also check tapping a day chip back to day 2 (previously swiped away from!).
    document.querySelector(`#weather-context-content [data-weather-day="${day2Key}"]`).click();
    await wait(50);
    const chipStage=pageSvg()?.querySelector('.weather-chart-stage');
    const chipCheck={
      day:dateKey(_weatherContextDay),
      inlineTransform:chipStage?.style.transform || '',
      inlineOpacity:chipStage?.style.opacity || '',
      computedTransform:chipStage ? getComputedStyle(chipStage).transform : ''
    };
    // Also check a slight thumb arc after entering horizontal swipe still commits cleanly.
    const arcSvg=pageSvg();
    ptr(arcSvg,'pointerdown',260,75);
    ptr(arcSvg,'pointermove',230,77); // enters swipe mode (dx=-30, dy=2)
    ptr(arcSvg,'pointermove',160,145); // slight vertical drift during swipe (dx=-100, dy=70)
    ptr(arcSvg,'pointerup',160,145);
    await wait(240);
    const arcDay=dateKey(_weatherContextDay);
    const arcStage=pageSvg()?.querySelector('.weather-chart-stage');
    const arcClean=arcDay===day3Key && !arcStage?.style.transform && getComputedStyle(arcStage).transform==='none';

    document.getElementById('weather-context-done').click();
    const isClean=s=>!s.inlineTransform && !s.inlineOpacity && !s.inlineTransition
      && !s.swipingClass && s.computedTransform==='none' && s.computedOpacity==='1';
    return {
      samePageTemp:pageTempDay0.yMin===pageTempDay3.yMin && pageTempDay0.yMax===pageTempDay3.yMax,
      coldLowerThanHot:pageTempDay0.yVal>pageTempDay3.yVal+25,
      userSpaceGrad:pageTempDay0.gradUnits==='userSpaceOnUse',
      samePageWind:pageWindDay0.yMin===pageWindDay3.yMin && pageWindDay0.yMax===pageWindDay3.yMax && pageWindDay0.yMax>44,
      sameMetricTemp:metricTemp.d0.yMin===metricTemp.d3.yMin && metricTemp.d0.yMax===metricTemp.d3.yMax,
      sameMetricOverlay:metricTemp.d0.ov && metricTemp.d3.ov
        && metricTemp.d0.ov.min===metricTemp.d3.ov.min && metricTemp.d0.ov.max===metricTemp.d3.ov.max,
      sameMetricWind:metricWind.d0.yMin===metricWind.d3.yMin && metricWind.d0.yMax===metricWind.d3.yMax,
      sameMetricUv:metricUv.d0.yMin===metricUv.d3.yMin && metricUv.d0.yMax===metricUv.d3.yMax,
      swipeSequence:s1.day===day1Key && s2.day===day2Key && s3.day===day1Key && s4.day===day0Key,
      allSwipesClean:[s1,s2,s3,s4].every(isClean),
      chipBackClean:chipCheck.day===day2Key && !chipCheck.inlineTransform && !chipCheck.inlineOpacity && chipCheck.computedTransform==='none',
      arcClean
    };
  },seeded);
  assert(weekScaleAndSwipe.samePageTemp && weekScaleAndSwipe.coldLowerThanHot,
    'main hourly temperature graph scales to the week so cool days sit visibly below warm days');
  assert(weekScaleAndSwipe.userSpaceGrad,
    'hourly overlay gradient uses userSpaceOnUse so colours stay accurate on the week scale');
  assert(weekScaleAndSwipe.samePageWind,
    'main hourly wind graph shares the week scale across calm and windy days');
  assert(weekScaleAndSwipe.sameMetricTemp && weekScaleAndSwipe.sameMetricOverlay
    && weekScaleAndSwipe.sameMetricWind && weekScaleAndSwipe.sameMetricUv,
    'metric drill-down charts and their overlays keep a consistent week y-axis across days');
  assert(weekScaleAndSwipe.swipeSequence && weekScaleAndSwipe.allSwipesClean,
    'swiping forward and back across cached days resets the chart stage cleanly without clipping');
  assert(weekScaleAndSwipe.chipBackClean,
    'tapping a day chip back to a previously swiped-away cached day renders the full unshifted graph');
  assert(weekScaleAndSwipe.arcClean,
    'a locked horizontal swipe with slight vertical thumb drift still commits and lands cleanly');

  // Pre-cached weather header (today + tomorrow) & Apple-style sparse 12h x-axis:
  // 1) Cold-opening the weather page paints the real city, condition summary,
  //    sky tone, and scene SVG immediately (no 'weather' / cloud flash while
  //    the body is still aria-busy), including on tomorrow morning before a
  //    fresh network refresh arrives.
  // 2) Full-day hourly graphs show sparse 12-hour ticks (12AM, 6AM, 12PM, 6PM)
  //    with vertical gridlines instead of crowded military hours, and respect
  //    use24HourTime when explicitly enabled.
  const headerAndAxis=await page.evaluate(async({base,tz})=>{
    const realNow=Date.now;
    const now=base+10*3600000;
    Date.now=()=>now;
    try{
      const samples=[],days=[];
      const specs=[
        {code:0,t:14,f:13,w:10,uv:4,p:5},   // today: clear / sun
        {code:63,t:9,f:7,w:24,uv:1,p:80}    // tomorrow: rain
      ];
      for(let d=0;d<specs.length;d++){
        const dayBase=base+d*86400000;
        const spec=specs[d];
        for(let hour=0;hour<24;hour++){
          samples.push({
            ts:dayBase+hour*3600000,
            temperature_2m:spec.t+Math.sin(hour/4)*3,
            apparent_temperature:spec.f+Math.sin(hour/4)*3,
            precipitation_probability:spec.p,
            precipitation:spec.p>50 ? 1.2 : 0,
            snowfall:0,
            wind_speed_10m:spec.w,
            wind_gusts_10m:spec.w+6,
            uv_index:hour>=7 && hour<=18 ? spec.uv : 0,
            weather_code:spec.code,
            is_day:hour>=7 && hour<=18 ? 1 : 0
          });
        }
        days.push({
          ts:dayBase,key:dateKey(dayBase),weather_code:spec.code,
          temperature_2m_min:spec.t-3,temperature_2m_max:spec.t+3,
          apparent_temperature_min:spec.f-3,apparent_temperature_max:spec.f+3,
          precipitation_probability_max:spec.p,precipitation_sum:spec.p>50 ? 10 : 0,
          snowfall_sum:0,wind_speed_10m_max:spec.w,wind_gusts_10m_max:spec.w+6,
          uv_index_max:spec.uv
        });
      }
      const fetchedAt=now-15*60000;
      const weekly={lat:52.52,lng:13.405,fetchedAt,timezone:tz,samples,days};
      weatherCacheWrite({weekly});
      saveSortSettings({...loadSortSettings(),weatherTempUnit:'c',use24HourTime:false,
        homeCityName:'Berlin',homeCityLat:52.52,homeCityLng:13.405});
      sortSettings=loadSortSettings();

      showWeatherContextPage(base);
      const coldTitle=document.getElementById('weather-context-title')?.textContent;
      const coldEyebrow=document.getElementById('weather-context-eyebrow')?.textContent;
      const coldSky=document.getElementById('weather-context-icon')?.closest('.context-sheet-head')?.dataset.sky;
      const coldHasScene=Boolean(document.querySelector('#weather-context-icon svg'));
      const coldSub=document.getElementById('weather-context-sub')?.textContent || '';
      const coldNotBusy=!document.getElementById('weather-context-content')?.hasAttribute('aria-busy');
      await new Promise(resolve=>afterSheetEntry('weather-context-sheet',resolve));
      const settledTitle=document.getElementById('weather-context-title')?.textContent;
      const pageLabels=[...document.querySelectorAll('#weather-overlay-host svg.weather-overlay-chart .hour')].map(el=>el.textContent);
      const pageGridLines=document.querySelectorAll('#weather-overlay-host svg.weather-overlay-chart .axis-grid').length;
      const pageBaseline=Boolean(document.querySelector('#weather-overlay-host svg.weather-overlay-chart .axis-baseline'));
      document.querySelector('#weather-context-content [data-weather-metric="temp"]').click();
      const metricLabels=[...document.querySelectorAll('#weather-metric-content svg.weather-metric-chart .hour')].map(el=>el.textContent);
      const metricGridLines=document.querySelectorAll('#weather-metric-content svg.weather-metric-chart .axis-grid').length;
      document.getElementById('weather-metric-close').click();
      document.getElementById('weather-context-done').click();

      // Check 24-hour preference still works cleanly when enabled.
      saveSortSettings({...loadSortSettings(),use24HourTime:true});
      sortSettings=loadSortSettings();
      openWeatherContextSheet(base,null,'');
      const labels24=[...document.querySelectorAll('#weather-overlay-host svg.weather-overlay-chart .hour')].map(el=>el.textContent);
      document.getElementById('weather-context-done').click();
      saveSortSettings({...loadSortSettings(),use24HourTime:false});
      sortSettings=loadSortSettings();

      // Simulate opening the app TOMORROW morning (~22h later, past the 8h live
      // TTL so settings._weatherContext is null before network refresh).
      Date.now=()=>base+86400000+8*3600000;
      sortSettings=loadSortSettings();
      const tomorrowNoLiveCtx=!sortSettings._weatherContext;
      showWeatherContextPage(base+86400000);
      const tmrwTitle=document.getElementById('weather-context-title')?.textContent;
      const tmrwEyebrow=document.getElementById('weather-context-eyebrow')?.textContent;
      const tmrwSky=document.getElementById('weather-context-icon')?.closest('.context-sheet-head')?.dataset.sky;
      const tmrwHasScene=Boolean(document.querySelector('#weather-context-icon svg'));
      const tmrwSub=document.getElementById('weather-context-sub')?.textContent || '';
      const tmrwNotBusy=!document.getElementById('weather-context-content')?.hasAttribute('aria-busy');
      await new Promise(resolve=>afterSheetEntry('weather-context-sheet',resolve));
      const tmrwSettledTitle=document.getElementById('weather-context-title')?.textContent;
      document.getElementById('weather-context-done').click();

      return {
        coldTitle,coldEyebrow,coldSky,coldHasScene,coldSub,coldNotBusy,settledTitle,
        pageLabels,pageGridLines,pageBaseline,metricLabels,metricGridLines,labels24,
        tomorrowNoLiveCtx,tmrwTitle,tmrwEyebrow,tmrwSky,tmrwHasScene,tmrwSub,tmrwNotBusy,tmrwSettledTitle
      };
    }finally{
      Date.now=realNow;
      sortSettings=loadSortSettings();
    }
  },seeded);
  assert(headerAndAxis.coldNotBusy && headerAndAxis.coldTitle===headerAndAxis.settledTitle && headerAndAxis.coldTitle!=='weather'
    && headerAndAxis.coldEyebrow==='Berlin' && headerAndAxis.coldSky==='sun'
    && headerAndAxis.coldHasScene && /updated/.test(headerAndAxis.coldSub),
    'cold-opening the weather page paints the real header immediately with no placeholder flash');
  assert(headerAndAxis.tomorrowNoLiveCtx && headerAndAxis.tmrwNotBusy && headerAndAxis.tmrwTitle===headerAndAxis.tmrwSettledTitle
    && headerAndAxis.tmrwTitle!=='weather' && headerAndAxis.tmrwEyebrow==='Berlin'
    && headerAndAxis.tmrwSky==='rain' && headerAndAxis.tmrwHasScene && /saved forecast/i.test(headerAndAxis.tmrwSub),
    'opening tomorrow (as today) before a fresh fetch paints tomorrow\'s saved header immediately');
  assert(JSON.stringify(headerAndAxis.pageLabels)==='["12AM","6AM","12PM","6PM"]'
    && headerAndAxis.pageGridLines===4 && headerAndAxis.pageBaseline,
    'main hourly weather chart uses sparse 12-hour Apple-style x-axis ticks and vertical gridlines');
  assert(JSON.stringify(headerAndAxis.metricLabels)==='["12AM","6AM","12PM","6PM"]'
    && headerAndAxis.metricGridLines===4,
    'metric drill-down chart uses matching sparse 12-hour x-axis ticks and vertical gridlines');
  assert(JSON.stringify(headerAndAxis.labels24)==='["00","06","12","18"]',
    'charts switch cleanly to sparse 24-hour labels when use24HourTime is enabled');

  // Detailed metric sheet (Apple Weather style): taller hero graph with
  // right-hand y-axis scale ticks + horizontal gridlines, semantic userSpace
  // gradient, prominent hero scrub readout, embedded 7-day switcher, and clean
  // fit at 320px width.
  const metricDetail=await page.evaluate(({base})=>{
    const cache=weatherCacheRead();
    if(cache.weekly){
      cache.weekly.fetchedAt=Date.now()-600000;
      weatherCacheWrite(cache);
    }
    sortSettings=loadSortSettings();
    openWeatherContextSheet(base,null,'');
    document.querySelector('#weather-context-content [data-weather-metric="temp"]').click();
    const sheet=document.querySelector('.weather-metric-sheet');
    const metricAttr=sheet?.dataset.metric || '';
    const content=document.getElementById('weather-metric-content');
    const svg=content.querySelector('svg.weather-metric-chart');
    const grad=svg?.querySelector('linearGradient');
    const yTicks=[...svg.querySelectorAll('.y-tick')].map(el=>el.textContent);
    const yGrids=svg.querySelectorAll('.y-grid').length;
    const heroVal=document.querySelector('#weather-metric-readout .metric-hero-val strong')?.textContent || '';
    const daySwitch=content.querySelector(':scope > .free-day-switch');
    const tomorrowKey=dateKey(base+86400000);
    const switchBtn=daySwitch?.querySelector(`[data-weather-day="${tomorrowKey}"]`);
    const switchBefore=daySwitch;
    switchBtn?.click();
    const switchPreserved=content.querySelector(':scope > .free-day-switch')===switchBefore;
    const switchedDay=dateKey(_weatherContextDay);
    const stillOpen=document.getElementById('weather-metric-sheet').classList.contains('open');
    const overflow=content.scrollWidth>content.clientWidth+1;
    // Also verify precip bars use 0%/50%/100% y-axis ticks and render grounded full height.
    document.getElementById('weather-metric-close').click();
    document.querySelector('#weather-context-content [data-weather-metric="precip"]').click();
    const precipSvg=document.querySelector('#weather-metric-content svg.weather-metric-chart');
    const precipTicks=[...precipSvg.querySelectorAll('.y-tick')].map(el=>el.textContent);
    const barHeights=[...precipSvg.querySelectorAll('rect.bar')].map(el=>({
      attr:Number(el.getAttribute('height')),
      box:el.getBoundingClientRect().height
    }));
    const precipGrounded=barHeights.length>0 && barHeights.every(b=>b.attr>50 ? b.box>50 : true);
    document.getElementById('weather-metric-close').click();
    document.getElementById('weather-context-done').click();
    return {
      metricAttr,
      viewBox:svg?.getAttribute('viewBox') || '',
      plotH:_weatherChartMeta ? _weatherChartMeta.geom.bottom-_weatherChartMeta.geom.top : 0,
      gradUnits:grad?.getAttribute('gradientUnits') || '',
      yTicks,yGrids,heroVal,
      hasDaySwitch:Boolean(daySwitch),switchPreserved,switchedDay,tomorrowKey,stillOpen,overflow,
      precipTicks,precipGrounded
    };
  },seeded);
  assert(metricDetail.metricAttr==='temp' && metricDetail.viewBox==='0 0 360 256' && metricDetail.plotH>=190,
    'detailed metric sheet renders a taller, more spacious hero graph');
  assert(metricDetail.gradUnits==='userSpaceOnUse' && metricDetail.yTicks.length>=2 && metricDetail.yGrids>=1,
    'detailed metric graph uses a semantic userSpace gradient with right-hand y-axis scale ticks and gridlines');
  assert(metricDetail.heroVal.length>0,
    'detailed metric sheet highlights the scrubbed primary figure in the hero readout');
  assert(metricDetail.hasDaySwitch && metricDetail.switchPreserved && metricDetail.switchedDay===metricDetail.tomorrowKey && metricDetail.stillOpen,
    'detailed metric sheet includes a persistent 7-day strip that switches days in place');
  assert(!metricDetail.overflow,'detailed metric sheet fits cleanly without horizontal overflow');
  assert(JSON.stringify(metricDetail.precipTicks)==='["0%","50%","100%"]' && metricDetail.precipGrounded,
    'precipitation detail chart renders clean 0%/50%/100% y-axis labels and grounded full-height bars');
  assert(errors.length===0,'no page errors during unit switching');

  await browser.close();
  console.log(`\nweather-unit-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{console.error(error);process.exit(1);});
