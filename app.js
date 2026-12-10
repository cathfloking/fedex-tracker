import Papa from 'papaparse';
import './styles.css';
import {parseTravelHistory} from './manual-tracking.js';
import {captureTravelHistory} from './browser-capture.js';
import {transitDays} from './transit-days.js';
import {parseArchivedTracking} from './archived-tracking.js';

const icons = import.meta.glob('./icons/*.svg', {query: '?raw', import: 'default', eager: true});
const icon = name => icons['./icons/' + name + '.svg'] || '';
const $ = id => document.getElementById(id);
for (const node of document.querySelectorAll('[data-icon]')) {
  node.innerHTML = icon(node.dataset.icon);
  node.setAttribute('aria-hidden', 'true');
}

const trackingPattern = /^\d{12,22}$/;
const maxRows = 1000;
const batchSpacingMs = 3000;
const batchCooldownMs = 30000;
let sheets = [];
let rows = [];
let busy = false;
let stopBatch = false;
let capturePausedUntil = 0;
let cooldownInterval;
let detailRow;
let view;
let config = {};
if (import.meta.env.MODE === 'production-site') {
  $('connection').textContent = 'Browser capture';
  $('extension-download').hidden = false;
} else {
  fetch('/api/config').then(response => response.json()).then(data => {
    config = data;
    $('connection').textContent = data.sandbox ? 'FedEx sandbox' : data.live ? 'Live FedEx lookup' : 'Manual tracking available';
    $('live-lookup').hidden = !data.live;
  }).catch(() => { $('connection').textContent = 'Connection unavailable'; });
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function updateNotice(node, text, error = false) {
  const changed = node.textContent !== text;
  node.hidden = !text;
  node.textContent = text;
  node.classList.toggle('error', error);
  if (changed && text && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.getAnimations().forEach(animation => animation.cancel());
    node.animate([{opacity: 0.55, transform: 'translateY(3px)'}, {opacity: 1, transform: 'none'}],
      {duration: 180, easing: 'ease-out'});
  }
}

function message(text, error = false) {
  updateNotice($('message'), text, error);
}

function setBusy(value) {
  busy = value;
  for (const id of ['choose', 'lookup', 'live-lookup', 'sheet', 'header-row', 'rx-column', 'tracking-column', 'export']) $(id).disabled = value;
  if (!value) $('export').disabled = !rows.length;
  updateCaptureButtons();
  $('manual-import').disabled = value;
}

function xlsxText(cell) {
  const value = cell.value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || String(value).length > 15) return '[Save long identifiers as text in Excel]';
    if (/^0+$/.test(cell.numFmt || '')) return String(value).padStart(cell.numFmt.length, '0');
  }
  if (value && typeof value === 'object' && 'formula' in value) return '';
  return cell.text.trim();
}

async function readFile(file) {
  if (!file || busy) return;
  setBusy(true);
  $('mapping').hidden = true;
  message('Reading spreadsheet…');
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('Choose a spreadsheet under 5 MB.');
    if (/\.csv$/i.test(file.name)) {
      const parsed = Papa.parse(await file.text(), {skipEmptyLines: 'greedy', preview: maxRows + 102});
      if (parsed.errors.some(error => error.type === 'Quotes')) throw new Error('The CSV contains an invalid quoted field.');
      sheets = [{name: 'CSV', data: parsed.data}];
    } else if (/\.xlsx$/i.test(file.name)) {
      const {default: ExcelJS} = await import('exceljs/dist/exceljs.min.js');
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await file.arrayBuffer());
      sheets = book.worksheets.map(sheet => {
        const data = [];
        for (let index = 1; index <= Math.min(sheet.rowCount, maxRows + 101); index++) {
          const row = sheet.getRow(index);
          const cells = [];
          row.eachCell((cell, column) => { cells[column - 1] = xlsxText(cell); });
          data.push(cells);
        }
        return {name: sheet.name, data, tooManyRows: sheet.rowCount > maxRows + 101};
      });
    } else {
      throw new Error('Choose an Excel (.xlsx) or CSV file.');
    }

    if (!sheets.some(sheet => sheet.data.length)) throw new Error('The spreadsheet is empty.');
    $('filename').textContent = file.name;
    $('sheet').replaceChildren(...sheets.map(({name}, index) => new Option(name, index)));
    $('header-row').value = 1;
    mapColumns();
    $('mapping').hidden = false;
    message('');
  } catch (error) {
    message(error.message || 'Unable to read the spreadsheet.', true);
  } finally {
    setBusy(false);
    $('file').value = '';
  }
}

const currentSheet = () => sheets[Number($('sheet').value)];
const headerIndex = () => Number($('header-row').value) - 1;
const normalizeHeader = text => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
function mapColumns() {
  const data = currentSheet()?.data || [];
  const header = data[headerIndex()] || [];
  const width = Math.max(header.length, ...data.slice(headerIndex() + 1, headerIndex() + 21).map(row => row.length));
  const patterns = {
    'rx-column': /^(rx|rxnumber|rxno|prescription|prescriptionnumber|prescriptionno|prescriptionid)$/,
    'tracking-column': /^(fedex)?(tracking|trackingid|trackingno|trackingnumber|trackingnum)$/,
  };
  for (const [id, pattern] of Object.entries(patterns)) {
    const options = Array.from({length: width}, (_, index) => new Option(String(header[index] || 'Column ' + (index + 1)), index));
    $(id).replaceChildren(new Option('Select a column', ''), ...options);
    const match = header.findIndex(value => pattern.test(normalizeHeader(value)));
    $(id).value = match === -1 ? '' : match;
  }
}

function trackingNumbersInCell(value) {
  const normalize = part => part.trim().replace(/[\s-]+/g, '');
  const parts = String(value ?? '').split(/[,;|\r\n]+/).flatMap(part => {
    const tokens = part.trim().split(/\s+/).map(normalize);
    return tokens.every(number => trackingPattern.test(number)) ? tokens : [normalize(part)];
  }).filter(Boolean);
  return parts.length ? [...new Set(parts)] : [''];
}

async function lookup(event) {
  event.preventDefault();
  if (busy) return;
  const rxColumn = Number($('rx-column').value);
  const trackingColumn = Number($('tracking-column').value);
  if (rxColumn === trackingColumn) return message('Select two different columns.', true);
  const {data, tooManyRows} = currentSheet();
  const records = data.slice(headerIndex() + 1).filter(row => row.some(value => String(value ?? '').trim()));
  if (!records.length) return message('No shipment rows were found below the selected header.', true);
  if (tooManyRows || records.length > maxRows) return message('Use a worksheet with up to 1,000 shipment rows.', true);
  const shipments = records.flatMap(row => {
    const rx = String(row[rxColumn] ?? '').trim();
    const numbers = trackingNumbersInCell(row[trackingColumn]);
    return numbers.map(number => ({rx, number, splitFill: numbers.length > 1}));
  });
  if (event.submitter?.id !== 'live-lookup') {
    rows = shipments.map(row => ({
      ...row, group: 'Review', status: !row.rx ? 'Missing prescription number'
        : trackingPattern.test(row.number) ? 'Awaiting scan history' : 'Invalid tracking number',
    }));
    view = 'manual';
    captureStatus('');
    $('search').value = '';
    $('filter').value = '';
    render();
    const extra = shipments.length - records.length;
    message(extra
      ? `Prepared ${shipments.length} shipment rows from ${records.length} spreadsheet rows. Split fills are listed separately.`
      : 'Capture all pending shipments below, or open a row to capture one shipment.');
    return;
  }
  if (!config.live) return message('Live lookup requires a configured FedEx connection.', true);

  setBusy(true);
  try {
    const eligible = uniqueNumbers(shipments);
    const results = new Map();
    let failure;
    for (let i = 0; i < eligible.length; i += 30) {
      message('Checking tracking numbers ' + (i + 1) + '–' + Math.min(i + 30, eligible.length) + ' of ' + eligible.length + '…');
      try {
        const response = await fetch('/api/track', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({numbers: eligible.slice(i, i + 30)}),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'FedEx lookup failed.');
        for (const [number, result] of Object.entries(data)) results.set(number, result);
      } catch (error) {
        failure = error.message;
        break;
      }
    }
    rows = shipments.map(row => {
      let result = results.get(row.number);
      if (!row.rx) result = {...result, status: 'Missing prescription number', group: 'Review'};
      else if (!trackingPattern.test(row.number)) {
        result = {status: 'Invalid tracking number', group: 'Review', note: 'Use the full numeric tracking number. In Excel, store long identifiers as text.'};
      } else if (!result) result = {status: 'Lookup incomplete', group: 'Review', note: failure};
      return {...row, ...result};
    });
    view = config.sandbox ? 'sandbox' : 'live';
    captureStatus('');
    $('search').value = '';
    $('filter').value = '';
    render();
    message(failure ? failure + ' Completed results are shown below.' : rows.length + ' shipment rows processed.', Boolean(failure));
  } finally {
    setBusy(false);
  }
}

function timestamp(value) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?/.exec(value || '');
  if (!match) return element('span', value || '—');
  const [, date, hour, minute, second, zone] = match;
  const time = element('time', new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}).format(new Date(date + 'T00:00:00Z')));
  time.dateTime = value;
  time.append(element('small', hour + ':' + minute + (second ? ':' + second : '') + (zone ? ' · UTC' + (zone === 'Z' ? '' : zone) : '')));
  return time;
}

function fedexLink(number) {
  const link = element('a', number);
  link.href = 'https://www.fedex.com/fedextrack/?trknbr=' + encodeURIComponent(number);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function uniqueNumbers(shipments) {
  return [...new Set(shipments.map(row => row.number).filter(number => trackingPattern.test(number)))];
}

function hasCapture(row) {
  return Boolean(row?.archive || row?.notFound || row?.events?.length);
}

function pendingNumbers() {
  return uniqueNumbers(rows.filter(row => !hasCapture(row)));
}

function captureStatus(text, error = false) {
  updateNotice($('capture-status'), text, error);
}

function applyCapture(number, {text, notFound, service}) {
  const result = notFound ? {
    notFound: true,
    status: 'FedEx lookup unconfirmed',
    group: 'Review',
    events: [],
    shipped: undefined,
    received: undefined,
    delivered: undefined,
    receivedSource: undefined,
    deliveredSource: undefined,
    service: undefined,
    note: 'FedEx returned a not-found response. Retry the lookup or verify the number on FedEx before treating it as invalid.',
  } : parseArchivedTracking(text, number) || parseTravelHistory(text);
  if (!result) throw new Error('No dated scans or matching older shipment summary recognized.');
  for (const shipment of rows) {
    if (shipment.number !== number) continue;
    if (shipment.notFound) shipment.note = undefined;
    Object.assign(shipment, {archive: false, notFound: false}, result);
    if (service) shipment.service = service;
    if (!shipment.rx && !result.notFound) Object.assign(shipment, {status: 'Missing prescription number', group: 'Review'});
  }
  render(number);
  return result;
}

function cooldownRemaining() {
  return Math.max(0, capturePausedUntil - Date.now());
}

function updateCaptureButtons() {
  const unavailable = busy || cooldownRemaining() > 0;
  $('capture-batch').disabled = unavailable || !pendingNumbers().length;
  $('capture-history').disabled = unavailable || (hasCapture(detailRow) && !detailRow?.notFound);
}

function startCaptureCooldown() {
  capturePausedUntil = Date.now() + batchCooldownMs;
  const displays = document.querySelectorAll('[data-capture-cooldown]');
  const fills = Array.from(displays, display => {
    display.hidden = false;
    return display.querySelector('.cooldown-fill').animate(
      [{transform: 'scaleX(0)'}, {transform: 'scaleX(1)'}],
      {duration: cooldownRemaining(), easing: 'linear', fill: 'forwards'},
    );
  });
  const tick = () => {
    const remaining = cooldownRemaining();
    const seconds = Math.ceil(remaining / 1000);
    const time = '0:' + String(seconds).padStart(2, '0');
    for (const display of displays) {
      display.hidden = !remaining;
      const clock = display.querySelector('[role="timer"]');
      if (clock.textContent !== time) clock.textContent = time;
    }
    if (remaining) return;
    clearInterval(cooldownInterval);
    fills.forEach(animation => animation.cancel());
    capturePausedUntil = 0;
    updateCaptureButtons();
    captureStatus(pendingNumbers().length
      ? 'Cooldown complete. Select Capture pending shipments to resume.'
      : 'Cooldown complete. You can retry unconfirmed shipments.');
    if ($('details').open && detailRow?.notFound) {
      updateNotice($('manual-message'), 'Cooldown complete. You can retry this shipment.');
    }
  };
  clearInterval(cooldownInterval);
  cooldownInterval = setInterval(tick, 200);
  tick();
}

async function captureBatch() {
  if (busy || view !== 'manual') return;
  const numbers = pendingNumbers();
  if (!numbers.length) return;
  if (cooldownRemaining()) return;
  stopBatch = false;
  setBusy(true);
  $('stop-batch').hidden = false;
  $('stop-batch').disabled = false;
  let completed = 0;
  let notFound = 0;
  let consecutiveMisses = 0;
  try {
    for (const number of numbers) {
      if (stopBatch) break;
      if (completed > 0) {
        await new Promise(resolve => setTimeout(resolve, batchSpacingMs));
        if (stopBatch) break;
      }
      captureStatus(`Capturing tracking number ${completed + 1} of ${numbers.length} in the background…`);
      const result = applyCapture(number, await captureTravelHistory(number));
      if (result.notFound) notFound++;
      consecutiveMisses = result.notFound ? consecutiveMisses + 1 : 0;
      completed++;
      if (consecutiveMisses >= 2) {
        startCaptureCooldown();
        const remaining = numbers.length - completed;
        captureStatus(`FedEx returned two consecutive not-found responses. ${completed} of ${numbers.length} checked, ${remaining} pending. Resume or retry when the countdown ends.`, true);
        return;
      }
    }
    const summary = notFound
      ? `${completed} of ${numbers.length} tracking numbers checked. ${notFound} unconfirmed and marked for review. Results are ready to export.`
      : `${completed} of ${numbers.length} tracking numbers captured. Results are ready to export.`;
    captureStatus((stopBatch && completed < numbers.length ? 'Batch stopped. ' : '') + summary);
  } catch (error) {
    captureStatus(`Batch paused at ${numbers[completed]} after capturing ${completed} of ${numbers.length}. ${error.message}`, true);
  } finally {
    $('stop-batch').hidden = true;
    setBusy(false);
  }
}

function showDetails(row, open = true) {
  detailRow = row;
  $('detail-id').textContent = [row.rx, row.number].filter(Boolean).join(' · ');
  const body = $('detail-body');
  body.replaceChildren(element('p', [row.status, row.service].filter(Boolean).join(' · ')));
  if (row.note) body.append(element('p', row.note));
  const milestones = element('dl', '', 'milestones');
  for (const [label, value, source] of [
    ['Received by FedEx', row.received, row.receivedSource],
    ['Actual ship date and time', row.shipped],
    ['Delivered', row.delivered, row.deliveredSource],
  ]) {
    const item = element('div');
    const data = element('dd');
    data.append(timestamp(value));
    if (source) data.append(element('small', source));
    item.append(element('dt', label), data);
    milestones.append(item);
  }
  const duration = transitDays(row);
  if (duration) {
    const item = element('div');
    item.append(element('dt', 'Transit days'), element('dd', `${duration.calendar} calendar · ${duration.business} business · From ${duration.source}`));
    milestones.append(item);
  }
  body.append(milestones, element('h3', 'Scan history'));
  if (row.events?.length) {
    const list = element('ol', '', 'timeline');
    for (const scan of row.events) {
      const item = element('li');
      item.append(element('strong', scan.description || scan.code || 'Scan'), timestamp(scan.time));
      if (scan.location || scan.detail) item.append(element('p', [scan.location, scan.detail].filter(Boolean).join(' · ')));
      list.append(item);
    }
    body.append(list);
  } else {
    body.append(element('p', row.archive ? 'FedEx only provided shipment summary dates.' : 'No scan events available.'));
  }
  if (['live', 'manual'].includes(view) && trackingPattern.test(row.number)) {
    const link = fedexLink(row.number);
    link.textContent = 'View tracking on FedEx';
    body.append(link);
  }
  const manual = $('manual-entry');
  manual.hidden = view !== 'manual' || !trackingPattern.test(row.number);
  if (!manual.hidden) {
    $('manual-text').value = '';
    $('manual-message').textContent = row.notFound
      ? 'FedEx returned a not-found response. You can retry this shipment or check it on FedEx.'
      : hasCapture(row) ? 'Tracking details are already in Shipment results. Click Done to return.' : '';
    const notice = $('manual-message');
    notice.className = row.notFound ? 'capture-error' : hasCapture(row) ? 'capture-confirmation' : '';
    const captureButton = $('capture-history');
    captureButton.textContent = row.notFound ? 'Retry FedEx lookup' : 'Capture from FedEx';
    updateCaptureButtons();
    $('manual-import').disabled = busy;
    const importResult = captureResult => {
      const result = applyCapture(row.number, captureResult);
      const count = result.events.length;
      const confirmation = result.notFound
        ? `FedEx returned a not-found response for ${row.number}. The matching rows are marked for review and can be retried.`
        : result.archive
        ? `Added the older FedEx shipment summary to Shipment results for ${row.number}.`
        : `Added ${count} ${count === 1 ? 'scan' : 'scans'} to Shipment results for ${row.number}.`;
      captureStatus(confirmation + ' Export CSV to keep a copy.');
      if ($('details').open && captureButton.onclick === capture) {
        showDetails(row, false);
        updateNotice(notice, confirmation + ' Click Done to return.');
        notice.className = result.notFound ? 'capture-error' : 'capture-confirmation';
      }
    };
    const showError = error => {
      captureStatus(error.message, true);
      if ($('details').open && captureButton.onclick === capture) {
        updateNotice(notice, error.message);
        notice.className = 'capture-error';
      }
    };
    manual.onsubmit = event => {
      event.preventDefault();
      if (busy) return;
      try {
        importResult({text: $('manual-text').value});
      } catch (error) {
        showError(error);
      }
    };
    async function capture() {
      if (busy || (hasCapture(row) && !row.notFound)) return;
      if (cooldownRemaining()) return;
      setBusy(true);
      notice.className = '';
      updateNotice(notice, 'Capturing FedEx tracking details in the background…');
      captureStatus(notice.textContent);
      try {
        importResult(await captureTravelHistory(row.number));
      } catch (error) {
        showError(error);
      } finally {
        setBusy(false);
      }
    }
    captureButton.onclick = capture;
  }
  if (open) $('details').showModal();
}

function renderRows(updatedNumber) {
  const query = $('search').value.trim().toLowerCase();
  const filter = $('filter').value;
  const visible = rows.filter(row => (!filter || row.group === filter) && (row.rx.toLowerCase().includes(query) || row.number.includes(query)));
  const body = $('rows');
  body.replaceChildren();
  for (const row of visible) {
    const tr = element('tr');
    if (updatedNumber === row.number) tr.classList.add('capture-updated');
    const duration = transitDays(row);
    for (const content of [
      row.rx || '—',
      ['live', 'manual'].includes(view) && trackingPattern.test(row.number) ? fedexLink(row.number) : row.number || '—',
      element('span', row.status, 'badge ' + row.group.toLowerCase().replace(' ', '-')),
      timestamp(row.received),
      timestamp(row.delivered),
      String(duration?.calendar ?? '—'),
      String(duration?.business ?? '—'),
      row.service || '—',
    ]) {
      const td = element('td');
      td.append(content);
      tr.append(td);
    }
    const td = element('td');
    const detail = element('button', '', 'secondary detail-button');
    detail.innerHTML = icon('chevron-right');
    detail.setAttribute('aria-label', 'Tracking details for ' + (row.rx || row.number || 'this row') +
      (row.splitFill && row.rx && row.number ? ' · ' + row.number : ''));
    detail.addEventListener('click', () => showDetails(row));
    td.append(detail);
    tr.append(td);
    body.append(tr);
  }
  if (!visible.length) {
    const tr = element('tr');
    const td = element('td', 'No shipments match your search.');
    td.colSpan = 9;
    tr.append(td);
    body.append(tr);
  }
  const unique = uniqueNumbers(rows).length;
  const duplicates = rows.filter(row => trackingPattern.test(row.number)).length - unique;
  $('count').textContent = `Showing ${visible.length} of ${rows.length} shipment rows` +
    (duplicates ? ` · ${unique} unique tracking ${unique === 1 ? 'number' : 'numbers'} · ${duplicates} duplicate ${duplicates === 1 ? 'row shares' : 'rows share'} results` : '');
}

function render(updatedNumber) {
  $('results').hidden = !view;
  $('export').disabled = busy || !rows.length;
  $('capture-batch').hidden = view !== 'manual';
  updateCaptureButtons();
  if (!view) return;
  $('result-description').textContent = {
    manual: 'FedEx tracking results', sandbox: 'FedEx sandbox results', live: 'Live FedEx tracking results',
  }[view] || '';
  const metrics = [
    ['Total shipments', 'package', rows.length],
    ['Delivered', 'package-check', rows.filter(row => row.group === 'Delivered').length],
    ['In transit', 'truck', rows.filter(row => row.group === 'In transit').length],
    ['Needs review', 'triangle-alert', rows.filter(row => row.group === 'Review').length],
  ];
  $('metrics').replaceChildren(...metrics.map(([name, symbol, count]) => {
    const card = element('div', '', 'metric');
    const tile = element('span', '', 'tile');
    tile.innerHTML = icon(symbol);
    tile.setAttribute('aria-hidden', 'true');
    const label = element('div');
    label.append(element('small', name), element('strong', String(count)));
    card.append(tile, label);
    return card;
  }));
  renderRows(updatedNumber);
}

function exportCsv() {
  const fields = ['Data source', 'Prescription number', 'FedEx tracking number', 'Status', 'Received by FedEx', 'Acceptance source', 'Actual ship date and time', 'Delivered', 'Delivery source', 'Calendar transit days', 'Business transit days', 'Transit start source', 'Shipping service', 'Scan history', 'Notes'];
  const data = rows.map(row => {
    const duration = transitDays(row);
    return [
      view, row.rx, row.number, row.status, row.received, row.receivedSource, row.shipped, row.delivered, row.deliveredSource,
      duration?.calendar, duration?.business, duration?.source, row.service,
      row.events?.map(scan => [scan.time, scan.description, scan.location, scan.detail].filter(Boolean).join(' · ')).join('\n'),
      row.note,
    ];
  });
  const csv = Papa.unparse({fields, data}, {escapeFormulae: true});
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const link = element('a');
  link.href = url;
  link.download = 'fedex-shipments-' + view + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('choose').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', event => readFile(event.target.files[0]));
for (const name of ['dragover', 'dragleave', 'drop']) {
  $('drop').addEventListener(name, event => {
    event.preventDefault();
    $('drop').classList.toggle('drag', name === 'dragover');
    if (name === 'drop') readFile(event.dataTransfer.files[0]);
  });
}
$('mapping').addEventListener('submit', lookup);
$('capture-batch').addEventListener('click', captureBatch);
$('stop-batch').addEventListener('click', () => {
  stopBatch = true;
  $('stop-batch').disabled = true;
  captureStatus('Stopping after the current tracking number…');
});
$('sheet').addEventListener('change', mapColumns);
$('header-row').addEventListener('input', mapColumns);
$('search').addEventListener('input', renderRows);
$('filter').addEventListener('change', renderRows);
$('export').addEventListener('click', exportCsv);
render();
