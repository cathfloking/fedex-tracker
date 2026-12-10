const dayMilliseconds = 86400000;

function calendarDay(timestamp) {
  const date = /^\d{4}-\d{2}-\d{2}(?=T|$)/.exec(timestamp || '')?.[0];
  if (!date) return undefined;
  const midnight = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(+midnight) || midnight.toISOString().slice(0, 10) !== date) return undefined;
  return +midnight / dayMilliseconds;
}

export function transitDays({shipped, received, delivered}) {
  const shipDay = calendarDay(shipped);
  const acceptanceDay = calendarDay(received);
  const start = shipDay ?? acceptanceDay;
  const end = calendarDay(delivered);
  if (start === undefined || end === undefined || end < start) return undefined;

  // Date arithmetic uses the carrier's displayed calendar dates. Count from the day after shipping.
  const calendar = end - start;
  const weeks = Math.floor(calendar / 7);
  let business = weeks * 5;
  for (let day = start + weeks * 7 + 1; day <= end; day++) {
    const weekday = new Date(day * dayMilliseconds).getUTCDay();
    if (weekday >= 1 && weekday <= 5) business++;
  }
  if (calendar > 0 && new Date(end * dayMilliseconds).getUTCDay() === 6) business++;

  const source = shipDay !== undefined ? 'Actual ship date' : 'FedEx acceptance';
  return {calendar, business, source};
}
