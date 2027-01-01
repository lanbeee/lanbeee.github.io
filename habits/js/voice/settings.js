// App settings said out loud: "dark mode", "bigger text", "I sleep from 11 to 7".
// Only wording lives here. Each change goes through the same control a tap uses,
// so a setting cannot behave differently by voice. A setting without its own
// wording still opens at the right place through the settings search.
// "Change the theme" says no value, so the values are shown as buttons. `about`
// tells talk.js which setting it was, for "turn it off" and "no, light" after it.
import {readRange, readWhen, sayClock, sayList, sayLength, splitLength, tidy} from './words.js';
import {closePages, onlyInApp} from './app.js';

const ON='turn on|switch on|put on|enable|activate|start using|use|show|start showing|give me|i want|i\'d like|go to|switch to|change to|set to';
const OFF='turn off|switch off|disable|deactivate|stop using|don\'t use|hide|stop showing|don\'t show|leave|exit|no more';

// Names people use for switches whose own title is not enough.
const SWITCH_WORDS={
  minimalMode:'(?:minimal|simple|easy|basic|simplified) (?:mode|view)|minimal',
  showTodayStats:'(?:today\'s |daily |my )?(?:progress|stats|statistics)(?: card| bar)?',
  soundEffects:'(?:gentle |app )?(?:sounds?|sound effects?|chimes?|noises?)',
  compactMode:'compact(?: mode| view| list)?',
  showSnoozed:'(?:hidden|snoozed) (?:habits?|items?|tasks?|things)',
  showTrailOnCards:'(?:activity )?(?:dots|trail)',
  showWeatherTemperatureRanges:'(?:day )?temperature(?: range)?s?|high and low temperatures?',
  showWeatherOnBusyTimes:'weather (?:on|for|during) busy times?',
  showWeatherOnTravel:'weather (?:on|for|during) (?:travel|trips)',
  prayerIslamicNames:'(?:islamic )?(?:prayer|salah|namaz) names',
  defaultBreakable:'splitting(?: by default)?',
  showPinnedOnCards:'pins?|pinned marks?', showTaskDateOnCards:'(?:task |due )?dates', showPlansOnCards:'(?:next )?planned times?',
  showDayScheduleOnCards:'scheduled days', showTimeWindowOnCards:'allowed hours', showDurationOnCards:'(?:durations?|lengths?)',
  showRepetitionOnCards:'(?:how often|repetitions?|frequenc(?:y|ies))', showTopicsOnCards:'topics?', showLocationOnCards:'(?:places?|locations?)',
  showCueOnCards:'status lines?', showOrderPillsOnCards:'(?:agenda )?order marks?',
};
const switches=()=>Object.values(UI_SETTING_TOGGLES).flat()
  .filter(row=>(!row.nativeOnly || window.TingsNative?.isNative) && !['reminders','pushDetailed'].includes(row.key) && (row.key==='minimalMode' || isMinimalMode() || !/^minimal[A-Z]/.test(row.key)))
  .map(row=>({key:row.key,title:row.title.replace(/’/g,"'"),words:SWITCH_WORDS[row.key]}));

const seg=(id,value,attribute='segValue')=>[...document.querySelectorAll('#'+id+' button')].find(button=>button.dataset[attribute]===String(value));
const say=(name,value)=>`The ${name} is ${value} now.`;
// name: how the setting is asked for. values: what each choice is called.
const CHOICES=[
  {key:'themeMode',title:'theme',name:'theme|appearance|app theme|color mode|colour mode',tap:value=>seg('theme-mode-seg',value),
    values:{dark:'dark(?: mode| theme)?|night(?: mode)?|black',light:'light(?: mode| theme)?|day(?: mode)?|white|bright(?: mode)?',system:'(?:system|automatic|auto|phone)(?: mode| theme)?|(?:same as|match|follow)(?: the| my)? (?:system|phone|device)'},
    alone:'dark (?:mode|theme)|night mode|light (?:mode|theme)|day mode|system (?:mode|theme)', off:{dark:'light',light:'dark'}, fallback:'system', spoken:{system:'the same as your device'}, done:{dark:'Dark mode is on.',light:'Light mode is on.',system:'The theme follows your device now.'}},
  {key:'fontScale',title:'text size',name:'(?:text|font|letter|writing|words?) ?(?:size)?',tap:value=>seg('font-scale-seg',value),
    values:{small:'small|smallest|tiny',medium:'medium|normal|regular|default|standard',large:'large|largest|big|biggest|huge|extra large'},
    alone:'(?:small|medium|normal|large|big) (?:text|font|letters)', order:['small','medium','large'],
    bigger:/^(?:(?:make|set|turn) (?:the |my )?(?:text|font|letters|words|writing|everything|it all)(?: size)? (?:bigger|larger|up)|(?:bigger|larger) (?:text|font|letters|words)(?: size)?|(?:increase|raise|enlarge) (?:the |my )?(?:text|font)(?: size)?|zoom in|i can't (?:read|see) (?:this|it|that|the text)|(?:the |this )?(?:text|font) is too small|it's too small)$/,
    smaller:/^(?:(?:make|set|turn) (?:the |my )?(?:text|font|letters|words|writing|everything|it all)(?: size)? (?:smaller|down)|smaller (?:text|font|letters|words)(?: size)?|(?:decrease|reduce|lower) (?:the |my )?(?:text|font)(?: size)?|zoom out|(?:the |this )?(?:text|font) is too (?:big|large)|it's too big)$/},
  {key:'colorPalette',title:'app color',spoken:{default:'the normal one',neutral:'gray',sage:'green',sky:'blue',lavender:'purple',sand:'sand'},name:'(?:app )?(?:colou?rs?|colou?r (?:palette|scheme|theme)|palette|accent(?: colou?r)?)',tap:value=>seg('color-palette-picker',value,'paletteValue'),
    values:{default:'default|normal|original|standard',neutral:'neutral|gr[ae]y',sage:'sage|green',sky:'sky|blue|sky blue',lavender:'lavender|purple|violet',sand:'sand|beige|brown|yellow'}},
  {key:'cardDetailLevel',title:'item detail',name:'(?:item|card)s?(?: details?| level)?|details? on (?:cards|items)|detail level',tap:value=>seg('card-detail-seg',value,'cardDetail'),
    values:{simple:'simple|less|fewer|basic|short',detailed:'detailed|full|more|all'},alone:'(?:simple|detailed) (?:cards|items|view)|(?:show )?(?:more|less|fewer) details?(?: on (?:the )?(?:cards|items))?'},
  {key:'showAgendaTimesOnCards',title:'time on items',name:'(?:scheduled |agenda |planned )?times?(?: on (?:the |each |my )?(?:cards?|items?|list))?',onOff:{true:'time',false:'hide'},tap:value=>seg('agenda-time-seg',value),
    values:{time:'time|show|shown|on|full',icon:'symbol|icon|symbol only',hide:'hide|hidden|off|none'},spoken:{time:'shown',icon:'a symbol',hide:'hidden'}},
  {key:'weatherTempUnit',title:'temperature unit',name:'(?:temperatures?|weather)(?: units?)?|units?',tap:value=>seg('weather-temp-unit-seg',value),
    values:{c:'(?:in )?(?:degrees )?(?:celsius|centigrade)',f:'(?:in )?(?:degrees )?fahrenheit',auto:'automatic|auto'},alone:'(?:degrees )?(?:celsius|centigrade|fahrenheit)',spoken:{c:'Celsius',f:'Fahrenheit',auto:'automatic'}},
  {key:'weatherPrecipUnit',title:'rain unit',name:'(?:rain|precipitation|snow)(?: units?)?',tap:value=>seg('weather-precip-unit-seg',value),values:{mm:'(?:in )?(?:mm|millimet(?:er|re)s?)',in:'(?:in )?inch(?:es)?',auto:'automatic|auto'},spoken:{mm:'millimeters',in:'inches'}},
  {key:'weatherWindUnit',title:'wind unit',alone:'miles(?: per hour)?|kilomet(?:er|re)s(?: per hour)?|mph|kmh',name:'wind(?: speed)?(?: units?)?',tap:value=>seg('weather-wind-unit-seg',value),values:{kmh:'(?:in )?(?:km ?\\/? ?h|kilomet(?:er|re)s(?: (?:per|an) hour)?)',mph:'(?:in )?(?:mph|miles(?: (?:per|an) hour)?)',auto:'automatic|auto'},spoken:{kmh:'kilometers per hour',mph:'miles per hour'}},
  {key:'defaultTravelMode',title:'usual way to travel',name:'(?:default |usual )?(?:travel|transport|commute)(?: mode)?|(?:how i|the way i) (?:travel|get around)',tap:value=>seg('travel-mode-seg',value,'travelMode'),
    values:{driving:'driv(?:e|ing)|car|by car',walking:'walk(?:ing)?|on foot|foot',bicycling:'(?:bik|cycl|bicycl)(?:e|ing)|by bike|bicycle',transit:'(?:by )?(?:(?:public )?(?:transit|transport)|bus|train|subway|metro)'},
    alone:'i (?:usually|always|normally|mostly) (?:drive|walk|bike|cycle|(?:take|use) (?:the |public )?(?:bus|train|subway|metro|transport|transit))(?: (?:places|everywhere|around))?|i (?:(?:drive|walk|bike|cycle) everywhere|(?:take|use) (?:the |public )?(?:bus|train|subway|metro|transport|transit))(?: everywhere)?|public (?:transport|transit)',spoken:{driving:'driving',walking:'walking',bicycling:'cycling',transit:'public transit'}},
  {key:'completedTaskRetentionDays',title:'cleanup of finished tasks',name:'(?:delete|remove|clean ?up|clear) (?:completed|finished|done|old) tasks(?: automatically)?(?: after)?',tap:value=>seg('completed-task-retention-seg',value),
    values:{0:'never|off|no',7:'(?:after )?(?:7 days|seven days|a week|1 week|one week)',3:'(?:after )?(?:3|three) days',2:'(?:after )?(?:2|two) days'},spoken:{0:'off',7:'after 7 days',3:'after 3 days',2:'after 2 days'}},
  {key:'prayerMadhab',title:'Asr calculation',name:'(?:asr(?: school| time| calculation)?|madhab|prayer school)',tap:value=>seg('prayer-madhab-seg',value,'prayerMadhab'),values:{shafi:'shafi\'?i?|standard|earlier',hanafi:'hanafi|later'},spoken:{shafi:'standard',hanafi:'Hanafi'}},
  {key:'defaultType',title:'first choice on the add page',name:'(?:the )?add page(?: start(?:s)?(?: with)?)?',tap:value=>seg('default-type-seg',value,'defaultType'),values:{keepup:'habits?|build',task:'tasks?',reduce:'limits?',zero:'stop'},spoken:{keepup:'habit',task:'task',reduce:'limit',zero:'stop'}},
];
const PRIORITIES=['urgent','high','normal','flexible','low','someday'];

function snapshot(){return JSON.stringify(sortSettings);}
// Put back only what this change touched, so later changes survive an undo.
function undoOf(before){
  const old=JSON.parse(before), touched=Object.keys({...old,...sortSettings}).filter(key=>JSON.stringify(old[key])!==JSON.stringify(sortSettings[key]));
  return ()=>{
    updateSortSetting(Object.fromEntries(touched.map(key=>[key,old[key]])));
    applyAppearanceSettings();
    if(typeof renderBlockedTimeControls==='function')renderBlockedTimeControls();
    render();
    return true;
  };
}
function flip(row,want){
  const now=Boolean(sortSettings[row.key]);
  const name=row.title.replace(/^(?:show|use) /,''), label=name.charAt(0).toUpperCase()+name.slice(1);
  const many=/[^s]s$/.test(name) && !/progress$|^weather /i.test(name), state=`${many?'are':'is'} ${want?'on':'off'}`;
  const about={kind:'setting',row};
  if(now===want)return {say:`${label} ${many?'are':'is'} already ${want?'on':'off'}.`,about};
  const before=snapshot();
  toggleAppSettingButton({dataset:{settingToggle:row.key}});
  if(Boolean(sortSettings[row.key])!==want)return {say:`I couldn’t change ${name}.`};
  if(row.key==='showTrailOnCards' || row.key==='compactMode')applyAppearanceSettings();
  return {say:`${label} ${state}.`,undo:undoOf(before),about};
}
function choose(choice,value){
  const spoken=choice.spoken?.[value] || value, about={kind:'setting',key:choice.key};
  if(String(sortSettings[choice.key])===String(value))return {say:choice.done?.[value]?.replace(' is on',' is already on').replace(/ now\.$/,' already.') || `The ${choice.title} is already ${spoken}.`,about};
  const before=snapshot(), button=choice.tap(value);
  if(!button)return onlyInApp?.() || null;
  button.click();
  return {say:choice.done?.[value] || say(choice.title,spoken),undo:undoOf(before),about};
}
const valueOf=(choice,text)=>Object.entries(choice.values).find(([,words])=>new RegExp(`^(?:${words})$`).test(text))?.[0];

// ------------------------------------------------- a setting without its value

// words: how the setting is asked for. options: [button, what it says].
const HALVES=[
  {key:'themeMode',words:'themes?|appearance|app theme|colou?r mode|look(?: of (?:the )?(?:app|tings))?|mode',ask:'Which theme?',options:[['Light','light theme'],['Dark','dark theme'],['Same as my device','system theme']]},
  {key:'colorPalette',words:'(?:app )?(?:colou?rs?|colou?r (?:palette|scheme|theme)|palette|accent(?: colou?r)?)(?: of (?:the )?(?:app|tings))?',ask:'Which color?',options:[['Green','set the color to green'],['Blue','set the color to blue'],['Purple','set the color to purple'],['Sand','set the color to sand'],['Gray','set the color to gray'],['Normal','set the color to normal']]},
  {key:'fontScale',words:'(?:text|font|letter|letters|writing)(?: ?size)?|size of (?:the )?(?:text|font|letters)|fonts?',ask:'Which text size?',options:[['Small','small text'],['Medium','medium text'],['Large','large text']]},
  {key:'cardDetailLevel',words:'(?:item|card)s? details?|details? on (?:the )?(?:cards|items)|detail level|how much (?:the )?(?:cards|items) show',ask:'How much should each item show?',options:[['Less','simple items'],['More','detailed items']]},
  {key:'weatherTempUnit',words:'temperature units?|degrees',ask:'Which unit?',options:[['Celsius','use celsius'],['Fahrenheit','use fahrenheit']]},
  {words:'(?:weather )?units?|measurements?|unit system|measurement units?',ask:'Which units?',options:[['Metric','use metric units'],['Imperial','use imperial units']]},
  {key:'defaultTravelMode',words:'(?:travel|transport|commute) ?(?:mode|type|way)?|(?:usual )?way (?:to travel|i travel|i get around)|how i (?:travel|get around|commute)',ask:'How do you usually get around?',options:[['Drive','i usually drive'],['Public transit','i usually take the bus'],['Cycle','i usually bike'],['Walk','i usually walk']]},
  {words:'default (?:length|duration|time)(?: (?:of|for) (?:new )?(?:items|tasks|habits))?|how long new (?:items|tasks|habits) (?:take|are)',now:()=>'New items take '+sayLength(sortSettings.taskDefaults?.durationMinutes || 30)+' now.',ask:'How long should new items take?',options:[15,30,45,60].map(n=>[sayLength(n).replace(/^\w/,c=>c.toUpperCase()),'set the default length to '+n+' minutes'])},
  {words:'default (?:priority|importance)(?: (?:of|for) (?:new )?(?:items|tasks|habits))?',now:()=>'New items are '+PRIORITIES[sortSettings.taskDefaults?.priority ?? 2]+' priority now.',ask:'Which priority should new items get?',options:['high','normal','low'].map(name=>[name[0].toUpperCase()+name.slice(1),'set the default priority to '+name])},
];
// These are also things an item has, so with an item in use they are about it.
const OF_ITEM=/^(?:colou?rs?|size|mode|time|details?|length|travel|transport|look)$/;
const CHANGE='(?:change|set|switch|adjust|update|edit|pick|choose|modify|customi[sz]e|try|select|i want|give me|use|make)(?: to)?';
function half(q,locked){
  const told=HALVES.find(({words,now})=>now && new RegExp(`^(?:what(?:'s| is| are)|how long is)(?: the| my)? (?:${words})$`).test(q));
  if(told)return {say:told.now(),choices:[{label:'Change it',say:`change the default ${/length/.test(told.words) ? 'length' : 'priority'}`}]};
  const asked=q.match(new RegExp(`^${CHANGE}(?: (?:the|my|an?|another|a different|some|other|different|new|app's))* (.+)$`))?.[1] || q.match(/^(?:what|which) (.+?)s? (?:are there|can i (?:use|pick|choose|have)|do you have)$/)?.[1];
  if(!asked || locked && OF_ITEM.test(asked))return null;
  const row=HALVES.find(({words})=>new RegExp(`^(?:${words})$`).test(asked) || new RegExp(`^(?:${words})$`).test(asked+'s'));
  const choice=row?.key && CHOICES.find(({key})=>key===row.key), value=choice && (sortSettings[choice.key] ?? choice.fallback);
  const now=row?.now ? row.now() : choice && value!=null ? `It is ${choice.spoken?.[value] || value} now.` : '';
  if(row)return {say:(now ? now+' ' : '')+row.ask,ask:true,about:{kind:'setting',key:row.key,asked:true},choices:row.options.map(([label,say])=>({label,say}))};
  const take=(say,form)=>({say,ask:true,choices:[{label:'Never mind',say:'never mind'}],about:{kind:'take',take:text=>settingsCommand(form(tidy(text).replace(/^(?:(?:it's|it is|call it|from|called|um|uh)[, ]+)+/i,'').replace(/[.!]+$/,'')))}});
  const block=label=>{const at=normalizeBlockedTimes(sortSettings.blockedTimes).find(block=>block.label.toLowerCase()===label);return at && !at.startAnchor && !at.endAnchor ? `${label==='sleep' ? 'Sleep' : 'Work'} is ${sayClock(at.start)} to ${sayClock(at.end)} now. ` : '';};
  if(/^(?:sleep(?:ing)?(?: times?| hours?| schedule)?|bed ?time|wake[- ]?up time)$/.test(asked))return take(block('sleep')+'When do you go to bed and get up? Say it like “11 to 7”.',text=>/^(?:i |wake)/i.test(text) ? text : 'i sleep from '+text);
  if(/^(?:work(?:ing)?(?: times?| hours?| schedule)|office hours)$/.test(asked))return take(block('work')+'When do you work? Say it like “9 to 5 on weekdays”.',text=>/^i /i.test(text) ? text : 'i work from '+text);
  return null;
}
// "Add a topic": the next sentence is its name.
function nameless(q){
  const take=(say,form)=>({say,ask:true,choices:[{label:'Never mind',say:'never mind'}],about:{kind:'take',take:text=>settingsCommand(form(tidy(text).replace(/^(?:(?:it's|it is|call it|called|name it|um|uh)[, ]+)+/i,'').replace(/[.!]+$/,'')))}});
  if(/^(?:add|create|make|new|i want|set up)(?: a| an| the| another| my)?(?: new)? (?:topic|tag|category)$/.test(q))return take('What should the topic be called?',text=>'add a topic called '+text);
  if(/^(?:add|create|make|new|set up|set)(?: an?| the| another| my)?(?: new)? (?:busy|blocked|reserved) times?$/.test(q))return take('What is it for, and when? Say it like “lunch from 12 to 1”.',text=>/^i(?:'m)? /i.test(text) ? text : 'add a busy time for '+text);
  return null;
}
// What is said right after a setting: "turn it off", "no, light", "even bigger".
export function settingFollow(text,{key,row}){
  const q=tidy(text).toLowerCase().replace(/[’]/g,"'").replace(/[.!?]+$/,'').replace(/ (?:please|then|again|now)$/,'');
  const off=/^(?:no,? |actually,? )?(?:(?:turn|switch|put) (?:it|that|this|them) off|(?:turn|switch) off|disable (?:it|that)|off)$/.test(q), on=/^(?:no,? |actually,? )?(?:(?:turn|switch|put) (?:it|that|this|them)(?: back)? on|(?:turn|switch) (?:back )?on|enable (?:it|that)|(?:back )?on)$/.test(q);
  if(row)return off || on ? flip(row,on) : null;
  const choice=CHOICES.find(one=>one.key===key);
  if(!choice)return null;
  if(off || on){const value=off ? choice.off?.[sortSettings[key]] ?? (choice.onOff && choice.onOff.false) : choice.onOff?.true;return value ? choose(choice,value) : null;}
  const more=choice.order && q.replace(/^(?:(?:no|make it|a|and|still|it's|that's|even|just|one|go|try)[, ]+)+/,'');
  if(more){
    const way=/^(?:(?:bit|little|lot|much) )*(?:bigger|larger|more|up|too small)(?: (?:still|size|up))?$/.test(more) ? 1 : /^(?:(?:bit|little|lot|much) )*(?:smaller|less|down|too (?:big|large))(?: (?:still|size|down))?$/.test(more) ? -1 : 0;
    if(way){const at=choice.order.indexOf(sortSettings[key] || 'medium')+way;return choice.order[at] ? choose(choice,choice.order[at]) : {say:way>0 ? 'The text is already as large as it gets. Your phone’s own text size can make it larger.' : 'The text is already as small as it gets.',about:{kind:'setting',key}};}
  }
  const said=q.replace(/^(?:(?:no|nope|sorry|actually|i meant?|i said|make (?:it|that)|(?:change|set|switch) (?:it |that )?(?:back )?to|(?:go )?back to|what about|how about|and|now|try|use|rather|instead|go with|the|a)[, ]+)+/,'').replace(/ (?:one|instead|too)$/,''), value=valueOf(choice,said);
  if(value!=null)return choose(choice,value);
  // "Change the theme", "blue": the other half of the look.
  const other=/^(?:themeMode|colorPalette)$/.test(key) && CHOICES.find(one=>one.key===(key==='themeMode' ? 'colorPalette' : 'themeMode')), look=other && valueOf(other,said);
  return look ? choose(other,look) : null;
}

// A clock time that says which half of the day it is in. "10:30" does not.
const EXACT=/[ap]m\b|noon|midnight|^(?:0\d|00|1[3-9]|2[0-3]):/;
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
export function readDays(text){
  if(!text || /^(?:every ?day|daily|each day|all week)$/.test(text))return [];
  if(/week ?days?\b|monday (?:to|through) friday/.test(text))return [1,2,3,4,5];
  if(/week ?ends?\b/.test(text))return [0,6];
  const days=WEEK.map((day,index)=>new RegExp(`\\b${day}s?\\b`).test(text) ? index : -1).filter(index=>index>=0);
  return days.length ? days : null;
}
const sayDays=days=>!days.length || days.length===7 ? 'every day' : String(days)==='1,2,3,4,5' ? 'on weekdays' : String(days)==='0,6' || String(days)==='6,0' ? 'at weekends' : 'on '+sayList(days.map(day=>WEEK[day][0].toUpperCase()+WEEK[day].slice(1)));
const DAYS='(?: ((?:every ?day|daily|each day|all week|(?:on |every )?(?:week ?days|week ?ends?|weekday|monday (?:to|through) friday|(?:\\w+days?)(?:(?:,? and |, )\\w+days?)*))))?';
const sayBlock=block=>`${block.label} ${block.startAnchor || block.endAnchor ? 'at changing times' : 'from '+sayClock(block.start)+' to '+sayClock(block.end)}, ${sayDays(block.days)}`;

// Sleep, work and other times that must stay free of items.
function busyTimes(q){
  const blocks=()=>normalizeBlockedTimes(sortSettings.blockedTimes);
  const store=(next,text)=>{
    const before=snapshot();
    updateSortSetting({blockedTimes:next},{renderNow:false});
    renderBlockedTimeControls();render();
    return JSON.stringify(normalizeBlockedTimes(sortSettings.blockedTimes))===JSON.stringify(normalizeBlockedTimes(JSON.parse(before).blockedTimes)) ? {say:text.replace(/^Sleep is now /,'Sleep is already ').replace(/^Busy time \w+: /,'You already have ')} : {say:text,undo:undoOf(before)};
  };
  const clock=text=>{const when=readWhen('at '+text.replace(/^(?:at|around|about) /,''),Date.now(),{repeats:true});return when?.minute ?? null;};
  if(/^(?:what are|what're|list|show(?: me)?|tell me|read)(?: my| the)? (?:busy|blocked|reserved) (?:times?|hours)$|^when am i (?:always |usually )?busy$/.test(q)){
    const all=blocks();
    return {say:all.length ? 'Your busy times: '+all.slice(0,6).map(sayBlock).join('; ')+'.' : 'You have no busy times. Say “I work from 9 to 5 on weekdays” to add one.'};
  }
  const find=label=>blocks().findIndex(block=>block.label.toLowerCase()===label || new RegExp(`\\b${label.replace(/[^\w ]/g,'')}\\b`).test(block.label.toLowerCase()));
  const asked=q.match(/^(?:when|what time) (?:do i|is my|am i) (?:usually )?(?:go to )?(sleep|asleep|sleeping|bed ?time|bed|wake up|get up|work|(?:have |eat )?(?:lunch|dinner|breakfast))$/);
  if(asked){
    const label=/sleep|bed|up/.test(asked[1]) ? 'sleep' : asked[1].replace(/^(?:have|eat) /,''), block=blocks()[find(label)];
    if(!block)return null;
    return {say:/up/.test(asked[1]) ? 'You wake up at '+sayClock(block.end)+'.' : 'You have '+sayBlock(block)+'.'};
  }
  const night=q.match(new RegExp(`^(?:(?:set|change|make|move) (?:my )?(?:sleep(?:ing)?(?: time| hours| schedule)?|bed ?time) (?:to |from |is )?|i (?:usually )?(?:sleep|go to (?:bed|sleep)|am asleep) (?:from |between |at )?|(?:my )?(?:sleep(?:ing)?(?: time| hours)?|bed ?time) is (?:from |at )?)(.+?)(?:(?: to | until | till |,? and (?:i )?(?:wake up|get up|up|wake)(?: at)? | and )(.+))?$`));
  const wake=q.match(/^(?:(?:set|change|make|move) (?:my )?(?:wake[- ]?up|waking|alarm|get up)(?: time)? (?:to |at )?|i (?:usually )?(?:wake up|get up|wake) (?:at )?|(?:my )?wake[- ]?up(?: time)? is (?:at )?)(.+)$/);
  if(night || wake){
    const all=blocks(), at=find('sleep'), old=all[at] || {label:'sleep',days:[],start:1380,end:420};
    let start=old.start, end=old.end;
    if(wake){
      const read=wake[1].match(/^(?:at )?(\S+(?: \S+)?)$/) && clock(EXACT.test(wake[1]) ? wake[1] : wake[1]+' am');
      if(read==null)return null;
      end=read;
    }else{
      const evening=text=>{const minute=clock(EXACT.test(text) ? text : text+(/^(?:12|twelve|1|one|2|two)\b/.test(text) ? ' am' : ' pm'));return minute;};
      start=evening(night[1]);
      if(start==null)return null;
      if(night[2])end=clock(EXACT.test(night[2]) ? night[2] : night[2]+' am');
      if(end==null)return null;
    }
    if(start===end)return {say:'Bedtime and wake-up time can’t be the same.'};
    const next=all.slice(), block={...old,start,end,startAnchor:null,endAnchor:null};
    if(at<0)next.push(block);else next[at]=block;
    return store(next,`Sleep is now ${sayClock(start)} to ${sayClock(end)}.`);
  }
  const range='(?:from |between )?(.+?) (?:to|until|till|and|-) (.+?)';
  const add=q.match(new RegExp(`^i (?:usually )?(?:work|am at work) ${range}${DAYS}$`))?.slice(1)
    || q.match(new RegExp(`^(?:set|change|make) (?:my )?work(?:ing)?(?: hours| time| schedule)? (?:to )?${range}${DAYS}$`))?.slice(1);
  const named=!add && (q.match(new RegExp(`^(?:add|create|make|set)(?: a| my)?(?: new)? (?:busy|blocked|reserved) (?:time|block)(?: (?:for|called|named))? (.+?)(?: is)? ${range.replace(')?',')')}${DAYS}$`))
    || q.match(new RegExp(`^(?:make|mark|set|block(?: off| out)?|reserve|keep) (?:my |the )?(.+?) (?:(?:as |to be )?busy|blocked|free) ${range}${DAYS}$`))
    || q.match(new RegExp(`^(?:set|change|move)(?: my)? (.+?) (?:busy time|break|hours|time) (?:to )?${range}${DAYS}$`)));
  const kept=!add && !named && q.match(new RegExp(`^(?:block(?: off| out)?|keep|reserve|i'm (?:always )?busy|i am (?:always )?busy) ${range}(?: (?:for|with) (.+?))?(?: free)?${DAYS}$`));
  if(add || named || kept){
    const [label,from,to,days]=add ? ['work',...add] : named ? named.slice(1) : [kept[3] || 'busy',kept[1],kept[2],kept[4]];
    // "Block 2 to 4 tomorrow" is one event, not a weekly habit.
    if(kept && !kept[4])return null;
    const span=readRange(from.trim(),to.trim(),{today:false,now:Date.now()}), week=readDays(days?.replace(/^(?:on|every) (?!day)/,'').trim());
    if(!span || !week)return null;
    const all=blocks(), clean=label.replace(/^(?:my|the|a) /,'').slice(0,24), at=find(clean);
    if(all.length>=24 && at<0)return {say:'You already have 24 busy times. Remove one first.'};
    const block={...(at<0 ? {label:clean,days:week} : all[at]),start:span[0]%1440,end:span[1]%1440,startAnchor:null,endAnchor:null};
    // Work is on weekdays unless other days are said.
    if(days || at<0)block.days=!days && /^(?:work|office|school|job)$/.test(clean) ? [1,2,3,4,5] : week;
    const next=all.slice();
    if(at<0)next.push(block);else next[at]=block;
    return store(next,`Busy time ${at<0?'added':'changed'}: ${sayBlock(normalizeBlockedTimes([block])[0])}.`);
  }
  const drop=q.match(/^(?:remove|delete|clear)(?: my| the)? (?:busy time (?:for |called )?(.+)|(.+?) (?:busy time|block))$/);
  if(drop){
    const all=blocks(), at=find(drop[1] || drop[2]);
    if(at<0)return {say:'I couldn’t find that busy time. You have '+(sayList(all.map(block=>block.label)) || 'none')+'.'};
    return store(all.filter((_,index)=>index!==at),`Removed the busy time ${all[at].label}.`);
  }
  return null;
}

// Topics can be managed by voice. A place needs its address, so that page opens.
function topicsAndPlaces(q,locked){
  const topics=topicOptions(), known=name=>topics.find(topic=>topic.toLowerCase()===name.replace(/^the /,'').trim());
  if(/^(?:what|which)(?: are)?(?: my)? (?:topics|tags|categories)(?: do i have| are there| exist)?$|^(?:list|show(?: me)?|read)(?: all)?(?: my| the)? (?:topics|tags|categories)$/.test(q))
    return {say:topics.length ? 'Your topics are '+sayList(topics)+'.' : 'You have no topics. Say “add a topic called Work”.'};
  if(/^how many (?:saved )?(?:places|locations) do i have$|^(?:what|which)(?: are)?(?: my)?(?: saved)? (?:places|locations)(?: do i have| are there| are saved)?$|^(?:list|show(?: me)?|read)(?: all)?(?: my| the)?(?: saved)? (?:places|locations)$/.test(q)){
    const places=locationOptions().map(row=>row.name);
    return {say:places.length ? /^how many/.test(q) ? `You have ${places.length} places.` : 'Your places are '+sayList(places.slice(0,12))+(places.length>12 ? ', and more' : '')+'.' : 'You have no saved places yet. Say “add a place”.'};
  }
  const add=!locked && q.match(/^(?:add|create|make|new)(?: a| an| the| another)?(?: new)? (?:topic|tag|category)(?: (?:called|named|for))? (.+)$/);
  if(add){
    const name=cleanTopic(add[1].charAt(0).toUpperCase()+add[1].slice(1));
    if(known(name.toLowerCase()))return {say:`You already have the topic ${known(name.toLowerCase())}.`};
    const before=snapshot();
    updateSortSetting({topics:normalizeTopics([...topics,name])},{renderNow:false});
    renderTopicList();render();
    return {say:`Added the topic ${name}.`,undo:undoOf(before)};
  }
  const setTopics=change=>{
    const data=load(), changed=data.filter(h=>normalizeTopics(h.topics).some(change.has)).map(h=>({hid:h.hid,topics:[...h.topics]})), before=snapshot();
    change.settings();
    for(const h of data)if(changed.some(row=>row.hid===h.hid))h.topics=normalizeTopics(change.list(h.topics));
    save(data);renderTopicList();refreshOpenViews();
    const back=undoOf(before);
    return ()=>{
      const live=load();
      for(const row of changed){const h=live.find(h=>h.hid===row.hid);if(h)h.topics=row.topics;}
      save(live);back();renderTopicList();refreshOpenViews();
      return true;
    };
  };
  const rename=q.match(/^(?:rename|change)(?: the| my)? (?:topic|tag|category) (.+?) (?:to|as) (.+)$/) || q.match(/^(?:rename|change)(?: the| my)? (.+?) (?:topic|tag|category) (?:to|as) (.+)$/);
  if(rename){
    const old=known(rename[1]), name=cleanTopic(rename[2].charAt(0).toUpperCase()+rename[2].slice(1));
    if(!old)return {say:`You have no topic called ${rename[1]}. Your topics are ${sayList(topics) || 'empty'}.`};
    const list=all=>all.map(topic=>topic.toLowerCase()===old.toLowerCase() ? name : topic);
    return {say:`The topic ${old} is ${name} now.`,undo:setTopics({has:topic=>topic.toLowerCase()===old.toLowerCase(),list,settings:()=>updateSortSetting({topics:normalizeTopics(list(topics))},{renderNow:false})})};
  }
  const drop=q.match(/^(?:delete|remove)(?: the| my)? (?:topic|tag|category) (.+)$/) || !locked && q.match(/^(?:delete|remove)(?: the| my)? (.+?) (?:topic|tag|category)$/);
  if(drop && !(locked && !/^(?:delete|remove) the (?:topic|tag|category) .+ (?:everywhere|from (?:everything|all items|settings))$/.test(q))){
    const old=known(drop[1].replace(/ (?:everywhere|from (?:everything|all items|settings))$/,''));
    if(!old)return {say:`You have no topic called ${drop[1]}.`};
    const used=load().filter(h=>normalizeTopics(h.topics).some(topic=>topic.toLowerCase()===old.toLowerCase())).length, has=topic=>topic.toLowerCase()===old.toLowerCase();
    return {confirm:`Delete the topic ${old}?`+(used ? ` ${used===1 ? 'One item uses' : used+' items use'} it. The items stay.` : ''),yes:'Delete',
      run:()=>({say:`Deleted the topic ${old}.`,undo:setTopics({has,list:all=>all.filter(topic=>!has(topic)),settings:()=>updateSortSetting({topics:topics.filter(topic=>!has(topic))},{renderNow:false})})})};
  }
  if(!locked && /^(?:add|create|save|new)(?: a| an| the| another| my)?(?: new)? (?:place|location|address)(?: (?:called|named|for) .+| .+)?$/.test(q)){
    if(!openSettings('locations'))return null;
    document.getElementById('loc-open-picker')?.click();
    return {say:'Find the address here, then save it.',close:true};
  }
  if(/^(?:rename|change|edit|delete|remove|update|move|set)(?: the| my| a)? (?:(?:place|location|address)(?: (?!(?:of|for|on) (?!(?:the |my )?(?:home|work|office)$)).+)?|(?:home|work|office) address)$/.test(q) && !locked){
    if(!openSettings('locations'))return null;
    document.getElementById('open-locations-manager')?.click();
    return {say:'Here are your places.'};
  }
  return null;
}

// "New tasks should be 20 minutes": what a new item starts with.
function defaults(q){
  const match=q.match(/^(?:set |change |make )?(?:the |my )?default (duration|length|priority|importance)(?: (?:for|of) (?:new )?(?:items|tasks|habits))?(?: to| is| should be)? (.+?)$/)
    || q.match(/^(?:make |set )?new (?:items|tasks|habits)(?: should| to)?(?: be| take| are| last)? (.+?)(?: long)?(?: by default)?$/)?.reduce((out,part,index)=>index ? ['',/minute|hour/.test(part)?'duration':'priority',part] : out,null);
  if(!match)return null;
  const length=/duration|length/.test(match[1]), before=snapshot();
  if(length){
    const minutes=assistantParseDuration(match[2]), whole=splitLength('x for '+match[2].replace(/ long$/,'')).text==='x';
    if(!whole)return null;
    if(!minutes || clampDuration(minutes)!==minutes)return {say:'Choose between 1 and 720 minutes.'};
    updateSortSetting({defaultDurationMinutes:minutes,taskDefaults:{...sortSettings.taskDefaults,durationMinutes:minutes}},{renderNow:false});
    return {say:'New items will take '+sayLength(minutes)+'.',undo:undoOf(before)};
  }
  const level=match[2].replace(/^(?:an? )/,'').replace(/ priority$/,''), priority=/^(?:below )?\w+$/.test(level) ? assistantParsePriority(level) : null;
  if(priority==null)return null;
  updateSortSetting({defaultPriority:priority,taskDefaults:{...sortSettings.taskDefaults,priority}},{renderNow:false});
  return {say:'New items will be '+PRIORITIES[priority]+' priority.',undo:undoOf(before)};
}

// Pages of the settings sheet, by the words people use.
const PAGES={
  reminders:'reminders?|notifications?|alerts?|push notifications?',calendar:'calendars?|calendar sync|phone calendar',weather:'weather|forecast',prayer:'prayer(?: times?)?|relative times',
  blocked:'busy times?|sleep(?: time)?|blocked times?',locations:'places?|locations?|addresses',topics:'topics?|tags|categories',defaults:'defaults?|new item defaults',
  appearance:'appearance|display|look|colou?rs?|themes?|fonts?',cards:'cards|item details|what shows on (?:each item|cards)',cleanup:'cleanup|clean up|storage',family:'shared calendar|family(?: sharing)?|sharing',
  agenda:'two devices|second device|link(?:ing)? (?:a |another )?device|sync',assistant:'(?:local )?assistant|ai|model',siri:'siri',backup:'backups?|back up|export|import',
};
const SAID={reminders:'the reminders',calendar:'your phone calendars',weather:'the weather rules',prayer:'the prayer times',blocked:'your busy times',locations:'your places',topics:'your topics',defaults:'the defaults for new items',
  appearance:'the look of the app',cards:'what items show',cleanup:'the cleanup of finished tasks',family:'the shared calendar',agenda:'the link to a second device',assistant:'the assistant settings',siri:'Siri',backup:'your backup'};
// Never by voice: these change or delete everything at once.
const CAREFUL=/^(?:(?:please )?(?:delete|erase|clear|wipe|remove|reset|restore|start over|import|export|back ?up|save|download)(?: (?:all|my|the|of|everything|every|app|whole|entire|a|from))* (?:data|settings|app|everything|backup|tings|history)|(?:make|create)(?: me)? a backup|back ?up|factory reset|start over completely|clean(?: up)? now)$/;

export const settingsPage=name=>Object.entries(PAGES).find(([,words])=>new RegExp(`^(?:${words})$`).test(name))?.[0];
export function openSettings(name){
  // Siri cannot look on the page. It knows the pages by name.
  if(onlyInApp)return !name || settingsPage(name) || /\b(?:calendars?|profiles?|modes?|units?|sounds?|prayers?)$/.test(name) ? onlyInApp() : null;
  const shown=document.getElementById('settings-sheet').classList.contains('open') && 'settings-sheet';
  if(!name){if(!shown){closePages();openSettingsSheet();}return {say:'Here are the settings.',about:{kind:'page'},choices:[{label:'Back',say:'go back',icon:'arrow-left'}]};}
  const page=settingsPage(name);
  if(page==='reminders' && !window.TingsNative?.isNative)return {say:'Phone reminders work in the Tings app for iPhone and Android, not in a browser.'};
  ensureSettingsSectionHydrated('all');
  const opened={about:{kind:'page'},choices:[{label:'Back',say:'go back',icon:'arrow-left'}]};
  const head=page && document.getElementById('settings-'+page+'-head');
  const entry=head ? settingsSearchEntries().find(row=>row.target===head)
    : searchRankEntries(settingsSearchEntries(),detailSearchNormalize(name).split(' ').filter(Boolean),SETTINGS_SEARCH_RULES,true)[0]?.entry;
  if(!entry && (head || page) && isMinimalMode())return {say:'Minimal mode hides that part of settings. Say “turn off minimal mode” to see it.'};
  if(!entry)return head ? {say:'That part of settings isn’t available here.'} : null;
  if(!shown){closePages();openSettingsSheet();}
  revealSettingsSearchEntry(entry);
  const own=SAID[page] || SAID[entry.target?.id?.match(/^settings-(\w+)-head$/)?.[1]];
  return {say:own ? `Here ${/^(?:the cleanup|the shared|the look|what|the link|siri|your backup)/i.test(own) ? 'is' : 'are'} ${own}, in settings.` : `Here is “${entry.label}”, in settings.`,...opened};
}

// Returns {say, undo} for a settings sentence, or null when it is not one.
export function settingsCommand(text,locked=false){
  const q=tidy(text).toLowerCase().replace(/[’]/g,"'").replace(/[.!?]+$/,'')
    .replace(/^(?:(?:can|could|would|will) (?:you|i) (?:please )?|please |i want to |i'd like to |i need to |let's )/,'')
    .replace(/^(?:make|keep)(?: the| my)? (?:cards|items) (?:simpler|simple|cleaner|smaller)$/,'simple items').replace(/^(?:make|show)(?: the| my)? (?:cards|items) (?:more detailed|with more details?)$/,'detailed items').replace(/^(?:it's|it is|this is|(?:the )?(?:screen|app|display) is|that's) (?:way |much )?too (?:bright|white|dark|light)$/,'change the theme').replace(/ (?:please|for me|now|again|in the app|in tings|on this app)$/,'');
  if(CAREFUL.test(q)){
    const reset=/reset|start over|factory/.test(q), wipe=/delete|erase|wipe|clear|remove/.test(q), clean=/^clean/.test(q);
    openSettings(clean ? 'cleanup' : 'backup');
    const button=document.getElementById(clean ? 'retention-clean-now' : /import|restore/.test(q) ? 'backup-import' : reset ? 'settings-reset' : wipe ? 'settings-clear-data' : 'backup-export');
    const entry=button && settingsSearchEntries().find(row=>row.target===button);
    if(entry)revealSettingsSearchEntry(entry);
    return {say:'I leave that one to you, because it affects everything. The button is marked in settings.'};
  }
  if(/^(?:log|sign) (?:out|in)(?: of tings)?$|^(?:what(?:'s| is) )?my account$/.test(q))return {say:'Tings has no account. Everything stays on this device.'};
  if(/^(?:(?:use|set|show|change to|switch to|turn on|turn off|make|make it|change|start)(?: the| my)? )?(?:(?:24|12|twenty[- ]four|twelve)[- ]hour (?:clock|time|format)|military time|(?:language|app language)(?: to \w+)?|(?:the )?week(?: to)? starts? on \w+day|(?:the )?week on \w+day|week(?: to)? start(?: on)? \w+day|haptics?|vibrations?)$/.test(q))return {say:'Tings has no setting for that. It follows your device.'};
  if(!locked || / my /.test(q)){
    if(/^(?:stop|don't|do not|turn off|disable|deactivate|allow|turn on|enable|start|never)(?: \w+){0,3} (?:my |live |device |phone )*location(?: (?:access|tracking|services?|requests?))?$/.test(q))return openSettings('live location') || openSettings('locations');
  }
  const busy=nameless(q) || busyTimes(q) || defaults(q) || topicsAndPlaces(q,locked) || half(q,locked);
  if(busy)return busy;
  // "Make it dark" and "make the app blue": only what no item can be.
  const look=q.match(/^(?:make|turn|set|change|switch)(?: (?:it|everything|this|(?:the |my )?(?:whole )?(?:app|screen|background|interface|(?:app )?theme)|tings|the app's color))(?: to| into)? (?:the )?(.+?)(?: mode| colou?r)?$/), dark=look && /^(?:dark|light|black|white|bright)$/.test(look[1]) && !/^(?:make|set) it light$/.test(q), tint=look && /^(?:gr[ae]y|green|blue|purple|violet|lavender|sage|sand|beige)$/.test(look[1]);
  if((dark || tint) && (!locked || /^dark$/.test(look[1]) || !/^\w+ (?:it|this) /.test(q)))return choose(CHOICES[dark ? 0 : 2],valueOf(CHOICES[dark ? 0 : 2],look[1].replace('bright','light')));

  const ask=q.match(/^(?:is|are) (?:the |my )?(.+?) (on|off|enabled|disabled|showing|hidden)$/);
  const onOff=q.match(/^(?:turn|switch|put) (on|off) (?:the |my )?(.+)$/) || q.match(/^(?:turn|switch|put) (?:the |my )?(.+?) (on|off)$/)
    || q.match(/^(?:the |my )?(.+?) (on|off)$/);
  const lead=q.match(new RegExp(`^(${ON}|${OFF}) (?:the |my |a )?(.+)$`));
  const [name,want]=ask ? [ask[1],null] : onOff ? (/^(?:on|off)$/.test(onOff[1]) ? [onOff[2],onOff[1]==='on'] : [onOff[1],onOff[2]==='on'])
    : lead ? [lead[2],new RegExp(`^(?:${ON})$`).test(lead[1])] : [q,true];
  const bare=name.replace(/ (?:setting|option|feature)$/,'').replace(/ on (?:the |my |each )?(?:cards?|items?|home|home screen|list)$/,'');

  if(/^(?:mute|be quiet|silence|quiet)(?: the)?(?: app| sounds?)?$/.test(q))return flip({key:'soundEffects',title:'gentle sounds'},false);
  if(/^unmute(?: the)?(?: app| sounds?)?$/.test(q))return flip({key:'soundEffects',title:'gentle sounds'},true);

  // Theme, text size, colors and the other either-or settings.
  for(const choice of CHOICES){
    if(choice.bigger?.test(q) || choice.smaller?.test(q)){
      const at=choice.order.indexOf(sortSettings[choice.key] || 'medium')+(choice.bigger.test(q)?1:-1);
      if(!choice.order[at])return {say:choice.bigger.test(q) ? 'The text is already as large as it gets. Your phone’s own text size can make it larger.' : 'The text is already as small as it gets.'};
      return choose(choice,choice.order[at]);
    }
    const current=choice.spoken?.[sortSettings[choice.key]] || sortSettings[choice.key];
    if(new RegExp(`^(?:what(?:'s| is)|which|what)(?: is)?(?: the| my)? (?:current )?(?:${choice.name})(?: (?:am i using|is (?:it|this|on|set)))?$`).test(q))return {say:`The ${choice.title} is ${current}.`};
    if(choice.alone && new RegExp(`^(?:${choice.alone})$`).test(name)){
      let value=valueOf(choice,name) || Object.entries(choice.values).find(([,words])=>new RegExp(`\\b(?:${words})\\b`).test(name))?.[0];
      if(ask)return {say:`${String(sortSettings[choice.key])===value ? 'Yes' : 'No'}, the ${choice.title} is ${current}.`};
      if(want===false)value=choice.off?.[value];
      if(value)return choose(choice,value);
    }
    if(choice.onOff && (onOff || lead) && new RegExp(`^(?:${choice.name})$`).test(name) && !(locked && name===bare && !onOff))return choose(choice,choice.onOff[want]);
    const set=q.match(new RegExp(`^(?:(?:set|change|switch|make|turn|put|use|show|have|i want)(?: the| my)? )?(?:${choice.name})(?: (?:to|as|in|into|is|be|should be))? (.+)$`));
    const value=set && valueOf(choice,set[1].replace(/^(?:the |a )/,''));
    if(value!=null)return choose(choice,value);
    const flipped=q.match(new RegExp(`^(?:use|set|switch to|change to|show|make it|go)(?: the)? (.+?)(?: (?:for|as) (?:the |my )?(?:${choice.name}))$`));
    const other=flipped && valueOf(choice,flipped[1]);
    if(other!=null)return choose(choice,other);
  }
  const units=q.match(/^(?:use |switch to |change to |show |(?:set|change|switch)(?: the| my)? units to )?(?:the )?(metric|imperial)(?: units| system)?$/);
  if(units){
    const before=snapshot(), metric=units[1]==='metric';
    for(const [key,value] of [['weatherTempUnit',metric?'c':'f'],['weatherPrecipUnit',metric?'mm':'in'],['weatherWindUnit',metric?'kmh':'mph']])CHOICES.find(row=>row.key===key).tap(value)?.click();
    return {say:`Weather is in ${units[1]} units now.`,undo:undoOf(before)};
  }
  if(ask || onOff || lead || SWITCH_WORDS.minimalMode && new RegExp(`^(?:${SWITCH_WORDS.minimalMode}|${SWITCH_WORDS.compactMode})$`).test(q)){
    // "Show duration" could be about the locked item. "On cards" or "on/off" is not.
    const plain=locked && !onOff && !ask && bare===name;
    const row=switches().find(row=>!(plain && /OnCards$/.test(row.key) && row.key!=='showTrailOnCards') && (row.title===bare || row.title.replace(/^(?:show|use) /,'')===bare || row.words && new RegExp(`^(?:${row.words})$`).test(bare)));
    if(row){
      const now=Boolean(sortSettings[row.key]);
      if(ask){const right=/on|enabled|showing/.test(ask[2])===now;return {say:`${right?'Yes':'No'}, it’s ${now?'on':'off'}.`};}
      return flip(row,want);
    }
    if((onOff || ask || lead) && /^(?:reminders?|notifications?|alerts?)$/.test(bare)){
      if(!window.TingsNative?.isNative)return {say:'Phone reminders work in the Tings app for iPhone and Android, not in a browser.'};
      const now=Boolean(sortSettings.reminders);
      if(ask)return {say:`Reminders are ${now?'on':'off'}.`};
      if(now===want)return {say:`Reminders are already ${now?'on':'off'}.`};
      void toggleReminders();
      return {say:want ? 'Turning reminders on.' : 'Reminders are off.',undo:()=>{void toggleReminders();return true;}};
    }
    // "Turn off my calendar" has no switch of its own. That part of settings opens.
    const part=(onOff || lead && /^(?:turn|switch|disable|deactivate|enable|activate|hide|stop)/.test(lead[1])) && !/^(?:places?|locations?|topics?|cards|defaults?|busy times?)$/.test(bare) && settingsPage(bare), opened=part && openSettings(bare);
    if(opened)return /^Here (?:is|are) /.test(opened.say) ? {...opened,say:opened.say.replace(/\.$/,'')+'. You can change that there.'} : opened;
  }

  // Everything else in settings opens at the right place.
  const find=q.match(/^(?:where (?:is|are|do i find|can i find|can i change|do i change|would i find)|how do i (?:get to|find|open))(?: the| my)? (.+?)(?: settings?| option| switch| button)?$/)?.[1];
  if(/^(?:app |tings )?(?:settings?|preferences|options)$/.test(find || '') || /^what(?:'s| is| are)(?: in| all)?(?: the| my)? (?:app )?settings$|^what (?:can i (?:change|set)|settings are there)$/.test(q))return openSettings('');
  // "Show weather on the cards" has no switch. What items show is one part of settings.
  if(!locked && /^(?:show|hide|display|turn o(?:n|ff)) .+ on (?:the |my |each )?(?:cards?|items?)$/.test(q))return openSettings('cards');
  if(find && (settingsPage(find) && !/^(?:places?|locations?|ai|model|look|calendars?)$/.test(find) || HALVES.some(({words})=>new RegExp(`^(?:${words})$`).test(find)) || switches().some(row=>row.title===find || row.words && new RegExp(`^(?:${row.words})$`).test(find)) || /^(?:dark|light|night) mode$/.test(find)))return openSettings(/mode$/.test(find) && !/minimal|compact/.test(find) ? 'theme' : find);
  const page=q.match(/^(?:open|show(?: me)?|go to|take me to|where (?:is|are)|find|change|edit|i want to change|how do i (?:change|set|find|turn (?:on|off))|see)(?: the| my)? (.+?)(?: settings?| in settings| options?| preferences?)$/)
    || q.match(/^(?:how do i|where (?:do|can) i) (?:change|set|find|turn on|turn off|edit|connect|import|add|manage)(?: the| my| an?)? (.+)$/) || q.match(/^(.+?) settings$/)
    || q.match(/^(?:connect|sync|import|link)(?: (?:to|with))?(?: my| the| a)? ((?:google |apple |outlook |phone |work )?calendars?)$/)
    || !locked && q.match(/^(?:manage|open|edit)(?: my| the)? (places|locations|busy times|weather profiles|topics|defaults|reminders)$/);
  if(/^(?:open|show(?: me)?|go to|take me to)?(?: the| my| app)?\s?(?:settings|preferences|options)$/.test(q))return openSettings('');
  if(/^(?:share|start sharing)(?: my| the)? (?:calendar|plans?|schedule|agenda)(?: with .+)?$|^(?:join|start|create|set up|make|leave|open)(?: a| the| my)? (?:shared|family) calendar$|^(?:invite|add) (?:someone|somebody|my (?:wife|husband|partner|family|son|daughter|kids?)|a (?:person|family member))(?: to .+)?$/.test(q) && !locked)
    return openSettings('family') || {say:'Turn off minimal mode first. Shared calendars are in the full settings.'};
  if(page)return openSettings(page[1].replace(/^(?:the|my|app) /,'').replace(/^app$/,''));
  return null;
}
