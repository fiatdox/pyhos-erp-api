-- ============================================================================
-- ระบบขอพัฒนาระบบ (งานคอมพิวเตอร์) — ผู้ใช้ยื่นคำขอ + แนบเอกสาร (Word/Excel/PowerPoint/PDF)
-- เจ้าหน้าที่ IT จัดการหลังบ้าน: พิจารณา มอบหมาย ติดตามความคืบหน้า ส่งมอบ
-- ไฟล์จริงเก็บที่ uploads/it-dev-request/<uuid>.<ext> · idempotent รันซ้ำได้
-- ============================================================================

CREATE TABLE IF NOT EXISTS it_dev_requests (
    id              SERIAL PRIMARY KEY,
    request_no      VARCHAR(20) NOT NULL UNIQUE,          -- DEV-YYYYMM#### (ปี ค.ศ.)
    requester_id    INT NOT NULL REFERENCES users(id),
    title           VARCHAR(200) NOT NULL,                -- ชื่อเรื่อง/ระบบที่ขอ
    request_type    VARCHAR(20) NOT NULL,                 -- new | improve | report | other
    system_name     VARCHAR(200),                         -- ระบบเดิมที่ต้องการปรับปรุง (ถ้ามี)
    detail          TEXT NOT NULL,                        -- รายละเอียดความต้องการ
    benefit         TEXT,                                 -- เหตุผล/ประโยชน์ที่คาดว่าจะได้รับ
    users_scope     VARCHAR(200),                         -- ผู้ใช้งาน/หน่วยงานที่ใช้ระบบ
    expected_date   DATE,                                 -- วันที่ต้องการใช้งาน
    contact_phone   VARCHAR(30),
    priority        VARCHAR(10) NOT NULL DEFAULT 'normal',-- low | normal | high | urgent (IT ปรับได้)
    -- pending (รอพิจารณา) → reviewing (กำลังพิจารณา) → approved (อนุมัติ รอคิว) → in_progress (กำลังพัฒนา)
    -- → testing (ทดสอบ/ให้ผู้ขอตรวจรับ) → done (ส่งมอบแล้ว) ; หรือ rejected (ไม่อนุมัติ) / cancelled (ผู้ขอยกเลิก)
    status          VARCHAR(20) NOT NULL DEFAULT 'pending',
    assigned_to     INT REFERENCES users(id),             -- ผู้พัฒนาที่รับผิดชอบ
    progress        INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    planned_start   DATE,
    planned_finish  DATE,
    note_to_requester TEXT,                               -- ข้อความถึงผู้ขอ (ผู้ขอเห็น)
    internal_note   TEXT,                                 -- บันทึกภายในงาน IT (ผู้ขอไม่เห็น)
    finished_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_it_dev_requests_status    ON it_dev_requests(status);
CREATE INDEX IF NOT EXISTS idx_it_dev_requests_requester ON it_dev_requests(requester_id);
CREATE INDEX IF NOT EXISTS idx_it_dev_requests_assigned  ON it_dev_requests(assigned_to);

-- ไฟล์แนบ: kind = 'request' (เอกสารจากผู้ขอ) | 'staff' (เอกสารจากงาน IT เช่น คู่มือ แบบระบบ)
CREATE TABLE IF NOT EXISTS it_dev_request_files (
    id            SERIAL PRIMARY KEY,
    request_id    INT NOT NULL REFERENCES it_dev_requests(id) ON DELETE CASCADE,
    kind          VARCHAR(10) NOT NULL DEFAULT 'request',
    file_name     VARCHAR(100) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime          VARCHAR(150) NOT NULL,
    size_bytes    INT NOT NULL,
    uploaded_by   INT REFERENCES users(id),
    uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_it_dev_request_files_req ON it_dev_request_files(request_id);

-- ประวัติการดำเนินการ (timeline)
CREATE TABLE IF NOT EXISTS it_dev_request_history (
    id           SERIAL PRIMARY KEY,
    request_id   INT NOT NULL REFERENCES it_dev_requests(id) ON DELETE CASCADE,
    actor_id     INT REFERENCES users(id),
    action       VARCHAR(200) NOT NULL,
    from_status  VARCHAR(20),
    to_status    VARCHAR(20),
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_it_dev_request_history_req ON it_dev_request_history(request_id);

-- ── แผนงาน (Gantt) ของคำขอ: ผู้พัฒนาแบ่งขั้นตอน กำหนดช่วงวัน และความคืบหน้ารายขั้นตอน ──
-- ผู้ขอเห็นแผนนี้ (อ่านอย่างเดียว) · ความคืบหน้ารวม/กำหนดการของคำขอคำนวณจากแผนเมื่อมีแผน
CREATE TABLE IF NOT EXISTS it_dev_request_tasks (
    id          SERIAL PRIMARY KEY,
    request_id  INT NOT NULL REFERENCES it_dev_requests(id) ON DELETE CASCADE,
    sort_order  INT NOT NULL DEFAULT 0,
    name        VARCHAR(200) NOT NULL,
    phase       VARCHAR(20) NOT NULL DEFAULT 'develop',   -- analysis | design | develop | test | deploy | other
    start_date  DATE NOT NULL,
    end_date    DATE NOT NULL,
    progress    INT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    note        VARCHAR(1000),
    updated_by  INT REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_it_dev_request_tasks_req ON it_dev_request_tasks (request_id, sort_order);

-- ── ข้อมูลระบบสำหรับนักพัฒนา (เห็นเฉพาะงาน IT) ── ห้ามเก็บรหัสผ่าน/token
-- เอกสารเทคนิคเก็บใน it_dev_request_files: kind = dict (Data Dictionary) | dfd | erd (ER Diagram)
ALTER TABLE it_dev_requests ADD COLUMN IF NOT EXISTS repo_name VARCHAR(200);
ALTER TABLE it_dev_requests ADD COLUMN IF NOT EXISTS repo_url  VARCHAR(500);
ALTER TABLE it_dev_requests ADD COLUMN IF NOT EXISTS db_name   VARCHAR(200);
ALTER TABLE it_dev_requests ADD COLUMN IF NOT EXISTS db_type   VARCHAR(50);
ALTER TABLE it_dev_requests ADD COLUMN IF NOT EXISTS tech_note TEXT;
