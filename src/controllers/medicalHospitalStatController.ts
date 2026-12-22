// เวชสถิติโรงพยาบาลจาก HIS (HOSxP) ตามปีงบประมาณ — เฉพาะยอดรวม ไม่มีข้อมูลรายบุคคล
// ไม่ให้รบกวน HIS: รันทีละคำสั่ง จำกัดเวลา และเก็บผลในหน่วยความจำ (ปีปัจจุบัน 30 นาที · ปีก่อน ๆ 24 ชม.)
import { hisPool } from '../db/db';

const QUERY_TIMEOUT = 25_000;
const YEARS_BACK = 5;
/** ผ่าตัดเสร็จแล้ว: 5 เสร็จ · 10 กลับบ้าน · 11 ห้องพักฟื้น · 12 ย้าย ICU · 13 กลับตึก (ไม่นับ set/รอ/กำลังผ่าตัด/ยกเลิก) */
const OP_DONE = [5, 10, 11, 12, 13];

const q = async (sql: string, values: unknown[] = []): Promise<any[]> => {
    const [rows] = await hisPool.query({ sql, values, timeout: QUERY_TIMEOUT } as any);
    return rows as any[];
};
const pad = (n: number) => String(n).padStart(2, '0');
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const currentFy = () => { const d = new Date(); return d.getFullYear() + 543 + (d.getMonth() >= 9 ? 1 : 0); };
/** ปีงบ 2569 = 2025-10-01 ถึงก่อน 2026-10-01 */
const fyStart = (fy: number) => `${fy - 544}-10-01`;
const fyEnd = (fy: number) => `${fy - 543}-10-01`;
const fyMonths = (fy: number) => Array.from({ length: 12 }, (_, i) => { const m = ((9 + i) % 12) + 1; return `${m >= 10 ? fy - 544 : fy - 543}-${pad(m)}`; });

const METRICS = {
    opd: { table: 'vn_stat', date: 'vstdate', where: '' },
    ipd: { table: 'ipt', date: 'regdate', where: '' },
    surgery: { table: 'operation_list', date: 'operation_date', where: `AND status_id IN (${OP_DONE.join(',')})` },
    refer_out: { table: 'referout', date: 'refer_date', where: '' },
    refer_in: { table: 'referin', date: 'refer_date', where: '' },
} as const;
type Metric = keyof typeof METRICS;

/** กลุ่มสิทธิจากรหัส pcode ของ HOSxP — AA–AZ และ U* เป็นบัตรทองทั้งหมด (เด็ก ผู้สูงอายุ ผู้พิการ อสม. ฯลฯ) */
const payerOf = (pcode: string | null) => {
    const c = (pcode ?? '').trim().toUpperCase();
    if (/^(A[A-Z]|U.)$/.test(c)) return 'บัตรทอง (UC)';
    return ({ A2: 'ข้าราชการ / เบิกต้นสังกัด', A7: 'ประกันสังคม', A1: 'ชำระเงินเอง', A9: 'พ.ร.บ. รถ' } as Record<string, string>)[c] ?? 'อื่น ๆ / ไม่ระบุ';
};

async function topDiseases(table: 'vn_stat' | 'an_stat', dateCol: string, from: string, to: string) {
    const rows = await q(
        `SELECT LEFT(pdx, 3) AS code, COUNT(*) AS n FROM ${table}
         WHERE ${dateCol} >= ? AND ${dateCol} < ? AND pdx REGEXP '^[A-Z][0-9]' GROUP BY 1 ORDER BY 2 DESC LIMIT 40`, [from, to]);
    if (!rows.length) return { disease: [], all: [] };
    const names = new Map((await q(`SELECT code, COALESCE(NULLIF(TRIM(tname), ''), name) AS name FROM icd101 WHERE code IN (?)`, [rows.map(r => r.code)])).map(r => [r.code, r.name]));
    const list = rows.map(r => ({ code: r.code, name: names.get(r.code) ?? r.code, count: Number(r.n) }));
    // Z00–Z99 = มารับบริการ (ตรวจสุขภาพ กายภาพ ล้างแผล) ไม่ใช่โรค
    return { disease: list.filter(r => !r.code.startsWith('Z')).slice(0, 10), all: list.slice(0, 10) };
}

async function build(fy: number) {
    const cur = currentFy();
    const today = isoToday();
    const from = fyStart(fy), to = fyEnd(fy);

    // รายเดือนของปีนี้และปีก่อน (เทียบกันในกราฟ)
    const months = fyMonths(fy), prevMonths = fyMonths(fy - 1), thisMonth = today.slice(0, 7);
    const monthly = {} as Record<Metric, { current: (number | null)[]; previous: number[] }>;
    const yearly = new Map<number, Record<string, number>>();
    for (const [key, m] of Object.entries(METRICS) as [Metric, (typeof METRICS)[Metric]][]) {
        const rows = await q(
            `SELECT DATE_FORMAT(${m.date}, '%Y-%m') AS ym, COUNT(*) AS n FROM ${m.table}
             WHERE ${m.date} >= ? AND ${m.date} < ? AND ${m.date} <= ? ${m.where} GROUP BY 1`,
            [fyStart(Math.min(fy - 1, cur - YEARS_BACK + 1)), fyEnd(cur), today]);
        const by = new Map(rows.map(r => [r.ym, Number(r.n)]));
        monthly[key] = { current: months.map(x => (x > thisMonth ? null : by.get(x) ?? 0)), previous: prevMonths.map(x => by.get(x) ?? 0) };
        for (let y = cur - YEARS_BACK + 1; y <= cur; y++) yearly.set(y, { ...yearly.get(y), [key]: fyMonths(y).reduce((a, x) => a + (by.get(x) ?? 0), 0) });
    }

    // อัตราครองเตียง = วันนอนรวม / (เตียงที่เปิดใช้ × จำนวนวัน) · รับและจำหน่ายวันเดียวกันนับ 1 วัน
    const [bed] = await q(`SELECT COALESCE(SUM(bedcount), 0) AS beds FROM ward WHERE ward_active = 'Y'`);
    const [days] = await q(
        `SELECT DATEDIFF(LEAST(?, CURDATE() + INTERVAL 1 DAY), ?) AS period_days,
                COALESCE(SUM(GREATEST(DATEDIFF(LEAST(COALESCE(dchdate, CURDATE() + INTERVAL 1 DAY), ?), GREATEST(regdate, ?)), regdate = dchdate)), 0) AS bed_days
         FROM ipt WHERE regdate < ? AND regdate <= CURDATE() AND (dchdate >= ? OR dchdate IS NULL)`, [to, from, to, from, to, from]);
    const beds = Number(bed?.beds) || 0, periodDays = Number(days?.period_days) || 0, bedDays = Number(days?.bed_days) || 0;

    const specialty = await q(
        `SELECT COALESCE(NULLIF(TRIM(s.name), ''), 'ไม่ระบุ') AS name, t.n FROM
           (SELECT spclty, COUNT(*) AS n FROM vn_stat WHERE vstdate >= ? AND vstdate < ? GROUP BY spclty) t
         LEFT JOIN spclty s ON s.spclty = t.spclty ORDER BY t.n DESC LIMIT 10`, [from, to]);
    const payerRows = await q(`SELECT pcode, COUNT(*) AS n FROM vn_stat WHERE vstdate >= ? AND vstdate < ? GROUP BY pcode`, [from, to]);
    const payer = new Map<string, number>();
    for (const r of payerRows) payer.set(payerOf(r.pcode), (payer.get(payerOf(r.pcode)) ?? 0) + Number(r.n));
    const opdDx = await topDiseases('vn_stat', 'vstdate', from, to);
    const ipdDx = await topDiseases('an_stat', 'dchdate', from, to);

    const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
    return {
        fiscal_year: fy, current_fiscal_year: cur, complete: fy < cur, as_of: new Date().toISOString(),
        totals: {
            ...(Object.fromEntries((Object.keys(METRICS) as Metric[]).map(k => [k, sum(monthly[k].current)])) as Record<Metric, number>),
            beds, bed_days: bedDays, occupancy: beds && periodDays ? Math.round((bedDays / (beds * periodDays)) * 1000) / 10 : null,
        },
        monthly,
        yearly: [...yearly].map(([year, v]) => ({ year, ...v })),
        specialties: specialty.map(r => ({ name: r.name, value: Number(r.n) })),
        payers: [...payer].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
        diseases: { opd: opdDx.disease, opd_all: opdDx.all, ipd: ipdDx.disease, ipd_all: ipdDx.all },
    };
}

type Result = Awaited<ReturnType<typeof build>>;
const cache = new Map<number, { at: number; data: Result }>();
const running = new Map<number, Promise<Result>>();
let queue: Promise<unknown> = Promise.resolve();   // ปีละคิว ไม่ยิง HIS พร้อมกันหลายปี

// GET /hospital?fy=2569
export const getHospitalStat = async ({ query, set }: any) => {
    const cur = currentFy();
    const want = Number(query?.fy);
    const fy = Number.isInteger(want) && want > cur - YEARS_BACK && want <= cur ? want : cur;
    const hit = cache.get(fy);
    if (hit && Date.now() - hit.at < (fy === cur ? 30 : 24 * 60) * 60_000 && hit.data.current_fiscal_year === cur) return { success: true, data: hit.data };
    try {
        let job = running.get(fy);
        if (!job) {
            job = queue.then(() => build(fy)).then(data => { cache.set(fy, { at: Date.now(), data }); return data; }).finally(() => running.delete(fy));
            running.set(fy, job);
            queue = job.catch(() => {});
        }
        return { success: true, data: await job };
    } catch (e: any) {
        console.error('[MedicalStat] hospital:', e?.message);
        if (hit) return { success: true, data: hit.data };   // HIS ล่ม → ใช้ชุดล่าสุดที่มี (as_of บอกเวลา)
        set.status = 502;
        return { success: false, error: { code: 'HIS_UNAVAILABLE', message: 'ดึงข้อมูลจาก HIS ไม่ได้ กรุณาลองใหม่ภายหลัง' } };
    }
};
