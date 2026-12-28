/**
 * ผู้ให้บริการสถานีชาร์จในไทย → แอปที่เช็กสถานะสด (ว่าง/มีคนใช้) ได้
 *
 * Open Charge Map ไม่มีสถานะสดว่าตู้ว่างหรือไม่ ข้อมูลนั้นอยู่ในแอปของผู้ให้บริการเท่านั้น
 * และไม่มี API สาธารณะ จึงทำได้แค่พาไปเปิดแอปของเจ้านั้น
 *
 * ios / android = ลิงก์ร้านค้าที่ตรวจแล้ว (ธ.ค. 2026) · ไม่มี = เปิดหน้าค้นหาในร้านค้าแทน
 */
export const OPERATOR_APPS = [
  {
    key: 'ptt', app: 'EV Station PluZ', match: /ptt|pluz|ev station pluz|ปตท/i,
    ios: 'https://apps.apple.com/th/app/ev-station/id1519738293',
    android: 'https://play.google.com/store/apps/details?id=com.pttor.evstation',
  },
  {
    key: 'pea', app: 'PEA VOLTA', match: /\bpea\b|volta|กฟภ/i,
    ios: 'https://apps.apple.com/th/app/pea-volta/id1503297093',
    android: 'https://play.google.com/store/apps/details?id=com.pea.peavolta',
  },
  {
    key: 'egat', app: 'EleXA', match: /elex|egat|กฟผ/i,
    ios: 'https://apps.apple.com/th/app/elexa/id1557651291',
  },
  { key: 'ea', app: 'EA Anywhere', match: /ea anywhere|energy absolute/i },
  { key: 'mea', app: 'MEA EV', match: /\bmea\b|กฟน/i },
  { key: 'altervim', app: 'Altervim', match: /altervim/i },
  { key: 'sharge', app: 'Sharge', match: /sharge/i },
  { key: 'evolt', app: 'EVOLT', match: /evolt/i },
  { key: 'onion', app: 'Onion EV', match: /onion/i },
  { key: 'tesla', app: 'Tesla', match: /tesla|supercharger/i },
];

const platform = () => {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
};

/** แอปของสถานีนี้ { app, url } หรือ null ถ้าไม่รู้จักผู้ให้บริการ */
export function operatorApp(station) {
  const hay = [station?.operator, station?.name].filter(Boolean).join(' ');
  if (!hay) return null;
  const op = OPERATOR_APPS.find((o) => o.match.test(hay));
  if (!op) return null;
  const p = platform();
  const q = encodeURIComponent(op.app);
  let url;
  if (p === 'ios') url = op.ios || `https://www.google.com/search?q=${q}+app+store`;
  else if (p === 'android') url = op.android || `https://play.google.com/store/search?q=${q}&c=apps`;
  else url = op.android || op.ios || `https://www.google.com/search?q=${q}+app`;
  return { app: op.app, url };
}

/** ป้ายสถานะจาก OCM: { text, tone } — tone ok / bad / unknown */
export function stationStatus(s) {
  if (s?.operational === true) return { text: 'เปิดใช้งาน', tone: 'ok' };
  if (s?.operational === false) {
    const t = String(s.status || '').toLowerCase();
    if (t.includes('planned') || t.includes('construction')) return { text: 'ยังไม่เปิด', tone: 'bad' };
    if (t.includes('removed') || t.includes('decommission')) return { text: 'ยกเลิกแล้ว', tone: 'bad' };
    return { text: 'ปิดชั่วคราว / เสีย', tone: 'bad' };
  }
  return { text: 'ไม่ทราบสถานะ', tone: 'unknown' };
}

/** เวลารอคิวที่ควรเผื่อ (นาที) ตามจำนวนหัว DC — ใช้ให้ตัววางแผนเลือกสถานีที่มีหลายหัวก่อน */
export function queueAllowance(s) {
  if (s?.virtual) return 0;
  const n = Number(s?.dcPoints) || 0;
  if (n >= 4) return 0;
  if (n >= 2) return 4;
  if (n === 1) return 10;
  return 6;   // ไม่รู้จำนวนหัว
}
