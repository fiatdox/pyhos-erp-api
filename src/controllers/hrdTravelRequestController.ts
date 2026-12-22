// เดินทางไปราชการ (งานพัฒนาทรัพยากรบุคคล HRD · พรส) — คำขออนุมัติเดินทางไปราชการและเบิกค่าใช้จ่าย
// ตาราง src/db/hrd_travel_requests.sql · ราคาจากหน้าตั้งค่า (เบี้ยเลี้ยง / ค่าพาหนะ) เก็บ ณ วันยื่นไว้ในคำขอ
//
// ยอดเงินทุกช่องคำนวณ/ตรวจที่นี่ (computeRequest) ไม่เชื่อตัวเลขจากหน้าเว็บ:
//   ๖.๑ เบี้ยเลี้ยง  = Σ อัตราของผู้เดินทางแต่ละคน × จำนวนวัน (≤ วันที่นับได้ตามระเบียบ)
//   ๖.๒ ค่าที่พัก   = ทั้งคณะเลือกรูปแบบเดียว: เหมาจ่าย = Σ อัตราเหมาจ่ายของแต่ละคน × คืน
//                    จ่ายจริง ≤ Σ อัตราห้องเดี่ยว/ห้องคู่ของแต่ละคน × คืน (ระดับสิทธิ์จากหน้าตั้งค่าค่าที่พัก)
//   ๖.๓ ค่าพาหนะ   = รถโดยสาร/เครื่องบิน ≤ เพดานต่อเที่ยว × ๒ (ไป-กลับ) × จำนวนผู้เดินทาง
//   ๖.๕ ค่าน้ำมัน   = ระยะทาง × บาท/กม. ของประเภทรถส่วนตัว (+ ค่าทางด่วนที่กรอก)
// การนับวันเบี้ยเลี้ยง (ระเบียบกระทรวงการคลังว่าด้วยค่าใช้จ่ายในการเดินทางไปราชการ):
//   ๒๔ ชม. = ๑ วัน · เศษเกิน ๑๒ ชม. = ๑ วัน · ไม่พักแรม เศษเกิน ๖ ชม. = ครึ่งวัน
//
// สิทธิ์: ผู้ใช้ทุกคนยื่นได้ · ดูได้ = ผู้ขอ ผู้ร่วมเดินทาง ผู้อนุมัติในสาย ADMIN/HRD
//         แก้ไข = ผู้ขอ ก่อนมีผู้อนุมัติกด · ยกเลิก = ผู้ขอ หรือ ADMIN/HRD
// อนุมัติผ่านระบบพร้อมลายเซ็น (src/db/hrd_travel_approval.sql): หัวหน้ากลุ่มงาน → หัวหน้ากลุ่มภารกิจ ในระบบ
//   → ผอ. ลงนามจริงบนกระดาษ → ADMIN/HRD บันทึกผลคำสั่ง ผอ. · ผู้ขอ/ผู้อนุมัติต้องตั้งลายเซ็นที่ตั้งค่าบัญชีก่อน
// โหมดเดินเอกสาร (ตั้งตามกลุ่ม src/db/hrd_travel_sign_mode.sql): ไม่ลงนามในระบบ พิมพ์ไปเสนอเซ็นจริงทุกช่อง
//   → ADMIN/HRD บันทึกผลตามเอกสาร (ขั้น director ทันทีที่ยื่น)
import { core_kon } from '../db/db';
import { canManage } from './hrdTravelController';
import { lodgingCols, lodgingJoin } from './hrdTravelLodgingController';
import { signModeOf } from './hrdTravelSignModeController';
import { signatureOf } from './userSignatureController';
import { approvalCapacitiesOf, parseChain, resolveApprovalChain, resolveDirectorStep, type ApprovalCapacity, type ChainStep } from '../services/leaveChain';

const fail = (set: any, status: number, message: string, field?: string) => { set.status = status; return { success: false, message, ...(field ? { field } : {}) }; };
class Bad extends Error { constructor(public status: number, message: string, public field?: string) { super(message); } }

const MODES = ['gov_car', 'private', 'bus', 'plane', 'other'] as const;
type Mode = typeof MODES[number];
const MAX_TRAVELERS = 50, MAX_MONEY = 1_000_000, MAX_TRIP_DAYS = 60, MAX_KM = 5000;
const TZ_OFFSET_MS = 7 * 3600 * 1000; // วันที่ตามเวลาไทย

const working = (s: any = core_kon) => s`u.is_active = 'Y' AND COALESCE(u.user_status_id, 1) = 1
    AND (u.work_end_date IS NULL OR u.work_end_date >= CURRENT_DATE)`;
const nameOf = (s: any = core_kon) => s`TRIM(CONCAT(u.pname, u.fname, ' ', u.lname))`;
const round2 = (n: number) => Math.round(n * 100) / 100;
/** หักเบี้ยเลี้ยงต่อมื้อที่ผู้จัดเลี้ยง = ๑/๓ ของอัตราต่อวัน (๒๔๐ → ๘๐ · ๒๗๐ → ๙๐) */
export const mealCut = (rate: number) => round2(rate / 3);
/** เบี้ยเลี้ยงรายคน = อัตรา × วัน − มื้อที่ผู้จัดเลี้ยง × (อัตรา ÷ ๓) — ไม่ติดลบ */
export const personAllowance = (rate: number, days: number, meals: number) => Math.max(0, round2(rate * days - meals * mealCut(rate)));
/** สูตรเดียวกันในฝั่ง SQL (t = hrd_travel_request_travelers, r = hrd_travel_requests) */
export const ALLOWANCE_SQL = (s: any) => s`GREATEST(0, ROUND(t.rate * r.allowance_days - r.meals_provided * ROUND(t.rate / 3.0, 2), 2))`;

/** จำนวนวันเบี้ยเลี้ยงตามระเบียบ — ใช้สูตรเดียวกับหน้าเว็บ (travelCalc.ts) */
export const allowanceDays = (startMs: number, endMs: number) => {
    const hours = (endMs - startMs) / 3_600_000;
    const dayKey = (ms: number) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
    const overnight = dayKey(startMs) !== dayKey(endMs);
    const full = Math.floor(hours / 24);
    const rem = hours - full * 24;
    const extra = rem > 12 ? 1 : !overnight && rem > 6 ? 0.5 : 0;
    return { hours, overnight, days: full + extra };
};
/** จำนวนคืนสูงสุดที่เบิกค่าที่พักได้ = จำนวนวันตามปฏิทิน (เวลาไทย) ที่ข้ามไป — ใช้สูตรเดียวกับหน้าเว็บ (travelCalc.ts) */
export const tripNights = (startMs: number, endMs: number) => {
    const day = (ms: number) => Date.parse(new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10));
    return Math.max(0, Math.round((day(endMs) - day(startMs)) / 86_400_000));
};
const LODGING_MODES = ['none', 'lump', 'actual'] as const;
type LodgingMode = typeof LODGING_MODES[number];

const money = (v: unknown, field: string, label: string) => {
    if (v === undefined || v === null || v === '') return 0;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY || Math.abs(Math.round(n * 100) - n * 100) > 1e-6) throw new Bad(400, `${label}ต้องเป็นจำนวนเงิน 0–${MAX_MONEY.toLocaleString('en-US')} บาท ทศนิยมไม่เกิน 2 ตำแหน่ง`, field);
    return n;
};
const intIn = (v: unknown, field: string, label: string, max: number) => {
    if (v === undefined || v === null || v === '') return 0;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new Bad(400, `${label}ต้องเป็นจำนวนเต็ม 0–${max}`, field);
    return n;
};
const text = (v: unknown, field: string, label: string, max: number, required: boolean) => {
    const t = v == null ? '' : String(v).trim().replace(/\s+/g, ' ');
    if (required && !t) throw new Bad(400, `กรุณาระบุ${label}`, field);
    if (t.length > max) throw new Bad(400, `${label}ไม่เกิน ${max} ตัวอักษร`, field);
    return t || null;
};

/** เหมือน text แต่คงการขึ้นบรรทัดใหม่ (รายการที่ต้องแก้ไขทีละบรรทัด) · ไม่เกิน 30 บรรทัด */
const multiline = (v: unknown, field: string, label: string, max: number, required: boolean) => {
    const t = v == null ? '' : String(v).split(/\r\n|\r|\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 30).join('\n');
    if (required && !t) throw new Bad(400, `กรุณาระบุ${label}`, field);
    if (t.length > max) throw new Bad(400, `${label}ไม่เกิน ${max} ตัวอักษร`, field);
    return t || null;
};

// ── ประวัติการไปราชการ (งาน HRD ใช้ประกอบการพิจารณาอนุญาต) ──
/** ปีงบประมาณ พ.ศ. ของเวลาหนึ่ง (ต.ค. ขึ้นปีงบใหม่ · เวลาไทย) */
export const fiscalYearOf = (ms: number) => {
    const d = new Date(ms + TZ_OFFSET_MS);
    return d.getUTCFullYear() + 543 + (d.getUTCMonth() >= 9 ? 1 : 0);
};
/** ช่วงเวลาของปีงบ พ.ศ. — [1 ต.ค. ปีก่อน, 1 ต.ค.) เวลาไทย */
const fyRange = (fy: number) => ({ from: new Date(`${fy - 544}-10-01T00:00:00+07:00`), to: new Date(`${fy - 543}-10-01T00:00:00+07:00`) });
/** จำนวนครั้งที่ไปราชการในปีงบ (คำขอที่ไม่ยกเลิก ทั้งผู้ขอและผู้ร่วมเดินทาง) ของหลายคน — exceptId = ไม่นับคำขอนี้ */
const tripCounts = async (ids: number[], fy: number, exceptId: number | null = null) => {
    if (!ids.length) return new Map<number, number>();
    const { from, to } = fyRange(fy);
    const rows = await core_kon`
        SELECT t.user_id, count(*)::int AS n FROM hrd_travel_request_travelers t JOIN hrd_travel_requests r ON r.id = t.request_id
        WHERE t.user_id IN ${core_kon(ids)} AND NOT t.absent AND r.status = 'submitted' AND r.start_at >= ${from} AND r.start_at < ${to} AND r.id <> ${exceptId ?? 0}
        GROUP BY t.user_id`;
    return new Map(rows.map((r: any) => [Number(r.user_id), r.n]));
};

/**
 * ชื่อตำแหน่งที่ใช้ในเอกสาร (alias u = users, up = user_positions) — ข้าราชการต่อท้ายด้วยระดับเสมอ
 * เช่น "พยาบาลวิชาชีพ" + "ชำนาญการ" = "พยาบาลวิชาชีพชำนาญการ" · ระดับที่มีตัวเลขเว้นวรรค · ระดับว่างหรือ "-" ไม่ต่อ
 * ประเภทอื่น (พนักงานราชการ พกส. ลูกจ้าง) ใช้ชื่อตำแหน่งอย่างเดียว แม้ทะเบียนจะมีระดับค้างอยู่
 */
const POS_SQL = (s: any = core_kon) => s`(CASE WHEN up.position_name IS NULL THEN NULL ELSE TRIM(CONCAT(TRIM(up.position_name),
    (SELECT CASE WHEN lv.level_name IS NULL OR TRIM(lv.level_name) IN ('', '-') THEN ''
                 WHEN lv.level_name ~ '[0-9]' THEN ' ' || TRIM(lv.level_name)
                 ELSE TRIM(lv.level_name) END
     FROM user_levels lv
     WHERE lv.user_level_id = u.user_level_id
       AND EXISTS (SELECT 1 FROM user_types ty WHERE ty.user_type_id = u.user_type_id AND TRIM(ty.type_name) = 'ข้าราชการ')))) END)`;

/** ข้อมูลบุคลากร + อัตราเบี้ยเลี้ยง + ระดับสิทธิ์ที่พักปัจจุบัน */
const peopleWithRate = (s: any, ids: number[]) => s`
    SELECT u.id, ${nameOf(s)} AS name, ${POS_SQL(s)} AS position, mj.name AS unit,
           t.id AS tier_id, t.name AS tier_name, t.amount AS rate, ${working(s)} AS working, ${lodgingCols(s)}
    FROM users u
    LEFT JOIN user_positions up ON up.user_position_id = u.user_position_id
    LEFT JOIN majors mj ON mj.major_id = u.major_id
    LEFT JOIN hrd_travel_allowance a ON a.user_id = u.id
    JOIN hrd_travel_allowance_tiers t ON t.id = COALESCE(a.tier_id, (SELECT id FROM hrd_travel_allowance_tiers WHERE is_default))
    ${lodgingJoin(s)}
    WHERE u.id IN ${s(ids)}`;
/** ข้อมูลรายคนที่ส่งให้หน้าเว็บ (อัตราเบี้ยเลี้ยง + เพดานที่พัก) */
const personOut = (r: any) => ({
    id: r.id, name: r.name, position: r.position, unit: r.unit, tier_name: r.tier_name, rate: Number(r.rate), working: r.working,
    lodging_class_id: r.lodging_class_id, lodging_class_name: r.lodging_class_name, lump_sum: r.lump_sum, single_room: r.single_room, double_room: r.double_room,
    flight_class: r.flight_class,
});

/** เลขที่บันทึกข้อความ (ส่วนหลัง "พย.๐๐๓๓" เช่น .208.1/30 · ค่าเก่าที่ไม่ขึ้นต้นด้วย . หรือ / คือส่วนหลัง "พย.๐๐๓๓.๒๐๒/") — ไม่บังคับ · ตัวเลขไทย/อารบิก ตัวอักษร - / . และช่องว่าง ไม่เกิน 30 ตัว */
const MEMO_NO_RE = /^[0-9๐-๙A-Za-zก-ฮ.\-/ ]+$/;
const memoNoOf = (v: unknown) => {
    const t = text(v, 'memo_no', 'เลขที่บันทึกข้อความ', 30, false);
    if (t && !MEMO_NO_RE.test(t)) throw new Bad(400, 'เลขที่บันทึกข้อความใช้ได้เฉพาะตัวเลข ตัวอักษร - / และ .', 'memo_no');
    return t;
};

/** ตรวจ + คำนวณคำขอทั้งใบ — คืนแถวที่พร้อมบันทึก (ใช้ทั้งยื่นใหม่และแก้ไข) */
// keepBudgetId = งบเดิมของคำขอที่กำลังแก้ (ปิดใช้งานแล้วก็ยังแก้คำขอเดิมได้)
const computeRequest = async (s: any, bodyIn: any, requesterId: number, keepBudgetId: number | null = null) => {
    // ไม่เบิกค่าใช้จ่าย (เช่น ออกหน่วย): เลือกหลายวันในเดือนเดียว เวลาเดียวกันทุกวัน · ยอดเงินทุกช่อง = 0 · ไม่ผูกงบ
    const noClaim = bodyIn?.cost_mode === 'no_claim';
    let tripDates: string[] | null = null;
    let body = bodyIn;
    if (noClaim) {
        const ds = [...new Set((Array.isArray(bodyIn?.trip_dates) ? bodyIn.trip_dates : []).map((x: unknown) => String(x)))].sort() as string[];
        if (!ds.length) throw new Bad(400, 'กรุณาเลือกวันที่เดินทางอย่างน้อย ๑ วัน', 'trip_dates');
        if (ds.length > 31) throw new Bad(400, 'เลือกวันที่ได้ไม่เกิน ๓๑ วัน', 'trip_dates');
        for (const d of ds) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) throw new Bad(400, `วันที่ ${d} ไม่ถูกต้อง`, 'trip_dates');
        }
        if (new Set(ds.map(d => d.slice(0, 7))).size > 1) throw new Bad(400, 'วันที่เดินทางต้องอยู่ในเดือนเดียวกัน (ต่างเดือนให้แยกคำขอ)', 'trip_dates');
        const tm = /^([01]\d|2[0-3]):[0-5]\d$/;
        const dayStart = String(bodyIn?.day_start ?? ''), dayEnd = String(bodyIn?.day_end ?? '');
        if (!tm.test(dayStart)) throw new Bad(400, 'กรุณาระบุเวลาออกเดินทาง', 'day_start');
        if (!tm.test(dayEnd)) throw new Bad(400, 'กรุณาระบุเวลากลับถึง', 'day_end');
        if (dayEnd <= dayStart) throw new Bad(400, 'เวลากลับต้องหลังเวลาออกเดินทาง (ไป-กลับในวันเดียวกัน)', 'day_end');
        tripDates = ds;
        // ยอดเงินทุกช่องเป็น 0 — ไม่เชื่อค่าที่ส่งมา
        body = {
            ...bodyIn, start_at: `${ds[0]}T${dayStart}:00+07:00`, end_at: `${ds[ds.length - 1]}T${dayEnd}:00+07:00`,
            allowance_days: 0, meals_provided: 0, toll_amount: 0, transport_amount: 0, taxi_go_amount: 0, taxi_back_amount: 0, home_station_amount: 0,
            lodging_mode: 'none', lodging_amount: 0, registration_amount: 0, other_amount: 0, other_desc: null,
        };
    }
    const purpose = text(body?.purpose, 'purpose', 'ความประสงค์ (เพื่อ...)', 300, true)!;
    const subject = text(body?.subject, 'subject', 'เรื่อง/วัตถุประสงค์', 1000, true)!;
    const location = text(body?.location, 'location', 'สถานที่ไปราชการ', 300, true)!;
    const memoNo = memoNoOf(body?.memo_no);

    const startMs = Date.parse(String(body?.start_at ?? '')), endMs = Date.parse(String(body?.end_at ?? ''));
    if (!Number.isFinite(startMs)) throw new Bad(400, 'กรุณาระบุวันเวลาออกเดินทาง', 'start_at');
    if (!Number.isFinite(endMs)) throw new Bad(400, 'กรุณาระบุวันเวลากลับถึง', 'end_at');
    if (endMs <= startMs) throw new Bad(400, 'วันเวลากลับต้องหลังวันเวลาออกเดินทาง', 'end_at');
    if (!noClaim && endMs - startMs > MAX_TRIP_DAYS * 86_400_000) throw new Bad(400, `เดินทางได้ไม่เกิน ${MAX_TRIP_DAYS} วันต่อคำขอ`, 'end_at');
    const calc = allowanceDays(startMs, endMs);

    // ผู้เดินทาง = ผู้ขอ + ผู้ร่วมเดินทาง (ไม่ซ้ำ)
    const companions = [...new Set<number>((Array.isArray(body?.companion_ids) ? body.companion_ids : []).map(Number))]
        .filter(n => Number.isInteger(n) && n > 0 && n !== requesterId);
    if (companions.length + 1 > MAX_TRAVELERS) throw new Bad(400, `ผู้เดินทางได้ไม่เกิน ${MAX_TRAVELERS} คนต่อคำขอ`, 'companion_ids');
    const rows = await peopleWithRate(s, [requesterId, ...companions]);
    const byId = new Map<number, any>(rows.map((r: any) => [Number(r.id), r]));
    const me = byId.get(requesterId);
    if (!me) throw new Bad(400, 'ไม่พบข้อมูลผู้ขอ');
    const notWorking = companions.filter(id => !byId.get(id)?.working);
    if (notWorking.length) throw new Bad(400, 'มีผู้ร่วมเดินทางที่ไม่ได้อยู่ในสถานะปฏิบัติงาน', 'companion_ids');
    const travelers = [requesterId, ...companions].map((id, i) => {
        const p = byId.get(id);
        return {
            user_id: id, name: p.name, position: p.position ?? null, tier_id: p.tier_id, tier_name: p.tier_name, rate: Number(p.rate), is_requester: id === requesterId, sort_order: i,
            lodging_class_id: p.lodging_class_id, lodging_class_name: p.lodging_class_name, lodging_room: null as 'single' | 'double' | null,
            lodging_rate: null as number | null, lodging_cap: 0, flight_class: p.flight_class,
            _lodging: { lump: Number(p.lump_sum), single: Number(p.single_room), double: Number(p.double_room) },
        };
    });

    // ๖.๑ เบี้ยเลี้ยง
    const days = body?.allowance_days === undefined || body?.allowance_days === null || body?.allowance_days === '' ? calc.days : Number(body.allowance_days);
    if (!Number.isFinite(days) || days < 0 || days * 2 !== Math.round(days * 2)) throw new Bad(400, 'จำนวนวันเบี้ยเลี้ยงต้องเป็นทีละครึ่งวัน', 'allowance_days');
    if (days > calc.days) throw new Bad(400, `เบิกเบี้ยเลี้ยงได้ไม่เกิน ${calc.days} วันตามระยะเวลาเดินทาง`, 'allowance_days');
    // มื้อที่ผู้จัดเลี้ยง (ประชุม/อบรม) — หักมื้อละ ๑/๓ ของอัตราต่อวัน ใช้กับผู้เดินทางทุกคน
    const meals = body?.meals_provided === undefined || body?.meals_provided === null || body?.meals_provided === '' ? 0 : Number(body.meals_provided);
    if (!Number.isInteger(meals) || meals < 0) throw new Bad(400, 'จำนวนมื้ออาหารที่ผู้จัดเลี้ยงต้องเป็นจำนวนเต็มตั้งแต่ ๐', 'meals_provided');
    if (meals > Math.floor(days * 3)) throw new Bad(400, `มื้ออาหารที่ผู้จัดเลี้ยงต้องไม่เกิน ${Math.floor(days * 3)} มื้อ (${days} วัน × ๓ มื้อ)`, 'meals_provided');
    const allowance = round2(travelers.reduce((n, t) => n + personAllowance(t.rate, days, meals), 0));

    // ๕. ยานพาหนะ + ๖.๓ / ๖.๕
    const mode = String(body?.vehicle_mode ?? '') as Mode;
    if (!MODES.includes(mode)) throw new Bad(400, 'กรุณาเลือกยานพาหนะที่ใช้เดินทาง', 'vehicle_mode');
    if (noClaim && (mode === 'bus' || mode === 'plane')) throw new Bad(400, 'คำขอไม่เบิกค่าใช้จ่ายเลือกได้เฉพาะรถยนต์ราชการ รถยนต์ส่วนตัว หรืออื่น ๆ', 'vehicle_mode');
    // ขออนุมัติใช้รถราชการ (แนบหนังสือขออนุมัติใช้รถ) — เฉพาะรถยนต์ราชการ
    const vehicleRequest = mode === 'gov_car' && body?.vehicle_request === true;
    const v: any = { vehicle_mode: mode, vehicle_id: null, vehicle_name: null, vehicle_plate: null, distance_km: null, rate_per_km: null, route_id: null, route_text: null, route_max_fare: null, vehicle_other: null };
    let transport = 0, fuel = 0;
    const toll = money(body?.toll_amount, 'toll_amount', 'ค่าทางด่วน');
    if (toll > 0 && mode !== 'gov_car' && mode !== 'private') throw new Bad(400, 'ค่าทางด่วนเบิกได้เมื่อเดินทางด้วยรถยนต์', 'toll_amount');
    if (mode === 'private' && noClaim) {
        // ไม่เบิกค่าน้ำมัน — ระบุทะเบียน (ประเภทรถ/ระยะทางไม่บังคับ)
        const [veh] = Number(body?.vehicle_id) > 0 ? await s`SELECT id, name FROM hrd_travel_vehicle_rates WHERE id = ${Number(body.vehicle_id)}` : [];
        const km = Number(body?.distance_km);
        Object.assign(v, { vehicle_id: veh?.id ?? null, vehicle_name: veh?.name ?? null, distance_km: Number.isFinite(km) && km > 0 && km <= MAX_KM ? Math.round(km * 10) / 10 : null,
            vehicle_plate: text(body?.vehicle_plate, 'vehicle_plate', 'ทะเบียนรถ', 50, true) });
    } else if (mode === 'private') {
        const [veh] = Number(body?.vehicle_id) > 0 ? await s`SELECT id, name, rate_per_km::float8 AS rate FROM hrd_travel_vehicle_rates WHERE id = ${Number(body.vehicle_id)}` : [];
        if (!veh) throw new Bad(400, 'กรุณาเลือกประเภทรถส่วนตัว', 'vehicle_id');
        const km = Number(body?.distance_km);
        if (!Number.isFinite(km) || km <= 0 || km > MAX_KM || km * 10 !== Math.round(km * 10)) throw new Bad(400, `ระยะทางต้องมากกว่า 0 ไม่เกิน ${MAX_KM.toLocaleString('en-US')} กม. ทศนิยม 1 ตำแหน่ง`, 'distance_km');
        Object.assign(v, { vehicle_id: veh.id, vehicle_name: veh.name, distance_km: km, rate_per_km: veh.rate,
            vehicle_plate: text(body?.vehicle_plate, 'vehicle_plate', 'ทะเบียนรถ', 50, true) });
        fuel = round2(km * veh.rate);
    } else if (mode === 'gov_car') {
        v.vehicle_plate = text(body?.vehicle_plate, 'vehicle_plate', 'ทะเบียนรถ', 50, false);
    } else if (mode === 'bus' || mode === 'plane') {
        const [route] = Number(body?.route_id) > 0 ? await s`SELECT id, origin, destination, max_fare FROM hrd_travel_routes WHERE id = ${Number(body.route_id)} AND mode = ${mode} AND is_active` : [];
        if (!route) throw new Bad(400, 'กรุณาเลือกเส้นทางจากที่งานพัฒนาทรัพยากรบุคคลตั้งไว้', 'route_id');
        Object.assign(v, { route_id: route.id, route_text: `${route.origin} ⇄ ${route.destination}`, route_max_fare: route.max_fare });
        transport = money(body?.transport_amount, 'transport_amount', 'ค่าพาหนะ');
        const cap = route.max_fare * 2 * travelers.length;
        if (transport > cap) throw new Bad(400, `ค่าพาหนะเบิกได้ไม่เกิน ${cap.toLocaleString('en-US')} บาท (${route.max_fare.toLocaleString('en-US')} บาท/เที่ยว × ไป-กลับ × ${travelers.length} คน)`, 'transport_amount');
    } else {
        v.vehicle_other = text(body?.vehicle_other, 'vehicle_other', 'ยานพาหนะอื่น', 200, true);
        transport = money(body?.transport_amount, 'transport_amount', 'ค่าพาหนะ');
    }
    // ค่าพาหนะย่อย (รวมใน ๖.๓): แท็กซี่ สถานีขนส่ง/สนามบิน ↔ ที่พัก ขาไป/ขากลับ · บ้าน ↔ สถานี ไป-กลับ — เฉพาะรถโดยสาร/เครื่องบิน/อื่น ๆ
    const taxiGo = money(body?.taxi_go_amount, 'taxi_go_amount', 'ค่าแท็กซี่ขาไป');
    const taxiBack = money(body?.taxi_back_amount, 'taxi_back_amount', 'ค่าแท็กซี่ขากลับ');
    const homeStation = money(body?.home_station_amount, 'home_station_amount', 'ค่าเดินทางบ้าน-สถานี');
    if ((mode === 'gov_car' || mode === 'private') && taxiGo + taxiBack + homeStation > 0) {
        const field = taxiGo > 0 ? 'taxi_go_amount' : taxiBack > 0 ? 'taxi_back_amount' : 'home_station_amount';
        throw new Bad(400, 'ค่าแท็กซี่และค่าเดินทางไปสถานีเบิกได้เมื่อเดินทางด้วยรถโดยสาร เครื่องบิน หรืออื่น ๆ', field);
    }
    // บ้าน/ที่พัก ↔ สถานี: เลือกอำเภอที่ขึ้นรถ (อัตรา สสจ.พะเยา บาท/เที่ยว/คน) + จุดขึ้นรถ · เบิกจ่ายจริงไม่เกิน อัตรา × เที่ยว × คน
    const hs: Record<string, unknown> = { home_station_rate_id: null, home_station_district: null, home_station_rate: null, home_station_trips: null, home_station_from: null, home_station_to: null };
    if (homeStation > 0) {
        const [lr] = Number(body?.home_station_rate_id) > 0
            ? await s`SELECT id, district, rate FROM hrd_travel_local_rates WHERE id = ${Number(body.home_station_rate_id)}` : [];
        if (!lr) throw new Bad(400, 'กรุณาเลือกอำเภอที่ขึ้นรถ (อัตราค่ารถรับจ้าง สสจ.พะเยา)', 'home_station_rate_id');
        const trips = body?.home_station_trips == null || body?.home_station_trips === '' ? 2 : Number(body.home_station_trips);
        if (trips !== 1 && trips !== 2) throw new Bad(400, 'จำนวนเที่ยวต้องเป็นเที่ยวเดียวหรือไป-กลับ', 'home_station_trips');
        const from = text(body?.home_station_from, 'home_station_from', 'จุดขึ้นรถ', 200, true);
        const to = text(body?.home_station_to, 'home_station_to', 'สถานีที่ไปขึ้นรถ', 200, true);
        const hsCap = lr.rate * trips * travelers.length;
        if (homeStation > hsCap) throw new Bad(400, `ค่าเดินทางไปสถานีเบิกได้ไม่เกิน ${hsCap.toLocaleString('en-US')} บาท (อ.${lr.district} ${lr.rate} บาท/เที่ยว/คน × ${trips} เที่ยว × ${travelers.length} คน)`, 'home_station_amount');
        Object.assign(hs, { home_station_rate_id: lr.id, home_station_district: lr.district, home_station_rate: lr.rate, home_station_trips: trips, home_station_from: from, home_station_to: to });
    }

    // ๖.๒ ค่าเช่าที่พัก — ทั้งคณะเลือกรูปแบบเดียวกัน · อัตราต่อคนต่อคืนตามระดับสิทธิ์ของแต่ละคน
    const lodgingMode = (body?.lodging_mode ?? 'none') as LodgingMode;
    if (!LODGING_MODES.includes(lodgingMode)) throw new Bad(400, 'รูปแบบการเบิกค่าที่พักไม่ถูกต้อง', 'lodging_mode');
    let lodgingNights = 0, lodgingRooms = 0, lodging = 0, lodgingCap = 0, lodgingNote: string | null = null;
    if (lodgingMode === 'none') {
        if (money(body?.lodging_amount, 'lodging_amount', 'ค่าเช่าที่พัก') > 0) throw new Bad(400, 'เลือกรูปแบบการเบิกค่าที่พัก (เหมาจ่าย หรือ จ่ายจริง)', 'lodging_mode');
    } else {
        const maxNights = tripNights(startMs, endMs);
        if (maxNights === 0) throw new Bad(400, 'เดินทางไป-กลับในวันเดียว เบิกค่าเช่าที่พักไม่ได้', 'lodging_mode');
        lodgingNights = intIn(body?.lodging_nights, 'lodging_nights', 'จำนวนคืน', MAX_TRIP_DAYS);
        if (lodgingNights === 0) throw new Bad(400, 'ระบุจำนวนคืนที่พัก', 'lodging_nights');
        if (lodgingNights > maxNights) throw new Bad(400, `พักได้ไม่เกิน ${maxNights} คืนตามวันเดินทาง`, 'lodging_nights');
        const rooms = body?.lodging_rooms_by && typeof body.lodging_rooms_by === 'object' ? body.lodging_rooms_by : {};
        // จ่ายจริง: ไม่ระบุห้อง → ไปคนเดียวพักเดี่ยว ไปเป็นคณะพักคู่
        const defRoom = travelers.length > 1 ? 'double' : 'single';
        for (const t of travelers) {
            if (lodgingMode === 'lump') { t.lodging_rate = t._lodging.lump; }
            else {
                const room = rooms[String(t.user_id)] ?? defRoom;
                if (room !== 'single' && room !== 'double') throw new Bad(400, `ประเภทห้องพักของ ${t.name} ไม่ถูกต้อง`, 'lodging_rooms_by');
                t.lodging_room = room;
                t.lodging_rate = room === 'single' ? t._lodging.single : t._lodging.double;
            }
            t.lodging_cap = t.lodging_rate * lodgingNights;
        }
        lodgingCap = round2(travelers.reduce((n, t) => n + t.lodging_cap, 0));
        if (lodgingMode === 'lump') lodging = lodgingCap;   // เหมาจ่าย = ตามอัตรา ไม่ต้องแนบหลักฐาน
        else {
            lodging = money(body?.lodging_amount, 'lodging_amount', 'ค่าเช่าที่พัก');
            if (lodging <= 0) throw new Bad(400, 'ระบุค่าเช่าที่พักที่ขอเบิก', 'lodging_amount');
            if (lodging > lodgingCap) throw new Bad(400, `ค่าเช่าที่พักจ่ายจริงเบิกได้ไม่เกิน ${lodgingCap.toLocaleString('en-US')} บาท ตามระดับสิทธิ์ของผู้เดินทาง`, 'lodging_amount');
            const singles = travelers.filter(t => t.lodging_room === 'single').length;
            lodgingRooms = singles + Math.ceil((travelers.length - singles) / 2);
            // ไปเป็นคณะให้พักห้องคู่ — พักเดี่ยวต้องมีเหตุผล (เช่น ต่างเพศ ไม่เหมาะสมที่จะพักรวม)
            lodgingNote = text(body?.lodging_note, 'lodging_note', 'เหตุผลที่พักห้องเดี่ยว', 300, travelers.length > 1 && singles > 0);
        }
    }
    if (lodgingMode === 'lump') lodgingRooms = 0;
    const registration = money(body?.registration_amount, 'registration_amount', 'ค่าลงทะเบียน');
    const other = money(body?.other_amount, 'other_amount', 'ค่าใช้จ่ายอื่น');
    const otherDesc = text(body?.other_desc, 'other_desc', 'รายการค่าใช้จ่ายอื่น', 200, other > 0);

    const total = round2(allowance + lodging + transport + taxiGo + taxiBack + homeStation + registration + fuel + toll + other);

    // งบประมาณ — คำขอเป็นแค่ประมาณการ ไม่ตัดงบและไม่บล็อกเมื่อเกินคงเหลือ (หน้าเว็บเตือน)
    // งบถูกตัดเมื่องาน HRD บันทึกยอดที่การเงินยืนยันแล้วเท่านั้น (recordActual)
    const budgetId = Number(body?.budget_id);
    const [budget] = noClaim ? [{ id: null, budget_type: null, name: null, is_active: true, type_name: null, item_label: null }]
        : Number.isInteger(budgetId) && budgetId > 0
        ? await s`SELECT b.id, b.budget_type, b.name, b.is_active, t.name AS type_name, t.item_label
                  FROM hrd_travel_budgets b JOIN hrd_travel_budget_types t ON t.code = b.budget_type WHERE b.id = ${budgetId}` : [];
    if (!budget) throw new Bad(400, 'กรุณาเลือกงบประมาณที่ใช้', 'budget_id');
    if (!budget.is_active && budget.id !== keepBudgetId) throw new Bad(400, `${budget.name} ปิดใช้งานแล้ว เลือกงบอื่น`, 'budget_id');
    return {
        row: {
            requester_id: requesterId, requester_name: me.name, requester_position: me.position ?? null, requester_unit: me.unit ?? null,
            memo_no: memoNo, purpose, subject, location, start_at: new Date(startMs), end_at: new Date(endMs),
            allowance_max_days: noClaim ? 0 : calc.days, allowance_days: days, overnight: noClaim ? false : calc.overnight,
            cost_mode: noClaim ? 'no_claim' : 'claim', trip_dates: tripDates, vehicle_request: vehicleRequest, meals_provided: meals, ...v,
            allowance_amount: allowance, lodging_mode: lodgingMode, lodging_rooms: lodgingRooms, lodging_nights: lodgingNights,
            lodging_amount: lodging, lodging_cap: lodgingCap, lodging_note: lodgingNote,
            transport_amount: transport, taxi_go_amount: taxiGo, taxi_back_amount: taxiBack, home_station_amount: homeStation, ...hs,
            registration_amount: registration, fuel_amount: fuel, toll_amount: toll,
            other_amount: other, other_desc: otherDesc, total_amount: total,
            budget_id: budget.id, budget_type: budget.budget_type, budget_name: budget.name,
            // ชื่อประเภท ณ วันยื่น — แก้ชื่อประเภทภายหลังไม่เปลี่ยนบันทึกข้อความเดิม
            budget_type_name: budget.type_name, budget_item_label: budget.item_label,
        },
        travelers: travelers.map(({ _lodging, ...t }) => t),
    };
};

const REQ_COLS = (s: any) => s`r.id, r.memo_no, r.requester_id, r.requester_name, ${REQUESTER_POS(s)} AS requester_position, r.requester_unit, r.purpose, r.subject, r.location,
    r.start_at, r.end_at, r.overnight, r.allowance_max_days::float8 AS allowance_max_days, r.allowance_days::float8 AS allowance_days, r.meals_provided,
    r.vehicle_mode, r.vehicle_id, r.vehicle_name, r.vehicle_plate, r.distance_km::float8 AS distance_km, r.rate_per_km::float8 AS rate_per_km,
    r.route_id, r.route_text, r.route_max_fare, r.vehicle_other,
    r.allowance_amount::float8 AS allowance_amount, r.lodging_mode, r.lodging_rooms, r.lodging_nights, r.lodging_amount::float8 AS lodging_amount,
    r.lodging_cap::float8 AS lodging_cap, r.lodging_note,
    r.transport_amount::float8 AS transport_amount, r.taxi_go_amount::float8 AS taxi_go_amount, r.taxi_back_amount::float8 AS taxi_back_amount,
    r.home_station_amount::float8 AS home_station_amount, r.home_station_rate_id, r.home_station_district, r.home_station_rate::float8 AS home_station_rate,
    r.home_station_trips, r.home_station_from, r.home_station_to, r.cost_mode, r.trip_dates::text[] AS trip_dates, r.vehicle_request,
    (SELECT x.status FROM hrd_travel_reports x WHERE x.request_id = r.id) AS report_status,
    (SELECT cl.status FROM hrd_travel_claims cl WHERE cl.request_id = r.id) AS claim_status, r.registration_amount::float8 AS registration_amount, r.fuel_amount::float8 AS fuel_amount,
    r.toll_amount::float8 AS toll_amount, r.other_amount::float8 AS other_amount, r.other_desc, r.total_amount::float8 AS total_amount,
    r.budget_id, r.budget_type, r.budget_name, r.budget_type_name, r.budget_item_label, r.actual_amount::float8 AS actual_amount, r.actual_note, r.actual_at,
    r.status, r.cancel_reason, r.cancelled_at, r.created_at, r.updated_at,
    r.sign_mode, r.approval_capacity, r.capacity_label, r.approval_stage, r.approval_chain, r.current_step, r.reject_reason, r.director_result, r.director_note, r.director_at,
    (SELECT v.note FROM hrd_travel_request_reviews v WHERE v.request_id = r.id AND r.approval_stage = 'returned' ORDER BY v.acted_at DESC, v.id DESC LIMIT 1) AS return_note,
    EXISTS (SELECT 1 FROM hrd_travel_request_reviews v WHERE v.request_id = r.id) AS hrd_reviewed,
    (SELECT TRIM(CONCAT(du.pname, du.fname, ' ', du.lname)) FROM users du WHERE du.id = r.director_by) AS director_by_name`;
/** ผู้ใช้เป็นผู้เดินทางในคำขอ (alias r) — HRD ที่ร่วมเดินทางตรวจคำขอ/การเบิกของคณะตัวเองไม่ได้ */
const IS_TRAVELER = (s: any, uid: number) => s`EXISTS (SELECT 1 FROM hrd_travel_request_travelers it WHERE it.request_id = r.id AND it.user_id = ${uid}) AS is_traveler`;

/** ตำแหน่งผู้ขอ (alias r) — ข้าราชการต่อด้วยระดับเสมอ: คำขอที่บันทึกก่อนมีกติกานี้ยังไม่มีระดับต่อท้าย จึงเติมระดับปัจจุบันให้ตอนแสดง */
export const REQUESTER_POS = (s: any) => s`COALESCE((
    SELECT CASE WHEN RIGHT(r.requester_position, length(TRIM(lv.level_name))) = TRIM(lv.level_name) THEN r.requester_position
                WHEN lv.level_name ~ '[0-9]' THEN r.requester_position || ' ' || TRIM(lv.level_name)
                ELSE r.requester_position || TRIM(lv.level_name) END
    FROM users u JOIN user_levels lv ON lv.user_level_id = u.user_level_id JOIN user_types ty ON ty.user_type_id = u.user_type_id
    WHERE u.id = r.requester_id AND r.requester_position IS NOT NULL AND TRIM(ty.type_name) = 'ข้าราชการ'
      AND lv.level_name IS NOT NULL AND TRIM(lv.level_name) NOT IN ('', '-')), r.requester_position)`;

// ── สายอนุมัติในระบบ ──
/** ขั้นที่อนุมัติในระบบ = ช่องความเห็นในบันทึกข้อความ (หัวหน้ากลุ่มงาน · หัวหน้ากลุ่มภารกิจ) — ผอ. ลงนามบนกระดาษ */
const TRAVEL_LEVELS = ['MAJOR', 'MISSION'];
export const travelChainOf = async (uid: number): Promise<ChainStep[]> => {
    const resolved = await resolveApprovalChain(uid).catch(() => null);
    return (resolved?.steps ?? [])
        .filter(s => TRAVEL_LEVELS.includes(s.level) && !s.external && Number(s.approver_id) !== uid)
        .map((s, i) => ({ ...s, step: i + 1 }));
};
/** ฐานะที่เลือกยื่นได้ — มีให้เลือกเมื่อ ≥ ๒ ฐานะ (ตัวแรก = ค่าตั้งต้น ตรงกับสายตามสังกัด) · ไม่ใช่หัวหน้าหลายหน่วย = [] */
const capacitiesOf = async (uid: number): Promise<ApprovalCapacity[]> => {
    const caps = await approvalCapacitiesOf(uid).catch(() => []);
    return caps.length >= 2 ? caps.map(c => ({ ...c, steps: c.steps.filter(s => TRAVEL_LEVELS.includes(s.level) && Number(s.approver_id) !== uid) })) : [];
};
const chainOut = (chain: ChainStep[]) => chain.map(s => ({ step: s.step, level_name: s.level_name, approver_name: s.approver_name, is_acting: !!s.is_acting, unit_name: s.unit_name }));
const currentStepOf = (r: any): ChainStep | null =>
    r.status === 'submitted' && r.approval_stage === 'chain' ? parseChain(r.approval_chain).find(s => Number(s.step) === Number(r.current_step)) ?? null : null;
const NO_SIGNATURE = 'ยังไม่ได้ตั้งค่าลายเซ็น — ตั้งได้ที่ ตั้งค่าบัญชี > ลายเซ็น';
/** คำขอที่รอผู้ใช้คนนี้อนุมัติ (alias r) */
// inChain = กรองด้วย GIN index (idx_hrd_travel_requests_chain) ก่อน แล้วจึงเช็กขั้นปัจจุบันแบบละเอียด — ไม่ต้องไล่ JSON ทุกแถว
const inChain = (s: any, uid: number) => s`(r.sign_mode = 'esign' AND r.approval_chain @> ${s.json([{ approver_id: uid }])})`;
const pendingFor = (s: any, uid: number) => s`(r.status = 'submitted' AND r.approval_stage = 'chain' AND ${inChain(s, uid)} AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.approval_chain) x WHERE (x->>'step')::int = r.current_step AND (x->>'approver_id')::int = ${uid}))`;
/** ผู้ใช้อยู่ในสายอนุมัติในระบบของคำขอ หรือเคยกดแล้ว (alias r) — เดินเอกสารไม่นับ (สายเก็บไว้แค่พิมพ์ชื่อ) */
// r.id = ANY(ARRAY(...)) แทน EXISTS — ให้ planner รวมสองเงื่อนไขเป็น BitmapOr บน index แทนการไล่ทั้งตาราง
const involvedIn = (s: any, uid: number) => s`(${inChain(s, uid)}
    OR r.id = ANY (ARRAY(SELECT a.request_id FROM hrd_travel_request_approvals a WHERE a.approver_id = ${uid})))`;
/** ผู้ขอ หรือร่วมเดินทาง (alias r) — แถวผู้เดินทางมีผู้ขอเสมอ */
const mineIn = (s: any, uid: number) => s`(r.requester_id = ${uid}
    OR r.id = ANY (ARRAY(SELECT t.request_id FROM hrd_travel_request_travelers t WHERE t.user_id = ${uid})))`;

/** ตำแหน่งผู้เดินทาง (alias t) — เหมือน REQUESTER_POS: แถวที่บันทึกก่อนมีกติกาต่อระดับ เติมระดับปัจจุบันของข้าราชการตอนแสดง */
const TRAVELER_POS = (s: any) => s`COALESCE((
    SELECT CASE WHEN RIGHT(t.position, length(TRIM(lv.level_name))) = TRIM(lv.level_name) THEN t.position
                WHEN lv.level_name ~ '[0-9]' THEN t.position || ' ' || TRIM(lv.level_name)
                ELSE t.position || TRIM(lv.level_name) END
    FROM users u JOIN user_levels lv ON lv.user_level_id = u.user_level_id JOIN user_types ty ON ty.user_type_id = u.user_type_id
    WHERE u.id = t.user_id AND t.position IS NOT NULL AND TRIM(ty.type_name) = 'ข้าราชการ'
      AND lv.level_name IS NOT NULL AND TRIM(lv.level_name) NOT IN ('', '-')), t.position)`;

const loadTravelers = (ids: number[]) => ids.length === 0 ? Promise.resolve([]) : core_kon`
    SELECT request_id, user_id, name, ${TRAVELER_POS(core_kon)} AS position, tier_id, tier_name, rate, is_requester,
           lodging_class_id, lodging_class_name, lodging_room, lodging_rate, lodging_cap::float8 AS lodging_cap, flight_class
    FROM hrd_travel_request_travelers t WHERE request_id IN ${core_kon(ids)} ORDER BY request_id, sort_order, id`;

/**
 * ขั้นที่ผู้ขอยังแก้คำขอได้ — รอ HRD ตรวจ / ส่งกลับแก้ไข / อยู่ในสายแต่ยังไม่มีหัวหน้ากด (แก้แล้วกลับไปรอ HRD ตรวจใหม่)
 * รอ ผอ. ลงนาม (ไม่มีขั้นในระบบ เช่น หัวหน้าภารกิจ หรือเดินเอกสาร) แก้ไม่ได้: เอกสารเสนอ ผอ. แล้ว — ยกเลิกแล้วยื่นใหม่
 */
const editableStage = (r: { approval_stage: string; current_step: unknown }) =>
    r.approval_stage === 'hrd' || r.approval_stage === 'returned' || (r.approval_stage === 'chain' && Number(r.current_step) === 1);
// แก้ได้ตาม editableStage · ยกเลิกได้จนกว่าการเงินยืนยันยอด
// บันทึกยอดยืนยัน = ADMIN/HRD หลัง ผอ. อนุมัติ · อนุมัติ = ผู้อนุมัติของขั้นปัจจุบัน · บันทึกผล ผอ. = ADMIN/HRD
const permsOf = (r: any, uid: number, manager: boolean) => {
    const open = r.status === 'submitted' && r.actual_amount == null;
    const step = currentStepOf(r);
    return {
        can_edit: open && r.requester_id === uid && editableStage(r),
        can_cancel: open && (r.requester_id === uid || manager),
        can_record_actual: manager && r.status === 'submitted' && r.approval_stage === 'approved' && r.cost_mode !== 'no_claim',
        can_approve: !!step && Number(step.approver_id) === uid && r.requester_id !== uid,
        can_record_director: manager && r.status === 'submitted' && r.approval_stage === 'director',
        // HRD ตรวจคำขอ (ขั้นแรก) — ไม่ตรวจคำขอของตัวเอง
        can_hrd_review: manager && r.status === 'submitted' && r.approval_stage === 'hrd' && r.requester_id !== uid && !r.is_traveler,
        // เบิกค่าใช้จ่ายจริง (ผู้ขอ เบิกแทนทั้งคณะ) — ผอ. อนุมัติแล้ว ยังไม่ส่งเบิก หรือ HRD ส่งกลับ
        can_claim: (r.requester_id === uid || (manager && Number(r.traveler_count ?? 0) > 1)) && r.status === 'submitted' && r.approval_stage === 'approved' && r.cost_mode !== 'no_claim'
            && (r.claim_status == null || r.claim_status === 'draft' || r.claim_status === 'returned'),
        waiting_for: step ? { level_name: step.level_name, approver_name: step.approver_name, is_acting: !!step.is_acting } : null,
    };
};

export const canViewRequest = async (uid: number, r: any) => r.requester_id === uid || await canManage(uid)
    || (r.sign_mode === 'esign' && parseChain(r.approval_chain).some(s => Number(s.approver_id) === uid))
    || (await core_kon`SELECT 1 FROM hrd_travel_request_travelers WHERE request_id = ${r.id} AND user_id = ${uid}
                       UNION ALL SELECT 1 FROM hrd_travel_request_approvals WHERE request_id = ${r.id} AND approver_id = ${uid}`).length > 0;

const positionsOf = async (ids: number[]) => {
    const u = [...new Set(ids.filter(Boolean))];
    if (!u.length) return new Map<number, string | null>();
    const rows = await core_kon`SELECT u.id, ${POS_SQL()} AS position_name FROM users u LEFT JOIN user_positions up ON up.user_position_id = u.user_position_id WHERE u.id IN ${core_kon(u)}`;
    return new Map(rows.map((r: any) => [Number(r.id), r.position_name ?? null]));
};
/** การกดในระบบของคำขอ (มีสำเนาลายเซ็น) */
const loadApprovals = (requestId: number) => core_kon`
    SELECT step, level, approver_id, approver_name, approver_position, is_acting, unit_name, action, comment, signature, acted_at
    FROM hrd_travel_request_approvals WHERE request_id = ${requestId} ORDER BY step`;
/**
 * ผู้ลงนามช่องความเห็น — หัวหน้ากลุ่มงาน · หัวหน้ากลุ่มภารกิจ: กดแล้วใช้สำเนา ณ เวลากด (มีลายเซ็น/ผล/ความเห็น)
 * ยังไม่กดใช้ผู้อนุมัติในสายที่เก็บไว้ในคำขอ · ผอ. ใช้ผังปัจจุบัน (ลงนามจริงบนกระดาษ)
 */
const signersOf = async (r: any, approvals: any[]) => {
    const chain = parseChain(r.approval_chain);
    const director = await resolveDirectorStep(1).catch(() => null);
    const pending = TRAVEL_LEVELS.map(l => approvals.some(a => a.level === l) ? null : chain.find(s => s.level === l)).filter(Boolean) as ChainStep[];
    const pos = await positionsOf([...pending.map(s => Number(s.approver_id)), director?.approver_id ?? 0]);
    const of = (level: string) => {
        const a = approvals.find(x => x.level === level);
        if (a) return { name: a.approver_name, position: a.approver_position, is_acting: a.is_acting, unit: a.unit_name, action: a.action, comment: a.comment, acted_at: a.acted_at, signature: a.signature };
        const s = chain.find(x => x.level === level);
        return s ? { name: s.approver_name, position: pos.get(Number(s.approver_id)) ?? null, is_acting: !!s.is_acting, unit: s.unit_name ?? null } : null;
    };
    return {
        major: of('MAJOR'), mission: of('MISSION'),
        director: director ? { name: director.approver_name, position: pos.get(director.approver_id) ?? null, is_acting: director.is_acting, unit: null } : null,
    };
};

// ── API ──────────────────────────────────────────────────────────────────────

// ข้อมูลตั้งต้นของแบบฟอร์ม: ผู้ขอ + อัตราของตัวเอง + ประเภทรถ + เส้นทาง
export const getRequestMeta = async ({ user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const [[me], vehicles, routes, localRates, budgets, manager] = await Promise.all([
            peopleWithRate(core_kon, [uid]),
            core_kon`SELECT id, code, name, rate_per_km::float8 AS rate_per_km FROM hrd_travel_vehicle_rates ORDER BY sort_order, id`,
            core_kon`SELECT id, mode, origin, destination, max_fare, note FROM hrd_travel_routes WHERE is_active ORDER BY mode, origin, destination`,
            core_kon`SELECT id, district, rate, note FROM hrd_travel_local_rates ORDER BY sort_order, id`,
            // งบที่เลือกได้ · คงเหลือ = วงเงิน − ยอดที่การเงินยืนยันแล้ว · pending = ประมาณการของคำขออื่นที่ยังไม่ยืนยัน (ไว้เตือน)
            core_kon`SELECT b.id, b.fiscal_year, b.budget_type, b.name, b.amount::float8 AS amount, b.is_active,
                       t.name AS type_name, t.ref_code AS type_ref_code, t.sort_order AS type_sort,
                       (b.amount - COALESCE(x.spent, 0))::float8 AS remaining, COALESCE(x.pending, 0)::float8 AS pending
                     FROM hrd_travel_budgets b
                     JOIN hrd_travel_budget_types t ON t.code = b.budget_type
                     LEFT JOIN LATERAL (SELECT SUM(r.actual_amount) AS spent, SUM(r.total_amount) FILTER (WHERE r.actual_amount IS NULL) AS pending
                                        FROM hrd_travel_requests r WHERE r.budget_id = b.id AND r.status = 'submitted') x ON TRUE
                     ORDER BY b.fiscal_year DESC, t.sort_order, t.code, b.name`,
            canManage(uid),
        ]);
        if (!me) return fail(set, 404, 'ไม่พบข้อมูลผู้ใช้');
        const fy = fiscalYearOf(Date.now());
        const [trips, hasSig, chain, sign, caps] = await Promise.all([
            tripCounts([uid], fy).then(m => m.get(uid) ?? 0),
            signatureOf(core_kon, uid).then(Boolean),
            travelChainOf(uid),
            signModeOf(core_kon, uid),
            capacitiesOf(uid),
        ]);
        // สายอนุมัติที่คำขอใหม่จะเดิน (แสดงในแบบฟอร์มก่อนยื่น) + โหมดการลงนามตามกลุ่มของผู้ขอ
        // หัวหน้าหลายหน่วย: เลือกฐานะ (capacities) — สายของแต่ละฐานะ · ตัวแรกคือค่าตั้งต้น
        return {
            success: true,
            data: {
                me: { ...personOut(me), fy_trips: trips, has_signature: hasSig }, sign_mode: sign.mode, approval_chain: chainOut(caps[0]?.steps ?? chain),
                capacities: caps.map(c => ({ key: c.key, type: c.type, label: c.label, unit_name: c.unit_name, is_acting: c.is_acting, approval_chain: chainOut(c.steps) })),
                fiscal_year: fy, vehicles, routes, local_rates: localRates, budgets, can_manage: manager,
            },
        };
    } catch (e: any) {
        console.error('[hrdRequest] meta:', e?.message);
        return fail(set, 500, 'โหลดข้อมูลแบบฟอร์มไม่สำเร็จ');
    }
};

// ค้นหาผู้ร่วมเดินทาง (บุคลากรที่ปฏิบัติงาน) พร้อมอัตราเบี้ยเลี้ยง
export const searchTravelPeople = async ({ query, set }: any) => {
    try {
        const q = String(query?.search ?? '').trim().slice(0, 100);
        const ids = String(query?.ids ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, MAX_TRAVELERS);
        if (!q && !ids.length) return { success: true, data: [] };
        const like = '%' + q + '%';
        const found = ids.length ? ids : (await core_kon`
            SELECT u.id FROM users u LEFT JOIN user_positions up ON up.user_position_id = u.user_position_id
            WHERE ${working()} AND (${nameOf()} ILIKE ${like} OR CONCAT(u.fname, ' ', u.lname) ILIKE ${like} OR up.position_name ILIKE ${like})
            ORDER BY u.fname, u.lname LIMIT 20`).map((r: any) => r.id);
        if (!found.length) return { success: true, data: [] };
        const rows = await peopleWithRate(core_kon, found);
        // จำนวนครั้งในปีงบที่กำลังกรอก (ส่ง fiscal_year มา) หรือปีงบปัจจุบัน — ไม่นับคำขอที่กำลังแก้ (except_id)
        const fy = Number(query?.fiscal_year) || fiscalYearOf(Date.now());
        const trips = await tripCounts(rows.map((r: any) => Number(r.id)), fy, Number(query?.except_id) || null);
        return { success: true, data: rows.map((r: any) => ({ ...personOut(r), fy_trips: trips.get(Number(r.id)) ?? 0 })) };
    } catch (e: any) {
        console.error('[hrdRequest] people:', e?.message);
        return fail(set, 500, 'ค้นหารายชื่อไม่สำเร็จ');
    }
};

// ── งานที่ HRD ต้องดำเนินการ (alias r) — ใช้ทั้งการ์ดหน้าแรกและตัวกรอง ?task= ของรายการคำขอ ──
// review = รอ HRD ตรวจคำขอ (ขั้นแรก) · director = รอบันทึกผลคำสั่ง ผอ. (ลงนามในระบบครบสาย หรือเดินเอกสาร) · actual = ผอ. อนุมัติแล้ว รอบันทึกยอดที่การเงินยืนยัน
// soon = ใกล้ถึง/เลยวันเดินทาง (ภายใน SOON_DAYS วัน) แต่ ผอ. ยังไม่อนุมัติ (ค้างในสาย หรือรอ ผอ. ลงนาม) — ต้องเร่ง ไม่งั้นเดินทางไม่ได้
// ทั้งสามใช้ index idx_hrd_travel_requests_open
const SOON_DAYS = 7;
const TASK_KEYS = ['review', 'director', 'actual', 'soon'] as const;
type TaskKey = (typeof TASK_KEYS)[number];
const taskWhere = (s: any, t: TaskKey) => t === 'review'
    ? s`(r.status = 'submitted' AND r.actual_amount IS NULL AND r.approval_stage = 'hrd')`
    : t === 'director'
    ? s`(r.status = 'submitted' AND r.actual_amount IS NULL AND r.approval_stage = 'director')`
    : t === 'actual'
        // ไม่เบิกค่าใช้จ่าย ไม่มียอดให้การเงินยืนยัน
        ? s`(r.status = 'submitted' AND r.actual_amount IS NULL AND r.approval_stage = 'approved' AND r.cost_mode <> 'no_claim')`
        : s`(r.status = 'submitted' AND r.actual_amount IS NULL AND r.approval_stage IN ('hrd', 'returned', 'chain', 'director') AND r.start_at < now() + make_interval(days => ${SOON_DAYS}))`;
/** งานค้างที่ต้องทำก่อนขึ้นก่อน — ผล ผอ./ใกล้เดินทาง เรียงตามวันออกเดินทาง · ยอดการเงิน เรียงตามวันกลับ */
const taskOrder = (s: any, t: TaskKey) => t === 'actual' ? s`r.end_at ASC, r.id ASC` : s`r.start_at ASC, r.id ASC`;

// ── หน้าอนุมัติการเดินทาง (หัวหน้ากลุ่มงาน / หัวหน้ากลุ่มภารกิจ — ผอ. ลงนามบนกระดาษ ไม่มีหน้านี้) ──
const APPROVE_BUCKETS = ['mine', 'inprogress', 'passed', 'rejected', 'cancelled'] as const;
type ApproveBucket = (typeof APPROVE_BUCKETS)[number];
/** mine = รอท่าน · inprogress = ยังอยู่ในสาย รอขั้นอื่น · passed = ผ่านสายแล้ว (รอ/ได้ผล ผอ.) · rejected · cancelled (alias r) */
const bucketWhere = (s: any, b: ApproveBucket, uid: number) =>
    b === 'mine' ? pendingFor(s, uid)
        : b === 'inprogress' ? s`(r.status = 'submitted' AND r.approval_stage IN ('hrd', 'returned', 'chain') AND NOT ${pendingFor(s, uid)})`
            : b === 'passed' ? s`(r.status = 'submitted' AND r.approval_stage IN ('director', 'approved'))`
                : b === 'rejected' ? s`(r.status = 'rejected')` : s`(r.status = 'cancelled')`;
const approveBuckets = async (uid: number) => {
    const [c] = await core_kon`SELECT
            count(*) FILTER (WHERE ${bucketWhere(core_kon, 'mine', uid)})::int AS mine,
            count(*) FILTER (WHERE ${bucketWhere(core_kon, 'inprogress', uid)})::int AS inprogress,
            count(*) FILTER (WHERE ${bucketWhere(core_kon, 'passed', uid)})::int AS passed,
            count(*) FILTER (WHERE ${bucketWhere(core_kon, 'rejected', uid)})::int AS rejected,
            count(*) FILTER (WHERE ${bucketWhere(core_kon, 'cancelled', uid)})::int AS cancelled
        FROM hrd_travel_requests r WHERE ${involvedIn(core_kon, uid)}`;
    return c;
};

// แท็บกรองตามขั้นของหน้ารายการคำขอ (alias r)
const STAGE_KEYS = ['hrd', 'returned', 'chain', 'director', 'approved', 'rejected', 'cancelled'] as const;
type StageKey = (typeof STAGE_KEYS)[number];
const stageWhere = (s: any, k: StageKey) => k === 'rejected' ? s`(r.status = 'rejected')` : k === 'cancelled' ? s`(r.status = 'cancelled')`
    : s`(r.status = 'submitted' AND r.approval_stage = ${k})`;

export const getRequests = async ({ query, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        // mine = ยื่นเอง/ร่วมเดินทาง · approve = รอฉันอนุมัติ + ที่ฉันอยู่ในสาย/เคยกด · all = ADMIN/HRD
        const scope = query?.scope === 'all' ? 'all' : query?.scope === 'approve' ? 'approve' : 'mine';
        if (scope === 'all' && !(await canManage(uid))) return fail(set, 403, 'ดูคำขอทั้งหมดได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const search = String(query?.search ?? '').trim().slice(0, 100);
        const status = ['submitted', 'rejected', 'cancelled'].includes(query?.status) ? query.status : null;
        const pendingOnly = scope === 'approve' && query?.pending === '1';
        // หน้าอนุมัติ (scope=approve) แยกกลุ่ม: รอท่าน · รอขั้นอื่น · ผ่านสายแล้ว · ไม่อนุมัติ · ยกเลิก
        const bucket = scope === 'approve' && (APPROVE_BUCKETS as readonly string[]).includes(query?.bucket) ? query.bucket as ApproveBucket : null;
        // ?task= ใช้ได้เฉพาะ scope=all (ADMIN/HRD ผ่านการตรวจด้านบนแล้ว)
        const task = scope === 'all' && (TASK_KEYS as readonly string[]).includes(query?.task) ? query.task as TaskKey : null;
        const limit = Math.min(Math.max(Number(query?.limit) || 50, 1), 200);
        const offset = Math.max(Number(query?.offset) || 0, 0);
        const like = '%' + search + '%';
        const stage = (STAGE_KEYS as readonly string[]).includes(query?.stage) ? query.stage as StageKey : null;
        const searchWhere = search ? core_kon`AND (r.subject ILIKE ${like} OR r.purpose ILIKE ${like} OR r.location ILIKE ${like} OR r.requester_name ILIKE ${like} OR r.memo_no ILIKE ${like}
                OR EXISTS (SELECT 1 FROM hrd_travel_request_travelers st WHERE st.request_id = r.id AND st.name ILIKE ${like}))` : core_kon``;
        const where = core_kon`TRUE
            ${scope === 'mine' ? core_kon`AND ${mineIn(core_kon, uid)}` : core_kon``}
            ${scope === 'approve' ? (pendingOnly ? core_kon`AND ${pendingFor(core_kon, uid)}` : core_kon`AND ${involvedIn(core_kon, uid)}`) : core_kon``}
            ${searchWhere}
            ${status ? core_kon`AND r.status = ${status}` : core_kon``}
            ${stage ? core_kon`AND ${stageWhere(core_kon, stage)}` : core_kon``}
            ${task ? core_kon`AND ${taskWhere(core_kon, task)}` : core_kon``}
            ${bucket ? core_kon`AND ${bucketWhere(core_kon, bucket, uid)}` : core_kon``}`;
        const [rows, [{ total }]] = await Promise.all([
            // แท็บรออนุมัติ: ที่รอฉันขึ้นก่อน
            core_kon`SELECT ${REQ_COLS(core_kon)}, ${IS_TRAVELER(core_kon, uid)}, (SELECT count(*)::int FROM hrd_travel_request_travelers t WHERE t.request_id = r.id) AS traveler_count,
                            -- ชื่อผู้เดินทางทุกคน (ผู้ขอก่อน) — แสดงในรายการและค้นหาได้
                            (SELECT COALESCE(json_agg(t.name ORDER BY t.sort_order, t.id), '[]'::json) FROM hrd_travel_request_travelers t WHERE t.request_id = r.id) AS traveler_names
                     FROM hrd_travel_requests r WHERE ${where}
                     ORDER BY ${task ? taskOrder(core_kon, task) : core_kon`${scope === 'approve' ? core_kon`${pendingFor(core_kon, uid)} DESC,` : core_kon``} r.start_at DESC, r.id DESC`} LIMIT ${limit} OFFSET ${offset}`,
            core_kon`SELECT count(*)::int AS total FROM hrd_travel_requests r WHERE ${where}`,
        ]);
        const scopeWhere = scope === 'mine' ? mineIn(core_kon, uid) : scope === 'approve' ? involvedIn(core_kon, uid) : core_kon`TRUE`;
        const [manager, [{ pending }], [{ soon, soon_overdue }], [stageCounts]] = await Promise.all([
            canManage(uid),
            core_kon`SELECT count(*)::int AS pending FROM hrd_travel_requests r WHERE ${pendingFor(core_kon, uid)}`,
            // ใกล้เดินทางแต่ ผอ. ยังไม่อนุมัติ — ในขอบเขตเดียวกับแท็บ (ไม่ขึ้นกับคำค้น/ตัวกรอง)
            core_kon`SELECT count(*)::int AS soon, count(*) FILTER (WHERE r.start_at < now())::int AS soon_overdue
                     FROM hrd_travel_requests r WHERE ${scopeWhere} AND ${taskWhere(core_kon, 'soon')}`,
            // จำนวนแต่ละแท็บขั้น — ในขอบเขตเดียวกับแท็บ + คำค้น (ไม่ขึ้นกับตัวกรองอื่น)
            core_kon`SELECT count(*)::int AS "all",
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'hrd')})::int AS hrd,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'returned')})::int AS returned,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'chain')})::int AS chain,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'director')})::int AS director,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'approved')})::int AS approved,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'rejected')})::int AS rejected,
                       count(*) FILTER (WHERE ${stageWhere(core_kon, 'cancelled')})::int AS cancelled
                     FROM hrd_travel_requests r WHERE ${scopeWhere} ${searchWhere}`,
        ]);
        // ของฉัน: คำขอที่ ผอ. อนุมัติแล้ว (HRD อัปเดตสถานะ) และยังไม่ถึงวันกลับ — แจ้งผู้เดินทางว่าเดินทางได้
        const cleared = scope === 'mine' ? await core_kon`
            SELECT r.id, r.subject, r.location, r.start_at, r.end_at, r.director_at, r.director_note, r.cost_mode, r.trip_dates::text[] AS trip_dates
            FROM hrd_travel_requests r
            WHERE ${mineIn(core_kon, uid)} AND r.status = 'submitted' AND r.approval_stage = 'approved' AND r.end_at >= now()
            ORDER BY r.start_at LIMIT 10` : undefined;
        // ของฉัน: แจ้งเตรียมเอกสารเบิกค่าใช้จ่ายจริง — ตั้งแต่ 08:00 วันถัดจากวันกลับ (เวลาไทย) จนกว่าจะส่งเบิก (ผู้ขอเท่านั้น — เบิกแทนทั้งคณะ)
        const claimDue = scope === 'mine' ? await core_kon`
            SELECT r.id, r.subject, r.location, r.start_at, r.end_at, r.vehicle_mode, r.lodging_mode, r.registration_amount::float8 AS registration_amount,
                   (r.transport_amount + r.taxi_go_amount + r.taxi_back_amount + r.home_station_amount)::float8 AS transport_amount,
                   (SELECT x.status FROM hrd_travel_reports x WHERE x.request_id = r.id) AS report_status,
                   (SELECT cl.status FROM hrd_travel_claims cl WHERE cl.request_id = r.id) AS claim_status
            FROM hrd_travel_requests r LEFT JOIN hrd_travel_claims c ON c.request_id = r.id
            WHERE r.requester_id = ${uid} AND r.status = 'submitted' AND r.approval_stage = 'approved' AND r.cost_mode <> 'no_claim' AND r.actual_amount IS NULL
              AND (c.id IS NULL OR c.status IN ('draft', 'returned'))
              AND ((date_trunc('day', r.end_at AT TIME ZONE 'Asia/Bangkok') + interval '1 day 8 hours') AT TIME ZONE 'Asia/Bangkok') <= now()
            ORDER BY r.end_at LIMIT 10` : undefined;
        // จำนวนแต่ละกลุ่มของหน้าอนุมัติ — ไม่ขึ้นกับคำค้น/ตัวกรอง
        return { success: true, data: { rows: rows.map((r: any) => ({ ...r, ...permsOf(r, uid, manager) })), total, limit, offset, can_manage: manager, pending_approvals: pending,
            soon: { count: soon, overdue: soon_overdue, days: SOON_DAYS }, ...(cleared ? { cleared } : {}), ...(claimDue ? { claim_due: claimDue } : {}), stage_counts: stageCounts, ...(scope === 'approve' ? { buckets: await approveBuckets(uid) } : {}) } };
    } catch (e: any) {
        console.error('[hrdRequest] list:', e?.message);
        return fail(set, 500, 'โหลดรายการคำขอไม่สำเร็จ');
    }
};

export const getRequestById = async ({ params, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const [r] = await core_kon`SELECT ${REQ_COLS(core_kon)}, ${IS_TRAVELER(core_kon, uid)} FROM hrd_travel_requests r WHERE r.id = ${Number(params.id)}`;
        if (!r) return fail(set, 404, 'ไม่พบคำขอ');
        if (!(await canViewRequest(uid, r))) return fail(set, 403, 'ไม่มีสิทธิ์ดูคำขอนี้');
        const [travelers, approvals, manager, [sig], files, reviews, changes] = await Promise.all([
            loadTravelers([r.id]), loadApprovals(r.id), canManage(uid),
            core_kon`SELECT requester_signature FROM hrd_travel_requests WHERE id = ${r.id}`,
            // ไฟล์แนบ (หนังสือต้นเรื่อง / อนุมัติเครื่องบิน / อนุมัติรถยนต์ส่วนตัว) — src/controllers/hrdTravelFileController.ts
            core_kon`SELECT f.id, f.kind, f.original_name, f.mime, f.size_bytes, f.uploaded_at, CONCAT(u.pname, u.fname, ' ', u.lname) AS uploaded_by_name
                     FROM hrd_travel_request_files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE f.request_id = ${r.id} ORDER BY f.kind, f.id`,
            core_kon`SELECT reviewer_name, action, note, acted_at FROM hrd_travel_request_reviews WHERE request_id = ${r.id} ORDER BY acted_at, id`,
            core_kon`SELECT kind, before, after, note, changed_by_name, changed_at FROM hrd_travel_request_changes WHERE request_id = ${r.id} ORDER BY changed_at, id`,
        ]);
        const signers = await signersOf(r, approvals);
        // ประวัติในปีงบของวันออกเดินทาง: ไปแล้วก่อนครั้งนี้ (prior_trips) และทั้งปีไม่นับครั้งนี้ (fy_trips)
        const fy = fiscalYearOf(new Date(r.start_at).getTime());
        const { from } = fyRange(fy);
        const ids = travelers.map((t: any) => Number(t.user_id));
        const [fyTrips, prior] = await Promise.all([
            tripCounts(ids, fy, r.id),
            ids.length ? core_kon`SELECT t.user_id, count(*)::int AS n FROM hrd_travel_request_travelers t JOIN hrd_travel_requests x ON x.id = t.request_id
                WHERE t.user_id IN ${core_kon(ids)} AND NOT t.absent AND x.status = 'submitted' AND x.id <> ${r.id} AND x.start_at >= ${from} AND x.start_at < ${r.start_at}
                GROUP BY t.user_id` : Promise.resolve([]),
        ]);
        const priorMap = new Map(prior.map((p: any) => [Number(p.user_id), p.n]));
        const withTrips = travelers.map((t: any) => ({ ...t, fy_trips: fyTrips.get(Number(t.user_id)) ?? 0, prior_trips: priorMap.get(Number(t.user_id)) ?? 0 }));
        return {
            success: true,
            data: {
                ...r, fiscal_year: fy, travelers: withTrips, signers, requester_signature: sig?.requester_signature ?? null, files, reviews, changes,
                // ไฟล์ที่ต้องแนบแต่ยังไม่มี: หนังสือต้นเรื่องทุกคำขอ · เครื่องบิน → อนุมัติเดินทางโดยเครื่องบิน · รถส่วนตัว → อนุมัติใช้รถยนต์ส่วนตัว
                // ไม่เบิกค่าใช้จ่าย ไม่บังคับหนังสือต้นเรื่อง · ขออนุมัติใช้รถราชการ → หนังสือขออนุมัติใช้รถ
                missing_files: [...(r.cost_mode === 'no_claim' ? [] : ['source']), ...(r.vehicle_mode === 'plane' ? ['plane'] : []), ...(r.vehicle_mode === 'private' ? ['private_car'] : []),
                    ...(r.vehicle_mode === 'gov_car' && r.vehicle_request ? ['vehicle_use'] : [])]
                    .filter(k => !files.some((f: any) => f.kind === k)),
                approvals: approvals.map((a: any) => ({ ...a, signature: undefined })),   // ภาพลายเซ็นอยู่ใน signers แล้ว
                ...permsOf({ ...r, traveler_count: travelers.length }, uid, manager),
            },
        };
    } catch (e: any) {
        console.error('[hrdRequest] get:', e?.message);
        return fail(set, 500, 'โหลดคำขอไม่สำเร็จ');
    }
};

/**
 * เริ่มสายอนุมัติตามโหมดการลงนามของกลุ่มผู้ขอ — ทุกคำขอ (ยื่นใหม่/แก้ไข) เริ่มที่ HRD ตรวจ (approval_stage hrd)
 *   esign: ลายเซ็นผู้ขอ (ต้องตั้งก่อน) · HRD ผ่านแล้วเข้าสายหัวหน้า (ไม่มีขั้นในระบบ เช่น ผู้ขอเป็นหัวหน้ากลุ่มภารกิจ = เสนอ ผอ. ทันที)
 *   paper: ไม่ใช้ลายเซ็นในระบบ · HRD ผ่านแล้วขั้น director ทันที (HRD บันทึกผลตามเอกสาร) · เก็บสายไว้พิมพ์ชื่อผู้ลงนามในบันทึกข้อความ
 */
/** ตัดขั้นที่ผู้อนุมัติเป็นผู้เดินทางในคำขอ (หัวหน้าร่วมเดินทาง = ข้ามขึ้นขั้นบน) แล้วเรียงลำดับใหม่ */
const skipTravelers = (chain: ChainStep[], travelerIds: number[]) =>
    chain.filter(s => !travelerIds.includes(Number(s.approver_id))).map((s, i) => ({ ...s, step: i + 1 }));
/** สายในระบบของผู้ขอ ตามฐานะที่เลือก — คืน null เมื่อฐานะไม่ถูกต้อง */
const chainFor = async (uid: number, capacityKey: unknown) => {
    const caps = await capacitiesOf(uid);
    if (!caps.length) return { cap: null, chain: await travelChainOf(uid) };
    const key = capacityKey == null || capacityKey === '' ? caps[0].key : String(capacityKey);
    const cap = caps.find(c => c.key === key) ?? null;
    return cap ? { cap, chain: cap.steps } : null;
};
const approvalStart = async (sql: any, uid: number, capacityKey?: unknown, travelerIds: number[] = []) => {
    const [{ mode }, caps] = await Promise.all([signModeOf(sql, uid), capacitiesOf(uid)]);
    // ขออนุมัติในฐานะ — หัวหน้าหลายหน่วยเลือกฐานะ (ไม่ส่งมา = ฐานะแรก) · ฐานะที่ไม่ใช่ของตัวเอง/พ้นแล้ว = 400
    let cap: ApprovalCapacity | null = null;
    if (caps.length) {
        const key = capacityKey == null || capacityKey === '' ? caps[0].key : String(capacityKey);
        cap = caps.find(c => c.key === key) ?? null;
        if (!cap) throw new Bad(400, 'ฐานะที่เลือกไม่ถูกต้อง หรือไม่ได้เป็นหัวหน้าหน่วยนี้แล้ว — เลือกใหม่', 'approval_capacity');
    }
    const chain = skipTravelers(cap ? cap.steps : await travelChainOf(uid), travelerIds);
    const capCols = cap ? { approval_capacity: cap.key, capacity_label: cap.label, requester_unit: cap.unit_name } : { approval_capacity: null, capacity_label: null };
    if (mode === 'paper') return { sign_mode: 'paper', requester_signature: null, approval_chain: sql.json(chain), current_step: 1, approval_stage: 'hrd', ...capCols };
    const signature = await signatureOf(sql, uid);
    if (!signature) throw new Bad(400, NO_SIGNATURE, 'signature');
    return { sign_mode: 'esign', requester_signature: signature, approval_chain: sql.json(chain), current_step: 1, approval_stage: 'hrd', ...capCols };
};
/** ขั้นถัดจาก HRD ตรวจผ่าน */
const afterHrd = (r: { sign_mode: string; approval_chain: unknown }) =>
    r.sign_mode === 'esign' && parseChain(r.approval_chain).length ? 'chain' : 'director';

export const createRequest = async ({ body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const id = await core_kon.begin(async (sql: any) => {
            const { row, travelers } = await computeRequest(sql, body, uid);
            const approval = await approvalStart(sql, uid, body?.approval_capacity, travelers.map(t => t.user_id));
            const [r] = await sql`INSERT INTO hrd_travel_requests ${sql({ ...row, ...approval, updated_by: uid })} RETURNING id`;
            await sql`INSERT INTO hrd_travel_request_travelers ${sql(travelers.map(t => ({ ...t, request_id: r.id })))}`;
            return r.id;
        });
        return { success: true, data: { id } };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] create:', e?.message);
        return fail(set, 500, 'บันทึกคำขอไม่สำเร็จ');
    }
};

export const updateRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        await core_kon.begin(async (sql: any) => {
            const [cur] = await sql`SELECT id, requester_id, status, budget_id, actual_amount, current_step, approval_stage FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!cur) throw new Bad(404, 'ไม่พบคำขอ');
            if (cur.requester_id !== uid) throw new Bad(403, 'แก้ไขได้เฉพาะผู้ขอ');
            if (cur.status !== 'submitted') throw new Bad(409, cur.status === 'rejected' ? 'คำขอนี้ไม่ได้รับอนุมัติ แก้ไขไม่ได้ — ยื่นคำขอใหม่' : 'คำขอนี้ยกเลิกแล้ว แก้ไขไม่ได้');
            if (cur.actual_amount != null) throw new Bad(409, 'การเงินยืนยันยอดเบิกจ่ายแล้ว แก้ไขคำขอไม่ได้');
            if (!editableStage(cur)) throw new Bad(409, cur.approval_stage === 'chain' ? 'หัวหน้าลงนามอนุมัติแล้ว แก้ไขคำขอไม่ได้ — ยกเลิกแล้วยื่นใหม่'
                : 'เสนอผู้อำนวยการแล้ว แก้ไขคำขอไม่ได้ — ยกเลิกแล้วยื่นใหม่');
            const { row, travelers } = await computeRequest(sql, body, uid, cur.budget_id);
            // แก้แล้วลงนามใหม่ด้วยลายเซ็นปัจจุบัน และคิดสายอนุมัติใหม่ตามผังปัจจุบัน
            const approval = await approvalStart(sql, uid, body?.approval_capacity, travelers.map(t => t.user_id));
            await sql`UPDATE hrd_travel_requests SET ${sql({ ...row, ...approval, updated_by: uid, updated_at: new Date() })} WHERE id = ${cur.id}`;
            await sql`DELETE FROM hrd_travel_request_travelers WHERE request_id = ${cur.id}`;
            await sql`INSERT INTO hrd_travel_request_travelers ${sql(travelers.map(t => ({ ...t, request_id: cur.id })))}`;
        });
        return { success: true, data: { id: Number(params.id) } };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] update:', e?.message);
        return fail(set, 500, 'บันทึกคำขอไม่สำเร็จ');
    }
};

// ประวัติการไปราชการของบุคลากรหนึ่งคนในปีงบ — ADMIN/HRD ดูได้ทุกคน · คนอื่นดูได้เฉพาะของตัวเอง
export const getTravelHistory = async ({ query, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const target = Number(query?.user_id) || uid;
        if (target !== uid && !(await canManage(uid))) return fail(set, 403, 'ดูประวัติของผู้อื่นได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const fy = Number(query?.fiscal_year) || fiscalYearOf(Date.now());
        const { from, to } = fyRange(fy);
        const [[person], rows] = await Promise.all([
            peopleWithRate(core_kon, [target]),
            core_kon`
                SELECT r.id, r.subject, r.purpose, r.location, r.start_at, r.end_at, r.status, r.requester_name,
                       r.allowance_days::float8 AS allowance_days, ${ALLOWANCE_SQL(core_kon)}::float8 AS allowance,
                       t.is_requester, r.total_amount::float8 AS total_amount, r.actual_amount::float8 AS actual_amount,
                       (SELECT count(*)::int FROM hrd_travel_request_travelers x WHERE x.request_id = r.id) AS traveler_count
                FROM hrd_travel_request_travelers t JOIN hrd_travel_requests r ON r.id = t.request_id
                WHERE t.user_id = ${target} AND NOT t.absent AND r.start_at >= ${from} AND r.start_at < ${to}
                ORDER BY r.start_at DESC, r.id DESC`,
        ]);
        if (!person) return fail(set, 404, 'ไม่พบบุคลากร');
        const active = rows.filter((r: any) => r.status === 'submitted');
        const summary = {
            trips: active.length,
            days: active.reduce((n: number, r: any) => n + r.allowance_days, 0),
            allowance: round2(active.reduce((n: number, r: any) => n + r.allowance, 0)),
            past: active.filter((r: any) => new Date(r.end_at).getTime() < Date.now()).length,
            upcoming: active.filter((r: any) => new Date(r.end_at).getTime() >= Date.now()).length,
            cancelled: rows.filter((r: any) => r.status === 'cancelled').length,
            rejected: rows.filter((r: any) => r.status === 'rejected').length,
        };
        return { success: true, data: { fiscal_year: fy, person: { id: person.id, name: person.name, position: person.position, unit: person.unit }, summary, rows } };
    } catch (e: any) {
        console.error('[hrdRequest] history:', e?.message);
        return fail(set, 500, 'โหลดประวัติไม่สำเร็จ');
    }
};

// สรุปรายบุคคลในปีงบ (ADMIN/HRD) — เรียงตามจำนวนครั้งมากสุด
export const getTravelerStats = async ({ query, user, set }: any) => {
    try {
        if (!(await canManage(Number(user?.id)))) return fail(set, 403, 'เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const fy = Number(query?.fiscal_year) || fiscalYearOf(Date.now());
        const { from, to } = fyRange(fy);
        const search = String(query?.search ?? '').trim().slice(0, 100);
        const limit = Math.min(Math.max(Number(query?.limit) || 50, 1), 200);
        const offset = Math.max(Number(query?.offset) || 0, 0);
        const like = '%' + search + '%';
        const base = core_kon`FROM hrd_travel_request_travelers t
            JOIN hrd_travel_requests r ON r.id = t.request_id AND r.status = 'submitted' AND NOT t.absent AND r.start_at >= ${from} AND r.start_at < ${to}
            JOIN users u ON u.id = t.user_id
            LEFT JOIN user_positions up ON up.user_position_id = u.user_position_id
            LEFT JOIN majors mj ON mj.major_id = u.major_id
            WHERE TRUE ${search ? core_kon`AND (${nameOf()} ILIKE ${like} OR mj.name ILIKE ${like} OR up.position_name ILIKE ${like})` : core_kon``}`;
        const [rows, [{ total, trips }]] = await Promise.all([
            core_kon`SELECT u.id, ${nameOf()} AS name, ${POS_SQL()} AS position, mj.name AS unit,
                            count(*)::int AS trips, SUM(r.allowance_days)::float8 AS days, SUM(${ALLOWANCE_SQL(core_kon)})::float8 AS allowance,
                            MAX(r.start_at) AS last_start
                     ${base} GROUP BY u.id, u.pname, u.fname, u.lname, up.position_name, mj.name
                     ORDER BY trips DESC, days DESC, u.fname LIMIT ${limit} OFFSET ${offset}`,
            core_kon`SELECT count(DISTINCT u.id)::int AS total, count(*)::int AS trips ${base}`,
        ]);
        return { success: true, data: { fiscal_year: fy, rows, total, trips } };
    } catch (e: any) {
        console.error('[hrdRequest] stats:', e?.message);
        return fail(set, 500, 'โหลดสรุปรายบุคคลไม่สำเร็จ');
    }
};

// บันทึกยอดที่การเงินยืนยันแล้ว (ADMIN/HRD) — ยอดนี้เท่านั้นที่ตัดงบ · actual_amount = null = ล้าง (กลับเป็นประมาณการรอยืนยัน)
// ไม่บล็อกเมื่อเกินวงเงิน (เงินจ่ายไปแล้วจริง) — dashboard แสดงคงเหลือติดลบให้เห็น
export const recordActual = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'บันทึกยอดยืนยันจากการเงินได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const clear = body?.actual_amount === null;
        const amount = clear ? null : money(body?.actual_amount, 'actual_amount', 'ยอดที่การเงินยืนยัน');
        if (!clear && (body?.actual_amount === undefined || body?.actual_amount === '')) return fail(set, 400, 'กรุณาระบุยอดที่การเงินยืนยัน', 'actual_amount');
        const note = text(body?.actual_note, 'actual_note', 'หมายเหตุ', 300, false);
        const r = await core_kon.begin(async (sql: any) => {
            const [cur] = await sql`SELECT id, status, approval_stage, cost_mode FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (cur?.cost_mode === 'no_claim') throw new Bad(409, 'คำขอนี้ไม่เบิกค่าใช้จ่าย ไม่ต้องบันทึกยอดเบิกจ่าย');
            const [cl] = cur ? await sql`SELECT status FROM hrd_travel_claims WHERE request_id = ${cur.id}` : [];
            if (cl && cl.status !== 'draft') throw new Bad(409, 'คำขอนี้เบิกผ่านระบบเคลียร์ค่าใช้จ่ายแล้ว — ยอดจริงมาจากการเงินยืนยัน');
            if (!cur) throw new Bad(404, 'ไม่พบคำขอ');
            if (cur.status !== 'submitted') throw new Bad(409, cur.status === 'rejected' ? 'คำขอนี้ไม่ได้รับอนุมัติ' : 'คำขอนี้ยกเลิกแล้ว');
            if (!clear && cur.approval_stage !== 'approved') throw new Bad(409, 'ยังไม่ได้บันทึกว่าผู้อำนวยการอนุมัติ — บันทึกผลคำสั่ง ผอ. ก่อน');
            await sql`UPDATE hrd_travel_requests SET actual_amount = ${amount}, actual_note = ${clear ? null : note},
                      actual_by = ${clear ? null : uid}, actual_at = ${clear ? null : new Date()}, updated_by = ${uid}, updated_at = NOW()
                      WHERE id = ${cur.id}`;
            return { id: cur.id, actual_amount: amount };
        });
        return { success: true, data: r };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] actual:', e?.message);
        return fail(set, 500, 'บันทึกยอดยืนยันไม่สำเร็จ');
    }
};

// ── อนุมัติในระบบ (หัวหน้ากลุ่มงาน → หัวหน้ากลุ่มภารกิจ) ──
// ผู้อนุมัติของขั้นปัจจุบันเท่านั้น ต้องตั้งลายเซ็นก่อน · ไม่อนุมัติต้องมีเหตุผล = จบคำขอ (status rejected)
// อนุมัติขั้นสุดท้าย = รอ ผอ. ลงนามบนกระดาษ (approval_stage director)
const actOnRequest = async ({ params, body, user, set }: any, action: 'approved' | 'rejected') => {
    try {
        const uid = Number(user?.id);
        const comment = text(body?.comment, 'comment', action === 'rejected' ? 'เหตุผลที่ไม่อนุมัติ' : 'ความเห็น', 300, action === 'rejected');
        const out = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, requester_id, status, approval_stage, approval_chain, current_step FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted') throw new Bad(409, r.status === 'rejected' ? 'คำขอนี้ไม่ได้รับอนุมัติแล้ว' : 'คำขอนี้ยกเลิกแล้ว');
            if (r.approval_stage === 'hrd' || r.approval_stage === 'returned') throw new Bad(409, 'คำขอนี้ยังรอเจ้าหน้าที่ HRD ตรวจ', 'NOT_PENDING');
            if (r.approval_stage !== 'chain') throw new Bad(409, 'คำขอนี้ผ่านการอนุมัติในระบบครบแล้ว', 'NOT_PENDING');
            const chain = parseChain(r.approval_chain);
            const step = chain.find(s => Number(s.step) === Number(r.current_step));
            if (!step) throw new Bad(500, 'สายอนุมัติของคำขอนี้ไม่สมบูรณ์ กรุณาติดต่อผู้ดูแลระบบ');
            if (Number(step.approver_id) !== uid) throw new Bad(403, `ขั้นนี้รอ${step.level_name} (${step.approver_name}) อนุมัติ`);
            if (r.requester_id === uid) throw new Bad(403, 'อนุมัติคำขอของตัวเองไม่ได้');
            const signature = await signatureOf(sql, uid);
            if (!signature) throw new Bad(400, NO_SIGNATURE, 'signature');
            const position = (await positionsOf([uid])).get(uid) ?? null;
            await sql`INSERT INTO hrd_travel_request_approvals ${sql({
                request_id: r.id, step: step.step, level: step.level, approver_id: uid, approver_name: step.approver_name, approver_position: position,
                is_acting: !!step.is_acting, unit_name: step.unit_name ?? null, action, comment, signature,
            })}`;
            if (action === 'rejected') {
                await sql`UPDATE hrd_travel_requests SET status = 'rejected', reject_reason = ${comment}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
                return { status: 'rejected', message: 'บันทึกการไม่อนุมัติแล้ว' };
            }
            const next = Number(r.current_step) + 1;
            const nextStep = chain.find(s => Number(s.step) === next);
            await sql`UPDATE hrd_travel_requests SET current_step = ${next}, approval_stage = ${nextStep ? 'chain' : 'director'}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
            return nextStep
                ? { status: 'chain', message: `อนุมัติแล้ว ส่งต่อให้${nextStep.level_name} (${nextStep.approver_name})` }
                : { status: 'director', message: 'อนุมัติแล้ว — รอผู้อำนวยการลงนามในบันทึกข้อความ' };
        });
        return { success: true, data: { id: Number(params.id), status: out.status }, message: out.message };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] act:', e?.message);
        return fail(set, 500, 'บันทึกการอนุมัติไม่สำเร็จ');
    }
};
export const approveRequest = (ctx: any) => actOnRequest(ctx, 'approved');
export const rejectRequest = (ctx: any) => actOnRequest(ctx, 'rejected');

// ── เจ้าหน้าที่ HRD ตรวจคำขอ (ขั้นแรก ก่อนเข้าสายหัวหน้า) — body { result: passed|returned|rejected, note? } ──
// passed → เข้าสายหัวหน้า (เดินเอกสาร/ไม่มีหัวหน้าในสาย → รอ ผอ.) · returned → ผู้ขอแก้ไขแล้วส่งใหม่ (ต้องมีเหตุผล)
// rejected → ไม่อนุมัติ จบคำขอ (ต้องมีเหตุผล) · ตรวจคำขอของตัวเองไม่ได้
const REVIEW_RESULTS = ['passed', 'returned', 'rejected'] as const;
export const reviewRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'ตรวจคำขอได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const result = body?.result;
        if (!(REVIEW_RESULTS as readonly string[]).includes(result)) return fail(set, 400, 'เลือกผลการตรวจ (ผ่าน / ส่งกลับแก้ไข / ไม่อนุมัติ)', 'result');
        const note = multiline(body?.note, 'note', result === 'returned' ? 'สิ่งที่ต้องแก้ไข' : result === 'rejected' ? 'เหตุผลที่ไม่อนุมัติ' : 'หมายเหตุ', 1000, result !== 'passed');
        const out = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, requester_id, status, approval_stage, sign_mode, approval_chain FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted') throw new Bad(409, r.status === 'rejected' ? 'คำขอนี้ไม่ได้รับอนุมัติแล้ว' : 'คำขอนี้ยกเลิกแล้ว');
            if (r.approval_stage === 'returned') throw new Bad(409, 'ส่งกลับให้ผู้ขอแก้ไขแล้ว — รอผู้ขอส่งใหม่', 'NOT_PENDING');
            if (r.approval_stage !== 'hrd') throw new Bad(409, 'คำขอนี้ผ่านการตรวจของ HRD แล้ว', 'NOT_PENDING');
            if (r.requester_id === uid) throw new Bad(403, 'ตรวจคำขอของตัวเองไม่ได้ — ให้เจ้าหน้าที่ HRD คนอื่นตรวจ');
            if ((await sql`SELECT 1 FROM hrd_travel_request_travelers WHERE request_id = ${r.id} AND user_id = ${uid}`).length)
                throw new Bad(403, 'ท่านเป็นผู้ร่วมเดินทางในคำขอนี้ ตรวจไม่ได้ — ให้เจ้าหน้าที่ HRD คนอื่นตรวจ');
            const [{ name }] = await sql`SELECT CONCAT(pname, fname, ' ', lname) AS name FROM users WHERE id = ${uid}`;
            await sql`INSERT INTO hrd_travel_request_reviews ${sql({ request_id: r.id, reviewer_id: uid, reviewer_name: String(name ?? '').trim() || '-', action: result, note })}`;
            if (result === 'rejected') {
                await sql`UPDATE hrd_travel_requests SET status = 'rejected', reject_reason = ${note && note.length > 300 ? note.slice(0, 299) + '…' : note}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
                return { stage: 'hrd', message: 'บันทึกการไม่อนุมัติแล้ว' };
            }
            const stage = result === 'returned' ? 'returned' : afterHrd(r);
            await sql`UPDATE hrd_travel_requests SET approval_stage = ${stage}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
            const next = stage === 'chain' ? parseChain(r.approval_chain)[0] : null;
            return {
                stage,
                message: stage === 'returned' ? 'ส่งกลับให้ผู้ขอแก้ไขแล้ว'
                    : next ? `ตรวจผ่าน ส่งต่อให้${next.level_name} (${next.approver_name})`
                        : r.sign_mode === 'paper' ? 'ตรวจผ่าน — เดินเอกสารเสนอผู้อำนวยการ' : 'ตรวจผ่าน — รอผู้อำนวยการลงนามในบันทึกข้อความ',
            };
        });
        return { success: true, data: { id: Number(params.id), result, approval_stage: out.stage }, message: out.message };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] review:', e?.message);
        return fail(set, 500, 'บันทึกผลการตรวจไม่สำเร็จ');
    }
};

// บันทึกผลคำสั่ง ผอ. ตามบันทึกข้อความที่ลงนามจริงแล้ว (ADMIN/HRD) — body { result: approved|rejected, note? }
// HRD รับเอกสารที่ ผอ. ลงนามแล้วอัปเดตสถานะ = แจ้งผู้เดินทาง (ผู้ขอ + ผู้ร่วมเดินทาง) ในระบบว่าเดินทางได้ / ไม่ได้รับอนุมัติ
export const recordDirector = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'บันทึกผลคำสั่งผู้อำนวยการได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const result = body?.result;
        if (result !== 'approved' && result !== 'rejected') return fail(set, 400, 'เลือกผลคำสั่ง (อนุมัติ / ไม่อนุมัติ)', 'result');
        const note = text(body?.note, 'note', result === 'rejected' ? 'เหตุผลที่ไม่อนุมัติ' : 'หมายเหตุ', 300, result === 'rejected');
        await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, status, approval_stage FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted') throw new Bad(409, r.status === 'rejected' ? 'คำขอนี้ไม่ได้รับอนุมัติแล้ว' : 'คำขอนี้ยกเลิกแล้ว');
            if (r.approval_stage !== 'director') throw new Bad(409, r.approval_stage === 'chain' ? 'ยังรอหัวหน้าอนุมัติในระบบ'
                : r.approval_stage === 'hrd' || r.approval_stage === 'returned' ? 'ยังรอเจ้าหน้าที่ HRD ตรวจ' : 'บันทึกผลคำสั่งผู้อำนวยการไปแล้ว');
            await sql`UPDATE hrd_travel_requests SET director_result = ${result}, director_note = ${note}, director_by = ${uid}, director_at = NOW(),
                      approval_stage = ${result === 'approved' ? 'approved' : 'director'}, status = ${result === 'approved' ? 'submitted' : 'rejected'},
                      reject_reason = ${result === 'rejected' ? note : null}, updated_by = ${uid}, updated_at = NOW()
                      WHERE id = ${r.id}`;
        });
        return { success: true, data: { id: Number(params.id), result } };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] director:', e?.message);
        return fail(set, 500, 'บันทึกผลคำสั่งผู้อำนวยการไม่สำเร็จ');
    }
};

// จำนวนคำขอที่รอผู้ใช้อนุมัติ (ป้ายบนเมนู) + เคยอยู่ในสายอนุมัติไหม (แสดงแท็บรออนุมัติ)
export const getApprovalCount = async ({ user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const [{ pending, involved, is_head }] = await core_kon`
            SELECT (SELECT count(*)::int FROM hrd_travel_requests r WHERE ${pendingFor(core_kon, uid)}) AS pending,
                   EXISTS (SELECT 1 FROM hrd_travel_requests r WHERE ${involvedIn(core_kon, uid)}) AS involved,
                   (EXISTS (SELECT 1 FROM majors WHERE is_active = 'Y' AND (supervisor_id = ${uid} OR acting_supervisor_id = ${uid}))
                    OR EXISTS (SELECT 1 FROM missions WHERE is_active = 'Y' AND (supervisor_id = ${uid} OR acting_supervisor_id = ${uid}))) AS is_head`;
        // is_approver = เห็นหน้าอนุมัติการเดินทาง: หัวหน้า/รักษาการกลุ่มงานหรือกลุ่มภารกิจ หรือเคยอยู่ในสายของคำขอใด
        return { success: true, data: { pending, involved, is_approver: involved || is_head } };
    } catch (e: any) {
        console.error('[hrdRequest] count:', e?.message);
        return fail(set, 500, 'โหลดจำนวนคำขอที่รออนุมัติไม่สำเร็จ');
    }
};

export const cancelRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const reason = text(body?.reason, 'reason', 'เหตุผลที่ยกเลิก', 300, false);
        // ยืมเงินไปแล้ว (ระบุตอนยกเลิก หรือบันทึกไว้ในร่างการเบิก) → สร้างรายการคืนเงินยืมเต็มจำนวน ส่ง HRD → การเงิน
        const advIn = body?.advance_amount === undefined || body?.advance_amount === null || body?.advance_amount === '' ? null : money(body.advance_amount, 'advance_amount', 'จำนวนเงินยืม');
        const advNo = text(body?.advance_no, 'advance_no', 'เลขที่สัญญายืมเงิน', 50, false);
        let refund: number | null = null;
        await core_kon.begin(async (sql: any) => {
            const [cur] = await sql`SELECT id, requester_id, status, actual_amount, start_at, end_at FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!cur) throw new Bad(404, 'ไม่พบคำขอ');
            if (cur.requester_id !== uid && !(await canManage(uid))) throw new Bad(403, 'ยกเลิกได้เฉพาะผู้ขอ หรือเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
            if (cur.status !== 'submitted') throw new Bad(409, 'คำขอนี้ยกเลิกแล้ว');
            if (cur.actual_amount != null) throw new Bad(409, 'การเงินยืนยันยอดเบิกจ่ายแล้ว ยกเลิกไม่ได้ — ล้างยอดยืนยันก่อน');
            const [cl] = await sql`SELECT id, status, mode, advance_amount::float8 AS advance_amount, advance_no FROM hrd_travel_claims WHERE request_id = ${cur.id} FOR UPDATE`;
            if (cl && cl.status !== 'draft' && cl.status !== 'returned') throw new Bad(409, 'ส่งเบิกค่าใช้จ่ายจริงแล้ว ยกเลิกคำขอไม่ได้');
            const adv = advIn ?? (cl?.mode === 'advance' && Number(cl.advance_amount) > 0 ? Number(cl.advance_amount) : null);
            if (adv != null && adv > 0) {
                const no = advNo ?? cl?.advance_no ?? null;
                const row = { kind: 'refund', mode: 'advance', advance_amount: adv, advance_no: no, status: 'hrd', submitted_at: new Date(), submitted_by: uid,
                    claimed: sql.json({}), claimed_total: 0, approved: null, approved_total: null, over_reasons: sql.json({}), absent_user_ids: [] as number[], person_times: sql.json({}),
                    finance_returned: false, updated_by: uid, updated_at: new Date() };
                const [c] = cl
                    ? await sql`UPDATE hrd_travel_claims SET ${sql(row)} WHERE id = ${cl.id} RETURNING id`
                    : await sql`INSERT INTO hrd_travel_claims ${sql({ ...row, request_id: cur.id, actual_start_at: cur.start_at, actual_end_at: cur.end_at, created_by: uid })} RETURNING id`;
                await sql`DELETE FROM hrd_travel_claim_items WHERE claim_id = ${c.id}`;
                const [{ n }] = await sql`SELECT CONCAT(pname, fname, ' ', lname) AS n FROM users WHERE id = ${uid}`;
                await sql`INSERT INTO hrd_travel_claim_log (claim_id, actor_id, actor_name, action, note, amount)
                          VALUES (${c.id}, ${uid}, ${String(n ?? '').trim() || '-'}, 'submitted', ${`ยกเลิกการเดินทาง — คืนเงินยืมเต็มจำนวน${reason ? ` (${reason})` : ''}`}, ${adv})`;
                refund = adv;
            } else if (cl) await sql`DELETE FROM hrd_travel_claims WHERE id = ${cl.id}`;
            await sql`UPDATE hrd_travel_requests SET status = 'cancelled', cancel_reason = ${reason}, cancelled_by = ${uid}, cancelled_at = NOW(), updated_by = ${uid}, updated_at = NOW() WHERE id = ${cur.id}`;
        });
        return { success: true, data: { cancelled: true, refund }, ...(refund ? { message: `ยกเลิกแล้ว — ส่งรายการคืนเงินยืม ${refund.toLocaleString('en-US', { minimumFractionDigits: 2 })} บาท ให้ HRD และการเงินดำเนินการ` } : {}) };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] cancel:', e?.message);
        return fail(set, 500, 'ยกเลิกคำขอไม่สำเร็จ');
    }
};

// งานที่ต้องดำเนินการของ HRD (หน้าแรกเดินทางไปราชการ) — ADMIN / HRD
// นับ + ตัวอย่างรายการละ 5 ใบ · งบประมาณปีงบปัจจุบันที่เกิน/จะเกินวงเงิน หรือยังไม่มีงบที่เปิดใช้ (บุคลากรยื่นคำขอไม่ได้)
export const getHrdTasks = async ({ user, set }: any) => {
    try {
        if (!(await canManage(Number(user?.id)))) return fail(set, 403, 'เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const fy = fiscalYearOf(Date.now());
        const itemCols = core_kon`r.id, r.requester_name, r.requester_unit, r.subject, r.location, r.start_at, r.end_at, r.sign_mode,
            r.total_amount::float8 AS total_amount, r.current_step, r.approval_chain, r.approval_stage`;
        const items = (t: TaskKey) => core_kon`SELECT ${itemCols} FROM hrd_travel_requests r WHERE ${taskWhere(core_kon, t)} ORDER BY ${taskOrder(core_kon, t)} LIMIT 5`;
        const [[c], review, director, actual, soon, budgets] = await Promise.all([
            core_kon`
                SELECT count(*) FILTER (WHERE ${taskWhere(core_kon, 'review')})::int AS review,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'review')} AND r.start_at < now() + make_interval(days => ${SOON_DAYS}))::int AS review_soon,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'director')})::int AS director,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'director')} AND r.sign_mode = 'paper')::int AS director_paper,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'actual')})::int AS actual,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'actual')} AND r.end_at < now())::int AS actual_returned,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'soon')})::int AS soon,
                       count(*) FILTER (WHERE ${taskWhere(core_kon, 'soon')} AND r.start_at < now())::int AS soon_overdue
                FROM hrd_travel_requests r WHERE r.status = 'submitted' AND r.actual_amount IS NULL`,
            items('review'), items('director'), items('actual'), items('soon'),
            core_kon`
                SELECT b.id, b.name, b.budget_type, b.is_active, b.amount::float8 AS amount,
                       COALESCE(SUM(r.actual_amount), 0)::float8 AS spent,
                       COALESCE(SUM(r.total_amount) FILTER (WHERE r.actual_amount IS NULL), 0)::float8 AS pending
                FROM hrd_travel_budgets b
                LEFT JOIN hrd_travel_requests r ON r.budget_id = b.id AND r.status = 'submitted'
                WHERE b.fiscal_year = ${fy}
                GROUP BY b.id ORDER BY b.name`,
        ]);
        // คำขอที่ยังอยู่ในสาย — บอกว่ารอใคร (ขั้นปัจจุบัน)
        const waiting = ({ approval_chain, current_step, approval_stage, ...rest }: any) => {
            if (approval_stage === 'hrd') return { ...rest, waiting_for: 'เจ้าหน้าที่ HRD ตรวจคำขอ' };
            if (approval_stage === 'returned') return { ...rest, waiting_for: 'ผู้ขอแก้ไขตามที่ HRD ส่งกลับ' };
            if (approval_stage === 'director') return { ...rest, waiting_for: rest.sign_mode === 'paper' ? 'เดินเอกสาร · รอผลคำสั่งผู้อำนวยการ' : 'ผู้อำนวยการ (ลงนามบนกระดาษ)' };
            const step = parseChain(approval_chain).find(x => Number(x.step) === Number(current_step));
            return { ...rest, waiting_for: step ? `${step.level_name} · ${step.approver_name}` : null };
        };
        const strip = ({ approval_chain, current_step, approval_stage, ...rest }: any) => rest;
        const rows = budgets.map((b: any) => ({ ...b, remaining: round2(b.amount - b.spent), projected: round2(b.amount - b.spent - b.pending) }));
        return {
            success: true,
            data: {
                fiscal_year: fy, soon_days: SOON_DAYS,
                review: { count: c.review, soon: c.review_soon, items: review.map(strip) },
                director: { count: c.director, paper: c.director_paper, items: director.map(strip) },
                actual: { count: c.actual, returned: c.actual_returned, items: actual.map(strip) },
                soon: { count: c.soon, overdue: c.soon_overdue, items: soon.map(waiting) },
                budgets: {
                    count: rows.length,
                    no_active: !rows.some((b: any) => b.is_active),
                    // คงเหลือติดลบ = เบิกจริงเกินวงเงินแล้ว · ประมาณการติดลบ = ถ้าคำขอที่รอยืนยันเบิกตามประมาณการจะเกิน
                    alerts: rows.filter((b: any) => b.remaining < 0 || b.projected < 0),
                },
            },
        };
    } catch (e: any) {
        console.error('[hrdRequest] tasks:', e?.message);
        return fail(set, 500, 'โหลดงานที่ต้องดำเนินการไม่สำเร็จ');
    }
};

// ── HRD เปลี่ยนแปลงคำขอหลังยื่น (เก็บประวัติใน hrd_travel_request_changes) ──
const logChange = async (sql: any, requestId: number, uid: number, kind: 'dates' | 'chain' | 'travelers', before: unknown, after: unknown, note: string | null) => {
    const [{ n }] = await sql`SELECT CONCAT(pname, fname, ' ', lname) AS n FROM users WHERE id = ${uid}`;
    await sql`INSERT INTO hrd_travel_request_changes (request_id, kind, before, after, note, changed_by, changed_by_name)
              VALUES (${requestId}, ${kind}, ${sql.json(before)}, ${sql.json(after)}, ${note}, ${uid}, ${String(n ?? '').trim() || '-'})`;
};

// POST /requests/:id/reschedule — เลื่อนวันเดินทางของคำขอที่ ผอ. อนุมัติแล้ว { start_at, end_at, note } (ADMIN/HRD)
// ตามหนังสือขอเลื่อน/แจ้งเปลี่ยนกำหนดการ · ประมาณการเดิมคงไว้ ยอดจริงคิดตอนเบิก (เกินประมาณการต้องมีเหตุผล) · ส่งเบิกแล้วเลื่อนไม่ได้
export const rescheduleRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'เลื่อนวันเดินทางได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const note = text(body?.note, 'note', 'เหตุผล/หนังสืออ้างอิงการเลื่อน', 500, true);
        const s = Date.parse(String(body?.start_at ?? '')), e = Date.parse(String(body?.end_at ?? ''));
        if (!Number.isFinite(s)) return fail(set, 400, 'ระบุวันเวลาออกเดินทางใหม่', 'start_at');
        if (!Number.isFinite(e) || e <= s) return fail(set, 400, 'วันเวลากลับต้องหลังวันเวลาออกเดินทาง', 'end_at');
        if (e - s > MAX_TRIP_DAYS * 86_400_000) return fail(set, 400, `เดินทางได้ไม่เกิน ${MAX_TRIP_DAYS} วันต่อคำขอ`, 'end_at');
        const out = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, status, approval_stage, cost_mode, start_at, end_at FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted' || r.approval_stage !== 'approved') throw new Bad(409, 'เลื่อนได้เฉพาะคำขอที่ผู้อำนวยการอนุมัติแล้ว — ก่อนอนุมัติให้ผู้ขอแก้ไขคำขอ');
            if (r.cost_mode === 'no_claim') throw new Bad(409, 'คำขอไม่เบิกค่าใช้จ่ายเลือกวันเป็นรายวัน — ให้ยกเลิกแล้วยื่นใหม่');
            const [cl] = await sql`SELECT status FROM hrd_travel_claims WHERE request_id = ${r.id}`;
            if (cl && cl.status !== 'draft' && cl.status !== 'returned') throw new Bad(409, 'ส่งเบิกค่าใช้จ่ายแล้ว เลื่อนวันไม่ได้');
            const calc = allowanceDays(s, e);
            await sql`UPDATE hrd_travel_requests SET start_at = ${new Date(s)}, end_at = ${new Date(e)}, overnight = ${calc.overnight}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
            // ร่างการเบิกที่ยังใช้เวลาเดิม → ตามวันใหม่
            await sql`UPDATE hrd_travel_claims SET actual_start_at = ${new Date(s)}, actual_end_at = ${new Date(e)} WHERE request_id = ${r.id} AND status IN ('draft', 'returned')
                      AND actual_start_at = ${r.start_at} AND actual_end_at = ${r.end_at}`;
            await logChange(sql, r.id, uid, 'dates', { start_at: r.start_at, end_at: r.end_at }, { start_at: new Date(s), end_at: new Date(e) }, note);
            return { start_at: new Date(s), end_at: new Date(e) };
        });
        return { success: true, data: { id: Number(params.id), ...out }, message: 'เลื่อนวันเดินทางแล้ว — ผู้เดินทางเห็นวันใหม่ในรายการคำขอ' };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] reschedule:', e?.message);
        return fail(set, 500, 'เลื่อนวันเดินทางไม่สำเร็จ');
    }
};

// POST /requests/:id/chain — คิดสายอนุมัติใหม่ตามผังปัจจุบัน { dry_run?, note? } (ADMIN/HRD) — ใช้เมื่อเปลี่ยนตัวหัวหน้า/รักษาการ
// ขั้นที่หัวหน้ากดไปแล้วคงไว้ (หลักฐาน ณ วันกด) · ขั้นที่ยังไม่ถึงคิดใหม่จากผังปัจจุบัน + ฐานะที่ผู้ขอเลือก + ข้ามหัวหน้าที่ร่วมเดินทาง
// สายใหม่ไม่เหลือขั้นที่ยังไม่ถึง ขณะอยู่ในสาย → รอ ผอ. ลงนาม
export const resyncChain = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'แก้สายอนุมัติได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const dry = body?.dry_run === true;
        const note = text(body?.note, 'note', 'หมายเหตุ', 300, false);
        const out = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, requester_id, status, approval_stage, approval_chain, current_step, approval_capacity FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted' || !['hrd', 'returned', 'chain'].includes(r.approval_stage)) throw new Bad(409, 'แก้สายได้เฉพาะคำขอที่ยังไม่ผ่านสายหัวหน้า (รอ HRD ตรวจ / ส่งกลับ / อยู่ในสาย)');
            const resolved = await chainFor(r.requester_id, r.approval_capacity);
            if (!resolved) throw new Bad(409, 'ผู้ขอไม่ได้เป็นหัวหน้าหน่วยตามฐานะที่เลือกแล้ว — ให้ผู้ขอแก้ไขคำขอแล้วเลือกฐานะใหม่');
            const travelerIds = (await sql`SELECT user_id FROM hrd_travel_request_travelers WHERE request_id = ${r.id}`).map((t: any) => Number(t.user_id));
            const fresh = skipTravelers(resolved.chain, travelerIds);
            const old = parseChain(r.approval_chain);
            const acted = r.approval_stage === 'chain' ? old.filter(s => Number(s.step) < Number(r.current_step)) : [];
            // ขั้นที่ยังไม่ถึง: ระดับสูงกว่าขั้นสุดท้ายที่กดแล้ว (กดกลุ่มงานแล้ว เหลือภารกิจ)
            const lastActed = acted.length ? TRAVEL_LEVELS.indexOf(acted[acted.length - 1].level) : -1;
            const pending = fresh.filter(s => TRAVEL_LEVELS.indexOf(s.level) > lastActed);
            const next = [...acted, ...pending].map((s, i) => ({ ...s, step: i + 1 }));
            const sig = (c: ChainStep[]) => c.map(s => `${s.level}:${s.approver_id}`).join('>');
            const view = (c: ChainStep[]) => c.map(s => ({ step: s.step, level_name: s.level_name, approver_name: s.approver_name, is_acting: !!s.is_acting, unit_name: s.unit_name }));
            const changed = sig(old) !== sig(next);
            if (dry || !changed) return { changed, before: view(old), after: view(next), approval_stage: r.approval_stage };
            const stage = r.approval_stage === 'chain' && !pending.length ? 'director' : r.approval_stage;
            await sql`UPDATE hrd_travel_requests SET approval_chain = ${sql.json(next)}, current_step = ${acted.length + 1}, approval_stage = ${stage}, updated_by = ${uid}, updated_at = NOW() WHERE id = ${r.id}`;
            await logChange(sql, r.id, uid, 'chain', view(old), view(next), note);
            return { changed, before: view(old), after: view(next), approval_stage: stage };
        });
        return { success: true, data: { id: Number(params.id), ...out },
            message: !out.changed ? 'สายอนุมัติตรงกับผังปัจจุบันแล้ว' : dry ? 'ตัวอย่างสายใหม่' : 'คิดสายอนุมัติใหม่แล้ว' };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] chain:', e?.message);
        return fail(set, 500, 'คิดสายอนุมัติใหม่ไม่สำเร็จ');
    }
};

// POST /requests/:id/travelers — HRD แก้ผู้ร่วมเดินทาง (เพิ่ม/ลบ/เปลี่ยนตัว) หลังหัวหน้าเริ่มอนุมัติ { companion_ids, note } (ADMIN/HRD)
// ก่อนหัวหน้ากด ผู้ขอแก้เองได้ที่หน้าแก้ไขคำขอ · ตามหนังสือแจ้งเปลี่ยนตัว/บันทึกที่ผู้อนุมัติรับทราบ (note บังคับ) · เก็บประวัติ
// คนเดิมคงอัตรา ณ วันยื่น · คนใหม่ใช้อัตราปัจจุบัน (เบี้ยเลี้ยง/ระดับที่พัก) · ประมาณการเดิมคงไว้ ยอดจริงคิดตอนเบิก · ส่งเบิกแล้วแก้ไม่ได้
// อยู่ในสาย: เพิ่มหัวหน้าที่ยังไม่ถึงขั้นของตัวเองไม่ได้ (ให้คิดสายอนุมัติใหม่ก่อน)
export const updateTravelers = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await canManage(uid))) return fail(set, 403, 'แก้ผู้ร่วมเดินทางหลังอนุมัติได้เฉพาะผู้ดูแลระบบและเจ้าหน้าที่งานพัฒนาทรัพยากรบุคคล (HRD)');
        const note = text(body?.note, 'note', 'เหตุผล/หนังสืออ้างอิง', 500, true);
        const out = await core_kon.begin(async (sql: any) => {
            const [r] = await sql`SELECT id, requester_id, status, approval_stage, approval_chain, current_step, lodging_mode, lodging_nights, cost_mode FROM hrd_travel_requests WHERE id = ${Number(params.id)} FOR UPDATE`;
            if (!r) throw new Bad(404, 'ไม่พบคำขอ');
            if (r.status !== 'submitted') throw new Bad(409, 'คำขอนี้ยกเลิกหรือไม่ได้รับอนุมัติแล้ว');
            if (!['chain', 'director', 'approved'].includes(r.approval_stage)) throw new Bad(409, 'ยังไม่เข้าสายหัวหน้า — ให้ผู้ขอแก้ไขคำขอเอง');
            if (r.approval_stage === 'chain' && Number(r.current_step) === 1) throw new Bad(409, 'หัวหน้ายังไม่ได้กดอนุมัติ — ให้ผู้ขอแก้ไขคำขอเอง');
            const [cl] = await sql`SELECT status FROM hrd_travel_claims WHERE request_id = ${r.id}`;
            if (cl && cl.status !== 'draft' && cl.status !== 'returned') throw new Bad(409, 'ส่งเบิกค่าใช้จ่ายแล้ว แก้ผู้ร่วมเดินทางไม่ได้ — ใช้ "ไม่ได้เดินทาง" ตอนเบิกแทน');
            const companions = [...new Set<number>((Array.isArray(body?.companion_ids) ? body.companion_ids : []).map(Number))]
                .filter(n => Number.isInteger(n) && n > 0 && n !== r.requester_id);
            if (companions.length + 1 > MAX_TRAVELERS) throw new Bad(400, `ผู้เดินทางได้ไม่เกิน ${MAX_TRAVELERS} คนต่อคำขอ`, 'companion_ids');
            const cur = await sql`SELECT * FROM hrd_travel_request_travelers WHERE request_id = ${r.id} ORDER BY sort_order, id`;
            const curIds = cur.map((t: any) => Number(t.user_id));
            const added = companions.filter(id => !curIds.includes(id));
            const removed = curIds.filter((id: number) => id !== r.requester_id && !companions.includes(id));
            if (!added.length && !removed.length) throw new Bad(400, 'รายชื่อผู้ร่วมเดินทางไม่เปลี่ยน', 'companion_ids');
            // หัวหน้าที่ยังไม่ถึงขั้นของตัวเอง ร่วมเดินทางไม่ได้ (จะอนุมัติการเดินทางของตัวเอง)
            if (r.approval_stage === 'chain') {
                const pending = parseChain(r.approval_chain).filter(s => Number(s.step) >= Number(r.current_step)).map(s => Number(s.approver_id));
                if (added.some(id => pending.includes(id))) throw new Bad(409, 'มีหัวหน้าในสายที่ยังไม่ได้อนุมัติอยู่ในรายชื่อที่เพิ่ม — ใช้ "คิดสายอนุมัติใหม่" หลังแก้ หรือรอผ่านสายก่อน', 'companion_ids');
            }
            const people = added.length ? await peopleWithRate(sql, added) : [];
            const byId = new Map<number, any>(people.map((p: any) => [Number(p.id), p]));
            const notWorking = added.filter(id => !byId.get(id)?.working);
            if (notWorking.length) throw new Bad(400, 'มีผู้ร่วมเดินทางที่ไม่ได้อยู่ในสถานะปฏิบัติงาน', 'companion_ids');
            if (removed.length) await sql`DELETE FROM hrd_travel_request_travelers WHERE request_id = ${r.id} AND user_id IN ${sql(removed)}`;
            const total = companions.length + 1;
            const nextSort = Math.max(0, ...cur.map((t: any) => Number(t.sort_order))) + 1;
            if (added.length) await sql`INSERT INTO hrd_travel_request_travelers ${sql(added.map((id, i) => {
                const p = byId.get(id);
                const room = r.lodging_mode === 'actual' ? (total > 1 ? 'double' : 'single') : null;
                const rate = r.lodging_mode === 'lump' ? Number(p.lump_sum) : r.lodging_mode === 'actual' ? Number(room === 'single' ? p.single_room : p.double_room) : null;
                return {
                    request_id: r.id, user_id: id, name: p.name, position: p.position ?? null, tier_id: p.tier_id, tier_name: p.tier_name, rate: Number(p.rate), is_requester: false,
                    sort_order: nextSort + i, lodging_class_id: p.lodging_class_id, lodging_class_name: p.lodging_class_name, lodging_room: room,
                    lodging_rate: rate, lodging_cap: rate != null ? rate * Number(r.lodging_nights || 0) : 0, flight_class: p.flight_class,
                };
            }))}`;
            const names = async (ids: number[]) => ids.length ? (await sql`SELECT TRIM(CONCAT(pname, fname, ' ', lname)) AS n FROM users WHERE id IN ${sql(ids)}`).map((x: any) => x.n) : [];
            const [addedNames, removedNames] = await Promise.all([names(added), names(removed)]);
            await logChange(sql, r.id, uid, 'travelers', { removed: removedNames }, { added: addedNames }, note);
            return { added: addedNames.length, removed: removedNames.length, travelers: total };
        });
        return { success: true, data: { id: Number(params.id), ...out }, message: `แก้ผู้ร่วมเดินทางแล้ว (เพิ่ม ${out.added} · ลบ ${out.removed}) — รวม ${out.travelers} คน` };
    } catch (e: any) {
        if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
        console.error('[hrdRequest] travelers:', e?.message);
        return fail(set, 500, 'แก้ผู้ร่วมเดินทางไม่สำเร็จ');
    }
};
