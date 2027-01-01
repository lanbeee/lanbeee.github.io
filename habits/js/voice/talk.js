// The conversation. First the items are locked - by name, by a description or by
// tapping them - and then the change is taken. One sentence can do both.
//
// A single clear change that can be undone is made at once and read back.
// Several items, deleting, and a name that was not heard clearly are asked first.
import {matchSpoken, nameToIt, phrases, sayClock, sayDay, sayLength, tidy, PARTS} from './words.js';
import {soundsNew, timeLast} from './create.js';
import {EDIT_REST, EDIT_VERB, plainRequest, spokenEdit} from './edits.js';
import {asksForPlan, readScope} from './scope.js';
import {readCompletion} from './commands.js';
import {isQuestion, joinSpokenList} from './items.js';
import {preferOpen, speakable} from './answers.js';
import {NOUN, pickByFilter, pickByName} from './pick.js';
import {mention, nameIn} from './mention.js';
import {closestQuestions} from './rescue.js';
import * as app from './app.js';

const CLOSE=/^(?:stop(?: listening| talking)?|close|close (?:the )?(?:assistant|voice|panel)|bye|goodbye|good bye|that's (?:all|it|everything)|that is all|that'll be all|(?:i'm |i am )?(?:done|finished) for (?:the day|today|now)|good ?night|nothing(?: else)?|no thanks|no thank you|i'm (?:done|finished|good)|all done|we're done|go away|thank you|thanks(?: a lot| so much)?|quit)$/;
const YES=/^(?:yes|yeah|yea|yep|yup|ya|sure|ok|okay|correct|right|that's right|that's correct|exactly|do it|do that|go ahead|go for it|please do|confirm|confirmed|sounds good|looks good|absolutely|definitely|of course|affirmative|fine|perfect|great|yes please|sure thing|save(?: it)?|all of them|both)\b[, ]*/;
const NO=/^(?:no|nope|nah|skip(?: it| that)?$|leave (?:it|them|that)(?: alone| as (?:it is|they are))?$|don't|do not|wrong|not that(?: one)?|that's (?:wrong|not (?:right|it))|wait|hold on|cancel(?: that| it)?|never ?mind|forget it|stop)\b[, ]*/;
const FIX=/^(?:no|nope|sorry|actually|wait|i mean|i meant|i said|no i (?:said|meant)|make that|rather|instead)\b[, ]*(?:(?:i (?:said|meant)|actually|make that|make it|rather|sorry)[, ]+)*/;
const CLEAR=/^(?:clear|(?:clear|cancel|drop|forget|reset|empty)(?: the| my)? (?:selection|selected(?: items?| ones?)?|choice)|(?:un|de)select(?: all| everything| them| it| that| these)?|(?:(?:switch|change|choose|pick|select|use) (?:to )?)?(?:an(?:other)?|a different|the next|a new)(?: item| one| task| habit| event)|(?:something|anything) else|next(?: item| one)?|start over|new selection|let (?:it|them) go|unlock(?: it| them| all)?)$/;
const WHAT=/^(?:what(?:'s| is| are|'re)?|which(?: ones?| items?)?(?: are| is)?|show me what's|read(?: me)?)(?: (?:the|my|these|those|they|them|items?|ones?|currently))* ?(?:selected|locked|picked|chosen|selection|are they|they|them)$|^(?:what|which) (?:item|items|one|ones) (?:is|are) (?:this|that|it|these|those|they|selected|locked)$/;
const HELP=/^(?:help(?: me)?|what can (?:i|you) (?:say|do|ask)|what (?:do i|should i|can i) say|how does this work|how do(?:es)? (?:i|this) (?:use this|work)|(?:show |give )?(?:me )?(?:some )?(?:examples?|commands?|options))$/;
const REPEAT=/^(?:(?:please )?repeat(?: that| it)?|say (?:that|it) again|again|what(?: did you say| was that)?|pardon(?: me)?|sorry|huh|come again|i didn't (?:hear|catch)(?: that| you)?)$/;
const UNDO=/^(?:undo(?: that| it| this| the last(?: one| change| thing)?| my last(?: change)?)?|take (?:that|it) back|revert(?: that| it)?|put (?:it|that|them) back(?: the way (?:it|they) (?:was|were))?|change (?:it|that) back)$/;
// Takes back what was just changed. After an answer there is nothing to take back.
const WRONG=/^(?:(?:no|nope|oops|sorry)[, ]+)*(?:(?:that's|that is|that was|this is|it's|you got (?:it|that|this)) (?:wrong|incorrect|a mistake|not (?:right|correct|it|what i (?:said|meant|wanted|want|asked(?: for)?)))|not what i (?:said|meant|wanted|asked(?: for)?)|i didn't (?:say|mean|ask for|want) (?:that|it|this|to)|you misunderstood(?: me)?|(?:i made|that was) a mistake|that was an accident|my mistake|oops)$/;
const CLOCK=/^what(?:'s| is) (?:the )?(?:time|date|day)(?: today| now| is it)?$|^what(?:'s| is) today's date$|^what time$|^what (?:time|day|date)(?: of the week)? is (?:it|today)(?: today| now)?$/;
const FROM_TO=new RegExp(`\\b(today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day) (?=${phrases.CLOCK_ANY} (?:to|until|till|-) ${phrases.CLOCK_ANY}$)`,'i');
const MEET=/^(?:(?:an?|my|the) )?(?:meeting|appointment|interview|lunch|dinner|breakfast|brunch|coffee|call) with \S/i;
const PLURAL=/\b(?:them all|all of (?:them|those|these)|(?:all )?(?:those|these)(?: (?:items?|ones|tasks?|habits?|events?|things))?|both(?: of them)?|everything selected|the selected (?:items?|ones|tasks?)|them|each of them|(?:the|this|that|my) (?:item|task|habit|event|one|appointment|meeting|reminder)|the selection)\b/i;
const DELETE=/^(?:delete|remove|erase|trash|bin|get rid of|throw (?:away|out)|scrap|cancel) it(?: (?:completely|entirely|for good|forever|please|from (?:my |the )?(?:list|calendar|tings)))?$|^(?:delete|remove|erase|trash)$|^i (?:don't|do not|no longer) need it(?: anymore)?$/;
const START=/^(?:start|begin|time|run)(?: (?:it|now|the timer|a timer|the session|a session|timer|session)| (?:a |the )?(?:timer|session) (?:for|on) it)*$|^i'm (?:starting|doing) it(?: now)?$/;
const OPEN=/^(?:open|show(?: me)?|view|see|go to|bring up)(?: the details (?:of|for)| details (?:of|for))? it$|^(?:open|show(?: me)?)(?: the| its)? details$|^open$/;
const FINISHED=/^(?:done|finished|i'm done|all done|complete|completed)$/;
const QUESTION=/^(?:what|when|how|why|where|who|which|did|do (?:i|we|you|they)|does|is|are|am|have|has|tell|show|list|read|brief|any(?! ?(?:day|time|where))|if|will|can i|should|catch me up|any(?:thing|one))\b/;
const LEADS_CHANGE=/^(?:at|in|on|for|after|before|between|from|by|until|till|to|every|each|only|not|no|once|twice|daily|weekly|monthly|due|with|without|around|during|starting|any ?where|any ?time|when(?:ever)? (?:i|it|the))\b/;
const NOT_NO=/^no (?:due|deadline|date|time|topic|tag|reminder|limit|place|location|priority|end|repeat|longer|more|link|note|earlier|later)\b/;
// Words that begin a chore. Without a day it is only offered, never added.
const TODO=/^(?:buy|pick up|order|call|text|phone|email|message|pay|book|clean|wash|fix|repair|return|send|print|visit|cook|bake|renew|sign|submit|write)\b .+/;
const HELP_TEXT='I’m made for simple requests, one at a time. Say an item, like “dentist”, or several, like “all overdue tasks”. You can also tap them. Then say the change: “move it to Friday at 3”, “45 minutes” or “mark it done”.';

export function createTalk({onLock=()=>{},busy=()=>{}}={}){
  let locked=[], pending=null, choosing=null, question=null, last='', recent=null, justChanged=false, asked=null, before=null;
  const undos=[];
  const reply=(say,more={})=>({say,...more});
  const missed=say=>reply(say,{missed:true});
  const count=hids=>hids.length===1 ? app.nameOf(hids[0]) : hids.length===2 ? 'both items' : hids.length+' items';
  const remember=(undo,label)=>{if(undo){undos.push({undo,label});if(undos.length>20)undos.shift();}};
  const lock=hids=>{
    const next=[...new Set(hids)].filter(hid=>app.nameOf(hid));
    const same=next.length===locked.length && next.every(hid=>locked.includes(hid));
    locked=next;
    if(next.length===1)recent={hid:next[0],at:Date.now()};
    if(!same)onLock(locked.slice());
  };
  const live=()=>{const next=locked.filter(hid=>app.nameOf(hid));if(next.length!==locked.length)lock(next);return locked;};

  // ------------------------------------------------------------- asking first

  const confirm=(say,run,{yes='Yes',no='No'}={})=>{pending={run,say};return reply(say,{confirm:true,choices:[{label:yes,say:'yes'},{label:no,say:'no'}]});};
  const choose=(hids,then,say='Which one?')=>{
    choosing={hids,then,say};
    return reply(say+' '+joinSpokenList(hids.map((hid,i)=>`${i+1}, ${app.nameOf(hid)}`))+'.',{choices:hids.map((hid,i)=>({label:app.brief(hid),say:'number '+(i+1),hid})),ask:true});
  };
  const ORDER=['first','second','third','fourth','fifth','sixth','seventh','eighth'], COUNT=['one','two','three','four','five','six','seven','eight'];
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
  const pickOne=(say,answers)=>{pending={say,answers};return reply(say,{ask:true,choices:answers.map(({label})=>({label,say:label.toLowerCase()}))});};
  // ------------------------------------------------------------ making changes

  // What a change does, without the item: "set the priority to high".
  const actionOf=(out,name)=>out.said ? out.said.text+(out.said.scope ? ' '+out.said.scope : '') : String(out.proposal || '').replace(/\?$/,'').replace('For '+name+', ','');
  const PAST={keep:'kept',make:'made',stop:'stopped',pin:'pinned',unpin:'unpinned',plan:'planned',skip:'skipped',log:'logged',set:'set',put:'put',let:'let',cancel:'cancelled',aim:'aimed'};
  const past=text=>text.replace(/(^|, |, and | and )(pin|unpin|rename|allow|end|start|clear|move|keep|remove|add|skip|plan|mark|log|snooze|cancel|make|stop|change)\b/gi,(all,lead,word)=>{const verb=word.toLowerCase();return lead+(PAST[verb] || (verb.endsWith('e') ? verb+'d' : verb+'ed'));});
  const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);
  function sayDone(out,name){
    // Moves, completions and new names already say what happened.
    if(!/^Updated /.test(out.answer))return out.answer;
    const action=past(actionOf(out,name)), note=out.said?.note ? ' '+out.said.note : '';
    if(!action)return out.answer;
    if(action.includes(name))return upper(action)+'.'+note;
    return upper(/\bit\b/.test(action) ? action.replace(/\bit\b/,()=>name) : action+' for '+name)+'.'+note;
  }
  function commit(results,say,hids){
    const done=app.saveChanges(results);
    if(done.error)return reply(done.error);
    if(done.conflicts.length && done.conflicts.length===results.length)return reply('That item changed in the meantime, so I left it as it is.');
    remember(done.undo,say);
    if(hids)lock(hids);
    return reply(say,{changed:true});
  }

  async function change(words,hids,{unsure=false}={}){
    const single=hids.length===1, name=single && app.nameOf(hids[0]);
    lock(hids);
    let text=tidy(words), q=text.toLowerCase();
    const topic=q.match(/^(?:add|put)(?: it (?:to|in|under))?(?: the)? (.+?)(?: topic| tag)?$/)?.[1];
    if(topic && topicOptions().some(row=>row.toLowerCase()===topic)){text=`add the ${topic} topic`;q=text;}
    if(app.unsavedEdits(hids))return reply('Save or cancel the edits you have open first.');
    const out_=q.match(/^leave it out(?: (.+))?$/);
    if(out_){
      const event=eventOnly(hids);
      text=event ? 'cancel it'+(single && !app.repeats(hids[0]) ? '' : ' '+(out_[1] || app.nextDate(hids[0])).replace(/^on /,'')) : /^the task /.test(app.labelOf(hids[0])) ? 'move it' : 'skip '+(out_[1] || 'today');q=text;
    }else if(/^skip it(?: |$)/.test(q) && single){text=own(q.replace(/^skip it$/,'skip it today'),hids);q=text.toLowerCase();}
    if(/^cancel it$/.test(q) && single && app.repeats(hids[0])){
      const next=app.nextDate(hids[0]).replace(/,.*/,'');
      return pickOne(`Cancel ${name} once, or every time?`,[
        {label:upper(next)+' only',test:/^(?:(?:just|only) )?(?:for |on )?(?:once|one|(?:the |this )?(?:next|one)(?: one| time| date)?|(this |next )?(?:today|tomorrow|\w+day))(?: only| time)?$/,run:said=>change('cancel it '+(said.match(/(?:on )?\b(?:(?:this|next) )?(?:today|tomorrow|\w+day)\b/)?.[0] || next),hids)},
        {label:'Every time',test:/^(?:all(?: of (?:them|it))?|(?:all|every)(?: the)? (?:times?|dates?|weeks?|days?)|every one|always|for good|forever|completely|delete(?: it| them)?|(?:the )?(?:whole|entire|full)? ?series|everything)$/,run:()=>askDelete(hids)}]);
    }
    if(/^(?:make it (?:recurring|repeat(?:ing)?|a recurring \w+)|repeat it)$/.test(q))return reply('How often? For example “every day”, “every Monday” or “twice a week”.',{ask:true});
    if(/^remind me about it (?:today|tonight|tomorrow|on |at |in )/.test(q) && eventOnly(hids))return reply('A reminder for an event goes before it. Say “remind me an hour before”.');
    if(/^stop it$/.test(q))return pickOne(`Delete ${single ? name : 'them'}, or hide ${single ? 'it' : 'them'} for a while?`,[
      {label:'Delete',test:/^(?:delete|remove|get rid of|erase|stop)(?: it| them)?$|^(?:for good|forever|completely)$/,run:()=>askDelete(hids)},
      {label:'Hide for a week',test:/^(?:(?:hide|snooze|pause)(?: it| them)? )?for a week$/,run:()=>change('snooze it for a week',hids)},
      {label:'Hide for a month',test:/^(?:(?:hide|snooze|pause)(?: it| them)? )?for a month$/,run:()=>change('snooze it for a month',hids)}]);
    if(DELETE.test(q))return askDelete(hids);
    const date=q.match(/^(?:cancel|delete|remove|skip) it (?:on |for )?(today|tomorrow|(?:next |this )?\w+day)$/);
    if(date && single && eventOnly(hids) && !app.repeats(hids[0]) && !app.isOn(hids[0],date[1]))return reply(`${app.brief(hids[0])}. Nothing was cancelled.`);
    if(/^skip /.test(q) && !single && hids.some(hid=>/^the task /.test(app.labelOf(hid))))return reply('Tasks can’t be skipped. Say “move them to tomorrow”, or “hide them until tomorrow”.',{ask:true});
    if(date && hids.every(hid=>/^the (?:event|task) /.test(app.labelOf(hid))) && !(single && app.repeats(hids[0])))return askDelete(hids,text);
    if(/^(?:move|reschedule|postpone|push|delay|change|shift|schedule|plan) it(?: back| forward)?$/.test(q))return reply(`When should I move ${single ? name : 'them'} to?`,{ask:true});
    if(/^(?:add|write|make|take|leave)(?: it)?(?: a| the)? (?:note|comment|description)s?\b/.test(q))return reply('Items have no notes in Tings. You can change the name instead: “rename it to …”.');
    if(START.test(q))return single ? done(app.startTimer(hids[0])) : reply('I can time one item at a time. Which one?');
    if(OPEN.test(q)){
      if(!single)return reply('I can open one item at a time. Which one?');
      return app.openItem(hids[0]) ? reply('Here is '+name+'.',{quiet:true}) : reply('I couldn’t open '+name+'.');
    }
    if(/^(?:duplicate|copy|clone) it$|^make (?:a copy|another)(?: (?:of|like) it)?$|^(?:duplicate|copy)$/.test(q))return single ? reply(app.duplicate(hids[0]).say,{close:true}) : reply('I can copy one item at a time. Which one?');
    if(/^(?:share|send|export) it\b/.test(q) && single){app.openItem(hids[0]);return reply('I opened '+name+'. Sharing and exporting are under its actions.');}

    if(!single)return changeSeveral(text,hids);
    const out=await app.ask({action:'ask',text,focus:app.focusOf(hids[0]),context:question?.hid===hids[0] ? question.context : undefined},recent);
    question=null;
    if(out.context && !out.updates?.length)question={hid:hids[0],context:out.context,naming:/^What should (?:it|.+) be called\?/.test(out.answer)};
    if(out.context?.scopeRequest && !out.updates?.length)return reply('All dates, or only one? Say “all dates” or the day.',{ask:true,
      choices:[{label:'All dates',say:'all dates'},{label:upper(app.nextDate(hids[0]))+' only',say:app.nextDate(hids[0])}]});
    if(!out.updates?.length)return reply(out.answer,{missed:out.missed,ask:!!question,choices:out.options?.length ? out.options.slice(0,8).map(label=>({label,say:label})) : undefined});
    if(/ is already logged\b/.test(out.proposal || out.answer))return confirm(`${name} is already logged for that day. Log it again?`,()=>commit([out],'Logged '+name+' again.',hids),{yes:'Log again'});
    if(unsure || out.unsure){
      const action=actionOf(out,name);
      return confirm(/^(?:For|Mark|Plan|Log) /.test(out.proposal || '') ? out.proposal : `Do you mean ${name}? ${upper(action)}?`,()=>commit([out],sayDone(out,name),hids));
    }
    return commit([out],sayDone(out,name),hids);
  }

  // The same words for each item. Whoever cannot take the change is named.
  async function changeSeveral(text,hids){
    const {results}=await app.ask({action:'ask',text,each:hids.map(app.focusOf)},recent);
    // A repeating event would change on every date. That needs its own request.
    const fits=row=>row.updates?.length && !(row.said?.scope==='on all dates' && !/\b(?:all dates|every|series)\b/i.test(text));
    const good=results.filter(fits), other=results.filter(row=>!fits(row));
    if(!good.length){
      if(results.every(row=>row.missed))return missed(results[0].answer);
      if(isQuestion(text.toLowerCase()))return reply(results.slice(0,5).map(row=>row.answer).join(' ')+(results.length>5 ? ` And ${results.length-5} more.` : ''));
      const answers=[...new Set(results.map(row=>row.answer))];
      if(answers.every(answer=>/^Nothing changed/.test(answer)))return reply('They are already set that way.');
      return reply(results.some(row=>row.context) ? 'For several items, say the whole change at once. '+results.find(row=>row.context).answer : answers[0]);
    }
    const name=row=>app.nameOf(row.hid), generic=row=>actionOf(row,name(row)).split(name(row)).join('them').replace(/\bit\b/g,'them');
    const actions=[...new Set(good.map(generic))], ids=good.map(row=>row.hid);
    const things=ids.length===1 ? name(good[0]) : ids.length===hids.length ? (ids.length===2 ? 'both items' : `all ${ids.length} items`) : `${ids.length} of ${hids.length} items`;
    const shared=actions.length===1 ? actions[0] : null;
    const action=shared ? (/\bthem\b/.test(shared) ? shared.replace(/\bthem\b/,things) : shared+' for '+things) : 'change '+things;
    const detail=shared ? app.sayNames(ids) : good.slice(0,3).map(row=>name(row)+': '+actionOf(row,name(row))).join('; ')+(good.length>3 ? `; and ${good.length-3} more` : '');
    const same=other.filter(row=>/^Nothing changed|\balready\b(?! passed)/.test(row.answer || '')), not=other.filter(row=>!same.includes(row));
    const left=(same.length ? ` ${app.sayNames(same.map(row=>row.hid),3)} already ${same.length===1?'is':'are'}.` : '')+(not.length ? ` ${app.sayNames(not.map(row=>row.hid),3)} can’t change that way.` : '');
    return confirm(`${upper(action)}?${ids.length>1 ? ' '+detail+'.' : ''}${left}`,()=>commit(good,upper(past(action))+'.',hids));
  }

  // `day` keeps the other dates of repeating events.
  async function askDelete(hids,day){
    const kept=day ? hids.filter(app.repeats) : [], gone=hids.filter(hid=>!kept.includes(hid));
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
  const done=out=>{
    if(out.undo)remember(out.undo,out.say);
    return reply(out.say,{changed:!!out.undo,close:out.close,quiet:out.quiet,missed:out.missed});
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
    if(pick.unsure)return confirm(`Did you mean ${app.sayNames(pick.hids)}?`,()=>then(pick.hids));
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
    const only=q.match(/^(?:only|just)(?: the| my)? (?!on |in |at |between |after |before |from |during |when |if |for |once |twice |every )(.+)$/);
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
    const view=q.match(/^(?:filter(?: by| to| for)?|show(?: me)? only|only show(?: me)?|just show(?: me)?|show(?: me)? just)(?: the| my)? (.+)$/);
    if(view){
      const pick=pickByFilter(view[1],data,app.view);
      if(pick){
        const back=app.filterHome(pick.filter);
        if(back){remember(back,'filter');return reply(pick.hids.length ? `Showing ${pick.label.replace(/^\d+ /,'')}, ${pick.hids.length} in all. Say “show everything” to go back.` : `There are no ${pick.label}.`,{changed:true});}
        return take(pick);
      }
    }
    const lead=/^(?:(?:please )?(?:select|pick|choose|lock(?: on(?:to)?| in)?|find|highlight|get|edit|change|update|open|show(?: me)?|list|read(?: me)?|use|go to|what(?:'s| is| are)?|which(?: (?:of my|ones?|items?))?(?: are| is)?|i want to (?:edit|change)|(?:do i|have i got|are there) (?:have )?any)\s+)?(.+)$/i.exec(text);
    const verb=text.slice(0,text.length-lead[1].length).trim().toLowerCase();
    // "What's the weather" and "when am I free" are questions, not names.
    if(!verb && /^(?:i'm|i am|we're|we are|he's|she's|it's|they're|when|how|why|where|who|did|do|does|is|are|am|have|has|tell|brief|any|if|will|can|should)\b/.test(q) && !pickByName(text,data,{strict:true}))return null;
    if(/^open|^go to/.test(verb)){
      const pick=pickByName(lead[1],data);
      if(!pick)return null;
      return take(pick,hids=>change('open it',hids.slice(0,1)));
    }
    // "Change gym to daily" is a change, not a list of daily items at the gym.
    if(/^(?:edit|change|update)$/.test(verb) && / to \S/.test(lead[1]) && !pickByName(lead[1],data,{strict:true}))return null;
    const asking=/^(?:what|which|do i|have i|are there|show|list|read)/.test(verb);
    const words=lead[1].replace(/^(?:the )?(?:task|habit|event|item) (?:called |named )/i,'');
    const pick=asking ? pickByName(words,data,{strict:true}) || pickByFilter(words,data,app.view) : find(words,data,false,!now.length || !!verb || /^(?:overdue|late)$/.test(q));
    if(!pick || !pick.choices && !pick.hids.length && !verb && MEET.test(text))return null;
    // "Tomorrow" alone asks about the day, not about a list.
    if(pick.filter && !pick.filter.typed && !pick.filter.all && pick.filter.day)return null;
    if(asking){
      // The engine knows the day's plan and one item's facts better.
      if(!pick.filter)return /^(?:show|list|read)/.test(verb) ? take(pick) : null;
      if(pick.filter.dated){
        const hids=pick.hids;
        return general_(text,true).then(out=>{if(!out.missed && hids.length && !out.changed && hids.every(hid=>out.say.includes(app.nameOf(hid))) && !data.some(h=>!hids.includes(h.hid) && h.name && out.say.includes(h.name)))lock(hids);return out;});
      }
      if(!pick.hids.length)return reply(`You have no ${pick.label}.`);
      const first=lockSay(pick.hids,pick.label);
      return {...first,say:first.say.replace(' What should I change?','')};
    }
    // A bare word that is only part of a name could be anything else. Ask.
    if(pick.part && !verb && now.length && !pick.choices)return null;
    return take(pick);
  }

  // "I took my vitamins and meditated", "I did all my chores".
  function finishedSeveral(text,data){
    // "Finished tasks" lists them. "Finished all my tasks" reports them.
    if(/^(?:finished|completed|done) (?!(?:all|my|the|every|both|these|those|with)\b)/i.test(text) && pickByFilter(text,data,app.view))return null;
    const finished=readCompletion(text,data,'ask');
    if(finished?.text && !finished.error && !/^(?:it|this|that|them|these|those|all|everything|all of them|both)$/.test(finished.text)){
      const several=/ and |, |\b(?:all|every|everything|tasks|habits)\b/.test(finished.text) && !pickByName(finished.text,data,{strict:true})?.choices
        && (pickByFilter(finished.text,data,app.view) || pickByName(finished.text,data));
      if(several?.hids?.length>1 || several?.filter)return {pick:several,words:finished.undo ? 'mark it not done' : 'mark it done'+(finished.date && finished.date!=='today' ? ' '+(/day$/.test(finished.date) && finished.date!=='yesterday' ? 'on ' : '')+finished.date : '')};
      return null;
    }
    const told=text.match(/^i(?:'ve| have)? (?:just |already |finally )?(?!(?:need|want|have to|must|should|will|would|am|can|could|like|plan|might|may)\b)(.+(?:,| and) .+)$/i);
    if(told){
      const pick=pickByName(told[1],data);
      if(pick?.hids?.length>1 && !pick.unsure)return {pick,words:'mark it done'};
    }
    return null;
  }
  // "Move all overdue tasks to tomorrow" -> which items, and the change.
  function inline(text){
    const data=load(), body=plainRequest(text);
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
        if(i<words.length ? !free && !EDIT_REST.test(tail) && !/^(?:done|complete|finished|as)\b/i.test(tail) : !alone)continue;
        if(i>end && /^(?:to|at|in|on|for|from|due|that|are|is|with|the|my|by|and)$/i.test(words[i-1]))continue;
        const pick=pickByFilter(words.slice(0,i).join(' '),data,app.view);
        if(pick && (!best || pick.filter.said.length>at)){best=build(i,pick);at=pick.filter.said.length;}
      }
      // "Cancel all meetings tomorrow": only that date of a repeating one.
      const day=/^(?:cancel|delete|remove|clear|skip)$/i.test(verb) && best?.pick.filter?.on;
      if(day)best.words=(/^skip$/i.test(verb) ? 'skip it ' : 'cancel it ')+day;
      if(best)return best;
    }
    // "Move dentist and groceries to Friday"
    if(/ and |, /.test(rest))for(let i=words.length;i>2;i--){
      const tail=words.slice(i).join(' ');
      if(i<words.length ? !EDIT_REST.test(tail) && !/^(?:done|complete|as)\b/i.test(tail) : !alone)continue;
      const names=words.slice(0,i).join(' ');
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
  function followUp(text){
    if(!before)return null;
    const bare=text.replace(/^(?:(?:and|or|then|also|no|what about|how about)[, ]+)+/i,'').replace(/^(?:on|for) /i,''), scope=readScope(bare.toLowerCase(),Date.now());
    if(!scope.said || scope.odd || scope.words.length || scope.at!=null)return null;
    const ask=before.free ? 'am i free ' : "what's on ";
    return general_(ask+bare+(!scope.days && !scope.week && !scope.nextWeek && !/^(?:this |tonight)/i.test(bare) ? ' '+before.day : ''));
  }
  async function command(text){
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
      const limit=assistantParseDuration(spare[1].replace(/^a few/i,'15').replace(/^a couple of/i,'2')), fits=limit && app.fitting(limit);
      if(fits?.length)return reply(`In ${sayLength(limit)} you could do ${app.sayNames(fits.slice(0,3)).replace(/ and (?=[^,]+$)/,' or ')}.`);
      if(fits)return reply(`I found nothing that fits in ${sayLength(limit)}.`);
    }
    // "We're out of milk" is something to buy.
    const out_of=text.match(/^(?:we(?:'re| are)|i(?:'m| am)) (?:all |almost |nearly |running )?(?:out of|low on) (.+)$/i) || text.match(/^(?:we|i) (?:ran|have run|are running) (?:out of|low on) (.+)$/i);
    if(out_of && !/\b(?:time|energy|office|town|here|it|space)\b/i.test(out_of[1]))return make('add a task called Buy '+out_of[1]);
    // "When do I finish today?" is about the last thing of the day.
    text=text.replace(/^(?:when|what time) (?:do|will|am|can) i (?:finish|be done|get done|done|finished)(?: for)?(?: (?:today|the day))?$/i,"what's my last thing today").replace(/^(?:get rid of|throw out) (?=\S)/i,'delete ');
    // "Trash day is every Tuesday" is news about something not saved yet.
    const regular=!QUESTION.test(text.toLowerCase()) && text.match(/^(.+?) (?:is|are|happens|repeats) ((?:every|each) .+|on \w+days(?: and \w+days)*)$/i);
    if(regular && !nameIn(regular[1],load()))return make((/ at \d/.test(regular[2]) ? 'add an event ' : 'add a habit called ')+regular[1].replace(/^(?:the|my|our) /i,'')+' '+regular[2]);
    // "Another 30 minutes for the report"
    text=text.replace(/\b(?:an? (?:extra|additional)|another|one more) (half (?:an )?hour|hour|(?:\d+|[a-z]+) (?:minutes?|hours?))\b/i,(all,length)=>(/^hour/i.test(length) ? 'an ' : '')+length.replace(/^half hour/i,'half an hour')+' more');
    // "Get rid of the vacuum habit"
    const gone=text.match(/^(delete|remove|erase|cancel) (?:the |my )?(.+?) (?:habit|task|event|appointment|reminder)$/i);
    if(gone && pickByName(gone[2],load(),{strict:true}))text=gone[1]+' '+gone[2];
    const habit=text.match(/^i (do|have|go to|play|take|practi[cs]e) (?:the |my )?(.+ (?:every|each|on \w+days|on weekdays|daily|weekly|(?:once|twice|\w+ times) a (?:day|week))\b.*)$/i);
    if(habit && !mention(text,load())){
      const what=(/^(?:do|have)$/i.test(habit[1]) ? '' : habit[1]+' ')+habit[2];
      return make((/^have$/i.test(habit[1]) && / at \d/.test(what) ? 'add an event ' : 'add a habit to ')+what);
    }
    const search=text.match(/^(?!.*\bmore\b)(?:find|get|give|look for|is there)(?: me)?(?: a)? (.+? (?:minutes?|hours?|hrs?|slot|gap|opening|free time|time))(?: (?:slot|gap|free|window))?( .+)?$/i);
    if(search && !/^(?:i|we) /i.test(search[1]))return general_(`when am i free${/\d|hour|minute/i.test(search[1]) ? ' for '+search[1] : ''}${search[2] || ''}`);
    // "Saturday 2 to 5" and "meeting with Sam at 2" need no more words.
    text=timeLast(text.replace(/(?<=\S),? instead$/i,'').replace(/\bby (?:the )?(?:end of (?:the )?day|eod)$/i,'today')
      .replace(/^(?:mark all(?: as)? (?:done|finished|complete)|everything(?:'s| is) (?:done|finished)|i(?:'ve| have)? (?:did|done|finished|completed) everything)$/i,'mark everything as done'),Date.now()).replace(FROM_TO,'$1 from ').replace(/^remind me (?=(?:what|when|where|who|how|why|if|which)\b)/i,'');
    if(live().length===1 && /^(?:at )?(?:what time|what day|which day)(?: is that)?$/i.test(text))text='when is it';
    if(!live().length && MEET.test(text) && !nameIn(text.replace(/^.*? with /i,''),load()))return make('schedule a '+text.replace(/^(?:an?|my|the) /i,''));
    text=text.replace(/^how much time (?:do i have|have i got|is there|is left)(?: left)?/i,'how much free time do i have');
    const q=text.toLowerCase(), data=load(), now=live();
    // A question or a change to another item is not the name that was asked for.
    if((question?.naming || question?.general && question.context.more) && otherThanName(text,q,data))question=null;
    if(question?.general && question.context.more)return general_(text);
    // The answer to "What should it be called?" is the name, word for word.
    if(question?.naming && now.length===1 && question.hid===now[0]){
      question=null;
      if(!(EDIT_VERB.test(q) && PRONOUN.test(q)))return change('rename it to '+text.replace(/^(?:call it|rename it to|it's called|name it) /i,''),now);
    }
    const answering=question && now.length===1 && question.hid===now[0];
    const settled=app.appCommand(text,now.length>0);
    if(settled?.confirm)return confirm(settled.confirm,()=>done(settled.run()),{yes:settled.yes});
    if(settled)return done(settled);

    // Something new. "Remind me an hour before" is about the locked item.
    const about=now.length && /^(?:remind me|alert me|notify me|warn me)(?: (?:about|of) (?:it|this|them))?(?: (?:\d+|an?|one|two|five|ten|fifteen|twenty|thirty|half an) .*(?:before|earlier|ahead)| (?:before|when|at) (?:it|this|start|the start|its? starts?).*| (?:on|the) (?:day|night|morning) .*before.*| again .*| (?:today|tonight|tomorrow|at |on |in ).*)?$/.test(q);
    const onItem=now.length && /^(?:add|put|set|create|make|new) (?:(?:a|an|the|another) )?(?:it|this|them|topics?|tags?|labels?|notes?|places?|locations?|links?|reminders?|alerts?|deadlines?|due date|start time|weather|emoji|color|colour|time limit)\b(?!.* (?:to|for) (?!it\b|this\b|them\b))/.test(q);
    const planned=/^(?:add|put|schedule|plan) (?:it|this|that|them|these|those) (?:to|on|in|for|into) /.test(q);
    if(planned && !now.length && !recent)return reply('Which item? Say its name, or tap it.',{ask:true});
    const mine=now.length && topicOptions().some(row=>q.replace(/^(?:(?:and|also|then) )?(?:add|put)(?: the)? | (?:topic|tag)$/g,'')===row.toLowerCase()) && /^(?:(?:and|also|then) )?(?:add|put) /.test(q);
    if(mine)return change(text.replace(/^(?:and|also|then) /i,''),now);
    const unknown=q.match(/^(?:add|put) (?:the |a )?(?!new )(.+?) (?:topic|tag|label) (?:to|on) (?!it\b|this\b|them\b)/)?.[1];
    if(unknown && !topicOptions().some(row=>row.toLowerCase()===unknown))return reply(`You have no topic ${unknown}. Say “add a topic called ${unknown}” first.`);
    const tagging=!now.length && inlineTopic(text);
    if(tagging)return take(tagging.pick,hids=>change(tagging.words,hids));
    const reminds=/^(?:remind|alert|notify) me (?:about|of|(?:\S+ ){1,3}(?:before|ahead of))\b/.test(q) && mention(text,data);
    // "Put lunch with Ana on Friday" is new when no item has that whole name.
    const put=!planned && text.match(/^(?:put(?: in)?|pencil in|pop|stick) (?!it\b|this\b|them\b|these\b|those\b)(.+ (?:on|for|at|today|tomorrow|tonight)\b.*)$/i);
    if(put){
      const name=put[1].replace(/ (?:on|for|at|in|today|tomorrow|tonight|next|this)\b.*$/i,'');
      if(!pickByName(name,data))return make('add '+put[1]);
    }
    // "I'll do the report tomorrow" is the one that is saved.
    const doing=/^i(?:'ll| will| want to| need to|'m going to|'d like to)? ?do (?:the|my) /.test(q) && mention(text,data);
    const limits=/^(?:limit|cap|cut|reduce|restrict|i have|i've got|i'm|we have|we're|there's) |\b(?:less|more) often$/.test(q) && mention(text,data);
    if(!about && !onItem && !planned && !reminds && !limits && !doing && soundsNew(text))return make(text);

    const leads=now.length && LEADS_CHANGE.test(q);
    if(leads && now.length>1){
      const next=narrow(text,q,data,now);
      if(next)return next;
    }
    // With several selected, "drop the rent" takes it off the selection.
    const less=now.length>1 && /^(?:drop|skip|remove|not|only|just) /.test(q) && narrow(text,q,data,now);
    if(less)return less;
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
    return out.missed && !now.length && TODO.test(q) ? confirm(`Add “${upper(text)}” as something new?`,()=>make('add a task called '+upper(text)),{yes:'Add'}) : out;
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
    if(now.length && (now.includes(hids[0]) || !['exact','same'].includes(edit.kind) && !(edit.kind==='contains' && !edit.rest?.length)))return null;
    const run=hids=>/^(?:edit|update|change|find) it$/i.test(edit.instruction) ? lockSay(hids) : change(edit.instruction,hids,{unsure:edit.kind==='near'});
    return hids.length>1 ? choose(hids.slice(0,8),run) : run(hids);
  }

  function savedOrNew(hid,words,instead,saved=''){
    lock([hid]);
    const name=app.nameOf(hid);
    return pickOne(`${saved}${saved ? 'Move it' : 'Move '+name}, or add a new one?`,[
      {label:'Move it',test:/^(?:move|change)(?: it| the (?:old|saved|first) one| please)?$/,run:()=>change(words,[hid])},
      {label:'Add a new one',test:/^(?:(?:add|make|create) )?(?:(?:a |an )?(?:new|another|second)(?: one| item)?|add(?: it)?|new)$/,run:instead}]);
  }
  // "I need to call mom tomorrow" when Call mom is already on the list.
  function already(item,run,text){
    if(/\b(?:another|second|again|new)\b/i.test(text))return null;
    const found=matchSpoken(speakable(load()).filter(row=>row.hid!==item.hid && !isDeviceCalendarTask(row.habit) && !(row.habit.type==='task' && !isEventItem(row.habit) && isTaskDone(row.habit))),item.name);
    if(!['exact','same'].includes(found.kind) || found.rows.length!==1)return null;
    const {hid,name}=found.rows[0], at=item.appointment ? null : item.eventTime ?? item.dueDate;
    if(item.appointment || item.type!=='task' || at==null)return confirm(`You already have ${name}. Add another one?`,run,{yes:'Add another'});
    const day=new Date(at).toLocaleDateString('en-US',{month:'long',day:'numeric'}), clock=item.eventTime!=null ? at : item.allowedTimeStart!=null && item.allowedTimeEnd-item.allowedTimeStart===item.durationMinutes ? new Date(at).setHours(0,item.allowedTimeStart,0,0) : null, part=clock==null && Object.entries(PARTS).find(([,hours])=>hours[0]===item.allowedTimeStart && hours[1]%1440===item.allowedTimeEnd)?.[0];
    return savedOrNew(hid,`move it to ${day}${clock!=null ? ' at '+new Date(clock).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}) : part ? ' '+(part==='night' ? 'at night' : 'in the '+part) : ''}`,run,`You already have ${name}. `);
  }
  // "Skip yoga" when there is no yoga must not become a new item.
  function nobody(text){
    const body=plainRequest(text), verb=body.match(/^(?:skip|cancel|delete|remove|erase|get rid of|move|reschedule|postpone|push|delay|rename|pin|unpin|snooze|hide|pause|stop|quit|give up|avoid|extend|shorten|check off|tick off|duplicate|copy|repeat|change|edit|update|increase|decrease|lower|raise)(?: back| forward| up)? (?:the |my |our )?(?!it\b|this\b|that\b|them\b|these\b|those\b)/i)?.[0];
    if(!verb || soundsNew(text))return null;
    const name=body.slice(verb.length).replace(new RegExp(`(?: (?:to|until|till|by|for|on|at|from|every|today|tonight|tomorrow|next|this|as|again|weekly|daily|monthly|any ?more|\\w+day)\\b.*)$`,'i'),'').trim();
    const quit=text.match(/^(?:i (?:want|need) to )?(?:stop|quit|give up|avoid) (?!.*\b(?:me|us|it|that|this|them)$)(.+)$/i);
    // "Change the air filter every 3 months" is something to do, not an edit.
    if(/^(?:change|update|edit|cancel|copy|extend|raise|move(?!.* to )) /i.test(body) && name && !/\b(?:theme|font|text|colou?rs?|background|language|mode|settings?|screen|view)\b/i.test(name) && !pickByName(name,load())){
      const task=upper(body);
      return confirm(`I couldn’t find “${name}”. Add “${task}” as something new?`,()=>make('add a task called '+upper(body)),{yes:'Add'});
    }
    if(quit && name && !pickByName(name,load()))return confirm(`Add a stop habit called ${quit[1].charAt(0).toUpperCase()+quit[1].slice(1)}?`,()=>make('add a stop habit called '+quit[1]),{yes:'Add'});
    return name && !pickByName(name,load()) ? missed(`I couldn’t find “${name}”. Say its saved name, or tap it.`) : null;
  }

  async function make(text){
    const out=await app.ask({action:'ask',text,identify:true},recent);
    return settle(out,text);
  }
  // `offer`: with an item locked, a new item is only a guess, so ask about it.
  async function general_(text,quietMiss,offer){
    const q=text.toLowerCase(), scope=readScope(q,Date.now());
    if(before && scope.hours && !scope.days && !scope.week && /^(?:what's after|anything) /.test(q))text+=' '+before.day;
    if(scope.said && !scope.odd && (QUESTION.test(q) || asksForPlan(q,Date.now())))asked={day:scope.days?.length===1 ? sayDay(scope.days[0],Date.now()) : before?.day || 'today',free:/\b(?:free|available|open)\b/.test(q)};
    const out=await app.ask({action:'ask',text,identify:true,...(question?.general ? {context:question.context} : {})},recent);
    if(!quietMiss)question=null;
    if(offer && out.updates?.length && !out.updates[0].old && !soundsNew(text))
      return confirm(String(out.proposal || 'Add this').replace(/\?*$/,'?'),()=>settle(out,text),{yes:'Add',no:'No'});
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
    if(out.context && !out.updates?.length){question={general:true,context:out.context};return reply(out.answer,{ask:true});}
    if(!out.updates?.length){
      if(out.selected && app.nameOf(out.selected))lock([out.selected]);
      return reply(out.answer,{missed:out.missed || /^Try asking/.test(out.answer)});
    }
    const {hid,name}=out.updates[0].item, created=!out.updates[0].old;
    const run=()=>commit([out],created ? out.answer.replace(/^Added (task|habit|event|limit|stop habit) /,'Added the $1 ') : sayDone(out,app.nameOf(hid)),[hid]);
    const known=created && already(out.updates[0].item,run,text);
    if(known)return known;
    return out.unsure ? confirm(out.proposal || `Do you mean ${name}?`,run) : run();
  }
  async function finish(completing,hids){
    if(hids.length>1)return change('mark it done'+(completing.date ? ' '+completing.date : ''),hids);
    const out=await app.ask({action:'complete',text:completing.text,completion:completing,hid:hids[0]},recent);
    lock(hids);
    return out.updates?.length ? commit([out],out.answer,hids) : reply(out.answer);
  }

  async function answerPending(text,q){
    const wait=pending;
    if(wait.answers){
      const one=wait.answers.find(answer=>answer.test.test(q) || answer.label.toLowerCase()===q);
      pending=null;
      if(one)return one.run(q);
      if(NO.test(q) && q.replace(NO,'')==='')return reply('Okay, nothing changed.');
      if(YES.test(q) && q.replace(YES,'')==='')return pickOne(wait.say,wait.answers);
      return command(text);
    }
    if(YES.test(q) && !/^(?:right now|right after|ok(?:ay)? (?:tings|google))/.test(q)){
      const rest=text.slice(q.match(YES)[0].length).replace(/^(?:and|then|please|that's (?:right|correct)|do it|go ahead|also|but|no (?:problem|worries))\b[, ]*/i,'').trim();
      // "Yes, wait, no" is not a yes.
      if(/\b(?:no|nope|nah|not|wait|hold on|don't|do not|never ?mind)\b/i.test(rest)){
        if(!/\b(?:no|nope|nah|don't|do not|never ?mind)(?: (?:do (?:it|that)|thanks|thank you))?$/i.test(rest))return again(wait);
        pending=null;
        return reply('Okay, nothing changed.');
      }
      pending=null;
      const first=await wait.run();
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
      return command(tidy(rest));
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

  async function run(raw){
    const text=tidy(raw).replace(/(^|[ ,])(?:u+h+|u+m+|e+r+m*|h+m+)(?=[ ,]|$)[ ,]*/gi,'$1').replace(/^(?:hey|hi|okay|ok|hello) tings(?: planner)?,? /i,'').replace(/^let's (?=\S+ )/i,'').replace(/^(?:(?:um+|uh+|er+|hmm+|so|well|okay so|ok so|hey|hi|hello|okay|ok)[, ]+)+(?=\S)/i,'').replace(/^(?:tings|things)(?: planner)?,\s+/i,'').replace(/^(?:hey|okay|ok) tings,? /i,'').replace(/^good (?:morning|afternoon|evening)[, ]+(?=\S)/i,'').replace(/,? (?:please|thank you|thanks)$/i,'').trim()
      // "3 30" is how some phones write 3:30.
      .replace(/\b(1[0-2]|[1-9]) ([0-5][05])(?= (?:[ap]m|on|every|to|until|today|tomorrow)\b|$)/gi,'$1:$2') || tidy(raw);
    const q=text.toLowerCase();
    if(!q)return missed('I didn’t hear anything.');
    if(REPEAT.test(q))return reply(last || HELP_TEXT,{same:true});
    if(HELP.test(q))return reply(HELP_TEXT,{help:true});
    // "No, wait, undo" takes back the change. With a question open, "no" answers it.
    if(UNDO.test(pending || choosing ? q : q.replace(/^(?:(?:oh|no|nope|oops|sorry|wait|actually|hold on)[, ]+)+/,''))){
      pending=choosing=question=null;
      const step=undos.pop();
      if(!step)return reply('There is nothing to undo.');
      return reply(step.undo()===false ? 'That changed again since, so I left it.' : 'Undone.',{undone:true});
    }
    if(pending)return answerPending(text,q);
    if(choosing)return answerChoice(text,q);
    if(WRONG.test(q)){
      const step=justChanged && undos.pop();
      question=null;
      return step ? reply(step.undo()===false ? 'That changed again since, so I left it.' : 'Sorry. I undid that. Say it another way.',{undone:true,ask:true}) : reply('Sorry. Nothing was changed. Say it another way.',{ask:true});
    }
    // The clock and the calendar on the wall. With an item selected, "what time" is about it.
    if(CLOCK.test(q) && !(q==='what time' && live().length)){
      const at=new Date();
      return reply('It’s '+at.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})+', '+sayClock(at.getHours()*60+at.getMinutes())+'.');
    }
    if(CLOSE.test(q) && !(FINISHED.test(q) && live().length))return reply('Okay.',{close:true});
    if(/^(?:cancel|never ?mind|forget (?:about )?it|no|nope|nah|wait|hold on)$/.test(q)){
      if(question){question=null;return reply('Okay, nothing changed.');}
      if(justChanged && undos.length && /^no/.test(q))return confirm('Undo that?',()=>{
        const step=undos.pop();
        return reply(step.undo()===false ? 'That changed again since, so I left it.' : 'Undone.',{undone:true});
      },{yes:'Undo',no:'Keep'});
      if(live().length){lock([]);return reply('Okay. Which item?',{ask:true});}
      return reply('Okay.',{close:/cancel|never/.test(q)});
    }
    if(/^good (?:morning|afternoon|evening)$/.test(q))return reply((await app.ask({action:'briefing'},recent)).answer);
    if(/^(?:hi|hello|hey|hey there|are you there|testing|test|can you hear me)$/.test(q))return reply('Hi. What would you like to do?',{ask:true});
    if(YES.test(q) && q.replace(YES,'')==='')return reply(live().length ? 'What should I change?' : 'Which item, or what would you like to add?',{ask:true});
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

  // Not understood, also not in the recognizer's other guesses. Hold on to what
  // was clear: the item that was named, or the day that was asked about.
  async function rescue(text,missedReply){
    if(pending || choosing || question)return missedReply;
    const q=text.toLowerCase(), data=load(), now=live(), asks=QUESTION.test(q);
    const found=!asks && nameIn(tidy(text),data), hids=found ? found.rows.map(row=>row.hid) : [];
    if(hids.length===1 && (found.sure || found.name.length>3) && !(now.length===1 && now[0]===hids[0])){
      // Needle may read the change. It is never made without a yes.
      if(app.hasNeedle()){
        const out=await app.within(4000,change(nameToIt(text,app.nameOf(hids[0])) || text,hids,{unsure:true}));
        if(out?.confirm)return out;
        pending=choosing=question=null;
      }
      lock(hids);
      return reply(app.brief(hids[0])+'. I didn’t catch the change. Say it another way, like “move it to Monday at 4”.',{ask:true});
    }
    const close=asks || readScope(q,Date.now()).said ? await closestQuestions(text,Date.now(),app.ranker()) : [];
    return close.length ? {...missedReply,say:missedReply.say.replace(/ Ask about today or a day in the next six days\.$/,'')+(close.length>1 ? ' Did you mean one of these?' : ' Did you mean this?'),choices:close,ask:true} : missedReply;
  }

  let line=Promise.resolve();
  const turn=work=>{
    const job=line.then(async()=>{
      busy(true);
      try{return {...await work(),locked:live().slice(),canUndo:undos.length>0};}
      catch(error){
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
      const out=await run(text);
      if(out.missed)asked=before;
      if(!out.same && !out.missed)last=out.say;
      justChanged=!!out.changed;
      return out;
    }),
    // Items tapped on the screen.
    setLocked(hids){lock(hids);pending=choosing=question=asked=null;},
    locked:()=>live().slice(),
    // The panel was closed. Only undo still knows what was done before.
    forget(){pending=choosing=question=asked=recent=null;justChanged=false;last='';lock([]);},
  };
}
