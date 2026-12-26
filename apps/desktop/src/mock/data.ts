// Scripted data of the approved prototype (Main.dc.html), unchanged. Fixtures for the mock only.
import type { Severity, Verification } from '@probe/contract';

export type ScriptId = 'explore' | 'edge' | 'responsive';
export type PageId = 'home' | 'sailings' | 'passengers' | 'vehicle' | 'payment' | 'confirm' | 'manage' | 'blank';
/** State of the sample app's page. */
export type PageState = Partial<{
  from: string;
  to: string;
  dep: string;
  ret: string;
  adults: number;
  kids: number;
  infants: number;
  name: string;
  car: boolean;
  height: string;
  herr: boolean;
  card: string;
  two: boolean;
  ref: string;
  sur: string;
}>;
export interface Extra {
  net?: [string, string, number, string, number];
  con?: ['info' | 'warn' | 'error', string, string];
  f?: string;
}
export type Step = [number, string, string, string, PageId, PageState, string, Extra?];
export interface MockFinding {
  title: string;
  sev: Severity;
  ver: Verification;
  runs: string;
  s: ScriptId;
  path: string;
  page: PageId;
  v: PageState;
  dt: string;
  note: string;
  w?: number;
  h?: number;
  exp: string;
  act: string;
  steps: string[];
  ev: string[];
  where: string;
}

export interface MockNode {
  id: string;
  n: string;
  p: string;
  x: number;
  y: number;
  desc?: string;
  bugs?: string[];
  state?: boolean;
  f?: string;
  test?: (e: { v: PageState; page: PageId }) => boolean;
}

export const HOST = 'http://localhost:3000';
export const PATHS: Record<PageId, string> = {
  home: '/',
  sailings: '/sailings?from=ELL&to=SUL',
  passengers: '/book/passengers',
  vehicle: '/book/vehicle',
  payment: '/book/payment',
  confirm: '/book/confirmed',
  manage: '/manage',
  blank: '/manage/ZZ-00000',
};
// Each step: seconds, verb, target, detail, page, page state change, element, extras
export const SCRIPTS: Record<ScriptId, Step[]> = {
  explore: [
    [
      2,
      'open',
      '/',
      '',
      'home',
      {},
      '',
      { net: ['GET', '/', 200, 'document', 84], con: ['info', 'hydrated in 212 ms', 'app.tsx:18'] },
    ],
    [6, 'observe', 'The offer is clear straight away. I would start by picking a route.', '', 'home', {}, 'from'],
    [10, 'select', 'To', 'Sula Bay', 'home', {}, 'to'],
    [
      15,
      'click',
      'Find sailings',
      '',
      'sailings',
      {},
      'sel0',
      { net: ['GET', '/api/sailings?from=ELL&to=SUL', 200, 'fetch', 142] },
    ],
    [
      21,
      'observe',
      'Three sailings. The 09:40 is cheapest, so a first-time visitor would take it.',
      '',
      'sailings',
      {},
      'sel0',
    ],
    [26, 'click', 'Select 09:40', '', 'passengers', {}, 'name', { net: ['POST', '/api/drafts', 201, 'fetch', 96] }],
    [31, 'type', 'Lead passenger', 'Ada Lindqvist', 'passengers', { name: 'Ada Lindqvist' }, 'name'],
    [
      36,
      'click',
      'Add adult',
      '1 to 2',
      'passengers',
      { adults: 2 },
      'adultsPlus',
      { net: ['PATCH', '/api/drafts/d_7f21', 200, 'fetch', 71] },
    ],
    [42, 'press', 'Browser Back', '', 'sailings', {}, 'sel0'],
    [
      46,
      'press',
      'Browser Forward',
      '',
      'passengers',
      { adults: 1 },
      'adults',
      { con: ['warn', 'draft d_7f21 not found in session cache, using defaults', 'useDraft.ts:44'], f: 'F5' },
    ],
    [
      53,
      'click',
      'Add adult',
      '1 to 2',
      'passengers',
      { adults: 2 },
      'adultsPlus',
      { net: ['PATCH', '/api/drafts/d_7f21', 200, 'fetch', 68] },
    ],
    [58, 'click', 'Continue', '', 'vehicle', {}, 'cont'],
    [
      63,
      'click',
      'Car',
      '',
      'vehicle',
      { car: true, height: '1.6' },
      'car',
      { net: ['GET', '/api/fares/vehicle?type=car', 200, 'fetch', 118] },
    ],
    [68, 'click', 'Continue', '', 'payment', {}, 'card', { net: ['GET', '/api/payment/intent', 200, 'fetch', 231] }],
    [74, 'type', 'Card number', '4242 4242 4242 4242', 'payment', { card: '4242 4242 4242 4242' }, 'card'],
    [
      80,
      'observe',
      'Pay stays enabled after it is pressed. I will double-click, the way an impatient visitor would.',
      '',
      'payment',
      {},
      'pay',
    ],
    [
      84,
      'double-click',
      'Pay £86.40',
      '',
      'payment',
      {},
      'pay',
      { net: ['POST', '/api/bookings', 201, 'fetch', 912], con: ['info', 'submit booking', 'PayForm.tsx:61'] },
    ],
    [
      91,
      'wait for',
      "You're booked",
      '1.1 s',
      'confirm',
      { two: true },
      'refs',
      {
        net: ['POST', '/api/bookings', 201, 'fetch', 934],
        con: ['warn', 'submit called while request pending', 'PayForm.tsx:61'],
        f: 'F1',
      },
    ],
    [
      99,
      'observe',
      'Two references and two charges for one trip. I will check whether both can be found later.',
      '',
      'confirm',
      {},
      'refs',
    ],
    [105, 'click', 'Manage booking', '', 'manage', {}, 'ref'],
    [110, 'type', 'Booking reference', 'SKR-48214', 'manage', { ref: 'SKR-48214', sur: 'Lindqvist' }, 'ref'],
    [
      116,
      'click',
      'Find booking',
      '',
      'confirm',
      {},
      'refs',
      { net: ['GET', '/api/bookings/SKR-48214', 200, 'fetch', 104] },
    ],
  ],
  edge: [
    [
      2,
      'open',
      '/',
      '',
      'home',
      {},
      '',
      { net: ['GET', '/', 200, 'document', 79], con: ['info', 'hydrated in 198 ms', 'app.tsx:18'] },
    ],
    [7, 'type', 'Depart', '16 Jan 2027', 'home', {}, 'depart'],
    [12, 'type', 'Return', '12 Jan 2027', 'home', { ret: 'Tue 12 Jan 2027' }, 'return'],
    [
      17,
      'click',
      'Find sailings',
      '',
      'sailings',
      {},
      'retline',
      { net: ['GET', '/api/sailings?dep=2027-01-16&ret=2027-01-12', 200, 'fetch', 156], f: 'F2' },
    ],
    [
      24,
      'observe',
      'Results load with no warning, and a return leg four days before departure can be bought.',
      '',
      'sailings',
      {},
      'retline',
    ],
    [
      29,
      'open',
      '/book/passengers',
      '',
      'passengers',
      {},
      'infants',
      { net: ['GET', '/book/passengers', 200, 'document', 66] },
    ],
    [34, 'click', 'Add infant', '0 to 1', 'passengers', { infants: 1 }, 'infantsPlus'],
    [37, 'click', 'Add infant', '1 to 2', 'passengers', { infants: 2 }, 'infantsPlus'],
    [40, 'click', 'Add infant', '2 to 3', 'passengers', { infants: 3 }, 'infantsPlus'],
    [
      45,
      'click',
      'Continue',
      '',
      'vehicle',
      {},
      'cont',
      { net: ['PATCH', '/api/drafts/d_7f3c', 200, 'fetch', 74], f: 'F6' },
    ],
    [52, 'type', 'Height in metres', '-2.4', 'vehicle', { car: true, height: '-2.4' }, 'height'],
    [
      57,
      'click',
      'Continue',
      '',
      'vehicle',
      { herr: true },
      'height',
      { con: ['info', 'validation: height out of range', 'VehicleForm.tsx:38'] },
    ],
    [
      62,
      'observe',
      'Negative height is rejected with a useful message. This check passes.',
      '',
      'vehicle',
      {},
      'height',
    ],
    [
      67,
      'open',
      '/manage',
      '',
      'manage',
      { ref: '', sur: '' },
      'ref',
      { net: ['GET', '/manage', 200, 'document', 61] },
    ],
    [73, 'type', 'Booking reference', 'ZZ-00000', 'manage', { ref: 'ZZ-00000' }, 'ref'],
    [78, 'type', 'Surname', "O'Néill-Þórsdóttir", 'manage', { sur: "O'Néill-Þórsdóttir" }, 'surname'],
    [
      84,
      'click',
      'Find booking',
      '',
      'blank',
      {},
      'blank',
      {
        net: ['GET', '/api/bookings/ZZ-00000', 404, 'fetch', 58],
        con: ['error', "Uncaught TypeError: Cannot read properties of null (reading 'sailing')", 'BookingCard.tsx:22'],
        f: 'F4',
      },
    ],
    [92, 'observe', 'The page is blank and there is no way back except the browser button.', '', 'blank', {}, 'blank'],
    [
      97,
      'press',
      'Reload',
      '',
      'blank',
      {},
      'blank',
      {
        net: ['GET', '/api/bookings/ZZ-00000', 404, 'fetch', 55],
        con: ['error', "Uncaught TypeError: Cannot read properties of null (reading 'sailing')", 'BookingCard.tsx:22'],
      },
    ],
  ],
  responsive: [
    [
      2,
      'open',
      '/',
      '',
      'home',
      {},
      '',
      { net: ['GET', '/', 200, 'document', 91], con: ['info', 'hydrated in 340 ms', 'app.tsx:18'] },
    ],
    [8, 'observe', 'No sideways scroll at 390 px, and every field has room for its value.', '', 'home', {}, 'depart'],
    [
      14,
      'tap',
      'Find sailings',
      '',
      'sailings',
      {},
      'sel0',
      { net: ['GET', '/api/sailings?from=ELL&to=SUL', 200, 'fetch', 188] },
    ],
    [21, 'tap', 'Select 09:40', '', 'passengers', {}, 'name', { net: ['POST', '/api/drafts', 201, 'fetch', 102] }],
    [27, 'type', 'Lead passenger', 'Tom Achterberg', 'passengers', { name: 'Tom Achterberg' }, 'name'],
    [
      34,
      'tap',
      'Continue',
      'blocked by fare bar',
      'passengers',
      {},
      'bar',
      { con: ['warn', 'tap target covered: button "Continue" is under div.fare-bar', 'probe'], f: 'F3' },
    ],
    [
      42,
      'observe',
      'The button is on screen but the fare bar sits on top. Scrolling to the end does not free it.',
      '',
      'passengers',
      {},
      'bar',
    ],
    [48, 'press', 'Tab, then Enter', 'keyboard route', 'vehicle', {}, 'noveh'],
    [
      54,
      'tap',
      'Car',
      '',
      'vehicle',
      { car: true, height: '1.6' },
      'car',
      { net: ['GET', '/api/fares/vehicle?type=car', 200, 'fetch', 126] },
    ],
    [60, 'scroll to', 'Continue', '', 'vehicle', {}, 'cont'],
    [66, 'tap', 'Continue', '', 'payment', {}, 'card', { net: ['GET', '/api/payment/intent', 200, 'fetch', 244] }],
    [
      72,
      'observe',
      'Card fields use the numeric keyboard. Labels stay visible while typing.',
      '',
      'payment',
      {},
      'card',
    ],
    [79, 'type', 'Card number', '4242 4242 4242 4242', 'payment', { card: '4242 4242 4242 4242' }, 'card'],
    [86, 'tap', 'Menu', '', 'manage', {}, 'ref'],
    [93, 'observe', 'The booking form fits, and the button stays above the fold.', '', 'manage', {}, 'findb'],
  ],
};
export const FINDINGS: Record<string, MockFinding> = {
  F1: {
    title: 'Double-clicking Pay creates two bookings',
    sev: 'Critical',
    ver: 'Verified',
    runs: '3 of 3 replays',
    s: 'explore',
    path: '/book/payment',
    page: 'confirm',
    v: { two: true },
    dt: 'refs',
    note: 'Two bookings, two charges',
    exp: 'One press or many, paying creates a single booking and a single charge.',
    act: 'Each press sends its own POST /api/bookings. Both return 201, and the card is charged £172.80 for one trip.',
    steps: [
      'Open /book/payment with a complete draft booking',
      'Enter card number 4242 4242 4242 4242',
      'Double-click Pay £86.40',
      'Read the confirmation page',
    ],
    ev: [
      'POST /api/bookings  201  912 ms  SKR-48213',
      'POST /api/bookings  201  934 ms  SKR-48214',
      'PayForm.tsx:61  submit called while request pending',
    ],
    where: 'src/checkout/PayForm.tsx:61',
  },
  F2: {
    title: 'Return date can be earlier than departure',
    sev: 'High',
    ver: 'Verified',
    runs: '3 of 3 replays',
    s: 'edge',
    path: '/sailings',
    page: 'sailings',
    v: { ret: 'Tue 12 Jan 2027' },
    dt: 'retline',
    note: 'Returns 4 days before departing',
    exp: 'The search is refused with a message beside the Return field.',
    act: 'The search runs and shows bookable sailings for a return four days before departure.',
    steps: ['Open the home page', 'Set Depart to 16 Jan 2027', 'Set Return to 12 Jan 2027', 'Click Find sailings'],
    ev: ['GET /api/sailings?dep=2027-01-16&ret=2027-01-12  200  156 ms'],
    where: 'src/search/SearchForm.tsx:87',
  },
  F3: {
    title: 'Continue is hidden behind the fare bar on phones',
    sev: 'High',
    ver: 'Verified',
    runs: '3 of 3 replays',
    s: 'responsive',
    path: '/book/passengers',
    page: 'passengers',
    v: { name: 'Tom Achterberg' },
    dt: 'bar',
    note: 'Covers Continue',
    w: 390,
    h: 844,
    exp: 'Continue can be tapped once the form is scrolled to the end.',
    act: 'The fixed fare bar covers the button at widths up to 430 px, so touch users cannot leave this step.',
    steps: [
      'Set the viewport to 390 × 844',
      'Select the 09:40 sailing',
      'Enter a lead passenger name',
      'Scroll to the end and tap Continue',
    ],
    ev: ['elementFromPoint(195, 742)  div.fare-bar', 'button "Continue" is under div.fare-bar'],
    where: 'src/checkout/FareBar.css:12',
  },
  F4: {
    title: 'Unknown booking reference shows a blank page',
    sev: 'Medium',
    ver: 'Verifying',
    runs: '1 of 3 replays',
    s: 'edge',
    path: '/manage/ZZ-00000',
    page: 'blank',
    v: {},
    dt: 'blank',
    note: 'Nothing rendered',
    exp: 'A message says the booking was not found and lets the visitor try again.',
    act: 'The API returns 404, the page throws a TypeError, and nothing is rendered.',
    steps: ['Open /manage', 'Enter booking reference ZZ-00000 and any surname', 'Click Find booking'],
    ev: ['GET /api/bookings/ZZ-00000  404  58 ms', "TypeError: Cannot read properties of null (reading 'sailing')"],
    where: 'src/manage/BookingCard.tsx:22',
  },
  F5: {
    title: 'Passenger count resets after browser Back',
    sev: 'Low',
    ver: 'Not verified',
    runs: 'seen once',
    s: 'explore',
    path: '/book/passengers',
    page: 'passengers',
    v: { name: 'Ada Lindqvist' },
    dt: 'adults',
    note: 'Was 2 before Back',
    exp: 'The passenger step remembers 2 adults after Back and Forward.',
    act: 'The count returns to 1. The passenger name is kept, so the change is easy to miss.',
    steps: [
      'Select the 09:40 sailing',
      'Add a second adult',
      'Press browser Back, then Forward',
      'Read the adult count',
    ],
    ev: ['draft d_7f21 not found in session cache, using defaults'],
    where: 'src/checkout/useDraft.ts:44',
  },
  F6: {
    title: 'Infants can outnumber the adults carrying them',
    sev: 'Medium',
    ver: 'Verified',
    runs: '3 of 3 replays',
    s: 'edge',
    path: '/book/passengers',
    page: 'passengers',
    v: { infants: 3 },
    dt: 'infants',
    note: '3 infants, 1 adult',
    exp: 'Skerry allows one infant per adult, so the third press is refused.',
    act: 'Three infants are accepted with one adult, and the booking moves on to the vehicle step.',
    steps: ['Open /book/passengers', 'Leave adults at 1', 'Press Add infant three times', 'Click Continue'],
    ev: ['PATCH /api/drafts/d_7f3c  200  74 ms  {"adults":1,"infants":3}'],
    where: 'src/checkout/PassengerForm.tsx:52',
  },
};
// Map: pages have square corners and a route, states are rounded
export const NODES: MockNode[] = [
  { id: 'home', n: 'Home', p: '/', x: 0, y: 330, desc: 'Search form for route, dates and passengers.' },
  { id: 'time', n: 'Timetable', p: '/timetable', x: 180, y: 50 },
  { id: 'fares', n: 'Fares', p: '/fares', x: 180, y: 120 },
  {
    id: 'sailings',
    n: 'Sailings',
    p: '/sailings',
    x: 180,
    y: 330,
    desc: 'Results for a route and date. Three sailings on the tested day.',
    bugs: ['F2'],
  },
  {
    id: 'ret',
    n: 'Return too early',
    p: '/sailings',
    state: true,
    f: 'F2',
    x: 180,
    y: 220,
    desc: 'Search accepted a return four days before departure.',
  },
  {
    id: 'manage',
    n: 'Manage booking',
    p: '/manage',
    x: 180,
    y: 530,
    desc: 'Look up a booking by reference and surname.',
    bugs: ['F4'],
  },
  { id: 'help', n: 'Help', p: '/help', x: 0, y: 630 },
  { id: 'change', n: 'Change sailing', p: '/manage', state: true, x: 180, y: 630 },
  {
    id: 'passengers',
    n: 'Passengers',
    p: '/book/passengers',
    x: 360,
    y: 330,
    desc: 'Counts for each age group and the lead passenger name.',
    bugs: ['F3', 'F5', 'F6'],
  },
  {
    id: 'inf',
    n: '3 infants, 1 adult',
    p: '/book/passengers',
    state: true,
    f: 'F6',
    x: 360,
    y: 220,
    desc: 'The form accepted more infants than adults.',
  },
  {
    id: 'cov',
    n: 'Continue covered',
    p: '390 px wide',
    state: true,
    f: 'F3',
    x: 360,
    y: 430,
    desc: 'The fare bar blocked the only way forward for touch.',
  },
  {
    id: 'lost',
    n: 'Not found',
    p: '/manage/ZZ-00000',
    state: true,
    f: 'F4',
    x: 360,
    y: 630,
    desc: 'An unknown reference crashed the page.',
  },
  {
    id: 'vehicle',
    n: 'Vehicle',
    p: '/book/vehicle',
    x: 540,
    y: 330,
    desc: 'Vehicle type and height, with a fare for each.',
  },
  {
    id: 'height',
    n: 'Height refused',
    p: '/book/vehicle',
    state: true,
    x: 540,
    y: 220,
    test: (e) => !!e.v.herr && e.page === 'vehicle',
    desc: 'A negative height was refused with a clear message.',
  },
  {
    id: 'payment',
    n: 'Payment',
    p: '/book/payment',
    x: 720,
    y: 330,
    desc: 'Card details and the Pay button.',
    bugs: ['F1'],
  },
  { id: 'decl', n: 'Card declined', p: '/book/payment', state: true, x: 720, y: 220 },
  {
    id: 'confirm',
    n: 'Confirmation',
    p: '/book/confirmed',
    x: 720,
    y: 430,
    desc: 'Booking reference and receipt.',
    bugs: ['F1'],
  },
  {
    id: 'twice',
    n: 'Booked twice',
    p: '/book/confirmed',
    state: true,
    f: 'F1',
    x: 720,
    y: 530,
    desc: 'A double-click on Pay made two bookings.',
  },
];
export const EDGES: Array<[string, string, string]> = [
  ['home', 'time', 'M150 353H165V73H180'],
  ['home', 'fares', 'M150 353H165V143H180'],
  ['home', 'manage', 'M150 353H165V553H180'],
  ['home', 'help', 'M75 376V630'],
  ['home', 'sailings', 'M150 353H180'],
  ['sailings', 'ret', 'M255 330V266'],
  ['sailings', 'passengers', 'M330 353H360'],
  ['passengers', 'inf', 'M435 330V266'],
  ['passengers', 'cov', 'M435 376V430'],
  ['passengers', 'vehicle', 'M510 353H540'],
  ['vehicle', 'height', 'M615 330V266'],
  ['vehicle', 'payment', 'M690 353H720'],
  ['payment', 'decl', 'M795 330V266'],
  ['payment', 'confirm', 'M795 376V430'],
  ['confirm', 'twice', 'M795 476V530'],
  ['confirm', 'manage', 'M720 453H615V553H330'],
  ['manage', 'change', 'M255 576V630'],
  ['manage', 'lost', 'M255 603H435V630'],
];
export const JOURNEYS: Record<string, string[]> = {
  'Book a crossing': ['home', 'sailings', 'passengers', 'vehicle', 'payment', 'confirm'],
  'Look up a booking': ['home', 'manage', 'lost'],
  'Pay twice': ['payment', 'confirm', 'twice'],
};
