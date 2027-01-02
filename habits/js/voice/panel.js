// The voice panel: what was heard, the answer, the items that are locked, and
// one row of controls. It sits at the bottom so the list stays visible and
// tappable.
//
// Old phones must draw it smoothly, so only `transform` and `opacity` ever move.
// The browser can do that by itself while the page is busy. Anything else (height,
// color, shadow) is drawn again for every frame.
import {canContinue, canListen, listen, listening, stopListening} from './listen.js';

// In the evening the day behind matters more than the weather ahead.
const starters=()=>['What’s next?',new Date(Date.now()).getHours()<17 ? 'Will it rain today?' : 'What did I miss today?','Show only overdue','Remind me to call Sam tomorrow at 4'];
const EDITS=['Move it to tomorrow','Mark it done','High priority'];
const SILENCE='I didn’t hear anything.';
// How long a changed card is kept in view while the day is planned again.
const FOLLOW_MS=6000;

const EASE='cubic-bezier(.2,.8,.2,1)';

// What the answer is, at a glance. An ordinary answer or question has no mark.
const MARKS={done:'check',undone:'arrow-back-up',unsure:'question-mark',blocked:'microphone-off',danger:'trash'};

let ui=null, talk=null, loading=null, app=null, opened=false, working=false, returnTo=null, serial=0, openings=0, shown=null, followUntil=0, revealTimer=0, glide=null, leaving=null;

const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
// It starts right away, in the same frame as the change it belongs to. The browser counts
// from the first frame it shows, so nothing of it is lost. Started a frame later, the
// list could be drawn in between, and the panel stood still for most of a second.
function move(node,frames,duration){return still() ? null : node.animate(frames,{duration,easing:EASE});}

const cue=kind=>{if(typeof tingCue==='function')tingCue(kind);};

const make=(tag,attributes={},...children)=>{
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attributes))key==='class' ? node.className=value : key.startsWith('on') ? node.addEventListener(key.slice(2),value) : value===true ? node.setAttribute(key,'') : value!=null && value!==false && node.setAttribute(key,value);
  node.append(...children);
  return node;
};
const icon=name=>make('i',{class:'ti ti-'+name,'aria-hidden':'true'});
const button=(name,label,run,extra='')=>make('button',{type:'button',class:'icon-btn voice-btn '+extra,'aria-label':label,title:label,onclick:run},icon(name));

function build(){
  const picked=make('div',{class:'voice-picked','aria-label':'selected items',role:'group',hidden:true});
  const heard=make('p',{class:'voice-heard'}), answer=make('p',{class:'voice-answer',role:'status','aria-live':'polite'});
  const mark=make('i',{class:'voice-mark ti','aria-hidden':'true',hidden:true});
  const words=make('div',{class:'voice-talk'},heard,make('div',{class:'voice-line'},mark,answer));
  const choices=make('div',{class:'voice-choices',role:'group','aria-label':'answers',hidden:true});
  const input=make('input',{type:'text',class:'voice-input','aria-label':'type a request',placeholder:'Type a request',autocomplete:'off',maxlength:'240',enterkeyhint:'send'});
  const form=make('form',{class:'voice-form',hidden:true,onsubmit:event=>{event.preventDefault();const text=input.value.trim();if(!text)return;ui.input.focus({preventScroll:true});input.value='';void hear(text);}},
    input,make('button',{type:'submit',class:'icon-btn voice-btn voice-send','aria-label':'send'},icon('arrow-up')));
  const micLabel=make('span',{},'Talk'), wave=make('span',{class:'voice-wave','aria-hidden':'true'},...Array.from({length:5},()=>make('i')));
  const mic=make('button',{type:'button',class:'voice-mic',onclick:toggleMic},make('span',{class:'voice-sign'},icon('microphone'),wave),micLabel,make('span',{class:'voice-stop','aria-hidden':'true'}));
  const keyboard=button('keyboard','type instead',()=>typing(true),'voice-keyboard');
  const back=make('div',{class:'voice-back','aria-hidden':'true'});
  const root=make('section',{id:'voice-panel',class:'voice-panel','aria-label':'voice assistant',hidden:true},
    back,make('div',{class:'voice-body'},picked,words,choices),
    make('div',{class:'voice-controls'},keyboard,form,mic,button('x','close voice',()=>closeVoice(),'voice-close')));
  root.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();event.stopPropagation();
    closeVoice();
  });
  input.addEventListener('focus',hush);
  // Somebody who types on a page is done talking, and the keyboard needs the room.
  document.addEventListener('focusin',({target})=>{
    if(opened && !working && !root.contains(target) && target.matches('input:not([type=checkbox],[type=radio],[type=range],[type=button]),textarea,select,[contenteditable="true"]'))closeVoice({refocus:false});
  });
  // Nobody is listened to behind another app or a locked screen.
  document.addEventListener('visibilitychange',()=>{if(document.hidden)hush();});
  // Scrolling or tapping the list ends the follow-up after a change.
  for(const type of ['pointerdown','wheel'])document.addEventListener(type,()=>{followUntil=0;},{capture:true,passive:true});
  document.body.append(root);
  new ResizeObserver(measure).observe(root);
  ui={root,back,picked,words,heard,mark,answer,choices,form,input,mic,micLabel,wave};
}
// Lists and toasts keep clear of the panel. Only what needs the height is told (see
// `@property` in voice.css): said to the whole page, every card on it is styled again,
// and that held up an old phone for 150 ms each time.
let room='';
function measure(){
  const now=(opened ? ui.root.offsetHeight : 0)+'px';
  if(now===room)return;
  room=now;
  for(const node of document.querySelectorAll('html,body,.pane-list,#toast,#action-toast'))node.style.setProperty('--voice-height',now);
}
// Draw something that changes the height. The panel has its new size at once. What
// is seen of it glides there: the back is stretched and the rows come along with its
// top edge, from behind the controls, which stay in place. The words start where they
// were, also when a row appears above them.
function resize(draw){
  if(!opened){draw();return;}
  // In the middle of the last glide, go on from there.
  const from=ui.back.getBoundingClientRect().height, was=ui.words.getBoundingClientRect().top;
  stopGlide();
  draw();
  const to=ui.root.offsetHeight, grows=Math.abs(to-from)>=2;
  measure();
  // Stretched further than this, the corners look wrong. Then it starts closer.
  const scale=grows ? Math.min(1.45,from/to) : 1, by=to-to*scale, words=was-ui.words.getBoundingClientRect().top+(grows ? from-to*scale : 0);
  const glides=[[ui.back,`scaleY(${scale})`,grows],[ui.picked,`translateY(${by}px)`,grows],[ui.words,`translateY(${words}px)`,Math.abs(words)>=2],[ui.choices,`translateY(${by}px)`,grows]];
  const mine=glide=glides.filter(([node,,moves])=>moves && !node.hidden).map(([node,transform])=>move(node,[{transform},{transform:'none'}],240)).filter(Boolean);
  ui.root.classList.toggle('is-gliding',mine.length>0);
  if(mine.length)mine[0].onfinish=()=>{if(glide===mine)stopGlide();};
}
function stopGlide(){const was=glide;glide=null;was?.forEach(motion=>motion.cancel());ui.root.classList.remove('is-gliding');}
const settled=async()=>{try{await glide?.[0]?.finished;}catch{/* Another glide took over. */}};
// A tapped button can be gone once the answer is there. Keyboards and screen
// readers then go on from the microphone.
const holdsFocus=()=>ui.root.contains(document.activeElement);
function keepFocus(held){if(held && opened && !holdsFocus())(ui.mic.offsetWidth ? ui.mic : ui.input).focus({preventScroll:true});}

// The conversation needs the larger assistant files. Fetch them while the
// person is already talking.
async function ready(){
  loading ||= (async()=>{
    const [conversation,page]=await Promise.all([import('./talk.js'),import('./app.js'),window.tingsLoadAssistant()]);
    app=page;
    app.warmEngine();
    talk=conversation.createTalk({onLock:pickedSoon});
  })();
  try{await loading;return true;}
  catch(error){console.warn('[tings voice]',error);loading=null;return false;}
}

// ------------------------------------------------------------------- drawing

function drawMic(state){
  ui.root.dataset.state=state;
  const on=state==='listening' || state==='starting', label={starting:'Starting…',listening:'Listening…',working:'One moment…'}[state] || 'Talk';
  ui.micLabel.textContent=label;
  ui.mic.setAttribute('aria-label',on ? label+' Tap to stop' : label);
  level(0);
}
// The bars grow with the voice, so it is seen that the microphone hears something.
// A browser does not say how loud it is. There they jump when words arrive.
let calm=0;
function level(now){
  clearTimeout(calm);
  ui.wave.style.transform=now>.04 ? `scaleY(${(.55+now*.75).toFixed(2)})` : '';
}
function jump(){level(.8);calm=setTimeout(()=>level(0),260);}
// The words being heard take the place of the last answer. The panel keeps its
// height, so nothing jumps while someone talks.
function hearing(on){
  if(on===ui.root.classList.contains('is-hearing'))return;
  if(on)stopGlide();
  ui.root.style.minHeight=on ? ui.root.offsetHeight+'px' : '';
  ui.root.classList.toggle('is-hearing',on);
}
// The locked items. An answer often changes them too. Then both are drawn together, so
// the panel moves once.
let due=false;
function pickedSoon(){
  due=true;
  queueMicrotask(()=>{if(due && !working)drawPicked();});
}
function drawPicked(){
  if(!opened){markPicked();return;}
  const held=holdsFocus();
  resize(fillPicked);
  keepFocus(held);
  markPicked();
}
function fillPicked(){
  due=false;
  const rows=(talk?.locked() || []).map(hid=>({hid,name:app.nameOf(hid)})).filter(row=>row.name), few=rows.slice(0,rows.length>4 ? 3 : 4);
  // The same items stay as they are. Put back in, they would fade in again.
  const key=({hid,name})=>hid+' '+name, all=JSON.stringify(rows.map(key));
  if(ui.picked.dataset.key===all)return;
  ui.picked.dataset.key=all;
  const had=new Map([...ui.picked.children].map(chip=>[chip.dataset.key,chip])), next=[...few.map(row=>had.get(key(row)) || make('button',{type:'button',class:'voice-chip','data-key':key(row),'aria-label':`${row.name}, selected. Tap to remove`,onclick:()=>pick(row.hid)},make('span',{},row.name),icon('x'))),
    ...(rows.length>few.length ? [make('span',{class:'voice-chip is-more'},`+${rows.length-few.length} more`)] : []),
    ...(rows.length>1 ? [had.get('clear') || make('button',{type:'button',class:'voice-chip is-clear','data-key':'clear',onclick:()=>{talk.setLocked([]);show({say:'Which item?',ask:true});}},'Clear')] : [])];
  // Chips that stay are not taken out, so only a new one comes in.
  for(const chip of [...ui.picked.children])if(!next.includes(chip))chip.remove();
  next.forEach((chip,i)=>{if(ui.picked.children[i]!==chip)ui.picked.insertBefore(chip,ui.picked.children[i] || null);});
  ui.picked.hidden=!rows.length;
}
// Mark the locked items on the home list, also after it is drawn again.
export function markPicked(){
  const list=document.getElementById('list'), chosen=new Set(opened ? talk?.locked() || [] : []);
  for(const row of list?.querySelectorAll('.swipe-row[data-hid]') || [])row.classList.toggle('is-voice-picked',chosen.has(row.dataset.hid));
  // Drawing the list ends by putting its old scroll position back.
  if(Date.now()<followUntil){clearTimeout(revealTimer);revealTimer=setTimeout(reveal,60);}
}
// Bring the first locked card into the part of the list that is free.
function reveal(){
  const first=document.querySelector('#list .is-voice-picked');
  if(!first || document.querySelector('.sheet-wrap.open'))return;
  measure();
  const box=first.getBoundingClientRect(), panel=ui.root.getBoundingClientRect(), beside=panel.left>box.left+box.width/3;
  if(box.top>=90 && box.bottom<=(beside ? innerHeight : panel.top)-8)return;
  // Gliding past a long list means drawing all of it. Start close by instead.
  const list=document.querySelector('.pane-list'), own=list.scrollHeight>list.clientHeight+1 && /auto|scroll/.test(getComputedStyle(list).overflowY), view=own ? list : document.scrollingElement;
  const far=box.top-innerHeight/2;
  if(!still() && Math.abs(far)>innerHeight*1.5)view.scrollTo({top:view.scrollTop+far-Math.sign(far)*innerHeight*.6,behavior:'instant'});
  first.scrollIntoView({block:'center',behavior:still() ? 'auto' : 'smooth'});
}
function drawChoices(rows,hints=false){
  // The same buttons again stay as they are.
  const key=JSON.stringify([rows,hints]);
  if(ui.choices.dataset.key===key)return;
  ui.choices.dataset.key=key;
  ui.choices.classList.toggle('is-examples',hints);
  ui.choices.scrollLeft=ui.choices.scrollTop=0;
  ui.choices.replaceChildren(...(rows || []).slice(0,8).map(({label,say:text,main,icon:name,kind=''})=>make('button',{type:'button',class:'voice-choice '+(main ? 'is-main '+kind : kind),onclick:()=>void hear(text,{label,tapped:true})},...(name ? [icon(name)] : []),label)));
  ui.choices.hidden=!rows?.length;
}
const deletes=reply=>Boolean(reply.confirm && /^(?:Delete|Cancel it)$/.test(reply.choices?.[0]?.label));
const markOf=reply=>reply.mark || (reply.undone ? 'undone' : reply.changed ? 'done' : deletes(reply) ? 'danger' : reply.missed ? 'unsure' : '');
// The answer, and below it what can be tapped next: the answers to a question,
// Undo after a change, or a few things to say.
function show(reply){
  const held=holdsFocus(), say=reply.say || '', mark=markOf(reply), fresh=say!==ui.answer.textContent || ui.root.classList.contains('is-hearing');
  shown=reply;
  resize(()=>{
    hearing(false);
    fillPicked();
    ui.answer.textContent=say;
    ui.mark.hidden=!mark;
    ui.mark.className=`voice-mark ti ti-${MARKS[mark] || ''} is-${mark}`;
    ui.words.scrollTop=0;
    if(reply.choices?.length)drawChoices(reply.choices.map((row,i)=>({...row,main:reply.confirm && i===0,...(i===0 && deletes(reply) ? {kind:'is-danger'} : {})})));
    else if(reply.changed && reply.canUndo)drawChoices([{label:'Undo',say:'undo',icon:'arrow-back-up',kind:'voice-undo'}]);
    // A question about one thing wants that answer, and not another change.
    else if(reply.help || reply.ask && !/^(?:What should it be called|When |How |Until when|Which (?:day|time|place|topic|priority)|What time)\b/.test(say))examples();
    else drawChoices(null);
  });
  markPicked();
  if(fresh){
    move(ui.answer,[{opacity:0},{opacity:1}],200);
    if(mark)move(ui.mark,[{opacity:0,transform:'scale(.4)'},{opacity:1,transform:'scale(1.15)',offset:.6},{opacity:1,transform:'none'}],320);
  }
  keepFocus(held);
}
function examples(){
  const count=talk?.locked().length || 0;
  drawChoices((count ? EDITS : starters()).map(label=>count>1 ? label.replace(/\bit\b/,'them') : label).map(label=>({label,say:label.replace(/’/g,"'")})),true);
}

// --------------------------------------------------------------- one request

// Frames stop in a hidden tab, so never wait long for one. Everyone who waits for
// the same frame goes on together.
let frame=null;
const painted=()=>frame ||= new Promise(done=>{requestAnimationFrame(()=>setTimeout(done,0));setTimeout(done,50);}).then(()=>{frame=null;});

// A spoken conversation goes on after a button was tapped. `voiced` is false from
// the moment somebody types.
let voiced=false;
async function hear(text,{others=[],spoken=false,tapped=false,label=text}={}){
  if(!tapped)voiced=spoken;
  const mine=++serial, before=talk?.locked().join() || '', held=holdsFocus(), covered=!!document.querySelector('.sheet-wrap.open');
  stopListening(true);
  // Show at once that it was heard, before the work starts.
  hearing(true);
  ui.heard.textContent=label;
  working=true;drawMic('working');
  keepFocus(held);
  await painted();
  const loaded=await ready();
  let reply=loaded ? await talk.hear(text) : {say:'Voice could not be loaded. Check your connection and try again.'};
  // The recognizer's second guess may be the one that makes sense.
  for(const other of reply.missed ? others : []){
    if(mine!==serial || !opened)return;
    const next=await talk.hear(other);
    if(next.missed)continue;
    reply=next;ui.heard.textContent=other;
    break;
  }
  const unsure=reply.missed;
  if(unsure && mine===serial && opened)reply=await talk.rescue(text,reply);
  if(mine!==serial || !opened)return;
  // The closest things to tap are still a guess.
  if(unsure && reply.choices?.length && !reply.changed)reply={...reply,missed:true};
  const next=loaded && !reply.close && (spoken || tapped && voiced) && canContinue() && !document.hidden;
  working=false;
  if(!next)drawMic('idle');
  show(reply);
  // Someone who types is looking at it.
  if(reply.changed || reply.undone)cue('done');
  else if(voiced && (reply.missed || !loaded))cue('trouble');
  else if(voiced && reply.close)cue('off');
  if(!loaded)return;
  // The list or a page is the answer, so the phone's keyboard may not cover it.
  if(reply.screen && document.activeElement===ui.input && matchMedia('(pointer: coarse)').matches)ui.input.blur();
  if(reply.close){
    closeVoice();
    if(reply.say!=='Okay.')showToast(reply.say);
    return;
  }
  // A change moves the card, and planning the day again can move it once more.
  if(reply.changed || reply.undone)followUntil=Date.now()+FOLLOW_MS;
  // Also when a page was closed and the list is back.
  // First the panel, then the list: an old phone cannot move both at once.
  if(reply.changed || reply.undone || covered || talk.locked().join()!==before)void settled().then(()=>{if(opened && mine===serial)reveal();});
  if(next)start(true);
}
// `again` is a follow-up turn: silence then simply ends the conversation.
function start(again=false){
  let live=false;
  listen({
    hints:load().map(h=>h.name).filter(Boolean),
    onText:text=>{
      if(text)hearing(true);
      if(!ui.heard.textContent.startsWith(text))jump();
      ui.heard.textContent=text;
    },
    onLevel:level,
    // The cue means "speak now", so it waits until the microphone is really on.
    onState:(on,starting)=>{
      drawMic(on ? starting ? 'starting' : 'listening' : working ? 'working' : 'idle');
      if(on && !starting && !live){live=true;cue(again ? 'again' : 'listen');}
    },
    onHeard:(text,others)=>{cue('heard');void hear(text,{others,spoken:true});},
    onError:(code,message,hopeless)=>{
      if(code!=='aborted')cue(code==='no-speech' ? 'off' : 'trouble');
      if(code==='aborted' || again && code==='no-speech'){unhear();return;}
      // An open question and its buttons stay.
      const silent=code==='no-speech', asked=silent && shown?.choices?.length ? shown.say : silent && talk?.locked().length ? 'What should I change?' : '';
      ui.heard.textContent='';
      show(asked ? {...shown,say:SILENCE+' '+asked.replace(SILENCE,'').trim(),changed:false,ask:true} : {say:message,ask:silent,mark:silent ? '' : 'blocked'});
      if(hopeless)typing(true);
    },
  });
}
function toggleMic(){
  if(working)return;
  if(listening()){stopListening();return;}
  typing(false);
  start();
}
// Stop listening and drop the half-heard sentence.
function hush(){
  if(!listening())return;
  stopListening(true);
  unhear();
}
function unhear(){
  if(!ui.root.classList.contains('is-hearing'))return;
  ui.heard.textContent='';
  hearing(false);
}
function typing(on){
  if(on===ui.form.hidden)for(const node of [ui.mic,ui.form])move(node,[{opacity:0},{opacity:1}],200);
  ui.form.hidden=!on;
  ui.root.classList.toggle('is-typing',on);
  document.body.classList.toggle('voice-typing',on);
  if(on){hush();ui.input.focus({preventScroll:true});}
  else ui.input.blur();
  if(typeof updateKeyboardLift==='function')requestAnimationFrame(updateKeyboardLift);
}

// ----------------------------------------------------------- opening, tapping

export function openVoice({hids=[],mic=true,from}={}){
  if(!ui)build();
  // The button in the app bar stays in reach. It then works like Talk.
  if(opened && !hids.length){toggleMic();return;}
  returnTo=from || document.activeElement;
  leave();
  if(typeof detailVoiceCancel==='function')detailVoiceCancel();
  ui.root.hidden=false;
  document.body.classList.add('voice-open');
  ui.root.classList.toggle('no-mic',!canListen());
  ui.heard.textContent='';
  drawMic('idle');
  show({say:hids.length ? 'What should I change?' : 'Ask for one simple thing at a time.',ask:true});
  opened=true;
  ui.root.dataset.backSequence=nextBackSequence();
  syncBrowserBack();
  measure();
  markPicked();
  move(ui.root,[{opacity:0,translate:'0 28px'},{opacity:1,translate:'0 0'}],260);
  ui.mic.focus({preventScroll:true});
  if(!canListen())typing(true);
  else if(mic)start();
  const mine=++openings;
  // Reading the larger files holds up a slow phone, so let the panel arrive first.
  void new Promise(done=>setTimeout(done,still() ? 0 : 300)).then(ready).then(ok=>{
    if(!ok || !opened || mine!==openings)return;
    void app.warmReaders();
    if(hids.length)talk.setLocked(hids);
    else drawPicked();
    if(shown?.ask && !ui.heard.textContent)examples();
    reveal();
  });
}
export function closeVoice({refocus=true}={}){
  if(!opened)return;
  serial++;
  opened=working=false;
  syncBrowserBack();
  stopListening(true);
  followUntil=0;
  stopGlide();
  ui.input.blur();
  document.body.classList.remove('voice-open','voice-typing');
  measure();
  talk?.forget();
  app?.stopEngine();
  markPicked();
  // The button that opened it may be gone, such as the one in the selection bar.
  const back=refocus && [returnTo,...['open-voice','bar-open-voice'].map(id=>document.getElementById(id))].find(node=>node?.isConnected && node.offsetWidth && node!==document.body);
  if(back)back.focus({preventScroll:true});
  // It is closed from here on. What is left on the screen only fades away.
  ui.root.inert=true;
  const mine=leaving=move(ui.root,[{opacity:1,translate:'0 0'},{opacity:0,translate:'0 28px'}],180);
  if(mine)mine.onfinish=()=>{if(leaving===mine)leave();};
  else leave();
}
// Put the closed panel away, ready to be opened again.
function leave(){
  const was=leaving;
  leaving=null;
  was?.cancel();
  ui.root.inert=false;
  ui.root.hidden=true;
  typing(false);
  unhear();
  ui.input.value='';
}
export const voiceOpen=()=>opened;
// One assistant on one page. What the assistant opens is part of the conversation, so
// the panel stays. Whoever opens a page by hand has moved on, and the panel would only
// lie on it: on an item it stood next to that page's own “Ask assistant”.
const byHand=()=>{
  if(tapReplaying)return true;
  const event=window.event;
  // The assistant presses buttons too, and those are not trusted.
  return Boolean(event?.isTrusted && /^(?:click|pointerup|touchend|keydown)$/.test(event.type) && !ui.root.contains(event.target));
};
export function pageOpens(){if(opened && (!working || byHand()))closeVoice({refocus:false});}
// The page it talked about was closed by hand, so its “Back” and “Next day” are old.
export function pageCloses(){
  if(!opened || working || !shown?.quiet || ui.root.classList.contains('is-hearing'))return;
  show({say:talk.locked().length ? 'What should I change?' : 'What else?',ask:true});
}
// A tapped card locks or unlocks that item.
export function pick(hid){
  if(!talk){void ready().then(ok=>{if(ok && voiceOpen())pick(hid);});return;}
  const next=talk.tap(hid);
  ui.heard.textContent='';
  show({say:next.length===1 ? app.brief(next[0])+'. What should I change?' : next.length ? `${next.length} items. What should I change?` : 'Which item?',ask:true});
  reveal();
}
