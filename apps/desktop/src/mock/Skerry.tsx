import type { ReactNode } from 'react';
import type { PageId, PageState } from './data.ts';

/** Port of SkerryPage.dc.html: the sample app at its own size, without the overlay (BrowserStage draws that). */
const CSS = `.sk *{box-sizing:border-box}
.sk .f{display:flex;flex-direction:column;gap:6px;font-size:16px;color:#4B626B;min-width:0}
.sk .in{height:52px;border:1.5px solid #B9C8CC;border-radius:6px;background:#fff;color:#12303B;font-size:19px;display:flex;align-items:center;padding:0 14px;white-space:nowrap;overflow:hidden}
.sk .bt{height:56px;border-radius:6px;background:#0F4C5C;color:#fff;font-size:19px;font-weight:600;display:flex;align-items:center;justify-content:center;padding:0 26px;white-space:nowrap}
.sk .st{width:44px;height:44px;border:1.5px solid #B9C8CC;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:24px;background:#fff}`;

const dark = { color: '#12303B' },
  mute = '#4B626B';
const Field = ({ n, t, v }: { n: string; t?: string; v: ReactNode }) => (
  <div className="f">
    {n}
    <div className="in" data-t={t}>
      {v}
    </div>
  </div>
);

export function Skerry({ page, v: given, w, h }: { page: PageId; v: PageState; w: number; h: number }) {
  const m = w < 600,
    desk = !m;
  const v = {
    from: 'Port Ellery',
    to: 'Sula Bay',
    dep: 'Sat 16 Jan 2027',
    ret: 'One way',
    adults: 1,
    kids: 0,
    infants: 0,
    name: '',
    car: false,
    height: '',
    herr: false,
    card: '',
    two: false,
    ref: '',
    sur: '',
    ...given,
  };
  const pad = m ? 20 : 56,
    h1 = { fontSize: m ? 28 : 36, fontWeight: 700, letterSpacing: '-0.02em' },
    step = ['sailings', 'passengers', 'vehicle', 'payment'].indexOf(page);
  const total = page === 'payment' || v.car ? '£86.40' : '£' + (31.2 * v.adults).toFixed(2);
  const sailings = [
    ['09:40', m ? '2 h 15' : 'MV Corran, 2 h 15 min', '£31.20', 'sel0'],
    ['13:05', m ? '2 h 15' : 'MV Corran, 2 h 15 min', '£38.00', 'sel1'],
    ['18:30', m ? '2 h 40' : 'MV Hesper, 2 h 40 min', '£38.00', 'sel2'],
  ];
  const pax: Array<[string, string, number, string]> = [
    ['Adults', '16 and over', v.adults, 'adults'],
    ['Children', '2 to 15', v.kids, 'kids'],
    ['Infants', 'under 2', v.infants, 'infants'],
  ];
  const vehs: Array<[string, string, string, string]> = [
    ['No vehicle', 'Foot passenger', 'noveh', v.car ? '#DCE6E8' : '#0F4C5C'],
    ['Car', 'from £24.00', 'car', v.car ? '#0F4C5C' : '#DCE6E8'],
    ['Motorbike', 'from £12.50', 'bike', '#DCE6E8'],
  ];
  const blurb = [
    ['Bring the car', 'Vehicles up to 2.2 m high travel on every crossing.'],
    ['Change for free', 'Move your booking up to two hours before departure.'],
    ['Infants sail free', 'Under twos travel free with a paying adult.'],
  ];
  return (
    <div
      className="sk"
      style={{
        position: 'absolute',
        inset: 0,
        width: w,
        height: h,
        background: '#F7FAFA',
        color: '#12303B',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'Bricolage Grotesque','Trebuchet MS',sans-serif",
        fontSize: 13,
        lineHeight: 1.45,
        fontWeight: 400,
        textAlign: 'left',
      }}
    >
      <style>{CSS}</style>
      {page !== 'blank' && (
        <div
          style={{
            height: 72,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: `0 ${pad}px`,
            background: '#fff',
            borderBottom: '1px solid #DCE6E8',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontWeight: 700,
              fontSize: 26,
              letterSpacing: '-0.02em',
            }}
          >
            <svg width="30" height="30" viewBox="0 0 30 30">
              <path
                d="M2 21c4 0 4-3 8.5-3s4.5 3 9 3 4.5-3 8.5-3M6 14l9-10 9 10z"
                fill="none"
                stroke="#0F4C5C"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />
            </svg>
            Skerry
          </div>
          {desk ? (
            <div style={{ display: 'flex', gap: 34, fontSize: 18 }}>
              <span>Timetable</span>
              <span>Fares</span>
              <span data-t="navmanage">Manage booking</span>
              <span>Help</span>
            </div>
          ) : (
            <div data-t="menu" style={{ fontSize: 18, fontWeight: 600, padding: '10px 0' }}>
              Menu
            </div>
          )}
        </div>
      )}
      {page === 'home' && (
        <>
          <div
            style={{
              background: '#0F4C5C',
              color: '#fff',
              padding: m ? '36px 20px 96px' : '64px 56px 128px',
              flex: 'none',
            }}
          >
            <div
              style={{
                fontSize: m ? 44 : 72,
                lineHeight: 1.05,
                fontWeight: 700,
                letterSpacing: '-0.03em',
                maxWidth: 720,
              }}
            >
              Seven islands, one ticket.
            </div>
            <div style={{ fontSize: 20, marginTop: 16, color: '#CFE2E5' }}>
              Sailings from Port Ellery every day until 28 March.
            </div>
          </div>
          <div
            style={{
              margin: `-70px ${pad}px 0`,
              background: '#fff',
              border: '1px solid #DCE6E8',
              borderRadius: 10,
              padding: 26,
              display: 'grid',
              gridTemplateColumns: m ? 'minmax(0,1fr) minmax(0,1fr)' : 'repeat(4, minmax(0, 1fr))',
              gap: 18,
              position: 'relative',
            }}
          >
            <Field n="From" t="from" v={v.from} />
            <Field n="To" t="to" v={v.to} />
            <Field n="Depart" t="depart" v={v.dep} />
            <Field n="Return" t="return" v={v.ret} />
            <div className="bt" data-t="find" style={{ gridColumn: '1 / -1', justifySelf: m ? 'stretch' : 'end' }}>
              Find sailings
            </div>
          </div>
          {desk && (
            <div
              style={{
                padding: '40px 56px',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 40,
                fontSize: 18,
                lineHeight: 1.45,
                color: mute,
              }}
            >
              {blurb.map(([a, b]) => (
                <div key={a}>
                  <b style={{ ...dark, display: 'block', marginBottom: 4 }}>{a}</b>
                  {b}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {page === 'sailings' && (
        <div style={{ padding: `32px ${pad}px`, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={h1}>
            {v.from} to {v.to}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 26px', fontSize: 18, color: mute }}>
            <span>
              Depart <b style={dark}>{v.dep}</b>
            </span>
            <span data-t="retline">
              Return <b style={dark}>{v.ret}</b>
            </span>
            <span>1 adult</span>
          </div>
          {sailings.map(([dep, ves, fare, t]) => (
            <div
              key={t}
              style={{
                background: '#fff',
                border: '1px solid #DCE6E8',
                borderRadius: 8,
                padding: '20px 22px',
                display: 'flex',
                alignItems: 'center',
                gap: m ? 12 : 26,
              }}
            >
              <div style={{ fontSize: 26, fontWeight: 700, whiteSpace: 'nowrap' }}>{dep}</div>
              <div style={{ flex: 1, minWidth: 0, fontSize: 17, color: mute }}>{ves}</div>
              <div style={{ fontSize: 21, fontWeight: 600 }}>{fare}</div>
              <div className="bt" data-t={t} style={{ height: 48, padding: '0 20px' }}>
                Select
              </div>
            </div>
          ))}
        </div>
      )}
      {step > 0 && (
        <>
          <div style={{ display: 'flex', gap: 28, padding: `18px ${pad}px 0`, fontSize: 16, color: '#5A7078' }}>
            {['Sailing', 'Passengers', 'Vehicle', 'Payment'].map((n, i) => (
              <span
                key={n}
                style={{
                  paddingBottom: 8,
                  borderBottom: '3px solid ' + (i === step ? '#0F4C5C' : 'transparent'),
                  color: i === step ? '#12303B' : '#5A7078',
                  fontWeight: 600,
                }}
              >
                {n}
              </span>
            ))}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: m ? 'minmax(0,1fr)' : 'minmax(0, 1fr) 340px',
              gap: 40,
              padding: `28px ${pad}px`,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minWidth: 0 }}>
              {page === 'passengers' && (
                <>
                  <div style={h1}>Who's travelling?</div>
                  {pax.map(([n, d, c, t]) => (
                    <div
                      key={n}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        borderBottom: '1px solid #DCE6E8',
                        paddingBottom: 14,
                      }}
                    >
                      <div style={{ fontSize: 20, fontWeight: 600 }}>
                        {n} <span style={{ fontWeight: 400, fontSize: 16, color: mute }}>{d}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 22, fontWeight: 600 }}>
                        <div className="st">−</div>
                        <span data-t={t} style={{ minWidth: 18, textAlign: 'center' }}>
                          {c}
                        </span>
                        <div className="st" data-t={t + 'Plus'}>
                          +
                        </div>
                      </div>
                    </div>
                  ))}
                  <Field n="Lead passenger" t="name" v={v.name} />
                </>
              )}
              {page === 'vehicle' && (
                <>
                  <div style={h1}>Bringing a vehicle?</div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: m ? 'minmax(0,1fr)' : 'repeat(3, minmax(0, 1fr))',
                      gap: 14,
                    }}
                  >
                    {vehs.map(([n, p, t, b]) => (
                      <div
                        key={t}
                        data-t={t}
                        style={{
                          border: '2px solid ' + b,
                          background: '#fff',
                          borderRadius: 8,
                          padding: 18,
                          fontSize: 20,
                          fontWeight: 600,
                        }}
                      >
                        {n}
                        <div style={{ fontSize: 16, fontWeight: 400, color: mute, marginTop: 4 }}>{p}</div>
                      </div>
                    ))}
                  </div>
                  <div className="f">
                    Height in metres
                    <div className="in" data-t="height">
                      {v.height}
                    </div>
                    {v.herr && <span style={{ color: '#A4301B' }}>Enter a height between 0.5 and 4 metres.</span>}
                  </div>
                </>
              )}
              {page === 'payment' && (
                <>
                  <div style={h1}>Pay for your booking</div>
                  <Field n="Card number" t="card" v={v.card} />
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 18 }}>
                    <Field n="Expiry" v={v.card ? '12 / 29' : ''} />
                    <Field n="Security code" v={v.card ? '•••' : ''} />
                  </div>
                  <div className="bt" data-t="pay">
                    Pay £86.40
                  </div>
                </>
              )}
              {(page === 'passengers' || page === 'vehicle') && (
                <div
                  className="bt"
                  data-t="cont"
                  style={{ justifySelf: 'start', alignSelf: m ? 'stretch' : 'flex-start' }}
                >
                  Continue
                </div>
              )}
            </div>
            {desk && (
              <div
                style={{
                  background: '#E8F0F1',
                  borderRadius: 10,
                  padding: 24,
                  fontSize: 18,
                  lineHeight: 1.5,
                  alignSelf: 'start',
                }}
              >
                <b style={{ fontSize: 20 }}>Your trip</b>
                <div style={{ color: mute, marginTop: 8 }}>
                  Port Ellery to Sula Bay
                  <br />
                  Sat 16 Jan, 09:40
                  <br />
                  MV Corran
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '1px solid #C2D2D5',
                    marginTop: 16,
                    paddingTop: 14,
                    fontWeight: 700,
                    fontSize: 22,
                  }}
                >
                  <span>Total</span>
                  <span>{total}</span>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {page === 'confirm' && (
        <div style={{ padding: `48px ${pad}px`, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: '-0.02em' }}>You're booked.</div>
          <div style={{ fontSize: 20, color: mute }}>We've emailed your tickets to ada@example.com.</div>
          <div data-t="refs" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(v.two ? ['SKR-48213', 'SKR-48214'] : ['SKR-48213']).map((r) => (
              <div
                key={r}
                style={{
                  background: '#fff',
                  border: '1px solid #DCE6E8',
                  borderRadius: 8,
                  padding: '20px 24px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 20,
                }}
              >
                <b>{r}</b>
                <span>Port Ellery to Sula Bay, Sat 16 Jan 09:40</span>
                <b>£86.40</b>
              </div>
            ))}
          </div>
        </div>
      )}
      {page === 'manage' && (
        <div style={{ padding: `48px ${pad}px`, display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 700 }}>
          <div style={h1}>Find your booking</div>
          <Field n="Booking reference" t="ref" v={v.ref} />
          <Field n="Surname" t="surname" v={v.sur} />
          <div className="bt" data-t="findb" style={{ alignSelf: 'start' }}>
            Find booking
          </div>
        </div>
      )}
      {m && page === 'passengers' && (
        <div
          data-t="bar"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: 128,
            background: '#12303B',
            color: '#fff',
            padding: 22,
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 18,
          }}
        >
          <span>
            Port Ellery to Sula Bay
            <br />
            Sat 16 Jan, 09:40
          </span>
          <b style={{ fontSize: 26 }}>{total}</b>
        </div>
      )}
      {page === 'blank' && <div data-t="blank" style={{ position: 'absolute', inset: 0, background: '#fff' }} />}
    </div>
  );
}
