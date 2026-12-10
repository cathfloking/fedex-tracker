const dashboardOrigins = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://a237956e1c3c819189ce00956bb75512--3000--preview.chatgpt.site',
]);
let capturing = false;

chrome.runtime.onMessageExternal.addListener((request, sender, reply) => {
  if (!dashboardOrigins.has(sender.origin) || sender.frameId !== 0 || request?.action !== 'capture') return;
  if (!/^\d{12,22}$/.test(request.number) || typeof request.number !== 'string') {
    reply({error: 'The tracking number is invalid.'});
    return;
  }
  if (capturing) {
    reply({error: 'A FedEx capture is already running.'});
    return;
  }
  capturing = true;
  capture(request.number, sender.tab?.id).then(
    text => reply({text}),
    error => reply({error: error.message}),
  ).finally(() => { capturing = false; });
  return true;
});

async function capture(number, dashboardTab) {
  const tab = await chrome.tabs.create({url: 'https://www.fedex.com/fedextrack/?trknbr=' + number, active: true});
  const deadline = Date.now() + 25000;
  let expanded = false;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 600));
    if (!await chrome.tabs.get(tab.id).catch(() => null)) throw new Error('The FedEx tab was closed.');
    const executions = await chrome.scripting.executeScript({
      target: {tabId: tab.id}, func: readTravelHistory, args: [number, !expanded],
    }).catch(() => []);
    const result = executions[0]?.result;
    if (result?.clicked) expanded = true;
    if (result?.text) {
      if (dashboardTab !== undefined) await chrome.tabs.update(dashboardTab, {active: true}).catch(() => {});
      return result.text;
    }
  }
  throw new Error('Travel history was unavailable. The FedEx tab was left open so you can inspect it.');
}

// Runs in the visible FedEx tab. Only the dated travel history is returned.
function readTravelHistory(number, canExpand) {
  if (location.origin !== 'https://www.fedex.com' || !/^\/fedextrack\/?$/.test(location.pathname)) return;
  const query = new URLSearchParams(location.search);
  if ((query.get('trknbr') ?? query.get('tracknumbers')) !== number) return;
  const headingText = /^(?:(?:view|show|hide|expand|collapse)\s+)?(?:shipment\s+)?travel history$/i;
  const dateLine = /^(?:\w+,?\s+)?\d{1,2}\/\d{1,2}\/\d{2,4}$/m;
  const timeLine = /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)\b/im;
  const label = node => (node.getAttribute('aria-label') || node.innerText || '').trim().replace(/\s+/g, ' ');
  const panel = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],button,[role="button"],summary,a')]
    .filter(node => node.getClientRects().length && headingText.test(label(node)));
  for (const heading of panel) {
    let container = document.getElementById(heading.getAttribute('aria-controls')) || heading.parentElement;
    for (let level = 0; container && level < 6 && container !== document.body; level++, container = container.parentElement) {
      const text = container.innerText?.trim();
      if (!text || text.length > 50000) continue;
      const lines = text.split('\n');
      const title = lines.findIndex(line => headingText.test(line.trim()));
      const history = lines.slice(title + 1).join('\n').trim();
      if (dateLine.test(history) && timeLine.test(history) && !/^(shipment facts|shipment overview|footer|quick links)$/im.test(history)) {
        return {text: history};
      }
    }
  }
  if (canExpand) {
    const toggle = panel.find(node => node.matches('button,[role="button"],summary,a') &&
      node.getAttribute('aria-expanded') !== 'true' && !/^hide|^collapse/i.test(label(node)));
    if (toggle) {
      toggle.click();
      return {clicked: true};
    }
  }
}
