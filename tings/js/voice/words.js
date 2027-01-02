// How people say item names, days and times out loud. Pure reading: nothing here
// changes an item, and an unclear phrase returns null instead of a guess.

// ---------------------------------------------------------------- item names

const FILLER=new Set(('a an the my our your some any this that these those to for of on in at with and please just already now today '
  +'task habit item reminder chore').split(' '));
// A finished item is often said with another verb: "took my vitamins".
const DOING=new Set('do did done finish complete have had has get got go went take took was is be all up off out it through'.split(' '));
const PAST={paid:'pay',bought:'buy',went:'go',gone:'go',ran:'run',took:'take',taken:'take',made:'make',sent:'send',wrote:'write',
  written:'write',swam:'swim',ate:'eat',eaten:'eat',drank:'drink',fed:'feed',slept:'sleep',met:'meet',got:'get',gave:'give',
  told:'tell',spoke:'speak',brought:'bring',swept:'sweep',hung:'hang',built:'build',kept:'keep',left:'leave',rode:'ride',
  drove:'drive',sang:'sing',did:'do',done:'do',rang:'ring',threw:'throw',sold:'sell',found:'find',taught:'teach',lit:'light',
  mom:'mum',mommy:'mum',mummy:'mum',mother:'mum',daddy:'dad',father:'dad',granny:'grandma',grandpa:'granddad',
  television:'tv',telephone:'phone',appt:'appointment'};

export function stem(word){
  let s=PAST[word] || word;
  if(s.length>8 && s.endsWith('ation'))s=s.slice(0,-3);
  else if(s.length>4 && s.endsWith('ing'))s=s.slice(0,-3);
  else if(s.length>4 && s.endsWith('ied'))s=s.slice(0,-2);
  else if(s.length>4 && s.endsWith('ed'))s=s.slice(0,-2);
  else if(s.length>3 && s.endsWith('s') && !s.endsWith('ss'))s=s.slice(0,-1);
  if(s.length>3 && s.endsWith('e'))s=s.slice(0,-1);
  if(s.length>3 && s[s.length-1]===s[s.length-2])s=s.slice(0,-1);
  return s.length>2 ? s.replace(/y$/,'i') : s;
}

// Letters and digits only, so "Café-run" and "cafe run" are one name.
export function plainWords(text){
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'\u2018\u2019]/g,'')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
export const isFiller=word=>FILLER.has(word);
function keyWords(text){
  const words=plainWords(text);
  const kept=words.filter(word=>!FILLER.has(word));
  return (kept.length ? kept : words).map(stem);
}
const joined=words=>words.join('');
function close(a,b){
  if(a===b)return true;
  const shorter=Math.min(a.length,b.length);
  return shorter>=5 && a[0]===b[0] && assistantLevenshtein(a,b)<=(shorter>=8?2:1);
}

// Rows are {name,...}. Returns the best rows and how sure the match is:
// same - the full name; contains - the name plus other words;
// part - some words of the name; near - a word that sounds alike.
export function matchSpoken(rows,text){
  const said=plainWords(text).join(' ');
  if(!said)return {rows:[],kind:null,rest:[]};
  const exact=rows.filter(row=>plainWords(row.name).join(' ')===said);
  if(exact.length)return {rows:exact,kind:'exact',rest:[]};
  const words=keyWords(text), bag=new Set(words), one=joined(words);
  const list=rows.map(row=>({row,name:keyWords(row.name)})).filter(entry=>entry.name.length);
  const pick=(kind,test)=>{
    const found=list.filter(({name})=>test(name));
    if(!found.length)return null;
    const used=new Set(found.flatMap(({name})=>name));
    return {rows:found.map(entry=>entry.row),kind,
      rest:words.filter(word=>!used.has(word) && !DOING.has(word) && !found.some(({name})=>joined(name).includes(word)))};
  };
  // "Whole foods" is how a place saved as "WholeFoods" is said.
  const squashed=plainWords(text).filter((word,i)=>i || !/^(?:the|my|our|a|an)$/.test(word)).join(''), glued=rows.filter(row=>plainWords(row.name).join('')===squashed);
  if(glued.length)return {rows:glued,kind:'same',rest:[]};
  const same=pick('same',name=>joined(name)===one || (name.length===words.length && name.every(word=>bag.has(word))));
  if(same)return same;
  const contains=pick('contains',name=>name.every(word=>bag.has(word)) || (joined(name).length>4 && one.includes(joined(name))));
  if(contains){
    // "Read a book" also contains an item called "Read". The longest name wins.
    const size=row=>keyWords(row.name).length, most=Math.max(...contains.rows.map(size));
    const rows=contains.rows.filter(row=>size(row)===most), used=new Set(rows.flatMap(row=>keyWords(row.name)));
    return {...contains,rows,rest:words.filter(word=>!used.has(word) && !DOING.has(word) && !joined([...used]).includes(word))};
  }
  const heard=words.filter(word=>!DOING.has(word));
  if(!heard.length)return {rows:[],kind:null,rest:words};
  return pick('part',name=>heard.every(word=>name.includes(word)))
    || pick('near',name=>heard.every(word=>name.some(other=>close(word,other))))
    || {rows:[],kind:null,rest:words};
}

// The words that are in none of these names and say something of their own.
export function besideName(words,names){
  const own=names.flatMap(keyWords), one=joined(own);
  return words.filter(word=>{
    const key=stem(plainWords(word)[0] || '');
    return key && !FILLER.has(word) && !DOING.has(word) && !one.includes(key) && !own.some(name=>close(key,name));
  });
}

// Replace the item's name inside a request with "it", for the focused editor.
export function nameToIt(text,name){
  const wanted=new Set(keyWords(name));
  const parts=[...String(text).matchAll(/[\p{L}\p{N}'\u2018\u2019]+/gu)].map(match=>({
    start:match.index,end:match.index+match[0].length,
    word:plainWords(match[0])[0] || '',
  }));
  let best=null;
  for(let i=0;i<parts.length;i++){
    if(!wanted.has(stem(parts[i].word)))continue;
    // Stop at the full name: "buy milk to buy soy milk" repeats a word.
    const left=new Set(wanted);
    left.delete(stem(parts[i].word));
    let last=i, hits=1;
    for(let j=i+1;j<parts.length && left.size;j++){
      if(left.delete(stem(parts[j].word))){last=j;hits++;}
      else if(!FILLER.has(parts[j].word) || /^(?:to|at|on|for|in)$/.test(parts[j].word) && !left.has(stem(parts[j+1]?.word || '')))break;
    }
    if(!best || hits>best.hits)best={first:i,last,hits};
  }
  if(!best)return null;
  while(best.first && /^(?:the|my|our|a|an)$/.test(parts[best.first-1].word))best.first--;
  while(parts[best.last+1] && /^(?:task|habit|event|appointment|reminder|item)$/.test(parts[best.last+1].word))best.last++;
  const s=String(text);
  return (s.slice(0,parts[best.first].start)+'it'+s.slice(parts[best.last].end)).replace(/\s+/g,' ').trim();
}

// -------------------------------------------------------------- days and times

const HOUR='(?:1[0-2]|0?[1-9]|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const MINUTE='(?::[0-5]\\d|\\s(?:oh\\s(?:five|[1-9])|five|ten|fifteen|twenty(?:[ -]five)?|thirty(?:[ -]five)?|forty(?:[ -]five)?|fifty(?:[ -]five)?|05|10|15|20|25|30|35|40|45|50|55))';
const CLOCK_SURE=`(?:(?:half|quarter)\\s(?:past|to)\\s${HOUR}(?:\\s?[ap]m)?|${HOUR}${MINUTE}?(?:\\so'?\\s?clock)?\\s?[ap]m|${HOUR}\\so'?\\s?clock|(?:[01]?\\d|2[0-3]):[0-5]\\d|noon|midday|midnight)`;
const CLOCK_ANY=`(?:${CLOCK_SURE}|${HOUR}${MINUTE}?)`;
const WEEKDAY='(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const MONTH='(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)';
const DATE_NUMBER='(?:3[01]|[12]\\d|0?[1-9])(?:st|nd|rd|th)?';
const ORDINAL='(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[ -](?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|thirtieth|thirty[ -]first)';
const MANY='(?:\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty)[ -]five|twenty|thirty|forty|fifty|sixty|ninety|a couple of|a few)';
const DAY=`(?:(?:the |this |next )?${WEEKDAY},? (?:the (?:${DATE_NUMBER}|${ORDINAL})|(?:3[01]|[12]\\d|0?[1-9])(?:st|nd|rd|th)|(?:3[01]|2\\d|1[3-9])|${ORDINAL})(?! ?[ap]m| ?o'|:)|(?:the\\s)?day after tomorrow|today|tomorrow|(?:(?:this|next|this coming|coming)\\s)?${WEEKDAY}(?:\\snext week)?|this weekend|(?:the\\s)?end of (?:the|this|next) (?:week|month)|(?:the\\s)?end of (?:week|month)|next week|next month`
  +`|${MONTH}\\s(?:the\\s)?(?:${DATE_NUMBER}|${ORDINAL})(?:,?\\s\\d{4})?|(?:the\\s)?(?:${DATE_NUMBER}|${ORDINAL})\\s(?:of\\s)?${MONTH}(?:\\s\\d{4})?`
  +`|(?:in\\s)?${MANY}\\s(?:days?|weeks?|months?)(?:\\sfrom (?:now|today))?)`;
const PART='(?:morning|afternoon|evening|night)';
const UNIT={
  delay:`(?:in\\s(?:half an hour|an hour and a half|${MANY}\\s(?:minutes?|mins?|hours?|hrs?)(?:\\sand\\s(?:a half|${MANY}\\s(?:minutes?|mins?)))?))`,
  part:`(?:tonight|(?:in the|this|at|during the|the)\\s${PART})`,
  day:`(?:(?:on|by|before|due|due on|due by|for|until|from)\\s)?${DAY}|(?:on|by|before|due|due on|due by)\\sthe\\s(?:${DATE_NUMBER}|${ORDINAL})`,
  clock:`(?:(?:at|by|before|after|around|about|from|starting at|@)\\s(?:about\\s|around\\s|exactly\\s)?${CLOCK_ANY}|(?:for\\s)?${CLOCK_SURE})`,
  range:`(?:(?:from|between|at)\\s)?${CLOCK_ANY}\\s(?:to|until|till|and|-)\\s${CLOCK_SURE}|(?:from|between)\\s${CLOCK_ANY}\\s(?:to|until|till|and|-)\\s${CLOCK_ANY}`,
};
// "Tomorrow morning": the part of the day needs no word before it here.
const DAY_PART=`(?:${UNIT.day})(?:\\s${PART})?`;
const ANY=`(?:${UNIT.delay}|${UNIT.part}|${DAY_PART}|${UNIT.range}|${UNIT.clock})`;
const WHEN=`${ANY}(?:,?\\s${ANY})*`;
const HEAD=new RegExp(`^(${WHEN}),?\\s(?:to\\s|that\\s)?(.+)$`,'i');
const MIDDLE=new RegExp(`^(.+?),?\\s(${WHEN})\\s((?:with|about|and|at|in|for)\\s.+)$`,'i');
const WHOLE=new RegExp(`^${WHEN}$`,'i');
const NUMBERS={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
export const phrases={CLOCK_ANY,CLOCK_SURE,DAY,PART,MANY,MONTH};
// Two days to choose from, or a weekday that is not on that date. Any reader
// that takes only one of the two would save a day nobody meant.
const DATED=new RegExp(`\\b(${WEEKDAY}),? (?:the )?(\\d{1,2}(?:st|nd|rd|th)|${ORDINAL})(?= |$)`,'i');
const EITHER=new RegExp(`\\b(?:${DAY}|${CLOCK_SURE}|at ${HOUR})(?:,? or (?:on |at |maybe )?)(?:${DAY}|${CLOCK_ANY}|${ORDINAL})\\b`,'i');
const TWO=new RegExp(`\\b(?:(${DAY}),? or (?:on |maybe )?(${DAY})|(${CLOCK_SURE}|at ${HOUR}),? or (?:at |maybe )?(${CLOCK_ANY}))(?= |$)`,'i');
// "Friday or Saturday": both, to choose one.
export const eitherOf=text=>tidy(text).match(TWO)?.slice(1).filter(Boolean).map(one=>/\d|noon|midnight/.test(one) && !/^at /i.test(one) ? 'at '+one : one) || [];
const BOTH_TIMES=new RegExp(`(?<!\\b(?:between|from) )\\b(?:${CLOCK_SURE}|at ${HOUR}) and (?:at )?${CLOCK_ANY}(?= |$)`,'i');
export function twoDays(text,now){
  const q=tidy(text), dated=q.match(DATED);
  if(BOTH_TIMES.test(q))return 'I can take one time. For two times a day, add it twice, or say “twice a day”.';
  if(dated && spokenDay(dated[0],now)==null)return dated[0].replace(/^./,c=>c.toUpperCase())+' is not a date in the coming months. Say the day or the date.';
  return EITHER.test(q) ? 'Say it again with one day and one time.' : null;
}
// "After lunch" and "before bed" as a part of the day.
const LIFE=[[/(?:first thing|before (?:work|school|lunch|noon)|when i wake up|after breakfast)/,'morning'],[/(?:after (?:lunch|noon|school)|before dinner)/,'afternoon'],[/(?:after (?:work|dinner|supper))/,'evening'],[/(?:before (?:i go to )?(?:bed|bedtime|sleep(?:ing)?)|at bedtime)/,'night']];
export function dayPart(text){
  let out=text;
  for(const [re,part] of LIFE)out=out.replace(new RegExp(`(?:\\b(today|this|tomorrow|\\w+day) )?\\b${re.source}(?: in the ${part}| tomorrow)?\\b`,'gi'),(all,day)=>/tomorrow$/i.test(all) && !day ? 'tomorrow '+part : !day || /^(?:today|this)$/i.test(day) ? (part==='night' ? 'tonight' : 'this '+part) : day+' '+part);
  return out;
}
// "Tomorrow after work" is a time. "Call the bank after work" keeps its words.
export const dayLife=text=>text.replace(/\b(?:today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) (?:after|before) (?:work|school|lunch|breakfast|dinner|supper|bed|bedtime)(?= for |$)/i,dayPart);
export const PARTS={morning:[360,720],afternoon:[720,1020],evening:[1020,1320],night:[1200,1440]};

// Keep the capital letters of a title. Only spacing and "5 p.m." change.
const LONG_DAY={mon:'Monday',tue:'Tuesday',wed:'Wednesday',thu:'Thursday',fri:'Friday',sat:'Saturday',sun:'Sunday'};
export function tidy(text){
  return String(text || '').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"')
    // Typed in a hurry
    .replace(/\b(?:pls|plz|plse)\b/gi,'please').replace(/\bgimme\b/gi,'give me').replace(/^wot\b/i,'what').replace(/\b(?:tmrw|tmr|tmrow|2moro|tomoz|tommorow|tommorrow|tomorow)\b/gi,'tomorrow').replace(/\b(can|could|will|would|did|do|are) u\b/gi,'$1 you').replace(/[, ]+(?:lol|haha|thx|ty)[.!?]*$/i,'')
    .replace(/\bits (?=\w{3,}ing\b)/gi,"it's ").replace(/\b(?:a )?quarter of an hour\b/gi,'15 minutes').replace(/\bthree[- ]quarters of an hour\b/gi,'45 minutes')
    // The microphone writes "to for PM" for "to 4 PM".
    .replace(/\b(at|to|by|until|till|from|before|after) (to|too|for|won|ate)(?= [ap]\.?\s?m\b)/gi,(all,lead,word)=>lead+' '+{to:2,too:2,for:4,won:1,ate:8}[word.toLowerCase()])
    .replace(/\bat (to|too|for|won|ate)$/gi,(all,word)=>'at '+{to:2,too:2,for:4,won:1,ate:8}[word.toLowerCase()])
    .replace(/\b(\d{1,2}(?::\d{2})?|[a-z]+)\s([ap])\.?\s?m\b\.?/gi,(all,clock,half)=>
      /^\d/.test(clock) || NUMBERS[clock.toLowerCase()] || /^(?:fifteen|twenty|thirty|forty|fifty)$/i.test(clock) ? clock+' '+half+'m' : all)
    .replace(/\b(\d{1,2}(?::\d{2})?)([ap])\.?m\b\.?/gi,'$1 $2m')
    // Some recognizers spell these out. "One four minutes" is 14.
    .replace(/\bone (four|five|six|seven|eight|nine)(?=[ -](?:minutes?|mins?)\b)/gi,(all,ones)=>'1'+NUMBERS[ones.toLowerCase()])
    .replace(/\b(thir|four|fif|six|seven|eigh|nine)teen(?=[ -](?:minutes?|mins?|hours?)\b)/gi,(all,lead)=>10+['thir','four','fif','six','seven','eigh','nine'].indexOf(lead.toLowerCase())+3)
    // "First thing tomorrow" is tomorrow morning.
    .replace(/(?<!\b(?:the|my|our) )\b(?:first thing (?:in the morning )?(?:on )?(tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: morning)?,? first thing)(?: in the)?(?: morning)?\b/gi,(all,a,b)=>(a || b)+' morning')
    .replace(/\bhalf pass(?:ed)? (?=\w)/gi,'half past ').replace(/\b(what|when|where|how|who|there|here)s\b/gi,"$1's").replace(/\b(today|tomorrow|yesterday|tonight)s (?=[a-z])/gi,"$1's ").replace(/\b(i)(m|ve)\b/gi,"$1'$2").replace(/\b(do|does|did|is|are|was|were|have|has|could|should|would)nt\b/gi,"$1n't").replace(/\bcant\b/gi,"can't").replace(/\bwont\b/gi,"won't").replace(/\bthats\b/gi,"that's")
    // "By the end of April" is April 30.
    .replace(/\bbefore (?=(?:the )?end of )/gi,'by ').replace(new RegExp(`\\b(by|until|till|on|due) (?:the )?end of (${MONTH})\\b`,'gi'),(all,lead,month)=>`${lead} ${month} ${/^f/i.test(month) ? 28 : /^(?:ap|jun|s|n)/i.test(month) ? 30 : 31}`)
    // "7 in the evening"
    .replace(/\b(\d{1,2}(?::\d\d)?)(?: o'?clock)? (?:in the (morning|afternoon|evening)|at (night))\b/gi,(all,at,part,night)=>{const hour=parseInt(at,10);return hour<1 || hour>12 || night && (hour<6 || hour===12) || /evening/i.test(part || '') && (hour<4 || hour===12) ? all : at+(/morning/i.test(part || '') ? ' am' : ' pm');})
    .replace(/ (to|until|till) the weekend$/i,' $1 this weekend')
    // "Gym mon wed fri", "dentist thu at 3". "Sat" and "sun" are also words.
    .replace(/(?<![\w'-])(mon|tue|tues|thu|thur|thurs|fri)(?=$|[ ,])/gi,(all,day)=>LONG_DAY[day.slice(0,3).toLowerCase()]).replace(/\b((?:mon|tues|thurs|fri|satur|sun|wednes)day(?:,| and|, and| to| or)?|on|every|each|next|this|by|until|till|due|from|last|to|for) (wed|sat|sun)(?=$|,| (?:and|or|to|at|from|in|morning|afternoon|evening|night|noon|midnight|\d|wed|sat|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b)/gi,(all,lead,day)=>lead+' '+LONG_DAY[day.toLowerCase()]).replace(/^(?!(?:i|we|he|she|they|you|who|it|and) )(\S+(?: \S+){0,7}) (?<!\b(?:i|we|he|she|they|you|who|it|the|a|my|in|cat|dog|baby) )(wed|sat|sun)(?= (?:at )?(?:noon|midnight|\d{1,2}(?::\d\d)?(?: ?[ap]m)?)$)/i,(all,lead,day)=>lead+' '+LONG_DAY[day.toLowerCase()])
    // "Next week Tuesday" and "Tuesday of next week" are "Tuesday next week".
    .replace(/\bnext week(?:,| on)? ((?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi,'$1 next week').replace(/\b((?:mon|tues|wednes|thurs|fri|satur|sun)day) (?:of|in) next week\b/gi,'$1 next week')
    // Spoken lists have no commas: "Monday Wednesday and Friday".
    .replace(/\b((?:mon|tues|wednes|thurs|fri|satur|sun)days?) (?=(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b)/gi,'$1, ')
    .replace(/\s+/g,' ').trim().replace(/[?.!,]+$/,'')
    // "Friday 3" is a time. "Friday 13" can only be a date.
    .replace(/\b(tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) (1[0-2]|[1-9])$/i,'$1 at $2');
}

// Dictation starts a new name in lower case. "iPad stand" is left alone.
export const titled=text=>{
  const name=String(text || '').replace(/\s+/g,' ').trim();
  return /^[a-z]+(?:[' ]|$)/.test(name) ? name.charAt(0).toUpperCase()+name.slice(1) : name;
};
export const renamed=text=>{
  const [,lead,name]=text.match(/^((?:please )?(?:rename (?:it|this)(?: to| as)?|(?:set|change) (?:its|the) (?:name|title) to|(?:make )?its (?:name|title)|call it) )(.+)$/i) || [];
  return lead ? lead+titled(name) : text;
};

// Minutes after midnight, and whether AM or PM was said or is certain.
export function readClock(text){
  let s=text.toLowerCase().replace(/^(?:for\s)?(?:at|by|before|after|around|about|from|starting at|@)?\s?/,'').replace(/^(?:about|around|exactly)\s/,'')
    .replace(/\so'?\s?clock/,'').trim();
  if(s==='noon' || s==='midday')return {minute:720,sure:true};
  if(s==='midnight')return {minute:0,sure:true};
  const half=s.match(/\s?([ap])m$/)?.[1];
  s=s.replace(/\s?[ap]m$/,'');
  let hour,minute=0;
  const turn=s.match(/^(half|quarter) (past|to) (.+)$/);
  if(turn){
    hour=NUMBERS[turn[3]] ?? Number(turn[3]);
    minute=turn[1]==='half'?30:15;
    if(turn[2]==='to'){hour=hour===1?12:hour-1;minute=60-minute;}
  }else{
    const numeric=s.match(/^(\d{1,2}):(\d\d)$/);
    if(numeric){
      hour=Number(numeric[1]);minute=Number(numeric[2]);
      if(hour>12 || hour===0 || numeric[1].length===2 && numeric[1][0]==='0')return {minute:hour*60+minute,sure:true};
    }else{
      const [first,...rest]=s.split(/[ -]/);
      hour=NUMBERS[first] ?? Number(first);
      // "5 on weekdays unless it rains" is more than a clock time.
      if(rest.length)minute=/^\d+$/.test(rest[0]) && rest.length===1 ? Number(rest[0]) : assistantParseNumberPhrase(rest.filter(w=>w!=='oh').join(' ')) ?? NaN;
    }
  }
  if(!(hour>=1 && hour<=12) || !(minute>=0 && minute<60))return null;
  if(half)return {minute:hour%12*60+minute+(half==='p'?720:0),sure:true};
  return {minute:hour%12*60+minute,sure:false};
}

// "At 5" on another day means the afternoon and "at 9" the morning. Today it is
// the next time the clock shows that.
export function settleClock(clock,{today,now,part}){
  if(clock.sure)return clock.minute;
  const am=clock.minute, pm=am+720;
  if(part==='morning')return am;
  if(part==='afternoon' || part==='evening')return pm;
  if(part==='night')return am<300 ? am : pm;
  if(today){
    const at=new Date(now), passed=at.getHours()*60+at.getMinutes();
    if(am>passed && (am>=360 || passed<360))return am;
    if(pm>passed)return pm;
  }
  return am>=420 && am<720 ? am : pm;
}

// "2 to 4 PM" and "11 to 1 PM" give the first hour the closest earlier half.
export function readRange(left,right,settings){
  const a=readClock(left), b=readClock(right);
  if(!a || !b)return null;
  let start=a.minute, end=b.minute;
  if(!a.sure && b.sure){
    if(b.minute===0)start=a.minute+720;
    else start=[a.minute+720,a.minute].find(minute=>minute<b.minute) ?? a.minute+720;
  }else if(!a.sure)start=settleClock(a,{...settings,now:settings.now-60000});
  if(!b.sure){
    end=[b.minute,b.minute+720,...(b.minute ? [] : [1440])].find(minute=>minute>start);
    if(end==null)return null;
  }else if(end<start && (end===0 || start>=720 && end<720))end+=1440;
  if(end<=start || end-start>1440)return null;
  return [start,end];
}

// On a Wednesday "next Thursday" is the one in eight days. Older readers of
// dates take it for tomorrow, so give them the date itself.
export const plainNext=(text,now)=>text.replace(new RegExp(`\\bnext (${WEEKDAY})\\b`,'gi'),(all,name)=>{
  const day=spokenDay(all,now);
  return day===assistantAddCalendarDays(assistantDayBase(now),8) ? new Date(day).toLocaleDateString('en-US',{month:'long',day:'numeric'}) : all;
});

export function spokenDay(text,now){
  let s=text.toLowerCase().replace(/^(?:on|by|before|due on|due by|due|for|until|from)\s/,'').replace(/,/g,'').trim();
  const today=assistantDayBase(now);
  const numbered=s.match(new RegExp(`^the (${DATE_NUMBER}|${ORDINAL})$`));
  if(numbered){
    const day=parseInt(numbered[1],10) || assistantParseOrdinal(numbered[1].replace('-',' '));
    for(let i=0;i<3 && day;i++){
      const at=new Date(today);
      at.setDate(1);at.setMonth(at.getMonth()+i);at.setDate(day);
      if(at.getDate()===day && at.getTime()>=today)return at.getTime();
    }
    return null;
  }
  // "Friday the 12th" names one date. They must agree.
  const both=s.match(new RegExp(`^(?:the |this |next )?(${WEEKDAY}) (?:the )?(${DATE_NUMBER}|${ORDINAL})$`));
  if(both){
    const at=spokenDay('the '+both[2],now);
    return at!=null && new Date(at).toLocaleDateString('en-US',{weekday:'long'}).toLowerCase()===both[1] ? at : null;
  }
  s=s.replace(/^(?:this )?coming /,'').replace(/^(?:the )?(end of) (?=week|month)/,'$1 the ').replace(/^the (?=end|\d)/,'')
    .replace(new RegExp(`^(${MONTH}) the `),'$1 ').replace(/twenty-/,'twenty ').replace(/thirty-/,'thirty ');
  if(/^an? couple of /.test(s))s=s.replace(/^an? couple of /,'2 ');
  if(/^an? few /.test(s))s=s.replace(/^an? few /,'3 ');
  s=s.replace(/^in an? couple of /,'in 2 ').replace(/^in an? few /,'in 3 ');
  if(/^(?:\d|an?\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\w ]*(?:day|week|month)s?$/.test(s))s='in '+s;
  const later=s.match(/^(\w+) next week$/);
  if(later){
    // Weeks start on Monday, as people say "next week".
    const monday=assistantAddCalendarDays(today,8-(new Date(today).getDay() || 7));
    const names=['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
    return names.includes(later[1]) ? assistantAddCalendarDays(monday,names.indexOf(later[1])) : null;
  }
  const day=assistantParseDue(s,now);
  // "March 5" is the next one, also when this year's has passed.
  if(day!=null && day<today && !/\d{4}/.test(s)){
    const next=new Date(day);
    next.setFullYear(next.getFullYear()+1);
    return next.getTime();
  }
  // Nobody calls tomorrow "next Thursday".
  if(/^next \w+day$/.test(s) && day===assistantAddCalendarDays(today,1))return assistantAddCalendarDays(today,8);
  return day;
}

// Read a phrase that holds only a day and/or a time of day. Returns
// {day, minute, bound, part, said}. `guessedDay` marks a day nobody said, and
// `near` is the current minute of an item that is being moved.
export function readWhen(text,now,{near=null,repeats=false,evening=false}={}){
  let rest=tidy(text);
  if(!rest || !WHOLE.test(rest))return null;
  const said=rest.toLowerCase(), out={day:null,minute:null,bound:null,part:null,said};
  const take=re=>{
    const match=rest.match(new RegExp(`(?:^|\\s)(${re})(?=,?\\s|$)`,'i'));
    if(!match)return null;
    rest=(rest.slice(0,match.index)+' '+rest.slice(match.index+match[0].length)).replace(/\s+/g,' ').replace(/^[ ,]+|[ ,]+$/g,'');
    return match[1].toLowerCase();
  };
  const delay=take(UNIT.delay);
  if(delay){
    const minutes=assistantParseDuration(delay.slice(3).replace(/^a couple of/,'2').replace(/^a few/,'3'));
    if(rest || !minutes)return null;
    const at=new Date(now+minutes*60000);
    return {...out,day:assistantDayBase(at.getTime()),minute:at.getHours()*60+at.getMinutes(),delay:true};
  }
  const part=take(`(?:${UNIT.day})\\s${PART}`);
  if(part){
    out.part=part.match(/\w+$/)[0];
    rest=(part.slice(0,-out.part.length-1)+' '+rest).trim();
  }else{
    const alone=take(UNIT.part);
    if(alone){
      out.part=alone==='tonight'?'night':alone.match(/\w+$/)[0];
      if(/^(?:tonight|this )/.test(alone))out.day=assistantDayBase(now);
    }
  }
  const day=take(UNIT.day);
  if(day){
    if(out.day!=null)return null;
    out.day=spokenDay(day,now);
    if(out.day==null)return null;
    if(/^by /.test(day))out.by=true;
  }
  const range=take(UNIT.range);
  if(range){
    const [from,to]=range.replace(/^(?:from|between|at)\s/,'').split(/\s(?:to|until|till|and|-)\s/);
    const span=readRange(from,to,{today:out.day==null || out.day===assistantDayBase(now),now,part:out.part});
    if(!span)return null;
    out.length=span[1]-span[0];
    rest=('at '+Math.floor(span[0]/60)%24+':'+String(span[0]%60).padStart(2,'0')+' '+rest).trim().replace(/^at (\d):/,'at 0$1:');
  }
  const clock=take(UNIT.clock);
  if(clock){
    const read=readClock(clock);
    if(!read)return null;
    const today=assistantDayBase(now);
    const part=out.part || (evening && read.minute>=300 ? 'evening' : null);
    // A new time without AM or PM is the one closest to the time it has now.
    // Far from it, the usual half of the day is the better guess.
    const close=near!=null && !read.sure && !part
      ? [read.minute,read.minute+720].filter(minute=>minute>=(near<480 ? 300 : 420) && Math.abs(minute-near)<=240).sort((a,b)=>Math.abs(a-near)-Math.abs(b-near))[0] : null;
    out.minute=close ?? settleClock(read,{today:near==null && !repeats && (out.day==null || out.day===today),now,part});
    out.bound=clock.match(/^(by|before|after)\s/)?.[1] || (out.by ? 'by' : null);
    // "Tonight at 1" and "Friday night at 12" are in the early hours after it.
    const at=new Date(now), passed=at.getHours()*60+at.getMinutes();
    if(out.part==='night' && out.day!=null && out.minute<300 && !(out.day===today && passed<300))out.day=assistantAddCalendarDays(out.day,1);
    out.part=null;
    // "Wednesday at 8", said on a Wednesday at 10, is the next one.
    if(out.day===today && out.minute<=passed && new RegExp(`^(?:on |by |for |until |till )?${WEEKDAY}$`).test(day || ''))out.day=assistantAddCalendarDays(today,7);
    if(out.day==null){
      // A time alone is the next one: today, or tomorrow once it has passed.
      out.day=out.minute>passed ? today : assistantAddCalendarDays(today,1);
      out.guessedDay=true;
    }
  }
  if(rest)return null;
  if(out.part && out.day==null){
    const at=new Date(now), over=at.getHours()*60+at.getMinutes()>=PARTS[out.part][1]-30;
    out.day=assistantAddCalendarDays(assistantDayBase(now),over?1:0);
  }
  return out;
}

const LATE=/\b(?:party|dinner|supper|movie|cinema|concert|show|drinks|date|bedtime|gig|theat(?:er|re)|iftar|restaurant|table|reservation|night out|bbq|barbecue)\b/i;
const NOT_DATES=/\b(?:and|or|the|black|good|casual|cyber|super|fat|ash|palm|easter|taco|giving|world|happy|every|each|high)$/i;
// Split "Buy eggs tomorrow at 5 PM" into its title and its time. A title that
// would lose its meaning stays whole.
export function splitWhen(text,now,{anywhere=false,repeats=false,accept=()=>true}={}){
  const clean=tidy(text), keep={title:clean,when:null};
  const fits=(title,phrase,more='')=>{
    if(!/[\p{L}\p{N}]/u.test(title) || NOT_DATES.test(title) || /^(?:watch|read|see|listen to|play|at|on|by|in|for)$/i.test(title))return null;
    const when=readWhen(phrase,now,{repeats,evening:LATE.test(title+more)});
    return when && accept(when) ? {title:(title+(more?' '+more:'')).replace(/[ ,]+$/,''),when} : null;
  };
  // Take the longest ending that is only a day or a time.
  for(const gap of clean.matchAll(/,?\s/g)){
    const phrase=clean.slice(gap.index+gap[0].length);
    if(!gap.index || !WHOLE.test(phrase))continue;
    const found=fits(clean.slice(0,gap.index),phrase);
    if(found)return found;
  }
  if(!anywhere)return keep;
  const head=clean.match(HEAD), middle=head ? null : clean.match(MIDDLE);
  return head && fits(head[2],head[1]) || middle && fits(middle[1],middle[2],middle[3]) || keep;
}

const LENGTH=new RegExp(`\\s(?:for|lasting|takes|taking)\\s(half an hour|an hour and a half|${MANY}\\s(?:and a half\\s)?(?:minutes?|mins?|hours?|hrs?)(?:\\s(?:and\\s)?(?:a half|${MANY}\\s(?:minutes?|mins?)))?)(?=\\s|$)`,'i');
export function splitLength(text){
  const match=text.match(LENGTH);
  const minutes=match && assistantParseDuration(match[1].replace(/^a couple of/i,'2'));
  if(!minutes)return {text,minutes:null};
  return {text:(text.slice(0,match.index)+text.slice(match.index+match[0].length)).trim(),minutes};
}

const DAYS_LIST=`${WEEKDAY}s?(?:(?:,\\s|\\sand\\s|,\\sand\\s)${WEEKDAY}s?)*`;
const MONTH_DATE=`(?:the )?(${DATE_NUMBER}|${ORDINAL})`;
const MONTH_DAY=new RegExp(`^(?:on )?${MONTH_DATE} (?:day )?of (?:every|each|the) month$|^(?:every|each) month on ${MONTH_DATE}$|^monthly on ${MONTH_DATE}$`,'i');
const REPEAT=`(?:(?:on )?(?:the )?(?:${DATE_NUMBER}|${ORDINAL}) (?:day )?of (?:every|each|the) month|(?:(?:every|each) month|monthly) on (?:the )?(?:${DATE_NUMBER}|${ORDINAL})|(?:on )?${WEEKDAY}(?:(?:, and |, | and | )${WEEKDAY})+|(?:${MANY}|once|twice)(?:\\stimes)?\\s(?:a|per|every)\\s(?:day|week)|(?:every|each)\\s(?:other\\sday|(?:other|second)\\s${WEEKDAY}|(?:(?:\\d|other|two|three|four|five|six)\\s)?months?|day|week|(?:weekday|${WEEKDAY})\\s${PART}|weekday|weekend|${PART}|(?:\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\\sdays|(?:\\d{1,2}|two|three|four|five|six|eight|ten|twelve)\\sweeks|${DAYS_LIST})|daily|weekly|monthly|on\\s(?:weekdays|weekends|${WEEKDAY}s(?:\\sand\\s${WEEKDAY}s)*))`;
const REPEAT_TAIL=new RegExp(`^(.+?),?\\s(${REPEAT})$`,'i');
const REPEAT_HEAD=new RegExp(`^(${REPEAT}),?\\s(?:to\\s)?(.+)$`,'i');
// Rhythms Tings cannot keep must not turn into part of a name.
export const UNREAD_REPEAT=/\b(?:every|each) (?:(?:\w+ )?(?:hours?|minutes?)|(?:(?:week ?)?day|week|month|morning|afternoon|evening|night|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s? .+|(?:first|second|third|fourth|last|other) .+|\d+(?:st|nd|rd|th)\b.*|quarter|year|\d+ (?:days|weeks|months|years))$|\b(?:twice|\w+ times) (?:every|each) (?:\d+|other|\w+) (?:days?|weeks?|months?)$|\b(?:quarterly|yearly|annually)$/i;
export const REPEAT_HELP='I can’t repeat something that way. Try every Monday, every 2 weeks or every month.';
// "Journal every evening" -> title Journal, once a day, in the evening.
export function splitRepeat(text,{anywhere=false}={}){
  let title, phrase, match=text.match(REPEAT_TAIL);
  if(match)[,title,phrase]=match;
  else if(anywhere && (match=text.match(REPEAT_HEAD)))[,phrase,title]=match;
  if(!match)return {title:text,repeat:null};
  // "Once every 3 days" is every 3 days. "Twice every 3 days" is more than Tings can keep.
  if(/^(?:every|each) /i.test(phrase)){
    title=title.replace(/ once$/i,'');
    if(/ (?:twice|\w+ times)$/i.test(title))return {title:text,repeat:null};
  }
  const said=phrase.toLowerCase();
  const date=said.match(MONTH_DAY)?.slice(1).find(Boolean);
  if(date){
    const day=parseInt(date,10) || assistantParseOrdinal(date.replace('-',' '));
    return day>=1 && day<=31 ? {title:title.trim(),repeat:{timesPerPeriod:1,periodDays:30,monthDays:[day]}} : {title:text,repeat:null};
  }
  const listed=said.match(new RegExp(`^(?:on )?(${WEEKDAY}(?:(?:, and |, | and | )${WEEKDAY})+)$`));
  if(listed)return {title:title.trim(),repeat:assistantParseRhythm('every '+listed[1].split(/, and |, | and | /).join(' and '))};
  // Tings counts days, so a month is every 30 of them. The reply says so.
  const months=said.match(/^(?:every|each) (?:(\w+) )?months?$|^monthly$/);
  if(months)return {title:title.trim(),repeat:{timesPerPeriod:1,periodDays:30*(months[1]==='other' ? 2 : months[1] ? assistantParseNumberPhrase(months[1]) : 1)}};
  const other=said.match(/^(?:every|each) (?:other|second) (\w+day)$/);
  if(other)return {title:title.trim(),repeat:{timesPerPeriod:1,periodDays:14,weekdays:assistantParseRhythm('every '+other[1]).weekdays}};
  const rhythm=assistantParseRhythm(phrase.replace(new RegExp(`(day) ${PART}$`,'i'),'$1'));
  if(!rhythm || !rhythm.timesPerPeriod || !rhythm.periodDays)return {title:text,repeat:null};
  return {title:title.trim(),repeat:{...rhythm,part:phrase.toLowerCase().match(new RegExp(`(?:every|each) (?:\\w+ )?(${PART})$`))?.[1] || null}};
}

// ----------------------------------------------------------- speaking them back

export function sayClock(minute){
  const wrapped=((Math.round(minute)%1440)+1440)%1440;
  if(wrapped===0)return 'midnight';
  if(wrapped===720)return 'noon';
  const hour=Math.floor(wrapped/60)%12 || 12, rest=wrapped%60;
  return hour+(rest?':'+String(rest).padStart(2,'0'):'')+(wrapped>=720?' PM':' AM');
}
export function sayDay(day,now){
  const days=Math.round((assistantDayBase(day)-assistantDayBase(now))/86400000);
  if(days===0)return 'today';
  if(days===1)return 'tomorrow';
  if(days===-1)return 'yesterday';
  const at=new Date(day), weekday=at.toLocaleDateString('en-US',{weekday:'long'});
  if(days>1 && days<7)return weekday;
  return weekday+', '+at.toLocaleDateString('en-US',{month:'long',day:'numeric',...(at.getFullYear()===new Date(now).getFullYear()?{}:{year:'numeric'})});
}
export function sayList(parts){
  if(parts.length<2)return parts[0] || '';
  return parts.slice(0,-1).join(', ')+' and '+parts[parts.length-1];
}
export function sayLength(minutes){
  const total=Math.max(0,Math.round(minutes)), hours=Math.floor(total/60), rest=total%60;
  const text=[hours && hours+(hours===1?' hour':' hours'), rest && rest+(rest===1?' minute':' minutes')].filter(Boolean).join(' ');
  return text || 'no time';
}
// "tomorrow at 5 PM", "Friday morning", "tonight", "tomorrow by noon".
export function sayWhen(when,now){
  const day=sayDay(when.day,now);
  // Midnight belongs to two days. Name the evening before it.
  if(when.minute===0 && !when.bound && day==='tomorrow')return 'tonight at midnight';
  if(when.minute!=null)return day+' '+(when.bound==='after'?'after':when.bound?'by':'at')+' '+sayClock(when.minute);
  if(!when.part)return day;
  if(day==='today')return when.part==='night'?'tonight':'this '+when.part;
  return day+' '+when.part;
}
