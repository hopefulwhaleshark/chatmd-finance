require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const metrics = require('./lib/metrics');
const demo = require('./lib/demo');

const app = express();
app.use(express.json());
const PORT = process.env.PORT || 3000;
// DATA_DIR lets a host mount a persistent volume (e.g. Railway volume at /data).
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
// First boot on an empty volume: seed it with the files shipped in ./data
try {
  fs.mkdirSync(DATA, { recursive: true });
  const seed = path.join(__dirname, 'data');
  if (DATA !== seed) for (const f of fs.readdirSync(seed)) if (!fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(seed, f), path.join(DATA, f));
} catch (e) { console.error('data dir init:', e.message); }
const CACHE_MS = Number(process.env.CACHE_MINUTES || 5) * 60000;

// ---------- Auth: HTTP Basic, required whenever DASHBOARD_PASSWORD is set
app.use((req, res, next) => {
  const pw = process.env.DASHBOARD_PASSWORD;
  if (!pw) return next();
  const [, b64] = (req.headers.authorization || '').split(' ');
  const [user, pass] = Buffer.from(b64 || '', 'base64').toString().split(':');
  const ok = pass && pass.length === pw.length && crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(pw)) && user === (process.env.DASHBOARD_USER || 'cfo');
  if (ok) return next();
  res.set('WWW-Authenticate', 'Basic realm="ChatMD Finance"').status(401).send('Authentication required');
});

// ---------- Tiny JSON store for tasks / close checklist
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(path.join(DATA, f), JSON.stringify(v, null, 2)); };
const loadConfig = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'config/company.json'), 'utf8'));

// ---------- Integrations with graceful fallback to sample data
const integrations = {
  Mercury: { enabled: () => !!process.env.MERCURY_API_KEY, live: () => require('./lib/mercury').fetchAll(), demo: demo.mercury },
  Stripe: { enabled: () => !!process.env.STRIPE_API_KEY, live: () => require('./lib/stripe').fetchAll(), demo: demo.stripe },
  Gusto: {
    enabled: () => !!(process.env.GUSTO_ACCESS_TOKEN && process.env.GUSTO_COMPANY_UUID),
    live: () => require('./lib/gusto').fetchAll(),
    demo: demo.gusto,
    // Fallback: Gusto CSV exports dropped into data/
    file: () => {
      const csv = require('./lib/gusto-csv').load(DATA);
      return csv && { employees: [], contractors: [], payrolls: [], contractorPayments: csv.payments, asOf: csv.generatedOn, source: 'csv' };
    },
  },
};

let cache = { at: 0, data: null };
const errors = {};
async function getDashboard(force = false) {
  if (!force && cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  const sources = {};
  const raw = {};
  await Promise.all(Object.entries(integrations).map(async ([name, i]) => {
    if (!i.enabled()) {
      const f = i.file && i.file();
      if (f) { sources[name] = 'csv'; raw[name] = f; return; }
      sources[name] = 'sample'; raw[name] = i.demo(); return;
    }
    try { raw[name] = await i.live(); sources[name] = 'live'; delete errors[name]; }
    catch (e) { console.error(`[${name}]`, e.message); errors[name] = e.message; sources[name] = 'error'; raw[name] = i.demo(); }
  }));
  const data = metrics.build({ mercury: raw.Mercury, stripe: raw.Stripe, gusto: raw.Gusto, cfg: loadConfig(), sources, closeState: readJSON('close.json', {}), carta: readJSON('carta-captable.json', null) });
  data.errors = errors;
  data.tasks = readJSON('tasks.json', []);
  cache = { at: Date.now(), data };
  return data;
}

app.get('/api/dashboard', async (req, res) => {
  try {
    const d = await getDashboard(req.query.refresh === '1');
    res.json({ ...d, tasks: readJSON('tasks.json', []) });
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
});

// Tasks CRUD
app.get('/api/tasks', (req, res) => res.json(readJSON('tasks.json', [])));
app.post('/api/tasks', (req, res) => {
  const tasks = readJSON('tasks.json', []);
  const t = { id: crypto.randomUUID(), title: String(req.body.title || '').slice(0, 300), function: req.body.function || 'General', owner: req.body.owner || '', due: req.body.due || '', status: 'open', created: new Date().toISOString() };
  if (!t.title) return res.status(400).json({ error: 'title required' });
  tasks.push(t); writeJSON('tasks.json', tasks); res.json(t);
});
app.patch('/api/tasks/:id', (req, res) => {
  const tasks = readJSON('tasks.json', []);
  const t = tasks.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).end();
  for (const k of ['title', 'function', 'owner', 'due', 'status']) if (k in req.body) t[k] = req.body[k];
  writeJSON('tasks.json', tasks); res.json(t);
});
app.delete('/api/tasks/:id', (req, res) => {
  writeJSON('tasks.json', readJSON('tasks.json', []).filter((x) => x.id !== req.params.id)); res.json({ ok: true });
});

// Month-end close checklist toggle
app.post('/api/close/:month/:idx', (req, res) => {
  const s = readJSON('close.json', {});
  const idx = Number(req.params.idx);
  const set = new Set(s[req.params.month] || []);
  set.has(idx) ? set.delete(idx) : set.add(idx);
  s[req.params.month] = [...set];
  writeJSON('close.json', s);
  cache.at = 0; // recompute
  res.json({ month: req.params.month, done: s[req.params.month] });
});

// Upload a Gusto contractor-payments CSV export (replaces the previous upload)
app.post('/api/upload/gusto', express.text({ type: '*/*', limit: '5mb' }), (req, res) => {
  const body = String(req.body || '');
  if (!/Last Name/.test(body) || !/USD amount|Total Amount/.test(body)) return res.status(400).json({ error: 'That does not look like a Gusto "Contractor payments" CSV export.' });
  fs.writeFileSync(path.join(DATA, 'gusto-contractor-payments-upload.csv'), body);
  // Older exports would double-count, so keep only the newest upload
  for (const f of fs.readdirSync(DATA)) if (/^gusto-contractor-payments.*\.csv$/i.test(f) && f !== 'gusto-contractor-payments-upload.csv') fs.renameSync(path.join(DATA, f), path.join(DATA, f + '.old'));
  cache.at = 0;
  res.json({ ok: true });
});

// Upload a Carta cap table export (.xlsx or .csv); parsed once and stored as JSON
app.post('/api/upload/carta', express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
  try {
    const parsed = await require('./lib/carta').parse(req.body, String(req.query.name || 'carta-export'));
    writeJSON('carta-captable.json', parsed);
    cache.at = 0;
    res.json({ ok: true, stakeholders: parsed.stakeholders.length, fullyDilutedShares: parsed.fullyDilutedShares, sheet: parsed.sheet });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.use(express.static(path.join(__dirname, 'public')));
app.listen(PORT, () => console.log(`ChatMD Finance running on http://localhost:${PORT}`));
