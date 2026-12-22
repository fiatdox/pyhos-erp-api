// HAIT Star — ความคืบหน้าการจัดทำเอกสารรายหัวข้อ (0–100%) + คำอธิบายหลักฐาน + เอกสารแนบ
// ตาราง src/db/it_hait.sql · ไฟล์เก็บที่ uploads/it-hait/<uuid>.<ext> · สิทธิ์ = เจ้าหน้าที่ IT (กั้นที่ itHaitRoutes)
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { core_kon } from '../db/db';

const UPLOAD_DIR = join(process.cwd(), 'uploads', 'it-hait');
await mkdir(UPLOAD_DIR, { recursive: true }).catch(() => {});

/** หัวข้อต้องมีในเกณฑ์ (it_hait_topics) */
const topicExists = async (key: string) => key.length <= 20 && (await core_kon`SELECT 1 FROM it_hait_topics WHERE item_key = ${key}`).length > 0;

// สถานะจากร้อยละ: 0 = ยังไม่เริ่ม · 1–99 = กำลังดำเนินการ · 100 = เสร็จสมบูรณ์
type Status = 'not_started' | 'in_progress' | 'done';
const STATUS_LABEL: Record<Status, string> = { not_started: 'ยังไม่เริ่ม', in_progress: 'กำลังดำเนินการ', done: 'เสร็จสมบูรณ์' };
const statusOf = (p: number): Status => p >= 100 ? 'done' : p > 0 ? 'in_progress' : 'not_started';
/** สรุปกลุ่มหัวข้อ: ร้อยละ = ค่าเฉลี่ยร้อยละของทุกหัวข้อ (ทศนิยม 1 ตำแหน่ง) */
const summarize = (items: { progress: number; status: Status; files: unknown[] }[]) => {
    const n = items.length;
    const sum = items.reduce((a, i) => a + i.progress, 0);
    return {
        topics: n,
        percent: n ? Math.round((sum / n) * 10) / 10 : 0,
        done: items.filter(i => i.status === 'done').length,
        in_progress: items.filter(i => i.status === 'in_progress').length,
        not_started: items.filter(i => i.status === 'not_started').length,
        files: items.reduce((a, i) => a + i.files.length, 0),
        topics_without_files: items.filter(i => i.files.length === 0).length,
    };
};

const MIME: Record<string, string> = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
/** เปิดดูในเบราว์เซอร์ได้ — ไฟล์ Office ให้ดาวน์โหลด */
const INLINE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;   // เท่าเพดาน body ของ middleware Next (10MB)
const MAX_PER_ITEM = 30;
const MAX_DETAIL = 5000;

const fail = (set: any, status: number, message: string, field?: string) => { set.status = status; return { success: false, message, ...(field ? { field } : {}) }; };

// GET / — หมวด → หัวข้อ (เกณฑ์ + ร้อยละ + สถานะ + คำอธิบาย + ไฟล์แนบ) พร้อมสรุปร้อยละรายหมวดและภาพรวม
export const getHait = async ({ set }: any) => {
    try {
        const sections = await core_kon`SELECT code, no_label, title, subtitle, color, icon, document_count FROM it_hait_sections ORDER BY sort_order, code`;
        const topics = await core_kon`SELECT t.item_key, t.section_code, t.title, t.description, t.linked_page, t.linked_label,
                COALESCE(i.progress, 0)::int AS progress, i.detail, i.updated_at,
                CASE WHEN i.updated_by IS NULL THEN NULL ELSE CONCAT(u.pname, u.fname, ' ', u.lname) END AS updated_by_name
            FROM it_hait_topics t LEFT JOIN it_hait_items i ON i.item_key = t.item_key LEFT JOIN users u ON u.id = i.updated_by
            ORDER BY t.sort_order, t.item_key`;
        const files = await core_kon`SELECT f.id, f.item_key, f.original_name, f.mime, f.size_bytes, f.uploaded_at,
                CASE WHEN f.uploaded_by IS NULL THEN NULL ELSE CONCAT(u.pname, u.fname, ' ', u.lname) END AS uploaded_by_name
            FROM it_hait_files f LEFT JOIN users u ON u.id = f.uploaded_by ORDER BY f.uploaded_at, f.id`;

        const filesOf = new Map<string, any[]>();
        for (const f of files) {
            const { item_key, ...rest } = f;
            (filesOf.get(item_key) ?? filesOf.set(item_key, []).get(item_key)!).push(rest);
        }
        const outSections = sections.map((s: any) => {
            const items = topics.filter((t: any) => t.section_code === s.code).map((t: any) => {
                const status = statusOf(t.progress);
                return {
                    key: t.item_key, no: t.item_key, title: t.title, description: t.description,
                    linked_page: t.linked_page, linked_label: t.linked_label,
                    progress: t.progress, status, status_label: STATUS_LABEL[status],
                    detail: t.detail, updated_at: t.updated_at, updated_by_name: t.updated_by_name,
                    files: filesOf.get(t.item_key) ?? [],
                };
            });
            return { ...s, summary: summarize(items), items };
        });
        const all = outSections.flatMap((s: any) => s.items);
        const last = all.map((i: any) => i.updated_at).filter(Boolean).sort((a: any, b: any) => +new Date(b) - +new Date(a))[0] ?? null;
        return { success: true, data: { summary: { ...summarize(all), last_updated_at: last }, sections: outSections } };
    } catch (e: any) {
        console.error('[ItHait] get:', e?.message);
        return fail(set, 500, 'โหลดข้อมูลไม่สำเร็จ');
    }
};

// PUT /items/:key — บันทึกร้อยละความคืบหน้า + คำอธิบาย
export const saveHaitItem = async ({ params, body, user, set }: any) => {
    try {
        const key = String(params.key);
        if (!(await topicExists(key))) return fail(set, 404, 'ไม่พบหัวข้อ');
        const progress = Number(body?.progress);
        if (!Number.isInteger(progress) || progress < 0 || progress > 100) return fail(set, 400, 'ร้อยละต้องเป็นจำนวนเต็ม 0–100', 'progress');
        const detail = String(body?.detail ?? '').trim();
        if (detail.length > MAX_DETAIL) return fail(set, 400, `คำอธิบายยาวเกิน ${MAX_DETAIL} ตัวอักษร`, 'detail');
        const uid = Number(user?.id);
        const [row] = await core_kon`INSERT INTO it_hait_items (item_key, progress, detail, updated_by, updated_at)
            VALUES (${key}, ${progress}, ${detail || null}, ${uid}, now())
            ON CONFLICT (item_key) DO UPDATE SET progress = EXCLUDED.progress, detail = EXCLUDED.detail, updated_by = EXCLUDED.updated_by, updated_at = now()
            RETURNING item_key, progress, detail, updated_at`;
        const [u] = await core_kon`SELECT CONCAT(pname, fname, ' ', lname) AS name FROM users WHERE id = ${uid}`;
        return { success: true, data: { ...row, status: statusOf(row.progress), status_label: STATUS_LABEL[statusOf(row.progress)], updated_by_name: u?.name ?? null } };
    } catch (e: any) {
        console.error('[ItHait] save:', e?.message);
        return fail(set, 500, 'บันทึกไม่สำเร็จ');
    }
};

// POST /items/:key/files (multipart: file)
export const uploadHaitFile = async ({ params, body, user, set }: any) => {
    try {
        const key = String(params.key);
        if (!(await topicExists(key))) return fail(set, 404, 'ไม่พบหัวข้อ');
        const file: File | null = body?.file instanceof File && body.file.size > 0 ? body.file : null;
        if (!file) return fail(set, 400, 'กรุณาเลือกไฟล์', 'file');
        const nameExt = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
        const ext = MIME[nameExt] ? nameExt : (Object.keys(MIME).find(k => MIME[k] === String(file.type).toLowerCase()) ?? '');
        if (!MIME[ext]) return fail(set, 400, 'รองรับเฉพาะ PDF, รูปภาพ (jpg, png, webp) และไฟล์ Word/Excel/PowerPoint', 'file');
        if (file.size > MAX_BYTES) return fail(set, 400, 'ไฟล์มีขนาดเกิน 10MB', 'file');
        const [{ n }] = await core_kon`SELECT count(*)::int AS n FROM it_hait_files WHERE item_key = ${key}`;
        if (n >= MAX_PER_ITEM) return fail(set, 400, `แนบได้ไม่เกิน ${MAX_PER_ITEM} ไฟล์ต่อหัวข้อ`, 'file');

        const stored = `${crypto.randomUUID()}.${ext}`;
        await Bun.write(join(UPLOAD_DIR, stored), file);
        try {
            const original = (file.name.split(/[\\/]/).pop() || `file.${ext}`).slice(0, 255);
            const uid = Number(user?.id);
            const [row] = await core_kon`INSERT INTO it_hait_files (item_key, file_name, original_name, mime, size_bytes, uploaded_by)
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
        console.error('[ItHait] upload:', e?.message);
        return fail(set, 500, 'แนบไฟล์ไม่สำเร็จ');
    }
};

// GET /files/:id — สตรีมไฟล์ (PDF/รูปเปิดในเบราว์เซอร์ · Office ดาวน์โหลด)
export const getHaitFile = async ({ params, set }: any) => {
    try {
        const [f] = await core_kon`SELECT file_name, original_name, mime FROM it_hait_files WHERE id = ${Number(params.id)}`;
        if (!f) return fail(set, 404, 'ไม่พบไฟล์แนบ');
        const file = Bun.file(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!));
        if (!(await file.exists())) return fail(set, 404, 'ไม่พบไฟล์ในเซิร์ฟเวอร์');
        set.headers['content-type'] = f.mime;
        set.headers['content-disposition'] = `${INLINE.has(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`;
        set.headers['x-content-type-options'] = 'nosniff';
        return file;
    } catch (e: any) {
        console.error('[ItHait] file:', e?.message);
        return fail(set, 500, 'เปิดไฟล์ไม่สำเร็จ');
    }
};

// DELETE /files/:id
export const deleteHaitFile = async ({ params, set }: any) => {
    try {
        const [f] = await core_kon`DELETE FROM it_hait_files WHERE id = ${Number(params.id)} RETURNING file_name`;
        if (!f) return fail(set, 404, 'ไม่พบไฟล์แนบ');
        await unlink(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!)).catch(() => {});
        return { success: true, data: { deleted: true } };
    } catch (e: any) {
        console.error('[ItHait] delete:', e?.message);
        return fail(set, 500, 'ลบไฟล์ไม่สำเร็จ');
    }
};
