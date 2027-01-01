// Reminders and calendar events the way iOS 27 hands them over. Siri has read
// the sentence already, so these are typed fields and nothing here parses speech.
import {matchSpoken, sayClock, sayDay, sayLength, titled} from './words.js';
import {sayRepeat} from './create.js';
import {nextOccurrence, preferOpen, speakable} from './answers.js';

const imported=h=>typeof assistantFocusImported==='function' && assistantFocusImported(h);
const minuteOf=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
const PASSED={error:'That time has already passed. Choose a later one.'};
const NO_CLOCK={error:'That clock time does not exist on this date. Choose another time.'};

function rhythmOf(h){
  const days=h.allowedWeekdays || [], target=Number(h.target);
  if(days.length && days.length<7)return {weekdays:days,weeks:Math.max(1,Math.round(target*days.length/7))};
  return Number.isInteger(target) && target>0 ? {periodDays:target} : null;
}
function itemRow({hid,habit:h,name},now){
  const row={hid,name,kind:h.appointment?'event':h.type==='task'?'task':'habit',created:h.createdAt || null};
  if(h.appointment){
    const at=nextOccurrence(h,now) || appointmentOccurrence(h,h.appointment.startDate);
    if(!at)return null;
    Object.assign(row,{start:at.start,end:at.end});
    if(h.appointment.repeat==='weekly')row.repeat={weekdays:h.appointment.weekdays,until:h.appointment.until || null};
  }else if(h.type==='task'){
    row.done=isTaskDone(h);
    if(h.dueDate!=null)Object.assign(row,{due:h.eventTime ?? h.dueDate,timed:h.eventTime!=null});
  }else Object.assign(row,{done:completedToday(h,now),repeat:rhythmOf(h)});
  return row;
}

// Everything the person owns in Tings. Imported events belong to the calendar
// they came from, and Siri already knows them from there.
export function systemItems({ids,text},data,now){
  let rows=speakable(data).filter(row=>!imported(row.habit));
  if(ids)rows=rows.filter(row=>ids.includes(row.hid));
  else if(text)rows=preferOpen(matchSpoken(rows,text).rows);
  return rows.slice(0,2000).map(row=>itemRow(row,now)).filter(Boolean);
}

const clockOn=(day,minute)=>{
  const at=new Date(day);
  at.setHours(0,minute,0,0);
  return minuteOf(at)===minute ? at.getTime() : null;
};
const spokenAt=(ts,now)=>sayDay(ts,now)+' at '+sayClock(minuteOf(ts));

function moveTo(h,{day,minute,minutes,span,occurrence},now){
  if(minutes!=null && clampDuration(minutes)!==minutes)return {error:'Choose between 1 and 720 minutes.'};
  if(!h.appointment){
    const clock=minute ?? (h.eventTime!=null ? minuteOf(h.eventTime) : null);
    const at=clock==null ? assistantDayBase(day) : clockOn(day,clock);
    if(at==null)return NO_CLOCK;
    if(assistantDayBase(at)<assistantDayBase(now) || clock!=null && at<=now)return PASSED;
    Object.assign(h,{dueDate:assistantDayBase(at),eventTime:clock==null ? null : at});
    return {answer:h.name+' is now '+(clock==null ? 'due '+sayDay(at,now) : 'set for '+spokenAt(at,now))+'.'};
  }
  const a=h.appointment, length=minutes ?? h.durationMinutes;
  if(a.startAnchor && minute!=null)return {error:h.name+' follows a prayer or sun time. Change its time in Tings.'};
  if(a.repeat==='once'){
    const from=new Date(a.startDate+'T00:00:00').getTime();
    const at=clockOn(day ?? from,minute ?? a.startMinute);
    if(at==null)return NO_CLOCK;
    if(at+length*60000<=now)return PASSED;
    h.appointment={...a,startDate:dateKey(at),startMinute:minuteOf(at)};
    Object.assign(h,{allowedTimeStart:minuteOf(at),durationMinutes:length});
    return {answer:h.name+' is now '+spokenAt(at,now)+', for '+sayLength(length)+'.'};
  }
  const key=occurrence && dateKey(occurrence), moved=day!=null && key && dateKey(day)!==key;
  if(span!=='all'){
    if(!key || !appointmentOccurrence(h,key))return {error:h.name+' isn’t on that date.'};
    if(moved)return {error:'I can change the time of one date, but not move it to another day. Change '+h.name+' in Tings.'};
    const patch={...a.exceptions?.[key]};
    if(minute!=null)patch.startMinute=minute;
    if(minutes!=null)patch.durationMinutes=minutes;
    h.appointment={...a,exceptions:{...a.exceptions,[key]:patch}};
    const at=appointmentOccurrence(h,key);
    return {answer:h.name+' is now '+spokenAt(at.start,now)+' on that date only, for '+sayLength(at.durationMinutes)+'.'};
  }
  const next={...a};
  if(moved){
    if(a.repeat!=='weekly' || a.weekdays.length!==1)return {error:'Change the days of '+h.name+' in Tings.'};
    next.weekdays=[new Date(day).getDay()];
  }
  if(minute!=null)next.startMinute=minute;
  // "All" includes a coming date that had its own time. Cancelled dates stay off.
  next.exceptions=Object.fromEntries(Object.entries(a.exceptions || {}).map(([date,patch])=>{
    if(date<dateKey(now))return [date,patch];
    const rest={...patch};
    if(minute!=null)delete rest.startMinute;
    if(minutes!=null)delete rest.durationMinutes;
    return [date,rest];
  }));
  Object.assign(h,{appointment:next,durationMinutes:length});
  if(minute!=null)h.allowedTimeStart=minute;
  const at=nextOccurrence(h,now);
  return {answer:'Changed every date of '+h.name+'.'+(at ? ' Next is '+spokenAt(at.start,now)+'.' : '')};
}

function repeatAs(h,repeat){
  if(h.appointment){
    if(!repeat.weekdays?.length)return {error:'Events in Tings repeat on days of the week. Change '+h.name+' in Tings.'};
    h.appointment={...h.appointment,repeat:'weekly',weekdays:repeat.weekdays,until:repeat.until || '',ordinalWeekdays:[]};
    return {answer:h.name+' now repeats '+sayRepeat(repeat)+'.'};
  }
  if(h.type==='task')return {error:h.name+' is a one-time task. Add a habit to repeat it.'};
  if(h.type!=='keepup' || h.repeatMode==='opportunity')return {error:'Choose a routine habit for that change.'};
  Object.assign(h,{target:repeat.periodDays/repeat.timesPerPeriod,allowedWeekdays:repeat.weekdays || []});
  return {answer:h.name+' now repeats '+sayRepeat(repeat)+'.'};
}

// One change to one item: {name}, {repeat}, or a new day, time or length.
// Planning a habit for a day stays with the editor: {instruction}.
export function systemChange(change,h,now){
  if(imported(h))return {error:'Edit imported items in their original calendar.'};
  if(change.name!=null){
    const name=titled(change.name);
    if(!name || name.length>ASSISTANT_NAME_MAX)return {error:`Please give a name of up to ${ASSISTANT_NAME_MAX} characters.`};
    h.name=name;
    return {answer:'Renamed to '+name+'.'};
  }
  if(change.repeat)return repeatAs(h,change.repeat);
  if(!h.appointment && h.type!=='task'){
    if(change.day==null)return {error:'Say the day to plan '+h.name+'.'};
    const at=new Date(change.day);
    return {instruction:'plan it '+at.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})+(change.minute!=null ? ' at '+sayClock(change.minute) : '')};
  }
  if(!h.appointment && change.day==null)return {error:'Say the day '+h.name+' is due.'};
  return moveTo(h,change,now);
}
