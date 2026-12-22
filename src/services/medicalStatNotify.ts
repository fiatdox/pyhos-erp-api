// แจ้งเตือนหมอพร้อมของระบบขอข้อมูลทางการแพทย์ — แจ้งคนที่ต้องทำขั้นถัดไปเท่านั้น
//   ยื่นคำขอ   → หัวหน้ากลุ่มงาน (CHIEF_GROUP_MEDSTAT)
//   อนุมัติ    → ผู้จัดทำ (งานใหม่) และผู้ขอ (ผลพิจารณา)
//   ไม่อนุมัติ → ผู้ขอ พร้อมเหตุผล
//   ส่งมอบ     → ผู้ขอ ให้เข้ามารับข้อมูล
// ไม่ส่งไฟล์ อีเมล หรือข้อมูลผู้ป่วยผ่านหมอพร้อม
import { core_kon } from '../db/db';
import { clip, sendMophCard, type MophCard } from '../utils/mophCard';

const SYSTEM = 'PYHOS-EXP · งานข้อมูลทางการแพทย์';
const CONTACT = 'สอบถามเพิ่มเติม ติดต่อกลุ่มงานข้อมูลทางการแพทย์';
export type StatEvent = 'submitted' | 'approved' | 'rejected' | 'delivered';

const thDate = (v: unknown) => (v ? new Date(v as string).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' }) : null);

/** การ์ดของแต่ละเหตุการณ์ (แยกจากการส่ง เพื่อดูตัวอย่าง/ทดสอบได้) */
export function statCards(event: StatEvent, r: any, restricted: { field_name: string; note?: string | null }[] = [], resultFiles = 0): { to: 'head' | 'assignee' | 'requester'; card: MophCard }[] {
    const period = r.period_from && r.period_to ? `${thDate(r.period_from)} ถึง ${thDate(r.period_to)}` : null;
    const base = { system: SYSTEM, ref: r.request_no, contact: CONTACT };
    const what = { label: 'ข้อมูลที่ขอ', value: clip(r.data_detail, 160) };
    const limits = restricted.slice(0, 8).map(f => `• ${f.field_name}${f.note ? ` (${clip(f.note, 60)})` : ''}`);
    if (restricted.length > 8) limits.push(`และอีก ${restricted.length - 8} รายการ`);
    const open = (menu: string) => `เปิด PYHOS-EXP เมนู งานข้อมูลทางการแพทย์ › ${menu}`;

    if (event === 'submitted') return [{ to: 'head', card: {
        ...base, tone: 'action', title: 'คำขอข้อมูลใหม่รอตรวจสอบ', lead: `${r.requester_name} ขอข้อมูลสถิติทางการแพทย์`,
        rows: [{ label: 'หน่วยงาน', value: r.requester_department }, what, { label: 'จุดประสงค์', value: clip([r.purpose_category_name, r.purpose_detail].filter(Boolean).join(': '), 140) }, { label: 'ช่วงข้อมูล', value: period }, { label: 'ความเร่งด่วน', value: r.urgency_name }],
        next: [open('ตรวจสอบ/อนุมัติคำขอ'), 'ตรวจความเหมาะสมด้าน PDPA แล้วมอบหมายผู้จัดทำ'],
        lockText: `มีคำขอข้อมูลสถิติ ${r.request_no} รอตรวจสอบ`,
    } }];

    if (event === 'approved') return [
        { to: 'assignee', card: {
            ...base, tone: 'action', title: 'มีงานจัดทำข้อมูลมอบหมายให้คุณ', lead: `จัดทำข้อมูลให้ ${r.requester_name}`,
            rows: [{ label: 'หน่วยงานผู้ขอ', value: r.requester_department }, what, { label: 'ช่วงข้อมูล', value: period }, { label: 'รูปแบบไฟล์', value: r.format }, { label: 'ความเร่งด่วน', value: r.urgency_name }, { label: 'หมายเหตุจากหัวหน้า', value: clip(r.review_note, 200) }],
            ...(limits.length ? { highlight: { title: 'ฟิลด์ที่ห้ามส่งตาม PDPA', lines: limits } } : {}),
            next: [open('งานที่ได้รับมอบหมาย'), 'จัดทำข้อมูล แล้วกดส่งมอบในระบบ'],
            lockText: `มีงานจัดทำข้อมูล ${r.request_no} มอบหมายให้คุณ`,
        } },
        { to: 'requester', card: {
            ...base, tone: 'info', title: 'คำขอข้อมูลได้รับอนุมัติแล้ว', lead: 'กำลังจัดทำข้อมูลให้คุณ',
            rows: [what, { label: 'ช่วงข้อมูล', value: period }, { label: 'ผู้จัดทำ', value: r.assigned_to_name }, { label: 'หมายเหตุ', value: clip(r.review_note, 200) }],
            ...(limits.length ? { highlight: { title: 'ข้อมูลที่จะไม่ได้รับตาม PDPA', lines: limits } } : {}),
            next: ['รอรับแจ้งเตือนอีกครั้งเมื่อข้อมูลพร้อม'],
            lockText: `คำขอข้อมูล ${r.request_no} ได้รับอนุมัติแล้ว`,
        } },
    ];

    if (event === 'rejected') return [{ to: 'requester', card: {
        ...base, tone: 'danger', title: 'คำขอข้อมูลไม่ได้รับอนุมัติ', lead: 'แก้ไขแล้วยื่นใหม่ได้',
        rows: [what, { label: 'ผู้พิจารณา', value: r.reviewed_by_name }],
        highlight: { title: 'เหตุผล', lines: [clip(r.review_note, 400) || 'ไม่ได้ระบุ'] },
        next: [open('ขอข้อมูลสถิติ'), 'เปิดคำขอนี้ แล้วกด แก้ไขแล้วยื่นใหม่'],
        lockText: `คำขอข้อมูล ${r.request_no} มีผลการพิจารณาแล้ว`,
    } }];

    return [{ to: 'requester', card: {
        ...base, tone: 'success', title: 'ข้อมูลที่ขอพร้อมแล้ว', lead: resultFiles ? `มีไฟล์ให้ดาวน์โหลด ${resultFiles} ไฟล์` : 'ผู้จัดทำส่งมอบข้อมูลแล้ว',
        rows: [what, { label: 'ช่วงข้อมูล', value: period }, { label: 'ผู้จัดทำ', value: r.assigned_to_name }],
        highlight: { title: 'รายละเอียดการส่งมอบ', lines: [clip(r.delivered_note, 300)] },
        next: [open('ขอข้อมูลสถิติ'), resultFiles ? 'เปิดคำขอนี้ แล้วดาวน์โหลดไฟล์ผลลัพธ์' : 'ตรวจข้อมูลตามรายละเอียดการส่งมอบ'],
        lockText: `ข้อมูลตามคำขอ ${r.request_no} พร้อมแล้ว`,
    } }];
}

/** เรียกหลังบันทึกสำเร็จ — ไม่ต้อง await และไม่ throw */
export async function notifyStat(event: StatEvent, requestId: number): Promise<void> {
    try {
        const [r] = await core_kon`
            SELECT r.*, pc.name AS purpose_category_name, ul.name AS urgency_name,
                   CONCAT(ru.pname, ru.fname, ' ', ru.lname) AS requester_name, ru.id_card AS requester_cid,
                   COALESCE(sm."name", mj."name", ms."name") AS requester_department,
                   CONCAT(au.pname, au.fname, ' ', au.lname) AS assigned_to_name, au.id_card AS assignee_cid,
                   CONCAT(rv.pname, rv.fname, ' ', rv.lname) AS reviewed_by_name
            FROM stat_requests r JOIN users ru ON ru.id = r.requester_id
            LEFT JOIN missions ms ON ms.mission_id = ru.mission_id LEFT JOIN majors mj ON mj.major_id = ru.major_id LEFT JOIN submajors sm ON sm.submajor_id = ru.submajor_id
            LEFT JOIN stat_purpose_categories pc ON pc.id = r.purpose_category_id LEFT JOIN stat_urgency_levels ul ON ul.id = r.urgency_id
            LEFT JOIN users au ON au.id = r.assigned_to LEFT JOIN users rv ON rv.id = r.reviewed_by
            WHERE r.id = ${requestId}`;
        if (!r) return;
        const restricted = await core_kon`SELECT field_name, note FROM stat_request_restricted_fields WHERE request_id = ${requestId} ORDER BY id`;
        const [f] = await core_kon`SELECT count(*)::int AS n FROM stat_request_files WHERE request_id = ${requestId} AND kind = 'result'`;
        for (const { to, card } of statCards(event, r, restricted as any, f?.n ?? 0)) {
            const cids = to === 'requester' ? [r.requester_cid] : to === 'assignee' ? [r.assignee_cid]
                : (await core_kon`
                    SELECT DISTINCT u.id_card FROM users u JOIN user_m_users_roles mu ON mu.user_id = u.id JOIN user_roles x ON x.id = mu.role_id
                    WHERE u.is_active = 'Y' AND UPPER(x.role_name) = 'CHIEF_GROUP_MEDSTAT'`).map((u: any) => u.id_card);
            await sendMophCard(`stat ${event} → ${to} #${requestId}`, cids, card);
        }
    } catch (e: any) {
        console.error(`[MedicalStat] notify ${event} #${requestId}:`, e?.message);
    }
}
