-- เพิ่มช่อง "ภาษีมูลค่าเพิ่ม (VAT 7%)" และ "วิธีชำระเงิน" ให้ตารางการชาร์จ
--
-- รันไฟล์นี้ใน Supabase SQL Editor ก่อน deploy โค้ดที่มีช่องเหล่านี้
-- (ถ้ายังไม่เคยรัน schema.sql ให้รัน supabase/schema.sql อย่างเดียวก็พอ มีคอลัมน์เหล่านี้อยู่แล้ว)
--
-- รันซ้ำได้ไม่พัง เพราะใช้ if not exists
--
-- vat_mode    : null/none = ไม่มี VAT · incl = ราคารวม VAT แล้ว · excl = บวก 7% เพิ่ม
-- vat         : VAT ที่แก้ทับเอง (บาท) · null = คำนวณให้
-- pay_method  : qr · credit · debit · wallet
-- pay_hold    : ยอดที่สถานีตัดบัตรไว้ล่วงหน้า (เครดิตคืนส่วนต่างใน 7 วัน · เดบิต 30 วัน)
-- refund_done : ได้รับเงินส่วนต่างคืนแล้ว

alter table public.charge_sessions add column if not exists vat_mode text;
alter table public.charge_sessions add column if not exists vat numeric;
alter table public.charge_sessions add column if not exists pay_method text;
alter table public.charge_sessions add column if not exists pay_hold numeric;
alter table public.charge_sessions add column if not exists refund_done boolean not null default false;

-- pre_vat     : ค่าชาร์จก่อน VAT ที่แก้ทับเอง (บาท) · null = คำนวณให้
alter table public.charge_sessions add column if not exists pre_vat numeric;
