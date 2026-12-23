// ลบ session HOSxP (onlineuser) + เก็บประวัติว่าใครเคลียร์อะไร — ใช้ทั้งผู้ใช้เคลียร์เองและเจ้าหน้าที่ IT
import { core_kon, hisPool } from '../db/db';

interface Actor { userId: number; source: 'self' | 'it'; ip: string }

/** logins = จำกัดให้ลบได้เฉพาะ session ของล็อกอินเหล่านี้ (null = IT ไม่จำกัด) · คืนจำนวนที่ลบได้ */
export async function clearHisSessions(ids: string[], logins: string[] | null, actor: Actor): Promise<number> {
    if (!ids.length || (logins && !logins.length)) return 0;
    const where = logins ? 'onlineid IN (?) AND kskloginname IN (?)' : 'onlineid IN (?)';
    const params = logins ? [ids, logins] : [ids];
    const [rows]: any = await hisPool.query(
        `SELECT onlineid, kskloginname, computername, DATE_FORMAT(ksklogintime, '%Y-%m-%d %H:%i') AS login_time FROM onlineuser WHERE ${where}`, params);
    if (!rows.length) return 0;
    const [result]: any = await hisPool.query(`DELETE FROM onlineuser WHERE ${where}`, params);
    // ลบใน HIS ไปแล้ว — บันทึกประวัติไม่สำเร็จต้องไม่ทำให้ผู้ใช้เห็นว่าเคลียร์ไม่ได้ แต่ต้องเหลือร่องรอยใน log
    const logs = rows.map((r: any) => ({
        actor_user_id: actor.userId, source: actor.source, onlineid: String(r.onlineid), his_login: r.kskloginname,
        computername: r.computername, login_time: r.login_time, client_ip: actor.ip.slice(0, 64),
    }));
    try {
        await core_kon`INSERT INTO his_session_clear_logs ${core_kon(logs)}`;
    } catch (e: any) {
        console.error('[HIS] clear log failed:', e?.message, JSON.stringify(logs));
    }
    return Number(result.affectedRows);
}
