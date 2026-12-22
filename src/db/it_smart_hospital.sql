-- Smart Hospital — ไฟล์หลักฐานรายข้อประเมิน (item_key เช่น 1.1, 2.10)
-- ไฟล์จริงเก็บที่ uploads/it-smart-hospital/<uuid>.<ext> · idempotent รันซ้ำได้
CREATE TABLE IF NOT EXISTS it_smart_hospital_files (
    id            SERIAL PRIMARY KEY,
    item_key      VARCHAR(10) NOT NULL,
    file_name     VARCHAR(100) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime          VARCHAR(150) NOT NULL,
    size_bytes    INT NOT NULL,
    uploaded_by   INT REFERENCES users(id),
    uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_it_smart_hospital_files_item ON it_smart_hospital_files(item_key);
