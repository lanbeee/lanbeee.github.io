// The same request in other words: "dentist to Friday", "gym mon wed fri", "turn
// the reminders off for the rent", "sleep 11 to 7". Each row turns one everyday
// wording into the request Tings already handles, so there is one way to do it.
// A row about an item only counts when its words are that item's name and nothing
// else. asks.js does the same for questions.
import {phrases, plainWords, readWhen, tidy} from './words.js';
import {nameIn} from './mention.js';

const {CLOCK_ANY}=phrases;
const WEEKDAY='(?:mon|tues|wednes|thurs|fri|satur|sun)day', DAYS=`(?:${WEEKDAY}s?|weekdays|weekends)`;
const KIND='(?:phone )?(?:reminder|notification|alert|alarm)s?';
const ASKS=/^(?:what|when|how|why|where|who|which|did|do (?:i|we|you)|does|is|are|am|was|were|have (?:i|we)|has|can|could|should|will|would|if|whether)\b/i;
const ONCE=`(?:today|tomorrow|tonight|(?:this |next )?${WEEKDAY})`;
const MORE=/^(?:add|create|new|remind|schedule|book|put|make|set|i|we|you|it|that|this|they|he|she)$/i;

// Every place where the sentence can be cut in two at `words`.
function cuts(text,words){
  const out=[];
  for(const hit of text.matchAll(new RegExp(` (?:${words}) `,'gi')))out.push([text.slice(0,hit.index).replace(/,$/,''),text.slice(hit.index+hit[0].length)]);
  return out;
}
const MINUTE=`${CLOCK_ANY}`, RANGE=`(?:from |between )?(${MINUTE}) (?:to|until|till|and|-) (${MINUTE})`;
const WEEK=`((?:on |every )?(?:week ?days|week ?ends|every ?day|daily|${WEEKDAY}s?(?: (?:to|through|until|till) ${WEEKDAY}|(?:(?:,| and|, and) ${WEEKDAY}s?)*)))`;
const week=days=>{
  const q=days.replace(/^(?:on|every) (?=\w*day)/i,'');
  return /^monday (?:to|through|until|till) friday$/i.test(q) ? 'on weekdays' : /^(?:every ?day|daily)$/i.test(days) ? 'every day' : / (?:to|through|until|till) /i.test(q) ? null : 'on '+q.replace(new RegExp(`(${WEEKDAY})(?!s)`,'gi'),'$1s');
};

// A string is the same request in plain words. {hids, words} is a change to items.
// Null when the words are fine as they are. `places` and `topics` are their names.
export function asRequest(text,{data,now=Date.now(),places=[],topics=[],locked=false,asked=false,shown=false,todays=()=>[]}){
  const said=tidy(text).replace(/[.!]+$/,''), q=said.toLowerCase();
  if(!q || q.length>120)return null;
  const one=words=>{
    const name=(words || '').replace(/^(?:(?:the|my|our|your|a|an|all|this|that)(?: |$))+/i,'').replace(/(?:'s|,)$/,'').trim();
    if(!name || MORE.test(name))return null;
    const found=nameIn(name,data);
    return found && !found.before && !found.after && found.rows.length===1 ? found.rows[0] : null;
  };
  // "Gym and stretch", each of them an item.
  const both=words=>{
    const parts=(words || '').split(/,? and |, /i);
    const rows=parts.length>1 && parts.length<6 ? parts.map(one) : [];
    return rows.length && rows.every(Boolean) ? rows.map(row=>row.name).join(' and ') : null;
  };
  const named=words=>one(words)?.name || both(words), edit=(row,words)=>row && {hids:[row.hid],words};
  const place=words=>places.find(name=>plainWords(name).join(' ')===plainWords((words || '').replace(/^(?:the|my|our) /i,'')).join(' '));
  const topic=words=>topics.find(name=>name.toLowerCase()===(words || '').toLowerCase().replace(/^(?:the|my) /,'').replace(/ (?:topic|tag|category|list|label)$/,''));
  let hit, name;
  const is=(pattern,run)=>{hit=said.match(new RegExp(`^(?:${pattern})$`,'i'));return hit ? run(...hit.slice(1)) : null;};

  // "Did the gym" reports it. With a question mark it asks.
  const report=!asked && is('did (.+?)(?: (today|yesterday|this morning|last night|(?:on |last )?\\w+day))?',(words,when)=>!/^(?:i|we|you|he|she|they|it|that|the \w+ (?:go|happen))\b/i.test(words) && (name=named(words)) ? `i did ${name}${when ? ' '+when : ''}` : null);
  if(report)return report;
  // What is still open on today's plan.
  const all=words=>({hids:todays().map(h=>h.hid),words});
  if(!asked && !locked && !shown && is('did (?:everything|it all|all of it|all my (?:tasks|habits))(?: today)?',()=>true))return all('mark it done');
  if(ASKS.test(q))return question(q,{one,is,asked});
  const rows=[
    // Done, and not done. "Book flights done" books nothing.
    ()=>is("(?!(?:mark|tick|check|get|not|it|that|this|all|everything|i|we)\\b)(.+?)(?:'s)?(?: (?:is|are|was|were|has been|have been|all|now|already|just|got))* (?:done|finished|completed?)(?: (today|yesterday|this morning|last night))?",(words,when)=>!/ (?:not|isn't|aren't|wasn't)$/i.test(words) && (name=named(words)) ? `mark ${name} done${when && !/^t/i.test(when) ? ' '+when : ''}` : null),
    ()=>is("(.+?)(?:'s)?(?: (?:is|are|was|were))? (?:not|isn't|aren't|wasn't) (?:yet )?(?:done|finished|completed?)(?: (?:yet|today|after all))*",words=>edit(one(words),'mark it not done')),
    ()=>is("i (?:didn't|did not|haven't|have not|never) (?:actually |really |get to |got to |gotten to )?(?:do|did|done|finish|finished|go to|been to|gone to|went to|take|taken|took|make|made|have|had) (.+?)(?: (?:yet|today|after all))*",words=>edit(one(words),'mark it not done')),
    // "Dentist to Thursday at 2", "report to next week"
    ()=>{for(const [words,when] of cuts(said,'to|until|till'))if(one(words) && (readWhen(when,now) || /^next (?:week|month)$/i.test(when)))return `move ${one(words).name} to ${when}`;return null;},
    // "Gym mon wed fri", "gym on Mondays"
    ()=>is(`(?:(?:do|have|make|set|change|put|plan|schedule|repeat) )?(.+?)(?: (?:to|on|for|every|each|is|only|happens))* (${DAYS}(?:(?:,| and|, and|,? or) ${DAYS})*)( (?:at|in the|from) .+)?`,(words,days,at)=>{
      const row=!/^(?:add|create|new) |\bonly\b/i.test(said) && one(words), many=/s$|, | and /i.test(days) && !/ or /i.test(days);
      return !row || !many || row.habit?.type==='task' && !row.habit.appointment && !/s$/i.test(days) ? null : at ? null : edit(row,/^week/i.test(days) ? 'make it every '+days.replace(/s$/i,'') : 'make it every '+days.replace(/(?<=day)s\b/gi,'').replace(/, (?!and)(?=\w+$)/i,' and '));
    }),
    // "A bit later", without how much
    ()=>is('(?:(?:do|have|start|make|put) )?(.+?) (?:(?:a )?(?:little |bit |tad )+|slightly )?(later|earlier|sooner)',(words,way)=>edit(one(words),`move it a bit ${way}`)),

    // "Tomorrow I have a dentist at 9": the day goes last, as in most sentences.
    ()=>is(`(?:on )?(${ONCE}),? ((?:i|we)(?:'ve got| have got| have to| need to| have| want to| must| should| gotta)|remind me to|add) (.+)`,(day,lead,rest)=>new RegExp(`\\b${phrases.DAY}\\b`,'i').test(rest) ? null : `${lead} ${rest} ${day}`),
    ()=>is('(?:add|create|start) (.+?),? (?:in the (morning|afternoon|evening)s|at (night)s)',(words,part,night)=>`add ${words} every ${part || night}`),

    // Reminders of one item
    ()=>is(`(?:(?:turn|switch) )?(on|off) (?:the |my |all |all the )?${KIND} (?:for|on|about|of) (.+)`,(on,words)=>remind(on,words)),
    ()=>is(`(?:(?:turn|switch) )?(?:the |my |all )?${KIND} (on|off) (?:for|on|about|of) (.+)`,(on,words)=>remind(on,words)),
    ()=>is(`(?:(?:turn|switch) )?(?:the |my |all )?${KIND} (?:for|on|about|of) (.+?) (on|off)`,(words,on)=>remind(on,words)),
    ()=>is(`(?:(?:turn|switch) )?(.+?)(?:'s)? ${KIND} (on|off)`,(words,on)=>remind(on,words)),
    ()=>is(`(?:turn|switch) (on|off) (.+?)(?:'s)? ${KIND}`,(on,words)=>remind(on,words)),
    ()=>is('(?:turn|switch) (on|off) (?:all |every |any )(?:of )?(?:the |my )?(?:reminders?|notifications?|alerts?|alarms?)|(?:turn|switch) (?:all )?(?:the |my )?(?:reminders?|notifications?|alerts?) (on|off)',(a,b)=>`turn notifications ${(a || b).toLowerCase()}`),
    ()=>is('(.+?),? remind me(?: (?:about|of) (?:it|that))?',words=>remind('on',words)),
    ()=>is("(?:don't let me forget|don't forget|help me remember|make sure i (?:don't forget|remember))(?: about| to do)? (.+)",words=>remind('on',words) || (/^(?:to|that|it|this|i|we)\b/i.test(words) ? null : 'remind me about '+words)),
    ()=>is(`remind me (?:about|of|to do|to) (.+?) (?:every ?(?:day|time|morning|afternoon|evening|night|week)|each (?:day|time|morning|evening|night|week)|always|daily)`,words=>one(words)?.habit?.type==='keepup' ? remind('on',words) : null),

    // Hide for a while, and bring back
    ()=>is('(?:hide|snooze) (.+?)((?: (?:for|until|till) .+)?)',(words,until)=>!both(words) ? null : until ? `snooze ${both(words)}${until}` : {hids:words.split(/,? and |, /i).map(part=>one(part).hid),words:'snooze it'}),
    ()=>is("i (?:don't|do not) (?:want|need) to see (.+?)((?: (?:for|until|till) .+| again)?)",(words,until)=>edit(one(words),'snooze it'+until.replace(/ again$/i,''))),
    ()=>is('(?:unsnooze|unhide|un-?pause|resume|stop (?:snoozing|hiding)|wake up|bring back) (.+)|(?:take|bring|get) (.+?) (?:off|back from|out of) (?:hold|snooze|hiding)|(?:bring|show|put|have|get) (.+?) (?:back(?: on (?:the |my )?(?:list|agenda|plan))?|again)',(a,b,c)=>edit(one(a || b || c),'unhide it')),
    ()=>is('(?:put|place) (.+?) on hold(?: (?:for|until|till) (.+))?',(words,until)=>edit(one(words),'snooze it'+(until ? (/^\d|^an? |^(?:one|two|three|four|five|six|seven|ten) /i.test(until) ? ' for ' : ' until ')+until : ''))),
    // Off the list, or off this once
    ()=>is('(?:take|get|pull|strike) (?:out (.+)|(.+?) (?:off|out)(?: of)?(?: (?:my|the) (?:list|agenda|calendar|plan|schedule))?)',(a,b)=>edit(one(a || b),'delete it')),
    ()=>is("(?:delete|remove|cancel|drop|skip|no) (?:all (?:of )?)?(?:(this week)'s )?(.+?)(?: (?:just|only|for))*(?: (this week))?(?: only)?",(a,words,b)=>a || b ? edit(one(words),'skip it this week') : null),

    // All of today: "I did everything", "move the rest to tomorrow"
    ()=>locked || shown ? null : is("(?:i(?:'ve| have)? |i'm |i am |all )?(?:did|done|finished|completed)(?: with)? (?:everything|it all|all of it|all my (?:tasks|habits|things|chores)|all of them)(?: (?:for|on) (?:today|my list|the list)| today)?|mark (?:everything|it all|all)(?: (?:for |from |on )?(?:today|my list|the list))?(?: as)? (?:done|finished|complete)|mark (?:everything|it all|all)(?: as)? done(?: for)? today|everything(?:'s| is)? (?:done|finished)(?: today)?|all (?:done|finished) (?:for )?today",()=>all('mark it done')),
    ()=>locked || shown ? null : is('(move|push|postpone|reschedule|shift|bump) (?:the rest|(?:everything|all)(?: (?:else|left|remaining|today))?|what(?:\'s| is| ever is)? left|whatever(?:\'s| is) left|the rest of (?:today|my (?:list|day)|the (?:list|day)|it|them|my tasks))(?: (?:of|for|from) today)? (?:to|until|till) (.+)',(verb,when)=>readWhen(when,now) ? all('move it to '+when) : null),
    // "Practise Spanish 15 min a day". A saved habit takes that long from now on.
    ()=>is('(?:add )?(.{3,60}?),? (?:for )?(\\d+|half an|an|one) ?(min|mins|minutes?|hour|hours?|hrs?),? (?:a|per|each|every) ?day',(words,many,unit)=>{
      const size=`${many} ${/^m/i.test(unit) ? 'minutes' : /^(?:\d+)$/.test(many) && many!=='1' ? 'hours' : 'hour'}`;
      return one(words) ? edit(one(words),`make it ${size} every day`) : /^(?:i|we|it|that|this|they|set|make|change|limit|reduce|no more|less|only|remind|block)\b/i.test(words) ? null : `add a habit called ${words} for ${size} every day`;
    }),
    ()=>/^(?:add|create|new) /i.test(said) ? null : is('(.+?) for (\\S+(?: \\S+)? (?:minutes?|mins?|hours?)) ((?:every|each|once|twice|\\w+ times) .+|daily|weekly)',(words,size,often)=>one(words)?.habit?.type==='keepup' ? edit(one(words),`make it ${size} ${often}`) : null),

    // The timer of one item
    ()=>is('(?:(?:start|set|run|begin|put on) )?(?:a |the |my )?(?:timer|stopwatch) (?:(?:for|on|to|with) )?(?:my |the )?(?:do )?(.+?)(?: (?:go|now|start|on))?|(?:(?:start|run|begin|set) )?(.+?) timer(?: (?:go|now|start|on|please))?|time (.+)',(a,b,c)=>edit(one(a || b || c),'start it')),
    ()=>is('(?:stop|end|finish|kill|turn off|cancel) (?:(.+?) timer|(?:the |my )?timer (?:for|on|of) (.+)|timing (.+))',(a,b,c)=>one(a || b || c) ? 'stop the timer' : null),
    ()=>is('(?:pause|hold) (?:(.+?) timer|(?:the |my )?timer (?:for|on|of) (.+))',(a,b)=>one(a || b) ? 'pause the timer' : null),

    // Topics. "Change" and "move" replace the one it has.
    ()=>is("(?:(?:set|change|switch|make|update|put) )?(?:the )?(?:(.+?)(?:'s)? (?:topic|tag|category|label)|(?:topic|tag|category|label) (?:of|for|on) (.+?))(?: (?:to|as|is|should be|into))? (\\S+(?: \\S+)?)",(a,b,words)=>topic(words) ? edit(one(a || b),'set the topic to '+topic(words)) : null),
    ()=>{for(const [words,to] of /^(?:move|change|switch|put|file) /i.test(said) ? cuts(said.replace(/^\w+ /,''),'to|into|under|in') : [])if(topic(to) && one(words) && (!place(to) || / (?:topic|tag|category|label)$/i.test(to)))return edit(one(words),'set the topic to '+topic(to));return null;},
    // "Set all the errands to low priority"
    ()=>is('(?:set|change|switch|turn|mark) (?!it\\b|them\\b|this\\b|that\\b)(.+?) (?:to|as) (?:an? )?(urgent|critical|important|high|medium|normal|low|someday)(?: priority)?',(words,level)=>/^(?:all|every|everything|both|my|the)\b| and /i.test(words) && !/\b(?:default|new) /i.test(words) ? `make ${words} ${/^(?:urgent|critical|important|someday)$/i.test(level) ? level : level+' priority'}` : null),

    // Sleep, work and other busy times
    ()=>locked ? null : is(`(?:(?:i|my) )?(?:sleep(?:ing)?|bed ?time|asleep)(?: (?:time|hours|times|schedule))?(?: (?:is|are))? ${RANGE}`,(from,to)=>`i sleep from ${from} to ${to}`),
    ()=>locked ? null : is(`(?:my |i'm at |i am at )?(work|the office|office|school|college|university|class|nursery|day ?care)(?: (?:time|hours|times|schedule))?(?: (?:is|are|runs))?(?: ${WEEK})? ${RANGE}(?: ${WEEK})?`,(what,before,from,to,after)=>{
      const days=before || after ? week(before || after) : '';
      return days==null || one(what) ? null : `add a busy time for ${what.replace(/^the /i,'').toLowerCase()} from ${from} to ${to}${days ? ' '+days : ''}`;
    }),
    // "Work 9 to 5 tomorrow", "football saturday 2 to 4": once, so an event
    ()=>locked || MORE.test(said.split(' ')[0]) || /^(?:i'm|i am|we're|we are|i'll|i've|move|change|open|show|free|busy|block|reserve|book|keep|edit|find|sleep|between|from)\b/i.test(said) ? null : is(`(.{3,40}?)(?: (?:on )?(${ONCE}))? ${RANGE}(?: (?:on )?(${ONCE}))?`,(words,before,from,to,after)=>{
      const day=before || after;
      return !day || before && after || one(words) || /\d$/.test(words) || / (?:is|are|hours|opens?|closed?|from|between|at|on|every|only)$/i.test(words) || place(words) ? null : `add an event called ${words.replace(/^(?:the|a|an|my) /i,'')} ${day} from ${from} to ${to}`;
    }),
    // The item in use
    ()=>!locked ? null : is('hold it|(?:put|place) it on hold|pause it',()=>'snooze it'),
    ()=>!locked ? null : is('(?:take|bring|get) it (?:back|off hold|back from hold|out of hiding)|(?:show|unhide|unpause|resume) it(?: again)?|bring it back',words=>'unhide it'),
    ()=>!locked ? null : is('(?:no,? |make it |move it to )?the (?:day|one) after(?: that)?|(?:no,? )?(?:a|one) day later',()=>'move it a day later'),
    ()=>!locked ? null : is('from (?:the |my )?(.+)',words=>place(words) ? 'at '+place(words) : null),
    // Opening hours, and a place that gets another name
    ()=>is(`(.+?)(?:'s)? (?:opening |open )?(?:hours|times)(?: (?:are|is|now|to|:))* ${RANGE}((?: .+)?)`,(words,from,to,days)=>(name=place(words)) && !/^(?:set|change|update|make)\b/i.test(words) ? `${name} hours are ${from} to ${to}${days}` : null),
    ()=>is('(rename|delete|remove|change|edit|update|move) (?:the |my )?(.+?) (?:place|location|address)(?: (?:to|as) .+)?',(verb,words)=>place(words) ? 'change a place' : null),
  ];
  function remind(on,words){return edit(one(words),/^on$/i.test(on) ? 'remind me' : 'stop reminding me');}
  for(const row of rows){const out=row();if(out && out!==said)return out;}
  return null;
}

// Questions about one item whose name could be anywhere in them.
const SPAN='(today|yesterday|this (?:week|month)|last (?:week|month))';
function question(q,{one,is,asked}){
  // "Walks", "gyms", "workouts": the name without its plural
  const item=words=>one(words) || /[^s]s$/i.test(words || '') && one(words.slice(0,-1)) || null, name=words=>item(words)?.name;
  const rows=[
    ()=>!asked ? null : is(`did (?:the |my )(.+?)(?: ${SPAN})?`,(words,when)=>name(words) && `did i do ${name(words)}${when ? ' '+when : ''}`),
    ()=>is(`how (?:many|often)(?: times)? (?:did i |have i |do i )?(?:do |done |did |go to |been to |have )?(?:the |my )?(.+?)(?: (?:sessions?|times))?(?: (?:did i do|have i done|did i|have i|do i have|have i got|i did|are there))?(?: ${SPAN})`,(words,when)=>name(words) && `how many times did i do ${name(words)} ${when}`),
    ()=>is(`is (.+?) (?:on )?(?:today|tomorrow|this week|\\w+day),? or (?:(?:is it|on) )?(?:today|tomorrow|next week|\\w+day)`,words=>name(words) && `when is ${name(words)}`),
    ()=>is("why(?:'s| is| are)? (.+?) (?:there|then|so (?:early|late|soon)|on (?:my|the) (?:list|plan|agenda|calendar)|(?:on )?(?:today|tomorrow|\\w+day)|at .+|planned.*)",words=>{const row=item(words);return row && (row.habit?.appointment || row.habit?.eventTime!=null ? `when is ${row.name}` : `why is ${row.name} on my list`);}),
    ()=>is('(?:am i|are we) (?:on track|doing (?:ok|okay|well)|keeping up|behind|good) (?:with|on|for|at) (.+?)(?: this week)?|how (?:far|well)(?: along)? am i(?: doing)? (?:with|on|in|into|through|at) (.+)|how(?:\'s| is| are) (?:the |my )?(.+?) (?:going|coming along|coming on)(?: this week)?',(a,b,c)=>name(a || b || c) && (item(a || b || c).habit?.type==='keepup' ? `how often do i do ${name(a || b || c)}` : `is ${name(a || b || c)} done`)),
    ()=>is('when (?:can|could|should|do|will|am) i (?:going to |gonna )?(?:fit|squeeze|have|get|start)(?: in)? (.+?)(?: in| done)?(?: (?:today|this week))?',words=>name(words) && `when is ${name(words)}`),
    ()=>is('(?:can|could|will) i (?:do|finish|get|fit)(?: in)? (.+?)(?: done| finished| in)? (?:before|by|until|in time for) .+',words=>name(words) && `when is ${name(words)}`),
    ()=>is('when (?:was|were|did) (.+?) (?:last|last time)(?: (?:done|happen|\\w{2,}ed))?',words=>name(words) && `when did i last do ${name(words)}`),
    ()=>is('(?:when|what time|what day)(?:\'s| is)? (?:the |my )?next (.+)',words=>name(words) && `when is ${name(words)}`),
    ()=>is('(?:does|do) (.+?) have (?:a )?(?:reminder|alarm|notification)s?(?: on| set)?',words=>name(words) && `do i have a reminder for ${name(words)}`),
  ];
  for(const row of rows){const out=row();if(out && out!==q)return out;}
  return null;
}
