// One change to one saved item, in any word order: "bump pay rent up to high
// priority", "the report's going to take two hours". It finds the item, takes out
// the one thing that is new, and looks at every word that is left. All of them
// must be harmless, or the change is only offered, never made.
import {dayPart, phrases, plainWords, readWhen, tidy} from './words.js';
import {nearItems} from './near.js';

const {DAY,PART,CLOCK_ANY,MANY}=phrases;
// Words that carry no meaning of their own next to an item and its change.
const GLUE=new Set(('it its it\'s a an the this that these those my our i i\'m i\'d i\'ll i\'ve we we\'re we\'ll we\'d me us to for of on in at by with from as and so then just now also too will would like want need needs have has had got get gets getting '
  +'go going goes gonna be is are was should should\'ve supposed can could do doing does did let let\'s please set put make move push pull slide shift bump bring switch change turn update adjust reschedule postpone delay '
  +'extend shorten lengthen cut reduce raise lower increase decrease keep leave file tag label mark schedule plan give take takes taking book add start starts work time times date day slot one thing task habit event item appointment '
  +'meeting reminder up down back over out off ahead around about only until till instead again actually really thank thanks okay oh well already finally goal entry visit session whole full place location topic category list instead long length '
  +'duration frequency from onto under into happen happens repeat every there you that\'s moved changed pushed been gotten prefer rather use more allowed hours name having wait waits due ready fix enough fine okay works drop').split(' '));
// Said about something that may not be so. Such a sentence changes nothing.
const MAYBE=/\b(?:(?:don't|do not|never) (?:you |ever )?(?:mark|move|delete|cancel|remove|change|skip|push|touch|do|make|set|put|tick|check|cross|let|hide|snooze)|i (?:don't|do not) want|maybe|perhaps|might|may|should i|could i|shall i|wonder|wondering|what if|if|unless|whether|thought|almost|nearly|forgot|didn't|did not|haven't|don't know|not sure|except|but|or|hope|hopefully|wish|why|who|what|when|where|how|did you|have you|are we|are you|do you|is it|is there)\b/;
const LENGTH=`(?:${MANY}|half an?)(?: and a half)? (?:minutes?|mins?|hours?|hrs?)(?: and (?:a half|${MANY} (?:minutes?|mins?)))?|(?:a )?(?:full|whole) hour|half hour`;
const WEEKDAYS='(?:mon|tues|wednes|thurs|fri|satur|sun)days?';
const OFTEN=`(?:every (?:other |single )?(?:day|week|month|weekday|weekend|${WEEKDAYS})(?:(?:,| and|, and) ${WEEKDAYS})*|daily|weekly|monthly|(?:once|twice|\\w+ times) (?:a|per|each|every) (?:day|week|month)|\\w+ days (?:a|per) week|on (?:weekdays|weekends|${WEEKDAYS}(?:(?:,| and|, and)? ${WEEKDAYS})+))`;
const RANK='(?:(?:really |very |super |so |pretty |more |most )?(?:urgent|critical|important)|(?:the |a )?(?:very )?(?:highest|high|top|lowest|low|normal|medium|someday) priority|priority (?:to |is |of )?(?:highest|high|top|lowest|low|normal|medium|urgent))';
const escape=text=>text.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const topics=()=>(sortSettings?.topics || []).map(topic=>typeof topic==='string' ? topic : topic?.name).filter(Boolean);
const places=()=>(sortSettings?.locations || []).map(place=>place?.name).filter(Boolean);
const named=list=>list.length ? list.map(escape).sort((a,b)=>b.length-a.length).join('|') : '(?!)';

const rank=text=>/urgent|critical/.test(text) ? 'urgent' : /highest|top/.test(text) ? 'urgent' : /lowest|low/.test(text) ? 'low priority' : /normal|medium/.test(text) ? 'normal priority' : /someday/.test(text) ? 'someday' : 'high priority';
const amount=text=>text.replace(/^(?:a )?(?:full|whole) hour/,'an hour').replace(/^half hour/,'half an hour');

// What the sentence does, once the item is "it". Each row takes its words out.
function find(s,now,kind){
  const out={act:null,values:[],when:null}, use=(re,run)=>{
    const hit=s.match(re);
    if(!hit || run(hit)===false)return false;
    s=(s.slice(0,hit.index)+' '+s.slice(hit.index+hit[0].length)).replace(/\s+/g,' ').replace(/^(?! )/,' ').replace(/(?<! )$/,' ');
    return true;
  };
  const value=words=>{out.values.push(words);}, act=(name,words)=>{out.act ||= {name,words};};
  // "From mornings to evenings", "not noon", "instead of three": only the new one counts.
  if(!new RegExp(` from ${CLOCK_ANY} to ${CLOCK_ANY} `).test(s) || / (?:move|moved|change|changed|switch|push|shift|bump|reschedule|slide) /.test(s))use(new RegExp(` from (?:the )?(?:${DAY}|${CLOCK_ANY}|${PART}s?|daily|weekly|monthly|\\w+ (?:minutes?|hours?)|\\w+ priority)(?= to )`),()=>{});
  use(new RegExp(` (?:,? ?(?:and )?not (?:on |at )?|(?:instead of|rather than) (?:on |at |the )?)(?:${DAY}|${CLOCK_ANY}|${PART}s?|once|twice|daily|weekly|monthly|\\w+)(?: times)?(?: an?y? ?more)? $`),hit=>!/not (?:important|urgent|today|tonight|now|yet|done|finished|doing|going|it) $/.test(hit[0]));
  use(new RegExp(` (?:,? ?(?:and )?not (?:on |at |in the )?|(?:instead of|rather than) (?:on |at |the |in the )?)(?:${LENGTH}|${RANK}|${DAY}|${CLOCK_ANY}|${PART}s?)(?= )`),hit=>!/not (?:important|urgent|today|tonight|now) $/.test(hit[0]+' '));
  use(/ (?:any ?more|from now on|going forward|for now|right now|altogether|completely|entirely|for good|permanently) (?=$)/,()=>{});

  if(use(/ (?:(?:i |we )?(?:don't|do not|doesn't) (?:need|have|want)|(?:has |with )?no|remove|clear|delete|drop|take off|get rid of|without)(?: (?:a|the|any|its))? (?:due date|deadline|due)(?: (?:on|for|from|of))? /,()=>{}))act('clear','clear the deadline');
  if(use(/ (?:stop reminding me(?: about| of)?|(?:turn|switch) off (?:the |my )?(?:reminders?|notifications?|alerts?)(?: (?:for|on|about))?|(?:don't|do not) remind me(?: about)?) /,()=>{}))act('quiet','turn off reminders');
  if(use(/ (?:remind me(?: about| of| to do)?|(?:give|send) me (?:a|an) (?:heads up|reminder|nudge|alert)(?: about| for)?|(?:set|add|put|create)(?: up)? (?:a |an )?(?:reminder|alert)(?: for| on| about)?|(?:alert|notify) me(?: about)?) /,()=>{})){
    act('remind','remind me');
    use(new RegExp(` ((?:${LENGTH}|(?:${MANY}) days?|(?:the )?(?:day|night|morning|evening)) (?:before|ahead|early))(?:hand)?(?: of)?(?= )`),hit=>{out.ahead=amount(hit[1]).replace(/ (?:ahead|early)$/,' before');});
  }
  // "Needs to be done by noon" is a deadline, not news.
  use(/ (?:needs? to|has to|have to|must|should|can) be (?:done|finished|submitted|completed?|in|ready|paid|sent|returned)(?= )/,()=>{});
  if(use(/ (?:mark(?:ed)?|tick(?:ed)?|check(?:ed)?|cross(?:ed)?|count|log)(?: (?:it|that|this|them))*(?: one)?(?: as)? (?:off|done|complete|completed|finished)(?: (?:the|my) list)? /,()=>{})
    || use(/ (?:is|are|was|were|got|all|i'm|i am|i've|i have|i|we|just|already|finally)(?: now| all| just| already| finally)* (?:done|finished|completed?|returned|submitted|paid|sent|sorted|handled|taken care of|did|booked|bought|watered|called|dropped off|made)(?: with)? /,()=>{})
    || use(/ (?:done|finished)(?: with)? (?=it )/,()=>{}))act('done','mark it done');
  if(use(/ (?:delete|erase|scrap|trash|ditch|get rid of|(?:take|cross|get|drop) it off(?: of)?(?: (?:my|the) (?:list|calendar|schedule|plan|agenda))?|(?:i |we )?(?:don't|do not|no longer) need it) /,hit=>{out.off=/ off /.test(hit[0]);}))act('delete','delete it');
  else if(use(/ (?:remove|drop)(?= it (?!down |back |to ))/,()=>{}))act('delete','delete it');
  else if(use(/ (?:cancel|call off)(?: |$)| (?:is|got|was|has been)(?: been)? (?:cancell?ed|called off|off)(?: |$)/,()=>{}))act('cancel','cancel it');
  if(use(/ (?:skip|skipping|pass on|leave out|not going to|not doing|(?:i|we) (?:can't|cannot|won't|couldn't)(?: be able to)? (?:make(?: it to)?|do|go to|attend)|(?:there's |there is )?no(?= it )) /,()=>{})
    || use(/ (?:taking|take) (?:(?:a|the) )?(?:day |today |tomorrow )?off (?:from )?(?=it )/,hit=>{const day=hit[0].match(/today|tomorrow/);if(day)s=s.replace(/ $/,' '+day[0]+' ');})
    || use(/ not today /,()=>{s=s.replace(/ $/,' today ');}))act('skip','leave it out');
  if(use(/ (?:snooze|hide|pause) /,()=>{}))act('hide','snooze it');

  if(use(/ (?:call|name) it (.+?) instead (?=$)/,hit=>{out.title=hit[1];}) || use(/ rename it (?:to |as )?(.+?) (?=$)/,hit=>{out.title=hit[1];})){
    out.act={name:'rename',words:'rename it to '+out.title};
    return {...out,left:[]};
  }
  use(/ (?:not|isn't|aren't|n't)(?: (?:that|very|so|really|all that))* (?:important|urgent)(?: lower the priority)? /,()=>value('make it low priority'));
  if(!out.values.length)use(new RegExp(` (?:at |as |to |with )?(?:${RANK})(?= )`),hit=>value('make it '+rank(hit[0])));
  use(new RegExp(` (?:to |down to |up to |only )?(${OFTEN})(?= )`),hit=>{if(out.act)return false;value('make it '+hit[1].replace(/ every single/,' every').replace(/^(\w+) days (?:a|per) week/,'$1 times a week').replace(/^on (?=\w+days?\b.*\w+day)/,'every ').replace(/(day) (?=\w+day)/g,'$1 and '));});
  use(new RegExp(` (?:back|later|earlier|forward|up|out|ahead|sooner)(?: by)? (${LENGTH}|(?:${MANY}) (?:days?|weeks?))(?= )| (${LENGTH}|(?:${MANY}) (?:days?|weeks?)) (back|later|earlier|forward|sooner|ahead)(?= )`),hit=>{
    const early=/ (?:earlier|forward|up|sooner|ahead) /.test(hit[0]+' ');
    value('move it '+amount(hit[1] || hit[2])+(early ? ' earlier' : ' later'));
  });
  use(new RegExp(` (${LENGTH}) (longer|more|extra|shorter|less)(?= )| (add|another|extra|additional) (?:an? )?(${LENGTH})(?= )`),hit=>value('make it '+amount(hit[1] || hit[4])+(/short|less/.test(hit[2] || '') ? ' shorter' : ' longer')));
  use(new RegExp(` (?:(?:under|in|into|with|as)(?: the| my)? |(?:to|on)(?: the| my)? (?=[\\w ]+? (?:topic|category|tag|list)\\b))(${named(topics())})(?: (?:topic|category|tag|list))?(?= )`),hit=>{
    const topic=topics().find(row=>row.toLowerCase()===hit[1]);
    if(!topic || places().some(row=>row.toLowerCase()===hit[1]) && / at /.test(hit[0]))return false;
    value('add the '+topic+' topic');
  });
  use(new RegExp(` (?:(?:at|to|in|is)(?: the| my)? )(${named(places())})(?= )`),hit=>value('put it at '+places().find(row=>row.toLowerCase()===hit[1])));
  // A day or a time, the longest run of words that is only that.
  const words=s.trim().split(' ');
  search:for(let size=Math.min(9,words.length);size>0;size--)for(let at=0;at+size<=words.length;at++){
    let said=words.slice(at,at+size).join(' ');
    if(new RegExp(`^(?:to|at|for|until|till) ${CLOCK_ANY}$`).test(said))said=said.replace(/^\w+ /,'at ');
    const bare=said.replace(/^(?:to|till?|until|for|on) (?=\S)/,''), when=/^(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)(?: \w+)?$/.test(bare) && !/^(?:at|by) /.test(said) ? null : readWhen(bare,now);
    if(!when)continue;
    out.when={text:bare.replace(/ that same day$/,''),when};
    s=' '+[...words.slice(0,at),...words.slice(at+size)].join(' ')+' ';
    break search;
  }
  if(out.when)use(/ (?:that |the )?same (?:day|time) /,()=>{});
  // "To evenings", "at night": hours for every time it happens.
  if(!out.when || !out.act && /^(?:in the |at )?(?:morning|afternoon|evening|night)$/.test(out.when.text))use(/ (?:to|in|into|for|at|during)?(?: the)? ?(morning|afternoon|evening|night)s?(?= )/,hit=>value('do it '+(hit[1]==='night' ? 'at night' : 'in the '+hit[1])));
  if(!out.values.length)use(new RegExp(` (?:to |for |about |around |only )?(${LENGTH})(?= )`),hit=>value('set it to '+amount(hit[1])));
  out.left=s.trim().split(' ').filter(word=>word && !GLUE.has(word));
  return out;
}

// {hids, words, sure, item}: the item, and the change said about "it". `sure` is
// false when a word was left over, the name only sounded alike, or it was "maybe".
// `locked` is the item in use when the sentence names none.
export function readChange(text,data,now,{locked=null,rows=data}={}){
  const clean=dayPart(tidy(text).toLowerCase().replace(/\b(today|tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day)'s\b/g,'$1')).replace(/\b(this (?:morning|afternoon|evening)|tonight) today\b/g,'$1').replace(/[“”",;:!?]+/g,' ').replace(/\.(?=\s|$)/g,' ').replace(/\s+/g,' ').trim(), tokens=clean.split(' ');
  if(tokens.length>24)return null;
  const near=nearItems(clean,data,5), top=near[0];
  const rivals=top ? near.filter(row=>row.score>top.score-.12) : [];
  if(!top && !locked)return null;
  let s;
  if(top){
    // The words of the name become "it", also "call" in "call mom".
    const own=plainWords(top.name), hits=new Set(top.words), is=i=>hits.has(plainWords(tokens[i])[0]) || tokens[i] && plainWords(tokens[i]).length>1 && plainWords(tokens[i]).some(word=>hits.has(word));
    const first=tokens.findIndex((word,i)=>is(i));
    if(first<0)return null;
    let from=first, to=first;
    for(let i=first+1;i<tokens.length && i<=to+3;i++)if(is(i) || own.includes(plainWords(tokens[i])[0]))to=i;
    for(let i=first-1;i>=0 && i>=from-2;i--)if(own.includes(plainWords(tokens[i])[0]))from=i;else if(!/^(?:the|my|our|a|with)$/.test(tokens[i]))break;
    const end=/'s$/.test(tokens[to]) ? ' is' : '';
    s=' '+[...tokens.slice(0,from),'it'+end,...tokens.slice(to+1)].join(' ')+' ';
  }else s=' '+clean+' ';
  s=s.replace(/ (?:the |my |our |that |this )+it(?= )/g,' it').replace(/ it (?:one|thing|task|habit|event|appointment|meeting|item|reminder|class|session)(?= )/g,' it ').replace(/\s+/g,' ');
  // "I walked this morning": the name itself says it is done.
  const did=top && /^i(?:'ve| have)?(?: (?:just|already|finally|also))* \S+(?: |$)/.test(clean) && tokens.some((word,i)=>new Set(top.words).has(plainWords(word)[0]) && /(?:ed|ought|aid|ent|ade|ook|an|one)$/.test(word) && /^(?:i|i've|have|just|already|finally|also)$/.test(tokens[i-1] || ''));
  if(did)s=' mark it done'+s;
  const {act,values,when,left,ahead,off}=find(s,now);
  const hids=(top ? rivals : [{hid:locked}]).map(row=>row.hid), h=rows.find(row=>row.hid===hids[0]), event=!!h?.appointment;
  const past=when && when.when.day<assistantDayBase(now), at=when && /^at /.test(when.text) ? when.text : when && when.text;
  let words=null, clash=false;
  if(act){
    // A day is left out as a whole, also "tomorrow morning".
    const on=!when ? '' : ' '+(/^(?:skip|cancel|delete)$/.test(act.name) ? when.text.replace(/^(?:this (?:morning|afternoon|evening)|tonight)$/,'today').replace(/(?<=\w) (?:morning|afternoon|evening|night|at .+)$/,'') : when.text);
    clash=values.length>0;
    if(act.name==='done'){
      // Only a day that has been can be done.
      clash ||= Boolean(when && when.when.day>assistantDayBase(now));
      words='mark it done'+(past || when && /^(?:yesterday|today|this (?:morning|afternoon|evening))/.test(when.text) ? on : '');
      if(/^(?:this|today)/.test(when?.text || ''))words='mark it done';
    }else if(act.name==='skip' || off && when && !event || act.name==='cancel' && when && h?.type!=='task' && !event)words='leave it out'+(when ? on : ' today');
    else if(act.name==='cancel' || act.name==='delete')words=event && when ? 'cancel it'+(/^(?:today|tomorrow|on )/.test(when.text) ? on : ' on'+on) : act.words;
    else if(act.name==='hide')words='snooze it '+(when ? 'until'+on.replace(/^ (?:until|till|for) /,' ') : values[0]?.startsWith('set it to ') ? values.pop().replace('set it to','for') : 'until tomorrow'), clash=values.length>0;
    else if(act.name==='remind')words=ahead ? 'remind me '+ahead+on : when ? 'remind me'+on : null;
    else words=act.words;
  }else if(values.length===1 && !when)words=values[0];
  else if(when && !values.length)words=h?.type!=='task' && !event && /^(?:before|after|between|by)\b/.test(when.text) ? 'only '+when.text : 'move it '+(/^(?:at|by|before|after|in \d)/.test(at) ? '' : 'to ')+at.replace(/^(?:on|due) /,'');
  if(!words)return {hids,words:null,sure:false,name:top?.name,left,several:values.length>1 || values.length && when};
  // "Meeting with Omar at 2" has no word for a change, and may be another meeting.
  const plain=!act && !values.length && !/ (?:only|keep|schedule|move|push|pull|slide|shift|bump|bring|switch|change|reschedule|postpone|delay|put|set|make|moved|now|instead|wait|until|till|should|must|due|(?:has|have|needs?) to be|give|drop|update|adjust) /.test(s);
  const sure=!clash && !left.length && !MAYBE.test(s) && (top ? top.score>=.95 && rivals.length===1 && !top.weak?.length && !plain : true);
  return {hids,words,sure,name:top?.name,left,exact:top ? top.score>=.95 : true};
}

// "I won't make the dentist on Friday, can you move it to Monday": the first part
// says which item, the last part what to do with it.
const readAny=(text,now)=>{const words=text.split(' ');return words.some((word,at)=>[1,2].some(size=>readWhen(words.slice(at,at+size).join(' '),now)));};
const THEN=/^(.{3,}?),? (?:(?:so|and|then|but) )*(?:(?:can|could|would) you |you can |please |just )*((?:move|push|change|make|set|put|mark|tick|cross|check|skip|cancel|delete|remove|snooze|hide|reschedule|postpone) (?:it|that|this|them)\b.*|i (?:just |already |have )*(?:did|finished) (?:it|that)\b.*|(?:mark|tick|cross|check) .+ (?:off|done|finished|complete))$/i;
export function readTwo(text,data,now,options={}){
  const hit=tidy(text).match(THEN);
  if(!hit || /\b(?:don't|not|never|maybe|if|unless)\b/i.test(hit[2]) || /\b(?:don't|do not|never|maybe|if|unless|should i|did (?:you|i)|to|not|can't|cannot|won't|couldn't|will|would|could|can|should|must|might|i|we|you|he|she|they|and i|who)$/i.test(hit[1]))return null;
  const own=readChange(hit[2],data,now), [item,...others]=nearItems(hit[1],data,3);
  if(own?.words && own.sure)return own;
  if(!item || item.score<.95 || others.some(row=>row.score>item.score-.12))return null;
  const read=readChange(hit[2].replace(/^i (?:just |already |have )*(?:did|finished) (?:it|that)/i,'mark it done'),[],now,{...options,locked:item.hid,rows:data});
  if(!read?.words)return null;
  if(read.words==='snooze it until tomorrow' && readAny(hit[1],now))return {...read,sure:false,hids:[item.hid],name:item.name};
  if(read.words==='mark it done' && /\b(?:yesterday|last night)\b/i.test(hit[1]))read.words+=' yesterday';
  return {...read,hids:[item.hid],name:item.name};
}
