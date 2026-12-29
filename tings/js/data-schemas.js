// Local storage, normalization, quota pruning, and date/text helpers.
//
// ─────────────────────────────────────────────────────────────────────────
// DATA SCHEMAS — JSDoc typedefs
// Source of truth for Habit and Settings shapes. Mirrors the normalize()
// output below. When porting to React Native, these become TypeScript
// interfaces in src/types/ with no field changes.
// ─────────────────────────────────────────────────────────────────────────

/**
 * A single log entry. Either a bare timestamp (ms) for an actual occurrence,
 * a planned-future entry, or an enriched actual with optional numeric value
 * (e.g. weight), minutes (chunk progress on breakable items), and/or a
 * free-form text note. Day plans may carry `timed` (hard clock) and
 * `locationId` (one-day place override); plan-by (`planByDate`) is separate.
 * @typedef {(number|{ts:number,plan:true,timed?:true,locationId?:string}|{ts:number,value?:number,minutes?:number,note?:string,source?:'calendar'|'shared_display'|'native_alarm'|'native_widget'|'location_visit',operationId?:string})} LogEntry
 */

/**
 * A habit. Stored in the habits array under the `tings_v2` localStorage key.
 * The same record shape expresses all four item kinds via `type`; the fields
 * below marked with TaskFields only carry meaning for that type.
 * @typedef {Object} Habit
 * @property {string} hid                     — stable opaque id (crypto.randomUUID()), never user-displayed. Used by other habits' time anchors. Generated on first normalize; legacy records get one transparently.
 * @property {string} name                    — display name (max 60 chars)
 * @property {'keepup'|'reduce'|'zero'|'task'} type  — build / limit / stop / one-off
 * @property {'weather'|'location'} conditionTrigger — which condition activates an optional habit
 * @property {number} conditionRadiusM — proximity to a selected place center, in metres
 * @property {'routine'|'opportunity'} repeatMode — regular rhythm, or conditional keepup whose target is the minimum day gap
 * @property {boolean} trackOnly              — limits only: count it without planning time for it; missing/false keeps it on the agenda
 * @property {number|null} target             — rhythm in days (may be fractional, e.g. 3.5 = 2×/7d); null when type in zero/task
 * @property {LogEntry[]} logs                — sorted actual + planned entries (max 500)
 * @property {string} emoji                   — grapheme cluster(s), '' means default icon
 * @property {string} emojiBgColor            — curated token for emoji icon background: ''|teal|amber|red|purple|blue|green
 * @property {boolean} pinned                 — visual home pin only; does not constrain the planner
 * @property {boolean} showOnSharedDisplay     — false keeps this item out of the encrypted shared-display projection; missing defaults true
 * @property {boolean} allowSharedDisplayCompletion — false makes the item view-only on a shared display; missing defaults true
 * @property {boolean} sample                 — true if created by the sort-lab sample builder
 * @property {number|null} snoozedUntil       — ms timestamp; habit hidden on home until then
 * @property {string[]} snoozedDates          — sorted YYYY-MM-DD local dates marked as snoozed (skipped in planner & hidden on those days)
 * @property {string[]} topics                — user-defined tags (max 24, each max 32 chars)
 * @property {number[]} allowedWeekdays       — 0=Sun … 6=Sat; empty means every day
 * @property {number[]} allowedMonthDays      — 1-31; empty means every day
 * @property {{ordinal:-1|1|2|3|4|5,weekday:number}[]} allowedOrdinalWeekdays — any selected rule, intersected with weekday/month dates
 * @property {{ordinal:-1|1|2|3|4|5,weekday:number}[]} preferredOrdinalWeekdays — preferred monthly weekdays
 * @property {number[]} preferredWeekdays     — like allowedWeekdays, but for the "preferred" set
 * @property {number[]} preferredMonthDays    — like allowedMonthDays, but for the "preferred" set
 * @property {number|null} allowedTimeStart   — minutes since midnight; null = unrestricted
 * @property {number|null} allowedTimeEnd     — minutes since midnight; null = unrestricted
 * @property {number|null} preferredTimeStart — minutes since midnight; null = unrestricted
 * @property {number|null} preferredTimeEnd   — minutes since midnight; null = unrestricted
 *
 * @property {boolean} allowedTimeFixedStart — exact allowed start; finish is start + durationMinutes; false keeps the flexible window
 *
 * — Prayer-time anchors (optional; mutually exclusive per-endpoint with the fixed minutes above) —
 * When `*Anchor` is set it overrides the matching fixed-minutes field for that endpoint, and the
 * resolved minute is computed from the habit's location for the current day (see js/prayer-times.js).
 * @property {string|null} allowedTimeStartAnchor   — 'fajr'|'sunrise'|'dhuhr'|'asr'|'maghrib'|'isha'|'midnight'|'habit'|null
 * @property {number}      allowedTimeStartOffsetMin — signed minutes vs the anchor (e.g. +60 = an hour after)
 * @property {string|null} allowedTimeEndAnchor
 * @property {number}      allowedTimeEndOffsetMin
 * @property {string|null} preferredTimeStartAnchor
 * @property {number}      preferredTimeStartOffsetMin
 * @property {string|null} preferredTimeEndAnchor
 * @property {number}      preferredTimeEndOffsetMin
 *
 * — Persistent planner order (optional; recurring, unlike drag reorder) —
 * @property {ScheduleLink[]} scheduleLinks   — OR list of before/after relationships; any number
 *
 * — Habit-relative anchors (optional; only meaningful when *Anchor = 'habit') —
 * When an anchor field is set to 'habit', the matching *AnchorHabitId references another habit's
 * stable `hid`. The endpoint resolves to that habit's most-recent log time + the signed offset,
 * with one rule that prevents re-firing: if THIS habit's own last log is on/after the anchor
 * habit's last log, the window collapses (the anchor has already been "consumed"). See js/prayer-times.js.
 * @property {string|null} allowedTimeStartAnchorHabitId
 * @property {string|null} allowedTimeEndAnchorHabitId
 * @property {string|null} preferredTimeStartAnchorHabitId
 * @property {string|null} preferredTimeEndAnchorHabitId
 *
 * — Combined expressions (optional; "later of" / "earlier of" two anchors) —
 * When `*Combine` is 'later' or 'earlier' and `*Anchor2` is set, the endpoint resolves to
 * max/min of the primary and secondary expressions. `*DayOffset` / `*DayOffset2` are 0 or 1
 * (next calendar day) so "sunrise − 8h +1d" means tonight relative to tomorrow's sunrise.
 * @property {'later'|'earlier'|null} allowedTimeStartCombine
 * @property {string|null} allowedTimeStartAnchor2
 * @property {number}      allowedTimeStartOffsetMin2
 * @property {string|null} allowedTimeStartAnchorHabitId2
 * @property {number|null} allowedTimeStartFixedMin2 — minutes 0..1439 when Anchor2 === 'fixed'
 * @property {number}      allowedTimeStartDayOffset
 * @property {number}      allowedTimeStartDayOffset2
 * @property {'later'|'earlier'|null} allowedTimeEndCombine
 * @property {string|null} allowedTimeEndAnchor2
 * @property {number}      allowedTimeEndOffsetMin2
 * @property {string|null} allowedTimeEndAnchorHabitId2
 * @property {number|null} allowedTimeEndFixedMin2
 * @property {number}      allowedTimeEndDayOffset
 * @property {number}      allowedTimeEndDayOffset2
 * @property {'later'|'earlier'|null} preferredTimeStartCombine
 * @property {string|null} preferredTimeStartAnchor2
 * @property {number}      preferredTimeStartOffsetMin2
 * @property {string|null} preferredTimeStartAnchorHabitId2
 * @property {number|null} preferredTimeStartFixedMin2
 * @property {number}      preferredTimeStartDayOffset
 * @property {number}      preferredTimeStartDayOffset2
 * @property {'later'|'earlier'|null} preferredTimeEndCombine
 * @property {string|null} preferredTimeEndAnchor2
 * @property {number}      preferredTimeEndOffsetMin2
 * @property {string|null} preferredTimeEndAnchorHabitId2
 * @property {number|null} preferredTimeEndFixedMin2
 * @property {number}      preferredTimeEndDayOffset
 * @property {number}      preferredTimeEndDayOffset2
 * @property {number} earlyWindowDays         — how many days before the due/rhythm day placement may begin; 0-60
 * @property {number} delayAllowanceDays      — how many days after the due/rhythm day the same occurrence may remain on time; 0-60
 * @property {number} flexibilityDays         — legacy compatibility alias for earlyWindowDays
 * @property {number} durationMinutes         — planned session length; 1-720
 * @property {boolean} breakable              — when true, planner may split work across sessions; prefers one continuous run of remaining duration, and never schedules a split piece below minChunkMinutes (except a finish-up when remaining < min). Keepup/reduce: fresh duration budget each rhythm day. Tasks: one-shot pool across the week until logged minutes cover duration.
 * @property {number} minChunkMinutes         — hard minimum session length when splitting a breakable item; 15-720. Not a preferred/suggested chunk size.
 * @property {number} minGapMinutes           — minimum minutes between this item's own sessions on the same day; 0-720. 0 = no extra spacing. Applies across busy-time availability splits.
 * @property {number|null} timerAutoStopMinutes — optional manual-session target (legacy field name; null = use durationMinutes)
 * @property {Object|null} appointment — explicit local calendar rule: once/weekly, startDate, optional until, weekdays, startMinute, and per-date exceptions. Reserves time independently of cadence; no automatic attendance.
 * @property {number|null} autoMarkMinutes — null = manual. Non-breakables complete after their trigger plus this delay; breakables reconcile captured agenda chunks after their end plus this delay.
 * @property {boolean} autoCompleteOnVisit — check off a supported item on an eligible observed visit; defaults false
 * @property {boolean} tapStartsSession        — pulse starts/stops a session instead of logging; defaults false
 * @property {boolean} trackValue             — when true, logging offers a free-form numeric value field
 * @property {number} priority                — 0 (P0 critical) .. 5 (P5 someday). Manual; drives who claims today's agenda capacity first.
 * @property {number|null} lastLog            — derived: most recent actual log timestamp
 * @property {number|null} createdAt          — ms timestamp set at creation; secondary sort key + "added Nd ago" copy. null on legacy records.
 * @property {number|null} planByDate         — keepup/reduce only: one-off soft "do by" day (ms day-start). Week planner may place it any day on/before this date; cleared on the next actual log. null = none.
 * @property {string|null} externalId         — stable id from an external calendar/PDF import; null for Tings-native items. Used to de-dupe on re-import.
 * @property {'pdf'|'ics'|'msgraph'|'gcal'|'device'|null} source — which importer produced this row; null for Tings-native items.
 * @property {string|null} [calendarSubject] — original ICS title, to preserve local renames on re-import.
 * @property {string|null} [calendarDeviceId] — local connection namespace; other phones cannot reconcile its rows.
 * @property {string|null} [calendarId] — selected Android calendar id for device imports.
 * @property {string|null} [calendarSeriesId] — provider series identity; shared by recurring instances and exceptions.
 * @property {number|null} [calendarStart] — source occurrence start (also for all-day dates).
 * @property {number|null} [calendarEnd] — source occurrence end, exclusive.
 * @property {number|null} importedAt         — ms timestamp of last import overwrite; null when not imported.
 *
 * — TaskFields (additional semantics when type === 'task') —
 * @property {number|null} dueDate            — ms day-level timestamp, or null for a "someday" task
 * @property {number|null} eventTime          — task clock: fixed appointment; breakable reserves a hard first session and resumes remaining minutes after it; null = dated/someday
 * @property {boolean} hardDue                — computed: true when dueDate is set and delayAllowanceDays is 0
 *
 * — LocationFields (optional, on every type) —
 * @property {string[]} locationIds           — selected allowed/preferred Location ids
 * @property {boolean} anywhereAllowed         — may also be done outside selected places
 * @property {Object<string,'avoid'|'little'|'high'>} locationPrefs — soft preference among allowed ids
 * @property {string|null} preferredLocationId — legacy single preferred (migrated into locationPrefs.high); kept for reads
 * @property {'inherit'|'profile'|'none'} weatherProfileMode — inherit selected-place guidance, use weatherProfileId, or explicitly opt out
 * @property {string|null} weatherProfileId — explicit weather-guidance profile id when weatherProfileMode is profile; forecast failure never blocks planning
 * @property {string|null} weatherLocationId — optional saved-place forecast for anywhere placements; location-bound fits use their actual place
 * @property {boolean} showWeather — show an interval forecast pill on this item's agenda card in regular mode
 * @property {boolean} showWeatherAtLocation — when showWeather is on, use this item's place instead of the home-city forecast
 * @property {{id:string,sameDayMode:'alternative'|'separate',fixedStart?:boolean,weekdays:number[],ordinalWeekdays:{ordinal:number,weekday:number}[],start:number|null,end:number|null,startAnchor?:string,startOffsetMin?:number,startCombine?:'later'|'earlier',startAnchor2?:string,startOffsetMin2?:number,startFixedMin2?:number|null,startDayOffset?:number,startDayOffset2?:number,endAnchor?:string,endOffsetMin?:number,endCombine?:'later'|'earlier',endAnchor2?:string,endOffsetMin2?:number,endFixedMin2?:number|null,endDayOffset?:number,endDayOffset2?:number,locationId:string|null,pref?:'avoid'|'little'|'high',weatherProfileMode:'inherit'|'profile'|'none',weatherProfileId:string|null}[]} scheduleOptions — specific weekday/time/place/weather windows. Legacy/missing sameDayMode is alternative; separate contributes another same-day occurrence opportunity. Optional pref overrides locationPrefs for that row.
 *
 * — LinkFields (optional, on every type) —
 * @property {{kind:'phone'|'whatsapp'|'facetime'|'app'|'link',value:string,label?:string,launch?:string}[]} links — things to launch when doing this; app shortcuts may have a custom label and an optional direct-open target (launch, e.g. spotify:) tried before the value; links[0] is primary and appears first in the detail link buttons
 */

/**
 * A named set of weighted weather rules stored in Settings. `relative`
 * compares both the exact interval and its whole day (50/50); percentile bounds
 * use the same available forecast distribution. Hard rules only
 * reject flexible placements; planned, active, critical, and direct-linked rows may
 * override them. Forecast payloads live separately under WEATHER_CACHE_KEY.
 * @typedef {Object} WeatherProfile
 * @property {string} id
 * @property {string} name
 * @property {{metric:string,min:number|null,max:number|null,hard:boolean,relative:'none'|'low'|'high',importance:'low'|'medium'|'high',boundMode:'absolute'|'percentile'}[]} rules
 */

/**
 * A recurring planner relationship, stored from the subject habit's point of
 * view. Direct links allow required travel/fixed blocks, but no movable card.
 * Multiple links on one subject are OR'd: plan with whichever partner lands
 * that day. A subject may be right-after several anchors; one anchor may have
 * only one right-after successor.
 * `requireSameDay` means must-do on days with the partner (pull + require when
 * the partner is present); other days stay unconstrained.
 * @typedef {Object} ScheduleLink
 * @property {string} anchorHid
 * @property {'before'|'after'} direction
 * @property {'sometime'|'direct'} adjacency
 * @property {boolean} requireSameDay
 * @property {number} minGapMinutes           — minimum minutes after the predecessor ends before the successor may start; 0-720
 */

/**
 * App-wide sort/display settings. Stored under `tings_app_settings_v2`.
 * Composed from SORT_PRESETS[preset] plus the fields below.
 * @typedef {Object} Settings
 * @property {'balanced'|'build'|'planned'|'todayFirst'|'custom'} preset
 * @property {'balanced'|'build'|'space'} focus                 — inherited from the preset
 * @property {number} planWindowDays                           — 1-14, look-ahead for plan signal
 * @property {number} planWeight                               — 0-200, multiplies plan signal
 * @property {number} dueWeight                                — 0-200
 * @property {number} progressWeight                           — 0-200
 * @property {number} trendWeight                              — 0-200
 * @property {number} rhythmWeight                             — 0-200
 * @property {number} buildWeight                              — 0-200, scales build-type habits
 * @property {number} limitWeight                              — 0-200, scales limit-type habits
 * @property {number} stopWeight                               — 0-200, scales stop-type habits
 * @property {number} newWeight                                — 0-200, scales never-logged habits
 * @property {'quiet'|'gentle'|'rise'} newBuildMode            — handling for new build habits
 * @property {'relative'|'date'|'short'} dueMode               — how build-habit urgency is computed
 * @property {number} buildLookAheadDays                       — 1-14
 * @property {number} buildRiseAt                              — 40-110, urgency % where build habits rise
 * @property {'quiet'|'overdue'|'near'|'active'} limitMode    — limit-habit policy selector
 * @property {'quiet'|'watch'|'recent'|'active'} stopMode      — stop-habit policy selector
 * @property {number} rhythmBias                               — -100 to 100, favours shorter or longer rhythms
 * @property {boolean} showSnoozed                             — render snoozed habits faded on home
 * @property {boolean} showSampleOnCards                       — show sample marker chip on home cards
 * @property {boolean} showPinnedOnCards                       — show pinned chip on home cards
 * @property {boolean} showTaskDateOnCards                     — show task due/scheduled chip on home cards
 * @property {boolean} showPlansOnCards                        — show planned-entry chip on home cards
 * @property {boolean} showDayScheduleOnCards                  — show weekday/monthday schedule chip on home cards
 * @property {boolean} showTimeWindowOnCards                   — show time-window chip on home cards
 * @property {boolean} showSnoozedUntilOnCards                 — show snoozed-until chip on home cards
 * @property {boolean} showDurationOnCards                     — show duration chip on home cards
 * @property {boolean} showRepetitionOnCards                   — show rhythm chip on home cards
 * @property {boolean} showFlexibilityOnCards                  — show flexibility chip on home cards
 * @property {boolean} showTopicsOnCards                       — show topic labels on home cards
 * @property {boolean} showLocationOnCards                     — show location pin labels on home cards
 * @property {boolean} showRemindersOnCards                    — show a bell when an item has phone notifications or alarms
 * @property {string} cardDetailLevel                          — card annotations: simple | detailed | custom
 * @property {Object|null} customCardDetails                    — saved custom annotation choices
 * @property {string} showAgendaTimesOnCards                   — agenda time on home cards: 'time' | 'icon' | 'hide'
 * @property {boolean} showTrailOnCards                        — show two-week activity dots on home cards
 * @property {boolean} minimalShowTrailOnCards                 — minimal mode: opt-in activity dots on home cards (default off)
 * @property {boolean} minimalShowAgendaTimeOnCards            — minimal mode: opt-in scheduled time on home cards (default off)
 * @property {boolean} minimalShowCueOnCards                   — minimal mode: one-line status on home cards (default on)
 * @property {boolean} showCueOnCards                          — show one-line status on home cards
 * @property {boolean} showOrderPillsOnCards                   — show before/after, doing-now, linked marks on home cards
 * @property {boolean} minimalMode                             — visual-only: emoji/title/cue/repetition on cards; stripped detail & overview (default off, opt-in)
 * @property {boolean} showTodayStats                          — pin today's progress card to the top of Home (default off; otherwise it sits in Calendar)
 * @property {boolean} agendaOptimizer                         — exact ILP packer for tight windows (lazy GLPK); off by default, fast planner is the default
 * @property {{travel:number,cluster:number,day:number,asap:number,scarce:number,preference:number}} agendaScoreWeights — unified placement score weights
 * @property {'keepup'|'reduce'|'zero'|'task'} defaultType            — type prefilled in the add-habit sheet
 * @property {Object|null} taskDefaults                         — independent task creation profile (including dueDateMode)
 * @property {'manual'|'duration'|'minutes'} defaultAutoMarkMode — new habit scheduled completion policy
 * @property {number} defaultTarget                            — rhythm prefilled in the add-habit sheet
 * @property {string[]} topics                                 — master topic list (max 24)
 * @property {Location[]} locations                            — master location registry (max 32)
 * @property {Object<string,TravelEdge>} travel                — cached travel edges, keyed "idA|idB" (lexically ordered)
 * @property {'driving'|'walking'|'bicycling'|'transit'} defaultTravelMode — mode used for travel-time lookups
 * @property {WeatherProfile[]} weatherProfiles               — up to eight named weighted-rule profiles
 * @property {boolean} showWeatherTemperatureRanges           — add feels-like low/high to full-mode home/overview weather cues (default true)
 * @property {boolean} showWeatherOnBusyTimes                  — show interval condition/feels-like pills on busy-time cards in regular mode
 * @property {boolean} showWeatherOnTravel                     — show interval condition/feels-like pills on travel cards in regular mode (default true)
 * @property {'auto'|'c'|'f'} weatherTempUnit                  — display unit for temperatures; 'auto' infers from homeCityCountry (default 'auto'). Forecast data and rule bounds stay °C; the profile editor converts bounds to/from this unit.
 * @property {'auto'|'mm'|'in'} weatherPrecipUnit              — display unit for precipitation (snowfall follows it); 'auto' infers from homeCityCountry (default 'auto'). Forecast data and rule bounds stay mm/cm; the profile editor converts bounds to/from this unit.
 * @property {'auto'|'kmh'|'mph'} weatherWindUnit              — display unit for wind speeds and gusts; 'auto' infers from homeCityCountry (default 'auto'). Forecast data and rule bounds stay km/h; the profile editor converts bounds to/from this unit.
 * @property {string} homeCityCountry                          — two-letter country code of the home city, from the geocoder; drives 'auto' unit inference
 * @property {string} prayerMethod                          — adhan.CalculationMethod key (default 'NorthAmerica')
 * @property {'shafi'|'hanafi'} prayerMadhab                — Asr school (default 'shafi')
 * @property {string|null} lastKnownLocationId                 — matched location id from the last geolocation fix (never stores raw coords)
 * @property {boolean} locationOptIn                           — user granted geolocation; used to resume watch on launch. Native first-enable shows an in-app rationale, then the OS prompt.
 * @property {string|null} pinnedLocationId                    — manually-pinned "I am at" id; takes precedence over auto detection so a manual pick isn't immediately overwritten by the next GPS fix
 * @property {number[]} availabilityMinutes                    — legacy weekly minutes (Sun-Sat); unused for packing (default is full day / overrides)
 * @property {Object<string,number>} availabilityOverrides     — 'YYYY-MM-DD' -> minutes; wins over weekly
 * @property {{label:string,days:number[],start:number,end:number,locationId:?string,startAnchor:?string,startOffsetMin:number,startCombine:?string,startAnchor2:?string,startOffsetMin2:number,startFixedMin2:?number,startDayOffset:number,startDayOffset2:number,endAnchor:?string,endOffsetMin:number,endCombine:?string,endAnchor2:?string,endOffsetMin2:number,endFixedMin2:?number,endDayOffset:number,endDayOffset2:number}[]} blockedTimes — recurring unavailable blocks. Anchor fields mirror habits (prayer + fixed secondary; later/earlier-of + +1d supported).
 * @property {Object<string,string[]>} cancelledBlocks — day-key → cancelled block signatures for that date only
 * @property {string|null} calendarCreditHabitId — breakable habit hid that receives imported meeting minutes as progress credit; null = none
 * @property {'skip'|'tasks'} calendarAllDayMode — how PDF/calendar all-day events are imported: skip them, or land as dated untimed tasks
 * @property {0|2|3|7} completedTaskRetentionDays — auto-delete completed tasks older than this many days (0 = never)
 * @property {0|12|30|60} habitLogKeepCount — keep newest N actual logs per non-task habit (0 = off)
 * @property {number} lastRetentionCleanupAt — ms timestamp of last monthly auto cleanup (0 = never)
 */

/**
 * Day-of-week + day-of-month schedule pair returned by scheduledDays()/preferredDays().
 * Empty arrays mean "no restriction in this dimension".
 * @typedef {Object} DaySchedule
 * @property {number[]} weekdays    — 0=Sun … 6=Sat
 * @property {number[]} monthDays   — 1-31
 */

/**
 * A physical location. Entries live in the `locations` array on Settings.
 * Habits reference these by `id` via their `locationIds` field. The hours
 * fields reuse the exact encoding habits already use (minutes-from-midnight;
 * `allowedTimeEnd <= allowedTimeStart` means an overnight wrap). A location
 * with no hours fields is treated as open 24h every day.
 * @typedef {Object} Location
 * @property {string} id                    — stable opaque id, never user-displayed
 * @property {string} name                  — display name ("Home"), max 48 chars
 * @property {string} address               — optional human address, max 120 chars ('' when none)
 * @property {number} lat                   — WGS84 latitude, -90..90
 * @property {number} lng                   — WGS84 longitude, -180..180
 * @property {number} radiusM               — geofence radius in metres for "you are here" matching
 * @property {string} emoji                 — optional pin emoji ('' when none)
 * @property {string|null} weatherProfileId — optional default weather profile inherited by placements at this location
 * @property {number|null} allowedTimeStart — minutes-from-midnight, open-window start (null = no window / 24h)
 * @property {number|null} allowedTimeEnd   — minutes-from-midnight, open-window end (null = no window / 24h)
 * @property {number|null} preferredTimeStart — soft hint: best arrival-time start
 * @property {number|null} preferredTimeEnd   — soft hint: best arrival-time end
 * @property {number[]} closedDays          — weekday numbers (0=Sun..6=Sat) entirely closed, [] = none
 * @property {Object<string,{start:number,end:number}|null>} hoursByDay — per-weekday override {0..6:{start,end}|null}; absent day falls back to the default window
 */

/**
 * Cached travel time + distance between two locations. Stored in the `travel`
 * map on Settings, keyed `"${a}|${b}"` with the two ids lexically ordered so
 * A→B and B→A hit the same edge (routing is assumed symmetric in v1).
 * @typedef {Object} TravelEdge
 * @property {string} a          — location id (lexically smaller of the pair)
 * @property {string} b          — location id (lexically larger of the pair)
 * @property {number} seconds    — travel time in seconds
 * @property {number} metres     — travel distance in metres
 * @property {'osrm'|'google'|'haversine'|'manual'} provider — which provider produced this edge (manual = user override)
 * @property {number} fetchedAt  — ms timestamp of the fetch (used for TTL)
 */
