import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, noticeDate } from '../src/overview-board.js';
import { renderBoard } from '../src/board-ui.js';

const today = '2026-12-21';
const routine = { _id:'r', name:'聚餐', next_due:'2026-12-28', visible_to_users:true, notes:'不顯示的備註' };
const notice = { _id:'n', title:'一般公告', published:true };
const linked = { ...notice, title:'聚餐', routine_id:'r', content:'請回覆人數' };

test('台北跨年含當日、第 30 天，排除逾期、完成、未排期與第 31 天', () => {
    const routines = ['2027-01-21', '2027-01-20', today, '2026-12-20', null, '2026-12-32']
        .map((next_due,i)=>({...routine,_id:String(i),next_due})).concat({...routine,completed:true});
    for (const admin of [true,false]) {
        assert.deepEqual(buildBoard({routines},admin,today).entries.map(e=>e.date), [today,'2027-01-20']);
    }
});

test('舊停電標題日期自動接軌，置頂不越過排程，一般下架與活動日期分開', () => {
    const outage = {...notice,title:'20270801 電機一館停電',expires_on:'2027-08-01',pinned:true};
    const bulletins = [outage];
    assert.equal(noticeDate(outage),'2027-08-01');
    assert.equal(noticeDate({...outage,event_on:null}),'');
    assert.equal(noticeDate({title:'20270229 不存在'}),'');
    for (const [when, count] of [['2027-07-01',0],['2027-07-02',1],['2027-08-01',1],['2027-08-02',0]]) {
        assert.equal(buildBoard({bulletins},false,when).entries.length,count);
    }
    const items = [{...notice,expires_on:'2027-08-01'}, {...notice,event_on:'2027-02-01'},
        {...notice,expires_on:'2026-12-20'}, {...notice,kind:'meeting'}, {...notice,published:false}];
    const result = buildBoard({bulletins:items},true,today);
    assert.deepEqual(result.entries.map(e=>e.notices[0]),[items[3],items[0]]);
    assert.equal(result.archive.length,5);
});

test('相同連結的多則公告整合，日期隨週期更新，無連結即使同名仍分開', () => {
    const bulletins = [linked,{...linked,_id:'n2',title:'地點'}, {...notice,title:'聚餐'}];
    for (const admin of [false,true]) {
        const {entries} = buildBoard({routines:[routine],bulletins},admin,today);
        assert.equal(entries.length,2);
        assert.equal(entries[1].notices.length,2);
        for (const routines of [[],[{...routine,next_due:'2027-05-01'}],[{...routine,completed:true}]]) {
            assert.equal(buildBoard({routines,bulletins},admin,today).entries.length,1);
        }
    }
});

test('無權限、讀取失敗、隱藏及草稿都不洩漏到公開區塊，網址與文字轉義', () => {
    const states = {public_bulletins:'loaded',public_routines:'loaded'};
    const data = {routines:[{...routine,visible_to_users:false}], bulletins:[linked,{...notice,published:false},
        {...notice, title:'<img>',link_url:'javascript:alert(1)'}]};
    const html = renderBoard(data,states,false,today);
    assert.doesNotMatch(html,/聚餐|請回覆人數|一般公告|備註|javascript|<img>|編輯/);
    assert.match(html,/&lt;img&gt;/);
    data.routines=[routine];
    const failure = renderBoard(data,{...states,public_routines:'error'},false,today);
    assert.match(failure,/行事讀取失敗/);
    assert.doesNotMatch(failure,/聚餐|請回覆人數/);
    const merged = renderBoard(data,states,false,today);
    assert.equal(merged.match(/聚餐/g)?.length,1);
    assert.match(merged,/請回覆人數/);
    assert.doesNotMatch(merged,/備註/);
});

test('每列僅一支編輯筆，新行事直接呈現說明，舊關聯保留內容但不產生額外按鈕', () => {
    const adminStates = {bulletins:'loaded',routines:'loaded'};
    const data = {routines:[{...routine,description:'請回覆 <出席> 人數'}], bulletins:[linked,{...linked,_id:'n2',content:'舊公告補充'}]};
    const html = renderBoard(data,adminStates,true,today);
    assert.equal(html.match(/class="board-edit"/g)?.length,1);
    assert.match(html,/app.openRoutineEditModal/);
    assert.doesNotMatch(html,/app.editOverviewNotice/);
    assert.match(html,/請回覆 &lt;出席&gt; 人數/);
    assert.match(html,/舊公告補充/);
    assert.doesNotMatch(html,/不顯示的備註/);
    const user = renderBoard({...data,bulletins:[]},{public_bulletins:'loaded',public_routines:'loaded'},false,today);
    assert.doesNotMatch(user,/board-edit/);
    assert.match(user,/請回覆 &lt;出席&gt; 人數/);
});
