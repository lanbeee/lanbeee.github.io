// Expand planner display values for speech. Keep item titles out of these conversions.
export function spokenRhythm(times, days){
  times = Number(times);
  days = Number(days);
  if(times === 1 && days === 1)return 'daily';
  if(times === 1 && days === 7)return 'weekly';
  const count = times === 1 ? 'once' : times === 2 ? 'twice' : times+' times';
  return count + (days === 1 ? ' a day' : days === 7 ? ' a week' : ' every '+days+' days');
}

export function spokenDate(key){
  // A planner date is a local calendar day, not a UTC timestamp.
  const date = new Date(key+'T12:00:00');
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'}) : key;
}

export function spokenValue(value){
  return String(value)
    .replace(/\b(\d+)\s*[×x]\s*\/?\s*(\d+)d\b/gi, (_,n,d)=>spokenRhythm(n,d))
    .replace(/\b(\d+)\s*[×x]\s*\/\s*week\b/gi, (_,n)=>spokenRhythm(n,7))
    .replace(/\bonce\s*\/\s*(\d+)d\b/gi, (_,d)=>spokenRhythm(1,d))
    .replace(/\b(\d+)d\/wk\b/g, (_,n)=>n+(n==='1'?' day':' days')+' a week')
    .replace(/\bP([0-5])\b/g, (_,n)=>['urgent','high','normal','below normal','low','someday'][n])
    .replace(/\b(\d+)d(?= ago\b)/g, (_,n)=>n+(n==='1'?' day':' days'))
    .replace(/\b(\d+)h(?=\d+m\b)/g,'$1h ')
    .replace(/\b(\d+)h\b/g, (_,n)=>n+(n==='1'?' hour':' hours'))
    .replace(/\b(\d+)\s*(?:m|min|mins)\b/g, (_,n)=>n+(n==='1'?' minute':' minutes'))
    .replace(/\b(\d{1,2}(?::\d\d)?)(am|pm)\b/gi, (_,clock,period)=>clock+' '+period.toUpperCase())
    .replace(/\b1 minutes\b/g,'1 minute')
    .replace(/\b\d{4}-\d\d-\d\d\b/g, spokenDate)
    .replace(/\s*·\s*/g,', ').replace(/\s*–\s*/g,' to ');
}

export function spokenAnswer(text, names){
  // Only format around literal titles (for example, a project called P1).
  const titles = [...new Set(names.filter(name=>name && text.includes(name)))].sort((a,b)=>b.length-a.length);
  const format = part=>spokenValue(part).replace(/ across 1 gap; the longest stretch is [^.]+\./g,' in one stretch.');
  if(!titles.length)return format(text);
  const pattern = titles.map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  return text.split(new RegExp('('+pattern+')','g')).map((part,i)=>i%2 ? part : format(part)).join('');
}
