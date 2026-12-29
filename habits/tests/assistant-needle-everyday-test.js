// Everyday Needle 3 focused-assistant coverage: voice-typing slips ("lock" -> "log"),
// multi-day actions, reminder on/off/lead/drop/silent cases, splitting/chunks vs duration,
// false-positive places, relative dates/snooze, everyday questions, local-LLM polarity
// safety, bulk past-day undo, and pure-question feedback capture.
const assert = require('node:assert/strict');
const { chromium, BASE, waitForAssistant } = require('./helpers/planner-test-helpers');

const day = iso => new Date(`${iso}T00:00:00-05:00`).getTime();

const CASES = [
  ...["Don't lock it", "Don't turn off reminders", "Don’t disable notifications", "Never stop alarms"].map(prompt => ({
    id: 'negated-command', prompt, kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' },
    check: r => !r.actions.length && !Object.keys(r.changes).length && /No action taken/i.test(r.answer)
  })),
  ...[['No alarms', 'reminderEnd'], ['Disable alarms', 'reminderEnd'], ['Turn off notifications', 'reminderStart']].map(([prompt, field]) => ({
    id: 'mixed-reminders', prompt, kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' },
    check: r => r.changes[field] === 'off' && Object.keys(r.changes).length === 1 && !r.unresolved.length
  })),
  { id: 'already-off', prompt: 'No alarms', kind: 'habit', native: true, reminderSeed: { start: 'notification' },
    check: r => !Object.keys(r.changes).length && /No alarms/i.test(r.answer) },
  { id: 'all-off', prompt: 'Turn off reminders', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' },
    check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'done-statement', kind: 'habit', prompt: 'Done today',
    check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },

  ...[
    ['Change the due date to January 15, 2027','2027-01-15'],
    ['Set its deadline to January 15','2027-01-15'],
    ['Make it due on the 21st of March 2027 at 5 PM','2027-03-21',1020],
    ['Set the deadline to 2027-12-31','2027-12-31'],
    ['Due 3/15/2027','2027-03-15'],
    ['Due Friday, January 15, 2027','2027-01-15'],
    ['Due Monday, January 15, 2027',null],
    ['Due February 30, 2027',null],
    ['Due 2027-03-14 at 2:30 am',null]
  ].map(([prompt,key,minute]) => ({ id:'specific-date', prompt, kind:'task',
    check:r => r.reads===0 && (key ? r.dueKey===key && r.changes.dueTime===minute && !r.unresolved.length
      : !Object.keys(r.changes).length && r.unresolved.length===1) })),
  { id:'direct-duration', prompt:'Set its duration to 40 minutes', kind:'habit',
    check:r => r.reads===0 && r.changes.durationMinutes===40 },
  { id:'direct-priority', prompt:'Make it high priority', kind:'task',
    check:r => r.reads===0 && r.changes.priority===1 },

  // Reported failures
  { id: 'R01-min-chunks', kind: 'habit', seed: { durationMinutes: 360 }, prompt: 'This can be done in the minimum chunks of 30 minutes', check: r => r.changes.breakable === true && r.changes.minChunkMinutes === 30 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'R02-breakable-sessions', kind: 'habit', seed: { durationMinutes: 360 }, prompt: 'This is breakable in 30 minutes sessions', check: r => r.changes.breakable === true && r.changes.minChunkMinutes === 30 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'R03a-voice-lock-two-days', kind: 'habit', prompt: 'Lock it for yesterday and today', check: r => r.actions.length === 2 && r.actions.every(a => a.kind === 'log' && a.ready) && !r.unresolved.length },
  { id: 'R03b-log-two-days', kind: 'habit', prompt: 'Log it for yesterday and today.', check: r => r.actions.length === 2 && r.actions.every(a => a.kind === 'log' && a.ready) && !r.unresolved.length },
  { id: 'R04-set-alarm', kind: 'habit', native: true, prompt: 'Set alarm', check: r => r.changes.reminderStart === 'alarm' && Object.keys(r.changes).length === 1 && !r.unresolved.length },
  { id: 'R05-due-1-month-later', kind: 'task', seed: { dueDate: day('2026-12-12') }, prompt: 'Change the due date to 1 month later', check: r => r.changes.dueDate === day('2027-01-12') && !r.unresolved.length },
  { id: 'R06-enable-notif-on-start', kind: 'habit', native: true, prompt: 'Enable notification on start', check: r => r.changes.reminderStart === 'notification' && Object.keys(r.changes).length === 1 && !r.unresolved.length },
  { id: 'R07-drop-alarm-5m-before', kind: 'habit', native: true, seed: { durationMinutes: 20 }, prompt: "Alarm when it’s about to drop. 5 mins before", check: r => r.changes.reminderMissed === 'alarm' && r.changes.reminderMissedLead === 5 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'R08-silent-clarify', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' }, prompt: 'Silent', check: r => r.unresolved.length === 1 && /turn off all reminders.*Silent/i.test(r.unresolved[0]) },
  { id: 'R09-stop-notifs-and-alarm', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm', missed: 'alarm' }, prompt: 'Stop notifications and alarm', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && r.changes.reminderMissed === 'off' && !r.unresolved.length },
  { id: 'R10-remove-notif-and-alarm', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' }, prompt: 'Remove notification and alarm', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && r.changes.reminderMissed === 'off' && !r.unresolved.length },
  { id: 'R11-when-next', kind: 'habit', prompt: 'When next ?', check: r => /Next on your agenda:/i.test(r.answer) && !r.unresolved.length },

  // Voice typing & item actions
  { id: 'A01-lock-done', kind: 'habit', prompt: 'Lock this as done', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A02-lock-yesterday', kind: 'habit', prompt: 'Lock it for yesterday', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && /2026-12-11/.test(r.actions[0].summary) && !r.unresolved.length },
  { id: 'A03-lock-20m', kind: 'habit', prompt: 'Lock 20 minutes', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && /20m/.test(r.actions[0].summary) && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'A04-unlock-yesterday', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-11T12:00:00-05:00').getTime() }] }, prompt: 'Unlock yesterday', check: r => r.actions.length === 1 && r.actions[0].kind === 'undo' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A05-un-lock-it', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-12T10:00:00-05:00').getTime() }] }, prompt: 'Un lock it', check: r => r.actions.length === 1 && r.actions[0].kind === 'undo' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A06-mark-down-done', kind: 'habit', prompt: 'Mark it down as done', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A07-lock-start-time-guard', kind: 'habit', prompt: 'Lock the start time', check: r => !r.actions.length && r.changes.allowedTimeFixedStart === true && !r.unresolved.length },
  { id: 'A08-lock-at-9am-guard', kind: 'habit', prompt: 'Lock it at 9am', check: r => !r.actions.length && r.changes.allowedTimeFixedStart === true && r.changes.allowedWindow?.start?.minutes === 540 && !r.unresolved.length },
  { id: 'A09-log-past-2-days', kind: 'habit', prompt: 'Log the past 2 days', check: r => r.actions.length === 2 && r.actions.every(a => a.kind === 'log' && a.ready) && !r.unresolved.length },
  { id: 'A10-log-mon-and-tue', kind: 'habit', prompt: 'Log Monday and Tuesday', check: r => r.actions.length === 2 && r.actions.every(a => a.kind === 'log' && a.ready) && !r.unresolved.length },
  { id: 'A11-log-or-still-asks', kind: 'habit', prompt: 'Log it for yesterday or today', check: r => !r.actions.length && r.unresolved.some(u => /Which day/i.test(u)) },
  { id: 'A12-plan-two-days', kind: 'habit', prompt: 'Plan it for tomorrow and Monday', check: r => r.actions.length === 2 && r.actions.every(a => a.kind === 'plan' && a.ready) && !r.unresolved.length },
  { id: 'A13-done-bare', kind: 'habit', prompt: 'Done', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A14-finished-bare', kind: 'habit', prompt: 'Finished', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A15-did-it', kind: 'habit', prompt: 'Did it', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A16-did-30-mins', kind: 'habit', prompt: 'Did 30 minutes', check: r => r.actions.length === 1 && r.actions[0].kind === 'log' && /30m/.test(r.actions[0].summary) && !r.unresolved.length },
  { id: 'A17-not-done', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-12T10:00:00-05:00').getTime() }] }, prompt: 'Not done', check: r => r.actions.length === 1 && r.actions[0].kind === 'undo' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A18-plan-tomorrow', kind: 'habit', prompt: 'Plan tomorrow', check: r => r.actions.length === 1 && r.actions[0].kind === 'plan' && /2026-12-13/.test(r.actions[0].summary) && !r.unresolved.length },
  { id: 'A19-put-on-tomorrow', kind: 'habit', prompt: 'Put on tomorrow', check: r => r.actions.length === 1 && r.actions[0].kind === 'plan' && /2026-12-13/.test(r.actions[0].summary) && !r.unresolved.length },
  { id: 'A20-unschedule-tmrw', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-13T12:00:00-05:00').getTime(), plan: true }] }, prompt: 'Unschedule tomorrow', check: r => r.actions.length === 1 && r.actions[0].kind === 'unplan' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A21-remove-from-plan', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-13T12:00:00-05:00').getTime(), plan: true }] }, prompt: "Remove it from tomorrow's plan", check: r => r.actions.length === 1 && r.actions[0].kind === 'unplan' && r.actions[0].ready && !r.unresolved.length },
  { id: 'A22-take-off-tmrw', kind: 'habit', seed: { logs: [{ ts: new Date('2026-12-13T12:00:00-05:00').getTime(), plan: true }] }, prompt: 'Take it off tomorrow', check: r => r.actions.length === 1 && r.actions[0].kind === 'unplan' && r.actions[0].ready && !r.unresolved.length },

  // Reminders
  { id: 'M01-set-alarms-plural', kind: 'habit', native: true, prompt: 'Set alarms', check: r => r.changes.reminderStart === 'alarm' && !r.unresolved.length },
  { id: 'M02-alarm-on-start', kind: 'habit', native: true, prompt: 'Alarm on start', check: r => r.changes.reminderStart === 'alarm' && !r.unresolved.length },
  { id: 'M03-start-notification', kind: 'habit', native: true, prompt: 'Start notification', check: r => r.changes.reminderStart === 'notification' && !r.unresolved.length },
  { id: 'M04-end-notification', kind: 'habit', native: true, prompt: 'End notification', check: r => r.changes.reminderEnd === 'notification' && !r.unresolved.length },
  { id: 'M05-alarm-at-end', kind: 'habit', native: true, prompt: 'Alarm at the end', check: r => r.changes.reminderEnd === 'alarm' && !r.unresolved.length },
  { id: 'M06-notify-when-ends', kind: 'habit', native: true, prompt: 'Notify me when it ends', check: r => r.changes.reminderEnd === 'notification' && !r.unresolved.length },
  { id: 'M07-notify-15m-drop', kind: 'habit', native: true, prompt: 'Notify me 15 minutes before it drops', check: r => r.changes.reminderMissed === 'notification' && r.changes.reminderMissedLead === 15 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'M08-warn-5m-drop', kind: 'habit', native: true, prompt: 'Warn me 5 minutes before it drops', check: r => r.changes.reminderMissed === 'notification' && r.changes.reminderMissedLead === 5 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'M09-no-alarms', kind: 'habit', native: true, reminderSeed: { start: 'alarm', missed: 'alarm' }, prompt: 'No alarms', check: r => r.changes.reminderStart === 'off' && r.changes.reminderMissed === 'off' && !r.unresolved.length },
  { id: 'M10-no-notifications', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'notification' }, prompt: 'No notifications', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'M11-mute-reminders', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' }, prompt: 'Mute reminders', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'M12-clear-reminders', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' }, prompt: 'Clear reminders', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'M13-remove-end-rem', kind: 'habit', native: true, reminderSeed: { end: 'notification' }, prompt: 'Remove end reminder', check: r => r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'M14-turn-off-drop', kind: 'habit', native: true, reminderSeed: { missed: 'alarm' }, prompt: 'Turn off drop warning', check: r => r.changes.reminderMissed === 'off' && !r.unresolved.length },
  { id: 'M15-mute-bare', kind: 'habit', native: true, reminderSeed: { start: 'notification', end: 'alarm' }, prompt: 'Mute', check: r => r.changes.reminderStart === 'off' && r.changes.reminderEnd === 'off' && !r.unresolved.length },
  { id: 'M16-due-rem-1d-9am', kind: 'task', native: true, seed: { dueDate: day('2026-12-20') }, prompt: 'Notify me 1 day before the due date at 9am', check: r => r.changes.reminderDue === 'notification' && r.changes.reminderDueDays === 1 && r.changes.reminderDueTime === 540 && !r.unresolved.length },
  { id: 'M17-heads-up-leave', kind: 'habit', native: true, prompt: 'Heads up before I leave', check: r => r.changes.reminderTravelStart === 'notification' && !r.unresolved.length },

  // Splitting / chunks / duration / places
  { id: 'E01-split-20m-chunks', kind: 'habit', seed: { durationMinutes: 120 }, prompt: 'Split into 20 minute chunks', check: r => r.changes.breakable === true && r.changes.minChunkMinutes === 20 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'E02-break-15m-blocks', kind: 'habit', seed: { durationMinutes: 120 }, prompt: 'Can be broken into 15 min blocks', check: r => r.changes.breakable === true && r.changes.minChunkMinutes === 15 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'E03-at-least-20m-per-session', kind: 'habit', seed: { breakable: true, durationMinutes: 120 }, prompt: 'At least 20 mins per session', check: r => r.changes.minChunkMinutes === 20 && !r.changes.durationMinutes && !r.unresolved.length },
  { id: 'E04-one-sitting', kind: 'habit', seed: { breakable: true }, prompt: 'Must be done in one sitting', check: r => r.changes.breakable === false && !r.changes.places && !r.unresolved.length },
  { id: 'E05-all-at-once', kind: 'habit', seed: { breakable: true }, prompt: 'All at once', check: r => r.changes.breakable === false && !r.unresolved.length },
  { id: 'E06-dont-split', kind: 'habit', seed: { breakable: true }, prompt: "Don't split", check: r => r.changes.breakable === false && !r.unresolved.length },
  { id: 'E07-singular-session-dur', kind: 'habit', seed: { durationMinutes: 60 }, prompt: 'Make it a 25 minute session', check: r => r.changes.durationMinutes === 25 && !r.changes.minChunkMinutes && !r.unresolved.length },
  { id: 'E08-45m', kind: 'habit', prompt: '45m', check: r => r.changes.durationMinutes === 45 && !r.unresolved.length },
  { id: 'E09-half-hour', kind: 'habit', prompt: 'Half hour', check: r => r.changes.durationMinutes === 30 && !r.unresolved.length },
  { id: 'E10-2h30', kind: 'habit', prompt: 'Make it 2h30', check: r => r.changes.durationMinutes === 150 && !r.unresolved.length },
  { id: 'E11-shorter-by-5m', kind: 'habit', seed: { durationMinutes: 30 }, prompt: 'Make it shorter by 5 minutes', check: r => r.changes.durationMinutes === 25 && !r.unresolved.length },
  { id: 'E12-longer-by-10m', kind: 'habit', seed: { durationMinutes: 30 }, prompt: 'Make it longer by 10 minutes', check: r => r.changes.durationMinutes === 40 && !r.unresolved.length },
  { id: 'E13-half-it', kind: 'habit', seed: { durationMinutes: 40 }, prompt: 'Half it', check: r => r.changes.durationMinutes === 20 && !r.unresolved.length },
  { id: 'E14-add-10m', kind: 'habit', seed: { durationMinutes: 30 }, prompt: 'Add 10 minutes', check: r => r.changes.durationMinutes === 40 && !r.unresolved.length },

  // Dates & snooze
  { id: 'T01-push-back-a-week', kind: 'task', seed: { dueDate: day('2026-12-12') }, prompt: 'Push the due date back a week', check: r => r.changes.dueDate === day('2026-12-19') && !r.unresolved.length },
  { id: 'T02-move-up-2-days', kind: 'task', seed: { dueDate: day('2026-12-12') }, prompt: 'Move the due date up 2 days', check: r => r.changes.dueDate === day('2026-12-10') && !r.unresolved.length },
  { id: 'T03-due-next-month', kind: 'task', prompt: 'Due next month', check: r => r.changes.dueDate === day('2027-01-12') && !r.unresolved.length },
  { id: 'T04-due-end-of-week', kind: 'task', prompt: 'Due end of the week', check: r => r.changes.dueDate === day('2026-12-13') && !r.unresolved.length },
  { id: 'T05-due-end-of-month', kind: 'task', prompt: 'Due end of the month', check: r => r.changes.dueDate === day('2026-12-31') && !r.unresolved.length },
  { id: 'T06-hide-3-days', kind: 'habit', prompt: 'Hide for 3 days', check: r => r.changes.snoozedUntil > 0 && !r.unresolved.length },
  { id: 'T07-pause-a-week', kind: 'habit', prompt: 'Pause for a week', check: r => r.changes.snoozedUntil > 0 && !r.unresolved.length },
  { id: 'T08-push-back-1-week', kind: 'habit', prompt: 'Push back 1 week', check: r => r.changes.snoozedUntil > 0 && !r.unresolved.length },
  { id: 'T09-postpone-1-week', kind: 'habit', prompt: 'Postpone 1 week', check: r => r.changes.snoozedUntil > 0 && !r.changes.delayAllowanceDays && !r.unresolved.length },
  { id: 'T10-unsnooze', kind: 'habit', seed: { snoozedUntil: day('2026-12-20') }, prompt: 'Unsnooze', check: r => r.changes.snoozedUntil === null && !r.unresolved.length },

  // Frequency / weekdays / windows / priority
  { id: 'S01-fortnightly', kind: 'habit', prompt: 'Fortnightly', check: r => r.changes.timesPerPeriod === 1 && r.changes.periodDays === 14 && !r.unresolved.length },
  { id: 'S02-once-a-fortnight', kind: 'habit', prompt: 'Once a fortnight', check: r => r.changes.timesPerPeriod === 1 && r.changes.periodDays === 14 && !r.unresolved.length },
  { id: 'S03-no-weekends', kind: 'habit', prompt: 'No weekends', check: r => JSON.stringify(r.changes.allowedWeekdays) === '[1,2,3,4,5]' && !r.unresolved.length },
  { id: 'S04-except-sunday', kind: 'habit', prompt: 'Except Sunday', check: r => JSON.stringify(r.changes.allowedWeekdays) === '[1,2,3,4,5,6]' && !r.unresolved.length },
  { id: 'S05-early-morning', kind: 'habit', prompt: 'Early mornings only', check: r => r.changes.allowedWindow?.start?.minutes === 300 && r.changes.allowedWindow?.end?.minutes === 540 && !r.unresolved.length },
  { id: 'S06-late-evening', kind: 'habit', prompt: 'Late evenings only', check: r => r.changes.allowedWindow?.start?.minutes === 1200 && r.changes.allowedWindow?.end?.minutes === 0 && !r.unresolved.length },
  { id: 'S07-not-urgent-guard', kind: 'task', prompt: 'Not urgent', check: r => r.changes.priority !== 0 },

  // Everyday questions
  { id: 'Q01-when-next', kind: 'habit', prompt: 'When next?', check: r => /Next on your agenda:/i.test(r.answer) },
  { id: 'Q02-next-time', kind: 'habit', prompt: 'Next time?', check: r => /Next on your agenda:/i.test(r.answer) },
  { id: 'Q03-is-it-today', kind: 'habit', prompt: 'Is it today?', check: r => /^No, it isn’t on your agenda today\.|^(?:Yes, t|T)oday at /.test(r.answer) },
  { id: 'Q04-what-time-today', kind: 'habit', prompt: 'What time is it today?', check: r => /^No, it isn’t on your agenda today\.|^(?:Yes, t|T)oday at /.test(r.answer) },
  { id: 'Q05-is-it-overdue', kind: 'task', seed: { dueDate: day('2026-12-10'), logs: [] }, prompt: 'Is it overdue?', check: r => /overdue by 2 days/i.test(r.answer) },
  { id: 'Q06-what-reminders', kind: 'habit', native: true, reminderSeed: { start: 'notification', missed: 'alarm', missedLeadMinutes: 5 }, prompt: 'What reminders are set?', check: r => /Start:.*Drop warning:/i.test(r.answer) },
  { id: 'Q07-is-breakable', kind: 'habit', seed: { breakable: true }, prompt: 'Is it breakable?', check: r => /split/i.test(r.answer) },
  { id: 'Q08-whats-schedule', kind: 'habit', prompt: "What's the schedule?", check: r => /Walk:/i.test(r.answer) },
  { id: 'Q09-done-today', kind: 'habit', prompt: 'Done today?', check: r => /Not yet today/i.test(r.answer) },
  { id: 'Q10-last-time', kind: 'habit', prompt: 'Last time?', check: r => /^Last done .+ at 10am/i.test(r.answer) },
];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  try {
    const page = await browser.newPage({ timezoneId: 'America/New_York', serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-12-12T13:00:00-05:00'));
    await page.goto(BASE);
    await waitForAssistant(page);

    let count = 0;
    for (const tc of CASES) {
      const res = await page.evaluate(async tc => {
        patchLocalAssistant({ localAssistant: true, localAssistantProvider: 'needle', localAssistantFallback: 'off' });
        window.TingsNative = tc.native ? { isNative: true } : undefined;
        saveSortSettings({
          ...loadSortSettings(),
          locations: [{ id: 'home', name: 'Home', lat: 40, lng: -74 }],
          topics: ['Health', 'Work']
        });
        const base = {
          hid: 'target', name: 'Walk', type: tc.kind === 'task' ? 'task' : 'keepup',
          target: 7, durationMinutes: 30, priority: 2,
          logs: [{ ts: new Date('2026-12-10T10:00:00-05:00').getTime(), minutes: 30 }],
          topics: [], pinned: false, ...(tc.seed || {})
        };
        save([base]);
        const remPrefs = typeof nativeReminderPreferences === 'function' ? nativeReminderPreferences() : { version: 4, items: {} };
        remPrefs.items = tc.reminderSeed ? { 'item:target': tc.reminderSeed } : {};
        if (typeof NATIVE_REMINDERS_KEY !== 'undefined') localStorage.setItem(NATIVE_REMINDERS_KEY, JSON.stringify(remPrefs));
        _homeRenderedWeek = buildWeekAgenda(load(), loadSortSettings(), 7);
        const session = assistantFocusOpen({ operation: 'edit', kind: tc.kind || 'habit', targetId: 'target', now: Date.now() });
        let reads=0;
        const extract = async spec => {
          reads++;
          const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
          const args = spec.family === 'families' ? { evidence: '', outside: '' }
            : spec.family === 'completeness' ? { missing: '' }
            : spec.family === 'family-routing' ? { family: 'conversation' }
            : { [key]: property.enum?.[0] || '' };
          return { confidence: 0.95, function_calls: [{ name: spec.tool.name, arguments: args }] };
        };
        await assistantFocusTurn(session, tc.prompt, { extract, rank: async () => ({ rankings: [] }) });
        return {
          reads, dueKey:dateKey(assistantFocusMaterialize(session).dueDate),
          changes: Object.fromEntries((session.changes || []).map(c => [c.field, c.value])),
          unresolved: (session.unresolved || []).map(u => `[${u.field}] ${u.question}`),
          actions: (session.itemActions || []).map(a => ({ kind: a.kind, ready: a.ready, summary: a.summary })),
          answer: session.answer ? session.answer.text : '',
        };
      }, { kind: tc.kind, native: tc.native, seed: tc.seed, reminderSeed: tc.reminderSeed, prompt: tc.prompt });
      assert.ok(tc.check(res), `${tc.id} ("${tc.prompt}") failed: ${JSON.stringify(res)}`);
      count++;
    }

    // Verify both choices on bare "Silent" stage cleanly without extra inference.
    const silentChoices = await page.evaluate(async () => {
      window.TingsNative = { isNative: true };
      save([{ hid: 'target', name: 'Walk', type: 'keepup', target: 7, durationMinutes: 30, priority: 2, logs: [] }]);
      const s1 = assistantFocusOpen({ operation: 'edit', kind: 'habit', targetId: 'target', now: Date.now() });
      await assistantFocusTurn(s1, 'Silent');
      assistantFocusChoose(s1, 'reminderStart', 'silent-reminders-off');
      const s2 = assistantFocusOpen({ operation: 'edit', kind: 'habit', targetId: 'target', now: Date.now() });
      await assistantFocusTurn(s2, 'Silent');
      assistantFocusChoose(s2, 'reminderStart', 'silent-sound');
      return {
        off: Object.fromEntries(s1.changes.map(c => [c.field, c.value])),
        offUnres: s1.unresolved.length,
        sound: Object.fromEntries(s2.changes.map(c => [c.field, c.value])),
        soundUnres: s2.unresolved.length
      };
    });
    assert.equal(silentChoices.off.reminderStart, 'off');
    assert.equal(silentChoices.off.reminderEnd, 'off');
    assert.equal(silentChoices.off.reminderMissed, 'off');
    assert.equal(silentChoices.offUnres, 0);
    assert.equal(silentChoices.sound.reminderSound, 'silent');
    assert.equal(silentChoices.soundUnres, 0);
    count += 2;

    // Verify confirming multi-day log writes both yesterday and today.
    const multiCommit = await page.evaluate(async () => {
      window.TingsNative = undefined;
      save([{ hid: 'target', name: 'Walk', type: 'keepup', target: 7, durationMinutes: 30, priority: 2, logs: [] }]);
      const s = assistantFocusOpen({ operation: 'edit', kind: 'habit', targetId: 'target', now: Date.now() });
      const extract = async spec => ({ confidence: 0.95, function_calls: [{ name: spec.tool.name, arguments: { evidence: spec.tool.parameters.properties.evidence.enum[0] || '' } }] });
      await assistantFocusTurn(s, 'Lock it for yesterday and today', { extract, rank: async () => ({ rankings: [] }) });
      const first = assistantFocusCommitAction(s, 0);
      const second = assistantFocusCommitAction(s, 0);
      const keys = actualLogs(load()[0].logs).map(ts => dateKey(ts));
      return { firstOk: first.ok, secondOk: second.ok, keys };
    });
    assert.equal(multiCommit.firstOk, true);
    assert.equal(multiCommit.secondOk, true);
    assert.deepEqual(multiCommit.keys, ['2026-12-11', '2026-12-12']);
    count += 1;

    // Verify local-LLM rescue cannot invert "Remove notification and alarm" into turning reminders ON.
    const polarityGuard = await page.evaluate(() => {
      window.TingsNative = { isNative: true };
      save([{ hid: 'target', name: 'Walk', type: 'keepup', target: 7, durationMinutes: 30, priority: 2, logs: [] }]);
      const session = assistantFocusOpen({ operation: 'edit', kind: 'habit', targetId: 'target', now: Date.now() });
      const req = 'Remove notification and alarm';
      const state = { request: req, spans: [{ start: 0, end: req.length, text: req }], editBaseline: assistantFocusMaterialize(session), accepted: new Map(), covered: new Set() };
      const call = {
        name: 'patch_open_item',
        arguments: JSON.stringify({
          edits: [
            { field: 'reminderStart', spanIndex: 0, value: 'notification' },
            { field: 'reminderEnd', spanIndex: 0, value: 'alarm' }
          ]
        })
      };
      const verified = assistantLocalLlmVerifyPatch(call, state, session);
      return { staged: verified.staged, changes: Object.fromEntries(session.changes.map(c => [c.field, c.value])) };
    });
    assert.equal(polarityGuard.changes.reminderStart, 'off');
    assert.equal(polarityGuard.changes.reminderEnd, 'off');
    count += 1;

    // Verify pure-question feedback report preserves the user's question in `request`.
    const feedbackReq = await page.evaluate(() => {
      const thread = document.createElement('div');
      thread.innerHTML = '<div class="assistant-bubble assistant-bubble-user">When next ?</div><div class="assistant-bubble">Next on the schedule: Thu, Dec 17 at 5am.</div>';
      document.body.appendChild(thread);
      try {
        const raw = assistantFeedbackReport({ type: 'focus', text: 'Next on the schedule: Thu, Dec 17 at 5am.' }, { thread });
        return JSON.parse(raw).request;
      } finally {
        thread.remove();
      }
    });
    assert.equal(feedbackReq, 'When next ?');
    count += 1;

    assert.deepEqual(errors, []);
    console.log(`ok: ${count} everyday Needle 3 assertions passed`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
