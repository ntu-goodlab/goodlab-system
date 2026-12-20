import { diskUsage,diskSize } from './server-storage.js';
import { ramMetrics,reportAgeSeconds } from './server-health.js';

// Only use the reporter's reviewed public label. Never match a name against the private roster.
function memberIdentity(label){
 const match=/^(.{1,48}) · ([a-z0-9_][a-z0-9_.-]{0,19})$/i.exec(label);
 if(match)return {primary:match[1],secondary:match[2]};
 return {primary:label,secondary:/^auo[0-9]+$/i.test(label)?'外部帳號':''};
}

export function diskHeader({button,host,text,usageBar,time,listen,paint,stopHosts}){
 const line=text('div','','server-load disk-total'),note=text('span','','disk-sample');
 button.lastElementChild.before(line,note);
 let receivedAt,snapshot,error=false;
 function refresh(){
   line.replaceChildren(text('span','硬碟'));
   host.disk=null;
   try{
     if(error||!snapshot)throw Error();
     const age=reportAgeSeconds({summary:snapshot,receivedAt},snapshot.at);
     const data=diskUsage(snapshot.report,'all');
     const total=data.volumes.reduce((n,d)=>n+d.total,0);
     const used=total-data.volumes.reduce((n,d)=>n+d.free,0);
     if(!Number.isFinite(age)||!total)throw Error();
     const share=used*100/total;
     line.append(usageBar(share.toFixed(1)+'%',share,share>=90?'full':'disk'));
     note.textContent='硬碟 '+(age>=129600?'已過期 ':'')+time(snapshot.at).slice(5,-3)+'　·　已用 '+diskSize(used)+' / '+diskSize(total);
     host.disk={...data,total};
   }catch{
     line.append(text('span','—','usage-bar'));
     note.textContent=error?'硬碟讀取失敗':snapshot?'硬碟資料異常':'尚無硬碟資料';
   }
 }
 paint.add(refresh);refresh();
 stopHosts.push(listen(s=>{
   if(s.metadata?.hasPendingWrites)return;
   receivedAt=Date.now();snapshot=s.metadata?.fromCache?null:s.data();
   refresh();host.redraw?.();
 },()=>{error=true;refresh();host.redraw?.()}));
}

export function resources({host,admin,detail,prefs,text,usageBar,identity,usageNote,paint,stops,demo}){
 const panel=text('article','','resource-panel');
 const header=text('div','','resource-head');
 header.append(text('h3','個人資源用量'));
 const drive=document.createElement('select');
 drive.setAttribute('aria-label',host.label+' 硬碟篩選');
 drive.hidden=true;
 if(admin)header.append(drive);
 const table=text('table','','resource-grid');
 table.setAttribute('aria-label',host.label+' 個人資源用量');
 const head=table.createTHead().insertRow(),body=table.createTBody();
 const note=text('div','','resource-notes');
 const more=text('button','','resource-more');
 more.type='button';
 more.onclick=()=>{prefs.showAll=!prefs.showAll;render()};
 panel.append(header,table,more,note);
 detail.prepend(panel);
 let data,drives;
 const cols=[['cpu','CPU'],['mib','RAM']];
 if(admin)cols.push(['used','硬碟']);
 head.append(text('th','使用者'));
 for(const [key,label] of cols){
   const th=text('th',''),sort=text('button',label);
   sort.type='button';sort.title=label+' 由高到低';
   sort.onclick=()=>{prefs.sort=key;render()};
   th.scope='col';th.dataset.key=key;th.append(sort);head.append(th);
 }
 drive.onchange=()=>{prefs.drive=drive.value;render()};
 function render(){
   const rows=new Map(),notes=[];
   let disk=host.disk;
   if(admin){
     const list=disk?.volumes.map(d=>d.drive)||[];
     if(!list.includes(prefs.drive))prefs.drive='all';
     if(drives!==list.join()){
       drives=list.join();drive.hidden=list.length<2;
       drive.replaceChildren(new Option('全部硬碟','all'),...list.map(d=>new Option(d,d)));
       drive.value=prefs.drive;
     }
     if(disk){
       for(const u of disk.ranked){
         if(prefs.drive!=='all'&&!u.parts.has(prefs.drive))continue;
         const used=prefs.drive==='all'?u.used:u.parts.get(prefs.drive);
         rows.set(u.account,{account:u.account,used:u.skipped&&!used?undefined:used,skipped:u.skipped});
       }
       if(disk.unassigned)notes.push(disk.unassigned+' 個帳號沒有個人目錄');
     }
   }
   const msg=usageNote(host,data?.at);
   if(msg||!data)notes.push(msg||'等待 CPU 與 RAM 回報');
   else try{
     const report=admin?JSON.parse(data.report):data;
     const users=admin?report.users:demo&&typeof report.rows==='string'?JSON.parse(report.rows):report.rows;
     if(!Array.isArray(users))throw Error();
     for(const [i,u] of users.slice(0,100).entries()){
       if(typeof (admin?u?.account:u?.label)!=='string'||!Number.isFinite(u.cpu)||!Number.isFinite(u.mib))continue;
       const id=admin?u.account.toLowerCase():i;
       rows.set(id,{...rows.get(id),account:u.account,label:u.label,cpu:u.cpu,mib:u.mib});
     }
     if(report.skipped)notes.push(Number(report.skipped)+' 個程序未歸戶');
   }catch{notes.push('用量格式異常')}
   for(const th of head.querySelectorAll('[data-key]'))th.setAttribute('aria-sort',th.dataset.key===prefs.sort?'descending':'none');
   const value=u=>u[prefs.sort]??-1;
   const total=prefs.drive==='all'?disk?.total:disk?.volumes.find(d=>d.drive===prefs.drive)?.total;
   body.replaceChildren();
   const sorted=[...rows.values()].sort((a,b)=>value(b)-value(a)||(b.mib??-1)-(a.mib??-1));
   const limit=6;
   more.hidden=sorted.length<=limit;
   more.setAttribute('aria-expanded',String(!!prefs.showAll));
   more.textContent=prefs.showAll?'收合至前 6 名':'展開其餘 '+Math.max(0,sorted.length-limit)+' 人';
   for(const u of prefs.showAll?sorted:sorted.slice(0,limit)){
     const tr=body.insertRow(),person=text('th','');
     person.scope='row';
     const who=admin?identity(u.account):memberIdentity(u.label);
     person.append(text('b',who.primary));
     if(who.secondary)person.append(text('small',who.secondary));
     tr.append(person);
     for(const [key] of cols){
       const td=tr.insertCell(),v=u[key];
       if(v===undefined){td.textContent='—';if(key==='used'&&u.skipped)td.title='掃描不完整';continue}
       const ram=key==='mib'?ramMetrics(v,host.summary?.totalMiB):null;
       const share=ram?ram.share:key==='cpu'?v:v*100/total;
       const percent=ram?ram.percent:share>0&&share<0.1?'<0.1%':share.toFixed(1)+'%';
       td.append(usageBar(percent,share,ram?'ram':key==='cpu'?'cpu':'disk'));
       if(key!=='cpu'){
         const size=text('small',ram?ram.size:diskSize(v)+(u.skipped?' *':''));
         if(!ram&&u.skipped)size.title='掃描略過 '+u.skipped+' 項';
         td.append(size);
       }
     }
   }
   if(!rows.size&&!notes.length)notes.push('目前沒有用量資料');
   if(admin&&disk?.ranked.some(u=>u.skipped))notes.push('* 部分檔案未計入');
   if(admin&&rows.size)notes.push('硬碟每日統計，— 表示無資料');
   note.textContent=notes.join(' · ');note.hidden=!notes.length;
 }
 host.redraw=render;paint.add(render);render();
 stops.push(()=>{paint.delete(render);delete host.redraw});
 return s=>{data=s?.data();render()};
}