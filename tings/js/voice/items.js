import {spokenAnswer, spokenDate, spokenValue} from './speech.js';
import {matchSpoken, sayClock, sayDay, sayLength, sayList} from './words.js';
import {preferOpen, speakable} from './answers.js';
// Identity is resolved by the planner before inference. Focused edits run
// through Tings' shared Needle 3 focused-editing engine (assistant-focus*.js)
// when Needle is installed, with a deterministic single-setting fallback when
// the model is not yet downloaded.
const fields={
  name:'Exact new item title from the request, without timing.',
  minutes:'Duration in minutes as an integer.',
  priority:'high, medium, low, urgent or someday',
  frequency:'daily or weekly',
  date:'today, tomorrow or a weekday',
  time:'Clock time including am or pm',
  title:'New title verbatim',
  field:'priority, duration, frequency, name, history or summary'
};
function menu(entries){
  return [...entries,['ask_user','Unclear or unsupported request','']].map(([name,description,keys,extra=''])=>{
    const required=keys.split(' ').filter(Boolean);
    const properties=Object.fromEntries([...required,...extra.split(' ').filter(Boolean)]
      .map(k=>[k,{type:k==='minutes'?'integer':'string',description:fields[k]}]));
    return {name,description,parameters:{type:'object',properties,required}};
  });
}
const creates=menu([
  ['add_task','Create a new to-do or reminder','name','date time'],
  ['add_habit','Create a new repeating habit','name frequency'],
  ['add_event','Schedule a new calendar event','name date time','minutes']
]);

function infer(text,tools){
  if(typeof plannerNeedle!=='function' || text.length>400)return null;
  try{
    const raw=plannerNeedle(text,JSON.stringify(tools));
    if(!raw)return null;
    const result=JSON.parse(raw);
    if(!result.success)return null;
    const calls=result.function_calls?.length ? result.function_calls
      : (result.suppressed_calls?.length===1 ? result.suppressed_calls : []);
    if(calls.length!==1)return null;
    const call=calls[0];
    if(tools.some(tool=>tool.name===call.name) && call.arguments)return call;
  }catch(_){}
  return null;
}

const norm=s=>assistantNormText(s).replace(/[?.!,]+$/,'');
const normCmd=s=>norm(typeof assistantNormalizeVoiceTypos==='function'?assistantNormalizeVoiceTypos(s):s);
function contains(text,name){
  const padded=s=>' '+s.replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
  return !!name && padded(text).includes(padded(name));
}
export function itemLabel(h){
  const when=h.appointment;
  if(when){
    const hh=Math.floor(when.startMinute/60), mm=when.startMinute%60;
    const ap=hh>=12?'PM':'AM';
    const h12=hh%12||12;
    const clock=mm?`${h12}:${String(mm).padStart(2,'0')} ${ap}`:`${h12} ${ap}`;
    return 'the event '+h.name+' on '+spokenDate(when.startDate)+' at '+clock;
  }
  if(h.type==='task')return 'the task '+h.name+(h.dueDate?' due '+spokenDate(dateKey(h.dueDate)):'');
  return 'the habit '+h.name+', '+spokenValue(assistantFrequencyFacts(h).frequency);
}
const creating=/\b(add|create|new task|new habit|new event|remind me to|put .+ on (?:my|the) calendar|make (?:a |an )?(?:daily |weekly )?habit of)\b/;
const negative=/\b(not|never|don't|dont|cancel|stop|except|instead of|undo|delete|remove)\b/;

const candidate=({hid,habit})=>({hid,name:habit.name,label:itemLabel(habit)});
export const asCandidates=rows=>rows.slice(0,8).map(candidate);
export const isQuestion=q=>/^(?:what|when|how|why|where|who|which|did|do|does|is|are|am|was|were|have|has|tell|show|list|read(?! (?!me\b|my\b|out\b|aloud\b|back\b|what|today|tomorrow|the (?:list|plan|agenda|schedule|items?|tasks?|calendar)))|brief|any|anything|if)\b/.test(q)
  || /\b(?:free|agenda|schedule|overdue|due|(?<!\b(?:a|per|every|each) )week|today|tomorrow|tonight|next)$/.test(q);

// A reply that only names an item: "stretch", "edit the dentist", "that one".
export function identifyItem(text,recent,data){
  const q=norm(text), rows=speakable(data);
  const exact=rows.filter(row=>norm(row.name)===q);
  if(exact.length)return {candidates:asCandidates(preferOpen(exact))};
  const part=q.replace(/^(?:please )?(?:edit|change|update|find|select|open|use|pick|choose) /,'').replace(/^(?:(?:my|the) )?(?:task|habit|event|item) (?:called |named )?/,'');
  if(/^(?:it|its|this|this one|that|that one|that item|this item|(?:the )?last (?:item|one)|(?:the )?item i just added)$/.test(part)){
    const last=rows.filter(row=>recent && Date.now()-recent.at<600000 && recent.hid===row.hid);
    return last.length ? {candidates:asCandidates(last)} : {answer:'Please say the item name. I have no recent item.',updates:[]};
  }
  if(part===q && isQuestion(q))return null;
  const found=matchSpoken(rows,part), matches=preferOpen(found.rows);
  if(!matches.length || found.kind==='contains' && found.rest.length>1)return null;
  if(matches.length>8)return {answer:'Please say a more specific item name.',updates:[]};
  return {candidates:asCandidates(matches)};
}

function timing(q, requireClock = true){
  const dates=q.match(/\b(today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/g)||[];
  const clocks=q.match(/\b(noon|midnight|\d{1,2}(?::\d\d)?(?:\s*(?:o['’]?\s*clock|oh\s+clock)\s*)?[ap]m|\d{1,2}:\d\d)\b/g)||[];
  if(dates.length!==1 || /\b(next week|yesterday|next month)\b/.test(q))return null;
  const day=assistantQueryDay(dates[0],Date.now());
  if(!day)return null;
  if(!clocks.length){
    if(requireClock)return null;
    return {timestamp:day.dayBase, dateOnly:true, spoken:dates[0]};
  }
  if(clocks.length!==1)return null;
  const minute=assistantParseClock(clocks[0]);
  if(minute==null)return null;
  const at=new Date(day.dayBase);
  at.setHours(Math.floor(minute/60),minute%60,0,0);
  if(at.getTime()<=Date.now() || at.getHours()*60+at.getMinutes()!==minute)return null;
  return {timestamp:at.getTime(), dateOnly:false, spoken:dates[0]+' at '+clocks[0]};
}
function rhythm(q){
  const daily=/\b(daily|every day|each day|once a day)\b/.test(q);
  const weekly=/\b(weekly|every week|each week|once a week)\b/.test(q);
  if(daily===weekly || /\b(twice|times|other|every two)\b/.test(q))return null;
  return daily?'daily':'weekly';
}

export function needleCreation(text){
  const rawQ=norm(text);
  const q=normCmd(text);
  if(!creating.test(q) || negative.test(q))return null;
  const call=infer(text,creates);
  if(!call || call.name==='ask_user')return {error:'I didn’t catch that. Say one new item, like “add call Mom tomorrow at 3”.'};
  const a=call.arguments;
  if(typeof a.name!=='string' || !a.name.trim() || !rawQ.includes(norm(a.name)))return {error:'Please give the new item a clear name.'};
  const command={action:call.name.slice(4),text:a.name.trim()};
  if(command.action==='habit'){
    if(!rhythm(q) || rhythm(q)!==a.frequency)return {error:'Choose a daily or weekly habit.'};
    command.days=a.frequency==='daily'?1:7;
  }else if(command.action==='event' || a.date || a.time || /\b(today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|noon|midnight|\d{1,2}(?::\d\d)?(?:\s*(?:o['’]?\s*clock|oh\s+clock)\s*)?[ap]m)\b/.test(q)){
    const t=timing(q, command.action==='event');
    if(!t)return {error:'Please include a day and time in the coming seven days.'};
    command.timestamp=t.timestamp;
    if(t.dateOnly)command.dateOnly=true;
    if(command.action==='event'){
      const minutes=assistantParseDuration(q);
      const modelMinutes=Number(a.minutes);
      if(!minutes || (Number.isFinite(modelMinutes) && modelMinutes>0 && minutes!==modelMinutes))return {error:'Please include the event duration in minutes.'};
      command.minutes=minutes;
    }
  }
  return command;
}

export function cleanVoice(text, focusName = ''){
  let s=String(text || '').replace(/\s*[·\n]+\s*/g,'. ').replace(/\s+/g,' ').trim();
  if(!s)return '';
  s=s.replace(/This chat only (?:changes|answers for) ([^.]+)\.\s*Open ([^.]+?)(?:\s+to edit or log that item\.|\s*[—-]\s*its Summary has the same answers and assistant\.)/i,
    (_,cur,other)=>`I'm currently editing ${cur}. Say switch item to change ${other}.`);
  s=s.replace(/Pick (?:a setting|one), then add (?:its|the new) value\./gi,'Say the setting and value you want to change.');
  s=s.replace(/Please enter that setting below or restate it\./gi,'Please restate that setting.');
  s=s.replace(/Open this item there to set one\./gi,'Open Tings to set phone reminders.');
  return spokenAnswer(s,[focusName]).slice(0,400);
}

// "tomorrow", "on Friday"
export function sayOnDay(day,now=Date.now()){
  const said=sayDay(day,now);
  return /^(?:to|yester)/.test(said) ? said : 'on '+said;
}
const WEEK=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
function sayWeekdays(days){
  const list=[...days].sort((a,b)=>(a || 7)-(b || 7));
  return String(list)==='1,2,3,4,5' ? 'on weekdays' : String(list)==='6,0' ? 'on weekends' : 'on '+sayList(list.map(day=>WEEK[day]));
}
const sayOrdinals=rows=>rows?.length ? 'on the '+sayList(rows.map(row=>(['first','second','third','fourth','fifth'][row.ordinal-1] || 'last')+' '+WEEK[row.weekday]))+' of the month' : 'monthly';
const clockIn=ts=>{const at=new Date(ts);return at.getHours()*60+at.getMinutes();};
const nameFor=hid=>load().find(h=>h.hid===hid)?.name;
// Settings whose stored value reads badly aloud. Returns '' to leave one out,
// or undefined to use the general wording.
function sayFocusChange(row,before,after,ids,date){
  const now=Date.now(), one=date && after.appointment?.exceptions?.[date];
  switch(row.id){
    case 'snoozedUntil':{
      if(!after.snoozedUntil)return 'stop snoozing it';
      const minute=clockIn(after.snoozedUntil), day=sayDay(after.snoozedUntil,now);
      return 'snooze it until '+(minute && after.snoozedUntil-now<86400000 ? (day==='today' ? '' : day+' at ')+sayClock(minute) : day);
    }
    case 'snoozedDates':{
      const added=(after.snoozedDates || []).filter(key=>!(before.snoozedDates || []).includes(key));
      return added.length ? 'skip it '+sayList(added.map(key=>sayOnDay(new Date(key+'T12:00:00').getTime(),now))) : 'stop skipping it';
    }
    case 'places':{
      const names=(after.locationIds || []).map(id=>(sortSettings.locations || []).find(place=>place.id===id)?.name).filter(Boolean);
      if(names.length)return `set the place${names.length>1?'s':''} to `+sayList(names);
      return after.locationTypes?.length ? undefined : 'clear the place';
    }
    case 'anywhereAllowed':return ids.has('places') ? '' : after.anywhereAllowed ? 'let it be done anywhere' : 'keep it at its saved places';
    case 'topics':return after.topics?.length ? `set the topic${after.topics.length>1?'s':''} to `+sayList(after.topics) : 'clear the topics';
    case 'dueDate':return after.dueDate==null ? 'clear the due date' : 'set the due date to '+sayDay(after.dueDate,now);
    case 'planByDate':return after.planByDate==null ? undefined : 'set the do-by date to '+sayDay(after.planByDate,now);
    case 'dueTime':return after.eventTime==null ? undefined : 'set the start time to '+sayClock(clockIn(after.eventTime));
    case 'scheduleLinks':{
      const old=new Set((before.scheduleLinks || []).map(link=>JSON.stringify(link)));
      const added=(after.scheduleLinks || []).filter(link=>!old.has(JSON.stringify(link)) && nameFor(link.anchorHid));
      if(!added.length)return 'clear the order';
      return 'put it '+sayList(added.map(link=>(link.adjacency && link.adjacency!=='sometime' ? 'right ' : '')+link.direction+' '+nameFor(link.anchorHid)));
    }
    case 'kind':return after.appointment ? undefined : after.type==='task' ? 'make it a task' : 'make it a habit';
    case 'habitKind':return after.type==='reduce' ? 'make it a limit' : after.type==='zero' ? 'make it something to stop' : ids.has('kind') ? '' : 'make it a habit to build';
    case 'allowedWindow':case 'preferredWindow':{
      const want=row.id==='allowedWindow', key=want ? 'allowedTime' : 'preferredTime';
      if(after[key+'StartAnchor'] || after[key+'EndAnchor'])return undefined;
      const start=after[key+'Start'], end=after[key+'End'];
      if(start==null && end==null)return want ? 'let it happen at any time' : 'clear the preferred hours';
      return (want ? 'set it to happen only ' : 'set the preferred time to ')+(start==null ? 'before '+sayClock(end) : end==null ? 'after '+sayClock(start) : (want ? 'from ' : '')+sayClock(start)+' to '+sayClock(end));
    }
    case 'allowedWeekdays':return after.allowedWeekdays?.length && after.allowedWeekdays.length<7 ? 'set it to happen only '+sayWeekdays(after.allowedWeekdays) : ids.has('timesPerPeriod') || ids.has('periodDays') ? '' : 'let it happen on any day';
    case 'preferredWeekdays':return after.preferredWeekdays?.length ? 'set the preferred days to '+sayWeekdays(after.preferredWeekdays).replace('on ','') : 'clear the preferred days';
    case 'appointmentRepeat':{
      const a=after.appointment;
      return a?.repeat==='once' ? 'stop repeating it' : a?.repeat==='weekly' && a.weekdays?.length ? 'set it to repeat weekly '+sayWeekdays(a.weekdays) : a?.repeat==='monthly' ? 'set it to repeat '+sayOrdinals(a.ordinalWeekdays) : undefined;
    }
    case 'appointmentOrdinalWeekdays':return ids.has('appointmentRepeat') ? '' : after.appointment?.ordinalWeekdays?.length ? 'set it to repeat '+sayOrdinals(after.appointment.ordinalWeekdays) : undefined;
    case 'exceptionTime':return one?.startMinute!=null ? 'move it to '+sayClock(one.startMinute) : undefined;
    case 'exceptionDuration':return one?.durationMinutes ? 'set the duration to '+sayLength(one.durationMinutes) : undefined;
    case 'appointmentWeekdays':return ids.has('appointmentRepeat') ? '' : after.appointment?.weekdays?.length ? 'set it to repeat '+sayWeekdays(after.appointment.weekdays) : undefined;
    case 'appointmentStartMinute':return after.appointment ? 'move it to '+sayClock(one?.startMinute ?? after.appointment.startMinute) : undefined;
    case 'appointmentStartDate':return after.appointment ? 'move it to '+sayDay(new Date(after.appointment.startDate+'T12:00:00').getTime(),now) : undefined;
    case 'appointmentUntil':return after.appointment?.until ? 'set the end date to '+sayDay(new Date(after.appointment.until+'T12:00:00').getTime(),now) : 'clear the end date';
    case 'durationMinutes':{
      const minutes=one?.durationMinutes ?? after.durationMinutes;
      return Number(minutes)>0 ? 'set the duration to '+sayLength(minutes) : undefined;
    }
    case 'hardDue':return after.hardDue ? 'make the due date firm' : 'let it be up to '+(after.delayAllowanceDays>1 ? after.delayAllowanceDays+' days' : 'a day')+' late';
    case 'minChunkMinutes':return Number(after.minChunkMinutes)>0 ? 'set the shortest session to '+sayLength(after.minChunkMinutes) : undefined;
    case 'exceptionCancelled':return 'cancel it';
    case 'exceptionReset':return 'put it back to the usual';
    default:return undefined;
  }
}

export function formatFocusChanges(session){
  const model=assistantFocusReviewModel(session);
  const after=assistantFocusMaterialize(session);
  const changed=model.rows.filter(r=>r.origin!=='preserved' && r.origin!=='needed' && r.origin!=='default');
  const parts=[], ids=new Set(changed.map(row=>row.id));
  let didRhythm=false;
  for(const row of changed){
    const said=sayFocusChange(row,session.source || {},after,ids,session.eventScope==='occurrence' ? session.occurrenceDate : '');
    if(said!=null){
      if(said)parts.push(said);
      continue;
    }
    if(row.id==='timesPerPeriod' || row.id==='periodDays'){
      if(didRhythm)continue;
      didRhythm=true;
      const freq=assistantFocusRhythmText(after);
      parts.push(`set the frequency to ${spokenValue(freq)}`);
      continue;
    }
    if(row.id==='name'){
      parts.push(`rename it to ${row.after}`);
      continue;
    }
    const label=row.label.toLowerCase();
    if(row.id==='weatherProfile'){
      const profile=normalizeWeatherProfiles(sortSettings.weatherProfiles).find(one=>one.id===after.weatherProfileId);
      parts.push(profile ? `plan it only in ${profile.name}${/weather/i.test(profile.name) ? '' : ' weather'}` : 'plan it in any weather');
    }else if(row.id==='pinned')parts.push(after.pinned?'pin it':'unpin it');
    else if(row.id==='breakable')parts.push(after.breakable?'allow multiple sessions':'keep it in one session');
    else if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(row.id)){
      const days=after.appointment && row.id==='appointmentWeekdays'?after.appointment.weekdays:after[row.id];
      const names=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
      parts.push(`set the ${label} to ${days?.length?joinSpokenList(days.map(d=>names[d])):row.after}`);
    }else if(['allowedWindow','preferredWindow','allowedTimeFixedStart'].includes(row.id)){
      const range=spokenValue(row.after);
      if(range.startsWith('open to '))parts.push(`end ${label} at ${range.slice(8)} with no start time`);
      else if(range.endsWith(' to open'))parts.push(`start ${label} at ${range.slice(0,-8)} with no end time`);
      else if(range==='any time')parts.push(`clear the ${label}`);
      else parts.push(`set ${label} ${range.includes(' to ')?'from':'to'} ${range}`);
    }else{
      const value=['priority','durationMinutes','exceptionDuration','appointmentStartDate','appointmentStartMinute','exceptionTime','dueDate','planByDate'].includes(row.id)
        ? spokenValue(row.after) : row.after;
      parts.push(`set the ${label} to ${value}`);
    }
  }
  return parts;
}

export function joinSpokenList(parts){
  if(!parts.length)return '';
  if(parts.length===1)return parts[0];
  if(parts.length===2)return parts[0]+' and '+parts[1];
  return parts.slice(0,-1).join(', ')+', and '+parts[parts.length-1];
}

// Deterministic fallback used when Needle 3 is not installed on the device.
export function focusedInstructionFallback(text,h,data){
  const rawQ=norm(text);
  const isRename=/^(?:rename|change its name|set its name)\b/.test(rawQ);
  const q=isRename ? rawQ : normCmd(text);
  if(!q || negative.test(q) || /\b(and then|also|as well as|and make|and change|and set|and move)\b/.test(q))return null;
  if(data.some(other=>other.hid!==h.hid && norm(other.name)!==norm(h.name) && norm(other.name).length>=3 && contains(rawQ,norm(other.name))))return null;
  if(/^(what|when|how|is|did|do|tell me|can you tell|could you tell)\b/.test(q)){
    if(/\b(how long|duration|length)\b/.test(q))return 'what is its duration';
    if(/\b(important|priority)\b/.test(q))return 'what is its priority';
    if(/\b(often|frequency|repeat)\b/.test(q))return 'what is its frequency';
    if(/\b(name|called)\b/.test(q))return 'what is its name';
    return /\b(last|history)\b/.test(q)?'history of it':'tell me about it';
  }
  if(/^(?:please )?(unpin|pin)(?: it| this| this item)?$/.test(q))return (/\bunpin\b/.test(q)?'unpin':'pin')+' it';
  if(/^(?:mark it |i )?(done|finished|completed|complete|check it off)$/.test(q)
    || /^(?:please )?(?:log|log\s+in|login)(?: it| this| an? entry| entry| a completion)?(?: for today| today)?$/.test(q))return 'complete';
  if(/^(?:set|make|change|move|rename|reschedule) (?:it|its) /.test(q))return isRename ? text : (typeof assistantNormalizeVoiceTypos==='function'?assistantNormalizeVoiceTypos(text):text);
  if(/^(?:daily|weekly|high|low|medium|urgent|normal|someday|p[0-5])$/.test(q))return 'make it '+q;
  const dur=assistantParseDuration(q), length=q.replace(/^(?:set|make|change) (?:it|its duration) (?:to )?/,'').replace(/ instead$/,'').split(/[\s-]+/);
  if(dur && /^(?:minutes?|mins?|hours?|hrs?|half|quarter)$/.test(length[length.length-1]) && length.every(word=>/^(?:[\d.\/]+|an?|and|of|about|around|half|quarter|couple|few|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety|minutes?|mins?|hours?|hrs?)$/.test(word))){
    return 'set it to '+dur+' minutes';
  }
  return null;
}
