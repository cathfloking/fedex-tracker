const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const pad = value => String(value).padStart(2, '0');
const archiveDate = /^(?:(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{4})(?:(?:\s*,\s*|\s+at\s+|\s+)(\d{1,2}):(\d{2})\s*(AM|PM))?$/i;

function parseDate(text) {
  const match = archiveDate.exec(text || '');
  if (!match) return undefined;
  const [, weekday, first, second, year, hour, minute, period] = match;
  const candidate = (day, month) => {
    const date = year + '-' + pad(month) + '-' + pad(day);
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date &&
      (!weekday || weekdays[parsed.getUTCDay()] === weekday.slice(0, 3).toLowerCase()) ? date : undefined;
  };
  // The older shipment summary can show day/month/year or month/day/year.
  const date = candidate(first, second) || candidate(second, first);
  if (!date || (hour && (+hour < 1 || +hour > 12 || +minute > 59))) return undefined;
  if (!hour) return date;
  return date + 'T' + pad((+hour % 12) + (period.toUpperCase() === 'PM' ? 12 : 0)) + ':' + minute;
}

export function parseArchivedTracking(text, trackingNumber) {
  const rawLines = text.split(/[\n\t]/).map(line => line.trim()).filter(Boolean);
  if (!rawLines.some(line => /\bolder tracking ID\b/i.test(line))) return undefined;
  const fields = new Map();
  const labels = /^(tracking id|delivered|delivery status|ship date|service|from|to|special handling)(?:\s*:\s*|\s+|$)(.*)$/i;
  for (let index = 0; index < rawLines.length; index++) {
    const field = labels.exec(rawLines[index]);
    if (!field) continue;
    const label = field[1].toLowerCase();
    if (fields.has(label)) continue;
    const next = rawLines[index + 1];
    if (field[2]) fields.set(label, field[2]);
    else if (next) {
      fields.set(label, next);
      index++;
    }
  }
  if (fields.get('tracking id')?.replace(/[\s-]/g, '') !== trackingNumber) return undefined;
  const shipped = parseDate(fields.get('ship date'));
  const delivered = parseDate(fields.get('delivered'));
  if (!shipped && !delivered) return undefined;
  const status = fields.get('delivery status') || (delivered ? 'Delivered' : 'Archived shipment');
  const details = ['from', 'to', 'special handling'].map(key => {
    const value = fields.get(key);
    return value && (key[0].toUpperCase() + key.slice(1) + ': ' + value);
  }).filter(Boolean);
  return {
    archive: true, shipped, delivered, received: undefined, receivedSource: undefined,
    deliveredSource: delivered ? 'FedEx older tracking summary' : undefined,
    status, group: /^delivered$/i.test(status) ? 'Delivered' : 'Review',
    service: fields.get('service'), events: [],
    note: ['FedEx provided an older shipment summary.', ...details].join(' · '),
  };
}
