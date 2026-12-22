// การ์ดหมอพร้อมรูปแบบมาตรฐาน (MOPH Alert รายบุคคล) — ใช้ซ้ำได้ทุกระบบ
// โครงเดียวกันทุกใบ: หัวสีตามสถานะ → เรื่องและเลขที่ → รายละเอียด → ข้อความสำคัญ → สิ่งที่ต้องทำต่อ → ช่องทางติดต่อ
// พื้นขาว ตัวหนังสือเข้ม อ่านชัดบนมือถือทั้งโหมดสว่างและมืด

export type CardTone = 'action' | 'info' | 'success' | 'danger';
const TONE: Record<CardTone, { head: string; soft: string; ink: string }> = {
    action:  { head: '#B45309', soft: '#FEF3C7', ink: '#78350F' },   // มีงานรอให้ทำ
    info:    { head: '#1D4ED8', soft: '#DBEAFE', ink: '#1E3A8A' },   // แจ้งความคืบหน้า
    success: { head: '#00695C', soft: '#D5F0EA', ink: '#00493E' },   // เสร็จ/อนุมัติ
    danger:  { head: '#B91C1C', soft: '#FEE2E2', ink: '#7F1D1D' },   // ไม่อนุมัติ
};
const INK = '#0F172A', INK2 = '#475569', LINE = '#CBD5E1';

export interface MophCard {
    /** ชื่อระบบ บนสุดของการ์ด */
    system: string;
    tone: CardTone;
    /** หัวเรื่อง บอกว่าเกิดอะไรขึ้น */
    title: string;
    /** เลขที่อ้างอิง */
    ref?: string;
    /** ประโยคสรุป 1 บรรทัด */
    lead: string;
    rows: { label: string; value?: string | null }[];
    /** กล่องเน้น เช่น เหตุผลที่ไม่อนุมัติ หรือฟิลด์ที่ห้ามส่ง */
    highlight?: { title: string; lines: string[] };
    /** สิ่งที่ผู้รับต้องทำต่อ */
    next: string[];
    contact?: string;
    /** ข้อความบนหน้าจอล็อก/แถบแจ้งเตือน — ห้ามใส่รายละเอียดหรือข้อมูลส่วนบุคคล */
    lockText: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const clip = (s: string | null | undefined, max: number) => { const t = (s ?? '').trim().replace(/\s+/g, ' '); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const text = (t: string, o: Record<string, unknown> = {}) => ({ type: 'text', text: t, size: 'sm', color: INK, wrap: true, ...o });
const box = (contents: unknown[], o: Record<string, unknown> = {}) => ({ type: 'box', layout: 'vertical', contents, ...o });

export function buildMophCard(c: MophCard) {
    const t = TONE[c.tone];
    const rows = c.rows.filter(r => r.value?.trim());
    const next = c.next.filter(Boolean);
    const html = `<div><p><strong>${esc(c.title)}</strong>${c.ref ? `<br/>${esc(c.ref)}` : ''}</p><p>${esc(c.lead)}</p>`
        + `<ul>${rows.map(r => `<li><b>${esc(r.label)}:</b> ${esc(r.value!)}</li>`).join('')}</ul>`
        + (c.highlight ? `<p><b>${esc(c.highlight.title)}</b></p><ul>${c.highlight.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '')
        + (next.length ? `<p><b>สิ่งที่ต้องทำต่อ</b></p><ol>${next.map(l => `<li>${esc(l)}</li>`).join('')}</ol>` : '')
        + (c.contact ? `<p>${esc(c.contact)}</p>` : '') + '</div>';

    return {
        message_title: c.title,
        message_html: html,
        message_text: c.lockText,
        message_type: 'HPT',
        messages: [{
            type: 'flex',
            altText: c.lockText,
            contents: {
                type: 'bubble', size: 'mega',
                header: box([
                    text(c.system, { size: 'xs', color: '#FFFFFF' }),
                    text(c.title, { size: 'xl', weight: 'bold', color: '#FFFFFF', margin: 'sm' }),
                    ...(c.ref ? [text(c.ref, { size: 'sm', weight: 'bold', color: '#FFFFFF', margin: 'xs' })] : []),
                ], { backgroundColor: t.head, paddingAll: '18px' }),
                body: box([
                    text(c.lead, { size: 'md', weight: 'bold' }),
                    { type: 'separator', margin: 'lg', color: LINE },
                    box(rows.map(r => box([
                        text(r.label, { size: 'xs', color: INK2 }),
                        text(r.value!, { size: 'sm', weight: 'bold' }),
                    ])), { margin: 'lg', spacing: 'md' }),
                    ...(c.highlight ? [box([
                        text(c.highlight.title, { weight: 'bold', color: t.ink }),
                        ...c.highlight.lines.map(l => text(l, { color: t.ink })),
                    ], { margin: 'lg', spacing: 'xs', backgroundColor: t.soft, paddingAll: '12px', cornerRadius: 'md' })] : []),
                    ...(next.length ? [box([
                        text('สิ่งที่ต้องทำต่อ', { weight: 'bold' }),
                        ...next.map((l, i) => ({ type: 'box', layout: 'baseline', spacing: 'sm', contents: [text(next.length > 1 ? `${i + 1}.` : '•', { flex: 0, weight: 'bold' }), text(l, { flex: 1 })] })),
                    ], { margin: 'lg', spacing: 'sm', backgroundColor: '#F1F5F9', paddingAll: '12px', cornerRadius: 'md' })] : []),
                    ...(c.contact ? [text(c.contact, { size: 'xs', color: INK2, margin: 'lg' })] : []),
                ], { backgroundColor: '#FFFFFF', paddingAll: '18px' }),
            },
        }],
    };
}

/** ส่งการ์ดถึงรายบุคคล — ไม่ throw (การแจ้งเตือนล้มเหลวต้องไม่ทำให้งานหลักล้ม) · log เฉพาะจำนวนและสถานะ */
export async function sendMophCard(tag: string, idCards: (string | null | undefined)[], card: MophCard): Promise<boolean> {
    const cid = [...new Set(idCards.map(x => String(x ?? '').trim()).filter(x => /^\d{13}$/.test(x)))];
    const { MOPH_ALERT_BASE_URL: base, MOPH_ALERT_CLIENT_ID: key, MOPH_ALERT_SECRET_ID: secret } = process.env;
    if (!cid.length || !base || !key || !secret) {
        console.warn(`[MOPH Card] ${tag}: ไม่ได้ส่ง (${cid.length ? 'ยังไม่ตั้งค่า MOPH_ALERT_*' : 'ผู้รับไม่มีเลขบัตรประชาชน'})`);
        return false;
    }
    try {
        const res = await fetch(`${base}/alert/v3.1/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'client-key': key, 'secret-key': secret },
            body: JSON.stringify({ cid, ...buildMophCard(card) }),
            signal: AbortSignal.timeout(15_000),
        });
        console.log(`[MOPH Card] ${tag}: ${cid.length} คน HTTP ${res.status}`);
        return res.ok;
    } catch (e: any) {
        console.error(`[MOPH Card] ${tag}:`, e?.message);
        return false;
    }
}
