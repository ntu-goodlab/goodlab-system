import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function formatDate(date, _timeZone, pattern) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short'
    }).formatToParts(date).map(part => [part.type, part.value]));
    const isoWeekday = ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 })[parts.weekday];
    const values = {
        'yyyy-MM-dd': `${parts.year}-${parts.month}-${parts.day}`,
        'yyyy/M/d': `${parts.year}/${Number(parts.month)}/${Number(parts.day)}`,
        'M/d': `${Number(parts.month)}/${Number(parts.day)}`,
        'HH:mm': `${parts.hour}:${parts.minute}`,
        u: String(isoWeekday)
    };
    return values[pattern];
}

function createGasContext() {
    const context = vm.createContext({
        console,
        Intl,
        Date,
        Number,
        String,
        Object,
        Array,
        Boolean,
        Math,
        JSON,
        isNaN,
        Utilities: { formatDate },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: key => key === 'GOODLAB_SITE_URL'
                    ? 'https://ntu-goodlab.github.io/goodlab-system/'
                    : ''
            })
        }
    });
    const source = fs.readFileSync(new URL('../gas/Code.gs', import.meta.url), 'utf8');
    vm.runInContext(source, context);
    return context;
}

test('上週已完成但無本週文件時，提醒仍能推算下一位', () => {
    const context = createGasContext();
    const result = vm.runInContext(`resolveDutyRecordForWeek_(
        [{_id:'2026-08-31', week_start:'2026-08-31', scheduled_to:'test-a', assigned_to:'test-a', submitted:true}],
        '2026-09-07', [
            {Student_ID:'test-a', Degree:'Master', Role:'User', Status:'Active', Enrollment_Date:'2024-09-01'},
            {Student_ID:'test-b', Degree:'Master', Role:'User', Status:'Active', Enrollment_Date:'2025-09-01'}
        ])`, context);
    assert.equal(result.assigned_to, 'test-b');
    assert.equal(result.week_start, '2026-09-07');
    assert.equal(result.submitted, false);
});

test('值日完成信顯示本週與下週區間、叫貨狀況及執行紀錄連結', () => {
    const context = createGasContext();
    const expression = `buildDutyCompletionMessage_(
      {
        _id: '2026-08-31', week_start: '2026-08-31',
        scheduled_to: 'r14k43050', assigned_to: 'r14k43050',
        submitted: true, submitted_at: '2026-08-31T10:33:26.415Z',
        supplies: {
          acetone: 'ordered', methanol: 'ordered', detergent: 'sufficient',
          n2_tank: true, wiper: true, glass_slide: true, gloves_s: true,
          gloves_m: true, gloves_l: true, cotton_swab: true, aluminum_foil: true, pe_gloves: true
        },
        note: '交接留言'
      },
      [
        { Student_ID: 'r14k43050', Name_Ch: '何品彥', Degree: 'Master', Role: 'User', Status: 'Active', Enrollment_Date: '2024-09-01' },
        { Student_ID: 'r14941081', Name_Ch: '蔡蓁羚', Degree: 'Master', Role: 'User', Status: 'Active', Enrollment_Date: '2025-09-01' }
      ],
      [{ _id: '2026-09-07', scheduled_to: 'r14941081', assigned_to: 'r14941081', assignment_source: 'admin' }],
      'goodlab301@gmail.com', false, 'students@example.com'
    )`;
    const message = vm.runInContext(expression, context);

    assert.equal(message.subject, '【GOODLAB】2026/8/31–9/6 值日工作已完成');
    assert.match(message.htmlBody, /值日期間：<\/strong>2026\/8\/31（一）～2026\/9\/6（日）/);
    assert.match(message.htmlBody, /提交時間：<\/strong>2026\/8\/31（一） 18:33/);
    assert.match(message.htmlBody, /本週叫貨：<\/strong>Acetone、Methanol/);
    assert.doesNotMatch(message.htmlBody, /仍待叫貨/);
    assert.match(message.htmlBody, /值日生：<\/strong>蔡蓁羚/);
    assert.match(message.htmlBody, /2026\/9\/7（一）～2026\/9\/13（日）/);
    assert.match(message.htmlBody, /查看值日生執行紀錄/);
    assert.match(message.htmlBody, /#\/duty-history/);
});

test('不含停用 detergent 的耗材清單足夠時，完成信不會誤報未確認', () => {
    const context = createGasContext();
    const html = vm.runInContext(`buildDutySupplySummaryHtml_({
      acetone: 'sufficient', methanol: 'sufficient',
      n2_tank: 'sufficient', wiper: 'sufficient', glass_slide: 'sufficient',
      gloves_s: 'sufficient', gloves_m: 'sufficient', gloves_l: 'sufficient',
      cotton_swab: 'sufficient', aluminum_foil: 'sufficient', pe_gloves: 'sufficient'
    })`, context);

    assert.match(html, /本週無需叫貨/);
    assert.doesNotMatch(html, /待叫貨|未確認/);
});

test('代做只限該週，缺週回到原輪值，當週明確指派優先', () => {
    const gas = createGasContext();
    const roster = ['A','B'].map(Student_ID => ({Student_ID, Degree:'Master', Role:'User', Status:'Active'}));
    const past = {_id:'2026-11-30',scheduled_to:'A',assigned_to:'B'};
    const current = {_id:'2026-12-14',scheduled_to:'A',assigned_to:'C'};
    assert.equal(gas.resolveDutyRecordForWeek_([past],current._id,roster).assigned_to,'A');
    assert.equal(gas.resolveDutyRecordForWeek_([past,current],current._id,roster).assigned_to,'C');
    assert.equal(gas.resolveDutyRecordForWeek_([past],current._id,roster.slice(1)).assigned_to,'B');
});

test('只寄給核准的帳號，撤權或身分異動即排除', () => {
    const gas = createGasContext();
    const m = {Student_ID:'a',Google_UID:'u',Status:'Active',Role:'Admin',Google_Email:'a@example.org'};
    const entry = {_id:'u',role:'Admin',student_id:'a',email:m.Google_Email};
    assert.equal(gas.approvedRecipients_([m],[entry])[0].Email,m.Google_Email);
    for (const entries of [[],[{...entry,role:'User'}],[{...entry,email:'b@example.org'}]]) {
        assert.equal(gas.approvedRecipients_([m],entries).length,0);
    }
});

import { weeklyData } from '../src/week-summary.js';
test('台北週一凌晨新舊案分類和週報一致，排除未來日期', () => {
    const gas = createGasContext();
    const now = '2026-12-13T16:30:00Z';
    const logs = [{Date_Reported:now,Updated_At:now},{Date_Reported:'2026-12-13',Updated_At:now},{Date_Reported:'2026-12-15'}];
    const w = weeklyData({logs},false,now);
    assert.equal(w.start,'2026-12-14');
    assert.deepEqual(w.created,[logs[0]]);
    assert.deepEqual(w.updated,[logs[1]]);
    assert.equal(weeklyData({logs},true,now).created.length,1);
    assert.equal(gas.reportDate_(now),w.start);
    assert.match(gas.buildLogsSummary_(logs,[],w.start,'2026-12-15'),/舊案更新：<strong>1/);
});

test('週報呈現原排、實際代做、完成行事及對應週次入口', () => {
    const gas = createGasContext();
    const monday = '2026-12-14';
    const week = '2026-12-07';
    const record = {_id:week, scheduled_to:'A', assigned_to:'B', submitted:true, note:'請確認'};
    assert.match(gas.buildDutySummary_([record],[],week,monday), /原排 A · 實際 B · 已提交/);
    assert.match(gas.buildRoutineSummary_([{last_done:week,name:'清點',completed:true}],monday),/上週完成 1 件/);
    assert.match(gas.siteLinkHtml_('總覽','overview',week), /week=2026-12-07#\/overview/);
});
