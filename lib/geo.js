/**
 * เรขาคณิตของเส้นทาง — ฟังก์ชันล้วน ใช้ได้ทั้งฝั่ง server และเบราว์เซอร์
 * พิกัดเป็น [lat, lng] เสมอ ระยะทางเป็นกิโลเมตร
 */

const R = 6371;
const rad = (d) => (d * Math.PI) / 180;

/** ระยะทางเส้นตรงบนผิวโลกระหว่าง 2 จุด (km) */
export function haversine(a, b) {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** ถอด Google Encoded Polyline (precision 5 ตามที่ OSRM ส่งมา) → [[lat, lng], …] */
export function decodePolyline(str, precision = 5) {
  const f = 10 ** precision;
  const out = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0;
      let result = 0;
      let b;
      do {
        b = str.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lng += d;
    }
    out.push([lat / f, lng / f]);
  }
  return out;
}

/** ระยะสะสมของแต่ละจุดจากต้นทาง (km) */
export function cumulative(path) {
  const acc = [0];
  for (let k = 1; k < path.length; k++) acc.push(acc[k - 1] + haversine(path[k - 1], path[k]));
  return acc;
}

/** ย่อเส้นทางให้เหลือจุดห่างกันอย่างน้อย stepKm (เก็บจุดสุดท้ายไว้เสมอ) */
export function thin(path, acc, stepKm) {
  const pts = [];
  const km = [];
  let last = -Infinity;
  path.forEach((p, k) => {
    if (acc[k] - last >= stepKm || k === path.length - 1) {
      pts.push(p);
      km.push(acc[k]);
      last = acc[k];
    }
  });
  return { pts, km };
}

/**
 * หาตำแหน่งของจุดบนเส้นทาง — คืน { km: ระยะจากต้นทางตามถนน, off: ห่างจากเส้นทางกี่ km }
 * ใช้การฉายลงส่วนของเส้นแบบระนาบ (equirectangular) ซึ่งแม่นพอในระยะไม่กี่กิโลเมตร
 */
export function locateOnRoute(pt, path, acc) {
  let best = { km: 0, off: Infinity };
  const kx = Math.cos(rad(pt[0])) * 111.32;
  const ky = 110.57;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1];
    const b = path[k];
    const ax = (a[1] - pt[1]) * kx;
    const ay = (a[0] - pt[0]) * ky;
    const bx = (b[1] - pt[1]) * kx;
    const by = (b[0] - pt[0]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const L2 = dx * dx + dy * dy;
    let t = L2 > 0 ? -(ax * dx + ay * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const off = Math.sqrt(px * px + py * py);
    if (off < best.off) best = { km: acc[k - 1] + t * (acc[k] - acc[k - 1]), off };
  }
  return best;
}
