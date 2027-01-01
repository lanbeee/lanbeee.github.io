// The sentence engine (js/voice/engine.js) for the voice panel. It runs on a copy
// of the planner's saved data, so a request can never change the live data here:
// the page asks the person, then merges the returned changes itself.
// The Tings wrapper packages this same list for Siri (scripts/build.mjs).
const voiceStore = new Map();
self.window = self;
self.localStorage = {
  getItem:key=>voiceStore.get(String(key)) ?? null,
  setItem:(key,value)=>voiceStore.set(String(key),String(value)),
  removeItem:key=>voiceStore.delete(String(key)),
  clear:()=>voiceStore.clear(),
  key:index=>[...voiceStore.keys()][index] ?? null,
  get length(){return voiceStore.size;}
};
self.document = {addEventListener(){},getElementById(){return null;},querySelectorAll(){return [];},dispatchEvent(){}};
let _homeRenderedWeek = null;

importScripts(
  './config.js',
  './storage.js',
  '../lib/js/adhan.umd.min.js',
  './data-schemas.js',
  './data-storage.js',
  './data-normalize.js',
  './data-backup.js',
  './data-planner-state.js',
  './data-primitives.js',
  './data-locations.js',
  './data-retention.js',
  './data-logs.js',
  './data-schedules.js',
  './data-format.js',
  './locations.js',
  './prayer-times.js',
  './weather.js',
  './scoring.js',
  './agenda-order.js',
  './today-view-fits.js',
  './today-view-reservations.js',
  './agenda-fast-graph.js',
  './today-view-week.js',
  './today-view-today.js',
  './agenda-optimizer.js',
  './agenda-optimizer-ilp.js',
  './agenda-forecast.js',
  './location-completion.js',
  './calendar-import.js',
  './calendar-device.js',
  './native-reminders.js',
  './agenda-missed.js',
  './native-widgets.js'
);
importScripts(
  './item-field-catalog.js',
  './assistant-schema.js',
  './assistant-parse.js',
  './assistant-tools.js',
  './assistant-needle.js',
  './assistant-focus-registry.js',
  './assistant-focus.js',
  './assistant-focus-answers.js',
  './assistant-focus-needle.js',
  './assistant-focus-fields.js',
  './assistant-focus-everyday.js',
  './assistant-focus-timeline.js'
);

// Needle runs on the page (or in the phone app). Ask for it there.
const needleCalls = new Map();
let needleSerial = 0;
self.assistantNeedleFocusRequest = (payload,type = 'focus')=>new Promise((resolve,reject)=>{
  needleCalls.set(++needleSerial,{resolve,reject});
  self.postMessage({needle:needleSerial,payload,type});
});

const engine = import('./voice/engine.js');
const RealDate = Date;

// Run one request against the page's data at the page's clock.
async function answer({now,snapshot,week,needle,coord,...input}){
  const {runVoice} = await engine;
  setPlannerCurrentCoord(coord);
  self.voiceNeedle = Boolean(needle);
  self.Date = class extends RealDate{
    constructor(...args){super(...(args.length ? args : [now]));}
    static now(){return now;}
  };
  const reset = ()=>{
    voiceStore.clear();
    for(const [key,value] of Object.entries(snapshot.storage))voiceStore.set(key,value);
    bumpPlannerDataRevision();
  };
  const planWeek = async ()=>{
    const data = load();
    return week ? rehydrateAgendaWeekHabits(structuredClone(week),data) : buildWeekAgenda(data,sortSettings,7);
  };
  try{
    const run = command=>{reset();return runVoice({...input,snapshot,command},{planWeek});};
    // Several locked items: the same words, one item at a time.
    if(input.command.each){
      const {each,...command} = input.command, results = [];
      for(const focus of each)results.push({hid:focus.hid,...await run({...command,focus})});
      return {results};
    }
    return await run(input.command);
  }finally{ self.Date = RealDate; }
}

let queue = Promise.resolve();
self.onmessage = ({data})=>{
  if(data.needle && !data.command){
    const call = needleCalls.get(data.needle);
    needleCalls.delete(data.needle);
    if(data.error)call?.reject(new Error(data.error));
    else call?.resolve(data.result);
    return;
  }
  queue = queue.then(async ()=>{
    try{ self.postMessage({id:data.id,result:await answer(data)}); }
    catch(error){ self.postMessage({id:data.id,error:String(error?.stack || error)}); }
  });
};
