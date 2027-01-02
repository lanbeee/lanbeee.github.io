// Opens the voice panel (js/voice/panel.js). The panel is small and is fetched
// once the page is idle, because a browser only lets the microphone start
// directly from a tap. The assistant behind it loads when the panel opens.
(function(){
  let panel = null, loading = null;
  const fetchPanel = ()=>loading ||= import('./voice/panel.js').then(module=>panel = module,error=>{
    loading = null;
    console.warn('[tings voice] unavailable',error);
    return null;
  });
  function open(opts){
    if(panel){panel.openVoice(opts);return;}
    void fetchPanel().then(module=>{
      if(module)module.openVoice(opts);
      else showToast('Voice could not be loaded. Check your connection.');
    });
  }
  window.tingsVoice = {
    open,
    close:()=>panel?.closeVoice(),
    // Told by openSheet and closeSheet.
    pageOpens:()=>panel?.pageOpens(),
    pageCloses:()=>panel?.pageCloses(),
    active:()=>Boolean(panel?.voiceOpen()),
    // True when the tap was used to select the item.
    tap(hid){
      if(!hid || !panel?.voiceOpen())return false;
      panel.pick(hid);
      return true;
    },
    mark:()=>panel?.markPicked()
  };
  // Safari does not focus a tapped button, so say where to return to.
  for(const id of ['open-voice','bar-open-voice'])$(id)?.addEventListener('click',event=>open({from:event.currentTarget}));
  $('home-select-voice')?.addEventListener('click',()=>{
    const hids = homeSelectIds();
    homeSelectExit();
    open({hids});
  });
  const idle = window.requestIdleCallback || (run=>setTimeout(run,1));
  setTimeout(()=>idle(()=>void fetchPanel()),2500);
  // "Talk to Tings" on the app icon's own menu.
  if(new URLSearchParams(location.search).has('voice'))open();
})();
