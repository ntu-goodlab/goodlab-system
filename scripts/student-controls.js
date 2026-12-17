// Included only in the demo bundle, alongside the fixture adapter.
const demoKeys=['members','member_access','member_directory','access_requests','duty_records','duty_assignments','duty_requests','duty_events','duty_rotation','inventory','logs','instruments'];
const savedDemo=JSON.parse(sessionStorage.getItem('gd-data')||'null');
if(savedDemo?.week===week){
    for(const k of demoKeys) if(savedDemo[k]) fixtures[k]=savedDemo[k];
}else{
    fixtures.access_requests=[];
    fixtures.duty_events=[];
    // Only the two switchable student accounts participate in demo rotation.
    for (const person of fixtures.member_directory) {
        if (!['r15999001','preview-b'].includes(person.Student_ID)) person.duty_access_at=null;
    }
    const lastWeek=shiftDutyDateKey(week,-7);
    fixtures.duty_records.push({_id:lastWeek,week_start:lastWeek,status:'submitted',submitted:true,
        assigned_to:'preview-b',scheduled_to:'preview-b',submitted_at:week,cleaning:{},supplies:{},note:'已補充無塵紙'});
    fixtures.inventory[0].IsOpen=sessionStorage.getItem('gd-skip')==='inventory';
    if(!sessionStorage.getItem('gd-skip')){
        const lin=members.find(m=>m.Google_UID==='preview-user');
        Object.assign(lin,{Google_UID:null,Google_Email:'',Google_Display_Name:''});
        fixtures.member_access=fixtures.member_access.filter(a=>a._id!=='preview-user');
        fixtures.member_directory.find(m=>m.Student_ID===lin.Student_ID).duty_access_at=null;
    }
    persistDemo();
}
function persistDemo(){
    const state={week};
    for(const k of demoKeys)state[k]=fixtures[k];
    sessionStorage.setItem('gd-data',JSON.stringify(state));
    queueMicrotask(updateDemo);
}
function go(role,tab){
    sessionStorage.setItem('gd-role',role);
    history.replaceState(null,'','#/'+tab);
    location.reload();
}
function restartDemo(scene){
    for(const k of ['gd-role','gd-data','gd-skip'])sessionStorage.removeItem(k);
    if(scene==='new')return go('out','welcome');
    sessionStorage.setItem('gd-skip',scene);
    go('student',({member:'overview',duty:'duty',papers:'members',inventory:'inventory'})[scene]||'overview');
}
const bar=document.createElement('aside');
bar.id='gd-bar';
bar.setAttribute('aria-label','示範控制列');
bar.innerHTML=`<button id="gd-toggle" aria-expanded="true" title="收合或展開示範控制列">示範</button>
<span id="gd-who"></span><span id="gd-hint"></span>
<button id="gd-helper">切換陳同學</button><button id="gd-switch"></button><button id="gd-menu">重設情境</button><button id="gd-fold" title="收合為示範標記">收合</button><button id="gd-exit">退出</button>`;
const chooser=document.createElement('dialog');
chooser.id='gd-chooser';
chooser.innerHTML=`<form method="dialog"><h2>從哪裡開始示範？</h2>
<p>選取後會重設進度。論文來自公開書目，其餘為假資料，請勿輸入真實帳密。</p>
<button value="new"><b>第一次登入</b><span>模擬 Google 登入，輸入學號 r15999001</span></button>
<button value="member"><b>一般成員</b><span>從總覽查看值日、維修、儀器與成員</span></button>
<button value="papers"><b>歷屆論文</b><span>依作者、學位、年份或題名查找公開書目</span></button>
<button value="duty"><b>值日與代做</b><span>林同學勾選清單或邀請陳同學，切換本人接受</span></button>
<button value="inventory"><b>年度盤點</b><span>模擬開放盤點，確認位置與備註</span></button>
<button value="">取消</button></form>`;
const picker=document.createElement('dialog');
picker.id='gd-login';
picker.innerHTML=`<form method="dialog"><h2>選擇示範帳號</h2><p>模擬 Google 登入，不會連線到 Google。</p><button value="student"><b>林同學</b><span>lin@example.test　·　r15999001</span></button><button value="">取消</button></form>`;
document.body.prepend(bar,chooser,picker);
for(const dialog of [chooser,picker]) {
    for(const button of dialog.querySelectorAll('button')){
        button.type='button';
        button.onclick=()=>dialog.close(button.value);
    }
}
const byDemoId=id=>document.getElementById('gd-'+id);
byDemoId('exit').hidden=window.parent===window;
byDemoId('exit').onclick=()=>parent.postMessage({type:'demo-exit'},'*');
document.addEventListener('DOMContentLoaded',()=>queueMicrotask(()=>{
    if(sessionStorage.getItem('gd-skip')==='papers'&&location.hash==='#/members'&&!isAdmin){
        window.app.showPapers(true);
    }
    if(!sessionStorage.getItem('gd-role'))chooser.showModal();
}));
function showLogin(){picker.returnValue='';picker.showModal();}
picker.onclose=()=>{if(picker.returnValue==='student')go('student','overview');};
chooser.onclose=()=>{if(chooser.returnValue)restartDemo(chooser.returnValue);};
byDemoId('menu').onclick=()=>{chooser.returnValue='';chooser.showModal();};
function foldDemo(folded){
    document.body.classList.toggle('gd-folded',folded);
    sessionStorage.setItem('gd-fold',folded?'1':'0');
    byDemoId('toggle').setAttribute('aria-expanded',String(!folded));
}
byDemoId('toggle').onclick=()=>foldDemo(!document.body.classList.contains('gd-folded'));
byDemoId('fold').onclick=()=>foldDemo(true);
foldDemo(sessionStorage.getItem('gd-fold')==='1');
function updateDemo(){
    const ready=fixtures.member_access.some(a=>a._id==='preview-user');
    const pending=fixtures.access_requests.find(a=>a._id==='preview-user' && !a.return_reason);
    const helper=demoRole==='helper';
    const takeBack=fixtures.duty_requests?.some(r=>r.status==='pending'&&r.to_student==='r15999001');
    const invited=fixtures.duty_requests?.some(r=>r.status==='pending'&&r.to_student==='preview-b');
    const other=byDemoId('helper');
    other.hidden=!user||!ready||isAdmin;
    other.textContent=helper?(takeBack?'林同學回覆':'回到林同學'):invited?'陳同學回覆':'切換陳同學';
    other.onclick=()=>go(helper?'student':'helper','duty');
    byDemoId('who').textContent=isAdmin?'管理員':!user?'未登入':helper?'陳同學':ready?'林同學':'林同學 · 未開通';
    const change=byDemoId('switch');
    change.textContent=isAdmin?'回到林同學':pending?'審核開通':'管理員';
    change.hidden=!user||helper;
    change.onclick=()=>{
        go(isAdmin?'student':'admin',isAdmin?'overview':'members');
    };
    byDemoId('hint').textContent=!user?'點 Google 登入 · 示範學號 r15999001':pending?.student_id&&pending.student_id!=='r15999001'?'學號不符，請更新為 r15999001':!ready?
        (pending?(isAdmin?'核對林同學的申請':'等待核准，可切換管理員'):'示範學號 r15999001'):
        takeBack?'林同學有待回覆的接回邀請':invited?'陳同學有待回覆的邀請':isAdmin?'可切回學生檢查結果':'示範資料不會寫入正式站';
}
updateDemo();
// Keep fake telemetry fresh during long recordings.

document.addEventListener('click',e=>{
    const a=e.target.closest('a[href]');
    if(a?.getAttribute('href').startsWith('#/')){
        e.preventDefault();
        window.app.switchTab(a.getAttribute('href').slice(2));
        return;
    }
    if(a?.target==='_blank'&&a.relList.contains('noopener')&&/^https:\/\/(tdr\.lib\.ntu\.edu\.tw|ntu\.primo\.exlibrisgroup\.com|hdl\.handle\.net|tw-labook\.pages\.dev|data\.gov\.tw)\//.test(a.href))return;
    if(a&&!a.getAttribute('href').startsWith('#')){
        e.preventDefault();
        window.app.showNotification('示範版不會開啟外部連結。','info');
    }
},true);
