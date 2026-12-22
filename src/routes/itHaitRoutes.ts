import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requireRoles } from '../middlewares/roleGuard';
import { deleteHaitFile, getHait, getHaitFile, saveHaitItem, uploadHaitFile } from '../controllers/itHaitController';

// HAIT Star — ความคืบหน้าการจัดทำเอกสารรายหัวข้อ + เอกสารแนบ · เฉพาะเจ้าหน้าที่ IT
const IT_ROLES = ['ADMIN', 'CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF'];
const detail = { tags: ['IT'] };
const key = { params: t.Object({ key: t.String({ maxLength: 20 }) }) };
const id = { params: t.Object({ id: t.Numeric() }) };

export const itHaitRoutes = new Elysia({ prefix: '/api/v1/it/hait' })
    .use(authMiddleware)
    .use(requireRoles(...IT_ROLES))
    .get('/', getHait, { detail: { ...detail, summary: 'HAIT: ร้อยละความคืบหน้าทุกหัวข้อ + รายการเอกสารแนบ' } })
    .put('/items/:key', saveHaitItem, {
        ...key, body: t.Object({ progress: t.Number(), detail: t.Optional(t.Nullable(t.String())) }),
        detail: { ...detail, summary: 'HAIT: บันทึกร้อยละ (0–100) และคำอธิบายหลักฐานของหัวข้อ' },
    })
    .post('/items/:key/files', uploadHaitFile, {
        ...key, body: t.Object({ file: t.File({ maxSize: '10m' }) }),
        detail: { ...detail, summary: 'HAIT: แนบเอกสาร (PDF/รูป/Word/Excel/PowerPoint ≤ 10MB, ไม่เกิน 30 ไฟล์ต่อหัวข้อ)' },
    })
    .get('/files/:id', getHaitFile, { ...id, detail: { ...detail, summary: 'HAIT: เปิด/ดาวน์โหลดเอกสารแนบ' } })
    .delete('/files/:id', deleteHaitFile, { ...id, detail: { ...detail, summary: 'HAIT: ลบเอกสารแนบ' } });
