// Turn one spoken sentence into a new item without the optional model.
// A sentence this file does not understand returns null and nothing is saved.
import {dayLife, dayPart, phrases, readWhen, splitLength, splitRepeat, splitWhen, twoDays, sayClock, sayLength, sayList, sayWhen, tidy, PARTS, REPEAT_HELP, UNREAD_REPEAT} from './words.js';

const POLITE=/^(?:(?:hey |okay |ok )?tings(?: planner)?,? )?(?:(?:can|could|would|will) you (?:please )?|please |i(?:'d| would) like (?:you )?to (?=add|create|make|schedule|put|start|set|remind|book)|i want (?:you )?to (?=add|create|make|schedule|put|start|set|remind|book)|i need (?:you )?to (?=add|create|schedule|remind))?/i;
const LIST='(?:(?:shopping|grocery|groceries|chores?) list|shopping(?= ?$)|chores|errands|to[- ]?do(?:s| list)?|tasks?(?: list)?|list|reminders?(?: list)?|tings|planner)';
const NAMED='(?:called|named|titled|for|to|of|about|that says)';
const EVENT_NOUN=/\b(?:appointment|meeting|interview|class|lesson|party|birthday|wedding|flight|concert|conference|lunch|dinner|breakfast|brunch|game|match|call with|coffee with|reservation|checkup|check-up|one on one|one-on-one|lecture|seminar|workshop|exam|webinar|ceremony|play ?date|study group|(?<=\w )practice|rehearsal|recital|(?<=\w )visit)\b/i;
// These sentences ask about or change something that already exists.
const NOT_NEW=/^(?:know|see|hear|ask|check my|edit|change|move|reschedule|rename|delete|remove|find out|talk about|finish editing)\b/i;

const LIMIT_REST='(?:(?:at most |no more than |max(?:imum)? )?(?:once|twice|\\w+)(?: times)? (?:a|per|each|every) (?:day|week|month))';
// "I have a meeting with Ana tomorrow at 2" tells of something new. It needs a day.
const SOMETIME='(?:today|tonight|tomorrow|(?:on|at|next|this|in) .+|(?:mon|tues|wednes|thurs|fri|satur|sun)day\\b.*)';
const DOING={meeting:'Meet',seeing:'See',visiting:'Visit',calling:'Call',having:'',getting:'Get',hosting:'Host',attending:'',playing:'Play','going to':'Go to','picking up':'Pick up','flying to':'Fly to','driving to':'Drive to','travelling to':'Travel to','traveling to':'Travel to'};
const TOLD=new RegExp(`^(?:i|we)(?:'m|'re| am| are) (${Object.keys(DOING).join('|')}) (?:a |an |my |our )?(?!to )(.+ ${SOMETIME})$`,'i');
const RULES=[
  [new RegExp(`^(?:i|we)(?:'ve got| have got| have| got) (?:a |an |my |our )?(?!to |time\\b|any|nothing|no |been |free\\b|it\\b)(.+ ${SOMETIME})$`,'i'), 'told'],
  [new RegExp(`^there(?:'s| is| will be) (?:a |an )(.+ ${SOMETIME})$`,'i'), 'told'],
  [new RegExp(TOLD.source,'i'), 'told'],
  [/^wake me(?: up)? ((?:at|by|around|tomorrow|on) .+)$/i, 'task'],
  [new RegExp(`^(?:limit|cap|restrict|cut down(?: on)?|cut|reduce) (?:my |the )?(.+? to ${LIMIT_REST})$`,'i'), 'limit'],
  [/^((?:no more than|at most|max(?:imum)?(?: of)?) (?:once|twice|\w+(?: times)?) .+ (?:a|per|each|every) (?:day|week|month))$/i, 'limit'],
  [/^(?:add|create|make|start|set|new)(?: a| an)?(?: new)? limit(?: habit)?[:,]?(?: (?:called|named|for|on|of|to))? (.+)$/i, 'limit'],
  [/^(?:add|create|make|start|new)(?: a| an)?(?: new)? (?:stop|quit|avoid)(?:ping)? habit[:,]?(?: (?:called|named|for|of|to))? (.+)$/i, 'stop'],
  [/^remind (?:me|us) (?!(?:what|when|where|who|how|why|if|which)\b)(.+)$/i, 'task'],
  [/^(?:set up|arrange|organi[sz]e|plan) (?:a |an )((?:\w+ )?(?:call|chat|meeting|lunch|dinner|coffee|interview|appointment|date|one on one|one-on-one|visit|session|play ?date) (?:with|for|at|on|about)\b.+)$/i, 'event'],
  [/^(?:set|add|create|make)(?: me| up)? (?:a |an )?(?:new )?(?:reminder|alarm)(?: to| for| about)? (.+)$/i, 'task'],
  [/^(?:make|start|build|begin|create|track|add|set)(?: up)? (?:a |an )?(?:new )?(daily |weekly )?(?:habit|routine) (?:out )?(?:called|named|titled|for|to|of) (.+)$/i, 'habit'],
  [/^((?:start|begin|track) (?!an? (?:new )?(?:daily |weekly )?(?:habit|routine)\b).+ (?:daily|weekly|every .+|(?:once|twice|\w+ times) a (?:day|week)))$/i, 'habit'],
  [/^(?:start|begin) (\w+ing\b.*)$/i, 'habit'],
  [/^(?:make|start|build|begin|create|track|add|new|set up) (?:a |an )?(?:new )?(daily |weekly )?(?:habit|routine)[:,]? (.+)$/i, 'habit'],
  [new RegExp(`^(?:schedule|book|block(?: off| out)?|put|add|plan) (.+?) (?:on|in|to|into) (?:my |the |our )?(?:calendar|diary)\\b(.*)$`,'i'), 'event'],
  [new RegExp(`^(?:add|create|make|schedule|set up|book|plan|new)(?: me)? (?:a |an )?(?:new )?(?:event|calendar event)[:,]?(?: ${NAMED})? (.+)$`,'i'), 'event'],
  [/^(?:add|create|make|schedule|set up|book|new) (?:a |an )?(?:new )?((?:appointment|meeting)(?: (?:with|about|at|for|on)\b.+| .+)?)$/i, 'event'],
  [new RegExp(`^(?:add|create|make|new|capture|set)(?: me)? (?:a |an |another )?(?:new )?(?:task|to[- ]?do|chore|errand|deadline)[:,]?(?: ${NAMED})? (.+)$`,'i'), 'task'],
  [new RegExp(`^(?:add|put) (.+?) (?:to|on|onto|in|into) (?:my |the |our )?${LIST}\\b(.*)$`,'i'), 'task'],
  [/^(book (?:a |an |the |my )?(?:table|flights?|hotel|room|tickets?|train|car|taxi|cab|trip|holiday|vacation|restaurant)\b.*)$/i, 'any'],
  [/^(?:schedule|book|block(?: off| out)?) (?:a |an )?(.+)$/i, 'event'],
  [new RegExp(`^(?:set up|arrange|organi[sz]e|plan) (?:a |an )(.+ ${SOMETIME})$`,'i'), 'event'],
  [/^(?:i (?:really )?(?:need|have|want|ought|gotta|got)(?: got)? to|i've got to|i gotta|i must|i should|i can't forget to|don't forget to|don't let me forget to|make sure i|help me remember to|remember to|note to self,?(?: to)?) (.+)$/i, 'task'],
  [/^(?:add|create|new|capture|jot down|write down|note down) (?:a |an |another )?(.+)$/i, 'any'],
];
const NAMELESS=/^(?:add|create|make|new|start|schedule|capture|set)(?: up| me)? (?:a |an )?(?:new )?(daily |weekly )?(task|to[- ]?do|reminder|habit|event|appointment|meeting|note)$/i;

// "Add an urgent work task" says the priority and the topic before the name.
const RANKS={urgent:0,critical:0,'top priority':0,important:1,'high priority':1,'medium priority':2,'normal priority':2,'low priority':4,unimportant:4,'someday':5};
const escaped=text=>text.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const either=names=>names.sort((a,b)=>b.length-a.length).map(escaped).join('|');
const topicNames=()=>(sortSettings?.topics || []).map(topic=>typeof topic==='string' ? topic : topic?.name).filter(Boolean);
const placeRows=()=>(sortSettings?.locations || []).filter(place=>place?.id && place.name);
export function qualities(body){
  const found={topics:[]}, topics=topicNames(), rank=either(Object.keys(RANKS));
  const note=word=>{
    const q=word.toLowerCase();
    if(q in RANKS)found.priority=RANKS[q];
    else found.topics.push(topics.find(topic=>topic.toLowerCase()===q));
  };
  let rest=body;
  const lead=rest.match(new RegExp(`^(add|create|make|new|set|capture)( me)?( an?| another)?( new)? ((?:(?:${[rank,either(topics)].filter(Boolean).join('|')}),? (?:and )?)+)(?=(?:task|to[- ]?do|habit|event|reminder|chore|errand|item|appointment|meeting)\\b)`,'i'));
  if(lead){
    lead[5].trim().match(new RegExp(`${[rank,either(topics)].filter(Boolean).join('|')}`,'gi')).forEach(note);
    rest=[lead[1],lead[2],lead[3] && ' a',lead[4],' '].filter(Boolean).join('')+rest.slice(lead[0].length);
  }
  for(let turn=0;turn<3;turn++){
    const tail=rest.match(new RegExp(`^(.+?\\S),? (?:(?:(?:with|as|and|at)(?: an?)? )?(${either(Object.keys(RANKS).filter(name=>/priority/.test(name)))}|(?<=(?:as|and) )(?:urgent|critical|important))${topics.length ? `|(?:tagged|under|in(?: the)?|with the|to the)(?: topic| tag)? (${either(topics)}) (?:topic|tag|label)|(?:tagged|under)(?: the)? (${either(topics)})` : ''})$`,'i'));
    if(!tail)break;
    [tail[2],tail[3],tail[4]].filter(Boolean).forEach(note);
    rest=tail[1];
  }
  return {...found,body:rest};
}
// "Buy lightbulbs at the supermarket" with a saved Supermarket.
export function placed(name){
  const places=placeRows(), hit=places.length && name.match(new RegExp(`^(.+\\S) (?:at|in|from) (?:the |my |our )?(${either(places.map(place=>place.name))})$`,'i'));
  return hit ? {name:hit[1],place:places.find(place=>place.name.toLowerCase()===hit[2].toLowerCase())} : null;
}

// "Call mom starting next month" leaves "starting" behind once the date is out,
// and "call mom last Friday" leaves "last". The date then means something else.
const LOOSE=/(?:^|\s)((?:(?:but|and|or|only|just|not|even) )*(?:starting|beginning|from|until|till|since|except(?: for)?|excluding|without|unless|instead of|rather than|not|but|and|or|if|when|whenever|while|after|before|between|by|every|each|during|than|last|early|late|mid|past|previous|within|as of|any|some|most|my|our|your|the|an?|through|about|of|with|(?:it|that|this) to|from .+ to|for|at|(?:(?:\d+|one|two|three|four|five|six|seven|ten|few|other|every|each|next|last|this|that|same|all|the|in) )(?:days?|weeks?|months?)))$/i;
export const looseEnd=(text,title)=>{
  const end=title.match(LOOSE)?.[1];
  return end && !tidy(text).toLowerCase().endsWith(title.toLowerCase()) ? tidy(text).slice(tidy(text).toLowerCase().lastIndexOf(end.toLowerCase())) : null;
};
// "And tomorrow", "at 3 or 4" and "at 25" are times that were not read.
const UNREAD_TIME=new RegExp(`(?:^|\\s)((?:and|or|at|around|by|after|before|until|till|from) (?:${phrases.DAY}|${phrases.CLOCK_ANY}|\\d+)(?: (?:or|and|to) .+)?)$`,'i');
const LOOSE_START=/^((?:except|but|unless|and|or|not|until|till|from|since|if|when|instead)\b.*)$/i;
// The many ways to say the same new item: "put in a twenty minute break at
// eleven", "vet visit friday at two that'll take an hour". The day, the length and
// the topic come last, each with its usual word, and the rules above read them.
const LENGTH=`(?:half an hour|an hour and a half|(?:a )?half hour|(?:a )?(?:full|whole) hour|${phrases.MANY}(?: and a half)? (?:minutes?|mins?|hours?|hrs?)(?: (?:and )?(?:a half|${phrases.MANY} (?:minutes?|mins?)))?)`;
const length=text=>text.replace(/^(?:a )?half hour$/i,'half an hour').replace(/^(?:a )?(?:full|whole) hour$/i,'an hour').replace(/^a couple (?=hours|minutes)/i,'a couple of ');
const TAKES=new RegExp(`,? (?:and )?(?:it|that|this|which)?(?:'ll|'s| will| should| is)?(?: only| probably| usually| just| going to| gonna)* ?(?:takes?|taking|lasts?|lasting|be)(?: me)?(?: about| around| like| only| roughly| maybe)? (${LENGTH})(?=$|,| (?:on|at|every|by|tomorrow|today|tonight)\\b)`,'i');
const ABOUT=new RegExp(` for (?:about|around|like|roughly|maybe) (?=${LENGTH})`,'i');
const BARE_LENGTH=new RegExp(`(?<=\\S)(?<! (?:for|in|after|before|every|within|next|last|than|and|or|a|an|the|by|to|of|takes|lasting|taking|until|till|half|twenty|thirty|forty|fifty|about|around|only)),? (${LENGTH})$`,'i');
const FRONT_LENGTH=new RegExp(`^(add|schedule|book|set up|plan|block(?: off| out)?|create|arrange) (?:a |an |another )?(half[ -]hour|${phrases.MANY}[ -](?:minute|hour)) (?!before|after|later|earlier|more|less|to |of |on |for )(.+)$`,'i');
const TOPIC_LIST=/,? (?:to|on|in|onto|under|for|with)(?: my| the)? ([\w ]+?)(?: (?:list|topic|category|tasks|stuff|things|tag))?$/i;
export function asNew(text){
  let s=tidy(text)
    .replace(/^(?:i (?:need|want)|i'd like|i would like|give me|get me|can i (?:get|have)) (?:a |an |another )?(?:new )?(?:reminder|alarm|nudge) (?:to|for|about|that) (?:i (?:need|have) to )?/i,'remind me to ')
    .replace(/^(?:i (?:need|want)|i'd like|i would like|give me|can i (?:get|have)) (?:a |an |another )?(new )?(task|habit|event) /i,'add a $2 ')
    .replace(/^(?:(?:put|pencil|pop|stick|throw|squeeze|slot|fit)(?: me)? in|jot down|throw|stick|toss|pencil) (?=\S)/i,'add ')
    .replace(/^make (.+?) (?:into )?an? (daily|weekly)(?: habit| routine| thing)?$/i,'add a $2 habit called $1').replace(/^make (.+?) an? (weekday|weekend) (?:habit|routine)$/i,'add a habit called $1 every $2')
    .replace(new RegExp(`^add (${LENGTH}) of (.+)$`,'i'),(all,size,rest)=>{const often=rest.match(/^(.+?)( (?:every|each|daily|twice|once|on|today|tomorrow|tonight)\b.*)$/i);return 'add '+(often ? often[1]+' for '+length(size)+often[2] : rest+' for '+length(size));})
    .replace(new RegExp(`^(add a (?:daily|weekly) habit called )(${LENGTH}) of (.+)$`,'i'),'$1$3 for $2')
    .replace(/^(put|add) (.+?) (?:on|to|in|into|onto) (?:my |the )?(?:day|schedule|agenda|plan|plate)(?= |$)/i,'add $2')
    .replace(/^(?:put|set|have) (?:the |my )?(.+?) down as (an? (?:new )?(?:habit|task|event|reminder))\b/i,'add $2 called $1')
    .replace(/^(add|put) (?:the |my )?(.+?) as (an? (?:new )?(?:habit|task|event|reminder))\b/i,'add $3 called $2');
  // "Wash the car on Saturday, it's at home", "pay the bill, it's 15 minutes"
  const own=either(topicNames()) || '(?!)';
  s=s.replace(/\bits (?=(?:at|on|in|every|due|for|an?|by|\d+|health|work|home|high|urgent|important)\b)/gi,"it's ").replace(new RegExp(`\\bits (?=(?:${own})\\b|(?:${phrases.MANY}) (?:minutes?|hours?)\\b)`,'i'),"it's ")
    .replace(new RegExp(`,? (?:and )?(?:it's |that's |just |only )+(?:an? |for |my )?(${own})s?(?: (?:stuff|thing|task|errand|one|topic|list))?$`,'i'),(all,topic)=>' under '+topic).replace(new RegExp(`,? (?:and )?(?:it's|that's) an? (\\w+)$`,'i'),(all,word)=>{const topic=topicNames().find(name=>name.toLowerCase().replace(/s$/,'')===word.toLowerCase().replace(/s$/,''));return topic ? ' under '+topic : all;})
    .replace(/,? (?:and )?it's (?=(?:at|on|in|every|by|for) )/gi,' ')
    .replace(/,? (?:with )?no (?:due )?(?:date|deadline)(?: yet)?(?= |$)/i,'')
    .replace(/,? (?:and )?(?:make|mark|set) it (?:as )?(?:an? )?((?:high|top|low) priority|urgent|important)$/i,' as $1')
    .replace(/ (?:on|to|in) my habits?(?= |$)/i,'')
    .replace(/ ((?:every|each) (?:night|evening)) before (?:i go to )?(?:bed|sleep|bedtime)$/i,' $1').replace(/ ((?:every|each) morning) (?:before work|after breakfast|when i wake up|first thing)$/i,' $1');
  const habit=s.match(/^(?:i (?:want|need|would like) to |i'd like to |add |put )?(.+?),? (?:and )?make (?:it|that|this) (?:into )?a (?:daily )?habit$/i);
  if(habit)s='add a habit to '+habit[1].replace(/^start (?=\S)/i,'');
  if(!/^(?:add|create|make|new|set|start|track|begin|build|remind|schedule|book|block|plan|arrange|put|don't|make sure|i |we |wake|limit|note|capture)\b/i.test(s))return s;
  s=s.replace(/^add (?:something|a (?:quick |little |small )?thing|a quick one|one),? (?:to )?(?=(?!to my|for )\S+ \S)/i,'add ').replace(/^remind me for (?=(?:the|my) \S)/i,'remind me about ');
  s=s.replace(/ for (?=(?:tonight|this (?:morning|afternoon|evening))$)/i,' ');
  const turn=()=>{
    s=s.replace(/,? (?:and )?(?:it's|it is|that's|that is) (?:really |very |super |pretty )*(important|urgent|(?:a )?(?:high|top|low) priority)$/i,(all,rank)=>' as '+rank.replace(/^a /i,''))
      .replace(/,? (?:and )?remind me(?: (?:about|of) (?:it|that)| to do (?:it|that))?$/i,'')
      .replace(/,? (?:and )?remind me (?=(?:at|on|by|in|tomorrow|tonight|today|this)\b)/i,all=>/^.*\bremind me/i.test(all) && s.toLowerCase().startsWith('remind me') && s.toLowerCase().indexOf('remind me',1)<0 ? all : ' ')
      .replace(/,? (?:and )?(?:it's|it is|that's|it has to be|it needs to be|it should be) due (?:by |on )?(?=(?:the |next |this |end |tomorrow|today|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|in )\w*))/i,' due ')
      .replace(/ some ?time (?:this week|before the week(?:'s| is)? (?:out|over))(?= under |$)/i,' by the end of this week').replace(/ some ?time (?=today|tomorrow|next|this|on|in|before)/i,' ');
    s=s.replace(new RegExp(`,? (?:and )?it's (?:only |just |about )*(${LENGTH})(?= under |$)`,'i'),(all,size)=>' for '+length(size));
    const long=s.match(TAKES);
    if(long)s=s.replace(TAKES,' for '+length(long[1]));
    // "On Tuesday nights", "every weekday after work"
    s=s.replace(/ (?:on )?((?:mon|tues|wednes|thurs|fri|satur|sun)day) (morning|afternoon|evening|night)s\b/i,' every $1 $2')
      .replace(/ ((?:every|each) (?:week)?day|daily) ((?:before|after|first thing|when i) .+)$/i,(all,often,at)=>{const part=dayPart(at).match(/^(?:this (\w+)|(tonight))$/i);return part ? (/week/i.test(often) ? ' every weekday ' : ' every ')+(part[1] || 'night') : all;});
    s=s.replace(ABOUT,' for ').replace(/\b(\w+) days (?:a|per|each|every) week$/i,(all,count)=>/^(?:two|2)$/i.test(count) ? 'twice a week' : count+' times a week');
    const front=s.match(FRONT_LENGTH);
    if(front)s=`${front[1]} a ${front[3]} for ${length(front[2].replace('-',' ')).replace(/^(?!half)(.+ )(minute|hour)$/i,(all,count,unit)=>count+unit+(/^(?:an?|one|1) $/i.test(count) ? '' : 's'))}`;
    const bare=s.match(BARE_LENGTH);
    if(bare && / \S/.test(s.slice(0,bare.index)))s=s.slice(0,bare.index)+' for '+length(bare[1]);
    // "On errands due Saturday": the topic may come before the day.
    const mid=s.match(new RegExp(`^(.+?) (?:under|on|to my|in my|for my) (${either(topicNames()) || '(?!)'})(?: list)?( (?:by|due|on|at|for|today|tomorrow|tonight|this|next|every)\\b.+)$`,'i'));
    if(mid && !/^home$/i.test(mid[2]))s=mid[1]+mid[3]+' under '+mid[2];
    const topic=s.match(TOPIC_LIST), name=topic && topicNames().find(row=>row.toLowerCase()===topic[1].toLowerCase());
    const home=name && / (?:for|in|to|on) [\w ]+$/i.test(topic[0]) && !/ (?:my|the) | (?:list|topic|category|tasks|stuff|things|tag)$/i.test(topic[0]);
    if(name && (!home || /^ on /i.test(topic[0]) && !/^home$/i.test(name) || !/^(?:home|work|school|office|gym)$/i.test(name)) && !/ (?:under|tagged) /i.test(topic[0]))s=s.slice(0,topic.index)+' under '+name;
  };
  turn();turn();
  // Nobody means 8 in the morning with "every night at eight".
  return s.replace(new RegExp(`\\b((?:every|each) (?:night|evening),? at )((?:[5-9]|1[01]|five|six|seven|eight|nine|ten|eleven)(?::\\d\\d)?(?: (?:thirty|fifteen|forty[ -]five))?)(?! ?[ap]m|:| ?o'?clock)\\b`,'i'),'$1$2 pm')
    .replace(new RegExp(`^(.+) (at (?:[5-9]|1[01]|five|six|seven|eight|nine|ten|eleven)(?::\\d\\d)?(?: (?:thirty|fifteen|forty[ -]five))?) ((?:every|each) (?:night|evening))$`,'i'),'$1 $2 pm every day')
    .replace(/\s+/g,' ').trim();
}
// What a name never holds. It is a leftover of the sentence, or somebody talking
// to somebody else. Such a name is shown first, never saved on its own.
const ENDS_LOOSE=/(?:^| )(?:that|it's|that's|it|and|or|but|so|for|to|at|of|with|from|by|my|our|your|the|an?|about|around|only|just|sometime|if|when|because|is|are|was|be|then|also|instead|again|every|each|due|remind me|hour|hours|minutes?|sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i;
const TALKING=/\b(?:actually|wait|hold on|hang on|never ?mind|i mean(?:t)?|it's|that's|it'll|that'll|i'm|i'll|i've|i'd|we're|we'll|we've|he's|she's|they're|you're|you'll|you've|(?:can|could|would|will|did|do|are|have) you|(?:are|is|am|do|did|was|were) (?:we|i|it|they|he|she)|i forgot|(?:add|put|make|move|change|remind|do) (?:that|it|this|me)|don't|doesn't|didn't|can't|won't|isn't|because|only (?:when|if|on|between)|should be|needs? to be|(?:that|it|this) (?:is|takes|will|should|has)|(?<!thank )you|your|i (?:need|have|want|think|guess|just))\b/i;
const LONE=new RegExp(`^(?:(?:the )?(?:${phrases.DAY}|${phrases.PART}|day|week|${LENGTH}) (?:before|after|ahead|early)|(?:${phrases.DAY}|${phrases.PART}s?|${LENGTH})|(?:to|that|about|and|then|so|for|uh|um|[a-z0-9])\\b ?)+$`,'i');
const HAS_TIME=new RegExp(`\\b(?:${phrases.CLOCK_SURE}|(?:mon|tues|wednes|thurs|fri|satur|sun)days?(?: (?:morning|afternoon|evening|night)s?)?$|(?:today|tomorrow|tonight|yesterday)\\b(?! show)|(?:every|each) (?:day|week|month|night|morning|evening)|(?<=\\S )(?:daily|weekly)|(?:once|twice|\\w+ times) (?:a|per) \\w+)\\b`,'i');
// What stays in a name when something about it was not read.
const STRAY=new RegExp(`\\b(?:its|it is|no (?:date|deadline|rush)|(?:can|should|must|will|could|may|has to|have to|needs? to) (?:be|only)|(?:make|put|add|set|keep|hide) it|(?:has|have|had|got) (?:an?|to|the|been)|wants? (?:an?|to|me|us)|instead|rather than|(?:after|before) (?:work|school|lunch|dinner|breakfast|bed)|just|enough)\\b|\\b(?:hours?|minutes?|days?|weeks?) (?:before|after|ahead|earlier|later)\\b|\\b(?:when|if|while) (?:it|it's|the (?:weather|sun))\\b|^\\w+ (?:usually|always|never|sometimes|often|takes|likes|goes|gets|says|said|went|wants|got|is|was|will|comes|came|left|called|told) |(?<=\\S )(?:mon|tues|wednes|thurs|fri|satur|sun)days?\\b|^(?:for|from|with|at|on|by|of|and|or|but|because|is|are|need|needs|also|then|so) `,'i');
// `exact` is a name that was given as one: "a task called …", "remind me that …".
export const oddName=(name,exact)=>!name || !exact && (TALKING.test(name) || STRAY.test(name)) || ENDS_LOOSE.test(name) || LONE.test(name) || HAS_TIME.test(name) || name.split(' ').length>11;
// A name that is clearly something to do or to attend. Anything else said without
// "add" is offered, not added: "gimme the lowdown on tomorrow" is no task.
const CHORE=/^(?:see (?:the |a |my )?(?:doctor|dentist|gp|vet|optician|physio|nurse)|buy|grab|pick|order|put (?:up|together|away|out)|deal with|hoover|dust|mop|sweep|plan|ask|look into|look for|speak (?:to|with)|talk (?:to|with)|chase|hand in|throw (?:out|away)|set up|assemble|decorate|descale|defrost|trim|prune|cut|polish|donate|recycle|sell|post|mail|test|measure|research|compare|finali[sz]e|respond to|reply to|follow up|hire|rent|unpack|load|unload|refill|top up|fill|remove|change (?:the |my )?(?:\w+ )?(?:beds?|bedding|sheets|(?:light ?)?bulbs?|batter\w+|filters?|oil|tyres?|tires?|litter|nappy|diaper|towels|passwords?)\b|deliver|invite|host|prep|call|phone|ring|email|text|message|pay|book|clean|wash|fix|repair|return|send|print|visit|cook|bake|renew|sign|submit|write|get|take|go|do|meet|drop|collect|water|feed|finish|prepare|study|practi[cs]e|read|watch|check|replace|pack|wrap|clear|empty|mow|vacuum|iron|charge|cancel|file|apply|register|schedule|arrange|organi[sz]e|sort|tidy|back ?up|download|install|paint|plant|hang|move (?:the|my) car|review|update|learn|exercise|work|train|stretch|meditate|pray|journal|sleep|rest|walk|run|swim|cycle)\b/i;
// One verb alone is no errand: "compare Saturday and Sunday".
const HALF=/^(?:compare|plan|ask|test|measure|research|change|remove|fill|cut|load|post|mail|chase|sell|hire|host|rent|prep|look|speak|talk|put|set|follow|throw|hand|deal|respond|reply)(?:,? (?:(?:and|or|to|with|on) )?(?:today|tomorrow|tonight|\w+days?))*$/i;
export const clearlyNew=name=>!HALF.test(name) && (CHORE.test(name) || EVENT_NOUN.test(name)) && !/^\w+ (?:me|us)\b/i.test(name);
// A sentence that is only an errand: "buy bread", "fix the leaking tap". Nobody says
// it to ask or to change something, so it is added at once. Calls, messages and
// orders are asked about: a person may expect Tings to do them.
const ERRAND=/^(?:buy|grab|pick up|pay(?: off)?|clean(?: out| up)?|wash|fix|repair|return|renew|submit|cook|bake|mow|water|iron|hoover|dust|mop|sweep|tidy(?: up)?|organi[sz]e|sort(?: out)?|unpack|charge|replace|collect|drop off|post|feed|paint|trim|prune|empty|descale|defrost|donate|recycle|wrap|install|assemble|hang(?: up)?|put (?:up|together|away)|take out|sign|fill (?:in|out|up)|book|hand in|refill|check(?= (?:the |my )?\w+ (?:pressure|oil|level|batter\w+)\b)|cut(?= (?:the |my )?(?:grass|hedges?|lawn|nails|hair)\b)|write up|do(?= (?:the |my |some |our )?(?:laundry|dishes|washing(?: up)?|ironing|shopping|food shop|weekly shop|groceries|housework|taxes|tax return|vacuuming|hoovering|gardening|cleaning|recycling|bins|packing|homework)\b)) (?!it\b|this\b|that\b|them\b|these\b|those\b|me\b|up$|out$|off$|in$|attention\b)\S/i;
export const plainErrand=text=>ERRAND.test(text) && !/^book (?:an? |my |the )?(?:\w+ )?(?:dentist|doctor|haircut|barber|hairdresser|vet|optician|appointment|meeting)\b/i.test(text) && text.split(' ').length<13 && !/[?]/.test(text) && !/\b(?:if|unless|maybe|perhaps|don't|not|or|but|because|should|already|yesterday|ago|last|done|finished|them|it)\b|^\w+ (?:is|are|was)\b| and (?:buy|call|phone|ring|text|email|pay|pick up|clean|book|send|get|go|take|make|do|fix|wash|drop|return|order|move|mark|delete|remind)\b/i.test(text);
// "Set an alarm for 7" and "remind me again later" do not say what it is for.
const NO_NAME=new RegExp(`^(?:(?:again|later|soon|now|then|too|also|instead|sometime|\\d+|${phrases.CLOCK_ANY})\\s?)+$`,'i');
const unclear=part=>({error:'I’m not sure what you mean by “'+part+'”, so nothing was added. Please say it another way.',unclear:true});

export const soundsNew=text=>{
  const body=qualities(asNew(tidy(text).replace(POLITE,''))).body;
  if(NAMELESS.test(body) || /^remind (?:me|us)(?: to| about| of| that)?$/i.test(body))return true;
  const rule=RULES.find(([re])=>re.test(body));
  return !!rule && !(/^(?:i|make sure|help me|schedule|book|block)\b/i.test(body) && NOT_NEW.test(body.match(rule[0]).slice(1).filter(Boolean).pop() || '')) && !/^add (?:\d|an? (?:hour|half|minute|note|topic|location|place|link|deadline|due)|(?:one|two|five|ten|fifteen|twenty|thirty)\b.*\b(?:minutes?|hours?) to )/i.test(body);
};
const title=text=>{
  const s=text.replace(/^about the (?=\S)/i,'').replace(/^(?:to|that|about|called|named|the(?: task| event)?|start|begin|track) (?=\S)/i,'').replace(/^["']|["']$/g,'').replace(/[ ,:-]+$/,'').trim();
  return s.charAt(0).toUpperCase()+s.slice(1);
};

// Pull days, times, lengths and repeats off a title. `anywhere` also reads them
// from the start or middle, which is only safe in a whole sentence.
const COMMA_LENGTH=new RegExp(`, (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour)$`,'i');
// "Read 20 minutes a day" and "choir Thursdays at 7" repeat without saying "every".
const EACH_TIME=new RegExp(`,? (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour) (?:a|an|per|each|every) (day|night|morning|evening|afternoon)\\b`,'i');
const DAILY_TIME=new RegExp(`,? (?:for )?(${phrases.MANY} (?:minutes?|mins?|hours?|hrs?)|half an hour) daily$`,'i');
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
// "Every day except Sunday" is every other day of the week.
const BUT=/ (?:every ?day|daily),? (?:except|but not|but|not)(?: for| on)? ((?:mon|tues|wednes|thurs|fri|satur|sun)days?(?:(?:,| and|, and) (?:mon|tues|wednes|thurs|fri|satur|sun)days?)*|(?:the )?weekends?)\b/i;
const without=(all,days)=>/weekend/i.test(days) ? ' every weekday' : ' every '+WEEK.filter(day=>!days.toLowerCase().includes(day)).join(' and ');
const PLURAL_DAYS=/(?<!\b(?:on|every|each|and|or|except|not)|,) ((?:mon|tues|wednes|thurs|fri|satur|sun)days(?:(?:,| and|, and) (?:mon|tues|wednes|thurs|fri|satur|sun)days)*|weekdays|weekends)\b/i;
// "On Friday remind me to call Ana" and "tomorrow I need to call Ana".
export function timeLast(text,now){
  const hit=tidy(text).match(/^(.+?),? (remind (?:me|us) to|(?:i|we) (?:need|have|want|ought) to|(?:i|we)(?:'ve got to| gotta| must| should)|(?:add|create) (?:a |an )?(?:task|reminder) to) (.+)$/i);
  return hit && (readWhen(hit[1],now) || /^(?:every|each) (?:\w+ )?\w+$/i.test(hit[1])) ? hit[2]+' '+hit[3]+' '+hit[1].replace(/^(?=(?:mon|tues|wednes|thurs|fri|satur|sun)day)/i,'on ') : text;
}
export function readDetails(text,now,{anywhere=false,repeats=false}={}){
  text=dayLife(tidy(text));
  let rest=repeats ? tidy(text).replace(EACH_TIME,' for $1 every $2').replace(DAILY_TIME,' for $1 every day').replace(BUT,without).replace(PLURAL_DAYS,' on $1') : tidy(text), when=null, minutes=null, repeat=null;
  for(let turn=0;turn<5;turn++){
    const before=rest;
    if(!minutes){
      const length=splitLength(rest.replace(COMMA_LENGTH,' for $1'));
      if(length.minutes && length.text)({text:rest,minutes}=length);
    }
    if(repeats && !repeat){
      const found=splitRepeat(rest,{anywhere});
      if(found.repeat)({title:rest,repeat}=found);
    }
    if(!when){
      // A habit repeats, so a single day in its name is part of the name.
      const found=splitWhen(rest,now,{anywhere,repeats,accept:at=>!repeats || at.guessedDay || at.part && !at.delay});
      if(found.when)({title:rest,when}=found);
    }
    if(rest===before)break;
  }
  return {title:rest,when,minutes,repeat};
}

const windowOf=(start,end)=>({
  start:start==null?{kind:'unset'}:{kind:'clock',minutes:start,clock:assistantClockLabel(start)},
  end:end==null?{kind:'unset'}:{kind:'clock',minutes:end%1440,clock:assistantClockLabel(end%1440)}
});
// "By noon" and "tomorrow morning" leave the planner a choice, "at noon" does not.
export function whenWindow(when){
  if(!when)return null;
  if(when.minute!=null && when.bound)return when.bound==='after' ? windowOf(when.minute,null) : windowOf(null,when.minute);
  return when.part ? windowOf(...PARTS[when.part]) : null;
}

export function sayRepeat(repeat){
  const {timesPerPeriod:times,periodDays:days,weekdays,part}=repeat;
  if(repeat.monthDays?.length)return 'on the '+repeat.monthDays.map(day=>day+(day%10===1 && day!==11?'st':day%10===2 && day!==12?'nd':day%10===3 && day!==13?'rd':'th')).join(' and ')+' of every month';
  const names=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  if(weekdays?.length && days>7)return days===14 && weekdays.length===1 ? 'every other '+names[weekdays[0]] : 'every '+days/7+' weeks on '+sayList(weekdays.map(day=>names[day]));
  if(weekdays?.length===7)return 'every day';
  const time=part ? ' '+part : '';
  if(weekdays?.length===5 && !weekdays.includes(0) && !weekdays.includes(6))return 'every weekday'+time;
  if(weekdays?.length===2 && weekdays[0]===0 && weekdays[1]===6 && times===1)return 'every weekend';
  if(weekdays?.length)return 'every '+sayList(weekdays.map(day=>names[day]))+time;
  const count=times===1?'once':times===2?'twice':times+' times';
  if(times===1 && part)return days===1?'every '+part:'every '+days+' days';
  if(times===1 && days===1)return 'every day';
  if(times===1 && days===7)return 'every week';
  if(times===1)return 'every '+(days===2?'other day':days%7===0?days/7+' weeks':days+' days');
  return count+(days===1?' a day':days===7?' a week':' every '+days+' days');
}

// Weekday repeats, with the first date they fall on.
function weeklyOf(repeat,when,now){
  const {timesPerPeriod:times,periodDays:days}=repeat, today=assistantDayBase(now), from=when && !when.guessedDay ? when.day : today;
  const weekdays=repeat.weekdays?.length && days===7 ? repeat.weekdays : days===1 && times===1 ? [0,1,2,3,4,5,6] : days===7 && times===1 ? [new Date(from).getDay()] : null;
  if(!weekdays)return null;
  let day=from;
  for(let i=0;i<7 && !weekdays.includes(new Date(day).getDay());i++)day=assistantAddCalendarDays(from,i+1);
  return {timesPerPeriod:weekdays.length===7 ? 1 : weekdays.length,periodDays:weekdays.length===7 ? 1 : 7,weekdays:[...weekdays],from:day};
}

const ask=(error,more)=>({error,context:{more}});

// Returns a command for runCommand, {error,context} to ask one more thing,
// or null.
export function spokenCreation(text,now){
  let {body,priority,topics}=qualities(asNew(tidy(text).replace(POLITE,'')));
  body=body.replace(new RegExp(`^(.*\\b(?:reminder|alarm)) for (?=(?:at )?${phrases.CLOCK_ANY}$)`,'i'),'$1 at ').replace(/ at at /,' at ');
  // Nobody gets up at 6 PM. "Block 2 to 4 for reading" says the time first.
  if(/^wake me\b|\b(?:wake|get|getting|waking) (?:me )?up\b/i.test(body))body=body.replace(/\b(at|by|around) (\d{1,2}(?::\d\d)?)(?! ?[ap]m|:|\d)/i,'$1 $2 am');
  const held=body.match(/^(?:block(?: off| out)?|reserve|hold) (.+?) (?:for|to) (?!\d)(.+)$/i), span=held && ['','from '].map(lead=>lead+held[1]).find(text=>readWhen(text,now)?.length);
  if(span)body='schedule '+held[2]+' '+span;
  else if(held && splitLength('x for '+held[1]).minutes)body='schedule '+held[2]+' for '+held[1];
  const nameless=body.match(NAMELESS);
  if(nameless)return ask('What should I call it?',body+' called');
  if(!soundsNew(text))return null;
  // "Remind me tomorrow to" broke off.
  const nothing=body.match(/^remind (?:me|us)( .+)?(?: to| about| of| that)$/i) || body.match(/^remind (?:me|us)$/i);
  if(nothing && (!nothing[1] || readWhen(nothing[1].trim(),now)))return ask('What should I remind you about?','remind me'+(nothing[1] || '')+' to');
  const [re,kind]=RULES.find(([test])=>test.test(body)), rule=['limit','stop'].includes(kind) ? 'habit' : kind;
  const found=body.match(re).slice(1);
  // "No more than two coffees a day" and "limit coffee to twice a day".
  if(kind==='limit'){
    const most=found[0].match(/^(?:no more than|at most|max(?:imum)?(?: of)?) (once|twice|\w+)(?: times)? (.+) (?:a|per|each|every) (day|week|month)$/i), after=found[0].match(/^(.+?) to (?:at most |no more than |max(?:imum)? )?(once|twice|\w+)(?: times)? (?:a|per|each|every) (day|week|month)$/i);
    const hit=most ? [most[2],most[1],most[3]] : after && after.slice(1);
    if(hit)found[0]=hit[0]+' '+(/^(?:once|twice)$/i.test(hit[1]) ? hit[1] : /^(?:one|an?|1)$/i.test(hit[1]) ? 'once' : hit[1]+' times')+' a '+hit[2];
  }
  const doing=kind==='told' && body.match(TOLD);
  if(doing)found.splice(0,found.length,(DOING[doing[1].toLowerCase()]+' '+doing[2]).trim());
  if(/^wake me/i.test(body))found[0]='wake up '+found[0];
  const frequency=rule==='habit' && found.length>1 ? found.shift() : null;
  const said=found.filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  const first=placed(said), details=readDetails(first ? first.name : said,now,{anywhere:true,repeats:rule==='habit' || /\b(?:every|each|daily|weekly|(?:times|once|twice) (?:a|per) (?:day|week)|on (?:weekdays|weekends|\w+days)|weekdays|weekends|(?:mon|tues|wednes|thurs|fri|satur|sun)days|(?:minutes?|hours?|hour) (?:a|an|per) (?:day|night|morning|evening|afternoon)|\w+day,?(?: and)? (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(said)});
  const spot=first || placed(details.title);
  if(spot && !first)details.title=spot.name;
  const {when,minutes}=details;
  if(!details.repeat && UNREAD_REPEAT.test(details.title))return {error:REPEAT_HELP};
  const two=twoDays(said,now);
  if(two)return {error:two};
  if(when)details.title=details.title.replace(/,? (?:sometime|some time|at some point)$/i,'');
  const loose=(details.repeat || when) && (looseEnd(said,details.title) || details.title.match(UNREAD_TIME)?.[1] || details.title.match(LOOSE_START)?.[1]
    || when && /^an? (?:day|week|month)$/.test(when.said || '') && when.said || details.title.match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)days\b.*$/i)?.[0]
    || !details.repeat && /^(?:from|since) /.test(when.said || '') && !when.length && when.said);
  if(loose)return unclear(loose);
  const name=title(details.title.replace(/^(?:appointment|meeting) (?:called|named|titled) (?=\S)/i,''));
  // "Friday prayer at one" is on Friday, not today.
  const inName=when?.guessedDay && name.match(/^(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/i);
  if(inName)Object.assign(when,{day:readWhen(inName[0],now).day,guessedDay:undefined});
  // "Remind me at noon" and "Remind me tomorrow" say when, not what.
  if(/^(?:remind |(?:set|add|create|make) (?:me |up )?(?:a |an )?(?:new )?(?:reminder|alarm)\b)/i.test(body) && readWhen(said,now))return ask('What should I remind you about?',body+' to');
  if(NO_NAME.test(name))return ask('What should I remind you about?','remind me to');
  if(new RegExp(`^${phrases.PART}$`,'i').test(name) || /^(?:on|at|by|in) /i.test(name) && readWhen(name,now))return unclear(name.toLowerCase());
  if(!name || /^(?:it|this|that|something|one)$/i.test(name))return ask('What should I call it?',body.replace(/ (?:it|this|that|something|one)$/i,'')+' called');
  let action=rule, repeat=details.repeat;
  if(frequency && !repeat)repeat={timesPerPeriod:1,periodDays:/daily/i.test(frequency)?1:7};
  if(action==='told')action=when?.minute!=null && !when.bound && !when.delay ? 'event' : 'task';
  if(action==='any')action=EVENT_NOUN.test(name) && when?.minute!=null && !when.bound && !when.delay ? 'event' : 'task';
  // Calendar events repeat on weekdays. Other rhythms need the event page.
  const weekly=repeat && action==='event' ? weeklyOf(repeat,when,now) : null;
  if(repeat && action==='event' && !weekly)return {error:'I can repeat events every day or on days of the week. For another rhythm, add it in Tings.'};
  if(repeat && !weekly)action='habit';
  const command={action,text:name,minutes:minutes || when?.length || undefined,understood:true,...((oddName(name,/\b(?:called|named|titled|remind (?:me|us) that)\b/i.test(body)) || placeRows().some(place=>place.name.toLowerCase()===name.toLowerCase())) && {odd:true}),...(priority!=null && {priority}),...(topics.length && {topics}),...(spot && {place:{id:spot.place.id,name:spot.place.name}})};
  if(['limit','stop'].includes(kind))command.habitKind=kind==='limit' ? 'reduce' : 'zero';
  if(action==='event'){
    if(!when)return ask(weekly ? 'What time is '+name+'?' : 'What day and time is '+name+'?',body+(weekly ? ' at' : ' on'));
    if(when.minute==null)return ask('What time is '+name+' '+sayWhen({...when,part:null},now)+'?',body+' at');
    command.when={...when,bound:null};
    if(weekly)Object.assign(command,{weekly,when:{...command.when,day:weekly.from}});
  }else if(action==='habit'){
    command.repeat=repeat || {timesPerPeriod:1,periodDays:1};
    if(when)command.when=when;
  }else command.when=when || undefined;
  // "Remind me to buy milk today at 8 AM", said at 10: nothing could come of it.
  const at=['task','event'].includes(action) && !command.weekly && command.when?.minute!=null && !command.when.bound && new Date(command.when.day).setHours(0,command.when.minute,0,0);
  const before=/\byesterday(?: (?:morning|afternoon|evening|night))? (?:at|from|around) (?:\d|noon)|\b(?:\d|noon|[ap]m) yesterday$/i.test(said);
  if(before || at && at+(action==='event' ? minutes || when.length || 30 : 0)*60000<=now)return {error:'That time has already passed. Choose a later one.'};
  return command;
}

const RANK_NAMES=['urgent','high priority','normal priority','flexible','low priority','someday'];
export const sayQualities=({priority,topics,place})=>[priority!=null && RANK_NAMES[priority],topics?.length && 'in '+sayList(topics),place && 'at '+place.name].filter(Boolean);
// The sentence the person is asked to agree to.
export function sayCreation(command,now){
  const {action,text,when,minutes,weekly}=command, repeat=command.repeat || weekly;
  const bits=[(action==='event'?'Add an event':command.habitKind==='zero'?'Add a stop habit':command.habitKind?'Add a limit':'Add a '+action)+' called '+text];
  if(command.habitKind==='zero')return bits[0]+'?';
  if(repeat)bits.push(sayRepeat(repeat));
  if(action==='habit' && when?.minute!=null)bits.push((when.bound==='after'?'after ':when.bound?'by ':'at ')+sayClock(when.minute));
  else if(action==='habit' && when?.part)bits.push('in the '+when.part);
  else if(weekly)bits.push('at '+sayClock(when.minute));
  else if(when)bits.push(sayWhen(when,now));
  if(minutes)bits.push('for '+sayLength(minutes));
  bits.push(...sayQualities(command));
  return bits.join(', ')+'?';
}
