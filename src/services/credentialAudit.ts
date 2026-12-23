// ข้อมูลยืนยันตัวตน (username / รหัสผ่าน / เลขบัตรประชาชน) — ประวัติการแก้ไขและกติกาว่าใครแก้ของใครได้
// ใช้ร่วมกันทั้งหน้าจัดการบัญชี (/user-credentials) และทะเบียนบุคลากร (PUT /users/:id)
import { core_kon } from '../db/db';

export const maskTail = (v: string) => (v && v.length >= 4 ? `****${v.slice(-4)}` : '****');

export interface CredentialAuditEntry {
    targetId: number; targetUsername?: string | null;
    actorId: number; actorUsername?: string | null;
    field: string; oldValue?: string | null; newValue?: string | null; ip?: string | null;
}
const insertAudit = (sql: any, e: CredentialAuditEntry) => sql`
    INSERT INTO user_credential_audit
        (target_user_id, target_username, actor_user_id, actor_username, field, old_value, new_value, client_ip)
    VALUES (${e.targetId}, ${e.targetUsername ?? null}, ${e.actorId}, ${e.actorUsername ?? null},
            ${e.field}, ${e.oldValue ?? null}, ${e.newValue ?? null}, ${e.ip ?? null})`;

export async function writeCredentialAudit(entry: CredentialAuditEntry) {
    try {
        await insertAudit(core_kon, entry);
    } catch (e: any) {
        // audit ล้มเหลวต้องไม่ทำให้การแก้ไขล่ม แต่ต้องเห็นใน log ฝั่ง server
        console.error('[credential] เขียน audit ไม่สำเร็จ:', e?.message);
    }
}
/** เขียนใน transaction เดียวกับการแก้ไข — บันทึกประวัติไม่ได้ = ไม่แก้ */
export const writeCredentialAuditTx = insertAudit;

/** บัญชี ADMIN แก้ได้โดย ADMIN เท่านั้น — กันผู้ดูแลระดับรองตั้งรหัส/เปลี่ยนปลายทาง OTP แล้วยึดบัญชีสิทธิ์สูงสุด */
export async function canEditCredentialOf(actorId: number, targetId: number): Promise<boolean> {
    const rows = await core_kon`
        SELECT DISTINCT mu.user_id FROM core_kon.user_m_users_roles mu JOIN core_kon.user_roles r ON r.id = mu.role_id
        WHERE mu.user_id IN (${actorId}, ${targetId}) AND UPPER(r.role_name) = 'ADMIN'`;
    const admins = new Set(rows.map((r: any) => Number(r.user_id)));
    return !admins.has(targetId) || admins.has(actorId);
}
