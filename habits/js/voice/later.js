// "What's on next week", "anything in April", "am I free on the 20th". Tings plans
// six days ahead, but events and due dates are known for longer. They are said,
// and a button opens that day, week or month.
import {phrases, sayClock, sayDay, spokenDay} from './words.js';
import {dayToOpen} from './go.js';
import {fixedBetween} from './app.js';

const MONTHS=['january','february','march','april','may','june','july','august','september','october','november','december'];
const ASKS=/^(?:what(?:'s| is| are|'re| do| have| does| will| events?| meetings?| appointments?| tasks?| deadlines?| plans?| things?| stuff|)?(?= )|anything\b|any (?:events?|meetings?|appointments?|tasks?|deadlines?|plans?|thing)|do i have\b|have i got\b|(?:is|are) there\b|am i (?:busy|free|doing|booked|available)\b|is .*\b(?:busy|free|full|booked|empty)\b|how(?:'s| is| does| busy)\b|when am i free\b|my (?:plans?|events?|meetings?|schedule|agenda|calendar)\b|(?:events|meetings|appointments|deadlines|plans)\b)/;
// Other questions about a day far away have their own answer.
const OTHER=/\b(?:weather|rain\w*|snow\w*|sunny|cold|hot|warm|windy?|forecast|temperature|umbrella|coat|jacket|sunset|sunrise|nice|comfy|open|opens|close[sd]?|hours|fajr|dhuhr|asr|maghrib|isha|prayers?|did|was|were|last|past|missed|done|date|day is|streak|every|each|filter)\b/;
function spanOf(q,now){
  const today=assistantDayBase(now), plus=days=>assistantAddCalendarDays(today,days), at=new Date(today);
  if(/\bnext week\b/.test(q) && !new RegExp('day next week|next week \\w+day').test(q)){const monday=(8-at.getDay())%7 || 7;return {from:plus(monday),to:plus(monday+6),label:'next week',week:true};}
  const month=q.match(new RegExp(`\\b(?:in|for|during|this|on|is) (?:the month of )?(${MONTHS.join('|')})(?: (?:busy|free|full|looking|look(?: like)?))?$`))?.[1], own=/\b(?:the )?(?:rest|end) of (?:the|this) month\b|\bthis month\b/.test(q), next=/\bnext month\b/.test(q);
  if(month || own || next){
    const index=month ? MONTHS.indexOf(month) : at.getMonth()+(next ? 1 : 0), year=at.getFullYear()+(month && index<at.getMonth() ? 1 : 0), from=Math.max(today,new Date(year,index,1).getTime());
    const name=new Date(year,index,1).toLocaleDateString('en-US',{month:'long'});
    return {from,to:assistantDayBase(new Date(year,index+1,0).getTime()),label:month ? 'in '+name : next ? 'next month' : 'this month'};
  }
  const said=q.match(new RegExp(`\\b(${phrases.DAY}|the \\d{1,2}(?:st|nd|rd|th))(?= |$)`))?.[1], base=said && spokenDay(said,now), day=base && assistantDayBase(base);
  return day && day-today>6.5*864e5 ? {from:day,to:day,label:'on '+new Date(day).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}),one:true} : null;
}
// {say, day, choices}, or null when it is no such question.
export function laterPlan(q,now=Date.now()){
  q=q.toLowerCase().replace(/[?.!]+$/,'').replace(/^(?:and|so|ok|okay) /,'');
  if(!ASKS.test(q) || OTHER.test(q))return null;
  const span=spanOf(q,now);
  if(!span)return null;
  const due=/\b(?:due|deadlines?)\b/.test(q), events=/\b(?:events?|meetings?|appointments?)\b/.test(q);
  const rows=fixedBetween(span.from,span.to).filter(row=>due ? !row.event : events ? row.event : true);
  const clock=row=>{const at=new Date(row.start);return ' at '+sayClock(at.getHours()*60+at.getMinutes());};
  const when=row=>span.one ? '' : ' '+(row.times>1 ? `on ${row.times} days` : row.day-assistantDayBase(now)<1.5*864e5 ? sayDay(row.day,now) : new Date(row.day).toLocaleDateString('en-US',span.week ? {weekday:'long'} : {weekday:'short',month:'long',day:'numeric'}).replace(/^(\w{3}), /,''));
  const parts=rows.slice(0,6).map(row=>row.name+(row.event || row.clock ? when(row)+(row.times>1 ? '' : clock(row)) : ' due'+when(row))), more=rows.length-parts.length;
  if(more)parts.push(more+' more');
  const upper=text=>text.charAt(0).toUpperCase()+text.slice(1), list=parts.length>1 ? parts.slice(0,-1).join(', ')+' and '+parts.at(-1) : parts[0];
  const open=dayToOpen(q), what=due ? 'due' : events ? 'on your calendar' : 'fixed';
  return {say:parts.length ? `${upper(span.label.replace(/^on /,''))}: ${list}.${due || events ? '' : ' The rest is planned closer to the day.'}`
    : `Nothing is ${what} ${span.label}${due || events ? '' : ' yet. The rest is planned closer to the day'}.`,day:span.one ? sayDay(span.from,now) : null,choices:open ? [open] : undefined};
}
