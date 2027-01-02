// What people say around a request without changing it: "can you please", "uh",
// "thanks", a reason ("my knee hurts"), or a correction of themselves ("at two,
// no wait, two thirty"). Taking these out first keeps every reader simple.
import {phrases, tidy} from './words.js';

const {DAY,PART,CLOCK_ANY,CLOCK_SURE,MANY,MONTH}=phrases;
const COMMAND='add|put|throw|stick|pencil|write|note|jot|create|make|set|start|schedule|book|block|plan|remind|move|push|pull|slide|shift|bump|bring|switch|swap|turn|change|update|adjust|fix|edit|rename|call|reschedule|postpone|delay|extend|shorten|lengthen|cut|reduce|increase|decrease|raise|lower|mark|tick|check|cross|log|record|skip|cancel|delete|remove|drop|scrap|get rid|take|clear|hide|snooze|pause|stop|resume|pin|unpin|tag|file|label|give|let|undo|open|show|tell|read|list|find|search|run|walk|pull up|bring up|look|switch to|go';
// These are never errands of their own, so "I need to push the report" means it.
const EDITS='add|create|move|push|slide|shift|bump|reschedule|postpone|rename|mark|snooze|skip|hide|extend|shorten|undo|delete';
const SOUND=/^(?:(?:yo|u+h+|u+m+|er+m*|h+m+|oh|ah|aw|well|alright|all right|listen|look(?! (?:at|for|up|into|over|after|through|around)\b)|gosh|oops|whoops)[, ]+)+(?=\S)/i;
const ASKING=new RegExp(`^(?:(?:can|could|would|will) (?:you|we) (?:(?:please|just|maybe|possibly|also|help me) )*|(?:would|do) you mind |i(?:'d| would) like you to (?:please )?|i (?:just )?(?:want|need) you to (?:please )?|go ahead and |please (?:just |can you |could you )?|just |i(?:'d like| would like| (?:just )?want| (?:just )?need) to (?=(?:${EDITS})\\b))(?=(?:${COMMAND})\\b)`,'i');
// "I think I need to push the report": said aloud, and meant.
const THINK=new RegExp(`^(?:i think |i guess |i suppose )(?:i(?:'ll| will| should|'d better| need to| have to| want to)|we (?:should|need to|have to)|let's) (?=(?:${EDITS})\\b)`,'i');
const THANKS=/(?:,? (?:please|thanks|thank you|thank goodness|for me|will you|would you|could you|can you|if you (?:can|could|don't mind|would|please)|if (?:that's |it's )?(?:possible|okay|ok)|or not|real quick|really quick|or something|or whatever|by the way|so much|a lot))+$/i;
// "… can you update that": the request was already said.
const SO_DO=/(?:,? (?:so |and )*(?:can|could|would) you (?:please )?(?:do|update|change|fix|move|set|make|put) (?:that|it|this)(?: (?:in|down|up|for me|please))*|(?<=^(?:i|i've|i have|we|we've) .{5,}),? (?:so )?you can (?:cross|check|tick|mark|take) (?:that|it|this) (?:one )?(?:off|done)(?: (?:my|the) list)?)$/i;
// "… add that to my list": what came before is the new item.
const SO_ADD=/^(.{6,}?),? (?:(?:so|and|then) )*(?:(?:can|could|would) you (?:please )?(?:add|put)(?: (?:that|it|this|them))?|(?:please )?(?:add|put) (?:that|it|this|them))(?: (?:in|down))?(?: (?:to|on|in) (?:my |the )?(?:(?:to-? ?do|shopping|task) )?(?:list|calendar|schedule|agenda|plan|tasks|things)| as (?:a |an )?(?:new )?(task|habit|event|reminder))?$/i;
const BEFORE=new RegExp(`^(?:it's|it is|i'm|i am|i've|i have|i feel|i don't feel|i got|my|the|there's|there is) [^,]{3,40}?,? (?:so )?(?:can|could|would) you (?:please )?((?:${EDITS}|remind|cancel|mark) .+)$`,'i');
const SELF=/^(?:(?:i think|i guess|remember|so|well|because) )*(?:(?:i|we)(?:'ve got to| gotta| have got to|'ll need to| (?:really |also |still )?(?:need|want|have|ought|got) to|'d like to| should| must)|need to|have to|(?:i|we)(?:'ve got| have got| have| got) (?:an?|my|our|another)) /i;
const GIVE_UP=/(?:^|,? )(?:(?:actually|no|oh|wait) )*(?:never ?mind|forget (?:it|that|about it)|scratch that|cancel that|ignore that)$/i;

// "Two no wait two thirty", "monday I mean tuesday": the second one counts.
const OOPS='(?:,? (?:oh |uh |um )?(?:no|nope|wait|actually|sorry|i mean|i meant|or rather|rather|make that|make it|scratch that|hold on|oops))+,? ';
const LEADS='(?:at |on |by |to |for |until |till |from )?';
const kinds=[`${DAY}(?: ${PART})?`,`(?:${CLOCK_SURE}|${CLOCK_ANY})`,`(?:${MANY}|half an?) (?:minutes?|hours?)`,`(?:once|twice|\\w+ times) (?:a|per) (?:day|week|month)`];
const FIXES=kinds.map(kind=>new RegExp(`\\b(${LEADS})${kind}${OOPS}(${LEADS})(${kind})(?= |$)`,'i'));
function corrected(text){
  let out=text;
  for(const fix of FIXES)out=out.replace(fix,(all,lead,again,value)=>(lead || again)+value);
  return out;
}

// A day that has been. Every reader knows "yesterday", "on Monday" and "9 days
// ago", so the other ways to say when something was done become one of those.
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const COUNT=['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen'];
const BEEN=`(?:yesterday|last night|\\d+ days ago|(?:on |last |on last )?(?:${WEEK.join('|')}))`;
const REPORTS=/^(?:(?:i|we)(?:'ve| have)? (?!need\b|want\b|have\b|had to\b|will\b|would\b|should\b|must\b|can\b|could\b|plan\b|(?:an?|the|my|some|no|to|got)\b)|(?:it|that|this) was |(?:the )?last |(?:did|done|finished|completed) |(?:mark|log|record) )/i;
export function pastDay(text,now=Date.now()){
  const ago=days=>days===1 ? 'yesterday' : days+' days ago';
  let out=text.replace(/\b(?:(?:a )?couple(?: of)? days ago|(?:the )?day before yesterday)$/i,'2 days ago').replace(/\b(?:an?|one) days? ago$/i,'yesterday').replace(/\b(?:an?|one) week ago(?: today)?$/i,'7 days ago')
    .replace(new RegExp(`\\b(${COUNT.slice(2).join('|')}) days ago$`,'i'),(all,count)=>COUNT.indexOf(count.toLowerCase())+' days ago').replace(/\b(?:2|two) weeks ago$/i,'14 days ago');
  const today=assistantDayBase(now), back=out.match(/ (\d+) days ago$/);
  // "What did I do 2 days ago" has an answer by weekday.
  if(back && back[1]>1 && back[1]<7 && /^(?:what|which|how|was|were|has|(?:did|have) (?:i|we|you)) /i.test(out))return out.slice(0,back.index)+' on '+WEEK[new Date(assistantAddCalendarDays(today,-back[1])).getDay()];
  if(!REPORTS.test(out))return out;
  out=out.replace(/ earlier(?: today)?$/i,' today')
    // Said on a Wednesday, last Wednesday is a week ago.
    .replace(new RegExp(` (?:on )?last ${WEEK[new Date(today).getDay()]}$`,'i'),' 7 days ago')
    .replace(new RegExp(` on (?:the )?(${MONTH} \\d{1,2})(?:st|nd|rd|th)?$`,'i'),(all,date)=>{
      const days=[0,1].map(years=>Math.round((today-new Date(`${date}, ${new Date(now).getFullYear()-years}`))/86400000)).find(days=>days>=0);
      return days>0 && days<100 ? ' '+ago(days) : all;
    });
  // "I last watered the plants 5 days ago", "last time I went was Monday".
  const last=out.match(new RegExp(`^(?:the )?last time(?: (?:i|we) (.+?))? was (${BEEN})$`,'i'));
  if(last)return `i ${last[1] || 'did it'} ${last[2].replace(/^(?=\w+day$)(?!yesterday)/i,'on ')}`;
  if(!new RegExp(` ${BEEN}$`,'i').test(out))return out;
  return out.replace(/^((?:i|we)(?:'ve| have)?|it was|that was) last (?=\w)/i,'$1 ').replace(/^last (?:done|did|did it|done it) (?=\S+(?: \S+){0,2}$)/i,'i did it ').replace(/^last (?=(?:went|did|took|had|ran|made|paid|\w+ed) )/i,'i ');
}

const CHECK=/^(?:(?:please )?(?:check|see|look|tell me|find out|let me know|show me)|do you know|i wonder|i'm wondering|i(?: want|'d like| need) to (?:know|see|check)) (?:if|whether) (.+?) (is|are|am|was|were|will|has|does|can|have|need|got)((?: .+)?)$/i;
// The request without its wrapping. `bare` keeps "can you" and "just", which
// matter when something is being asked.
export function plainly(text){
  // "The passport is done or not" asks.
  let out=corrected(tidy(text).replace(SOUND,'')).replace(/^(?!(?:is|are|was|were|am|do|does|did|have|has|had|can|could|should|will|would|what|when|where|which|who|how|why|if|whether) )(?:the |my )?(.+?) (is|are|was) (.+?),? or not(?: yet)?$/i,'$2 $1 $3');
  for(let turn=0;turn<3;turn++){
    const before=out;
    out=out.replace(SOUND,'').replace(THINK,'').replace(ASKING,'');
    if(out.split(' ').length>2)out=out.replace(THANKS,'').replace(SO_DO,'');
    if(out===before)break;
  }
  // "Check if the diner is open", "tell me whether it will rain"
  out=out.replace(CHECK,(all,who,verb,rest)=>/^(?:have|need|got)$/i.test(verb) ? 'do '+who+' '+verb+rest : verb+' '+who+rest);
  // "It's raining, can you move the walk to tomorrow"
  const then=out.match(BEFORE);
  if(then && !/\b(?:it|that|this|them|those|these)\b/i.test(then[1]))out=then[1];
  // "Shorten meditate to 5" means minutes, and "add 30 min run" is a run.
  out=out.replace(/^((?:shorten|lengthen|extend|cut|reduce|trim) .+? to \d+)$/i,'$1 minutes').replace(/^add (\d+)[ -]?(?:mins?|minutes?) (?!to\b|of\b|for\b|on\b|more\b|earlier\b|later\b|before\b|after\b)(?=[a-z])/i,'add a $1 minute ')
    .replace(/^tick (?!off\b|it\b|that\b|them\b|all\b)(?:the |my )?(?!.* (?:off|done)$)(.+)$/i,'mark $1 done').replace(/^give (?:the |my )?(.+?) a miss(?: today)?$/i,'skip $1 today').replace(/^i (?:can't|cannot|can not|won't|won't be able to) (?:go for|go to|go on|make it to|do|get to|manage|have) (?:the |my |a )?(.+?) (today|tonight)$/i,'skip $1 today');
  // "Add school run weekdays at 3", "add a run mondays"
  out=out.replace(/^((?:add|new|create|schedule|put) .+?) (?<!\b(?:on|every|each|only|and|or|for|all|to|from|until|during|,) )((?:(?:mon|tues|wednes|thurs|fri|satur|sun)days|weekdays|weekends)\b(?:(?:,| and|, and) (?:mon|tues|wednes|thurs|fri|satur|sun)days)*(?: (?:at|from|in) .+)?)$/i,'$1 on $2');
  const add=out.match(SO_ADD);
  if(add && !/^(?:add|create|remind|put (?:it|that|this))\b/i.test(add[1])){
    const what=add[1].replace(SELF,'');
    out='add '+(add[2] ? 'a '+add[2]+' to ' : '')+what;
  }
  out=pastDay(out);
  return out.replace(/\bi wanna\b/gi,'i want to').replace(/\bgonna\b/gi,'going to').replace(/^(?:i'm |i am )?gotta (?=\S)/i,'i need to ').replace(/^(?:need|have) to (?=\S)/i,'i need to ')
    .replace(/^i (?:want|need) to (?=start \S)/i,'')
    // "Put down that I have to call Ana", "make a note to cancel it"
    .replace(/^(?:note to self|put down|write down|note down|jot down|note|make (?:a |me a )?(?:note|reminder)(?: for me)?(?: (?:on|in) my (?:to-? ?do )?list)?)(?: that| to| of)?,? (?=\S)(?!of\b)(.+)$/i,(all,what)=>'add '+what.replace(SELF,''))
    .replace(/^(add (?:a (?:task|habit|event|reminder) (?:to )?)?|remind me to |i (?:need|have|want) to )(?:remember|not forget|make sure) (?:to|i) (?=\S)/i,'$1')
    .replace(/^(?:remember|and|also)(?: that)? (?=i (?:need|have|want) to )/i,'')
    .replace(/^(add )(?:(?:something|one|a thing|another thing),? )?(?:that )?(?:i|we)(?:'ve got to| gotta| (?:need|want|have) to| should) /i,'$1')
    .replace(/^(?:actually|okay|ok|so|yeah) (?=\S+ \S)/i,all=>/^(?:so|yeah)/i.test(all) && out.split(' ').length<4 ? all : '').trim() || text;
}
// "Add milk. Actually, never mind."
export const gaveUp=text=>text.split(' ').length>2 && GIVE_UP.test(tidy(text));

// "Skip the gym today my knee is bothering me": a reason after the request.
// Returns what comes before it, or null. Words that could change the request
// ("but", "unless", "until") are no reason.
const TOLD=/^(?:,? ?(?:because|cause|since|as|so|and) )?,? ?(?:(?:i|he|she|they|we|it|that|there|(?:my|the|our|his|her|their) [a-z]+)(?:'(?:m|s|re|ve|ll|d)| (?:am|is|are|was|were|have|has|had|do|does|did|don't|doesn't|didn't|can|can't|cannot|could|couldn't|will|won't|would|isn't|aren't|wasn't|need|needs|want|wants|feel|feels|forgot|sent|talked|buy|bought|pay|paid|go|come|came|have to|just|already|got|took|went|think|hate|love|hurts?)))\b/i;
const TURNS=/\b(?:but|unless|until|till|except|instead|only|don't (?:delete|remove|move|cancel|mark|skip)|not yet|(?:mark|move|push|cancel|delete|skip|change|set|make|add|put|remind)\b)/i;
const OPEN_END=/\b(?:that|if|what|when|where|why|how|who|which|say|says|tell|ask|know|think|to|the|my|a|do|did|does|is|are|was|have|can|could|should|will|after|before|until|because|and|so)$/i;
export function withoutReason(text){
  const words=tidy(text).split(' ');
  for(let at=2;at<=words.length-3;at++){
    const head=words.slice(0,at).join(' ').replace(/,$/,''), tail=words.slice(at).join(' ');
    if(!TOLD.test(tail) || TURNS.test(tail))continue;
    if(OPEN_END.test(head) && !/^(?:undo|delete|cancel|skip|remove|move) (?:that|it)$/i.test(head) || /\b(?:because|and|so)$/i.test(head))continue;
    return head;
  }
  return null;
}
