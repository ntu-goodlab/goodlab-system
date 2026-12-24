import { getMemberName, taipeiDay } from './utils.js';

const currency = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 10 });
const types = new Map([
    ['School', '報帳'], ['Lab', '內帳'], ['Income', '匯入'], ['Deposit', '匯入'],
    ['Withdraw', '提款'], ['Withdrawal', '提款']
]);

export function ledgerRows(accounts, members) {
    return accounts.map(item => {
        const date = taipeiDay(item.Date);
        const payer = getMemberName(members, item.Payer);
        const type = types.get(item.Type) || item.Type || '未分類';
        const description = cleanDescription(item.Description);
        const amount = item.Amount === '' || item.Amount == null ? NaN : Number(item.Amount);
        return {
            item, date, year: date.slice(0, 4) || 'unknown', payer, type, description,
            amount: Number.isFinite(amount) ? currency.format(amount) : '—',
            debt: item.Payer !== 'Fund' && !item.Payback_Date && ['School', 'Lab'].includes(item.Type),
            waiting: item.Type === 'School' && !item.Recharge_Date,
            search: [description, payer, item.Payer, type, item.Type, date, item.Amount]
                .join(' ').toLowerCase()
        };
    });
}

export function cleanDescription(value) {
    return String(value || '').replace(/^(?:\u{1F3E7}|\u{1F4B0})\s*/u, '');
}

export function findLedgerRows(rows, term, year, status) {
    const words = term.toLowerCase().trim().split(/\s+/).map(word => /^-?[\d,]+$/.test(word) ? word.replaceAll(',', '') : word);
    return rows.filter(row => (!year || row.year === year)
        && (status !== 'Debt' || row.debt) && (status !== 'Wait' || row.waiting)
        && words.every(word => row.search.includes(word)))
        .sort((a, b) => b.date.localeCompare(a.date)
            || String(b.item.Txn_ID || '').localeCompare(String(a.item.Txn_ID || '')));
}
