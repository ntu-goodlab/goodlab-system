import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { captureFormDrafts, restoreFormDrafts } from '../src/form-draft.js';
import * as employmentTimeline from '../src/employment-timeline.js';
import { employmentEditFingerprint } from '../src/employment-edit-state.js';
import { applyEmploymentMonthDrafts } from '../src/employment-month-draft.js';
import { employmentOverrideUpdates } from '../src/employment-access.js';
import { resolveAdminAccess } from '../src/admin-access.js';

function loadModule(file, name, context) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
        .replace(/^import\b[\s\S]*?;\s*/gm, '')
        .replace(/^export const /gm, 'var ');
    vm.runInNewContext(source, context);
    return context[name];
}

test('管理員判斷相容 UID 舊登錄，但不接受角色、快取、錯誤學號或其他帳號作為授權', () => {
    const member = { Google_UID: 'owner', Student_ID: 'student', Role: 'Admin' };
    const old = { loaded: true, entry: {} };
    assert.equal(resolveAdminAccess(member, 'owner', old), 'legacy-check');
    assert.equal(resolveAdminAccess(member, 'owner', old, 'pending'), 'legacy-check');
    assert.equal(resolveAdminAccess(member, 'owner', old, 'allowed'), 'authorized');
    assert.equal(resolveAdminAccess(member, 'owner', old, 'denied'), 'legacy-denied');
    assert.equal(resolveAdminAccess(member, 'owner', old, 'error'), 'lookup-error');
    assert.equal(resolveAdminAccess(member, 'other', old, 'allowed'), 'user');
    assert.equal(resolveAdminAccess({ ...member, Role: 'User' }, 'owner', old, 'allowed'), 'user');
    assert.equal(resolveAdminAccess(member, 'owner', { loaded: true, entry: null }, 'allowed'), 'missing');
    assert.equal(resolveAdminAccess(member, 'owner', { ...old, error: 'unavailable' }, 'allowed'), 'lookup-error');
    assert.equal(resolveAdminAccess(member, 'owner', { ...old, entry: { student_id: 'wrong' } }, 'allowed'), 'mismatch');
    assert.equal(resolveAdminAccess(member, 'owner', { ...old, entry: { student_id: 'student' } }), 'authorized');
});

function legacyAdminAuthFixture() {
    const listeners = [];
    const notifications = [];
    const app = loadModule('auth.js', 'authModule', {
        resolveAdminAccess, db: {}, doc: (_db, ...parts) => parts.join('/'),
        onSnapshot: (ref, options, next, error) => {
            const listener = { ref, options, next, error, cancelled: false };
            listeners.push(listener);
            return () => { listener.cancelled = true; };
        },
        document: { getElementById: () => null, querySelector: () => null }, closeModal() {}
    });
    Object.assign(app, {
        currentUser: { uid: 'owner' }, membersLoaded: true,
        data: { members: [{ Google_UID: 'owner', Student_ID: 'student', Name_Ch: '管理員', Role: 'Admin' }] },
        _adminRegistryLoaded: true, _adminRegistry: {},
        syncRealtimeListeners() {}, updateSidebarUI() {}, renderOverview() {},
        getAllowedTabs: () => [], routeFromHash() {},
        showNotification: message => notifications.push(message)
    });
    return { app, listeners, notifications };
}

test('舊管理員等待伺服器確認才解鎖，權限被拒絕時降回成員且顯示精確原因', async () => {
    const { app, listeners, notifications } = legacyAdminAuthFixture();
    await app.checkUserRole();
    assert.equal(app.currentRole, 'User');
    assert.equal(notifications.length, 0);
    assert.equal(listeners[0].ref, 'accounting/goodlab-admin-permission-check');
    listeners[0].next({ metadata: { fromCache: true } });
    assert.equal(app.currentRole, 'User');
    listeners[0].next({ metadata: { fromCache: false } });
    assert.equal(app.currentRole, 'Admin');
    await app.checkUserRole();
    assert.equal(listeners.length, 1);
    listeners[0].error({ code: 'permission-denied' });
    assert.equal(app.currentRole, 'User');
    assert.match(notifications[0], /資料庫規則未授予/);
});

test('舊管理員查核的延遲回應不污染新帳號或已停止的監聽', async () => {
    const { app, listeners } = legacyAdminAuthFixture();
    await app.checkUserRole();
    app.currentUser = { uid: 'another' };
    listeners[0].next({ metadata: { fromCache: false } });
    assert.equal(app.currentRole, 'User');
    app.stopLegacyAdminProbe();
    assert.equal(listeners[0].cancelled, true);
    app.currentUser = { uid: 'owner' };
    listeners[0].next({ metadata: { fromCache: false } });
    assert.equal(app._legacyAdminAccess, 'idle');
});

test('舊頁面的自助綁定入口不再嘗試寫入 UID', async () => {
    const notifications = [];
    const app = loadModule('auth.js', 'authModule', {
        updateDoc() { throw new Error('不應寫入'); }
    });
    app.showNotification = message => notifications.push(message);
    await app.submitBinding();
    assert.match(notifications[0], /暫停.*管理員/);
});

test('已順延的值日清單不再讓成員編輯，下一週待辦仍可使用', () => {
    const app = loadModule('duty.js', 'dutyModule', {});
    Object.assign(app, { currentUser: { uid: 'user' }, currentRole: 'User', currentMember: { Student_ID: 'student' } });
    const record = { assigned_to: 'student', submitted: false };
    assert.equal(app._canEditDutyRecord(record), true);
    assert.equal(app._canEditDutyRecord({ ...record, status: 'pending' }), true);
    assert.equal(app._canEditDutyRecord({ ...record, status: 'carried_over' }), false);
    assert.equal(app._canEditDutyRecord({ ...record, submitted: true }), false);
});

test('編輯帳務使用欄位更新，新增才寫入建立時間', async () => {
    const values = { Acc_Amount: '120', Acc_Type: 'Lab', Fund_Source: 'Bank', Payback_Method: 'Bank',
        Acc_Payer: 'Fund', Txn_ID: 'existing', Acc_Description: '耗材', Acc_Date: '2026-09-06' };
    const fields = new Map();
    const calls = [];
    const context = { Date, document: { getElementById: id => {
        if (!fields.has(id)) fields.set(id, { value: values[id] || '' });
        return fields.get(id);
    } }, db: {}, doc: (_db, collection, id) => `${collection}/${id}`,
    runTransaction: (_db, fn) => fn({
        get: ref => ({ exists: () => ref.endsWith('/existing'), data: () => ({}) }),
        update: (_ref, data) => calls.push(['update', data]),
        set: (_ref, data) => calls.push(['set', data])
    }), closeModal() {}, showNotification() {} };
    const app = loadModule('accounting.js', 'accountingModule', context);
    app.data = { accounting: [{ Txn_ID: 'existing', Created_At: '2026-01-01' }] };
    app.editingAccount = app.data.accounting[0];
    await app.saveAccounting();
    assert.equal(calls[0][0], 'update');
    assert.equal(Object.hasOwn(calls[0][1], 'Created_At'), false);
    assert.equal(calls[0][1].Amount, -120);
    app.editingAccount = { Txn_ID: 'existing', Updated_At: 'old' };
    await app.saveAccounting();
    assert.equal(calls.length, 1);
    fields.get('Txn_ID').value = 'new';
    app.editingAccount = null;
    await app.saveAccounting();
    assert.equal(calls[1][0], 'set');
    assert.ok(calls[1][1].Created_At);
});

test('儀器儲存失敗後重試，仍保留全部產編關聯', async () => {
    let fail = true;
    const writes = [];
    const context = { document: { getElementById: id => ({ value: id === 'Instrument_ID' ? 'I1' : '' }), querySelectorAll: () => [] },
        db: {}, doc: (_db, name, id) => name + '/' + id,
        runTransaction: (_db, fn) => fn({ get: ref => ({ exists: () => ref.startsWith('inventory/'), data: () => ({}) }),
        update() {}, set: (_ref, payload) => {
            writes.push([...payload.Linked_Property_IDs]);
            if (fail) throw new Error('test interruption');
        } }), alert() {} };
    const app = loadModule('instruments.js', 'instrumentsModule', context);
    Object.assign(app, { currentRole: 'Admin', currentEditingInstTags: ['P1', 'P2'], data: { instruments: [] }, currentInstIsActive: true,
        closeModal() {}, showNotification() {}, renderInstruments() {}, renderInventory() {} });
    await app.saveInstrument();
    assert.deepEqual(Array.from(app.currentEditingInstTags), ['P1', 'P2']);
    fail = false;
    await app.saveInstrument();
    assert.deepEqual(writes, [['P1', 'P2'], ['P1', 'P2']]);
    assert.equal(app.currentEditingInstTags.length, 0);
});

test('重畫保留同筆表單草稿與焦點，但不污染另一筆記錄', () => {
    const field = { id: 'title', value: '未儲存文字', selectionStart: 2, selectionEnd: 4, focus() {}, setSelectionRange() {} };
    const editor = { dataset: { draftKey: 'notice-a' }, querySelectorAll: () => [field] };
    const container = { querySelectorAll: () => [editor] };
    const previousDocument = globalThis.document;
    globalThis.document = { activeElement: field };
    try {
        const drafts = captureFormDrafts(container);
        field.value = '伺服器舊值';
        restoreFormDrafts(container, drafts);
        assert.equal(field.value, '未儲存文字');
        editor.dataset.draftKey = 'notice-b';
        field.value = '另一筆';
        restoreFormDrafts(container, drafts);
        assert.equal(field.value, '另一筆');
    } finally { globalThis.document = previousDocument; }
});

test('留言儲存回應使用目前狀態欄，且不把後續編輯誤標為已儲存', async () => {
    let finish;
    let status = { textContent: '' };
    const field = { value: '第一版' };
    const context = {
        document: { getElementById: () => status, querySelector: () => field },
        DUTY_NOTE_MAX_LENGTH: 1000, db: {}, doc: () => 'duty_records/test-week',
        updateDoc: () => new Promise(resolve => { finish = resolve; })
    };
    const app = loadModule('duty.js', 'dutyModule', context);
    Object.assign(app, { data: { duty_records: [{ _id: 'test-week', submitted: false }] },
        currentRole: 'Admin', currentUser: { uid: 'test-admin' },
        _getDutyWeekId: () => 'test-week', _getCurrentDutyPerson: () => null, showNotification() {} });
    const firstSave = app.saveDutyNote(field.value);
    status = { textContent: '重畫後的狀態' };
    finish();
    await firstSave;
    assert.equal(status.textContent, '已儲存');
    const secondSave = app.saveDutyNote(field.value);
    field.value = '尚未送出的第二版';
    status.textContent = '尚未儲存';
    finish();
    await secondSave;
    assert.equal(status.textContent, '尚未儲存');
});

function employmentEditorFixture() {
    const fields = new Map();
    const values = { project: 'project-a', 'declared-start-year': '115', 'declared-start-month': '10',
        'declared-end-year': '116', 'declared-end-month': '1', 'average-start-year': '115',
        'average-start-month': '8', 'average-end-year': '116', 'average-end-month': '1',
        'base-amount': '8000', remark: '待確認' };
    for (const [key, value] of Object.entries(values)) fields.set(`employment-person-0-${key}`, { value });
    fields.set('employment-person-0-custom-average', { checked: false });
    fields.set('employment-person-student', { value: 'student-a' });
    fields.set('employment-person-form-error', { textContent: '', focus() {} });
    fields.set('btn-save-employment-person', { disabled: false });
    const writes = [];
    const context = { ...employmentTimeline, employmentEditFingerprint, applyEmploymentMonthDrafts, employmentOverrideUpdates, document: { getElementById: id => fields.get(id) }, db: {},
        confirm: () => false, generateId: () => 'generated-employment-id',
        doc: (_db, _collection, id) => id,
        writeBatch: () => ({ set: (id, data) => writes.push({ id, data }), update: (id, data) => writes.push({ id, data }), delete() {}, commit: async () => {} }) };
    const app = loadModule('employment.js', 'employmentModule', context);
    Object.assign(app, { currentRole: 'Admin', employmentPersonId: 'student-a', employmentPersonEditorOpen: true,
        empAcademicYear: 115, empTerm: 1, renderEmployment() {}, showNotification() {} });
    const draft = { _id: 'employment-a', declared_start_month: '2026-08', declared_end_month: '2027-01',
        average_start_month: '2026-08', average_end_month: '2027-01', _detailsOpen: true,
        month_overrides: { '2026-11': { amount: 0, reason: '停聘' } }, created_at: '2026-08-01' };
    app.employmentPersonDrafts = [draft];
    return { app, fields, writes, draft, context };
}

test('表格儲存：一般分攤跟隨修改後的申報日期，保留單月停聘與建立時間', async () => {
    const { app, writes } = employmentEditorFixture();
    await app.saveEmploymentPerson();
    assert.equal(writes.length, 1);
    const { data } = writes[0];
    assert.equal(data.average_start_month, '2026-10');
    assert.equal(data.declared_start_month, '2026-10');
    assert.equal(Object.hasOwn(data, 'month_overrides'), false);
    assert.equal(Object.hasOwn(data, 'month_overrides.2026-11'), false);
    assert.equal(Object.hasOwn(data, 'created_at'), false);
    assert.equal(data.remark, '待確認');
    assert.equal(Object.hasOwn(data, '_detailsOpen'), false);
    assert.equal(Object.hasOwn(data, '_customAverage'), false);
});

test('表格儲存：特殊分攤期間不受申報日期修改影響', async () => {
    const { app, fields, writes } = employmentEditorFixture();
    fields.get('employment-person-0-custom-average').checked = true;
    await app.saveEmploymentPerson();
    assert.equal(writes[0].data.declared_start_month, '2026-10');
    assert.equal(writes[0].data.average_start_month, '2026-08');
});

test('表格驗證拒絕重疊計畫，不執行批次寫入', async () => {
    const { app, fields, draft, writes } = employmentEditorFixture();
    for (const [id, field] of [...fields]) {
        if (id.startsWith('employment-person-0-')) fields.set(id.replace('-0-', '-1-'), { ...field });
    }
    app.employmentPersonDrafts.push({ ...draft, _id: 'employment-b' });
    await app.saveEmploymentPerson();
    assert.equal(writes.length, 0);
    assert.match(fields.get('employment-person-form-error').textContent, /月份不可重疊/);
});

function attachEmploymentDom(fixture) {
    const { app, fields } = fixture;
    const controls = () => [...fields].filter(([id]) => id.startsWith('employment-person-0-')).map(([id, field]) => {
        field.id = id;
        field.type = id.endsWith('custom-average') ? 'checkbox' : 'text';
        return field;
    });
    const editor = { dataset: { draftKey: 'person-student-a-115-1' }, querySelectorAll: controls };
    const container = { querySelectorAll: selector => selector === '[data-draft-key]' ? [editor] : controls() };
    fields.set('employment-content', container);
    app._employmentDraftBaseline = employmentEditFingerprint(container);
    return { editor, container };
}

test('未修改不提醒，修改再還原也不提醒；取消切換人員保留原選項和草稿', () => {
    const fixture = employmentEditorFixture();
    const { app, fields, context } = fixture;
    attachEmploymentDom(fixture);
    let prompts = 0;
    context.confirm = () => { prompts++; return false; };
    assert.equal(app.confirmEmploymentLeave(), true);
    fields.get('employment-person-0-base-amount').value = '9000';
    fields.get('employment-person-student').value = 'student-b';
    app.changeEmploymentPersonEditorStudent('student-b');
    assert.equal(prompts, 1);
    assert.equal(app.employmentPersonId, 'student-a');
    assert.equal(fields.get('employment-person-student').value, 'student-a');
    assert.equal(fields.get('employment-person-0-base-amount').value, '9000');
    fields.get('employment-person-0-base-amount').value = '8000';
    assert.equal(app.confirmEmploymentLeave(), true);
    assert.equal(prompts, 1);
});

test('取消切換學期與瀏覽器返回保持原畫面；確認離開才清除編輯器', () => {
    const fixture = employmentEditorFixture();
    const { app, fields, context } = fixture;
    attachEmploymentDom(fixture);
    fields.get('employment-person-0-remark').value = '未儲存';
    app.changeEmploymentSemester(1);
    assert.equal(app.empTerm, 1);
    assert.equal(app.employmentPersonEditorOpen, true);
    const routes = [];
    context.history = { replaceState: (_state, _title, hash) => routes.push(hash) };
    assert.equal(app.guardEmploymentNavigation('overview', true), false);
    assert.deepEqual(routes, ['#/employment']);
    context.confirm = () => true;
    assert.equal(app.guardEmploymentNavigation('overview'), true);
    assert.equal(app.employmentPersonEditorOpen, false);
    assert.equal(app._employmentDraftBaseline, null);
});

test('計畫與單月編輯的文字、核取設定、列結構都有修改保護', () => {
    const fixture = employmentEditorFixture();
    const { app, fields } = fixture;
    const { editor } = attachEmploymentDom(fixture);
    for (const key of ['project-project-a-115-1', 'month-employment-a-2026-10']) {
        editor.dataset.draftKey = key;
        app._employmentDraftBaseline = employmentEditFingerprint(fields.get('employment-content'));
        fields.get('employment-person-0-custom-average').checked = true;
        assert.equal(app.confirmEmploymentLeave(), false);
        fields.get('employment-person-0-custom-average').checked = false;
        assert.equal(app.confirmEmploymentLeave(), true);
        fields.set('employment-person-0-extra', { value: '新增欄位' });
        assert.equal(app.confirmEmploymentLeave(), false);
        fields.delete('employment-person-0-extra');
    }
});

test('儲存中鎖定控制項與切頁、拒絕重複送出，失敗後可用同一 ID 重試', async () => {
    const fixture = employmentEditorFixture();
    const { app, fields, context, writes, draft } = fixture;
    attachEmploymentDom(fixture);
    delete draft._id;
    let rejectSave;
    let commits = 0;
    context.writeBatch = () => ({ set: (id, data) => writes.push({ id, data }), delete() {}, commit: () => {
        commits++;
        return new Promise((_resolve, reject) => { rejectSave = reject; });
    } });
    const first = app.saveEmploymentPerson();
    assert.equal(fields.get('employment-person-0-base-amount').disabled, true);
    assert.equal(app.confirmEmploymentLeave(), false);
    await app.saveEmploymentPerson();
    assert.equal(commits, 1);
    rejectSave(new Error('測試斷線'));
    await first;
    assert.equal(fields.get('btn-save-employment-person').disabled, false);
    assert.equal(app._employmentSaveToken, null);
    assert.equal(app.employmentPersonEditorOpen, true);
    assert.equal(fields.get('employment-person-0-remark').value, '待確認');
    context.writeBatch = () => ({ set: (id, data) => writes.push({ id, data }), delete() {}, commit: async () => {} });
    await app.saveEmploymentPerson();
    assert.equal(writes.length, 2);
    assert.equal(writes[0].id, writes[1].id);
    assert.equal(app.employmentPersonEditorOpen, false);
});

test('建立批次失敗也解除儲存鎖；舊帳號儲存完成不清除新帳號編輯', async () => {
    const fixture = employmentEditorFixture();
    const { app, context } = fixture;
    context.writeBatch = () => { throw new Error('建立批次失敗'); };
    await app.saveEmploymentPerson();
    assert.equal(app._employmentSaveToken, null);
    let finish;
    app.currentUser = { uid: 'old' };
    const saving = app._runEmploymentSave('btn-save-employment-person', () => new Promise(resolve => { finish = resolve; }), { text: '完成' });
    app.currentUser = { uid: 'new' };
    app.resetEmploymentEditors();
    app._employmentSaveToken = null;
    app.projectEditorOpen = true;
    finish();
    await saving;
    assert.equal(app.projectEditorOpen, true);
});

test('只有未儲存或儲存中的聘僱需要重新整理提醒', () => {
    const fixture = employmentEditorFixture();
    const { app, fields } = fixture;
    attachEmploymentDom(fixture);
    let prevented = 0;
    const event = { preventDefault() { prevented++; } };
    app.protectEmploymentUnload(event);
    assert.equal(prevented, 0);
    fields.get('employment-person-0-remark').value = '未儲存';
    app.protectEmploymentUnload(event);
    assert.equal(prevented, 1);
    assert.equal(event.returnValue, '');
});

test('表格內月額與原因一起儲存，恢復預設只刪除該月調整', async () => {
    const { app, fields, writes } = employmentEditorFixture();
    fields.set('employment-person-0-2026-11-amount', { value: '' });
    fields.set('employment-person-0-2026-11-reason', { value: '' });
    fields.set('employment-person-0-2026-12-amount', { value: '0' });
    fields.set('employment-person-0-2026-12-reason', { value: '暫停一個月' });
    await app.saveEmploymentPerson();
    assert.equal(writes.length, 1);
    assert.ok(writes[0].data['month_overrides.2026-11']);
    assert.equal(writes[0].data['month_overrides.2026-12'].amount, 0);
    assert.equal(writes[0].data['month_overrides.2026-12'].reason, '暫停一個月');
    assert.equal(Object.hasOwn(writes[0].data, '_monthDrafts'), false);
});

test('表格新增月額調整缺少原因時阻止整批儲存', async () => {
    const { app, fields, writes } = employmentEditorFixture();
    fields.set('employment-person-0-2026-12-amount', { value: '0' });
    fields.set('employment-person-0-2026-12-reason', { value: '' });
    await app.saveEmploymentPerson();
    assert.equal(writes.length, 0);
    assert.match(fields.get('employment-person-form-error').textContent, /115.12.*原因/);
});

test('單月草稿保留期間外既有調整，拒絕負數或非整數', () => {
    const original = { '2026-09': { amount: 0, reason: '既有停聘' } };
    const result = applyEmploymentMonthDrafts(original, {
        '2026-09': { amount: '', reason: '' },
        '2026-10': { amount: '-2', reason: '錯誤' },
        '2026-11': { amount: '1.5', reason: '錯誤' }
    }, ['2026-10', '2026-11'], 8000);
    assert.equal(result.errors.length, 2);
    assert.equal(result.overrides['2026-09'].amount, 0);
    assert.equal(Object.hasOwn(result.overrides, '2026-10'), false);
});

test('另一台儀器已取得產編時停止整筆關聯，不覆寫位置', async () => {
    const writes = [];
    const context = { db:{}, doc: (_db,name,id) => name + '/' + id,
        runTransaction: (_db,fn) => fn({
            get: ref => ({exists:()=>true,data:()=>ref.startsWith('inventory/')
                ? { Linked_Instrument_ID:'I2', Location:'B' } : {Location:'A'}}),
            set: (...args) => writes.push(args), update: (...args) => writes.push(args)
        }) };
    const app = loadModule('instruments.js','instrumentsModule',context);
    app.data = {instruments:[]};
    await assert.rejects(app.saveInstrumentLinks('I1',{Location:'A'},{Linked_Property_IDs:['P1']}),/其他儀器/);
    assert.equal(writes.length,0);
});

import { assetIndex, matchesAsset } from '../src/asset-search.js';
import { escapeHtml } from '../src/utils.js';
import { equipmentState } from '../src/equipment-state.js';

test('多筆產編預設收合，跨儀器和產編搜尋會先顯示符合項，保留未匹配與清冊缺漏', () => {
    const app = loadModule('instruments.js', 'instrumentsModule', { matchesAsset, escapeHtml });
    const ids = ['P1', 'P2', 'P3'];
    const row = { Name:'Server 177', Linked_Property_IDs:ids };
    const { properties } = assetIndex([{Property_ID:'P1', Name:'主記憶體'}, {Property_ID:'P2', Name:'伺服器 <測試>'}], []);
    for (const term of ['', '177']) {
        const html = app.instrumentAssets(row, properties, term);
        assert.match(html, /產編 3 筆/);
        assert.doesNotMatch(html, / open>/);
    }
    const html = app.instrumentAssets(row, properties, '177 伺服器');
    assert.match(html, / open>/);
    assert.ok(html.indexOf('P2') < html.indexOf('P1'));
    assert.match(html, /伺服器 &lt;測試&gt;/);
    assert.match(html, /P3[\s\S]+清冊無對應資料/);
    assert.equal((html.match(/class="asset-copy"/g) || []).length, 2);
    assert.doesNotMatch(app.instrumentAssets({Linked_Property_IDs:['P1']}, properties, ''), /<details/);
    assert.deepEqual(ids, ['P1','P2','P3']);
});

test('未載入完整維修紀錄時不亮綠燈，停用優先於正常登記', () => {
    const app = loadModule('instruments.js', 'instrumentsModule', { equipmentState });
    const row = {Instrument_ID:'I1', Is_Active:true};
    Object.assign(app, {realtimeLoadState:{logs:'loaded'}, approvedAccessEnabled:true, data:{logs:[]}});
    const render = () => app.instrumentStatus(app.instrumentState(row));
    assert.match(render(), /狀態待確認/);
    app.activeLogScope = 'All';
    assert.match(render(), /instrument-status recent/);
    app.data.logs.push({Instrument_ID:'I1',Status:'Open',Use_State:'stopped'});
    assert.match(render(), /暫停使用/);
    assert.doesNotMatch(render(), / recent/);
});

test('解除後復原保留產編原順序及新增項，編輯期間不修改原始資料', () => {
    const elements = {'Modal_Linked_Tags':{}, 'property-picker':{value:''}, 'property-results':{replaceChildren(){}}};
    const app = loadModule('instruments.js', 'instrumentsModule', {
        assetIndex, escapeHtml, document:{getElementById:id=>elements[id],querySelectorAll:()=>[]}
    });
    app.editingInstrument = {Linked_Property_IDs:['P1','P2']};
    app.currentEditingInstTags = ['P2','P3'];
    app.data = {inventory:[]};
    app.renderModalInstTags();
    assert.match(elements.Modal_Linked_Tags.innerHTML, /復原關聯，P1/);
    app.currentEditingInstTags.push('P1');
    app.renderModalInstTags();
    assert.deepEqual([...app.currentEditingInstTags], ['P1','P2','P3']);
    assert.deepEqual(app.editingInstrument.Linked_Property_IDs, ['P1','P2']);
});

test('報帳查詢使用俗稱、登記名稱、型號和產編，未關聯項目仍可查', () => {
    const linked = {Property_ID:'P1',Name:'光學膜厚系統',Model:'T-10'};
    const extra = {Property_ID:'P2',Name:'幫浦'};
    const {properties, owners} = assetIndex([linked,extra,{Property_ID:'_SETTINGS_'}],
        [{Name:'薄膜機',Instrument_ID:'I1',Linked_Property_IDs:['P1']}]);
    assert.equal(properties.size,2);
    for (const query of ['薄膜機','薄膜 t-10','P1','光學膜厚','i1']) {
        assert.equal(matchesAsset(linked,owners.get('P1'),query),true);
    }
    assert.equal(matchesAsset(extra,[],'幫浦'),true);
    assert.equal(matchesAsset(extra,[],'薄膜機'),false);
});

test('儲存進度、填日期結案、撤銷日期及舊紀錄缺日期', async () => {
    const fields = Object.entries({Log_ID:'L1',Log_Instrument_ID:'I1',Problem_Desc:'異常',
        Date_Reported:'2026-12-01',Date_Resolved:'',Solution:'已聯絡廠商',Urgency:'2'})
        .map(([id,value]) => ({id,value}));
    const written = [];
    const controls = {};
    const context = {document:{
        getElementById: id => fields.find(field => field.id === id) || (controls[id] ??= {}),
        querySelector: () => ({}),querySelectorAll: () => fields
    },db:{},doc:()=>({}),confirm:()=>true,alert:msg=>{throw Error(msg)},
    runTransaction: (_db,fn) => fn({get:()=>({exists:()=>true,data:()=>app.editingLog}),
        set:(_ref,payload)=>written.push(payload)})};
    const app = loadModule('logs.js','logsModule',context);
    Object.assign(app,{currentRole:'Admin',data:{instruments:[{Instrument_ID:'I1'}]},editingLog:{Status:'Open',Urgency:2},
        formatDateForInput:()=> '2026-12-13',closeModal(){},showNotification(){}});
    await app.saveLog();
    assert.equal(written[0].Status,'Open');
    assert.equal(written[0].Urgency,2);
    app.toggleResolutionDate();
    assert.equal(controls['btn-save-l'].textContent,'儲存並結案');
    await app.saveLog();
    assert.equal(written[1].Status,'Closed');
    assert.equal(written[1].Date_Resolved,'2026-12-13');
    app.toggleResolutionDate();
    await app.saveLog();
    assert.equal(written[2].Status,'Open');
    app.editingLog={Status:'Closed'};
    app.keepUndatedClosure=true;
    await app.saveLog();
    assert.equal(written[3].Status,'Closed');
    assert.equal(written[3].Date_Resolved,'');
    app.toggleResolutionDate();
    assert.equal(controls['btn-save-l'].textContent,'重新開案');
});
