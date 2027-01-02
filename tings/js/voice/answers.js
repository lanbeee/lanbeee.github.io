// Answers that are read aloud. Every function only reads the planner's data.
import {besideName, isFiller, matchSpoken, phrases, plainWords, readClock, readRange, sayClock, sayDay, sayLength, sayList, settleClock, spokenDay, tidy, PARTS} from './words.js';
import {hoursOf, readScope, sayHours} from './scope.js';
import {spokenRhythm, spokenValue} from './speech.js';

const {CLOCK_ANY,CLOCK_SURE,DAY,PART,MANY}=phrases;
const NEXT_SIX='Choose today or a day in the next six days.';
const minuteOf=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
const clockAt=ts=>sayClock(minuteOf(ts));
const dayLabel=(ts,now)=>sayDay(ts,now);
const sentence=text=>text.charAt(0).toUpperCase()+text.slice(1);

// ------------------------------------------------------------------ one item

const GENERIC=new Set(('next free freest available availability busy open today tonight tomorrow yesterday day days week weekend weekends weekday plan plans schedule agenda calendar '
  +'task tasks habit habits event events item items thing things something anything everything nothing time times morning afternoon evening night noon '
  +'left missed overdue progress due deadline deadlines list lists do doing i me we you should now later on what weather '
  +'monday tuesday wednesday thursday friday saturday sunday going happening planned scheduled').split(' '));
const PAST_DAY='(?:today|yesterday|this (?:morning|afternoon|evening|week)|last night|(?:on |last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)';
const HEADS=[
  [/^(?:when (?:did|have) (?:i|we) last|when was the last time (?:i|we)|(?:the )?last time (?:i|we)|when did (?:i|we))\s+(?:do |did |done |finish |have )?(.+)$/,'last'],
  [/^(?:how many days )?since (?:i|we) last (.+)$/,'last'],
  [/^(?:did|have|has) (?:i|we) (?!got\b)(?:already |just )?(?:do |done |finish(?:ed)? |complete(?:d)? )?(.+)$/,'did'],
  [/^(?:is|was|are) (.+?) (?:already )?(?:done|finished|complete|completed|checked off|paid|sent|sorted|taken care of)(?: (?:today|yesterday|yet))?$/,'did'],
  [/^(?:has|have) (?!i\b|we\b|you\b)(.+?) been \w+(?: (?:today|yesterday|yet))?$/,'did'],
  [/^how (?:often|many times)(?: a week| a day)? (?:do|did|should|have|am|is|are|does)(?: (?:i|we))?(?: (?:supposed|meant) to)? (?:do )?(.+?)(?: (?:happen|repeat|come up))?$/,'often'],
  [/^how long (?:is|does|will|do|are|should)(?: i)?(?: do)? (.+?)(?: (?:take|last|need|be))?$/,'length'],
  [/^(?:what(?:'s| is) )?(?:the |its )?(priority|duration|length|frequency) (?:of|for) (.+)$/,'field'],
  [/^how (?:long|much (?:time|longer)|many (?:days|hours))(?: is it| is there| do i have)? (?:until|till|before|to) (.+)$/,'when'],
  [/^how important is (.+)$/,'priority'],[/^(?:is|are) (.+?) (?:really |very |that )?(?:important|urgent|critical|(?:a )?(?:(?:high|low|top)[ -])?priority)$/,'priority'],
  [/^(?:is|are|why is|why are) (.+?) (?:already |still |really )?(?:overdue|late|past due|behind(?: schedule)?)(?: now| today)?$|^how (?:late|overdue|behind|far behind) (?:is|are|am i (?:on|with)) (.+)$/,'late'],
  [/^(?:what|which) (?:topics?|tags?)(?: does| do| is| are)? (.+?)(?: have| under| in)?$|^(?:what(?:'s| is|'re| are) )(?:the )?(?:topics?|tags?) (?:of|for|on) (.+)$/,'topics'],
  [/^where(?:'s| is| are) (?:the |my )?(.+)$/,'place'],
  [/^where (?:do|does|should|can|must) (?:i )?(?:do |go for )?(.+?)(?: (?:happen|take place|go))?$|^(?:what(?:'s| is) )(?:the )?(?:place|location|address) (?:of|for) (.+)$/,'place'],
  [/^why (?:is|isn't|is not|did|didn't|was)(?: not| you)? (.+?)(?: (?:not )?(?:on|in|planned|scheduled|today|tomorrow)\b.*)?$/,'why'],
  [/^(?:what(?:'s| is) the |show me the |the )?history (?:of|for) (.+)$/,'history'],
  [/^(?:when(?:'s| is| are| was| were| do i(?: have| need to| have to| see| go to| meet)?| am i(?: doing)?| should i(?: do)?| will i(?: do)?| can i)|what (?:time|day|date)(?:'s| is| are| do i(?: have)?| should i(?: do)?| does))\s+(.+)$/,'when'],
  [/^(?:do i have|have i got|is there|is|are) (.+)$/,'maybe'],
  [/^do i (?:still )?(?:need|have) to (?:do |go to )?(.+)$/,'maybe'],
  [/^(?:can|could|should) (?:i|we) (?:still )?(?:do |go to |have )?(.+)$/,'can'],
  [/^(?:tell me (?:more )?about|describe|what about|how about|details (?:of|for|on)) (.+)$/,'about'],
  [/^(?:what(?:'s| is)|show(?: me)?|where(?:'s| is)) (.+)$/,'perhaps'],
];
HEADS.unshift([/^(?:what(?:'s| is)|how long is|how's|show me)(?: my| the)? streak (?:for|on|with|of|at) (.+)$/,'streak'],[/^(?:what(?:'s| is)|how long is|how's|show me)(?: my| the)? (.+?) streak$/,'streak']);
HEADS.unshift(...['after','before'].map(way=>[new RegExp(`^what(?:'s| is| comes| happens)?(?: on| next| planned| right| scheduled| else| do i have| have i got| am i doing)* ${way} (?:the |my )?(?!\\d|noon|midday|midnight|lunch$|dinner$|breakfast$|work$|school$|bed|that$|this$|(?:to|sun|mon|tues|wednes|thurs|fri|satur)day|tomorrow|tonight|one\\b|two\\b|three\\b|four\\b|five\\b|six\\b|seven\\b|eight\\b|nine\\b|ten\\b|eleven\\b|twelve\\b)(.+)$`),way]));
const LOOSE_END=new RegExp(`\\s(?:${PAST_DAY}|tomorrow|tonight|due|scheduled|planned|supposed to (?:start|be|happen)|starts?|starting|happening|again|next|yet|already|done|left|on my (?:calendar|schedule|list|agenda)|on|at)$`);

export function speakable(data){return assistantHabitRows(data).filter(row=>row.hid);}
function isOpen(row){return !(row.type==='task' && !isEventItem(row.habit) && isTaskDone(row.habit));}
// An old finished task must not hide the open one with the same name.
export function preferOpen(rows){
  const open=rows.filter(isOpen);
  return open.length ? open : rows;
}

// Words around a name that do not change what is asked. Any other word might:
// "how long is the drive to the dentist" is not about the dentist's length.
const BESIDE=new Set('appointment meeting session visit class event task habit thing one planned scheduled supposed usually normally typically again next yet already due start starts begin begins end ends finish happen happening happens take takes last long calendar list agenda schedule plan time times day date do doing with by be been so far ever currently still which what when is are am i me we you will should can could does how often many left set booked coming up'.split(' '));

// Which item a question is about: {rows, intent} or null when it names none.
function questionItem(q,data,recent,now){
  for(const [re,kind] of HEADS){
    const match=q.match(re);
    if(!match)continue;
    let subject=match.slice(1).filter(Boolean).pop().replace(/^(?:my|the|our|a|an|any)\s/,''), intent=kind==='field' ? match[1] : kind;
    const when=subject;
    while(LOOSE_END.test(' '+subject) && subject.replace(LOOSE_END,'')!==subject)subject=subject.replace(LOOSE_END,'').trim();
    if(/^(?:it|that|this|that one|this one)$/.test(subject)){
      if(kind==='perhaps')return null;
      const rows=speakable(data).filter(row=>recent && Date.now()-recent.at<600000 && row.hid===recent.hid);
      return rows.length===1 ? {rows,intent,q:when} : ['maybe','can'].includes(kind) ? null : {error:'Please say the item name. I have no recent item.'};
    }
    const words=plainWords(subject);
    const meaning=words.filter(word=>!GENERIC.has(word) && !isFiller(word));
    let found=matchSpoken(speakable(data),subject);
    if(!found.rows.length && meaning.length && meaning.length<words.length)found=matchSpoken(speakable(data),meaning.join(' '));
    const bare=readScope(subject,now).words.filter(word=>!BESIDE.has(word) && !/^(?:first|last|next|the|my|a)$/.test(word)).join(' ');
    if(!found.rows.length && !bare)return null;
    if(!found.rows.length && meaning.length)found=matchSpoken(speakable(data),bare);
    const sure=['exact','same'].includes(found.kind);
    if(!meaning.length && !sure)return null;
    if(found.rows.length && (sure || meaning.length)){
      const names=[...new Set(found.rows.map(row=>row.name))], other=sure ? [] : besideName(readScope(subject,now).words.filter(word=>!BESIDE.has(word)),names);
      if(other.length)return {error:'I’m not sure what you’re asking about '+(names.length===1 ? names[0] : 'that')+'. You can ask when it is, how long it takes, or when you last did it.',unsure:true};
      return {rows:preferOpen(found.rows),intent,q:when};
    }
    if(['maybe','perhaps','can','after','before'].includes(kind))return null;
    // "When did I last ..." and "how long is ..." can only be about an item.
    return {error:'I couldn’t find '+subject+' in Tings. Please say its saved name.'};
  }
  return null;
}

export function nextOccurrence(h,now){
  if(!isLocalAppointment(h)){
    const start=h.eventTime ?? null;
    return start!=null && start+clampDuration(h.durationMinutes)*60000>now ? {start,end:start+clampDuration(h.durationMinutes)*60000} : null;
  }
  const first=dateKey(now)>h.appointment.startDate ? dateKey(now) : h.appointment.startDate;
  const day=new Date(first+'T12:00:00');
  for(let i=0;i<370;i++){
    const found=appointmentOccurrence(h,dateKey(day.getTime()));
    if(found && found.end>now)return found;
    day.setDate(day.getDate()+1);
  }
  return null;
}

function plannedRow(hid,context){
  let best=null;
  for(const day of assistantQueryWeek(context.data,context.settings)?.days || []){
    for(const row of assistantQueryDayRows(day,context.data)){
      if(row.hid===hid && row.end>context.now && (!best || row.start<best.start)
        && !(day.isToday && row.habit && completedToday(row.habit,context.now)))best=row;
    }
  }
  return best;
}
// When an item happens next, and the place the plan has for it.
export function plannedWith(row,context){
  if(!row)return null;
  const places=habitResolvedLocationIds(row.habit,context.settings.locations), event=isEventItem(row.habit);
  const at=event ? nextOccurrence(row.habit,context.now) : plannedRow(row.hid,context);
  if(!at)return null;
  const day=weekDays(context).find(day=>day.dayBase===assistantDayBase(at.start));
  const planned=(day?.timeline || []).find(one=>one.start===at.start && (one.h || context.data[one.i])?.hid===row.hid);
  return {start:at.start,end:at.end,locationId:planned?.locationId || (places.length===1 || event ? places[0] : null) || null};
}
const atText=(ts,now)=>dayLabel(ts,now)+' at '+clockAt(ts);
function pastDay(ts,now){
  const days=Math.round((assistantDayBase(now)-assistantDayBase(ts))/86400000);
  if(days<2)return days?'yesterday':'today';
  const at=new Date(ts);
  if(days<7)return 'on '+at.toLocaleDateString('en-US',{weekday:'long'});
  return 'on '+at.toLocaleDateString('en-US',{month:'long',day:'numeric',...(at.getFullYear()===new Date(now).getFullYear()?{}:{year:'numeric'})});
}
const doneLogs=h=>normalizeLogs(h.logs).filter(log=>!isPlanLog(log)).map(logTime).sort((a,b)=>a-b);

export function whenText(row,context){
  const h=row.habit, now=context.now, name=row.name;
  if(isEventItem(h)){
    const next=nextOccurrence(h,now);
    if(next?.start<=now)return name+' is on now, until '+clockAt(next.end)+'.';
    if(next)return name+' is '+atText(next.start,now)+', for '+sayLength((next.end-next.start)/60000)+'.';
    const start=h.appointment ? new Date(h.appointment.startDate+'T12:00:00').getTime() : h.eventTime;
    return start ? name+' was '+pastDay(start,now)+'. Nothing more is on the calendar.' : name+' has no date yet.';
  }
  const task=h.type==='task';
  if(task && isTaskDone(h)){
    const last=doneLogs(h).pop();
    return name+' is done'+(last?'. You finished it '+pastDay(last,now):'')+'.';
  }
  const planned=plannedRow(row.hid,context);
  const today=assistantDayBase(now), parts=[];
  if(task && h.dueDate!=null){
    if(h.eventTime!=null && h.eventTime>now)return name+' is set for '+atText(h.eventTime,now)+'.';
    parts.push(name+(h.dueDate<today?' was due '+pastDay(h.dueDate,now):' is due '+dayLabel(h.dueDate,now))+'.');
  }else if(!task && completedToday(h,now))parts.push('You’ve done '+name+' today.');
  if(planned && planned.start<=now)parts.push((parts.length?'It':name)+' is planned right now, until '+clockAt(planned.end)+'.');
  else if(planned)parts.push((parts.length?'It':name)+' is planned '+atText(planned.start,now)+'.');
  else if(!parts.length)parts.push(task ? name+' has no due date, and it isn’t planned this week.' : name+' isn’t planned in the next seven days.');
  return parts.join(' ');
}
function lastText(row,now){
  if(isEventItem(row.habit))return row.name+' is an event, so completions aren’t recorded.';
  const last=doneLogs(row.habit).filter(ts=>ts<=now).pop();
  if(!last)return 'You haven’t logged '+row.name+' yet.';
  return 'You last did '+row.name+' '+pastDay(last,now)+'.';
}
// Habit logs keep the day, not the minute, so no clock time is read back.
function didText(row,q,now){
  if(isEventItem(row.habit))return row.name+' is an event, so completions aren’t recorded.';
  const logs=doneLogs(row.habit).filter(ts=>ts<=now), today=assistantDayBase(now);
  let from=today, to=now+1, label='today';
  const day=q.match(/\b(yesterday|last night|(?:this|last) week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/)?.[1], monday=assistantAddCalendarDays(today,-((new Date(today).getDay()+6)%7));
  if(day==='this week'){from=monday;label='this week';}
  else if(day==='last week'){from=assistantAddCalendarDays(monday,-7);to=monday;label='last week';}
  else if(day){
    from=/^(?:yesterday|last night)$/.test(day) ? assistantAddCalendarDays(today,-1) : assistantParseActionDate(day,now,'log');
    to=assistantAddCalendarDays(from,1);
    label=pastDay(from,now);
  }
  if(row.type==='task' && !logs.length)return 'No, '+row.name+' isn’t done yet.';
  const asked=readScope(q,now);
  if(row.type!=='task' && (day ? /\b(?:before|after|since|until) /.test(q) : !asked.today || asked.hours && !/\bthis (?:morning|afternoon|evening)\b|\btonight\b/.test(q)))return 'I can’t check that exact time. '+lastText(row,now);
  const hits=logs.filter(ts=>ts>=from && ts<to);
  if(hits.length){
    const times=hits.length>1?hits.length+' times ':'';
    return 'Yes, you did '+row.name+' '+times+label+'.';
  }
  if(row.type==='task' && logs.length)return 'Yes, you finished '+row.name+' '+pastDay(logs[logs.length-1],now)+'.';
  const last=logs[logs.length-1];
  return 'No, not '+label+'.'+(last?' You last did '+row.name+' '+pastDay(last,now)+'.':'');
}
// "Is the gym overdue?"
function lateText(row,now){
  const h=row.habit, {overdueDays:days,dueInDays:left}=assistantHabitOverdueFacts(h,now), last=h.type!=='task' && !isEventItem(h) ? ' '+lastText(row,now) : '';
  if(isEventItem(h))return row.name+' is an event, so it is never overdue.';
  if(h.type==='task' && isTaskDone(h))return 'No, '+row.name+' is done.';
  if(days>0)return 'Yes, '+row.name+' is '+(days===1 ? 'a day' : days+' days')+' overdue.'+last;
  return 'No, '+row.name+(left==null ? ' has no due date.' : ' is due '+dayLabel(assistantAddCalendarDays(now,left),now)+'.')+last;
}
// The run the item's own page shows: times in a row within its rhythm.
function streakText(row,now){
  const h=row.habit;
  if(isEventItem(h) || h.type==='task')return row.name+' does not repeat, so it has no streak.';
  const {num}=currentRun(h), last=doneLogs(h).length ? ' '+lastText(row,now).replace(row.name,'it') : '';
  if(h.type!=='keepup')return Number.isFinite(num) ? row.name+': '+num+(num===1 ? ' day' : ' days')+' clear.' : 'Nothing is logged for '+row.name+' yet.';
  return num>0 ? 'Your streak for '+row.name+' is '+num+'.'+last : 'You have no streak for '+row.name+' right now.'+last;
}
function rhythmText(h){
  if(isEventItem(h) || h.type==='task')return 'does not repeat';
  const {times,days}=rhythmParts(h.target);
  return 'is '+spokenRhythm(times,days);
}
function oftenText(row,now,q=''){
  const h=row.habit, days=h.appointment?.weekdays || [];
  if(h.appointment && h.appointment.repeat!=='once'){
    const names=days.map(day=>['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][day]);
    return row.name+' repeats '+(h.appointment.repeat!=='weekly' ? 'every month' : !days.length ? 'every week' : days.length===7 ? 'every day' : days.length===5 && !days.includes(0) && !days.includes(6) ? 'every weekday' : 'every '+sayList(names))
      +(h.appointment.startMinute!=null && h.appointment.repeat==='weekly' ? ' at '+sayClock(h.appointment.startMinute) : '')+'.';
  }
  if(isEventItem(h) || h.type==='task')return row.name+' happens once.';
  const today=assistantDayBase(now), span=q.match(/\b(this|last) (week|month)\b/), count=(from,to=now+1)=>doneLogs(h).filter(ts=>ts>=from && ts<to).length, times=n=>n ? 'did it '+(n===1 ? 'once' : n===2 ? 'twice' : n+' times') : 'haven’t done it';
  if(span){
    // "How many times have I been to the gym this week?"
    const at=new Date(today), monday=assistantAddCalendarDays(today,-((at.getDay()+6)%7)), first=new Date(at.getFullYear(),at.getMonth(),1).getTime(), before=new Date(at.getFullYear(),at.getMonth()-1,1).getTime();
    const n=span[2]==='week' ? span[1]==='this' ? count(monday) : count(assistantAddCalendarDays(monday,-7),monday) : span[1]==='this' ? count(first) : count(before,first);
    return 'You '+(n ? times(n).replace('it',row.name) : (span[1]==='this' ? 'haven’t done '+row.name+' yet' : 'didn’t do '+row.name))+' '+span[0]+'. It '+rhythmText(h)+'.';
  }
  const month=count(assistantAddCalendarDays(today,-30)+1);
  return row.name+' '+rhythmText(h)+'. You '+times(month)+' in the last 30 days.';
}
function aboutText(row,context){
  const h=row.habit, event=isEventItem(h);
  const bits=[whenText(row,context)];
  if(!event && h.type!=='task'){
    bits.unshift(row.name+' '+rhythmText(h)+' and takes '+sayLength(h.durationMinutes)+'.');
    if(!completedToday(h,context.now))bits.push(lastText(row,context.now));
  }else if(!event)bits.push('It takes '+sayLength(h.durationMinutes)+'.');
  return bits.join(' ').replaceAll('. '+row.name+' is','. It is').replaceAll('You last did '+row.name,'You last did it').replaceAll('You haven’t logged '+row.name,'You haven’t logged it');
}

// "What's after the dentist?"
function besideText(row,way,context){
  const at=plannedWith(row,context), day=at && weekDays(context).find(day=>day.dayBase===assistantDayBase(at.start));
  if(!day)return whenText(row,context);
  const rows=assistantQueryDayRows(day,context.data).filter(other=>other.hid!==row.hid && (way==='after' ? other.start>=at.end : other.end<=at.start && other.end>context.now)), one=way==='after' ? rows[0] : rows.pop();
  const when=dayLabel(day.dayBase,context.now);
  return one ? (way==='after' ? 'After ' : 'Before ')+row.name+', '+when+': '+one.name+(one.start<=context.now ? ' now.' : ' at '+clockAt(one.start)+'.') : 'Nothing is planned '+way+' '+row.name+' '+when.replace(/^(?=[A-Z])/,'on ')+'.';
}
// Answer a question about one named item, or return null to try the schedule.
export function answerItem(q,context,recent){
  const found=questionItem(q,context.data,recent,context.now);
  if(!found)return null;
  if(found.error)return found.unsure ? {unsure:found.error} : found.error;
  if(['did','last'].includes(found.intent) && new Set(found.rows.map(row=>row.name)).size===1)
    found.rows=[found.rows.reduce((best,row)=>(doneLogs(row.habit).pop() || 0)>(doneLogs(best.habit).pop() || 0) ? row : best)];
  if(found.rows.length>4)return 'Several items match that. Please say the full name.';
  const texts=found.rows.map(row=>{
    switch(found.intent){
      case 'after':case 'before':return besideText(row,found.intent,context);
      case 'last':return lastText(row,context.now);
      case 'streak':return streakText(row,context.now);
      case 'did':return didText(row,q,context.now);
      case 'often':case 'frequency':return oftenText(row,context.now,q);
      case 'length':case 'duration':return row.name+' takes '+sayLength(row.habit.durationMinutes)+'.';
      case 'priority':return 'The priority for '+row.name+' is '+spokenValue(assistantPriorityFacts(row.habit).priority)+'.';
      case 'late':return lateText(row,context.now).replace(/^(?:Yes|No), /,all=>/^why|^how/.test(q) ? '' : all);
      case 'topics':return normalizeTopics(row.habit.topics).length ? row.name+' has the topic'+(row.habit.topics.length>1 ? 's ' : ' ')+sayList(normalizeTopics(row.habit.topics))+'.' : row.name+' has no topic.';
      case 'place':{
        const names=habitResolvedLocationIds(row.habit).map(id=>(context.settings.locations || []).find(place=>place.id===id)?.name).filter(Boolean);
        return names.length ? row.name+(isEventItem(row.habit) ? ' is at ' : ' can be done at ')+sayList(names).replace(/ and (?=[^,]*$)/,' or ')+'.' : row.name+(isEventItem(row.habit) ? ' has no place in Tings.' : ' has no place. It can be done anywhere.');
      }
      case 'why':case 'history':return assistantLookupText({...row,ok:true},context,{query:found.intent,date:q.match(/\b(?:today|tomorrow|\w+day)\b/)?.[0]},q);
      case 'about':return aboutText(row,context);
      default:{
        // "Do I have gym tomorrow?" wants a yes or a no first.
        const asked=readScope(q,context.now), days=['maybe','can'].includes(found.intent) && !/\bdue\b/.test(q) && asked.days, on=days?.length===1 && weekDays(context).find(day=>day.dayBase===days[0]);
        if(!on)return whenText(row,context);
        const at=assistantQueryDayRows(on,context.data).find(other=>other.hid===row.hid);
        // "Is there time to read tonight?" It is planned, but at 2:30.
        if(at && at.start>context.now && asked.hours && !inHours(at,on,asked))return 'Not '+sayHours(asked,dayLabel(on.dayBase,context.now)).replace(/^(?=[A-Z])/,'on ')+'. '+whenText(row,context);
        return at ? at.start>context.now ? 'Yes, '+row.name+' is '+atText(at.start,context.now)+'.' : whenText(row,context) : (found.intent==='can' ? 'Not planned ' : 'Not ')+dayLabel(on.dayBase,context.now).replace(/^(?=[A-Z])/,'on ')+'. '+whenText(row,context);
      }
    }
  });
  if(recent && found.rows.length===1)recent.selected=found.rows[0].hid;
  return [...new Set(texts)].join(' ');
}

// ------------------------------------------------------------------ schedule

export function weekDays(context){
  const today=assistantDayBase(context.now);
  return (assistantQueryWeek(context.data,context.settings)?.days || []).filter(day=>day.dayBase>=today).slice(0,7);
}
// Rows that start in the hours that were asked. Something from before belongs to
// them when most of it does, or when one moment was asked ("at 3").
function inHours(row,day,scope){
  if(!scope.hours)return true;
  const [from,to]=hoursOf(scope).map(minute=>new Date(day.dayBase).setHours(0,minute,0,0));
  return row.start<to && (row.start>=from ? row.end>from : scope.at!=null ? row.end>from : (row.end-from)*2>row.end-row.start);
}
const kindOf=row=>isEventItem(row.habit)?'event':row.habit?.type==='task'?'task':'habit';
const listRows=(rows,now)=>sayList(rows.slice(0,8).map(row=>row.name+(row.start<=now?' now':' at '+clockAt(row.start)))
  .concat(rows.length>8?[(rows.length-8)+' more']:[]));
const openRows=(day,scope,kinds,context)=>assistantQueryDayRows(day,context.data).filter(row=>inHours(row,day,scope)
  && (!kinds.length || kinds.includes(kindOf(row))) && !(day.isToday && (row.end<=context.now || completedToday(row.habit,context.now))));
const UNREAD='I could not read your plan. Open Tings once, then ask again.', SCOPE='Ask about today or a day in the next six days.';
const kindsText=kinds=>sayList(kinds.map(kind=>kind+'s'));

// "What's on tomorrow afternoon?", "What's left today?", "Anything on Friday?"
// `edge` asks only for the first or the last thing of the day.
export function answerDay(scope,context,{kinds=[],left=false,many=false,edge=null,level='',topic=''}={}){
  const now=context.now, week=weekDays(context);
  if(!week.length)return UNREAD;
  const wanted=scope.days || (scope.week ? week.map(row=>row.dayBase) : [assistantDayBase(now)]);
  const days=week.filter(row=>wanted.includes(row.dayBase));
  if(days.length!==wanted.length)return SCOPE;
  if(level || topic)return answerSome(days,scope,context,kinds,level || topic,row=>level ? assistantPriorityFacts(row.habit).priorityRank<=(level==='urgent' ? 0 : 1) : hasTopic(row.habit,topic));
  if(days.length>2)return answerWeek(context,days,scope,kinds);
  return days.map(row=>{
    const label=dayLabel(row.dayBase,now), rows=openRows(row,scope,kinds,context), when=sayHours(scope,label);
    const what=kinds.length ? kindsText(kinds)+' are' : left ? 'else is' : 'is';
    if(!rows.length)return (kinds.length?'No '+what:row.isToday && !scope.hours ? 'Nothing else is' : 'Nothing '+what)+' planned '+when+'.';
    if(edge){
      const one=edge==='last' ? rows.reduce((a,b)=>b.end>a.end ? b : a) : rows[0];
      return 'The '+edge+(kinds.length===1 ? ' '+kinds[0] : ' thing')+' '+when+' is '+one.name+(one.start<=now ? ', on now' : ' at '+clockAt(one.start))+(edge==='last' ? ', until '+clockAt(one.end) : '')+'.';
    }
    const free=!scope.hours && !kinds.length && computeDayFreeGaps(row,context.settings,now).totalFreeMinutes;
    return sentence(when)+(many ? ' you have '+rows.length+' '+(kinds.length===1 ? kinds[0] : 'item')+(rows.length===1 ? '' : 's')+': ' : left?' you have left: ':': ')+listRows(rows,now)+'.'+(free?' You have '+sayLength(free)+' free.':'');
  }).join(' ');
}
// "Anything important tomorrow?" is what has one of the two highest priorities,
// and "any work stuff today?" what has that topic.
const sameTopic=name=>name.toLowerCase().replace(/s$/,'');
const hasTopic=(h,topic)=>normalizeTopics(h.topics).some(name=>sameTopic(name)===sameTopic(topic));
function answerSome(days,scope,context,kinds,label,fits){
  const now=context.now, seen=new Set(), when=days.length>2 ? 'in the next seven days' : sayList(days.map(day=>sayHours(scope,dayLabel(day.dayBase,now))));
  const rows=days.flatMap(day=>openRows(day,scope,kinds,context)).filter(row=>fits(row) && !seen.has(row.hid) && seen.add(row.hid));
  return rows.length ? sentence(when)+', '+label+': '+sayList(rows.slice(0,8).map(row=>row.name+(row.start<=now ? ' now' : days.length>1 ? ' '+atText(row.start,now) : ' at '+clockAt(row.start))))+'.'
    : (/^[a-z]/.test(label) ? 'Nothing '+label : 'Nothing with the topic '+label)+' is planned '+when+'.';
}
// The topic a question names, as in "any work stuff" and "anything for home".
// Returns it with the question without it, or null.
export function topicIn(q,data){
  const names=[...new Set(assistantHabitRows(data).flatMap(row=>normalizeTopics(row.habit.topics)))].sort((a,b)=>b.length-a.length);
  for(const name of names){
    const word=sameTopic(name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'s?', thing='(?:things?|stuff|items?|tasks?|habits?|events?|meetings?|to-?dos?|chores?)';
    const hit=q.match(new RegExp(`(?:^| )(?:${word}(?:[- ]related)?(?= ${thing}(?: |$))|(?:for|under|about|related to|tagged)(?: the)? ${word}(?= |$)(?: topic)?|(?<=\\b(?:any|what|which|my|some|do i have|have i got) )${word}(?= (?:is|are|do i|have i|for|on|today|tonight|tomorrow|this|planned|left)(?: |$)))`));
    if(hit)return {name,rest:(q.slice(0,hit.index)+' '+q.slice(hit.index+hit[0].length)).replace(/\s+/g,' ').trim()};
  }
  return null;
}
const leftToday=context=>{const day=weekDays(context).find(row=>row.isToday);return day && openRows(day,{},[],context);};
// "What's the quickest thing on my list?"
export function answerSize(context,size){
  const rows=(leftToday(context) || []).filter(row=>!isEventItem(row.habit)).sort((a,b)=>(a.habit.durationMinutes-b.habit.durationMinutes)*(size==='longest' ? -1 : 1));
  return rows.length ? 'The '+size+' thing left today is '+rows[0].name+', '+sayLength(rows[0].habit.durationMinutes)+'.' : 'Nothing else is planned today.';
}
// "What can wait?" is on today's plan, and is not due, late, important or an event.
export function answerWait(context){
  const rows=leftToday(context), now=context.now;
  if(!rows?.length)return 'Nothing else is planned today.';
  const names=[...new Set(rows.filter(row=>!isEventItem(row.habit) && assistantPriorityFacts(row.habit).priorityRank>=2 && !(assistantHabitOverdueFacts(row.habit,now).dueInDays<=0)).map(row=>row.name))];
  return names.length ? sayList(names.slice(0,8))+' can wait. '+(names.length===1 ? 'It is' : 'They are')+' planned today, but not due yet.' : 'Everything left today is due, late or important.';
}
export function answerBusiest(context){
  const now=context.now, days=weekDays(context).map(day=>({label:dayLabel(day.dayBase,now),rows:openRows(day,{},[],context)})).map(({label,rows})=>({label,n:rows.length,minutes:Math.round(rows.reduce((sum,row)=>sum+(row.end-Math.max(row.start,now))/60000,0))})).sort((a,b)=>b.minutes-a.minutes);
  return days[0]?.n ? sentence(days[0].label)+' is the busiest, with '+days[0].n+(days[0].n===1 ? ' thing' : ' things')+' for '+sayLength(days[0].minutes)+'.'+(days[1]?.n ? ' Then '+days[1].label+', with '+sayLength(days[1].minutes)+'.' : '') : 'Nothing is planned in the next seven days.';
}
// "How long will everything take?"
export function answerLoad(scope,context){
  const now=context.now, day=weekDays(context).find(row=>scope.days ? row.dayBase===scope.days[0] : row.isToday), rows=day && openRows(day,scope,[],context);
  if(!rows)return SCOPE;
  const label=dayLabel(day.dayBase,now), minutes=Math.round(rows.reduce((sum,row)=>sum+(row.end-Math.max(row.start,now))/60000,0));
  return rows.length ? sentence(label)+' you have '+rows.length+(rows.length===1 ? ' thing' : ' things')+(day.isToday ? ' left' : '')+'. Together '+(rows.length===1 ? 'it takes ' : 'they take ')+sayLength(minutes)+'.' : 'Nothing '+(day.isToday ? 'else ' : '')+'is planned '+label+'.';
}
// "Do I have any conflicts this week?" Two events at the same time.
export function answerConflicts(scope,context){
  const now=context.now, week=weekDays(context), days=scope.days ? week.filter(day=>scope.days.includes(day.dayBase)) : week, said=[];
  if(!week.length)return UNREAD;
  if(scope.days && days.length!==scope.days.length)return SCOPE;
  for(const day of days){
    const rows=assistantQueryDayRows(day,context.data).filter(row=>isEventItem(row.habit) && row.end>now).sort((a,b)=>a.start-b.start);
    rows.forEach((a,i)=>{for(const b of rows.slice(i+1))if(b.start<a.end)said.push(a.name+' and '+b.name+' overlap '+atText(b.start,now)+'.');});
  }
  return said.length ? said.slice(0,5).join(' ') : 'No events overlap '+(scope.days ? sayList(days.map(day=>dayLabel(day.dayBase,now))).replace(/^(?=[A-Z])/,'on ') : 'in the next seven days')+'.';
}
// "What's my streak?" without a name: the longest ones.
export function answerStreaks(context){
  const runs=speakable(context.data).filter(row=>row.habit.type==='keepup' && !isEventItem(row.habit)).map(row=>({name:row.name,n:Number(currentRun(row.habit).num) || 0})).filter(row=>row.n>1).sort((a,b)=>b.n-a.n);
  return runs.length ? 'Your longest streak'+(runs.length===1 ? ' is ' : 's are ')+sayList(runs.slice(0,5).map(row=>row.name+' with '+row.n))+'.' : 'You have no streak of two or more right now. Each habit starts one when you do it on time.';
}
// "What habits do I have?" and "List my tasks"
export function answerList(kind,context){
  const now=context.now, rows=speakable(context.data).filter(row=>isEventItem(row.habit)
    ? kind==='event' && nextOccurrence(row.habit,now) : kind===(row.type==='task'?'task':'habit') && isOpen(row));
  if(!rows.length)return 'You have no '+(kind==='habit'?'':kind==='task'?'open ':'upcoming ')+kind+'s.';
  if(kind==='event')rows.sort((a,b)=>nextOccurrence(a.habit,now).start-nextOccurrence(b.habit,now).start);
  if(kind==='task')rows.sort((a,b)=>(a.habit.dueDate ?? Infinity)-(b.habit.dueDate ?? Infinity));
  const name=row=>row.name+(kind==='event' ? ' '+atText(nextOccurrence(row.habit,now).start,now) : kind==='task' && row.habit.dueDate!=null
    ? (row.habit.dueDate<assistantDayBase(now) ? ', overdue' : ' due '+dayLabel(row.habit.dueDate,now)) : '');
  const count=rows.length+' '+(kind==='task'?'open ':kind==='event'?'upcoming ':'')+kind+(rows.length===1?'':'s');
  return 'You have '+count+': '+sayList(rows.slice(0,10).map(name).concat(rows.length>10?[(rows.length-10)+' more']:[]))+'.';
}
// More than two days: how much is on each. One kind, or part of each day: what.
export function answerWeek(context,days=weekDays(context),scope={},kinds=[]){
  const now=context.now;
  if(!days.length)return UNREAD;
  if(kinds.length || scope.hours){
    const seen=new Set(), rows=days.flatMap(day=>openRows(day,scope,kinds,context)).filter(row=>!seen.has(row.hid) && seen.add(row.hid));
    const when=sayHours(scope,'in those days').replace(/^in those days /,'');
    if(!rows.length)return 'No '+(kinds.length ? kindsText(kinds)+' are' : 'items are')+' planned '+(scope.hours ? when+' ' : '')+(scope.week ? 'in the next seven days' : 'on those days')+'.';
    return (scope.week ? 'In the next seven days' : 'On those days')+(scope.hours ? ' '+when : '')+': '+sayList(rows.slice(0,8).map(row=>row.name+(row.start<=now ? ' now' : ' '+atText(row.start,now))).concat(rows.length>8 ? [(rows.length-8)+' more'] : []))+'.';
  }
  return (scope.week || !scope.days ? 'Your week: ' : 'You have ')+sayList(days.map((day,i)=>{
    const count=assistantQueryDayRows(day,context.data).length;
    return (count?count+(i?'':count===1?' item':' items'):'nothing')+' '+dayLabel(day.dayBase,now);
  }))+'.';
}
export function answerNextDue(context){
  const now=context.now, next=speakable(context.data).filter(row=>row.type==='task' && !isEventItem(row.habit) && row.habit.dueDate!=null && !isTaskDone(row.habit) && row.habit.dueDate>=assistantDayBase(now)).sort((a,b)=>a.habit.dueDate-b.habit.dueDate);
  return next.length ? 'The next deadline is '+next[0].name+', '+dayLabel(next[0].habit.dueDate,now)+'.' : 'Nothing else has a due date.';
}
export function answerDue(scope,context){
  const now=context.now, today=assistantDayBase(now), days=scope.days || (scope.hours ? [today] : null), one=days?.length===1 && !scope.until ? days[0] : null;
  const tasks=speakable(context.data).filter(row=>row.type==='task' && !isEventItem(row.habit) && row.habit.dueDate!=null && !isTaskDone(row.habit))
    .sort((a,b)=>a.habit.dueDate-b.habit.dueDate);
  const late=tasks.filter(row=>assistantDayBase(row.habit.dueDate)<today);
  const monday=assistantAddCalendarDays(today,8-(new Date(today).getDay() || 7));
  const from=scope.nextWeek?monday:today, end=scope.nextWeek?assistantAddCalendarDays(monday,6):assistantAddCalendarDays(today,scope.week?6:30);
  const rows=tasks.filter(row=>{
    const base=assistantDayBase(row.habit.dueDate);
    return days ? days.includes(base) : base>=from && base<=end;
  });
  const label=one!=null ? dayLabel(one,now) : scope.until ? scope.until.lead+' '+dayLabel(scope.until.base,now) : days ? sayList(days.map(day=>dayLabel(day,now))).replace(/ and (?=[^,]*$)/,' or ') : scope.week ? 'this week' : scope.nextWeek ? 'next week' : 'in the next 30 days';
  let text=rows.length ? (one!=null
    ? sayList(rows.map(row=>row.name))+(rows.length===1?' is':' are')+' due '+label+'.'
    : 'Due '+(days && scope.until ? label : days ? sayList(days.map(day=>dayLabel(day,now))) : scope.week?'this week':scope.nextWeek?'next week':'soon')+': '+sayList(rows.slice(0,8).map(row=>row.name+' '+dayLabel(row.habit.dueDate,now)).concat(rows.length>8?[(rows.length-8)+' more']:[]))+'.')
    : 'Nothing is due '+label+'.';
  if(late.length && !scope.nextWeek && (!days || days.includes(today)))text+=' Overdue: '+sayList(late.slice(0,5).map(row=>row.name).concat(late.length>5?[(late.length-5)+' more']:[]))+'.';
  return text;
}
export function answerOverdue(context,kinds=[],count=false){
  const rows=[...new Set((kinds.length ? kinds : [undefined]).flatMap(kind=>(assistantAnswerItems({query:'list',status:'overdue',kind},context).items || []).map(row=>row.name)))];
  if(!rows.length)return (kinds.length ? 'No '+kindsText(kinds)+' are' : 'Nothing is')+' overdue.';
  const names=sayList(rows.slice(0,8).concat(rows.length>8?[(rows.length-8)+' more']:[])), be=rows.length===1 ? ' is' : ' are';
  return count && rows.length>1 ? rows.length+' '+(kinds.length===1 ? kinds[0] : 'item')+'s are overdue: '+names+'.' : names+be+' overdue.';
}
// "What did I do yesterday?" Null when the question is something else.
const SPAN={two:2,three:3,four:4,five:5,six:6,seven:7,few:3,'couple of':2};
const DID=new RegExp(`^(?:how did i do|(what|which|how many)(?: all| (task|habit|thing|item)s?)? (?:did|have) i (?:already )?(?:do|done|finish|finished|complete|completed|get done|got done|gotten done|accomplish|accomplished))(?: so far)?(?: (?:(?:in|over|during|for|on) )?(${PAST_DAY}|this week|(?:this|last) month|(?:the )?(?:last|past) (?:week|weekend|month|(?:\\d+|two|three|four|five|six|seven|few|couple of) days)|(?:the|this) weekend))?(?: so far)?$`);
export function answerDone(q,context){
  const said=q.match(DID);
  if(!said || !said[3] && /^how did/.test(q))return null;
  const kind=/task|habit/.test(said[2]) ? said[2] : null, when=said[3] || 'today', {from,to,label}=pastDays(when,context.now);
  const names=speakable(context.data).filter(row=>!isEventItem(row.habit) && (!kind || kindOf(row)===kind) && doneLogs(row.habit).some(ts=>ts>=from && ts<to)).map(row=>row.name);
  if(!names.length)return (kind ? 'No '+kind+'s are' : 'Nothing is')+' marked done '+label+'.';
  return sentence(label)+' you did '+(said[1]==='how many' ? names.length+' '+(kind || 'thing')+(names.length===1 ? '' : 's')+': ' : '')+sayList(names.slice(0,8).concat(names.length>8 ? [(names.length-8)+' more'] : []))+'.';
}
// {from, to, label} of a time that has been.
function pastDays(when,now){
  const today=assistantDayBase(now), at=new Date(today), weekday=(at.getDay()+6)%7, back=(days,length,label)=>({from:assistantAddCalendarDays(today,-days),to:length>days ? now+1 : assistantAddCalendarDays(today,length-days),label});
  if(/month$/.test(when)){
    const first=n=>new Date(at.getFullYear(),at.getMonth()-n,1).getTime();
    return /^this/.test(when) ? {from:first(0),to:now+1,label:'this month'} : {from:first(1),to:first(0),label:'last month'};
  }
  const count=when.match(/(\w+|couple of) days$/)?.[1], span=count && (SPAN[count] || Number(count)), name=when.match(/\b(sun|mon|tues|wednes|thurs|fri|satur)day$/)?.[1];
  if(span)return back(span-1,span,`in the last ${span} days`);
  if(/weekend/.test(when))return weekday>4 && !/last|past/.test(when) ? back(weekday-5,2,'this weekend') : back(weekday+2,2,'last weekend');
  if(when==='last week')return back(weekday+7,7,'last week');
  if(/week/.test(when))return back(6,7,'in the last 7 days');
  if(/yesterday|last night/.test(when))return back(1,1,'yesterday');
  const days=name ? (at.getDay()-['sun','mon','tues','wednes','thurs','fri','satur'].indexOf(name)+7)%7 || 7 : 0;
  return !days ? back(0,1,'today') : back(days,1,days===1 ? 'yesterday' : 'on '+new Date(assistantAddCalendarDays(today,-days)).toLocaleDateString('en-US',{weekday:'long'}));
}
const doneToday=context=>speakable(context.data).filter(row=>!isEventItem(row.habit)
  && doneLogs(row.habit).some(ts=>ts>=assistantDayBase(context.now) && ts<=context.now)).length;
export function answerProgress(context){
  const now=context.now, day=weekDays(context).find(row=>row.isToday), done=doneToday(context);
  const left=day ? assistantQueryDayRows(day,context.data).filter(row=>row.end>now && !isEventItem(row.habit) && !completedToday(row.habit,now)).length : 0;
  const late=answerOverdue(context);
  return (done?'You’ve done '+done+(done===1?' item':' items')+' today':'You haven’t finished anything yet today')+(left?', with '+left+' left':done?', and nothing is left':'')+'.'
    +(late==='Nothing is overdue.'?'':' '+late);
}
export function answerNext(context,kind){
  const now=context.now;
  if(kind==='event'){
    const found=speakable(context.data).filter(row=>isEventItem(row.habit)).map(row=>({row,at:nextOccurrence(row.habit,now)})).filter(entry=>entry.at).sort((a,b)=>a.at.start-b.at.start)[0];
    if(!found)return 'You have no upcoming events.';
    return found.at.start<=now ? found.row.name+' is on now, until '+clockAt(found.at.end)+'.' : 'Your next event is '+found.row.name+', '+atText(found.at.start,now)+'.';
  }
  const day=weekDays(context).find(row=>row.isToday);
  if(!day)return 'I could not read that day’s agenda.';
  const rows=openRows(day,{},kind ? [kind] : [],context), running=rows.find(row=>row.start<=now), next=rows.find(row=>row.start>now);
  if(running)return running.name+' is on now, until '+clockAt(running.end)+'.'+(next?' Next up is '+next.name+' at '+clockAt(next.start)+'.':'');
  return next ? 'Next up is '+next.name+' at '+clockAt(next.start)+'.' : 'Nothing else is scheduled today.';
}
export function answerToday(context){
  const now=context.now, day=weekDays(context).find(row=>row.isToday);
  if(!day)return 'I could not read today’s plan.';
  const all=assistantQueryDayRows(day,context.data);
  const rows=all.filter(row=>row.end>now && !completedToday(row.habit,now));
  const done=all.length-rows.length;
  if(!rows.length)return done ? 'Nothing else is planned today.' : 'Nothing is scheduled today.';
  const free=computeDayFreeGaps(day,context.settings,now).totalFreeMinutes;
  return 'Today you have '+rows.length+(rows.length===1?' item':' items')+(done?' left':'')+'. '
    +rows.map(row=>row.name+(row.start<=now?' now, until '+clockAt(row.end):' at '+clockAt(row.start))+'.').join(' ')
    +(free?' You have '+sayLength(free)+' free.':'');
}
// A short start to the day: what is left, what comes next, what is late.
export function answerBriefing(context){
  const now=context.now, day=weekDays(context).find(row=>row.isToday);
  if(!day)return null;
  const hour=new Date(now).getHours();
  const hello=hour<12?'Good morning.':hour<18?'Good afternoon.':'Good evening.';
  const today=assistantDayBase(now), done=doneToday(context);
  const rows=assistantQueryDayRows(day,context.data).filter(row=>row.end>now && !completedToday(row.habit,now));
  const late=speakable(context.data).filter(row=>row.type==='task' && !isEventItem(row.habit) && row.habit.dueDate!=null
    && assistantDayBase(row.habit.dueDate)<today && !isTaskDone(row.habit));
  const free=computeDayFreeGaps(day,context.settings,now).totalFreeMinutes;
  const parts=[hello];
  parts.push(rows.length ? 'You have '+rows.length+(rows.length===1?' thing':' things')+' left today: '
    +sayList(rows.slice(0,3).map(row=>row.name+(row.start<=now?' now':' at '+clockAt(row.start))).concat(rows.length>3?[(rows.length-3)+' more']:[]))+'.'
    : 'Nothing else is planned today.');
  if(done)parts.push('You’ve done '+done+' so far.');
  if(late.length)parts.push(late.length===1 ? late[0].name+' is overdue.' : late.length+' tasks are overdue.');
  if(free)parts.push('You have '+sayLength(free)+' free.');
  return parts.join(' ');
}

// -------------------------------------------------------------- free time only
// The lock screen can run this. It must never say the name of an item.

// Stretches of time, as people say them.
export const endClock=(ts,from,now)=>clockAt(ts)+(assistantDayBase(ts-1)===assistantDayBase(from) ? '' : ' '+sayDay(ts,now));
export const fromTo=(run,now)=>run.start<=now && run.end>now ? 'until '+endClock(run.end,now,now) : 'from '+clockAt(run.start)+' to '+endClock(run.end,run.start,now);
// "today from 3 PM to 6 PM and tomorrow from noon to 2 PM"
export function sayRuns(list,now,{day=true,max=3,longest=false}={}){
  const days=new Map();
  if(longest)list=list.filter(run=>!list.some(other=>other!==run && assistantDayBase(Math.max(other.start,now))===assistantDayBase(Math.max(run.start,now)) && (other.end-other.start>run.end-run.start || other.end-other.start===run.end-run.start && other.start<run.start)));
  for(const run of list){
    const key=assistantDayBase(Math.max(run.start,now));
    days.set(key,[...(days.get(key) || []),fromTo(run,now)]);
  }
  const parts=[...days].slice(0,max).map(([key,texts])=>{
    const spans=sayList(texts.slice(0,3));
    return day ? /^until/.test(spans) && key===assistantDayBase(now) ? 'now '+spans : sayDay(key,now)+' '+spans : spans;
  });
  return sayList(parts);
}
// Free time inside other hours, such as dry weather or an open shop.
// `hoursOn` gives those hours for one day, `need` is the shortest useful time.
export function freeDuring(context,hoursOn,need,days=null){
  const {now,settings}=context, out=[];
  for(const day of weekDays(context)){
    if(days && !days.includes(day.dayBase))continue;
    const hours=hoursOn(day.dayBase);
    if(hours.length)for(const gap of computeDayFreeGaps(day,settings,now).gaps)for(const run of hours){
      const start=Math.max(gap.start,run.start), end=Math.min(gap.end,run.end);
      if(end-start>=need)out.push({start,end});
    }
  }
  return out;
}

const RETRY='Please give a time like 5 PM, a range like 2 to 4 PM, or say all day.';
const LIFE={breakfast:540,lunch:780,school:960,work:1020,dinner:1200};
const BEFORE_LIFE={breakfast:480,lunch:720,school:510,work:540,dinner:1080};
// Keep "12 PM" here so a range reads the same way on both sides.
const clock=minute=>((minute%1440)+1440)%1440===720 ? '12 PM' : sayClock(minute);

function freeWeek(context){
  return weekDays(context).map(day=>({day,label:dayLabel(day.dayBase,context.now),...computeDayFreeGaps(day,context.settings,context.now)}));
}
const stampIn=(day,minute)=>new Date(day.dayBase).setHours(0,minute,0,0);
function clip(gaps,from,to){
  return gaps.map(gap=>({start:Math.max(gap.start,from),end:Math.min(gap.end,to)})).filter(gap=>gap.end-gap.start>=60000);
}
const spanText=(gap,day)=>clock((gap.start-day.dayBase)/60000>=1440?1440:minuteOf(gap.start))+' to '+(gap.end>=stampIn(day,1440)?'midnight':clock(minuteOf(gap.end)));
function gapsText(gaps,day){
  const useful=gaps.filter(gap=>gap.end-gap.start>=15*60000), shown=useful.slice(0,4);
  return shown.length ? sayList(shown.map(gap=>spanText(gap,day)).concat(useful.length>4?[(useful.length-4)+' more']:[])) : '';
}
const minutesIn=gaps=>Math.round(gaps.reduce((sum,gap)=>sum+(gap.end-gap.start)/60000,0));

export function availability(text,context){
  const now=context.now, today=assistantDayBase(now);
  let q=tidy(typeof assistantNormalizeVoiceTypos==='function'?assistantNormalizeVoiceTypos(text):text).toLowerCase()
    .replace(/\s*[–—]\s*/g,' to ').replace(/(\d|[ap]m)\s*-\s*(\d)/g,'$1 to $2').replace(/[,?!]/g,' ').replace(/\s+/g,' ').trim();
  if(/\b(?:yesterday|last week|next month|last month)\b/.test(q))return NEXT_SIX;
  const pull=re=>{
    const match=q.match(re);
    if(match)q=(q.slice(0,match.index)+' '+q.slice(match.index+match[0].length)).replace(/\s+/g,' ').trim();
    return match;
  };
  q=q.replace(/\btime (?:for|to) (?!\d|an? (?:hour|half|minute|couple|few))(?!(?:today|tomorrow|tonight)\b).+?(?=\s(?:today|tomorrow|tonight|this|next|at|on|from|between|after|before|in|for)\b|$)/,'time');
  const weekly=!!pull(/\b(?:this week|(?:the )?(?:next|coming) (?:7|seven) days|the week ahead|the week)\b/);
  const weekend=!!pull(/\b(?:(?:on |over )?(?:this |the )?(?:coming )?weekend)\b/);
  const delayed=pull(new RegExp(`\\bin (?:half an hour|an hour and a half|${MANY} (?:minutes?|mins?|hours?|hrs?))\\b`));
  const length=pull(new RegExp(`\\b(?:for )?(?:at least )?(half an hour|an hour and a half|${MANY}(?:\\.\\d+)?(?: and a half)? (?:minutes?|mins?|hours?|hrs?)(?: (?:and )?(?:a half|${MANY} (?:minutes?|mins?)))?)\\b`));
  const duration=length ? assistantParseDuration(length[1].replace(/^a couple of/,'2').replace(/^a few/,'3')) : null;
  if(length && !duration)return RETRY;
  // Times first: "2 to 4 tomorrow" must not lose its "2" to a date.
  const range=pull(new RegExp(`\\b(?:between |from |at )?(${CLOCK_ANY}) (?:to|until|till|through|and) (${CLOCK_ANY})\\b(?! (?:minutes?|hours?))`));
  const bounds={};
  for(let i=0;i<2 && !range;i++){
    const match=pull(new RegExp(`\\b(?:and |any ?time )?(after|before|by|until|from|since) (${CLOCK_ANY}|breakfast|lunch|school|work|dinner)\\b(?: onwards?)?`));
    if(match)bounds[/^(?:after|from|since)$/.test(match[1])?'after':'before']=match[2];
  }
  const at=range || bounds.after || bounds.before ? null
    : pull(new RegExp(`\\b(?:at |around |about |starting at )${CLOCK_ANY}\\b`)) || pull(new RegExp(`\\b${CLOCK_SURE}(?=\\s|$)`));
  const nextFree=pull(/\bnext (?:free|open|available|opening|slot|gap)\b/);
  const rightNow=pull(/\b(?:right now|just now|at the moment|currently|now)\b/);
  const later=pull(/\blater\b/);
  const tonight=pull(/\btonight\b/);
  const saidDay=pull(new RegExp(`(?:^|\\s)(?:on |for )?(the \\d{1,2}(?:st|nd|rd|th)|(?:the )?${DAY})(?=\\s|$)`))?.[1];
  const part=tonight ? 'night' : pull(new RegExp(`\\b(?:(?:in|during|this|at)\\s(?:the )?|the |this )?(${PART})\\b`))?.[1];
  // "Time for a walk tomorrow at 6": what the time is for does not matter.
  q=q.replace(/\b(?:how much|how long|how busy|how about|what about|am i|are we|i'm|will i be|when's|what's|whats|when|what|time|times|is|my|me|i|have|got|do|does|any|anything|something|can|could|you|check|show|tell|find|see|please|free|available|availability|open|opening|openings|slot|slots|space|busy|for|on|in|at|over|during|all day|the whole day|the|a|an|and|if|today's|today|next|hour|meeting|call|tings)\b/g,' ').replace(/\s+/g,' ').trim();
  if(q)return RETRY;

  const week=freeWeek(context);
  if(weekly && !saidDay || weekend){
    if(!week.length || !weekend && week.length!==7)return 'I couldn’t read the full seven-day plan.';
    const days=weekend ? week.filter(({day})=>[0,6].includes(new Date(day.dayBase).getDay())) : week;
    return overDays(days,{range,bounds,at,part,duration,weekend},context);
  }
  if(nextFree){
    for(const row of week){
      const gap=row.gaps.find(open=>open.end-Math.max(open.start,now)>=(duration || 30)*60000);
      if(gap)return gap.start<=now+5*60000 ? 'You’re free now, until '+(gap.end>=stampIn(row.day,1440)?'midnight':clock(minuteOf(gap.end)))+'.'
        : 'Your next opening is '+row.label+', '+spanText(gap,row.day)+'.';
    }
    return 'I found no opening like that in the next seven days.';
  }
  let base=saidDay ? spokenDay(saidDay,now) : today;
  if(delayed){
    const wait=assistantParseDuration(delayed[0].slice(3).replace(/^a couple of/,'2').replace(/^a few/,'3'));
    if(!wait || saidDay || range || at)return RETRY;
    const start=now+wait*60000;
    return yesNo(start,start+(duration || 60)*60000,week,context);
  }
  const row=week.find(({day})=>day.dayBase===base);
  if(!row)return base==null || base<today || base>assistantAddCalendarDays(today,6) ? NEXT_SIX : 'I could not read that day’s plan.';
  const isToday=base===today, settle=text=>{
    const read=readClock(text);
    return read && settleClock(read,{today:isToday,now,part:part || null});
  };
  if(rightNow || later){
    if(range || at || saidDay && !isToday)return RETRY;
    if(later)return within(row,Math.max(now,stampIn(row.day,0)),stampIn(row.day,1440),'later today',duration);
    const open=row.gaps.find(gap=>gap.start<=now+5*60000 && gap.end>now);
    if(open)return 'Yes, you’re free until '+(open.end>=stampIn(row.day,1440)?'midnight':clock(minuteOf(open.end)))+'.';
    const next=row.gaps[0];
    return 'You’re busy right now.'+(next?' You’re free at '+clock(minuteOf(next.start))+'.':' There’s no free time left today.');
  }
  if(range){
    const times=readRange(range[1],range[2],{today:isToday,now,part});
    if(!times)return RETRY;
    return yesNo(stampIn(row.day,times[0]),stampIn(row.day,times[1]),week,context,times);
  }
  if(at){
    let start=settle(at[0].replace(/^(?:at|around|about|starting at) /,''));
    if(start==null)return RETRY;
    // Midnight ends the day people mean.
    if(start===0)return yesNo(stampIn(row.day,1440),stampIn(row.day,1440+(duration || 60)),week,context);
    return yesNo(stampIn(row.day,start),stampIn(row.day,start+(duration || 60)),week,context,[start,start+(duration || 60)]);
  }
  if(part || bounds.after || bounds.before){
    const read=(text,table)=>text==null ? null : table[text] ?? settle(text);
    const after=read(bounds.after,LIFE), before=read(bounds.before,BEFORE_LIFE);
    if(bounds.after && after==null || bounds.before && before==null)return RETRY;
    const from=after ?? (part?PARTS[part][0]:0), to=before!=null && before>from ? before : part && before==null && after==null ? PARTS[part][1] : before==null ? 1440 : null;
    if(to==null)return RETRY;
    const name=dayLabel(base,now);
    const label=part && after==null && before==null ? name==='today' ? part==='night'?'tonight':'this '+part : name+' '+part
      : name+(after!=null?' after '+clock(after):'')+(before!=null?(after!=null?' and':'')+' before '+clock(before):'');
    return within(row,stampIn(row.day,from),stampIn(row.day,to),label,duration);
  }
  if(duration)return within(row,stampIn(row.day,0),stampIn(row.day,1440),dayLabel(base,now),duration);
  const label=dayLabel(base,now), spans=gapsText(row.gaps,row.day);
  if(!row.totalFreeMinutes)return sentence(label)+' has no time open.';
  return sentence(label)+' has '+sayLength(row.totalFreeMinutes)+' open'+(spans?': '+spans:'')+'.';
}

function within(row,from,to,label,duration){
  const gaps=clip(row.gaps,from,to), free=minutesIn(gaps);
  if(to<=from)return 'That time has passed.';
  if(duration){
    const fits=gaps.filter(gap=>gap.end-gap.start>=duration*60000);
    if(fits.length)return 'Yes, you have '+sayLength(duration)+' '+label+': '+gapsText(fits,row.day)+'.';
    const longest=Math.round(Math.max(0,...gaps.map(gap=>gap.end-gap.start))/60000);
    return longest ? 'No, you don’t have '+sayLength(duration)+' in a row '+label+'. The longest is '+sayLength(longest)+'.' : 'You have no free time '+label+'.';
  }
  if(!free)return 'You have no free time '+label+'.';
  if(free>=Math.round((to-Math.max(from,row.windowStart ?? from))/60000)-1 && gaps.length===1)return 'You’re completely free '+label+'.';
  const spans=gapsText(gaps,row.day);
  return 'You have '+sayLength(free)+' free '+label+(spans?': '+spans:'')+'.';
}

// "Am I busy at 3?" wants a yes when there is something.
export const whenBusy=say=>/^No, you’re busy/.test(say) ? say.replace('No, ','Yes, ') : say.replace(/^Yes, (?=you’re free|you have )/,'No, ').replace(/^You’re (completely )?free/,'No, you’re $1free').replace(/^You’re busy/,'Yes, you’re busy').replace(/^You have no free time/,'Yes, you have no free time');
function yesNo(from,to,week,context,minutes){
  const now=context.now, day=week.find(row=>from>=row.day.dayBase && from<stampIn(row.day,1440));
  if(!day)return NEXT_SIX;
  const [start,end]=minutes || [minuteOf(from),minuteOf(from)+Math.round((to-from)/60000)];
  // A clock change can make a time that does not exist on this day.
  if(to<=from || minuteOf(from)!==start || minuteOf(to)!==end%1440)return RETRY;
  if(from<now)return 'That start time has passed. Try a later time or say tomorrow.';
  const gaps=[...day.gaps];
  if(to>stampIn(day.day,1440)){
    const next=week.find(row=>row.day.dayBase===stampIn(day.day,1440));
    if(!next)return 'That range goes beyond the current plan.';
    gaps.push(...next.gaps);
  }
  const label=clock(start)+' to '+clock(end)+' '+dayLabel(day.day.dayBase,now);
  const open=minutesIn(clip(gaps,from,to)), total=Math.round((to-from)/60000);
  if(open>=total)return 'Yes, you’re free from '+label+'.';
  if(!open)return 'No, you’re busy from '+label+'.';
  return 'Only '+sayLength(open)+' '+(open===1 || open===60?'is':'are')+' free from '+label+'.';
}

function overDays(days,{range,bounds,at,part,duration,weekend},context){
  const scope=weekend?'this weekend':'over the next seven days';
  if(!range && !at && !part && !bounds.after && !bounds.before && !duration){
    if(weekend)return sayList(days.map(({label,totalFreeMinutes})=>(totalFreeMinutes?sayLength(totalFreeMinutes):'no time')+' '+label)).replace(/^/,'You have ')+' free this weekend.';
    const total=days.reduce((sum,row)=>sum+row.totalFreeMinutes,0);
    return 'You have '+sayLength(total)+' free over the next seven days starting today. '
      +days.map(row=>sayLength(row.totalFreeMinutes)+' '+row.label).join(', ')+'.';
  }
  const settings={today:false,now:context.now,part:part || null};
  if(range || at){
    let times;
    if(range)times=readRange(range[1],range[2],settings);
    else{
      const read=readClock(at[0].replace(/^(?:at|around|about|starting at) /,''));
      const start=read && settleClock(read,settings);
      times=start==null ? null : [start,start+(duration || 60)];
    }
    if(!times)return RETRY;
    if(times[1]>1440)return 'For an overnight range, please give a specific day.';
    const matches=days.filter(({day,gaps})=>{
      const a=stampIn(day,times[0]), b=stampIn(day,times[1]);
      return a>=context.now && gaps.some(gap=>gap.start<=a && gap.end>=b);
    });
    const label=clock(times[0])+' to '+clock(times[1]);
    return matches.length ? 'You’re free from '+label+' '+sayList(matches.map(row=>row.label))+'.' : 'You have no openings from '+label+' '+scope+'.';
  }
  const read=(text,table)=>{
    if(text==null)return null;
    const found=readClock(text);
    return table[text] ?? (found && settleClock(found,settings));
  };
  const after=read(bounds.after,LIFE), before=read(bounds.before,BEFORE_LIFE);
  const from=after ?? (part?PARTS[part][0]:0), to=before ?? (part && after==null?PARTS[part][1]:1440);
  if(bounds.after && after==null || bounds.before && before==null || to<=from)return RETRY;
  const matches=days.map(row=>({...row,open:clip(row.gaps,stampIn(row.day,from),stampIn(row.day,to)).filter(gap=>gap.end-gap.start>=(duration || 15)*60000)})).filter(row=>row.open.length);
  if(!matches.length)return 'No matching openings '+(weekend?scope:'in the next seven days')+'.';
  return 'You have openings '+sayList(matches.map(row=>row.label))+'.';
}
