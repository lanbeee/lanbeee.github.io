// Everyday wording for one open item. Ordinary short requests ("5 days a
// week", "after work", "at the gym on saturdays", "paid it") are read here
// before the on-device model, but only when every word of the message is
// understood. Anything left over returns null and takes the normal Needle
// path, so this layer can never drop half of a request.
//
// Nothing here writes data. Values are staged for the same review and Save,
// and logs or plans become the same confirmable actions.

const ASSISTANT_EVERYDAY_NUMBER = '(?:\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)';
const ASSISTANT_EVERYDAY_HOUR = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const ASSISTANT_EVERYDAY_CLOCK = `(?:noon|midday|midnight|(?:half past|quarter (?:past|to)) (?:\\d{1,2}|${ASSISTANT_EVERYDAY_HOUR})(?:am|pm| in the (?:morning|afternoon|evening)| at night)?|(?:\\d{1,2}(?:[:.]\\d{2})?|${ASSISTANT_EVERYDAY_HOUR}(?: (?:fifteen|thirty|forty[- ]five))?)(?: ?(?:am|pm))?(?: o'?clock)?(?: in the (?:morning|afternoon|evening)| at night)?)(?:ish)?`;
const ASSISTANT_EVERYDAY_DUR = `(?:\\d{1,2} ?h(?:ours?|rs?)? ?(?:and )?\\d{1,2} ?(?:m(?:in(?:ute)?s?)?)?|(?:an?|one) hour and (?:a half|a quarter|\\d{1,2} min(?:ute)?s?)|hour and a half|half (?:an? )?hour|(?:a )?half hour|(?:a )?quarter (?:of )?an hour|three quarters of an hour|(?:a )?couple (?:of )?hours|(?:\\d{1,3}(?:\\.\\d+)?|(?:twenty|thirty|forty|fifty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|${ASSISTANT_EVERYDAY_NUMBER}|sixty|ninety|forty|fifty)(?: and a half)?[- ]?(?:hours?|hrs?|h|minutes?|mins?|m)(?: and \\d{1,2} min(?:ute)?s?)?)`;
const ASSISTANT_EVERYDAY_DAY = '(?:sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sun|mon|tues?|weds?|thurs?|thu|fri|sat)';
const ASSISTANT_EVERYDAY_MONTH = '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?';
// Words that frame a request without changing its value. Negations, conditions,
// questions and action verbs are absent on purpose: they must be understood by
// a rule or the whole message is left for the normal path.
const ASSISTANT_EVERYDAY_FRAME = new Set(('do does doing done have has having make making set setting put keep schedule scheduled get getting take takes taking repeat repeats repeating run '
  + 'change changed switch switched switching move moved moving shift reschedule rescheduled update adjust bump push cut drop reduce increase go going goes went '
  + "it its it's it'll this that thats that's these them these to be is are was should can could will would must need needs needed want wants "
  + "for on in at of only just also now i i'd i'll i'm i've we we're they me my our the a an habit task event meeting appointment activity item thing one happen happens "
  + 'happening say like maybe enough good fine works work ok great actually up down back over around about roughly approximately and too well as every each time times day days '
  + 'usually normally always mostly generally around please gonna try trying more less often start starts starting started session sessions long last lasts lasting '
  + 'either thing suggest instead of add both so there here with least each plus then hours hour window schedule date frequency duration length due deadline').split(/\s+/));

function assistantEverydayEscape(text){
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// One reading of the open item, including anything already staged this chat.
function assistantEverydayContext(session){
  const record = assistantFocusMaterialize(session);
  const kind = assistantFocusEffectiveKind(session);
  const settings = assistantFocusSettings();
  const last = session._fieldState;
  const prior = new Set();
  if(last)(last.jobs || []).filter(job => job.proposal && job.request === last.request).forEach(job => prior.add(job.id));
  (session.unresolved || []).filter(row => !row.notice).forEach(row => prior.add(row.field));
  return {session, record, kind, type:record.type, now:session.now || Date.now(), settings, prior,
    places:settings.locations || [], action:(session.itemActions || [])[0] || null};
}

const ASSISTANT_EVERYDAY_TYPOS = [
  [/\b(?:evry|evrey|ever|eveyr)\s*day\b/g, 'every day'], [/\beveryday\b/g, 'every day'], [/\bweek ?dys\b/g, 'weekdays'],
  [/\b(?:an?|per) weak\b/g, 'a week'], [/\bevery weak\b/g, 'every week'],
  [/\b(?:wensday|wendsday|wednsday|wedensday|wednesdy)(s?)\b/g, 'wednesday$1'], [/\b(?:tuseday|teusday|tuesdy)(s?)\b/g, 'tuesday$1'],
  [/\b(?:thrusday|thursdy|thurday)(s?)\b/g, 'thursday$1'], [/\b(?:saterday|satruday|saturdy)(s?)\b/g, 'saturday$1'],
  [/\b(?:munday|mondy)(s?)\b/g, 'monday$1'], [/\b(?:firday|fryday)(s?)\b/g, 'friday$1'], [/\b(?:sundy)(s?)\b/g, 'sunday$1'],
  [/\b(?:mintues|minuts|minuets|mintes|minues)\b/g, 'minutes'], [/\b(?:mintue|minuet|minte)\b/g, 'minute'],
  [/\bshud\b/g, 'should'], [/\b(?:snooz|snoze|snose)\b/g, 'snooze'], [/(?<!\b(?:and|and a|three|3|one) )\bquarter[- ]hour\b/g, '15 minute'], [/\bhalf[- ]hour (?=(?:warning|notice|heads|reminder|alert|timer))/g, '30 minute '], [/\bday (one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}) (?=(?:of )?(?:each|every|the|a) month)/g, (_, n) => `the ${{one:'1st',two:'2nd',three:'3rd',four:'4th',five:'5th',six:'6th',seven:'7th',eight:'8th',nine:'9th',ten:'10th'}[n] || `${n}${{1:'st',2:'nd',3:'rd',21:'st',22:'nd',23:'rd',31:'st'}[n] || 'th'}`} of `.replace(/ $/, ' ')], [/\bhi priority\b/g, 'high priority'], [/\bpriorit(?:y|ty)\b/g, 'priority'],
  [/\b(?:febuary|feburary)\b/g, 'february'], [/\b(?:tommorow|tomorow|tomorrrow|tommorrow|tmrw|tmr|tmrow)\b/g, 'tomorrow'],
  [/\b(?:remaind|remid)\b/g, 'remind'], [/\b(?:raminder|remindr|remider|reminer|remainder(?= (?:at|for|when|on)\b))\b/g, 'reminder'], [/\bloaction\b/g, 'location'], [/\bmornigs?\b/g, 'morning'], [/\bevenning\b/g, 'evening'], [/\bwheather\b/g, 'weather'],
  // Apostrophes people leave out on a phone.
  [/\b(what|where|when|who|how|that|there|here)s\b/g, "$1's"], [/\b(is|are|was|were|do|does|did|has|have|had|ca|wo|would|should|could)nt\b/g, "$1n't"], [/\bcan not\b/g, 'cannot'],
  [/\b(an?|one|two|three|\d) hours? and (?:a )?(five|ten|fifteen|twenty|thirty|forty|forty[- ]five|fifty|\d{1,2})(?=$|[ ,.!?])(?! ?(?:min|hour|half|m\b))/g, (all, hour, more) => `${hour} hour and ${assistantEverydayNumber(more.replace(/^forty[- ]five$/, '45')) || more} minutes`], [/\b(an?|one) hour and a quarter\b/g, '75 minutes'],
  [/\b((?:sun|mon|tues|wednes|thurs|fri|satur)days?|mon|tue|tues|wed|thu|thurs?|fri|sat|sun),? (?=(?:(?:sun|mon|tues|wednes|thurs|fri|satur)days?|mon|tue|tues|wed|thu|thurs?|fri|sat|sun)\b)/g, '$1, '],
  [/\b(this|next) weeks (?=(?:is|was|one|meeting|class|session|got|event|has)\b)/g, "$1 week's "], [/\b((?:cancel|skip|call off|drop) (?:the )?(?:this|next)) weeks$/g, "$1 week's"],
  [/\bid (?=rather|like|love|prefer)/g, "i'd "], [/\b(today|yesterday|tomorrow)s (?=\w)/g, "$1's "],
  [/\b(?:during|in) the (?:work ?|school ?)?week\b(?! (?:of|before|after))/g, 'on weekdays'], [/\bb4\b/g, 'before'], [/\b2nd (?=(?:time|reminder|alert|notification|alarm|one)\b)/g, 'second '], [/\bim\b/g, "i'm"], [/\bive\b/g, "i've"], [/\bill (?=\w)/g, "i'll "], [/\b(they|we|you)(re|ve)\b(?<!\bwere)/g, "$1'$2"],
  [/\bits (?=(?:before|after|better|ok|okay|fine|good|great|still|always|usually|closed|my|supposed|due|raining|rainy|snowing|cold|hot|warm|warmer|colder|nice|dry|wet|windy|sunny|cloudy|freezing|below|above|over|under|time|been|not|a|an|at|on|in|too|really|very|important|urgent|done|paid|finished|actually|only|just|now|from|for|cancell?ed|starting|ending|moved)\b)/g, "it's "]
];

// Lowercase, without greetings, politeness or sign-offs. `polite` marks a
// request phrased as a question ("can you…?"), which is still a request.
function assistantEverydayClean(raw){
  let text = assistantNormText(assistantNormalizeVoiceTypos(raw)).replace(/…/g, '...').replace(/\s+([,.!?])/g, '$1');
  for(const [re, to] of ASSISTANT_EVERYDAY_TYPOS)text = text.replace(re, to);
  text = text.replace(/\b(\d{1,3}) (?:more|extra) (minutes?|mins?|hours?)\b(?! (?:between|before|after|early|notice|of)\b)/g, '$1 $2 more');
  // "1/2 hour" and "1 1/2 hours" are lengths, never January 2.
  text = text.replace(/½/g, ' 1/2').replace(/\b(\d{1,2})(?: and)? +1\/2 (?=(?:hours?|hrs?|h)\b)/g, '$1.5 ').replace(/(?<![\d/])(1\/2|1\/4|3\/4) (?:of )?(?:an? )?(?:hours?|hr)\b/g, (_, part) => ({'1/2':'30','1/4':'15','3/4':'45'})[part] + ' minutes').trim();
  const question = /\?\s*$/.test(text);
  text = text.replace(/\b(days?|weeks?|months?|times?|minutes?|mins?|hours?) or so\b/g, '$1');
  text = text.replace(/[\s.!?]+$/, '').trim().replace(/^whenever (?=(?:during|in|on) )/, '');
  let polite = false, before;
  const out = {also:false, and:false, correction:false};
  if(/^try (?:for|to (?:do|have|get|go)(?: (?:it|this))?|and do (?:it|this))\b/.test(text)){out.soft = true; text = text.replace(/^try (?:for|to (?:do|have|get|go)(?: (?:it|this))?|and do (?:it|this)) ?/, '');}
  if(/^if possible,? |,? if possible$/.test(text)){out.soft = true; text = text.replace(/^if possible,? |,? if possible$/, '');}
  do{
    before = text;
    text = text.replace(/^(?:hey|hi|hello|yo|ok(?:ay)?|so|um+|uh+|hmm+|well|alright|please|pls|yeah|yes|oh|tings)\b[,.!]*\s+(?=\S)/, '');
    text = text.replace(/^(?:(?:can|could|would|will|may) (?:you|u|we)|(?:can|could|may) (?:i|we)(?= .* instead$)|(?:can|could|may) i(?= (?:please |just )*(?:make|change|set|move|add|get|have|rename|switch|remove|push|snooze|pin|turn|split|break|bump|cut)\b))(?: please| pls)?(?: just)?\s+/, () => {polite = true; return '';});
    text = text.replace(/^(?:i think|i guess|i feel like|maybe|let's say)\s+/, '');
    text = text.replace(/^(?:i(?:'d| would) (?:like|love)(?: (?:you|it|this))? to|i (?:want|wanna|need|have|really want|really need|just want|only want|also want)(?: (?:you|it|this))? to|i wanna|i(?:'ve| have) got to|i(?:'m| am) (?:going to|gonna|trying to)|i'd like|i want)\s+(?=\S)/, match => {
      if(/\bonly want\b/.test(match))out.only = true;
      if(/\balso want\b/.test(match))out.also = true;
      return /\b(?:it|this)\b/.test(match) ? 'it to ' : '';
    });
    text = text.replace(/^(?:let's|lets|we should|we need to|i should|i must)\s+(?=\S)/, match => {if(/^let/.test(match))out.lets = true; return '';});
    text = text.replace(/^(?:and|also|then|plus)\b,?\s+(?=\S)/, match => {out.also = true; if(!/also/.test(match))out.and = true; return '';});
    text = text.replace(/^(?:no(?: wait)?,|no(?= \d| (?:the|at|in|make|it's|i meant|i said) )|no wait|wait,?|nope,?|actually,?|sorry,?|oops,?|i mean,?|or rather,?|rather,|make that|scratch that,)\s+(?=\S)/, () => {out.correction = true; return '';});
    text = text.replace(/(?<!\b(?:is|are|be))(?<!'s)[,\s]+(?:please|pls|thanks|thank you|thx|for now|from now on|going forward|moving forward|ok(?:ay)?|if you can|if that's ok|right now|for me|though|lol)$/, '');
    text = text.replace(/[\s,.!]+$/, '');
  }while(text !== before && text);
  return {text, question, polite, ...out};
}

// The item's own name stands for "it" where it is plainly the subject.
function assistantEverydaySubject(text, ctx){
  const names = assistantEverydayAliases(ctx);
  if(!names.length)return text;
  const own = `(?:the |my |our )?(?:${names.map(assistantEverydayEscape).join('|')})(?: habit| task| event| meeting)?`;
  return text
    .replace(new RegExp(`\\b(tomorrow|today|yesterday|tonight|\\w+day)'?s (?:${names.map(assistantEverydayEscape).join('|')})(?=$| )`), "$1's one")
    .replace(new RegExp(`^((?:do|make|set|put|move|change|schedule|reschedule|snooze|pause|pin|unpin|hide|show|skip|repeat|have|rename|limit|log|mark|plan|cancel|start|stop|keep|call|push|delete|remove|share|duplicate|finish(?:ed)?|did) )${own}(?=$|[ ,])`), '$1it')
    .replace(new RegExp(`^${own} (?=(?:is|should|needs?|has|takes?|happens?|on|only|at|every|for|starts?|ends?|to|can|will|after|before|in the)\\b)`), 'it ');
}

// The short names people use: "rent" for Pay rent, "the dentist" for Dentist.
function assistantEverydayAliases(ctx){
  const name = assistantNormText(ctx.session.source?.name || '').replace(/[^\p{L}\p{N}' ]+/gu, ' ').trim(), words = name.split(/\s+/);
  const out = [name], rest = name.replace(/^(?:pay|buy|take|do|get|go to|make|clean|call|see|visit|finish|submit|send|book|renew|return|pick up|water|feed|wash|practice|study)(?: the| my| a| for)? /, '');
  if(rest !== name)out.push(rest);
  const first = name.match(/^(.+?) (?:with|at|for|and|to|in|on) /);
  if(first)out.push(first[1]);
  if(words.length === 2)out.push(words[1]);
  const taken = new Set([...ctx.places.map(place => place.name), ...load().filter(item => item.hid !== ctx.session.source?.hid).map(item => item.name), ...(ctx.settings.topics || [])].map(assistantNormText));
  return [...new Set(out)].filter(value => value.length > 2 && !taken.has(value) && !/^(?:time|day|days|week|month|today|tomorrow|morning|evening|night|noon|work|home|weekly|daily|monthly|one|two|three|run|\d+|(?:sun|mon|tues|wednes|thurs|fri|satur)days?)$/.test(value));
}

// ── value readers ──────────────────────────────────────────────────────────
function assistantEverydayNumber(text){
  const value = String(text || '').trim();
  if(/^an?$/.test(value))return 1;
  const word = {once:1, twice:2, thrice:3, other:2, second:2, third:3, fourth:4, fifth:5}[value];
  return word != null ? word : assistantParseNumberPhrase(value);
}

// "5" is 5pm and "9" is 9am unless the wording or the item's own hours say
// otherwise. The review shows the result before anything is saved.
function assistantEverydayClock(text, hint){
  let s = String(text || '').trim().replace(/ish$/, '').replace(/^at /, '').replace(/(\d)\.(\d{2})/, '$1:$2').trim();
  if(!s)return null;
  const wordy = s.match(new RegExp(`^(${ASSISTANT_EVERYDAY_HOUR})(?: (fifteen|thirty|forty[- ]five))?(?=$| |am|pm)(.*)$`));
  if(wordy)s = `${assistantParseNumberPhrase(wordy[1])}${wordy[2] ? ':' + {fifteen:'15', thirty:'30'}[wordy[2]] || ':45' : ''}${wordy[3]}`.replace(/undefined/, '45');
  s = s.replace(/ o'?clock/, '').trim();
  if(/am$|pm$|noon|midday|midnight|in the |at night/.test(s)){
    const half = s.match(/^(half past|quarter past|quarter to) (\d{1,2}|[a-z]+)(.*)$/);
    if(half && /^\d/.test(half[2]))s = `${half[1]} ${half[2]}${half[3]}`;
    return assistantParseClock(s);
  }
  const spoken = s.match(/^(half past|quarter past|quarter to) (\d{1,2}|[a-z]+)$/);
  if(spoken){
    const h = /^\d/.test(spoken[2]) ? Number(spoken[2]) : assistantParseNumberPhrase(spoken[2]);
    if(!h || h > 12)return null;
    const base = assistantEverydayClock(String(h), hint);
    return base == null ? null : (base + (spoken[1] === 'half past' ? 30 : spoken[1] === 'quarter past' ? 15 : -15) + 1440) % 1440;
  }
  const bare = s.match(/^(\d{1,2})(?::(\d{2}))?$/);
  if(!bare)return assistantParseClock(s);
  const h = Number(bare[1]), m = Number(bare[2] || 0);
  if(m > 59 || h > 23 || h === 0 && !bare[2])return null;
  if(h > 12 || h === 0 || /^0/.test(bare[1]))return h * 60 + m;
  const pm = hint === 'pm' ? true : hint === 'am' ? false : h === 12 || h <= 6;
  return (h % 12) * 60 + m + (pm ? 720 : 0);
}

function assistantEverydayBusy(ctx, pattern){
  const row = (ctx.settings.blockedTimes || []).find(block => block && pattern.test(String(block.label || ''))
    && Number.isFinite(block.start) && Number.isFinite(block.end) && !block.startAnchor && !block.endAnchor);
  return row ? {start:row.start, end:row.end} : null;
}

const assistantEverydayOpen = (start, end) => ({
  start:start == null ? {kind:'unset'} : {kind:'clock', minutes:start, clock:assistantClockLabel(start)},
  end:end == null ? {kind:'unset'} : {kind:'clock', minutes:end % 1440, clock:assistantClockLabel(end % 1440)}
});

// Named parts of the day. Work and sleep use the person's own busy times when
// they have saved them.
function assistantEverydayPart(phrase, ctx){
  const s = phrase.replace(/^(?:only |sometime |any ?time |right |just |maybe )+/, '').replace(/^(?:in|during|for|on|over|at|while it's|when it's) (?:the )?/, '').replace(/^the /, '').replace(/ (?:hours|time|only)$/, '');
  const side = phrase.match(/^(?:right |just |any ?time |sometime )?(before|after)(?: i| the| my)? (.+)$/);
  const work = assistantEverydayBusy(ctx, /\b(?:work|office|job|shift)\b/i) || {start:540, end:1020};
  const sleep = assistantEverydayBusy(ctx, /\b(?:sleep|bed)/i);
  if(side || /^when i (?:get|wake)|^as soon as/.test(phrase)){
    const edge = side ? side[1] : 'after', what = side ? side[2] : phrase.replace(/^(?:when|as soon as) i /, '');
    const before = edge === 'before';
    if(/^(?:work|the office|school|class|i start work|going to work|leave for work)$/.test(what))
      return /school|class/.test(what) ? (before ? assistantEverydayOpen(null, 480) : assistantEverydayOpen(900, null))
        : before ? assistantEverydayOpen(null, work.start) : assistantEverydayOpen(work.end, null);
    if(/^(?:i )?get (?:home|back|off work|home from (?:work|the office))$/.test(what) && !before)return assistantEverydayOpen(work.end, null);
    if(/^(?:bed|bedtime|sleep|sleeping|going to (?:bed|sleep)|i? ?go to (?:bed|sleep))$/.test(what) && before){
      const end = sleep ? (sleep.start === 0 ? 1440 : sleep.start) : 1380;
      return end >= 1140 ? assistantEverydayOpen(end - 120, end) : assistantEverydayOpen(1200, 1440);
    }
    if(/^(?:waking up|wake up|i? ?wake up|getting up|get up)$/.test(what) && !before){
      const wake = sleep && sleep.end >= 180 && sleep.end <= 720 ? sleep.end : 420;
      return assistantEverydayOpen(wake, wake + 120);
    }
    const meal = {breakfast:[480, 510, 660], lunch:[720, 810, 1020], dinner:[1080, 1140, 1320], supper:[1080, 1140, 1320]}[what];
    if(meal)return before ? assistantEverydayOpen(null, meal[0]) : assistantEverydayOpen(meal[1], meal[2]);
    if(/^dark$/.test(what))return assistantParseWindowFromText(before ? 'before sunset' : 'after sunset', true);
    return null;
  }
  if(/^(?:first thing(?: in the morning)?|bright and early)$/.test(s)){
    const wake = sleep && sleep.end >= 180 && sleep.end <= 720 ? sleep.end : 360;
    return assistantEverydayOpen(wake, wake + 120);
  }
  if(/^(?:lunch|lunch ?break|my lunch(?: break)?|midday)$/.test(s))return assistantEverydayOpen(720, 840);
  if(/^(?:the )?(?:day|daytime|whenever during the day)$/.test(s))return assistantEverydayOpen(480, 1080);
  if(/^(?:daylight|light(?: out)?|sunny hours)$/.test(s))return assistantParseWindowFromText('from sunrise to sunset', true);
  if(/^mid-?mornings?$/.test(s))return assistantEverydayOpen(540, 660);
  if(/^late mornings?$/.test(s))return assistantEverydayOpen(600, 720);
  if(/^early afternoons?$/.test(s))return assistantEverydayOpen(720, 900);
  if(/^late afternoons?$/.test(s))return assistantEverydayOpen(900, 1080);
  if(/^early evenings?$/.test(s))return assistantEverydayOpen(1020, 1140);
  if(/^late (?:at )?nights?$/.test(s))return assistantEverydayOpen(1260, 1440);
  if(/^work(?:ing)?$/.test(s) || /^(?:at|during) work$/.test(phrase))return null;
  return assistantParseWindowFromText(s, true);
}

function assistantEverydayDays(text){
  const s = text.replace(/\bweds\b/g, 'wed').replace(/\b(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)s\b/g, '$1').replace(/\bthur\b/g, 'thu')
    .replace(/\s*[/&]\s*/g, ', ');
  if(/^m ?w ?f$/.test(s))return [1,3,5];
  if(/^t ?(?:th|r)$/.test(s))return [2,4];
  const days = assistantNormalizeWeekdaysArg(s);
  if(days?.length)return days;
  const found = [...s.matchAll(new RegExp(`\\b(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`, 'g'))].map(match => ASSISTANT_WEEKDAY_NAMES[match[0]]);
  return found.length ? [...new Set(found)].sort((a, b) => a - b) : null;
}

// Whole date phrases. A month and day without a year mean the next one, and
// "the 25th" means the next 25th.
function assistantEverydayDate(text, ctx){
  let s = text.replace(/^(?:the )?(?=\S)/, '').replace(/^(?:this coming|coming|this) (?=(?:sun|mon|tue|wed|thu|fri|sat))/, '').trim();
  const base = assistantDayBase(ctx.now), today = new Date(base);
  if(/^(?:today|tonight)$/.test(s))return base;
  const future = ts => ts == null ? null : ts >= base ? ts : (() => {const d = new Date(ts); d.setFullYear(d.getFullYear() + 1); return d.getTime();})();
  const onDay = day => {
    if(!(day >= 1 && day <= 31))return null;
    for(let i = 0; i < 12; i += 1){
      const d = new Date(today.getFullYear(), today.getMonth() + i, day);
      if(d.getDate() === day && d.getTime() >= base)return d.getTime();
    }
    return null;
  };
  let m = s.match(/^(\d{1,2})(?:st|nd|rd|th)(?: of (this|next) month)?$/);
  if(m && !m[2])return onDay(Number(m[1]));
  if(m){const d = new Date(today.getFullYear(), today.getMonth() + (m[2] === 'next' ? 1 : 0), Number(m[1])); return d.getDate() === Number(m[1]) ? d.getTime() : null;}
  if(/^(?:first|1st)(?: of (?:the|next) month)?$/.test(s))return onDay(1);
  m = s.match(/^(second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[- ]\w+|thirtieth|thirty[- ]first)$/);
  if(m)return onDay(assistantParseOrdinal(m[1]));
  m = s.match(/^(?:sun|mon|tues?|wednes|wed|thurs?|fri|satur|sat)(?:day)?,? (?:the )?(.*\d.*)$/);
  if(m)return assistantEverydayDate(m[1], ctx);
  if(/^(?:next|the following) weekend$/.test(s))return assistantAddCalendarDays(assistantUpcomingWeekday(6, ctx.now, false), 7);
  if(/^(?:the )?weekend$/.test(s))return assistantUpcomingWeekday(6, ctx.now, false);
  if(/^end of (?:the |this )?year$/.test(s))return new Date(today.getFullYear(), 11, 31).getTime();
  if(/^end of next month$/.test(s))return new Date(today.getFullYear(), today.getMonth() + 2, 0).getTime();
  if(/^(?:beginning|start) of next month$/.test(s))return new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime();
  if(/^(?:beginning|start) of next week$/.test(s))return assistantUpcomingWeekday(1, ctx.now, true);
  if(/^end of (?:the |today|day)(?: day)?$/.test(s))return base;
  m = s.match(new RegExp(`^(${ASSISTANT_EVERYDAY_NUMBER}) (days?|weeks?|months?) from (?:now|today)$`)) || s.match(new RegExp(`^in (?:a |about )?(${ASSISTANT_EVERYDAY_NUMBER}|couple(?: of)?|few) (days?|weeks?|months?)$`));
  if(m){
    const n = /^couple/.test(m[1]) ? 2 : m[1] === 'few' ? 3 : assistantEverydayNumber(m[1]);
    return assistantCalendarOffset(`in ${n} ${m[2]}`, ctx.now);
  }
  m = s.match(new RegExp(`^a week from (today|tomorrow|${ASSISTANT_WEEKDAY_TOKEN})$`));
  if(m)return assistantAddCalendarDays(m[1] === 'today' ? base : assistantParseDue(m[1], ctx.now), 7);
  // A bare weekday is the next one, never today.
  if(new RegExp(`^${ASSISTANT_EVERYDAY_DAY}$`).test(s))return assistantEverydayDateOrDay(s, ctx);
  return /\d{4}/.test(s) ? assistantParseDue(s, ctx.now) : future(assistantParseDue(s, ctx.now));
}
const ASSISTANT_EVERYDAY_DATE = `(?:today|tonight|(?:the )?day after tomorrow|tomorrow|(?:this |next |this coming )${ASSISTANT_EVERYDAY_DAY}|(?:this |next |the )?weekend|next (?:week|month)|(?:the )?(?:end|beginning|start) of (?:the |this |next )?(?:day|week|month|year)|${ASSISTANT_EVERYDAY_MONTH} (?:the )?\\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|(?:the )?\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${ASSISTANT_EVERYDAY_MONTH}(?:,? \\d{4})?|(?:the )?\\d{1,2}(?:st|nd|rd|th)(?: of (?:this|next) month)?|the (?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[- ]\\w+|thirtieth|thirty[- ]first)|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|in (?:a |about )?(?:${ASSISTANT_EVERYDAY_NUMBER}|couple(?: of)?|few) (?:days?|weeks?|months?)|${ASSISTANT_EVERYDAY_NUMBER} (?:days?|weeks?|months?) from (?:now|today)|a week from (?:today|tomorrow|${ASSISTANT_EVERYDAY_DAY}))`;

// ── saved names ────────────────────────────────────────────────────────────
const ASSISTANT_EVERYDAY_PLACE_KINDS = [
  [/^(?:home|house|my place|my house|the house|apartment|flat)$/, /\b(?:home|house|apartment|flat)\b/i],
  [/^(?:work|office|workplace|job)$/, /\b(?:work|office|hq|headquarters)\b/i],
  [/^(?:gym|fitness (?:center|club))$/, /\b(?:gym|fitness|crossfit|ymca|sports? cent(?:er|re)|health club)\b/i],
  [/^park$/, /\bpark\b/i], [/^(?:store|shop|supermarket|grocery store|grocery|market)$/, /\b(?:store|shop|market|grocer\w*|supermarket|mart)\b/i],
  [/^(?:school|campus|class|university|college|uni)$/, /\b(?:school|campus|university|college)\b/i],
  [/^library$/, /\blibrary\b/i], [/^(?:mosque|masjid)$/, /\b(?:mosque|masjid)\b/i], [/^church$/, /\bchurch\b/i], [/^(?:cafe|coffee shop)$/, /\b(?:cafe|café|coffee)\b/i],
  [/^pool$/, /\bpool\b/i], [/^beach$/, /\bbeach\b/i], [/^(?:pharmacy|drugstore)$/, /\b(?:pharmacy|drug ?store|cvs|walgreens)\b/i], [/^(?:clinic|hospital|doctor's|doctors)$/, /\b(?:clinic|hospital|medical|doctor)\b/i]
];
function assistantEverydayPlace(text, ctx){
  const want = String(text || '').trim().replace(/^(?:the|my|our|a) /, '').replace(/[.,!?]+$/, '');
  if(!want)return null;
  const names = ctx.places.map(place => ({place, name:assistantNormText(place.name)}));
  const exact = names.filter(row => row.name === want || row.name === `the ${want}`);
  if(exact.length === 1)return exact[0].place;
  const kind = ASSISTANT_EVERYDAY_PLACE_KINDS.find(([said]) => said.test(want));
  const rows = names.filter(row => kind ? kind[1].test(row.name) : want.length >= 3 && new RegExp(`\\b${assistantEverydayEscape(want)}\\b`).test(row.name));
  if(rows.length === 1)return rows[0].place;
  if(kind || rows.length)return null;
  const loose = assistantFocusMatchCatalog(ctx.places, want);
  return loose.ok && want.length >= 5 ? loose.item : null;
}
// Alternation of every way a saved place can be said here, longest first.
// One saved name inside a message made only of framing words. Any word outside
// the frame ("Home Annex", "not Home") leaves the message to the other readers.
function assistantEverydayFramed(t, list, topic, extra){
  if(!topic.test(t))return null;
  const rows = list.map(item => ({item, name:assistantNormText(item.name)})).filter(row => row.name && new RegExp(`(?:^|[^\\p{L}\\p{N}])${assistantEverydayEscape(row.name)}(?:$|[^\\p{L}\\p{N}])`, 'u').test(t)).sort((a, b) => b.name.length - a.name.length);
  if(!rows.length || rows.slice(1).some(row => !rows[0].name.includes(row.name)))return null;
  const rest = t.replace(rows[0].name, ' ').replace(/[“”"',.!]+(?=\s|$)|(?<=^|\s)[“”"',]+/g, ' ');
  const frame = new RegExp(`^(?:the|its|my|this|that|it|item|item's|habit|task|event|activity|card|one|saved|use|using|choose|pick|select|set|make|put|assign|apply|add|include|change|switch|update|to|as|for|in|on|at|of|a|an|is|be|with|i|want|you|could|can|please|place|places|location|locations|venue|${extra})$`);
  return rest.split(/\s+/).filter(Boolean).every(word => frame.test(word)) ? rows[0].item : null;
}
function assistantEverydayPlaceSource(ctx){
  const said = new Set();
  for(const place of ctx.places){
    const name = assistantNormText(place.name);
    if(!name)continue;
    said.add(name);
    for(const word of name.split(/[^\p{L}\p{N}']+/u))if(word.length >= 4 && assistantEverydayPlace(word, ctx) === place && !/^(?:morning|evening|night|week|month|high|early|late|first|last|time)$/.test(word))said.add(word);
  }
  for(const word of ['home','house','my place','apartment','work','office','gym','park','store','supermarket','grocery store','school','campus','library','mosque','masjid','church','cafe','coffee shop','pool','beach','pharmacy','clinic'])
    if(assistantEverydayPlace(word, ctx))said.add(word);
  return [...said].sort((a, b) => b.length - a.length).map(assistantEverydayEscape).join('|');
}

function assistantEverydayOtherItem(text, ctx){
  const want = String(text || '').trim().replace(/^(?:the|my|our|i|i do|i go to(?: the)?|doing|going to(?: the)?) /, '').replace(/^(?:the|my) /, '').replace(/ (?:habit|task|event)$/, '');
  if(want.length < 2)return null;
  const rows = (typeof load === 'function' ? load() : []).filter(item => item && item.name && item.hid !== ctx.session.targetId)
    .map(item => ({item, name:assistantNormText(item.name)}));
  const exact = rows.filter(row => row.name === want);
  if(exact.length)return exact.length === 1 ? exact[0].item : null;
  const part = want.length >= 4 ? rows.filter(row => new RegExp(`\\b${assistantEverydayEscape(want)}\\b`).test(row.name)) : [];
  return part.length === 1 ? part[0].item : null;
}

// ── value phrases ──────────────────────────────────────────────────────────
// Each entry reads one phrase at the current position. The reader decides; a
// null result lets a shorter or different phrase try the same words.
function assistantEverydayPhrases(ctx){
  if(ctx.phrases)return ctx.phrases;
  const N = ASSISTANT_EVERYDAY_NUMBER, C = ASSISTANT_EVERYDAY_CLOCK, D = ASSISTANT_EVERYDAY_DAY;
  const unit = {day:1, week:7, fortnight:14, month:30, quarter:91, year:365};
  const per = word => unit[word.replace(/s$/, '')];
  const rows = [];
  const add = (source, read) => rows.push({re:new RegExp(`(?:${source})(?=$|[\\s,;.])`, 'y'), read});
  const freq = (times, days) => times >= 1 && times <= 30 && days >= 1 ? {t:'freq', times, days} : null;
  const cap = '(?:(?:at most|at least|no more than|not more than|max(?:imum)?(?: of)?|min(?:imum)?(?: of)?|up to|only|just|about|around|(?:limit|cap)(?: (?:it|this))?(?: of| to| at)?|a limit of) )?';

  add(`(${cap})(once|twice|thrice|${N}(?: ?x| times?)?) ?(?:a|an|per|each|every|in a|/) ?(?:(${N}|other|second|third) )?(days?|weeks?|months?|quarters?|years?|fortnights?)(?: max(?:imum)?| at most| tops)?`, m => {
    const count = assistantEverydayNumber(m[2].replace(/ ?(?:x|times?)$/, ''));
    const mult = m[3] ? assistantEverydayNumber(m[3]) : 1;
    const out = count && mult ? freq(count, per(m[4]) * mult) : null;
    if(out && /at most|no more|max|limit|up to/.test(m[0]))out.cap = true;
    return out;
  });
  add(`(${cap})(${N}|once|twice)(?: ?x| times?)? (daily|weekly|monthly)`, m => {
    const out = freq(assistantEverydayNumber(m[2]), {daily:1, weekly:7, monthly:30}[m[3]]);
    if(out && /at most|no more|max|limit|up to/.test(m[0]))out.cap = true;
    return out;
  });
  add(`(${cap})(${N}) days? (?:a|per|each|every|out of the) (week|month)`, m => freq(assistantEverydayNumber(m[2]), per(m[3])));
  add('(?:every|each) (\\d{1,2})(?:st|nd|rd|th) (day|week|month)', m => freq(1, per(m[2]) * Number(m[1])));
  add(`(?:every|each) (${N}|other|second) hours?`, m => {
    const hours = assistantEverydayNumber(m[1]);
    return hours >= 1 && hours <= 24 ? {t:'hourly', hours} : null;
  });
  add(`(?:every|each) (?:(${N}|other|second|third|single) )?(days?|weeks?|months?|quarters?|years?|fortnights?)`, m =>
    freq(1, per(m[2]) * (m[1] && m[1] !== 'single' ? assistantEverydayNumber(m[1]) : 1)));
  add('(?:daily|weekly|fortnightly|bi-?weekly|monthly|quarterly|yearly|annually|nightly)', m => {
    const out = freq(1, {daily:1, nightly:1, weekly:7, fortnightly:14, biweekly:14, 'bi-weekly':14, monthly:30, quarterly:91, yearly:365, annually:365}[m[0]]);
    return m[0] === 'nightly' ? [out, {t:'window', window:assistantEverydayPart('at night', ctx)}] : out;
  });
  add('(?:every|each) (?:other|second|2nd) weekend', () => [freq(1, 14), {t:'days', days:[0,6]}]);
  add('(?:on )?alternat(?:e|ing) (days|weeks)', m => freq(1, m[1] === 'days' ? 2 : 14));
  add('(?:every|each) (morning|afternoon|evening|night)', m => [freq(1, 1), {t:'window', window:assistantEverydayPart(`in the ${m[1]}`, ctx)}]);

  const dayList = `(?:weekdays?|weekends?|${D})(?: ?(?:,? (?:and|or|through|thru|to)|,|/|&|-|–) ?(?:on )?(?:weekdays?|weekends?|${D}))*`;
  add(`(?:only )?(?:on |every |each |all )?(?:the )?(${dayList})(?: only)?`, m => {
    const days = assistantEverydayDays(m[1]);
    if(!days)return null;
    const every = /(?:^|\s)(?:every|each|all) /.test(m[0]), single = days.length === 1 || /^weekend$/.test(m[1]);
    const plural = /(?:days|ends|(?:sun|mon|tue|wed|thu|fri|sat)s)\b/.test(m[1]);
    if(single && !every && !plural && !/only/.test(m[0]))return {t:'day', day:days[0], text:m[1]};
    return {t:'days', days, every};
  });
  add('m ?w ?f|t ?(?:th|r)', m => ({t:'days', days:assistantEverydayDays(m[0])}));

  // Monthly days.
  const nth = '(?:first|second|third|fourth|last|1st|2nd|3rd|4th)';
  add(`(?:on )?(?:the |every )?${nth}(?: (?:and|,|&) (?:the )?${nth})* (?:${D})(?: (?:of|in) (?:the|each|every) month| (?:each|every|a) month)?`, m => {
    const rules = assistantParseOrdinalWeekdays(m[0].replace(/^on /, '').replace(/^(?:the|every) /, '').replace(/ (?:of|in) (?:each|every) month| (?:each|every|a) month/, '').replace(/ (?:of|in) the month/, '') + ' of the month');
    return rules?.length ? {t:'ordinal', rules, bare:!/month/.test(m[0])} : null;
  });
  add('(?:on )?(?:the )?last day of (?:the|each|every) month', () => ({t:'lastday'}));
  add('(?:on |from )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? ?(?:to|through|thru|until|-|–) ?(?:the )?(\\d{1,2})(?:st|nd|rd|th)(?: (?:of|in) (?:the|each|every) month| (?:each|every|a) month)', m => {
    const from = Number(m[1]), to = Number(m[2]);
    return ctx.kind === 'habit' && from >= 1 && from < to && to <= 31 ? {t:'monthdays', days:Array.from({length:to - from + 1}, (_, i) => from + i)} : null;
  });
  add('(?:on |at |in |near |around |towards? )?(?:the )?(start|beginning|end|middle|first week|last week) of (?:the|each|every) month', m =>
    ctx.kind === 'task' && /the month/.test(m[0]) ? null : ({t:'monthdays', word:m[1], days:{start:[1,2,3,4,5], beginning:[1,2,3,4,5], end:[25,26,27,28,29,30,31], middle:[13,14,15,16,17], 'first week':[1,2,3,4,5,6,7], 'last week':[25,26,27,28,29,30,31]}[m[1]]}));
  add(`(?:on )?(?:the )?(\\d{1,2}(?:st|nd|rd|th)|first|fifteenth)(?: ?(?:,|and|&|or) ?(?:the )?(?:\\d{1,2}(?:st|nd|rd|th)|first|fifteenth))*(?: (?:of|in) (?:the|each|every) month| (?:each|every|a) month)`, m => {
    const days = assistantParseMonthDays(m[0].replace(/^on /, '').replace(/ (?:of|in) (?:the|each|every) month| (?:each|every|a) month/, '').replace(/\bthe /g, '').replace(/\bfifteenth\b/g, '15th').replace(/\bfirst\b/g, '1st'));
    return days?.length ? {t:'monthdays', days} : null;
  });

  add('(?:on )?(?:the )?(?:\\d{1,2}(?:st|nd|rd|th)|first|fifteenth)(?: ?(?:,|and|&|or) ?(?:the )?(?:\\d{1,2}(?:st|nd|rd|th)|first|fifteenth))+', m => {
    const days = ctx.kind === 'habit' && assistantParseMonthDays(m[0].replace(/^on /, '').replace(/\bthe /g, '').replace(/\bfifteenth\b/g, '15th').replace(/\bfirst\b/g, '1st'));
    return days?.length ? {t:'monthdays', days} : null;
  });

  // Hours. A bare number is a clock only after a word that makes it one.
  const hint = tail => tail && /\b(?:tonight|evening|night|pm)\b/.test(tail) ? 'pm' : tail && /\b(?:morning|am)\b/.test(tail) ? 'am' : ctx.hint;
  add(`(?:(?:only )?(?:from|between|for) )?(${C})( ?(?:-|–|to|til|till|until|and|through) ?)(${C})`, (m, rest) => {
    const led = /\b(?:from|between) /.test(m[0]);
    if(/and/.test(m[2]) && !/between /.test(m[0]))return null;
    const explicit = /am|pm|noon|midnight|morning|afternoon|evening|night|:/;
    if(!led && !explicit.test(m[1] + m[3]) && !/\d ?(?:-|–|to|til|till|until) ?\d/.test(m[0]))return null;
    if(!led && !explicit.test(m[1] + m[3]) && /^\s*(?:times?|x|min|hour|day|week)/.test(rest))return null;
    const tail = m[3].match(/(am|pm)|(morning|afternoon|evening|night)/), marked = explicit.test(m[1].replace(/:/g, ''));
    let end = assistantEverydayClock(m[3], hint(rest)), start;
    if(!marked && tail){
      const sameHalf = assistantEverydayClock(`${m[1].trim()}${tail[1] || (tail[2] === 'morning' ? 'am' : 'pm')}`);
      start = sameHalf != null && end != null && sameHalf < (end || 1440) ? sameHalf : assistantEverydayClock(`${m[1].trim()}am`);
    }else start = assistantEverydayClock(m[1], hint(rest));
    if(start == null || end == null)return null;
    if(!tail && !/noon|midnight/.test(m[3]) && end <= start && end + 720 < 1440 + 1 && end < 720)end += 720;
    return start === end ? null : {t:'window', window:assistantEverydayOpen(start, end), range:true, start, end};
  });
  add(`(?:only |any ?time |not |sometime )?(after|from|no earlier than|not before|not until|past|starting (?:at|from)|starts? (?:at|from)|beginning at) (${C})(?: (?:onwards?|or later|and later|at the earliest))?`, (m, rest) => {
    if(/^not (?:after|from|past|starting|beginning)/.test(m[0]))return null;
    const at = assistantEverydayClock(m[2], hint(rest));
    if(at == null || !/(?:am|pm|:|noon|midnight|o'?clock|morning|afternoon|evening|night)/.test(m[2]) && /^\s*(?:min|hour|day|week|month|time|more)/.test(rest))return null;
    return /^start|^beginning/.test(m[1]) ? {t:'at', at} : {t:'window', window:assistantEverydayOpen(at, null)};
  });
  add(`(?:only |any ?time |sometime |done |finished )?(before|by|until|till|til|up to|no later than|not after|not later than|ending (?:at|by)|ends? (?:at|by)|finish(?:ed)? by) (${C})(?: at the latest)?`, (m, rest) => {
    const at = assistantEverydayClock(m[2], hint(rest));
    if(at == null || !/(?:am|pm|:|noon|midnight|o'?clock|morning|afternoon|evening|night)/.test(m[2]) && /^\s*(?:min|hour|day|week|month|time|more)/.test(rest))return null;
    return {t:'window', window:assistantEverydayOpen(null, at), by:true, end:at};
  });
  add(`(?:only )?(at|around|about|roughly|approximately|exactly at|at exactly|at around|at about|for) (${C})( sharp| exactly| on the dot| or so)?`, (m, rest) => {
    const marked = /(?:am|pm|:|noon|midnight|o'?clock|half past|quarter|in the|at night)/.test(m[2]);
    if(/^(?:only )?(?:around|about|roughly|approximately|for) /.test(m[0]) && !marked)return null;
    if(!marked && /^\s*(?:min|hour|day|week|month|time|more|percent|%)/.test(rest))return null;
    const at = assistantEverydayClock(m[2], hint(rest));
    return at == null ? null : /around|about|roughly|approx|or so|ish/.test(m[0]) ? {t:'around', at} : {t:'at', at, exact:/exactly|sharp|on the dot/.test(m[0])};
  });
  add(`(${C})( sharp| exactly)?`, m => {
    if(!/(?:am|pm|noon|midnight|\d:\d\d|o'?clock|half past|quarter (?:past|to))/.test(m[1]))return null;
    const at = assistantEverydayClock(m[1], ctx.hint);
    return at == null ? null : /ish/.test(m[1]) ? {t:'around', at} : {t:'at', at, bare:true, exact:Boolean(m[2])};
  });
  add(`(?:any ?time )?(?:(?:right |just )?(?:before|after) (?:i |the |my )?(?:work|school|class|bed|bedtime|sleep|sleeping|going to (?:bed|sleep|work)|go to (?:bed|sleep)|waking up|wake up|getting up|get up|breakfast|lunch|dinner|supper|dark|get home from (?:work|the office)|get home|get back|get off work)|when i (?:get (?:home|back|off work|home from work)|wake up)|as soon as i (?:get (?:home|back)|wake up)|first thing(?: in the morning)?|bright and early|(?:over |during |at |in )?(?:my )?lunch(?: ?time| ?break)?|(?:only )?(?:while|when) it's (?:light(?: out)?|daylight)|(?:in|during)? ?(?:the )?daylight(?: hours)?|during the day|in the daytime|overnight)`, m => {
    const window = assistantEverydayPart(m[0].trim().replace(/^lunch ?time$/, 'lunch').replace(/^(over|during|at|in) (?:my )?lunch.*$/, 'lunch'), ctx);
    return window ? {t:'window', window, named:m[0].trim()} : null;
  });
  add('(?:only )?(?:(?:in|during|on|for) )?(?:the )?(?:early |late |mid-?)?(?:mornings?|afternoons?|evenings?|nights?)(?: only| hours| time)?|(?:only )?(?:late )?at night(?:time)?|(?:only )?nighttime|(?:only )?this (?:morning|afternoon|evening)', m => {
    const text = m[0].trim().replace(/^only /, '').replace(/ only$/, '');
    if(/^this /.test(text))return [{t:'date', ts:assistantDayBase(ctx.now), text:'today'}, {t:'window', window:assistantEverydayPart(`in the ${text.slice(5)}`, ctx)}];
    const window = assistantEverydayPart(text, ctx);
    return window ? {t:'window', window, part:true} : null;
  });
  add(`(?:${assistantSpokenQuantitySource()} )?(?:before|after|at|around|from|until|till|between) (?:the )?(?:${ASSISTANT_ANCHOR_WORD})(?: prayer| time| salah)?(?: (?:to|until|till|and) (?:the )?(?:${ASSISTANT_ANCHOR_WORD}|${C})(?: prayer)?)?`, m => {
    let text = m[0].replace(/ the /g, ' ');
    if(/^(?:at|around) /.test(text) && !/noon/.test(text)){
      const start = assistantParseEndpointPhrase(text.replace(/^(?:at|around) /, ''));
      return start?.kind === 'anchor' ? {t:'window', window:{start, end:{...start, offsetMin:(start.offsetMin || 0) + 60}}} : null;
    }
    const window = assistantParseWindowFromText(text, true);
    return window ? {t:'window', window} : null;
  });
  add('(?:at )?any ?time(?: of (?:the )?day| works| is fine| is ok(?:ay)?)?|whenever|all day(?: long)?|no (?:set )?time (?:limit|restriction)s?', () => ({t:'anytime'}));
  add('(?:on )?any day(?: (?:of the week|works|is fine|is ok(?:ay)?))?', () => ({t:'anyday'}));

  // Lengths.
  add(`(?:(?:for|about|around|roughly|approximately|like|only|just|say|maybe|a) )*(${ASSISTANT_EVERYDAY_DUR})(?: long| each(?: time| session| day)?| a session| per session| sessions?| or so| of (?:it|this)| is (?:enough|plenty|fine))*`, m => {
    const text = m[1].replace(/^(?:a )?couple (?:of )?hours$/, '2 hours').replace(/^hour and a half$/, 'an hour and a half').replace(/^(\d{1,2}) ?h(?:ours?|rs?)? ?(?:and )?(\d{1,2}) ?(?:m(?:in(?:ute)?s?)?)?$/, '$1 hours $2 minutes')
      .replace(/^three quarters of an hour$/, '45 minutes').replace(/^(?:an?|one) hour and (\d{1,2}) min(?:ute)?s?$/, '1 hours $1 minutes').replace(/^an? (?=min)/, '1 ').replace(/-/g, ' ');
    const minutes = assistantParseDuration(text);
    return minutes ? {t:'duration', minutes} : null;
  });

  // Dates.
  add(`(?:(?:by|before|due(?: (?:on|by))?|on|for|until|starting|no later than|this) )?(?:${ASSISTANT_EVERYDAY_DATE}|${D})(?: at the latest)?`, m => {
    const lead = m[0].match(/^(by|before|due(?: (?:on|by))?|on|for|until|starting|no later than|this) /)?.[1] || '';
    const text = m[0].slice(lead ? lead.length + 1 : 0).replace(/ at the latest$/, '');
    const plain = new RegExp(`^${D}$`).test(text);
    if(plain && /s$/.test(text) && !/^(?:tues|weds|thurs)$/.test(text))return null;
    if(plain && !/^(?:by|before|due|until|no later|this$)/.test(lead))return null;
    const ts = assistantEverydayDate(text.replace(/^weds$/, 'wed').replace(/^thurs$/, 'thu'), ctx);
    return ts == null ? null : {t:'date', ts, lead:lead === 'this' ? '' : lead, text:lead === 'this' ? `this ${text}` : text};
  });

  const place = assistantEverydayPlaceSource(ctx);
  if(place){
    add(`(?:only )?(?:at|in|from|near|by|to|inside) (?:the |my |our )?(${place})(?: (?:location|only))?(?: ?(?:,|or|and) (?:at |in )?(?:the |my |our )?(?:${place}))*`, m => {
      const ids = [...new Set([...m[0].matchAll(new RegExp(`(?:^|\\s)(?:the |my |our )?(${place})(?=$|[\\s,])`, 'g'))].map(hit => assistantEverydayPlace(hit[1], ctx)?.id).filter(Boolean))];
      return ids.length ? {t:'place', ids, near:/^(?:only )?near /.test(m[0])} : null;
    });
  }
  add('(?:do(?:ing)? (?:it|this) )?anywhere(?: (?:is fine|works|is ok(?:ay)?|i want|else))?|wherever(?: i am)?', () => ({t:'anywhere'}));
  ctx.phrases = rows;
  return rows;
}

// Read left to right, longest phrase first. Every leftover word must be a
// framing word.
function assistantEverydayTokens(text, ctx){
  const phrases = assistantEverydayPhrases(ctx);
  let budget = 4000;
  const walk = (pos, tokens, words) => {
    if((budget -= 1) < 0)return null;
    while(pos < text.length && /[\s,;:.]/.test(text[pos]))pos += 1;
    if(pos >= text.length)return {tokens, words};
    const rest = text.slice(pos), options = [];
    for(const phrase of phrases){
      phrase.re.lastIndex = pos;
      const match = phrase.re.exec(text);
      if(!match)continue;
      const value = phrase.read(match, text.slice(phrase.re.lastIndex));
      if(value && ![].concat(value).some(item => !item))options.push({end:phrase.re.lastIndex, value:[].concat(value)});
    }
    options.sort((a, b) => b.end - a.end);
    for(const option of options){
      const found = walk(option.end, tokens.concat(option.value), words);
      if(found)return found;
    }
    const word = rest.match(/^[^\s,;:]+/)?.[0].replace(/[.!?]+$/, '') || rest[0];
    const soft = /^(?:rather|prefer|preferably|preferred|ideally|ideal|best|liked?|love|better|favou?rite|nicest|easiest)$/.test(word);
    if(!soft && word !== 'or' && !ASSISTANT_EVERYDAY_FRAME.has(word))return null;
    return walk(pos + word.length, tokens, words.concat(word));
  };
  return walk(0, [], []);
}

function assistantEverydayMergeWindow(tokens){
  const windows = tokens.filter(token => token.t === 'window');
  if(windows.length < 2)return windows[0]?.window || null;
  if(windows.length !== 2)return null;
  const [a, b] = windows.map(token => token.window);
  const open = end => end.kind === 'unset';
  if(open(a.end) && open(b.start))return {start:a.start, end:b.end};
  if(open(b.end) && open(a.start))return {start:b.start, end:a.end};
  // "Every night before bed": both limits hold.
  if([a.start, a.end, b.start, b.end].some(point => point.kind !== 'clock' && point.kind !== 'unset'))return null;
  const from = Math.max(...[a, b].map(row => open(row.start) ? 0 : row.start.minutes)), to = Math.min(...[a, b].map(row => open(row.end) ? 1440 : row.end.minutes || 1440));
  return from < to ? assistantEverydayOpen(from || null, to) : null;
}

// Turn read phrases into settings for this kind of item.
function assistantEverydayAssemble(found, ctx, flags){
  const {tokens, words} = found;
  if(!tokens.length)return null;
  const has = type => tokens.some(token => token.t === type), get = type => tokens.find(token => token.t === type);
  const count = type => tokens.filter(token => token.t === type).length;
  if(/ week$/.test(get('monthdays')?.word || '') && has('day')){const at = tokens.findIndex(token => token.t === 'day'); tokens.splice(at, 1, {t:'days', days:[tokens[at].day]});}
  if(words.includes('or') && !(tokens.every(token => token.t === tokens[0].t) && ['days','day','place'].includes(tokens[0].t)))return null;
  if(count('day') > 1 && tokens.every(token => token.t === 'day'))tokens.splice(0, tokens.length, {t:'days', days:[...new Set(tokens.map(token => token.day))].sort((a, b) => a - b)});
  for(const type of ['freq','duration','date','at','around','ordinal','monthdays','day'])if(count(type) > 1)return null;
  if(count('days') > 1 && !words.includes('or') && !words.includes('and') )return null;
  const word = re => words.some(value => re.test(value));
  const soft = flags.soft || word(/^(?:rather|prefer|preferably|preferred|ideally|ideal|best|better|favou?rite|nicest|easiest|love|mostly|mainly)$/) || word(/^liked?$/) && word(/^(?:doing|do|this|it|to)$/) && !has('duration') && !has('freq');
  const moving = word(/^(?:move|moved|moving|push|shift|reschedule|rescheduled|change|changed|switch|switched)$/);
  const edits = [], out = {edits};
  const set = (field, value, extra) => edits.push({field, value, ...(extra || {})});
  const {record} = ctx;
  let kind = ctx.kind;
  // "On the 1st of every month" on a task repeats too.
  const monthly = kind === 'task' && !has('date') && (has('monthdays') || has('ordinal')) && /\b(?:every|each|a) month\b/.test(ctx.said || '') && !/^only\b/.test(ctx.said || '');
  const freq = get('freq') || (monthly ? {t:'freq', times:Math.min(30, (get('monthdays')?.days || get('ordinal')?.rules || [1]).length), days:30} : undefined), window = has('window') ? assistantEverydayMergeWindow(tokens) : null;
  if(has('window') && !window)return null;
  if(has('lastday'))return null;
  if(get('ordinal')?.bare && /\bevery (?:second|2nd|third|3rd|fourth|4th)\b/.test(ctx.session._everydayText?.toLowerCase() || ''))return null;
  if(word(/^(?:duration|length)$/) && !has('duration') || word(/^frequency$/) && !freq && !has('days') && !has('hourly'))return null;
  if(has('hourly')){
    // "Every 8 hours" is three times a day with that much time in between.
    if(kind !== 'habit' || record.type === 'zero' || freq || tokens.some(token => ['duration','at','around','date','day'].includes(token.t)))return null;
    const hours = get('hourly').hours, times = Math.floor(24 / hours);
    if(hours * 60 > MAX_MIN_GAP_MINUTES || times < 2)return {answer:'A habit can repeat up to every 12 hours. For once a day, say “every day”.'};
    const rhythm = assistantEverydayRhythm({times, days:1});
    if(!rhythm.ok)return {answer:rhythm.text};
    set('timesPerPeriod', rhythm.times); set('periodDays', rhythm.days); set('minGapMinutes', hours * 60);
  }

  if(has('anywhere')){
    if(kind === 'event')set('places', null, {op:'clear'});
    else set('anywhereAllowed', true);
  }
  if(has('place')){
    const ids = [...new Set(tokens.filter(token => token.t === 'place').flatMap(token => token.ids))];
    if(soft && kind !== 'event'){
      const prefs = {...(record.locationPrefs || {})};
      ids.forEach(id => {prefs[id] = 'high';});
      set('locationPrefs', prefs);
    }else{
      const current = record.locationIds || [], add = flags.also || word(/^(?:too|also|well|both)$/);
      const next = add ? [...new Set(current.concat(ids))] : ids;
      set('places', next);
      out.firstPlace = kind !== 'event' && !has('anywhere') && !flags.casual && !words.includes('usually') && !words.includes('mostly') && !words.includes('normally') && !(add && current.length);
      out.placesOnly = flags.only || /\bonly\b/.test(ctx.said || '');
    }
  }
  if(has('duration')){
    const minutes = get('duration').minutes;
    if(minutes > 720)return null;
    if(kind === 'habit' && record.type === 'zero')return null;
    set('durationMinutes', minutes);
  }

  if(kind === 'event'){
    if(!record.appointment || soft)return null;
    const appt = record.appointment, once = appt.repeat === 'once';
    const at = get('at')?.at ?? get('around')?.at;
    if(window){
      const range = tokens.find(token => token.range);
      if(!range || has('duration'))return null;
      set('appointmentStartMinute', range.start);
      const length = (range.end - range.start + 1440) % 1440;
      if(length > 720)return null;
      set('durationMinutes', length);
    }else if(at != null)set('appointmentStartMinute', at);
    // "Make it 3pm on Monday" for a Monday event means the coming Monday. A
    // weekly rule would also drop the event's other days.
    const single = !once && has('day') && !has('days') && !has('date') && !has('ordinal') && !freq && !flags.also && edits.length
      && (appt.weekdays || []).includes(get('day').day) && !/\b(?:every|each|all|always|usually|weekly|from now on|going forward)\b/.test(ctx.said || '')
      && edits.every(edit => ['appointmentStartMinute','durationMinutes'].includes(edit.field));
    if(single){
      const key = assistantEverydayOccurrence({ts:assistantUpcomingWeekday(get('day').day, ctx.now, true), text:get('day').text}, ctx);
      if(!key)return null;
      edits.forEach(edit => {edit.field = edit.field === 'durationMinutes' ? 'exceptionDuration' : 'exceptionTime';});
      const name = ASSISTANT_EVERYDAY_WEEKDAYS[get('day').day];
      return {...out, occurrence:key, note:`This changes only that ${name}. For every week, say “every ${name}”.`};
    }
    if(has('ordinal')){
      set('appointmentRepeat', 'monthly');
      set('appointmentOrdinalWeekdays', get('ordinal').rules);
    }else if(has('days') || has('day') && !once && !has('date')){
      const days = has('days') ? [...new Set(tokens.filter(token => token.t === 'days').flatMap(token => token.days))].sort((a, b) => a - b) : [get('day').day];
      if(freq && freq.days !== 7 && !(freq.days === 1 && days.length === 7))return null;
      if(once)set('appointmentRepeat', 'weekly');
      const add = flags.also && !once;
      set('appointmentWeekdays', add ? [...new Set((appt.weekdays || []).concat(days))].sort((a, b) => a - b) : days);
    }else if(freq){
      const start = new Date(`${appt.startDate}T12:00:00`);
      if(freq.times !== 1)return null;
      if(freq.days === 1){set('appointmentRepeat', 'weekly'); set('appointmentWeekdays', [0,1,2,3,4,5,6]);}
      else if(freq.days === 7){set('appointmentRepeat', 'weekly'); if(!(appt.weekdays || []).length)set('appointmentWeekdays', [start.getDay()]);}
      else if(freq.days === 30){
        set('appointmentRepeat', 'monthly');
        const nth = Math.ceil(start.getDate() / 7);
        set('appointmentOrdinalWeekdays', [{ordinal:nth > 4 ? -1 : nth, weekday:start.getDay()}]);
      }else return {answer:'Events here repeat weekly or monthly. For another rhythm, add a habit instead, or change single dates of this event.'};
    }
    const date = get('date') || (has('day') && once ? {ts:assistantUpcomingWeekday(get('day').day, ctx.now, true), text:get('day').text} : null);
    if(date){
      if(freq || has('ordinal') || date.lead === 'by' || date.lead === 'before')return null;
      let ts = date.ts;
      if(once){
        if(/^next /.test(date.text) && dateKey(ts) === appt.startDate)ts = assistantAddCalendarDays(ts, 7);
        if(date.lead === 'until')return null;
        set('appointmentStartDate', dateKey(ts));
      }else{
        const target = assistantEverydayOccurrence(date, ctx);
        if(!target)return null;
        out.occurrence = target;
        const allowed = {appointmentStartMinute:'exceptionTime', durationMinutes:'exceptionDuration'};
        if(!edits.length || edits.some(edit => !allowed[edit.field]))return null;
        edits.forEach(edit => {edit.field = allowed[edit.field];});
      }
    }
    if(has('monthdays') || has('anytime') || has('anyday'))return null;
    return edits.length ? out : null;
  }

  // A one-off task that should repeat is a habit in Tings.
  if(kind === 'task' && freq && !has('date')){
    set('kind', 'habit', {first:true});
    kind = 'habit';
  }
  if(kind === 'task'){
    const date = get('date') || (has('day') && !soft ? {ts:assistantUpcomingWeekday(get('day').day, ctx.now, true), text:get('day').text} : null);
    if(date){
      if(date.lead === 'until' || date.lead === 'starting' && !word(/^start/))return null;
      let ts = date.ts;
      if(date.lead === 'before' && ts > assistantDayBase(ctx.now))ts = assistantAddCalendarDays(ts, -1);
      if(moving && /^next /.test(date.text) && record.dueDate && dateKey(ts) === dateKey(record.dueDate))ts = assistantAddCalendarDays(ts, 7);
      if(record.dueDate == null && !ctx.prior.has('dueDate') && /^(?:push|put off|delay|postpone|bump|defer)\b/.test(ctx.said || '') && ts > ctx.now)set('snoozedUntil', ts);
      else set('dueDate', ts);
    }
    const at = get('at')?.at ?? get('around')?.at;
    if(at != null){
      if(!date && record.dueDate == null)return assistantEverydayAsk('dueDate', 'Which date should this time apply to?');
      if(soft)return null;
      set('dueTime', at);
    }
    if(has('day') && soft)set('preferredWeekdays', [get('day').day]);
  }else{
    const at = get('at') || get('around');
    if(at){
      const around = at.t === 'around';
      const start = around ? Math.max(0, at.at - 30) : at.at;
      const range = assistantEverydayOpen(start, at.exact ? null : Math.min(1440, start + 60));
      if(has('date') || has('day'))out.at = at.at;
      else if(soft || around && flags.softAround)set('preferredWindow', range);
      else{
        set('allowedWindow', range);
        if(at.exact && kind === 'habit')set('allowedTimeFixedStart', true);
      }
    }
    const date = get('date');
    if(date && (has('day') || has('days')))return null;
    if(date || has('day')){
      const by = date && /^(?:by|before|due|no later|until)/.test(date.lead);
      if(by && date.lead !== 'until'){
        if(record.type === 'zero' || record.repeatMode === 'opportunity')return null;
        set('planByDate', date.lead === 'before' ? assistantAddCalendarDays(date.ts, -1) : date.ts);
      }else if(date && date.lead === 'until')return null;
      else if(has('day') && (soft || flags.only || words.includes('only')))set(soft ? 'preferredWeekdays' : 'allowedWeekdays', [get('day').day]);
      else if(has('day') && flags.also && (record.allowedWeekdays || []).length)set('allowedWeekdays', [...new Set(record.allowedWeekdays.concat(get('day').day))].sort((a, b) => a - b));
      else if(!freq && !has('days') && !edits.some(edit => edit.field !== 'places')){
        // A single concrete day is a plan for that day, not a weekly rule.
        const plain = has('day') && !date;
        if(plain && !(flags.lets || flags.will || word(/^(?:do|doing|go|going|move|push|have|get|i'll|schedule)$/) || out.at != null))return null;
        const ts = date ? date.ts : assistantUpcomingWeekday(get('day').day, ctx.now, true);
        const start = out.at ?? (window && window.start.kind === 'clock' && !window.start.combine && tokens.some(token => token.range || token.part) ? window.start.minutes : null);
        if(window && start == null)return null;
        out.plan = {ts, at:start, place:edits.length ? get('place')?.ids[0] : null};
        edits.length = 0;
        out.firstPlace = false;
        return out;
      }else return null;
    }
  }

  if(window)set(soft ? 'preferredWindow' : 'allowedWindow', window);
  if(has('anytime')){
    if(tokens.length === 1 && words.includes('when'))return null;
    set(soft ? 'preferredWindow' : 'allowedWindow', null, {op:'clear'});
  }
  if(has('anyday'))set(soft ? 'preferredWeekdays' : 'allowedWeekdays', null, {op:'clear'});
  if(has('days')){
    const days = [...new Set(tokens.filter(token => token.t === 'days').flatMap(token => token.days))].sort((a, b) => a - b);
    const every = tokens.some(token => token.t === 'days' && token.every), field = soft ? 'preferredWeekdays' : 'allowedWeekdays';
    const current = record[field] || [];
    if((flags.also || word(/^(?:too|also|well)$/)) && !words.includes('only') && !(flags.and && !current.length)){
      if(!current.length)return soft ? null : {answer:'Every day is already allowed, so there is nothing to add. To limit it, say for example “only on weekdays”.'};
      set(field, [...new Set(current.concat(days))].sort((a, b) => a - b));
    }else if(days.length === 7)set(field, null, {op:'clear'});
    else set(field, days);
    if(kind === 'task' && every && ctx.kind === 'task'){
      set('kind', 'habit', {first:true}); set('timesPerPeriod', days.length); set('periodDays', 7);
    }else if(every && !freq && !soft && kind === 'habit' && record.repeatMode !== 'opportunity' && record.type !== 'zero' && !flags.also){
      set('timesPerPeriod', days.length); set('periodDays', 7);
    }
  }
  const week = get('monthdays')?.word;
  if(/ week$/.test(week || '') && (has('days') || week === 'last week')){
    const days = has('days') ? edits.find(edit => edit.field === 'allowedWeekdays')?.value || [] : [0,1,2,3,4,5,6];
    if(soft || !days.length)return null;
    const at = edits.findIndex(edit => edit.field === 'allowedWeekdays');
    if(at >= 0)edits.splice(at, 1);
    tokens.splice(tokens.findIndex(token => token.t === 'monthdays'), 1);
    set('allowedOrdinalWeekdays', days.map(weekday => ({ordinal:week === 'last week' ? -1 : 1, weekday})));
  }else if(week && has('days'))return null;
  if(has('ordinal'))set(soft ? 'preferredOrdinalWeekdays' : 'allowedOrdinalWeekdays', get('ordinal').rules);
  if(has('monthdays'))set(soft ? 'preferredMonthDays' : 'allowedMonthDays', get('monthdays').days);
  if(freq){
    const rhythm = assistantEverydayRhythm(freq);
    if(!rhythm.ok)return {answer:rhythm.text};
    if(record.type === 'zero' && ctx.kind === 'habit')set('habitKind', 'reduce', {first:true});
    else if((flags.limit || freq.cap && flags.limit) && record.type === 'keepup' && ctx.kind === 'habit')set('habitKind', 'reduce', {first:true});
    set('timesPerPeriod', rhythm.times); set('periodDays', rhythm.days);
    // "Every day" replaces a weekday restriction instead of contradicting it.
    if(freq.days === 1 && freq.times === 1 && (record.allowedWeekdays || []).length && !has('days') && ctx.kind === 'habit')set('allowedWeekdays', null, {op:'clear'});
  }
  return edits.length || out.plan ? out : null;
}

// The rhythm control holds up to 183 days, so "twice a year" becomes once in
// 182 days. A yearly item does not fit and says so.
function assistantEverydayRhythm(freq){
  let {times, days} = freq;
  if(days > MAX_RHYTHM_DAYS){
    const gap = Math.floor(days / times);
    if(gap > MAX_RHYTHM_DAYS)return {ok:false, text:`A habit’s longest rhythm is once every ${MAX_RHYTHM_DAYS} days (about six months). For something yearly, a task with a due date works better: say “make this a task due” and the date.`};
    times = 1; days = gap;
  }
  return {ok:true, times, days};
}

function assistantEverydayAsk(field, question, choices){
  return {ask:{field, question, choices:choices || []}};
}

// The date of a weekly or monthly event that a spoken day refers to.
function assistantEverydayOccurrence(date, ctx){
  const item = ctx.session.source, base = assistantDayBase(ctx.now);
  const next = (from, to) => {
    for(let day = from; day <= to; day = assistantAddCalendarDays(day, 1))if(appointmentOccursOn(item, dateKey(day)))return dateKey(day);
    return null;
  };
  if(date.week != null){
    const start = assistantAddCalendarDays(base, -((new Date(base).getDay() + 6) % 7) + 7 * date.week);
    return next(Math.max(base, start), assistantAddCalendarDays(start, 6));
  }
  if(/^next week$/.test(date.text || ''))return assistantEverydayOccurrence({week:1}, ctx);
  return appointmentOccursOn(item, dateKey(date.ts)) ? dateKey(date.ts) : null;
}

// ── whole-clause rules ─────────────────────────────────────────────────────
const assistantEverydaySet = (field, value, extra) => ({edits:[{field, value, ...(extra || {})}]});
const assistantEverydayClear = field => ({edits:[{field, value:null, op:'clear'}]});
const ASSISTANT_EVERYDAY_IT = '(?:(?:this|the|that|my) (?:habit|task|event|item|thing|meeting|appointment|activity|one)|it|this|that|these|them)';

function assistantEverydayName(raw, ctx){
  const own = assistantEverydayEscape(ctx.session.source?.name || '');
  // "Change the title to Read…": a capital keeps the word in the name.
  let text = raw.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\bto (?=(?:Read|Say|Be)\b)/, 'to "').trim().replace(/[.!,]?\s+(?:thanks|thank you|thx|pls|please)[.!\s]*$/i, '')
    .replace(/^(?:(?:hey|hi|hello|um+|uh+|ok|okay|so|please|and|also|actually),?\s+)*(?:(?:can|could|would|will) (?:you|u)\s+(?:please\s+)?|let's\s+|i(?:'d| would) like to\s+|i want to\s+|i want you to\s+)?/i, '');
  if(own)text = text.replace(new RegExp(`^(rename|call|name|retitle)\\s+(?:the\\s+|my\\s+)?${own}\\s+(?=(?:to|as|"))`, 'i'), '$1 it ');
  const it = '(?:(?:this|the|that|my) (?:habit|task|event|item|meeting|appointment|activity|one)|it|this|that)', noun = '(?:name|title)';
  const lead = `(?:to say|to read|to be|to|as|say|says|read|reads|is|be|with|:|=)`;
  const patterns = [
    `(?:re-?name|retitle)(?: ${it})?(?: ${lead})? (.+)`, `(?:call|name|title) ${it}(?: (?:to be|to|as|with|:|=))? (.+)`, `(?:rename|name|title)\\s*[:=]\\s*(.+)`,
    `(?:change|update|set|edit|make|fix|switch|replace|correct)(?: the| its| this| my)?(?: current| old| existing)? ${noun}(?: of ${it})?,?(?: ${it} (?:should|needs to|must) (?:be|say|read)| (?:should|to) (?:be|say|read)|${`\\s*${lead}`})\\s*(.+)`,
    `(?:the |its |my |new |the new )?${noun}(?: of ${it})?(?: ${lead}| should (?:be|say|read)|\\s*[:=])\\s*(.+)`,
    `${it}(?:'s| is| should be| needs to be| ought to be)(?: now| actually)? (?:called|named|titled) (.+)`,
    `change what (?:${it} is|it's) (?:called|named) to (.+)`, `i(?:'d like| want| would like)(?: the)? ${noun} to (?:read|say|be) (.+)`,
    `i(?:'d like| want| would like) ${it}(?: to be)? (?:called|named) (.+)`, `it should say (.+)`
  ];
  for(const source of patterns){
    const match = text.match(new RegExp(`^${source}$`, 'i'));
    if(!match)continue;
    let name = match[1].trim(), quoted = name.match(/^"([^"]+)"[.!?]*$|^'([^']+)'[.!?]*$/);
    if(quoted)return (quoted[1] || quoted[2]).trim();
    const escaped = name.match(/^"((?:[^"\\]|\\.)+)"[.!?]*$/);
    if(escaped)return escaped[1].replace(/\\(["\\])/g, '$1').trim();
    name = name.replace(/[\s,]+(?:please|instead|thanks|thank you|from now on|ok|okay)[\s.!?]*$/i, '').replace(/[.!?]+$/, '').replace(/^"|"$/g, '').trim();
    if(!name || name.length > 80)return null;
    // Two instructions in one message: leave the split to the caller.
    if(/(?:\band\b|\bbut\b|[,;.])\s+(?:(?:also|then|please)\s+)?(?:make|set|change|add|move|remove|turn|log|mark|do|put|pin|unpin|snooze|give|schedule|plan|use|show|hide|only|it's|it is)\b/i.test(name))return null;
    // Several instructions in one message are read one at a time.
    if(/;\s/.test(name))return null;
    // "Hike, 2 hours, weekends": the rest reads as settings.
    const tail = name.split(/,\s+/).slice(1);
    const order = part => {const other = part.match(/^(?:right |just |sometime )?(?:after|before|following|with) (.+)$/i); return other && assistantEverydayOtherItem(other[1].toLowerCase(), ctx);};
    if(tail.length && tail.every(part => {if(order(part))return true; const found = assistantEverydayTokens(assistantEverydayClean(part).text, ctx); return found?.tokens.length;}))return null;
    if(/^(?:it|this|that|something(?: else| shorter| better| different)?|to|me|a|the)$/i.test(name))return '';
    return name;
  }
  return null;
}

const ASSISTANT_EVERYDAY_COLORS = {
  red:'red', maroon:'red', crimson:'red', burgundy:'red', scarlet:'red', blue:'blue', navy:'blue', 'sky blue':'cyan', cyan:'cyan', turquoise:'teal', teal:'teal', aqua:'cyan',
  green:'green', olive:'green', emerald:'green', mint:'teal', lime:'lime', purple:'purple', violet:'purple', lavender:'purple', lilac:'purple', plum:'purple', magenta:'pink', fuchsia:'pink',
  pink:'pink', rose:'pink', salmon:'pink', orange:'orange', peach:'orange', coral:'orange', yellow:'amber', gold:'amber', golden:'amber', amber:'amber', mustard:'amber', brown:'orange',
  indigo:'indigo', gray:'slate', grey:'slate', slate:'slate', silver:'slate'
};
function assistantEverydayColor(text){
  const word = text.replace(/^(?:(?:a|an|the|light|dark|bright|pale|pastel|soft|deep|hot|baby|neon|nice) )+/, '');
  return ASSISTANT_EVERYDAY_COLORS[word] || ASSISTANT_EVERYDAY_COLORS[text] || null;
}

function assistantEverydayEmoji(word){
  const text = word.replace(/^(?:a|an|the|some|one of a|person) /, '').replace(/\b(?:emoji|icon|symbol|picture)\b/g, '').trim();
  if(!text || text.split(' ').length > 3)return null;
  const known = {dog:'🐕', puppy:'🐶', cat:'🐈', pill:'💊', pills:'💊', book:'📖', books:'📚', run:'🏃', running:'🏃', runner:'🏃', walk:'🚶', walking:'🚶', heart:'❤️', star:'⭐', fire:'🔥', sun:'☀️',
    moon:'🌙', water:'💧', coffee:'☕', 'coffee cup':'☕', cup:'☕', mug:'☕', tea:'🍵', apple:'🍎', bike:'🚴', bicycle:'🚲', car:'🚗', house:'🏠', home:'🏠', money:'💵', phone:'📱', music:'🎵', tree:'🌳', flower:'🌸', plant:'🪴', tooth:'🦷',
    teeth:'🪥', bed:'🛏️', shower:'🚿', dumbbell:'🏋️', weights:'🏋️', gym:'🏋️', yoga:'🧘', meditation:'🧘', brain:'🧠', check:'✅', checkmark:'✅', 'check mark':'✅', clock:'⏰', pencil:'✏️', guitar:'🎸',
    piano:'🎹', soccer:'⚽', basketball:'🏀', tennis:'🎾', swimming:'🏊', swimmer:'🏊', smile:'😊', smiley:'😊', 'smiley face':'😊', prayer:'🤲', mosque:'🕌', church:'⛪', baby:'👶', gift:'🎁', shopping:'🛒',
    'shopping cart':'🛒', cart:'🛒', broom:'🧹', laundry:'🧺', trash:'🗑️', computer:'💻', laptop:'💻', airplane:'✈️', plane:'✈️', party:'🎉', cake:'🎂', salad:'🥗', food:'🍽️', leaf:'🍃', bird:'🐦', fish:'🐟', horse:'🐴', shoe:'👟', shoes:'👟', sneaker:'👟'}[text];
  if(known)return known;
  const hit = typeof emojiLexicalMatch === 'function' ? emojiLexicalMatch(text) : null;
  return hit && !hit.weak ? hit.emoji : null;
}

// Weather wording → the same rules the weather editor stores. "Nice", "dry"
// and "calm" use the app's own templates.
function assistantEverydayWeather(text, ctx){
  text = text.replace(/\bit(?:'s| is) (?:going to|gonna|supposed to|likely to|about to) (?:be )?|\bit(?:'ll| will) (?:be )?|\bit(?:'s| is) forecast(?:ed)? to (?:be )?/g, "it's ");
  let s = text.replace(/^(?:i |it |this )?(?:needs?|wants?|requires?|has to have) (?:to have )?(.+?) for (?:it|this|that)$/, 'needs $1').replace(/^low (?:uv|sun)$/, 'uv low').replace(/^(?:only |just |ideally |preferably )?/, match => /ideal|prefer/.test(match) ? 'prefer ' : '').trim();
  const rule = (metric, min, max, hard = true, relative = 'none', importance = 'medium') => ({metric, min, max, hard, relative, importance, boundMode:'absolute'});
  const template = key => assistantFocusClone((typeof WEATHER_PROFILE_TEMPLATES !== 'undefined' ? WEATHER_PROFILE_TEMPLATES : []).find(row => row.key === key)?.rules || []);
  const f = n => (n - 32) * 5 / 9;
  const dry = () => template('dry'), calm = () => template('calm');
  const act = '(?:(?:want|like|need|plan|have) to )?(?:(?:do|doing|go|going|be|being|walk|walking|run|running|bike|biking|ride|exercise|exercising|schedule|scheduling|plan|planning|have|having|put|happen|show|suggest)\\b(?: (?:it|this|that|these))?(?: (?:out(?:side|doors)?))? ?)?';
  const it = "(?:it(?:'s| is|s)|the weather(?:'s| is)|weather is|the temperature(?:'s| is)|temperature is|temps? (?:is|are)|the forecast (?:is|says))";
  // States you want, and states you want to avoid.
  const good = {
    'dry|not raining|clear|clear out|not wet|no rain':dry, 'nice|nice out|nice outside|good|good out|good outside|pleasant|mild|decent|okay|fine|great|perfect':() => template('mild'),
    'sunny|sunny out|nice and sunny|the sun is out|sun is out':() => [rule('precipitation_probability', null, 20, false, 'low', 'high'), rule('precipitation', null, 0.5, true, 'low', 'high')],
    'warm|warm out|warm outside|warm enough|not (?:too )?cold|not (?:too )?chilly':() => [rule('apparent_temperature', 15, null)], 'cool|cool out|not (?:too )?hot|cooler':() => [rule('apparent_temperature', null, 27)],
    'calm|not (?:too )?windy|not windy out':calm, 'not freezing|above freezing':() => [rule('temperature_2m', 1, null)], 'not snowing':() => [rule('snowfall', null, 0)], 'not humid':() => null,
    'good air(?: quality)?|clean air|the air is (?:good|clean)|(?:the )?air quality is good':() => template('air'), 'raining|rainy':() => null
  };
  const bad = {
    "rain|rains|raining|rainy|wet|it's raining|it rains|it's wet|it might rain|there's rain|rainy days?|rainy weather|wet days?|the rain|storms?|stormy|storming|thunderstorms?|pouring|drizzling":dry,
    "wind|windy|too windy|windy days?|the wind|strong winds?|gusts|gusty|high winds?":calm,
    "snow|snows|snowing|snowy|snowy days?|the snow":() => [rule('snowfall', null, 0)],
    "freezing|below freezing|icy|ice":() => [rule('temperature_2m', 1, null)],
    "(?:too |very |really |super )?cold(?: days?)?|the cold|(?:too )?chilly|cold weather":() => [rule('apparent_temperature', 5, null)],
    "(?:too |very |really |super )?hot(?: days?)?|the heat|hot weather|scorching|(?:too )?warm|heat ?waves?":() => [rule('apparent_temperature', null, 32)],
    "high uv|uv|strong sun|(?:too )?sunny|uv is high|the uv is high|harsh sun|high uv days?":() => template('low_uv'),
    "bad air(?: quality)?|poor air(?: quality)?|smoky|smoke|polluted|pollution|the air(?: quality)? is bad|(?:the )?air quality is (?:bad|poor)|bad air days?":() => template('air')
  };
  const pick = (table, value) => {
    for(const [source, read] of Object.entries(table))if(new RegExp(`^(?:${source})$`).test(value))return read();
    return undefined;
  };
  let m;
  const outSoft = rules => rules && rules.length ? {rules} : null;
  // Numeric limits in the person's own units.
  const deg = "(?:°|degrees?)? ?(?:f|fahrenheit|c|celsius)?(?: degrees?)?(?: out(?:side)?)?";
  const temp = (value, unitText) => {
    const unit = /\bc\b|celsius/.test(unitText) || /\dc\b/.test(unitText) ? 'c' : /f\b|fahrenheit/.test(unitText) ? 'f' : '';
    return assistantWeatherStoreValue('temperature_2m', Number(value), unit);
  };
  const metricOf = value => /feels? like/.test(value) ? 'apparent_temperature' : 'temperature_2m';
  s = s.replace(/^(?:keep|make sure|want|needs?|has to be|must be|should be) (?:(?:it|this|it's|it is|the temperature|temps?) )?(?=(?:under|below|above|over|between|less|more|cooler|warmer|no|at|dry|good|nice|clear)\b)/, match => /temp/.test(match) ? 'temp ' : '');
  s = s.replace(/^(?:do it |go )?out(?:side|doors)?,? (?=(?:only )?(?:if|when)\b)/, '');
  let neg = false, core = s;
  const strip = new RegExp(`^(?:${act})?(?:(?:only )?(?:if|when|while|whenever|as long as|on days when|on days (?:it is|that are)) )?(?:${it} )?`);
  if((m = core.match(new RegExp(`^(?:(?:i |it |this )?(?:don't|do not|doesn't|does not|can't|cannot|won't|shouldn't|never|not)(?: ever)? )(?:${act})?(?:(?:if|when|while|whenever|in|on|during) )?(?:${it} )?(.+)$`)))){neg = true; core = m[1];}
  else if((m = core.match(new RegExp(`^(?:avoid|skip(?: (?:it|this))?|no|cancel(?: (?:it|this))?|unless|except|hold off|stay (?:in|home)|not good|bad)(?: (?:it|this))?(?: (?:if|when|on|in|during))?(?: ${it})? (.+)$`)))){neg = true; core = m[1];}
  else if((m = core.match(new RegExp(`^(?:i )?(?:hate|dislike|can't stand|don't like)(?: ${act.slice(0, -1)})?(?: ?(?:if|when|while|in|on|during))? ?(?:${it} )?(.+)$`)))){neg = true; core = m[1];}
  else core = core.replace(strip, '').replace(/^(?:on|in|during) /, '');
  if(/^\w[\w ]* (?:out|outside|outdoors)$/.test(core) && !/sun is out/.test(core))core = core.replace(/ (?:out|outside|outdoors)$/, '');
  core = core.replace(/^(?:it|there)(?:'s| is) /, '').replace(/^(?:any|an?) (?=\w)/, '').replace(/ (?:days? only|weather only|only|days?|weather)$/, '').trim();

  m = core.match(new RegExp(`^(?:the )?(temp(?:erature)?s?|it feels like|feels like)?(?: is)? ?(?:at least|above|over|warmer than|hotter than|higher than|more than|min(?:imum)?(?: of)?|no (?:colder|cooler|lower|less) than|not (?:below|under|colder than)|>=?) (-?\\d{1,3}) ?(${deg})(?: or (?:above|warmer|more))?$`))
    || core.match(new RegExp(`^()(-?\\d{1,3}) ?(${deg}) (?:or|and) (?:above|warmer|more|up|over|higher)$`));
  // "When it's above 50" can only be a temperature.
  const about = /^(?:only |do it )?(?:if|when|whenever|unless) (?:it|temp)/.test(text);
  if(m && (m[3] || m[1] || /warm|cold|cool|hot/.test(core) || neg || about)){
    const value = temp(m[2], m[3] || '');
    if(value < -40 || value > 55)return null;
    return outSoft([rule(metricOf(m[1] || ''), neg ? null : value, neg ? value : null)]);
  }
  m = core.match(new RegExp(`^(?:the )?(temp(?:erature)?s?|it feels like|feels like)?(?: is)? ?(?:at most|below|under|colder than|cooler than|lower than|less than|max(?:imum)?(?: of)?|up to|no (?:hotter|warmer|higher|more) than|not (?:above|over|hotter than)|<=?) (-?\\d{1,3}) ?(${deg})(?: or (?:below|less|colder|cooler))?$`))
    || core.match(new RegExp(`^()(-?\\d{1,3}) ?(${deg}) (?:or|and) (?:below|colder|cooler|less|under|lower)$`));
  if(m && (m[3] || m[1] || /warm|cold|cool|hot/.test(core) || neg || about)){
    const value = temp(m[2], m[3] || '');
    if(value < -40 || value > 55)return null;
    return outSoft([rule(metricOf(m[1] || ''), neg ? value : null, neg ? null : value)]);
  }
  m = !neg && core.match(new RegExp(`^(?:the )?(temp(?:erature)?s?|feels like)?(?: is)? ?(?:between |from )?(-?\\d{1,3}) ?(${deg}) ?(?:and|to|-|–) ?(-?\\d{1,3}) ?(${deg})$`));
  if(m && (m[1] || m[3] || m[5])){
    const a = temp(m[2], m[3] || m[5] || ''), b = temp(m[4], m[5] || m[3] || '');
    return a < b ? outSoft([rule(metricOf(m[1] || ''), a, b)]) : null;
  }
  m = core.match(/^(?:the )?(?:(?:less than|under|below|at most|no more than|max(?:imum)?(?: of)?|up to) (?:a )?(\d{1,3}) ?(?:%|percent) (?:chance (?:of|for) )?rain(?: chance)?|(?:chance of rain|rain chance|rain)(?: is)? ?(?:less than|under|below|at most|no more than|max(?:imum)?(?: of)?|<=?) (?:a )?(\d{1,3}) ?(?:%|percent))$/)
    || s.match(/^(?:no more than|less than|under|not more than) (?:a )?(\d{1,3}) ?(?:%|percent) (?:chance (?:of|for) )?rain()$/);
  if(m){const value = Number(m[1] || m[2]); return value <= 100 ? outSoft([rule('precipitation_probability', null, value)]) : null;}
  m = core.match(/^(?:the )?(wind(?: speed)?|winds|gusts)(?: is| are)? ?(under|below|less than|at most|no more than|max(?:imum)?(?: of)?|over|above|more than) (\d{1,3}) ?(mph|km\/?h|kmh|kph)?$/) || core.match(/^(windy|)()(\d{1,3}) ?(mph|km\/?h|kmh|kph) (?:winds?|gusts)$/);
  if(m){
    const over = /over|above|more than/.test(m[2]) && !/no more/.test(m[2]);
    if(over && !neg)return null;
    const metric = /gust/.test(m[0]) ? 'wind_gusts_10m' : 'wind_speed_10m';
    const value = /^k/.test(m[4] || '') ? Number(m[3]) : assistantWeatherStoreValue(metric, Number(m[3]), m[4] || '');
    return outSoft([rule(metric, null, value)]);
  }
  m = core.match(/^(?:the )?uv(?: index)?(?: is)? ?(?:under|below|less than|at most|no more than|max(?:imum)?(?: of)?|low|lower than) ?(\d{1,2})?$/);
  if(m)return outSoft([rule('uv_index', null, Number(m[1] || 5))]);
  m = core.match(/^(?:the )?(?:aqi|air quality(?: index)?)(?: is)? ?(?:under|below|less than|at most|good|ok|okay|fine|decent) ?(\d{1,3})?$/);
  if(m)return neg ? null : outSoft([rule('us_aqi', null, Number(m[1] || 75))]);

  // "Nice" or "cool" alone is small talk; it needs weather around it.
  if(!neg && !/^(?:needs?|only|wants?)\b/.test(text) && !/\b(?:when|whenever|if|while|unless|weather|days?|out|outside|outdoors|forecast|rain\w*|wind\w*|snow\w*|freez\w*|sunny|dry|air|aqi|uv)\b/.test(s))return null;
  const wanted = pick(neg ? bad : good, core);
  if(wanted)return outSoft(wanted);
  // "no rain or wind", "dry and calm"
  const parts = core.split(/ (?:and|or) |, /);
  if(parts.length > 1 && parts.length <= 3){
    const all = parts.map(part => {
      const said = part.replace(/^(?:no|not) /, neg ? '' : 'not ').trim();
      return pick(neg ? bad : good, said) || (/\d/.test(said) ? assistantEverydayWeather(`${neg ? 'not' : 'only'} when it's ${said}`, ctx)?.rules : null);
    });
    if(all.every(rows => rows && rows.length)){
      const merged = [];
      all.flat().forEach(row => {if(!merged.some(item => item.metric === row.metric))merged.push(row);});
      return outSoft(merged);
    }
  }
  return null;
}

// "I finished my walk", "paid it yesterday", "took them this morning".
const ASSISTANT_EVERYDAY_DONE = 'did|done|finished|completed|complete|paid|took|taken|went|gone|walked|ran|jogged|read|had|bought|got|made|called|emailed|texted|sent|submitted|cleaned|washed|cooked|ate|drank|visited|swam|biked|cycled|rode|hiked|practiced|practised|studied|meditated|prayed|wrote|journaled|watered|fed|stretched|exercised|worked out|trained|lifted|showered|brushed|flossed|vacuumed|mopped|smoked|vaped|slipped(?: up)?|relapsed|caved|gave in|messed up|picked up|dropped off|returned|booked|renewed|fixed|filed|mailed|knocked out|wrapped up|attended|watched|played|recorded|signed|slept|napped|checked in|checked off|crossed off|ticked off';
function assistantEverydayLog(text, ctx, flags){
  if(ctx.kind === 'event' || flags.question)return null;
  let s = text.replace(/^(?:i|we)(?:'ve| have)? /, '').replace(/^(?:just|already|finally|actually|totally) /, '').replace(/^(?:i|we)(?:'ve| have)? /, '').replace(/ (?:already|just now|finally|earlier)$/, '').replace(/ again$/, '');
  if(/^(?:check|✅|✔️?|☑️?|👍|done and dusted|all done|all set|done|finished|complete|completed|did it|got it|got it done|mark(?: it)?|log|(?:mark|check|tick|cross|log|set)(?: it| this| that)?(?: off| (?:as )?(?:done|complete|completed|finished))|(?:mark|check|tick|cross) off(?: it| this)?)$/u.test(s))return {action:{kind:'log', source:'log it'}};
  let m = s.match(new RegExp(`^(?:${ASSISTANT_EVERYDAY_DONE})\\b ?(.*)$`));
  let source = 'log it', minutes = null, date = '', rest = m ? m[1] : null, value = null;
  if(!m){
    // "log 80 kg", "today was 82": a measured value on an item that keeps one.
    m = s.match(/^(?:log|record|enter|add|it was|today was|i weighed|weighed|weighed in at|got) (?:a )?(\d{1,6}(?:\.\d+)?)(?: ?(?:kg|kgs|kilos?|lbs?|pounds?|km|kms|kilometers?|miles?|mi|steps|pages?|reps?|cups?|glasses|oz|ml|liters?|litres?|calories|cals?|points?))?( today| yesterday)?$/);
    if(!m || !ctx.record.trackValue || /\b(?:min|minutes|hours?)\b/.test(s))return null;
    return {action:{kind:'log', source:`log it${m[2] || ''}`, value:Number(m[1])}};
  }
  const when = rest.match(/(?:^| )(?:(?:on|for) )?((?:yesterday|today) (?:morning|afternoon|evening|night)|(?:earlier )?(?:today|yesterday|last night|tonight|this (?:morning|afternoon|evening)|the day before yesterday|(?:last |this )?(?:sun|mon|tues|wednes|thurs|fri|satur)day|(?:\d{1,2}|two|three|four|five|six|a few|a couple of) days? ago|(?:yesterday|today) (?:morning|afternoon|evening|night)))(?= |$)/);
  if(when){
    if(/few|couple/.test(when[1]))return {ask:{field:'item-action', question:'Which day do you mean?', choices:[]}};
    date = when[1].replace(/^earlier /, '').replace(/^this (?:morning|afternoon|evening)$/, 'today').replace(/^(yesterday|today) .*$/, '$1').replace(/^tonight$/, 'today').replace(/^this (?=\w+day$)/, '');
    rest = (rest.slice(0, when.index) + ' ' + rest.slice(when.index + when[0].length)).trim();
  }
  const length = rest.match(new RegExp(`(?:^| )(?:for )?(?:about |around |like )?(${ASSISTANT_EVERYDAY_DUR})(?= |$)`));
  if(length){
    minutes = assistantParseDuration(length[1].replace(/^an? (?=min)/, '1 '));
    if(!minutes)return null;
    rest = (rest.slice(0, length.index) + ' ' + rest.slice(length.index + length[0].length)).trim();
  }
  // "Had a coke with lunch": the meal is context, not another entry.
  const spot = ctx.places.length && rest.match(new RegExp(`(?:^| )(?:at|in|to|from|around|by) (?:the |my |our )?(${assistantEverydayPlaceSource(ctx)})(?= |$)`));
  if(spot && assistantEverydayPlace(spot[1], ctx))rest = (rest.slice(0, spot.index) + ' ' + rest.slice(spot.index + spot[0].length)).replace(/ +/g, ' ').trim();
  if(rest.split(' ').length > 2)rest = rest.replace(/ (?:with|at|during|after|before|for) (?:my )?(?:lunch|dinner|breakfast|work|the meeting|a friend|friends)$/, '');
  const company = rest.match(/(?:^| )with (?!(?:it|this|that)$)((?:my |the |our |a )?[a-z']+(?: (?:and|&) (?:my |the )?[a-z']+)?)$/);
  if(company)rest = rest.slice(0, company.index).trim();
  const name = assistantNormText(ctx.session.source?.name || ''), own = new Set(name.split(/[^\p{L}\p{N}']+/u).filter(Boolean));
  const allowed = new Set('it this that them these my a an the one some for on to at of with in out off up mine doing going just already all everything today session workout work'.split(' '));
  // Common names for what a limit or stop habit counts.
  for(const [name_, words] of [[/smok|cigar|nicotine|vap/, 'cigarette cigarettes cig cigs smoke vape puff cigar'], [/alcohol|drink|beer|wine|booze/, 'drink drinks beer beers wine cocktail glass shot whiskey'],
    [/soda|coke|pop|soft drink/, 'soda coke pepsi sprite can cola'], [/sugar|sweet|candy|dessert|junk|snack/, 'candy cookie cookies cake dessert chocolate chips snack sweets donut ice cream'], [/coffee|caffeine/, 'coffee cup latte espresso cappuccino']])
    if(name_.test(name))words.split(' ').forEach(word => allowed.add(word));
  const stem = word => word.replace(/(?:ing|ed|es|s)$/, '').replace(/(.)\1$/, '$1');
  const stems = new Set([...own].map(stem));
  const verb = s.match(new RegExp(`^(${ASSISTANT_EVERYDAY_DONE})\\b`))[1];
  const leftover = rest.split(/[\s,]+/).filter(word => word && !allowed.has(word) && !own.has(word) && !stems.has(stem(word)));
  if(leftover.length)return null;
  // A verb with a mismatched meaning ("had" on a walk) still needs an object.
  if(/^(?:had|got|made|gave in|went|played|watched)$/.test(verb) && !rest && !date && !minutes)return null;
  if(/^(?:read|complete)$/.test(verb) && !rest && !date && !minutes && verb !== 'complete')return null;
  return {action:{kind:'log', source:`${source}${date ? ' ' + (/^(?:today|yesterday|last night|\d|two|three|four|five|six|the day)/.test(date) ? '' : 'on ') + date : ''}${minutes ? ` for ${minutes} minutes` : ''}`}, ...(company ? {note:`I left out “with ${company[1]}”. To write a note when you log, turn on “Log a value or note”.`} : {})};
}

function assistantEverydayShiftClock(ctx, delta){
  const {record, kind} = ctx;
  if(kind === 'event' && record.appointment){
    if(record.appointment.startAnchor)return null;
    const at = record.appointment.startMinute + delta;
    return at < 0 || at >= 1440 ? null : assistantEverydaySet('appointmentStartMinute', at);
  }
  if(kind === 'task' && record.eventTime != null){
    const now = new Date(record.eventTime), at = now.getHours() * 60 + now.getMinutes() + delta;
    return at < 0 || at >= 1440 ? null : assistantEverydaySet('dueTime', at);
  }
  const start = assistantEndpointFromHabit(record, 'allowedTimeStart'), end = assistantEndpointFromHabit(record, 'allowedTimeEnd');
  const move = point => {
    if(!point || point.kind === 'unset')return {kind:'unset'};
    if(point.combine)return null;
    if(point.kind === 'clock'){
      const at = point.minutes + delta;
      return at < 0 || at > 1440 ? null : {kind:'clock', minutes:at % 1440, clock:assistantClockLabel(at % 1440)};
    }
    return point.kind === 'anchor' ? {...point, offsetMin:(point.offsetMin || 0) + delta} : null;
  };
  const from = move(start), to = move(end);
  if(!from || !to || from.kind === 'unset' && to.kind === 'unset')
    return kind === 'habit' || kind === 'task' ? assistantEverydayAsk(kind === 'task' ? 'dueTime' : 'allowedWindow', 'There is no time set yet, so I can’t move it. What time should it be?') : null;
  return assistantEverydaySet('allowedWindow', {start:from, end:to});
}

function assistantEverydayShiftDays(ctx, days, months){
  const {record, kind} = ctx;
  const move = ts => {
    if(!months)return assistantAddCalendarDays(ts, days);
    const d = new Date(ts), day = d.getDate();
    d.setMonth(d.getMonth() + months, 1);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return d.getTime();
  };
  if(kind === 'task')return record.dueDate == null ? assistantEverydayAsk('dueDate', 'There is no due date yet, so I can’t move it. Which date should it be?') : assistantEverydaySet('dueDate', move(assistantDayBase(record.dueDate)));
  if(kind === 'event' && record.appointment?.repeat === 'once')return assistantEverydaySet('appointmentStartDate', dateKey(move(new Date(`${record.appointment.startDate}T12:00:00`).getTime())));
  if(kind === 'habit' && record.planByDate)return assistantEverydaySet('planByDate', move(assistantDayBase(record.planByDate)));
  return null;
}

function assistantEverydayMinutes(text){
  return assistantParseDuration(String(text).replace(/^(?:an?|one) (?=min)/, '1 ').replace(/^(?:a )?couple (?:of )?hours$/, '2 hours').replace(/^hour and a half$/, 'an hour and a half').replace(/-/g, ' '));
}

function assistantEverydaySnooze(text, ctx){
  const base = assistantDayBase(ctx.now), today = new Date(base);
  const s = text.replace(/^(?:until|till|til|for|to) (?:about |around |at least |like |the next |another )?/, '').trim(), forward = /^(?:until|till|til|to) /.test(text);
  if(/^(?:the )?(?:rest of the |the )?(?:day|today)$/.test(s) || /^end of (?:the )?day$/.test(s))return assistantAddCalendarDays(base, 1);
  if(/^(?:the )?rest of (?:the|this) week$|^this week$/.test(s))return assistantUpcomingWeekday(1, ctx.now, true);
  if(/^(?:the )?rest of (?:the|this) month$|^this month$/.test(s) || forward && /^next month$/.test(s))return new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime();
  if(forward && /^next week$/.test(s))return assistantUpcomingWeekday(1, ctx.now, true);
  if(forward && /^(?:the )?(?:new year|next year)$/.test(s))return new Date(today.getFullYear() + 1, 0, 1).getTime();
  const month = s.match(new RegExp(`^(?:the (?:start|beginning) of )?(${ASSISTANT_EVERYDAY_MONTH})$`));
  if(forward && month){
    const index = ASSISTANT_MONTH_NAMES[month[1].replace('.', '')];
    return new Date(today.getFullYear() + (index <= today.getMonth() ? 1 : 0), index, 1).getTime();
  }
  const span = s.match(new RegExp(`^(${ASSISTANT_EVERYDAY_NUMBER}|(?:a )?couple(?: of)?|(?:a )?few|half) ?(minutes?|mins?|hours?|hrs?|h|days?|weeks?|months?)$`));
  if(span && !forward){
    const n = /couple/.test(span[1]) ? 2 : /few/.test(span[1]) ? 3 : span[1] === 'half' ? 0.5 : assistantEverydayNumber(span[1]);
    if(!n)return null;
    if(/^min/.test(span[2]))return ctx.now + n * 60000;
    if(/^h/.test(span[2]))return ctx.now + n * 3600000;
    if(/^day/.test(span[2]))return assistantAddCalendarDays(ctx.now, n);
    if(/^week/.test(span[2]))return assistantAddCalendarDays(ctx.now, n * 7);
    const d = new Date(ctx.now), day = d.getDate();
    d.setMonth(d.getMonth() + n, 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return d.getTime();
  }
  if(/^(?:half an hour|half hour|an hour and a half)$/.test(s))return ctx.now + assistantParseDuration(s) * 60000;
  const clocked = s.match(new RegExp(`^(?:(.+) at |)(${ASSISTANT_EVERYDAY_CLOCK})$`));
  if(forward && clocked){
    const day = clocked[1] ? assistantEverydayDateOrDay(clocked[1], ctx) : base;
    const evening = /tonight/.test(clocked[1] || '');
    const at = assistantEverydayClock(clocked[2], evening ? 'pm' : null);
    if(day != null && at != null){
      const d = new Date(day); d.setHours(Math.floor(at / 60), at % 60, 0, 0);
      return d.getTime() > ctx.now ? d.getTime() : clocked[1] ? null : d.getTime() + 86400000;
    }
  }
  const part = forward && s.match(/^(.+?) (morning|noon|afternoon|evening|night)$/), partDay = part && assistantEverydayDateOrDay(part[1], ctx);
  if(partDay > base){const d = new Date(partDay); d.setHours({morning:8,noon:12,afternoon:12,evening:17,night:20}[part[2]], 0, 0, 0); return d.getTime();}
  if(/^(?:tonight|this evening)$/.test(s)){const d = new Date(base); d.setHours(17, 0, 0, 0); return d.getTime() > ctx.now ? d.getTime() : null;}
  if(/^(?:later(?: today)?|a bit|a while|a little while)$/.test(s))return null;
  const day = assistantEverydayDateOrDay(s.replace(/^on /, ''), ctx);
  return day != null && day > base ? day : null;
}

function assistantEverydayDateOrDay(text, ctx){
  const day = text.match(new RegExp(`^(?:this |on )?(${ASSISTANT_EVERYDAY_DAY})(?: morning| afternoon| evening)?$`));
  if(day){
    const want = ASSISTANT_WEEKDAY_NAMES[day[1].replace(/^(tues|thurs)$/, '$1').replace(/s$/, value => /^(?:tues|thurs)$/.test(day[1]) ? value : '')];
    return want == null ? null : assistantUpcomingWeekday(want, ctx.now, true);
  }
  return new RegExp(`^${ASSISTANT_EVERYDAY_DATE}$`).test(text) ? assistantEverydayDate(text, ctx) : null;
}

function assistantEverydayExtra(id, ctx){
  const row = ASSISTANT_FOCUS_EXTRAS.find(entry => entry.id === id);
  return row ? (typeof row.text === 'function' ? row.text(ctx.session) : row.text) : '';
}

// Ordered, whole-clause readings. The first one that returns something wins.
function assistantEverydayRules(t, ctx, flags, raw){
  const {record, kind, session} = ctx, type = record.type, IT = ASSISTANT_EVERYDAY_IT;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const set = assistantEverydaySet, clear = assistantEverydayClear;
  const habitLike = kind !== 'event', DUR = ASSISTANT_EVERYDAY_DUR, N = ASSISTANT_EVERYDAY_NUMBER;
  const native = Boolean(window.TingsNative?.isNative);
  let m;

  // Name.
  const name = assistantEverydayName(raw, ctx);
  if(name)return /^(?:for|this|it) /i.test(name) && /remind/i.test(raw) ? null : set('name', name.slice(0, typeof ASSISTANT_NAME_MAX === 'number' ? ASSISTANT_NAME_MAX : 60));
  if(name === '' || is(`(?:rename|name|retitle)(?: ${IT})?|(?:change|edit|update|fix) (?:the |its |my )?(?:name|title)|(?:change|edit) what ${IT} is called`))return assistantEverydayAsk('name', 'What should it be called?');

  // "I prefer doing it on the 5th" is a monthly preference, not one plan.
  if(kind === 'habit' && type !== 'zero' && (m = is(`(?:i )?(?:(?:would |'d )?(?:prefer|rather|like)|preferably|ideally|best)(?: (?:doing|to do|do) ${IT})?(?: on)? (?:the )?(\\d{1,2}(?:st|nd|rd|th)(?:(?:,| and| or|, and) (?:the )?\\d{1,2}(?:st|nd|rd|th))*)`))){
    const days = [...new Set(m[1].match(/\d+/g).map(Number))].filter(day => day >= 1 && day <= 31).sort((a, b) => a - b);
    if(days.length)return set('preferredMonthDays', days);
  }
  // Emoji and color.
  const noun = '(?:emoji|icon|symbol|picture)', give = `(?:(?:use|add|set|give (?:it|this)|put|change|make|switch|pick|choose|show|with)(?: (?:it|this|the|its|my))?(?: ${noun})?(?: (?:to|to be|as|with|on it))? )`;
  if(is(`(?:no|remove|clear|delete|drop|get rid of|take off|lose)(?: the| its| my| this| any)? ${noun}|(?:don't|do not) (?:use|show|need|want) an? ${noun}|without an? ${noun}`))return clear('emoji');
  if(is(`(?:i )?(?:don't|do not) (?:want|need|like)(?: (?:the|an?|any|its|this|to see an?))? (?:little |small )?${noun}(?: (?:on|for|with) ${IT}| there| here)?|(?:leave|keep|make)(?: the| its)? ${noun} (?:empty|blank|off|out)|(?:clear out|wipe|take away|take out|remove|delete|drop|lose|get rid of|clear)(?: the| its| my| this| that)? (?:little |small |current |old )?${noun}(?: (?:from|on|off) ${IT})?|(?:use )?no ${noun}(?: (?:on|for) ${IT})?`))return clear('emoji');
  if((m = raw.trim().match(/^(?:please )?(?:replace|change|swap|switch|update)(?: out)? (?:the |its |my |this )?(?:current |old |existing )?(?:emoji|icon|symbol|picture)(?: \S+)? (?:with|to|for|by) (?:the |an? )?(\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]*)(?: (?:emoji|icon|please|instead))*[.!]*$/iu)))return set('emoji', cleanMark(m[1]));
  if(is(`(?:change|edit|update|pick|choose|set|add|new|different)(?: the| its| a| an| my| new| different)* ${noun}`))return assistantEverydayAsk('emoji', 'Which emoji? Type one, or name it, like “dog” or “book”.');
  if((m = is(`${give}?((?:a |an |the )?[a-z' ]{2,24}?) ${noun}(?: instead| (?:on|to|for) (?:it|this))?`)) || (m = is(`${noun}(?: (?:to|of|should be|is|as))?:? ((?:a |an |the )?[a-z' ]{2,24}?)`)) || (m = is(`(?:change|switch|set|make|update) (?:the |its |my )?${noun} (?:(?:to be|to|into|be|as) )?((?:a |an |the )[a-z' ]{2,24}?|(?<=(?:to|into|be|as) )[a-z' ]{2,24}?)`))){
    const emoji = assistantEverydayEmoji(m[1].replace(/^(?:use|add|set|give it|give this|put|change|make|switch|pick|choose|show)(?: (?:it|this|the|its|my))? /, ''));
    if(emoji)return set('emoji', emoji);
    if(!/^(?:the|its|my|this|that|an?|new|another|different|no|other)$/.test(m[1].trim()))return assistantEverydayAsk('emoji', `I don’t have an emoji for “${m[1].trim()}”. Paste the emoji you want.`);
  }
  const mark = raw.trim().match(/^(?:(?:please|use|add|set|give it|put|change it to|make it|with|the|a|an|emoji|icon|this|to|as)\s+)*(\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]*)(?:\s+(?:emoji|icon|please|instead|on it))*[.!]*$/iu);
  if(mark && !(/^(?:✅|✔️?|☑️?)$/u.test(mark[1]) && raw.trim() === mark[1]))return set('emoji', cleanMark(mark[1]));
  const colorNoun = '(?:colou?r|background(?: colou?r)?|bg)', shade = "((?:(?:light|dark|bright|pale|pastel|soft|deep|hot|baby|sky|neon) )*[a-z]+(?: blue)?)";
  if(is(`(?:(?:use|set|with|have) )?no (?:background )?${colorNoun}(?: (?:on|for|behind) (?:${IT}|the emoji))?|(?:i )?(?:don't|do not) (?:want|need) (?:a |any |the )?(?:background )?${colorNoun}(?: (?:on|for|behind) (?:${IT}|the emoji))?|(?:no|remove|clear|delete|reset|drop|get rid of|take off)(?: the| its| my| this| any)? ${colorNoun}|(?:default|plain|normal) ${colorNoun}`))return clear('emojiBgColor');
  if((m = is(`(?:(?:make|set|turn|change|switch|paint|colou?r|colou?red|item|event|habit|task|have|do|give|use|want|with|to|in|it|this|that|be|is|the|its|my|a|an|for|${colorNoun})[: ]+)*${shade}(?: (?:${colorNoun}|please|one))*`))){
    const color = assistantEverydayColor(m[1]);
    if(color)return set('emojiBgColor', color);
    if(new RegExp(colorNoun).test(t) && !/^(?:it|this|that|the|its|my|colou?r|background|pretty|nice|different|new|another|other)$/.test(m[1]))
      return assistantEverydayAsk('emojiBgColor', 'That color isn’t available. Choose teal, amber, red, purple, blue, green, pink, orange, indigo, cyan, lime, or slate.');
  }
  if(is(`(?:change|edit|update|pick|choose|set|add|give (?:it|this))(?: the| its| a| an| my| new| different| pretty| nice)* ${colorNoun}`))return assistantEverydayAsk('emojiBgColor', 'Which color? Choose teal, amber, red, purple, blue, green, pink, orange, indigo, cyan, lime, or slate.');

  // Priority.
  if(habitLike){
    const step = delta => {
      const next = Math.max(0, Math.min(5, record.priority + delta));
      return next === record.priority ? {answer:delta < 0 ? 'It is already at the highest priority, P0.' : 'It is already at the lowest priority, P5.'} : set('priority', next);
    };
    const pr = 'priority';
    if(is(`(?:(?:bump|move|push|turn|put|bring)(?: (?:the|its|up the))? ${pr} up|(?:raise|increase|up|bump|boost|bump up)(?: (?:the|its|this|it))? ?(?:in )?${pr}(?: up)?|(?:make|set) ${IT} (?:a (?:bit|little) )?(?:more important|(?:a )?higher(?: ${pr})?)|(?:a )?(?:bit |little )?higher ${pr}|more important|${IT} is more important(?: now)?)(?: a (?:bit|little|notch)| by one| one (?:level|notch))?`))return step(-1);
    if(is(`(?:(?:bump|move|push|turn|put|bring)(?: (?:the|its))? ${pr} down|(?:lower|decrease|reduce|drop|bump down)(?: (?:the|its|this|it))? ?(?:in )?${pr}|(?:make|set) ${IT} (?:a (?:bit|little) )?(?:less important|(?:a )?lower(?: ${pr})?)|(?:a )?(?:bit |little )?lower ${pr}|less important|${IT} is less important(?: now)?)(?: a (?:bit|little|notch)| by one| one (?:level|notch))?`))return step(1);
    const lead = `(?:(?:${IT}(?:'s| is)?|make|set|mark|give|has|as|a|the|its|to|of|should be|be|with|${pr}|at|now|i need|consider|treat) )*`;
    if((m = is(`${lead}(?:${pr}[: ]+)?(?:to |is |of )?(?:p ?|level |number |#)?([0-5])(?: ${pr})?`)) && /priorit|\bp ?[0-5]\b/.test(t))return set('priority', Number(m[1]));
    if(is(`${lead}(?:(?:the |my )?(?:top|highest|max|maximum|number one|first)(?: ${pr})|critical|crucial|essential|vital|urgent|super urgent|really urgent|very urgent|asap|a must|must[- ]do|a must[- ]do|non[- ]negotiable|mandatory)(?: ${pr})?|(?:i )?(?:really |absolutely )?(?:can't|cannot|must not|can not|mustn't) (?:miss|skip|forget) ${IT}|${IT} can't be (?:missed|skipped)|(?:never|don't let me) (?:miss|skip) ${IT}|must do(?: ${IT})?`))return set('priority', 0);
    if(is(`${lead}(?:(?:very|really|super|so|pretty|quite|extremely) )?(?:important|high|high ${pr})(?: ${pr})?(?: to me)?|${IT} (?:really )?matters(?: a lot| so much)?(?: to me)?|i (?:really )?care about ${IT}`))return set('priority', 1);
    if(is(`${lead}(?:normal|medium|regular|standard|average|default|mid|moderate) ${pr}`))return set('priority', 2);
    if(is(`${lead}(?:not (?:that|very|so|really|too|all that|super) important|isn't (?:that|very|so|really|too|all that) important|not a (?:big deal|(?:high |top )?${pr})|no big deal|not (?:urgent|important|critical)|isn't (?:important|urgent)|(?:very |really )?low|low ${pr})(?: ${pr})?|(?:${IT} )?doesn't matter (?:much|that much)|(?:${IT} )?can wait|no rush|(?:there's )?no (?:hurry|rush)(?: on ${IT})?`))return set('priority', 4);
    if(is(`${lead}(?:lowest(?: ${pr})?|optional|nice to have|a nice to have|someday|some ?day maybe|unimportant|bottom ${pr}|least important)|whenever,? no (?:rush|hurry)|(?:do ${IT} )?(?:someday|eventually|some ?day|if (?:i|there's) (?:have )?(?:extra |spare )?time|when i have (?:extra |spare )?time)`))return set('priority', 5);
    if(is(`(?:change|edit|update|set) (?:the |its )?${pr}`))return assistantEverydayAsk('priority', 'Which priority, from P0 (most important) to P5 (someday)?');
  }

  // Habit, task, limit, stop, opportunity.
  if(kind === 'habit'){
    if(is(`(?:${IT}(?:'s| is)? )?(?:just |only )?(?:a )?one[- ](?:time|off)(?: (?:thing|task|deal|item|only))?|(?:i )?only need to do ${IT} once|do ${IT} (?:just|only) once|(?:just|only) once|(?:make|turn|change|convert|switch) ${IT} (?:into|to)?(?: be)? ?a (?:one[- ](?:time|off) )?(?:task|to-?do|todo)|${IT} (?:is|should be) (?:really |actually )?a (?:task|to-?do)(?:,? not a habit)?|not a habit|${IT}(?:'s| is) not (?:really )?a habit|(?:don't|do not|stop) repeat(?:ing)? ${IT}|${IT} doesn't repeat`))return set('kind', 'task');
    if(is(`(?:(?:make |turn )?${IT}(?:'s| is| should be| into)? )?(?:a )?(?:habit|something|one) (?:i want to )?(?:i )?(?:build|build up|keep up|keep doing)(?:,? (?:and )?not (?:a )?(?:limit|stop|quit|to (?:limit|quit|stop)))?(?: instead)?|(?:make|turn|change|switch) ${IT} (?:into|to)?(?: be)? ?a (?:build(?:ing)?|positive|good)(?: habit)?|(?:build|start building)(?: up)? ${IT}(?: habit)?|(?:i'm|i am) (?:building|trying to build) ${IT}|do more of ${IT}|build habit|${IT} should be a habit i build,? not (?:a )?limit`) && type !== 'keepup')return set('habitKind', 'keepup');
    if(is(`(?:limit|cut down(?: on)?|cut back(?: on)?|reduce|do less of|do less|ease off|ease up on|slow down on|wean off)(?: ${IT})?|(?:make|turn|change|switch) ${IT} (?:into|to)?(?: be)? ?a limit(?: habit)?|${IT} is (?:something (?:i want )?to limit|a limit|a bad habit)|(?:keep|get) ${IT} (?:down|under control|in check)|limit habit`))
      return type === 'reduce' ? {answer:`This is already a limit, up to ${assistantFocusRhythmText(record) || 'your set rhythm'}. To change it, say for example “no more than 2 a week”.`}
        : {edits:[{field:'habitKind', value:'reduce'}], ask:null};
    if(is(`(?:quit|stop|give up|give ${IT} up|kick|break|end|cut out|cut|eliminate|get rid of|stop doing|never do|avoid)(?: ${IT}| the habit| smoking| drinking)?(?: (?:completely|altogether|entirely|for good|forever|totally|cold turkey|again))+|(?:quit|give up|kick|cut out)(?: ${IT}| the habit)|give ${IT} up|(?:make|turn|change|switch) ${IT} (?:into|to)?(?: be)? ?a (?:stop|quit|quitting|zero)(?: habit)?|(?:stop|quit) habit|never again|no more of ${IT}|zero tolerance|(?:i'm|i am) quitting(?: ${IT})?|(?:stop|quit) ${IT} (?:habit)`))
      return type === 'zero' ? {answer:'This is already a stop habit: the goal is zero, and a log records a slip.'} : set('habitKind', 'zero');
    if(is('(?:i )?(?:quit|stopped|gave it up)'))return type === 'zero' ? {answer:'Good. It is already a stop habit: the goal is zero, and a log records a slip.'} : set('habitKind', 'zero');
    if(is(`(?:make|turn|change|switch|set) ${IT} (?:into|back to|to)?(?: be)? ?(?:a |my )?(?:regular|normal|fixed|steady|standard)?(?: ?(?:routine|rhythm|schedule|habit))(?: habit)?|(?:do ${IT} )?regularly|(?:use )?a regular (?:rhythm|routine)|not only when (?:conditions fit|the weather is (?:nice|good))|regardless of conditions`) && record.repeatMode === 'opportunity')return set('repeatMode', 'routine');
    if(is(`(?:only |do ${IT} )*(?:when(?:ever)?|if) (?:the )?(?:conditions (?:fit|are right|allow)|i get (?:a|the) (?:chance|opportunity)|(?:the )?(?:chance|opportunity) (?:comes up|arises)|possible)|opportunistic(?:ally)?`) && type === 'keepup')return set('repeatMode', 'opportunity');
    if(is(`(?:trigger|base|do|suggest)(?: ${IT})?(?: (?:by|on|based on|using))? (?:my |the )?location(?: instead)?|(?:use|switch to|change to) (?:a )?location(?: trigger)?(?: instead)?`) && record.repeatMode === 'opportunity')return set('conditionTrigger', 'location');
    if(is(`(?:trigger|base|do|suggest)(?: ${IT})?(?: (?:by|on|based on|using))? (?:the )?weather(?: instead)?|(?:use|switch to|change to) (?:a )?weather(?: trigger)?(?: instead)?`) && record.repeatMode === 'opportunity')return set('conditionTrigger', 'weather');
    m = is(`(?:only |do ${IT} |remind me to do ${IT} |suggest ${IT} )*(?:when(?:ever)?|if|any ?time) (?:i'm|i am|i get|i pass)(?: (?:near|close to|around|by|at|in|within ((?:\\d{1,5})) ?(m|meters?|metres?|km|kilometers?|miles?|mi|feet|ft|yards?) of))? (.+)`);
    if(m && type === 'keepup'){
      const place = assistantEverydayPlace(m[3], ctx);
      if(place){
        const edits = [{field:'repeatMode', value:'opportunity'}, {field:'conditionTrigger', value:'location'}, {field:'places', value:[place.id]}];
        if(m[1]){
          const meters = Math.round(Number(m[1]) * (/^km|^kil/.test(m[2]) ? 1000 : /^mi/.test(m[2]) ? 1609.34 : /^f/.test(m[2]) ? 0.3048 : /^y/.test(m[2]) ? 0.9144 : 1));
          if(meters < 1 || meters > 100000)return null;
          edits.push({field:'conditionRadiusM', value:meters});
        }
        return {edits, firstPlace:true};
      }
    }
    m = is(`(?:do ${IT} |only )*(?:whenever|any ?time) (?:the weather(?:'s| is)|it(?:'s| is)) (.+)`);
    if(m && type === 'keepup'){
      const read = assistantEverydayWeather(`when it's ${m[1]}`, ctx);
      if(read)return {edits:[{field:'repeatMode', value:'opportunity'}, {field:'conditionTrigger', value:'weather'}, {field:'weatherRules', value:read.rules}]};
    }
    if(is(`(?:do ${IT} )?(?:a lot |much |a bit |a little )?(?:more|less) (?:often|frequently)|(?:change|edit|update) (?:the |its |my )?(?:frequency|rhythm|schedule|how often(?: i do ${IT})?)|change how often ${IT} (?:happens|repeats)`))
      return assistantEverydayAsk('timesPerPeriod', `Right now it’s ${assistantFocusRhythmText(record) || 'not set'}. How often should it be? For example “4 times a week”.`);
    if((m = is(`(?:do ${IT} )?(?:one|1|an?|once|two|2|twice) (?:more|extra|less|fewer) (?:time|day|session)s?(?: (?:a|per|each) (day|week|month))?|(?:once|twice) (?:more|less) (?:a|per) (day|week|month)`)) && record.target != null && type !== 'zero'){
      const parts = rhythmParts(record.target), delta = (/^(?:do \w+ )?(?:two|2|twice)/.test(t) ? 2 : 1) * (/less|fewer/.test(t) ? -1 : 1), period = {day:1, week:7, month:30}[m[1] || m[2]] || parts.days;
      const times = Math.round(period * parts.times / parts.days) + delta;
      if(times >= 1 && times <= 30 && Math.abs(period * parts.times / parts.days - Math.round(period * parts.times / parts.days)) < 0.01)return {edits:[{field:'timesPerPeriod', value:times}, {field:'periodDays', value:period}]};
    }
  }
  if(kind === 'task'){
    if(is(`(?:make|turn|change|convert|switch) ${IT} (?:into|to)?(?: be)? ?a (?:recurring |repeating |regular |daily |weekly |monthly )?(?:habit|routine|recurring task|repeating task|recurring|repeating)|(?:make ${IT} )?(?:repeat|recur|recurring|repeating)|${IT} (?:repeats|should repeat|is (?:a )?(?:recurring|a habit))|repeat ${IT}|i do ${IT} (?:regularly|all the time)`)){
      const every = t.match(/daily|weekly|monthly/)?.[0], edits = [{field:'kind', value:'habit'}];
      if(every)edits.push({field:'timesPerPeriod', value:1}, {field:'periodDays', value:{daily:1, weekly:7, monthly:30}[every]});
      return {edits};
    }
  }

  // Deadlines and flexibility.
  if(habitLike){
    if(kind === 'task'){
      if(is(`(?:no|remove|clear|delete|drop|cancel|take off|get rid of)(?: the| its| my| any)? (?:due date|deadline|date)|(?:there's |there is |has |it has )?no (?:real )?(?:due date|deadline)|(?:${IT} )?(?:doesn't|does not) have a (?:due date|deadline)|not due anymore|whenever i (?:get to|can get to|have time for) ${IT}|any ?day is fine`))return clear('dueDate');
      if(is(`(?:no|remove|clear|delete|drop|take off)(?: the| its| my| any)? (?:start |due )?time|any ?time(?: that day| on the day)?(?: is fine| works)?`))return record.eventTime != null ? clear('dueTime') : clear('allowedWindow');
      if(is(`(?:${IT}(?:'s| is| has)? )?(?:a |an )?(?:hard|strict|firm|real|absolute|final|true)(?: deadline| due date)?|(?:the |this )?(?:deadline|due date) is (?:hard|strict|firm|final|real)|(?:${IT} )?(?:can't|cannot|must not|can not|shouldn't) be late|(?:don't|never) let (?:it|this|me) be late|no (?:late|delay)(?: days?)?|(?:${IT} )?(?:has to|needs to|must|should) be (?:done |paid |finished |in |sent |submitted )?on time`)){
        return record.dueDate == null ? {edits:[], ...assistantEverydayAsk('dueDate', 'When is it due? A hard deadline needs a date.')} : set('hardDue', true);
      }
      if(is(`(?:${IT}(?:'s| is| has)? )?(?:a |an )?(?:soft|flexible|loose)(?: deadline| due date)?|(?:the |this )?(?:deadline|due date) is (?:soft|flexible|loose|not (?:strict|firm|hard|important))|(?:it's )?(?:ok|okay|fine)(?: if (?:it's|it is|i'm|this is))? (?:a (?:bit|little) )?late|(?:can|could) be (?:a (?:bit|little) )?late|not a hard deadline`))return set('hardDue', false);
    }
    const dayN = `(${N}|zero|no|a couple(?: of)?|a few)`, countOf = word => /^(?:no|zero)$/.test(word) ? 0 : /couple/.test(word) ? 2 : /few/.test(word) ? 3 : assistantEverydayNumber(word);
    if((m = is(`(?:(?:allow|let ${IT} be|${IT} can be|can be|i can (?:do|pay|finish) ${IT}|it's (?:ok|okay|fine) if (?:it's|i do ${IT}|i'm|it is)|(?:ok|okay|fine) to do ${IT}|give (?:me|it))(?: up to| at most| to be)? )?(?:up to |at most )?${dayN} days? (late|early|ahead|in advance|after|before)(?: (?:is|are) (?:ok|okay|fine))?`))){
      const n = countOf(m[1]);
      if(n != null && n <= 60 && !(/after|before/.test(m[2]) && !/allow|can|ok|fine/.test(t)))return set(/late|after/.test(m[2]) ? 'delayAllowanceDays' : 'earlyWindowDays', n);
    }
    if((m = is(`(?:(?:give (?:me|it|this)|allow|add|with|i need|have) )?(?:an? )?(?:${dayN} days? (?:of )?|grace period (?:of )?${dayN} days?)(?:slack|grace|leeway|wiggle room|buffer|flexibility|delay)?(?: period)?`)) && /slack|grace|leeway|wiggle|buffer|flexib|delay/.test(t)){
      const n = countOf(m[1] || m[2]);
      if(n != null && n <= 60)return set('delayAllowanceDays', n);
    }
    if((m = is(`(?:(?:give (?:me|it|this)|allow|add|with|i need|have) )?(?:an? )?(${N})[- ]day (?:slack|grace(?: period)?|leeway|buffer|delay)`)))return set('delayAllowanceDays', assistantEverydayNumber(m[1]));
    if(is(`no early(?: days?| start)?|(?:not|never|don't do ${IT}) (?:early|ahead(?: of time)?|before (?:it's|the) due(?: date)?)|don't let (?:it|me) (?:be|do it) early`))return set('earlyWindowDays', 0);
    if(is(`(?:don't|never) let (?:it|this|me) (?:be|get|run|go) late|no (?:late|delay|slack|grace)(?: days?| period)?|never late|don't (?:let ${IT} )?slip|(?:${IT} )?(?:can't|cannot|must not) (?:be late|slip)|on time only`))return kind === 'task' ? set('hardDue', true) : set('delayAllowanceDays', 0);
    m = kind === 'habit' && type !== 'zero' && record.repeatMode !== 'opportunity' && is(`(?:(?:the |my )?next (?:one|time|session)|${IT}|do ${IT}|have ${IT}|get ${IT}|plan ${IT}|schedule ${IT})(?: (?:should|needs to|has to|must) be)?(?: done| finished| planned| scheduled)?(?: is)? (by|before|due) (.+)`);
    if(m){
      let ts = assistantEverydayDateOrDay(m[2], ctx);
      if(ts != null && !new RegExp(`${ASSISTANT_EVERYDAY_CLOCK}$`).test(m[2].replace(/^.*\d(?:st|nd|rd|th)?$/, ''))){
        if(m[1] === 'before')ts = assistantAddCalendarDays(ts, -1);
        return set('planByDate', ts);
      }
    }
    if(kind === 'habit' && record.planByDate && is(`(?:no|remove|clear|delete)(?: the| its| any)? (?:do[- ]by date|deadline|due date|date)`))return clear('planByDate');
  }

  // Move a date or time by an amount.
  const span = `(${N}|(?:a )?couple(?: of)?|(?:a )?few|half an?|an?) ?(minutes?|mins?|hours?|hrs?|days?|weeks?|months?)`;
  const amount = (word, unit) => {
    const n = /couple/.test(word) ? 2 : /few/.test(word) ? 3 : /half/.test(word) ? 0.5 : assistantEverydayNumber(word);
    return n == null ? null : /^min/.test(unit) ? {minutes:n} : /^h/.test(unit) ? {minutes:n * 60} : /^day/.test(unit) ? {days:n} : /^week/.test(unit) ? {days:n * 7} : {months:n};
  };
  const lateral = `(?:(?:the |its )?(?:due date|deadline|start(?: time)?|start date|date|time|window|hours|meeting|appointment|event)|${IT})`;
  let shift = null;
  if((m = is(`(?:(?:make|do|start|have|schedule|move|push|shift|bump)(?: ${lateral})? )?(?:by )?${span} (later|earlier|sooner|back|forward)`)))shift = {...amount(m[1], m[2]), dir:m[3]};
  else if((m = is(`(?:push|move|shift|bump|delay|postpone|extend|bring|pull|put off|reschedule|set)(?: ${lateral})?(?: (back|forward|up|later|earlier|ahead|out|off))?(?: by)? ${span}(?: (later|earlier|sooner|back|forward))?`)))
    shift = {...amount(m[2], m[3]), dir:m[1] || m[4] || (/^(?:push|delay|postpone|extend|put off|bump)/.test(t) ? 'later' : ''), early:/^(?:bring|pull)/.test(t) || /^(?:move|push|bump)/.test(t) && m[1] === 'up'};
  if(!shift && kind === 'task' && (m = t.match(new RegExp(`^(?:give (?:me|it|this)|i need|allow) (${N}|(?:a )?few|(?:a )?couple) (?:more|extra|additional) (days?|weeks?)$`))))shift = {...amount(m[1], m[2]), dir:'later'};
  if(!shift && kind === 'task' && (m = is(`(?:give (?:me|it|this)|i need|allow)(?: another| an extra)? ${span}(?: more| extra| longer)?(?: (?:to do|for|on) ${IT})?`)) && /more|another|extra|longer/.test(t))shift = {...amount(m[1], m[2]), dir:'later'};
  if(shift && !(shift.minutes && /^extend/.test(t))){
    if(!shift.dir || shift.dir === 'forward' && !shift.early){
      if(shift.dir !== 'forward')return null;
      return kind === 'task' && shift.days ? null : assistantEverydayAsk(kind === 'event' ? 'appointmentStartMinute' : shift.minutes ? 'allowedWindow' : 'dueDate', 'Do you mean earlier or later?');
    }
    const sign = shift.early || /earlier|sooner|^up$/.test(shift.dir) ? -1 : 1;
    if(shift.minutes)return assistantEverydayShiftClock(ctx, sign * Math.round(shift.minutes));
    if(shift.days || shift.months)return assistantEverydayShiftDays(ctx, sign * (shift.days || 0), sign * (shift.months || 0));
  }
  if(is(`(?:move|push|shift|reschedule|change)(?: (?:the|its|my))? (?:time|hours|schedule)|(?:change|edit) when (?:i do ${IT}|${IT} happens|${IT} starts?)|(?:a (?:bit|little) )?(?:later|earlier)`) && !ctx.prior.has('dueDate') && !ctx.prior.has('allowedWindow') && !ctx.prior.has('preferredWindow'))
    return assistantEverydayAsk(kind === 'event' ? 'appointmentStartMinute' : kind === 'task' && record.dueDate != null ? 'dueTime' : 'allowedWindow', kind === 'habit' ? 'What time works? For example “after 6pm”, “7 to 9am”, or “any time”.' : 'What time should it start?');

  // Longer, shorter.
  if(!(kind === 'habit' && type === 'zero')){
    const base = record.durationMinutes, length = value => value >= 1 && value <= 720 ? set('durationMinutes', Math.round(value)) : null;
    const what = `(?:${IT}|(?:the |its )?(?:time|duration|length|session|sessions|meeting))`;
    if(base > 0){
      if(is(`(?:double|2x|twice)(?: (?:the|its))?(?: ${what})?(?: (?:time|duration|length))?|(?:make|do) ${what} twice as long|twice as long`))return length(base * 2);
      if(is(`(?:triple)(?: ${what})?|(?:make|do) ${what} three times as long`))return length(base * 3);
      if(is(`(?:halve|half)(?: (?:the|its))?(?: ${what})?(?: (?:time|duration|length))?|(?:cut|split|reduce) ${what} (?:in|by) half|(?:make|do) ${what} half as long|half as long|half the time`))return length(base / 2);
      if((m = is(`(?:(?:make|do|have|give|keep) ${what} |(?:${what} )?(?:(?:should|will|usually|really|actually|always|now|to) )*(?:takes?|lasts?|needs?|runs?)(?: me| us)? )?(?:(?:about|around|like|maybe) )*(${DUR}) (longer|shorter|more|less|extra)(?: (?:for ${IT}|than .+))?`)) || (m = is(`(?:add|give (?:me|it|this)|tack on|i need)(?: another| an extra)? (${DUR})(?: more| extra| longer)?(?: (?:to|for|on) ${what})?()`)) || (m = is(`(?:extend|lengthen)(?: ${what})? (?:by )?(${DUR})()`)) || (m = is(`(?:shorten|trim|cut|reduce|take)(?: ${what})? (?:by )?(${DUR})(?: off(?: ${what})?)?()`))){
        const minutes = assistantEverydayMinutes(m[1]), down = /shorter|less/.test(m[2]) || /^(?:shorten|trim|cut|reduce|take)\b/.test(t) && !m[2];
        if(/^(?:give|i need)/.test(t) && !/more|extra|longer|another/.test(t))return null;
        return minutes ? length(base + (down ? -minutes : minutes)) : null;
      }
    }
    if((m = is(`(?:make ${IT} |do ${IT} )?(?:a (?:bit|little) )?(?:longer|shorter|quicker|less time|more time)(?: for ${IT})?(?:,| -|:)? ?(?:to |like |say |maybe |around |about |make ${IT} |so )*(${DUR})`)) || (m = is(`i need (?:a (?:bit|little) )?(?:more|less) time(?: for ${IT})?,? ?(?:to |like |say |maybe |around |about |make ${IT} )*(${DUR})`)))return length(assistantEverydayMinutes(m[1]));
    if((m = is(`(?:(?:change|move|go|make) (?:${IT} )?)?from (?:${DUR}|\\d{1,3}) (?:to|down to|up to) (${DUR})|block(?: off| out)? (${DUR})(?: for (?:${IT}|(?:each|every|the|a) (?:session|time)))?`)))return length(assistantEverydayMinutes(m[1] || m[2]));
    if((m = is(`(?:change|edit|update|set|make|put|increase|reduce) (?:the |its |my )?(?:duration|length) (?:to |at |as )?(\\d{1,3})`)) && Number(m[1]) >= 5)return length(Number(m[1]));
    if((m = is(`(?:${IT} )?(?:usually )?takes (?:me )?(?:about |around |roughly )?(${DUR}),? (?:or )?(?:maybe|actually|more like|sometimes|or|no) (${DUR})`)))return length(assistantEverydayMinutes(m[2]));
    if(is(`(?:make|do) ${IT} (?:a (?:bit|little) |much )?(?:longer|shorter)|(?:a (?:bit|little) )?(?:longer|shorter)|(?:change|edit|update|set) (?:the |its |my )?(?:duration|length|how long(?: ${IT} takes)?)|i need more time(?: for ${IT})?|(?:shorten|lengthen|extend|trim)(?: ${IT})?(?: a (?:bit|little))?`))return assistantEverydayAsk('durationMinutes', `It’s ${base} minutes now. How long should it be?`);
  }

  // Splitting and gaps.
  if(habitLike && type !== 'zero'){
    if((m = is(`(?:(?:wait|leave|keep|put|have|allow)(?: at least| a gap of| a minimum of)?|(?:at least|minimum(?: of)?|a gap of)|(?:with )?(?:a )?(?:minimum|min))? ?(?:gap (?:of )?)?(?:at least )?(${DUR})(?: (?:gap|break|rest|minimum))? (?:between|in between|before(?: doing)?|apart)(?: (?:each|every|the|my|doses?|sessions?|times?|one|ones|them|it|uses?|entries|next|again|and|another|doing))*`)) || (m = is(`(?:space|spread)(?: ${IT}| them)?(?: out)?(?: by)?(?: at least)? (${DUR})(?: apart)?`)) || (m = is(`(?:(?:at least|do them|keep them|sessions?) )*(${DUR}) apart`)) || (m = is(`(?:minimum |min )?gap(?: (?:of|to|is|should be))?:? (?:at least )?(${DUR})`))){
      const minutes = assistantEverydayMinutes(m[1]);
      if(minutes > MAX_MIN_GAP_MINUTES)return assistantEverydayAsk('minGapMinutes', 'The longest gap is 12 hours. Say a gap up to 12 hours, or change how often it repeats instead.');
      return minutes ? set('minGapMinutes', minutes) : null;
    }
    if(is(`no (?:minimum )?(?:gap|break|wait|waiting|spacing)(?: (?:needed|required|necessary|between(?: \\w+)*))?|(?:remove|clear|delete|drop)(?: the| its)? (?:minimum )?(?:gap|spacing|wait)|(?:don't|no) need (?:to wait|a (?:gap|break))(?: between(?: \\w+)*)?|back[- ]to[- ]back is (?:ok|okay|fine)`))return clear('minGapMinutes');
    if((m = is(`(?:(?:i |you )?can )?(?:break|split|chop|cut|divide|do)(?: ${IT})?(?: up)?(?: (?:into|in|as))? (two|three|four|2|3|4) (${DUR})(?: long)? (?:chunks|sessions|pieces|parts|blocks|bits|halves)`))){
      const part = assistantEverydayMinutes(m[2]), whole = part * assistantEverydayNumber(m[1]);
      if(part >= MIN_BREAKABLE_CHUNK_MINUTES && whole <= 720)return {edits:[...(whole === record.durationMinutes ? [] : [{field:'durationMinutes', value:whole}]), ...(record.breakable ? [] : [{field:'breakable', value:true}]), {field:'minChunkMinutes', value:part}]};
    }
    if((m = is(`(?:break|split|chop|cut|divide)(?: ${IT})?(?: up)? (?:into|in) (two|three|half|2|3)(?: halves| parts| pieces)?`))){
      const part = Math.floor((record.durationMinutes || 0) / (m[1] === 'half' ? 2 : assistantEverydayNumber(m[1])));
      if(part >= MIN_BREAKABLE_CHUNK_MINUTES)return {edits:[...(record.breakable ? [] : [{field:'breakable', value:true}]), {field:'minChunkMinutes', value:part}]};
    }
    if((m = is(`(?:i can )?(?:break|split|chop|cut|divide|do)(?: ${IT})?(?: up)?(?: (?:into|in|to))? (?:chunks|sessions|pieces|parts|blocks|bits) of (?:at least )?(${DUR})`)) || (m = is(`(?:(?:i |it |${IT} )?can (?:be )?)?(?:break|split|broken|chop|cut|divide|do|done)(?: ${IT})?(?: up)?(?: (?:into|in|to))? (?:a few |smaller )?(${DUR}) (?:chunks|sessions|pieces|parts|blocks|bits|at a time)`)) || (m = is(`(?:sessions?|chunks?|pieces|blocks|parts)(?: (?:should|must|need to|have to|to))?(?: be)? (?:at least|a minimum of|no (?:less|shorter) than) (${DUR})(?: long| each)?`)) || (m = is(`(?:at least|minimum(?: of)?) (${DUR}) (?:per|each|a|at a) (?:session|chunk|time|sitting|go)`))){
      const minutes = assistantEverydayMinutes(m[1]);
      if(minutes < MIN_BREAKABLE_CHUNK_MINUTES)return {edits:[...(record.breakable ? [] : [{field:'breakable', value:true}]), {field:'minChunkMinutes', value:MIN_BREAKABLE_CHUNK_MINUTES}], note:`The shortest session is ${MIN_BREAKABLE_CHUNK_MINUTES} minutes, so I used that.`};
      return {edits:[...(record.breakable ? [] : [{field:'breakable', value:true}]), {field:'minChunkMinutes', value:minutes}]};
    }
    if(is(`(?:(?:i|you|we) can |it's (?:ok|okay|fine) to |feel free to |allow |(?:ok )?to )?(?:split|splitting|break|breaking|chop|divide)(?: ${IT})?(?: up)?(?: (?:into|in) (?:(?:smaller|a few|several|multiple|shorter|two|three|2|3) )?(?:chunks|sessions|pieces|parts|bits|blocks))?|(?:i )?(?:can )?do ${IT} in (?:(?:smaller|a few|several|multiple|shorter) )?(?:chunks|sessions|pieces|parts|bits)|(?:${IT} )?can be (?:split|broken)(?: up)?|(?:it )?doesn't have to be (?:all )?(?:in )?(?:one go|one sitting|at once)|(?:make ${IT} )?(?:splittable|breakable)`) && !/^i can't/.test(t))return set('breakable', true);
    if(is(`(?:do ${IT} |it has to be |keep ${IT} |must be )?(?:all )?(?:in one (?:go|sitting|session|block|piece|shot|stretch)|at once|as one (?:block|session)|in a single (?:session|sitting|go)|together in one go|straight through)|(?:don't|do not|never|no) (?:split|splitting|break|breaking|chop|divide)(?: ${IT})?(?: up)?|(?:${IT} )?(?:can't|cannot|shouldn't) be (?:split|broken)(?: up)?|one (?:session|block|sitting) only`))return set('breakable', false);
  }

  // Timer, completion, tracked values.
  if(habitLike){
    if((m = is(`(?:have|make|let|get)(?: the| my| its)?(?: running| session)? (?:timer|session)(?: timer)? (?:stop|end|finish|shut off|turn off|cut off)(?: (?:itself|on its own|by itself|automatically))*(?: (?:after|at))? (${DUR})(?: (?:itself|on its own|by itself|automatically))?|(?:the |my )?(?:running )?(?:timer|session) (?:should|must|can|needs to|has to|to|will) (?:stop|end|finish)(?: (?:itself|on its own|by itself|automatically))* (?:after|at) (${DUR})`)) && type !== 'zero'){
      const minutes = assistantEverydayMinutes(m[1] || m[2]);
      return minutes ? set('timerAutoStopMinutes', Math.min(720, minutes)) : null;
    }
    if((m = is(`(?:stop|end|finish)(?: the| my)? (?:timer|session)(?: automatically)? (?:after|at) (${DUR})|(?:timer|session)(?: target| limit)?(?: (?:of|to|is|should (?:stop|end)|stops?|ends?))?(?: (?:after|at))? (${DUR})|(?:set |use |add )?(?:a |the )?(${DUR}) timer|auto[- ]?stop (?:after|at) (${DUR})`)) && type !== 'zero'){
      const minutes = assistantEverydayMinutes(m[1] || m[2] || m[3] || m[4]);
      return minutes ? set('timerAutoStopMinutes', Math.min(720, minutes)) : null;
    }
    if(is(`(?:no|turn off|remove|clear|disable|delete|get rid of|switch off)(?: the| my| its| any)? (?:timer|session) (?:limit|target|auto[- ]?stop|cap)|(?:don't|do not|never) (?:auto[- ]?stop|stop|end)(?: the| my)? (?:timer|session)(?: automatically)?|(?:let|keep) (?:the )?timer (?:keep )?(?:run(?:ning)?|going)(?: until i stop it)?|no auto[- ]?stop`))return clear('timerAutoStopMinutes');
    const markDone = `(?:(?:auto(?:matically)?[- ]?(?:complete|mark|check(?: off)?|finish|log)|mark|check|log|complete|count)(?: ${IT})?(?: off| (?:as )?(?:done|complete|completed|finished))?)`;
    if((m = is(`${markDone}(?: automatically| by itself)? (${DUR}) after (?:the |its |my )?(?:start(?: time)?|it starts|i start)|(?:auto(?:matically)?[- ]?(?:complete|mark|check(?: off)?|finish|log)|mark|complete)(?: ${IT})?(?: off| (?:as )?(?:done|complete|completed|finished))?(?: automatically)? after (${DUR})`)))return set('autoMarkMinutes', assistantEverydayMinutes(m[1] || m[2]));
    if(is(`${markDone} (?:automatically|by itself|on its own|for me|when (?:the |its )?time(?:'s| is) up|when it(?:'s| is) over|when it ends)|auto(?:matically)?[- ]?(?:complete|mark|check|finish|log)(?: ${IT})?(?: off| (?:as )?(?:done|complete|completed|finished))?|assume (?:i did ${IT}|${IT} is done)`))return set('autoMarkMinutes', Math.max(1, record.durationMinutes || 30));
    if(is(`(?:i(?:'ll| will|'d rather| want to| can)? )?(?:mark|check|log|complete|tick)(?: ${IT})?(?: off| (?:as )?(?:done|complete))? (?:myself|manually|by hand|on my own)|(?:don't|do not|never|stop|no|turn off|disable)(?: the)? (?:auto(?:matic(?:ally)?)?[- ]?(?:complet(?:e|ing|ion)|mark(?:ing)?|check(?:ing)?|finish(?:ing)?|log(?:ging)?))(?: ${IT})?(?: off| (?:as )?(?:done|complete))?|(?:don't|stop|do not) (?:mark(?:ing)?|complet(?:e|ing)|log(?:ging)?|check(?:ing)?)(?: ${IT})?(?: off| (?:as )?(?:done|complete))? (?:automatically|by itself|on its own|for me)|(?:manual|manually) (?:completion|complete|mark(?: ${IT})? done)|only (?:done|complete) when i say so`))return clear('autoMarkMinutes');
    if(is(`(?:start|begin|run|use)(?: (?:a|the))?(?: timed)? (?:timer|session) (?:when(?:ever)?|if|each time|every time|once) i (?:tap|touch|press|click)(?: (?:on )?(?:${IT}|the card))?|(?:when(?:ever)?|if|each time|every time|once) i (?:tap|touch|press|click)(?: (?:on )?(?:${IT}|the card))?,? (?:(?:${IT} )?(?:should|must|needs to|has to|to|will) )?(?:start|begin|run|open)s?(?: (?:a|the|my))?(?: timed)? (?:timer|session)|(?:tap|touch|press|click)ing(?: ${IT})? (?:should|must|will|to) (?:start|begin|run)(?: (?:a|the|my))?(?: timed)? (?:timer|session)|(?:start|begin|run|use)(?: (?:a|the))? (?:timer|session) when i tap(?: ${IT}| the card)?|(?:tap(?:ping)?(?: ${IT})?(?: should| to| will)? (?:start|starts|begins?)(?: (?:a|the))? ?(?:timer|session)?)|(?:when|if) i tap(?: ${IT})?,? (?:start|begin|run)(?: (?:a|the))? (?:timer|session)`) && type !== 'zero')return set('tapStartsSession', true);
    if(is(`(?:don't|do not|stop) start(?:ing)?(?: (?:a|the))? (?:timer|session) when i tap(?: ${IT})?|tap(?:ping)?(?: ${IT})?(?: should| to)? (?:just )?(?:log|mark|complete|check)s?(?: ${IT})?(?: off| (?:as )?done)?|(?:when|if) i tap(?: ${IT})?,? (?:just )?(?:log|mark|complete)(?: ${IT})?(?: (?:as )?done)?`) && type !== 'zero')return set('tapStartsSession', false);
    const measure = "(?:my |the |a |an )?(?:weight|number|numbers|value|values|amount|count|reps?|distance|km|kilometers|kms|miles|steps|pages|calories|score|reading|blood pressure|mood|quantity|glasses|cups|sets?|laps?|how (?:many|much|far)(?: \\w+){0,2})";
    if((m = is(`(?:log|track|record|enter|save|note|write down|keep track of|measure|count) ${measure}(?: (?:each|every) (?:time|session|day))?(?: (?:i|we) \\w+)?(?: (?:each|every) (?:time|session|day))?|ask (?:me )?(?:for )?${measure}(?: (?:each time|every time|when i (?:finish|log(?: ${IT})?|complete ${IT}|'m done|am done)|after|at the end))?|track(?:ing)? (?:a )?values?`)))return set('trackValue', true);
    if(is(`(?:don't|do not|stop|no need to|no longer|quit) (?:ask(?:ing)?|track(?:ing)?|log(?:ging)?|record(?:ing)?)(?: me)?(?: for)? (?:a |an |the |my )?(?:weight|numbers?|values?|amounts?|counts?|distance|reps?|steps|pages)(?: (?:each|every) time)?|(?:no|turn off|disable) (?:value|number)(?: tracking| prompt)?|turn off value tracking`))return set('trackValue', false);
  }

  // Visits. Checked before places and logs: "mark it done when I get there".
  if(habitLike){
    m = is(`(?:auto(?:matically)?[- ]?)?(?:mark|check|count|log|complete|tick)(?: ${IT}| me)?(?: off| in| (?:as )?(?:done|complete|completed|finished))?(?: automatically)? (?:when(?:ever)?|once|if|as soon as|after) (?:i(?:'m| am)?|i've) ?(?:get|arrive|arrived|go|reach|visit|show up|gotten)?(?: (?:to|at|in|there|here))*(?: (?:the |my )?(.+?))?|(?:done|complete) (?:when(?:ever)?|once|as soon as) i (?:arrive|get there|get here|visit|show up)()|(?:auto(?:matic(?:ally)?)?[- ]?)(?:check[- ]?in|complete|mark(?: done)?) on (?:arrival|visit)()|mark (?:${IT} )?done on (?:arrival|visit)()`);
    if(m && !/^(?:it|this)?$/.test('x' + (m[1] || ''))){
      const where = (m[1] || '').replace(/^(?:there|here|home from)$/, '');
      if(!where || /^(?:the )?place$/.test(where)){
        if(!(record.locationIds || []).length)return assistantEverydayAsk('places', 'Which place should count as the visit?');
        return set('autoCompleteOnVisit', true);
      }
      const place = assistantEverydayPlace(where, ctx);
      if(place){
        const edits = [{field:'autoCompleteOnVisit', value:true}];
        const current = record.locationIds || [];
        if(!current.includes(place.id))edits.unshift({field:'places', value:current.concat(place.id)});
        return {edits, firstPlace:!current.length};
      }
    }
    if(is(`(?:don't|do not|stop|never|no longer)(?: automatically| auto)? (?:mark(?:ing)?|check(?:ing)?|complet(?:e|ing)|count(?:ing)?|log(?:ging)?)(?: ${IT}| me)?(?: off| in| (?:as )?(?:done|complete))?(?: automatically)? (?:when|once|if) i (?:arrive|get there|get here|visit|show up|'m there)(?: .+)?|no (?:auto )?(?:check[- ]?in|visit completion)`))return set('autoCompleteOnVisit', false);
  }

  // Places.
  if(is(`(?:no|remove|clear|delete|drop|take off|get rid of)(?: the| its| my| any| all| all the| all of the)? (?:location|place|address|venue)s?(?: (?:needed|required|necessary))?|(?:${IT} )?(?:doesn't|does not) (?:need|have|require) a (?:location|place)|don't need (?:a |to be at a )?(?:location|place)`)){
    const edits = [{field:'places', value:null, op:'clear'}];
    if(habitLike && record.anywhereAllowed === false)edits.push({field:'anywhereAllowed', value:true});
    return {edits};
  }
  if(is(`(?:${IT} )?(?:doesn't|does not|don't) (?:matter|care) where(?: (?:i do ${IT}|i am|it is))?|(?:i can |can |i could )?(?:do ${IT} )?(?:from )?(?:anywhere|wherever)(?: (?:i am|i want|is fine|works|is ok(?:ay)?))?|any (?:place|location)(?: (?:is fine|works))?|not (?:just|only) (?:there|at (?:the |my )?.+)`)){
    if(kind === 'event')return (record.locationIds || []).length ? clear('places') : null;
    return record.anywhereAllowed !== false && !(record.locationIds || []).length ? {answer:'It can already be done anywhere. Name a saved place to tie it to one.'} : set('anywhereAllowed', true);
  }
  if(is(`(?:no|remove|clear|forget)(?: the| my| any)? (?:place|location) preferences?|(?:i )?(?:have|don't have) (?:no|a|any) (?:place|location) preference|(?:no|don't have a) preferred (?:place|location)`) && habitLike)return clear('locationPrefs');
  if(is(`(?:change|edit|update|set|add|pick|choose|new)(?: the| its| a| an| my| another)? (?:location|place|venue|address)|change where(?: i do ${IT}| ${IT} (?:happens|is))?|where`) && !flags.question)return assistantEverydayAsk('places', ctx.places.length ? 'Which place?' : 'You have no saved places yet. Add one in Settings, under locations, then choose it here.');
  if((m = is(`(?:not|never|no longer|don't do ${IT}|don't go|stop doing ${IT}|remove|delete|drop|take off|i don't (?:do ${IT}|go))(?: (?:at|in|to|from))? (?:the |my )?(.+?)(?: (?:anymore|any more|as a (?:place|location)|from the (?:places|list)|place|location))?`))){
    const place = assistantEverydayPlace(m[1], ctx), current = record.locationIds || [];
    if(place && current.includes(place.id)){
      const left = current.filter(id => id !== place.id), edits = [{field:'places', value:left.length ? left : null, op:left.length ? 'set' : 'clear'}];
      if(!left.length && habitLike && record.anywhereAllowed === false)edits.push({field:'anywhereAllowed', value:true});
      return {edits};
    }
    if(place && habitLike && !/^(?:remove|delete|drop|take)/.test(t)){
      return set('locationPrefs', {...(record.locationPrefs || {}), [place.id]:'avoid'});
    }
  }
  if(habitLike && (m = is(`avoid(?: doing ${IT})?(?: (?:at|in|going to))? (?:the |my )?(.+)`))){
    const place = assistantEverydayPlace(m[1], ctx);
    if(place)return set('locationPrefs', {...(record.locationPrefs || {}), [place.id]:'avoid'});
  }
  // "Choose Home as its location", "put Home in the allowed places": exactly
  // one saved name, and only words that frame a place around it.
  {
    const named = assistantEverydayFramed(t, ctx.places, /\b(?:places?|locations?|venue)\b/, 'restrict|limit|keep|allowed|allow|list|only|spot|where|happens?|done|do');
    if(named)return {edits:[{field:'places', value:flags.also || /\b(?:add|also|too|include)\b/.test(t) ? [...new Set((record.locationIds || []).concat(named.id))] : [named.id]}], firstPlace:habitLike, placesOnly:/\b(?:only|restrict|limit)\b/.test(t)};
    if(habitLike && (m = is(`(?:the |my )?(.+?) (?:works|is|would be|suits (?:me|${IT})|fits) (?:the )?(?:best|better|ideal|my favou?rite|preferred)(?: (?:place|spot|location))?(?: (?:for|to do) (?:${IT}|me|my .+))?`)) && assistantEverydayPlace(m[1], ctx))return set('locationPrefs', {...(record.locationPrefs || {}), [assistantEverydayPlace(m[1], ctx).id]:'high'});
  }
  m = is(`(?:(?:(?:set|change|update|switch|make|move|put)(?: (?:the|its|my|${IT}))?(?: (?:location|place|venue|address))?(?: (?:to|to be|as|be|over to))?|(?:the |its |my )?(?:location|place|venue|address|where)(?: (?:is|to|should be))?:?|add|also|also at|and|or|we're meeting at|(?:we |they )?(?:meet|meeting) at|i (?:need|have) to be at|(?:need|have) to be at|be at|i go to|go to|i (?:usually |always |normally |only |mostly )?(?:do|walk|run|jog|exercise|train|work out|go|swim|study|read|practice|bike|play|eat|shop|buy|work|pray|meditate|write)(?: ${IT})? (?:at|in|to|from)|${IT}(?:'s| is| should be| needs to be| has to (?:be|happen)| must (?:be|happen)| happens)(?: (?:now|only))?(?: (?:at|in))?|(?:only|just)(?: (?:at|in|from))?|prefer(?:ably)?(?: (?:at|to do ${IT} at|to be at|doing ${IT} at))?|i prefer|i'd rather(?: do ${IT})?(?: (?:at|be at))?|ideally(?: (?:at|in))?|best (?:at|in)|usually (?:at|in)|near|close to) )?(?:the |my |our )?(.+?)(?: (?:for ${IT}|now|only|too|as well|as a (?:place|location|spot)(?: too| as well)?|also|instead|as (?:the|its|my) (?:place|location)|place|location|is (?:best|preferred|better)|preferred))*`);
  if(m && ctx.places.length){
    const names = m[1].replace(/^(?:either|both) /, '').split(/\s*(?:,| or | and )\s*(?:at |in )?(?:the |my |our )?/).filter(Boolean);
    const hits = names.map(value => assistantEverydayPlace(value, ctx));
    if(hits.length && hits.every(Boolean)){
      const ids = [...new Set(hits.map(place => place.id))], current = record.locationIds || [];
      const soft = habitLike && /\b(?:prefer\w*|rather|ideally|best|better)\b/.test(t), only = /\b(?:only|just)\b/.test(t) || flags.only;
      if(soft)return set('locationPrefs', {...(record.locationPrefs || {}), ...Object.fromEntries(ids.map(id => [id, 'high']))});
      const add = flags.also || /\b(?:add|also|too|as well)\b/.test(t) || /^(?:and|or) /.test(t);
      return {edits:[{field:'places', value:add ? [...new Set(current.concat(ids))] : ids}], firstPlace:habitLike && !(add && current.length) && !/\b(?:usually|normally|mostly)\b/.test(t), placesOnly:only};
    }
  }

  if(habitLike && (m = is(`(?:i )?(?:prefer|like|would rather(?: go to)?)(?: (?:doing ${IT}|to do ${IT}|going to))?(?: (?:at|in))? (?:the |my )?(.+?),? but (?:the |my )?(.+?) (?:is|are|would be|works?)(?: (?:ok(?:ay)?|fine|good|too|also|as well|acceptable))*`))){
    const a = assistantEverydayPlace(m[1], ctx), b = assistantEverydayPlace(m[2], ctx);
    if(a && b && a.id !== b.id)return {edits:[{field:'places', value:[a.id, b.id]}, {field:'locationPrefs', value:{...(record.locationPrefs || {}), [a.id]:'high'}}], firstPlace:true};
  }

  // Weather.
  if(habitLike){
    const sky = '(?:weather|forecast|temperature|temp|conditions)';
    if(is(`show me(?: the)? ${sky} (?:on|here|for)(?: ${IT}| the card| here)?`))return set('showWeather', true);
    if(is(`(?:(?:show|display|include|add|turn on|enable|see|put|give me|tell me|i (?:want|need|like) to see|want to see|have)(?: me)?(?: the| a)?(?: current| local)? ${sky}(?: (?:forecast|for (?:it|this)|on (?:it|this|the card|the item|the home list)|here|when i look at ${IT}|too))*|${sky} on)`))return set('showWeather', true);
    if(is(`(?:hide|remove|turn off|disable|don't (?:need to see|need|show|want(?: to see)?)|do not show|no|stop showing|get rid of|i don't (?:need|want|care)(?: to see| about)?)(?: me)?(?: the| any)? ${sky}(?: (?:forecast|for (?:it|this)|on (?:it|this|the card)|here|anymore))*|${sky} off`) && !/profile|rules?/.test(t)){
      if(/care about|^(?:no|remove) (?:the )?conditions/.test(t))return clear('weatherProfile');
      return set('showWeather', false);
    }
    if(is(`(?:ignore|forget|never mind|don't (?:check|worry about|use|consider|look at))(?: the| about the| about)? weather(?: (?:for (?:it|this)|rules?|profile))*|(?:the )?weather (?:doesn't|does not) matter|(?:do ${IT} )?(?:rain or shine|(?:in )?any weather|(?:no matter|regardless of|whatever) (?:the |what the )?weather(?: is)?)|(?:remove|clear|delete|drop|no|turn off)(?: the| its| all| any| my)*(?: weather)? (?:profile|rules?|limits?|restrictions?|conditions?)`) && (/weather|rain or shine/.test(t)))return clear('weatherProfile');
    const saved = assistantEverydayFramed(t, assistantFocusSettings().weatherProfiles || [], /\b(?:weather|profile|preset|rules?|conditions)\b/, 'weather|profile|preset|rules?|conditions|apply|setting|settings|turn|needs?|require');
    if(saved)return set('weatherProfile', {mode:'profile', profileId:saved.id});
    const source = assistantEverydayFramed(t, ctx.places, /\b(?:weather|forecast)\b/, "weather|forecasts?|fetch|get|show|check|source|should|must|come|comes|from|at|near|follow|temperature|pull|card's|item's|place|location");
    if(source)return set('weatherLocationId', source.id);
    if((m = is(`(?:use|show|check|get|take|go by)(?: the)? ${sky} (?:at|for|in|from|near|of) (?:the |my )?(?:saved )?(.+?)(?: (?:location|place|address))?`)) || (m = is(`(?:use|take|go by)(?: the| my)? (?:saved )?(.+?)(?: (?:location|place|address))? for (?:the |its )?(?:weather|forecasts?)`))){
      if(/^(?:place|location|venue|spot|same place|place i do it|its place)$/.test(m[1]))return set('showWeatherAtLocation', true);
      const place = assistantEverydayPlace(m[1], ctx);
      if(place)return (record.locationIds || []).length === 1 && record.locationIds[0] === place.id && !record.weatherLocationId ? set('showWeatherAtLocation', true) : set('weatherLocationId', place.id);
    }
    if((m = is(`(?:use|apply|switch to|set|pick|choose|change to)(?: (?:it|this) to)?(?: the| my| a)?(?: (?:existing|saved|own))* (.+?)(?: weather)? ?(?:profile|preset|rules|settings|weather)`))){
      const words = m[1].replace(/\bweather\b/g, '').trim().split(/\s+/).filter(word => word && word !== 'and' && word !== '&');
      const rows = (ctx.settings.weatherProfiles || []).filter(profile => {const label = assistantNormText(profile.name); return words.length && words.every(word => new RegExp(`\\b${assistantEverydayEscape(word)}`).test(label));});
      if(rows.length === 1)return set('weatherProfile', {mode:'profile', profileId:rows[0].id});
      if(rows.length > 1)return assistantEverydayAsk('weatherProfile', 'Which weather profile?', rows.map(row => ({id:row.id, label:row.name})));
    }
    const read = assistantEverydayWeather(t, ctx);
    if(read && type !== 'zero')return {edits:[{field:'weatherRules', value:read.rules}]};
    if(is('.*\\bhumid(?:ity)?\\b.*') && !flags.question)return {answer:'Weather rules here can use temperature, rain, snow, wind, UV, and air quality. Humidity isn’t available, but “feels like” temperature includes it: for example “feels like under 85”.'};
  }

  // Order.
  if(habitLike){
    if(is(`(?:remove|clear|delete|drop|cancel|break|undo)(?: the| this| its| all| any| my)*(?: (?:order|schedule|sequence))?(?: links?| order| sequence| connection| pairing)|unlink(?: ${IT})?(?: from .+)?|(?:${IT} )?(?:doesn't|does not|don't) (?:have|need) to (?:be |go |come |happen |follow )?(?:right |directly )?(?:after|before|with|follow) .+|no (?:longer|need to be) (?:after|before) .+|not (?:after|before|linked to) .+|(?:the )?order doesn't matter|in any order`) && !/^(?:remove|clear|delete|drop)(?: the| all| any| my)* links?$/.test(t)){
      const said = t.match(/^.*\b(?:after|before|with|follow|linked to|from) (.+?)(?: any ?more)?$/)?.[1], links = record.scheduleLinks || [];
      const item = said && assistantEverydayOtherItem(said, ctx);
      if(said && !item)return null;
      if(!links.length)return {answer:'It isn’t linked to another item, so there is no order to remove.'};
      const left = item ? links.filter(link => link.anchorHid !== item.hid) : [];
      return item && left.length === links.length ? {answer:`It isn’t linked to ${item.name}.`} : left.length ? set('scheduleLinks', left) : clear('scheduleLinks');
    }
    m = is(`(?:(?:do|put|have|schedule|move|make|place|go)(?: ${IT})?(?: (?:happen|go|come|be))? |${IT}(?: is| goes| comes| happens| should (?:be|go|come|happen)| has to (?:be|come)| needs to (?:be|come))? |always |also |only |i (?:want to )?do ${IT} )*(right |directly |immediately |straight |just |sometime |shortly |soon )?(after|before|following|once i(?:'m| am)? (?:done|finish(?:ed)?)(?: with)?)(?: i(?:'ve)?(?: do| go to| finish(?:ed)?| done| have| take| read)?)? (?:doing )?(.+?)(?: on the same day| the same day|, same day)?`);
    if(m){
      const item = assistantEverydayOtherItem(m[3], ctx);
      if(item){
        if(item.appointment)return null;
        const direct = /right|direct|immediate|straight|just/.test(m[1] || ''), before = m[2] === 'before';
        const link = {anchorHid:item.hid, direction:before ? 'before' : 'after', adjacency:direct ? 'direct' : 'sometime', requireSameDay:direct || /same day/.test(t)};
        const kept = flags.also ? (record.scheduleLinks || []).filter(row => row.anchorHid !== item.hid) : [];
        return set('scheduleLinks', kept.concat(link));
      }
    }
    if((m = is(`(?:follow ${IT} with|(?:and )?then(?: do)?|next is|right after(?:wards)?,? do) (.+?)(?: (?:after(?:wards)?|next|right after))?`))){
      const item = assistantEverydayOtherItem(m[1], ctx);
      if(item && !item.appointment)return set('scheduleLinks', (record.scheduleLinks || []).filter(row => row.anchorHid !== item.hid).concat({anchorHid:item.hid, direction:'before', adjacency:/^follow|right after/.test(t) ? 'direct' : 'sometime', requireSameDay:true}));
    }
    m = is(`(?:do |keep |put |have |schedule )?(?:${IT} )?(?:on )?(?:the )?same day as (.+)|(?:do |keep |put |have |schedule )?(?:${IT} )?(?:together|along) with (.+)|(?:pair|combine|group|stack|link)(?: ${IT})? (?:with|to) (.+)`);
    if(m){
      const item = assistantEverydayOtherItem(m[1] || m[2] || m[3], ctx);
      if(item && !item.appointment)return set('scheduleLinks', [{anchorHid:item.hid, direction:'after', adjacency:m[1] ? 'sometime' : 'direct', requireSameDay:true}]);
    }
  }

  // Topics.
  {
    const catalog = ctx.settings.topics || [], known = value => catalog.find(topic => topic.toLowerCase() === value.toLowerCase()), group = '(?:topic|tag|category|group|label|folder|list|section|area)s?';
    const bare = value => value.replace(/^["“']|["”']$/g, '');
    const pretty = text => prettyName(bare(text)), prettyName = value => known(value) || (value === value.toLowerCase() ? value.charAt(0).toUpperCase() + value.slice(1) : value);
    const read = value => {
      const text = value.replace(/^(?:the|a|an|my) /i, '').replace(/^["']|["']$/g, '').trim();
      if(known(text))return [known(text)];
      const parts = text.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/).map(part => part.replace(/^(?:the|my) /i, '').trim()).filter(Boolean);
      return parts.every(known) ? parts.map(known) : null;
    };
    const current = record.topics || [], source = raw.replace(/[‘’]/g, "'").replace(/[.!?\s]+$/, '').trim();
    const said = value => {const at = source.toLowerCase().lastIndexOf(value.toLowerCase()); return at >= 0 ? source.slice(at, at + value.length) : value;};
    const put = (topics, replace) => {
      const next = replace ? topics : [...new Set(current.concat(topics))];
      return next.length === current.length && next.every(topic => current.includes(topic)) ? {answer:`It is already in ${topics.join(' and ')}.`} : set('topics', next);
    };
    if(is(`(?:no|remove|clear|delete|drop)(?: the| its| all| any| all the| my)* ${group}|untag(?: ${IT})?`))return current.length || !habitLike ? clear('topics') : {answer:'It has no topics.'};
    if((m = is(`(?:remove|delete|drop|take off|take)(?: ${IT})?(?: (?:from|out of|off))?(?: the)? (.+?)(?: ${group})?|untag (?:${IT} )?(?:from |as )?(?:the )?(.+)|(?:not|no longer|not in)(?: in)?(?: the)? (.+?)(?: ${group})?(?: anymore)?`))){
      const drop = read(m[1] || m[2] || m[3]);
      if(drop && drop.some(topic => current.includes(topic))){const left = current.filter(topic => !drop.includes(topic)); return left.length ? set('topics', left) : clear('topics');}
      if(drop && !/^(?:not|no longer)\b/.test(t) && !assistantEverydayPlace(m[1] || m[2] || m[3], ctx))return {answer:`It isn’t in ${drop.join(' or ')}.`};
    }
    if((m = is(`(?:change|switch|set|update|make)(?: the| its| my)? ${group} (?:to|as|be) (.+)|(?:the )?${group}(?: is| should be)?:? (.+)`))){
      const value = m[1] || m[2], topics = read(value);
      if(topics)return put(topics, true);
      if(value.length <= 32 && !/\b(?:and|or)\b/.test(value) && !/^(?:it|this|to|what|is)\b/.test(value))return put([pretty(said(value))], true);
    }
    if(is(`(?:add|set|change|pick|choose|edit|update|use|give ${IT})(?: (?:a|an|the|its|my|another|new|different))* ${group}(?: (?:to|for) ${IT})?`))return assistantEverydayAsk('topics', `Which topic? ${catalog.length ? `You have ${catalog.slice(0, 6).join(', ')}. ` : ''}A new name works too.`);
    if((m = is(`(?:tag|label|file|mark) (?:as|under|with) (.+?)(?: ${group})?`)) && m[1].length <= 32 && m[1].split(' ').length <= 3 && !/^(?:done|complete|completed|finished|important|urgent|not|high|low|p\\d)\b/.test(m[1]))return put(read(m[1]) || [pretty(said(m[1]))], false);
    if((m = is(`(?:add|put|file|place|move|assign|sort)(?: ${IT})? (?:in|into|to|under|with)(?: the| my)? (.+?)(?: ${group})?|(?:tag|label|categorize|classify|file|mark|group)(?: ${IT})?(?: (?:as|with|under|in|to))? (.+?)(?: ${group})?|add(?: the| a)?(?: new)? ${group} (?:called |named )?(.+)|add(?: the| a)? (.+?) ${group}|(?:it|this)(?:'s| is)? (?:goes|belongs|part of)(?: (?:in|under|to|with))?(?: the| my)? (.+?)(?: ${group})?|(?:new|create(?: a)?(?: new)?) ${group}:? (?:called |named )?(.+)`))){
      const value = m.slice(1).find(Boolean).replace(/^(?:the|my|an?) (?=\S)/, ''), topics = read(value);
      if(topics)return put(topics, false);
      const named = new RegExp(`\\b${group}\\b|^(?:tag|label|categorize)\\b`).test(t);
      if(named && value.length <= 32 && value.split(' ').length <= 3 && !/\b(?:and|or|https?|www)\b|^(?:it|this|a|new)\b/.test(value))return put([pretty(said(value))], false);
    }
    if(habitLike && read(t) && catalog.length && !assistantEverydayPlace(t, ctx))return put(read(t), false);
  }

  // Pin.
  if(is(`(?:un-?pin|take ${IT} off the top)(?: ${IT})?|(?:don't|do not|stop) (?:pin(?:ning)?|keep(?:ing)?)(?: ${IT})?(?: (?:at|on|to) (?:the )?top)?|not pinned|remove the pin`))return set('pinned', false);
  if(is(`pin(?: ${IT})?(?: (?:to|at|on) (?:the )?(?:top|home|home screen|list))?|(?:keep|stick|put|leave|have|show|move)(?: ${IT})? (?:pinned|(?:up )?(?:at|on|to) (?:the )?(?:very )?top)(?: of (?:the |my )?(?:list|home|screen))?|(?:always )?(?:at the top|on top)|(?:make )?${IT} pinned|favou?rite(?: ${IT})?|star(?: ${IT})?`))return set('pinned', true);

  // Snooze, skip, breaks.
  if(habitLike){
    if(is(`(?:(?:${IT}|the appointment|the meeting) )?(?:is |was |got |has been |'s )?(?:cancell?ed|called off)`))return {answer:'I can’t remove items from this chat. If it isn’t happening, open this item’s actions and tap “remove”; you can undo it right after. If it’s only on hold, say “snooze for a week”.'};
    if(is(`(?:i )?(?:skipped|missed|forgot) (?:yesterday's|today's|last night's|this morning's|the last one)(?: (?:one|session|dose))?`) || is(`(?:i )?(?:skipped|missed|forgot|didn't get to)(?: (?:${IT}|about ${IT}|to do ${IT}))?(?: (?:yesterday|last night|today|this (?:morning|week)|(?:on )?${ASSISTANT_EVERYDAY_DAY}))?`))return {answer:'A day without a log already counts as missed, so there is nothing to change. If you did do it, say “did it yesterday”.'};
    if(is(`(?:not |only |just |except |pause ${IT} |stop ${IT} |do ${IT} )*(?:in|during|for|over)? ?(?:the )?(?:winter|summer|spring|fall|autumn)(?: ?time| months?| only| season)?`))return {answer:'Items don’t follow seasons. To sit one out, snooze it until a date, for example “snooze until April 1”.'};
    if(is(`(?:never|not|no|avoid)(?: ${IT})? (?:on )?(?:back[- ]to[- ]back|consecutive|two) days(?: in a row)?|(?:not|never)(?: ${IT})? two days in a row|(?:(?:leave|keep|have|with) )?(?:at least )?(?:a|one|two|three|1|2|3|a couple of|a few) (?:rest )?days? (?:between|in between|off between|apart)(?: .*)?`) && kind === 'habit')return {answer:'The gap between sessions goes up to 12 hours. To keep a rest day, say “every other day”, or pick days, like “Mon, Wed, Fri”.'};
    if(is(`(?:start|run|begin|set off|kick off) (?:a |the )?(?:${ASSISTANT_EVERYDAY_DUR}[- ])?(?:timer|stopwatch|countdown)(?: for ${ASSISTANT_EVERYDAY_DUR})?(?: now)?`) && /\d|hour|half/.test(t))return {answer:'I can’t start the timer from here. Open this item’s actions and tap “timer”. To stop it on its own, say “stop the timer after 20 minutes”.'};
    const hide = `(?:snooze|pause|hide|mute|silence|suspend|freeze|shelve|stop showing(?: me)?|don't show(?: me)?|do not show(?: me)?|put(?: ${IT})? on hold|put(?: ${IT})? off|take a break(?: from)?|hold off(?: on)?|remove|ignore|skip|give me a break(?: from)?|leave out)`;
    const when = '((?:until|till|til) .+|for .+|today|tonight|tomorrow|this week|this month|the rest of .+)';
    if((m = is(`${hide}(?: ${IT})?(?: again| on hold)? ${when}`)) && !/^remove/.test(t) && !(/^(?:skip|ignore)/.test(t) && / for .*(?:reason|now$)/.test(t))){
      if(/^tomorrow$/.test(m[1])){
        const day = assistantAddCalendarDays(assistantDayBase(ctx.now), 1);
        return assistantEverydayDropDay(day, ctx);
      }
      const ts = assistantEverydaySnooze(m[1], ctx);
      if(ts != null)return ts > ctx.now + 200 * 86400000 ? null : set('snoozedUntil', ts);
    }
    // "Pause it while I'm away next week" covers those seven days, not today.
    if(is(`(?:${hide}(?: ${IT})? )?(?:while |when |because |as )?(?:i'm |i am |i'll be |i will be |we're )?(?:(?:on |a )*(?:vacation|holiday|leave|trip)|away|traveling|travelling|busy|off|out(?: of town)?)?(?: ?(?:for|all|during))? ?next week`) && !/^next week$/.test(t)){
      const start = assistantUpcomingWeekday(1, ctx.now, true);
      return set('snoozedDates', [...new Set([...habitUpcomingSnoozedDates(record, ctx.now), ...Array.from({length:7}, (_, i) => dateKey(assistantAddCalendarDays(start, i)))])].sort());
    }
    // Several days at once, and the item's own name: "no walk tomorrow",
    // "skip tomorrow and Friday".
    {
      const own = assistantEverydayEscape(assistantNormText(record.name || '')), one = `(?:tomorrow|(?:this |next )?${ASSISTANT_EVERYDAY_DAY}|${ASSISTANT_EVERYDAY_DATE})`;
      const off = own && is(`(?:skip|not|no|(?:i )?(?:can't|cannot|won't|won't be able to)(?: do| make| go to| go)?)(?: (?:(?:the |my |to )?${own}s?|${IT}))? (?:on )?(${one}(?:(?:,| and| or|, and) (?:on )?${one}){0,5})`);
      const days = off && !/(?:sun|mon|tues|wednes|thurs|fri|satur)days\b/.test(off[1]) ? off[1].split(/,? (?:and|or) (?:on )?|, /).map(part => assistantEverydayDateOrDay(part, ctx)) : [];
      if(days.length && days.every(day => day != null) && !(days.length === 1 && is(`(?:skip|not|no) ${one}`))){
        if(days.length === 1){const out = assistantEverydayDropDay(days[0], ctx, /tomorrow|this |next |can't|cannot|won't/.test(t)); if(out)return out;}
        else if(/^(?:skip|(?:i )?(?:can't|cannot|won't))|tomorrow|this |next /.test(t))return set('snoozedDates', [...new Set([...habitUpcomingSnoozedDates(record, ctx.now), ...days.map(day => dateKey(day))])].sort());
      }
      if((m = is(`skip(?: ${IT})? (?:for )?the next (${ASSISTANT_EVERYDAY_NUMBER}|couple(?: of)?|few) days`)))return set('snoozedUntil', assistantAddCalendarDays(assistantDayBase(ctx.now), /couple/.test(m[1]) ? 2 : /few/.test(m[1]) ? 3 : assistantEverydayNumber(m[1])));
    }
    if(is(`${hide.replace('|remove|ignore|skip', '')}(?: ${IT})?(?: for (?:a while|a bit|now|some time|a little while))?(?: later)?|(?:not now|later|maybe later|remind me (?:about ${IT} )?later|ask me later|do ${IT} later|i(?:'ll| will) do ${IT} later|not right now)`) && !/^(?:mute|silence)/.test(t))
      return assistantEverydayAsk('snoozedUntil', 'How long should I hide it? For example “until tomorrow”, “for 3 hours”, or “until Monday”.');
    if(is(`not (?:today|tonight)|(?:i'm )?(?:not|won't be) (?:doing|going|going to do)(?: ${IT})? (?:today|tonight)|(?:skip|no) (?:today|today's|it today|this one|this time)|(?:i )?(?:can't|cannot|won't)(?: do ${IT}| make ${IT}| go)? today|(?:i'm )?(?:too )?(?:busy|tired|sick) today|(?:not feeling (?:it|well)|taking (?:today|the day) off|take today off|day off today)(?: today)?|give me the day off`))return set('snoozedUntil', assistantAddCalendarDays(assistantDayBase(ctx.now), 1));
    if(is(`not this week|skip (?:it )?this week|(?:i )?(?:can't|cannot|won't)(?: do ${IT}| make ${IT})? this week|take (?:this|the) week off`))return set('snoozedUntil', assistantUpcomingWeekday(1, ctx.now, true));
    if((m = is(`(?:i'm|i am|i'll be|i will be|we're|we are)?(?: ?(?:on|going on))? ?(?:a )?(?:vacation|holiday|away|traveling|travelling|sick|out(?: of town)?|injured|resting|off|busy|on a trip|on leave|gone|hurt|recovering)(?:,? (?:so )?(?:snooze|pause|hide)(?: ${IT})?)? ((?:until|till|til) .+|for .+|this week|today)`))){
      const ts = assistantEverydaySnooze(m[1], ctx);
      if(ts != null && ts < ctx.now + 200 * 86400000)return set('snoozedUntil', ts);
    }
    if((m = is(`(?:i'm|i am) (?:sick|away|on vacation|traveling|travelling|busy|injured|hurt|out of town|tired),? (?:so )?(?:snooze|pause|hide|skip|stop)(?: ${IT})? ((?:until|till|til|for) .+)`))){
      const ts = assistantEverydaySnooze(m[1], ctx);
      if(ts != null)return set('snoozedUntil', ts);
    }
    if((m = is(`(?:resume|restart|start(?: ${IT})? (?:up )?again|bring(?: ${IT})? back|show(?: ${IT})? (?:again|starting)|unpause|pick(?: ${IT})? (?:back )?up again|continue|get back to)(?: ${IT})?(?: again)? (?:on |from |in |after )?(.+)`))){
      const ts = assistantEverydayDateOrDay(m[1], ctx) ?? assistantEverydaySnooze(`for ${m[1]}`, ctx);
      if(ts != null && ts > ctx.now)return set('snoozedUntil', ts);
    }
    if(is(`(?:un-?snooze|un-?pause|un-?hide|wake|resume|restart)(?: ${IT})?(?: (?:up|now|again))?|(?:bring|put)(?: ${IT})? back(?: (?:on (?:the|my) (?:list|agenda)|now|up))?|(?:see|show)(?: ${IT})?(?: (?:again|now|on (?:the|my) list))+|(?:stop|cancel|end|clear|remove)(?: the| this| my)? (?:snooze|snoozing|pause|break|pausing)|i'm back(?:,? (?:show|resume|bring|unsnooze|unpause|start)(?: ${IT})?(?: (?:again|back))?)?|no longer (?:snoozed|paused)|start showing(?: ${IT})?(?: again)?`))
{
      const skipped = habitUpcomingSnoozedDates(record, ctx.now).length, off = [...(record.snoozedUntil ? clear('snoozedUntil').edits : []), ...(skipped ? clear('snoozedDates').edits : [])];
      return off.length ? {edits:off} : {answer:'It isn’t snoozed, so it already shows as usual.'};
    }
    if((m = is(`(?:don't|do not|stop|no longer|un-?) ?(?:skip|skipping)(?: ${IT})?(?: (?:on|for))? (.+)|(?:put|bring|add)(?: ${IT})? back (?:on|for) (.+)`))){
      const day = assistantEverydayDateOrDay(m[1] || m[2], ctx), kept = habitUpcomingSnoozedDates(record, ctx.now);
      if(day != null && kept.includes(dateKey(day))){
        const left = kept.filter(key => key !== dateKey(day));
        return left.length ? set('snoozedDates', left) : clear('snoozedDates');
      }
      if(day != null && kept.length)return {answer:`${new Date(day).toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'})} isn’t skipped.`};
    }
    if((m = is(`(?:(?:i )?(?:can't|cannot|won't|won't be able to)(?: do| make| go to| go| come| be there)?(?: ${IT})?|skip(?: ${IT})?|not|cancel(?: ${IT})?|drop(?: ${IT})?|take|no|don't (?:do|plan|schedule)(?: ${IT})?)(?: (?:on|for))? (tomorrow|(?:this |next )?(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?:'s)?(?: off| plan)?`))){
      const day = assistantEverydayDateOrDay(m[1], ctx);
      const out = day != null && assistantEverydayDropDay(day, ctx, /tomorrow|this|next|off/.test(t));
      if(out)return out;
    }
  }

  // Links and shared display.
  {
    const url = raw.match(/(?:https?:\/\/|www\.)[^\s,;]+/i), links = record.links || [], fresh = value => assistantParseLinksArg(value);
    const merge = rows => rows?.length ? set('links', links.filter(link => !rows.some(row => row.kind === link.kind && row.value === link.value)).concat(rows)) : null;
    if(url){
      const rest = assistantNormText(raw.replace(url[0], ' ')).replace(/[:.!,]+/g, ' ').trim();
      if(/^(?:(?:add|attach|include|save|put|use|set|open|here|is|here's|the|a|an|my|this|its|link|links|url|website|web|page|site|zoom|meet|teams|google|webex|facetime|video|call|meeting|playlist|spotify|youtube|recipe|to|for|it|as|join|at|with|please|new|online|menu|map|doc|and)\s*)*$/.test(rest))return merge(fresh([url[0].replace(/[.!?]+$/, '')]));
    }
    m = raw.match(/^(?:please\s+)?(?:(?:add|attach|save|set|use|put|include)\s+)?(?:(?:the|a|an|my|their|his|her|this)\s+)?(?:(?:phone|cell|mobile|contact|telephone)(?:\s+number)?|number|tel|call)\s*(?:is|:|to|at|of)?\s*(\+?\(?\d[\d\s().-]{5,}\d)[.!\s]*$/i);
    if(m)return merge(fresh([m[1].trim()]));
    m = raw.match(/^(?:please\s+)?(?:(?:add|attach|save|set|use|put|include)\s+)?(?:i can\s+)?(?:(text|sms|whatsapp|facetime|call|phone|ring)\s+)?(?:(?:the|a|an|my|their|his|her|this|our)\s+)?(?:[\p{L}]+(?:['’]s)?\s+){0,2}?(?:(?:phone|cell|mobile)?\s*(?:number|cell|phone|mobile)\s*)?(?:is|:|to|at|on|of)?\s*(\+?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\+\d[\d\s().-]{7,16}\d)[.!\s]*$/iu);
    if(m){
      const via = String(m[1] || '').toLowerCase(), said = {whatsapp:'whatsapp', facetime:'facetime'}[via];
      const rows = said ? fresh([{kind:said, value:m[2].trim()}]) : fresh([m[2].trim()]);
      if(rows?.length)return merge(rows);
    }
    m = raw.match(/^(?:please\s+)?(?:(?:add|attach|save|set|use|put|include)\s+)?(?:(?:the|a|an|my|their|his|her|this)\s+)?(?:e-?mail(?:\s+address)?|contact)?\s*(?:is|:)?\s*([^\s@]+@[^\s@]+\.[a-z]{2,})[.!\s]*$/i);
    if(m)return merge(fresh([{kind:'link', value:`mailto:${m[1]}`}]));
    if((m = is(`(?:remove|delete|clear|drop|get rid of)(?: the| its| all| any| my)* (links?|phone(?: number)?|number|url|website|zoom link|web link|call link)s?`)) && links.length){
      const keep = /phone|number|call/.test(m[1]) ? links.filter(link => !/phone|tel|call|sms|whatsapp|facetime/.test(link.kind)) : /url|website|zoom|web/.test(m[1]) ? links.filter(link => /phone|sms|whatsapp|facetime/.test(link.kind)) : [];
      return keep.length === links.length ? {answer:'It has no link like that.'} : keep.length ? set('links', keep) : clear('links');
    }
    if(is(`(?:remove|delete|clear|drop)(?: the| its| all| any| my)* (?:links?|phone(?: number)?)`) && !links.length)return {answer:'It has no links.'};
    const board = '(?:shared|family|kitchen|kiosk|wall)(?: (?:display|screen|board|view|tablet|calendar))?';
    if(is(`(?:hide|remove|take|keep)(?: ${IT})?(?: (?:from|off|off of))?(?: the| our)? ${board}|(?:don't|do not|stop) show(?:ing)?(?: ${IT})? on(?: the| our)? ${board}|not on(?: the| our)? ${board}|(?:keep|make) ${IT} private|private`))return set('sharedDisplay', 'hidden');
    if(is(`(?:show|put|add|display|include)(?: ${IT})? (?:on|to|in)(?: the| our)? ${board}`))return set('sharedDisplay', kind === 'event' || record.allowSharedDisplayCompletion === false ? 'view' : 'complete');
    if(is(`(?:people|others|everyone|anyone|the family|they|my family|the kids)(?: can| should(?: be able to)?)? (?:only )?(?:see|view)(?: ${IT})?(?: only)?(?:,? but (?:not|can't|cannot|shouldn't|don't let them) (?:check|mark|complete|tick|change|finish|log)(?: ${IT})?(?: off| (?:as )?(?:done|complete))?| (?:on|only on)(?: the| our)? ${board})?|(?:view|see|read)[- ]only(?: on(?: the| our)? ${board})?`))return set('sharedDisplay', 'view');
    if(kind !== 'event' && is(`(?:(?:let|allow) )?(?:people|others|everyone|anyone|the family|them|my family|the kids)(?: can| to)? (?:check|mark|complete|tick|finish)(?: ${IT})?(?: off| (?:as )?(?:done|complete))(?: (?:on|from)(?: the| our)? ${board})?`))return set('sharedDisplay', 'complete');
  }

  return assistantEverydayEventRules(t, ctx, flags) || assistantEverydayReminderRules(t, ctx, native) || null;
}

// "I can't make it tomorrow": remove that day's plan when there is one. A
// skip that covers every day until then is a snooze; anything else says how.
function assistantEverydayDropDay(day, ctx, explain){
  const logs = ctx.session.source?.logs || [], key = dateKey(day);
  if(logs.some(row => row && typeof row === 'object' && row.plan && dateKey(row.ts) === key))return {action:{kind:'unplan', source:`remove the plan for ${key}`}};
  if(explain === false)return null;
  if(explain === 'plan')return {answer:`There is no plan set for ${new Date(day).toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'})}. To keep it off that day anyway, say “skip ${new Date(day).toLocaleDateString(undefined, {weekday:'long'})}”.`};
  // No plan to remove: keep the planner off that one day.
  const label = new Date(day).toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'}), {record} = ctx;
  if(day < assistantDayBase(ctx.now))return {answer:`${label} has passed, so there is nothing to skip.`};
  const kept = habitUpcomingSnoozedDates(record, ctx.now);
  return kept.includes(key) ? {answer:`${label} is already skipped.`} : {edits:[{field:'snoozedDates', value:kept.concat(key).sort()}],
    ...(new RegExp(`\\b${ASSISTANT_EVERYDAY_WEEKDAYS[new Date(day).getDay()]}\\b`, 'i').test(ctx.said || '') && !/\b(?:this|next)\b/i.test(ctx.said) ? {note:`This skips only that date. For every week, say “never on ${ASSISTANT_EVERYDAY_WEEKDAYS[new Date(day).getDay()]}s”.`} : {})};
}

// Local events: single dates, the end of a series, and what events can't do.
// A color or emoji on its own, without its date.
function assistantEverydayLook(text, ctx){
  const once = {...ctx, kind:'event', record:{...ctx.record, appointment:{...ctx.record.appointment, repeat:'once'}}};
  const edits = assistantEverydayRules(text, once, {}, text)?.edits;
  return edits?.length && edits.every(edit => ['emoji','emojiBgColor'].includes(edit.field)) ? edits : null;
}
function assistantEverydayEventRules(t, ctx, flags){
  const {record, kind, session} = ctx, appt = record.appointment, IT = ASSISTANT_EVERYDAY_IT;
  if(kind !== 'event' || !appt)return null;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const set = assistantEverydaySet, once = appt.repeat === 'once', D = ASSISTANT_EVERYDAY_DATE, W = ASSISTANT_EVERYDAY_DAY;
  const day = `(${D}|(?:this |next )?${W}|(?:this|next) (?:one|time|week|week's|month|meeting|event)|tomorrow)(?:'s)?(?: (?:one|meeting|event|session))?`;
  // "Only 20 minutes this week" is that one date, not the whole series.
  const brief = !once && t.match(new RegExp(`^(?:(?:make ${ASSISTANT_EVERYDAY_IT} |${ASSISTANT_EVERYDAY_IT}(?:'s| is) )?(?:only |just )?(${ASSISTANT_EVERYDAY_DUR})(?: long)? (this|next) week)$`));
  if(brief){
    const minutes = assistantParseDuration(brief[1]), key = assistantEverydayOccurrence(brief[2] === 'this' ? {week:0} : {ts:null, text:'next week'}, ctx);
    if(minutes)return key ? {edits:[{field:'exceptionDuration', value:minutes}], occurrence:key} : {answer:`${session.source.name} isn’t on ${brief[2]} week, so there is nothing to change there.`};
  }
  const read = text => {
    const said = text.replace(/'s$/, '');
    if(/^(?:this|next) (?:one|time|meeting|event)$/.test(said)){
      for(let i = 0; i < 400; i += 1){const ts = assistantAddCalendarDays(assistantDayBase(ctx.now), i); if(appointmentOccursOn(session.source, dateKey(ts)))return dateKey(ts);}
      return null;
    }
    if(/^this week$/.test(said))return assistantEverydayOccurrence({week:0}, ctx);
    if(/^next month$/.test(said))return null;
    const ts = assistantEverydayDateOrDay(said, ctx);
    return ts == null && said !== 'next week' ? null : assistantEverydayOccurrence({ts, text:said}, ctx);
  };
  const missing = said => ({answer:`${session.source.name} isn’t on ${said.replace(/'s$/, '')}, so there is nothing to change there.`});
  let m;
  m = is(`(?:cancel|skip|drop|remove|call off|delete|no|not|there's no|there is no|we're not (?:having|doing)|not having|off)(?: (?:${IT}|the|on|for|class|session|one|meeting|event|appointment))* ${day}`)
    || is(`${day} (?:is |got |has been |was |will be )?(?:cancell?ed|off|called off|not happening|skipped)`)
    || is(`(?:${IT} )?(?:is |got |has been |was |will be |won't be |isn't )?(?:cancell?ed|off|called off|happening|skipped)(?: (?:on|for))? ${day}`);
  if(m && !once){
    const key = read(m[1]);
    return key ? {edits:[{field:'exceptionCancelled', value:true}], occurrence:key} : missing(m[1]);
  }
  if(is(`(?:${IT} )?(?:is |got |has been |was |'s )?(?:cancell?ed|called off|over|done|finished|ending|ended|not happening|not going on|discontinued) (?:for good|permanently|altogether|completely|entirely|forever)|(?:cancel|end|stop)(?: ${IT})? (?:for good|permanently|altogether|completely|forever|all of them)`))
    return {answer:once ? 'To cancel a one-time event, remove it: in this item’s actions, tap “remove”. An undo appears right after.' : 'To stop the whole series but keep its past, say “ends today”. To delete it, tap “remove” in this item’s actions. An undo appears right after.'};
  if(is(`(?:cancel|call off|skip)(?: ${IT})?|(?:${IT}(?:'s| is)) (?:not happening|off|cancell?ed)(?: anymore| any more)?|(?:${IT} )?(?:is |got |has been |was |'s )?(?:cancell?ed|called off|not happening(?: anymore)?)`)){
    if(!once && session.occurrenceDate)return {edits:[{field:'exceptionCancelled', value:true}], occurrence:session.occurrenceDate};
    return once ? {answer:'To cancel a one-time event, remove it: in this item’s actions, tap “remove”. An undo appears right after.'}
      : assistantEverydayAsk('eventScope', 'Which date is cancelled? For example “cancel next Monday”. To stop the whole series, say “ends today” or remove the item from its actions.');
  }
  m = is(`(?:restore|un-?cancel|bring back|put back|add back)(?: (?:${IT}|the|on|for))* ${day}|${day} is (?:back )?on(?: again| after all)?`);
  if(m && !once){
    const said = m[1] || m[2], ts = assistantEverydayDateOrDay(said.replace(/'s$/, ''), ctx), key = ts == null ? null : dateKey(ts);
    return key && appt.exceptions?.[key]?.cancelled ? {edits:[{field:'exceptionCancelled', value:false}], occurrence:key} : {answer:'That date isn’t cancelled.'};
  }
  m = is(`(?:(?:go |put ${IT} |change ${IT} |set ${IT} |switch )?back to (?:the |its )?(?:usual|normal|regular|original|series|default)(?: (?:time|settings?|values?|schedule|length|duration))?|(?:reset|undo (?:the )?changes (?:to|for|on)|use the (?:usual|normal|regular|original|series) (?:time|settings?|values?|schedule)(?: for| on)?)(?: (?:${IT}|the))?)(?: (?:on|for)? ?${day})?`)
    || is(`(?:reset|put|change|set|move|switch|return|bring) ${day} (?:back )?to (?:the |its )?(?:usual|normal|regular|original|series|default)(?: (?:time|settings?|values?|schedule|length|duration))?`);
  if(m && !once){
    const custom = Object.keys(appt.exceptions || {}).filter(key => key >= dateKey(ctx.now)).sort();
    const key = m[1] ? read(m[1]) || (assistantEverydayDateOrDay(m[1], ctx) != null ? dateKey(assistantEverydayDateOrDay(m[1], ctx)) : null) : session.eventScope === 'occurrence' && session.occurrenceDate || (custom.length === 1 ? custom[0] : null);
    if(!custom.length)return {answer:'No upcoming date of this event has its own changes, so every date already uses the usual values.'};
    if(key && !custom.includes(key))return {answer:'That date already uses the usual values.'};
    return key ? {edits:[{field:'exceptionReset', value:true}], occurrence:key}
      : assistantEverydayAsk('eventScope', `Which date should go back to the usual values? Changed dates: ${custom.slice(0, 5).join(', ')}.`);
  }
  // "Make it blue this Monday" changes that date's look only.
  const look = !once && t.match(new RegExp(`^(.+?) (?:just |only )?(?:on |for )?(?:just |only )?${day}$`, 'u'));
  if(look && /\b(?:colou?r|background|emoji|icon)\b|\b(?:make|turn|paint) /.test(look[1])){
    const inner = assistantEverydayLook(look[1], ctx), key = inner && read(look[2]);
    if(inner)return key ? {edits:inner, occurrence:key} : missing(look[2]);
  }
  if(is(`(?:remove|clear|delete|no|drop)(?: the| its| any)? (?:end|ending|last|final|until|stop) ?(?:date|day)?|(?:${IT} )?(?:has )?no end(?: date)?|(?:${IT} )?(?:goes on |go on |keeps going |repeats? |runs? |continues? )?(?:forever|indefinitely|with no end(?: date)?|until further notice)|(?:never|doesn't|don't|does not) end(?:s|ing)?`))
    return appt.until ? assistantEverydayClear('appointmentUntil') : {answer:'It has no end date, so it already keeps repeating.'};
  m = is(`(?:(?:make |have )?${IT} |the (?:series|class|course) )?(?:ends?|end ${IT}|ending|finish(?:es)?|stops?|stop ${IT}|stop repeating|runs?|repeats?|goes(?: on)?|lasts?|continues?|keep(?: ${IT})?(?: going)?|until|through|till)(?: (?:on|until|till|through|after|to|by|in))* (${D}|${W}|${ASSISTANT_EVERYDAY_MONTH})|(?:the )?(?:last|final|end) (?:one|date|day|meeting|event|session|class|time)(?: (?:is|on|will be|should be|to))* (${D}|${W})|(?:set|change|make|move)(?: the| its)? end(?: date)? (?:to|be|as) (${D}|${W})`);
  if(m){
    const said = m[1] || m[2] || m[3], month = said.match(new RegExp(`^${ASSISTANT_EVERYDAY_MONTH}$`));
    let ts = month ? null : assistantEverydayDateOrDay(said, ctx);
    if(month){
      const index = ASSISTANT_MONTH_NAMES[said.replace('.', '')], now = new Date(ctx.now), year = now.getFullYear() + (index < now.getMonth() ? 1 : 0);
      ts = new Date(year, index + (/through|in |end/.test(t.replace(said, '')) && !/until|till/.test(t) ? 1 : 0), 0).getTime();
    }
    if(ts == null)return null;
    if(once)return {answer:'This event happens once, so it has no end date. Say “repeat every week” first.'};
    return dateKey(ts) < appt.startDate ? assistantEverydayAsk('appointmentUntil', `The end date can’t be before the start, ${appt.startDate}. Which date should it end?`) : set('appointmentUntil', dateKey(ts));
  }
  m = is(`(?:${IT} |the (?:series|class|course) )?(?:start(?:s|ing)?|begin(?:s|ning)?|start ${IT}|first (?:one|date|day|meeting|class|session))(?: (?:is|on|from))* (${D}|${W})|(?:set|change|make|move)(?: the| its)? start date (?:to|be|as) (${D}|${W})`);
  if(m){
    const ts = assistantEverydayDateOrDay(m[1] || m[2], ctx);
    return ts == null ? null : set('appointmentStartDate', dateKey(ts));
  }
  if(is(`(?:${IT}(?:'s| is)? )?(?:just |only )?(?:a )?one[- ](?:time|off)(?: (?:thing|event|meeting|deal|only|appointment))?|(?:just|only) (?:the )?once|(?:${IT} )?(?:doesn't|don't|do not|does not|stop|no longer|shouldn't) ?repeat(?:s|ing)?(?: ${IT})?(?: anymore)?|(?:not|no) (?:recurring|repeating|repeat)|make ${IT} (?:happen )?(?:just )?once`))
    return once ? {answer:'It already happens just once.'} : set('appointmentRepeat', 'once');
  if(is('(?:every (?:two|2|other|second) weeks?|bi-?weekly|fortnightly|every (?:three|3|four|4) weeks|(?:once )?every (?:other|second|two|2) (?:\\w+days?|months?)|yearly|annually|every year|quarterly|(?:it repeats )?(?:every )?(?:other|alternate) weeks?)'))
    return {answer:'Events here repeat weekly or monthly. For another rhythm, cancel the dates it skips, or add a habit with that rhythm instead.'};
  m = !once && is(`(?:(?:move|push|reschedule|shift|change) )?(?:the )?${day} (?:to|is on|will be on|moved to|is now on) (?:the )?(${D}|${W})`);
  if(m)return {answer:'One date of a repeating event can change its time or length, but not move to another day. Cancel that date here, then add a one-time event on the new day.'};
  if(is(`(?:snooze|pause|hide|mute)(?: ${IT})?(?: .+)?`))return {answer:'Events hold their time, so they can’t be snoozed. You can cancel one date (“cancel next Monday”) or set an end date.'};
  if(is(`.*\\bpriority\\b.*|(?:make ${IT} |${IT} is )?(?:very |really |super )?(?:important|urgent|critical)`) && !flags.question)return {answer:'Events always hold their time, so they have no priority.'};
  if(is(`(?:mark|check|log|tick)(?: ${IT})?(?: off| (?:as )?(?:done|complete|completed))?|done|i did ${IT}|i went`))return {answer:'Events reserve their time and aren’t logged as done.'};
  if(is(`(?:(?:make ${IT} |${IT} is )?(?:all[- ]day|the whole day))`))return {answer:'Events here need a start time and a length of up to 12 hours. For a whole day, a task with a due date fits better.'};
  return null;
}

// Phone reminders. Wording with an unsupported lead says which leads exist.
function assistantEverydayReminderRules(t, ctx, native){
  const {record, kind, session} = ctx, IT = ASSISTANT_EVERYDAY_IT;
  const topic = /\b(?:(?:minute|min|hour|day) (?:warning|notice)|remind(?:ers?|ing)?|notif(?:y|ications?)|alerts?|alarms?|ping|buzz|nudge|heads[- ]up|do not disturb|dnd|ringtone|notification sound|silence my phone|mute my phone)\b/;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const ask = `(?:(?:remind|notify|alert|warn|tell|ping|nudge|buzz|warn)(?: me)?|(?:set|send|give|add|create|use|show|turn on|enable|put|i want|get|ring|sound|play|keep|have)(?: me)?(?: (?:a|an|the|my|its|up))*(?: (?:phone|push|loud|ringing|start|event))? ?(?:reminders?|notifications?|alerts?|alarms?|warnings?|heads[- ]up)|(?:a |an )?(?:reminder|notification|alert|alarm|heads[- ]up))(?: (?:about|for|to do|to|on) ${IT})?`;
  const mode = /\b(?:alarms?|loud|ring(?:s|ing)?)\b/.test(t) ? 'alarm' : 'notification';
  if(!native){
    const NOTE = 'Phone reminders come from the Tings mobile app, so this only sets the day.';
    const later = is(`remind me(?: (?:to do|about|of|to) ${IT})?(?: again)?(?: on| by)? (${ASSISTANT_EVERYDAY_DATE}|${ASSISTANT_EVERYDAY_DAY})`), on = later && kind !== 'event' && assistantEverydayDateOrDay(later[1], ctx);
    const back = later && /^next (?:week|month)$/.test(later[1]) && assistantEverydaySnooze(`until ${later[1]}`, ctx);
    if(back && kind !== 'event')return {edits:[{field:'snoozedUntil', value:back}], note:'It comes back on your list then. Phone reminders come from the Tings mobile app.'};
    if(on && kind === 'task')return {edits:[{field:'dueDate', value:on}], note:NOTE};
    if(on && record.type !== 'zero')return {actions:[assistantEverydayPlanAction({ts:on, at:null}, ctx)], note:NOTE};
    if(topic.test(t) && !/^(?:what|how|is|are|do|does|why|when|which|where)\b/.test(t) && !is(`${ask} later|not .*`) && !/\bremind me to (?!do (?:it|this|that)\b)/.test(t) && !is(`remind me (?:about ${IT} )?(?:tomorrow|later)`))
      return {answer:'Phone reminders and alarms are available in the Tings mobile app. Open this item there to set one.'};
    return null;
  }
  const edits = rows => ({edits:rows.map(([field, value]) => ({field, value}))});
  const N = ASSISTANT_EVERYDAY_NUMBER, leadText = `(${N}|half an?|a couple(?: of)?) ?(minutes?|mins?|m|hours?|hrs?|h|days?|weeks?)`;
  const lead = (word, unit) => {
    const n = /half/.test(word) ? 0.5 : /couple/.test(word) ? 2 : assistantEverydayNumber(word);
    return n == null ? null : n * (/^m/.test(unit) ? 1 : /^h/.test(unit) ? 60 : /^d/.test(unit) ? 1440 : 10080);
  };
  const leadName = minutes => minutes % 1440 === 0 && minutes ? `${minutes / 1440} day${minutes === 1440 ? '' : 's'}` : minutes % 60 === 0 && minutes ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} min`;
  const pickLead = (field, minutes, allowed, more) => allowed.includes(minutes) ? edits([...more, [field, minutes]])
    : assistantEverydayAsk(field, `Choose one of these: ${allowed.filter(Boolean).map(leadName).join(', ')} before.`);
  const again = '(?:(?:another|a second|an additional|an extra|one more|once more|second|additional|extra|two|2)(?: \\w+)?)';
  let m;

  if(is(`(?:no|turn off|remove|stop|disable|clear|cancel|delete|get rid of|mute|silence)(?: the| my| all| all the| any| its)*(?: \\w+)? (?:reminders?|notifications?|alerts?|alarms?)(?: (?:for|on|about) ${IT}(?: one)?)?|(?:don't|do not|stop|never) (?:remind(?:ing)?|notify(?:ing)?|alert(?:ing)?|bug(?:ging)?|ping(?:ing)?|buzz(?:ing)?)(?: me)?(?: (?:about|for|of) ${IT})?(?: anymore)?|mute(?: ${IT})?`) && !/\b(?:start|end|travel|departure|arrival|second|due|drop|missed|sound)\b/.test(t)){
    const fields = ['reminderStart','reminderEnd'].concat(kind === 'event' ? ['reminderSecond'] : ['reminderTravelStart','reminderTravelEnd','reminderMissed'], kind === 'task' ? ['reminderDue'] : []);
    const data = nativeReminderPreferences().items?.[`item:${session.targetId}`] || {}, choice = data.series || data;
    const staged = new Set(session.changes.map(change => change.field));
    const mode = field => choice[ASSISTANT_FOCUS_REMINDER_EDGES[field]];
    if(/\balarms?\b/.test(t) && !/\b(?:reminders?|notifications?|alerts?|all)\b/.test(t)){
      const loud = fields.filter(field => mode(field) === 'alarm');
      if(loud.length)return edits(loud.map(field => [field, 'off']));
      if(fields.some(field => mode(field) && mode(field) !== 'off'))return {answer:'No alarms are set for this item.'};
    }
    // With both kinds set, "notifications" leaves the alarms alone.
    const quiet = /\bnotifications?\b/.test(t) && !/\b(?:reminders?|alarms?|alerts?|all)\b/.test(t) && fields.filter(field => mode(field) === 'notification');
    if(quiet && quiet.length)return edits(quiet.map(field => [field, 'off']));
    const on = fields.filter(field => field === 'reminderStart' || staged.has(field) || choice[ASSISTANT_FOCUS_REMINDER_EDGES[field]] && choice[ASSISTANT_FOCUS_REMINDER_EDGES[field]] !== 'off');
    return edits(on.map(field => [field, 'off']));
  }
  if(is(`(?:silence|mute|quiet)(?: my| the)? phone(?: (?:during|while|when)(?: (?!.*\\b(?:and|then|also)\\b).+)?)?|(?:turn on |use |enable |put (?:my )?phone (?:on|in) )?(?:do not disturb|dnd|focus mode)(?: (?:on|during|while|when|for)(?: (?!.*\\b(?:and|then|also)\\b).+)?)?|(?:don't|do not) disturb me(?: (?:during|while|when)(?: (?!.*\\b(?:and|then|also)\\b).+)?)?|no (?:calls|interruptions)(?: (?:during|while)(?: (?!.*\\b(?:and|then|also)\\b).+)?)?`))return edits([['reminderDnd', true]]);
  if(is(`(?:turn off|disable|no|stop|don't use)(?: the)? (?:do not disturb|dnd|focus mode)(?: .+)?|(?:don't|do not|stop) (?:silence|mut(?:e|ing)|silencing) my phone(?: .+)?`))return edits([['reminderDnd', false]]);
  // "Use Warm for this item's notifications", "make this one silent".
  if(!/^(?:calm|warm|deep|gentle|silent|(?:phone|system) default)$/.test(t) && ((m = is(`(?:(?:use|play|set|change|switch|pick|make|have|i want|want|give|put)(?: (?:me|it|this|that|the|to|a|its|my|on))* )?(?:the |a )?(warm|calm|deep|gentle|silent|(?:the )?(?:phone(?:'s)?|system) default)(?: (?:chime|sound|tone|ringtone|one))?(?: (?:for|on|as|with)(?: (?:the|this|it|its|my|this item's|item's|one|item|habit|task|event|reminder|reminders|notification|notifications|alert|alerts|sound|tone))+)?`)) || (m = is(`(?:set|make|change|switch)(?: (?:the|its|my|this|this item's))?(?: (?:reminder|notification|alert|alarm)s?(?:'s)?)? (?:chime|sound|tone|ringtone)(?: for ${IT})? (?:to |be |as )?(?:the )?(warm|calm|deep|gentle|silent|(?:phone|system) default)(?: one)?`)) || (m = is(`make (?:${IT}|(?:this|that) (?:one|item)|its? (?:reminders?|notifications?)) (silent)`)))){
    const sound = assistantFocusParseSound(m[1].replace(/^the /, '').replace("phone's", 'phone').replace('system', 'phone'));
    if(sound)return edits([['reminderSound', sound]]);
  }
  m = is(`(?:(?:use|play|set|change|switch|pick|make)(?: (?:it|the|to|a|its))*(?: (?:notification |reminder |alarm )?(?:sound|tone|ringtone))?(?: (?:to|as|be))? )?(?:the )?(.+?)(?: (?:notification |reminder |alarm )?(?:sound|tone|ringtone))?`);
  if(m && /\b(?:sound|tone|ringtone)\b/.test(t)){
    const sound = m[1] === 'default' ? '' : assistantFocusParseSound(m[1]);
    if(sound === '')return assistantEverydayClear('reminderSound');
    if(sound)return edits([['reminderSound', sound]]);
  }
  if(kind === 'event'){
    m = is(`(?:${again} )?${ask}(?:,|:)? ?(?:at |twice,? |both )?${leadText}(?: before| ahead| early| in advance| prior)?(?: and| and again|,)? (?:at |then )?${leadText}(?: before(?:hand)?| ahead| early| in advance| prior)?(?: .*starts?)?`) || is(`(?:two|2) (?:reminders|alerts|notifications|alarms)(?:,|:)? ?(?:one )?${leadText}(?: before)?(?: and| and one|,) (?:one )?${leadText}(?: before)?`);
    if(m){
      const a = lead(m[1], m[2]), b = lead(m[3], m[4]), allowed = ASSISTANT_FOCUS_EVENT_LEADS;
      if(allowed.includes(a) && allowed.includes(b) && a !== b)return edits([['reminderStart', mode], ['reminderStartLead', Math.min(a, b)], ['reminderSecond', mode], ['reminderSecondLead', Math.max(a, b)]]);
      return assistantEverydayAsk('reminderStartLead', `Choose two different times from these: ${allowed.filter(Boolean).map(leadName).join(', ')} before.`);
    }
    m = is(`${ask}(?:,|:)? ?(?:at |both )?${leadText}(?: before(?:hand)?| ahead| early| in advance| prior)?(?: (?:it|the \\w+) starts?)?,? (?:and|and again|plus|then)(?: also| again)? (?:(?:right )?(?:when|as|once) (?:it|the \\w+) (?:starts?|begins?)|at (?:the )?start(?: time)?|at the time)`);
    if(m){
      const minutes = lead(m[1], m[2]);
      if(ASSISTANT_FOCUS_EVENT_LEADS.includes(minutes) && minutes)return edits([['reminderStart', mode], ['reminderStartLead', 0], ['reminderSecond', mode], ['reminderSecondLead', minutes]]);
    }
    const day = '(?:the )?(?:day|night|evening) before(?:hand)?|a day (?:ahead|early|in advance)', startOn = session.changes.some(change => change.field === 'reminderStart' && change.value !== 'off') || nativeReminderPreferences().items?.[`item:${session.targetId}`]?.start && nativeReminderPreferences().items[`item:${session.targetId}`].start !== 'off',
      second = ctx.also && (!ctx.added || startOn) || new RegExp(`^${again}|\\b(?:another|second|additional|extra|also|as well|too|once more|again)\\b`).test(t);
    const saved = nativeReminderChoices(nativeReminderPreferences(), `item:${session.targetId}`), secondLead = nativeStartLeadMinutes(saved, true, true);
    const secondOn = session.changes.some(change => change.field === 'reminderSecond' && change.value !== 'off') || saved?.startSecond && saved.startSecond !== 'off';
    const extra = '(?:(?:an)?other|second|extra|additional|follow[- ]?up|later|earlier) (?:reminder|alert|notification|alarm|warning)';
    if((m = is(`(?:(?:set|make|change|move|give|have|put|let)(?: up)? )?(?:the |my |its |an? )?${extra}(?: timing| time| lead)?(?: should| must| needs? to)?(?: to)?(?: come| be| fire| go off| ring| arrive)?(?: at| to| for|:|,)? ?(?:an? )?(?:about )?${leadText}(?: (?:before(?:hand)?|ahead|early|in advance|prior|lead(?: time)?))?(?: (?:it|this|the (?:event|meeting|appointment|start))(?: starts?| begins?)?| .*starts?)?`)))
      return pickLead('reminderSecondLead', lead(m[1], m[2]), ASSISTANT_FOCUS_EVENT_LEADS, secondOn ? [] : [['reminderSecond', mode]]);
    if(is(`(?:turn off|remove|disable|no|cancel|delete|stop|drop|switch off)(?: the| my| that)? ${extra}|(?:the )?${extra} off`))return edits([['reminderSecond', 'off']]);
    if(is(`(?:turn on|enable|add|set(?: up)?|use|switch on)(?: the| a| an)? ${extra}(?: (?:to notify me|on))?|(?:give|send|get)(?: me)? an? ${extra} (?:before|ahead|beforehand).*`))
      return {...edits([['reminderSecond', mode]]), note:`The second reminder comes ${leadName(secondLead)} before. To change that, say for example “second reminder 1 hour before”.`};
    const put = minutes => {
      const allowed = ASSISTANT_FOCUS_EVENT_LEADS;
      return second ? pickLead('reminderSecondLead', minutes, allowed, [['reminderSecond', mode]]) : pickLead('reminderStartLead', minutes, allowed, [['reminderStart', mode]]);
    };
    const said = t.replace(new RegExp(`\\b(?:another|a second|an additional|an extra|one more|once more|again|additional|extra|also|second) ?`, 'g'), match => /^(?:another|a |an |one)/.test(match) ? 'a ' : '').replace(/ (?:too|as well)$/, '').replace(/ (?:to|as) (?:an? )?(?:notification|alarm)(?= |$)/, '').trim();
    const only = source => said.match(new RegExp(`^(?:${source})$`));
    if((m = only(`${ask},? ?(?:at |for )?${leadText}(?: (?:before(?:hand)?|ahead(?: of time)?|early|in advance|prior|earlier))(?: (?:it|this|that|the (?:event|meeting|appointment|start)|.*starts?|.*begins?))?`)) || (m = only(`${leadText} before(?:hand)?(?: (?:it|this)(?: starts)?)?(?: reminder| alert| notification)?`)))return put(lead(m[1], m[2]));
    if((m = only(`(?:give|send|set|show|i want)(?: me)?(?: (?:a|an))? ${leadText.replace(') ?(', ')[- ]?(')} (?:warning|notice|heads[- ]up|reminder|alert|notification|alarm)`)))return put(lead(m[1], m[2]));
    if(only(`${ask},? ?(?:${day})(?: .*)?`))return put(1440);
    if((m = said.match(new RegExp(`^${ask} to ${leadText}(?: before(?:hand)?| ahead| early)?$`))))return put(lead(m[1], m[2]));
    if(/^(?:set|make|change|switch|turn)(?: the)? second (?:reminder|alert|notification) (?:to |into |to be |be )?(?:an? )?(?:alarm|notification)$/.test(t))return edits([['reminderSecond', mode]]);
    if(second && !/ (?:and|&|then) /.test(said) && only(`${ask}(?: .*(?:before|starts?|begins?).*)?`))return {...edits([['reminderSecond', mode]]), note:session.changes.some(change => change.field === 'reminderSecondLead') ? '' : `The second reminder comes ${leadName(secondLead)} before. To change that, say for example “second reminder 1 hour before”.`};
    if(only(`${ask}(?: (?:at|on))?(?: (?:the )?(?:start|start time|beginning)|(?: (?:right )?(?:when|as|once) .*(?:starts?|begins?|time)))?`))return edits([['reminderStart', mode]]);
    if(is(`(?:${ask}|.*) (?:when|at)(?: .*)? (?:ends?|end|finish(?:es)?|over)`) && topic.test(t))return edits([['reminderEnd', mode]]);
    return null;
  }

  if(is(`ring (?:loud(?:ly)?|out loud)(?: (?:for|when|at) .*)?|(?:make ${IT} |be )?(?:loud|ring)(?: (?:for|when) .*)?|wake me up(?: (?:for|when) .*)?`))return edits([['reminderStart', 'alarm']]);
  if(/\b(?:second|2nd|extra|additional|follow[- ]?up|another) (?:reminder|alert|notification|alarm)\b/.test(t) && !/\b(?:end|leave|travel|due|deadline|arrive|drop|miss)/.test(t))
    return {answer:'Only events can have a second reminder. This one can remind you when it starts, when it ends, and when it’s time to leave.'};

  if(kind === 'task' && record.dueDate != null && (m = is(`(?:set|make|turn on|enable|switch on|add|use)(?: up)?(?: the| my| a)? (?:due(?:[- ]date)?|deadline) (?:reminder|alert|notification|alarm)(?: (?:to (?:notify me|(?:an? )?(?:alarm|notification))|on))?,? (?:for |at |to come )?(${N}|a) (days?|weeks?) (?:before|ahead|early|in advance)(?: .*)?`))){
    const n = lead(m[1], m[2]) / 1440;
    return [0,1,2,7].includes(n) ? edits([['reminderDue', mode], ['reminderDueDays', n]]) : assistantEverydayAskWith('reminderDueDays', 'Due reminders can come on the due date, 1 day, 2 days, or 1 week before. Which one?', [['reminderDue', mode]]);
  }
  if(kind === 'task' && record.dueDate != null && is(`(?:set|make|turn on|enable|switch on|add|use)(?: up)?(?: the| my| a)? (?:due(?:[- ]date)?|deadline) (?:reminder|alert|notification|alarm)(?: (?:to (?:notify me|(?:an? )?(?:alarm|notification))|on))?`))return edits([['reminderDue', mode]]);

  // Leaving and arriving.
  if((m = is(`(?:${ask}|tell me|let me know) (?:when|once) (?:it's |it is )?time to (?:leave|go|head out|set off)|(?:${ask}|tell me|let me know) (?:when|before) (?:i|we) (?:need|have|should|must|'?ve got)(?: to)? (?:leave|go|head out)|(?:a )?(?:departure|leave|travel) (?:reminder|alert|alarm)`)))return edits([['reminderTravelStart', mode]]);
  if((m = is(`(?:${ask}|tell me|let me know) (?:about |at least )?${leadText} before (?:(?:i|we) (?:need|have|should|must)(?: to)? (?:leave|go|head out)|(?:it's )?time to (?:leave|go)|leaving|i leave|departure|departing)`)))return pickLead('reminderTravelLead', lead(m[1], m[2]), ASSISTANT_FOCUS_LEADS, [['reminderTravelStart', mode]]);
  if((m = is(`(?:${ask}|warn me|tell me|let me know) (?:about )?${leadText} before (?:${IT}|i) (?:drops?|is dropped|gets dropped|miss(?:es)?(?: ${IT})?|is missed|is about to drop|runs out(?: of time)?)(?: off)?`)))return pickLead('reminderMissedLead', lead(m[1], m[2]), ASSISTANT_FOCUS_MISSED_LEADS, [['reminderMissed', mode]]);
  if(is(`(?:${ask}|warn me|tell me|let me know)(?: (?:if|when|before))+ (?:i'm |i am |i |it's |it is |it |this is )?(?:about to |going to |might |almost |will |gonna )?(?:be |get )?(?:miss(?: ${IT})?|missed|dropped|too late|run(?:ning)? out of time)(?: .*)?|(?:${ask}|warn me) if (?:i (?:haven't|didn't|don't)|${IT} (?:isn't|hasn't|won't)).*|(?:a )?(?:drop|missed) (?:warning|reminder|alert)`))return edits([['reminderMissed', mode]]);

  if(kind === 'task'){
    t = t.replace(/\b(?:this|the|my)(?: (?:task|one|bill|payment|item))? (?:is|gets|comes) due\b/g, "it's due").replace(/\bdue-date\b/g, 'due date');
    const due = '(?:it\'s |it is |the )?(?:due(?: date)?|deadline)', at = `(?:at |around )?(${ASSISTANT_EVERYDAY_CLOCK})`;
    const days = (n, more = []) => pickDays(n, [['reminderDue', mode], ...more]);
    const dueSaved = nativeReminderChoices(nativeReminderPreferences(), `item:${session.targetId}`), dueOn = session.changes.some(change => change.field === 'reminderDue' && change.value !== 'off') || dueSaved?.due && dueSaved.due !== 'off';
    const pickDays = (n, more) => [0,1,2,7].includes(n) ? edits(n === nativeDueReminderDays(dueSaved) && !session.changes.some(change => change.field === 'reminderDueDays') ? more : [...more, ['reminderDueDays', n]]) : assistantEverydayAskWith('reminderDueDays', 'Due reminders can come on the due date, 1 day, 2 days, or 1 week before. Which one?', more);
    const clock = said => {const value = said && assistantEverydayClock(said, null); return value == null ? [] : [['reminderDueTime', value]];};
    const alert = '(?:the |my |its |a )?(?:due(?: date)?|deadline) (?:reminder|alert|notification|alarm|warning)';
    if(record.dueDate != null && (m = is(`(?:(?:set|make|change|move|give|have|put)(?: up)? )?${alert}(?: timing| time)?(?: should| must| needs? to)?(?: to)?(?: come| be| fire| go off| ring| arrive)?(?: at| to| for| on|:|,)? ?(${N}|a couple(?: of)?|the) (days?|weeks?) (?:before(?:hand)?|ahead|early|in advance|prior)(?: .*)?`))){
      const n = m[1] === 'the' ? /^week/.test(m[2]) ? 7 : 1 : lead(m[1], m[2]) / 1440;
      return pickDays(n, dueOn ? [] : [['reminderDue', mode]]);
    }
    if(record.dueDate != null && (m = is(`(?:(?:set|make|change|move|have|put)(?: up)? )?${alert}(?: timing| time)?(?: should| must| needs? to)?(?: to)?(?: come| be| fire| go off| ring| arrive)?(?: at| to| for|:|,)* ?(${ASSISTANT_EVERYDAY_CLOCK})`)))
      return edits([...(dueOn ? [] : [['reminderDue', mode]]), ...clock(m[1])]);
    if(record.dueDate == null && is(`${ask}.*(?:before|due|deadline).*`))return assistantEverydayAsk('dueDate', 'When is it due? A due reminder needs a due date.');
    if((m = is(`${ask},? ?(${N}|a couple(?: of)?) (days?|weeks?) (?:before(?:hand)?|ahead(?: of time)?|early|in advance|prior)(?: (?:to )?(?:${due}|it's due|its due|it|this))?(?: ${at})?`)))return days(lead(m[1], m[2]) / 1440, clock(m[3]));
    if((m = is(`${ask},? ?(?:the )?(?:day|night|evening) before(?: (?:${due}|it's due|its due|it))?(?: ${at})?`))){
      const night = /\b(?:night|evening) before\b/.test(t) && m[1] && !/am|pm|noon|midnight/.test(m[1]);
      return days(1, clock(night ? `${m[1]}pm` : m[1]));
    }
    if((m = is(`${ask},? ?(?:the |a )?week before(?: (?:${due}|it's due|it))?(?: ${at})?`)))return days(7, clock(m[1]));
    if((m = is(`${ask},? ?(?:(?:on|at|when)(?: the)? (?:day )?(?:${due}|it's due|its due|the due date|that day|the day(?: of)?)|the day of|(?:when|the day) (?:it's|its|it is) due|on the day)(?: ${at})?`)))return days(0, clock(m[1]));
    if((m = is(`(?:set|change|move|make|put)(?: the| my| its)? (?:due[- ]?date |deadline |due )?(?:reminder|alert|notification)(?: time)? (?:to|at|for|to be at) (${ASSISTANT_EVERYDAY_CLOCK})|(?:the )?(?:due[- ]?date |deadline |due )(?:reminder|alert) (?:at|should be at) (${ASSISTANT_EVERYDAY_CLOCK})`)) && record.dueDate != null){
      const data = nativeReminderPreferences().items?.[`item:${session.targetId}`] || {}, on = data.due && data.due !== 'off';
      return edits([...(on ? [] : [['reminderDue', mode]]), ...clock(m[1] || m[2])]);
    }
    if((m = is(`${ask},? ?${at}`)) && record.dueDate != null && !/alarm|wake/.test(t) && /am|pm|:|noon|midnight/.test(m[1]))return edits([['reminderDue', mode], ...clock(m[1])]);
  }
  if((m = is(`${ask},? ?(?:about )?${leadText} (?:before(?:hand)?|ahead(?: of time)?|early|in advance)(?: .*)?`)))
    return /^h|^m/.test(m[2]) ? {answer:'For habits and tasks, the start reminder comes when the planned time begins. Only events can remind you ahead of time. I can add a reminder at the start: say “remind me when it starts”.'} : null;
  if((m = is(`(?:${ask}|wake me(?: up)?)(?: (?:to do )?${IT})?,? (?:every day |daily )?(?:at |around )(${ASSISTANT_EVERYDAY_CLOCK})(?: every day| daily)?`)) && kind === 'habit' && record.type !== 'zero'){
    const start = assistantEverydayClock(m[1], null);
    if(start == null)return null;
    return {edits:[{field:'allowedWindow', value:assistantEverydayOpen(start, Math.min(1440, start + 60))}, {field:'reminderStart', value:mode}],
      note:'A reminder follows the planned time, so this also sets the hours.'};
  }
  const both = is(`${ask}(?: .*)? (?:start|starts|begins?)(?: .*)? (?:and|&)(?: .*)? (?:ends?|over|finish(?:es)?|stop)`);
  if(both)return edits([['reminderStart', mode], ['reminderEnd', mode]]);
  if(is(`${ask} (?:when|once|at|after)(?: .*)? (?:ends?|end|over|finish(?:es|ed)?|time(?:'s| is) up)|(?:an )?end (?:reminder|alert|alarm)`))return edits([['reminderEnd', mode]]);
  if(is(`(?:make|change|set|switch|turn)(?: (?:the|my|its|${IT}))?(?: (?:reminder|notification|alert))? (?:to |into |to be |be )?(?:a |an )?(?:loud |ringing )?(?:alarm|loud|ring)(?: instead)?|(?:use|ring) (?:a |an )?(?:loud |ringing )?alarm(?: instead(?: of .+)?)?`))return edits([['reminderStart', 'alarm']]);
  if(is(`(?:make|change|set|switch|turn)(?: (?:the|my|its|${IT}))?(?: (?:alarm|alert|reminder))? (?:to |into |to be |be )?(?:a |an |just a )?(?:quiet |silent |normal |regular )?notification(?: instead)?`))return edits([['reminderStart', 'notification']]);
  if(is(`${ask}(?: (?:every|each) (?:time|day)| always)?(?: (?:at|on)(?: the)? (?:start|time|right time)|(?: (?:right )?(?:when|as|once)(?: .*)? (?:starts?|begins?|time(?: to (?:start|do ${IT}|begin))?|start|should start|do ${IT})))?`))return edits([['reminderStart', mode]]);
  return null;
}

function assistantEverydayAskWith(field, question, rows){
  return {edits:rows.map(([id, value]) => ({field:id, value})), ...assistantEverydayAsk(field, question)};
}

// "Not on Sundays", "except mornings", "move it from Monday to Tuesday",
// "clear the hours". Each inner phrase is read by the same value reader.
function assistantEverydayNegation(t, ctx, flags){
  const {record, kind} = ctx, IT = ASSISTANT_EVERYDAY_IT, W = ASSISTANT_EVERYDAY_DAY;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const event = kind === 'event', appt = record.appointment;
  const dayField = event ? 'appointmentWeekdays' : 'allowedWeekdays', days = (event ? appt?.weekdays : record.allowedWeekdays) || [];
  const all = [0,1,2,3,4,5,6];
  let m;

  // Remove a whole restriction.
  const drop = `(?:no|remove|clear|delete|drop|get rid of|lift|cancel|take off|reset|there(?:'s| is| are) no|i (?:don't|do not) have (?:a|any)|(?:it |this )?(?:doesn't|does not) have (?:a|any))(?: (?:the|all|all the|all of the|any|its|my|set))*`;
  if(!event){
    if(is(`${drop} preferences?`)){
      const fields = [['preferredWindow', record.preferredTimeStart != null || record.preferredTimeEnd != null || record.preferredWindow], ['preferredWeekdays', (record.preferredWeekdays || []).length], ['preferredMonthDays', (record.preferredMonthDays || []).length], ['preferredOrdinalWeekdays', (record.preferredOrdinalWeekdays || []).length], ['locationPrefs', Object.keys(record.locationPrefs || {}).length]].filter(row => row[1]).map(row => row[0]);
      return fields.length ? {edits:fields.map(field => ({field, value:null, op:'clear'}))} : {answer:'It has no preferences set.'};
    }
    if(is(`${drop} (?:preferred|preference for(?: a)?|ideal|favou?rite) (?:time|times|hours?|time of day)(?: of day)?|${drop} time preferences?|(?:the )?time of day doesn't matter`))return assistantEverydayClear('preferredWindow');
    if(is(`${drop} (?:preferred|preference for(?: a)?|ideal|favou?rite) (?:days?|weekdays?)|${drop} (?:day|weekday) preferences?`)){
      const fields = ['preferredWeekdays','preferredMonthDays','preferredOrdinalWeekdays'].filter(field => (record[field] || []).length);
      return {edits:(fields.length ? fields : ['preferredWeekdays']).map(field => ({field, value:null, op:'clear'}))};
    }
    if(is(`${drop} (?:day|weekday|days?|weekdays?)(?: of the week)? ?(?:restrictions?|limits?|rules?|requirements?)?|the days? (?:don't|doesn't) matter|${IT} (?:doesn't|does not) matter (?:which|what) day`)){
      const fields = ['allowedWeekdays','allowedMonthDays','allowedOrdinalWeekdays'].filter(field => (record[field] || []).length);
      return {edits:(fields.length ? fields : ['allowedWeekdays']).map(field => ({field, value:null, op:'clear'}))};
    }
    if(is(`${drop} (?:time|hours?|time of day|allowed hours|allowed time|allowed) ?(?:windows?|restrictions?|limits?|rules?|requirements?)?|the time (?:doesn't|does not) matter|${IT} (?:doesn't|does not) matter (?:when|what time)(?: i do ${IT})?`) && !(kind === 'task' && record.eventTime != null))return assistantEverydayClear('allowedWindow');
    if(is(`${drop} (?:schedule )?(?:alternatives?|options?)`))return assistantEverydayClear('scheduleOptions');
    if(kind === 'habit' && is(`(?:do ${IT} )?(?:only )?on my (?:days? off|free days?)`))
      return assistantEverydayAsk('allowedWeekdays', 'Which days are you off? For example “weekends”, or “Tuesday and Friday”.');
  }

  // Swap one day for another.
  m = is(`(?:(?:move|switch|change|shift|swap|push)(?: ${IT})? )?(?:from )?(?:the )?(${W})(?:'s)?(?: (?:one|session|slot))? (?:to|for|with|->|→) (?:the )?(${W})(?: instead)?`);
  let from = m?.[1], to = m?.[2];
  if(!m && (m = is(`(?:instead of|rather than) (?:on )?(${W}),? (?:do |make |have |use |try )?(?:${IT} )?(?:on )?(${W})`)))[from, to] = [m[1], m[2]];
  if(!m && (m = is(`(?:do ${IT} |make ${IT} |have ${IT} )?(?:on )?(${W}) (?:instead of|rather than|not) (?:on )?(${W})`)))[from, to] = [m[2], m[1]];
  if(from && to && !(event && appt?.repeat === 'once') && kind !== 'task'){
    const a = assistantEverydayDays(from)?.[0], b = assistantEverydayDays(to)?.[0];
    if(a == null || b == null)return null;
    if(!days.includes(a) && !/instead|rather|not|^(?:move|switch|change|shift|swap|push)/.test(t))return null;
    const next = days.includes(a) ? days.filter(day => day !== a).concat(b) : [b];
    return assistantEverydaySet(dayField, [...new Set(next)].sort((x, y) => x - y));
  }

  // Exclusions.
  const inner = [
    `(?:(?:every ?day|all days?|any ?day|daily)(?:,)? )?(?:except|besides|other than|but not|apart from|excluding|just not|but never)(?: (?:for|on|in|at|during))? (.+)`,
    `(?:not|never|no more|no longer|avoid|skip|stop|without|no)(?: (?:doing |do |having |scheduling |plan(?:ning)? )?${IT})?(?: (?:on|in|at|during|for|any))? (.+?)(?: (?:anymore|any more|please|either|now))?`,
    `(?:(?:i )?(?:don't|do not|can't|cannot|won't|can not|shouldn't|never)|(?:${IT} )?(?:shouldn't|can't|cannot|doesn't|must not|should not)|stop|quit)(?: (?:do|doing|be|have|having|schedule|scheduling|put|plan|planning|want|work|working|happen|like|like doing|like to do|want to do|be able to do|make|go|going)(?: ${IT})?)*(?: (?:on|in|at|during|for|any))? (.+?)(?: (?:anymore|any more|now))?`,
    `(?:i'm|i am) (?:busy|away|working|at work|not free|unavailable|not available)(?: (?:on|in|at|during))? (.+)`,
    `(?:remove|take out|take off|drop|delete|exclude|cut)(?: ${IT})?(?: (?:from|on|off|the))? (.+?)(?: from (?:the )?(?:list|days|schedule))?`,
    `(.+?) (?:doesn't|don't|does not|do not|won't|no longer|never) (?:work|works|suit|suits)(?: (?:for me|anymore|any more|now))*`,
    `(.+?) (?:is|are) (?:bad|off|out|no good|not good|not ok(?:ay)?|too busy|busy)(?: for me)?`
  ];
  if(/^not (?:only|just)\b/.test(t))return null;
  // "I can't go this Friday" is one date; it never drops every Friday.
  const single = !event && t.match(new RegExp(`^(?:.*\\b(?:can't|cannot|won't|not|skip|no|don't|busy|away|off)\\b.*) ((?:this|next) ${W})$`));
  if(single){const ts = assistantEverydayDateOrDay(single[1], ctx) ?? assistantEverydayDateOrDay(single[1].replace(/^\w+ /, ''), ctx); return ts == null ? null : assistantEverydayDropDay(ts, ctx, true);}
  for(const [index, source] of inner.entries()){
    m = is(source);
    if(!m)continue;
    const soft = /\b(?:avoid|like|prefer)\b/.test(t) && !event || flags.soft;
    const found = assistantEverydayTokens(m[1], ctx);
    if(!found || !found.tokens.length || found.words.some(word => !/^(?:on|in|the|my|and|or|day|days|at|during|hours|time)$/.test(word)))continue;
    if(found.tokens.every(token => token.t === 'day' || token.t === 'days')){
      if(kind === 'task' && !days.length && index !== 0 && index !== 1 && index !== 2)return null;
      const off = new Set(found.tokens.flatMap(token => token.days || [token.day]));
      if(event && appt?.repeat === 'once')return null;
      const field = soft ? 'preferredWeekdays' : dayField, current = (soft ? record.preferredWeekdays : days) || [];
      const base = index === 0 && /^(?:every|all|any|daily)/.test(t) ? all : current.length ? current : all;
      const left = base.filter(day => !off.has(day));
      if(event && !current.some(day => off.has(day)))return {answer:'It isn’t on that day, so there is nothing to remove.'};
      if(!left.length)return assistantEverydayAsk(field, 'That would leave no days. Which days should it be on?');
      // "No, Tuesdays" said without the pause corrects the last answer.
      if(left.length === base.length && base !== all && /^no /.test(t) && ctx.prior.has(field))return assistantEverydaySet(field, [...off].sort((a, b) => a - b));
      if(left.length === base.length && base !== all)return {answer:`It is already off on ${[...off].sort().map(day => ASSISTANT_EVERYDAY_WEEKDAYS[day]).join(' and ')}.`};
      const out = assistantEverydaySet(field, left);
      if(index === 0 && /^(?:every ?day|daily)\b/.test(t) && kind === 'habit' && !soft && record.type === 'keepup' && record.repeatMode !== 'opportunity')out.edits.push({field:'timesPerPeriod', value:1}, {field:'periodDays', value:1});
      return out;
    }
    if(event)return null;
    if(found.tokens.length === 1 && found.tokens[0].t === 'window' && index !== 4){
      const window = found.tokens[0].window, start = window.start, end = window.end, field = soft ? 'preferredWindow' : 'allowedWindow';
      if(found.tokens[0].by && /^(?:not|never|no)/.test(t) || [start, end].some(point => point.kind === 'anchor'))return null;
      const at = start.kind === 'clock' ? start.minutes : 0, until = end.kind === 'clock' ? (end.minutes || 1440) : 1440;
      if(at <= 420 && until < 1440)return assistantEverydaySet(field, assistantEverydayOpen(until, null));
      if(until >= 1260 || until <= 300)return assistantEverydaySet(field, assistantEverydayOpen(null, at));
      return assistantEverydayAsk(field, `Should it be before ${assistantClockLabel(at)} or after ${assistantClockLabel(until)}?`);
    }
  }
  return null;
}

const ASSISTANT_EVERYDAY_WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

// "Weekdays in the evening or weekends in the morning": each side becomes one
// schedule alternative with its own days, hours and place.
function assistantEverydayAlternatives(t, ctx){
  if(ctx.kind === 'event' || ctx.record.type === 'zero' || !/ or /.test(t))return null;
  const parts = t.replace(/^(?:either|do (?:it|this)|only) /, '').split(/,? or (?:else |on |in the )?/);
  if(parts.length < 2 || parts.length > 4)return null;
  const names = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'], texts = [];
  let windows = 0;
  for(const part of parts){
    const found = assistantEverydayTokens(part.replace(/^either /, ''), ctx);
    if(!found || !found.tokens.length || found.words.some(word => !/^(?:on|in|the|at|do|it|this|either|only|from)$/.test(word)))return null;
    if(!found.tokens.every(token => ['day','days','window','place'].includes(token.t)))return null;
    const days = [...new Set(found.tokens.flatMap(token => token.days || (token.day != null ? [token.day] : [])))], window = assistantEverydayMergeWindow(found.tokens);
    const place = found.tokens.find(token => token.t === 'place');
    if(window){
      if([window.start, window.end].some(point => point.kind !== 'clock' && point.kind !== 'unset'))return null;
      windows += 1;
    }
    const from = window?.start.kind === 'clock' ? window.start.minutes : 0, to = window?.end.kind === 'clock' ? window.end.minutes : 1439;
    if(!window && !place || place && place.ids.length > 1)return null;
    texts.push([days.map(day => names[day]).join(', '), `from ${assistantClockLabel(from)} to ${assistantClockLabel(to)}`, place ? `at ${ctx.places.find(row => row.id === place.ids[0]).name}` : ''].filter(Boolean).join(' '));
  }
  if(!windows)return null;
  const parsed = assistantFocusNormalize('scheduleOptions', texts.join('; '), ctx.session);
  return parsed.ok ? assistantEverydaySet('scheduleOptions', parsed.value) : null;
}

// "Weekdays after 5, weekends any time", "Mondays at 6pm and Saturdays at 9am":
// each group of days has its own hours. The first group becomes the general
// schedule and the others become schedule alternatives.
function assistantEverydayByDay(t, ctx, flags){
  if(ctx.kind === 'event' || ctx.record.type === 'zero' || flags.soft || !/,|;|\b(?:and|but|or|then)\b/.test(t))return null;
  const read = piece => {
    const found = assistantEverydayTokens(piece, ctx);
    if(!found || found.words.some(word => !/^(?:on|in|the|at|do|it|this|only|from|and|make|have|then)$/.test(word)))return null;
    if(!found.tokens.length || !found.tokens.every(token => ['day','days','window','at','anytime'].includes(token.t)))return null;
    return {days:found.tokens.some(token => /^days?$/.test(token.t)), time:found.tokens.some(token => !/^days?$/.test(token.t)), first:found.tokens[0].t, tokens:found.tokens};
  };
  const pieces = t.replace(/^(?:either|only|do (?:it|this)|make (?:it|this)|have (?:it|this)) /, '').split(/\s*(?:[,;]|\b(?:and|but|or|then)\b)\s*/).filter(Boolean).map(read);
  if(pieces.length < 2 || pieces.length > 8 || pieces.some(piece => !piece))return null;
  const timeFirst = !/^days?$/.test(pieces[0].first), groups = [];
  let open = null;
  for(const piece of pieces){
    const full = open && open.days && open.time;
    if(!open || full && !(timeFirst && piece.days && !piece.time)){
      if(open)groups.push(open);
      open = {days:piece.days, time:piece.time, tokens:[...piece.tokens]};
    }else{
      if(piece.time && open.time)return null;
      open = {days:open.days || piece.days, time:open.time || piece.time, tokens:open.tokens.concat(piece.tokens)};
    }
  }
  groups.push(open);
  if(groups.length < 2 || groups.length > 5)return null;
  const seen = new Set(), rows = [];
  for(const group of groups){
    if(!group.days || !group.time)return null;
    const days = [...new Set(group.tokens.flatMap(token => token.days || (token.day != null ? [token.day] : [])))].sort((a, b) => a - b);
    if(!days.length || days.some(day => seen.has(day)))return null;
    days.forEach(day => seen.add(day));
    const at = group.tokens.filter(token => token.t === 'at'), any = group.tokens.some(token => token.t === 'anytime'), ranges = group.tokens.filter(token => token.t === 'window');
    if(at.length + ranges.length + (any ? 1 : 0) !== 1)return null;
    const length = Math.max(60, ctx.record.durationMinutes || 0);
    rows.push({days, any, window:any ? null : at.length ? assistantEverydayOpen(at[0].at, Math.min(1440, at[0].at + length)) : assistantEverydayMergeWindow(group.tokens)});
  }
  if(rows.filter(row => row.any).length > 1)return null;
  // "Any time" has no hours to store, so it has to be the general schedule.
  rows.sort((a, b) => Number(b.any) - Number(a.any));
  const [base, ...rest] = rows, places = ctx.record.anywhereAllowed === false && ctx.record.locationIds?.length ? ctx.record.locationIds : [null], options = [];
  for(const row of rest){
    const times = assistantWindowToOptionTimes(row.window, true);
    if(!times)return null;
    for(const locationId of places)options.push({weekdays:row.days, locationId, sameDayMode:'alternative', weatherProfileMode:'inherit', weatherProfileId:null, ...times});
  }
  const value = normalizeHabitScheduleOptions(options);
  if(value.length !== options.length)return null;
  return {edits:[{field:'allowedWeekdays', value:base.days}, ...(!base.any ? [{field:'allowedWindow', value:base.window}] : assistantFocusFormatValue('allowedWindow', ctx.record, ctx.session) === 'any time' ? [] : [{field:'allowedWindow', value:null, op:'clear'}]), {field:'scheduleOptions', value}]};
}

// ── "Setting: value" ───────────────────────────────────────────────────────
// Suggestion chips start a message with a setting's name. The rest is read as
// an ordinary sentence about that setting.
const ASSISTANT_EVERYDAY_SAY = {
  frequency:v => [v, `repeat ${v}`, `${v} times a week`], priority:v => [`${v} priority`, `priority ${v}`, v],
  durationMinutes:v => [/^\d{1,3}$/.test(v) ? `${v} minutes` : v, `make it ${v}`],
  allowedWeekdays:v => [`only on ${v}`, v], preferredWeekdays:v => [`preferably on ${v}`, `prefer ${v}`],
  allowedWindow:v => [v, `only ${v}`, `from ${v}`, `only in the ${v}`], preferredWindow:v => [`preferably ${v}`, `preferably in the ${v}`, `preferably from ${v}`],
  allowedMonthDays:v => [`only on ${v} of every month`, `only on the ${v} of the month`, v], preferredMonthDays:v => [`preferably on ${v} of the month`, `preferably on the ${v} of the month`, `preferably ${v} of the month`],
  allowedOrdinalWeekdays:v => [`on the ${v} of every month`, `on ${v} of every month`], preferredOrdinalWeekdays:v => [`preferably on the ${v} of the month`, `preferably on ${v} of the month`],
  places:v => [`at ${v}`, v], locationPrefs:v => [v, `prefer ${v}`], snoozedUntil:v => [`snooze ${v}`, `snooze until ${v}`, `snooze for ${v}`],
  topics:v => [`add it to the ${v} topic`, `tag it as ${v}`, `topics: ${v}`], emojiBgColor:v => [`make it ${v}`], emoji:v => [`use the ${v} emoji`, `use ${v}`],
  links:v => [v, `add the link ${v}`], scheduleLinks:v => [v, `after ${v}`],
  weatherRules:v => [v, `only when it's ${v}`, `only when ${v}`], weatherProfile:v => [`use the ${v} profile`], weatherLocationId:v => [`show the weather for ${v}`],
  timerAutoStopMinutes:v => [`stop the timer after ${v}`], autoMarkMinutes:v => [`mark it done automatically ${v}`, `mark it done automatically after ${v}`],
  minChunkMinutes:v => [`at least ${v} at a time`], minGapMinutes:v => [`at least ${v} between sessions`],
  planByDate:v => [`do it by ${v}`], dueDate:v => [`due ${v}`, `due on ${v}`], dueTime:v => [`due at ${v}`, `at ${v}`],
  earlyWindowDays:v => [`up to ${v} early`], delayAllowanceDays:v => [`up to ${v} late`], kind:v => [`make it a ${v.replace(/^an? /, '')}`],
  sharedDisplay:v => /\b(?:hid(?:e|den)|off|no|private)\b/.test(v) ? ['hide this from the shared display'] : [`${v} on the shared display`, /^(?:on|yes|show)$/.test(v) ? 'show it on the shared display' : v],
  scheduleOptions:v => [v],
  appointmentStartMinute:v => [`move it to ${v}`, `at ${v}`], appointmentStartDate:v => [`starts ${v}`, `move it to ${v}`], appointmentRepeat:v => [`repeat ${v}`, v], appointmentWeekdays:v => [`every ${v}`, `repeat on ${v}`],
  appointmentUntil:v => [`until ${v}`], reminderSound:v => [`use the ${v} sound`],
  reminderStart:v => [`remind me ${v}`], reminderSecond:v => [`second reminder ${v}`], reminderDue:v => [`due reminder ${v}`, `due reminder at ${v}`], reminderDueDays:v => [`due reminder ${v}`, `due reminder ${v} before`],
  reminderDueTime:v => [`due reminder at ${v.replace(/^at /, '')}`], reminderStartLead:v => [`remind me ${v.replace(/ before$/, '')} before`], reminderSecondLead:v => [`second reminder ${v.replace(/ before$/, '')} before`],
  reminderTravelLead:v => [`remind me ${v.replace(/ before$/, '')} before leaving`], reminderMissedLead:v => [`remind me ${v.replace(/ before$/, '')} before it drops`]
};
const ASSISTANT_EVERYDAY_NONE = {
  dueDate:'remove the due date', planByDate:'remove the do-by date', snoozedUntil:'unsnooze', minGapMinutes:'no gap', appointmentUntil:'no end date', topics:'remove the topics', emoji:'remove the emoji',
  emojiBgColor:'no color', links:'remove the links', weatherRules:'ignore the weather', weatherProfile:'ignore the weather', timerAutoStopMinutes:'no timer limit', allowedWindow:'any time', allowedWeekdays:'any day',
  preferredWindow:'no preferred time', preferredWeekdays:'no preferred days'
};
const ASSISTANT_EVERYDAY_SWITCHES = new Set(['pinned','breakable','trackValue','showWeather','tapStartsSession','reminderDnd','allowedTimeFixedStart']);
function assistantEverydayGuided(session, guide){
  if(!session || session.operation !== 'edit' || session.bulk || !session.source || assistantFocusImported(session.source))return null;
  const id = guide.id, v = assistantEverydayClean(guide.rest).text;
  if(!v || v.length > 120)return null;
  const finish = edits => assistantEverydayFinish([{edits}], assistantEverydayContext(session));
  const on = /^(?:yes|yep|yeah|on|true|enabled?|sure|ok|okay|always)$/.test(v), off = /^(?:no|nope|off|false|disabled?|none|never)$/.test(v);
  if(ASSISTANT_EVERYDAY_SWITCHES.has(id))return on || off ? finish([{field:id, value:on}]) : null;
  if(/^reminder(?:Start|End|TravelStart|TravelEnd|Missed|Second|Due)$/.test(id)){
    const mode = off ? 'off' : /^(?:an? )?(?:loud |ringing )?(?:alarm|ring|loud)$/.test(v) ? 'alarm' : on || /^(?:an? )?(?:quiet |normal )?(?:notification|notify(?: me)?|alert|reminder)$/.test(v) ? 'notification' : '';
    if(mode)return window.TingsNative?.isNative ? finish([{field:id, value:mode}]) : null;
  }
  if(id === 'habitKind'){
    const value = /^(?:stop|quit|zero|avoid)\b/.test(v) ? 'zero' : /^(?:limit|reduce|cut|less)\b/.test(v) ? 'reduce' : /^(?:build|keep|more)\b/.test(v) ? 'keepup' : '';
    return value && value !== session.source.type ? finish([{field:'habitKind', value}]) : null;
  }
  const own = {frequency:['timesPerPeriod','periodDays','allowedWeekdays'], locationPrefs:['locationPrefs','places'], scheduleOptions:['scheduleOptions','allowedWindow'], reminderDue:['reminderDue','reminderDueDays','reminderDueTime'],
    weatherRules:['weatherRules','weatherProfile'], minChunkMinutes:['minChunkMinutes','breakable'],
    appointmentRepeat:['appointmentRepeat','appointmentWeekdays','appointmentOrdinalWeekdays'], appointmentWeekdays:['appointmentWeekdays'], allowedWindow:['allowedWindow'], reminderSecond:['reminderSecond','reminderSecondLead'], emoji:['emoji']}[id] || [id];
  // Preferences and month days belong to one setting; a sentence that lands
  // elsewhere was not read as this setting's value.
  const others = new Set(['anywhereAllowed','reminderStart','reminderSecond','reminderDue','reminderTravelStart','reminderMissed','allowedTimeFixedStart','timesPerPeriod','periodDays']);
  const none = off || /^(?:nothing|remove(?: it)?|clear(?: it)?|delete(?: it)?|no (?:\w+ )?(?:date|deadline|gap|end|limit|links?|topics?|emoji|color|colour|snooze|rules?|profile|preference))$/.test(v);
  let spare = null;
  for(const say of none && ASSISTANT_EVERYDAY_NONE[id] ? [ASSISTANT_EVERYDAY_NONE[id]] : ASSISTANT_EVERYDAY_SAY[id]?.(v) || []){
    const text = id === 'links' || id === 'topics' || id === 'emoji' ? say.replace(v, () => guide.rest.replace(/[.!\s]+$/, '')) : say;
    const plan = assistantEverydayPlan(session, text);
    if(plan && !plan.edits?.length && !plan.actions?.length && (plan.answers?.length || plan.asks?.some(ask => own.includes(ask.field))))spare = spare || (plan.answers?.length ? {answer:plan.answers.join(' ')} : plan);
    if(!plan || plan.actions?.length || plan.answers?.length || !plan.edits?.length)continue;
    const fields = plan.edits.map(edit => edit.field);
    if(!fields.some(field => own.includes(field)) || !fields.every(field => own.includes(field) || others.has(field) || /^(?:frequency|durationMinutes|priority)$/.test(id)))continue;
    return plan;
  }
  return spare;
}

// ── logs and plans ─────────────────────────────────────────────────────────
function assistantEverydayActions(t, ctx, flags, raw){
  const {record, kind, session} = ctx, IT = ASSISTANT_EVERYDAY_IT, D = ASSISTANT_EVERYDAY_DATE, W = ASSISTANT_EVERYDAY_DAY;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  if(kind === 'event')return null;
  const plans = session.source?.logs?.filter(row => row && typeof row === 'object' && row.plan) || [];
  let m;
  const past = `(?:today|yesterday|last night|this (?:morning|afternoon|evening)|(?:the )?day before yesterday|(?:last |this |past )?${W}|(?:\\d{1,2}|two|three|four|five|six) days? ago|\\d{4}-\\d{2}-\\d{2}|${ASSISTANT_EVERYDAY_MONTH} \\d{1,2}(?:st|nd|rd|th)?|(?:the )?\\d{1,2}(?:st|nd|rd|th))`;
  const day = text => text.replace(/^this (?:morning|afternoon|evening)$/, 'today').replace(/^(?:past|this) /, '').replace(/^the (?=\d)/, '');

  // Take a log back.
  m = is(`(?:i |we )?(?:didn't|did not|haven't|have not|never)(?: actually| really| even)?(?: (?:do|go|make|finish|take|complete|read|walk|run|have|pay|get to|done|gone|finished|taken))+(?: (?:${IT}|the|to|my|a))*(?: \\w+)?(?: (?:on )?(${past}))?`);
  if(m && !flags.question && !/\b(?:want|need|like)\b/.test(t))return {action:{kind:'undo', source:`undo the log for ${m[1] ? day(m[1]) : 'today'}`}};
  m = is(`(?:undo|un-?mark|un-?check|un-?log|un-?tick|take back|reverse|remove|delete|erase|cancel)(?: ${IT})?(?: (?:the|my|that))?(?: (?:last|latest|most recent))?(?: (?:log|entry|completion|check|check-?in|one))?(?: (?:for|on|from))? ?(${past})?(?:'s)?(?: (?:log|entry|completion|check|one))?|(?:mark|set)(?: ${IT})?(?: as)? (?:not done|undone|incomplete|not complete|not completed)(?: (?:for|on))? ?(${past})?|(?:oops|that) was (?:a mistake|wrong)`);
  if(m && /un|log|entry|completion|check|not done|incomplete|mistake|wrong|reverse|take back/.test(t) && !/^undo (?:it|that|this|the (?:last )?change)$/.test(t)){
    const when = m[1] || m[2], last = (session.source?.logs || []).filter(row => !(row && row.plan)).map(row => typeof row === 'number' ? row : row.ts).sort((a, b) => b - a)[0];
    if(!when && !/\btoday\b/.test(t) && /last|latest|recent/.test(t) && last)return {action:{kind:'undo', source:`undo the log for ${dateKey(last)}`}};
    return {action:{kind:'undo', source:`undo the log for ${when ? day(when) : 'today'}`}};
  }

  // Plans.
  // "Plan it next Friday" is ambiguous here: on that day, or by it.
  if(kind === 'habit' && /^plan (?:it|this) (?:next \w+day|(?:the )?day after tomorrow)$/.test(t))return null;
  const agenda = "(?:(?:my |the |today's |tomorrow's )?(?:agenda|plan|schedule|calendar|list|day))";
  m = is(`(?:un-?plan|remove|cancel|clear|delete|drop|take|don't (?:plan|schedule|do)|do not (?:plan|schedule)|skip)(?: ${IT})?(?: (?:off|from|for|on|the plan (?:for|on)|my plan (?:for|on)))* (${D}|${W})(?:'s)?(?: (?:plan|session|one|agenda|schedule|list))?`);
  if(m && !/(?:sun|mon|tues|wednes|thurs|fri|satur)days$/.test(m[1]) && (/plan|session|\bone\b|agenda|schedule|off|from|skip/.test(t))){
    const ts = assistantEverydayDateOrDay(m[1], ctx);
    if(ts != null)return assistantEverydayDropDay(ts, ctx, /^(?:un-?plan|(?:remove|cancel|clear|delete|drop|take)\b.*\bplan)\b/.test(t) ? 'plan' : undefined);
  }
  if(is(`(?:un-?plan|(?:remove|cancel|clear|delete|drop)(?: the| my)? plans?)(?: ${IT})?`)){
    if(plans.length === 1)return assistantEverydayDropDay(assistantDayBase(plans[0].ts), ctx);
    return plans.length ? {ask:{field:'item-action', question:'Which day’s plan should I remove?', choices:[]}} : {answer:'It has no plan to remove.'};
  }
  if((m = is(`(?:move|push|shift|change|reschedule|switch)(?: ${IT})?(?: from)? (?:the )?(${D}|${W})(?:'s)?(?: (?:one|plan|session|${W}))?(?: plan)? (?:to|until|for) (.+)`)) && kind === 'habit'){
    const ts = assistantEverydayDateOrDay(m[1], ctx), next = assistantEverydayPlanDays(m[2], ctx);
    if(ts == null || !next || next.length !== 1)return null;
    const planned = plans.find(row => dateKey(row.ts) === dateKey(ts));
    if(!planned && new RegExp(`^${W}$`).test(m[1]))return assistantEverydayNegation(t, ctx, flags);
    if(planned && next[0].at == null){const when = new Date(planned.ts), at = when.getHours() * 60 + when.getMinutes(); if(at)next[0].at = at;}
    return {actions:[...(planned ? [{kind:'unplan', source:`remove the plan for ${dateKey(ts)}`}] : []), ...next.map(row => assistantEverydayPlanAction(row, ctx))]};
  }
  m = is(`(?:plan|pencil in|put|add|schedule|set|book|slot|(?:block|make|find|set aside|reserve)(?: off| out)?(?: some)? time(?: for ${IT})?)(?: ${IT}| in)?(?: (?:in|on|to|into|for))?(?: ${agenda})?(?: (?:for|on|to|at))? (.+?)(?: (?:on|to|in) ${agenda})?`);
  const addsDay = /^add /.test(t) && new RegExp(`^(?:on )?${W}(?: and ${W})*(?: too| as well| also)?$`).test(m?.[1] || '') && (record.allowedWeekdays || []).length;
  if(m && !addsDay && (/plan|pencil|agenda|book|slot|calendar|list|\btime\b/.test(t) || kind === 'habit' || /^(?:add|put)/.test(t) && !record.dueDate)){
    const rows = assistantEverydayPlanDays(m[1], ctx, /\bplan|pencil|agenda|book|slot/.test(t) || kind === 'habit' && !/^(?:put|add|set)/.test(t));
    // For a task, "plan for tomorrow" without naming the task sets its date.
    if(rows?.length === 1 && rows[0].at == null && kind === 'task' && /^plan (?:for|on) /.test(t))return assistantEverydaySet('dueDate', rows[0].ts);
    if(rows && record.type !== 'zero')return {actions:rows.map(row => assistantEverydayPlanAction(row, ctx))};
  }

  // Done.
  if(!flags.question){
    m = is(`(?:log|record|count|mark|check|tick|cross)(?: ${IT})?(?: off)?(?: (?:as )?(?:done|complete|completed|finished))?(?: (?:for|on))? (${past})(?:(?:,| and|, and) (?:on )?(${past}))?(?: too| as well)?|(?:i )?(?:forgot|missed) to (?:log|record|mark|check off)(?: ${IT})?(?: (?:for|on))? (${past})`);
    if(m)return {action:{kind:'log', source:`log it for ${[m[1], m[2], m[3]].filter(Boolean).map(day).join(' and ')}`}};
    m = is(`(?:log|record|add|count)(?: ${IT})?(?: (?:for|as|a))? (${ASSISTANT_EVERYDAY_DUR})(?: (?:for|on) ${IT})?(?: (?:for |on )?(${past}))?`);
    if(m && assistantEverydayMinutes(m[1]) && !flags.also)return {action:{kind:'log', source:`log it${m[2] ? ' for ' + day(m[2]) : ''} for ${assistantEverydayMinutes(m[1])} minutes`}};
    if((m = raw.trim().match(/^(?:please\s+)?(?:log|mark|record)(?:\s+(?:it|this|that))?(?:\s+(?:as\s+)?(?:done|complete|completed))?(?:\s+(?:for\s+)?(today|yesterday))?,?\s+(?:with\s+)?(?:a\s+)?(?:note|comment|saying)(?:\s+(?:saying|that))?[:\s]+(.+)$/i)))
      return {action:{kind:'log', source:`log it${m[1] ? ' ' + m[1].toLowerCase() : ''} note: ${m[2]}`}};
    if(is('(?:reset|clear|wipe|zero|restart)(?: (?:the|my|its|this))? (?:count(?:er)?|streak|history|logs?|stats|score|progress|tally)(?: to (?:zero|0))?'))return {answer:'Counts and streaks come from the log, so there is nothing separate to reset. To take out an entry, open History and tap that day, or say “undo yesterday’s log”.'};
    // "Drank 2 today" on a limit is two entries.
    m = (record.type === 'reduce' || record.type === 'zero') && !record.trackValue && is(`(?:i |we )?(?:just )?(?:had|drank|ate|smoked|did|took|used|bought)(?: about| like)? (\\d|one|two|three|four|five|six)(?: of (?:them|those|these)| more)?(?: (?!today|yesterday|last|this)([a-z]+))?(?: (today|yesterday|last night|this (?:morning|afternoon|evening)))?`);
    if(m && (!m[2] || assistantEverydayLog(`had a ${m[2]}`, ctx, flags))){
      const count = assistantEverydayNumber(m[1]);
      if(count >= 1 && count <= 6)return {actions:Array.from({length:count}, () => ({kind:'log', source:`log it${m[3] ? ' ' + day(m[3]) : ''}`}))};
    }
    m = is(`(?:i |we )?(?:did|finished|completed|ended|done|stopped|got (?:it )?done)(?: with)?(?: ${IT})? (?:about |around |like )?(?:${ASSISTANT_EVERYDAY_DUR}|a (?:few|couple(?: of)?) (?:minutes?|mins?|hours?)|a while|a moment) ago`);
    if(m && !/\b(?:days?|weeks?)\b/.test(t))return {action:{kind:'log', source:'log it'}};
    // "It wasn't today, it was yesterday" moves the entry.
    m = is(`(?:it |that |i )?(?:wasn't|was not|didn't do ${IT}|did not do ${IT})(?: on)? (${past}),? (?:but |and )?(?:it was |i did ${IT} |that was |was )?(?:on )?(${past})`);
    if(m){
      const logged = (session.source?.logs || []).some(row => !(row && row.plan) && dateKey(typeof row === 'number' ? row : row.ts) === dateKey(ctx.now));
      return {actions:[...(m[1] !== 'today' || logged ? [{kind:'undo', source:`undo the log for ${day(m[1])}`}] : []), {kind:'log', source:`log it for ${day(m[2])}`}]};
    }
    m = is(`(?:i |we )?(?:already |just |actually )*(?:${ASSISTANT_EVERYDAY_DONE})(?: ${IT})?(?: already)? (twice|two times|three times|2 times|3 times|2x|3x)(?: (today|yesterday))?`);
    if(m){
      const count = /three|3/.test(m[1]) ? 3 : 2;
      return {actions:Array.from({length:count}, () => ({kind:'log', source:`log it${m[2] ? ' ' + m[2] : ''}`}))};
    }
    m = t.match(/^(?:it|this|(?:the |my )?[a-z']+(?: [a-z']+)?) ?(?:is|was|'s|has been|got|are|were) (?:already |now |all |finally )*(?:done|paid|finished|complete|completed|sorted|handled|taken care of|taken|sent|bought|booked|over with)( (?:today|yesterday))?$/);
    if(m){
      const own = new Set(assistantNormText(session.source?.name || '').split(/[^\p{L}\p{N}']+/u)), said = t.replace(/ ?(?:is|was|'s|has been|got|are|were) (?:already |now |all |finally )*\w+.*$/, '').split(' ');
      if(said.every(word => /^(?:it|this|the|my)$/.test(word) || own.has(word) || own.has(word.replace(/s$/, ''))))return {action:{kind:'log', source:`log it${m[1] || ''}`}};
    }
    const log = assistantEverydayLog(t, ctx, flags) || assistantEverydayLog(flags.text, ctx, flags);
    if(log)return log;
  }
  return null;
}

function assistantEverydayPlanDays(text, ctx, bareDays = true){
  const found = assistantEverydayTokens(text, ctx);
  if(!found || !found.tokens.length || found.words.some(word => /^(?:every|each|only|or|always|usually)$/.test(word)))return null;
  if(!found.tokens.every(token => ['date','day','days','at','around','window','place'].includes(token.t) && !token.every))return null;
  const dates = found.tokens.filter(token => token.t === 'date' && !/^(?:by|before|due|until|no later)/.test(token.lead)).map(token => token.ts);
  const weekday = found.tokens.filter(token => token.t === 'day' || token.t === 'days').flatMap(token => token.days || [token.day]);
  if(weekday.length > 3 || weekday.length && !bareDays && found.tokens.some(token => token.t === 'days'))return null;
  weekday.forEach(day => dates.push(assistantUpcomingWeekday(day, ctx.now, true)));
  const clock = found.tokens.find(token => token.t === 'at' || token.t === 'around'), part = found.tokens.find(token => token.t === 'window');
  let at = clock ? clock.at : null;
  if(part){
    if(at != null || part.window.start.kind !== 'clock')return null;
    at = part.window.start.minutes;
  }
  if(!dates.length && at != null && found.tokens.length === 1 && /\b(?:today|tonight|now)\b/.test(text))dates.push(assistantDayBase(ctx.now));
  if(!dates.length)return null;
  const place = found.tokens.find(token => token.t === 'place');
  return [...new Set(dates)].sort((a, b) => a - b).map(ts => ({ts, at, place:place ? place.ids[0] : null}));
}
function assistantEverydayPlanAction(row, ctx){
  const place = row.place && ctx.places.find(item => item.id === row.place), at = row.at;
  const clock = at == null ? '' : ` at ${(Math.floor(at / 60) % 12) || 12}:${String(at % 60).padStart(2, '0')}${at >= 720 ? 'pm' : 'am'}`;
  return {kind:'plan', source:`plan it for ${dateKey(row.ts)}${clock}${place ? ` at ${place.name}` : ''}`};
}

// ── things this chat can only point to ─────────────────────────────────────
function assistantEverydayPointer(t, ctx, flags){
  const IT = ASSISTANT_EVERYDAY_IT, name = ctx.session.source?.name || 'this item';
  const is = source => new RegExp(`^(?:${source})$`, 'u').test(t);
  const menu = 'Open this item’s actions';
  if(is(`(?:delete|remove|trash|erase|ditch|get rid of|throw (?:away|out)|bin)(?: ${IT}| the whole thing)?(?: (?:completely|entirely|for good|forever))?|(?:i )?(?:don't|do not|no longer) (?:need|want|do|use) ${IT}(?: anymore| any more| at all)?|i'm done with ${IT}|not needed(?: anymore)?|(?:i )?no longer need ${IT}`) && !flags.question)
    return `I can’t delete items from this chat, so nothing changed. ${menu} and tap “remove”. You can undo it right after.${ctx.kind === 'event' ? '' : ' To hide it for a while instead, say “snooze for 2 weeks”.'}`;
  if(is(`archive(?: ${IT})?|(?:put ${IT} )?away`))return `There is no archive. To hide it for a while, say “snooze until March”. To delete it, open this item’s actions and tap “remove”.`;
  if(is(`(?:duplicate|copy|clone)(?: ${IT})?|(?:make|create)(?: me)? (?:a |another )?(?:copy|duplicate)(?: of ${IT})?|(?:make|add|create)(?: me)? (?:another|a second|a similar|a new)(?: (?:one|habit|task|event|item))?(?: (?:like|similar to|just like) ${IT})?`))
    return `${menu} and tap “duplicate”. It copies the settings, without the history, into a new item you can adjust before adding.`;
  if(ctx.kind !== 'event' && is(`(?:start|begin|run|launch|kick off)(?: ${IT}| the| a| my)?(?: (?:timer|session|stopwatch|now|right now))+|start(?: ${IT})?(?: now)?|begin|let's (?:start|go)|time ${IT}|(?:i'm |i am )?starting(?: ${IT})?(?: now)?`))
    return `${menu} and tap “start session”. The timer logs the minutes when you stop it. To start it with one tap from now on, say “start a timer when I tap it”.`;
  if(ctx.kind !== 'event' && is(`(?:stop|end|pause|finish)(?: the| my| a)? (?:timer|session|stopwatch)(?: now)?`))return `${menu} and tap “stop session”. It logs the minutes you did.`;
  if(is(`(?:share|send)(?: ${IT})?(?: (?:with|to) .+)?|invite .+|send ${IT} to .+`))return `${menu} and tap “share”. It makes an invite link you can send. The other person tracks their own completions.`;
  if(is(`(?:export|add|save|send|put|download)(?: ${IT})? (?:to|on|in|into|as)(?: (?:my|the|a|an))? (?:phone |google |apple |outlook |device )?(?:calendar|cal|ics)(?: file)?|export(?: ${IT})?`))
    return ctx.kind === 'task' ? `${menu} and tap “export to calendar”. It makes a calendar file once; later changes here don’t update it.` : 'Only tasks can be exported to a calendar file, from their actions.';
  if(is(`(?:clear|delete|erase|reset|wipe|remove)(?: (?:my|the|all|all my|all the|its))* (?:history|logs?|entries|completions|progress|streak|stats)|start (?:over|fresh)`))
    return 'I can take back one log at a time here: say “undo yesterday’s log”. Your whole history can’t be cleared from this chat. Open the item’s history to remove other entries.';

  // The rest of the app.
  if(is(`(?:(?:add|create|make|new|set up|start)(?: (?:a|an|another|new|me))* )(?:habit|task|event|to-?do|reminder|item|appointment|meeting)(?:s)?(?:(?: (?:called|named|to|for|that|about)|:|,| -).*)?|(?:add|put) .+ (?:to|on|in) (?:my |the )?(?:list|to-?do(?: list)?|tasks?|tings)|remind me to (?!(?:do|start|finish) ${IT}\\b).+|new (?:habit|task|event|to-?do|item)\\b.*`) && !(flags.also && /^new topic/.test(t))
    && !/^(?:(?:add|create|make|new|set up|start) )(?:(?:a|an|another|new|me) )*reminders?(?! (?:called|named|to(?! (?:do|start|leave|go)\b)|that|about (?!it|this)))/.test(t))
    return `This chat only changes ${name}. To add something new, close this item and tap the add button on the home screen.`;
  if(is(`(?:(?:turn on|turn off|use|switch to|enable|go to|set|change(?: to)?|make ${IT}|i want|disable)(?: (?:the|to|my))* )?(?:dark|light|night|system)(?: (?:mode|theme|appearance))|(?:change|switch|set|pick)(?: the| my)? (?:theme|appearance|app colou?rs?|look|font size|text size)|(?:(?:make|set) the )?(?:text|font|words|letters)(?: size)? (?:bigger|larger|smaller)|(?:bigger|larger|smaller) (?:text|font)`))
    return 'That is an app setting. Open Settings, then appearance.';
  if(is(`(?:back ?up|export|save|download|restore|import)(?: (?:my|the|all|all my|a))* (?:data|everything|backup|habits|tings|items|app|settings)|(?:make|create) a backup`))return 'Backups are in Settings. You can export everything to a file and import it again there.';
  if(is(`(?:import|connect|sync|link|add|show)(?: (?:my|the|with|to|a))* (?:google |apple |outlook |phone |work |device |icloud |microsoft )?(?:calendars?|gcal)`))return 'Calendars are connected in Settings, under calendars.';
  if(is(`(?:use|switch to|show(?: me)?|change to|in|set)(?: (?:the|temperatures?|units?|to|in|temperature units?))* ?(?:celsius|fahrenheit|metric|imperial|mph|km\\/?h|kilometers|miles)(?: (?:units?|instead))?|change(?: the)? (?:temperature |weather )?units?`))return 'Weather units are in Settings, under weather. They apply to every item.';
  if(is(`(?:change|set|update|edit|move)(?: my| the)? (?:wake[- ]?up|wake|sleep|bed ?time|work|busy|lunch)(?: (?:time|times|hours|schedule))?(?: (?:to|from|is|at) .+)?|i (?:wake up|get up|go to (?:bed|sleep)|work|start work|sleep) (?:at|from) .+|block(?: off| out)?(?: my)? (?!(?:off|out|(?:some )?time|three|quarter|\\d|an? |half|one|two)).+|i'm (?:busy|not free|unavailable) (?!(?:on )?(?:sun|mon|tues|wednes|thurs|fri|satur)days?\\b).+`))
    return 'Sleep, work, and other busy times are in Settings, under busy times. The planner keeps every item out of them.';
  if(is(`(?:add|create|save|new|make)(?: (?:a|an|another|new|my))* (?:place|location|address|store|gym|office|park)(?: .+)?`) && !flags.question && !/\b(?:previous|preceding|prior|next|following|first|last) (?:item|one|thing|step)\b/.test(t) && !assistantEverydayPlace(t.replace(/^.*?(?:place|location) /, ''), ctx) && / (?:called|named|on|near|for|at) |new|place\b/.test(t) && !/^(?:add|new) (?:a |another )?(?:place|location)$/.test(t))
    return 'Places are saved in Settings, under locations. Once it’s there, come back and say “at” and its name.';
  if(is(`(?:plan|organi[sz]e|replan|re-plan|optimi[sz]e|fix)(?: my| the)? (?:day|week|agenda|schedule|today)|what should i (?:do|be doing)(?: (?:now|next|today|right now))?|what's next|what is next(?: up)?|what now|show me (?:today|tomorrow|my (?:day|week|agenda|schedule))|open (?:my )?(?:agenda|settings|home)`))
    return `Close this item to see your agenda. The home screen shows what to do now and next, and the week view shows the coming days. In this chat I can change ${name} or answer questions about it.`;
  if(is(`why is my (?:day|week|agenda|schedule) (?:so |too )?(?:full|busy|packed|empty)|i'm free .+|i have (?:some )?free time.*|what can i do.*(?:now|tonight|today|free).*`))
    return `This chat covers ${name} only. The home screen’s agenda shows what fits your free time today.`;
  if(is(`who are you|what are you|are you (?:an? )?(?:ai|robot|bot|human|real)`))return `I’m the on-device assistant for ${name}. I can change its settings, log it, plan it, and answer questions about it. Nothing leaves this device.`;
  if(is('tell me a joke|sing (?:me )?a song|i love you|how are you(?: doing)?(?: today)?|(?:you\'re|you are) (?:great|awesome|stupid|useless|the best|bad)|(?:wow|cool|awesome|lol|haha+)'))return `I can only help with ${name}. Try “3 times a week”, “only in the morning”, or “when did I last do this?”`;
  return '';
}

// Greetings and thanks that ask for nothing.
function assistantEverydayTalk(t, raw, ctx){
  const text = assistantNormText(raw).replace(/[\s.!?]+$/, '').trim();
  const staged = ctx.session.changes.length || (ctx.session.itemActions || []).some(row => row.ready);
  if(/^(?:thanks|thank you|thx|ty|thank you (?:so|very) much|thanks a lot|perfect(?:,? thanks)?|great(?:,? thanks)?|nice|looks good|sounds good|good|ok(?:ay)?|k|cool|(?:ok(?:ay)?|oh),? (?:cool|great|good|nice|thanks|perfect)|(?:cool|nice|awesome|great),? (?:thanks|thank you)|awesome|excellent|love it|that's (?:better|great|perfect|good)|got it thanks|alright|yes|yep|yeah|sure|correct|right|exactly|save|save it|confirm|go ahead|do it|apply)$/.test(text)){
    if(ctx.session.unresolved.some(row => !row.notice && (row.choices || []).some(choice => /^(?:yes|no)\b/i.test(choice.label || ''))))return null;
    if(/^(?:good|save|save it|do it|got it|ok(?:ay)?|yes|yep|yeah|sure|confirm|go ahead|apply|correct|right|exactly|k)$/.test(text) && !staged && /^(?:do it|got it)$/.test(text))return null;
    return staged ? 'Use the button below the review to save. Nothing is saved until you do.' : /^than|^thx|^ty|thanks/.test(text) ? 'You’re welcome.' : 'Nothing is waiting to be saved. Tell me what to change.';
  }
  if(/^(?:no|nope|nah|nothing|no thanks|no thank you|that's all|that's it|all good|i'm good)$/.test(text)){
    if(ctx.session.unresolved.some(row => !row.notice && (row.choices || []).some(choice => /^no\b/i.test(choice.label || ''))))return null;
    return staged ? 'Your draft is still here. Save it, or say “never mind” to take back the last change.' : 'OK. Nothing was changed.';
  }
  if(/^(?:hi|hey|hello|hello there|hi there|hey there|yo|good (?:morning|afternoon|evening|night)|howdy|sup|what's up|salam|assalamu alaikum)$/.test(text))
    return `Hi. Tell me what to change about ${ctx.session.source?.name || 'this item'}, or ask about it. For example “3 times a week” or “when did I last do this?”`;
  return null;
}

// ── replies to the last request ────────────────────────────────────────────
function assistantEverydayFollowup(t, raw, ctx, flags){
  const {record, kind, prior, action, session} = ctx;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const asked = field => session.unresolved.some(row => !row.notice && row.field === field);
  const set = assistantEverydaySet;
  let m;
  if(asked('name') && t && !/^(?:never mind|cancel|forget it|no|nothing)$/.test(t) && raw.trim().length <= 60)return set('name', raw.trim().replace(/[.!]+$/, '').replace(/^["“']|["”']$/g, ''));
  for(const field of ['planByDate','dueDate','snoozedUntil']){
    if(!asked(field))continue;
    const ts = field === 'snoozedUntil' ? assistantEverydaySnooze(t, ctx) ?? assistantEverydayDateOrDay(t.replace(/^(?:on|by|until|till) /, ''), ctx) : assistantEverydayDateOrDay(t.replace(/^(?:on|by|for) /, ''), ctx);
    if(ts != null)return set(field, ts);
  }
  if(asked('emoji')){const emoji = assistantEverydayEmoji(t); if(emoji)return set('emoji', emoji);}
  if(asked('topics') && /^[\p{L}\p{N}&' ,-]{2,40}$/u.test(raw.trim()) && !/^(?:never ?mind|cancel|forget it|no|none|nothing|i don't know|not sure)$/.test(t)){
    const topics = ctx.settings.topics || [], name = value => topics.find(topic => assistantNormText(topic) === assistantNormText(value)) || (value === value.toLowerCase() ? value.charAt(0).toUpperCase() + value.slice(1) : value);
    const said = raw.trim().split(/\s*,\s*|\s+and\s+/i).filter(Boolean);
    if(said.length <= 4 && said.every(value => value.split(' ').length <= 3))return set('topics', [...new Set((record.topics || []).concat(said.map(name)))]);
  }
  if(action && kind !== 'event'){
    const last = action.pendingComplete, plan = action.pendingPlan;
    if(action.kind === 'log' && last){
      const when = is(`(?:(?:no|for|on|it was|that was|not today|but|make it|i meant),? )*(yesterday|today|last night|(?:last )?${ASSISTANT_EVERYDAY_DAY}|(?:\\d{1,2}|two|three|four|five) days? ago|the day before yesterday)`);
      if(when)return {action:{kind:'log', source:`log it for ${when[1]}${last.minutes ? ` for ${last.minutes} minutes` : ''}`}};
      const length = is(`(?:(?:for|it was|about|make it|that was) )*(${ASSISTANT_EVERYDAY_DUR})`);
      if(length)return {action:{kind:'log', source:`log it${last.at && dateKey(last.at) !== dateKey(ctx.now) ? ` for ${dateKey(last.at)}` : ''} for ${assistantEverydayMinutes(length[1])} minutes`}};
    }
    if(action.kind === 'plan' && plan){
      const rows = found => found && found.tokens.length && found.tokens.every(token => ['at','around','window','date','day','place'].includes(token.t)) ? found.tokens : null;
      const tokens = rows(assistantEverydayTokens(t, ctx));
      if(tokens && (flags.correction || flags.also || !/\b(?:only|always|every)\b/.test(t))){
        const at = tokens.find(token => token.at != null)?.at ?? (tokens.find(token => token.t === 'window')?.window.start.minutes ?? plan.timeMin ?? null);
        const day = tokens.find(token => token.t === 'date')?.ts ?? (tokens.find(token => token.t === 'day') ? assistantUpcomingWeekday(tokens.find(token => token.t === 'day').day, ctx.now, true) : new Date(`${plan.key}T12:00:00`).getTime());
        const place = tokens.find(token => token.t === 'place')?.ids[0] ?? null;
        return {actions:[assistantEverydayPlanAction({ts:assistantDayBase(day), at, place}, ctx)]};
      }
    }
  }
  if(prior.has('snoozedUntil')){
    const ts = assistantEverydaySnooze(/^(?:until|till|for) /.test(t) ? t : `until ${t}`, ctx) ?? assistantEverydaySnooze(`for ${t}`, ctx);
    if(ts != null && ts > ctx.now)return set('snoozedUntil', ts);
  }
  const number = is(`(?:(?:make (?:it|that)|set it to|change (?:it|that) to|to|just|about|more like|like|only) )*(\\d{1,3}|${ASSISTANT_EVERYDAY_HOUR}|twenty|thirty|forty|fifteen)(?: instead)?`);
  if(number){
    const value = assistantEverydayNumber(number[1]);
    if(prior.has('priority') && value <= 5)return set('priority', value);
    if(prior.has('timesPerPeriod') && value >= 1 && value <= 30){
      const parts = rhythmParts(record.target);
      return {edits:[{field:'timesPerPeriod', value}, {field:'periodDays', value:[1,7,14,30].find(days => days === (session.changes.find(row => row.field === 'periodDays')?.value ?? parts.days)) || 7}]};
    }
    for(const field of ['durationMinutes','exceptionDuration','minChunkMinutes','minGapMinutes','timerAutoStopMinutes','autoMarkMinutes'])
      if(prior.has(field) && value >= 5 && value <= 720)return set(field, value);
    if(prior.has('delayAllowanceDays') || prior.has('earlyWindowDays'))return value <= 60 ? set(prior.has('delayAllowanceDays') ? 'delayAllowanceDays' : 'earlyWindowDays', value) : null;
    const at = value >= 1 && value <= 12 ? assistantEverydayClock(String(value), null) : null;
    if(at != null && /\b(?:to|at)\b|^\d+$/.test(t) && !prior.size){
      if(kind === 'task' && record.eventTime != null)return set('dueTime', at);
      if(kind === 'event' && record.appointment)return set('appointmentStartMinute', at);
    }
    if(at != null && prior.has('allowedWindow') && kind !== 'event')return set('allowedWindow', assistantEverydayOpen(at, Math.min(1440, at + 60)));
    if(at != null && prior.has('dueTime') && record.dueDate != null)return set('dueTime', at);
    if(at != null && prior.has('appointmentStartMinute'))return set('appointmentStartMinute', at);
  }
  if((m = is(`(?:(?:make it|no|actually|just|about|more like) )*(${ASSISTANT_EVERYDAY_DUR})`))){
    const minutes = assistantEverydayMinutes(m[1]);
    for(const field of ['minChunkMinutes','minGapMinutes','timerAutoStopMinutes','autoMarkMinutes','exceptionDuration'])if(prior.has(field) && !prior.has('durationMinutes') && minutes)return set(field, minutes);
  }
  if(prior.has('priority') && (m = is('(?:make it )?(highest|high|medium|normal|low|lowest|urgent)')))return set('priority', {highest:0, urgent:0, high:1, medium:2, normal:2, low:4, lowest:5}[m[1]]);
  // A slash date with no other words, on a task.
  if(kind === 'task' && (m = is('(?:due |on |by )*(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?'))){
    const ts = assistantEverydayDate(t.replace(/^(?:due |on |by )+/, ''), ctx);
    if(ts != null)return set('dueDate', ts);
  }
  if((m = is(`(?:change|move|set|make|reschedule|switch)(?: (?:it|this|that|the time|the start|start|the start time))? ?(?:to|at) (\\d{1,2})|(?:it's |it is |its )?(?:now )?at (\\d{1,2})(?: now)?|(?:it's |it is )?now at (\\d{1,2})`))){
    const at = assistantEverydayClock(m[1] || m[2] || m[3], null);
    if(at != null && kind === 'task' && record.eventTime != null)return set('dueTime', at);
    if(at != null && kind === 'event' && record.appointment)return set('appointmentStartMinute', at);
  }
  return null;
}

// ── one clause, then the whole message ─────────────────────────────────────
function assistantEverydayClause(raw, ctx, inherit){
  const out = assistantEverydayClauseRead(raw, ctx, inherit);
  // "Let's do tomorrow instead", "don't mark it done automatically anymore"
  const tail = /(\S)\s+(?:instead|any ?more|any longer)[.!\s]*$/i;
  const short = out || !tail.test(raw) || /^not\b/i.test(raw) ? out : assistantEverydayClauseRead(raw.replace(tail, '$1'), ctx, inherit);
  if(short)return short;
  const again = assistantEverydayRephrase(raw, ctx);
  if(!again)return null;
  const read = assistantEverydayClauseRead(again.text, ctx, inherit);
  return read && again.note ? {...read, note:read.note || again.note} : read;
}

// Looser everyday wordings, said again the plain way the readers above know.
// Only tried when the words as typed were not understood. A rewrite never adds
// a value: every number, day and place comes from the message itself.
function assistantEverydayRephrase(raw, ctx){
  const {kind, record} = ctx, D = ASSISTANT_EVERYDAY_DATE, W = ASSISTANT_EVERYDAY_DAY, C = ASSISTANT_EVERYDAY_CLOCK, DUR = ASSISTANT_EVERYDAY_DUR, IT = ASSISTANT_EVERYDAY_IT;
  const N = ASSISTANT_EVERYDAY_NUMBER, start = assistantEverydayClean(raw).text, aliases = assistantEverydayAliases(ctx).map(assistantEverydayEscape).join('|') || 'it';
  const own = `(?:${IT}|(?:the |my |our )?(?:${aliases})s?|(?:the |my |our |each |every )?(?:workouts?|sessions?|meetings?|appointments?|classe?s?|practice|calls?))`;
  let t = start, note = '';
  const to = (source, value) => {t = t.replace(new RegExp(`^(?:${source})$`, 'u'), value);};
  // Lead-ins and sign-offs that carry no setting of their own.
  t = t.replace(/^(?:make sure(?: that)?|be sure(?: that)?|see to it that|remember that|note that|fyi|btw|just so you know|it(?:'s| is) (?:better|best|easier|nicer) (?:if|when)|it would be (?:better|best|nice|great) (?:if|to)|i(?:'d| would) appreciate it if|the plan is(?: to)?|plan is to|i(?:'ve| have) decided(?: to| that)?|i(?:'m| am) thinking(?: of)?|how about|what about|let me(?! know)|allow me to|help me(?: to)?|i(?:'m| am) able to|i(?:'m| am) supposed to|i usually like to|i(?:'d| would) rather it (?:be|was|were)),? /, '');
  t = t.replace(/,? (?:no exceptions|no excuses|no matter what|without fail|if at all possible|if i can help it)$/, '').replace(/^(?:somewhere|sometime|anywhere|some ?time|any ?time) (?=(?:between|from) )/, '').replace(/^(?:some ?time|any ?time) (?=(?:this|next) (?:weekend|week|month)\b)/, '');
  t = t.replace(/(?<!\b(?:is|are|be))(?<!'s) (?:for now|for me|from here on(?: out)?|if (?:possible|that works)|thank(?:s| you)|as (?:usual|always)|you know|i guess|i think|haha|lol|(?:so|okay|ok|alright)|if (?:that|it)'s (?:ok|okay|fine|possible))$/, '');
  t = t.replace(/^(?:(?:i'm|i am|we're) )?(?:aiming|shooting|going|hoping|trying) for /, '').replace(/^(?:(?:my|the|our) )?(?:goal|target|aim) (?:is|would be|should be|=|:)(?: to (?:do|have|get)(?: (?:it|this))?)? ?/, '').replace(/^aim (?:for|to do) /, '').replace(/^(?:i(?:'d| would) be )?happy with /, '');

  t = t.replace(/ (?:from now on|going forward|from here on|from this point on)$/, '');
  to(`(?:(?:the|my) )?most important(?: (?:thing|one|priority|habit|task|item)(?: (?:today|to me|of all|on my list|right now))?)?`, 'top priority');
  to(`(?:make |set |treat )?${IT}(?: is| as| be)? (?:the |my )?(?:most important|number one|#1|no\\.? ?1|top)(?: (?:thing|one|priority|habit|task|item))?`, 'top priority');
  to(`(?:never|don't ever)(?: let me)? (?:skip|miss)(?: ${IT})?`, 'top priority');
  if(kind !== 'event'){
    to(`(?:i )?(?:need|want|am taking|'m taking|taking|take|could use|deserve)(?: to take)? (?:a |some )?(?:break|rest|pause|breather|time off)(?: (?:from|of) ${IT})? (until|til|till|for) (.+)`, 'snooze it $1 $2');
    to(`(?:if|when|whenever) (.+?),? (?:then )?(?:don't|do not|never|skip|hide|no|avoid)(?: (?:show|do|doing|have|schedule|plan|suggest))?(?: ${IT})?`, 'not when $1');
    to(`(?:i )?(?:prefer|like|love)(?: doing ${IT}| going)?(?: at)? (sunrise|sunset|dawn|dusk)`, 'preferably at $1');
    to(`(?:turn|start|switch|run|kick off)(?: on)?(?: the| a| my)? (?:timer|stopwatch)(?: on)? (?:when|once|whenever|as soon as) i (?:tap|press|click|touch|hit)(?: on)?(?: ${IT})?`, 'start a timer when i tap it');
    to(`(?:the |my |our )?[\\w']+(?:'s| is| will be) (?:closed|shut|unavailable|under (?:construction|renovation|repair)|out of order|broken) (this (?:week|month)|today|tomorrow)`, 'snooze it $1');
    to(`(?:i )?(?:can|could) (?:go|do ${IT}|make it) (?:on )?any ?(?:day|time) (?:but|except|besides|other than)(?: on)? (.+)`, 'any day except $1');
    to(`(?:move|push|shift|switch|reschedule|bump) (?:today's|tonight's|this morning's|this evening's)(?: [\\w']+){0,2} to (.+)`, 'move it to $1');
    to(`(?:i )?(?:don't|do not) (?:want|need)(?: a| any)? time limit(?: on ${IT})?`, record.timerAutoStopMinutes ? 'no timer limit' : 'no time limit');
    to(`only (?:when|while) (?:the )?[\\w']+(?: is| are|'s| 's) open(?: from|,)? (\\d{1,2}(?::\\d\\d)?) ?(?:-|to|until|till) ?(\\d{1,2}(?::\\d\\d)?)`, 'from $1am to $2pm');
    to(`(?:[\\w']+ ){1,3}(?:is|are|will be)(?: now)?(?: on)?(?: now)? ((?:sun|mon|tues|wednes|thurs|fri|satur)days(?:(?:,| and|, and) (?:sun|mon|tues|wednes|thurs|fri|satur)days)*)(?: now)?`, 'only on $1');
    t = t.replace(/\bbetween (?:workouts?|runs?|walks?|times|each(?: one| time)?|doses)$/, 'between sessions');
  }else{
    to(`(?:only|just) (${DUR}) (this|next) (week|time|one|meeting)`, 'make it $1 $2 $3');
    to(`(?:${IT} )?(?:start|starts|starting|begin|begins)(?: ${IT})? (${DUR}|an? (?:bit|little)) (later|earlier)`, 'start it $1 $2');
  }
  if(kind === 'task')to(`(.*\\b(?:by|before) (?:${D}|${W})) (?:night|evening|morning|afternoon)`, '$1');

  // How often. A range uses its lower end and says so.
  const range = t.match(/^(.*?)\b(\d{1,2}|two|three|four|five|six) ?(?:-|–|\/|to|or) ?(\d{1,2}|two|three|four|five|six|seven) (times|x|days) (a|per|each|every) (day|week|month)(.*)$/);
  if(kind === 'habit' && range){
    const low = assistantEverydayNumber(range[2]), high = assistantEverydayNumber(range[3]), use = record.type === 'reduce' ? high : low;
    if(low && high && low < high){t = `${range[1]}${use} times ${range[5]} ${range[6]}${range[7]}`; note = `You gave a range, so I used ${use}. Say “${use === low ? high : low} times a ${range[6]}” to change it.`;}
  }
  if(kind === 'habit' && /\b(?:a )?few (?:times|days) (?:a|per|each|every) (?:day|week|month)\b/.test(t)){t = t.replace(/\b(?:a )?few (?:times|days) (?=(?:a|per|each|every) )/, '3 times '); note = 'I read “a few” as 3. Say another number to change it.';}
  if(kind === 'habit')t = t.replace(/\b(?:a )?couple (?:of )?(?:times|days) (?=(?:a|per|each|every) (?:day|week|month))/, '2 times ');
  if(kind === 'habit')to(`(${N}(?: days?| times?)? (?:per|a|each) (?:day|week|month)) (?:would be|is|'s|sounds) (?:enough|plenty|fine|good|right|perfect|ok(?:ay)?)`, '$1');
  if(kind === 'habit')to(`(${N}) (?:would be|is) (?:enough|plenty|fine|good) (?:per|a|each) (day|week|month)`, '$1 times a $2');

  t = t.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](one|two|three|four|five|six|seven|eight|nine))? (?=(?:degrees?|percent)\b)/g, (_, tens, ones) => `${{twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90}[tens] + (ones ? assistantEverydayNumber(ones) : 0)} `);
  if(kind !== 'event'){
    to(`(?:skip|don't do|do not do|no) ${own} unless (.+)`, 'only if $1');
    to(`(?:restrict|limit) ${own} to (.+)`, (all, rest) => rest.split(/,? (?:and|or) |, /).every(part => assistantEverydayPlace(part, ctx)) ? `only at ${rest}` : all);
  }
  if(kind === 'event'){
    to(`(?:${own}|it)(?:'s| is) not (happening|on) (.+)`, "it isn't happening $2");
    to(`(?:push|bump|slide|shift) ${own} (?:back |up |forward )?to (\\d{1,2}(?::\\d{2})?(?: ?(?:am|pm))?|noon)`, 'move it to $1');
    to(`(?:have|make|let|set) ${own} (?:to )?(?:recur|repeat|happen|occur|be held|be|meet|run) (?:on |every )?(.+)`, 'repeat on $1');
    to(`(?:have |make |let |set )?(?:the |my )?second (?:reminder|alert|notification) (?:to )?(?:notify me|be a notification|on)(?:,? and |, )(?:make it |have it |let it )?(?:fire|come|ring|go off|be)? ?(.+)`, 'second reminder $1');
    to(`(?:have |make |let |set )?(?:the |my )?second (?:reminder|alert|notification) (?:to )?(?:fire|come|ring|go off|be)? ?(${DUR}(?: before)?)(?: (?:it|the) .*?starts?| the start)?(?:,? and |, )notify me(?: that)?(?: second)?(?: time)?(?: too| as well)?`, 'second reminder $1');
  }
  to(`(?:give|send) me an? (${DUR}) (warning|notice|heads[- ]up|reminder|alert)(?: before (?:it|the \\w+|this)(?: starts?| begins?)?)?`, 'remind me $1 before');
  to(`(?:i |we )?(?:can )?(?:only |just )(?:can )?(?:manage|fit|squeeze|handle|get to|make|have time for|find time for)(?: ${IT})?(?: in)? (?:on |in |during )?(.+)`, (all, rest) => /\b(?:day|days|weekends?|weekdays?|mornings?|evenings?|afternoons?|nights?|am|pm|noon)\b|days?$/.test(rest) ? `only ${rest}` : all);
  to(`(?:not too (?:early|late)|not (?:early|late)),? (?:so |like |maybe |say )?((?:after|before|by|around|past) .+)`, '$1');
  to(`(?:some ?time|any ?time) ((?:after|before) .+)`, '$1');
  to(`(?:change|set|move|switch|make) (?:the |its |my )?(?:start )?time (?:to |at |be )*(\\d{1,2}(?::\\d{2})?) (?:in the|at) (morning|night|evening|afternoon)`, (_, at, part) => `change the time to ${at}${part === 'morning' ? 'am' : 'pm'}`);
  if(kind !== 'event' && record.type !== 'zero'){
    to(`(?:split|break|divide|do)(?: ${own})? (?:up )?(?:into|in|as) (two|three|four|2|3|4) (${DUR})(?: long)? (?:${aliases}|\\w+)s?`, 'split it into $1 $2 sessions');
    to(`(?:(?:stop|end|cap) (?:the |my )?timer|timer (?:stops?|ends?))(?: at| after) (\\d{1,3})`, 'stop the timer after $1 minutes');
    to(`(?:make|turn) ${own} (?:into |just |be )?(?:just )?a one[- ](?:time|off)(?: (?:thing|task|deal|item))?|${own} (?:is|should be|'s) (?:just |only )?(?:a )?one[- ](?:time|off)(?: (?:thing|task|deal|item))?`, 'make it a task');
    to(`i (?:want|'d like|would like|need) to (?:see|know)(?: here)? (?:if|whether|when) it(?:'ll| will|'s going to| is going to|'s gonna) (?:be )?(?:rain|raining|snow|snowing|nice|cold|hot|windy|sunny)(?: out(?:side)?)?`, 'show the weather');
    to(`(?:see|know)(?: here)? (?:if|whether|when) it(?:'ll| will|'s going to| is going to|'s gonna) (?:be )?(?:rain|raining|snow|snowing|nice|cold|hot|windy|sunny)(?: out(?:side)?)?`, 'show the weather');
  }
  // How long.
  to(`(?:${own}|which|that) ?(?:should|will|would|can|might|usually|normally|really|typically|probably|now|always|generally| )* ?(?:only |just )?(?:takes?|lasts?|runs?|be|is|are|'s|goes for)(?: me| us)? (?:only |just |about |around |like |roughly |maybe )*(${DUR})(?: (?:long|now|total|each|max|tops|at most|or so))*`, 'make it $1');
  to(`(?:${own} ?)?(?:won't|doesn't|shouldn't|can't|don't|not going to) (?:take|last|be|run|go)(?: me| us)? (?:more|longer) than (${DUR})(?: long)?`, 'make it $1');
  to(`(?:${own} ?)?(?:should |will |usually |only |just |it )*(?:takes?|lasts?)(?: me| us)? (?:only |just |about |around |like )*(\\d{1,3})(?: (?:now|tops|max|at most))?`, (all, n) => Number(n) >= 5 ? `make it ${n} minutes` : all);
  if(kind !== 'habit' || record.type !== 'reduce')to(`(?:(?:keep|cap|limit|hold) ${own}|i want to keep ${own}) (?:under|below|at|to|within|down to|at or under|no more than) (${DUR})`, 'make it $1');
  to(`(?:about |around )?(${DUR}) (?:tops|max|maximum|at most|is all i need|will do|would do|should do it|should be enough|sounds (?:good|right))`, 'make it $1');

  if(record.type !== 'reduce')to(`(?:cut|bring|take|reduce|drop|bump|get|knock)(?: ${IT})?(?: (?:down|up|back))? to (\\d{1,3})`, (all, n) => Number(n) >= 5 ? `make it ${n} minutes` : all);
  to(`(?:bump|bring|take|push|get|raise|stretch|extend|cut)(?: ${IT})?(?: (?:down|up|back|out))? to (${DUR})`, 'make it $1');
  to(`(?:all )?(done|finished|did it|completed it),? (?:and )?(?:it |i )?(?:spent|took(?: me)?|in|for) (?:about |around )?(${DUR})(?: on ${IT})?`, 'did it for $2');
  to(`(?:i )?(?:just )?(?:got|came|am|i'm) back(?: (?:from|home from) ${IT})?`, 'did it');
  const clocked = t.match(new RegExp(`^((?:i |we )?(?:${ASSISTANT_EVERYDAY_DONE})\\b.*?) (?:at|around) (?:about |around )?${C}( (?:today|yesterday|this morning|last night))?$`));
  if(clocked && kind !== 'event'){t = clocked[1] + (clocked[clocked.length - 1] || ''); note = 'A log keeps the day, not the exact time, so I left the time out.';}
  to(`mark (today|yesterday|last night|${W})(?: off)?(?: as)? (?:done|complete|completed|finished)`, 'log it for $1');

  to(`(?:give|allow|budget|allot|reserve|set aside|allocate|leave)(?: ${IT}| for ${IT})? (?:about |around )?(${DUR})(?: for ${IT}| each time| (?:every|each) (?:time|session))?`, 'make it $1');
  to(`(.+?),? (?:and )?not (?:${C}|${DUR}|${D}|${W})`, '$1');

  to(`(?:let me |i want to |i'd like to |i can |i need to )?(?:(?:do|finish|get)(?: ${IT})?(?: done)? )?(?:in|over|across) (?:several|a few|multiple|a couple of|two|three|smaller|short|separate|different)(?: (?:short|small|smaller|separate|different))? (?:sittings|goes|sessions|chunks|parts|pieces|bursts)`, 'split it into sessions');
  to(`(?:the |my |its )?(?:assigned |main |usual |new )?(?:location|place|venue|spot|address) (?:should|must|needs to|has to|will|is supposed to) (?:now )?be(?: (?:at|the))? (.+)`, (all, name) => assistantEverydayPlace(name, ctx) ? `at ${name}` : all);
  to(`(?:make|set|change)(?: the| its)? (?:importance|priority)(?: level)? (?:to|as|be) (.+)`, '$1 priority');
  to(`(?:the |my )?(?:minimum |shortest |min )?(?:pause|break|gap|rest|wait)(?: time)? between (?:sessions|chunks|parts|sittings)(?: is| should be| must be|:)? (?:at least )?(${DUR})`, 'at least $1 between sessions');
  to(`(?:capture|enter|record|track|log|collect|ask (?:me )?for|save|type in)(?: in)? (?:a |the |some )?(?:numeric |numerical |measured )?(?:number|reading|result|value|measurement|amount|score)s? (?:with (?:every|each) (?:check-?in|completion|log|time)|(?:when|whenever|each time|every time) (?:i|you) (?:check|tick|mark|finish|complete|log)(?: ${IT})?(?: off| done)?)`, 'track a number');
  to('add (?:a |the )?(?:website |web )?(?:shortcut|link|url|button)(?: for| to|:)? (https?:\\S+)', '$1');
  if(kind !== 'event'){
    const near = t.match(/^(?:make|put|set|have|use) (?:the )?(.+?) (?:as |be )?(?:the |my )?(previous|preceding|prior|next|following) (?:item|one|thing|step|habit|task)(.*)$/);
    if(near && assistantEverydayOtherItem(near[1], ctx))
      t = `${/no gap|directly|immediately|back to back/.test(near[3]) ? 'right ' : ''}${/^(?:next|following)/.test(near[2]) ? 'before' : 'after'} ${near[1]}`;
  }

  if(kind === 'habit')to(`(?:aim for |go for |shoot for |try for |i want |let's do )?(?:about |at least )?(${N}) (?:sessions?|workouts?|rounds?|visits?|days?) (?:a|per|every|each) (week|month)`, '$1 times a $2');
  const picture = raw.match(/^(?:please |use |make |set |put |add |have |i want )*(?:the |a |an )?(\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]*) (?:as|for|be|to be) (?:the |its |my |a |this )?(?:\w+ )?(?:picture|pic|icon|symbol|image|emoji|sticker)[.!]*$/iu);
  if(picture)t = `use ${picture[1]}`;

  // Priority.
  t = t.replace(/^((?:it's |it is |this is )?(?:not|isn't) (?:\w+ )?(?:urgent|important|critical|a priority)) at all$/, '$1');
  to(`(?:make |treat )?${IT}(?: is| as)? (?:less of a|not such a|not as (?:much|big) (?:of )?a) (?:priority|big deal)`, 'make it less important');
  to(`(?:make |treat )?${IT}(?: is| as)? (?:more of a|a bigger|a higher) priority`, 'make it more important');
  to(`${IT} (?:comes|goes|should come|should go) first|${IT} (?:is|has to be) (?:my |the )?(?:number one|no\\.? ?1|top thing)`, 'top priority');

  // Due dates.
  if(kind === 'task'){
    to(`(?:extend|move|push|change|set|shift|bump|make)(?: (?:the|my|its))? (?:deadline|due date)(?: (?:back|out|up|forward))? (?:to|until|till|for|be) (.+)`, 'due $1');
    to(`(?:pay|submit|send|finish|return|renew|file|mail|turn in|hand in|book|call|buy)(?: ${IT})? (on|by|before) (.+)`, 'due $1 $2');
    to(`(?:i'll |i will |gonna |going to )?(?:pay|submit|send|finish|return|renew|file|mail|do|get|buy|book|call)(?: ${IT}| (?:them|her|him))? ((?:${D}|${W})\\b.*)`, 'do it $1');
    to(`(?:make ${IT} |have ${IT} )?(?:recur|recurring|repeat|repeating)(?: ${IT})? ((?:on|every|each|the) .+)`, '$1');
    to(`(?:i|we) (?:only )?(?:have|got|get) (?:until|till|til) (.+?)(?: to (?:do|finish|get|pay|send|submit)\\b.*)?`, 'due by $1');
    to(`(?:they|she|he|we) (?:need|needs|want|wants) ${IT} (?:by|before) (.+)`, 'due by $1');
    to(`(?:don't|do not|never) let (?:me|${IT}|this) (?:go|slip|run|get) (?:past|beyond|over|after)(?: the)? (?:due date|deadline)`, 'hard deadline');
    to(`${own} (?:got |was |is |has been |has )?(?:pushed|moved|bumped|rescheduled|changed|switched)(?: back| up)? to (.+)`, 'move it to $1');
  }
  t = t.replace(new RegExp(`^take (?:the |my |its )(due date|deadline|date|time|location|place|link|links|topic|topics|emoji|icon|color|colour|reminders?|timer limit|weather rules?|weather|priority|pin) (?:off|out|away)(?: (?:of |from )?${IT})?$`), 'remove the $1');
  t = t.replace(/^get rid of /, 'remove ');
  const site = raw.match(/(?:^|\s)((?!www\.)(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|co|app|dev|me|us|uk|ca|info|site|shop|store|page|link|tv|fm|gg|ly)(?:\/[^\s,;]*)?)(?=[\s.,!]|$)/i);
  if(site && !/@|:\/\//.test(raw))return {text:raw.replace(site[1], `https://${site[1]}`), note};

  t = t.replace(new RegExp(`(?:the )?(?:very )?end of (${ASSISTANT_EVERYDAY_MONTH})\\b`), (all, name) => {
    const index = ASSISTANT_MONTH_NAMES[name.replace('.', '')], now = new Date(ctx.now);
    return index == null ? all : dateKey(new Date(now.getFullYear() + (index < now.getMonth() ? 1 : 0), index + 1, 0).getTime());
  }).replace(new RegExp(`(?:the )?(?:very )?(?:start|beginning) of (${ASSISTANT_EVERYDAY_MONTH})\\b`), '$1 1');
  to(`(?:pay|do|finish|send|submit|have|get)(?: ${IT})?(?: done)? by (${C}) (?:on the (?:due date|day)|that day)`, 'by $1');

  // Days and hours.
  to('(?:do it |only |in the )?((?:early |late )?(?:mornings?|afternoons?|evenings?|nights?|lunch ?time)) (?:and|&|and also) (?:in the )?((?:early |late )?(?:mornings?|afternoons?|evenings?|nights?|lunch ?time))', '$1 or $2');
  const meals = {breakfast:['8am', '8:30am'], lunch:['12pm', '1:30pm'], dinner:['6pm', '7pm'], supper:['6pm', '7pm']};
  to('(?:any ?time |sometime )?between (breakfast|lunch) and (lunch|dinner|supper)', (all, a, b) => a === b ? all : `from ${meals[a][1]} to ${meals[b][0]}`);
  to(`(?:any ?time |sometime |only )?after (${C}) (?:but|and) (?:before|not after|no later than) (${C})(.*)`, 'between $1 and $2$3');
  to(`(?:new |the |my |its )?(?:hours|times?|schedule|window)(?: are| is|:)?(?: now)? (?:from )?(${C} ?(?:to|until|till|-|–) ?${C})`, 'from $1');
  to(`(?:swap|switch|change|move|shift)(?: ${IT})? (?:over )?to ((?:${W})(?:(?:,| and|, and) ?(?:${W}))+)`, 'only on $1');
  to(`(?:the |my |our )?[\\w']+(?:'s| is)? (?:only )?(?:open|opens|closes|close|shuts)(?: (?:until|till|til|at|by|from))? (${C})(?: (?:to|until|till|-) (${C}))?`, (all, a, b) => {
    if(b)return `from ${a} to ${b}`;
    const opens = /\bopens\b|open (?:from|at)\b/.test(all), marked = /am|pm|noon|midnight/.test(a), hour = Number(a.match(/\d+/)?.[0]);
    return opens ? `after ${a}${marked ? '' : hour < 12 && hour > 3 ? 'am' : 'pm'}` : `before ${a}${marked ? '' : hour < 12 ? 'pm' : 'am'}`;
  });
  to(`(?:don't|do not|stop|never|quit) (?:suggest|suggesting|show|showing|offer|offering|put|putting|schedule|scheduling|plan|planning)(?: ${IT}| me ${IT})? ((?:on|in|at|during|before|after) .+)`, 'not $1');
  if(kind === 'habit')to('(?:make|turn|have) (?:it|this)(?: into| be)? an? (daily|weekly|monthly|nightly) (?:habit|routine|thing|ritual)(?: (.+))?', (all, often, rest) => `${often}${rest ? ` ${rest}` : ''}`);
  t = t.replace(/\b(?:at|around|near|right at) (?:my )?bed ?time\b/, 'before bed');
  to(`(?:(?:do ${IT}|go|walk|run|read|\\w+) )?(?:more|mostly|mainly|usually|more often)(?: often)? on (.+)`, 'preferably on $1');
  t = t.replace(/\bwith (?:my )?(breakfast|dinner|supper)\b/, (all, meal) => {note = 'I used usual meal hours. Say your own if they differ.'; return meal === 'breakfast' ? 'from 7am to 10am' : 'from 6pm to 8pm';}).replace(/\bwith (?:my )?lunch\b/, 'during lunch');
  to(`(?:raise|lower|up|set|change|increase|reduce|bump|make)(?: (?:the|my|its))? (?:limit|cap|goal|target|frequency|max|maximum)(?: up| down)? (?:to|at|be) ((?:.+ )?(?:daily|weekly|monthly|once|twice|(?:a|per|each|every) (?:day|week|month)).*)`, '$1');
  if(kind === 'event')to(`(${C}) (?:works|is|would be|suits (?:me|us|them))(?: (?:better|best|good|fine|easier))?(?: for (?:me|us|them|\\w+))?`, 'make it at $1');
  to(`(.+?) (?:work|works|suit|suits|are|is|would be)(?: me)? (?:best|better|ideal|nicest|easiest|perfect)(?: for me)?`, 'preferably $1');
  to(`(?:preferably|ideally|rather|i'd rather|i would rather|better|best) not (?:on |in |at )?(.+)`, 'avoid $1');
  to(`no (?:${aliases}|\\w+ing) (?:on|in|at|during) (.+)`, 'not on $1');
  to(`(?:${IT} )?(before|until|by the time|after|once|when) (?:it (?:gets|is|goes)|it's)(?: too)? dark`, (all, when) => /after|once|when/.test(when) ? 'after sunset' : 'before sunset');
  to(`(?:while|when|as long as) (?:it's|it is|there's) (?:still )?(?:light|daylight|light out)(?: out)?`, 'during daylight');
  to(`(?:open|free)(?: ${IT})?(?: up)? (?:to|for|on) (any ?day|any ?time|every ?day|weekends?|weekdays?|all days)`, '$1');
  to(`(?:make|move|do|have|start|push|bring)(?: ${IT})? (?:a (?:bit|little) )?(?:earlier|later),? (?:to |like |say |maybe |around |at |so |make ${IT} )*(${C})`, (all, at) => /am|pm|:|noon|midnight/.test(at) ? `at ${at}` : `move it to ${at}`);
  if(kind === 'habit')to('as (?:often|much) as (?:i can|possible|i want)', 'more often');
  t = t.replace(/^((?:every|any) ?day|daily) (?:but|minus|besides|other than|just not) (?:on )?(?=\w+day)/, '$1 except ');
  to(`(?:keep|leave) (?:my )?(.+?) (?:free|open|clear|empty)(?: for (?:other things|myself|family|rest))?`, 'not on $1');
  to(`(?:i'm|i am|i'll be|we're)(?: only| just)? (?:free|available|off work|around)(?: only)? (.+)`, 'only $1');
  to(`(?:i )?(?:only )?(?:have|get|got) (?:free )?time (?:for ${IT} )?(?:only )?(.+)`, 'only $1');
  t = t.replace(/\bin the am\b/g, 'in the morning').replace(/\bin the pm\b/g, 'in the afternoon');
  if(kind === 'habit')to(`(${C}) (?:${aliases}|workout|walk|run|session|class|practice|start)s?`, (all, at) => /am|pm|:|noon|midnight/.test(at) ? `at ${at}` : all);
  if(kind !== 'event')to(`(sunrise|sunset|dawn|dusk) (?:${aliases}|workout|walk|run|session|practice|swim|ride)s?`, 'at $1');
  if(kind === 'habit')to(`((?:mornings?|afternoons?|evenings?|nights?|weekends?|weekdays?|${W})) (?:${aliases}|workout|walk|run|session|class|practice)s?`, 'in the $1');
  t = t.replace(/^in the (weekend|weekday|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(s?)$/, (all, day, plural) => `on ${day}${plural || 's'}`);
  to(`not (?:too|super|that|very|so) (?:late|far)(?: (?:at night|in the (?:evening|day)))?`, 'not late at night');
  to(`(?:i(?:'d| would))? ?(?:rather|sooner|like to|love to|prefer to|prefer) (?:go|do ${IT}|work out|walk|run|train|have ${IT}|start|be done)(?: with ${IT})? (.+)`, 'preferably $1');
  if(kind === 'habit')to(`(${W}) (mornings?|afternoons?|evenings?|nights?)(.*)`, (all, day, part, rest) => `on ${day.replace(/s$/, '')}s in the ${part.replace(/s$/, '')}${rest}`);
  t = t.replace(/\bm\/w\/f\b/g, 'monday, wednesday and friday').replace(/\bt\/(?:th|r)\b/g, 'tuesday and thursday').replace(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\/(?=(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b)/g, '$1 and ');

  // Weather.
  const sky = "(?:the )?(cold|heat|rain|snow|wind|humidity|sun|cold weather|hot weather|rainy weather|windy weather|being cold|being hot|being wet)", feel = {cold:"it's cold", heat:"it's hot", rain:"it's raining", snow:"it's snowing", wind:"it's windy", sun:"it's sunny"};
  const bad = word => {const key = word.replace(/^being wet$/, 'rain').replace(/^being /, '').replace(/ weather$/, '').replace(/^rainy$/, 'rain').replace(/^windy$/, 'wind').replace(/^hot$/, 'heat'); return feel[key] ? `not when ${feel[key]}` : null;};
  if(kind !== 'event'){
    to(`(?:i )?(?:don't|do not|can't|really don't) (?:like|love|enjoy|stand|handle|do well in|do|want) (?:doing ${IT} in |going out in |being in )?${sky}`, (all, word) => bad(word) || all);
    to(`(?:i )?hate(?: doing ${IT} in| going out in| being in)? ${sky}`, (all, word) => bad(word) || all);
    to(`(?:${IT} )?(?:has|needs|have|need|must|should|got) (?:to )?be (dry|warm|sunny|nice|clear|cool|calm|mild)(?: (?:out|outside|weather|enough))?`, "only when it's $1");
    to(`(?:it's |it is )?too (hot|warm|cold|cool|chilly) (over|above|under|below|past) (\\d{1,3})(?: degrees)?`, (all, feels, side, n) => `not when it's ${/over|above|past/.test(side) ? 'above' : 'below'} ${n}`);
    to(`(?:cancel|skip|don't do|drop|hide|no need to do|not) (?:${IT} )?(?:if|when|whenever) (?:it )?(snows|rains|pours|drizzles)`, (all, word) => `not when it's ${/^snow/.test(word) ? 'snowing' : 'raining'}`);
    to(`(?:cancel|skip|don't do|drop|hide)(?: ${IT})? (?:if|when|whenever) (.+)`, 'not when $1');
    t = t.replace(/\b(?:it|its|it's) over (\d{2,3})\b/, "it's above $1").replace(/\b(?:it|its|it's) under (\d{1,3})\b/, "it's below $1");
  }

  // Order.
  if(kind !== 'event'){
    to(`(?:it's|it is|this is|${IT} (?:happens|goes|gets done)) (before|after) (.+)`, '$1 $2');
    const link = t.match(/^(.+?) (?:comes|goes|happens|is|should (?:be|come|go)) (?:right |straight |directly )?(?:after|next|afterwards)(?: (?:it|this|that))?$/);
    if(link && assistantEverydayOtherItem(link[1], ctx))t = `next is ${link[1]}`;
    const first = t.match(/^(.+?) (?:comes|goes|happens|is|should (?:be|come|go)) (?:right |straight |directly )?(?:before (?:it|this|that)|first)$/);
    if(first && assistantEverydayOtherItem(first[1], ctx))t = `after ${first[1]}`;
    to(`(?:don't|do not|stop) (?:link(?:ing)?|connect(?:ing)?|tie|tying|attach(?:ing)?|pair(?:ing)?)(?: ${IT})? (?:to|with) (.+)`, 'unlink it from $1');
  }

  // Topics, breaks and links.
  const thing = t.match(/^(?:it's|it is|this is|that's) (?:a |an |for |part of |about )?(?:my |the |our )?(.+?)(?: (?:thing|stuff|related|topic|category|goals?|routine|habits?|plan|life|side|task|item))?$/);
  if(thing && (ctx.settings.topics || []).some(topic => assistantNormText(topic) === thing[1]))t = `tag it ${thing[1]}`;
  if(kind !== 'event'){
    to(`(?:i|i'll|i will|i'm|we'll|we)(?: am|'m)? ?(?:will |going to |gonna )?(?:start|starting|resume|resuming|pick ${IT} up|get back to ${IT}|begin|beginning|be back(?: at ${IT})?|do ${IT})(?: ${IT})? again (?:on |from |in |after )?(.+)`, (all, when) => new RegExp(`^${ASSISTANT_EVERYDAY_MONTH}$`).test(when) ? `snooze it until ${when}` : `resume on ${when}`);
    to(`(?:start|starting|resume|begin|back)(?: ${IT})? again in (${ASSISTANT_EVERYDAY_MONTH})`, 'snooze it until $1');
    to(`(?:i'm|i am|i'll be|i will be|we're|we'll be) (?:back|home|better|available|free again)(?: (?:on|from|in))? (.+)`, 'snooze until $1');
    to(`(?:i'm|i am|i'll be|i will be|we're|we'll be) (?:on (?:vacation|holiday|leave|a trip)|away|out of town|travell?ing|gone|off) (next week|next month|this week|this month)`, (all, span) => ({'next week':'snooze it for the rest of this week', 'this week':'snooze it this week', 'this month':'snooze it this month'}[span] && !/^next/.test(span) ? {'this week':'snooze it this week', 'this month':'snooze it this month'}[span] : all));
    to(`(?:ask|tell|bug|nag|bother|ping|remind|show) (?:me|it)(?: (?:about )?${IT})? again (in|tomorrow|on|next|later|after)(.*)`, (all, when, rest) => when === 'in' ? `snooze it for${rest}` : when === 'later' ? 'snooze it' : `snooze it until ${when === 'on' || when === 'after' ? '' : when}${rest}`.replace(/  +/g, ' '));
    const more = t.match(new RegExp(`^(?:snooze|hide|pause)(?: ${IT})? (?:for )?(?:another|(${N}) more) (days?|weeks?|hours?|months?)$`)) || t.match(new RegExp(`^(?:give (?:me|it)|i need) (?:another|(${N}) more) (days?|weeks?|months?)(?: off)?$`));
    if(more){
      const n = more[1] ? assistantEverydayNumber(more[1]) : 1, from = record.snoozedUntil > ctx.now ? record.snoozedUntil : 0;
      if(from && n && !/^hour/.test(more[2])){
        const next = /^month/.test(more[2]) ? null : assistantAddCalendarDays(from, n * (/^week/.test(more[2]) ? 7 : 1));
        if(next)t = `snooze it until ${dateKey(next)}`;
      }else if(n)t = `snooze it for ${n} ${more[2]}`;
    }
  }else{
    to(`(?:we|it|they|the (?:group|team|class)|${own})(?:'re| are| is|'s)? ?(?:now )?(?:meets?|meeting|happens?|gets? together|have ${IT}|has ${IT}|do ${IT}) (.+?)(?: now)?`, 'move it to $1');
    to(`(?:there's|there is|we have|we've got) no (?:${own}|\\w+) (.+)`, 'cancel $1');
    to(`(${D}|${W}) (?:is|will be) (?:a )?(?:holiday|bank holiday|day off|off|closed)(?:,? (?:so )?no (?:meeting|class|session|event|${own}))?`, 'cancel $1');
    to(`(?:move|change|push|shift|reschedule|switch|make|have|start)(?: ${IT})? (?:to|at|for|from) (\\d{1,2}(?::\\d\\d)?) (?:on |for )?((?:this |next )?(?:${D}|${W}))`, 'at $1 on $2');
    to(`(?:move|change|push|shift|reschedule|switch) ((?:this |next )?(?:${D}|${W}))(?:'s)?(?: (?:one|meeting|class|session|event))? (?:to|at|for) (\\d{1,2}(?::\\d\\d)?)`, 'at $2 on $1');
    to(`(${D}|${W})(?:,| at the)? (?:at )?(?:the )?same time`, 'move it to $1');
  }
  t = t.replace(/^(?:let me know|tell me|give me a shout|shout) when (?:it(?:'s| is) time(?: to (?:start|go|begin|do (?:it|this)))?|it (?:starts|begins))$/, 'remind me when it starts');
  to('(?:let me know|tell me|remind me|warn me) (?:when|before) (?:i|we) (?:need|have) to (?:leave|go|head out)', 'remind me when it is time to leave');

  const drawn = t.match(/^(?:put|stick|slap|show|have) (?:a |an |the )?([a-z ]{2,20}?) on (?:it|this)$/);
  const shown = drawn && [drawn[1], ...drawn[1].split(' ').reverse()].find(word => assistantEverydayEmoji(word));
  if(shown)t = `use the ${shown} emoji`;
  // Away, closed, on a break.
  if(kind !== 'event'){
    to(`(snooze|hide|pause|mute|skip)(?: ${IT})? ((?:an?|${N}|(?:a )?couple(?: of)?|(?:a )?few|half an) (?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?))`, 'snooze it for $2');
    to(`(?:${IT} )?(?:can|could|has to|will have to) wait (until|till|til|for) (.+)`, 'snooze it $1 $2');
    to(`(?:go|be|run|have ${IT}) (up to|at most) (.+ days?) (late|early)`, '$1 $2 $3');
    to(`(?:i'm |i am )?(?:taking|take|having|have|need|want) (.+?) off(?: (?:from|of) (?:${IT}|the .+))?`, (all, span) => new RegExp(`^(?:an?|${N}|(?:a )?couple(?: of)?|(?:a )?few) (?:days?|weeks?|months?)$`).test(span) ? `snooze it for ${span}` : all);
    to(`(?:the |my |our )?[\\w']+(?:'s| is| will be) (?:closed|shut|unavailable|under (?:construction|renovation|repair)|out of order|broken) (until|till|til|for) (.+)`, 'snooze it $1 $2');
    to(`let (people|others|everyone|anyone|the family|them|my family|the kids|my \\w+) (.+)`, '$1 can $2');
    to(`(?:don't|do not|stop|no longer) (?:depend|depending|wait|waiting|rely|relying|base ${IT}) (?:on|for) (.+)`, 'unlink it from $1');
    to(`(?:don't let me|make sure i don't|help me not) forget(?: (?:${IT}|about ${IT}|to do ${IT}))?`, 'set a reminder');
    const swap = t.match(/^(?:forget|never ?mind|scrap|ditch|lose|no more) (?:about )?(?:the |my )?(.+?)(?:,| and| -)? (any ?where.*|at .+|do .+|use .+|go .+)$/);
    if(swap && assistantEverydayPlace(swap[1], ctx))t = swap[2];
  }else{
    const next = t.match(new RegExp(`^(?:the )?next (?:one|meeting|event|session|class|time)(?: (?:is|will be|starts?|should be|happens))?(?: now)?(?: at)? (${C})$`));
    if(next && record.appointment?.repeat !== 'once')for(let i = 0; i < 200; i += 1){
      const ts = assistantAddCalendarDays(assistantDayBase(ctx.now), i);
      if(appointmentOccursOn(ctx.session.source, dateKey(ts))){t = `move it to ${next[1]} on ${dateKey(ts)}`; break;}
    }
  }
  if(kind !== 'event' && ctx.places.length)to('(?:i (?:switched|changed|moved) \\w+,? )?(?:use|using|try) (?:the |my |our )?(.+?)(?: (?:now|from now on|instead))?', (all, name) => assistantEverydayPlace(name, ctx) ? `at ${name}` : all);
  to(`(?:change|set|make|update|put)(?: the| my| its)? (?:timer|stopwatch)(?: length| target| limit)? (?:to|for|at|be) (${DUR})`, 'stop the timer after $1');
  to(`(?:i'm|i am) (?:off|free|home|not working) (?:on )?(.+?),? (?:so )?(?:i'll |i can |let's )?(?:do|have|schedule|put) ${IT} (?:then|those days|on those days)`, 'only on $1');
  if(kind === 'habit')to(`(?:the |my )?(?:${aliases})(?: on| at)? ((?:${D}|${W}|tomorrow|tonight|today)(?: (?:morning|afternoon|evening|night))?(?: (?:at|around) .+)?)`, 'plan it for $1');
  // Plans that name the item: "I'm going to the gym Thursday at 6".
  if(kind !== 'event'){
    to(`(?:i'm |i am |i'll |i will |we're )?(?:going|go|heading|doing|hitting|do)(?: to| for)? (?:the |a |my )?(?:${aliases})(?: on| at)? ((?:${D}|${W}|tomorrow|tonight|today)\\b.*)`, 'plan it for $1');
    to(`(?:move|push|shift|switch)(?: ${IT})? to (this (?:morning|afternoon|evening)|tonight|later (?:today|tonight)|after(?:noon| lunch| dinner| work)|(?:the )?evening)`, (all, when) => /^later/.test(when) ? all : `plan it for ${/^this|^tonight/.test(when) ? when : `today ${when}`}`);
  }
  if(t === start)t = t.replace(/ (?:for|on|with|to|from) (?:this|it)(?: one)?$/, '');
  t = t.replace(/\s+/g, ' ').trim();
  return t && t !== start ? {text:t, note} : null;
}
// Wordings that the value reader would take too literally.
function assistantEverydayLimits(t, ctx){
  const {record, kind} = ctx, IT = ASSISTANT_EVERYDAY_IT;
  if(kind === 'event')return null;
  const only = record.allowedWeekdays || [];
  const longer = t.match(new RegExp(`^(?:bump|make|extend|raise|shorten|cut|change|increase|lengthen|stretch|do|have)(?: ${IT})?(?: up| down)? (?:to |be |last |for )?(${ASSISTANT_EVERYDAY_DUR}) (?:only )?on (?:the )?(weekends?|weekdays?|(?:(?:sun|mon|tues|wednes|thurs|fri|satur)days?)(?:(?:,| and|, and) (?:sun|mon|tues|wednes|thurs|fri|satur)days?)*)$`));
  if(kind === 'habit' && longer && /^(?:bump|make|extend|raise|shorten|cut|change|increase|lengthen|stretch)/.test(t)){
    const days = assistantEverydayDays(longer[2]) || [];
    if(!only.length || only.some(day => !days.includes(day)))return {answer:`One length applies to every day, so I can’t set a different one for ${longer[2]}. To change all days, say “make it ${longer[1]}”. For a separate length, add a second habit for ${longer[2]}.`};
  }
  const by = kind === 'task' && t.match(new RegExp(`^(.*\\b(?:by|before) (?:${ASSISTANT_EVERYDAY_DATE}|${ASSISTANT_EVERYDAY_DAY})) (?:night|evening|afternoon)$`));
  if(by)return assistantEverydayRead(by[1].replace(/^i need (?:it|this) /, 'due '), ctx, {});
  if(new RegExp(`^(?:make ${IT} |be )?(?:less strict|more flexible|looser|more relaxed|less rigid|easier)$`).test(t))
    return {answer:'Which part should be looser? Try “any day”, “any time”, “up to 2 days late”, or “2 times a week”.'};
  if(new RegExp(`^(?:do ${IT} )?(?:on|along) (?:the|my) (?:way|commute)(?: (?:home|to work|back|there|from work))*$`).test(t))
    return {answer:'There is no “on the way” setting. Give it a place, such as “at the store”, or hours, such as “after work”, and the plan groups nearby stops.'};
  return null;
}

function assistantEverydayClauseRead(raw, ctx, inherit){
  const flags = {...assistantEverydayClean(raw), ...(inherit || {})};
  if(!flags.text)return null;
  ctx.also = flags.also;
  flags.will = /^\s*(?:i'll|i will|i am going to|i'm going to|i'm gonna|we'll)\b/i.test(raw.replace(/[‘’]/g, "'"));
  flags.softAround = /\bideally|prefer|rather\b/.test(flags.text);
  flags.limit = /\b(?:limit|no more than|at most|max(?:imum)?|cut (?:down|back)(?! to\b)|reduce|^up to|(?:limit|cap)(?: \w+)* to|(?:do|have) up to)\b/.test(flags.text);
  ctx.hint = /\b(?:tonight|evenings?|nights?)\b/.test(flags.text) ? 'pm' : /\bmornings?\b/.test(flags.text) ? 'am' : null;
  // "Actually after 7" keeps the half of the day the last answer used.
  if(!ctx.hint && (flags.correction || flags.also)){
    const field = ['allowedWindow','appointmentStartMinute','preferredWindow','dueTime'].find(id => ctx.prior.has(id));
    const at = field === 'allowedWindow' ? ctx.record.allowedTimeStart ?? ctx.record.allowedTimeEnd : field === 'preferredWindow' ? ctx.record.preferredTimeStart : field === 'appointmentStartMinute' ? ctx.record.appointment?.startMinute : ctx.record.eventTime == null ? null : new Date(ctx.record.eventTime).getHours() * 60;
    if(field && at != null)ctx.hint = at >= 720 ? 'pm' : 'am';
  }
  ctx.phrases = null;
  if(/^add\b/.test(flags.text))ctx.added = !flags.also, ctx.also = flags.also = true;
  let t = assistantEverydaySubject(flags.text, ctx).replace(/\b(?:i'll|i will) /, '');
  if(/^i'll walk|^i'll /.test(flags.text))t = assistantEverydaySubject(t, ctx);
  if(ctx.kind === 'event')t = t.replace(/\b(\w*day|week|month|one|meeting|tomorrow)'s\b/g, '$1');
  t = t.replace(/\b(?:the |our )?(?:appointment|meeting|event) (?=(?:is|starts?|ends?|got|has|moved|was)\b)/, 'it ').replace(/^(?:they|he|she|we|\w+) (?:have |has |'ve )?(?:rescheduled|moved|pushed|changed)(?: (?:it|this))? (?=to |back |up )/, 'moved ').replace(/^it (?:got |was |has been |is )?(?:rescheduled|moved|pushed) (?=to )/, 'moved ');
  if(ctx.kind === 'event')t = t.replace(/^(?:\w+|the \w+|my \w+) (?:wants?|asked|needs?|prefers?|would like|said)(?: us| me)?(?: to)? (?:do|meet|start|make it|have it|come)(?: it)?(?: at)? (?=\d)/, 'make it at ').replace(/^(?:make|do) (?:it |this )?(?:at )?(\d{1,2})$/, 'make it at $1');
  // "Monday evenings at 7" is Mondays at 7pm, not two sets of hours.
  t = t.replace(new RegExp(`^(.*?)(?:^|(?<= ))(?:in the )?(morning|afternoon|evening|night)(s?) (at|around) (${ASSISTANT_EVERYDAY_CLOCK})(?=$| (?:for|at|every)\\b)`), (all, lead, part, plural, at, clock) => {
    if(/\b(?:last|the)\s*$/.test(lead))return all;
    lead = lead.replace(/\bthis $/, 'today ');
    const days = /\b(?:every|each)\s*$/.test(lead) ? `${lead}day ` : plural ? lead.replace(new RegExp(`\\b(${ASSISTANT_EVERYDAY_DAY}|weekday|weekend)(?= )`, 'g'), day => /days$|ends$/.test(day) ? day : /day$|end$/.test(day) ? `${day}s` : day) : lead;
    return `${days}${at} ${clock}${/am|pm|noon|midnight|morning|evening|night/.test(clock) ? '' : part === 'morning' ? 'am' : 'pm'}`;
  });
  const stop = assistantEverydayStop(ctx, t);
  if(stop)return stop;
  ctx.said = t;
  const from = /(?:switched|changed) \w+, (.+)$/.exec(t);
  const say = from ? from[1] : t;
  return assistantEverydayFollowup(say, raw, ctx, flags)
    || assistantEverydayLimits(say, ctx)
    || assistantEverydayRules(say, ctx, flags, raw)
    || assistantEverydayActions(say, ctx, flags, raw)
    || assistantEverydayNegation(say, ctx, flags)
    || assistantEverydayByDay(say, ctx, flags)
    || assistantEverydayAlternatives(say, ctx)
    || assistantEverydayRead(say, ctx, flags);
}

// "Don't make it 45 minutes" asks for no change.
function assistantEverydayStop(ctx, t){
  return /^(?:don't|do not) (?:change|touch|do|edit|save) (?:anything|nothing|a thing|it|this)$|^(?:leave|keep) (?:it|this|everything) (?:as is|as it is|alone|the same|the way it is)$|^no changes?(?: needed)?$/.test(t)
    ? {answer:'OK. Nothing was changed.'} : null;
}

function assistantEverydayRead(t, ctx, flags){
  if(/^(?:don't|do not|never|not|no|stop|without|unless|if|when|except)\b/.test(t) && !/^when i (?:get|wake)\b/.test(t) && !/^(?:not before|not after|not until|not later|no later|no earlier|no more than|not more than)\b/.test(t))return null;
  if(/\b(?:last (?:night|month|time)|(?<!the )last week|yesterday|ago|earlier today)\b/.test(t) || / (?:to|from|by|until|till|and|or|between|the|at)$/.test(t))return null;
  if(/\bpenultimate\b|\b(?:second|2nd|third|3rd|next) to last\b/.test(t))return null;
  const found = assistantEverydayTokens(t, ctx);
  if(!found)return null;
  // "Went to the gym this morning" is about the past, not a setting.
  if(found.words.some(word => /^(?:went|did)$/.test(word)) || found.words.includes('done') && !found.words.some(word => /^(?:need|needs|needed|must|should|get|have|be|want|wants)$/.test(word)))return null;
  return assistantEverydayAssemble(found, ctx, flags);
}

function assistantEverydayCanRevise(session){
  const revision = session._guideRevision;
  return Boolean(revision && assistantFocusAlive(session) && !session.saving && session.savedResult === revision.savedResult && session.requests.length === revision.requestCount + 1);
}
// The turn itself is in progress, which the button-driven version refuses.
function assistantEverydayRevise(session){
  const running = session._focusInFlight;
  session._focusInFlight = null;
  assistantGuideRevise(session);
  session._focusInFlight = running;
}

// Read the whole message, or split it into at most four instructions that are
// each fully understood. Returns null when any word is left unexplained.
function assistantEverydayPlan(session, request){
  if(!session || session.operation !== 'edit' || session.bulk || !session.source || request.length > 220)return null;
  if(assistantFocusImported(session.source))return null;
  const ctx = assistantEverydayContext(session);
  // "I'm editing this item." and "Everything else stays the same" change nothing.
  let raw = String(request).trim().replace(/^[-*•]\s+/, '').replace(/\s*[;.,]?\s*\n+\s*(?:[-*•]\s+|\d[.)]\s+)?/g, '; ')
    .replace(/^(?:i'm|i am|im) (?:editing|changing|updating) (?:this|the)(?: (?:item|habit|task|event|one))?[.,:;]\s+(?=\S)/i, '')
    .replace(/(?<=\S)[.,;]?\s+(?:and |but )?(?:(?:keep|leave) (?:everything|all) else(?: (?:the same|as (?:it )?is|alone|unchanged|as it was))?|(?:everything|all) else (?:should |can |must )?(?:stays?|remains?|is)(?: (?:the same|as (?:it )?is|unchanged|as it was))?|(?:don't|do not) (?:change|touch) (?:anything|the rest)(?: else)?)[.!\s]*$/i, '');
  // "For this occurrence only, start at 6": the open date, or the next one.
  if(ctx.kind === 'event' && ctx.record.appointment?.repeat !== 'once' && /\bthis (?:occurrence|instance|date|day)\b/i.test(raw)){
    let key = session.occurrenceDate;
    for(let i = 0; !key && i < 400; i += 1){const ts = assistantAddCalendarDays(assistantDayBase(ctx.now), i); if(appointmentOccursOn(session.source, dateKey(ts)))key = dateKey(ts);}
    const open = "(?:just |only )?(?:for |on )?(?:just |only )?this (?:occurrence|instance|date|day)(?: only| alone)?";
    if(key)raw = raw.replace(/^((?:please )?(?:move|change|push|shift|reschedule|set|start|make)) (?:just |only )?this (?:occurrence|instance|date|day) ((?:to|at|for) .+?)[.!]*$/i, `$1 it $2 on ${key}`).replace(new RegExp(`^${open}[,:]? (?=(?:make|start|set|change|move|use|cancel|skip|have|end|give|do|it|the|color|colour)\\b)(.+?)[.!]*$`, 'i'), `$1 on ${key}`)
      .replace(/^(.*?)\bthis (?:occurrence|instance|date|day)'s (.+?)[.!]*$/i, `$1the $2 on ${key}`)
      .replace(/\b(?:just |only )?(?:for |on )?(?:just |only )?this (?:occurrence|instance|date|day)(?: only| alone)?\b/i, match => /\b(?:for|on|just|only)\b/i.test(match) ? `on ${key}` : key);
  }
  const clean = assistantEverydayClean(raw);
  if(!clean.text)return null;
  session._everydayText = raw;
  if(/^(?:use|keep) (?:that|the same)(?: (?:date|time|one|value|day|setting))?(?: again)?$/.test(clean.text) && session.changes.length)return {answer:'It is still in your draft below.'};
  const talk = assistantEverydayTalk(clean.text, raw, ctx);
  if(talk)return {answer:talk};
  if(/^(?:never ?mind|cancel|cancel that|forget (?:it|that|about it)|undo (?:that|it|this|the last change|the change|my last change)|scratch that|go back|revert(?: that| it)?|take that back|ignore that|don't (?:do that|bother)|undo)$/.test(clean.text)){
    const actions = (session.itemActions || []).length;
    if(assistantEverydayCanRevise(session) && (session.changes.length || session.unresolved.length || actions))return {revise:true};
    if(clean.text !== 'undo' && !/^cancel$/.test(clean.text) || clean.text === 'cancel' && ctx.kind !== 'event')return {answer:session.changes.length ? 'Your draft is still here. Use “discard” to drop it.' : 'Nothing is waiting to be saved, so nothing changed.'};
  }
  // A question typed without its question mark.
  const bare = !clean.question && !clean.polite && /^(?:what|which|who|whose|when|where|why|how)(?:'s|'re| (?:is|are|was|were|do|does|did|can|could|should|will|many|much|long|often|far|time|day|days|come|am|have|has)n?'?t?)\b(?! to\b)|^(?:is|are|am|was|were|does|did|has|should|do|will|isn't|aren't|doesn't|didn't|hasn't|shouldn't) (?:i|we|you|it|this|that|these|the|my|there|\d+)\b/.test(clean.text)
    && !/^did (?:it|this|that)\b/.test(clean.text) && !/^did (?:about |around |another )?(?:\d|an? (?:half |quick )?(?:hour|min))/.test(clean.text)
    && !/^(?:do (?:it|this|that|these|the|my|\d)|when (?:it|i|the)|how about|what about)\b/.test(clean.text);
  session._everydayAsks = bare;
  const asks = bare || clean.question && !clean.polite && !/^(?:how about|what about|maybe)\b/.test(clean.text);
  // When it is on the agenda, its plans, and what was logged.
  const timeline = assistantTimelineAsk(clean.text, ctx, clean);
  if(timeline)return timeline;
  let reads = assistantEverydayQuestion(clean.text, ctx);
  if(!reads && (asks || /^(?:what|which|when|where|why|how|is|are|does|did|has|was|will)\b/.test(clean.text))){
    const plain = clean.text.replace(new RegExp(`(^| )(?:the |my |our )?(?:${assistantEverydayAliases(ctx).map(assistantEverydayEscape).join('|') || '^$'})(?= |$)`), '$1it');
    if(plain !== clean.text)reads = assistantEverydayQuestion(plain, ctx);
  }
  if(reads)return reads.schedule ? reads : {answer:reads};
  if(/^what if\b/.test(clean.text))return {answer:'I can’t preview a change, but nothing is saved until you confirm it. Say it as a request, for example “do it at night”, then check the review.'};
  if(asks && !bare)return null;
  // "Is 30 minutes enough" asks for an opinion. It never stages the value.
  if(bare && (/^(?:should|would)\b/.test(clean.text) || /^(?:is|are|will)\b.* (?:enough|better|okay|ok|fine|good|too (?:much|long|little|short|late|early)|a good idea|work)$/.test(clean.text))){
    const said = clean.text.replace(/^(?:should|is|are|would|will) (?:i |we |it |this |that |these |the )*(?:be |do |have |go |take |last |make )*(?:it |this )?/, '').replace(/ (?:enough|better|okay|ok|fine|good|too (?:much|long|little|short|late|early)|a good idea|work)$/, '');
    const value = said && said !== clean.text && assistantEverydayClause(said, ctx);
    if(value && value.edits?.length)return {answer:`That’s your call, so nothing was changed. To set it, say “${said}”.`};
  }
  if(bare || /^(?:what|which|whom|whose|when|where|why|how|is|are|am|do (?:i|we|you|they)|does|did (?:i|we|you)|was|were|has(?! to\b)|have i|have we|should i|can i|could i|may i|tell me|show me my|explain)\b/.test(clean.text) && !/^(?:how about|what about|when i|when(?:ever)? (?:it|the|i|conditions)|do (?:it|this|that|these|them|not|on|at|in|every|more|less|only|all|a)\b|is (?:now|due)|have (?:it|this))/.test(clean.text) && !/^(?:tell me|remind) (?:when|\d|an?|if|before)/.test(clean.text)){
    const pointer = assistantEverydayPointer(clean.text, ctx, clean);
    return pointer ? {answer:pointer} : null;
  }
  // "Ideally, plan it for tomorrow" could be a plan or a do-by date, so it asks.
  if(ctx.kind !== 'event' && /^(?:ideally|preferably|if possible|i(?:'d| would) rather)\b.*\bplan\b/i.test(raw))return null;
  const text = raw.replace(/^(?:how|what) about (?:we (?:make|do|change) it )?/i, '').replace(/\?+\s*$/, '');
  const pointer = assistantEverydayPointer(assistantEverydaySubject(clean.text, ctx), ctx, clean);
  // "Just this Monday, make it noon" names the date first.
  const lead = ctx.kind === 'event' && text.match(new RegExp(`^((?:just |only )?(?:for |on )?(?:this|next|tomorrow|${ASSISTANT_EVERYDAY_DATE})(?: (?:${ASSISTANT_EVERYDAY_DAY}|week|one|time))?(?: only)?)(?:,|:| -|(?= (?:make|do|have|start|move|change|set|it's|it is)\\b)) (.+)$`, 'i'));
  const dated = !pointer && lead && ctx.record.appointment?.repeat !== 'once' && assistantEverydayClause(`${lead[2]} ${lead[1].replace(/^(?:just|only) /i, '').replace(/^(?:for|on) /i, '').replace(/ only$/i, '')}`, ctx);
  if(dated && dated.occurrence)return assistantEverydayFinish([dated], ctx);
  if(lead && /\bthis week\b/i.test(lead[1]) && ctx.record.appointment?.repeat !== 'once' && !assistantEverydayOccurrence({week:0}, ctx))return {answer:`${session.source.name} isn’t on again this week, so there is nothing to change there.`};
  const whole = !pointer && assistantEverydayClause(text, ctx);
  if(pointer)return {answer:pointer};
  if(whole)return assistantEverydayFinish([whole], ctx);
  const split = assistantEverydaySplit(text, ctx) || assistantEverydayAside(text, ctx);
  if(split)return split;
  if(/^(?:i|we) (?!want|need|have\b|'d|would|will|'ll)\S+ .*\b(?:last (?:year|month|week|summer|winter|spring|fall|time)|years? ago|months? ago|weeks? ago|back then|when i was)\b/.test(clean.text))return {answer:'Nothing was changed. To log it, say which day, for example “did it yesterday”. To change a setting, say the new value.'};
  // A refusal, a bare number and plain news are not settings to guess at.
  if(new RegExp(`^(?:don't|do not|never) (?:rename|delete|remove|log|mark|complete|duplicate|copy|share|change|move|snooze|hide|schedule|plan|touch)(?: ${ASSISTANT_EVERYDAY_IT})?(?: yet| now)?$`).test(clean.text))return {answer:'OK. Nothing was changed.'};
  if(/^\d{1,3}$/.test(clean.text) && !ctx.prior.size && !session.unresolved.length && !session._fieldState)return {answer:`What is ${clean.text} for? Try “${clean.text} minutes”, “${clean.text} times a week”, or “priority ${Math.min(5, Number(clean.text))}”.`};
  const spot = clean.text.match(/^(?:(?:do it|it's|it is|we're|we are|let's|meet(?:ing)?|go(?:ing)?|this is) )?(?:only )?(?:at|over at) (?:the |my )?([a-z][a-z' &-]{2,28})$/);
  if(spot && !/ (?:and|or|&) /.test(spot[1]) && !assistantEverydayPlace(spot[1], ctx) && spot[1].split(' ').length <= 3 && !/\b(?:am|pm|noon|midnight|night|morning|evening|sunrise|sunset|dawn|dusk|time|start|end|least|most|once|first|last|lunch|dinner|breakfast|work|bedtime|weekends?|\w+days?)\b/.test(spot[1]))
    return assistantEverydayFinish([assistantEverydayAsk('places', `“${spot[1].replace(/\b[a-z]/g, letter => letter.toUpperCase())}” isn’t a saved place. Add it in Settings, under locations${ctx.places.length ? ', or pick one of these' : ''}.`, ctx.places.slice(0, 6).map(place => ({id:place.id, label:place.name})))], ctx);
  if(/^(?:i|we) (?:might|may|could)\b/.test(clean.text))return {answer:'Nothing was changed. When you’re ready, say what to set, for example “snooze for a week” or “priority 5”.'};
  if(/^(?:i|we|he|she|they|[a-z]+) (?:met|saw|talked|spoke|heard|thought|said|told|lost|found|hurt|broke|woke|had|loved|hated|enjoyed) |^(?:i|we) (?:was|were|felt|got)\b|^(?:the|my|our) [\w' ]+ (?:called|texted|emailed|was|were)\b/.test(clean.text) && !/\b(?:moved|rescheduled|changed|pushed|cancell?ed)\b/.test(clean.text))return {answer:'I don’t see a change in that. Tell me what to set, for example “snooze until Monday” or “at 3pm”.'};
  return null;
}

// People explain themselves: "I'm sick, pause it till Sunday", "skip today
// because it's my birthday". The request still counts; the reason is set aside
// and named in the review so nothing is dropped silently.
function assistantEverydayAside(text, ctx){
  const said = text.trim(), reason = /^(?:this|that|i|i'm|im|\w+ (?:can't|cant|cannot|won't|wont|couldn't|has to|needs to|is (?:out|sick|away))|i've|we|we're|he|she|they|it|it's|its|my|our|the|there's|because|since|sorry|\w+ (?:is|was|has|said|got|wants))\b/i;
  const read = part => /\b(?:not|don't|never|n't)\b/i.test(part) && part.split(/\s+/).length < 2 ? null : assistantEverydayPlanPart(part, ctx);
  const done = (plan, left) => plan && (plan.edits?.length || plan.actions?.length || plan.asks?.length) ? {...plan, notes:[...(plan.notes || []), `I left out “${left.replace(/[\s,.;]+$/, '')}”.`]} : null;
  const gone = said.match(/^(.+?)(?:[,.;] ?|,? (?:so|and) )(?:please )?(?:take it off|skip it|remove it|cancel it|drop it|unplan it)[.!]*$/i);
  if(gone){const plan = assistantEverydayPlanPart(gone[1], ctx); if(plan && (plan.edits?.length || plan.actions?.length))return plan;}
  const tail = said.match(/^(.{4,}?),? (?:because|cause|cuz|'cause|since) ((?:i|i'm|im|i've|it|it's|its|my|the|we|we're|he|she|they|there's)\b.*)$/i);
  if(tail)return done(read(tail[1]), tail[2]);
  const cuts = [...said.matchAll(/\s*(?:[,.;!](?=\s)|\s(?:so|but)(?=\s))\s*(?:so\s+|but\s+|and\s+)?/gi)];
  if(!cuts.length || cuts.length > 3)return null;
  const first = cuts[0], head = said.slice(0, first.index), rest = said.slice(first.index + first[0].length);
  if(reason.test(head) && head.split(/\s+/).length <= 9 && !assistantEverydayHasValue(head, ctx))return done(read(rest), head);
  const last = cuts[cuts.length - 1], end = said.slice(last.index + last[0].length), start = said.slice(0, last.index);
  if(reason.test(end) && end.split(/\s+/).length <= 9 && !assistantEverydayHasValue(end, ctx))return done(read(start), end);
  return null;
}
function assistantEverydayPlanPart(text, ctx){
  const whole = assistantEverydayClause(text, ctx);
  return whole ? assistantEverydayFinish([whole], ctx) : assistantEverydaySplit(text, ctx);
}
// A reason that names a number, a time or a setting may be a request that was
// not understood, so it is never set aside.
function assistantEverydayHasValue(text, ctx){
  if(/^(?:and |also |then )*(?:i(?:'d| would)? (?:want|need|like)|we (?:want|need)|please|make|set|change|use|let me)\b/i.test(text.trim()))return true;
  const t = assistantEverydayClean(text).text;
  return /\d|\b(?:remind|priority|pin|snooze|color|colour|rename|topic|weather|at least|at most|minutes?|hours?|every|only|should|must|need|want)\b/.test(t);
}

function assistantEverydaySplit(text, ctx){
  const cuts = [...text.matchAll(/\s*(?:\.{2,}|[;.!](?=\s)|,(?=\s)|\s(?:and|but|plus|then|also|with|&)(?=\s))(?:\s*(?:and|but|also|then|plus)\b)*\s*/gi)].map(match => ({start:match.index, end:match.index + match[0].length, text:match[0]}));
  if(!cuts.length || cuts.length > 8)return null;
  let budget = 40;
  const walk = (from, ctxNow, parts) => {
    if(parts.length >= 4)return null;
    for(let i = cuts.length; i >= 0; i -= 1){
      const cut = cuts[i], end = cut ? cut.start : text.length;
      if(cut && cut.start <= from)continue;
      const piece = text.slice(from, end).trim();
      if(!piece || !parts.length && !cut || (budget -= 1) < 0)continue;
      const lead = parts.length ? piece.replace(/^(?:and|but|plus|also|then|with|at the same time)\s+/i, '') : piece;
      const read = !/^(?:it|this|that|please)$/i.test(lead) && assistantEverydayClause(lead, ctxNow, {also:/^(?:also|add)\b/i.test(lead)});
      if(!read)continue;
      // "Had a coke with lunch": the rest describes the entry, not a setting.
      if(parts.length && read.edits?.length && !read.action && parts[parts.length - 1].action?.kind === 'log' && /^\s*with\s*$/i.test(cuts.find(row => row.end === from)?.text || ''))continue;
      const next = parts.concat(read);
      if(!cut)return next;
      const rest = walk(cut.end, assistantEverydayAdvance(ctxNow, read), next);
      if(rest)return rest;
    }
    return null;
  };
  // "Just this Monday" on its own scopes the rest; it is not a weekly rule.
  if(ctx.kind === 'event' && /^(?:just|only) (?:for |on )?(?:this|next|tomorrow)\b/i.test(text))return null;
  const parts = walk(0, ctx, []);
  return parts ? assistantEverydayFinish(parts, ctx) : null;
}

// A later instruction sees the type an earlier one chose.
function assistantEverydayAdvance(ctx, read){
  ctx = {...ctx, prior:new Set([...ctx.prior, ...(read.edits || []).map(edit => edit.field)])};
  const kind = read.edits?.find(edit => edit.field === 'kind')?.value, habitKind = read.edits?.find(edit => edit.field === 'habitKind')?.value;
  if(!kind && !habitKind)return ctx;
  const record = {...ctx.record, type:habitKind || (kind === 'habit' ? 'keepup' : 'task')};
  return {...ctx, record, kind:kind || ctx.kind, type:record.type, phrases:null};
}

// Join the parts, refuse contradictions, and check every setting applies.
function assistantEverydayFinish(parts, ctx){
  const out = {edits:[], actions:[], asks:[], answers:[], occurrence:'', firstPlace:false, notes:[]};
  for(const part of parts){
    for(const edit of part.edits || []){
      const same = out.edits.find(row => row.field === edit.field);
      if(same){
        if(JSON.stringify([same.op, same.value]) === JSON.stringify([edit.op, edit.value]))continue;
        if(edit.field === 'weatherRules' && !edit.value.some(rule => same.value.some(row => row.metric === rule.metric))){same.value = same.value.concat(edit.value); continue;}
        // "30 minutes... no 35" keeps the last value; anything else is unclear.
        if(parts.length === 2 && parts[1] === part && /[.,]\s*(?:no|actually|wait|i mean|sorry|make that)\b/i.test(ctx.session._everydayText || '')){Object.assign(same, edit); continue;}
        return null;
      }
      out.edits.push({...edit});
    }
    if(part.action)out.actions.push(part.action);
    if(part.actions)out.actions.push(...part.actions);
    if(part.plan)out.actions.push(assistantEverydayPlanAction(part.plan, ctx));
    if(part.ask)out.asks.push(part.ask);
    if(part.answer)out.answers.push(part.answer);
    if(part.note)out.notes.push(part.note);
    if(part.occurrence){
      if(out.occurrence && out.occurrence !== part.occurrence)return null;
      out.occurrence = part.occurrence;
    }
    out.firstPlace = out.firstPlace || part.firstPlace;
    out.placesOnly = out.placesOnly || part.placesOnly;
  }
  if(out.occurrence){
    const scoped = {appointmentStartMinute:'exceptionTime', durationMinutes:'exceptionDuration', emoji:'exceptionEmoji', emojiBgColor:'exceptionColor'};
    for(const edit of out.edits){
      if(scoped[edit.field])edit.field = scoped[edit.field];
      else if(!edit.field.startsWith('exception') && !edit.field.startsWith('reminder'))return null;
    }
  }
  const places = out.edits.find(edit => edit.field === 'places'), prefs = out.edits.find(edit => edit.field === 'locationPrefs');
  if(places && prefs?.value){
    const gone = (ctx.record.locationIds || []).filter(id => !(places.value || []).includes(id));
    prefs.value = Object.fromEntries(Object.entries(prefs.value).filter(([id]) => !gone.includes(id)));
  }
  out.mergeWeather = Boolean(ctx.also && ctx.prior.has('weatherRules'));
  out.edits.sort((a, b) => assistantFocusWriteOrder(a.field) - assistantFocusWriteOrder(b.field));
  // 2:30am does not exist on the night clocks jump forward; that needs asking.
  const dueAt = out.edits.find(edit => edit.field === 'dueTime')?.value, dueOn = out.edits.find(edit => edit.field === 'dueDate')?.value ?? ctx.record.dueDate;
  if(dueAt != null && dueOn != null){const at = new Date(dueOn); at.setHours(0, dueAt, 0, 0); if(at.getHours() * 60 + at.getMinutes() !== dueAt)return null;}
  // Settings must exist for the item as it will be after the type changes.
  const {session, record} = ctx, state = assistantFocusState(session, record);
  const value = field => out.edits.find(edit => edit.field === field)?.value;
  if(value('kind')){state.kind = state.effectiveKind = value('kind'); state.type = value('kind') === 'task' ? 'task' : 'keepup'; if(state.kind === 'task')state.repeatMode = 'routine';}
  if(value('habitKind')){state.type = value('habitKind'); if(state.type !== 'keepup')state.repeatMode = 'routine';}
  if(value('repeatMode'))state.repeatMode = value('repeatMode');
  if(value('breakable') != null)state.breakable = value('breakable');
  state.scope = out.occurrence ? 'occurrence' : null;
  const wrong = out.edits.filter(edit => !assistantFocusFieldApplies(edit.field, state));
  if(wrong.length){
    if(wrong.length === out.edits.length && out.edits.length === 1 && !out.actions.length && !out.asks.length){
      const label = assistantFocusField(wrong[0].field)?.label.toLowerCase();
      if(state.type === 'zero' && wrong[0].field === 'durationMinutes')return {...out, edits:[], answers:['A stop habit has no length; a log only records a slip.']};
      return label ? {...out, edits:[], answers:[`${state.kind === 'event' ? 'Events' : state.kind === 'task' ? 'Tasks' : 'This kind of habit'} ${state.kind === 'event' || state.kind === 'task' ? 'don’t' : 'doesn’t'} have a ${label} setting.`]} : null;
    }
    return null;
  }
  if(out.actions.length > 4)return null;
  return out.edits.length || out.actions.length || out.asks.length || out.answers.length ? out : null;
}

// Stage a finished reading in the normal draft. Review, Save, stale-item checks
// and undo stay the same as for every other edit.
// One date of a series can have its own time, length and look. "Move it to
// 6pm" could mean either, so that asks; everything else belongs to the series.
const ASSISTANT_EVERYDAY_DATED = new Set(['appointmentStartMinute','durationMinutes','emoji','emojiBgColor']);
function assistantEverydayScopeOpen(session, plan, request){
  return session.source?.appointment?.repeat !== 'once' && plan.edits.every(edit => ASSISTANT_EVERYDAY_DATED.has(edit.field) || edit.field.startsWith('reminder'))
    && plan.edits.some(edit => ASSISTANT_EVERYDAY_DATED.has(edit.field))
    && !/\b(?:every|each|all|always|usually|weekly|series|now|from now|going forward|meetings|(?:sun|mon|tues|wednes|thurs|fri|satur)days)\b/i.test(request);
}

function assistantEverydayApply(state, plan){
  const {session, request} = state, before = assistantFocusMaterialize(session);
  if(plan.occurrence)assistantFocusSetScope(session, 'occurrence', plan.occurrence);
  else if(session.kind === 'event' && plan.edits.length && !session.eventScope && assistantEverydayScopeOpen(session, plan, request))assistantFocusFinishScope(session);
  else if(session.kind === 'event' && plan.edits.length && !(session.eventScope === 'occurrence' && plan.edits.every(edit => ASSISTANT_EVERYDAY_DATED.has(edit.field) || edit.field.startsWith('reminder'))) && !session.changes.some(change => change.field.startsWith('exception'))){
    session.eventScope = 'series'; session.scopeSource = session.scopeSource || 'request';
    session.unresolved = session.unresolved.filter(row => row.field !== 'eventScope');
  }
  const stage = (field, value, op = 'set') => {
    if(field === 'weatherRules')assistantFocusStageWeatherRules(session, value, plan.mergeWeather);
    if(field === 'weatherProfile')session.dependencies.weatherProfile = null;
    if(field === 'topics'){
      const known = new Set((assistantFocusSettings().topics || []).map(topic => topic.toLowerCase()));
      session.dependencies.topics = (value || []).filter(topic => !known.has(topic.toLowerCase()));
    }
    const proposal = assistantFocusStage(session, {field, value, op, source:request});
    state.jobs = state.jobs.filter(job => job.id !== field);
    state.jobs.push({id:field, request, revision:state.revision, status:'staged', proposal});
  };
  // A weather rule and a named profile replace each other.
  const drop = field => {session.changes = session.changes.filter(change => change.field !== field); state.jobs = state.jobs.filter(job => job.id !== field);};
  for(const edit of plan.edits){
    if(edit.field === 'weatherRules')drop('weatherProfile');
    if(edit.field === 'weatherProfile')drop('weatherRules');
    if(edit.field === 'allowedWindow')drop('allowedTimeFixedStart');
    stage(edit.field, edit.value, edit.op);
  }
  // Same as the editor: the first place ties the item to it. "Only at" says so.
  if((plan.placesOnly || plan.firstPlace && !(before.locationIds || []).length) && session.kind !== 'event' && before.anywhereAllowed !== false
    && !plan.edits.some(edit => edit.field === 'anywhereAllowed') && !session.changes.some(change => change.field === 'anywhereAllowed'))stage('anywhereAllowed', false);
  session.unresolved = session.unresolved.filter(row => !row.placeFollowup && !row.genericFallback && !(row.field === 'name' && plan.edits.some(edit => edit.field === 'name')));
  for(const action of plan.actions){
    const built = [].concat(assistantFocusBuildAction(session, action.kind, action.source) || []);
    for(const row of built){
      if(row.pendingComplete && action.value != null){
        row.pendingComplete.value = action.value;
        row.summary = row.summary.replace(/ as done(?=[ ?])|(?=\?$)/, match => match ? ` · value ${action.value}` : ` · value ${action.value}`);
      }
      session.itemActions.push(row);
    }
  }
  for(const ask of plan.asks)assistantFocusUnresolve(session, {field:ask.field, family:assistantFocusField(ask.field)?.family || 'request', question:ask.question, choices:ask.choices});
  const said = [...plan.answers, ...plan.notes].filter(Boolean);
  if(said.length)session.answer = {kind:'help', text:said.join(' ')};
  for(const issue of assistantFocusDraftIssues(session)){
    if(!session.unresolved.some(row => row.field === issue.field))assistantFocusUnresolve(session, issue);
  }
  state.closedFields = plan.edits.map(edit => edit.field);
  state.needsCandidates = false;
  state.coverage = state.fallback = true;
  session.jobs = state.jobs;
  session.pendingFamilies = [];
  session.continuationError = '';
  session.trace.push({family:'everyday', fields:plan.edits.map(edit => edit.field), actions:plan.actions.length});
  assistantFocusThinkFinish(session, 'done');
}

// ── everyday questions ─────────────────────────────────────────────────────
// Read-only. Returns a sentence, {schedule:args} for a whole-day question the
// agenda answers, or null for the established question path.
function assistantEverydayQuestion(t, ctx){
  const {session, kind} = ctx, record = assistantFocusQuestionRecord(session);
  if(!record)return null;
  const IT = `(?:${ASSISTANT_EVERYDAY_IT}|${assistantEverydayEscape(assistantNormText(record.name))}|the ${assistantEverydayEscape(assistantNormText(record.name))})`;
  const is = source => t.match(new RegExp(`^(?:${source})$`, 'u'));
  const logs = actualLogs(record.logs || []).slice().sort((a, b) => a - b), base = assistantDayBase(ctx.now), type = record.type;
  const label = ts => dateKey(ts) === dateKey(base) ? 'today' : dateKey(ts) === dateKey(assistantAddCalendarDays(base, 1)) ? 'tomorrow' : new Date(ts).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
  const history = which => assistantFocusHistoryAnswer(which, session);
  const days = n => `${n} day${n === 1 ? '' : 's'}`;
  const W = ASSISTANT_EVERYDAY_DAY, verb = '(?:do|did|done|go|gone|went|have|had|take|took|taken|make|made|finish|finished|complete|completed|log|logged|walk|walked|run|ran|read|smoke|smoked|drink|drank|eat|eaten|ate|exercise|exercised|work out|worked out|pay|paid|practice|practiced|study|studied|clean|cleaned|slip|slipped)';
  let m;

  // Progress.
  const stats = () => {
    const total = `${logs.length} completion${logs.length === 1 ? '' : 's'} in total`;
    if(kind === 'event')return null;
    if(kind === 'task')return assistantFocusStatusAnswer(session);
    if(!logs.length)return type === 'zero' ? 'No slips logged so far.' : 'Nothing is logged yet, so there is no progress to show.';
    const run = currentRun(record), recent = recentWindowStats(record, 30), score = habitHealth(record), since = daysSince(logs[logs.length - 1]);
    if(type === 'zero')return `${days(Math.max(0, since))} clear since the last slip. ${logs.length} logged in total.`;
    const lines = [`Last done ${since <= 0 ? 'today' : since === 1 ? 'yesterday' : `${days(since)} ago`}`, type === 'reduce' ? `${recent.count} in the last 30 days` : `${recent.count} in the last 30 days, with about ${recent.expected} expected`, total];
    if(type === 'keepup' && Number.isFinite(run?.num) && !isOpportunityHabit(record))lines.push(`current streak ${run.num}`);
    return `${lines.join('. ')}.${Number.isFinite(score) ? ` Score ${score}%.` : ''}`.replace(/\. current/, '. Current');
  };
  if(kind !== 'event' && is(`(?:how am i doing|how's it going|how is it going|how am i doing (?:with|on) ${IT}|how's my progress|how is my progress|(?:my |show (?:me )?(?:my |the )?)?(?:stats?|statistics|progress|numbers|history|logs?|record)|have i been (?:consistent|good|keeping up|doing (?:well|good|ok(?:ay)?))(?: (?:with|on|about) ${IT})?|am i (?:being )?(?:consistent|doing (?:well|good|ok(?:ay)?|enough)|on track(?: with ${IT})?|doing (?:well|good|ok(?:ay)?|enough) with ${IT}|improving|getting better)|(?:how (?:is|was)|what's) my (?:progress|record|performance)|how (?:consistent|good) (?:am|have) i(?: been)?|(?:view|see|open) my (?:history|logs?|progress))`)){
    return stats();
  }
  if(kind !== 'event' && is(`(?:what's (?:the |my )?|the |my )?total(?: so far| ever)?|how many (?:so far|in total|total|altogether|ever|all time)|how many times(?: in)? total|how many times (?:have i|did i)(?: ever)? ${verb}(?: ${IT})?(?: (?:so far|in total|total|altogether|ever))?|how many (?:entries|completions|logs)(?: (?:do i have|are there))?`))return history({which:'count'});
  const noun = '[a-z]+(?: [a-z]+)?';
  if(kind !== 'event' && (m = is(`how (?:many|often)(?: (?:times|${noun}))??(?: (?:have|did|do) i(?: ${verb})?(?: ${IT}| any| one)?(?: ${verb})?)? ?(?:so far )?(?:in |over )?(today|yesterday|(?:this|last) (?:week|month)|(?:the )?(?:last|past) (?:\\d+|week|month|two weeks|2 weeks)(?: days?)?)(?: so far)?`)) && !/how many (?:days?|hours?|minutes?|weeks?|months?) (?:until|till|left|before)/.test(t)){
    const said = m[1], n = said.match(/\d+/), window = n && /days?/.test(said) ? Number(n[0]) : /two weeks|2 weeks/.test(said) ? 14 : /the (?:last|past) week|past week/.test(said) ? 7 : /the (?:last|past) month|past month/.test(said) ? 30 : 0;
    return history(window ? {which:'count', window} : {which:'count', period:said});
  }
  if(kind !== 'event' && (m = is(`(?:did|have|was) (?:i|${IT}) (?:${verb}|been ${verb})(?: ${IT}| any| one| to ${IT}| to the .+?)?(?: (?:on |for )?(today|yesterday|last night|this (?:morning|week)|(?:last |this )?${W}|the day before yesterday|${ASSISTANT_EVERYDAY_MONTH} \\d{1,2}(?:st|nd|rd|th)?|(?:the )?\\d{1,2}(?:st|nd|rd|th)))(?: yet)?`))){
    if(/^this week$/.test(m[1]))return history({which:'count', period:'this week'});
    const said = m[1].replace(/^last night$/, 'yesterday').replace(/^this morning$/, 'today');
    const ts = assistantParseActionDates(said.replace(/^the (?=\d)/, ''), ctx.now, 'log')[0];
    if(ts == null)return null;
    const count = logs.filter(at => dateKey(at) === dateKey(ts)).length, when = new Date(ts).toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'});
    if(dateKey(ts) === dateKey(base))return count ? `Yes, logged${count > 1 ? ` ${count} times` : ''} today.` : 'Not yet today.';
    return count ? `Yes, logged${count > 1 ? ` ${count} times` : ''} on ${when}.` : `No, nothing is logged for ${when}.`;
  }
  if(kind === 'habit' && type !== 'keepup' && is('how long(?: has it been| have i (?:gone|lasted|made it))?|how (?:long|far) (?:am i|have i gone)'))return logs.length ? `${days(Math.max(0, daysSince(logs[logs.length - 1])))} since the last one.` : 'Nothing is logged yet.';
  if(kind === 'habit' && type === 'keepup' && logs.length && is(`when (?:did|was) (?:i|my) last(?: ${verb}| time| one)?(?: .*)?|(?:when was )?(?:my |the )?last (?:one|time|session|entry)|what day did i last ${verb}(?: ${IT})?`))return history({which:'last'});
  if(kind !== 'event' && is(`(?:how long|how many days)(?: has it been| is it| have i been)?(?: (?:since|clean|clear|sober|free|without))(?: .*)?|(?:when|how long ago) (?:did|was) (?:i|my) last(?: ${verb}| time| one)?(?: .*)?|(?:when was )?(?:my |the )?last (?:one|time|session|slip|entry)|how (?:long|many days) (?:clean|clear|sober|free)|days (?:since|clean|clear|sober)(?: .*)?|how many days (?:clean|clear|sober|free) am i`)){
    if(!logs.length)return type === 'zero' ? 'No slips logged so far.' : 'You haven’t logged this yet.';
    const last = logs[logs.length - 1], since = Math.max(0, daysSince(last)), day = new Date(last).toLocaleDateString(undefined, {month:'short', day:'numeric'});
    return type === 'zero' || /clean|clear|sober|free|without/.test(t) && type !== 'keepup' ? `${days(since)} clear. The last one was ${since === 0 ? 'today' : since === 1 ? 'yesterday' : day}${since > 1 ? '' : ` (${day})`}.` : since === 0 ? `Today (${day}).` : `${days(since)} since the last one (${day}).`;
  }
  if(kind !== 'event' && is(`(?:what(?:'s| is| was) )?my (?:best|longest|record) (?:streak|run)`)){
    if(type !== 'keepup' || !logs.length)return null;
    const target = effectiveTarget(record) * 86400000; let best = 1, run = 1;
    for(let i = 1; i < logs.length; i += 1){run = logs[i] - logs[i - 1] <= target ? run + 1 : 1; best = Math.max(best, run);}
    const now = currentRun(record).num;
    return `Your best streak is ${best}. The current one is ${Number.isFinite(now) ? now : 0}.`;
  }

  // When.
  const nextEvent = () => {
    for(let i = 0; i < 400; i += 1){
      const day = assistantAddCalendarDays(base, i), key = dateKey(day);
      if(!appointmentOccursOn(record, key))continue;
      const entry = record.appointment.exceptions?.[key] || {}, at = entry.startMinute ?? record.appointment.startMinute;
      if(i === 0 && base + at * 60000 < ctx.now)continue;
      return {day, at};
    }
    return null;
  };
  if(is(`(?:what are|what's|show me|tell me) (?:the |its |my )?(?:rules|limits|restrictions|conditions|requirements|settings)(?: (?:for|on|of) ${IT})?`))return assistantFocusSummaryAnswer(session);
  if(kind === 'event' && is(`who(?:'s| is| are| will be)? (?:in|at|coming(?: to)?|going(?: to)?|invited(?: to)?|attending|on)(?: ${IT})?`))return 'Events here don’t keep a guest list. Only the title, time, place and links are saved.';
  if(kind !== 'event' && is(`(?:what was|what's|what is|show me) (?:my |the )?(?:last|latest|most recent|previous) (?:weight|value|number|amount|distance|score|reading|count|result)|how much did i (?:lift|weigh|log|do)(?: last time)?`)){
    const row = (record.logs || []).filter(log => log && typeof log === 'object' && !log.plan && log.value != null).sort((a, b) => b.ts - a.ts)[0];
    return row ? `The last value is ${row.value}, from ${new Date(row.ts).toLocaleDateString(undefined, {month:'short', day:'numeric'})}.` : `No values are logged yet.${record.trackValue ? ' You can add one when you log it, for example “log 75”.' : ' To record one each time, say “log a number each time”.'}`;
  }
  if(type === 'reduce' && is(`(?:am i|have i gone|did i go) (?:over|above|past|under|within|at|near|close to)(?: (?:my|the))? limit(?: (?:today|this week|now|yet))?|how (?:many|much)(?: more)? (?:can|may) i (?:still )?have(?: (?:today|this week|left))?|how many (?:do i have |are )?left(?: this week)?`)){
    const parts = rhythmParts(record.target), from = assistantAddCalendarDays(base, 1 - parts.days), used = logs.filter(at => at >= from).length, left = parts.times - used;
    return `${used} of ${parts.times} used in the last ${parts.days === 1 ? 'day' : `${parts.days} days`}. ${left > 0 ? `${left} left.` : left === 0 ? 'You’re at the limit.' : `That is ${-left} over.`}`;
  }
  if(kind !== 'event' && is(`how (?:do|can) i (?:skip|miss|take)(?: (?:a|one|this|today|the))?(?: (?:day|session|today|off|day off))*|how (?:do|can) i (?:skip|pause|snooze|hide)(?: ${IT})?(?: for .+)?`))return 'Say it here, for example “skip today”, “not on Friday” or “snooze for a week”, then save.';
  if(is(`(?:what are|what's|what is) (?:my |the |its )?(?:allowed )?(?:hours|time window|window)(?: for ${IT})?`) && kind !== 'event')return `Allowed hours: ${assistantFocusFormatValue('allowedWindow', record, session)}.`;
  if(is(`(?:is|are) ${IT} (?:on|happening|still on|still happening)(?: for| on)? (?:today|tomorrow|tonight)`) && kind !== 'event')return assistantFocusScheduleAnswer({which:'day'}, session, t);
  if((m = is(`(?:is there|do we have|do i have|are we having|is it|will there be) (?:a |an |the |any )?(?:${IT}|meeting|event|one|class|session|appointment)?(?: ?(?:on|happening|still on))?(?: (?:on|for))? ?(this week|next week|today|tomorrow|(?:this |next )?${W})`)) && kind === 'event'){
    const ts = assistantEverydayDateOrDay(m[1], ctx), key = assistantEverydayOccurrence(/week/.test(m[1]) ? {week:/next/.test(m[1]) ? 1 : 0} : {ts, text:m[1]}, ctx);
    return key ? `Yes, ${label(new Date(`${key}T12:00:00`).getTime())}.` : `No, not ${m[1]}.`;
  }
  if(is(`do i have (?:enough )?time (?:for|to do) ${IT}(?: (?:today|tonight|now|tomorrow|this (?:evening|afternoon|morning)))?|(?:can|will|does) (?:i fit )?${IT}(?: fit)?(?: in)? (?:today|tonight|tomorrow)|is there (?:enough )?time for ${IT}(?: (?:today|tonight|tomorrow))?`) && kind !== 'event')
    return {schedule:{query:'free', date:/tomorrow/.test(t) ? 'tomorrow' : 'today', minutes:record.durationMinutes || 30}};
  if(is(`(?:is there|does ${IT} have|do i have|have i set)(?: (?:a|any|an))? (?:set |fixed |specific |allowed |certain )*(?:time|hours|time window)(?: set)?(?: (?:for|on) ${IT})?`) && kind !== 'event'){
    if(kind === 'task' && record.eventTime != null)return `Yes, ${assistantFriendlyClock(new Date(record.eventTime).getHours() * 60 + new Date(record.eventTime).getMinutes())}.`;
    const hours = assistantFocusFormatValue('allowedWindow', record, session);
    return hours === 'any time' ? 'No, any time is allowed.' : `Yes, ${hours}.`;
  }
  if(is(`(?:does|will|is) ${IT} (?:(?:set|going|supposed|scheduled) to )?(?:repeat|repeating|recur|recurring|happen again)(?: .*)?`)){
    if(kind === 'task')return 'No, it’s a one-off task.';
    if(kind === 'habit')return type === 'zero' ? 'It’s a stop habit, so it has no rhythm.' : `Yes, ${assistantFocusRhythmText(record)}.`;
    return record.appointment.repeat === 'once' ? 'No, it happens once.' : `Yes, it repeats ${record.appointment.repeat}.`;
  }
  const appt = record.appointment, clock = minute => assistantFriendlyClock(minute);
  if(kind === 'event' && appt){
    if(is(`(?:what time|when)(?: (?:is|does|do))?(?: ${IT}| we)?(?: (?:start|starts|begin|meet|happen|on|at|next|again|coming up|scheduled(?: for)?))*|(?:what|which) (?:day|date|days|dates)(?: (?:is|does|are))?(?: ${IT})?(?: (?:on|happen|repeat|meet))*|when(?:'s| is) (?:the )?next (?:one|meeting|time|event)|how often(?: (?:is|does|do we))?(?: ${IT})?(?: (?:happen|repeat|meet|have ${IT}))*|(?:what )?(?:time|day)`)){
      const next = nextEvent(), fixed = appt.startAnchor ? '' : ` at ${clock(appt.startMinute)}`;
      const repeats = appt.repeat === 'weekly' ? `Every ${appt.weekdays.length === 7 ? 'day' : assistantFocusFormatWeekdays(appt.weekdays)}${fixed}` : appt.repeat === 'monthly' ? `Monthly, ${ordinalWeekdaySummary(appt.ordinalWeekdays) || 'on set days'}${fixed}` : '';
      const upcoming = next ? `${repeats ? 'Next: ' : ''}${label(next.day).replace(/^t/, c => c.toUpperCase())}, ${new Date(next.day).toLocaleDateString(undefined, {month:'short', day:'numeric'})}${appt.startAnchor ? '' : ` at ${clock(next.at)}`}.` : 'It has no upcoming date.';
      return `${repeats ? repeats + '. ' : ''}${upcoming}`.replace(/((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), ([A-Z]\w+ \d+)), \2/, '$1');
    }
    if((m = is(`what time does ${IT} (?:end|finish)|when does ${IT} (?:end|finish)|when is ${IT} over`)))return appt.startAnchor ? null : `${appt.repeat === 'once' ? 'It ends' : 'Each one ends'} at ${clock((appt.startMinute + (record.durationMinutes || 0)) % 1440)}.${appt.until ? ` The series ends ${label(new Date(`${appt.until}T12:00:00`).getTime())}.` : ''}`;
  }
  if(kind === 'task'){
    const due = record.dueDate == null ? null : Math.round((assistantDayBase(record.dueDate) - base) / 86400000);
    if(is(`(?:how many days|how long|how much time)(?: (?:is |are |do i have )?(?:left|remaining|until|till|before|to go|do i have|have i got|i have))*(?: (?:until|till|before|to do|for|on)? ?(?:it's due|${IT}|then|the (?:due date|deadline)|(?:it|this) is due|i have))?(?: left)?|days left|time left`))
      return due == null ? 'It has no due date, so there is no time limit.' : due < 0 ? `It was due ${days(-due)} ago.` : due === 0 ? 'It’s due today.' : `${days(due)} left. It’s due ${label(record.dueDate)}.`;
    if(is(`(?:what time|when)(?: is| does| do i (?:have|do|need to be at|go to))?(?: ${IT})?(?: (?:start|starts|at|on|due|happen))*|what(?:'s| is) the (?:time|date|due date|deadline)|what (?:day|date) is ${IT}(?: on| due)?|(?:when|what day|what date|by when) (?:do|must|should) i (?:have to |need to )?(?:do|pay|finish|submit|send|complete|get|buy|have)(?: ${IT})?(?: done)?(?: by)?`) && due != null && (record.eventTime != null || !/what time/.test(t)))
      return `${record.eventTime != null && !/\bdue|deadline|need|must|have to\b/.test(t) ? '' : 'Due '}${label(record.dueDate)}${record.eventTime != null ? ` at ${clock(new Date(record.eventTime).getHours() * 60 + new Date(record.eventTime).getMinutes())}` : ''}.`.replace(/^t/, 'T');
  }
  if(kind !== 'event' && is(`(?:do|should|must|can) i(?: have to| need to)? (?:${verb}|be doing) ${IT} (?:today|now|right now|tonight)|(?:is|was) ${IT} (?:for|due) today|do i need ${IT} today|is today a day for ${IT}`)){
    const done = logs.filter(at => dateKey(at) === dateKey(base)).length;
    if(kind === 'task')return assistantFocusStatusAnswer(session);
    if(type === 'zero')return 'This is something to avoid, so there is nothing to do today.';
    if(done)return 'It’s already logged today.';
    const allowed = record.allowedWeekdays || [], today = new Date(base).getDay();
    const day = assistantFocusScheduleAnswer({which:'day'}, session, 'today').replace(/^(?:Yes|No) — /, '');
    return `${allowed.length && !allowed.includes(today) ? `Today isn’t one of its days (${assistantFocusFormatWeekdays(allowed)}).` : day.charAt(0).toUpperCase() + day.slice(1)} Its rhythm is ${assistantFocusRhythmText(record) || 'not set'}.`;
  }
  if(kind !== 'event' && is(`when (?:should|do|can|could|will|would) i (?:${verb}|be doing)(?: ${IT})?(?: (?:next|best|today))?|(?:when|what time|what day)(?: is| am i| do i)? (?:is |have )?(?:${IT} )?(?:planned|scheduled|supposed to (?:happen|be)|set|slotted)(?: (?:for|to do ${IT}|in|today|next))*|(?:when|what time) (?:is|does) ${IT} (?:planned|scheduled|happen|start|on)(?: (?:for|today|next))*|what(?:'s| is) the best time(?: (?:for|to do) ${IT})?|when is (?:the )?best(?: time)?(?: (?:for|to do) ${IT})?`)){
    const hours = record.allowedTimeStart != null || record.allowedTimeEnd != null || record.allowedTimeStartAnchor || record.allowedTimeEndAnchor ? ` Allowed hours: ${assistantFocusFormatValue('allowedWindow', record, session)}.` : '';
    return `${assistantFocusScheduleAnswer({which:'next'}, session, t)}${hours}`;
  }

  // Why, needs, links, places.
  if(is(`why (?:is|are|does) ${IT} (?:on|happen(?:ing)?(?: on)?|at|in|scheduled(?: for| on| at)?|planned(?: for| on)?) .+`)){
    const allowed = kind === 'event' ? appt?.weekdays || [] : record.allowedWeekdays || [], bits = [];
    if(allowed.length)bits.push(`its days are ${assistantFocusFormatWeekdays(allowed)}`);
    if(kind !== 'event' && assistantFocusFormatValue('allowedWindow', record, session) !== 'any time')bits.push(`its hours are ${assistantFocusFormatValue('allowedWindow', record, session)}`);
    if(record.dueDate != null)bits.push(`it’s due ${label(record.dueDate)}`);
    return bits.length ? `Because ${bits.join(', and ')}. You can change that here, for example “not on Wednesdays”.` : 'It has no fixed days, so the planner picks a slot that fits its rhythm and your free time. To limit it, say for example “only on weekends”.';
  }
  if(is(`(?:why )?(?:haven't|have not|didn't|don't|can't|do not) i (?:see|seen|find)(?: ${IT})?(?: .*)?|(?:why )?(?:hasn't|isn't|doesn't|won't|has|is) ${IT} (?:show(?:n|ing)?|appear(?:ed|ing)?|come up|coming up|on (?:my|the) (?:list|agenda|home)|there|missing|hidden|gone|disappeared)(?: .*)?|where (?:did|has) ${IT} (?:go|gone)|why (?:is|did) ${IT} (?:gone|hidden|missing|disappear)`))return assistantFocusPlannerWhyAnswer(session);
  if(is(`what does ${IT} (?:need|require|depend on)|what do i need(?: for ${IT})?|(?:tell me|what do you know) about ${IT}|(?:describe|explain|summari[sz]e|show(?: me)?) ${IT}|what(?:'s| is) (?:this|${IT})|(?:all )?(?:details|info|settings|summary|overview)|show (?:me )?(?:the |its |all )?(?:settings|details|info)`))return assistantFocusSummaryAnswer(session);
  if(is(`what(?:'s| is) (?:linked|connected|attached|tied)(?: to ${IT})?|is (?:anything|something) (?:linked|connected|attached)(?: to ${IT})?|(?:does ${IT} have|are there|any)(?: any)? (?:links?|phone(?: number)?s?|website)|what(?:'s| is| are) (?:the |its )?(?:links?|order|phone(?: number)?)|what (?:comes|goes|is) (?:before|after) ${IT}`)){
    const names = (record.scheduleLinks || []).map(link => {const item = load().find(row => row.hid === link.anchorHid); return item ? `${link.direction} ${item.name}` : '';}).filter(Boolean);
    const links = (record.links || []).map(link => `${link.kind} ${link.value}`);
    return [names.length ? `Order: ${names.join(', ')}.` : 'It isn’t ordered around another item.', links.length ? `Links: ${links.join(', ')}.` : 'It has no saved links.'].join(' ');
  }
  if((m = is(`(?:can|could|may|do|should) i (?:do |go to |have |be )?${IT}? ?(?:at|in|from|to) (?:the |my )?(.+)|(?:is|does|will) ${IT} (?:be |only |just |happen )*(?:at|in) (?:the |my )?(.+)`))){
    const place = assistantEverydayPlace((m[1] || m[2]).replace(/ (?:too|instead|only|as well)$/, ''), ctx), ids = record.locationIds || [], names = ids.map(id => ctx.places.find(row => row.id === id)?.name).filter(Boolean).join(', ');
    if(place){
      if(ids.includes(place.id))return `Yes, ${place.name} is ${ids.length > 1 ? 'one of its places' : 'its place'}.${kind !== 'event' && record.anywhereAllowed !== false ? ' It can also be done anywhere.' : ids.length > 1 ? ` All of them: ${names}.` : ''}`;
      if(kind === 'event')return names ? `No, it’s at ${names}.` : 'No place is set for this event. To set one, say “at” and the place.';
      return record.anywhereAllowed !== false ? `Yes, it can be done anywhere${names ? `, and its places are ${names}` : ''}.` : `Not right now. It’s limited to ${names || 'its saved places'}. To add ${place.name}, say “also at ${place.name}”.`;
    }
  }
  if(is(`(?:where|at which place|what place)(?: (?:is|can|do|should|does))?(?: i| ${IT})*(?: (?:do|happen|be|go))?(?: ${IT})?`)){
    const names = (record.locationIds || []).map(id => ctx.places.find(row => row.id === id)?.name).filter(Boolean).join(', ');
    return names ? `${names}${kind !== 'event' && record.anywhereAllowed !== false ? ', or anywhere' : ''}.` : kind === 'event' ? 'No place is set.' : 'Anywhere. No place is set.';
  }
  if(is(`(?:which|what) places? (?:are|is|have i) saved|(?:what|which) (?:are )?(?:my |saved )?places(?: (?:do i have|are there))?|my places`))return ctx.places.length ? `Saved places: ${ctx.places.map(row => row.name).join(', ')}.` : 'You have no saved places yet. Add one in Settings, under locations.';

  // How to.
  const how = '(?:how (?:do|can|would|could) (?:i|you|we)|how to|can i|is there a way to|where (?:do|can) i)';
  if(is(`${how} (?:delete|remove|get rid of|trash)(?: ${IT})?`))return `Open this item’s actions and tap “remove”. You can undo it right after.${kind === 'event' ? '' : ' To hide it for a while instead, say “snooze for 2 weeks”.'}`;
  if(is(`${how} (?:share|send)(?: ${IT})?(?: (?:with|to) .+)?`))return 'Open this item’s actions and tap “share”. It makes an invite link you can send. The other person tracks their own completions.';
  if(is(`${how} (?:duplicate|copy)(?: ${IT})?`))return 'Open this item’s actions and tap “duplicate”.';
  if(kind !== 'event' && is(`${how} (?:log|record|add|mark|enter)(?: .*)? (?:for )?(?:yesterday|(?:a |the )?(?:past|previous|earlier|other|different|last) (?:day|week|date)|earlier|last night|another day)`))return 'Say it here, for example “I did it yesterday” or “log it for Monday”, then confirm.';
  if(kind !== 'event' && is(`${how} (?:log|mark|complete|check off|finish)(?: ${IT})?(?: (?:as )?done| off| complete)?`))return 'Say “done” here and confirm, or use the item’s log button on the home screen.';
  if(is(`${how} (?:export|back ?up|save|download|import|restore)(?: .*)?(?:data|everything|backup|habits|items)?`))return 'Backups are in Settings. You can export everything to a file and import it again there.';
  if(is(`${how} (?:add|create|save|set up|change|edit)(?: (?:a|an|another|new|my|the|more))* (?:place|location|address)s?(?: .*)?`))return `To use a saved place here, say “at” and its name. New places are added in Settings, under locations.`;
  if(is(`${how} (?:add|create|make)(?: (?:a|an|another|new))* (?:habit|task|event|item|to-?do)(?: .*)?`))return 'Close this item and tap the add button on the home screen.';
  if(is('help(?: me)?|what (?:else )?(?:can|do|could) (?:you|i) (?:do|say|ask|type|change)(?: here)?|(?:give me |show me )?(?:some )?(?:examples?|ideas|commands|options)|how does this work|how do(?:es)? (?:i|you) (?:use this|work)|what now|\\?+'))
    return `${ASSISTANT_FOCUS_CAPABILITY_INTRO} ${ASSISTANT_FOCUS_EXAMPLES}`;
  if(is('how do (?:the )?reminders work|how do i (?:set|get|add|turn on)(?: a| the)? (?:reminders?|notifications?|alarms?)(?: .*)?'))return window.TingsNative?.isNative
    ? (kind === 'event' ? 'Say “remind me 30 minutes before” or “remind me when it starts”. An event can have two reminders.' : 'Say “remind me when it starts”. The reminder follows the time the planner gives this item. You can also ask for one when it ends or when it’s time to leave.')
    : 'Phone reminders are part of the Tings mobile app. Open this item there and say “remind me when it starts”.';

  // The whole day.
  const when = `(today|tonight|tomorrow|(?:this |next )?${W}|this week|the week|(?:the )?rest of the (?:day|week))`;
  if((m = is(`(?:what's|what is|what do i have|what am i doing|what have i got|show me|what else)(?: (?:on|up|planned|scheduled|happening|for|going on|my|the|agenda|schedule|calendar|plan|list|day|do i have))*(?: (?:for|on))? ?${when}(?:'s)?(?: (?:agenda|schedule|plan|look like))?|(?!plan |schedule (?:for|on) )(?:my |the |show me my )?(?:agenda|schedule|plan)(?: (?:for|on))? ?${when}?|why is (?:my )?${when}? ?(?:my )?(?:day|week)? ?(?:so |too )?(?:full|busy|packed|empty)|how (?:busy|full) (?:am i|is(?: my)?(?: day)?) ?${when}?`))){
    const said = m.slice(1).find(Boolean) || 'today';
    return {schedule:/week/.test(said) ? {query:'week'} : {query:'day', date:said.replace(/tonight|(?:the )?rest of the day/, 'today').replace(/^this /, '')}};
  }
  // Advice is the person's call: give the facts and the words to change it.
  if(kind !== 'event' && is(`(?:should|do) (?:i|we)(?: (?:really|maybe|probably|need to|have to))* (?:do|be doing) (?:${IT} )?(?:any )?(?:more|less|fewer|longer|shorter)(?: (?:often|frequently|times|days))*|(?:am i|are we) (?:doing|overdoing) ${IT}(?: (?:too much|too often|enough|often enough))?|is (?:${IT}|\\d+ (?:minutes?|days?|times?)(?: a (?:day|week|month))?) (?:too (?:much|often|long|short|little)|enough|often enough|long enough|a lot)`)){
    const month = logs.filter(ts => ts > Date.now() - 30 * 86400000).length, rhythm = kind === 'habit' && assistantFocusRhythmText(record);
    return `That’s your call. ${rhythm ? `It’s set to ${rhythm}` : 'It’s a one-time task'}${record.durationMinutes ? `, ${record.durationMinutes} minutes each time` : ''}${kind === 'habit' ? `, and you logged it ${month === 1 ? 'once' : `${month} times`} in the last 30 days` : ''}. To change it, say for example ${kind === 'habit' ? '“4 times a week” or ' : ''}“make it 20 minutes”.`;
  }
  if(is('what should i (?:do|be doing|work on)(?: (?:now|next|today|right now|first))*|what(?:\'s| is) next(?: up)?(?: (?:today|for today|on my list|for me))?|should i (?:go|do (?:it|this)|start)(?: (?:now|right now|today))?|what now|what(?:\'s| is) (?:up|coming up)(?: next)?|(?:plan|show me) my day'))return {schedule:{query:'day', date:'today'}};
  if(kind !== 'event' && logs.length && is('(?:what(?:\'s| is) |how long is |how(?:\'s| is) |show me )?(?:my |the )?(?:current )?(?:streak|run)(?: (?:now|so far|right now|at))?|how many days in a row(?: .*)?|(?:do i have|am i on) a streak(?: going)?')){
    const run = currentRun(record), since = Math.max(0, daysSince(logs[logs.length - 1]));
    return type === 'keepup' ? `Your streak is ${Number.isFinite(run?.num) ? run.num : 0} right now.` : `${days(since)} clear since the last one.`;
  }
  if(kind === 'habit' && is(`what happens (?:if|when) (?:i|we) (?:miss|skip|forget|don't do|don't log)(?: ${IT}| (?:a |one )?(?:day|time|session|one)| today)*|(?:is it|will it be) (?:ok|okay|fine|bad) (?:if|to) (?:i )?(?:miss|skip)(?: ${IT}| a day| today)*`)){
    if(type !== 'keepup')return 'Nothing. Only a log counts here, so a day without one stays clear.';
    const late = habitDelayAllowanceDays(record);
    return `Nothing is lost. ${late ? `It can still be done up to ${days(late)} late. ` : ''}A gap longer than its usual rhythm (${assistantFocusRhythmText(record) || 'not set'}) ends the streak and lowers the score, and it moves up in the plan.`;
  }
  if(is(`(?:is it|will it|is there)(?: going to| gonna)? (?:be )?(?:a )?(?:rain|raining|snow|snowing|cold|hot|warm|windy|sunny|nice|dry|wet)(?: out)?(?: outside)? (?:when|while|during|at the time|by the time)(?: .*)?|(?:what's|what is|what will)(?: the)? (?:weather|forecast)(?: be)?(?: like)? (?:when|while|during)(?: .*)?`)){
    const next = kind === 'event' ? assistantEverydayOccurrence({week:0}, ctx) : dateKey((typeof nextPlannedLog === 'function' && nextPlannedLog(record)) || ctx.now);
    return assistantEverydayForecast(next || 'today', ctx, record);
  }
  if(is('what (?:did|have) i (?:miss|missed|forget|skip)(?: (?:yesterday|today|this week|last week|lately))?|what(?:\'s| is) (?:overdue|late|missed)|did i miss anything(?: .*)?'))return {schedule:{query:'missed'}};
  if((m = is(`(?:am i|will i be|are we) (?:free|available|open|busy)(?: ${when})?(?: (?:at|around) (${ASSISTANT_EVERYDAY_CLOCK}))?(?: (?:on )?${when})?`)) && (m[2] || m[1] || m[3])){
    const day = (m[1] || m[3] || 'today').replace('tonight', 'today').replace(/^this /, ''), at = m[2] ? assistantEverydayClock(m[2], /tonight/.test(t) ? 'pm' : null) : null;
    return /week|rest/.test(day) ? {schedule:{query:'week'}} : {schedule:{query:'free', date:day, ...(at != null ? {start:assistantClockLabel(at), minutes:60} : {})}};
  }
  if(!/^show me .*(?:on (?:it|this)|here)$/.test(t) && (m = is(`(?:(?:what(?:'s| is)|how(?:'s| is)|show me)(?: the)? (?:weather|forecast|temperature)|(?:is it (?:going to|gonna)|will it|is it) (?:be )?(rain(?:ing|y)?|snow(?:ing|y)?|cold|hot|warm|windy|sunny|nice|dry|wet))(?: (?:like|going to be like))?(?: (?:on |for |during )?(today|tonight|tomorrow|(?:this |next )?${W}|now|right now|outside|${IT}))?(?: (?:like|be like))?`)))return assistantEverydayForecast(m[2] || 'today', ctx, record);
  return null;
}

function assistantEverydayForecast(said, ctx, record){
  const day = /^(?:today|tonight|now|right now|outside)$/.test(said) ? assistantDayBase(ctx.now) : assistantEverydayDateOrDay(said, ctx);
  let target = day;
  if(target == null)target = assistantDayBase(record.dueDate && record.dueDate > ctx.now ? record.dueDate : ctx.now);
  const row = typeof weatherDisplayDaySummary === 'function' ? weatherDisplayDaySummary(target, ctx.settings) : null;
  const label = new Date(target).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
  if(!row)return `I don’t have a forecast for ${label}. Forecasts need a home city in Settings and a recent connection. To see it on this item, say “show the weather”.`;
  const temps = assistantWeatherNumbers(ctx.settings), t = value => `${Math.round(temps.convert(value))}${temps.unit}`;
  return `${label} in ${row.cityName}: ${row.condition?.label || 'no summary'}${row.low != null && row.high != null ? `, ${t(row.low)} to ${t(row.high)}` : ''}${row.precipitationChance != null ? `, ${Math.round(row.precipitationChance)}% chance of rain` : ''}.${row.saved ? ' This is an older saved forecast.' : ''}`;
}
