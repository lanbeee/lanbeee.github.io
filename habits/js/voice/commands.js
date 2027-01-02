import {spokenAnswer, spokenValue} from './speech.js';
import {dayPart, matchSpoken, phrases, plainNext, sayClock, sayDay, sayLength, sayWhen, splitLength, splitWhen, tidy, REPEAT_HELP, UNREAD_REPEAT} from './words.js';
import {readDetails, sayQualities, sayRepeat, whenWindow} from './create.js';
import {notUnderstood, plainDays, readScope} from './scope.js';
import {nameIn} from './mention.js';
import {answerBriefing, answerBusiest, answerDay, answerDue, answerNextDue, answerItem, answerList, answerNext, answerOverdue, answerDone, answerProgress, answerConflicts, answerLoad, answerSize, answerWait, answerStreaks, answerToday, answerWeek, availability, preferOpen, whenBusy, speakable, topicIn} from './answers.js';
import {answerAround, readAround} from './around.js';
import {answerItemUndone, answerUndone, readItemUndone, readUndone} from './undone.js';
const PRONOUN=/^(it|its|that|that one|that item|this|this item|the last item|the item i just added)$/;
const MISSING=name=>'I couldn’t find '+(name || 'that item')+' in Tings. Please say its saved name.';

// Find the one item a person named. `unsure` means only part of the name was
// said, so the caller must ask before it changes anything.
function resolveItem(data,name,recent,{completing=false}={}){
  const key=assistantNormText(name).replace(/[?.!,]+$/,'');
  const pronoun=PRONOUN.test(key);
  if(recent?.locked && !pronoun)return {error:'Please give a setting for the confirmed item.'};
  if(pronoun){
    const row=recent && Date.now()-recent.at<10*60000 && speakable(data).filter(item=>item.hid===recent.hid);
    return row?.length===1 ? row[0] : {error:'Please say the item name. I have no recent item.'};
  }
  // A finished item is never an event. Look there only to explain why not.
  const rows=speakable(data), usable=completing ? rows.filter(row=>!isEventItem(row.habit)) : rows;
  let found=matchSpoken(usable,name);
  if(completing && !found.rows.length)found=matchSpoken(rows,name);
  const matches=preferOpen(found.rows);
  if(!matches.length)return {error:MISSING(tidy(name))};
  if(matches.length>1){
    const names=[...new Set(matches.map(row=>row.name))];
    return {error:names.length===1 ? 'Several items have that name. Use the item you just added or choose in Tings.'
      : 'Several items match: '+names.slice(0,4).join(', ')+'. Please say the full name.',rows:matches.slice(0,8)};
  }
  const unsure=['part','near'].includes(found.kind) || found.kind==='contains' && found.rest.length>0;
  return {...matches[0],unsure};
}

const PAST_DAY='(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const NOT_DONE=/\b(?:not|never|don't|didn't|haven't|hasn't|won't|can't|skip|skipped|missed|forgot)\b/;
// Parse only explicit completion commands outside the Mark Done name prompt.
// Preserve literal titles before interpreting verbs or trailing dates.
export function readCompletion(text, data, mode){
  const q=assistantNormText(text);
  const literal=data.some(h=>assistantNormText(h.name)===q.replace(/[.!?]+$/,'') || assistantNormText(h.name)===q);
  const prompt=mode==='complete', focused=mode==='focus';
  if(literal)return prompt ? {text} : null;
  let body=q.replace(/[.!?]+$/,'').replace(/^(?:(?:can|could|would) you )?(?:please )?/,'').replace(/ please$/,'');
  const undo=body.match(/^(?:undo|unmark|uncheck|un-?tick)(?: (?:the |my )?(?:last |today's )?(?:completion|entry)(?: (?:of|for))?)?(?: (.+?))?(?: as done)?$/)
    || body.match(/^mark (.+?) (?:as )?(?:not done|undone|incomplete|not finished)$/);
  // "I did the gym Tuesday at 8" was done on Tuesday. Tings keeps the day.
  if(/^i(?:'ve)? (?!(?:need|want|have|got|must|should|will|would|can|could|might|plan|had to)\b)/.test(body))body=body.replace(new RegExp(` ((?:yesterday|today|(?:on |last )?${PAST_DAY})) (?:at|around|about) ${phrases.CLOCK_ANY}$`),' $1');
  let date;
  const past=body.match(new RegExp(`,? (?:for |from )?(yesterday|last night|\\d+ days ago|today|this morning|this afternoon|this evening|tonight|just now|already|(?:on |last )?${PAST_DAY})$`));
  if(past){
    body=body.slice(0,past.index);
    date=past[1].replace(/^(?:on|last) (?=\w+day$)/,'').replace('last night','yesterday').replace(/^(?:this \w+|tonight|just now|already)$/,'today');
  }
  if(undo)return {text:(undo[1] || 'it').replace(new RegExp(` (?:for |from )?(?:yesterday|today|${PAST_DAY})$`),''),date,undo:true};
  if(NOT_DONE.test(body) && (prompt || /^(?:do not mark|don't mark|don't log)/.test(body) || /^i (?:didn't|did not|haven't|have not|forgot|missed|skipped)\b/.test(body) || /^i (?!\w+(?:'t| not| longer) (?:need|want)\b)/.test(body) && (/\b(?:it|this|that|them)\b/.test(body) || nameIn(body,data))))return {refused:true,error:'Okay, nothing was marked done.'};
  // "Finish the report by Friday" is a plan, not a completion.
  if(!prompt && !past && /^(?:finish|complete) /.test(body) && splitWhen(body,Date.now()).when)return null;
  const mark=body.match(/^(?:mark|set|tick|cross|check) (.+?) (?:as )?(?:done|complete|completed|finished|off)$/);
  const check=body.match(/^(?:check|tick|cross) (?:off )(.+)$/);
  const finish=body.match(/^(?:i(?:'ve| have)? (?:just |already |finally )?(?:finished|did|completed|done|been doing)|i(?:'m| am) (?:just |all )?(?:done|finished)(?: with)?|(?:done|finished) with|finished|completed|complete|finish|done) (.+)$/);
  const state=body.match(/^(.+?) (?:is|are|was|has been) (?:all |now )?(?:done|finished|complete|completed)$/);
  const entry=body.match(/^(?:log|login|log in|record|add) (?:an? )?(?:entry|completion)(?: for)?(?: (.+))?$/);
  const log=body.match(/^(?:log|record) (?:that i (?:did |finished )?)?(.+)$/);
  const explicit=mark || check || finish || state || entry || log;
  // "I paid the rent" is a completion when an item says so. "I need to" is not.
  const told=!explicit && !prompt && !focused && body.match(/^i (?:just |already |finally |have |went )?(?!(?:need|want|have to|must|should|will|would|am|was|can|could|like|love|think|feel|hate|wish|plan|might|may|had to|got to|gotta|do)\b)(\w.*)$/);
  if(told){
    const found=matchSpoken(speakable(data),told[1]);
    if(!found.rows.length || found.kind==='near' || found.rest.length)return null;
    return {text:told[1],date};
  }
  if(!explicit && !prompt)return null;
  let name=explicit ? explicit.slice(1).find(Boolean) : body.replace(/^i(?:'ve| have)? (?:just |already |finally )?/,'');
  if(focused){
    if(name && !['this','it','this item'].includes(name))return null;
    name='it';
  }
  if(!name || /^(something|an item|an? (?:task|habit)|for|a thing)$/.test(name))
    return {needsName:true,date,error:'Which task or habit did you finish? Please say its saved name.'};
  const length=splitLength(name);
  return {text:length.minutes && !data.some(h=>assistantNormText(h.name)===name) ? length.text : name,date,minutes:length.minutes || undefined};
}

const clockOf=ts=>{const at=new Date(ts);return sayClock(at.getHours()*60+at.getMinutes());};
// Recognize complete, single-setting replies before invoking the optional model.
// Keep the local clock when moving a timed task across a calendar boundary.
export function taskDeadlineEdit(text,h,focused=false){
  if(h.type!=='task' || h.appointment)return null;
  const voiced=plainNext(typeof assistantNormalizeVoiceTypos==='function'?assistantNormalizeVoiceTypos(text):text,Date.now()).replace(/\bthe weekend\b/gi,'this weekend');
  const q=assistantNormText(voiced).replace(/[.!?]+$/,'').replace(/^(?:(?:can|could|would) you )?(?:please )?/,'').replace(/ please$/,'');
  const read=/^(?:when(?: is|'s) (?:it|this|this task) due|what(?: is|'s) (?:its|the) (?:due date|deadline|due time))$/.test(q);
  const input=read ? {} : assistantTaskDeadlineInput(q,Date.now(),h.dueDate,focused);
  if(!input)return null;
  if(input.askDate)return {answer:'When should it be due? Say a date, optionally with a start time.',askDate:true};
  if(input.error)return {answer:input.error};
  const {clear,move}=input;
  let dueDate=h.dueDate, eventTime=h.eventTime, hours=null;
  if(clear){
    if(!clear.endsWith('time'))dueDate=null;
    eventTime=null;
  }else if(!read){
    dueDate=input.day;
    if(dueDate==null)return {answer:'Set a due date first. Try due tomorrow at 5 PM.'};
    // "By 5 PM" is the latest end. The planner chooses the start.
    if(input.minute!=null && /(?:^| )by /.test(q)){
      hours=[h.allowedTimeStart<input.minute ? h.allowedTimeStart : null,input.minute];
      eventTime=null;
    }else if(input.minute!=null || eventTime!=null){
      const old=new Date(eventTime);
      const minute=input.minute ?? (old.getHours()*60+old.getMinutes());
      const at=new Date(dueDate);
      at.setHours(Math.floor(minute/60),minute%60,0,0);
      if(at.getHours()*60+at.getMinutes()!==minute)return {answer:'Choose a valid clock time.'};
      eventTime=at.getTime();
    }
  }
  const day=dueDate==null ? '' : sayDay(dueDate,Date.now());
  const time=eventTime==null ? '' : clockOf(eventTime);
  const summary=day ? 'due '+day+(time?', starting at '+time:hours?' by '+sayClock(hours[1]):'') : 'without a due date';
  if(read || (dueDate===h.dueDate && eventTime===h.eventTime && !hours))return {answer:h.name+' is '+summary+'.'};
  const action=clear ? 'clear the '+clear+(!dueDate && h.eventTime!=null?' and start time':'')
    : 'set the due date to '+day+(time?' with a fixed start at '+time:hours?' by '+sayClock(hours[1]):'');
  return {dueDate,eventTime,...(hours ? {hours} : {}),action,answer:h.name+(move?' moved, now ':' is now ')+summary+'.'};
}

function itemInstruction(text,recent){
  const raw=text.trim().replace(/[?.!]+$/,'');
  const isRename=/^(?:rename |(?:set|change) its name to )/i.test(raw);
  const q=(isRename ? raw : (typeof assistantNormalizeVoiceTypos==='function'?assistantNormalizeVoiceTypos(raw):raw))
    .replace(/^(?:set|change|make) its (duration|priority|frequency) to /i,'Set it to ')
    .replace(/^(?:set|change) its name to /i,'Rename it to ');
  const move=q.match(/^(?:move|reschedule|change the deadline for) (.+?) to (today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: at (.+))?$/i);
  const duration=q.match(/^(?:set |make |change )(.+?)(?: duration)? (?:to )?(\d+(?:\.\d+)?) (minutes?|mins?|hours?|hrs?)$/i);
  const priority=q.match(/^(?:set |make |change )(.+?) (?:priority )?(?:to )?(urgent|high|medium|normal|low|someday|p[0-5])(?: priority)?$/i);
  const frequency=q.match(/^(?:make |set |change )(.+?) (?:to )?(daily|weekly)$/i);
  const rename=q.match(/^rename (.+?) to (.+)$/i);
  const pin=q.match(/^(pin|unpin) (.+)$/i);
  const info=q.match(/^(?:what is|what's) (?:the )?(priority|duration|frequency|name) (?:of|for) (.+)$/i);
  const its=q.match(/^(?:what is|what's) its (priority|duration|frequency|name)$/i);
  const target=(move||duration||priority||frequency||rename)?.[1] || (pin||info)?.[2] || (its && 'it');
  if(!target && !recent?.hid)return null;
  const data=load();
  const {habit:h,error,unsure}=resolveItem(data,target || 'it',recent);
  const edit=h && taskDeadlineEdit(move ? 'move it to '+move[2]+(move[3]?' at '+move[3]:'') : q,h);
  if(!target && !edit)return null;
  if(error)return error;
  if(unsure)return 'Did you mean '+h.name+'? Please say the full name.';
  const field=(info||its)?.[1].toLowerCase();
  const describe=key=>({
    priority:spokenValue(assistantPriorityFacts(h).priority), duration:spokenValue(h.durationMinutes+' minutes'),
    frequency:h.type==='keepup' ? spokenValue(assistantFrequencyFacts(h).frequency) : 'not a repeating habit',
    name:h.name, pinned:h.pinned?'pinned':'unpinned'
  })[key];
  if(field){
    if(recent)recent.selected=h.hid;
    if(field==='duration')return h.name+' takes '+describe(field)+'.';
    if(field==='name')return 'It’s called '+h.name+'.';
    if(field==='frequency')return h.name+' is '+describe(field)+'.';
    return 'The priority for '+h.name+' is '+describe(field)+'.';
  }
  if(h.externalId || ['device','pdf','ics','gcal','msgraph'].includes(h.source))return 'Edit imported items in their original calendar.';
  let key,confirmation;
  if(edit){
    if(!edit.action)return edit.answer;
    h.dueDate=edit.dueDate;
    h.eventTime=edit.eventTime;
    confirmation=edit.answer;
  }else if(move){
    const date=assistantQueryDay(move[2],Date.now());
    if(!date)return 'Choose a day in the coming seven days.';
    if(!move[3])return 'Choose a day and a time with AM or PM.';
    if(h.appointment?.repeat!=='once')return 'Choose a task or a one-time event.';
    const minute=assistantParseClock(move[3]);
    if(minute==null)return 'Choose a day in the coming seven days and a time with AM or PM.';
    const at=new Date(date.dayBase);
    at.setHours(Math.floor(minute/60),minute%60,0,0);
    if(at.getTime()<=Date.now() || at.getHours()*60+at.getMinutes()!==minute)return 'Choose a valid future time.';
    h.appointment={...h.appointment,startDate:dateKey(date.dayBase),startMinute:minute};
    h.allowedTimeStart=minute;
    confirmation=h.name+' moved to '+sayWhen({day:at.getTime(),minute},Date.now())+'.';
  }else if(duration){
    const n=Math.round(Number(duration[2])*(/^h/i.test(duration[3])?60:1));
    if(clampDuration(n)!==n)return 'Choose between 1 and 720 minutes.';
    h.durationMinutes=n; key='duration';
  }else if(priority){
    h.priority=assistantParsePriority(priority[2]); key='priority';
  }else if(frequency){
    if(h.type!=='keepup' || h.appointment || h.repeatMode==='opportunity')return 'Choose a routine habit for that change.';
    h.target=frequency[2].toLowerCase()==='daily'?1:7; key='frequency';
  }else if(rename){
    if(rename[2].length>ASSISTANT_NAME_MAX)return 'Choose a shorter name.';
    h.name=rename[2]; key='name';
  }else{
    h.pinned=pin[1].toLowerCase()==='pin'; key='pinned';
  }
  if(!save(data))return 'Could not save that change.';
  if(typeof render==='function')render();
  if(confirmation)return confirmation;
  if(key==='priority')return 'Set the priority for '+h.name+' to '+describe(key)+'.';
  return key==='name'?'Renamed to '+h.name+'.':h.name+' is now '+describe(key)+'.';
}

function completeItem(text,command){
  const data=load();
  const completion=command.completion || readCompletion(text,data,'complete');
  if(completion.error)return completion.error;
  // The person already chose which item it was, so this is exact.
  const chosen=command.hid && speakable(data).find(row=>row.hid===command.hid);
  const spoken=completion.text;
  let found=chosen ? {...chosen,unsure:false} : resolveItem(data,spoken,command.recent,{completing:true});
  if((found.error && !found.rows || found.unsure) && !completion.date && !chosen){
    // "Swim tomorrow" names a day nobody can have finished yet.
    const {title,when}=splitWhen(spoken,Date.now());
    if(when && !resolveItem(data,title,command.recent,{completing:true}).error)
      return when.day>assistantDayBase(Date.now()) ? 'You can only mark today or a past day done.' : completeItem(title,{...command,completion:{...completion,text:title}});
  }
  // "Oat milk and pay rent": tick them one by one.
  const parts=spoken.split(/,? and |, /);
  if(parts.length>1 && (found.error || found.unsure) && parts.every(part=>!resolveItem(data,part,command.recent,{completing:true}).error)){
    command.parts=parts.map(part=>part+(completion.date?' '+completion.date:''));
    return 'I can mark '+parts.length+' items, one at a time.';
  }
  if(found.rows)command.candidates=found.rows;
  if(found.error)return found.error;
  if(found.unsure && !command.canAsk)return 'Did you mean '+found.name+'? Please say the full name.';
  const preview = assistantCompletePreview(found,{date:completion.date,minutes:completion.minutes,...(completion.undo?{action:'undo_today'}:{})});
  const day=preview.pendingComplete?.at ?? null;
  const when=day==null ? '' : ' for '+sayDay(day,Date.now()).replace(/^(\w+day), .+/,(all,name)=>assistantDayBase(Date.now())-day<6.5*86400000 ? name : all);
  if(!completion.undo && day!=null && normalizeLogs(found.habit.logs).some(log=>!isPlanLog(log) && dateKey(logTime(log))===dateKey(day)))
    return found.name+' is already logged'+when+'.';
  if(completion.undo && preview.noChange)return found.name+' was not marked done'+(day==null && completion.date ? ' '+(/^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/.test(completion.date) ? 'on '+completion.date[0].toUpperCase()+completion.date.slice(1) : completion.date) : ' today')+'.';
  if(!preview.ok || preview.alreadyDone || preview.noChange)return preview.error || preview.summary || preview.text;
  const result = assistantCommitComplete(preview.pendingComplete);
  if(!result.ok)return result.error;
  if(completion.undo){
    command.proposal='Mark '+result.name+' not done?';
    return result.name+' is not done anymore.';
  }
  command.unsure=found.unsure;
  if(found.unsure)command.proposal='Mark '+result.name+' done'+when+'?';
  command.finished={name:result.name,when};
  return `Marked ${result.name} done${when}${completion.minutes?', '+sayLength(completion.minutes):''}.`;
}

// Typed App Intent fields win. Days, times and lengths said inside the name
// fill only what is missing, and the reply reads them back.
function newDraft(command,text){
  const {action,timestamp,days,dateOnly}=command, now=Date.now();
  const draft={...assistantEmptyDraft(),kind:action,name:text};
  let {when,repeat,minutes}=command, details='';
  if(!command.understood){
    const read=readDetails(text,now,{repeats:action==='habit'});
    const at=timestamp==null ? null : new Date(timestamp);
    // "Lunch tomorrow at noon" with a separate start: drop the day only if both agree.
    const agrees=!at || !read.when || read.when.day===assistantDayBase(timestamp) && (read.when.minute==null || dateOnly || read.when.minute===at.getHours()*60+at.getMinutes());
    if(read.title && agrees && !(action==='event' && !at && read.when?.minute==null)){
      draft.name=read.title;
      if(!at)when=read.when;
      if(days==null)repeat=read.repeat;
      else if(read.repeat && !(read.repeat.timesPerPeriod===1 && read.repeat.periodDays===days))draft.name=text;
      minutes ??= read.minutes;
    }
  }
  if(draft.name.length>ASSISTANT_NAME_MAX)return {error:`Please give a name of up to ${ASSISTANT_NAME_MAX} characters.`};
  if(minutes!=null){
    if(!Number.isInteger(minutes) || clampDuration(minutes)!==minutes)return {error:'Choose between 1 and 720 minutes.'};
    draft.durationMinutes=minutes;
  }
  if(command.priority!=null)draft.priority=command.priority;
  if(command.topics)draft.topics=command.topics;
  if(command.place)draft.places={ids:[command.place.id],anywhere:false};
  if(command.habitKind==='zero'){
    Object.assign(draft,{habitKind:'zero',repeatMode:'routine'});
  }else if(action==='habit'){
    if(!command.understood && !repeat && UNREAD_REPEAT.test(draft.name))return {error:REPEAT_HELP};
    if(days!=null && ![1,7].includes(days))return {error:'Choose daily or weekly.'};
    repeat ||= {timesPerPeriod:1,periodDays:days ?? 1};
    Object.assign(draft,{habitKind:command.habitKind || 'keepup',repeatMode:'routine',timesPerPeriod:repeat.timesPerPeriod,periodDays:repeat.periodDays,window:whenWindow(when)});
    if(repeat.weekdays?.length)draft.allowedWeekdays=repeat.weekdays;
    if(repeat.monthDays?.length)draft.allowedMonthDays=repeat.monthDays;
    // The app reads "every day at 8" as the hour that starts then.
    if(when?.minute!=null && !when.bound){
      const end=Math.min(1439,when.minute+Math.max(60,minutes || 0));
      draft.window=assistantWindowFromClocks(when.minute,end);
    }
    else if(!when && repeat.part)draft.window=whenWindow({part:repeat.part});
    details=command.habitKind ? `, at most ${repeat.timesPerPeriod===1?'once':repeat.timesPerPeriod===2?'twice':repeat.timesPerPeriod+' times'} ${repeat.periodDays===1?'a day':repeat.periodDays===7?'a week':'every '+repeat.periodDays+' days'}`
      : repeat.timesPerPeriod===1 && !repeat.part && !repeat.weekdays && !repeat.monthDays && [1,7].includes(repeat.periodDays)
      ? ' to repeat '+(repeat.periodDays===1?'daily':'weekly') : ', '+sayRepeat(repeat);
    if(when)details+=when.minute!=null ? ' '+sayWhen({...when,day:now},now).replace(/^today /,'') : ', in the '+when.part;
  }else if(action==='event'){
    let start=timestamp;
    if(start==null && when?.minute!=null)start=new Date(when.day).setHours(0,when.minute,0,0);
    if(start==null || !Number.isFinite(start)){
      command.needs='start';
      return {error:'Please specify a date and time.'};
    }
    const at=new Date(start), minute=at.getHours()*60+at.getMinutes();
    if(when && timestamp==null && minute!==when.minute)return {error:'That clock time does not exist on this date. Choose another time.'};
    draft.durationMinutes=minutes ?? clampDuration((typeof sortSettings === 'object' && sortSettings?.defaultDurationMinutes) || 30);
    draft.appointment={repeat:'once',startDate:dateKey(start),startMinute:minute};
    details=' for '+sayWhen({day:start,minute},now)+', lasting '+sayLength(draft.durationMinutes);
    if(command.weekly){
      Object.assign(draft.appointment,{repeat:'weekly',weekdays:command.weekly.weekdays,until:command.weekly.until || ''});
      details=', '+sayRepeat(command.weekly)+' at '+sayClock(minute)+', lasting '+sayLength(draft.durationMinutes);
    }
    else if(start+draft.durationMinutes*60000<=now)details+='. That time has already passed';
  }else{
    if(command.require && timestamp==null && !when){
      command.needs='due';
      return {error:'When is it due?'};
    }
    if(timestamp!=null){
      const at=new Date(timestamp);
      if(!Number.isFinite(timestamp) || !Number.isFinite(at.getTime()))return {error:'Please specify a date and time.'};
      draft.dueDate=new Date(timestamp).setHours(0,0,0,0);
      if(dateOnly)details=' due '+sayDay(timestamp,now);
      else{
        draft.dueTime=at.toTimeString().slice(0,5);
        details=' for '+sayWhen({day:timestamp,minute:at.getHours()*60+at.getMinutes()},now);
      }
    }else if(when){
      draft.dueDate=when.day;
      if(when.minute!=null && !when.bound){
        const at=new Date(when.day);
        at.setHours(0,when.minute,0,0);
        if(at.getHours()*60+at.getMinutes()!==when.minute)return {error:'That clock time does not exist on this date. Choose another time.'};
        draft.dueTime=at.toTimeString().slice(0,5);
        details=' for '+sayWhen(when,now);
      }else{
        draft.window=whenWindow(when);
        details=(when.part?' for ':' due ')+sayWhen(when,now);
      }
    }
    if(minutes!=null)details+=(details?', taking ':' taking ')+sayLength(minutes);
  }
  details+=sayQualities(command).map(text=>', '+text).join('');
  return {draft,details};
}

// App Intents supply typed fields, never executable JS or arbitrary tool names.
// Shared assistant scripts are classic globals loaded after the native facade.
export async function runCommand(command){
  if(!await window.tingsLoadAssistant())return 'Tings could not load the planner tools. Please reopen Tings.';
  const {action} = command;
  const text = String(command.text || '').trim();
  if(action==='ask' && !command.readOnly){
    const reply=itemInstruction(text,command.recent);
    if(reply)return reply;
  }
  if(['ask','next','today','free','briefing'].includes(action)){
    const answer = await answerQuestion(action, text, assistantBuildContext(),command);
    const spoken=spokenAnswer(answer,action==='free'?[]:load().map(h=>h.name)).replace(command.lines ? /\s*·+\s*/g : /\s*[·\n]+\s*/g, '. ');
    return action==='today' ? spoken : spoken.slice(0,1000);
  }
  if(!text || text.length > ASSISTANT_NAME_MAX)return `Please give a name of up to ${ASSISTANT_NAME_MAX} characters.`;
  if(action === 'complete')return completeItem(text,command);
  if(!['task','event','habit'].includes(action))return 'Unknown Tings action.';
  const made=newDraft(command,text);
  if(made.error)return made.error;
  const {draft,details}=made;
  const result = assistantCommitDraft(draft);
  if(!result.ok)return result.error;
  if(typeof render==='function')render();
  return `Added ${({reduce:'limit',zero:'stop habit'})[command.habitKind] || action} ${draft.name}${details}.`;
}

const DAY_WORDS=/\b(?:agenda|schedule|calendar|plans?|planned|what do i have|what have i got|what's (?:left|on|happening)|anything|everything|my day|days?|meetings?|appointments?|events?|tasks?|habits?|things|left|remaining|(?:my|the) list)\b/;
const BRIEF=/\b(?:briefing|brief me|summary|overview|rundown|recap|(?:catch|fill) me (?:up|in)|update me|my day|(?:day|today|it|things) look(?:s|ing)?(?: like)?)\b/;
const TRY='Try asking what’s next, when you’re free tomorrow, what’s due this week, or when a named item is planned.';
// Each kind of question takes out its own words. Everything else that was said
// must be a day, a time or a plain word, or the answer is "I'm not sure".
async function answerQuestion(action, text, context, command){
  const voiced = typeof assistantNormalizeVoiceTypos === 'function' ? assistantNormalizeVoiceTypos(text) : text;
  let q = plainDays(assistantNormText(voiced).replace(/[?.!]+$/,'').replace(/^(?:hey |okay |ok )?tings(?: planner)?,? /,''))
    .replace(/^(?:can|could|would) you (?:please )?(?=tell|show|check|list|read|find|give)|^please /,'').replace(/^(?:tell|remind) me (?=what|when|how|why|if|did|where|who|which)/,'')
    .replace(/^(when|where) ((?:the|my) .+) (is|are)$/,'$1 $3 $2').replace(/^when (?:am i|will i be|are we) (?:done|finished)\b/,'what is my last thing').replace(/^if i'm /,'am i ')
    .replace(/^(what(?: \w+s)?) (?:haven't i|have i not|didn't i|did i not) (?:do|done|finish|finished|completed?|get done)(?: yet)?/,"$1 is left").replace(/\b(?:is|are)(?:n't| not) (?:yet )?(?:done|finished|completed?)(?: yet)?\b/,'is left');
  // "What must be finished by Friday" asks for what is due.
  q=q.replace(/\b(?:(?:must|should|has to|have to|needs? to|do i (?:have|need) to) (?:be |get |i )?(?:done|finish|finished|complete|completed|ready))\b/,'is due');
  // "Is tomorrow a busy day" and "am I free for lunch on Friday" ask for free time.
  q=q.replace(/^is (?:my )?(.+?) (?:going to be )?(?:a |very |really )*(busy|free|full|packed)(?: day)?$/,(all,when,how)=>readScope(when,context.now).said ? `am i ${how==='free' ? 'free' : 'busy'} `+when : all)
    .replace(/\b(free|busy|available|time) (?:for|at|over|during) (breakfast|lunch|dinner)\b/,(all,word,meal)=>word+' from '+({breakfast:'8 am to 9 am',lunch:'12 pm to 1 pm',dinner:'6 pm to 7 pm'})[meal]);
  const now=context.now, recent=command.recent, unsure=say=>{command.missed=true;return say;};
  const kindOf=word=>/^(?:meeting|appointment)/.test(word) ? 'event' : /^(?:to|chore|errand)/.test(word) ? 'task' : word;
  const kinds=[...new Set([...q.matchAll(/\b(task|habit|event|meeting|appointment|chore|errand|to-?do)s?\b(?! list)/g)].map(match=>kindOf(match[1])))];
  const nextKind=q.match(/\bnext (task|habit|event|meeting|appointment|to-?do)\b/)?.[1];
  const scopeOf=(...own)=>readScope(own.reduce((text,re)=>text.replace(re,' '),q),now);
  if(action === 'briefing')return answerBriefing(context) || 'Open Tings to refresh today’s agenda.';
  if(action === 'today')return answerToday(context);
  if(action === 'free')return availability(q,context);
  if(action === 'next')return answerNext(context,nextKind && kindOf(nextKind));
  // The weather, opening hours, the sun and the way there.
  const around=command.around?.by==='undone' ? null : command.around || readAround(text,{data:context.data,settings:context.settings,now,recent});
  if(around){
    const {say,hid,map,missed}=answerAround(around,context,recent);
    command.map=map;command.lines=/\n/.test(say);  // a week of weather, one day on each line
    if(hid && recent)recent.selected=hid;
    return missed ? unsure(say) : say;
  }
  // What was missed, is not done, or found no place. Also for one named item.
  const undone=readUndone(text,now), lost=!undone && readItemUndone(text,context.data,now);
  if(undone || lost){
    const {say,hids,day,hid,missed}=undone ? answerUndone(undone,context) : answerItemUndone(lost,context);
    if(hids?.length)command.listed={hids,day:day ?? 'today'};
    if(hid && recent)recent.selected=hid;
    return missed ? unsure(say) : say;
  }
  const done=answerDone(q,context);
  if(done)return done;
  if(/^what's (?:up|going on|happening)$/.test(q))return answerBriefing(context) || answerToday(context);
  if(/^what(?:'s| is)? (?:the )?time(?: is it)?(?: now)?$/.test(q))return 'It’s '+clockOf(now)+'.';
  // These know only about today. Another day must not get today's answer.
  const onlyToday=(own,say,answer)=>{
    const scope=scopeOf(own);
    return scope.rest.length ? unsure(notUnderstood(scope)) : scope.today ? answer() : unsure(say);
  };
  const progress=/\b(?:how am i doing|how did i do|how (?:did|has) (?:it|my day|today|everything|this day|the day) (?:go|gone|been)|how was (?:my day|today|the day|it)|(?:did i have|have i had|was (?:it|today|my day|this)) (?:a )?(?:good|productive|busy|successful)(?: day)?|how(?:'s| is) (?:it|my day|today|everything|this day) going|(?:what's |what is |show )?(?:my )?progress|what happened (?:today|to (?:my day|today))|how far (?:along )?am i)\b/;
  if(/^(?:(?:what(?:'s| is| are)|how(?:'s| is| are)|show(?: me)?|do i have|tell me)(?: (?:about|any|all))? )?(?:my |the |a |any )*(?:(?:best|longest|current|habit) )?streaks?(?: (?:right now|now|today|going|at))?$|^how many days in a row(?: have i| do i have)?$/.test(q))return answerStreaks(context);
  if(progress.test(q))return onlyToday(progress,'I can tell how today is going, or what you did on a past day. Try “what did I do yesterday”.',()=>answerProgress(context));
  // "How was yesterday?" is what was done and what was missed.
  const past=q.match(/^how (?:was|did) (?:my )?(yesterday|this week|last week|week|last night|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: go)?$/)?.[1].replace(/^week$/,'this week');
  if(past)return answerDone('what did i do '+past,context)+' '+answerUndone(readUndone('what did i miss '+past,now),context).say.replace(/^(?:Yesterday|On \w+|Last week|In the last 7 days) you /,'You ');
  const size=q.match(/^what's the (longest|shortest) thing today$/)?.[1];
  if(size)return answerSize(context,size);
  if(q==='what can wait today')return answerWait(context);
  if(q==='which day is the busiest')return answerBusiest(context);
  if(/^how long will everything take\b/.test(q)){
    const own=scopeOf(/^how long will everything take\b/);
    if(!notUnderstood(own) && !own.week && !(own.days?.length>1))return answerLoad(own,context);
  }
  const clash=/\b(?:conflict(?:s|ing)?|overlap(?:s|ping)?|clash(?:es|ing)?|double[- ]?booked|at the same time)\b/g;
  if(clash.test(q) && /^(?:is|are|do|does|have|any(?:thing)?|what|which|show|did)\b/.test(q)){
    const scope=scopeOf(clash), no=notUnderstood(scope);
    if(!no)return answerConflicts(scope,context);
  }
  // A question that names an item is about that item, whatever else it says.
  const item=/\b(?:have|got|enough|any) time (?:for|to)\b/.test(q) ? null : answerItem(q,context,recent);
  if(item?.unsure)return unsure(item.unsure);
  if(item && !/^I couldn’t find/.test(item))return item;
  if(/^(?:i'm|i am|i'll be|i will be|we're|we are) (?!free|available)/.test(q))return unsure('To keep time free, say what and when, like “add focus time tomorrow from 2 to 4”.');
  if(/\b(free|available|availability|busy|openings?|(?:have|got|enough|any) time)\b/.test(q)){const say=availability(q,context);return /^(?:am i|are we|will i be|is) (?!.*\bfree\b).*\bbusy\b/.test(q) ? whenBusy(await say) : say;}

  const day=(scope,more)=>{const no=notUnderstood(scope);return no ? unsure(no) : answerDay(scope,context,{kinds,...more});};
  if(/^(?:what(?:'s| is)|when(?:'s| is)) (?:my |the )?(?:next (?:deadline|due date|thing due|task due)|due next)$/.test(q))return answerNextDue(context);
  if(/\b(?:due|deadlines?)\b/.test(q) && !/\b(?:over|past )due\b/.test(q)){
    const scope=scopeOf(/\b(?:due|deadlines?)\b/g,/^how many\b/);
    return scope.rest.length || scope.odd || kinds.some(kind=>kind!=='task') ? unsure(notUnderstood(scope) || 'Only tasks have a due date. Ask what’s due this week.') : answerDue(scope,context);
  }
  if(/\b(?:next|should i (?:do|be doing|work on|start|tackle)|do i (?:do|start)|do now|right now)\b/.test(q) && !/\bnext (?:week|month|year|few|couple|\d|\w+ days|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(q)){
    const scope=scopeOf(/^(?:when|where)(?:'s)?\b|\b(?:next|first|work on|start(?: with)?|tackle)\b/g), no=notUnderstood(scope);
    if(no)return item || unsure(no);
    return scope.today && !scope.hours ? answerNext(context,nextKind && kindOf(nextKind)) : answerDay(scope,context,{kinds,edge:/\b(?:next|first)\b/.test(q) && !scope.week ? 'first' : null});
  }
  if(item)return item;
  if(/\b(?:freest|quietest|least busy)\b/.test(q)){
    const no=notUnderstood(scopeOf(/\b(?:freest|quietest|least busy)\b/g));
    return no ? unsure(no) : (await assistantAnswerSchedule({query:'freest'},context)).text;
  }
  if(/\bmiss(?:ed)?\b/.test(q))return onlyToday(/\b(?:did|miss(?:ed)?)\b/g,'I can only tell what you missed today.',()=>answerUndone({kind:'missed',kinds,days:[assistantDayBase(now)]},context).say);
  if(/\b(?:overdue|past due|over due|late|behind)\b/.test(q)){
    const scope=scopeOf(/\b(?:overdue|past due|over due|late|behind)\b/g,/^how many\b/), no=notUnderstood(scope);
    if(no)return unsure(no);
    return (scope.today || scope.week) && !scope.hours ? answerOverdue(context,kinds,/^how many\b/.test(q)) : /\blate\b/.test(q) && !/\bdue\b/.test(q) ? unsure('I’m not sure what you mean by “late”. Ask what’s overdue, or say a time like “after 6 PM”.') : unsure('I can only tell what is overdue now.');
  }
  const over=/\b(?:done|finished|completed)\b/;
  if(over.test(q)){
    const scope=scopeOf(over), no=notUnderstood(scope);
    return no || scope.said || !kinds.length ? unsure(no || 'Try “what did I do today”, or “finished tasks”.') : kinds.map(kind=>assistantAnswerItems({query:'list',kind,status:'done'},context).text).join(' ');
  }
  const left=/\b(?:left|remaining|still|else)\b/.test(q), many=/^how many\b/.test(q);
  const edge=/^(?:what|when|which|show|tell)\b/.test(q) ? /\b(?:first|earliest|start|starts|begin|begins)\b/.test(q) ? 'first' : /\b(?:last|latest|end|ends|finish|finishes)\b(?! (?:week|month|year|night|\w+day))/.test(q) ? 'last' : null : null;
  const scope=scopeOf(/^how(?:'s| is| are| does| do| will| many| much)?\b/,...(edge ? [/^when(?:'s)?\b/,/^what time\b/,/\b(?:first|earliest|starts?|begins?|last(?! (?:week|month|year|night|\w+day))|latest|ends?|finish(?:es)?)\b/g] : []));
  // "Anything important on Friday?" Without a day these are a filter of the list.
  const level=q.match(/\b(urgent|critical|important|(?:high|top)[ -]priority)\b/)?.[1];
  if(level){
    const own=scopeOf(/\b(?:urgent|critical|important|(?:high|top)[ -]priority)\b/g);
    if(own.said && !notUnderstood(own))return day(own,{level:level.replace('critical','urgent').replace('-',' ')});
  }
  // "Any work stuff tomorrow?" Without a day it is a filter too.
  const about=/^(?:what|which|any|anything|something|is there|are there|do i have|have i got|show|list|give|how many|how much|my)\b/.test(q) && topicIn(q,context.data);
  if(about){
    const own=readScope(about.rest.replace(/^how (?:many|much)\b/,''),now);
    if(own.said && !notUnderstood(own))return day(own,{topic:about.name});
  }
  const asksPlan=scope.said || DAY_WORDS.test(q) || BRIEF.test(q);
  if(!asksPlan)return TRY;
  const no=notUnderstood(scope);
  if(no)return unsure(no);
  if(!scope.said && kinds.length && !edge)return kinds.map(kind=>answerList(kind,context)).join(' ');
  if(scope.today && !scope.hours && !kinds.length && !left && !edge && BRIEF.test(q))return answerBriefing(context) || answerToday(context);
  return day(scope,{left,many,edge});
}
