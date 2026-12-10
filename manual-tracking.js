// Parse text copied from the US English FedEx Travel history section.
const dateHeading = /^(?:(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?),?\s+)?(?:(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})|([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4}))(?:\s+(.*))?$/i;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)\b\s*(.*)$/i;
const pad = number => String(number).padStart(2, '0');

export function parseTravelHistory(text) {
  let date;
  let scan;
  const events = [];
  for (const part of text.split(/[\n\t]+/)) {
    let line = part.trim().replace(/\s+/g, ' ');
    if (!line || /^(travel history|shipment travel history|time zone|local scan time|view travel history)$/i.test(line)) continue;
    const heading = dateHeading.exec(line);
    if (heading) {
      const [, numericMonth, numericDay, numericYear, monthName, namedDay, namedYear, trailing] = heading;
      const month = numericMonth || months.indexOf(monthName.slice(0, 3).toLowerCase()) + 1;
      const day = numericDay || namedDay;
      const year = numericYear || namedYear;
      const candidate = (year.length === 2 ? '20' + year : year) + '-' + pad(month) + '-' + pad(day);
      const parsed = new Date(candidate + 'T00:00:00Z');
      date = Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === candidate ? candidate : undefined;
      scan = undefined;
      if (!trailing || !clock.test(trailing)) continue;
      line = trailing;
    }
    // Stop carrying a date across a heading in an unsupported format.
    if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*,?\s+\d/i.test(line) || /^\d{1,2}[/.-]\d{1,2}[/.-]/.test(line)) {
      date = undefined;
      scan = undefined;
      continue;
    }
    const time = clock.exec(line);
    if (time) {
      const [, hours, minutes, seconds, period, description] = time;
      scan = undefined;
      if (!date || +hours < 1 || +hours > 12 || +minutes > 59 || +seconds > 59) continue;
      const hour = (+hours % 12) + (period.toUpperCase() === 'PM' ? 12 : 0);
      scan = {time: date + 'T' + pad(hour) + ':' + minutes + (seconds ? ':' + seconds : ''), description};
      events.push(scan);
    } else if (scan && !scan.description) {
      scan.description = line;
    } else if (scan) {
      if (!scan.location) scan.location = line;
      else scan.detail = [scan.detail, line].filter(Boolean).join(' · ');
    }
  }
  const completed = events.filter(event => event.description).sort((a, b) => b.time.localeCompare(a.time));
  if (!completed.length) return undefined;

  const received = completed.filter(event => /^(picked up|package received by fedex|received by fedex|dropped off at fedex(?: location)?)[.!]?$/i.test(event.description)).at(-1);
  const delivered = completed.find(event => /^delivered(?:[.!]|\s+to\s+.+)?$/i.test(event.description));
  return {
    events: completed,
    received: received?.time,
    receivedSource: received?.description,
    delivered: delivered?.time,
    deliveredSource: delivered?.description,
    status: completed[0].description,
    group: delivered && completed[0] === delivered ? 'Delivered'
      : /^(on the way|in transit|out for delivery|at (?:a |local )?fedex|departed|arrived|picked up)/i.test(completed[0].description)
        ? 'In transit' : 'Review',
  };
}
