import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requireRoles } from '../middlewares/roleGuard';
import { getSessions, deleteSession, deleteSessionsBulk } from '../controllers/hisController';
import { clearMySessions, getMySessions } from '../controllers/hisMySessionController';

// เคลียร์เซสชัน HIS เตะผู้ใช้ HOSxP ออกได้ (รวมแพทย์/พยาบาลระหว่างตรวจ) — เฉพาะเจ้าหน้าที่ IT
// ทั้งดูรายการและลบ (รายการเปิดเผยชื่อผู้ใช้/เครื่องที่ online อยู่)
const IT_ROLES = ['ADMIN', 'CHIEF_GROUP_IT', 'CHIEF_MISSION_IT', 'IT_STAFF'];

export const hisRoutes = new Elysia({ prefix: '/api/v1/his' })
    .use(authMiddleware)
    .use(requireRoles(...IT_ROLES))
    .get('/sessions', getSessions, {
        detail: { tags: ['HIS'], summary: 'ดึงรายการ session ที่ online อยู่', description: 'ดึง onlineid, kskloginname, fullname (ชื่อจริงจาก opduser), position, registry_name (ชื่อในทะเบียน doctor เมื่อไม่ตรงกัน), login_time, computername, servername, client_version, department จากตาราง onlineuser' }
    })
    .delete('/sessions/:sessionId', deleteSession, {
        params: t.Object({ sessionId: t.String({ minLength: 1, maxLength: 50 }) }),
        detail: { tags: ['HIS'], summary: 'ลบ session ตาม onlineid' }
    })
    .delete('/sessions', deleteSessionsBulk, {
        body: t.Object({ ids: t.Array(t.Union([t.String({ maxLength: 50 }), t.Number()]), { maxItems: 500 }) }),
        detail: { tags: ['HIS'], summary: 'ลบ session แบบกลุ่ม (bulk)', description: 'ส่ง body: { ids: [onlineid, ...] } เพื่อลบหลาย session พร้อมกัน' }
    });

// ผู้ใช้เคลียร์ session HOSxP ของตัวเอง — ทุกคนที่ล็อกอิน (แยก instance ไม่ให้ติด requireRoles ด้านบน)
// เจ้าของตรวจจากเลขบัตรประชาชนใน controller
export const hisMySessionRoutes = new Elysia({ prefix: '/api/v1/his' })
    .use(authMiddleware)
    .get('/my-sessions', getMySessions, {
        detail: { tags: ['HIS'], summary: 'session HOSxP ของฉันที่ค้างอยู่', description: 'doctor.cid = เลขบัตรของผู้ล็อกอิน และ opduser.doctorcode = doctor.code · other_name = ชื่อใน HIS เมื่อไม่ตรงกับผู้ล็อกอิน' }
    })
    .delete('/my-sessions', clearMySessions, {
        body: t.Object({ ids: t.Array(t.String({ minLength: 1, maxLength: 50 }), { minItems: 1, maxItems: 20 }) }),
        detail: { tags: ['HIS'], summary: 'เคลียร์ session HOSxP ของตัวเอง', description: 'ลบเฉพาะ session ที่เป็นของผู้ล็อกอิน' }
    });
