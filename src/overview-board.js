import { shiftDutyDateKey as shift } from './duty-history.js';
import { day } from './week-summary.js';

export const boardToday = () => day(new Date());

function validDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && shift(value, 1) !== value;
}

// Existing dated titles such as "20270801 電機一館停電" have no event_on field.
// An explicit blank in the new editor means this is a general notice.
export function noticeDate(item) {
    if ('event_on' in item) return item.event_on || '';
    const match = /^(\d{4})[-/]?(\d{2})[-/]?(\d{2})(?!\d)/.exec(String(item.title || '').trim());
    const date = match ? match.slice(1).join('-') : '';
    return validDate(date) ? date : '';
}

const isMeeting = item => item._id === 'meeting' || item.kind === 'meeting';
const pinned = node => node.notices.some(n => n.pinned);
const important = node => node.notices.some(n => n.priority === 'important');
const rank = node => node.meeting ? 0 : pinned(node) ? 1 : node.date ? 3 : 2;

function dateStatus(date, today, end) {
    if (!validDate(date)) return '日期待確認';
    if (date < today) return '已過期';
    if (date > end) return '尚未到顯示期間';
    return '';
}

// Group only by explicit links. Always re-check visibility, including during role changes.
export function buildBoard({ bulletins = [], routines = [] }, admin = false, today = boardToday()) {
    const end = shift(today, 30);
    const entries = [], archive = [], byId = new Map();
    for (const routine of routines) {
        if (!admin && routine.visible_to_users !== true) continue;
        const date = routine.next_due;
        const hidden = routine.completed ? '行事已完成' : dateStatus(date, today, end);
        const row = { routine, date, hidden, notices: [] };
        byId.set(routine._id, row);
        if (!hidden) entries.push(row);
    }
    for (const item of bulletins) {
        if (!admin && item.published !== true) continue;
        const meeting = isMeeting(item);
        const linked = !meeting && !!item.routine_id;
        const parent = linked && byId.get(item.routine_id);
        const date = meeting ? '' : linked ? parent?.date : noticeDate(item);
        let hidden = '';
        if (item.published !== true) hidden = '未公開';
        else if (item.expires_on && item.expires_on < today) hidden = '已下架';
        else if (linked && !parent) hidden = '找不到行事';
        else if (linked && parent.routine.visible_to_users !== true) hidden = '行事未公開';
        else if (linked) hidden = parent.hidden;
        else if (date) hidden = dateStatus(date, today, end);
        if (admin) archive.push({ item, date, meeting, status: hidden || '顯示中' });
        if (hidden) continue;
        if (linked) parent.notices.push(item);
        else entries.push({ meeting, date, notices: [item] });
    }
    entries.sort((a, b) => rank(a) - rank(b)
        || (a.date || '').localeCompare(b.date || '')
        || Number(important(b)) - Number(important(a))
        || String(b.notices[0]?.updated_at || '').localeCompare(String(a.notices[0]?.updated_at || '')));
    return { entries, archive };
}
