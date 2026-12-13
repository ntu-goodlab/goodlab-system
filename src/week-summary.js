import { getDutyWeekId } from './duty-schedule.js';
import { shiftDutyDateKey as shift } from './duty-history.js';

export function day(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? new Date(time + 8 * 3600000).toISOString().slice(0, 10) : '';
}

export function weeklyData({ logs = [], routines = [], accounting = [], duty_records = [] }, previous, now = new Date()) {
    const monday = getDutyWeekId(now);
    const start = previous ? shift(monday, -7) : monday;
    const last = previous ? shift(monday, -1) : day(now);
    const reference = previous ? monday : last;
    const inWeek = value => day(value) >= start && day(value) <= last;
    const created = logs.filter(item => inWeek(item.Date_Reported));
    const updated = logs.filter(item => day(item.Date_Reported) < start &&
        [item.Updated_At, item.Date_Resolved, item.Created_At].some(inWeek));
    const active = routines.filter(r => !r.completed && r.next_due).sort((a,b) => a.next_due.localeCompare(b.next_due));
    return {
        start, last, reference, created, updated,
        open: logs.filter(item => item.Status !== 'Closed'),
        duty: duty_records.find(item => item._id === start),
        entries: accounting.filter(item => inWeek(item.Created_At || item.Date)),
        repayments: accounting.filter(item => item.Payer !== 'Fund' && inWeek(item.Payback_Date)),
        pending: accounting.filter(item => item.Payer !== 'Fund' && !item.Payback_Date && ['School','Lab'].includes(item.Type)),
        done: routines.filter(r => inWeek(r.last_done || r.completed_at)),
        overdue: active.filter(r => r.next_due < reference),
        soon: active.filter(r => r.next_due >= reference && r.next_due <= shift(reference, 7))
    };
}
