/**
 * วางแผนชาร์จสำหรับการเดินทางไกล — ฟังก์ชันล้วน ทดสอบได้โดยไม่ต้องมีเครือข่าย
 *
 * หลักการ (แบบที่คนขับ EV ทางไกลใช้กันจริง)
 *  - ออกเดินทางด้วยแบตที่มี แวะชาร์จ DC เมื่อแบตเหลือราว 15–20% ไม่รอจนหมด
 *  - ชาร์จถึงประมาณ 80% เพราะหลังจากนั้นรถจะลดกำลังชาร์จลงมาก เสียเวลาเปล่า
 *  - จุดสุดท้ายชาร์จแค่พอถึงปลายทาง + เผื่อ ไม่ต้องเต็ม
 *  - เลือกชุดสถานีที่เวลารวมน้อยที่สุด (แวะน้อยครั้ง ตู้แรง) ไม่ใช่แค่ที่ไกลสุด
 */
import { isNum, n } from './format';
import { sDist, summarize } from './calc';
import { queueAllowance } from './operators';

/** ตัวคูณอัตรากินไฟเมื่อวิ่งทางหลวง เทียบกับค่าเฉลี่ยจากประวัติ (ซึ่งมักเป็นการขับในเมืองปนกัน) */
export const SPEED_PROFILES = [
  { key: 'eco', label: 'ประหยัด ~90 กม./ชม.', factor: 1.0 },
  { key: 'normal', label: 'ปกติ ~100–110 กม./ชม.', factor: 1.15 },
  { key: 'fast', label: 'เร็ว ~120 กม./ชม.', factor: 1.3 },
];

export const TRIP_DEFAULTS = {
  startSoc: 100,
  reserve: 15,      // แบตขั้นต่ำเมื่อถึงจุดชาร์จแต่ละจุด (%)
  arriveSoc: 20,    // แบตขั้นต่ำเมื่อถึงปลายทาง (%)
  chargeTo: 80,     // ชาร์จถึงเท่านี้ตามปกติ (%)
  maxCharge: 90,    // ยอมชาร์จเกิน 80% ได้ถึงเท่านี้ ถ้าช่วยตัดจุดแวะได้ 1 จุด
  carKW: 80,        // กำลังชาร์จ DC สูงสุดที่รถรับได้ (kW)
  buffer: 3,        // เผื่อเพิ่มตอนคำนวณจุดสุดท้าย (%)
  queue: true,      // เผื่อเวลารอคิวตามจำนวนหัว DC (สถานีหัวเดียวเสี่ยงต้องรอ)
};

/** ประสิทธิภาพการชาร์จ DC — ใช้แปลงไฟที่เข้าแบตเป็นไฟที่ตู้คิดเงิน */
const DC_EFF = 0.93;

/** อัตรากินไฟเฉลี่ยจากประวัติ (kWh/100km ตามไฟที่จ่ายจริง) หรือ null */
export function historyConsumption(sessions) {
  // นับเฉพาะครั้งที่มีเลขไมล์ ไม่งั้น kWh ของครั้งที่ไม่มีระยะทางจะทำให้ดูกินไฟเกินจริง
  const s = summarize(sessions.filter((x) => (sDist(x) || 0) > 0 && n(x.kwh) > 0));
  return s.kwh100 || null;
}

/** ราคาเฉลี่ยต่อ kWh ของการชาร์จ DC ที่ผ่านมา หรือ null */
export function historyDcPrice(sessions) {
  const dc = sessions.filter((s) => s.type === 'DC' && n(s.kwh) > 0);
  const s = summarize(dc);
  return s.kwh > 0 && s.cost > 0 ? s.cost / s.kwh : null;
}

/**
 * นาทีที่ใช้ชาร์จจาก from% ถึง to% — รถชาร์จเร็วช่วงแบตต่ำ แล้วช้าลงเรื่อยๆ (charging curve)
 * ใช้สัดส่วนของกำลังสูงสุดเป็นช่วงๆ ซึ่งใกล้เคียงรถส่วนใหญ่ในไทย
 */
export function chargeMinutes(from, to, powerKW, batt) {
  if (!(to > from) || !(powerKW > 0) || !(batt > 0)) return 0;
  let min = 0;
  for (let soc = Math.floor(from); soc < Math.ceil(to); soc++) {
    const lo = Math.max(soc, from);
    const hi = Math.min(soc + 1, to);
    const f = soc < 50 ? 0.85 : soc < 80 ? 0.65 : soc < 90 ? 0.35 : 0.2;
    min += (((hi - lo) / 100) * batt) / (powerKW * f) * 60;
  }
  return min;
}

const up5 = (v) => Math.ceil(v / 5) * 5;

/** เวลาที่เสียต่อการแวะ 1 ครั้ง (เข้า-ออกสถานี เสียบสาย จ่ายเงิน) — ทำให้ไม่แวะถี่เกินจำเป็น */
export const STOP_OVERHEAD_MIN = 10;
/**
 * จุด "หาสถานีแถวนี้" ตอนเติมช่วงที่ข้อมูลสถานีขาด — Open Charge Map มีข้อมูลในไทยน้อยมาก
 * (ธ.ค. 2026 ตลอดเส้นนนทบุรี–ทุ่งสง 770 กม. มีแค่ 7 แห่ง หัวหินไม่มีเลย) จึงต้องมีจุดสมมุติไว้เติม
 * ให้กำลัง 50 kW แบบตู้ทั่วไป และบวก 8 นาทีเป็นค่าหาสถานี — น้อยกว่าค่าแวะเพิ่ม 1 ครั้ง
 * จึงเลือกสถานีที่รู้จริงก่อนเมื่อจำนวนครั้งที่แวะเท่ากัน แต่ไม่ยอมแวะเพิ่มเพื่อไปสถานีที่รู้จัก
 */
export const VIRTUAL_KW = 50;
export const VIRTUAL_PENALTY_MIN = 8;

/**
 * วางแผนจุดชาร์จ — หาชุดสถานีที่ทำให้ "เวลาชาร์จรวม + เวลาแวะ" น้อยที่สุด (dynamic programming)
 *
 * ทุกจุดแวะระหว่างทางชาร์จถึง chargeTo ยกเว้นจุดสุดท้ายชาร์จแค่พอถึงปลายทาง (+ buffer, ไม่เกิน maxCharge)
 * เมื่อแบตตอนออกจากสถานีคงที่ อนาคตจึงไม่ขึ้นกับแบตตอนมาถึง ทำให้คิดทีละสถานีจากต้นไปปลายได้
 *
 * @param o.totalKm ระยะทางทั้งหมด
 * @param o.stations [{km, off, maxPowerKW, hasDC, name, …}] — km = ระยะจากต้นทางตามถนน, off = ห่างจากถนนกี่ km
 *                   ไม่ส่งมา = วางแผนแบบไม่รู้สถานี (บอกแค่ช่วงกิโลเมตรที่ควรแวะ)
 * @param o.batt ความจุแบตที่ใช้ได้ (kWh)
 * @param o.cons อัตรากินไฟ (kWh/100km)
 */
export function planTrip(o) {
  const c = { ...TRIP_DEFAULTS, ...o };
  const { totalKm, batt, cons } = c;
  if (!(totalKm > 0) || !(batt > 0) || !(cons > 0)) return { ok: false, reason: 'input', stops: [] };

  const drop = (km) => ((km * cons) / 100 / batt) * 100;   // % ที่ใช้ไปเมื่อวิ่ง km
  const pctToKm = (pct) => ((pct / 100) * batt) / (cons / 100);
  const startSoc = Math.min(100, c.startSoc);
  const maxCharge = Math.max(c.chargeTo, c.maxCharge);

  const virtual = !Array.isArray(c.stations);
  // จุดสมมุติทุก 5 กม. = "หาสถานีแถวนี้" ใช้เมื่อไม่มีข้อมูลสถานี หรือเติมช่วงที่ข้อมูลขาด (fillGaps)
  // ตอนเติมช่องว่าง ให้กำลังชาร์จแบบตู้ทั่วไป และบวกเวลาค้นหา เพื่อให้สถานีที่รู้จริงได้ก่อนเสมอถ้าใช้ได้
  const ghosts = virtual || c.fillGaps
    ? Array.from({ length: Math.floor((totalKm - 1) / 5) }, (_, i) => ({
      km: (i + 1) * 5, off: 0, hasDC: true, virtual: true,
      maxPowerKW: virtual ? c.carKW : VIRTUAL_KW,
      penalty: virtual ? 0 : VIRTUAL_PENALTY_MIN,
    }))
    : [];
  const real = virtual ? []
    // ตัดสถานีที่ OCM บอกว่าปิด/เสีย/ยังไม่เปิดออก (ไม่ทราบสถานะยังใช้ได้)
    : c.stations.filter((s) => s.hasDC && s.operational !== false && isNum(s.km) && s.km > 1 && s.km < totalKm - 1);
  const pool = [...real, ...ghosts].sort((a, b) => a.km - b.km);

  const powerOf = (s) => Math.min(s.maxPowerKW || 50, c.carKW);
  const stopCost = (s, from, to) =>
    STOP_OVERHEAD_MIN + (s.penalty || 0) + (c.queue ? queueAllowance(s) : 0) + ((s.off || 0) * 2 / 60) * 60
    + chargeMinutes(from, to, powerOf(s), batt);
  const needFinal = (s) => c.arriveSoc + drop(totalKm - s.km + (s.off || 0)) + c.buffer;

  // node 0 = ต้นทาง, node k = pool[k-1]
  const N = pool.length + 1;
  const km = (k) => (k ? pool[k - 1].km : 0);
  const departSoc = (k) => (k ? c.chargeTo - drop(pool[k - 1].off || 0) : startSoc);
  const V = new Array(N).fill(Infinity);
  const prev = new Array(N).fill(-1);
  const arr = new Array(N).fill(null);
  V[0] = 0;

  let best = { cost: Infinity, from: -1, last: null };   // last = {k, arrive, target} ถ้าจุดสุดท้ายชาร์จแบบพอดี
  const tryFinish = (cost, from, last) => {
    // เวลาเท่ากันให้เลือกแบบแวะน้อยกว่า
    if (cost < best.cost - 1e-9) best = { cost, from, last };
  };

  for (let k = 0; k < N; k++) {
    if (k > 0) {
      const s = pool[k - 1];
      for (let i = 0; i < k; i++) {
        if (!Number.isFinite(V[i])) continue;
        const arrive = departSoc(i) - drop(s.km - km(i) + (s.off || 0));
        if (arrive < c.reserve) continue;
        // ชาร์จที่นี่แล้วไปต่อ (ถึง chargeTo)
        if (arrive < c.chargeTo - 5) {
          const v = V[i] + stopCost(s, arrive, c.chargeTo);
          if (v < V[k]) { V[k] = v; prev[k] = i; arr[k] = arrive; }
        }
        // ชาร์จที่นี่เป็นจุดสุดท้าย แค่พอถึงปลายทาง
        const nf = needFinal(s);
        if (nf <= maxCharge) {
          const target = Math.min(100, Math.max(up5(nf), arrive));
          tryFinish(V[i] + stopCost(s, arrive, target), i, { k, arrive, target });
        }
      }
    }
    // จากจุดนี้ไปถึงปลายทางได้เลยไหม
    if (Number.isFinite(V[k]) && departSoc(k) - drop(totalKm - km(k)) >= c.arriveSoc) tryFinish(V[k], k, null);
  }

  // ---------- สร้างรายการจุดแวะ ----------
  const stops = [];
  const pushStop = (k, arrive, target, fromKm) => {
    const s = pool[k - 1];
    const kwhGrid = (((target - arrive) / 100) * batt) / DC_EFF;
    stops.unshift({
      station: s,
      km: s.km,
      legKm: s.km - fromKm,
      arriveSoc: arrive,
      departSoc: target,
      kwh: kwhGrid,
      minutes: chargeMinutes(arrive, target, powerOf(s), batt),
      power: powerOf(s),
      queueMin: c.queue ? queueAllowance(s) : 0,
      cost: c.price > 0 ? kwhGrid * c.price : null,
    });
  };

  const ok = Number.isFinite(best.cost);
  let gap = null;
  let tailKm = 0;
  let arriveEnd = null;
  if (ok) {
    let k = best.from;
    if (best.last) {
      pushStop(best.last.k, best.last.arrive, best.last.target, km(k));
      tailKm = totalKm - pool[best.last.k - 1].km;
      arriveEnd = best.last.target - drop(tailKm + (pool[best.last.k - 1].off || 0));
    } else {
      tailKm = totalKm - km(k);
      arriveEnd = departSoc(k) - drop(tailKm);
    }
    while (k > 0) {
      const p = prev[k];
      pushStop(k, arr[k], c.chargeTo, km(p));
      k = p;
    }
  } else {
    // ไปไม่ถึง — บอกช่วงที่ขาดสถานี: จุดไกลสุดที่ไปถึงได้ → ระยะที่วิ่งต่อได้จากตรงนั้น
    let far = 0;
    for (let k = 0; k < N; k++) if (Number.isFinite(V[k]) && km(k) >= km(far)) far = k;
    gap = { gapFrom: km(far), reachKm: km(far) + pctToKm(departSoc(far) - c.reserve), soc: departSoc(far) };
    let k = far;
    while (k > 0) { pushStop(k, arr[k], c.chargeTo, km(prev[k])); k = prev[k]; }
  }

  const tot = stops.reduce(
    (a, s) => ({ minutes: a.minutes + s.minutes, kwh: a.kwh + s.kwh, cost: a.cost + (s.cost || 0) }),
    { minutes: 0, kwh: 0, cost: 0 }
  );
  return {
    ok,
    virtual,
    reason: ok ? null : 'gap',
    gap,
    stops,
    arriveSoc: arriveEnd,
    fullRangeKm: pctToKm(100),
    lastLegKm: ok ? tailKm : null,
    tripKwh: (totalKm * cons) / 100,
    chargeMinutes: tot.minutes,
    chargeKwh: tot.kwh,
    chargeCost: c.price > 0 ? tot.cost : null,
  };
}
