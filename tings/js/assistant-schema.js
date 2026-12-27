// Frozen local-assistant contract for Qwen3.8 (Ollama / LM Studio).
// The model thinks, then calls one of these tools. Tings validates arguments
// and never lets prose write localStorage. Keep this list short: tool schemas
// compete with thinking tokens.

const ASSISTANT_INTENTS = ['create_task','create_habit','create_event','create_setting','ask_today','ask_weather','ask_schedule','ask_items','ask_settings','complete_item','plan_item','delete_item','lookup_item','unclear','unsupported'];
const ASSISTANT_SETTING_KINDS = ['weather','location','busy','topic'];
const ASSISTANT_STEPS = ['classify','extract','complete','plan','delete','lookup','query','answer'];
const ASSISTANT_ANCHORS = ['fajr','sunrise','dhuhr','asr','maghrib','isha'];
const ASSISTANT_ANCHOR_ALIASES = {
  sunset:'maghrib', dusk:'maghrib', maghreb:'maghrib', magrib:'maghrib', magreb:'maghrib', mughrib:'maghrib',
  dawn:'fajr', fajar:'fajr', fajer:'fajr', fajir:'fajr', fadjr:'fajr', sunrise:'sunrise',
  noon:'dhuhr', zuhr:'dhuhr', dhuhr:'dhuhr', duhr:'dhuhr', zohr:'dhuhr', dohr:'dhuhr', dhohr:'dhuhr', zohar:'dhuhr', duhur:'dhuhr', zuhur:'dhuhr',
  afternoon:'asr', asr:'asr', asar:'asr', asur:'asr', asser:'asr',
  night:'isha', isha:'isha', ishaa:'isha', esha:'isha', ishah:'isha'
};
// Modest in-app assistant. Two follow-ups after the first answer, and at most
// four model calls, so a glitch cannot spin. A multi-item turn gets six.
const ASSISTANT_MAX_LLM_CALLS = 4;
const ASSISTANT_MAX_LLM_CALLS_BATCH = 6;
const ASSISTANT_MAX_FOLLOWUPS = 2;
const ASSISTANT_MAX_REPAIRS = 2;
// A continuation can fail after an expensive read tool has already returned.
// Retry once before surfacing an explicitly partial failure; never present the
// intermediate read as though the whole request completed.
const ASSISTANT_MAX_MODEL_RETRIES = 1;
const ASSISTANT_MAX_CLARIFY = 2;
const ASSISTANT_NAME_MAX = 60;
const ASSISTANT_INPUT_MAX = 12000;
const ASSISTANT_BATCH_MAX = 24;
const ASSISTANT_APPLY_MAX = 40;
const ASSISTANT_HEAVY_CHARS = 400;
// Compact late: small models need the transcript (and their own thinking)
// in context. 128k × 85% ≈ 111k tokens before we fold the trace.
const ASSISTANT_CONTEXT_COMPACT_AT = 0.85;
const ASSISTANT_DEFAULT_CONTEXT_TOKENS = 131072;
const ASSISTANT_CHARS_PER_TOKEN = 4;
const ASSISTANT_THINKING_REPLAY_MAX = 8000;
const ASSISTANT_THINKING_COMPACT_MAX = 240;
// Ollama num_predict counts thinking + the tool call. little-coder's default
// thinking budget is 4096; leave extra room so the model can still emit JSON.
const ASSISTANT_THINK_TOKENS = 4096;
const ASSISTANT_TOOL_TOKENS = 2048;
const ASSISTANT_BATCH_TOOL_TOKENS = 8192;
// A GLM reasoning pass is longer than a local model's, and max_tokens caps
// thinking plus the tool call together.
const ASSISTANT_GLM_THINK_TOKENS = 16384;

const ASSISTANT_READ_PURPOSE_PROPERTY = {
  type:['string','null'],
  enum:['answer','prepare_action',null],
  description:'Set prepare_action when this read is evidence for a later create/change/action in the same request. Tings will not consider the request finished until that action tool succeeds. Otherwise omit or use answer.'
};

const ASSISTANT_QUERY_FIELDS = [
  'name','kind','status','priority','importance','urgency','overdue_days','due_in_days',
  'days_since_last','frequency_per_week','duration_minutes','pinned','breakable',
  'completed_today','topic','place','weather_profile','scheduled_time'
];

const ASSISTANT_QUERY_PROPERTIES = {
  conditions:{
    type:['array','null'],
    description:'Optional AND filters. Examples: [{field:"priority",op:"eq",value:0},{field:"duration_minutes",op:"gte",value:30}]. importance is P0-P5 where 0 is most important; urgency is the app attention score where higher is more urgent.',
    items:{
      type:'object',
      required:['field','op','value'],
      properties:{
        field:{type:'string', enum:ASSISTANT_QUERY_FIELDS},
        op:{type:'string', enum:['eq','neq','gt','gte','lt','lte','contains']},
        value:{type:['string','number','boolean']}
      }
    }
  },
  sortBy:{type:['string','null'], enum:ASSISTANT_QUERY_FIELDS.concat([null]), description:'Field to sort by. Use importance for most/least important, urgency for urgent, and overdue_days for overdue.'},
  sortOrder:{type:['string','null'], enum:['asc','desc',null], description:'desc means most/highest/latest/longest; asc means least/lowest/earliest/shortest. Importance defaults asc because P0 is most important.'},
  position:{type:['integer','null'], description:'1-based result after filtering and sorting. Use 2 for second, 3 for third, and so on.'},
  limit:{type:['integer','null'], description:'Maximum sorted results when position is omitted.'},
  aggregate:{type:['string','null'], enum:['count','sum_duration','average_duration',null], description:'Return a computed count or duration aggregate instead of listing items.'}
};

const ASSISTANT_DRAFT_ITEM_PROPERTIES = {
  kind:{type:'string', enum:['task','habit','event']},
  create:{type:['boolean','string','null'], description:'true = the request adds something new; false = it changes an item that already exists. Omit only when the request could genuinely be either.'},
  habitKind:{type:['string','null'], description:'keepup/build, reduce/limit, or zero/stop'},
  repeatMode:{type:['string','null'],enum:['routine','opportunity',null],description:'opportunity = optional keepup eligible at its priority when place/weather fits, with no overdue or missed days. At most once per periodDays; uses existing visits without creating a trip. routine = normal required rhythm. Do not use reduce for optional activities.'},
  name:{type:['string','null'], description:'Short title only, e.g. Kettlebells. Never paste the rest of the sentence here. Omit/"it" to change currentDraft'},
  newName:{type:['string','null'], description:'Rename the current item'},
  emoji:{type:['string','null'], description:'emoji, or none'},
  emojiColor:{type:['string','null'], description:'teal, amber, red, purple, blue, green, pink, orange, indigo, cyan, lime, slate, or none'},
  durationMinutes:{type:['integer','string','null'], description:'The user\'s words or a minute count, such as "1.5 hours", "90 minutes", or "half an hour"'},
  priority:{type:['integer','string','null'], description:'0 critical … 5 someday, or urgent / someday'},
  topics:{type:['array','string','null'], items:{type:'string'}, description:'"health, wellness", catalog topic names, or none'},
  due:{type:['string','null'], description:'today, tomorrow, a weekday, or YYYY-MM-DD'},
  dueTime:{type:['string','null'], description:'24h HH:MM or 7pm'},
  repeat:{type:['string','null'], enum:['once','weekly','monthly',null], description:'For kind event: once, weekly, or monthly'},
  startDate:{type:['string','null'], description:'For kind event: start date (today, tomorrow, a weekday, or YYYY-MM-DD)'},
  startTime:{type:['string','null'], description:'For kind event: fixed start clock (24h HH:MM or 9am)'},
  until:{type:['string','null'], description:'For repeating event: end date YYYY-MM-DD, or none'},
  ordinalWeekdays:{type:['array','string','null'], items:{type:'string'}, description:'For monthly event: e.g. "first Monday of every month" or "last Friday"'},
  occurrenceDate:{type:['string','null'], description:'For editing one date of a repeating event: YYYY-MM-DD or date phrase'},
  cancelDate:{type:['boolean','string','null'], description:'With occurrenceDate on a repeating event: true cancels that date, false restores it'},
  dnd:{type:['boolean','string','null'], description:'Silence the phone with Do Not Disturb during this item or event (Android only)'},
  hardDue:{type:['boolean','string','null'], description:'true = due day is firm (no late days)'},
  planBy:{type:['string','null'], description:'keepup/reduce do-by date: today, tomorrow, or YYYY-MM-DD'},
  rhythm:{type:['string','null'], description:'plain English: "every Tuesday, Wednesday and Friday", "every two days", "three times in eight days", "every weekend", "five times a week"'},
  timesPerPeriod:{type:['integer','string','null'], description:'5, or "five". Use with periodDays, or skip and set rhythm instead'},
  periodDays:{type:['integer','string','null'], description:'7 with timesPerPeriod 5 means five times a week; 8 with 3 means three times in eight days'},
  weekdays:{type:['array','string','null'], items:{type:'string'}, description:'Tuesday, "Tue, Wed, Fri", weekdays, weekends, or omit for any day'},
  monthDays:{type:['array','string','null'], items:{type:'string'}, description:'"1, 15", "the 1st", "1st to 5th of every month", "first week of every month", or any'},
  preferredWeekdays:{type:['array','string','null'], items:{type:'string'}, description:'soft weekday preference, or none'},
  preferredMonthDays:{type:['array','string','null'], items:{type:'string'}, description:'soft month-day preference, or none'},
  windowText:{type:['string','null'], description:'allowed window as one string: "after sunset", "between 5pm and 7pm", "later of 6pm and sunset until isha", "from 15 minutes before sunrise to 2 hours after sunrise or 9am, whichever is earlier"'},
  preferredWindowText:{type:['string','null'], description:'preferred window, same phrasing as windowText'},
  earlyDays:{type:['integer','string','null'], description:'days it may start early, 0-60'},
  delayDays:{type:['integer','string','null'], description:'days it may stay on time late, 0-60'},
  breakable:{type:['boolean','string','null'], description:'true/split, or false/one session'},
  minChunkMinutes:{type:['integer','string','null'], description:'Shortest split in the user\'s words or minutes, such as "15 minutes" or "1.5 hours"'},
  autoMarkMinutes:{type:['integer','string','null'], description:'The user\'s words or minutes, such as "30 minutes" or "1.5 hours", or manual/off'},
  autoCompleteOnVisit:{type:['boolean','string','null'], description:'Mark done after visiting an explicitly allowed saved place during allowed hours and within the early window. Requires location access and a check-off item.'},
  trackValue:{type:['boolean','string','null'], description:'log a numeric value'},
  pinned:{type:['boolean','string','null']},
  snooze:{type:['string','null'], description:'off, 2 hours, until tomorrow, 3 days'},
  sharedDisplay:{type:['boolean','string','null'], description:'include on the shared display'},
  sharedComplete:{type:['boolean','string','null'], description:'allow completing from the shared display'},
  weatherProfile:{type:['string','null'], description:'catalog weather name, none, inherit, a new profile name, or "not raining"'},
  weatherText:{type:['string','null'], description:'plain English weather: "only if it is not raining and not freezing", or a patch like "prefer higher temperature". Tings creates a profile when none matches'},
  showWeather:{type:['boolean','string','null'], description:'show forecast on the card'},
  weatherAtPlace:{type:['boolean','string','null'], description:'forecast uses this item\'s place instead of home city'},
  weatherPlace:{type:['string','null'], description:'catalog place for anywhere-forecast, or none'},
  placeNames:{type:['array','string','null'], items:{type:'string'}, description:'catalog.places names only, or one string such as "home and mom\'s house". Never invent a place that is not in the catalog'},
  anywhere:{type:['boolean','null']},
  placePrefs:{type:['string','null'], description:'"Home high, Gym avoid"'},
  before:{type:['string','null'], description:'title of another item this should finish before, or none. That title may be saved, already staged this turn, or another row in this same call'},
  after:{type:['string','null'], description:'title of another item this should start after, or none. That title may be saved, already staged this turn, or another row in this same call'},
  order:{type:['string','null'], description:'adjacency only: "right after, same day" or "none". Put the other item’s title in before/after'},
  links:{type:['array','string','null'], items:{type:'string'}, description:'URL, tel:, "call 5551234", or none'},
  option:{type:['array','string','null'], items:{type:'string'}, description:'extra window "Tue 9am-11am at Home", or none'},
  needAsk:{type:'boolean'},
  ask:{type:['string','null']}
};

function assistantBatchItemProperties(){
  return Object.assign({}, ASSISTANT_DRAFT_ITEM_PROPERTIES, {
    name:{type:'string', description:'Short title only. Never paste the rest of the request here.'},
    placeNames:{type:['array','string','null'], items:{type:'string'}, description:'Saved catalog place, or a new name that also appears in places'}
  });
}

function assistantLooksLikeMultiItem(text){
  const s = String(text || '');
  if(!s)return false;
  const creates = (s.match(/\b(?:add|create|remind me to|new (?:task|habit|event))\b/gi) || []).length;
  if(creates >= 2)return true;
  if(/\b(?:add these|add all(?: of)?(?: these| them| this)?|add both|the following|a few things|several things|these items|set up my (?:week|semester|schedule))\b/i.test(s))return true;
  if(/\b(?:and also add|then add|plus add|as well as adding)\b/i.test(s))return true;
  return false;
}

function assistantRequestIsHeavy(text){
  return String(text || '').length >= (typeof ASSISTANT_HEAVY_CHARS === 'number' ? ASSISTANT_HEAVY_CHARS : 400);
}

function assistantRequestNeedsModel(text){
  return assistantLooksLikeMultiItem(text) || assistantRequestIsHeavy(text);
}

function assistantApplySelectorProperties(opts){
  const query = Object.assign({}, ASSISTANT_QUERY_PROPERTIES);
  delete query.aggregate;
  const out = {
    action:{type:['string','null'], enum:['edit','delete','snooze','show',null], description:'edit changes settings. delete removes the matched items. snooze hides them. show clears a snooze. Omit when the patch fields already say which.'},
    search:{type:['string','null'], description:'Name or topic fragment, such as dental. Matches the whole saved set, not only names already listed.'},
    kind:{type:['string','null'], enum:['all','task','habit','event',null]},
    status:{type:['string','null'], enum:['all','open','done','overdue',null]},
    names:{type:['array','string','null'], items:{type:'string'}, description:'Saved titles, or names copied from recent.items'},
    fromRecent:{type:['boolean','null'], description:'Start from the previous list (those, these, them)'},
    ...query
  };
  if(opts && opts.rest){
    out.rest = {type:['boolean','null'], description:'Items in the shared set that earlier groups did not take'};
  }
  return out;
}

function assistantApplyPatchProperties(){
  const out = {};
  Object.keys(ASSISTANT_DRAFT_ITEM_PROPERTIES).forEach(key => {
    if(key === 'name' || key === 'kind' || key === 'create' || key === 'needAsk' || key === 'ask')return;
    out[key] = ASSISTANT_DRAFT_ITEM_PROPERTIES[key];
  });
  return out;
}

function assistantApplyGroupProperties(){
  return Object.assign({}, assistantApplySelectorProperties({rest:true}), assistantApplyPatchProperties());
}

const ASSISTANT_TOOL_DEFS = {
  classify_intent:{
    description:'Classify only when you cannot call the final tool directly. create_task creates a new one-off action or reminder, even with a date; create_habit creates a repeating action; create_event creates a fixed-time single or repeating calendar event. plan_item plans or unplans a dated occurrence of an existing saved item or currentDraft. create_setting is a weather profile, place, busy time, or topic. ask_weather and ask_schedule use live data; availability, missed-item, agenda ranking, and what-if questions are ask_schedule. Broad saved-item analysis is ask_items. Put filtering, ranking, ordinals, counts, or duration totals into the final answer_schedule/answer_items call rather than deriving them yourself. Several questions or an action plus a question require a tool for every part. ask_settings covers saved configuration; lookup_item covers one item’s next time/history/stats/why. complete_item, plan_item, and delete_item preview actions. apply_items changes, snoozes, shows, or deletes a matching set. If a name or request is ambiguous, call find_item or ask_user instead of guessing. A whole-week reschedule, or deleting every saved item with no topic or name, is unsupported — not unclear. currentDraft and recent hold conversational context.',
    parameters:{
      type:'object',
      required:['intent'],
      properties:{
        intent:{type:'string', enum:ASSISTANT_INTENTS},
        reason:{type:'string'}
      }
    }
  },
  draft_item:{
      description:'Create or change one item in one call. Set create true when the request makes something new and false when it changes something that already exists — omit it only when the request could genuinely be either, and Tings will ask when the name is close to saved items. Fill every setting the user named or explicitly asked you to choose; omit the rest. name is a 1-3 word title. Put habitKind, topics, windowText, order, placePrefs, hardDue, and the rest in their own fields. before/after name another item by title, including one being created in this same turn. weatherText creates and attaches a weather profile when needed, so one item plus its new weather profile is one draft_item call. If currentDraft is set, "it" means that item — keep its name and hid. Prefer plain strings. Do not nest window or place objects — a nested object is how tool JSON gets cut off. Several items in one request belong in draft_batch, not repeated draft_item calls.',
    parameters:{
      type:'object',
      properties:ASSISTANT_DRAFT_ITEM_PROPERTIES
    }
  },
  draft_batch:{
    description:'Create several new items from one request — a list, a pasted schedule, two habits, errands plus places, or calendar events. Call this once instead of many draft_item calls. Each item uses the same fields as draft_item (kind task, habit, or event). Fixed-time meetings or classes use kind event with repeat, startDate, startTime, weekdays/ordinalWeekdays, and durationMinutes. Skip a row that is TBA with no days and no times. Unknown place names go in places with a dummy address — do not ask. The user will set the real address later. One new item, even with a long instruction, is still draft_item. Changing, snoozing, or deleting items that already exist is apply_items, not draft_batch. before/after may name another row in this call, or a draft already staged this turn.',
    parameters:{
      type:'object',
      required:['items'],
      properties:{
        places:{
          type:'array',
          items:{
            type:'object',
            properties:{
              name:{type:'string', description:'New place, room, or building'},
              address:{type:['string','null'], description:'Dummy address is fine'}
            }
          }
        },
        items:{
          type:'array',
          items:{
            type:'object',
            properties:assistantBatchItemProperties()
          }
        }
      }
    }
  },
  apply_items:{
    description:'Change, snooze, show, or delete saved tasks, habits, and events that match a topic, name, or filter. Tings selects the members. Do not invent the list and do not call draft_item once per row. search "dental" matches every saved name or topic, including ones that were not listed yet. names are exact titles. fromRecent true is those/these/them from the previous list. conditions, sortBy, sortOrder, position, and limit work like answer_items. One shared change puts the patch on this call: durationMinutes 180 or "3 hours", snooze "3 days", priority, topics, windowText, dnd, and the other draft_item fields. Different changes use groups. rest true on a later group takes whatever the earlier groups left. action delete removes the set; snooze hides it; show clears a snooze. Deleting every saved item with no topic, name, or filter is unsupported. One item is still draft_item or delete_item.',
    parameters:{
      type:'object',
      properties:Object.assign({}, assistantApplySelectorProperties(), assistantApplyPatchProperties(), {
        groups:{
          type:['array','null'],
          description:'Different changes for different subsets of the same search, names, or previous list.',
          items:{
            type:'object',
            properties:assistantApplyGroupProperties()
          }
        }
      })
    }
  },
  draft_setting:{
    description:'Create or change a settings row — weather profile, place, busy time, or topic — not a habit or task. name is a short title. For weather, weatherText is the rules as one string; a follow-up patches currentDraft.rules (prefer higher/lower, harder/softer bounds) without dropping other metrics. For a place, address is the search query (lat/lng if known). For busy time, windowText and days. If currentDraft is a setting, keep its kind and name and only add the new fields.',
    parameters:{
      type:'object',
      required:['kind','name'],
      properties:{
        kind:{type:'string', enum:ASSISTANT_SETTING_KINDS},
        name:{type:['string','null'], description:'Short title: Barbecuing, Gym, Sleep, health'},
        newName:{type:['string','null']},
        weatherText:{type:['string','null'], description:'Weather rules in English. On a change this MERGES onto currentDraft.rules — do not repeat rules you are not changing. Each metric may have low, medium, or high priority. Relative preferences are evaluated against the available seven-day forecast, not a fixed seasonal baseline. Examples: "prefer higher feels-like temperature, high priority", "wind under 25mph hard", "rain chance under 20, prefer lower, low priority"'},
        address:{type:['string','null'], description:'Place search query or street address'},
        lat:{type:['number','string','null']},
        lng:{type:['number','string','null']},
        windowText:{type:['string','null'], description:'Busy window, same phrasing as item windowText'},
        days:{type:['array','string','null'], items:{type:'string'}, description:'Busy weekdays, or omit for every day'}
      }
    }
  },
  complete_item:{
    description:'Log an existing item, or undo its latest completion from today or a named day. Tings previews before saving. Include minutes for a habit chunk, value for a tracked measurement, note for optional log detail, and date when the completion was on an earlier day.',
    parameters:{
      type:'object',
      required:[],
      properties:{
        name:{type:'string'},
        latest:{type:'boolean',description:'Undo the most recent completion today across all items; name may be omitted.'},
        action:{type:['string','null'], enum:['log','undo_today','undo',null], description:'log by default; undo_today or undo removes the latest completion on date, or today when date is omitted'},
        date:{type:['string','null'], description:'today, yesterday, last Friday, a weekday, or YYYY-MM-DD. Omit to log now or undo today.'},
        minutes:{type:['integer','string','null'], description:'The user\'s words or a minute count, such as "1.5 hours" or "20 minutes"'},
        value:{type:['number','string','null'], description:'optional numeric tracked value'},
        note:{type:['string','null'], description:'optional short note about this completion'}
      }
    }
  },
  plan_item:{
    description:'Plan or unplan one occurrence of an existing task/habit on a date. This is a one-day plan, not a change to the recurring schedule or due date. An optional time makes it a fixed appointment; an optional saved place applies only to that day. Tings previews before saving.',
    parameters:{
      type:'object',
      required:['name','date'],
      properties:{
        name:{type:'string'},
        action:{type:['string','null'], enum:['add','remove',null], description:'add by default; remove unplans that date'},
        date:{type:'string', description:'today, tomorrow, a weekday, or YYYY-MM-DD'},
        time:{type:['string','null'], description:'optional fixed clock, such as 3pm or 15:00'},
        place:{type:['string','null'], description:'optional saved catalog place for this occurrence'}
      }
    }
  },
  lookup_item:{
    description:'Answer a question about one existing item. name may be a fragment, nickname, typo, or the whole question — Tings ranks saved titles and uses a unique match. If several titles could fit, Tings asks instead of guessing. summary includes next planned time and last completion; history lists recent logs; stats gives pace/streak/progress; why explains planner placement. Set purpose prepare_action when the lookup is research for a later action in this request.',
    parameters:{
      type:'object',
      required:['name'],
      properties:{
        name:{type:'string', description:'Saved title, a distinctive word from it, or the user’s phrasing'},
        query:{type:['string','null'], enum:['summary','history','stats','why',null]},
        date:{type:['string','null'], description:'for why: today, tomorrow, a weekday, or YYYY-MM-DD'},
        purpose:ASSISTANT_READ_PURPOSE_PROPERTY
      }
    }
  },
  find_item:{
    description:'Search saved tasks/habits by a name fragment, nickname, typo, or the whole question. Tings ranks deterministic fuzzy matches. Use this when the spoken name may not match the saved title. If several could fit, Tings asks the user — do not guess. Set action when this search is for a lookup, completion, plan, or deletion so a name clarification continues the same action. After a unique match, call the requested tool with that exact name.',
    parameters:{
      type:'object',
      required:['query'],
      properties:{
        query:{type:'string', description:'Name fragment, nickname, or the user’s phrasing'},
        limit:{type:['integer','null'], description:'max matches, default 5'},
        action:{type:['string','null'], enum:['lookup','complete','plan','delete',null], description:'operation to resume after name clarification'}
      }
    }
  },
  delete_item:{
    description:'Find one existing task or habit by name and preview removing it. Tings always asks for confirmation before deletion.',
    parameters:{
      type:'object',
      required:['name'],
      properties:{name:{type:'string'}}
    }
  },
  answer_items:{
    description:'Query saved tasks, habits, and events with deterministic facts, filters, sorting, ordinals, counts, and duration totals. list handles broad questions such as most urgent, second most important, overdue P0 habits longer than 30 minutes, upcoming events, or how many pinned tasks exist. Use conditions for AND filters, sortBy/sortOrder for ranking, position for first/second/etc., and aggregate for counts or duration math. progress is the concise today summary. Never filter, rank, count, or calculate from a returned list yourself—put the full operation in this tool call. If the request has another independent clause, call its matching tool too.',
    parameters:{
      type:'object',
      required:['query'],
      properties:{
        query:{type:'string', enum:['list','progress']},
        kind:{type:['string','null'], enum:['all','task','habit','event',null]},
        status:{type:['string','null'], enum:['all','open','done','overdue',null]},
        search:{type:['string','null'], description:'optional name or topic text filter'},
        ...ASSISTANT_QUERY_PROPERTIES,
        purpose:ASSISTANT_READ_PURPOSE_PROPERTY
      }
    }
  },
  answer_settings:{
    description:'List configured places, weather profiles, topics, or busy times. Use this for questions about saved settings, importing ICS/PDF meetings, phone calendar sync, phone notifications/alarms, pairing/sharing displays, or Android widgets. Returns verified capabilities and a button to the relevant controls; it never pretends OS permission or file selection has happened.',
    parameters:{
      type:'object',
      required:['kind'],
      properties:{
        kind:{type:'string', enum:['places','weather','topics','busy','calendar','reminders','sharing','widgets','assistant']},
        query:{type:'string',enum:['greeting','thanks','identity','help','joke','date'],description:'Only for kind assistant.'},
        purpose:ASSISTANT_READ_PURPOSE_PROPERTY
      }
    }
  },
  answer_weather:{
    description:'Answer from the real forecast. Tings computes every number and time. query day = a date. query window = a span; omit end for the rest of the day. query hours = which time matches. query best ranks the next seven days using a saved item’s weighted weather profile. Lowest wind after 5pm = query hours, start 5pm, sortBy wind, sortOrder asc, position 1. Relatively hot with very low wind = conditions temperature relative high AND wind relative very_low. query item = weather fit for a saved item; pass start even when it is not already planned ("Badminton after 5pm"). query compare = two times (start vs compareStart), such as 5pm vs 1 hour before sunset, with name when a habit’s rules should decide.',
    parameters:{
      type:'object',
      required:['query'],
      properties:{
        query:{type:'string', enum:['day','window','item','hours','compare','best']},
        date:{type:['string','null'], description:'today, tomorrow, a weekday, or YYYY-MM-DD. Default today'},
        start:{type:['string','null'], description:'5pm, 17:00, sunset, or 1 hour before sunset. For after 5pm, set start and omit end'},
        end:{type:['string','null'], description:'6pm, 18:00, or sunset. Omit for the rest of the day'},
        compareStart:{type:['string','null'], description:'Second moment for query compare: 7pm or 1 hour before sunset'},
        name:{type:['string','null'], description:'Saved item for query item or compare'},
        durationMinutes:{type:['integer','string','null'], description:'Session length in the user\'s words or minutes, such as "1.5 hours". Defaults to the item duration or 60'},
        conditions:{
          type:['array','null'],
          description:'AND filters for query hours. metric is temperature, feels, rain, wind, gusts, or uv. Absolute: op gte/lte/gt/lt/eq and value in the display unit. Relative: relative high, low, very_high, or very_low.',
          items:{
            type:'object',
            properties:{
              metric:{type:'string'},
              op:{type:['string','null']},
              value:{type:['number','string','null']},
              relative:{type:['string','null']}
            }
          }
        },
        sortBy:{type:['string','null'], description:'temperature, feels, rain, wind, gusts, or uv'},
        sortOrder:{type:['string','null'], enum:['asc','desc',null], description:'asc = lowest/coolest/driest. desc = highest/warmest/wettest'},
        position:{type:['integer','null'], description:'1-based hour after sorting. 1 is the best match'},
        limit:{type:['integer','null'], description:'How many matching hours to list'},
        purpose:ASSISTANT_READ_PURPOSE_PROPERTY
      }
    }
  },
  answer_schedule:{
    description:'Query the real plan. free = open time; freest = freest week day; conflict = what a new time window displaces; missed = today\'s missed-pill list; day = one day agenda; week = week overview. For arbitrary compound questions over missed/day items, use conditions, sortBy/sortOrder, position, limit, and aggregate so Tings performs every filter, ranking, ordinal, count, or duration calculation. Example: "second most overdue thing I missed" = query missed, sortBy overdue_days, sortOrder desc, position 2. Example: "shortest urgent habit tomorrow" = query day, date tomorrow, conditions urgency gte 80 and kind eq habit, sortBy duration_minutes, sortOrder asc, position 1. Legacy select supports most important/frequent/longest. Never derive an answer yourself from the returned list.',
    parameters:{
      type:'object',
      required:['query'],
      properties:{
        query:{type:'string', enum:['free','freest','conflict','missed','day','week']},
        date:{type:['string','null'], description:'today, tomorrow, a weekday, or YYYY-MM-DD. Default today'},
        start:{type:['string','null'], description:'window start: 5pm or 17:00'},
        end:{type:['string','null'], description:'window end: 6pm or 18:00'},
        after:{type:['string','null'], description:'free only: search only after this clock, such as "after 5pm". Not an exact window'},
        before:{type:['string','null'], description:'free only: search only before this clock, such as "before 7pm"'},
        minutes:{type:['integer','string','null'], description:'The user\'s words or a minute count, such as "1.5 hours" or "45 minutes"'},
        select:{type:['string','null'], enum:['most_important','most_frequent','longest',null], description:'Compute one ranked choice from query day or missed. Omit for the full list.'},
        ...ASSISTANT_QUERY_PROPERTIES,
        purpose:ASSISTANT_READ_PURPOSE_PROPERTY
      }
    }
  },
  ask_user:{
    description:'Ask the user one short question when you are confused, two Tings actions could fit, a catalog match is ambiguous, or a required field is missing. Do not guess. One question, optional short choices. Tings allows two clarification questions in a row, then stops.',
    parameters:{
      type:'object',
      required:['question'],
      properties:{
        question:{type:'string'},
        choices:{type:['array','null'], items:{type:'string'}}
      }
    }
  }
};

function assistantOllamaTools(names){
  return names.map(name => ({
    type:'function',
    function:{
      name,
      description:ASSISTANT_TOOL_DEFS[name].description,
      parameters:ASSISTANT_TOOL_DEFS[name].parameters
    }
  }));
}

function assistantIsSettingKind(kind){
  return ASSISTANT_SETTING_KINDS.indexOf(kind) >= 0;
}

function assistantIsItemKind(kind){
  return kind === 'habit' || kind === 'task' || kind === 'event';
}

function assistantStepTools(step){
  // The first model pass may call the final tool directly. classify_intent is
  // retained for models that prefer a two-step plan, not as a mandatory gate.
  if(step === 'classify')return ['classify_intent','draft_item','draft_setting','draft_batch','apply_items','complete_item','plan_item','delete_item','lookup_item','find_item','answer_weather','answer_schedule','answer_items','answer_settings','ask_user'];
  if(step === 'extract')return ['draft_item','draft_setting','draft_batch','apply_items','complete_item','plan_item','delete_item','lookup_item','find_item','answer_weather','answer_schedule','answer_items','answer_settings','ask_user'];
  if(step === 'complete')return ['complete_item','find_item','ask_user'];
  if(step === 'plan')return ['plan_item','find_item','ask_user'];
  if(step === 'delete')return ['delete_item','apply_items','find_item','ask_user'];
  if(step === 'lookup')return ['lookup_item','find_item','ask_user'];
  // A read is often research for a later action (find a free slot, then create
  // the habit). Keep creation tools available after reads so the state machine
  // cannot strand a compound request in an answer-only state.
  if(step === 'query')return ['answer_weather','answer_schedule','answer_items','answer_settings','lookup_item','find_item','draft_item','draft_setting','draft_batch','apply_items','complete_item','plan_item','delete_item','ask_user'];
  if(step === 'answer')return ['lookup_item','find_item','answer_weather','answer_schedule','answer_items','answer_settings','draft_item','draft_setting','draft_batch','apply_items','complete_item','plan_item','delete_item','ask_user'];
  return ['ask_user'];
}

function assistantWideSession(session){
  return Boolean(session && (session.wide || session.bulk));
}

function assistantStepPredict(step, session){
  const wide = typeof assistantWideSession === 'function' ? assistantWideSession(session) : Boolean(session && session.bulk);
  if(step === 'extract' || step === 'classify'){
    // The model, not a text pre-parser, decides whether the request needs
    // draft_batch. Give the first pass enough room to emit a large batch even
    // though the session cannot be labelled "wide" before the model reads it.
    const toolTokens = wide
      ? (typeof ASSISTANT_BATCH_TOOL_TOKENS === 'number' ? ASSISTANT_BATCH_TOOL_TOKENS : 8192)
      : step === 'classify'
        ? (typeof ASSISTANT_BATCH_TOOL_TOKENS === 'number' ? ASSISTANT_BATCH_TOOL_TOKENS : 8192)
        : ASSISTANT_TOOL_TOKENS;
    return ASSISTANT_THINK_TOKENS + toolTokens;
  }
  if(step === 'query' || step === 'answer')return ASSISTANT_THINK_TOKENS + 1024;
  return ASSISTANT_THINK_TOKENS + 512;
}

function stripAssistantThink(text){
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi,'')
    .replace(/<think>[\s\S]*$/i,'')
    .trim();
}

function repairAssistantJson(raw){
  let s = String(raw || '').trim();
  if(!s)return {ok:false, error:'PARSE_FAIL', detail:'no JSON object'};
  s = s.replace(/,\s*([}\]])/g, '$1');
  try{
    return {ok:true, value:JSON.parse(s)};
  }catch(_){}
  s = s.replace(/,?\s*"[^"\\]*(?:\\.[^"\\]*)*"?\s*$/, '');
  s = s.replace(/,?\s*"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*(?:true|false|null|-?\d+(?:\.\d+)?|"[^"\\]*(?:\\.[^"\\]*)*"?)?\s*$/, '');
  s = s.replace(/,?\s*"[^"\\]*(?:\\.[^"\\]*)*"\s*:\s*$/, '');
  s = s.replace(/,\s*$/, '');
  const extraArr = (s.match(/\[/g) || []).length - (s.match(/\]/g) || []).length;
  const extraObj = (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length;
  if(extraArr > 0)s += ']'.repeat(extraArr);
  if(extraObj > 0)s += '}'.repeat(extraObj);
  try{
    const value = JSON.parse(s);
    if(value && typeof value === 'object')return {ok:true, value, repaired:true};
  }catch(err){
    return {ok:false, error:'PARSE_FAIL', detail:String(err && err.message || err)};
  }
  return {ok:false, error:'PARSE_FAIL', detail:'no JSON object'};
}

function extractJsonObject(text){
  const stripped = stripAssistantThink(text);
  const fence = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : stripped;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  const raw = start < 0
    ? ''
    : (end > start ? body.slice(start, end + 1) : body.slice(start));
  if(!raw)return {ok:false, error:'PARSE_FAIL', detail:'no JSON object'};
  return repairAssistantJson(raw);
}

function assistantNormalizeToolCall(raw){
  if(!raw || typeof raw !== 'object')return null;
  const fn = raw.function && typeof raw.function === 'object' ? raw.function : raw;
  const name = String(fn.name || raw.name || '').trim();
  if(!name)return null;
  let args = fn.arguments != null ? fn.arguments : raw.arguments;
  if(typeof args === 'string'){
    const parsed = extractJsonObject(args);
    if(!parsed.ok)return {name, args:null, parseError:parsed.detail};
    args = parsed.value;
  }
  if(!args || typeof args !== 'object' || Array.isArray(args))args = {};
  return {id:String(raw.id || ''), name, args};
}

function assistantParseReply(raw, stepHint){
  const msg = raw && raw.message && typeof raw.message === 'object'
    ? raw.message
    : (raw && typeof raw === 'object' ? raw : {});
  const thinking = String(msg.thinking || msg.reasoning || msg.reasoning_content || '');
  const content = String(msg.content || '');
  const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const toolCalls = rawCalls.map(assistantNormalizeToolCall).filter(Boolean);
  if(!toolCalls.length && content){
    const parsed = extractJsonObject(content);
    if(parsed.ok && parsed.value && typeof parsed.value === 'object'){
      const name = String(parsed.value.tool || parsed.value.name || '').trim();
      if(name && ASSISTANT_TOOL_DEFS[name]){
        const args = parsed.value.arguments && typeof parsed.value.arguments === 'object'
          ? parsed.value.arguments
          : parsed.value;
        toolCalls.push({id:'', name, args});
      }else if(Array.isArray(parsed.value.items)){
        toolCalls.push({id:'', name:'draft_batch', args:parsed.value});
      }else if(parsed.value.kind && parsed.value.name && assistantIsSettingKind(parsed.value.kind)){
        toolCalls.push({id:'', name:'draft_setting', args:parsed.value});
      }else if(parsed.value.kind && parsed.value.name){
        toolCalls.push({id:'', name:'draft_item', args:parsed.value});
      }else if(parsed.value.name && (parsed.value.windowText || parsed.value.rhythm || parsed.value.durationMinutes != null || parsed.value.kind || parsed.value.weatherText || parsed.value.address)){
        toolCalls.push({
          id:'',
          name:assistantIsSettingKind(parsed.value.kind) ? 'draft_setting' : 'draft_item',
          args:parsed.value
        });
      }else if(ASSISTANT_INTENTS.includes(parsed.value.intent)){
        toolCalls.push({id:'', name:'classify_intent', args:parsed.value});
      }else if(parsed.value.name && (stepHint === 'complete' || parsed.value.done || parsed.value.complete)){
        toolCalls.push({id:'', name:'complete_item', args:parsed.value});
      }
    }
  }
  if(!toolCalls.length && raw && raw._parseError){
    toolCalls.push({id:'', name:'', args:null, parseError:String(raw._parseError)});
  }
  return {role:'assistant', content, thinking, toolCalls};
}

function assistantEstimateTokens(value){
  if(value == null || value === '')return 0;
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil(s.length / ASSISTANT_CHARS_PER_TOKEN);
}

function assistantMessageTokens(msg){
  if(!msg || typeof msg !== 'object')return 0;
  let n = 6 + assistantEstimateTokens(msg.role) + assistantEstimateTokens(msg.content);
  if(msg.thinking)n += assistantEstimateTokens(msg.thinking);
  if(msg.tool_calls)n += assistantEstimateTokens(msg.tool_calls);
  return n;
}

function assistantPromptTokens(messages, tools){
  let n = 0;
  for(const msg of messages || [])n += assistantMessageTokens(msg);
  if(tools && tools.length)n += assistantEstimateTokens(tools);
  return n;
}

function assistantGuessContextLimit(model){
  const s = String(model || '').toLowerCase();
  if(/qwen3\.8|qwen3-8|qwen3\.5|qwen3/.test(s))return 131072;
  if(/qwen/.test(s))return 131072;
  if(/glm[-_ ]?5\.[23]/.test(s))return 1000000;
  if(/glm/.test(s))return 200000;
  return ASSISTANT_DEFAULT_CONTEXT_TOKENS;
}

function assistantReadPromptTokens(raw){
  if(!raw || typeof raw !== 'object')return 0;
  const n = Number(raw.prompt_eval_count);
  if(Number.isFinite(n) && n > 0)return Math.round(n);
  const usage = raw.usage;
  if(usage && typeof usage === 'object'){
    const p = Number(usage.prompt_tokens != null ? usage.prompt_tokens : usage.input_tokens);
    if(Number.isFinite(p) && p > 0)return Math.round(p);
  }
  return 0;
}

function assistantShouldCompact(used, limit, at){
  const threshold = at != null ? Number(at) : ASSISTANT_CONTEXT_COMPACT_AT;
  return limit > 0 && used / limit >= threshold;
}

function assistantTrimThinking(text, maxChars){
  const s = String(text || '').trim();
  const max = maxChars != null ? maxChars : ASSISTANT_THINKING_REPLAY_MAX;
  if(!s || s.length <= max)return s;
  return `…${s.slice(s.length - max)}`;
}

function assistantCompactFacts(parsed){
  if(!parsed || typeof parsed !== 'object')return null;
  const out = {};
  const pairs = [
    ['intent', parsed.intent],
    ['name', parsed.itemName],
    ['durationMinutes', parsed.durationMinutes],
    ['due', parsed.due],
    ['dueTime', parsed.dueTime],
    ['window', parsed.window],
    ['places', parsed.places],
    ['weather', parsed.weather],
    ['weatherHints', parsed.weatherHints],
    ['settingKind', parsed.settingKind],
    ['address', parsed.address],
    ['rhythm', parsed.rhythm],
    ['priority', parsed.priority],
    ['newName', parsed.newName]
  ];
  for(const [key, value] of pairs){
    if(value == null || value === '' || value === false)continue;
    if(Array.isArray(value) && !value.length)continue;
    if(key === 'weatherHints' && !value.mentioned)continue;
    if(key === 'intent' && value === 'unclear')continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

function assistantCompactDraft(draft){
  if(!draft || !draft.name)return null;
  if(typeof assistantIsSettingKind === 'function' && assistantIsSettingKind(draft.kind)){
    const out = {kind:draft.kind, name:draft.name};
    if(draft.settingId)out.settingId = draft.settingId;
    if(draft.kind === 'weather'){
      const rules = typeof assistantDraftWeatherRules === 'function'
        ? assistantDraftWeatherRules(draft)
        : ((draft.weatherProposed && draft.weatherProposed.rules) || []);
      const chips = typeof assistantWeatherRulesSummary === 'function'
        ? assistantWeatherRulesSummary(rules)
        : [];
      if(chips.length)out.rules = chips;
    }
    if(draft.address)out.address = draft.address;
    if(draft.window)out.window = draft.window;
    if(Array.isArray(draft.allowedWeekdays) && draft.allowedWeekdays.length)out.days = draft.allowedWeekdays.slice();
    return out;
  }
  const out = {kind:draft.kind || null, name:draft.name};
  if(draft.hid)out.hid = draft.hid;
  if(draft.habitKind && draft.habitKind !== 'keepup')out.habitKind = draft.habitKind;
  if(draft.emoji)out.emoji = draft.emoji;
  if(draft.emojiBgColor)out.emojiColor = draft.emojiBgColor;
  if(draft.durationMinutes != null)out.durationMinutes = draft.durationMinutes;
  if(draft.priority != null)out.priority = draft.priority;
  if(Array.isArray(draft.topics) && draft.topics.length)out.topics = draft.topics.slice();
  if(draft.window)out.window = draft.window;
  if(draft.preferredWindow)out.preferredWindow = draft.preferredWindow;
  if(draft.weather)out.weather = {mode:draft.weather.mode, name:draft.weather.name || null};
  if(draft.places && draft.places.names && draft.places.names.length)out.places = draft.places.names;
  if(draft.locationPrefs && draft.places && Array.isArray(draft.places.ids)){
    const prefs = draft.places.ids.map((id, i) => {
      const level = draft.locationPrefs[id];
      const name = draft.places.names && draft.places.names[i];
      return level && name ? `${name} ${level}` : null;
    }).filter(Boolean);
    if(prefs.length)out.placePrefs = prefs.join(', ');
  }
  if(draft.kind === 'habit'){
    if(draft.timesPerPeriod != null)out.timesPerPeriod = draft.timesPerPeriod;
    if(draft.periodDays != null)out.periodDays = draft.periodDays;
    if(Array.isArray(draft.allowedWeekdays) && draft.allowedWeekdays.length)out.weekdays = draft.allowedWeekdays.slice();
    if(Array.isArray(draft.allowedMonthDays) && draft.allowedMonthDays.length)out.monthDays = draft.allowedMonthDays.slice();
    if(Array.isArray(draft.preferredWeekdays) && draft.preferredWeekdays.length)out.preferredWeekdays = draft.preferredWeekdays.slice();
    if(Array.isArray(draft.preferredMonthDays) && draft.preferredMonthDays.length)out.preferredMonthDays = draft.preferredMonthDays.slice();
  }
  if(draft.kind === 'event' && draft.appointment){
    out.repeat = draft.appointment.repeat;
    out.startDate = draft.appointment.startDate;
    if(draft.appointment.startMinute != null && typeof assistantClockLabel === 'function'){
      out.startTime = assistantClockLabel(draft.appointment.startMinute);
    }
    if(Array.isArray(draft.appointment.weekdays) && draft.appointment.weekdays.length){
      out.weekdays = draft.appointment.weekdays.slice();
    }
    if(Array.isArray(draft.appointment.ordinalWeekdays) && draft.appointment.ordinalWeekdays.length){
      out.ordinalWeekdays = draft.appointment.ordinalWeekdays.slice();
    }
    if(draft.appointment.until)out.until = draft.appointment.until;
  }
  if(typeof draft.dnd === 'boolean')out.dnd = draft.dnd;
  if(draft.dueDate != null)out.dueDate = draft.dueDate;
  if(draft.dueTime)out.dueTime = draft.dueTime;
  if(draft.earlyWindowDays != null)out.earlyDays = draft.earlyWindowDays;
  if(draft.delayAllowanceDays != null)out.delayDays = draft.delayAllowanceDays;
  if(draft.breakable != null)out.breakable = draft.breakable;
  if(draft.minChunkMinutes != null)out.minChunkMinutes = draft.minChunkMinutes;
  if(draft.autoMarkMinutes !== undefined)out.autoMarkMinutes = draft.autoMarkMinutes;
  if(draft.autoCompleteOnVisit != null)out.autoCompleteOnVisit = draft.autoCompleteOnVisit;
  if(draft.trackValue)out.trackValue = true;
  if(draft.pinned)out.pinned = true;
  if(draft.hardDue)out.hardDue = true;
  if(Array.isArray(draft.scheduleOptions) && draft.scheduleOptions.length)out.options = draft.scheduleOptions.length;
  if(Array.isArray(draft.scheduleLinks) && draft.scheduleLinks.length){
    out.order = draft.scheduleLinks.map(link => `${link.direction} ${link.name || link.anchorHid}`).join(', ');
  }
  if(Array.isArray(draft.links) && draft.links.length){
    out.links = draft.links.map(link => String(link && (link.value || link) || '').slice(0, 48)).filter(Boolean).slice(0, 3);
  }
  return out;
}

function assistantLastSteeringText(messages){
  for(let i = (messages || []).length - 1; i >= 0; i -= 1){
    const msg = messages[i];
    if(!msg || msg.role !== 'user')continue;
    const c = String(msg.content || '');
    if(/That tool call was invalid|was cut off|Do not call a tool|FLAT strings|You thought but did not call|Call (?:set_|draft_|complete_|lookup_)|currentDraft is the item|The user is changing currentDraft|weather profile, place, busy time/i.test(c)){
      return c;
    }
    return '';
  }
  return '';
}

function assistantReplayMessage(parsed, originalCalls){
  const msg = {role:'assistant', content:parsed.content || ''};
  if(parsed.thinking)msg.thinking = assistantTrimThinking(parsed.thinking, ASSISTANT_THINKING_REPLAY_MAX);
  const calls = originalCalls || parsed.toolCalls || [];
  if(calls.length){
    msg.tool_calls = calls.map((call,i)=>({
      id:call.id || `call_${i}`,
      type:'function',
      function:{
        name:call.name,
        arguments:typeof call.args === 'string' ? call.args : JSON.stringify(call.args || {})
      }
    }));
  }
  return msg;
}
