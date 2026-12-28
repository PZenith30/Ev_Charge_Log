/**
 * เส้นทาง + สถานีชาร์จ DC ตามเส้นทาง สำหรับหน้าวางแผนเดินทาง
 *
 *  1. ขอเส้นทางขับรถจาก OSRM (เซิร์ฟเวอร์สาธิตของ project-osrm.org ฟรี ไม่ต้องใช้คีย์ ข้อมูลถนนจาก OpenStreetMap)
 *  2. เดินตามเส้นทางทุก ~45 กม. แล้วค้นสถานีจาก Open Charge Map รอบจุดนั้น
 *  3. ฉายสถานีลงบนเส้นทาง เก็บเฉพาะที่มีหัว DC และห่างถนนไม่เกิน 3 กม.
 *     ได้ km = ระยะจากต้นทางตามถนน ซึ่งหน้าเว็ปเอาไปคำนวณจุดแวะต่อ
 *
 * ทำฝั่ง server เพราะคีย์ OCM ต้องไม่หลุดไปกับหน้าเว็ป และแคชที่ CDN ได้ (เส้นทางเดิมไม่ต้องค้นซ้ำ)
 */
import { ocmNear, num } from '@/lib/ocm';
import { cumulative, decodePolyline, locateOnRoute, thin } from '@/lib/geo';

const OSRM = 'https://router.project-osrm.org/route/v1/driving';
const UA = 'EV-Charge-Log/1.0 (personal EV charging tracker)';
const SAMPLE_KM = 45;
const SEARCH_RADIUS_KM = 30;
const MAX_OFF_ROUTE_KM = 3;
const MAX_TRIP_KM = 2500;

function parsePoint(v) {
  const [a, b] = String(v || '').split(',').map(num);
  if (a === null || b === null || a === undefined || b === undefined) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return [a, b];
}

/** รันงานทีละ limit ชิ้น ไม่ยิง OCM พร้อมกันทีเดียวหลายสิบครั้ง */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function GET(request) {
  const sp = new URL(request.url).searchParams;
  const from = parsePoint(sp.get('from'));
  const to = parsePoint(sp.get('to'));
  if (!from || !to) return Response.json({ error: 'พิกัดต้นทางหรือปลายทางไม่ถูกต้อง' }, { status: 400 });

  // ---------- 1. เส้นทาง ----------
  let route;
  try {
    const url = `${OSRM}/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=polyline&alternatives=false&steps=false`;
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.code !== 'Ok' || !data.routes?.length) {
      return Response.json(
        { error: data.code === 'NoRoute' ? 'หาเส้นทางขับรถระหว่าง 2 จุดนี้ไม่ได้' : `หาเส้นทางไม่สำเร็จ (${data.code || res.status})` },
        { status: 502 }
      );
    }
    route = data.routes[0];
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return Response.json({ error: timedOut ? 'บริการหาเส้นทางตอบช้าเกินไป ลองใหม่อีกครั้ง' : 'เชื่อมต่อบริการหาเส้นทางไม่ได้' }, { status: 504 });
  }

  const distanceKm = route.distance / 1000;
  if (distanceKm > MAX_TRIP_KM) {
    return Response.json({ error: `เส้นทางยาว ${Math.round(distanceKm)} กม. เกินที่รองรับ (${MAX_TRIP_KM} กม.)` }, { status: 400 });
  }
  const full = decodePolyline(route.geometry);
  const fullAcc = cumulative(full);
  // ใช้จุดห่างกัน ~300 ม. ตอนฉายสถานี แม่นพอแต่ไม่ต้องวนทุกจุดของเส้นทาง
  const fine = thin(full, fullAcc, 0.3);
  // OSRM คิดระยะตามถนน ส่วน haversine ของเส้นที่ย่อแล้วจะสั้นกว่าเล็กน้อย ปรับให้ตรงกัน
  const scale = fine.km[fine.km.length - 1] > 0 ? distanceKm / fine.km[fine.km.length - 1] : 1;
  const base = {
    distanceKm,
    durationSec: route.duration,
    from,
    to,
    // เส้นทางย่อ (~2 กม./จุด) เผื่อหน้าเว็ปใช้วาดภาพหรือทำลิงก์
    path: thin(full, fullAcc, 2).pts.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]),
    attribution: 'เส้นทางจาก OSRM / OpenStreetMap',
  };

  // ---------- 2. สถานีตามเส้นทาง ----------
  const key = process.env.OPENCHARGEMAP_API_KEY;
  if (!key) {
    return Response.json({ ...base, stations: null, stationsError: 'ยังไม่ได้ตั้งค่า OPENCHARGEMAP_API_KEY — แสดงเฉพาะช่วงกิโลเมตรที่ควรแวะ' });
  }

  const samples = thin(full, fullAcc, SAMPLE_KM).pts;
  let failed = 0;
  const lists = await pool(samples, 4, async ([lat, lng]) => {
    try {
      const r = await ocmNear({ lat, lng, distance: SEARCH_RADIUS_KM, max: 200, key, timeout: 12000 });
      if (!r.ok) failed++;
      return r.stations;
    } catch {
      failed++;
      return [];
    }
  });

  const seen = new Set();
  const stations = [];
  for (const s of lists.flat()) {
    const id = s.id ?? `${s.lat},${s.lng}`;
    if (seen.has(id) || !s.hasDC) continue;
    seen.add(id);
    const at = locateOnRoute([s.lat, s.lng], fine.pts, fine.km);
    if (at.off > MAX_OFF_ROUTE_KM) continue;
    const { distanceKm: _ignore, ...rest } = s;
    stations.push({ ...rest, km: Math.round(at.km * scale * 10) / 10, off: Math.round(at.off * 10) / 10 });
  }
  stations.sort((a, b) => a.km - b.km);

  return Response.json(
    {
      ...base,
      stations: failed === samples.length ? null : stations,
      stationsError: failed === samples.length ? 'ค้นสถานีจาก Open Charge Map ไม่สำเร็จ — แสดงเฉพาะช่วงกิโลเมตรที่ควรแวะ'
        : failed ? `ค้นสถานีบางช่วงไม่สำเร็จ (${failed} จาก ${samples.length} ช่วง) อาจมีสถานีที่ไม่แสดง` : null,
      attribution: `${base.attribution} · ข้อมูลสถานีจาก Open Charge Map (CC BY-SA)`,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } }
  );
}
