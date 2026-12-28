'use client';
/** ชิ้นส่วนที่ใช้ร่วมกันระหว่างแดชบอร์ดกับหน้าประวัติ — แถวรายการชาร์จ, รายละเอียด, แถบแจ้งเตือน */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ALERT_TYPES } from '@/lib/data';
import { fmt, fmt0, fmt1, fmtDist, fmtDuration, money0, money, thDate, n, isNum } from '@/lib/format';
import { sBahtKm, sDashReading, sDist, sEff, sEff100, sKwh100, sPricePerKwh, sRangeGain, sSoc, sTotal, sVat, sPreVat, sRefund, vatMode, payLabel, pendingRefunds } from '@/lib/calc';
import { imgMany } from '@/lib/storage';
import Icon from './Icon';
import { Modal } from './ui';
import { useStore } from './store';

/** ป้ายสั้นในแถวประวัติ: เงินที่ยังรอคืนจากบัตร */
function refundTag(s) {
  const r = sRefund(s);
  if (!r || r.done) return null;
  return `${r.overdue ? "⚠️ " : ""}รอคืน ${money(r.amount)}`;
}

export function SessionRow({ session: s, onClick }) {
  const dist = sDist(s);
  const eff = sEff(s);
  const col = s.type === 'DC' ? 'dc' : 'ac';
  const detail = [
    thDate(s.date) + (s.time ? ` · ${s.time} น.` : ''),
    `${fmt1(n(s.kwh))} kWh`,
    dist !== null ? `${fmtDist(dist)} km` : null,
    eff !== null ? `${fmt(eff, 2)} km/kWh` : null,
    refundTag(s),
  ].filter(Boolean).join(' · ');

  return (
    <button type="button" className="row-item" onClick={onClick}>
      <div className="ic" style={{ background: `var(--${col}-soft)`, color: `var(--${col})` }}>
        {s.type === 'DC' ? 'DC' : 'AC'}
      </div>
      <div className="body">
        <div className="t1">{s.station || (s.type === 'DC' ? 'ชาร์จเร็ว DC' : 'ชาร์จ AC')}</div>
        <div className="t2">{detail}</div>
      </div>
      <div className="r">
        <div className="a">{money0(sTotal(s))}</div>
        <div className="b">{sPricePerKwh(s) !== null ? `${fmt(sPricePerKwh(s), 2)} ฿/kWh` : '—'}</div>
      </div>
    </button>
  );
}

export function AlertBanner({ item }) {
  const meta = ALERT_TYPES[item.type] || ALERT_TYPES.other;
  const cls = item.level === 'overdue' ? 'danger' : item.level === 'soon' ? 'warn' : '';
  const when =
    item.days < 0 ? `เลยกำหนดมาแล้ว ${Math.abs(item.days)} วัน`
    : item.days === 0 ? 'ครบกำหนดวันนี้'
    : `อีก ${item.days} วัน`;
  return (
    <div className={`alert ${cls}`.trim()}>
      <Icon name={item.level === 'ok' ? 'check' : 'alert'} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t1">{item.title || meta.label} — {meta.label}</div>
        <div className="t2">{thDate(item.due, 'long')} · {when}</div>
      </div>
    </div>
  );
}

/** ชนิดค่าใช้จ่ายหนึ่งชนิดที่ใช้เกินงบของตัวเอง */
export function BudgetTypeBanner({ row }) {
  const { t } = useStore();
  return (
    <div className="alert warn">
      <Icon name={row.icon} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t1">{t('{name} เกินงบที่ตั้งไว้', { name: t(row.label) })}</div>
        <div className="t2">
          เฉลี่ย {money0(row.avg)} / เดือน · งบ {money0(row.budget)} · เกิน {money0(row.avg - row.budget)}
        </div>
      </div>
    </div>
  );
}

export function BudgetBanner({ over, budget, avg }) {
  const { t } = useStore();
  if (over) {
    return (
      <div className="alert danger">
        <Icon name="alert" />
        <div>
          <div className="t1">{t('ค่าใช้จ่ายรวมเฉลี่ยต่อเดือนเกินงบประมาณ')}</div>
          <div className="t2">
            เฉลี่ย {money0(avg)} / เดือน · งบที่ตั้งไว้ {money0(budget)} · เกิน {money0(avg - budget)}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="alert">
      <Icon name="check" style={{ color: 'var(--accent)' }} />
      <div>
        <div className="t1">{t('ค่าใช้จ่ายรวมอยู่ในงบประมาณ')}</div>
        <div className="t2">เฉลี่ย {money0(avg)} / เดือน · งบ {money0(budget)}</div>
      </div>
    </div>
  );
}

/**
 * แถบเตือนว่ามีรายการที่จดไว้ก่อนชาร์จแล้วยังไม่ได้กลับมาเติมพลังงาน
 *
 * วางบนสุดของแดชบอร์ดคู่กับแถบแจ้งเตือนอื่น เพราะเป็นหน้าแรกที่เปิดเจอ
 * ป้ายเล็กๆ ในตารางประวัติอย่างเดียวมองข้ามได้ง่ายเกินไป
 * ปุ่มพาไปหน้าประวัติที่กรองไว้ให้แล้ว จะได้ไม่ต้องไปหาเองว่ารายการไหน
 */
export function IncompleteBanner({ items }) {
  const { setHistoryPreset, setEditingId, t } = useStore();
  const router = useRouter();
  if (!items.length) return null;

  const one = items.length === 1 ? items[0] : null;

  return (
    <div className="alert warn">
      <Icon name="clock" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t1">{t('มี {n} รายการที่ยังกรอกไม่ครบ', { n: items.length })}</div>
        <div className="t2">
          {one
            ? `${thDate(one.date, 'long')}${one.station ? ` · ${one.station}` : ''} — ${t('ยังไม่ได้กรอกพลังงานที่ชาร์จ')}`
            : t('จดไว้ก่อนชาร์จแล้วยังไม่ได้เติมพลังงานที่ชาร์จได้จริง')}
        </div>
      </div>
      {/* มีรายการเดียวก็พาไปแก้ตรงนั้นเลย ไม่ต้องผ่านหน้าประวัติให้เสียจังหวะ */}
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          if (one) {
            setEditingId(one.id);
            router.push('/add');
          } else {
            setHistoryPreset('incomplete');
            router.push('/history');
          }
        }}
      >
        <Icon name="edit" />{one ? t('ไปกรอกต่อ') : t('ดูรายการที่ค้าง')}
      </button>
    </div>
  );
}

const Row = ({ k, children }) => (
  <>
    <dt>{k}</dt>
    <dd>{children}</dd>
  </>
);

export function SessionDetail({ session: s, onClose, onEdit }) {
  const { carName, confirm, deleteSession, setLightbox, toast, t } = useStore();
  const [imgs, setImgs] = useState([]);
  const ids = (s.images || []).join(',');

  useEffect(() => {
    let alive = true;
    imgMany(s.images || []).then((r) => { if (alive) setImgs(r); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const dist = sDist(s);
  const soc = sSoc(s);
  const rangeGain = sRangeGain(s);
  const dash = sDashReading(s);

  return (
    <Modal
      wide
      title={`การชาร์จ ${thDate(s.date, 'long')}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-danger left"
            onClick={() =>
              confirm('ลบรายการนี้', 'ลบการชาร์จรายการนี้ออกจากประวัติถาวร รวมถึงรูปที่แนบไว้', () => {
                deleteSession(s.id);
                toast('ลบรายการแล้ว');
                onClose();
              })
            }
          >
            <Icon name="trash" />{t('ลบ')}
          </button>
          <button type="button" className="btn" onClick={onClose}>{t('ปิด')}</button>
          <button type="button" className="btn btn-primary" onClick={onEdit}>
            <Icon name="edit" />{t('แก้ไข')}
          </button>
        </>
      }
    >
      <div className="form-grid" style={{ gap: 22 }}>
        <dl className="kv">
          <Row k="รถ">{carName(s.carId)}</Row>
          <Row k="วันที่ / เวลา">{thDate(s.date, 'long')}{s.time ? ` · ${s.time} น.` : ''}</Row>
          <Row k="ประเภท">{s.type === 'DC' ? 'DC (ชาร์จเร็ว)' : 'AC (ชาร์จปกติ)'}</Row>
          <Row k="สถานี / สถานที่">{s.station || '—'}</Row>
          <Row k="เวลาที่ใช้ในการชาร์จ">{fmtDuration(Number(s.durationSec))}</Row>
          <Row k="เลขไมล์ครั้งก่อน → ปัจจุบัน">
            {isNum(s.odoBefore) && isNum(s.odoAfter)
              ? `${fmtDist(n(s.odoBefore))} → ${fmtDist(n(s.odoAfter))} km`
              : '—'}
          </Row>
          <Row k="ระยะทางที่วิ่งได้">{dist !== null ? `${fmtDist(dist)} km` : '—'}</Row>
          <Row k="SOC ก่อน → หลัง">
            {soc !== null ? `${n(s.socBefore)}% → ${n(s.socAfter)}% (+${soc}%)` : '—'}
          </Row>
          {/* ตัวเลขที่รถแสดงว่าวิ่งได้อีกไกลแค่ไหน — คนละอย่างกับระยะทางที่วิ่งได้จริงด้านบน */}
          <Row k="ระยะทางก่อน → หลังชาร์จ">
            {isNum(s.rangeBefore) && isNum(s.rangeAfter)
              ? `${fmtDist(n(s.rangeBefore))} → ${fmtDist(n(s.rangeAfter))} km (${rangeGain > 0 ? '+' : ''}${fmtDist(rangeGain)})`
              : '—'}
          </Row>
        </dl>

        <dl className="kv">
          <Row k="พลังงานที่ชาร์จ">{fmt(n(s.kwh), 2)} kWh</Row>
          <Row k="ราคา / kWh ที่กรอก">{isNum(s.price) ? money(Number(s.price)) : '—'}</Row>
          {n(s.fee) ? <Row k={t('ค่าปรับ')}>{money(n(s.fee))}</Row> : null}
          {n(s.discount) ? <Row k={t('ส่วนลด')}>− {money(n(s.discount))}</Row> : null}
          {vatMode(s) !== 'none' ? (
            <Row k={vatMode(s) === 'incl' ? t('VAT 7% (รวมในราคาแล้ว)') : t('VAT 7% (บวกเพิ่ม)')}>
              {money(sVat(s))} · {t('ก่อน VAT')} {money(sPreVat(s))}
            </Row>
          ) : null}
          <Row k="ค่าใช้จ่ายรวม">{money(sTotal(s))}</Row>
          {s.payMethod ? <Row k={t('วิธีชำระเงิน')}>{t(payLabel(s.payMethod))}</Row> : null}
          {isNum(s.payHold) && sRefund(s) ? (
            <Row k={t('เงินที่รอคืน')}>
              {money(sRefund(s).amount)} · {sRefund(s).done
                ? t('ได้รับคืนแล้ว')
                : t('ภายใน {d}', { d: thDate(sRefund(s).due) }) + (sRefund(s).overdue ? ' ⚠️' : '')}
              <span className="muted"> ({t('ตัดบัตรไว้ {v}', { v: money(Number(s.payHold)) })})</span>
            </Row>
          ) : null}
          <Row k="ราคาจริงต่อ kWh">
            {sPricePerKwh(s) !== null ? `${fmt(sPricePerKwh(s), 2)} ฿/kWh` : '—'}
          </Row>
          <Row k="Efficiency">
            {sEff(s) !== null ? `${fmt(sEff(s), 2)} km/kWh · ${fmt0(sEff100(s))} km/100kWh` : '—'}
          </Row>
          <Row k="อัตราสิ้นเปลือง">{sKwh100(s) !== null ? `${fmt(sKwh100(s), 2)} kWh/100km` : '—'}</Row>
          <Row k="ค่าใช้จ่ายต่อระยะทาง">{sBahtKm(s) !== null ? `${fmt(sBahtKm(s), 2)} ฿/km` : '—'}</Row>
          <Row k="อ่านจากหน้าปัด">
            {dash
              ? `${fmt(dash.value, dash.unit === 'km/kWh' ? 2 : 0)} ${dash.unit}` +
                (dash.unit === 'km/kWh' ? '' : ` (${fmt(dash.base, 2)} km/kWh)`)
              : '—'}
          </Row>
        </dl>
      </div>

      {s.note ? (
        <div className="mt">
          <div className="sm faint" style={{ marginBottom: 4 }}>{t('หมายเหตุ')}</div>
          <p className="sm">{s.note}</p>
        </div>
      ) : null}

      {imgs.length ? (
        <div className="mt">
          <div className="sm faint" style={{ marginBottom: 8 }}>{t('รูปแนบ')}</div>
          <div className="thumbs">
            {imgs.map((r) => (
              <div className="thumb" key={r.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.dataUrl} alt={r.name || 'รูปแนบ'} onClick={() => setLightbox(r.dataUrl)} />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

/**
 * เงินที่สถานีตัดบัตรไว้เกินค่าชาร์จจริงและยังไม่ได้คืน
 * เตือนไว้ให้เช็กยอดในบัตร ถ้าเลยกำหนดแล้วยังไม่คืน จะได้ติดต่อสถานีหรือธนาคาร
 */
export function RefundBanner({ sessions }) {
  const { setEditingId, t } = useStore();
  const router = useRouter();
  const list = pendingRefunds(sessions);
  if (!list.length) return null;
  const sum = list.reduce((a, x) => a + x.r.amount, 0);
  const late = list.filter((x) => x.r.overdue).length;
  const first = list[0];
  return (
    <div className={`alert ${late ? 'danger' : ''}`.trim()}>
      <Icon name={late ? 'alert' : 'clock'} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="t1">{t('เงินรอคืนจากบัตร {n} รายการ รวม {v}', { n: list.length, v: money(sum) })}</div>
        <div className="t2">
          {late
            ? t('เลยกำหนดคืนแล้ว {n} รายการ — ลองเช็กยอดในบัตร หรือติดต่อสถานี', { n: late })
            : t('รายการแรกครบกำหนด {d}{s}', {
                d: thDate(first.r.due),
                s: first.s.station ? ` · ${first.s.station}` : '',
              })}
        </div>
      </div>
      {/* เปิดรายการที่ครบกำหนดก่อน เพื่อติ๊ก "ได้รับเงินคืนแล้ว" */}
      <button type="button" className="btn btn-sm" onClick={() => { setEditingId(first.s.id); router.push('/add'); }}>
        <Icon name="check" />{t('ติ๊กว่าได้รับคืน')}
      </button>
    </div>
  );
}
