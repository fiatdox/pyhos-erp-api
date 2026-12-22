import { approvalBox, joinDetail } from './mophApprovalBox';
export const MOPH_ALERTING_URL = `${process.env.MOPH_ALERT_BASE_URL}/alert/v3.1/messages`;

const MOPH_HEADERS = {
    'Content-Type': 'application/json',
    'client-key': process.env.MOPH_ALERT_CLIENT_ID!,
    'secret-key': process.env.MOPH_ALERT_SECRET_ID!,
};


export function formatThaiDate(date: Date): { thaiDate: string; thaiTime: string } {
    const months = ['', 'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
        'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
    const thaiDate = `${date.getDate()} ${months[date.getMonth() + 1]} ${date.getFullYear() + 543}`;
    const thaiTime = date.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
    return { thaiDate, thaiTime };
}

function maskPassword(password: string): string {
    if (password.length <= 4) return '****';
    const head = password.slice(0, 2);
    const tail = password.slice(-2);
    const dots = '*'.repeat(Math.min(password.length - 4, 6));
    return `${head}${dots}${tail}`;
}

// ── ส่วนท้ายข้อความแจ้งผู้แจ้งซ่อม (ใช้ร่วมทุกแบบ) ────────────────────────────────
// ขั้นตอนถัดไป / สิ่งที่ผู้แจ้งทำได้ + ช่องทางติดตามสถานะและติดต่อไอที
// และใส่ชื่อครุภัณฑ์ในข้อความบนหน้าจอล็อก ให้รู้ว่าเป็นงานซ่อมเครื่องไหนโดยไม่ต้องเปิดอ่าน
/** ช่องทางติดต่องานไอที แสดงท้ายข้อความ — ตั้งใน .env (IT_CONTACT_TEXT) เช่น "กลุ่มงานเทคโนโลยีสารสนเทศ โทร 1234" */
const IT_CONTACT = process.env.IT_CONTACT_TEXT?.trim() || 'กลุ่มงานเทคโนโลยีสารสนเทศ โรงพยาบาลพะเยา';

const escHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function withRepairGuide(tpl: any, opt: { requestId: number; equipmentName?: string; next: (string | false | null | undefined)[] }): any {
    const next = opt.next.filter(Boolean) as string[];
    const track = `ติดตามสถานะได้ที่เมนูแจ้งซ่อม ใน PYHOS-EXP (เลขคำร้อง #${opt.requestId})`;
    const contact = `สอบถามเพิ่มเติม ติดต่อ ${IT_CONTACT}`;
    const body = tpl?.messages?.[0]?.contents?.body;
    if (body?.contents) {
        if (next.length) body.contents.push({
            type: 'box', layout: 'vertical', margin: 'lg', backgroundColor: '#111827', paddingAll: '12px', cornerRadius: 'md', spacing: 'sm',
            contents: [
                { type: 'text', text: 'ขั้นตอนถัดไป', size: 'sm', weight: 'bold', color: '#f8fafc' },
                ...next.map((t, i) => ({
                    type: 'box', layout: 'baseline', spacing: 'sm',
                    contents: [
                        { type: 'text', text: next.length > 1 ? `${i + 1}.` : '•', size: 'sm', color: '#cbd5e1', flex: 0 },
                        { type: 'text', text: t, size: 'sm', color: '#cbd5e1', wrap: true, flex: 1 },
                    ],
                })),
            ],
        });
        body.contents.push(
            { type: 'text', text: track, size: 'xs', color: '#94a3b8', margin: 'lg', wrap: true },
            { type: 'text', text: contact, size: 'xs', color: '#94a3b8', margin: 'xs', wrap: true },
        );
    }
    if (typeof tpl.message_html === 'string') {
        tpl.message_html = tpl.message_html.replace(/<\/div>$/, '')
            + (next.length ? `<p><b>ขั้นตอนถัดไป</b></p><ol>${next.map(t => `<li>${escHtml(t)}</li>`).join('')}</ol>` : '')
            + `<p>${escHtml(track)}<br/>${escHtml(contact)}</p></div>`;
    }
    const eq = opt.equipmentName?.trim();
    if (eq && typeof tpl.message_text === 'string') tpl.message_text = tpl.message_text.replace(`#${opt.requestId}`, `#${opt.requestId} (${eq})`);
    const alt = tpl?.messages?.[0];
    if (eq && typeof alt?.altText === 'string') alt.altText = alt.altText.replace(`#${opt.requestId}`, `#${opt.requestId} (${eq})`).slice(0, 400);
    return tpl;
}

// Change Password Template
function buildChangePasswordTemplate(newPassword: string): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());

    return {
        message_title: 'แจ้งเตือน: มีการเปลี่ยนรหัสผ่าน',
        message_html: `<div><p><strong>แจ้งเตือน: มีการเปลี่ยนรหัสผ่าน</strong></p><ul><li><b>วันที่:</b> ${thaiDate}</li><li><b>เวลา:</b> ${thaiTime} น.</li></ul><p style="color:#cc0000;">หากคุณไม่ได้ดำเนินการด้วยตนเอง กรุณาติดต่อทีม IT ทันที</p></div>`,
        message_text: `แจ้งเตือน: รหัสผ่านถูกเปลี่ยนเมื่อ ${thaiDate} เวลา ${thaiTime} น.`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: 'แจ้งเตือน: มีการเปลี่ยนรหัสผ่าน',
                contents: {
                    type: 'bubble',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '🔐 PYHOS-EXP', weight: 'bold', size: 'lg', color: '#10b981' },
                            { type: 'text', text: 'Ministry Hospital Portal', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: 'แจ้งเตือนเปลี่ยนรหัสผ่าน', weight: 'bold', size: 'xl', color: '#f8fafc' },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: [
                                    {
                                        type: 'box', layout: 'baseline',
                                        contents: [
                                            { type: 'text', text: 'วันที่', size: 'sm', color: '#6b7280', flex: 2 },
                                            { type: 'text', text: thaiDate, size: 'md', color: '#10b981', weight: 'bold', flex: 5 },
                                        ],
                                    },
                                    {
                                        type: 'box', layout: 'baseline',
                                        contents: [
                                            { type: 'text', text: 'เวลา', size: 'sm', color: '#6b7280', flex: 2 },
                                            { type: 'text', text: `${thaiTime} น.`, size: 'md', color: '#10b981', weight: 'bold', flex: 5 },
                                        ],
                                    },
                                    {
                                        type: 'box', layout: 'vertical', margin: 'md',
                                        backgroundColor: '#1e293b', paddingAll: '12px', cornerRadius: 'md',
                                        contents: [
                                            { type: 'text', text: 'รหัสผ่านใหม่', size: 'xs', color: '#6b7280' },
                                            { type: 'text', text: maskPassword(newPassword), size: 'lg', weight: 'bold', color: '#10b981', wrap: true },
                                        ],
                                    },
                                ],
                            },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1e0a0a', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'หากคุณไม่ได้ดำเนินการด้วยตนเอง กรุณาติดต่อทีม IT ทันที', size: 'sm', color: '#f87171', wrap: true, weight: 'bold' },
                                ],
                            },
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendChangePasswordAlert(idCard: string, newPassword: string): Promise<void> {
    const payload = { cid: [idCard], ...buildChangePasswordTemplate(newPassword) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Change Password Template:', res.status, await res.text());
}

// IT Repair Rejected Template (แจ้งกลับผู้ส่งซ่อม)
export interface RepairRejectedData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    problemCategoryName?: string;
    priorityName?: string;
    technicianName?: string;
    rejectReason: string;
    requestedAt?: string;
}

function buildRepairRejectedTemplate(data: RepairRejectedData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription,
        equipmentTypeName, problemCategoryName, priorityName,
        technicianName, rejectReason, requestedAt,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'ปฏิเสธเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        ...(priorityName ? [{ label: 'ความเร่งด่วน', value: priorityName }] : []),
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemCategoryName ? [{ label: 'หมวดปัญหา', value: problemCategoryName }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ผู้ปฏิเสธ', value: technicianName }] : []),
    ];

    const toRow = (row: { label: string; value: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: '#f8fafc', flex: 5, wrap: true },
        ],
    });

    return {
        message_title: 'แจ้งผลคำร้องซ่อม: ถูกปฏิเสธ',
        message_html: `<div><p><strong>แจ้งผลคำร้องซ่อม #${requestId}: ถูกปฏิเสธ</strong></p><ul><li><b>วันที่:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${technicianName ? `<li><b>ผู้ปฏิเสธ:</b> ${technicianName}</li>` : ''}</ul><p><b>เหตุผล:</b> ${rejectReason}</p></div>`,
        message_text: `คำร้องซ่อม #${requestId} ถูกปฏิเสธ เหตุผล: ${rejectReason}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} ถูกปฏิเสธ`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '⚙️ PYHOS-EXP', weight: 'bold', size: 'lg', color: '#f87171' },
                            { type: 'text', text: 'IT Repair Rejected', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} ถูกปฏิเสธ`, weight: 'bold', size: 'xl', color: '#f87171', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1e0a0a', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'เหตุผลการปฏิเสธ', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: rejectReason, size: 'sm', weight: 'bold', color: '#f87171', wrap: true },
                                ],
                            },
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairRejectedAlert(idCard: string, data: RepairRejectedData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairRejectedTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: [
            'หากอุปกรณ์ยังมีปัญหา ส่งคำร้องใหม่พร้อมรายละเอียดหรือรูปภาพเพิ่มเติม',
            `สอบถามเหตุผลเพิ่มเติมได้ที่ไอที โดยอ้างอิงเลขคำร้อง #${data.requestId}`,
        ],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair Rejected Template:', res.status, await res.text());
}

// IT Repair Received Template (แจ้งกลับผู้ส่งซ่อมเมื่อช่างรับงาน)
export interface RepairReceivedData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    problemCategoryName?: string;
    priorityName?: string;
    technicianName?: string;
    technicianPriorityName?: string;
    estimatedDays?: number;
    estimatedCompletionDate?: string;
    requestedAt?: string;
}

function buildRepairReceivedTemplate(data: RepairReceivedData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription,
        equipmentTypeName, problemCategoryName, priorityName,
        technicianName, technicianPriorityName,
        estimatedDays, estimatedCompletionDate, requestedAt,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;

    // สีตามระดับความเร่งด่วน: ปกติ → เขียว, ปานกลาง → เหลือง, เร่งด่วน → ส้ม, วิกฤต → แดง
    const priorityColor = (name: string): string => {
        if (name.includes('วิกฤต')) return '#ef4444';
        if (name.includes('เร่งด่วน')) return '#f97316';
        if (name.includes('ปานกลาง')) return '#eab308';
        if (name.includes('ปกติ')) return '#22c55e';
        return '#38bdf8';
    };

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? '#38bdf8', flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'รับงานเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        ...(priorityName ? [{ label: 'ความเร่งด่วน', value: priorityName, color: priorityColor(priorityName) }] : []),
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemCategoryName ? [{ label: 'หมวดปัญหา', value: problemCategoryName }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
    ];

    const techRows = [
        ...(technicianName ? [{ label: 'ช่างผู้รับงาน', value: technicianName }] : []),
        ...(technicianPriorityName ? [{ label: 'ช่างประเมินระดับ', value: technicianPriorityName, color: priorityColor(technicianPriorityName) }] : []),
        ...(estimatedDays != null ? [{ label: 'ประเมินเสร็จใน', value: `${estimatedDays} วัน` }] : []),
        ...(estimatedCompletionDate ? [{ label: 'คาดเสร็จวันที่', value: formatThaiDate(new Date(estimatedCompletionDate)).thaiDate }] : []),
    ];

    return {
        message_title: 'แจ้งผลคำร้องซ่อม: ช่างรับงานแล้ว',
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: ช่างรับงานแล้ว กำลังดำเนินการ</strong></p><ul><li><b>รับงานเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${technicianName ? `<li><b>ช่างผู้รับงาน:</b> ${technicianName}</li>` : ''}</ul></div>`,
        message_text: `คำร้องซ่อม #${requestId} ช่างรับงานแล้ว กำลังดำเนินการ`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} ช่างรับงานแล้ว`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '⚙️ PYHOS-EXP', weight: 'bold', size: 'lg', color: '#38bdf8' },
                            { type: 'text', text: 'IT Repair In Progress', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} ช่างรับงานแล้ว`, weight: 'bold', size: 'xl', color: '#38bdf8', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box',
                                layout: 'vertical',
                                margin: 'lg',
                                spacing: 'sm',
                                contents: [
                                    ...rows.map(toRow),
                                    ...(techRows.length > 0
                                        ? [{ type: 'separator', margin: 'md', color: '#1e293b' }, ...techRows.map(toRow)]
                                        : []),
                                ],
                            },
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairReceivedAlert(idCard: string, data: RepairReceivedData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairReceivedTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: [
            'ช่างกำลังดำเนินการ ระบบจะแจ้งท่านเมื่อมีความคืบหน้าหรือซ่อมเสร็จ',
            data.estimatedCompletionDate && `คาดว่าจะเสร็จภายในวันที่ ${formatThaiDate(new Date(data.estimatedCompletionDate)).thaiDate}`,
            'หากในเครื่องมีข้อมูลสำคัญที่ต้องสำรอง หรือต้องใช้รหัสผ่านเข้าเครื่อง กรุณาแจ้งช่าง',
        ],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair Received Template:', res.status, await res.text());
}

// IT Repair Extension Template (แจ้งกลับผู้ส่งซ่อมเมื่อช่างขอเวลาเพิ่ม)
export interface RepairExtensionData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    problemCategoryName?: string;
    technicianName?: string;
    requestedAt?: string;
    previousCompletionDate?: string;
    newCompletionDate: string;
    extensionDays?: number;
    extensionReason: string;
}

function buildRepairExtensionTemplate(data: RepairExtensionData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription,
        equipmentTypeName, problemCategoryName,
        technicianName, requestedAt, previousCompletionDate, newCompletionDate,
        extensionDays, extensionReason,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;
    const newThai = formatThaiDate(new Date(newCompletionDate)).thaiDate;
    const prevThai = previousCompletionDate ? formatThaiDate(new Date(previousCompletionDate)).thaiDate : null;

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? '#f59e0b', flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'ขอเลื่อนเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemCategoryName ? [{ label: 'หมวดปัญหา', value: problemCategoryName }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ช่างผู้ขอเลื่อน', value: technicianName }] : []),
    ];

    const scheduleRows = [
        ...(prevThai ? [{ label: 'กำหนดเดิม', value: prevThai, color: '#94a3b8' }] : []),
        { label: 'กำหนดใหม่', value: newThai },
        ...(extensionDays != null ? [{ label: 'ขอเพิ่ม', value: `${extensionDays} วัน` }] : []),
    ];

    return {
        message_title: 'แจ้งผลคำร้องซ่อม: ช่างขอเวลาเพิ่ม',
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: ช่างขอเวลาเพิ่มในการดำเนินการ</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>ขอเลื่อนเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li><li><b>กำหนดเสร็จใหม่:</b> ${newThai}</li>${technicianName ? `<li><b>ช่างผู้ขอเลื่อน:</b> ${technicianName}</li>` : ''}</ul><p><b>เหตุผล:</b> ${extensionReason}</p></div>`,
        message_text: `คำร้องซ่อม #${requestId} ช่างขอเวลาเพิ่ม กำหนดเสร็จใหม่ ${newThai} เหตุผล: ${extensionReason}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} ช่างขอเวลาเพิ่ม`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '⏳ PYHOS-EXP', weight: 'bold', size: 'lg', color: '#f59e0b' },
                            { type: 'text', text: 'IT Repair Time Extension', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} ช่างขอเวลาเพิ่ม`, weight: 'bold', size: 'xl', color: '#f59e0b', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: [
                                    ...rows.map(toRow),
                                    { type: 'separator', margin: 'md', color: '#1e293b' },
                                    ...scheduleRows.map(toRow),
                                ],
                            },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1c1407', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'เหตุผลที่ขอเวลาเพิ่ม', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: extensionReason, size: 'sm', weight: 'bold', color: '#f59e0b', wrap: true },
                                ],
                            },
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairExtensionAlert(idCard: string, data: RepairExtensionData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairExtensionTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: [
            `กำหนดเสร็จใหม่วันที่ ${formatThaiDate(new Date(data.newCompletionDate)).thaiDate} ระบบจะแจ้งท่านอีกครั้งเมื่อซ่อมเสร็จ`,
            'หากงานเร่งด่วนและต้องการเครื่องสำรองระหว่างรอ กรุณาติดต่อไอที',
        ],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair Extension Template:', res.status, await res.text());
}

// IT Repair Header Approve Template (แจ้งกลับผู้ส่งซ่อมเมื่อหัวหน้าอนุมัติ/ไม่อนุมัติ)
export interface HeaderApproveAlertData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    problemCategoryName?: string;
    technicianName?: string;
    approverName?: string;
    requestedAt?: string;
    headerApprove: number; // 1 = อนุมัติ, 2 = ไม่อนุมัติ
    headerComment?: string;
}

function buildHeaderApproveTemplate(data: HeaderApproveAlertData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription,
        equipmentTypeName, problemCategoryName,
        technicianName, approverName, requestedAt,
        headerApprove, headerComment,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const approved = headerApprove === 1;
    const accent = approved ? '#22c55e' : '#f87171';
    const resultText = approved ? 'หัวหน้าอนุมัติแล้ว' : 'หัวหน้าไม่อนุมัติ';
    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? accent, flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'พิจารณาเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        { label: 'ผลพิจารณา', value: resultText },
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemCategoryName ? [{ label: 'หมวดปัญหา', value: problemCategoryName }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ช่างผู้รับงาน', value: technicianName }] : []),
        ...(approverName ? [{ label: 'ผู้พิจารณา', value: approverName }] : []),
    ];

    return {
        message_title: `แจ้งผลคำร้องซ่อม: ${resultText}`,
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: ${resultText}</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>พิจารณาเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${approverName ? `<li><b>ผู้พิจารณา:</b> ${approverName}</li>` : ''}</ul>${headerComment ? `<p><b>ความเห็นหัวหน้า:</b> ${headerComment}</p>` : ''}</div>`,
        message_text: `คำร้องซ่อม #${requestId} ${resultText}${headerComment ? ` ความเห็น: ${headerComment}` : ''}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} ${resultText}`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: `${approved ? '✅' : '🚫'} PYHOS-EXP`, weight: 'bold', size: 'lg', color: accent },
                            { type: 'text', text: 'IT Repair Approval', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} ${resultText}`, weight: 'bold', size: 'xl', color: accent, wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            ...(headerComment ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: approved ? '#06140b' : '#1e0a0a', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'ความเห็นหัวหน้า', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: headerComment, size: 'sm', weight: 'bold', color: accent, wrap: true },
                                ],
                            }] : []),
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendHeaderApproveAlert(idCard: string, data: HeaderApproveAlertData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildHeaderApproveTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: data.headerApprove === 1
            ? ['คำร้องเข้าสู่ขั้นตอนถัดไปแล้ว ระบบจะแจ้งท่านเมื่อมีผลการพิจารณาหรือความคืบหน้า']
            : [`สอบถามเหตุผลหรือแนวทางอื่นได้ที่ไอที โดยอ้างอิงเลขคำร้อง #${data.requestId}`],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Header Approve Template:', res.status, await res.text());
}

// IT Repair Mission Approve Template (แจ้งกลับผู้ส่งซ่อมเมื่อหัวหน้ากลุ่มภารกิจอนุมัติ/ไม่อนุมัติ)
export interface MissionApproveAlertData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    problemCategoryName?: string;
    technicianName?: string;
    approverName?: string;
    assessmentName?: string;
    nextStatusName?: string;
    nextStatusId?: number;
    requestedAt?: string;
    missionApprove: number; // 1 = อนุมัติ, 2 = ไม่อนุมัติ
    missionComment?: string;
}

function buildMissionApproveTemplate(data: MissionApproveAlertData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription,
        equipmentTypeName, problemCategoryName,
        technicianName, approverName, assessmentName, nextStatusName, nextStatusId, requestedAt,
        missionApprove, missionComment,
    } = data;

    // อนุมัติให้จัดซื้อ (3 = ออกใบ PR/ซื้ออะไหล่, 11 = อนุมัติซื้อทดแทน) → แจ้งสิ่งที่ผู้แจ้งต้องดำเนินการต่อ
    const showPurchaseAction = missionApprove === 1 && (nextStatusId === 3 || nextStatusId === 11);
    const purchaseActionLines = [
        '1. บันทึกข้อความเสนอผู้อำนวยการ',
        '2. ทะเบียนครุภัณฑ์จากพัสดุ',
        'เพื่อนำมาให้ศูนย์คอมเสนอพร้อมกับ ใบ PR และ ใบเสนอราคา',
    ];

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const approved = missionApprove === 1;
    const accent = approved ? '#22c55e' : '#f87171';
    const resultText = approved ? 'หัวหน้ากลุ่มภารกิจอนุมัติ' : 'หัวหน้ากลุ่มภารกิจไม่อนุมัติ';
    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? accent, flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'พิจารณาเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        { label: 'ผลพิจารณา', value: resultText },
        ...(assessmentName ? [{ label: 'ผลประเมินช่าง', value: assessmentName }] : []),
        ...(approved && nextStatusName ? [{ label: 'ขั้นตอนถัดไป', value: nextStatusName, color: '#38bdf8' }] : []),
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemCategoryName ? [{ label: 'หมวดปัญหา', value: problemCategoryName }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ช่างผู้รับงาน', value: technicianName }] : []),
        ...(approverName ? [{ label: 'ผู้พิจารณา', value: approverName }] : []),
    ];

    return {
        message_title: `แจ้งผลคำร้องซ่อม: ${resultText}`,
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: ${resultText}</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>พิจารณาเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${approved && nextStatusName ? `<li><b>ขั้นตอนถัดไป:</b> ${nextStatusName}</li>` : ''}${approverName ? `<li><b>ผู้พิจารณา:</b> ${approverName}</li>` : ''}</ul>${missionComment ? `<p><b>ความเห็นหัวหน้ากลุ่มภารกิจ:</b> ${missionComment}</p>` : ''}${showPurchaseAction ? `<div style="margin-top:8px;"><p><strong>📋 สิ่งที่ท่านต้องดำเนินการต่อ</strong></p><ol><li>บันทึกข้อความเสนอผู้อำนวยการ</li><li>ทะเบียนครุภัณฑ์จากพัสดุ</li></ol><p>เพื่อนำมาให้ศูนย์คอมเสนอพร้อมกับ ใบ PR และ ใบเสนอราคา</p></div>` : ''}</div>`,
        message_text: `คำร้องซ่อม #${requestId} ${resultText}${approved && nextStatusName ? ` ขั้นตอนถัดไป: ${nextStatusName}` : ''}${missionComment ? ` ความเห็น: ${missionComment}` : ''}${showPurchaseAction ? ` | สิ่งที่ท่านต้องดำเนินการต่อ: ${purchaseActionLines.join(' ')}` : ''}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} ${resultText}`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: `${approved ? '✅' : '🚫'} PYHOS-EXP`, weight: 'bold', size: 'lg', color: accent },
                            { type: 'text', text: 'IT Repair Mission Approval', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} ${resultText}`, weight: 'bold', size: 'xl', color: accent, wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            ...(missionComment ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: approved ? '#06140b' : '#1e0a0a', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'ความเห็นหัวหน้ากลุ่มภารกิจ', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: missionComment, size: 'sm', weight: 'bold', color: accent, wrap: true },
                                ],
                            }] : []),
                            ...(showPurchaseAction ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#0a1a2a', paddingAll: '12px', cornerRadius: 'md',
                                spacing: 'sm',
                                contents: [
                                    { type: 'text', text: '📋 สิ่งที่ท่านต้องดำเนินการต่อ', size: 'sm', weight: 'bold', color: '#38bdf8' },
                                    ...purchaseActionLines.map((line) => ({
                                        type: 'text', text: line, size: 'sm', color: '#cbd5e1', wrap: true,
                                    })),
                                ],
                            }] : []),
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendMissionApproveAlert(idCard: string, data: MissionApproveAlertData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildMissionApproveTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: data.missionApprove === 1
            ? [data.nextStatusName && `ขั้นตอนถัดไป: ${data.nextStatusName}`, 'ระบบจะแจ้งท่านเมื่อมีความคืบหน้า']
            : [`สอบถามเหตุผลหรือแนวทางอื่นได้ที่ไอที โดยอ้างอิงเลขคำร้อง #${data.requestId}`],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Mission Approve Template:', res.status, await res.text());
}

// IT Repair PR Template (แจ้งกลับผู้ส่งซ่อมเมื่อบันทึกใบ PR + เตรียมเสนอ ผอ.)
export interface RepairPrAlertData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    prNumber: string;
    prDetail?: string;
    documentNames?: string[];
    recordedByName?: string;
    nextStatusName?: string;
    requestedAt?: string;
}

function buildRepairPrTemplate(data: RepairPrAlertData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription, equipmentTypeName,
        prNumber, prDetail, documentNames,
        recordedByName, nextStatusName, requestedAt,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;
    const docList = (documentNames ?? []).filter(Boolean);

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? '#38bdf8', flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'บันทึกเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        { label: 'เลขที่ใบ PR', value: prNumber, color: '#f8fafc' },
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(recordedByName ? [{ label: 'ผู้บันทึก', value: recordedByName }] : []),
        ...(nextStatusName ? [{ label: 'ขั้นตอนถัดไป', value: nextStatusName, color: '#22c55e' }] : []),
    ];

    return {
        message_title: 'แจ้งผลคำร้องซ่อม: บันทึกใบ PR แล้ว',
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: บันทึกใบ PR แล้ว</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>บันทึกเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>เลขที่ใบ PR:</b> ${prNumber}</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${nextStatusName ? `<li><b>ขั้นตอนถัดไป:</b> ${nextStatusName}</li>` : ''}</ul>${docList.length > 0 ? `<p><b>เอกสารที่เสนอ ผอ.:</b></p><ul>${docList.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}${prDetail ? `<p><b>รายละเอียด PR:</b> ${prDetail}</p>` : ''}</div>`,
        message_text: `คำร้องซ่อม #${requestId} บันทึกใบ PR เลขที่ ${prNumber} แล้ว${nextStatusName ? ` ขั้นตอนถัดไป: ${nextStatusName}` : ''}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `คำร้องซ่อม #${requestId} บันทึกใบ PR แล้ว`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '🧾 PYHOS-EXP', weight: 'bold', size: 'lg', color: '#38bdf8' },
                            { type: 'text', text: 'IT Repair PR Recorded', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `คำร้องซ่อม #${requestId} บันทึกใบ PR แล้ว`, weight: 'bold', size: 'xl', color: '#38bdf8', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            ...(docList.length > 0 ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#0a1a2a', paddingAll: '12px', cornerRadius: 'md', spacing: 'sm',
                                contents: [
                                    { type: 'text', text: '📋 เอกสารที่เสนอ ผอ.', size: 'sm', weight: 'bold', color: '#38bdf8' },
                                    ...docList.map((name) => ({
                                        type: 'text', text: `• ${name}`, size: 'sm', color: '#cbd5e1', wrap: true,
                                    })),
                                ],
                            }] : []),
                            ...(prDetail ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1e293b', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'รายละเอียด PR / อะไหล่ที่จัดซื้อ', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: prDetail, size: 'sm', weight: 'bold', color: '#cbd5e1', wrap: true },
                                ],
                            }] : []),
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairPrAlert(idCard: string, data: RepairPrAlertData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairPrTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: [
            data.nextStatusName ? `ขั้นตอนถัดไป: ${data.nextStatusName}` : 'เจ้าหน้าที่จะนำใบ PR พร้อมเอกสารเสนอผู้อำนวยการพิจารณา',
            'ระบบจะแจ้งท่านเมื่อได้รับอะไหล่หรือซ่อมเสร็จ',
        ],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair PR Template:', res.status, await res.text());
}

// IT Repair Progress Template (แจ้งกลับผู้ส่งซ่อมเมื่อช่างอัพเดทความคืบหน้า)
export interface RepairProgressAlertData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    completedStepNames?: string[];
    note?: string;
    technicianName?: string;
    requestedAt?: string;
}

function buildRepairProgressTemplate(data: RepairProgressAlertData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription, equipmentTypeName,
        completedStepNames, note, technicianName, requestedAt,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;
    const stepList = (completedStepNames ?? []).filter(Boolean);

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? '#38bdf8', flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'อัพเดทเมื่อ', value: `${thaiDate} ${thaiTime} น.` },
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ช่างผู้อัพเดท', value: technicianName }] : []),
    ];

    return {
        message_title: 'แจ้งความคืบหน้างานซ่อม',
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: อัพเดทความคืบหน้า</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>อัพเดทเมื่อ:</b> ${thaiDate} ${thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${technicianName ? `<li><b>ช่างผู้อัพเดท:</b> ${technicianName}</li>` : ''}</ul>${stepList.length > 0 ? `<p><b>ขั้นงานที่ทำเสร็จแล้ว:</b></p><ul>${stepList.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}${note ? `<p><b>หมายเหตุ:</b> ${note}</p>` : ''}</div>`,
        message_text: `คำร้องซ่อม #${requestId} อัพเดทความคืบหน้าเมื่อ ${thaiDate} ${thaiTime} น.${note ? ` หมายเหตุ: ${note}` : ''}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `ความคืบหน้างานซ่อม #${requestId}`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '🔧 PYHOS-EXP', weight: 'bold', size: 'lg', color: '#38bdf8' },
                            { type: 'text', text: 'IT Repair Progress Update', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `ความคืบหน้างานซ่อม #${requestId}`, weight: 'bold', size: 'xl', color: '#38bdf8', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            ...(stepList.length > 0 ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#0a1a2a', paddingAll: '12px', cornerRadius: 'md', spacing: 'sm',
                                contents: [
                                    { type: 'text', text: '✅ ขั้นงานที่ทำเสร็จแล้ว', size: 'sm', weight: 'bold', color: '#22c55e' },
                                    ...stepList.map((name) => ({
                                        type: 'text', text: `• ${name}`, size: 'sm', color: '#cbd5e1', wrap: true,
                                    })),
                                ],
                            }] : []),
                            ...(note ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1e293b', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'หมายเหตุการดำเนินการ', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: note, size: 'sm', weight: 'bold', color: '#cbd5e1', wrap: true },
                                ],
                            }] : []),
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairProgressAlert(idCard: string, data: RepairProgressAlertData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairProgressTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: ['ช่างยังดำเนินการต่อ ระบบจะแจ้งท่านอีกครั้งเมื่อซ่อมเสร็จ'],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair Progress Template:', res.status, await res.text());
}

// IT Repair Completed Template (แจ้งกลับผู้ส่งซ่อมเมื่อปิดงาน — ซ่อมเสร็จ/รับอะไหล่แล้ว)
export interface RepairCompletedAlertData {
    requestId: number;
    equipmentName?: string;
    equipmentNumber?: string;
    location?: string;
    ward?: string;          // หอผู้ป่วย/หน่วยงานของผู้แจ้ง (submajor หรือกลุ่มงานถ้าไม่มี)
    problemDescription?: string;
    equipmentTypeName?: string;
    technicianName?: string;
    completedAt?: string;   // ISO เวลาที่ซ่อมเสร็จจริง
    note?: string;
    requestedAt?: string;
}

function buildRepairCompletedTemplate(data: RepairCompletedAlertData): object {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const {
        requestId, equipmentName, equipmentNumber,
        location, ward, problemDescription, equipmentTypeName,
        technicianName, completedAt, note, requestedAt,
    } = data;

    const equipmentText = equipmentName
        ? `${equipmentName}${equipmentNumber ? ` (${equipmentNumber})` : ''}`
        : '-';

    const requestedThai = requestedAt ? formatThaiDate(new Date(requestedAt)) : null;
    const completedThai = completedAt ? formatThaiDate(new Date(completedAt)) : { thaiDate, thaiTime };

    const toRow = (row: { label: string; value: string; color?: string }) => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: row.label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: row.value, size: 'sm', weight: 'bold', color: row.color ?? '#22c55e', flex: 5, wrap: true },
        ],
    });

    const rows = [
        { label: 'เลขคำร้อง', value: `#${requestId}` },
        ...(requestedThai ? [{ label: 'วันที่ส่งซ่อม', value: `${requestedThai.thaiDate} ${requestedThai.thaiTime} น.` }] : []),
        { label: 'ซ่อมเสร็จเมื่อ', value: `${completedThai.thaiDate} ${completedThai.thaiTime} น.`, color: '#22c55e' },
        ...(equipmentTypeName ? [{ label: 'ประเภท', value: equipmentTypeName }] : []),
        { label: 'ครุภัณฑ์', value: equipmentText },
        ...(location ? [{ label: 'สถานที่', value: location }] : []),
        ...(ward ? [{ label: 'หอผู้ป่วย/หน่วยงาน', value: ward }] : []),
        ...(problemDescription ? [{ label: 'อาการ', value: problemDescription }] : []),
        ...(technicianName ? [{ label: 'ช่างผู้ซ่อม', value: technicianName }] : []),
    ];

    return {
        message_title: 'แจ้งปิดงานซ่อม — ซ่อมเสร็จแล้ว',
        message_html: `<div><p><strong>คำร้องซ่อม #${requestId}: ซ่อมเสร็จแล้ว</strong></p><ul>${requestedThai ? `<li><b>วันที่ส่งซ่อม:</b> ${requestedThai.thaiDate} ${requestedThai.thaiTime} น.</li>` : ''}<li><b>ซ่อมเสร็จเมื่อ:</b> ${completedThai.thaiDate} ${completedThai.thaiTime} น.</li><li><b>ครุภัณฑ์:</b> ${equipmentText}</li>${technicianName ? `<li><b>ช่างผู้ซ่อม:</b> ${technicianName}</li>` : ''}</ul>${note ? `<p><b>หมายเหตุ:</b> ${note}</p>` : ''}</div>`,
        message_text: `คำร้องซ่อม #${requestId} ซ่อมเสร็จแล้วเมื่อ ${completedThai.thaiDate} ${completedThai.thaiTime} น.${note ? ` หมายเหตุ: ${note}` : ''}`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `ปิดงานซ่อม #${requestId} — ซ่อมเสร็จแล้ว`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '✅ PYHOS-EXP', weight: 'bold', size: 'lg', color: '#22c55e' },
                            { type: 'text', text: 'IT Repair Completed', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box',
                        layout: 'vertical',
                        paddingAll: '20px',
                        backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: `ซ่อมเสร็จแล้ว #${requestId}`, weight: 'bold', size: 'xl', color: '#22c55e', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs', align: 'center' },
                            { type: 'separator', margin: 'lg', color: '#1e293b' },
                            {
                                type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm',
                                contents: rows.map(toRow),
                            },
                            ...(note ? [{
                                type: 'box', layout: 'vertical', margin: 'lg',
                                backgroundColor: '#1e293b', paddingAll: '12px', cornerRadius: 'md',
                                contents: [
                                    { type: 'text', text: 'หมายเหตุปิดงาน', size: 'xs', color: '#6b7280' },
                                    { type: 'text', text: note, size: 'sm', weight: 'bold', color: '#cbd5e1', wrap: true },
                                ],
                            }] : []),
                        ],
                    },
                },
            },
        ],
    };
}

export async function sendRepairCompletedAlert(idCard: string, data: RepairCompletedAlertData): Promise<void> {
    const payload = { cid: [idCard], ...withRepairGuide(buildRepairCompletedTemplate(data), {
        requestId: data.requestId, equipmentName: data.equipmentName,
        next: [
            'ตรวจสอบว่าอุปกรณ์ใช้งานได้ตามปกติ',
            `หากยังพบปัญหา ติดต่อไอทีโดยอ้างอิงเลขคำร้อง #${data.requestId} ไม่ต้องส่งคำร้องใหม่`,
        ],
    }) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    console.log('[MOPH Alert] Repair Completed Template:', res.status, await res.text());
}

// IT User Credential Issued Template (ส่ง username/password ให้ผู้ใช้ผ่านหมอพร้อม)
// ข้อควรระวัง: ฟังก์ชันนี้คือ "ช่องทางส่งมอบ credential" เพียงช่องทางเดียว —
//   username/password ต้องไม่ถูกบันทึกลง DB และต้องไม่ถูก log (จึง log แค่ status code)
//   message_text / altText อาจโผล่บนหน้าจอล็อก/การแจ้งเตือนของโทรศัพท์ — จึงไม่ใส่ username/password
export interface CredentialIssuedData {
    username: string;
    password: string;
    /** issued = ออกรหัสตามคำร้อง · reset = ผู้ดูแลระบบตั้งรหัสผ่านใหม่ให้ */
    kind?: 'issued' | 'reset';
    requestNo?: string;
    requestDate?: string | Date | null;
    requesterName?: string;
    positionName?: string;
    department?: string;
    systemName?: string;
    issuedBy?: string;
    issuedByPosition?: string;
    note?: string;
}

export function buildCredentialIssuedTemplate(data: CredentialIssuedData): any {
    const { thaiDate, thaiTime } = formatThaiDate(new Date());
    const { username, password, systemName, issuedBy, note, requestNo, requesterName, positionName, department } = data;
    const reset = data.kind === 'reset';
    // ออกรหัสตามคำร้อง → แสดงกล่องผู้อนุมัติ/ผู้ได้รับแยกให้เด่น (ตั้งรหัสใหม่ไม่ใช่การอนุมัติ จึงคงแบบแถวเดิม)
    const approval = !reset && issuedBy && requesterName
        ? { approver: { name: issuedBy, detail: data.issuedByPosition }, recipient: { name: requesterName, detail: joinDetail(positionName, department) } }
        : null;
    const sys = systemName || 'ระบบโรงพยาบาล';
    const reqDate = data.requestDate ? formatThaiDate(new Date(data.requestDate)).thaiDate : null;
    const title = reset ? `ตั้งรหัสผ่านใหม่ ${sys}` : `บัญชีเข้าใช้งาน ${sys}`;
    const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

    const toRow = (label: string, value: string, color = '#f8fafc') => ({
        type: 'box', layout: 'baseline',
        contents: [
            { type: 'text', text: label, size: 'sm', color: '#6b7280', flex: 3 },
            { type: 'text', text: value, size: 'sm', weight: 'bold', color, flex: 5, wrap: true },
        ],
    });
    const rows = [
        ...(requestNo ? [toRow('เลขที่คำร้อง', requestNo)] : []),
        toRow('ระบบ', sys, '#10b981'),
        ...(!approval && requesterName ? [toRow('ผู้ได้รับ', requesterName)] : []),
        ...(!approval && positionName ? [toRow('ตำแหน่ง', positionName)] : []),
        ...(!approval && department ? [toRow('หน่วยงาน', department)] : []),
        ...(reqDate ? [toRow('วันที่ยื่นคำร้อง', reqDate)] : []),
        toRow(reset ? 'วันที่ตั้งรหัส' : 'วันที่ออกรหัส', `${thaiDate} ${thaiTime} น.`),
        ...(!approval && issuedBy ? [toRow(reset ? 'ดำเนินการโดย' : 'ออกรหัสโดย', issuedBy)] : []),
    ];
    const steps = [
        `เข้าสู่ระบบ ${sys} ด้วย Username และ Password ด้านบน`,
        'เปลี่ยนรหัสผ่านเป็นของท่านเองทันทีที่เข้าใช้งานครั้งแรก',
        'จดจำรหัสผ่านใหม่ แล้วลบข้อความนี้ หรือไม่ส่งต่อให้ผู้อื่น',
    ];
    const rules = [
        'บัญชีนี้เป็นของท่านคนเดียว ห้ามให้ผู้อื่นใช้หรือเปิดเผยรหัสผ่าน',
        'ทุกการใช้งานถูกบันทึกในนามของท่าน ตามข้อตกลงการใช้งานระบบที่ท่านยอมรับไว้',
        'ใช้ข้อมูลผู้ป่วยเฉพาะเท่าที่จำเป็นต่อหน้าที่ ตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล',
    ];
    const greet = requesterName ? `เรียน ${requesterName}` : null;
    const lead = reset
        ? `ผู้ดูแลระบบได้ตั้งรหัสผ่านใหม่ให้บัญชี ${sys} ของท่านแล้ว`
        : `บัญชีเข้าใช้งาน ${sys} ของท่านพร้อมใช้งานแล้ว${requestNo ? ` ตามคำร้องเลขที่ ${requestNo}` : ''}`;

    const li = (s: string) => `<li>${esc(s)}</li>`;
    const html = `<div>`
        + `<p><strong>${esc(title)}</strong><br/>โรงพยาบาลพะเยา</p>`
        + (greet ? `<p>${esc(greet)}</p>` : '')
        + `<p>${esc(lead)}</p>`
        + (approval ? `<p><b>ผู้อนุมัติและออกรหัส:</b> ${esc(joinDetail(approval.approver.name, approval.approver.detail)!)}<br/><b>อนุมัติให้:</b> ${esc(joinDetail(approval.recipient.name, approval.recipient.detail)!)}</p>` : '')
        + `<ul>${rows.map(r => `<li><b>${esc(r.contents[0].text)}:</b> ${esc(r.contents[1].text)}</li>`).join('')}</ul>`
        + `<p><b>Username:</b> ${esc(username)}<br/><b>Password:</b> ${esc(password)}</p>`
        + `<p><b>ขั้นตอนเริ่มใช้งาน</b></p><ol>${steps.map(li).join('')}</ol>`
        + (note ? `<p><b>หมายเหตุ:</b> ${esc(note)}</p>` : '')
        + `<p style="color:#cc0000;"><b>ข้อควรปฏิบัติ</b></p><ul style="color:#cc0000;">${rules.map(li).join('')}</ul>`
        + `<p>หากท่านไม่ได้ยื่นขอบัญชีนี้ หรือเข้าระบบไม่ได้ ติดต่อ ${esc(IT_CONTACT)}</p>`
        + `</div>`;

    const box = (bg: string, contents: any[]) => ({ type: 'box', layout: 'vertical', margin: 'lg', backgroundColor: bg, paddingAll: '12px', cornerRadius: 'md', spacing: 'sm', contents });
    const numbered = (items: string[], color: string) => items.map((s, i) => ({
        type: 'box', layout: 'baseline', spacing: 'sm',
        contents: [
            { type: 'text', text: `${i + 1}.`, size: 'sm', color, flex: 0 },
            { type: 'text', text: s, size: 'sm', color, wrap: true, flex: 1 },
        ],
    }));

    return {
        message_title: title,
        message_html: html,
        // แสดงบนการแจ้งเตือนของโทรศัพท์ได้ — ห้ามมี username/password
        message_text: `${lead} เปิดข้อความในหมอพร้อมเพื่อดู Username และ Password`,
        message_type: 'HPT',
        messages: [
            {
                type: 'flex',
                altText: `${title} — เปิดดูรายละเอียดในหมอพร้อม`,
                contents: {
                    type: 'bubble',
                    size: 'mega',
                    header: {
                        type: 'box', layout: 'vertical', paddingAll: '20px', backgroundColor: '#0d1b2a',
                        contents: [
                            { type: 'text', text: '🔑 PYHOS-EXP', weight: 'bold', size: 'lg', color: '#10b981' },
                            { type: 'text', text: reset ? 'Password Reset' : 'IT User Credential', size: 'xs', color: '#6b7280', margin: 'xs' },
                        ],
                    },
                    body: {
                        type: 'box', layout: 'vertical', paddingAll: '20px', backgroundColor: '#0f172a',
                        contents: [
                            { type: 'text', text: title, weight: 'bold', size: 'xl', color: '#f8fafc', wrap: true },
                            { type: 'text', text: 'โรงพยาบาลพะเยา', size: 'xs', color: '#6b7280', margin: 'xs' },
                            ...(greet ? [{ type: 'text', text: greet, size: 'sm', color: '#cbd5e1', margin: 'lg', wrap: true }] : []),
                            { type: 'text', text: lead, size: 'sm', color: '#cbd5e1', margin: greet ? 'sm' : 'lg', wrap: true },
                            ...(approval ? [approvalBox(approval.approver, approval.recipient)] : [{ type: 'separator', margin: 'lg', color: '#1e293b' }]),
                            { type: 'box', layout: 'vertical', margin: 'lg', spacing: 'sm', contents: rows },
                            box('#0a1a12', [
                                { type: 'text', text: 'Username', size: 'xs', color: '#6b7280' },
                                { type: 'text', text: username, size: 'lg', weight: 'bold', color: '#10b981', wrap: true },
                                { type: 'text', text: reset ? 'Password ใหม่' : 'Password', size: 'xs', color: '#6b7280', margin: 'md' },
                                { type: 'text', text: password, size: 'lg', weight: 'bold', color: '#10b981', wrap: true },
                            ]),
                            box('#111827', [
                                { type: 'text', text: 'ขั้นตอนเริ่มใช้งาน', size: 'sm', weight: 'bold', color: '#f8fafc' },
                                ...numbered(steps, '#cbd5e1'),
                            ]),
                            ...(note ? [box('#1e293b', [
                                { type: 'text', text: 'หมายเหตุจากเจ้าหน้าที่', size: 'xs', color: '#6b7280' },
                                { type: 'text', text: note, size: 'sm', color: '#cbd5e1', wrap: true },
                            ])] : []),
                            box('#1e0a0a', [
                                { type: 'text', text: 'ข้อควรปฏิบัติ', size: 'sm', weight: 'bold', color: '#f87171' },
                                ...numbered(rules, '#fca5a5'),
                            ]),
                            { type: 'text', text: `หากท่านไม่ได้ยื่นขอบัญชีนี้ หรือเข้าระบบไม่ได้ ติดต่อ ${IT_CONTACT}`, size: 'xs', color: '#94a3b8', margin: 'lg', wrap: true },
                        ],
                    },
                },
            },
        ],
    };
}

// ส่ง credential ผ่านหมอพร้อม — throw เมื่อส่งไม่สำเร็จ (ให้ controller จับแล้วคืน 502 NOTIFY_FAILED)
export async function sendCredentialIssuedAlert(idCard: string, data: CredentialIssuedData): Promise<void> {
    const payload = { cid: [idCard], ...buildCredentialIssuedTemplate(data) };
    const res = await fetch(MOPH_ALERTING_URL, {
        method: 'POST',
        headers: MOPH_HEADERS,
        body: JSON.stringify(payload),
    });
    // ห้าม log payload/credential — log เฉพาะสถานะ
    console.log('[MOPH Alert] Credential Issued:', res.status);
    if (!res.ok) {
        throw new Error(`MOPH Alert credential delivery failed with status ${res.status}`);
    }
}

