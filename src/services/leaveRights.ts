import { core_kon } from '../db/db';
import { currentFiscalYear } from './leaveRollover';
import { bangkokDate } from './leaveRules';

// ── สิทธิ์ปีนี้ตามเกณฑ์ที่ตั้งไว้ในหน้ากำหนดสิทธิ์การลา ─────────────────────────────────
//
// hr_leave_balances.entitled ถูกคัดลอกจากเกณฑ์ตอนบันทึกใบลาใบแรกของปี เมื่อ HR แก้เกณฑ์ภายหลังค่านั้นจะเก่า
// จึงอ่านเกณฑ์ปัจจุบันมาใช้แทนตอนคำนวณ โดยไม่เขียนทับข้อมูลการลาหรือยอดของใคร
//
// ใช้เกณฑ์ปัจจุบันเฉพาะแถวที่
//   - เป็นปีงบปัจจุบันขึ้นไป (ปีที่ผ่านแล้วคงสิทธิ์ตามที่ใช้จริงในปีนั้น)
//   - ระบบสร้างเอง (auto_created) และ HR ไม่เคยตั้ง/แก้สิทธิ์เองใน hr_leave_balance_logs
//   - ไม่ใช่ลาพักผ่อน (มียอดยกข้ามปีผูกอยู่ ใช้ยอดในตารางตามเดิม)
//   - ประเภทเจ้าหน้าที่มีเกณฑ์ของการลานั้น (ไม่มีเกณฑ์ = ใช้ยอดในตารางตามเดิม)

/** balance id → สิทธิ์ปีนี้ตามเกณฑ์ (null = เกณฑ์ตั้งเป็นไม่จำกัด) · แถวที่ไม่อยู่ใน Map ให้ใช้ค่าในตาราง */
export type RuleRights = Map<number, number | null>;

export const ruleRights = async (
    filter: { id?: number; userId?: number; typeId?: number; fy?: number }, asOf = bangkokDate(0), sql: any = core_kon,
): Promise<RuleRights> => {
    const { id, userId, typeId, fy } = filter;
    const rows = await sql`
        SELECT b.id, r.max_days_per_year
        FROM hr_leave_balances b
        JOIN hr_leave_types t ON t.id = b.leave_type_id AND t.code <> 'ANNUAL'
        JOIN users u ON u.id = b.user_id
        JOIN v_leave_service_start ss ON ss.user_id = b.user_id
        CROSS JOIN LATERAL (
            SELECT e.max_days_per_year FROM hr_leave_entitlements e
            WHERE e.user_type_id = u.user_type_id AND e.leave_type_id = b.leave_type_id
              AND (ss.service_start IS NULL
                   OR e.min_service_months <= EXTRACT(YEAR FROM age(${asOf}::date, ss.service_start)) * 12
                                            + EXTRACT(MONTH FROM age(${asOf}::date, ss.service_start)))
            ORDER BY CASE WHEN ss.service_start IS NULL THEN e.min_service_months END ASC, e.min_service_months DESC
            LIMIT 1) r
        WHERE b.auto_created AND b.fiscal_year >= ${currentFiscalYear()}
          ${id != null ? sql`AND b.id = ${id}` : sql``}
          ${userId != null ? sql`AND b.user_id = ${userId}` : sql``}
          ${typeId != null ? sql`AND b.leave_type_id = ${typeId}` : sql``}
          ${fy != null ? sql`AND b.fiscal_year = ${fy}` : sql``}
          AND NOT EXISTS (
              SELECT 1 FROM hr_leave_balance_logs l
              WHERE l.balance_id = b.id
                AND (l.before IS NULL OR (l.before->>'entitled')::numeric IS DISTINCT FROM (l.after->>'entitled')::numeric))`;
    return new Map(rows.map((r: any) => [Number(r.id), r.max_days_per_year != null ? Number(r.max_days_per_year) : null]));
};

/** แถวยอดที่แทนสิทธิ์ปีนี้ (และคงเหลือ) ด้วยค่าตามเกณฑ์ปัจจุบัน — ไม่จำกัดวันหรือไม่เข้าเงื่อนไข คืนแถวเดิม */
export const withRuleRight = <T extends Record<string, any>>(row: T, rights: RuleRights, id: unknown = row.id): T => {
    const right = rights.get(Number(id));
    if (right == null) return row;
    return { ...row, entitled: right, remaining: Number(row.carried_in ?? 0) + right - Number(row.used ?? 0) };
};
