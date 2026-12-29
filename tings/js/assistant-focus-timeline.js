// Agenda, plan and history questions about the open item: "when is this on my
// agenda in the next 2 weeks", "next plan", "what days did I do it last week".
// Read-only and model-free. Days ahead come from the same places the week view
// uses: the mounted home agenda, then the 14-day preview. Days behind come from
// the item's own logs, or from an event's dates.

const ASSISTANT_TIMELINE_DAYS = 14;
const ASSISTANT_TIMELINE_WORDS = new Set(('it this that these them the my our its a an i we me on in for at to of from by is are was were be been am do does did have has had having will would going gonna go goes went doing done get gets got '
  + 'and so there here any anything something exactly actually really currently now again ever also all every each if or with about after then else yet still far down '
  + 'time times day days date dates session sessions workout workouts one ones occurrence occurrences slot slots spot visit visits meeting meetings class classes appointment appointments event events item habit task thing activity activities entry entries completion completions '
  + 'when what whats which where how why many much often soon long until till away left list show see give tell '
  + 'agenda schedule scheduled schedules calendar planner plan plans planned planning placed placement put slotted booked appear appears appearing upcoming coming next future up happen happening happens happened set '
  + 'last latest previous recent recently history log logs logged logging record records recorded before first start started starting begin began miss missed skip skipped complete completed finish finished spent spend total minutes hours average usually normally typically mostly most since ago past few couple several overall longer '
  + 'take took taken make made meet met back return returns returning pay paid slip slips slipped smoke smoked practice practiced exercise exercised work worked out clean cleaned read drink drank eat ate study studied morning supposed view open come comes more remaining soonest earliest oldest exactly look looks everything like active lately pays get gets date isn\'t aren\'t won\'t don\'t haven\'t wasn\'t didn\'t not no it\'s when\'s what\'s where\'s i\'m i\'ve').split(' '));

function assistantTimelineLabel(ts, now, past){
  const base = assistantDayBase(now), key = dateKey(ts);
  if(key === dateKey(base))return 'today';
  if(key === dateKey(assistantAddCalendarDays(base, 1)))return 'tomorrow';
  if(past && key === dateKey(assistantAddCalendarDays(base, -1)))return 'yesterday';
  const day = new Date(ts), year = day.getFullYear() !== new Date(now).getFullYear() && Math.abs(ts - now) > 120 * 86400000;
  return day.toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric', ...(year ? {year:'numeric'} : {})});
}

function assistantTimelineClock(ts){
  const at = new Date(ts);
  return assistantFriendlyClock(at.getHours() * 60 + at.getMinutes());
}

function assistantTimelineLength(minutes){
  return minutes >= 60 ? assistantQueryDurationText(minutes) : `${minutes} min`;
}

function assistantTimelineJoin(rows){
  // Labels carry commas ("Fri, Jan 15"), so three or more use semicolons.
  return rows.length < 2 ? rows.join('') : rows.length === 2 ? rows.join(' and ') : rows.join('; ');
}

// Lift the day or stretch of days out of the question. `side` says which way
// the words point when they only make sense in one direction.
function assistantTimelinePeriod(t, ctx){
  const base = assistantDayBase(ctx.now), add = n => assistantAddCalendarDays(base, n), monday = (new Date(base).getDay() + 6) % 7;
  const now = new Date(base), month = n => new Date(now.getFullYear(), now.getMonth() + n, 1).getTime();
  const N = `(?:${ASSISTANT_EVERYDAY_NUMBER}|(?:a )?couple(?: of)?|(?:a )?few)`, W = ASSISTANT_EVERYDAY_DAY, M = ASSISTANT_EVERYDAY_MONTH;
  const count = text => /couple/.test(text) ? 2 : /few/.test(text) ? 3 : assistantEverydayNumber(text);
  const span = (n, unit) => n * (/^week/.test(unit) ? 7 : /^month/.test(unit) ? 30 : 1);
  const lead = '(?:(?:in|for|over|during|within|across|on|from|of) )?';
  const forms = [
    [`(?:the )?(?:next|coming|upcoming|following) (${N}) (days?|weeks?|months?)|(?:the )?next fortnight`, m => {const n = m[1] ? span(count(m[1]), m[2]) : 14; return {from:base, to:add(n), side:'next', label:`in the next ${n === 14 && !/day/.test(m[2] || '') ? '2 weeks' : dayCount(n)}`};}],
    ['the (?:next|coming|upcoming|following) (week|month)', m => ({from:base, to:add(/week/.test(m[1]) ? 7 : 30), side:'next', label:`in the next ${/week/.test(m[1]) ? '7' : '30'} days`})],
    ['(?:the )?(?:last|past|previous) (' + N + ') (days?|weeks?|months?)', m => {const n = span(count(m[1]), m[2]); return {from:add(1 - n), to:add(1), side:'last', label:`in the last ${dayCount(n)}`};}],
    ['(?:the )?past (week|month|year)|the last (week|month|year)', m => {const n = {week:7, month:30, year:365}[m[1] || m[2]]; return {from:add(1 - n), to:add(1), side:'last', label:`in the last ${dayCount(n)}`};}],
    ['next week', () => ({from:add(7 - monday), to:add(14 - monday), side:'next', label:'next week'})],
    ['last week', () => ({from:add(-7 - monday), to:add(-monday), side:'last', label:'last week'})],
    ['(?:the )?(?:rest of (?:the|this) week|later this week)', () => ({from:base, to:add(7 - monday), side:'next', label:'this week'})],
    ['(?:this|the) week', () => ({from:add(-monday), to:add(7 - monday), label:'this week'})],
    ['next weekend', () => ({from:add(12 - monday), to:add(14 - monday), side:'next', label:'next weekend'})],
    ['last weekend', () => ({from:add(-2 - monday), to:add(-monday), side:'last', label:'last weekend'})],
    ['(?:this |this coming |the |over the )?weekend', () => ({from:add(5 - monday), to:add(7 - monday), label:'this weekend'})],
    ['next month', () => ({from:month(1), to:month(2), side:'next', label:'next month'})],
    ['last month', () => ({from:month(-1), to:month(0), side:'last', label:'last month'})],
    ['(?:the )?(?:rest of (?:the|this)|later this) month', () => ({from:base, to:month(1), side:'next', label:'this month'})],
    ['this month', () => ({from:month(0), to:month(1), label:'this month'})],
    ['this year', () => ({from:new Date(now.getFullYear(), 0, 1).getTime(), to:new Date(now.getFullYear() + 1, 0, 1).getTime(), label:'this year'})],
    ['last year', () => ({from:new Date(now.getFullYear() - 1, 0, 1).getTime(), to:new Date(now.getFullYear(), 0, 1).getTime(), side:'last', label:'last year'})],
    [`(?:last |this )?(${M})(?: (\\d{4}))?(?! (?:the )?\\d)`, m => {const index = ASSISTANT_MONTH_NAMES[m[1].replace('.', '')]; if(index == null)return null;
      return {monthIndex:index, year:m[2] ? Number(m[2]) : null};}],
    ['yesterday|last night|yesterday (?:morning|afternoon|evening)', () => ({from:add(-1), to:base, day:true, side:'last', label:'yesterday'})],
    ['(?:the )?day before yesterday', () => ({from:add(-2), to:add(-1), day:true, side:'last'})],
    [`last (${W})`, (m) => {const ts = assistantParseActionDates(`last ${m[1]}`, ctx.now, 'log')[0]; return ts == null ? null : {from:assistantDayBase(ts), day:true, side:'last'};}],
    [`(?:${N}|\\d+) days? ago`, m => {const n = count(m[0].replace(/ days? ago$/, '')); return n ? {from:add(-n), day:true, side:'last'} : null;}],
    [`(?:today|tonight|(?:later|this (?:morning|afternoon|evening)))`, () => ({from:base, day:true, label:'today'})],
    [`tomorrow(?: (?:morning|afternoon|evening|night))?`, () => ({from:add(1), day:true, side:'next', label:'tomorrow'})],
    [`(?:this |next |this coming )?(?:sun|mon|tues|wednes|thurs|fri|satur)day|(?:this |next )?(?:mon|tues?|weds?|thurs?|fri|sat|sun)`, m => ({text:m[0], day:true, weekday:!/^next/.test(m[0])})],
    [`(?:${ASSISTANT_EVERYDAY_DATE})(?! (?:time|one|day|session|entry|log|few|couple))`, m => ({text:m[0], day:true, dated:true})]
  ];
  for(const [source, read] of forms){
    const re = new RegExp(`(^| )${lead}(?:${source})(?=$| )(?!')`, 'u'), found = t.match(re);
    if(!found)continue;
    const whole = found[0].trim().replace(new RegExp(`^${lead}`), ''), own = whole.match(new RegExp(`^(?:${source})$`, 'u'));
    const period = own && read(own);
    if(!period)continue;
    const edge = t.slice(0, found.index).match(/(?:^| )(after|before)$/);
    if(edge)return {period:{...period, edge:edge[1]}, rest:`${t.slice(0, found.index).replace(/ ?(?:after|before)$/, '')} ${t.slice(found.index + found[0].length)}`.replace(/\s+/g, ' ').trim()};
    return {period, rest:`${t.slice(0, found.index)} ${t.slice(found.index + found[0].length)}`.replace(/\s+/g, ' ').trim()};
  }
  return {period:null, rest:t};
}

// A weekday, date or month name points ahead in a plan question and back in a
// history question.
function assistantTimelineSettle(period, past, ctx){
  if(!period)return null;
  const base = assistantDayBase(ctx.now), out = {...period};
  if(out.monthIndex != null){
    const now = new Date(base), shift = out.year != null ? out.year - now.getFullYear() : past ? out.monthIndex > now.getMonth() ? -1 : 0 : out.monthIndex < now.getMonth() ? 1 : 0;
    const year = now.getFullYear() + shift;
    out.from = new Date(year, out.monthIndex, 1).getTime();
    out.to = new Date(year, out.monthIndex + 1, 1).getTime();
    out.label = `in ${new Date(out.from).toLocaleDateString(undefined, {month:'long', ...(shift ? {year:'numeric'} : {})})}`;
    return out;
  }
  if(out.text){
    const ts = past ? assistantParseActionDates(out.text, ctx.now, 'log')[0] : assistantEverydayDateOrDay(out.text, ctx);
    if(ts == null)return null;
    out.from = assistantDayBase(ts);
  }
  if(out.day){out.to = assistantAddCalendarDays(out.from, 1); out.label = assistantTimelineLabel(out.from, ctx.now, past);}
  if(out.edge){
    const label = `${out.edge} ${out.label.replace(/^in the /, 'the ').replace(/^in /, '')}`;
    return out.edge === 'after' ? {from:out.to, to:past ? assistantAddCalendarDays(base, 1) : assistantAddCalendarDays(base, ASSISTANT_TIMELINE_DAYS), label, open:true} : {from:past ? 0 : base, to:out.from, label};
  }
  return out;
}

// ── reading the question ───────────────────────────────────────────────────
// Returns {answer}, {agenda:ask}, or null for wording this file does not own.
function assistantTimelineAsk(text, ctx, flags = {}){
  const {session, kind} = ctx, record = assistantFocusQuestionRecord(session);
  if(!record || !text)return null;
  const names = assistantEverydayAliases(ctx).map(assistantEverydayEscape).join('|');
  let t = text.replace(/\bmtg(s?)\b/g, 'meeting$1').replace(/^(?:any idea|do you know|do we know|i wonder|check|find out) (?=(?:when|what|which|how|if|is|did)\b)/, '')
    .replace(/^(?:tell me|show me|see|know|find out) (?=(?:when (?:is|are|was|were|did|do|does|will|am|i)|what|which|how)\b)/, '');
  if(names)t = t.replace(new RegExp(`(^| )(?:(?:the|my|our|this) )?(?:${names})(?:s|es|ing|ed)?(?: (?:habit|task|event))?(?= |$)`, 'gu'), '$1it');
  t = t.replace(/^how come (?:it's|it is|this is|this isn't|it isn't) (?:not )?/, 'why is it not ');
  t = t.replace(/^(?:show|tell) me when (it|this|that)(?:'s| is) (?=(?:on (?:my|the) |next|scheduled|planned|coming up|happening))/, 'when is $1 ').replace(/^(?:show me |tell me |see )?what i(?:'ve| have)? (?:logged|done|recorded)\b/, 'what have i logged');
  if(flags.question)t = t.replace(/^when$/, 'when is it');
  t = t.replace(/\b(today|tonight|tomorrow|(?:this|next|last) week(?:end)?|(?:sun|mon|tues|wednes|thurs|fri|satur)day)'s (agenda|schedule|plan|calendar|list|history|logs?)\b/, '$2 for $1')
    .replace(/ before (?:it's|it is|the) (?:due(?: date)?|deadline)$/, '').replace(/^when (?:did|have|do|are|will) you (?:schedul\w*|plac\w*|put(?:ting)?|plan\w*|book\w*) (?:it|this|that)\b/, 'when is it scheduled')
    .replace(/ (?:please|right now|by the way)$/, '').replace(/\s+/g, ' ').trim();

  // "And next week?" after one of these answers asks the same thing again.
  const before = session.answer?.timeline;
  if((flags.question || flags.also) && /^(?:what about |how about )?(?:the (?:one|time) )?before (?:that|it)$/.test(t))return assistantTimelinePast({mode:'before', nth:before?.mode === 'before' ? (before.nth || 1) + 1 : 1}, ctx);
  const again = before && (flags.question || flags.also || /^(?:what|how) about /.test(t)) && t.replace(/^(?:what|how) about /, '');
  if(again){
    if(/^(?:the (?:one|time) )?after (?:that|it)$|^(?:and )?then(?: what)?$|^the (?:next|following) one$/.test(again) && !before.past)return {agenda:{...before, mode:'nth', nth:before.mode === 'nth' ? before.nth + 1 : 2, period:null}};
    const next = assistantTimelinePeriod(again, ctx);
    if(next.period && !next.rest){
      const past = next.period.side ? next.period.side === 'last' : before.past, period = assistantTimelineSettle(next.period, past, ctx);
      if(period && past)return assistantTimelinePast({mode:before.past ? before.mode : 'list', period}, ctx);
      if(period)return {agenda:{mode:period.day ? 'day' : before.past || before.mode === 'next' || before.mode === 'nth' || before.mode === 'day' ? 'list' : before.mode, period}};
    }
  }

  // Two questions in one: "when did I last do this and when is it next".
  const both = t.split(/,? (?:and|&) (?=(?:when|what|which|how|is|did|will|do)(?:'s)? )/);
  if(both.length === 2){
    const parts = both.map(part => {const own = assistantTimelineAsk(part, ctx, {question:true}); if(own)return own; const read = assistantEverydayQuestion(part, ctx); return typeof read === 'string' ? {answer:read} : null;});
    if(parts.every(Boolean))return parts.every(part => part.answer) ? {answer:parts.map(part => part.answer).join(' ')} : {agenda:{parts}};
    return null;
  }

  const cut = assistantTimelinePeriod(t, ctx);
  let rest = cut.rest;
  // Only a question, or a bare label such as "next plan" or "last activity".
  const own = t.replace(/ (?:on|of|for|with|about) (?:it|this|that)$/, '');
  const bare = /^(?:(?:my|the|its|all|show|show me|list|see|give me|view|open) )*(?:(?:next|upcoming|future|last|latest|previous|recent|past|first|most recent)(?: [\w']+){0,8}|(?:log|completion|activity|recent) history|history|activity(?: log)?|logs?|plans|average (?:time|length|duration)|(?:oldest|earliest) (?:entry|log|one))$/.test(own)
    || /^(?:history|activity|logs|upcoming|agenda|total|count|times done)\b/.test(rest) && cut.period && !cut.period.day;
  const listing = /^(?:show|list|see|give|view)(?: me)? (?!(?:it|this|that)\b)/.test(t) && !/\b(?:more|every|each|all day)\b/.test(t) && /\b(?:days|dates|times|sessions|upcoming|history|logs?|activity|next|last|recent|plans|completions|entries|scheduled|planned)\b/.test(t);
  const alone = flags.question && /^(?:it)?$/.test(rest) && cut.period?.side === 'next' && !cut.period.day;
  const asks = alone || /^(?:when|when's|what|what's|whats|which|where|where's|how|why|anything)\b|^any (?:plans?|activity|history|logs?|entries|completions|sessions?|ones?|dates|it)\b|^(?:is|isn't|are|was|were|will|does|did|has|have|am|do|haven't|didn't|total|on average|at what)\b(?= (?:i|we|it|it's|this|that|these|the|my|there|any|anything|time|how|what|minutes|hours)\b)/.test(t);
  if(!asks && !listing && !bare)return null;
  // "Next week", "first thing in the morning" and "did it last week" tell, not ask.
  if(!asks && (!rest || /\bthing\b/.test(rest)) || /^did (?:it|this|that)\b(?! (?:happen|get))|^what if\b/.test(t))return null;
  if(bare && !asks && !listing && (cut.period?.day || /\b(?:is|are|was|should|be|on|at)\b/.test(rest.replace(/ on (?:it|this|that)$/, ''))))return null;
  // "When I do this…" and "do it Friday" are instructions, not questions.
  if(/^when (?:i|it|the|we)\b|^(?:do|have|show|see|list|view) (?:it|this|that)\b/.test(t))return null;
  if(/\b(?:due|deadline|have to|need|should|remind|reminders?|alarm|streak|score|mean|chip|strip|pace|gap|save|saved|change|weather)\b/.test(t))return null;
  if(/\b(?:sun|mon|tues|wednes|thurs|fri|satur)days\b/.test(t))return null;
  // How-to, "how am I doing", and "what if" have their own answers.
  if(/^how (?:do i (?!(?:usually|normally|typically|often)\b)|do (?:you|we)|does|can|to|am i|are|is it going|has it)\b/.test(t) || /\bif\b|\bhave (?:enough )?time\b|^what(?:'s| is) (?:the |an? |my )?(?:agenda|planner|calendar)$/.test(t))return null;
  // With no mention of this item, "what's on today" is about the whole day.
  if(/^what/.test(t) && !/\b(?:it|this|that|these|them)\b/.test(t) && assistantEverydayQuestion(text, ctx)?.schedule)return null;
  const three = rest.match(/\b(?:next|last|latest|recent|previous|past|first|upcoming|coming) (\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|few|couple(?: of)?|several) (?=[a-z])|\b(?:next|last) (few|couple|\d{1,2}|two|three|four|five)$/);
  const many = three ? {few:3, couple:2, several:5}[(three[1] || three[2]).split(' ')[0]] || assistantEverydayNumber(three[1] || three[2]) : 0;
  const words = rest.replace(/^(?:on average|at what) /, '').split(/[^\p{L}\p{N}']+/u).filter(Boolean);
  const known = word => ASSISTANT_TIMELINE_WORDS.has(word) || /ing$/.test(word) && [word.slice(0, -3), `${word.slice(0, -3)}e`].some(stem => ASSISTANT_TIMELINE_WORDS.has(stem));
  if(!words.every(word => known(word) || /^(?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|average|what|second)$/.test(word)))return null;
  const has = source => new RegExp(`\\b(?:${source})\\b`).test(rest);

  // Days a person set themselves. "Did I plan this" looks ahead, not back.
  const plans = has('plans?|planned|planning') && !/^(?:how|why)\b/.test(rest);
  const agenda = has('agenda|scheduled?|calendar|planner|placed|placement|slotted|booked|upcoming|future');
  const past = cut.period?.side ? cut.period.side === 'last'
    : plans || /^(?:has|have) (?:it|this|that|i) .*\b(?:scheduled|slotted|booked|placed)\b/.test(rest) || has('more|remaining') || /^how many (?:are |do i have )?left$/.test(rest) ? false
    : has('did|was|were|wasn\'t|didn\'t|have i|haven\'t|has|been|last|latest|previous|recent|recently|history|logs?|logged|recorded|activity|activities|active|lately|missed|miss|skipped|spent|spend|happened|before that|first|began|started|usually|normally|typically|mostly|ago|average|completed|finished|completions?|entries')
      || /^(?:total|count|times done)$/.test(rest) && Boolean(cut.period) || /^(?:oldest|earliest) (?:entry|log|one)$/.test(rest) || /^how often am i\b/.test(rest) || /^total\b/.test(rest) && has('time|minutes|hours') || /^how (?:much time|many (?:minutes|hours))$/.test(rest) || /^how (?:many|often)(?: (?:times|days|sessions|workouts|it))?$/.test(rest) && kind !== 'event';
  const period = assistantTimelineSettle(cut.period, past, ctx);
  if(cut.period && !period)return null;

  if(past){
    if(agenda && cut.period)return kind === 'event' ? assistantTimelinePast({mode:'list', period}, ctx)
      : {answer:`The agenda keeps today and the days ahead, not past days. ${assistantTimelinePast({mode:'list', period}, ctx).answer}`};
    if(/\bhow long (?:has it been|since|ago)|\bsince\b|\bago\b/.test(rest))return null;
    const mode = has('average (?:time|length|duration)') || /^how long (?:do|does|did)\b/.test(rest) && has('usually|normally|typically') ? 'typical'
      : has('miss|missed|skip|skipped') ? 'missed'
      : has('usually|normally|typically|mostly|most often') ? 'usual'
      : has('average') || /^how often am i\b/.test(rest) ? 'average'
      : /^how long have i been\b/.test(rest) || has('oldest|earliest') ? 'first'
      : has('how much time|how many (?:minutes|hours)|total time|time spent|total (?:minutes|hours)|how long (?:have i|did i) (?:spend|spent)') || /^(?:how much|total)\b/.test(rest) && has('time|minutes|hours') ? 'spent'
      : /^how long\b/.test(rest) ? 'length'
      : has('before that|time before|one before|second (?:to )?last') ? 'before'
      : has('first') || has('start|started|begin|began') && /^when\b/.test(rest) ? 'first'
      : has('what time|at what time') || /^what time/.test(rest) ? 'clock'
      : many || has('last few|(?:past|previous) (?:activity|activities|sessions|times|entries|logs|completions|workouts)|recent (?:ones|times|sessions|logs|completions|entries|activity|activities|history)') ? 'recent'
      : has('history|logs') && !period || /^what have i (?:logged|done|recorded)/.test(rest) && !period ? 'history'
      : /^(?:how (?:many|often)|total|count|times done)\b/.test(rest) ? 'count'
      : period ? (/^(?:did|have) i\b/.test(rest) && period.day && kind !== 'event' && assistantEverydayQuestion(text, ctx) ? '' : 'list')
      : /^(?:have|has) (?:i|it)\b.*\b(?:recently|lately)$|^(?:has|was) (?:it|this|that) (?:been|done|finished)\b|^(?:when )?last(?: done| time)?$|^when was (?:it|this|that) last\b/.test(rest) || has('last|latest') && has('log|entry') || has('last|latest|previous|recent') && (/^(?:when did i .* last$|what)\b/.test(rest) || kind === 'event' || has('activity|activities|entry|did i do|what did|session|one')) || kind === 'event' ? 'last' : '';
    if(!mode || mode === 'count' && !period)return null;
    // The established answers already cover plain counts for a day, week or month.
    if(mode === 'count' && /^how\b/.test(rest) && kind !== 'event' && period.monthIndex == null && !/year|weekend/.test(period.label))return null;
    return assistantTimelinePast({mode, period, many, yes:/^(?:did|have|was|has)\b/.test(rest), clock:/what time/.test(rest)}, ctx);
  }

  if(record.type === 'zero')return plans || agenda || has('next|happening') ? {answer:'This is a stop habit, so it never gets a slot on the agenda. It tracks clear days and slips.'} : null;
  if(/^(?:when|what day|how long)\b.*\b(?:back|returns?|returning)\b/.test(rest)){
    const until = record.snoozedUntil && ctx.now < record.snoozedUntil && record.snoozedUntil;
    return until ? {answer:`It’s snoozed until ${assistantTimelineLabel(until, ctx.now)}. Say “unsnooze it” to bring it back now.`} : {agenda:{mode:'next', period}};
  }
  if(kind === 'task' && record.dueDate != null && !agenda && !plans && /^how (?:many days|long)\b/.test(rest) && !has('next') && assistantEverydayQuestion(text, ctx))return null;
  if(!agenda && !plans && !cut.period && !/^when(?:'s| is| are|s)? (?:it|this|that)(?: on)?$|^when am i \w+ing it$|^(?:which|what) (?:day|days|date|dates) do i (?:have|do) (?:it|this|that)$|^when are (?:it|my it|the it) days$|^it$|^$/.test(rest) && !has('until|till|left|away|more|remaining|soonest|earliest|next|coming|happening|happen|soon|again|after that|doing|going|go|will|appear|put'))return null;
  if(/^why\b/.test(rest))return /\b(?:isn't|not|aren't|won't|no)\b/.test(rest) && kind !== 'event' ? {agenda:{mode:'why', period}} : null;
  if(/^what(?:'s| is| are)?\b/.test(rest) && /^what(?:'s| is)? (?:the|its|my) (?:schedule|calendar)$/.test(rest) && !cut.period)return null;
  // A plain "when is it" for an event or a dated task keeps its fuller answer.
  const simple = !cut.period && !many && !agenda && !plans && !has('after|again|until|till|soon|days|dates|times|long');
  if(simple && (kind === 'event' || record.dueDate != null && !has('next'))){
    const full = assistantEverydayQuestion(text, ctx) || assistantEverydayQuestion(t, ctx);
    if(full)return typeof full === 'string' ? {answer:full} : null;
  }
  const mode = plans && !period ? 'plan'
    : has('after (?:that|it)|(?:one|time) after') ? 'nth'
    : /^how (?:many|much)\b/.test(rest) && (has('until|till|away|before') || has('left') && has('days')) || has('how (?:soon|long|far)') ? 'until'
    : /^how (?:many|often)\b/.test(rest) ? 'count'
    : period?.day ? 'day'
    : many || period || has('days|dates|times|sessions|ones|upcoming|future|list') || /^(?:what|which) (?:day|date)/.test(rest) && agenda ? 'list' : 'next';
  return {agenda:{mode, period, many, planned:plans, nth:2, clock:/^(?:when|what time|at what)/.test(rest)}};
}

// ── days ahead ─────────────────────────────────────────────────────────────
// Home's own week is used only while it still matches the saved items; right
// after an edit it can be a moment behind. Days it does not cover come from the
// 14-day preview, built off the main thread like the week view does.
async function assistantTimelineDays(count){
  const data = load(), settings = sortSettings || loadSortSettings(), today = dayStart(Date.now()), days = new Map();
  const dirty = typeof homePlannerDirtyKey === 'function' ? homePlannerDirtyKey(data) : '';
  const add = week => {for(const day of week?.days || [])if(day.dayBase >= today && !days.has(dateKey(day.dayBase)))days.set(dateKey(day.dayBase), day);};
  const covered = n => Array.from({length:n}, (_, i) => dateKey(offsetCalendarDay(today, i))).every(key => days.has(key));
  add(_homeRenderedWeek && _optimizerHomeReadyDirtyKey === dirty ? _homeRenderedWeek : typeof cachedHomeAgenda === 'function' ? cachedHomeAgenda(data) : null);
  if(!covered(count)){
    const key = typeof weekViewHorizonKey === 'function' ? weekViewHorizonKey(data, dirty) : '';
    let week = key && _weekViewCache.get(key);
    if(!week && key && weekPreviewWorkerAvailable()){
      try{
        week = await Promise.race([weekPreviewRequest(data, settings, WEEK_VIEW_HORIZON, 'fast', dirty), new Promise((_, no) => setTimeout(() => no(new Error('slow preview')), 5000))]);
        rehydrateAgendaWeekHabits(week, data);
        weekViewCachePut(key, week);
      }catch(_){week = null;}
      // The week view owns this worker; leave none running for a chat answer.
      if(!weekSheetOpen() && !_weekPreviewRequests.size)terminateWeekPreviewWorker();
    }
    add(week);
    // Never read a day the preview left out as an empty day.
    if(!covered(count))add(buildWeekAgenda(data, settings, ASSISTANT_TIMELINE_DAYS, {skipDropAnnotation:true}));
  }
  return {data, days:[...days.values()].sort((a, b) => a.dayBase - b.dayBase).slice(0, ASSISTANT_TIMELINE_DAYS)};
}

function assistantTimelineEventSlots(record, from, to, now){
  const out = [];
  for(let day = from, i = 0; day < to && i < 800; i += 1, day = offsetCalendarDay(day, 1)){
    const row = appointmentOccurrence(record, dateKey(day));
    if(row && (now == null || row.end > now))out.push({day:dayStart(row.start), start:row.start, end:row.end});
  }
  return out;
}

async function assistantTimelineSlots(record, days){
  const now = Date.now(), today = dayStart(now);
  if(record.appointment)return assistantTimelineEventSlots(record, today, offsetCalendarDay(today, days), now);
  const agenda = await assistantTimelineDays(days), out = [];
  const logged = new Set(normalizeLogs(record.logs).filter(log => !isPlanLog(log)).map(logOccurrenceKey).filter(Boolean));
  for(const day of agenda.days)for(const row of day.timeline || []){
    const habit = row.h || agenda.data[row.i];
    if(row.kind !== 'fill' && row.kind !== 'scheduled' || habit?.hid !== record.hid || row.end <= now || row.occurrenceKey && logged.has(row.occurrenceKey))continue;
    out.push({day:day.dayBase, start:row.start, end:row.end});
  }
  return out.sort((a, b) => a.start - b.start);
}

// One line per day: "Fri, Jan 15 at 10am and 3pm".
function assistantTimelineLines(slots, now){
  const byDay = new Map();
  for(const slot of slots){const key = dateKey(slot.day); byDay.set(key, (byDay.get(key) || []).concat(slot));}
  return [...byDay.values()].map(rows => `${assistantTimelineLabel(rows[0].day, now)} at ${rows.map(row => assistantTimelineClock(row.start)).join(' and ')}`);
}

function assistantTimelineAbsent(record, day, now){
  const until = record.snoozedUntil && now < record.snoozedUntil ? record.snoozedUntil : null, label = assistantTimelineLabel(day, now);
  if(until && day < until)return `It’s snoozed until ${assistantTimelineLabel(until, now)}.`;
  if(record.appointment)return record.appointment.exceptions?.[dateKey(day)]?.cancelled ? 'That date is cancelled.' : '';
  if(record.type === 'task' && isTaskDone(record))return 'It’s already done.';
  if(habitHasSnoozedDate(record, day))return `You skipped ${label}. Say “don’t skip ${label}” to bring it back.`;
  if((record.allowedWeekdays || []).length && !record.allowedWeekdays.includes(new Date(day).getDay()))return `Its days are ${assistantFocusFormatWeekdays(record.allowedWeekdays)}.`;
  if((record.allowedMonthDays || []).length && !record.allowedMonthDays.includes(new Date(day).getDate()))return `Its dates are ${record.allowedMonthDays.map(monthOrdinal).join(', ')}.`;
  return '';
}

function assistantTimelineDue(record, now){
  return record.dueDate ? ` ${dayStart(record.dueDate) < dayStart(now) ? 'It was' : 'It’s'} due ${assistantTimelineLabel(record.dueDate, now, true)}.` : '';
}

function assistantTimelineNone(record, now){
  if(record.type === 'task' && isTaskDone(record))return `It’s already done${record.lastLog ? `, logged ${assistantTimelineLabel(record.lastLog, now, true)}` : ''}, so it isn’t on your agenda.`;
  if(record.appointment)return 'It has no upcoming date.';
  if(record.snoozedUntil && now < record.snoozedUntil)return `It’s snoozed until ${assistantTimelineLabel(record.snoozedUntil, now)}, so it isn’t on your agenda before then.`;
  const due = assistantTimelineDue(record, now);
  if(record.repeatMode === 'opportunity')return `It isn’t on your agenda in the next 2 weeks. It only shows up when its ${record.conditionTrigger === 'location' ? 'place' : 'weather'} condition matches.`;
  return `It isn’t on your agenda in the next 2 weeks.${due} To put it on a day, say for example “plan it for Friday”.`;
}

async function assistantTimelineAhead(ask, session){
  const record = assistantFocusQuestionRecord(session), now = Date.now(), today = dayStart(now), event = Boolean(record.appointment);
  const horizon = event ? 400 : ASSISTANT_TIMELINE_DAYS, end = offsetCalendarDay(today, horizon), period = ask.period;
  const label = ts => assistantTimelineLabel(ts, now), upper = text => text.charAt(0).toUpperCase() + text.slice(1);
  const last = label(offsetCalendarDay(end, -1));
  if(period && period.to <= today)return `${upper(period.label)} has passed. ${await assistantTimelineAhead({mode:'next'}, session)}`;
  if(period && period.from >= end)return `The agenda is worked out 2 weeks ahead, through ${last}, so I can’t see ${period.label.replace(/^in /, '')} yet.`;
  const wide = ask.mode !== 'next' && ask.mode !== 'until' && (!period || period.to > offsetCalendarDay(today, 7));
  let slots = await assistantTimelineSlots(record, wide || event ? horizon : 7);
  if(!slots.length && !wide && !event && !period)slots = await assistantTimelineSlots(record, horizon);
  const inside = period ? slots.filter(slot => slot.day >= period.from && slot.day < period.to) : slots;
  const first = slots[0], next = first ? `Next on your agenda: ${assistantTimelineLines([first], now)[0]}.` : '';
  const due = record.type === 'task' ? assistantTimelineDue(record, now) : '';
  const plans = event ? [] : planLogEntries(record.logs || []).filter(plan => logTime(plan) >= today).sort((a, b) => logTime(a) - logTime(b));
  const planText = plan => `${label(logTime(plan))}${planTimed(plan) ? ` at ${assistantTimelineClock(logTime(plan))}` : ''}`;
  const moves = event || !inside.some(slot => slot.day >= offsetCalendarDay(today, 7)) ? '' : ' Later days may still move.';
  const list = (rows, limit) => {
    const lines = assistantTimelineLines(rows, now), shown = lines.slice(0, limit);
    return `${assistantTimelineJoin(shown)}${lines.length > shown.length ? `; and ${lines.length - shown.length} more through ${label(rows[rows.length - 1].day)}` : ''}`;
  };

  if(ask.mode === 'plan'){
    if(event)return next.replace('Next on your agenda', 'Next') || assistantTimelineNone(record, now);
    if(plans.length)return `${plans.length > 1 ? 'Your plans' : 'Next planned'}: ${assistantTimelineJoin(plans.slice(0, 6).map(planText))}.${first && dateKey(first.day) !== dateKey(logTime(plans[0])) && first.day < logTime(plans[0]) ? ` ${next}` : ''}${due}`;
    return `No upcoming plan that you set yourself. ${next || assistantTimelineNone(record, now)}${next ? due : ''}`;
  }
  if(ask.mode === 'day'){
    const plan = !event && planLogForDay(record, dateKey(period.from));
    if(inside.length)return `Yes, ${assistantTimelineLines(inside, now)[0]}.${plan ? ' You planned that day.' : ''}${moves}`.replace(/^Yes, (.)/, (all, c) => ask.clock ? c.toUpperCase() : all);
    if(plan)return `Planned for ${planText(plan)}, but the agenda has no slot for it yet. ${assistantTimelineAbsent(record, period.from, now)}`.trim();
    const doneToday = period.from === today && actualLogs(record.logs || []).some(ts => dateKey(ts) === dateKey(today));
    return `${ask.planned && !doneToday ? `Not planned for ${period.label}, and it isn’t` : doneToday ? 'Already logged today, and nothing more is' : 'No, it isn’t'} on your agenda ${ask.planned && !doneToday ? 'that day' : /^(?:today|tomorrow)$/.test(period.label) ? period.label : `for ${period.label}`}. ${assistantTimelineAbsent(record, period.from, now)} ${next || (record.snoozedUntil > now ? '' : assistantTimelineNone(record, now))}`.replace(/\s+/g, ' ').trim();
  }
  if(ask.mode === 'why'){
    const day = period?.from ?? today, there = slots.filter(slot => slot.day === day);
    if(there.length)return `It is on your agenda: ${assistantTimelineLines(there, now)[0]}.`;
    const reason = assistantTimelineAbsent(record, day, now);
    if(reason)return `${reason} ${record.snoozedUntil > now ? '' : next}`.trim();
    if(day === today && !next)return assistantFocusPlannerWhyAnswer(session);
    return `Nothing in its settings blocks ${label(day)}. The planner spaces it out by its rhythm${record.type === 'task' ? ' or due date' : ''} and your free time. ${next || assistantTimelineNone(record, now)}`;
  }
  if(!slots.length)return assistantTimelineNone(record, now);
  if(ask.mode === 'until'){
    const days = Math.round((dayStart(first.day) - today) / 86400000);
    return `${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`}: ${assistantTimelineLines([first], now)[0]}.`.replace(/^(Today|Tomorrow): \w+ at/, '$1 at');
  }
  if(ask.mode === 'nth'){
    const lines = assistantTimelineLines(slots, now), row = lines[(ask.nth || 2) - 1];
    return row ? `After that: ${row}.` : `Only ${lines.length === 1 ? 'one day is' : `${lines.length} days are`} on your agenda in the next 2 weeks: ${assistantTimelineJoin(lines)}.`;
  }
  if(ask.mode === 'next')return `${next}${due}`;
  const where = period?.label || 'in the next 2 weeks', cut = period && !event && period.to > end ? ` I can see through ${last}.` : '';
  if(!inside.length)return `It isn’t on your agenda ${where}.${cut} ${next}`;
  if(period?.open)return `${upper(period.label)}: ${list(inside, 3)}.${moves}`;
  // An event with a last date can say how many are left; an endless one cannot.
  const ends = event && (record.appointment.until || record.appointment.repeat === 'once');
  if(ask.mode === 'count' && !period && ends)return `${inside.length} left: ${list(inside, 7)}.`;
  const rows = period || ask.many ? inside : inside.filter(slot => slot.day < offsetCalendarDay(today, ask.mode === 'count' ? ASSISTANT_TIMELINE_DAYS : 60));
  if(!rows.length)return `It isn’t on your agenda ${where}. ${next}`;
  if(ask.mode === 'count')return `${rows.length} time${rows.length === 1 ? '' : 's'} ${where}: ${list(rows, 7)}.${cut}${moves}`;
  if(ask.many){
    const lines = assistantTimelineLines(rows, now).slice(0, ask.many);
    return `Next ${lines.length > 1 ? lines.length : 'one'}: ${assistantTimelineJoin(lines)}.${lines.length < ask.many ? ` That is all of them ${event ? 'so far' : 'in the next 2 weeks'}.` : ''}`;
  }
  const span = Math.min(period ? period.to : end, end), from = Math.max(period ? period.from : today, today);
  const total = Math.round((span - from) / 86400000), different = new Set(rows.map(row => dateKey(row.day))).size;
  if(different === total && total > 4)return `Every day through ${label(offsetCalendarDay(span, -1))}. ${next}${cut}${moves}`;
  return `On your agenda ${event && !period ? 'next' : where}: ${list(rows, 8)}.${cut}${due}${moves}`;
}

async function assistantFocusAnswerTimeline(session, ask){
  const revision = session.requestRevision;
  const parts = ask.parts || [{agenda:ask}], text = [];
  for(const part of parts)text.push(part.answer || await assistantTimelineAhead(part.agenda, session));
  if(!assistantFocusAlive(session) || revision !== session.requestRevision)return {type:'focus', cancelled:true, session};
  if(session.changes.length || (session.itemActions || []).some(row => row.ready))text.push('Your unsaved changes aren’t counted yet.');
  session.answer = {text:text.join(' '), kind:'schedule', ...(ask.parts ? {} : {timeline:ask})};
  session.thinkingSteps = [];
  return {type:'focus', session, html:assistantFocusReviewHtml(session)};
}

// ── days behind ────────────────────────────────────────────────────────────
function assistantTimelinePast(ask, ctx){
  const text = assistantTimelineBehind(ask, ctx);
  return text ? {answer:text, timeline:{...ask, past:true}} : null;
}

function assistantTimelineBehind(ask, ctx){
  const {session, kind} = ctx, record = assistantFocusQuestionRecord(session), now = Date.now(), today = dayStart(now), period = ask.period;
  const label = ts => assistantTimelineLabel(ts, now, true), upper = text => text.charAt(0).toUpperCase() + text.slice(1);
  if(kind === 'event'){
    const start = record.appointment ? dayStart(new Date(`${record.appointment.startDate}T12:00:00`).getTime()) : today;
    const from = Math.max(start, period ? period.from : offsetCalendarDay(today, -400));
    const held = assistantTimelineEventSlots(record, from, Math.min(period ? period.to : offsetCalendarDay(today, 1), offsetCalendarDay(today, 1))).filter(row => row.start <= now);
    const line = row => `${label(row.day)} at ${assistantTimelineClock(row.start)}`;
    const note = 'Events aren’t logged, so this is from its dates.';
    if(!held.length)return period ? `It had no date ${period.day && !/^(?:today|yesterday)$/.test(period.label) ? `on ${period.label}` : period.label}.` : 'It hasn’t happened yet.';
    if(ask.mode === 'first')return `The first one was ${line(held[0])}.`;
    if(ask.mode === 'before')return held.length > 1 ? `Before that: ${line(held[held.length - 2])}.` : 'There was none before that.';
    if(ask.mode === 'count')return `${held.length} so far ${period.label}. ${note}`;
    if(ask.mode === 'last')return `The last one was ${line(held[held.length - 1])}.`;
    if(!['list', 'recent', 'history'].includes(ask.mode))return note;
    if(period?.day)return `${ask.yes ? 'Yes, ' : 'It was '}${held.map(line).join(' and ')}.`;
    const rows = held.slice(period && !ask.many ? -8 : -(ask.many || 5)).reverse();
    return `${period ? upper(period.label) : 'Most recent'}: ${assistantTimelineJoin(rows.map(line))}. ${note}`;
  }
  const slip = record.type === 'zero', all = normalizeLogs(record.logs).filter(log => !isPlanLog(log) && logTime(log) <= now).map(log => ({ts:logTime(log), minutes:logMinutes(log), note:logNote(log), value:typeof log === 'object' ? log.value : null})).sort((a, b) => a.ts - b.ts);
  if(!all.length)return kind === 'task' ? 'Nothing is logged yet. It’s still open.' : slip ? 'No slips logged so far.' : 'Nothing is logged yet.';
  const rows = period ? all.filter(row => row.ts >= period.from && row.ts < period.to) : all, last = all[all.length - 1];
  const line = row => `${label(row.ts)} at ${assistantTimelineClock(row.ts)}${row.minutes ? ` (${assistantTimelineLength(row.minutes)})` : ''}`;
  const times = n => `${n} time${n === 1 ? '' : 's'}`, list = items => assistantTimelineJoin(items.map(line));
  const where = period?.label || '', on = period?.day && !/^(?:today|yesterday)$/.test(where) ? `on ${where}` : where;
  const none = `Nothing is logged ${/^(?:in|on) /.test(on) ? 'for ' + on.replace(/^(?:in|on) (?!the )/, '').replace(/^in the/, 'the') : `for ${on}`}. The last one was ${label(last.ts)}.`;

  switch(ask.mode){
    case 'last':return `${slip ? 'The last slip was' : record.type === 'reduce' ? 'The last one was' : 'Last done'} ${line(last)}.${last.value != null ? ` Value: ${last.value}.` : ''}${last.note ? ` Note: “${last.note}”.` : ''}`;
    case 'before':{const row = all[all.length - 1 - (ask.nth || 1)]; return row ? `Before that: ${line(row)}.` : all.length > 1 ? `There is nothing before ${label(all[0].ts)}.` : `There is only one entry, from ${label(last.ts)}.`;}
    case 'first':return `The first entry is from ${line(all[0])}. ${all.length > 1 ? `There are ${all.length} in total.` : 'It is the only one.'}`;
    case 'recent':{
      const some = rows.slice(-(ask.many || 5)).reverse();
      return some.length ? `Last ${some.length > 1 ? some.length : 'one'}: ${list(some)}.${ask.many && some.length < ask.many ? ' That is all of them.' : ''}` : none;
    }
    case 'history':{
      const facts = assistantEverydayQuestion('stats', ctx);
      return `Recent: ${list(all.slice(-5).reverse())}.${kind !== 'task' && typeof facts === 'string' ? ` ${facts.replace(/^Last done [^.]*\. /, '')}` : ''}`;
    }
    case 'list':{
      if(!rows.length)return ask.yes ? `No. ${none}` : none;
      if(period.day)return `${ask.yes ? 'Yes, l' : 'L'}ogged ${on} at ${rows.map(row => `${assistantTimelineClock(row.ts)}${row.minutes ? ` (${assistantTimelineLength(row.minutes)})` : ''}`).join(' and ')}.`;
      const byDay = [...rows].reverse();
      return `${ask.yes ? 'Yes, ' : ''}${times(rows.length)} ${on}: ${list(byDay.slice(0, 8))}${rows.length > 8 ? `; and ${rows.length - 8} more` : ''}.`;
    }
    case 'count':return rows.length ? `${rows.length} completion${rows.length === 1 ? '' : 's'} ${on}.` : `No completions ${on}.`;
    case 'clock':{
      const row = rows[rows.length - 1];
      return row ? `The log says ${rows.map(item => assistantTimelineClock(item.ts)).slice(period ? 0 : -1).join(' and ')} ${period ? on : label(row.ts)}.` : none;
    }
    case 'length':{
      const row = rows[rows.length - 1];
      if(!row)return none;
      return row.minutes ? `${assistantTimelineLength(row.minutes)}, ${label(row.ts)}.` : `No length was recorded ${label(row.ts)}. It’s planned at ${assistantTimelineLength(record.durationMinutes || 30)}.`;
    }
    case 'spent':{
      if(!rows.length)return none;
      const timed = rows.filter(row => row.minutes), sum = timed.reduce((total, row) => total + row.minutes, 0), missing = rows.length - timed.length;
      if(!timed.length)return `${times(rows.length)}${on ? ` ${on}` : ' in total'}, but no lengths were recorded. At ${assistantTimelineLength(record.durationMinutes || 30)} each that would be about ${assistantTimelineLength((record.durationMinutes || 30) * rows.length)}.`;
      return `${assistantTimelineLength(sum)} recorded${on ? ` ${on}` : ' in total'}, over ${times(timed.length)}.${missing ? ` ${missing} more ${missing === 1 ? 'entry has' : 'entries have'} no length.` : ''}`;
    }
    case 'typical':{
      const timed = all.filter(row => row.minutes), planned = `It’s planned at ${assistantTimelineLength(record.durationMinutes || 30)}.`;
      return timed.length ? `About ${assistantTimelineLength(Math.round(timed.reduce((total, row) => total + row.minutes, 0) / timed.length))} on average, over ${timed.length} ${timed.length === 1 ? 'entry' : 'entries'} with a recorded length. ${planned}` : `No lengths are recorded yet. ${planned}`;
    }
    case 'average':{
      const recent = all.filter(row => row.ts >= offsetCalendarDay(today, -29)).length, gap = avgInterval(record.logs);
      const rhythm = kind === 'habit' && assistantFocusRhythmText(record);
      return `${times(recent)} in the last 30 days${all.length > 1 && Number.isFinite(gap) ? `, and about ${dayCount(gap)} between entries overall` : ''}.${rhythm ? ` It’s set to ${rhythm}.` : ''}`;
    }
    case 'usual':{
      if(all.length < 3)return 'There aren’t enough entries yet to see a pattern.';
      const recent = all.slice(-60), days = new Map(), parts = new Map();
      for(const row of recent){
        const at = new Date(row.ts), hour = at.getHours(), part = hour < 5 || hour >= 21 ? 'at night' : hour < 12 ? 'in the morning' : hour < 17 ? 'in the afternoon' : 'in the evening';
        days.set(at.getDay(), (days.get(at.getDay()) || 0) + 1);
        parts.set(part, (parts.get(part) || 0) + 1);
      }
      const top = [...parts].sort((a, b) => b[1] - a[1])[0], best = [...days].sort((a, b) => b[1] - a[1]), lead = best.filter(row => row[1] === best[0][1]);
      const day = lead.length <= 2 && best[0][1] > 1 ? `Most often on ${lead.map(row => `${ASSISTANT_EVERYDAY_WEEKDAYS[row[0]]}s`).join(' and ')} (${best[0][1]} of ${recent.length}${lead.length > 1 ? ' each' : ''})` : 'No day stands out';
      const inPart = recent.map(row => new Date(row.ts)).map(at => at.getHours() * 60 + at.getMinutes()).sort((a, b) => a - b), middle = inPart[Math.floor(inPart.length / 2)];
      const time = `Usually ${top[0]} (${top[1]} of ${recent.length})${top[1] > recent.length / 2 ? `, around ${assistantFriendlyClock(Math.round(middle / 30) * 30 % 1440)}` : ''}`;
      return ask.clock ? `${time}. ${day}.` : `${day}. ${time}.`;
    }
    case 'missed':{
      if(record.type !== 'keepup' || kind === 'task')return null;
      const from = period ? period.from : offsetCalendarDay(today, -7), to = Math.min(period ? period.to : today, today), span = period ? on : 'in the last 7 days';
      const allowed = record.allowedWeekdays || [], parts = rhythmParts(record.target);
      // Only a daily rhythm, or one that uses every allowed day, has days to miss.
      const every = record.target <= 1 || allowed.length && parts.days === 7 && parts.times >= allowed.length;
      if(!every)return `It has no fixed days to miss: its rhythm is ${assistantFocusRhythmText(record) || 'not set'}. You did it ${times(rows.filter(row => row.ts >= from).length)} ${span}.`;
      const missed = [], start = Math.max(from, dayStart(all[0].ts));
      for(let day = start; day < to; day = offsetCalendarDay(day, 1))
        if((!allowed.length || allowed.includes(new Date(day).getDay())) && !habitHasSnoozedDate(record, day) && !all.some(row => dateKey(row.ts) === dateKey(day)))missed.push(label(day));
      return missed.length ? `${missed.length} day${missed.length === 1 ? '' : 's'} without a log ${span}: ${assistantTimelineJoin(missed.slice(0, 8))}${missed.length > 8 ? `; and ${missed.length - 8} more` : ''}.` : start >= to && to > from && dayStart(all[0].ts) >= to ? `Nothing to count ${span}: the first entry is from ${label(all[0].ts)}.` : `No missed days ${span}.${start > from ? ` Counted from the first entry, ${label(all[0].ts)}.` : ''}`;
    }
  }
  return null;
}
