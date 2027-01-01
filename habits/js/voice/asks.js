// The same question in other words. Each row turns one everyday wording into the
// question Tings already answers, so there is one answer for all of them.
import {phrases, plainWords, tidy} from './words.js';
import {nearItems} from './near.js';

const {DAY,PART,MANY}=phrases;
const TIME=`(?:(?:on |for |this |in the )?(?:${DAY}|${PART}|week|weekend|tonight)(?:'s)?(?: ${PART})?)`;
const GAP='(?:window|break|gap|slot|opening|opportunity|block|stretch|chunk|pocket|time|moment)';
// Said around a question without changing it.
const AROUND=/(?: (?:again|exactly|anyway|by any chance|at the moment|as of now|do you know|remind me|for me|please|thanks|if you know))+$/i;
const BUSY="(?:i(?:'m| am|'ll be| will be)(?: going to be)? (?:busy|not free|unavailable|not available|booked|occupied|tied up)|(?:block|reserve)(?: off| out)?(?: (?:some |the |my )?time)?)";
const HOUR='((?:at )?(?:\\d{1,2}(?::\\d\\d)?(?: ?[ap]m)?|noon|midnight))', FROM=`(?:from |between )?${HOUR} (?:to|until|till|and|-) ${HOUR}`, EACH='(?:mon|tues|wednes|thurs|fri|satur|sun)days|weekdays|weekends|every ?day';
const ROWS=[
  [/^(when|where|what time|how long) (?:it|that|this) (is|was)$/,(all,ask,verb)=>`${ask} ${verb} it`],
  [/^how long (?:each|every) time$/,()=>'how long is it'],
  // "When I am free today", "what I finished today", "is the report finished or not"
  [/^(when|where|what time|how long|how much(?: free)? time|how many \w+|what) (i|we) (am|are|can|should|have to|need to) (.+)$/,(all,ask,who,verb,rest)=>/ to$/.test(verb) ? `${ask} do ${who} ${verb} ${rest}` : `${ask} ${verb} ${who} ${rest}`],
  [/^what (?:have )?i (?:have )?(?:finished|did|completed|done|got done)((?: .+)?)$/,(all,when)=>'what did i finish'+(when || ' today')],
  [/^(is|was) (.+?) (?:finish|complete|finished)(?: or not| yet| already)?$/,(all,verb,name)=>/^(?:it|that|this|everything|all)$/.test(name) ? null : `is ${name} done`],
  // "I'm busy tomorrow from 3 to 4" is an event, "on Fridays from 1 to 2" a busy time.
  [new RegExp(`^${BUSY}(?: on| for)? (${DAY}) ${FROM}$`),(all,day,a,b)=>`add an event called busy ${day} from ${a} to ${b}`],
  [new RegExp(`^${BUSY} ${FROM}(?: on)? (${DAY})$`),(all,a,b,day)=>`add an event called busy ${day} from ${a} to ${b}`],
  [new RegExp(`^${BUSY}(?: on| every)? (${EACH}) ${FROM}$`),(all,days,a,b)=>`i'm busy from ${a} to ${b} ${/day$/.test(days) ? 'every day' : 'on '+days}`],
  // Free time
  [new RegExp(`^(?:when(?:'s| is| will)|what(?:'s| is)) (?:the |my )?next (?:free |open |available )?${GAP}(?: today| be| i have)?$`),()=>'when is my next free time'],
  [new RegExp(`^(?:what(?:'s| is)|when(?:'s| is)|how long is|do i have) (?:the |my |a )?(?:longest|biggest|largest|best|big|long) (?:free |open |uninterrupted )?${GAP}(?: of)?(?: free| open| uninterrupted)?(?: time)?(?: (?:that )?(?:i've got|i have|i got|do i have))?(?: (${TIME}))?$`),(all,when)=>'when am i free '+(when || 'today')],
  [/^(.*)\b(?:open|spare|available|extra|unplanned|down) ?time\b(.*)$/,(all,a,b)=>a+'free time'+b],
  [new RegExp(`^(?:can|could) i (?:fit|squeeze) in (?:a |an )?((?:${MANY}|half)[ -](?:an? )?(?:minutes?|hours?))(?: \\w+){0,3}? ((?:before|after|between|at|by|on|this|today|tonight|tomorrow).*)$`),(all,length,when)=>'am i free for '+length.replace(/^half[ -](?:an? )?hour/,'half an hour').replace(/^((?!an? |one |half).+ )(minute|hour)$/,'$1$2s').replace(/^(?:one|an?) (?=minute|hour)/,'an ')+' '+when.replace(/^before (?:noon|lunch)$/,'this morning')],
  [/^(.*)\b(?:open|spare|available) (half hour|hour)\b(.*)$/,(all,a,size,b)=>a+'free '+size+b],
  // The day
  [new RegExp(`^(?:got|have i got|have we got|is there|you got|do we have) (?:anything|something|much)(?: on| planned| going on| else| happening)*(?: (${TIME}))$`),(all,when)=>'do i have anything '+when],
  [new RegExp(`^(?:can you )?(?:run|walk|take|talk|go) (?:me )?(?:through|over) (?:the |my )?(.+?)(?:'s)?(?: (?:schedule|agenda|plan|plans|day|calendar|list))?$`),(all,when)=>new RegExp(`^${TIME}$`).test(when) ? "what's on "+when : /^(?:day|schedule|agenda|plan|plans|calendar|list)$/.test(when) ? "what's on today" : null],
  [new RegExp(`^what(?:'s| is)? (?:do i (?:need|have) to|must i|should i|to) (?:get in|hand in|turn in|get done|finish|have done|submit|be done)(?: by)? (?:the end of )?(${DAY}|this week)$`),(all,when)=>"what's due "+when],
  [/^(?:what|which)(?: one| task| thing| item)?(?:'s| is| are)? (?:the |my )?(?:most overdue|latest|oldest|furthest behind|late|past due|behind)(?: one| task| thing| item)?(?: (?:right )?now)?$|^how many (?:things|items|ones)(?: are| do i have| that are)* (?:past due|late|overdue|behind)(?: (?:right )?now)?$|^(?:what|anything|is anything)(?:'s| is)? (?:past due|late|running late|behind)(?: (?:right )?now)?$/,()=>"what's overdue"],
  [/^how (?:many days|long)(?: ago)? (?:did i last|did i|has it been since i(?: last)?|is it since i(?: last)?) (.+?)(?: ago)?$/,(all,what)=>/\b(?:spend|sleep|take|work|need)\b/.test(what) || !/\b(?:ago|since|last)\b/.test(all) ? all : 'when did i last '+what],
  [/^what(?:'ve| have)? (?:have )?i (?:checked|ticked|crossed|knocked|marked) (?:off|done|out)(?: so far)?(?: (today|this week|yesterday))?$/,(all,when)=>'what did i do '+(when || 'today')],
  [/^(?:what(?:'s| is| are)|which (?:one|task|thing) is) (?:the |my )?(?:most important|top|main|biggest|highest)(?: priority| priorities| thing| things| task| tasks| item| items| one)*(?: (?:for |to do )?(?:today|right now|now))?$|^what are my priorities(?: today| for today)?$|^what(?:'s| is) important(?: today)?$/,()=>'show my high priority tasks'],
  [/^how (?:urgent|important) (?:is|are) (.+)$/,(all,name)=>"what's the priority of "+name],
  [/^(?:what|which)(?: one| task| thing| item)? should i (?:focus on|work on|tackle|start with|begin with|do first|prioriti[sz]e)(?: (?:first|now|next|right now))?$/,()=>'what should i do now'],
  [/^(?:is there |are there |do i have |have i got )?any(?:thing| items?| tasks?| things?)?(?: that(?:'s| is| are))? (urgent|important|critical|high priority)$/,(all,level)=>"what's "+level],
  // The sky, opening hours and the way
  [new RegExp(`^(?:how(?:'s| is)|what(?:'s| is)) (${TIME}) (?:looking|look|like|looking like)(?: like)?,? weather[ -]?wise$|^weather[ -]?wise,? how(?:'s| is) (${TIME})(?: looking)?$`),(all,a,b)=>"what's the weather "+(a || b)],
  [/^how (early|late) (?:does|do|is|will) (?:the |my )?(.+?) (?:open|close|stay open|be open)(?: until| till)?(?: (?:on |at )?(weekdays|weekends|the weekend|\w+days?|today|tonight|tomorrow))?$/,(all,which,place,when)=>/week/.test(when || '') ? 'what are the '+place+' hours' : `when does ${place} ${which==='early' ? 'open' : 'close'}${when ? ' '+when : ''}`],
  [/^when (?:does|do|is) (?:the |my )?(.+?) (?:open|close|closed)(?: on)? (?:weekdays|weekends|the weekend)$/,(all,place)=>'what are the '+place+' hours'],
  [/^(?:is|will|are) (.+?) (?:be )?open for (breakfast|lunch|dinner|supper|brunch)(?: (.+))?$/,(all,place,meal,when)=>`is ${place} open at ${({breakfast:'8 am',brunch:'11 am',lunch:'noon'})[meal] || '6 pm'} ${when || 'today'}`],
  [/^(?:what(?:'s| is)|how long is|how much is) (?:the )?(?:travel|drive|driving|walking|trip|commute)(?: time)? from (.+?) (?:back (?:to )?|to )(.+)$/,(all,a,b)=>`how long is it from ${a} to ${b}`],
  // The app itself
  [/^(?:what|which)(?: (?:kinds?|sorts?|types?) of)?(?: (?:things|stuff|questions|commands|requests))? (?:can|could|should|do|may) (?:i|you|we)(?: (?:ask|say|do|tell|use|help|understand|know|request|handle))+(?: (?:you|to you|here|with|me|me with|for me|to do|about))*$|^what(?:'re| are) you (?:able to do|capable of|for)$/,()=>'help'],
  [/^(?:make|turn|set|can you make) (?:the |my |this )?(?:text|writing|words|font|letters|print|type|everything)(?: size)? (?:up |down )?(?:(?:a )?(?:bit|little|lot|tad)|much|slightly|some|more|even)? ?(bigger|larger|smaller|tinier)(?: .{0,40})?$/,(all,size)=>'make the text '+(/big|larg/.test(size) ? 'bigger' : 'smaller')],
  [/^(?:go|take me|bring me|switch|get me|jump)(?: back)? (?:to )?(?:the |my )?(?:today|home|main)(?: (?:view|page|screen|list|tab))?$/,()=>'go home'],
  [/^(?:turn|switch) (?:the |my )?(dark|light|night) (?:mode|theme) (on|off)(?: .{0,40})?$/,(all,mode,on)=>`turn ${on} ${mode==='light' ? 'light' : 'dark'} mode`],
];
// Tried only when nothing else understood the sentence.
const LATER=[
  [new RegExp(`^(?:(?:do i|have i|is there|are there|have we|do we|did i)(?: have| got)? |got )?(?:any|some) (.+?)(?: (?:left|remaining|coming up|to do|still|outstanding|open|going on|for me))*(?: (?:for )?(today|tomorrow|this week|${DAY}))?$`),(all,what,when)=>`show my ${what.replace(/\b(?:stuff|things?)\b/,'items')}${when ? ' for '+when : ''}`],
  [/^(?:what|which) (.+?) (?:stuff|things|items|tasks)(?: (?:do i (?:still )?(?:have|need to do)|have i got|is|are|left|coming up|to do|still|remaining))*$/,(all,what)=>`show my ${what} items`],
  [/^(?:(?:do i have|have i got|is there) )?(?:anything|something) (?:for me )?(?:to do |to get |planned |that i can do |i can do |waiting )?(?:at|in|from) (?:the )?(.+)$/,(all,place)=>"what's at the "+place],
];
export const otherwise=text=>{
  const q=tidy(text).toLowerCase().replace(/[?.!]+$/,'');
  for(const [re,build] of LATER){const hit=q.match(re), out=hit && build(...hit);if(out && out!==q)return out;}
  return null;
};
// Null when the words are fine as they are.
export function sameAs(text){
  const q=tidy(text).toLowerCase().replace(/[?.!]+$/,'').replace(/^(?:and|so|okay|ok|hey|now)[, ]+(?=\S+ \S)/,''), bare=QUESTION.test(q) ? q.replace(AROUND,'') : q;
  for(const [re,build] of ROWS){
    const hit=bare.match(re), out=hit && build(...hit);
    if(out && out!==q)return out;
  }
  return bare!==q ? bare : null;
}
const QUESTION=/^(?:what|when|how|why|where|who|which|did|do|does|is|are|am|have|has|got|any|can|could|will|tell|show)\b/;

// A question about one saved item, whatever the order of its words: "how long did
// I block for the report", "what day am I meeting Omar for lunch".
const LOOSE=new Set(('a an the this that these those my our i i\'m i\'ve i\'d me we we\'re us you to for of on in at by with from as and or so then just now also too again still yet ever is are was were be been am do does did have has had having got get getting '
  +'go going gone goes make making made take takes taking took need needs want supposed suppose meant should shall must can could will would may gotta going gonna it its it\'s there one thing task habit event appointment meeting item class session visit '
  +'what what\'s when when\'s how how\'s where where\'s which who tell know right currently exactly actually please soon anytime sometime next week today tomorrow tonight day date time times up off out back over '
  +'finish finishing finished doing done start starting call calling pick picking buy buying see seeing meet book booking submit submitting pay paying return returning drop dropping send sending work working bring bringing play playing clean cleaning '
  +'schedule scheduled plan planned calendar list budget budgeted block blocked set aside allow allowed give gave given put long late overdue behind due deadline often many every daily weekly monthly goal target days priority important urgent put down place located location far along they them their those these').split(' '));
const CUES=[
  [/\b(?:reminder|reminders|alert|alarm|notification)\b/,()=>null],
  [/\bhow (?:late|overdue|behind|far behind)\b/,name=>`when is ${name} due`],
  [/\bhow (?:long|much time|many (?:minutes|hours))\b(?!.*\b(?:ago|since|until|till|left)\b)/,name=>`how long is ${name}`],
  [/\b(?:where|what place|which place|what location)\b/,name=>`where is ${name}`],
  [/\b(?:how often|how many (?:times|days)|goal|target|every day|(?:which|what) days)\b/,name=>`how often is ${name}`],
  [/\b(?:how important|priority|urgent)\b/,name=>`what's the priority of ${name}`],
  [/\b(?:when|what (?:day|date|time)|which day|due|deadline|(?:a|any) date)\b/,name=>`when is ${name}`],
];
// `locked` is the item in use, for "where are we meeting" and "how long is that".
export function askedItem(text,data,locked=null){
  const q=tidy(text).toLowerCase().replace(/[?.!,]+/g,' ').replace(/\s+/g,' ').trim();
  if(!QUESTION.test(q) || /\b(?:my|his|her|their) (?:wife|husband|son|daughter|kids?|mom|mother|dad|father|boss|friend|sister|brother)\b.* (?:have|has|going|doing)\b/.test(q))return null;
  const found=nearItems(q,data,4), near=locked && !(found[0]?.score>=.75) ? [{hid:locked.hid,name:locked.name,score:1,words:[]}] : found, top=near[0];
  if(!top)return null;
  const rivals=near.filter(row=>row.score>top.score-.12), cue=CUES.find(([re])=>re.test(q)), names=new Set([...top.words,...plainWords(top.name)]);
  const say=cue && cue[1](top.name);
  if(!say)return null;
  const left=q.split(' ').filter(word=>!LOOSE.has(word) && !plainWords(word).some(one=>names.has(one)) && !names.has(word));
  return {say,hid:top.hid,name:top.name,sure:top.score>=.95 && rivals.length===1 && !left.length,left};
}
