'use client';
/**
 * แผนเส้นทางที่บันทึกไว้ — ใช้ในหน้าวางแผนเดินทาง
 *
 * เก็บผลตอนบันทึกไว้ทั้งชุด (จุดแวะ ชื่อสถานี % เวลา ค่าไฟ) จึงเปิดดูย้อนหลังได้ทันทีโดยไม่ต้องคำนวณใหม่
 * ปุ่ม "คำนวณใหม่" ใช้ต้นทาง ปลายทาง และค่าเดิม แต่ค้นเส้นทางและสถานีล่าสุดอีกครั้ง
 */
import { useState } from 'react';
import { useStore } from '@/components/store';
import { CollapsibleCard, Field, Modal } from '@/components/ui';
import Icon from '@/components/Icon';
import { fmt0, money0, thDate, todayISO } from '@/lib/format';

const hm = (min) => {
  const m = Math.round(min || 0);
  const h = Math.floor(m / 60);
  return h ? `${h} ชม. ${m % 60} นาที` : `${m} นาที`;
};
const mapsPoint = (s) => `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;
const mapsSearchNear = (s) =>
  `https://www.google.com/maps/search/${encodeURIComponent('สถานีชาร์จรถยนต์ไฟฟ้า')}/@${s.lat},${s.lng},12z`;

/** หน้าต่างตั้งชื่อก่อนบันทึก */
export function SaveTripModal({ defaults, existing, onSave, onClose }) {
  const { t } = useStore();
  const [name, setName] = useState(defaults.name || '');
  const [tripDate, setTripDate] = useState(defaults.tripDate || '');
  const [note, setNote] = useState(defaults.note || '');
  const [busy, setBusy] = useState(false);

  async function go(asNew) {
    setBusy(true);
    try {
      await onSave({ name: name.trim() || defaults.name, tripDate, note: note.trim(), asNew });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="บันทึกแผนเส้นทาง"
      onClose={onClose}
      onSubmit={() => go(!existing)}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('ยกเลิก')}</button>
          {existing ? (
            <button type="button" className="btn" disabled={busy} onClick={() => go(true)}>{t('บันทึกเป็นแผนใหม่')}</button>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Icon name="check" />{existing ? t('บันทึกทับแผนเดิม') : t('บันทึก')}
          </button>
        </>
      }
    >
      <Field label={t('ชื่อแผน')}>
        <input type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={defaults.name} />
      </Field>
      <Field label={t('วันที่จะเดินทาง')} help="ไม่บังคับ" style={{ marginTop: 12 }}>
        <input type="date" value={tripDate} min={existing ? undefined : todayISO()} onChange={(e) => setTripDate(e.target.value)} />
      </Field>
      <Field label={t('บันทึกเพิ่มเติม')} help="เช่น แวะกินข้าวที่ไหน จองที่พัก" style={{ marginTop: 12 }}>
        <textarea rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {existing ? (
        <p className="sm faint mt">แผนนี้เปิดมาจาก &quot;{existing.name}&quot; — เลือกบันทึกทับ หรือเก็บเป็นแผนใหม่แยกไว้</p>
      ) : null}
    </Modal>
  );
}

/** รายละเอียดแผนที่บันทึกไว้ (ภาพ ณ ตอนบันทึก) */
function TripDetail({ trip }) {
  const p = trip.plan || {};
  const stops = p.stops || [];
  return (
    <div className="saved-trip-detail">
      <div className="sm" style={{ lineHeight: 1.8 }}>
        <div>● ออกเดินทาง · {trip.from?.name} · แบต {fmt0(p.startSoc ?? trip.params?.startSoc ?? 100)}%</div>
        {stops.map((s, i) => (
          <div key={i}>
            <b>{i + 1}.</b> กม. {fmt0(s.km)} ·{' '}
            {s.virtual ? `หาสถานีแถว${s.town ? ` ${s.town}` : 'นี้'}` : s.name}
            {' '}· {fmt0(s.arriveSoc)}% → {fmt0(s.departSoc)}% · ~{hm(s.minutes)}
            {Number.isFinite(s.cost) ? ` · ≈ ${money0(s.cost)}` : ''}
            {Number.isFinite(s.lat) ? (
              <>
                {' '}·{' '}
                <a href={s.virtual ? mapsSearchNear(s) : mapsPoint(s)} target="_blank" rel="noopener noreferrer">
                  {s.virtual ? 'ค้นสถานีแถวนี้' : 'แผนที่'}
                </a>
              </>
            ) : null}
          </div>
        ))}
        <div>★ ถึง {trip.to?.name}{Number.isFinite(p.arriveSoc) ? ` · เหลือแบต ~${fmt0(p.arriveSoc)}%` : ''}</div>
      </div>
      {trip.note ? <p className="sm mt" style={{ whiteSpace: 'pre-wrap' }}>📝 {trip.note}</p> : null}
      <p className="sm faint mt">
        คำนวณเมื่อ {thDate((trip.createdAt || '').slice(0, 10))} ที่ {fmt0(p.batt)} kWh · {p.cons ? p.cons.toFixed(1) : '—'} kWh/100km
        · สถานีและสถานะอาจเปลี่ยนแล้ว กด &quot;คำนวณใหม่&quot; เพื่อใช้ข้อมูลล่าสุด
      </p>
    </div>
  );
}

/** รายการแผนที่บันทึกไว้ */
export function SavedTripList({ trips, loading, error, activeId, onRecalc, onDelete }) {
  const { carName, confirm, t } = useStore();
  const [openId, setOpenId] = useState(null);

  if (!loading && !error && !trips.length) return null;

  return (
    <CollapsibleCard id="saved-trips" title={t('แผนเส้นทางที่บันทึกไว้')}
      hint={loading ? "กำลังโหลด…" : `${fmt0(trips.length)} แผน`} className="saved-trips">
      <div className="card-body">
        {error ? (
          <div className="alert warn"><Icon name="alert" /><div className="t2" style={{ marginTop: 0 }}>{error}</div></div>
        ) : null}
        <div className="station-list trip-list">
          {trips.map((tr) => {
            const p = tr.plan || {};
            const open = openId === tr.id;
            return (
              <div key={tr.id} className={`station-row${activeId === tr.id ? ' is-active' : ''}`} style={{ flexWrap: 'wrap' }}>
                <span className="station-pin" style={{ background: 'var(--purple)' }}><Icon name="road" /></span>
                <div className="body">
                  <div className="t1">{tr.name || `${tr.from?.name} → ${tr.to?.name}`}</div>
                  <div className="t2">
                    {tr.tripDate ? `เดินทาง ${thDate(tr.tripDate)} · ` : ''}
                    {fmt0(p.distanceKm)} km · แวะชาร์จ {fmt0((p.stops || []).length)} ครั้ง · ชาร์จรวม {hm(p.chargeMinutes)}
                    {Number.isFinite(p.chargeCost) ? ` · ≈ ${money0(p.chargeCost)}` : ''}
                  </div>
                  <div className="t3">
                    {tr.carId ? <span>{carName(tr.carId)}</span> : null}
                    <span>{tr.carId ? '· ' : ''}บันทึก {thDate((tr.createdAt || '').slice(0, 10))}</span>
                  </div>
                </div>
                <div className="r" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-sm" onClick={() => setOpenId(open ? null : tr.id)}>
                    <Icon name="list" />{open ? t('ซ่อน') : t('ดูแผน')}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => onRecalc(tr)}>
                    <Icon name="refresh" />{t('คำนวณใหม่')}
                  </button>
                  {p.mapsTrip ? (
                    <a className="btn btn-sm" href={p.mapsTrip} target="_blank" rel="noopener noreferrer"><Icon name="map-pin" />Maps</a>
                  ) : null}
                  <button type="button" className="btn btn-sm btn-ghost btn-danger" aria-label={t('ลบ')}
                    onClick={() => confirm('ลบแผนเส้นทาง', `ลบ "${tr.name}" ใช่ไหม`, () => onDelete(tr))}>
                    <Icon name="trash" />
                  </button>
                </div>
                {open ? <div style={{ flexBasis: '100%' }}><TripDetail trip={tr} /></div> : null}
              </div>
            );
          })}
        </div>
      </div>
    </CollapsibleCard>
  );
}
