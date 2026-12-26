// Skerry: the sample ferry booking app from the approved design, as a real app with seeded bugs.
// It is Probe's end-to-end fixture and evaluation target. See bugs.json for ground truth.
//   node server.mjs [--port 3000] [--fixed F1,F3 | --fixed all]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ALL = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'];
const dir = new URL('./', import.meta.url);
const TYPES = { '.js': 'text/javascript', '.css': 'text/css' };

export async function startSkerry({ port = 3000, fixed = [] } = {}) {
  const on = new Set(fixed === 'all' ? ALL : fixed);
  const drafts = new Map(), bookings = new Map(), settled = new Map();
  let nextDraft = 1, nextRef = 48213;
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = async (req) => { let s = ''; for await (const c of req) s += c; try { return JSON.parse(s || '{}'); } catch { return {}; } };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (p === '/api/sailings') {
      const { dep, ret } = Object.fromEntries(url.searchParams);
      if (on.has('F2') && ret && ret < dep) return json(res, 422, { error: 'Return must be on or after the departure date.' });
      return json(res, 200, [
        { id: '0940', dep: '09:40', vessel: 'MV Corran', dur: '2 h 15 min', fare: 31.2 },
        { id: '1305', dep: '13:05', vessel: 'MV Corran', dur: '2 h 15 min', fare: 38 },
        { id: '1830', dep: '18:30', vessel: 'MV Hesper', dur: '2 h 40 min', fare: 38 },
      ]);
    }
    if (p === '/api/drafts' && req.method === 'POST') {
      const d = { id: 'd_' + (nextDraft++).toString(16).padStart(4, '0'), adults: 1, children: 0, infants: 0, name: '', vehicle: 'none', height: '', ...(await readBody(req)) };
      drafts.set(d.id, d);
      return json(res, 201, d);
    }
    if (p.startsWith('/api/drafts/')) {
      const d = drafts.get(p.split('/')[3]);
      if (!d) return json(res, 404, { error: 'Draft not found' });
      if (req.method === 'PATCH') {
        const next = { ...d, ...(await readBody(req)) };
        if (on.has('F6') && next.infants > next.adults) return json(res, 422, { error: 'One infant per adult.' });
        Object.assign(d, next);
      }
      return json(res, 200, d);
    }
    if (p === '/api/bookings' && req.method === 'POST') {
      const body = await readBody(req);
      if (on.has('F1') && settled.has(body.draftId)) return json(res, 200, settled.get(body.draftId));
      const b = { ref: 'SKR-' + nextRef++, surname: String(body.name || '').trim().split(' ').pop(), total: body.total, sailing: body.sailing };
      bookings.set(b.ref, b);
      settled.set(body.draftId, b);
      await new Promise((r) => setTimeout(r, 700));
      return json(res, 201, b);
    }
    if (p.startsWith('/api/bookings/')) {
      const b = bookings.get(decodeURIComponent(p.split('/')[3]));
      if (!b || b.surname.toLowerCase() !== (url.searchParams.get('surname') || '').trim().toLowerCase()) return json(res, 404, null);
      return json(res, 200, b);
    }
    if (p === '/app.js' || p === '/style.css') {
      res.writeHead(200, { 'content-type': TYPES[p.slice(p.lastIndexOf('.'))], 'cache-control': 'no-store' });
      return res.end(await readFile(new URL('.' + p, dir)));
    }
    if (p.startsWith('/api/') || /\.\w+$/.test(p)) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end((await readFile(new URL('./index.html', dir), 'utf8')).replace('__FLAGS__', JSON.stringify([...on].map((id) => ALL.indexOf(id)))));
  });
  await new Promise((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r); });
  return { url: 'http://localhost:' + server.address().port, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf('--' + n); return i < 0 ? undefined : process.argv[i + 1]; };
  const fixed = arg('fixed');
  const s = await startSkerry({ port: Number(arg('port') || 3000), fixed: fixed === 'all' ? 'all' : (fixed || '').split(',').filter(Boolean) });
  console.log('Skerry on ' + s.url);
}
