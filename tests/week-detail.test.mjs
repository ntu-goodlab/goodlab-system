import test from 'node:test';
import assert from 'node:assert/strict';
import { billDetail, logDetail, renderWeekGroups } from '../src/week-detail.js';

test('舊帳按台北日期顯示，還款與代墊區分，未還明細收合且新到舊', () => {
    const row = { Txn_ID:'A', Payer:'A1', Date:'2024-01-29T16:00:00.000Z', Description:'舊帳', Payback_Date:'2026-12-10' };
    const old = billDetail(row, '王同學', '-$20');
    assert.match(old.meta,/2024\/01\/30.*代墊 王同學/);
    assert.match(billDetail(row,'王同學','$20',true).meta,/2026\/12\/10.*還給 王同學/);
    const html = renderWeekGroups({'新增帳目':[], '目前待還':[old,billDetail({...row,Date:'2026-12-12',Description:'新帳'},'林同學','-$60')]});
    assert.ok(html.indexOf('新帳') < html.indexOf('舊帳'));
    assert.match(html,/<details class="wd-group">/);
    assert.doesNotMatch(html,/T16:00|新增帳目|<details open/);
});

test('維修日期帶標示，問題、進度和結案分開，內容跳脫且不省略', () => {
    const row = logDetail({Log_ID:'a"',Status:'Closed',Problem_Desc:'<test>',Solution:'多行\n處理',
        Date_Reported:'2026-02-08T16:00:00Z',Date_Resolved:'2026-12-10',Updated_At:'2026-12-11'},'量測儀','2026-12-07','2026-12-13');
    const html = renderWeekGroups({'舊案更新':[row]});
    assert.match(html,/回報 2026\/02\/09.*更新 2026\/12\/11.*結案 2026\/12\/10/);
    assert.match(html,/&lt;test&gt;/);
    assert.match(html,/data-item="a&quot;"/);
    assert.match(html,/多行\n處理/);
    assert.doesNotMatch(html,/<details/);
});
