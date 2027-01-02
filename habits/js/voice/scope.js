// What a question asks about: which days, which hours, and which words are left
// over. A word nobody understood is never skipped: the caller says so instead of
// answering a different question ("tomorrow's agenda" once read out today's).
import {dayPart, phrases, plainWords, readClock, readRange, sayClock, sayDay, sayList, settleClock, spokenDay, PARTS} from './words.js';

const {CLOCK_ANY,CLOCK_SURE,DAY,PART}=phrases;
const WEEKDAY='(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const NAMED=`(?:today|tomorrow|tonight|yesterday|weekend|week|month|year|morning|afternoon|evening|night|${WEEKDAY})`;
const PAPER='(?:agenda|schedule|calendar|plans?|list|summary|overview|briefing|tasks?|habits?|events?|meetings?|appointments?|items?|things|stuff)';

// "Tomorrow's agenda", "tomorrows agenda" and "Friday's" name the day itself.
export const plainDays=q=>q.replace(new RegExp(`\\b(${NAMED})'s(?=\\s|$)`,'g'),'$1')
  .replace(new RegExp(`\\b(${NAMED})s(?= (?:${NAMED} )?${PAPER}\\b)`,'g'),'$1');

// Words a question about the plan may hold without changing what it asks.
const PLAIN=new Set(("what what's whats which is are am do does will would can could should i i'm i've i'll me my mine we we're our us you your have has had got get gotta to the a an any "
  +"anything something everything all of on in at for from and or be being been there there's it it's its that this please just also hey so then now show tell give read list see check know let like about going coming up "
  +"planned scheduled happening lined booked doing agenda schedule schedules scheduling calendar calendars plan plans planner day days to-do todo to-dos todos list lists task tasks habit habits chore chores errand errands event events meeting meetings "
  +"appointment appointments item items thing things stuff left remaining still else other more need want must supposed look looks looking busy summary overview rundown lowdown breakdown recap briefing brief catch update fill walk run talk "
  +"through out loud much lot quick quickly full whole entire free time open not-done").split(' '));
const ask=words=>new Set(words.split(' '));

// `days` is null when no day was said, `odd` is a time outside what Tings can
// answer, `words` is what is left without the times, and `rest` the words in it
// that were not understood.
export function readScope(text,now,more=''){
  const today=assistantDayBase(now), day=n=>assistantAddCalendarDays(today,n), weekday=new Date(today).getDay();
  let q=' '+dayPart(text.replace(/\b(the|my|our) (first|last|next) thing\b/g,'$1 $2 item').replace(new RegExp(`\\b(${WEEKDAY}) first thing\\b`),'$1 morning'))
    .replace(/[,.!?;:"]+(?=\s|$)/g,' ')+' ';
  const pull=re=>{
    const match=q.match(re);
    if(match)q=(q.slice(0,match.index)+'  '+q.slice(match.index+match[0].length)).replace(/\s{3,}/g,'  ');
    return match;
  };
  const out={days:null,week:false,nextWeek:false,until:null,part:null,from:null,to:null,at:null,now:false,odd:false};
  // Another time than the coming seven days, or a day said through another one.
  q=q.replace(new RegExp(` next week(?: on)? (${WEEKDAY})(?= )`),' $1 next week');
  if(!/day next week /.test(q) && pull(/ (?:the )?next (?:week|weeks)(?= )/))out.nextWeek=true;
  if(pull(/ (?:(?:the )?(?:last|past|previous|next|following|coming|this|whole|entire|all|every|each|per|a|in a|end of (?:the|this|next)) (?:few |couple of |\d+ |two |three )?(?:months?|years?|weeks|fortnight)|(?:the )?(?:last|past|previous|every|each|per|a|end of (?:the|this|next)) (?:week|weekend)|(?:week|weekend)s? (?:after|before|ago|from)(?: next)?|ago|earlier|before (?:that|yesterday)|yesterday|last night|the other day)(?= )/))out.odd=true;
  if(new RegExp(` (?:days?|weeks?|months?|night|morning|evening) (?:from|after|before|past|since) (?!now|today|tomorrow  )(?:the )?(?:${DAY})`).test(q) && !/ day after tomorrow /.test(q))out.odd=true;
  const spans=/(?<! next) (?:(?:for |over |during |in |of |on )?(?:the )?(?:(?:rest|remainder) of )?(?:the |this |my |our )?(?:(?:whole|entire|full|coming) )?week(?: ahead)?|(?:for |over |in |during )?the (?:next|coming) (?:few|couple of|7|seven|six|6|five|5) days|all week(?: long)?)(?= )/;
  if(pull(spans))out.week=true;
  const days=[], add=base=>{if(!days.includes(base))days.push(base);};
  if(pull(/ (?:(?:for|over|on|during) )?(?:the |this |my |coming )*weekend(?= )/)){
    if(weekday===0)add(today);else{add(day(6-weekday));add(day(7-weekday));}
  }
  for(let i=0;i<6;i++){
    const match=pull(new RegExp(`\\s((?:last|past|previous|every|each|most|any|before|after|since|except|not|but|until|till|through|thru|by|within|to|and|or|on|for|from)\\s(?:the )?)?(${DAY}|the \\d{1,2}(?:st|nd|rd|th))(?=\\s)`));
    if(!match)break;
    const lead=(match[1] || '').trim().split(' ')[0], said=match[2], base=spokenDay(/^\d/.test(said) && !/[a-z]{4}/.test(said) ? 'the '+said : said,now);
    if(base==null || /\b(?:month|week|end)\b/.test(said) && !/day next week/.test(said) || /^(?:last|past|previous|every|each|most|after|since|except|not|but)$/.test(lead)){out.odd=true;continue;}
    if(/^(?:until|till|through|thru|by|within|before|to)$/.test(lead)){
      const end=lead==='before' ? assistantAddCalendarDays(base,-1) : base;
      out.until={base,lead:lead==='before' ? 'before' : 'by'};
      for(let at=days.length ? days[days.length-1] : today;at<=end && days.length<40;at=assistantAddCalendarDays(at,1))add(at);
      if(!days.length)out.odd=true;
    }else add(base);
  }
  // The hours of the day.
  const tonight=pull(/ (?:for )?tonight(?= )/);
  const part=tonight ? 'night' : pull(new RegExp(` (?:(?:in|during|for|on|at) )?(?:the |this )?(${PART})(?= )`))?.[1];
  const range=pull(new RegExp(` (?:between|from) (${CLOCK_ANY}) (?:to|until|till|and|through) (${CLOCK_ANY})(?= )`)) || pull(new RegExp(` (${CLOCK_ANY}) (?:to|until|till) (${CLOCK_SURE})(?= )`));
  const bounds={};
  for(let i=0;i<2 && !range;i++){
    const match=pull(new RegExp(` (?:and |any ?time )?(after|before|by|until|till|from|since|past) (${CLOCK_ANY})(?: onwards?| on)?(?= )`));
    if(match)bounds[/^(?:after|from|since|past)$/.test(match[1]) ? 'from' : 'to']=match[2];
  }
  const at=!range && !bounds.from && !bounds.to && (pull(new RegExp(` (?:at|around|about) (?:about |around )?(${CLOCK_ANY})(?= )`)) || pull(new RegExp(` (${CLOCK_SURE})(?= )`)));
  if(pull(/ (?:(?:for |at )?(?:right now|the moment|currently|now)|later(?: on)?|so far|soon|from now on|as of now)(?= )/))out.now=true;
  if(tonight && days.length){
    // "Today and tonight" is all of today. "Friday and tonight" is two questions.
    if(days.length>1 || days[0]!==today)out.odd=true;
  }else if(part){
    out.part=part;
    if(tonight)add(today);
  }
  const settle=clock=>{
    const read=readClock(clock);
    return read && settleClock(read,{today:!days.length || days[0]===today,now,part:out.part});
  };
  if(range){
    const times=readRange(range[1],range[2],{today:!days.length || days[0]===today,now,part:out.part});
    if(times)[out.from,out.to]=times;else out.odd=true;
  }else{
    if(bounds.from)out.from=settle(bounds.from);
    if(bounds.to)out.to=settle(bounds.to);
    if(at)out.at=settle(at[1]);
    if(out.to===0)out.to=1440;
  }
  if(days.length)out.days=days.sort((a,b)=>a-b);
  const extra=ask(more);
  out.words=q.trim().split(/\s+/).filter(Boolean);
  out.rest=out.words.filter(word=>!PLAIN.has(word) && !extra.has(word));
  out.said=Boolean(out.days || out.week || out.nextWeek || out.odd || out.part || out.now || out.from!=null || out.to!=null || out.at!=null);
  out.today=!out.odd && !out.week && !out.nextWeek && !(out.days && (out.days.length>1 || out.days[0]!==today));
  out.hours=Boolean(out.part || out.from!=null || out.to!=null || out.at!=null);
  return out;
}

// "Tomorrow after 3 PM", "this morning", "Friday evening".
export function sayHours(scope,label){
  if(scope.at!=null)return label+' at '+sayClock(scope.at);
  if(scope.from!=null && scope.to!=null)return label+' from '+sayClock(scope.from)+' to '+sayClock(scope.to);
  if(scope.from!=null)return label+' after '+sayClock(scope.from);
  if(scope.to!=null)return label+' before '+sayClock(scope.to);
  if(scope.part)return label==='today' ? scope.part==='night' ? 'tonight' : 'this '+scope.part : label+' '+scope.part;
  return label;
}
export function hoursOf(scope){
  if(scope.at!=null)return [scope.at,scope.at+1];
  const [from,to]=scope.part ? PARTS[scope.part] : [0,1440];
  return [scope.from ?? (scope.to!=null ? 0 : from),scope.to ?? (scope.from!=null ? 1440 : to)];
}

const SCOPE='Ask about today or a day in the next six days.';
// What to say instead of an answer, or null when everything was understood.
export function notUnderstood(scope){
  if(scope.rest.length)return (scope.rest.length>4 ? 'I didn’t catch all of that. ' : 'I’m not sure what you mean by “'+scope.rest.join(' ')+'”. ')+SCOPE;
  return scope.odd || scope.nextWeek ? SCOPE : null;
}

// "A summary of Friday" and "agenda for tomorrow" ask. They never name something new.
export function asksForPlan(text,now){
  const q=plainDays(text.toLowerCase()), scope=readScope(q,now);
  if(/^(?:and|or|then) /.test(q) && scope.said && !scope.rest.length)return true;
  return /\b(?:agenda|schedule|calendar|plans?|summary|overview|rundown|recap|briefing|brief me|catch me up|fill me in|update me)\b/.test(q)
    && !/\b(?:an?|new|the|my) (?:meeting|appointment|event|task|habit)\b|\b(?:it|them|these|those)\b|^(?:meeting|appointment|event)\b/.test(q) && !scope.rest.length;
}
