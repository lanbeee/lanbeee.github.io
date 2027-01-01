// The home list and its filters, said out loud: "show only overdue", "filter by
// work", "also health", "what filter is on". These are the filters of the filter
// page, so what is said here can be changed there, and the other way round.
// Every function returns {say, undo, choices, about} or null when it is not about
// the list. What it cannot do is said, with the nearest things to tap.
import {plainWords, sayList, tidy} from './words.js';
import {describe, pickByFilter, pickByName} from './pick.js';
import {spelledLike} from './near.js';
import {closePages, nameOf, sayNames, view} from './app.js';

const DIMENSIONS=['topic','location','type','when','priority','duration','trait'];
const MY='(?: (?:the|my|a|an|all|all the|all my|any|this|that|these|those|of|current))*';
const POLITE=/^(?:(?:please|just|now|okay|ok|so|then|and now|hey|go ahead and|(?:can|could|would|will|may) (?:you|we|i|u)(?: please| just| also)*|i(?:'d| would) (?:like|love)(?: you)? to|i (?:just |only )?(?:want|need)(?: you)? to|let me|let's|let us|help me(?: to)?|try to)[, ]+)+/;
// The words of a request without what people say around it.
export const plainAsk=text=>tidy(text).toLowerCase().replace(/[’]/g,"'").replace(/[.!?,]+$/,'').replace(/^i (?:just |only )+(?:want|need)(?: you)? to (?:see|show|view|look at) /,'show only ').replace(POLITE,'').replace(/,? (?:please|for me|right now|for now|first|again|thanks|thank you)$/,'').trim();
const ON_LIST=/ (?:on|in|from|to) (?:the |my )?(?:home ?(?:screen|page|list)|home|list|screen|main (?:list|screen|page))$/;

// ------------------------------------------------------------ what is on now

const keysOf=value=>value==='all' || value==null ? [] : [].concat(value);
export const current=()=>{const all=homeFilterSelection();return Object.fromEntries(DIMENSIONS.map(kind=>[kind,keysOf(all[kind])]).filter(([,keys])=>keys.length));};
export const filtered=()=>!isMinimalMode() && Object.keys(current()).length>0;
const LEVELS=['urgent','high','normal','flexible','low','someday'];
const WHEN={overdue:'overdue',today:'due today',soon48:'due today or tomorrow',soon7:'due this week',overdue7:'overdue for a week or more',overdue30:'overdue for a month or more',soon:'coming up',later:'not due yet',undated:'without a due date'};
const TRAIT={pinned:'pinned',timed:'with a fixed time',breakable:'splittable',opportunity:'optional',windowed:'with day or time rules',linked:'with links',weather:'with a weather rule',snoozed:'hidden'};
const or=parts=>parts.length>1 ? parts.slice(0,-1).join(', ')+' or '+parts[parts.length-1] : parts[0];
// "Overdue Work tasks at Home". `count` chooses between "task" and "tasks".
function sayFilter(sel,count=2){
  const before=[], after=[], put=text=>(/^(?:due|for|at|with|without|coming|not) /.test(text) ? after : before).push(text);
  const names={topic:key=>key==='__none__' ? 'without a topic' : key,location:key=>key==='__none__' ? 'without a place' : 'at '+(locationById(key)?.name || locationFilterChoices(load()).find(row=>row.key===key)?.label || 'that place'),
    when:key=>WHEN[key],priority:key=>LEVELS[key[1]],duration:key=>key,trait:key=>TRAIT[key]};
  for(const kind of ['when','priority','duration','trait','topic','location'])if(sel[kind]){
    const keys=kind==='priority' ? sel[kind].slice().sort() : sel[kind];
    // "9 items overdue or due today"
    if(kind==='when' && keys.length>1){after.push(or(keys.map(names.when)));continue;}
    put((kind==='location' ? or(keys.map(names[kind])).replace(/ or at /g,' or ') : or(keys.map(names[kind])))+(kind==='priority' && !/^p[05]$/.test(keys[keys.length-1]) ? ' priority' : ''));
  }
  // Events are not due.
  if(sel.type?.length===1 && sel.type[0]==='event')after.forEach((text,i)=>{after[i]=text.replace(/^due /,'');});
  const noun=describe({kinds:sel.type || [],said:[]},count);
  return [...before,noun,...after].join(' ');
}
const matching=sel=>{
  const full=Object.fromEntries(DIMENSIONS.map(kind=>[kind,packFilterKeys(sel[kind] || [])])), data=load();
  // Hidden items only show when the settings say so.
  return visibleIndices(data,sel.trait?.includes('snoozed') ? {...sortSettings,showSnoozed:true} : sortSettings).map(i=>data[i]).filter(h=>h?.hid && matchesFilterSelection(h,{...full,treatAnywhere:true})).map(h=>h.hid);
};
// What the list shows while a filter is on.
export const shownNow=()=>filtered() ? matching(current()).filter(hid=>!isDeviceCalendarTask(load().find(h=>h.hid===hid))) : [];

// --------------------------------------------------------------- changing it

function put(sel){
  clearSharedFilters();
  for(const kind of DIMENSIONS)setSharedFilter(kind,sel[kind] || 'all');
  applyHomeFilterChange();
  syncSharedFilterSurfaces('home');
}
const ALL={label:'Show everything',say:'show everything'};
function apply(sel){
  const hids=matching(sel), old=current(), on=Object.keys(old).length>0;
  const about={kind:'filter'};
  if(!hids.length)return {say:`There are no ${sayFilter(sel)}, so the list stays as it is.`,about,...(on ? {choices:[ALL]} : {})};
  const same=JSON.stringify(old)===JSON.stringify(Object.fromEntries(DIMENSIONS.filter(kind=>sel[kind]?.length).map(kind=>[kind,sel[kind]])));
  closePages({keep:['overview-sheet','week-sheet']});
  if(searchQuery || isSearchOpen())closeSearch();
  if(!same)put(sel);
  toTop();
  const editable=hids.filter(hid=>!isDeviceCalendarTask(load().find(h=>h.hid===hid)));
  return {say:`${same ? 'The list already shows' : 'Showing'} ${hids.length===1 ? '' : hids.length+' '}${hids.length===1 ? 'only '+nameOf(hids[0])+', the one '+sayFilter(sel,1).replace(/ items?\b/,' item') : sayFilter(sel)+(hids.length<5 ? ': '+sayNames(hids,5) : '')}.`,
    undo:same ? null : ()=>{put(old);return true;},about,hids:editable,
    choices:[ALL,...(sel.when?.some(key=>/^overdue/.test(key)) && editable.length ? [{label:editable.length>1 ? 'Move them to tomorrow' : 'Move it to tomorrow',say:editable.length>1 ? 'move them to tomorrow' : 'move it to tomorrow'}] : [])]};
}
function toTop(){
  for(const node of [document.scrollingElement,document.querySelector('.pane-list')])node?.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
}
export function showAll(){
  const old=current(), searching=Boolean(searchQuery || isSearchOpen());
  if(searching)closeSearch();
  if(!Object.keys(old).length)return {say:'No filter is on. The list shows everything.'};
  clearSharedFilters();applyHomeFilterChange();syncSharedFilterSurfaces('home');toTop();
  return {say:'The filter is off. Showing everything.',screen:true,undo:()=>{put(old);return true;}};
}
export function openFilters(){
  if(isMinimalMode())return MINIMAL();
  closePages();
  renderHomeTagFilter(load());
  const groups=document.getElementById('home-filter-groups');
  if(groups)groups.scrollTop=0;
  openSheet('home-filter-sheet');
  return {say:'Here are all the filters.',about:{kind:'filter',asked:true},choices:[{label:'Back',say:'go back',icon:'arrow-left'}]};
}
const MINIMAL=()=>({say:'The simple view has no filters. Turn off minimal mode to use them.',choices:[{label:'Turn off minimal mode',say:'turn off minimal mode'}]});

// ------------------------------------------------------------- reading words

const KIND={topic:'topics?|tags?|labels?|categor(?:y|ies)|projects?',location:'places?|locations?|where',priority:'priorit(?:y|ies)|importance|urgency',type:'types?|kinds?|habits? or tasks?',
  when:'dates?|due dates?|deadlines?|days?|when|status|time left',duration:'lengths?|durations?|how long|time needed|size',trait:'traits?|features?|more'};
const QUERY_LEAD=/^(?:(?:only|just|all|by|for|to|on|with|items?|things|stuff) )*(?:(?:what(?:'s| is| are|'re)?|which(?: ones| items)?(?: are| is)?|whatever(?:'s| is)?|(?:everything|anything|all|the ones|(?:the )?(?:items|things|tasks|habits|events)) (?:that(?:'s| is| are|'re)?|which (?:is|are)))(?: (?:i'm|i am|i have|we have))? )?(?:the |my )?/;
// "Overdue work tasks" as keys of the filter page, or why not:
// {sel, pick}, {either:[sel, sel]}, {pick} without a filter for it, or null.
function readWords(words){
  const said=words.replace(ON_LIST,'').replace(QUERY_LEAD,'').replace(/ (?:ones?|please|only|too|as well|instead)$/,'').replace(/^(?:an?|any) /,'').replace(/^most (?=important|urgent)/,'').trim();
  if(!said || /^(?:it|them|this|that|these|those|me|you|us|everything|all|items?|things?)$/.test(said))return null;
  const data=load(), pick=pickByFilter(said,data,view);
  // "Overdue" alone is a filter. "Anything but work" and "daily" are not on the page.
  if(!pick)return null;
  const keys=pick.filter.keys, sel=keys && Object.keys(keys).length && !pick.filter.sides && !/\b(?:except|but not|other than|apart from|besides|excluding|minus|not including)\b/.test(said) ? Object.fromEntries(Object.entries(keys).map(([kind,list])=>[kind,[...new Set(list)]])) : null;
  if(!sel)return {pick,said};
  // "Work" can be a topic and a place.
  const name=sel.topic?.length===1 && !/\b(?:topic|tag|tagged|category|label)\b/.test(said) && sel.topic[0], place=name && locationOptions().find(row=>plainWords(row.name).join(' ')===plainWords(name).join(' '));
  if(place){
    const other={...sel,location:[place.id]};
    delete other.topic;
    const counts=[matching(sel).length,matching(other).length];
    if(counts[1] && !counts[0])return {sel:other,pick,said};
    if(counts[0] && counts[1])return {either:[sel,other],name,pick,said};
  }
  return {sel,pick,said};
}
const LIMIT=6;
const option=(label,sel,say)=>({label,say,count:matching(sel).length});
// Buttons for one part of the filter page, only those that would show something.
function optionsOf(kind){
  const rows=kind==='topic' ? topicFilterChoices(load()).filter(row=>!/^(?:all|__none__)$/.test(row.key)).map(row=>option(row.label,{topic:[row.key]},`filter by ${row.key} topic`))
    : kind==='location' ? locationFilterChoices(load(),{treatAnywhere:true}).filter(row=>!/^(?:all|__none__|type:)/.test(row.key)).map(row=>option(row.label,{location:[row.key]},`filter by items at ${row.label}`))
    : kind==='priority' ? LEVELS.map((name,i)=>option(name[0].toUpperCase()+name.slice(1),{priority:['p'+i]},`filter by ${name} priority`))
    : kind==='type' ? [['habit','Habits'],['task','Tasks'],['event','Events'],['limit','Limits'],['stop','Stop habits']].map(([key,label])=>option(label,{type:[key]},`filter by ${label.toLowerCase()}`))
    : kind==='duration' ? [['quick','Up to 15 minutes','quick items'],['short','Up to 30 minutes','short items'],['long','Over an hour','long items']].map(([key,label,say])=>option(label,{duration:key==='short' ? ['quick','short'] : [key]},`filter by ${say}`))
    : kind==='trait' ? [['pinned','Pinned','pinned items'],['opportunity','Optional','optional items'],['linked','With links','items with links']].map(([key,label,say])=>option(label,{trait:[key]},`filter by ${say}`))
    : [['overdue','Overdue','overdue'],['today','Due today','items due today'],['soon7','Due this week','items due this week'],['undated','No due date','undated items']].map(([key,label,say])=>option(label,{when:[key]},`filter by ${say}`));
  const some=rows.filter(row=>row.count);
  return kind==='topic' || kind==='location' ? some.sort((a,b)=>b.count-a.count) : some;
}
const MORE={label:'All filters',say:'open filters',icon:'adjustments-horizontal'};
const buttons=rows=>[...rows.slice(0,LIMIT).map(({label,say})=>({label,say})),MORE];
// What most people look for, to tap.
const common=()=>buttons([...optionsOf('when').slice(0,2),...optionsOf('priority').filter(row=>/^(?:Urgent|High)$/.test(row.label)).slice(-1).map(row=>({...row,label:row.label+' priority'})),...optionsOf('topic').slice(0,2)]);
const ask=(say,choices)=>({say,choices,ask:true,about:{kind:'filter',asked:true}});
function askKind(kind){
  const rows=optionsOf(kind), name={topic:'topic',location:'place',priority:'priority',type:'type',when:'date',duration:'length',trait:'kind'}[kind];
  return rows.length ? ask(`Which ${name}?`,buttons(rows)) : {say:`Nothing on your list has a ${name} to filter by.`,choices:[MORE]};
}
const askEither=({either,name})=>ask(`${name} is a topic and a place. Which one?`,either.map((sel,i)=>({label:`${i ? 'Place' : 'Topic'}: ${name} (${matching(sel).length})`,say:i ? `filter by items at ${name}` : `filter by ${name} topic`})));

const LEAVE_OUT=()=>ask('A filter can only say what to show, not what to leave out. What should it show?',common());
// Words the filter page has nothing for.
function unknown(words){
  const said=words.replace(ON_LIST,'').replace(QUERY_LEAD,'').trim(), kind=Object.entries(KIND).find(([,names])=>new RegExp(`^(?:${names})$`).test(said))?.[0];
  if(kind)return askKind(kind);
  const close=spelledLike(said,[...topicOptions(),...locationOptions().map(row=>row.name)]);
  if(close)return ask(`I have no filter for “${said}”. Did you mean ${close}?`,[{label:close,say:'filter by '+close.toLowerCase()},MORE]);
  const words_=plainWords(said), hits=words_.length ? load().filter(h=>h?.hid && words_.every(word=>plainWords(h.name).some(own=>own===word || word.length>3 && own.startsWith(word)))) : [];
  if(hits.length)return ask(`“${said}” is not a filter, but ${hits.length===1 ? nameOf(hits[0].hid)+' has' : hits.length+' items have'} it in the name.`,[{label:`Search for “${said}”`,say:'search for '+said},MORE]);
  return ask(`I have no filter for “${said}”. You can filter by date, priority, topic, place or type.`,common());
}
// It was understood, but the filter page has nothing like it. The items are
// named instead, so "move them" still works.
const cannot=({pick,said})=>pick.filter.plain || /\b(?:except|but not|other than|apart from|besides|excluding|minus)\b/.test(said) ? LEAVE_OUT()
  : {say:`The list has no filter for that. ${pick.hids.length ? `${pick.hids.length===1 ? 'There is 1' : 'There are '+pick.hids.length} ${pick.label.replace(/^\d+ /,'')}: ${sayNames(pick.hids,5)}.` : `There are no ${pick.label}.`}`,lock:pick.hids,choices:undefined};
function use(words,{sure=true}={}){
  if(/^(?:only |just )*(?:it|them|this|that|these|those)(?: (?:ones?|items?|tasks?))?$/.test(words))return sure && !isMinimalMode() ? ask('A filter shows one kind of item, like “overdue” or “work”. What should the list show?',common()) : null;
  const read=readWords(words);
  if(isMinimalMode())return read?.sel || sure ? MINIMAL() : null;
  if(!read)return sure ? unknown(words) : null;
  if(read.either)return askEither(read);
  return read.sel ? apply(read.sel) : sure ? cannot(read) : null;
}

// ------------------------------------------------------- one sentence about it

const SHOW='(?:show|display|view|see|look at|pull up|bring up|give me|get me|put up|find)(?: me| us)?';
const GO='(?:open|go to|take me to|jump to|switch to|bring me to|move to)';
const OFF=new RegExp(`^(?:clear|remove|reset|turn off|switch off|stop|cancel|take off|drop|delete|get rid of|disable|undo|close|unset|end|no|lose|i don't want|without)${MY} filters?(?: off| now| any ?more)?$|^(?:turn|switch|take|put)${MY} filters? off$|^(?:unfilter|stop filtering|don't filter)(?: .{0,16})?$|^(?:${SHOW}|(?:go |take me )?back to|bring back)(?: back)? (?:everything|all|it all|them all|all of (?:it|them)|the (?:whole|full|entire|complete|normal|regular) list|all(?: of)?(?: the| my)? (?:items?|things|stuff))(?: again| back)?$`);
const STATE=new RegExp(`^(?:what|which)(?:'s| is| are)?${MY} filters?(?: (?:is|are|do i have|am i using|did i set|have i set|on|active|applied|set|selected|there|in use|being used|currently|now))*$|^(?:is|are)(?: there)?${MY} filters?(?: (?:on|active|set|applied|in use))?$|^(?:am i filtering|is (?:the|my|this) list filtered)(?: .{0,12})?$|^what am i (?:looking at|seeing|filtering(?: by| for)?)$|^(?:what(?:'s| is)|how is) (?:the list|my list|this list|this|the screen) (?:showing|filtered(?: by)?)$`);
const PAGE=new RegExp(`^(?:${SHOW}|${GO}|where are)?${MY} ?(?:filters|filter (?:page|menu|sheet|screen|options?|settings?|panel|list)|filtering options|more filters)$`);
const BARE=new RegExp(`^(?:filter|filter${MY} (?:list|items|things|view|home|home screen|tasks|agenda|it|them|everything)|(?:add|use|set|apply|put on|turn on|pick|choose|change|make|create|switch|start|need|try|i want)(?: (?:a|an|the|my|another|some|different|new|other))* filters?(?: on)?|filter (?:by|for|on))$`);
// "Why is my list so short?" has the same answer as "what filter is on?".
const LOST=/^(?:where (?:did|are|have|is)(?: all)?(?: of)? my (?:other |all )*(?:tasks|items|things|habits|events|stuff|list)(?: go| gone| went)?|why (?:is|are) (?:my |the )?(?:list|tasks|items|habits)(?: so)? (?:short|empty|missing|gone|small)|(?:why )?(?:can't i|i can't|i cannot|i can not|i don't|don't i) (?:see|find)(?: all)?(?: of)? my (?:other |all )*(?:tasks|items|things|habits|events|list)|(?:all )?my (?:other )?(?:tasks|items|habits|events|list) (?:are|is|have|has)(?: all)? (?:gone|missing|disappeared|vanished|empty)|is (?:something|anything) filtered)$/;
const SORT=/^(?:sort|order|group|arrange|rank|organi[sz]e|re-?order)(?:(?: it| them| everything| things|(?: the| my)? (?:home )?(?:list|items|tasks|habits|agenda|screen))? (?:by|in order of) .+|(?: the| my) (?:list|items|tasks))$/;
const LISTED='(?:list|items|things|tasks|habits|events|view|home(?: screen| page)?|screen|agenda|stuff|everything|it|them|this|that)';
// {what, sure} for a sentence that names what should be shown, or null. `sure` is
// said with the word "filter" or "only", so it is never about something else.
function wanted(q){
  let match;
  if(match=q.match(new RegExp(`^(?:re)?filter(?:${MY} (${LISTED}))?(?: (?:by|to|for|on|with|using|down to|so (?:i|it) only (?:see|shows?)|to (?:show|see)))+(?: only| just)?(?: the| my)? (.+)$`))){
    const noun=/^(?:tasks|habits|events)$/.test(match[1] || '') && !/\b(?:tasks?|habits?|events?)\b/.test(match[2]) ? ' '+match[1] : '';
    return {what:match[2]+noun,sure:true};
  }
  if(/^filter out /.test(q))return {out:q.slice(11)};
  if(match=q.match(/^filter (?:only |just )?(?:the |my |all )*(.+)$/))return {what:match[1],sure:true};
  if(match=q.match(/^(?:set|change|switch|put|turn)(?: on)?(?: the| my| a)? filters? (?:on )?(?:to|for|on|by|as)(?: only| just)? (.+)$/) || q.match(/^(?:apply|use|add|make|create|set|put|i want|i need|need)(?: up| on)?(?: a| the| my)? filters? (?:on )?(?:for|by|on|with|to|that shows?)(?: show| see)?(?: only| just)? (.+)$/))return {what:match[1],sure:true};
  if(match=q.match(new RegExp(`^(?:apply|use|turn on|switch on|put on|enable|activate)${MY} (.+?)(?: filters?)(?: on| to .+| on .+)?$`)) || q.match(new RegExp(`^(?:turn|switch|put)${MY} (.+?) filters? on$`)))return {what:match[1],sure:true};
  // "Add overdue filter", but never "add change the air filter".
  if(match=q.match(new RegExp(`^(?:(?:add|set|start|make|create|put|switch to|change to|go to|open|select|choose|pick|try|show|show me|see|give me|i want)${MY} )?(.+?) filters?(?: on| view| to the list| on the list)?$`)))return {what:match[1]};
  if(match=q.match(/^(?:apply|use|add|set|turn on|put on)(?: the| a)? filters? (.+)$/))return {what:match[1],sure:true};
  if(match=q.match(/^apply(?: the| my)? (.+)$/))return {what:match[1]};
  if(match=q.match(new RegExp(`^(?:${SHOW}|keep|leave)(?: only| just)(?: the| my)? (.+)$`)) || q.match(new RegExp(`^(?:only|just) (?:${SHOW}|keep|leave)(?: the| my)? (.+)$`))
    || q.match(/^(?:hide|remove|take away|clear) (?:everything|all|all items|the rest|anything|the others)(?: else)?,? (?:except|but|other than|apart from|besides|that(?:'s| is|isn't| is not| aren't| are not)(?: not)?)(?: for)?(?: the| my)? (.+)$/)
    || q.match(new RegExp(`^${SHOW} (?:nothing|no(?:thing)? items?) (?:but|except|other than)(?: the| my)? (.+)$`))
    || q.match(/^(?:narrow|limit|reduce|restrict|cut)(?: it| (?:the|my|this) list| this| things)?(?: down)? to(?: only| just)?(?: the| my)? (.+)$/))return {what:match[1],sure:true};
  if(match=q.match(new RegExp(`^${SHOW}(?: the| my| all)* (.+?) only$`)))return {what:match[1],sure:true};
  if(match=q.match(new RegExp(`^(?:${SHOW}|where are)(?: all)?(?: of)?(?: the| my)? (.+)$`)))return {what:match[1],show:true};
  if(match=q.match(new RegExp(`^${GO}(?: all)?(?: of)?(?: the| my)? (.+)$`)))return {what:match[1],show:true,go:true};
  return null;
}
// For Siri, which has no list: 'screen' when it can only be about the one in the app,
// true when it may be about the filter that is on, or null. "Show me the overdue
// tasks" is null, because Siri can say those.
export function aboutList(text,{locked=false}={}){
  const q=plainAsk(text), want=wanted(q);
  if(PAGE.test(q) || BARE.test(q) || want && /\bfilters?\b/.test(q) && (want.sure || want.out!=null || !locked && readWords(want.what)))return 'screen';
  return OFF.test(q) || STATE.test(q) || LOST.test(q) || null;
}
const ONE=/\b(?:task|habit|event|meeting|appointment|chore|errand|item|one|thing|limit)$/;
// The whole request, when it is about what the list shows.
export function listCommand(text,{look=false,locked=false}={}){
  const q=plainAsk(text);
  // Only whether it is about the list, without doing it.
  if(look)return OFF.test(q) || STATE.test(q) || PAGE.test(q) || BARE.test(q);
  if(OFF.test(q))return isMinimalMode() ? {say:'The list shows everything.'} : showAll();
  if(STATE.test(q) || LOST.test(q)){
    if(isMinimalMode())return MINIMAL();
    const now=current(), hids=matching(now);
    return Object.keys(now).length ? {say:`The filter shows ${sayFilter(now)}, ${hids.length} in all.`,choices:[ALL,{label:'Change it',say:'change the filter'}],about:{kind:'filter'}} : searchQuery ? {say:`The list shows what matches “${searchQuery}”.`,choices:[ALL]} : {say:'No filter is on. The list shows everything.',choices:common(),about:{kind:'filter',asked:true}};
  }
  if(PAGE.test(q))return openFilters();
  if(BARE.test(q))return isMinimalMode() ? MINIMAL() : ask('What should the list show?',common());
  if(SORT.test(q))return {say:'The list keeps the order of your plan, so it can’t be sorted.'+(isMinimalMode() ? '' : ' It can show only some items.'),...(isMinimalMode() ? {} : {choices:common(),ask:true,about:{kind:'filter',asked:true}})};
  // "Hide the habits": a filter shows, it does not hide. One item called so is snoozed.
  const hide=!locked && q.match(/^(?:hide|don't show(?: me)?|stop showing(?: me)?|i don't want to see)(?: all)?(?: of)?(?: the| my)? (.+)$/)?.[1];
  if(hide && !/\b(?:until|till|for|cards?|weather)\b/.test(hide) && !pickByName(hide,load(),{strict:true})){
    if(/^(?:completed|done|finished)(?: (?:tasks?|items?|things|ones|stuff))?$/.test(hide))return {say:'Finished tasks are not on the list. Search still finds them.'};
    const read=!isMinimalMode() && readWords(hide);
    if(read?.sel || read?.either)return LEAVE_OUT();
  }
  const off=q.match(new RegExp(`^(?:clear|remove|turn off|switch off|stop|cancel|take off|drop|delete|disable|get rid of)${MY} (.+?) filters?$`)) || q.match(new RegExp(`^(?:turn|switch|take)${MY} (.+?) filters? off$`));
  if(off)return lessOf(off[1]) || (filtered() ? {say:`The filter shows ${sayFilter(current())}. “${off[1]}” is not part of it.`,choices:[ALL],about:{kind:'filter'}} : {say:'No filter is on. The list shows everything.'});
  // "Only the work tasks" narrows what is selected, when something is.
  const only=!locked && (/^(?:only |just (?:the |my )?\S+(?: \S+)? ones$)/i.test(text) || / only$/.test(q)) && q.replace(/^(?:only|just) | only$/g,'');
  const want=wanted(q) || only && {what:only};
  if(!want)return null;
  if(want.out!=null)return isMinimalMode() ? MINIMAL() : LEAVE_OUT();
  if(!want.show)return use(want.what,{sure:!!want.sure});
  // "Show me gym": the item that is called so. "Show me today" asks about the day.
  const words=want.what.replace(ON_LIST,'');
  if(pickByName(words,load(),{strict:true}) || /^(?:an?|another|some) /.test(words))return null;
  const read=readWords(words);
  if(!read?.sel && !read?.either || ONE.test(words) && !/\b(?:to-?dos?)\b/.test(words))return null;
  const keys=Object.keys((read.sel || read.either[0]));
  // Hidden items stay hidden, whatever the filter says, until the setting shows them.
  if(read.sel?.trait?.includes('snoozed') && !sortSettings.showSnoozed)return null;
  // "Go to work" is a way, and "where are my places" a question.
  if(want.go && !read.pick.filter.typed && keys.every(kind=>/^(?:topic|location)$/.test(kind)))return null;
  // Everything of one day is the agenda, and not a filter.
  if(read.pick.filter.dated && read.pick.filter.said.some(word=>/^for /.test(word)) && !ON_LIST.test(want.what))return null;
  return use(words,{sure:false});
}

// ------------------------------------------ right after: "also health", "no, work"

function lessOf(words){
  const read=readWords(words), now=current(), sel=read?.sel || read?.either?.find(one=>Object.entries(one).some(([kind,keys])=>keys.some(key=>now[kind]?.includes(key))));
  if(!sel)return null;
  const next={...now};
  let hit=false;
  for(const [kind,keys] of Object.entries(sel))if(next[kind]?.some(key=>keys.includes(key))){hit=true;next[kind]=next[kind].filter(key=>!keys.includes(key));if(!next[kind].length)delete next[kind];}
  return !hit ? null : Object.keys(next).length ? apply(next) : showAll();
}
const swapIn=sel=>{const now=current(), shared=Object.keys(sel).some(kind=>now[kind]);return shared ? {...now,...sel} : sel;};
// `asked`: the buttons of a question are on the screen, so a bare word answers it.
export function listFollow(text,{asked=false}={}){
  const q=(/^(?:(?:now|then|and|and now|okay|ok|so)[, ]+)*(?:just|only) /i.test(text) ? 'only ' : '')+plainAsk(text).replace(/^(?:(?:um|uh|oh|hmm|well)[, ]+)+/,'').replace(/^only /,'');
  if(!filtered() && !asked)return null;
  if(/^(?:(?:turn|switch) (?:it|that|this) off|clear(?: it| that| this| all| them)?|reset(?: it| that)?|remove (?:it|that|this)|take (?:it|that) (?:off|away)|get rid of (?:it|that)|off|cancel(?: (?:it|that|this))?|everything|(?:clear|remove|reset|stop) (?:it|that|this|the filter),? (?:and )?show (?:me )?(?:everything|all(?: .+)?)|show (?:the )?(?:rest|others)(?: too| again)?|stop (?:it|that))$/.test(q))return filtered() ? showAll() : null;
  if(/^(?:show|open|see|view)(?: me)?(?: (?:it|them|those|these|that))?$/.test(q) && filtered())return apply(current());
  if(/^how many(?: items?| tasks?| ones?)?(?: (?:are (?:there|they|those)|is (?:that|it)|do i have|in all|in total))*$/.test(q) && filtered())return listCommand('what filter is on');
  if(/^(?:more|other|others|something else|all(?: the)? filters|more (?:options|choices)|none of (?:these|those|them))$/.test(q) && asked)return openFilters();
  const kind=asked && Object.entries(KIND).find(([,names])=>new RegExp(`^(?:by |a |the )*(?:${names})$`).test(q))?.[0];
  if(kind)return askKind(kind);
  const forms=[
    ['also',/^(?:and|also|plus|add|include|with|as well as)(?: also)?(?: show| include| add)?(?: me)?(?: the| my)? (.+)$/],['also',/^(.+?),? (?:too|as well|also)$/],
    ['only',/^(?:only|just|but only|of (?:those|these|them),?|from (?:those|these|them),?)(?: show| the| my)* (.+?)(?: ones?)?$/],['only',/^(?:which|what)(?: ones?| items?| of (?:those|these|them))* (?:are|is) (.+)$/],['only',/^the (.+?) ones?$/],
    ['less',/^(?:not|without|except|but not|remove|drop|hide|take (?:off|out)|exclude|leave out|minus|no more)(?: the| my)? (.+?)(?: ones?)?$/],
    ['swap',/^(?:(?:no|nope|nah|sorry|actually|wait|instead|i meant?|i said|make (?:it|that)|(?:change|switch|set) (?:it |that )?to|what about|how about|and now|now|try|rather)[, ]+)+(?:show(?: me)?|the|my|by)?\s?(.+?)(?: instead)?$/],['swap',/^(.+?) instead$/],
    ['swap',/^(.+)$/]];
  for(const [way,re] of forms){
    const match=q.match(re), read=match && readWords(match[1]);
    if(!read?.sel && !read?.either)continue;
    if(pickByName(match[1],load(),{strict:true}) && re===forms[forms.length-1][1] && !asked)return null;
    if(read.either)return askEither(read);
    const now=current(), {sel}=read;
    if(way==='less')return lessOf(match[1]) || LEAVE_OUT();
    if(way==='also')return apply(Object.fromEntries([...new Set([...Object.keys(now),...Object.keys(sel)])].map(kind=>[kind,now[kind] && sel[kind] ? [...new Set([...now[kind],...sel[kind]])] : sel[kind] || now[kind]])));
    if(way==='only')return apply({...now,...sel});
    return apply(asked && !filtered() ? sel : swapIn(sel));
  }
  return null;
}

// "What's overdue" was answered. {label, say} to see the same items on the list, or
// null when the filter page has nothing like it.
export function onList(text){
  if(isMinimalMode())return null;
  const q=plainAsk(text).replace(new RegExp(`^(?:${SHOW}|list|read(?: me)?|tell me(?: about)?|do i have any(?:thing)?|have i got any(?:thing)?|(?:is there |are there )?any(?:thing)?|how many)(?= )`),'').trim(), read=readWords(q.replace(/ (?:do i have|have i got|are there|is there|left|open)$/,''));
  if(!read?.sel || read.pick.filter.said.some(word=>/^for /.test(word)) && !read.pick.filter.typed)return null;
  const hids=matching(read.sel), now=current();
  if(!hids.length || Object.keys(read.sel).every(kind=>JSON.stringify(now[kind])===JSON.stringify(read.sel[kind])))return null;
  return {sel:read.sel,choice:{label:'Show on the list',say:'show only '+read.said,icon:'list'}};
}
// "Show me shopping", and nothing is called so: what it can show, to tap.
export function notOnList(text){
  const words=!isMinimalMode() && wanted(plainAsk(text)), said=words?.show && !words.go && words.what;
  return said && /^(?:show|display|pull up|bring up|give me)\b/.test(plainAsk(text)) && said.split(' ').length<4 && !/^(?:an?|another|some|how|what|where|when|why|who|which|if|whether|me|you|us|it|this|that|them|more|less|all|maps?)\b/.test(said) ? unknown(said) : null;
}
export const showThese=sel=>isMinimalMode() ? MINIMAL() : apply(sel);
