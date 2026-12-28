// Group for listening only. Never merge repair ranges or change event order in the engine.
export function burstGroups(events) {
  const groups = [];
  for (const event of [...events].sort((a, b) => a.timeSec - b.timeSec)) {
    const last = groups.at(-1);
    if (!last || event.timeSec - last.events.at(-1).timeSec > 4 ||
      event.timeSec - last.events[0].timeSec > 10) {
      groups.push({ events: [event], range: { ...event.range } });
    } else {
      last.events.push(event);
      last.range.startSec = Math.min(last.range.startSec, event.range.startSec);
      last.range.endSec = Math.max(last.range.endSec, event.range.endSec);
    }
  }
  return groups;
}
