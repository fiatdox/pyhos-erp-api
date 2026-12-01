-- ══════════════════════════════════════════════════════════════════════════════
-- ระบบสัญญาและหลักประกัน — หมวดค่าใช้จ่าย (จ่ายเกี่ยวกับด้านไหน) ใช้แยกยอดเงินจ่ายออกให้ผู้บริหาร
-- รันซ้ำได้
--   proc_contracts.category : พัสดุเลือกตอนลงทะเบียนสัญญา
--   fin_payables.category   : การเงินเลือก ถ้าผูกสัญญาและไม่เลือก ระบบใช้หมวดของสัญญา
-- ข้อมูลเดิมเติมให้เฉพาะที่ชัดเจน (ก่อสร้าง / บำรุงรักษา) งานซื้อ/จ้างมีได้หลายด้าน
-- จึงปล่อยว่างให้เจ้าหน้าที่เลือกเอง หน้าจอจะแสดงเป็น "ยังไม่ระบุหมวด" พร้อมยอดเงิน
-- ══════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS ctr_expense_categories (
    key       VARCHAR(30) PRIMARY KEY,
    label     VARCHAR(150) NOT NULL,
    sort      INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

INSERT INTO ctr_expense_categories (key, label, sort) VALUES
    ('construction',      'ก่อสร้างและปรับปรุงอาคาร',      10),
    ('medical_equipment', 'ครุภัณฑ์การแพทย์',               20),
    ('it',                'คอมพิวเตอร์และระบบสารสนเทศ',    30),
    ('general_equipment', 'ครุภัณฑ์ทั่วไปและสำนักงาน',       40),
    ('maintenance',       'ซ่อมบำรุงและบำรุงรักษา',          50),
    ('service',           'จ้างเหมาบริการ',                 60),
    ('supplies',          'วัสดุและเวชภัณฑ์',               70),
    ('utilities',         'สาธารณูปโภค',                    80),
    ('other',             'อื่น ๆ',                          90)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE proc_contracts ADD COLUMN IF NOT EXISTS category VARCHAR(30) REFERENCES ctr_expense_categories(key);
ALTER TABLE fin_payables   ADD COLUMN IF NOT EXISTS category VARCHAR(30) REFERENCES ctr_expense_categories(key);

COMMENT ON COLUMN proc_contracts.category IS 'หมวดค่าใช้จ่าย (ctr_expense_categories.key)';
COMMENT ON COLUMN fin_payables.category IS 'หมวดค่าใช้จ่าย ว่าง = ใช้หมวดของสัญญาที่ผูก';

UPDATE proc_contracts SET category = work_type
WHERE category IS NULL AND work_type IN ('construction', 'maintenance');

UPDATE fin_payables p SET category = c.category
FROM proc_contracts c
WHERE p.category IS NULL AND p.contract_id = c.id AND c.category IS NOT NULL;
