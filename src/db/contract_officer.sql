-- ══════════════════════════════════════════════════════════════════════════════
-- ระบบสัญญาและหลักประกัน — เจ้าหน้าที่พัสดุผู้รับผิดชอบสัญญา (ใช้วัดภาระงานรายคน)
-- รันซ้ำได้: สัญญาเดิมตั้งเป็นผู้ลงทะเบียนสัญญา (created_by) เฉพาะแถวที่ยังว่าง
-- ══════════════════════════════════════════════════════════════════════════════

ALTER TABLE proc_contracts ADD COLUMN IF NOT EXISTS officer_id INT;

COMMENT ON COLUMN proc_contracts.officer_id IS 'เจ้าหน้าที่พัสดุผู้รับผิดชอบสัญญา (users.id) ใช้แบ่งงานและวัดภาระงานรายคน';

UPDATE proc_contracts SET officer_id = created_by WHERE officer_id IS NULL AND created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_proc_contracts_officer ON proc_contracts (officer_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_ctr_tasks_done_by ON ctr_tasks (done_by) WHERE status = 'done';
CREATE INDEX IF NOT EXISTS idx_ctr_audit_log_actor ON ctr_audit_log (actor_id, created_at);
