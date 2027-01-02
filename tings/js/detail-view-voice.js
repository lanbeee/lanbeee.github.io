// Cross-platform voice typing controller for the detail-page assistant composer.
// Uses native speech recognition on Android and iOS (TingsNative.speech), and
// Web Speech API (SpeechRecognition / webkitSpeechRecognition) in browsers.
// Prompts for microphone/speech access only when the user taps the mic button.
const detailVoice = {
  listening: false,
  starting: false,
  stopping: false,
  writing: false,
  prefix: '',
  spoken: '',
  sessionId: 0,
  recognition: null,
  stopTimer: 0,
  nativeChecked: false,
  nativeAvailable: true,
  nativeBound: false,
};

function detailVoiceNative(){
  const native = typeof window !== 'undefined' ? window.TingsNative : null;
  if(!native || !native.isNative || !native.speech || typeof native.speech.start !== 'function')return null;
  return native.speech;
}

function detailVoiceWebCtor(){
  if(typeof window === 'undefined')return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function detailVoiceCheckNativeAvailability(){
  const native = detailVoiceNative();
  if(!native || detailVoice.nativeChecked)return;
  detailVoice.nativeChecked = true;
  if(typeof native.available !== 'function')return;
  Promise.resolve(native.available()).then(result=>{
    const ok = result ? result.available !== false : true;
    if(detailVoice.nativeAvailable !== ok){
      detailVoice.nativeAvailable = ok;
      if(typeof syncDetailSummaryDock === 'function')syncDetailSummaryDock();
    }
  }).catch(()=>{});
}

function detailVoiceSupported(){
  const native = detailVoiceNative();
  if(native){
    detailVoiceCheckNativeAvailability();
    return detailVoice.nativeAvailable;
  }
  return Boolean(detailVoiceWebCtor());
}

function detailVoiceActive(){
  return Boolean(detailVoice.listening || detailVoice.starting);
}

function detailVoiceJoin(prefix,spoken){
  const clean = String(spoken || '').trim();
  const base = String(prefix || '');
  if(!clean)return base;
  if(!base)return clean;
  return /\s$/.test(base) ? `${base}${clean}` : `${base} ${clean}`;
}

function detailVoiceClearStopTimer(){
  if(detailVoice.stopTimer){
    clearTimeout(detailVoice.stopTimer);
    detailVoice.stopTimer = 0;
  }
}

// The microphone is on. Apps report it twice, and the cue is given once.
function detailVoiceLive(){
  const was = detailVoice.listening;
  detailVoice.starting = false;
  detailVoice.listening = true;
  detailVoiceSyncUi();
  if(!was && typeof tingCue === 'function')tingCue('listen');
}

function detailVoiceNotify(message,durationMs){
  const text = String(message || '').trim();
  if(text && typeof showToast === 'function')showToast(text,durationMs);
}

function detailVoiceSyncUi(){
  if(typeof syncDetailSummaryVoiceUi === 'function')syncDetailSummaryVoiceUi();
  else if(typeof syncDetailSummaryDock === 'function')syncDetailSummaryDock();
}

function detailVoiceApplyTranscript(text,isFinal){
  const input = $('detail-ask-input');
  if(!input || input.disabled)return;
  const clean = String(text || '').trim();
  if(!clean)return;
  detailVoice.spoken = clean;
  let next = detailVoiceJoin(detailVoice.prefix,clean);
  if(input.maxLength > 0 && next.length > input.maxLength)next = next.slice(0,input.maxLength);
  detailVoice.writing = true;
  try{
    input.value = next;
    if(isFinal && typeof detailSummaryAbsorbTag === 'function')detailSummaryAbsorbTag();
    if(typeof detailSummaryResizeComposer === 'function')detailSummaryResizeComposer();
    input.scrollTop = input.scrollHeight;
    if(typeof syncDetailSummaryInputChrome === 'function')syncDetailSummaryInputChrome();
    if(typeof detailSummaryScheduleGuides === 'function')detailSummaryScheduleGuides();
  }finally{
    detailVoice.writing = false;
  }
}

function detailVoiceFinishSession(sid){
  if(sid !== detailVoice.sessionId)return;
  detailVoiceClearStopTimer();
  detailVoice.recognition = null;
  detailVoice.starting = false;
  detailVoice.listening = false;
  detailVoice.stopping = false;
  if(detailVoice.spoken && typeof detailSummaryAbsorbTag === 'function'){
    detailVoice.writing = true;
    try{
      detailSummaryAbsorbTag();
      if(typeof detailSummaryResizeComposer === 'function')detailSummaryResizeComposer();
    }finally{
      detailVoice.writing = false;
    }
  }
  detailVoiceSyncUi();
}

function detailVoiceBindNative(native){
  if(detailVoice.nativeBound)return;
  detailVoice.nativeBound = true;
  if(typeof native.onResult === 'function'){
    Promise.resolve(native.onResult(payload=>{
      if(!detailVoiceActive())return;
      const text = String(payload?.text || '').trim();
      if(!text)return;
      detailVoiceApplyTranscript(text,Boolean(payload?.isFinal));
    })).catch(()=>{});
  }
  if(typeof native.onState === 'function'){
    Promise.resolve(native.onState(payload=>{
      const active = Boolean(payload?.listening);
      if(active){
        if(!detailVoiceActive())return;
        detailVoiceLive();
      }else if(detailVoiceActive()){
        detailVoiceFinishSession(detailVoice.sessionId);
      }
    })).catch(()=>{});
  }
  if(typeof native.onError === 'function'){
    Promise.resolve(native.onError(payload=>{
      if(!detailVoiceActive())return;
      const hadSpoken = Boolean(detailVoice.spoken);
      detailVoiceFinishSession(detailVoice.sessionId);
      if(payload?.code === 'aborted')return;
      if(payload?.code === 'no-speech' && hadSpoken)return;
      detailVoiceNotify(payload?.message || 'Voice typing stopped unexpectedly.',payload?.permissionDenied ? 4200 : undefined);
    })).catch(()=>{});
  }
}

function detailVoiceWebErrorMessage(code,hadSpoken){
  switch(String(code || '')){
    case 'aborted':
      return '';
    case 'no-speech':
      return hadSpoken ? '' : "Didn't catch that. Tap the mic to try again.";
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Allow microphone access to use voice typing.';
    case 'audio-capture':
      return 'No microphone was found.';
    case 'network':
      return 'Voice typing needs an internet connection in this browser.';
    default:
      return "Voice typing couldn't start right now.";
  }
}

async function detailVoiceStart(){
  const ask = $('detail-ask');
  const input = $('detail-ask-input');
  if(!ask || ask.hidden || !input || input.disabled)return false;
  if(typeof detailSummaryCanSend === 'function' && !detailSummaryCanSend())return false;
  if(!detailVoiceSupported())return false;
  // One assistant at a time. The voice panel stops this one in the same way.
  window.tingsVoice?.close();

  detailVoiceClearStopTimer();
  const sid = ++detailVoice.sessionId;
  detailVoice.prefix = String(input.value || '');
  detailVoice.spoken = '';
  detailVoice.starting = true;
  detailVoice.listening = false;
  detailVoice.stopping = false;
  detailVoiceSyncUi();

  const native = detailVoiceNative();
  if(native){
    detailVoiceBindNative(native);
    try{
      const result = await native.start({locale:navigator.language || ''});
      if(sid !== detailVoice.sessionId)return false;
      if(!result || result.started === false){
        detailVoice.starting = false;
        detailVoice.listening = false;
        if(result?.unavailable){
          detailVoice.nativeAvailable = false;
          if(typeof syncDetailSummaryDock === 'function')syncDetailSummaryDock();
        }else{
          detailVoiceSyncUi();
        }
        detailVoiceNotify(result?.reason || "Voice typing couldn't start right now.",result?.permissionDenied ? 4200 : undefined);
        return false;
      }
      detailVoiceLive();
      return true;
    }catch(error){
      if(sid !== detailVoice.sessionId)return false;
      detailVoice.starting = false;
      detailVoice.listening = false;
      detailVoiceSyncUi();
      detailVoiceNotify(error?.message || "Voice typing couldn't start right now.");
      return false;
    }
  }

  const Ctor = detailVoiceWebCtor();
  if(!Ctor){
    detailVoice.starting = false;
    detailVoiceSyncUi();
    return false;
  }
  try{
    const recognition = new Ctor();
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    if(navigator.language)recognition.lang = navigator.language;
    detailVoice.recognition = recognition;

    recognition.onstart = ()=>{
      if(sid !== detailVoice.sessionId)return;
      detailVoiceLive();
    };
    recognition.onresult = event=>{
      if(sid !== detailVoice.sessionId || !event?.results)return;
      let finalPart = '';
      let interimPart = '';
      let allFinal = true;
      for(let i = 0; i < event.results.length; i++){
        const entry = event.results[i];
        const transcript = String(entry?.[0]?.transcript || '');
        if(entry?.isFinal)finalPart += transcript;
        else{
          interimPart += transcript;
          allFinal = false;
        }
      }
      const combined = (finalPart + interimPart).trim();
      if(combined)detailVoiceApplyTranscript(combined,allFinal);
    };
    recognition.onerror = event=>{
      if(sid !== detailVoice.sessionId)return;
      const msg = detailVoiceWebErrorMessage(event?.error,Boolean(detailVoice.spoken));
      detailVoiceFinishSession(sid);
      if(msg)detailVoiceNotify(msg,event?.error === 'not-allowed' || event?.error === 'service-not-allowed' ? 4200 : undefined);
    };
    recognition.onend = ()=>{
      detailVoiceFinishSession(sid);
    };
    recognition.start();
    return true;
  }catch(_error){
    if(sid !== detailVoice.sessionId)return false;
    detailVoice.recognition = null;
    detailVoice.starting = false;
    detailVoice.listening = false;
    detailVoiceSyncUi();
    detailVoiceNotify("Voice typing couldn't start right now.");
    return false;
  }
}

function detailVoiceStop(opts = {}){
  if(!detailVoiceActive())return;
  const discardLate = Boolean(opts && opts.discardLate);
  detailVoiceClearStopTimer();
  const native = detailVoiceNative();
  if(discardLate || detailVoice.stopping){
    detailVoice.sessionId++;
    detailVoice.starting = false;
    detailVoice.listening = false;
    detailVoice.stopping = false;
    const rec = detailVoice.recognition;
    detailVoice.recognition = null;
    if(rec){
      try{ rec.abort(); }catch(_){}
    }
    if(native){
      Promise.resolve(native.cancel()).catch(()=>{});
    }
    detailVoiceSyncUi();
    return;
  }
  detailVoice.stopping = true;
  if(native){
    const sid = detailVoice.sessionId;
    detailVoice.starting = false;
    Promise.resolve(native.stop()).catch(()=>{
      detailVoiceFinishSession(sid);
    });
    detailVoice.stopTimer = setTimeout(()=>detailVoiceFinishSession(sid),1600);
    return;
  }
  const rec = detailVoice.recognition;
  const sid = detailVoice.sessionId;
  if(rec){
    try{ rec.stop(); }catch(_){ detailVoiceFinishSession(sid); return; }
    detailVoice.stopTimer = setTimeout(()=>detailVoiceFinishSession(sid),1200);
  }else{
    detailVoiceFinishSession(sid);
  }
}

function detailVoiceCancel(){
  if(!detailVoiceActive())return;
  detailVoiceStop({discardLate:true});
}

function detailVoiceToggle(){
  if(detailVoiceActive()){
    detailVoiceStop();
    return Promise.resolve(false);
  }
  return detailVoiceStart();
}

document.addEventListener('visibilitychange',()=>{
  if(document.hidden && detailVoiceActive())detailVoiceCancel();
});
window.addEventListener('pagehide',()=>{
  if(detailVoiceActive())detailVoiceCancel();
});
