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

const student = {
    _id:'f12345678', Student_ID:'f12345678', Role:'Admin', Degree:'PhD', Status:'Active',
    Google_UID:'uid', Google_Email:'user@example.org', Email:'F12345678@ntu.edu.tw'
};
const entry = { _id:'uid', student_id:student.Student_ID, role:'Admin', email:student.Google_Email };

test('只有值日完成通知優先使用名冊內符合學號的台大信箱，寄送仍須核准', () => {
    const g = createGasContext();
    const emails = (m, access = [entry]) => [...g.dutyCompletionEmails_([m], access)];
    assert.deepEqual(emails(student), ['f12345678@ntu.edu.tw']);
    for (const Email of [undefined, '', 'r12345678@ntu.edu.tw', 'f12345678@ntu.edu.tw.fake', 'other@example.org']) {
        assert.deepEqual(emails({...student, Email}), [student.Google_Email]);
    }
    assert.deepEqual(emails(student, []), []);
    assert.deepEqual(emails({...student, Degree:'Staff'}), []);
    assert.deepEqual(emails({...student, Status:'Alumni'}), []);
    assert.deepEqual(emails(student, [{...entry,role:'User'}]), []);
    assert.deepEqual(emails(student, [{...entry,email:'other@example.org'}]), []);
    assert.equal(g.approvedRecipients_([student],[entry])[0].Email, student.Google_Email);
});

test('輪詢只讀未寄週次，提交後才查名冊與下週代班，失敗或 pending 不重寄', () => {
    const g = createGasContext(), collections = [], weeks = [], messages = [];
    const props = new Map([['GOODLAB_SITE_URL','https://example.org']]);
    g.PropertiesService.getScriptProperties = () => ({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)});
    g.Session = {getEffectiveUser:()=>({getEmail:()=> 'lab@example.org'})};
    g.runJob_ = (_,cb)=>cb();
    g.mondayDateKey_ = ()=>'2026-12-21';
    g.sendEmail_ = message => messages.push(message);
    g.fetchCollection_ = name => {
        collections.push(name);
        if (name === 'members') return [student, {Student_ID:'B', Name_Ch:'代班者',Status:'Active'}];
        if (name === 'member_access') return [entry];
        throw Error('不應掃描 ' + name);
    };
    const data = new Map();
    g.fetchDutyWeek_ = id => {weeks.push(id);return data.get(id)};
    g.checkDutyCompletionNotification();
    assert.deepEqual(weeks.splice(0), ['2026-12-14','2026-12-21']);
    assert.deepEqual(collections, []);
    props.set(g.dutyCompletionPropertyKey_('2026-12-14'),'pending:check');
    data.set('2026-12-21',{_id:'2026-12-21', submitted:true, assigned_to:student.Student_ID});
    data.set('2026-12-28',{_id:'2026-12-28',assigned_to:'B'});
    g.checkDutyCompletionNotification();
    assert.deepEqual(weeks.splice(0), ['2026-12-21','2026-12-28']);
    assert.deepEqual(collections.splice(0), ['members','member_access']);
    assert.equal(messages.length,1);
    assert.equal(messages[0].bcc,'f12345678@ntu.edu.tw');
    assert.match(messages[0].htmlBody,/代班者/);
    g.checkDutyCompletionNotification();
    assert.deepEqual(weeks, []);
    assert.deepEqual(collections, []);
    assert.equal(messages.length,1);
    props.delete(g.dutyCompletionPropertyKey_('2026-12-21'));
    g.sendEmail_ = ()=>{throw Error('寄送中斷')};
    assert.throws(()=>g.checkDutyCompletionNotification(),/中斷/);
    assert.match(props.get(g.dutyCompletionPropertyKey_('2026-12-21')), /^pending:/);
    g.checkDutyCompletionNotification();
});

test('單週查詢區分未建檔、HTTP 429 與真正提交', () => {
    const g = createGasContext();
    g.getRequiredProperty_ = ()=>'test';
    g.ScriptApp = { getOAuthToken:()=> 'mock' };
    let status = 404;
    g.UrlFetchApp = { fetch:url=>{
        assert.match(url,/\/duty_records\/2026-12-14$/);
        return {getResponseCode:()=>status,getContentText:()=>JSON.stringify({name:url,fields:{submitted:{booleanValue:true}}})};
    }};
    assert.equal(g.fetchDutyWeek_('2026-12-14'),null);
    status=429;
    assert.throws(()=>g.fetchDutyWeek_('2026-12-14'), /HTTP 429/);
    status=200;
    const record = g.fetchDutyWeek_('2026-12-14');
    assert.equal(record._id, '2026-12-14');
    assert.equal(record.submitted, true);
});

test('跨週同時提交，兩週各寄一次且共用下一週的排班資料', () => {
    const g = createGasContext(), weeks = [], messages = [], props = new Map([['GOODLAB_SITE_URL','https://example.org']]);
    g.PropertiesService.getScriptProperties = () => ({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)});
    g.Session = {getEffectiveUser:()=>({getEmail:()=> 'lab@example.org'})};
    g.runJob_ = (_,cb)=>cb();
    g.mondayDateKey_ = ()=>'2026-12-21';
    g.sendEmail_ = message => messages.push(message);
    g.fetchCollection_ = name => name === 'members' ? [student] : [entry];
    g.fetchDutyWeek_ = id => {
        weeks.push(id);
        return id === '2026-12-28' ? null : {_id:id, submitted:true, assigned_to:student.Student_ID};
    };
    g.checkDutyCompletionNotification();
    g.checkDutyCompletionNotification();
    assert.deepEqual(weeks, ['2026-12-14','2026-12-21','2026-12-28']);
    assert.equal(messages.length,2);
    assert.match(messages[0].subject,/12\/14/);
    assert.match(messages[1].subject,/12\/21/);
});

test('唯讀上線檢查提供完成通知收件人數與台大信箱數，配額足夠才通過', () => {
    const g = createGasContext();
    const other = {_id:'r12345678',Student_ID:'r12345678',Status:'Active',Role:'User',Degree:'Master',Google_UID:'u2',Google_Email:'other@example.org'};
    const access = {_id:'u2', student_id:other.Student_ID, role:'User', email:other.Google_Email};
    g.PropertiesService.getScriptProperties = () => ({getProperties:()=>({FIREBASE_PROJECT_ID:'test',GOODLAB_SITE_URL:'https://example.org'})});
    g.ScriptApp = {getProjectTriggers:()=> ['checkDutyReminder','checkDutyCompletionNotification','checkWeeklyAdminReport','checkRoutineReminders'].map(name=>({getHandlerFunction:()=>name}))};
    g.fetchCollection_ = name => name === 'members' ? [student, other] : [entry,access];
    g.MailApp = {getRemainingDailyQuota:()=>100};
    const report = g.verifyLaunchReadiness();
    assert.equal(report.completionRecipients,2);
    assert.equal(report.completionNtuAddresses,1);
    assert.equal(report.activeAdminRecipients,1);
    g.MailApp.getRemainingDailyQuota=()=>1;
    assert.throws(()=>g.verifyLaunchReadiness(),/配額/);
});

function mockRoutineJob() {
    const g = createGasContext();
    const props = { GOODLAB_SITE_URL: 'https://example.org' };
    const other = { ...student, _id:'r00000001', Student_ID:'r00000001', Degree:'Staff', Role:'User',
        Google_UID:'u2', Google_Email:'other@example.org' };
    const members = [student, other, {...other, Google_UID:'no-access', Google_Email:'guest@example.org'}];
    const access = [entry, {_id:'u2', student_id:other.Student_ID, role:'User', email:other.Google_Email}];
    const reads = [], messages = [], items = [];
    g.PropertiesService.getScriptProperties = ()=>({
        getProperty:k=>props[k], getProperties:()=>({...props}),
        setProperties:changes=>Object.assign(props,changes), setProperty:(k,v)=>props[k]=v,
        deleteProperty:k=>delete props[k]
    });
    g.fetchReminderRoutines_ = ()=>items;
    g.fetchCollection_ = name=>{
        reads.push(name);
        if(name === 'members') return members;
        if(name === 'member_access') return access;
        throw Error('不讀取 '+name);
    };
    g.MailApp = {getRemainingDailyQuota:()=>100,sendEmail:m=>messages.push(m)};
    return {g, props, items, reads, messages, members, access};
}

test('行事只寄第 7 天與當天，跨年、改期、當天新增、重跑與已完成', ()=>{
    const {g, items, messages, reads} = mockRoutineJob();
    const event = {_id:'event',name:'年會',next_due:'2027-01-01',visible_to_users:true,remind_days:[3]};
    items.push(event,{...event,_id:'done',completed:true,name:'已完成的活動'});
    for (const date of ['2026-12-24','2026-12-29','2026-12-31']) g.sendRoutineRemindersForDay_(date);
    assert.deepEqual(reads,[]);
    g.sendRoutineRemindersForDay_('2026-12-25');
    g.sendRoutineRemindersForDay_('2026-12-25');
    assert.equal(messages.length,2);
    assert.match(messages[0].htmlBody,/7 天後 · 2027-01-01/);
    assert.doesNotMatch(messages[0].htmlBody,/已完成的活動/);
    assert.deepEqual(reads,['members','member_access']);
    event.next_due='2027-01-02';
    g.sendRoutineRemindersForDay_('2026-12-26');
    g.sendRoutineRemindersForDay_('2027-01-01');
    assert.equal(messages.length,4);
    g.sendRoutineRemindersForDay_('2027-01-02');
    assert.equal(messages.length,6);
    assert.match(messages[5].htmlBody,/今天 · 2027-01-02/);
    items.push({...event,_id:'extra',name:'追加行程'});
    g.sendRoutineRemindersForDay_('2027-01-02');
    assert.equal(messages.length,8);
    assert.doesNotMatch(messages[7].htmlBody,/年會/);
    assert.match(messages[7].htmlBody,/追加行程/);
});

test('行事提醒依核准角色合併與分信，公開給全體，私人只給管理員，排除未核准與離校者', ()=>{
    const {g, items, messages, members} = mockRoutineJob();
    const base = {next_due:'2026-12-21',notes:'內部筆記'};
    items.push({...base,_id:'a',name:'聚餐',visible_to_users:true,description:'<測試>'},
        {...base,_id:'b',name:'採購',visible_to_users:false},
        {...base,_id:'c',name:'僅管理員預設',next_due:'2026-12-28'});
    g.sendRoutineRemindersForDay_('2026-12-21');
    assert.equal(messages.length,2);
    const admin = messages.find(m=>m.to===student.Google_Email);
    const user = messages.find(m=>m.to==='other@example.org');
    assert.match(admin.htmlBody,/採購/);
    assert.match(admin.htmlBody,/僅管理員預設/);
    assert.match(admin.htmlBody,/聚餐/);
    assert.doesNotMatch(admin.htmlBody,/內部筆記/);
    assert.match(user.htmlBody,/聚餐/);
    assert.match(user.htmlBody,/&lt;測試&gt;/);
    assert.doesNotMatch(user.htmlBody,/內部筆記|採購|僅管理員|<測試>/);
    assert.match(user.subject,/1 項/);
    assert.ok(messages.every(m=>!m.bcc && !m.cc));
    items.length=0;
    items.push({...base,_id:'d',name:'核對',visible_to_users:false});
    g.sendRoutineRemindersForDay_('2026-12-21');
    assert.equal(messages.length,3);
    assert.equal(messages[2].to,student.Google_Email);
    members[1].Status='Alumni';
    items.push({...base,_id:'e',name:'下班',visible_to_users:true});
    g.sendRoutineRemindersForDay_('2026-12-21');
    assert.equal(messages.length,4);
    assert.equal(messages[3].to,student.Google_Email);
});

test('行事配額不足時保留進度，恢復後只寄尚未處理者，結果不明者不自動重寄', ()=>{
    const {g, items, messages, props} = mockRoutineJob();
    const today='2026-12-21';
    items.push({_id:'r',name:'報告',next_due:today,visible_to_users:true});
    g.MailApp.getRemainingDailyQuota=()=>messages.length ? 0 : 1;
    assert.throws(()=>g.sendRoutineRemindersForDay_(today),/配額/);
    assert.equal(messages.length,1);
    g.MailApp.getRemainingDailyQuota=()=>100;
    g.sendRoutineRemindersForDay_(today);
    assert.equal(messages.length,2);
    assert.notEqual(messages[0].to,messages[1].to);
    items.push({...items[0],_id:'q'});
    g.MailApp.sendEmail=m=>{if(m.to===student.Google_Email)throw Error('中斷');messages.push(m)};
    assert.throws(()=>g.sendRoutineRemindersForDay_(today),/未確認/);
    assert.match(props['ROUTINE_REMINDER_2026-12-21_2026-12-21_q'],/pending/);
    assert.equal(messages.length,3);
    g.MailApp.sendEmail=m=>messages.push(m);
    assert.throws(()=>g.sendRoutineRemindersForDay_(today),/未確認/);
    assert.equal(messages.length,3);
});

test('行事的 Firestore 查詢只讀 routines 和兩個台北日期，只取必要欄位', ()=>{
    const g=createGasContext();
    g.getRequiredProperty_=()=> 'test';
    g.ScriptApp={getOAuthToken:()=> 'mock'};
    let status=200;
    g.UrlFetchApp={fetch:(url,options)=>{
        assert.match(url,/documents:runQuery$/);
        const query=JSON.parse(options.payload).structuredQuery;
        assert.deepEqual(query.from,[{collectionId:'routines'}]);
        assert.ok(!query.select.fields.some(x=>x.fieldPath==='notes'));
        assert.equal(query.where.fieldFilter.op,'IN');
        assert.deepEqual(query.where.fieldFilter.value.arrayValue.values.map(x=>x.stringValue),['2026-12-28','2027-01-04']);
        return {getResponseCode:()=>status,getContentText:()=>JSON.stringify([
            {document:{name:'routines/id',fields:{name:{stringValue:'聚餐'}}}}, {readTime:'mock'}
        ])};
    }};
    assert.equal(g.fetchReminderRoutines_('2026-12-28')[0].name,'聚餐');
    status=429;
    assert.throws(()=>g.fetchReminderRoutines_('2026-12-28'),/429/);
});

test('既有 GAS 增設行事提醒不影響其他排程，重跑不重建，台北 08 時前不查詢', ()=>{
    const g=createGasContext(), handlers=['checkWeeklyAdminReport'], days=[];
    g.ScriptApp={getProjectTriggers:()=>handlers.map(name=>({getHandlerFunction:()=>name})),newTrigger:name=>({
        timeBased(){return this},everyHours(count){assert.equal(count,1);return this},create(){handlers.push(name)}
    })};
    g.installRoutineReminderTrigger();g.installRoutineReminderTrigger();
    assert.deepEqual(handlers,['checkWeeklyAdminReport','checkRoutineReminders']);
    g.runJob_=(_,cb)=>cb();
    g.sendRoutineRemindersForDay_=day=>days.push(day);
    for (const time of ['2026-12-20T23:59:00Z','2026-12-21T00:00:00Z','2026-12-21T15:59:00Z','2026-12-21T16:00:00Z']) {
        g.Date=class extends Date {constructor(){super(time)}};
        g.checkRoutineReminders();
    }
    assert.deepEqual(days,['2026-12-21','2026-12-21']);
});
