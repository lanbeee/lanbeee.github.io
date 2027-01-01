import {spokenAnswer} from './speech.js';
import {dayLife, matchSpoken, phrases, plainNext, readWhen, renamed, sayDay, splitLength, splitWhen, tidy, titled, twoDays} from './words.js';
import {firstReminder, wantsReminder} from './reminders.js';
import {asNew, clearlyNew, placed, sayCreation, soundsNew, spokenCreation, timeLast, qualities} from './create.js';
import {plainly} from './plain.js';
import {sameAs} from './asks.js';
import {moveEvent, moveTask, resize, shiftOn, spokenEdit} from './edits.js';
import {systemChange, systemItems} from './typed.js';
import {readCompletion, taskDeadlineEdit, runCommand} from './commands.js';
import {mergeChanges} from './merge.js';
import {asksForPlan} from './scope.js';
import {speakable} from './answers.js';
import {nameIn} from './mention.js';
import {readAround} from './around.js';
import {readItemUndone, readUndone} from './undone.js';
import {
  asCandidates,
  itemLabel,
  identifyItem,
  isQuestion,
  needleCreation,
  cleanVoice,
  formatFocusChanges,
  joinSpokenList,
  focusedInstructionFallback,
  sayOnDay
} from './items.js';

function needleAvailable(){
  // The voice panel lends the model that the web app already downloaded.
  if(globalThis.voiceNeedle)return true;
  if(typeof plannerNeedleFocus!=='function' || typeof plannerNeedleRankFields!=='function')return false;
  if(typeof plannerNeedleReady==='function')return Boolean(plannerNeedleReady());
  return true;
}

function wireFocusNeedleHost(){
  if(globalThis.voiceNeedle)return;
  globalThis.assistantNeedleFocusRequest = async (payload, type = 'focus') => {
    if(type === 'rankFields'){
      const raw = plannerNeedleRankFields(
        JSON.stringify(payload && payload.fields || []),
        JSON.stringify(payload && payload.queries || [])
      );
      return JSON.parse(raw || '{"rankings":[]}');
    }
    const raw = plannerNeedleFocus(
      String(payload && payload.system || ''),
      JSON.stringify(payload && payload.tools || []),
      String(payload && payload.request || ''),
      Number(payload && payload.maxNewTokens) || 768
    );
    const parsed = JSON.parse(raw || '{"success":false,"error":"Empty assistant response."}');
    if(parsed && parsed.success === false && parsed.error)throw new Error(parsed.error);
    return parsed;
  };
}

export function diffItems(before, after){
  const original = new Map(before.map(h=>[h.hid,h]));
  const updates = [];
  for(const item of after){
    const old = original.get(item.hid);
    if(!old)updates.push({item});
    else {
      const fields = Object.keys(item).filter(k=>JSON.stringify(item[k])!==JSON.stringify(old[k]));
      // A concurrent date edit must never pull a fixed clock from a different day.
      if(item.type==='task' && !item.appointment && (fields.includes('dueDate') || fields.includes('eventTime'))){
        for(const key of ['dueDate','eventTime'])if(!fields.includes(key))fields.push(key);
      }
      if(fields.length){
        const select = row => Object.fromEntries(['hid','name',...fields].map(k=>[k,row[k]]));
        updates.push({item:select(item),old:select(old),fields});
      }
    }
  }
  return updates;
}

function extractSettingsDelta(beforeSettings, afterSettings){
  const delta = {};
  const oldTopics = new Set((beforeSettings.topics || []).map(t=>String(t).toLowerCase()));
  const newTopics = (afterSettings.topics || []).filter(t=>!oldTopics.has(String(t).toLowerCase()));
  if(newTopics.length)delta.topics = newTopics;
  const oldProfiles = new Map((beforeSettings.weatherProfiles || []).map(p=>[p.id, JSON.stringify(p)]));
  const newProfiles = (afterSettings.weatherProfiles || []).filter(p=>oldProfiles.get(p.id) !== JSON.stringify(p));
  if(newProfiles.length){
    delta.weatherProfiles=newProfiles;
    delta.previousProfiles=(beforeSettings.weatherProfiles || []).filter(p=>newProfiles.some(next=>next.id===p.id));
  }
  return Object.keys(delta).length ? delta : null;
}

// "Kids have school at 8" tells something. It may not be meant as a new item.
const TELLS=/\b(?:has|have|had|called|said|says|told|wants?|wanted|needs|asked|moved|started|goes|comes|came|went)\b/i;
const draftKeys=['changes','unresolved','dependencies','requests','eventScope','occurrenceDate','scopeSource','fieldEvidence','notes','needsInterpretation'];

// Answers about the agenda must match the app, so they need its planner's week.
// Most commands never look at the week and must not wait for it: the first look
// stops the command, which then starts over with the week in place.
async function runWithAppWeek(request,planWeek){
  const saved = new Map(), first = structuredClone(request), settings = sortSettings;
  for(let i=0;i<localStorage.length;i++)saved.set(localStorage.key(i),localStorage.getItem(localStorage.key(i)));
  const quick = buildWeekAgenda;
  let wanted = false, answer;
  buildWeekAgenda = ()=>{wanted = true;throw new Error('the week is not planned yet');};
  try{ answer = await runCommand(request); }
  catch(error){ if(!wanted)throw error; }
  finally{ buildWeekAgenda = quick; }
  if(!wanted)return answer;
  localStorage.clear();
  for(const [key,value] of saved)localStorage.setItem(key,value);
  sortSettings = settings;
  bumpPlannerDataRevision();
  _homeRenderedWeek = await planWeek();
  for(const key of Object.keys(request))delete request[key];
  return runCommand(Object.assign(request,first));
}

// Tings reads short everyday requests word for word before it needs the model.
// Ask that reader first, so a phone without the model never starts inference.
function readsWithoutModel(text,hid,h,context){
  if(typeof assistantEverydayPlan!=='function')return false;
  if(context?.draft || context?.scopeRequest)return true;
  if(/^(?:plan|unplan) (?:it|this) ./i.test(text))return h.type!=='task' && !h.appointment;
  const session=assistantFocusOpen({operation:'edit',kind:assistantFocusKindOf(h),targetId:hid});
  const plan=session && assistantEverydayPlan(session,text);
  return Boolean(plan && !plan.revise && (plan.edits?.length || plan.actions?.length || plan.asks?.length || plan.answers || plan.answer));
}

// One command on a disposable copy of the planner: `localStorage` must already be
// that copy. Nothing is saved here. The caller asks the person, then merges
// `updates` into the live data. Siri runs this while the app is closed, and the
// app's own voice panel runs it in a worker.
export async function runVoice(input,{planWeek}){
  const {recent={}, completions, snapshot} = input;  // `page` is set when the app's own voice panel asks.
  let {command} = input;
  globalThis.updateQuotaBar=()=>{};
  // The page keeps this one with the form it fills in. A new task needs it for its time.
  globalThis.parseTaskWhen ??= (day,time)=>{
    const at=day && String(time || '').trim() ? new Date(`${day}T${time}`).getTime() : NaN;
    return Number.isFinite(at) ? at : null;
  };
  // The WebView's logTing also renders cards. Use the same data primitive here.
  globalThis.logTing=(index,opts)=>{
    const rows=load();
    if(!rows[index])return false;
    recordHabitCompletion(rows[index],{...opts,at:opts.at ?? Date.now()});
    return save(rows);
  };
  sortSettings = loadSortSettings();
  const settingsBefore = JSON.parse(JSON.stringify(sortSettings));
  _homeRenderedWeek = null;
  const data = load();
  const base = load();
  for(const entry of completions || [])applyNativeCompletion(data,entry);
  localStorage.setItem(KEY,JSON.stringify(data));
  const before = load();
  window.tingsLoadAssistant = async ()=>true;
  let request = {...command, recent}, proposal, said, directAnswer = null;
  const decline = (answer, extra = {}) => ({answer, updates: [], ...extra});

  if(command.action === 'selection'){
    const current = input.selection;
    const age = Date.now() - current?.at;
    const rows = before.filter(h=>h.hid === current?.hid);
    const active = age >= 0 && age < 600000 && rows.length === 1 && itemLabel(rows[0]) === current.label;
    if(!command.text){
      if(command.hid){
        const byId = before.filter(h=>h.hid === command.hid);
        return {candidates: byId.length === 1 ? [{hid:byId[0].hid, name:byId[0].name, label:itemLabel(byId[0])}] : []};
      }
      return {candidates: active ? [{hid:current.hid, name:rows[0].name, label:current.label}] : []};
    }
    return identifyItem(command.text, recent, before) || decline('I could not find that item. Please say its saved name.');
  }

  if(command.action === 'items')return {rows:systemItems(command,before,Date.now())};
  if(command.action === 'change'){
    const h = data.find(row=>row.hid === command.hid);
    if(!h)return decline('That item is no longer in Tings.',{failed:true});
    const result = systemChange(command.change,h,Date.now());
    if(result.error)return decline(result.error,{failed:true});
    // Siri filled in one day for a habit. The editor plans it like a spoken one.
    if(result.instruction)command={action:'ask',text:result.instruction,focus:{hid:h.hid,label:itemLabel(h),name:h.name}};
    else{
      if(!save(data))return decline('Could not save that change.',{failed:true});
      directAnswer = result.answer;
    }
  }else if(command.typed)command={...command,text:titled(command.text),understood:true};
  request={...command,recent};

  const followUp=command.action==='complete' && command.context?.needsName;
  // The answer to "What should I call it?" completes the first sentence.
  if(command.identify && command.context?.more){
    const more=command.context.more;
    // "Schedule a meeting." - "With Ana." / "Tomorrow at 2."
    const kind=more.match(/\b(appointment|meeting) called$/)?.[1], said=tidy(command.text);
    if(kind && /^(?:with|for|about|at|called|named) /i.test(said) || kind && !splitWhen('x '+said,Date.now()).title?.replace(/^x\b/,'').trim())command={...command,text:more.replace(/ called$/,'')+' '+said,context:undefined};
    else     command={...command,text:more+' '+(/ (?:on|at)$/.test(more) ? command.text.replace(/^\s*(?:on|at|for|by)\s+/i,'') : / to$/.test(more) ? command.text.replace(/^\s*to\s+/i,'') : / called$/.test(more) ? command.text.replace(/^\s*(?:(?:it's |it is )?(?:called|named)|call it|to|it's)\s+/i,'') : command.text)};
  }
  // "Can you please", "uh" and "thanks" say nothing about the request.
  if(command.identify && !command.focus && !command.context){
    const text=plainly(command.text);
    command={...command,text:sameAs(text) || text};
  }
  // "Will it rain on Friday" and "is the gym open" never name or change an item.
  // "Things I didn't do today" is a question too, not something new.
  const around=command.identify && !command.focus && !command.context ? readAround(command.text,{data:assistantHabitRows(before).map(row=>row.habit),settings:sortSettings,now:Date.now(),recent,closed:!input.page})
    || (readUndone(command.text,Date.now()) || readItemUndone(command.text,before,Date.now()) ? {by:'undone'} : null) : null;
  if(command.identify && !command.focus && !around)command={...command,text:timeLast(command.text,Date.now())};
  const askedCompletion=command.identify && !command.focus && !around && readCompletion(command.text,before,'ask');
  let named=false;
  if(command.identify && !command.focus && !around && !askedCompletion && !soundsNew(command.text)
    && !before.some(h=>assistantNormText(h.name)===assistantNormText(command.text))){
    // One sentence that names an item and its change goes straight to the
    // editor. The proposal says both, so one yes is enough.
    let edit=spokenEdit(command.text,before);
    if(edit?.pronoun){
      const rows=assistantHabitRows(before).filter(row=>row.hid && row.hid===recent.hid && Date.now()-recent.at<600000);
      if(!rows.length)return decline('Which item? Please say its name too.');
      edit={...edit,rows};
    }
    if(edit?.rows.length>1)return {candidates:asCandidates(edit.rows),instruction:edit.instruction};
    if(edit){
      const {hid,habit}=edit.rows[0];
      if(/^(?:delete|remove|cancel) it(?: (?:from|off)\b.*)?$/i.test(edit.instruction))
        return decline('I can’t delete items by voice yet. Open '+habit.name+' in Tings to delete it.');
      if(/^(?:edit|update|change|open) it$/i.test(edit.instruction))return {candidates:asCandidates(edit.rows)};
      named=true;
      command={...command,text:edit.instruction,focus:{hid,label:itemLabel(habit),name:habit.name}};
    }
  }
  if(command.focus){
    const {hid} = command.focus;
    const found = before.filter(h=>h.hid === hid);
    if(found.length !== 1)return decline('That item is no longer available. Please select it again.');
    const h = found[0];
    const shifted = shiftOn(command.text);
    if(shifted && h.appointment && h.appointment.repeat!=='once')command={...command,text:shifted.day,context:{hid,scopeRequest:shifted.shift}};
    else if(shifted){
      const at=h.appointment ? appointmentOccurrence(h,h.appointment.startDate)?.start : h.eventTime ?? h.dueDate, day=readWhen(shifted.day,Date.now())?.day;
      if(at==null || assistantDayBase(at)!==day)return decline('I didn’t catch that change. Say the new time, like “'+shifted.day+' at 3 PM”.');
      command={...command,text:shifted.shift};
    }
    const length = resize(command.text,h);
    command={...command,text:renamed(length || command.text)};
    if(itemLabel(h) !== command.focus.label)return decline('That item changed. Please select it again.');
    if(typeof assistantFocusImported === 'function' && assistantFocusImported(h)){
      return decline('Edit imported items in their original calendar.');
    }

    // A habit has no date of its own. Moving it means planning that day.
    if(h.type!=='task' && !h.appointment){
      command={...command,text:command.text.replace(/^(?:move|change|push|switch|shift) (?:it|this) to (?:the )?(morning|afternoon|evening|night)s?$/i,(all,part)=>/night/i.test(part) ? 'do it at night' : 'do it in the '+part)};
      const move=tidy(command.text).match(/^(?:move|reschedule|postpone|push|put|schedule) (?:it|this) (?:(?:to|until|till|for|on) )?(.+)$/i);
      const when=move && readWhen(move[1],Date.now());
      if(when && !when.delay)command={...command,text:'plan it '+move[1]};
      command={...command,text:command.text.replace(/^(plan|unplan) (it|this) (?:for|on) /i,'$1 $2 ')};
    }
    // A task has a due date instead of a plan.
    if(h.type==='task' && !h.appointment)command={...command,text:command.text.replace(/^(?:(?:finish|complete|do|get|have) (?:it|this) (?:done |finished |ready )?)?(?=by )/i,'due ')};
    if(h.type==='task' || h.appointment)command={...command,text:command.text.replace(/^(?:plan|schedule) (?:it|this) (?:for |on )?(?=.)/i,'move it to ')};
    let modelled=false;
    const reply=(answer,context=named?{hid}:undefined,more)=>({answer,updates:[],selected:hid,selection:command.focus,context,...more});
    const context=command.context?.hid===hid ? command.context : null;
    const unread=()=>'I didn’t catch that change. Try '+(h.appointment ? 'move it to 3 PM, or 45 minutes' : h.type==='task' ? 'due Friday, 45 minutes, or high priority' : 'make it weekly, 45 minutes, or high priority')+'.';
    // A change cannot wait. Read as a date, "any day starting next month" is wrong.
    const later=!context && command.text.match(/^(.*\S),? ((?:starting|beginning|effective|as of|from)(?: from| on| in)? (?:the )?(?:next (?:week|month|year)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|january|february|march|april|may|june|july|august|september|october|november|december)(?: \d+(?:st|nd|rd|th)?)?(?: on(?:wards?)?)?)$/i);
    if(later && !/^(?:(?:move|set|change|plan|schedule|put|make|do) )?(?:it|this)?$/i.test(later[1]))return reply('I can’t make a change “'+later[2]+'”. Say it without that, and it starts now.',undefined,{missed:true});
    const once=h.type==='task' && !h.appointment || h.appointment?.repeat==='once';
    if(once && /^(?:from|since|starting|beginning)(?: from| on)? (?:the )?\S+$/i.test(command.text))return reply('Say the day to move it to, like “Friday”.',undefined,{missed:true});
    if(once && /\b(?:first|second|third|fourth|last) (?:mon|tues|wednes|thurs|fri|satur|sun)day of (?:the|this|next) month\b/i.test(command.text))return reply('It happens once. Say the date, like “March 27”.',undefined,{missed:true});
    // "Friday instead of Monday" is Friday. Without a new day, Monday is not what was meant.
    command={...command,text:command.text.replace(new RegExp(`(?<=\\S),? (?:and )?not (?:on |at )?(?:${phrases.DAY}|${phrases.CLOCK_ANY})$`,'i'),'')};
    const swap=command.text.match(new RegExp(`^(.+?),? (?:instead of|rather than) (?:on |at )?(?:${phrases.DAY}|${phrases.CLOCK_ANY})$`,'i'));
    if(swap && !new RegExp(`\\b(?:${phrases.DAY}|${phrases.CLOCK_SURE}|this (?:morning|afternoon|evening))\\b`,'i').test(swap[1]))return reply(unread(),undefined,{missed:true});
    command={...command,text:(swap ? swap[1] : command.text).replace(/\bdue (?:around|about) (?=\d)/i,'due at ')};
    const two=once && (h.appointment || /^(?:move|reschedule|postpone|push|shift|change|due|make it due)\b/i.test(command.text) || !/ or /i.test(command.text)) && twoDays(command.text,Date.now());
    if(two)return reply(two,undefined,{missed:true});
    if(once && /^(?:move|reschedule|postpone|push|shift) (?:it|this) to (?:mon|tues|wednes|thurs|fri|satur|sun)day,? and (?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/i.test(command.text))return reply('It happens once. Say one day.',undefined,{missed:true});
    // "Due in 3 hours" is a moment, not a length. "At 3:30" is in the afternoon.
    if(h.type==='task' && !h.appointment)command={...command,text:command.text.replace(/^(?:make it |it's |it is |it's now )?due in (?=.+ (?:minutes?|mins?|hours?|hrs?|half)$)/i,'move it to in ')};
    const clocked=/\bmorning\b/i.test(command.text) ? command.text : command.text.replace(/\b((?:at|by|before|after|around) (?:12|[1-6]):[0-5]\d)(?! ?[ap]\.?m|:)\b/gi,'$1 pm');
    let deadline=!context?.draft && !context?.scopeRequest && taskDeadlineEdit(clocked,h,true);
    // Bare hours, "push it back an hour" and one-time events.
    const fits=!context?.draft && !context?.scopeRequest, part=fits && moveTask(command.text,h,Date.now());
    const move=part?.hours ? part : fits && !(deadline?.action || deadline?.askDate) && (moveEvent(command.text,h,Date.now()) || part);
    if(move)deadline=move;
    const completion=!context && !needleAvailable() && readCompletion(command.text,before,'focus');
    if(completion){
      request={action:'complete',text:'it',completion,recent:{hid,at:Date.now(),locked:true}};
      proposal='Mark '+h.name+' done'+(!completion.date || completion.date==='today' ? '' : ' for '+(/^\w+day$/.test(completion.date) && completion.date!=='yesterday' ? completion.date[0].toUpperCase()+completion.date.slice(1) : completion.date))+'?';
    }else if(deadline){
      if(deadline.askDate)return reply(deadline.answer,{hid,askDate:true});
      directAnswer=deadline.answer;
      if(deadline.action){
        const row=data.find(item=>item.hid===hid);
        if(deadline.appointment){
          row.appointment=deadline.appointment;
          if(deadline.minutes)row.durationMinutes=deadline.minutes;
          row.allowedTimeStart=deadline.minute;
        }else{
          row.dueDate=deadline.dueDate;
          row.eventTime=deadline.eventTime;
          if(deadline.minutes)row.durationMinutes=deadline.minutes;
          if(deadline.hours)[row.allowedTimeStart,row.allowedTimeEnd]=deadline.hours;
        }
        if(!save(data))return decline('Could not save that change.');
        proposal='For '+h.name+', '+deadline.action+'?';
      }
    }else if(((modelled=!readsWithoutModel(command.text,hid,h,context)) ? needleAvailable() : true) && typeof assistantFocusOpen === 'function' && typeof assistantFocusRunFieldTurn === 'function'){
      if(needleAvailable())wireFocusNeedleHost();
      // Only inspect the permissions iOS reported. Delivery is reconciled
      // after Swift confirms the proposal, never from this temporary context.
      globalThis.TingsNative=input.page && !input.page.native ? null : {isNative:true,platform:input.page?.native || 'ios',notifications:{
        permissions:async()=>({display:command.notificationsAllowed?'granted':'denied'}),
        exactAlarmPermission:async()=>({exact_alarm:command.alarmsAllowed?'granted':'denied'})
      }};
      globalThis.reconcileNativeRemindersNow=async()=>{};
      localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY,JSON.stringify({version:4,...snapshot.prefs}));
      const kind=assistantFocusKindOf(h);
      const session=assistantFocusOpen({operation:'edit',kind,targetId:hid});
      if(!session)return decline('That item cannot be edited right now.');
      // Carry only editor state within this conversation. Always reopen the live ID.
      let instruction=command.text;
      if(context?.draft){
        if(context.source!==JSON.stringify(h))return reply('That item changed. Please repeat the change.');
        for(const key of draftKeys)if(key in context.draft)session[key]=context.draft[key];
      }
      if(context?.answer)session.answer=context.answer;
      if(context?.scopeRequest){
        const choice=assistantNormText(instruction).replace(/[?.!]+$/,'');
        const series=/^(?:all|all dates|every occurrence|(?:the )?(?:whole |entire )?series)$/.test(choice);
        const day=assistantParseDue(plainNext(choice.replace(/^(?:just |only )?(?:on )?/,''),Date.now()));
        if(!series && (day==null || !appointmentOccurrence(h,dateKey(day))))
          return reply('Say all dates or the date of an occurrence.',context);
        assistantFocusSetScope(session,series?'series':'occurrence',series?'':dateKey(day));
        instruction=context.scopeRequest;
      }
      const phrase=assistantNormText(instruction).replace(/[.!]+$/,'');
      const cmdPhrase=typeof assistantNormalizeVoiceTypos==='function'?assistantNormText(assistantNormalizeVoiceTypos(instruction)).replace(/[.!]+$/,''):phrase;
      const plan=cmdPhrase.match(/^(plan|unplan) (?:it|this) (.+)$/);
      const remove=cmdPhrase.match(/^remove (.+?)(?:'s|’s) plan$/);
      const pending=session.unresolved.find(u=>u.blocking!==false && !u.genericFallback);
      const choice=pending?.choices?.find(c=>assistantNormText(c.label || c)===phrase || c.id===phrase);
      if(choice){
        assistantFocusApplyChoice(session,pending.field,choice.id || choice);
      }else if((plan || remove) && assistantParseDue(plan?.[2] || remove[1])!=null){
        const action=assistantFocusBuildAction(session,plan?.[1] || 'unplan',cmdPhrase);
        session.itemActions=action ? [action] : [];
      }else{
        await assistantFocusRunFieldTurn(session,instruction,{});
      }
      const actions=session.itemActions || [];
      if(session.answer?.text && !actions.length && !session.changes.length){
        return reply(cleanVoice(session.answer.text,h.name),{...context,hid,answer:session.answer});
      }
      // "This skips only that date" is a remark, not a question.
      const remark=session.changes.length && session.unresolved.find(u=>u.notice);
      const issue=session.unresolved.find(u=>u.blocking!==false && !u.genericFallback && u!==remark);
      if(kind==='event' && (!session.eventScope || session.eventScope==='occurrence' && !session.occurrenceDate) && session.changes.length){
        return reply('For the whole series or one date? Say all dates or give the occurrence date.',{hid,scopeRequest:instruction});
      }
      if(issue){
        const draft=Object.fromEntries(draftKeys.map(key=>[key,session[key]]));
        const options=issue.choices?.map(c=>c.label || c).filter(Boolean);
        const prompt=issue.question.replace(/^Please specify (.+); I couldn’t extract it reliably\.$/,'What should the $1 be?')+(options?.length && !options.every(o=>issue.question.toLowerCase().includes(String(o).toLowerCase()))?' Say '+options.join(' or ')+'.':'');
        return reply(cleanVoice(prompt,h.name),{hid,draft,source:JSON.stringify(h),
          acceptsYesNo:issue.choices?.some(c=>['yes','no'].includes(c.id))},{options});
      }
      const blocked=actions.find(a=>!a.ready);
      if(blocked)return reply(cleanVoice(blocked.summary,h.name));
      const parts=[];
      if(session.changes.length){
        session.unresolved=[];
        parts.push(...formatFocusChanges(session));
        if(!parts.length)return reply('No settings changed.');
        session.interpretationApproved=assistantFocusFingerprint(session);
        const committed=await assistantFocusCommit(session);
        if(!committed?.ok)return reply(cleanVoice(committed?.error || 'Could not apply that change.',h.name));
      }
      // All writes here are to the disposable snapshot. Swift confirms the whole
      // proposal before publishing it, including every date in a multi-day log.
      while(actions.length){
        const action=actions[0];
        const result=assistantFocusCommitAction(session,0);
        if(!result.ok)return reply(cleanVoice(result.error,h.name));
        // Another day or time for a plan is still a plan.
        parts.push(spokenAnswer(action.summary.replace(`Replace ${h.name} on `,`Plan ${h.name} on `).replace(/[?.!]+$/,'').replace(/( on | for )?\b(\d{4}-\d\d-\d\d)\b/g,(_,lead,key)=>{
          const day=sayDay(new Date(key+'T12:00:00').getTime(),Date.now());
          return lead && /^(?:to|yester)/.test(day) ? ' '+day : (lead || '')+day;
        }),[h.name]));
      }
      if(!parts.length){
        const asked=session.unresolved.find(u=>!u.genericFallback && !/^Which setting should change/.test(u.question))?.question;
        return reply(asked ? cleanVoice(asked,h.name) : unread(),undefined,{missed:true});
      }
      const scope=kind==='event' && h.appointment.repeat!=='once'
        ? session.eventScope==='series'?' on all dates':' '+sayOnDay(new Date(session.occurrenceDate+'T12:00:00').getTime()) : '';
      // Words only the model could read are agreed to first. So is a new topic.
      request.unsure=modelled || /\b(?:get|getting|got|am|i'm|i’m|be) home\b/i.test(instruction) || !!extractSettingsDelta(settingsBefore,loadSortSettings())?.topics;
      const summary=joinSpokenList(parts);
      said={scope:scope.trim(),text:summary,note:cleanVoice(session.changes.length && session.answer?.text || remark?.question || '',h.name)};
      proposal=(!session.changes.length && !scope && summary.includes(h.name) ? '' : 'For '+h.name+scope+', ')+summary+'?';
      const newName=session.changes.length===1 && session.changes[0].field==='name';
      const done=!session.changes.length && proposal.match(/^(Plan|Mark|Log|Remove|Undo) (.+)\?$/);
      const past={Plan:'Planned',Mark:'Marked',Log:'Logged',Remove:'Removed',Undo:'Undid'};
      directAnswer=done?past[done[1]]+' '+done[2]+'.':newName?'Renamed to '+load().find(row=>row.hid===hid).name+'.':'Updated '+h.name+'.';
    } else {
      // Needle 3 is not installed yet — use deterministic single-setting fallback.
      const instruction = focusedInstructionFallback(command.text, h, before);
      if(!instruction)return reply(unread()+(input.page ? '' : ' For bigger changes, say Download Needle in Plan with Tings Planner.'),undefined,{missed:true});
      request = {
        action: instruction === 'complete' ? 'complete' : 'ask',
        text: instruction === 'complete' ? 'it' : instruction,
        recent: {hid, at:Date.now(), locked:true}
      };
      const action = instruction === 'complete' ? 'mark it done' : instruction.replace(/[?.!]+$/,'').replace(/^[A-Z](?=[a-z])/,c=>c.toLowerCase());
      proposal = 'For ' + h.name + ', ' + action + '?';
    }
  } else if(followUp){
    const completion=readCompletion(command.text,before,'complete');
    if(completion.error)return decline('I need the saved name to log that. Nothing changed.');
    completion.date ||= command.context.date;
    request={action:'complete',text:completion.text,completion,recent};
  } else if(askedCompletion){
    if(askedCompletion.needsName)return decline(askedCompletion.error,
      {context:{needsName:true,date:askedCompletion.date}});
    if(askedCompletion.error)return decline(askedCompletion.error);
    request={action:'complete',text:askedCompletion.text,completion:askedCompletion,recent};
  } else if(around){
    request.readOnly=true;request.around=around;
  } else if(command.identify){
    const now=Date.now(), q=assistantNormText(command.text).replace(/[?.!]+$/,'');
    // "Omar can't make it tomorrow" is news, not something to do.
    const remark=!/^(?:what|when|how|why|who|which|where|is|are|am|do|does|did|can|show|list|tell)\b/.test(q) && /\b(?:can't|cannot|can not|won't|will not|isn't|aren't)\b/.test(q);
    const asks=asksForPlan(q,now);
    let create=asks ? null : spokenCreation(command.text,now);
    if(!create){
      const selection = identifyItem(command.text, recent, before);
      if(selection)return selection;
      if(!asks)create = needleCreation(command.text);
    }
    // "Lunch with Omar tomorrow at noon" needs no "add" to be clear.
    if(!create && !asks && !isQuestion(q.replace(new RegExp(` (?:(?:by|on|before) )?(?:${phrases.DAY}|tonight|next)$`),'')) && !/^(?:i|i'm|i've|i'll|we|we're|you|he|she|it|it's|they|that|this)\b/.test(q) && !remark){
      const clean=splitLength(dayLife(qualities(asNew('add '+tidy(command.text))).body.replace(/^add /,''))).text, body=placed(clean)?.name || clean, first=splitWhen(body,now,{anywhere:true});
      // "Tomorrow call the bank": the day may also come first.
      const when=splitWhen(body,now).when || (clearlyNew(first.title) ? first.when : null);
      // So is "yoga every Tuesday at 6 PM".
      const guess=when || /\b(?:every|each|daily|weekly|(?:once|twice|times) (?:a|per))\b/i.test(command.text) ? spokenCreation('add '+tidy(command.text),now) : null;
      // Without "add" it must read like a thing to do, not like a remark or an order to Tings.
      const plain=guess && !guess.unclear && !/^(?:(?:\w+ me|clear (?:my|the) (?:day|schedule|calendar|week|weekend|morning|afternoon|evening)|gimme|slide|bump|shift|postpone|reschedule|delay|shove|drag|untag|unmark|call off|can|could|should|would|will|may|might|must|shall|have|has|had|play|start|stop|find|search|explain|describe|select|open|close|show|filter|turn|use|set|change|move|mark|delete|remove|rename|undo|skip|never|don't|do not|no|not|maybe|perhaps|only|just|if|unless|what)\b)|\b(?:is|are|was|were|isn't|aren't|has been|have been|will be|should be)\b/i.test(guess.text || '');
      if(guess && (when || guess.repeat || guess.weekly || guess.error) && (plain || guess.error && !guess.unclear))create={...guess,unsure:!guess.error && !guess.repeat && !guess.weekly && (guess.when?.minute==null || TELLS.test(guess.text)) && !clearlyNew(guess.text)};
      // "Shove the dentist to next week" is about the saved dentist, not a new task.
      if(create?.unsure && nameIn(create.text,before)?.sure)create=null;
    }
    // "Add Sana to lunch": lunch is saved, and has no list inside it.
    const inside=create?.text && /^(?:add|put) /i.test(command.text) && create.text.match(/^.+ (?:to|onto|into) (?:the |my )?(.+)$/i);
    if(inside && ['exact','same','contains','part'].includes(matchSpoken(speakable(before),inside[1]).kind))create.unsure=true;
    // A name that holds leftovers of the sentence is shown before it is added.
    if(create?.odd)create.unsure=true;
    // "Let's meet at six" says nothing to add. "Remind me to leave at 6" does.
    if(create && /^(?:meet|go|do|get|take|make|call|talk|see|leave|come|eat|start|finish|be|try|wait)$/i.test(create.text || '') && !/^(?:add|remind|create|new|put|schedule|don't|i\b)/i.test(command.text))create.unsure=true;
    if(create?.error)return decline(create.error,create.context?{context:create.context}:{});
    if(create){
      request = create;
      proposal = sayCreation(create.understood ? create : {...create,
        when:create.timestamp ? {day:assistantDayBase(create.timestamp),minute:create.dateOnly?null:new Date(create.timestamp).getHours()*60+new Date(create.timestamp).getMinutes()} : null,
        repeat:create.days ? {timesPerPeriod:1,periodDays:create.days} : null},now);
    } else {
      if(remark || !asks && !isQuestion(q) && !/\b(what|when|how|why|do|can|is|am|my|list|show|tell|free|available|availability|busy|agenda|schedule|today|tomorrow|tonight|weekend|next|week|missed|overdue|due|progress|tasks|habits|events|briefing|summary|catch me up)\b/i.test(command.text))
        return decline('I didn’t catch that. I do simple things, one at a time, like “remind me to call Sam tomorrow” or “when am I free”.',{missed:true});
      request.readOnly = true;
    }
  }

  request.canAsk=true;
  let answer = directAnswer != null ? directAnswer : await runWithAppWeek(request,planWeek);
  if(request.missed && !around && (/^(?:i|we|he|she|they)\b/i.test(tidy(command.text)) || !isQuestion(tidy(command.text).toLowerCase())) && !asksForPlan(tidy(command.text),Date.now()))
    answer=command.focus ? 'I didn’t catch that change. Say one change, like 45 minutes or high priority.' : 'I didn’t catch that. I do simple things, one at a time, like “remind me to call Sam tomorrow” or “when am I free”.';
  if(command.focus && request.action==='ask' && /^Try asking/.test(answer))answer='I didn’t catch that change. Say one change, like 45 minutes or high priority.';
  // The page shows buttons for these.
  if(/^I (?:didn’t catch that change\.|don’t see a change in that\.)/.test(answer))request.missed=true;
  if(request.parts)return {answer,updates:[],parts:request.parts};
  // Several saved names fit what was said. Swift asks which one.
  if(request.candidates)return {answer,updates:[],candidates:asCandidates(request.candidates),
    completing:request.completion || readCompletion(command.text,before,'complete')};
  let updates = diffItems(before, load());
  // A series that stops repeating keeps its next date, not its very first one.
  for(const {item,old} of updates){
    const was=old?.appointment, now=item.appointment;
    if(!was || was.repeat==='once' || now?.repeat!=='once' || now.startDate!==was.startDate)continue;
    for(let i=0;i<60;i++){
      const key=dateKey(assistantAddCalendarDays(assistantDayBase(Date.now()),i)), at=appointmentOccurrence(old,key);
      if(!at || at.end<=Date.now())continue;
      const data=load();
      data.find(row=>row.hid===item.hid).appointment.startDate=key;
      if(save(data))updates=diffItems(before,load());
      break;
    }
  }
  let settingsDelta=extractSettingsDelta(settingsBefore,loadSortSettings());
  const prefs=snapshot.prefs;
  const edited=command.focus && JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY) || 'null');
  let nextPrefs;
  if(edited && proposal){
    const owner='item:'+command.focus.hid;
    const old=prefs.items?.[owner] || {};
    const item=edited.items?.[owner] || {};
    if(JSON.stringify(old)!==JSON.stringify(item) || edited.enabled!==prefs.enabled){
      nextPrefs={...prefs,enabled:edited.enabled,items:{...prefs.items,[owner]:item}};
      settingsDelta={...settingsDelta,reminder:{owner,old,item,enabled:edited.enabled,wasEnabled:prefs.enabled}};
    }
  }
  // A new item gets its phone reminder in the same change, by the rule of the add
  // screen. Without permission, the open app can still ask for it (`minds`).
  let minds;
  if(updates.length===1 && !updates[0].old){
    const text=command.text || '', hid=updates[0].item.hid, asked=Boolean(command.remind) || command.action==='ask' && wantsReminder(text);
    const first=firstReminder(updates[0].item,{asked,alarm:asked && /\balarm\b/i.test(text),prefs},Date.now());
    if(first && command.notificationsAllowed){
      const owner='item:'+hid;
      nextPrefs={...prefs,enabled:true,items:{...prefs.items,[owner]:first.patch}};
      settingsDelta={...settingsDelta,reminder:{owner,old:{},item:first.patch,enabled:true,wasEnabled:prefs.enabled}};
      answer+=' '+first.say;
    }else if(first)minds={...first,asked};
  }
  // Settings-only edits still need a confirmed target in the native journal.
  if(!updates.length && command.focus && proposal && settingsDelta){
    const {hid,name}=before.find(row=>row.hid===command.focus.hid);
    updates.push({item:{hid,name},old:{hid,name},fields:[]});
  }
  if(!updates.length && answer===directAnswer && /^(?:Updated|Renamed to) /.test(answer))answer='Nothing changed. It is already set that way.';
  if(!updates.length){
    const currentSelection = command.focus ? {hid:command.focus.hid, label:command.focus.label} : undefined;
    const more = named && request.action !== 'complete' ? {hid:command.focus.hid} : undefined;
    return {answer, updates, selected:request.recent?.selected || command.focus?.hid, selection:currentSelection, context:more,
      needs:request.needs, ...(request.map ? {map:request.map} : {}), ...(request.listed ? {listed:request.listed} : {}), ...(request.missed ? {missed:true} : {})};
  }
  // Reject incidental changes to unrelated records (for example quota pruning).
  if(updates.length !== 1)throw Error('Unexpected multi-item edit');
  if(mergeChanges(base, updates).length)throw Error('Concurrent completion');
  const items = JSON.stringify(base);
  if(command.focus && updates[0].item.hid !== command.focus.hid)throw Error('Unexpected target');
  if(request.readOnly)throw Error('Unexpected write');
  const changed = base.find(h=>h.hid === updates[0].item.hid);
  if(!proposal && request.proposal)proposal=request.proposal;
  if((askedCompletion || followUp) && request.action==='complete' && !request.completion.undo){
    proposal='Mark '+changed.name+' done '+(request.finished?.when.trim() || 'today')+'?';
  }
  const selection = command.focus || !updates[0].old
    ? {hid:changed.hid, name:changed.name, label:itemLabel(changed)} : undefined;
  const out = {answer, updates, items, proposal, said, selection, unsure:!!request.unsure};
  if(nextPrefs)out.prefs=nextPrefs;
  if(minds)out.minds=minds;
  if(settingsDelta){
    out.settingsDelta = settingsDelta;
    out.settingsJson = localStorage.getItem('tings_app_settings_v2');
  }
  return out;
}
