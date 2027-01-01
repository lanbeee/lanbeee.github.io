// The voice panel: what was heard, the answer, the items that are locked, and
// one row of controls. It sits at the bottom so the list stays visible and
// tappable.
import {canContinue, canListen, listen, listening, stopListening} from './listen.js';

// In the evening the day behind matters more than the weather ahead.
const starters=()=>['What’s next?',new Date(Date.now()).getHours()<17 ? 'Will it rain today?' : 'What did I miss today?','Show only overdue','Remind me to call Sam tomorrow at 4'];
const EDITS=['Move it to tomorrow','Mark it done','High priority'];
const SILENCE='I didn’t hear anything.';
// How long a changed card is kept in view while the day is planned again.
const FOLLOW_MS=6000;

const EASE='cubic-bezier(.2,.8,.2,1)';

let ui=null, talk=null, loading=null, app=null, opened=false, working=false, returnTo=null, serial=0, openings=0, shown=null, followUntil=0, revealTimer=0, glide=null, leaving=null;

const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
// Starts with the next frame, so a slow one does not swallow the beginning.
function move(node,frames,duration){
  if(still())return null;
  const motion=node.animate(frames,{duration,easing:EASE});
  motion.pause();
  void painted().then(()=>{if(motion.playState==='paused')motion.play();});
  return motion;
}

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
  const words=make('div',{class:'voice-talk'},heard,answer);
  const choices=make('div',{class:'voice-choices',role:'group','aria-label':'answers',hidden:true});
  const input=make('input',{type:'text',class:'voice-input','aria-label':'type a request',placeholder:'Type a request',autocomplete:'off',maxlength:'240',enterkeyhint:'send'});
  const form=make('form',{class:'voice-form',hidden:true,onsubmit:event=>{event.preventDefault();const text=input.value.trim();if(!text)return;ui.input.focus({preventScroll:true});input.value='';void hear(text);}},
    input,make('button',{type:'submit',class:'icon-btn voice-btn voice-send','aria-label':'send'},icon('arrow-up')));
  const micLabel=make('span',{},'Talk'), mic=make('button',{type:'button',class:'voice-mic',onclick:toggleMic},icon('microphone'),micLabel);
  const keyboard=button('keyboard','type instead',()=>typing(true),'voice-keyboard');
  const root=make('section',{id:'voice-panel',class:'voice-panel','aria-label':'voice assistant',hidden:true},
    picked,words,choices,
    make('div',{class:'voice-controls'},keyboard,form,mic,button('x','close voice',()=>closeVoice(),'voice-close')));
  root.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    event.preventDefault();event.stopPropagation();
    closeVoice();
  });
  input.addEventListener('focus',hush);
  // Scrolling or tapping the list ends the follow-up after a change.
  for(const type of ['pointerdown','wheel'])document.addEventListener(type,()=>{followUntil=0;},{capture:true,passive:true});
  document.body.append(root);
  new ResizeObserver(measure).observe(root);
  ui={root,picked,words,heard,answer,choices,form,input,mic,micLabel};
}
// Lists and toasts keep clear of the panel. While it glides they already have
// the final height, so the page is laid out once and not on every frame.
function measure(){if(!glide)document.documentElement.style.setProperty('--voice-height',(opened ? ui.root.offsetHeight : 0)+'px');}
// Draw something that changes the height. The top edge glides to its new place;
// the controls at the bottom stay where they are.
function resize(draw){
  const from=ui.root.offsetHeight;
  stopGlide();
  draw();
  const to=ui.root.offsetHeight;
  if(!opened || Math.abs(to-from)<2)return;
  measure();
  const mine=glide=move(ui.root,[{height:from+'px'},{height:to+'px'}],220);
  ui.root.classList.toggle('is-gliding',!!mine);
  if(mine)mine.onfinish=()=>{if(glide===mine){stopGlide();measure();}};
}
function stopGlide(){const was=glide;glide=null;was?.cancel();ui.root.classList.remove('is-gliding');}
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
    talk=conversation.createTalk({onLock:drawPicked});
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
  ui.mic.firstElementChild.className='ti ti-'+(on ? 'player-stop-filled' : 'microphone');
}
// The words being heard take the place of the last answer. The panel keeps its
// height, so nothing jumps while someone talks.
function hearing(on){
  if(on===ui.root.classList.contains('is-hearing'))return;
  if(on)stopGlide();
  ui.root.style.minHeight=on ? ui.root.offsetHeight+'px' : '';
  ui.root.classList.toggle('is-hearing',on);
}
function drawPicked(hids=talk?.locked() || []){
  if(!opened){markPicked();return;}
  const rows=hids.map(hid=>({hid,name:app.nameOf(hid)})).filter(row=>row.name), few=rows.slice(0,rows.length>4 ? 3 : 4);
  // Chips that stay are kept, so only a new one comes in.
  const key=({hid,name})=>hid+' '+name, had=new Map([...ui.picked.children].map(chip=>[chip.dataset.key,chip])), held=holdsFocus();
  resize(()=>{
    ui.picked.replaceChildren(...few.map(row=>had.get(key(row)) || make('button',{type:'button',class:'voice-chip','data-key':key(row),'aria-label':`${row.name}, selected. Tap to remove`,onclick:()=>pick(row.hid)},make('span',{},row.name),icon('x'))),
      ...(rows.length>few.length ? [make('span',{class:'voice-chip is-more'},`+${rows.length-few.length} more`)] : []),
      ...(rows.length>1 ? [had.get('clear') || make('button',{type:'button',class:'voice-chip is-clear','data-key':'clear',onclick:()=>{talk.setLocked([]);show({say:'Which item?',ask:true});}},'Clear')] : []));
    ui.picked.hidden=!rows.length;
  });
  keepFocus(held);
  markPicked();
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
  if(box.top<90 || box.bottom>(beside ? innerHeight : panel.top)-8)first.scrollIntoView({block:'center',behavior:still() ? 'auto' : 'smooth'});
}
function drawChoices(rows,hints=false){
  // The same buttons again stay as they are.
  const key=JSON.stringify([rows,hints]);
  if(ui.choices.dataset.key===key)return;
  ui.choices.dataset.key=key;
  ui.choices.classList.toggle('is-examples',hints);
  ui.choices.scrollLeft=ui.choices.scrollTop=0;
  ui.choices.replaceChildren(...(rows || []).slice(0,8).map(({label,say:text,main,icon:name,kind=''})=>make('button',{type:'button',class:'voice-choice '+(main ? 'is-main' : kind),onclick:()=>void hear(text,{label,tapped:true})},...(name ? [icon(name)] : []),label)));
  ui.choices.hidden=!rows?.length;
}
// The answer, and below it what can be tapped next: the answers to a question,
// Undo after a change, or a few things to say.
function show(reply){
  const held=holdsFocus(), say=reply.say || '', fresh=say!==ui.answer.textContent || ui.root.classList.contains('is-hearing');
  shown=reply;
  resize(()=>{
    hearing(false);
    ui.answer.textContent=say;
    ui.words.scrollTop=0;
    if(reply.choices?.length)drawChoices(reply.choices.map((row,i)=>({...row,main:reply.confirm && i===0})));
    else if(reply.changed && reply.canUndo)drawChoices([{label:'Undo',say:'undo',icon:'arrow-back-up',kind:'voice-undo'}]);
    // A question about one thing wants that answer, and not another change.
    else if(reply.help || reply.ask && !/^(?:What should it be called|When |How |Until when|Which (?:day|time|place|topic|priority)|What time)\b/.test(say))examples();
    else drawChoices(null);
  });
  if(fresh)move(ui.answer,[{opacity:0},{opacity:1}],200);
  keepFocus(held);
}
function examples(){
  const count=talk?.locked().length || 0;
  drawChoices((count ? EDITS : starters()).map(label=>count>1 ? label.replace(/\bit\b/,'them') : label).map(label=>({label,say:label.replace(/’/g,"'")})),true);
}

// --------------------------------------------------------------- one request

// Frames stop in a hidden tab, so never wait long for one.
const painted=()=>new Promise(done=>{requestAnimationFrame(()=>setTimeout(done,0));setTimeout(done,50);});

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
  if(reply.missed && mine===serial && opened)reply=await talk.rescue(text,reply);
  if(mine!==serial || !opened)return;
  const next=loaded && !reply.close && (spoken || tapped && voiced) && canContinue();
  working=false;
  if(!next)drawMic('idle');
  show(reply);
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
  if(reply.changed || reply.undone || covered || talk.locked().join()!==before)reveal();
  if(next)start(true);
}
// `again` is a follow-up turn: silence then simply ends the conversation.
function start(again=false){
  listen({
    hints:load().map(h=>h.name).filter(Boolean),
    onText:text=>{if(text)hearing(true);ui.heard.textContent=text;},
    onState:(on,starting)=>drawMic(on ? starting ? 'starting' : 'listening' : working ? 'working' : 'idle'),
    onHeard:(text,others)=>void hear(text,{others,spoken:true}),
    onError:(code,message,hopeless)=>{
      if(code==='aborted' || again && code==='no-speech'){unhear();return;}
      // An open question and its buttons stay.
      const silent=code==='no-speech', asked=silent && shown?.choices?.length ? shown.say : silent && talk?.locked().length ? 'What should I change?' : '';
      ui.heard.textContent='';
      show(asked ? {...shown,say:SILENCE+' '+asked.replace(SILENCE,'').trim(),changed:false,ask:true} : {say:message,ask:silent});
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
  returnTo=from || document.activeElement;
  leave();
  ui.root.hidden=false;
  document.body.classList.add('voice-open');
  ui.root.classList.toggle('no-mic',!canListen());
  ui.heard.textContent='';
  drawMic('idle');
  show({say:hids.length ? 'What should I change?' : 'Ask for one simple thing at a time.',ask:true});
  opened=true;
  drawPicked();
  measure();
  move(ui.root,[{opacity:0,translate:'0 28px'},{opacity:1,translate:'0 0'}],260);
  ui.mic.focus({preventScroll:true});
  if(!canListen())typing(true);
  else if(mic)start();
  const mine=++openings;
  void ready().then(ok=>{
    if(!ok || !opened || mine!==openings)return;
    if(hids.length)talk.setLocked(hids);
    else drawPicked();
    if(shown?.ask && !ui.heard.textContent)examples();
    reveal();
  });
}
export function closeVoice(){
  if(!opened)return;
  serial++;
  opened=working=false;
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
  const back=[returnTo,...['open-voice','bar-open-voice'].map(id=>document.getElementById(id))].find(node=>node?.isConnected && node.offsetWidth && node!==document.body);
  back?.focus({preventScroll:true});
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
// A tapped card locks or unlocks that item.
export function pick(hid){
  if(!talk){void ready().then(ok=>{if(ok && voiceOpen())pick(hid);});return;}
  const next=talk.tap(hid);
  ui.heard.textContent='';
  show({say:next.length===1 ? app.brief(next[0])+'. What should I change?' : next.length ? `${next.length} items. What should I change?` : 'Which item?',ask:true});
  reveal();
}
