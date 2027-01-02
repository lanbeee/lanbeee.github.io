// Putting the last thing right. follow.js reads what was wrong with it, and this
// decides what to do, with the same few steps every time:
//   take it back            "that's wrong", "I didn't mean to delete it"
//   do it to another item   "no, the walk", "wrong one" and then a name
//   do it with another value "no, Tuesday", "I said 4, not 3"
//   do something else       "no, skip it"
// What is not clear is asked. `t` is the conversation (talk.js).
import {nameToIt, phrases, readWhen} from './words.js';
import {pickByName} from './pick.js';
import {nameIn} from './mention.js';
import {nearItems} from './near.js';
import {REDO, REPORT, askedToo, fieldOf, kindOf, mendName, readReaction, sameFor, valueFor} from './follow.js';
import * as app from './app.js';

const ASKS={day:'Which day should it be?',time:'What time should it be?',when:'When should it be?',length:'How long should it take?',priority:'Which priority? High, normal or low?',often:'How often should it be?',place:'Which place should it be?',topic:'Which topic should it be?',
  snooze:'Until when should I hide it?',skip:'Which day should I skip?',done:'Which day was it?'};
// These say what happened to an item. The wrong one has to go first.
const STATE=new Set(['done','skip','snooze','delete','plan','place','topic']);
const DID=new Set(['done','skip','snooze','delete']);
const QUESTION=/^(?:what|when|how|where|which|who|why|is|are|do i|did i|am i|have i|will|if|whether)\b/;
const UNDID='I undid that. ';
const upper=text=>text.charAt(0).toUpperCase()+text.slice(1);

export function createMending(t){
  const {reply,change,command}=t;
  // The saved item that is meant, without the words around its name.
  function itemIn(words,not=[]){
    const s=words.replace(/^(?:(?:it|that|this)(?:'s| is| was) |(?:for|with|on|to|put|do|mark|make|about|only|just) )+/i,'').replace(/^(?:the|my|our) /i,'').replace(/ (?:is|was|are) (?:the (?:one|task|habit|event|item)|what)\b.*$/i,'')
      .replace(/ (?:that )?(?:i|we) (?:did|meant|wanted|finished|mean|said|want)$/i,'').replace(/ (?:one|instead|please|there|too)$/i,'');
    const pick=s && pickByName(s,load());
    if(!pick || pick.unsure)return null;
    const hids=(pick.hids || pick.choices || []).filter(hid=>!not.includes(hid));
    return hids.length ? hids : null;
  }
  const doTo=(words,hids)=>hids.length>1 ? t.choose(hids,picked=>change(words,picked)) : change(words,hids);
  // Do it right. `undo` takes the wrong one back first and says so.
  async function again(work,undo){
    const back=undo && t.takeBack();
    const out=await work();
    if(!out || out.missed)return back ? reply('I undid that. I didn’t catch what you want instead, so say it another way.',{undone:true,ask:true}) : null;
    if(!back)return out;
    return {...out,say:/^Nothing changed\./.test(out.say) ? 'I undid that, so it is as it was before.' : UNDID+out.say,undone:true};
  }
  // On top of the last change. One undo takes both back, but what was added stays.
  async function instead(work,last){
    const out=await work();
    if(out?.changed && last.changed && last.field!=='add')t.fold();
    return out?.missed ? null : out;
  }

  // ------------------------------------------------------------ it was wrong

  async function saved(said,last){
    // "I already have that": the new one goes, and the saved one is used.
    const made=last.changed && last.hids?.[0], name=last.name || last.text, hid=last.saved || nearItems(name,load().filter(h=>h.hid!==made),1).filter(row=>row.score>=.6)[0]?.hid;
    const back=t.takeBack(), say=back ? 'Okay, I took the new one out. ' : 'Okay, nothing new was added. ';
    if(!hid)return reply(say+'Which item did you mean?',{ask:true,undone:back});
    if((said.move || /^(?:just )?(?:move|change|update) (?:it|that|mine|the (?:old|saved|first) one)$/.test(said.rest) || !back && /^(?:just )?(?:move|change|update)\b/.test(said.rest)) && last.words)return change(last.words,[hid]);
    if(said.rest){
      const out=await change(t.own(said.rest,[hid]),[hid]);
      if(!out.missed)return {...out,undone:back || out.undone};
    }
    const out=t.lockSay([hid]);
    return {...out,say:say+out.say,undone:back,choices:last.words ? [{label:'Move it',say:last.words},{label:'Mark done',say:'mark it done'}] : undefined};
  }

  // Only a complaint. The right thing was not said yet.
  function complain(said,last){
    const single=last.hids?.length===1, item=said.what==='item' || said.not && single && itemIn(said.not)?.includes(last.hids[0]);
    if(said.take && !said.what){
      const back=t.takeBack();
      return back ? reply('Undone.',{undone:true}) : reply(t.stuck() ? 'That changed again since, so I left it.' : 'Okay, nothing changed.');
    }
    if(item && last.words && last.field!=='add'){
      const back=t.takeBack();
      t.wait({words:last.words});
      return reply((back ? 'Sorry. I undid that. ' : 'Okay. ')+'Which item did you mean?',{ask:true,undone:back});
    }
    if(single && (said.what==='name' || said.what==='item' && last.field==='add')){
      t.naming(last.hids[0]);
      return reply('What should it be called?',{ask:true});
    }
    // What was added is still there, so it can be put right.
    if(said.what==='all' && last.field==='add' && last.changed){
      t.wait(null);
      return reply('Sorry. What was wrong?',{ask:true,choices:doubts(last)});
    }
    if(said.what==='all'){
      const back=t.takeBack();
      if(last.words && last.field!=='add')t.wait({words:last.words,offer:true});
      return reply(t.stuck() ? 'That changed again since, so I left it.' : back ? 'Sorry. I undid that. Say it another way.' : 'Sorry. Nothing was changed. Say it another way.',{undone:back,ask:true});
    }
    // "Not the office" is about the place, also when the item is new.
    const like=rows=>rows.some(name=>name.toLowerCase()===said.not), part=said.not && (like(locationOptions().map(row=>row.name)) ? 'place' : like(topicOptions()) ? 'topic' : last.field);
    const field=said.what && said.what!=='item' ? said.what : part || null;
    if(!field || !single)return null;
    t.wait({value:field==='topic' ? field : true});
    return reply(ASKS[field] || ASKS[last.field] || ASKS.when,{ask:true,choices:last.changed ? [{label:'Undo',say:'undo'}] : undefined});
  }

  // "Change the priority": to what?
  const PICKS={day:['Today','Tomorrow','Next week'],priority:['High priority','Normal priority','Low priority'],length:['15 minutes','30 minutes','1 hour'],often:['Every day','Twice a week','Every week']};
  function askPart(part,hids){
    if(part==='name'){t.naming(hids[0]);return reply('What should it be called?',{ask:true});}
    t.wait({value:part});
    const own=part==='topic' ? topicOptions().slice(0,6).map(name=>({label:name,say:'set the topic to '+name})) : part==='place' ? locationOptions().slice(0,6).map(({name})=>({label:name,say:'do it at '+name})) : null;
    return reply(ASKS[part],{ask:true,choices:own ? own.length ? own : undefined : PICKS[part]?.map(label=>({label,say:label==='Next week' ? 'move it a week later' : 'make it '+label.toLowerCase()}))});
  }

  // "Low", "3", "the office": the same kind of value as before.
  async function value(rest,last,replaces=false){
    const bare=rest.replace(/^(?:(?:just|only|at|in|to|under|for|it's|we're at|put it (?:at|in|under)) )*(?:the |my )?/i,'').replace(/ (?:topic|tag)$/i,'').toLowerCase();
    const place=(last.field==='place' || /^(?:at|we're at) /.test(rest)) && locationOptions().filter(row=>row.name.toLowerCase()===bare || bare.length>3 && row.name.toLowerCase().split(' ').includes(bare)), topic=['topic','add'].includes(last.field) && topicOptions().find(row=>row.toLowerCase()===bare);
    // A whole new value is not the answer to an open question.
    const read=place?.length===1 ? {words:'put it at '+place[0].name} : topic ? {words:last.changed && last.field==='add' || replaces ? `set the topic to ${topic}` : `add the ${topic} topic`} : valueFor(last.field,rest,last);
    if(!read)return null;
    if(last.ask)t.fresh();
    // One date of a repeating event stays that date: "no, in the morning".
    const date=last.field==='when' && last.hids.length===1 && app.repeats(last.hids[0]) && /^move it to /.test(read.words) && last.words.match(new RegExp(`\\b${phrases.DAY}\\b`,'i'))?.[0];
    if(date && !read.words.includes(date))read.words+=' '+date;
    if(read.choices){
      t.wait({value:true});
      return reply('Is that a day, or a week?',{ask:true,choices:read.choices.map(({label,words})=>({label,say:words}))});
    }
    return last.changed && (read.again || STATE.has(last.field)) ? again(()=>change(read.words,last.hids),true) : instead(()=>change(read.words,last.hids),last);
  }

  // The name, the kind or a detail of something that was just added.
  async function added(said,last){
    const hid=last.hids[0], name=app.nameOf(hid), {rest,not=''}=said, kind=kindOf(rest);
    if(kind){
      const [often,what]=kind, type=/one/.test(what) ? 'task' : /meeting|appointment/.test(what) ? 'event' : what;
      if(!often && app.labelOf(hid).startsWith('the '+type+' '))return reply(`${name} is already ${type==='event' ? 'an' : 'a'} ${type}.`);
      return instead(()=>change(type==='habit' && /daily|weekly|monthly|weekday/.test(often || '') ? `make it a ${often==='weekday' ? '' : often+' '}habit${often==='weekday' ? ' every weekday' : ''}` : `make it a${type==='event' ? 'n' : ''} ${type}`,[hid]),last);
    }
    const time=/ at (?:\d|noon|midnight)/.test(last.say) && valueFor('when',rest,last);
    if(time)return instead(()=>change(time.words,[hid]),last);
    // "No, that's home stuff": that topic, and not the one it got.
    const topic=said.strong && topicOptions().find(row=>row.toLowerCase()===rest.toLowerCase().replace(/^(?:that's |it's |put it (?:in|under) |in |under )?(?:a |the )?(.+?)(?: stuff| thing| topic| tag| task)?$/,'$1'));
    if(topic)return instead(()=>change('set the topic to '+topic,[hid]),last);
    const words=t.own(rest,[hid]), look=await change(words,[hid],{dry:true});
    if(look.ready && look.field!=='name')return instead(()=>change(words,[hid]),last);
    // "Buy grapes, not tape", "Pam, not Sam"
    const bare=rest.replace(/^(?:add|create) /i,''), other=itemIn(bare,[hid]), known=other && ['exact','same'].includes(pickByName(bare,load())?.kind);
    if(known){
      t.takeBack();
      const out=t.lockSay(other.slice(0,1));
      return {...out,say:UNDID+out.say,undone:true};
    }
    const fresh=bare.split(' ').length<9 && mendName(name,bare,not);
    return fresh ? instead(()=>change('rename it to '+fresh,[hid]),last) : null;
  }

  // "Not the rent", "only call mom": some of several.
  function fewer(text,last){
    const q=text.toLowerCase().replace(/^(?:(?:no|wait|actually|oh|but|and)[, ]+)+/,''), less=q.match(/^(?:not|except(?: for)?|without|but not|leave out|all but|everything (?:but|except)|all except)(?: for)? (.+)$/), only=q.match(/^(?:only|just)(?: the| my)? (.+)$/), part=(less || only)?.[1];
    const pick=part && pickByName(part,load().filter(h=>last.hids.includes(h.hid)));
    if(!pick?.hids?.length)return null;
    const hids=less ? last.hids.filter(hid=>!pick.hids.includes(hid)) : pick.hids;
    return hids.length && hids.length<last.hids.length ? again(()=>change(last.words,hids),last.changed) : null;
  }

  async function mend(said,last,text){
    const {rest}=said, hids=(last.hids || []).filter(hid=>app.nameOf(hid));
    if(said.saved)return saved(said,last);
    if(said.other && !itemIn(rest,last.hids))return null;
    // "Book flights goes in errands"
    const goes=['topic','place'].includes(last.field) && rest.match(/^(?:the |my )?(.+?) (?:goes|belongs|should go|should be) (?:in|under|at|to)(?: the)? (.+)$/), there=goes && itemIn(goes[1],last.hids);
    if(there?.length===1)return again(()=>change((last.field==='place' ? 'put it at ' : 'put it under ')+goes[2],there),last.changed);
    if(!rest)return complain(said,last);
    if(!last.words && last.field!=='add'){
      // A setting, a page or a place. It can only be taken back.
      return said.strong && last.changed ? again(()=>command(rest),true) : null;
    }
    if(last.hids?.length>1){
      const some=await fewer(text,last);
      if(some)return some;
    }
    // A question was heard as a change: "no, when is it".
    if(said.strong && QUESTION.test(rest)){
      const back=t.takeBack(), out=await command(rest.replace(/^(?:if|whether) /,''));
      return out.missed ? back ? reply('Undone.',{undone:true}) : null : {...out,say:(back ? UNDID : '')+out.say,undone:back};
    }
    if(hids.length || last.field==='delete'){
      const right=hids.length || last.changed ? await value(rest,last) : null;
      if(right)return right;
    }
    const other=last.words && last.field!=='add' && itemIn(rest,last.hids);
    if(other)return again(()=>doTo(last.words,other),last.changed);
    if(last.field==='add' && hids.length===1 && last.changed){
      const right=await added(said,last);
      if(right)return right;
    }
    // A whole request about another item: "no, the expenses are due Saturday".
    const named=nameIn(rest,load()), elsewhere=named?.rows.length && !named.rows.some(row=>last.hids.includes(row.hid));
    if(elsewhere)return again(()=>command(rest),said.strong && last.changed);
    if(!last.hids?.length)return null;
    if(!hids.length){
      // It was deleted: bring it back, and do the right thing with it.
      return said.strong ? again(()=>change(t.own(rest,last.hids),last.hids),true) : null;
    }
    const words=t.own(rest,hids), look=hids.length===1 ? await change(words,hids,{dry:true}) : null, clear=!look || look.ready || look.confirm || look.choices || look.ask || !look.missed;
    if(!clear || said.take && /^I (?:don’t see|didn’t catch)/.test(look?.say || ''))return said.take ? (t.takeBack() ? reply('Undone.',{undone:true}) : reply('Okay, nothing changed.')) : null;
    if(look?.ready)t.fresh();
    const next=look?.field || fieldOf(words), undo=last.changed && (said.take || STATE.has(last.field) || said.strong && next!==last.field && last.field!=='add');
    return undo ? again(()=>change(words,hids),true) : instead(()=>change(words,hids),last);
  }

  // ------------------------------------------------ the answer was not the one

  // The same question about something else.
  async function askFor(rest,last){
    const more=await t.followUp(rest);
    if(more && !more.missed)return more;
    const other=last.hid && itemIn(rest,[last.hid]);
    if(!other)return null;
    const name=app.nameOf(last.hid), about=nameToIt(last.text,name) || last.text;
    if(!/\bit\b/.test(about))return null;
    const ask=async picked=>{t.lock(picked);return command(about.replace(/\bit\b/,()=>app.nameOf(picked[0])));};
    const out=await (other.length>1 ? t.choose(other,ask) : ask(other));
    return out.missed ? null : out;
  }
  async function reask(said,last){
    const {rest:words}=said, rest=words.match(/^[^,]{2,40}, ((?:what|when|where|how|who|which|is|are|am|do|did|will)\b.+)$/)?.[1] || words;
    if(said.other)return null;
    if(!rest){
      if(!said.strong)return null;
      // A filter was put on the list, and that was not it.
      if(last.changed && (said.what==='all' || said.what==='item' || said.take))return t.takeBack() ? reply('Sorry. The list is back as it was. Say it another way.',{undone:true,ask:true}) : reply('That changed again since, so I left it.');
      t.keepAsking();
      const ask=said.what==='day' || said.not && readWhen(said.not,Date.now()) ? 'Okay. Which day?' : said.what==='place' ? 'Okay. Which place?' : said.what==='item' ? 'Okay. Which one?' : null;
      return ask ? reply(ask,{ask:true}) : said.what==='all' || said.take ? reply('Sorry. Nothing was changed. Say it another way.',{ask:true}) : null;
    }
    const same=await askFor(rest,last);
    if(same)return same;
    const out=await command(rest);
    return out.missed ? null : out;
  }

  // "Handed it in" about the item in use. After "Marked Gym done", "I'm skipping it"
  // takes that back first.
  const remark=(words,hids,last)=>last?.changed && last.hids?.length===1 && last.hids[0]===hids[0] && DID.has(last.field) && DID.has(fieldOf(words)) && fieldOf(words)!==last.field ? again(()=>change(words,hids),true) : change(words,hids);

  async function react(text,last){
    if(!last || last.undone && !last.words)return null;
    const said=readReaction(text,last);
    if(!said)return null;
    return last.answer ? reask(said,last) : mend(said,last,text);
  }

  // --------------------------------------------------- nothing was wrong with it

  async function carryOn(text,last,waiting){
    const q=text.toLowerCase().replace(/[?.!]+$/,'');
    if(waiting?.words){
      const other=itemIn(q);
      if(other && waiting.offer && other.length===1){
        // "That's wrong", and then only a name: the same change is the first button.
        const look=await change(waiting.words,other,{dry:true}), out=t.lockSay(other);
        return look.ready ? {...out,choices:[{label:look.label,say:waiting.words},{label:'Something else',say:'what can I say'}]} : out;
      }
      if(other)return doTo(waiting.words,other);
      // "Book flights to Tuesday" after "Which item did you mean?"
      const both=fieldOf(waiting.words)==='when' && q.match(/^(?:the |my )?(.+?) (?:to|for|on) (.+)$/), its=both && readWhen(both[2],Date.now()) && itemIn(both[1]);
      if(its?.length===1)return change('move it to '+both[2],its);
    }
    if(!last)return null;
    if(waiting?.value && !last.answer){
      // "Friday" after "Which day should it be?"
      const day=/^(?:add|when|plan|other)$/.test(last.field) && last.hids?.length===1 && readWhen(q.replace(/^(?:make it|it's|it should be|to|on) /,''),Date.now());
      if(day)return instead(()=>change('move it to '+q.replace(/^(?:make it|it's|it should be|to|on) /,''),last.hids),last);
      const said=q.replace(/^(?:make it|it's|it should be|to) /,''), right=waiting.value==='topic' && await value(said,last,true) || await mend({strong:true,rest:said},last,text);
      if(right)return right;
    }
    if(REPORT.test(q))return reply(last.changed ? (/^(?:so |and |wait )*(?:did|is|are)\b/.test(q) ? 'Yes. ' : '')+last.say.replace(UNDID,'') : last.answer ? last.say : last.undone ? 'I undid the last change, so nothing is different now.' : 'Nothing was changed.');
    if(REDO.test(q) && last.undone)return last.words && last.field!=='add' ? doTo(last.words,last.hids) : last.text ? command(last.text) : null;
    if(last.answer){
      const more=askedToo(text);
      return more && last.hid ? askFor(more,last) : null;
    }
    const one=last.changed && last.hids?.length===1;
    // "The rent" after "Marked Pay rent done": that is the one.
    if(one && last.words && itemIn(q)?.join()===last.hids[0])return reply('Yes. '+last.say.replace(UNDID,''));
    // "The passport one" after moving something else: the same, for that one?
    const meant=one && last.words && q.match(/^(?:the |my )(.+) one$/)?.[1], right=meant && itemIn(meant,last.hids);
    if(right?.length===1){
      const look=await change(last.words,right,{dry:true}), out=t.lockSay(right);
      return look.ready ? {...out,choices:[{label:look.label,say:last.words},{label:'Undo the last one',say:'undo'}]} : out;
    }
    // "Errands" after "tag it home": that one instead. "And errands" is both.
    const label=one && last.field==='topic' && q.match(/^((?:(?:and|also|plus)[, ]+)*)(.+?)( too| as well| also)?$/), is=label && topicOptions().find(row=>row.toLowerCase()===label[2]);
    if(is)return label[1] || label[3] ? instead(()=>change(`add the ${is} topic`,last.hids),last) : value(label[2],last);
    if(last.field==='remind' && /^(?:turn|switch) (?:(?:it|that|them) )?off$|^stop (?:it|that)$/.test(q))return change('stop reminding me',last.hids);
    const same=!last.ask && !last.pending && sameFor(text);
    if(same && last.field==='add'){
      // "And envelopes" is one more new item.
      const name=same.name.replace(/^(?:add |create )?(?:one|a task|something|another one) (?:for|to) /,'').replace(/^(?:add |create )?(?:(?:another|a new|one more) (?:one|task)? ?)?/,'');
      // "And milk" when the old Buy milk is done: one more, not that one.
      const old=itemIn(name), over=old?.every(hid=>{const h=load().find(h=>h.hid===hid);return h?.type==='task' && !h.appointment && isTaskDone(h);});
      if(/^(?:it|that|this|them)\b/.test(name) || readWhen(name,Date.now()) || old && !over)return null;
      const look=await change(t.own(name,last.hids),last.hids,{dry:true});
      if(look.ready || !look.missed)return null;
      // "And milk" after "buy bread" is to buy as well.
      const shop=app.nameOf(last.hids[0]).match(/^(?:buy|get|grab|pick up|order)(?= )/i)?.[0], more=/^(?:and|also|plus) (?!add |create |(?:another )?one\b)/.test(q) && name.split(' ').length<5 && !QUESTION.test(name) && !nearItems(name,load().filter(h=>h.hid!==last.hids[0] && !(h.type==='task' && !h.appointment && isTaskDone(h))),1).some(row=>row.score>=.75);
      if(more && !t.isChore(name))return command('add a task called '+(shop ? shop+' ' : '')+name);
      return /^(?:and |also |plus |then )*add /.test(q) || t.isChore(name) ? command('add '+name) : t.confirm(`Add “${upper(name)}” as something new?`,()=>command('add a task called '+name),{yes:'Add'});
    }
    // "Eggs" after "add bread" is most likely one more. It is asked.
    if(last.field==='add' && last.changed && /^(?:some |a |an |more )?[a-z][\w'-]*(?: [a-z][\w'-]*){0,2}$/.test(q) && !app.nameOf(last.hids[0]).includes(' ') && nearItems(q,load(),1).every(row=>row.score<.75) && !readWhen(q,Date.now()) && !QUESTION.test(q) && !/^(?:yes|no|ok|okay|done|thanks|stop|nothing|undo|delete|cancel|wait|sorry|that|this|it|daily|weekly|monthly|later|sooner|urgent|important|low|high|medium|home|work|now|again|please|change|move|wrong|hello|good|great|perfect|nice|cool)\b/.test(q)){
      const look=await change(t.own(q,last.hids),last.hids,{dry:true});
      if(!look.ready && look.missed)return t.confirm(`Add “${upper(q)}” too?`,()=>command('add a task called '+q),{yes:'Add'});
    }
    // Two items do not get the same name.
    if(same && last.words && last.field!=='name'){
      const other=itemIn(same.name,last.hids), out=other && await doTo(last.words,other);
      if(out)return other.length===1 ? {...out,say:out.say.replace(/^Nothing changed\. It is\b/,app.nameOf(other[0])+' is')} : out;
    }
    // "Move it to Thursday" after planning a habit on Tuesday: one day, not both.
    if(one && last.field==='plan' && !/\b(?:also|too|as well|and|both)\b/.test(q)){
      const day=valueFor('plan',q.replace(/^(?:(?:move|plan|put|do|make|change) it (?:to|on|for)? ?)/,''),last);
      if(day && /^move it to \S/.test(day.words) && /^(?:move|plan|put|do|make|change) it /.test(q)){t.takeBack();return change(day.words,last.hids);}
    }
    // "And the library books to Friday": the same kind of change, with its own value.
    const gap=(!last.ask && !last.pending || last.field==='remind') && ['when','plan','length','priority','often','snooze','remind'].includes(last.field) && q.match(/^(?:(?:and|then|also|plus|now) )+(?:the |my )?(.+?),? (?:to|at|for|until|on) (.+)$/), its=gap && itemIn(gap[1],last.hids);
    if(its?.length===1 && !/^(?:and |then |also |plus |now )+(?:add|create|remind|what|when|how|is|are|do|mark|delete|move|set|make|change|skip|snooze)\b/.test(q)){
      const out=await command(last.field==='remind' ? `remind me about ${app.nameOf(its[0])} at ${gap[2]}` : `${['when','plan'].includes(last.field) ? 'move' : last.field==='snooze' ? 'snooze' : 'change'} ${app.nameOf(its[0])} ${last.field==='snooze' ? 'until' : 'to'} ${gap[2]}`);
      if(!out.missed)return out;
    }
    // "3" after "make it 2 hours", "two weeks" after hiding it for one, "make it 4 times".
    if(last.hids?.length===1 && (['length','often','snooze','remind'].includes(last.field) || last.field==='priority' && /^not /.test(q) || (last.field==='when' || last.field==='add' && / at (?:\d|noon|midnight)/.test(last.say)) && /^(?:.{1,12} )?(?:in the |that |at )?(?:[ap]\.?m\.?|morning|afternoon|evening|night|thirty|fifteen|forty[- ]five|o'?clock)$|^(?:at )?\d{1,2}:\d\d$/.test(q) && !/^(?:today|to|tomorrow|this|\w+day)\b/.test(q)) && !last.pending && (last.words || last.field==='add')){
      const said=q.replace(/^(?:and )?(?:(?:make|set) it (?:to )?)?/,'');
      if(last.field==='add'){const clock=valueFor('when',said,{...last,words:''});if(clock)return instead(()=>change(clock.words,last.hids),last);}
      else if(valueFor(last.field,said,last))return value(said,last);
    }
    return null;
  }
  // The last change was not right, and the words do not say how. These can be tapped.
  const DOUBTS={when:['day','time'],add:['name','day','time'],remind:['time'],skip:['day'],snooze:['day'],often:['frequency'],delete:[],done:[],plan:['day'],name:['name']};
  function doubts(last){
    if(!last.changed)return [];
    const own=last.hids?.length===1 && (last.words || last.field==='add') ? [...(last.field==='add' ? [] : ['item']),...(DOUBTS[last.field] || (ASKS[last.field] ? [last.field] : []))] : [];
    return [{label:'Undo it',say:'undo'},...own.map(what=>({label:'Wrong '+what,say:'wrong '+what}))];
  }
  return {react,carryOn,remark,askPart,doubts,itemIn};
}
