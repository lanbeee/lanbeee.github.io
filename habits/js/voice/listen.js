// Hearing one sentence. The phone apps use the system's
// own recognizer (TingsNative.speech); browsers use the Web Speech API, the same
// way the Summary tab does (js/detail-view-voice.js).
//
// Whether a browser really lets the page listen is only known by trying, so a
// refusal is reported and the panel offers typing instead.

const native=()=>window.TingsNative?.isNative && typeof window.TingsNative.speech?.start==='function' ? window.TingsNative.speech : null;
const Recognizer=()=>window.SpeechRecognition || window.webkitSpeechRecognition || null;
export const canListen=()=>Boolean(native() || Recognizer());
const appleWeb=()=>!native() && (/iP(?:hone|ad|od)/.test(navigator.userAgent) || navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
// Safari on iPhone only starts listening from a tap, so it cannot carry on alone.
// With a screen reader on, the microphone would hear it reading the answer.
let screenReader=false;
export const canContinue=()=>!appleWeb() && !screenReader;

const MESSAGES={
  'not-allowed':'I can’t use the microphone. Allow it for Tings, or type here.',
  'service-not-allowed':'This browser doesn’t let Tings listen. Type here, or use the microphone on your keyboard.',
  'audio-capture':'I found no microphone. You can type here.',
  network:'Listening needs the internet in this browser. You can type here.',
  'no-speech':'I didn’t hear anything. Tap Talk and speak.',
  failed:'I couldn’t listen just now. Tap Talk to try again, or type.',
  silent:'This browser doesn’t let Tings listen here. Type here, or use the microphone on your keyboard.',
};
// Codes that will not get better by trying again.
const HOPELESS=new Set(['not-allowed','service-not-allowed','audio-capture','silent','unavailable']);
const language=()=>/^en\b/i.test(navigator.language || '') ? navigator.language : 'en-US';

let turn=null, bound=false;
function finish(error){
  const now=turn;
  if(!now)return;
  turn=null;
  clearTimeout(now.timer);
  if(now.recognition){for(const name of ['onstart','onresult','onerror','onend'])now.recognition[name]=null;}
  now.onState(false);
  if(now.dropped)return;
  // Half a sentence that broke off is not a request.
  if(now.text && (!error || error.code==='no-speech'))now.onHeard(now.text,now.others);
  else now.onError(error?.code || 'no-speech',error?.message || MESSAGES[error?.code] || MESSAGES['no-speech'],HOPELESS.has(error?.code));
}
function bindNative(speech){
  if(bound)return;
  bound=true;
  void speech.onResult?.(payload=>{
    if(!turn?.native)return;
    const text=String(payload?.text || '').trim();
    if(!text)return;
    turn.text=text;turn.others=(payload.alternatives || []).filter(row=>row && row!==text);
    turn.onText(text);
    // Android and iOS both send one last result and then go idle.
    if(payload.isFinal)finish();
  });
  void speech.onState?.(payload=>{
    if(!turn?.native)return;
    if(payload?.listening){turn.started=true;turn.onState(true);}
    else if(turn.started){const mine=turn;setTimeout(()=>turn===mine && finish(),60);}
  });
  void speech.onLevel?.(payload=>{if(turn?.native && turn.started)turn.onLevel(Math.min(1,Math.max(0,Number(payload?.level) || 0)));});
  void speech.onError?.(payload=>{
    if(!turn?.native)return;
    finish({code:payload?.permissionDenied ? 'not-allowed' : payload?.code || 'failed',message:MESSAGES[payload?.code] || payload?.message});
  });
}

// Hear one sentence. `hints` are names worth recognizing, for the phone apps.
// `onLevel` is how loud it is, 0 to 1, about ten times a second. Only the apps know.
export function listen({hints=[],onText,onState,onHeard,onError,onLevel=()=>{}}){
  stopListening(true);
  if(typeof detailVoiceCancel==='function')detailVoiceCancel();
  const mine=turn={text:'',others:[],native:false,started:false,dropped:false,timer:0,recognition:null,onText,onState,onHeard,onError,onLevel};
  onState(true,true);
  const speech=native();
  if(speech){
    mine.native=true;
    bindNative(speech);
    speech.start({locale:language(),hints:hints.slice(0,100),pause:1.5}).then(out=>{
      if(turn!==mine)return;
      if(out?.started===false)finish({code:out.permissionDenied ? 'not-allowed' : out.unavailable ? 'unavailable' : 'failed',message:out.reason});
      else{mine.started=true;screenReader=Boolean(out?.screenReader);onState(true);}
    },error=>turn===mine && finish({code:'failed',message:error?.message}));
    return true;
  }
  const Ctor=Recognizer();
  if(!Ctor){finish({code:'silent'});return false;}
  const recognition=mine.recognition=new Ctor();
  recognition.lang=language();
  recognition.interimResults=true;
  recognition.continuous=false;
  recognition.maxAlternatives=3;
  recognition.onstart=()=>{if(turn!==mine)return;mine.started=true;clearTimeout(mine.timer);onState(true);};
  recognition.onresult=event=>{
    if(turn!==mine)return;
    const rows=[...event.results], at=i=>rows.map(row=>(row[i] || row[0]).transcript).join(' ').replace(/\s+/g,' ').trim();
    mine.text=at(0);
    mine.others=rows.length && rows.every(row=>row.isFinal) ? [at(1),at(2)].filter((row,i,all)=>row && row!==mine.text && all.indexOf(row)===i) : [];
    if(mine.text)onText(mine.text);
  };
  recognition.onerror=event=>turn===mine && finish({code:event.error});
  recognition.onend=()=>turn===mine && finish();
  try{recognition.start();}
  catch(error){finish({code:error?.name==='NotAllowedError' ? 'not-allowed' : 'silent'});return false;}
  // Some browsers accept the call and then never report anything. While the
  // permission question is open there is no report either, so allow for reading it.
  mine.timer=setTimeout(()=>turn===mine && !mine.started && (()=>{try{recognition.abort();}catch{/* never started */}if(turn===mine)finish({code:'silent'});})(),appleWeb() ? 6000 : 20000);
  return true;
}
export const listening=()=>Boolean(turn);
// `drop` forgets what was heard. Otherwise the words so far are used.
export function stopListening(drop=false){
  const mine=turn;
  if(!mine)return;
  mine.dropped=drop;
  const speech=mine.native && native();
  if(drop){
    if(speech)void speech.cancel?.();
    else try{mine.recognition?.abort();}catch{/* already ended */}
    finish();
    return;
  }
  if(speech)void speech.stop?.();
  else try{mine.recognition?.stop();}catch{/* already ended */}
  clearTimeout(mine.timer);
  mine.timer=setTimeout(()=>turn===mine && finish(),1400);
}
