// What is said around the requests: greetings, "that didn't work", things Tings
// cannot do, and the date on the wall. Each gets one honest sentence. Nothing here
// looks at an item or changes one.
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const DAYS=WEEK.join('|');
const full=(base,now)=>new Date(base).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',...(new Date(base).getFullYear()===new Date(now).getFullYear() ? {} : {year:'numeric'})});

const HELLO=/^(?:(?:hi|hello|hey|hiya|howdy|yo|greetings|salaam|salam|hallo)(?: (?:there|tings|again|you|assistant))*|there|tings|are you there|testing|test(?: test)?|can you hear me)$/;
const HOW_ARE=/^(?:how are you(?: (?:doing|today|feeling|now))*|(?:are )?you (?:ok|okay|good|alright|well)|how do you do|nice to meet you)$/;
const WHO=/^(?:what(?:'s| is) your name|do you have a name|what (?:should|do|can) i call you|are you (?:siri|alexa|google|chatgpt|claude|gemini|ai|an ai|a bot|a robot|an assistant|a (?:real )?(?:person|human)|human|real|a computer|a machine)|who made you)$/;
const READY=/^(?:(?:do|can|did) you (?:understand|hear|get)(?: (?:me|that|it|this|what i (?:said|say|mean|am saying)))?|are you (?:listening|working|awake|ready|on|able to help)|(?:can|could|will) you help(?: me)?(?: (?:with something|out|please))?|i need (?:some |your )?help|help me out)$/;
const RUDE=/^(?:(?:you(?:'re| are)|this(?: (?:app|thing|assistant))? is|that(?:'s| is)) (?:so |really |very |just |totally |completely |pretty )*(?:useless|stupid|dumb|rubbish|terrible|awful|annoying|hopeless|an idiot|no (?:good|help|use)|not (?:very |much |any )*(?:helpful|helping|listening|good|smart|help|use)|broken|the worst|crap|trash|garbage)|you suck|you (?:don't|never) (?:understand|listen|get it)(?: me| anything)?|i hate (?:you|this))$/;

const SAVED='I only look after what is in Tings.', KNOWS='I only know what is in Tings: your plans, your places and the weather.';
const CANT=[
  // To play, to control, to open another app
  [/^(?:(?:can you |i want to |let me )?(?:play|sing|stream|put on|hear|listen to)) (?:me |us )?(?:(?:a|an|the|some|my) )?(?:\S+ ){0,3}(?:music|songs?|albums?|playlists?|radio|podcasts?|videos?|movies?|tunes?|spotify|youtube)$|^play (?:something|music|jazz|classical)\b.{0,20}$/,'I can’t play anything. '+SAVED],
  [/^(?:tell|give|say|read)(?: me| us)? (?:a |an |another |some )?(?:\S+ )?(?:jokes?|story|stories|riddle|poem|fun fact)$|^make me laugh$/,'I’m not good at that. '+SAVED],
  [/^(?:turn|switch|dim|set|put)(?: (?:on|off|up|down))?(?: (?:the|my|all|all the))?(?: \S+){0,2} (?:lights?|lamps?|tv|television|heating|heater|thermostat|ac|air con(?:ditioning)?|fan|oven|music|volume|wifi|wi-fi|bluetooth|flashlight|torch|alarm system|brightness)(?: (?:on|off|up|down)| to .+)?$/,'I can’t control that. '+SAVED],
  [/^(?:open|launch|start|go to) (?:up )?(?:whatsapp|instagram|facebook|youtube|spotify|netflix|google|(?:google |apple )maps|gmail|(?:my )?e-?mails?|(?:the )?(?:camera|photos|browser|safari|chrome)|tiktok|twitter|uber|amazon)$|^take (?:a |me a )?(?:photo|picture|selfie|screenshot|video)$/,'I can’t open other apps. '+SAVED],
  // To know
  [/^what(?:'s| is)? (?:the )?time (?:is it |now )?in (?!an?\b|\d|one\b|two\b|three\b|half\b).+$/,'I only know the time where you are.'],
  [/^(?:who (?:won|invented|wrote|sings|sang|plays|discovered|created|directed) .+|who(?:'s| is| was) (?:the )?(?:president|king|queen|prime minister|pope|mayor|ceo|author|singer|actor)\b.*|how (?:tall|old|deep|heavy) (?:is|are|was) .+|how many (?:people|calories|countries|planets|states) .+|what(?:'s| is| are|'re) (?:the |today's |some )?(?:latest )?(?:capital|population|meaning|definition|square root|score|news|headlines|stock|price|exchange rate|recipe)\b.*|what(?:'s| is) \d[\d.,]* ?(?:times|plus|minus|divided by|x|\*|\+|-|\/|percent of|% of) ?\d.*|\d[\d.,]* ?(?:times|plus|minus|divided by|x|\*|\+|\/) ?\d[\d.,]*|(?:translate|spell|define|google|calculate|convert) .+|how do you (?:say|spell) .+|(?:read |tell |give )?(?:me )?(?:the )?(?:news|headlines)(?: today)?|what does (?!(?:it|that|this|comfy|outdoor|tings|snooze\w*|habit|task|event|priority|streak)\b).+ mean)$/,KNOWS],
];

// ------------------------------------------------------------- the date

// The same date every year, so there is an answer without a calendar of holidays.
const FIXED={'christmas':[12,25],'christmas day':[12,25],'christmas eve':[12,24],'boxing day':[12,26],'new year':[1,1],"new year's":[1,1],"new year's day":[1,1],"new year's eve":[12,31],"valentine's day":[2,14],"valentine's":[2,14],'halloween':[10,31]};
const MOVING=/^(?:easter|eid(?: al[- ]\S+)?|ramadan|diwali|thanksgiving|hanukkah|passover|lent|good friday|mother's day|father's day|black friday|chinese new year|(?:the )?(?:next )?(?:bank|public|national) holiday)$/;
// "Is it Friday", "what was yesterday's date", "what week is it".
function dates(q,now){
  const today=assistantDayBase(now), plus=days=>assistantAddCalendarDays(today,days);
  const is=q.match(new RegExp(`^(?:so )?is (it|today|tomorrow)(?: already| still| really)? (?:an? |the )?(${DAYS}|weekend|week ?day|work ?day)(?: (?:today|tomorrow|yet|already|now))*$`));
  if(is){
    const next=/\btomorrow\b/.test(q), base=plus(next ? 1 : 0), day=new Date(base).getDay(), off=day===0 || day===6;
    const yes=/weekend/.test(is[2]) ? off : /week|work/.test(is[2]) ? !off : WEEK[day]===is[2];
    return `${yes ? 'Yes' : 'No'}, ${next ? 'tomorrow is' : 'it’s'} ${full(base,now)}.`;
  }
  const near=q.match(/^what(?:'s| is| was| will)?(?: the)?(?: (?:day|date))(?: of the week)?(?: (?:is|was|it|will|be|on))* (yesterday|tomorrow)(?: be)?$|^what(?:'s| is| was) (yesterday|tomorrow)'s (?:date|day)$|^(yesterday|tomorrow)'s date$/);
  if(near){const which=near[1] || near[2] || near[3];return `${which==='tomorrow' ? 'Tomorrow is' : 'Yesterday was'} ${full(plus(which==='tomorrow' ? 1 : -1),now)}.`;}
  if(/^what(?:'s| is)?(?: the)?(?: current)? month(?: (?:is it|is this|are we in|it is))?(?: now| today)?$/.test(q))return `It’s ${new Date(today).toLocaleDateString('en-US',{month:'long',year:'numeric'})}.`;
  if(/^what(?:'s| is)?(?: the)?(?: current)? year(?: (?:is it|is this|are we in|it is))?(?: now)?$/.test(q))return `It’s ${new Date(today).getFullYear()}.`;
  if(/^what(?:'s| is)?(?: the)?(?: current)? week(?: number)?(?: of the year)?(?: (?:is it|is this|are we in|are we on|it is|number))+(?: now)?$|^what(?:'s| is) the week number$/.test(q)){
    // Weeks are counted from the one with the first Thursday.
    const monday=plus(-((new Date(today).getDay()+6)%7)), thursday=new Date(assistantAddCalendarDays(monday,3));
    const number=1+Math.round((assistantDayBase(thursday.getTime())-assistantDayBase(new Date(thursday.getFullYear(),0,1).getTime()))/864e5/7-.5);
    return `It’s week ${number}, which started on ${full(monday,now)}.`;
  }
  const feast=q.match(/^(?:when(?:'s| is)|what (?:day|date)(?: of the week)? is|how (?:many (?:more )?days|long|many weeks)(?: (?:is it|are there|left|is there))* (?:until|till|to|before)) (.+?)(?: this year| on)?$/)?.[1].replace(/’/g,"'");
  if(feast && MOVING.test(feast))return 'I don’t know the date of that one. Add it with its date, and I’ll keep it.';
  if(FIXED[feast]){
    const [month,day]=FIXED[feast], at=new Date(today), year=at.getFullYear(), first=new Date(year,month-1,day).getTime(), base=first<today ? new Date(year+1,month-1,day).getTime() : first, days=Math.round((base-today)/864e5);
    return days ? `${feast.charAt(0).toUpperCase()+feast.slice(1)} is ${full(base,now)}, in ${days} day${days===1 ? '' : 's'}.` : `That is today, ${full(base,now)}.`;
  }
  return null;
}

// {say, ask, idle} or null. `idle`: it says what Tings cannot do, so a saved item
// with these words goes first.
export function chat(q,now=Date.now()){
  q=q.replace(/[?.!]+$/,'').replace(/\byoure\b/,"you're").replace(/\bur\b/,'your');
  if(HELLO.test(q))return {say:'Hi. What would you like to do?',ask:true};
  if(HOW_ARE.test(q))return {say:'I’m ready. What would you like to do?',ask:true};
  if(WHO.test(q))return {say:'I’m the assistant in Tings, a simple program. I add, change and look up what is in your planner.'};
  if(READY.test(q))return {say:'Yes. Say one thing at a time, like “move the gym to Friday” or “what’s next”.',ask:true};
  if(RUDE.test(q))return {say:'Sorry. I only do simple things, one at a time, like “move the gym to Friday” or “what’s next”.',ask:true};
  const day=dates(q,now);
  if(day)return {say:day,idle:/^I don’t/.test(day)};
  const cant=CANT.find(([re])=>re.test(q));
  return cant ? {say:cant[1],idle:true} : null;
}

// A complaint: 'wrong' when the last thing was, 'nothing' when nothing happened.
const WRONG=/^(?:(?:no|hey|oh)[, ]+)*(?:you(?:'ve| have)? (?:just )?(?:messed (?:up|(?:it|that|this) up)|made a mistake|got (?:it|that|this|me) (?:all |completely )?wrong|did (?:it|that|this) wrong|did the wrong (?:thing|one)|broke (?:it|that)|(?:changed|moved|deleted|marked|picked) the wrong (?:thing|one|item)|misheard(?: me)?|heard (?:me |that |it )?wrong)|(?:that|it|this) (?:went|came out) wrong|that(?:'s| is) messed up)$/;
const NOTHING=/^(?:(?:no|hey|oh|but)[, ]+)*(?:you (?:didn't|did not|haven't|never|still haven't) (?:do|did|done|changed?|add|added|save|saved|fix|fixed|moved?|deleted?|mark|marked) (?:it|that|this|anything|them)(?: yet)?|(?:it|that|this) (?:didn't|did not|doesn't|isn't|is not|hasn't|still isn't) (?:work(?:ing|ed)?|happen(?:ed)?|changed?|help|show(?: up)?|saved?|moved?|do anything)|nothing (?:happened|changed|is happening)|(?:it's |it is |that's |still )?not working)$/;
export const blame=q=>WRONG.test(q.replace(/[.!?]+$/,'')) ? 'wrong' : NOTHING.test(q.replace(/[.!?]+$/,'')) ? 'nothing' : null;
