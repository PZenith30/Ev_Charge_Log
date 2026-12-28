'use client';
/** สุขภาพแบตเตอรี่ (SOH) โดยประมาณ จากการชาร์จที่บันทึกไว้ */
import { useMemo } from 'react';
import Link from 'next/link';
import { useStore } from '@/components/store';
import { EmptyState, Stat } from '@/components/ui';
import { LineChart } from '@/components/Charts';
import Icon from '@/components/Icon';
import { CHARGE_EFF, MIN_SOC_SPAN, batteryHealth, sohLevel } from '@/lib/battery';
import { fmt0, fmt1, thDate } from '@/lib/format';

export default function BatteryPage() {
  const { sessions, activeCar, showAllCars, t } = useStore();
  const spec = Number(activeCar?.batt) || 0;
  const h = useMemo(() => batteryHealth(sessions, spec), [sessions, spec]);

  if (!activeCar || showAllCars) {
    return (
      <div className="card">
        <EmptyState message={t('เลือกรถ 1 คันก่อน — สุขภาพแบตเตอรี่คำนวณแยกรายคัน')} />
      </div>
    );
  }

  const lvl = sohLevel(h.soh);
  const usable = sessions.filter((s) => s.socBefore !== null && s.socAfter !== null).length;
  const recent = h.points.slice(-12).reverse();

  return (
    <>
      <div className="stats">
        <Stat tone="accent" icon="battery" label={t('ความจุโดยประมาณตอนนี้')}
          value={h.current ? fmt1(h.current) : '—'} unit="kWh"
          detail={spec ? `สเปก ${fmt1(spec)} kWh` : 'ยังไม่ได้กรอกความจุแบตของรถ'} />
        <Stat tone={lvl?.tone === 'danger' ? 'warn' : 'dc'} icon="gauge" label={t('สุขภาพแบต (SOH)')}
          value={h.soh ? fmt0(h.soh) : '—'} unit="%" detail={lvl?.text || 'ข้อมูลยังไม่พอ'} />
        <Stat tone="warn" icon="chart" label={t('เปลี่ยนแปลงต่อปี')}
          value={h.perYear !== null ? (h.perYear > 0 ? '+' : '') + fmt1(h.perYear) : '—'} unit="kWh"
          detail={h.perYear !== null && spec ? `≈ ${fmt1((h.perYear / spec) * 100)}% ต่อปี` : 'ต้องมี 6 ครั้งขึ้นไป ห่างกัน 4 เดือน+'} />
        <Stat tone="purple" icon="list" label={t('ครั้งที่นำมาคำนวณ')} value={fmt0(h.points.length)} unit={t('ครั้ง')}
          detail={`จาก ${fmt0(usable)} ครั้งที่กรอก SOC`} />
      </div>

      <div className="card mt">
        <div className="card-head">
          <h3>{t('ความจุแบตโดยประมาณตามเวลา')}<span className="hint">kWh · {activeCar.name}</span></h3>
        </div>
        <div className="card-body">
          <LineChart
            labels={h.points.map((p) => thDate(p.date, 'short'))}
            values={h.points.map((p) => p.cap)}
            color="var(--accent)"
            avg={spec || undefined}
            avgLabel={spec ? `สเปก ${fmt1(spec)} kWh` : undefined}
            legend="ความจุที่คำนวณได้"
            tip={(i) => {
              const p = h.points[i];
              return `${thDate(p.date)} · ${fmt1(p.cap)} kWh · ${p.type} ${fmt1(p.kwh)} kWh, SOC +${fmt0(p.span)}%`;
            }}
            empty={`ยังไม่มีข้อมูลพอ — ต้องมีการชาร์จที่ SOC เพิ่มขึ้นอย่างน้อย ${MIN_SOC_SPAN}% สัก 2 ครั้ง`}
          />
        </div>
      </div>

      {recent.length ? (
        <div className="card mt">
          <div className="card-head"><h3>{t('รายการล่าสุดที่ใช้คำนวณ')}</h3></div>
          <div className="card-body table-wrap">
            <table className="compact">
              <thead>
                <tr><th>วันที่</th><th>ชนิด</th><th className="num">SOC</th><th className="num">ไฟที่จ่าย</th><th className="num">ความจุที่ได้</th></tr>
              </thead>
              <tbody>
                {recent.map((p) => (
                  <tr key={p.id || p.date + p.kwh}>
                    <td>{thDate(p.date)}</td>
                    <td><span className={`pill pill-${p.type}`}>{p.type}</span></td>
                    <td className="num">+{fmt0(p.span)}%</td>
                    <td className="num">{fmt1(p.kwh)} kWh</td>
                    <td className="num"><b>{fmt1(p.cap)}</b> kWh</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="card mt">
        <div className="card-head"><h3>{t('คำนวณอย่างไร')}</h3></div>
        <div className="card-body sm" style={{ lineHeight: 1.7 }}>
          <p>
            ความจุ ≈ ไฟที่จ่าย (kWh) × ประสิทธิภาพการชาร์จ ÷ SOC ที่เพิ่มขึ้น — เช่น ชาร์จ DC 20%→80% ได้ 40 kWh
            → 40 × {CHARGE_EFF.DC} ÷ 0.60 ≈ 62 kWh
          </p>
          <p>
            หักความสูญเสียระหว่างชาร์จ DC {Math.round((1 - CHARGE_EFF.DC) * 100)}% และ AC {Math.round((1 - CHARGE_EFF.AC) * 100)}%
            · ใช้เฉพาะครั้งที่ SOC เพิ่มอย่างน้อย {MIN_SOC_SPAN}% · ค่า "ตอนนี้" คือค่ากลางของ 5 ครั้งล่าสุด
          </p>
          <p className="faint">
            เป็นค่าประมาณจากหน้าจอรถและตู้ชาร์จ คลาดเคลื่อนได้ราว ±5% ใช้ดูแนวโน้มระยะยาว
            ค่าที่ใช้เคลมประกันต้องตรวจที่ศูนย์บริการ · ให้แม่นขึ้น: กรอก SOC ก่อน/หลังทุกครั้ง และชาร์จช่วงกว้าง เช่น 20→80%
          </p>
          <p>
            <Link href="/trip" className="btn btn-sm"><Icon name="road" />{t('ใช้ความจุนี้วางแผนเดินทาง')}</Link>
          </p>
        </div>
      </div>
    </>
  );
}
