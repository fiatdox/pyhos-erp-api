import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requireRoles } from '../middlewares/roleGuard';
import { deleteSmartHospitalFile, getSmartHospitalFile, listSmartHospitalFiles, uploadSmartHospitalFile } from '../controllers/itSmartHospitalController';

// Smart Hospital — ไฟล์หลักฐานรายข้อประเมิน · เฉพาะเจ้าหน้าที่ IT
const IT_ROLES = ['ADMIN', 'CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF'];
const detail = { tags: ['IT'] };
const id = { params: t.Object({ id: t.Numeric() }) };

export const itSmartHospitalRoutes = new Elysia({ prefix: '/api/v1/it/smart-hospital' })
    .use(authMiddleware)
    .use(requireRoles(...IT_ROLES))
    .get('/files', listSmartHospitalFiles, { detail: { ...detail, summary: 'Smart Hospital: ไฟล์หลักฐานทุกข้อ (จัดกลุ่มตามรหัสข้อ)' } })
    .post('/items/:key/files', uploadSmartHospitalFile, {
        params: t.Object({ key: t.String({ maxLength: 10 }) }),
        body: t.Object({ file: t.File({ maxSize: '10m' }) }),
        detail: { ...detail, summary: 'Smart Hospital: แนบไฟล์หลักฐาน (PDF/รูป/Word/Excel/PowerPoint ≤ 10MB, ไม่เกิน 30 ไฟล์ต่อข้อ)' },
    })
    .get('/files/:id', getSmartHospitalFile, { ...id, detail: { ...detail, summary: 'Smart Hospital: เปิด/ดาวน์โหลดไฟล์หลักฐาน' } })
    .delete('/files/:id', deleteSmartHospitalFile, { ...id, detail: { ...detail, summary: 'Smart Hospital: ลบไฟล์หลักฐาน' } });
