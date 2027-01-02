// The conversation. First the items are locked - by name, by a description or by
// tapping them - and then the change is taken. One sentence can do both.
//
// Where a request belongs is settled first: the list and its filters (list.js),
// a page or a day (go.js), a setting, an item, or a question. What was done is
// said, with the next step as a button. What fits two places is asked.
//
// A single clear change that can be undone is made at once and read back.
// Several items, deleting, and a name that was not heard clearly are asked first.
import {eitherOf, matchSpoken, nameToIt, phrases, plainWords, readWhen, sayClock, sayDay, sayLength, sayList, spokenDay, tidy, PARTS} from './words.js';
import {asNew, clearlyNew, oddName, plainErrand, soundsNew, timeLast} from './create.js';
import {EDIT_REST, EDIT_VERB, plainRequest, spokenEdit} from './edits.js';
import {asksForPlan, readScope} from './scope.js';
import {readCompletion} from './commands.js';
import {isQuestion, joinSpokenList} from './items.js';
import {preferOpen, speakable} from './answers.js';
import {NOUN, pickByFilter, pickByName} from './pick.js';
import {mention, nameIn} from './mention.js';
import {closestQuestions, saysNothing, worthAdding} from './rescue.js';
import {pastDay, gaveUp, plainly, withoutReason} from './plain.js';
import {nearItems, spelledLike} from './near.js';
import {readChange, readTwo} from './slots.js';
import {askedItem, askedShort, otherwise, sameAs} from './asks.js';
import {readState} from './states.js';
import {asRequest} from './requests.js';
import {blame, chat} from './chat.js';
import {laterPlan} from './later.js';
import {readAround} from './around.js';
import {findPlace} from './places.js';
import {readItemUndone, readUndone} from './undone.js';
import {changedField, fieldOf, readReaction, readRemark, sameWith} from './follow.js';
import {createMending} from './mend.js';
import {askedReminder, planReminder, readReminder, sayReminders, wantsReminder} from './reminders.js';
import * as list from './list.js';
import {APP_WORDS, dayToOpen, goCommand, howTo, nearest} from './go.js';
import {settingFollow} from './settings.js';
import * as app from './app.js';

const CLOSE=/^(?:stop(?: listening| talking)?|close|close (?:the )?(?:assistant|voice|panel)|bye|goodbye|good bye|that's (?:all|it|everything)|that is all|that'll be all|(?:i'm |i am )?(?:done|finished) for (?:the day|today|now)|good ?night|nothing(?: else)?|no thanks|no thank you|i'm (?:done|finished|good)|all done|we're done|go away|thank you|thanks(?: a lot| so much)?|quit)$/;
const THANKS=/^(?:thanks|thank you|that helps|that's (?:great|helpful|perfect))\b(?: \S+){0,5}$/;
// What follows a whole saved name when something is said about it.
const ABOUT_IT=/^(?:(?:is|has|can|should|must|will)(?:n't|not)?|can't|won't|(?:doesn't )?needs?|only|every|once|twice) /i;
const ACK=/^(?:(?:ok|okay|alright|all right|cool|good|great|perfect|nice|awesome|excellent|lovely|got it|sounds good|makes sense|that works|fine|very good|good job|good work|well done|nice one|amazing|wonderful)\b[ ,]*)+(?:then|thanks|thank you|now)?$/;
const YES=/^(?:yes|yeah|yea|yep|yup|ya|sure|ok|okay|correct|right|that's right|that's correct|exactly|do it|do that|go ahead|go for it|please do|confirm|confirmed|sounds good|looks good|absolutely|definitely|of course|affirmative|fine|perfect|great|yes please|sure thing|save(?: it)?|all of them|both)\b[, ]*/;
const NO=/^(?:no|nope|nah|skip(?: it| that)?$|leave (?:it|them|that)(?: alone| as (?:it is|they are))?$|don't|do not|wrong|not that(?: one)?|that's (?:wrong|not (?:right|it))|wait|hold on|cancel(?: that| it)?|never ?mind|forget it|stop)\b[, ]*/;
const FIX=/^(?:(?:oh|ah|ok|okay|uh|um|hmm)[, ]+)*(?:no|nope|sorry|actually|wait|i mean|i meant|i said|no i (?:said|meant)|make that|rather|instead)\b[, ]*(?:(?:i (?:said|meant|mean)|actually|make that|make it|rather|sorry|no|nope|wait|oops)[, ]+)*/;
const CLEAR=/^(?:clear|(?:clear|cancel|drop|forget|reset|empty)(?: the| my)? (?:selection|selected(?: items?| ones?)?|choice)|(?:un|de)select(?: all| everything| them| it| that| these)?|(?:(?:switch|change|choose|pick|select|use) (?:to )?)?(?:an(?:other)?|(?:a )?different|the next|a new)(?: item| one| task| habit| event)|(?:switch|change) items?|(?:the |that's the )?wrong (?:item|one|task|habit|event)|(?:something|anything) else|next(?: item| one)?|start over|new selection|let (?:it|them) go|unlock(?: it| them| all)?)$/;
const WHAT=/^(?:what(?:'s| is| are|'re)?|which(?: ones?| items?)?(?: are| is)?|show me what's|read(?: me)?)(?: (?:the|my|these|those|they|them|items?|ones?|currently))* ?(?:selected|locked|picked|chosen|selection|are they|they|them)$|^(?:what|which) (?:item|items|one|ones) (?:is|are) (?:this|that|it|these|those|they|selected|locked)$/;
const HELP=/^(?:help(?: me)?|what can (?:i|you) (?:say|do|ask)|what (?:do i|should i|can i) say|how does this work|how do(?:es)? (?:i|this) (?:use this|work)|(?:show|tell) me what (?:you|i) can (?:do|say|ask)|what(?:'s| is) (?:this(?: app)?|tings)(?: for)?|who are you|what are you|(?:show |give )?(?:me )?(?:some )?(?:examples?|commands?|options))$/;
const REPEAT=/^(?:(?:please )?repeat(?: that| it)?|(?:sorry |can you |could you |please )*(?:say|read|tell me) (?:that|it|the name|the last one)(?: to me)?(?: back| again| once more)+(?: to me)?(?: (?:a bit |more )?(?:slower|slowly))?|(?:can you |could you |please )*read (?:that|it) back(?: to me)?|again|what(?: did you say| was that)?|pardon(?: me)?|sorry|huh|come again|i didn't (?:hear|catch)(?: that| you)?)$/;
const UNDO=/^(?:scratch (?:that|it)|undo(?: that| it| this)?(?: (?:the |my |that )?last(?: one| change| thing| action| edit)?)?(?: (?:i did|i made|i said|you did|please|again))?|undo (?:the|that|my) (?:change|edit)|take (?:that|it) back|revert(?: that| it)?|put (?:it|that|them) back(?: the way (?:it|they) (?:was|were))?|change (?:it|that) back)$/;
// Takes back what was just changed. After an answer there is nothing to take back.
const WRONG=/^(?:(?:no|nope|oops|sorry)[, ]+)*(?:(?:that's|that is|that was|this is|it's|you got (?:it|that|this)) (?:wrong|incorrect|a mistake|not (?:right|correct|it|what i (?:said|meant|wanted|want|asked(?: for)?)))|not what i (?:said|meant|wanted|asked(?: for)?)|i didn't (?:say|mean|ask for|want) (?:that|it|this|to)|i don't want (?:that|this)|you misunderstood(?: me)?|(?:i made|that was) a mistake|that was an accident|my mistake|oops)$/;
const CLOCK=/^what(?:'s| is) (?:the )?(?:time|date|day)(?: today| now| is it)?$|^which day is (?:it|today)(?: today)?$|^what day are we on$|^what(?:'s| is) today's date$|^what time$|^what (?:time|day|date)(?: of the week)? is (?:it|today)(?: today| now)?$/;
const FROM_TO=new RegExp(`\\b(today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) (?=${phrases.CLOCK_ANY} (?:to|until|till|-) ${phrases.CLOCK_ANY}$)`,'i');
const MEET=/^(?:(?:an?|my|the) )?(?:meeting|appointment|interview|lunch|dinner|breakfast|brunch|coffee|call) with \S/i;
const PLURAL=/\b(?:them all|all of (?:them|those|these)|(?:all )?(?:those|these)(?: (?:items?|ones|tasks?|habits?|events?|things))?|both(?: of them)?|everything selected|the selected (?:items?|ones|tasks?)|them|each of them|(?:the|this|that|my) (?:item|task|habit|event|one|appointment|meeting|reminder)|the selection)\b/i;
const DELETE=/^(?:delete|remove|erase|trash|bin|get rid of|throw (?:away|out)|scrap|cancel) it(?: (?:completely|entirely|for good|for real|altogether|already|right now|now|forever|please|from (?:my |the )?(?:list|calendar|tings)))*$|^(?:delete|remove|erase|trash)$|^i (?:don't|do not|no longer) need it(?: anymore)?$/;
const START=/^(?:start|begin|time|run)(?: (?:it|now|the timer|a timer|the session|a session|timer|session)| (?:a |the )?(?:timer|session) (?:for|on) it)*$|^i'm (?:starting|doing) it(?: now)?$/;
const OPEN=/^(?:open|show(?: me)?|view|see|go to|bring up)(?: the details (?:of|for)| details (?:of|for))? it$|^(?:open|show(?: me)?)(?: the| its)? details$|^open$/;
const FINISHED=/^(?:done|finished|i'm done|all done|complete|completed)$/;
const UNUSED=new RegExp(`\\b(?:not|no|before|after|until|till|except|unless|only|but|${phrases.DAY}|${phrases.MANY}|[ap]m)\\b`,'i');
const QUESTION=/^(?:what|when|how|why|where|who|which|did|do (?:i|we|you|they)|does|is|are|am|was|were|have|has|tell|show|list|read|brief|any(?! ?(?:day|time|where))|if|will|can i|should|catch me up|any(?:thing|one))\b/;
const LEADS_CHANGE=/^(?:at|in|on|for|after|before|between|from|by|until|till|to|every|each|only|not|no|once|twice|daily|weekly|monthly|due|with|without|around|during|starting|any ?where|any ?time|when(?:ever)? (?:i|it|the))\b/;
const NOT_NO=/^no (?:due|deadline|date|time|topic|tag|reminders?|limit|place|location|priority|end|repeat|longer|more|link|note|earlier|later)\b/;
// Words that begin a chore. Without a day it is only offered, never added.
const TODO=/^(?:buy|pick up|order|call|text|phone|email|message|pay|book|clean|wash|fix|repair|return|send|print|visit|cook|bake|renew|sign|submit|write)\b .+/;
// Words that ask for something new, whatever is saved already.
const ADDS=/^(?:add|create|new|schedule|book|block|plan|remind|arrange|set|make|put|pencil|capture|jot|note|start|track|begin|limit|i (?:need|have|want|must|should|gotta)(?! to (?:move|push|slide|shift|bump|reschedule|postpone|mark|skip|change|cancel|delete|remove|rename)\b)|i've got|don't forget|remember)\b/i;
const REMINDS=/ (?:I’ll remind you|An alarm will ring|Reminders only come) .*$/;
const HELP_TEXT='I’m made for simple requests, one at a time. Change something: “move the dentist to Friday at 3” or “mark the gym done”. Ask: “when am I free tomorrow”, “what did I miss today” or “will it rain tonight”. Look around: “show only overdue”, “open Friday” or “dark mode”. You can also tap items first, and then say the change.';

// "Move Dentist to Friday, move it to 4 PM, set the start reminder to notification,
// and set the event lead to 1 hour before": nobody says that.
const STEP=/(?:, and |, | and )(?=(?:set|moved?|plan(?:ned)?|make|made|mark(?:ed)?|pin(?:ned)?|skip(?:ped)?|clear(?:ed)?|renamed?)\b)/i;
function asSaid(say){
  say=say.replace('Events reserve their time and cannot be marked done.','Events don’t need to be marked done. They pass on their own.');
  if(!/\bset the start reminder to\b|\bmoved? it to\b/i.test(say))return say;
  const [,body,end]=say.match(/^(.*?)([.?](?: .*)?)$/s) || [,say,''];
  let bell='', lead='', about='';
  const steps=[];
  for(const step of body.split(STEP)){
    const on=step.match(/^set the start reminder to (notification|ringing alarm)( for .+)?$/i), before=step.match(/^set the (?:event|start) lead to (.+?)( for .+)?$/i), at=step.match(/^moved? it to (\d.*|noon|midnight)$/i);
    if(on)bell=/alarm/i.test(on[1]) ? 'an alarm' : 'a reminder';
    else if(before)lead=' '+before[1].replace(/\bmin\b/,'minutes').replace(/\bhr\b/,'hour');
    else if(at && /^moved? .+ to (?!.* at ).*(?:day|tomorrow|\d)$/i.test(steps.at(-1) || ''))steps.push(steps.pop()+' at '+at[1]);
    else steps.push(step);
    about=(on || before)?.[2] || about;
  }
  if(!steps.length || lead && !bell)return say;
  const text=joinSpokenList(steps)+about;
  return text.charAt(0).toUpperCase()+text.slice(1)+(bell && `, with ${bell}${lead}`)+end;
}

const MOVE_HOUR=new RegExp(`^(?:move|reschedule|shift|change|push|set|put) it (?:to|for|at) (?:at )?(${phrases.CLOCK_ANY})$`);
// "Move the gym to 7 AM", said at ten, is about tomorrow.
const isOver=hour=>{const at=readWhen('today at '+hour,Date.now()), now=new Date();return at?.minute!=null && at.minute<now.getHours()*60+now.getMinutes();};
const ALLOWED='(?:the |its )?(?:allowed (?:hours|times?|window)|time window)', AT=`(${phrases.CLOCK_ANY})`;
const HOURS=[new RegExp(`^(?:(?:set|change|make) )?${ALLOWED}(?: (?:to|are|is|from|between))* ${AT} (?:to|until|till|and|-) ${AT}$`,'i'),
  new RegExp(`^(?:(?:set|change|move) the )?(?:start|begin|beginning)(?: of)? ${ALLOWED} (?:at|to|from) ${AT}$`,'i'),new RegExp(`^(?:(?:set|change|move) the )?(?:end|stop|finish)(?: of)? ${ALLOWED} (?:at|to|by) ${AT}$`,'i')];
// "End allowed hours at 8 PM" is "do it before 8 PM" for the item in use.
// The other end stays, when the new one is clear.
const allowedHours=(text,h)=>{
  const [both,start,end]=HOURS.map(re=>text.match(re)), sure=/[ap]m$|noon|midnight/i, has=minute=>minute!=null && sayClock(minute);
  if(both)return `between ${both[1]} and ${both[2]}`;
  // "End at 8" is in the evening.
  if(end && !sure.test(end[1]) && !/^(?:1[2-9]|2\d|0)/.test(end[1]))end[1]+=' pm';
  if(start)return sure.test(start[1]) && has(h?.allowedTimeEnd) ? `between ${start[1]} and ${has(h.allowedTimeEnd)}` : 'only after '+start[1];
  return !end ? null : sure.test(end[1]) && has(h?.allowedTimeStart) ? `between ${has(h.allowedTimeStart)} and ${end[1]}` : 'do it before '+end[1];
};
// `readBack`: Siri shows nothing, so it says a change and waits for a yes before it
// is made. Nothing is asked twice: `agreed` is set when this turn answers a question.
export function createTalk({onLock=()=>{},busy=()=>{},readBack=false}={}){
  let agreed=false;
  const agree=(ask,run)=>readBack && !agreed && ask ? confirm(ask,run) : run();
  const born=new Set();
  let toldPhone=false;
  let locked=[], pending=null, choosing=null, question=null, last='', recent=null, justChanged=false, clock=null, asked=null, before=null, heard='', doubt=false;
  // What the last turn did or asked, for "no, Tuesday" and "same for the walk":
  // {words, hids, field, changed, pending, say}, {add, name, text} or {answer, text, hid, names}.
  let past=null, did=null, field=null, waiting=null, ended=null, earlier='';
  // The place the last turn was about, for "also health", "turn it off", "no, light":
  // {kind:'filter' | 'setting' | 'page' | 'take' | 'answer', ...}.
  let spot=null, place=null, offered=[], called=false;
  // The items were locked by an answer, and not by asking for them.
  let listed=false;
  // The sentence ended with a question mark.
  let inquires=false;
  const undos=[];
  const reply=(say,more={})=>({say:asSaid(say),...more});
  const missed=say=>reply(say,{missed:true});
  const count=hids=>hids.length===1 ? app.nameOf(hids[0]) : hids.length===2 ? 'both items' : hids.length+' items';
  const remember=(undo,label)=>{if(undo){undos.push({undo,label});if(undos.length>20)undos.shift();}};
  const lock=hids=>{
    const next=[...new Set(hids)].filter(hid=>app.nameOf(hid));
    const same=next.length===locked.length && next.every(hid=>locked.includes(hid));
    locked=next;listed=false;
    if(next.length===1)recent={hid:next[0],at:Date.now()};
    if(!same)onLock(locked.slice());
  };
  const live=()=>{const next=locked.filter(hid=>app.nameOf(hid));if(next.length!==locked.length)lock(next);return locked;};

  // ------------------------------------------------------------- asking first

  const confirm=(say,run,{yes='Yes',no='No'}={})=>{pending={run,say};return reply(say,{confirm:true,choices:[{label:yes,say:'yes'},{label:no,say:'no'}]});};
  const choose=(hids,then,say='Which one?')=>{
    choosing={hids,then,say};
    return reply(say+' '+joinSpokenList(hids.map((hid,i)=>`${i+1}, ${app.nameOf(hid)}`))+'.',{pick:true,choices:hids.map((hid,i)=>({label:app.brief(hid),say:'number '+(i+1),hid})),ask:true});
  };
  const ORDER=['first','second','third','fourth','fifth','sixth','seventh','eighth'], COUNT=['one','two','three','four','five','six','seven','eight'];
  // "The second one" and "number two" as a place in a list, or -1.
  function numbered(q,many){
    if(/^(?:the )?last(?: one)?$/.test(q))return many-1;
    const word=q.match(/^(?:(?:the|number|option|choice|item) )*(\w+)(?: one| option| item)?$/)?.[1]?.replace(/(?<=\d)(?:st|nd|rd|th)$/,'');
    const at=[ORDER.indexOf(word),COUNT.indexOf(word),/^\d$/.test(word) ? Number(word)-1 : -1].find(i=>i>=0);
    return at<many ? at : -1;
  }
  function chosen(q,hids){
    if(/^(?:all(?: of them)?|every(?:thing| one)|(?:them )?all)$/.test(q) || hids.length===2 && /^both(?: of them)?$/.test(q))return hids;
    if(/^(?:the )?last(?: one)?$/.test(q))return hids.slice(-1);
    const said=q.match(/^(?:(?:the|number|option|choice|item) )*(\w+)(?: one| option| item)?$/)?.[1], word=ORDER.includes(said) ? said : said?.replace(/(?<=\d)(?:st|nd|rd|th)$/,'');
    const at=[ORDER.indexOf(word),COUNT.indexOf(word),/^\d$/.test(word) ? Number(word)-1 : -1,{to:1,too:1,for:3,won:0}[word] ?? -1].find(i=>i>=0);
    if(at!=null && hids[at])return [hids[at]];
    const rows=speakable(load()).filter(row=>hids.includes(row.hid));
    const found=matchSpoken(rows,q.replace(/^(?:the|my) /,''));
    if(found.rows.length===1 && !found.rest.length)return [found.rows[0].hid];
    // Same names differ by their day: "the Friday one".
    const day=q.replace(/^the /,'').replace(/ one$/,''), named=hids.filter(hid=>app.labelOf(hid).toLowerCase().includes(day));
    return day.length>2 && named.length===1 ? named : null;
  }

  // A question with its own answers: [{label, test, run}]. "Yes" is not one.
  const pickOne=(say,answers)=>{pending={say,answers};return reply(say,{pick:true,ask:true,choices:answers.map(({label})=>({label,say:label.toLowerCase()}))});};
  // ------------------------------------------------------------ making changes

  // What a change does, without the item: "set the priority to high".
  const actionOf=(out,name)=>out.said ? out.said.text+(out.said.scope ? ' '+out.said.scope : '') : String(out.proposal || '').replace(/\?$/,'').replace('For '+name+', ','');
  const PAST={keep:'kept',make:'made',stop:'stopped',pin:'pinned',unpin:'unpinned',plan:'planned',skip:'skipped',log:'logged',set:'set',put:'put',let:'let',cancel:'cancelled',aim:'aimed'};
  const pastTense=text=>text.replace(/(^|, |, and | and )(pin|unpin|rename|allow|end|start|clear|move|keep|remove|add|skip|plan|mark|log|snooze|cancel|make|stop|change)\b/gi,(all,lead,word)=>{const verb=word.toLowerCase();return lead+(PAST[verb] || (verb.endsWith('e') ? verb+'d' : verb+'ed'));});
  const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);
  function sayDone(out,name){
    // Moves, completions and new names already say what happened.
    if(!/^Updated /.test(out.answer))return out.answer;
    const action=pastTense(actionOf(out,name)), note=out.said?.note ? ' '+out.said.note : '';
    if(!action)return out.answer;
    if(action.includes(name))return upper(action)+'.'+note;
    return upper(/\bit\b/.test(action) ? action.replace(/\bit\b/,()=>name) : action+' for '+name)+'.'+note;
  }
  // The same before it happens, for a button: "Set the length to 45 minutes for Dentist".
  function sayWill(out,name){
    const proposal=String(out.proposal || '').replace(/\?$/,''), action=actionOf(out,name);
    if(!action || action===proposal)return proposal || name;
    return upper(action.includes(name) ? action : /\bit\b/.test(action) ? action.replace(/\bit\b/,()=>name) : action+' for '+name);
  }
  function commit(results,say,hids){
    // The automatic reminder of an item that was just added goes along with it.
    const kept=hids?.length===1 && results.length===1 && born.has(hids[0]) && app.followReminder(hids[0],results[0]);
    if(kept){results=[kept.out];say+=' '+kept.say;}
    const done=app.saveChanges(results);
    if(done.error)return reply(done.error);
    if(done.conflicts.length && done.conflicts.length===results.length)return reply('That item changed in the meantime, so I left it as it is.');
    field=changedField(results[0]?.updates?.[0],results[0]?.settingsDelta?.reminder ? 'remind' : '');
    remember(done.undo,say);
    if(hids)lock(hids);
    return reply(say,{changed:true});
  }

  // Every change is kept as the last thing done, so it can be put right.
  // "I vacuumed last week" is done, but not today. Which day?
  function whichDay(text,data){
    const hit=text.match(/^(.+?) (?:some ?time )?(?:(?:over |during |on |at |in )?(?:(?:the |this )?(last|past) (week|weekend)|(?:the|this) (weekend))|this week|the other day|(?:a )?few days ago|recently)$/i), item=hit && mention(hit[1],data);
    const hids=item?.words==='mark it done' ? item.hids : hit && live().length===1 && /^(?:i|we)(?:'ve| have)? (?:did|done|finished) (?:it|that|this)$/i.test(hit[1]) ? live() : [];
    if(hids.length!==1)return null;
    const today=assistantDayBase(Date.now()), now=new Date(today).getDay(), sunday=now || 7;
    const back=hit[3]==='weekend' || hit[4] ? [sunday,sunday+1] : hit[2] ? [1,2,3,4].map(day=>now+day) : [1,2,3,4];
    lock(hids);
    const choices=back.map(days=>({label:days===1 ? 'Yesterday' : new Date(assistantAddCalendarDays(today,-days)).toLocaleDateString('en-US',days<7 ? {weekday:'long'} : {weekday:'short',month:'short',day:'numeric'}),say:days===1 ? 'yesterday' : days+' days ago'}));
    spot={kind:'take',choices:true,take:said=>{
      const when=pastDay('i did it '+tidy(said).toLowerCase().replace(/^(?:(?:it was|i think|maybe|probably|on|um|uh)[, ]+)+/,'').replace(/[.!?]+$/,'')).replace(/^i did it (?:on )?/,'');
      return /^(?:yesterday|last night|\d+ days ago)$/.test(when) ? change('mark it done '+when,hids) : /^(?:last )?\w+day$/.test(when) ? change('mark it done on '+when.replace('last ',''),hids) : null;
    }};
    return reply(`Which day did you do ${app.nameOf(hids[0])}?`,{ask:true,choices});
  }
  async function change(words,hids,options={}){
    field=null;
    const out=await changeItems(words,hids,options);
    if(!options.dry && !out.missed && !out.undone)did={words,hids,field:/^(?:leave it out|skip)/i.test(words) ? 'skip' : field || fieldOf(words),changed:!!out.changed,pending:!!(out.confirm || pending),ask:!!out.ask,say:out.say,name:hids.length===1 ? app.nameOf(hids[0]) : '',text:heard};
    return out;
  }
  // `dry` only looks: {ready, label, run} when the change would work.
  async function changeItems(words,hids,{unsure=false,dry=false}={}){
    const single=hids.length===1, name=single && app.nameOf(hids[0]);
    if(!dry)lock(hids);
    let text=tidy(words), q=text.toLowerCase();
    const topic=q.match(/^(?:add|put)(?: it (?:to|in|under))?(?: the)? (.+?)(?: topic| tag)?$/)?.[1];
    const swap=q.match(/^(?:change|switch|make|set|update) (?:the |its )?(?:topic|tag|category|label) (?:to |into |as )?(.+)$/)?.[1];
    if(swap && topicOptions().some(row=>row.toLowerCase()===swap)){text=`set the topic to ${swap}`;q=text;}
    if(topic && topicOptions().some(row=>row.toLowerCase()===topic)){text=`add the ${topic} topic`;q=text;}
    // "Next Friday" for something that is on this Friday is a week later.
    const next=single && q.match(/\bnext (?:(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?! of)/)?.[0], this_=next && spokenDay(next,Date.now());
    if(this_ && app.dayOf(hids[0])===this_){text=text.replace(new RegExp(next,'i'),new Date(assistantAddCalendarDays(this_,7)).toLocaleDateString('en-US',{month:'long',day:'numeric'}));q=text.toLowerCase();}
    if(app.unsavedEdits(hids))return reply('Save or cancel the edits you have open first.');
    const minds=single && app.onPhone() && readReminder(q,Date.now());
    if(minds && !minds.what)return remindOne(hids[0],minds,dry);
    const out_=q.match(/^leave it out(?: (.+))?$/);
    if(out_){
      const event=eventOnly(hids);
      text=event ? 'cancel it'+(single && !app.repeats(hids[0]) ? '' : ' '+(out_[1] || app.nextDate(hids[0])).replace(/^on /,'')) : /^the task /.test(app.labelOf(hids[0])) ? 'move it' : 'skip '+(out_[1] || 'today');q=text;
    }else if(/^skip it(?: |$)/.test(q) && single){text=own(q.replace(/^skip it$/,'skip it '+(app.repeats(hids[0]) ? app.nextDate(hids[0]) : 'today')),hids);q=text.toLowerCase();}
    else if(/^skip it(?: |$)/.test(q)){text=own(q.replace(/^skip it$/,'skip it today'),hids);q=text.toLowerCase();}
    if(single && app.repeats(hids[0]) && /^(?:skip|cancel) (?:it )?(?:for )?this week$/.test(q)){
      const days=app.datesThisWeek(hids[0]);
      if(!days.length)return reply(`${name} doesn’t come up again this week.`);
      return days.length===1 ? change('cancel it '+days[0],hids) : reply(`Which day this week should I cancel ${name}?`,{ask:true,choices:days.map(day=>({label:upper(day),say:'cancel it '+day}))});
    }
    if(/^cancel it$/.test(q) && single && app.repeats(hids[0])){
      const next=app.nextDate(hids[0]).replace(/,.*/,'');
      return pickOne(`Cancel ${name} once, or every time?`,[
        {label:upper(next)+' only',test:/^(?:(?:just|only) )?(?:for |on )?(?:once|one|(?:the |this )?(?:next|one)(?: one| time| date)?|(this |next )?(?:today|tomorrow|\w+day))(?: only| time)?$/,run:said=>change('cancel it '+(said.match(/(?:on )?\b(?:(?:this|next) )?(?:today|tomorrow|\w+day)\b/)?.[0] || next),hids)},
        {label:'Every time',test:/^(?:all(?: of (?:them|it))?|(?:all|every)(?: the)? (?:times?|dates?|weeks?|days?)|every one|always|for good|forever|completely|delete(?: it| them)?|(?:the )?(?:whole|entire|full)? ?series|everything)$/,run:()=>askDelete(hids)}]);
    }
    if(/^(?:make it (?:recurring|repeat(?:ing)?|a recurring \w+)|repeat it)$/.test(q))return reply('How often? For example “every day”, “every Monday” or “twice a week”.',{ask:true});
    if(/^(?:make|turn|mark|set|change|switch)(?: it)?(?: into| as| to)? an? (?:event|appointment|meeting)$/.test(q) && single)return eventOnly(hids) ? reply(name+' is already an event.') : /^the task /.test(app.labelOf(hids[0])) && app.timed(hids[0]) ? reply(app.brief(hids[0])+'. It stays at that time, like an event.') : reply(`When is ${name}? Say the day and the time.`,{ask:true});
    const part=q.match(/^(?:change|edit|update|adjust|fix|set) (?:the |its )?(priority|length|duration|frequency|topic|place|location|name|title|day|date|due date|deadline)(?: (?:of|for|on) it)?$/)?.[1];
    if(part && single && !dry){
      field={duration:'length',frequency:'often',location:'place',title:'name',date:'day','due date':'day',deadline:'day'}[part] || part;
      return mending.askPart(field,hids);
    }
    if(/^remind me about it (?:today|tonight|tomorrow|on |at |in )/.test(q) && eventOnly(hids))return reply('A reminder for an event goes before it. Say “remind me an hour before”.');
    if(/^stop it$/.test(q))return pickOne(`Delete ${single ? name : 'them'}, or hide ${single ? 'it' : 'them'} for a while?`,[
      {label:'Delete',test:/^(?:delete|remove|get rid of|erase|stop)(?: it| them)?$|^(?:for good|forever|completely)$/,run:()=>askDelete(hids)},
      {label:'Hide for a week',test:/^(?:(?:hide|snooze|pause)(?: it| them)? )?for a week$/,run:()=>change('snooze it for a week',hids)},
      {label:'Hide for a month',test:/^(?:(?:hide|snooze|pause)(?: it| them)? )?for a month$/,run:()=>change('snooze it for a month',hids)}]);
    // A habit has no due date. "To this evening" needs a time, "to the weekend" a day.
    const aim=single && !dry && /^the habit /.test(app.labelOf(hids[0])) && q.match(/^(?:move|push|shift|reschedule|schedule|plan|put|do|switch|bump) it (?:to |for |on |until |till )?(?:(tonight|this (?:morning|afternoon|evening))|(?:the |this )?(?:coming )?weekend)$/);
    if(aim && !aim[1])return change('plan it '+(new Date().getDay()%6 ? 'on saturday' : 'today'),hids);
    if(aim){
      const at=new Date(), minute=at.getHours()*60+at.getMinutes(), hours={morning:[8,9,10],afternoon:[13,15,16],evening:[18,19,20],tonight:[19,20,21]}[aim[1].replace('this ','')].filter(hour=>hour*60>minute+5);
      if(!hours.length)return change('plan it today',hids);
      clock={hid:hids[0],day:'today',half:aim[1]==='this morning' ? 'am' : 'pm'};
      return reply(`What time ${aim[1]}?`,{ask:true,choices:hours.map(hour=>({label:sayClock(hour*60),say:`plan it today at ${sayClock(hour*60)}`}))});
    }
    // A habit that is off today is skipped. It is not deleted for that.
    const off=q.match(/^(?:cancel|drop|call off) it (?:for |on )?(today|tonight|this (?:morning|afternoon|evening))$/);
    if(off && hids.every(hid=>/^the habit /.test(app.labelOf(hid))))return change('skip it today',hids);
    if(DELETE.test(q))return askDelete(hids);
    const date=q.match(/^(?:cancel|delete|remove|skip) it (?:on |for )?(today|tomorrow|(?:next |this )?\w+day)$/);
    if(date && single && eventOnly(hids) && !app.repeats(hids[0]) && !app.isOn(hids[0],date[1]))return reply(`${app.brief(hids[0])}. Nothing was cancelled.`);
    if(/^skip /.test(q) && !single && hids.some(hid=>/^the task /.test(app.labelOf(hid))))return reply('Tasks can’t be skipped. Say “move them to tomorrow”, or “hide them until tomorrow”.',{ask:true});
    if(date && hids.every(hid=>/^the (?:event|task) /.test(app.labelOf(hid))) && !(single && app.repeats(hids[0])))return askDelete(hids,text);
    if(/^(?:move|reschedule|postpone|push|delay|change|shift|schedule|plan) it(?: back| forward)?(?: to| for| on| until)?$/.test(q))return reply(`When should I move ${single ? name : 'them'} to?`,{ask:true});
    // "A bit later" and "less often" say where to, but not how far.
    const nudge=q.replace(/ it (?:back|out) (?:a (?:little|bit|little bit)|slightly|some)$/,' it later').replace(/ it (?:forward|up) (?:a (?:little|bit|little bit)|slightly|some)$/,' it earlier').match(/^(?:move|make|push|start|have|do|put|set) it (?:a (?:little|bit|little bit|touch|tad) |slightly |somewhat |much |even )(later|earlier|sooner)$|^(?:move|make|push|start|set) it (later|earlier|sooner)$/);
    if(nudge && !dry){
      const way=(nudge[1] || nudge[2])==='later' ? 'later' : 'earlier', long=hids.every(hid=>/^the task /.test(app.labelOf(hid)) && !app.timed(hid));
      return reply(`How much ${way}?`,{ask:true,choices:(long ? ['a day','2 days','a week'] : ['15 minutes','30 minutes','an hour']).map(size=>({label:upper(size)+' '+way,say:`move it ${size} ${way}`}))});
    }
    if(/^(?:add|write|make|take|leave)(?: it)?(?: a| the)? (?:note|comment|description)s?\b/.test(q))return reply('Items have no notes in Tings. You can change the name instead: “rename it to …”.');
    if(dry && (START.test(q) || OPEN.test(q)))return {ready:true,label:(START.test(q) ? 'Start a timer for ' : 'Open ')+name,run:()=>change(words,hids)};
    if(START.test(q))return single ? done(app.startTimer(hids[0])) : reply('I can time one item at a time. Which one?');
    if(OPEN.test(q)){
      if(!single)return reply('I can open one item at a time. Which one?');
      return app.openItem(hids[0]) ? done({say:'Here is '+name+'.',quiet:true}) : reply('I couldn’t open '+name+'.');
    }
    if(/^(?:duplicate|copy|clone) it$|^make (?:a copy|another)(?: (?:of|like) it)?$|^(?:duplicate|copy)$/.test(q))return single ? reply(app.duplicate(hids[0]).say,{close:true}) : reply('I can copy one item at a time. Which one?');
    if(/^(?:share|send|export) it\b/.test(q) && single){app.openItem(hids[0]);return reply('I opened '+name+'. Sharing and exporting are under its actions.');}

    const allHabits=hids.every(hid=>/^the habit /.test(app.labelOf(hid)));
    if(!single && !(allHabits && MOVE_HOUR.test(q)))return changeSeveral(text,hids);
    // "Move the gym to 6 AM" can be about one day, or about all of them.
    const hour=q.match(MOVE_HOUR)?.[1];
    if(hour && !dry && allHabits)return pickOne(`${single ? name : app.sayNames(hids)} at ${hour.replace(/ ?([ap])m$/,(all,half)=>' '+half.toUpperCase()+'M')}: once, or every time?`,[
      {label:'Once',test:new RegExp(`^(?:(?:just|only) )?(?:once|(?:(?:for|on) )?(?:${phrases.DAY}|tonight)|this time|one time|now)(?: only)?$`),run:said=>change(`move it to ${said.match(new RegExp(phrases.DAY))?.[0] || (isOver(hour) ? 'tomorrow' : 'today')} at ${hour}`,hids)},
      {label:'Every time',test:/^(?:every ?(?:time|day|one)|always|all(?: of them| the time)?|from now on|for good|each time)$/,run:()=>change('do it at '+hour,hids)}]);
    if(!single)return changeSeveral(text,hids);
    const context=!dry && question?.hid===hids[0] ? question.context : undefined;
    const asking=context=>app.ask({action:'ask',text,focus:app.focusOf(hids[0]),context},recent);
    let out=await asking(context);
    // "I took them" after "How long should I hide it?" is a change of its own.
    if(context && !question.naming && !out.updates?.length && (/^(?:i|check|tick|cross|skip|hide)\b/.test(q) || EDIT_VERB.test(q))){
      const plain=await asking();
      // The same question once more would forget what was said now.
      if(!plain.missed || JSON.stringify(out.context)===JSON.stringify(context))out=plain;
    }
    // Words that were not used: another item's name says that this is not the one,
    // and a day, a time or a "not" is asked about.
    const unused=out.updates?.length && String(out.said?.note || '').match(/left out “(.+?)”/)?.[1];
    if(unused){
      const other=nameIn(unused,load());
      if(other?.rows.some(row=>row.hid!==hids[0]))return missed('I didn’t catch that change.');
      if(!dry && UNUSED.test(unused))return confirm(`I didn’t catch “${unused}”. ${sayWill(out,name)}?`,()=>commit([out],sayDone({...out,said:{...out.said,note:''}},name),hids));
    }
    if(dry)return out.updates?.length ? {ready:true,label:sayWill(out,name),run:()=>commit([out],sayDone(out,name),hids),field:changedField(out.updates[0])} : reply(out.answer,{ask:!!out.context,missed:out.missed});
    question=null;
    if(!out.updates?.length && /^It is already in /.test(out.answer))return reply(name+out.answer.slice(2));
    if(out.context && !out.updates?.length)question={hid:hids[0],context:out.context,naming:/^What should (?:it|.+) be called\?/.test(out.answer)};
    // The question says the change, so that a wrong one is seen before it is made.
    const asked_=out.context?.scopeRequest, what=asked_ && /^\w+ it /i.test(asked_) && upper(asked_.replace(/\bit\b/,()=>name)).replace(/\b([ap])m\b/g,(all,half)=>half.toUpperCase()+'M');
    if(asked_ && !out.updates?.length)return reply(what ? what+' on all dates, or only one?' : `“${asked_}” on all dates, or only one?`,{ask:true,
      choices:[{label:'All dates',say:'all dates'},{label:upper(app.nextDate(hids[0]))+' only',say:app.nextDate(hids[0])}]});
    // "Monday evening" needs a time. "7" is then Monday at 7 PM.
    const at=!out.updates?.length && out.answer.match(/^What time\? .*“(.+) at (\d+) ([AP]M)”/);
    if(at){
      clock={hid:hids[0],day:at[1],half:at[3].toLowerCase()};
      return reply(`What time ${/^(?:today|tomorrow)$/.test(at[1]) ? at[1] : 'on '+at[1]}?`,{ask:true,choices:[-1,0,1].map(by=>`${Number(at[2])+by} ${at[3]}`).map(label=>({label,say:'at '+label.toLowerCase()}))});
    }
    if(!out.updates?.length)return reply(/^Phone reminders and alarms are/.test(out.answer) ? NO_PHONE : out.answer.replace(/^(How long should I hide|When should I hide) it\?/,(all,ask)=>`${ask} ${name}?`),{missed:out.missed,ask:!!question && !/^Phone reminders/.test(out.answer),choices:out.options?.length ? out.options.slice(0,8).map(label=>({label,say:label})) : / How often should it be\?/.test(out.answer) ? ['Every day','Twice a week','Every week'].map(label=>({label,say:'make it '+label.toLowerCase()})) : undefined});
    if(/ is already logged\b/.test(out.proposal || out.answer))return confirm(`${name} is already logged for that day. Log it again?`,()=>commit([out],'Logged '+name+' again.',hids),{yes:'Log again'});
    if(unsure || out.unsure){
      const action=actionOf(out,name);
      return confirm(/^(?:For|Mark|Plan|Log) /.test(out.proposal || '') ? out.proposal : `Do you mean ${name}? ${upper(action)}?`,()=>commit([out],sayDone(out,name),hids));
    }
    return agree(upper(sayWill(out,name))+'?',()=>commit([out],sayDone(out,name),hids));
  }

  // ------------------------------------------------------------ phone reminders

  const EVERYTHING=/^(?:everything|them all|(?:all|any|every|each|both)(?: of)?(?: (?:the|my|them|these|those))?(?: \w+)? (?:tasks?|habits?|events?|items?|things?|chores?|appointments?|meetings?|one))$/;
  const NO_PHONE='Reminders only come from the Tings phone app.';
  async function remindOne(hid,read,dry){
    const {item,now}=app.reminderOf(hid), plan=planReminder(item,read,now,Date.now()), more=plan.move || plan.engine;
    if(!plan.patch && !more)return reply(plan.say,{ask:!!plan.choices,choices:plan.choices});
    const run=async()=>{
      const out=more ? await app.ask({action:'ask',text:more,focus:app.focusOf(hid)},recent) : null;
      if(more && !out.updates?.length && !/^Nothing changed/.test(out.answer))return reply(out.answer,{missed:out.missed});
      const ready=await app.remind(hid,plan.patch || {start:'notification'},{alarm:read.alarm,out});
      return ready.stop ? reply(ready.stop) : commit([ready],plan.say,[hid]);
    };
    if(dry)return {ready:true,label:read.off ? `No reminders for ${item.name}` : `Remind me about ${item.name}`,run,field:'remind'};
    return plan.ask ? confirm(plan.ask,run) : run();
  }
  // "Set a reminder", "set the gym reminder to 6", "remind me about the rent". Null
  // when it is about something new.
  async function reminding(read){
    if(EVERYTHING.test(read.what) && !read.to)return reply('I can set a reminder for one item at a time. Say its name, or tap it.',{ask:true});
    const now=live(), q=read.what, words=read.off ? 'stop reminding me' : ((read.alarm ? 'set an alarm ' : 'remind me ')+read.tail).trim();
    const open=load().filter(h=>!(h.type==='task' && !isEventItem(h) && isTaskDone(h))), saved=q && pickByName(q,open,read.to ? {strict:true} : undefined);
    const named=past?.answer && !now.length ? past.names.filter(hid=>app.nameOf(hid)) : [];
    const hids=q ? saved && !saved.unsure && (saved.hids || saved.choices) || [] : now.length ? now : named.length<5 ? named : [];
    if(!hids.length){
      if(q)return null;
      if(read.off)return app.onPhone() ? reply('Which item? Say its name, or tap it. You can turn all of them off in settings.',{ask:true}) : reply(NO_PHONE);
      waiting={remind:words};
      return reply('What should I remind you about?',{ask:true});
    }
    if(!app.onPhone()){
      if(!read.noun && q)return null;
      lock(hids);
      did={words,hids,field:'remind',changed:false,say:NO_PHONE,name:hids.length===1 ? app.nameOf(hids[0]) : '',text:heard};
      return reply(NO_PHONE);
    }
    return hids.length>1 ? choose(hids.slice(0,8),picked=>change(words,picked)) : change(words,hids);
  }
  // "Do I have a reminder for the dentist?", "what reminders do I have?"
  function whatReminders({what,all}){
    const hids=all ? [] : what ? mending.itemIn(what) : live().length===1 ? live() : null;
    if(hids && !hids.length){
      if(!app.onPhone())return null;
      const names=app.reminded().map(app.nameOf);
      return reply(names.length ? `You have ${names.length===1 ? 'a reminder' : 'reminders'} for ${sayList(names.slice(0,8).concat(names.length>8 ? [(names.length-8)+' more'] : []))}.` : 'Nothing has a reminder yet. Say “remind me about”, and the item.');
    }
    if(hids?.length!==1)return null;
    lock(hids);
    const {item,now}=app.onPhone() ? app.reminderOf(hids[0]) : {}, on=item && app.reminded().includes(hids[0]) && sayReminders(item,now);
    did={words:'remind me',hids,field:'remind',changed:false,say:on || '',name:app.nameOf(hids[0]),text:heard};
    return on ? reply(on) : item ? confirm(`${item.name} has no reminder. Do you want one?`,()=>change('remind me',hids)) : reply(NO_PHONE);
  }
  // The answer to "What should I remind you about?"
  async function remindWhat(text,words){
    const q=text.replace(/^(?:(?:no|actually|sorry|oh)[, ]+)+/i,'').replace(/^(?:about|of|for|to) /i,'');
    if(gaveUp(text) || QUESTION.test(q.toLowerCase()) || /^(?:cancel|never ?mind|nothing|no|nope|forget it|stop|undo)\b/i.test(q))return null;
    const read=readReminder('remind me '+q,Date.now());
    if(read && !read.what && read.tail){waiting={remind:words.replace(/ me .*$| alarm .*$/,all=>all.match(/^ \S+/)[0])+' '+read.tail};return reply('What should I remind you about?',{ask:true});}
    const tail=read?.tail ? 'remind me '+read.tail : words, hids=read?.what && mending.itemIn(read.what);
    if(hids)return reminding({...readReminder(tail,Date.now()),what:app.nameOf(hids[0]).toLowerCase(),to:false,noun:true});
    return command((/alarm/.test(words) ? 'set an alarm to ' : 'remind me to ')+(read?.what || q)+tail.replace(/^(?:remind me|set an alarm)/,'').replace(new RegExp(`^ (?=${phrases.CLOCK_ANY}$)`),' at '));
  }

  // The same words for each item. Whoever cannot take the change is named.
  async function changeSeveral(text,hids){
    const {results}=await app.ask({action:'ask',text,each:hids.map(app.focusOf)},recent);
    // A repeating event would change on every date. That needs its own request.
    const fits=row=>row.updates?.length && !(row.said?.scope==='on all dates' && !/\b(?:all dates|every|series)\b/i.test(text));
    const other=results.filter(row=>!fits(row));
    let good=results.filter(fits);
    if(!good.length){
      if(results.every(row=>row.missed))return missed(results[0].answer);
      if(isQuestion(text.toLowerCase())){
        // "When is stretch?" has an answer for one of them.
        const said=[...new Set(results.filter(row=>!row.missed).map(row=>row.answer))];
        return reply(said.slice(0,5).join(' ')+(said.length>5 ? ` And ${said.length-5} more.` : ''));
      }
      const answers=[...new Set(results.map(row=>row.answer))];
      if(answers.every(answer=>/^Nothing changed/.test(answer)))return reply('They are already set that way.');
      return reply(results.some(row=>row.context) ? 'For several items, say the whole change at once. '+results.find(row=>row.context).answer : answers[0]);
    }
    const name=row=>app.nameOf(row.hid), generic=row=>actionOf(row,name(row)).split(name(row)).join('them').replace(/\bit\b/g,'them');
    // What repeats every day has its own turn on that other day.
    const daily=good.filter(row=>/^plan /i.test(actionOf(row,name(row))) && !/\btoday\b/.test(actionOf(row,name(row))) && !app.canWait(row.hid));
    const stay=daily.length<good.length ? daily : [];
    good=good.filter(row=>!stay.includes(row));
    hids=hids.filter(hid=>!stay.some(row=>row.hid===hid));
    const actions=[...new Set(good.map(generic))], ids=good.map(row=>row.hid);
    const things=ids.length===1 ? name(good[0]) : ids.length===hids.length ? (ids.length===2 ? 'both items' : `all ${ids.length} items`) : `${ids.length} of ${hids.length} items`;
    const shared=actions.length===1 ? actions[0] : null;
    const action=shared ? (/\bthem\b/.test(shared) ? shared.replace(/\bthem\b/,things) : shared+' for '+things) : 'change '+things;
    const detail=shared ? app.sayNames(ids) : good.slice(0,3).map(row=>name(row)+': '+actionOf(row,name(row))).join('; ')+(good.length>3 ? `; and ${good.length-3} more` : '');
    const same=other.filter(row=>/^Nothing changed|\balready\b(?! passed)/.test(row.answer || '')), not=other.filter(row=>!same.includes(row));
    const left=(same.length ? ` ${app.sayNames(same.map(row=>row.hid),3)} already ${same.length===1?'is':'are'}.` : '')+(not.length ? ` ${app.sayNames(not.map(row=>row.hid),3)} can’t change that way.` : '')+(stay.length ? ` ${app.sayNames(stay.map(row=>row.hid),3)} ${stay.length===1?'comes':'come'} back every day anyway.` : '');
    return confirm(`${upper(action)}?${ids.length>1 ? ' '+detail+'.' : ''}${left}`,()=>commit(good,upper(pastTense(action))+'.',hids));
  }

  // `day` keeps the other dates of repeating events.
  async function askDelete(hids,day){
    const kept=day ? hids.filter(app.repeats) : [], gone=hids.filter(hid=>!kept.includes(hid));
    if(gone.length && app.onlyInApp)return done(app.onlyInApp());
    const skips=kept.length ? (await app.ask({action:'ask',text:day,each:kept.map(app.focusOf)},recent)).results.filter(row=>row.updates?.length) : [];
    const names=app.sayNames(gone), series=!day && gone.length===1 && app.repeats(gone[0]), more=!day && gone.length>1 ? gone.filter(app.repeats).length : 0;
    const skipped=skips.length ? 'Cancel '+app.sayNames(skips.map(row=>row.hid))+' '+(skips[0].said?.scope || '') : '';
    const ask=[gone.length && (gone.length===1 ? `Delete ${names}` : `Delete ${gone.length} items: ${names}`),skipped].filter(Boolean).join(', and ').replace(', and Cancel',', and cancel');
    if(!ask)return reply('There is nothing to cancel then.');
    return confirm(ask+(series ? ', with all its dates' : '')+'?'+(more ? ` ${more===1?'One of them repeats':more+' of them repeat'}, and every date goes.` : ''),()=>{
      const undone=[];
      if(skips.length){
        const saved=app.saveChanges(skips);
        if(saved.error)return reply(saved.error);
        undone.push(saved.undo);
      }
      const out=gone.length ? app.remove(gone) : {count:0,kept:[]};
      if(out.undo)undone.push(out.undo);
      if(gone.length && !out.count && !skips.length)return reply(`I can’t delete ${names} here. Remove it in your phone’s calendar.`);
      remember(()=>undone.reverse().map(undo=>undo()).some(ok=>ok!==false),'delete');
      lock([]);
      const said=[out.count===1 ? `Deleted ${names}` : out.count ? `Deleted ${out.count} items` : '',skipped.replace('Cancel','Cancelled')].filter(Boolean).join('. ')+'.';
      return reply(said+(out.kept.length ? ' '+joinSpokenList(out.kept)+' can only be removed in your phone’s calendar.' : ''),{changed:true});
    },{yes:gone.length ? 'Delete' : 'Cancel it',no:'Keep'});
  }
  const BACK={label:'Back',say:'go back',icon:'arrow-left'};
  const done=out=>{
    if(out.undo)remember(out.undo,out.say);
    if(out.about)spot=out.about;
    // What the list shows now, for "move them" and "the first one".
    if(out.hids){
      lock(out.hids.length===1 ? out.hids : []);
      did={answer:true,shows:true,changed:!!out.undo,text:heard,say:out.say,names:out.hids.slice(),hid:out.hids.length===1 ? out.hids[0] : null};
    }
    if(out.lock){lock(out.lock);listed=true;}
    // A page that was opened has a way back.
    const open=out.quiet && !out.close && app.openPages().length;
    if(open)spot ||= {kind:'page'};
    return reply(out.say,{changed:!!out.undo,close:out.close,quiet:out.quiet,screen:!out.ask && !!(out.quiet || out.screen || out.hids),missed:out.missed,ask:out.ask,choices:out.choices || (open ? [BACK] : undefined)});
  };

  // -------------------------------------------------------------- locking items

  const lockSay=(hids,label)=>{
    lock(hids);
    if(hids.length===1)return reply(app.brief(hids[0])+'. What should I change?',{ask:true,locked:true});
    return reply(`${hids.length} ${label || 'items'}: ${app.sayNames(hids)}. What should I change?`,{ask:true,locked:true});
  };
  function take(pick,then=hids=>lockSay(hids,pick.label)){
    if(pick.choices){
      const also=pick.also || [];
      return choose(pick.choices,hids=>then([...also,...hids]));
    }
    if(!pick.hids.length)return reply(`I found no ${pick.label?.replace(/^0 /,'') || 'items'}.`);
    // "The work one" is one item. With several, ask which.
    if(pick.one && pick.hids.length>1)return choose(pick.hids.slice(0,8),then);
    if(pick.unsure)return confirm(`Did you mean ${app.sayNames(pick.hids)}?`,()=>{agreed=false;return then(pick.hids);});
    return then(pick.hids);
  }
  const find=(words,data,strict,loose=true)=>{
    const exact=pickByName(words,data,{strict:true});
    if(exact)return exact;
    const filter=pickByFilter(words,data,app.view);
    if(filter && (filter.filter.typed || filter.filter.all))return filter;
    if(strict)return null;
    return pickByName(words,data) || (loose ? filter : null);
  };

  // Add to, take from, or narrow what is already locked.
  function narrow(text,q,data,now){
    // "The second one" of what was just listed.
    if(/^(?:(?:just |only )?(?:the )?(?:first|second|third|fourth|fifth|last)(?: one| item)?|(?:just |only )?(?:number|item|option) (?:\d|one|two|three|four|five))$/.test(q)){
      const one=now.length>1 && chosen(q.replace(/^(?:just|only) /,''),now);
      return one ? lockSay(one) : reply(now.length>1 ? `There are only ${now.length} items.` : app.nameOf(now[0])+' is the only one selected. What should I change?',{ask:true});
    }
    const more=q.match(/^(?:(?:and|also|plus)(?: also)?|(?:also )?(?:select|add|include)(?: also)?) (.+?)(?: (?:too|as well|also|to (?:the |my )?(?:selection|selected items|list)))?$/);
    const less=q.match(/^(?:not|except|without|but not|drop|skip|exclude|(?:un|de)select|leave out|take (?:out|off)|remove) (.+?)(?: (?:from|off|out of) (?:the |my )?(?:selection|selected items|list|selected))?$/);
    const only=q.match(/^(?:only|just)(?: the| my)? (?!on |in |at |between |after |before |from |during |when |if |for |once |twice |every )(.+)$/) || q.match(new RegExp(`^(?:the |my )?((?:.+ )?${NOUN}) only$`));
    if(more && !/^(?:make|set|move|mark|change|rename|delete)\b/.test(more[1])){
      const start=text.toLowerCase().indexOf(more[1]), pick=find(text.slice(start,start+more[1].length),data,/^(?:add|and|also)/.test(q) && !/ (?:too|as well|selection)$/.test(q) && soundsNew(text),false);
      if(pick)return take(pick,hids=>lockSay([...now,...hids]));
    }
    if(less && now.length>1){
      const pick=pickByName(less[1],data.filter(h=>now.includes(h.hid))) || pickByFilter(less[1],data,app.view), out=pick?.hids?.filter(hid=>now.includes(hid));
      if(out?.length)return out.length===now.length ? (lock([]),reply('Nothing is selected now. Which item?',{ask:true})) : lockSay(now.filter(hid=>!out.includes(hid)));
    }
    if(only && now.length>1){
      const pick=find(only[1],data.filter(h=>now.includes(h.hid)));
      if(pick?.hids?.length)return lockSay(pick.hids,pick.label);
    }
    return null;
  }
  // Sentences about the selection itself.
  function selecting(text){
    const q=text.toLowerCase(), data=load(), now=live();
    if(CLEAR.test(q)){lock([]);recent=null;return reply('Okay. Which item?',{ask:true});}
    if(WHAT.test(q))return reply(now.length ? (now.length===1 ? app.brief(now[0])+' is selected.' : now.length+' items are selected: '+app.sayNames(now,8)+'.') : 'Nothing is selected. Say a name, or “all overdue tasks”.');
    if(/^(?:select|pick|choose|lock|take|get|highlight)?\s?(?:all|everything|all (?:of )?(?:the |my )?(?:items|things|them|these|those)|everything (?:here|shown|on (?:the )?(?:screen|list)))$/.test(q) && /all|everything/.test(q)){
      if(now.length>1 && !/^(?:select|pick|choose|lock)/.test(q))return null;
      const shown=app.view.shown();
      return shown.length ? lockSay(shown) : reply('There are no items on the screen.');
    }
    if(now.length){
      const next=narrow(text,q,data,now);
      if(next)return next;
    }
    const lead=/^(?:(?:please )?(?:select|pick|choose|lock(?: on(?:to)?| in)?|find|highlight|get|edit|change|update|open|pull up|bring up|show(?: me)?|view|display|see|list|read(?: me)?|use|go to|what(?:'s| is| are)?|which(?: (?:of my|ones?|items?))?(?: are| is)?|i want to (?:edit|change)|(?:do i|have i got|are there) (?:have )?any)\s+)?(.+)$/i.exec(text);
    const verb=text.slice(0,text.length-lead[1].length).trim().toLowerCase();
    // "What's the weather" and "when am I free" are questions, not names.
    if(!verb && /^(?:i'm|i am|we're|we are|he's|she's|it's|they're|when|how|why|where|who|did|do|does|is|are|am|was|were|have|has|tell|brief|any|if|will|can|should)\b/.test(q) && !pickByName(text,data,{strict:true}))return null;
    if(/^(?:open|go to|pull up|bring up)/.test(verb)){
      const pick=pickByName(lead[1],data);
      if(!pick)return null;
      return take(pick,hids=>change('open it',hids.slice(0,1)));
    }
    // "Change gym to daily" is a change, not a list of daily items at the gym.
    if(/^(?:edit|change|update)$/.test(verb) && / to \S/.test(lead[1]) && !pickByName(lead[1],data,{strict:true}))return null;
    const asking=/^(?:what|which|do i|have i|are there|show|view|display|see|list|read)/.test(verb);
    const words=lead[1].replace(/^(?:the )?(?:task|habit|event|item) (?:called |named )/i,'');
    const pick=asking ? pickByName(words,data,{strict:true}) || pickByFilter(words,data,app.view) : find(words,data,false,!now.length || !!verb || /^(?:overdue|late)$/.test(q));
    if(!pick || !pick.choices && !pick.hids.length && !verb && MEET.test(text))return null;
    // "Tomorrow" alone asks about the day, not about a list.
    if(pick.filter && !pick.filter.typed && !pick.filter.all && pick.filter.day)return null;
    if(asking){
      // The engine knows the day's plan and one item's facts better.
      if(!pick.filter)return /^(?:show|view|display|see|list|read)/.test(verb) ? take(pick) : null;
      if(pick.filter.dated){
        const hids=pick.hids;
        return general_(text,true).then(out=>{if(!out.missed && hids.length && !out.changed && hids.every(hid=>out.say.includes(app.nameOf(hid))) && !data.some(h=>!hids.includes(h.hid) && h.name && out.say.includes(h.name))){lock(hids);listed=true;}return out.missed && hids.length && !/\bevery\b/i.test(text) ? lockSay(hids,pick.label) : out;});
      }
      if(!pick.hids.length)return reply(`You have no ${pick.label}.`);
      const first=lockSay(pick.hids,pick.label);
      listed=true;
      return {...first,say:first.say.replace(' What should I change?','')};
    }
    // "The expenses one" of the two that are locked.
    if(pick.part && !verb && now.length>1 && pick.hids?.length===1 && now.includes(pick.hids[0]))return take(pick);
    // A bare word that is only part of a name could be anything else. Ask.
    if(pick.part && !verb && now.length && !pick.choices)return null;
    return take(pick);
  }

  // "I took my vitamins and meditated", "I did all my chores".
  function finishedSeveral(text,data){
    // "Finished tasks" lists them. "Finished all my tasks" reports them.
    if(/^(?:finished|completed|done) (?!(?:all|my|the|every|both|these|those|with)\b)/i.test(text) && pickByFilter(text,data,app.view))return null;
    // "I did everything I missed yesterday": the day says which ones.
    const caught=text.match(/^i(?:'ve| have)? (?:did|done|finished|completed|caught up on) (?:everything|all|what|whatever) (.+)$/i), missed=caught && pickByFilter('everything '+caught[1],data,app.view);
    if(missed?.filter?.past!=null)return {pick:missed,words:('mark it done '+missed.filter.past).trim()};
    const finished=readCompletion(text,data,'ask');
    if(finished?.text && !finished.error && !/^(?:it|this|that|them|these|those|all|everything|all of them|both)$/.test(finished.text)){
      const several=/ and |, |\b(?:all|every|everything|tasks|habits)\b/.test(finished.text) && !pickByName(finished.text,data,{strict:true})?.choices
        && (pickByFilter(finished.text,data,app.view) || pickByName(finished.text,data));
      if(several?.filter?.past && !finished.undo)return {pick:several,words:'mark it done '+several.filter.past};
      if(several?.hids?.length>1 || several?.filter)return {pick:several,words:finished.undo ? 'mark it not done' : 'mark it done'+(finished.date && finished.date!=='today' ? ' '+(/day$/.test(finished.date) && finished.date!=='yesterday' ? 'on ' : '')+finished.date : '')};
      return null;
    }
    const told=text.match(/^(?:i(?:'ve| have)? (?:just |already |finally )?|(?=(?:took|did|had|made|went|ate|paid|sent|bought|\w{2,}ed) ))(?!(?:need|want|have to|must|should|will|would|am|can|could|like|plan|might|may)\b)(.+(?:,| and) .+)$/i);
    if(told){
      const pick=pickByName(told[1],data);
      if(pick?.hids?.length>1 && !pick.unsure)return {pick,words:'mark it done'};
    }
    return null;
  }
  // "Move all overdue tasks to tomorrow" -> which items, and the change.
  function inline(text){
    // "Move what I missed to tomorrow" is about everything that was missed.
    const data=load(), body=plainRequest(text).replace(/^(\w+(?: off)?) (?:what(?:ever)?|all|the (?:ones|things|stuff|rest)(?: that)?) (?=(?:i|we|you|got|(?:did|was|were|is|does|has)(?:n't)?)\b)/i,'$1 everything ');
    // "Start a timer for the report", "add the Garden topic to rent"
    const timed=text.match(/^(?:start|begin|run|set)(?: a| the)? (?:timer|session|stopwatch|clock) (?:for|on) (.+)$/i), copied=text.match(/^(duplicate|copy|clone|share|export) (?!it\b|this\b|that\b)(.+)$/i);
    const tagged=text.match(/^(?:add|put|tag) (?:the )?(.+?)(?: (?:topic|tag|label))? (?:to|on|for) (.+)$/i), topic=tagged && topicOptions().find(row=>row.toLowerCase()===tagged[1].toLowerCase());
    const aimed=timed ? [timed[1],'start it'] : copied ? [copied[2],copied[1]+' it'] : topic && !/^(?:it|this|them)$/i.test(tagged[2]) ? [tagged[2],`add the ${topic} topic`] : null;
    if(aimed){
      const pick=(topic ? pickByFilter(aimed[0],data,app.view) : null) || pickByName(aimed[0],data);
      if(pick?.hids?.length || pick?.choices)return {pick,words:aimed[1]};
    }
    const verb=body.match(EDIT_VERB)?.[0] || body.match(/^(?:hide|skip|duplicate|erase|trash|get rid of|schedule|complete|finish|check off|tick off|tag|label|clean up)\b/i)?.[0];
    if(!verb || soundsNew(text))return null;
    const rest=body.slice(verb.length).trim(), words=rest.split(' ');
    const free=/^(?:tag|label)$/i.test(verb);
    const alone=/^(?:delete|remove|erase|trash|get rid of|clean up|cancel|clear|pin|unpin|skip|hide|complete|finish|check off|tick off)$/i.test(verb);
    const build=(count,pick)=>{
      const tail=words.slice(count).join(' ').replace(/^(?:all )?(?:as|be) (?=done|complete)/,'');
      const act=/^(?:complete|finish|check off|tick off)$/i.test(verb) ? 'mark it done' : /^(?:clear|clean up)$/i.test(verb) && !tail ? 'delete it' : /^schedule$/i.test(verb) ? 'move it' : /^hide$/i.test(verb) ? 'snooze it' : verb+' it';
      return {pick,words:(act+' '+tail).trim()};
    };
    // Up to the noun, then as many describing words as still make sense.
    const noun=new RegExp(`^${NOUN}$`,'i');
    let end=words.findIndex((word,i)=>noun.test(word.replace(/[,.]$/,'')) && i<8)+1;
    if(end && words[end] && noun.test(words[end]) && /^(?:to|limit|stop)$/i.test(words[end-1]))end++;
    if(end){
      let at=0, best=null;
      for(let i=end;i<=words.length;i++){
        const tail=words.slice(i).join(' ');
        if(i<words.length ? !free && !EDIT_REST.test(tail) && !/^(?:done|complete|finished|as)\b/i.test(tail) : !alone && (best || !/^(?:move|reschedule|postpone|push)$/i.test(verb)))continue;
        if(i>end && /^(?:to|at|in|on|for|from|due|that|are|is|with|the|my|by|and)$/i.test(words[i-1]))continue;
        const pick=pickByFilter(words.slice(0,i).join(' '),data,app.view);
        if(pick && (!best || pick.filter.said.length>at || pick.filter.past!=null)){best=build(i,pick);at=pick.filter.said.length;}
      }
      // "Cancel all meetings tomorrow": only that date of a repeating one.
      const day=/^(?:cancel|delete|remove|clear|skip)$/i.test(verb) && best?.pick.filter?.on;
      // "Mark everything I missed yesterday as done" is about yesterday.
      if(best?.pick.filter?.past && /^mark it (?:as )?done$/.test(best.words))best.words='mark it done '+best.pick.filter.past;
      // "Move the tasks to tomorrow" right after a list means the tasks of that list.
      const mine=before?.undone && /^the /i.test(rest) && best?.pick.hids?.filter(hid=>locked.includes(hid));
      if(mine?.length)best.pick={...best.pick,hids:mine};
      if(day)best.words=(/^skip$/i.test(verb) ? 'skip it ' : 'cancel it ')+day;
      if(best)return best;
    }
    // "Move dentist and groceries to Friday"
    if(/ and |, /.test(rest))for(let i=words.length;i>2;i--){
      const tail=words.slice(i).join(' ');
      if(i<words.length ? !EDIT_REST.test(tail) && !/^(?:done|complete|as)\b/i.test(tail) : !alone)continue;
      const names=words.slice(0,i).join(' ');
      if(i<words.length && /^(?:to|at|for|until|till|by|on|from|in|today|tomorrow|tonight|\w+day)$/i.test(words[i-1]))continue;
      if(!/ and |, /.test(names))break;
      const pick=pickByName(names,data);
      if(pick?.hids?.length>1 || pick?.also)return build(i,pick);
    }
    return null;
  }

  const own=(text,hids)=>{
    // Said about what is locked: "make these high priority", "their", its name.
    // A new name is kept word for word: "rename it to after the meeting".
    const [,lead='',title='']=isRename(text) ? text.match(/^(.*? (?:to|as) |call (?:it|them|this) )(.+)$/i) || [] : [];
    const words=title ? lead : text;
    let out=words.replace(PLURAL,'it').replace(/\btheir\b/gi,'its')+title;
    if(hids.length===1 && !/\bit\b/i.test(out) && !isRename(out)){
      const name=app.nameOf(hids[0]), whole=matchSpoken([{name}],out);
      if(['exact','same','contains'].includes(whole.kind))out=nameToIt(out,name) || out;
    }
    return out
      .replace(/^(?:and|also|then|plus)(?: also| then)? (?=\S)/i,'')
      .replace(/^it(?:'s| is| was| got| has been)(?: been)? (?:cancell?ed|called off)$/i,'cancel it')
      .replace(/^(?:at )?(?:the )?same (?:time|day) next week$/i,'move it back a week')
      .replace(/^(?:at )?(?:the )?same time,? (?:on )?(?=\S)|,? (?:at )?(?:the )?same time$/i,'')
      .replace(/^(?:make it )?(?:every|each) month on (?:the )?(\S+)$/i,'on the $1 of every month')
      .replace(/^(?:on )?(?:the )?(\d+(?:st|nd|rd|th)|first) of (?:the|next) month$/i,(all,day)=>hids.every(hid=>/^the task /.test(app.labelOf(hid))) ? 'on the '+day.replace(/first/i,'1st') : all)
      .replace(/^(?:(?:make|set) )?(?:it |its |the )?(?:(?:a )?(?:hard|firm|strict)(?: deadline| due date)?|(?:deadline|due date) (?:is )?(?:a )?(?:hard|firm|strict))$/i,'hard due date')
      .replace(/^(?:(?:make|set) )?(?:it |its |the )?(?:(?:a )?(?:soft|flexible|loose)(?: deadline| due date)|(?:deadline|due date) (?:is )?(?:soft|flexible|loose))$/i,'soft deadline')
      .replace(/^(?:any ?(day|time)|(?:it can be )?(?:on |at )?any ?(day|time))(?: (?:is (?:fine|okay|ok|good)|works|of the (?:week|day)))?$/i,(all,a,b)=>/day/i.test(a || b) ? 'any day' : 'clear the allowed hours')
      .replace(/^(?:(?:it's |it is |it was |i'm |i am )?not (?:done|finished|complete)(?: yet)?|unmark it|uncheck it|i (?:didn't|did not|haven't|have not) (?:do|done|finish(?:ed)?) it(?: yet)?|undo the (?:completion|log))$/i,'mark it not done')
      .replace(/^i(?:'ve| have)? (?:worked on|did|spent|practi[cs]ed|studied|trained)(?: it)?(?: for)? (.+? (?:minutes?|mins?|hours?|half))(?: on it| of it| working on it)?( yesterday| today)?$/i,'log $1$2')
      // "Move to Friday" and "make high priority" leave the item out.
      .replace(/^(move|reschedule|postpone|push|change|bring|switch|shift|delay)( back| forward| up)? (to|until|till|by|from|back|forward|up|an?|\d+|one|two|half|(?:to|mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|next)\b/i,(all,verb,way,next)=>`${verb} it${way || ''} ${next}`)
      .replace(/^(make|set|mark|snooze|pin|unpin|rename|plan|skip|hide|repeat|delete|remove|schedule|do|log)$/i,'$1 it')
      .replace(/^(mark)(?: as)? (done|complete|completed|finished)\b/i,'$1 it $2')
      .replace(/^(mark it (?:as )?done),? (?:and |because |cause |since )?(?:i(?:'ve| have)?|it's|it is) (?:already |just |all )*(?:did|done|finished|completed)(?: (?:it|that|this))?(?: already)?$/i,'$1')
      .replace(/^(rename)(?: to| as)? (?!it\b)/i,'$1 it to ')
      .replace(/^(snooze|hide) (until|till|for|to|\d|an?\b|tomorrow|next)/i,'$1 it $2')
      .replace(/^(?:skip|miss)(?: it)?(?: for| on)? (today|tomorrow|\w+day)$/i,(all,day)=>eventOnly(hids) ? 'cancel it '+(/^to/i.test(day) ? '' : 'on ')+day : /^today$/i.test(day) ? 'skip today' : 'skip '+day)
      .replace(/^(?:add|put) it (?:to|on|in|for) (?:my )?(?:(?:plan|agenda|schedule|list|day) (?:for )?)?(today|tomorrow|tonight|\w+day)(?:'s (?:plan|agenda|list|schedule))?$/i,'plan it $1')
      .replace(/^(?:remove|delete|drop|take off) (?:the )?(?:topic|tag|label) (.+)$/i,'remove the $1 topic')
      .replace(/^(?:its|the) (priority|importance|duration|length|deadline|due date|name|title|frequency)(?: is| should be| to| becomes)? (?=\S)/i,(all,what)=>/^(?:name|title)$/i.test(what) ? 'rename it to ' : `set the ${what} to `)
      .replace(/^(make it (?:a )?.*?)(habit|task|event|limit)s$/i,'$1$2').replace(/^make it (daily|weekly|monthly) habit$/i,'make it $1')
      .replace(/^(?:(?:it )?(?:can be )?(?:done )?)?any ?where$/i,'do it anywhere')
      .replace(/^(plan)(?: for| on)? (today|tomorrow|tonight|\w+day)\b/i,'$1 it $2')
      .replace(/^(make|set) (?!it\b|its\b|the\b|a\b|an\b|sure\b|my\b|this\b|that\b|all\b)(?=(?:urgent|critical|high|medium|normal|low|someday|daily|weekly|monthly|\d|half|one|two|three|four|five|ten|fifteen|twenty|thirty|forty|due|optional|every|once|twice)\b)/i,'$1 it ');
  };
  const eventOnly=hids=>hids.every(hid=>/^the event /.test(app.labelOf(hid)));
  const isRename=text=>/^(?:rename|call it|change (?:its|the) name)\b/i.test(text);
  // "This evening" is a time, not the item.
  const PRONOUN={test:text=>/\b(?:it|its|it's|this|that|them|they|their|these|those|both)\b/i.test(text.replace(/\bthis (?=(?:coming )?(?:morning|afternoon|evening|week|weekend|month|year|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b)/gi,''))};

  // A saved weather profile for an item: {words, hids}, hids is null for "it".
  function weatherGuide(text,data){
    const q=text.toLowerCase().replace(/[’]/g,"'").replace(/[.!]+$/,''), profiles=normalizeWeatherProfiles(sortSettings.weatherProfiles);
    if(!/^\w/.test(q) || QUESTION.test(q))return null;
    const own=profiles.map(({name})=>name.toLowerCase().replace(/[^\w ]/g,'')).sort((a,b)=>b.length-a.length).join('|') || '(?!)', sky=`(${own})(?: (?:weather|profile|weather profile|rules?|conditions))*`;
    const IT='it|this|that|them|these|those', it=name=>new RegExp(`^(?:${IT})$`).test(name);
    const match=(...rows)=>{for(const [words,item,profile] of rows){const found=q.match(new RegExp('^(?:please )?'+words+'$'));if(found)return {item:found[item]?.trim(),profile:profile ? found[profile] : null};}return null;};
    const found=match(
      [`(?:only |just )?(?:do it |plan it |keep it )?(?:when|if|in|during)(?: the weather is| it's| it is)? ${sky}(?: only)?`,2,1],
      ['(?:remove|clear|delete|drop)(?: the| its| all| any)* weather (?:profile|rules?|limits?)',1,0],
      [`(?:use|apply|add|put|set)(?: the| my)? ${sky} (?:for|on|to|with) (?:the |my )?(.+)`,2,1],
      [`(?:use|apply|set)(?: the| my)? ${sky}`,2,1],
      [`(?:only|just) (?:do |plan |schedule |have )?(?:the |my )?(.+?) (?:when|if|in|while|during)(?: the weather is| it's| it is)? ${sky}`,1,2],
      [`(?:do |plan |schedule |have |move |keep )?(?:the |my )?(.+?) (?:only |just |to )?(?:when|if|in|during)(?: the weather is| it's| it is)? ${sky}(?: only)?`,1,2],
      [`(?:the |my )?(.+?) (?:needs?|should have|requires?|wants?|uses?) ${sky}`,1,2],
      [`(?:set|change)(?: the)? weather(?: profile| rules?)? (?:for|of|on) (?:the |my )?(.+?) to (?:the )?${sky}`,1,2],
      [`(?:remove|clear|delete|drop|turn off)(?: the| its| all| any)*(?: (?:${own}))? ?(?:weather )?(?:profile|rules?|limits?|weather) (?:from|for|of|on) (?:the |my )?(.+)`,1,0]);
    if(!found)return null;
    const {item,profile}=found, pick=item && !it(item) && pickByName(item,data,{strict:true});
    if(item && !it(item) && !pick?.hids?.length)return null;
    return {words:profile ? `use the ${profile} weather profile` : 'remove the weather profile',hids:pick ? pick.hids : null};
  }

  // ---------------------------------------------------------------- the order

  // "Add errands to groceries" names a topic and an item, so nothing new is made.
  const inlineTopic=text=>{
    const word=text.match(/^(?:add|put) (?:the )?(.+?)(?: (?:topic|tag|label))? (?:to|on) (.+)$/i)?.[1]?.toLowerCase();
    return word && topicOptions().some(topic=>topic.toLowerCase()===word) ? inline(text) : null;
  };
  const otherThanName=(text,q,data)=>{
    if(/^(?:what|when|how|why|where|who|which|am i|do i|did i|have i|is there|are there)\b/.test(q))return true;
    const edit=spokenEdit(text,data);
    return Boolean(edit?.rows && ['exact','same'].includes(edit.kind) && /^\w+ it (?:to|until|till|by|back|earlier|later|done)\b/i.test(edit.instruction));
  };
  // "And Saturday?" or "after 5?" right after a question about a day.
  const FINISH=/^(?:what|which|how many)(?: \w+)?(?: all)? (?:did|have|'ve) (?:i|we) (?:all )?(?:do|done|finish|finished|complete|completed|get done|gotten done|got done|accomplish|accomplished)\b(?:.*?\b(today|yesterday|this week|last week|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b)?/;
  // "And the day before?", "no, the whole week" after "what did I finish yesterday".
  function finishedThen(text){
    const q=text.toLowerCase().replace(/[?.!]+$/,'').replace(/^(?:(?:and|or|then|so|no|hmm|also|what about|how about|i (?:meant|mean|said)|for|on|in)[, ]+)+/,''), today=assistantDayBase(Date.now());
    const week=q.match(/^(?:the |all )?(whole|entire|full|all|this|past|last)? ?week$/), earlier=/^(?:the )?(?:day before(?: (?:that|yesterday))?|previous day)$/.test(q);
    let day=week ? (week[1]==='last' ? 'last week' : 'this week') : q.match(/^(?:today|yesterday|(?:last )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)$/)?.[0];
    if(earlier){
      const back={today:0,yesterday:1}[before.done] ?? [1,2,3,4,5,6,7].find(n=>new Date(assistantAddCalendarDays(today,-n)).toLocaleDateString('en-US',{weekday:'long'}).toLowerCase()===before.done);
      if(back<6)day=back ? new Date(assistantAddCalendarDays(today,-back-1)).toLocaleDateString('en-US',{weekday:'long'}).toLowerCase() : 'yesterday';
    }
    return day ? general_('what did i finish '+day) : null;
  }
  function followUp(text){
    if(!before)return null;
    if(before.done)return finishedThen(text);
    // "And the day after?"
    const next_=before.day && /^(?:(?:and|or|then|so|what about|how about) )*(?:on )?the (?:day after(?: that)?|next day|following day)$/i.test(text.replace(/[?.!]+$/,'')) && spokenDay(before.day,Date.now());
    if(next_)text='and '+sayDay(assistantAddCalendarDays(next_,1),Date.now());
    const bare=text.replace(/^(?:(?:and|or|then|also|no|what about|how about|sorry|actually|check|i (?:said|meant|mean))[, ]+)+/i,'').replace(/^(?:on|for) /i,'').replace(/ (?:instead|please|then)$/i,''), scope=readScope(bare.toLowerCase(),Date.now());
    // "Is that okay for a walk?" after tomorrow's weather is about tomorrow.
    if(before.around && before.day && before.day!=='today' && !scope.said && /^(?:is|will|would) (?:that|it)\b.*\b(?:ok|okay|good|fine|nice|warm enough|dry enough|alright)\b/i.test(bare)){
      const same=bare.replace(/[?.!]+$/,'')+' '+before.day;
      if(readAround(same,{data:load(),settings:sortSettings,now:Date.now(),recent}))return around(same);
    }
    if(before.around){
      // "And tomorrow?" after the weather, "what about the gym?" after opening hours.
      const world={data:load(),settings:sortSettings,now:Date.now(),recent}, old=before.around.toLowerCase(), read=readAround(old,world), led=bare!==text;
      const at=bare.toLowerCase().replace(/^(?:the|my) /,''), exact=sortSettings.locations?.some(row=>row.name.toLowerCase()===at), place=(!scope.said || exact) && read?.by==='places' && read.to && old.includes(read.to) && findPlace(at,world)?.place, next=place ? old.replace(/[?.!]+$/,'').replace(read.to,bare.toLowerCase().replace(/^(?:the|my) /,''))
        : scope.said && !scope.odd && !scope.words.length && (scope.at==null || led) ? readScope(old,Date.now()).words.join(' ')+' '+bare : null;
      if(next && readAround(next,world))return around(next);
      if(!before.day)return null;
    }
    if(before.undone){
      // "And yesterday?" after "what did I miss today?"
      const read=words=>readUndone(words,Date.now()) || readItemUndone(words,load(),Date.now()), old=read(before.undone), day=bare.replace(/[?.!]+$/,'');
      // What did not fit is about the days to come, also after "and Friday?".
      const next=old?.base && (old.kind==='unplaced' ? old.base.replace(/^(what|which) did\b/,'$1 will').replace(/\b(?:was|were)\b/,'is') : old.base)+' '+day, then=next && read(next);
      if(then && (then.base===old.base || old.kind==='unplaced' && then.kind===old.kind && then.base))return undone(next);
      if(/^(?:but )?(?:why|how come|why not|why is that)$/i.test(day) && live().length && old?.kind)return reasons(old);
    }
    if(!scope.said || scope.odd || scope.words.length || scope.at!=null)return null;
    const ask=before.free ? 'am i free ' : before.end ? `what's the ${before.end} thing ` : before.due ? "what's due " : "what's on ";
    return general_(ask+bare+(!scope.days && !scope.week && !scope.nextWeek && !/^(?:this |tonight)/i.test(bare) ? ' '+before.day : ''));
  }
  // A question about the weather or a place, kept for what is asked next.
  function around(text){
    const out=general_(text);
    const read=readAround(text,{data:load(),settings:sortSettings,now:Date.now(),recent});
    // "Weather tomorrow" has no question word, and its day counts all the same.
    const days=readScope(text.toLowerCase(),Date.now()).days;
    asked={day:days?.length===1 ? sayDay(days[0],Date.now()) : undefined,...asked,around:text,place:read?.by==='places' ? read.to || read.place && app.placeName(read.place) || null : null};
    return out;
  }
  // "Why?" after such a list: each item's own reason.
  async function reasons(read){
    asked=before;
    if(read.past || read.days?.length!==1 || read.days[0]!==assistantDayBase(Date.now()))return reply('I only see that they were on the plan and are not marked done.');
    const said=[], hids=live();
    for(const hid of hids.slice(0,4))said.push((await app.ask({action:'ask',text:`what happened to ${app.nameOf(hid)} today`,identify:true},recent)).answer);
    return reply(said.join(' ')+(hids.length>4 ? ` Ask about ${app.nameOf(hids[4])}${hids.length>5 ? ' or the others' : ''} by name.` : ''));
  }
  // What was missed, is not done, or did not fit. The items are locked, so "move
  // them to tomorrow" can follow.
  function undone(text){
    const out=general_(text);
    asked={...asked,undone:text};
    return out;
  }
  // The item and the one change in a sentence, in any order of words.
  function reading(text){
    const data=load(), now=Date.now(), one=live().length===1 ? live()[0] : null, short=withoutReason(text);
    const whole=readChange(text,data,now);
    if(whole?.sure)return whole;
    const tries=[readTwo(text,data,now),short && readChange(short,data,now)];
    if(one && !whole?.exact)tries.push(...[text,short].filter(Boolean).map(words=>readChange(words,[],now,{locked:one,rows:data})));
    return tries.find(read=>read?.sure) || [whole,...tries].find(read=>read?.words) || whole;
  }
  // First the sentence as it is, then its item and change in any order, then
  // without a reason behind it. What is still not clear is offered as buttons.
  // "Tag pay rent errands", and "change the topic to work", which is not a topic's new name.
  const topicWords=text=>{
    const label=text.match(/^(?:tag|label) (.+)$/i), under=label && !/ (?:as|with|under) /i.test(label[1]) && topicOptions().find(row=>label[1].toLowerCase().endsWith(' '+row.toLowerCase()));
    return under ? `tag ${label[1].slice(0,-under.length-1)} as ${under}` : text.replace(/^(?:change|switch|update) (?:the |its )?(?:topic|tag|category|label) (?:to|into) /i,'set the topic to ');
  };
  // "Move tomorrow's standup to 10" is "move standup to 10 tomorrow".
  const theDays=text=>{
    const hit=text.match(/^(move|push|shift|change|reschedule|cancel|delete|skip) (?:my |the )?(today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)'s (.+?)( (?:to|by|back|up|forward|later|earlier|an?|half|\d+)\b.*)?$/i);
    const pick=hit && pickByName(hit[3],load()), hids=pick && !pick.unsure && pick.hids, event=hids?.length===1 && eventOnly(hids);
    if(!event || !app.isOn(hids[0],hit[2]))return text;
    const rest=hit[4] || '', day=app.repeats(hids[0]) || new RegExp(`^ to (?:${phrases.CLOCK_ANY})$`,'i').test(rest) ? ' '+hit[2] : '';
    return `${hit[1]} ${app.nameOf(hids[0])}${rest}${day}`;
  };
  const ALL_SHOWN=/^((?:move|push|mark|check off|tick off|postpone|reschedule|snooze|hide|skip|delete|remove|make|set|finish|complete|pin|unpin) )(?:all|everything|them all|all of (?:it|them|these|those)|all (?:the |these |those |my )?(?:items|things)|every item|the (?:whole )?list)(?= |$)/i;
  // The list, a page or a day comes before the items: these sentences name them.
  async function route(text){
    if(question?.naming || question?.general && question.context.more)return null;
    // "Add an item" gives no name.
    if(/^(?:(?:please |i want to |i need to |can i )*(?:add|create|make|enter)(?: an?| the| another| some| one| new| more)*|new) (?:items?|thing|entry|one|something(?: new| else)?|things)(?: to (?:my |the )?(?:list|agenda|plan))?$/i.test(text))return make('add something');
    if(/^(?:open|go to|show(?: me)?|take me to)(?: the| my)? summary(?: tab| page| screen| view)?$/i.test(text))return general_('show my summary');
    const out=howTo(text) || list.listCommand(text,{locked:live().length>0}) || await goCommand(text,live());
    return out && done(out);
  }
  // Right after a filter, a setting, a page or an open question about one of them.
  async function follow(text){
    if(!place || live().length && place.kind==='setting')return null;
    const q=text.toLowerCase().replace(/[.!?]+$/,'');
    // "Go back" after a page is the way back, and no complaint.
    if(place.kind==='page')return route(text);
    // "The second one" of the buttons, and "never mind" to a question with buttons.
    if(place.kind==='filter' && /^(?:go )?back$/.test(q))return route(text);
    // "What's the first one?" of what the list shows.
    const nth=place.kind==='filter' && q.match(/^(?:what|which)(?:'s| is| one is)? (the (?:first|second|third|fourth|fifth|last)(?: one| item| task)?)$/);
    if(nth)return whichOne(nth[1]);
    const at=(place.asked || place.choices) && numbered(q,offered.length);
    if(at>=0 && offered[at] && place.kind!=='take')return command(offered[at].say);
    if(place.asked && /^(?:no|nope|nah|never ?mind|cancel|forget it|nothing|none(?: of (?:them|those|these))?|stop)$/.test(q))return reply('Okay, nothing changed.');
    // "Show me on the calendar" after "what's on Friday".
    if(place.kind==='day' && /^(?:show|open|see|view)(?: me)?(?: (?:it|that|this|them|(?:that|the|this) (?:day|one)))?(?: (?:on|in) (?:the |my )?calendar)?$/.test(q))return route('go to '+place.day);
    if(place.kind==='take'){
      if(/^(?:no|nope|nah|never ?mind|cancel|forget it|nothing|stop)\b/.test(q))return reply('Okay, nothing changed.');
      // Another request is not the answer.
      if(QUESTION.test(q) && !pickByName(text,load(),{strict:true})?.hids || gaveUp(text) || list.listCommand(text,{look:true}))return null;
      const out=await place.take(at>=0 && offered[at] ? offered[at].say : text);
      // An edit has its own reply already.
      return out && ('undo' in out || !('changed' in out || out.confirm) ? done(out) : out);
    }
    const out=place.kind==='filter' ? !QUESTION.test(q) || /^(?:which|what) (?:ones?|items?|of|about)\b|^how (?:many|about)\b|^show(?: me)?$|^(?:show|see)(?: me)? (?:it|them|those|these|that)$/.test(q) ? list.listFollow(text,place) : null
      : place.kind==='setting' ? settingFollow(text,place)
      : place.kind==='answer' && THESE_ON_LIST.test(q) ? list.showThese(place.sel) : null;
    return out && done(out);
  }
  const THESE_ON_LIST=/^(?:(?:can|could) you )?(?:just |only )?(?:show|filter|display|put|list|open|see|pull up)(?: me)?(?: (?:only|just|by|to|for))*(?: (?:them|those|these|that|it|this|the list))?(?: (?:ones?|only|items?|tasks))?(?: (?:on|in|by|to)(?: (?:the|my))?(?: home)?(?: ?(?:list|screen|that|those|them|this))?)?$|^(?:filter|show) (?:the |my )?list$|^apply (?:the |that |this |a )?filter$/;
  const BARE_TIME=new RegExp(`^(?:(?:at|around|about|make it|maybe|let's say|say) )*(${phrases.CLOCK_ANY})$`,'i');
  async function command(raw){
    const wait=clock, time=wait && live()[0]===wait.hid && tidy(raw).match(BARE_TIME)?.[1];
    clock=null;
    if(time)return change(`move it to ${wait.day} at ${time}${/^(?:1[0-2]|[1-9]|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::\d\d| thirty| fifteen| forty[- ]five)?$/i.test(time) ? ' '+wait.half : ''}`,[wait.hid]);
    // "What's the weather that day" after a day was opened or asked about. Without one
    // it is not about today.
    if(/\b(?:that|the same) day\b/i.test(raw) && (QUESTION.test(raw.toLowerCase()) || /^(?:add|put|plan|schedule|move) /i.test(raw))){
      const day=place?.day || before?.day;
      if(!day)return reply('Which day? Say it again with the day.',{missed:true});
      raw=raw.replace(/(?:\b(?:on|for) )?\b(?:that|the same) day\b/i,/^(?:today|tomorrow|yesterday)$/.test(day) ? day : 'on '+day);
    }
    // "What's on then" after tomorrow's weather.
    if(before?.day && / then[?.! ]*$/i.test(raw) && /^(?:what|when|how|am i|is|are|do i)\b/i.test(raw) && !/\b(?:and|so|what|what's|ok|okay) then[?.! ]*$/i.test(raw) && !readScope(raw.toLowerCase().replace(/ then[?.! ]*$/,''),Date.now()).said)raw=raw.replace(/ then(?=[?.! ]*$)/i,' '+(/^(?:today|tomorrow|yesterday)$/.test(before.day) ? '' : 'on ')+before.day);
    let plain=plainly(raw.replace(/^not (?:that|this|it)(?:(?: one)?,| one) *(?=\S)/i,''));
    // The same request in other words, unless a name is being given word for word.
    const same=!question?.naming && !(question?.general && question.context.more) && !gaveUp(raw) && asRequest(plain,{data:load(),places:locationOptions().map(row=>row.name),topics:topicOptions(),locked:live().length>0,asked:inquires,shown:list.filtered(),todays:()=>app.todaysOpen(app.view)});
    if(same?.hids && !same.hids.length)return reply('Nothing is left on today’s plan.');
    if(same?.hids){
      const out=await change(same.words,same.hids);
      if(!out.missed)return out;
    }else if(same)plain=same;
    const using=live().length>0, text=heard=topicWords(theDays(sameAs(plain,using) || plain)), which=/^(?:which|what) days\b/i.test(text);
    if(gaveUp(raw))return reply('Okay, nothing changed.');
    if(text==='help')return reply(HELP_TEXT,{help:true});
    if(text==="what's its streak" && live().length===1)return general_(`what's my ${app.nameOf(live()[0])} streak`);
    const hours=live().length && allowedHours(text,live().length===1 && load().find(h=>h.hid===live()[0]));
    if(hours)return change(hours,live());
    // "Don't delete the gym" changes nothing.
    if(!question && /^(?:(?:never ?mind|no|wait|actually|oh|ok|okay|please)[, ]+)*(?:don't|do not|never) (?:delete|move|cancel|change|skip|mark|remove|touch|push|hide|snooze|rename|add)\b(?!.*(?:\b(?:instead|but|before|after|until|on)\b|, (?:just )?(?:move|make|set|change|mark|push|add|rename|snooze|delete)\b))/i.test(text))return reply('Okay, nothing changed.');
    // "And then?" after an answer: what follows the last thing it named.
    const after=past?.answer && past.names.length && /^(?:(?:and|so|ok|okay) )?(?:then(?: what)?|what then|(?:what(?:'s| is| comes| about| do i (?:do|have)| happens)?(?: next)? )?after (?:that|it)|what(?:'s| is) next after (?:that|it))$/i.test(tidy(raw).replace(/[?.!]+$/,'')) && app.nameOf(past.names.at(-1));
    if(after)return general_(`what's after ${after}`);
    // "When?" after "am I free tomorrow"
    if(before?.free && /^(?:when|what times?|at what time|when exactly)$/i.test(text))return general_('when am i free '+before.day);
    const far=!question && laterPlan(text);
    if(far){asked={day:far.day || 'today',free:/\b(?:free|busy|available)\b/i.test(text),due:/\b(?:due|deadlines?)\b/i.test(text),later:true};return reply(far.say,{choices:far.choices});}
    const until=!question && untilWhen(text);
    if(until)return until;
    const led=await route(readState(plain,{busy:using}) || plain) || /^(?:open|go) /.test(text) && text!==plain && await route(text);
    if(led)return led;
    // "Vacuumed" and "meditated today" are said of something done.
    // So are "rent sorted", "flights booked" and "had my walk". "Mom called" is not:
    // the word has to be the item's own, and done to it by this person.
    const was=!question && !pending && !QUESTION.test(text.toLowerCase()) && (text.match(/^(?:the |my )?(.+?)(?: got| has been| have been| all)? (sorted|handled|taken care of|(?!called|phoned|texted|emailed|messaged|asked|visited)\w{2,}ed|paid|sent|bought|made|taken)$/i) || text.match(/^(got|had|been to|been on|went for|went on) (?:the |my |a )(.+)$/i));
    if(was && !/^(?:add|remind|i|we|mark|make|set|get|need|it|that|this)\b|\b(?:is|are|was|were|be|not)$/i.test(was[1])){
      const went=/^(?:got|had|been|went) ?(?:to|on|for)?$/i.test(was[1]), pick=pickByName(went ? was[2] : was[1],load()), name=pick?.hids?.length===1 && !pick.unsure && !eventOnly(pick.hids) && app.nameOf(pick.hids[0]);
      if(name && (went || /^(?:sorted|handled|taken|paid|sent|bought|submitted|booked|ordered|renewed)/i.test(was[2]) || plainWords(was[2]).some(word=>plainWords(name).includes(word))))return command(went ? 'i did '+was[2] : `${was[1]} is done`);
    }
    // "I can't walk today, it's pouring": the reason changes nothing.
    const why=/^i (?:can't|cannot|won't) /i.test(text) && withoutReason(text);
    if(why)return command(why);
    const did=!question && !pending && text.match(/^(\w{2,}ed)(?: (?:it|already|just now|today|yesterday|this (?:morning|afternoon|evening)))?$/i);
    if(did && readChange('i '+text,load(),Date.now())?.sure)return command('i '+text);
    const other=text.match(/^switch (?:over )?to (?:the |my )?(.+)$/i), found=other && pickByName(other[1],load(),{strict:true})?.hids;
    if(found?.length===1)return lockSay(found);
    // "Mark all done" with a filter on is about what the list shows.
    const shown=!live().length && !question && ALL_SHOWN.test(text) && list.shownNow();
    if(shown?.length){lock(shown);return command(text.replace(ALL_SHOWN,shown.length>1 ? '$1them' : '$1it'));}
    // "What's after that?" with an item in use.
    const meant=whichOne(text);
    if(meant)return meant;
    const minds=!question?.naming && readReminder(text,Date.now()), reminded=minds && await reminding(minds);
    if(reminded)return reminded;
    const told=live().length===1 && !question?.naming && readRemark(text,{kind:kindOf(live()[0]),name:app.nameOf(live()[0])});
    if(told)return mending.remark(told,live(),past);
    const beside=live().length===1 && text.match(/^what(?:'s| is| comes| do i have)(?: next)? (after|before) (?:that|it|this)$/i);
    if(beside)return general_(`what's ${beside[1].toLowerCase()} ${app.nameOf(live()[0])}`);
    // "Book flights" is a saved item's whole name, not something to add.
    const whole=!question && speakable(load()).filter(row=>row.name.toLowerCase()===text.toLowerCase().replace(/[.!]+$/,''));
    if(whole?.length===1 && ADDS.test(text.toLowerCase()))return lockSay([whole[0].hid]);
    // "The vacuum goes Friday"
    const goes=!question && text.match(new RegExp(`^(?:the |my )?(.+?) (?:goes|should go|has to go|needs to go|is going) (?:on |to )?(${phrases.DAY}(?: (?:at )?${phrases.CLOCK_ANY})?)$`,'i'));
    if(goes && pickByName(goes[1],load(),{strict:true})?.hids?.length===1)return command(`move ${goes[1]} to ${goes[2]}`);
    // "Finish report can be low priority" starts with a whole name, not with "finish".
    const q=text.toLowerCase(), named=!QUESTION.test(q.replace(/^read (?=\S)/,'')) && speakable(load()).some(row=>row.name.length>3 && q.startsWith(row.name.toLowerCase()+' ') && ABOUT_IT.test(q.slice(row.name.length+1)));
    const first=named && await readAndDo(text);
    if(first)return first;
    const out=which ? missed('') : await understand(text);
    if(!out.missed && !out.guess){
      // A question back, or "nothing changed", although the change was clear.
      if(out.locked===true && live().length===1 && !QUESTION.test(q) && readChange(text,load(),Date.now())?.sure)return await readAndDo(text) || out;
      const stuck=!out.changed && !out.confirm && !out.choices && !out.close && !pending && !choosing && !QUESTION.test(q) && /^(?:Which setting|Please give|Okay, nothing|I can’t|Say it again)/.test(out.say);
      return stuck && await readAndDo(text) || out;
    }
    // "How long did I block for the report": one item, and what is asked about it.
    const one=live().length===1 && {hid:live()[0],name:app.nameOf(live()[0])}, asks=askedItem(text,load(),one);
    if(asks?.sure){
      const told=await understand(asks.say);
      if(!told.missed)return told;
    }
    if(which)return understand(text);
    const made=await readAndDo(text);
    if(made)return made;
    if(out.guess)return out;
    const short=withoutReason(text), wish=text.replace(/^i(?:'d| would) (?:like|love) to (?=\S)/i,'i want to ');
    for(const words of [short,wish!==text && wish,otherwise(text)].filter(Boolean)){
      const again=await understand(words);
      if(!again.missed)return again;
    }
    return out;
  }
  // "Mark it done", "move the first one to Friday" and "what else is on that day"
  // after an answer that named several items.
  function whichOne(text){
    const now=live(), told=past?.answer ? past.names.filter(hid=>app.nameOf(hid)) : [], named=told.length || now.length ? told : list.shownNow(), rows=now.length>1 ? now : named;
    const at=rows.length>1 && text.match(/^(.*?\b)?(?:the |number )(first|second|third|fourth|fifth|last|one|two|three|four|five)(?: (?:one|item|task|habit|event))?(?: (?:as )?(?=(?:done|to|on|at|for|until|by|today|tomorrow|an?|high|low|urgent)\b)(.+))?$/i);
    if(at && !/\b(?:on|for|until|by|at|what|when|who|is|was)\b/i.test(at[1] || '')){
      const i=at[2].toLowerCase()==='last' ? rows.length-1 : Math.max(ORDER.indexOf(at[2].toLowerCase()),COUNT.indexOf(at[2].toLowerCase()));
      if(i>=rows.length)return reply(`There are only ${rows.length} items.`);
      lock([rows[i]]);
      const words=((at[1] || '').trim()+' it '+(at[3] || '')).trim();
      return words==='it' ? lockSay([rows[i]]) : command(words);
    }
    if(named.length<2 || now.some(hid=>named.includes(hid)) || WHAT.test(text.toLowerCase()))return null;
    if(/\b(?:them|those|these|both|all of them)\b/i.test(text)){lock(named);return null;}
    if(!/\b(?:it|that|this)\b(?! (?:day|week|weekend|month|morning|afternoon|evening|time|much|many|is|was|\w+day)\b)/i.test(text) || named.length>4 || soundsNew(text) && !/^(?:put|schedule|plan|add) (?:it|that|this)\b/i.test(text))return null;
    return choose([...named,...now],hids=>{lock(hids);return command(text);});
  }
  // The name that follows starts its timer.
  function timeWhich(say){
    spot={kind:'take',take:said=>{const pick=pickByName(said.replace(/^(?:for |the |my |time )+/i,''),load());return pick?.hids?.length===1 ? change('start it',pick.hids) : null;}};
    return reply(say,{ask:true});
  }
  // The day that the sentence before this one named, for "no, the day after".
  const lastDay=()=>{const said=earlier.match(new RegExp(`\\b${phrases.DAY}\\b`,'i'))?.[0];return said ? spokenDay(said,Date.now()) : null;};
  // A saved item that is the same errand. Only one shared word is another errand:
  // "buy flowers for mum" is not "Call mom".
  const savedErrand=(text,data)=>{const body=text.replace(/^do (?:the |my |some |our )?/i,''), named=nameIn(body,data);if(named && (named.sure || body!==text) && !named.before && named.rows.some(row=>row.habit.type!=='task' || isEventItem(row.habit) || !isTaskDone(row.habit)))return true;const near=nearItems(text,data,1)[0];return near?.score>=.75 && plainWords(text).every(word=>near.words.includes(word) || plainWords(near.name).includes(word));};
  // "How many days until the dentist": the number first.
  function untilWhen(text){
    const hit=text.match(/^how (?:many (?:more )?(?:days|weeks|hours|minutes)|long|soon|much time|much longer)(?: (?:left|more|is it|is there|are there|do i have|have i got|to go|will it be))* (?:until|till|'til|before|to) (?:(?:the|my|our) )?(.+?)(?: (?:starts?|begins?|is|is due))?$/i);
    const found=hit && nameIn(hit[1],load()), hid=found && !found.before && !found.after && found.rows.length===1 && found.rows[0].hid, next=hid && app.nextAt(hid);
    if(!next)return null;
    const now=Date.now(), today=assistantDayBase(now), base=assistantDayBase(next.at), days=Math.round((base-today)/864e5), at=new Date(next.at), clock=next.clock ? ' at '+sayClock(at.getHours()*60+at.getMinutes()) : '', name=app.nameOf(hid), due=next.clock ? 'is' : 'is due', minutes=Math.round((next.at-now)/60000);
    if(days<0 || next.clock && minutes<1)return null;
    lock([hid]);
    return reply(!days ? next.clock ? `${name} is in ${sayLength(minutes)}, today${clock}.` : `${name} is due today.`
      : days===1 ? `${name} ${due} tomorrow${clock}${next.clock ? `, in ${Math.round(minutes/60)} hours` : ''}.` : `${name} ${due} in ${days} days: ${sayDay(base,now)}${clock}.`);
  }
  async function readAndDo(text){
    const read=reading(text), open=pending;
    if(!read?.sure)return null;
    pending=null;
    const made=await change(read.words,read.hids);
    if(!made.missed)return made;
    pending=open;
    return null;
  }
  async function understand(text){
    const more=followUp(text);
    if(more)return more;
    // "The dentist is at 4, not 3" gives the new time last or first. The old one is not needed.
    text=text.replace(new RegExp(`(?<=(?:${phrases.DAY}|${phrases.CLOCK_ANY})),? (?:and )?not (?:on |at )?(?:${phrases.DAY}|${phrases.CLOCK_ANY})$`,'i'),'');
    // "Find me time for a haircut this week": what it is for does not matter.
    const slot=text.match(/^(?:find|get|give|make|look for)(?: me)?(?: some| a| the)? (?:time|slot|gap|opening|free time)(?: (?:for|to) .+?)?( (?:today|tonight|tomorrow|this (?:week|weekend|morning|afternoon|evening)|(?:on )?\w+day).*)?$/i);
    if(slot)return general_(slot[1] && !/week$/i.test(slot[1]) ? 'when am i free'+slot[1] : 'when is my next free time');
    // "What can I do in 20 minutes?", "I have an hour, what should I do?"
    const spare=text.match(new RegExp(`^(?:what(?:'s| is| can i| could i| should i)?(?: something)?(?: i can)? (?:do|fits?|finish|get done|done) (?:in|with|within)|(?:i(?:'ve| have)?(?: got)?|if i have)(?: only| just| about)?(?=.+ what))(?: the next| about| under)? ((?:${phrases.MANY}|half an?)(?: and a half)? (?:minutes?|mins?|hours?|hrs?))(?: (?:free|spare|left|to spare|to kill))?(?:,? what (?:should|can|could) i do)?$`,'i'));
    if(spare){
      const limit=assistantParseDuration(spare[1].replace(/^a few/i,'15').replace(/^a couple of/i,'2')), fits=limit && app.fitting(limit,app.view);
      if(fits?.length)return reply(`In ${sayLength(limit)} you could do ${app.sayNames(fits.slice(0,3)).replace(/ and (?=[^,]+$)/,' or ')}.`);
      if(fits)return reply(`I found nothing that fits in ${sayLength(limit)}.`);
    }
    // "We're out of milk" is something to buy.
    const out_of=text.match(/^(?:we(?:'re| are)|i(?:'m| am)) (?:all |almost |nearly |running )?(?:out of|low on) (.+)$/i) || text.match(/^(?:we|i) (?:ran|have run|are running) (?:out of|low on) (.+)$/i);
    if(out_of && !/\b(?:time|energy|office|town|here|it|space)\b/i.test(out_of[1]))return make('add a task called Buy '+out_of[1]);
    // "We need eggs", "need new batteries". It is no errand for sure, so it is asked.
    const needs=text.match(/^(?:(?:i|we) )?(?:(?:still|really|also) )?need (?!(?:some |more |a |an |new |another |less |your |the |my )*(?:to|you|help|me|it|that|this|them|time|rest|space|sleep|energy|info|information|break|hand|minute|second|moment|nap|favou?r|hug|drink|holiday|vacation|new one|one)\b)([a-z][\w' -]{2,40})$/i), want=needs && text.replace(/^(?:(?:i|we) )?(?:(?:still|really|also) )?need (?:some |a |an |more )*/i,'');
    if(want && !/^(?:\S+ )?(?:reminder|alarm|task|habit|event|hours?|minutes?)\b/i.test(want) && want.split(' ').length<8){
      const open=nameIn(want,load())?.rows.filter(row=>row.habit.type!=='task' || !isTaskDone(row.habit));
      return open?.length ? lockSay([open[0].hid]) : confirm(`Add “Buy ${want}” to your list?`,()=>make('add a task called Buy '+want),{yes:'Add'});
    }
    // "Pay the tax in April", "car service in June": a day makes it something to plan.
    const month=inMonth(text);
    if(month)return month;
    // "When do I finish today?" is about the last thing of the day.
    text=text.replace(/^(?:when|what time) (?:do|will|am|can) i (?:finish|be done|get done|done|finished)(?: for)?(?: (?:today|the day))?$/i,"what's my last thing today").replace(/^(?:get rid of|throw out) (?=\S)/i,'delete ');
    // "Trash day is every Tuesday" is news about something not saved yet.
    const regular=!QUESTION.test(text.toLowerCase()) && text.match(/^(.+?) (?:is|are|happens|repeats) ((?:every|each) .+|on \w+days(?: and \w+days)*)$/i);
    if(regular && !nameIn(regular[1],load()))return make((/ at \d/.test(regular[2]) ? 'add an event ' : 'add a habit called ')+regular[1].replace(/^(?:the|my|our) /i,'')+' '+regular[2]);
    // "Another 30 minutes for the report"
    text=text.replace(/\b(?:an? (?:extra|additional)|another|one more) (half (?:an )?hour|hour|(?:\d+|[a-z]+) (?:minutes?|hours?))\b/i,(all,length)=>(/^hour/i.test(length) ? 'an ' : '')+length.replace(/^half hour/i,'half an hour')+' more');
    // "Add a reminder for the vitamins at 8"
    const alert=text.match(/^(?:add|set|create|make)(?: a| an| another)? (?:reminder|alarm|alert) (?:for|about|on) (.+)$/i);
    if(alert && nameIn(alert[1],load()))text='remind me about '+alert[1];
    // "Get rid of the vacuum habit"
    const gone=text.match(/^(delete|remove|erase|cancel) (?:the |my )?(.+?) (?:habit|task|event|appointment|reminder)$/i);
    if(gone && pickByName(gone[2],load(),{strict:true}))text=gone[1]+' '+gone[2];
    const habit=text.match(/^i (do|have|go to|play|take|practi[cs]e) (?:the |my )?(.+ (?:every|each|on \w+days|on weekdays|daily|weekly|(?:once|twice|\w+ times) a (?:day|week))\b.*)$/i);
    if(habit && !mention(text,load())){
      const what=(/^(?:do|have)$/i.test(habit[1]) ? '' : habit[1]+' ')+habit[2];
      return make((/^have$/i.test(habit[1]) && / at \d/.test(what) ? 'add an event ' : 'add a habit to ')+what);
    }
    const search=text.match(/^(?!.*\bmore\b)(?:find|get|give|look for|is there)(?: me)?(?: a)? (.+? (?:minutes?|hours?|hrs?|slot|gap|opening|free time|time))(?: (?:slot|gap|free|window))?( .+)?$/i);
    if(search && !/^(?:i|we) /i.test(search[1]) && !readItemUndone(text,load(),Date.now()))return general_(`when am i free${/\d|hour|minute/i.test(search[1]) ? ' for '+search[1] : ''}${search[2] || ''}`);
    // "Saturday 2 to 5" and "meeting with Sam at 2" need no more words.
    text=timeLast(text.replace(/(?<=\S),? instead$/i,'').replace(/\bby (?:the )?(?:end of (?:the )?day|eod)$/i,'today')
      .replace(/^(?:mark all(?: as)? (?:done|finished|complete)|everything(?:'s| is) (?:done|finished)|i(?:'ve| have)? (?:did|done|finished|completed) everything)$/i,'mark everything as done'),Date.now()).replace(FROM_TO,'$1 from ').replace(/^remind me (?=(?:what|when|where|who|how|why|if|which)\b)/i,'');
    if(live().length===1 && /^(?:at )?(?:what time|what day|which day)(?: is that)?$/i.test(text))text='when is it';
    if(!live().length && MEET.test(text) && !nameIn(text.replace(/^.*? with /i,''),load()))return make('schedule a '+text.replace(/^(?:an?|my|the) /i,''));
    text=text.replace(/^how much time (?:do i have|have i got|is there|is left)(?: left)?/i,'how much free time do i have');
    // "What can I do at the supermarket", "anything to do at the gym"
    text=text.replace(/^(?:what (?:can|could|should|do) i(?: (?:need|have) to)? (?:do|get|buy|get done)|(?:(?:is there|do i have) )?anything (?:to do|i can do)|(?:is there|do i have) anything|what is there to do)(?: while i'm)? (?:at|in) (?=(?:the |my )?\S+(?: \S+)?$)/i,all=>/ in $/i.test(all) ? all : "what's at ");
    const q=text.toLowerCase(), data=load(), now=live();
    // A question or a change to another item is not the name that was asked for.
    const called=question?.naming && text.match(/^(?:change|correct|fix|switch|rename|set) (?:it|that|the name) (?:to|into) (.+)$/i)?.[1];
    if(called && !readWhen(called,Date.now()) && !/\b(?:priority|minutes?|hours?|every|daily|weekly|monthly|task|habit|event)\b/i.test(called))text='call it '+called;
    else if((question?.naming || question?.general && question.context.more) && otherThanName(text,q,data))question=null;
    if(question?.general && question.context.more)return general_(text);
    // The answer to "What should it be called?" is the name, word for word.
    if(question?.naming && now.length===1 && question.hid===now[0]){
      question=null;
      if(!(EDIT_VERB.test(q) && PRONOUN.test(q)))return change('rename it to '+text.replace(/^(?:call it|rename it to|it's called|name it) /i,''),now);
    }
    const answering=question && now.length===1 && question.hid===now[0];
    // The weather, opening hours and the way there, also while an item is locked.
    const spot=before?.place || past?.answer && /\bthere\b/i.test(text) && now.length===1 && app.placeOf(now[0]);
    const there=spot && /\b(?:it|there|that place|they)\b/i.test(text) && text.replace(/^(?:how (?:do i get|long)(?: does it take| will it take)?(?: to (?:get|go|drive|walk))?) there(?: (?:in|on) time)?$/i,()=>'how long does it take to get to '+spot).replace(/\b(?:it|there|that place|they)\b(?! take)/i,()=>spot);
    if(there && readAround(there,{data,settings:sortSettings,now:Date.now(),recent})?.by==='places')return around(there);
    if(readAround(text,{data,settings:sortSettings,now:Date.now(),recent}))return around(text);
    if(readUndone(text,Date.now()) || readItemUndone(text,data,Date.now()))return undone(text);
    // "Use the comfy profile for stretch", "only walk when it's comfy"
    const guide=weatherGuide(text,data);
    if(guide && (guide.hids || now.length))return change(guide.words,guide.hids || now);
    const settled=await app.appCommand(text,now.length>0);
    // "Start a timer" says not for what.
    if(settled?.time)return timeWhich(settled.say);
    if(settled?.confirm)return confirm(settled.confirm,()=>done(settled.run()),{yes:settled.yes});
    if(settled)return done(settled);

    if(plainErrand(text) && !savedErrand(text,data))return make('add '+text.replace(/,? (?:sometime|some time|at some point|at some time)$/i,''));
    // Something new. "Remind me an hour before" is about the locked item.
    const about=now.length && /^(?:remind me|alert me|notify me|warn me)(?: (?:about|of) (?:it|this|them))?(?: (?:\d+|an?|one|two|five|ten|fifteen|twenty|thirty|half an) .*(?:before|earlier|ahead)| (?:before|when|at) (?:it|this|start|the start|its? starts?).*| (?:on|the) (?:day|night|morning) .*before.*| again .*| (?:today|tonight|tomorrow|at |on |in |this |next |(?:mon|tues|wednes|thurs|fri|satur|sun)day).*)?$/.test(q);
    const onItem=now.length && /^(?:add|put|set|create|make|new) (?:(?:a|an|the|another) )?(?:it|this|them|topics?|tags?|labels?|notes?|places?|locations?|links?|reminders?|alerts?|deadlines?|due date|start time|weather|emoji|color|colour|time limit)\b(?!.* (?:to|for) (?!it\b|this\b|them\b))/.test(q);
    const planned=/^(?:add|put|schedule|plan) (?:it|this|that|them|these|those) (?:to|on|in|for|into|under|at) /.test(q);
    if(planned && !now.length && !recent)return reply('Which item? Say its name, or tap it.',{ask:true});
    const mine=now.length && topicOptions().some(row=>q.replace(/^(?:(?:and|also|then) )?(?:add|put)(?: the)? | (?:topic|tag)$/g,'')===row.toLowerCase()) && /^(?:(?:and|also|then) )?(?:add|put) /.test(q);
    if(mine)return change(text.replace(/^(?:and|also|then) /i,''),now);
    const unknown=q.match(/^(?:add|put) (?:the |a )?(?!new )(.+?) (?:topic|tag|label) (?:to|on) (?!it\b|this\b|them\b)/)?.[1];
    if(unknown && !topicOptions().some(row=>row.toLowerCase()===unknown))return reply(`You have no topic ${unknown}. Say “add a topic called ${unknown}” first.`);
    const tagging=!now.length && inlineTopic(text);
    if(tagging)return take(tagging.pick,hids=>change(tagging.words,hids));
    const reminds=/^(?:(?:remind|alert|notify) me (?:about|of|(?:\S+ ){1,3}(?:before|ahead of))|(?:add|set|create|make)(?: a| another)? (?:reminder|alarm|alert) (?:for|about|on))\b/.test(q) && mention(text,data);
    // "Put lunch with Ana on Friday" is new when no item has that whole name.
    const put=!planned && text.match(/^(?:put(?: in)?|pencil in|pop|stick) (?!it\b|this\b|them\b|these\b|those\b)(.+ (?:on|for|at|by|due|today|tomorrow|tonight|under)\b.*)$/i);
    if(put){
      const name=put[1].replace(/ (?:on|for|at|in|by|due|today|tomorrow|tonight|next|this|under)\b.*$/i,'');
      if(!pickByName(name,data))return make('add '+put[1]);
    }
    // "I'll do the report tomorrow" is the one that is saved.
    const doing=/^i(?:'ll| will| want to| need to|'m going to|'d like to)? ?do (?:the|my) /.test(q) && mention(text,data);
    const limits=/^(?:limit|cap|cut|reduce|restrict|i have|i've got|i'm|we have|we're|there's) |\b(?:less|more) often$/.test(q) && mention(text,data);
    // "I want to do it daily" with an item in use.
    const wish=now.length && text.match(/^i(?:'d like to|'ll| (?:want|need|have|would like) to) (?=(?:do|make|have|move|finish|start|get) (?:it|this|that)\b)/i);
    if(wish)return change(text.slice(wish[0].length),now);
    if(!about && !onItem && !planned && !reminds && !limits && !doing && soundsNew(text)){
      // "Am I free tomorrow?" and then "add coffee with Sam at 3": that is tomorrow.
      const day=past?.answer && before?.day && before.day!=='today' && readScope(q,Date.now());
      // "Am I free at 3?", "book a haircut then".
      const was=past?.answer && / then$/.test(q) && readScope(past.text.toLowerCase(),Date.now());
      if(was)return make(text.replace(/,? then$/i,'')+(was.at!=null || was.days?.length===1 ? ' '+sayDay(was.days?.[0] ?? assistantDayBase(Date.now()),Date.now())+(was.at!=null ? ' at '+sayClock(was.at) : '') : ''));
      return make(day && day.at!=null && !day.days && !day.week ? text+' '+before.day : text);
    }

    const leads=now.length && LEADS_CHANGE.test(q);
    if(leads && now.length>1){
      const next=narrow(text,q,data,now);
      if(next)return next;
    }
    // With several selected, "drop the rent" takes it off the selection.
    const less=now.length>1 && /^(?:drop|skip|remove|not|only|just) /.test(q) && narrow(text,q,data,now);
    if(less)return less;
    const day_=!answering && whichDay(text,data);
    if(day_)return day_;
    const about_=!answering && (!QUESTION.test(q) || /^did (?!i\b|we\b|you\b|the\b)/.test(q) || /^read (?!me\b|out\b|my (?!book)|the (?:list|plan|items?|tasks?|agenda))/.test(q)) && mention(text,data);
    if(about_ && !finishedSeveral(text,data)){
      const {hids,words,bare,fresh,unsure}=about_;
      // "Dentist on Tuesday": the saved one, or another one?
      const run=async picked=>bare ? savedOrNew(picked[0],words,()=>make('add another '+(fresh || text))) : change(words,picked,{unsure});
      return hids.length>1 ? choose(hids.slice(0,8),run) : run(hids);
    }
    const many=finishedSeveral(text,data);
    if(many)return take(many.pick,hids=>change(many.words,hids));
    if(!leads && (!answering || pickByName(text,data,{strict:true}))){
      const picked=selecting(text);
      if(picked)return picked;
      const both=inline(text);
      if(both){
        if(both.pick.filter?.plain && !both.pick.filter.typed && now.length)return change(both.words,now);
        // "Move everything to tomorrow" with items locked means those.
        if(both.pick.filter?.plain && now.length>1 && !both.pick.filter.kinds.length)return change(both.words,now);
        return take(both.pick,hids=>change(both.words,hids));
      }
    }
    const finished=now.length && readCompletion(text,data,'ask');
    if(finished?.text && !finished.error && !/^(?:it|this|that|them|these|those|all|everything|both)$/.test(finished.text) && pickByName(finished.text,data))return general_(text);
    if(now.length){
      const words=own(text,now);
      const other=!PRONOUN.test(words) && !answering ? named(text,now) : null;
      if(other)return other;
      const asks=QUESTION.test(q);
      // One item's facts: the engine's own answers say more than the editor's.
      if(asks && now.length===1 && !answering && PRONOUN.test(words) && !/^(?:can|will)/.test(q)){
        const out=await general_(text,true);
        if(!out.missed)return out;
      }
      const general=asks && !PRONOUN.test(words) && !answering && (q.split(' ').length>3 || /\b(?:today|tomorrow|tonight|next|free|week|weekend|overdue|due|agenda|schedule|plans?|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(q));
      if(!general){
        if(FINISHED.test(q)){
          const what=count(now);
          return confirm(`Mark ${what} done?`,()=>changeNow('mark it done',now),{yes:'Mark done',no:'No'});
        }
        const out=await change(words,now);
        if(!out.missed)return out;
        const none=!asks && !PRONOUN.test(words) && nobody(text);
        if(none)return none;
        if(asks || !(EDIT_VERB.test(words) || /^(?:skip|hide|snooze|do) /.test(words))){
          const rest=await general_(text,true,true);
          if(!rest.missed && (asks || rest.confirm || rest.changed))return rest;
          if(rest.missed)pending=null;
        }
        return out;
      }
    }else{
      const other=named(text,[]);
      if(other)return other;
      if((EDIT_VERB.test(plainRequest(text)) || /^call (?:it|this|that) /.test(q)) && PRONOUN.test(q) && !recent)return reply('Which item? Say its name, or tap it.',{ask:true});
      const none=nobody(text);
      if(none)return none;
    }
    const out=await general_(text);
    const finish=!now.length && /^I couldn’t find/.test(out.say) && q.match(/^(?:finish|complete|do) (.{6,60})$/);
    if(finish && !nameIn(finish[1],data))return {...confirm(`I couldn’t find “${text.slice(-finish[1].length)}”. Add “${upper(text)}” as something new?`,()=>make('add a task called '+upper(text)),{yes:'Add'}),guess:true};
    if(!out.missed || now.length || !TODO.test(q))return out;
    const cant=/^(?:call|phone|ring|dial)\b/.test(q) ? 'I can’t make calls. ' : /^(?:text|message|email|send|whatsapp)\b/.test(q) ? 'I can’t send messages. ' : /^order\b/.test(q) ? 'I can’t order things. ' : '';
    return {...confirm(`${cant}Add “${upper(text)}” ${cant ? 'to your list' : 'as something new'}?`,()=>make('add a task called '+upper(text)),{yes:'Add'}),guess:true};
  }
  // A month without a date. The answer is its day, or "any day".
  function inMonth(text){
    const hit=!QUESTION.test(text.toLowerCase()) && text.match(new RegExp(`^(.{3,}?),? (?:(?:some ?time |early |late )?(?:in|for|during|next)(?: early| late| mid)? )(${phrases.MONTH})$`,'i')), head=hit?.[1], month=hit && upper(hit[2]);
    if(!head || readWhen(month,Date.now()) || !(soundsNew(text) || clearlyNew(head) || plainErrand(head)) || /\b(?:called|named|every|each)\b/i.test(head))return null;
    const first=soundsNew(head) ? head : 'add '+head;
    spot={kind:'take',choices:true,take:said=>{
      const q=said.toLowerCase().replace(/[.!?]+$/,''), date=q.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/)?.[1] || assistantParseOrdinal(q.replace(/^(?:on )?(?:the )?/,'').replace('-',' ')), part={start:1,beginning:1,early:1,middle:15,mid:15,end:28,late:28}[q.match(/\b(start|beginning|early|middle|mid|end|late)\b/)?.[1]];
      if(/^(?:any ?(?:day|time|date)|whenever|don't know(?: yet)?|i don't know(?: yet)?|not sure(?: yet)?|without(?: a date)?)$/.test(q))return make(first);
      const day=date || part;
      return day && readWhen(`${month} ${day}`,Date.now()) ? make(`${first} on ${month} ${day}${q.match(new RegExp(` at ${phrases.CLOCK_ANY}$`))?.[0] || ''}`) : null;
    }};
    return reply(`Which day in ${month}?`,{ask:true,choices:[`${month} 1`,`${month} 15`,'Any day'].map(label=>({label,say:label.toLowerCase()}))});
  }
  // A change to several items that was already agreed to.
  async function changeNow(words,hids){
    const out=await change(words,hids);
    if(!pending)return out;
    const {run}=pending;pending=null;
    return run();
  }
  // One sentence with another item's name and its change.
  function named(text,now){
    const edit=spokenEdit(text,load());
    if(!edit || edit.pronoun || !edit.rows.length)return null;
    const hids=edit.rows.map(row=>row.hid);
    // With an item locked, only a clear other name may take over.
    // One of several that are in use is as clear as any other.
    if(now.length && (now.length===1 && now.includes(hids[0]) || !['exact','same'].includes(edit.kind) && !(edit.kind==='contains' && !edit.rest?.length)))return null;
    const run=hids=>/^(?:edit|update|change|find) it$/i.test(edit.instruction) ? lockSay(hids) : change(edit.instruction,hids,{unsure:edit.kind==='near'});
    return hids.length>1 ? choose(hids.slice(0,8),run) : run(hids);
  }

  function savedOrNew(hid,words,instead,saved=''){
    lock([hid]);
    const name=app.nameOf(hid);
    return pickOne(`${saved}${saved ? 'Move it' : 'Move '+name}, or add a new one?`,[
      {label:'Move it',test:/^(?:(?:no|just|please) )*(?:move|change|update|use)(?: it| please| (?:the|my) (?:old|existing|saved|first)\b.*)?$/,run:()=>change(words,[hid])},
      {label:'Add a new one',test:/^(?:(?:add|make|create) )?(?:(?:a |an )?(?:new|another|second)(?: one| item)?|add(?: it)?|new)$/,run:instead}]);
  }
  // "I need to call mom tomorrow" when Call mom is already on the list.
  function already(item,run,text){
    if(/\b(?:another|second|again|new)\b/i.test(text))return null;
    const rows=speakable(load()).filter(row=>row.hid!==item.hid && !isDeviceCalendarTask(row.habit) && !(row.habit.type==='task' && !isEventItem(row.habit) && isTaskDone(row.habit)));
    const found=matchSpoken(rows,item.name), close=nearItems(item.name,rows.map(row=>row.habit),2);
    // "Add groceries for Saturday" with Buy groceries on the list.
    const like=!item.appointment && item.type==='task' && close.length===1 && rows.some(row=>row.hid===close[0].hid && !isEventItem(row.habit)) && close[0].score>=.95 && close[0].full && !close[0].weak.length && !plainWords(item.name).some(word=>!close[0].words.includes(word) && !plainWords(close[0].name).includes(word)) && close[0];
    if(!like && (!['exact','same'].includes(found.kind) || found.rows.length!==1))return null;
    const {hid,name}=found.rows.length===1 && ['exact','same'].includes(found.kind) ? found.rows[0] : like, at=item.appointment ? null : item.eventTime ?? item.dueDate;
    if(item.appointment || item.type!=='task' || at==null)return {hid,words:'',ask:confirm(`You already have ${name}. Add another one?`,run,{yes:'Add another'})};
    const day=new Date(at).toLocaleDateString('en-US',{month:'long',day:'numeric'}), clock=item.eventTime!=null ? at : item.allowedTimeStart!=null && item.allowedTimeEnd-item.allowedTimeStart===item.durationMinutes ? new Date(at).setHours(0,item.allowedTimeStart,0,0) : null, part=clock==null && Object.entries(PARTS).find(([,hours])=>hours[0]===item.allowedTimeStart && hours[1]%1440===item.allowedTimeEnd)?.[0];
    const words=`move it to ${day}${clock!=null ? ' at '+new Date(clock).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}) : part ? ' '+(part==='night' ? 'at night' : 'in the '+part) : ''}`;
    return {hid,words,ask:savedOrNew(hid,words,run,`You already have ${name}. `)};
  }
  // "Skip yoga" when there is no yoga must not become a new item.
  function nobody(text){
    const body=plainRequest(text), verb=body.match(/^(?:skip|cancel|delete|remove|erase|get rid of|move|reschedule|postpone|push|delay|rename|pin|unpin|snooze|hide|pause|stop|quit|give up|avoid|extend|shorten|check off|tick off|duplicate|copy|repeat|change|edit|update|increase|decrease|lower|raise)(?: back| forward| up)? (?:the |my |our )?(?!it\b|this\b|that\b|them\b|these\b|those\b)/i)?.[0];
    if(!verb || soundsNew(text))return null;
    const name=body.slice(verb.length).replace(new RegExp(`(?: (?:to|until|till|by|for|on|at|from|every|today|tonight|tomorrow|next|this|as|again|weekly|daily|monthly|any ?more|\\w+day)\\b.*)$`,'i'),'').trim();
    if(/\b(?:of|the|my|an?|with|from|and|or)$/i.test(body))return missed('I only heard part of that. Please say it again.');
    if(/^(?:.+ of )?(?:an?|one|some|one of my|my) (?:tasks?|habits?|events?|items?|things?)$/i.test(name))return reply('Which item? Say its name, or tap it.',{ask:true});
    const quit=text.match(/^(?:i (?:want|need) to )?(?:stop|quit|give up|avoid) (?!.*\b(?:me|us|it|that|this|them)$)(.+)$/i);
    // "Change the air filter every 3 months" is something to do, not an edit.
    if(/^(?:change|update|edit|cancel|copy|extend|raise|move(?!.* to )) /i.test(body) && name && !/\b(?:theme|font|text|colou?rs?|background|language|mode|settings?|screen|view)\b/i.test(name) && !pickByName(name,load())){
      const task=upper(body);
      return confirm(`I couldn’t find “${name}”. Add “${task}” as something new?`,()=>make('add a task called '+upper(body)),{yes:'Add'});
    }
    if(quit && name && !pickByName(name,load()))return confirm(`Add a stop habit called ${quit[1].charAt(0).toUpperCase()+quit[1].slice(1)}?`,()=>make('add a stop habit called '+quit[1]),{yes:'Add'});
    return name && !pickByName(name,load()) ? missed(`I couldn’t find “${name}”. Say its saved name, or tap it.`) : null;
  }

  // "…, put it under work", "… with a reminder", "… to today": details that came last.
  const trailing=text=>text.replace(/,? (?:(?:and|with|set|plus) )*(?:a |an )?(?:phone )?(?:reminder|alarm|alert)(?= (?:at|for|on|tomorrow|today)\b|$)/i,(all,at)=>at>8 && /^(?:,| (?:and|with|plus))/.test(all) ? '' : all)
    .replace(/,? (?:and )?(?:put|file|tag|place) it (?:under|in|with|as|to) (?:the |my )?(.+?)(?: topic)?$/i,(all,topic)=>topicOptions().some(row=>row.toLowerCase()===topic.toLowerCase()) ? ' under '+topic : all)
    .replace(/^(add .+) to (today|tomorrow|tonight|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:'s (?:list|plan|agenda|tasks))?$/i,'$1 $2');
  async function make(text){
    text=trailing(text);
    const out=await app.ask({action:'ask',text,identify:true,remind:wantsReminder(heard)},recent);
    return settle(out,text);
  }
  // `offer`: with an item locked, a new item is only a guess, so ask about it.
  async function general_(text,quietMiss,offer){
    const q=text.toLowerCase(), scope=readScope(q,Date.now());
    if(before && scope.hours && !scope.days && !scope.week && /^(?:what's after|anything) /.test(q))text+=' '+before.day;
    if(scope.said && !scope.odd && (QUESTION.test(q) || asksForPlan(q,Date.now())))asked={day:scope.days?.length===1 ? sayDay(scope.days[0],Date.now()) : before?.day || 'today',free:/\b(?:free|available|open)\b/.test(q),due:/\b(?:due|deadlines?)\b/.test(q),end:q.match(/\b(first|last) thing\b/)?.[1]};
    else if(/^(?:when|what time|how much)\b.*\bfree\b/.test(q) && !scope.said)asked={day:'today',free:true};
    const finish=q.match(FINISH);
    if(finish)asked={done:finish[1] || 'today'};
    const out=await app.ask({action:'ask',text,identify:true,remind:wantsReminder(heard),...(question?.general ? {context:question.context} : {})},recent);
    if(!quietMiss)question=null;
    if(offer && out.updates?.length && !out.updates[0].old && !soundsNew(text))
      return PRONOUN.test(text) ? missed('I’m not sure what you mean.') : {...confirm(String(out.proposal || 'Add this').replace(/\?*$/,'?'),()=>settle({...out,unsure:false},text),{yes:'Add',no:'No'}),guess:true};
    if(offer && /^Please (?:give one new item|say)/.test(out.answer || ''))return missed(out.answer);
    return settle(out,text);
  }
  async function settle(out,text){
    if(out.parts){
      const results=[];
      for(const part of out.parts){
        const one=await app.ask({action:'complete',text:part},recent);
        if(one.updates?.length)results.push(one);
      }
      return results.length ? confirm('Mark '+joinSpokenList(results.map(row=>app.nameOf(row.updates[0].item.hid)))+' done?',()=>commit(results,'Done. Marked '+results.length+' items.',results.map(row=>row.updates[0].item.hid))) : reply(out.answer);
    }
    if(out.candidates){
      const hids=out.candidates.map(row=>row.hid);
      const then=picked=>out.instruction ? change(out.instruction,picked)
        : out.completing ? finish(out.completing,picked) : lockSay(picked);
      return hids.length>1 ? choose(hids,then) : then(hids);
    }
    // "Log an entry for yesterday": the name comes next.
    if(out.context?.needsName){
      const {date}=out.context, day=!date || date==='today' ? '' : (/^\w+day$/.test(date) && date!=='yesterday' ? ' on ' : ' ')+date;
      spot={kind:'take',take:said=>{
        const hids=pickByName(said,load())?.hids;
        return hids?.length===1 && !otherThanName(said,said.toLowerCase(),load()) ? change('mark it done'+day,hids) : null;
      }};
      return reply('Which task or habit did you finish? Say its name.',{ask:true});
    }
    if(out.context && !out.updates?.length){question={general:true,context:out.context};return reply(out.answer,{ask:true});}
    if(!out.updates?.length){
      if(out.listed){
        const {hids,day}=out.listed, it=hids.length>1 ? 'them' : 'it';
        lock(hids);listed=true;
        return reply(out.answer,day ? {choices:[{label:'Mark done',say:`mark ${it} done ${day}`},...(hids.some(app.canWait) ? [{label:'Do tomorrow',say:`move ${it} to tomorrow`}] : [])]} : {});
      }
      if(out.selected && app.nameOf(out.selected))lock([out.selected]);
      const place=out.map && app.placeName(out.map);
      return reply(out.answer,{missed:out.missed || /^Try asking|^I couldn’t find .+ in Tings\./.test(out.answer),...(place ? {choices:[{label:'Open in Maps',say:'open the map for '+place}]} : {})});
    }
    const {hid,name}=out.updates[0].item, created=!out.updates[0].old;
    if(created && !ADDS.test(heard) && !/\bremind me (?:to|that)\b/i.test(heard)){
      // "Slide lunch with Omar to one" is about the saved lunch.
      const read=reading(heard);
      if(read?.sure)return change(read.words,read.hids);
    }
    if(created && new RegExp(`^(?:${phrases.DAY}|(?:${phrases.DAY} )?${phrases.PART})$`,'i').test(name))return missed('I’m not sure what you mean.');
    if(created && out.unsure && !/\b(?:called|named)\b/i.test(text) && oddName(name)){
      const short=withoutReason(text), next=short && await app.ask({action:'ask',text:short,identify:true},recent);
      if(next?.updates?.length && !next.unsure)return settle(next,short);
      if(saysNothing(heard || text,name))return missed('I’m not sure what you mean.');
    }
    const run=async()=>{
      const all=created ? await app.addReminder(out,toldPhone) : out;
      if(out.minds?.asked)toldPhone=true;
      if(created)born.add(hid);
      return commit([all],created ? all.answer.replace(/^Added (task|habit|event|limit|stop habit) /,'Added the $1 ') : sayDone(all,app.nameOf(hid)),[hid]);
    };
    const keep=(made,more={})=>{
      const what=created ? 'add' : field || changedField(out.updates[0]);
      if(!made.missed)did={field:what,words:created ? '' : what==='done' ? mention(text,load())?.words || 'mark it done' : reading(text)?.words || nameToIt(text,name) || '',hids:made.confirm && created ? [] : [hid],name,text:heard,changed:!!made.changed,pending:!!made.confirm,say:made.say.replace(REMINDS,''),...more};
      return made;
    };
    field=null;
    const known=created && already(out.updates[0].item,run,text);
    if(known)return keep(known.ask,{pending:true,saved:known.hid,words:known.words,hids:[known.hid]});
    // "Book flights can be only in the mornings" is about Book flights.
    const about=created && !ADDS.test(heard) && speakable(load()).find(row=>heard.toLowerCase().startsWith(row.name.toLowerCase()+' ') && ABOUT_IT.test(heard.slice(row.name.length+1)));
    if(about)return missed('I’m not sure what you mean.');
    return keep(out.unsure || created && doubt ? confirm(out.proposal || `Do you mean ${name}?`,run) : await agree(out.proposal,run));
  }
  async function finish(completing,hids){
    if(hids.length>1)return change('mark it done'+(completing.date ? ' '+completing.date : ''),hids);
    const out=await app.ask({action:'complete',text:completing.text,completion:completing,hid:hids[0]},recent);
    lock(hids);
    if(!out.updates?.length)return reply(out.answer);
    const made=commit([out],out.answer,hids);
    did={words:(completing.undo ? 'mark it not done' : 'mark it done')+(completing.date ? ' '+completing.date : ''),hids,field:'done',name:app.nameOf(hids[0]),text:heard,changed:!!made.changed,say:made.say};
    return made;
  }

  // "Tomorrow", "at 5" or "and milk" after "Add “Call Bob”?" is a yes, with more.
  const MORE_OF_NEW=new RegExp(`^(?:(?:for|on|at|by|in the|due|every|only|make it|set it|set it to|do it|it's|put it|call it|name it|change it to|remind me|with|and|also|plus|high|low|medium|urgent|important) )*(?:${phrases.DAY}|${phrases.PART}|tonight|high|low|medium|urgent|important|next week|this week(?:end)?|(?:every|each|at|by|due|remind me|with|and|also|plus|call it|name it|change it to) .+|remind me|${phrases.CLOCK_ANY}|(?:${phrases.MANY}|half an?) (?:minutes?|hours?))\\b`,'i');
  async function addWith(wait,text){
    const size=undos.length, had=past, name=(wait.answers ? wait.answers[0].label : wait.say).match(/Add “(.+?)”(?! and)/)?.[1];
    pending=null;agreed=true;
    // "Call Bob" and "tomorrow" are one sentence, so its reminder fits the day.
    const whole=name && !/^(?:and|also|plus|call|name|change|with|remind) /i.test(text) && await make('add '+name.charAt(0).toLowerCase()+name.slice(1)+' '+text.replace(/^(?:make it|set it(?: to| for)?|do it|it's|put it) /i,''));
    if(whole?.changed && !pending && app.nameOf(live()[0]).toLowerCase()===name.toLowerCase())return whole;
    while(undos.length>size)undos.pop().undo();
    pending=null;did=null;
    const first=await (wait.answers ? wait.answers[0].run('yes') : wait.run());
    if(!first.changed || pending)return first;
    past=did && {...did,changed:true,pending:false};did=null;
    const next=await run(text);
    if(next.changed){if(undos.length>size+1)fold();return {...next,say:first.say+' '+next.say};}
    if(next.confirm || next.ask && !next.missed)return {...next,say:first.say+' '+next.say};
    while(undos.length>size)undos.pop().undo();
    past=had;did=null;
    return null;
  }
  async function answerPending(text,q){
    const wait=pending;
    const adds=(wait.answers ? wait.offered && wait.answers.length===1 && /^Add “/.test(wait.answers[0].label) : /(?:^|\. )Add (?:“|an? (?:task|habit|event) called )/.test(wait.say)) && q.split(' ').length<9 && !QUESTION.test(q) && !YES.test(q) && MORE_OF_NEW.test(q) && await addWith(wait,text);
    if(adds)return adds;
    if(!pending)pending=wait;
    if(wait.answers){
      const sure=q.replace(YES,'').trim()==='' && YES.test(q);
      const one=wait.answers.find(answer=>answer.test.test(q) || answer.label.toLowerCase()===q) || wait.answers[numbered(q,wait.answers.length)] || wait.offered && sure && wait.answers.length===1 && wait.answers[0];
      pending=null;
      if(!one && wait.offered && /^(?:none|neither|no|nope|nah|not (?:that|those|any)|something else)\b(?: (?:of (?:them|those|these)|one|thanks|thank you|really))*$/.test(q))return reply('Okay, nothing changed. Say it another way.',{ask:true});
      if(one){
        agreed=true;
        const out=await one.run(q);
        if(out.changed && !did && one.edit)did={...one.edit,field:field || fieldOf(one.edit.words),name:app.nameOf(one.edit.hids[0]) || '',text:heard,changed:true,say:out.say};
        return out;
      }
      if(NO.test(q) && q.replace(NO,'')==='')return reply('Okay, nothing changed.');
      if(sure)return Object.assign(pickOne(wait.say,wait.answers),wait.offered && {say:'Which one?'});
      return command(text);
    }
    if(YES.test(q) && !/^(?:right now|right after|ok(?:ay)? (?:tings|google))/.test(q)){
      const rest=text.slice(q.match(YES)[0].length).replace(/^(?:and|then|please|that's (?:right|correct)|i'm (?:very |pretty )?sure|i am sure|i do|do it|go ahead|also|but|no (?:problem|worries))\b[, ]*/i,'').trim();
      // "Yes, wait, no" is not a yes.
      if(/\b(?:no|nope|nah|not|wait|hold on|don't|do not|never ?mind)\b/i.test(rest)){
        if(!/\b(?:no|nope|nah|don't|do not|never ?mind)(?: (?:do (?:it|that)|thanks|thank you))?$/i.test(rest))return again(wait);
        pending=null;
        return reply('Okay, nothing changed.');
      }
      pending=field=null;agreed=true;
      const first=await wait.run();
      if(first.changed && !did && past?.pending)did={...past,pending:false,changed:true,field:past.field==='add' ? 'add' : field || past.field,say:first.say,...(past.field==='add' ? {hids:live().slice(),name:app.nameOf(live()[0]) || ''} : {})};
      // "Yes, delete it" says the same thing twice.
      if(!rest || YES.test(rest.toLowerCase()) || pending || /^(?:delete|remove|cancel|mark|do|add|move|change|set|make) (?:it|them|that|this|all|both)(?: (?:as )?done)?$/i.test(rest))return first;
      const next=await command(tidy(rest));
      return {...next,say:first.say+' '+next.say,changed:first.changed || next.changed};
    }
    if(NO.test(q) && !NOT_NO.test(q)){
      // "Don't mark it done" and "wait a minute" only refuse. "No, move it to Friday" goes on.
      const lead=text.match(/^(?:(?:no|nope|nah|wait|hold on|actually|sorry)\b[, ]*)+/i)?.[0] || '', after=text.slice(lead.length);
      const rest=(/^(?:don't|do not)\b/i.test(after) ? after.match(/(?:,| but| instead)(?: just)? (?=(?:move|make|set|change|mark|push|add|rename|snooze)\b)(.+)$/i)?.[1] || ''
        : /^(?:for )?(?:just )?(?:an?|one|\d+|a few)(?: (?:quick|few))? (?:sec(?:ond)?s?|min(?:ute)?s?|moments?|bit)$/i.test(after) ? ''
        : text.slice(Math.max(lead.length,q.match(NO)[0].length))).replace(/^(?:that|it|thanks|thank you|please|i (?:said|meant|mean)|make (?:that|it)(?= )|rather|but)\b[, ]*/i,'').trim();
      pending=null;
      if(!rest || NO.test(rest.toLowerCase()))return reply(live().length ? 'Okay, nothing changed.' : 'Okay. Which item?',{ask:!live().length});
      const next=await command(tidy(rest));
      return next.missed ? reply('Okay, nothing changed. I didn’t catch the rest.',{ask:true}) : next;
    }
    // Something else was said. A clear new request replaces the question.
    pending=null;
    const next=await command(text);
    return next.missed ? again(wait) : next;
  }
  function again(wait){
    pending=wait;
    return reply('Please say yes or no. '+wait.say.replace(/^Please say yes or no\. /,''),{confirm:true,choices:[{label:'Yes',say:'yes'},{label:'No',say:'no'}]});
  }

  async function answerChoice(text,q){
    const ask=choosing;
    if(/^(?:none(?: of (?:them|those|these))?|neither|cancel|never ?mind|no|nope|forget it)$/.test(q)){choosing=null;return reply('Okay. Which item?',{ask:true});}
    const hids=chosen(q,ask.hids);
    choosing=null;
    if(hids)return ask.then(hids);
    const next=await command(text);
    if(!next.missed)return next;
    return choose(ask.hids,ask.then,'Say the number.');
  }

  // ------------------------------------------------- putting the last thing right

  function undoLast(say='Undone.'){
    const step=undos.pop();
    if(!step)return reply('There is nothing to undo.');
    return reply(step.undo()===false ? 'That changed again since, so I left it.' : say,{undone:true});
  }
  function fold(){
    const [first,second]=undos.splice(-2);
    undos.push({label:second.label,undo:()=>{const ok=second.undo()!==false;return first.undo()!==false && ok;}});
  }
  const askUndo=say=>{const out=confirm(say,()=>undoLast(),{yes:'Undo',no:'Keep'});pending.undoes=true;did=past;return out;};
  let stuck=false, trial=null;
  // Nothing was done yet when `readBack` asks. "No, 11" after "Move it to tomorrow at
  // 10?" is heard as if it was, so that the day stays. Then the two are asked as one.
  async function revise(text,last){
    const first=pending, size=undos.length, told=toldPhone, open=question;
    let out=null, next=null, say='', ask='';
    trial={back:false};pending=choosing=null;agreed=true;
    try{
      const made=await first.run(), hid=live()[0], added=last.field==='add' && hid, was=added && app.brief(hid);
      if(made.changed && !pending){
        agreed=false;
        out=await mending.react(text,{...last,pending:false,changed:true,say:made.say,...(added ? {hids:[hid],name:app.nameOf(hid)} : {})});
        if(!trial.back && out?.confirm && pending && !pending.answers)next=pending;
      }
      // A new item is still to be added, so the question is about all of it.
      const name=next && app.nameOf(hid), clock=next?.say.startsWith(`Move ${name} to `) && /^(?:\d[\d:]* [AP]M|noon|midnight)\?$/.test(next.say.slice(`Move ${name} to `.length));
      if(next && (added || clock) && (await next.run()).changed){
        const now=app.brief(hid);
        if(clock && !added)ask=`Move ${now.replace(name+', ',name+' to ')}?`;
        else if(added){
          const rest=now===was ? next.say.replace(/\?$/,'').replace(` for ${name}`,'') : '';
          say=now+(/^Set the duration to /.test(rest) ? rest.replace('Set the duration to ',', for ') : rest && ' and '+rest.charAt(0).toLowerCase()+rest.slice(1));
        }
      }
    }finally{
      while(undos.length>size)undos.pop().undo();
      trial=null;toldPhone=told;
    }
    pending=choosing=null;
    if(!next){did=null;question=open;return null;}
    const run=async()=>{
      const one=await first.run();
      if(!one.changed)return one;
      const two=await next.run();
      if(two.changed)fold();
      const reminds=two.say.match(REMINDS) || /\d|noon|midnight/.test(say) && one.say.match(REMINDS);
      return !two.changed ? two : say ? {...two,say:`Added ${say}.${reminds?.[0] || ''}`} : ask ? {...two,say:ask.replace(/^Move (.+) to (.+)\?$/,'$1 is now $2.')} : two;
    };
    if(say)did={...last};
    // The reminder that was asked for stays as well.
    const bell=!say && asSaid(first.say).match(/, with (?:a reminder|an alarm)[^?]*(?=\?)/)?.[0];
    return confirm(say ? `Add ${say}?` : (ask || next.say).replace(/\?$/,(bell && !/, with an? /.test(next.say) ? bell : '')+'?'),run);
  }
  // Putting a change right is not asked about once more. It can be undone as well.
  // "Make it 30 minutes" after "an hour" may also be a new wish, so that one is.
  let putsRight=false;
  const correcting=work=>(...args)=>{agreed ||= putsRight;return work(...args);};
  const mending=createMending({reply,change:correcting(change),choose,confirm,lock,lockSay,followUp,own:(text,hids)=>own(text,hids),
    command:correcting(text=>command(text)),isChore:text=>TODO.test(text.toLowerCase()) || clearlyNew(text),
    // Takes the last change back. False when there was none.
    takeBack(){
      stuck=false;
      if(trial){trial.back=true;return false;}
      if(!past?.changed || !undos.length)return false;
      stuck=undos.pop().undo()===false;
      past={...past,changed:false,undone:true};
      if(past.hids?.length)lock(past.hids);
      return !stuck;
    },
    stuck:()=>stuck,
    // One undo for the last two changes.
    fold,
    wait(next){waiting=next;did=past;},
    // A new change is not the answer to an open question.
    fresh(){question=null;},
    naming(hid){lock([hid]);question={hid,naming:true};did=past;},
    keepAsking(){asked=before;did=past;}});

  async function run(raw){
    const text=tidy(raw).replace(/^(?:uh[- ]?huh|m+[- ]?hm+)\b/i,'yes').replace(/^nuh[- ]?uh\b/i,'no').replace(/^(?:(?:ha(?:ha)+|lol|whoa|woah|geez|jeez|gah|argh|yikes|omg)[, ]+)+(?=\S)/i,'').replace(/(^|[ ,])(?:u+h+|u+m+|e+r+m*|h+m+)(?=[ ,]|$)[ ,]*/gi,'$1').replace(/^(?:hey|hi|okay|ok|hello) tings(?: planner)?,? /i,'').replace(/^let's (?=\S+ )/i,'').replace(/^(?:(?:um+|uh+|er+|hmm+|so|well|okay so|ok so|hey|hi|hello|okay|ok)[, ]+)+(?=\S)/i,'').replace(/^now (?=(?:when|what|where|how|who|which|is|are|do|can|add|move|mark|delete|skip|make|set|change|remind|show)\b)/i,'').replace(/^(?:tings|things)(?: planner)?,\s+/i,'').replace(/^(?:hey|okay|ok) tings,? /i,'').replace(/^good (?:morning|afternoon|evening)[, ]+(?=\S)/i,'').replace(/,? (?:please|thank you|thanks)$/i,'').trim()
      // "Oh no, I already took them, mark it done"
      .replace(/^(?:(?:oh|no|wait|actually|sorry|well)[, ]+)*i (?!(?:already )?(?:have|got)\b)(?:\w+ ){1,3}(?:it|them|that|this|those|these),? (?:so |and |just )*(?=(?:mark|check|tick) (?:it|that|them|this) (?:as )?(?:done|off|complete|completed|finished)$)/i,'')
      .replace(/^never ?mind,? (?=undo(?: (?:it|that|this))?$)/i,'')
      // "3 30" is how some phones write 3:30.
      .replace(/\b(1[0-2]|[1-9]) ([0-5][05])(?= (?:[ap]m|on|every|to|until|today|tomorrow)\b|$)/gi,'$1:$2') || tidy(raw);
    const q=text.toLowerCase(), same=ended && !choosing && (!pending || pending.offered) && sameWith(ended.text,ended.say,text);
    ended=null;
    if(same){pending=null;return run(same);}
    // "The day after", once a day was named for an item: "no, Friday".
    const next=!before && (live().length || past?.changed) && /^(?:(?:no|sorry|wait|actually|oh|i meant|make it|move it to)[, ]+)*the (?:day|one) after(?: that)?$/.test(q), named=next && lastDay();
    if(next)return run(named ? 'no, '+sayDay(assistantAddCalendarDays(named,1),Date.now()) : 'move it a day later');
    heard=text;doubt=false;inquires=/\?\s*$/.test(raw);
    // "Gym done?" asks. It marks nothing done.
    if(/\?\s*$/.test(raw) && !pending && !choosing && !question && !clock){
      const data=load(), full=askedShort(text,name=>{const pick=pickByName(name.replace(/^(?:the|my|our) /,''),data);return pick?.hids?.length===1 && !pick.unsure;});
      if(full)return run(full);
      const read=full==='' && !QUESTION.test(q) && readChange(text,data,Date.now());
      if(read?.exact && read.words)return missed('');
      doubt=full==='';
    }
    // The answer to “What time this evening?”
    if(clock && !pending && !choosing && live()[0]===clock.hid && BARE_TIME.test(text))return command(text);
    // "Move to Friday" with nothing selected.
    if(!live().length && !pending && !choosing && !waiting && !question && /^(?:move|push|postpone|reschedule|delay) (?:to|until|till|by|for) /.test(q))return reply('Which item? Say its name, or tap it.',{ask:true});
    if(!q)return missed('I didn’t hear anything.');
    if(REPEAT.test(q))return reply(last || HELP_TEXT,{same:true});
    if(HELP.test(q))return reply(HELP_TEXT,{help:true});
    const blames=!pending && !choosing && blame(q);
    if(blames==='wrong')return run("that's wrong");
    if(blames)return past?.changed ? reply(past.say+' What was wrong?',{ask:true,choices:mending.doubts(past)}) : reply('Sorry. Nothing was changed. Say it another way.',{ask:true});
    const ticks=!pending && !choosing && aboutTimer(q);
    if(ticks)return ticks;
    // "No, wait, undo" takes back the change. With a question open, "no" answers it.
    const undoes=plainly(q), cause=withoutReason(undoes);
    if(UNDO.test(undoes) || cause && UNDO.test(cause) || UNDO.test(pending || choosing ? q : q.replace(/^(?:(?:oh|no|nope|oops|sorry|wait|actually|hold on)[, ]+)+/,''))){
      // Nothing was done yet when a question is still open.
      const open=(pending || choosing) && !pending?.undoes && !pending?.offered;
      pending=choosing=question=null;
      return open ? reply('Okay, nothing changed.') : undoLast();
    }
    const wait=waiting;
    waiting=null;
    // "Just this one", "all of them", "only tomorrow" after "All dates, or only one?"
    if(question?.context?.scopeRequest && live()[0]===question.hid){
      const only=q.replace(/^(?:(?:just|only|for|on|make it|do|change|move|the one|the) )+/,'').replace(/ (?:only|one|please)$/,'');
      if(/^(?:all(?: of (?:them|it))?|every(?: ?(?:one|time|day|date|week))?|always|from now on|(?:whole|entire) (?:series|thing))$/.test(only)){agreed=true;return change('all dates',live());}
      if(/^(?:this|that|next|first|once|one|this time|next time|one time|one date|this date|next date)$/.test(only)){agreed=true;return change(app.nextDate(question.hid),live());}
      if(only!==q && readWhen(only,Date.now())){agreed=true;return change(only,live());}
      // "Yes" does not say which.
      if(YES.test(q) && q.replace(YES,'')==='')return reply(last,{ask:true});
    }
    // "Skip it this week" after "You already have Gym. Add another one?" means the saved one.
    if(pending && past?.saved && !YES.test(q) && !NO.test(q)){
      const open=pending, words=own(text,[past.saved]), gone=DELETE.test(words.toLowerCase()), look=gone || await change(words,[past.saved],{dry:true});
      if(gone || look.ready || /^Nothing changed/.test(look.say)){pending=null;return change(words,[past.saved]);}
      pending=open;
    }
    if(pending || choosing){
      // "Actually no, leave it", "no no, cancel"
      const refused=q.replace(/^(?:(?:no|nope|nah|actually|wait|sorry|oh)\b[, ]*)+/,'');
      if(refused && refused!==q && /^(?:(?:just )?(?:leave|keep) (?:it|them|that)(?: alone| (?:as|how|where) (?:it is|they are))?|cancel(?: (?:it|that))?|stop|never ?mind|forget (?:it|that)|don't)$/.test(refused)){
        pending=choosing=question=null;
        return reply('Okay, nothing changed.');
      }
      // "No, the walk" after "Delete Gym?", and "Tuesday" after "Undo that?"
      const open=pending, list=choosing, last=past?.pending || past?.ask || open?.undoes ? past : null;
      if(last && !open?.offered && !(YES.test(q) && q.replace(YES,'')==='')){
        const both=readBack && last.pending && !last.saved && open && !open.answers && !open.undoes && await revise(text,last);
        if(both)return both;
        pending=choosing=null;
        const right=await mending.react((open?.undoes || /^(?:just|only|not all)\b/.test(q)) && !/^(?:no|nope|nah)\b/.test(q) ? 'no '+text : text,last);
        if(right)return right;
        pending=open;choosing=list;
      }
      return pending ? answerPending(text,q) : answerChoice(text,q);
    }
    const on=await follow(text);
    if(on)return on;
    if(/^(?:at |on )?(?:the )?same (?:time|day)$/.test(q) && live().length)return reply('Okay, that stays as it is.');
    if(wait?.remind){const out=await remindWhat(text,wait.remind);if(out)return out;}
    const alerts=!question?.naming && askedReminder(text), known=alerts && whatReminders(alerts);
    if(known)return known;
    putsRight=!!past?.changed && !!(wait || readReaction(text,past)?.strong);
    const right=await mending.react(text,past) || !question?.naming && await mending.carryOn(text,past,wait);
    if(right){question=right.naming || right.ask ? question : null;return right;}
    if(WRONG.test(q)){
      question=null;
      return justChanged && undos.length ? {...undoLast('Sorry. I undid that. Say it another way.'),ask:true} : reply('Sorry. Nothing was changed. Say it another way.',{ask:true});
    }
    // "What did you change?" is the last change, said once more.
    if(/^what (?:did you (?:just )?(?:do|change)|(?:just )?(?:changed|happened)(?: just now)?|have you (?:done|changed))$/.test(q.replace(/[?.!]+$/,'')))return past?.changed && past.say ? {...reply(past.say,{same:true}),choices:undos.length ? [{label:'Undo',say:'undo'}] : undefined} : reply('Nothing was changed just now.');
    // The clock and the calendar on the wall. With an item selected, "what time" is about it.
    if(CLOCK.test(q) && !(q==='what time' && live().length)){
      const at=new Date();
      return reply('It’s '+at.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})+', '+sayClock(at.getHours()*60+at.getMinutes())+'.');
    }
    const talks=!question && chat(q);
    if(talks && !(talks.idle && nameIn(text,load())))return reply(talks.say,{ask:talks.ask});
    if(/^(?:i(?:'m| am)? (?:don't know|dunno|not sure|have no idea)(?: yet)?|not sure(?: yet)?|no idea|dunno)$/.test(q)){question=null;return reply('Okay, nothing changed.');}
    if(ACK.test(q) && !/^(?:ok|okay|fine|great|perfect|sounds good)$/.test(q))return reply('Okay.');
    if(THANKS.test(q) && !CLOSE.test(q))return reply('You’re welcome.');
    if(CLOSE.test(q) && !(FINISHED.test(q) && live().length))return reply('Okay.',{close:true});
    if(/^(?:try (?:it |that )?again|do it again|one more time|let me try again)$/.test(q))return reply('Okay. Say it another way.',{ask:true});
    if(/^(?:cancel|never ?mind|forget (?:about )?it|no|nope|nah|wait|hold on|(?:(?:no|wait|actually|oh|please|hold on)[, ]+)*(?:(?:keep|leave) (?:it|that|them)(?: (?:as it is|alone|there|on|in))?|don't(?: (?:do|change) (?:it|that|this|anything))?))$/.test(q)){
      if(/keep|leave|don't/.test(q) && !(justChanged && undos.length)){question=null;return reply('Okay, nothing changed.');}
      if(question){question=null;return reply('Okay, nothing changed.');}
      if(justChanged && undos.length && !/^(?:wait|hold)/.test(q))return askUndo('Undo that?');
      if(live().length){lock([]);return reply('Okay. Which item?',{ask:true});}
      return reply('Okay.',{close:/cancel|never/.test(q)});
    }
    if(/^good (?:morning|afternoon|evening)$/.test(q))return reply((await app.ask({action:'briefing'},recent)).answer);
    if(/^(?:hi|hello|hey|hey there|are you there|testing|test|can you hear me)$/.test(q))return reply('Hi. What would you like to do?',{ask:true});
    // "Should I remind you when it starts?" has its answer in it.
    if(YES.test(q) && q.replace(YES,'')==='' && / Should I [^?]+\?$/.test(last) && offered.length)return run(offered[0].say);
    if(allYes(q))return reply(live().length ? 'What should I change?' : 'Which item, or what would you like to add?',{ask:true});
    // "No, Thursday" after a change corrects it.
    const fix=live().length && !NOT_NO.test(q) && q.match(FIX);
    if(fix && fix[0].length<q.length){
      const rest=tidy(text.slice(fix[0].length)), more=followUp(rest);
      if(more)return more;
      if(UNDO.test(rest.toLowerCase()))return run(rest);
      return command(/^(?:\d{1,2}(?::\d\d)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: thirty| fifteen| forty[- ]five)?$/i.test(rest) ? 'at '+rest : rest);
    }
    return command(text);
  }

  const allYes=q=>{let rest=q;while(YES.test(rest))rest=rest.replace(YES,'');return rest==='' && q!=='';};
  // "Stop", "I'm done" and "how long has it been" while a timer runs.
  function aboutTimer(q){
    const runs=app.timing();
    if(/^(?:how long (?:have i|has it|has this|is it) been(?: (?:running|going|at it|doing (?:it|this|that)|on(?: (?:it|this|that))?|timing|working(?: on (?:it|this|that))?|for|so far|now))*|how long so far|what(?:'s| is| am i)(?: being)? (?:timing|timed|running)(?: now)?|(?:is|are) (?:a |the |my |any |there a )?timers? (?:still )?(?:on|running|going)|is there a timer(?: on| running)?|(?:what(?:'s| is) )?(?:the |my )?timer(?: (?:at|on|say|status|now))*|(?:check|show)(?: me)? (?:the |my )?timer|what does the timer say)$/.test(q))
      return runs ? reply(`The timer for ${runs.name} has been running for ${sayLength(runs.minutes)}.`,{choices:[{label:'Stop the timer',say:'stop the timer'}]}) : /\btim(?:er|ers|ing|ed)\b/.test(q) ? reply('No timer is running.') : null;
    if(!runs || live().length && !live().includes(runs.hid) || question)return null;
    if(/^(?:pause|hold)(?: (?:it|that|this))?$/.test(q))return reply('A timer can’t be paused. Say “stop the timer” to end it.');
    if(/^(?:stop|end|finish)(?: (?:it|that|this|now|timing(?: it)?|right now))+$/.test(q))return done(app.stopTimer());
    if(/^(?:stop|(?:(?:i'm|i am|all) )?(?:done|finished)(?: (?:with (?:it|this|that)|now))*|complete|completed|(?:i )?(?:finished|did) (?:it|that))$/.test(q))return confirm(`Stop the timer for ${runs.name}?`,()=>done(app.stopTimer()),{yes:'Stop it',no:'Keep going'});
    return null;
  }

  // Not understood, also not in the recognizer's other guesses. Hold on to what
  // was clear: the item that was named, or the day that was asked about.
  const TOO_FAR=/^(?:(?:Ask about|Choose) today or a day|I’m not sure what you mean by “(?:january|february|march|april|may|june|july|august|september|october|november|december)”)/;
  async function rescue(said,missedReply){
    if(pending || choosing || question)return missedReply;
    const text=plainly(said), q=text.toLowerCase(), data=load(), now=live(), asks=QUESTION.test(q);
    // "No, …" and then nothing that makes sense: at least the last change was wrong.
    if(past?.changed && readReaction(said,past)?.strong)return reply('I didn’t catch that. What was wrong?',{ask:true,missed:true,choices:mending.doubts(past)});
    if(saysNothing(text))return missedReply;
    // About the app itself: the nearest pages, and never a new item called so.
    // A day too far ahead to say anything about can still be opened.
    const far=(TOO_FAR.test(missedReply.say) || /\blast (?:week|month)\b/.test(q) && /Ask about today or a day/.test(missedReply.say)) && dayToOpen(q);
    if(far)return {...missedReply,choices:[far]};
    if(APP_WORDS.test(q) && !nearItems(text,data,1).some(row=>row.score>=.8))return reply('I’m not sure what to open or change. Did you mean one of these?',{missed:true,ask:true,choices:nearest(text)});
    if(/^(?:don't|do not|never) (?:delete|move|cancel|change|skip|mark|remove|touch|push|hide|snooze)\b/.test(q))return reply('Okay, nothing changed.');
    const answers=[], offer=(label,run,edit)=>{if(label && answers.length<4 && !answers.some(row=>row.label===label))answers.push({label,test:{test:words=>words===label.toLowerCase()},run,edit});};
    const near=nearItems(text,data,3).filter(row=>row.score>=.5), read=asks ? null : reading(text), short=withoutReason(text);
    // Each button is tried first, on a copy. One that would do nothing is left out.
    const edit=async(words,hid)=>{
      const out=await change(words,[hid],{dry:true}), name=app.nameOf(hid);
      if(out.ready)offer(out.label,out.run,{words,hids:[hid]});
      else if(out.confirm || out.choices || out.ask)offer(upper(words.replace(/^leave it out/,'skip it').replace(/^move it at /,'move it to ').replace(/\b(?:it|this)\b/,()=>name)),()=>change(words,[hid]));
    };
    const add=async()=>{
      for(const words of [short,text].filter(Boolean)){
        const given=ADDS.test(words), out=await app.ask({action:'ask',text:(given ? words : 'add '+words).replace(/,? (?:sometime|some time|at some point)$/i,''),identify:true},recent), item=out.updates?.length && !out.updates[0].old && out.updates[0].item;
        if(!item || oddName(item.name) || !given && !worthAdding(words,item.name))continue;
        offer(String(out.proposal).replace(/^Add (?:an? )?(task|habit|event|limit|stop habit) called ([^,?]+)(.*?)\?*$/,(all,kind,name,rest)=>`Add “${name}”${rest}`),()=>settle({...out,unsure:false},'add '+words));
        return;
      }
    };
    const clear=near[0]?.score>=.95 && !(near[1]?.score>near[0].score-.12);
    // "Change call mom to call dad" is a new name.
    const named=!asks && text.match(/^(?:change|switch) (?:the )?(.+?) (?:to|into) (?!(?:an?|the|my|on|at|in|every|once|twice)\b)(.{3,40})$/i), title=named && pickByName(named[1],data,{strict:true});
    if(title?.hids?.length===1 && !readScope(named[2],Date.now()).said)await edit('rename it to '+named[2],title.hids[0]);
    // Many words left over say that it is about something else.
    if(read?.words && read.left.length<3)for(const hid of read.hids.slice(0,3))if(!(/^(?:delete|cancel)/.test(read.words) && near.find(row=>row.hid===hid)?.idea))await edit(read.words,hid);
    // "Shift lunch with Omar …" is no new item when that lunch is saved.
    if(!asks && !(clear && /^(?:shift|slide|bump|move|push|pull|change|set|make|reschedule|postpone|delay|mark|skip|snooze|hide|rename|drop|cancel|delete|remove) /.test(q)))await add();
    if(!asks && !answers.length && clear){
      const {hid,name}=near[0], out=app.hasNeedle() && await app.within(4000,change(nameToIt(text,name) || text,[hid],{dry:true}));
      // Needle may read the change. It is never made without a tap.
      if(out?.ready)offer(out.label,out.run,{words:nameToIt(text,name) || text,hids:[hid]});
      else{
        lock([hid]);
        // "I can take one time." says more than that it was not understood.
        return reply(/^(?:It happens|I can|Say )/.test(missedReply.say) ? missedReply.say : app.brief(hid)+'. I didn’t catch the change. Say it another way, or pick one.',{ask:true,choices:quick(hid)});
      }
    }
    if(!asks && !read?.words && !/^(?:play|sing|navigate|call|text|email|turn)\b/.test(q))for(const row of near.filter(row=>!answers.length || row.score>.9))offer(app.nameOf(row.hid),()=>lockSay([row.hid]));
    // "Is the supermarcket open now"
    const lost_=missedReply.say.match(/^I couldn’t find “(.+?)” in your places/)?.[1], place=lost_ && spelledLike(lost_,(sortSettings.locations || []).map(row=>row.name));
    if(place){const words=q.replace(lost_.toLowerCase(),place);offer(upper(words)+'?',()=>command(words));}
    const about=asks && askedItem(text,data);
    if(about)offer(upper(about.say)+'?',()=>command(about.say));
    const close=asks || readScope(q,Date.now()).said && !EDIT_VERB.test(q) ? await closestQuestions(text,Date.now(),app.ranker()) : [];
    for(const {label,say} of close.slice(0,answers.length ? 1 : 2))offer(label,()=>command(say));
    if(!answers.length){
      const unknown=list.notOnList(text);
      if(unknown){
        spot=unknown.about;offered=unknown.choices;
        return reply(unknown.say,{missed:true,ask:true,choices:unknown.choices});
      }
      if(now.length!==1 || asks || /^(?:play|sing|navigate|call|text|email|turn)\b/.test(q))return missedReply;
      // One item is in use. What people do most with it is one tap away.
      const wrong=past?.changed && undos.length ? mending.doubts(past) : [], name=app.nameOf(now[0]);
      return wrong.length ? reply(`I didn’t catch that. Is something wrong with ${name}?`,{ask:true,missed:true,choices:wrong}) : reply(`I didn’t catch that. What should I do with ${name}?`,{ask:true,missed:true,choices:quick(now[0])});
    }
    const lost=missedReply.say.match(/^I(?: couldn’t find|’m not sure what you mean by) “.+?”(?:\.| in your places\.|(?=,)) ?/)?.[0].replace(/ ?$/,' '), say=(lost || 'I’m not sure what you mean. ')+(answers.length===1 ? 'Did you mean this?' : 'Did you mean one of these?');
    pending={say,answers,offered:true};
    return reply(say,{missed:true,ask:true,pick:true,choices:[...answers.map(({label})=>({label,say:label.toLowerCase()})),{label:'None of these',say:'none of these'}]});
  }
  // What people do most with an item, to tap when the change was not clear.
  const kindOf=hid=>app.labelOf(hid).match(/^the (\w+)/)?.[1];
  const quick=hid=>{
    const kind=kindOf(hid);
    return [...(kind==='event' ? [] : [{label:'Mark done',say:'mark it done'}]),...(app.canWait(hid) || kind==='event' ? [{label:'Move it',say:'move it'}] : [{label:'Skip today',say:'skip it today'}]),{label:'Open it',say:'open it'},...(kind==='event' ? [{label:'Cancel it',say:'cancel it'}] : [])];
  };

  // An answer, and the items it named. One single item is the one in use from now on.
  function answered(out){
    const places=(sortSettings.locations || []).map(row=>row.name), names=namesIn(out.say).filter(hid=>!(asked?.around || /\b(?:places?|locations?)\b/i.test(heard)) || !places.includes(app.nameOf(hid)));
    // An item that only happened to be in a later week was not asked about.
    if(names.length===1 && !asked?.later && !live().includes(names[0]))lock(names);
    return {answer:true,text:heard,say:out.say,names,hid:live().length===1 ? live()[0] : names.length===1 ? names[0] : null};
  }
  function namesIn(say){
    let rest=say || '';
    const out=[];
    for(const {hid,name} of load().filter(h=>h?.hid && h.name?.length>2).sort((a,b)=>b.name.length-a.name.length)){
      const at=rest.indexOf(name);
      if(at<0 || /\w/.test(rest[at-1] || '') || /\w/.test(rest[at+name.length] || ''))continue;
      out.push({hid,at});
      rest=rest.slice(0,at)+' '.repeat(name.length)+rest.slice(at+name.length);
    }
    return out.sort((a,b)=>a.at-b.at).map(row=>row.hid);
  }

  // "What's overdue" and "what's on Friday" are answered, and one tap shows the same
  // on the list or opens that day.
  function offerList(out){
    if(out.missed || out.changed || out.confirm || out.close || out.choices || pending || choosing || question || spot || !QUESTION.test(heard.toLowerCase()))return;
    const far=TOO_FAR.test(out.say) && dayToOpen(heard.toLowerCase());
    if(far){out.choices=[far];return;}
    const more=list.onList(heard), named=live().length ? live() : namesIn(out.say), it=named.length>1 ? 'them' : 'it';
    if(more){
      spot={kind:'answer',sel:more.sel};
      out.choices=[more.choice,...(more.sel.when?.includes('overdue') && named.length ? [{label:`Move ${it} to tomorrow`,say:`move ${it} to tomorrow`},{label:`Mark ${it} done`,say:`mark ${it} done`}] : [])];
      return;
    }
    const day=asked?.day;
    if(!day || day==='today' || asked.around || asked.free || asked.due || asked.end || asked.undone || asked.done || /^(?:is|are|do|does|did|will|when|where|how|why|who)\b/i.test(heard) || live().length && !/^(?:Tomorrow|\w+day[^:]{0,12}): /.test(out.say))return;
    spot={kind:'day',day};
    out.choices=[{label:'Open '+day,say:'go to '+day,icon:'calendar'}];
  }

  let line=Promise.resolve();
  const turn=work=>{
    const job=line.then(async()=>{
      busy(true);
      try{return {...await work(),locked:live().slice(),canUndo:undos.length>0};}
      catch(error){
        if(String(error?.message)==='unsaved')return {say:app.UNSAVED,locked:live().slice(),canUndo:undos.length>0};
        if(String(error?.message)==='stopped')return {say:'',locked:live().slice(),canUndo:undos.length>0};
        console.warn('[tings voice]',error);
        return {say:'Something went wrong, and nothing changed. Please try again.',error:true,locked:live().slice(),canUndo:undos.length>0};
      }finally{busy(false);}
    });
    line=job.then(()=>{},()=>{});
    return job;
  };
  return {
    rescue:(text,missedReply)=>turn(()=>rescue(text,missedReply)),
    // One sentence at a time, in the order they were said.
    hear:text=>turn(async()=>{
      before=asked;asked=null;
      past=called && did && !readReaction(text,did)?.strong ? null : did;did=null;called=false;
      place=spot;spot=null;agreed=false;earlier=ended?.text || '';
      let out=await run(text);
      const either=/^Say it again with one day/.test(out.say) ? eitherOf(text) : [];
      if(either.length)out={...out,missed:false,ask:true,choices:either.map(say=>({label:upper(say),say}))};
      ended={text:heard,say:out.say || ''};
      if(out.missed || out.same)spot ||= place;
      offerList(out);
      if(!out.missed)offered=out.choices || [];
      if(out.missed)asked=before;
      if(!out.same && !out.missed)last=out.say;
      justChanged=!!out.changed;
      if(!did)did=out.missed || out.same ? past : out.undone ? past?.words || past?.text ? {...past,changed:false,undone:true} : null
        : out.changed ? {changed:true,field:'other',hids:[],text:heard,say:out.say} : out.ask || out.confirm || out.locked ? null : answered(out);
      return out;
    }),
    // Items tapped on the screen.
    setLocked(hids){lock(hids);pending=choosing=question=asked=did=waiting=spot=ended=null;},
    // A tap adds an item or takes it away. After an answer that named several, it
    // means this one.
    tap(hid){
      const now=live();
      this.setLocked(listed && now.length>1 ? [hid] : now.includes(hid) ? now.filter(row=>row!==hid) : [...now,hid]);
      return live().slice();
    },
    locked:()=>live().slice(),
    // Siri was called again. "Undo", "it" and "no, make it 11" still look back. Any
    // other sentence starts anew.
    release(keep){called=true;if(!keep && live().length)lock([]);},
    // The panel was closed. Only undo still knows what was done before.
    forget(){toldPhone=false;pending=choosing=question=asked=recent=did=waiting=spot=ended=null;justChanged=false;last='';lock([]);},
  };
}
