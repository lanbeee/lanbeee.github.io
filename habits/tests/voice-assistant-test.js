// The voice assistant's sentences (js/voice/). tests/voice-sentences.txt lists
// what people say, what Tings must answer and what must change:
//
//   @ rent            these items are locked; every line below starts fresh and is agreed to
//   move it to friday
//   <tab>the answer, then "* item: field=value", "+ new item", "- removed", "$ setting", "@ now locked"
//   >>                the lines below are one conversation
//
// After adding a sentence run UPDATE=1 node tests/voice-assistant-test.js and
// read the difference in git before you keep it.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { launchVoiceBrowser, openVoicePage } = require('./helpers/voice-test-helpers');

const FILE = path.join(__dirname, 'voice-sentences.txt');
const PAGES = 6;

// Groups of {head, lines:[{say, expected}], notes}.
function read(text){
  const groups = [];
  for(const line of text.split('\n')){
    if(!line.trim())continue;
    if(line.startsWith('#')){groups.push({ note:line }); continue;}
    if(/^(?:@|>>)/.test(line)){groups.push({ head:line.trim(), lines:[] }); continue;}
    if(line.startsWith('\t'))groups.at(-1).lines.at(-1).expected.push(line.slice(1));
    else groups.at(-1).lines.push({ say:line.trim(), expected:[] });
  }
  return groups;
}
const write = groups => groups.map(group => group.note ?? [group.head, ...group.lines.flatMap(line => [line.say, ...line.expected.map(row => '\t' + row)])].join('\n')).join('\n\n') + '\n';

(async () => {
  const groups = read(fs.readFileSync(FILE, 'utf8')), update = process.env.UPDATE === '1', started = Date.now();
  // Lines of an "@" group do not depend on each other, a conversation is one job.
  const jobs = groups.flatMap(group => !group.head ? [] : group.head === '>>' ? [{ conversation:true, lines:group.lines }]
    : Array.from({ length:Math.ceil(group.lines.length / 12) }, (_, i) => ({ locked:group.head.slice(1).trim().split(',').filter(Boolean), lines:group.lines.slice(i * 12, i * 12 + 12) })));
  const browser = await launchVoiceBrowser(), wrong = [], problems = [];
  let count = 0;
  try{
    await Promise.all(Array.from({ length:PAGES }, async () => {
      const page = await openVoicePage(browser);
      for(let job; (job = jobs.shift());){
        const answers = await page.evaluate(async ({ lines, locked, conversation }) => {
          const out = [];
          if(conversation)voiceLab.fresh();
          for(const sentence of lines){
            if(!conversation){
              voiceLab.fresh();
              if(locked.length)voiceLab.talk.setLocked(locked);
            }
            out.push(await voiceLab.say(sentence, !conversation));
          }
          return out;
        }, { ...job, lines:job.lines.map(line => line.say) });
        job.lines.forEach((line, i) => {
          count++;
          if(!update && JSON.stringify(answers[i]) !== JSON.stringify(line.expected))wrong.push({ line, got:answers[i], locked:job.locked });
          if(update)line.expected = answers[i];
        });
      }
      problems.push(...page.problems);
    }));
  }finally{ await browser.close(); }
  if(update){
    fs.writeFileSync(FILE, write(groups));
    console.log(`Wrote ${count} sentences to ${path.basename(FILE)}`);
    return;
  }
  for(const { line, got, locked } of wrong.slice(0, 20)){
    console.log(`✗ ${locked?.length ? '[' + locked + '] ' : ''}${line.say}\n   expected ${line.expected.join('\n            ')}\n   got      ${got.join('\n            ')}`);
  }
  assert.deepEqual(problems, [], 'no page errors');
  assert.equal(wrong.length, 0, `${wrong.length} of ${count} sentences changed`);
  console.log(`voice-assistant-test: PASS (${count} sentences, ${Math.round((Date.now() - started) / 1000)} s)`);
})().catch(error => { console.error(error.message || error); process.exit(1); });
