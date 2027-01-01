// Weather, weather profiles, and the sun: "will it rain at 5", "when will it be
// comfy", "best time for my run". readSky() understands a question or returns
// null. answerSky() reads the saved forecast, which a reader never touches.
// Like everywhere here, a word nobody understood is never skipped.
import {hoursOf, readScope, sayHours} from './scope.js';
import {matchSpoken, phrases, plainWords, sayClock, sayDay, sayLength, sayList, spokenDay} from './words.js';
import {endClock, freeDuring, fromTo, plannedWith, sayRuns, speakable, weekDays, whenText} from './answers.js';
import {findPlace, nextTrip} from './places.js';

const HOUR=3600000;
const hourOf=ts=>new Date(ts).setMinutes(0,0,0);
const minuteOf=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
const clock=ts=>sayClock(minuteOf(ts));
const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);
const num=value=>Number.isFinite(Number(value)) && value!=null ? Number(value) : null;

// ------------------------------------------------------------ what was asked

const KINDS=[
  ['storm',/\b(?:thunder(?:storms?|ing)?|lightning|storms?|stormy|storming|hail(?:ing)?)\b/],
  ['snow',/\b(?:snow(?:s|ing|y|fall|ed)?|sleet|blizzards?)\b/],
  ['rain',/\b(?:rain(?:s|ing|y|ed)?|umbrella|raincoat|wet|showers?|drizzl(?:e|es|ing|y)|pour(?:s|ing)?|precipitation|dry(?:er|est)?)\b/],
  ['uv',/\b(?:uv(?: index)?|sunscreen|sun screen|sunblock|sunburn(?:ed|t)?|sunglasses)\b/],
  ['air',/\b(?:air quality|aqi|smog|smoggy|smoky|pollution)\b/],
  ['wear',/\b(?:jacket|coat|sweater|jumper|hoodie|gloves|scarf|layers|shorts|t-?shirt|boots)\b|\bwhat (?:should|do|can|could) (?:i|we) wear\b|\b(?:dress (?:for|warm(?:ly)?|up)|wear)\b/],
  ['wind',/\b(?:winds?|windy|windier|windiest|gusts?|gusty|breezy)\b/],
  ['sunny',/\b(?:sunny|sunnier|sunniest|sunshine|sun out|cloudy|clouds?|overcast|fog|foggy|clear skies|clear sky)\b/],
  ['heat',/\b(?:hot|hotter|hottest|warm|warmer|warmest|cold|colder|coldest|cool|cooler|coolest|chilly|freezing|freeze|temperatures?|temps?|degrees|(?:the|a) (?:high|low)|highs?|lows?)\b/],
];
const NICE=/\b(?:nice|nicer|nicest|good|better|best|pleasant|lovely|great|beautiful|gorgeous|decent|comfortable|comfortably|comfy|ok|okay|fine|perfect|ideal|bad|worse|worst|awful|horrible|ugly|safe to go)\b/;
const GOOD_TIME=/\b(?:best|good|right|ideal|perfect|nicest|better|great|nice|comfy|comfortable) (?:time|times|day|days|hours?|moment|chance)\b|\b(?:which|what) days? (?:is|are|would be|will be|looks?) (?:the )?(?:best|good|better|nicest|nice)\b|\b(?:better|best|nicer) (?:for|to)\b/;
// "Go for a walk", "go outside": what people only do in the right weather.
const OUTING=/\b(?:go|going|get|head|heading) (?:out(?:side|doors)?\b(?! (?:of|to (?:eat|dinner|lunch|see)))|(?:for|on) an? \w+|\w+ing\b|to the (?:beach|park|pool|playground))/;
// "What's it like outside", "how does it feel out there".
const LIKE=/^what(?:'s| is| will) it (?:(?:going to|gonna) )?(?:be )?like\b|\b(?:what(?:'s| is| does| will)|how(?:'s| is| does| will)) (?:it|things)\b.*\b(?:outside|outdoors|out(?: there)?)$|\b(?:real feel|feels? like (?:outside|now|temperature))\b|\bwhat does it feel like\b/;
const OUTDOORS=new Set(('walk walks walking run running jog jogging stroll bike biking bicycle cycle cycling ride riding hike hiking picnic beach park playground bbq barbecue grill grilling '
  +'swim swimming golf tennis soccer football baseball basketball cricket play playing kid kids children garden gardening yard yardwork lawn mow mowing grass laundry hang clothes car wash '
  +'fishing camping pool dog outing skate skating sledding ski skiing sit eat lunch dinner patio fresh air').split(' '));
// An item that is done outside, also without a weather profile of its own.
const OUTSIDE=/\b(?:walk|run|jog|hike|bike ride|bicycle|cycling|biking|running|jogging|hiking|walking|lawn|mow|picnic|garden|gardening|yard ?work|bbq|barbecue|golf|fishing|ski|skiing)\b/i;
// These can be indoors too, so alone they do not ask for the weather.
const INDOORS=/^(?:laundry|clothes|eat|lunch|dinner|sit|wash|play|playing|kids?|children|dog)$/;
// Words around the question that change nothing.
const GLUE=new Set(("compare near around what what's whats which is isn't are am do does don't will won't would can could should shall might may i i'm i'll i've me my mine we we're we'll our us you your have has had got get gets getting gonna going go goes to the a an any it it's its it'll that there there's this be been being of on in at for from and or so then please just also hey tell show give know check if whether like look looking looks feel feels feeling "
  +"outside outdoors outdoor out today's currently current actually really very too pretty quite super how how's when when's where much many bad long expect expected expecting supposed think say says report update conditions condition need needs bring take carry wear wearing put with still ever anymore yet coming what'll real temperature all day days hour hours time times part soon weather weather's forecast forecasts enough until till stay stays last remain keep keeps start starts starting begin stop stops stopping end ends clear up let over again next first more most chance chances likely index high highs low lows big strong heavy heavily hard lot much "
  +"while during before after free available busy by see some moment percent as not and weathered sky skies sun screen dress warmly layers light anything something lately right able doing done do").split(' '));
const ASKS=/^(?:(?:a )?(?:good|nice|right|comfy) (?:time|day)|what|how|is|are|isn't|will|won't|does|do (?:i|we|you)\b|can (?:i|we)|could|should|would|am i|when(?:'s| is| will| does| do| can| could| should| are| am)\b|at what|which|any|chances?|until when|till when|was|did|has|have|weather|compare|forecast|temperature|rain|snow|wind|uv|air quality|best|nicest|warmest|coldest|next|humidity)/;
const NOT_SKY=/\b(?:settings?|units?|celsius|fahrenheit|weather (?:on|during) (?:busy|travel|trips?|cards?|items?|the (?:cards?|items?)))\b/;
const SUPERLATIVE=/\b(?:best|nicest|warmest|hottest|coldest|coolest|driest|wettest|sunniest|windiest|worst|better|nicer|warmer|drier)\b/;

const profilesOf=settings=>normalizeWeatherProfiles(settings?.weatherProfiles).filter(profile=>profile.rules.some(weatherRuleActive));
// "Comfy" is also heard as "comfortable".
const sayAs=word=>/^(?:comfort|cozy|cosy|comfi)/.test(word) ? 'comfy' : word;
export function namedProfile(q,settings){
  const said=plainWords(q).map(sayAs);
  return profilesOf(settings).filter(profile=>{
    const words=plainWords(profile.name).map(sayAs).filter(word=>!/^(?:and|weather|days?|the|for)$/.test(word));
    return words.length && words.every(word=>said.includes(word));
  }).sort((a,b)=>b.name.length-a.name.length)[0] || null;
}
// "Is Saturday nicer than Sunday", "will it be warmer tomorrow": two days side by side.
const MORE='warmer|hotter|colder|cooler|nicer|better|worse|wetter|rainier|drier|dryer|windier';
function comparedDays(raw,now){
  const q=raw.replace(/\b(?:the )?weather(?:'s)?\b|\b(?:going to|gonna|be|get|getting|look|looking|a bit|a little|a lot|much|any|on|outside|it is|it was)\b/g,' ').replace(/\s+/g,' ').trim(), day=`(${phrases.DAY}|yesterday)`;
  const found=q.match(new RegExp(`^(?:is|will)(?: it)? ${day} (${MORE})(?: than ${day})?$`)), other=!found && q.match(new RegExp(`^(?:is|will) it (${MORE}) ${day}(?: than ${day})?$`));
  const [a,word,b]=found ? [found[1],found[2],found[3]] : other ? [other[2],other[1],other[3]] : [];
  if(!word)return null;
  const days=[a,b || 'today'].map(said=>spokenDay(said,now));
  return days.some(base=>base==null) || days[0]===days[1] ? null : {word,days};
}
// What "nice" means when no saved profile says it.
const NICE_RULES=[['precipitation_probability',null,30],['apparent_temperature',12,28],['wind_gusts_10m',null,45]];
const niceProfile=settings=>profilesOf(settings).find(profile=>/\b(?:comf|nice|good|pleasant|outdoor|outside|fair|ideal|perfect|mild)/i.test(profile.name))
  || {id:null,name:'nice',rules:NICE_RULES.map(([metric,min,max])=>normalizeWeatherRule({metric,min,max,hard:true}))};

// "In an hour" and "for the next 3 hours" are moments the day reader leaves alone.
function soonIn(q,now){
  const match=q.match(new RegExp(` (?:(?:in|within|for|over) )?(?:(the next) )?(?<!\\bhow )(half an hour|an hour and a half|${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|(?:few )?hours?)(?= |$)`));
  if(!match || !/^ (?:in|within|for|over) |the next/.test(match[0]))return null;
  const minutes=/^(?:few )?hours?$/.test(match[2]) ? /few/.test(match[2]) ? 180 : 60 : assistantParseDuration(match[2].replace(/^a couple of/,'2').replace(/^a few/,'3'));
  if(!minutes)return null;
  const range=Boolean(match[1]) || !/^ in /.test(match[0]);
  return {q:q.replace(match[0],''),from:range ? now : now+minutes*60000,to:now+minutes*60000+(range ? 0 : 1),range};
}

// An item, a place or an outdoor activity the weather is asked for.
function targetOf(words,q,world){
  if(!words.length)return {};
  const text=words.join(' '), rows=speakable(world.data);
  const at=new RegExp(`\\b(?:at|in|near|around) (?:the |my )?${words[0].replace(/[^\w']/g,'.')}`).test(q);
  const place=at && findPlace(text,world);
  if(place?.place && !place.item)return {place:place.place};
  const open=rows.filter(row=>isEventItem(row.habit) || !(row.type==='task' && isTaskDone(row.habit)));
  const found=matchSpoken(open,text);
  if(found.rows.length && !found.rest.length && (found.kind!=='part' && found.kind!=='near' || found.rows.length===1)){
    const row=found.rows.length===1 ? found.rows[0] : found.rows.find(row=>isEventItem(row.habit)) || found.rows[0];
    return {item:row};
  }
  if(words.every(word=>OUTDOORS.has(word)))return {activity:text};
  const other=findPlace(text,world);
  return other?.place ? {place:other.place} : {unread:text};
}

// Returns what is asked, or null when it is not about the weather.
export function readSky(raw,world){
  const {settings,now,recent}=world;
  const named=namedProfile(raw,settings), profiles=/\bweather (?:profiles?|presets?|rules?)\b|\bprofiles?\b/.test(raw);
  if(profiles || named){
    if(/^(?:what|which|list|show|tell|do i have|how many)\b.*\b(?:weather )?profiles?\b(?: (?:do i have|are there|exist|are saved|have i got))?$/.test(raw) && !named)return {ask:'profiles'};
    if(named && /^(?:what|how)(?:'s| is| does| do| are)?\b.*\b(?:mean|means|meant|count|counts|defined?|definition|rules?|limits?|profile|made of|set to|considered|need|needs|require|requires)\b/.test(raw) && !/\b(?:use|uses|using)\b/.test(raw))return {ask:'meaning',profile:named};
    if(named && /^(?:what is|what's|whats) (?:the )?\S+$/.test(raw))return {ask:'meaning',profile:named};
  }
  // "What weather does the walk need"
  const own_=raw.match(/^(?:what|which)(?:'s| is| are)?(?: the)? (?:weather|weather profile|profile|weather rules?) (?:does|do|for|of|on|is|are) (?:the |my )?(.+?)(?: (?:need|needs|use|uses|using|want|have|has|set to|on))?$/) || raw.match(/^(?:does|do|is) (?:the |my )?(.+?) (?:depend(?:s|ent)? on|care about|need|have|use|waiting for|wait for) (?:the |a |any |good |nice )*(?:weather(?: (?:profile|rules?))?|profile)$/);
  if(own_ && !/^what(?:'s| is) (?:the )?weather (?:for|on)\b/.test(raw)){
    const rows=speakable(world.data), found=/^(?:it|this|that)$/.test(own_[1]) ? {rows:rows.filter(row=>recent && now-recent.at<600000 && row.hid===recent.hid),rest:[]} : matchSpoken(rows,own_[1]);
    if(found.rows.length && !found.rest.length)return {ask:'guide',item:found.rows[0]};
  }
  if(/^(?:what (?:can|should|could) i do)\b/.test(raw))return null;
  const users=raw.match(/^(?:what|which|show me|list|how many)\b.*\b(?:items?|tasks?|habits?|things|events?|activities|chores)?\b.*\b(?:uses?|using|needs?|depends? on|wants?|waits? for|cares? about|requires?|(?:is|are) (?:weather )?(?:dependent|sensitive))\b/);
  if(users && (named || /\bweather\b/.test(raw)) && !/\bwear\b/.test(raw))return {ask:'users',profile:named};
  if(/\bhumid(?:ity)?\b/.test(raw) && ASKS.test(raw))return {ask:'humid'};
  if(!ASKS.test(raw) || NOT_SKY.test(raw) || profiles && !named || /^(?:do|does|did|is|are|was) (?:it|this|that)? ?(?:only|when|if|unless)\b/.test(raw))return null;
  if(/\b(?:priority|priorities)\b/.test(raw))return null;

  const two=comparedDays(raw,now);
  if(two)return two.days.some(day=>day<assistantDayBase(now)) ? {ask:'past'} : {ask:'sky',kind:'compare',form:'compare',raw,scope:readScope('',now),...two};
  const limit=raw.match(/ before (?:it (?:starts? (?:to )?|begins? to |gets? )?|the )(rain(?:s|ing|y)?|snow(?:s|ing|y)?|storms?|dark)(?: starts| comes| hits)?$/);
  if(limit && limit[1]!=='dark'){
    // "Is there time for a walk before it rains"
    const words=readScope(raw.replace(limit[0],''),now).words.filter(word=>!GLUE.has(word) && word!=='enough'), target=targetOf(words,raw,world);
    return target.unread ? {ask:'unread',words:target.unread} : {ask:'sky',kind:/^snow/.test(limit[1]) ? 'snow' : /^storm/.test(limit[1]) ? 'storm' : 'rain',form:'before',raw,scope:readScope('',now),...target};
  }
  const like=LIKE.test(raw), strong=like || /\b(?:weather|weather's|forecasts?)\b/.test(raw) || /\b(?:nicest|prettiest|worst) days?\b/.test(raw), kinds=KINDS.filter(([,re])=>re.test(raw)).map(([kind])=>kind);
  const nice=NICE.test(raw), timing=GOOD_TIME.test(raw), subject=/\b(?:it|it's|it'll|outside|outdoors|out)\b/.test(raw);
  const going=/^(?:when|what time)(?:'s)? (?:can|could|should|do|am|is|will) (?:i|we)\b/.test(raw);
  const should=/^(?:should|can|could|is it ok(?:ay)? to) (?:(?:i|we) )?/.test(raw);
  const outing=OUTING.test(raw) && /^(?:when|what time|which|what day|can|could|should|is|would|do)\b/.test(raw);
  const kind=named ? 'fit' : kinds[0] || (like ? /\b(?:feel|feels)\b/.test(raw) ? 'heat' : 'all' : nice && (strong || subject) || timing || outing ? 'fit' : strong ? 'all' : going || should || nice ? 'fit' : null);
  if(!kind)return null;
  // "What's the best weather for a run" and "is the weather good for soccer".
  if(kind==='heat' && !like && !/\b(?:hot|cold|warm|cool|chilly|freez\w*|(?:hott|cold|warm|cool)\w*|temp\w*|degrees)\b/.test(raw) && !/^what(?:'s| is| will)\b.*\b(?:the )?(?:highs?|lows?)\b/.test(raw))return null;

  // "Will it rain when I leave" is about the next trip.
  const leaving=raw.match(/ (?:when|while|as|before) (?:i|we) (?:leave|head out|go out|set off|drive|travel)\b| (?:on|for|during) (?:my|the|our) (?:next )?(?:way|drive|trip|commute)(?: there)?$/);
  const ahead=soonIn(' '+raw,now), q=(ahead ? ahead.q : ' '+raw).replace(leaving?.[0] || '\n','').trim();
  const scope=readScope(q,now), again=named ? plainWords(named.name).map(sayAs) : [];
  const own=word=>GLUE.has(word) || again.includes(sayAs(word)) || NICE.test(word) || SUPERLATIVE.test(word) || KINDS.some(([,re])=>re.test(word)) || /^(?:air|quality|uv|index|sun|thunder|probability|humid|humidity|comfortable|percent|wind)$/.test(word);
  const words=scope.words.map(word=>word.replace(/'s$/,'')).filter(word=>!own(word));
  // Words such as "walk" are both an activity and, in the day reader, nothing.
  const pronoun=/\b(?:for|during|at|before|when i do) (?:it|that|this)\b/.test(raw) || /\bthen\b/.test(raw);
  let target=targetOf(words,raw,world), adopted=false;
  if(!words.length && pronoun && recent && now-recent.at<600000){
    const row=speakable(world.data).find(row=>row.hid===recent.hid);
    if(row)target={item:row};
  }
  const fair=/\b(?:nice|nicer|nicest|pleasant|lovely|beautiful|gorgeous|decent)\b/.test(raw) && !words.length && /^(?:is|will|are|which|what)\b/.test(raw) && (scope.said || /\bdays?\b/.test(raw));
  const sure=strong || kinds.length || named || nice && subject || fair, outside=outing && subject;
  if(/\b(?:was|were|did|yesterday|last (?:night|week|month))\b/.test(raw))return sure ? {ask:'past'} : null;
  if(target.unread)return sure ? {ask:'unread',words:target.unread} : null;
  // "When can I call mom" is about the item. The weather only matters to an item
  // that waits for it, and to "when can I go for a walk".
  const ruled=row=>effectiveWeatherGuidance(row.habit,null,settings)?.profile?.rules.some(weatherRuleActive), waits=target.item && (ruled(target.item) || OUTSIDE.test(target.item.name));
  if(!sure && !outside && !(target.activity && (!words.every(word=>INDOORS.test(word)) || outing) && (timing || outing || (should || nice) && scope.said)) && !(target.item && (timing || waits && (going || outing || should || nice))))return null;
  // "Do I need an umbrella", right after the dentist, is about the dentist.
  if(!target.item && !target.place && !target.activity && !scope.said && !ahead && !leaving && recent?.hid && now-recent.at<600000 && !['all','fit'].includes(kind) && /^(?:will|do|does|should|is it (?:going|supposed) to|what should i wear)\b/.test(raw)){
    const row=speakable(world.data).find(row=>row.hid===recent.hid);
    // Only when the weather can matter to it: it is somewhere, or has weather rules.
    adopted=row && (isEventItem(row.habit) || habitResolvedLocationIds(row.habit,settings.locations).length>0 || ruled(row));
    if(adopted)target={item:row};
  }

  const form=/^(?:when|what time) (?:does|will|is) it (?:going to )?stop (?:being|feeling)\b/.test(raw) && kind==='fit' ? 'until' : /\b(?:stop|stops|end|ends|over|clear up|let up|dry up|dry out|last|lasts)\b/.test(raw) && /^(?:when|what time|how long|until|till|will|does)/.test(raw) && ['rain','snow','storm','wind'].includes(kind) ? 'stop'
    : /^(?:how long|until when|till when)\b.*\b(?:stay|stays|last|lasts|be|remain|keep|is it|until|hold)\b/.test(raw) && !/^how long (?:until|till|before)\b/.test(raw) && (!scope.days || /\b(?:stay|last|remain|keep)/.test(raw)) ? 'until'
    : /^(?:which|what) days\b/.test(raw) && !SUPERLATIVE.test(raw) && (named || kind==='fit') ? 'when'
    : !/\bof (?:the )?day\b/.test(raw) && (SUPERLATIVE.test(raw) || / or /.test(raw)) && (/\bdays?\b/.test(raw) || scope.week || scope.days?.length>1) || /^(?:which|what) days?\b/.test(raw) ? 'day'
    : /^(?:when|what time|what times|what hours?|at what|how long|how soon|next)\b|\b(?:part|time|hour) of (?:the )?day\b/.test(raw) || timing && !/^(?:is|will|are|would)\b/.test(raw) ? 'when'
    : /^(?:what|how|weather|forecast|temperature|chance|uv|air|humidity)\b/.test(raw) && !/^how about\b/.test(raw) || kind==='all' ? 'what' : 'is';
  const ownFree=/\b(?:am i free|i'm free|i am free|free time|my free|i have time|have time|i'm not busy|i'm available)\b/.test(raw);
  const present=!/\b(?:will|gonna|going to|'ll|tomorrow|days?)\b/.test(raw) && !SUPERLATIVE.test(raw);
  return {ask:'sky',kind,form,raw,named,nice,scope,ahead,leaving:Boolean(leaving),...target,best:timing || Boolean(target.item) && waits && (going || outing),going,
    free:ownFree || Boolean(target.activity) && form==='when' && (going || timing),
    // "Is it nice enough for a walk" is about now, "for my walk" about its planned time.
    here:form==='is' && present && !adopted && !/\b(?:my|during|when|for the)\b/.test(raw),present};
}

// --------------------------------------------------------------- the forecast

const settingsOf=context=>context.sky ||= {...context.settings,minimalMode:false,_weatherContext:weatherPlannerContext({...context.settings,minimalMode:false},context.now)};
// One reading for each hour, with the latest short-term reading for this hour.
function hourly(forecast,from,to,now){
  // Something short that is not on the hour is closest to one reading.
  if(to-from<=HOUR && to-from>60000 && (minuteOf(from)%60 || minuteOf(to)%60)){from=to=hourOf((from+to)/2+HOUR/2);to+=1;}
  const byHour=new Map();
  for(const sample of forecast?.samples || []){
    const at=hourOf(sample.ts), old=byHour.get(at);
    if(at<hourOf(from) || at>=to)continue;
    const chance=Math.max(num(old?.precipitation_probability) ?? -1,num(sample.precipitation_probability) ?? -1);
    const keep=!old || at===hourOf(now) && sample.ts<=now ? {...old,...sample} : old;
    byHour.set(at,{...keep,hour:at,precipitation_probability:chance<0 ? null : chance});
  }
  return [...byHour.values()].sort((a,b)=>a.hour-b.hour);
}
const values=(rows,field)=>rows.map(row=>num(row[field])).filter(value=>value!=null);
const most=(rows,field)=>{const list=values(rows,field);return list.length ? Math.max(...list) : null;};
const least=(rows,field)=>{const list=values(rows,field);return list.length ? Math.min(...list) : null;};
const degrees=value=>{const shown=Math.round(weatherTempConverted(value));return shown===0 ? 0 : shown;};
const spread=(low,high)=>degrees(low)===degrees(high) ? degrees(low)+' degrees' : degrees(low)+' to '+degrees(high)+' degrees';
const percent=value=>Math.round(value)+' percent';
// "With an 80 percent chance of rain", or that it is unlikely.
const withChance=(chance,what)=>chance<=5 ? ', and '+what+' is unlikely' : ', with '+(/^(?:8|11|18)/.test(Math.round(chance)) ? 'an ' : 'a ')+percent(chance)+' chance of '+what;
const sayChance=(chance,what)=>chance<=5 ? upper(what)+' is unlikely.' : 'The chance of '+what+' is '+percent(chance)+'.';
const speed=value=>Math.round(weatherWindConverted(value));
const speedUnit=()=>weatherWindUsesMph(sortSettings) ? 'miles per hour' : 'kilometers per hour';

// Neighbouring hours that pass, as {start,end}.
function runs(rows,test){
  const out=[];
  for(const row of rows){
    if(!test(row))continue;
    const last=out.at(-1);
    if(last && last.end===row.hour)last.end=row.hour+HOUR;
    else out.push({start:row.hour,end:row.hour+HOUR});
  }
  return out;
}

// The stretch or stretches of time that were asked about.
function windowsOf(read,context){
  const {scope,ahead}=read, now=context.now, today=assistantDayBase(now);
  if(read.item && !(read.here && !scope.days && !scope.hours)){
    const planned=plannedWith(read.item,context), asked=scope.days;
    if(planned && (!asked || asked.includes(assistantDayBase(planned.start))))
      return [{from:Math.max(planned.start,Math.min(now,planned.end-1)),to:planned.end,label:'for '+read.item.name+', '+sayDay(planned.start,now)+' at '+clock(planned.start),short:true,plan:true,placeId:planned.locationId}];
    if(!asked)return {none:whenText(read.item,context)};
  }
  if(read.leaving){
    const trip=nextTrip(context);
    return trip ? [{from:trip.start,to:Math.max(trip.end,trip.start+60000),label:'when you leave '+sayDay(trip.start,now)+' at '+clock(trip.start),short:true}] : {none:'No trips are planned in the next seven days.'};
  }
  if(ahead)return [{from:ahead.from,to:ahead.to,label:ahead.range ? 'until '+clock(ahead.to) : 'at '+clock(ahead.from),short:true}];
  const moment=scope.now && !scope.days && !scope.hours || read.item && read.here && !scope.said || !scope.said && read.present && !['all','wear','uv'].includes(read.kind) && !(['snow','storm'].includes(read.kind) && !/\b(?:snowing|storming|hailing|thundering)\b/.test(read.raw)) && !/\b(?:any|chances?|coming|there)\b/.test(read.raw) && !/^do\b/.test(read.raw) && !(read.form==='what' && /\b(?:high|low)s?\b/.test(read.raw));
  if(moment && read.form!=='day')return [{from:now,to:now+1,label:'now',short:true,now:true}];
  const days=scope.week ? Array.from({length:7},(_,i)=>assistantAddCalendarDays(today,i)) : scope.days || [today];
  return days.map(day=>{
    let [from,to]=hoursOf(scope);
    // Tonight's weather goes on until the morning.
    if(scope.part==='night' && scope.from==null && scope.to==null && scope.at==null)to=1740;
    const start=new Date(day).setHours(0,from,0,0), end=new Date(day).setHours(0,to,0,0);
    return {from:Math.max(start,day===today ? Math.min(now,end-1) : start),to:end,past:end<=now,day,label:sayHours(scope,sayDay(day,now)),short:scope.at!=null,hours:scope.hours};
  });
}
const hoursIn=(windows,forecast,now)=>windows.map(row=>({...row,rows:hourly(forecast,row.from,row.to,now)}));

// ---------------------------------------------------------------- the answers

const WET=40;
const snowy=row=>num(row.snowfall)>0 || [71,73,75,77,85,86].includes(num(row.weather_code));
const rainy=row=>num(row.precipitation_probability)>=WET && !snowy(row);
const stormy=row=>num(row.weather_code)>=95;
const falls=row=>num(row.precipitation)>.05 || num(row.weather_code)>=51 || num(row.precipitation_probability)>=60;

// Rain, unless what falls is snow.
const wetWord=rows=>rows.some(snowy) && !rows.some(rainy) ? 'snow' : 'rain';

// "It feels like 60 to 65 degrees, with a 10 percent chance of rain."
function sayFacts(rows){
  const low=least(rows,'apparent_temperature') ?? least(rows,'temperature_2m'), high=most(rows,'apparent_temperature') ?? most(rows,'temperature_2m');
  const chance=most(rows,'precipitation_probability'), gusts=most(rows,'wind_gusts_10m'), what=wetWord(rows);
  return (low==null ? '' : 'It feels like '+spread(low,high)+(chance==null ? '' : withChance(chance,what))+'.')+(gusts>=50 ? ' It’s windy, with gusts of '+speed(gusts)+' '+speedUnit()+'.' : '');
}
function conditionOf(rows){
  const codes=values(rows,'weather_code');
  if(!codes.length)return '';
  const found=codes.map(weatherCodePresentation).sort((a,b)=>b.rank-a.rank)[0];
  return found?.label && found.label!=='forecast' ? found.label : '';
}

const METRIC={apparent_temperature:'it feels like',temperature_2m:'it is',precipitation_probability:'the chance of rain is',precipitation:'the rain is',snowfall:'the snow is',wind_speed_10m:'the wind is',wind_gusts_10m:'gusts reach',uv_index:'the UV is',us_aqi:'the air quality index is',european_aqi:'the air quality index is'};
const RULE={apparent_temperature:'feels like',temperature_2m:'',precipitation_probability:'chance of rain',precipitation:'rain',snowfall:'snow',wind_speed_10m:'wind',wind_gusts_10m:'gusts',uv_index:'UV',us_aqi:'air quality index',european_aqi:'air quality index'};
function unitOf(metric){
  return /temperature/.test(metric) ? ' degrees' : /probability/.test(metric) ? ' percent' : /wind/.test(metric) ? ' '+speedUnit() : /precipitation|snow/.test(metric) ? ' '+weatherMetricUnitLabel(metric).trim() : '';
}
const shown=(metric,value)=>/temperature/.test(metric) ? degrees(value) : Math.round(weatherMetricValueConverted(metric,value)*(/precipitation$|snow/.test(metric) ? 10 : 1))/(/precipitation$|snow/.test(metric) ? 10 : 1);
// "50 to 80 degrees", "up to 40 percent", "at least 60 degrees"
function limitsOf(rule){
  if(rule.min==null && rule.max==null)return 'as '+(rule.relative==='low' ? 'low' : 'high')+' as possible';
  if(rule.boundMode==='percentile')return rule.max!=null ? 'in the lowest '+Math.round(rule.max)+' percent of hours' : 'in the highest '+Math.round(100-rule.min)+' percent of hours';
  const unit=unitOf(rule.metric), [min,max]=[rule.min,rule.max].map(value=>value==null ? null : shown(rule.metric,value));
  return min!=null && max!=null ? min+' to '+max+unit : max!=null ? 'up to '+max+unit : 'at least '+min+unit;
}
const nameOf=profile=>profile.id ? profile.name : 'nice';
const weatherOf=profile=>/\bweather\b/i.test(profile.name) ? nameOf(profile) : nameOf(profile)+' weather';

// How one hour, or a longer time, does against a profile: the planner's own check.
const assess=(profile,forecast,from,to)=>weatherFitAssessmentUncached(null,{placeStart:from,placeEnd:to},null,sortSettings,{profile},forecast);
const passes=(profile,forecast)=>row=>assess(profile,forecast,row.hour,row.hour+HOUR)?.status==='good';
function whyNot(profile,forecast,rows){
  const misses=got=>got.results.filter(result=>result.known && !result.pass);
  // How far outside its limits an hour is, to find the one that comes closest.
  const off=got=>misses(got).reduce((sum,{rule,value})=>sum+Math.min(...[rule.min,rule.max].filter(edge=>edge!=null).map(edge=>Math.abs(value-edge)))/(/probability/.test(rule.metric) ? 30 : /wind/.test(rule.metric) ? 15 : /uv/.test(rule.metric) ? 3 : 6),0);
  const best=rows.map(row=>({row,got:assess(profile,forecast,row.hour,row.hour+HOUR)})).filter(({got})=>got?.results).sort((a,b)=>misses(a.got).length-misses(b.got).length || off(a.got)-off(b.got))[0];
  const failed=best ? misses(best.got) : [];
  if(!failed.length)return '';
  return upper((rows.length>1 ? 'at best ' : '')+sayList(failed.slice(0,2).map(({rule,value})=>METRIC[rule.metric]+' '+shown(rule.metric,value)+unitOf(rule.metric)+(rows.length>1 ? ' (around '+clock(best.row.hour)+')' : '')))
    +', and '+nameOf(profile)+(profile.id ? ' is ' : ' means ')+sayList(failed.slice(0,2).map(({rule})=>(failed.length>1 ? RULE[rule.metric]+' ' : '')+limitsOf(rule)))+'.');
}
// Hours people are usually up. An hour that was asked for is always looked at.
const awake=row=>{const hour=new Date(row.hour).getHours();return hour>=6 && hour<23;};

function fitAnswer(read,context,forecast,windows){
  const {now}=context, profile=read.profile, good=passes(profile,forecast), name=weatherOf(profile);
  const list=windows.map(row=>({...row,runs:runs(row.rows.filter(one=>row.short || row.hours || awake(one)),good)})), all=list.flatMap(row=>row.runs);
  const later=(after=now)=>runs(hourly(forecast,after,after+8*24*HOUR,now).filter(awake),good).filter(run=>run.end>now);
  const next=()=>{
    const found=later().filter(run=>read.form==='until' || !list.some(row=>run.start>=hourOf(row.from) && run.start<row.to))[0];
    return found ? ' Next '+name+': '+sayRuns([found],now)+'.' : ' I see no '+name+' in the coming days.';
  };
  const inside=run=>hourly(forecast,run.start,run.end,now);
  if(read.form==='until'){
    const on=later().find(run=>run.start<=now);
    return on ? upper(name)+' lasts until about '+endClock(on.end,now,now)+'.' : 'It isn’t '+name+' now.'+next();
  }
  if(read.form==='day'){
    const days=(read.scope.days || read.scope.week ? list : windowsOf({...read,scope:{...read.scope,week:true}},context).map(row=>{
      const rows=hourly(forecast,row.from,row.to,now);
      return {...row,rows,runs:runs(rows.filter(awake),good)};
    })).filter(row=>row.rows.length).map(row=>({...row,hours:row.runs.reduce((sum,run)=>sum+run.end-run.start,0)/HOUR,score:Math.max(0,...row.rows.filter(awake).map(one=>assess(profile,forecast,one.hour,one.hour+HOUR)?.score || 0))}));
    if(!days.length)return null;
    if(/\b(?:worst|awful|bad)\b/.test(read.raw)){
      const worst=days.reduce((a,b)=>b.hours<a.hours || b.hours===a.hours && b.score<a.score ? b : a);
      return upper(sayDay(worst.day,now))+' looks worst. '+sayFacts(worst.rows.filter(awake));
    }
    const best=days.reduce((a,b)=>b.hours>a.hours || b.hours===a.hours && b.score>a.score ? b : a);
    if(!best.runs.length)return 'No day is '+name+'. '+upper(sayDay(best.day,now))+' comes closest. '+(whyNot(profile,forecast,best.rows.filter(awake)) || sayFacts(best.rows.filter(awake)));
    const long=best.runs.reduce((a,b)=>b.end-b.start>a.end-a.start ? b : a);
    return upper(sayDay(best.day,now))+' looks best, with '+name+' '+sayRuns([long],now,{day:false})+'. '+sayFacts(inside(long));
  }
  if(read.form==='when'){
    const found=(read.scope.said || read.ahead ? all : later()).slice(0,/\bnext\b/.test(read.raw) ? 1 : 99);
    if(!found.length)return 'No '+name+(read.scope.said ? ' '+sayList([...new Set(list.map(row=>row.label))].slice(0,3)) : ' in the coming days')+'. '+whyNot(profile,forecast,list.flatMap(row=>row.rows).filter(awake))+(read.scope.said ? next() : '');
    return upper(name)+': '+sayRuns(found,now)+'. '+sayFacts(inside(found[0])).replace(/^It/,found.length>1 ? 'First, it' : 'It');
  }
  const asked=list[0];
  if(asked.plan){
    const fits=assess(profile,forecast,asked.from,asked.to)?.status==='good';
    return fits ? 'Yes, it’s '+name+' '+asked.label+'. '+sayFacts(asked.rows) : 'Not '+asked.label+'. '+whyNot(profile,forecast,asked.rows)+next();
  }
  if(all.length){
    if(asked.short){
      const run=asked.now ? later().find(row=>row.start<=now) : null;
      if(all.reduce((sum,row)=>sum+(row.end-row.start),0)>=asked.rows.length*HOUR)return 'Yes, it’s '+name+' '+asked.label+(run ? ', until '+endClock(run.end,now,now) : '')+'. '+sayFacts(asked.rows);
      return 'Partly. It’s '+name+' '+sayRuns(all,now,{day:false})+'. '+sayFacts(asked.rows);
    }
    return 'Yes, it’s '+name+' '+sayRuns(all,now)+'. '+sayFacts(inside(all[0]));
  }
  return (asked.now ? 'Not now. ' : 'No, not '+sayList(list.map(row=>row.label)).replace(/ and (?=[^,]*$)/,' or ')+'. ')+whyNot(profile,forecast,list.flatMap(row=>asked.short ? row.rows : row.rows.filter(awake)))+next();
}

// Hours that are free and have the right weather.
function openAnswer(read,context,forecast){
  const {now}=context, profile=read.profile, name=weatherOf(profile), need=(read.item?.habit.durationMinutes || 30)*60000;
  const wanted=read.scope.days || null, [from,to]=hoursOf(read.scope), sunny=[];
  const open=freeDuring(context,day=>{
    const a=Math.max(now,new Date(day).setHours(0,from,0,0)), b=new Date(day).setHours(0,to,0,0);
    if(b<=a)return [];
    const good=runs(hourly(forecast,a,b,now).filter(row=>read.scope.hours || awake(row)),passes(profile,forecast)).map(run=>({start:Math.max(run.start,a),end:Math.min(run.end,b)}));
    sunny.push(...good);
    return good;
  },need,wanted);
  const when=wanted ? ' '+sayHours(read.scope,sayList(wanted.map(day=>sayDay(day,now)))) : '';
  if(open.length){
    const day=run=>assistantDayBase(run.start), first=open.filter(run=>day(run)===day(open[0])).reduce((a,b)=>b.end-b.start>a.end-a.start ? b : a), rows=hourly(forecast,first.start,first.end,now);
    return {found:true,say:'You’re free in '+name+' '+sayRuns(open,now,{max:3,longest:true})+'. '+sayFacts(rows).replace(/^It/,open.length>1 ? 'First, it' : 'It')};
  }
  if(sunny.length)return {say:'No free time in '+name+(when || ' in the coming days')+'. It’s '+name+' '+sayRuns(sunny,now,{max:2,longest:true})+', when you’re busy.'};
  return {say:fitAnswer({...read,form:'when'},context,forecast,hoursIn(windowsOf({...read,item:null},context),forecast,now))};
}

// "Best time for my walk": the plan's time, and what the weather does then.
function bestFor(read,context,forecast){
  const {now}=context, {item}=read, asked=read.scope.days, planned=plannedWith(item,context);
  const fits=planned && (!asked || asked.includes(assistantDayBase(planned.start)));
  const guide=effectiveWeatherGuidance(item.habit,planned?.locationId || null,settingsOf(context)), profile=read.named || guide?.profile;
  let text=fits || !asked ? whenText(item,context) : 'The plan has '+item.name+(planned ? ' '+sayDay(planned.start,now)+' at '+clock(planned.start) : ' on no day')+'.';
  // No rules, but it is outside: what the weather does is still good to know.
  if(!profile?.rules.some(weatherRuleActive) && forecast && fits && OUTSIDE.test(item.name))return text+' '+sayFacts(hourly(forecast,planned.start,planned.end,now));
  if(!profile?.rules.some(weatherRuleActive) || !forecast)return text+(fits ? ' That is the best fit Tings found between everything else.' : '');
  if(fits){
    const rows=hourly(forecast,planned.start,planned.end,now), got=assess(profile,forecast,planned.start,planned.end);
    if(!rows.length)return text+' I have no forecast for that time yet.';
    if(got?.status==='good')return text+' That is '+weatherOf(profile)+'. '+sayFacts(rows);
    text+=' That isn’t '+weatherOf(profile)+'. '+whyNot(profile,forecast,rows.length>1 ? [rows[0]] : rows);
  }
  const open=openAnswer({...read,profile},context,forecast);
  return text+' '+open.say;
}

// "Can I walk before it rains"
function beforeAnswer(read,context,forecast){
  const {now}=context, {item}=read, wet=read.kind==='snow' ? snowy : read.kind==='storm' ? stormy : rainy, what=read.kind==='snow' ? 'snow' : read.kind==='storm' ? 'thunderstorms' : 'rain', are=what==='thunderstorms' ? 'are' : 'is';
  const yes=!/^(?:how|when|what)\b/.test(read.raw), next=runs(hourly(forecast,now,now+8*24*HOUR,now),wet).find(run=>run.end>now);
  if(!next)return (yes ? 'Yes. ' : '')+'No '+what+' '+are+' expected in the coming days.';
  if(next.start<=now)return (yes ? 'No. ' : '')+upper(what)+' '+are+' likely now already, until '+endClock(next.end,now,now)+'.';
  const left=(next.start-now)/60000, need=item?.habit.durationMinutes || 30, planned=item && plannedWith(item,context);
  return (yes ? left>=need ? 'Yes. ' : 'Probably not. ' : '')+upper(what)+' '+are+' likely '+sayDay(next.start,now)+' from '+clock(next.start)+(left<1440 ? ', in '+sayLength(left) : '')+'.'
    +(planned ? ' '+item.name+' is planned '+sayDay(planned.start,now)+' at '+clock(planned.start)+'.' : '');
}

function compareAnswer(read,context,forecast){
  const {now}=context, {word,days}=read, names=days.map(day=>sayDay(day,now));
  const rows=days.map(day=>hourly(forecast,day,assistantAddCalendarDays(day,1),now).filter(awake));
  if(rows.some(list=>list.length<3))return null;
  const highs=rows.map(list=>most(list,'temperature_2m')), head=(more,same)=>same ? 'About the same. ' : more ? 'Yes. ' : 'No. ';
  const highText=upper(names[0])+' has a high of '+degrees(highs[0])+' degrees, and '+names[1]+' has '+degrees(highs[1])+'.';
  if(/^(?:warm|hott|cold|cool)/.test(word))return head(/^(?:warm|hott)/.test(word)===highs[0]>highs[1],degrees(highs[0])===degrees(highs[1]))+highText;
  if(/^(?:wett|rain|dr)/.test(word)){
    const chance=rows.map(list=>most(list,'precipitation_probability') ?? 0);
    return head(/^dr/.test(word)===chance[0]<chance[1],Math.abs(chance[0]-chance[1])<5)+'The chance of rain is up to '+percent(chance[0])+' '+names[0]+' and '+percent(chance[1])+' '+names[1]+'.';
  }
  if(/^wind/.test(word)){
    const wind=rows.map(list=>most(list,'wind_speed_10m') ?? 0);
    return head(wind[0]>wind[1],speed(wind[0])===speed(wind[1]))+'The wind reaches '+speed(wind[0])+' '+speedUnit()+' '+names[0]+' and '+speed(wind[1])+' '+names[1]+'.';
  }
  const good=rows.map(list=>list.filter(passes(read.profile,forecast)).length), hours=count=>count ? count===1 ? 'one hour' : count+' hours' : 'no hours';
  return head(/^worse/.test(word)===good[0]<good[1],good[0]===good[1])+upper(names[0])+' has '+hours(good[0])+' of '+weatherOf(read.profile)+', and '+names[1]+' has '+hours(good[1]).replace(/^no hours$/,'none')+'. '+highText;
}

function rainAnswer(read,context,forecast,windows){
  const {now}=context, kind=read.kind, snow=kind==='snow', storm=kind==='storm';
  const wet=snow ? snowy : storm ? stormy : rainy, what=snow ? 'snow' : storm ? 'thunderstorms' : 'rain', are=storm ? 'are' : 'is';
  const ahead=()=>runs(hourly(forecast,now,now+8*24*HOUR,now),wet).filter(run=>run.end>now);
  const nextText=(list=ahead())=>list.length ? 'The next '+(storm ? 'thunderstorms are' : what+' is')+' likely '+sayRuns([list[0]],now)+'.' : 'No '+what+' '+are+' expected in the coming days.';
  const rows=windows.flatMap(row=>row.rows), umbrella=/\b(?:umbrella|raincoat|boots)\b/.test(read.raw), dry=/\bdry\b/.test(read.raw);
  if(read.form==='day'){
    const days=(read.scope.days || read.scope.week ? windows : Array.from({length:7},(_,i)=>{const day=assistantAddCalendarDays(assistantDayBase(now),i);return {day,rows:hourly(forecast,Math.max(now,day),assistantAddCalendarDays(day,1),now)};})).filter(row=>row.rows.length);
    if(/\b(?:driest|drier|dry)\b/.test(read.raw)){
      const best=days.reduce((a,b)=>most(b.rows,'precipitation_probability')<most(a.rows,'precipitation_probability') ? b : a);
      return upper(sayDay(best.day,now))+' looks driest, with at most a '+percent(most(best.rows,'precipitation_probability') ?? 0)+' chance of rain.';
    }
    const hit=days.filter(row=>row.rows.some(wet));
    return hit.length ? upper(what)+' '+are+' likely '+sayList(hit.map(row=>sayDay(row.day,now)))+'.' : nextText([]);
  }
  if(read.form==='stop'){
    const next=hourly(forecast,now,now+48*HOUR,now), current=next[0];
    const on=snow ? snowy : storm ? stormy : row=>falls(row) || rainy(row);
    if(!current || !on(current))return 'It shouldn’t be '+(snow ? 'snowing' : storm ? 'storming' : 'raining')+' now. '+nextText();
    const end=next.find(row=>!on(row));
    return end ? 'It should stop around '+endClock(end.hour,now,now)+'.' : 'It may go on for the next two days.';
  }
  if(dry && read.form==='when'){
    const calm=runs((read.scope.said ? rows : hourly(forecast,now,now+48*HOUR,now)).filter(row=>read.scope.hours || awake(row)),row=>!rainy(row));
    return calm.length ? 'It should be dry '+sayRuns(calm,now,{max:2})+'.' : 'I see no dry hours then.';
  }
  if(read.form==='when'){
    const found=read.scope.said || read.item ? runs(rows,wet).filter(run=>run.end>now) : ahead();
    const told=/\bnext\b/.test(read.raw) ? found.slice(0,1) : found.slice(0,read.scope.said ? 9 : 2);
    if(found.length)return upper(what)+' '+are+' likely '+sayRuns(told,now)+(snow || storm ? '' : ', up to '+percent(Math.max(...told.map(run=>most(hourly(forecast,run.start,run.end,now),'precipitation_probability')))))+'.';
    const peak=most(rows,'precipitation_probability');
    return read.scope.said ? 'No '+what+' '+are+' expected '+sayList(windows.map(row=>row.label))+(!snow && !storm && peak>=20 ? '. The chance is at most '+percent(peak) : '')+'.' : nextText([]);
  }
  const label=windows.length>2 ? 'this week' : sayList(windows.map(row=>row.label)), found=runs(rows,wet), short=windows[0].short;
  if(snow || storm){
    if(!found.length)return 'No '+what+' '+are+' expected '+label+'.'+(read.scope.said || read.item || !ahead().length ? '' : ' '+nextText());
    const depth=snow ? values(rows,'snowfall').reduce((sum,value)=>sum+value,0) : 0, amount=Math.round(weatherSnowConverted(depth)*10)/10;
    return (read.form==='is' ? 'Yes, '+what : upper(what))+' '+are+' likely '+(short ? label : sayRuns(found,now))+(amount ? ', about '+amount+' '+(weatherUsesInches(sortSettings) ? amount===1 ? 'inch' : 'inches' : 'centimeters') : '')+'.';
  }
  const peak=most(rows,'precipitation_probability');
  if(peak==null)return null;
  const cold=rows.some(snowy) && !rows.some(row=>num(row.precipitation)>0 && !snowy(row)) ? 'snow' : 'rain';
  const level=peak>=50 ? 2 : peak>=30 ? 1 : 0, top=rows.reduce((a,b)=>num(b.precipitation_probability)>num(a.precipitation_probability) ? b : a), own=rows.filter(row=>assistantDayBase(row.hour)===assistantDayBase(top.hour)), flat=own.filter(row=>num(row.precipitation_probability)>peak-10).length>own.length/2;
  const also=cold==='rain' && !umbrella && runs(rows,snowy);
  const head=umbrella ? ['No need. ','Maybe, to be safe. ','Yes, take one. '][level] : dry ? ['Yes. ','Maybe not. ','Probably not. '][level]
    : read.form==='what' ? '' : windows[0].now && falls(rows[0]) ? 'Yes. ' : peak<=5 ? 'No. ' : ['Probably not. ','Maybe. ','Yes, probably. '][level];
  const body=(short ? peak<=5 ? upper(cold)+' is unlikely '+label+'.' : 'The chance of '+cold+' '+label+' is '+percent(peak)+'.'
    : found.length && level ? upper(cold)+' is likely '+sayRuns(found,now)+', up to '+percent(peak)+'.'
      : (peak<=5 ? upper(cold)+' is unlikely '+label : 'The chance of '+cold+' '+label+' is up to '+percent(peak)+(flat ? windows.length>1 ? ' '+sayDay(top.hour,now) : '' : ', '+(windows.length>1 ? sayDay(top.hour,now)+' ' : '')+'around '+clock(top.hour)))+'.')+(also?.length ? ' Snow is likely '+sayRuns(also,now)+'.' : '');
  const later=windows[0].now && !level && !falls(rows[0]) && runs(hourly(forecast,now,assistantAddCalendarDays(assistantDayBase(now),1),now),rainy)[0];
  return head+body+(later ? ' Rain is likely later, '+fromTo(later,now)+'.' : '');
}

function heatAnswer(read,context,forecast,windows){
  const {now}=context;
  if(read.form==='day' || windows.length>2){
    const days=(windows.length>1 ? windows : Array.from({length:7},(_,i)=>{const day=assistantAddCalendarDays(assistantDayBase(now),i);return {day,rows:hourly(forecast,day,assistantAddCalendarDays(day,1),now)};})).filter(row=>row.rows.length>6).map(row=>({...row,high:most(row.rows,'temperature_2m'),low:least(row.rows,'temperature_2m')}));
    if(!days.length)return null;
    if(read.form==='day'){
      const cold=/\b(?:cold|cool)/.test(read.raw), best=days.reduce((a,b)=>(cold ? b.high<a.high : b.high>a.high) ? b : a);
      return upper(sayDay(best.day,now))+' looks '+(cold ? 'coldest' : 'warmest')+', with a high of '+degrees(best.high)+' degrees and a low of '+degrees(best.low)+'.';
    }
    return 'Highs: '+sayList(days.map(row=>degrees(row.high)+' degrees '+sayDay(row.day,now))).replaceAll(' degrees','').replace(/(\d)(?= )/,'$1 degrees')+'.';
  }
  const hotter=/\b(?:hot|warm)/.test(read.raw), cold=/\b(?:cold|chilly|cool)/.test(read.raw), freeze=/\bfreez/.test(read.raw);
  if(windows.length===1 && windows[0].rows.length>1 && /\b(?:warmest|hottest|coldest|coolest)\b/.test(read.raw) && (read.form==='when' || /\b(?:part|time|hour)\b/.test(read.raw))){
    const [row]=windows, feel=one=>num(one.apparent_temperature) ?? num(one.temperature_2m), low=/\b(?:cold|cool)est\b/.test(read.raw), top=row.rows.filter(one=>feel(one)!=null).reduce((a,b)=>(low ? feel(b)<feel(a) : feel(b)>feel(a)) ? b : a);
    return upper(row.label)+' it’s '+(low ? 'coldest' : 'warmest')+' around '+clock(top.hour)+', when it feels like '+degrees(feel(top))+' degrees.';
  }
  if(read.form==='when' && (hotter || cold || freeze)){
    const test=row=>{const feels=num(row.apparent_temperature) ?? num(row.temperature_2m);return freeze ? num(row.temperature_2m)<=0 : hotter ? feels>=(/\bhot/.test(read.raw) ? 29 : 18) : feels<=8;};
    const source=read.scope.said ? windows.flatMap(row=>row.rows) : hourly(forecast,now,now+8*24*HOUR,now).filter(awake), found=runs(source,test).filter(run=>run.end>now), word=freeze ? 'freezing' : read.raw.match(/\b(?:hot|warm|cold|chilly|cool)/)[0];
    return found.length ? 'It should be '+word+' '+sayRuns(found,now,{max:2})+'. '+sayFacts(hourly(forecast,found[0].start,found[0].end,now)) : 'I don’t see it getting '+word+(read.scope.said ? ' then' : ' in the coming days')+'. '+sayFacts(windows[0].rows);
  }
  return windows.map(row=>{
    const low=least(row.rows,'temperature_2m'), high=most(row.rows,'temperature_2m'), feelLow=least(row.rows,'apparent_temperature') ?? low, feelHigh=most(row.rows,'apparent_temperature') ?? high;
    if(low==null)return 'I have no forecast '+(row.now ? 'for now' : 'for '+row.label)+'.';
    const real=degrees(low)!==degrees(feelLow) || degrees(high)!==degrees(feelHigh);
    const yes=read.form!=='is' ? '' : freeze ? low<=0 ? 'Yes. ' : 'No. ' : hotter ? feelHigh>=(/\bhot/.test(read.raw) ? 29 : 18) ? 'Yes. ' : 'Not really. ' : cold ? feelLow<=8 ? 'Yes. ' : feelLow<=14 ? 'A bit. ' : 'Not really. ' : '';
    if(/\bhighs?\b/.test(read.raw) && !/\blows?\b/.test(read.raw))return 'The high '+row.label+' is '+degrees(high)+' degrees.';
    if(/\blows?\b/.test(read.raw) && !/\bhighs?\b/.test(read.raw))return 'The low '+row.label+' is '+degrees(low)+' degrees.';
    return yes+(row.now ? 'It’s ' : upper(row.label)+(row.short ? ' it’s ' : ' it’s between '))+(row.short ? spread(low,high) : spread(low,high).replace(' to ',' and '))+(real ? ', and it feels like '+spread(feelLow,feelHigh) : '')+'.';
  }).join(' ').replace(/between (-?\d+ degrees)/g,'$1');
}

function wearAnswer(read,rows,label){
  const day=rows.filter(awake).length ? rows.filter(awake) : rows;
  const low=least(day,'apparent_temperature') ?? least(day,'temperature_2m'), high=most(day,'apparent_temperature') ?? most(day,'temperature_2m');
  if(low==null)return null;
  const ask=read.raw.match(/\b(?:jacket|coat|sweater|jumper|hoodie|gloves|scarf|layers|shorts|t-?shirt|boots)\b/)?.[0];
  const coat=low<5 ? 'a warm coat' : low<12 ? 'a jacket' : low<17 ? 'a light layer' : '';
  const head=/shorts|shirt/.test(ask || '') ? high>=22 ? 'Yes. ' : 'Better not. ' : /gloves|scarf/.test(ask || '') ? low<3 ? 'Yes. ' : 'Not needed. '
    : /boots/.test(ask || '') ? rows.some(snowy) || most(rows,'precipitation_probability')>=50 ? 'Yes. ' : 'Not needed. '
      : ask ? low<12 ? 'Yes. ' : low<17 ? 'A light one. ' : 'Not needed. ' : coat ? upper(coat)+'. ' : 'Something light. ';
  const chance=most(day,'precipitation_probability'), uv=most(day,'uv_index');
  return head+'It feels like '+spread(low,high)+' '+label+'.'+(chance>=40 ? ' Take an umbrella: the chance of rain is '+percent(chance)+'.' : '')+(uv>=6 ? ' The sun is strong, so wear sunscreen.' : '');
}

function otherAnswer(read,context,forecast,windows){
  const {now}=context;
  return windows.slice(0,3).map(row=>{
    const {rows,label}=row;
    if(read.kind==='wear')return wearAnswer(read,rows,label);
    if(read.kind==='wind'){
      const wind=most(rows,'wind_speed_10m'), gusts=most(rows,'wind_gusts_10m');
      if(wind==null)return null;
      return (read.form==='is' ? wind>=30 || gusts>=50 ? 'Yes. ' : wind>=20 || gusts>=35 ? 'A bit. ' : 'Not really. ' : '')+'The wind '+label+(row.short ? ' is ' : ' reaches ')+speed(wind)+' '+speedUnit()+(gusts>wind+8 ? ', with gusts of '+speed(gusts) : '')+'.';
    }
    if(read.kind==='uv'){
      const peak=most(rows,'uv_index');
      if(peak==null)return null;
      const strong=runs(rows,one=>num(one.uv_index)>=3), need=/sunscreen|sun screen|sunblock|sunburn|sunglasses/.test(read.raw) || read.form==='is';
      return (need ? strong.length ? 'Yes. ' : 'No need. ' : '')+'The UV '+(row.short ? 'is ' : label+' is at most ')+Math.round(peak)+(strong.length && !row.short ? ', and it is strong '+sayRuns(strong,now,{day:false}) : '')+'.';
    }
    if(read.kind==='air'){
      const us=most(rows,'us_aqi'), eu=most(rows,'european_aqi');
      if(us==null && eu==null)return 'Tings only checks the air quality when one of your weather profiles uses it.';
      const good=us!=null ? us<=50 ? 'Good' : us<=100 ? 'Moderate' : 'Unhealthy' : eu<=20 ? 'Good' : eu<=40 ? 'Fair' : eu<=60 ? 'Moderate' : 'Poor';
      return good+'. The air quality index '+label+(row.short ? ' is ' : ' goes up to ')+Math.round(us ?? eu)+'.';
    }
    if(read.kind==='sunny'){
      if(read.form==='when' && !read.scope.said && /\bsun/.test(read.raw)){
        const found=runs(hourly(forecast,now,now+8*24*HOUR,now),one=>one.is_day!==0 && num(one.weather_code)!=null && num(one.weather_code)<2).filter(run=>run.end>now);
        return found.length ? 'It should be sunny '+sayRuns(found,now,{max:2})+'.' : 'I see no clear sunshine in the coming days.';
      }
      if(/\bfog/.test(read.raw)){const fog=runs(rows,one=>[45,48].includes(num(one.weather_code)));return fog.length ? 'Yes, fog is likely '+sayRuns(fog,now)+'.' : 'No fog is expected '+label+'.';}
      const light=rows.filter(one=>one.is_day!==0 && num(one.weather_code)!=null), code=one=>num(one.weather_code);
      if(!light.length)return 'It’s dark '+label+', and the sky is '+conditionOf(rows)+'.';
      const clouds=/\b(?:cloud|overcast)/.test(read.raw), part=test=>light.filter(test).length/light.length, clear=part(one=>code(one)<2), mixed=part(one=>code(one)===2);
      const yes=clouds ? clear+mixed<.4 : clear>=.6, half=!yes && (clouds ? mixed>=.4 : clear+mixed>=.4);
      const spans=clear ? runs(light,one=>code(one)<2) : runs(light,one=>code(one)===2);
      return (read.form==='when' ? '' : yes ? 'Yes. ' : half ? 'Partly. ' : 'No. ')+(spans.length ? 'It should be '+(clear ? 'sunny ' : 'partly cloudy ')+(row.short ? label : sayRuns(spans,now)) : upper(label)+(row.now ? ' it’s ' : ' looks ')+conditionOf(light))+'.';
    }
    return null;
  }).filter(Boolean).join(' ') || null;
}

function allAnswer(read,context,forecast,windows){
  const {now}=context, sky=settingsOf(context);
  if(windows.length>2)return windows.filter(row=>row.rows.length>3).map(row=>upper(sayDay(row.day,now))+': '+(read.scope.hours ? '' : conditionOf(row.rows.filter(awake))+', ')+degrees(least(row.rows,'temperature_2m'))+' to '+degrees(most(row.rows,'temperature_2m'))+(most(row.rows,'precipitation_probability')>=WET ? ', '+percent(most(row.rows,'precipitation_probability'))+' chance of '+wetWord(row.rows) : '')+'.').join('\n');
  return windows.map(row=>{
    const whole=row.day!=null && !row.short && !read.scope.hours && (!read.place || forecast===sky._weatherContext), found=whole && weatherDisplayDaySummary(row.day,sky);
    if(!row.rows.length && !found)return null;
    const low=found?.low ?? least(row.rows,'temperature_2m'), high=found?.high ?? most(row.rows,'temperature_2m'), chance=row.rows.length ? most(row.rows,'precipitation_probability') : found.precipitationChance;
    const condition=found?.condition?.label && found.condition.label!=='forecast' ? found.condition.label : conditionOf(row.rows), wet=runs(row.rows,rainy);
    const feels=[least(row.rows,'apparent_temperature'),most(row.rows,'apparent_temperature')], what=wetWord(row.rows), white=runs(row.rows,snowy);
    const today=whole && row.day===assistantDayBase(now) && hourly(forecast,now,now+1,now)[0];
    return (today && num(today.temperature_2m)!=null ? 'It’s '+degrees(today.temperature_2m)+' degrees now'+(conditionOf([today]) ? ' and '+conditionOf([today]) : '')+'. ' : '')
      +(row.now ? 'It’s ' : upper(row.label)+': ')+[condition,whole ? 'a high of '+degrees(high)+' degrees and a low of '+degrees(low) : low!=null ? spread(low,high) : ''].filter(Boolean).join(', ')
      +(!whole && feels[0]!=null && (Math.abs(feels[0]-low)>=2 || Math.abs(feels[1]-high)>=2) ? ', and it feels like '+spread(...feels) : '')+'.'
      +(chance==null ? '' : wet.length && !row.short ? ' Rain is likely '+sayRuns(wet,now,{day:false})+', up to '+percent(chance)+'.' : white.length && !row.short ? ' Snow is likely '+sayRuns(white,now,{day:false})+'.' : ' '+sayChance(chance,what));
  }).filter(Boolean).join(' ') || null;
}

// Which items wait for the right weather.
function usersAnswer(read,context){
  const sky=settingsOf(context), {now}=context;
  const rows=speakable(context.data).filter(row=>!(row.type==='task' && !isEventItem(row.habit) && isTaskDone(row.habit))).map(row=>({row,profile:effectiveWeatherGuidance(row.habit,habitResolvedLocationIds(row.habit,sky.locations)[0] || null,sky)?.profile}))
    .filter(({row,profile})=>profile?.rules.some(weatherRuleActive) && (!read.profile || profile.id===read.profile.id) && (!isEventItem(row.habit) || !row.habit.appointment || appointmentHasFuture(row.habit,now)));
  const names=[...new Set(rows.map(({row})=>row.name))];
  const what=read.profile ? weatherOf(read.profile) : 'a weather profile';
  if(!names.length)return 'No item uses '+what+'.';
  return sayList(names.slice(0,8).concat(names.length>8 ? [(names.length-8)+' more'] : []))+(names.length===1 ? ' uses ' : ' use ')+what+'.';
}
const appointmentHasFuture=(h,now)=>h.appointment.repeat!=='once' || h.appointment.startDate>=dateKey(now);

const limitsText=profile=>sayList(profile.rules.filter(weatherRuleActive).map(rule=>(RULE[rule.metric]+' ').trimStart()+limitsOf(rule)));
const meaning=profile=>profile.name+' means '+limitsText(profile)+'.';

export function answerSky(read,context){
  const {now}=context, settings=context.settings, miss=say=>({say,missed:true});
  if(read.ask==='profiles'){
    const all=normalizeWeatherProfiles(settings.weatherProfiles);
    return {say:all.length ? (all.length===1 ? 'You have one weather profile. ' : 'You have '+all.length+' weather profiles. ')+all.slice(0,4).map(profile=>profile.rules.some(weatherRuleActive) ? meaning(profile) : profile.name+' has no limits yet.').join(' ') : 'You have no weather profiles yet. You can add one in the weather settings.'};
  }
  if(read.ask==='meaning')return {say:meaning(read.profile)};
  if(read.ask==='guide'){
    const sky=settingsOf(context), {item}=read, guide=effectiveWeatherGuidance(item.habit,habitResolvedLocationIds(item.habit,sky.locations)[0] || null,sky);
    return {say:guide?.profile?.rules.some(weatherRuleActive) ? item.name+(guide.source==='location' ? ' follows its place, '+guide.profile.name : ' uses '+guide.profile.name)+': '+limitsText(guide.profile)+'.' : item.name+' has no weather rules. It can be planned in any weather.',hid:item.hid};
  }
  if(read.ask==='users')return {say:usersAnswer(read,context)};
  if(read.ask==='humid')return miss('Tings has no humidity. It knows rain, temperature, wind, UV, and what it feels like.');
  if(read.ask==='past')return miss('I only know the weather from now on.');
  if(read.ask==='unread')return miss('I’m not sure what you mean by “'+read.words+'”. I know the weather at home and at your saved places, today and in the coming days.');
  const {scope}=read, sky=settingsOf(context), home=weatherHomeCoords(sky);
  if(scope.odd || scope.nextWeek)return miss('I know the weather for about a week. Ask about today or a day in the next six days.');
  if(!home && !(read.place && sky._weatherContext?.places?.[read.place.id]))return read.best && read.item ? {say:bestFor(read,context,null),hid:read.item.hid} : {say:'I need your home city for the weather. You can set it in the weather settings.'};
  const root=sky._weatherContext;
  const windows=windowsOf(read,context);
  if(windows.none && !(read.best && read.item))return {say:windows.none,hid:read.item?.hid};
  const placeId=read.place?.id || windows[0]?.placeId, forecast=placeId && weatherContextForLocation(placeId,sky) || (read.place ? null : root);
  if(read.place && !forecast)return miss('I have no forecast for '+read.place.name+'. I only know the weather at home.');
  if(!forecast?.samples?.length){
    // A day's saved summary is still better than nothing while the phone is offline.
    const saved=read.kind==='all' && windows.map(row=>row.day!=null && !scope.hours && weatherDisplayDaySummary(row.day,sky)).filter(Boolean);
    if(saved?.length)return {say:saved.map(day=>upper(sayDay(day.dayBase,now))+': '+day.condition.label+', a high of '+degrees(day.high)+' degrees and a low of '+degrees(day.low)+'.').join(' ')+' That is from an older forecast.'};
    return miss('I have no fresh forecast right now. Open Tings with a connection, then ask again.');
  }
  const lastHour=forecast.samples.at(-1).ts, hid=read.item?.hid;
  // It is on no day yet, so its own weather decides what would be a good one.
  if(windows.none)return {say:bestFor(read,context,forecast),hid};
  if(windows.every(row=>row.past))return miss('That time has passed. Ask about later today or another day.');
  if(windows[0].from>lastHour+HOUR)return miss('My forecast only reaches '+sayDay(lastHour,now)+'.');
  const guide=read.item && effectiveWeatherGuidance(read.item.habit,windows[0].placeId || null,sky);
  read.profile=read.named || read.kind==='fit' && guide?.profile || niceProfile(settings);
  if(read.best && read.item && read.form!=='is')return {say:bestFor(read,context,forecast),hid};
  const filled=hoursIn(windows.filter(row=>!row.past),forecast,now);
  if(read.free){
    // Only the weather's own rules decide here: rain asks for dry hours.
    if(read.kind==='rain')read.profile={id:null,name:'dry',rules:[normalizeWeatherRule({metric:'precipitation_probability',max:30,hard:true})]};
    const open=openAnswer(read,context,forecast);
    return {say:read.profile.name==='dry' ? open.say.replaceAll('nice weather','dry weather') : open.say};
  }
  const say=read.form==='before' ? beforeAnswer(read,context,forecast) : read.kind==='compare' ? compareAnswer(read,context,forecast) : read.kind==='fit' ? fitAnswer(read,context,forecast,filled)
    : ['rain','snow','storm'].includes(read.kind) ? rainAnswer(read,context,forecast,filled)
      : read.kind==='heat' ? heatAnswer(read,context,forecast,filled)
        : read.kind==='all' ? allAnswer(read,context,forecast,filled) : otherAnswer(read,context,forecast,filled);
  return say ? {say:say.replace(/[^\S\n]+/g,' ').trim(),hid} : miss('I have no forecast for that time.');
}

// -------------------------------------------------------- the sun and prayers

const SUN=[
  ['sunrise',/\b(?:sun ?rise|sunup|(?:the )?sun (?:rises?|comes? up|come up|be up)|(?:get|be) light|light (?:out|outside)|dawn breaks?)\b/],
  ['sunset',/\b(?:sun ?set|sundown|(?:the )?sun (?:sets?|goes? down|go down)|(?:get|be|gets?|getting) dark|dark(?: out| outside)?|daylight)\b/],
  ['fajr',/\b(?:fajr|fajar|fajir|subuh)\b/],['dhuhr',/\b(?:dhuhr|zuhr|duhr|thuhr|zohar|dhuhur|zuhur|dhohr)\b/],['asr',/\b(?:asr|asar)\b/],
  ['maghrib',/\b(?:maghrib|magrib|maghreb|mughrib)\b/],['isha',/\b(?:isha|ishaa|esha)\b/]];
const PRAYERS=['fajr','dhuhr','asr','maghrib','isha'];
const SAID={sunrise:'Sunrise',sunset:'Sunset',fajr:'Fajr',dhuhr:'Dhuhr',asr:'Asr',maghrib:'Maghrib',isha:'Isha'};
const PRAYER_LIST=/\b(?:pray next|next pray|next (?:prayer|salah|salat|namaz)|(?:prayer|salah|salat|namaz)(?: times?)?|prayers)\b/;
const SUN_WORDS=new Set(("when when's what what's whats is are will does do the a an time times at of for it its it's be get gets getting today's how long much until till before left is there there's next first pray prayer prayers salah salat namaz azan adhan sun rise rises set sets go goes come comes up down dark light daylight out outside begin begins start starts in and end ends still have i we my tell me show give us to today now").split(' '));

// "Can I walk before sunset": what is asked, without the limit.
const BY_SUN=/ before (?:it (?:gets|is|goes) dark|(?:the )?sun (?:sets|goes down)|dark|sunset|sundown|fajr|zuhr|dhuhr|asr|maghrib|magrib|isha)$/;
export function readSun(raw,world){
  const limit=raw.match(BY_SUN);
  if(limit && /^(?:can|could|should|is there|do i have|have i got|will|when|how (?:long|much))\b/.test(raw)){
    const words=readScope(raw.replace(limit[0],''),world.now).words.filter(word=>!GLUE.has(word) && word!=='enough'), target=targetOf(words,raw,world);
    if(target.item || target.activity || !words.length)return {ask:'sun',raw,scope:readScope('',world.now),named:SUN.filter(([,re])=>re.test(limit[0])).map(([key])=>key).slice(0,1),list:false,limit:true,...target};
  }
  const list=PRAYER_LIST.test(raw), named=SUN.filter(([,re])=>re.test(raw)).map(([key])=>key);
  if(!named.length && !list && !/\blight\b/.test(raw) || /\b(?:planned|scheduled|last|did|done|priority|topic|often|history|miss(?:ed)?|streak)\b/.test(raw))return null;
  const still=raw.match(/^(?:is it|will it be|is it going to be) (?:still |already )?(dark|light)(?: (?:out|outside))?(?: (?:already|yet|now|still|out|outside))*$/)?.[1];
  if(still)return {ask:'sun',raw,scope:readScope('',world.now),named,list:false,still};
  if(!/^(?:when(?:'s| is| are| will| does| do)\b|what(?:'s| is| are| time| times)?\b|how (?:long|much)\b|next\b|(?:today's |tomorrow's |show (?:me )?(?:the )?|the )?(?:prayer|salah|salat|namaz) times?\b|(?:sunset|sunrise|fajr|zuhr|dhuhr|asr|maghrib|isha)(?: (?:time|today|tomorrow|tonight))*$)/.test(raw))return null;
  const scope=readScope(raw,world.now), rest=scope.words.filter(word=>!SUN_WORDS.has(word.replace(/'s$/,'')) && !SUN.some(([,re])=>re.test(word)));
  if(rest.length)return null;
  return {ask:'sun',raw,scope,named,list,left:/^how (?:long|much)\b/.test(raw)};
}
export function answerSun(read,context){
  const {now,settings,data}=context, {scope}=read, miss=say=>({say,missed:true});
  const home=weatherHomeCoords(settings) || normalizeLocationRegistry(settings.locations).find(place=>locationMatchesTypeKey(place,'home') || /^home$/i.test(place.name));
  if(!home)return {say:'I need your home city for that. You can set it in the weather settings.'};
  if(scope.odd || scope.nextWeek || scope.week || scope.days?.length>2)return miss('Ask about one day, like tomorrow or Friday.');
  const timesOn=day=>{const times=prayerTimesFor({latitude:home.lat,longitude:home.lng},new Date(day),prayerParams(settings));return times && {sunrise:times.sunrise,sunset:times.maghrib,...Object.fromEntries(PRAYERS.map(key=>[key,times[key]]))};};
  const today=assistantDayBase(now), day=scope.days?.[0] ?? today, times=timesOn(day), at=key=>times[key]?.getTime?.();
  if(!times || !Number.isFinite(at('sunset')))return miss('I could not work out the times for that day.');
  if(read.limit){
    const {item}=read, key=read.named[0], ts=at(key), planned=item && plannedWith(item,context), left=(ts-now)/60000, need=item?.habit.durationMinutes || 30, asks=!/^(?:how|when)\b/.test(read.raw);
    const note=planned ? ' '+item.name+' is planned '+sayDay(planned.start,now)+' at '+clock(planned.start)+'.' : '';
    if(left<=0)return {say:(asks ? 'No. ' : '')+SAID[key]+' was at '+clock(ts)+' today.'+note,hid:item?.hid};
    return {say:(asks ? left>=need ? 'Yes. ' : 'Probably not. ' : '')+SAID[key]+' is at '+clock(ts)+', in '+sayLength(left)+'.'+note,hid:item?.hid};
  }
  if(read.still){
    const up=at('sunrise')<=now && at('sunset')>now, yes=(read.still==='light')===up;
    return {say:(yes ? 'Yes. ' : 'No. ')+(up ? 'Sunset is at '+clock(at('sunset')) : 'Sunrise is at '+clock(now<at('sunrise') ? at('sunrise') : timesOn(assistantAddCalendarDays(today,1)).sunrise.getTime()))+(up || now<at('sunrise') ? ' today.' : ' tomorrow.')};
  }
  if(read.list && !read.named.length){
    if(/\bnext\b|^how long\b/.test(read.raw)){
      const next=PRAYERS.map(key=>({key,at:at(key)})).find(row=>row.at>now) || {key:'fajr',at:timesOn(assistantAddCalendarDays(today,1)).fajr.getTime()};
      return {say:'The next prayer is '+SAID[next.key]+', '+sayDay(next.at,now)+' at '+clock(next.at)+', in '+sayLength((next.at-now)/60000)+'.'};
    }
    return {say:upper(sayDay(day,now))+': '+sayList(PRAYERS.map(key=>SAID[key]+' at '+clock(at(key))))+'.'};
  }
  const texts=read.named.map(key=>{
    let ts=at(key), on=day;
    // Today's has passed, so the next one is what is useful.
    const gone=!scope.days && ts<=now;
    if(gone && read.left){on=assistantAddCalendarDays(today,1);ts=timesOn(on)[key].getTime();}
    if(read.left)return SAID[key]+' is in '+sayLength((ts-now)/60000)+', at '+clock(ts)+(on===today ? '' : ' tomorrow')+'.';
    return SAID[key]+' '+(gone ? 'was' : 'is')+' at '+clock(ts)+' '+sayDay(on,now)+'.'+(gone ? ' Tomorrow it’s at '+clock(timesOn(assistantAddCalendarDays(today,1))[key].getTime())+'.' : '');
  });
  // Someone who keeps the prayer as an item also wants to know when it is planned.
  const item=read.named.length===1 && PRAYERS.includes(read.named[0]) && !read.left && speakable(data).find(row=>SUN.find(([key])=>key===read.named[0])[1].test(plainWords(row.name).join(' ')) && plainWords(row.name).length<3 && row.type!=='task');
  const planned=item && plannedWith(item,context), fits=planned && assistantDayBase(planned.start)===day && planned.start>now;
  return {say:texts.join(' ')+(fits ? ' In your plan it is at '+clock(planned.start)+'.' : ''),hid:fits ? item.hid : undefined};
}
