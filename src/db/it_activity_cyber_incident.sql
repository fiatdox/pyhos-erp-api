-- เพิ่มระบบ "Cyber Incident" ในตัวเลือก "ระบบที่เกี่ยวข้อง" ของบันทึกกิจกรรม IT
-- ใช้บันทึกงานรับมือภัยคุกคามไซเบอร์ เช่น มัลแวร์ ฟิชชิ่ง การเข้าถึงโดยไม่ได้รับอนุญาต ข้อมูลรั่วไหล
-- รันซ้ำได้: ไม่เพิ่มแถวซ้ำถ้ามี system_code นี้แล้ว
BEGIN;

-- เลื่อน "อื่นๆ" ไปท้ายสุดให้ Cyber Incident อยู่ก่อน
UPDATE it_activity_systems SET sort_order = 11 WHERE system_code = 'other' AND sort_order < 11;

INSERT INTO it_activity_systems (system_code, system_name_th, sort_order, is_active)
SELECT 'cyber_incident', 'Cyber Incident', 10, 'Y'
WHERE NOT EXISTS (SELECT 1 FROM it_activity_systems WHERE system_code = 'cyber_incident');

COMMIT;
