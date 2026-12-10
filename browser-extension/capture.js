const dashboardOrigins = new Set([
  'https://rx-shipment-tracker.adaptablewalrus6.chatgpt.site',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://a237956e1c3c819189ce00956bb75512--3000--preview.chatgpt.site',
]);
let capturing = false;

chrome.runtime.onMessageExternal.addListener((request, sender, reply) => {
  if (!dashboardOrigins.has(sender.origin) || sender.frameId !== 0 || request?.action !== 'capture-background') return;
  if (!/^\d{12,22}$/.test(request.number) || typeof request.number !== 'string') {
    reply({error: 'The tracking number is invalid.'});
    return;
  }
  if (capturing) {
    reply({error: 'A FedEx capture is already running.'});
    return;
  }
  capturing = true;
  capture(request.number).then(
    result => { capturing = false; reply(result); },
    error => { capturing = false; reply({error: error.message}); },
  );
  return true;
});

async function capture(number) {
  const tab = await chrome.tabs.create({url: 'https://www.fedex.com/fedextrack/?trknbr=' + number, active: false});
  const deadline = Date.now() + 40000;
  let clickedAt = 0;
  let history;
  let service;
  let serviceDeadline;
  let stage = 'FedEx did not finish loading the tracking page.';
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 650));
    if (!await chrome.tabs.get(tab.id).catch(() => null)) throw new Error('The FedEx tab was closed.');
    if (history && Date.now() >= serviceDeadline) break;
    const executions = await chrome.scripting.executeScript({
      target: {tabId: tab.id}, func: readTravelHistory, args: [number, Boolean(history) || Date.now() - clickedAt > 4000, Boolean(history)],
    }).catch(() => []);
    const result = executions[0]?.result;
    if (result?.clicked) clickedAt = Date.now();
    if (result?.notFound || result?.archived) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      return result;
    }
    service ||= result?.service;
    if (!history && result?.text) {
      history = result.text;
      serviceDeadline = Date.now() + 5000;
    }
    if (history && service) break;
    if (history && result?.serviceUnavailable) break;
    if (result?.stage) stage = result.stage;
  }
  if (history) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    return {text: history, service};
  }
  throw new Error(stage + ' The FedEx tab is still open for review.');
}

// Read the rendered history in the tab opened for this tracking number.
function readTravelHistory(number, canExpand, seekService) {
  if (location.origin !== 'https://www.fedex.com') return;
  if (!/\/fedextrack(?:\/|$)/i.test(location.pathname)) return {stage: 'FedEx redirected away from the tracking page.'};
  const query = new URLSearchParams(location.search);
  const fragment = new URLSearchParams(location.hash.replace(/^#(?:.*?\?)?/, ''));
  const identifiers = [...query, ...fragment]
    .filter(([key]) => /^(trknbr|tracknumbers?|trackingnumber)$/i.test(key))
    .flatMap(([, value]) => value.split(/[\s,;]+/).filter(Boolean));
  if (identifiers.length && identifiers.some(value => value !== number)) {
    return {stage: 'The FedEx page URL contains a different tracking number.'};
  }
  const visibleText = document.body?.innerText || '';
  if (!identifiers.length && !new RegExp('(?:^|[^0-9])' + number + '(?:$|[^0-9])').test(visibleText)) {
    return {stage: 'The requested tracking number could not be verified on the FedEx page.'};
  }

  const message = visibleText.replace(/\s+/g, ' ');
  if (/\bwe (?:can['’]t|cannot|could not|couldn['’]t) find (?:that|this|the|your) tracking number\b/i.test(message)) {
    return {notFound: true};
  }

  if (/\bolder tracking ID\b/i.test(visibleText)) {
    const lines = visibleText.split(/[\n\t]/).map(line => line.trim()).filter(Boolean);
    const fields = /^(tracking id|delivered|delivery status|ship date|service|from|to|special handling)(?:\s*:\s*|\s+|$)(.*)$/i;
    const summary = new Map();
    for (let index = 0; index < lines.length; index++) {
      const match = fields.exec(lines[index]);
      if (!match) continue;
      const label = match[1].toLowerCase();
      if (summary.has(label)) continue;
      const value = match[2] || lines[++index];
      if (value && value.length < 300) summary.set(label, value);
    }
    if (summary.get('tracking id')?.replace(/[\s-]/g, '') !== number) {
      return {stage: 'The older FedEx summary did not show the requested tracking number.'};
    }
    if (!['ship date', 'delivered'].some(key => /\d{1,2}\/\d{1,2}\/\d{4}/.test(summary.get(key) || ''))) {
      return {stage: 'The older FedEx summary did not show a readable ship or delivery date.'};
    }
    return {archived: true, text: ['FedEx older tracking ID summary', ...[...summary].map(([label, value]) => label + ': ' + value)].join('\n')};
  }

  const headingText = /^(?:(?:view|show|hide|expand|collapse|see)\s+)?(?:shipment\s+)?(?:travel history|tracking history|shipment progress)(?:\s+details)?$/i;
  const dateLine = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*,?\s+)?(?:\d{1,2}\/\d{1,2}\/\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})(?=\s|$)/im;
  const timeLine = /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)\b/i;
  const nextSection = /^(shipment facts|shipment overview|shipment details|proof of delivery|quick links|about fedex)$/i;
  const label = node => (node?.getAttribute('aria-label') || node?.innerText || '').trim().replace(/\s+/g, ' ');
  const roots = [document];
  for (const root of roots) {
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) roots.push(node.shadowRoot);
    }
  }
  const controls = 'button,[role="button"],[role="tab"],summary,a';
  const selectors = 'h1,h2,h3,h4,h5,h6,[role="heading"],span,' + controls;
  const visible = node => Boolean(node?.getClientRects?.().length) && getComputedStyle(node).visibility === 'visible';
  const select = selector => roots.flatMap(root => [...root.querySelectorAll(selector)]);
  const opened = globalThis.fedexTrackerOpenedControls ??= new WeakSet();
  const canOpen = node => visible(node) && !opened.has(node) &&
    !node.matches(':disabled,[aria-disabled="true"]') && node.getAttribute('aria-expanded') !== 'true' &&
    node.getAttribute('aria-selected') !== 'true';

  const serviceLabels = select('th,td,[role="rowheader"],[role="cell"],dt,span,div,p')
    .filter(node => visible(node) && /^service:?$/i.test(label(node)));
  const serviceValue = value => {
    const text = value?.trim().replace(/\s+/g, ' ');
    return text && text.length <= 100 &&
      !/^(service|terms|special handling(?: section)?|signature services)$/i.test(text) ? text : undefined;
  };
  let service;
  for (const field of serviceLabels) {
    const value = field.nextElementSibling || (label(field.parentElement) === label(field) && field.parentElement.nextElementSibling);
    if (!visible(value)) continue;
    service = serviceValue(value.innerText);
    if (service) break;
  }
  if (!service) {
    const lines = visibleText.split(/[\n\t]/).map(line => line.trim()).filter(Boolean);
    const section = lines.findIndex(line => /^services$/i.test(line));
    const field = lines[section + 1]?.match(/^service(?:\s*:\s*|\s+|$)(.*)$/i);
    if (section >= 0 && field) service = serviceValue(field[1] || lines[section + 2]);
  }

  if (seekService) {
    if (service) return {service};
    const serviceControls = select(controls)
      .filter(node => visible(node) && /^(?:(?:view|show|expand)\s+)?(?:shipment facts|shipment details|services)$/i.test(label(node)));
    const toggle = serviceControls.find(canOpen);
    if (toggle) {
      opened.add(toggle);
      toggle.click();
      return {clicked: true};
    }
    return serviceControls.length ? {} : {serviceUnavailable: true};
  }

  const headings = select(selectors).filter(node => visible(node) && headingText.test(label(node)));

  function historyText(container, controlled) {
    const lines = (container.innerText || '').split('\n').map(line => line.trim());
    const title = lines.findIndex(line => headingText.test(line));
    if (title < 0 && !controlled) return;
    const history = lines.slice(title + 1);
    const end = history.findIndex(line => nextSection.test(line));
    const text = (end < 0 ? history : history.slice(0, end)).join('\n').trim();
    if (text.length <= 50000 && dateLine.test(text) && timeLine.test(text)) return text;
  }

  for (const heading of headings) {
    const control = heading.getAttribute('aria-controls');
    const controlled = control && heading.getRootNode().getElementById(control);
    if (controlled?.getClientRects().length) {
      const text = historyText(controlled, true);
      if (text) return {text, service};
    }
    let container = heading.parentElement;
    for (let depth = 0; container && depth < 8 && container !== document.body; depth++, container = container.parentElement) {
      const text = historyText(container, false);
      if (text) return {text, service};
    }
  }

  const moreDetails = roots.flatMap(root => [...root.querySelectorAll(controls)])
    .find(node => /^view more details$/i.test(label(node)) && canOpen(node));

  if (canExpand) {
    const historyToggle = headings.map(node => node.closest(controls))
      .find(node => canOpen(node) && !/^(hide|collapse)\b/i.test(label(node)));
    if (historyToggle) {
      opened.add(historyToggle);
      historyToggle.click();
      return {clicked: true, service, stage: 'FedEx opened Travel History, but no dated scans were readable.'};
    }
    if (moreDetails) {
      opened.add(moreDetails);
      moreDetails.click();
      return {clicked: true, service, stage: 'FedEx shipment details opened. Waiting for Travel History.'};
    }
  }
  if (moreDetails) return {service, stage: 'FedEx showed View more details, but Travel History is still loading.'};
  return {service, stage: headings.length
    ? 'Travel history was found, but no dated scans were readable. Check whether FedEx shows scans.'
    : 'The tracking page loaded, but its Travel history section could not be found.'};
}
