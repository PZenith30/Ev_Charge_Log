-- เพิ่มตาราง "แผนเส้นทางที่บันทึกไว้" สำหรับหน้าวางแผนเดินทาง
--
-- รันไฟล์นี้ใน Supabase SQL Editor ก่อนใช้ปุ่ม "บันทึกแผนนี้"
-- (ถ้ายังไม่เคยรัน schema.sql ให้รัน supabase/schema.sql อย่างเดียวก็พอ มีตารางนี้อยู่แล้ว)
--
-- รันซ้ำได้ไม่พัง
--
-- from_place / to_place : { name, lat, lng }
-- params               : ค่าที่ใช้คำนวณ (ความจุแบต อัตรากินไฟ % ต่างๆ ความเร็ว ราคา)
-- plan                 : ผลที่คำนวณได้ตอนบันทึก (ระยะทาง เวลา จุดแวะทุกจุด) — เปิดดูได้โดยไม่ต้องคำนวณใหม่
-- trip_date            : วันที่ตั้งใจจะเดินทาง (ไม่บังคับ)

create table if not exists public.trips (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  car_id      uuid references public.cars (id) on delete set null,
  name        text not null default '',
  from_place  jsonb not null,
  to_place    jsonb not null,
  params      jsonb not null default '{}'::jsonb,
  plan        jsonb not null default '{}'::jsonb,
  trip_date   date,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists trips_user_idx on public.trips (user_id, created_at desc);

alter table public.trips enable row level security;

drop policy if exists trips_select_own on public.trips;
drop policy if exists trips_insert_own on public.trips;
drop policy if exists trips_update_own on public.trips;
drop policy if exists trips_delete_own on public.trips;
create policy trips_select_own on public.trips for select using (auth.uid() = user_id);
create policy trips_insert_own on public.trips for insert with check (auth.uid() = user_id);
create policy trips_update_own on public.trips
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy trips_delete_own on public.trips for delete using (auth.uid() = user_id);

-- ผู้ใช้ที่ยังไม่ล็อกอิน (anon) ไม่มีสิทธิ์ใดๆ · ผู้ใช้ที่ล็อกอินแล้วเห็นเฉพาะของตัวเองตาม RLS
revoke all on public.trips from anon;
grant select, insert, update, delete on public.trips to authenticated;
grant all on public.trips to service_role;
