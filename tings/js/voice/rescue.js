// A sentence the rules could not explain. Nothing is answered or changed from a
// guess: the person gets the closest questions Tings knows, as buttons. Needle 3
// ranks them when it is on the device. Without it the day that was said decides.
import {plainDays, readScope, sayHours} from './scope.js';
import {sayDay} from './words.js';
import {clearlyNew, oddName} from './create.js';

// Somebody talking to somebody else in the room, or thinking aloud. There is
// nothing in it to offer. `name` is what would have been added.
const ROOM=/\b(?:you're|your|you guys|honey|babe|sweetie|hold on|hang on|watch out|leaving|(?:we're|we are) (?:going|late|ready|leaving|almost|here|home)|let's go|come (?:on|here)|be right (?:there|back)|one (?:sec|second|moment)|(?:can|could|did|do|will|would|have|are|were) you|i love you|see you|thank you|sorry|excuse me|wow|lol|haha|oh my|what the)\b/i;
export const saysNothing=(text,name=text)=>ROOM.test(name) && !/^(?:add|create|new|remind|schedule|move|delete|mark|set) /i.test(text) || /^(?:add|create|remind me to) (?:u+h+ |u+m+ )?(?:wait|hold on|hang on|never ?mind|no)\b/i.test(text) || text.split(' ').length>26;
// "Car MOT", "new batteries for the smoke alarm": the name of something to get or do.
const THING=/^(?!(?:nah|bro|oh|same|push|pull|keep|put|skip|got|first|last|more|less|another|other|just|only|again|later|now|then|any|all|every|each|some|too|so|very|really|best|bad|good|great|nice|like|please|stop|start|make|set|change|find|search|give|use|try|repeat|undo|redo|sort|filter|star|top|split|back|open|close|snooze|forget|finished|play|blah|bla|nothing|something|anything|everything|whatever|hello|hi|hey|next|quiet|dark|light|one|two|three)\b)[\p{L}\p{N}][\p{L}\p{N}'’&.-]*(?: [\p{L}\p{N}'’&.-]+(?: [\p{L}\p{N}'’&.-]+)?)$/iu;
const NO_THING=/\b(?:the|a|an|it|that|this|them|my|your|our|his|her|i|you|we|he|she|they|is|are|was|were|be|said|says|looks?|took|smells?|about|to|in|on|at|of|with|by|from|off|out|up|and|or|but|mode|list|normal|everything|anything|nothing|something|thing|things|stuff|please|later|though|now|not|no|yes)\b/i;
// Worth a button as something new: it reads like an errand or an appointment.
export const worthAdding=(text,name)=>!/^(?:clear (?:my|the) (?:day|schedule|calendar|week|weekend|morning|afternoon|evening)|play|navigate|(?:open|close)(?= (?:it|this|that|up|everything|all)\b|$)|turn|what|where|when|who|why|how|is|are|do(?= (?:i|we|you|they|it|that|this|not|nothing)\b)|does|did|am|no|yes|yeah|okay|i|we|he|she|they|it|it's|that|that's|this|thanks|maybe|check off|mark|move|skip|delete|hide|tell|show|read me)\b/i.test(name) && (clearlyNew(name) || / due (?:on |by |next |this )?(?:\w+day|today|tomorrow|the \d|[a-z]+ \d)/i.test(text) || /^make (?!it\b|this\b|that\b|them\b|the (?:text|font|screen)\b|sure\b|me\b).+/i.test(name) || /^(?:open|close|shut) (?:an?|the|my) (?!maps?\b)\w{3,}/i.test(name) || text.split(' ').length<8 && THING.test(name) && !NO_THING.test(name) && !oddName(name));

// How people ask each question Tings can answer. "other" is what it cannot.
const KNOWN={
  agenda:['what is on my agenda today','what am i doing today','walk me through my day','what do i have planned today','remind me what i have got on today'],
  busy:['am i free today','how busy am i today','do i have time today','is my day full','am i booked up today'],
  due:['what is due today','which tasks must be finished soon','what are my deadlines','what has to be done by today'],
  overdue:['what is overdue','what am i late with','what have i neglected','what is past its deadline'],
  next:['what is next','what should i do now','what do i do after this'],
  done:['what did i finish today','what have i done today'],
  missed:['what did i miss today','what slipped through today','what have i forgotten today'],
  undone:['what did i not finish today','what is still not done today','what could i not get to today'],
  unplaced:['what did not fit on my plan today','what was not placed on the agenda today','what was left out of my schedule'],
  weather:['what is the weather today','will it rain today','is it cold out','do i need an umbrella today'],
  leave:['when should i leave','when do i have to go out','how long is the drive','when is my next trip'],
  hours:['which places are open','what are the opening hours','when does the shop close today'],
  add:['add milk to my list','remind me to call the bank','i need to pick up the kids today','new task buy eggs'],
  change:['move the dentist to today','make the gym half an hour','mark the rent done','cancel the meeting today'],
  other:['tell me a joke','play some music','who won the game','what is the capital of france','turn off the lights','what does my wife have today','what is on for easter'],
};
const fields=Object.entries(KNOWN).flatMap(([id,texts])=>texts.map((text,i)=>({id:id+' '+i,text})));
const ASKS={
  agenda:time=>['What’s on '+(time || 'today')+'?','what is planned '+(time || 'today')],
  busy:time=>['When am I free '+(time || 'today')+'?','when am i free '+(time || 'today')],
  due:time=>['What’s due '+(time || 'this week')+'?','what is due '+(time || 'this week')],
  overdue:()=>['What’s overdue?','what is overdue'],
  next:()=>['What’s next?','what is next'],
  done:()=>['What did I do today?','what did i do today'],
  missed:()=>['What did I miss today?','what did i miss today'],
  undone:()=>['What is not done today?','what is not done today'],
  unplaced:time=>['What didn’t fit '+(time || 'today')+'?','what did not fit '+(time || 'today')],
  weather:time=>['What’s the weather '+(time || 'today')+'?','what is the weather '+(time || 'today')],
  leave:()=>['When should I leave?','when should i leave'],
  hours:time=>['Which places are open '+(time || 'now')+'?','which places are open '+(time || 'now')],
};
const TIMES=/\b(?:(?:on|by|this|for|next) )?(?:today|tonight|tomorrow|weekend|week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?: (?:morning|afternoon|evening|night))?/g;
const soon=(promise,ms)=>Promise.race([promise,new Promise(done=>setTimeout(done,ms,null))]);

// Up to two {label, say}. `rank` asks Needle, or is null when it is not there.
export async function closestQuestions(text,now,rank){
  const q=plainDays(text.toLowerCase()), scope=readScope(q,now), been=q.match(/\b(?:yesterday|last (?:week|night))\b/)?.[0];
  // A day that has been is about what was done and what was missed.
  if(been && /^(?:what|which|how|did|was|were|show|list|tell|anything)\b/.test(q) && scope.rest.length<2)return [{label:`What did I do ${been}?`,say:'what did i do '+been},{label:`What did I miss ${been}?`,say:'what did i miss '+been}];
  const day=scope.odd || scope.nextWeek || scope.days?.length>1 && !scope.until ? null : scope.until ? scope.until.lead+' '+sayDay(scope.until.base,now) : scope.days ? sayDay(scope.days[0],now) : scope.week ? 'this week' : scope.hours ? 'today' : '';
  if(day==null)return [];
  const time=day && sayHours(scope,day);
  let ids=null;
  if(rank)try{
    const out=await soon(rank({fields,queries:[q.replace(TIMES,'today')]}),4000);
    ids=out?.rankings?.[0]?.map(row=>row.id.split(' ')[0]);
  }catch{}
  // Closest to something Tings cannot do, and no day to hold on to.
  if(ids && !(ids[0] in ASKS) && !time)return [];
  // What is overdue, next or done is only about today.
  const today=!time || /^(?:today|this (?:morning|afternoon|evening)|tonight)/.test(time), fits=id=>id in ASKS && (today || /^(?:agenda|busy|due|weather|hours|unplaced)$/.test(id)) && (!scope.until || id==='due');
  const order=[...new Set([...(ids || []),...(time ? ['agenda','busy','due'] : [])])].filter(fits);
  return order.slice(0,2).map(id=>{const [label,say]=ASKS[id](time);return {label,say};});
}
