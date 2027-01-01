// Which items a sentence means: one name, several names, or a description such as
// "all overdue work tasks". Filters use the same rules as the filter page.
// Every word must be accounted for; a sentence with an unknown word returns null
// instead of a guess.
import {isFiller, matchSpoken, phrases, plainWords, readWhen, tidy} from './words.js';
import {preferOpen, speakable} from './answers.js';
import {readUndone, undoneItems} from './undone.js';

const NOUNS=[
  [/^(?:habits?|routines?)$/,'habit'],[/^(?:tasks?|to-?dos?|to do|to dos|chores?|errands?|reminders?)$/,'task'],
  [/^(?:events?|meetings?|appointments?)$/,'event'],[/^(?:limits?|limit habits?)$/,'limit'],[/^(?:stop habits?|quits?)$/,'stop'],
  [/^(?:items?|things?|stuff|everything|every thing|ones?|all|tings?|entries|those|these|them)$/,'any'],
];
export const NOUN='(?:limit habits?|stop habits?|habits?|routines?|tasks?|to-?dos?|to dos?|chores?|errands?|reminders?|events?|meetings?|appointments?|limits?|items?|things?|stuff|everything|every thing|ones?)';
const PRIORITY={urgent:'p0',critical:'p0','top priority':'p0',important:'p1',high:'p1',normal:'p2',medium:'p2',regular:'p2',flexible:'p3','below normal':'p3',low:'p4',unimportant:'p4',someday:'p5'};
const LEVEL='(?:urgent|critical|top|important|high|normal|medium|regular|flexible|below normal|low|unimportant|someday)';
const {DAY,MANY}=phrases;
const CLAUSE_WORDS=new Set(('that which is are was were be i i\'m have has had with in at on of for from to the my our all any every each just only and or a an do need needs '
  +'marked tagged topic topics labelled labeled under about set currently still right now here there please me tings list app what whats show due priority priorities category place places located '
  +'theres there\'s got left remaining today\'s').split(' '));

const kindOf=h=>itemFilterKind(h);
const isDone=h=>h.type==='task' && !isEventItem(h) && isTaskDone(h);
const sameDay=(a,b)=>assistantDayBase(a)===assistantDayBase(b);
const minutesOf=text=>assistantParseDuration(text.replace(/^an? /,'1 ').replace(/^a couple of/,'2'));
const plural=(n,word)=>n===1 ? word : word+'s';

// Is this item on that day: due, booked, planned or on the agenda shown at home?
function onDay(h,day,agenda){
  if(isDone(h))return false;
  if(isEventItem(h))return h.appointment ? !!appointmentOccurrence(h,dateKey(day)) : h.eventTime!=null && sameDay(h.eventTime,day);
  if(h.type==='task' && (h.eventTime ?? h.dueDate)!=null)return sameDay(h.eventTime ?? h.dueDate,day);
  if(normalizeLogs(h.logs).some(log=>isPlanLog(log) && sameDay(logTime(log),day)))return true;
  return !!agenda?.(h.hid,day);
}

// Read "overdue work tasks at home" into tests. Returns null when a word is left.
function readFilter(text,{now,agenda,topics,places}){
  let s=' '+text.toLowerCase().replace(/[’]/g,"'").replace(/[.,!?;:]+/g,' ').replace(/\s+/g,' ').trim()+' ';
  const tests=[], said=[], use=(re,run)=>{
    let hit=false;
    for(let guard=0;guard<4;guard++){
      const match=s.match(re);
      if(!match || run(match)===false)break;
      hit=true;
      s=(s.slice(0,match.index)+' '+s.slice(match.index+match[0].length)).replace(/\s+/g,' ');
      if(!s.startsWith(' '))s=' '+s;
      if(!s.endsWith(' '))s+=' ';
    }
    return hit;
  };
  // `keys` says the same thing in the filter page's own words, when it can.
  const group={}, keys={};
  let plainFilter=true;
  let on=null;
  const add=(dimension,test,label,key)=>{
    (group[dimension] ||= []).push(test);
    if(label)said.push(label);
    // `true`: the list does this anyway.
    if(key===true)return;
    if(key)(keys[key[0]] ||= []).push(key[1]);else plainFilter=false;
  };
  let types=[], done=false;

  // Status first: "not done" must not read as "done".
  use(/ (?:not done|not finished|not completed|unfinished|incomplete|undone|open|still to do|to be done|left to do|outstanding|haven't done|have not done|not yet done) /,()=>add('status',h=>!isDone(h),'open',true));
  use(/ (?:completed|finished|done|checked off|ticked off|old) /,()=>{done=true;add('status',isDone,'finished');});
  // Words for a missing value.
  use(/ (?:without|with no|no|that have no|missing) (?:an? |any )?(?:due dates?|deadlines?|dates?) | undated /,()=>add('when',h=>h.type==='task' && !isDone(h) && matchesWhenSingle(h,'undated'),'without a due date',['when','undated']));
  use(/ (?:without|with no|no|that have no) (?:an? |any )?(?:topics?|tags?|labels?) | untagged /,()=>add('topic',h=>matchesTopicFilter(h,'__none__'),'without a topic',['topic','__none__']));
  use(/ (?:without|with no|that have no) (?:an? |any )?(?:place|location)s? /,()=>add('place',h=>matchesLocationFilter(h,'__none__'),'without a place',['location','__none__']));
  // "Called workout" looks inside the name.
  use(/ (?:called|named|containing|that contain|that say|with the word|with) ((?!high|low|normal|medium|urgent|a |an |no |links?)[\p{L}\p{N}' ]+?)(?: in (?:the |their )?(?:names?|titles?))? $/u,match=>{
    const words=plainWords(match[1]);
    if(!words.length)return false;
    add('name',h=>words.every(word=>plainWords(h.name).some(own=>own===word || own.startsWith(word) && word.length>3)),'with “'+match[1].trim()+'” in the name');
  });

  use(new RegExp(` (?:p([0-5])|(?:(${LEVEL})(?:(?: and| or|,)+ (${LEVEL}))?)(?:[ -]priority)|priority (?:is |of |set to )?(${LEVEL})|(urgent|critical|important|someday|unimportant))(?: priority)?(?: (or|and) (above|higher|more|up|below|lower|less))? `),match=>{
    const levels=[match[1]!=null && 'p'+match[1],match[2],match[3],match[4],match[5]].filter(Boolean).map(word=>/^p\d$/.test(word) ? word : word==='top' ? 'p0' : PRIORITY[word]);
    if(match[7]){
      const level=Number(levels[0][1]), up=/above|higher|more|up/.test(match[7]);
      for(let i=0;i<=5;i++)if(up ? i<level : i>level)levels.push('p'+i);
    }
    const names=['urgent','high','normal','flexible','low','someday'];
    levels.forEach(key=>add('priority',h=>itemFilterPriority(h)===key,'',['priority',key]));
    said.push([...new Set(levels)].sort().map(key=>names[key[1]]).join(' or ')+' priority');
  });

  use(/ (?:overdue|over due|late)(?: (?:by|for|since))?(?: (?:more than|over|at least))? (?:(?:a|one|1) (week|month)|(7|seven|30|thirty) days)(?: or more)? /,match=>{
    const month=match[1]==='month' || /^(?:30|thirty)$/.test(match[2] || ''), key=month ? 'overdue30' : 'overdue7';
    add('when',h=>matchesWhenSingle(h,key),'overdue',['when',key]);
  });
  use(/ (?:overdue|over due|late|behind|past due|past their due date|running late|slipped) /,()=>add('when',h=>matchesWhenSingle(h,'overdue'),'overdue',['when','overdue']));
  use(/ (?:due |scheduled |planned )?(?:for )?(?:today or tomorrow|today and tomorrow) /,()=>add('when',h=>onDay(h,now,agenda) || onDay(h,assistantDayBase(now)+36*3600000,agenda),'for today or tomorrow',['when','soon48']));
  use(/ (?:(?:due|coming up|scheduled|planned|happening) )?(?:in the |over the |for the |within the )?(?:this week|next (?:7|seven) days|coming week|coming days|coming up|soon|this week's) /,()=>add('when',h=>!isDone(h) && matchesWhenSingle(h,'soon7'),'due this week',['when','soon7']));
  use(new RegExp(` (?:(due|scheduled|planned|happening|booked)(?: (?:for|on|by))? |(?:for|on|from) )?(?:the )?(${DAY})('s)? `),match=>{
    const when=readWhen(match[2],now);
    if(!when || when.minute!=null || /^\d/.test(match[2]) || !match[1] && /^(?:in |a |an |one|two|three|four|five|six|seven)/.test(match[2]))return false;
    const day=when.day;
    on=/^to/.test(match[2]) ? match[2] : 'on '+match[2];
    add('when',match[1]==='due' ? h=>h.type==='task' && !isDone(h) && (h.eventTime ?? h.dueDate)!=null && sameDay(h.eventTime ?? h.dueDate,day) : h=>onDay(h,day,agenda),
      (match[1]==='due'?'due ':'for ')+match[2],sameDay(day,now) ? ['when','today'] : null);
  });

  use(new RegExp(` (?:that (?:take|are|last) )?(under|less than|shorter than|below|up to|at most|over|more than|longer than|at least) (${MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour)(?: long)? `),match=>{
    const minutes=minutesOf(match[2]);
    if(!minutes)return false;
    const below=/under|less|shorter|below|up to|at most/.test(match[1]), equal=/up to|at most|at least/.test(match[1]);
    add('length',h=>h.type!=='zero' && (below ? h.durationMinutes<minutes || equal && h.durationMinutes===minutes : h.durationMinutes>minutes || equal && h.durationMinutes===minutes),
      match[1]+' '+match[2]);
  });
  use(new RegExp(` (${MANY})[ -](minute|min|hour) (?=${NOUN} )`),match=>{
    const minutes=minutesOf(match[1]+' '+match[2]+'s');
    if(!minutes)return false;
    add('length',h=>h.durationMinutes===minutes,match[1]+' '+match[2]);
  });
  use(/ (quick|short|long|big|small) /,match=>{
    const word=match[1];
    add('length',h=>h.type!=='zero' && (/quick|small/.test(word) ? h.durationMinutes<=15 : word==='short' ? h.durationMinutes<=30 : h.durationMinutes>60),word,['duration',/quick|small/.test(word) ? 'quick' : word==='short' ? 'short' : 'long']);
  });

  for(const [re,key,label] of [
    [/ pinned /,'pinned','pinned'],[/ (?:snoozed|hidden|paused|sleeping) /,'snoozed','snoozed'],[/ optional /,'opportunity','optional'],
    [/ (?:splittable|breakable|that can be split) /,'breakable','splittable'],[/ (?:timed|fixed time|with a (?:fixed |set )?time|at a (?:fixed|set) time) /,'timed','with a fixed time'],
    [/ with (?:a )?links? /,'linked','with links'],[/ with (?:a )?weather rules? /,'weather','with a weather rule'],
  ])use(re,()=>add('trait',h=>itemMatchesTrait(h,key),label,['trait',key]));

  use(/ (daily|every ?day|weekly|monthly) /,match=>{
    const days=/daily|day/.test(match[1]) ? 1 : match[1]==='weekly' ? 7 : 30;
    add('rhythm',h=>{
      if(h.type!=='keepup')return false;
      const gap=effectiveTarget(h);
      return days===1 ? gap<=1 : days===7 ? gap>1 && gap<=7 : gap>=28 && gap<=31;
    },match[1]);
  });
  use(/ (morning|afternoon|evening|night|night ?time) (?=(?:habits?|routines?|tasks?|items?|things|ones?|stuff) )/,match=>{
    const [from,to]={morning:[0,720],afternoon:[660,1080],evening:[960,1440],night:[1080,1800]}[match[1].replace(/ ?time/,'')];
    add('part',h=>{
      const start=h.allowedTimeStart ?? h.preferredTimeStart, end=h.allowedTimeEnd ?? h.preferredTimeEnd;
      return (start!=null && start>=from && start<to && (end==null || end<=to || end<start)) || start==null && end!=null && end<=to && from===0;
    },match[1]);
  });

  // The person's own topics and places, longest names first.
  const named=(list,label,test,lead)=>{
    for(const entry of [...list].sort((a,b)=>b.name.length-a.name.length)){
      const own=plainWords(entry.name).join(' ');
      if(!own)continue;
      // A place saved as "WholeFoods" is said as two words.
      const apart=entry.name.replace(/(\p{Ll})(\p{Lu})/gu,'$1 $2').toLowerCase(), escaped=[...new Set([own,apart])].map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|').replace(/^(.*\|.*)$/,'(?:$1)');
      use(new RegExp(` ${lead}(?:the |my )?${escaped}(?:'s)?(?: (?:topic|tag|category|place|label)s?)? `),()=>{add(label,h=>test(h,entry),(label==='place'?'at ':'')+entry.name,label==='place' ? ['location',entry.id] : ['topic',entry.name]);});
    }
  };
  s=' '+plainWordsKeep(s)+' ';
  named(places,'place',(h,place)=>matchesLocationFilter(h,place.id),'(?:at|near|in) ');
  named(topics,'topic',(h,topic)=>matchesTopicFilter(h,topic.name),'(?:(?:in|on|about|for|under|tagged|with|from) (?:the (?:topic|tag) )?)?');
  named(places,'place',(h,place)=>matchesLocationFilter(h,place.id),'');

  use(new RegExp(` ${NOUN} `),match=>{
    const word=match[0].trim(), kind=NOUNS.find(([re])=>re.test(word))?.[1];
    if(!kind)return false;
    types.push(kind);
  });
  const all=/ (?:all|every|each|everything|any|both) /.test(' '+text.toLowerCase()+' ');
  const rest=s.trim().split(' ').filter(word=>word && !CLAUSE_WORDS.has(word) && !isFiller(word) && !/^(?:select|pick|show|choose|list|find)$/.test(word));
  if(rest.length)return null;
  types=[...new Set(types)];
  const kinds=types.filter(kind=>kind!=='any');
  if(!kinds.length && !Object.keys(group).length && !(all || types.length))return null;
  const test=h=>(done || !isDone(h)) && (!kinds.length || kinds.includes(kindOf(h))
      || kinds.includes('habit') && ['limit','stop'].includes(kindOf(h)) && !kinds.includes(kindOf(h)) && !Object.keys(group).length && kinds.length===1)
    && Object.values(group).every(tests=>tests.some(run=>run(h)));
  if(kinds.length)keys.type=kinds;
  return {test,kinds,said,all,on,dated:!!group.when,day:String(Object.keys(group))==='when' && / for |^for /.test(' '+said.join(' ')),plain:!Object.keys(group).length,typed:types.length>0,keys:plainFilter && !done ? keys : null};
}
const plainWordsKeep=s=>s.trim().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}' ]+/gu,' ').replace(/\s+/g,' ');

const HEAD_NOUN={habit:'habit',task:'task',event:'event',limit:'limit',stop:'stop habit'};
// "3 overdue work tasks", said back so the person hears what was understood.
export function describe(filter,count){
  const noun=filter.kinds.length===1 ? plural(count,HEAD_NOUN[filter.kinds[0]]) : filter.kinds.length>1 ? filter.kinds.map(kind=>plural(2,HEAD_NOUN[kind])).join(' and ') : plural(count,'item');
  const after=/^(?:due|for|at|with|without|under|over|less|more|shorter|longer|up to|at (?:most|least)) /;
  let before=filter.said.filter(word=>!after.test(word)), tail=filter.said.filter(word=>after.test(word));
  // "Overdue and due today" are two kinds of items, not one.
  const day=before.includes('overdue') ? tail.findIndex(word=>/^(?:due|for) /.test(word)) : -1;
  if(day>=0){before=before.filter(word=>word!=='overdue');tail=tail.map((word,i)=>i===day ? 'overdue or '+word : word);}
  return [...before,noun,...tail].join(' ');
}

const context=(data,view)=>({now:Date.now(),agenda:view?.agenda,
  topics:topicFilterChoices(data).filter(row=>!['all','__none__'].includes(row.key)).map(row=>({name:row.key})),
  places:locationOptions().map(row=>({name:row.name,id:row.id}))});
const editable=h=>h?.hid && !isDeviceCalendarTask(h);

// "Everything I missed", "the tasks that didn't fit today", "what I didn't finish".
const UNDONE={missed:'missed items',unplaced:'items without a place',undone:'items not done today'};
function pickUndone(text,data){
  const now=Date.now(), read=readUndone(text,now), found=read && undoneItems(read,data,sortSettings,now);
  if(!found)return null;
  const hids=found.rows.filter(({h})=>editable(h)).map(row=>row.h.hid);
  return {hids,filter:{kinds:read.kinds,said:[read.kind],typed:true,all:true,dated:true,on:null,keys:null,past:found.day},label:UNDONE[read.kind].replace('items',plural(hids.length,read.kinds.length===1 ? read.kinds[0] : 'item'))};
}

// "All high priority tasks except the rent."
export function pickByFilter(text,data,view){
  const undone=pickUndone(text,data);
  if(undone)return undone;
  const [main,...without]=text.split(/,? (?:except(?: for)?|but not|other than|apart from|besides|excluding|minus|not including) /i);
  const from=context(data,view), rows=data.filter(editable);
  let filter=readFilter(main,from);
  // Two full descriptions: "work tasks and morning habits".
  if(filter?.kinds.length>1){
    const sides=main.split(/,? and (?:also )?/i).map(side=>readFilter(side,from));
    if(sides.length===2 && sides.every(side=>side && side.kinds.length) && !sides.every(side=>side.plain) && !(sides[0].plain))
      filter={...filter,test:h=>sides.some(side=>side.test(h)),said:[],kinds:filter.kinds,sides};
  }
  if(!filter)return null;
  let hids=rows.filter(filter.test).map(h=>h.hid);
  for(const text of without){
    const names=pickByName(text,data) || pickByFilter(text,data,view);
    if(!names?.hids)return null;
    hids=hids.filter(hid=>!names.hids.includes(hid));
  }
  return {hids,filter,one:!filter.all && !without.length && ONE.test(main.trim()),label:filter.sides ? 'items' : describe(filter,hids.length)};
}
// "The overdue one", "my Friday meeting": said about one item.
const ONE=/^(?:that|this|the|my)\b.*\b(?:one|thing|task|habit|event|meeting|appointment|chore|errand|item)\b(?! (?:list|types?))/i;

const SURE=new Set(['exact','same']);
// One name, or several joined with "and". `unsure` means the words were close
// but not the name, `choices` that more than one item fits.
export function pickByName(text,data,{strict=false}={}){
  const rows=speakable(data).filter(row=>editable(row.habit));
  const find=part=>{
    const said=tidy(part).replace(/^(?:the |my |our )?(?:(?:task|habit|event|item|one|thing|reminder) (?:called |named |about |for )?)?/i,'').replace(/ (?:task|habit|event|item|reminder|one|too|as well|please)$/i,'');
    let found=matchSpoken(rows,part);
    if(!found.rows.length || found.rest.length)found=said && said!==part ? matchSpoken(rows,said) : found;
    if(!found.rows.length || found.rest.length || strict && !SURE.has(found.kind))return null;
    return {rows:preferOpen(found.rows),kind:found.kind};
  };
  const whole=find(text);
  if(whole && SURE.has(whole.kind))return asPick(whole);
  const parts=tidy(text).split(/,? (?:and|plus|also|as well as) (?:also )?|, /i).filter(Boolean);
  if(parts.length>1){
    const each=parts.map(find);
    if(each.every(Boolean)){
      const open=each.find(entry=>entry.rows.length>1);
      if(open)return {...asPick(open),also:each.filter(entry=>entry!==open && entry.rows.length===1).map(entry=>entry.rows[0].hid)};
      return {hids:[...new Set(each.map(entry=>entry.rows[0].hid))],unsure:each.some(entry=>entry.kind==='near')};
    }
  }
  return whole && asPick(whole);
}
function asPick({rows,kind}){
  if(rows.length>1)return {choices:rows.slice(0,8).map(row=>row.hid),kind};
  return {hids:[rows[0].hid],unsure:kind==='near',part:kind==='part',kind};
}
