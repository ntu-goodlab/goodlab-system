import test from 'node:test';
import assert from 'node:assert/strict';
import { listPage } from '../src/record-list.js';
import { ledgerRows, findLedgerRows } from '../src/ledger.js';
import { calculateAccountingSummary } from '../src/accounting-calculations.js';
import { day } from '../src/week-summary.js';
import { taipeiDay } from '../src/utils.js';
import { renderBoard } from '../src/board-ui.js';

const members = [{ Student_ID: 'b1', Previous_Student_IDs: ['old'], Name_Ch: '林同學' }];
const entries = [
    { Txn_ID: '01', Type: 'School', Payer: 'OLD', Date: '2024-01-29T16:00:00.000Z', Amount: -1250, Description: '光學零件' },
    { Txn_ID: '02', Type: 'Lab', Payer: 'b1', Date: '2025-12-19', Amount: -440, Description: '耗材' },
    { Txn_ID: '03', Type: 'School', Payer: 'Fund', Date: '2026-03-20', Amount: -700, Description: '光學零件' },
    { Txn_ID: '04', Type: 'Income', Payer: 'Fund', Date: '', Amount: 10000 },
    { Txn_ID: '05', Type: 'School', Payer: 'b1', Date: '2025-12-19', Payback_Date: '2026-01-01', Recharge_Date: '2026-01-02', Amount: -80 }
];
const ids = rows => rows.map(row => row.item.Txn_ID);

test('台北日期保留年份、完整日期及跨年時刻，不替殘缺日期補猜年份', () => {
    for (const [input, date] of [
        ['2025-12-31T15:59:59Z', '2025-12-31'], ['2025-12-31T16:00:00Z', '2026-01-01'],
        [{ toDate: () => new Date('2024-01-29T16:00:00Z') }, '2024-01-30'],
        ['2024-02-29', '2024-02-29'], ['2024/2/9', '2024-02-09'], ['20240709', '2024-07-09'],
        ['2026-02-30', ''], ['07-01', ''], ['-', ''], [null, '']
    ]) {
        assert.equal(taipeiDay(input), date);
        assert.equal(day(input), date);
    }
});

test('收支跨年排序、同日穩定排序，缺日期仍在結果中，總帳不受篩選影響', () => {
    const before = structuredClone(entries);
    const totals = calculateAccountingSummary(entries);
    const rows = ledgerRows(entries, members);
    const all = findLedgerRows(rows, '', '', 'All');
    assert.deepEqual(ids(all), ['03','05','02','01','04']);
    assert.equal(all[0].payer, '公積金');
    assert.equal(all[3].date, '2024-01-30');
    assert.equal(all[3].amount, '-1,250');
    assert.deepEqual(ids(findLedgerRows(rows, '', 'unknown', 'All')), ['04']);
    assert.deepEqual(ids(findLedgerRows(rows, '林同學', '2025', 'All')), ['05','02']);
    assert.deepEqual(entries, before);
    assert.deepEqual(calculateAccountingSummary(entries), totals);
});

test('代墊人舊學號、金額與年份可複合查詢，未還款及未回沖可同時成立', () => {
    const rows = ledgerRows(entries, members);
    assert.deepEqual(ids(findLedgerRows(rows, ' 林同學  1,250 零件 ', '2024', 'Wait')), ['01']);
    assert.deepEqual(ids(findLedgerRows(rows, 'old', '', 'Debt')), ['01']);
    assert.deepEqual(ids(findLedgerRows(rows, '', '', 'Debt')), ['02','01']);
    assert.deepEqual(ids(findLedgerRows(rows, '', '', 'Wait')), ['03','01']);
    assert.deepEqual(ids(findLedgerRows(rows, '林同學', '2026', 'All')), []);
});

test('先對全帳本搜尋再分頁，25 筆一頁，刪掉最後一頁可回到有效頁碼', () => {
    const fixtures = Array.from({ length: 73 }, (_, i) => ({...entries[0],
        Txn_ID: String(i).padStart(3,'0'), Description: i === 0 ? '最早紀錄' : '測試'
    }));
    const rows = ledgerRows(fixtures, members);
    const sorted = findLedgerRows(rows, '', '', 'All');
    const pages = [1,2,3].map(page => listPage(sorted, page));
    assert.deepEqual(pages.map(page => page.rows.length), [25,25,23]);
    assert.deepEqual(ids(pages.flatMap(page => page.rows)), ids(sorted));
    assert.equal(new Set(ids(sorted)).size, 73);
    assert.equal(listPage(sorted.slice(0,50), 3).page, 2);
    assert.equal(listPage(sorted, 0).page, 1);
    assert.deepEqual(ids(listPage(findLedgerRows(rows, '最早紀錄', '', 'All'), 1).rows), ['000']);
    assert.deepEqual(listPage([], 9), { page:1, pages:1, start:0, total:0, rows:[] });
});

test('總覽行事卡遇到跨年時會顯示下一年年份', () => {
    const data = { routines: [{ _id:'a', name:'聚餐', next_due:'2027-01-03', visible_to_users:true }], bulletins:[] };
    const html = renderBoard(data, { bulletins:'loaded', routines:'loaded' }, true, '2026-12-23');
    assert.match(html, /<b>1\/3<\/b>2027<\/time>/);
});
