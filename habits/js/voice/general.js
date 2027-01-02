// General things about the app that are not one item: the phone's calendars,
// opening hours of a place, the home city, weather pages, and dates.
// Only the open page can answer these. Each function returns {say, undo},
// a {confirm, run} to agree to, or null when the sentence is something else.
import {readWhen, sayClock, sayDay, sayList, sayWhen, spokenDay, matchSpoken, phrases} from './words.js';
import {weekText} from './places.js';
import {openSettings, readDays} from './settings.js';

const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);

// ---------------------------------------------------------- the phone's calendars

const CAL='(?:phone |device |google |apple |outlook |icloud )?calendars?';
const sinceText=ts=>ts ? ' They were updated '+(Date.now()-ts<90000 ? 'just now' : sayWhen({day:ts,minute:new Date(ts).getHours()*60+new Date(ts).getMinutes()},Date.now()))+'.' : '';
function calendars(q){
  const list=new RegExp(`^(?:(?:what|which)(?: are| of)?(?: my)? ${CAL}(?: (?:do i have|have i got|are|am i|does tings|i|connected|synced|linked|selected|shown|showing|used|using|there|on|in tings|use|see|read|show|connect))*|(?:list|read|name)(?: me)?(?: my| the| all)* ${CAL}|how many ${CAL}(?: (?:do i have|are (?:connected|linked|synced|there|on)))?)$`).test(q);
  const state=new RegExp(`^(?:is|are) (?:my |the )?${CAL} (?:connected|synced|linked|syncing|updated|up to date|working|on|sync)$|^(?:when|what time) (?:did|was|were) (?:my |the )?(?:last )?${CAL} (?:last )?(?:sync|synced|syncing|update|updated|refresh|refreshed)$|^when was (?:my |the )?last ${CAL} (?:sync|update|refresh)$|^(?:do|does) (?:tings|you) (?:use|read|see|sync with) my ${CAL}$`).test(q);
  const again=new RegExp(`^(?:refresh|sync|resync|update|reload|check)(?: my| the| all)* ${CAL}(?: again| now)?$|^sync(?: now| again)?$`).test(q);
  return list || state || again ? aboutCalendars({state,again}) : null;
}
async function aboutCalendars({state,again}){
  const api=window.TingsNative?.isNative && window.TingsNative.calendars;
  if(!api)return {say:'Phone calendars connect in the Tings app for iPhone and Android. In a browser you can only import a calendar file, in settings.'};
  const prefs=deviceCalendarPreferences();
  if(!prefs.enabled || !prefs.calendarIds.length)return again ? openSettings('calendar') : {say:'No phone calendar is connected yet. Say “connect my calendar”.'};
  const count=prefs.calendarIds.length, some=count===1 ? 'one calendar' : count+' calendars';
  if(again){
    const out=await refreshDeviceCalendars();
    return {say:out?.error ? 'That did not work. '+out.error.replace(/\.?$/,'.') : 'Done. '+upper(some)+(count===1 ? ' is' : ' are')+' up to date.'};
  }
  if(state)return {say:'Yes, '+some+(count===1 ? ' is' : ' are')+' connected.'+sinceText(prefs.updatedAt).replace('They were',count===1 ? 'It was' : 'They were')};
  const names=await Promise.resolve(api.list()).then(out=>(out?.calendars || []).filter(row=>prefs.calendarIds.includes(row.id)).map(row=>row.name).filter(Boolean),()=>[]);
  return {say:'Tings shows '+some+(names.length ? ': '+sayList(names.slice(0,8).concat(names.length>8 ? [(names.length-8)+' more'] : [])) : '')+'.'+sinceText(prefs.updatedAt).replace('They were',count===1 ? 'It was' : 'They were')};
}

// ------------------------------------------------------------- opening hours

const EXACT=/[ap]\.?m\b|noon|midnight|^(?:0\d|00|1[3-9]|2[0-3]):/;
const minuteOf=text=>readWhen('at '+text.replace(/^(?:at|around|about) /,''),Date.now(),{repeats:true})?.minute ?? null;
// "6 to 10" is 6 AM to 10 PM. People say "AM" or "PM" when it is another way.
function opensAt(text){
  if(EXACT.test(text))return minuteOf(text);
  const early=minuteOf(text+' am');
  return early==null ? null : early>=300 && early<720 ? early : minuteOf(text+' pm');
}
function closesAt(text,start){
  if(EXACT.test(text))return minuteOf(text);
  if(/^(?:12|twelve)$/.test(text))return 0;
  const late=minuteOf(text+' pm');
  return late!=null && start!=null && late<=start ? minuteOf(text+' am') : late;
}
const DAYS='(?: ((?:on |every |each )?(?:every ?day|daily|all week|week ?days?|week ?ends?|\\w+days? (?:to|through) \\w+days?|\\w+days?(?:(?:,? and |, )(?:on )?\\w+days?)*)))?';
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
function daysOf(text){
  const span=text?.match(/\b(\w+day)s? (?:to|through) (\w+day)s?\b/), [from,to]=span ? [WEEK.indexOf(span[1]),WEEK.indexOf(span[2])] : [];
  if(from>=0 && to>=0)return Array.from({length:(to-from+7)%7+1},(_,i)=>(from+i)%7);
  return readDays(text?.replace(/^(?:on|each|every) (?!day)/,''));
}
function openingHours(q){
  q=q.replace(/ (?:too|also|as well|from now on)$/,'').replace(/ also (?=closed|open|closes|opens)/,' ');
  const places=normalizeLocationRegistry(sortSettings.locations);
  const placeOf=name=>{
    const found=matchSpoken(places,name.replace(/^(?:the|my|our) /,'').replace(/'s$/,''));
    return found.rows.length===1 && !found.rest.length && found.kind!=='contains' ? places.findIndex(place=>place.id===found.rows[0].id) : -1;
  };
  const lead='(?:now |always |usually )?', hours='(?: opening| business)? hours';
  const read=[
    ['range',`^(?:set|change|update|make|edit|add|put)(?: the| my)? (.+?)${hours} (?:to |as |are |from |for |at )*(.+?) (?:to|until|till|and|-) (.+?)${DAYS}$`],
    ['range',`^(?:set|change|update|make|edit|add|put)(?: the)?${hours} (?:of|for|at) (.+?) (?:to|as|from) (?:from )?(.+?) (?:to|until|till|and|-) (.+?)${DAYS}$`],
    ['range',`^(?:set |make )?(.+?) (?:is |are |to be )?${lead}open(?:s)? (?:from |between |at )?(.+?)(?: to| until| till| and| -)(?: closes?(?: at)?)? (.+?)${DAYS}$`],
    ['range',`^(.+?)${hours} are (?:from )?(.+?) (?:to|until|till|and|-) (.+?)${DAYS}$`],
    ['all',`^(.+?) (?:is |are )?${lead}open (?:24 hours(?: a day)?|24\\/7|around the clock|all day(?: and (?:all )?night)?)${DAYS}$`],
    ['closes',`^(.+?) (?:closes|shuts|is open (?:until|till)) (?:at )?(.+?)${DAYS}$`],
    ['opens',`^(.+?) opens (?:at )?(.+?)${DAYS}$`],
    ['closed',`^(?:set |make |mark )?(.+?) (?:is |are |as )?${lead}(?:closed|shut|not open|closes)${DAYS}$`],
    ['none',`^(?:remove|clear|delete)(?: the| my| all)* (.+?)${hours}$|^(?:remove|clear|delete)(?: the)?${hours} (?:of|for|from) (.+)$`],
  ];
  const add=q.match(/^(?:add|set|change|edit|update)(?: the| some)?(?: new)? (?:opening |business )?hours (?:to|for|of|at) (?:the |my )?(.+)$/) || q.match(/^(?:add|set|change|edit|update)(?: the| my)? (.+?) (?:opening |business )?hours$/);
  if(add && placeOf(add[1])>=0)return {say:`Say them in one go, like “${places[placeOf(add[1])].name} is open from 9 to 5”.`};
  if(/^(?:what|when|how|is|are|does|do|will|which|where|until|till|can)\b/.test(q))return null;
  for(const [kind,words] of read){
    const match=q.match(new RegExp(words)), name=match && (match[1] || match[2]), index=name ? placeOf(name) : -1;
    if(index<0)continue;
    const place=places[index], said=kind==='range' ? match[4] : kind==='opens' || kind==='closes' ? match[3] : kind==='closed' || kind==='all' ? match[2] : null;
    const days=said ? daysOf(said) : null;
    if(said && !days)continue;
    let {allowedTimeStart:start,allowedTimeEnd:end,closedDays,hoursByDay}=place;
    closedDays=[...closedDays];hoursByDay={...hoursByDay};
    const everyDay=days && (!days.length || days.length===7);
    const put=(from,to)=>{
      if(!days || everyDay){
        start=from;end=to;
        // Days that were set apart stay that way, unless every day was said.
        // With every day set apart, the new hours would change nothing, so they are for all.
        if(everyDay || [0,1,2,3,4,5,6].every(day=>closedDays.includes(day) || day in hoursByDay)){closedDays=[];hoursByDay={};}
      }else for(const day of days){
        // "Open 9 to 5 on weekdays" says it is closed at weekends, when nothing else is known.
        if(!hasLocationHours(place) && !closedDays.length)closedDays=[0,1,2,3,4,5,6].filter(one=>!days.includes(one));
        hoursByDay[day]={start:from,end:to};closedDays=closedDays.filter(one=>one!==day);}
    };
    if(kind==='none'){start=end=null;closedDays=[];hoursByDay={};}
    else if(kind==='all')put(0,1439);
    else if(kind==='closed'){
      if(!days || !days.length)return {say:`Say the days too, like “${place.name} is closed on Sundays”.`};
      for(const day of days){delete hoursByDay[day];if(!closedDays.includes(day))closedDays.push(day);}
    }else if(kind==='range'){
      const from=opensAt(match[2].trim()), to=from==null ? null : closesAt(match[3].trim(),from);
      if(from==null || to==null || from===to)continue;
      put(from,to);
    }else{
      // Only one end was said. The other one stays.
      const now=days?.length===1 && hoursByDay[days[0]] || (start!=null ? {start,end} : null);
      const at=kind==='opens' ? opensAt(match[2].trim()) : closesAt(match[2].trim(),now?.start);
      if(at==null)continue;
      if(!now)return {say:`Say both, like “${place.name} is open from 9 to 5”.`};
      kind==='opens' ? put(at,now.end) : put(now.start,at);
    }
    const old={allowedTimeStart:place.allowedTimeStart,allowedTimeEnd:place.allowedTimeEnd,closedDays:place.closedDays,hoursByDay:place.hoursByDay}, id=place.id;
    const change=()=>{
      saveLocationPatch(index,{allowedTimeStart:start,allowedTimeEnd:end,closedDays,hoursByDay});
      const fresh=normalizeLocationRegistry(sortSettings.locations)[index];
      return {say:hasLocationHours(fresh) ? weekText(fresh) : `${place.name} has no opening hours now.`,undo:()=>{
        const at=normalizeLocationRegistry(sortSettings.locations).findIndex(row=>row.id===id);
        if(at<0)return false;
        saveLocationPatch(at,old);return true;
      }};
    };
    // "Closed on Sunday" may be about this Sunday only.
    if(kind==='closed' && days.length===1 && !/days\b|every|each/.test(said))return {confirm:`Should ${place.name} be closed every ${upper(WEEK[days[0]])}?`,yes:'Every '+upper(WEEK[days[0]]),run:change};
    return change();
  }
  return null;
}

// ------------------------------------------------- weather pages and home city

function weatherPages(q){
  const day=q.match(/^(?:open|bring up|go to)(?: the| my)? (?:weather|forecast|weather forecast)(?: (?:page|details|for|on))*(?: (.+))?$/);
  if(day){
    const at=day[1] ? spokenDay(day[1],Date.now()) : assistantDayBase(Date.now());
    if(at==null)return null;
    return openWeatherContextSheet(at) ? {say:'Here is the weather'+(day[1] ? ' for '+sayDay(at,Date.now()) : '')+'.',quiet:true} : {say:'I have no forecast to show. Set your home city in the weather settings first.'};
  }
  if(/^(?:what(?:'s| is)|which(?: is)?)(?: my)? (?:home ?city|home town|city)(?: (?:set to|am i (?:in|using)))?$|^(?:what|which) city (?:is )?(?:the weather|the forecast) (?:for|from)$|^where is the weather (?:for|from)$/.test(q))
    return {say:sortSettings.homeCityName && weatherHomeCoords(sortSettings) ? 'Your home city is '+sortSettings.homeCityName+'.' : 'You have not set a home city yet. Say “set my home city”.'};
  if(/^(?:set|change|update|edit|choose|pick|add)(?: my| the)? (?:home ?city|home town|city|weather (?:city|location|place))(?: (?:to|for) .+)?$|^i (?:moved|live in) .+$/.test(q) && !/^i moved (?:it|the|my)\b/.test(q)){
    const out=openSettings('home city') || openSettings('weather');
    return out && {say:'You can choose your home city here.'};
  }
  const names=normalizeWeatherProfiles(sortSettings.weatherProfiles).map(profile=>profile.name.toLowerCase().replace(/[^\w ]/g,''));
  const own=names.length ? `(?:${names.join('|')})` : '(?!)';
  if(new RegExp(`^(?:add|create|make|new|edit|change|update|delete|remove|rename|open|manage)(?: a| an| the| my| another)?(?: new)?(?: ${own})? weather (?:profiles?|rules?|presets?)(?: .+)?$`).test(q) && !/ (?:from|for|on|to|of) /.test(q)
    || new RegExp(`^(?:edit|change|update|delete|rename|open|set|make)(?: the| my)? ${own}(?: weather)?(?: profiles?| rules?| to .+)?$`).test(q)){
    const out=openSettings('weather profiles') || openSettings('weather');
    return out && {say:'You can change weather profiles here.'};
  }
  if(/^(?:what|which) (?:weather |temperature )?units?(?: (?:do you|are you|am i|is it|are we|does (?:tings|it)) ?(?:use|using|in|on)?| are (?:used|on))?$/.test(q))
    return {say:'The weather is in '+(weatherUsesFahrenheit(sortSettings) ? 'Fahrenheit' : 'Celsius')+', with rain in '+(weatherUsesInches(sortSettings) ? 'inches' : 'millimeters')+' and wind in '+(weatherWindUsesMph(sortSettings) ? 'miles' : 'kilometers')+' per hour.'};
  return null;
}

// ------------------------------------------------------------------- dates

// What other people see is set in one place, with the code to join.
function sharing(q){
  if(/^(?:turn on|enable|set up)(?: the)? prayer times$/.test(q))return openSettings('prayer times');
  return new RegExp(`^(?:which|what) ${CAL} (?:are|is|do i) shared?$|^(?:is|are) my (?:${CAL}|plans?|agenda) shared$|^who (?:do i share|can see|sees|is on|has)(?: my| the)? (?:shared )?(?:${CAL}|plans?|agenda)(?: with)?$|^what (?:can|do) (?:other people|others|my \\w+) see$`).test(q) ? openSettings('family') : null;
}

export const generalCommand=q=>openingHours(q) || weatherPages(q) || sharing(q) || calendars(q);
