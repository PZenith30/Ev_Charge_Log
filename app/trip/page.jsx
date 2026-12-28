'use client';
/**
 * วางแผนเดินทางไกล — ควรแวะชาร์จที่ไหน กี่ครั้ง ชาร์จถึงกี่ %
 *
 * ใช้ข้อมูลจริงของรถคันนี้: อัตรากินไฟจากประวัติ ความจุแบตจากหน้าสุขภาพแบต ราคา DC เฉลี่ยที่เคยจ่าย
 * เส้นทางและสถานีมาจาก /api/trip ครั้งเดียว ส่วนการคำนวณจุดแวะทำในเบราว์เซอร์ทันทีทุกครั้งที่ปรับค่า
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from '@/components/store';
import { EmptyState, Field, Stat, useDismiss } from '@/components/ui';
import Icon from '@/components/Icon';
import { geocode, locateBest, reverseGeocode } from '@/lib/stations';
import { cumulative } from '@/lib/geo';
import { batteryHealth } from '@/lib/battery';
import { StatusPill, AppCheckButton } from '@/components/StationBits';
import { SPEED_PROFILES, TRIP_DEFAULTS, historyConsumption, historyDcPrice, planTrip } from '@/lib/trip';
import { fmt, fmt0, fmt1, isNum, money0, uuid } from '@/lib/format';
import { deleteTripRow, fetchTrips, upsertTrip } from '@/lib/db';
import { SaveTripModal, SavedTripList } from '@/components/SavedTrips';

const SAVE_KEY = 'evlog.trip.v1';

const hm = (min) => {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h ? `${h} ชม. ${m % 60} นาที` : `${m} นาที`;
};
const ll = (p) => `${p.lat},${p.lng}`;
const mapsPoint = (s) => `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;
/** ค้นสถานีชาร์จรอบพิกัดใน Google Maps — ข้อมูลสถานีในไทยครบกว่า Open Charge Map มาก */
const mapsSearchNear = (q) =>
  `https://www.google.com/maps/search/${encodeURIComponent('สถานีชาร์จรถยนต์ไฟฟ้า')}/@${q.lat},${q.lng},12z`;

/** ช่องค้นสถานที่ + รายการให้เลือก */
function PlaceInput({ label, value, onPick, onLocate, t }) {
  const [q, setQ] = useState(value?.name || '');
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useDismiss(open, useCallback(() => setOpen(false), []));

  useEffect(() => { setQ(value?.name || ''); }, [value?.name]);

  useEffect(() => {
    const s = q.trim();
    if (s.length < 2 || s === value?.name) { setList([]); return undefined; }
    const id = setTimeout(() => {
      setBusy(true);
      geocode(s)
        .then((r) => { setList(r); setOpen(r.length > 0); })
        .catch(() => setList([]))
        .finally(() => setBusy(false));
    }, 500);
    return () => clearTimeout(id);
  }, [q, value?.name]);

  return (
    <Field label={label}>
      <div ref={ref} style={{ position: 'relative' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <input type="text" value={q} placeholder={t('พิมพ์ชื่อสถานที่ อำเภอ หรือจังหวัด')} spellCheck={false}
            onChange={(e) => setQ(e.target.value)} onFocus={() => list.length && setOpen(true)} />
          {onLocate ? (
            <button type="button" className="btn btn-sm" onClick={onLocate} title={t('ตำแหน่งฉัน')}>
              <Icon name="map-pin" />
            </button>
          ) : null}
        </div>
        {busy ? <div className="sm faint" style={{ marginTop: 4 }}>กำลังค้นหา…</div> : null}
        {value && !busy ? (
          <div className="sm faint" style={{ marginTop: 4 }}>{value.lat.toFixed(4)}, {value.lng.toFixed(4)}</div>
        ) : null}
        {open ? (
          <div className="menu" style={{ position: 'absolute', left: 0, right: 0, top: 44, zIndex: 20 }}>
            {list.map((p, i) => (
              <button type="button" key={i} className="menu-item" style={{ alignItems: 'flex-start' }}
                onClick={() => { onPick({ name: p.name, lat: p.lat, lng: p.lng }); setOpen(false); }}>
                <Icon name="map-pin" style={{ marginTop: 2 }} />
                <span style={{ minWidth: 0, textAlign: 'left' }}>
                  <b style={{ display: 'block', fontWeight: 600 }}>{p.name}</b>
                  {p.detail ? <span className="sm faint">{p.detail}</span> : null}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </Field>
  );
}

export default function TripPage() {
  const { sessions, activeCar, settings, user, toast, t } = useStore();

  // ---------- ค่าจากประวัติของรถคันนี้ ----------
  const health = useMemo(() => batteryHealth(sessions, Number(activeCar?.batt) || 0), [sessions, activeCar]);
  const histCons = useMemo(() => historyConsumption(sessions), [sessions]);
  const histPrice = useMemo(() => historyDcPrice(sessions), [sessions]);
  const specBatt = Number(activeCar?.batt) || null;
  const autoBatt = health.current && health.points.length >= 3 ? Math.min(health.current, specBatt || Infinity) : specBatt;
  // ไม่มีประวัติ → เดาจากระยะทางตามสเปก (สเปกมักมองโลกสวย จึงบวกเพิ่ม 15%)
  const specCons = specBatt && activeCar?.range ? (specBatt / Number(activeCar.range)) * 100 * 1.15 : null;
  const baseCons = histCons || specCons || 16;

  // ---------- ค่าที่ผู้ใช้ปรับได้ ----------
  const [from, setFrom] = useState(null);
  const [to, setTo] = useState(null);
  const [speed, setSpeed] = useState('normal');
  const [p, setP] = useState({ batt: '', cons: '', price: '', startSoc: TRIP_DEFAULTS.startSoc, reserve: TRIP_DEFAULTS.reserve,
    arriveSoc: TRIP_DEFAULTS.arriveSoc, chargeTo: TRIP_DEFAULTS.chargeTo, carKW: TRIP_DEFAULTS.carKW });
  const set = (k) => (e) => setP((o) => ({ ...o, [k]: e.target.value }));

  const [route, setRoute] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // จำต้นทาง ปลายทาง และค่าที่ตั้งไว้ในเครื่องนี้ (ไม่ขึ้น server)
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (v?.from) setFrom(v.from);
      if (v?.to) setTo(v.to);
      if (v?.speed) setSpeed(v.speed);
      if (v?.p) setP((o) => ({ ...o, ...v.p }));
    } catch { /* ค่าเสียก็เริ่มใหม่ */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ from, to, speed, p })); } catch { /* เต็มก็ช่างมัน */ }
  }, [from, to, speed, p]);

  const factor = SPEED_PROFILES.find((s) => s.key === speed)?.factor || 1.15;
  const batt = isNum(p.batt) ? Number(p.batt) : autoBatt;
  const cons = isNum(p.cons) ? Number(p.cons) : baseCons * factor;
  const price = isNum(p.price) ? Number(p.price) : histPrice || settings.priceDC || 7.5;

  const plan = useMemo(() => {
    if (!route || !batt || !cons) return null;
    return planTrip({
      totalKm: route.distanceKm,
      stations: route.stations,
      batt, cons, price,
      startSoc: Number(p.startSoc) || 100,
      reserve: Number(p.reserve) || 0,
      arriveSoc: Number(p.arriveSoc) || 0,
      chargeTo: Number(p.chargeTo) || 80,
      maxCharge: Math.max(Number(p.chargeTo) || 80, 90),
      carKW: Number(p.carKW) || 80,
      // OCM มีสถานีในไทยไม่ครบ — ช่วงที่ไม่มีข้อมูลให้แนะนำ "หาสถานีแถวนี้" แทนการบอกว่าไปไม่ถึง
      fillGaps: true,
    });
  }, [route, batt, cons, price, p]);

  // พิกัดของแต่ละกิโลเมตรบนเส้นทาง — ใช้ระบุตำแหน่งจุดแวะที่ไม่มีข้อมูลสถานี
  const pointAt = useMemo(() => {
    if (!route?.path?.length) return () => null;
    const acc = cumulative(route.path);
    const scale = acc[acc.length - 1] > 0 ? route.distanceKm / acc[acc.length - 1] : 1;
    return (km) => {
      const j = acc.findIndex((a) => a * scale >= km);
      const pt = route.path[j < 0 ? route.path.length - 1 : j];
      return { lat: pt[0], lng: pt[1] };
    };
  }, [route]);

  // ชื่ออำเภอ/จังหวัดของจุด "หาสถานีแถวนี้" — ถามทีละจุด ห่างกัน 1.1 วิ ตามนโยบาย Nominatim
  const [towns, setTowns] = useState({});
  const ghostKeys = (plan?.stops || []).filter((s) => s.station.virtual)
    .map((s) => { const q = pointAt(s.km - 10); return q ? `${q.lat.toFixed(2)},${q.lng.toFixed(2)}` : null; })
    .filter(Boolean);
  const ghostSig = ghostKeys.join('|');
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const k of ghostSig ? ghostSig.split('|') : []) {
        if (!alive) return;
        if (towns[k] !== undefined) continue;
        const [la, ln] = k.split(',');
        const name = await reverseGeocode(la, ln);
        if (!alive) return;
        setTowns((o) => ({ ...o, [k]: name }));
        await new Promise((r) => setTimeout(r, 1100));
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghostSig]);
  const ghostInfo = (s) => {
    const q = pointAt(s.km - 10);
    if (!q) return null;
    return { ...q, town: towns[`${q.lat.toFixed(2)},${q.lng.toFixed(2)}`] || null };
  };

  async function calc(a = from, b = to) {
    if (!a || !b) return toast('เลือกต้นทางและปลายทางจากรายการก่อน', true);
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/trip?from=${ll(a)}&to=${ll(b)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `คำนวณเส้นทางไม่สำเร็จ (HTTP ${res.status})`);
      setRoute(data);
    } catch (e) {
      setRoute(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function locateFrom() {
    try {
      const here = await locateBest();
      setFrom({ name: 'ตำแหน่งปัจจุบัน', lat: here.lat, lng: here.lng });
    } catch (e) { toast(e.message, true); }
  }

  const driveMin = route ? route.durationSec / 60 : 0;
  const mapsTrip = route && plan
    ? 'https://www.google.com/maps/dir/?api=1'
      + `&origin=${ll(from)}&destination=${ll(to)}&travelmode=driving`
      + (plan.stops.filter((s) => !s.station.virtual).length
        ? `&waypoints=${encodeURIComponent(plan.stops.filter((s) => !s.station.virtual).map((s) => ll(s.station)).join('|'))}` : '')
    : null;

  /** สถานีสำรองใกล้จุดที่เลือก (±25 กม.) เผื่อจุดหลักเต็มหรือเสีย */
  const altsOf = (stop) => (route?.stations || [])
    .filter((s) => s.id !== stop.station.id && s.operational !== false && Math.abs(s.km - stop.km) <= 25 && s.km < stop.km + 5)
    .sort((a, b) => (b.dcPoints || 0) - (a.dcPoints || 0) || (b.maxPowerKW || 0) - (a.maxPowerKW || 0))
    .slice(0, 3);

  // ---------- แผนที่บันทึกไว้ ----------
  const [trips, setTrips] = useState([]);
  const [tripsLoading, setTripsLoading] = useState(true);
  const [tripsError, setTripsError] = useState('');
  const [loadedTrip, setLoadedTrip] = useState(null);   // แผนที่เปิดมาคำนวณใหม่ (ไว้บันทึกทับ)
  const [saveOpen, setSaveOpen] = useState(false);
  const userId = user?.id || null;

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setTripsLoading(true);
    fetchTrips()
      .then((list) => { if (alive) { setTrips(list); setTripsError(''); } })
      .catch((e) => { if (alive) setTripsError(e.message); })
      .finally(() => { if (alive) setTripsLoading(false); });
    return () => { alive = false; };
  }, [userId]);

  /** ภาพ ณ ตอนบันทึก — เก็บเฉพาะที่ต้องใช้แสดงผล ไม่เก็บสถานีทั้งเส้นทาง */
  function snapshot() {
    return {
      distanceKm: route.distanceKm,
      durationSec: route.durationSec,
      batt, cons, price,
      startSoc: Number(p.startSoc) || 100,
      ok: plan.ok,
      arriveSoc: plan.arriveSoc,
      chargeMinutes: plan.chargeMinutes,
      chargeKwh: plan.chargeKwh,
      chargeCost: plan.chargeCost,
      tripKwh: plan.tripKwh,
      mapsTrip,
      stops: plan.stops.map((s) => {
        const st = s.station;
        const gi = st.virtual ? ghostInfo(s) : null;
        return {
          km: s.km, legKm: s.legKm, arriveSoc: s.arriveSoc, departSoc: s.departSoc,
          minutes: s.minutes, kwh: s.kwh, cost: s.cost, power: s.power, queueMin: s.queueMin || 0,
          virtual: !!st.virtual,
          town: gi?.town || null,
          name: st.virtual ? null : st.name,
          operator: st.operator || null,
          address: st.address || null,
          lat: st.virtual ? gi?.lat ?? null : st.lat,
          lng: st.virtual ? gi?.lng ?? null : st.lng,
          dcPoints: st.dcPoints ?? null,
          maxPowerKW: st.maxPowerKW ?? null,
          status: st.status || null,
        };
      }),
    };
  }

  async function saveTrip({ name, tripDate, note, asNew }) {
    if (!userId) return toast('ต้องล็อกอินก่อนบันทึก', true);
    const id = !asNew && loadedTrip ? loadedTrip.id : uuid();
    const row = {
      id, name, tripDate, note,
      carId: activeCar?.id || null,
      from, to,
      params: { ...p, speed },
      plan: snapshot(),
    };
    try {
      await upsertTrip(row, userId);
      const saved = { ...row, createdAt: loadedTrip && !asNew ? loadedTrip.createdAt : new Date().toISOString() };
      setTrips((list) => [saved, ...list.filter((x) => x.id !== id)]);
      setLoadedTrip(saved);
      setTripsError('');
      setSaveOpen(false);
      toast('บันทึกแผนเส้นทางแล้ว');
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function removeTrip(tr) {
    try {
      await deleteTripRow(tr.id);
      setTrips((list) => list.filter((x) => x.id !== tr.id));
      if (loadedTrip?.id === tr.id) setLoadedTrip(null);
      toast('ลบแผนแล้ว');
    } catch (e) {
      toast(e.message, true);
    }
  }

  function recalcTrip(tr) {
    setFrom(tr.from);
    setTo(tr.to);
    if (tr.params) {
      const { speed: sp, ...rest } = tr.params;
      if (sp) setSpeed(sp);
      setP((o) => ({ ...o, ...rest }));
    }
    setLoadedTrip(tr);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    calc(tr.from, tr.to);
  }

  return (
    <>
      <SavedTripList trips={trips} loading={tripsLoading} error={tripsError} activeId={loadedTrip?.id}
        onRecalc={recalcTrip} onDelete={removeTrip} />

      {saveOpen && route && plan ? (
        <SaveTripModal
          existing={loadedTrip}
          defaults={{
            name: loadedTrip?.name || `${from?.name || 'ต้นทาง'} → ${to?.name || 'ปลายทาง'}`,
            tripDate: loadedTrip?.tripDate || '',
            note: loadedTrip?.note || '',
          }}
          onSave={saveTrip}
          onClose={() => setSaveOpen(false)}
        />
      ) : null}

      <div className="card">
        <div className="card-head"><h3>{t('เส้นทาง')}</h3></div>
        <div className="card-body">
          <div className="vat-grid">
            <PlaceInput label={t('ต้นทาง')} value={from} onPick={setFrom} onLocate={locateFrom} t={t} />
            <PlaceInput label={t('ปลายทาง')} value={to} onPick={setTo} t={t} />
          </div>
          <div className="mt" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => calc()} disabled={busy || !from || !to}>
              <Icon name="road" />{busy ? 'กำลังหาเส้นทางและสถานี…' : t('คำนวณเส้นทาง')}
            </button>
            {from && to ? (
              <button type="button" className="btn btn-ghost" onClick={() => { setFrom(to); setTo(from); setRoute(null); }}>
                ⇄ {t('สลับต้นทาง-ปลายทาง')}
              </button>
            ) : null}
          </div>
          {busy ? <p className="sm faint mt">ค้นสถานีตลอดเส้นทาง อาจใช้เวลา 10–20 วินาที</p> : null}
          {error ? <div className="alert warn mt"><Icon name="alert" /><div className="t2" style={{ marginTop: 0 }}>{error}</div></div> : null}
        </div>
      </div>

      <div className="card mt">
        <div className="card-head">
          <h3>{t('รถและการชาร์จ')}<span className="hint">{activeCar ? activeCar.name : 'ยังไม่ได้เลือกรถ'} · เว้นว่าง = ใช้ค่าจากประวัติ</span></h3>
        </div>
        <div className="card-body">
          <Field label={t('ความเร็วที่ขับ')}>
            <div className="seg seg-wrap">
              {SPEED_PROFILES.map((s) => (
                <button type="button" key={s.key} className={speed === s.key ? 'on' : ''} onClick={() => setSpeed(s.key)}>{s.label}</button>
              ))}
            </div>
          </Field>
          <div className="trip-grid mt">
            <Field label={t('ความจุแบตที่ใช้ได้ (kWh)')}
              help={health.current && health.points.length >= 3 ? `จากสุขภาพแบต ${fmt1(health.current)} · สเปก ${fmt1(specBatt)}` : specBatt ? `สเปก ${fmt1(specBatt)}` : 'กรอกเอง'}>
              <input type="number" inputMode="decimal" step="any" min="1" value={p.batt} onChange={set('batt')}
                placeholder={autoBatt ? fmt1(autoBatt) : '60'} />
            </Field>
            <Field label={t('อัตรากินไฟ (kWh/100km)')}
              help={histCons ? `ประวัติ ${fmt1(histCons)} × ${factor} (ทางหลวง)` : specCons ? 'ประมาณจากสเปกรถ' : 'ยังไม่มีประวัติ'}>
              <input type="number" inputMode="decimal" step="any" min="1" value={p.cons} onChange={set('cons')}
                placeholder={fmt1(baseCons * factor)} />
            </Field>
            <Field label={t('แบตตอนออกเดินทาง (%)')}>
              <input type="number" inputMode="numeric" min="10" max="100" value={p.startSoc} onChange={set('startSoc')} />
            </Field>
            <Field label={t('แวะชาร์จเมื่อเหลือไม่ต่ำกว่า (%)')}>
              <input type="number" inputMode="numeric" min="0" max="50" value={p.reserve} onChange={set('reserve')} />
            </Field>
            <Field label={t('ชาร์จถึง (%)')} help="80% เร็วที่สุด เกินนี้ชาร์จช้าลงมาก">
              <input type="number" inputMode="numeric" min="50" max="100" value={p.chargeTo} onChange={set('chargeTo')} />
            </Field>
            <Field label={t('ถึงปลายทางเหลืออย่างน้อย (%)')}>
              <input type="number" inputMode="numeric" min="0" max="80" value={p.arriveSoc} onChange={set('arriveSoc')} />
            </Field>
            <Field label={t('รถรับไฟ DC สูงสุด (kW)')} help="ดูจากสเปกรถ">
              <input type="number" inputMode="decimal" min="10" value={p.carKW} onChange={set('carKW')} />
            </Field>
            <Field label={t('ค่าไฟ DC (บาท/kWh)')} help={histPrice ? `เฉลี่ยที่เคยจ่าย ${fmt(histPrice)}` : 'จากค่าตั้งต้น'}>
              <input type="number" inputMode="decimal" step="any" min="0" value={p.price} onChange={set('price')}
                placeholder={fmt(price)} />
            </Field>
          </div>
        </div>
      </div>

      {route && plan ? (
        <>
          <div className="stats mt">
            <Stat tone="accent" icon="road" label={t('ระยะทาง')} value={fmt0(route.distanceKm)} unit="km"
              detail={`ขับประมาณ ${hm(driveMin)}`} />
            <Stat tone="dc" icon="bolt" label={t('แวะชาร์จ')} value={fmt0(plan.stops.length)} unit={t('ครั้ง')}
              detail={plan.stops.length ? `ชาร์จรวม ${hm(plan.chargeMinutes)}` : 'ไม่ต้องแวะชาร์จ'} />
            <Stat tone="warn" icon="clock" label={t('เวลารวมโดยประมาณ')} value={hm(driveMin + plan.chargeMinutes + plan.stops.length * 5)}
              detail="รวมเวลาขับ ชาร์จ และเข้า-ออกสถานี" />
            <Stat tone="purple" icon="coin" label={t('ค่าชาร์จระหว่างทาง')} value={plan.chargeCost !== null ? money0(plan.chargeCost) : '—'}
              detail={`${fmt0(plan.chargeKwh)} kWh × ${fmt(price)} ฿ · ทั้งทริปใช้ไฟ ~${fmt0(plan.tripKwh)} kWh`} />
          </div>

          {route.stationsError || plan.stops.some((s) => s.station.virtual) ? (
            <div className="alert warn mt"><Icon name="alert" />
              <div>
                <div className="t1">
                  {route.stationsError
                    || `ข้อมูลสถานีจาก Open Charge Map ในไทยยังไม่ครบ — พบตามเส้นทางแค่ ${fmt0(route.stations?.length || 0)} แห่ง`}
                </div>
                <div className="t2">
                  จุดที่ขึ้นว่า &quot;หาสถานีชาร์จแถว…&quot; คือช่วงที่ควรแวะ แต่ไม่มีข้อมูลสถานี
                  กด &quot;ค้นสถานีแถวนี้&quot; เพื่อเปิด Google Maps หรือหาในแอปผู้ให้บริการ (PluZ, PEA VOLTA, EA Anywhere, EleXA)
                  · ควรแวะก่อนถึงกิโลเมตรที่บอก ไม่ใช่เลยไป
                </div>
              </div>
            </div>
          ) : null}

          {!plan.ok ? (
            <div className="alert danger mt"><Icon name="alert" />
              <div>
                <div className="t1">ช่วงกิโลเมตรที่ {fmt0(plan.gap.gapFrom)}–{fmt0(plan.gap.reachKm)} ไม่พบสถานี DC ที่ไปถึงได้</div>
                <div className="t2">ลองชาร์จให้มากขึ้นที่จุดก่อนหน้า ลดความเร็ว ลดค่า "แวะชาร์จเมื่อเหลือ" หรือหาสถานีในแอปผู้ให้บริการเพิ่ม
                  (ข้อมูล Open Charge Map อาจไม่ครบทุกสถานีในไทย)</div>
              </div>
            </div>
          ) : null}

          <div className="card mt">
            <div className="card-head">
              <h3>{t('แผนการชาร์จ')}<span className="hint">ระยะวิ่งได้เต็มแบต ~{fmt0(plan.fullRangeKm)} km ที่ {fmt1(cons)} kWh/100km</span></h3>
              {mapsTrip ? (
                <a className="btn btn-sm" href={mapsTrip} target="_blank" rel="noopener noreferrer"><Icon name="map-pin" />{t('เปิดใน Google Maps')}</a>
              ) : null}
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setSaveOpen(true)}>
                <Icon name="check" />{loadedTrip ? t('บันทึกแผน') : t('บันทึกแผนนี้')}
              </button>
            </div>
            <div className="card-body">
              <div className="station-list trip-list">
                <div className="station-row">
                  <span className="station-pin" style={{ background: 'var(--accent)' }}>●</span>
                  <div className="body">
                    <div className="t1">ออกเดินทาง · {from?.name}</div>
                    <div className="t2">แบต {fmt0(Number(p.startSoc) || 100)}%</div>
                  </div>
                  <div className="r"><div className="a">0 km</div></div>
                </div>

                {plan.stops.map((s, i) => {
                  const st = s.station;
                  const alts = st.virtual ? [] : altsOf(s);
                  const gi = st.virtual ? ghostInfo(s) : null;
                  return (
                    <div className="station-row" key={i}>
                      <span className="station-pin" style={{ background: st.virtual ? 'var(--warn)' : 'var(--dc)' }}>{i + 1}</span>
                      <div className="body">
                        <div className="t1">
                          {st.virtual
                            ? `หาสถานีชาร์จแถว${gi?.town ? ` ${gi.town}` : 'นี้'}`
                            : st.name}
                        </div>
                        {st.virtual ? (
                          <div className="t2">ช่วงกิโลเมตรที่ {fmt0(Math.max(0, s.km - 25))}–{fmt0(s.km)} · ไม่มีข้อมูลสถานีใน Open Charge Map</div>
                        ) : (
                          <div className="t2">{[st.operator, st.address].filter(Boolean).join(' · ')}</div>
                        )}
                        {!st.virtual ? (
                          <div className="t3">
                            <StatusPill station={st} />
                            {st.dcPoints ? <span>· หัว DC {fmt0(st.dcPoints)} หัว</span> : <span>· ไม่ทราบจำนวนหัว</span>}
                            {s.queueMin ? <span>· เผื่อรอคิว ~{fmt0(s.queueMin)} นาที</span> : null}
                          </div>
                        ) : null}
                        <div className="t3">
                          <span>ถึงด้วยแบต <b>{fmt0(s.arriveSoc)}%</b> → ชาร์จถึง <b>{fmt0(s.departSoc)}%</b></span>
                          <span>· ~{hm(s.minutes)}</span>
                          <span>· {fmt0(s.kwh)} kWh{s.cost !== null ? ` ≈ ${money0(s.cost)}` : ''}</span>
                        </div>
                        <div className="t3">
                          <span>วิ่งมา {fmt0(s.legKm)} km</span>
                          {!st.virtual && st.maxPowerKW ? <span>· ตู้สูงสุด {fmt0(st.maxPowerKW)} kW (รถรับได้ {fmt0(s.power)} kW)</span> : null}
                          {st.virtual && !plan.virtual ? <span>· คิดเวลาชาร์จแบบตู้ {fmt0(s.power)} kW</span> : null}
                          {!st.virtual && st.off >= 0.5 ? <span>· ห่างถนน {fmt1(st.off)} km</span> : null}
                        </div>
                        {alts.length ? (
                          <div className="t3">
                            สำรอง: {alts.map((a, k) => (
                              <span key={a.id ?? k}>
                                {k ? ' · ' : ''}
                                <a href={mapsPoint(a)} target="_blank" rel="noopener noreferrer">{a.name}</a>
                                {' '}(กม. {fmt0(a.km)}{a.maxPowerKW ? `, ${fmt0(a.maxPowerKW)} kW` : ''}{a.dcPoints ? `, ${fmt0(a.dcPoints)} หัว` : ''})
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <div className="r" style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                        <div className="a">กม. {fmt0(s.km)}</div>
                        {!st.virtual ? (
                          <>
                            <AppCheckButton station={st} t={t} />
                            <a className="btn btn-sm" href={mapsPoint(st)} target="_blank" rel="noopener noreferrer"><Icon name="map-pin" />{t('แผนที่')}</a>
                          </>
                        ) : gi ? (
                          <a className="btn btn-sm" href={mapsSearchNear(gi)} target="_blank" rel="noopener noreferrer">
                            <Icon name="search" />{t('ค้นสถานีแถวนี้')}
                          </a>
                        ) : null}
                      </div>
                    </div>
                  );
                })}

                {plan.ok ? (
                  <div className="station-row">
                    <span className="station-pin" style={{ background: 'var(--purple)' }}>★</span>
                    <div className="body">
                      <div className="t1">ถึงปลายทาง · {to?.name}</div>
                      <div className="t2">เหลือแบตประมาณ <b>{fmt0(plan.arriveSoc)}%</b> · ช่วงสุดท้าย {fmt0(plan.lastLegKm)} km</div>
                    </div>
                    <div className="r"><div className="a">{fmt0(route.distanceKm)} km</div></div>
                  </div>
                ) : null}
              </div>

              <p className="sm faint mt">
                {route.attribution} · เป็นการประมาณ ลมแรง ฝนตก แอร์เย็นจัด หรือขึ้นเขาจะกินไฟเพิ่ม
                สถานะ "เปิดใช้งาน/ปิด" มาจาก Open Charge Map ไม่ใช่สถานะสด · ว่างหรือเต็มต้องเช็กในแอปผู้ให้บริการก่อนไปถึงเสมอ · ตัววางแผนเลือกสถานีที่มีหลายหัว DC ก่อน เพราะโอกาสต้องรอคิวน้อยกว่า
                {route.stations ? ` · พบสถานี DC ตามเส้นทาง ${route.stations.length} แห่ง` : ''}
              </p>
            </div>
          </div>
        </>
      ) : !route && !busy ? (
        <div className="card mt">
          <EmptyState message={batt ? 'เลือกต้นทางและปลายทาง แล้วกด "คำนวณเส้นทาง"' : 'กรอกความจุแบตเตอรี่ของรถในหน้า "บัญชี & รถของฉัน" ก่อน หรือกรอกในช่องด้านบน'} />
        </div>
      ) : null}
    </>
  );
}
