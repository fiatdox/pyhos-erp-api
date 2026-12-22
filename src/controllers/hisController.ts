import { Context } from 'elysia';
import { hisPool } from '../db/db';

// ตัดคำนำหน้าและช่องว่างก่อนเทียบชื่อ (opduser กับ doctor พิมพ์คำนำหน้าไม่เหมือนกัน)
const bareName = (v: unknown) => String(v ?? '')
    .replace(/^\s*(นพ\.|พญ\.|ทพญ\.|ทพ\.|ภญ\.|ภก\.|นางสาว|น\.ส\.|นาง|นาย)\s*/, '').replace(/\s+/g, '');

// ผู้ใช้ที่ online — ชื่อจริงจากบัญชีล็อกอิน (opduser) · ทะเบียนเจ้าหน้าที่ (doctor) ส่งมาเฉพาะเมื่อชื่อไม่ตรงกัน
export const getSessions = async () => {
    const [rows]: any = await hisPool.query(
        `SELECT o.onlineid, o.kskloginname, COALESCE(NULLIF(TRIM(u.name), ''), NULLIF(TRIM(d.name), '')) AS fullname,
                NULLIF(TRIM(u.entryposition), '') AS position, NULLIF(TRIM(d.name), '') AS doctor_name,
                DATE_FORMAT(o.ksklogintime, '%Y-%m-%d %H:%i') AS login_time,
                o.computername, o.servername, o.client_version, o.department
         FROM onlineuser o
         LEFT JOIN opduser u ON u.loginname = o.kskloginname
         LEFT JOIN doctor d ON d.code = u.doctorcode
         ORDER BY fullname`
    );
    return rows.map(({ doctor_name, ...r }: any) => ({
        ...r,
        registry_name: doctor_name && bareName(doctor_name) !== bareName(r.fullname) ? doctor_name : null,
    }));
};

export const deleteSession = async ({ params }: Context) => {
    const { sessionId } = params as { sessionId: string };
    const [result]: any = await hisPool.query(
        'DELETE FROM onlineuser WHERE onlineid = ?',
        [sessionId]
    );
    if (result.affectedRows === 0) {
        return new Response(JSON.stringify({ message: 'Session not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
        });
    }
    return { message: 'Session deleted', onlineid: sessionId };
};

export const deleteSessionsBulk = async ({ body }: Context) => {
    const { ids } = body as { ids: (string | number)[] };
    if (!ids || ids.length === 0) {
        return new Response(JSON.stringify({ message: 'ids is required and must not be empty' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' }
        });
    }
    const placeholders = ids.map(() => '?').join(', ');
    const [result]: any = await hisPool.query(
        `DELETE FROM onlineuser WHERE onlineid IN (${placeholders})`,
        ids
    );
    return { message: 'Sessions deleted', affectedRows: result.affectedRows };
};
