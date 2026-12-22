// กล่อง "ใครอนุมัติ → อนุมัติให้ใคร" บนการ์ดหมอพร้อมของงานออกรหัสผู้ใช้ (ใช้ทั้งการ์ดผู้ขอและกลุ่มงาน IT)
export interface ApprovalPerson { name: string; detail?: string }

export const joinDetail = (...parts: (string | null | undefined)[]) =>
    parts.map(p => (p ?? '').trim()).filter(Boolean).join(' · ') || undefined;

export function approvalBox(approver: ApprovalPerson, recipient: ApprovalPerson): object {
    const person = (label: string, color: string, p: ApprovalPerson, first: boolean) => [
        ...(first ? [] : [{ type: 'separator', margin: 'md', color: '#334155' }]),
        { type: 'text', text: label, size: 'xs', weight: 'bold', color, ...(first ? {} : { margin: 'md' }) },
        { type: 'text', text: p.name || '-', size: 'md', weight: 'bold', color: '#f8fafc', wrap: true },
        ...(p.detail ? [{ type: 'text', text: p.detail, size: 'xs', color: '#94a3b8', wrap: true }] : []),
    ];
    return {
        type: 'box', layout: 'vertical', margin: 'lg', spacing: 'xs',
        backgroundColor: '#1e293b', paddingAll: '14px', cornerRadius: 'md',
        contents: [
            ...person('ผู้อนุมัติและออกรหัส', '#34d399', approver, true),
            ...person('อนุมัติให้', '#38bdf8', recipient, false),
        ],
    };
}
