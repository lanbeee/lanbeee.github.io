// The same question in other words. Each row turns one everyday wording into the
// question Tings already answers, so there is one answer for all of them.
import {phrases, plainWords, tidy} from './words.js';
import {nearItems} from './near.js';
import {readState} from './states.js';

const {DAY,PART,MANY}=phrases;
const TIME=`(?:(?:on |for |this |in the )?(?:${DAY}|${PART}|week|weekend|tonight)(?:'s)?(?: ${PART})?)`;
const GAP='(?:window|break|gap|slot|opening|opportunity|block|stretch|chunk|pocket|time|moment)';
// Said around a question without changing it.
const AROUND=/(?: (?:again|at all|exactly|anyway|by any chance|at the moment|as of now|do you know|remind me|for me|please|thanks|if you know))+$/i;
const BUSY="(?:i(?:'m| am|'ll be| will be)(?: going to be)? (?:busy|not free|unavailable|not available|booked|occupied|tied up)|(?:block|reserve)(?: off| out)?(?: (?:some |the |my )?time)?)";
const HOUR='((?:at )?(?:\\d{1,2}(?::\\d\\d)?(?: ?[ap]m)?|noon|midnight))', FROM=`(?:from |between )?${HOUR} (?:to|until|till|and|-) ${HOUR}`, EACH='(?:mon|tues|wednes|thurs|fri|satur|sun)days|weekdays|weekends|every ?day';
const SUMMARY='(?:summary|overview|recap|briefing|rundown|lowdown|breakdown)';
const ROWS=[
  // Other names for the plan and its days
  [new RegExp(`^(.*\\b(?:what|whats|anything|is there|do i have|how much|how many)\\b.*) (?:on|in) (?:my |the )?(?:plate|docket|deck|slate)(?: (${TIME}))?$`),(all,ask,when)=>`${ask} on my agenda${when ? ' '+when : ''}`],
  [/^(?:tell me|check|go through|look at|go over|what does|how does|how(?:'s| is)|is) (?:my |the )?(to-?do list|list)(?: look(?:s|ing)?(?: like)?)?(?: (?:full|long|empty))?(?: today)?$/,()=>"what's left today"],
  [new RegExp(`^(?:my |any |all |the )?(tasks|habits|events|meetings|appointments)(?: (?:for|on|in|at))? ((?:this|tomorrow) (?:morning|afternoon|evening)|tonight)$`),(all,kind,when)=>`what ${kind} do i have ${when}`],
  [new RegExp(`^(?:(?:give|read|show|tell) me |i want |i need )?(?:a |an |the |my )?(?:(?:daily|day|morning|evening|quick) ${SUMMARY}|${SUMMARY} of (?:my |the )?day)$`),()=>'give me a summary'],
  [/^(?:summarize|sum up|recap) (?:my |the )?(.+)$|^(?:(?:give|read|show|tell) me )?(?:a |an |the |my )?(?:weekly|week) (?:summary|overview|recap|briefing|rundown)$/,(all,what)=>!what ? "what's on this week" : /^(?:day|today|agenda|schedule|plan)$/.test(what) ? 'give me a summary' : /^(?:yesterday|last week)$/.test(what) ? 'how was '+what : new RegExp(`^${TIME}$`).test(what) ? "what's on "+what : null],
  [new RegExp(`^(?:what time|when) (?:am i|will i be|are we|do i|do we|will i) (?:be )?(?:done|finished|finish|get done)(?: (?:on |for )?(${TIME}|${DAY}))?$`),(all,when)=>"what's my last thing "+(when || 'today')],
  [/^what(?:'s| is) (?:the )?(first|last)(?: one| thing)?$/,(all,edge)=>`what's the ${edge} thing today`],
  [/^(?:(?:what )?percent(?:age)?|how far)(?: (?:is|are|am|have))?(?: (?:i|my tasks|the day|of (?:my|the) (?:day|tasks|list)|today))?(?: (?:is|are))? ?(?:done|complete|finished|through|along)(?: today| so far)*$|^am i keeping (?:up|on top of (?:things|it|everything))$|^did i (?:hit|reach|meet|make) (?:my|the) goals?(?: today)?$|^how am i getting (?:on|along)(?: today)?$/,()=>'how am i doing'],
  [/^(?:any|what are my|what were my|my) (?:wins|achievements|accomplishments)(?: (today|yesterday|this week|last week))?$/,(all,when)=>'what did i finish '+(when || 'today')],
  [/^(?:is (?:today|my day|everything|it all|all (?:this|of this|of it)) (?:doable|realistic|manageable|possible)|(?:can|will) i (?:get|do|finish|fit|manage) (?:everything|it all|all of it|all this)(?: done| in)?)(?: today)?$/,()=>'will i get everything done today'],
  [/^(?:am i overbooked|do i have too much(?: on| to do| planned)?|is there too much|is it too much)(?: today| for (?:today|one day))?$/,()=>'how long will everything take today'],
  [/^how are my (?:habits|tasks|goals)(?: (?:going|doing|looking|coming along))(?: today| so far)?$/,()=>'how am i doing'],
  [new RegExp(`^(?:am i|will i be|i am)(?: going to be| gonna be)? (?:really |very |too )?(busy|free) (${TIME})$`),(all,how,when)=>/^i am/.test(all) ? null : `am i ${how} ${when}`],
  [new RegExp(`^any (?!early |late |more |other |free |open |spare |time )(.+?) ((?:${DAY}|tonight|this week|this weekend)(?: ${PART})?)$`),(all,what,when)=>/\b(?:on|for|due|at|left|planned)$/.test(what) ? null : `do i have any ${what} ${when}`],
  [/^(?:what(?:'s| is) )?my next (?:task|thing|item|one) with (?:a )?(?:deadline|due date)$/,()=>"what's my next deadline"],
  // What to do now, and after this
  [/^what (?:can|could|should) i (?:do|get done|finish) (?:quickly|fast|real quick|in no time)$|^(?:what(?:'s| is)|any) (?:a |something )?quick (?:one|win|wins|task|thing)(?: (?:i can do|to do))?$/,()=>'what can i do in 15 minutes'],
  [new RegExp(`^what(?:'s| is| would be) (?:a |the )?(?:best|good|smart|smartest)(?: thing| one| task)?(?: for me)? to (?:do|start(?: with)?|work on)(?: (?:right )?(now|next|first|${TIME}))?$`),(all,when)=>!when || /^(?:now|next|first|today)$/.test(when) ? 'what should i do now' : "what's on "+when],
  [/^(?:what(?:'s| is) )?(?:the )?plan(?: for)? (?:right )?now$/,()=>"what's next"],
  [/^(?:i'm|i am|so) (?:so )?bored(?:,? .*)?$|^what can i do(?: (?:right )?now| next)?$|^what(?:'s| is) a good use of my time(?: (?:right )?now)?$/,()=>'what should i do now'],
  [new RegExp(`^(?:i(?:'ve| have)(?: got)?|i got) ((?:${MANY}|half)(?: an?)? (?:minutes?|hours?))(?: free| to spare| spare| left)?,? what(?:'s| is| are)? (?:a good use of it|a good idea|good to do|now|fits(?: in)?|best)$`),(all,size)=>'what can i do in '+size],
  [new RegExp(`^what (?:can|could) i (?:knock out|get through|squeeze in|tick off|check off|complete|fit|fit in|manage)(?: in| within| with)? ((?:${MANY}|half)(?: an?)? (?:minutes?|hours?))$`),(all,size)=>'what can i do in '+size],
  [/^(?:next|what comes (?:next|after (?:this|that|it))|what(?:'s| is) after (?:this|that)|what do i (?:have|do) after (?:this|that)|what happens next)$/,()=>"what's next"],
  [/^(?:what(?:'s| is) (?:the )?current(?: task| item| thing)?|what am i supposed to (?:be )?(?:do|doing)(?: (?:right )?now)?|(?:give|find) me something to do|what(?:'s| is) there to do(?: now)?)$/,()=>'what should i do now'],
  [/^(?:anything else|what else|what else (?:is there|do i have)|is (?:that|this) (?:all|it|everything)(?: for today)?|is there (?:anything|something) else|(?:what(?:'s| is)|is there) more)(?: today| to do| to do today| left)?$/,()=>"what's left today"],
  [/^(?:how long|how much time|how many minutes) (?:until|till|before|to) (?:my |the )?next (?:event|meeting|appointment|thing|task|one|item)$/,all=>"what's my next "+(/(event|meeting|appointment|task)$/.exec(all)?.[1] || 'thing')],
  // How it is going
  [/^(?:(?:show|tell|give)(?: me)? )?(?:my |the |today's )?progress(?: (?:for |so far )?today| so far)?$|^(?:how(?:'s| is)|what(?:'s| is)) (?:my |the )?progress(?: (?:for )?today| so far)?$|^am i (?:on track|doing (?:ok|okay|well|good))(?: today)?$/,()=>'how am i doing'],
  [/^(?:how am i doing|how are things going|how(?:'s| is) it going|what happened|how are my (?:habits|tasks)(?: doing)?) (?:on |for )?(yesterday|this week|last week|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/,(all,when)=>'how was '+when],
  [/^what (?:was|were) (?:i (?:supposed|meant|going|planning) to (?:do|be doing)|i doing|on|happening|(?:on )?(?:my|the) (?:plan|agenda|schedule|calendar|list)|my plans?)(?: on| for)? (yesterday|last week|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)$|^what did i have (?:on |planned )?(yesterday|last week)$/,(all,a,b)=>'how was '+(a || b)],
  [/^how (?:overdue|late|behind|far behind) am i$|^what(?: (?:habits?|tasks?|things?))? (?:have i been|am i) (?:keep )?(?:putting off|neglecting|avoiding|falling behind on|behind on|slacking on|slipping on)$|^(?:which|what)(?: (?:habits?|tasks?|things?|ones?))? am i (?:neglecting|behind on|falling behind on|slacking on|slipping on|putting off)$|^(?:is there )?(?:anything|what|something) (?:do )?i(?: am|'m)? (?:keep |always |still )*(?:putting|put) off$|^what(?:'s| has)? been (?:sitting(?: there| here)?|waiting|there|on my list|open)(?: the)? longest$|^what(?: (?:habits|tasks|things))? haven't i done in a while$|^am i (?:late|behind)(?: (?:for|on|with) anything)?$/,all=>/habits/.test(all) ? 'which habits are overdue' : "what's overdue"],
  [/^(?:(?:my|the|any|what are my|show me my|list my) )?(?:deadlines|due dates)$|^what deadlines (?:do i have|are there)$|^when are (?:my )?(?:things|tasks) due$/,()=>"what's due"],
  [/^(?:what are )?(?:my )?(?:(?:top )?(?:priorities|three|3)|top priority)(?: today| for today| right now)?$|^what(?:'s| is) my priority(?: today| now| right now)?$|^what are my top (?:three|3|five|5)(?: tasks| things)?(?: today)?$|^what matters(?: most)?(?: today| now)?$/,()=>'show my high priority tasks'],
  [/^am i (?:all )?(?:done|finished)(?: yet)?$/,()=>'am i done for today'],
  [new RegExp(`^(?:(?:give|show|read|tell) me )?(?:a |the |my )?(?:${SUMMARY} (?:of|for) )?(yesterday|last week)(?:'s)?(?: ${SUMMARY})?$`),(all,when)=>'how was '+when],
  [/^how (?:long|much time|many hours|many minutes) (?:will|does|do|would|is|are|of)(?: it)?(?: all)?(?: (?:my|the|of|work|all|everything|today's|this|tasks?|things?|stuff|list|day|agenda|plan|have|left|i|still|do|is|are))*(?: (?:take|need|add up to|left|to do|remaining|last|planned|scheduled))+(?: me| in total| altogether)?(?: (?:for )?(today|tomorrow))?$|^how (?:much work|long is (?:my|the) (?:to-?do )?(?:list|agenda))(?: (?:do i(?: still)? have|is(?: there)?|have i got))?(?: (?:left|still|to do|planned|remaining))*(?: (?:for )?(today|tomorrow))?$|^how long are my (?:tasks|things)(?: (?:for )?(today|tomorrow))?$/,(all,a,b,c)=>/\b(?:work|all|everything|tasks?|things?|stuff|list|agenda|plan)\b/.test(all) ? 'how long will everything take '+(a || b || c || 'today') : null],
  // One item
  [/^(?:so )?am i (?:still )?(?:going to|doing|seeing|meeting(?: with)?|having|supposed to (?:go to|do|see|meet|have)) (?:the |my )?(.+?) ((?:on |this )?(?:\w+day|today|tonight|tomorrow))$/,(all,name,when)=>/^(?:anything|something|much|enough|okay|ok|well|good|a lot|be .*|have .*|get .*|bed|sleep)$/.test(name) ? null : `do i have ${name} ${when}`],
  [/^how (?:much|often|many times) (?:have i|did i) (?!have |get |got |do |done |did |finish|complete|accomplish|spen[dt]|pa(?:y|id)|cost|weigh|earn|miss|skip)(.+?) (this (?:week|month)|last (?:week|month))$/,(all,what,when)=>/^how much/.test(all) ? `how many times did i ${what} ${when}` : null],
  [/^how much (?:have i|did i) (?!have |get |got |do |done |did |finish|complete|accomplish|spen[dt]|pa(?:y|id)|cost|weigh|earn|miss|skip)(.+?) (today|yesterday)$/,(all,what,when)=>`did i ${what} ${when}`],
  [/^how many (?:days|weeks|times)(?: in a row| straight| running)(?: have i| did i| do i)? (?!have$|do$|done$)(.+)$/,(all,what)=>`what's my ${what} streak`],
  [/^how many (?:more )?(.+?) (?:sessions?|workouts?|visits?)(?: (?:do i have|have i got|have i done|did i do|are|is|there))*(?: (?:left|to go|remaining|more))*(?: (?:for |in )?this week)?$/,(all,name)=>/^(?:more|free|time|my|other|the)$/.test(name) ? null : `how many times did i do ${name} this week`],
  [/^(?:the |my )?last time (?:i|we) (.+)$/,(all,what)=>'when was the last time i '+what],
  [/^how (?:long|many days)(?: has it been| is it)? since (?!i\b|we\b)(?:the |my |the last |my last )?(.+)$/,(all,name)=>'when did i last do '+name],
  [/^(?:does|do) (?:the |my )?(.+?) (?:repeat|recur|happen (?:every|more than once).*)$|^is (?:the |my )?(.+?) (?:a )?(?:recurring|repeating|daily|weekly|monthly|every ?day)(?: (?:task|habit|event|thing))?$/,(all,a,b)=>`how often is ${a || b}`],
  [/^how(?:'s| is| are) my (?!week|day|weekend|progress|schedule|agenda|calendar|plan)(.+?)(?: (?:going|doing|been|looking))? this week$/,(all,name)=>/^(?:habits|tasks|goals|things|streaks?)$/.test(name) ? 'how was this week' : `how many times did i do ${name} this week`],
  [/^have i been (?!to\b|on\b|at\b|in\b|there\b|busy|productive|good|doing (?:well|good|ok|okay)|putting|neglecting|avoiding)(.+?)(?: (?:lately|recently|much|enough|regularly|every day|a lot))+$/,(all,name)=>'how often do i do '+name],
  [/^how am i (?:doing|getting on|getting along) (?:with|on|at) (?:the |my )?(.+)$/,(all,name)=>/^(?:it|this|that|time|today|my day|everything|tasks|habits|my tasks|my habits)$/.test(name) ? null : 'how often do i do '+name],
  [/^(?:what(?:'s| is) )?(?:the )?status (?:of|on|for|with) (?:the |my )?(.+)$|^how(?:'s| is| are) (?:the |my )?(.+?) (?:going|coming along|coming on|getting on)$/,(all,a,b,name=a || b)=>/^(?:it|this|that|things?|today|tomorrow|yesterday|my day|day|week|weekend|everything|tasks?|habits?|goals?|stuff|(?:this|my|the) .+)$/.test(name) ? null : 'tell me about '+name],
  [/^(?:is|are) (?:the |my )?(.+?) (?:still )?(?:pending|outstanding|to do|to be done|unfinished|undone|incomplete)$/,(all,name)=>/^(?:it|this|that|there|any.*|every.*|what.*|all|things?|tasks?|habits?)$/.test(name) ? null : 'when is '+name],
  [/^(?:did|have|has|are|is) (?:the |my )(.+?) (?:get|got|been|gotten|getting) (?!done$)(\w{2,}ed|paid|sent|bought|made|done|taken|fed)(?: yet| already)?( today| yesterday)?$/,(all,name,verb,when)=>`have i ${verb} ${name}${when || ''}`],
  [/^(?:has|have|did) (?:the |my )?(.+?) (?:already |just )?(?:happen(?:ed)?|start(?:ed)?|take place|taken place)(?: yet| already)?$/,(all,name)=>/^(?:it|anything|what.*|that|this)$/.test(name) ? null : 'when is '+name],
  [/^did you (?:fit|plan|schedule|squeeze) (?:in )?(?:the |my )?(.+?)(?: in)?(?: (?:anywhere|somewhere|for me|on (?:my|the) (?:plan|agenda|calendar)))*$/,(all,name)=>/^(?:it|this|that|any.*|every.*)$/.test(name) ? null : 'when is '+name],
  [/^(?:how (?:long|much time|many days|much days|many more days)) (?:do i have|have i got|is|are|i have)(?: there)?(?: left)? (?:for|until|till|before|to (?:do|finish|submit|complete|pay)|to) (?:the |my )?(.+?)(?: is due)?(?: left)?$/,(all,name)=>/\bleft\b|\bdue\b/.test(all) && !/^(?:today|tomorrow|tonight|it|this|that|me|bed|dinner|lunch|work|the .*|\w+day|everything|all.*|do|the day)$/.test(name) ? `when is ${name} due` : null],
  [new RegExp(`^who (?:am i|are we|do i|will i be) (?:meeting|seeing|meet|see|having (?:a |an )?(lunch|dinner|breakfast|coffee|drinks|meeting)|meet up)(?: with| up with)*(?: (${TIME}|${DAY}))?$`),(all,meal,when)=>when || !meal ? 'what events do i have '+(when || 'today') : 'when is '+meal],
  [/^(?:the |my )?(.+?) count(?: (today|this week|this month))?$/,(all,name,when)=>/^(?:what|how|the|my|does?|did|a|task|habit|item|step)s?\b/.test(name) ? null : `how many times did i do ${name} ${when || 'this week'}`],
  [/^how many (?:more )?(?!tasks|habits|things|events|items|hours|minutes|days|meetings|appointments|to-?dos|chores|errands|of|free|times|overdue|urgent|important)(.+?)s?(?: (?:do i (?:still )?have|have i got|are there|do i need))?(?: (?:left|to go|remaining|to do))* this week$/,(all,name)=>/\b(?:more|left|to go|remaining)\b/.test(all) ? `how many times did i do ${name} this week` : null],
  [/^(?:what|which) priority (?:is|does) (?:the |my )?(.+?)(?: have)?$/,(all,name)=>"what's the priority of "+name],
  [/^(?:my )?(?:(?:current|longest|best) )?streaks?$|^(?:am i on|do i have|have i got) (?:a |any )?streaks?(?: (?:with|for|on|in|going)(?: (?:any|some)(?:thing|one| habits?))?)?$|^(?:which|what)(?: habit)?(?: is| am i| do i)*(?: my| the)? (?:best|strongest|most consistent|doing best)(?: habit| at| with)?$/,()=>"what's my streak"],[/^(?:the |my )?(.+) streak$/,(all,name)=>/^(?:what|how|show|do|is|tell|any)/.test(name) ? null : `what's my ${name} streak`],
  [/^(?:what was |what(?:'s| is) |what did i do )?(?:the |my )?last(?: thing)?(?: (?:that )?i (?:did|finished|completed))?$/,all=>/ i /.test(all) ? 'what did i finish today' : null],
  [/^what(?: \w+)? (?:was|were|got|has been|have been) added(?: (today|yesterday|this week))?$/,(all,when)=>'what did i add '+(when || 'today')],
  [/^(?:what|which) (?:tasks|things|items) (?:have no|don't have|do not have|are without|are missing|lack) (?:an? |any )?(?:due date|deadline|date)s?$/,()=>'show tasks without a due date'],[/^(?:what|which) (?:tasks|things|items) have (?:an? )?(?:due date|deadline)s?$/,()=>"what's due"],
  [/^what(?: (?:items|tasks|habits|things))? (?:did i|have i) (?:snoozed?|hid|hidden|hide|paused?)$/,()=>"what's snoozed"],
  [/^(?:what|which) category (?:is|does) (?:the |my )?(.+?)(?: (?:in|under|have))?$/,(all,name)=>'what topic is '+name],
  [/^(when|where|what time|how long) (?:it|that|this) (is|was)$/,(all,ask,verb)=>`${ask} ${verb} it`],
  [/^how long (?:each|every) time$/,()=>'how long is it'],
  // "When I am free today", "what I finished today", "is the report finished or not"
  [/^(when|where|what time|how long|how much(?: free)? time|how many \w+|what) (i|we) (am|are|can|should|have to|need to) (.+)$/,(all,ask,who,verb,rest)=>/ to$/.test(verb) ? `${ask} do ${who} ${verb} ${rest}` : `${ask} ${verb} ${who} ${rest}`],
  [/^what (?:have )?i (?:have )?(?:finished|did|completed|done|got done)((?: .+)?)$/,(all,when)=>'what did i finish'+(when || ' today')],
  [/^(is|was) (.+?) (?:finish|complete|finished)(?: or not| yet| already)?$/,(all,verb,name)=>/^(?:it|that|this|everything|all)$/.test(name) ? null : `is ${name} done`],
  // "I'm busy tomorrow from 3 to 4" is an event, "on Fridays from 1 to 2" a busy time.
  [new RegExp(`^${BUSY}(?: on| for)? (${DAY}) ${FROM}$`),(all,day,a,b)=>`add an event called busy ${day} from ${a} to ${b}`],
  [new RegExp(`^${BUSY} ${FROM}(?: on)? (${DAY})$`),(all,a,b,day)=>`add an event called busy ${day} from ${a} to ${b}`],
  [new RegExp(`^${BUSY}(?: on| every)? (${EACH}) ${FROM}$`),(all,days,a,b)=>`i'm busy from ${a} to ${b} ${/day$/.test(days) ? 'every day' : 'on '+days}`],
  // Free time
  [new RegExp(`^(?:(?:are|is) there |do i have |have i got |got )?(?:any|some|a) (?:free |open |spare |empty )?(?:gaps?|breaks?|slots?|openings?|holes?|windows?)(?: (?:in|on) (?:my|the) (?:day|schedule|calendar|plan|agenda))?(?: (${TIME}|${DAY}))?$`),(all,when)=>'when am i free '+(when || 'today')],
  [new RegExp(`^(?:is|are) (?:my |the )?(${TIME}) (?:still |completely |totally |all )*(?:empty|open|clear|available|unplanned)$`),(all,when)=>'when am i free '+when],
  [/^(?:how (?:long|much time|many minutes) (?:until|till|before|to) |when(?:'s| is) |what time is )(?:my |the )?(?:next |first |earliest |soonest )(?:free )?(?:break|gap|free (?:time|hour|slot|moment|window)|hour(?: free)?|slot|rest)(?: today)?$/,()=>'when is my next free time'],
  [new RegExp(`^(?:what (?:times?|hours?)(?: of the day)? (?:am i|are|is) (?:busy|booked|taken|full|blocked)|when am i (?:busy|booked))(?: (${TIME}|${DAY}))$`),(all,when)=>"what's on "+when],
  [/^what(?:'s| is) free(?: (today|tomorrow))?$/,(all,when)=>'when am i free '+(when || 'today')],
  [/^(?:what|which) (?:times|hours) are (?:busy|booked|taken)$/,()=>"what's on today"],
  [new RegExp(`^(?:is there |do i have |have i got |got )?(?:any |some |enough )?(?:room|space)(?: left)?(?: (?:on|for|in))?(?: my (?:day|schedule|agenda|calendar|plan))?(?: (${TIME}|${DAY}))?$`),(all,when)=>'when am i free '+(when || 'today').replace(/^on /,'')],
  [new RegExp(`^(?:can|could|should|may) i (?:take|have|get) (?:the |this )?(${TIME}) off$`),(all,when)=>'am i free '+(/^(?:morning|afternoon|evening|week|weekend)$/.test(when) ? 'this '+when : when==='day' ? 'today' : when)],
  [new RegExp(`^(?:any |my |some |is there |do i have )*(?:free|open|spare|available)(?: (?:time|slots?|hours?|gaps?))?(?: (?:for|on|in|at))? ((?:today|tonight|tomorrow|this|next|(?:on )?\\w+day)(?: .*)?)$`),(all,when)=>'when am i free '+when],
  [new RegExp(`^(?:when(?:'s| is| will)|what(?:'s| is)) (?:the |my )?next (?:free |open |available )?${GAP}(?: today| be| i have)?$`),()=>'when is my next free time'],
  [new RegExp(`^(?:what(?:'s| is)|when(?:'s| is)|how long is|do i have) (?:the |my |a )?(?:longest|biggest|largest|best|big|long) (?:free |open |uninterrupted )?${GAP}(?: of)?(?: free| open| uninterrupted)?(?: time)?(?: (?:that )?(?:i've got|i have|i got|do i have))?(?: (${TIME}))?$`),(all,when)=>'when am i free '+(when || 'today')],
  [/^(.*)\b(?:open|spare|available|extra|unplanned|down) ?time\b(.*)$/,(all,a,b)=>a+'free time'+b],
  [new RegExp(`^(?:can|could) i (?:fit|squeeze) in (?:a |an )?((?:${MANY}|half)[ -](?:an? )?(?:minutes?|hours?))(?: \\w+){0,3}? ((?:before|after|between|at|by|on|this|today|tonight|tomorrow).*)$`),(all,length,when)=>'am i free for '+length.replace(/^half[ -](?:an? )?hour/,'half an hour').replace(/^((?!an? |one |half).+ )(minute|hour)$/,'$1$2s').replace(/^(?:one|an?) (?=minute|hour)/,'an ')+' '+when.replace(/^before (?:noon|lunch)$/,'this morning')],
  [/^(.*)\b(?:open|spare|available) (half hour|hour)\b(.*)$/,(all,a,size,b)=>a+'free '+size+b],
  [/^(?:what(?:'s| is)|which (?:one|task|thing|item) is) (?:the |my )?(quickest|shortest|fastest|easiest|longest|biggest)(?: (?:one|task|thing|job|item|habit))?(?: (?:on my (?:list|plan|agenda)|left|to do|i have|today|for today))*$/,(all,size)=>`what's the ${/^(?:long|big)/.test(size) ? 'longest' : 'shortest'} thing today`],
  [/^(?:which|what)(?: day)?(?:'s| is)? (?:the |my )?busiest(?: day)?(?: is it)?(?: (?:this|of the) week)?$|^when am i (?:the )?busiest(?: this week)?$/,()=>'which day is the busiest'],
  [/^(?:what|which(?: \w+)?|anything|is there anything|something)(?: (?:that )?(?:can|could|should) (?:i )?| (?:that )?i (?:can|could) )(?:wait|skip|drop|cut|postpone|put off|push(?: back)?|move|leave|be (?:skipped|moved|postponed|dropped))(?: (?:to|until|till|for|off))?(?: (?:today|tomorrow|later|now|another day))*$|^what(?:'s| is) not (?:urgent|important)(?: today)?$/,()=>'what can wait today'],
  [/^(?:(?:anything|what(?:'s| is)?|tasks|things) )?due soon$/,()=>"what's due this week"],
  [/^(?:is there |give me |do i have )?(?:anything|something) (?:quick|short|easy|small|simple)(?: (?:that )?(?:i can |to )?(?:do|get done|finish|tick off))?(?: (?:now|right now|today))?$/,()=>'what can i do in 15 minutes'],
  [/^(?:which|what)(?: day)?(?:'s| is) (?:the |my )?(?:lightest|emptiest|easiest|calmest|most free)(?: day)?(?: (?:this|of the) week)?$/,()=>'which day is the freest'],
  [new RegExp(`^(?:is|will) (${DAY}) (?:going to be |be |looking |look )?(?:a )?(?:very |really |pretty )?(?:heavy|full|light|big|long|busy|quiet|packed|crazy|hectic)(?: day| one)?$`),(all,day)=>'am i busy '+day],
  [/^what should i (?:get done|finish|complete|tackle|have done) (?!first\b|now\b|next\b)(.+)$/,(all,when)=>'what should i do '+when],
  // The day
  [new RegExp(`^(?:tell me )?what (?:do |have )?i(?:'ve| have)? (?:got|have)(?: going)?(?: on| planned| lined up)?(?: (?:for )?(${TIME}|${DAY}))?$`),(all,when)=>'what do i have '+(when || 'today')],
  [/^i have how many (.+?)(?: (?:left|remaining|to do))*$/,(all,what)=>`how many ${what} are left`],
  [/^(?:what(?:'s| is)|show|show me|do i have|have i got|how(?:'s| is)) (?:my |the |a |an )?(morning|afternoon|evening|night|bedtime)(?:time)? routine(?: (?:look|looking)(?: like)?)?(?: (today|tomorrow))?$/,(all,part,day)=>"what's on "+(day==='tomorrow' ? 'tomorrow ' : 'this ')+part.replace(/^(?:night|bedtime)$/,'evening')],
  [new RegExp(`^(?:(?:do i have|have i got|is there|what do i have|got) )?(?:any )?(anything|something|events?|meetings?|appointments?|tasks?)?(?: (?:on|planned|scheduled))? ?(early|late)(?: (events|meetings|appointments|tasks|things))?(?: (?:in the day|on))? (${DAY})(?: morning| evening)?$`),(all,before,part,after,day,what=before || after)=>what || / (?:have|got|is) /.test(' '+all) ? `do i have ${!what || /thing/.test(what) ? 'anything' : 'any '+what} ${day.replace(/^today$/,'this').replace(/^on /,'')} ${part==='early' ? 'morning' : 'evening'}` : null],
  [new RegExp(`^(?:got|have i got|have we got|is there|you got|do we have) (?:anything|something|much)(?: on| planned| going on| else| happening)*(?: (${TIME}))$`),(all,when)=>'do i have anything '+when],
  [new RegExp(`^(?:can you )?(?:run|walk|take|talk|go) (?:me )?(?:through|over) (?:the |my )?(.+?)(?:'s)?(?: (?:schedule|agenda|plan|plans|day|calendar|list))?$`),(all,when)=>new RegExp(`^${TIME}$`).test(when) ? "what's on "+when : /^(?:day|schedule|agenda|plan|plans|calendar|list)$/.test(when) ? "what's on today" : null],
  [new RegExp(`^what(?:'s| is)? (?:do i (?:need|have) to|must i|should i|to) (?:get in|hand in|turn in|get done|finish|have done|submit|be done)(?: by)? (?:the end of )?(${DAY}|this week)$`),(all,when)=>"what's due "+when],
  [/^(?:what|which)(?: one| task| thing| item)?(?:'s| is| are)? (?:the |my )?(?:most overdue|latest|oldest|furthest behind|late|past due|behind)(?: one| task| thing| item)?(?: (?:right )?now)?$|^how many (?:things|items|ones)(?: are| do i have| that are)* (?:past due|late|overdue|behind)(?: (?:right )?now)?$|^(?:what|anything|is anything)(?:'s| is)? (?:past due|late|running late|behind)(?: (?:right )?now)?$/,all=>/^how many/.test(all) ? 'how many things are overdue' : "what's overdue"],
  [/^how (?:many days|long)(?: ago)? (?:did i last|did i|has it been since i(?: last)?|is it since i(?: last)?) (.+?)(?: ago)?$/,(all,what)=>/\b(?:spend|sleep|take|work|need)\b/.test(what) || !/\b(?:ago|since|last)\b/.test(all) ? all : 'when did i last '+what],
  [/^what(?:'ve| have)? (?:have )?i (?:checked|ticked|crossed|knocked|marked) (?:off|done|out)(?: so far)?(?: (today|this week|yesterday))?$/,(all,when)=>'what did i do '+(when || 'today')],
  [/^(?:what(?:'s| is| are)|which (?:one|task|thing) is) (?:the |my )?(?:most (?:important|urgent|pressing)|top|main|biggest|highest)(?: priority| priorities| thing| things| task| tasks| item| items| one)*(?: (?:for |to do )?(?:today|right now|now))?$|^what are my priorities(?: today| for today)?$|^what(?:'s| is) important(?: today)?$/,()=>'show my high priority tasks'],
  [/^how (?:urgent|important) (?:is|are) (.+)$/,(all,name)=>"what's the priority of "+name],
  [/^(?:what|which)(?: one| task| thing| item)? should i (?:focus on|work on|tackle|start with|begin with|do first|prioriti[sz]e)(?: (?:first|now|next|right now))?$/,()=>'what should i do now'],
  [/^(?:is there |are there |do i have |have i got )?any(?:thing| items?| tasks?| things?)?(?: that(?:'s| is| are))? (urgent|important|critical|high priority)$/,(all,level)=>"what's "+level],
  // The sky, opening hours and the way
  [/^(?!is it (?:still |already )?dark(?: (?:outside|out|yet|now|already|still))*$)(?:is|will) it (?:be )?(?:still |already |getting |going to be |gonna be )*(?:light|dark)(?: (?:outside|out))?(?: (?:(?:till|until|at|by|before|after) .+|yet|now|soon|already|still))*$|^(?:when|what time) (?:does|will|is) it (?:get|be|going to get|getting)? ?(?:dark|light until|light till)(?: (?:today|tonight|outside))?$|^how long (?:is it|will it be|is it going to be) light(?: for| outside)?$/,()=>'when is sunset'],
  [/^(?:is|has) (?:it )?(?:time for |almost |nearly )*(fajr|dhuhr|zuhr|asr|maghrib|isha|jumu'?ah)(?: (?:time|soon|yet|now|started|in|over|close))*$/,(all,a)=>'when is '+a],
  [/^(?:how far|how long|when|what time|where) (.+) in time$/,all=>all.replace(/ in time$/,'')],[/^(how do i get to .+) in time$/,(all,ask)=>ask],
  [/^(?:is|are) (?:the |my )?(.+?) (?:far|close|near|nearby)(?: (?:from|to) (?:here|me))?$/,(all,place)=>/^(?:it|that|this|there|they)$/.test(place) ? 'how far is '+place : 'how far is '+place],
  [/^(?:is|are) (?:the |my )?(.+?) (?:far|close|near) (?:from|to) (?:the |my )?(.+)$/,(all,a,b)=>`how long is it from ${b} to ${a}`],
  [new RegExp(`^(?:how(?:'s| is)|what(?:'s| is)) (${TIME}) (?:looking|look|like|looking like)(?: like)?,? weather[ -]?wise$|^weather[ -]?wise,? how(?:'s| is) (${TIME})(?: looking)?$`),(all,a,b)=>"what's the weather "+(a || b)],
  [/^how (early|late) (?:does|do|is|will) (?:the |my )?(.+?) (?:open|close|stay open|be open)(?: until| till)?(?: (?:on |at )?(weekdays|weekends|the weekend|\w+days?|today|tonight|tomorrow))?$/,(all,which,place,when)=>/week/.test(when || '') ? 'what are the '+place+' hours' : `when does ${place} ${which==='early' ? 'open' : 'close'}${when ? ' '+when : ''}`],
  [/^when (?:does|do|is) (?:the |my )?(.+?) (?:open|close|closed)(?: on)? (?:weekdays|weekends|the weekend)$/,(all,place)=>'what are the '+place+' hours'],
  [/^(?:is|will|are) (.+?) (?:be )?open for (breakfast|lunch|dinner|supper|brunch)(?: (.+))?$/,(all,place,meal,when)=>`is ${place} open at ${({breakfast:'8 am',brunch:'11 am',lunch:'noon'})[meal] || '6 pm'} ${when || 'today'}`],
  [/^(?:what(?:'s| is)|how long is|how much is) (?:the )?(?:travel|drive|driving|walking|trip|commute)(?: time)? from (.+?) (?:back (?:to )?|to )(.+)$/,(all,a,b)=>`how long is it from ${a} to ${b}`],
  // The app itself
  [/^(?:can|could) you (?:add|make|create|move|change|edit|delete|remove|mark|skip|snooze|plan|schedule)(?: (?:things|items|stuff|tasks|habits|events|something|anything|one))+(?: for me)?$/,()=>'help'],
  [/^(?:the |my )?(?:text|font|writing|words|letters) (?:is |are |'s )?(?:too|so|very|really) (small|tiny|little|big|large|huge)$|^i can(?:'t|not) (?:read|see) (?:this|it|the text|the words|anything)(?: properly| well)?$|^(?:it's|this is) too small(?: to read)?$/,(all,size)=>'make the text '+(/big|large|huge/.test(size || '') ? 'smaller' : 'bigger')],
  [/^(?:the |my )?week (?:starts?|begins?|should start)(?: on)? (?:a )?(\w+day)s?$/,(all,day)=>'start the week on '+day],
  [/^(?:show|use|give me|i want|i prefer|display|put|switch to|change to|set)(?: me)?(?: the)?(?: (?:temps?|temperatures?|weather|degrees|units?))?(?: (?:in|to|as))? (celsius|fahrenheit)$/,(all,unit)=>'use '+unit],
  [/^(?:back ?up|save|export)(?: (?:all|my|the|of|everything|data|stuff|items?|tasks|habits|things|app|tings|list))+$/,()=>'make a backup'],
  [/^i want (?:the |my )?(?:reminders?|notifications?|alerts?) (on|off)$|^(?:reminders?|notifications?|alerts?) (on|off)$|^(on|off) with (?:the )?(?:reminders?|notifications?)$/,(all,a,b,c)=>`turn notifications ${a || b || c}`],
  [/^(?:add|import|connect|load|open|upload) (?:a |my |the )?(?:calendar )?(?:file|ics|ical)(?: file)?(?: (?:calendar|as a calendar))?$|^(?:add|import|load) (?:a |my |the )?calendar from (?:a )?file$/,()=>'import my calendar'],
  [/^(?:go |take me |bring me |get me )(?:back )?(?:to )?(?:the |my )?(?:main |home |normal |full )?(?:list|screen|page)$/,()=>'go home'],
  [/^(?:the |my )?(week|calendar|month|settings|summary) (?:page|screen|tab)(?: please)?$/,(all,page)=>page==='summary' ? 'show my summary' : page==='settings' ? 'open settings' : `open the ${page==='month' ? 'calendar' : page}`],
  [/^(?:what|which)(?: (?:kinds?|sorts?|types?) of)?(?: (?:things|stuff|questions|commands|requests))? (?:can|could|should|do|may) (?:i|you|we)(?: (?:ask|say|do|tell|use|help|understand|know|request|handle))+(?: (?:you|to you|here|with|me|me with|for me|to do|about))*$|^what(?:'re| are) you (?:able to do|capable of|for)$/,()=>'help'],
  [/^(?:make|turn|set|can you make) (?:the |my |this )?(?:text|writing|words|font|letters|print|type|everything)(?: size)? (?:up |down )?(?:(?:a )?(?:bit|little|lot|tad)|much|slightly|some|more|even)? ?(bigger|larger|smaller|tinier)(?: .{0,40})?$/,(all,size)=>'make the text '+(/big|larg/.test(size) ? 'bigger' : 'smaller')],
  [/^(?:go|take me|bring me|switch|get me|jump)(?: back)? (?:to )?(?:the |my )?(?:today|home|main)(?: (?:view|page|screen|list|tab))?$/,()=>'go home'],
  [/^(?:turn|switch) (?:the |my )?(dark|light|night) (?:mode|theme) (on|off)(?: .{0,40})?$/,(all,mode,on)=>`turn ${on} ${mode==='light' ? 'light' : 'dark'} mode`],
];
// "Gym done?", "rent Friday?" and "I paid the rent?" ask without a question word.
// Nothing may be changed for them. \`known\` tells whether words name a saved item.
// Returns the question in full, '' when it asks something else, null when it is a request.
const SAID=/^(?:what|when|how|why|where|who|which|did|do|does|is|are|am|was|were|have|has|had|any\w*|some\w*|can|could|would|will|shall|should|may|might|must|if|and|or|so|but|no|yes|tell|show|list|give|find|read me|add|create|new|remind|move|push|postpone|reschedule|mark|set|make|change|rename|delete|remove|skip|cancel|undo|open|go|turn|snooze|hide|put|plan|schedule|start|stop|log|tick|check|let|please|help|sure|really|i (?:can|could|should|may|might|need|have to|want|am|will)|i'm|it|that|this|them|these|those)\b/;
export function askedShort(text,known){
  const q=tidy(text).toLowerCase().replace(/[?!.]+$/,'').replace(/(?:,? (?:right|yeah|yes|correct|or no|or not|though|huh|already|yet|now|true|then))+$/,'').trim();
  const span=q.match(/^(?:and |so )?((?:this|the) (?:week|weekend)|the next few days)$/);
  if(span)return "what's on "+span[1].replace('the week','this week');
  if(!q || SAID.test(q))return null;
  const bare=name=>name.replace(/^(?:the|my|our) /,''), on=` ((?:on |this )?(?:${DAY}|weekend|week)(?: ${PART})?|tonight|this (?:${PART}))`;
  if(/^(?:all|everything|it all)(?: (?:is|all))* (?:done|finished|complete|completed)$/.test(q))return 'is everything done today';
  let hit=q.match(new RegExp(`^(.+?)(?: (?:is|are|was|were|has been|have been|got|all|already|just))* (done|finished|completed?|sorted|handled|(?!overdue)\\w{2,}ed|paid|sent|bought|made|taken)(?:${on})?$`));
  if(hit && !/^(?:i|we)\b/.test(hit[1]) && known(hit[1]))return `is ${bare(hit[1])} done${hit[3] ? ' '+hit[3] : ''}`;
  hit=q.match(new RegExp(`^(?:(?:i|we)(?:'ve| have)? )?(?:already |just )?(\\w+) (.+?)(?:${on})?$`));
  if(hit && /(?:ed|ought|aid|ent|ade|ook|did|got|ran|read|had)$/.test(hit[1]) && known(hit[2]))return `have i ${hit[1]} ${bare(hit[2])}${hit[3] ? ' '+hit[3] : ''}`;
  hit=q.match(new RegExp(`^(.+?)(?: (?:is|are))? (due|overdue|late|urgent|important|planned|scheduled|(?:still )?(?:pending|outstanding|open|to do))(?:${on})?$`));
  if(hit && known(hit[1]))return /pending|outstanding|open|to do/.test(hit[2]) ? `when is ${bare(hit[1])}` : `is ${bare(hit[1])} ${hit[2]}${hit[3] ? ' '+hit[3] : ''}`;
  hit=q.match(new RegExp(`^(.+?)(?: (?:is|are|on|for|is on))*${on}(?: at .+)?$`));
  if(hit && known(hit[1]))return `is ${bare(hit[1])} ${hit[2]}`;
  if(hit && /^(?:my |the )?(?:tasks?|habits?|events?|meetings?|appointments?|chores?|errands?|things|stuff|plans)$/.test(hit[1]))return `do i have any ${bare(hit[1])} ${hit[2]}`;
  hit=q.match(/^(.+?)(?: is)? (?:at|around|by) .+$/);
  if(hit && known(hit[1]))return `when is ${bare(hit[1])}`;
  return known(q) ? `when is ${bare(q)}` : '';
}
// Tried only when nothing else understood the sentence.
const LATER=[
  [new RegExp(`^(?:(?:do i|have i|is there|are there|have we|do we|did i)(?: have| got)? |got )?(?:any|some) (.+?)(?: (?:left|remaining|coming up|to do|still|outstanding|open|going on|for me))*(?: (?:for )?(today|tomorrow|this week|${DAY}))?$`),(all,what,when)=>`show my ${what.replace(/\b(?:stuff|things?)\b/,'items')}${when ? ' for '+when : ''}`],
  [/^(?:what|which) (.+?) (?:stuff|things|items|tasks)(?: (?:do i (?:still )?(?:have|need to do)|have i got|is|are|left|coming up|to do|still|remaining))*$/,(all,what)=>`show my ${what} items`],
  [/^(?:(?:do i have|have i got|is there) )?(?:anything|something) (?:for me )?(?:to do |to get |planned |that i can do |i can do |waiting )?(?:at|in|from) (?:the )?(.+)$/,(all,place)=>"what's at the "+place],
];
export const otherwise=text=>{
  const q=tidy(text).toLowerCase().replace(/[?.!]+$/,'');
  for(const [re,build] of LATER){const hit=q.match(re), out=hit && build(...hit);if(out && out!==q)return out;}
  return null;
};
// Null when the words are fine as they are. `busy`: items are in use.
const IN_USE=[
  [/^(?:when|what time) (?:should|do|can|must|will|could) i (?:start|begin|do it|do that|do this|start it|go)$/,()=>'when is it'],
  [/^what(?:'s| is) my streak$|^how(?:'s| is) my streak$/,()=>"what's its streak"],
  [/^(?:when|how long ago) did i(?: last| do it last| last do it)?$|^(?:the )?last time$|^when was (?:the )?last(?: time| one)?$/,()=>'when did i last do it'],
  [/^(?:when|what time|what day)(?:'s| is) (?:the )?next(?: one| time)?$/,()=>'when is it'],
  [/^how far$/,()=>'how far is it'],
];
export function sameAs(text,busy=false){
  if(busy){const q=tidy(text).toLowerCase().replace(/[?.!]+$/,'').replace(/^(?:and|so|okay|ok) (?=\S+ \S)/,'');for(const [re,build] of IN_USE)if(re.test(q))return build();}
  const state=readState(text,{busy});
  if(state)return state===tidy(text).toLowerCase().replace(/[?.!]+$/,'') ? null : state;
  const q=tidy(text).toLowerCase().replace(/[?.!]+$/,'').replace(/^(?:and|so|okay|ok|hey|now)[, ]+(?=\S+ \S)/,''), bare=QUESTION.test(q) ? q.replace(AROUND,'') : q;
  for(const [re,build] of ROWS){
    const hit=bare.match(re), out=hit && build(...hit);
    if(out && out!==q && !(busy && /^(?:next|anything else|top priority|what.* after (?:this|that))$/.test(q)))return out;
  }
  return bare!==q ? bare : null;
}
const QUESTION=/^(?:what|when|how|why|where|who|which|did|do|does|is|are|am|have|has|got|any|can|could|will|tell|show)\b/;

// A question about one saved item, whatever the order of its words: "how long did
// I block for the report", "what day am I meeting Omar for lunch".
const LOOSE=new Set(('a an the this that these those my our i i\'m i\'ve i\'d me we we\'re us you to for of on in at by with from as and or so then just now also too again still yet ever is are was were be been am do does did have has had having got get getting '
  +'go going gone goes make making made take takes taking took need needs want supposed suppose meant should shall must can could will would may gotta going gonna it its it\'s there one thing task habit event appointment meeting item class session visit '
  +'what what\'s when when\'s how how\'s where where\'s which who tell know right currently exactly actually please soon anytime sometime next week today tomorrow tonight day date time times up off out back over '
  +'finish finishing finished doing done start starting call calling pick picking buy buying see seeing meet book booking submit submitting pay paying return returning drop dropping send sending work working bring bringing play playing clean cleaning '
  +'schedule scheduled plan planned calendar list budget budgeted block blocked set aside allow allowed give gave given put long late overdue behind due deadline often many every daily weekly monthly goal target days priority important urgent put down place located location far along they them their those these').split(' '));
const CUES=[
  [/\b(?:reminder|reminders|alert|alarm|notification)\b/,()=>null],
  [/\bhow (?:late|overdue|behind|far behind)\b/,name=>`when is ${name} due`],
  [/\bhow (?:long|much time|many (?:minutes|hours))\b(?!.*\b(?:ago|since|until|till|left)\b)/,name=>`how long is ${name}`],
  [/\b(?:where|what place|which place|what location)\b/,name=>`where is ${name}`],
  [/\b(?:how often|how many (?:times|days)|goal|target|every day|(?:which|what) days)\b/,name=>`how often is ${name}`],
  [/\b(?:how important|priority|urgent)\b/,name=>`what's the priority of ${name}`],
  [/\b(?:when|what (?:day|date|time)|which day|due|deadline|(?:a|any) date)\b/,name=>`when is ${name}`],
];
// `locked` is the item in use, for "where are we meeting" and "how long is that".
export function askedItem(text,data,locked=null){
  const q=tidy(text).toLowerCase().replace(/[?.!,]+/g,' ').replace(/\s+/g,' ').trim();
  if(!QUESTION.test(q) || /\b(?:my|his|her|their) (?:wife|husband|son|daughter|kids?|mom|mother|dad|father|boss|friend|sister|brother)\b.* (?:have|has|going|doing)\b/.test(q))return null;
  const found=nearItems(q,data,4), near=locked && !(found[0]?.score>=.75) ? [{hid:locked.hid,name:locked.name,score:1,words:[]}] : found, top=near[0];
  if(!top)return null;
  const rivals=near.filter(row=>row.score>top.score-.12), cue=CUES.find(([re])=>re.test(q)), names=new Set([...top.words,...plainWords(top.name)]);
  const say=cue && cue[1](top.name);
  if(!say)return null;
  const left=q.split(' ').filter(word=>!LOOSE.has(word) && !plainWords(word).some(one=>names.has(one)) && !names.has(word));
  return {say,hid:top.hid,name:top.name,sure:top.score>=.95 && rivals.length===1 && !left.length,left};
}
