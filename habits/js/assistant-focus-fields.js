// One baseline + field proposals for both Add and Edit. Retrieval nominates jobs;
// only grounded model output can supply a value. All inference uses the same
// three leased runtimes, including embeddings and coverage checks.
const ASSISTANT_FIELD_SEARCH = {
  name:'detail-habit-message', kind:'detail-type-seg', habitKind:'detail-mode-seg', emoji:'detail-emoji', emojiBgColor:'detail-emoji-bg', priority:'detail-priority-seg',
  frequency:'detail-frequency-presets', repeatMode:'detail-frequency-presets', conditionTrigger:'detail-condition-trigger', conditionRadiusM:'detail-condition-radius',
  dueDate:'detail-due-date', dueTime:'detail-due-time', hardDue:'detail-due-date', planByDate:'detail-due-date', earlyWindowDays:'detail-early-window', delayAllowanceDays:'detail-delay-allowance',
  allowedWeekdays:'detail-weekday-chips', preferredWeekdays:'detail-preferred-weekday-chips', allowedMonthDays:'detail-monthday-toggle', preferredMonthDays:'detail-preferred-monthday-toggle',
  allowedOrdinalWeekdays:'detail-ordinal-rules', preferredOrdinalWeekdays:'detail-preferred-ordinal-rules',
  allowedWindow:'detail-allowed-time-row', preferredWindow:'detail-preferred-time-row', allowedTimeFixedStart:'detail-time-kind',
  tapStartsSession:'detail-tap-session', durationMinutes:'detail-duration', breakable:'detail-breakable', minChunkMinutes:'detail-min-chunk', minGapMinutes:'detail-min-gap', timerAutoStopMinutes:'detail-timer-auto-stop', autoMarkMinutes:'detail-auto-mark', trackValue:'detail-track-value',
  autoCompleteOnVisit:'detail-auto-visit', places:'detail-places-label', anywhereAllowed:'detail-places-label', locationPrefs:'detail-place-chips', weatherProfile:'detail-weather-profile', weatherRules:'detail-weather-profile', showWeather:'detail-show-weather', showWeatherAtLocation:'detail-show-weather-location', weatherLocationId:'detail-weather-location',
  scheduleOptions:'detail-habit-option-add', scheduleLinks:'detail-schedule-link-add', topics:'detail-topic-chips', pinned:'detail-pinned', snoozedUntil:'detail-snooze', sharedDisplay:'detail-shared-display', links:'detail-link-add'
};
// Signals select original-text windows, never executable values. Broader shared
// aliases and embeddings supply additional candidates beyond these strong cues.
const ASSISTANT_FIELD_TEXT_INSTRUCTIONS = {
  name:{signal:/\b(?:rename|named?|called|title|call (?:it|this|that))\b/i,
    prefix:/^(?:(?:name|title)\s+(?:should be|is)|(?:rename|name|title)(?:\s+(?:it|this|that))?(?:\s+(?:to|as))?|call\s+(?:it|this|that)(?:\s+(?:to|as))?|called|named)\s*:?\s*/i},
  topics:{signal:/\b(?:topics?|tags?|categor\w*|label (?:it|this|that)|assign\s+(?:it|this|that)\s+to|(?:put|file|group)\s+(?:it\s+|this\s+|that\s+)?(?:under|into|in))\b/i,
    prefix:/^(?:(?:(?:add|use|set|with)\s+)?(?:topics?|tags?|categor(?:y|ies))(?:\s+(?:it|this|that|as|to))?|(?:put|file|group|categorize|categorise)(?:\s+(?:it|this|that))?\s+(?:under|into|in)|assign\s+(?:it|this|that)\s+to(?:\s+the)?)\s*:?\s*/i}
};
// Literal names and references must retain words such as "Please" or "Instead".
// Structured values may shed conversational framing, never semantic modifiers.
const ASSISTANT_FIELD_LITERAL_VALUES = new Set(['name','topics','places','locationPrefs','weatherProfile','weatherLocationId','links','scheduleLinks','scheduleOptions']);
// Explicit setting assignments own their values, even when the value has the
// wrong unit. Retrieval must not reinterpret "duration: three times a week"
// as permission to change frequency. This is field validation, not item routing.
const ASSISTANT_FIELD_ASSIGNMENT_ALIASES = {
  durationMinutes:'duration|session length', frequency:'frequency|rhythm|how often',
  minChunkMinutes:'minimum chunk|chunk length', minGapMinutes:'minimum gap|gap',
  timerAutoStopMinutes:'timer target|timer auto stop', autoMarkMinutes:'automatic completion|auto.?mark'
};
const ASSISTANT_FIELD_ASSIGNMENTS = [...ASSISTANT_FOCUS_FIELDS.filter(field=>!['timesPerPeriod','periodDays','exceptionCancelled','snoozedDates'].includes(field.id)),{id:'frequency',label:'Frequency'}]
  .filter(field=>!ASSISTANT_FIELD_LITERAL_VALUES.has(field.id))
  .map(field=>({...field,pattern:new RegExp(`\\b(?:${ASSISTANT_FIELD_ASSIGNMENT_ALIASES[field.id]||field.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')})\\s*(?:(?:to|is|of)\\b\\s*|[:=]\\s*|(?=\\d))`,'i')}));
const ASSISTANT_FIELD_CLOCK_VALUE = /^(?:(?:at|start(?:s|ing)?(?: at)?|time)\s+)?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\d{1,2}:\d{2}\b|noon\b|midnight\b)/i;
// Complete temporal expressions are shared boundary metadata. A window owns
// both endpoints and every anchor offset; none of those quantities is effort.
const ASSISTANT_FIELD_ANCHOR_QUAL = `(?:(?:(?:early\\s+)?morning|afternoon|midday|evening|night(?:time)?)\\s+)?`;
const ASSISTANT_FIELD_ENDPOINT = `(?:(?:${assistantSpokenQuantitySource()})\\s+(?:before|after)\\s+)?${ASSISTANT_FIELD_ANCHOR_QUAL}(?:${ASSISTANT_ANCHOR_WORD}|midnight|(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+(?:o['’]?\\s*clock|oh\\s+clock)\\s*(?:[ap]\\.?m\\.?|in the (?:morning|afternoon|evening)|at night)|\\d{1,2}(?::\\d{2}(?:\\s*[ap]\\.?m\\.?)?|\\s*[ap]\\.?m\\.?))`;
const ASSISTANT_FIELD_BARE_HOUR = `(?:\\d{1,2}(?::\\d{2})?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\\s+(?:o['’]?\\s*clock|oh\\s+clock))?`;
const ASSISTANT_FIELD_RANGE = `(?:${ASSISTANT_FIELD_ENDPOINT}(?:\\s*(?:plus|minus|[+−])\\s*(?:${assistantSpokenQuantitySource()}))?\\s*(?:to|until|till|through|[–-])\\s*(?:${ASSISTANT_FIELD_ENDPOINT}|${ASSISTANT_FIELD_BARE_HOUR}\\b)|${ASSISTANT_FIELD_BARE_HOUR}\\s+(?:to|until|till|through|[–-])\\s+${ASSISTANT_FIELD_BARE_HOUR}\\s*(?:[ap]\\.?m\\.?|in the (?:morning|afternoon|evening)|at night))`;
const ASSISTANT_FIELD_OFFSET = `(?:(?:${assistantSpokenQuantitySource()})\\s+(?:before|after)\\s+${ASSISTANT_FIELD_ANCHOR_QUAL}(?:${ASSISTANT_ANCHOR_WORD})|(?:${ASSISTANT_ANCHOR_WORD})\\s*(?:plus|minus|[+−-])\\s*(?:${assistantSpokenQuantitySource()}))`;
// Prepositional objects of "at"/"in" that denote time or non-spatial idioms
// rather than physical places ("at night", "at any time", "in the morning").
const ASSISTANT_FIELD_TEMPORAL_OBJECT = new RegExp(`^(?:the\\s+)?(?:(?:early\\s+)?morning|afternoon|midday|evening|night(?:time|s)?|overnight|daytime|noon|midnight|any\\s*time|all\\s+(?:times?|hours?|days?)|${ASSISTANT_ANCHOR_WORD}|\\d+(?:\\.\\d+)?|(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter)\\s+(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|past|to|go|sitting|session|pass)|once|all|general|advance|total|order|case|fact|particular|full|least|most|first|last|minimum|smallest|maximum|chunks?|blocks?|pieces?|parts?|sessions?|sittings?|batches?|stages?|steps?|segments?|increments?|intervals?|a\\s+single\\s+(?:go|sitting|session)|silence|quiet|background|start|end)\\b`,'i');
const ASSISTANT_FIELD_UNMENTIONED_ALLOWED = new Set(['name','frequency','durationMinutes','dueDate','dueTime','appointmentStartDate','appointmentStartMinute','weatherProfile']);
const ASSISTANT_FIELD_LENGTHS = new Set(['minChunkMinutes','minGapMinutes','durationMinutes','exceptionDuration','timerAutoStopMinutes','autoMarkMinutes']);
const ASSISTANT_FIELD_EFFORT_CACHE = new Map();
const ASSISTANT_FIELD_WEEKDAY_CACHE = new Map();
const ASSISTANT_FIELD_MONTHDAY_CACHE = new Map();
const ASSISTANT_FIELD_ORDINAL_CACHE = new Map();
function assistantFieldTypoText(text){
  return typeof assistantNormalizeVoiceTypos === 'function' ? assistantNormalizeVoiceTypos(text) : String(text || '');
}
function assistantFieldMemo(cache, key, fn){
  if(cache.has(key))return cache.get(key);
  const val = fn(key);
  if(key.length <= 2000){
    if(cache.size >= 128)cache.delete(cache.keys().next().value);
    cache.set(key, val);
  }
  return val;
}
function assistantFieldCachedWeekdays(text){
  return assistantFieldMemo(ASSISTANT_FIELD_WEEKDAY_CACHE, String(text || ''), assistantParseWeekdaySet);
}
function assistantFieldCachedMonthDays(text){
  return assistantFieldMemo(ASSISTANT_FIELD_MONTHDAY_CACHE, String(text || ''), assistantParseMonthDaySet);
}
function assistantFieldCachedOrdinalWeekdays(text){
  return assistantFieldMemo(ASSISTANT_FIELD_ORDINAL_CACHE, String(text || ''), assistantParseOrdinalWeekdays);
}
const ASSISTANT_FIELD_DROP_CUE = `(?:drop\\s+(?:warning|alarm|alert|notif\\w*)|(?:about|going)\\s+to\\s+(?:be\\s+)?drop(?:ped)?|(?:before|when|if)\\s+(?:(?:it|this|that|they)(?:['’]s|['’]re|\\s+(?:is|are))?\\s+)?(?:(?:about|going)\\s+to\\s+)?(?:(?:be\\s+)?drop(?:s|ped|ping)?|not\\s+fit|may\\s+not\\s+fit|won['’]?t\\s+fit|doesn['’]?t\\s+fit|don['’]?t\\s+fit)|before\\s+dropping)`;
const ASSISTANT_FIELD_SIGNALS = {
  name:ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.signal,
  kind:/\b(?:convert|turn|change|make|want)\b.{0,24}\b(?:habit|task)\b|\bthis (?:is|should be) a (?:habit|task)\b/i,
  habitKind:/\b(?:build(?:ing)?|limit(?:ing)?|reduce|stop|cut down on|do less of)\b/i,
  emoji:/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3|\b(?:emoji|icon)\b/iu,
  emojiBgColor:/\b(?:colou?r|red|blue|green|purple|orange|yellow|pink)\b|\b(?:set|change|use) (?:the |a )?background\b/i,
  priority:/\b(?:(?:high|low|normal|medium|important)\s+priority|prior(?:it|t)y|importance(?: level)?|p[0-5]|urgent|critical|someday|important)\b/i,
  frequency:new RegExp(`\\b(?:frequency|rhythm|how often|(?<!grace\\s+)period(?:\\s+length)?|cycle(?:\\s+length)?|times\\s+per\\s+period|every|each(?=\\s+(?:(?:${assistantIntegerSource()}|${assistantOrdinalSource()}|other)\\s+)?(?:days?|weeks?|fortnights?)\\b)|daily|weekly|fortnightly|biweekly|once|twice|thrice|(?:${assistantIntegerSource()})\\s*(?:x|times?|sessions?|occurrences?|repetitions?)|(?:${assistantIntegerSource()})\\s*\\/\\s*(?:days?|weeks?|wk)|(?:${assistantIntegerSource()})\\s*(?:x|times?|sessions?)?\\s+(?:a|per|in|every|each)\\s+(?:days?|weeks?|fortnights?)\\b)\\b`,'i'),
  repeatMode:/\b(?:opportun(?:it\w*|istic)|routine|rootine|roteen|when (?:it fits|conditions|the chance)|regular rhythm)\b/i,
  conditionTrigger:/\b(?:trigger|nearby|proximity|only when (?:the weather matches|[^,;]*\bnear a place)|only when[^,;]*\bat a location)\b/i,
  conditionRadiusM:/\b(?:radius|(?:kilo)?meters?|(?:kilo)?metres?)\b/i,
  dueDate:new RegExp(`\\b(?:due|(?:do|dew)\\s+date|deadline|(?:plan|do|finish(?:ed)?)(?: (?:this|it))? by|plan (?:this |it )?for|tomorrow|today|next (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|this weekend|end of (?:the |this |next )?(?:week|month)|(?:a|an|${assistantIntegerSource()})\\s+(?:days?|weeks?|months?|years?)\\s+(?:later|earlier)|in\\s+(?:a|an|${assistantIntegerSource()})\\s+(?:days?|weeks?|months?|years?)|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4})\\b`,'i'),
  dueTime:/\b(?:start (?:time|clock)|(?:do|dew) time|(?:change|set) (?:the )?time|\d{1,2}\.\d{2}\s*[ap]m|(?:at|start(?:ing)?(?: at)?|by)\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|noon|midnight|half past|quarter (?:past|to)))\b/i,
  hardDue:/\b(?:hard|strict|firm|non[ -]negotiable|must finish|no delay|cannot slip|(?:not|never) allow[^,;]*\bslip|(?:soft|flexible) (?:due date|deadline))\b/i,
  planByDate:/\b(?:(?:do|finish|plan(?:ned)?)(?: (?:this|it)(?: habit)?)? by|plan-by|planning target date)\b/i,
  earlyWindowDays:new RegExp(`\\b(?:early|in advance|ahead of time)\\b|\\b(?<!(?:every|each)\\s+(?:other\\s+)?)(?:days?|weeks?)\\s+(?:earlier|before(?!\\s+(?:\\d|${ASSISTANT_FIELD_ANCHOR_QUAL}(?:${ASSISTANT_ANCHOR_WORD}|noon|midnight))))\\b`,'i'),
  delayAllowanceDays:/\b(?:late|lateness|delay|postpone|slip|grace period)\b|\bdays? after (?:its|the) target\b/i,
  allowedWeekdays:new RegExp(`\\b(?:all (?:the |seven |7 )?days(?: of the week)?|all week(?: long)?|(?:every|each) (?:single )?day of the week|workdays?|weekdays?|weakdays?|weak\\s+days?|week\\s+days?|weekends?|weakends?|weak\\s+ends?|week\\s+ends?|(?:${ASSISTANT_WEEKDAY_TOKEN})s?|any day(?: of the week)?)\\b`,'i'),
  preferredWeekdays:new RegExp(`\\bprefer\\w*\\b.{0,35}\\b(?:weekdays?|weekends?|(?:${ASSISTANT_WEEKDAY_TOKEN})s?)\\b`,'i'),
  allowedMonthDays:new RegExp(`\\b(?:monthly dates?|monthly day list|permitted dates|month(?:ly)?\\s*days?|days? of (?:the )?month|(?:${assistantOrdinalSource()}|${assistantIntegerSource()})(?:\\s+(?:and|or)\\s+(?:the\\s+)?(?:${assistantOrdinalSource()}|${assistantIntegerSource()}))*\\s+(?:day\\s+)?of\\s+(?:(?:the|each|every)\\s+)?month|(?:on|prefer(?:red)?(?: doing it on)?)\\s+(?:the\\s+)?(?:${assistantOrdinalSource()})(?!\\s+(?:(?:${ASSISTANT_WEEKDAY_TOKEN})s?|weekdays?|weeks?)\\b)|${assistantMonthDayCueSource()})\\b`,'i'),
  preferredMonthDays:new RegExp(`\\bprefer\\w*\\b[^,;]*\\b(?:month(?:ly)?|${assistantOrdinalSource()}|week|half|fortnight)\\b`,'i'),
  allowedOrdinalWeekdays:new RegExp(`\\b(?:${ASSISTANT_ORDINAL_WEEKDAY}|${assistantOrdinalCueSource()})`,'i'),
  preferredOrdinalWeekdays:new RegExp(`\\bprefer\\w*\\b[^,;]*\\b(?:${ASSISTANT_ORDINAL_WEEKDAY}|${assistantOrdinalCueSource()})`,'i'),
  allowedWindow:new RegExp(`\\b(?:${ASSISTANT_FIELD_RANGE}|${ASSISTANT_FIELD_OFFSET}|(?:from|between)\\s+(?:the\\s+)?(?:(?:later|earlier)\\s+of|whichever is (?:later|earlier))|(?:no later than|no earlier than)\\s+${ASSISTANT_FIELD_ENDPOINT}|(?:${assistantSpokenQuantitySource()})\\s+(?:before|after)\\s+${ASSISTANT_FIELD_ANCHOR_QUAL}(?:${ASSISTANT_ANCHOR_WORD})|(?:time\\s+)?window|(?:allowed|preferred|loud|aloud|a\\s+loud)\\s+(?:time(?:\\s+window)?|hours?|ours|window|start|end)|(?:extend|shorten)\\s+(?:the\\s+|its\\s+|my\\s+)?(?:(?:allowed|loud|aloud)\\s+)?(?:hours?|window)|(?:from\\s+)?(?:\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\.?|${ASSISTANT_ANCHOR_WORD})\\s+onwards?|(?:up\\s+until|up\\s+to|until|till)\\s+(?:\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\.?|${ASSISTANT_ANCHOR_WORD}|noon|midnight)|(?:before|after|between|from)\\s+(?:\\d[\\d:]*(?:\\s*[ap]\\.?m\\.?)?|${ASSISTANT_FIELD_ANCHOR_QUAL}(?:${ASSISTANT_ANCHOR_WORD}|midnight))|(?:early\\s+mornings?|late\\s+evenings?|late\\s+nights?)|(?:every|each|this|in(?: the)?|during(?: the)?|on)\\s+(?:(?:early\\s+)?mornings?|afternoons?|(?:late\\s+)?evenings?)|(?:mornings|afternoons|evenings|nights)(?=\\s*(?:$|[,;.!?]|only\\b|on\\b|at\\b|in\\b|for\\b|with\\b|and\\b|instead\\b|please\\b))|(?:morning|afternoon|evening|overnight|nighttime)(?=\\s*(?:$|[,;.!?]|only\\b))|(?:at|during|in|not|never|except|without)\\s+(?:the\\s+)?night(?:time|s)?|any\\s*time|clear (?:the )?(?:hours|window))\\b`,'i'),
  preferredWindow:new RegExp(`\\bprefer\\w*\\b.{0,40}\\b(?:${ASSISTANT_FIELD_RANGE}|hours?|ours|window|start|end|mornings?|afternoons?|evenings?|night(?:time|s)?|overnight|before|after|between|from|until|till|onwards?)\\b`,'i'),
  allowedTimeFixedStart:/\b(?:fixed|exact)(?: start| time)?\b|\b(?:pin|lock) (?:the )?(?:start )?time\b/i,
  durationMinutes:new RegExp(`(?<!\\w)(?:(?:for\\s+)?${assistantSpokenQuantitySource()}|for\\s+\\w+\\s+(?:minutes?|hours?)|double (?:it|the duration)|(?:halve|half) (?:it|the duration)|(?:make (?:it|this|that) )?(?:shorter|longer) by|duration|long|twice as long)\\b`,'i'),
  tapStartsSession:/\b(?:start with a tap|tap to start|(?:tap|tapping|touch)[^;]*\b(?:start|ses?sion|timer)|start\w*[^,;]*\b(?:tap|tapping|touch))\b/i,
  reminderDnd:/\bdnd\b|\bdo not disturb\b|\b(?:silenc\w*|mut\w*) (?:my |the )?phone\b|\bphone\b[^,;]*\b(?:quiet|mute)\b/i,
  reminderSound:/\b(?:notification|reminder|alert) sounds?\b|\b(?:ringtone|chime)\b|\b(?:set|change|use|pick|choose)\b[^,;]{0,48}\b(?:sound|tone)\b|\b(?:sound|tone) (?:to|of)\b|\b(?:calm|warm|deep|gentle)\b[^,;]{0,24}\b(?:sound|tone|chime)\b|^(?:use|pick|choose) (?:calm|warm|deep|gentle|silent)[.!]?$/i,
  breakable:/\b(?:split(?:ting|table)?|breakable|unbreakable|broken\s+(?:in|into)|break(?:ing)?\s+(?:(?:it|this|that)\s+)?(?:in|into)|continuous|uninterrupted|chunks?|several sittings|separate pieces|break[^,;]*into smaller sessions|one (?:go|sitting|session|pass)|in a single (?:go|sitting|session)|all at once|non[ -]?stop|without splitting)\b/i,
  minChunkMinutes:new RegExp(`\\b(?:minimum chunk|shortest session|(?:minimum|smallest) (?:block|time per piece)|minimum block size|pieces shorter than|chunks?\\b[^,;]*\\b(?:minimum|at least|minutes?|hours?)|(?:pieces|chunks?)\\s+minimum|\\d+[- ]minute chunks?|(?:minimum|smallest)\\s+(?:${assistantSpokenQuantitySource()})(?!\\s*(?:gap|between|apart)\\b)|at least\\s+(?:${assistantSpokenQuantitySource()})\\s+(?:per\\s+(?:session|chunk|block|piece|sitting|part)|sessions|chunks?|blocks?|pieces?|parts?|sittings?|segments?)|(?:${assistantSpokenQuantitySource()})\\s+(?:per\\s+(?:session|chunk|block|piece|sitting|part)|sessions|chunks?|blocks?|pieces?|parts?|sittings?|segments?)|(?:sessions?|chunks?|blocks?|pieces?)\\s+(?:of|should be|at)\\s+(?:at least\\s+)?(?:${assistantSpokenQuantitySource()})|(?:breakable|split(?:table)?|break\\w*)\\s+(?:in|into)\\s+(?:${assistantSpokenQuantitySource()}))\\b`,'i'),
  minGapMinutes:new RegExp(`(?<!\\w)(?:(?:${assistantSpokenQuantitySource()})\\s+gap|gap|apart|between (?:two |the )?sessions|spacing|separate (?:any )?(?:two |the )?sessions|rest (?:(?:${assistantSpokenQuantitySource()})\\s+)?between (?:blocks|sessions|them))\\b`,'i'),
  timerAutoStopMinutes:/\b(?:timer|auto[ -]?stop|stop timing)\b/i,
  autoMarkMinutes:/\b(?:auto[ -]?(?:mark|complete|completion)|automatic completion|completion threshold|automatically (?:complete|mark)|(?:mark|log|complete)[^,;]*\bautomatically|consider it done|manual completion|count[^,;]*as done|tracked time[^,;]*tick it off|logged (?:minutes|mins)[^,;]*finish)\b/i,
  trackValue:/\b(?:track|log|record|recording|capture|enter|ask|enable)\b.{0,35}\b(?:value|number|numeric|weight|note|measurement|reading)\b|\bvalue tracking\b/i,
  places:new RegExp(`\\b(?:at (?:home|work)|places?|locations?|locaton|loction|venue|(?:done|happen|take place|do (?:it|this))\\s+(?:only\\s+)?(?:at|in)\\s+(?!${ASSISTANT_FIELD_TEMPORAL_OBJECT.source.slice(1)}))\\b`,'i'),
  autoCompleteOnVisit:/\b(?:mark done on visit|auto.?complete on visit|(?:mark|check|complete).*(?:visit|arriv|go to|reach|enter)|(?:visit|arriv|go to|reach|enter).*\b(?:done|complete))\b/i,
  anywhereAllowed:/\b(?:anywhere|wherever|any (?:place|location|loction)|(?:no|regardless of) (?:place|location|geographic)|(?:not|doesn['’]t) require a (?:particular|specific) place|only (?:at|in) (?:the )?saved places)\b/i,
  locationPrefs:/\b(?:prefer\w*|avoid|favou?r\w*|(?:de)?prioriti[sz]e|would rather)\b.{0,40}\b(?:place|location|home|work|at|in)\b|\b(?:place|location|loction) preference\b|\bbest (?:place|location)\b/i,
  weatherProfile:/\b(?:weather profile|(?:use|apply|choose) .{0,20} (?:weather|profile))\b/i,
  weatherRules:/\b(?:temperature|precipitation|rain|wind|gust|humidity|uv|feels like|dry weather|celsius|fahrenheit|(?:warmer|colder|hotter|cooler) than)\b/i,
  showWeather:/\b(?:show|hide|display|include|see|put|want|turn on|turn off)\b.{0,35}\b(?:weather|forecast)\b/i,
  showWeatherAtLocation:/\b(?:weather|forecast)\b.{0,40}\b(?:(?:the|this|item.?s|activity|assigned|item) (?:place|location)|wherever this item takes place)\b|\b(?:item.?s|item) (?:place|location)\b[^,;]*\b(?:weather|forecast)\b/i,
  weatherLocationId:/\b(?:weather\s+)?(?:forecast|weather)\s+(?:at|in|for|should come from|source location)\b|\b(?:weather|forecast)(?:\s+source)?\s+(?:place|location)\b|\b(?:use|choose)\b[^,;]*\b(?:for (?:the )?(?:forecast|weather)|as the forecast location)\b|['’]s weather forecast\b/i,
  scheduleOptions:/\b(?:alternat(?:ive(?:s|ly)?|e)|options?|either|another possible slot)\b|\bor\b.{0,40}\b(?:at|before|after|from)\b/i,
  scheduleLinks:/\b(?:right|directly|immediately|straight) (?:before|after|follow)\b|\b(?:order|adjacen|partner|same day|preceding item)\w*\b/i,
  topics:ASSISTANT_FIELD_TEXT_INSTRUCTIONS.topics.signal,
  pinned:/\b(?:pin|pinning|pinned|unpin|unpinned|(?:keep|put|move) (?:it|this|that) (?:at|to) the top of (?:my|the) list)\b/i,
  snoozedUntil:/\b(?:snooze|unsnooze|unhide|hide(?: (?:it|this|that))? (?:until|for)|push(?: (?:it|this|that))? (?:back|out until)|(?:postpone|delay)(?: (?:it|this|that))?(?: back)?(?: by)? (?:\d|a |an |one |two |three |four |five |six |seven |eight |nine |ten |tomorrow|until|next)|(?:put (?:it|this|that)(?: task)? on hold|do not show (?:it|this|that)(?: again)?|pause showing (?:it|this|that)) (?:until|for)|bring (?:it|this|that) back|pause(?: (?:it|this|that))? (?:for|until)|take a break from (?:it|this|that))\b/i,
  sharedDisplay:/\b(?:(?:shared[ -]|communal )(?:display|screen)|view only)\b/i,
  links:/https?:\/\/|www\.|\b(?:link|url|shortcut|whatsapp|facetime)\b/i,
  appointmentRepeat:/\b(?:repeat|weekly|monthly|once|every (?:week|month)|single (?:event|occurrence)|one[ -](?:time|off))\b/i,
  appointmentStartDate:new RegExp(`\\b(?:date|start day|today|tomorrow|\\d{4}-\\d{2}-\\d{2}|(?:starts?|begins?)(?: repeating)? (?:on|from)|(?:begin|start) (?:the )?(?:event )?series (?:on|from)|start it from|series (?:should )?begin|(?:move|push|shift|postpone|reschedule|change)(?: (?:it|this|that|the (?:event|lesson|class|meeting)))?(?: back)? to\\s+(?:next\\s+)?(?:${ASSISTANT_WEEKDAY_TOKEN}))\\b`,'i'),
  appointmentWeekdays:new RegExp(`\\b(?:(?:${ASSISTANT_WEEKDAY_TOKEN})s?|weekdays?|weekends?)\\b`,'i'),
  appointmentOrdinalWeekdays:new RegExp(`\\b(?:${ASSISTANT_ORDINAL_WEEKDAY}|${assistantOrdinalCueSource()})`,'i'),
  appointmentUntil:/\b(?:until|through|end date|last date for repeats|recurrence cutoff date|end the (?:series|repeating schedule) on|series (?:should )?stop after)\b/i,
  appointmentStartMinute:/\b(?:event start|move this date to|(?:move|change|push|shift|set|update) (?:it|this|that|the (?:event|lesson|class|meeting|time)|its time) to\s+(?:\d{1,2}(?::\d{2})?\s*[ap]m|noon|midnight)|use [^,;]*\bstart|start (?:time|clock)|\d{1,2}\.\d{2}\s*[ap]m|\d{1,2}:\d{2}(?=\s+start\b)|(?:at|start|start to)\s+(?:\d{1,2}(?::\d{2})?\s*(?:[ap]m)?|noon|midnight|half past|quarter (?:past|to))|(?:occurrence|date)[^;]*\b(?:\d{1,2}(?::\d{2})?\s*[ap]m|half past|quarter (?:past|to)|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) in the (?:morning|afternoon|evening)))\b/i,
  exceptionTime:/\b(?:at|time|start)\b/i, exceptionDuration:/\b(?:minutes?|hours?|duration|long)\b/i,
  exceptionEmoji:/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3|\bemoji\b/iu, exceptionColor:/\bcolou?r\b/i,
  exceptionCancelled:/\b(?:cancel\w*|skip|restore|uncancel|do not hold (?:this|the) occurrence)\b/i, exceptionReset:/\b(?:reset|usual values|back to the regular|follow the series again|(?:custom |special )?(?:override|settings) for this|inherit the series|series (?:settings|defaults)|series settings for this)\b/i,
  reminderDue:/\b(?:due[ -]date|deadline) (?:reminders?|alerts?|notifications?|alarms?)\b|\b(?:remind|notify|alert|notification|alarm)\w*[^,;]*\b(?:due|deadline)\b/i,
  reminderDueDays:/\b(?:due[ -]date|deadline) reminder day\b|\b(?:remind|notify|alert|notification|alarm)\w*[^,;]*\b(?:before|on) (?:the |its )?(?:due(?: date)?|deadline)\b/i,
  reminderDueTime:/\b(?:due[ -]date|deadline) reminder (?:time|clock)\b|\b(?:remind|notify|alert|notification|alarm)\w*[^,;]*\b(?:due|deadline)\b[^,;]*\bat\b/i,
  reminderSecond:/\b(?:second|2nd|additional) (?:event )?(?:reminder|alert|notification|alarm)\b/i,
  reminderSecondLead:/\b(?:second|2nd|additional) (?:event )?(?:reminder|alert|notification|alarm)\b[^,;]*\b(?:before|lead|advance|early)\b/i,
  reminderStart:/\b(?:(?:start|beginning|first(?: event)?) (?:reminders?|notifications?|alerts?|alarms?)|(?:remind|alarms?|alerts?|notify|notifications?)[^,;]*\b(?:start|begin)\w*|remind me(?! to\b)|no (?:reminders?|alarms?|notifications?|alerts?)|(?:set|add|enable|turn on|stop|remove|disable|turn off|switch off|cancel|clear|mute|silence|use|with) (?:all )?(?:an? |the |my )?(?:ringing )?(?:alarms?|notifications?|alerts?|reminders?))\b/i, reminderEnd:/\b(?:(?:end[ -]of[ -]session|completion[ -]time|end|finish) (?:reminders?|notifications?|alerts?|alarms?)|(?:remind\w*|alarms?|alerts?|notify|notifications?)[^,;]*\b(?:end|finish)\w*)\b/i,
  reminderTravelStart:/\b(?:depart|travel[ -]start|leaving reminder)\w*\b|\b(?:remind|alert|notify|tell|heads[ -]?up)[^,;]*\b(?:(?:before|when) (?:(?:i|we) )?(?:should )?(?:leave|leaving|depart)|leave|leaving)\b/i, reminderTravelEnd:/\b(?:arriv|travel[ -]end)\w*\b/i,
  reminderMissed:new RegExp(`\\b(?:${ASSISTANT_FIELD_DROP_CUE}|missed|cutoff)\\b|\\b(?:warn|notify|remind|alarm|alert)\\w*[^,;]*\\b(?:fall behind|miss(?:ed|ing)?)\\b`,'i'), reminderTravelLead:/\b(?:depart|travel|leav)\w*[^,;]*\b(?:before|lead)\b|\b(?:remind|alarm|notif|alert|heads[ -]?up)\w*[^,;]*\bbefore (?:depart|travel|leav)\w*\b/i,
  reminderStartLead:/\b(?:remind|alarm|notif|alert)\w*[^,;]*\b(?:before|lead)\b/i, reminderMissedLead:new RegExp(`\\b(?:${ASSISTANT_FIELD_DROP_CUE}|missed)\\b[^,;]{0,25}\\b(?:before|lead|${assistantSpokenQuantitySource()})\\b|\\b(?:${assistantSpokenQuantitySource()})(?:\\s+(?:before|ahead|early|earlier|in advance))?[^,;]{0,25}\\b(?:${ASSISTANT_FIELD_DROP_CUE}|missed)\\b`,'i'),
  reminderReset:/\b(?:usual|default|inherited) remi(?:nd|dn)ers?\b|\breset (?:all |the )?reminders?\b|\breminder (?:customizations|overrides)\b|\bcustom reminder choices\b/i
};
const ASSISTANT_FIELD_HINTS = {
  name:'Item title only. Exclude create verbs, dates, frequency and other settings.',
  frequency:'Complete repetition phrase, including count and period. Exclude session length.',
  allowedMonthDays:'Days of the month: dates, inclusive ranges, numbered weeks as 7-day bands, halves, fortnights, odd or even dates, and exclusions. The moving last week is a monthly weekday rule. Exclude repetition intervals and named weekdays.',
  preferredMonthDays:'Preferred days of the month, including ranges, numbered weeks, halves and exclusions. Not a required restriction.',
  allowedOrdinalWeekdays:'Monthly weekday rule: an ordinal or week of the month plus the weekday, such as the last Friday, the first Monday through Friday, or Mondays in the first week. The last week is the final occurrence of each weekday. Exclude plain weekdays and plain dates.',
  preferredOrdinalWeekdays:'Preferred monthly weekday rule, including a week of the month. Not a required restriction.',
  reminderDue:'Delivery mode for the task deadline alert: off, notification, or ringing alarm. Separate from its due date and start reminders.',
  reminderDueDays:'Number of calendar days before the task deadline: 0, 1, 2, or 7. Exclude the clock time and the task due date.',
  reminderDueTime:'Local clock time for the task deadline reminder, such as 9am. Exclude the task start time and the number of days before due.',
  reminderSecond:'Delivery mode of the second event alert. Separate from the first/start reminder.',
  reminderSecondLead:'How long before the event to send the second alert, including number and unit. Exclude first alert timing.',
  reminderStart:'Delivery mode for the start reminder: off, notification, or ringing alarm.',
  reminderEnd:'Delivery mode for the end-of-session reminder: off, notification, or ringing alarm.',
  reminderMissed:'Delivery mode for the drop warning when an item is about to drop or be missed: off, notification, or ringing alarm.',
  reminderTravelLead:'How long before departure to remind, including the number or fraction and its time unit.',
  reminderStartLead:'How long before the event start to remind, including the number or fraction and its time unit.',
  reminderMissedLead:'How early before an item is about to drop to send the drop warning (5 or 15 minutes), including the number or fraction and its time unit.',
  durationMinutes:'Length of one session. Exclude frequency, chunk length, gap and timer.',
  minChunkMinutes:'Smallest permitted block of work when splitting a session. Exclude total session length and rest between sessions.',
  minGapMinutes:'Rest or spacing between two sessions. Exclude session length, chunk length and frequency.',
  timerAutoStopMinutes:'Elapsed time at which the running timer stops itself. Exclude habit mode and marking the item done.',
  autoMarkMinutes:'Logged time needed to automatically mark the item complete. Exclude session length, timer stopping and frequency.',
  tapStartsSession:'Whether tapping the item starts a session instead of immediately logging completion.',
  reminderDnd:'Whether Do Not Disturb silences the phone during this item’s session or event. Not a reminder or a duration.',
  reminderSound:'This item’s notification tone: the default, phone default, Calm, Warm, Deep, Gentle, Silent, or a saved sound name. Ringing alarms keep the phone alarm tone. Not whether a reminder is on.',
  trackValue:'Whether each completion records a number or measurement, rather than just a checkmark.',
  allowedWindow:'Required allowed hours, preserving before/after, anchors and offsets. Exclude preferences.',
  preferredWindow:'Preferred hours, not a required restriction.',
  allowedWeekdays:'Allowed weekdays.',
  preferredWeekdays:'Preferred weekdays only, not a required restriction.',
  pinned:'Words asking to pin or unpin the item.',
  topics:'Requested topic names only.',
  kind:'Explicit conversion to habit or task; leave empty otherwise.',
  breakable:'Words requesting split sessions or uninterrupted sessions.',
  scheduleOptions:'All alternatives together; preserve which place goes with which time.',
  scheduleLinks:'Before or after another named item, preserving adjacency and same-day qualifiers.',
  appointmentOrdinalWeekdays:'Monthly weekday rule for a monthly event, such as the first Monday or last Friday of each month. Exclude plain weekdays and plain dates.',
  dueDate:'Task due date, including requests saying plan by. Preserve the complete date phrase; exclude clock time.'
};

let _assistantFieldCatalogCache = null;
function assistantFieldCatalogEntry(){
  const names=(assistantFocusSettings().locations||[]).map(place=>String(place.name||'').replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).filter(Boolean);
  const key=names.join('\0');
  if(_assistantFieldCatalogCache && _assistantFieldCatalogCache.key===key){
    return _assistantFieldCatalogCache;
  }
  const defs = ASSISTANT_FOCUS_FIELDS.filter(f=>!['timesPerPeriod','periodDays','snoozedDates'].includes(f.id)).map(f=>({...f, fields:[f.id]}));
  defs.splice(6,0,{id:'frequency',label:'Frequency',family:'recurrence',kinds:['habit'],fields:['timesPerPeriod','periodDays']});
  const namesUnion=names.join('|');
  const catalog=defs.map(f=>{
    const search = ITEM_DETAIL_SEARCH_FIELDS.find(row=>row[0] === ASSISTANT_FIELD_SEARCH[f.id]);
    const pair = (ASSISTANT_FOCUS_EXTRACT_FIELDS[f.family] || []).find(row=>row[0]===f.id);
    let signal=ASSISTANT_FIELD_SIGNALS[f.id];
    // Saved place names are retrieval vocabulary only. A locative or a
    // preference must introduce them; an item's title is not its location.
    if(names.length&&['places','locationPrefs'].includes(f.id)){
      const qualifier=f.id==='places'?'(?:at|in|near)':'(?:prefer\\w*|avoid|favou?r\\w*|(?:de)?prioriti[sz]e)';
      signal=new RegExp(`(?:${signal.source})|\\b${qualifier}\\s+(?:the\\s+)?(?:${namesUnion})(?=\\s|[.,;!?]|$)${f.id==='locationPrefs'?`|\\b(?:${namesUnion})\\s+works? best\\b`:''}`,'i');
    }
    const labelBody=f.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
    return {...f,key:f.id==='frequency'?'frequency':pair?.[1] || f.id,
      signal, labelSignal:f.id==='exceptionCancelled'?null:new RegExp(`\\b${labelBody}\\b`,'i'),
      _guideLooseRe:new RegExp(`^${labelBody}\\b(?:\\s*[:\\-–—]\\s*|\\s+)?([\\s\\S]*)$`,'i'),
      _guideExactRe:new RegExp(`^${labelBody}\\s*$`,'i'),
      _guidePrefixRe:new RegExp(`^${labelBody}\\s*[:\\-–—]\\s*([\\s\\S]*)$`,'i'),
      aliases:search ? `${search[1]} ${search[2]}` : f.label,
      hint:ASSISTANT_FIELD_HINTS[f.id] || `The requested ${f.label.toLowerCase()} setting only.`};
  });
  const byLabelLength=[...catalog].sort((a,b)=>b.label.length-a.label.length || a.label.localeCompare(b.label));
  _assistantFieldCatalogCache={key,catalog,byLabelLength};
  return _assistantFieldCatalogCache;
}

function assistantFieldCatalog(){
  return assistantFieldCatalogEntry().catalog;
}

// Edit renames only when this message asks. Otherwise the name stays out of
// retrieval, routing, and suggestions, behind every other setting.
function assistantFieldExplicitRename(text){
  const value=String(text||'');
  return /\b(?:rename|call (?:it|this|that)|(?:name|title)\s*(?::|=|to\b|is\b|should\b|with\b)|(?:change|set)\s+(?:the |its |this item's )?(?:name|title)|(?:name|title)\s+(?:it|this|that))\b/i.test(value)
    || /^(?:name|title|named|called)\b/i.test(value.trim());
}

function assistantFieldApplicable(def, session){
  if(session && session.bulk){
    if(def.id==='name' || def.id==='reminderReset' || def.family==='exception')return false;
    const kinds = Array.isArray(session.bulkKinds) && session.bulkKinds.length ? session.bulkKinds : [assistantFocusEffectiveKind(session)];
    return def.kinds.some(k => kinds.includes(k)) || session._fieldKindChanging && def.kinds.some(k=>k==='habit'||k==='task');
  }
  if(def.id==='name' && session.operation==='edit' && !assistantFieldExplicitRename(session.currentRequest||''))return false;
  // Prerequisites are checked when proposals merge, allowing the extraction to
  // run before a kind/mode/splitting change has been validated.
  const kind = assistantFocusEffectiveKind(session);
  if(kind==='task'&&['allowedWindow','allowedTimeFixedStart'].includes(def.id)&&assistantFieldFixedClock(session.currentRequest||'')!=null)return false;
  if(def.family==='exception' && !['exceptionCancelled','exceptionReset'].includes(def.id))return false;
  if(def.family==='exception' && (session.operation==='create'||session.eventScope==='series'))return false;
  return def.kinds.includes(kind) || session._fieldKindChanging && def.kinds.some(k=>k==='habit'||k==='task');
}

function assistantFieldContexts(request){
  if(request.length<=1000)return [request];
  const contexts=[];let start=0;
  while(start<request.length){
    let end=Math.min(request.length,start+1000);
    if(end<request.length){const space=request.lastIndexOf(' ',end);if(space>start+500)end=space;}
    contexts.push(request.slice(start,end));
    if(end===request.length)break;
    const overlap=Math.max(start+1,end-150),space=request.indexOf(' ',overlap);
    start=space>=overlap&&space<end?space+1:overlap;
  }
  return contexts;
}

function assistantFieldInferenceContexts(state){
  return assistantFieldContexts(state.questionClauses?.length ? state.spans.map(span => span.text).join('\n') : state.request);
}

function assistantFieldSpans(request){
  const spans=[];
  const add=(start,end)=>{while(start<end && /\s/.test(request[start]))start++;while(end>start && /\s/.test(request[end-1]))end--;
    if(end<=start)return;
    if(end-start>600){
      const words=Array.from(request.slice(start,end).matchAll(/\S+/g));
      for(let i=0;i<words.length;i+=22){
        const last=words[Math.min(words.length-1,i+29)];
        spans.push({start:start+words[i].index,end:start+last.index+last[0].length,text:request.slice(start+words[i].index,start+last.index+last[0].length)});
        if(i+30>=words.length)break;
      }
    }else if(!spans.some(s=>s.start===start&&s.end===end))spans.push({start,end,text:request.slice(start,end)});};
  let start=0;
  // Keep URLs, decimals and clocks intact. Every piece retains source offsets.
  for(const match of request.matchAll(/[,;\n]+|[.!?](?=\s|$)|\s+(?:and|but)\s+(?=(?:priority\s+(?:to\s+)?[0-5]|turn (?:on|off)|give me|take off|tag|use|pin|set|change|move|enable|disable|bump|snooze|shorten|extend|show|hide|add|include|remove|drop|make|rename|remind|alert|notify|warn|ring|prefer\w*)\b)/gi)){
    if(/\band\b/i.test(match[0])&&ASSISTANT_FIELD_SIGNALS.reminderReset.test(request.slice(start,match.index))&&/^use defaults\b/i.test(request.slice(match.index+match[0].length)))continue;
    if(match[0]==='.'&&/\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|[ap]\.m)$/i.test(request.slice(start,match.index)))continue;
    // A comma before an explicit year belongs to its date, not a new setting.
    if(match[0]===',' && new RegExp(`\\b(?:${Object.keys(ASSISTANT_MONTH_NAMES).join('|')})\\s+(?:\\d{1,2}(?:st|nd|rd|th)?|${assistantOrdinalSource()})$`,'i').test(request.slice(start,match.index)) && /^\s*\d{4}\b/.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/^\s*but (?:the )?other days are (?:fine|okay|ok|allowed)\b/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/\banywhere\b/i.test(request.slice(start,match.index))&&/^\s*not just at (?:a )?saved place\b/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/\bany day\b/i.test(request.slice(start,match.index))&&/^\s*including weekends\b/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/\b(?:continuous|uninterrupted)\b/i.test(request.slice(start,match.index))&&/^\s*(?:continuous|uninterrupted) session\b/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/\b(?:tapping|tap|touch)\b/i.test(request.slice(start,match.index))&&/^\s*not start a session\b/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/^\s*leaving the series duration alone\s*$/i.test(request.slice(match.index+1)))continue;
    // A comma inside a calendar list or a combined time range does not
    // separate settings. Keep the complete instruction for its field reader.
    if(match[0]===','&&/^\s*(?:if possible|(?:for |just |only )?this(?: one)? (?:occurrence|date|time|event)(?: only)?)$/i.test(assistantFieldDialogue(request.slice(start,match.index)).text))continue;
    // A restatement of the same start policy is part of that instruction.
    if(match[0]===','&&/\b(?:start|time)\b/i.test(request.slice(start,match.index))
      &&/\b(?:exact|fixed|flexible)\b/i.test(request.slice(start,match.index))
      &&/^\s*not (?:flexible|fixed|exact)(?:[.!?]|$)/i.test(request.slice(match.index+1)))continue;
    if(match[0]===','&&/^\s*(?:on (?:the )?)?same day\b/i.test(request.slice(match.index+1))&&/\b(?:before|after)\b/i.test(request.slice(start,match.index)))continue;
    if(match[0]===',' && (new RegExp(`^\\s*(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`,'i').test(request.slice(match.index+1))
      && new RegExp(`\\b(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`,'i').test(request.slice(start,match.index))
      || /^\s*(?:until|till|to)\b/i.test(request.slice(match.index+1)) && /\b(?:later|earlier)\b/i.test(request.slice(start,match.index))))continue;
    if(match[0]===',' && assistantFieldCalendarComma(request,start,match.index))continue;
    // Keep a general schedule + day-specific exception ("any time all days,
    // but on Friday only from sunrise to noon") intact as one schedule rule.
    if(match[0]===',' && typeof assistantParseConditionalSchedule === 'function'){
      const tailEnd = request.slice(match.index + 1).search(/[.!?;](?=\s|$)|\n/);
      const sentenceEnd = tailEnd < 0 ? request.length : match.index + 1 + tailEnd;
      if(assistantParseConditionalSchedule(request.slice(start, sentenceEnd)))continue;
    }
    // Keep a trailing reminder lead-time fragment ("Alarm when it's about to
    // drop. 5 mins before") attached to the reminder clause so duration cannot steal it.
    if(/^[.;,!?]$/.test(match[0])
      && /\b(?:remind\w*|alarms?|notif\w*|alerts?|warn\w*|drop\w*|missed|depart\w*|leav\w*|arriv\w*|second|due|deadline)\b/i.test(request.slice(start,match.index))
      && new RegExp(`^\\s*(?:and\\s+)?(?:${assistantSpokenQuantitySource()})\\s*(?:before|ahead|early|earlier|in advance)\\b[.!?]*\\s*$`,'i').test(request.slice(match.index+match[0].length)))continue;
    add(start,match.index);start=match.index+match[0].length;
  }
  add(start,request.length);
  return spans.length ? spans : [{start:0,end:request.length,text:request}];
}

// Shared instruction ownership. Apply these policies to candidate retrieval,
// source boundaries, model evidence and coverage alike. They never supply values.
const ASSISTANT_FIELD_OWNERSHIP = [
  {fields:['frequency'], when:/\bmonth(?:ly)?\b/i},
  {fields:['allowedWeekdays','preferredWeekdays','allowedMonthDays','preferredMonthDays'], when:new RegExp(`\\b${ASSISTANT_ORDINAL_WEEKDAY}`,'i')},
  {fields:['allowedMonthDays','preferredMonthDays'], when:/\b(?:due|deadline|start (?:date|day)|end date|finished by|series (?:should )?begin|(?:begin|start) (?:the )?(?:event )?series)\b/i, unless:/\b(?:each|every) month\b/i},
  {fields:['allowedWeekdays'], when:new RegExp(`\\b(?:every|each)\\s+(?:${assistantOrdinalSource()})\\s+(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`,'i')},
  // "Do this by Friday" and "due Friday" name one date. A weekday restriction
  // still needs its own words, such as every or weekdays.
  {fields:['allowedWeekdays','preferredWeekdays','appointmentWeekdays'], when:/\b(?:(?:do|finish(?:ed)?|plan(?:ned)?)(?:\s+(?:this|it|that))?\s+by|plan-by|(?:due|deadline)(?:\s+date)?)\b/i, unless:/\b(?:weekdays?|weekends?|every|each)\b/i},
  {fields:['frequency','allowedWeekdays','allowedWindow','allowedMonthDays','allowedOrdinalWeekdays'], when:/\bprefer/i, beforeCue:true},
  {fields:['allowedWindow','preferredWindow'], when:new RegExp(`${ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.signal.source}.*\\b(?:mornings?|afternoons?|evenings?|night(?:time|s)?)\\b`,'i'), unless:/\b(?:before|after|between|from|only|in the)\b/i},
  {fields:['scheduleLinks'], when:new RegExp(`${ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.signal.source}.*\\b(?:before|after)\\b`,'i')},
  {fields:['allowedWindow'], when:new RegExp(`\\b(?:before|after)\\s+(?:${assistantDurationNumberSource()})(?:\\s+(?:or|and)\\s+(?:${assistantDurationNumberSource()}))*\\s*(?:minutes?|mins?|hours?|days?|weeks?)\\b`,'i')},
  {fields:['habitKind'], when:/\btimer\b|\b(?:stop using|limit (?:it|this|that) to)\b/i},
  {fields:['habitKind'], when:ASSISTANT_FIELD_SIGNALS.reminderDnd, unless:/\b(?:build|limit|reduce|stop)\s+(?:this\s+)?habit\b/i},
  {fields:['dueDate','appointmentStartDate','appointmentUntil'], when:/\b(?:snooze|hide until|push (?:it|this|that) back|this (?:one )?(?:date|occurrence))\b/i, unless:/\b(?:due|start date|end date)\b/i},
  {fields:['dueDate'], when:/\b(?:(?:hard|strict|firm) deadline|deadline (?:hard|strict|firm)|cannot slip)\b/i, unless:/\d|today|tomorrow|next\b/i},
  {fields:['delayAllowanceDays'], when:/\bcannot slip\b/i},
  {fields:['appointmentRepeat'], require:/\b(?:weekly|monthly|once|every (?:week|month)|one[ -](?:time|off)|single (?:event|occurrence))\b/i},
  {fields:['allowedMonthDays','preferredMonthDays'], when:new RegExp(`\\b(?:every|each)\\s+(?:${assistantOrdinalSource()})\\s+(?:days?|weeks?)\\b`,'i'), unless:/\bmonth\b/i},
  {fields:['durationMinutes'], when:/\b(?:radius|meters?|metres?|trigger area)\b/i, unless:/\b(?:minutes?|mins?|session|duration|long)\b/i},
  {fields:['allowedWindow'], when:/\b(?:radius|meters?|metres?|trigger area)\b/i},
  {fields:['places'], when:/\b(?:radius|meters?|metres?|trigger area)\b/i},
  {fields:['conditionTrigger'], when:/\b(?:radius|meters?|metres?|trigger area)\b/i},
  {fields:['appointmentStartDate'], when:/\b(?:until|through|end date|last date for repeats|recurrence cutoff date)\b/i, unless:/\bstart(?:s|ing)?\b/i},
  {fields:['places'], when:/\b(?:trigger|prefer|avoid|weather|forecast|anywhere|wherever|any (?:place|location|loction)|no (?:place|location|geographic) restriction|regardless of location|(?:not|doesn['’]t) require a (?:particular|specific) place|works? best|only when[^,;]*\bat a location)\b/i},
  {fields:['places'], when:/\bplace (?:it|this) (?:outside|within|between)\b/i},
  {fields:['locationPrefs'], when:new RegExp(`\\b(?:(?:${ASSISTANT_WEEKDAY_TOKEN})s?|month(?:ly)?)\\b`,'i'), unless:/\b(?:place|location|home)\b/i},
  {fields:['anywhereAllowed'], when:/\b(?:weather|forecast)\b/i},
  {fields:['allowedWindow','preferredWindow'], when:/\bthis (?:one )?(?:occurrence|date)\b/i},
  {fields:['showWeather','weatherLocationId'], when:/\b(?:the|this|item.?s|activity|assigned|item) (?:place|location)\b|\bwherever this item takes place\b/i},
  {fields:['showWeather'], when:/\b(?:weather\s+)?(?:forecast|weather)\s+(?:at|in|for)\b/i},
  {fields:['weatherRules'], when:/\bweather profile\b/i},
  {fields:['allowedWindow','preferredWindow'], when:/\b(?:early|grace) (?:(?:scheduling|time) )?window\b|\bstart (?:time|clock)\b|\b(?:change|set) (?:the )?time\b/i, unless:/\b(?:allowed|preferred|loud|aloud|a\s+loud)\s+(?:time|hours?|ours|window)\b|\b(?<!early\s+|grace\s+)time\s+window\b/i},
  {fields:['dueTime','appointmentStartMinute','exceptionTime'], when:/\b(?:allowed|preferred|loud|aloud|a\s+loud)\s+(?:hours?|ours|time(?:\s+window)?|window)\b/i},
  {fields:['durationMinutes','minGapMinutes'], when:/^(?:(?:please|can you|could you)\s+)*(?:move|push|shift|pull|bring|adjust|change|extend|shorten|start|end)\b[^,;]*\b(?:(?:allowed|preferred|loud|aloud|a\s+loud)\s+(?:hours?|ours|time(?:\s+window)?|window)|time\s+window)\b/i},
  {fields:['allowedWindow','preferredWindow'], when:/\b(?:half past|quarter (?:past|to))\b/i, unless:/\b(?:between|from|until)\b/i},
  {fields:['pinned'], when:/\bpin (?:the )?start time\b/i},
  {fields:['allowedWindow','preferredWindow'], when:/\b(?:remind|alarm|notification)\b/i, beforeCue:true, unless:/\b(?:allowed|preferred)\s+(?:time|hours|window)\b/i},
  {fields:['reminderStart','reminderSecond','reminderDue','reminderEnd','reminderTravelStart','reminderTravelEnd','reminderMissed'], require:/\b(?:off|notif\w*|alarm\w*|alert\w*|remind\w*|warn\w*|heads[ -]?up)\b/i},
  {fields:['reminderStart','reminderEnd'], when:/\b(?:travel|depart|arrival|leav)\w*/i},
  {fields:['reminderStart'], when:/\bremind[^,;]*\b(?:end|finish)\w*\b/i, unless:/\bstart\b/i},
  {fields:['reminderStartLead'], when:/\b(?:travel|depart|leav|missed|drop)\w*/i},
  {fields:['breakable'], when:/\b(?:minimum chunk|shortest session|(?:minimum|smallest) (?:block|time per piece)|pieces shorter than)\b/i, unless:/\bsplit(?:ting)?\b(?! it into pieces shorter than)/i},
  {fields:['allowedWeekdays','allowedWindow','places'], when:ASSISTANT_FIELD_SIGNALS.scheduleOptions}
];
const ASSISTANT_FIELD_READERS = {
  emojiBgColor:{retainPrefix:true,shares:['emoji']}, topics:{retainPrefix:true}, priority:{retainPrefix:true},
  preferredWeekdays:{retainPrefix:true,shares:['allowedWeekdays']}, preferredMonthDays:{retainPrefix:true,shares:['allowedMonthDays']},
  preferredOrdinalWeekdays:{retainPrefix:true,shares:['allowedOrdinalWeekdays','allowedWeekdays','preferredWeekdays']},
  appointmentStartDate:{retainPrefix:true}, appointmentUntil:{retainPrefix:true}, weatherProfile:{retainPrefix:true},
  name:{retainPrefix:true}, repeatMode:{retainPrefix:true}, conditionTrigger:{retainPrefix:true}, allowedWeekdays:{shares:['frequency']}, appointmentWeekdays:{shares:['allowedWeekdays','preferredWeekdays','frequency']}, appointmentOrdinalWeekdays:{retainPrefix:true,shares:['allowedOrdinalWeekdays','appointmentWeekdays','appointmentRepeat']}, conditionRadiusM:{retainPrefix:true},
  places:{retainPrefix:true}, locationPrefs:{retainPrefix:true}, weatherRules:{retainPrefix:true},
  allowedWindow:{shares:['dueTime','appointmentStartMinute','allowedTimeFixedStart']},
  preferredWindow:{shares:['dueTime','appointmentStartMinute','allowedWindow']},
  earlyWindowDays:{retainPrefix:true}, delayAllowanceDays:{retainPrefix:true},
  tapStartsSession:{retainPrefix:true}, reminderDnd:{retainPrefix:true},
  autoCompleteOnVisit:{retainPrefix:true}, hardDue:{retainPrefix:true}, anywhereAllowed:{retainPrefix:true}, trackValue:{retainPrefix:true},
  showWeatherAtLocation:{retainPrefix:true}, weatherLocationId:{retainPrefix:true}, sharedDisplay:{retainPrefix:true},
  reminderDue:{retainPrefix:true}, reminderDueDays:{retainPrefix:true}, reminderDueTime:{retainPrefix:true}, reminderSecond:{retainPrefix:true}, reminderSecondLead:{retainPrefix:true},
  reminderStart:{retainPrefix:true}, reminderEnd:{retainPrefix:true}, reminderTravelStart:{retainPrefix:true}, reminderTravelEnd:{retainPrefix:true}, reminderMissed:{retainPrefix:true},
  timerAutoStopMinutes:{retainPrefix:true, shares:['durationMinutes','breakable','minChunkMinutes','minGapMinutes','autoMarkMinutes']},
  autoMarkMinutes:{retainPrefix:true, shares:['durationMinutes','breakable','minChunkMinutes','minGapMinutes']},
  scheduleLinks:{retainPrefix:true},
  scheduleOptions:{retainPrefix:true,shares:['allowedWeekdays','allowedWindow','dueTime','appointmentStartMinute','frequency','places']},
  reminderTravelLead:{retainPrefix:true}, reminderStartLead:{retainPrefix:true}, reminderMissedLead:{retainPrefix:true},
  minChunkMinutes:{retainPrefix:true, shares:['durationMinutes','breakable','minChunkMinutes','minGapMinutes']},
  minGapMinutes:{retainPrefix:true, shares:['durationMinutes','breakable','minChunkMinutes','minGapMinutes']},
  breakable:{shares:['durationMinutes','breakable','minChunkMinutes','minGapMinutes']},
  frequency:{retainPrefix:true,shares:['allowedWeekdays']},
  appointmentRepeat:{shares:['frequency']},
};

function assistantFieldDeadlineReminder(text){
  return /\b(?:due|deadline)\b/i.test(text) && /\b(?:remind\w*|notif\w*|alert\w*|alarm\w*)\b/i.test(text);
}
function assistantFieldSecondReminder(text){return /\b(?:second|2nd|additional) (?:event )?(?:reminder|alert|notification|alarm)\b/i.test(text);}
function assistantFieldReminderLead(text){
  const hasDur = assistantDurationHits(text).length > 0;
  const isDrop = new RegExp(`\\b(?:${ASSISTANT_FIELD_DROP_CUE}|missed)\\b`, 'i').test(text);
  const hasLeadCue = /\b(?:lead|ahead|early|earlier|advance)\b/i.test(text)
    || (/\bbefore(?:hand)?\b/i.test(text) && hasDur);
  const reminderText = hasLeadCue ? text : text.replace(/\bremind\s+me\s+to\b/ig, '');
  if((!hasLeadCue&&!hasDur) || (!isDrop && !/\b(?:remind\w*|alarm|notif\w*|alert|warn\w*|heads[ -]?up|depart\w*|travel)\b/i.test(reminderText)))return null;
  if(assistantFieldDeadlineReminder(text))return 'reminderDueDays';
  if(assistantFieldSecondReminder(text))return 'reminderSecondLead';
  return /\b(?:depart|travel|leav)\w*\b/i.test(text)?'reminderTravelLead'
    :isDrop?'reminderMissedLead':'reminderStartLead';
}

// A single quantity cannot be both a session length and a chunk/gap/timer
// target. Apply the same ownership before retrieval, boundary cuts and merge.
// Multiple quantities keep their own boundaries and are validated separately.
function assistantFieldEffortOwner(text){
  if(ASSISTANT_FIELD_EFFORT_CACHE.has(text))return ASSISTANT_FIELD_EFFORT_CACHE.get(text);
  const hits=assistantDurationHits(text);
  const joined=hits.length===2&&hits[0].unit==='h'&&hits[1].unit==='m'
    && /^[\s,]*(?:and[\s,]*)?$/.test(assistantNormalizeDurationText(text).slice(hits[0].end,hits[1].index));
  const owners=hits.length>1&&!joined?[]:['minChunkMinutes','minGapMinutes','timerAutoStopMinutes','autoMarkMinutes'].filter(id=>ASSISTANT_FIELD_SIGNALS[id].test(text));
  const owner=owners.length===1?owners[0]:owners.length?'ambiguous':null;
  if(text.length<=2000){
    if(ASSISTANT_FIELD_EFFORT_CACHE.size>=128)ASSISTANT_FIELD_EFFORT_CACHE.delete(ASSISTANT_FIELD_EFFORT_CACHE.keys().next().value);
    ASSISTANT_FIELD_EFFORT_CACHE.set(text,owner);
  }
  return owner;
}

const ASSISTANT_FIELD_CLEAR_LABELS = {
  emoji:'emoji|icon|little symbol', emojiBgColor:'(?:background\\s+)?colou?r(?: behind the (?:icon|emoji))?|(?:emoji|icon) background(?: colou?r)?|background',
  dueDate:'due date|deadline(?: date)?', dueTime:'(?:scheduled )?(?:start[ -]time|clock time)(?: field)?', planByDate:'(?:soft )?(?:plan|do)[ -]by(?: target)?(?: date)?',
  allowedWeekdays:'(?:allowed )?(?:weekdays?|days of the week)|(?:day[ -]of[ -]week|weekday|day) restrictions?', preferredWeekdays:'preferred (?:weekdays?|days(?: of the week)?)|day[ -]of[ -]week preferences?',
  allowedMonthDays:'(?:allowed )?month days|day[ -]of[ -]month restrictions?', preferredMonthDays:'preferred month days|preferred dates within the month',
  allowedOrdinalWeekdays:'(?:allowed )?monthly weekday rules|ordinal weekday restrictions?', preferredOrdinalWeekdays:'(?:preferred monthly weekday rules|ordinal weekday preferences)',
  allowedWindow:'(?:allowed[ -])?(?:hours(?: limit)?|time(?: window)?|window|time(?:-of-day)? restrictions?)', preferredWindow:'preferred (?:hours|time(?: window| range| endpoints|-of-day setting)?|window)',
  topics:'topics?|tags?|topic tags?|category tags', places:'places?|locations?|saved-place', locationPrefs:'(?:place|location|loction) preferences', weatherProfile:'(?:a |the )?weather profile',
  links:'links?|urls?|web addresses|website shortcut|linked page', scheduleLinks:'order(?: constraints?)?|schedule links', scheduleOptions:'(?:(?:extra )?(?:schedule|scheduling) )?(?:alternatives|options)|alternative time slots',
  snoozedUntil:'snooze', timerAutoStopMinutes:'timer target|automatic timer stop|timer auto[ -]stop', autoMarkMinutes:'automatic completion',
  minGapMinutes:'(?:minimum )?(?:gap|spacing between sessions)|required rest between sessions', weatherLocationId:'(?:(?:separate )?weather )?forecast (?:place|location)|(?:separate )?weather (?:place|location)',
  appointmentUntil:'(?:(?:event )?series )?end date|recurrence cutoff date'
};
const ASSISTANT_FIELD_CLEAR_CACHE = new Map();

function assistantFieldClearOwners(text){
  if(ASSISTANT_FIELD_CLEAR_CACHE.has(text))return ASSISTANT_FIELD_CLEAR_CACHE.get(text);
  const ids=Object.keys(ASSISTANT_FIELD_CLEAR_LABELS).filter(id=>assistantFieldClear({id},text));
  if(ASSISTANT_FIELD_CLEAR_CACHE.size>=128)ASSISTANT_FIELD_CLEAR_CACHE.delete(ASSISTANT_FIELD_CLEAR_CACHE.keys().next().value);
  ASSISTANT_FIELD_CLEAR_CACHE.set(text,ids);
  return ids;
}

function assistantFieldClear(def,text){
  if(!assistantFocusField(def.id)?.clear)return false;
  const label=ASSISTANT_FIELD_CLEAR_LABELS[def.id]||(def.label||assistantFocusField(def.id).label).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  let value=assistantFieldTypoText(assistantFieldDialogue(text).text).replace(/[.!?]$/,'').trim();
  if(['allowedWindow','preferredWindow'].includes(def.id) && /\b(?:start|begin(?:ning)?|end(?:ing)?)(?:\s+(?:time|hour|clock|bound|endpoint))?\b/i.test(value) && !/\bboth\b/i.test(value))return false;
  const owner='(?:(?:the|its|my|all|all of its|every|any|an?|assigned|attached|saved|custom|card|list of|allowed)\\s+|(?:this\\s+)?(?:item|task|habit)(?:[’\']s)?\\s+)*';
  const suffix='(?:\\s+(?:off|away|on this|anymore|list|restriction|assignment|to default|from (?:this|the) item|for (?:this|the) (?:item|task|habit)))?';
  if(new RegExp(`^(?:clear(?: out)?|remove|delete|drop|unset|reset|disable|detach|get rid of|take away|stop using|don['’]t use|do not use|do not apply any|(?:use )?no|take|i (?:do not|don['’]t) (?:want|need))\\s+${owner}(?:${label})${suffix}$`,'i').test(value))return true;
  if(new RegExp(`^(?:leave|keep)\\s+${owner}(?:${label})(?: list)?\\s+(?:empty|blank|unset|uncolored)$`,'i').test(value))return true;
  if(new RegExp(`^(?:leave (?:this|the) item without|i no longer want)\\s+${owner}(?:${label})(?: assigned)?$`,'i').test(value))return true;
  if(['allowedWindow','preferredWindow'].includes(def.id)&&new RegExp(`^clear both (?:ends of the |endpoints of the )?(?:${label})$`,'i').test(value))return true;
  if(new RegExp(`^(?:(?:this|the) (?:item|task|habit) (?:should have no|no longer has)|I (?:have no|no longer have))\\s+${owner}(?:${label})(?: anymore)?$`,'i').test(value))return true;
  if(['emoji','emojiBgColor'].includes(def.id)){
    const mark=def.id==='emoji'?'emoji|icon':'(?:background )?colou?r';
    if(new RegExp(`^(?:clear|remove) (?:the )?(?:${mark}) override for this (?:occurrence|date)$`,'i').test(value)
      ||new RegExp(`^(?:clear|remove) (?:just )?this (?:date|occurrence)['’]s custom (?:${mark})$`,'i').test(value)
      ||new RegExp(`^let this (?:occurrence|date) inherit the series (?:${mark})$`,'i').test(value))return true;
  }
  if(def.id==='topics'&&/^leave this item uncategorized$/i.test(value))return true;
  if(def.id==='dueDate'&&/^clear the date this task is due$/i.test(value))return true;
  if(def.id==='allowedWeekdays'&&/^(?:do not restrict this to particular weekdays|let this happen on all seven days|clear its allowed weekday list|allow any day, including weekends)$/i.test(value))return true;
  if(def.id==='preferredWindow'&&/^stop favou?ring particular hours$/i.test(value))return true;
  return def.id==='allowedWeekdays'&&/^(?:(?:allow|use|go back to|for|on)\s+)?(?:any (?:day|weekday)(?: of the week)?|all (?:the |seven |7 )?days(?: of the week)?|all week(?: long)?|every day(?: of the week)?)(?: (?:is|are) fine)?$/i.test(value)
    ||def.id==='allowedMonthDays'&&/^any (?:date|day) (?:in|of) the month(?: is fine)?$/i.test(value)
    ||def.id==='allowedWindow'&&/^(?:no time restrictions?|(?:at )?any\s*time(?: of(?: the)? day)?(?: is fine)?|all day(?: long)?|remove all restrictions on the time of day)$/i.test(value)
    ||def.id==='timerAutoStopMinutes'&&/^let the timer run without an automatic cutoff$/i.test(value)
    ||def.id==='autoMarkMinutes'&&/^(?:switch back to manual completion|(?:do not|don['’]t) mark (?:it|this) done automatically anymore)$/i.test(value)
    ||def.id==='snoozedUntil'&&/^(?:unsnooze(?: (?:it|this))?|show (?:it|this)(?: task| item| habit)? again now)$/i.test(value)
    ||def.id==='appointmentUntil'&&/^let the series repeat without an end date$/i.test(value);
}

// An exact start with a clock supplies both the hour and its fixed policy.
// Tasks/events already have a fixed start; habits use the allowed-time control.
function assistantFieldFixedClock(text){
  const value=assistantFieldDialogue(text).text.replace(/[.!?]+$/,'');
  const match=value.match(/^(?:(?:use|set|make|change)\s+(?:(?:it|this)\s+(?:to\s+)?)?)?(?:an?\s+|the\s+)?(?:fixed|exact) start(?: time)?(?:\s+(?:to|at|of|is))?\s+(.+)$/i)
    ||value.match(/^(?:lock|pin)\s+(?:it|this|that|the start(?:ing)? time|start time|time)\s*(?:at|to)\s+(.+)$/i)
    ||value.match(/^(?:start|begin)(?:\s+(?:it|this))?\s+exactly(?:\s+at)?\s+(.+)$/i)
    ||value.match(/^(?:start|begin)(?:\s+(?:it|this))?\s+at\s+(.+?)\s+(?:exactly|sharp|on the dot)$/i);
  return match?assistantParseClock(match[1]):null;
}

// Start policy has no clock operand. Preserve the complete policy rather than
// inventing a time/window or treating "not flexible" as another instruction.
function assistantFieldStartPolicy(text){
  if(!/\bstart(?:[ -]time)?\b/i.test(text))return null;
  if(assistantDurationHits(text).length||/\d|\b(?:noon|midnight|sunrise|sunset)\b/i.test(text))return null;
  const policy=text.replace(/\b(?:should|must|is|be)\s+not\s+(?:be\s+)?(fixed|exact|flexible)\b/gi,'not $1').replace(/\binstead of (?:a |the )?(?:flexible|fixed|exact)(?: (?:window|start|time))?\b/gi,'');
  const fixed=/\b(?:fixed|exact(?:ly)?|non[ -]flexible|not flexible|(?:do not|don['’]t) slide)\b/i.test(policy.replace(/\bnot (?:fixed|exact)\b/gi,''));
  const flexible=/\b(?:flexible|not fixed|not exact)\b/i.test(policy.replace(/\b(?:non[ -]|not )flexible\b/gi,''));
  if(fixed&&flexible)return 'conflict';
  return fixed?true:flexible?false:null;
}

function assistantReminderOffCommand(text){
  const clean=assistantFieldDialogue(String(text||'').trim()).text.replace(/[.!?]+$/,'').trim();
  if(/^(?:mute|quiet)(?:\s+(?:it|this|this item))?$/i.test(clean))return ['notification','alarm'];
  const noun='(?:reminders?|notifications?|alarms?|alerts?)';
  const match=clean.match(new RegExp(
    `^(?:(?:remove|disable|turn off|switch off|shut off|stop|cancel|clear|silence|mute|quiet|get rid of)\\s+(?:all\\s+)?(?:the\\s+|my\\s+|its\\s+)?|no(?:\\s+more)?\\s+)(?:all\\s+)?(?:the\\s+|my\\s+|its\\s+)?(${noun})(?:\\s+(?:and|&|or)\\s+(?:the\\s+|my\\s+|its\\s+)?(${noun}))?(?:\\s+(?:for\\s+)?(?:this|it|this item|item))?$`,'i'));
  if(!match)return null;
  const kind=n=>/notif/i.test(n)?'notification':/alarm/i.test(n)?'alarm':'reminder';
  const kinds=[kind(match[1])];
  if(match[2])kinds.push(kind(match[2]));
  if(kinds.includes('reminder') || (kinds.includes('notification') && kinds.includes('alarm')))return ['notification','alarm'];
  return [...new Set(kinds)];
}

function assistantReminderOffPolarity(text){
  const clean=String(text||'').trim();
  if(!clean || /\b(?:don['’]?t|do not|never|not)\b/i.test(clean))return false;
  if(assistantReminderOffCommand(clean))return true;
  return /\b(?:remove|disable|turn off|switch off|shut off|stop|cancel|clear|silence|mute|get rid of|no(?:\s+more)?)\s+(?:all\s+)?(?:the\s+|my\s+|its\s+)?(?:start\s+|end\s+|drop\s+|missed\s+|due[- ]date\s+|deadline\s+|second\s+|departure\s+|travel\s+|arrival\s+)?(?:reminders?|notifications?|alarms?|alerts?|drop\s+warnings?|warnings?)\b/i.test(clean);
}

function assistantFieldAllRemindersOff(text){
  return assistantReminderOffCommand(text)?.length === 2
    && /\b(?:all|no|stop|remove|clear|cancel|mute|silence|quiet|and|or)\b|&/i.test(text);
}

// A mode-specific request must preserve the other delivery mode, including
// staged changes and overrides for a single event occurrence.
function assistantReminderModeFields(session, modes, text){
  const prefs = nativeReminderPreferences();
  const ids = session.bulk ? session.targetIds : [session.targetId || session.draftId];
  const date = session.eventScope === 'occurrence' && session.occurrenceDate;
  const {patch,reset} = assistantFocusReminderPatch(session);
  const choices = (ids || []).map(id => {
    const owner = prefs.items?.[`item:${id}`] || {};
    return {...owner, ...(date && !reset && owner.dates?.[date]), ...patch};
  });
  const fields = Object.entries(ASSISTANT_FOCUS_REMINDER_EDGES)
    .filter(([,key]) => choices.length && choices.every(choice => modes.includes(choice[key])))
    .map(([id]) => id);
  // An explicit singular command can disable the default start alert, but
  // never replace an existing start alert of the other type.
  if(!fields.length && choices.length && choices.every(choice => !choice.start || choice.start === 'off')
    && (modes.length === 2 || /\b(?:alarm|notification)\b/i.test(text)))fields.push('reminderStart');
  return fields;
}

function assistantFieldPreference(text){
  return /\bprefer\w*\b|\b(?:ideally|if possible|when possible|favou?r\w*|would rather|best (?:place|location)|work best|works best)\b/i.test(text);
}

// These policies describe boolean settings, not dates or place assignments.
// They still require the model to select the original instruction as evidence.
function assistantFieldDeadlinePolicy(text){
  if(!/\b(?:due|deadline|slip|delay)\b/i.test(text))return null;
  const negated=/\bnot (?:hard|strict|firm)\b/gi;
  const positive=text.replace(negated,'');
  const noSlip=/\b(?:do not|don['’]t|never) allow[^,;]*\bslip\b/gi;
  const strict=/\b(?:hard|strict|firm|non[ -]negotiable|cannot slip|no delay)\b/i.test(positive)||noSlip.test(positive);
  const flexible=/\b(?:soft|flexible|allow[^,;]*\b(?:slip|late))\b/i.test(text.replace(noSlip,''))||new RegExp(negated.source,'i').test(text);
  if(!strict&&!flexible)return null;
  if(/\b(?:not|never|don.t|without)\b/i.test(positive.replace(noSlip,''))||strict&&flexible)return 'conflict';
  return strict?true:flexible?false:null;
}

function assistantFieldAnywherePolicy(text){
  text=text.replace(/\bloction\b/gi,'location');
  const denial=/\b(?:not anywhere|(?:do not|don['’]t|never) allow[^,;]*\banywhere)\b/gi;
  const unrestricted=/\b(?:anywhere|wherever I am|any (?:place|location|loction)|no (?:place|location|geographic) restrictions?|regardless of location|(?:does not|doesn['’]t) require a (?:particular|specific) place)\b/i.test(text.replace(denial,''));
  const spatialOnly=()=>{
    if(/\bonly\s+(?:certain|specific|these|those)\s+(?:places?|locations?)\b/i.test(text))return true;
    const patterns=[
      /\bonly\s+(?:(?:be\s+)?(?:done|held)\s+)?(?:at|in)\s+(.+)$/i,
      /\b(?:at|in)\s+only\s+(.+)$/i,
      /\b(?:at|in)\s+(.+?)\s+only[.!?]*$/i
    ];
    for(const re of patterns){
      const m=re.exec(text);
      if(m && m[1].trim() && !ASSISTANT_FIELD_TEMPORAL_OBJECT.test(m[1].trim()))return true;
    }
    return false;
  };
  const exclusive=spatialOnly()
    && !/\b(?:not|isn['’]t|is not)\s+only\b|\b(?:prefer|ideally|if possible)\b/i.test(text);
  const restricted=new RegExp(denial.source,'i').test(text)||exclusive;
  if(restricted&&unrestricted)return 'conflict';
  const polarity=text.replace(/\b(?:does not|doesn['’]t) require a (?:particular|specific) place\b|\bno (?:place|location|geographic) restrictions?\b|\bnot just at (?:a )?saved place\b/gi,'');
  if(unrestricted&&!restricted&&/\b(?:no|not|never|don.t|cannot|can.t|without|except|only)\b/i.test(polarity))return 'conflict';
  return restricted?false:unrestricted?true:null;
}

function assistantFieldCalendarComma(request,start,index){
  const day=`(?:the\\s+)?(?:${assistantOrdinalSource()}|${assistantIntegerSource()}|last|final)`;
  const left=request.slice(Math.max(start,index-40),index);
  const right=request.slice(index+1,index+40);
  if(!new RegExp(`(?:${day})\\s*$`,'i').test(left))return false;
  if(!new RegExp(`^\\s*(?:and\\s+|or\\s+)?(?:${day})\\b`,'i').test(right))return false;
  if(new RegExp(`^\\s*(?:and\\s+|or\\s+)?(?:the\\s+)?(?:\\d+|${assistantIntegerSource()})\\s+(?:minutes?|mins?|hours?|hrs?|meters?|metres?|seconds?|am|pm)\\b`,'i').test(right))return false;
  const around=request.slice(Math.max(0,index-60),Math.min(request.length,index+80));
  return new RegExp(`\\b(?:months?|weeks?|dates?|days?|${ASSISTANT_WEEKDAY_TOKEN})\\b|\\d+(?:st|nd|rd|th)\\b`,'i').test(around);
}

// A destination after "by" is a deadline, even when the verb is unfamiliar.
// Only take a complete calendar operand. Exclude ranges and recurring requests.
function assistantFieldDeadlineOperand(text){
  const match=text.match(/\b(by|till|until)\s+(.+?)(?:\s+to (?:finish|complete|do) (?:this|it))?[.!?]*$/i);
  if(!match||/\b(?:every|each|repeat|snooze|pause|hide|from|allowed|prefer|remind|alarm|plan by|start|series|through|before|after)\b/i.test(text))return null;
  if(!/^by$/i.test(match[1])&&!/\b(?:give me|have|need|deadline|due)\b/i.test(text))return null;
  if(!new RegExp('^(?:today|tomorrow|(?:this |next )?(?:'+ASSISTANT_WEEKDAY_TOKEN+'))$','i').test(match[2]))return null;
  return match[2];
}

function assistantFieldRelevant(def, text){
  const target=assistantEditTarget(text);
  const typoTarget=ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)?target:assistantFieldTypoText(target);
  if(target!==text&&!def.signal?.test(typoTarget)&&!assistantFieldClear(def,target))return false;
  text=target;
  const normText=ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)?text:assistantFieldTypoText(text);
  if(assistantFieldStartMode(normText))return def.id==='reminderStart';
  if(assistantReminderOffCommand(normText))return Boolean(ASSISTANT_FOCUS_REMINDER_EDGES[def.id]);
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(def.id)&&assistantFieldDeadlineOperand(normText))return false;
  const partialWin = typeof assistantParsePartialWindowEdit === 'function'
    ? (assistantParsePartialWindowEdit(normText, null, 'preferred') ? 'preferredWindow'
      : assistantParsePartialWindowEdit(normText, null, 'allowed') ? 'allowedWindow' : null) : null;
  if(partialWin)return def.id === partialWin;
  const dayDeltaOwners = ['allowedWeekdays','preferredWeekdays','appointmentWeekdays','allowedMonthDays','preferredMonthDays']
    .filter(id => assistantFieldDayDelta({id}, normText, null));
  if(dayDeltaOwners.length)return dayDeltaOwners.includes(def.id);
  if(def.id==='earlyWindowDays' && /\bearly\s+(?:mornings?|afternoons?|evenings?|nights?)\b/i.test(text) && !/\b(?:days?|weeks?)\b/i.test(text))return false;
  if(def.id==='delayAllowanceDays' && /\blate\s+(?:mornings?|afternoons?|evenings?|nights?)\b/i.test(text) && !/\b(?:days?|weeks?)\b/i.test(text))return false;
  if(def.id==='frequency' && /\ball at once\b/i.test(text) && !/\b(?:every|each|daily|weekly|times?\s+(?:a|per))\b/i.test(text))return false;
  if(['earlyWindowDays','delayAllowanceDays'].includes(def.id)
    && (/\b(?:due(?: date)?|deadline|plan[- ]by)\b.*\b(?:days?|weeks?|months?|years?) (?:later|earlier)\b/i.test(text)
      || (/^(?:move|push|shift|postpone|delay|reschedule|bring|pull)\b/i.test(assistantFieldDialogue(text).text.trim())
        && !/\b(?:allow(?:ance)?|grace)\b/i.test(text))))return false;
  if(def.id==='durationMinutes' && new RegExp(`^(?:and\\s+)?(?:${assistantSpokenQuantitySource()})\\s*(?:before|ahead|early|earlier|in advance)[.!?]*$`,'i').test(text.trim()))return false;
  if(def.id==='habitKind' && assistantReminderOffPolarity(text))return false;
  if(['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id)
    && /\b(?:alarm|remind\w*|alert|notif\w*)\b/i.test(text))return false;
  const collectionOwner=['places','topics'].find(id=>assistantFieldCollectionOperand(id,text));
  if(collectionOwner)return collectionOwner===def.id;
  const removalOwner=['places','locationPrefs','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','scheduleLinks','weatherProfile'].find(id=>assistantFieldRemovalOperand(id,text));
  if(removalOwner)return removalOwner===def.id;
  // A setting noun is not permission to change that setting. In particular,
  // an icon next to the name must never rename the item, and "stop timing"
  // must never turn a build habit into a stop habit.
  // A single calendar destination is not a repeating weekday restriction.
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(def.id)
    && new RegExp(`\\b(?:today|tomorrow|next\\s+(?:${ASSISTANT_WEEKDAY_TOKEN})|(?:move|push|shift|postpone|reschedule)\\b[^;]*\\b(?:${ASSISTANT_WEEKDAY_TOKEN}))\\b`,'i').test(text)
    && !/\b(?:every|each|only|weekdays|weekends|repeat|weekly|allowed|preferred)\b/i.test(text))return false;
  if(def.id==='name' && ASSISTANT_FIELD_SIGNALS.name.test(text)&&!assistantFieldNaming(text))return false;
  if(def.id==='habitKind' && !assistantFieldHabitMode(text))return false;
  if(def.id==='kind' && assistantFieldHabitMode(text)&&!/\b(?:convert|turn)\b[^,;]*\b(?:habit|task)\b/i.test(text))return false;
  if(def.id==='places' && assistantFieldPlacePreference(text))return false;
  if(def.id==='places'&&ASSISTANT_FIELD_SIGNALS.scheduleLinks.test(text))return false;
  if(def.id==='places' && !/\b(?:places?|locations?|locaton|loction|venue)\b/i.test(text)
    && !(assistantFocusSettings().locations||[]).some(place=>assistantFocusPhraseIn(text,place.name))){
    const locObj=/\b(?:done|happen|take place|do (?:it|this))\s+(?:only\s+)?(?:at|in)(?:\s+(.*))?$/i.exec(text);
    if(locObj && (!locObj[1]?.trim() || ASSISTANT_FIELD_TEMPORAL_OBJECT.test(locObj[1].trim())))return false;
  }
  if(typeof assistantParseConditionalSchedule === 'function' && assistantParseConditionalSchedule(text)
    && ['allowedWeekdays','allowedWindow','preferredWeekdays','preferredWindow','places'].includes(def.id))return false;
  if(def.id==='minGapMinutes'&&ASSISTANT_FIELD_SIGNALS.scheduleLinks.test(text)&&!/\bbetween sessions\b/i.test(text))return false;
  const forecastPlace=assistantFieldForecastPlace(text);
  if(def.id==='showWeather'&&forecastPlace)return false;
  if(def.id==='weatherRules'&&(forecastPlace||ASSISTANT_FIELD_SIGNALS.showWeather.test(text))&&!/\d|\b(?:above|below|warmer|colder|rain|wind|temperature)\b/i.test(text))return false;
  if(def.id==='locationPrefs' && !assistantFieldPlacePreference(text)&&!assistantFieldClear(def,text))return false;
  if(['emoji','exceptionEmoji'].includes(def.id)&&ASSISTANT_FIELD_SIGNALS.exceptionCancelled.test(text)
    &&!ASSISTANT_FIELD_SIGNALS.emoji.test(text))return false;
  if(def.id==='emoji' && ASSISTANT_FIELD_SIGNALS.emojiBgColor.test(text)
    && !/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3/u.test(text)&&!assistantFieldClear(def,text))return false;
  if(def.id==='habitKind' && assistantFieldClearOwners(text).length)return false;
  if(['durationMinutes','earlyWindowDays'].includes(def.id)
    && new RegExp(`\\b(?:${Object.keys(ASSISTANT_MONTH_NAMES).join('|')})\\s+(?:\\d{1,2}(?:st|nd|rd|th)?|${assistantOrdinalSource()}|${assistantIntegerSource()})\\b`,'i').test(text)
    && !/\b(?:minutes?|mins?|hours?|hrs?|days? early|days? in advance)\b/i.test(text))return false;
  if(['appointmentStartDate','appointmentUntil'].includes(def.id)
    && !assistantActionConcreteDay(text,Date.now())
    && /\b(?:occurrence|this (?:one |single )?(?:date|event)|whole series at|event start|start time)\b/i.test(text))return false;
  if(def.id==='reminderStart' && (ASSISTANT_FIELD_SIGNALS.reminderEnd.test(text)||ASSISTANT_FIELD_SIGNALS.reminderMissed.test(text)||ASSISTANT_FIELD_SIGNALS.reminderReset.test(text))
    && !/\b(?:start|beginning)\b/i.test(text))return false;
  if(['minGapMinutes','allowedWindow'].includes(def.id)&&assistantFieldCachedWeekdays(normText))return false;
  if(['dueDate','appointmentStartDate','appointmentUntil'].includes(def.id)&&/\b(?:monthly dates?|permitted dates?|day list)\b/i.test(normText))return false;
  const dialogueText=assistantFieldDialogue(normText).text;
  const monthDays=assistantFieldCachedMonthDays(dialogueText);
  const ordinalRules=assistantFieldCachedOrdinalWeekdays(dialogueText);
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(def.id)&&(monthDays?.length||ordinalRules?.length))return false;
  if(['allowedMonthDays','preferredMonthDays'].includes(def.id)&&ordinalRules?.length)return false;
  if(['allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)&&monthDays?.length&&!ordinalRules?.length)return false;
  if(def.id==='scheduleOptions'&&monthDays?.length&&/\bon or (?:before|after)\b/i.test(normText)&&!/\b(?:alternative|options?|either)\b/i.test(normText))return false;
  if(def.id==='frequency'&&(monthDays?.length||ordinalRules?.length)
    &&!new RegExp(`\\b(?:every|each)\\s+(?:${assistantOrdinalSource()}|${assistantIntegerSource()})\\s+(?:days?|weeks?)\\b`,'i').test(normText)
    &&!/\b(?:once|twice|thrice|times?|sessions?)\b/i.test(normText)
    &&!assistantFieldCachedWeekdays(normText))return false;
  if(def.id==='kind'&&ASSISTANT_FIELD_SIGNALS.habitKind.test(text)&&!/(?:convert|turn|change|make)\b[^,;]*\b(?:to|into|a)\s+(?:habit|task)\b/i.test(text))return false;
  const literal=assistantFieldLiteralOwner(text);
  if(literal && literal.id!==def.id && !assistantFieldMentioned(def,text.slice(0,literal.start)))return false;
  if(!literal&&ASSISTANT_FIELD_SIGNALS.tapStartsSession.test(text)&&['dueTime','appointmentStartMinute','allowedWindow','durationMinutes','reminderStart','timerAutoStopMinutes'].includes(def.id))return false;
  if(!literal&&ASSISTANT_FIELD_SIGNALS.reminderDnd.test(text)&&def.id!=='reminderDnd')return false;
  if(def.id==='reminderDnd'&&!ASSISTANT_FIELD_SIGNALS.reminderDnd.test(text))return false;
  if(def.id!=='reminderSound'&&String(def.id).startsWith('reminder')&&ASSISTANT_FIELD_SIGNALS.reminderSound.test(text)
    &&!/\b(?:start|end|due|deadline|leave|arriv|depart|missed|drop|second|before|lead)\b/i.test(text))return false;
  if(def.id==='repeatMode'&&ASSISTANT_FIELD_SIGNALS.conditionTrigger.test(text)&&! /\b(?:use|switch|make|mode|recurrence)\b/i.test(text))return false;
  if(def.id==='frequency'&&ASSISTANT_FIELD_SIGNALS.repeatMode.test(text)&&!assistantParseRhythm(text))return false;
  if(def.id==='weatherRules'&&ASSISTANT_FIELD_SIGNALS.weatherProfile.test(text)
    &&(assistantFocusSettings().weatherProfiles||[]).some(profile=>assistantFocusPhraseIn(text,profile.name))
    &&! /\b(?:temperature|precipitation|rain|wind|gust|humidity|uv|feels like|above|below|warmer|colder)\b/i.test(text))return false;
  const clears=assistantFieldClearOwners(text);
  if(clears.length&&!clears.includes(def.id))return false;
  if(assistantFieldStartPolicy(text)!=null&&['dueTime','appointmentStartMinute','allowedWindow','preferredWindow','pinned'].includes(def.id))return false;
  if(['dueDate','appointmentStartDate','appointmentUntil'].includes(def.id)&&ASSISTANT_FIELD_SIGNALS.snoozedUntil.test(text))return false;
  if(def.id==='places'&&assistantFieldAnywherePolicy(text)!=null&&/\bsaved places\b/i.test(text))return false;
  if(ASSISTANT_FIELD_SIGNALS.conditionRadiusM.test(text)&&['places','conditionTrigger','allowedWindow'].includes(def.id))return false;
  // A session length next to a distance stays a duration. Guidance asks when a
  // real radius or a saved place is the other reading.
  if(def.id==='durationMinutes'&&ASSISTANT_FIELD_SIGNALS.conditionRadiusM.test(text)&&!/\b(?:minutes?|mins?|session|duration|long)\b/i.test(text))return false;
  if((ASSISTANT_FIELD_SIGNALS.earlyWindowDays.test(text)||ASSISTANT_FIELD_SIGNALS.delayAllowanceDays.test(text))&&def.id==='durationMinutes')return false;
  if(def.id==='exceptionReset'&&!assistantFieldOccurrenceReset(text))return false;
  if(assistantFieldOccurrenceReset(text)
    && ['exceptionCancelled','appointmentStartDate','appointmentUntil','appointmentRepeat','durationMinutes','appointmentStartMinute'].includes(def.id))return false;
  if(['dueDate','planByDate','delayAllowanceDays'].includes(def.id)&&assistantFieldDeadlinePolicy(text)!=null
    &&!new RegExp(`\\d|\\b(?:today|tomorrow|next|${ASSISTANT_WEEKDAY_TOKEN}|${Object.keys(ASSISTANT_MONTH_NAMES).join('|')})\\b`,'i').test(text))return false;
  if(def.id==='frequency'&&ASSISTANT_FIELD_SIGNALS.trackValue.test(text)&&/\b(?:each|every) (?:completion|check[ -]?in|log)\b/i.test(text))return false;
  const deadlineReminder=assistantFieldDeadlineReminder(text),secondReminder=assistantFieldSecondReminder(text);
  if(deadlineReminder && !['reminderDue','reminderDueDays','reminderDueTime','reminderReset'].includes(def.id))return false;
  if(secondReminder && ['reminderStart','reminderStartLead','reminderEnd'].includes(def.id))return false;
  if(def.id.startsWith('reminderDue') && !deadlineReminder && !assistantFieldAllRemindersOff(text))return false;
  if(def.id.startsWith('reminderSecond') && !secondReminder && !assistantFieldAllRemindersOff(text))return false;
  const lead=assistantFieldReminderLead(text);
  if(lead && (ASSISTANT_FIELD_LENGTHS.has(def.id)||['allowedWindow','preferredWindow','dueTime','appointmentStartMinute','earlyWindowDays','breakable','trackValue'].includes(def.id)))return false;
  if(lead && /Lead$/.test(def.id) && def.id!==lead)return false;
  if(lead && Object.hasOwn(ASSISTANT_FOCUS_REMINDER_EDGES,def.id)
    && !/\b(?:off|notifications?|alarms?)\b/i.test(text)
    && !(['reminderDue','reminderSecond'].includes(def.id)&&/\b(?:notify|remind|alert) me\b/i.test(text))
    && !(def.id==='reminderMissed'&&/\b(?:notify|warn) me\b/i.test(text)&&!/\b(?:set|change|adjust)\b[^,;]{0,40}\b(?:lead|advance|timing)\b/i.test(text)))return false;
  const effort=assistantFieldEffortOwner(text);
  if(effort&&def.id==='durationMinutes')return false;
  if(effort&&['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id))return false;
  if(effort&&def.id==='frequency'&&!/\b(?:every|daily|weekly|times? (?:a|per|each))\b/i.test(text))return false;
  if(effort&&ASSISTANT_FIELD_LENGTHS.has(def.id)&&def.id!==effort)return false;
  if(['frequency','allowedWeekdays','allowedMonthDays','allowedOrdinalWeekdays','allowedWindow'].includes(def.id)
    && assistantFieldPreference(text))return false;
  const assignments=ASSISTANT_FIELD_ASSIGNMENTS.map(row=>({...row,match:row.pattern.exec(text)})).filter(row=>row.match).sort((a,b)=>a.match.index-b.match.index);
  const cue=assistantFieldCue(def,text);
  const owner=assignments.filter(row=>!cue || row.match.index<=cue.index).at(-1);
  if(owner && owner.id!==def.id && !(def.id==='name'&&!cue&&assignments[0].match.index>0)
    && !(['dueTime','appointmentStartMinute','exceptionTime'].includes(owner.id) && ['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id))){
    // A sibling instruction after a conjunction owns its own value. Lists and
    // mixed quantities inside the assigned value retain the original owner.
    const between=text.slice(owner.match.index+owner.match[0].length,cue?.index??text.length);
    const complete=cue && assistantFieldAssignmentComplete(owner.id,between);
    if(!complete && !/[,;\n]|\band\b(?=\s+(?:(?:set|change|use|make|pin|prefer)\b|\w+\s+(?:to\b|is\b|[:=])))/i.test(between))return false;
  }
  return ASSISTANT_FIELD_OWNERSHIP.every(rule=>{
    const scope=rule.beforeCue&&cue?text.slice(0,cue.index+cue[0].length):text;
    return !rule.fields.includes(def.id)
      || (rule.require ? rule.require.test(scope) : !rule.when.test(scope) || Boolean(rule.unless?.test(scope)));
  });
}

function assistantFieldAssignmentComplete(id,text){
  // Boundary metadata only: a complete assigned value can be followed by a
  // sibling instruction without a conjunction ("duration to 20 minutes at
  // 6pm"). These reads never stage values or recover a declined extraction.
  if(ASSISTANT_FIELD_LENGTHS.has(id))return assistantDurationHits(text).length>0;
  if(id==='frequency')return Boolean(assistantParseRhythm(text));
  if(['dueTime','appointmentStartMinute','exceptionTime'].includes(id))return assistantParseClock(text)!=null;
  if(['dueDate','planByDate','appointmentStartDate','appointmentUntil'].includes(id))return assistantParseDue(text)!=null;
  if(id==='priority')return assistantParsePriority(text)!=null;
  if(ASSISTANT_FIELD_QUANTITIES[id])return assistantFieldQuantity({id,label:id},text).ok;
  return false;
}

// Keep the operator with the quantity. Reading only "10 minutes" from
// "shorten by 10 minutes" would replace the length instead of changing it.
const ASSISTANT_DURATION_DELTA = new RegExp(`^(add|extend|increase|lengthen|reduce|decrease|shorten|subtract|cut|take off) (?:(?:it|this|that|(?:the |its )?(?:duration|session length|session)) )?(?:by |another )?(${assistantSpokenQuantitySource()})(?: (?:to|from) (?:it|this|the duration|the session))?$`,'i');
const ASSISTANT_DURATION_COMPARATIVE = new RegExp(`^(${assistantSpokenQuantitySource()}) (longer|shorter|more|less)$`,'i');
function assistantFieldDurationOperation(text){
  const value=assistantFieldDialogue(text).text.replace(/[.!?]+$/,'');
  if(/^(?:twice as long|double (?:it|the duration|the session length))$/i.test(value))return {factor:2};
  if(/^(?:half as long|halve (?:it|the duration)|half it|cut (?:it|that|this|the duration|the session length) in half)$/i.test(value))return {factor:0.5};
  const extra=value.match(new RegExp('^(?:(?:i need|give me|allow|add) )?(?:(?:an? )?extra|another|an? additional) ('+assistantSpokenQuantitySource()+')(?: (?:on|for|to) (?:it|this|that|the session))?$','i'));
  const less=value.match(new RegExp('^(?:take|shave|cut) ('+assistantSpokenQuantitySource()+') off(?: (?:it|this|that|the duration|the session))?$','i'));
  const byComp=value.match(new RegExp('^(?:shorter|longer) by ('+assistantSpokenQuantitySource()+')$','i'));
  if(extra||less||byComp){
    const minutes=assistantParseDuration((extra||less||byComp)[1]);
    const neg=Boolean(less || (byComp && /^shorter/i.test(value)));
    return minutes==null?null:{minutes:neg?-minutes:minutes};
  }
  const delta=value.match(ASSISTANT_DURATION_DELTA);
  const comparative=value.match(ASSISTANT_DURATION_COMPARATIVE);
  if(!delta&&!comparative)return null;
  const minutes=assistantParseDuration(delta?delta[2]:comparative[1]);
  const subtract=/^(?:reduce|decrease|shorten|subtract|cut|take off|shorter|less)$/i.test(delta?delta[1]:comparative[2]);
  return minutes==null?null:{minutes:subtract?-minutes:minutes};
}

// A mode without an edge refers to the open item's start. Match the
// whole command so a clock time, deadline, travel or end cue cannot be lost.
function assistantFieldStartMode(text){
  const command=assistantFieldDialogue(text.trim()).text.replace(/[.!?]+$/,'');
  if(assistantReminderOffCommand(command))return null;
  if(/^(?:buzz me|ping me|give me a heads[ -]up|notify me|remind me) (?:when (?:it|this) (?:starts|begins)|when it['’]s time|(?:at|on|upon) (?:the |its )?start)$/i.test(command))return 'notification';
  const match=command.match(/^(?:(set up|set|add|enable|use|give (?:it|this) (?:an?|the)|turn on|disable|turn off|switch off|stop|remove|cancel|clear|mute|silence) )?(?:(?:an?|the|my|its) )?(?:start )?(ringing alarms?|alarms?|notifications?|alerts?|reminders?)(?: (on|off|for (?:this|it|this item)|(?:at|on|upon) (?:the |its )?start|(?:for )?when (?:it|this) (?:starts|begins)))?$/i);
  if(!match)return null;
  const [,verb,mode,tail]=match;
  if(/^(?:disable|turn off|switch off|stop|remove|cancel|clear|mute|silence)$/i.test(verb))return /^on$/i.test(tail)?null:'off';
  if(/^off$/i.test(tail))return /^(?:enable|turn on)$/i.test(verb)?null:'off';
  if(!verb&&!tail&&/^reminder$/i.test(mode))return null;
  return /alarm/i.test(mode)?'alarm':'notification';
}

function assistantFieldMentioned(def,text){
  return Boolean(assistantFieldCue(def,text));
}

function assistantFieldCue(def,text,from=0){
  const normText=ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)?text:assistantFieldTypoText(text);
  if(from===0){
    if(def.id==='dueDate'&&assistantFieldDeadlineOperand(normText))return /^.*$/s.exec(text);
    if(def.id==='durationMinutes'&&assistantFieldDurationOperation(normText))return /^.*$/s.exec(text);
    if(def.id==='reminderStart'&&assistantFieldStartMode(normText))return /^.*$/s.exec(text);
    if(['allowedWindow','preferredWindow'].includes(def.id)&&typeof assistantParsePartialWindowEdit==='function'
      &&assistantParsePartialWindowEdit(normText,null,def.id==='preferredWindow'?'preferred':'allowed'))return /^.*$/s.exec(text);
    if(def.id==='frequency'&&assistantFieldPartialFrequency(normText))return /^.*$/s.exec(text);
    if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays','allowedMonthDays','preferredMonthDays'].includes(def.id)
      &&assistantFieldDayDelta(def,normText,null))return /^.*$/s.exec(text);
    if(assistantFieldCollectionOperand(def.id,text))return /^.*$/s.exec(text);
    if(def.id==='scheduleOptions' && typeof assistantParseConditionalSchedule === 'function' && assistantParseConditionalSchedule(text))return /^.*$/s.exec(text);
    if(def.id==='scheduleLinks'&&/^(?:also|add)\b[^,;]*\b(?:before|after)\b/i.test(assistantFieldDialogue(text).text)
      &&typeof load==='function'&&load().some(item=>item&&item.name&&assistantFocusPhraseIn(text.slice(text.search(/\b(?:before|after)\b/i)),item.name)))return /^.*$/s.exec(text);
    if(def.id==='locationPrefs'&&assistantFieldPlacePreference(text))return /^.*$/s.exec(text);
    if(def.id==='breakable'){
      const explicit=/\b(?:split(?:ting|table)?|unbreakable|breakable|broken\s+(?:in|into)|break(?:ing)?\s+(?:(?:it|this|that)\s+)?(?:in|into)|continuous|uninterrupted|several sittings|separate pieces|one (?:go|sitting|session|pass)|all at once|non[ -]?stop)\b/i.exec(normText);
      if(explicit)return normText===text?explicit:/^.*$/s.exec(text);
    }
    if(def.id==='appointmentStartMinute'&&/^use .+ for the event start$/i.test(text))return /^.*$/s.exec(text);
    if(assistantFieldRemovalOperand(def.id,text))return /^.*$/s.exec(text);
    if(['allowedWindow','allowedTimeFixedStart','dueTime','appointmentStartMinute'].includes(def.id)&&assistantFieldFixedClock(text)!=null)return /^.*$/s.exec(text);
    const target=assistantEditTarget(text);
    if(target!==text)return assistantFieldCue(def,target)?/^.*$/s.exec(text):null;
    if(['allowedWeekdays','appointmentWeekdays'].includes(def.id)&&def.signal?.test(normText)&&assistantFieldCachedWeekdays(normText))return /^.*$/s.exec(text);
    if(['allowedMonthDays','preferredMonthDays'].includes(def.id)&&def.signal?.test(normText)&&assistantFieldCachedMonthDays(assistantFieldDialogue(normText).text)?.length)return /^.*$/s.exec(text);
    if(['allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)&&def.signal?.test(normText)&&assistantFieldCachedOrdinalWeekdays(assistantFieldDialogue(normText).text)?.length)return /^.*$/s.exec(text);
  }
  if(from===0&&def.id==='hardDue'&&assistantFieldDeadlinePolicy(text)!=null)return /^.*$/s.exec(text);
  if(from===0&&def.id==='allowedTimeFixedStart'&&assistantFieldStartPolicy(text)!=null)return /^.*$/s.exec(text);
  if(from===0&&assistantFieldReminderLead(text)===def.id)return /^.*$/s.exec(text);
  if(from===0&&(assistantFieldClear(def,text)||assistantReminderOffCommand(text)&&/^reminder(?:Start|Second|Due|End|TravelStart|TravelEnd|Missed)$/.test(def.id)))return /^.*$/s.exec(text);
  const preferred={preferredWeekdays:'allowedWeekdays',preferredMonthDays:'allowedMonthDays',preferredOrdinalWeekdays:'allowedOrdinalWeekdays',preferredWindow:'allowedWindow'}[def.id];
  if(preferred&&assistantFieldPreference(text)&&ASSISTANT_FIELD_SIGNALS[preferred].test(text)){
    if(['preferredWeekdays','preferredWindow'].includes(def.id)
      && ASSISTANT_FIELD_SIGNALS.allowedWeekdays.test(text) && ASSISTANT_FIELD_SIGNALS.allowedWindow.test(text)){
      const signal=ASSISTANT_FIELD_SIGNALS[preferred];
      for(const match of text.matchAll(new RegExp(signal.source,signal.flags.replace(/g/g,'')+'g'))){
        if(match.index>=from)return match;
      }
    }
    if(from===0)return /^.*$/s.exec(text);
  }
  if(from===0&&def.id==='preferredMonthDays'&&assistantFieldPreference(text)&&!ASSISTANT_FIELD_SIGNALS.allowedWindow.test(text)&&!/\b(?:hours?|am|pm)\b|:/i.test(text)
    &&new RegExp(`\\b(?:${assistantOrdinalSource()}|${assistantIntegerSource()})\\b`,'i').test(text)
    &&!new RegExp(`\\b(?:${ASSISTANT_WEEKDAY_TOKEN})s?\\b`,'i').test(text))return /^.*$/s.exec(text);
  const signal=def.signal;
  if(signal){
    // A quantity attached to a solar/prayer anchor is a window offset. It
    // cannot also nominate a session length or cut that window's evidence.
    const offsets=def.id==='durationMinutes'?Array.from(text.matchAll(new RegExp(`(?<!\\w)${ASSISTANT_FIELD_OFFSET}\\b`,'gi'))):[];
    for(const match of text.matchAll(new RegExp(signal.source,signal.flags.replace(/g/g,'')+'g'))){
      if(match.index<from)continue;
      if(!offsets.some(offset=>match.index<offset.index+offset[0].length&&match.index+match[0].length>offset.index))return match;
    }
    if(from===0&&normText!==text&&signal.test(normText))return /^.*$/s.exec(text);
  }
  for(const pattern of [def.labelSignal,ASSISTANT_FIELD_ASSIGNMENTS.find(field=>field.id===def.id)?.pattern]){
    if(!pattern)continue;
    const match=Array.from(text.matchAll(new RegExp(pattern.source,pattern.flags.replace(/g/g,'')+'g'))).find(match=>match.index>=from);
    if(match)return match;
  }
  return null;
}

function assistantFieldLiteralOwner(text){
  for(const [id,instruction] of Object.entries(ASSISTANT_FIELD_TEXT_INSTRUCTIONS)){
    const cue=instruction.signal.exec(text);
    if(!cue || id==='name' && /^(?:called|named)$/i.test(cue[0]))continue;
    const source=text.slice(cue.index),value=assistantFieldStripPrefix(source,instruction.prefix);
    if(value && value!==source)return {id,start:text.length-value.length,instructionStart:cue.index};
  }
  return null;
}

function assistantFieldDialogue(text){
  let start=0,end=text.length,match;
  // These only mark dialogue boundaries. Negation, alternatives, preferences,
  // ordinals, units and before/after qualifiers remain in the evidence.
  const leading=/^(?:(?:hi|hello|hey|um|please|actually|okay|ok|instead)\b[,\s]*|(?:can|could|would)\s+(?:you|u)\s+|the\s+|(?:make|change|set|move)\s+(?:it|this|that)(?:\s+to)?\s+)/i;
  while((match=leading.exec(text.slice(start,end)))&&match[0].length)start+=match[0].length;
  const trailing=/(?:^|\s)(?:please|pls|instead|thanks)[.!?]*$/i;
  while((match=trailing.exec(text.slice(start,end)))&&match[0].length)end=start+match.index;
  while(start<end&&/\s/.test(text[start]))start++;
  while(end>start&&/\s/.test(text[end-1]))end--;
  return {start,end,text:text.slice(start,end)};
}

function assistantFieldNaming(text){
  return /\b(?:rename|call (?:it|this|that)|(?:name|title)\s*(?::|=|to\b|is\b|should\b|with\b)|(?:change|set)\s+(?:the |its |this item's )?(?:name|title)|(?:name|title)\s+(?:it|this|that))\b/i.test(text)
    || /^(?:name|title|named|called)\b/i.test(text)
    || /\b(?:create|add|new)\b/i.test(text);
}

function assistantFieldHabitMode(text){
  return /^(?:build|keepup|limit|reduce|stop|zero)$/i.test(text.trim())
    || /\b(?:build(?:ing)?|limit(?:ing)?|reduce|stop(?:ping)?)\s+(?:(?:this|the|a|my)\s+)?habit\b/i.test(text)
    || /\b(?:habit|goal|mode)\b[^,;]*\b(?:build(?:ing)?|limit(?:ing)?|reduce|stop(?:ping)?)\b/i.test(text)
    || /\b(?:cut down on this|do less of)\b/i.test(text)
    || /\b(?:build|limit|reduce|stop) (?:it|this|that)(?: one)?(?:[.!?]|$)/i.test(text.trim());
}

function assistantFieldPlacePreference(text){
  if(!assistantFieldPreference(text)&&!/\b(?:avoid|(?:de)?prioriti[sz]e)\b/i.test(text))return false;
  return /\b(?:places?|locations?)\b/i.test(text)
    || (assistantFocusSettings().locations||[]).some(place=>assistantFocusPhraseIn(text,place.name))
    || Boolean(assistantFieldPlacePreferenceOperand(text)?.rows.every(row=>assistantFocusMatchCatalog(assistantFocusSettings().locations||[],row.name).ok));
}

function assistantFieldForecastPlace(text){
  return /\b(?:weather|forecast)\b/i.test(text)
    && (assistantFocusSettings().locations||[]).some(place=>assistantFocusPhraseIn(text,place.name));
}

function assistantFieldOccurrenceReset(text){
  if(/^reset this (?:date|occurrence)(?: to the usual time)?$/i.test(text.trim()))return true;
  if(/\bback to the regular time\b/i.test(text))return true;
  return ASSISTANT_FIELD_SIGNALS.exceptionReset.test(text)&&/\b(?:series|overrides?|usual values|special settings|reset this (?:date|occurrence))\b/i.test(text)
    && !/\b(?:time|duration|emoji|icon|colou?r|start)\b/i.test(text);
}

// Partial frequency edits on an existing habit: change only periodDays or
// timesPerPeriod without overwriting the sibling part.
function assistantFieldPartialFrequency(text){
  const source=assistantFieldTypoText(assistantFieldDialogue(text).text).replace(/[.!?]+$/,'').trim();
  if(!source||/\b(?:not|never|don['’]t|without|or)\b/i.test(source))return null;
  if(assistantParseRhythm(source))return null;
  const periodMatch=source.match(/^(?:(?:change|set|make|update|adjust)\s+)?(?:(?:the|its|my)\s+)?(?:period(?:\s+length)?|cycle(?:\s+length)?)(?:\s+(?:to|is|should be))?\s*:?\s*(.+)$/i);
  if(periodMatch){
    const raw=periodMatch[1].trim();
    const days=/^(?:a\s+|one\s+)?fortnight$/i.test(raw)?14
      :/^(?:a\s+|one\s+)?week$/i.test(raw)?7
      :/^(?:a\s+|one\s+)?day$/i.test(raw)?1
      :assistantParseQuantity(raw,{day:1,days:1,week:7,weeks:7,fortnight:14,fortnights:14},1,365)
      ??assistantParseExactCount(raw,1,365);
    if(days!=null&&Number.isInteger(days)&&days>=1&&days<=365){
      return {ok:true,changes:[{field:'periodDays',op:'set',value:days}]};
    }
    return {ok:false,error:'Specify a period length in days or weeks, such as 14 days or 2 weeks.'};
  }
  const countMatch=source.match(new RegExp(`^(?:(?:change|set|make|update|adjust|bump|increase|decrease)\\s+)?(?:(?:it|this)\\s+(?:to|up to|down to)\\s+)?(?:(?:(?:the|its|my)\\s+)?times(?:\\s+per\\s+period)?(?:\\s+(?:to|is|should be))?\\s*:?\\s*)(${assistantIntegerSource()}|once|twice|thrice)(?:\\s+times?(?:\\s+per\\s+period)?)?$`,'i'))
    || source.match(new RegExp(`^(?:(?:change|set|make|update|adjust|bump|increase|decrease)\\s+)?(?:(?:it|this)\\s+(?:to|up to|down to)\\s+)?(${assistantIntegerSource()}|once|twice|thrice)\\s+times(?:\\s+per\\s+period)?$`,'i'));
  if(countMatch){
    const token=countMatch[1].toLowerCase();
    const count=token==='once'?1:token==='twice'?2:token==='thrice'?3:assistantParseExactCount(token,1,50);
    if(count!=null&&Number.isInteger(count)&&count>=1&&count<=50){
      return {ok:true,changes:[{field:'timesPerPeriod',op:'set',value:count}]};
    }
    return {ok:false,error:'Specify how many times per period, such as 3 times.'};
  }
  return null;
}

// Add or remove individual weekdays or month days without restating the entire set.
function assistantFieldDayDelta(def,text,session){
  const isWeekday=['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(def.id);
  const isMonthDay=['allowedMonthDays','preferredMonthDays'].includes(def.id);
  if(!isWeekday&&!isMonthDay)return null;
  const isPref=def.id.startsWith('preferred');
  const source=assistantFieldTypoText(assistantFieldDialogue(text).text).replace(/[.!?]+$/,'').trim();
  if(!source)return null;
  if(isPref&&!/\b(?:prefer\w*|favou?r\w*)\b/i.test(source))return null;
  if(!isPref&&/\b(?:prefer\w*|favou?r\w*)\b/i.test(source))return null;
  const addMatch=source.match(/^(?:also\s+)?(?:add|include)\s+(.+?)(?:\s+(?:to|in|into|as)\s+(?:the\s+|its\s+|my\s+)?(?:allowed|preferred|repeat)?\s*(?:weekdays?|days?(?:\s+of\s+the\s+(?:week|month))?|month(?:ly)?\s*days?))?$/i)
    || source.match(/^also\s+(?:allow|prefer|on)\s+(.+)$/i);
  const remMatch=source.match(/^(?:remove|drop)\s+(.+?)(?:\s+from\s+(?:the\s+|its\s+|my\s+)?(?:allowed|preferred|repeat)?\s*(?:weekdays?|days?(?:\s+of\s+the\s+(?:week|month))?|month(?:ly)?\s*days?))?$/i)
    || source.match(/^take\s+(.+?)\s+off(?:\s+(?:the\s+|its\s+|my\s+)?(?:allowed|preferred|repeat)?\s*(?:weekdays?|days?(?:\s+of\s+the\s+(?:week|month))?|month(?:ly)?\s*days?))?$/i)
    || source.match(/^stop\s+(?:allowing|preferring|favou?ring)\s+(.+)$/i);
  const match=addMatch||remMatch;
  if(!match)return null;
  if(assistantFieldClearOwners(source).length)return null;
  const op=remMatch?'remove':'add';
  const rawOperand=match[1].replace(/\s+(?:from|to|in|into)\s+(?:the\s+|its\s+|my\s+)?(?:allowed|preferred|repeat)?\s*(?:weekdays?|days?(?:\s+of\s+the\s+(?:week|month))?|month(?:ly)?\s*days?)$/i,'').trim();
  if(!rawOperand)return null;
  if(isWeekday){
    const days=assistantFieldCachedWeekdays(rawOperand);
    if(!days||!days.length)return null;
    if(!session)return {op,days};
    const baseline=assistantFocusMaterialize(session);
    const current=def.id==='appointmentWeekdays'
      ?(baseline.appointment&&Array.isArray(baseline.appointment.weekdays)?baseline.appointment.weekdays.slice():[])
      :(Array.isArray(baseline[def.id])?baseline[def.id].slice():[]);
    let next;
    if(op==='add'){
      next=[...new Set(current.concat(days))].sort((a,b)=>a-b);
    }else{
      const base=current.length?current:(def.id==='allowedWeekdays'?[0,1,2,3,4,5,6]:[]);
      next=base.filter(d=>!days.includes(d));
      if(!next.length&&def.id==='allowedWeekdays'){
        return {ok:false,error:'Removing that leaves no allowed weekdays. Clear allowed weekdays to allow any day, or pick which days to allow.'};
      }
    }
    return {ok:true,changes:[{field:def.id,op:next.length?'set':'clear',value:next.length?next:null}]};
  }
  // Month days: require either an explicit month-day cue or ordinal/date tokens
  // (never swallow bare weekday names or place names).
  const monthCue=/\b(?:month(?:ly)?\s*days?|days?\s+of\s+(?:the\s+)?month|of\s+(?:each|every|the)\s+month)\b/i.test(source)
    || new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)|${assistantOrdinalSource()})\\b`,'i').test(rawOperand);
  if(!monthCue||new RegExp(`\\b(?:${ASSISTANT_WEEKDAY_TOKEN})s?\\b`,'i').test(rawOperand))return null;
  const dates=assistantFieldCachedMonthDays(rawOperand);
  if(!dates||!dates.length)return null;
  if(!session)return {op,dates};
  const baseline=assistantFocusMaterialize(session);
  const current=Array.isArray(baseline[def.id])?baseline[def.id].slice():[];
  const next=op==='add'
    ?[...new Set(current.concat(dates))].sort((a,b)=>a-b)
    :current.filter(d=>!dates.includes(d));
  if(op==='remove'&&!next.length&&def.id==='allowedMonthDays'){
    return {ok:false,error:'Removing that leaves no allowed month days. Clear allowed month days to allow any date, or pick which dates to allow.'};
  }
  return {ok:true,changes:[{field:def.id,op:next.length?'set':'clear',value:next.length?next:null}]};
}

// Removal keeps the operand until after model evidence selection. It subtracts
// only that value from the current draft; clearing one place or calendar rule
// must not clear its siblings.
function assistantFieldRemovalOperand(id,text){
  const edit=assistantFieldCollectionOperand(id,text);
  if(edit?.op==='remove')return edit.operand;
  const patterns={
    places:/^(?:remove|drop)\s+(.+?)\s+from (?:the )?(?:assigned |allowed )?(?:places|locations)$/i,
    locationPrefs:/^stop preferring\s+(.+?)\s+without removing its place assignment$/i,
    preferredMonthDays:/^stop favou?ring\s+(.+?)$/i,
    allowedOrdinalWeekdays:/^remove\s+(.+?)\s+monthly restriction$/i,
    preferredOrdinalWeekdays:/^remove\s+(.+?)\s+monthly preference$/i,
    scheduleLinks:/^(?:it no longer has to follow|(?:remove|drop|delete|clear)\s+(?:the\s+)?(?:order(?:\s+link)?|schedule\s+link)\s+(?:with|to|before|after)|(?:it\s+)?(?:no longer|doesn['’]t|does not|don['’]t|do not)\s+(?:need|have)\s+(?:it\s+|this\s+)?(?:to\s+(?:be|go|follow)\s+)?(?:before|after|follow))\s+(.+?)$/i,
    weatherProfile:/^detach\s+(.+?)\s+weather profile$/i
  };
  const operand=patterns[id]?.exec(assistantFieldDialogue(text).text)?.[1]||'';
  return id==='preferredMonthDays'&&!/\bmonth\b/i.test(operand)?'':operand;
}

// List edits keep their verb until after Needle selects the complete evidence.
// Match the whole saved name before stripping a field noun: a saved place may
// itself be called "Home Location". Unknown operands remain intact and ask.
function assistantFieldCollectionOperand(id,text){
  if(!['places','topics'].includes(id))return null;
  const source=assistantFieldDialogue(text).text;
  const match=source.match(/^(add|include|remove|drop)\s+(.+)$/i);
  if(!match)return null;
  if(assistantFieldClearOwners(source).length)return null;
  const op=/^(?:remove|drop)$/i.test(match[1])?'remove':'add';
  const label=id==='places'?'places?|locations?|locaton|loction':'topics?|tags?|categor(?:y|ies)';
  const settings=assistantFocusSettings();
  const catalog=id==='places'?(settings.locations||[]):(settings.topics||[]).map(name=>({id:name,name}));
  let operand=match[2].trim();
  const labeled=new RegExp(`^(?:the\\s+)?(?:${label})\\s+|\\s+(?:${label})$`,'i').test(operand);
  if(!assistantFocusMatchCatalog(catalog,operand).ok){
    operand=operand.replace(new RegExp(`\\s+(?:from|to) (?:the )?(?:assigned |allowed )?(?:${label})$`,'i'),'');
    if(!assistantFocusMatchCatalog(catalog,operand).ok)operand=operand
      .replace(new RegExp(`^(?:the\\s+)?(?:${label})\\s+`,'i'),'')
      .replace(new RegExp(`\\s+(?:${label})$`,'i'),'').trim();
  }
  // Bare saved place names are enough; topics need their noun to avoid
  // interpreting "Add Home" as both a topic and a place.
  if(!operand||!labeled&&(id==='topics'||!assistantFocusMatchCatalog(catalog,operand).ok))return null;
  return {op,operand};
}

function assistantFieldCollectionValue(def,text,session){
  const edit=assistantFieldCollectionOperand(def.id,text);
  if(!edit)return null;
  const baseline=session._fieldBaseline||assistantFocusMaterialize(session);
  const before=(baseline[def.id==='places'?'locationIds':'topics']||[]).slice();
  const parsed=assistantFocusNormalize(def.id,edit.operand,session);
  // A removal cannot create a new topic through the free-text topic normalizer.
  const unknownTopic=def.id==='topics'&&edit.op==='remove'&&parsed.ok
    &&parsed.value.some(value=>!before.includes(value));
  if(!parsed.ok||unknownTopic)return {...parsed,ok:false,collectionEdit:edit,
    error:`I couldn’t match “${edit.operand}” in the ${edit.op} instruction. Choose the final ${def.label.toLowerCase()} for this item.`,selection:before};
  const delta={...edit,ids:parsed.value};
  const value=edit.op==='add'?[...new Set(before.concat(delta.ids))]:before.filter(id=>!delta.ids.includes(id));
  return {ok:true,collectionEdit:delta,changes:[{field:def.id,op:value.length?'set':'clear',value:value.length?value:null,collectionEdits:[delta]}]};
}

function assistantFieldRemoveValue(def,text,session){
  let operand=assistantFieldRemovalOperand(def.id,text);
  if(!operand)return null;
  const baseline=assistantFocusMaterialize(session);
  const fail=()=>({ok:false,error:`Which existing value should I remove from ${def.label.toLowerCase()}?`});
  if(def.id==='scheduleLinks'){
    const found=assistantMatchByName(load().filter(item=>item.hid!==session.targetId),operand);
    if(!found.ok)return fail();
    const before=baseline.scheduleLinks||[];
    const dir=/\bbefore\b/i.test(text)?'before':/\b(?:after|follow)\b/i.test(text)?'after':null;
    const value=before.filter(link=>link.anchorHid!==found.item.hid||(dir&&link.direction!==dir));
    if(value.length===before.length)return fail();
    return {ok:true,changes:[{field:def.id,op:value.length?'set':'clear',value:value.length?value:null}]};
  }
  if(def.id==='weatherProfile'){
    const found=assistantMatchByName(assistantFocusSettings().weatherProfiles||[],operand);
    if(!found.ok||baseline.weatherProfileId!==found.item.id)return fail();
    return {ok:true,changes:[{field:def.id,op:'clear',value:null}]};
  }
  if(def.id.endsWith('OrdinalWeekdays'))operand=operand.replace(/-/g,' ')+' of each month';
  const parsed=assistantFocusNormalize(def.id==='locationPrefs'?'places':def.id,operand,session);
  if(!parsed.ok||!Array.isArray(parsed.value))return fail();
  const gone=new Set(parsed.value.map(value=>JSON.stringify(value)));
  if(def.id==='locationPrefs'){
    const value=Object.fromEntries(Object.entries(baseline.locationPrefs||{}).filter(([id])=>!gone.has(JSON.stringify(id))));
    return {ok:true,changes:[{field:def.id,op:Object.keys(value).length?'set':'clear',value:Object.keys(value).length?value:null}]};
  }
  const value=(baseline[def.id==='places'?'locationIds':def.id]||[]).filter(value=>!gone.has(JSON.stringify(value)));
  return {ok:true,changes:[{field:def.id,op:value.length?'set':'clear',value:value.length?value:null}]};
}

function assistantFieldSource(def, request, spans){
  const meaningful=span=>{
    if(!assistantFieldRelevant(def,span.text))return false;
    if(def.id==='places' && /^trigger (?:is )?location$/i.test(span.text))return false;
    if(def.id==='durationMinutes'){
      const length=assistantFieldCue(def,span.text);
      if(!length&&def.signal.test(span.text))return false;
      for(const id of ['minGapMinutes','minChunkMinutes','timerAutoStopMinutes','autoMarkMinutes']){
        const setting=ASSISTANT_FIELD_SIGNALS[id].exec(span.text);
        if(setting && (!length || setting.index<=length.index))return false;
      }
    }
    return true;
  };
  spans=spans.filter(meaningful);
  if(!spans.length)return [];
  const score=span=>{
    const text=span.text;
    let n=assistantFieldMentioned(def,text)?20:0;
    const words=new Set(assistantFocusNorm(def.aliases).split(' ').filter(w=>w.length>3));
    for(const word of words)if(new RegExp(`\\b${word}\\b`,'i').test(text))n++;
    if(def.id==='name' && span===spans[0])n+=5;
    if(def.id==='name'&&!ASSISTANT_FIELD_SIGNALS.name.test(text)){
      const cue=ASSISTANT_FIELD_SIGNALS.allowedWindow.exec(text);
      if(cue&&/^(?:allowed|preferred?|only|time|hours|window)?\s*$/i.test(text.slice(0,cue.index)))n=-1;
    }
    return n;
  };
  const ranked=spans.map(span=>({span,score:score(span)})).sort((a,b)=>b.score-a.score || a.span.start-b.span.start);
  const threshold=ranked.some(row=>row.score>=20)?20:1;
  const selected=ranked.filter(row=>row.score>=threshold).map(row=>row.span).sort((a,b)=>a.start-b.start);
  const source=selected.length ? selected : [ranked[0].span];
  return source.flatMap(span=>{
    const own=assistantFieldCue(def,span.text);
    if(!own && def.id!=='name')return [span];
    // Keep quantities preceding their labels and qualifiers such as immediately.
    const reader=ASSISTANT_FIELD_READERS[def.id]||{};
    const calendarHead=['allowedMonthDays','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)
      && /^(?:allow (?:the )?monthly|the permitted dates|restrict (?:it|this|that) to)/i.test(span.text);
    const whole=calendarHead||reader.retainPrefix&&(!ASSISTANT_FIELD_LENGTHS.has(def.id)||assistantDurationHits(span.text).length<2)
      ||def.id==='appointmentStartMinute'&&/\bthis (?:one )?(?:occurrence|date|event)\b/i.test(span.text);
    let start=whole||assistantFieldClear(def,span.text)?0:own.index, end=span.text.length;
    if(['allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)){
      const month= /\b(?:month['’]s|monthly(?:\s+rule(?:\s+should be)?)?)\s*$/i.exec(span.text.slice(0,start));
      if(month)start=month.index;
    }
    const sign=span.text.slice(0,start).match(/[-+−]\s*$/);
    if(sign)start-=sign[0].length;
    const instruction=ASSISTANT_FIELD_TEXT_INSTRUCTIONS[def.id];
    const named=!assistantFieldCollectionOperand(def.id,span.text) && instruction && own && assistantFieldStripPrefix(span.text.slice(own.index),instruction.prefix);
    if(named && named!==span.text.slice(own.index))start=span.text.length-named.length;
    // A leading length belongs to the session, while the title follows it.
    // Keep the remaining original words available to the name extractor.
    if(def.id==='name' && !named){
      const length=ASSISTANT_FIELD_SIGNALS.durationMinutes.exec(span.text);
      if(length && /^(?:please\s+)?(?:add|create|make)\s+(?:a|an)\s*$/i.test(span.text.slice(0,length.index)))start=length.index+length[0].length;
    }
    const prefix=span.text.slice(0,start);
    // Earlier windows cannot pull a later session-length excerpt back across
    // its boundary. A temporal qualifier immediately before the length still
    // belongs to that length and must remain available for validation.
    const temporal=def.id==='durationMinutes'
      ?/\b(?:before|after|between|from|until|through|earlier|later)\s*$/i
      :/\b(?:before|after|between|from|until|through|earlier|later)\b/i;
    const calendarPrefix=['allowedMonthDays','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)
      && /\b(?:except|excluding|penultimate|to last|last but one)\b/i.test(prefix);
    const windowWeekdayPrefix=['allowedWindow','preferredWindow'].includes(def.id)
      && Boolean(assistantParseWeekdaySet(def.id==='preferredWindow'?prefix.replace(/^\s*prefer(?:red|ably)?\s+/i,''):prefix));
    const prefixModifier=def.id==='preferredWindow'&&windowWeekdayPrefix
      ?/\b(?:no|not|never|don.t|without|or|minus|negative|avoid|keep|unchanged|clear|remove|drop|rid|off)\b/i
      :/\b(?:no|not|never|don.t|without|or|minus|negative|prefer|avoid|keep|unchanged|clear|remove|drop|rid|off)\b/i;
    if(prefixModifier.test(prefix)||(!windowWeekdayPrefix&&temporal.test(prefix))||calendarPrefix)start=0;
    // Retrieval boundaries, not values: keep the untouched source between
    // setting cues. Coupled lengths (chunks/gaps/timers) keep their units.
    for(const [id,signal] of Object.entries(ASSISTANT_FIELD_SIGNALS)){
      if(!assistantFieldRelevant({id,signal},span.text))continue;
      if(id==='dueDate' && def.id==='name'&&!named){const date=signal.exec(span.text);if(date&&date.index>start)end=Math.min(end,date.index);continue;}
      if(!id.startsWith('reminder')&&!['name','frequency','durationMinutes','dueTime','appointmentStartMinute','allowedWeekdays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays','allowedWindow','preferredWindow','allowedMonthDays','preferredMonthDays','topics','priority','pinned','emoji','links','minGapMinutes','minChunkMinutes','timerAutoStopMinutes','autoMarkMinutes'].includes(id))continue;
      if(id===def.id || ['kind','habitKind','emojiBgColor','dueDate','allowedTimeFixedStart','preferredWeekdays'].includes(id))continue;
      if(named && def.id==='name')continue;
      if(reader.shares?.includes(id))continue;
      if(['frequency','allowedWindow'].includes(def.id)&&['frequency','allowedWindow'].includes(id) && /\bevery (?:morning|afternoon|evening|night)\b/i.test(span.text))continue;
      if(def.id.startsWith('reminder') && ['durationMinutes','dueTime','appointmentStartMinute','allowedWindow'].includes(id))continue;
      if(/Lead$/.test(def.id)&&id.startsWith('reminder'))continue;
      const other=assistantFieldCue({id,signal},span.text,own?own.index+own[0].length:start);
      if(other && other.index>=(own?own.index+own[0].length:start) && (other.index>start||def.id==='name'&&!own))end=Math.min(end,other.index);
    }
    // A connector leading into a sibling setting belongs to that sibling,
    // whether the preceding value is a title or a structured restriction.
    if((def.id==='name'||!ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)) && end<span.text.length){
      const narrative=def.id==='name'?`|allowed|preferred${!named?'|happens|occurs|repeats|runs|lasts':''}`:'';
      const dangling=new RegExp(`\\s+(?:on|in|at|for|before|after|during|from|every|each|with|to|by|and${narrative})(?:\\s+the)?\\s*$`,'i').exec(span.text.slice(start,end));
      if(dangling)end=start+dangling.index;
    }
    // A clock is a scalar, not all prose up to the next field. Keep the exact
    // clock token as evidence; retain alternatives/negation for validation.
    if(['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id)){
      const clock=ASSISTANT_FIELD_CLOCK_VALUE.exec(span.text.slice(start,end));
      if(clock){
        const tail=span.text.slice(start+clock[0].length,end);
        if(!/\b(?:not|never|except|instead|or)\b|\d|\b(?:noon|midnight)\b/i.test(tail))end=start+clock[0].length;
      }
    }
    while(start<end && /\s/.test(span.text[start]))start++;
    while(end>start && /\s/.test(span.text[end-1]))end--;
    const politeTopic=def.id==='topics'&&/^(?:(?:hi|hello|hey|um|okay|ok)\b[,\s]*)*(?:(?:can|could|would)\s+(?:you|u)\b|please\s+)/i.test(span.text);
    if(politeTopic){
      const dialogue=assistantFieldDialogue(span.text),owner=assistantFieldLiteralOwner(span.text);
      if(!owner||span.text.slice(owner.start,dialogue.end).trim())end=Math.min(end,dialogue.end);
      start=Math.max(start,dialogue.start);
    }else if(!ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)){
      const dialogue=assistantFieldDialogue(span.text.slice(start,end));
      end=start+dialogue.end;start+=dialogue.start;
    }
    const text=span.text.slice(start,end);
    if(def.id==='places' && (/\b(?:at|in|near)\s*$/i.test(text) || !text))return [];
    if(!text&&def.id==='name')return [];
    if(def.id==='name'&&!named&&/^(?:only|allowed|preferred?|time|hours|window)\s*$/i.test(text))return [];
    // A title cut down to dialogue framing alone ("make it") names nothing;
    // dropping the span keeps a follow-up correction from reopening the name.
    // Explicit naming instructions keep their literal words, including "Please".
    if(def.id==='name' && !assistantFieldLiteralOwner(request)
      && /^(?:(?:please|actually|okay|ok|instead)\b[,\s]*)?(?:(?:make|change|set|move|rename|call|end)\s+)?(?:it|this|that)\.?$/i.test(text))return null;
    const selected=text?{start:span.start+start,end:span.start+end,text,context:span.text}:span;
    // A setting may reappear after a sibling setting in the same sentence.
    // Retain every such instruction so incompatible values ask, rather than
    // silently losing the trailing restriction. Names use only their title.
    const tail=span.text.slice(end);
    const trailingClockLabel=['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id)&&/^\s*(?:start (?:time|clock)|time)\s*$/i.test(tail);
    const more=def.id!=='name'&&!trailingClockLabel&&end>0&&end<span.text.length&&assistantFieldCue(def,tail)
      ?assistantFieldSource(def,request,[{start:span.start+end,end:span.end,text:tail}]):[];
    return [selected,...more];
  }).filter(Boolean);
}

function assistantFieldEnqueue(state, id, reason, source){
  const def=state.catalog.find(d=>d.id===id);
  if(!def || !assistantFieldApplicable(def,state.session))return;
  if(state.reminderModeFields && ASSISTANT_FOCUS_REMINDER_EDGES[id] && !state.reminderModeFields.includes(id))return;
  // Changing a lead time on Edit preserves the existing delivery mode.
  // Create can explicitly request its first reminder without naming a mode.
  if(state.session.operation==='edit'&&['reminderStart','reminderSecond','reminderDue','reminderEnd','reminderTravelStart','reminderTravelEnd','reminderMissed'].includes(id)
    && (id==='reminderMissed' ? (assistantFieldReminderLead(state.request)==='reminderMissedLead' || /\blead\b/i.test(state.request))
      : id==='reminderTravelStart' ? (assistantFieldReminderLead(state.request)==='reminderTravelLead' || /\blead\b/i.test(state.request))
      : /\b(?:before|lead)\b/i.test(state.request))
    && !/\b(?:off|notifications?|alarms?)\b/i.test(state.request)
    && !(['reminderDue','reminderSecond'].includes(id)&&/\b(?:notify|remind|alert) me\b/i.test(state.request))
    && !(id==='reminderMissed'&&/\b(?:notify|warn) me\b/i.test(state.request)&&!/\b(?:set|change|adjust)\b[^,;]{0,40}\b(?:lead|advance|timing)\b/i.test(state.request)))return;
  const prior=state.jobs.find(j=>j.id===id&&j.request!==state.request&&j.status==='queued');
  if(prior && !['explicit','coverage','semantic'].includes(reason))return prior;
  const existing=state.jobs.find(j=>j.id===id && j.revision===state.revision && j.request===state.request);
  if(existing){
    if(['explicit','coverage','reference'].includes(reason))existing.required=true;
    if(reason==='semantic'&&source?.length){
      const spans=existing.semantic?(existing.refreshSpans||existing.spans).slice():[];
      for(const span of source)if(!spans.some(old=>old.start===span.start&&old.end===span.end))spans.push(span);
      if(!existing.semantic||spans.length!==(existing.refreshSpans||existing.spans).length){
        existing.semantic=true;
        if(['running','waiting'].includes(existing.status))existing.refreshSpans=spans;
        else {existing.spans=spans;existing.status='queued';existing.result=null;}
      }
    }
    return existing;
  }
  let spans=source || assistantFieldSource(def,state.request,state.spans);
  spans=spans.filter(span=>!(state.unavailableSpans||[]).some(owned=>span.start>=owned.start&&span.end<=owned.end));
  if(state.followup && id!==state.followup.field)spans=spans.filter(span=>!state.followup.spans.some(owned=>span.start>=owned.start&&span.end<=owned.end));
  spans=spans.filter(span=>!(state.referenceUnresolved||[]).some(owned=>span.start>=owned.start&&span.end<=owned.end));
  if(!spans.length)return;
  const baseline=assistantFocusMaterialize(state.session);
  if(id==='appointmentRepeat'&&state.session.operation==='edit'&&baseline.appointment?.repeat==='weekly'
    &&new RegExp(`\\bweekly (?:on (?:${ASSISTANT_WEEKDAY_TOKEN})s?\\b|event days\\b)`,'i').test(state.request))return;
  const row={id,family:def.family,def,request:state.request,spans,revision:state.revision,status:'queued',attempts:0,
    required:['explicit','coverage','reference'].includes(reason),reason,baseline:{...state.editBaseline,anywhereAllowed:baseline.anywhereAllowed,locationPrefs:{...baseline.locationPrefs},locationIds:[...(baseline.locationIds||[])],topics:[...(baseline.topics||[])]}};
  row.contextValues=def.fields.map(id=>`${assistantFocusField(id)?.label||id}: ${assistantFocusFormatValue(id,baseline,state.session)}`).join('; ');
  // Replace only work for this setting; unrelated interrupted fields keep their
  // frozen text. Completed draft values remain until a valid replacement lands.
  state.jobs.filter(j=>j.id===id&&j.status==='queued').forEach(j=>{j.status='superseded';});
  state.jobs.push(row);return row;
}

async function assistantFieldScope(state,extract){
  const session=state.session;
  const tool=assistantFocusPackTool('scope','Extract the scope record.',{scope:{type:'string',description:'Exact words choosing this date or all dates, or empty',enum:[state.request,'']}},['scope']);
  const call=await assistantFocusModel(session,{family:'event-scope',revision:state.revision,maxNewTokens:128,request:assistantFocusRequestLine('scope',state.request),tool},extract);
  if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
  const evidence=String(call.args.scope||'');
  if(evidence!==state.request)return;
  const scope=/\b(?:all dates|whole series|entire series|every occurrence)\b/i.test(evidence)?'series':/\b(?:this date|this occurrence|just (?:this|on)|only on)\b/i.test(evidence)?'occurrence':null;
  if(scope)assistantFocusEventScope(session,{scope,scopePhrase:evidence},evidence);
}

function assistantFieldCandidates(state){
  const text=state.request;
  const offText = assistantReminderOffCommand(text) ? text
    : state.spans.find(span => assistantReminderOffCommand(span.text))?.text;
  if(offText && !assistantFieldAllRemindersOff(offText) && window.TingsNative?.isNative)
    state.reminderModeFields = assistantReminderModeFields(state.session, assistantReminderOffCommand(offText), offText);
  state.catalog.filter(d=>assistantFieldApplicable(d,state.session)).forEach(def=>{
    // A session length on a routine habit is not a proximity radius.
    if(def.id==='conditionRadiusM' && /\b(?:minutes?|mins?|session|duration|long)\b/i.test(text)
      && !assistantFocusFieldApplies(def, assistantFocusState(state.session, assistantFocusMaterialize(state.session)))) return;
    if((assistantFieldMentioned(def,text)||state.spans.some(span=>assistantFieldMentioned(def,span.text)))
      &&assistantFieldSource(def,text,state.spans).some(s=>assistantFieldMentioned(def,s.context||s.text)))assistantFieldEnqueue(state,def.id,'explicit');
  });
  // One request can switch every edge off without resetting inherited values.
  // Each edge still gets its own model-selected original-source evidence.
  if(assistantFieldAllRemindersOff(text)){
    for(const id of ['reminderStart','reminderSecond','reminderDue','reminderEnd','reminderTravelStart','reminderTravelEnd','reminderMissed']){
      assistantFieldEnqueue(state,id,'explicit',[{start:0,end:text.length,text}]);
    }
  }else if(state.reminderModeFields && offText === text){
    for(const id of state.reminderModeFields){
      assistantFieldEnqueue(state,id,'explicit',[{start:0,end:text.length,text}]);
    }
  }
  // Creation checks its essentials. Edit keeps its baseline; omitted essentials
  // are not instructions to reread or change those settings. Explicit signals,
  // retrieval and replies to field questions still nominate jobs in both modes.
  if(state.session.operation==='create'){
    for(const id of ['name','frequency','durationMinutes']){
      if(id==='name'&&assistantFocusMaterialize(state.session).name)continue;
      assistantFieldEnqueue(state,id,'core');
    }
    if(state.session.kind==='task')for(const id of ['dueDate','dueTime'])assistantFieldEnqueue(state,id,'core');
    if(state.session.kind==='event')for(const id of ['appointmentStartDate','appointmentStartMinute','appointmentRepeat'])assistantFieldEnqueue(state,id,'core');
  }
  if(state.session.kind==='event' && state.session.operation==='edit' && !state.session.eventScope)state.jobs.push({id:'$scope',family:'scope',status:'queued',attempts:0,revision:state.revision});
  // A named saved place or order partner is also retrieval evidence. It never
  // selects a value, and the extractor still has to quote the instruction.
  for(const place of assistantFocusSettings().locations || []){
    const def=state.catalog.find(d=>d.id==='places');
    if(assistantFocusPhraseIn(text,place.name)&&state.spans.some(span=>assistantFocusPhraseIn(span.text,place.name)&&assistantFieldMentioned(def,span.text)&&assistantFieldRelevant(def,span.text)))assistantFieldEnqueue(state,'places','explicit');
  }
  const order=state.catalog.find(def=>def.id==='scheduleLinks');
  const orderSpans=state.spans.filter(span=>/\b(?:before|after)\b/i.test(span.text)
    && assistantFieldRelevant(order,span.text)
    && load().some(item=>item.hid!==state.session.targetId&&assistantFocusPhraseIn(span.text.slice(span.text.search(/\b(?:before|after)\b/i)),item.name)));
  if(orderSpans.length)assistantFieldEnqueue(state,'scheduleLinks','explicit',assistantFieldSource(order,text,orderSpans));
}

async function assistantFieldDiscover(state, extract){
  const session=state.session;
  for(const context of assistantFieldInferenceContexts(state)){
    const call=await assistantFocusModel(session,{family:'families',revision:state.revision,maxNewTokens:256,
      system:'Find requested setting groups. Copy exact words; do not summarize.',
      request:assistantFocusRequestLine('families',context),
      tool:assistantFocusPackTool('families','Extract the families record.',{evidence:{type:'string',description:'family: exact words; family: exact words'},outside:{type:'string',description:'log, undo, plan, or unplan, then a colon and the exact words. Empty for a setting, including plan by, a due date, and duration. Planning this for or on a named day is a plan.'}},['evidence'])},extract);
    assistantFocusEnsure(session,state.revision);
    if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    const found=assistantFocusGroupsFromCall(session,call);
    assistantFocusBlockOutside(session,found.outside.filter(row=>!assistantFieldKeepOutside(state,row)));
    assistantFocusSplitEvidence(call.args.outside).forEach(row=>{
      if(!assistantFocusPhraseIn(state.request,row.phrase) || assistantFieldKeepOutside(state,row))return;
      assistantFocusBlockOutside(session,[{kind:ASSISTANT_FOCUS_OUTSIDE_ALIAS[row.label]||'question',phrase:row.phrase}]);
    });
    for(const row of found.families){
      const candidates=state.catalog.filter(d=>d.family===row.family && assistantFieldApplicable(d,session));
      const hits=candidates.filter(d=>assistantFieldMentioned(d,row.phrase)&&assistantFieldRelevant(d,row.phrase));
      if(hits.length)for(const def of hits)assistantFieldEnqueue(state,def.id,'discovery');
      else (state.coverageRequests ||= []).push(row);
    }
  }
}

// A new paraphrase need not match a keyword to request a setting. For an
// unrecognized discovered clause, select a field from its bounded family menu
// instead of running every sibling extractor. This selection supplies no value:
// the field still has to quote the original clause and pass its typed validator.
async function assistantFieldRoute(state,row,candidates,extract){
  if(assistantFieldCovered(state,row))return;
  const start=state.request.toLowerCase().indexOf(row.phrase.toLowerCase());
  if(start<0)return;
  const key=`${row.family}:${start}:${row.phrase.length}`;
  state.routed ||= new Set();if(state.routed.has(key))return;
  (state.coverageRequests ||= []).push(row);
  const context=assistantFieldClause(state,row.phrase);
  const defs=candidates.filter(def=>assistantFieldRelevant(def,context)&&assistantFieldRelevant(def,row.phrase));
  for(let offset=0;offset<defs.length;offset+=12){
    const menu=defs.slice(offset,offset+12);
    const call=await assistantFocusModel(state.session,{family:'field-routing',revision:state.revision,maxNewTokens:128,
      system:`${assistantFocusSystem(state.session)} Select the requested setting, or empty if none. ${menu.map(def=>`${def.id}: ${def.hint}`).join('; ')}`,
      request:assistantFocusRequestLine('field',row.phrase),
      tool:assistantFocusPackTool('field','Select one requested setting.',{field:{type:'string',enum:[...menu.map(def=>def.id),'']}},['field'])},extract);
    assistantFocusEnsure(state.session,state.revision);
    if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    const def=menu.find(def=>def.id===call.args.field);
    if(!def)continue;
    const text=state.request.slice(start,start+row.phrase.length);
    const job=assistantFieldEnqueue(state,def.id,'semantic',[{start,end:start+text.length,text,context}]);
    if(job)job.semantic=true;
  }
  state.routed.add(key);
}

function assistantFieldSpanExecutable(def, row, evidence, session, guidedField){
  if(guidedField || row.semantic || (session.unresolved||[]).some(issue => issue.field === def.id))return true;
  if(def.id === 'kind' && !ASSISTANT_FIELD_SIGNALS.kind.test(evidence))return false;
  if(def.id === 'name' && (session.operation === 'edit' || assistantFocusMaterialize(session).name) && !ASSISTANT_FIELD_SIGNALS.name.test(evidence))return false;
  if(def.id === 'places' && !assistantFieldMentioned(def, evidence))return false;
  if(['preferredWeekdays','preferredWindow','preferredMonthDays','preferredOrdinalWeekdays'].includes(def.id) && !assistantFieldPreference(evidence))return false;
  if(!ASSISTANT_FIELD_UNMENTIONED_ALLOWED.has(def.id) && !assistantFieldMentioned(def, evidence))return false;
  return true;
}

function assistantFieldRankEntry(def){
  return {id:def.id,text:`${def.label}. ${def.hint} ${def.aliases}`};
}

async function assistantFieldRetrieve(state, rank){
  const defs=state.catalog.filter(d=>assistantFieldApplicable(d,state.session));
  const queries=[...new Set([...assistantFieldInferenceContexts(state),...state.spans.map(s=>s.text)])];
  for(let offset=0;offset<queries.length;offset+=13){
    const t0=typeof performance!=='undefined'?performance.now():Date.now();
    const raw=await rank({queries:queries.slice(offset,offset+13),fields:defs.map(assistantFieldRankEntry)});
    assistantFocusEnsure(state.session,state.revision);
    state.session.trace.push({family:'retrieval',ranking:raw.rankings,indexedFields:raw.indexedFields,ms:Math.round((typeof performance!=='undefined'?performance.now():Date.now())-t0),workerLane:raw._workerLane});
    for(const list of raw.rankings || [])for(const row of list.slice(0,3)){
      // An explicit rename is already queued from its wording. Embeddings must
      // not spend a slot on the title during an edit.
      if(row.id==='name' && state.session.operation==='edit')continue;
      if(!Number.isFinite(row.score))continue;
      const def=state.catalog.find(d=>d.id===row.id);
      if(!def)continue;
      const spans=assistantFieldSource(def,state.request,state.spans)
        .filter(span=>assistantFieldSpanExecutable(def,{semantic:false},span.context||span.text,state.session,false));
      if(spans.length)assistantFieldEnqueue(state,row.id,'embedding',spans);
    }
  }
}

function assistantFieldTool(def, span, history=[]){
  return assistantFocusPackTool(def.key,`Extract the ${def.key} record.`,{
    [def.key]:{type:'string',description:`${def.hint} Exact source evidence, or empty.`,enum:[...new Set([span.text,...history.map(source=>source.text),''])]}
  },[def.key]);
}

function assistantFieldReference(text){
  return /\b(?:earlier|previous(?:ly)?|original|first|last|same|that|again|mentioned|said|told|actually|instead)\b/i.test(text);
}

async function assistantFieldFollowup(state, priorFields, extract){
  if(priorFields.length!==1 || !assistantFieldReference(state.request))return null;
  const def=state.catalog.find(d=>d.id===priorFields[0]);
  if(!def || ASSISTANT_FIELD_LITERAL_VALUES.has(def.id))return null;
  // A bare scalar correction inherits the last setting. Explicit sibling
  // instructions in other clauses still route normally. Ownership retains the
  // original clause offsets, so a correction cannot hide a second instruction.
  const calendar=['dueDate','planByDate','appointmentStartDate','appointmentUntil','allowedWeekdays','preferredWeekdays','appointmentWeekdays'];
  const selected=[];state.referenceUnresolved=[];
  const priorEvidence=(state.session.fieldEvidence||[]).filter(row=>row.id===def.id&&row.span.requestIndex===state.session.requests.length-2).map(row=>row.span.text);
  const previous=priorEvidence.join('; ')||state.session.requests.at(-2)||'';
  for(const span of state.spans){
    const content=assistantFieldDialogue(span.text).text;
    // Question-only text is answered from app data. It must not reach the
    // reference router, which runs before assistantFieldPrepare claims
    // question spans, or a correction clause would inherit it as evidence.
    if(!content || state.catalog.some(other=>other.id!==def.id && assistantFieldMentioned(other,content)
      && !(calendar.includes(def.id)&&calendar.includes(other.id))))continue;
    const candidates=[def,...state.catalog.filter(other=>other.id!==def.id&&assistantFieldMentioned(other,content)&&assistantFieldApplicable(other,state.session))];
    const labels=[...new Set(candidates.map(d=>d.label).concat('Another setting'))];
    if(previous.length>1800){state.referenceUnresolved.push(span);continue;}
    const spec={family:'reference',revision:state.revision,maxNewTokens:128,
      system:`${assistantFocusSystem(state.session)} Previous user evidence: ${previous}. Previously changed setting: ${def.label}. Identify which setting the current instruction refers to. A bare correction refers to the preceding setting; an explicit new setting takes precedence.`,
      request:assistantFocusRequestLine('field',span.text),
      tool:assistantFocusPackTool('field','Identify the setting referred to by the current instruction.',{field:{type:'string',enum:labels}},['field'])};
    let call;
    for(let attempt=0;attempt<2;attempt++){
      try{call=await assistantFocusModel(state.session,spec,extract);break;}
      catch(error){
        assistantFocusEnsure(state.session,state.revision);
        if(attempt || !/stopped unexpectedly|took too long|runtime failed|memory|allocation|out of bounds/i.test(String(error.message||error)))throw error;
        state.session.trace.push({family:'reference',error:String(error.message||error),attempt:attempt+1});
      }
    }
    if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    // This model decision only owns an instruction's scope. Extraction must
    // still select original evidence, and validation still checks the value.
    const chosen=candidates.find(candidate=>candidate.label===call.args.field);
    if(chosen)selected.push({field:chosen.id,span});
    else state.referenceUnresolved.push(span);
  }
  const fields=new Set(selected.map(row=>row.field));
  if(fields.size===1)return {field:selected[0].field,spans:selected.map(row=>row.span)};
  state.referenceUnresolved.push(...selected.map(row=>row.span));
  return null;
}

function assistantGuidePattern(label){
  return String(label || '').replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
}

// A chip names a setting. Strict form is the label alone, or "Label: value".
// Loose form also accepts the label followed by the words the user kept typing.
function assistantGuideRead(text, session, loose){
  const raw=String(text || '').trim();
  if(!raw || !session)return null;
  const {byLabelLength}=assistantFieldCatalogEntry();
  for(const def of byLabelLength){
    if(!assistantFieldApplicable(def,session))continue;
    if(loose){
      const started=def._guideLooseRe.exec(raw);
      if(started)return {id:def.id,label:def.label,rest:started[1].trim()};
      continue;
    }
    if(def._guideExactRe.test(raw))return {id:def.id,label:def.label,rest:''};
    const prefixed=def._guidePrefixRe.exec(raw);
    if(prefixed)return {id:def.id,label:def.label,rest:prefixed[1].trim()};
  }
  return null;
}

function assistantGuideParse(text, session){
  return assistantGuideRead(text, session, false);
}

function assistantGuideOutgoing(text, session){
  const trimmed=String(text || '').trim();
  const parsed=assistantGuideParse(trimmed, session);
  return parsed && !parsed.rest ? parsed.label : trimmed;
}

function assistantGuideCompose(current, label, session){
  const trimmed=String(current || '').trim();
  const wanted=String(label || '').trim();
  if(!wanted)return trimmed;
  const leading=assistantGuideRead(trimmed, session, true);
  if(leading && leading.label.toLowerCase()===wanted.toLowerCase())return leading.rest;
  if(leading)return leading.rest ? `${wanted}: ${leading.rest}` : wanted;
  return trimmed ? `${wanted}: ${trimmed}` : wanted;
}

function assistantGuideSpan(request, guide){
  const match=new RegExp(`^\\s*${assistantGuidePattern(guide.label)}\\s*[:\\-–—]\\s*`,'i').exec(String(request || ''));
  if(!match || match.index!==0)return null;
  let start=match[0].length,end=request.length;
  while(start<end && /\s/.test(request[start]))start++;
  while(end>start && /\s/.test(request[end-1]))end--;
  if(end<=start)return null;
  return {start,end,text:request.slice(start,end)};
}

const ASSISTANT_GUIDE_LIMIT=6;
const ASSISTANT_GUIDE_DEFAULTS={
  habit:['frequency','durationMinutes','allowedWeekdays','allowedWindow','places','priority'],
  task:['dueDate','durationMinutes','dueTime','hardDue','places','priority'],
  event:['appointmentStartDate','appointmentStartMinute','appointmentRepeat','appointmentWeekdays','appointmentUntil','durationMinutes']
};
const ASSISTANT_GUIDE_NEAR={
  allowedWeekdays:['preferredWeekdays','allowedMonthDays'],
  preferredWeekdays:['allowedWeekdays','preferredMonthDays'],
  allowedMonthDays:['preferredMonthDays','allowedWeekdays'],
  preferredMonthDays:['allowedMonthDays','preferredWeekdays'],
  allowedOrdinalWeekdays:['preferredOrdinalWeekdays','allowedMonthDays'],
  preferredOrdinalWeekdays:['allowedOrdinalWeekdays','preferredMonthDays'],
  durationMinutes:['frequency','minChunkMinutes'],
  frequency:['durationMinutes','repeatMode'],
  repeatMode:['frequency','durationMinutes'],
  dueDate:['dueTime','hardDue'],
  dueTime:['dueDate','allowedWindow'],
  allowedWindow:['preferredWindow','allowedTimeFixedStart'],
  preferredWindow:['allowedWindow','preferredWeekdays'],
  reminderStart:['reminderEnd','reminderSound','reminderDnd'],
  reminderEnd:['reminderStart','reminderSound','reminderDnd'],
  reminderSound:['reminderStart','reminderDnd'],
  reminderDnd:['reminderStart','reminderSound','tapStartsSession'],
  tapStartsSession:['reminderDnd','autoMarkMinutes'],
  places:['locationPrefs','anywhereAllowed'],
  weatherProfile:['weatherRules','showWeather'],
  weatherRules:['weatherProfile','showWeather'],
  appointmentStartDate:['appointmentStartMinute','appointmentWeekdays'],
  appointmentStartMinute:['appointmentStartDate','appointmentRepeat'],
  appointmentWeekdays:['appointmentRepeat','appointmentStartDate'],
  appointmentOrdinalWeekdays:['appointmentRepeat','appointmentStartDate'],
  appointmentRepeat:['appointmentWeekdays','appointmentOrdinalWeekdays','appointmentUntil'],
  pinned:['topics','snoozedUntil'],
  topics:['pinned','links'],
  priority:['pinned','habitKind'],
  habitKind:['frequency','repeatMode'],
  name:['emoji','topics']
};

// Product help only. Examples never enter extraction until the user types
// their own value and sends it; choosing a guide supplies only a field name.
// The optional third slot is the composer-and-Q&A detail copy: what blank,
// zero, off or the default means, when a conditional control applies, and how
// a setting relates to its partner. Field Q&A (assistant-focus-answers.js)
// composes definitions from description + detail, so this stays the single
// source of help text per setting.
const ASSISTANT_GUIDE_HELP={
  frequency:['How often it repeats, rather than how long it lasts.','3 times a week','A rhythm like 3 times a week spreads its completions across the cycle, and the planner spaces them out. Blank (no rhythm) means it has no repeating goal.'],
  durationMinutes:['How long one session lasts.','30 minutes','Splitting can break one duration into shorter pieces; Shortest session sets the smallest piece.'],
  allowedWeekdays:['Only schedule on these days.','Tuesday and Thursday only','Blank or none means any day works. These days are hard gates — including overdue catch-up.'],
  preferredWeekdays:['Try these days first; other allowed days can still be used.','Prefer Tuesday and Thursday','A soft preference, never a rule: blank means no preferred day, and other allowed days are still used.'],
  allowedMonthDays:['Only schedule on these dates of each month.','The 1st and 15th','Blank means any date of the month works.'],
  preferredMonthDays:['Try these dates first without ruling out other dates.','Prefer the 1st and 15th','A soft preference: blank means no preferred dates.'],
  allowedOrdinalWeekdays:['Only schedule on particular weekdays of each month.','The first Monday of each month','Blank means any week of the month works.'],
  preferredOrdinalWeekdays:['Favor particular weekdays of each month.','Prefer the last Friday of each month','A soft preference: blank means no preferred monthly weekdays.'],
  allowedWindow:['The hours a session must fit inside.','Between 6 pm and 8 pm','Blank means any time of day. Anchors like sunrise or another item’s time can set the edges. Choose Fixed start instead when the clock time must be exact.'],
  preferredWindow:['Try these hours first; other allowed hours can still be used.','Prefer between 6 pm and 8 pm','A soft preference: blank means no preferred hours.'],
  allowedTimeFixedStart:['Choose an exact start or let the planner fit it into its allowed hours.','Start exactly at 6 pm','On pins the session to the exact clock time you set. Off lets the planner pick the minute anywhere inside the allowed hours.'],
  repeatMode:['A routine has a repeating goal. An opportunity fits when its conditions allow.','Make this a routine','A routine appears on its rhythm. An opportunity has no fixed rhythm — it is offered only when its weather or location condition matches.'],
  conditionTrigger:['For an opportunity habit, choose weather or location as its trigger.','When I am near its place','Only applies to opportunity habits. Routines never use a trigger.'],
  conditionRadiusM:['For a location opportunity, how close to its place counts as nearby.','500 meters','Only applies when the trigger is location. The default is 200 meters.'],
  dueDate:['The date a task is due.','November 20, 2026','Blank means no deadline is set. The delay allowance counts days past this date.'],
  dueTime:['The time a task starts on its date.','6 pm','Blank means the planner fits it in. Set means it holds that clock start like a fixed appointment.'],
  hardDue:['Whether the due date is strict or allows flexibility.','Make this a hard deadline','On means no late days — the due date is strict. Off lets the delay allowance decide how many days late still count on time. Applies to tasks with a due date.'],
  planByDate:['The date to finish this habit by.','November 20, 2026','Only applies to routine habits. Blank means there is no finish-by target.'],
  earlyWindowDays:['How many days before its date it can be planned.','2 days early','0 gives it no early allowance. A schedule link or shorter trip can bring an occurrence forward when an earlier day fits. Delay allowance controls how far past the due or rhythm day it can still count as on time.'],
  delayAllowanceDays:['How many days after its date it can be planned.','Allow 1 day late','0 makes the due day strict: after it, the occurrence counts as overdue, though overdue work can still be caught up inside its allowed days, hours and places. Early window is the other direction.'],
  breakable:['Whether the work can be split into smaller sessions.','Allow split sessions','Off keeps the work in one block. On lets the planner split it into pieces that still sum to the duration.'],
  minChunkMinutes:['The shortest piece when splitting work. Enable splitting first.','At least 15 minutes per session','Only applies when Splitting is on. The default is 30 minutes per piece.'],
  minGapMinutes:['The shortest wait between this item’s sessions on the same day.','At least 2 hours apart','0 means no wait is required between its sessions.'],
  timerAutoStopMinutes:['The target length for a timer you start yourself.','30 minutes','Off means the timer runs until you stop it.'],
  autoMarkMinutes:['When scheduled work should be marked done automatically.','Keep completion manual','Manual (off) means you check it off yourself. A number marks it done automatically once that many minutes are logged.'],
  tapStartsSession:['Whether tapping starts a session instead of checking it off.','Turn on start with a tap','Off: tapping the card logs a completion. On: tapping starts a timed session instead.'],
  trackValue:['Record a number or note when checking it off.','Let me record a number','Off: a completion is just a checkmark. On: each completion asks for a number or measurement.'],
  places:['The saved places where this item can happen.','Use one of your saved place names','Blank means no saved place is set, so it can happen anywhere unless Anywhere is off.'],
  autoCompleteOnVisit:['Whether arriving at a saved allowed place checks this item off.','Enable mark done on visit','Requires location access, a fresh accurate fix, allowed days and hours, and a due occurrence within its early window. Splitting, value tracking, events, stop and limit habits are excluded. Undo suppresses another completion during the same stay.'],
  anywhereAllowed:['Whether it can happen away from its saved places too.','Allow anywhere','Off restricts it to the saved places only. On also allows it anywhere else.'],
  locationPrefs:['Which saved places to favor.','Prefer one of your saved places','Preferences only rank places — a lower-ranked place is never removed. Blank means no ranking.'],
  weatherProfile:['Use an existing saved weather profile.','Use one of your saved weather profile names','Choosing a profile applies that profile’s saved conditions instead of custom rules.'],
  weatherRules:['The weather conditions this item needs.','Only when it is dry','Blank or ignore means weather never blocks this item. Rules defer its sessions to a day that matches.'],
  showWeather:['Whether to show a forecast for this item.','Show the forecast','Off hides the forecast row.'],
  showWeatherAtLocation:['Use the activity’s place for its forecast.','Use the activity location for weather','On shows the forecast at this item’s own place; off uses the forecast place below.'],
  weatherLocationId:['A saved place to use for the forecast.','Use one of your saved place names','Chooses which saved place the forecast comes from when this item has no place of its own.'],
  scheduleOptions:['Alternative combinations of days, hours and places.','Monday from 6 pm to 8 pm at a saved place','Explicit alternatives to the general allowed schedule: the planner treats each row as one option. Blank means only the general schedule applies.'],
  scheduleLinks:['Place this before or after another saved item.','Directly after another item’s name','Plain order fixes the sequence. Direct adjacency keeps the two items back-to-back. Blank means no ordering.'],
  name:['The name shown for this item.','Evening walk',''],
  kind:['Convert this item between a habit and a task.','Make this a task','A habit repeats on a rhythm you keep up. A task is one-off with a due date.'],
  habitKind:['Build a habit, limit it, or aim to stop it.','Make this a build habit','Build keeps a rhythm up. Limit caps how often it may happen. Stop aims for none and drops its rhythm.'],
  emoji:['The icon for this item.','🌱',''],
  emojiBgColor:['The background color behind its icon.','Blue','None uses the default background.'],
  priority:['How strongly the planner should prioritize this item.','High priority','P0 is critical and is protected hardest; P5 is someday. New items start at P2. Higher priority claims scarce room first.'],
  topics:['The topics used to organize this item.','Tag it Health','Blank means no topics.'],
  pinned:['Keep this item pinned near the top of the list.','Pin it','Pinned items stay near the top of the home list and keep their day on the plan.'],
  snoozedUntil:['Hide it until a date, or show it again.','Show it again','Blank means it shows as usual. While snoozed it stays off the plan and the home list.'],
  sharedDisplay:['How this item appears on a paired shared display.','View only','View only lets the shared display see it without marking it done. Mark done also allows completing it there. Hidden keeps it off the display.'],
  links:['A link to keep with this item.','https://example.com','Blank means no links.'],
  appointmentStartDate:['The date this event begins.','November 20, 2026',''],
  appointmentStartMinute:['The time this event starts.','6 pm','The event keeps this exact clock time; the planner reserves it as-is rather than moving it.'],
  appointmentRepeat:['Whether this event happens once or repeats.','Repeat weekly','A one-time event happens on its start date. Weekly events use selected weekdays, or every day if all seven are selected. A saved monthly event repeats on its monthly weekday rules.'],
  appointmentWeekdays:['The weekdays on which a weekly event repeats.','Tuesday and Thursday','Only applies to weekly events.'],
  appointmentOrdinalWeekdays:['The monthly weekday rules on which a monthly event repeats.','The first Monday of each month','Only applies to monthly events.'],
  appointmentUntil:['When this repeating event ends.','November 30, 2026','Blank means it repeats indefinitely.'],
  exceptionCancelled:['Skip or restore this occurrence of the event.','Skip this date','Per date of a repeating event: skipped removes just that date; the series keeps its other dates.'],
  exceptionReset:['Remove this date’s overrides and use the series settings.','Use the usual values for this date','Only applies to a date that has its own overrides.'],
  reminderDnd:['Silence the phone during this item’s session or event. Requires Do Not Disturb access.','Stop silencing my phone','Off leaves the phone’s sound as-is. Needs phone permissions, so the browser view cannot set it.'],
  reminderSound:['Tone for this item’s notifications. The default follows Settings. Saved phone sounds can be named too.','Use Warm','Default follows the app’s sound setting; Silent mutes this item’s notifications. Ringing alarms keep the phone alarm tone.'],
  reminderDue:['How to be reminded about this task’s deadline.','Set the due-date reminder to notification','Off means no deadline alert. Applies to tasks with a due date.'],
  reminderDueDays:['Which day to send the deadline alert.','Remind me 1 day before the due date','0 reminds on the due date itself; 1 or more reminds that many days before it.'],
  reminderDueTime:['Local clock time for the deadline alert.','Set the due-date reminder time to 9am',''],
  reminderSecond:['How to deliver a second event alert.','Set the second reminder to notification','Off means only the first event reminder is sent.'],
  reminderSecondLead:['How early to send the second event alert.','Set the second reminder to 1 day before',''],
  reminderStart:['How to be reminded when this item starts.','Notify me at the start','Off means no alert when it starts.'],
  reminderEnd:['How to be reminded when this item ends.','Notify me at the end','Off means no alert when it ends.'],
  reminderTravelStart:['A reminder to leave for this item.','Notify me when it is time to leave','Only fires when getting there takes travel time. Off means no departure heads-up.'],
  reminderTravelEnd:['A reminder at the end of travel.','Turn off the arrival reminder','Off means no arrival alert.'],
  reminderMissed:['A warning before the item is dropped from the plan.','Notify me before it is dropped','Off means no drop warning. Not used by opportunity habits.'],
  reminderTravelLead:['How early to send the departure reminder.','10 minutes before',''],
  reminderStartLead:['How early to send the event reminder.','15 minutes before',''],
  reminderMissedLead:['How early to send the drop warning.','5 minutes before',''],
  reminderReset:['Use the usual reminder settings for this occurrence.','Use the usual reminders','Only applies to a single date of a repeating event that has reminder overrides.']
};

function assistantGuideCatalog(session){
  return assistantFieldCatalog().filter(def=>assistantFieldApplicable(def,session)
    && (def.family!=='reminders' || window.TingsNative?.isNative));
}

function assistantGuideHelp(id){
  const [description,example]=ASSISTANT_GUIDE_HELP[id] || ['Choose this setting and describe the value you want.',''];
  return {description,example};
}

// Q&A reads the same entry: description plus the blank/zero/off/default and
// conditional notes, so composer and answers never drift apart.
function assistantGuideBrowse(session,query){
  const words=String(query||'').toLowerCase().trim().split(/\s+/).filter(Boolean);
  return assistantGuideCatalog(session).filter(def=>{
    if(def._browseText === undefined){
      const help=assistantGuideHelp(def.id);
      def._browseText=`${def.label} ${def.aliases} ${help.description} ${help.example}`.toLowerCase();
    }
    return words.every(word=>def._browseText.includes(word));
  }).sort((a,b)=>a.label.localeCompare(b.label));
}

function assistantGuideSuggestions(session, text){
  if(!session)return [];
  const hint=String(text || '').trim();
  const guidance=(session.unresolved||[]).find(item=>item.field==='guidance'&&(item.choices||[]).length);
  if(guidance && (!hint || hint===String(session.currentRequest||''))){
    return guidance.choices.slice(0,ASSISTANT_GUIDE_LIMIT).map(choice=>({id:choice.id,label:choice.label}));
  }
  const catalog=assistantGuideCatalog(session);
  const byId=new Map(catalog.map(def=>[def.id,def]));
  const ranked=catalog.map(def=>{
    if(!hint || !assistantFieldMentioned(def,hint) || !assistantFieldRelevant(def,hint))return null;
    const cue=assistantFieldCue(def,hint);
    const named=def.labelSignal && def.labelSignal.test(hint) ? 30 : 0;
    return {def,score:named+(cue ? Math.min(cue[0].length,48) : 1)};
  }).filter(Boolean).sort((a,b)=>b.score-a.score || a.def.label.localeCompare(b.def.label));
  const picked=[];
  const add=def=>{
    if(!def || picked.length>=ASSISTANT_GUIDE_LIMIT || picked.some(row=>row.id===def.id))return;
    picked.push({id:def.id,label:def.label});
  };
  const active=assistantGuideRead(hint,session,true);
  if(active)add(byId.get(active.id));
  // Closest match on the left, then the question blocking Save, then nearby
  // and more general settings. The row scrolls, so it can show six.
  if(!hint || hint===session.currentRequest)for(const issue of session.unresolved||[]){
    add(catalog.find(def=>def.id===issue.field||def.fields.includes(issue.field)));
  }
  for(const row of ranked)add(row.def);
  const anchor=(active && byId.get(active.id)) || (ranked[0] && ranked[0].def);
  for(const id of (anchor && ASSISTANT_GUIDE_NEAR[anchor.id]) || [])add(byId.get(id));
  const kind=assistantFocusEffectiveKind(session);
  for(const id of ASSISTANT_GUIDE_DEFAULTS[kind] || ASSISTANT_GUIDE_DEFAULTS.habit)add(byId.get(id));
  return picked;
}

function assistantGuidePreviousRequest(session, before=session.requests.length){
  for(let index=before-1;index>=0;index--){
    const request=session.requests[index];
    const guide=assistantGuideParse(request,session);
    if(!guide || guide.rest)return {request,index};
  }
  return null;
}

// Explicitly revising a request discards only that turn's unsaved interpretation.
// Keep the earlier draft and a real field-state reference (its catalog has regexes).
const ASSISTANT_GUIDE_REVIEW_KEYS=['changes','unresolved','dependencies','reminders','notes','eventScope','scopeSource','occurrenceDate','placeResolution','fieldEvidence','pendingFamilies','continuationError','correctionError','needsInterpretation','_fieldKindChanging'];

function assistantGuideCanRevise(session){
  const revision=session?._guideRevision;
  return Boolean(revision && assistantFocusAlive(session) && !session._focusInFlight && !session.saving
    && session.savedResult===revision.savedResult && session.requests.length===revision.requestCount+1);
}

function assistantGuideRevise(session){
  if(!assistantGuideCanRevise(session))return null;
  const revision=session._guideRevision;
  for(const key of ASSISTANT_GUIDE_REVIEW_KEYS)session[key]=assistantFocusClone(revision.values[key]);
  session.requests.length=revision.requestCount;
  session.currentRequest=session.requests.at(-1)||'';
  session.originalRequest=session.requestText=session.requests.join('\n');
  session.requestRevision=(session.requestRevision||0)+1;
  session._fieldState=revision.state;
  session.jobs=revision.state?.jobs||[];
  if(revision.state){
    revision.state.revision=session.requestRevision;
    session.jobs.forEach(job=>{job.revision=session.requestRevision;});
  }
  session.interpretationApproved=null;session.savedFingerprint='';session.watched=null;
  session._guideRevision=null;
  session.localLlmOffer=null;
  session.answer=null;
  session.trace.push({family:'guide',action:'revise-last-request',request:revision.request});
  return revision.request;
}

// The named setting is required. Added words are its whole value, so the label
// itself cannot widen "Allowed weekdays: Friday" into every weekday.
function assistantGuidePin(state){
  const guide=state.guide;
  if(!guide)return;
  const span=guide.rest?assistantGuideSpan(state.request,guide):null;
  const job=assistantFieldEnqueue(state,guide.id,guide.rest?'explicit':'reference',span?[span]:undefined);
  if(job && span && job.status==='queued'){
    job.spans=[span];
    job.required=true;
  }
}

// Voice-typing guard: "lock" means "log" unless paired with a clock/start-time
// setting ("lock the start time", "lock it at 9am").
const ASSISTANT_LOCK_TIME_GUARD = /\block(?:ed|ing|s)?\b[^.;?!]{0,40}\b(?:start(?:ing)?(?: time)?|time|clock|window|schedule|deadline|date)\b|\block(?:ed|ing|s)?\b(?:\s+(?:it|this|that|them|these|those|the start(?:ing)? time?))?\s*(?:at|to|on|until|by)\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\b/i;

// Explicit log and one-day-plan wording. These nominate an action; they do not
// supply a date or a length. "Plan by" stays the due date or habit do-by date.
// "Plan this for", "plan this on", or "plan this in" a particular day is a one-day plan.
const ASSISTANT_ACTION_PATTERNS = [
  ['unplan', [
    /\bunplan\b/i,
    /^(?:please\s+)?on\s+plan\b/i,
    /\bunschedule\b/i,
    /\btake (?:it|this|that|them|these|those|all(?: of them)?) off (?:of )?(?:(?:the|my|today'?s|tomorrow'?s)\s+)?(?:plan|agenda|schedule)\b/i,
    /\btake (?:it|this|that|them|these|those|all(?: of them)?) off (?:today|tomorrow|tonight)\b/i,
    /\b(?:remove|cancel|clear|drop) (?:(?:it|this|that|them|these|those|all(?: of them)?) from )?(?:the |my |that |today'?s |tomorrow'?s )?(?:one-day |day )?plans?\b/i,
    new RegExp(`\\b(?:cancel|clear|remove|delete)\\s+(?:(?:the|my|that|(?:${ASSISTANT_WEEKDAY_TOKEN})'?s)\\s+)?(?:one-day\\s+|day\\s+)?plans?\\b`, 'i'),
    new RegExp(`\\b(?:remove|take|drop)\\s+(?:(?:it|this|that|them|these|those|all(?: of them)?)\\s+)?(?:from|off)\\s+(?:(?:the|my)\\s+)?(?:today|tomorrow|tonight|${ASSISTANT_WEEKDAY_TOKEN})(?:'?s)?\\s+(?:plan|agenda|schedule)\\b`, 'i'),
    /\b(?:do not|don't|dont) plan (?:it|this|that|them|these|those|all(?: of them)?)\b/i,
    /\bdrop (?:it|this|that|them|these|those|all(?: of them)?) from (?:the |my )?(?:plan|agenda|schedule)\b/i
  ]],
  ['undo', [
    /\bundo\b/i,
    /\bun\s+do\b/i,
    /^(?:please\s+)?on do\b(?!\s*(?:it|this|that)?\s*by\b)/i,
    /\bun-?log\b/i,
    /^(?:please\s+)?on\s+log\b/i,
    /\bun\s+lock\b/i,
    /\bun-?(?:check|tick|mark)(?:ed|ing)?\b/i,
    /\bmark (?:it|this|that|them|these|those|all(?: of them)?)? ?not done\b/i,
    /^(?:please\s+)?(?:it'?s |this is )?not done[.!?]*$/i,
    /\b(?:wasn'?t|was not|weren'?t) (?:actually )?(?:done|finished|completed)\b/i,
    /\b(?:didn't|did not|didnt) (?:actually )?(?:do|finish|complete) (?:it|this|that|them|these|those|all(?: of them)?|yesterday|today|tonight|on|last)\b/i,
    /\blogged (?:it|this|that|them|these|those) by mistake\b/i,
    /\b(?:log|completion|entry) was a mistake\b/i,
    /\b(?:remove|delete|clear|reset|wipe|take off) (?:yesterday'?s|today'?s|my|the|that|this|their|an?) (?:logs?|entr(?:y|ies)|completions?|check-?offs?)\b/i,
    /\b(?:remove|delete|clear|reset|wipe) (?:logs?|entr(?:y|ies)|completions?|check-?offs?) (?:for|from|on)\b/i
  ]],
  ['log', [
    /\b(?:forgot|forget|forgotten) to (?:log|check|tick|mark)\b/i,
    /\bmissed (?:logging|checking|marking)\b/i,
    /\b(?:didn't|did not|didnt|never) log\b/i,
    /\bback-?date\b/i,
    /\blog(?:ged|ging|ed)?\s+(?:(?:an?|the|my|one)\s+)?(?:entr(?:y|ies)|sessions?|completions?|check-?ins?|one|it|this|that|them|these|those|all(?: of them)?|yesterday|today|tonight|for|on|the (?:past|last))\b/i,
    /\b(?:log\s*in|lock\s*in)\s+(?:(?:an?|the|my|one)\s+)?(?:entr(?:y|ies)|completions?|sessions?|check-?ins?|it|this|that|for|on|yesterday|today|tonight|last\b|this\b)/i,
    /\b(?:log\s*in)\s+(?:it|this|that|yesterday|today|tonight)\b/i,
    /\b(?:add|put\s+in|record|enter|create|make)\s+(?:(?:an?|the|my|one)\s+)?(?:log(?:\s+entry)?|entry|completion|check-?in)(?:\s+(?:for|on|from)\b|\s+(?:today|yesterday|tonight|last)\b|[.!?]*$)/i,
    /^(?:please\s+)?(?:an?\s+)?(?:log\s+)?entry\s+(?:for|on)\s+/i,
    new RegExp(`\\blog(?:ged|ging|ed)?\\s+(?:(?:last|this)\\s+)?(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`, 'i'),
    /\blog(?:ged|ed)?\s+(?:\d+|a |an |one |two |three |four |five |half |quarter)/i,
    /^(?:please\s+)?(?:log|logged|done|finished|completed)(?:\s+(?:(?:for|on)\s+\S+|yesterday|today|tonight))?[.!?]*$/i,
    /^(?:please\s+)?(?:i\s+)?(?:already\s+|just\s+)?(?:did|finished|completed)\s+(?:yesterday|today|tonight|last\s+night|(?:for|on)\s+)/i,
    new RegExp(`^(?:please\\s+)?(?:i\\s+)?(?:already\\s+|just\\s+)?(?:did|finished|completed)\\s+last\\s+(?:${ASSISTANT_WEEKDAY_TOKEN})\\b`, 'i'),
    /\bmark(?:ed)? (?:it|this|that|them|these|those|all(?: of them)?|yesterday|today|tonight)?\s*(?:down\s+)?(?:as\s+)?(?:done|complete|completed|finished)\b/i,
    /\b(?:check|tick|cross)(?:ed)? (?:it|this|that|them|these|those|all(?: of them)?)?\s*off\b/i,
    /\b(?:check|tick|cross)(?:ed)? off (?:yesterday|today|tonight|for|on|last)\b/i,
    /\bcomplete (?:it|this|that|them|these|those|all(?: of them)?|all selected(?: items?)?)\b/i,
    /\b(?:i )?(?:already |just )?(?:did|finished|completed|logged) (?:it|this|that|them|these|those|all(?: of them)?)\b/i,
    /\b(?:i )?(?:just )?(?:did|completed) (?:\d+|a |an |one |two |three |four |five |half |quarter)\s*(?:minutes?|mins?|hours?|hrs?|m\b|h\b)/i,
    /\b(?:did|finished|completed) (?:it|this|that|them|these|those|all(?: of them)?) (?:yesterday|today|tonight|on|last|for)\b/i,
    /\brecord (?:that i|a completion|an? entry|(?:it|this|them|these) as done)\b/i,
    /\bcount (?:it|this|that|them|these|those|all(?: of them)?) as done\b/i,
    /\bgot (?:it|this|that|them|these|those|all(?: of them)?) done\b/i,
    /\bknock(?:ed)? (?:it|this|that|them|these|those|all(?: of them)?) out\b/i
  ]],
  ['plan', [
    /\bschedule (?:it|this|that|them|these|those|all(?: of them)?)\b/i,
    new RegExp(`\\bschedule\\s+(?:for|on|at)\\s+(?:\\d|noon|midnight|today|tomorrow|tonight|(?:next\\s+)?(?:${ASSISTANT_WEEKDAY_TOKEN}))`, 'i'),
    /\b(?:add|put) (?:(?:it|this|that|them|these|those|all(?: of them)?) )?(?:on|to|onto) (?:the |my )?(?:plan|agenda|schedule)\b/i,
    new RegExp(`\\b(?:add|put) (?:(?:it|this|that|them|these|those|all(?: of them)?) )?(?:on|to|onto) (?:tomorrow|today|tonight|${ASSISTANT_WEEKDAY_TOKEN})(?:'s)?(?: (?:plan|agenda|schedule))?\\b`, 'i'),
    /\bone-day plan\b|\bday plan\b/i,
    /\bplan (?:it|this|that|them|these|those|all(?: of them)?) on\b/i,
    /\bplan\s+(?:this|it|that|them|these|those|all(?: of them)?)\s+for\b/i,
    new RegExp(`\\bplan\\s+(?:for|on)\\s+(?:today|tomorrow|tonight|(?:next\\s+)?(?:${ASSISTANT_WEEKDAY_TOKEN})|\\d|in\\s+)`, 'i'),
    /\bplan\s+(?:today|tomorrow|tonight)\b/i,
    /\badd (?:a |the )?plan\b/i,
    /\bblock time\b/i,
    /\bset aside time\b/i,
    /\bpencil (?:it|this|that|them|these|those|all(?: of them)?) in\b/i,
    /\bbook (?:it|this|that|them|these|those|all(?: of them)?)\b/i
  ]]
];

const ASSISTANT_BULK_DELETE_PATTERNS = [
  /\b(?:delete|remove|nuke|trash)\s+(?:them|these|those|all(?:\s+of\s+them)?|(?:all\s+)?(?:the\s+)?selected(?:\s+items?)?|every\s+selected(?:\s+item)?)\b/i,
  /^(?:please\s+)?(?:delete|remove|nuke|trash)(?:\s+(?:all|the|these|those))?(?:\s+selected)?(?:\s+(?:items?|habits?|tasks?|events?))?\s*[.!?]*$/i
];

function assistantActionConcreteDay(text, now){
  if(typeof assistantActionDatePhrases !== 'function' || typeof assistantParseActionDate !== 'function')return false;
  const clock = now != null ? Number(now) : Date.now();
  return assistantActionDatePhrases(text).some(phrase => assistantParseActionDate(phrase, clock, 'plan') != null || assistantParseActionDate(phrase, clock, 'log') != null);
}

// "Plan this day after tomorrow" names a day but not whether it is a one-day
// plan or a date to finish by. "Plan this for" and "plan this by" are already decided.
function assistantAmbiguousPlanDay(text, now){
  if(!/\bplan\s+(?:this|it|that)\b/i.test(text))return false;
  if(assistantActionSettingClause(text) || assistantActionCue(text))return false;
  const clock = now != null ? Number(now) : Date.now();
  const dates = (typeof assistantActionDatePhrases === 'function' ? assistantActionDatePhrases(text) : [])
    .filter(phrase => assistantParseActionDate(phrase, clock, 'plan') != null);
  return dates.length === 1;
}

function assistantGuidanceDurationText(text){
  return String(text || '')
    .replace(/\s+\b(?:so|because)\b[\s\S]*$/i, '')
    .replace(/\s+\b(?:start(?:ing)?|begin(?:ning)?)\s+early\b[\s\S]*$/i, '')
    .replace(/\s+\b(?:in advance|ahead of time)\b[\s\S]*$/i, '')
    .replace(/\s+\bwithin\b[\s\S]*$/i, '')
    .trim();
}

function assistantGuidanceDurationReading(session, def, text){
  if(assistantFieldNormalize(def, text, session).ok) return text;
  const cut = assistantGuidanceDurationText(text);
  if(cut && cut !== text && assistantFieldNormalize(def, cut, session).ok) return cut;
  return '';
}

function assistantGuidancePlaceNamed(text){
  return (assistantFocusSettings().locations || []).some(place => place && place.name && assistantFocusPhraseIn(text, place.name));
}

function assistantGuidanceHasClock(text){
  return /\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|noon|midnight|half past|quarter (?:past|to))\b/i.test(text);
}

function assistantGuidanceHasTimeRange(text){
  if(new RegExp(ASSISTANT_FIELD_RANGE, 'i').test(text)) return true;
  const parsed = typeof assistantParseWindowRange === 'function' ? assistantParseWindowRange(text) : null;
  return Boolean(parsed && parsed.start && parsed.end);
}

function assistantGuidanceUsualTime(text){
  const value = String(text || '').trim();
  return /\bback to the regular time\b/i.test(value) || /^reset this (?:date|occurrence) to the usual time$/i.test(value);
}

// Competing readings only. A clause the parser can already apply stays automatic.
function assistantGuidanceRivals(session, phrase){
  const text = String(phrase || '').trim();
  const choices = [];
  const add = (id, label) => {
    if(!id || !label || choices.some(row => row.id === id)) return;
    choices.push({id, label});
  };
  if(!text || !session || session.operation !== 'edit') return choices;
  const record = typeof assistantFocusMaterialize === 'function' ? assistantFocusMaterialize(session) : null;
  const state = typeof assistantFocusState === 'function' ? assistantFocusState(session, record) : null;
  const offer = id => {
    const def = assistantFieldCatalog().find(row => row.id === id);
    if(!def || !assistantFieldApplicable(def, session) || !state || !assistantFocusFieldApplies(def, state)) return null;
    return def;
  };
  const shown = assistantActionCue(text);
  const hidden = assistantActionCue(text, true);
  const counted = /\bcount (?:it|this|that) as done\b/i.test(text);
  let kind = hidden && !shown && (assistantFieldPreference(text) || (hidden === 'log' && counted)) ? hidden : null;
  if(kind === 'log'){
    const auto = offer('autoMarkMinutes');
    if(auto && assistantFieldNormalize(auto, text, session).ok) kind = null;
  }
  if(kind && !((kind === 'plan' || kind === 'unplan') && session.kind === 'event')){
    const labels = {plan:'Plan it on that day', unplan:'Remove that plan', log:'Log it', undo:'Undo the log'};
    add('action:' + kind, labels[kind]);
    if(kind === 'plan' && assistantActionConcreteDay(text, session.now)){
      const dateId = session.kind === 'task' ? 'dueDate' : session.kind === 'habit' ? 'planByDate' : null;
      const dateDef = dateId && offer(dateId);
      if(dateDef) add('field:' + dateDef.id, dateDef.label);
    }
    if(kind === 'log' && ASSISTANT_FIELD_SIGNALS.autoMarkMinutes.test(text)){
      const auto = offer('autoMarkMinutes');
      if(auto) add('field:' + auto.id, auto.label);
    }
  }
  const duration = offer('durationMinutes');
  const sessionLength = /\b(?:minutes?|mins?|session|duration|long)\b/i.test(text);
  const earlySignal = ASSISTANT_FIELD_SIGNALS.earlyWindowDays.test(text);
  const delaySignal = ASSISTANT_FIELD_SIGNALS.delayAllowanceDays.test(text);
  const durationText = duration && sessionLength && !assistantFieldReminderLead(text)
    ? assistantGuidanceDurationReading(session, duration, text) : '';
  if(durationText && (earlySignal || delaySignal)){
    const earlyDef = earlySignal ? offer('earlyWindowDays') : null;
    const delayDef = delaySignal ? offer('delayAllowanceDays') : null;
    const earlyFails = earlyDef && !assistantFieldNormalize(earlyDef, text, session).ok;
    const delayFails = delayDef && !assistantFieldNormalize(delayDef, text, session).ok;
    if(earlyFails || delayFails){
      add('field:durationMinutes', duration.label);
      if(earlyFails) add('field:' + earlyDef.id, earlyDef.label);
      if(delayFails) add('field:' + delayDef.id, delayDef.label);
    }
  }
  if(ASSISTANT_FIELD_SIGNALS.conditionRadiusM.test(text)){
    const radius = offer('conditionRadiusM');
    const places = assistantGuidancePlaceNamed(text) ? offer('places') : null;
    const radiusOk = radius && assistantFieldNormalize(radius, text, session).ok;
    if(places && (durationText || radiusOk)){
      if(durationText) add('field:durationMinutes', duration.label);
      add('field:places', places.label);
      if(radius) add('field:conditionRadiusM', radius.label);
    }else if(durationText && radius){
      add('field:durationMinutes', duration.label);
      add('field:conditionRadiusM', radius.label);
    }
  }
  if(ASSISTANT_FIELD_SIGNALS.scheduleOptions.test(text) && !assistantGuidanceHasTimeRange(text)){
    const days = typeof assistantParseWeekdaySet === 'function' && assistantParseWeekdaySet(text);
    const places = assistantGuidancePlaceNamed(text) ? offer('places') : null;
    if(days || places){
      const weekday = days ? offer(assistantFieldPreference(text) ? 'preferredWeekdays' : 'allowedWeekdays') : null;
      const options = offer('scheduleOptions');
      if(weekday) add('field:' + weekday.id, weekday.label);
      if(places) add('field:places', places.label);
      if(options && (weekday || places)) add('field:scheduleOptions', options.label);
    }
  }
  if(/\bmove this date to\b/i.test(text) && assistantActionConcreteDay(text, session.now) && !assistantGuidanceHasClock(text)){
    const date = offer('appointmentStartDate');
    const time = offer('appointmentStartMinute');
    if(date && time){
      add('field:' + date.id, date.label);
      add('field:' + time.id, time.label);
    }
  }
  if(session.eventScope === 'occurrence' && assistantGuidanceUsualTime(text)){
    const reset = offer('exceptionReset');
    if(reset) add('field:exceptionReset', reset.label);
    add('field:exceptionTime', 'Only the usual time');
  }
  return choices;
}

function assistantGuidanceChoices(session, phrase){
  const text = String(phrase || '').trim();
  const choices = [];
  const add = (id, label) => {
    if(!id || !label || choices.length >= ASSISTANT_GUIDE_LIMIT || choices.some(row => row.id === id))return;
    choices.push({id, label});
  };
  if(!text || !session || session.operation !== 'edit')return choices;
  const now = session.now || Date.now();
  const record = typeof assistantFocusMaterialize === 'function' ? assistantFocusMaterialize(session) : null;
  const state = typeof assistantFocusState === 'function' ? assistantFocusState(session, record) : null;
  const cue = assistantActionCue(text);
  const planDay = assistantAmbiguousPlanDay(text, now);
  if(session.kind !== 'event' && (cue === 'plan' || planDay))add('action:plan', 'Plan it on that day');
  if(session.kind !== 'event' && cue === 'unplan')add('action:unplan', 'Remove that plan');
  if(cue === 'log')add('action:log', 'Log it');
  if(cue === 'undo')add('action:undo', 'Undo the log');
  const dateField = session.kind === 'task' ? 'dueDate' : session.kind === 'habit' ? 'planByDate' : 'appointmentStartDate';
  if(planDay && state && typeof assistantFocusFieldApplies === 'function' && assistantFocusFieldApplies(dateField, state)){
    const def = assistantFieldCatalog().find(row => row.id === dateField);
    if(def)add('field:' + def.id, def.label);
  }
  for(const def of assistantFieldCatalog()){
    if(!assistantFieldApplicable(def, session) || !state || !assistantFocusFieldApplies(def, state))continue;
    if(!assistantFieldMentioned(def, text) || !assistantFieldRelevant(def, text))continue;
    if(!assistantFieldNormalize(def, text, session).ok)continue;
    add('field:' + def.id, def.label);
  }
  for(const choice of assistantGuidanceRivals(session, text)) add(choice.id, choice.label);
  return choices;
}

function assistantFocusAskGuidance(session, phrase, fallback, extra){
  const choices = assistantGuidanceChoices(session, phrase);
  if((session.unresolved || []).some(item => item.field === 'guidance' && item.phrase === phrase))return choices;
  const question = choices.length > 1
    ? `Which of these should “${phrase}” change?`
    : fallback;
  assistantFocusUnresolve(session, {
    field:choices.length ? 'guidance' : 'request',
    family:'request',
    phrase,
    question,
    choices,
    ...(extra || {})
  });
  return choices;
}

function assistantActionSettingClause(text){
  if(/https?:\/\//i.test(text)||assistantFieldLiteralOwner(text))return true;
  if(assistantFieldPreference(text))return true;
  if(ASSISTANT_FIELD_SIGNALS.autoMarkMinutes.test(text)||ASSISTANT_FIELD_SIGNALS.autoCompleteOnVisit.test(text)||ASSISTANT_FIELD_SIGNALS.tapStartsSession.test(text))return true;
  if(ASSISTANT_FIELD_SIGNALS.trackValue.test(text)&&!/\b(?:with|a) value of\b/i.test(text)&&!/\bwith (?:a |the )?note\b/i.test(text))return true;
  if((ASSISTANT_FIELD_SIGNALS.earlyWindowDays.test(text)||ASSISTANT_FIELD_SIGNALS.delayAllowanceDays.test(text))&&/\b(?:days?|weeks?|hours?)\b/i.test(text))return true;
  if(/\b(?:schedule|plan)\b/i.test(text)
    && (ASSISTANT_FIELD_SIGNALS.frequency.test(text)&&assistantParseRhythm(text)
      || /\b(?:only|every|each|weekdays?|weekends?)\b/i.test(text)&&assistantParseWeekdaySet(text)
      ||assistantParseMonthDaySet(assistantFieldDialogue(text).text)?.length||assistantParseOrdinalWeekdays(assistantFieldDialogue(text).text)?.length||ASSISTANT_FIELD_SIGNALS.scheduleLinks.test(text)))return true;
  if(/\bplan this habit by\b/i.test(text))return true;
  if(/\b(?:do not|don['’]t|never) schedule\b/i.test(text)&&!/\b(?:today|tomorrow|\d{4}-\d{2}-\d{2})\b/i.test(text))return true;
  if(/\b(?:plan|do|done|finish(?:ed)?|completed)(?:\s+(?:this|it|that))?\s+by\b/i.test(text))return true;
  if(ASSISTANT_LOCK_TIME_GUARD.test(text))return true;
  const planOnDay = /\bplan\s+(?:this|it|that)\s+(?:for|on)\b/i.test(text) && assistantActionConcreteDay(text);
  if(/\bplan(?:\s+(?:this|it|that))?\s+for\b/i.test(text) && !planOnDay && !/\b(?:a|the|one-day|day|my)\s+plan\s+for\b/i.test(text))return true;
  if(/\b(?:due date|deadline|plan-by|do-by)\b/i.test(text))return true;
  if(/\b(?:auto(?:matic)?(?:ally)?(?:\s+mark|\s+complete|\s+log)|auto[ -]?mark|manual completion|consider it done)\b/i.test(text))return true;
  if(/\b(?:start with a tap|tap to start|tapping starts)\b/i.test(text))return true;
  if(/\bundo\b/i.test(text) && /\b(?:duration|frequency|name|title|priority|window|weekday|reminder|colou?r|emoji|place|setting)\b/i.test(text))return true;
  if(/\b(?:value tracking|track (?:a |the )?(?:value|number|measurement)|log (?:a |the )?(?:value|number|measurement) (?:when|each|every)|each time I (?:check|log|complete)|when I check it off)\b/i.test(text))return true;
  return false;
}

function assistantActionCue(text, ignoreSettings, allowBulkDelete){
  if(!ignoreSettings && assistantActionSettingClause(text))return null;
  // "Plan this in five days" and "put this on November 20" name a day. "Plan
  // this in the morning" and "put this on hold" do not, so they stay settings.
  if(/\bplan\s+(?:this|it|that|them|these|those|all(?: of them)?)\s+in\b/i.test(text) && assistantActionConcreteDay(text))return 'plan';
  if(/\b(?:put|add)\s+(?:it|this|that|them|these|those|all(?: of them)?)\s+(?:on|onto|for)\s+(?!hold\b)/i.test(text) && assistantActionConcreteDay(text))return 'plan';
  if(!ASSISTANT_LOCK_TIME_GUARD.test(text)){
    if(/\bun\s*lock(?:ed|ing)?\b/i.test(text))return 'undo';
    if(/\block(?:ed|ing)?\b/i.test(text))return 'log';
  }
  for(const [kind, patterns] of ASSISTANT_ACTION_PATTERNS){
    if(patterns.some(pattern => pattern.test(text)))return kind;
  }
  if(allowBulkDelete && !/\b(?:topic|tag|place|location|reminder|due|time|window|weekday|emoji|colou?r|link|order|preference|weather|profile|plan|log|completion)\b/i.test(text)){
    if(ASSISTANT_BULK_DELETE_PATTERNS.some(pattern => pattern.test(text)))return 'delete';
  }
  return null;
}

function assistantActionClauses(request, splitQuestions = false){
  const re = splitQuestions ? /;\s+|\n+|\?\s+|\s+(?:and|then)\s+/gi : /;\s+|\n+|\s+(?:and|then)\s+/gi;
  const bounds = [];
  let start = 0;
  for(const match of String(request || '').matchAll(re)){
    const right = request.slice(match.index + match[0].length);
    if(/^(?:(?:add|with|plus)\s+)?(?:a\s+)?(?:note|comment)\b/i.test(right))continue;
    if(/^(?:with\s+)?(?:a\s+)?value\b/i.test(right))continue;
    if(/^(?:for\s+)?(?:\d+(?:\.\d+)?|one|two|three|four|five|half|quarter|an?\s+hour)\b/i.test(right))continue;
    if(/^(?:at\s+)?(?:\d|noon|midnight|half|quarter)\b/i.test(right))continue;
    bounds.push([start, match.index]);
    start = match.index + match[0].length;
  }
  bounds.push([start, request.length]);
  return bounds.map(([from, to]) => {
    while(from < to && /\s/.test(request[from]))from++;
    while(to > from && /\s/.test(request[to - 1]))to--;
    return {start:from, end:to, text:request.slice(from, to)};
  }).filter(part => part.text);
}

function assistantActionRegions(request, session, clauses = assistantActionClauses(request)){
  if(!session)return [];
  const regions = [];
  const isDateOnlyClause = text => {
    if(typeof assistantActionDatePhrases !== 'function')return false;
    const phrases = assistantActionDatePhrases(text);
    if(!phrases.length)return false;
    let rest = String(text || '');
    for(const p of phrases)rest = rest.replace(p, ' ');
    rest = rest.replace(/\b(?:and|also|for|on|too|as well|please|the)\b/gi, '').replace(/[\s,.!?]+/g, '');
    return !rest;
  };
  for(const clause of clauses){
    if(assistantActionSettingClause(clause.text))continue;
    const kind = assistantActionCue(clause.text, false, Boolean(session.bulk));
    if(!kind){
      const prev = regions[regions.length - 1];
      if(prev && prev.kind !== 'delete' && isDateOnlyClause(clause.text)){
        const gap = request.slice(prev.end, clause.start);
        if(/^\s*(?:,|and|&|\+)\s*$/i.test(gap)){
          prev.end = clause.end;
          prev.text = request.slice(prev.start, prev.end);
        }
      }
      continue;
    }
    const canPlan = session.bulk
      ? (session.bulkKinds || []).some(k => k !== 'event')
      : session.kind !== 'event';
    if((kind === 'plan' || kind === 'unplan') && !canPlan)continue;
    regions.push({...clause, kind, explicit:true});
  }
  return regions;
}

function assistantFieldExcise(request, spans, regions){
  const out = [];
  const push = (start, end) => {
    while(start < end && /\s/.test(request[start]))start++;
    while(end > start && /\s/.test(request[end - 1]))end--;
    if(end - start < 2)return;
    out.push({start, end, text:request.slice(start, end)});
  };
  for(const span of spans || []){
    const cuts = regions.filter(region => region.start < span.end && region.end > span.start)
      .sort((a, b) => a.start - b.start);
    if(!cuts.length){out.push(span); continue;}
    let cursor = span.start;
    for(const cut of cuts){
      push(cursor, Math.min(cut.start, span.end));
      cursor = Math.max(cursor, cut.end);
    }
    push(cursor, span.end);
  }
  return out;
}

function assistantFieldInstructionClauses(state){
  const questions = state.questionClauses || [];
  return assistantActionClauses(state.request, questions.length > 0)
    .filter(clause => !questions.some(question => question.start === clause.start && question.end === clause.end));
}

function assistantFieldClaimActions(state){
  const regions = assistantActionRegions(state.request, state.session, assistantFieldInstructionClauses(state));
  // Create never logs or plans. Drop those sentences so they cannot become the
  // new item's title, and do not offer a confirm button.
  if(!state.session || state.session.operation !== 'edit'){
    state.actionRegions = [];
    if(!regions.length)return;
    state.unavailableSpans = (state.unavailableSpans || []).concat(regions);
    state.spans = assistantFieldExcise(state.request, state.spans, regions);
    return;
  }
  state.actionRegions = regions;
  if(!regions.length)return;
  state.unavailableSpans = (state.unavailableSpans || []).concat(regions);
  state.spans = assistantFieldExcise(state.request, state.spans, regions);
}

function assistantFieldClaimGuidance(state){
  if(!state.session || state.session.operation !== 'edit')return;
  const held = [];
  for(const clause of assistantFieldInstructionClauses(state)){
    const ambiguous = assistantAmbiguousPlanDay(clause.text, state.session.now);
    const rivals = assistantGuidanceRivals(state.session, clause.text);
    if(!ambiguous && rivals.length < 2)continue;
    const choices = assistantGuidanceChoices(state.session, clause.text);
    if(ambiguous ? !choices.length : choices.length < 2)continue;
    assistantFocusAskGuidance(state.session, clause.text, `I still need to account for “${clause.text}”. Please clarify that setting.`);
    held.push(clause);
  }
  if(!held.length)return;
  state.unavailableSpans = (state.unavailableSpans || []).concat(held);
  state.spans = assistantFieldExcise(state.request, state.spans, held);
}

// In a mixed request ("What's the duration, and can you change it to 20
// minutes?") the read clause is answered from app data, so excise it before
// extraction: the model extracts from the edit clause only. The whole-request
// case never reaches here — the pure-question branch answered it already.
function assistantFieldClaimQuestions(state){
  if(!state.session || state.session.operation !== 'edit')return;
  if(typeof assistantFocusQuestionIntent !== 'function')return;
  const held = [];
  const clauses = assistantActionClauses(state.request, true);
  for(const clause of clauses){
    const intent = assistantFocusQuestionIntent(clause.text, state.session);
    if(!intent || intent.kind === 'unknown')continue;
    held.push({...clause, intent});
  }
  if(!held.length)return;
  // Never excise the whole request: if every clause is a question there is no
  // edit left to extract, so let the pipeline treat the text as it stands.
  const heldSpans = held.map(clause => [clause.start, clause.end]);
  const leftover = clauses
    .filter(clause => !heldSpans.some(([start, end]) => clause.start >= start - 2 && clause.end <= end + 2))
    .map(clause => clause.text).join(' ').replace(/[?.,;:]+/g, '').trim();
  if(!leftover || !/\w/.test(leftover))return;
  state.questionClauses = held;
  state.unavailableSpans = (state.unavailableSpans || []).concat(held);
  // Excising a mid-sentence question can leave its bare conjunction behind
  // ("..., and what does X mean?" → span "and"). That remnant is filler, not
  // evidence; keeping it would ask "Which setting should "and" change?".
  state.spans = assistantFieldExcise(state.request, state.spans, held)
    .filter(span => !/^(?:and|then|also|please|with)[\s.!,?;]*$/i.test(span.text.trim()));
}

function assistantFieldAdoptAction(state, kind, phrase, explicit){
  const needle = String(phrase || '').trim().toLowerCase();
  const start = needle ? state.request.toLowerCase().indexOf(needle) : -1;
  if(start < 0)return;
  const end = start + String(phrase).trim().length;
  if((state.actionRegions || []).some(region => region.start < end && start < region.end))return;
  if((kind === 'plan' || kind === 'unplan') && state.session.kind === 'event')return;
  const region = {kind, start, end, text:state.request.slice(start, end), explicit:Boolean(explicit)};
  state.actionRegions = state.actionRegions || [];
  state.actionRegions.push(region);
  state.unavailableSpans = state.unavailableSpans || [];
  state.unavailableSpans.push(region);
  (state.jobs || []).forEach(job => {
    if(job.status !== 'queued' || !job.def)return;
    const cue = assistantFieldCue(job.def, state.request);
    if(cue && cue.index >= start && cue.index < end)job.status = 'superseded';
  });
}

function assistantFieldKeepOutside(state, row){
  const phrase = row && row.phrase || '';
  if(!phrase || !assistantFocusPhraseIn(state.request, phrase))return false;
  if(assistantActionSettingClause(phrase))return true;
  const rawLabel = String(row.label || row.kind || '').trim().toLowerCase();
  const compactLabel = rawLabel.replace(/\s+/g, '');
  // A colon inside a labeled setting ("Allowed hours: After 8 PM till 12")
  // is an editable field label, not an outside action label.
  if(rawLabel && !ASSISTANT_FOCUS_OUTSIDE_ALIAS[rawLabel] && !ASSISTANT_FOCUS_OUTSIDE_ALIAS[compactLabel]){
    if(ASSISTANT_FOCUS_FAMILY_ALIAS[compactLabel])return true;
    const labeledField = (state.catalog || []).some(def => def.label && def.label.toLowerCase() === rawLabel);
    if(labeledField)return true;
    const combined = `${row.label}: ${phrase}`;
    const ownsClause = (state.catalog || []).some(def => assistantFieldApplicable(def, state.session)
      && (assistantFieldMentioned(def, phrase) || assistantFieldMentioned(def, combined))
      && (assistantFieldRelevant(def, phrase) || assistantFieldRelevant(def, combined)));
    if(ownsClause && !assistantActionCue(phrase) && !assistantFocusAsksQuestion(phrase)
      && !/\b(?:delete|remove this item|another (?:habit|task|item)|second (?:habit|task|item)|add another)\b/i.test(phrase))return true;
  }
  if(!state.session || state.session.operation !== 'edit')return false;
  const label = compactLabel;
  const mapped = {log:'log', complete:'log', done:'log', undo:'undo', unlog:'undo', plan:'plan', schedule:'plan', planner:'plan', agenda:'plan', unplan:'unplan'}[label];
  const cue = assistantActionCue(phrase);
  const kind = cue || mapped;
  if(!['log', 'undo', 'plan', 'unplan'].includes(kind))return false;
  assistantFieldAdoptAction(state, kind, phrase, Boolean(cue));
  return true;
}

function assistantFocusFound(session){
  const data = typeof load === 'function' ? load() : [];
  const index = data.findIndex(item => item && item.hid === session.targetId);
  if(index < 0)return null;
  const habit = data[index];
  return {ok:true, index, hid:habit.hid, name:habit.name, habit};
}

// A locked ID prevents writes to siblings, but an explicit request for a
// sibling must not be reinterpreted as an instruction about the open item.
// Match subjects only; values such as topics, notes and order partners may
// legitimately contain the name of another item.
// A question about the item ("how many times did I go?"), not a polite
// request ("can you make it 30 minutes?"). Only consulted when nothing staged.
function assistantFocusAsksQuestion(request){
  const text=String(request||'').trim();
  if(!text || /^(?:can|could|would|will)\s+you\b|\bplease\b/i.test(text))return false;
  return /\?\s*$/.test(text)
    || /^(?:how\s+(?:many|much|often|long|did|is|was)|what|when\s+(?:did|was|is)|why|which|who|where|did\s+i|have\s+i|has\s+it|is\s+it|was\s+it)\b/i.test(text);
}

const ASSISTANT_OTHER_SETTING_NOUNS='duration|priority|frequency|time|schedule|due date|place|places|reminder|history|topics?|days|hours|early window|delay allowance|location|colou?r|emoji';

function assistantFocusOtherTarget(session, request){
  if(session.operation!=='edit')return null;
  const current=assistantFocusFound(session);
  const selectedIds=session.bulk && Array.isArray(session.targetIds) ? new Set(session.targetIds) : null;
  // "Make Gym the next item" sets this item's order.
  if(/\b(?:previous|preceding|prior|next|following) (?:item|one|thing|step|habit|task)\b/i.test(request))return null;
  const clauses=assistantFieldSpans(request).flatMap(span=>span.text.split(/\s+and\s+(?=(?:log|plan|schedule|mark|make|set|change|edit|update|switch|open|rename)\b)/i));
  for(const item of load()){
    if(!item?.name||item.hid===session.targetId||(selectedIds&&selectedIds.has(item.hid))||assistantFocusNorm(item.name)===assistantFocusNorm(current?.name))continue;
    const name=item.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const subject=new RegExp(`^(?:(?:also|please)\\s+|(?:can|could|would)\\s+(?:you|u)\\s+)*(?:(?:log|unlog|plan|unplan|schedule|book|mark|make|set|change|edit|update|open|rename)\\s+(?:the\\s+)?|switch\\s+to\\s+|for\\s+)["“]?${name}["”]?(?=$|[\\s,:;.!?]|['’]s\\b)`,'i');
    const possessive=new RegExp(`^["“]?${name}["”]?(?:['’]s\\s+(?:duration|priority|frequency|time|schedule)\\b|\\s+should\\s+be\\b)`,'i');
    // Question-shaped references ("What is Gym's duration?", "the due date of
    // Gym?"). Restricting them to question wording keeps order-link and place
    // values that legitimately name another item out of this guard.
    const questionShaped=clause=>/\?\s*$/.test(clause)
      || /^(?:what|whats|whens|when|where|which|who|whose|why|how|is|are|was|were|does|did|has|have|am)\b/i.test(clause);
    const questionRef=new RegExp(`["“]?${name}["”]?['’]s\\s+(?:${ASSISTANT_OTHER_SETTING_NOUNS})\\b|(?:\\b(?:${ASSISTANT_OTHER_SETTING_NOUNS})\\s+of\\s+["“]?${name}\\b)`,'i');
    if(clauses.some(clause=>{
      const text=clause.trim();
      return subject.test(text)||possessive.test(text)||(questionShaped(text)&&questionRef.test(text));
    }))return item;
  }
  return null;
}

function assistantActionMinutes(text){
  const hits = typeof assistantDurationHits === 'function' ? assistantDurationHits(text) : [];
  if(hits.length > 2)return {ok:false};
  if(hits.length === 2){
    const joined = assistantJoinedDuration(assistantNormalizeDurationText(text), hits);
    if(joined !== hits[0].mins + hits[1].mins)return {ok:false};
    return {ok:true, minutes:joined};
  }
  if(hits.length === 1)return {ok:true, minutes:hits[0].mins};
  return {ok:true, minutes:null};
}

function assistantActionClocks(text){
  const re = /\b(?:at\s+)?(?:noon|midnight|(?:half past|quarter (?:past|to)) [a-z]+|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/gi;
  const phrases = [...String(text).matchAll(re)].map(match => match[0].replace(/^at\s+/i, ''));
  const times = [];
  for(const phrase of phrases){
    const mins = typeof assistantParseClock === 'function' ? assistantParseClock(phrase) : null;
    if(mins == null)return {ok:false};
    times.push({phrase, mins});
  }
  if(times.length > 1)return {ok:false};
  return {ok:true, time:times[0] || null};
}

function assistantActionNote(text){
  const quoted = String(text).match(/[“"]([^”"]+)[”"]/);
  if(quoted)return quoted[1].trim().slice(0, typeof MAX_NOTE_CHARS === 'number' ? MAX_NOTE_CHARS : 200);
  const note = String(text).match(/\b(?:note|saying|comment|because)\s*(?:that\s+|:\s*)?(.+)$/i);
  if(!note)return '';
  return note[1].trim().replace(/[.!?]+$/, '').slice(0, typeof MAX_NOTE_CHARS === 'number' ? MAX_NOTE_CHARS : 200);
}

function assistantActionValue(text){
  const match = String(text).match(/\b(?:value|weight|reading)\s*(?:of\s*|:\s*)(-?\d+(?:\.\d+)?)\b/i);
  return match ? {ok:true, value:Number(match[1])} : {ok:true, value:null};
}

function assistantActionPlace(text){
  const saved = typeof normalizeLocationRegistry === 'function'
    ? normalizeLocationRegistry(assistantFocusSettings().locations || [])
    : (assistantFocusSettings().locations || []);
  const hits = (saved || []).filter(place => {
    const name = String(place && place.name || '').trim();
    if(name.length < 2)return false;
    if(/^(?:today|tonight|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(name))return false;
    return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);
  });
  if(hits.length > 1)return {ok:false, choices:hits.map(place => place.name)};
  return {ok:true, name:hits[0] ? hits[0].name : ''};
}

function assistantFocusBuildBulkAction(session, kind, source){
  const data = typeof load === 'function' ? load() : [];
  const records = typeof assistantFocusBulkItems === 'function' ? assistantFocusBulkItems(session, data) : [];
  if(!records.length)return {ready:false, bulkAction:true, kind, phrase:source, summary:'None of the selected items are still on the list.'};
  if(kind === 'delete'){
    const n = records.length;
    return {
      ready:true,
      bulkAction:true,
      kind:'delete',
      phrase:source,
      summary:`Delete ${n} selected item${n === 1 ? '' : 's'}? Undo will be on the toast.`,
      label:`delete ${n} item${n === 1 ? '' : 's'}`,
      targets:records.map(r => ({hid:r.hid, name:r.name}))
    };
  }
  const now = session.now || Date.now();
  const ask = question => {
    assistantFocusUnresolve(session, {field:'item-action', family:'request', question});
    return null;
  };
  if(/\b(?:a couple of|a few|several) days ago\b/i.test(source))return ask('Which day do you mean?');
  const planning = kind === 'plan' || kind === 'unplan';
  const dates = typeof assistantActionDatePhrases === 'function' ? assistantActionDatePhrases(source) : [];
  const mode = planning ? 'plan' : 'log';
  const opposite = planning ? 'log' : 'plan';
  const parseDates = typeof assistantParseActionDates === 'function'
    ? (phrase, m) => assistantParseActionDates(phrase, now, m)
    : (phrase, m) => { const d = assistantParseActionDate(phrase, now, m); return d != null ? [d] : []; };
  const parsedDates = dates.map(phrase => ({phrase, days:parseDates(phrase, mode)}));
  if(dates.some(phrase => !parseDates(phrase, mode).length && parseDates(phrase, opposite).length)){
    return ask(planning
      ? 'Plans can only be added or removed for today or a future day.'
      : 'Completions can only be logged for today or a past day.');
  }
  if(dates.length && parsedDates.some(row => !row.days.length))return ask('Which day should I use?');
  const distinct = [...new Set(parsedDates.flatMap(row => row.days))].sort((a, b) => a - b);
  if(distinct.length > 1 && /\bor\b/i.test(source))return ask('Which day should I use?');
  const minutes = assistantActionMinutes(source);
  if(!minutes.ok)return ask('Which length should I log?');
  const clocks = assistantActionClocks(source);
  if(!clocks.ok)return ask('Which time should I use?');
  if(kind === 'log' && clocks.time)return ask('Completion logs record a day, not an exact clock time. Which day should I log?');
  if(kind === 'undo' && clocks.time)return ask('Use each item’s history to undo a completion at a specific time.');
  const value = assistantActionValue(source);
  const place = assistantActionPlace(source);
  if(!place.ok)return ask(`Which place: ${(place.choices || []).join(', ')}?`);
  if(planning && !distinct.length)return ask(kind === 'unplan' ? 'Which day’s plan should I remove?' : 'Which day should I plan?');

  const daysToBuild = distinct.length ? distinct : [null];
  const buildOneDay = targetDay => {
    const targets = [];
    let skipped = 0;
    let firstSkip = '';
    const dayKey = targetDay != null && typeof dateKey === 'function' ? dateKey(targetDay) : '';
    const places = typeof normalizeLocationRegistry === 'function'
      ? normalizeLocationRegistry(assistantFocusSettings().locations || [])
      : (assistantFocusSettings().locations || []);
    for(const item of records){
      const index = data.indexOf(item);
      const found = {habit:item, index, name:item.name, hid:item.hid};
      if(assistantFocusKindOf(item) === 'event'){
        skipped += 1;
        if(!firstSkip)firstSkip = 'Events cannot be logged or planned as one-day habits.';
        continue;
      }
      if(planning){
        if(item.type === 'zero'){
          skipped += 1;
          if(!firstSkip)firstSkip = 'Stop habits cannot be planned.';
          continue;
        }
        const preview = assistantPlanPreview(found, {
          action:kind === 'unplan' ? 'remove' : 'add',
          date:dayKey,
          time:clocks.time ? clocks.time.phrase : '',
          place:place.name
        }, {now, catalog:{places}});
        if(!preview.ok || preview.noChange){
          skipped += 1;
          if(!firstSkip)firstSkip = preview.error || preview.ask || preview.text || '';
          continue;
        }
        targets.push({hid:item.hid, name:item.name, pendingPlan:preview.pendingPlan});
      }else{
        const preview = assistantCompletePreview(found, {
          action:kind === 'undo' ? 'undo_today' : 'log',
          date:dayKey || undefined,
          minutes:minutes.minutes,
          value:value.value,
          note:kind === 'log' ? assistantActionNote(source) : '',
          timeMin:clocks.time ? clocks.time.mins : null,
          now
        });
        if(!preview.ok || preview.noChange){
          skipped += 1;
          if(!firstSkip)firstSkip = preview.error || preview.text || '';
          continue;
        }
        if(kind === 'log')preview.pendingComplete.at = preview.pendingComplete.at ?? now;
        targets.push({hid:item.hid, name:item.name, pendingComplete:preview.pendingComplete});
      }
    }
    if(!targets.length){
      return {ready:false, bulkAction:true, kind, phrase:source, summary:firstSkip || 'None of the selected items can take that action.'};
    }
    const n = targets.length;
    const ofTotal = skipped ? ` of ${records.length}` : '';
    const dayLabel = dayKey ? ` on ${dayKey}` : (kind === 'log' || kind === 'undo' ? ' today' : '');
    const verbSummary = kind === 'unplan' ? `Remove plans for ${n}${ofTotal} item${n === 1 ? '' : 's'}${dayLabel}`
      : kind === 'plan' ? `Plan ${n}${ofTotal} item${n === 1 ? '' : 's'}${dayLabel}`
      : kind === 'undo' ? `Mark ${n}${ofTotal} item${n === 1 ? '' : 's'} not done${dayLabel}`
      : `Log ${n}${ofTotal} item${n === 1 ? '' : 's'}${dayLabel}`;
    const skipNote = skipped ? ` (${skipped} skipped)` : '';
    const label = kind === 'unplan' ? `remove ${n} plan${n === 1 ? '' : 's'}`
      : kind === 'plan' ? `plan ${n} item${n === 1 ? '' : 's'}`
      : kind === 'undo' ? `mark ${n} not done`
      : `log ${n} item${n === 1 ? '' : 's'}`;
    return {ready:true, bulkAction:true, kind, phrase:source, summary:`${verbSummary}${skipNote}`, label, targets};
  };
  return daysToBuild.length === 1 ? buildOneDay(daysToBuild[0]) : daysToBuild.map(buildOneDay);
}

function assistantFocusBuildAction(session, kind, source){
  if(session && session.bulk)return assistantFocusBuildBulkAction(session, kind, source);
  const found = assistantFocusFound(session);
  if(!found)return {ready:false, kind, phrase:source, summary:'That item is no longer on the list.'};
  const now = session.now || Date.now();
  const ask = question => {
    assistantFocusUnresolve(session, {field:'item-action', family:'request', question});
    return null;
  };
  if(/\b(?:a couple of|a few|several) days ago\b/i.test(source))return ask('Which day do you mean?');
  const planning = kind === 'plan' || kind === 'unplan';
  const dates = typeof assistantActionDatePhrases === 'function' ? assistantActionDatePhrases(source) : [];
  const mode = planning ? 'plan' : 'log';
  const opposite = planning ? 'log' : 'plan';
  const parseDates = typeof assistantParseActionDates === 'function'
    ? (phrase, m) => assistantParseActionDates(phrase, now, m)
    : (phrase, m) => { const d = assistantParseActionDate(phrase, now, m); return d != null ? [d] : []; };
  const parsedDates = dates.map(phrase => ({
    phrase,
    days:parseDates(phrase, mode)
  }));
  // A date the other action would accept is a real day in the wrong direction.
  // "log it tomorrow" and "plan it yesterday" ask; they do not pick a nearby day.
  if(dates.some(phrase => !parseDates(phrase, mode).length && parseDates(phrase, opposite).length)){
    return ask(planning
      ? 'Plans can only be added or removed for today or a future day.'
      : 'Completions can only be logged for today or a past day.');
  }
  if(dates.length && parsedDates.some(row => !row.days.length))return ask('Which day should I use?');
  const distinct = [...new Set(parsedDates.flatMap(row => row.days))].sort((a, b) => a - b);
  if(distinct.length > 1 && /\bor\b/i.test(source))return ask('Which day should I use?');
  const minutes = assistantActionMinutes(source);
  if(!minutes.ok)return ask('Which length should I log?');
  const clocks = assistantActionClocks(source);
  if(!clocks.ok)return ask('Which time should I use?');
  // Completion timestamps follow the item's eligibility window. A clock
  // cannot be promised as a precise journal timestamp by this editor.
  if(kind==='log'&&clocks.time)return ask('Completion logs record a day, not an exact clock time. Which day should I log?');
  if(kind==='undo'&&clocks.time)return ask('Use the item’s history to undo a completion at a specific time.');
  const value = assistantActionValue(source);
  const place = assistantActionPlace(source);
  if(!place.ok)return ask(`Which place: ${(place.choices || []).join(', ')}?`);
  if(planning){
    if(found.habit && found.habit.type === 'zero'){
      return {ready:false, kind, phrase:source, summary:'Stop habits cannot be planned; they only record lapses.'};
    }
    if(!distinct.length)return ask(kind === 'unplan' ? 'Which day’s plan should I remove?' : 'Which day should I plan?');
    const places = typeof normalizeLocationRegistry === 'function'
      ? normalizeLocationRegistry(assistantFocusSettings().locations || [])
      : (assistantFocusSettings().locations || []);
    const buildPlanDay = targetDay => {
      const key = typeof dateKey === 'function' ? dateKey(targetDay) : '';
      const preview = assistantPlanPreview(found, {
        action:kind === 'unplan' ? 'remove' : 'add',
        date:key,
        time:clocks.time ? clocks.time.phrase : '',
        place:place.name
      }, {now, catalog:{places}});
      if(!preview.ok)return {ready:false, kind, phrase:source, summary:preview.error || preview.ask || 'I couldn’t plan that.'};
      if(preview.noChange)return {ready:false, kind, phrase:source, summary:preview.text};
      return {ready:true, kind, phrase:source, summary:preview.summary, label:kind === 'unplan' ? 'remove plan' : 'plan it', pendingPlan:preview.pendingPlan};
    };
    return distinct.length === 1 ? buildPlanDay(distinct[0]) : distinct.map(buildPlanDay);
  }
  const daysToBuild = distinct.length ? distinct : [null];
  const buildCompleteDay = targetDay => {
    const dayKey = targetDay != null && typeof dateKey === 'function' ? dateKey(targetDay) : '';
    const preview = assistantCompletePreview(found, {
      action:kind === 'undo' ? 'undo_today' : 'log',
      date:dayKey || undefined,
      minutes:minutes.minutes,
      value:value.value,
      note:kind === 'log' ? assistantActionNote(source) : '',
      timeMin:clocks.time ? clocks.time.mins : null,
      now
    });
    if(!preview.ok)return {ready:false, kind, phrase:source, summary:preview.error || 'I couldn’t log that.'};
    if(preview.noChange)return {ready:false, kind, phrase:source, summary:preview.text};
    if(kind==='log'){
      // Keep the preview's day when confirmation crosses midnight.
      preview.pendingComplete.at=preview.pendingComplete.at??now;
    }
    return {ready:true, kind, phrase:source, summary:preview.summary, label:kind === 'undo' ? 'mark not done' : 'log it', pendingComplete:preview.pendingComplete};
  };
  return daysToBuild.length === 1 ? buildCompleteDay(daysToBuild[0]) : daysToBuild.map(buildCompleteDay);
}

async function assistantFieldReadActions(state, extract){
  const session = state.session;
  session.itemActions = [];
  for(const region of state.actionRegions || []){
    const tool = assistantFocusPackTool('item_action', session.bulk
      ? 'Copy this sentence when it logs, undoes a log, plans, unplans, or deletes these items. Empty when it changes a setting.'
      : 'Copy this sentence when it logs, undoes a log, plans, or unplans this item. Empty when it changes a setting.', {
      evidence:{type:'string', description:'The whole action sentence, or empty.', enum:[region.text, '']}
    }, ['evidence']);
    let call;
    try{
      call = await assistantFocusModel(session, {
        family:'item-action', jobId:region.kind, revision:state.revision, maxNewTokens:128,
        system:`${assistantFocusSystem(session)} Copy the action sentence exactly, or leave evidence empty when these words change a saved setting instead.`,
        request:assistantFocusRequestLine('item_action', region.text), tool
      }, extract);
    }catch(error){
      assistantFocusEnsure(session, state.revision);
      if(error && error.name === 'AbortError')throw error;
      assistantFocusUnresolve(session, {field:'item-action', family:'request', question:'I couldn’t read that log or plan. Please rephrase it.'});
      continue;
    }
    if(call.raw && call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    const picked = String(call.args.evidence || '');
    // An explicit cue sentence is already the user's instruction. Needle may
    // quote all of it, a piece of it, or decline; a decline or a contained
    // quote keeps that sentence so "20 minutes" is not dropped. A discovered
    // paraphrase has to come back as that same sentence. Text Needle invents
    // is never used.
    const contained = !picked || assistantFocusPhraseIn(region.text, picked);
    const quoted = picked && assistantFocusNorm(picked) === assistantFocusNorm(region.text);
    const source = region.explicit && contained || quoted ? region.text : '';
    if(!source){
      assistantFocusUnresolve(session, {field:'item-action', family:'request', question:`I couldn’t confirm “${region.text}”. Please rephrase that log or plan.`});
      continue;
    }
    const built = assistantFocusBuildAction(session, region.kind, source);
    if(built){
      if(Array.isArray(built))session.itemActions.push(...built);
      else session.itemActions.push(built);
    }
  }
}

// Only whole commands qualify. A matching keyword alone could hide another
// setting, a condition, or a correction that needs the full search.
const ASSISTANT_CLOSED_COMMANDS = [
  ['tapStartsSession', /^(?:(?:enable|disable|turn on|turn off) )?(?:start with a tap|tap to start)$/i],
  ['reminderDnd', /^(?:enable|disable|turn on|turn off) (?:dnd|do not disturb)(?: during (?:this|the) session)?$/i],
  ['allowedTimeFixedStart', /^(?:(?:use|set) (?:a |the )?)?(?:fixed|flexible|exact) start(?: time)?$/i],
  ['repeatMode', /^(?:only when conditions fit|use (?:a regular rhythm|routine recurrence|opportunity recurrence))$/i],
  ['earlyWindowDays', /^(?:allow )?\d+ days? early$/i],
  ['delayAllowanceDays', /^(?:allow )?\d+ days? late$/i],
  ['emojiBgColor', /^(?:(?:set|change) (?:the |its )?)?(?:background )?colou?r(?: to|:)? (?:red|blue|green|purple|orange|yellow|pink)$/i],
  ['emoji', /^(?:use (?:the )?\p{Extended_Pictographic}\uFE0F? (?:emoji|icon)|(?:set |change )?(?:the )?(?:emoji|icon)(?: to|:)? \p{Extended_Pictographic}\uFE0F?)$/iu]
];

// Additional bounded single-clause settings the coverage shortcut recognizes
// (frequency, window, task dates, splitting, snooze, native start reminders).
// Same safety model as the original four: a cue narrows the candidate, the
// shared relevance/ownership guard rejects sibling claims, and the field's own
// normalizer must accept the complete clause. This only proves every word is
// accounted for — each field still receives its independent model read and
// validator, and a declined, suppressed or invalid read restores the audit.
function assistantFieldClosedBoundedId(state,session,text){
  const native=typeof window!=='undefined'&&window.TingsNative&&window.TingsNative.isNative;
  const norm=assistantFieldTypoText(text);
  // A single unambiguous clear command ("clear allowed hours", "clear due date",
  // "unsnooze it") accounts for the entire clause. Require an explicit clear
  // verb so phrases like "every day" stay with frequency.
  const clearOwners=assistantFieldClearOwners(norm);
  if(clearOwners.length===1&&!/\bor\b/i.test(norm)
    &&/\b(?:clear|remove|delete|drop|unset|reset|disable|detach|get rid of|take away|stop using|no |unsnooze|manual)\b/i.test(norm)){
    const clearDef=state.catalog.find(row=>row.id===clearOwners[0]);
    if(clearDef&&assistantFieldApplicable(clearDef,session)&&assistantFieldNormalize(clearDef,norm,session).ok)return clearDef.id;
  }
  // Partial single-endpoint window edits ("change the end time of allowed hours
  // to 7pm", "push the end of allowed hours back 1 hour") own their own clause.
  if(typeof assistantParsePartialWindowEdit==='function'){
    const baseline=assistantFocusMaterialize(session);
    const partialAllowed=assistantParsePartialWindowEdit(norm,baseline,'allowed');
    if(partialAllowed&&partialAllowed.ok){
      const def=state.catalog.find(row=>row.id==='allowedWindow');
      if(def&&assistantFieldApplicable(def,session))return 'allowedWindow';
    }
  }
  // Unambiguous effort-sub-field lengths (chunk, gap, timer target, auto-mark)
  // own their duration quantity cleanly via assistantFieldEffortOwner.
  const hasDur=typeof assistantDurationHits==='function'&&assistantDurationHits(norm).length>0;
  if(hasDur){
    const effortId=assistantFieldEffortOwner(norm);
    if(effortId&&effortId!=='ambiguous'&&!/\b(?:or|unless|except|but not)\b/i.test(norm)){
      const def=state.catalog.find(row=>row.id===effortId);
      if(def&&assistantFieldApplicable(def,session)&&assistantFieldNormalize(def,assistantFieldDialogue(norm).text,session).ok)return effortId;
    }
    // A clause that carries a session-length quantity alongside a non-effort
    // cue is exactly the conflicting wording the audit exists for ("20 minutes
    // before sunset"); bounded non-effort candidates never claim it.
    return null;
  }
  for(const [id,pattern] of ASSISTANT_CLOSED_COMMANDS){
    if(!pattern.test(norm))continue;
    const def=state.catalog.find(row=>row.id===id);
    if(def&&assistantFieldApplicable(def,session)&&assistantFieldNormalize(def,norm,session).ok)return id;
  }
  const cue=(re)=>re.test(norm);
  const candidates=[
    {id:'scheduleOptions',when:typeof assistantParseConditionalSchedule==='function'&&Boolean(assistantParseConditionalSchedule(norm))},
    {id:'frequency',kinds:['habit'],when:Boolean(assistantFieldPartialFrequency(norm))||cue(/\b(?:daily|weekly|monthly|every|once|twice|times?\s+(?:a|per)\s+(?:day|week|month)|per\s+(?:day|week|month)|a\s+(?:day|week|month))\b/i)},
    {id:'allowedWindow',when:cue(/\d\s*[ap]\.?m\.?\b|\b[ap]\.?m\.?\b|:\d|\bo['’]?\s*clock\b|\boh\s+clock\b|\b(?:noon|midnight|sunrise|sunset|fajr|fajar|fajer|dhuhr|duhr|zuhr|zohr|asr|asar|maghrib|maghreb|magrib|isha|ishaa|mornings?|afternoons?|evenings?|night(?:time|s)?|overnight)\b|\b(?:between|from|until|till|after|before|onwards?)\b/i)},
    {id:'allowedWeekdays',when:Boolean(assistantFieldDayDelta({id:'allowedWeekdays'},norm,null))},
    {id:'dueDate',kinds:['task'],when:cue(/\b(?:due|deadline|plan[- ]?by|do this by|finish by)\b/i)},
    {id:'dueTime',kinds:['task'],when:cue(/\b(?:start|begin)\b.*\b(?:at|am|pm|:|noon|midnight)\b|\bat\s+\d/i)},
    {id:'breakable',when:cue(/\b(?:split\w*|breakable|unbreakable|one (?:go|sitting|session|pass)|all at once|continuous)\b/i)},
    {id:'snoozedUntil',when:cue(/\bsnooze|unsnooze\b/i)},
    {id:'trackValue',when:cue(ASSISTANT_FIELD_SIGNALS.trackValue)},
    {id:'anywhereAllowed',when:assistantFieldAnywherePolicy(norm)!=null&&!/\b(?:places?|locations?)\b/i.test(norm)},
    {id:'showWeather',when:cue(ASSISTANT_FIELD_SIGNALS.showWeather)&&!assistantFieldForecastPlace(norm)},
    {id:'habitKind',kinds:['habit'],when:assistantFieldHabitMode(norm)},
    {id:'reminderSound',native:true,when:cue(ASSISTANT_FIELD_SIGNALS.reminderSound)},
    {id:'reminderMissed',native:true,when:cue(ASSISTANT_FIELD_SIGNALS.reminderMissed)&&cue(/\b(?:off|notifications?|notify|alarm|alert|remind|reminders|warn)\b/i)},
    {id:'reminderStart',native:true,when:assistantFieldStartMode(norm)||cue(/\bremind/i)&&cue(/\b(?:start|begin)\b/i)},
    {id:'reminderStartLead',native:true,when:cue(/\b(?:remind|notify|alert|warn)\b/i)&&cue(/\b(?:before|ahead|after)\b/i)}
  ];
  for(const candidate of candidates){
    if(candidate.native && !native)continue;
    if(candidate.kinds && !candidate.kinds.includes(session.kind))continue;
    if(!candidate.when)continue;
    const def=state.catalog.find(row=>row.id===candidate.id);
    if(!def||!assistantFieldApplicable(def,session))continue;
    // Match the existing closed-clause guards: cue words narrow the
    // candidate and the field's own normalizer must accept the complete
    // clause. Extraction agreement below still rejects unrecognized spans.
    const parsed=assistantFieldNormalize(def,assistantFieldDialogue(norm).text,session);
    if(parsed&&parsed.ok)return candidate.id;
  }
  return null;
}

// These complete, bounded instructions need no open-ended field search. This
// recognizes coverage only: the usual model still selects every value and the
// usual validators, uncertainty review and Save boundary still apply. Anything
// outside this small grammar (including an unaccounted word) keeps the full audit.
function assistantFieldClosedInstructions(state){
  const session=state.session;
  if(session.operation!=='edit'||!['habit','task'].includes(session.kind)
    ||session.unresolved.length||state.referenceUnresolved?.length||state.followup
    ||state.actionRegions?.length||state.unavailableSpans?.length||!state.spans.length)return null;
  const quantity=assistantSpokenQuantitySource();
  const duration=new RegExp(`^(?:(?:(?:make|set|change|use)\\s+)?(?:(?:each|every|the|its)\\s+)?(?:session(?:\\s+length)?|duration|length)(?:\\s+(?:to|of|is|should be))?\\s*:?\\s*)?${quantity}(?:\\s+(?:each|per session|long|too))?$`,'i');
  const day=`(?:${ASSISTANT_WEEKDAY_TOKEN})s?`;
  const days=String.raw`(?:weekdays?|weekends?|${day}(?:\s*(?:to|through|thru|and|plus|[-–—/&])\s*${day})*)`;
  const weekdays=new RegExp(String.raw`^(?:(?:only|allowed|allow|on|use)\s+)*${days}(?:\s+only)?$`,'i');
  const clock=String.raw`(?:\d{1,2}(?::\d{2})?\s*[ap]m|\d{1,2}:\d{2}|noon|midnight|sunrise|sunset)`;
  const hours=String.raw`(?:mornings?|afternoons?|evenings?|nights?|(?:before|after) ${clock}|(?:from )?${clock} (?:to|until|till) ${clock}|between ${clock} and ${clock})`;
  const dayWindow=new RegExp(`^(?:only )?(?:on )?(?:${days} (?:only )?${hours}|${hours} on ${days})(?: only)?$`,'i');
  const rhythmLength=new RegExp(`^(?:daily|weekly|every (?:other )?(?:day|week)|(?:once|twice|[1-9] times) (?:a|per) (?:day|week)) for ${quantity}$`,'i');
  const settings=assistantFocusSettings(),fields=[],collections=new Set();let end=0;
  for(const span of state.spans){
    // Source segmentation must also account for every gap, not just the
    // excerpts it retained. Conjunctions may join independent instructions.
    if(span.start<end||!/^(?:\s|[,;.!]|\band\b)*$/i.test(state.request.slice(end,span.start)))return null;
    end=span.end;
    const text=assistantFieldDialogue(span.text).text;
    // Two readers can own the same clause. Require both nominations here
    // and both validated proposals before omitting completeness.
    const pair=session.kind==='habit'&&dayWindow.test(text)?['allowedWeekdays','allowedWindow']
      :session.kind==='habit'&&rhythmLength.test(text)?['frequency','durationMinutes']
      :!text.includes('?')&&assistantFieldFixedClock(text)!=null?['allowedTimeFixedStart','allowedWindow']:null;
    if(pair){
      if(pair.some(id=>fields.includes(id)))return null;
      fields.push(...pair);
      continue;
    }
    const collection=!text.includes('?')&&['places','topics'].find(id=>assistantFieldCollectionOperand(id,text)
      &&assistantFieldCollectionValue(state.catalog.find(def=>def.id===id),text,session)?.ok);
    const preference=assistantFieldPlacePreferenceOperand(text);
    const named=preference&&!text.includes('?')&&preference.rows.every(row=>assistantFocusMatchCatalog(settings.locations||[],row.name).ok)
      &&assistantFieldNormalize(state.catalog.find(def=>def.id==='locationPrefs'),text,session).ok?'locationPrefs'
      :['places','topics','weatherProfile','weatherLocationId'].find(id=>{
      const operand=assistantFieldNamedOperand(id,text);
      const catalog=id==='topics'?(settings.topics||[]).map(name=>({id:name,name}))
        :id==='weatherProfile'?settings.weatherProfiles:settings.locations;
      const def=state.catalog.find(def=>def.id===id);
      return def&&operand&&!text.includes('?')&&assistantFocusMatchCatalog(catalog||[],operand).ok
        &&assistantFieldNormalize(def,text,session).ok;
    });
    const id=duration.test(text)||assistantFieldDurationOperation(text)?'durationMinutes'
      :/^(?:(?:set|change|use)\s+)?(?:(?:the|its)\s+)?(?:priority(?:\s+(?:to|is))?\s*:?\s*(?:p?[0-5]|urgent|high|medium|normal|low)|p[0-5])$/i.test(text)?'priority'
      :/^(?:pin|unpin)\s+(?:it|this|that)$/i.test(text)?'pinned'
      :session.kind==='habit'&&weekdays.test(text)?'allowedWeekdays'
      :collection||named||assistantFieldClosedBoundedId(state,session,text);
    if(!id||fields.includes(id)&&(!collection||!collections.has(id)))return null;
    if(collection)collections.add(id);
    if(!fields.includes(id))fields.push(id);
  }
  if(!/^[\s.!]*$/.test(state.request.slice(end)))return null;
  // Existing nominations must agree exactly. Prerequisites, unfinished work,
  // and competing interpretations all retain discovery and completeness.
  if(state.jobs.length!==fields.length||state.jobs.some(job=>!fields.includes(job.id)||!job.required||job.request!==state.request))return null;
  // A complete duration or priority edit remains self-contained on later
  // turns. Keep the full search for references and dependent settings.
  if((session.requests.length!==1||state.priorFields.length||session.changes.length)
    && (!state.priorFields.length||!session.changes.length||fields.some(id=>!['durationMinutes','priority'].includes(id))))return null;
  return fields;
}

function assistantFieldQueueAudit(state){
  state.jobs.unshift({id:'$discover',family:'families',status:'queued',attempts:0,revision:state.revision});
  state.jobs.splice(2,0,{id:'$retrieve',family:'retrieval',status:'queued',attempts:0,revision:state.revision});
}

function assistantFieldClosedComplete(state){
  return state.closedFields&&state.closedFields.every(id=>state.jobs.some(job=>job.id===id
    &&job.status==='staged'&&job.proposal&&!job.proposal.suppressed))
    &&!state.session.unresolved.length&&!state.session.continuationError;
}

function assistantFieldPrepare(state){
  const session=state.session,request=state.request,priorFields=state.priorFields;
  assistantFieldClaimActions(state);
  assistantFieldClaimGuidance(state);
  // Events have no priority control. Ask about the named unsupported setting
  // before a generic router can reinterpret it as a date or title request.
  if(assistantFocusEffectiveKind(session)==='event'){
    const priority=state.spans.filter(span=>ASSISTANT_FIELD_SIGNALS.priority.test(span.text)&&!assistantFieldLiteralOwner(span.text));
    state.unavailableSpans=(state.unavailableSpans||[]).concat(priority);
    if(priority.length)assistantFocusUnresolve(session,{field:'priority',family:'identity',question:'Priority is available for habits and tasks, but not events.'});
  }
  if(state.referenceUnresolved?.length)assistantFocusUnresolve(session,{field:'request',family:'request',question:'Which setting should that correction change?'});
  assistantFieldCandidates(state);
  if(state.followup){
    const def=state.catalog.find(d=>d.id===state.followup.field);
    assistantFieldEnqueue(state,def.id,'reference',assistantFieldSource(def,request,state.followup.spans));
  }
  const explicitSibling=state.jobs.some(job=>job.request===request&&job.reason==='explicit'&&job.id!==priorFields[0]);
  if(assistantFieldReference(request)&&priorFields.length===1&&!explicitSibling)assistantFieldEnqueue(state,priorFields[0],'reference');
  // Bare replies to a field question still require model-selected evidence.
  const question=session.unresolved[0];
  const questionField=question&&state.catalog.find(def=>def.id===question.field||def.fields.includes(question.field));
  // A routing guess is not authority to rename an item on the next turn.
  // Even a genuine title question must not consume a later setting request.
  // Edit replies repeat the naming instruction; Create still accepts a title.
  const nameReply=session.operation==='create'||ASSISTANT_FIELD_SIGNALS.name.test(request);
  if(questionField&&(questionField.id!=='name'||nameReply))assistantFieldEnqueue(state,questionField.id,'explicit');
  assistantGuidePin(state);
  state.needsCandidates=false;
  // Standalone explicit action(s) that account for the entire request have no
  // settings to discover. Keep the normal action evidence read, date validation
  // and confirmation below.
  const actions=state.actionRegions||[];
  if(actions.length>=1&&actions.every(action=>action&&action.explicit)&&!state.spans.length&&!state.jobs.length
    &&!session.bulk&&session.kind!=='event'&&!session.unresolved.length
    &&!(state.unavailableSpans||[]).some(span=>!actions.includes(span))){
    state.coverage=true;
    state.fallback=true;
    return;
  }
  state.closedFields=assistantFieldClosedInstructions(state);
  if(!state.closedFields)assistantFieldQueueAudit(state);
}

function assistantFieldHistory(state,row){
  const sources=[];
  // Keep original messages and offsets, not model paraphrases or summaries.
  // Only excerpts relevant to this field enter its fresh worker context.
  const currentIndex=state.session.requests.lastIndexOf(row.request);
  for(let index=0;index<currentIndex;index++){
    const request=state.session.requests[index];
    for(const span of assistantFieldSource(row.def,request,assistantFieldSpans(request))){
      if(row.def.signal?.test(span.context||span.text))sources.push({...span,request,requestIndex:index});
    }
  }
  for(const evidence of state.session.fieldEvidence||[]){
    if(evidence.id!==row.id||evidence.span.requestIndex>=currentIndex)continue;
    if(!sources.some(span=>span.requestIndex===evidence.span.requestIndex&&span.start===evidence.span.start&&span.end===evidence.span.end))sources.push({...evidence.span});
  }
  sources.sort((a,b)=>a.requestIndex-b.requestIndex||a.start-b.start);
  // A bare setting name points at the previous message. Words inside that
  // label, such as "not" or "or", are not a new modification.
  const guided=Boolean(state.guide&&state.guide.id===row.id&&!state.guide.rest&&row.required);
  const outside=guided?row.request.replace(new RegExp(`^\\s*${assistantGuidePattern(state.guide.label)}\\b\\s*[:\\-–—]?\\s*`,'i'),''):row.request;
  const reference=(assistantFieldReference(row.request)||guided)&&row.required;
  const modified=/\b(?:not|never|don.t|without|except|or|next|more|less|longer|shorter|double|twice|half|increase|decrease)\b/i.test(outside);
  const candidates=sources.filter(span=>assistantFieldNormalize(row.def,span.text,state.session).ok);
  let choices=reference&&!modified?candidates:[];
  if(guided){
    const previous=assistantGuidePreviousRequest(state.session,currentIndex);
    choices=choices.filter(span=>span.requestIndex===previous?.index);
  }
  if(/\b(?:first|original)\b/i.test(row.request))choices=choices.slice(0,1);
  else if(/\b(?:last|most recent)\b/i.test(row.request))choices=choices.slice(-1);
  const values=new Set(choices.map(span=>JSON.stringify(assistantFieldNormalize(row.def,span.text,state.session).changes)));
  const ambiguous=values.size>1||choices.length>8||choices.reduce((n,span)=>n+span.text.length,0)>1800;
  if(ambiguous)choices=[];
  // Old wording is context, never an instruction to rerun another setting.
  // Excerpts are bounded; explicit references that exceed the budget ask which.
  const contextSources=[];let size=0;
  for(const span of sources.slice().reverse()){
    if(contextSources.length===8||size+span.text.length>1800)break;
    contextSources.unshift(span);size+=span.text.length;
  }
  const context=contextSources.map(span=>`Earlier user message ${span.requestIndex+1}: ${span.text}`).join('\n');
  return {choices,ambiguous,context:state.session.requests.length>1?`Current draft ${row.contextValues}.\n${context}\nCurrent instruction has precedence. Earlier wording may supply a value only when the current instruction refers back to it.`:''};
}

const ASSISTANT_FIELD_QUANTITIES = {
  conditionRadiusM:{min:1,max:100000,label:'meters',units:{meter:1,meters:1,metre:1,metres:1,m:1,kilometer:1000,kilometers:1000,kilometre:1000,kilometres:1000,km:1000}},
  earlyWindowDays:{min:0,max:60,label:'days',units:{day:1,days:1,week:7,weeks:7,hour:1/24,hours:1/24}},
  delayAllowanceDays:{min:0,max:60,label:'days',units:{day:1,days:1,week:7,weeks:7,hour:1/24,hours:1/24}},
  reminderTravelLead:{min:0,max:60,label:'minutes',units:{minute:1,minutes:1,min:1,mins:1,hour:60,hours:60,hr:60,hrs:60}},
  reminderStartLead:{min:0,max:2880,label:'minutes',units:{minute:1,minutes:1,min:1,mins:1,hour:60,hours:60,hr:60,hrs:60,day:1440,days:1440}},
  reminderSecondLead:{min:0,max:2880,label:'minutes',units:{minute:1,minutes:1,min:1,mins:1,hour:60,hours:60,hr:60,hrs:60,day:1440,days:1440}},
  reminderMissedLead:{min:0,max:60,label:'minutes',units:{minute:1,minutes:1,min:1,mins:1,hour:60,hours:60,hr:60,hrs:60}}
};

function assistantFieldQuantity(def, text){
  const limits=ASSISTANT_FIELD_QUANTITIES[def.id];
  const value=assistantParseQuantity(text,limits.units,limits.min,limits.max);
  if(/\b(?:not|never|don.t|without|or)\b/i.test(text) || value==null)return {ok:false,error:`Specify one value for ${def.label.toLowerCase()}, from ${limits.min} to ${limits.max} ${limits.label}.`};
  return {ok:true,value:String(value)};
}

function assistantFieldStripPrefix(text, pattern){
  // Setting labels and connectors are whole tokens. An optional "to", "as"
  // or "it" must not consume the beginning of the model-selected value.
  // Backtracking leaves a connector intact unless it ends at a token boundary.
  return text.replace(new RegExp(`(?:${pattern.source})(?:(?<=[\\s:])|(?=$|\\s|:))`,pattern.flags),'').trim();
}

// A model may quote the complete instruction for a named setting. Remove only
// an anchored assignment to that setting, keeping the entire operand (including
// unknown names and extra clauses) for validation. Never search for a saved name
// inside arbitrary prose: "Home Annex" must not silently become "Home".
function assistantFieldNamedOperand(id,text){
  const label={places:'places?|locations?|locaton|loction|venue',topics:'topics?|tags?|categor(?:y|ies)',
    weatherProfile:'(?:weather\\s+)?profile',weatherLocationId:'(?:weather|forecast)(?:\\s+source)?\\s+(?:place|location)'}[id];
  if(!label)return null;
  const source=assistantFieldDialogue(text).text;
  const owner="(?:(?:the|its|my|this item's|this habit's|this task's)\\s+)?";
  const match=source.match(new RegExp(`^(?:(?:change|set|update|switch|move)\\s+)?${owner}(?:${label})\\s*(?::|=|\\b(?:to|as|is|should be)\\b)\\s*(.+)$`,'i'));
  return match?match[1].trim():null;
}

// A preference is distinct from assigning a place or changing item priority.
// Keep the full operand for catalog matching, including unknown or longer names.
function assistantFieldPlacePreferenceOperand(text){
  const source=assistantFieldDialogue(text).text;
  const reverse=source.match(/^(?:make|use|set)\s+(.+?)\s+(?:as\s+)?(?:the|my)\s+(preferred|favou?rite)\s+(?:place|location)$/i);
  const label=source.match(/^(?:(?:set|change)\s+)?(?:the|my)\s+(preferred|favou?rite)\s+(?:place|location)\s+(?:to|is|should be)\s+(.+)$/i);
  const match=source.match(/^(prefer|prioriti[sz]e|favou?r|avoid|deprioriti[sz]e)\s+(?:(?:doing (?:it|this)\s+)?(?:at|in)\s+)?(.+)$/i)
    || (reverse&&[reverse[0],reverse[2],reverse[1]]) || label
    || source.match(/^(?:set|change)\s+(?:the\s+)?(?:place|location)\s+preference\s+to\s+(prefer|avoid|high|low|little)\s+(.+)$/i);
  if(!match)return null;
  const level=/^avoid$/i.test(match[1])?'avoid':/^(?:low|little|deprioriti[sz]e)$/i.test(match[1])?'little':'high';
  const catalog=assistantFocusSettings().locations||[];
  let operand=match[2].trim();
  if(!assistantFocusMatchCatalog(catalog,operand).ok)operand=operand.replace(/\s+(?:(?:as\s+)?(?:the\s+)?(?:place|location)|if possible)$/i,'').replace(/^the\s+/i,'').trim();
  const names=assistantFocusMatchCatalog(catalog,operand).ok?[operand]:operand.split(/[,;]|\band\b/i).map(name=>name.trim());
  return {level,rows:names.map(name=>({name,level}))};
}

function assistantFieldNormalize(def,text,session){
  if(!ASSISTANT_FIELD_LITERAL_VALUES.has(def.id))text=assistantFieldTypoText(assistantFieldDialogue(assistantEditTarget(text)).text);
  if(def.id==='scheduleOptions')text=assistantFieldDialogue(text).text;
  if(def.id==='reminderStart')text=assistantFieldStartMode(text)||text;
  if(['allowedWindow','preferredWindow'].includes(def.id)&&typeof assistantParsePartialWindowEdit==='function'){
    const role=def.id==='preferredWindow'?'preferred':'allowed';
    const baseline=session&&typeof assistantFocusMaterialize==='function'?assistantFocusMaterialize(session):null;
    const partial=assistantParsePartialWindowEdit(text,baseline,role);
    if(partial){
      return partial.ok?{ok:true,changes:[{field:def.id,op:'set',value:partial.window}]}:{ok:false,error:partial.error||'I couldn’t read that time window.'};
    }
  }
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays','allowedMonthDays','preferredMonthDays'].includes(def.id)){
    const delta=assistantFieldDayDelta(def,text,session);
    if(delta)return delta;
  }
  if(['reminderDueDays','reminderDueTime'].includes(def.id) && /\b(?:not|never|don.t|without|or)\b/i.test(text))return {ok:false,error:'Choose one reminder day and clock time, or turn the due-date reminder off.'};
  if(['kind','habitKind'].includes(def.id)&&/\b(?:not|never|don.t|without|or)\b/i.test(text))return {ok:false,error:'Which item type should I use? Please state the type to change to.'};
  if(def.id==='reminderDueTime'){
    const clock=text.match(/\b(?:at|(?:time|clock)(?:\s+(?:to|is|at))?)\s*:?\s+(.+)$/i);
    const value=assistantParseClock(clock?clock[1]:text);
    return value==null ? {ok:false,error:'Choose one reminder clock time, such as 9am.'} : {ok:true,changes:[{field:def.id,op:'set',value}]};
  }
  if(def.id==='reminderDueDays'){
    const dayText=text.replace(/\s+at\s+.+$/i,'');
    const value=/\bon (?:the |its )?(?:due(?: date)?|deadline)\b/i.test(dayText) && !/\bbefore\b/i.test(dayText) ? 0
      :assistantParseQuantity(dayText,{day:1,days:1,week:7,weeks:7},0,7);
    return [0,1,2,7].includes(value) ? {ok:true,changes:[{field:def.id,op:'set',value}]} : {ok:false,error:'Choose on the due date, 1 day, 2 days, or 1 week before.'};
  }
  const fixedClock=assistantFieldFixedClock(text);
  if(fixedClock!=null){
    if(def.id==='allowedTimeFixedStart')return {ok:true,changes:[{field:def.id,op:'set',value:true}]};
    if(def.id==='allowedWindow')return {ok:true,changes:[{field:def.id,op:'set',value:{start:{kind:'clock',minutes:fixedClock,clock:assistantClockLabel(fixedClock)},end:{kind:'unset'}}}]};
    if(['dueTime','appointmentStartMinute'].includes(def.id))return {ok:true,changes:[{field:def.id,op:'set',value:fixedClock}]};
  }
  const instructionSource=session?._fieldSource||text,literal=assistantFieldLiteralOwner(instructionSource);
  if(literal?.id===def.id && /\b(?:do not|don.t|never)\s*$/i.test(instructionSource.slice(0,literal.instructionStart)))return {ok:false,error:`Should I keep ${def.label.toLowerCase()} unchanged, or change it?`};
  const collection=assistantFieldCollectionValue(def,text,session);
  if(collection)return collection;
  const removal=assistantFieldRemoveValue(def,text,session);
  if(removal)return removal;
  if(assistantFieldClear(def,text))return {ok:true,changes:[{field:def.id,op:'clear',value:null}]};
  if(def.id==='habitKind'&&/\b(?:cut down|do less of)\b/i.test(text))text='limit';
  if(def.id==='kind')text=text.replace(/\brecurring\s+(?=habit\b)/i,'');
  if(def.id==='repeatMode')text=text.replace(/\bopportunistic\b/gi,'opportunity');
  if(def.id==='appointmentRepeat')text=text.replace(/\bsingle occurrence\b/gi,'once');
  if(def.id==='exceptionCancelled')text=text.replace(/\bdo not hold (?:this|the) occurrence\b/gi,'cancel');
  if(def.id==='conditionTrigger')text=text.replace(/\bwhere i am\b|\bloction\b/gi,'location');
  const policy=def.id==='hardDue'?assistantFieldDeadlinePolicy(text):def.id==='anywhereAllowed'?assistantFieldAnywherePolicy(text):null;
  if(policy!=null)return policy==='conflict'?{ok:false,error:`Please clarify ${def.label.toLowerCase()}; the instruction contains conflicting choices.`}
    :{ok:true,changes:[{field:def.id,op:'set',value:policy}]};
  if(def.id==='allowedTimeFixedStart'&&assistantFieldStartPolicy(text)!=null){
    const policy=assistantFieldStartPolicy(text);
    return policy==='conflict'?{ok:false,error:'Should the start time be exact or flexible?'}:{ok:true,changes:[{field:def.id,op:'set',value:policy}]};
  }
  // Scope wording qualifies the same scalar; it is not a second value.
  if(['durationMinutes','exceptionDuration','dueTime','appointmentStartMinute','exceptionTime'].includes(def.id)){
    text=text.replace(/\s+(?:without moving|leaving|without changing)\s+(?:the\s+)?series(?:\s+duration)?(?:\s+alone)?$/i,'')
      .replace(/^(?:every\s+)?occurrence should\s+/i,'')
      .replace(/^(?:only|just) this (?:one )?occurrence(?: should| begins)?\s*/i,'')
      .replace(/^for this one event\s*,?\s*use\s+(?:a\s+)?/i,'');
    text=text.replace(/^(?:(?:for|just|only)\s+)?this(?: one)? (?:occurrence|date|time)(?: only)?\s*[:,]?\s*/i,'');
    text=assistantFieldDialogue(text).text;
  }
  if(def.id==='weatherRules'&&/\b(?:celsius|fahrenheit|\d+\s*[cf]\b)/i.test(text)){
    text=text.replace(/\b(?:must\s+)?not\s+(?:be\s+)?(?:warmer|hotter) than\b/gi,'temperature at most')
      .replace(/\b(?:must\s+)?not\s+(?:be\s+)?(?:colder|cooler) than\b/gi,'temperature at least')
      .replace(/\b(?:skip|avoid)\s+(?:it|this)\s+when\s+(?:the\s+)?temperature\s+(?:is\s+)?(?:over|above)\b/gi,'temperature at most')
      .replace(/\b(?:skip|avoid)\s+(?:it|this)\s+when\s+(?:the\s+)?temperature\s+(?:is\s+)?(?:under|below)\b/gi,'temperature at least');
  }
  if(def.id==='weatherRules'&&(/\bnot\s+(?:warmer|hotter|colder|cooler|above|below|over|under|at least|at most)\b/i.test(text)
    ||/\b(?:skip|avoid)\b[^,;]*\b(?:when|if)\b[^,;]*\b(?:temperature|warmer|hotter|colder|cooler)\b/i.test(text)))return {ok:false,error:'Describe the weather conditions when this item is allowed, such as temperature below 20 C.'};
  // Positive bounds and comparator operands contain "no" / "or" without
  // negating a restriction. All other negatives and alternatives still ask.
  let restrictionText=['allowedWindow','preferredWindow'].includes(def.id)
    ?text.replace(/\bno (?:later|earlier) than\b/gi,'').replace(/\b((?:later|earlier) of|whichever is (?:later|earlier):?)\s+(.+?)\s+or\s+/gi,'$1 $2 and '):text;
  if(['preferredWeekdays','preferredMonthDays','preferredOrdinalWeekdays','preferredWindow'].includes(def.id)){
    restrictionText=restrictionText.replace(/\s+without restricting (?:the )?other (?:days|dates|hours)\b/gi,'');
    text=restrictionText;
  }
  if(['allowedWeekdays','allowedWindow','allowedMonthDays','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)){
    restrictionText=restrictionText.replace(/^(?:do not|don['’]t|never|not)\s+(?:(?:schedule|place)\s+)?(?:(?:it|this|that)\s+)?outside\s+(?:the\s+)?(.+)$/i,'$1');
    text=text.replace(/^(?:do not|don['’]t|never|not)\s+(?:(?:schedule|place)\s+)?(?:(?:it|this|that)\s+)?outside\s+(?:the\s+)?(.+)$/i,'$1');
  }
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays'].includes(def.id)){
    text=text.replace(/^(?:(?:my|the)\s+)?(?:preferred|allowed|event|repeat)\s+(?:weekdays?|days)(?: of the week)?\s*(?::|are\b|should be\b)\s*/i,'')
      .replace(/^(?:if possible|ideally)\s+(?:(?:choose|put|use|schedule)\s+)?(?:(?:it|this)\s+)?(?:on\s+)?/i,'')
      .replace(/^use\s+(.+?)\s+for the event series$/i,'$1');
    if(def.id==='appointmentWeekdays')text=text.replace(/\s+for the event series$/i,'')
      .replace(/^switch the weekly event days to\s+/i,'');
    text=text.replace(/^(?:(?:set|change|use)\s+)?(?:(?:the|my)\s+)?(?:(?:allowed|preferred|repeat)\s+)?(?:weekdays|days of the week)\s+(?:to|as|is|should be)\s+/i,'');
    if(def.id==='appointmentWeekdays')text=text.replace(/^(?:repeat\s+)?weekly\s+(?:on\s+)?/i,'');
    if(def.id==='preferredWeekdays')text=text.replace(/^(?:i(?:'d| would) like (?:it|this) on|prefer(?:red|ably)?|favou?r|give)\s+/i,'')
      .replace(/\s+(?:if possible|work best(?:,? but other days are (?:fine|okay|allowed))?|higher scheduling preference)$/i,'');
    restrictionText=text;
  }
  if(['allowedWeekdays','preferredWeekdays','allowedMonthDays','preferredMonthDays'].includes(def.id)){
    const token=def.id.endsWith('Weekdays')?`(?:${ASSISTANT_WEEKDAY_TOKEN})s?`:`(?:${assistantOrdinalSource()}|${assistantIntegerSource()})`;
    restrictionText=restrictionText.replace(new RegExp(`\\b(${token})\\s+or\\s+(?=(?:the\\s+)?${token}\\b)`,'gi'),'$1 and ');
    text=restrictionText;
  }
  if(['allowedWeekdays','preferredWeekdays','appointmentWeekdays','frequency'].includes(def.id)&&assistantParseWeekdaySet(text))restrictionText='';
  if(['allowedMonthDays','preferredMonthDays'].includes(def.id)&&assistantParseMonthDaySet(assistantFieldDialogue(text).text)?.length)restrictionText='';
  if(['allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)&&assistantParseOrdinalWeekdays(assistantFieldDialogue(text).text)?.length)restrictionText='';
  if(['allowedWindow','preferredWindow','allowedWeekdays','preferredWeekdays','allowedMonthDays','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays','frequency','dueDate','dueTime','places','weatherProfile'].includes(def.id)
    && /\b(?:no|not|never|don.t|except|without|or)\b/i.test(restrictionText))return {ok:false,error:'Please clarify the positive restriction or clear this setting.'};
  if(!ASSISTANT_FIELD_LITERAL_VALUES.has(def.id))text=assistantFieldDialogue(text).text;
  if(!text)return {ok:false,error:`What value should I use for ${def.label||def.id}?`};
  const clearLabel=assistantFieldStripPrefix(text,/^clear(?:\s+the)?\s+/i);
  const clearCue=def.signal?.exec(clearLabel);
  if(assistantFocusField(def.id)?.clear && clearLabel!==text && (clearLabel.toLowerCase()===def.label.toLowerCase()
    || clearCue?.index===0&&clearCue[0].length===clearLabel.length))return {ok:true,changes:[{field:def.id,op:'clear',value:null}]};
  if(def.id==='frequency'){
    if(/\b(?:minus|negative)\b|[-+−]\s*\d/i.test(text))return {ok:false,error:'Specify one positive repetition count and period.'};
    if(session.operation==='edit'){
      const partial=assistantFieldPartialFrequency(text);
      if(partial)return partial;
    }
    const rhythm=assistantParseRhythm(text);
    if(!rhythm?.timesPerPeriod || !rhythm.periodDays)return {ok:false,error:'How often should it repeat?'};
    // On Edit, weekdays alone restrict availability; they must not silently
    // replace an existing frequency.
    if(session.operation==='edit' && !ASSISTANT_FIELD_SIGNALS.frequency.test(text))return {ok:false,error:'Specify a repetition count and period.'};
    return {ok:true,changes:[{field:'timesPerPeriod',op:'set',value:rhythm.timesPerPeriod},{field:'periodDays',op:'set',value:rhythm.periodDays}]};
  }
  let value=text;
  if(def.id==='scheduleLinks')value=value.replace(/^this must directly follow\s+(.+?)\s+on that day$/i,'immediately after $1 same day')
    .replace(/^make\s+(.+?)\s+the preceding item with no gap on the same day$/i,'immediately after $1 same day');
  if(def.id==='scheduleOptions'){
    if(typeof assistantParseConditionalSchedule === 'function'){
      const conditional = assistantParseConditionalSchedule(text, session?._fieldBaseline || (session && assistantFocusMaterialize(session)));
      if(conditional && conditional.ok)return conditional;
    }
    value=value.replace(/\s+as a scheduling option$/i,'');
  }
  if(def.id==='weatherRules')value=text.replace(/\bdegrees?\s+(celsius|fahrenheit)\b/gi,'$1')
    .replace(/\btemperature exceeds\b/gi,'temperature above')
    .replace(/\b(?:set (?:the )?)?minimum temperature to\b/gi,'temperature above')
    .replace(/\b(?:use a hard )?lower temperature bound of\b/gi,'temperature above');
  if(['allowedMonthDays','preferredMonthDays','allowedOrdinalWeekdays','preferredOrdinalWeekdays','appointmentOrdinalWeekdays'].includes(def.id)){
    value=value.replace(/^allow (?:the )?monthly (?:dates?|day list)\s*/i,'month days ')
      .replace(/^(?:the )?permitted dates are\s+/i,'').replace(/\bplus\b/gi,'and');
    value=value.replace(/^(?:(?:my|the)\s+)?preferred monthly weekday rule\s+(?:is|should be)\s+/i,'monthly ')
      .replace(/^(?:if possible|ideally)\s+(?:choose|do)\s+(?:(?:this|it)\s+)?(?:on\s+)?/i,'')
      .replace(/^give\s+(.+?)\s+(?:a\s+)?preference(?: rather than a restriction)?$/i,'$1')
      .replace(/\bday\s+(\w+)\s+(?:each|every) month\b/i,'the $1 of each month')
      .replace(/\s+without restricting (?:the )?other (?:days|dates)$/i,'');
    value=assistantFieldStripPrefix(value,/^my\s+(?=preferred\b)/i);
    value=assistantFieldStripPrefix(value,/^(?:restrict|limit)(?:\s+(?:it|this|that))?\s+to\s+/i);
    value=assistantFieldStripPrefix(value,/^(?:ideally|just)\s+/i).replace(/\s+(?:if possible|when possible)$/i,'');
    value=value.replace(/^(?:prefer(?:red)?|favou?r)\s+(?:doing it\s+)?(?:on\s+)?/i,'').replace(/^i prefer doing it on\s+/i,'');
  }
  if(['preferredWindow','allowedWindow'].includes(def.id)){
    value=value.replace(/^(?:i(?:'m| am)\s+allowed\s+to\s+|i\s+(?:only\s+)?)?do\s+(?:it|this|that)\s+/i,'')
      .replace(/^(?:if possible|ideally)\s+(?:use|choose|schedule)\s+/i,'')
      .replace(/^(?:my\s+)?preferred hours\s+(?:are|should be)\s+/i,'from ')
      .replace(/^favou?r\s+/i,'from ').replace(/\s+(?:without restricting other hours|works? best)$/i,'');
    value=assistantFieldStripPrefix(value,/^(?:if possible\s*,?\s*)?(?:keep|fit)\s+(?:it|this)\s+/i);
    value=assistantFieldStripPrefix(value,/^within\s+/i).replace(/\s+only$/i,'');
  }
  if(def.id==='scheduleOptions' && /\bor\b/i.test(text))return {ok:false,error:'Please give each alternative separately with its time and place.'};
  if(def.id==='name')value=assistantFieldStripPrefix(text,/^(?:create|add)(?: a| an)? (?:habit|task|event)(?: (?:called|named|to))?\s+/i);
  if(def.id==='name')value=assistantFieldStripPrefix(value,/^from now on\s+(?=(?:call|rename|name)\b)/i);
  if(def.id==='name')value=assistantFieldStripPrefix(value,ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.prefix).replace(/^['"]|['"]$/g,'').trim();
  if(def.id==='name')value=assistantFieldStripPrefix(value,/^(?:remind me to|remember to|i (?:need|want) to)\s+/i);
  // A create title drops its verb and kind noun ("add a workout habit" is
  // Workout). Explicit called/named titles keep every literal word, and a
  // "make it …" reference is not a create title. When nothing remains but a
  // kind noun, keep the stripped value so the generic-title guard asks.
  if(def.id==='name' && session && session.operation==='create' && !ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.signal.test(session._fieldSource||'')){
    const headed=assistantFieldStripPrefix(value,/^(?:please\s+)?(?:create|add|make)\s+(?:(?:a|an|the)\s+)?(?!(?:it|this|that)\b)/i);
    if(headed!==value)value=headed.replace(/\s+(?:habit|task|event|reminder|limit)\s*$/i,'').trim();
  }
  if(def.id==='name' && assistantFieldLiteralOwner(session?._fieldSource||'')?.id!=='name'
    && /\b(?:\d+\s*(?:minutes?|hours?)|every (?:day|week|other)|daily|weekly)\b/i.test(value))return {ok:false,error:'Please give just the item title.'};
  if(def.id==='name' && session && session.operation==='edit' && !/^['"]/.test(text.trim())){
    value=value.replace(/\s+instead$/i,'').trim();
  }
  if(def.id==='name' && (!value || !ASSISTANT_FIELD_TEXT_INSTRUCTIONS.name.signal.test(instructionSource)
    && /^(?:create|add|(?:new\s+)?(?:habit|task|event|reminder)|rename|name|it)$/i.test(value)))return {ok:false,error:'Name the item.'};
  if(def.id==='priority'){
    value=value.replace(/^(set|change) just /i,'$1 ').replace(/\bpriorty\b/gi,'priority');
    if(/\b(?:not|never|don.t|without|or)\b/i.test(value))return {ok:false,error:'Which priority should I use?'};
    if(/\band\b/i.test(value) && !/\b(?:priority|importance)\b.*\band\b/i.test(value)){
      const parts=value.split(/\band\b/i).map(s=>s.trim()).filter(s=>/\b(?:p[0-5]|priority|urgent|critical|asap|high|important|medium|normal|low|someday)\b/i.test(s));
      if(parts.length===1)value=parts[0];
    }
    value=value.replace(/^bump it to\s+/i,'').replace(/^(?:(?:set|change|use)\s+)?(?:(?:the|its)\s+)?(?:priority|importance)(?:\s+level)?(?:\s+(?:to|is))?\s*:?\s*/i,'')
      .replace(/^this should have priority\s+/i,'');
    if(/^(?:top|highest|maximum) priority$/i.test(value))value='0';
    const number=assistantParseNumberPhrase(value);
    if(number!=null)value=String(number);
    if(/^[+-]?\d/.test(value)&&!/^\d$/.test(value)||/^\d$/.test(value)&&Number(value)>5)return {ok:false,error:'Priority must be 0–5.'};
  }
  if(def.id==='conditionRadiusM')value=assistantFieldStripPrefix(text,/^(?:(?:set|change)\s+)?(?:radius(?: of)?|within)(?:\s+to)?\s+/i);
  if(['dueDate','planByDate','appointmentStartDate','appointmentUntil'].includes(def.id)){
    text=text.replace(/^(?:push|delay|postpone|extend) (?:the |its )?(due date|deadline) (?:back )?(?:by )?/i,'$1 by ')
      .replace(/^(?:(?:move|bring|pull)\s+)?(?:(?:the |its )?(?:due date|deadline)|it)\s+(?:up|earlier)\s+(?:by\s+)?(.+)$/i,'$1 earlier')
      .replace(/^(?:the |its )?(?:due date|deadline)\s+back\s+(?:by\s+)?(.+)$/i,'$1 later')
      .replace(/^(?:give\s+(?:it|this)\s+(?:a\s+)?plan-by date of|(?:the\s+)?planning target date should be|plan this habit by)\s+/i,'')
      .replace(/^(?:run it|let the recurring event run)\s+(?:until|through)\s+/i,'')
      .replace(/^(?:move|set|change)\s+(?:the\s+)?series starting date to\s+/i,'');
    value=assistantFieldStripPrefix(text,/^(?:(?:change|set|move)\s+(?:(?:the|its)\s+)?)?(?:(?:plan(?:ned)?|do|finish(?:ed)?)(?: (?:this|it))? by|(?:plan|do)-by(?: date)?|plan (?:this |it )?for|due(?: date| day)?(?: on)?|deadline(?: date)?|on|by|until|through|start(?:s|ing)?(?: date| it)?(?: on| from)?|end (?:the )?series on|date)(?:\s+(?:to|on|of|is|should be))?\s*:?\s*/i);
    value=assistantFieldStripPrefix(value,/^(?:(?:set|use)\s+)?(?:(?:a|the)\s+)?(?:hard|strict|firm|soft|flexible)\s+(?:due date|deadline)(?:\s+(?:to|for|on))?\s+/i);
    value=assistantFieldStripPrefix(value,/^for\s+/i);
    if(def.id==='dueDate')value=assistantFieldDeadlineOperand(instructionSource)||value;
    if(['appointmentStartDate','appointmentUntil'].includes(def.id)){
      const conventional=value;
      value=assistantFieldDialogue(text).text;
      value=assistantFieldStripPrefix(value,/^(?:(?:set|change|move)\s+)?(?:the\s+)?(?:(?:event\s+)?series\s+|recurrence\s+)?(?:start (?:date|day)|end date|cutoff date|first date of the series|last date for repeats)(?:\s+(?:to|is|should be))?\s+(?:now\s+)?/i);
      value=assistantFieldStripPrefix(value,/^(?:move|push|shift|postpone|reschedule|change)(?:\s+(?:it|this|that|the\s+(?:event|lesson|class|meeting)))?(?:\s+back)?\s+to\s+/i);
      value=value.replace(/\s+at\s+(?:\d{1,2}(?::\d{2})?\s*(?:[ap]m)?|noon|midnight)\b.*$/i,'').trim();
      value=assistantFieldStripPrefix(value,/^(?:(?:begin|start)(?:\s+repeating)?(?:\s+(?:the\s+)?(?:event\s+)?series)?\s+(?:on|from)|(?:the\s+)?series\s+(?:should\s+)?(?:begin\s+on|stop\s+after)|end\s+(?:the\s+)?(?:series|repeating schedule)\s+on)\s+/i);
      value=assistantFieldStripPrefix(value,/^(?:repeat\s+)?(?:until|through)\s+/i);
      value=value.replace(/^use\s+(.+?)\s+as\s+(?:the\s+)?series\s+(?:start|end)\s+date$/i,'$1');
      if(value===assistantFieldDialogue(text).text)value=conventional;
    }
    if(/\bweek\b/i.test(value)&&!/^(?:next week|end of (?:the |this |next )?week)$/i.test(value)&&assistantCalendarOffset(value,session.now)==null)return {ok:false,error:'Which exact date should I use? Please give a date such as 2027-01-07.'};
  }
  if(['dueTime','appointmentStartMinute','exceptionTime'].includes(def.id)){
    text=text.replace(/^(?:give this occurrence a start time of|change the time on this date only to|start the whole series at|move this date to)\s+/i,'')
      .replace(/^use\s+(.+?)\s+for the event start$/i,'$1').replace(/\s+(?:for this (?:date|occurrence)|on this date only)$/i,'');
    text=text.replace(/^(?:start|begin)\s+(?:(?:this|the|my)\s+)?(?:task|event|habit)\s+(?:at|to)\s+/i,'');
    value=assistantFieldStripPrefix(text,/^(?:(?:move|shift|set|change)\s+(?:(?:this|the|its|one)\s+)*(?:occurrence|date|start|time)(?:\s+(?:time|clock|to))?|(?:for\s+)?this(?:\s+one)?\s+(?:occurrence|date)(?:\s+only)?\s*[:,]?|occurrence|date|(?:at|start(?:s|ing)?(?:\s+(?:time|clock))?|time))(?:\s+(?:to|at|is|should (?:be|read)))?\s*:?\s*/i);
    value=assistantFieldStripPrefix(value,/^(?:move\s+it\s+to|to)\s+/i);
    value=value.replace(/\s+(?:instead|start(?: time)?)$/i,'').trim();
  }
  if(['emojiBgColor','exceptionColor'].includes(def.id))value=assistantFieldStripPrefix(text,/^(?:(?:use|set|change)\s+)?(?:(?:a|an|the)\s+)?(?:(?:emoji\s+)?(?:background(?:\s+colou?r)?|colou?r)\s*(?:to|as|:)?)?\s*/i).replace(/\s+for\s+(?:the\s+)?(?:card\s+)?background$/i,'').replace(/\s+(?:colou?r|background)$/i,'').trim();
  if(['emojiBgColor','exceptionColor'].includes(def.id)){
    const colorText=text.replace(/\s+(?:on this date only|for this occurrence(?: without recoloring the series)?)$/i,'')
      .replace(/^change this date['’]s\s+/i,'').replace(/^give only this occurrence\s+/i,'give ')
      .replace(/^this one event should have\s+/i,'');
    const colors=Array.from(colorText.matchAll(new RegExp(`\\b(?:${EMOJI_BG_COLOR_TOKENS.join('|')})\\b`,'gi')));
    const rest=colorText.replace(new RegExp(`\\b(?:${EMOJI_BG_COLOR_TOKENS.join('|')})\\b`,'gi'),'')
      .replace(/\b(?:give|make|set|use|change|switch|want|i|a|an|the|its|this|just|one|date|occurrence|item|card|icon|emoji|background|colou?r|colored|coloured|behind|should|be|to|for|on|only|gets|as)\b/gi,'').replace(/[\s:]+/g,'');
    if(colors.length===1&&!rest)value=colors[0][0].toLowerCase();
  }
  if(def.id==='topics'){
    text=assistantFieldNamedOperand(def.id,text)??text;
    text=text.replace(/^(.+?)\s+should be (?:its|the|this item's)\s+(?:topic|tag)$/i,'$1')
      .replace(/^(?:assign|add)\s+(?:it|this|that)\s+to\s+(?:the\s+)?(.+?)\s+(?:topic|category)$/i,'$1')
      .replace(/^label\s+(?:it|this|that)(?:\s+item)?\s+/i,'');
    value=assistantFieldStripPrefix(text,ASSISTANT_FIELD_TEXT_INSTRUCTIONS.topics.prefix).replace(/\s+(?:topic|tag|category)$/i,'');
    if(/\b(?:in|into|under)\s+the\b/i.test(instructionSource))value=value.replace(/^the\s+/i,'');
  }
  if(def.id==='topics')value=assistantFieldStripPrefix(value,/^(?:it|as|to)\s+/i);
  if(def.id==='topics')value=value.replace(/^(['"])([\s\S]*)\1$/,'$2');
  if(def.id==='topics' && (!value || /\p{Extended_Pictographic}|\b(?:minutes?|hours?|priority|emoji|tag it)\b/iu.test(value)))return {ok:false,error:'Name the requested topics.'};
  const booleans=['autoCompleteOnVisit','tapStartsSession','reminderDnd','pinned','breakable','trackValue','hardDue','anywhereAllowed','showWeather','showWeatherAtLocation','allowedTimeFixedStart'];
  if(booleans.includes(def.id) && assistantParseBool(value)==null){
    const polarity=value.replace(def.id==='reminderDnd'?/\bdo not disturb\b/gi:/$^/g,'DND').replace(/\bno (?:shorter|less) than\b/gi,'at least')
      .replace(def.id==='tapStartsSession'?/\bkick off\b/gi:/$^/g,'start')
      .replace(def.id==='trackValue'||def.id==='tapStartsSession'?/\bcheck(?:ed|ing)? (?:it|this|that) off\b/gi:/$^/g,'')
      .replace(def.id==='reminderDnd'?/\b(?:stop|end|quit|disable)\s+(?:silenc\w*|mut\w*|dnd)\b/gi:/$^/g,'off');
    const negative=/\b(?:no|not|never|don.t|disable|off|unpin|unpinned|unbreakable|uninterrupted|continuous|hide|one (?:go|sitting|session|pass)|single (?:go|sitting|session)|all at once|non[ -]?stop|without splitting)\b/i.test(polarity)
      || def.id==='tapStartsSession'&&/\bstop starting\b/i.test(polarity);
    const positive=def.signal?.test(value)||session._fieldSemantic&&/\b(?:enable|include|record|capture|show|allow|keep|use)\b/i.test(value);
    if(positive)value=negative?'false':'true';
    if(def.id==='breakable'&&/\b(?:does not|doesn['’]t|doesnt) need (?:one |an? )?(?:uninterrupted|continuous) session\b/i.test(text))value='true';
    if(def.id==='anywhereAllowed'&&/\bno (?:place|location) restrictions?\b/i.test(text))value='true';
  }
  if(def.id==='durationMinutes' && session.operation==='edit'){
    const operation=assistantFieldDurationOperation(instructionSource);
    if(operation){
      const base=(session._fieldBaseline||assistantFocusMaterialize(session)).durationMinutes;
      const minutes=operation.factor ? base*operation.factor : base+operation.minutes;
      if(session.bulk||!Number.isInteger(minutes)||minutes<1)return {ok:false,invalidRange:true,error:'Please give the final duration in whole minutes, at least one minute.'};
      value=String(minutes);
    }
  }
  if(['places','weatherLocationId'].includes(def.id)){
    if(!assistantFocusMatchCatalog(assistantFocusSettings().locations||[],value).ok)value=assistantFieldNamedOperand(def.id,value)??value;
    value=value.replace(/^(?:(?:this|it)\s+(?:(?:will|should|must|can)\s+(?:only\s+)?be|is)\s+(?:only\s+)?(?:done|held)|(?:i\s+(?:(?:will|can|must|have to)\s+)?(?:only\s+)?)?do\s+(?:it|this)|(?:this|it)\s+(?:will|should|must|can)\s+(?:happen|take place))\s+(?:only\s+)?(?:at|in)\s+/i,'');
    value=value.replace(/^only\s+(?:(?:at|in)\s+)?/i,'').replace(/\s+only[.!?]*$/i,'');
    // Preserve saved names that themselves begin with "Location" or "Place".
    if(!assistantFocusMatchCatalog(assistantFocusSettings().locations||[],value).ok)value=assistantFieldStripPrefix(value,/^(?:(?:restrict|limit)(?:\s+(?:it|this|that))?\s+to\s+(?:the\s+)?|(?:(?:use|add|set|at|in|place|location|venue)(?: (?:the|to))?\s+)+)/i).replace(/\s+(?:as )?(?:the )?(?:place|location)$/i,'').trim();
  }
  // The model often quotes the whole instruction. One saved name among plain
  // framing words is that place; anything else is still asked about.
  if(def.id==='places'&&!assistantFocusMatchCatalog(assistantFocusSettings().locations||[],value).ok)
    value=assistantEverydayFramed(assistantNormText(value).replace(/[.!?]+$/,''),assistantFocusSettings().locations||[],/./,'restrict|limit|keep|allowed|allow|list|only|spot|where|happens?|done|do|always')?.name||value;
  if(def.id==='weatherLocationId'&&/\b(?:show|display)\b[^,;]*\b(?:forecast|weather)\b[^,;]*\bplace\b/i.test(instructionSource))return {ok:false,error:'Should the forecast follow this item’s place, or use a separate weather location?'};
  if(def.id==='weatherProfile')value=assistantFieldStripPrefix(value,/^(?:(?:use|apply|pick|assign)\s+(?:the\s+)?|weather profile\s+|profile\s+)/i)
    .replace(/\s+for this item's weather profile$/i,'').replace(/\s+(?:weather profile|weather|profile)(?: to it)?$/i,'').trim();
  if(def.id==='weatherProfile'&&!assistantFocusMatchCatalog(assistantFocusSettings().weatherProfiles||[],value).ok)value=assistantFieldStripPrefix(value,/^(?:(?:use|apply|pick|assign|set|change)\s+(?:the\s+)?)?(?:weather\s+)?profile\s+(?:(?:to|is|should be)\s+)?/i);
  if(def.id==='weatherProfile'&&!assistantFocusMatchCatalog(assistantFocusSettings().weatherProfiles||[],value).ok)value=assistantFieldNamedOperand(def.id,text)??value;
  if(def.id==='weatherProfile'&&!assistantFocusMatchCatalog(assistantFocusSettings().weatherProfiles||[],value).ok)
    value=assistantEverydayFramed(assistantNormText(value).replace(/[.!?]+$/,''),assistantFocusSettings().weatherProfiles||[],/./,'weather|profile|preset|rules?|conditions')?.name||value;
  if(def.id==='weatherLocationId'){
    value=assistantFieldStripPrefix(text,/^(?:(?:show|use|set)\s+(?:the\s+)?)?(?:weather\s+)?(?:forecast|weather)\s+(?:for|at|in)\s+/i);
    value=assistantFieldStripPrefix(value,/^use\s+(?:the\s+)?/i).replace(/\s+for\s+(?:the\s+)?(?:forecast|weather)$/i,'');
    value=value.replace(/^(?:the\s+)?weather forecast should come from\s+/i,'')
      .replace(/^choose\s+(.+?)\s+as the forecast location$/i,'$1')
      .replace(/^show\s+(.+?)['’]s weather forecast$/i,'$1')
      .replace(/^set the weather source location to\s+/i,'');
    if(!assistantFocusMatchCatalog(assistantFocusSettings().locations||[],value).ok)value=assistantFieldNamedOperand(def.id,text)??value;
  }
  if(def.id==='locationPrefs'){
    if(/\b(?:not|never|don.t|without|except|or)\b/i.test(value))return {ok:false,error:'Specify the place preference to use, or clear it.'};
    const preference=assistantFieldPlacePreferenceOperand(value);
    if(preference){
      const parsed=assistantFocusNormalize(def.id,preference.rows,session);
      return parsed.ok?{ok:true,changes:[{field:def.id,...parsed}],preferencePatch:parsed.preferencePatch}:{...parsed,preferenceLevel:preference.level};
    }
    value=assistantFieldDialogue(value).text.replace(/^i would rather (?:do (?:this|it) )?(?:at|in)\s+/i,'prefer ')
      .replace(/^(.+?)\s+is my preferred (?:place|location)$/i,'prefer $1')
      .replace(/^give\s+(.+?)\s+a\s+(high|low|little)\s+(?:place|location|loction) preference$/i,'$2 $1')
      .replace(/^(.+?)\s+would be the best (?:place|location)(?: for (?:this|it))?$/i,'prefer $1')
      .replace(/^favou?r\s+(?:doing (?:it|this)\s+)?(?:at|in)\s+/i,'prefer ')
      .replace(/\s+works? best(?: for me)?$/i,'').replace(/^the\s+/i,'');
  }
  if(def.id==='snoozedUntil'){
    value=assistantFieldStripPrefix(value,/^(?:snooze|hide|push|pause|postpone|delay)(?:\s+showing)?(?:\s+(?:it|this|that))?(?:\s+(?:task|habit|item))?(?:\s+(?:back|out))?(?:\s+(?:until|to|for|by))?\s+/i);
    value=assistantFieldStripPrefix(value,/^(?:bring\s+(?:it|this|that)\s+back|put\s+(?:it|this|that)(?:\s+(?:task|habit|item))?\s+on\s+hold\s+(?:until|for)|(?:do not|don['’]t)\s+show\s+(?:it|this|that)(?:\s+again)?\s+(?:until|for)|pause\s+showing\s+(?:it|this|that)\s+(?:until|for))\s+/i);
  }
  if(def.id==='appointmentStartDate')value=value.replace(/^(?:the\s+)?series\s+starts?\s+(?:on|from)\s+/i,'').replace(/\s+now$/i,'');
  if(def.id==='sharedDisplay'&&/\b(?:show|appear|visible|display|visibility)\b/i.test(text)&&!/\b(?:view|complete|mark|hidden|hide|off|not|never|don.t)\b/i.test(text)){
    // Showing an existing item preserves its current completion permission.
    value=assistantFocusMaterialize(session).allowSharedDisplayCompletion?'complete':'view';
  }
  if(ASSISTANT_FIELD_QUANTITIES[def.id]){
    const quantity=assistantFieldQuantity(def,text);if(!quantity.ok)return quantity;
    value=quantity.value;
  }
  if(def.id==='autoMarkMinutes')value=value.replace(/\b(?:logged|tracked)\s+(?=(?:minutes?|mins?|hours?|hrs?)\b)/gi,'');
  if(!ASSISTANT_FIELD_LITERAL_VALUES.has(def.id))value=assistantFieldDialogue(value).text;
  if(!String(value).trim())return {ok:false,error:`What value should I use for ${def.label.toLowerCase()}?`};
  const lengthField=ASSISTANT_FIELD_LENGTHS.has(def.id);
  if(lengthField){
    if(def.id==='minChunkMinutes')value=value.replace(/^(?:do not|don['’]t) split (?:it|this) into pieces shorter than\s+/i,'at least ');
    const restriction=value.replace(/\bno (?:shorter|less) than\b/gi,'at least');
    if(/\b(?:no|not|never|don.t|without|except)\b/i.test(restriction))return {ok:false,error:'Specify the length to use, or explicitly clear this setting.'};
    if(/(?<!\w)[-+−]\s*(?:\d|[a-z])|\b(?:minus|negative|or)\b/i.test(value))return {ok:false,error:'Specify one non-negative length, including its unit.'};
    const normalized=assistantNormalizeDurationText(value),hits=assistantDurationHitsFromNormalized(normalized);
    const joined=hits.length===2 && hits[0].unit==='h' && hits[1].unit==='m'
      && /^[\s,]*(?:and[\s,]*)?$/.test(normalized.slice(hits[0].end,hits[1].index));
    if(hits.length>1&&!joined)return {ok:false,error:'There is more than one length in that instruction.'};
  }
  const parsed=assistantFocusNormalize(def.id,value,{...session,_fieldLiteral:literal?.id===def.id&&ASSISTANT_FIELD_LITERAL_VALUES.has(def.id)});
  if(def.id==='places'){
    const policy=assistantFieldAnywherePolicy(instructionSource);
    const placeOnly=session.kind!=='event' && (policy===false || policy==null && session.unresolved?.some(row=>row.field==='places'&&row.placeOnly));
    if(!parsed.ok)return {...parsed,placeOnly};
    if(placeOnly && parsed.op!=='clear')return {ok:true,changes:[{field:def.id,...parsed},{field:'anywhereAllowed',op:'set',value:false}]};
  }
  const length=lengthField?assistantParseDuration(value):null;
  if(def.id==='autoMarkMinutes'&&parsed.ok&&parsed.op==='clear'&&!/\b(?:manual|off|none|clear|disable)\b/i.test(value))return {ok:false,error:'Specify a completion length, or choose manual completion.'};
  if(length!=null&&parsed.ok&&parsed.op==='set'&&parsed.value!==length)return {ok:false,error:`That length is outside the supported range for ${def.label.toLowerCase()}.`};
  const mergeWeatherRules=def.id==='weatherRules'&&parsed.ok&&session.operation==='edit'
    &&/\b(?:also|add|plus|change|update|adjust)\b/i.test(instructionSource);
  return parsed.ok ? {ok:true,changes:[{field:def.id,...parsed}],preferencePatch:parsed.preferencePatch,mergeWeatherRules} : parsed;
}

function assistantFieldIsParseFailure(result){
  if(!result || result.ok||result.invalidRange)return false;
  if(result.choices && result.choices.length)return false;
  const msg = String(result.error || '');
  if(/\b(?:outside the supported range|must be \d|from \d+ to \d+|conflicting|more than one|positive restriction|non-negative|unchanged|available for habits|doesn’t apply|not editable|cannot slip)\b/i.test(msg))return false;
  return true;
}

async function assistantFieldExtract(state,row,extract){
  const def=row.def,session=state.session;
  const guidedField=Boolean(state.guide&&state.guide.id===row.id);
  const guided=guidedField&&!state.guide.rest&&row.required;
  if(guidedField&&state.guide.rest){
    const span=assistantGuideSpan(row.request||state.request,state.guide);
    if(span)row.spans=[span];
  }
  const normalizeContext={...session,_fieldBaseline:row.baseline,_fieldSemantic:row.semantic===true};
  if(row.spans.length>12)return {status:row.required?'needs_input':'not_mentioned',error:`There are many instructions for ${def.label.toLowerCase()}. Please clarify this setting.`};
  const values=[],invalid=[];
  const history=assistantFieldHistory(state,row);
  let preserved=false;
  for(const span of row.spans){
    const evidence=def.id==='name'&&guidedField?row.request:span.context||span.text;
    if(!assistantFieldRelevant(def,evidence))continue;
    const referenceOnly=(guided&&history.choices.length)||(history.choices.length&&!assistantFieldNormalize(def,span.text,normalizeContext).ok);
    if(!referenceOnly && !row.required && !assistantFieldSpanExecutable(def, row, evidence, session, guidedField))continue;
    const modelSpan=referenceOnly?history.choices[0]:span;
    const modelSources=referenceOnly?history.choices.slice(1):[];
    const spanBudget=Math.min(768,Math.max(128,Math.ceil(String(modelSpan.text||'').length/2)+128));
    const call=await assistantFocusModel(session,{family:def.family,jobId:row.id,revision:state.revision,maxNewTokens:spanBudget,
      system:`${assistantFocusSystem(session)} Read only ${def.label}: ${def.hint} ${guidedField&&state.guide.rest?`The user explicitly selected ${def.label}; this excerpt is its requested value.`:'Leave empty when the excerpt does not request this setting.'} ${referenceOnly?`Copy exact words from the selected earlier user evidence. Current instruction: ${span.context||span.text}. Do not extract the reference wording itself.`:history.context}`,
      context:history.context,
      request:assistantFocusRequestLine(def.key,referenceOnly?history.choices.map(source=>source.text).join('; '):span.text),tool:assistantFieldTool(def,modelSpan,modelSources)},extract);
    if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    const calls=[...(call.raw.function_calls||[]),...(call.raw.suppressed_calls||[])];
    for(const result of calls){
      if(result.name && result.name!==def.key)continue;
      const args=typeof result.arguments==='string'?JSON.parse(result.arguments):result.arguments||{};
      const text=String(args[def.key]||'').trim();
      if(!text)continue;
      // Enforce the evidence enum again on the host. A shortened reply can
      // drop a negation, preference or endpoint even when its words are grounded.
      const selected=text===span.text?{...span,request:row.request}:history.choices.find(source=>source.text===text);
      if(!selected || selected.request.slice(selected.start,selected.end)!==selected.text)continue;
      if(/\b(?:keep (?:the )?(?:current|existing|same)|preserve|unchanged|don.t change|do not change|leave.+(?:alone|same|as is))\b/i.test(text)){preserved=true;continue;}
      // A concrete new value cannot be replaced by a historical one. History
      // helps resolve an actual reference, not override the latest correction.
      if(selected.request!==row.request && !guided && assistantFieldNormalize(def,span.text,normalizeContext).ok)continue;
      const selectedEvidence=def.id==='name'&&guidedField?selected.request:selected.context||selected.text;
      if(selected.request===row.request && !guidedField && !row.semantic && !['name','frequency','durationMinutes','dueDate','dueTime','appointmentStartDate','appointmentStartMinute','places','weatherProfile'].includes(def.id) && !assistantFieldMentioned(def,selectedEvidence) && !session.unresolved.some(issue=>issue.field===def.id))continue;
      if(def.id==='kind' && !guidedField && !ASSISTANT_FIELD_SIGNALS.kind.test(selectedEvidence))continue;
      if(def.id==='name' && !guidedField && (session.operation==='edit'||assistantFocusMaterialize(session).name) && !ASSISTANT_FIELD_SIGNALS.name.test(selectedEvidence))continue;
      if(!assistantFieldRelevant(def,selectedEvidence))continue;
      if(def.id==='places'&&!guidedField&&!assistantFieldMentioned(def,selectedEvidence)&&!session.unresolved.some(issue=>issue.field==='places'))continue;

      if(def.id==='preferredWeekdays' || def.id==='preferredWindow' || def.id==='preferredMonthDays' || def.id==='preferredOrdinalWeekdays'){
        if(!assistantFieldPreference(selectedEvidence) && !guidedField)continue;
      }
      // An explicit Name guide grants naming permission. Retain that label as
      // context so a literal title such as "Every day" stays a title.
      const parsed=assistantFieldNormalize(def,text,{...normalizeContext,_fieldSource:selectedEvidence});
      if(!parsed.ok)invalid.push(parsed);
      if(parsed.ok)values.push({changes:parsed.changes,collectionEdit:parsed.collectionEdit,preferencePatch:parsed.preferencePatch,mergeWeatherRules:parsed.mergeWeatherRules,source:text,span:selected,instructionSpan:span,
        uncertain:call.confidence==null||call.confidence<0.7||Boolean(call.raw.suppressed_calls?.includes(result)),
        suppressed:Boolean(call.raw.suppressed_calls?.includes(result))});
    }
  }
  // Several add/remove clauses are one ordered list edit, not competing full
  // assignments. Every operand must have its own accepted model evidence.
  if(['places','topics'].includes(def.id)&&row.spans.some(span=>assistantFieldCollectionOperand(def.id,span.text))){
    const before=(row.baseline[def.id==='places'?'locationIds':'topics']||[]).slice();
    let combined=before;
    const edits = [];
    for(const span of row.spans){
      const value=values.find(value=>value.instructionSpan===span);
      if(!value?.collectionEdit)continue;
      const edit=value.collectionEdit;
      edits.push(edit);
      combined=edit.op==='add'?[...new Set(combined.concat(edit.ids))]:combined.filter(id=>!edit.ids.includes(id));
    }
    if(invalid.length)return {status:'needs_input',...invalid[0],selection:combined};
    if(values.length!==row.spans.length)return {status:'needs_input',error:`I couldn’t confirm every list change. Choose the final ${def.label.toLowerCase()} for this item.`,selection:combined};
    if(values.every(value=>value.collectionEdit))return {status:'extracted',...values[0],
      source:values.map(value=>value.source).join('; '),
      uncertain:values.some(value=>value.uncertain),suppressed:values.some(value=>value.suppressed),
      changes:[{field:def.id,op:combined.length?'set':'clear',value:combined.length?combined:null,collectionEdits:edits}]};
  }
  let unique=values.filter((v,i)=>!values.slice(0,i).some(other=>JSON.stringify(v.changes)===JSON.stringify(other.changes)));
  // When a broad qualitative day-part ("at night only", "in the morning") is
  // accompanied by a compatible explicit clock/anchor window ("After 8 PM till
  // 12", "7am to 9am"), the explicit window refines the day-part rather than
  // contradicting it. Incompatible combinations ("in the morning" + "8pm to 10pm")
  // and competing explicit windows still conflict and ask.
  if(['allowedWindow','preferredWindow'].includes(def.id) && unique.length > 1){
    const isBroadDayPart = v => {
      const src = assistantNormText(v.source || '').replace(/\s+only$/,'').trim();
      return !/\d/.test(src) && !new RegExp(`\\b(?:${ASSISTANT_ANCHOR_WORD}|noon|midday|midnight|before|after|between|from)\\b`).test(src)
        && /\b(?:mornings?|afternoons?|evenings?|night(?:time|s)?|overnight)\b/.test(src);
    };
    const windowsOverlap = (broadWin, specWin) => {
      if(!broadWin || !specWin)return false;
      const toSegs = w => {
        const s = w.start?.kind === 'clock' ? w.start.minutes : (w.start?.kind === 'unset' ? 0 : null);
        const e = w.end?.kind === 'clock' ? w.end.minutes : (w.end?.kind === 'unset' ? 1440 : null);
        if(s == null || e == null)return null;
        if(e === 0 && s > 0)return [[s, 1440]];
        return e > s ? [[s, e]] : [[s, 1440], [0, e]];
      };
      const a = toSegs(broadWin), b = toSegs(specWin);
      if(a && b)return a.some(([s1,e1]) => b.some(([s2,e2]) => Math.max(s1,s2) < Math.min(e1,e2)));
      // Anchor-based specific window: verify qualitative day-part compatibility.
      const anchorOf = w => (w.start?.anchor || w.end?.anchor || '');
      const anchor = anchorOf(specWin);
      const bStart = broadWin.start?.minutes;
      if(!anchor || bStart == null)return false;
      if(bStart === 360)return ['fajr','sunrise'].includes(anchor);
      if(bStart === 720)return ['dhuhr','asr'].includes(anchor);
      return ['maghrib','isha','sunrise'].includes(anchor);
    };
    const broad = unique.filter(isBroadDayPart);
    const specific = unique.filter(v => !isBroadDayPart(v));
    if(broad.length && specific.length === 1){
      const specWin = specific[0].changes?.[0]?.value;
      if(broad.every(b => windowsOverlap(b.changes?.[0]?.value, specWin))){
        unique = [{...specific[0], refinedSpans: broad.map(b => b.instructionSpan).filter(Boolean)}];
      }
    }
  }
  // One readable excerpt must not hide another unreadable instruction for
  // the same requested setting. Keep the question until every part validates.
  if((row.required||row.semantic)&&invalid.length)return {status:'needs_input',...invalid[0],parseFailure:assistantFieldIsParseFailure(invalid[0])};
  if(unique.length>1)return {status:'needs_input',error:`I found conflicting values for ${def.label.toLowerCase()}. Which should I use?`};
  if(unique.length)return {status:'extracted',...unique[0]};
  if(history.ambiguous)return {status:'needs_input',error:`Which earlier value for ${def.label.toLowerCase()} should I use? Please repeat it or specify the first or last value.`};
  const choices=invalid.find(result=>result.choices?.length);
  if(choices)return {status:'needs_input',error:choices.error,choices:choices.choices};
  if(row.required&&invalid.length)return {status:'needs_input',error:invalid[0].error,parseFailure:assistantFieldIsParseFailure(invalid[0])};
  return {status:row.required&&!preserved?'needs_input':'not_mentioned',preserved,unextracted:Boolean(row.required&&!preserved),error:`Please specify ${def.label.toLowerCase()}; I couldn’t extract it reliably.`};
}

function assistantFieldDependencies(row,state){
  const order=['kind','habitKind','repeatMode'];
  const own=order.indexOf(row.id);
  const controls=own>=0?order.slice(0,own):order.slice();
  if(row.id==='minChunkMinutes')controls.push('breakable');
  if(row.id==='weatherRules')controls.push('weatherProfile');
  if(row.id==='scheduleOptions')controls.push('places','weatherRules','weatherProfile');
  return state.jobs.filter(job=>job!==row&&controls.includes(job.id)&&!['superseded','not_mentioned','staged'].includes(job.status) && !state.session.changes.some(c=>job.def?.fields.includes(c.field)&&c.origin==='correction'));
}

function assistantFieldMerge(state,row,result){
  assistantFocusEnsure(state.session,state.revision);
  // Discovery can add a grounded semantic nomination while an embedding-only
  // read is in flight. Discard that earlier result and read the exact clause;
  // a completed decline must not swallow a later required instruction.
  if(row.refreshSpans){row.spans=row.refreshSpans;row.refreshSpans=null;row.result=null;row.status='queued';return;}
  const session=state.session;
  if(result.status!=='extracted'){
    row.status=result.status;row.preserved=Boolean(result.preserved);row.unextracted=Boolean(result.unextracted);row.parseFailure=Boolean(result.parseFailure);
    if(row.preserved)session.unresolved=session.unresolved.filter(issue=>!row.def.fields.includes(issue.field)&&issue.field!==row.id);
    if(result.status==='needs_input')assistantFocusUnresolve(session,{field:row.id==='frequency'?'timesPerPeriod':row.id,family:row.family,question:result.error,choices:result.choices||[],selection:result.selection,placeOnly:result.placeOnly,preferenceLevel:result.preferenceLevel,...(result.unextracted?{genericFallback:true}:{}),...(result.parseFailure?{parseFailure:true}:{})});
    return;
  }
  const dependencies=assistantFieldDependencies(row,state);
  if(dependencies.length){row.status='waiting';row.result=result;return;}
  const context={...session,currentRequest:result.span.request||row.request};
  const applicable=result.changes.every(change=>assistantFocusFieldApplies(change.field,assistantFocusState(session,assistantFocusMaterialize(session))));
  if(!applicable && !row.required){row.status='not_mentioned';return;}
  if(!applicable){row.status='needs_input';assistantFocusUnresolve(session,{field:row.id,family:row.family,question:`${row.def.label} doesn’t apply to this item’s current settings.`});return;}
  for(const change of result.changes){
    // Sibling place edits may have removed an old ranking since this job's
    // snapshot. Merge only explicitly requested preferences into the live draft.
    if(change.field==='locationPrefs'&&result.preferencePatch){
      change.value={...assistantFocusMaterialize(session).locationPrefs,...result.preferencePatch};
      change.preferencePatch=result.preferencePatch;
    }
    if(change.field==='weatherRules')assistantFocusStageWeatherRules(session,change.value,Boolean(result.mergeWeatherRules));
    if(change.field==='topics'){
      const known=new Set((assistantFocusSettings().topics||[]).map(t=>t.toLowerCase()));
      session.dependencies.topics=(change.value||[]).filter(t=>!known.has(t.toLowerCase()));
    }
    if(!assistantFocusStageParsed(context,change.field,{...change,ok:true},result.source,result.uncertain?0:1,false))continue;
    session.changes=context.changes;session.unresolved=context.unresolved;
    session.interpretationApproved=null;session.savedFingerprint='';
  }
  row.status='staged';row.fields=result.changes.map(c=>c.field);row.source=result.source;row.proposal=result;
  const span={...result.span,requestIndex:result.span.requestIndex??session.requests.lastIndexOf(row.request)};
  session.fieldEvidence ||= [];
  if(!session.fieldEvidence.some(e=>e.id===row.id&&e.span.requestIndex===span.requestIndex&&e.span.start===span.start&&e.span.end===span.end))session.fieldEvidence.push({id:row.id,span});
  session.unresolved=session.unresolved.filter(r=>!row.def.fields.includes(r.field)&&!row.fields.includes(r.field)&&r.field!==row.id);
  row.result=null;
}

async function assistantFieldCoverage(state,extract){
  const session=state.session;
  const staged=state.jobs.filter(j=>j.status==='staged').map(j=>`${j.def?.label||j.family}: ${j.proposal?.instructionSpan?.text||j.source||''}`).join('; ');
  for(const context of assistantFieldInferenceContexts(state)){
    const spec={family:'completeness',revision:state.revision,maxNewTokens:256,
      system:`Already extracted: ${staged.slice(0,1400)||'nothing'}. Find a missing setting and its exact words. Leave missing empty if complete.`,
      request:assistantFocusRequestLine('missing',context),tool:assistantFocusPackTool('missing','Extract the missing record.',{missing:{type:'string',description:'family: exact missing instruction, or empty'}},['missing'])};
    let call=await assistantFocusModel(session,spec,extract);
    if(/token budget|truncated/i.test(call.raw._needleIssue||'')){
      // A free-form completeness reply can repeat until decoding exhausts its
      // budget. Retry once with a closed menu of original clauses and groups.
      // Routing still cannot stage a value; the field extractor validates it.
      const choices=state.spans.filter(span=>assistantFocusPhraseIn(context,span.text)).flatMap(span=>
        [...new Set(state.catalog.filter(def=>assistantFieldApplicable(def,session)&&assistantFieldRelevant(def,span.text)).map(def=>def.family))]
          .map(family=>`${family}: ${span.text}`));
      call=await assistantFocusModel(session,{...spec,tool:assistantFocusPackTool('missing','Select a missing instruction, or empty.',{missing:{type:'string',enum:['',...choices]}},['missing'])},extract);
    }
    assistantFocusEnsure(session,state.revision);
    if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
    const found=assistantFocusGroupsFromCall(session,call);assistantFocusBlockOutside(session,found.outside);
    for(const row of found.families){
      const defs=state.catalog.filter(d=>d.family===row.family&&assistantFieldApplicable(d,session));
      const hits=defs.filter(d=>assistantFieldMentioned(d,row.phrase)&&assistantFieldRelevant(d,row.phrase));
      const targets=hits.length?hits:defs;
      // Discovery of a group is not proof that each sibling was requested.
      // Keep a coverage obligation for the original phrase, instead of making
      // every field in an uncertain group a required extraction.
      (state.coverageRequests ||= []).push(row);
      if(!hits.length)continue;
      for(const def of targets){
        const existing=state.jobs.find(j=>j.id===def.id&&j.request===state.request);
        if(!existing)assistantFieldEnqueue(state,def.id,hits.length?'coverage':'discovery');
      }
    }
  }
}

// Account for source clauses, not the family's routing label. A guessed group
// cannot create a second obligation for an instruction already read correctly.
function assistantFieldClause(state,phrase){
  const start=state.request.toLowerCase().indexOf(phrase.toLowerCase());
  return state.spans.find(span=>span.start<=start&&span.end>=start+phrase.length)?.text||phrase;
}

function assistantFieldCovered(state,row){
  if((state.unavailableSpans||[]).some(span=>assistantFocusPhraseIn(span.text,row.phrase)))return true;
  const context=assistantFieldClause(state,row.phrase);
  const defs=state.catalog.filter(def=>assistantFieldApplicable(def,state.session)
    &&assistantFieldMentioned(def,context)&&assistantFieldRelevant(def,context)
    &&state.jobs.some(job=>job.id===def.id&&job.request===state.request&&job.required));
  const jobs=state.jobs.filter(job=>job.request===state.request&&(job.proposal&&job.status==='staged'||job.preserved));
  const equivalent=job=>!job.def||!job.proposal?[]:job.spans.filter(span=>{
    if(!assistantFieldMentioned(job.def,span.context||span.text))return false;
    const parsed=assistantFieldNormalize(job.def,span.text,{...state.session,_fieldBaseline:job.baseline,_fieldSource:span.context||span.text});
    return parsed.ok&&JSON.stringify(parsed.changes)===JSON.stringify(job.proposal.changes);
  }).map(span=>span.context||span.text);
  const contains=(left,right)=>{
    if(assistantFocusPhraseIn(left,right)||assistantFocusPhraseIn(right,left))return true;
    const a=assistantFieldDialogue(left).text,b=assistantFieldDialogue(right).text;
    return Boolean(a&&b&&(assistantFocusPhraseIn(a,b)||assistantFocusPhraseIn(b,a)));
  };
  const covers=job=>[job.source,job.proposal?.instructionSpan?.text,job.proposal?.instructionSpan?.context,...(job.proposal?.refinedSpans||[]).flatMap(span=>[span.text,span.context]),...equivalent(job),...(job.preserved?job.spans.map(span=>span.context||span.text):[])]
    .some(source=>source&&contains(row.phrase,source));
  return defs.length?defs.every(def=>jobs.some(job=>job.id===def.id&&covers(job))):jobs.some(covers);
}

async function assistantFieldFallback(state,extract,opts){
  // Finish explicit/embedding reads before routing unknown clauses. Otherwise
  // a speculative sibling can block an ordinary, already understood edit.
  const pending=[...(state.coverageRequests||[])];
  for(const span of state.spans){
    const phrase=span.text;
    if(/^(?:hi|hello|hey|thanks|thank you|please|okay|ok|um|actually|instead)[.!?]*$/i.test(phrase)
      ||/^(?:I(?:'m| am) editing (?:this|the) item|everything else (?:should )?stay(?:s)? (?:as it is|the same)|(?:keep|leave) (?:everything|anything) else (?:unchanged|as is|alone))[.!?]*$/i.test(phrase))continue;
    if(!pending.some(row=>assistantFocusPhraseIn(row.phrase,phrase)))pending.push({phrase});
  }
  for(const row of pending){
    if(assistantFieldCovered(state,row))continue;
    // A declared but invalid setting already has a precise question. Never
    // reinterpret that value through a different field's permissive parser.
    if(state.jobs.some(job=>job.required&&job.status==='needs_input'&&job.spans?.some(span=>
      assistantFocusPhraseIn(row.phrase,span.context||span.text)||assistantFocusPhraseIn(span.context||span.text,row.phrase))))continue;
    let family=row.family;
    if(!family){
      const families=[...new Set(state.catalog.filter(def=>assistantFieldApplicable(def,state.session)&&assistantFieldRelevant(def,row.phrase)).map(def=>def.family))];
      const call=await assistantFocusModel(state.session,{family:'family-routing',revision:state.revision,maxNewTokens:128,
        system:`Select the setting group requested by this clause. Choose conversation only for background or thanks without an edit; empty means the instruction is unclear. ${families.map(id=>`${id}: ${ASSISTANT_FOCUS_GROUP_HINTS[id]}`).join('; ')}`,
        request:assistantFocusRequestLine('family',row.phrase),tool:assistantFocusPackTool('family','Select a setting group.',{family:{type:'string',enum:[...families,'conversation','']}},['family'])},extract);
      assistantFocusEnsure(state.session,state.revision);
      if(call.raw._needleIssue)throw new Error(call.raw._needleIssue);
      if(call.args.family==='conversation')continue;
      family=families.includes(call.args.family)?call.args.family:null;
    }
    if(!family){
      if(!(state.session.unresolved||[]).some(item=>item.field==='guidance'&&item.phrase===row.phrase)){
        const choices=assistantGuidanceChoices(state.session,row.phrase);
        if(choices.length)assistantFocusAskGuidance(state.session,row.phrase,`Which setting should change in “${row.phrase}”?`,choices.length<=1?{genericFallback:true}:null);
        else assistantFocusUnresolve(state.session,{field:'request',family:'request',phrase:row.phrase,genericFallback:true,question:`Which setting should change in “${row.phrase}”? Pick a setting, then add its value.`});
      }
      continue;
    }
    const nomination={family,phrase:row.phrase};
    await assistantFieldRoute(state,nomination,state.catalog.filter(def=>def.family===family&&assistantFieldApplicable(def,state.session)),extract);
    await assistantFieldSchedule(state,extract,opts);
  }
}

function assistantFieldReportProgress(state, opts, phase, step){
  const open = ['queued','running','waiting','retryable_failed'];
  state.session.pendingFamilies = state.jobs.filter(job => open.includes(job.status)).map(job => job.def?.label || job.family);
  if(opts.onProgress)opts.onProgress({phase, step:step || state.session.pendingFamilies[0] || '', pending:state.session.pendingFamilies.slice()});
}

async function assistantFieldSchedule(state,extract,opts){
  const active=new Set();
  const stepLabel=job=>{
    if(!job)return '';
    if(job.def && job.def.label)return `Checking ${job.def.label}`;
    if(job.id === '$discover')return 'Scanning request';
    if(job.id === '$retrieve')return 'Finding related settings';
    if(job.id === '$coverage')return 'Double-checking coverage';
    if(job.id === '$scope')return 'Checking which dates';
    return '';
  };
  const launch=job=>{
    job.status='running';
    const label=stepLabel(job);
    if(label && typeof assistantFocusThinkStep === 'function'){
      assistantFocusThinkStep(state.session, `job:${job.id}`, label, {status:'active', engine:'needle'});
    }
    assistantFieldReportProgress(state, opts, 'think', job.def?.label || job.family);
    const task=(async()=>{
      try{
        for(let attempt=0;attempt<2;attempt++){
          job.attempts++;
          try{
            if(job.id==='$discover'){await assistantFieldDiscover(state,extract);job.status='staged';}
            else if(job.id==='$scope'){await assistantFieldScope(state,extract);job.status='staged';}
            else if(job.id==='$retrieve'){await assistantFieldRetrieve(state,opts.rank || (payload=>assistantNeedleFocusRequest(payload,'rankFields')));job.status='staged';}
            else if(job.id==='$coverage'){await assistantFieldCoverage(state,extract);job.status='staged';}
            else if(job.id==='$fallback'){await assistantFieldFallback(state,extract,opts);job.status='staged';}
            else {const result=await assistantFieldExtract(state,job,extract);assistantFieldMerge(state,job,result);}
            break;
          }catch(error){
            assistantFocusEnsure(state.session,state.revision);
            job.error=String(error.message||error);
            state.session.trace.push({family:job.family,jobId:job.id,error:job.error,attempt:job.attempts});
            // A deterministic decoding error needs new wording, not an
            // unbounded Continue loop over the identical source/schema.
            if(/malformed function_calls JSON/i.test(job.error)||error instanceof SyntaxError){
              const required=job.required||job.id.startsWith('$');
              job.status=required?'needs_input':'not_mentioned';
              job.unextracted=Boolean(required);
              if(required)assistantFocusUnresolve(state.session,{field:job.def?.id||'request',family:job.def?.family||'request',genericFallback:true,question:job.def?`Please rephrase ${job.def.label.toLowerCase()}; I couldn’t read that wording reliably.`:'Please rephrase the request; I couldn’t read all its settings reliably.'});
              break;
            }
            if(!attempt && /stopped unexpectedly|took too long|runtime failed|memory|allocation|out of bounds/i.test(job.error))continue;
            job.status='retryable_failed';break;
          }
        }
      }finally{
        active.delete(task);
      }
      assistantFocusEnsure(state.session,state.revision);
      for(const waiting of state.jobs.filter(j=>j.status==='waiting')){
        if(!assistantFieldDependencies(waiting,state).length)assistantFieldMerge(state,waiting,waiting.result);
      }
      if(label && typeof assistantFocusThinkStep === 'function'){
        if(job.def){
          if(job.proposal)assistantFocusThinkStep(state.session, `job:${job.id}`, `Read ${job.def.label}`, {status:'done', detail:'staged', engine:'needle'});
          else if(job.status === 'needs_input')assistantFocusThinkStep(state.session, `job:${job.id}`, `Read ${job.def.label}`, {status:'done', detail:job.parseFailure ? 'needs clearer wording' : 'needs detail', engine:'needle'});
          else if(typeof assistantFocusThinkDrop === 'function')assistantFocusThinkDrop(state.session, `job:${job.id}`);
        }else{
          assistantFocusThinkStep(state.session, `job:${job.id}`, label, {status:'done', engine:'needle'});
        }
      }
      const activeJob = state.jobs.find(row => row.status === 'running');
      assistantFieldReportProgress(state, opts, 'staged', activeJob && (activeJob.def?.label || activeJob.family) || job.def?.label || job.family);
    })();
    active.add(task);return task;
  };
  while(true){
    assistantFocusEnsure(state.session,state.revision);
    while(active.size<3){
      const next=state.jobs.find(j=>j.status==='queued');if(!next)break;launch(next);
    }
    if(!active.size)break;
    await Promise.race(active);
  }
}

// Resolve short replies only against one unambiguous setting. Keep explicit
// instructions and mixed requests in the ordinary evidence pipeline.
function assistantFocusResolveReply(session,request){
  if(session.operation!=='edit'||session.bulk)return request;
  const text=request.replace(/[.!?]+$/,'').trim();
  const pending=session.unresolved.filter(row=>!row.notice&&!row.genericFallback);
  const last=session._fieldState;
  const fields=last?[...new Set(last.jobs.filter(j=>j.request===last.request&&j.proposal).map(j=>j.id))]
    :session.changes.map(c=>c.field);
  const prior=session.answer?session.answer.field:pending.length?pending.length===1&&pending[0].field
    :fields.length===1&&!session.itemActions?.length&&fields[0];
  if(session.kind==='habit'&&/^only (?:weekends|weekdays) instead$/i.test(text)
    && (last?/^(?:every|each) (?:weekday|weekend)s?$/i.test(last.request):
      fields.includes('allowedWeekdays')&&fields.includes('timesPerPeriod')&&fields.includes('periodDays')))
    return /weekends/i.test(text)?'Every Saturday and Sunday':'Every weekday';
  if(prior==='priority'){
    const number=text.match(/^(?:(?:actually|no|instead)[, ]+|(?:set|make|change) (?:it|that|this) (?:to )?)?([0-5])(?: instead)?$/i);
    if(number)return 'Set priority to '+number[1];
  }
  if(prior==='durationMinutes'&&new RegExp(`^no, +${assistantSpokenQuantitySource()}$`,'i').test(text))
    return text.slice(3).trim();
  if(prior==='dueDate'&&session.kind==='task'){
    if(session.answer?.offset&&/^(?:earlier|later)$/i.test(text))return 'Move the due date '+session.answer.offset+' '+text;
    const shift=text.match(/^(?:move|push|shift) (?:it|that|this) (back(?: by)? .+)$/i);
    if(shift&&assistantCalendarOffset(shift[1],session.now)!=null)return 'Move the due date '+shift[1];
    const date=text.replace(/^(?:actually|how about|what about|instead)[, ]+/i,'').replace(/ instead$/i,'');
    if((!last||!assistantFieldReference(text))&&assistantParseDue(date,session.now)!=null)return 'Due '+date;
  }
  if((prior==='allowedWindow'||prior==='preferredWindow')&&/^(?:earlier|later)$/i.test(text)){
    const prevReq=(session.requests||[]).slice(-1)[0]||'';
    if(/\bforward\b/i.test(prevReq)){
      session.unresolved=session.unresolved.filter(row=>row.field!==prior&&!row.genericFallback);
      return prevReq.replace(/\bforward\b/i,text.toLowerCase());
    }
  }
  if(prior==='reminderStart'&&/^turn (?:it|them|that) off$/i.test(text))return 'Turn off the start reminder';
  if(/^remove (?:that|the|this) (?:alarm|start reminder)$/i.test(text))return 'Turn off the start reminder';
  if(/^(?:rename|call) (?:it|this|that) .+ instead$/i.test(text)&&fields.includes('name'))return text.slice(0,-8);
  return request;
}

function assistantFocusLocalReply(session,request){
  if(session.operation!=='edit'||session.bulk)return null;
  const text=assistantNormText(request).replace(/[?.!]+$/,'');
  const answer=(message,extra={})=>{
    session.answer={kind:'help',text:message,...extra};
    session.thinkingSteps=[];
    return {type:'focus',session,html:assistantFocusReviewHtml(session)};
  };
  const command=assistantFieldDialogue(text).text;
  if(/^(?:don['’]?t|do not|never)\s+(?:turn (?:on|off)|switch (?:on|off)|stop|disable|enable|mute|silence|clear|cancel|remove|set|add)\b.*\b(?:alerts?|reminders?|notifications?|alarms?|warnings?)\b/i.test(command))
    return answer('No action taken.');
  const modes=assistantReminderOffCommand(command);
  if(modes?.length===1 && window.TingsNative?.isNative && session.kind!=='event'
    && !assistantReminderModeFields(session,modes,command).length)
    return answer(modes[0]==='alarm'?'No alarms are set for this item.':'No notifications are set for this item.');
  const direction=session.kind==='task'&&text.match(/^move (?:the |its )?(?:due date|deadline) forward (?:by )?(\w+ (?:days?|weeks?|months?))$/);
  if(direction&&assistantCalendarOffset(direction[1]+' later',session.now)!=null)
    return answer(`Do you mean ${direction[1]} earlier or later?`,{field:'dueDate',offset:direction[1]});
  const pending=session.itemActions||[];
  const decline=/^(?:please )?(?:don['’]?t|do not|never) (?:log|lock|un\s*lock|mark|plan|schedule|complete|undo|remove|delete|check off)\b/.test(text)&&!assistantActionSettingClause(text);
  if(decline||pending.length===1&&/^(?:undo|cancel|forget) (?:it|that|this)$/.test(text)){
    const kind=decline&&assistantActionCue(text);
    session.itemActions=decline?pending.filter(a=>a.kind!==kind):[];
    return answer(session.itemActions.length<pending.length?'Cancelled the pending action. Your saved data is unchanged.':'No action taken.');
  }
  if(/^(?:show me |what was |when was )?(?:my |the )?last (?:log|completion)$/.test(text))
    return answer(assistantFocusHistoryAnswer({which:'last'},session));
  // With no plan waiting, assistantTimelineAsk answers from the agenda.
  const waiting=/^(?:what day|when) is (?:it|this) planned(?: for)?$/.test(text)&&pending.find(a=>a.kind==='plan');
  if(waiting)return answer('Pending confirmation — '+waiting.summary+' '+assistantFocusPlanAnswer({which:'next'},session,request));
  if(/^(?:can|could) i split (?:it|this)(?: up)?$/.test(text))
    return answer(assistantFocusSavedValueAnswer('breakable',session)+' To allow shorter sessions, say “turn on splitting”.',{field:'breakable'});
  if(/^what can i (?:edit|change)(?: here)?$/.test(text))return answer(ASSISTANT_FOCUS_CAPABILITY_INTRO+' '+ASSISTANT_FOCUS_EXAMPLES);
  if(/^(?:what|which) (?:saved )?places do i have$/.test(text)){
    const places=(assistantFocusSettings().locations||[]).map(p=>p.name);
    return answer(places.length?'Saved places include '+places.join(', ')+'.':'You have no saved places.');
  }
  if(/^(?:do i have any|how many)(?: overdue)? (?:tasks|habits|events|items)(?: do i have)?$/.test(text)){
    const result=assistantLocalLlmVerifiedRead(text.replace(/^do i have any /,'how many '),session);
    if(result)return answer(result);
  }
  if(session.kind!=='event'&&/\b(?:minutes?|mins?|hours?|hrs?) (?:before|early|ahead)\b/.test(text)&&!assistantFieldLiteralOwner(request)
    && (assistantFieldReminderLead(text)==='reminderStartLead'||session.answer?.leadLimit&&/^(?:make|change) (?:that|it) /.test(text)))
    return answer(window.TingsNative?.isNative
      ?'Only events support advance start reminders. For this item, you can ask for a reminder at the start.'
      :'Phone reminders are available in the Tings mobile app. Only events support advance start reminders.',{leadLimit:true});
  return null;
}

// A fully specified availability question is a read against the actual
// agenda. Keep exact intervals distinct from searches before/after a bound.
function assistantFocusAvailability(request,session){
  const text=assistantNormText(request).replace(/[?.!]+$/,'');
  const quantity=assistantSpokenQuantitySource();
  const day=`(?:today|tomorrow|(?:next )?(?:${ASSISTANT_WEEKDAY_TOKEN})|\\d{4}-\\d{2}-\\d{2})`;
  const daily=text.match(new RegExp(`^(?:how much (?:free|open) time do i have|when am i (?:free|available))(?: (?:on )?(${day}))?$`,'i'));
  if(daily)return {query:'free',date:daily[1]||'today'};
  const next=session?.answer?.availability&&text.match(new RegExp(`^(?:what|how) about (?:on )?(${day})$`,'i'));
  if(next)return {...session.answer.availability,date:next[1]};
  const bound='(at|after|before) (noon|midnight|\\d{1,2}(?::\\d{2})?(?:am|pm)?)';
  const question=text.match(new RegExp(`^(?:do i have|is there) (${quantity}) (?:free|available|open)(?: (?:on )?(${day}))? ${bound}(?: (?:on )?(${day}))?$`,'i'));
  const reverse=text.match(new RegExp(`^am i (?:free|available)(?: (?:on )?(${day}))? ${bound} for (${quantity})(?: (?:on )?(${day}))?$`,'i'));
  if(!question&&!reverse)return null;
  const [length,date,relation,time,otherDate]=question?question.slice(1)
    :[reverse[4],reverse[1],reverse[2],reverse[3],reverse[5]];
  const minutes=assistantParseDuration(length);
  if(!minutes||date&&otherDate||assistantParseClock(time)==null)return null;
  return {query:'free',date:date||otherDate||'today',minutes,[relation==='at'?'start':relation]:time};
}

async function assistantFocusAnswerAvailability(session,args){
  const revision=session.requestRevision;
  const result=await assistantAnswerSchedule(args,assistantBuildContext(Date.now()));
  if(!assistantFocusAlive(session)||revision!==session.requestRevision)return {type:'focus',cancelled:true,session};
  session.answer={text:result.text||'I couldn’t check that time. Try opening today’s agenda first.',kind:'schedule',availability:args};
  session.thinkingSteps=[];
  return {type:'focus',session,html:assistantFocusReviewHtml(session)};
}

// Keep the usual draft, review and commit checks. Only skip model selection
// when the complete instruction identifies a single setting or date + clock.
function assistantFieldDirectEdit(state){
  const {session,request}=state;
  if(session.bulk || session.operation!=='edit' || session.kind==='event' || state.jobs.length
    || session.unresolved.some(row=>!['dueDate','dueTime'].includes(row.field)))return false;
  const stage=(field,value,op='set')=>{
    const proposal=assistantFocusStage(session,{field,value,op,source:request});
    state.jobs.push({id:field,request,revision:state.revision,status:'staged',proposal});
  };
  const q=assistantNormText(request).replace(/[.!]+$/,'');
  const priority=q.match(/^(?:make (?:it|this) )?(urgent|high|medium|normal|low) priority$/);
  const length=q.match(/^(?:set|change) (?:its|the) duration to (\d{1,3}) minutes?$/);
  if(priority)stage('priority',assistantParsePriority(priority[1]));
  else if(length && +length[1]>0 && +length[1]<=720)stage('durationMinutes',+length[1]);
  else if(session.kind==='task'){
    const input=assistantTaskDeadlineInput(request,session.now,state.editBaseline.dueDate);
    if(!input)return false;
    if(input.askDate || input.error){
      assistantFocusUnresolve(session,{field:input.askDate || input.dateError?'dueDate':'dueTime',family:'dates',
        question:input.error || 'What due date should I use?'});
    }else if(input.clear){
      if(!input.clear.endsWith('time'))stage('dueDate',null,'clear');
      if(input.clear.endsWith('time') || session.changes.some(c=>c.field==='dueTime'))stage('dueTime',null,'clear');
    }else{
      if(!input.timeOnly)stage('dueDate',input.day);
      if(input.minute!=null)stage('dueTime',input.minute);
    }
  }else return false;
  for(const issue of assistantFocusDraftIssues(session)){
    if(!session.unresolved.some(row=>row.field===issue.field))assistantFocusUnresolve(session,issue);
  }
  state.needsCandidates=false;
  session.continuationError='';
  assistantFocusThinkFinish(session,'done');
  return true;
}

async function assistantFocusRunFieldTurn(session,text,opts){
  opts=opts||{};
  const extract=opts.extract||assistantFocusLiveExtract;
  let state=session._fieldState,other,everyday=null;
  if(!opts.resume){
    const raw=String(text||'').trim();if(!raw)return {type:'focus',empty:true};
    const offer=session.localLlmOffer;
    session.localLlmOffer=null;
    if(opts.localLlmOffer && opts.localLlmOffer===offer){
      session.answer=null;
      session.currentRequest=offer.request;
      session._liveAnswerText='';
      assistantFocusThinkStart(session);
      return assistantLocalLlmRunFocusedTurn(session,offer.request,{...opts,mode:offer.mode,
        needleState:offer.afterNeedle ? state : null,retryPending:offer.retryPending});
    }
    let request=assistantFocusResolveReply(session,raw);
    const handled=assistantFocusLocalReply(session,request);
    if(handled)return handled;
    let guide=assistantGuideParse(request,session);
    const availability=session.operation==='edit'&&assistantFocusAvailability(request,session);
    if(availability)return assistantFocusAnswerAvailability(session,availability);
    other=assistantFocusOtherTarget(session,request);
    const revisionBeforeProbe=session.requestRevision;
    // Short everyday requests that are understood word for word are staged
    // here. A partial reading returns null and takes the normal path below.
    session._everydayAsks=false;
    if(!guide && !other)everyday=assistantEverydayPlan(session,request);
    else if(guide?.rest && !other){
      everyday=assistantEverydayGuided(session,guide);
      if(everyday)guide=null;
    }
    // "should this be in the morning" asks; it must not be staged as an edit.
    if(!everyday && session._everydayAsks && !/\?\s*$/.test(request))request+='?';
    if(everyday?.agenda)return assistantFocusAnswerTimeline(session,everyday.agenda);
    if(everyday?.schedule)return assistantFocusAnswerAvailability(session,everyday.schedule);
    if(everyday && (everyday.revise || !everyday.edits?.length && !everyday.actions?.length && !everyday.asks?.length)){
      if(everyday.revise)assistantEverydayRevise(session);
      session.stopped=null;
      session.thinkingSteps=[];
      session.answer={kind:'help',text:everyday.revise?'OK, I took back the last change.':everyday.answers?everyday.answers.join(' '):everyday.answer,
        ...(everyday.timeline?{timeline:everyday.timeline}:{})};
      return {type:'focus',session,html:assistantFocusReviewHtml(session)};
    }
    // Answer before starting an edit revision. A read must leave pending
    // confirmations, clarifications, and the last editable request intact.
    // A recognized question naming another saved item answers through the
    // open-item guard instead of reaching the edit pipeline below.
    if(!everyday && session.operation==='edit' && !guide?.rest && typeof assistantFocusQuestionIntent === 'function'){
      const intent=assistantFocusQuestionIntent(request,session);
      const hasEdit=intent && assistantActionClauses(request, true).some((clause, index)=>{
        if(assistantFocusEditSignal(clause.text))return true;
        const question = assistantFocusQuestionIntent(clause.text, session);
        if(question && question.kind !== 'unknown')return false;
        if(assistantActionCue(clause.text, false, Boolean(session.bulk)))return true;
        return index > 0 && (/\?\s*$/.test(request.slice(0, clause.start))
          || /^(?:only|except|never)\b|\b(?:only|except)\s*[.!?]*$/i.test(clause.text));
      });
      // Unknown and unclassified questions must take the same read-only path
      // whether the on-device engine is ready or still needs preparation.
      if(!hasEdit && (!intent || other || intent.kind==='unknown')
        && typeof assistantLocalLlmWouldHandleQuestion==='function'
        && assistantLocalLlmWouldHandleQuestion(request,session)){
        const verified=!session.bulk && session.source &&
          (assistantLocalLlmVerifiedRead(request,session) || assistantLocalLlmReadLimit(request,session));
        if(verified){
          session.answer={text:verified,kind:'help'};
          session.thinkingSteps=[];
          return {type:'focus',session,html:assistantFocusReviewHtml(session)};
        }
        if(assistantLocalLlmSupported() && assistantSettings().fallback!=='off'){
          await assistantLocalLlmInitIfNeeded();
          if(!assistantFocusAlive(session) || revisionBeforeProbe!==session.requestRevision)return {type:'focus',cancelled:true,session};
          if(assistantLocalLlmReady()){
            assistantFocusThinkStart(session);
            session.currentRequest=request;
            return assistantLocalLlmRunFocusedTurn(session,request,{...opts,mode:'read_only'});
          }
          if(assistantLocalLlmCanOfferDownload())session.localLlmOffer={request,mode:'read_only'};
        }
      }
      if(!hasEdit && (intent || session.localLlmOffer)){
        session.stopped=null;
        session.thinkingSteps=[];
        const answer=other
          ? {text:`This chat only answers for ${session.source.name}. Open ${other.name} — its Summary has the same answers and assistant.`,kind:'help'}
          : assistantFocusQuestionAnswer(intent || {kind:'unknown'},session,request);
        session.answer={text:answer.text,kind:answer.kind || intent?.kind || 'unknown',field:intent?.field};
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
    }
    if(typeof assistantFocusThinkStart === 'function')assistantFocusThinkStart(session);
    if(!assistantFocusAlive(session) || revisionBeforeProbe!==session.requestRevision)return {type:'focus',cancelled:true,session};
    session._guideRevision={request,requestCount:session.requests.length,state,
      savedResult:session.savedResult,
      values:Object.fromEntries(ASSISTANT_GUIDE_REVIEW_KEYS.map(key=>[key,assistantFocusClone(session[key])]))};
    const priorFields=(state?.jobs||[]).filter(j=>j.proposal&&j.request===state.request).map(j=>j.id);
    const unfinished=(state?.jobs||[]).filter(j=>!j.id.startsWith('$')&&['queued','running','waiting','retryable_failed'].includes(j.status)).map(j=>({...j,status:'queued',result:null}));
    (state?.jobs||[]).filter(j=>j.status==='running').forEach(j=>{j.status='superseded';});
    session.requests.push(request);session.currentRequest=request;session.originalRequest=session.requests.join('\n');session.requestText=session.originalRequest;
    session.answer=null;
    const clarification=guide?.rest ? session.unresolved.find(row=>!row.notice && row.phrase
      && (['request','guidance'].includes(row.field)||row.field===guide.id)) : null;
    session.unresolved=session.unresolved.filter(row=>row.field!=='request'&&row.field!=='item-action');
    session.itemActions=[];
    session.requestRevision=(session.requestRevision||0)+1;
    session._fieldKindChanging=ASSISTANT_FIELD_SIGNALS.kind.test(request);
    state={request,revision:session.requestRevision,catalog:assistantFieldCatalog(),spans:assistantFieldSpans(request),jobs:unfinished,priorFields,needsCandidates:true};
    Object.defineProperty(state,'session',{value:session});
    state.guide=guide;
    // Both inference paths must use the same pre-turn values, including on retry.
    const {durationMinutes,dueDate,planByDate,appointment}=assistantFocusMaterialize(session);
    state.editBaseline={durationMinutes,dueDate,planByDate,
      appointment:appointment&&{startDate:appointment.startDate,until:appointment.until}};
    // "Label: value" after a clarification answers the oldest open phrase.
    state.answers=clarification;
    unfinished.forEach(j=>{j.revision=state.revision;});
    session._fieldState=state;session.jobs=state.jobs;session.trace=session.trace||[];
    state.coverage=false;
  }else if(state){
    session.stopped = null;
    session._turnStartedAt = Date.now();
    if(typeof assistantFocusThinkStep === 'function')assistantFocusThinkStep(session, 'resume', 'Resuming request', {status:'done', engine:'needle'});
    state.jobs.filter(j=>j.status==='retryable_failed').forEach(j=>{j.status='queued';});
  }
  if(!state)return {type:'focus',empty:true};
  if(opts.resume)other=assistantFocusOtherTarget(session,state.request);
  if(other){
    // Preserve earlier proposals for review, but never run or confirm an
    // action from a request whose subject is another saved item.
    state.jobs.length=0;session.pendingFamilies=[];session.itemActions=[];
    assistantFocusUnresolve(session,{field:'request',family:'request',notice:'other',openItem:{hid:other.hid,name:other.name},question:`This chat only changes ${session.source.name}. Open ${other.name} to edit or log that item.`});
    return {type:'focus',session,html:assistantFocusReviewHtml(session)};
  }
  if(everyday)assistantEverydayApply(state,everyday);
  if(everyday || state.needsCandidates && assistantFieldDirectEdit(state)){
    return {type:'focus',session,html:assistantFocusReviewHtml(session)};
  }
  if(state.needsCandidates){
    if(typeof assistantFocusLoadSounds === 'function')await assistantFocusLoadSounds();
    if(!assistantFocusAlive(session) || state.revision!==session.requestRevision)return {type:'focus',cancelled:true,session};
    const native=window.TingsNative?.isNative;
    if(session.operation==='edit' && /^(?:please\s+)?(?:make (?:it|this) )?silent[.!?]*$/i.test(state.request.trim())){
      if(!native){
        session.answer={kind:'help',text:'Phone reminders and notification sounds are available in the Tings mobile app. Open this item there to set one.'};
        state.needsCandidates=false;
        session.continuationError='';
        assistantFocusThinkFinish(session,'done');
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
      const focusState = assistantFocusState(session, assistantFocusMaterialize(session));
      if(assistantFocusFieldApplies('reminderSound', focusState)){
        assistantFocusUnresolve(session,{
          field:'reminderStart', family:'reminders',
          question:'Do you want to turn off all reminders, or set the notification sound to Silent?',
          choices:[{id:'silent-reminders-off',label:'Turn off reminders'},{id:'silent-sound',label:'Sound: Silent'}]
        });
        state.needsCandidates=false;
        session.continuationError='';
        assistantFocusThinkFinish(session,'done');
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
    }
    const unavailable=state.spans.filter(span=>
      !native&&(assistantFieldStartMode(span.text)||assistantReminderOffCommand(span.text))
      || /^(?:set|add|enable|use) (?:an? )?(?:alarm|notification|reminder|alert) (?:at|for) (?:\d|noon|midnight)/i.test(assistantFieldDialogue(span.text).text));
    if(unavailable.length){
      const message=native
        ? 'An item alarm follows its scheduled time. Ask for a start alarm, or change the item’s time first.'
        : 'Phone reminders and alarms are available in the Tings mobile app. Open this item there to set one.';
      if(unavailable.length===state.spans.length&&!state.jobs.length){
        session.answer={kind:'help',text:message};
        state.needsCandidates=false;
        session.continuationError='';
        assistantFocusThinkFinish(session,'done');
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
      state.unavailableSpans=unavailable;
      assistantFocusUnresolve(session,{field:'reminderStart',family:'reminders',question:message});
    }
  }
  const started=performance.now();
  session.continuationError='';
  try{
    if(state.needsCandidates){
      assistantFieldClaimQuestions(state);
      state.followup=await assistantFieldFollowup(state,state.priorFields,extract);
      assistantFocusEnsure(session,state.revision);
      assistantFieldPrepare(state);
    }
    await assistantFieldSchedule(state,extract,opts);
    if(state.closedFields&&!state.closedChecked){
      state.closedChecked=true;
      if(assistantFieldClosedComplete(state)){
        state.coverage=true;state.fallback=true;
        session.trace.push({family:'coverage',method:'closed-instructions',fields:state.closedFields.slice()});
      }else{
        // A decline, suppressed call or validation failure is not proof of
        // completion. Recover through the original search and audit path.
        assistantFieldQueueAudit(state);
        await assistantFieldSchedule(state,extract,opts);
      }
    }
    if(!state.coverage && !state.jobs.some(j=>j.status==='retryable_failed')){
      state.jobs.push({id:'$coverage',family:'completeness',status:'queued',attempts:0,revision:state.revision});state.coverage=true;
      await assistantFieldSchedule(state,extract,opts);
    }
    if(!state.fallback&&!state.jobs.some(j=>j.status==='retryable_failed')){
      state.jobs.push({id:'$fallback',family:'routing',status:'queued',attempts:0,revision:state.revision});state.fallback=true;
      await assistantFieldSchedule(state,extract,opts);
    }
    assistantFocusEnsure(session,state.revision);
    const retryPending=state.jobs.some(job=>job.status==='retryable_failed');
    for(const row of retryPending?[]:state.coverageRequests||[]){
      const covered=assistantFieldCovered(state,row);
      if(!covered&&!session.unresolved.some(issue=>issue.family===row.family)){
        const nominees=state.jobs.filter(job=>job.def&&job.request===state.request&&job.family===row.family
          &&job.spans.some(span=>assistantFocusPhraseIn(row.phrase,span.context||span.text)||assistantFocusPhraseIn(span.context||span.text,row.phrase)));
        let nominee=nominees.length===1?nominees[0]:null;
        if(nominee?.id==='name'&&!ASSISTANT_FIELD_SIGNALS.name.test(assistantFieldClause(state,row.phrase)))nominee=null;
        if(nominee?.id==='kind'&&!ASSISTANT_FIELD_SIGNALS.kind.test(assistantFieldClause(state,row.phrase)))nominee=null;
        if((session.unresolved||[]).some(item=>item.field==='guidance'&&item.phrase===row.phrase))continue;
        const choices=assistantGuidanceChoices(session,row.phrase);
        const ask=`Which setting should “${row.phrase}” change? Pick one, then add the new value.`;
        if(choices.length)assistantFocusAskGuidance(session,row.phrase,ask,choices.length<=1?{genericFallback:true}:null);
        else assistantFocusUnresolve(session,{field:nominee?.id==='frequency'?'timesPerPeriod':nominee?.id||'request',family:nominee?.family||'request',phrase:row.phrase,genericFallback:true,question:ask});
      }
    }
    if(retryPending)session.continuationError='Your draft is kept. Continue to retry the unfinished settings.';
    const change=id=>session.changes.find(c=>c.field===id);
    const proposed=id=>state.jobs.some(j=>j.id===id&&j.request===state.request&&j.proposal);
    if(state.answers&&proposed(state.guide.id)){
      const answered=state.answers;
      session.unresolved=session.unresolved.filter(row=>row!==answered&&!(row.phrase&&row.phrase===answered.phrase));
    }
    if(proposed('weatherRules') && proposed('weatherProfile'))assistantFocusUnresolve(session,{field:'weatherRules',family:'weather',question:'Use the saved weather profile or custom weather rules? Please choose one.',choices:[{id:'use-profile',label:'saved profile'},{id:'use-rules',label:'custom rules'}]});
    if(proposed('hardDue') && proposed('delayAllowanceDays') && change('hardDue')?.value===true && change('delayAllowanceDays')?.value>0)assistantFocusUnresolve(session,{field:'hardDue',family:'dates',question:'Should this be a hard deadline or allow a delay?',choices:[{id:'hard-deadline',label:'hard deadline'},{id:'allow-delay',label:'allow delay'}]});
    assistantFocusFinishScope(session);
    for(const issue of assistantFocusDraftIssues(session)){
      if(!session.unresolved.some(row=>row.field===issue.field))assistantFocusUnresolve(session,issue);
    }
    if((state.actionRegions||[]).length && !(session.itemActions||[]).length)await assistantFieldReadActions(state, extract);
    const acted=(session.itemActions||[]).some(action=>action && (action.ready || action.summary));
    const handled=state.jobs.some(job=>job.request===state.request&&(job.status==='staged'&&job.proposal||job.preserved));
    // A mixed request ("What's the duration, and can you change it to 20
    // minutes?") keeps the staged edit from the pipeline above and answers
    // the read part from app data. The answer is never itself a change; the
    // question clause's uncovered-phrase question is retired because it has
    // been answered, while every edit clause's question stays open.
    if(typeof assistantFocusQuestionAnswer === 'function' && !session.answer){
      const claimed=(state.questionClauses || []).slice();
      if(!claimed.length && typeof assistantFocusMixedQuestion === 'function'){
        const mixed=assistantFocusMixedQuestion(state.request,session);
        if(mixed)claimed.push({text:mixed.clause, intent:mixed.intent});
      }
      for(const clause of claimed){
        const result=assistantFocusQuestionAnswer(clause.intent,session,clause.text);
        if(!(result && result.text))continue;
        session.answer={text:result.text,kind:clause.intent.kind};
        session.unresolved=session.unresolved.filter(row => !row.phrase
          || !assistantFocusPhraseIn(row.phrase,clause.text));
        break;
      }
    }
    // Use one eligibility check for live inference and the inline offer.
    // Successful edits and concrete clarification pickers need no OS probe.
    if(typeof assistantLocalLlmSupported==='function' && assistantLocalLlmSupported()
      && assistantSettings().fallback!=='off'
      && assistantLocalLlmWouldRescueTurn(session,state,{handled,acted,retryPending})){
      await assistantLocalLlmInitIfNeeded();
      if(!assistantFocusAlive(session) || session.requestRevision!==state.revision)return {type:'focus',cancelled:true,session};
      const questionOnly=!handled&&!acted&&!retryPending&&assistantLocalLlmIsReadOnlyFallback(state.request);
      const mode=questionOnly?'read_only':'rescue';
      if(assistantLocalLlmReady()){
        assistantFocusThinkStep(session,'handoff','Handing off to on-device model',{
          status:'done', detail:questionOnly?'checking app data':'re-reading wording', engine:'local-llm'
        });
        const escalated=await assistantLocalLlmRunFocusedTurn(session,state.request,{...opts,mode,needleState:state,retryPending});
        session.timing.total+=Math.round(performance.now()-started);
        return escalated;
      }
      if(assistantLocalLlmCanOfferDownload())session.localLlmOffer={request:state.request,afterNeedle:true,mode,retryPending};
    }
    if(!handled&&!acted&&!session.answer&&assistantFocusAsksQuestion(state.request)){
      session.unresolved=session.unresolved.filter(row=>row.field!=='request'&&!(row.phrase&&assistantFocusPhraseIn(state.request,row.phrase)));
      assistantFocusUnresolve(session,{field:'request',family:'request',notice:'question',openNav:'calendar',blocking:false,
        question:`I mainly help edit this item. You can also ask about its saved settings or open History to see your logs.`});
    }
    if(!handled&&!acted&&!session.unresolved.length)assistantFocusUnresolve(session,{field:'request',family:'request',question:'Which setting should change?'});
    assistantFocusFirstPlace(session);
  }catch(error){
    if(error.name==='AbortError'||session.requestRevision!==state.revision)return {type:'focus',cancelled:true,session};
    session.continuationError='Your draft is kept. Continue to retry the unfinished settings.';
    session.trace.push({family:'scheduler',error:String(error.message||error)});
    if(session.operation==='edit' && typeof assistantLocalLlmReady === 'function' && assistantLocalLlmReady()){
      const questionOnly=typeof assistantLocalLlmIsReadOnlyFallback === 'function' && assistantLocalLlmIsReadOnlyFallback(state.request);
      if(typeof assistantFocusThinkStep === 'function'){
        assistantFocusThinkStep(session, 'handoff', 'Handing off to on-device model', {status:'done', detail:'recovering', engine:'local-llm'});
      }
      const escalated=await assistantLocalLlmRunFocusedTurn(session,state.request,{...opts,mode:questionOnly?'read_only':'rescue',needleState:state,retryPending:true});
      session.timing.total+=Math.round(performance.now()-started);
      return escalated;
    }
    if(session.operation==='edit' && typeof assistantLocalLlmCanOfferDownload === 'function' && assistantLocalLlmCanOfferDownload()){
      const questionOnly=typeof assistantLocalLlmIsReadOnlyFallback === 'function' && assistantLocalLlmIsReadOnlyFallback(state.request);
      session.localLlmOffer={request:state.request,afterNeedle:true,mode:questionOnly?'read_only':'rescue',retryPending:true};
    }
  }
  if(typeof assistantFocusThinkFinish === 'function')assistantFocusThinkFinish(session, 'done');
  session.timing.total+=Math.round(performance.now()-started);
  return {type:'focus',session,html:assistantFocusReviewHtml(session)};
}
