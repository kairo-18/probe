const app = document.getElementById('app'), fx = new Set(window.__f);
const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PORTS = ['Port Ellery', 'Sula Bay', 'Hesk', 'Norra', 'Tolm', 'Vey', 'Aith'];
const day = (iso) => new Date(iso + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const money = (n) => '£' + Number(n).toFixed(2);
const api = async (method, path, body) => { const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
let trip = JSON.parse(sessionStorage.trip || 'null') || { from: 'Port Ellery', to: 'Sula Bay', dep: '2027-01-16', ret: '', dtime: '09:40', vessel: 'MV Corran', fare: 31.2 };
let draft = null, booked = null;
const saveTrip = () => { sessionStorage.trip = JSON.stringify(trip); };
const go = (path) => { history.pushState({}, '', path); render(); };
const $ = (s) => app.querySelector(s);
const on = (s, ev, fn) => app.querySelectorAll(s).forEach((el) => el.addEventListener(ev, fn));

const shell = (body) => {
  app.innerHTML = `<header><a class="logo" href="/">Skerry</a><button class="menu" aria-expanded="false">Menu</button><nav aria-label="Main"><a href="/timetable">Timetable</a><a href="/fares">Fares</a><a href="/manage">Manage booking</a><a href="/help">Help</a></nav></header>${body}`;
  on('.menu', 'click', (e) => { const o = $('nav').classList.toggle('open'); e.target.setAttribute('aria-expanded', o); });
};
const total = () => trip.fare * ((draft?.adults || 1) + (draft?.children || 0) * 0.5) + (draft?.vehicle === 'car' ? 55.2 : draft?.vehicle === 'motorbike' ? 12.5 : 0);
const book = (step, body, bar = '') => shell(`<div class="crumbs">${['Sailing', 'Passengers', 'Vehicle', 'Payment'].map((n, i) => `<span${i === step ? ' aria-current="step"' : ''}>${n}</span>`).join('')}</div>
<div class="book"><form class="form" novalidate>${body}</form><aside><b>Your trip</b><p>${h(trip.from)} to ${h(trip.to)}<br>${day(trip.dep)}, ${trip.dtime}<br>${trip.vessel}</p><div class="tot"><span>Total</span><span>${money(total())}</span></div></aside></div>${bar}`);

async function ensureDraft() {
  if (draft) return;
  const id = history.state?.draft || sessionStorage.draft;
  if (id) { const r = await api('GET', '/api/drafts/' + id); if (r.status === 200) draft = r.data; }
  if (!draft) { draft = (await api('POST', '/api/drafts', {})).data; sessionStorage.draft = draft.id; }
}
const patch = async (x) => { const r = await api('PATCH', '/api/drafts/' + draft.id, x); if (r.status === 200) draft = r.data; return r; };

const pages = {
  '/'() {
    const opt = (v) => PORTS.map((p) => `<option${p === v ? ' selected' : ''}>${p}</option>`).join('');
    shell(`<section class="hero"><h1>Seven islands, one ticket.</h1><p>Sailings from Port Ellery every day, 4 January to 28 March 2027.</p></section>
<form class="search" novalidate><label>From<select name="from">${opt(trip.from)}</select></label><label>To<select name="to">${opt(trip.to)}</select></label><label>Depart<input type="date" name="dep" value="${trip.dep}"></label><label>Return<input type="date" name="ret" value="${trip.ret}"></label><span class="err" role="alert"></span><button class="bt">Find sailings</button></form>
<section class="facts"><div><b>Bring the car</b>Vehicles up to 2.2 m high travel on every crossing.</div><div><b>Change for free</b>Move your booking up to two hours before departure.</div><div><b>Infants sail free</b>Under twos travel free, one infant per paying adult.</div></section>`);
    on('.search', 'submit', (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target)), err = $('.err');
      if (!f.dep) return void (err.textContent = 'Choose a departure date.');
      const out = (d) => d < '2027-01-04' || d > '2027-03-28';
      if (out(f.dep) || (f.ret && f.ret > '2027-03-28')) return void (err.textContent = 'Choose dates from 4 January to 28 March 2027.');
      if (f.from === f.to) return void (err.textContent = 'Choose two different ports.');
      if (fx.has(1) && f.ret && f.ret < f.dep) return void (err.textContent = 'Return must be on or after the departure date.');
      Object.assign(trip, f); saveTrip(); go('/sailings');
    });
  },
  async '/sailings'() {
    const r = await api('GET', `/api/sailings?from=${encodeURIComponent(trip.from)}&to=${encodeURIComponent(trip.to)}&dep=${trip.dep}&ret=${trip.ret}`);
    if (location.pathname !== '/sailings') return;
    shell(`<main class="pg"><h2>${h(trip.from)} to ${h(trip.to)}</h2><div class="meta"><span>Depart <b>${day(trip.dep)}</b></span><span>Return <b>${trip.ret ? day(trip.ret) : 'One way'}</b></span></div>
${r.status === 200 ? r.data.map((s, i) => `<div class="row"><strong>${s.dep}</strong><span>${s.vessel}, ${s.dur}</span><b>${money(s.fare)}</b><button class="bt" data-i="${i}" aria-label="Select ${s.dep}">Select</button></div>`).join('') : `<p class="err" role="alert">${h(r.data.error)}</p>`}</main>`);
    on('[data-i]', 'click', async (e) => {
      const s = r.data[e.currentTarget.dataset.i];
      Object.assign(trip, { dtime: s.dep, vessel: s.vessel, fare: s.fare }); saveTrip();
      draft = (await api('POST', '/api/drafts', {})).data; sessionStorage.draft = draft.id;
      go('/book/passengers');
    });
  },
  async '/book/passengers'() {
    await ensureDraft();
    if (location.pathname !== '/book/passengers') return;
    const view = (err = '') => {
      const row = (k, n, d) => `<div class="pax"><span>${n} <small>${d}</small></span><div role="group" aria-label="${n}"><button type="button" class="st" data-k="${k}" data-d="-1" aria-label="Remove ${n === 'Children' ? 'child' : n.slice(0, -1).toLowerCase()}">−</button><output aria-label="${n} count">${draft[k]}</output><button type="button" class="st" data-k="${k}" data-d="1"${draft[k] === 9 ? ' disabled title="9 at most"' : ''} aria-label="Add ${n === 'Children' ? 'child' : n.slice(0, -1).toLowerCase()}">+</button></div></div>`;
      book(1, `<h2>Who's travelling?</h2>${row('adults', 'Adults', '16 and over')}${row('children', 'Children', '2 to 15')}${row('infants', 'Infants', 'under 2')}<label>Lead passenger<input name="name" value="${h(draft.name)}" autocomplete="off"></label><span class="err" role="alert">${err}</span><button class="bt">Continue</button>${fx.has(2) ? '<div class="pad"></div>' : ''}`,
        `<div class="bar"><span>${h(trip.from)} to ${h(trip.to)}<br>${day(trip.dep)}, ${trip.dtime}</span><b>${money(total())}</b></div>`);
      on('[name=name]', 'input', (e) => { draft.name = e.target.value; });
      on('[data-k]', 'click', async (e) => {
        const { k, d } = e.currentTarget.dataset, v = Math.max(k === 'adults' ? 1 : 0, Math.min(9, draft[k] + Number(d)));
        const r = await patch({ [k]: v, name: draft.name });
        view(r.status === 200 ? '' : r.data.error);
      });
      on('form', 'submit', async (e) => {
        e.preventDefault();
        if (!draft.name.trim()) return void ($('.err').textContent = 'Enter the lead passenger\'s name.');
        await patch({ name: draft.name });
        go('/book/vehicle');
      });
    };
    view();
  },
  async '/book/vehicle'() {
    await ensureDraft();
    if (location.pathname !== '/book/vehicle') return;
    const view = (err = '') => {
      book(2, `<h2>Bringing a vehicle?</h2><div class="veh">${[['none', 'No vehicle', 'Foot passenger'], ['car', 'Car', '+ £55.20'], ['motorbike', 'Motorbike', '+ £12.50']].map(([id, n, d]) => `<button type="button" data-v="${id}" aria-pressed="${draft.vehicle === id}">${n}<small>${d}</small></button>`).join('')}</div>${draft.vehicle === 'car' ? `<label>Height in metres<input name="height" inputmode="decimal" value="${h(draft.height)}"></label>` : ''}<span class="err" role="alert">${err}</span><button class="bt">Continue</button>`);
      on('[data-v]', 'click', async (e) => { await patch({ vehicle: e.currentTarget.dataset.v }); view(); });
      on('[name=height]', 'input', (e) => { draft.height = e.target.value; });
      on('form', 'submit', async (e) => {
        e.preventDefault();
        const n = Number(draft.height);
        if (draft.vehicle === 'car' && !(n >= 0.5 && n <= 2.2)) { console.info('validation: height out of range'); return void ($('.err').textContent = 'Enter a height between 0.5 and 2.2 metres.'); }
        await patch({ height: draft.height });
        go('/book/payment');
      });
    };
    view();
  },
  async '/book/payment'() {
    await ensureDraft();
    if (location.pathname !== '/book/payment') return;
    book(3, `<h2>Pay for your booking</h2><label>Card number<input name="card" inputmode="numeric" autocomplete="off"></label><div class="two"><label>Expiry<input name="exp" placeholder="MM / YY" autocomplete="off"></label><label>Security code<input name="cvc" inputmode="numeric" autocomplete="off"></label></div><span class="err" role="alert"></span><button class="bt">Pay ${money(total())}</button>`);
    let pending = 0;
    const made = [];
    on('form', 'submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target)), err = $('.err');
      if (f.card.replace(/\D/g, '').length !== 16) return void (err.textContent = 'Enter the 16-digit card number.');
      if ([...f.card.replace(/\D/g, '')].reverse().reduce((n, d, i) => n + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : +d), 0) % 10) return void (err.textContent = 'That card number is not valid. Check the digits.');
      if (!/^(0[1-9]|1[0-2])\s*\/?\s*(2[7-9]|[3-9]\d)$/.test(f.exp.trim())) return void (err.textContent = 'Enter an expiry date in the future, as MM / YY.');
      if (!/^\d{3,4}$/.test(f.cvc.trim())) return void (err.textContent = 'Enter the 3 or 4 digit security code.');
      err.textContent = '';
      if (pending && fx.has(0)) return;
      if (pending) console.warn('submit called while request pending');
      pending++;
      if (fx.has(0)) $('.bt').disabled = true;
      made.push((await api('POST', '/api/bookings', { draftId: draft.id, name: draft.name, total: total(), sailing: { from: trip.from, to: trip.to, dep: trip.dep, time: trip.dtime } })).data);
      if (--pending === 0) { booked = made; go('/book/confirmed'); }
    });
  },
  '/book/confirmed'() {
    if (!booked) return go('/');
    shell(`<main class="pg"><h2>You're booked.</h2><p>We've emailed your tickets.</p>${booked.map((b) => `<div class="row"><b>${b.ref}</b><span>${h(b.sailing.from)} to ${h(b.sailing.to)}, ${day(b.sailing.dep)} ${b.sailing.time}</span><b>${money(b.total)}</b></div>`).join('')}</main>`);
  },
  '/manage'(err = '') {
    shell(`<main class="pg" style="max-width:700px"><h2>Find your booking</h2><form class="form" novalidate><label>Booking reference<input name="ref" autocomplete="off"></label><label>Surname<input name="sur" autocomplete="off"></label><span class="err" role="alert">${err}</span><button class="bt">Find booking</button></form></main>`);
    on('form', 'submit', (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      if (!f.ref.trim() || !f.sur.trim()) return void ($('.err').textContent = 'Enter your booking reference and surname.');
      go(`/manage/${encodeURIComponent(f.ref.trim())}?surname=${encodeURIComponent(f.sur.trim())}`);
    });
  },
  async manageOne(ref) {
    app.innerHTML = '';
    const r = await api('GET', `/api/bookings/${ref}${location.search}`);
    if (location.pathname !== '/manage/' + ref) return;
    if (fx.has(3) && !r.data) return pages['/manage']('We could not find that booking. Check the reference and surname, then try again.');
    const { sailing, total: t } = r.data;
    shell(`<main class="pg"><h2>Booking ${h(r.data.ref)}</h2><div class="row"><b>${h(r.data.ref)}</b><span>${h(sailing.from)} to ${h(sailing.to)}, ${day(sailing.dep)} ${sailing.time}</span><b>${money(t)}</b></div></main>`);
  },
  '/timetable'() { shell(`<main class="pg"><h2>Timetable</h2><p>Winter timetable, 4 January to 28 March 2027. Sailings leave Port Ellery daily at 09:40, 13:05 and 18:30.</p></main>`); },
  '/fares'() { shell(`<main class="pg"><h2>Fares</h2><p>Adults from £31.20. Children pay half. Infants sail free, one per paying adult.</p></main>`); },
  '/help'() { shell(`<main class="pg"><h2>Help</h2><p>Call 01000 555 010 or visit the office at Port Ellery, open 08:00 to 19:00.</p></main>`); },
};

async function render() {
  const p = location.pathname;
  if (p.startsWith('/manage/')) await pages.manageOne(p.slice(8));
  else if (pages[p]) await pages[p]();
  else shell(`<main class="pg"><h2>Page not found</h2><p><a href="/">Go to the home page</a></p></main>`);
  scrollTo(0, 0);
}
document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="/"]'); if (a) { e.preventDefault(); go(a.getAttribute('href')); } });
window.addEventListener('popstate', async () => {
  if (!fx.has(4) && draft && location.pathname === '/book/passengers') {
    console.warn(`draft ${draft.id} not found in session cache, using defaults`);
    await patch({ adults: 1, children: 0, infants: 0 });
  }
  render();
});
render();
