function householdAgendaAgeLabel(ts,now = Date.now()){
  if(!ts) return 'never published';
  const mins = Math.max(0,Math.round((now - ts) / 60000));
  if(mins < 1) return 'just now';
  if(mins === 1) return '1 minute ago';
  if(mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if(hours === 1) return '1 hour ago';
  if(hours < 24) return `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

function syncHouseholdAgendaSettings(){
  const empty = $('settings-agenda-empty');
  const active = $('settings-agenda-active');
  const clone = $('settings-agenda-clone');
  const section = $('settings-agenda-head')?.closest('section');
  if(typeof syncFamilySettings === 'function') syncFamilySettings();
  if(!empty || !active || !clone) return;
  const available = typeof shareConfigured !== 'function' || shareConfigured();
  if(section) section.hidden = !available;
  const linked = typeof replicaDisplayRequested === 'function' && replicaDisplayRequested();
  const feed = linked ? null : agendaFeedRecord();
  empty.hidden = !available || linked || Boolean(feed);
  active.hidden = !available || !feed;
  clone.hidden = !available || !linked;
  if(linked){
    $('settings-agenda-clone-status').textContent = `Linked to your main device · ${replicaSyncStatusText()}`;
    return;
  }
  if(!feed) return;
  const devices = householdAgendaDevices(feed);
  const status = $('settings-agenda-status');
  if(status){
    status.hidden = !devices.length;
    status.textContent = feed.lastSyncError === 'replica_too_large'
      ? `Syncing is paused because this Tings is too large. Shorten very long notes to continue. Last synced ${householdAgendaAgeLabel(feed.lastPublishedAt)}.`
      : `Last synced ${householdAgendaAgeLabel(feed.lastPublishedAt)}`;
  }
  const list = $('settings-agenda-devices');
  if(list){
    list.innerHTML = devices.map(device=>`<div class="settings-agenda-device"><div><strong>your second device</strong><p class="field-hint">Linked ${device.pairedAt ? householdAgendaAgeLabel(device.pairedAt) : 'earlier'}</p></div><button type="button" class="btn danger-soft" data-revoke-pairing="${device.pairingId}">unlink</button></div>`).join('');
  }
  const devicesEmpty = $('settings-agenda-devices-empty');
  if(devicesEmpty) devicesEmpty.hidden = devices.length > 0;
  const scan = $('settings-agenda-scan-qr');
  if(scan) scan.hidden = devices.length > 0;
  const publish = $('settings-agenda-publish');
  if(publish) publish.hidden = !devices.length;
}

function toastShare(ok,good,bad){
  if(typeof showToast === 'function') showToast(ok ? good : bad);
}

function bindHouseholdAgendaSettings(){
  $('settings-agenda-create')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    button.disabled = true;
    try{ if(!agendaFeedRecord()) await createHouseholdAgendaFeed(); }
    catch(_){ toastShare(false,'','could not connect; check the internet and try again'); }
    button.disabled = false;
    syncHouseholdAgendaSettings();
    if(agendaFeedRecord()) void startHouseholdAgendaQrScanner();
  });
  $('settings-agenda-devices')?.addEventListener('click',async event=>{
    const button = event.target.closest('[data-revoke-pairing]');
    if(!button) return;
    if(!window.confirm('Unlink this device? It keeps its copy, but the two stop matching.')) return;
    try{
      await revokeHouseholdAgendaDevice(button.getAttribute('data-revoke-pairing') || '');
      toastShare(true,'device unlinked','');
    }catch(_){ toastShare(false,'','could not unlink; try again when online'); }
  });
  $('settings-agenda-publish')?.addEventListener('click',async ()=>{
    try{
      await publishHouseholdAgendaNow({ manual:true,forceCompletionSync:true });
      toastShare(true,'synced','');
    }catch(error){
      toastShare(false,'',error && error.message === 'replica_too_large'
        ? 'paused: this Tings is too large to sync'
        : 'could not sync; it will retry');
    }
  });
  $('settings-agenda-revoke')?.addEventListener('click',async ()=>{
    if(!window.confirm('Stop using two devices? Each one keeps its own copy.')) return;
    try{
      await revokeHouseholdAgendaFeed();
      toastShare(true,'devices unlinked','');
    }catch(_){ toastShare(false,'','could not unlink; try again when online'); }
  });
  $('settings-agenda-join')?.addEventListener('click',event=>{
    if(load().length && !window.confirm('This replaces the items on this device with the ones from your main device. Export a backup first if you need them. Continue?')) event.preventDefault();
  });
  $('settings-agenda-clone-sync')?.addEventListener('click',async ()=>{
    await refreshReplicaDevice({ manual:true });
    syncHouseholdAgendaSettings();
  });
  $('settings-agenda-clone-main')?.addEventListener('click',()=>{
    if(window.confirm('Use Tings on this device on its own? Everything stays here, and it stops matching your other device. If the other device is lost, you can link a new one afterwards.')) void makeThisDeviceMain();
  });
}

document.addEventListener('DOMContentLoaded',()=>{
  bindHouseholdAgendaSettings();
  syncHouseholdAgendaSettings();
  setInterval(()=>{
    if(document.visibilityState === 'visible') syncHouseholdAgendaSettings();
  },30000);
});
