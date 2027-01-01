// A sentence the rules could not explain. Nothing is answered or changed from a
// guess: the person gets the closest questions Tings knows, as buttons. Needle 3
// ranks them when it is on the device. Without it the day that was said decides.
import {plainDays, readScope, sayHours} from './scope.js';
import {sayDay} from './words.js';

// How people ask each question Tings can answer. "other" is what it cannot.
const KNOWN={
  agenda:['what is on my agenda today','what am i doing today','walk me through my day','what do i have planned today','remind me what i have got on today'],
  busy:['am i free today','how busy am i today','do i have time today','is my day full','am i booked up today'],
  due:['what is due today','which tasks must be finished soon','what are my deadlines','what has to be done by today'],
  overdue:['what is overdue','what am i late with','what have i neglected','what is past its deadline'],
  next:['what is next','what should i do now','what do i do after this'],
  done:['what did i finish today','what have i done today'],
  add:['add milk to my list','remind me to call the bank','i need to pick up the kids today','new task buy eggs'],
  change:['move the dentist to today','make the gym half an hour','mark the rent done','cancel the meeting today'],
  other:['tell me a joke','play some music','who won the game','what is the capital of france','turn off the lights','how do i get there','what does my wife have today','what is on for easter'],
};
const fields=Object.entries(KNOWN).flatMap(([id,texts])=>texts.map((text,i)=>({id:id+' '+i,text})));
const ASKS={
  agenda:time=>['What’s on '+(time || 'today')+'?','what is planned '+(time || 'today')],
  busy:time=>['When am I free '+(time || 'today')+'?','when am i free '+(time || 'today')],
  due:time=>['What’s due '+(time || 'this week')+'?','what is due '+(time || 'this week')],
  overdue:()=>['What’s overdue?','what is overdue'],
  next:()=>['What’s next?','what is next'],
  done:()=>['What did I do today?','what did i do today'],
};
const TIMES=/\b(?:(?:on|by|this|for|next) )?(?:today|tonight|tomorrow|weekend|week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?: (?:morning|afternoon|evening|night))?/g;
const soon=(promise,ms)=>Promise.race([promise,new Promise(done=>setTimeout(done,ms,null))]);

// Up to two {label, say}. `rank` asks Needle, or is null when it is not there.
export async function closestQuestions(text,now,rank){
  const q=plainDays(text.toLowerCase()), scope=readScope(q,now);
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
  const today=!time || /^(?:today|this (?:morning|afternoon|evening)|tonight)/.test(time), fits=id=>id in ASKS && (today || /^(?:agenda|busy|due)$/.test(id)) && (!scope.until || id==='due');
  const order=[...new Set([...(ids || []),...(time ? ['agenda','busy','due'] : [])])].filter(fits);
  return order.slice(0,2).map(id=>{const [label,say]=ASKS[id](time);return {label,say};});
}
