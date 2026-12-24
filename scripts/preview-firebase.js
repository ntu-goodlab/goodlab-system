// No Firebase imports: this preview cannot contact Auth or Firestore.
import { getDutyWeekId } from '../src/duty-schedule.js';
import { shiftDutyDateKey } from '../src/duty-history.js';
import { DUTY_CLEANING_TASKS, DUTY_SUPPLY_ITEMS } from '../src/constants.js';
import { dutyRotationRoster } from '../src/duty-rotation.js';
import { assistanceWindow } from '../src/duty-assistance-state.js';
import {previewKey} from '../src/server-preview-flow.js';
const isAdmin = new URLSearchParams(location.search).get('role') === 'admin';
const isUnbound = new URLSearchParams(location.search).get('role') === 'guest';
const legacyAdmin = new URLSearchParams(location.search).get('legacyAdmin') === '1';
const serverTest = new URLSearchParams(location.search).get('role') === 'server-test'
    || (location.pathname.endsWith('/server.html') && !new URLSearchParams(location.search).has('role'));
const multiStudent = import.meta.env.VITE_MULTI177 === true
    ? ({lin:'multi-lin',chen:'multi-chen'})[new URLSearchParams(location.search).get('role')] : null;
const uid = multiStudent || (serverTest ? 'preview-labtest' : isUnbound ? 'preview-unbound' : isAdmin ? 'preview-admin' : new URLSearchParams(location.search).get('role') === 'helper' ? 'preview-second' : 'preview-user');
const approvedPreview = import.meta.env.VITE_ACCESS_MODEL === 'approved';
const user = { uid, displayName: '預覽成員', email: `${uid}@example.test`, emailVerified: true,
    getIdTokenResult: async () => ({ claims: { email: `${uid}@example.test`, email_verified: true }, signInProvider: 'google.com' }) };
const members = [
    { Student_ID: 'preview-a', Name_Ch: '林同學', Role: 'User', Status: 'Active', Degree: 'Master',
        Enrollment_Date: '2025-09-01', Department: '電機工程學系', Email: 'student@example.test',
        Google_UID: 'preview-user', Google_Email: 'preview-user@example.test', Google_Display_Name: '預覽成員' },
    { Student_ID: 'preview-b', Name_Ch: '陳同學', Role: 'User', Status: 'Active', Degree: 'Master', Enrollment_Date: '2025-09-01', Google_UID: 'preview-second', Google_Email: 'preview-second@example.test', Email: 'second@example.test' },
    { Student_ID: 'preview-admin-a', Name_Ch: '管理員', Role: 'Admin', Status: 'Active', Degree: 'PhD',
        Google_UID: 'preview-admin', Google_Email: 'preview-admin@example.test', Google_Display_Name: '預覽成員' }
];
const week = getDutyWeekId();
const fixtures = {
    members,
    admins: isAdmin ? [legacyAdmin ? { _id: uid } : { _id: uid, student_id: 'preview-admin-a' }] : [],
    inventory: [{ Property_ID: '_SETTINGS_', IsOpen: false },
        { Property_ID: 'P001-A01-00', Name: '光學式膜厚分析系統', Location: '量測區', Personal_Remark: '靠窗第二張桌子', Status: 'Pending', Brand: 'Demo', Model: 'T-100' },
        { Property_ID: 'P002-A01-00', Name: '真空幫浦', Location: '機房', Status: 'Checked', Checked_By: 'preview-user', Checked_By_Student_ID: 'preview-a' }],
    instruments: [{ Instrument_ID: 'I001', Name: '薄膜厚度量測儀', Location: '量測區', Is_Active: true,
        Manager_ID: 'preview-a', Vendor_Info: '示範廠商，請聯絡設備負責人', Manual_Link: 'http://127.0.0.1:8091/scripts/preview-manual.html', Linked_Property_IDs: ['P001-A01-00'] }],
    duty_records: [{ _id: week, week_start: week, scheduled_to: 'preview-a', assigned_to: 'preview-a',
        assignment_source: 'auto', status: 'pending', submitted: false, note: '',
        cleaning: Object.fromEntries(DUTY_CLEANING_TASKS.map((item, index) => [item.id, index < 3])),
        supplies: Object.fromEntries(DUTY_SUPPLY_ITEMS.map((item, index) => [item.id, index < 10 ? 'sufficient' : null])) }],
    bulletins: [{ _id: 'meeting', kind: 'meeting', title: '本學期 Meeting', schedule: '每週三 14:00–16:00', location: '討論室', published: true },
        { _id: 'notice-1', kind: 'announcement', title: '共用設備使用提醒', content: '使用完畢請清潔桌面，若設備異常請聯絡負責人。', published: true, priority: 'normal' },
        { _id: 'notice-3', title: shiftDutyDateKey(week, 90).replaceAll('-', '') + ' 電機一館停電', content:'系館設備保養', expires_on: shiftDutyDateKey(week, 90), published:true }],
    routines: [{ _id: 'routine-1', name: '確認下週 Meeting 資料', description: '請將簡報放到共用資料夾。', next_due: shiftDutyDateKey(week, 6), category: '例行工作', interval_value: 1, interval_unit: 'month', visible_to_users: true },
        { _id: 'routine-2', name: '實驗室聚餐', next_due: shiftDutyDateKey(week, 12), category: '活動', schedule_type: 'one_time', visible_to_users: true },
        { _id: 'routine-3', name: '確認報帳清單', next_due: shiftDutyDateKey(week, 16), category: '行政', schedule_type: 'one_time', visible_to_users: false }],
    accounting: [{ Txn_ID: 'A001', Type: 'Income', Amount: 12000, Payer: 'Fund', Fund_Source: 'Bank', Date: week, Description: '期初餘額' },
        { Txn_ID:'A002', Type:'Lab', Amount:-1280, Payer:'preview-a', Date:week, Description:'真空幫浦耗材' },
        { Txn_ID:'A003', Type:'School', Amount:-780, Payer:'preview-b', Date:'2024-01-29T16:00:00.000Z', Description:'訊號線與轉接頭' }],
    logs: [
        { Log_ID: 'L001', Use_State: 'stopped', Instrument_ID: 'I001', Problem_Desc: '示範：量測讀值不穩定，已暫停使用', Solution: '等待廠商檢查訊號線', Owner_ID: 'preview-a', Status: 'Open', Urgency: 3, Date_Reported: week },
        { Log_ID: 'L002', Instrument_ID: '區域環境', Problem_Desc: '示範：需請廠商確認量測區新增獨立電路的配置，預計安裝在純水設備旁。施工前請先與設備負責人確認動線及停機時間。', Solution: '', Owner_ID: 'preview-admin-a', Status: 'Open', Urgency: 2, Date_Reported: shiftDutyDateKey(week, -2), Updated_At: week },
        { Log_ID: 'L003', Use_State: 'stopped', Instrument_ID: 'I001', Problem_Desc: '示範：開機後出現異常聲響，請暫停使用並張貼告示。', Solution: '已聯絡廠商，等待安排到場檢查。\n檢修期間請使用其他設備。', Owner_ID: 'preview-b', Status: 'Open', Urgency: 5, Date_Reported: shiftDutyDateKey(week, -5) },
        { Log_ID: 'L004', Instrument_ID: '區域環境', Problem_Desc: '示範：回收區照明故障', Solution: '已更換燈管並確認照明正常。', Owner_ID: 'preview-a', Status: 'Closed', Urgency: 1, Date_Reported: '2026-08-28', Date_Resolved: '2026-08-29' }
    ],
    projects: [
        { _id: 'project-a', name: '薄膜材料研究（示範）', project_number: 'DEMO-01', project_code: 'A01', start_month: '2026-08', end_month: '2027-07', status: 'active', color_key: 'blue', semester_budgets: { '115-1': { available: 90000 } } },
        { _id: 'project-b', name: '設備維護計畫（示範）', project_number: 'DEMO-02', project_code: 'B02', start_month: '2026-08', end_month: '2027-01', status: 'active', color_key: 'teal', semester_budgets: { '115-1': { available: 10000 } } },
        { _id: 'project-c', name: '產學合作研究（示範）', project_number: 'DEMO-03', project_code: 'C03', start_month: '2026-08', end_month: '2027-07', status: 'active', color_key: 'amber' },
        { _id: 'project-d', name: '跨領域材料分析（示範）', project_number: 'DEMO-04', project_code: 'D04', start_month: '2026-08', end_month: '2027-07', status: 'active', color_key: 'violet' }
    ],
    employments: [
        { _id: 'employment-a', student_id: 'preview-a', project_id: 'project-a', declared_start_month: '2026-08', declared_end_month: '2027-01', average_start_month: '2026-08', average_end_month: '2027-01', base_monthly_amount: 8000, month_overrides: { '2026-09': { amount: 0, reason: '示範停聘一個月' } }, schema_version: 2 },
        { _id: 'employment-b', student_id: 'preview-b', project_id: 'project-a', declared_start_month: '2026-08', declared_end_month: '2027-01', average_start_month: '2026-08', average_end_month: '2027-01', base_monthly_amount: 10000, month_overrides: {}, schema_version: 2 },
        { _id: 'employment-c', student_id: 'preview-a', project_id: 'project-b', declared_start_month: '2026-10', declared_end_month: '2027-01', average_start_month: '2026-08', average_end_month: '2027-01', base_monthly_amount: 4000, month_overrides: {}, schema_version: 2 },
        { _id: 'employment-d', student_id: 'preview-a', project_id: 'project-c', declared_start_month: '2026-09', declared_end_month: '2027-01', average_start_month: '2026-09', average_end_month: '2027-01', base_monthly_amount: 6000, month_overrides: {}, schema_version: 2, remark: '示範：期末確認續聘' },
        { _id: 'employment-e', student_id: 'preview-a', project_id: 'project-d', declared_start_month: '2026-11', declared_end_month: '2027-01', average_start_month: '2026-11', average_end_month: '2027-01', base_monthly_amount: 7000, month_overrides: {}, schema_version: 2 }
    ]
};
const dutyState = new URLSearchParams(location.search).get('dutyState');
if (['carryover', 'completed'].includes(dutyState)) {
    const previousWeek = shiftDutyDateKey(week, -7);
    fixtures.duty_records = [{ _id: previousWeek, week_start: previousWeek,
        assigned_to: 'preview-b', scheduled_to: 'preview-b', assignment_source: 'auto',
        status: dutyState === 'completed' ? 'submitted' : 'pending', submitted: dutyState === 'completed', cleaning: {}, supplies: {}, note: '示範：上週輪值紀錄' }];
}
if (new URLSearchParams(location.search).get('empty') === '1') { fixtures.projects = []; fixtures.employments = []; }
// Opt-in long history to exercise pagination without connecting to a real ledger.
if (new URLSearchParams(location.search).get('history') === '1') {
    Object.assign(fixtures.accounting[0], { Amount:74000, Date:shiftDutyDateKey(week, -1440) });
    const purchases = ['光學平台零件', '標籤紙與列印耗材', '真空管路維修', '氮氣鋼瓶', '無塵手套', '移液器校正', '探針台維修', '電源供應器', '防靜電耗材'];
    for (let i = 1; i <= 69; i++) {
        const date = shiftDutyDateKey(week, -i * 20);
        fixtures.accounting.push(i === 69 ? {
            Txn_ID:'A-H69', Type:'Withdraw', Date:date, Description:'提領零用金', Payer:'Fund', Amount:25000
        } : {
            Txn_ID: 'A-H' + i, Date: date, Type: i % 3 ? 'School' : 'Lab',
            Description: purchases[i % purchases.length], Payer: i % 4 ? 'preview-a' : 'preview-b',
            Amount: -[480, 360, 1250, 700, 60, 840, 980, 1290, 300][i % purchases.length],
            Payback_Date: i % 5 ? shiftDutyDateKey(date, 7) : '',
            Recharge_Date: i % 3 && i % 4 ? shiftDutyDateKey(date, 10) : '',
            Payback_Method: i % 2 ? 'Cash' : 'Bank'
        });
        fixtures.logs.push({ Log_ID:'H' + i, Date_Reported:date, Date_Resolved:shiftDutyDateKey(date, 3),
            Status:'Closed', Instrument_ID:'區域環境', Problem_Desc: '例行檢修 ' + i, Solution:'已完成檢查', Owner_ID:'preview-a' });
    }
}
if (approvedPreview) {
    {
        members.push({Student_ID:'preview-test177', Name_Ch:'測試同學', Google_UID:'preview-labtest',
            Google_Email:'preview-labtest@example.test', Role:'User', Status:'Active', Degree:'Master'});
        const at = new Date().toISOString();
        const sample=new URLSearchParams(location.search).get('sample');
        const seconds=sample==='missing'?1860:sample==='late'?720:0;
        const sampleAt=new Date(Date.now()-seconds*1000).toISOString();
        fixtures.server_summary = [{ _id:'177', at:sampleAt, cpu:63.7, ram:41.2, totalMiB:262144 }];
        fixtures.server_private = [{ _id:'177', at:sampleAt, report:JSON.stringify({
            audit:'ok', skipped:2,
            rdp:[{account:'labtest177',active:true},{account:'lab02',active:false},{account:'auo1',active:true}],
            users:[{account:'labtest177', cpu:42.1, mib:32256},{account:'lab02',cpu:14.4,mib:8650},{account:'auo1',cpu:4.2,mib:2120}],
            alerts:[{account:'labtest177',type:'failures',count:6}],
            logins:[{account:'labtest177',at,count:2}]
        }) }];
        const gib=2**30;
        fixtures.server_storage=[{_id:'177',at,report:JSON.stringify({
            volumes:[{drive:'C:',total:512*gib,free:41*gib},{drive:'E:',total:8192*gib,free:3660*gib}],
            users:[{account:'labtest177',label:'測試同學',drive:'E:',used:723*gib,skipped:0},
                {account:'labtest177',label:'測試同學',drive:'C:',used:17*gib,skipped:0},
                {account:'lab02',label:'陳同學',drive:'C:',used:113*gib,skipped:2},
                {account:'auo1',drive:'E:',used:280*gib,skipped:0}]
        })}];
        fixtures.server_names=[{_id:'preview-labtest',account:'labtest177'},{_id:'preview-second',account:'lab02'}];
        fixtures.server_usage=[
            {_id:'177',at:sampleAt,rows:JSON.stringify([{label:'測試同學',cpu:42.1,mib:32256},{label:'陳同學',cpu:14.4,mib:8650},{label:'auo1',cpu:4.2,mib:2120}])},
            {_id:'next',at,rows:JSON.stringify([{label:'測試同學',cpu:12.7,mib:9318}])}];
        fixtures.server_hosts=[{_id:'177',label:'伺服器 177',enabled:true},
            {_id:'next',label:'新主機（模擬）',enabled:true},{_id:'176',label:'伺服器 176',enabled:false}];
        fixtures.server_summary.push({_id:'next', at, cpu:16.8, ram:27.2, totalMiB:131072});
        fixtures.server_private.push({_id:'next',at,report:JSON.stringify({
            audit:'ok',rdp:[{account:'labtest177',active:false}],users:[{account:'labtest177',cpu:12.7,mib:9318}],alerts:[],logins:[],minutes:10
        })});
        fixtures['server_hosts/177/links'] = [{_id:'preview-labtest',student:'preview-test177',account:'labtest177'},
            {_id:'preview-second',student:'preview-b',account:'lab02'}];
        fixtures['server_hosts/next/links'] = [{_id:'preview-labtest',student:'preview-test177',account:'labtest177'}];
        try {
            const book=JSON.parse(sessionStorage.getItem(previewKey)||'{}');
            if(book.name)fixtures.server_names.push({_id:'preview-user',account:book.name});
            for (const h of ['177','next']) {
                if(book[h]==='linked')fixtures['server_hosts/'+h+'/links'].push({_id:'preview-user',student:'preview-a',account:book.name});
                const base='server_hosts/'+h+'/';
                fixtures[base+'aliases'] = fixtures[base+'links'].map(x=>({_id:x.account,uid:x._id}));
                const saved = sessionStorage.getItem('goodlab-fake-'+base+'vault/'+uid);
                fixtures[base+'vault'] = saved ? [JSON.parse(saved)] : [];
            }
        } catch {
            // The in-memory fixtures remain usable when browser storage is restricted.
            document.addEventListener('DOMContentLoaded', () => {
                document.getElementById('demo')?.append('　瀏覽器未開放分頁儲存，請改用本機預覽網址。');
            });
        }
    }
    members.push({ Student_ID: 'preview-new', Name_Ch: '待開通同學', Name_En: '', Role: 'User',
        Status: 'Active', Degree: 'Master', Enrollment_Date: week, Google_UID: null });
    // Local-only layout fixture for the duty invitation dialog.
    if (new URLSearchParams(location.search).get('dutyState') === 'roster') {
        for (const [i, name] of ['林思妤','吳品安','林宇辰','陳彥廷','李佳蓉','王柏翰','張庭瑜','黃子晴','林宇辰'].entries()) {
            members.push({Student_ID:'r1599910'+i, Name_Ch:name, Role:'User', Status:'Active',
                Degree:'Master', Enrollment_Date:week, Google_UID:'preview-roster-'+i});
        }
    }
    if (import.meta.env.VITE_MULTI177 === true) {
        for (const [Google_UID,Student_ID,Name_Ch] of [['multi-lin','r15999001','林同學'],['multi-chen','r15999002','陳同學']]) {
            members.push({Student_ID,Name_Ch,Google_UID,Google_Email:Google_UID+'@example.test',
                Role:'User',Status:'Active',Degree:'Master',Enrollment_Date:'2025-09-01'});
        }
    }
    fixtures.member_access = members.filter(m => m.Google_UID).map(m => ({ _id: m.Google_UID,
        student_id: m.Student_ID, email: m.Google_Email || `${m.Google_UID}@example.test`, role: m.Role, approved_at: '2026-01-01T00:00:00.000Z' }));
    fixtures.member_directory = members.map(m => ({ Student_ID: m.Student_ID, Name_Ch: m.Name_Ch,
        Name_En: m.Name_En || '', Degree: m.Degree, Status: m.Status, Role: m.Role, Enrollment_Date: m.Enrollment_Date || '',
        duty_access_at: m.Google_UID ? '2026-01-01T00:00:00.000Z' : null }));
    fixtures.access_requests = import.meta.env.VITE_ACCOUNT_LAB === true ? [] : [{ _id: 'preview-unbound', student_id: 'preview-new',
        email: 'preview-unbound@example.test', display_name: '預覽成員' }];
    if (new URLSearchParams(location.search).get('recovery') === '1') {
        const pending = members.find(m => m.Student_ID === 'preview-new');
        Object.assign(pending, { Status: 'Alumni', Leave_Date: '2025-06-30',
            Google_UID: 'preview-unbound', Google_Email: 'preview-unbound@example.test' });
    }
    fixtures.duty_assignments = fixtures.duty_records.map(r => ({ _id: r._id,
        assigned_to: r.assigned_to, scheduled_to: r.scheduled_to, assignment_source: r.assignment_source, carried_from: r.carried_from || null }));
    const anchor = fixtures.duty_records[0]._id;
    fixtures.duty_rotation = [{ _id: 'current', ...dutyRotationRoster(members), week: anchor,
        week_start_at: new Date(assistanceWindow(anchor).start).toISOString() }];
    fixtures.duty_events = [{ _id: 'preview-admin-event', week: anchor, kind: 'admin', at: new Date().toISOString(),
        to_student: 'preview-b', to_name: '陳同學', reason: '示範管理員調整排班' }];
}
export const db = {}, auth = import.meta.env.VITE_MULTI177 === true ? {currentUser:user} : {}, provider = {};
export const collection = (_db, path) => ({ path });
export const doc = (_db, ...parts) => ({ path: parts.join('/'), isDoc: true });
export const where = (field, op, value) => ({ field, op, value });
export const query = (source, ...filters) => ({ ...source, filters });
const refreshers = new Set();
// Optional shared fake-data session for two-window UI checks; never Firebase.
const previewSession = new URLSearchParams(location.search).get('session');
const shared = approvedPreview && previewSession ? new BroadcastChannel('goodlab-fixtures-' + previewSession) : null;
shared?.addEventListener('message', event => {
    if (event.data?.kind === 'request') shared.postMessage({ kind: 'state', fixtures });
    if (event.data?.kind === 'state') { Object.assign(fixtures, event.data.fixtures); [...refreshers].forEach(refresh => refresh()); }
});
shared?.postMessage({ kind: 'request' });
document.addEventListener('click', event => {
    if (event.target.id === 'preview-inventory-toggle') {
        fixtures.inventory[0].IsOpen = !fixtures.inventory[0].IsOpen;
        event.target.textContent = fixtures.inventory[0].IsOpen ? '關閉盤點（預覽）' : '開啟盤點（預覽）';
        [...refreshers].forEach(refresh => refresh());
    }
    if (event.target.id === 'preview-refresh') [...refreshers].forEach(refresh => refresh());
});
function fixturePath(ref) {
    const index=ref.path.lastIndexOf('/');
    return ref.isDoc ? [ref.path.slice(0,index),ref.path.slice(index+1)] : [ref.path];
}
export function onSnapshot(source, optionsOrNext, maybeNext) {
    const next = typeof optionsOrNext === 'function' ? optionsOrNext : maybeNext;
    let live = true;
    const refresh = () => {
        if (!live) return;
        const [name, id] = fixturePath(source);
        let rows = fixtures[name] || [];
        if (source.filters) rows = rows.filter(row => source.filters.every(filter => row[filter.field] === filter.value));
        const snapshots = rows.map(row => ({ id: row._id || row.Student_ID || row.Property_ID || row.Instrument_ID || row.Txn_ID,
            data: () => ({ ...row }), exists: () => true, metadata: { fromCache: false } }));
        next(source.isDoc ? snapshots.find(item => item.id === id) || { exists: () => false, data: () => undefined, metadata: { fromCache: false } } : { docs: snapshots, metadata: { fromCache: false, hasPendingWrites: false } });
    };
    refreshers.add(refresh);
    queueMicrotask(refresh);
    return () => { live = false; refreshers.delete(refresh); };
}
export const onAuthStateChanged = (_auth, next) => { queueMicrotask(() => next(user)); return () => {}; };
const denyWrite = async () => { throw new Error('這是本地假資料預覽，儲存功能停用。'); };
const fixtureId = row => row._id || row.Student_ID || row.Property_ID || row.Txn_ID || row.Log_ID || row.Instrument_ID;
function readFixture(ref) {
    const [name, id] = fixturePath(ref);
    const data = fixtures[name]?.find(row => fixtureId(row) === id);
    return { ref, id, exists: () => Boolean(data), data: () => data ? structuredClone(data) : undefined };
}
function applyFixtureWrite(kind, ref, payload, options) {
    const [name, id] = fixturePath(ref);
    if (name.endsWith('/vault')) {
        if (kind === 'delete') sessionStorage.removeItem('goodlab-fake-' + ref.path);
        else sessionStorage.setItem('goodlab-fake-' + ref.path, JSON.stringify({...payload,_id:id}));
    }
    fixtures[name] ??= [];
    const index = fixtures[name].findIndex(row => fixtureId(row) === id);
    if (kind === 'delete') { if (index >= 0) fixtures[name].splice(index, 1); return; }
    const result = structuredClone(kind === 'update' || options?.merge ? fixtures[name][index] || {} : {});
    for (const [key, value] of Object.entries(payload)) {
        const keys = key.split('.'); let target = result;
        for (const part of keys.slice(0, -1)) target = target[part] ??= {};
        target[keys.at(-1)] = value;
    }
    result._id = id;
    if (index >= 0) fixtures[name][index] = result; else fixtures[name].push(result);
}
// This in-memory preview is for UI checks only; real authorization is tested in the emulator.
export async function runTransaction(_db, callback) {
    if (!approvedPreview) return denyWrite();
    const writes = [];
    const result = await callback({ get: async ref => readFixture(ref),
        set: (...args) => writes.push(['set', ...args]), update: (...args) => writes.push(['update', ...args]),
        delete: ref => writes.push(['delete', ref]) });
    writes.forEach(args => applyFixtureWrite(...args));
    shared?.postMessage({ kind: 'state', fixtures });
    queueMicrotask(() => [...refreshers].forEach(refresh => refresh()));
    return result;
}
export const getDoc = async ref => approvedPreview ? readFixture(ref) : denyWrite();
export const getDocFromServer = getDoc;
export const setDoc = (ref, value, options) => runTransaction(db, async tx => tx.set(ref, value, options));
export const updateDoc = (ref, value) => runTransaction(db, async tx => tx.update(ref, value));
export const deleteDoc = ref => runTransaction(db, async tx => tx.delete(ref));
export const signInWithPopup = denyWrite, signOut = denyWrite;
export const serverTimestamp = () => new Date().toISOString();
export const Timestamp = { fromMillis: millis => new Date(millis).toISOString() };
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: denyWrite });
export const arrayUnion = (...items) => items;
export const deleteField = () => 'preview-delete-field';
