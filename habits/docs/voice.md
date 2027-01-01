# Voice assistant

Read this only when the task is the voice panel or Siri. The microphone button on
Home opens a panel at the bottom. The person says an item, the panel locks onto
it, and the next sentence changes it. No model is needed. It works in the web app
and in both phone apps.

## The conversation

1. **Lock.** Say a name ("the dentist"), a filter ("all overdue tasks"), or tap
   cards. Locked items show as chips and are outlined on the list. The microphone
   in the selection bar opens the panel with the selected items locked.
2. **Change.** "Move it to Friday", "high priority", "mark them done".
3. **Read back.** One clear change to one item is saved at once and can be undone
   (the Undo button under the answer, or "undo", 20 steps). Several items, a deletion, an unsure name, or a
   guessed new item are asked about first.

A sentence that names the item and the change ("move the dentist to 4") does both
steps. Adding items, questions about the day, settings, pages, filters and the
timer need no locked item.

After a change, "no, Friday" corrects it, "that's wrong" takes it back, and a bare
"no" asks whether to undo it.

## Every word counts

A wrong answer said with confidence is worse than "I'm not sure". "What's my
tomorrow's agenda" once read out today, because the word that did not fit was
skipped. So no reader may drop a word it does not know:

- **Questions.** Each kind of question takes out its own words, `readScope()` in
  `scope.js` takes out days and hours, and what is left must be a plain word.
  Otherwise the answer is "I'm not sure what you mean by …".
- **New items.** A date cut out of the middle can leave "starting", "and tomorrow"
  or "at 3 or 4" behind in the name. `create.js` refuses those. Without "add", a
  sentence that does not clearly name something to do is asked about first.
- **Changes.** Two days to choose from, a weekday that is not on that date, or
  "starting next month" change nothing and say why.

Prefer a refusal over a clever rule. Words nobody understood are then handled once,
in `talk.rescue()`, after the recognizer's other guesses failed too:

1. An item was named: it is locked, and Needle may read the change (4 seconds at
   most). What it reads is only ever a yes-or-no question.
2. A question: up to two of the closest questions Tings can answer become buttons
   (`rescue.js`). Needle ranks them by meaning. Without it, the day that was said
   decides.

Needle is not used as a chooser of actions: it picked wrong too often, and its own
confidence says nothing. Comparing the meaning of two sentences works well and
takes about 40 ms.

## The panel

- One row of controls: keyboard, Talk, close. Typing uses the same row, and Send
  takes the place of the microphone once there is text.
- While someone talks, their words replace the last answer and the panel keeps its
  height. The button says "One moment…" before the work starts.
- Below the answer is what can be tapped next: the answers to a question, Undo
  after a change, or a few suggestions. These never scroll off the panel, and an
  open question stays after a silence.
- Escape and the phone's Back button close one thing at a time: the panel, then the
  selection, then an open sheet, then the search (`appBackPlan()` in `shell-ui.js`).
- The list scrolls to the locked card, and again when a change moves it. Touching
  the list stops that.
- On a phone on its side the panel sits beside the list. Check 320 px, 667 × 375
  with the keyboard, and large text.

## Files

| File in `js/voice/` | Role |
|---|---|
| `panel.js`, `listen.js` | the panel; the microphone |
| `talk.js` | the conversation: what is locked, questions, undo |
| `pick.js` | which items a sentence names, including filters |
| `scope.js` | which days and hours a question is about, and the words nobody read |
| `rescue.js` | the closest known questions when the rules give up |
| `app.js` | saving, undo, pages and timer; talks to the worker |
| `settings.js` | settings, busy times, places, topics |
| `engine.js` and the rest | one sentence in, an answer and changes out |

`js/voice-launch.js` is the small part that loads with the page. `panel.js` is
fetched when the page is idle, because a browser only lets the microphone start
directly from a tap. `talk.js` and the assistant files load when the panel opens.

`engine.js` runs in `js/voice-worker.js` on a copy of the saved data, so a sentence
can never change live data by itself. The page merges the returned fields
(`merge.js`), which keeps edits made in the meantime. **Siri runs the same
`engine.js`**: the Tings wrapper bundles it for JavaScriptCore. After a change here
run `npm run build`, `scripts/test-siri.mjs` and `scripts/test-siri-phrases.mjs`
there. Functions that exist only on the page (`topicOptions`, `locationOptions`)
are not available in the engine; use `sortSettings`.

Answers about the day use the plan on the home screen once it has settled. Before
that the worker makes its own quick plan.

Needle only helps when it was already downloaded for the Summary tab. Nothing is
downloaded for voice.

## Browsers

- Phone apps use the system's recognizer through `TingsNative.speech`.
- Browsers use Web Speech, the same way the Summary tab does. Whether a browser
  really listens is only known by trying, so a refusal shows the typing box.
- Safari on iPhone and iPad starts listening only from a tap, so each turn there
  needs one. Elsewhere the microphone opens again after each answer, unless the
  phone app reports a screen reader, which the microphone would hear.
- Answers are text only. The voices an app gets without a download sound robotic.
  Screen readers announce each answer.
- Words are English.

## Tests

`tests/voice-sentences.txt` lists about 2,400 sentences with the answer and the exact
change to the data. Add a sentence there, then:

```bash
UPDATE=1 node tests/voice-assistant-test.js   # writes the answers; read the git diff
node tests/voice-assistant-test.js            # BROWSER=webkit also works
node tests/voice-panel-test.js                # the panel with a pretend microphone
```
