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

## Where a sentence goes

A sentence can be about the list, a page, a setting, an answer or an item. `route()` in
`talk.js` looks at the first two before any item, because these sentences name items
too ("show overdue", "gym history"). In this order:

1. `howTo()` in `go.js`: "how do I …" gets one sentence and a button that does it.
2. `listCommand()` in `list.js`: the home list and its filters. They are the filters of
   the filter page, so the chip on Home always shows what was said.
3. `goCommand()` in `go.js`: back and close, the calendar, a day, a week, a month, a
   page of one item, search, help, and settings pages.

Then come reminders, items, questions and settings (`settings.js`), as below.

**Say where it went.** Every reply names what happened: "Showing 4 overdue items: …",
"Here is Friday", "Dark mode is on". A page gets a Back button, a filter "Show
everything", a change Undo. What was asked for and is there already is said too.

**Ask when it is half a request.** "Filter", "change the theme", "add a topic" and
"change my sleep time" ask for the missing half, with buttons where there are a few
values. Any other request may follow instead, and "never mind" ends it.

**A question is answered, not shown.** "What's overdue" answers and offers "Show on the
list". "Show me what's overdue" sets the filter. "What's on Friday" answers and offers
"Open Friday".

Each reply may carry `about`, which `follow()` uses for the next sentence only: a filter
("also health", "only tasks", "clear it"), a setting ("turn it off", "no, light",
"bigger"), a page ("next day", "go back"), an answer ("show them") or a question whose
answer is the next sentence (`take`).

Keep these true:

- "Show only", "filter" and "apply" are sure, so a word the filter page does not know is
  said and the nearest filters are offered. "Show me X" is not sure: an item called X
  comes first.
- A filter shows, it cannot leave out or sort. That is said, with what it can show.
- "Go to the gym" and "take me to the library" are not pages.
- A page opens alone, except an item or a day over the calendar or the week. With unsaved
  edits nothing opens or closes (`closePages()` in `app.js`).
- "That day" is the day that was opened or asked about. Without one it is asked.
- "Hide gym" snoozes it, and "remove the filter" never deletes anything.

## What people say next

Conversations are short, but nearly everybody says one more thing. Every turn is
kept as `did`: the words of the change, the items, what kind of change it was
(`field`), whether something was saved, and the answer. `run()` in `talk.js` gives the
next sentence to `mend.js` first:

- **Something was wrong** (`react()`). `readReaction()` in `follow.js` takes off "no",
  "I said", "not the gym", "that's wrong" and says what is left. "No, Friday" puts the
  same change right. "No, the walk" takes it back and does it for the walk. "I meant
  skip it" takes it back and skips. A new item is corrected, not added twice.
- **Nothing was wrong** (`carryOn()`). "Same for the walk", "and the report to an
  hour", "make it 4 times", "at 10". `valueFor()` reads a bare value as the same kind
  of thing as before: after "make it 2 hours", "3" is three hours.
- **Not clear.** The buttons say what may be wrong: "Undo it", "Wrong item", "Wrong
  day", "Wrong time", "Wrong name". The next tap or sentence then answers one question.

Keep these true when you add a rule there:

- A correction never leaves the first change behind (two planned days, two new items).
- An open question may not swallow a new request. "Mark it done" after "How long should
  I hide it?" marks it done.
- A bare time after a reminder is about the reminder and never moves the item.
- "Not that important" is the opposite of "important". Take off "not that" only before a
  comma or a name.
- A question before a change names the change: "Move Team standup to 10 AM on all dates,
  or only one?" A wrong one is then seen before it is made.
- "Next Friday" for something that is on this Friday is a week later (`dayOf()`).
- "5 PM" after "choose a later one", and "Friday" after "one day and one time", are the
  same sentence again with that (`sameWith()` in `follow.js`).
- A time that has passed is never saved for a new item or a move. A weekday said on that
  same day is then the next one ("Wednesday at 8", said on a Wednesday at 10).
- "Push it back an hour tomorrow" is a move of one date, never a length (`shiftOn()` in
  `edits.js`, shared with Siri).

Needle was tried for follow-ups and was right about three times in ten, so it only
ranks the questions in "did you mean".

## Reminders

`reminders.js` reads "remind me the day before at 9", "set the gym reminder to 6", "no
reminder" and "do I have a reminder for the dentist". `planReminder()` only sets what
the phone can really do: when an item starts or 5, 10, 15, 30 or 60 minutes before, 2
hours to 2 days before an event, and for a task also on its due day or 1, 2 or 7 days
before. Anything else is asked. In a browser the answer is that reminders only come
from the phone app, once in a conversation for new items.

A **new item** gets its reminder in the same change and the answer says when. The rule
is `nativeNewItemReminder()` in `js/native-reminders.js`, the same for the add screen,
adding several at once, the Summary tab, the voice panel and Siri: events, and whatever
has a set time or a due date, and P0 and P1 items. "Remind me to …" always gets one. An
automatic reminder follows the item when its time changes in the same conversation
(`followReminder()` in `app.js`); one that somebody chose stays.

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

## One sentence, step by step

`command()` in `talk.js` tries these in order, and the first that fits answers:

1. `plain.js` takes off what people say around a request: "can you please", "uh",
   "I think I need to", "thanks", and a correction ("at two, no wait, two thirty").
   `pastDay()` there turns the ways to say when something was done ("a couple of days
   ago", "last Wednesday" on a Wednesday, "I last watered it on Monday") into the few
   that every reader knows. "Last week" or "the other day" is asked about: which day?
2. `states.js` reads questions about what is done, not done, due, left, overdue,
   planned or important. People put the same parts in any order ("what's done today",
   "show me finished tasks", "did I get anything done so far"), so it finds a state, a
   kind, a day and harmless words, and returns one plain question. A word that is none of
   these means the sentence is not its own. `asks.js` does the rest one wording at a time
   ("got anything tonight" is "what's on tonight").
3. `requests.js` turns other everyday wordings of one request into the plain one
   ("dentist to Thursday at 2", "reminders off for the gym", "tomorrow I have a haircut at
   9"). A rule there counts only when the words that name an item are one saved item and
   nothing else. "I did everything" and "move the rest to Friday" are about today's plan.
   `later.js` answers about days after the next six from events and due dates, which are
   known already, with a button for that day.
4. The rules in `understand()` and `engine.js`.
5. `askedItem()` in `asks.js`: one saved item and one fact about it, in any order.
6. `slots.js`: one saved item and one change, in any order ("bump pay rent up to
   high priority"). It takes the item and the change out of the sentence. Every word
   left must be in its list of harmless words.
7. The sentence without the reason behind it ("skip the gym, my knee hurts").

**What is saved at once, and what is asked.** Step 6 acts alone only when it is
`sure`: the name was said (not just something that means or sounds the same), no
other item fits as well, no word is left over, and there is a word for the change.
"Meeting with Omar at 2" has none, so it may be another meeting. A new item whose
name still holds a leftover ("Wash the car on Saturday its") is always asked first:
`oddName()` in `create.js`. Prefer one more rule there over one more clever reader.
"Buy bread" and "fix the tap" are added at once (`plainErrand()`), unless an open item has
that name. Calls, messages and orders are asked about, because a person may expect Tings
to do them. A bare thing ("cat food") gets an Add button.

**Around the requests.** `chat.js` answers a greeting, "do you understand me", what Tings
cannot do (music, lights, messages, facts) and the date. "You got it wrong" goes to the
correction below; after nothing changed it says so.

**A question mark never changes anything.** "Gym done?", "rent due Friday?" and "I paid
the rent?" have no question word, so `askedShort()` in `asks.js` makes them whole
questions. When it cannot, a change is offered as a button and a new item is asked about
("Add a task called Party, tomorrow?"). "The passport is done or not" asks too. Requests
with a question mark ("move rent to Friday?", "can you …?") are still requests.

**What sounds done but is not.** "Rent sorted" and "flights booked" mark an item done only
when the word is the item's own or plainly means finished. "Mom called" and "the library was
closed" do not.

**When nothing is sure, there are buttons.** `talk.rescue()` runs after the
recognizer's other guesses failed too. It offers up to four things: the change it
thinks it heard, the new item, saved items with a similar name (`near.js`), or the
closest questions (`rescue.js`, ranked by Needle when it is there). Each change is
tried on a copy first, and one that would do nothing is left out. "None of these"
is always the last button. Saying "the second one" works too. A remark to somebody
in the room gets no buttons (`saysNothing()`), and deleting is never offered for an
item that only means something similar.

This is for simple requests, one at a time. Do not add rules for long or clever
sentences. Add the sentence to the tests only if many people would say it that way.

Needle is not used as a chooser of actions: it picked wrong too often, and its own
confidence says nothing. Comparing the meaning of two sentences works well and
takes about 40 ms.

## The world around the plan

`around.js` reads questions about the weather, saved places and the sun before
anything else, so "will it rain on Friday" never changes the locked item:

- **Weather** (`sky.js`): any day or hour of the next week, rain, snow, heat, wind,
  UV, what to wear, two days compared.
- **Weather profiles** (`sky.js`): when it will be comfy, what "comfy" means, which
  items use it, the best time for an item, and free time in that weather. Without a
  profile "nice" has its own simple limits. The planner's own check decides what
  fits (`weatherFitAssessmentUncached`), so both always agree.
- **Places** (`places.js`): opening hours, distance, when to leave, trips, and when
  there is free time to go while a place is open.
- **The sun and prayer times** (`sky.js`), **dates** (`around.js`).

Three rules keep these reliable:

- A reader (`readSky`, `readPlaces`, `readSun`) only looks at the words, saved items
  and settings. Only the answerer may look at the plan, because planning the week
  is slow and restarts the request.
- A forecast, a travel time or opening hours that are not saved are never guessed.
  The answer says what is missing. A straight-line distance says that it is one.
- "And tomorrow?" and "what about the gym?" repeat the last question with the new
  day or place (`followUp()` in `talk.js`).

The open page also changes opening hours and answers about the phone's calendars
(`general.js`), and puts a weather profile on an item (`weatherGuide()` in
`talk.js`). Siri cannot, and says so (`appOnly()` in `around.js`).

## Missed, not done, no place

`undone.js` reads four kinds of question: what was **missed**, what is **not done**,
what found **no place** on the plan, and what **moved** to another day. They can be
about one item ("why isn't the gym on today's plan"), one kind, one topic, or only
what is important.

- **Today** comes from the same lists as Home's "missed" pill
  (`js/agenda-missed.js`, which the worker and Siri load too). `undoneToday()` puts
  each item in one list.
- **A past day** comes from the plan that was saved that day
  (`tings_today_suggested_v1`, about five weeks). Days without one are never
  reported as "nothing missed": the answer says how many days it knows. Until
  4 AM "today" is the day that just ended.
- **A later day** has "no room" only for what becomes due then. The planner gives an
  open item a place on the day it is due and again when the next day starts, so the
  answer for an older item is "still open, Tings tries it again tomorrow".

The items of the answer are locked, so "move them to tomorrow", "why", "the tasks
only" and "and yesterday?" can follow. Moving several items leaves out what repeats
every day anyway. "Everything I missed" works as a filter in `pick.js`.

## The panel

- A reply with `screen` is shown by the list or a page, so on a phone the keyboard
  goes away and does not cover it.
- One row of controls: keyboard, Talk, close. Typing uses the same row, and Send
  takes the place of the microphone once there is text.
- While someone talks, their words replace the last answer and the panel keeps its
  height. The button says "One moment…" before the work starts.
- The filled button with moving bars and the edge around the panel mean that the
  microphone is on. Pale is off or busy. Nothing else may look like that.
- Below the answer is what can be tapped next: the answers to a question, Undo
  after a change, or a few suggestions. These never scroll off the panel, and an
  open question stays after a silence.
- One assistant on one page. A page the assistant opened belongs to the conversation, so
  the panel stays and the page's own "Ask assistant" is hidden. A page opened by hand, a
  text field outside the panel, voice typing on a page or the tour closes the panel
  (`pageOpens()` and `byHand()` in `panel.js`). A forgiving tap is replayed without a
  trusted event, so it goes through `replayTap()` in `tap.js`. When the app goes to the
  background, the microphone stops and the panel stays.
- Escape, the phone's Back button and a swipe from the left edge undo the last thing
  first: a page that came after the panel, then the panel, then the selection, then an
  open sheet, then the search (`appBackPlan()` in `shell-ui.js`). When a page is closed by
  hand, the panel asks again and no longer talks about that page.
- The list scrolls to the locked card, and again when a change moves it. Touching
  the list stops that.
- On a phone on its side the panel sits beside the list. Check 320 px, 667 × 375
  with the keyboard, and large text.

## Signs, sounds and vibration

Someone who talks often does not look at the screen. Each step therefore has a sound, a
vibration and a sign (`tingCue()` and `TING_TONES` in `js/ui-feedback.js`, `markOf()` in
`panel.js`):

| Cue | When | Sound | Seen |
|---|---|---|---|
| `listen` | the microphone is really on, so speak now | two notes up | filled button, moving bars, edge |
| `again` | it listens again after an answer | one soft note | the same |
| `heard` | the sentence is over | only a tick in the hand | three dots |
| `done` | saved or undone | the app's own chime | green check, or an arrow back |
| `trouble` | not understood, or no microphone | one low note twice | amber `?` or crossed microphone |
| `off` | it stopped listening by itself | two notes down | pale button |

A deletion has no sound, but a red bin and a red button. Ordinary answers and questions
have no mark, or the marks would mean nothing.

- One cue at a time: no `again` right after `done` or `trouble`.
- Typing gets no `trouble` sound. Whoever types is looking.
- "Gentle sounds" in Settings turns the sounds off, never the vibration.
- Android's recognizer makes its own sound when it starts and stops, in Chrome and in the
  app. `listen`, `again` and `off` only vibrate there.
- iPhone web pages cannot vibrate. The iPhone app plays and vibrates itself (`cue` in
  `TingsSpeechPlugin.swift`), with the notes from the page. It uses a system sound, so
  the mute switch counts.
- In the apps the bars follow the voice (`onLevel`). Browsers do not say how loud it is, so
  there they jump when words arrive.

**Slow phones.** Only `transform` and `opacity` may move in the panel. The browser does
those by itself, also while the page is busy. For a new height the panel gets its final
size at once. `resize()` stretches the surface behind it and moves the words along. Four
things cost frames before and must stay as they are:

- A movement starts in the same frame as the change it belongs to. One frame later, the
  list can be drawn in between and the panel stands still for most of a second.
- `--voice-height` is not inherited (`@property` in `voice.css`), and `measure()` sets it on
  the few things that need it. Set for the whole page, every card is styled again.
- One answer moves the panel once: `show()` draws the picked items together with the
  answer. The list scrolls after that (`settled()`).
- Work that holds up the page waits until the panel has arrived, and `warmReaders()` in
  `app.js` prepares the sentence rules while the person talks.

To count dropped frames, use an Android emulator with `-gpu host`, slow the page down with
`Emulation.setCPUThrottlingRate`, and read `PipelineReporter` in a trace. A desktop browser
drops none, whatever you do. At six times slower, opening, listening and an answer drop
none, and a change a few single ones. The test "smooth on a slow phone" guards the rules.

## Files

| File in `js/voice/` | Role |
|---|---|
| `panel.js`, `listen.js` | the panel; the microphone |
| `talk.js` | the conversation: what is locked, questions, undo |
| `list.js` | the home list and its filters |
| `go.js` | pages, days, months, one item's page, search, back, "how do I …" |
| `pick.js` | which items a sentence names, including filters |
| `scope.js` | which days and hours a question is about, and the words nobody read |
| `around.js` | questions about the weather, places, the sun and dates |
| `sky.js`, `places.js` | the weather and the sun; opening hours and travel |
| `undone.js` | what was missed, is not done, or found no place |
| `follow.js`, `mend.js` | what people say after an answer; putting the last change right |
| `reminders.js` | phone reminders, and the first reminder of a new item |
| `general.js` | the page only: phone calendars, changing opening hours, weather pages |
| `plain.js`, `asks.js` | the request without its wrapping; other wordings of a question |
| `requests.js` | other wordings of a change, and of a question about one item |
| `later.js` | events and due dates after the next six days |
| `chat.js` | greetings, complaints, what Tings cannot do, the date |
| `states.js` | done, not done, due, left, overdue and important, in any word order |
| `near.js`, `slots.js` | items with a similar name; one item and one change in any order |
| `rescue.js` | the closest known questions when the rules give up |
| `app.js` | saving, undo, closing pages and timer; talks to the worker |
| `settings.js` | settings, busy times, places, topics |
| `engine.js` and the rest | one sentence in, an answer and changes out |

`js/voice-launch.js` is the small part that loads with the page. `panel.js` is
fetched when the page is idle, because a browser only lets the microphone start
directly from a tap. `talk.js` and the assistant files load when the panel opens.

`engine.js` runs in `js/voice-worker.js` on a copy of the saved data, so a sentence
can never change live data by itself. The page merges the returned fields
(`merge.js`), which keeps edits made in the meantime. **Siri has the same
conversation**: the Tings wrapper bundles `talk.js` and `engine.js` for
JavaScriptCore and swaps only what needs the screen (`native/siri-app.js`,
`siri-list.js`, `siri-go.js`). Pages, filters, settings, timers and deleting stay in
the app, and Siri says so. Siri shows nothing, so `createTalk({readBack:true})` asks
before each change. After a change here run `npm run build` and
`scripts/test-siri-talk.mjs` there (one minute: every conversation of the tests below,
with Siri), then `scripts/test-siri.mjs`, `scripts/test-siri-phrases.mjs`, and
`scripts/test-ios-engine.sh` with habits served on port 4181. A test file here that
changed needs `UPDATE=1` there as well. Functions that exist only on the page (`topicOptions`, `locationOptions`)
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
change to the data. `tests/voice-outside.txt` has about 700 more with a forecast,
opening hours and travel times, and `tests/voice-evening.txt` about 400 at 9 PM, when
some of the plan was missed. `tests/voice-everyday.txt` holds about 1,100 plain
requests from people who had not seen the rules, many of which must change nothing.

To find what is still missing, ask somebody (or a small model) who has not seen the rules
for 200 everyday sentences and run them once before fixing anything. About one in twenty
was not understood the last time. For one kind of question, combine every state, kind, day
and way of asking and look at what falls out. Fixing the reported sentence alone is not enough.
`tests/voice-followups.txt` holds about 440 short conversations, half of them after a
mistake, and `tests/voice-reminders.txt` about 170 in the phone app, where `! dentist:
start 60` is a reminder an hour before. `tests/voice-routing.txt` has about 1,000 sentences
about where a request goes. Its `~ filter when=overdue` and `~ page settings` lines are what
the screen shows afterwards.
`tests/voice-simple.txt` has the 400 plainest requests in the phone app. They must all work.
A line in `[brackets]` is the buttons for a sentence that was not understood. Add a
sentence there, then:

```bash
UPDATE=1 node tests/voice-assistant-test.js   # writes the answers; read the git diff
node tests/voice-assistant-test.js            # BROWSER=webkit also works
node tests/voice-panel-test.js                # the panel with a pretend microphone
```
