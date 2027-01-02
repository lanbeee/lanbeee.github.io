// What is done, due, left, planned, hidden or important, however it is asked:
// "what's done today", "show me finished tasks", "did I get anything done so far".
// People put the same four parts in any order: a state, a kind of item, a day, and
// words that add nothing. readState() finds the parts and returns the question
// Tings answers. With one word that is none of these, the sentence is not ours.
import {tidy} from './words.js';
import {plainDays} from './scope.js';

const WEEKDAY='(?:sun|mon|tues|wednes|thurs|fri|satur)day';
const WHEN=new RegExp(`(?<= )(?:(?:in|over|during|for|on|from|as of) )?(?:the )?(today|tonight|tomorrow(?: (?:morning|afternoon|evening|night))?|yesterday|last night|this (?:morning|afternoon|evening|week|weekend|month)|weekend|(?:last|past) (?:week|weekend|month|(?:\\d+|two|three|four|five|six|seven|few|couple of) days)|next week|(?:last |this )?${WEEKDAY})(?= )`);
const OFF='(?:check|tick|cross|knock)', THROUGH='(?:done|finished|completed|accomplished|through)';
// "Did I finish", "have I finished", "was I able to finish", "I finished".
const NOW=`(?:do|done|finish|finished|complete|completed|accomplish|accomplished|achieve|achieved|get ${THROUGH}|${OFF} (?:off|out)|mark (?:as )?(?:done|complete|completed|off)|log|wrap up|take care of)`;
const THEN=`(?:did|done|finished|completed|accomplished|achieved|(?:got|gotten) ${THROUGH}|${OFF}ed (?:off|out)|marked (?:as )?(?:done|complete|completed|off)|logged|managed(?! to)|wrapped up|(?:took|taken) care of)`;
const SO='(?:(?:already|actually|just|even|ever|really|finally|all|been) )*';
const MINE=new RegExp(`(?<= )(?:did (?:i|we) ${SO}(?:(?:manage|get) to )?${NOW}|(?:have|had) (?:i|we) ${SO}(?:(?:managed to|been able to) ${NOW}|${THEN})|(?:was|were) (?:i|we) ${SO}able to ${NOW}|(?:i|we) (?:have |had )?${SO}(?:(?:managed to|(?:was |were |been )able to) ${NOW}|${THEN}))(?= )`);
// "Not done" comes before "done".
const STATES=[
  ['undone',/(?<= )(?:not (?:yet )?(?:done|finished|completed?)|unfinished|incomplete|undone|uncompleted|pending)(?: yet)?(?= )/],
  ['done',new RegExp(`(?<= )(?:(?:got |gotten )?(?:done|finished|completed|accomplished|achieved)|${OFF}ed (?:off|out)|marked (?:as )?(?:done|complete|completed|off)|wrapped up|taken care of|complete)(?= )`)],
  ['overdue',/(?<= )(?:overdue|over due|past due|late)(?= )/],['due',/(?<= )due(?= )/],['missed',/(?<= )missed(?= )/],
  ['left',/(?<= )(?:left(?: over| to do)?|remaining)(?= )/],['open',/(?<= )(?:still open|(?<= (?:is|are) )open)(?= )/],
  ['upcoming',/(?<= )(?:upcoming|coming up)(?= )/],['planned',/(?<= )(?:planned|scheduled|(?:on|in) (?:the|my|our) (?:agenda|schedule|plan|calendar|list))(?= )/],
  ['snoozed',/(?<= )(?:snoozed|hidden|paused)(?= )/],['important',/(?<= )(?:most |really |very )?(important|urgent|critical|(?:high|top)[ -]priority)(?= )/],
];
const KINDS=[['task',/(?<= )(?:tasks?|to-?dos?|chores?|errands?)(?= )/],['habit',/(?<= )(?:habits?|routines?)(?= )/],['event',/(?<= )(?:events?|meetings?|appointments?)(?= )/]];
// Words that change nothing about the question. "To", "need" and "should" do:
// "what do I need to get done today" is about what is ahead.
const PLAIN=new Set(('what which how many much is are was were has have had been got get do did does i we my our the a of all any anything some something every everything things thing items item stuff ones one '
  +'show me us tell give list see read there that so far already yet now right currently else lot for it up today\'s here just').split(' '));
const LEAD=/^ (?:what|which|how (?:many|much)|show|list|tell|give|read|see|any|anything|something|is|are|was|were|did|have|has|do|does)(?= )/;

const EXPAND=[[/ at all\b/g,''],
  [/\b(what|that|there|which|it|everything|anything)(?:'s|s(?= (?:done|due|left|finished|completed|planned|upcoming|overdue|important|urgent|not)\b))/g,'$1 is'],[/\b(i|we|what|which|things)'ve\b/g,'$1 have'],
  [/\bwhat'd\b/g,'what did'],[/\b(is|are|was|were|has|have)n't\b/g,'$1 not'],
  // "Did I get anything done", "what tasks did I check off"
  [/\b(get|got|gotten|(?:check|tick|cross|knock)(?:ed)?|mark(?:ed)?) ((?:any|some|every)(?:thing| \w+)|much|a lot) (done|off|out|finished|completed?|as done)\b/,'$2 $1 $3'],
];

function firstState(take){
  for(const [name,re] of STATES){
    const hit=take(re);
    if(!hit)continue;
    // "What's still left on my list": the rest says the same once more.
    if(name!=='planned')take(STATES.find(([other])=>other==='planned')[1]);
    if(/^(?:undone|left|open)$/.test(name))for(const [other,same] of STATES)if(/^(?:left|open)$/.test(other))take(same);
    return [name,hit];
  }
  return null;
}

// The question in the words Tings answers, or null. `busy`: items are in use, so
// "done today" is said about them.
export function readState(text,{busy=false}={}){
  const said=' '+EXPAND.reduce((words,[re,to])=>words.replace(re,to),plainDays(tidy(text).toLowerCase().replace(/[?!.,;]+(?=\s|$)/g,' '))).replace(/\s+/g,' ').trim()+' ';
  const asks=LEAD.test(said), lists=/^ (?:show|list|give|see|read) /.test(said), yesno=/^ (?:is|are|was|were|did|have|has|do|does) /.test(said);
  if(said.length>90 || busy && !asks || /^ (?:i|we|it|that|this) /.test(said))return null;
  let q=said;
  const take=re=>{const hit=q.match(re);if(hit)q=(q.slice(0,hit.index)+q.slice(hit.index+hit[0].length)).replace(/\s+/g,' ');return hit;};
  const mine=Boolean(take(MINE)), found=!mine && firstState(take), state=mine ? 'done' : found?.[0];
  if(!state)return null;
  // "Anything important coming up?"
  const weight=state==='upcoming' && take(/(?<= )(?:important|urgent)(?= )/)?.[0];
  const day=take(/(?<= )earlier(?: today)?(?= )/) ? 'today' : take(WHEN)?.[1] || '', kind=KINDS.find(([,re])=>take(re))?.[0], rest=q.trim().split(' ').filter(Boolean);
  if(rest.some(word=>!PLAIN.has(word)))return null;
  const count=/ how (?:many|much) /.test(said), some=rest.some(word=>/^(?:any|anything|something|lot|much|many)$/.test(word));
  // "Is everything done" and "did I do my habits" ask about all of them (undone.js),
  // and "how did I do" about how it went.
  if(yesno && !some || / how (?!many|much)/.test(said) || / (?:do|does) (?:i|we) (?!have )/.test(said))return null;
  // "My tasks are done" and "finished all my tasks" report something.
  const reports=/ (?:is|are|was|were|has|have) /.test(said.replace(/ that (?:is|are|was|were|has|have) /,' ')) || state==='done' && /^ (?!all|everything|any|my|the)\w+ (?:off |out )?(?:all|my|the|our|it|that|everything|any) /.test(said);
  if(!asks && !mine && reports)return null;

  // A sentence without "what" or "how many" is a heading: "tasks left today".
  const heading=!asks || lists, which=kind ? `which ${kind}s are ` : 'what is ', on=day && ' '+day;
  const ahead=/^(?:tomorrow|next)/.test(day), past=/^(?:yesterday|last|past)/.test(day), now=!day || /^(?:today|tonight|this (?:morning|afternoon|evening|week))$/.test(day);
  const pending=()=>/ pending /.test(said) && kind && !day ? tidy(text).toLowerCase().replace(/\bpending\b/,'unfinished') : null;
  switch(state){
    case 'done':
      // "Finished tasks" alone is a list of them, which can be opened again.
      if(kind==='event' || ahead || heading && !mine && !day && kind==='task')return null;
      return `${count ? 'how many '+(kind || 'thing')+'s' : kind ? 'which '+kind+'s' : 'what'} did i finish ${day.replace(/^tonight$/,'').replace(/^weekend$/,'the weekend') || 'today'}`;
    case 'undone':return !heading && !/ have /.test(said) || ahead || kind==='event' || !day && (kind || !lists) ? pending() : which+'not done'+(on || ' today');
    // "What's open" alone is about places.
    case 'open':return kind==='event' || !kind && !/ still /.test(said) || kind && lists ? null : kind && !day ? `how many ${kind}s are left` : (count ? 'how many things are ' : which)+'left'+(on || ' today');
    case 'planned':
      if(!day)return heading || kind ? null : (count ? 'how many things are' : 'what is')+' planned today';
      if(past && / (?:was|were) /.test(said))return kind ? null : 'how was '+day;
      // falls through
    case 'left':
      if(kind==='habit' && !day)return count ? 'how many habits are left today' : 'which habits are left today';
      return !heading && !/ (?:was|were) /.test(said) || !day || past ? null : kind==='event' ? 'what events do i have'+on : which+state+on;
    case 'missed':return !heading || !day || ahead ? null : `${kind ? 'which '+kind+'s' : 'what'} did i miss${on}`;
    case 'due':
      if(kind==='habit')return past ? null : 'which habits are planned'+(on || ' today');
      if(day)return count || / (?:was|were) /.test(said) && day==='today' ? (count ? 'how many tasks are' : 'what is')+' due'+on : null;
      return kind==='task' || rest.some(word=>/^(?:things?|items?|stuff|ones?)$/.test(word)) ? (count ? 'how many tasks are' : 'what is')+' due' : null;
    case 'overdue':
      if(count && now && !kind && !rest.includes('already'))return 'how many things are overdue';
      return lists || !now || kind==='event' || !day && !rest.includes('already') ? null : which+'overdue';
    case 'upcoming':
      if(weight)return kind ? null : `anything ${weight} ${day || 'this week'}`;
      // "Show me what's coming up" is a filter of the list.
      if(lists && kind!=='event' && !day)return / upcoming /.test(said) ? said.trim().replace('upcoming','coming up') : null;
      return kind==='event' ? day ? 'what events do i have'+on : 'how many events do i have' : kind==='task' && !day ? 'what is due this week' : kind ? which+'planned'+(on || ' today') : 'anything coming up'+(on || ' today');
    case 'snoozed':return lists && !rest.includes('is') ? null : which+'snoozed';
    // "What's urgent" is answered as it is.
    case 'important':
      if(now && day!=='this week' && !kind && /^top/.test(found[1][1]))return 'show my high priority tasks';
      return !now || day==='this week' || day && some && !kind && !count ? `anything ${found[1][1]}${on}` : lists && !day || !day && !count && !some ? null : kind ? which+found[1][1] : "what's "+found[1][1];
  }
  return null;
}
