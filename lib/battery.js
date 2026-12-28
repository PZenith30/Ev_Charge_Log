/**
 * สุขภาพแบตเตอรี่ (SOH) โดยประมาณจากประวัติการชาร์จ
 *
 * หลักคิด: ถ้าชาร์จจาก 20% ไป 80% แล้วใช้ไฟ 33 kWh แปลว่า 60% ของแบต ≈ 33 kWh × ประสิทธิภาพการชาร์จ
 * → ความจุทั้งก้อน ≈ 33 × 0.93 ÷ 0.60
 *
 * - kWh ที่บันทึกคือไฟที่ออกจากตู้ชาร์จ ซึ่งรวมความสูญเสียระหว่างทางแล้ว จึงต้องหักออกก่อน
 *   (DC สูญเสียน้อยกว่า AC เพราะแปลงไฟที่ตู้ ไม่ใช่ที่ on-board charger ของรถ)
 * - ใช้เฉพาะครั้งที่ SOC เพิ่มขึ้นมากพอ เพราะ SOC บนหน้าจอปัดเป็นจำนวนเต็ม
 *   ชาร์จ 10% แล้วคลาดไป 1% ความจุที่ได้ก็เพี้ยนไป 10% แล้ว
 * - ตัดค่าที่หลุดกรอบออก (ต่ำกว่า 60% หรือเกิน 125% ของสเปก) ซึ่งมักมาจากกรอกผิด
 */
import { isNum, n } from './format';

/** SOC ต้องเพิ่มอย่างน้อยเท่านี้ (%) จึงจะนำมาคำนวณ */
export const MIN_SOC_SPAN = 30;
/** ประสิทธิภาพการชาร์จ (ไฟที่เข้าแบตจริง ÷ ไฟที่ตู้คิดเงิน) */
export const CHARGE_EFF = { DC: 0.93, AC: 0.88 };

/** ความจุโดยประมาณจากการชาร์จ 1 ครั้ง (kWh) หรือ null ถ้าข้อมูลไม่พอ */
export function sessionCapacity(s, spec) {
  if (!isNum(s.socBefore) || !isNum(s.socAfter) || !(n(s.kwh) > 0)) return null;
  const span = Number(s.socAfter) - Number(s.socBefore);
  if (span < MIN_SOC_SPAN) return null;
  const eff = CHARGE_EFF[s.type === 'DC' ? 'DC' : 'AC'];
  const cap = (n(s.kwh) * eff) / (span / 100);
  if (spec > 0 && (cap < spec * 0.6 || cap > spec * 1.25)) return null;
  return cap;
}

const median = (arr) => {
  if (!arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/** แนวโน้มเชิงเส้น (least squares) — คืนความชันเป็น kWh ต่อปี */
function slopePerYear(points) {
  const xs = points.map((p) => new Date(p.date + 'T00:00:00').getTime() / (365.25 * 864e5));
  const ys = points.map((p) => p.cap);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return den > 0 ? num / den : null;
}

/**
 * สรุปสุขภาพแบตเตอรี่ของรถ 1 คัน
 * @param sessions รายการชาร์จของรถคันนี้
 * @param spec ความจุตามสเปก (kWh)
 */
export function batteryHealth(sessions, spec) {
  const points = sessions
    .map((s) => ({ s, cap: sessionCapacity(s, spec) }))
    .filter((x) => x.cap !== null && x.s.date)
    .map((x) => ({
      date: x.s.date,
      cap: x.cap,
      span: Number(x.s.socAfter) - Number(x.s.socBefore),
      type: x.s.type === 'DC' ? 'DC' : 'AC',
      kwh: n(x.s.kwh),
      id: x.s.id,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const out = { points, spec: spec > 0 ? spec : null, current: null, first: null, soh: null, perYear: null, days: 0 };
  if (!points.length) return out;

  // ค่า "ตอนนี้" = มัธยฐานของ 5 ครั้งล่าสุด กันครั้งเดียวที่เพี้ยนทำให้ตัวเลขกระโดด
  out.current = median(points.slice(-5).map((p) => p.cap));
  out.first = median(points.slice(0, 5).map((p) => p.cap));
  if (out.spec) out.soh = Math.min(100, (out.current / out.spec) * 100);

  const t0 = new Date(points[0].date + 'T00:00:00');
  const t1 = new Date(points[points.length - 1].date + 'T00:00:00');
  out.days = Math.round((t1 - t0) / 864e5);
  // ต้องมีข้อมูลนานพอและหลายจุดก่อน ไม่งั้นความชันเป็นแค่สัญญาณรบกวน
  if (points.length >= 6 && out.days >= 120) out.perYear = slopePerYear(points);
  return out;
}

/** คำอธิบายระดับสุขภาพแบต */
export function sohLevel(soh) {
  if (!Number.isFinite(soh)) return null;
  if (soh >= 95) return { tone: 'accent', text: 'ดีมาก — ใกล้เคียงของใหม่' };
  if (soh >= 85) return { tone: 'accent', text: 'ดี — เสื่อมตามอายุการใช้งานปกติ' };
  if (soh >= 75) return { tone: 'warn', text: 'เริ่มเสื่อม — ควรตรวจที่ศูนย์บริการ' };
  return { tone: 'danger', text: 'เสื่อมมาก — ตรวจสอบเงื่อนไขรับประกันแบตเตอรี่' };
}
