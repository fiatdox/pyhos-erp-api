import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requireRoles } from '../middlewares/roleGuard';
import {
    IT_ROLES, cancelDevRequest, createDevRequest, deleteDevRequestFile, getDevReport, getDevRequest, getDevRequestFile, saveDevTasks, saveDevTech,
    getMyDevRequests, listDevRequestsForStaff, listDevStaff, manageDevRequest, uploadDevRequestFile,
} from '../controllers/itDevRequestController';

// ระบบขอพัฒนาระบบ (งานคอมพิวเตอร์)
const detail = { tags: ['IT'] };
const id = { params: t.Object({ id: t.Numeric() }) };
const fileParams = { params: t.Object({ id: t.Numeric(), fileId: t.Numeric() }) };
const doc = t.File({ maxSize: '10m' });

// หลังบ้าน — เฉพาะเจ้าหน้าที่ IT
const manageRoutes = new Elysia()
    .use(authMiddleware)
    .use(requireRoles(...IT_ROLES))
    .get('/manage/list', listDevRequestsForStaff, {
        query: t.Object({ status: t.Optional(t.String()), search: t.Optional(t.String()) }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: รายการคำขอทั้งหมด + จำนวนตามสถานะ (เจ้าหน้าที่ IT)' },
    })
    .get('/manage/staff', listDevStaff, { detail: { ...detail, summary: 'ขอพัฒนาระบบ: รายชื่อเจ้าหน้าที่ IT สำหรับมอบหมาย' } })
    .get('/manage/report', getDevReport, {
        query: t.Object({ fy: t.Optional(t.String()) }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: รายงานภาระงานผู้พัฒนาและความคืบหน้าโปรแกรม (ปีงบประมาณ พ.ศ.)' },
    })
    .patch('/:id/manage', manageDevRequest, {
        ...id,
        body: t.Object({
            status: t.Optional(t.String()), priority: t.Optional(t.String()), progress: t.Optional(t.Number()),
            assigned_to: t.Optional(t.Nullable(t.Number())),
            planned_start: t.Optional(t.Nullable(t.String())), planned_finish: t.Optional(t.Nullable(t.String())),
            note_to_requester: t.Optional(t.Nullable(t.String())), internal_note: t.Optional(t.Nullable(t.String())),
            history_note: t.Optional(t.Nullable(t.String())),
        }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: ปรับสถานะ/มอบหมาย/ความคืบหน้า/กำหนดการ (เจ้าหน้าที่ IT)' },
    })
    .put('/:id/tech', saveDevTech, {
        ...id,
        body: t.Object({
            repo_name: t.String(), db_name: t.String(), repo_url: t.Optional(t.Nullable(t.String())),
            db_type: t.Optional(t.Nullable(t.String())), tech_note: t.Optional(t.Nullable(t.String())),
        }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: ข้อมูลระบบ (GitHub repo/ฐานข้อมูล) ภายในงาน IT (ผู้รับงานหรือหัวหน้า)' },
    })
    .put('/:id/tasks', saveDevTasks, {
        ...id,
        body: t.Object({
            tasks: t.Array(t.Object({
                name: t.String(), phase: t.Optional(t.String()), start_date: t.String(), end_date: t.String(),
                progress: t.Optional(t.Number()), note: t.Optional(t.Nullable(t.String())),
            }), { maxItems: 60 }),
            note: t.Optional(t.Nullable(t.String())),
        }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: บันทึกแผนงาน Gantt ทั้งชุด → ความคืบหน้ารวม/กำหนดการคำนวณจากแผน (ผู้รับงานหรือหัวหน้า)' },
    });

export const itDevRequestRoutes = new Elysia({ prefix: '/api/v1/it/dev-requests' })
    .use(manageRoutes)
    .use(authMiddleware)
    .get('/mine', getMyDevRequests, { detail: { ...detail, summary: 'ขอพัฒนาระบบ: คำขอของฉัน' } })
    .post('/', createDevRequest, {
        body: t.Object({
            title: t.String(), request_type: t.String(), detail: t.String(),
            system_name: t.Optional(t.String()), benefit: t.Optional(t.String()), users_scope: t.Optional(t.String()),
            expected_date: t.Optional(t.String()), contact_phone: t.Optional(t.String()),
            files: t.Union([doc, t.Array(doc)]),
        }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: ยื่นคำขอ (multipart, แนบ Word/Excel/PowerPoint/PDF 1–10 ไฟล์ ≤ 10MB)' },
    })
    .get('/:id', getDevRequest, { ...id, detail: { ...detail, summary: 'ขอพัฒนาระบบ: รายละเอียด + ไฟล์ + ประวัติ (ผู้ขอ/เจ้าหน้าที่ IT)' } })
    .post('/:id/files', uploadDevRequestFile, {
        ...id, body: t.Object({ file: doc, kind: t.Optional(t.String()) }),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: แนบเอกสารเพิ่ม' },
    })
    .get('/:id/files/:fileId', getDevRequestFile, { ...fileParams, detail: { ...detail, summary: 'ขอพัฒนาระบบ: เปิด/ดาวน์โหลดเอกสาร' } })
    .delete('/:id/files/:fileId', deleteDevRequestFile, { ...fileParams, detail: { ...detail, summary: 'ขอพัฒนาระบบ: ลบเอกสาร' } })
    .post('/:id/cancel', cancelDevRequest, {
        ...id, body: t.Optional(t.Object({ reason: t.Optional(t.String()) })),
        detail: { ...detail, summary: 'ขอพัฒนาระบบ: ผู้ขอยกเลิกคำขอ (ก่อนอนุมัติ)' },
    });
