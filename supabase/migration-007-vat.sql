-- เพิ่มช่อง "ภาษีมูลค่าเพิ่ม (VAT 7%)" ให้ตารางการชาร์จ
--
-- รันไฟล์นี้ใน Supabase SQL Editor ก่อน deploy โค้ดที่มีช่อง VAT
-- (ถ้ายังไม่เคยรัน schema.sql ให้รัน supabase/schema.sql อย่างเดียวก็พอ มีคอลัมน์นี้อยู่แล้ว)
--
-- รันซ้ำได้ไม่พัง เพราะใช้ if not exists
--
-- เก็บเป็นจำนวนเงิน (บาท) ไม่ใช่อัตรา · null = ไม่คิด VAT
-- คิดจาก (พลังงาน x ราคา + ค่าปรับ - ส่วนลด) x 7% แล้วบวกเข้า total

alter table public.charge_sessions add column if not exists vat numeric;
