-- ประวัติการเคลียร์ session HOSxP (ใครเคลียร์ของใคร เมื่อไหร่ จากเครื่องไหน)
-- เคลียร์แล้วแถวใน HIS (onlineuser) หายไปถาวร จึงต้องเก็บสำเนาข้อมูลที่ลบไว้ตรวจย้อนหลังที่นี่
-- รันซ้ำได้ · ไม่แตะฐานข้อมูล HIS
CREATE TABLE IF NOT EXISTS his_session_clear_logs (
    id            BIGSERIAL PRIMARY KEY,
    actor_user_id INT NOT NULL,             -- ผู้กดเคลียร์ (users.id)
    source        VARCHAR(10) NOT NULL,     -- self = เคลียร์ของตัวเอง | it = เจ้าหน้าที่ IT
    onlineid      VARCHAR(50) NOT NULL,
    his_login     VARCHAR(50),
    computername  VARCHAR(50),
    login_time    VARCHAR(20),
    client_ip     VARCHAR(64),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_his_clear_actor   ON his_session_clear_logs(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_his_clear_created ON his_session_clear_logs(created_at);
