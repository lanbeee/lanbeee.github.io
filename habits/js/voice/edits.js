// Changes to an item that already exists, said in one sentence:
// "Move the dentist to Friday at 3", "Make stretch weekly", "Push it back an hour".
import {matchSpoken, nameToIt, phrases, readWhen, sayClock, sayDay, tidy, PARTS} from './words.js';
import {preferOpen, speakable} from './answers.js';

const POLITE=/^(?:(?:hey |okay |ok )?tings(?: planner)?,? )?(?:(?:can|could|would|will) (?:you|we|i) (?:please )?|(?:can|could) you help me |let's |please |i(?:'d| would) like (?:you )?to |i (?:want|need) (?:you )?to )?/i;
const EDIT=/^(?:move|reschedule|postpone|push|shift|delay|bring|extend|shorten|lengthen|change|set|make|update|rename|pin|unpin|give|mark|plan|unplan|snooze|turn|increase|decrease|raise|lower|clear|remove|edit|put|add|take|cancel|delete|start)\b/i;
const ENDS='to|until|till|by|for|as|back|forward|up|on|off|at|from|due|with|high|low|medium|urgent|normal|someday|daily|weekly|in|earlier|later|today|tomorrow|next|this|every|twice|once|\\d+|an?|one|two|three|half|(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const RANK=['exact','same','contains','part','near'];

const SETTING='(?:start |due )?(?:priority|duration|length|frequency|deadline|date|time|name|title)';
// "Rent's deadline" and "the deadline of rent" are the same request.
export const plainRequest=text=>tidy(text).replace(POLITE,'').replace(/ please$/i,'')
  .replace(new RegExp(`^(\\w+) (?:the |my )?(.+?)'s (${SETTING})\\b`,'i'),'$1 the $3 of $2')
  // "Change gym from weekly to daily" only needs the new value.
  .replace(new RegExp(`^((?:move|change|switch|push|reschedule|shift) (?!.*\\b(?:everything|all|tasks|items|habits|events|meetings|things)\\b).+?) from (?:${phrases.DAY}|${phrases.CLOCK_ANY}|daily|weekly|monthly|low|normal|medium|high|urgent) to (?=\\S)`,'i'),'$1 to ');
function settingChange(setting,value){
  if(/priority/i.test(setting))return 'make it '+value.replace(/ priority$/i,'')+' priority';
  if(/duration|length/i.test(setting))return 'set it to '+value;
  if(/frequency/i.test(setting))return 'make it '+value;
  if(/name|title/i.test(setting))return 'rename it to '+value;
  return /deadline|due/i.test(setting) ? 'change the due date to '+value : 'move it to '+value;
}

// Returns {rows, instruction}: the items it may mean and the change about "it".
export const EDIT_VERB=EDIT;
export const EDIT_REST=new RegExp(`^(?:${ENDS})\\b`,'i');
export function spokenEdit(text,data){
  const body=plainRequest(text);
  if(!EDIT.test(body))return null;
  const set=body.match(new RegExp(`^\\w+ (?:the |its )?(${SETTING}) (?:of|for|on) (.+?) (?:to|at|as) (.+)$`,'i'));
  const clear=body.match(new RegExp(`^(?:clear|remove|delete) (?:the |its )?(${SETTING}) (?:of|for|from|on) (.+)$`,'i'));
  if(set || clear){
    const found=matchSpoken(speakable(data),(set || clear)[2]);
    if(found.rows.length)return {kind:found.kind,rows:preferOpen(found.rows),instruction:set ? settingChange(set[1],set[3]) : 'clear the '+clear[1].toLowerCase()};
  }
  const subjects=[
    body.match(/^(?:add|take) .+? (?:minutes?|hours?) (?:to|off|from) (.+)$/i),
    body.match(new RegExp(`^\\w+(?: back| forward| up)? (.+?) (?:${ENDS})\\b.*$`,'i')),
    body.match(/^\w+ (.+)$/i),
  ].filter(Boolean).map(match=>match[1]);
  let best=null;
  for(const subject of subjects){
    if(/^(?:it|its|this|that)\b/i.test(subject))return {pronoun:true,instruction:body};
    const found=matchSpoken(speakable(data),subject);
    if(found.rows.length && (!best || RANK.indexOf(found.kind)<RANK.indexOf(best.kind)))best=found;
  }
  if(!best)return null;
  const rows=preferOpen(best.rows), instruction=nameToIt(body,rows[0].name);
  return instruction ? {rows,instruction,kind:best.kind,rest:best.rest} : null;
}

const {MANY}=phrases;
const AMOUNT=`(${MANY}(?: and a half)?|half an?) (minutes?|mins?|hours?|hrs?|days?|weeks?)`;
const MOVE=/^(?:move|reschedule|postpone|push|shift|delay|change|bring|set|make|put|start) (?:it|this|(?:its|the) (?:date|day|time|start|start time|date and time))(?: back| forward| up| out| over)? (?:(?:to|until|till|for|at|on) )?(.+)$/i;
const SHIFT=new RegExp(`^(?:move|push|postpone|delay|shift|bring|reschedule|make|start|put) (?:it|this)(?: (back|forward|up|ahead|out|down|later|earlier))?(?: by)? ${AMOUNT}(?: (later|earlier|back|forward|ahead|sooner|up))?$`,'i');

// "Push it back an hour tomorrow": the shift, and the day it is for.
export function shiftOn(text){
  const hit=tidy(text).match(new RegExp(`^(.+?) (?:(?:on|for) )?(${phrases.DAY})$`,'i')), shift=hit?.[1].match(SHIFT);
  return shift && /^[mh]/i.test(shift[3]) && (shift[1] || shift[4] || / by /i.test(hit[1]) || /^(?:push|postpone|delay)/i.test(hit[1])) ? {shift:hit[1],day:hit[2]} : null;
}
// The new start for "push it back an hour" or "move it to Friday at 3".
// `from` is the current start, `timed` whether it has a clock time.
export function readMove(text,{from,timed},now){
  const q=tidy(text).toLowerCase().replace(POLITE,'').replace(/ (?:please|instead)$/,'');
  if(/\b(?:yesterday|last \w+|\w+ ago)$/.test(q) && MOVE.test(q))return {error:'That time has already passed. Choose a later one.'};
  const shift=q.match(SHIFT);
  if(shift){
    const [,before,count,unit,after]=shift;
    // "Make it 20 minutes" is a length. Only a direction makes it a move.
    if(!before && !after && !/ by /.test(q) && !/^(?:push|postpone|delay)/.test(q))return null;
    if(from==null)return {error:'It has no date yet. Say the day you want.'};
    const early=/^(?:up|earlier|ahead|sooner)$/.test(before || after || '') || /^bring/.test(q);
    const n=/^half/.test(count) ? .5 : assistantParseNumberPhrase(count.replace(/^an?$/,'one').replace(/ and a half$/,'').replace(/^a couple of$/,'two').replace(/^a few$/,'three'))+(/ and a half$/.test(count)?.5:0);
    const sign=early?-1:1, at=new Date(from);
    if(!Number.isFinite(n))return null;
    if(/^[dw]/.test(unit)){
      if(n%1)return null;
      at.setDate(at.getDate()+sign*n*(unit[0]==='w'?7:1));
    }else{
      if(!timed)return {error:'It has no clock time yet. Say the time you want.'};
      at.setMinutes(at.getMinutes()+sign*Math.round(n*(unit[0]==='h'?60:1)));
    }
    return {at:at.getTime()};
  }
  const said=q.match(MOVE)?.[1] ?? q;
  const old=from==null ? null : new Date(from), minute=timed ? old.getHours()*60+old.getMinutes() : null;
  // "At 10" about something due tomorrow is in the morning, also when it is noon now.
  const how={near:minute,repeats:from!=null && assistantDayBase(from)>assistantDayBase(now)};
  let when=readWhen(said,now,how) || (/^\w+(?::\d\d| (?:thirty|fifteen))?$/.test(said) && MOVE.test(q) ? readWhen('at '+said,now,how) : null);
  if(!when)return null;
  // "In the evening" keeps the day it already has.
  const partOnly=/^(?:in |at |during )?(?:the )?(?:morning|afternoon|evening|night)$/.test(said);
  const day=(when.guessedDay || partOnly) && from!=null ? assistantDayBase(from) : when.day;
  const clock=when.minute ?? minute;
  const at=new Date(day);
  if(clock!=null){
    at.setHours(0,clock,0,0);
    if(at.getHours()*60+at.getMinutes()!==clock)return {error:'That clock time does not exist on this date. Choose another time.'};
  }
  return {at:at.getTime(),timed:clock!=null,clock:when.minute!=null,part:when.part,length:when.length,by:when.bound==='by',loose:partOnly || /^(?:after|before)$/.test(when.bound) || !!when.length};
}

// One-time events move by voice without the model. Repeating ones need a choice
// between one date and all of them, so they stay with the full editor.
export function moveEvent(text,h,now){
  if(h.appointment?.repeat!=='once' || h.appointment.startAnchor)return null;
  const from=new Date(h.appointment.startDate+'T00:00:00').setHours(0,h.appointment.startMinute,0,0);
  // "Next week" alone is no day for an appointment.
  const open=tidy(text).match(/^(?:(?:move|reschedule|postpone|push|shift|change) (?:it|this)(?: back)? (?:to|until|till) )?(next (?:week|month))$/i);
  if(open)return {answer:'Which day '+open[1].toLowerCase()+'?'};
  const move=readMove(text,{from,timed:true},now);
  if(!move)return null;
  if(move.error)return {answer:move.error};
  if(move.part && !move.clock && (h.appointment.startMinute<PARTS[move.part][0] || h.appointment.startMinute>=PARTS[move.part][1]))
    return {answer:'What time? Say the day and time together, like “'+sayDay(move.at,now)+' at '+sayClock(PARTS[move.part][0]+120)+'”.'};
  if(move.at===from)return {answer:h.name+' is already then.'};
  if(move.at<=now)return {answer:'That time has already passed. Choose a later one.'};
  const at=new Date(move.at), minute=at.getHours()*60+at.getMinutes();
  // "From 2 to 4" also says how long.
  const when=sayDay(move.at,now)+(move.length ? ' from '+sayClock(minute)+' to '+sayClock(minute+move.length) : ' at '+sayClock(minute));
  return {minutes:move.length,appointment:{...h.appointment,startDate:dateKey(move.at),startMinute:minute},minute:minute===h.appointment.startMinute ? h.allowedTimeStart : minute,
    action:'move it to '+when,answer:h.name+' is now '+when+'.'};
}
// "10 minutes longer", "extend it by 15 minutes", "add half an hour to it"
export function resize(text,h){
  const q=tidy(text).toLowerCase().replace(POLITE,'');
  const amount=`(${MANY}(?: and a half)? (?:minutes?|mins?|hours?|hrs?)|half an hour)`;
  const to=q.match(new RegExp(`^(?:shorten|lengthen|extend|increase|decrease|reduce|trim|cut) (?:it|its (?:duration|length))(?: down| up)? to ${amount}$`));
  if(to)return 'set it to '+to[1];
  const match=q.match(new RegExp(`^(extend|lengthen|shorten|increase|decrease|reduce) (?:it|its (?:duration|length)) by ${amount}$`))
    || q.match(new RegExp(`^(add|take) ${amount} (?:to|off|from) (?:it|its (?:duration|length))$`))
    || q.match(new RegExp(`^make (?:it )?${amount} (longer|shorter)$`));
  if(!match || h.appointment && h.appointment.repeat!=='once')return null;
  const [word,length]=/longer|shorter/.test(match[2]) ? [match[2],match[1]] : [match[1],match[2]];
  const minutes=h.durationMinutes+(/^(?:shorten|decrease|reduce|take|shorter)$/.test(word)?-1:1)*assistantParseDuration(length);
  return 'set it to '+minutes+' minutes';
}
export function moveTask(text,h,now){
  if(h.type!=='task' || h.appointment)return null;
  const timed=h.eventTime!=null, today=assistantDayBase(now);
  // "Push it back a day" on an overdue task counts from today.
  let from=timed ? h.eventTime : h.dueDate;
  if(from!=null && assistantDayBase(from)<today)from=timed ? new Date(today).setHours(new Date(from).getHours(),new Date(from).getMinutes(),0,0) : today;
  const move=readMove(text,{from,timed},now);
  if(!move)return null;
  // "Before noon" and "between 9 and 11" are hours it may happen in, not a start.
  if(move.loose && !MOVE.test(tidy(text)))return null;
  if(move.error)return {answer:move.error};
  const at=new Date(move.at), dueDate=assistantDayBase(move.at), spoken=move.part && !move.clock, keep=!spoken && (timed || move.timed);
  if(dueDate<today || keep && move.at<=now || spoken && dueDate===today && new Date(now).setHours(0,PARTS[move.part][1],0,0)<=now)return {answer:'That time has already passed. Choose a later one.'};
  // "Saturday morning" leaves the planner a choice, like it does for a new task.
  if(spoken){
    const hours=PARTS[move.part].map(minute=>minute%1440), when=dueDate===today ? (move.part==='night'?'tonight':'this '+move.part) : sayDay(dueDate,now)+(move.part==='night'?' at night':', in the '+move.part);
    return {dueDate,eventTime:null,hours,action:'set it for '+when,answer:h.name+' is now due '+when+'.'};
  }
  // "Due tomorrow by 5" is the latest end, not a start.
  if(move.by && move.clock){
    const end=at.getHours()*60+at.getMinutes(), when=sayDay(move.at,now)+' by '+sayClock(end);
    return {dueDate,eventTime:null,hours:[h.allowedTimeStart<end ? h.allowedTimeStart : null,end],action:'set the due date to '+when,answer:h.name+' is now due '+when+'.'};
  }
  const start=at.getHours()*60+at.getMinutes(), when=sayDay(move.at,now)+(!keep ? '' : move.length ? ' from '+sayClock(start)+' to '+sayClock(start+move.length) : ' at '+sayClock(start));
  return {minutes:move.length,dueDate,eventTime:keep?move.at:null,action:'set it for '+when,answer:h.name+' is now '+(keep?'set for ':'due ')+when+'.'};
}
