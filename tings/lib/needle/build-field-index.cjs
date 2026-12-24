// Run from habits/ with the app served at HABITS_URL and the two pinned
// NEEDLE_*_PATH assets used by the live tests. No saved items are loaded.
const {chromium,BASE,waitForAssistant}=require('../../tests/helpers/planner-test-helpers');
const fs=require('node:fs');
(async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('https://huggingface.co/**',route=>route.fulfill({body:fs.readFileSync(
      route.request().url().endsWith('.wasm')?process.env.NEEDLE_WASM_PATH:process.env.NEEDLE_MODEL_PATH)}));
    // Export the actual worker's normalized Float32 values, without rounding.
    await page.route('**/assistant-needle-worker.js',route=>route.fulfill({contentType:'application/javascript',
      body:fs.readFileSync(__dirname+'/../../js/assistant-needle-worker.js','utf8')+`
        const dispatch=self.onmessage;
        self.onmessage=event=>{
          if(event.data.type!=='buildIndex')return dispatch(event);
          const vectors=event.data.labels.map(text=>btoa(String.fromCharCode(...new Uint8Array(needleEmbedding(text).buffer))));
          self.postMessage({id:event.data.id,result:vectors});
        };`}));
    await page.goto(BASE);
    await waitForAssistant(page);
    const index=await page.evaluate(async()=>{
      patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle'});
      await assistantNeedleDownload();
      await assistantNeedleEnsureReady();
      const labels=assistantFieldCatalog().map(d=>assistantFieldRankEntry(d).text);
      const vectors=await assistantNeedleRequest('buildIndex',{labels});
      return {revision:ASSISTANT_NEEDLE_BASE,fields:Object.fromEntries(labels.map((label,i)=>[label,vectors[i]]))};
    });
    const output=JSON.stringify(index,null,2)+'\n';
    fs.writeFileSync(__dirname+'/field-index.json',output);
    console.log('Worker integrity value', 'sha256-'+require('node:crypto').createHash('sha256').update(output).digest('base64'));
  }finally{await browser.close();}
})();
