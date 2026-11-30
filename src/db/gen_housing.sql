-- ══════════════════════════════════════════════════════════════════════════════
-- ขอห้องพัก/บ้านพักเจ้าหน้าที่ (งานบริหารงานทั่วไป) — รันซ้ำได้
--   ขั้นตอน: ผู้ขอยื่น → หัวหน้าในสายบังคับบัญชารับรอง (หัวหน้าหน่วยงาน → หัวหน้ากลุ่มงาน)
--            → เจ้าหน้าที่ดูแลบ้านพัก (GEN_HOUSING) / ADMIN บันทึกผลตามมติคณะกรรมการ: อนุมัติ · รอคิว · ไม่อนุมัติ
--   status: pending (ระหว่างพิจารณา) · waitlist (ผ่านเกณฑ์ รอห้องว่าง) · approved · rejected · cancelled
--   stage (เฉพาะ pending): chain = รอหัวหน้าขั้น current_step · officer = รองานบริหารทั่วไปพิจารณา
-- ══════════════════════════════════════════════════════════════════════════════

INSERT INTO user_roles (role_name, description)
SELECT 'GEN_HOUSING', 'เจ้าหน้าที่ดูแลบ้านพัก — บันทึกผลการพิจารณาคำขอห้องพักเจ้าหน้าที่ (งานบริหารงานทั่วไป)'
WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE UPPER(role_name) = 'GEN_HOUSING');

CREATE TABLE IF NOT EXISTS gen_housing_requests (
    id              SERIAL PRIMARY KEY,
    requester_id    INT NOT NULL REFERENCES users(id),
    requester_name  VARCHAR(200) NOT NULL,
    position        VARCHAR(255),
    unit_name       VARCHAR(255),
    phone           VARCHAR(30) NOT NULL,
    reasons         TEXT[] NOT NULL DEFAULT '{}',
    other_reason    VARCHAR(300),
    hometown        VARCHAR(100),
    distance_km     NUMERIC(6,1),
    family_members  INT NOT NULL DEFAULT 0 CHECK (family_members BETWEEN 0 AND 10),
    additional_info VARCHAR(1000),
    status          VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'waitlist', 'approved', 'rejected', 'cancelled')),
    stage           VARCHAR(10) CHECK (stage IN ('chain', 'officer')),
    approval_chain  JSONB NOT NULL DEFAULT '[]'::jsonb,
    current_step    INT NOT NULL DEFAULT 1,
    result_note     VARCHAR(500),
    room_note       VARCHAR(200),
    decided_by      INT REFERENCES users(id),
    decided_by_name VARCHAR(200),
    decided_at      TIMESTAMPTZ,
    cancel_reason   VARCHAR(300),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE gen_housing_requests IS 'คำขอห้องพัก/บ้านพักเจ้าหน้าที่ — ผ่านสายบังคับบัญชา แล้วงานบริหารทั่วไปบันทึกผลตามมติคณะกรรมการ';
COMMENT ON COLUMN gen_housing_requests.reasons IS 'not_phayao_resident · far_from_hospital · new_government_officer · shift_work_nature · other';
COMMENT ON COLUMN gen_housing_requests.room_note IS 'ห้อง/อาคารที่จัดให้ (เมื่ออนุมัติ) — ข้อความอิสระ ยังไม่มีทะเบียนห้อง';
CREATE INDEX IF NOT EXISTS idx_gen_housing_requests_requester ON gen_housing_requests (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gen_housing_requests_status ON gen_housing_requests (status, stage);
CREATE INDEX IF NOT EXISTS idx_gen_housing_requests_chain ON gen_housing_requests USING GIN (approval_chain jsonb_path_ops);
-- คำขอที่ยังเปิดอยู่ (ระหว่างพิจารณา / รอคิว) ได้คนละ ๑ รายการ
CREATE UNIQUE INDEX IF NOT EXISTS uq_gen_housing_requests_open ON gen_housing_requests (requester_id) WHERE status IN ('pending', 'waitlist');

CREATE TABLE IF NOT EXISTS gen_housing_request_actions (
    id          SERIAL PRIMARY KEY,
    request_id  INT NOT NULL REFERENCES gen_housing_requests(id) ON DELETE CASCADE,
    step        INT,
    level_name  VARCHAR(100) NOT NULL,
    actor_id    INT NOT NULL REFERENCES users(id),
    actor_name  VARCHAR(200) NOT NULL,
    is_acting   BOOLEAN NOT NULL DEFAULT FALSE,
    action      VARCHAR(12) NOT NULL CHECK (action IN ('submitted', 'edited', 'endorsed', 'rejected', 'approved', 'waitlist', 'cancelled')),
    comment     VARCHAR(500),
    acted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE gen_housing_request_actions IS 'ประวัติคำขอห้องพัก: ยื่น/แก้ไข · หัวหน้ารับรอง/ไม่รับรอง · ผลพิจารณา · ยกเลิก';
CREATE INDEX IF NOT EXISTS idx_gen_housing_request_actions_req ON gen_housing_request_actions (request_id, acted_at);
CREATE INDEX IF NOT EXISTS idx_gen_housing_request_actions_actor ON gen_housing_request_actions (actor_id);
