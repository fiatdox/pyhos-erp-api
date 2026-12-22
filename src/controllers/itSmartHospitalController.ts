// Smart Hospital — ไฟล์หลักฐานรายข้อประเมิน (คะแนนยังเก็บฝั่งเบราว์เซอร์)
// ตาราง src/db/it_smart_hospital.sql · ไฟล์เก็บที่ uploads/it-smart-hospital/<uuid>.<ext> · สิทธิ์ = เจ้าหน้าที่ IT (กั้นที่ itSmartHospitalRoutes)
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { core_kon } from '../db/db';

const UPLOAD_DIR = join(process.cwd(), 'uploads', 'it-smart-hospital');
await mkdir(UPLOAD_DIR, { recursive: true }).catch(() => {});

/** รหัสข้อประเมิน: ด้าน.ข้อ เช่น 1.1, 2.10 */
const ITEM_KEY = /^[1-9]\.\d{1,2}$/;

const MIME: Record<string, string> = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const INLINE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;   // เท่าเพดาน body ของ middleware Next (10MB)
const MAX_PER_ITEM = 30;

const fail = (set: any, status: number, message: string, field?: string) => { set.status = status; return { success: false, message, ...(field ? { field } : {}) }; };

// GET /files — ไฟล์หลักฐานทุกข้อ { [item_key]: File[] }
export const listSmartHospitalFiles = async ({ set }: any) => {
    try {
        const rows = await core_kon`SELECT f.id, f.item_key, f.original_name, f.mime, f.size_bytes, f.uploaded_at,
                CASE WHEN f.uploaded_by IS NULL THEN NULL ELSE CONCAT(u.pname, u.fname, ' ', u.lname) END AS uploaded_by_name
            FROM it_smart_hospital_files f LEFT JOIN users u ON u.id = f.uploaded_by ORDER BY f.uploaded_at, f.id`;
        const byItem: Record<string, any[]> = {};
        for (const { item_key, ...rest } of rows) (byItem[item_key] ??= []).push(rest);
        return { success: true, data: byItem };
    } catch (e: any) {
        console.error('[SmartHospital] list:', e?.message);
        return fail(set, 500, 'โหลดไฟล์หลักฐานไม่สำเร็จ');
    }
};

// POST /items/:key/files (multipart: file)
export const uploadSmartHospitalFile = async ({ params, body, user, set }: any) => {
    try {
        const key = String(params.key);
        if (!ITEM_KEY.test(key)) return fail(set, 404, 'ไม่พบข้อประเมิน');
        const file: File | null = body?.file instanceof File && body.file.size > 0 ? body.file : null;
        if (!file) return fail(set, 400, 'กรุณาเลือกไฟล์', 'file');
        const nameExt = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
        const ext = MIME[nameExt] ? nameExt : (Object.keys(MIME).find(k => MIME[k] === String(file.type).toLowerCase()) ?? '');
        if (!MIME[ext]) return fail(set, 400, 'รองรับเฉพาะ PDF, รูปภาพ (jpg, png, webp) และไฟล์ Word/Excel/PowerPoint', 'file');
        if (file.size > MAX_BYTES) return fail(set, 400, 'ไฟล์มีขนาดเกิน 10MB', 'file');
        const [{ n }] = await core_kon`SELECT count(*)::int AS n FROM it_smart_hospital_files WHERE item_key = ${key}`;
        if (n >= MAX_PER_ITEM) return fail(set, 400, `แนบได้ไม่เกิน ${MAX_PER_ITEM} ไฟล์ต่อข้อ`, 'file');

        const stored = `${crypto.randomUUID()}.${ext}`;
        await Bun.write(join(UPLOAD_DIR, stored), file);
        try {
            const original = (file.name.split(/[\\/]/).pop() || `file.${ext}`).slice(0, 255);
            const uid = Number(user?.id);
            const [row] = await core_kon`INSERT INTO it_smart_hospital_files (item_key, file_name, original_name, mime, size_bytes, uploaded_by)
                VALUES (${key}, ${stored}, ${original}, ${MIME[ext]}, ${file.size}, ${uid})
                RETURNING id, item_key, original_name, mime, size_bytes, uploaded_at`;
            const [u] = await core_kon`SELECT CONCAT(pname, fname, ' ', lname) AS name FROM users WHERE id = ${uid}`;
            set.status = 201;
            return { success: true, data: { ...row, uploaded_by_name: u?.name ?? null } };
        } catch (e) {
            await unlink(join(UPLOAD_DIR, stored)).catch(() => {});
            throw e;
        }
    } catch (e: any) {
        console.error('[SmartHospital] upload:', e?.message);
        return fail(set, 500, 'แนบไฟล์ไม่สำเร็จ');
    }
};

// GET /files/:id — สตรีมไฟล์ (PDF/รูปเปิดในเบราว์เซอร์ · Office ดาวน์โหลด)
export const getSmartHospitalFile = async ({ params, set }: any) => {
    try {
        const [f] = await core_kon`SELECT file_name, original_name, mime FROM it_smart_hospital_files WHERE id = ${Number(params.id)}`;
        if (!f) return fail(set, 404, 'ไม่พบไฟล์หลักฐาน');
        const file = Bun.file(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!));
        if (!(await file.exists())) return fail(set, 404, 'ไม่พบไฟล์ในเซิร์ฟเวอร์');
        set.headers['content-type'] = f.mime;
        set.headers['content-disposition'] = `${INLINE.has(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`;
        set.headers['x-content-type-options'] = 'nosniff';
        return file;
    } catch (e: any) {
        console.error('[SmartHospital] file:', e?.message);
        return fail(set, 500, 'เปิดไฟล์ไม่สำเร็จ');
    }
};

// DELETE /files/:id
export const deleteSmartHospitalFile = async ({ params, set }: any) => {
    try {
        const [f] = await core_kon`DELETE FROM it_smart_hospital_files WHERE id = ${Number(params.id)} RETURNING file_name`;
        if (!f) return fail(set, 404, 'ไม่พบไฟล์หลักฐาน');
        await unlink(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!)).catch(() => {});
        return { success: true, data: { deleted: true } };
    } catch (e: any) {
        console.error('[SmartHospital] delete:', e?.message);
        return fail(set, 500, 'ลบไฟล์ไม่สำเร็จ');
    }
};
