import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import {
    cancelHousingRequest, createHousingRequest, decideHousingRequest, endorseHousingRequest,
    getHousingMeta, getHousingRequest, getHousingRequests, updateHousingRequest,
} from '../controllers/genHousingController';

// ขอห้องพัก/บ้านพักเจ้าหน้าที่ (งานบริหารงานทั่วไป) — ยื่นได้ทุกคนที่ล็อกอิน · สิทธิ์รับรอง/บันทึกผลตรวจที่ controller
const detail = { tags: ['GeneralHousing'] };
const idParam = { params: t.Object({ id: t.Numeric() }) };
const anyBody = t.Record(t.String(), t.Any());

export const genHousingRoutes = new Elysia({ prefix: '/api/v1/general/housing' })
    .use(authMiddleware)
    .get('/meta', getHousingMeta, { detail: { ...detail, summary: 'ข้อมูลผู้ขอ สายรับรองของคำขอใหม่ คำขอที่ยังเปิดอยู่ และจำนวนที่รอฉัน' } })
    .get('/requests', getHousingRequests, {
        query: t.Object({ scope: t.Optional(t.String()), status: t.Optional(t.String()) }),
        detail: { ...detail, summary: 'รายการคำขอ: scope=mine (ของฉัน) · endorse (รอฉันรับรอง/เคยรับรอง) · officer (ทั้งหมด — เจ้าหน้าที่ดูแลบ้านพัก/ADMIN)' },
    })
    .get('/requests/:id', getHousingRequest, { ...idParam, detail: { ...detail, summary: 'รายละเอียดคำขอพร้อมประวัติ' } })
    .post('/requests', createHousingRequest, { body: anyBody, detail: { ...detail, summary: 'ยื่นคำขอห้องพัก (มีคำขอที่ยังเปิดได้คนละ ๑ รายการ)' } })
    .put('/requests/:id', updateHousingRequest, { ...idParam, body: anyBody, detail: { ...detail, summary: 'แก้ไขคำขอ — ก่อนหัวหน้าขั้นแรกกด' } })
    .post('/requests/:id/cancel', cancelHousingRequest, { ...idParam, body: anyBody, detail: { ...detail, summary: 'ผู้ขอยกเลิกคำขอ (ระหว่างพิจารณา/รอคิว)' } })
    .post('/requests/:id/endorse', endorseHousingRequest, { ...idParam, body: anyBody, detail: { ...detail, summary: 'หัวหน้าขั้นปัจจุบัน รับรอง/ไม่รับรอง (ไม่รับรองต้องมีเหตุผล)' } })
    .post('/requests/:id/decide', decideHousingRequest, { ...idParam, body: anyBody, detail: { ...detail, summary: 'บันทึกผลตามมติคณะกรรมการ: approved · waitlist · rejected' } });
