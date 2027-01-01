// Getting around the app: pages, days and months, a page of one item, search,
// back and close, and short answers to "how do I …". Every page that is opened
// says its name and gets a Back button. Nothing here changes an item.
import {phrases, sayDay, spokenDay} from './words.js';
import {pickByName} from './pick.js';
import {UNSAVED, nameOf, openItem, openPages, closePage, closePages} from './app.js';
import {filtered, listCommand, plainAsk, showAll} from './list.js';
import {openSettings, settingsPage} from './settings.js';

const byId=id=>document.getElementById(id), isOpen=id=>Boolean(byId(id)?.classList.contains('open'));
const BACK={label:'Back',say:'go back',icon:'arrow-left'};
const soon=ms=>new Promise(done=>setTimeout(done,ms));
const here=async(say,more={})=>{await soon(20);return {say,quiet:true,about:{kind:'page'},...(openPages().length ? {choices:[BACK]} : {}),...more};};

const {DAY}=phrases;
const MONTHS=['january','february','march','april','may','june','july','august','september','october','november','december'];
const MONTH=`(?:${MONTHS.join('|')})(?: \\d{4})?`;
const GO='(?:open(?: up)?|go(?: back)? to|take me(?: back)? to|jump to|switch to|bring me to|navigate to|bring up|pull up)';
const SEE='(?:show(?: me)?|see|view|display|look at|give me)';
const THE='(?: the| my| me the)?';
const any=`(?:${GO}|${SEE})${THE} `;
const is=(re,q)=>new RegExp(`^(?:${re})$`).test(q);

// ------------------------------------------------------------------ calendar

const cal=(range,dayKey)=>openCalendarOverview({range,dayKey});
// The month nearest to now: in January, "December" was last month.
function monthOf(words,now){
  const [name,year]=words.split(' '), month=MONTHS.indexOf(name), today=new Date(now), ahead=month-today.getMonth();
  return dateKey(new Date(year ? Number(year) : today.getFullYear()+(ahead<-6 ? 1 : ahead>6 ? -1 : 0),month,1,12).getTime());
}
function sayMonth(){
  if(overviewRangeFilter==='recent')return '';
  const now=new Date(), at=new Date(now.getFullYear(),now.getMonth()+overviewMonthOffset,1,12);
  return at.toLocaleDateString('en-US',at.getFullYear()===now.getFullYear() ? {month:'long'} : {month:'long',year:'numeric'});
}
// "That day" in the next sentence is the day on the page.
const dayPage=name=>here(`Here is ${name}.`,{about:{kind:'page',day:name},choices:[BACK,{label:'Day before',say:'previous day'},{label:'Day after',say:'next day'}]});
async function toDay(base,name=sayDay(base,Date.now())){
  const key=dateKey(base);
  if(isOpen('week-sheet')){weekViewGoToDay(key);return here(`Here is ${name}.`);}
  closePages({keep:['overview-sheet']});
  openDayLogsAfterCalendarGesture(key);
  await soon(0);
  return dayPage(name);
}
async function toWeek(offset=0){
  if(!isOpen('week-sheet')){closePages();openWeekView();}
  if(offset)weekViewSetOffset(offset);
  else if(weekViewOffset)weekViewGoToday();
  return here(offset ? 'Here is that week.' : 'Here is your week.');
}
// "Next month" and "the day before" on the page that is open.
function step(q){
  const way=q.match(/^(?:(?:go|move|show(?: me)?|open|see|and|the|now|then) )*(?:to )?(?:the )?(next|following|previous|prior|last|day after|day before|forward|back|backward|earlier|later)(?: (?:a |one |the )?(day|week|month|one|page|2 weeks|two weeks))?$/);
  if(!way)return null;
  const by=/next|following|after|forward|later/.test(way[1]) ? 1 : -1, unit=/^day /.test(way[1]) ? 'day' : way[2]?.replace(/^(?:one|page)$/,'');
  if(isOpen('day-logs-sheet') && (!unit || unit==='day')){stepDayLogsKey(by);return dayPage(sayDay(new Date(dayLogsKey+'T12:00:00').getTime(),Date.now()));}
  if(isOpen('week-sheet') && (!unit || unit!=='month')){const days=unit==='day' ? 1 : 7;weekViewSetOffset(weekViewOffset+by*days);return here(unit==='day' ? 'Okay.' : by>0 ? 'The week after.' : 'The week before.');}
  if(isOpen('overview-sheet') && unit==='month' && overviewRangeFilter!=='month')return calendar((by>0 ? 'show next' : 'show last')+' month',Date.now());
  if(isOpen('overview-sheet') && unit!=='day'){byId(by>0 ? 'overview-next-month' : 'overview-prev-month').click();return here(sayMonth() ? `Here is ${sayMonth()}.` : by>0 ? 'One further.' : 'One back.');}
  return null;
}
function calendar(q,now){
  if(/^(?:(?:go |back |jump |take me )*(?:back )?to )?(?:today|now|this week|this month)$/.test(q) && (isOpen('week-sheet') || isOpen('overview-sheet')) && !(q==='now')){
    if(isOpen('day-logs-sheet'))closePage('day-logs-sheet');
    if(isOpen('week-sheet'))weekViewGoToday();else byId('overview-today').click();
    return here('Back to today.');
  }
  if(is(`(?:${any})?(?:calendar|calendar (?:view|page|tab)|overview|month(?:ly)?(?: view| calendar)?)`,q) && (q.includes(' ') || q==='calendar')){closePages({keep:['overview-sheet']});cal(/month/.test(q) ? 'month' : 'recent');return here('Here is the calendar.');}
  if(is(`${any}this month|this month(?:'s)? calendar`,q)){closePages({keep:['overview-sheet']});cal('month');return here('Here is this month.');}
  // The days that are over, with what was done.
  if(is(`(?:${any})?(?:my )?(?:history|stats|statistics)|where (?:can|do) i (?:see|find|check)(?: the| my)? (?:history|stats|statistics|streaks?|progress)|${any}(?:(?:full )?(?:history|logs?|activity|trends|past days|records))`,q)){closePages({keep:['overview-sheet']});cal('recent');return here('Here is the calendar. The days behind you show what you did.');}
  const further=q.match(new RegExp(`^(?:${any}|what(?:'s| is) in |(?:${any}|the |my )?calendar (?:for|of|in) )(next|last|previous) month(?:'s calendar)?$`)) || q.match(/^(?:what(?:'s| is| does)|how(?:'s| is| does)) (next|last) month (?:look|looking)(?: like)?$/);
  if(further){
    const today=new Date(now), at=new Date(today.getFullYear(),today.getMonth()+(further[1]==='next' ? 1 : -1),1,12);
    closePages({keep:['overview-sheet']});cal('month',dateKey(at.getTime()));
    return here('Here is '+at.toLocaleDateString('en-US',{month:'long'})+'.');
  }
  const month=q.match(new RegExp(`^(?:what(?:'s| is| does)|how(?:'s| is| does)) (${MONTH}) (?:look|looking)(?: like)?$`)) || q.match(new RegExp(`^(?:(?:${any}|(?:go to )?(?:the )?calendar (?:for|of|in) )(${MONTH})|(${MONTH}) calendar)(?: (?:on|in) (?:the|my) calendar)?$`));
  if(month || isOpen('overview-sheet') && is(MONTH,q) && q!=='may'){
    const said=month ? month[1] || month[2] : q;
    closePages({keep:['overview-sheet']});cal('month',monthOf(said,now));
    return here('Here is '+said.replace(/^\w/,letter=>letter.toUpperCase())+'.');
  }
  if(is(`${any}(?:week(?: view| plan| calendar| page)?|weekly (?:view|plan|calendar|schedule)|this week(?:'s)?(?: on (?:the|my) calendar| view| calendar))|week view`,q) || is(`${GO}${THE} this week`,q))return toWeek();
  const week=q.match(new RegExp(`^(?:${GO}${THE} (next|last|previous) week|${SEE}${THE} (next|last|previous) week (?:on|in) (?:the|my) (?:week|calendar)(?: view)?)$`));
  if(week)return toWeek((week[1] || week[2])==='next' ? 7 : -7);
  const weekOf=q.match(new RegExp(`^${any}week (?:of|from|starting) (?:the )?(${DAY}|the \\d{1,2}(?:st|nd|rd|th))$`)), from=weekOf && spokenDay(weekOf[1],now);
  if(from!=null && from){if(!isOpen('week-sheet')){closePages();openWeekView();}weekViewGoToDay(dateKey(from));return here('Here is the week of '+sayDay(from,now)+'.');}
  if(is(`${any}yesterday(?:'s (?:page|plan|log|logs|list|day|agenda))?|yesterday's (?:page|plan|log|logs|list|agenda)`,q)){const at=new Date(assistantDayBase(now));at.setDate(at.getDate()-1);return toDay(at.getTime(),'yesterday');}
  // "Go to Friday" opens that day. "Show me Friday" asks what is on it.
  const ON='(?:on|in) (?:the|my) calendar', said=`(${DAY}|the \\d{1,2}(?:st|nd|rd|th))(?:'s(?: (?:page|plan|agenda|schedule|day))?)?`;
  const day=q.match(new RegExp(`^${GO}${THE} (?:(?:day|date|page|plan|agenda|schedule|calendar) (?:for|of|on) )?(?:the )?${said}(?: (?:page|view|${ON}))?$`)) || q.match(new RegExp(`^(?:${SEE}${THE} )?(?:the )?${said} ${ON}$`))
    || q.match(new RegExp(`^(?:${any})?calendar (?:for|on|at) (?:the )?${said}$`)) || (isOpen('week-sheet') || isOpen('overview-sheet') || isOpen('day-logs-sheet')) && q.match(new RegExp(`^(?:${SEE} |and |what about )?(?:the )?${said}$`));
  const base=day && !/^(?:in |next week$|next month$)/.test(day[1]) && spokenDay(day[1],now);
  if(base)return toDay(assistantDayBase(base));
  return step(q);
}

// "What's on next week" and "what do I have on March 20" are too far ahead for the
// plan. The button that opens that day, week or month, or null.
export function dayToOpen(q){
  if(/\blast week\b/.test(q))return {label:'Open last week',say:'go to last week',icon:'calendar'};
  if(/\blast month\b/.test(q))return {label:'Open last month',say:'show last month',icon:'calendar'};
  if(/\b(?:last|every|each|past)\b/.test(q))return null;
  if(/\bnext week\b/.test(q))return {label:'Open next week',say:'go to next week',icon:'calendar'};
  if(/\b(?:next|this) month\b/.test(q))return {label:/next/.test(q) ? 'Open next month' : 'Open the calendar',say:/next/.test(q) ? 'show next month' : 'open the calendar',icon:'calendar'};
  const month=q.match(new RegExp(`\\b(?:in|for|during) (${MONTH})$`))?.[1];
  if(month)return {label:'Open '+month.replace(/^\w/,letter=>letter.toUpperCase()),say:'show me '+month,icon:'calendar'};
  const said=q.match(new RegExp(`\\b(${DAY}|the \\d{1,2}(?:st|nd|rd|th))(?= |$)`))?.[1], base=said && spokenDay(said,Date.now());
  // The next six days have their answer. Something else was not understood.
  return base && assistantDayBase(base)-assistantDayBase(Date.now())>6.5*864e5 ? {label:'Open '+sayDay(assistantDayBase(base),Date.now()),say:'go to '+said,icon:'calendar'} : null;
}

// ------------------------------------------------------------ a page of one item

const PART={history:'calendar',calendar:'calendar',log:'calendar',logs:'calendar',gaps:'calendar',records:'calendar',stats:'calendar',statistics:'calendar',progress:'calendar',streak:'calendar',summary:'summary',schedule:'schedule',actions:'actions',weather:'weather',topics:'identity',
  details:'',detail:'',page:'',settings:'',options:'',info:'',information:''};
// "Show me its schedule", and "the history" with one item in use.
const ownPart=q=>q.match(new RegExp(`^${GO} (?:the )(schedule|details?)(?: (?:page|tab|section))?$`)) || q.match(new RegExp(`^(?:${GO}|${SEE})(?: me)? (?:its|his|her|their|this item's|that item's) (${Object.keys(PART).join('|')})(?: (?:page|tab|section|of it))?$`)) || q.match(new RegExp(`^(?:${any}|the |its )?(history|stats|statistics|progress|summary|details?)(?: (?:page|tab|section|of it))?$`)) || q.match(new RegExp(`^(?:${any})(logs?|records)$`));
function itemPage(q,locked){
  const parts=Object.keys(PART).join('|');
  const match=q.match(new RegExp(`^${any}(?:full )?(${parts}) (?:of|for|about|on) (?:the |my )?(.+)$`)), other=!match && q.match(new RegExp(`^(?:${any})?(.+?)(?:'s)? (?:item |habit |task )?(${parts})(?: (?:page|tab|section))?$`)), own=locked.length===1 && ownPart(q);
  const part=match ? match[1] : own ? own[1] : other ? other[2] : null, words=match ? match[2] : other ? other[1] : '';
  if(part==null)return null;
  const pick=own || /^(?:it|this|that|this item|that item)$/.test(words) ? locked.length===1 && {hids:locked} : pickByName(words,load(),{strict:!match && !new RegExp(`^${any}`).test(q)});
  if(!pick?.hids || pick.hids.length!==1 || pick.unsure || pick.part && !match && !new RegExp(`^${any}`).test(q))return null;
  const [hid]=pick.hids;
  if(!openItem(hid))return null;
  if(PART[part])requestAnimationFrame(()=>scrollDetailToNav(PART[part],'auto'));
  const name=nameOf(hid);
  return here(PART[part]==='calendar' ? `Here is the history of ${name}.` : PART[part] ? `Here is the ${part} of ${name}.` : `Here is ${name}.`,{hids:[hid]});
}

// ------------------------------------------------------------- back and close

const PLACE='(?:page|window|sheet|screen|pop ?up|dialog|calendar|week(?: view)?|month|day|settings|item|details?|filters?|help|menu|form|list|summary|map|places|topics|history)';
function back(q){
  const home=is(`(?:(?:go|take me|bring me|get me)(?: back)?(?: to)?(?: the| my)? )?home(?: ?(?:screen|page))?|(?:open|show|back to)(?: the| my)? home(?: ?(?:screen|page))?|(?:go )?back to (?:the |my )?(?:list|start|beginning|main (?:page|screen|list))|(?:go to|show)(?: me)? the (?:main (?:page|screen)|home list)|(?:go to|open|show(?: me)?|take me to|switch to) (?:the |my )?(?:agenda|today|plan|schedule|list|habits|home) (?:page|tab|screen|view)|close (?:everything|all(?: pages| windows)?)|exit everything`,q);
  const one=home || is(`(?:go|take me|bring me) back|back|(?:go )?back (?:one|a) (?:page|step|screen)|(?:go )?(?:to )?the (?:previous|last) (?:page|screen)|(?:close|exit|leave|dismiss|get out of)(?: (?:this|it|that|the|my|these))?(?: ${PLACE})?|(?:i'm |i am )?done (?:here|with (?:this|the) ${PLACE})|(?:close|exit|leave) it|hide (?:this|the) (?:page|window|sheet|screen|calendar|menu|week|filters?)`,q) && !/^(?:close|hide|leave|hide it|hide this|hide that|leave it|leave that)$/.test(q);
  if(!one)return null;
  const open=openPages();
  if(!open.length){
    if(searchQuery || isSearchOpen()){closeSearch();return {say:'Search is closed.',quiet:true};}
    if(/^(?:go back|back|take me back)$/.test(q) && filtered())return showAll();
    const on=filtered() && listCommand('what filter is on');
    return on ? {...on,say:(/home/.test(q) ? 'You are on the home screen. ' : 'You are on your list already. ')+on.say} : {say:/home/.test(q) ? 'You are on the home screen.' : 'You are on your list already.'};
  }
  for(const sheet of home ? open : open.slice(0,1))if(closePage(sheet.id)===false)return {say:UNSAVED};
  const rest=openPages();
  const under={'overview-sheet':'the calendar','week-sheet':'your week','settings-sheet':'the settings','detail-sheet':'the item'}[rest[0]?.id];
  return {say:home || !rest.length ? 'You are back on your list.' : under ? `Back to ${under}.` : 'Closed.',quiet:true,about:{kind:'page'},...(rest.length ? {choices:[BACK]} : {})};
}

// ------------------------------------------------------- search and other pages

function searchFor(words){
  const said=words.replace(/^(?:for |the word |the )+/,'').replace(/^["“]|["”]$/g,''), data=load();
  if(!visibleIndices(data).some(i=>searchText(data[i]).includes(said)))return {say:`Nothing on your list matches “${said}”.`,choices:said.split(' ').length>1 ? [{label:`Add “Search for ${said}”`,say:'add search for '+said}] : undefined};
  closePages();
  // A search looks through everything, and it is not about the selected item.
  if(filtered())showAll();
  setSearchOpen(true,{focus:false});
  searchQuery=said;byId('habit-search').value=said;
  render();updateSearchUi();
  return {say:`Showing what matches “${said}”.`,lock:[],about:{kind:'page'},choices:[{label:'Close search',say:'close search',icon:'x'}]};
}
function pages(q){
  if(is(`(?:close|clear|stop|end|cancel|leave|exit)(?: the| my)? search`,q)){closeSearch();return {say:'Search is closed.',quiet:true};}
  if(is(`(?:${any}|start |use |do )?(?:a )?search(?: bar| box| page| field)?|(?:find|search for|look for|look up|search) (?:something|an item|a task|a habit|an event|items?|my (?:list|items|tasks|things))|i want to search`,q))return {say:'What should I search for?',ask:true,choices:[{label:'Never mind',say:'never mind'}],about:{kind:'take',take:text=>searchFor(plainAsk(text).replace(/^(?:search|find|look)(?: for)? /,''))}};
  const search=q.match(/^(?:search(?: (?:my )?(?:list|items|tasks))?(?: for)?|look up|look for) (.+)$/);
  if(search)return searchFor(search[1]);
  const scroll=q.match(/^(?:scroll|page|go|move)(?: (?:to|to the|the page|the list|all the way))* (down|up|top|bottom)(?: a (?:bit|little)| more| of (?:the|my) (?:page|list))?$/) || q.match(/^(?:next|previous) page$/);
  if(scroll){
    const node=scroller(), way=scroll[1] || (/next/.test(q) ? 'down' : 'up');
    node.scrollBy({top:(way==='down' ? .7 : way==='up' ? -.7 : way==='top' ? -1e6 : 1e6)*(way==='top' || way==='bottom' ? 1 : node.clientHeight),behavior:'smooth'});
    return {say:'Okay.',quiet:true,about:{kind:'page'}};
  }
  if(/^(?:(?:please )?(?:replan|re-plan|plan again|refresh|reload|update|recalculate|redo|rebuild)(?: (?:it|my|the|everything|today|home))*(?: (?:plan|agenda|schedule|list|day|week|app))?)$/.test(q)){void refreshHomeAgenda();return {say:'Planning again.',quiet:true};}
  if(is(`(?:open|show|go to|bring up|take me to)(?: the| me the)? (?:add|new item|new task|new habit|new event|add item|add task)(?: page| form| screen)?`,q)){openAddSheetFromChrome();return {say:'Here is the add page.',close:true};}
  if(is(`(?:${any})(?:help(?: page)?|guide|manual|tutorial|tour|instructions|about(?: page)?|user guide)`,q)){closePages();openHelpPage();return here('Here is the help page.');}
  if(is(`(?:${any})(?:privacy(?: page| policy)?)`,q)){closePages();openPrivacySheet();return here('Here is the privacy page.');}
  if(is(`(?:${any}|start |use |enter )?(?:(?:the )?(?:bulk edit|batch edit|multi[- ]?edit|edit several(?: items)?)(?: page| mode)?)|edit (?:several|multiple|many)(?: items| things| tasks)?(?: at once)?`,q)){
    if(isMinimalMode())return null;
    closePages();openBulkEditPicker(false);return here('Pick the items here, then what to change.');
  }
  if(is(`(?:(?:${any}|start |use |enter |turn on )?(?:the )?(?:select|selection|multi[- ]?select)(?: mode)?|(?:select|pick|choose) (?:(?:multiple|several|some|a few|many|more than one)(?: items?| things| tasks| ones)?|(?:the |my )?(?:items|things)))`,q)){closePages();return {say:'Tap the items you want. Then say what to change.',ask:true};}
  if(is(`(?:open|go to|show me)(?: the| my)? (?:places? i am at|presence|where i am)`,q)){openPresencePicker();return here('Where are you?');}
  return null;
}
function scroller(){
  const inner=openPages()[0]?.querySelector('.settings-stack,.sheet,.detail-page') || document.querySelector('.pane-list');
  let node=inner;
  while(node && node!==document.body && node.scrollHeight<=node.clientHeight+4)node=node.parentElement;
  return !node || node===document.body ? document.scrollingElement : node;
}

// --------------------------------------------------------------- how do I …

const ITEM='(?:(?:an?|the|my|some|several|all|more than one|multiple|one|these|those)? ?(?:items?|tasks?|habits?|events?|things?|something|it|them|one|reminders?|to-?dos?|appointments?|meetings?))';
const FILTERS={label:'Open filters',say:'open filters'};
const HOW=[
  [`(?:use |apply |add |change |set |turn on )?(?:the |a )?filters?(?: .+)?|filter .+|(?:only )?(?:see|show) only .+|sort .+`,'Say “show only” and what you want to see: “overdue”, “work”, “high priority” or “events”. “Show everything” goes back.',[{label:'Show only overdue',say:'show only overdue'},FILTERS]],
  [`(?:turn off|remove|clear|reset|stop) (?:the |a |my )?filters?|(?:see|show) (?:everything|all(?: my)? (?:items|tasks))(?: again)?|(?:get|go) back to (?:everything|(?:the |my )?(?:full |whole |normal )?list)`,'Say “show everything”.',[{label:'Show everything',say:'show everything'}]],
  [`(?:delete|remove|get rid of|cancel) ${ITEM}`,'Say its name and then “delete it”, like “delete pay rent”. I ask before it goes.'],
  [`(?:add|create|make|enter|put in) (?:an? )?(?:new )?${ITEM}`,'Say “add”, the name and when: “add dentist Friday at 3” or “add a habit to stretch every day”.',[{label:'Open the add page',say:'open the add page'}]],
  [`(?:move|reschedule|postpone|change the (?:date|day|time) (?:of|for)|change when) ${ITEM}(?: .+)?`,'Say its name and the new day: “move dentist to Friday at 3”. Or tap it, and say “tomorrow”.'],
  [`(?:mark|complete|finish|check|tick|log|check off|tick off|cross off) ${ITEM}(?: (?:as )?(?:done|complete|completed|finished|off))?`,'Say “I did” and its name, or tap it and say “done”.'],
  [`(?:set|add|get|create|make|turn on)(?: up)? (?:an? |the |my )?(?:reminders?|alarms?|notifications?|alerts?)(?: .+)?|be reminded(?: .+)?`,'Say “remind me” and what, like “remind me about the dentist an hour before”. Reminders ring on the phone app.'],
  [`(?:share|sync)(?: .+)?|(?:start|use|set up|make) (?:a |the )?(?:shared|family) calendar`,'A shared calendar is set up in settings.',[{label:'Open shared calendar',say:'share my calendar'}]],
  [`(?:snooze|hide|pause) ${ITEM}(?: .+)?`,'Say its name and how long: “hide gym until Monday”.'],
  [`(?:undo|take back|revert)(?: .+)?`,'Say “undo” after a change. It works several times in a row.'],
  [`(?:rename|change the name of) ${ITEM}`,'Say “rename”, its name, “to” and the new name.'],
  [`(?:edit|change|update) ${ITEM}`,'Say its name, or tap it. Then say the change, like “45 minutes”, “high priority” or “every Monday”.'],
  [`(?:select|edit|change|pick) (?:several|multiple|many|more than one|a few)(?: items| tasks| things)?(?: at once| together)?`,'Say which ones, like “all overdue tasks”, or tap them one after the other. Then say the change.'],
  [`(?:make|set) ${ITEM} (?:repeat|recurring|repeating)|repeat ${ITEM}`,'Say its name and how often: “stretch every day” or “water plants every 3 days”.'],
  [`(?:add|create|make)(?: up)? (?:an? )?(?:new )?(?:topic|tag|category)`,'Say “add a topic called” and its name.',[{label:'Add a topic',say:'add a topic'}]],
  [`(?:add|save|create|set)(?: up)? (?:an? |my )?(?:new )?(?:place|location|address)`,'Say “add a place”. Then find the address.',[{label:'Add a place',say:'add a place'}]],
  [`(?:block|reserve|add|set|create|protect) (?:off |out )?(?:an? |my |some )?(?:busy )?(?:times?|busy times?|hours)(?: .+)?`,'Say when you are busy: “I’m busy from 12 to 1 every day”, or “I work from 9 to 5”.'],
  [`(?:search|find)(?: .+)?`,'Say “search for” and a word.',[{label:'Search',say:'search'}]],
  [`(?:back ?up|export|save|restore|import)(?: .+)?`,'You can save and bring back all your data in settings.',[{label:'Open backup',say:'open backup settings'}]],
  [`(?:track time|time ${ITEM}|(?:start|use|set) (?:a |the )?timer)(?: .+)?`,'Say “start the timer for” and its name. “Stop the timer” saves the time.'],
  [`(?:talk to|use) (?:you|this|the assistant|voice|tings)(?: .+)?`,null],
];
export function howTo(text){
  const q=plainAsk(text), rest=q.match(/^(?:how (?:do|can|would|should|could)(?: i| you| we| one)?|how to|what(?:'s| is) the (?:best |easiest )?way to|is (?:it possible|there a way|there any way) (?:for me )?to|where (?:do|can) i|show me how(?: to| i can)?|teach me(?: how)? to|explain how to|tell me how to|what do i (?:say|do) to)(?: go about)? (.+)$/)?.[1];
  const row=rest && HOW.find(([words])=>is(words,rest));
  return row?.[1] ? {say:row[1],choices:row[2]} : null;
}

// ------------------------------------------------------------------ all of it

const SETTINGS='(?:the |my |app )?(?:settings|preferences|options)(?: page| menu| screen| sheet)?';
// Returns {say, choices, about} (or a promise of it), or null when it is no place.
export function goCommand(text,locked=[]){
  const q=plainAsk(text), now=Date.now();
  if(!q)return null;
  const own=locked.length===1 && ownPart(q) && itemPage(q,locked);
  if(own)return own;
  // With an item in use, "switch to Friday" changes its day.
  const out=back(q) || (locked.length && /^switch to /.test(q) ? null : calendar(q,now)) || pages(q);
  if(out)return out;
  if(is(`(?:${any}|(?:change|edit|update|adjust|check|see|view)(?: the| my| a| some| app| tings)* )?${SETTINGS}|(?:change|edit|adjust)(?: a| some)? settings?`,q))return settled(openSettings(''));
  const about=q.match(new RegExp(`^(?:${any})(?:settings|options) (?:for|of|about) (?:the |my )?(.+)$`)), its=about && openSettings(about[1]);
  if(its)return settled(its);
  // With settings open, "topics" is the part called so.
  const part=settingsPage(q.replace(new RegExp(`^${any}`),''));
  if(part && (isOpen('settings-sheet') || new RegExp(`^${GO}`).test(q) && /^(?:family|backup|assistant|siri|cleanup|prayer|appearance|cards)$/.test(part)))return settled(openSettings(q.replace(new RegExp(`^${any}`),'')));
  return itemPage(q,locked);
}
const settled=out=>out && here(out.say,out.choices ? {choices:out.choices} : {});

// Something about the app that no rule reads: the nearest pages, to tap.
export const APP_WORDS=/\b(?:filters?|filtering|settings?|preferences|theme|(?:dark|light|minimal|compact|night) mode|font|text size|home screen|page|screen|tab|menu|widget|toggle|notifications|app|tings|search|calendar view|week view|month view)\b/i;
export function nearest(text){
  const q=plainAsk(text), out=[];
  const offer=(re,label,say)=>{if(re.test(q) && out.length<3)out.push({label,say});};
  offer(/filter|sort|show only|only show/,'Open filters','open filters');
  offer(/theme|dark|light mode|colou?r|look|appearance/,'Change the theme','change the theme');
  offer(/font|text|letters|size|bigger|smaller/,'Change the text size','change the text size');
  offer(/notification|reminder|alert/,'Reminder settings','open reminders settings');
  offer(/calendar|month/,'Open the calendar','open the calendar');
  offer(/week/,'Open the week','open the week view');
  offer(/search|find/,'Search','search');
  offer(/setting|preference|option|menu|mode|toggle|widget|turn|switch|app\b|tings|page|screen|tab|notification/,'Open settings','open settings');
  if(!out.length)out.push({label:'Open settings',say:'open settings'});
  return [...out,{label:'Help',say:'help'}];
}
