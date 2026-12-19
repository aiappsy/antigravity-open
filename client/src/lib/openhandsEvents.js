// Pure helpers for reading OpenHands (V0 API) event lists. Kept free of React so
// they can be unit-tested with plain Node.
//
// NOTE: this matches the V0 event shape (action/source/args/extras). V1 events
// are keyed by `kind` and are NOT understood here; see the V1 port notes in the
// review report before upgrading the OpenHands image.

export function normalizeEvents(evRes) {
  if (Array.isArray(evRes)) return evRes;
  return evRes?.events || evRes?.items || [];
}

// Highest numeric event id in the list, or -1 if there is none.
export function maxEventId(evRes) {
  let max = -1;
  for (const ev of normalizeEvents(evRes)) {
    if (typeof ev?.id === 'number' && ev.id > max) max = ev.id;
  }
  return max;
}

// Summarise the events that belong to the CURRENT turn.
//
// An OpenHands conversation returns its whole history on every poll. On a
// follow-up message the previous turn's "finish" / "awaiting_user_input" event
// is still in that history, so without `afterId` the poll would think the new
// turn had already finished and would show the old answer. Pass the highest id
// seen before the follow-up was sent as `afterId` to ignore everything older.
export function summarizeEvents(evRes, afterId = -1) {
  const tools = [];
  let text = '';
  let finished = false;

  for (const ev of normalizeEvents(evRes)) {
    if (typeof ev?.id === 'number' && ev.id <= afterId) continue;

    if (ev.action && ev.action !== 'message') {
      tools.push({
        id: String(ev.id ?? tools.length),
        name: ev.action,
        args: ev.args || {},
        result: ev.content || ev.message || '',
        status: 'done',
      });
    }
    if (ev.source === 'agent' && (ev.message || ev.args?.content)) {
      text = ev.args?.content || ev.message;
    }
    if (ev.action === 'finish' || ev.extras?.agent_state === 'awaiting_user_input') {
      finished = true;
    }
  }

  return { tools, text, finished };
}
