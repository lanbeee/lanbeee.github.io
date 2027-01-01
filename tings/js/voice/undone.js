// What was missed, what is not done, and what found no place on the plan. Today
// comes from the same lists as Home's "missed" and "not placed" (agenda-missed.js),
// a past day from the plan that was saved that day. Every word must be understood,
// or the sentence is left to the other readers.
import {phrases, sayClock, sayDay, sayList, spokenDay, tidy} from './words.js';
import {plainDays, readScope} from './scope.js';
import {nameIn} from './mention.js';
import {preferOpen, speakable} from './answers.js';

const WEEKDAY='(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const KIND='(?:tasks?|habits?|routines?|to-?dos?|to dos?|chores?|errands?|things?|items?|stuff|ones?|activit(?:y|ies)|work|events?|meetings?|appointments?)';
// "What", "which of my habits", "anything", "all the tasks that".
const SOME=`(?:(?:what|which|how many|how much|anything|something|everything|any|all|some|the|my|our|these|those|other|of|a|list|every|single|whole|planned|${KIND}) )+(?:that |which )?`;
const ALL=`(?:everything|it all|all(?: of)?(?: (?:my|the|our|it|them|these|those))?(?: (?:daily|planned|${KIND}))*|every ${KIND}|(?:my|the|our) (?:whole |entire )?(?:daily )?(?:${KIND}|day|list|plan|agenda|schedule))`;
const AUX='(?:did|have|had|has|was|were|is|are|am|do|does|could|can|will|would|should|be|been|being|got|get|gets|gotten|getting|going to|still|left|yet)';
const DO='(?:do|done|doing|reach|finish|finished|finish off|complete|completed|(?:get|got|gotten) (?:done|finished|completed|through)|accomplish|accomplished|achieve|achieved|tick off|ticked off|check off|checked off|tackle|tackled|take care of|taken care of|log|logged|start|started|make|made|manage|managed)';
const MISS='(?:miss|missed|missing out on|skip|skipped|neglect|neglected|overlook|overlooked)';
const PAPER='(?:(?:the|my|our|its|your|daily|day) )*(?:agenda|plan|plans|schedule|calendar|planner|list|timeline|day|home screen|home|there)';
const ON=`(?: ${PAPER})?(?: (?:up )?(?:on to|on|in|into|to|onto|for|from|off of|off|out of|out|of|under)(?: ${PAPER})?)*`;
const PLACE='(?:placed?|places|planned|plan|scheduled?|fits?|fitted|fitting|included?|added?|put|slotted|squeezed|assigned|assign|allocated|make it|made it|makes it|make the cut|made the cut)';
const ROOM='(?:room|space|time|slot|spot|place|a place|a slot|a spot|a time|any room|any space|any time|enough room|enough space|enough time|the time|the room)';
const DROP='(?:left out|left off|left behind|dropped|drop|drops|dropped out|bumped|cut|kicked|pushed out|pushed off|removed|excluded|squeezed out|taken off|thrown out|(?:fell|fallen|fall|falls) (?:off|out)|unplaced|unscheduled|unplanned|omitted|left over|leftover|missing)';
const PLANNER='(?:you|tings|the planner|the app|it|the plan|the agenda)';
const OPEN='(?:incomplete|unfinished|undone|uncompleted|unlogged|unchecked|pending|outstanding)';
const MOVE='(?:moved?|moves|moving|push(?:ed|es)?|pushing|shift(?:ed|s)?|postponed?|delayed|deferred|rescheduled?|bumped|carr(?:y|ies|ied|ying)|roll(?:s|ed|ing)?|spill(?:s|ed|ing)?|slid|slides?)';
const DEST=`(?:tomorrow|another day|a later day|a different day|some other day|later|later this week|the next day|next day|(?:next |this )?${WEEKDAY})`;
const made=new Map();
const is=(text,...patterns)=>patterns.some(pattern=>{
  if(!made.has(pattern))made.set(pattern,new RegExp('^(?:'+pattern+')$'));
  return made.get(pattern).test(text);
});

// "didn't" -> "did not", and the words that change nothing.
const expand=text=>plainDays(tidy(text).toLowerCase().replace(/[\u2018\u2019]/g,"'").replace(/[?!.,;]+(?=\s|$)/g,'').replace(/\bwhat's\b/g,'what is'))
  .replace(/\bcan(?:'t|not)\b/g,'can not').replace(/\bwon't\b/g,'will not').replace(/\bain't\b/g,'is not').replace(/\b(did|do|does|have|has|had|was|were|is|are|could|would|should)n't\b/g,'$1 not')
  .replace(/\b(i|you|we)'ve\b/g,'$1 have').replace(/\bi'm\b/g,'i am').replace(/\b(that|there|everything|it|what|which|how)(?:'s|s(?= (?:not|missing|left)\b))/g,'$1 is').replace(/\b(what|which)'ve\b/g,'$1 have')
  .replace(/^(?:(?:hey|ok|okay|so|and|well|um|uh|please|tings) )+/,'').replace(/ (?:please|for me|thanks|thank you|if anything|or not|at all)$/,'')
  .replace(/^(?:(?:can|could|would|will) you (?:please )?)?(?:(?:tell|show|give|list|read|remind|name|find|see|check)(?: me| us)?(?: out)?(?: a list of| the list of)? |i (?:want|would like|need) to (?:know|see) |do you know |let me (?:know|see) |i wonder )+(?=\S)/,'').replace(/^(?:if|whether) (?:(i|there|everything|anything|all .+?) (did|have|was|were|is|are))\b/,'$2 $1')
  .replace(/\b(?:just|actually|really|exactly|basically|again|also|else|ever|even|somehow|unfortunately|accidentally|already|so far|as of now|by now)\b/g,' ').replace(/^((?:what|which)(?: \w+)?) all (?=did|have|was|were)/,'$1 ')
  // One word, or "get to today" would lose its "to" with the day.
  .replace(/\b(?:get|got|gotten|getting) (?:around )?to(?: do(?:ing)?)?\b/g,'reach').replace(/\bunable to\b/g,'not able to').replace(/\bfail(?:ed)? to\b/g,'not').replace(/\bnever\b/g,'not').replace(/\b(?:no|not enough) (?=(?:room|space|time|place|slot|spot)\b)/g,'not ').replace(/\s+/g,' ').trim();

// The days that were asked about. Past: {from, to, label}. Otherwise `days`.
function takeTime(q,now,{ahead=false}={}){
  const today=assistantDayBase(now), day=n=>assistantAddCalendarDays(today,n), weekday=new Date(today).getDay();
  let past=null;
  const text=(' '+q+' ').replace(new RegExp(` (?:(?:on|for|from|during|over|in|since) )?(?:the )?(yesterday|last night|(?:last |past )?${WEEKDAY}|this week(?: so far)?|(?:last|past) (?:week|7 days|seven days|few days|couple of days|couple days)|last week|(?:these )?last few days|lately|recently|the other day)(?: (?:morning|afternoon|evening|night))?(?= )`),(all,said)=>{
    const name=said.match(/(sun|mon|tues|wednes|thurs|fri|satur)day$/)?.[1];
    if(ahead && /^this week/.test(said) || ahead===true && name || said==='the other day')return all;
    if(name || /yesterday|last night/.test(said)){
      const back=name ? (weekday-['sun','mon','tues','wednes','thurs','fri','satur'].indexOf(name)+7)%7 || 7 : 1;
      past={from:day(-back),to:day(1-back),label:back===1 ? 'yesterday' : 'on '+new Date(day(-back)).toLocaleDateString('en-US',{weekday:'long'})};
    }else if(said==='last week' && !/ (?:the|this) last week /.test(all)){
      const monday=day(-((weekday+6)%7));
      past={from:assistantAddCalendarDays(monday,-7),to:monday,label:'last week'};
    }else past={from:day(-6),to:day(1),label:'in the last 7 days'};
    return ' ';
  });
  const scope=readScope(text.trim(),now), words=scope.words.join(' ');
  if(past)return scope.said ? null : {past,words};
  if(scope.odd || scope.nextWeek)return {odd:true,words};
  return {days:scope.days || (scope.week ? 'week' : [today]),said:scope.said,hours:scope.hours && !scope.now,words};
}

// {kind, yes, ...} or null. `kind`: missed, undone (everything still open),
// unplaced, moved. `yes`: asked as "did I finish everything?".
export function readUndone(text,now){
  let q=expand(text), important=false, topic='';
  // "What was I supposed to do today but didn't", "what didn't fit and why"
  q=q.replace(/ and why$/,'').replace(/^(what|which \w+) (?:(?:was|were) (?:i|we) (?:supposed|meant|going|planning) to (?:do|finish)|did (?:i|we) (?:plan|want|mean|intend)(?: to (?:do|finish))?)( .*?)? (?:but|and) (?:(?:did|have|could) )?not(?: (?:do|done|finish|finished|get done))?( .*)?$/,(all,what,a='',b='')=>what+' did i not do'+a+b);
  // "What health habits did I miss?", "did I miss anything important?"
  q=q.replace(/ ?\b(?:that (?:is|was|are|were) )?(?:really |very )?(?:important|urgent|critical|crucial|(?:high|top)(?:-| )priority)\b/,()=>{important=true;return '';});
  for(const name of sortSettings.topics || [])q=q.replace(new RegExp(`\\b${name.toLowerCase().replace(/[^\w ]/g,'\\$&')}(?:[- ]related)? (?=${KIND}\\b)`),()=>{topic=name;return '';});
  const read=readPlain(q.trim(),now);
  if(!read || !important && !topic)return read;
  // The same words must come back for "and yesterday?".
  return {...read,important,topic,base:read.base && (topic ? read.base.replace(new RegExp(`\\b(?=${KIND}\\b)`),topic.toLowerCase()+' ') : read.base)+(important ? ' that is important' : '')};
}
function readPlain(q,now){
  const rest=q.replace(/^(?:why|how come) (?=(?:did|do|does|is|are|was|were|will|can|could|have|has)\b)/,'');
  if(rest===q)return readList(q,now);
  // "Why didn't everything fit today?" The reason is part of that answer.
  const read=readList(rest,now);
  return ['unplaced','undone'].includes(read?.kind) ? {...read,yes:false} : null;
}
function readList(q,now){
  if(!q || q.split(' ').length>16)return null;
  const kinds=[...new Set([...q.matchAll(/\b(tasks?|to-?dos?|chores?|errands?|habits?|routines?|events?|meetings?|appointments?)\b(?! list)/g)].map(([word])=>/^(?:habit|routine)/.test(word) ? 'habit' : /^(?:event|meeting|appointment)/.test(word) ? 'event' : 'task'))];
  const out=(kind,more)=>({kind,kinds,...more});
  // "Is there anything I missed", "do I have any missed tasks"
  const there=q.match(/^(?:is|are|was|were) there (?=any|some|every|a )|^(?:do|did|have) (?:i|we) (?:have|got) (?=any|some)/);
  if(there)q=q.slice(there[0].length);
  const asked=Boolean(there) || /^(?:did|have|has|is|are|am|was|were|does|do|will|can|could|would)\b/.test(q);

  // What went to another day. The day it went to is part of the question.
  const went=q.replace(/^(?:today |from today )|(?: from)? today$/g,'');
  const dest=went.match(new RegExp(`^(?:${SOME}|)(?:(?:did|have|has) ${PLANNER} )?(?:${AUX} )*(?:anything |something |${KIND} )?(?:${AUX} )*${MOVE}(?: (?:anything|something|any of (?:my|the) ${KIND}|(?:any |some |my )?${KIND}))?(?: (?:back|over|forward|on|off|ahead))?(?: (?:to|until|till|into|onto|for) (${DEST}))?$`));
  if(dest && /^(?:what|which|how many|any|some|every|did|has|have|was|were|is|are|does|do|will|things|tasks|habits|items)\b/.test(went) && !/\b(?:i|we)\b/.test(went)){
    const to=dest[1] && !/another|later|different|other/.test(dest[1]) ? /next day/.test(dest[1]) ? assistantAddCalendarDays(assistantDayBase(now),1) : spokenDay(dest[1],now) : null;
    return out('moved',{to,base:null,yes:asked && !there});
  }

  const time=takeTime(q,now), neg=/\bnot\b/.test(q);
  if(!time)return null;
  const clean=text=>text.replace(/\bnot\b/g,' ').replace(/\s+/g,' ').trim();
  let core=clean(time.words), when=time;
  const found=(kind,more)=>{
    const {past,days,odd,hours,said}=when;
    return out(kind,{past,days,odd,hours,said,base:clean(when.words)===core && when.words,...more});
  };
  // "For the day", "by the end of the day"
  const wholeDay=/ (?:for|in|during|by the end of|at the end of) the (?:whole )?day$/.test(core);
  core=core.replace(/ (?:for|in|during|by the end of|at the end of) the (?:whole )?day$/,'').replace(/ (?:yet|still)$/,'').replace(/\bstill /g,'');
  const WHO='(?:i|we)', ABLE='(?:(?:been |be )?able to |manage(?:d)? to |have (?:the |a )?(?:time|chance) (?:for|to) |have (?:the )?(?:time|chance) |have to |supposed to )*';
  const keep=more=>({...found('',more),base:time.words});

  // --- everything done? ---
  const DONE='(?:done|finished|finish|completed?|complete|ticked off|checked off|logged|accomplished|sorted|wrapped up)';
  if(!neg && is(core,`(?:did|have|had) ${WHO} ${ABLE}(?:(?:${DO}|get|got|gotten) )?${ALL}(?: (?:${DONE}|that was planned|on (?:my|the) (?:list|plan|agenda|schedule)|i (?:planned|wanted|had)(?: to(?: do)?)?|off|in))*`,
    `(?:is|are|was|were|has|have) ${ALL}(?: been)?(?: all)? ${DONE}`))return {...keep({yes:true}),kind:'undone'};
  if(!neg && (wholeDay || time.said || time.past || /with everything|caught up|all (?:done|set|finished)/.test(core)) && is(core,`(?:am|are|was|were) ${WHO} (?:all |completely |totally |fully )?(?:done|finished|through|set|caught up)(?: with ${ALL})?`))return {...keep({yes:true}),kind:'undone'};
  // "Can I get everything done today?" asks whether it fits.
  const FITS=`(?:${ABLE}|be )?`;
  if(!neg && (is(core,`(?:can|could|will|would) ${WHO} ${FITS}(?:${DO}|get|fit|fit in|squeeze in) ${ALL}(?: (?:${DONE}|in))*`,`(?:can|could|will|would) ${ALL} (?:get |be )*${DONE}`,
    `(?:do|did|will) ${WHO} have (?:enough |the )?time (?:for|to ${DO}) ${ALL}(?: ${DONE})?`,`(?:is|was) there (?:enough )?(?:time|room|space) for ${ALL}`)
    || is(core,`${AUX}(?: ${PLANNER})? ${ALL}(?: ${AUX}| be able to| it)* ${PLACE}${ON}`,`(?:is|are|was|were) ${ALL} (?:on|in) ${PAPER}`,`(?:did|can|could|have) ${PLANNER} ${PLACE} ${ALL}${ON}`))){
    when=takeTime(q,now,{ahead:true});
    return {...found('unplaced',{yes:true}),base:when.words};
  }

  // --- missed ---
  const BAG=`(?: (?:anything|something|everything|all|any|a|my|the|of|one|${KIND}))*`;
  if(is(core,`(?:${SOME})?have ${WHO} been (?:missing|skipping)${BAG}`,`(?:${SOME})?(?:did|have|had|do|am) ${WHO} (?:have )?${MISS}(?: out)?(?: on)?(?: to do| doing)?${BAG}`,`${SOME}${WHO} (?:have |had )?${MISS}(?: out on)?(?: to do| doing)?`,
    `(?:${AUX} )?${SOME}(?:${AUX} )*${MISS}`,`(?:${SOME}|${AUX} |there )*(?:missed|skipped|slipped) ${KIND}(?: (?:do|did) ${WHO} have| are there| were there| on (?:my|the) (?:list|agenda|plan))?`,
    `(?:${AUX} )?${SOME}(?:${AUX} )*(?:slip|slips|slipped|slipping|fell|falls?|fallen)(?: (?:through|by|past|behind|off|away|the cracks|the net|the wayside|my mind|me))*`) && !neg)return {...keep(),kind:'missed'};
  // Something forgotten may still be ahead today.
  if(!neg && is(core,`(?:${SOME})?(?:did|have|had|am|was) ${WHO} (?:forget|forgot|forgotten|forgetting)(?: about)?(?: to do| doing| to ${DO})?${BAG}`,`${SOME}${WHO} (?:have |had |am )?(?:forgot|forgotten|forgetting)(?: about| to do)?`,`${SOME}(?:${AUX} )*forgotten`))return {...keep(),kind:'undone'};

  // --- not placed ---
  const later=/\b(?:will|would)\b/.test(core) || /\bcan\b/.test(core) && /\bcan not\b/.test(q);
  const placed=is(core,`(?:${AUX} )?${SOME}(?:(?:${AUX}|being|there|it|able to|find|found|have|make|made) )*(?:${PLACE}|${ROOM}(?: (?:for|to do))?)${ON}`,`(?:${AUX} )?${SOME}(?:${AUX} )*(?:on|in) ${PAPER}`,
    `(?:${SOME})?${AUX} (?:${PLANNER}|${WHO}) (?:(?:been )?able to |manage(?:d)? to )*(?:${PLACE}(?: in)?|(?:find|have|make|found|made) ${ROOM}(?: for| to do)?)${ON}${BAG}`,`${SOME}(?:${PLANNER}|${WHO}) ${AUX} (?:(?:been )?able to )*(?:${PLACE}(?: in)?|(?:find|have|make) ${ROOM}(?: for)?)${ON}`);
  const own=/\b(?:i|we) (?:\w+ )*have\b|\bhave (?:\w+ )*time\b/.test(core) && /\btime\b/.test(core);
  if(neg && placed && !own || !neg && is(core,`(?:${AUX} )?${SOME}(?:${AUX} )*${DROP}(?: off| out)?${ON}`,`(?:${SOME}|${AUX} )*(?:unplaced|unscheduled|unplanned|dropped|leftover) ${KIND}(?: (?:do ${WHO} have|are there))?`,
    `(?:${SOME})?(?:did|have|has) ${PLANNER} (?:drop|dropped|leave out|left out|leave off|left off|leave|left|remove|removed|skip|skipped|bump|bumped|cut|exclude|excluded|take off|taken off|push out|ignore|ignored)${BAG}(?: out| off)?${ON}`,
    `${SOME}${PLANNER} (?:have |has )?(?:dropped|left out|left off|removed|skipped|bumped|excluded|ignored)${ON}`,`(?:${AUX} )?${SOME}(?:ran|run|running) out of (?:time|room|space)`)
    || neg && later && is(core,`(?:${SOME})?(?:will|would|can) ${WHO} ${ABLE}${DO}${BAG}`,`${SOME}${WHO} (?:will|would|can) ${ABLE}${DO}`,`${SOME}(?:will|would|can) (?:get |be )*${DONE}`)){
    when=takeTime(q,now,{ahead:/\b(?:did|was|were|had)\b/.test(core) ? 'week' : true});
    return {...found('unplaced'),base:when.words};
  }

  // --- not done ---
  if(!neg && /\bstill\b/.test(q) && is(core,`${SOME}(?:needs?|has|have|remains?)(?: (?:to be|to get))? (?:done|doing|finished|finishing|completed)`))return {...keep(),kind:'undone'};
  if(neg && (own && placed || is(core,`(?:${SOME})?${AUX} ${WHO} ${ABLE}(?:${DO})?(?: for)?${BAG}`,`${SOME}${WHO} (?:${AUX} )+${ABLE}(?:${DO})?(?: for)?`,`(?:${AUX} )?${SOME}(?:${AUX} |marked |as |marked as )*${DONE}`))
    && !/^(?:(?:did|have|was|were|am|had|could|can|do) (?:i|we))$/.test(core) || is(core,`(?:${AUX} )?${SOME}(?:${AUX} |remaining |left )*${OPEN}`,`(?:${SOME})?(?:did|have) ${WHO} (?:leave|left)(?: (?:undone|unfinished|incomplete|behind|out|for later|open))?${BAG}`,
    `(?:${SOME})?(?:do|should|can|must|did|have) ${WHO} (?:need to |have to |want to |reach )?catch up(?: on| with)?`,`${SOME}(?:${WHO} (?:need|have|should|must)(?: to)? |to )catch up(?: on| with)?`))return {...keep(),kind:'undone'};
  // "Unfinished tasks" alone is every open task. With a day it is that day.
  if((time.said || time.past) && is(core,`(?:${SOME}|${AUX} )*${OPEN} ${KIND}(?: (?:do|did) ${WHO} have| are there| were there)?`))return {...keep(),kind:'undone'};
  return null;
}

// ------------------------------------------------------------------ what it is

const eventful=h=>isEventItem(h) || isLocalAppointment(h);
const kindOf=h=>eventful(h) ? 'event' : h.type==='task' ? 'task' : 'habit';
const doneTimes=h=>normalizeLogs(h.logs).filter(log=>!isPlanLog(log)).map(logTime);
// Work that repeats every day has its own turn tomorrow.
const everyDay=h=>h.type!=='task' && !(h.target>1);
const rowsOf=(day,data)=>(day?.homeDisplayedTimeline || day?.timeline || []).filter(row=>row.kind==='fill' || row.kind==='scheduled')
  .map(row=>({h:data.find(h=>h?.hid && h.hid===(row.hid || row.h?.hid)) || data[row.i],start:row.start,end:row.end})).filter(row=>row.h?.hid && !eventful(row.h)).sort((a,b)=>a.start-b.start);
const planWeek=(data,settings,now)=>{
  const week=assistantQueryWeek(data,settings);
  return week?.days?.length && assistantDayBase(week.days[0].dayBase)===assistantDayBase(now) ? week : null;
};
function add(list,h,more){
  const old=list.find(row=>row.h.hid===h.hid);
  if(old)Object.assign(old,{count:old.count+1,since:old.since && more.since});else list.push({h,count:1,...more});
}

// Today, in four lists: its time is over, it fell off the plan, it never got a
// place, it is still planned. `late` is overdue besides those. Null: no plan.
export function undoneToday(data,settings,now){
  const week=planWeek(data,settings,now);
  if(!week)return null;
  const base=assistantDayBase(now), shown=renderedPlannerExpectationMap(data,now,true,week);
  const dropped=collectMissedFromSnapshot(data,shown[dateKey(now)]?.hids || [],loadTodaySuggested(),shown,now);
  const out={missed:[],off:[],unplaced:[],left:[],late:[]}, has=(list,h)=>list.some(row=>row.h.hid===h.hid);
  const passed=dropped.filter(row=>row.passed), moved=h=>({moved:missedMovedToDay(h,week,now)});
  // One item is in one list. Only a later session of it can still be planned.
  const closedAt=reason=>String(reason || '').match(/^Window closed at ([^·]+)/)?.[1]?.trim();
  for(const row of passed){const h=data[row.idx];add(out.missed,h,{...moved(h),closed:closedAt(agendaUnplacedWindowReason(h,base,now,settings))});}
  for(const row of collectUnplacedAgendaItems(data,settings,passed,now,week)){
    const h=data[row.idx], closed=closedAt(row.reason);
    if(closed || !has(out.missed,h))add(closed ? out.missed : out.unplaced,h,{...moved(h),closed,reason:closed ? '' : row.reason,part:!closed && everyDay(h) && rowsOf(week.days[0],data).some(one=>one.h.hid===h.hid && one.end>now)});
  }
  for(const row of dropped){
    const h=data[row.idx];
    if(!row.passed && !has(out.missed,h) && !has(out.unplaced,h))add(out.off,h,moved(h));
  }
  const rows=rowsOf(week.days[0],data).filter(({h})=>h.type!=='zero' && !completedToday(h,now));
  for(const {h,start,end} of rows){
    if(end>now){if(!has(out.left,h))add(out.left,h,{start});}
    // Its time on the plan is over and nobody marked it. Another plan may follow.
    else if(!rows.some(row=>row.h.hid===h.hid && row.end>now) && ![out.missed,out.off,out.unplaced].some(list=>has(list,h)))add(missedOpportunityPassedToday(h,base,now) ? out.missed : out.off,h,{moved:null});
  }
  for(const h of data)if(h?.hid && h.type==='task' && !eventful(h) && !isCalendarIgnored(h,settings) && !isTaskDone(h) && !habitIsSnoozed(h,now) && h.dueDate!=null && assistantDayBase(h.dueDate)<base
    && ![out.missed,out.off,out.unplaced,out.left].some(list=>has(list,h)))add(out.late,h,{});
  return out;
}

// What the plan of a past day had that was not done then. Null: no plan saved.
function undonePast(data,base,now,{strict=false}={}){
  const entry=loadTodaySuggested().expectations?.[dateKey(base)];
  if(!entry?.hids?.length)return null;
  const hids=entry.renderedHids?.length ? entry.renderedHids : entry.hids, end=assistantAddCalendarDays(base,1), out=[];
  for(const hid of hids){
    const h=data.find(h=>h?.hid===hid);
    if(!h || eventful(h) || h.type==='zero' || isCalendarIgnored(h) || missedBeforeItemExisted(h,base) || habitHasSnoozedDate(h,base))continue;
    const times=doneTimes(h);
    if(h.type==='task' ? times.some(ts=>ts<end) || isTaskDone(h) && !times.length : completedOnDay(h,base) || h.breakable && times.some(ts=>ts>=base && ts<end))continue;
    // A task that is due later, or was given a later day, was not missed.
    const due=h.type==='task' && taskWhen(h);
    if(strict && h.type==='task' && !isTaskDone(h) && (due==null || assistantDayBase(due)>base))continue;
    out.push({h,count:1,since:h.type==='task' ? isTaskDone(h) : !everyDay(h) && times.some(ts=>ts>=end && ts<=now)});
  }
  return out;
}

// The items that a sentence like "everything I missed yesterday" is about, and the
// day they belong to. Null when it is not about one day that has come.
export function undoneItems(read,data,settings,now){
  const today=assistantDayBase(now), {past,days,kind}=read;
  if(read.yes || read.odd || !['missed','undone','unplaced'].includes(kind))return null;
  if(past){
    const rows=kind!=='unplaced' && past.to-past.from<2*86400000 && undonePast(data,past.from,now,{strict:kind==='missed'});
    return rows ? {rows:rows.filter(row=>!row.since && asked(read,row.h)),day:past.label} : null;
  }
  const live=days.length===1 && days[0]===today && undoneToday(data,settings,now);
  return live ? {rows:[...new Map([...(kind==='unplaced' ? [] : live.missed),...live.off,...live.unplaced,...(kind==='undone' ? live.left : [])].filter(row=>asked(read,row.h)).map(row=>[row.h.hid,row])).values()],day:''} : null;
}

// ------------------------------------------------------------------ the answer

const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);
const clock=ts=>{const at=new Date(ts);return sayClock(at.getHours()*60+at.getMinutes());};
// "Drink water (2 more times)" when other times of it are on the plan.
const named=row=>row.h.name+(row.part ? ' ('+row.count+' more time'+(row.count===1 ? '' : 's')+')' : row.count>1 ? ' ('+row.count+' times)' : '');
const names=(rows,say=row=>named(row),most=8)=>sayList(rows.slice(0,most).map(say).concat(rows.length>most ? [(rows.length-most)+' more'] : []));
// "3 habits", "1 important thing", "2 Health tasks".
const wordFor=({kinds,important,topic})=>[important && 'important',topic,kinds.length===1 ? kinds[0] : 'thing'].filter(Boolean).join(' ');
const asked=(read,h)=>(!read.kinds.length || read.kinds.includes(kindOf(h))) && (!read.important || effectivePriority(h)<2) && (!read.topic || (h.topics || []).some(topic=>topic.toLowerCase()===read.topic.toLowerCase()));
const are=rows=>rows.length===1 && rows[0].count===1 ? 'is' : 'are';
const movedText=(rows,now)=>{
  const moved=rows.filter(row=>row.moved);
  if(!moved.length)return '';
  const days=[...new Set(moved.map(row=>row.moved))].sort((a,b)=>a-b).slice(0,3);
  return ' '+upper(sayList(days.map((day,i)=>names(moved.filter(row=>row.moved===day),row=>row.h.name,4)+(i ? ' ' : ' '+(moved.filter(row=>row.moved===day).length===1 ? 'is' : 'are')+' now planned ')+'for '+sayDay(day,now))))+'.';
};
// Why something has no place, one sentence for each reason.
function reasons(rows){
  const plain=rows.filter(row=>!row.reason || /^(?:No room|\d+ sessions|Placed |\d|starts )/.test(row.reason)), said=[];
  if(plain.length)said.push('There '+'was no room for '+names(plain)+'.');
  for(const row of rows.filter(row=>!plain.includes(row))){
    const busy=row.reason.match(/Blocked by ([^·]+)/)?.[1]?.trim();
    said.push(busy ? named(row)+' is blocked by '+busy+'.' : /No allowed window/.test(row.reason) ? named(row)+' has no allowed time that day.'
      : /link|partner|must do/.test(row.reason) ? named(row)+' has to go with another item, and that did not fit.' : 'There was no room for '+named(row)+'.');
  }
  return said.join(' ');
}
// The planner gives work a place on the day it becomes due. What stays open gets
// another try when the next allowed day starts, so a later day has "no room" only
// for what becomes due then.
const openSince=(h,base,settings,now)=>{
  if(everyDay(h) || hasPlannedForDay(h,base))return false;
  for(let day=assistantDayBase(now);day<base;day=assistantAddCalendarDays(day,1))if(agendaDayObligation(h,settings,day,now).due)return true;
  return false;
};
const again=(rows,now)=>{
  const days=new Map();
  for(const {h} of rows){
    const tomorrow=assistantAddCalendarDays(assistantDayBase(now),1), day=hasDaySchedule(h) && !isDateEligibleForHabit(h,tomorrow) ? nextEligibleDate(h,tomorrow) : tomorrow;
    if(day)days.set(day,[...(days.get(day) || []),h.name]);
  }
  return [...days].map(([day,all])=>' Tings tries '+(rows.length===1 ? 'it' : days.size===1 ? 'them' : sayList(all))+' again '+(/^(?:today|tomorrow)$/.test(sayDay(day,now)) ? '' : 'on ')+sayDay(day,now)+'.').join('');
};
const closedText=rows=>rows.filter(row=>row.closed).length && rows.length<4 ? ' '+rows.filter(row=>row.closed).map(row=>'The time for '+row.h.name+' ended at '+row.closed.replace(':00','')+'.').join(' ') : '';
const NO_PLAN='I could not read your plan. Open Tings once, then ask again.';

// {say, missed, hids, day}: `hids` are the items it is about, `day` when they
// could have been done ('' is a day to come).
export function answerUndone(read,context){
  const {data,settings,now}=context, {kind,kinds,past,days,odd,yes}=read, today=assistantDayBase(now);
  const word=wordFor(read), noun=n=>n+' '+word+(n===1 ? '' : 's');
  const miss=say=>({say,missed:true}), only=rows=>rows.filter(row=>asked(read,row.h));
  if(kinds.includes('event'))return kinds.length===1 ? miss('Events have no done mark, so I can’t tell which ones you missed. Ask about tasks or habits.') : miss('Ask about tasks or habits. Events have no done mark.');
  if(odd)return miss(kind==='unplaced' ? 'I can tell what found no place today or in the next six days.' : 'I can tell what you missed today, on a day last week, or this week.');
  const some=word==='thing' ? 'Nothing' : 'No '+word+'s';
  if(past){
    if(kind==='unplaced')return miss('I only know what found no place from today on. Try “what did I miss yesterday”.');
    const list=[], one=past.to-past.from<2*86400000;
    let known=0, all=0;
    for(let day=past.from;day<past.to && day<today;day=assistantAddCalendarDays(day,1)){
      all++;
      const rows=undonePast(data,day,now,{strict:kind==='missed' || !one});
      if(!rows)continue;
      known++;
      for(const row of only(rows))add(list,row.h,{since:row.since});
    }
    if(!known)return {say:'I have no plan saved '+(one ? 'for '+past.label.replace(/^on /,'') : 'from '+(past.label==='last week' ? past.label : 'those days'))+', so I can’t tell what was missed.'};
    if(past.to>today)for(const row of only(undoneToday(data,settings,now)?.missed || []))add(list,row.h,{});
    // Tings may not have been opened every day.
    const part=known<all ? ' I only have the plan of '+(known===1 ? 'one' : known)+' of those days.' : '';
    if(!list.length)return {say:(yes ? 'Yes. ' : '')+(yes ? 'Everything planned '+past.label.replace(/^(?=yesterday)/,'for ')+' is done.' : kind==='missed' ? some+' '+(some==='Nothing' ? 'was' : 'were')+' missed '+past.label+'.' : some==='Nothing' ? 'Everything planned '+(past.label==='yesterday' ? 'for yesterday' : past.label)+' is done.' : 'All planned '+word+'s '+past.label+' are done.')+part};
    list.sort((a,b)=>b.count-a.count);
    const times=n=>n===1 ? 'once' : n===2 ? 'twice' : n+' times', say=row=>row.h.name+(one || row.h.type==='task' ? '' : ' '+times(row.count))+(row.since ? ' (done since)' : '');
    return {say:(yes ? 'No. ' : '')+upper(past.label)+' you '+(kind==='missed' ? 'missed ' : 'did not finish ')+names(list,say)+'.'+part,hids:one ? list.filter(row=>!row.since).map(row=>row.h.hid) : [],day:one ? past.label : null};
  }
  const week=planWeek(data,settings,now);
  if(!week)return miss(NO_PLAN);

  // --- a day to come, or the whole week ---
  const span=days==='week' ? week.days.slice(0,7).map(day=>day.dayBase) : days;
  if(kind!=='moved' && !(span.length===1 && span[0]===today)){
    if(kind==='missed' || kind==='undone' && yes)return miss('That day is still to come. Ask “does everything fit '+sayDay(span.find(day=>day!==today) ?? today,now)+'”.');
    if(span.some(base=>!week.days.some(day=>day.dayBase===base)))return miss('I can tell what found no place today or in the next six days.');
    const list=[], open=[];
    for(const base of span){
      const live=base===today && undoneToday(data,settings,now), rows=live ? [...live.off,...live.unplaced].map(row=>({hid:row.h.hid,idx:data.indexOf(row.h),reason:row.reason || ''})) : collectUnplacedAgendaItemsForDay(data,settings,base,now,week);
      for(const row of rows){
        const h=data[row.idx], other=week.days.find(day=>day.dayBase>=today && day.dayBase!==base && rowsOf(day,data).some(one=>one.h.hid===h.hid));
        // Over a whole week it only counts when no day has it.
        if(span.length>1 && !everyDay(h) && other)continue;
        if(base>today && openSince(h,base,settings,now)){if(!open.some(one=>one.h===h))open.push({h,count:1});continue;}
        const old=list.find(one=>one.h.hid===h.hid);
        if(old?.on.includes(base))old.count++;else if(old)old.on.push(base);else list.push({h,count:1,part:everyDay(h) && rowsOf(week.days.find(day=>day.dayBase===base),data).some(one=>one.h.hid===h.hid),on:[base],reason:row.reason,moved:!everyDay(h) && other ? other.dayBase : null});
      }
    }
    const rows=only(list), rest=only(open).filter(row=>!list.some(one=>one.h===row.h)), restText=rest.length ? ' '+names(rest)+' '+(rest.length===1 ? 'is' : 'are')+' still open.'+again(rest,now) : '', label=days==='week' ? 'this week' : sayList(span.map(day=>sayDay(day,now))), at=/^\w+day$/.test(label) ? 'on '+label : label;
    if(!rows.length)return {say:(yes ? 'Yes. ' : '')+(some==='Nothing' ? 'Everything' : 'Every '+word)+' due '+at+' has a place on the plan.'+restText,hids:rest.map(row=>row.h.hid),day:''};
    if(span.length>1)return {say:(yes ? 'No. ' : '')+upper(at)+' there is no room for '+names(rows,row=>row.h.name+' ('+(row.on.length>2 ? row.on.length+' days' : sayList(row.on.map(day=>sayDay(day,now))))+')')+'.'+restText,hids:rows.map(row=>row.h.hid),day:''};
    return {say:(yes ? 'No. ' : '')+(rows.length===1 ? '' : noun(rows.length)+' have no place '+at+'. ')+reasons(rows).replace(rows.length===1 ? /^(There was no room for .+)\.$/ : /$^/,'$1 '+at+'.').replaceAll('There was','There is').replace('that did not fit','that does not fit')+movedText(rows,now)+restText,hids:rows.map(row=>row.h.hid),day:''};
  }

  // --- today ---
  const live=undoneToday(data,settings,now);
  if(!live)return miss(NO_PLAN);
  const [missed,off,unplaced,left,late]=[live.missed,live.off,live.unplaced,live.left,live.late].map(only), gone=[...missed,...off,...unplaced];
  // Just after midnight "today" is the day that just ended.
  if(new Date(now).getHours()<4 && ['missed','undone'].includes(kind) && !gone.length){
    const before=answerUndone({...read,days:null,past:{from:assistantAddCalendarDays(today,-1),to:today,label:'yesterday'}},context);
    if(!/^I have no plan/.test(before.say))return {...before,say:'It’s past midnight. '+before.say};
  }
  const planned=rows=>names(rows,row=>row.h.name+(row.start<=now ? ' now' : ' at '+clock(row.start)));
  const hids=rows=>rows.map(row=>row.h.hid), offText=off.length ? ' '+names(off)+' fell off the plan, but there is still time today.' : '';
  // "This morning" is part of today, and a missed item keeps no exact hour.
  const since=read.hours && kind!=='moved' ? 'I can only tell for the whole day. ' : '';
  if(kind==='moved'){
    const rows=gone.filter(row=>row.moved && (read.to==null || row.moved===read.to));
    // Nothing is lost: the rest of it gets a place again when the day starts.
    const rest=gone.filter(row=>!row.moved && !everyDay(row.h)), more=rest.length && (read.to==null || read.to===assistantAddCalendarDays(today,1)) ? names(rest,row=>row.h.name)+' '+(rest.length===1 ? 'is' : 'are')+' still open.'+again(rest,now) : '';
    if(more)return {say:(yes ? 'Yes. ' : '')+(rows.length ? 'From today: '+movedText(rows,now).trim()+' ' : '')+more,hids:hids([...rows,...rest])};
    return rows.length ? {say:(yes ? 'Yes. ' : '')+'From today: '+movedText(rows,now).trim(),hids:hids(rows)}
      : {say:(yes ? 'No. ' : '')+'Nothing that was due today moved to '+(read.to==null ? 'another day' : sayDay(read.to,now))+'.'};
  }
  if(kind==='missed'){
    const rest=(unplaced.length ? ' '+names(unplaced)+' '+are(unplaced)+' not on today’s plan: no room.' : '').replace(/: no room\.$/,unplaced.every(row=>/^No room/.test(row.reason)) ? ': there was no room.' : '.');
    if(!missed.length)return {say:since+(some==='Nothing' ? 'You haven’t missed anything today.' : 'You haven’t missed any '+word+'s today.')+offText+rest+(left.length && !gone.length ? ' '+upper(noun(left.length))+' '+(left.length===1 ? 'is' : 'are')+' still planned.' : ''),hids:hids(gone)};
    return {say:since+(missed.length===1 ? 'You missed '+names(missed,row=>row.h.name+(row.count>1 ? ' '+row.count+' times' : ''))+' today.' : 'You missed '+noun(missed.length)+' today: '+names(missed)+'.')+closedText(missed)+offText+rest+movedText(gone,now),hids:hids(gone)};
  }
  if(kind==='unplaced'){
    const rows=[...off,...unplaced];
    if(!rows.length)return {say:since+(yes ? missed.length ? 'No. ' : 'Yes. ' : '')+(missed.length ? 'Too late today for '+names(missed)+'.'+closedText(missed)+movedText(missed,now)+' Everything else due today has a place on the plan.' : (some==='Nothing' ? 'Everything' : 'Every '+word)+' due today has a place on the plan.'),hids:hids(missed)};
    return {say:since+(yes ? 'No. ' : '')+(rows.length===1 ? '' : noun(rows.length)+' are not on today’s plan. ')+(unplaced.length ? rows.length===1 ? reasons(rows).replace(/^(There was no room for .+)\.$/,'$1 today.') : reasons(unplaced) : '')+(unplaced.length ? offText : offText.trim())+(missed.length ? ' You also missed '+names(missed)+'.' : '')+movedText([...rows,...missed],now),hids:hids(rows)};
  }
  const open=[...new Map([...gone,...left].map(row=>[row.h.hid,row])).values()], lateText=late.length ? ' '+names(late)+' '+(late.length===1 ? 'is' : 'are')+' overdue.' : '';
  if(!open.length)return {say:(yes ? 'Yes. ' : '')+some+' '+(some==='Nothing' ? 'is' : 'are')+' left to do today.'+lateText.replace(/^ /,' But '),hids:hids(late)};
  const say=since+(yes ? 'Not yet. ' : '')+(gone.length ? noun(open.length)+' '+(open.length===1 ? 'is' : 'are')+' not done today.'
    +(missed.length ? ' Missed: '+names(missed)+'.' : '')+(off.length || unplaced.length ? ' Not on the plan: '+names([...off,...unplaced])+'.' : '')+(left.length ? ' Still planned: '+planned(left)+'.' : '')+movedText(gone,now)
    : 'Still to do today: '+planned(left)+'.')+lateText;
  return {say,hids:hids([...open,...late])};
}

// ------------------------------------------------------- one item that is named

// The longest whole name in the sentence. A name may end in a word like "out",
// where looking for part of a name would stop too early.
function wholeName(text,data){
  const said=' '+text.toLowerCase()+' ';
  const row=speakable(data).filter(row=>row.name && said.includes(' '+row.name.toLowerCase()+' ')).sort((a,b)=>b.name.length-a.name.length)[0];
  if(!row)return null;
  const at=said.indexOf(' '+row.name.toLowerCase()+' ');
  return {rows:preferOpen(speakable(data).filter(other=>other.name.toLowerCase()===row.name.toLowerCase())),before:text.slice(0,at).trim(),after:text.slice(at+row.name.length).trim()};
}
// "Did I miss the gym?", "why isn't the gym on today's plan?", "what happened to
// the gym?" Returns {row, kind, time} or null.
export function readItemUndone(text,data,now){
  const raw=tidy(text).replace(/[?!.]+$/,''), found=/^(?:why|how come|did|have|when|how many|how often|what|where|has|does|will|is|was|can|could|tell|show)\b/i.test(raw) && [wholeName,nameIn].map(find=>find(raw.replace(/(?<=\w)'s (?=not |missing |gone )/,' is '),data)).find(Boolean);
  // Asked about something that is not in Tings.
  const strange=!found && raw.match(/^(?:did i (?:miss|skip)|when did i last (?:miss|skip)|how (?:many times|often) did i (?:miss|skip)|what happened to) (?:(?:the|my|our) )?(.+)$/i) || !found && raw.match(/^(?:why|how come) (?:(?:is|was|did|does)(?:n't| not)?) (?:(?:the|my|our) )?(.+?)(?: not)? (?:planned|placed|scheduled|fit|on (?:the |my |today's |tomorrow's )?(?:plan|agenda|schedule|list))\b/i);
  const unknown=strange && takeTime(strange[1].toLowerCase(),now)?.words;
  if(unknown && unknown.split(' ').length<4 && !new RegExp(`\\b(?:${KIND.slice(3,-1)}|any|all|my|it|that|this|those|them|day|plan|agenda|you|everything|nothing)\\b`).test(unknown))return {unknown};
  if(!found || found.rows.length>1)return null;
  const full=expand(found.before+' @ '+found.after), name=found.rows[0], asked=full.replace(/\b(?:the|my|our) @/,'@'), time=takeTime(asked.replace('@','zzz'),now,{ahead:/^(?:(?:why|how come) )?(?:is|are|will|does|do|can|would)\b/.test(asked)}), q=time && time.words.replace('zzz','@').replace(/\s+/g,' ');
  const out=kind=>({row:name,kind,past:time.past,days:time.days,odd:time.odd,neg:/\bnot\b/.test(asked),base:time.words.replace('zzz',()=>name.name)});
  if(!q)return null;
  if(is(q,`(?:did|have) (?:i|we) (?:miss|missed|skip|skipped|forget|forgot|forgotten|neglect|neglected)(?: (?:about|to do|doing|to|to go to|going to))? @`))return out('missed');
  if(is(q,`how (?:many times|often|many days) (?:did|have) (?:i|we) (?:miss|missed|skip|skipped|forget|forgot|forgotten)(?: (?:about|to do|doing|to))? @`))return {...out('count'),past:time.past || takeTime('this week',now).past};
  if(is(q,`when (?:did|was) (?:(?:i|we) last|the last time (?:i|we)) (?:miss|missed|skip|skipped|forget|forgot)(?: (?:about|to do|doing))? @`))return out('last');
  if(is(q,`what (?:happened|is happening|is going on|is up|is) (?:to|with) @${ON}`,`where (?:did|has|is) @ (?:go|gone|went)(?: to)?`))return out('why');
  const why=q.match(/^(?:why|how come)\b ?/);
  const body=q.slice(why?.[0].length || 0).replace(/\bnot\b/g,' ').replace(/\s+/g,' ').trim(), negative=out('why').neg || /\b(?:drop|dropped|left|leave|missing|remove|removed|move|moved|push|pushed|bump|bumped|skip|skipped|gone|postpone|postponed)\b/.test(body);
  if(why && negative && is(body,`(?:${AUX} )*(?:${PLANNER} )?(?:${AUX} )*(?:${PLACE}|drop|leave out|leave off|leave|remove|move|push|bump|skip|postpone)?(?: in| out| off)? ?@(?: (?:${AUX}|it))*(?: (?:${PLACE}|${DROP}|${MOVE}|gone|off|out))?${ON}(?: another day| a later day)?`))return out('why');
  if(!why && is(body,`(?:did|does|will|has|could|can|was|is) @(?: (?:${AUX}|it))* (?:${PLACE}|${DROP})${ON}`,`(?:is|was) there (?:still )?(?:${ROOM} |left )+for @(?: left)?`,`(?:can|could|will) (?:i|we) (?:do|reach|finish|fit in|fit|squeeze in) @(?: in)?`))return out('fit');
  return null;
}

export function answerItemUndone(read,context){
  if(read.unknown)return {say:'I couldn’t find '+read.unknown+' in Tings. Please say its saved name.',missed:true};
  const {data,settings,now}=context, {kind,past,days,odd}=read, h=read.row.habit, name=h.name, today=assistantDayBase(now), miss=say=>({say,missed:true}), hid=h.hid;
  if(odd || days==='week' && !past && kind!=='why')return miss('Ask about today, a day last week, or a day in the next six days.');
  if(eventful(h))return {say:name+(kind==='missed' || kind==='last' || kind==='count' ? ' is an event. Events have no done mark, so I can’t tell.' : ' is an event, so it keeps its own time.'),hid};
  const week=planWeek(data,settings,now);
  const pastRow=base=>undonePast(data,base,now)?.find(row=>row.h.hid===hid), known=base=>loadTodaySuggested().expectations?.[dateKey(base)]?.hids?.length;
  if(kind==='last' || kind==='count' || past){
    if(h.type==='task' && isTaskDone(h))return {say:name+' is done.',hid};
    const hits=[];
    let seen=0;
    const from=kind==='last' ? assistantAddCalendarDays(today,-35) : past.from, to=kind==='last' ? today : Math.min(past.to,today);
    for(let day=from;day<to;day=assistantAddCalendarDays(day,1)){if(known(day))seen++;if(pastRow(day))hits.push(day);}
    const one=kind!=='last' && past.to-past.from<2*86400000;
    if(one && completedOnDay(h,past.from))return {say:(kind==='missed' ? 'No, you' : 'You')+' did '+name+' '+past.label+'.',hid};
    if(!seen)return {say:'I have no plan saved from then, so I can’t tell.',hid};
    if(kind==='last')return {say:hits.length ? 'You last missed '+name+' '+(hits.at(-1)===assistantAddCalendarDays(today,-1) ? 'yesterday' : 'on '+new Date(hits.at(-1)).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}))+'.' : 'I see no day where you missed '+name+'.',hid};
    if(one)return {say:hits.length ? (kind==='why' ? '' : 'Yes. ')+name+' was on the plan '+past.label+' and is not marked done.' : name+' was not on the plan '+past.label+'.',hid};
    if(past.to>today && undoneToday(data,settings,now)?.missed.some(row=>row.h.hid===hid))hits.push(today);
    return {say:hits.length ? 'You missed '+name+' '+(hits.length===1 ? 'once' : hits.length===2 ? 'twice' : hits.length+' times')+' '+past.label+'.' : 'You haven’t missed '+name+' '+past.label+'.',hid};
  }
  if(!week)return miss(NO_PLAN);
  const base=days==='week' ? today : days[0], label=sayDay(base,now), on=/^\w+day$/.test(label) && label!=='today' ? 'on '+label : label, day=week.days.find(day=>day.dayBase===base);
  if(!day || days.length>1 && days!=='week')return miss('Ask about today or a day in the next six days.');
  const next=week.days.flatMap(day=>rowsOf(day,data).filter(row=>row.h.hid===hid && row.end>now)).sort((a,b)=>a.start-b.start)[0];
  const then=next ? ' It is planned '+sayDay(next.start,now)+' at '+clock(next.start)+'.' : '', here=rowsOf(day,data).find(row=>row.h.hid===hid && row.end>now);
  if(h.type==='task' && isTaskDone(h))return {say:(kind==='missed' ? 'No, ' : '')+name+' is done.',hid};
  if(base===today && completedToday(h,now))return {say:(kind==='missed' ? 'No, you' : 'You')+'’ve done '+name+' today.',hid};
  if(here)return {say:(kind==='missed' ? 'No. ' : kind==='fit' ? 'Yes. ' : '')+name+' is on the plan '+on+(here.start<=now ? ' right now, until '+clock(here.end) : ' at '+clock(here.start))+'.',hid};
  // Not on that day. The planner's own reason comes first.
  const lead=kind==='fit' ? 'No. ' : '', due=agendaDayObligation(h,settings,base,now);
  const live=base===today && undoneToday(data,settings,now), lost=live && [...live.missed,...live.off,...live.unplaced].find(row=>row.h.hid===hid);
  const ahead=base>today && collectUnplacedAgendaItemsForDay(data,settings,base,now,week).find(row=>row.hid===hid);
  if(base>today && due.due && !next && openSince(h,base,settings,now))return {say:lead+name+' is still open.'+again([{h}],now),hid};
  if(base>today && due.due && !ahead && next)return {say:lead+name+' is planned '+sayDay(next.start,now)+' at '+clock(next.start)+', so '+label+' does not need it.',hid};
  if(lost || due.due){
    const missedNow=live && live.missed.includes(lost), off=live && live.off.includes(lost);
    const row=lost || {h,count:1,reason:(ahead || {}).reason || ''};
    const why=missedNow ? lost.closed ? 'The time for '+name+' ended at '+lost.closed.replace(':00','')+'.' : 'It is too late today for '+name+'.' : off ? name+' fell off today’s plan, but there is still time today.'
      : reasons([row]).replace('There was no room for '+name,()=>'There '+(base===today ? 'was' : 'is')+' no room for '+name+' '+on);
    return {say:(kind==='missed' ? missedNow ? 'Yes. ' : 'Not yet. ' : lead)+why+(then || (everyDay(h) ? ' It has no place in the next seven days.' : again([{h}],now))),hid};
  }
  const date=ts=>sayDay(ts,now), of=due.reason.match(/(\d{4}-\d\d-\d\d)$/)?.[1], at=of && new Date(of+'T12:00:00').getTime();
  const why=due.reason==='snoozed' ? name+' is hidden'+(habitSnoozeReturnTs(h,now) ? ' until '+date(habitSnoozeReturnTs(h,now)) : '')+'.'
    : due.reason==='outside allowed dates' ? name+' is not allowed '+on+'.'+(nextEligibleDate(h,base) ? ' The next allowed day is '+date(nextEligibleDate(h,base))+'.' : '')
    : due.reason==='no due date' ? name+' has no due date, so no day asks for it.' : due.reason==='optional' ? name+' is optional. It only goes on the plan when you pick a day.'
    : /limit|no scheduled work/.test(due.reason) ? name+' is only counted. It is not planned.' : /^planned /.test(due.reason) ? name+' is planned for '+date(at)+'.'
    : at ? name+' is '+(h.type==='task' ? '' : 'next ')+'due '+date(at)+', so '+(base===today ? 'today' : 'that day')+' does not need it.' : name+' is not due '+on+'.';
  return {say:(kind==='missed' ? 'No. ' : lead)+why+(/^planned /.test(due.reason) ? '' : then),hid};
}
