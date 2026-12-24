/**
 * GOODLAB — 共用工具函式
 * 從 script.js 中抽出所有模組都會用到的工具函式。
 */

// 統一 ID 生成邏輯 (YYYYMMDDHHMMSS_隨機數)
export function generateId(prefix) {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const rand = Math.floor(Math.random() * 900) + 100;
    return `${prefix}_${yyyy}${mm}${dd}${hh}${min}${ss}_${rand}`;
}

// Firestore 文字在插入 innerHTML 前一律先轉義，避免使用者輸入被當成標記執行。
export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    })[character]);
}

// Date-only fields keep their calendar day. Legacy spreadsheets also contain UTC instants.
export function taipeiDay(value) {
    if (!value || value === '-') return '';
    const raw = typeof value === 'string' ? value.trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : '';
    const local = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(raw);
    if (local) {
        const key = [local[1], local[2].padStart(2, '0'), local[3].padStart(2, '0')].join('-');
        const midnight = new Date(key + 'T00:00:00Z');
        return Number.isFinite(+midnight) && midnight.toISOString().startsWith(key) ? key : '';
    }
    // Ignore partial dates such as "07-01" that Date.parse would assign to 2001.
    if (typeof value === 'string' && !/\b\d{4}(?!\d)/.test(raw)) return '';
    const date = new Date(typeof value.toDate === 'function' ? value.toDate() : value);
    const shifted = new Date(+date + 8 * 3600000);
    return Number.isFinite(+shifted) ? shifted.toISOString().slice(0, 10) : '';
}

// 日期格式化（YYYY-MM-DD），已修正時區偏移
export function formatDateForInput(dateStr) {
    if (!dateStr || dateStr === "-") return "";
    if (typeof dateStr === 'string' && dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) return dateStr;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "";
    const localDate = new Date(d.getTime() - (d.getTimezoneOffset() * 60000));
    return localDate.toISOString().split('T')[0];
}

// 從 members 陣列中取得名字（支援 Student_ID 或 Google_UID）
export function getMemberName(members, id) {
    if (!id) return '';
    if (id === 'Fund') return '公積金';
    const normalizedId = String(id).trim().toLowerCase();
    const m = members.find(x =>
        String(x.Student_ID || '').trim().toLowerCase() === normalizedId
        || x.Google_UID === id
        || (x.Previous_Google_UIDs || []).includes(id)
        || (x.Previous_Student_IDs || []).some(previous =>
            String(previous || '').trim().toLowerCase() === normalizedId
        )
    );
    return m ? m.Name_Ch : id;
}

// 計算學年期別（例：「碩一上」「博二下」）
export function calculateGrade(enrollDateStr, degree) {
    if (!enrollDateStr || enrollDateStr === "-") return "未知";
    const start = new Date(enrollDateStr);
    const now = new Date();
    const monthDiff = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
    if (monthDiff < 0) return "新生";
    const semester = Math.floor(monthDiff / 6) + 1;
    const year = Math.ceil(semester / 2);
    const term = (semester % 2 === 1) ? "上" : "下";
    let prefix = "";
    if (degree === "PhD") prefix = "博";
    else if (degree === "Master") prefix = "碩";
    else prefix = "大";
    return `${prefix}${year}${term}`;
}
