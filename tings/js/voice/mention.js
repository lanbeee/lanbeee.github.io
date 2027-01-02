// Sentences that name an item and say what is new about it without an edit verb:
// "dentist takes an hour", "lunch with Omar is cancelled", "paid rent",
// "gym every other day". Each one is rewritten as an edit of "it", so the same
// editor as everywhere else decides what it means.
import {dayPart, matchSpoken, phrases, plainWords, readWhen, spokenDay, tidy} from './words.js';
import {preferOpen, speakable} from './answers.js';

const DAY='(?:today|tonight|tomorrow|yesterday|\\d+ days ago|this (?:morning|afternoon|evening|week)|last night|(?:on |this |next |last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)';
const LENGTH=`(?:(?:about |around )?(?:${phrases.MANY}|half an?|an?)(?: and a half)? (?:more )?(?:minutes?|mins?|hours?|hrs?)(?: and (?:a half|${phrases.MANY} minutes?))?)`;
const OFTEN='(?:(?:no more than |at most |up to |at least |a maximum of )?(?:every .+|each .+|daily|weekly|monthly|(?:once|twice|(?:\\w+) times) (?:a|per|every|each) .+))';
const RANK='(?:(?:really |very |super |so |extremely |pretty |quite )?(?:urgent|critical|important)|not (?:that |very |so |really )?(?:urgent|critical|important)|optional|(?:the )?(?:high|highest|low|lowest|medium|normal|top)(?: priority)?|someday)';
// Verbs that begin many names. One alone does not name an item.
const VERBS=new Set('call buy book finish take read pay do make get go submit renew water clean wash send write email text plan prepare pick drop check practice study fix order return schedule cook feed walk start work visit see meet bring review update set put ask find learn play watch team weekly daily new time morning evening day'.split(' '));
const EDGE=/^(?:the|my|our|a|an|to|for|on|in|at|of|with|and|is|are|it|i|me|from|by|this|that|be|not|no|now|due|off|up|out|down)$/i;

const AFTER=/^(?:done|finished|complete|completed|today|tomorrow|tonight|yesterday|now|again|later|earlier|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)$/i;

// The longest run of words that names an item: its full name, or words that
// belong to no other item.
export function nameIn(text,data){
  const rows=speakable(data).filter(row=>!isDeviceCalendarTask(row.habit)), words=text.split(' ');
  for(let size=Math.min(8,words.length);size>0;size--){
    let best=null;
    for(let at=0;at+size<=words.length;at++){
      const run=words.slice(at,at+size);
      if(EDGE.test(run[0]) || EDGE.test(run[size-1]))continue;
      const found=matchSpoken(rows,run.join(' ')), sure=found.kind==='exact' || found.kind==='same';
      // "Groceries done" and "gym today" say more than the name.
      if(found.kind!=='exact' && AFTER.test(run[size-1]))continue;
      if(!found.rows.length || found.rest.length || !sure && found.kind!=='part')continue;
      if(!sure && run.every(word=>VERBS.has(word.toLowerCase())))continue;
      if(!best || sure && !best.sure)best={sure,name:run.join(' '),rows:preferOpen(found.rows),before:words.slice(0,at).join(' '),after:words.slice(at+size).join(' ')};
    }
    if(best)return best;
  }
  return null;
}

const is=(text,pattern)=>text.match(new RegExp(`^(?:${pattern})$`,'i'));
const day=text=>text ? ' '+text.trim() : '';

// What follows the name.
function said(rest,now){
  let hit;
  const text=rest.replace(/^(?:appointment|meeting|task|habit|event|session|class|routine|reminder|thing)(?= |$)/i,'').trim().replace(/(?<=\S) now$/i,'');
  if(!text)return null;
  const be='(?:(?:is|are|was|has been|have been|got|gets|has|just got|\'s) )?(?:now |all |already |also )?';
  if(hit=is(text,`${be}(?:cancell?ed|off|called off|not happening|not on)( ${DAY})?`))return {words:'cancel it'+day(hit[1])};
  if(hit=is(text,`${be}(?:done|finished|complete|completed)( ${DAY})?`))return {words:'mark it done'+day(hit[1])};
  if(hit=is(text,`${be}(?:moved|changed|rescheduled|pushed|postponed|shifted|delayed|bumped)( back| forward| up| out)?(?: by)? (${LENGTH}|(?:${phrases.MANY}) (?:days?|weeks?))( earlier| later| back| forward| up)?`))
    return {words:`move it ${hit[2]} ${/forward|up|earlier/i.test((hit[1] || '')+(hit[3] || '')) ? 'earlier' : 'later'}`};
  if(hit=is(text,`${be}(?:moved|changed|rescheduled|pushed|postponed|shifted|delayed|bumped)(?: back| forward| up| out)?(?: to| until| till)? (.+)`))return {words:'move it to '+hit[1]};
  if(is(text,`${be}(?:moved|changed|rescheduled|pushed|postponed|shifted|delayed|bumped)(?: back| forward| up| out)?`))return {words:'move it'};
  if(hit=is(text,'(move|change|push|postpone|reschedule|shift|delay|make|set|rename|mark|skip|snooze|plan|delete|remove|cancel|pin|unpin|hide)( .*)?'))return {words:hit[1]+' it'+(hit[2] || '')};
  if(hit=is(text,`(?:now |only |just |usually |actually |really )?(takes?|lasts?|needs?|is|will take|should take|should be|is going to take|usually takes?|for|runs?(?: for)?) (${LENGTH})(?: long)?(?: now)?`))return {words:'it takes '+hit[2],unsure:/^for$/i.test(hit[1])};
  if(hit=is(text,`(?:is|are|should be|needs to be|must be|happens?|repeats?)? ?(${OFTEN})`))return {words:'make it '+hit[1].replace(/^(?:no more than|at most|up to|at least|a maximum of) /i,'')};
  if(hit=is(text,`(?:is |starts? |should be |needs to be )?(?:about )?(${LENGTH}|a (?:day|week)|(?:${phrases.MANY}) (?:days?|weeks?)) (earlier|later|sooner)`))return {words:'move it '+hit[1]+' '+hit[2]};
  if(hit=is(text,'(?:is |are |happens? |should be )?(?:at|in) (?:the |my )?(.+)')){
    const place=locationOptions().find(row=>plainWords(row.name).join(' ')===plainWords(hit[1]).join(' '));
    if(place)return {words:'put it at '+place.name};
  }
  if(is(text,'(?:first thing(?: in the morning)?|when i wake up)'))return {words:'do it in the morning'};
  if(is(text,'(?:(?:right |just )?before (?:i go to )?(?:bed|sleep|sleeping|bedtime)|at bedtime)'))return {words:'do it at night'};
  if(hit=is(text,`(?:on |for )?(${DAY}) ((?:before|after|first|when|at) .+)`)){
    const when=dayPart(hit[1].replace(/^on /i,'')+' '+hit[2]);
    if(readWhen(when,now))return {words:'move it to '+when};
  }
  if(hit=is(text,`(?:is|are|should be|needs to be|must be|has)? ?(?:now )?(${RANK})(?: now)?`))return {words:'make it '+(/^not /i.test(hit[1]) ? 'low priority' : hit[1].replace(/^(?:the|really|very|super|so|extremely|pretty|quite) /i,''))};
  if(hit=is(text,`(?:is |are )?(?:not|never) on (${DAY}s?(?:(?:,| and|, and| or) ${DAY}s?)*)`))return /s$/i.test(hit[1]) ? {words:'never on '+hit[1]} : null;
  if(is(text,'(?:less|more) often'))return {words:text};
  if(hit=is(text,'(?:is |are )?(?:now )?(due|(?:needs to be |has to be |must be |should be )?(?:done |finished |ready )?by) (.+)'))return readWhen(hit[2],now) ? {words:(/^due/i.test(hit[1]) ? 'due ' : 'due by ')+hit[2]} : null;
  if(hit=is(text,'(?:(?:is|are|should be|can be|happens?) )?(only )?((?:in the (?:morning|afternoon|evening)s?|at night|before|after|between|on (?:weekends|weekdays|\\w+days)|from .+ to )\\b.*)')){
    if(!readWhen(hit[2].replace(/^on /,''),now) || /s$|^(?:before|after|between|from|in the|at night)/i.test(hit[2]))return {words:(hit[1] ? 'only ' : 'do it ')+hit[2]};
  }
  if(hit=is(text,'(?:is|are|starts?|begins?|will be|should be|needs to be|has to be|is going to be|\'s)(?: now)? (?:on |at |set for )?(.+)') || is(text,'now (?:on |at |is )?(.+)'))return readWhen(hit[1],now) || /^\d/.test(hit[1]) && readWhen('at '+hit[1],now) ? {words:'move it to '+hit[1]} : null;
  // "Dentist on Tuesday" could be the saved one or another one.
  const bare=text.replace(/^on /i,'');
  return readWhen(bare,now) || spokenDay(bare,now) ? {words:/^at /i.test(bare) ? 'move it '+bare : 'move it to '+bare,bare:true} : null;
}

// Words that report something finished. Any other past verb ("skipped",
// "avoided", "edited") counts only when the item is named after it, as in
// "watered the plants".
const ANY_DONE='did|done|finished|completed|took|had|went to|went|made|ran';
const DONE=ANY_DONE+'|(?:(?:got|came) )?(?:back|home) from|been to|(?:talked|spoke) (?:to|with)|texted|emailed|messaged|visited|paid|bought|called|phoned|sent|wrote|ate|drank|cleaned|washed|swam|slept|fed|met|saw|picked up|dropped off|read|cut|put|set';
const PAST=DONE.replace('|had','').replace('|read|cut|put|set','')+'|\\w{2,}ed';
const NOT_PAST=/^(?:wanted|needed|hoped|tried|forgot|moved|changed|cancell?ed|planned|decided|used|asked|liked|loved|hated|postponed|rescheduled|delayed|need|feed|speed|weed|seed|bed|red|missed|started|stopped|scheduled|added|renamed|repeated|limited|related|unlimited|detailed|selected|snoozed|deleted|removed|marked)$/i;
function finished(text,data){
  // "Did 30 minutes of yoga" and "I did yoga for 30 minutes" are the same.
  text=text.replace(new RegExp(`^(i(?:'ve| have)? )?(did|done|spent|finished) (${LENGTH}) (?:of|on|at|doing)(?: the| my)? (.+?)( ${DAY})?$`,'i'),(all,self,verb,length,name,when)=>`${self || 'i '}did ${name}${when || ''} for ${length}`);
  const hit=text.match(new RegExp(`^(i(?:'ve| have|'m| am)? )?((?:just |already |finally )*)(${PAST}|(?<=i |just |already |finally )(?:read|had|cut|put|set))\\b(?: (?!for ${LENGTH}(?: |$)|${DAY}(?: for ${LENGTH})?$)(.+?))?( ${DAY})?( for ${LENGTH})?$`,'i'));
  if(!hit || NOT_PAST.test(hit[3]))return null;
  const [,self,sure,verb,object,when,length]=hit;
  if(!object && !self && !sure && !((length || /\b(?:yesterday|last|this|ago)\b/i.test(when || '')) && /ed$/i.test(verb)))return null;
  const reports=new RegExp(`^(?:${DONE})$`,'i').test(verb), plain=new RegExp(`^(?:${ANY_DONE}|.*from|been to)$`,'i').test(verb);
  const rows=speakable(data).filter(row=>!isDeviceCalendarTask(row.habit));
  for(const name of [object && verb+' '+object,reports && object && !/^(?:it|this|that|them)$/i.test(object) && object,!object && verb].filter(Boolean)){
    const found=matchSpoken(rows,name.replace(/^(?:went to|did|done|finished|completed|took) (?:the |my )?/i,''));
    if(!found.rows.length || found.rest.length || !['exact','same','part'].includes(found.kind))continue;
    // "I saw mom" does not say that Call mom is done. Ask about another verb.
    const other=name===object && !plain && found.rows.some(row=>VERBS.has(plainWords(row.name)[0]));
    return {hids:preferOpen(found.rows).map(row=>row.hid),words:length ? 'log'+length.replace(' for','')+day(when) : 'mark it done'+day(when),unsure:other};
  }
  return null;
}

// {hids, words, bare}, or null when the sentence is something else. `bare` means
// only a date followed the name, so it may be meant as a new item.
export function mention(text,data,now=Date.now()){
  const body=tidy(text).replace(/^(?:(?:actually|also|and|so|then|okay|ok) )+/i,'');
  const past=finished(body,data);
  if(past)return past;
  const found=nameIn(body,data);
  if(!found)return null;
  // "Rent is paid", "the flights are booked"
  const state=!found.before.replace(/^(?:the|my|our)$/i,'') && is(found.after,`(?:is|are|was|were|got|has been|have been)(?: now| all| already)? (\\w+)( ${DAY})?`);
  if(state && /(?:ed|id|nt|ne|en|ght|ade|ut|et|old)$/i.test(state[1]) && ['exact','same'].includes(matchSpoken(found.rows,state[1]+' '+found.name).kind))return {hids:found.rows.map(row=>row.hid),words:'mark it done'+day(state[2])};
  const {after}=found, before=found.before.replace(/ ?(?:the|my|our|that|this)$/i,'');
  const result=(words,more)=>words ? {hids:found.rows.map(row=>row.hid),words,...more} : null;
  let hit;
  if(!before || is(before,'(?:let\'s |i |i want to |i\'d like to |i should |i will |i\'ll |i need to |i have to )?(?:do|go to|have|go for)|i(?:\'ll| will| want to| need to| should|\'d like to)|i(?:\'m| am) (?:going to|doing|having)')){
    const out=said(after,now);
    if(!out)return null;
    // "My flight is on Friday" may not be about Book flights.
    const other=!found.sure && /^move it to /.test(out.words) && /^(?:is|are|starts?|begins?|will be|now)\b/i.test(after);
    // "Read for 20 minutes" may be a report or a plan.
    return result(out.words,{unsure:out.unsure && /^read$/i.test(found.name),bare:out.bare && !/\bdo$|^do /i.test(before || found.name) && !/^do /i.test(found.name) || other,fresh:other ? found.name+' '+after.replace(/^(?:is|are|starts?|begins?|will be)(?: now)? /i,'') : undefined});
  }
  if(is(before,'(?:only|just)(?: do)?'))return after ? result('only '+after) : null;
  if(is(before,'skip|miss|i(?:\'ll| will| want to| need to)? skip(?:ped)?|don\'t do|no|not'))return is(after,DAY) || !after ? result('skip it'+day(after)) : null;
  if(is(before,'(?:check|tick|cross|mark) off|complete|finish|i(?:\'m| am) done with'))return !after || is(after,DAY) ? result('mark it done'+day(after)) : null;
  if(is(before,'(?:stop|quit|end|give up|drop|pause)(?: doing| going to| tracking| with)?|i (?:don\'t|do not|no longer) (?:want|need)(?: to(?: do| go to)?)?|i(?:\'ve| have)? (?:quit|gave up|stopped)(?: doing| going to)?') && (!after || is(after,'any ?more|for good|forever|completely|altogether')))return result('stop it');
  if(is(before,'(?:pause|hold|suspend|hide|put off|take a break from|stop)'))return after ? result('snooze it '+after) : null;
  if(is(before,'i (?:don\'t|do not) (?:feel like|want to)(?: (?:do|doing|go|going)(?: to)?)?') && (!after || is(after,DAY)))return result('leave it out'+day(after));
  if(is(before,'i (?:can\'t|cannot|won\'t|couldn\'t|can not|will not)(?: be able to)?(?: go to| make(?: it to)?| do| attend| have)?|i(?:\'m| am) not (?:going(?: to)?|doing|able to (?:go to|do|make)|attending)|(?:we\'re|we are) not (?:going to|having|doing)'))
    return !after || is(after,DAY) ? result('leave it out'+day(after)) : null;
  if(is(before,'(?:make|let|have)') && (hit=is(after,`(?:take|last) (${LENGTH})`)))return result('it takes '+hit[1]);
  if(is(before,'(?:repeat|schedule|do)') && (hit=is(after,OFTEN)))return result('make it '+after);
  if(is(before,'(?:limit|cap|restrict|cut(?: down(?: on)?)?|reduce)') && (hit=is(after,`to (${OFTEN})`)))return result('make it '+hit[1].replace(/^(?:no more than|at most|up to|at least|a maximum of) /i,''));
  if(is(before,'(?:turn|convert|change|make|switch)') && (hit=is(after,'(?:in)?to (an? (?:daily |weekly |monthly )?(?:habit|task))')))return result('make it '+hit[1]);
  if(is(before,'(?:don\'t|do not) (?:let me )?forget(?: about)?|remember'))return !after || is(after,DAY) ? result('remind me about it'+day(after)) : null;
  if(is(before,'(?:work on|spend time on|do)') && (hit=is(after,`for (${LENGTH})`)))return result('it takes '+hit[1]);
  if(hit=is(before,`(?:i need|give me|i want|i'll need|allow|add) (more|less|${LENGTH}(?: more)?|extra)(?: time)? (?:for|on|to|with|to do|to finish)`))
    return after ? null : result(is(hit[1],'more|extra') ? 'make it longer' : is(hit[1],'less') ? 'make it shorter' : 'make it '+hit[1].replace(/ more\b/i,'')+' longer');
  if(is(before,'(?:remind|alert|notify) me (?:about|of|for|when it\'s time for)'))return result('remind me about it'+day(after));
  if(hit=is(before,'(?:remind|alert|notify) me (.+ (?:before|ahead of))'))return after ? null : result('remind me '+hit[1].replace(/ ahead of$/i,' before'));
  if(is(before,'(?:add|attach|put|change|set|edit|remove|choose|pick|give)(?: a| an| the)?(?: \\w+)?(?: \\w+)? (?:to|of|on|for|from)') && /\b(?:link|emoji|icon|picture|photo|colou?r|weather|file|attachment|checklist|steps?)\b/i.test(before))return result('open it');
  return null;
}
