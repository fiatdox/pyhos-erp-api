import { hisPool } from '../db/db';
import { clearHisSessions } from '../services/hisSessionClear';
import { clientIp } from '../utils/clientIp';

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

const json = (status: number, message: string) => new Response(JSON.stringify({ message }), { status, headers: { 'Content-Type': 'application/json' } });
const actorOf = ({ user, request, server }: any) => ({ userId: Number(user.id), source: 'it' as const, ip: clientIp(request, server) });

export const deleteSession = async (ctx: any) => {
    const { sessionId } = ctx.params as { sessionId: string };
    if (!await clearHisSessions([sessionId], null, actorOf(ctx))) return json(404, 'Session not found');
    return { message: 'Session deleted', onlineid: sessionId };
};

export const deleteSessionsBulk = async (ctx: any) => {
    const ids = [...new Set((ctx.body.ids as (string | number)[]).map(String))];
    if (!ids.length) return json(400, 'ids is required and must not be empty');
    return { message: 'Sessions deleted', affectedRows: await clearHisSessions(ids, null, actorOf(ctx)) };
};
