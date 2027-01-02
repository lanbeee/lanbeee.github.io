// Local, quiet feedback. Audio is lazy and only follows a recent real gesture;
// planner refreshes, imports, remote completions and background timers stay silent.
let tingAudioContext = null;
let tingFeedbackGestureAt = -Infinity;
let tingFeedbackPlayedAt = -Infinity;
for(const eventName of ['pointerdown','keydown']){
  document.addEventListener(eventName,event=>{
    if(!event.isTrusted)return;
    tingFeedbackGestureAt = performance.now();
    if(typeof sortSettings === 'undefined' || sortSettings.soundEffects === false)return;
    // Unlock inside the gesture itself: completion may follow a delayed
    // confirmation, by which time Safari no longer grants audio activation.
    try{
      const Audio = window.AudioContext || window.webkitAudioContext;
      if(!Audio)return;
      tingAudioContext ||= new Audio();
      if(tingAudioContext.state === 'suspended')void tingAudioContext.resume().catch(()=>{});
    }catch(_){ /* Unsupported or blocked audio is silent. */ }
  },{capture:true,passive:true});
}
// Every sound of the app, as notes: [frequency, starts at, lasts, loudness].
// The voice sounds say whose turn it is: two notes up, the microphone is on; two
// notes down, it is off; the app's own "done" chime, it is saved; one low note
// twice, it did not work. They are low and short, so "on" is never taken for
// "done". The second of each pair is an octave higher: small speakers need it.
const TING_TONES = {
  plan:[[523.25,0,.12,.035]],
  complete:[[659.25,0,.22,.035],[987.77,.075,.28,.035]],
  listen:[[392,0,.13,.15],[784,0,.1,.06],[523.25,.1,.24,.17],[1046.5,.1,.17,.07]],
  again:[[523.25,0,.13,.05],[1046.5,0,.09,.02]],
  off:[[523.25,0,.11,.07],[1046.5,0,.08,.025],[392,.1,.2,.06],[784,.1,.13,.02]],
  done:[[659.25,0,.22,.08],[987.77,.075,.3,.08]],
  trouble:[[293.66,0,.12,.1],[587.33,0,.09,.04],[293.66,.16,.18,.1],[587.33,.16,.12,.04]]
};
// What a hand feels, in milliseconds: on, off, on. The same rhythm as the sound.
const TING_BUZZES = {listen:[30,60,55],again:[18],heard:[12],off:[25],done:[15,70,25],trouble:[45,80,45]};
function playTingTones(notes){
  const Audio = window.AudioContext || window.webkitAudioContext;
  if(!Audio)return;
  const now = performance.now();
  try{
    tingAudioContext ||= new Audio();
    const ctx = tingAudioContext;
    tingFeedbackPlayedAt = now;
    const play = ()=>{
      // Never queue a delayed chime after a suspended browser resumes.
      if(ctx.state !== 'running' || performance.now() - now > 500
        || sortSettings.soundEffects === false || document.visibilityState !== 'visible')return;
      for(const [frequency,delay,duration,loudness] of notes){
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = ctx.currentTime + delay;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency,start);
        gain.gain.setValueAtTime(0,start);
        gain.gain.linearRampToValueAtTime(loudness,start + .008);
        gain.gain.exponentialRampToValueAtTime(.0001,start + duration);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.onended = ()=>{oscillator.disconnect();gain.disconnect();};
        oscillator.start(start);
        oscillator.stop(start + duration + .02);
      }
    };
    if(ctx.state === 'running')play();
    else void ctx.resume().then(play).catch(()=>{});
  }catch(_){ /* Sound is optional; it must never interfere with saving. */ }
}
function playTingFeedback(kind = 'complete'){
  const now = performance.now();
  if(typeof sortSettings === 'undefined' || sortSettings.soundEffects === false
    || document.visibilityState !== 'visible' || now - tingFeedbackGestureAt > 1200
    || now - tingFeedbackPlayedAt < 180)return;
  playTingTones(TING_TONES[kind === 'plan' ? 'plan' : 'complete']);
}
// What a conversation by voice sounds and feels like. It goes on without taps, so
// it does not wait for one. Returns false when the cue was left out.
// - "gentle sounds" in Settings turns the sounds off. The vibration stays.
// - Android plays its own sound when its recognizer starts and stops, in the
//   browser and in the app, so there these three only vibrate.
// - iPhones have no vibration on web pages, and silence pages while an app records.
//   The app plays both itself (TingsSpeechPlugin.swift), and the mute switch counts.
let tingCueAt = -Infinity;
function tingCue(kind){
  const now = performance.now();
  if(document.visibilityState !== 'visible')return false;
  // One thing at a time: after "saved" nobody needs to hear "go on" as well.
  if(kind === 'again' && now - tingCueAt < 900)return false;
  if(kind === 'done' || kind === 'trouble')tingCueAt = now;
  const android = /Android/.test(navigator.userAgent) && ['listen','again','off'].includes(kind);
  const sound = typeof sortSettings !== 'undefined' && sortSettings.soundEffects !== false && !android;
  const notes = sound && TING_TONES[kind] || [];
  const speech = window.TingsNative?.isNative ? window.TingsNative.speech : null;
  if(typeof speech?.cue === 'function'){
    void Promise.resolve(speech.cue({kind,notes})).catch(()=>{});
    return true;
  }
  // The app itself may just have rung for the same change.
  if(notes.length && !(kind === 'done' && now - tingFeedbackPlayedAt < 180))playTingTones(notes);
  try{navigator.vibrate?.(TING_BUZZES[kind] || []);}catch(_){ /* unsupported */ }
  return true;
}
