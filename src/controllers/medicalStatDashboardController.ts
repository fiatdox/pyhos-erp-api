// แดชบอร์ดคำขอข้อมูลทางการแพทย์ — ใครขอ ขอไปทำอะไร บ่อยแค่ไหน และภาระงานของผู้จัดทำ (ตามปีงบประมาณ)
// ทุกคนเห็นยอดรวม · ข้อมูลที่มีชื่อบุคคล/รายละเอียดคำขอ (staff, requesters, needs) เฉพาะหัวหน้ากลุ่มงาน ADMIN และเจ้าพนักงานเวชสถิติ
// ยอดทุกส่วนไม่นับคำขอที่ผู้ขอยกเลิก (แสดงจำนวนแยกไว้)
import { core_kon } from '../db/db';

const TZ = 'Asia/Bangkok';
const DAY = 86_400_000;
const NONE = 'ไม่ระบุ';
const nowBkk = () => new Date(Date.now() + 7 * 3600_000);   // อ่านด้วย getUTC*
const currentFy = () => { const d = nowBkk(); return d.getUTCFullYear() + 543 + (d.getUTCMonth() >= 9 ? 1 : 0); };
const fyOf = (ym: string) => { const [y, m] = ym.split('-').map(Number); return y! + 543 + (m! >= 10 ? 1 : 0); };
const fyMonths = (fy: number) => Array.from({ length: 12 }, (_, i) => { const m = ((9 + i) % 12) + 1; return `${m >= 10 ? fy - 544 : fy - 543}-${String(m).padStart(2, '0')}`; });

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const days = (a: Date | null, b: Date | null) => (a && b ? Math.max(0, (b.getTime() - a.getTime()) / DAY) : null);
const isNum = (x: number | null): x is number => x !== null;
const group = <T,>(rows: T[], key: (r: T) => string) => {
    const m = new Map<string, T[]>();
    for (const r of rows) { const k = key(r); const g = m.get(k); if (g) g.push(r); else m.set(k, [r]); }
    return [...m].map(([name, items]) => ({ name, items })).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'th'));
};
const count = <T,>(rows: T[], key: (r: T) => string) => group(rows, key).map(g => ({ name: g.name, value: g.items.length }));

// GET /dashboard?fy=2570&department=&purpose=
export const getStatDashboard = async ({ query, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const cur = currentFy();
        const all = await core_kon`
            SELECT r.id, r.request_no, r.status, r.created_at, r.reviewed_at, r.delivered_at, r.assigned_to, r.requester_id, r.format, r.purpose_detail, r.data_detail,
                   to_char(r.created_at AT TIME ZONE ${TZ}, 'YYYY-MM') AS ym,
                   to_char(r.delivered_at AT TIME ZONE ${TZ}, 'YYYY-MM') AS delivered_ym,
                   COALESCE(pc.name, ${NONE}) AS purpose, COALESCE(ul.name, ${NONE}) AS urgency,
                   COALESCE(sm."name", mj."name", ms."name", ${NONE}) AS department,
                   CONCAT(ru.pname, ru.fname, ' ', ru.lname) AS requester, CONCAT(au.pname, au.fname, ' ', au.lname) AS assignee
            FROM stat_requests r
            LEFT JOIN stat_purpose_categories pc ON pc.id = r.purpose_category_id LEFT JOIN stat_urgency_levels ul ON ul.id = r.urgency_id
            LEFT JOIN users ru ON ru.id = r.requester_id LEFT JOIN users au ON au.id = r.assigned_to
            LEFT JOIN missions ms ON ms.mission_id = ru.mission_id LEFT JOIN majors mj ON mj.major_id = ru.major_id LEFT JOIN submajors sm ON sm.submajor_id = ru.submajor_id
            ORDER BY r.created_at DESC` as any[];

        const years = [...new Set([cur, ...all.map(r => fyOf(r.ym))])].sort((a, b) => b - a);
        const want = Number(query?.fy);
        const fy = years.includes(want) ? want : cur;
        const inYear = all.filter(r => fyOf(r.ym) === fy);
        const dep = String(query?.department ?? '').trim(), pur = String(query?.purpose ?? '').trim();
        const match = (r: any) => (!dep || r.department === dep) && (!pur || r.purpose === pur);
        const picked = inYear.filter(match);
        const rows = picked.filter(r => r.status !== 'cancelled');
        const is = (s: string) => rows.filter(r => r.status === s);

        // ปีก่อน ณ ช่วงเดียวกันของปี — เทียบกันได้แม้ปีนี้ยังไม่ครบปี
        const cut = fy === cur ? Date.now() - 365 * DAY : Infinity;
        const previous = all.filter(r => fyOf(r.ym) === fy - 1 && r.status !== 'cancelled' && match(r) && r.created_at.getTime() <= cut).length;

        const months = fyMonths(fy), thisMonth = nowBkk().toISOString().slice(0, 7);
        const delivered = is('delivered');
        const purposes = count(rows, r => r.purpose), departments = group(rows, r => r.department);

        const [me] = await core_kon`
            SELECT EXISTS (SELECT 1 FROM user_m_users_roles mu JOIN user_roles x ON x.id = mu.role_id WHERE mu.user_id = ${uid} AND UPPER(x.role_name) IN ('ADMIN', 'CHIEF_GROUP_MEDSTAT'))
                OR EXISTS (SELECT 1 FROM users u JOIN user_positions up ON up.user_position_id = u.user_position_id WHERE u.id = ${uid} AND u.is_active = 'Y' AND up.position_name ILIKE ${'%สถิติ%'}) AS ok`;
        let detail = null;
        if (me?.ok) {
            const staff = await core_kon`
                SELECT u.id, CONCAT(u.pname, u.fname, ' ', u.lname) AS name FROM users u JOIN user_positions up ON up.user_position_id = u.user_position_id
                WHERE u.is_active = 'Y' AND up.position_name ILIKE ${'%สถิติ%'} ORDER BY u.fname` as any[];
            const names = new Map<number, string>(staff.map(s => [Number(s.id), s.name]));
            for (const r of all) if (r.assigned_to && !names.has(Number(r.assigned_to))) names.set(Number(r.assigned_to), r.assignee);
            detail = {
                staff: [...names].map(([id, name]) => {
                    const mine = all.filter(r => Number(r.assigned_to) === id && match(r));
                    const open = mine.filter(r => r.status === 'processing');   // งานค้างตอนนี้ ไม่จำกัดปี
                    const done = mine.filter(r => r.status === 'delivered' && fyOf(r.delivered_ym ?? r.ym) === fy);
                    const age = open.map(r => days(r.reviewed_at ?? r.created_at, new Date())).filter(isNum);
                    return { id, name, open: open.length, oldest_days: age.length ? Math.floor(Math.max(...age)) : null, delivered: done.length, avg_days: avg(done.map(r => days(r.reviewed_at, r.delivered_at)).filter(isNum)) };
                }).filter(s => staff.some(x => Number(x.id) === s.id) || s.open || s.delivered).sort((a, b) => b.open - a.open || b.delivered - a.delivered || a.name.localeCompare(b.name, 'th')),
                requesters: group(rows, r => String(r.requester_id)).slice(0, 10).map(g => ({ name: g.items[0]!.requester, department: g.items[0]!.department, value: g.items.length })),
                needs: rows.slice(0, 100).map(r => ({ id: r.id, request_no: r.request_no, created_at: r.created_at, department: r.department, purpose: r.purpose, purpose_detail: r.purpose_detail, data_detail: r.data_detail, status: r.status })),
            };
        }

        return {
            success: true,
            data: {
                fiscal_year: fy, current_fiscal_year: cur, years,
                options: { departments: count(inYear, r => r.department).map(x => x.name), purposes: count(inYear, r => r.purpose).map(x => x.name) },
                totals: { total: rows.length, pending: is('pending').length, processing: is('processing').length, delivered: delivered.length, rejected: is('rejected').length, cancelled: picked.length - rows.length, previous, departments: departments.length, requesters: new Set(rows.map(r => r.requester_id)).size },
                turnaround: {
                    review_days: avg(rows.map(r => days(r.created_at, r.reviewed_at)).filter(isNum)),
                    work_days: avg(delivered.map(r => days(r.reviewed_at, r.delivered_at)).filter(isNum)),
                    total_days: avg(delivered.map(r => days(r.created_at, r.delivered_at)).filter(isNum)),
                },
                monthly: months.map(m => ({ ym: m, received: m > thisMonth ? null : rows.filter(r => r.ym === m).length, delivered: m > thisMonth ? null : all.filter(r => r.status === 'delivered' && r.delivered_ym === m && match(r)).length })),
                purposes, urgencies: count(rows, r => r.urgency), formats: count(rows, r => r.format || NONE),
                // หน่วยงาน × จุดประสงค์ (ลำดับคอลัมน์ตาม purposes)
                departments: departments.map(d => ({ name: d.name, value: d.items.length, by_purpose: purposes.map(p => d.items.filter(r => r.purpose === p.name).length) })),
                detail,
            },
        };
    } catch (e: any) {
        console.error('[MedicalStat] dashboard:', e?.message);
        set.status = 500;
        return { success: false, error: { code: 'INTERNAL', message: 'โหลดแดชบอร์ดไม่สำเร็จ' } };
    }
};
