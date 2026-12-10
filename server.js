import express from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import { live, track } from './fedex.js';

const app = express();
app.disable('x-powered-by');
const password = process.env.APP_PASSWORD;
const digest = value => createHash('sha256').update(value).digest();
const accepted = password && digest('tracker:' + password);

app.use((req, res, next) => {
  res.set({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});
  if (accepted) {
    const authorization = req.get('authorization') || '';
    const credentials = authorization.startsWith('Basic ') ? Buffer.from(authorization.slice(6), 'base64') : '';
    if (!timingSafeEqual(digest(credentials), accepted)) {
      return res.set('WWW-Authenticate', 'Basic realm="FedEx Tracker"').status(401).send('Sign in to FedEx Tracker.');
    }
  }
  next();
});
app.get('/api/config', (req, res) => res.json({live, sandbox: live && process.env.FEDEX_SANDBOX === 'true'}));
app.post('/api/track', express.json({limit: '8kb'}), async (req, res) => {
  if (!live) return res.status(503).json({error: 'Live FedEx lookup is unavailable. Try the sample spreadsheet.'});
  const numbers = req.body?.numbers;
  if (!Array.isArray(numbers) || !numbers.length || numbers.length > 30 ||
    !numbers.every(number => typeof number === 'string' && /^\d{12,22}$/.test(number))) {
    return res.status(400).json({error: 'Enter up to 30 valid FedEx tracking numbers per request.'});
  }
  try {
    res.json(await track([...new Set(numbers)]));
  } catch (error) {
    if (error.status === 429) return res.status(429).json({error: 'FedEx rate limit reached. Try again later.'});
    res.status(502).json({error: 'FedEx lookup failed. Check the API configuration or try again later.'});
  }
});
app.use('/api', (req, res) => res.status(404).json({error: 'Unknown endpoint.'}));
app.use(express.static('dist', {cacheControl: false}));
app.use((error, req, res, next) => {
  res.status(error.status === 413 ? 413 : 400).json({error: 'Invalid request body.'});
});
app.listen(Number(process.env.PORT || 3000), '0.0.0.0');
