-- HAIT Star V1 (สมาคมเวชสารสนเทศไทย TMI) — หมวด/หัวข้อเกณฑ์ + ร้อยละความคืบหน้าการจัดทำเอกสาร + เอกสารแนบ
-- ย้ายรายการหมวด/หัวข้อจากหน้าเว็บ (เดิม SECTIONS ใน fiatx app/information-technology/hait/page.tsx) มาเก็บที่ฐานข้อมูล
-- ไฟล์แนบเก็บที่ uploads/it-hait/<uuid>.<ext> · รันซ้ำได้ (IF NOT EXISTS / ON CONFLICT DO NOTHING)

-- ── หมวด ──────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS it_hait_sections (
    code            VARCHAR(5) PRIMARY KEY,           -- '1'..'7'
    sort_order      SMALLINT NOT NULL,
    no_label        VARCHAR(20) NOT NULL,             -- 'หมวด 1'
    title           VARCHAR(255) NOT NULL,
    subtitle        VARCHAR(255),
    color           VARCHAR(7) NOT NULL,              -- สีประจำหมวด (#rrggbb)
    icon            VARCHAR(50),                      -- ชื่อไอคอน antd ที่หน้าเว็บใช้
    document_count  VARCHAR(50)                       -- จำนวนเล่มเอกสาร ('1' หรือ 'ตามจำนวนโปรแกรม')
);

-- ── หัวข้อ ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS it_hait_topics (
    item_key      VARCHAR(20) PRIMARY KEY,            -- '1.1.1', '4.2'
    section_code  VARCHAR(5) NOT NULL REFERENCES it_hait_sections(code),
    sort_order    SMALLINT NOT NULL,
    title         TEXT NOT NULL,
    description   TEXT,
    linked_page   VARCHAR(255),                       -- หน้าในระบบที่ใช้เก็บหลักฐานของหัวข้อนี้
    linked_label  VARCHAR(100)
);
CREATE INDEX IF NOT EXISTS idx_it_hait_topics_section ON it_hait_topics(section_code, sort_order);

-- ── ความคืบหน้ารายหัวข้อ ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS it_hait_items (
    item_key    VARCHAR(20) PRIMARY KEY REFERENCES it_hait_topics(item_key),
    progress    SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    detail      TEXT,
    updated_by  INT REFERENCES users(id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── เอกสารแนบ ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS it_hait_files (
    id            SERIAL PRIMARY KEY,
    item_key      VARCHAR(20) NOT NULL REFERENCES it_hait_topics(item_key),
    file_name     VARCHAR(100) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime          VARCHAR(150) NOT NULL,
    size_bytes    INT NOT NULL,
    uploaded_by   INT REFERENCES users(id),
    uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_it_hait_files_item ON it_hait_files(item_key);

-- ตารางรุ่นแรก (ก่อนมี it_hait_topics) ยังไม่มี FK — เพิ่มให้ถ้ายังไม่มี
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'it_hait_items_item_key_fkey') THEN
        ALTER TABLE it_hait_items ADD CONSTRAINT it_hait_items_item_key_fkey FOREIGN KEY (item_key) REFERENCES it_hait_topics(item_key) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'it_hait_files_item_key_fkey') THEN
        ALTER TABLE it_hait_files ADD CONSTRAINT it_hait_files_item_key_fkey FOREIGN KEY (item_key) REFERENCES it_hait_topics(item_key) NOT VALID;
    END IF;
END $$;

-- ── ข้อมูลเกณฑ์ HAIT Star V1 ──────────────────────────────────────────────────
INSERT INTO it_hait_sections (code, sort_order, no_label, title, subtitle, color, icon, document_count) VALUES
('1', 1, 'หมวด 1', 'แผนแม่บทเทคโนโลยีสารสนเทศ', 'IT Master Plan', '#3b82f6', 'PartitionOutlined', '1'),
('2', 2, 'หมวด 2', 'การจัดการความเสี่ยง', 'Risk Management', '#f59e0b', 'WarningOutlined', '1'),
('3', 3, 'หมวด 3', 'การดำเนินการจัดการความเสี่ยง', 'Risk Management Implementation', '#ef4444', 'SafetyOutlined', '4'),
('4', 4, 'หมวด 4', 'การจัดระบบบริการเทคโนโลยีสารสนเทศ', 'IT Service Management', '#a855f7', 'AppstoreOutlined', '1'),
('5', 5, 'หมวด 5', 'การตรวจสอบคุณภาพข้อมูล', 'Data Quality Audit', '#22c55e', 'MedicineBoxOutlined', '2'),
('6', 6, 'หมวด 6', 'การพัฒนาระบบสารสนเทศ', 'Information System Development', '#06b6d4', 'CodeOutlined', 'ตามจำนวนโปรแกรม'),
('7', 7, 'หมวด 7', 'การจัดการทรัพยากรและสมรรถนะ IT', 'IT Resource & Competency Management', '#6366f1', 'DatabaseOutlined', '2')
ON CONFLICT (code) DO NOTHING;

INSERT INTO it_hait_topics (item_key, section_code, sort_order, title, description, linked_page, linked_label) VALUES
('1.1.1', '1', 1, 'ข้อมูลพื้นฐานโรงพยาบาล', 'รายละเอียดพื้นฐานของโรงพยาบาล เช่น ขนาด ประเภท และบริการที่ให้', NULL, NULL),
('1.1.2', '1', 2, 'สรุปแผนยุทธศาสตร์ของโรงพยาบาล', 'เป้าหมาย วิสัยทัศน์ พันธกิจ และยุทธศาสตร์หลักของโรงพยาบาล', NULL, NULL),
('1.1.3', '1', 3, 'ตารางวิเคราะห์ปัจจัยแห่งความสำเร็จ (แสดงการเชื่อมโยงยุทธศาสตร์โรงพยาบาลไปสู่ยุทธศาสตร์ IT)', 'Critical Success Factors ที่เชื่อมโยงยุทธศาสตร์โรงพยาบาลกับ IT Strategy', NULL, NULL),
('1.1.4', '1', 4, 'แผนยุทธศาสตร์ IT', 'เป้าหมาย กลยุทธ์ และแนวทางการพัฒนา IT ระยะยาว', NULL, NULL),
('1.1.5', '1', 5, 'แผนปฏิบัติการ IT อย่างน้อย 1 ปี ในปีปัจจุบัน', 'รายละเอียดกิจกรรม งบประมาณ ผู้รับผิดชอบ และระยะเวลา', NULL, NULL),
('1.1.6', '1', 6, 'ประเมินผลการดำเนินงานในรอบปีที่ผ่านมา (ถ้ามี)', 'รายงานผลการดำเนินงานตามแผน IT ปีที่ผ่านมาเทียบกับเป้าหมาย', NULL, NULL),
('2.1.1', '2', 1, 'ผลการประเมินจุดอ่อนช่องโหว่ประจำปี ที่ประเมินครั้งแรก', 'การสำรวจและประเมิน Vulnerability ในระบบ IT ของโรงพยาบาล', NULL, NULL),
('2.1.2', '2', 2, 'ผลการประเมินคะแนนความเสี่ยง (PxI)', 'ตารางคะแนน Probability x Impact ของแต่ละความเสี่ยงที่ระบุ', NULL, NULL),
('2.1.3', '2', 3, 'แผนกลยุทธ์การจัดการความเสี่ยง แยกเป็น 4 ตาราง', 'กลยุทธ์ Accept / Transfer / Mitigate / Avoid สำหรับแต่ละความเสี่ยง', NULL, NULL),
('2.1.4', '2', 4, 'แผนปฏิบัติการจัดการความเสี่ยงในปีปัจจุบัน', 'กิจกรรม งบประมาณ ผู้รับผิดชอบ และตัวชี้วัดการจัดการความเสี่ยง', NULL, NULL),
('2.1.5', '2', 5, 'ประเมินผลการดำเนินการจัดการความเสี่ยงในรอบปีที่ผ่านมา', 'ผลลัพธ์ ความสำเร็จ และบทเรียนจากการจัดการความเสี่ยงในปีก่อน', NULL, NULL),
('3.1.1', '3', 1, 'นโยบายของโรงพยาบาลด้านความมั่นคงปลอดภัย และการจัดการข้อมูลส่วนบุคคล', 'นโยบาย Information Security และ Privacy Policy ที่ประกาศใช้อย่างเป็นทางการ', NULL, NULL),
('3.1.2', '3', 2, 'ระเบียบปฏิบัติด้านความมั่นคงปลอดภัย', 'ขั้นตอนและแนวปฏิบัติ IT Security สำหรับบุคลากรทุกระดับ', NULL, NULL),
('3.1.3', '3', 3, 'ผลการประเมินความรับรู้ของบุคลากรทุกคนต่อระเบียบปฏิบัติ', 'แบบทดสอบ ผลคะแนน และรายชื่อผู้ผ่านการทดสอบความรับรู้', NULL, NULL),
('3.1.4', '3', 4, 'ผลการประเมินความเข้าใจของบุคลากรทุกคนต่อระเบียบปฏิบัติ', 'แบบทดสอบ ผลคะแนน และรายชื่อผู้ผ่านการทดสอบความเข้าใจ', NULL, NULL),
('3.1.5', '3', 5, 'ผลการประเมินความปฏิบัติของบุคลากรทุกคนต่อระเบียบปฏิบัติ', 'ผลการสังเกต ตรวจสอบ และประเมินการปฏิบัติตามระเบียบ', NULL, NULL),
('3.1.6', '3', 6, 'สรุปผลการปรับปรุง Data Center ตามข้อกำหนดในมาตรฐาน HAIT', 'รายงานการปรับปรุงห้อง Data Center ให้เป็นไปตามมาตรฐาน HAIT', NULL, NULL),
('3.2.1', '3', 7, 'การดำเนินการตามหัวข้อ HAIT Plus ข้อ A ถึง R', 'หลักฐานการดำเนินการตามเกณฑ์ขั้นสูง HAIT Plus ทุกข้อ (A–R)', NULL, NULL),
('3.2.2', '3', 8, 'คู่มือแนวทางปฏิบัติการดูแลรักษาห้อง Data Center', 'SOP การดูแล บำรุงรักษา และตรวจสอบห้อง Data Center', NULL, NULL),
('3.2.3', '3', 9, 'คู่มือแนวทางปฏิบัติการสำรองข้อมูลฐานข้อมูลสำคัญของโรงพยาบาลทุกฐานข้อมูล', 'SOP การ Backup ฐานข้อมูลสำคัญทุกฐานข้อมูลของโรงพยาบาล', NULL, NULL),
('3.3', '3', 10, 'แผน Business Continuity Plan (BCP) และรายงานผลการซ้อมดำเนินการตามแผน', 'แผน BCP และบันทึกผลการซ้อมปฏิบัติตามแผน', NULL, NULL),
('3.4', '3', 11, 'แผน Disaster Recovery Plan (DRP) และรายงานผลการซ้อมดำเนินการตามแผน', 'แผน DRP และบันทึกผลการซ้อมกู้คืนระบบหลังภัยพิบัติ', NULL, NULL),
('4.1', '4', 1, 'การจัดระบบ Service Desk', 'จุดรับแจ้งบริการ ขั้นตอนการทำงาน ทั้งในและนอกเวลาราชการ', NULL, NULL),
('4.2', '4', 2, 'ข้อตกลงระดับบริการ (SLA) และผลการดำเนินงานตามข้อตกลงระดับบริการ', 'SLA ที่กำหนดร่วมกับผู้ใช้ระบบ และรายงานผลการปฏิบัติงานตาม SLA', '/information-technology/hait/sla', 'บันทึก / รายงาน SLA'),
('4.3', '4', 3, 'ข้อมูลการบันทึกอุบัติการณ์ อย่างน้อย 3-6 เดือน', 'บันทึกเหตุการณ์ที่ไม่พึงประสงค์ในระบบ IT อย่างน้อย 3-6 เดือน', '/information-technology/hait/incident-reports', 'บันทึกอุบัติการณ์'),
('4.4', '4', 4, 'ข้อมูลการบันทึกกิจกรรมประจำวันของบุคลากรฝ่าย IT ทุกคน ทุกวัน อย่างน้อย 3-6 เดือน', 'กิจกรรมการทำงานประจำวันของบุคลากร IT ทุกคน อย่างน้อย 3-6 เดือน', '/information-technology/hait/activity', 'บันทึกกิจกรรม'),
('5.1', '5', 1, 'ระบบการตรวจสอบคุณภาพผู้ป่วยนอก และผลการตรวจสอบตามแนวทางหลักเกณฑ์ของ TMI', 'คณะกรรมการ วงรอบการตรวจ จำนวนแฟ้มที่สุ่มตรวจแต่ละครั้ง และผลการตรวจสอบ', NULL, NULL),
('5.2', '5', 2, 'ระบบการตรวจสอบคุณภาพผู้ป่วยใน และผลการตรวจสอบตามแนวทางหลักเกณฑ์ของ TMI', 'คณะกรรมการ วงรอบการตรวจ จำนวนแฟ้มที่สุ่มตรวจแต่ละครั้ง และผลการตรวจสอบ', NULL, NULL),
('6.1', '6', 1, 'การวิเคราะห์ระบบเดิม เปรียบเทียบกับระบบใหม่', 'เอกสารวิเคราะห์ปัญหาระบบเดิม ข้อกำหนดความต้องการ และการเปรียบเทียบ', NULL, NULL),
('6.2.1', '6', 2, 'Context Diagram', 'แผนภาพแสดงขอบเขตระบบ (System Boundary) และการเชื่อมต่อกับ External Entity', NULL, NULL),
('6.2.2', '6', 3, 'Data Flow Diagram (DFD)', 'แผนภาพแสดงการไหลของข้อมูลในระบบทุก Level', NULL, NULL),
('6.2.3', '6', 4, 'ER-Diagram', 'แผนภาพ Entity-Relationship แสดงความสัมพันธ์ระหว่าง Entity ในฐานข้อมูล', NULL, NULL),
('6.2.4', '6', 5, 'Data Dictionary', 'รายละเอียดทุก Field ในทุก Table รวมถึง Data Type และ Constraint', NULL, NULL),
('7.1.1', '7', 1, 'ทะเบียน Hardware และตารางสรุป', 'รายการ Hardware ทั้งหมด สถานะ อายุการใช้งาน และแผนการเปลี่ยนทดแทน', NULL, NULL),
('7.1.2', '7', 2, 'ทะเบียน Software ทั้งหมดที่มีใช้อยู่ระบบคอมพิวเตอร์ของโรงพยาบาล', 'รายการ Software License สถานะ วันหมดอายุ และผู้รับผิดชอบ', NULL, NULL),
('7.1.3', '7', 3, 'ทะเบียนอุปกรณ์ Network และ Network Diagram', 'รายการ Network Equipment ทั้งหมด และแผนผังโครงข่ายเครือข่าย', NULL, NULL),
('7.1.4', '7', 4, 'ผลการวิเคราะห์ Utilization ของ Server ทั้งหมด, Intranet และ Internet', 'รายงานการใช้งาน Resource ของระบบ Network และ Server ทั้งหมด', NULL, NULL),
('7.2.1', '7', 5, 'Competency Mapping, Competency Dictionary และ Competency Template ของโรงพยาบาล', 'กรอบสมรรถนะที่กำหนดสำหรับบุคลากร IT ทุกตำแหน่ง', NULL, NULL),
('7.2.2', '7', 6, 'ผลการประเมิน Competency รายบุคคล (รวม CIO) และแผนการพัฒนาสมรรถนะรายบุคคล', 'ผลการประเมินสมรรถนะรายบุคคล และ Individual Development Plan (IDP)', NULL, NULL)
ON CONFLICT (item_key) DO NOTHING;
