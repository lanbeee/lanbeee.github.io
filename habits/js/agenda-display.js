// "This is the second device": shows a code for the main device to scan, then
// opens the full app, which keeps itself the same from there (display-mode.js).
const AGENDA_PAIR_POLL_MS = 4 * 1000;
const AGENDA_PAIR_REQUEST_TIMEOUT_MS = 8 * 1000;
const AGENDA_PAIR_CONSUME_TIMEOUT_MS = 3 * 1000;

let _displayPairPollTimer = null;
let _displayPairExpiryTimer = null;
let _displayPairing = null;
let _displayPairPollInFlight = null;
let _displayPairGeneration = 0;

function displayReadEnrollment(){
  try{ return JSON.parse(localStorage.getItem(AGENDA_DISPLAY_KEY) || 'null'); }
  catch(_){ return null; }
}

function displayWriteEnrollment(value){
  try{
    if(value){
      localStorage.setItem(AGENDA_DISPLAY_KEY,JSON.stringify(value));
      clearSharedDisplaySessionEnded();
    }else localStorage.removeItem(AGENDA_DISPLAY_KEY);
  }catch(_){}
}

function openDisplayFullApp(){
  $('agenda-enroll-status').textContent = 'Opening Tings…';
  location.replace(sharedDisplayFullAppHref());
}

function stopDisplayPairing(){
  _displayPairGeneration += 1;
  if(_displayPairPollTimer) clearInterval(_displayPairPollTimer);
  if(_displayPairExpiryTimer) clearInterval(_displayPairExpiryTimer);
  _displayPairPollTimer = null;
  _displayPairExpiryTimer = null;
  _displayPairing = null;
}

function expireDisplayPairing(message = 'This code ran out. Get a new one when you are ready to scan.'){
  stopDisplayPairing();
  const qr = $('agenda-pair-qr');
  if(qr) qr.innerHTML = '';
  const code = $('agenda-pair-code');
  if(code) code.textContent = 'expired';
  const expiry = $('agenda-pair-expiry');
  if(expiry) expiry.textContent = '';
  const status = $('agenda-enroll-status');
  if(status) status.textContent = message;
  const button = $('agenda-pair-new');
  if(button) button.hidden = false;
}

function renderDisplayPairingQr(pairing){
  if(typeof qrcode !== 'function') throw new Error('qr_unavailable');
  const qr = qrcode(0,'M');
  qr.addData(agendaPairingOwnerHref(pairing),'Byte');
  qr.make();
  $('agenda-pair-qr').innerHTML = qr.createSvgTag({
    cellSize:6,
    margin:4,
    scalable:true,
    title:'Link this device',
    alt:'Scan with Tings on your main device'
  });
}

function updateDisplayPairingExpiry(){
  if(!_displayPairing) return;
  const seconds = Math.max(0,Math.ceil((_displayPairing.expiresAt - Date.now()) / 1000));
  const expiry = $('agenda-pair-expiry');
  if(expiry) expiry.textContent = seconds > 0 ? `Expires in ${seconds} seconds` : '';
  // A status request made before expiry may already be returning approval.
  // Keep its private key until that bounded request finishes decrypting it.
  if(seconds <= 0 && _displayPairPollInFlight !== _displayPairing) expireDisplayPairing();
}

async function beginDisplayPairing(){
  stopDisplayPairing();
  const status = $('agenda-enroll-status');
  const button = $('agenda-pair-new');
  if(button) button.hidden = true;
  if(status) status.textContent = 'Making a code…';
  const code = $('agenda-pair-code');
  if(code) code.textContent = '';
  const qr = $('agenda-pair-qr');
  if(qr) qr.innerHTML = '';
  try{
    const pairing = await shareNewAgendaPairingRequest();
    const result = await shareFetch('/v1/agenda-pairings',{
      method:'POST',
      body:{
        pairingId:pairing.pairingId,
        pollCredential:pairing.pollCredential,
        deviceCredentialHash:pairing.deviceCredentialHash,
        confirmationProof:pairing.confirmationProof,
        displayPublicKey:pairing.displayPublicKey,
        protocolVersion:AGENDA_PAIR_PROTOCOL_VERSION
      },
      timeoutMs:AGENDA_PAIR_REQUEST_TIMEOUT_MS
    });
    pairing.expiresAt = Number(result.body && result.body.expiresAt) || (Date.now() + AGENDA_PAIR_WINDOW_MS);
    _displayPairing = pairing;
    renderDisplayPairingQr(pairing);
    if(code) code.textContent = shareFormatAgendaPairCode(pairing.confirmationCode);
    if(status) status.textContent = '';
    updateDisplayPairingExpiry();
    _displayPairExpiryTimer = setInterval(updateDisplayPairingExpiry,1000);
    _displayPairPollTimer = setInterval(()=>void pollDisplayPairing(),AGENDA_PAIR_POLL_MS);
  }catch(error){
    expireDisplayPairing(error && error.status === 429
      ? 'Too many tries. Wait a minute, then get a new code.'
      : 'Could not create a pairing request. Check the connection and try again.');
  }
}

async function pollDisplayPairing(){
  const pairing = _displayPairing;
  if(!pairing || pairing.expiresAt <= Date.now() || _displayPairPollInFlight === pairing) return;
  _displayPairPollInFlight = pairing;
  try{
    const result = await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/status`,{
      credential:pairing.pollCredential,timeoutMs:AGENDA_PAIR_REQUEST_TIMEOUT_MS
    });
    if(_displayPairing !== pairing) return;
    if(!result.body || result.body.state !== 'approved') return;
    const feedId = result.body.feedId;
    const transferred = await shareAgendaPairDecrypt(
      result.body.transfer,
      pairing.privateKey,
      feedId,
      pairing.pairingId
    );
    // A newer code invalidates any older response.
    if(_displayPairing !== pairing) return;
    // A family's code scanner lets screens in without a library.
    if(!transferred.replicaKey) throw new Error('invalid_pairing_transfer');
    const enrolled = {
      feedId,
      contentKey:transferred.contentKey,
      replicaKey:transferred.replicaKey,
      deviceCredential:pairing.deviceCredential,
      pairingId:pairing.pairingId
    };
    displayWriteEnrollment(enrolled);
    stopDisplayPairing();
    const handoffGeneration = _displayPairGeneration;
    $('agenda-enroll-status').textContent = 'Linked. Opening Tings…';
    tingsShareLog('display.paired',{ enrollment:tingsShareEnrollmentSummary(enrolled) });
    try{
      await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/consume`,{
        method:'POST',credential:pairing.pollCredential,timeoutMs:AGENDA_PAIR_CONSUME_TIMEOUT_MS
      });
    }catch(_){}
    // Tidying up may fail. A newer code on this page is not overtaken.
    if(_displayPairGeneration === handoffGeneration) openDisplayFullApp();
  }catch(error){
    if(_displayPairing !== pairing) return;
    if(error && (error.status === 410 || error.message === 'pairing_unavailable')){
      expireDisplayPairing();
    }else if(error && (error.status === 401 || error.message === 'invalid_pairing_transfer' || error.message === 'invalid_pairing_key')){
      expireDisplayPairing('That did not match. Get a new code and scan it again.');
    }else if(error && error.status !== 429){
      const status = $('agenda-enroll-status');
      if(status) status.textContent = 'Waiting for your main device…';
    }
  }finally{
    if(_displayPairPollInFlight === pairing) _displayPairPollInFlight = null;
    if(_displayPairing === pairing && pairing.expiresAt <= Date.now()) expireDisplayPairing();
  }
}

// The launch build has no second device. A saved bookmark or an old link goes to
// the local planner, without its query or fragment, and nothing below starts.
// index.html never sends this page back, so that cannot loop.
if(globalThis.TingsNative?.sharingEnabled === false){
  location.replace('./index.html');
}else{
  document.addEventListener('DOMContentLoaded',()=>{
    try{ history.replaceState(null,'',location.pathname + location.search); }catch(_){}
    $('agenda-pair-new').addEventListener('click',()=>void beginDisplayPairing());
    if(sharedDisplaySessionEnded()){
      displayWriteEnrollment(null);
      clearSharedDisplaySessionEnded();
    }
    const stored = displayReadEnrollment();
    if(sharedDisplayIsLinked(stored)) openDisplayFullApp();
    else void beginDisplayPairing();
  });
}
