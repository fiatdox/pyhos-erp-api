// ระบบขอพัฒนาระบบ — ผู้ใช้ยื่นคำขอ + แนบเอกสาร · เจ้าหน้าที่ IT จัดการหลังบ้าน
// ตาราง src/db/it_dev_request.sql · ไฟล์เก็บที่ uploads/it-dev-request/<uuid>.<ext>
// สิทธิ์: ทุกคนที่ล็อกอินยื่น/ดูคำขอของตัวเอง · เจ้าหน้าที่ IT (IT_ROLES) เห็นและจัดการทุกคำขอ
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { core_kon } from '../db/db';

const UPLOAD_DIR = join(process.cwd(), 'uploads', 'it-dev-request');
await mkdir(UPLOAD_DIR, { recursive: true }).catch(() => {});

export const IT_ROLES = ['ADMIN', 'CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF'];

// ประเภทที่ยื่นใหม่ได้ (คำขอเก่าอาจเป็น report/other — ขอรายงาน/ข้อมูลใช้ระบบขอข้อมูลแยกต่างหาก)
const TYPES = ['new', 'improve'] as const;
const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const STATUSES = ['pending', 'reviewing', 'approved', 'in_progress', 'testing', 'done', 'rejected', 'cancelled'] as const;
export const STATUS_LABEL: Record<string, string> = {
    pending: 'รอพิจารณา', reviewing: 'กำลังพิจารณา', approved: 'อนุมัติ รอคิวพัฒนา', in_progress: 'กำลังพัฒนา',
    testing: 'ทดสอบ/ตรวจรับ', done: 'ส่งมอบแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ผู้ขอยกเลิก',
};
const PRIORITY_LABEL: Record<string, string> = { low: 'ต่ำ', normal: 'ปกติ', high: 'สูง', urgent: 'เร่งด่วน' };
/** สถานะที่ผู้ขอยังแก้ไฟล์แนบ/ยกเลิกเองได้ */
const OPEN_FOR_REQUESTER = new Set(['pending', 'reviewing']);
/** สถานะที่งาน IT ตั้งได้ (ยกเลิกเป็นของผู้ขอเท่านั้น) */
const STAFF_STATUSES = new Set(STATUSES.filter(s => s !== 'cancelled'));

// Word / Excel / PowerPoint / PDF เท่านั้น
const MIME: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
// เอกสารเทคนิคของผู้พัฒนา (เห็นเฉพาะงาน IT) — รับรูปภาพ / draw.io / SQL เพิ่มจากเอกสารปกติ
const TECH_KINDS: Record<string, string> = { dict: 'Data Dictionary', dfd: 'DFD', erd: 'ER Diagram' };
const TECH_MIME: Record<string, string> = {
    ...MIME, png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', drawio: 'application/octet-stream', sql: 'application/octet-stream',
};
const INLINE_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg']);
const MAX_TECH_FILES = 10;            // ต่อช่อง
const MAX_BYTES = 10 * 1024 * 1024;   // เท่าเพดาน body ของ middleware Next (10MB)
const MAX_FILES = 10;                 // ต่อคำขอ (รวมทุกไฟล์ของผู้ขอ)
const MAX_TEXT = 5000;

const hasKey = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const fail = (set: any, status: number, message: string, field?: string) => { set.status = status; return { success: false, message, ...(field ? { field } : {}) }; };
const str = (v: unknown, max: number) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const dateOrNull = (v: unknown) => { const s = String(v ?? '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
const asFiles = (v: unknown): File[] => (Array.isArray(v) ? v : v ? [v] : []).filter((f): f is File => f instanceof File && f.size > 0);

async function isItStaff(uid: number) {
    const rows = await core_kon`SELECT r.role_name FROM user_m_users_roles mu JOIN user_roles r ON r.id = mu.role_id WHERE mu.user_id = ${uid}`;
    return rows.some((r: any) => IT_ROLES.includes(String(r.role_name ?? '').toUpperCase()));
}
/** แก้แผนงาน (Gantt) ได้เฉพาะผู้รับงานของคำขอนั้น หรือหัวหน้า — เจ้าหน้าที่ IT คนอื่นดูได้อย่างเดียว */
const PLAN_CHIEF_ROLES = ['CHIEF_GROUP_IT', 'CHIEF_MISSION_IT'];
/** หัวหน้างาน IT — มอบหมาย/เปลี่ยนผู้รับงานได้เฉพาะหัวหน้า */
async function isItChief(uid: number) {
    const rows = await core_kon`SELECT r.role_name FROM user_m_users_roles mu JOIN user_roles r ON r.id = mu.role_id WHERE mu.user_id = ${uid}`;
    return rows.some((r: any) => PLAN_CHIEF_ROLES.includes(String(r.role_name ?? '').toUpperCase()));
}
const canEditPlan = async (uid: number, assignedTo: number | null) => (assignedTo !== null && Number(assignedTo) === uid) || await isItChief(uid);
const userName = async (uid: number) => (await core_kon`SELECT CONCAT(pname, fname, ' ', lname) AS name FROM users WHERE id = ${uid}`)[0]?.name ?? null;

async function addHistory(requestId: number, actorId: number | null, action: string, from: string | null, to: string | null, note?: string | null) {
    await core_kon`INSERT INTO it_dev_request_history (request_id, actor_id, action, from_status, to_status, note)
        VALUES (${requestId}, ${actorId}, ${action}, ${from}, ${to}, ${note ?? null})`;
}

/** ตรวจไฟล์ → นามสกุลที่ใช้เก็บ หรือข้อความผิดพลาด */
function checkFile(file: File): { ext: string } | { error: string } {
    const nameExt = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
    const ext = MIME[nameExt] ? nameExt : (Object.keys(MIME).find(k => MIME[k] === String(file.type).toLowerCase()) ?? '');
    if (!MIME[ext]) return { error: `${file.name}: รองรับเฉพาะ Word, Excel, PowerPoint และ PDF` };
    if (file.size > MAX_BYTES) return { error: `${file.name}: ไฟล์มีขนาดเกิน 10MB` };
    return { ext };
}
function checkTechFile(file: File): { ext: string } | { error: string } {
    const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
    if (!hasKey(TECH_MIME, ext)) return { error: `${file.name}: รองรับรูปภาพ (PNG/JPG), PDF, Word, Excel, PowerPoint, draw.io และ SQL` };
    if (file.size > MAX_BYTES) return { error: `${file.name}: ไฟล์มีขนาดเกิน 10MB` };
    return { ext };
}
async function storeFile(requestId: number, file: File, ext: string, kind: string, uid: number) {
    const stored = `${crypto.randomUUID()}.${ext}`;
    await Bun.write(join(UPLOAD_DIR, stored), file);
    try {
        const original = (file.name.split(/[\\/]/).pop() || `file.${ext}`).slice(0, 255);
        const [row] = await core_kon`INSERT INTO it_dev_request_files (request_id, kind, file_name, original_name, mime, size_bytes, uploaded_by)
            VALUES (${requestId}, ${kind}, ${stored}, ${original}, ${TECH_MIME[ext]}, ${file.size}, ${uid})
            RETURNING id, kind, original_name, mime, size_bytes, uploaded_at`;
        return row;
    } catch (e) {
        await unlink(join(UPLOAD_DIR, stored)).catch(() => {});
        throw e;
    }
}

// running no: DEV-YYYYMM####
async function nextRequestNo(): Promise<string> {
    const now = new Date();
    const prefix = `DEV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const [row] = await core_kon`SELECT COALESCE(MAX(CAST(RIGHT(request_no, 4) AS INT)), 0) AS mx FROM it_dev_requests WHERE request_no LIKE ${prefix + '%'}`;
    return `${prefix}${String(Number(row?.mx ?? 0) + 1).padStart(4, '0')}`;
}

// คอลัมน์รายการ (ใช้ทั้งหน้าผู้ขอและหลังบ้าน)
const listSelect = (where: any) => core_kon`
    SELECT r.id, r.request_no, r.title, r.request_type, r.status, r.priority, r.progress,
           r.expected_date, r.planned_finish, r.created_at, r.updated_at, r.finished_at,
           CONCAT(ru.pname, ru.fname, ' ', ru.lname) AS requester_name, m."name" AS requester_department,
           CASE WHEN r.assigned_to IS NULL THEN NULL ELSE CONCAT(au.pname, au.fname, ' ', au.lname) END AS assigned_name,
           (SELECT count(*)::int FROM it_dev_request_files f WHERE f.request_id = r.id AND f.kind IN ('request', 'staff')) AS file_count
    FROM it_dev_requests r
    JOIN users ru ON ru.id = r.requester_id
    LEFT JOIN missions m ON m.mission_id = ru.mission_id
    LEFT JOIN users au ON au.id = r.assigned_to
    WHERE TRUE ${where}
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 500`;
const withLabel = (rows: any[]) => rows.map(r => ({ ...r, status_label: STATUS_LABEL[r.status] ?? r.status }));

// ── ผู้ขอ ──────────────────────────────────────────────────────────────────

// GET /mine — คำขอของฉัน
export const getMyDevRequests = async ({ user, set }: any) => {
    try {
        return { success: true, data: withLabel(await listSelect(core_kon`AND r.requester_id = ${Number(user.id)}`)) };
    } catch (e: any) {
        console.error('[DevRequest] mine:', e?.message);
        return fail(set, 500, 'โหลดคำขอไม่สำเร็จ');
    }
};

// POST / (multipart) — ยื่นคำขอ ต้องแนบเอกสารอย่างน้อย 1 ไฟล์
export const createDevRequest = async ({ body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const title = str(body?.title, 200);
        if (!title) return fail(set, 400, 'กรุณาระบุชื่อเรื่องที่ขอพัฒนา', 'title');
        const type = String(body?.request_type ?? '');
        if (!(TYPES as readonly string[]).includes(type)) return fail(set, 400, 'กรุณาเลือกประเภทคำขอ', 'request_type');
        const detail = str(body?.detail, MAX_TEXT);
        if (!detail) return fail(set, 400, 'กรุณาระบุรายละเอียดความต้องการ', 'detail');
        const files = asFiles(body?.files);
        if (files.length < 1) return fail(set, 400, 'กรุณาแนบเอกสารประกอบอย่างน้อย 1 ไฟล์', 'files');
        if (files.length > MAX_FILES) return fail(set, 400, `แนบได้ไม่เกิน ${MAX_FILES} ไฟล์`, 'files');
        const checked = files.map(f => ({ f, r: checkFile(f) }));
        const bad = checked.find(c => 'error' in c.r);
        if (bad) return fail(set, 400, (bad.r as { error: string }).error, 'files');

        let requestNo = await nextRequestNo();
        let inserted: any;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                [inserted] = await core_kon`
                    INSERT INTO it_dev_requests (request_no, requester_id, title, request_type, system_name, detail, benefit,
                        users_scope, expected_date, contact_phone)
                    VALUES (${requestNo}, ${uid}, ${title}, ${type}, ${str(body?.system_name, 200)}, ${detail},
                        ${str(body?.benefit, MAX_TEXT)}, ${str(body?.users_scope, 200)}, ${dateOrNull(body?.expected_date)},
                        ${str(body?.contact_phone, 30)})
                    RETURNING id, request_no`;
                break;
            } catch (e: any) {
                if (e?.code === '23505') { requestNo = await nextRequestNo(); continue; }
                throw e;
            }
        }
        if (!inserted) return fail(set, 500, 'ออกเลขคำขอไม่สำเร็จ ลองใหม่อีกครั้ง');
        try {
            for (const { f, r } of checked) await storeFile(inserted.id, f, (r as { ext: string }).ext, 'request', uid);
        } catch (e) {
            // ไฟล์ใดไฟล์หนึ่งบันทึกไม่ได้ → ยกเลิกคำขอทั้งฉบับ (ลบไฟล์ที่บันทึกไปแล้วด้วย)
            const done = await core_kon`SELECT file_name FROM it_dev_request_files WHERE request_id = ${inserted.id}`;
            await core_kon`DELETE FROM it_dev_requests WHERE id = ${inserted.id}`;
            for (const d of done) await unlink(join(UPLOAD_DIR, d.file_name)).catch(() => {});
            throw e;
        }
        await addHistory(inserted.id, uid, 'ยื่นคำขอพัฒนาระบบ', null, 'pending', null);
        set.status = 201;
        return { success: true, data: inserted };
    } catch (e: any) {
        console.error('[DevRequest] create:', e?.message);
        return fail(set, 500, 'ยื่นคำขอไม่สำเร็จ');
    }
};

/** คำขอ + สิทธิ์ของผู้เรียก · null = ไม่พบหรือไม่มีสิทธิ์ (ตอบ 404 ทั้งคู่ ไม่บอกว่ามีคำขอนั้นอยู่) */
async function loadAccessible(id: number, uid: number) {
    const [r] = await core_kon`SELECT * FROM it_dev_requests WHERE id = ${id}`;
    if (!r) return null;
    const staff = await isItStaff(uid);
    if (!staff && r.requester_id !== uid) return null;
    return { r, staff, owner: r.requester_id === uid };
}

// GET /:id — รายละเอียด + ไฟล์ + ประวัติ (ผู้ขอไม่เห็นบันทึกภายใน)
export const getDevRequest = async ({ params, user, set }: any) => {
    try {
        const acc = await loadAccessible(Number(params.id), Number(user.id));
        if (!acc) return fail(set, 404, 'ไม่พบคำขอ');
        const [row] = await core_kon`
            SELECT r.*, CONCAT(ru.pname, ru.fname, ' ', ru.lname) AS requester_name, m."name" AS requester_department,
                   CASE WHEN r.assigned_to IS NULL THEN NULL ELSE CONCAT(au.pname, au.fname, ' ', au.lname) END AS assigned_name
            FROM it_dev_requests r JOIN users ru ON ru.id = r.requester_id
            LEFT JOIN missions m ON m.mission_id = ru.mission_id LEFT JOIN users au ON au.id = r.assigned_to
            WHERE r.id = ${acc.r.id}`;
        const files = await core_kon`
            SELECT f.id, f.kind, f.original_name, f.mime, f.size_bytes, f.uploaded_at, f.uploaded_by,
                   CASE WHEN f.uploaded_by IS NULL THEN NULL ELSE CONCAT(u.pname, u.fname, ' ', u.lname) END AS uploaded_by_name
            FROM it_dev_request_files f LEFT JOIN users u ON u.id = f.uploaded_by
            WHERE f.request_id = ${acc.r.id} ${acc.staff ? core_kon`` : core_kon`AND f.kind IN ('request', 'staff')`} ORDER BY f.uploaded_at, f.id`;
        const history = await core_kon`
            SELECT h.id, h.action, h.from_status, h.to_status, h.note, h.created_at,
                   CASE WHEN h.actor_id IS NULL THEN NULL ELSE CONCAT(u.pname, u.fname, ' ', u.lname) END AS actor_name
            FROM it_dev_request_history h LEFT JOIN users u ON u.id = h.actor_id
            WHERE h.request_id = ${acc.r.id} ORDER BY h.created_at, h.id`;
        const tasks = await taskRows(acc.r.id);
        const { internal_note, repo_name, repo_url, db_name, db_type, tech_note, ...pub } = row;   // ผู้ขอไม่เห็นข้อมูลภายใน/ข้อมูลเทคนิค
        return {
            success: true,
            data: {
                ...(acc.staff ? row : pub),
                status_label: STATUS_LABEL[row.status] ?? row.status,
                files,
                tasks,
                history: history.map((h: any) => ({ ...h, to_status_label: h.to_status ? STATUS_LABEL[h.to_status] ?? h.to_status : null })),
                can: {
                    manage: acc.staff,
                    cancel: acc.owner && OPEN_FOR_REQUESTER.has(row.status),
                    upload: acc.staff || (acc.owner && OPEN_FOR_REQUESTER.has(row.status)),
                    assign: acc.staff && await isItChief(Number(user.id)),
                    plan: acc.staff && PLAN_EDITABLE.has(row.status) && await canEditPlan(Number(user.id), row.assigned_to),
                },
            },
        };
    } catch (e: any) {
        console.error('[DevRequest] get:', e?.message);
        return fail(set, 500, 'โหลดคำขอไม่สำเร็จ');
    }
};

// POST /:id/files (multipart: file) — ผู้ขอเพิ่มเอกสารได้ระหว่างรอพิจารณา · IT แนบได้ทุกเมื่อ (kind=staff)
export const uploadDevRequestFile = async ({ params, body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const acc = await loadAccessible(Number(params.id), uid);
        if (!acc) return fail(set, 404, 'ไม่พบคำขอ');
        const techKind = hasKey(TECH_KINDS, String(body?.kind)) ? String(body.kind) : null;
        if (techKind) {
            if (!acc.staff || !await canEditPlan(uid, acc.r.assigned_to)) return fail(set, 403, 'แนบเอกสารเทคนิคได้เฉพาะผู้รับงานหรือหัวหน้าเท่านั้น');
            if (!PLAN_EDITABLE.has(acc.r.status)) return fail(set, 400, 'คำขอนี้ปิดแล้ว แนบเอกสารไม่ได้');
            const file = asFiles(body?.file)[0];
            if (!file) return fail(set, 400, 'กรุณาเลือกไฟล์', 'file');
            const c = checkTechFile(file);
            if ('error' in c) return fail(set, 400, c.error, 'file');
            const [{ n }] = await core_kon`SELECT count(*)::int AS n FROM it_dev_request_files WHERE request_id = ${acc.r.id} AND kind = ${techKind}`;
            if (n >= MAX_TECH_FILES) return fail(set, 400, `แนบ ${TECH_KINDS[techKind]} ได้ไม่เกิน ${MAX_TECH_FILES} ไฟล์`, 'file');
            const row = await storeFile(acc.r.id, file, c.ext, techKind, uid);
            await addHistory(acc.r.id, uid, `แนบเอกสาร ${TECH_KINDS[techKind]}`, null, null);   // ผู้ขอเห็นประวัติ → ไม่ใส่ชื่อไฟล์
            set.status = 201;
            return { success: true, data: { ...row, uploaded_by: uid, uploaded_by_name: await userName(uid) } };
        }
        // เจ้าหน้าที่ IT แนบเป็นเอกสารของงาน IT · ยกเว้นเป็นผู้ขอเองและระบุ kind=request
        const asStaff = acc.staff && !(acc.owner && body?.kind === 'request');
        if (!acc.staff && !(acc.owner && OPEN_FOR_REQUESTER.has(acc.r.status)))
            return fail(set, 403, 'คำขอนี้เข้าสู่ขั้นตอนพัฒนาแล้ว เพิ่มเอกสารไม่ได้ ติดต่องานคอมพิวเตอร์');
        const file = asFiles(body?.file)[0];
        if (!file) return fail(set, 400, 'กรุณาเลือกไฟล์', 'file');
        const c = checkFile(file);
        if ('error' in c) return fail(set, 400, c.error, 'file');
        const [{ n }] = await core_kon`SELECT count(*)::int AS n FROM it_dev_request_files WHERE request_id = ${acc.r.id} AND kind IN ('request', 'staff')`;
        if (n >= MAX_FILES * 3) return fail(set, 400, 'คำขอนี้มีไฟล์แนบครบจำนวนสูงสุดแล้ว', 'file');
        if (!asStaff) {
            const [{ m }] = await core_kon`SELECT count(*)::int AS m FROM it_dev_request_files WHERE request_id = ${acc.r.id} AND kind = 'request'`;
            if (m >= MAX_FILES) return fail(set, 400, `แนบเอกสารได้ไม่เกิน ${MAX_FILES} ไฟล์ต่อคำขอ`, 'file');
        }
        const row = await storeFile(acc.r.id, file, c.ext, asStaff ? 'staff' : 'request', uid);
        await addHistory(acc.r.id, uid, asStaff ? 'งาน IT แนบเอกสาร' : 'ผู้ขอแนบเอกสารเพิ่ม', null, null, row.original_name);
        set.status = 201;
        return { success: true, data: { ...row, uploaded_by: uid, uploaded_by_name: await userName(uid) } };
    } catch (e: any) {
        console.error('[DevRequest] upload:', e?.message);
        return fail(set, 500, 'แนบไฟล์ไม่สำเร็จ');
    }
};

// GET /:id/files/:fileId — ดาวน์โหลด (PDF เปิดในเบราว์เซอร์ · Office ดาวน์โหลด)
export const getDevRequestFile = async ({ params, user, set }: any) => {
    try {
        const acc = await loadAccessible(Number(params.id), Number(user.id));
        if (!acc) return fail(set, 404, 'ไม่พบไฟล์');
        const [f] = await core_kon`SELECT kind, file_name, original_name, mime FROM it_dev_request_files WHERE id = ${Number(params.fileId)} AND request_id = ${acc.r.id}`;
        if (!f || (!acc.staff && hasKey(TECH_KINDS, f.kind))) return fail(set, 404, 'ไม่พบไฟล์');
        const file = Bun.file(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!));
        if (!(await file.exists())) return fail(set, 404, 'ไม่พบไฟล์ในเซิร์ฟเวอร์');
        set.headers['content-type'] = f.mime;
        set.headers['content-disposition'] = `${INLINE_MIME.has(f.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`;
        set.headers['x-content-type-options'] = 'nosniff';
        return file;
    } catch (e: any) {
        console.error('[DevRequest] file:', e?.message);
        return fail(set, 500, 'เปิดไฟล์ไม่สำเร็จ');
    }
};

// DELETE /:id/files/:fileId — IT ลบได้ทุกไฟล์ · ผู้ขอลบไฟล์ของตัวเองได้ระหว่างรอพิจารณา (ต้องเหลืออย่างน้อย 1 ไฟล์)
export const deleteDevRequestFile = async ({ params, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const acc = await loadAccessible(Number(params.id), uid);
        if (!acc) return fail(set, 404, 'ไม่พบไฟล์');
        const [f] = await core_kon`SELECT id, kind, file_name, original_name, uploaded_by FROM it_dev_request_files WHERE id = ${Number(params.fileId)} AND request_id = ${acc.r.id}`;
        const tech = f && hasKey(TECH_KINDS, f.kind) ? TECH_KINDS[f.kind] : null;
        if (!f || (tech && !acc.staff)) return fail(set, 404, 'ไม่พบไฟล์');
        if (tech && !await canEditPlan(uid, acc.r.assigned_to)) return fail(set, 403, 'ลบเอกสารเทคนิคได้เฉพาะผู้รับงานหรือหัวหน้าเท่านั้น');
        if (!acc.staff) {
            if (!OPEN_FOR_REQUESTER.has(acc.r.status) || f.kind !== 'request' || f.uploaded_by !== uid)
                return fail(set, 403, 'ลบไฟล์นี้ไม่ได้');
            const [{ n }] = await core_kon`SELECT count(*)::int AS n FROM it_dev_request_files WHERE request_id = ${acc.r.id} AND kind = 'request'`;
            if (n <= 1) return fail(set, 400, 'ต้องมีเอกสารประกอบอย่างน้อย 1 ไฟล์ แนบไฟล์ใหม่ก่อนแล้วจึงลบไฟล์เดิม');
        }
        await core_kon`DELETE FROM it_dev_request_files WHERE id = ${f.id}`;
        await unlink(join(UPLOAD_DIR, String(f.file_name).split(/[\\/]/).pop()!)).catch(() => {});
        await addHistory(acc.r.id, uid, tech ? `ลบเอกสาร ${tech}` : 'ลบเอกสารแนบ', null, null, tech ? null : f.original_name);
        return { success: true, data: { deleted: true } };
    } catch (e: any) {
        console.error('[DevRequest] delete file:', e?.message);
        return fail(set, 500, 'ลบไฟล์ไม่สำเร็จ');
    }
};

// POST /:id/cancel — ผู้ขอยกเลิกคำขอของตัวเอง (ก่อนอนุมัติ)
export const cancelDevRequest = async ({ params, body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const acc = await loadAccessible(Number(params.id), uid);
        if (!acc || !acc.owner) return fail(set, 404, 'ไม่พบคำขอ');
        if (!OPEN_FOR_REQUESTER.has(acc.r.status)) return fail(set, 400, 'คำขอนี้อนุมัติแล้ว ยกเลิกเองไม่ได้ ติดต่องานคอมพิวเตอร์');
        await core_kon`UPDATE it_dev_requests SET status = 'cancelled', updated_at = now() WHERE id = ${acc.r.id}`;
        await addHistory(acc.r.id, uid, 'ผู้ขอยกเลิกคำขอ', acc.r.status, 'cancelled', str(body?.reason, 1000));
        return { success: true, data: { status: 'cancelled', status_label: STATUS_LABEL.cancelled } };
    } catch (e: any) {
        console.error('[DevRequest] cancel:', e?.message);
        return fail(set, 500, 'ยกเลิกคำขอไม่สำเร็จ');
    }
};

// ── หลังบ้าน (เฉพาะเจ้าหน้าที่ IT — กั้นที่ routes ด้วย requireRoles) ───────────

// GET /manage/list?status=&search= — ทุกคำขอ + จำนวนตามสถานะ
export const listDevRequestsForStaff = async ({ query, set }: any) => {
    try {
        const status = String(query?.status ?? '');
        const search = String(query?.search ?? '').trim().slice(0, 100);
        const sf = (STATUSES as readonly string[]).includes(status) ? core_kon`AND r.status = ${status}` : core_kon``;
        const q = search ? '%' + search + '%' : null;
        const qf = q ? core_kon`AND (r.request_no ILIKE ${q} OR r.title ILIKE ${q} OR r.system_name ILIKE ${q} OR CONCAT(ru.pname, ru.fname, ' ', ru.lname) ILIKE ${q} OR m."name" ILIKE ${q})` : core_kon``;
        const rows = await listSelect(core_kon`${sf} ${qf}`);
        const counts = await core_kon`SELECT status, count(*)::int AS n FROM it_dev_requests GROUP BY status`;
        return { success: true, data: { items: withLabel(rows), counts: Object.fromEntries(counts.map((c: any) => [c.status, c.n])) } };
    } catch (e: any) {
        console.error('[DevRequest] manage list:', e?.message);
        return fail(set, 500, 'โหลดรายการคำขอไม่สำเร็จ');
    }
};

// GET /manage/staff — เจ้าหน้าที่ IT สำหรับมอบหมาย
export const listDevStaff = async ({ set }: any) => {
    try {
        const rows = await core_kon`
            SELECT DISTINCT u.id, CONCAT(u.pname, u.fname, ' ', u.lname) AS name, u.fname
            FROM users u JOIN user_m_users_roles mu ON mu.user_id = u.id JOIN user_roles r ON r.id = mu.role_id
            WHERE u.is_active = 'Y' AND upper(r.role_name) IN ('CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF')
            ORDER BY u.fname`;
        return { success: true, data: rows.map(({ id, name }: any) => ({ id, name })) };
    } catch (e: any) {
        console.error('[DevRequest] staff:', e?.message);
        return fail(set, 500, 'โหลดรายชื่อเจ้าหน้าที่ไม่สำเร็จ');
    }
};

// GET /manage/report?fy=2570 — ภาระงานผู้พัฒนา + ความคืบหน้าโปรแกรม
// งานที่กำลังทำ (อนุมัติรอคิว/กำลังพัฒนา/ทดสอบ) ดูสถานะปัจจุบันเสมอ · งานส่งมอบนับเฉพาะปีงบประมาณที่เลือก (1 ต.ค. – 30 ก.ย.)
const ACTIVE = ['approved', 'in_progress', 'testing'];
export const getDevReport = async ({ query, set }: any) => {
    try {
        const now = new Date();
        const curFy = now.getFullYear() + 543 + (now.getMonth() >= 9 ? 1 : 0);
        const fyIn = Number(query?.fy);
        const fy = Number.isInteger(fyIn) && fyIn >= 2560 && fyIn <= curFy + 1 ? fyIn : curFy;
        const from = `${fy - 544}-10-01`;
        const to = `${fy - 543}-10-01`;   // ไม่รวม

        const projects = await core_kon`
            SELECT r.id, r.request_no, r.title, r.request_type, r.system_name, r.status, r.priority, r.progress,
                   r.planned_start, r.planned_finish, r.expected_date, r.finished_at, r.created_at, r.assigned_to,
                   CASE WHEN r.assigned_to IS NULL THEN NULL ELSE CONCAT(au.pname, au.fname, ' ', au.lname) END AS assigned_name,
                   m."name" AS requester_department,
                   (SELECT max(h.created_at) FROM it_dev_request_history h WHERE h.request_id = r.id) AS last_activity,
                   (r.status = ANY(${ACTIVE}) AND r.planned_finish IS NOT NULL AND r.planned_finish < CURRENT_DATE) AS overdue,
                   (r.status = 'done' AND r.planned_finish IS NOT NULL AND r.finished_at::date > r.planned_finish) AS late_done
            FROM it_dev_requests r
            JOIN users ru ON ru.id = r.requester_id
            LEFT JOIN missions m ON m.mission_id = ru.mission_id
            LEFT JOIN users au ON au.id = r.assigned_to
            WHERE r.status = ANY(${ACTIVE})
               OR (r.status = 'done' AND r.finished_at >= ${from}::date AND r.finished_at < ${to}::date)
            ORDER BY CASE r.status WHEN 'testing' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'approved' THEN 3 ELSE 4 END,
                     r.planned_finish NULLS LAST, r.id`;

        const staffRows = await core_kon`
            SELECT DISTINCT u.id, CONCAT(u.pname, u.fname, ' ', u.lname) AS name, u.fname
            FROM users u JOIN user_m_users_roles mu ON mu.user_id = u.id JOIN user_roles r ON r.id = mu.role_id
            WHERE u.is_active = 'Y' AND upper(r.role_name) IN ('CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF')
            ORDER BY u.fname`;
        const [queue] = await core_kon`
            SELECT count(*) FILTER (WHERE status IN ('pending', 'reviewing'))::int AS waiting_review,
                   count(*) FILTER (WHERE status = 'rejected' AND updated_at >= ${from}::date AND updated_at < ${to}::date)::int AS rejected_fy
            FROM it_dev_requests`;

        // รวมรายคน (คนที่ยังมีงานค้างแม้ไม่อยู่ในบทบาท IT แล้วก็ยังแสดง)
        type Load = { id: number; name: string; approved: number; in_progress: number; testing: number; active: number; done_fy: number; overdue: number; late_done: number; progress_sum: number; remaining: number };
        const map = new Map<number, Load>();
        const blank = (id: number, name: string): Load => ({ id, name, approved: 0, in_progress: 0, testing: 0, active: 0, done_fy: 0, overdue: 0, late_done: 0, progress_sum: 0, remaining: 0 });
        for (const s of staffRows) map.set(Number(s.id), blank(Number(s.id), s.name));
        let unassigned = 0;
        for (const p of projects) {
            if (!p.assigned_to) { if (ACTIVE.includes(p.status)) unassigned++; continue; }
            const id = Number(p.assigned_to);
            if (!map.has(id)) map.set(id, blank(id, p.assigned_name ?? `#${id}`));
            const l = map.get(id)!;
            if (p.status === 'done') { l.done_fy++; if (p.late_done) l.late_done++; continue; }
            l[p.status as 'approved' | 'in_progress' | 'testing']++;
            l.active++;
            l.progress_sum += Number(p.progress) || 0;
            l.remaining += 100 - (Number(p.progress) || 0);
            if (p.overdue) l.overdue++;
        }
        const staff = [...map.values()]
            .map(({ progress_sum, ...l }) => ({ ...l, avg_progress: l.active ? Math.round(progress_sum / l.active) : null, remaining: Math.round(l.remaining) / 100 }))
            .sort((a, b) => b.active - a.active || b.remaining - a.remaining || b.done_fy - a.done_fy || a.name.localeCompare(b.name, 'th'));

        const active = projects.filter((p: any) => ACTIVE.includes(p.status));
        const summary = {
            active: active.length,
            approved: active.filter((p: any) => p.status === 'approved').length,
            in_progress: active.filter((p: any) => p.status === 'in_progress').length,
            testing: active.filter((p: any) => p.status === 'testing').length,
            overdue: active.filter((p: any) => p.overdue).length,
            unassigned,
            avg_progress: active.length ? Math.round(active.reduce((a: number, p: any) => a + (Number(p.progress) || 0), 0) / active.length) : null,
            done_fy: projects.length - active.length,
            late_done_fy: projects.filter((p: any) => p.late_done).length,
            waiting_review: queue?.waiting_review ?? 0,
            rejected_fy: queue?.rejected_fy ?? 0,
        };
        return { success: true, data: { fiscal_year: fy, current_fiscal_year: curFy, summary, staff, projects: withLabel(projects) } };
    } catch (e: any) {
        console.error('[DevRequest] report:', e?.message);
        return fail(set, 500, 'โหลดรายงานไม่สำเร็จ');
    }
};

// ── แผนงาน (Gantt) ─────────────────────────────────────────────────────────
const PHASES = ['analysis', 'design', 'develop', 'test', 'deploy', 'other'];
const MAX_TASKS = 60;
/** สถานะที่ยังวางแผน/ปรับแผนได้ */
const PLAN_EDITABLE = new Set(['pending', 'reviewing', 'approved', 'in_progress', 'testing', 'done']);
const taskRows = (requestId: number) => core_kon`
    SELECT id, sort_order, name, phase, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
           progress, note, updated_at
    FROM it_dev_request_tasks WHERE request_id = ${requestId} ORDER BY sort_order, id`;
const spanDays = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
const validDate = (v: unknown) => { const d = dateOrNull(v); return d && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d ? d : null; };

// PUT /:id/tasks — บันทึกแผนทั้งชุด (ผู้รับงานหรือหัวหน้า) → คำนวณความคืบหน้ารวม (ถ่วงตามจำนวนวัน) + กำหนดเริ่ม/เสร็จ ของคำขอ
export const saveDevTasks = async ({ params, body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const [r] = await core_kon`SELECT * FROM it_dev_requests WHERE id = ${Number(params.id)}`;
        if (!r) return fail(set, 404, 'ไม่พบคำขอ');
        if (!await canEditPlan(uid, r.assigned_to)) return fail(set, 403, 'แก้แผนงานได้เฉพาะผู้รับงานหรือหัวหน้าเท่านั้น');
        if (!PLAN_EDITABLE.has(r.status)) return fail(set, 400, `คำขอสถานะ "${STATUS_LABEL[r.status]}" ปรับแผนไม่ได้`);
        const input = Array.isArray(body?.tasks) ? body.tasks : null;
        if (!input) return fail(set, 400, 'ข้อมูลแผนไม่ถูกต้อง');
        if (input.length > MAX_TASKS) return fail(set, 400, `แผนมีได้ไม่เกิน ${MAX_TASKS} ขั้นตอน`);

        const tasks: { name: string; phase: string; start_date: string; end_date: string; progress: number; note: string | null }[] = [];
        for (const [i, t] of input.entries()) {
            const at = `ขั้นตอนที่ ${i + 1}`;
            const name = str(t?.name, 200);
            if (!name) return fail(set, 400, `${at}: ระบุชื่องาน`);
            const phase = PHASES.includes(String(t?.phase)) ? String(t.phase) : 'other';
            const start = validDate(t?.start_date), end = validDate(t?.end_date);
            if (!start || !end) return fail(set, 400, `${at} (${name}): วันที่ไม่ถูกต้อง`);
            if (end < start) return fail(set, 400, `${at} (${name}): วันสิ้นสุดก่อนวันเริ่ม`);
            if (spanDays(start, end) > 730) return fail(set, 400, `${at} (${name}): ช่วงงานยาวเกิน 2 ปี`);
            const progress = Number(t?.progress ?? 0);
            if (!Number.isInteger(progress) || progress < 0 || progress > 100) return fail(set, 400, `${at} (${name}): ความคืบหน้าต้องเป็น 0–100`);
            tasks.push({ name, phase, start_date: start, end_date: end, progress, note: str(t?.note, 1000) });
        }

        const before = await taskRows(r.id);
        const sig = (xs: any[]) => JSON.stringify(xs.map(x => [x.name, x.phase, x.start_date, x.end_date, x.progress, x.note ?? null]));
        const planNote = str(body?.note, 1000);
        const samePlan = sig(before) === sig(tasks);
        if (samePlan && !planNote) return { success: true, data: { tasks: before, progress: r.progress, planned_start: r.planned_start, planned_finish: r.planned_finish, unchanged: true } };

        const totalDays = tasks.reduce((a, t) => a + spanDays(t.start_date, t.end_date), 0);
        const planProgress = tasks.length ? Math.round(tasks.reduce((a, t) => a + t.progress * spanDays(t.start_date, t.end_date), 0) / totalDays) : r.progress;
        const progress = r.status === 'done' ? 100 : planProgress;
        const pStart = tasks.length ? tasks.reduce((m, t) => (t.start_date < m ? t.start_date : m), tasks[0].start_date) : r.planned_start;
        const pFinish = tasks.length ? tasks.reduce((m, t) => (t.end_date > m ? t.end_date : m), tasks[0].end_date) : r.planned_finish;

        await core_kon.begin(async (sql: any) => {
            await sql`DELETE FROM it_dev_request_tasks WHERE request_id = ${r.id}`;
            for (const [i, t] of tasks.entries()) {
                await sql`INSERT INTO it_dev_request_tasks (request_id, sort_order, name, phase, start_date, end_date, progress, note, updated_by)
                    VALUES (${r.id}, ${i}, ${t.name}, ${t.phase}, ${t.start_date}, ${t.end_date}, ${t.progress}, ${t.note}, ${uid})`;
            }
            await sql`UPDATE it_dev_requests SET progress = ${progress}, planned_start = ${pStart}, planned_finish = ${pFinish}, updated_at = now() WHERE id = ${r.id}`;
        });

        // ประวัติ (ผู้ขอเห็น): สรุปแผน + ขั้นตอนที่คืบหน้า/เสร็จ
        const prev = new Map(before.map((b: any) => [b.name, b]));
        const moved = tasks.filter(t => { const b: any = prev.get(t.name); return b && b.progress !== t.progress; })
            .map(t => `${t.name} ${t.progress === 100 ? 'เสร็จแล้ว' : `${t.progress}%`}`);
        const th = (d: string) => new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
        const summary = tasks.length
            ? `${tasks.length} ขั้นตอน · ความคืบหน้ารวม ${progress}% · กำหนดเสร็จ ${th(pFinish)}${moved.length ? ` · ${moved.slice(0, 5).join(', ')}` : ''}`
            : 'ล้างแผนงาน';
        await addHistory(r.id, uid, samePlan ? 'แจ้งความคืบหน้าแผนงาน (Gantt)' : before.length ? 'ปรับแผนงาน (Gantt)' : 'จัดทำแผนงาน (Gantt)', r.status, null, [summary, planNote].filter(Boolean).join(' — '));

        return { success: true, data: { tasks: await taskRows(r.id), progress, planned_start: pStart, planned_finish: pFinish } };
    } catch (e: any) {
        console.error('[DevRequest] tasks:', e?.message);
        return fail(set, 500, 'บันทึกแผนงานไม่สำเร็จ');
    }
};

// PUT /:id/tech — ข้อมูลระบบสำหรับนักพัฒนา: repo / ฐานข้อมูล (ผู้รับงานหรือหัวหน้า · ผู้ขอไม่เห็น)
export const saveDevTech = async ({ params, body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const [r] = await core_kon`SELECT id, status, assigned_to FROM it_dev_requests WHERE id = ${Number(params.id)}`;
        if (!r) return fail(set, 404, 'ไม่พบคำขอ');
        if (!await canEditPlan(uid, r.assigned_to)) return fail(set, 403, 'แก้ข้อมูลระบบได้เฉพาะผู้รับงานหรือหัวหน้าเท่านั้น');
        if (!PLAN_EDITABLE.has(r.status)) return fail(set, 400, 'คำขอนี้ปิดแล้ว แก้ข้อมูลระบบไม่ได้');
        const repoName = str(body?.repo_name, 200), dbName = str(body?.db_name, 200);
        if (!repoName) return fail(set, 400, 'กรุณาระบุชื่อ GitHub repo', 'repo_name');
        if (!dbName) return fail(set, 400, 'กรุณาระบุชื่อฐานข้อมูล', 'db_name');
        const repoUrl = str(body?.repo_url, 500);
        if (repoUrl) {
            const u = URL.canParse(repoUrl) ? new URL(repoUrl) : null;
            if (!u || !['http:', 'https:'].includes(u.protocol)) return fail(set, 400, 'ลิงก์ repo ต้องขึ้นต้นด้วย https://', 'repo_url');
            if (u.username || u.password) return fail(set, 400, 'ลิงก์ repo ห้ามมีชื่อผู้ใช้ รหัสผ่าน หรือ token', 'repo_url');
        }
        await core_kon`UPDATE it_dev_requests SET repo_name = ${repoName}, repo_url = ${repoUrl}, db_name = ${dbName},
            db_type = ${str(body?.db_type, 50)}, tech_note = ${str(body?.tech_note, MAX_TEXT)} WHERE id = ${r.id}`;
        await addHistory(r.id, uid, 'อัปเดตข้อมูลระบบ (ภายในงาน IT)', null, null);
        return { success: true, data: { id: r.id } };
    } catch (e: any) {
        console.error('[DevRequest] tech:', e?.message);
        return fail(set, 500, 'บันทึกข้อมูลระบบไม่สำเร็จ');
    }
};

// PATCH /:id/manage — ปรับสถานะ/มอบหมาย/ความคืบหน้า/กำหนดการ/ข้อความ (เขียนประวัติทุกครั้ง)
export const manageDevRequest = async ({ params, body, user, set }: any) => {
    const uid = Number(user.id);
    try {
        const [r] = await core_kon`SELECT * FROM it_dev_requests WHERE id = ${Number(params.id)}`;
        if (!r) return fail(set, 404, 'ไม่พบคำขอ');
        if (r.status === 'cancelled') return fail(set, 400, 'ผู้ขอยกเลิกคำขอนี้แล้ว');

        const status = body?.status !== undefined ? String(body.status) : r.status;
        if (!STAFF_STATUSES.has(status as any)) return fail(set, 400, 'สถานะไม่ถูกต้อง', 'status');
        const priority = body?.priority !== undefined ? String(body.priority) : r.priority;
        if (!(PRIORITIES as readonly string[]).includes(priority)) return fail(set, 400, 'ความเร่งด่วนไม่ถูกต้อง', 'priority');
        const [{ n: planCount, pct: planPct }] = await core_kon`
            SELECT count(*)::int AS n, round(sum(progress * (end_date - start_date + 1))::numeric / NULLIF(sum(end_date - start_date + 1), 0))::int AS pct
            FROM it_dev_request_tasks WHERE request_id = ${r.id}`;
        const hasPlan = planCount > 0;   // มีแผน Gantt → ความคืบหน้า/กำหนดการคำนวณจากแผน ไม่รับค่าจากฟอร์ม
        let progress = hasPlan ? planPct : body?.progress !== undefined ? Number(body.progress) : r.progress;
        if (!Number.isInteger(progress) || progress < 0 || progress > 100) return fail(set, 400, 'ความคืบหน้าต้องเป็นจำนวนเต็ม 0–100', 'progress');
        if (status === 'done') progress = 100;

        let assigned = r.assigned_to;
        if (body?.assigned_to !== undefined) {
            assigned = body.assigned_to === null || body.assigned_to === '' ? null : Number(body.assigned_to);
            if (assigned !== r.assigned_to && !await isItChief(uid)) return fail(set, 403, 'มอบหมายหรือเปลี่ยนผู้รับงานได้เฉพาะหัวหน้าเท่านั้น', 'assigned_to');
            if (assigned !== null && !(Number.isInteger(assigned) && await isItStaff(assigned))) return fail(set, 400, 'ผู้รับผิดชอบต้องเป็นเจ้าหน้าที่ IT', 'assigned_to');
        }
        const plannedStart = body?.planned_start !== undefined && !hasPlan ? dateOrNull(body.planned_start) : r.planned_start;
        const plannedFinish = body?.planned_finish !== undefined && !hasPlan ? dateOrNull(body.planned_finish) : r.planned_finish;
        const noteToRequester = body?.note_to_requester !== undefined ? str(body.note_to_requester, MAX_TEXT) : r.note_to_requester;
        const internalNote = body?.internal_note !== undefined ? str(body.internal_note, MAX_TEXT) : r.internal_note;
        if (status === 'rejected' && !noteToRequester) return fail(set, 400, 'กรุณาระบุเหตุผลที่ไม่อนุมัติในช่องข้อความถึงผู้ขอ', 'note_to_requester');
        if (['in_progress', 'testing', 'done'].includes(status) && !assigned) return fail(set, 400, 'กรุณามอบหมายผู้รับผิดชอบก่อนเริ่มพัฒนา', 'assigned_to');

        if (status === 'done' && r.status !== 'done' && (!r.repo_name || !r.db_name)) return fail(set, 400, 'กรุณาระบุ GitHub repo และฐานข้อมูลในแท็บ "ข้อมูลระบบ" ก่อนส่งมอบ');

        await core_kon`
            UPDATE it_dev_requests SET status = ${status}, priority = ${priority}, progress = ${progress}, assigned_to = ${assigned},
                planned_start = ${plannedStart}, planned_finish = ${plannedFinish},
                note_to_requester = ${noteToRequester}, internal_note = ${internalNote},
                finished_at = ${status === 'done' ? (r.finished_at ?? new Date()) : null}, updated_at = now()
            WHERE id = ${r.id}`;

        // ประวัติ: สรุปสิ่งที่เปลี่ยน
        const changes: string[] = [];
        if (assigned !== r.assigned_to) changes.push(assigned ? `มอบหมายให้ ${await userName(assigned)}` : 'ยกเลิกการมอบหมาย');
        if (priority !== r.priority) changes.push(`ความเร่งด่วน: ${PRIORITY_LABEL[priority]}`);
        if (progress !== r.progress) changes.push(`ความคืบหน้า ${progress}%`);
        const fmt = (d: any) => (d ? new Date(d).toISOString().slice(0, 10) : null);
        if (fmt(plannedStart) !== fmt(r.planned_start) || fmt(plannedFinish) !== fmt(r.planned_finish)) changes.push('ปรับกำหนดการ');
        if (noteToRequester !== r.note_to_requester) changes.push('แจ้งข้อความถึงผู้ขอ');
        if (internalNote !== r.internal_note) changes.push('แก้บันทึกภายใน');
        if (status !== r.status || changes.length) {
            const action = status !== r.status ? `เปลี่ยนสถานะเป็น ${STATUS_LABEL[status]}` : 'ปรับข้อมูลการดำเนินการ';
            await addHistory(r.id, uid, action, r.status, status !== r.status ? status : null,
                [changes.join(' · '), str(body?.history_note, 1000)].filter(Boolean).join(' — ') || null);
        }
        return { success: true, data: { id: r.id, status, status_label: STATUS_LABEL[status], progress } };
    } catch (e: any) {
        console.error('[DevRequest] manage:', e?.message);
        return fail(set, 500, 'บันทึกไม่สำเร็จ');
    }
};
