/**
 * ตัวช่วยฝั่ง server สำหรับ Open Charge Map — ใช้ร่วมกันระหว่าง /api/stations และ /api/trip
 * ข้อมูลจาก Open Charge Map ใช้สัญญาอนุญาต CC BY-SA — หน้าเว็ปต้องแสดงเครดิต
 */
export const OCM_ENDPOINT = 'https://api.openchargemap.io/v3/poi';

export const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** ย่อข้อมูลดิบของ OCM ให้เหลือเฉพาะที่หน้าเว็ปใช้จริง */
export function normalize(poi) {
  const addr = poi?.AddressInfo || {};
  const connections = (poi?.Connections || [])
    .map((c) => ({
      type: c?.ConnectionType?.Title || null,
      current: c?.CurrentType?.Title || null,     // AC (Single-Phase) / DC ฯลฯ
      powerKW: num(c?.PowerKW),
      quantity: num(c?.Quantity) || 1,
    }))
    .filter((c) => c.type || c.powerKW);

  const powers = connections.map((c) => c.powerKW).filter((p) => p !== null);
  const currents = connections.map((c) => (c.current || '').toUpperCase());

  return {
    id: poi?.ID ?? null,
    name: addr.Title || 'ไม่ทราบชื่อสถานี',
    operator: poi?.OperatorInfo?.Title || null,
    address: [addr.AddressLine1, addr.Town, addr.StateOrProvince].filter(Boolean).join(' '),
    town: addr.Town || null,
    lat: num(addr.Latitude),
    lng: num(addr.Longitude),
    distanceKm: num(addr.Distance),
    connections,
    maxPowerKW: powers.length ? Math.max(...powers) : null,
    pointCount: connections.reduce((a, c) => a + (c.quantity || 1), 0),
    // จำนวนหัว DC — ใช้เดาโอกาสต้องรอคิว (หัวเดียวมีคนใช้อยู่ก็ต้องรอ)
    dcPoints: connections
      .filter((c) => (c.current || '').toUpperCase().startsWith('DC') || (c.powerKW || 0) >= 40)
      .reduce((a, c) => a + (c.quantity || 1), 0),
    hasDC: currents.some((c) => c.startsWith('DC')),
    hasAC: currents.some((c) => c.startsWith('AC')),
    usageCost: poi?.UsageCost || null,
    status: poi?.StatusType?.Title || null,
    // true = เปิดใช้งาน, false = ปิด/เสีย/ยังไม่เปิด, null = ไม่ทราบ
    // มาจากผู้ใช้ OCM ช่วยกันอัปเดต ไม่ใช่สถานะสดว่าตู้ว่างหรือไม่
    operational: typeof poi?.StatusType?.IsOperational === 'boolean' ? poi.StatusType.IsOperational : null,
    statusUpdated: poi?.DateLastStatusUpdate || poi?.DateLastVerified || null,
    ocmUrl: poi?.ID ? `https://openchargemap.org/site/poi/details/${poi.ID}` : null,
  };
}

/** ค้น OCM รอบพิกัด — คืน { ok, status, stations } (stations ย่อแล้ว) */
export async function ocmNear({ lat, lng, distance, max, key, timeout = 12000 }) {
  const url = new URL(OCM_ENDPOINT);
  url.searchParams.set('output', 'json');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('distance', String(distance));
  url.searchParams.set('distanceunit', 'KM');
  url.searchParams.set('maxresults', String(max));
  url.searchParams.set('key', key);
  const res = await fetch(url, {
    headers: { 'X-API-Key': key, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) return { ok: false, status: res.status, stations: [] };
  const raw = await res.json();
  const stations = (Array.isArray(raw) ? raw : [])
    .map(normalize)
    .filter((s) => s.lat !== null && s.lng !== null);
  return { ok: true, status: res.status, stations };
}
