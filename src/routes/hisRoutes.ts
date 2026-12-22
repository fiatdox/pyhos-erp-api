import { Elysia, t } from 'elysia';
import { authMiddleware } from '../middlewares/authMiddleware';
import { requireRoles } from '../middlewares/roleGuard';
import { getSessions, deleteSession, deleteSessionsBulk } from '../controllers/hisController';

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
        params: t.Object({ sessionId: t.String() }),
        detail: { tags: ['HIS'], summary: 'ลบ session ตาม onlineid' }
    })
    .delete('/sessions', deleteSessionsBulk, {
        body: t.Object({ ids: t.Array(t.Union([t.String(), t.Number()])) }),
        detail: { tags: ['HIS'], summary: 'ลบ session แบบกลุ่ม (bulk)', description: 'ส่ง body: { ids: [onlineid, ...] } เพื่อลบหลาย session พร้อมกัน' }
    });
