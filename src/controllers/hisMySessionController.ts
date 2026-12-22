// ผู้ใช้เคลียร์ session HOSxP ที่ค้างของ "ตัวเอง" (หน้าโฮม)
// ตัวตนมาจาก JWT → users.id_card เท่านั้น ไม่รับเลขบัตร/ชื่อล็อกอินจากหน้าเว็บ
// ล็อกอิน HIS เป็นของผู้ใช้เมื่อ: เลขบัตรตรงกับ opduser.cid (ถ้าว่างใช้ doctor.cid ที่ผูกผ่าน doctorcode — opduser.cid ส่วนใหญ่ไม่ได้กรอก) และชื่อหรือนามสกุลของล็อกอินตรงกัน
// (มีล็อกอินที่ถูกใช้ต่อโดยคนอื่นแต่ยังผูกทะเบียนคนเดิม — ชื่อไม่ตรงเลยต้องให้งาน IT เคลียร์)
import { core_kon, hisPool } from '../db/db';

const bare = (v: unknown) => String(v ?? '').replace(/[\s.\u200b]+/g, '');
const fail = (set: any, status: number, message: string) => { set.status = status; return { success: false, message }; };

async function myLogins(uid: number) {
    const [me] = await core_kon`SELECT id_card, fname, lname FROM users WHERE id = ${uid} AND is_active = 'Y'`;
    const cid = String(me?.id_card ?? '').trim();
    if (!me || !/^\d{13}$/.test(cid)) return { reason: 'no_id' as const, logins: [] as string[], blocked: 0 };
    const [rows]: any = await hisPool.query(
        `SELECT u.loginname, u.name FROM opduser u LEFT JOIN doctor d ON d.code = u.doctorcode
         WHERE COALESCE(NULLIF(TRIM(u.cid), ''), TRIM(d.cid)) = ?`,
        [cid],
    );
    const names = [bare(me.fname), bare(me.lname)].filter(n => n.length >= 2);
    const mine = rows.filter((r: any) => names.some(n => bare(r.name).includes(n)));
    return {
        reason: mine.length ? null : rows.length ? 'name_mismatch' as const : 'no_match' as const,
        logins: mine.map((r: any) => String(r.loginname)) as string[],
        blocked: rows.length - mine.length,
    };
}

// GET /my-sessions — session HOSxP ของฉันที่ยังค้างอยู่
export const getMySessions = async ({ user, set }: any) => {
    try {
        const { reason, logins, blocked } = await myLogins(Number(user.id));
        if (!logins.length) return { success: true, data: { reason, blocked, sessions: [] } };
        const [sessions]: any = await hisPool.query(
            `SELECT onlineid, kskloginname AS login, computername, department, DATE_FORMAT(ksklogintime, '%Y-%m-%d %H:%i') AS login_time
             FROM onlineuser WHERE kskloginname IN (?) ORDER BY ksklogintime`,
            [logins],
        );
        return { success: true, data: { reason: null, blocked, sessions } };
    } catch (e: any) {
        console.error('[HIS] my sessions:', e?.message);
        return fail(set, 502, 'เชื่อมต่อ HOSxP ไม่ได้ กรุณาลองใหม่');
    }
};

// DELETE /my-sessions { ids } — เคลียร์เฉพาะของตัวเอง (หาเจ้าของใหม่ทุกครั้ง · id ของคนอื่นไม่ถูกลบ)
export const clearMySessions = async ({ body, user, set }: any) => {
    try {
        const ids = [...new Set((body?.ids ?? []).map(String))];
        if (!ids.length) return fail(set, 400, 'กรุณาเลือกเครื่องที่ต้องการเคลียร์');
        const { logins } = await myLogins(Number(user.id));
        if (!logins.length) return fail(set, 403, 'ไม่พบล็อกอิน HOSxP ที่เลขบัตรประชาชนตรงกับคุณ');
        const [result]: any = await hisPool.query('DELETE FROM onlineuser WHERE onlineid IN (?) AND kskloginname IN (?)', [ids, logins]);
        console.log(`[HIS] user ${user.id} cleared own sessions: ${result.affectedRows}`);
        if (!result.affectedRows) return fail(set, 404, 'ไม่พบ session ของคุณแล้ว ลองล็อกอิน HOSxP อีกครั้ง');
        return { success: true, data: { cleared: result.affectedRows } };
    } catch (e: any) {
        console.error('[HIS] clear my sessions:', e?.message);
        return fail(set, 502, 'เคลียร์ไม่สำเร็จ กรุณาลองใหม่');
    }
};
