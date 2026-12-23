// ผู้ใช้เคลียร์ session HOSxP ที่ค้างของ "ตัวเอง" (หน้าโฮม)
// ตัวตนมาจาก JWT → users.id_card เท่านั้น ไม่รับเลขบัตร/ชื่อล็อกอินจากหน้าเว็บ
// เจ้าของล็อกอิน = doctor.cid ตรงกับเลขบัตรของผู้ใช้ และ opduser.doctorcode = doctor.code
// ล็อกอินที่ชื่อใน HIS ไม่ตรงกับเจ้าของเลขบัตร (บัญชีใช้ร่วมกัน เช่น "เจ้าหน้าที่..." หรือคนอื่นใช้ต่อ) ยังเคลียร์ได้ตามเงื่อนไขนี้
// แต่ส่ง other_name กลับไปให้หน้าเว็บเตือน และไม่เลือกให้ล่วงหน้า
import { core_kon, hisPool } from '../db/db';
import { clearHisSessions } from '../services/hisSessionClear';
import { clientIp } from '../utils/clientIp';

const bare = (v: unknown) => String(v ?? '').replace(/[\s.\u200b]+/g, '');
const fail = (set: any, status: number, message: string) => { set.status = status; return { success: false, message }; };

// จำกัดความถี่ต่อผู้ใช้ (ใช้ users.id จาก JWT ไม่ใช้ IP ซึ่งปลอมได้)
const LIMIT = 10, WINDOW_MS = 10 * 60_000;
const recent = new Map<number, number[]>();
const tooOften = (uid: number) => {
    const now = Date.now();
    const hits = (recent.get(uid) ?? []).filter(t => now - t < WINDOW_MS);
    if (hits.length >= LIMIT) return true;
    recent.set(uid, [...hits, now]);
    if (recent.size > 5000) for (const [k, v] of recent) if (now - v[v.length - 1] >= WINDOW_MS) recent.delete(k);
    return false;
};

async function myLogins(uid: number) {
    const [me] = await core_kon`SELECT id_card, fname, lname FROM users WHERE id = ${uid} AND is_active = 'Y'`;
    const cid = String(me?.id_card ?? '').trim();
    if (!me || !/^\d{13}$/.test(cid)) return { reason: 'no_id' as const, logins: new Map<string, string | null>() };
    const [rows]: any = await hisPool.query(
        `SELECT op.loginname, op.name FROM doctor a INNER JOIN opduser op ON op.doctorcode = a.code WHERE a.cid = ?`, [cid]);
    const names = [bare(me.fname), bare(me.lname)].filter(n => n.length >= 2);
    // ค่า = ชื่อใน HIS เมื่อไม่ตรงกับเจ้าของเลขบัตร (null = ชื่อตรง)
    const logins = new Map<string, string | null>(rows.map((r: any) => [
        String(r.loginname), names.some(n => bare(r.name).includes(n)) ? null : (String(r.name ?? '').trim() || 'ไม่ระบุชื่อ'),
    ]));
    return { reason: logins.size ? null : 'no_match' as const, logins };
}

// GET /my-sessions — session HOSxP ของฉันที่ยังค้างอยู่
export const getMySessions = async ({ user, set }: any) => {
    set.headers['Cache-Control'] = 'no-store';
    try {
        const { reason, logins } = await myLogins(Number(user.id));
        if (!logins.size) return { success: true, data: { reason, sessions: [] } };
        const [rows]: any = await hisPool.query(
            `SELECT onlineid, kskloginname AS login, computername, department, DATE_FORMAT(ksklogintime, '%Y-%m-%d %H:%i') AS login_time
             FROM onlineuser WHERE kskloginname IN (?) ORDER BY ksklogintime`,
            [[...logins.keys()]],
        );
        // MySQL เทียบชื่อล็อกอินไม่สนตัวพิมพ์ — เทียบแบบเดียวกันเมื่อหาชื่อ
        const nameOf = new Map([...logins].map(([k, v]) => [k.toLowerCase(), v]));
        const sessions = rows.map((r: any) => ({ ...r, other_name: nameOf.get(String(r.login).toLowerCase()) ?? null }));
        return { success: true, data: { reason: null, sessions } };
    } catch (e: any) {
        console.error('[HIS] my sessions:', e?.message);
        return fail(set, 502, 'เชื่อมต่อ HOSxP ไม่ได้ กรุณาลองใหม่');
    }
};

// DELETE /my-sessions { ids } — เคลียร์เฉพาะของตัวเอง (หาเจ้าของใหม่ทุกครั้ง · id ของคนอื่นไม่ถูกลบ)
export const clearMySessions = async ({ body, user, set, request, server }: any) => {
    try {
        const uid = Number(user.id);
        const ids = [...new Set((body?.ids ?? []).map(String))] as string[];
        if (!ids.length) return fail(set, 400, 'กรุณาเลือกเครื่องที่ต้องการเคลียร์');
        if (tooOften(uid)) return fail(set, 429, 'เคลียร์ถี่เกินไป กรุณารอ 10 นาที หรือติดต่องานคอมพิวเตอร์');
        const { logins } = await myLogins(uid);
        if (!logins.size) return fail(set, 403, 'ไม่พบล็อกอิน HOSxP ที่เลขบัตรประชาชนตรงกับคุณ');
        const cleared = await clearHisSessions(ids, [...logins.keys()], { userId: uid, source: 'self', ip: clientIp(request, server) });
        if (!cleared) return fail(set, 404, 'ไม่พบ session ของคุณแล้ว ลองล็อกอิน HOSxP อีกครั้ง');
        return { success: true, data: { cleared } };
    } catch (e: any) {
        console.error('[HIS] clear my sessions:', e?.message);
        return fail(set, 502, 'เคลียร์ไม่สำเร็จ กรุณาลองใหม่');
    }
};
