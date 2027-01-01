// Saved places: opening hours, how far they are, when to leave, and the trips in
// the plan. readPlaces() understands a question or returns null, answerPlaces()
// answers it. A place that has no hours is never called open or closed.
import {hoursOf, readScope, sayHours} from './scope.js';
import {matchSpoken, phrases, plainWords, sayClock, sayDay, sayLength, sayList} from './words.js';
import {freeDuring, plannedWith, sayRuns, speakable, weekDays, whenText} from './answers.js';

const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);
const clock=ts=>{const at=new Date(ts);return sayClock(at.getHours()*60+at.getMinutes());};
const placesOf=settings=>normalizeLocationRegistry(settings?.locations);
const bare=text=>String(text || '').replace(/^(?:(?:to|at|for|in|from|the|my|our|a|an) )+/,'').replace(/'s$/,'').trim();
const WORK=/^(?:work|office|job|workplace)$/, HOUSE=/^(?:home|house|my place|our place|apartment|flat)$/;

// The saved place a name means, or the place of a saved item: {place, item}.
export function findPlace(said,{data,settings}){
  const places=placesOf(settings), name=bare(said);
  if(!name)return null;
  const typed=HOUSE.test(name) ? 'home' : WORK.test(name) ? 'work' : null;
  const byName=matchSpoken(places,name);
  if(byName.rows.length && !byName.rest.length && ['exact','same'].includes(byName.kind))return {place:byName.rows[0]};
  const byType=typed && (places.find(place=>locationMatchesTypeKey(place,typed)) || places.find(place=>(typed==='home' ? HOUSE : WORK).test(place.name.toLowerCase())));
  if(byType)return {place:byType};
  const open=speakable(data).filter(row=>isEventItem(row.habit) || !(row.type==='task' && isTaskDone(row.habit)));
  const items=matchSpoken(open,name);
  if(items.rows.length && !items.rest.length && (items.kind!=='part' && items.kind!=='near' || items.rows.length===1 && !byName.rows.length)){
    const item=items.rows[0], id=habitResolvedLocationIds(item.habit,settings.locations)[0];
    return {item,place:places.find(place=>place.id===id) || null};
  }
  return byName.rows.length===1 && !byName.rest.length ? {place:byName.rows[0]} : null;
}

// ------------------------------------------------------------ what was asked

const MODES=[['walking',/\b(?:walk|walking|on foot|by foot)\b/],['bicycling',/\b(?:bike|biking|bicycle|cycle|cycling|ride my bike)\b/],['transit',/\b(?:bus|train|subway|metro|transit|public transport)\b/],['driving',/\b(?:drive|driving|by car|car)\b/]];
const TRAVEL_TIME=new RegExp('^(?:how (?:long|much time|many (?:minutes|hours))\\b.*?\\b(?:(?:to )?(?:get|drive|walk|bike|cycle|ride|travel|commute|go)(?:ting|ing)? (?:back )?(?:to|home|there|from)|(?:drive|walk|trip|ride|commute|way|journey|travel) (?:to|home|from|between)|reach|from .+ to|commute)\\b'
  +'|how far\\b(?! (?:along|behind|ahead|am i (?:along|behind)))|how many (?:miles|kilometers|kilometres|km)\\b.*\\b(?:to|from|away)\\b|what(?:\'s| is) the (?:distance|travel time|drive time|driving time|drive|commute)\\b|(?:travel|drive|driving|walking) time (?:to|from|between)\\b|(?:can|could|should|is it far to) (?:(?:i|we) )?(?:walk|bike|cycle|drive) to\\b|distance (?:to|from|between)\\b)');
const LEAVE=/^(?:when|what time|at what time|by when|how soon|do i|should i|is it time)\b.*\b(?:leave|head out|head off|set off|get going|depart|start driving)\b/;
const MAKE=/^(?:will|can|could|do|am|is|would) (?:i|we|there)\b.*\b(?:make it|get there|get to|be late|late for|in time|on time|before it closes|before (?:they|it) close)\b/;
const TRIPS=/^(?:how much|how long|what|which|any|(?:do|am|will|should) (?:i|we)|are there|how many|where|show me|list)\b.*\b(?:driving|travel(?:l?ing)?|drive|on the road|in the car|commut\w*|trips?|go out|go anywhere|leave (?:the )?(?:house|home)|going|go|be)\b/;
const ROUTE=/^(?:how (?:do|can|should) i get|(?:give me |get |show me |open )?(?:the )?directions|navigate|take me|show me the way|what's the way)\b(?: me)?(?: (?:back )?(?:to|for|home))/;
// "When can I go to the library", "best time to visit the museum".
const VISIT=/^(?:(?:when|what time|(?:what|which) day)(?: is the (?:best|a good) (?:time|day))?(?: (?:can|could|should|do|am|will|would|to|for))|(?:what's |is there |when's )?(?:a |the )?(?:best|good) (?:time|day)|(?:do (?:i|we) have|have i got|is there) (?:enough |any )?time|can|could|should)\b.*?\b(?:go(?: over| out| down| back)?|get(?: over)?|stop by|stop|visit|run|pop(?: over| in)?|swing by|drop by|head(?: over)?)(?: (?:to|by|at|in|into))? (.+)$/;
const VISIT_GLUE=new Set('the my a and i i\'m am it it\'s is open free there to go for when while have time not busy still yet'.split(' '));
// Pages of the app, not places.
const PAGE=/\b(?:settings?|preferences|calendar|page|screen|menu|list|view|week|month|plan|agenda|schedule|top|bottom)$/;
const OPEN=/\b(?:open|opens|opened|closed|closes|close|closing|shut|shuts|(?:opening|business|store|working) (?:hours|times?))\b|(?:'s|s')? hours\b/;
const HOUR_GLUE=new Set(("is are will would does do did be the my our a an what what's whats when when's time times which how late early until till it they there open opens opened opening close closes closed closing shut shuts hours hour business store for of at on in by still already now today's tell me show give know if and that today to right currently anything everything everywhere places place shops shop stores store are's all still can i go get you have has any not today usually normally around before after day days long early").split(' '));
const TRIP_GLUE=new Set(("how much many long what which any do i we are is there where when when's where's am my the a an of in on for to time have need has got will be driving drive travel traveling travelling road car commute commuting trip trips go going out anywhere leave house home somewhere places place total all planned today's with by show me list tell next first supposed else should must got today day get").split(' '));
const strip=text=>text.replace(/ (?:right now|now|today|by car|by bike|by bicycle|by bus|by train|by public trans(?:it|port)|on foot|by foot|walking|driving|away|by road|in the car|if i (?:drive|walk|bike)|from here|from where i am|please|take)(?= |$)/g,'').replace(/\s+/g,' ').trim();

export function readPlaces(raw,world){
  const {settings,now,data}=world, rows=()=>speakable(data);
  const mode=MODES.find(([,re])=>re.test(raw))?.[0] || null;
  // "Leave for the airport" can itself be a saved task.
  const literal=text=>['exact','same'].includes(matchSpoken(rows(),text).kind);

  if(ROUTE.test(raw)){
    const name=raw.match(/\b(?:to|for)\s+(.+)$/)?.[1] || (/\bhome\b/.test(raw) ? 'home' : '');
    if(!name || PAGE.test(name) && !findPlace(name,world)?.place || /^take me/.test(raw) && (HOUSE.test(strip(bare(name))) || !findPlace(strip(name),world)?.place))return null;
    return {ask:'route',to:strip(name),mode};
  }
  if(TRAVEL_TIME.test(raw) && !/^how (?:far|long) (?:ahead|in advance|until|till|before)\b/.test(raw)){
    const q=strip(' '+raw).trim(), home=/\b(?:get|drive|walk|bike|ride|go|travel|commute|way|trip) (?:back )?home\b/.test(q);
    const both=q.match(/\bfrom (.+?) to (?:get to )?(.+)$/) || q.match(/\bbetween (.+?) and (.+)$/), back=!both && q.match(/\b(?:to|is|reach|are) (?!(?:get|drive|walk|bike|ride|go|travel|it|the (?:drive|walk|trip|commute|way))\b)(.+?) from (.+)$/);
    const one=!both && !back && (q.match(/^.*\b(?:to|reach) (?!(?:get|drive|walk|bike|cycle|ride|go|travel|reach|commute)\b)(.+)$/) || q.match(/^how far (?:is|are|away is|off is) (?!it\b)(.+)$/));
    const to=both ? both[2] : back ? back[1] : one ? one[1] : home ? 'home' : /\bcommute\b/.test(q) ? 'work' : null;
    const from=both ? both[1] : back ? back[2] : null;
    const there=!to && /\b(?:there|it)\b/.test(q);
    if(!to && !there)return null;
    return {ask:'far',to:there ? null : to.replace(/ (?:from|on|at|in)$/,''),from,mode,distance:/^how (?:far|many (?:miles|k))|distance/.test(raw)};
  }
  const next=/^(?:when|what|where)\b.*\b(?:next trip|(?:go|going|be|drive|travel) next)$/.test(raw);
  if(next || LEAVE.test(raw) && !/^(?:do|should) (?:i|we)\b.*\bleave (?:the )?(?:house|home)\b(?! (?:now|soon|yet|by|at))/.test(raw)){
    if(/\b(?:work|school|early|late)\b$/.test(raw) && !/\bfor (?:work|school)\b/.test(raw))return null;
    const scope=readScope(raw,now), q=raw.replace(/\bleave (?:the )?(?:house|home|here|from home|now|soon)\b/,'leave');
    const name=q.match(/\b(?:for|to (?:get to|be at|make it to|reach|go to|arrive at|be in)|to) (?!leave\b|head\b|get going|be on time|make it\b|set off)(.+)$/)?.[1];
    if(name && literal('leave for '+name))return null;
    const inside=name && readScope(name,now), to=inside && inside.words.filter(word=>!/^(?:on|at|by|in|time|now|for|the|my|to|be|get|there|make|it)$/.test(word)).join(' ');
    if(name && !to && !/\b(?:it|there|that)\b/.test(name))return null;
    if(!name && !next && !/\b(?:i|we|time)\b/.test(raw))return null;
    if(next && name)return null;
    return {ask:'leave',to:to || null,there:Boolean(name) && !to,scope,raw,yes:/^(?:do|should|is)/.test(raw)};
  }
  if(MAKE.test(raw)){
    const closes=/\bbefore (?:it|they) closes?\b/.test(raw), q=raw.replace(/ (?:before (?:it|they) closes?|(?:in|on) time|today|now|from here)(?= |$)/g,'');
    const name=q.match(/\b(?:make it (?:to|for)|get to|be late (?:for|to)|late (?:for|to)|time (?:for|to go to)|be (?:in|on) time (?:for|to)) (.+)$/)?.[1];
    if(!name)return null;
    return {ask:'make',to:name,closes};
  }
  // "When is the library open and I'm free" asks the same as when to go there.
  const visit=raw.match(VISIT)?.[1] || raw.match(/^when(?:'s| is)? (.+? open (?:and|while|when) (?:i'm|i am|am i) (?:free|not busy)(?: .+)?)$/)?.[1];
  if(visit && !literal(raw.replace(/^.*?\b(?=go|visit|stop|get)/,''))){
    const scope=readScope(visit,now), name=scope.words.filter(word=>!VISIT_GLUE.has(word)).join(' '), found=name && !HOUSE.test(name) && findPlace(name,world);
    if(found?.place && !found.item)return {ask:'visit',to:name,scope,raw,yes:/^(?:can|could|should|do|have|is)/.test(raw)};
    // Not a saved place. The weather may still know what is meant, such as "the beach".
    if(name && !found && !HOUSE.test(name) && /\b(?:visit|stop by|swing by|drop by|(?:go|get|run|pop|head)(?: over| out| down)? to) (?!(?:bed|sleep)\b)/.test(raw))return {ask:'visit',to:name,unknown:true};
  }
  // "Is the gym open", "when does it close", "supermarket hours on Sunday".
  const free=/\b(?:am|are) (?:i|we)\b|\b(?:my|our) (?:working |work )?hours\b|\bhours (?:do|did|have|until|till|before|of sleep)\b|\bhow (?:many|much)\b|\bopen (?:items?|tasks?|things|time|slots?|the|it|this|that|my|up)\b(?! (?:on|at|late|now|today|tomorrow)\b)|\bopenings?\b(?! (?:hours|times?))|\b(?:in|next|within|past|last|every|few|over|more|\d+|half|one|two|three|four|five|six|seven|eight|nine|ten|twelve|an?) (?:(?:the|next|a|an|few|more) )*(?:\w+ )?hours?\b|\byesterday\b/;
  if(OPEN.test(raw) && !free.test(raw) && !/^(?:set|change|update|add|remove|clear|delete|make|edit|put)\b/.test(raw) && (/^(?:is|are|isn't|will|does|do|did|when|what|which|how (?:late|early|long)|until when|till when|where|can i)\b/.test(raw) || / (?:opening |business |store )?hours(?: (?:today|tomorrow|on \w+))?$|^(?:the )?(?:opening |business |store )?hours (?:of|for|at) /.test(raw))){
    const scope=readScope(raw,now), name=scope.words.filter(word=>!HOUR_GLUE.has(word)).join(' ').replace(/'s?(?= |$)/g,'');
    const it=!name && /\b(?:it|there|they)\b/.test(raw) && !/\b(?:places?|shops?|stores?)\b/.test(raw);
    if(!name && !it){
      if(!/^(?:what|which|are|is)\b/.test(raw) || !placesOf(settings).some(hasLocationHours) || /\bclos|\bshut/.test(raw) && !/\b(?:places?|shops?|stores?|everything|anything|what)\b/.test(raw) || /^(?:is|are) (?!there|any)/.test(raw))return null;
      return {ask:'which',scope,closed:/\bclosed|\bshut\b/.test(raw)};
    }
    const found=name && findPlace(name,world);
    // "Is the report closed" is not about a place, and "standup hours" may be nothing at all.
    if(name && !found?.place && (found?.item ? !/\bopen/.test(raw) : !/^(?:is|are|isn't|will|does|do|when|what|which|how|until|till|where|can)\b/.test(raw)))return null;
    return {ask:'hours',to:name || null,scope,raw,form:/\bhours\b|\btimes\b/.test(raw) && !/^(?:is|are|will)\b/.test(raw) ? 'hours' : /^(?:when|what time|how (?:late|early|long)|until when|till when)\b/.test(raw) ? /\bclos|\bshut|\blate\b|\buntil|\btill|\bhow long\b/.test(raw) ? 'closes' : /\bdoes\b.*\bopen|\bopens\b|\bearly\b|\bwill\b.*\bopen/.test(raw) ? 'opens' : 'hours' : /^(?:(?:what|which) days?|hours|opening|the)\b/.test(raw) ? 'hours' : 'is',closed:/\bclosed|\bshut\b/.test(raw)};
  }
  if(TRIPS.test(raw) && !/\b(?:going on|how(?:'s| is)|free|busy)\b/.test(raw)){
    const scope=readScope(raw,now);
    if(scope.words.some(word=>!TRIP_GLUE.has(word)) || !/\b(?:driving|travel\w*|drive|on the road|in the car|commut\w*|trips?|(?:go|going) (?:out|anywhere|somewhere)|leave (?:the )?(?:house|home))\b|^where (?:do|am|should|must|will) i\b/.test(raw))return null;
    return {ask:'trips',scope,raw,yes:/^(?:do|are|any|am|will|should)/.test(raw)};
  }
  const where=raw.match(/^(?:where(?:'s| is| are)|what(?:'s| is) (?:the )?(?:address|location) (?:of|for|at)|(?:the )?address (?:of|for)) (.+)$/);
  if(where){
    const found=findPlace(where[1],world);
    if(found?.place && !found.item)return {ask:'address',place:found.place.id};
    if(/address/.test(raw))return {ask:'address',place:found?.place?.id || null,to:where[1],item:found?.item};
  }
  return null;
}

// ------------------------------------------------------------ opening hours

const windowOn=(place,day)=>resolveLocationWindow(place,new Date(day).getDay());
const stamp=(day,minute)=>new Date(day).setHours(0,minute,0,0);
// Open times that touch this day, as timestamps. One may begin the evening before.
function spans(place,day){
  const out=[];
  for(const base of [assistantAddCalendarDays(day,-1),day]){
    const open=windowOn(place,base);
    if(!open || open.start===open.end)continue;
    const from=stamp(base,open.start), to=stamp(base,open.end>open.start ? open.end : open.end+1440);
    if(to>day)out.push({from,to,own:base===day,closes:sayClock(open.end),late:open.end<=open.start});
  }
  return out;
}
const allDay=open=>open && open.start===0 && open.end>=1439;
const sayWindow=open=>!open ? 'closed' : allDay(open) ? 'open all day' : sayClock(open.start)+' to '+sayClock(open.end);
function nextOpening(place,from){
  for(let i=0;i<8;i++){
    const day=assistantAddCalendarDays(assistantDayBase(from),i), found=spans(place,day).filter(row=>row.own && row.from>from)[0];
    if(found)return found.from;
  }
  return null;
}
const WEEK=['Sundays','Mondays','Tuesdays','Wednesdays','Thursdays','Fridays','Saturdays'];
export function weekText(place){
  const groups=new Map();
  for(const day of [1,2,3,4,5,6,0]){
    const text=sayWindow(resolveLocationWindow(place,day));
    groups.set(text,[...(groups.get(text) || []),day]);
  }
  const all=[...groups];
  if(all.length===1)return place.name+(all[0][0]==='open all day' ? ' is open all day, every day.' : all[0][0]==='closed' ? ' is always closed.' : ' is open '+all[0][0]+' every day.');
  const names=days=>String(days)==='1,2,3,4,5' ? 'on weekdays' : String(days)==='6,0' ? 'at weekends' : days.length>4 ? 'on other days' : 'on '+sayList(days.map(day=>WEEK[day]));
  const ordered=all.sort((a,b)=>b[1].length-a[1].length);
  return place.name+': '+sayList(ordered.sort((a,b)=>(names(a[1])==='on other days')-(names(b[1])==='on other days')).map(([text,days])=>text+' '+names(days)))+'.';
}
const NO_HOURS=place=>'Tings has no opening hours for '+place.name+'. You can add them to the place in settings.';

function hoursAnswer(read,place,context){
  const {now}=context, {scope}=read, today=assistantDayBase(now);
  if(!hasLocationHours(place))return NO_HOURS(place);
  const day=scope.days?.length===1 ? scope.days[0] : today, label=sayDay(day,now), open=windowOn(place,day), known=spans(place,day);
  if(scope.days?.length>1)return scope.days.slice(0,7).map(one=>upper(sayDay(one,now))+': '+sayWindow(windowOn(place,one))).join('. ').replace(/^/,place.name+'. ')+'.';
  // "At 1 AM", said in the morning, is the coming night.
  if(scope.at!=null && !scope.days && stamp(day,scope.at)<now-60000)return hoursAnswer({...read,scope:{...scope,days:[assistantAddCalendarDays(today,1)]}},place,context);
  const at=scope.at!=null ? stamp(day,scope.at) : day===today && !scope.hours && !scope.days && read.form==='is' || scope.now ? now : null;
  const on=at!=null && known.find(row=>row.from<=at && row.to>at), name=place.name;
  const until=row=>allDay(windowOn(place,row.from)) ? 'all day' : 'until '+row.closes;
  if(read.form==='hours')return scope.days || scope.now ? open ? name+' is open '+sayWindow(open).replace(/^open /,'')+' '+label+'.' : name+' is closed '+label+'.' : weekText(place);
  if(read.form==='closes' || read.form==='opens'){
    if(!open)return name+' is closed '+label+'.'+opensNext(place,now,day);
    if(allDay(open))return name+' is open all day '+label+'.';
    if(known.find(row=>row.own).late)return name+' is open '+sayWindow(open)+' '+label+'.';
    const edge=read.form==='closes' ? known.find(row=>row.own) && (day===today && known.find(row=>row.to>now) || known.find(row=>row.own)) : known.find(row=>row.own), ts=read.form==='closes' ? edge.to : edge.from;
    if(ts<=now)return name+(read.form==='closes' ? ' closed at ' : ' opened at ')+clock(ts)+(read.form==='closes' ? '.'+opensNext(place,now) : ' and is open until '+clock(edge.to)+'.').replace(/ and is open until .*/,all=>edge.to>now ? all : '.'+opensNext(place,now));
    return name+(read.form==='closes' ? ' closes at ' : ' opens at ')+clock(ts)+' '+label+'.'+(read.form==='closes' && edge.from>now ? ' It opens at '+clock(edge.from)+'.' : '');
  }
  const yes=read.closed ? 'No, ' : 'Yes, ', no=read.closed ? 'Yes, ' : 'No, ';
  if(at!=null){
    if(on)return yes+name+' is open '+(at===now ? '' : 'at '+clock(at)+' '+label+', ')+until(on)+'.';
    return no+name+' is closed '+(at===now ? 'now' : 'at '+clock(at)+' '+label)+'.'+(open && at!==now ? ' It is open '+sayWindow(open)+' that day.' : opensNext(place,at));
  }
  if(!open)return no+name+' is closed '+label+'.'+opensNext(place,stamp(day,1439));
  if(scope.hours){
    const [from,to]=hoursOf(scope).map(minute=>stamp(day,minute)), hit=known.find(row=>row.from<to && row.to>from);
    return hit ? yes+name+' is open '+sayWindow(open).replace(/^open /,'')+' '+label+'.' : no+name+' is open '+sayWindow(open)+' '+label+'.';
  }
  return yes+name+' is open '+sayWindow(open).replace(/^open /,'')+' '+label+'.';
}
const opensNext=(place,from)=>{const ts=nextOpening(place,from);return ts ? ' It opens '+sayDay(ts,Date.now())+' at '+clock(ts)+'.' : '';};

function whichAnswer(read,context){
  const {now}=context, {scope}=read, today=assistantDayBase(now), day=scope.days?.[0] ?? today;
  if(scope.odd || scope.nextWeek || scope.week || scope.days?.length>1)return null;
  const places=placesOf(context.settings).filter(hasLocationHours), at=scope.at!=null ? stamp(day,scope.at) : scope.days && day!==today || scope.hours ? null : now;
  const [from,to]=hoursOf(scope).map(minute=>stamp(day,minute));
  const rows=places.map(place=>({place,on:spans(place,day).find(row=>at!=null ? row.from<=at && row.to>at : row.from<to && row.to>from)}));
  const label=at===now ? 'now' : scope.at!=null ? 'at '+clock(at)+' '+sayDay(day,now) : sayHours(scope,sayDay(day,now)), hit=rows.filter(row=>read.closed ? !row.on : row.on);
  if(!hit.length)return read.closed ? 'None of your places is closed '+label+'.' : 'None of your places with saved hours is open '+label+'.';
  const list=hit.sort((a,b)=>(b.on?.to || 0)-(a.on?.to || 0)).slice(0,6).map(({place,on})=>place.name+(read.closed || !on ? '' : allDay(windowOn(place,day)) ? ' all day' : at===now ? ' until '+on.closes : ' '+sayWindow(windowOn(place,on.own ? day : assistantAddCalendarDays(day,-1)))));
  return (read.closed ? 'Closed ' : 'Open ')+label+': '+sayList(list.concat(hit.length>6 ? [(hit.length-6)+' more'] : []))+'.';
}

// ------------------------------------------------------------------- travel

const BY={driving:'by car',walking:'on foot',bicycling:'by bike',transit:'by public transit'};
function startingPoint(settings){
  const places=placesOf(settings);
  if(!settings.pinnedLocationId && currentCoord && isCurrentCoordAwayFromSaved(settings.locations))return {...currentCoordLocation(),here:true};
  return places.find(place=>place.id===currentLocationId()) || findHome(places);
}
const findHome=places=>places.find(place=>locationMatchesTypeKey(place,'home')) || places.find(place=>HOUSE.test(place.name.toLowerCase())) || null;
// Minutes and distance. Only the usual way to travel has measured roads.
function trip(from,to,mode,settings){
  const usual=normalizeTravelMode(settings.defaultTravelMode), way=mode || usual;
  const road=from.here ? haversineEdge(from,to,way) : travelBetween(from,to,usual,{allowNetwork:false});
  return {minutes:Math.max(1,Math.round((way===usual ? road.seconds : haversineTravelSeconds(road.metres,way))/60)),metres:road.metres,rough:way!==usual || road.provider==='haversine',straight:road.provider==='haversine',way};
}
function sayDistance(metres){
  const miles=weatherWindUsesMph(sortSettings), far=metres/(miles ? 1609.34 : 1000), shown=far<10 ? Math.round(far*10)/10 : Math.round(far);
  return shown+' '+(miles ? shown===1 ? 'mile' : 'miles' : shown===1 ? 'kilometer' : 'kilometers');
}
const fromName=place=>place.here ? 'where you are' : place.name;

// Every change of place in the plan, in order, with the item it is for. The first
// trip of a day may have no row of its own, so it is measured from home.
function tripsOn(days,context){
  const {settings,now}=context, places=placesOf(settings), home=findHome(places), today=assistantDayBase(now);
  return days.flatMap(day=>{
    const out=[];
    let at=day.dayBase===today ? startingPoint(settings) : home;
    for(const row of [...(day.timeline || [])].sort((a,b)=>a.start-b.start)){
      if(row.kind==='travel'){
        out.push({start:row.start,end:row.end,to:row.to,toName:row.toName,fromName:row.fromName && row.fromName!=='here' ? row.fromName : 'where you are',seconds:row.seconds});
        at=places.find(place=>place.id===row.to) || at;
        continue;
      }
      const item=row.h || context.data[row.i], to=places.find(place=>place.id===row.locationId), last=out.at(-1);
      if(!item || !to || day.dayBase===today && completedToday(item,now))continue;
      if(at?.id===to.id){if(last?.to===to.id)last.item ||= item.name;continue;}
      const way=at && trip(at,to,null,settings);
      out.push({start:row.start-(way ? way.minutes*60000 : 0),end:row.start,to:to.id,toName:to.name,fromName:at && fromName(at),seconds:way ? way.minutes*60 : 0,item:item.name});
      at=to;
    }
    return out.map(row=>({...row,day:day.dayBase}));
  });
}
export const nextTrip=context=>tripsOn(weekDays(context),context).find(row=>row.start>context.now-60000 && row.end>context.now);

// When to go somewhere: what is planned there, or the free time while it is open.
function visitAnswer(read,place,context){
  const {now,settings,data}=context, {scope}=read, today=assistantDayBase(now), wanted=scope.week ? null : scope.days || (scope.hours || scope.now ? [today] : null);
  const planned=weekDays(context).filter(day=>!wanted || wanted.includes(day.dayBase)).flatMap(day=>(day.timeline || []).filter(row=>row.locationId===place.id && row.kind!=='travel' && row.end>now).map(row=>({row,item:row.h || data[row.i]})))
    .filter(({row,item})=>item && !(assistantDayBase(row.start)===today && completedToday(item,now))).sort((a,b)=>a.row.start-b.row.start)[0];
  if(planned && !scope.hours)return {say:planned.item.name+' is planned '+(planned.item.name===place.name ? '' : 'there ')+(planned.row.start<=now ? 'right now' : sayDay(planned.row.start,now)+' at '+clock(planned.row.start))+'.',hid:planned.item.hid};
  const known=hasLocationHours(place), from=startingPoint(settings), home=findHome(placesOf(settings)) || from, way=home && home.id!==place.id && trip(home,place,null,settings), [a,b]=hoursOf(scope);
  const on=day=>(known ? spans(place,day) : [{from:day,to:assistantAddCalendarDays(day,1)}]).map(row=>({start:Math.max(row.from,stamp(day,a),now),end:Math.min(row.to,stamp(day,b))})).filter(row=>row.end>row.start);
  const open=freeDuring(context,on,(30+2*(way ? way.minutes : 0))*60000,wanted), here=scope.now ? open.find(row=>row.start<=now+60000) : open[0];
  const label=wanted ? ' '+sayHours(scope,sayList(wanted.map(day=>sayDay(day,now)))) : ' in the coming days', tail=(way ? ' It’s about '+sayLength(way.minutes)+' from '+fromName(home)+'.' : '')+(known ? '' : ' Tings has no opening hours for '+place.name+'.');
  if(wanted?.length===1 && !on(wanted[0]).length)return {say:(read.yes ? 'No. ' : '')+place.name+' is closed'+(scope.hours ? '' : wanted[0]===today ? ' for today' : '')+(scope.hours || wanted[0]!==today ? label : '')+'.'+opensNext(place,Math.max(now,stamp(wanted[0],b-1)))};
  if(!open.length)return {say:(read.yes ? 'No. ' : '')+'You have no free time'+label+(known ? ' while '+place.name+' is open' : '')+' that is long enough for the way there and back.'};
  return {say:(read.yes ? here ? 'Yes. ' : 'Not now. ' : '')+'You’re free '+(known ? 'while '+place.name+' is open ' : '')+sayRuns(open,now,{max:3,longest:true})+'.'+tail};
}
const MANY_PLACES=settings=>{const names=placesOf(settings).map(place=>place.name);return names.length ? ' Your places are '+sayList(names.slice(0,5).concat(names.length>5 ? [(names.length-5)+' more'] : []))+'.' : ' You have no saved places yet.';};

export function answerPlaces(read,context,recent){
  const {now,settings,data}=context, world={data,settings}, miss=say=>({say,missed:true});
  const last=recent && now-recent.at<600000 ? speakable(data).find(row=>row.hid===recent.hid) : null;
  const target=read.to ? findPlace(read.to,world) : last ? {item:last,place:placesOf(settings).find(place=>place.id===habitResolvedLocationIds(last.habit,settings.locations)[0]) || null} : null;
  const unknown=()=>miss(read.to ? 'I couldn’t find “'+bare(read.to)+'” in your places.'+MANY_PLACES(settings) : 'Which place? Please say its name.');
  const noPlace=item=>({say:item.name+' has no place in Tings, so I can’t tell.',hid:item.hid});
  if(read.ask==='which'){const say=whichAnswer(read,context);return say ? {say} : miss('Ask about one day, like “what’s open on Sunday”.');}
  if(read.ask==='hours'){
    if(!target)return unknown();
    if(!target.place)return noPlace(target.item);
    if(read.scope.odd || read.scope.nextWeek)return miss('Ask about today or a day in the next six days.');
    return {say:hoursAnswer(read,target.place,context),hid:target.item?.hid};
  }
  if(read.ask==='visit')return !target?.place ? unknown() : read.scope.odd || read.scope.nextWeek ? miss('Ask about today or a day in the next six days.') : visitAnswer(read,target.place,context);
  if(read.ask==='address'){
    const place=placesOf(settings).find(row=>row.id===read.place);
    if(!place)return read.item ? noPlace(read.item) : unknown();
    const from=startingPoint(settings), way=from && from.id!==place.id && trip(from,place,null,settings);
    return {say:(place.address ? place.name+' is at '+place.address+'.' : place.name+' is on your map, without an address.')+(way ? ' It’s about '+sayLength(way.minutes)+' from '+fromName(from)+' '+BY[way.way]+'.' : ''),map:place.id};
  }
  if(read.ask==='far' || read.ask==='route'){
    if(!target)return unknown();
    if(!target.place)return noPlace(target.item);
    const from=read.from ? findPlace(read.from,world)?.place : startingPoint(settings), to=target.place;
    if(read.from && !from)return miss('I couldn’t find “'+bare(read.from)+'” in your places.'+MANY_PLACES(settings));
    if(!from)return miss('I don’t know where you start from. Say “from home to '+to.name+'”, or save your home as a place.');
    if(from.id===to.id)return {say:read.from ? 'That is the same place.' : 'Tings has you at '+to.name+' already.'};
    const way=trip(from,to,read.mode,settings), time=(way.rough ? 'roughly ' : 'about ')+sayLength(way.minutes);
    return {say:(read.distance ? to.name+' is '+sayDistance(way.metres)+' from '+fromName(from)+', '+time+' '+BY[way.way] : 'From '+fromName(from)+' to '+to.name+' it’s '+time+' '+BY[way.way]+', '+sayDistance(way.metres))+'.'
      +(way.straight ? ' That is measured in a straight line.' : ''),map:to.id,hid:target.item?.hid};
  }
  if(read.ask==='trips'){
    const {scope}=read, week=weekDays(context);
    if(scope.odd || scope.nextWeek)return miss('Ask about today or a day in the next six days.');
    const wanted=scope.week ? week.map(day=>day.dayBase) : scope.days || [assistantDayBase(now)], label=scope.week ? 'this week' : sayList(wanted.map(day=>sayDay(day,now)));
    const [from,to]=hoursOf(scope), home=findHome(placesOf(settings)), trips=tripsOn(week.filter(day=>wanted.includes(day.dayBase)),context).filter(row=>row.end>now && (!scope.hours || row.start>=stamp(row.day,from) && row.start<stamp(row.day,to))), out=trips.filter(row=>row.to!==home?.id);
    if(!out.length)return {say:(read.yes ? 'No. ' : '')+'No trips are planned '+label+'.'};
    const total=Math.round(trips.reduce((sum,row)=>sum+row.seconds,0)/60);
    if(/^(?:how much|how long)\b/.test(read.raw))return {say:'You have '+sayLength(total)+' of travel '+label+', in '+(trips.length===1 ? 'one trip' : trips.length+' trips')+'.'};
    const where=row=>row.toName+(row.item && row.item!==row.toName ? ' for '+row.item : '')+(row.start<=now ? ' now' : ' at '+clock(row.end)+(scope.week || wanted.length>1 ? ' '+sayDay(row.start,now) : ''));
    return {say:(read.yes ? 'Yes. ' : '')+upper(label)+' you go to '+sayList(out.slice(0,5).map(where).concat(out.length>5 ? [(out.length-5)+' more'] : []))+'. That is '+sayLength(total)+' of travel.'};
  }
  // When to leave, and whether there is still time.
  if(!read.to && !read.there && !(last && target.place && !/\b(?:next|home)\b/.test(read.raw) && plannedWith(last,context))){
    const next=nextTrip(context);
    if(!next)return {say:'No trips are planned in the next seven days.'};
    return {say:(read.yes ? next.start-now<15*60000 ? 'Yes, soon. ' : 'Not yet. ' : '')+'Leave '+sayDay(next.start,now)+' at '+clock(next.start)+' for '+(next.item && next.item!==next.toName ? next.item+' at ' : '')+(next.toName || 'the next place')+'.'+(next.seconds ? ' It takes '+sayLength(next.seconds/60)+' from '+next.fromName+'.' : '')};
  }
  if(!target)return unknown();
  // "Leave for work" means the item called Work, at the office.
  const same=!target.item && WORK.test(bare(read.to)) && matchSpoken(speakable(data),bare(read.to));
  if(same && ['exact','same'].includes(same.kind) && plannedWith(same.rows[0],context))target.item=same.rows[0];
  const from=startingPoint(settings);
  if(read.ask==='make' && (read.closes || !target.item)){
    const {place}=target;
    if(!place)return noPlace(target.item);
    if(!hasLocationHours(place))return {say:NO_HOURS(place)};
    const open=spans(place,assistantDayBase(now)).find(row=>row.from<=now && row.to>now), way=from && from.id!==place.id ? trip(from,place,null,settings) : {minutes:0};
    if(!open)return {say:'No, '+place.name+' is closed now.'+opensNext(place,now)};
    const spare=Math.floor((open.to-now)/60000)-way.minutes, walk=way.minutes ? ' It’s about '+sayLength(way.minutes)+' from '+fromName(from) : '';
    return {say:spare>0 ? 'Yes. '+place.name+(allDay(windowOn(place,open.from)) ? ' is open all day.' : ' is open until '+clock(open.to)+'.')+(walk ? walk+', so leave by '+clock(open.to-way.minutes*60000)+' at the latest.' : '') : 'No. '+place.name+' closes at '+clock(open.to)+'.'+walk+'.'};
  }
  const scope=read.scope;
  // "When should I leave to be at the gym by 6"
  const said=scope && (scope.at ?? scope.to);
  if(said!=null && target.place){
    const day=scope.days?.[0] ?? assistantDayBase(now), at=stamp(day,said), start=from && from.id!==target.place.id ? from : null;
    if(!start)return {say:'Tings has you at '+target.place.name+' already.'};
    const way=trip(start,target.place,null,settings), leave=at-way.minutes*60000;
    return {say:'Leave by '+clock(leave)+' '+sayDay(leave,now)+'. It takes '+(way.rough ? 'roughly ' : 'about ')+sayLength(way.minutes)+' from '+fromName(start)+' to '+target.place.name+'.',map:target.place.id,hid:target.item?.hid};
  }
  // A place alone means the next item that is planned there.
  const item=target.item || speakable(data).map(row=>({row,at:plannedWith(row,context)})).filter(({at})=>at?.locationId===target.place.id).sort((a,b)=>a.at.start-b.at.start)[0]?.row;
  if(!item){
    const way=from && from.id!==target.place.id && trip(from,target.place,null,settings);
    return {say:'Nothing is planned at '+target.place.name+'.'+(way ? ' It’s about '+sayLength(way.minutes)+' from '+fromName(from)+'.' : '')+' Say when you want to be there, like “by 6 PM”.'};
  }
  const planned=plannedWith(item,context);
  if(!planned)return {say:whenText(item,context),hid:item.hid};
  const place=placesOf(settings).find(row=>row.id===planned.locationId) || target.place;
  const when=item.name+' is '+sayDay(planned.start,now)+' at '+clock(planned.start);
  if(!place)return {say:when+', but it has no place in Tings, so I can’t tell when to leave.',hid:item.hid};
  const day=weekDays(context).find(row=>row.dayBase===assistantDayBase(planned.start));
  const leg=day && tripsOn([day],context).filter(row=>row.to===place.id && row.end<=planned.start+60000).pop(), home=findHome(placesOf(settings));
  // Past the planned week nothing is known of the day, so it starts at home.
  const est=(!day || !planned.locationId) && home && home.id!==place.id && trip(home,place,null,settings);
  const leave=leg?.seconds ? leg.start : est ? planned.start-est.minutes*60000 : null, minutes=leg ? leg.seconds/60 : est ? est.minutes : 0;
  if(leave==null)return {say:when+' at '+place.name+', and no trip is needed before it.',hid:item.hid};
  const start=leg ? leg.fromName : home.name;
  if(read.ask==='make'){
    const late=leave<now;
    return {say:(/late/.test(read.raw || '') ? late ? 'Maybe. ' : 'No. ' : late ? 'It will be tight. ' : 'Yes. ')+when+', and it’s '+sayLength(minutes)+' from '+start+'. '+(late ? 'You should be on your way.' : 'Leave by '+clock(leave)+'.'),map:place.id,hid:item.hid};
  }
  const head=read.yes ? leave-now<15*60000 ? 'Yes. ' : 'Not yet. ' : '';
  return {say:head+(leave<now ? 'You should be on your way. ' : 'Leave '+sayDay(leave,now)+' at '+clock(leave)+'. ')+(item.name===place.name ? when : when+' at '+place.name)+', '+sayLength(minutes)+' from '+start+'.',map:place.id,hid:item.hid};
}
