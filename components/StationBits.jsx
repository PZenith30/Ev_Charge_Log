'use client';
/** ชิ้นส่วนที่ใช้ร่วมกันระหว่างหน้าสถานีชาร์จและหน้าวางแผนเดินทาง */
import Icon from '@/components/Icon';
import { operatorApp, stationStatus } from '@/lib/operators';
import { thDate } from '@/lib/format';

const TONE = { ok: 'pill-ok', bad: 'pill-danger', unknown: 'pill-mute' };

/** ป้ายสถานะจาก Open Charge Map (ข้อมูลที่ผู้ใช้ช่วยกันอัปเดต ไม่ใช่สถานะสด) */
export function StatusPill({ station }) {
  const st = stationStatus(station);
  const when = station?.statusUpdated ? String(station.statusUpdated).slice(0, 10) : null;
  return (
    <span className={`pill ${TONE[st.tone]}`}
      title={`สถานะจาก Open Charge Map${when ? ` · อัปเดต ${thDate(when)}` : ''} — ไม่ใช่สถานะสดว่าตู้ว่างหรือไม่`}>
      {st.text}
    </span>
  );
}

/** ปุ่มเปิดแอปผู้ให้บริการเพื่อเช็กว่าตู้ว่างหรือไม่ — แสดงเฉพาะเมื่อรู้จักผู้ให้บริการ */
export function AppCheckButton({ station, t = (s) => s }) {
  const app = operatorApp(station);
  if (!app) return null;
  return (
    <a className="btn btn-sm" href={app.url} target="_blank" rel="noopener noreferrer"
      title={`เช็กสถานะว่าง/เต็มแบบสดในแอป ${app.app}`}>
      <Icon name="bolt" />{t('เช็กว่าง/เต็มใน')} {app.app}
    </a>
  );
}
