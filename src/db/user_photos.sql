-- ══════════════════════════════════════════════════════════════════════════════
-- รูปบุคลากร — งานทรัพยากรบุคคล (HR) / ผู้ดูแลระบบ เป็นผู้เพิ่ม เปลี่ยน และลบ ที่หน้าทะเบียนบุคลากร
-- แสดงในโปรไฟล์ (ลิ้นชักข้อมูลผู้ใช้งาน, ตั้งค่าบัญชี) และในทะเบียนบุคลากร
--
-- เก็บแยกจากตาราง users เพื่อให้รายการบุคลากรโหลดเบา (ภาพดึงทีละคนผ่าน GET /users/:id/photo)
-- หน้าเว็บย่อภาพเป็น JPEG ก่อนส่ง — server ตรวจชนิดไฟล์จาก magic bytes และขนาดไม่เกิน 1 MB
-- รันซ้ำได้
-- ══════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS user_photos (
    user_id     INT PRIMARY KEY REFERENCES users(id),
    image       BYTEA NOT NULL,
    mime        VARCHAR(20) NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    size_bytes  INT NOT NULL,
    updated_by  INT REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ประวัติการเพิ่ม/เปลี่ยน/ลบ ว่าใครทำเมื่อไร (ไม่เก็บภาพ)
CREATE TABLE IF NOT EXISTS user_photo_log (
    id          SERIAL PRIMARY KEY,
    user_id     INT NOT NULL REFERENCES users(id),
    action      VARCHAR(10) NOT NULL CHECK (action IN ('set', 'delete')),
    actor_id    INT REFERENCES users(id),
    changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_user_photo_log_user ON user_photo_log(user_id, changed_at DESC);
