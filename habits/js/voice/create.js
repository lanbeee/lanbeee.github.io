// Turn one spoken sentence into a new item without the optional model.
// A sentence this file does not understand returns null and nothing is saved.
import {dayLife, phrases, readWhen, splitLength, splitRepeat, splitWhen, twoDays, sayClock, sayLength, sayList, sayWhen, tidy, PARTS, REPEAT_HELP, UNREAD_REPEAT} from './words.js';

const POLITE=/^(?:(?:hey |okay |ok )?tings(?: planner)?,? )?(?:(?:can|could|would|will) you (?:please )?|please |i(?:'d| would) like (?:you )?to (?=add|create|make|schedule|put|start|set|remind|book)|i want (?:you )?to (?=add|create|make|schedule|put|start|set|remind|book)|i need (?:you )?to (?=add|create|schedule|remind))?/i;
const LIST='(?:(?:shopping|grocery|groceries) list|to[- ]?do(?:s| list)?|tasks?(?: list)?|list|reminders?(?: list)?|tings|planner)';
const NAMED='(?:called|named|titled|for|to|of|about|that says)';
const EVENT_NOUN=/\b(?:appointment|meeting|interview|class|lesson|party|birthday|wedding|flight|concert|conference|lunch|dinner|breakfast|brunch|game|match|call with|coffee with|reservation|checkup|check-up)\b/i;
// These sentences ask about or change something that already exists.
const NOT_NEW=/^(?:know|see|hear|ask|check my|edit|change|move|reschedule|rename|delete|remove|find out|talk about|finish editing)\b/i;

const LIMIT_REST='(?:(?:at most |no more than |max(?:imum)? )?(?:once|twice|\\w+)(?: times)? (?:a|per|each|every) (?:day|week|month))';
// "I have a meeting with Ana tomorrow at 2" tells of something new. It needs a day.
const SOMETIME='(?:today|tonight|tomorrow|(?:on|at|next|this|in) .+|(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b.*)';
const DOING={meeting:'Meet',seeing:'See',visiting:'Visit',calling:'Call',having:'',getting:'Get',hosting:'Host',attending:'',playing:'Play','going to':'Go to','picking up':'Pick up','flying to':'Fly to','driving to':'Drive to','travelling to':'Travel to','traveling to':'Travel to'};
const TOLD=new RegExp(`^(?:i|we)(?:'m|'re| am| are) (${Object.keys(DOING).join('|')}) (?:a |an |my |our )?(?!to )(.+ ${SOMETIME})$`,'i');
const RULES=[
  [new RegExp(`^(?:i|we)(?:'ve got| have got| have| got) (?:a |an |my |our )?(?!to |time\\b|any|nothing|no |been |free\\b|it\\b)(.+ ${SOMETIME})$`,'i'), 'told'],
  [new RegExp(`^there(?:'s| is| will be) (?:a |an )(.+ ${SOMETIME})$`,'i'), 'told'],
  [new RegExp(TOLD.source,'i'), 'told'],
  [/^wake me(?: up)? ((?:at|by|around|tomorrow|on) .+)$/i, 'task'],
  [new RegExp(`^(?:limit|cap|restrict|cut down(?: on)?|cut|reduce) (?:my |the )?(.+? to ${LIMIT_REST})$`,'i'), 'limit'],
  [/^((?:no more than|at most|max(?:imum)?(?: of)?) (?:once|twice|\w+(?: times)?) .+ (?:a|per|each|every) (?:day|week|month))$/i, 'limit'],
  [/^(?:add|create|make|start|set|new)(?: a| an)?(?: new)? limit(?: habit)?[:,]?(?: (?:called|named|for|on|of|to))? (.+)$/i, 'limit'],
  [/^(?:add|create|make|start|new)(?: a| an)?(?: new)? (?:stop|quit|avoid)(?:ping)? habit[:,]?(?: (?:called|named|for|of|to))? (.+)$/i, 'stop'],
  [/^remind (?:me|us) (?!(?:what|when|where|who|how|why|if|which)\b)(.+)$/i, 'task'],
  [/^(?:set up|arrange|organi[sz]e|plan) (?:a |an )((?:\w+ )?(?:call|chat|meeting|lunch|dinner|coffee|interview|appointment|date) (?:with|for|at|on|about)\b.+)$/i, 'event'],
  [/^(?:set|add|create|make)(?: me| up)? (?:a |an )?(?:new )?(?:reminder|alarm)(?: to| for| about)? (.+)$/i, 'task'],
  [/^(?:make|start|build|begin|create|track|add)(?: up)? (?:a |an )?(?:new )?(daily |weekly )?(?:habit|routine) (?:out )?(?:called|named|titled|for|to|of) (.+)$/i, 'habit'],
  [/^((?:start|begin|track) .+ (?:daily|weekly|every .+|(?:once|twice|\w+ times) a (?:day|week)))$/i, 'habit'],
  [/^(?:start|begin) (\w+ing\b.*)$/i, 'habit'],
  [/^(?:make|start|build|begin|create|track|add|new|set up) (?:a |an )?(?:new )?(daily |weekly )?(?:habit|routine)[:,]? (.+)$/i, 'habit'],
  [new RegExp(`^(?:schedule|book|block(?: off| out)?|put|add|plan) (.+?) (?:on|in|to|into) (?:my |the |our )?(?:calendar|diary)\\b(.*)$`,'i'), 'event'],
  [new RegExp(`^(?:add|create|make|schedule|set up|book|plan|new)(?: me)? (?:a |an )?(?:new )?(?:event|calendar event)[:,]?(?: ${NAMED})? (.+)$`,'i'), 'event'],
  [/^(?:add|create|make|schedule|set up|book|new) (?:a |an )?(?:new )?((?:appointment|meeting)(?: (?:with|about|at|for|on)\b.+| .+)?)$/i, 'event'],
  [new RegExp(`^(?:add|create|make|new|capture|set)(?: me)? (?:a |an |another )?(?:new )?(?:task|to[- ]?do|chore|errand|deadline)[:,]?(?: ${NAMED})? (.+)$`,'i'), 'task'],
  [new RegExp(`^(?:add|put) (.+?) (?:to|on|onto|in|into) (?:my |the |our )?${LIST}\\b(.*)$`,'i'), 'task'],
  [/^(book (?:a |an |the |my )?(?:table|flights?|hotel|room|tickets?|train|car|taxi|cab|trip|holiday|vacation|restaurant)\b.*)$/i, 'any'],
  [/^(?:schedule|book|block(?: off| out)?) (?:a |an )?(.+)$/i, 'event'],
  [/^(?:i (?:really )?(?:need|have|want|ought|gotta|got)(?: got)? to|i've got to|i gotta|i must|i should|i can't forget to|don't forget to|don't let me forget to|make sure i|help me remember to|remember to|note to self,?(?: to)?) (.+)$/i, 'task'],
  [/^(?:add|create|new|capture|jot down|write down|note down) (?:a |an |another )?(.+)$/i, 'any'],
];
const NAMELESS=/^(?:add|create|make|new|start|schedule|capture|set)(?: up| me)? (?:a |an )?(?:new )?(daily |weekly )?(task|to[- ]?do|reminder|habit|event|appointment|meeting|note)$/i;

// "Add an urgent work task" says the priority and the topic before the name.
const RANKS={urgent:0,critical:0,'top priority':0,important:1,'high priority':1,'medium priority':2,'normal priority':2,'low priority':4,unimportant:4,'someday':5};
const escaped=text=>text.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const either=names=>names.sort((a,b)=>b.length-a.length).map(escaped).join('|');
const topicNames=()=>(sortSettings?.topics || []).map(topic=>typeof topic==='string' ? topic : topic?.name).filter(Boolean);
const placeRows=()=>(sortSettings?.locations || []).filter(place=>place?.id && place.name);
function qualities(body){
  const found={topics:[]}, topics=topicNames(), rank=either(Object.keys(RANKS));
  const note=word=>{
    const q=word.toLowerCase();
    if(q in RANKS)found.priority=RANKS[q];
    else found.topics.push(topics.find(topic=>topic.toLowerCase()===q));
  };
  let rest=body;
  const lead=rest.match(new RegExp(`^(add|create|make|new|set|capture)( me)?( an?| another)?( new)? ((?:(?:${[rank,either(topics)].filter(Boolean).join('|')}),? (?:and )?)+)(?=(?:task|to[- ]?do|habit|event|reminder|chore|errand|item|appointment|meeting)\\b)`,'i'));
  if(lead){
    lead[5].trim().match(new RegExp(`${[rank,either(topics)].filter(Boolean).join('|')}`,'gi')).forEach(note);
    rest=[lead[1],lead[2],lead[3] && ' a',lead[4],' '].filter(Boolean).join('')+rest.slice(lead[0].length);
  }
  for(let turn=0;turn<3;turn++){
    const tail=rest.match(new RegExp(`^(.+?\\S),? (?:(?:(?:with|as|and|at)(?: an?)? )?(${either(Object.keys(RANKS).filter(name=>/priority/.test(name)))}|(?<=(?:as|and) )(?:urgent|critical|important))${topics.length ? `|(?:tagged|under|in(?: the)?|with the|to the)(?: topic| tag)? (${either(topics)}) (?:topic|tag|label)|(?:tagged|under)(?: the)? (${either(topics)})` : ''})$`,'i'));
    if(!tail)break;
    [tail[2],tail[3],tail[4]].filter(Boolean).forEach(note);
    rest=tail[1];
  }
  return {...found,body:rest};
}
// "Buy lightbulbs at the supermarket" with a saved Supermarket.
function placed(name){
  const places=placeRows(), hit=places.length && name.match(new RegExp(`^(.+\\S) (?:at|in|from) (?:the |my |our )?(${either(places.map(place=>place.name))})$`,'i'));
  return hit ? {name:hit[1],place:places.find(place=>place.name.toLowerCase()===hit[2].toLowerCase())} : null;
}

// "Call mom starting next month" leaves "starting" behind once the date is out,
// and "call mom last Friday" leaves "last". The date then means something else.
const LOOSE=/(?:^|\s)((?:(?:but|and|or|only|just|not|even) )*(?:starting|beginning|from|until|till|since|except(?: for)?|excluding|without|unless|instead of|rather than|not|but|and|or|if|when|whenever|while|after|before|between|by|every|each|during|than|last|early|late|mid|past|previous|within|as of|any|some|most|my|our|your|the|an?|through|about|of|with|(?:it|that|this) to|from .+ to|for|at|days?|weeks?|months?))$/i;
export const looseEnd=(text,title)=>{
  const end=title.match(LOOSE)?.[1];
  return end && !tidy(text).toLowerCase().endsWith(title.toLowerCase()) ? tidy(text).slice(tidy(text).toLowerCase().lastIndexOf(end.toLowerCase())) : null;
};
// "And tomorrow", "at 3 or 4" and "at 25" are times that were not read.
const UNREAD_TIME=new RegExp(`(?:^|\\s)((?:and|or|at|around|by|after|before|until|till|from) (?:${phrases.DAY}|${phrases.CLOCK_ANY}|\\d+)(?: (?:or|and|to) .+)?)$`,'i');
const LOOSE_START=/^((?:except|but|unless|and|or|not|until|till|from|since|if|when|instead)\b.*)$/i;
// A name that is clearly something to do or to attend. Anything else said without
// "add" is offered, not added: "gimme the lowdown on tomorrow" is no task.
const CHORE=/^(?:buy|pick|order|call|phone|ring|email|text|message|pay|book|clean|wash|fix|repair|return|send|print|visit|cook|bake|renew|sign|submit|write|get|take|go|do|meet|drop|collect|water|feed|finish|prepare|study|practi[cs]e|read|watch|check|replace|pack|wrap|clear|empty|mow|vacuum|iron|charge|cancel|file|apply|register|schedule|arrange|organi[sz]e|sort|review|update|learn|exercise|work|train|stretch|meditate|pray|journal|sleep|rest|walk|run|swim|cycle)\b/i;
export const clearlyNew=name=>(CHORE.test(name) || EVENT_NOUN.test(name)) && !/^\w+ (?:me|us)\b/i.test(name);
// "Set an alarm for 7" and "remind me again later" do not say what it is for.
const NO_NAME=new RegExp(`^(?:(?:again|later|soon|now|then|too|also|instead|sometime|\\d+|${phrases.CLOCK_ANY})\\s?)+$`,'i');
const unclear=part=>({error:'I’m not sure what you mean by “'+part+'”, so nothing was added. Please say it another way.',unclear:true});

export const soundsNew=text=>{
  const body=qualities(tidy(text).replace(POLITE,'')).body;
  if(NAMELESS.test(body) || /^remind (?:me|us)$/i.test(body))return true;
  const rule=RULES.find(([re])=>re.test(body));
  return !!rule && !(/^(?:i|make sure|help me|schedule|book|block)\b/i.test(body) && NOT_NEW.test(body.match(rule[0]).slice(1).filter(Boolean).pop() || '')) && !/^add (?:\d|an? (?:hour|half|minute|note|topic|location|place|link|deadline|due)|(?:one|two|five|ten|fifteen|twenty|thirty)\b.*\b(?:minutes?|hours?) to )/i.test(body);
};
const title=text=>{
  const s=text.replace(/^(?:to|that|about|called|named|the(?: task| event)?|start|begin|track) (?=\S)/i,'').replace(/^["']|["']$/g,'').replace(/[ ,:-]+$/,'').trim();
  return s.charAt(0).toUpperCase()+s.slice(1);
};

// Pull days, times, lengths and repeats off a title. `anywhere` also reads them
// from the start or middle, which is only safe in a whole sentence.
const COMMA_LENGTH=new RegExp(`, (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour)$`,'i');
// "Read 20 minutes a day" and "choir Thursdays at 7" repeat without saying "every".
const EACH_TIME=new RegExp(`,? (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour) (?:a|an|per|each|every) (day|night|morning|evening|afternoon)\\b`,'i');
const DAILY_TIME=new RegExp(`,? (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour) daily$`,'i');
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
// "Every day except Sunday" is every other day of the week.
const BUT=/ (?:every ?day|daily),? (?:except|but not|but|not)(?: for| on)? ((?:mon|tues|wednes|thurs|fri|satur|sun)days?(?:(?:,| and|, and) (?:mon|tues|wednes|thurs|fri|satur|sun)days?)*|(?:the )?weekends?)\b/i;
const without=(all,days)=>/weekend/i.test(days) ? ' every weekday' : ' every '+WEEK.filter(day=>!days.toLowerCase().includes(day)).join(' and ');
const PLURAL_DAYS=/(?<!\b(?:on|every|each|and|or|except|not)|,) ((?:mon|tues|wednes|thurs|fri|satur|sun)days(?:(?:,| and|, and) (?:mon|tues|wednes|thurs|fri|satur|sun)days)*)\b/i;
// "On Friday remind me to call Ana" and "tomorrow I need to call Ana".
export function timeLast(text,now){
  const hit=tidy(text).match(/^(.+?),? (remind (?:me|us) to|(?:i|we) (?:need|have|want|ought) to|(?:i|we)(?:'ve got to| gotta| must| should)|(?:add|create) (?:a |an )?(?:task|reminder) to) (.+)$/i);
  return hit && readWhen(hit[1],now) ? hit[2]+' '+hit[3]+' '+hit[1].replace(/^(?=(?:mon|tues|wednes|thurs|fri|satur|sun)day)/i,'on ') : text;
}
export function readDetails(text,now,{anywhere=false,repeats=false}={}){
  text=dayLife(tidy(text));
  let rest=repeats ? tidy(text).replace(EACH_TIME,' for $1 every $2').replace(DAILY_TIME,' for $1 every day').replace(BUT,without).replace(PLURAL_DAYS,' on $1') : tidy(text), when=null, minutes=null, repeat=null;
  for(let turn=0;turn<5;turn++){
    const before=rest;
    if(!minutes){
      const length=splitLength(rest.replace(COMMA_LENGTH,' for $1'));
      if(length.minutes && length.text)({text:rest,minutes}=length);
    }
    if(repeats && !repeat){
      const found=splitRepeat(rest,{anywhere});
      if(found.repeat)({title:rest,repeat}=found);
    }
    if(!when){
      // A habit repeats, so a single day in its name is part of the name.
      const found=splitWhen(rest,now,{anywhere,repeats,accept:at=>!repeats || at.guessedDay || at.part && !at.delay});
      if(found.when)({title:rest,when}=found);
    }
    if(rest===before)break;
  }
  return {title:rest,when,minutes,repeat};
}

const windowOf=(start,end)=>({
  start:start==null?{kind:'unset'}:{kind:'clock',minutes:start,clock:assistantClockLabel(start)},
  end:end==null?{kind:'unset'}:{kind:'clock',minutes:end%1440,clock:assistantClockLabel(end%1440)}
});
// "By noon" and "tomorrow morning" leave the planner a choice, "at noon" does not.
export function whenWindow(when){
  if(!when)return null;
  if(when.minute!=null && when.bound)return when.bound==='after' ? windowOf(when.minute,null) : windowOf(null,when.minute);
  return when.part ? windowOf(...PARTS[when.part]) : null;
}

export function sayRepeat(repeat){
  const {timesPerPeriod:times,periodDays:days,weekdays,part}=repeat;
  if(repeat.monthDays?.length)return 'on the '+repeat.monthDays.map(day=>day+(day%10===1 && day!==11?'st':day%10===2 && day!==12?'nd':day%10===3 && day!==13?'rd':'th')).join(' and ')+' of every month';
  const names=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  if(weekdays?.length && days>7)return days===14 && weekdays.length===1 ? 'every other '+names[weekdays[0]] : 'every '+days/7+' weeks on '+sayList(weekdays.map(day=>names[day]));
  if(weekdays?.length===7)return 'every day';
  const time=part ? ' '+part : '';
  if(weekdays?.length===5 && !weekdays.includes(0) && !weekdays.includes(6))return 'every weekday'+time;
  if(weekdays?.length===2 && weekdays[0]===0 && weekdays[1]===6 && times===1)return 'every weekend';
  if(weekdays?.length)return 'every '+sayList(weekdays.map(day=>names[day]))+time;
  const count=times===1?'once':times===2?'twice':times+' times';
  if(times===1 && part)return days===1?'every '+part:'every '+days+' days';
  if(times===1 && days===1)return 'every day';
  if(times===1 && days===7)return 'every week';
  if(times===1)return 'every '+(days===2?'other day':days%7===0?days/7+' weeks':days+' days');
  return count+(days===1?' a day':days===7?' a week':' every '+days+' days');
}

// Weekday repeats, with the first date they fall on.
function weeklyOf(repeat,when,now){
  const {timesPerPeriod:times,periodDays:days}=repeat, today=assistantDayBase(now), from=when && !when.guessedDay ? when.day : today;
  const weekdays=repeat.weekdays?.length && days===7 ? repeat.weekdays : days===1 && times===1 ? [0,1,2,3,4,5,6] : days===7 && times===1 ? [new Date(from).getDay()] : null;
  if(!weekdays)return null;
  let day=from;
  for(let i=0;i<7 && !weekdays.includes(new Date(day).getDay());i++)day=assistantAddCalendarDays(from,i+1);
  return {timesPerPeriod:weekdays.length===7 ? 1 : weekdays.length,periodDays:weekdays.length===7 ? 1 : 7,weekdays:[...weekdays],from:day};
}

const ask=(error,more)=>({error,context:{more}});

// Returns a command for runCommand, {error,context} to ask one more thing,
// or null.
export function spokenCreation(text,now){
  let {body,priority,topics}=qualities(tidy(text).replace(POLITE,''));
  body=body.replace(new RegExp(`^(.*\\b(?:reminder|alarm)) for (?=(?:at )?${phrases.CLOCK_ANY}$)`,'i'),'$1 at ').replace(/ at at /,' at ');
  // Nobody gets up at 6 PM. "Block 2 to 4 for reading" says the time first.
  if(/^wake me\b|\b(?:wake|get|getting|waking) (?:me )?up\b/i.test(body))body=body.replace(/\b(at|by|around) (\d{1,2}(?::\d\d)?)(?! ?[ap]m|:|\d)/i,'$1 $2 am');
  const held=body.match(/^(?:block(?: off| out)?|reserve|hold) (.+?) (?:for|to) (?!\d)(.+)$/i), span=held && ['','from '].map(lead=>lead+held[1]).find(text=>readWhen(text,now)?.length);
  if(span)body='schedule '+held[2]+' '+span;
  else if(held && splitLength('x for '+held[1]).minutes)body='schedule '+held[2]+' for '+held[1];
  const nameless=body.match(NAMELESS);
  if(nameless)return ask('What should I call it?',body+' called');
  if(!soundsNew(text))return null;
  const nothing=/^remind (?:me|us)$/i.test(body);
  if(nothing)return ask('What should I remind you about?',body+' to');
  const [re,kind]=RULES.find(([test])=>test.test(body)), rule=['limit','stop'].includes(kind) ? 'habit' : kind;
  const found=body.match(re).slice(1);
  // "No more than two coffees a day" and "limit coffee to twice a day".
  if(kind==='limit'){
    const most=found[0].match(/^(?:no more than|at most|max(?:imum)?(?: of)?) (once|twice|\w+)(?: times)? (.+) (?:a|per|each|every) (day|week|month)$/i), after=found[0].match(/^(.+?) to (?:at most |no more than |max(?:imum)? )?(once|twice|\w+)(?: times)? (?:a|per|each|every) (day|week|month)$/i);
    const hit=most ? [most[2],most[1],most[3]] : after && after.slice(1);
    if(hit)found[0]=hit[0]+' '+(/^(?:once|twice)$/i.test(hit[1]) ? hit[1] : /^(?:one|an?|1)$/i.test(hit[1]) ? 'once' : hit[1]+' times')+' a '+hit[2];
  }
  const doing=kind==='told' && body.match(TOLD);
  if(doing)found.splice(0,found.length,(DOING[doing[1].toLowerCase()]+' '+doing[2]).trim());
  if(/^wake me/i.test(body))found[0]='wake up '+found[0];
  const frequency=rule==='habit' && found.length>1 ? found.shift() : null;
  const said=found.filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  const details=readDetails(said,now,{anywhere:true,repeats:rule==='habit' || /\b(?:every|each|daily|weekly|(?:times|once|twice) (?:a|per) (?:day|week)|on (?:weekdays|weekends|\w+days)|(?:mon|tues|wednes|thurs|fri|satur|sun)days|(?:minutes?|hours?|hour) (?:a|an|per) (?:day|night|morning|evening|afternoon)|\w+day,?(?: and)? (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(said)});
  const spot=placed(details.title);
  if(spot)details.title=spot.name;
  const {when,minutes}=details;
  if(!details.repeat && UNREAD_REPEAT.test(details.title))return {error:REPEAT_HELP};
  const two=twoDays(said,now);
  if(two)return {error:two};
  if(when)details.title=details.title.replace(/,? (?:sometime|some time|at some point)$/i,'');
  const loose=(details.repeat || when) && (looseEnd(said,details.title) || details.title.match(UNREAD_TIME)?.[1] || details.title.match(LOOSE_START)?.[1]
    || when && /^an? (?:day|week|month)$/.test(when.said || '') && when.said || details.title.match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b.*$/i)?.[0]
    || !details.repeat && /^(?:from|since) /.test(when.said || '') && !when.length && when.said);
  if(loose)return unclear(loose);
  const name=title(details.title.replace(/^(?:appointment|meeting) (?:called|named|titled) (?=\S)/i,''));
  // "Remind me at noon" and "Remind me tomorrow" say when, not what.
  if(/^(?:remind |(?:set|add|create|make) (?:me |up )?(?:a |an )?(?:new )?(?:reminder|alarm)\b)/i.test(body) && readWhen(said,now))return ask('What should I remind you about?',body+' to');
  if(NO_NAME.test(name))return ask('What should I remind you about?','remind me to');
  if(new RegExp(`^${phrases.PART}$`,'i').test(name) || /^(?:on|at|by|in) /i.test(name) && readWhen(name,now))return unclear(name.toLowerCase());
  if(!name || /^(?:it|this|that|something|one)$/i.test(name))return ask('What should I call it?',body.replace(/ (?:it|this|that|something|one)$/i,'')+' called');
  let action=rule, repeat=details.repeat;
  if(frequency && !repeat)repeat={timesPerPeriod:1,periodDays:/daily/i.test(frequency)?1:7};
  if(action==='told')action=when?.minute!=null && !when.bound && !when.delay ? 'event' : 'task';
  if(action==='any')action=EVENT_NOUN.test(name) && when?.minute!=null && !when.bound && !when.delay ? 'event' : 'task';
  // Calendar events repeat on weekdays. Other rhythms need the event page.
  const weekly=repeat && action==='event' ? weeklyOf(repeat,when,now) : null;
  if(repeat && action==='event' && !weekly)return {error:'I can repeat events every day or on days of the week. For another rhythm, add it in Tings.'};
  if(repeat && !weekly)action='habit';
  const command={action,text:name,minutes:minutes || when?.length || undefined,understood:true,...(priority!=null && {priority}),...(topics.length && {topics}),...(spot && {place:{id:spot.place.id,name:spot.place.name}})};
  if(['limit','stop'].includes(kind))command.habitKind=kind==='limit' ? 'reduce' : 'zero';
  if(action==='event'){
    if(!when)return ask(weekly ? 'What time is '+name+'?' : 'What day and time is '+name+'?',body+(weekly ? ' at' : ' on'));
    if(when.minute==null)return ask('What time is '+name+' '+sayWhen({...when,part:null},now)+'?',body+' at');
    command.when={...when,bound:null};
    if(weekly)Object.assign(command,{weekly,when:{...command.when,day:weekly.from}});
  }else if(action==='habit'){
    command.repeat=repeat || {timesPerPeriod:1,periodDays:1};
    if(when)command.when=when;
  }else command.when=when || undefined;
  return command;
}

const RANK_NAMES=['urgent','high priority','normal priority','flexible','low priority','someday'];
export const sayQualities=({priority,topics,place})=>[priority!=null && RANK_NAMES[priority],topics?.length && 'in '+sayList(topics),place && 'at '+place.name].filter(Boolean);
// The sentence the person is asked to agree to.
export function sayCreation(command,now){
  const {action,text,when,minutes,weekly}=command, repeat=command.repeat || weekly;
  const bits=[(action==='event'?'Add an event':command.habitKind==='zero'?'Add a stop habit':command.habitKind?'Add a limit':'Add a '+action)+' called '+text];
  if(command.habitKind==='zero')return bits[0]+'?';
  if(repeat)bits.push(sayRepeat(repeat));
  if(action==='habit' && when?.minute!=null)bits.push((when.bound==='after'?'after ':when.bound?'by ':'at ')+sayClock(when.minute));
  else if(action==='habit' && when?.part)bits.push('in the '+when.part);
  else if(weekly)bits.push('at '+sayClock(when.minute));
  else if(when)bits.push(sayWhen(when,now));
  if(minutes)bits.push('for '+sayLength(minutes));
  bits.push(...sayQualities(command));
  return bits.join(', ')+'?';
}
