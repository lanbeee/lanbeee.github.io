// Phone reminders by voice: "remind me the day before", "set the gym reminder to
// 6", "remind me tomorrow at 9". Tings can remind when an item starts or some time
// before it, and for a task with a due date also on that day, or 1, 2 or 7 days
// before it, at any time. Anything else is asked or said, never guessed.
import {phrases, readClock, readWhen, sayClock, sayDay, sayLength, settleClock} from './words.js';

const {CLOCK_ANY,MANY}=phrases;
const KIND='(?:phone |push )?(?:reminder|alarm|alert|notification)s?';
const HOURS={morning:540,afternoon:840,evening:1080,night:1200};
const AT=`(?:,? (?:(?:at |around )?(${CLOCK_ANY})|in the (morning|afternoon|evening)))?`;
const AHEAD=new RegExp(`^(?:(${MANY}|an?|half an?) (minutes?|mins?|hours?|hrs?|days?|weeks?)|(?:the )?(day|night|evening|morning)) (?:before|earlier|ahead|prior|in advance)(?: (?:it|that|then|it starts|it's due|the start|the event))?${AT}$`);
const THAT_DAY=new RegExp(`^(?:when it(?:'s| is) due|(?:on )?(?:the|that|the same) (?:due date|day)(?: it's due)?|the morning of)${AT}$`);
const QUESTION=/^(?:what|when|where|who|how|why|if|whether|which)\b/;

// "The day before at 9" -> {days:1, minute:540}. Null when the words are not a time.
function timing(words,now){
  const s=words.replace(/^(?:for|to|and|,) /,'').trim();
  if(!s || /^(?:again|please|it)$/.test(s))return {};
  if(/^(?:when it(?:'s)? (?:starts|time|planned)|at the start|on time|when i should start)$/.test(s))return {start:true};
  const clock=(said,part)=>{const read=said && readClock(said);return read ? settleClock(read,{today:false,now}) : part ? HOURS[part] : null;};
  const ahead=s.match(AHEAD), same=!ahead && s.match(THAT_DAY);
  if(ahead){
    const [,many,unit,part,said,half]=ahead, minute=clock(said,half);
    if(part)return {days:1,minute:minute ?? (part==='night' || part==='evening' ? HOURS[part] : null)};
    const count=/^half/.test(many) ? .5 : /^an?$/.test(many) ? 1 : Number(many) || assistantParseNumberPhrase(many) || (/couple/.test(many) ? 2 : /few/.test(many) ? 3 : 0);
    if(!count)return null;
    return /^d|^w/.test(unit) ? {days:count*(unit[0]==='w' ? 7 : 1),minute} : {minutes:Math.round(count*(unit[0]==='h' ? 60 : 1)),minute};
  }
  if(same)return {days:0,minute:clock(same[1],same[2]) ?? (/^the morning/.test(s) ? HOURS.morning : null)};
  const when=readWhen(new RegExp(`^${CLOCK_ANY}$`).test(s) ? 'at '+s : s.replace(/,/g,''),now);
  if(!when || when.length || when.bound==='after')return null;
  return {day:when.guessedDay || /^(?:in )?the (?:morning|afternoon|evening)$/.test(s) ? null : when.day,minute:when.minute ?? HOURS[when.part] ?? null,part:s.match(/\b(?:morning|afternoon|evening|night)\b/)?.[0] || (/\btonight\b/.test(s) ? 'night' : null),clock:s.match(new RegExp(`(?:^|\\s)(${CLOCK_ANY})$`))?.[1],soon:when.delay};
}
// "Tomorrow morning at nine", "two days before": a time for a reminder and nothing else.
export const isReminderTime=text=>/\S/.test(text) && Object.values(timing(text.toLowerCase().trim(),Date.now()) || {}).some(value=>value!=null && value!==false);
// The item and the time, in either order: "the rent tomorrow at 9", "tomorrow about the rent".
function split(rest,now){
  const words=rest.split(' ').filter(Boolean);
  for(let i=0;i<=words.length;i++){
    const tail=words.slice(i).join(' '), when=timing(tail,now);
    // "The dentist one" is not one o'clock.
    if(i && new RegExp(`^(?:${MANY})$`).test(tail))continue;
    if(when)return {what:words.slice(0,i).join(' '),when,tail};
  }
  return null;
}
function either(rest,now){
  const turned=rest.match(/^(.+?) (?:about|of|to) (.+)$/), first=turned && timing(turned[1],now);
  return first ? {what:turned[2],when:first,tail:turned[1]} : split(rest,now);
}

// {what, when, tail, off, alarm, noun, to} or null. `what` is empty for the item in use.
export function readReminder(text,now){
  const q=text.toLowerCase().replace(/[.!?]+$/,'').replace(/^(?:(?:and|with|plus|also) )+(?=(?:a |an )?(?:reminder|alarm|alert)\b)/,'').replace(/ (?:please|thanks)$/,'').trim()
    // "A ten minute heads up before the dentist"
    .replace(/^(?:(?:give me|set|add|i want|i need|with|make it) )?(?:a |an |the )?(half an|[a-z]+|\d+)[ -](minute|hour|day)s?(?:'s|')? (?:heads[ -]?up|notice|warning|reminder)(?: (?:before|ahead|first))?(?: (?:for|before|about|of|on) )?(.*)$/,(all,many,unit,name)=>`set a reminder ${many} ${unit}s before`+(name ? ` about ${name}` : ''));
  const alarm=/\balarms?\b/.test(q);
  const clean=what=>what.replace(/^(?:the|my|our) /,'').replace(/(?: (?:on|at|for|by|,)| one|,)$/,'').replace(/^(?:it|that|this|them)$/,'');
  const off=q.match(new RegExp(`^(?:remove|delete|cancel|turn off|switch off|stop|clear|drop|disable|get rid of|no)(?: more)?(?: the| my| its| all| any| this| that)* ${KIND}(?: (?:for|on|from|about|of|to) (.+))?$`))
    || q.match(/^(?:stop|quit|don't|do not) remind(?:ing)? me(?: (?:about|of|to) (.+))?$/) || q.match(new RegExp(`^(?:remove|delete|cancel|turn off|stop) (?:the |my )?(.+?)(?:'s)? ${KIND}$`));
  if(off)return {off:true,noun:true,what:clean(off[1] || ''),when:{},tail:''};
  const me=q.match(/^(?:remind|alert|notify|ping|nudge|bug|nag) me(?: again)?(?:,? (.+))?$/), first=q.match(/^(.{2,40}?),? remind me(?: about it| again)?,? (.+)$/), then=first && !me && timing(first[2],now);
  if(then && Object.keys(then).length)return {what:clean(first[1]),when:then,tail:first[2],noun:true,alarm};
  if(me){
    const rest=me[1] || '';
    if(QUESTION.test(rest) && !timing(rest,now))return null;
    const to=/^to (?!do (?:it|this|that)\b)/.test(rest), read=either(rest.replace(/^(?:about|of|for) |^to (?:do (?=it|this|that))?/,''),now);
    return read && {...read,what:clean(read.what),to:to || /^.+ to /.test(rest) && !!read.what,alarm};
  }
  const set=q.match(new RegExp(`^(?:(?:set|add|create|make|put|change|move|give|get|i need|i want)(?: up)?(?: me)?(?: (?:a|an|the|my|another|its|new))*|an?|another) ${KIND}(?:,? (?:(for|on|to|about|of|at) )?(.+))?$`));
  if(set){
    const read=either(set[2] || '',now);
    return read && {...read,what:clean(read.what),to:set[1]==='to' && !!read.what,noun:true,alarm};
  }
  const named=q.match(new RegExp(`^(?:set|change|make|move|put) (?:the |my )?(.+?)(?:'s)? ${KIND}(?: (?:to|for|at))? (.+)$`)), when=named && timing(named[2],now);
  return when ? {what:clean(named[1]),when,tail:named[2],noun:true,alarm} : null;
}

// ------------------------------------------------- what Tings can do with it

const START=[0,5,10,15,30,60], EVENT=[...START,120,1440,2880], DAYS=[0,1,2,7];
const on=day=>/^(?:today|tomorrow)$/.test(day) ? day : 'on '+day;
const ahead=minutes=>minutes>=1440 ? minutes===1440 ? '1 day' : minutes/1440+' days' : sayLength(minutes);
const minuteOf=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
const isOn=mode=>mode==='notification' || mode==='alarm';

function sayReminder({name,due,kind,start},choice){
  const loose=kind==='task' && start==null;
  const lead=choice.startLeadMinutes || 0, alarm=choice.due==='alarm' || !isOn(choice.due) && choice.start==='alarm';
  const when=isOn(choice.due) && due!=null ? `about ${name} ${on(sayDay(assistantAddCalendarDays(assistantDayBase(due),-(choice.dueDaysBefore || 0)),Date.now()))} at ${sayClock(choice.dueMinute ?? 540)}`
    : lead ? `${ahead(lead)} before ${name}` : loose ? `when ${name} is planned` : `when ${name} starts`;
  return alarm ? `An alarm will ring ${when.replace(/^about /,'for ')}.` : `I’ll remind you ${when}.`;
}
// One of: {patch, say}, {say, choices} to ask, or {move, ask} when the item needs
// that day first. `item` is {name, kind, start, due}, `old` its reminders now.
export function planReminder(item,read,old,now){
  const {name,kind}=item, mode=read.alarm ? 'alarm' : 'notification', when=read.when, today=assistantDayBase(now);
  const made=patch=>({patch,say:sayReminder(item,{...old,...patch})});
  const tap=(label,say=label.toLowerCase())=>({label:label.charAt(0).toUpperCase()+label.slice(1),say:/^remind|^move/.test(say) ? say : 'remind me '+say});
  if(read.off){
    const edges=['start','startSecond','end','due','travelStart','travelEnd','missed'].filter(edge=>isOn(old[edge]));
    return edges.length ? {patch:Object.fromEntries(edges.map(edge=>[edge,'off'])),say:`No more reminders for ${name}.`} : {say:`${name} has no reminder.`};
  }
  const bare=when.days==null && when.minutes==null && when.day===undefined && when.minute==null;
  if(kind==='event' || kind==='habit'){
    const allowed=kind==='event' ? EVENT : START, more=kind==='event' ? [tap('15 minutes before'),tap('1 hour before'),tap('The day before')] : [tap('When it starts'),tap('15 minutes before')];
    const first=kind==='event' ? 15 : 0, start={start:mode,...(isOn(old.due) ? {due:'off'} : {})};
    if(bare)return made({...start,startLeadMinutes:isOn(old.start) ? old.startLeadMinutes ?? first : first});
    let lead=when.minutes ?? (when.days!=null ? when.days*1440 : null);
    // "Remind me at 2" about something at 3 is an hour before it.
    if(lead==null && item.start!=null){
      const day=when.day ?? assistantDayBase(item.start), minute=when.clock ? settleClock(readClock(when.clock),{today:day===today && minuteOf(item.start)>minuteOf(now),now,part:when.part}) : when.minute ?? (when.day!=null && when.day<assistantDayBase(item.start) ? minuteOf(item.start) : null);
      if(minute!=null)lead=Math.round((item.start-new Date(day).setHours(0,minute,0,0))/60000);
    }
    if(lead!=null && allowed.includes(lead) && !(when.days && when.minute!=null && when.minute!==minuteOf(item.start)))return made({...start,startLeadMinutes:lead});
    if(kind==='habit' && when.minute!=null && when.day==null && when.days==null){
      const at=sayClock(when.minute);
      return {engine:`remind me at ${at.replace('noon','12 pm').replace('midnight','12 am').toLowerCase()}`,ask:`Do ${name} at ${at} from now on, with a reminder?`,say:`${name} is at ${at} from now on, with a reminder.`};
    }
    // The phone has a few fixed steps.
    if(when.minutes>0 && !allowed.includes(when.minutes) && when.minutes<allowed.at(-1)){
      const next=allowed.findIndex(size=>size>when.minutes);
      return {say:`I can’t do exactly ${ahead(when.minutes)} before. Which one is close enough?`,choices:allowed.slice(next-1,next+1).map(size=>size ? tap(ahead(size)+' before') : tap('When it starts'))};
    }
    return {say:kind==='event' ? `A reminder for an event comes before it. How long before ${name}?` : `A habit’s reminder comes when it is planned. Should I remind you when ${name} starts?`,choices:more};
  }
  // A task
  const {due}=item, timed=item.start!=null, asked=when.day!=null || when.minute!=null;
  if(when.start)return made({start:mode,startLeadMinutes:0,...(isOn(old.due) ? {due:'off'} : {})});
  if(when.minutes!=null){
    if(timed && START.includes(when.minutes))return made({start:mode,startLeadMinutes:when.minutes,due:'off'});
    return {say:timed ? `I can remind you 5, 10, 15 or 30 minutes, or 1 hour before ${name}.` : `${name} has no set time, so I can’t say what is ${ahead(when.minutes)} before it. Say a day or a time.`,choices:timed ? [tap('15 minutes before'),tap('1 hour before')] : due!=null ? [tap('On the day'),tap('The day before')] : undefined};
  }
  if(due==null || assistantDayBase(due)<today){
    if(!asked && !when.days)return made({start:mode,startLeadMinutes:0});
    if(when.days)return {say:`${name} ${due==null ? 'has no date yet' : 'is overdue'}. When should I remind you?`,choices:[tap('Tomorrow at 9 AM'),tap('Today at 6 PM')]};
    const minute=when.minute ?? HOURS.morning, day=when.day ?? (minute>minuteOf(now) ? today : assistantAddCalendarDays(today,1));
    return {move:`move it to ${new Date(day).toLocaleDateString('en-US',{month:'long',day:'numeric'})} at ${sayClock(minute)}`,patch:{start:mode,startLeadMinutes:0},ask:`${name} ${due==null ? 'has no date' : 'is overdue'}. Set it for ${sayDay(day,now)} at ${sayClock(minute)}, with a reminder?`,say:`${name} is now ${sayDay(day,now)} at ${sayClock(minute)}, with a reminder.`};
  }
  if(timed && !asked && when.days==null)return made({start:mode,startLeadMinutes:0});
  const dueDay=assistantDayBase(due), keep=isOn(old.due), label=sayDay(dueDay,now);
  const gap=when.days ?? (when.day!=null ? Math.round((dueDay-when.day)/86400000) : keep ? old.dueDaysBefore || 0 : dueDay===today || !asked ? 0 : null);
  const day=gap==null ? dueDay : assistantAddCalendarDays(dueDay,-gap), minute=when.clock ? settleClock(readClock(when.clock),{today:day===today,now,part:when.part}) : when.minute ?? (keep ? old.dueMinute : null) ?? HOURS.morning;
  const at=minute=>when.minute==null ? '' : ' at '+sayClock(minute);
  if(gap==null)return {say:`${name} is due ${label}. Which day should I remind you?`,choices:[tap(`${label}${at(minute)}`,`on the day at ${sayClock(minute)}`),...(dueDay===assistantAddCalendarDays(today,1) ? [tap(`Today${at(minute)}`)] : [tap(`The day before${at(minute)}`),{label:`Move it to today${at(minute)}`,say:`remind me today at ${sayClock(minute)}`}])]};
  if(!DAYS.includes(gap)){
    // Too early for a reminder before the due date. The task can move to that day.
    if(gap>0 && when.day!=null)return {move:`move it to ${new Date(day).toLocaleDateString('en-US',{month:'long',day:'numeric'})} at ${sayClock(minute)}`,patch:{start:mode,startLeadMinutes:0},ask:`${name} is due ${label}. Move it to ${sayDay(day,now)} at ${sayClock(minute)}, with a reminder?`,say:`${name} is now ${sayDay(day,now)} at ${sayClock(minute)}, with a reminder.`};
    return {say:`${name} is due ${label}. I can remind you that day, or 1, 2 or 7 days before.`,choices:[tap('On the day'),tap('The day before'),tap('2 days before')]};
  }
  if(day===today && minute<=minuteOf(now))return {say:`${sayClock(minute)} has passed today. When should I remind you about ${name}?`,choices:[...[12,15,18].filter(hour=>hour*60>minuteOf(now)).slice(0,1).map(hour=>tap('Today at '+sayClock(hour*60))),...(dueDay>today ? [tap('On the day')] : [])]};
  return made({due:mode,dueDaysBefore:gap,dueMinute:minute,...(isOn(old.start) ? {start:'off'} : {})});
}
// "Do I have a reminder for the dentist", "when will you remind me about the rent",
// "what reminders do I have": {what}, {all:true}, or null.
const ANY=`(?:(?:a|an|any|the|my|all) )*${KIND}(?: (?:set|on|there|saved))?`, FOR='(?: (?:for|on|about|of|to) (.+))?';
const ASKING=[new RegExp(`^(?:do i have|is there|are there|have i (?:got|set)|did (?:i|you) (?:set|add|make)|i have|what(?:'s| is)|when(?:'s| is)|what time is|is) ${ANY}${FOR}$`),
  new RegExp(`^(?:does|has|did) (.+?) (?:have|got|get) ${ANY}$`),new RegExp(`^(?:will|are|when (?:will|are|do)|what time (?:will|are)) you (?:going to )?(?:remind|alert|notify)(?:ing)? me${FOR}$`)];
const LISTING=new RegExp(`^(?:what|which) ${ANY}(?: (?:do i have|are (?:set|on|there|active)|have i (?:set|got)))?(?: set)?$|^(?:what are|show|list|read|tell)(?: me)?(?: out)? ${ANY}$`);
export function askedReminder(text){
  const q=text.toLowerCase().replace(/[.!?]+$/,'').trim(), hit=ASKING.map(re=>q.match(re)).find(Boolean), what=hit?.[1]?.replace(/^(?:the|my|our) /,'') || '';
  if(hit)return /s$/.test(q) && !what ? {all:true} : {what:/^(?:it|that|this)$/.test(what) ? '' : what};
  return LISTING.test(q) ? {all:true} : null;
}
export const sayReminders=(item,now)=>isOn(now.start) || isOn(now.due) ? sayReminder(item,now) : null;
// What a saved item is for a reminder. The next date counts for an event.
export function reminderItem(h,now){
  const kind=isEventItem(h) ? 'event' : h.type==='task' ? 'task' : 'habit', today=assistantDayBase(now);
  let start=h.eventTime ?? null;
  if(h.appointment)for(let i=0;i<60;i++){
    const at=appointmentOccurrence(h,dateKey(assistantAddCalendarDays(today,i)));
    if(at && at.start>now){start=at.start;break;}
  }
  const set=nativeHasSetTime(h);
  if(start==null && set && kind==='task' && h.dueDate!=null)start=new Date(h.dueDate).setHours(0,h.allowedTimeStart,0,0);
  return {hid:h.hid,name:h.name,kind,start,due:kind==='task' ? h.dueDate ?? null : null,clock:start!=null || set};
}
// The reminder of a new item: always after "remind me to …", and by itself by the
// same rule as the add screen (nativeNewItemReminder).
export const wantsReminder=text=>/^(?:\S+ ){0,4}(?:remind|alert|notify) me\b|^(?:\S+ )?(?:set|add|create|make)(?: me)?(?: (?:a|an|another))? (?:reminder|alarm|alert)\b|\bwith (?:a |an )?(?:reminder|alarm|alert)\b/i.test(text);
export function firstReminder(h,{asked=false,alarm=false,prefs={}},now){
  if(!asked && !prefs.enabled && prefs.firstReminderPrompt!=='available')return null;
  const patch=nativeNewItemReminder(h,prefs.newItemDefaults,{asked,alarm});
  if(!patch)return null;
  const {clock,due}=reminderItem(h,now), lead=patch.startLeadMinutes, when=patch.due ? (assistantDayBase(due)===assistantDayBase(now) ? 'at 9 AM' : 'that day at 9 AM') : lead ? ahead(lead)+' before' : clock ? 'then' : 'when it is planned';
  return {patch,say:alarm ? `An alarm will ring ${when}.` : `I’ll remind you ${when}.`};
}
