// รูปบุคลากร — HR/ADMIN เพิ่ม/เปลี่ยน/ลบ ที่หน้าทะเบียนบุคลากร · ตาราง src/db/user_photos.sql
// ผู้ที่ login แล้วดูรูปได้ (เหมือนชื่อ/ตำแหน่งที่เห็นกันในระบบอยู่แล้ว) — คืนเป็นไฟล์ภาพตรง ๆ ให้ <img> ใช้ได้
import { core_kon } from '../db/db';
import { isHrOrAdmin } from '../services/leaveSubject';

const MAX_BYTES = 1024 * 1024;          // หน้าเว็บย่อเป็น JPEG ด้านยาวไม่เกิน 800px ปกติ < 150KB
const TYPES: Record<string, (b: Buffer) => boolean> = {
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': (b) => b.toString('hex', 0, 8) === '89504e470d0a1a0a',
    'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};

const fail = (set: any, status: number, message: string) => { set.status = status; return { success: false, message }; };

/** data URL → { mime, buf } หรือข้อความผิดพลาด — ตรวจชนิดจากเนื้อไฟล์จริง ไม่เชื่อแค่ส่วนหัว */
export const parsePhoto = (v: unknown): { mime: string; buf: Buffer } | string => {
    const m = typeof v === 'string' ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(v) : null;
    if (!m) return 'รูปต้องเป็นไฟล์ JPEG, PNG หรือ WebP';
    const mime = m[1]!, buf = Buffer.from(m[2]!, 'base64');
    if (buf.length > MAX_BYTES) return `รูปใหญ่เกิน ${MAX_BYTES / 1024 / 1024} MB`;
    if (buf.length < 16 || !TYPES[mime]!(buf)) return 'ไฟล์รูปไม่ถูกต้อง';
    return { mime, buf };
};

const sendPhoto = async (uid: number, set: any) => {
    if (!Number.isInteger(uid) || uid <= 0) return fail(set, 400, 'รหัสบุคลากรไม่ถูกต้อง');
    const [row] = await core_kon`SELECT image, mime FROM user_photos WHERE user_id = ${uid}`;
    if (!row) return fail(set, 404, 'ยังไม่มีรูป');
    return new Response(row.image, {
        headers: {
            'Content-Type': row.mime,
            // URL มี ?v=<updated_at> กำกับ (ทะเบียน/ตั้งค่าบัญชี) — แคชสั้น ๆ พอ เปลี่ยนรูปแล้วเห็นเร็ว
            'Cache-Control': 'private, max-age=300',
            'X-Content-Type-Options': 'nosniff',
        },
    });
};

export const getUserPhoto = async ({ params, set }: any) => {
    try { return await sendPhoto(Number(params.id), set); }
    catch (e: any) { console.error('[photo] get:', e?.message); return fail(set, 500, 'โหลดรูปไม่สำเร็จ'); }
};

export const getMyPhoto = async ({ user, set }: any) => {
    try { return await sendPhoto(Number(user?.id), set); }
    catch (e: any) { console.error('[photo] me:', e?.message); return fail(set, 500, 'โหลดรูปไม่สำเร็จ'); }
};

// body { image: 'data:image/jpeg;base64,...' }
export const setUserPhoto = async ({ params, body, user, set }: any) => {
    try {
        const actor = Number(user?.id);
        if (!(await isHrOrAdmin(actor))) return fail(set, 403, 'การเพิ่ม/เปลี่ยนรูปบุคลากรทำได้เฉพาะงานทรัพยากรบุคคลและผู้ดูแลระบบ');
        const uid = Number(params.id);
        const photo = parsePhoto(body?.image);
        if (typeof photo === 'string') return fail(set, 400, photo);
        const [exists] = await core_kon`SELECT 1 FROM users WHERE id = ${uid}`;
        if (!exists) return fail(set, 404, 'ไม่พบบุคลากร');
        const row = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`INSERT INTO user_photos (user_id, image, mime, size_bytes, updated_by)
                VALUES (${uid}, ${photo.buf}, ${photo.mime}, ${photo.buf.length}, ${actor})
                ON CONFLICT (user_id) DO UPDATE SET image = EXCLUDED.image, mime = EXCLUDED.mime,
                    size_bytes = EXCLUDED.size_bytes, updated_by = EXCLUDED.updated_by, updated_at = NOW()
                RETURNING updated_at`;
            await sql`INSERT INTO user_photo_log (user_id, action, actor_id) VALUES (${uid}, 'set', ${actor})`;
            return r;
        });
        return { success: true, data: { photo_updated_at: row.updated_at }, message: 'บันทึกรูปแล้ว' };
    } catch (e: any) {
        console.error('[photo] set:', e?.message);
        return fail(set, 500, 'บันทึกรูปไม่สำเร็จ');
    }
};

export const deleteUserPhoto = async ({ params, user, set }: any) => {
    try {
        const actor = Number(user?.id);
        if (!(await isHrOrAdmin(actor))) return fail(set, 403, 'การลบรูปบุคลากรทำได้เฉพาะงานทรัพยากรบุคคลและผู้ดูแลระบบ');
        const uid = Number(params.id);
        const deleted = await core_kon.begin(async (sql: any) => {
            const r = await sql`DELETE FROM user_photos WHERE user_id = ${uid}`;
            if (r.count) await sql`INSERT INTO user_photo_log (user_id, action, actor_id) VALUES (${uid}, 'delete', ${actor})`;
            return r.count > 0;
        });
        return { success: true, data: { deleted } };
    } catch (e: any) {
        console.error('[photo] delete:', e?.message);
        return fail(set, 500, 'ลบรูปไม่สำเร็จ');
    }
};
