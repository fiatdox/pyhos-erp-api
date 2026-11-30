import { core_kon } from '../db/db';
import { parseChain, resolveApprovalChain, type ChainStep } from '../services/leaveChain';

// ── ขอห้องพัก/บ้านพักเจ้าหน้าที่ (งานบริหารงานทั่วไป) — ตาราง src/db/gen_housing.sql ──
// ยื่น → หัวหน้าในสายบังคับบัญชารับรอง (HOUSING_LEVELS) → เจ้าหน้าที่ดูแลบ้านพัก / ADMIN บันทึกผลตามมติคณะกรรมการ
// ผู้ขอแก้ไขได้จนกว่าหัวหน้าขั้นแรกจะกด · ยกเลิกได้ระหว่างพิจารณาและระหว่างรอคิว · ไม่มีหัวหน้าในสาย = ส่งงานบริหารทั่วไปเลย
// ผู้ขอ/ผู้รับรอง/ผู้บันทึกผล = ผู้ใช้จาก token เท่านั้น

const OFFICER_ROLES = ['ADMIN', 'GEN_HOUSING'];
/** ขั้นที่ต้องรับรองในระบบ — ไม่มีทั้งสองขั้น (เช่น ผู้ขอเป็นหัวหน้ากลุ่มงาน) ใช้หัวหน้ากลุ่มภารกิจแทน */
const HOUSING_LEVELS = ['SUBMAJOR', 'MAJOR'];
const REASONS = ['not_phayao_resident', 'far_from_hospital', 'new_government_officer', 'shift_work_nature', 'other'] as const;

class Bad extends Error { constructor(public status: number, message: string, public field?: string) { super(message); } }
const fail = (set: any, status: number, message: string, field?: string) => { set.status = status; return { success: false, message, ...(field ? { field } : {}) }; };
const handle = (set: any, e: any, tag: string, msg: string) => {
    if (e instanceof Bad) return fail(set, e.status, e.message, e.field);
    if (e?.code === '23505') return fail(set, 409, 'มีคำขอที่ยังพิจารณาอยู่แล้ว — ติดตามหรือแก้ไขคำขอเดิมได้ที่แท็บคำขอของฉัน');
    console.error(`[genHousing] ${tag}:`, e?.message);
    return fail(set, 500, msg);
};
const text = (v: unknown, field: string, label: string, max: number, required: boolean) => {
    const t = v == null ? '' : String(v).trim().replace(/[ \t]+/g, ' ');
    if (required && !t) throw new Bad(400, `กรุณาระบุ${label}`, field);
    if (t.length > max) throw new Bad(400, `${label}ไม่เกิน ${max} ตัวอักษร`, field);
    return t || null;
};

const isOfficer = async (uid: number) => (await core_kon`
    SELECT 1 FROM core_kon.user_m_users_roles mu JOIN core_kon.user_roles r ON r.id = mu.role_id
    WHERE mu.user_id = ${uid} AND UPPER(r.role_name) IN ${core_kon(OFFICER_ROLES)} LIMIT 1`).length > 0;

const POSITION = (s: any) => s`(CASE WHEN up.position_name IS NULL THEN NULL ELSE TRIM(CONCAT(TRIM(up.position_name),
    (SELECT CASE WHEN lv.level_name IS NULL OR TRIM(lv.level_name) IN ('', '-') THEN ''
                 WHEN lv.level_name ~ '[0-9]' THEN ' ' || TRIM(lv.level_name) ELSE TRIM(lv.level_name) END
     FROM user_levels lv WHERE lv.user_level_id = u.user_level_id
       AND EXISTS (SELECT 1 FROM user_types ty WHERE ty.user_type_id = u.user_type_id AND TRIM(ty.type_name) = 'ข้าราชการ')))) END)`;
const profileOf = async (s: any, uid: number) => {
    const [me] = await s`
        SELECT u.id, TRIM(CONCAT(u.pname, u.fname, ' ', u.lname)) AS name, ${POSITION(s)} AS position,
               COALESCE(sm.name, mj.name, mi.name) AS unit_name, ty.type_name AS staff_type
        FROM users u
        LEFT JOIN user_positions up ON up.user_position_id = u.user_position_id
        LEFT JOIN submajors sm ON sm.submajor_id = u.submajor_id
        LEFT JOIN majors mj ON mj.major_id = u.major_id
        LEFT JOIN missions mi ON mi.mission_id = u.mission_id
        LEFT JOIN user_types ty ON ty.user_type_id = u.user_type_id
        WHERE u.id = ${uid}`;
    return me ?? null;
};

/** สายรับรองของผู้ขอ — หัวหน้าหน่วยงาน → หัวหน้ากลุ่มงาน (ไม่มีทั้งคู่ใช้หัวหน้ากลุ่มภารกิจ) · ไม่รวมตัวเอง */
const housingChainOf = async (uid: number): Promise<ChainStep[]> => {
    const steps = ((await resolveApprovalChain(uid).catch(() => null))?.steps ?? []).filter(s => !s.external && Number(s.approver_id) !== uid);
    const picked = steps.filter(s => HOUSING_LEVELS.includes(s.level));
    const use = picked.length ? picked : steps.filter(s => s.level === 'MISSION').slice(0, 1);
    return use.map((s, i) => ({ ...s, step: i + 1 }));
};
const chainOut = (chain: ChainStep[]) => chain.map(s => ({ step: s.step, level_name: s.level_name, approver_name: s.approver_name, is_acting: !!s.is_acting, unit_name: s.unit_name }));

/** คำขอที่รอผู้ใช้รับรอง (alias r) */
const pendingFor = (s: any, uid: number) => s`(r.status = 'pending' AND r.stage = 'chain' AND r.approval_chain @> ${s.json([{ approver_id: uid }])}
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.approval_chain) x WHERE (x->>'step')::int = r.current_step AND (x->>'approver_id')::int = ${uid}))`;
const currentStep = (r: any) => r.status === 'pending' && r.stage === 'chain' ? parseChain(r.approval_chain).find(s => Number(s.step) === Number(r.current_step)) ?? null : null;

const COLS = (s: any) => s`r.id, r.requester_id, r.requester_name, r.position, r.unit_name, r.phone, r.reasons, r.other_reason, r.hometown,
    r.distance_km::float8 AS distance_km, r.family_members, r.additional_info, r.status, r.stage, r.approval_chain, r.current_step,
    r.result_note, r.room_note, r.decided_by_name, r.decided_at, r.cancel_reason, r.created_at, r.updated_at`;

const out = (r: any, uid: number, officer: boolean, actions?: any[]) => {
    const step = currentStep(r);
    const chain = parseChain(r.approval_chain);
    const touched = (actions ?? []).some(a => a.action === 'endorsed' || a.action === 'rejected');
    return {
        ...r, approval_chain: chainOut(chain),
        waiting_for: r.status !== 'pending' ? null
            : step ? { level_name: step.level_name, approver_name: step.approver_name, is_acting: !!step.is_acting }
                : { level_name: 'งานบริหารงานทั่วไป', approver_name: 'เจ้าหน้าที่ดูแลบ้านพัก', is_acting: false },
        can_edit: r.requester_id === uid && r.status === 'pending' && (r.stage === 'officer' ? chain.length === 0 : Number(r.current_step) === 1) && !touched,
        can_cancel: r.requester_id === uid && (r.status === 'pending' || r.status === 'waitlist'),
        can_endorse: !!step && Number(step.approver_id) === uid && r.requester_id !== uid,
        can_decide: officer && r.requester_id !== uid && ((r.status === 'pending' && r.stage === 'officer') || r.status === 'waitlist'),
        ...(actions ? { actions } : {}),
    };
};

const readBody = (b: any) => {
    const reasons = Array.isArray(b?.reasons) ? [...new Set(b.reasons.map(String))] : [];
    if (!reasons.length) throw new Bad(400, 'กรุณาเลือกเหตุผลอย่างน้อย ๑ ข้อ', 'reasons');
    if (reasons.some(x => !(REASONS as readonly string[]).includes(x as string))) throw new Bad(400, 'เหตุผลไม่ถูกต้อง', 'reasons');
    const other = text(b?.other_reason, 'other_reason', 'เหตุผลอื่น', 300, reasons.includes('other'));
    const phone = text(b?.phone, 'phone', 'เบอร์โทรศัพท์ที่ติดต่อได้', 30, true)!;
    if (!/^[0-9+\-\s()]{6,30}$/.test(phone)) throw new Bad(400, 'เบอร์โทรศัพท์ไม่ถูกต้อง', 'phone');
    const fam = Number(b?.family_members ?? 0);
    if (!Number.isInteger(fam) || fam < 0 || fam > 10) throw new Bad(400, 'จำนวนสมาชิกครอบครัวต้องเป็น 0–10 คน', 'family_members');
    let km: number | null = null;
    if (b?.distance_km !== null && b?.distance_km !== undefined && b?.distance_km !== '') {
        km = Number(b.distance_km);
        if (!Number.isFinite(km) || km < 0 || km > 2000) throw new Bad(400, 'ระยะทางต้องเป็น 0–2,000 กม.', 'distance_km');
        km = Math.round(km * 10) / 10;
    }
    if (reasons.includes('far_from_hospital') && km == null) throw new Bad(400, 'เลือกเหตุผล "ไกลจากโรงพยาบาล" กรุณาระบุระยะทางจากบ้านถึงโรงพยาบาล', 'distance_km');
    return {
        reasons: reasons as string[], other_reason: reasons.includes('other') ? other : null, phone,
        hometown: text(b?.hometown, 'hometown', 'จังหวัดภูมิลำเนา', 100, reasons.includes('not_phayao_resident')),
        distance_km: km, family_members: fam, additional_info: text(b?.additional_info, 'additional_info', 'รายละเอียดเพิ่มเติม', 1000, false),
    };
};

// GET /meta — ข้อมูลผู้ขอ สายรับรองที่คำขอใหม่จะเดิน คำขอที่ยังเปิดอยู่ และสิทธิ์ (แท็บที่แสดง)
export const getHousingMeta = async ({ user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const [me, chain, officer, [c]] = await Promise.all([
            profileOf(core_kon, uid), housingChainOf(uid), isOfficer(uid),
            core_kon`SELECT (SELECT count(*)::int FROM gen_housing_requests r WHERE ${pendingFor(core_kon, uid)}) AS to_endorse,
                            (SELECT count(*)::int FROM gen_housing_requests r WHERE r.status = 'pending' AND r.stage = 'officer' AND r.requester_id <> ${uid}) AS to_decide,
                            EXISTS (SELECT 1 FROM gen_housing_requests r WHERE r.approval_chain @> ${core_kon.json([{ approver_id: uid }])}) AS involved,
                            (SELECT id FROM gen_housing_requests WHERE requester_id = ${uid} AND status IN ('pending', 'waitlist') LIMIT 1) AS open_id`,
        ]);
        if (!me) return fail(set, 404, 'ไม่พบข้อมูลผู้ใช้');
        const [{ is_head }] = await core_kon`
            SELECT (EXISTS (SELECT 1 FROM submajors WHERE is_active = 'Y' AND (supervisor_id = ${uid} OR acting_supervisor_id = ${uid}))
                 OR EXISTS (SELECT 1 FROM majors WHERE is_active = 'Y' AND (supervisor_id = ${uid} OR acting_supervisor_id = ${uid}))
                 OR EXISTS (SELECT 1 FROM missions WHERE is_active = 'Y' AND (supervisor_id = ${uid} OR acting_supervisor_id = ${uid}))) AS is_head`
            .catch(() => [{ is_head: false }]);
        return {
            success: true,
            data: {
                me, approval_chain: chainOut(chain), is_officer: officer, is_approver: !!(is_head || c.involved || c.to_endorse),
                counts: { to_endorse: c.to_endorse, to_decide: officer ? c.to_decide : 0 }, open_id: c.open_id,
            },
        };
    } catch (e: any) { return handle(set, e, 'meta', 'โหลดข้อมูลไม่สำเร็จ'); }
};

// GET /requests?scope=mine|endorse|officer&status=
export const getHousingRequests = async ({ query, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const scope = String(query?.scope ?? 'mine');
        const officer = await isOfficer(uid);
        let rows: any[];
        if (scope === 'mine') rows = await core_kon`SELECT ${COLS(core_kon)} FROM gen_housing_requests r WHERE r.requester_id = ${uid} ORDER BY r.created_at DESC LIMIT 100`;
        else if (scope === 'endorse') {
            // รอฉันรับรอง ก่อน แล้วตามด้วยที่เคยรับรอง/ไม่รับรอง (ล่าสุด 100)
            rows = await core_kon`
                SELECT ${COLS(core_kon)}, ${pendingFor(core_kon, uid)} AS mine_now FROM gen_housing_requests r
                WHERE ${pendingFor(core_kon, uid)} OR r.id IN (SELECT request_id FROM gen_housing_request_actions WHERE actor_id = ${uid} AND action IN ('endorsed', 'rejected'))
                ORDER BY mine_now DESC, r.created_at DESC LIMIT 100`;
        } else if (scope === 'officer') {
            if (!officer) return fail(set, 403, 'เฉพาะเจ้าหน้าที่ดูแลบ้านพักและผู้ดูแลระบบ');
            const status = String(query?.status ?? '');
            const st = ['pending', 'waitlist', 'approved', 'rejected', 'cancelled'].includes(status) ? status : null;
            rows = await core_kon`
                SELECT ${COLS(core_kon)} FROM gen_housing_requests r
                WHERE ${st ? core_kon`r.status = ${st}` : core_kon`TRUE`}
                ORDER BY CASE WHEN r.status = 'pending' AND r.stage = 'officer' THEN 0 WHEN r.status = 'waitlist' THEN 1 WHEN r.status = 'pending' THEN 2 ELSE 3 END,
                         CASE WHEN r.status IN ('pending', 'waitlist') THEN r.created_at END ASC, r.updated_at DESC
                LIMIT 500`;
        } else return fail(set, 400, 'scope ไม่ถูกต้อง');
        return { success: true, data: rows.map(r => { const { mine_now: _m, ...x } = r; return out(x, uid, officer); }) };
    } catch (e: any) { return handle(set, e, 'list', 'โหลดรายการคำขอไม่สำเร็จ'); }
};

const loadOne = async (s: any, id: number, lock = false) => {
    const [r] = lock ? await s`SELECT ${COLS(s)} FROM gen_housing_requests r WHERE r.id = ${id} FOR UPDATE`
        : await s`SELECT ${COLS(s)} FROM gen_housing_requests r WHERE r.id = ${id}`;
    if (!r) throw new Bad(404, 'ไม่พบคำขอ');
    return r;
};
const actionsOf = (s: any, id: number) => s`SELECT step, level_name, actor_name, is_acting, action, comment, acted_at FROM gen_housing_request_actions WHERE request_id = ${id} ORDER BY acted_at, id`;
const canView = async (r: any, uid: number, officer: boolean) => officer || r.requester_id === uid
    || parseChain(r.approval_chain).some(s => Number(s.approver_id) === uid);

export const getHousingRequest = async ({ params, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const officer = await isOfficer(uid);
        const r = await loadOne(core_kon, Number(params.id));
        if (!(await canView(r, uid, officer))) return fail(set, 403, 'ไม่มีสิทธิ์ดูคำขอนี้');
        return { success: true, data: out(r, uid, officer, await actionsOf(core_kon, r.id)) };
    } catch (e: any) { return handle(set, e, 'get', 'โหลดคำขอไม่สำเร็จ'); }
};

const log = (s: any, row: Record<string, unknown>) => s`INSERT INTO gen_housing_request_actions ${s(row)}`;

export const createHousingRequest = async ({ body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const v = readBody(body);
        const [me, chain] = await Promise.all([profileOf(core_kon, uid), housingChainOf(uid)]);
        if (!me) throw new Bad(404, 'ไม่พบข้อมูลผู้ใช้');
        const id = await core_kon.begin(async (sql: any) => {
            const [open] = await sql`SELECT id FROM gen_housing_requests WHERE requester_id = ${uid} AND status IN ('pending', 'waitlist') FOR UPDATE`;
            if (open) throw new Bad(409, 'มีคำขอที่ยังพิจารณาอยู่แล้ว — ติดตามหรือแก้ไขคำขอเดิมได้ที่แท็บคำขอของฉัน');
            const [row] = await sql`INSERT INTO gen_housing_requests ${sql({
                requester_id: uid, requester_name: me.name, position: me.position ?? null, unit_name: me.unit_name ?? null, ...v,
                stage: chain.length ? 'chain' : 'officer', approval_chain: sql.json(chain), current_step: 1,
            })} RETURNING id`;
            await log(sql, { request_id: row.id, level_name: 'ผู้ขอ', actor_id: uid, actor_name: me.name, action: 'submitted' });
            return row.id;
        });
        const next = chain[0];
        return { success: true, data: { id }, message: next ? `ส่งคำขอแล้ว รอ${next.level_name} (${next.approver_name}) รับรอง` : 'ส่งคำขอแล้ว รองานบริหารงานทั่วไปพิจารณา' };
    } catch (e: any) { return handle(set, e, 'create', 'ส่งคำขอไม่สำเร็จ'); }
};

export const updateHousingRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const v = readBody(body);
        await core_kon.begin(async (sql: any) => {
            const r = await loadOne(sql, Number(params.id), true);
            const acts = await actionsOf(sql, r.id);
            if (!out(r, uid, false, acts).can_edit) throw new Bad(409, r.requester_id !== uid ? 'แก้ไขได้เฉพาะคำขอของตัวเอง' : 'หัวหน้ารับรองแล้วหรือคำขอพิจารณาเสร็จแล้ว แก้ไขไม่ได้ — ยกเลิกแล้วยื่นใหม่');
            await sql`UPDATE gen_housing_requests SET ${sql(v)}, updated_at = NOW() WHERE id = ${r.id}`;
            await log(sql, { request_id: r.id, level_name: 'ผู้ขอ', actor_id: uid, actor_name: r.requester_name, action: 'edited' });
        });
        return { success: true, message: 'บันทึกการแก้ไขแล้ว' };
    } catch (e: any) { return handle(set, e, 'update', 'บันทึกการแก้ไขไม่สำเร็จ'); }
};

export const cancelHousingRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const reason = text(body?.reason, 'reason', 'เหตุผลที่ยกเลิก', 300, false);
        await core_kon.begin(async (sql: any) => {
            const r = await loadOne(sql, Number(params.id), true);
            if (r.requester_id !== uid) throw new Bad(403, 'ยกเลิกได้เฉพาะคำขอของตัวเอง');
            if (r.status !== 'pending' && r.status !== 'waitlist') throw new Bad(409, 'คำขอนี้พิจารณาเสร็จแล้ว ยกเลิกไม่ได้');
            await sql`UPDATE gen_housing_requests SET status = 'cancelled', stage = NULL, cancel_reason = ${reason}, updated_at = NOW() WHERE id = ${r.id}`;
            await log(sql, { request_id: r.id, level_name: 'ผู้ขอ', actor_id: uid, actor_name: r.requester_name, action: 'cancelled', comment: reason });
        });
        return { success: true, message: 'ยกเลิกคำขอแล้ว' };
    } catch (e: any) { return handle(set, e, 'cancel', 'ยกเลิกคำขอไม่สำเร็จ'); }
};

// POST /requests/:id/endorse  body { result: endorsed|rejected, comment? } — หัวหน้าของขั้นปัจจุบัน · ไม่รับรองต้องมีเหตุผล = จบคำขอ
export const endorseHousingRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        const result = String(body?.result ?? '');
        if (result !== 'endorsed' && result !== 'rejected') throw new Bad(400, 'ผลไม่ถูกต้อง', 'result');
        const comment = text(body?.comment, 'comment', result === 'rejected' ? 'เหตุผลที่ไม่รับรอง' : 'ความเห็น', 500, result === 'rejected');
        const msg = await core_kon.begin(async (sql: any) => {
            const r = await loadOne(sql, Number(params.id), true);
            if (r.status !== 'pending' || r.stage !== 'chain') throw new Bad(409, 'คำขอนี้ไม่ได้รอหัวหน้ารับรองแล้ว');
            const chain = parseChain(r.approval_chain);
            const step = chain.find(s => Number(s.step) === Number(r.current_step));
            if (!step) throw new Bad(500, 'สายรับรองของคำขอนี้ไม่สมบูรณ์ กรุณาติดต่อผู้ดูแลระบบ');
            if (Number(step.approver_id) !== uid) throw new Bad(403, `ขั้นนี้รอ${step.level_name} (${step.approver_name}) รับรอง`);
            if (r.requester_id === uid) throw new Bad(403, 'รับรองคำขอของตัวเองไม่ได้');
            await log(sql, { request_id: r.id, step: step.step, level_name: step.level_name, actor_id: uid, actor_name: step.approver_name, is_acting: !!step.is_acting, action: result, comment });
            if (result === 'rejected') {
                await sql`UPDATE gen_housing_requests SET status = 'rejected', stage = NULL, result_note = ${comment}, updated_at = NOW() WHERE id = ${r.id}`;
                return 'บันทึกการไม่รับรองแล้ว';
            }
            const next = chain.find(s => Number(s.step) === Number(r.current_step) + 1);
            await sql`UPDATE gen_housing_requests SET current_step = current_step + 1, stage = ${next ? 'chain' : 'officer'}, updated_at = NOW() WHERE id = ${r.id}`;
            return next ? `รับรองแล้ว ส่งต่อให้${next.level_name} (${next.approver_name})` : 'รับรองแล้ว ส่งงานบริหารงานทั่วไปพิจารณา';
        });
        return { success: true, message: msg };
    } catch (e: any) { return handle(set, e, 'endorse', 'บันทึกการรับรองไม่สำเร็จ'); }
};

// POST /requests/:id/decide  body { result: approved|waitlist|rejected, note?, room_note? } — เจ้าหน้าที่ดูแลบ้านพัก / ADMIN
// ไม่อนุมัติต้องมีเหตุผล · รอคิวแล้วบันทึกผลใหม่ได้ (อนุมัติเมื่อมีห้องว่าง)
export const decideHousingRequest = async ({ params, body, user, set }: any) => {
    try {
        const uid = Number(user?.id);
        if (!(await isOfficer(uid))) return fail(set, 403, 'เฉพาะเจ้าหน้าที่ดูแลบ้านพักและผู้ดูแลระบบ');
        const result = String(body?.result ?? '');
        if (!['approved', 'waitlist', 'rejected'].includes(result)) throw new Bad(400, 'ผลไม่ถูกต้อง', 'result');
        const note = text(body?.note, 'note', result === 'rejected' ? 'เหตุผลที่ไม่อนุมัติ' : 'หมายเหตุ', 500, result === 'rejected');
        const room = result === 'approved' ? text(body?.room_note, 'room_note', 'ห้อง/อาคารที่จัดให้', 200, false) : null;
        const me = await profileOf(core_kon, uid);
        await core_kon.begin(async (sql: any) => {
            const r = await loadOne(sql, Number(params.id), true);
            if (r.requester_id === uid) throw new Bad(403, 'บันทึกผลคำขอของตัวเองไม่ได้');
            const open = (r.status === 'pending' && r.stage === 'officer') || r.status === 'waitlist';
            if (!open) throw new Bad(409, r.status === 'pending' ? 'คำขอนี้ยังรอหัวหน้ารับรอง' : 'คำขอนี้พิจารณาเสร็จแล้ว');
            if (r.status === 'waitlist' && result === 'waitlist') throw new Bad(409, 'คำขอนี้อยู่ในคิวแล้ว');
            await sql`UPDATE gen_housing_requests SET status = ${result}, stage = NULL, result_note = ${note}, room_note = ${room},
                      decided_by = ${uid}, decided_by_name = ${me?.name ?? null}, decided_at = NOW(), updated_at = NOW() WHERE id = ${r.id}`;
            await log(sql, { request_id: r.id, level_name: 'งานบริหารงานทั่วไป', actor_id: uid, actor_name: me?.name ?? '-', action: result, comment: [note, room ? `ห้อง: ${room}` : null].filter(Boolean).join(' · ') || null });
        });
        return { success: true, message: result === 'approved' ? 'บันทึกผลอนุมัติแล้ว' : result === 'waitlist' ? 'บันทึกเข้าคิวรอห้องว่างแล้ว' : 'บันทึกผลไม่อนุมัติแล้ว' };
    } catch (e: any) { return handle(set, e, 'decide', 'บันทึกผลการพิจารณาไม่สำเร็จ'); }
};
