// Questions about the world around the plan: the weather, the sun, saved places
// and the way there. The page asks first whether a sentence is one of these, so
// "will it rain on Friday" is never read as a change to the item that is locked.
import {phrases, sayDay, spokenDay, tidy} from './words.js';
import {plainDays} from './scope.js';
import {answerSky, answerSun, namedProfile, readSky, readSun} from './sky.js';
import {answerPlaces, findPlace, readPlaces} from './places.js';

const plain=text=>plainDays(tidy(text).toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/[?!.,;]+(?=\s|$)/g,'').replace(/\s+/g,' ').trim())
  .replace(/^(?:(?:hey|ok|okay|so|and|well|um|uh|please|just|hey tings|tings) )+/,'').replace(/ (?:please|for me|thanks|thank you|do you think|you think)$/,'')
  .replace(/^(?:can|could|would|will) you (?:please )?(?:tell|show|check|find out|let|see|look up)(?: me)?(?: know)? /,'')
  .replace(/^(?:tell me|let me know|check|see|find out|look up|do you know|i want to know|i'd like to know|i wonder|i was wondering|show me|show|give me|what about|how about) (?=(?:if|whether|when|what|how|where|which|will|is|the (?:weather|forecast|temperature|directions|way))\b)/,'')
  .replace(/^(?:if|whether) (it|there|i|we|the .+?) (will|is|can|has|should|need|needs)\b/,'$2 $1').replace(/^(?:if|whether) it'll\b/,'will it').replace(/^(?:if|whether) it's\b/,'is it')
  // "Find me a good time for a run"
  .replace(/^(?:find|pick|suggest|give)(?: me| us)? (?=(?:a |the )?(?:good|best|nice|better|right|comfy|comfortable|nicest) (?:time|day|moment)\b)/,'when is ')
  .replace(/^((?:when|what time) .*)\bstops? (?:being|feeling) (?:so |this )?(cold|hot)\b/,(all,start,now)=>start+(now==='cold' ? 'be warm' : 'be cool'))
  // "What the weather is like", "when the supermarket closes"
  .replace(/^(what|how|when|where) (the .+?) (is|will be|are)\b/,'$1 $3 $2').replace(/^when (the .+?) (opens|closes)\b/,(all,name,verb)=>'when does '+name+' '+verb.slice(0,-1))
  .replace(/^(when|how) it (is|will be)\b/,'$1 $2 it').replace(/^the (?=weather|forecast)/,'').replace(/^is it gonna\b/,'is it going to').replace(/^(?:what is|what're|whats)\b/,"what's").replace(/^how is\b/,"how's");

// "How many days until Friday", "what day is March 20".
function readDate(raw,now){
  const day=`(?:${phrases.DAY}|the \\d{1,2}(?:st|nd|rd|th)(?: of \\w+)?)`, count=raw.match(new RegExp(`^how (?:many (?:days|weeks|sleeps)|long)(?: is it| are there| is there| left| do i have)* (?:until|till|til|to|before) (${day})$`));
  const date=!count && (raw.match(new RegExp(`^(?:what(?:'s| is| will)? |which )(?:the )?(?:date|day)(?: of the week)?(?: is| be| is it| will it be| falls)? (?:on |for )?(${day})(?: on| be)?$`)) || raw.match(new RegExp(`^(?:what|which) (?:date|day)(?: of the week)? (?:is|does) (${day})(?: (?:on|fall on|fall))?$`)));
  const said=(count || date)?.[1], at=said && !/^(?:today|tonight)$/.test(said) && spokenDay(said,now);
  return at && at>=assistantDayBase(now) ? {at,count:Boolean(count)} : null;
}
function sayDate({at,count},now){
  const full=new Date(at).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}), day=sayDay(at,now), upper=day.charAt(0).toUpperCase()+day.slice(1), days=Math.round((at-assistantDayBase(now))/86400000);
  if(count)return (days===1 ? 'One day' : days+' days')+' until '+full+'.';
  return upper===full ? 'That is '+full+'.' : upper+' is '+(/^\w+day$/.test(day) ? full.replace(/^\w+, /,'') : full)+'.';
}

// What only the open app can show or change: the phone's calendars, opening hours,
// weather profiles and units. Siri says so, instead of adding a task called "Gym closes".
const CAL='(?:phone |device |google |apple |outlook |icloud |shared )?calendars?';
const ONLY=[new RegExp(`^(?:sync|resync|refresh|update|connect|reconnect|share|import)(?: my| the| a| all)* ${CAL}(?: now| again)?$|^(?:which|what|how many) ${CAL}\\b.*\\b(?:have|connected|shared|synced|linked|there)$|^(?:is|are) my ${CAL} \\w+$|^when (?:did|was) my ${CAL} .*\\bsync\\w*$`),
  /^(?:use|switch to|change to|set .+ to)(?: the)? (?:celsius|fahrenheit|miles|kilomet(?:er|re)s|metric|dark mode|light mode)(?: units)?$/, /^open(?: the| my)? (?:weather|forecast|settings|calendar|places|map|weather \w+)$/,
  /^(?:set|change|update|add|remove|clear|delete)\b.*\b(?:opening |business )?hours (?:to|of|for|from|at)\b/];
function appOnly(raw,world){
  if(ONLY.some(re=>re.test(raw)))return true;
  const place=raw.match(/^(.+?) (?:is |are )?(?:now |always |also )?(?:open|opens|closes|closed|shuts|shut)\b(?: |$)/)?.[1];
  if(place && !ASKING.test(raw) && !/\b(?:before|until|when|if|while|after|that)\b/.test(place) && findPlace(place,world)?.place)return true;
  return !ASKING.test(raw) && /^(?:use|apply|add|put|set|only|just|remove|clear|do|plan)\b|\b(?:only|needs?|uses?) /.test(raw) && Boolean(namedProfile(raw,world.settings));
}
const ASKING=/^(?:what|when|how|is|are|does|do i|did|will|which|where|until|till|can|am|who|why|should|could|would|has|have|any|tell|list|remind)\b/;

// What the sentence asks, or null when it is about something else.
export function readAround(text,world){
  const raw=plain(text);
  if(!raw || raw.split(' ').length>24)return null;
  if(world.closed && appOnly(raw,world))return {by:'app'};
  const date=readDate(raw,world.now);
  if(date)return {by:'date',...date};
  // Two questions in one sentence would only get half an answer.
  const halves=raw.match(/^(.+?) and ((?:when|what|what's|how|where|will|is|do|should|can) .+)$/);
  if(halves && readAround(halves[1],world))return {by:'two'};
  const sun=readSun(raw,world);
  if(sun)return {by:'sun',...sun};
  const place=readPlaces(raw,world);
  if(place && !place.unknown)return {by:'places',...place,raw};
  const sky=readSky(raw,world);
  return sky ? {by:'sky',...sky} : place ? {by:'places',...place,raw} : null;
}
// {say, hid, map, missed}: `hid` is the item it was about, `map` a saved place.
export function answerAround(read,context,recent){
  if(read.by==='date')return {say:sayDate(read,context.now)};
  if(read.by==='app')return {say:'Siri can’t do that. Open Tings, tap the microphone, and say it there.'};
  if(read.by==='two')return {say:'One question at a time, please.',missed:true};
  return read.by==='sun' ? answerSun(read,context) : read.by==='places' ? answerPlaces(read,context,recent) : answerSky(read,context);
}
