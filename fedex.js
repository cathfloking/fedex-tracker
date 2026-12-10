const base = process.env.FEDEX_SANDBOX === 'true'
  ? 'https://apis-sandbox.fedex.com'
  : 'https://apis.fedex.com';
const clientId = process.env.FEDEX_CLIENT_ID;
const clientSecret = process.env.FEDEX_CLIENT_SECRET;
export const live = Boolean(clientId && clientSecret && process.env.APP_PASSWORD);
let token;
let tokenRequest;

async function request(path, options) {
  const response = await fetch(base + path, {
    ...options,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const error = new Error('FedEx request failed');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function accessToken() {
  if (token?.expires > Date.now()) return token.value;
  tokenRequest ??= request('/oauth/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret}),
  }).then(data => {
    if (!data.access_token) throw new Error('FedEx token missing');
    token = {value: data.access_token, expires: Date.now() + Math.max(0, data.expires_in - 60) * 1000};
    return token.value;
  }).finally(() => { tokenRequest = undefined; });
  return tokenRequest;
}

const validTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value));

export function normalize(result) {
  if (result.error) return {status: 'Unavailable', group: 'Review', note: result.error.message || 'FedEx could not find this shipment.'};
  const events = (result.scanEvents ?? []).map(event => ({
    time: event.date,
    code: event.eventType,
    description: event.eventDescription || event.derivedStatus || event.eventType,
    location: [event.scanLocation?.city, event.scanLocation?.stateOrProvinceCode, event.scanLocation?.countryCode].filter(Boolean).join(', '),
    detail: event.exceptionDescription,
  })).sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
  const milestone = type => result.dateAndTimes?.find(item => item.type === type && validTime(item.dateTime))?.dateTime;
  const pickup = events.filter(event => event.code === 'PU' && validTime(event.time)).at(-1);
  const dropoff = events.filter(event => event.code === 'DO' && validTime(event.time)).at(-1);
  const acceptance = [pickup, dropoff].filter(Boolean).sort((a, b) => Date.parse(a.time) - Date.parse(b.time))[0];
  const delivery = events.find(event => event.code === 'DL' && validTime(event.time));
  const statusCode = result.latestStatusDetail?.derivedCode || result.latestStatusDetail?.code;
  const delivered = milestone('ACTUAL_DELIVERY') || delivery?.time;
  const received = acceptance?.time || milestone('ACTUAL_PICKUP');
  return {
    status: result.latestStatusDetail?.description || result.latestStatusDetail?.statusByLocale || 'Unknown',
    group: statusCode === 'DL' || (!statusCode && delivered) ? 'Delivered'
      : ['IT', 'OD', 'AR', 'DP', 'PU', 'DO', 'AF', 'FD', 'SF'].includes(statusCode) ? 'In transit' : 'Review',
    received, receivedSource: acceptance?.description || (received && 'Actual pickup'),
    shipped: milestone('ACTUAL_SHIP'),
    delivered, deliveredSource: delivered && (milestone('ACTUAL_DELIVERY') ? 'Actual delivery' : delivery.description),
    events,
    service: result.serviceDetail?.description,
  };
}

export async function track(numbers) {
  async function lookup() {
    const access = await accessToken();
    try {
      return await request('/track/v1/trackingnumbers', {
        method: 'POST',
        headers: {Authorization: 'Bearer ' + access, 'Content-Type': 'application/json', 'x-locale': 'en_US'},
        body: JSON.stringify({
          includeDetailedScans: true,
          trackingInfo: numbers.map(trackingNumber => ({trackingNumberInfo: {trackingNumber}})),
        }),
      });
    } catch (error) {
      if (error.status === 401 && token?.value === access) token = undefined;
      throw error;
    }
  }

  const data = await lookup().catch(error => {
    if (error.status === 401) return lookup();
    throw error;
  });
  if (!Array.isArray(data.output?.completeTrackResults)) throw new Error('FedEx tracking results missing');
  return Object.fromEntries(numbers.map(number => {
    const results = data.output.completeTrackResults.filter(item => item.trackingNumber === number)
      .flatMap(item => item.trackResults ?? []);
    const matches = results.filter(result => !result.error);
    if (matches.length > 1) return [number, {
      status: 'Multiple matches', group: 'Review', note: 'FedEx returned more than one shipment for this number. Verify the shipment on FedEx.',
    }];
    const result = matches[0] || results[0];
    return [number, result ? normalize(result) : {
      status: 'Unavailable', group: 'Review', note: 'FedEx returned no details for this tracking number.',
    }];
  }));
}
