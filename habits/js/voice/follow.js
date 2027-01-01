// What people say right after an answer: "no, Tuesday", "wrong one", "I said skip
// it", "same for the walk", "buy flowers, not flour". Nothing is changed here. These
// readers only say what was wrong, and what the person wants instead.
import {phrases, plainWords, stem} from './words.js';
import {isReminderTime} from './reminders.js';

const {DAY,PART,CLOCK_ANY,CLOCK_SURE,MANY}=phrases;
const LENGTH=`(?:${MANY}|half an?)(?: and a half)? (?:minutes?|mins?|hours?|hrs?)(?: and (?:a half|${MANY} (?:minutes?|mins?)))?`;
const whole=(text,pattern)=>text.match(new RegExp(`^(?:${pattern})$`,'i'));

// -------------------------------------------------- the last thing was not right

const SOUND=/^(?:oh|ah|uh+|um+|er+|hmm+|ugh|gosh|dang|shoot|okay|ok|well|so|but|yeah|hey|please|oh dear|dear)\b[, ]*/;
const SOFT=/^(?:actually|sorry|pardon me|pardon|excuse me|my (?:bad|mistake)|oops|whoops|wait(?: a (?:second|minute|sec))?|hold on|hang on|rather|i think)\b[, ]*/;
const HARD=/^(?:no|nope|nah)\b(?! (?:due|deadline|date|time|topic|tag|reminders?|limit|place|location|priority|end|repeat|longer|more|link|note|earlier|later|need|problem|worries)\b)[, ]*/;
const ASKED='(?: (?:that )?(?:i|we) (?:said|meant|mean|wanted|want|asked(?: for| about)?|was (?:talking|asking) about|had in mind|named it|called it|need(?:ed)?))?';
const THATS="(?:(?:that|this|it|you)(?:'s| is| was|'re| are)|you (?:just )?(?:got|picked|chose|did|have|used|took|changed|moved|marked|skipped|deleted|set))";
// What can be wrong, in the words people use for it.
const PARTS_={item:'one|item|task|habit|event|thing|person|appointment|meeting|chore|reminder',day:'day|date|week|month',time:'time|hour',length:'length|duration',
  priority:'priority',place:'place|location',name:'name|title|word|spelling',topic:'topic|tag|category|label',often:'frequency|number of times'};
const COMPLAINTS=Object.entries(PARTS_).map(([what,words])=>[what,new RegExp(`^(?:(?:${THATS} )?(?:the |a |an )?(?:wrong|incorrect) (?:${words})|you got (?:the|my) (?:${words}) wrong|(?:the |that )?(?:${words})(?:'s| is) (?:wrong|not right|incorrect|off)|(?:${THATS} )?not (?:the|that|this|my) (?:right |correct )?(?:${words})${ASKED})(?= |,|$)[, ]*`)]);
COMPLAINTS.push(['item',/^not (?:that|this|it)(?: one)?(?=,|$)[, ]*/],['item',/^(?:it's |that's )?(?:the other (?:one|item|task|habit|event|thing)|a different (?:one|item|task|habit|event)|another one)$/],['name',/^(?:that's not what (?:i (?:named|called) it|it's called)|you (?:spelled|misspelled|wrote) (?:it|that)(?: wrong)?)(?= |,|$)[, ]*/],
  ['length',/^(?:that's |it's )?(?:way |much |a bit )*too (?:long|short)(?= |,|$)[, ]*/],['time',/^(?:that's |it's )?(?:way |much |a bit )*too (?:late|early)(?= |,|$)[, ]*/],
  ['often',/^(?:that's |it's )?(?:way |much |a bit )*too (?:often|many(?: times)?)(?= |,|$)[, ]*/]);
const ALL=new RegExp(`^(?:is (?:wrong|not right|incorrect)|(?:${THATS} )?(?:all |just |still |completely )*(?:wrong|incorrect|a mistake|off|not (?:right|correct|it|true|what (?:i|we) (?:said|meant|wanted|want|need|asked(?: for| you)?|had in mind)))|you (?:heard|understood|got) (?:me|it|that|this) (?:all )?wrong|you (?:misheard|misunderstood)(?: me)?|you didn't (?:hear|understand|get) (?:me|that|it)(?: right)?)(?= |,|$)[, ]*`);
const IT='(?:it|that|this|them|anything|everything|those)';
const VERB='(?:do|change|log|add|move|delete|skip|mark|touch|remove|cancel|save|hide|snooze|complete|finish|make|set|put|say|ask for|reschedule|rename)';
const TAKE=[
  new RegExp(`^(?:please )?(?:undo|revert|reverse|scratch|cancel|ignore|take back)(?: ${IT}| what you (?:just )?did| the (?:last )?(?:change|one|thing))(?= |,|$)(?! (?:on|for|from|to|until|till|today|tomorrow|about) )[, ]*`),
  new RegExp(`^(?:put|change|set|switch|turn|bring|take) ${IT} back(?: (?:to )?(?:where|how|the way|what|as) (?:it|they) (?:was|were|had been)(?: before)?)?(?=,|$)[, ]*`),/^move (?:it|that|them) back (?:to )?(?:where|how) (?:it|they) (?:was|were)(?: before)?(?=,|$)[, ]*/,
  new RegExp(`^(?:just )?(?:leave|keep) ${IT} (?:alone|(?:where|how|as|the way|like) (?:it|they) (?:was|were|is|are|had been))(?: before)?(?=,| |$)[, ]*`),
  new RegExp(`^(?:restore ${IT}|go back|as it was)(?=,|$)[, ]*`),
  new RegExp(`^i (?:didn't|did not|never|don't) (?:mean|want|say|ask|tell you|ask you|want you|mean for you)(?: for| you)?(?: to)?(?: ${VERB})?(?: ${IT})?(?: (?:as )?done| off| completed)?(?=,|$| (?:i|just|only|please|mark|move|skip|delete|add|make|set|hide|snooze|put|change|rename)\\b)[, ]*`),
  new RegExp(`^(?:please )?(?:don't|do not) ${VERB} ${IT}(?: (?:as )?done| off| yet| at all)?(?=,|$| (?:i|just|only|please|mark|move|skip|delete|add|make|set|hide|snooze|put|change|rename)\\b)[, ]*`),
  /^i (?:wasn't|was not) (?:talking|speaking) to you(?=,| |$)[, ]*/,/^i was (?:just )?(?:talking|speaking) to (?!you\b).+$/,/^i (?:wasn't|was not) (?:moving|changing|deleting|skipping|adding|doing|finishing) (?:it|that|this|anything)(?=,| |$)[, ]*/,
  /^(?:that|it|this) was (?:an accident|a mistake|not for you|by accident)(?=,| |$)[, ]*/,
];
// "I didn't say read, I said meditate", "that was for the walk"
const NEVER_SAID=/^i (?:didn't|did not) (?:say|mean|want|ask for) (?:the |my )?(.+?),? (?:but |and )?(?=i (?:said|meant|wanted|asked)\b)/;
const WAS_FOR=/^(?:it|that|this)(?:'s| was| is) (?:meant |supposed to be )?for (?:the |my )?(?=\S)/;
// "Not a task, it's an appointment"
const NOT_KIND=/^(?:(?:it|that|this)(?:'s| is) )?not an? (?:task|habit|event|appointment|meeting)(?:,? (?:but|it's|it is|that's|make it|just))* (?=\S)/;
// After something was marked done by mistake.
const NOT_DONE=/^(?:(?:it|that|this)(?:'s| is)(?:n't| not)|(?:it|that|this) isn't|is(?:n't| not)|not) (?:done|finished|complete|completed)(?: yet)?(?=,| |$)[, ]*|^i (?:haven't|have not|didn't|did not)(?: actually| really| even)? \w+(?: (?:it|that|this|them|those|these|yet))*(?=,|$| (?:i|just|skip|move|mark)\b)[, ]*|^not yet(?=,|$)[, ]*/;
// After it was skipped or hidden: "actually I'll go".
const AFTER_ALL=/^(?:i'll|i will|i can|i'm|i am|we'll|we can) (?:go(?:ing)?|make it|do(?:ing)? (?:it|that|this))(?: (?:after all|now|today|anyway))*$/;
// A new item was added, but it is one that is saved already.
const SAVED=[/^(?:i|we)(?:'ve| have)? (?:already|got|have)(?: already| got| have)*(?: (?:that|it|this|one|a|the|them))+(?: one| already| on my list| on the list| in (?:here|there))*(?=,| |$)[, ]*/,
  /^(?:that's|it's|that is|it is) (?:already|the same|one i (?:already )?have)(?: (?:there|saved|one|thing|on (?:my|the) list|in (?:there|here)))*(?=,| |$)[, ]*/,
  /^(?:i (?:didn't|don't) (?:want|need)|don't (?:make|add|create)|(?:that's |it's )?not|no need for) (?:a |another )?(?:new|second|another)(?: (?:one|item|task|habit|event))?(?=,| |$)[, ]*/];
const THE_SAVED=/^(?:(move|change|use|update|edit|take|mark) )?(?:to )?the (?:one|old one|existing one|saved one|one that)(?: (?:that )?(?:i|we)(?:'ve| have)?(?: already)?(?: (?:have|got|had|saved|made))?(?: already)?| that's (?:already )?(?:there|saved))?(?= |,|$)[, ]*/;
const SAID=/^(?:i(?: was)? (?:just |only |actually |really )?(?:said|meant|mean|told you|saying|(?:was )?trying to say|talking about|thinking of|asking(?: about| for)?|asked(?: you)?(?: for| about)?)(?: to say)?(?: to)?|(?:i|we) (?:just |only |actually |really )?(?:want(?:ed)?|need(?:ed)?)(?: (?:you )?to)?)\b(?! you\b)[, ]*/;
const BELONGS=/^(?:it|that|this) (?:belongs|goes|should go) (?:in|under|to|at)(?: the)? /;
const SHOULD=/^(?:it|that|this|he|she|the (?:name|time|day|date|deadline|length|title|priority|place))(?:'s| is| was)? ?(?:should(?:'ve| have)? (?:be|been|say|read)|has to be|needs? to be|ought to be|(?:supposed|meant) to (?:be|say))\b[, ]*/;
const TAIL=/[, ]+(?:instead|actually|sorry|please|i (?:said|meant|mean)|that's (?:all|it|what i (?:said|meant))|thanks|rather|though|(?:is|would be|sounds|works) better)$/;

// Two words that could be the same one: "stretching" and "Stretch".
const akin=(a,b)=>a===b || stem(a)===stem(b) || Math.min(a.length,b.length)>3 && a.slice(0,5)===b.slice(0,5);
const within=(words,known)=>words.length>0 && words.every(word=>known.some(other=>akin(word,other)));

// {strong, take, saved, done, what, not, rest}, or null when nothing in the
// sentence says that the last thing was wrong. `rest` is what is wanted instead,
// `not` what was not meant. `last` is the last turn: {text, say, name, field, answer}.
export function readReaction(text,last){
  let s=text.toLowerCase().replace(/[“”".!?]+/g,' ').replace(/\s+/g,' ').trim();
  // "Hold on 5 minutes" is said to somebody else.
  if(whole(s,`(?:wait|hold on|hang on|give me|just)(?: a| for)*(?: (?:${MANY}))? (?:minutes?|mins?|moments?|seconds?|secs?)`))return null;
  const out={strong:false}, known=plainWords(`${last.text || ''} ${last.name || ''} ${last.say || ''}`);
  // "4, I said 4"
  const twice=s.match(/^(?:no,? )?(.+?),? (?:no,? )?i (?:said|meant) (?:the |a )?(.+)$/);
  if(twice && (' '+twice[2]).endsWith(' '+twice[1].replace(/^(?:the|a) /,'')))s='i said '+twice[2];
  let hit=false;
  const cut=(re,run=()=>{})=>{const found=s.match(re);if(!found || !found[0])return false;s=s.slice(found[0].length).trim();hit=true;run(found);return true;};
  for(let turn=0;turn<8 && s;turn++){
    const sound=s.match(SOUND);
    if(sound && sound[0].length<s.length){s=s.slice(sound[0].length);continue;}
    if(cut(HARD,()=>{out.strong=true;out.no=true;}) || cut(SOFT))continue;
    if(cut(NEVER_SAID,found=>{out.strong=true;out.not=found[1];}) || last.words && cut(WAS_FOR,()=>{out.strong=out.other=true;}))continue;
    if(last.field==='add' && cut(NOT_KIND,()=>{out.strong=true;}))continue;
    if(TAKE.some(re=>cut(re,()=>{out.strong=out.take=true;})))continue;
    if(last.field==='done' && cut(NOT_DONE,()=>{out.strong=out.take=true;}))continue;
    if(/^(?:skip|snooze)$/.test(last.field) && cut(AFTER_ALL,()=>{out.strong=out.take=true;}))continue;
    if((last.field==='add' || last.saved) && (SAVED.some(re=>cut(re,()=>{out.strong=out.saved=true;})) || (hit || /\b(?:have|got|had|saved|existing|old|there)\b/.test(s)) && cut(THE_SAVED,found=>{out.strong=out.saved=true;out.move=/^(?:move|change|update)$/.test(found[1] || '');})))continue;
    const complaint=COMPLAINTS.find(([,re])=>re.test(s));
    if(complaint){cut(complaint[1],()=>{out.strong=true;out.what=complaint[0];});continue;}
    if(cut(ALL,()=>{out.strong=true;out.what ||= 'all';}) || (hit || !/^(?:i|we) (?:just |only |actually |really )?(?:want|need)\b/.test(s)) && cut(SAID,()=>{out.strong=true;out.said=true;}) || cut(SHOULD,()=>{out.strong=true;}) || ['topic','place','add'].includes(last.field) && cut(BELONGS,()=>{out.strong=true;}))continue;
    break;
  }
  for(let turn=0;turn<3;turn++){
    const tail=s.match(TAIL);
    if(!tail)break;
    if(/i (?:said|mean|meant)/.test(tail[0]))out.strong=true;
    hit=true;s=s.slice(0,tail.index).trim();
  }
  // "The doc as in document", "Jane with an A": only said about a name.
  if(last.field==='add' && /\S (?:as in \w+|with (?:an? |the )?(?:letter )?\w|spelled .+)$/.test(s))hit=out.strong=true;
  // "Flowers, not flour", "the walk and not the gym"
  const not=s.match(/^(.+?),? (?:and |but )?not (?:(?:the|a|an|on|at|in|in the|to|for) )?(.+)$/), turned=s.match(/^not (?:(?:the|a|an|on|at|in|to|for|my) )?(.+)$/);
  if(turned && !NOT_DONE.test(s)){
    // "Not the gym the walk": what was said before ends where the new words begin.
    const words=turned[1].split(' ');
    let end=0;
    for(let i=1;i<=words.length;i++)if(within(plainWords(words.slice(0,i).join(' ')),known))end=i;
    if(end || /^(?:today|tomorrow|tonight)$/.test(turned[1])){
      end ||= words.length;
      out.not=words.slice(0,end).join(' ').replace(/,$/,'');
      s=words.slice(end).join(' ').replace(/^(?:but|it's|it is|it should be|,|the one is) /,'');
      hit=out.strong=true;
    }
  }else if(not && !/\b(?:yet|done|now)$/.test(not[2]) && (within(plainWords(not[2]),known) || out.strong || /^(?:at|in|under) /.test(s) || whole(not[2],`${DAY}|this (?:one|week|coming one)|${whole(not[1],MANY) ? MANY+'|' : ''}(?:the |in the )?${PART}|every \\w+|daily|weekly|monthly|(?:once|twice|${MANY} times) a \\w+|${CLOCK_ANY}|${LENGTH}`))){out.not=not[2];s=not[1];hit=out.strong=true;}
  if(!hit)return null;
  out.rest=s.replace(/^(?:to )?(?:know|ask(?: you)?|find out|see|check|hear) (?=(?:what|when|where|how|who|which|if|whether)\b)/,'').replace(/^(?:,|and|but|then|so|just|please|it's|it was|that was|this is|that's|make it just)(?= )[, ]*/,'').replace(/^miss(?:ing)? /,'skip ').replace(/ please$/,'').replace(/,$/,'').trim();
  return out;
}

// ------------------------------------------------- what kind of change it was

// From the words of a change, before anything is saved.
export function fieldOf(words){
  const s=words.toLowerCase();
  return /^(?:mark|log|tick|check|cross|complete|finish)\b(?!.*\bpriority\b)/.test(s) ? 'done' : /^(?:leave it out|skip)/.test(s) ? 'skip' : /^(?:snooze|hide|pause)/.test(s) ? 'snooze' : /^(?:delete|remove it$|erase|trash|cancel it)/.test(s) ? 'delete'
    : /^(?:rename|call it|name it)/.test(s) ? 'name' : /^remind|\breminder\b/.test(s) ? 'remind' : /\btopic|\btag\b/.test(s) ? 'topic' : /^put it at |\bplace\b/.test(s) ? 'place' : /\b(?:priority|urgent|important|critical)\b/.test(s) ? 'priority'
    : /\b(?:every|daily|weekly|monthly|once|twice|times)\b/.test(s) ? 'often' : new RegExp(`\\b${LENGTH}\\b`).test(s) && !/\b(?:later|earlier|back|forward|sooner|before|after|in)\b/.test(s) ? 'length' : 'when';
}
// From what was really saved: the item before and after.
export function changedField({old,item}={},words=''){
  if(!item)return fieldOf(words);
  if(!old)return 'add';
  const differs=(...keys)=>keys.some(key=>JSON.stringify(old[key] ?? null)!==JSON.stringify(item[key] ?? null));
  const real=h=>(h.logs || []).filter(log=>typeof log!=='object' || log.type!=='plan' && !(typeof isPlanLog==='function' && isPlanLog(log))).length;
  return real(old)!==real(item) ? 'done' : differs('snoozedUntil','snoozedDates') ? (/^(?:leave it out|skip)/i.test(words) ? 'skip' : 'snooze') : differs('logs') ? 'plan' : differs('name') ? 'name'
    : differs('dueDate','eventTime','appointment') ? 'when' : differs('durationMinutes') ? 'length' : differs('priority') ? 'priority' : differs('target') ? 'often' : differs('topics') ? 'topic' : differs('locationIds') ? 'place' : words==='remind' ? words : 'other';
}

const RANKS={urgent:'urgent',critical:'urgent',highest:'urgent',top:'urgent',high:'high priority',important:'high priority',medium:'normal priority',normal:'normal priority',low:'low priority',lower:'low priority',lowest:'low priority'};
const HOURS=['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const digits=s=>s.replace(new RegExp(`\\b(${HOURS.slice(1).join('|')})(?: (thirty|fifteen|forty[- ]five))? (?=[ap]m\\b)`,'g'),(all,hour,rest)=>HOURS.indexOf(hour)+(rest ? ':'+(/^th/.test(rest) ? 30 : /^fi/.test(rest) ? 15 : 45) : '')+' ');
const clockIn=say=>[...String(say || '').matchAll(/\b(\d{1,2})(?::(\d\d))? ([AP])M\b|\b(noon|midnight)\b/g)].at(-1);
// A bare value means the same kind of thing as the change before it: "no, 3" is
// three hours after "make it 2 hours", and 3 o'clock after "move it to 2".
// `choices` when it could be two things.
export function valueFor(field,rest,last){
  const s=rest.toLowerCase().replace(/^(?:(?:just|only|maybe|about|around|more like|like|back to|go back to|to|make (?:it|that)|set (?:it|that) to|for|it's) )+/,'').replace(/ (?:is (?:plenty|enough|fine)|total|long)$/,''), before=last.words.toLowerCase(), number=whole(s,`(${MANY})`);
  if(field==='length'){
    if(number){const hours=/\bhours?\b/.test(before) && !/\bminutes?\b/.test(before) && !(Number(s)>12);return {words:`make it ${s} ${hours ? 'hours' : 'minutes'}`};}
    return whole(s,LENGTH) ? {words:'make it '+s} : null;
  }
  if(field==='often'){
    const times=whole(s,`(?:(once|twice)|(${MANY})(?: times)?)`), unit=before.match(/\b(day|week|month)\b/)?.[1] || (/\bweekly\b/.test(before) ? 'week' : /\bmonthly\b/.test(before) ? 'month' : null), count=times && (times[1] || times[2]+' times');
    if(count)return unit && !/\bevery day\b/.test(before) ? {words:`make it ${count} a ${unit}`} : {choices:['day','week'].map(unit=>({label:`${count[0].toUpperCase()+count.slice(1)} a ${unit}`,words:`make it ${count} a ${unit}`}))};
    return /^other (?:day|week)$/.test(s) ? {words:'make it every '+s} : whole(s,`every (?:other |\\w+ )?\\w+|daily|weekly|monthly|(?:once|twice|${MANY} times|\\w+ days) (?:a|per) (?:day|week|month)`) ? {words:'make it '+s} : null;
  }
  if(field==='priority')return RANKS[s.replace(/ priority$/,'')] ? {words:'make it '+RANKS[s.replace(/ priority$/,'')]} : /^not (?:that|so|as) (?:high|important|urgent)$/.test(rest) ? {words:'make it normal priority'} : null;
  if(field==='snooze')return whole(s,`${LENGTH}|(?:${MANY}) (?:days?|weeks?|months?)`) ? {words:'snooze it for '+s} : whole(s,`(?:until |till |til )?(?:${DAY}(?: ${PART}| at ${CLOCK_ANY})?|at ${CLOCK_ANY}|(?:this |the )?(?:evening|afternoon)|next (?:week|month))`) ? {words:'snooze it until '+s.replace(/^(?:until|till|til) /,'')} : null;
  if(field==='skip' || field==='delete' && !/ (?:on |this |next )?\w*(?:day|tomorrow)$/.test(before))return whole(s,`(?:on |for )?${DAY}(?:'s)?(?: one)?|this (?:time|week|one)`) ? {words:'leave it out '+(/^this/.test(s) && !/day/.test(s) ? 'this week' : s.replace(/'s| one$/g,'').replace(/^for /,''))} : null;
  if(field==='remind'){
    // "In the morning" after "remind me at eight pm"
    const half=s.match(/^(?:in the )?(am|pm|morning|afternoon|evening)$/), old=half && before.match(/\bat (\d{1,2}(?::\d\d)?|[a-z]+)(?: [ap]m)?\b/);
    if(old)return {words:`remind me at ${old[1]} ${/^(?:am|morning)$/.test(half[1]) ? 'am' : 'pm'}`};
    // "Half past eight" after "remind me at eight in the morning", "7 30"
    const clock=s.replace(/^(\d{1,2}) ([0-5]\d)$/,'$1:$2'), side=before.match(/\b(am|pm|morning|afternoon|evening|tonight|night)\b/)?.[1];
    if(side && !/\b(?:[ap]m|noon|midnight)\b/.test(s) && whole(clock,`(?:at )?${CLOCK_ANY}`))return {words:`remind me at ${clock.replace(/^at /,'')} ${/^(?:am|morning)$/.test(side) ? 'am' : 'pm'}`};
    if(clock!==s)return {words:'remind me at '+clock};
  }
  if(field==='remind')return number ? {words:`remind me ${s} ${/\bhours?\b/.test(before) ? 'hours' : 'minutes'} before`} : whole(s,`${LENGTH}|(?:${MANY}) (?:days?|weeks?)|the (?:day|night)`) ? {words:`remind me ${s} before`} : isReminderTime(s) ? {words:'remind me '+s} : null;
  // "7" after "plan it tomorrow at 6"
  const on=(field==='plan' || field==='when' && /^Plan(?:ned)? /.test(last.say)) && !/^(?:in |the )/.test(s) && (number && Number(s)!==0 || whole(s,CLOCK_ANY)) && before.match(new RegExp(`\\b${DAY}\\b`))?.[0];
  if(on){
    // The half of the day that is closest to the time before.
    const at=Number(s.match(/^(?:at )?(\d{1,2})(?::\d\d)?$/)?.[1]) || null, was=clockIn(last.say), old=was?.[1] ? Number(was[1])%12+(was[3]==='P' ? 12 : 0) : null;
    const half=at && at<13 && old!=null ? Math.abs(at%12+12-old)<=Math.abs(at%12-old) ? ' pm' : ' am' : '';
    return {words:`plan it ${on} at ${s.replace(/^at /,'')}${half}`};
  }
  if(field==='plan')return whole(s,`(?:on )?${DAY}(?: ${PART}| at ${CLOCK_ANY})?|(?:this |the )?(?:morning|afternoon|evening)|tonight`) ? {words:'move it to '+s.replace(/^on /,'')} : null;
  if(field==='done' && /^(?:today|now|just now)$/.test(s) && /\b(?:yesterday|last|ago|\w+day)\b/.test(before) && !/\btoday\b/.test(before))return {words:'mark it done'};
  if(field==='done')return whole(s,`(?:on )?(?:yesterday|last night|(?:last |on )?\\w+day)`) && s!=='today' ? {words:'mark it done '+s} : null;
  if(field==='when'){
    // "No, half an hour" after "push it back an hour": that far from where it was.
    const size=`(?:${LENGTH}|(?:${MANY}) (?:days?|weeks?))`, far=new RegExp(`\\b${size}(?=$| (?:later|earlier|back|forward|sooner|on |for |to(?:day|morrow)|\\w+day))`);
    if(whole(s,size) && /^(?:push|move|shift|delay|postpone|bring)\b/.test(before) && far.test(before) && !/\bin /.test(before))return {words:before.replace(far,s),again:true};
    // "In the morning", "PM", "six that night": the other half of the day.
    const half=s.match(/^(?:(?:at )?(?!in |the |that )(.+?) )?(?:in the |at |that |the )*(am|pm|a\.?m\.?|p\.?m\.?|morning|afternoon|evening|night)$/), old=half && (clockIn(last.say) || clockIn(digits(before).toUpperCase())), late=half && /^(?:p|afternoon|evening|night)/.test(half[2]);
    if(half && half[1] && whole(half[1],MANY))return {words:`move it to ${half[1]} ${late ? 'pm' : 'am'}`};
    // "Move it to next Friday", "no, this week"
    const week=/^this (?:week|one)$/.test(s) && before.match(/\bnext (\w+day)\b/);
    if(week)return {words:(/\bdue\b/.test(before) ? 'make it due this ' : 'move it to this ')+week[1]};
    // Nobody means 4 in the morning.
    if(half && !half[1] && old && old[1] && (old[3]==='P')!==late && (late || /^[ap]/.test(half[2]) && half[2]!=='afternoon' || Number(old[1])%12>4))return {words:`move it to ${old[1]}${old[2] ? ':'+old[2] : ''} ${late ? 'pm' : 'am'}`};
    const day_=last.say?.match(/\b(morning|afternoon|evening|tonight|night)\b/)?.[1], clock=whole(s,CLOCK_ANY);
    if(clock && day_ && !/\b(?:[ap]m|noon|midnight)\b/.test(s))return {words:`move it to ${s} ${day_==='morning' ? 'am' : 'pm'}`};
    if(clock && !number)return {words:'move it to '+s};
    return number && Number(s)!==0 && !/^(?:a|an|a few|a couple(?: of)?)$/.test(s) ? {words:'move it to '+s} : null;
  }
  return null;
}

// "Make that an event", "a habit, not a task"
export const kindOf=rest=>rest.toLowerCase().match(/^(?:(?:make|turn) (?:it|that) (?:into )?)?(?:just )?(?:an? )?(?:(one[- ]?off|one[- ]?time|single|normal|regular|daily|weekly|monthly|weekday|recurring|repeating) )?(event|task|habit|meeting|appointment|one[- ]?off)(?:,? (?:instead|not .+)|, (?:it's|it has|because|since|not) .+)?$/)?.slice(1);

// --------------------------------------------- the same again for something else

const AGAIN=/^(?:(?:oh|ok|okay|yeah|yes|great|good|now|then)[, ]+)*(?:(and|also|plus)[, ]+(?:also |then |now )?)?(?:please )?(?:(?:do|put|set|make|mark|move|have|hide|skip|push|add) )?((?:the )?same(?: \w+)?(?: \w+)? (?:for|with|to|on) )?(.+?)(?: (?:goes|should go|can go|belongs|is))?( (?:there|(?:till|until|by|to) then|then|the same(?: way| day| time)?|that day))?( (?:too|as well|also))?$/;
// "And the walk", "same for the rent", "put expenses there too" -> the name.
export function sameFor(text){
  const hit=text.toLowerCase().replace(/[.!?]+$/,'').match(AGAIN);
  return hit && (hit[1] || hit[2] || hit[4] || hit[5]) ? {name:hit[3].replace(/^(?:for|with|to|on) /,''),sure:Boolean(hit[2] || hit[4] || hit[5])} : null;
}
// "What about the rent", "and lunch with Omar" after a question.
export const askedToo=text=>text.toLowerCase().match(/^(?:(?:and|or|ok|okay|so|then|now|also)[, ]+)*(?:(?:what|how) about |and |or )(?:the |my |for |with )?(.+?)[?.!]*$/)?.[1] || null;

// ------------------------------------------- a remark about the item in use

const ONE='(?:it|that|this|them|those|these|everything|that one|this one|all of it|the whole thing)', NOW='(?: (?:any ?more|now))?';
const BE="(?:(?:it|that|this|that one|this one)(?:'s|'s been| is| was| got| has been)|(?:those|these|they)(?: are|'re| were| got| have been|'ve been))";
const DONE_=[`(?:i |we |i've |we've |i have )?(?:already |just |finally )*(?:knocked ${ONE} out|(?:handed|turned|sent) ${ONE} (?:in|off)|(?:wrapped|picked) ${ONE} up|(?:took|brought|gave|sent) ${ONE} back|dropped ${ONE} off|got ${ONE} (?:over with|out of the way|sorted)|took care of ${ONE}|dealt with ${ONE}|(?:went|was there|got back from it)(?: already)?)`,
  `${BE} (?:already |all |just |finally )*(?:wrapped up|handed in|turned in|sent(?: off| in)?|dealt with|behind me|off my plate|over with|out of the way|handled|submitted|returned|picked up|dropped off|paid(?: for)?)`];
const CALLED_OFF=`(?:they|he|she|someone|(\\w+)) (?:called (?:it|that) off|(?:just )?cancell?ed(?: (?:it|on (?:me|us)))?|bailed(?: on (?:me|us))?|backed out|(?:can't|cannot|couldn't) (?:make it|come))|(?:it|that)(?:'s| is| was| got|'s been| has been) (?:off|called off|cancell?ed|not happening)${NOW}|(?:it|that) fell through`;
const TIRED="(?:i'm |i am )?(?:just |really |way |feeling )*(?:too (?:tired|busy|sick|sore)(?: for (?:it|that|this))?|not up for (?:it|that|this))(?: today| tonight)?|i'll pass(?: on (?:it|that|this))?(?: this time| today| tonight)?|(?:i'm |i am )?skipping (?:it|that|this one)(?: (?:today|tonight|this time|not doing it))*|(?:i have |i've got |there's )?no time(?: for (?:it|that|this))?(?: today| tonight)?|leave (?:it|that) for (?:today|tonight)|give (?:it|that) a (?:rest|miss)(?: today| tonight)?|not this time";
const LATER_=`(?:get|take|keep) (?:it|that|this) off my (?:list|plate) for (?:now|a while|a bit)|not (?:right )?now|(?:remind|ask) me(?: about (?:it|that))? (?:again )?(?:some other time|another time)|i (?:don't want to|can't) (?:think about|deal with|look at) (?:it|that|this)(?: right)? now`;
// "Handed it in", "they called it off", "I'm too tired": nobody says "mark it
// done" or "skip it", but there is one thing they can mean. Null for the rest.
export function readRemark(text,{kind,name}){
  const s=text.toLowerCase().replace(/[.!,]+/g,' ').replace(/\s+/g,' ').trim().replace(/^(?:(?:oh|well|yeah|yes|and|but|so|actually|sorry|no|okay|ok) )+/,''), is=pattern=>whole(s,pattern);
  const past_=s.match(/^(.+?)(?: (yesterday|last night|this morning|earlier today|earlier|already|today|just now))?$/), when=/^(?:yesterday|last night)$/.test(past_?.[2] || '') ? ' yesterday' : '';
  const talked=/^(?:call|talk|speak|text|email|ask|tell|message|phone|ring|write)\b/i.test(name) && whole(past_[1],"(?:i |i've |we )?(?:already |just |finally )*(?:spoke (?:to|with)|talked (?:to|with)|called|texted|emailed|asked|told|messaged|phoned|rang) (?:him|her|them)(?: back)?");
  if(talked || DONE_.some(pattern=>whole(past_[1],pattern)) || kind==='task' && whole(past_[1],`${BE} (?:already )?in`))return 'mark it done'+when;
  const off=is(CALLED_OFF);
  if(off && (!off[1] || kind==='event' && new RegExp(`\\b${off[1]}\\b`,'i').test(name)))return kind==='event' ? 'cancel it' : kind==='habit' ? 'leave it out' : /^(?:it|that)/.test(s) ? 'delete it' : null;
  if(is(`(?:i |we )?(?:don't|do not|no longer|won't) (?:need|need to do|have to do|want to do|do|have) ${ONE} any ?more|(?:i |we )no longer (?:need|do|have to do) ${ONE}|(?:it|that|this)(?:'s| is) (?:no longer|not) (?:needed|necessary)(?: any ?more)?`))return 'delete it';
  if(is(TIRED))return 'leave it out';
  if(is(LATER_))return 'hide it';
  if(kind!=='habit' && is(`i (?:won't|can't|don't think i(?:'ll| will| can)|probably won't|might not) (?:be able to )?(?:get to|finish|do|make|manage) (?:it|that|this)(?: (?:in time|by then|(?:by |on )?${DAY}))?`))return 'move it';
  const often=is(`i (?:(?:want|need|have|try|like) to |should |usually )?do (?:it|that|this) (?:about |like )?(every (?:day|week|month|other day|other week|(?:sun|mon|tues|wednes|thurs|fri|satur)day|morning|evening|night)|(?:once|twice|${MANY} times) (?:a|per) (?:day|week|month)|daily|weekly|monthly)`);
  if(often && kind!=='event')return 'make it '+often[1];
  const habit=is(`(?:it|that|this)(?:'s| is)(?: just| really| actually)? an? (?:(daily|weekly|monthly) )?habit`);
  if(habit && kind==='task')return `make it a ${habit[1] ? habit[1]+' ' : ''}habit`;
  if(is("(?:the )?(?:highest|top|max(?:imum)?)(?: priority)?(?: (?:you(?:'ve)?(?: got| have)?|there is|possible))?"))return 'make it urgent';
  const size=is("i(?:'d like| want| need| would like) (?:it|this|that) (?:to be )?(?:a (?:bit|little) )?(shorter|longer|earlier|later)");
  if(size)return 'make it '+size[1];
  return is('it takes (?:me )?(?:longer|more time)(?: than that)?') ? 'i need more time for it' : null;
}

// ---------------------------------------------------------- a name heard wrong

const distance=(a,b)=>{let row=[...Array(b.length+1).keys()];for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+(a[i-1]===b[j-1] ? 0 : 1));row=next;}return row[b.length];};
const close=(a,b)=>{a=a.toLowerCase();b=b.toLowerCase();return a===b || distance(a,b)<=Math.max(1,Math.floor(Math.max(a.length,b.length)/2)) && (a[0]===b[0] || distance(a,b)<=2);};
// "Send the duck" and "the doc as in document" -> "Send the doc". Null when the
// new words have nothing to do with the old name.
export function mendName(name,said,not=''){
  const fresh=said.replace(/^(?:call it|name it|rename it to|it's called|called|named|spelled) /i,'').replace(/ (?:as in .+|with (?:an? |the )?(?:letter )?\w(?: .*)?|like the .+)$/i,'').replace(/^(?:it's|it is|that's) /i,'').trim();
  const old=name.split(' '), next=fresh.split(' '), bare=next.filter(word=>!/^(?:the|a|an|my)$/i.test(word));
  // A number or a length is never part of the name.
  if(!fresh || !bare.length || fresh.toLowerCase()===name.toLowerCase() || /\b(?:it|that|this|them)$/i.test(fresh) || whole(fresh,`${MANY}|${CLOCK_ANY}|${LENGTH}|${DAY}`))return null;
  const wrong=not && old.findIndex((word,i)=>not.split(' ').every((part,n)=>old[i+n] && akin(part.toLowerCase(),old[i+n].toLowerCase())));
  // The whole name again, with the same beginning.
  if(next.length>1 && close(next[0],old[0]) && next.length>=old.length-1)return fresh;
  if(wrong>=0 && wrong!=='')return [...old.slice(0,wrong),...(/^(?:the|a|an)$/i.test(old[wrong-1] || '') ? bare : next),...old.slice(wrong+not.split(' ').length)].join(' ');
  if(next.length>1 && next.length>=old.length && old.some(word=>word.length>2 && next.some(other=>close(word,other))))return fresh;
  // One or two words: in place of those that sound like them.
  if(bare.length<3){
    const at=old.map((word,i)=>({i,far:distance(word.toLowerCase(),bare.at(-1).toLowerCase())/Math.max(word.length,bare.at(-1).length)})).filter(({i})=>old[i].length>2 && close(old[i],bare.at(-1))).sort((a,b)=>a.far-b.far)[0]?.i;
    if(at!=null){const from=bare.length>1 && at && close(old[at-1],bare[0]) ? at-1 : at;return [...old.slice(0,from),...(from===at ? bare.slice(-1) : bare),...old.slice(at+1)].join(' ');}
    // "Envelopes" after "Buy stamps"
    if(old.length===2)return old[0]+' '+bare.join(' ');
  }
  return null;
}

// "What did you do", "did that work", "are you sure"
export const REPORT=/^(?:(?:so |and |wait )*(?:did (?:you (?:do|get|save|change|add|make|hear) (?:it|that|this)|(?:that|it) (?:work|save|go through)|you get that)|what did you (?:just )?(?:do|change|add|move|delete|mark)|what (?:just )?(?:happened|changed)|is (?:that|it) saved|are you sure|did you|is that (?:saved|set|in there)|what was (?:that|changed)))$/;
export const REDO=/^(?:redo(?: (?:it|that))?|undo the undo|(?:actually |no )*(?:do it (?:again|anyway|after all)|keep (?:it|that)|put it back|it was right|that was right|bring it back))$/;

// ------------------------------------------ only the day or the time once more

const WHICH=/^(?:That time has already passed\. Choose a later one|Say it again with one day and one time|Choose today or a day in the next six days|Which day next month)[.?]/;
// "5 pm" after "move it to today at 8 am" and "that time has already passed" is the
// same sentence with that time. Null when `say` asked for something else.
export function sameWith(before,say,text){
  if(!WHICH.test(say))return null;
  const s=text.toLowerCase().replace(/[.!?]+$/,'').replace(/^(?:(?:okay|ok|oh|no|then|just|only|make it|let's (?:do|say)|how about|what about|on|at|for|to) )+/,''), date=/^Which/.test(say) && s.match(/^(?:the )?([12]?\d|3[01])(?:st|nd|rd|th)?$/)?.[1];
  if(date){
    const now=new Date(), month=new Date(now.getFullYear(),now.getMonth()+1,1).toLocaleDateString('en-US',{month:'long'});
    return /\bnext month\b/i.test(before) ? before.replace(/\bnext month\b/i,month+' '+date) : null;
  }
  const hit=whole(s,`(?:(${DAY})(?:,? (?:at )?(${CLOCK_ANY}))?|(${CLOCK_ANY})(?: (?:on )?(${DAY}))?)(?: instead| then)?`), day=hit && (hit[1] || hit[4]), clock=hit && (hit[2] || hit[3]);
  if(!hit)return null;
  const put=(text,from,to)=>{const re=new RegExp(`\\b${from}(?= |$)`,'i');return re.test(text) ? text.replace(re,to) : text+' '+to;};
  // "Friday or Saturday" was one too many.
  let out=before.replace(/[.!?]+$/,'').replace(new RegExp(`\\b(${DAY}|at ${CLOCK_ANY}|${CLOCK_SURE}),? (?:or|and) (?:(?:on|at|maybe) )*(?:${DAY}|${CLOCK_ANY})(?= |$)`,'i'),'$1');
  if(clock)out=put(out,`(?:at ${CLOCK_ANY}|${CLOCK_SURE})`,'at '+clock);
  if(day)out=put(out,`(?:yesterday|${DAY})`,day);
  return out;
}
