import {resources,diskHeader} from './server-resources.js';
import { db, doc, collection, onSnapshot } from './firebase.js';
import { previewRequest } from './server-preview-flow.js';
import { reportAgeSeconds, reportHealth, MISSING_REPORT_SECONDS } from './server-health.js';

import './servers.css';
import {approvedAccessEnabled} from './access-mode.js';
import { sameStudent } from './server-identity.js';

const demo = import.meta.env.VITE_LOCAL_SERVER_FIXTURES === true;
const time = t => new Date(t?.toMillis?.() ?? t).toLocaleString('zh-TW', {hour12:false,timeZone:'Asia/Taipei'});
const pct = value => Number(value).toFixed(1) + '%';
const text = (tag, value, css='') => {
    const item = document.createElement(tag);
    item.textContent = value;
    item.className = css;
    return item;
};

function usageBar(label,percent,kind){
    const meter=text('span',label,'usage-bar usage-'+kind);
    if(Number.isFinite(percent)&&percent>0){
        meter.style.setProperty('--share',Math.min(100,percent)+'%');
        meter.classList.add('has-load');
    }
    return meter;
}

export function mountServers(root, state, overviewAction) {
    root.replaceChildren();
    if (!state?.member || state.status !== 'ready' || !['User','Admin'].includes(state.role)) return;
    const admin = state.role === 'Admin';
    root.innerHTML = `<div class="overview-content server-view">
        <div class="server-top"><h2>主機狀態</h2></div>
        <p class="server-connection" role="status" hidden></p>
        <div class="server-hosts" role="group" aria-label="選擇主機"></div>
    </div>`;
    const cards = root.querySelector('.server-hosts');
    let live=true,stopHosts=[];
    const preferences=new Map();
    const expanded=new Set();
    let initialized=false;
    let selected = new URLSearchParams(location.search).get('host') || '177';
    const paint = new Set();
    // Pause just the frequently updated metrics. Leave identity, access and catalog watchers live.
    const pulses = new Set();
    let idleTimer;
    function pulse(ref, options, receive, fail) {
        let stop, token = 0;
        const entry = {
            start() {
                if (stop) return;
                const current = ++token;
                stop = onSnapshot(ref,options,s=>{if(current===token) receive(s);},
                    err=>{if(current===token) fail(err);});
            },
            pause() { token++; stop?.(); stop=null; }
        };
        pulses.add(entry);
        entry.start();
        return ()=>{ entry.pause(); pulses.delete(entry); };
    }
    function visibility() {
        clearTimeout(idleTimer);
        if(document.hidden) idleTimer=setTimeout(()=>pulses.forEach(p=>p.pause()),120000);
        else pulses.forEach(p=>p.start());
        repaint();
    }
    const connection=root.querySelector('.server-connection');
    let unconfirmed=false, failure='';
    function repaint(){
        const message=!navigator.onLine?'此裝置已離線，無法確認主機狀態。':failure||(unconfirmed?'正在同步主機清單…':'');
        connection.classList.toggle('syncing',!!unconfirmed&&navigator.onLine&&!failure);
        connection.hidden=!message;
        connection.textContent=message;
        for(const fn of paint)fn();
    }
    function usageNote(host,at){
        const h=reportHealth(host,navigator.onLine);
        if(!h.display)return h.note;
        return reportAgeSeconds(host,at)>=MISSING_REPORT_SECONDS?'等待最新用量資料':'';
    }
    if(overviewAction){
        root.querySelector('h2').textContent='伺服器';
        root.classList.add('server-summary');
    }
    function reset() {
        stopHosts.splice(0).forEach(stop=>stop());
        cards.replaceChildren();
        paint.clear();
    }
    function choose(host,group,button) {
        const stops=[];
        let mounted=true;
        const active=()=>live&&mounted;
        const detail=text('div','','server-detail');
        group.append(detail);
        const prefs=preferences.get(host.id)||{sort:'cpu',drive:'all'};
        preferences.set(host.id,prefs);
        const stopSelection=()=>{mounted=false;stops.splice(0).forEach(stop=>stop());};
        host.close=()=>{stopSelection();detail.remove();host.close=null;button.setAttribute('aria-expanded','false')};
        button.setAttribute('aria-expanded','true');
        const base='server_hosts/'+host.id+'/';
        function watch(ref,render,subscribe=onSnapshot) {
            stops.push(subscribe(ref,{includeMetadataChanges:true},s=>{
                if (!active() || s.metadata?.hasPendingWrites) return;
                render(s.metadata?.fromCache ? null : s);
            },()=>{
                if(!active())return;

                stopSelection();
                detail.textContent='無法確認這台主機的存取權限，請重新選取或聯絡管理員。';
            }));
        }
        const multi=host.id==='177' && (demo ? import.meta.env.VITE_SERVER_ACCOUNTS===true : approvedAccessEnabled);
        if(import.meta.env.VITE_STUDENT_DEMO!==true && multi){
            const panel=text('article','正在確認帳號…','overview-panel');
            detail.append(panel);
            import('./server-accounts.js').then(({mountServerAccounts})=>{
                if(active())stops.push(mountServerAccounts(panel,state,host.id));
            }).catch(()=>{if(active())panel.textContent='帳號服務暫時無法使用。'});
        }else if(demo && (admin||state.uid==='preview-user')){
            try{previewRequest(detail,host.id,admin,state.member.Student_ID)}
            catch{detail.append(text('p','請允許分頁儲存，以試用模擬申請。'))}
        }
        let mapping=[],owners=[],members=[];
        function label(x){
            const m=members.find(m=>m.Google_UID===x.uid && sameStudent(m,x.student) && m.Status==='Active');
            return m?m.Name_Ch+' · '+m.Student_ID:'綁定待核對';
        }
        function identity(account){
            const x=[...mapping,...owners].find(x=>x.account.toLowerCase()===account.toLowerCase());
            if(/^auo[0-9]+$/i.test(account))return {primary:account,secondary:'外部帳號'};
            if(!x)return {primary:account,secondary:'未綁定'};
            const [primary,id]=label(x).split(' · ');
            return {primary,secondary:id&&id.toLowerCase()!==account.toLowerCase()?account+' · '+id:account};
        }
        const receive=resources({host,admin,detail,prefs,text,usageBar,identity,usageNote,paint,stops,demo});
        if(admin){
            if(!demo)watch(collection(db,base+'usageOwners'),s=>{owners=s?.docs.map(d=>({...d.data(),uid:d.id}))||[];host.redraw?.()});
            watch(collection(db,'members'),s=>{members=s?.docs.map(d=>d.data())||[];host.redraw?.()});
            watch(collection(db,base+'links'),s=>{mapping=s?.docs.map(d=>({...d.data(),uid:d.id}))||[];host.redraw?.()});
        }
        watch(doc(db,admin?'server_private':'server_usage',host.id),receive,pulse);
    }
    const stopCatalog=onSnapshot(collection(db,'server_hosts'),{includeMetadataChanges:true},snapshot=>{
        if(!live)return;
        reset();
        unconfirmed=!!snapshot.metadata?.fromCache; failure='';repaint();
        if(unconfirmed)return;
        const hosts=snapshot.docs.filter(d=>/^[a-z0-9][a-z0-9-]{0,23}$/.test(d.id)).map(d=>{
            const {label,enabled}=d.data();
            return {id:d.id,label:label||d.id,enabled:enabled===true};
        }).sort((a,b)=>Number(b.enabled)-Number(a.enabled)||a.id.localeCompare(b.id));
        if(!hosts.some(h=>h.id==='176'))hosts.push({id:'176',label:'伺服器 176',enabled:false});
        for(const host of hosts){
            const button=text('button','','overview-card server-card');
            button.type='button';button.dataset.host=host.id;button.disabled=!host.enabled;
            const top=text('div','','server-top'),status=text('span','','server-status');
            top.append(text('strong',host.label,'overview-card-name'),status);
            const body=text('div','','server-load'), stamp=text('small','');
            button.append(top,body,stamp);const group=text('div','','host-group');
            group.append(button);cards.append(group);
            stopHosts.push(()=>host.close?.());
            if(host.id==='176'&&!host.enabled){
                button.classList.add('crash176');
                status.remove();
                body.append(text('b',':('),text('span','壞掉了'));
                stamp.textContent='暫停服務 · 等待修復';
                continue;
            }
            if(!host.enabled){status.textContent='已停用';body.textContent='暫停提供服務';stamp.textContent='不接收主機回報';continue;}
            if(!overviewAction){
                button.setAttribute('aria-expanded','false');
                const footer=text('div','','host-footer');
                const action=text('span','','host-action');
                action.append(text('span','展開','host-expand'),text('span','收合','host-collapse'));
                button.append(footer);
                footer.append(stamp,action);
            }
            button.onclick=()=>{
               if(overviewAction)return overviewAction(host.id);
               if(host.close){expanded.delete(host.id);host.close();}
               else{expanded.add(host.id);choose(host,group,button);}
            };
            host.expand=()=>choose(host,group,button);
            const refresh=()=>{
                const s=host.summary,h=reportHealth(host,navigator.onLine);
                status.title=h.title;status.textContent=h.kind==='missing'?'未收到回報':h.title;
                status.className='server-status '+h.kind;
                stamp.textContent=h.kind==='recent'?'最後回報 '+time(s.at):h.kind==='previous'?'上次取樣 · '+Math.floor(h.age/60)+' 分鐘前':h.kind==='missing'?Math.floor(h.age/60)+' 分鐘未回報':h.title;
                body.replaceChildren();
                if(!h.display){body.append(text('span','CPU　—　　 RAM　—','server-missing'));return;}
                for(const [key,title] of [['cpu','CPU'],['ram','RAM']]){
                    body.append(text('span',title),usageBar(pct(s[key]),s[key],key));
                }
            };
            if(admin&&!overviewAction)diskHeader({button,host,text,usageBar,time,paint,stopHosts,
                listen:(onData,fail)=>onSnapshot(doc(db,'server_storage',host.id),{includeMetadataChanges:true},onData,fail)});
            paint.add(refresh);refresh();
            stopHosts.push(pulse(doc(db,'server_summary',host.id),{includeMetadataChanges:true},s=>{
                if(!live||!paint.has(refresh))return;
                host.cached=!!s.metadata?.fromCache;
                if(!host.cached && !s.metadata?.hasPendingWrites){
                    host.summary=s.data();
                    host.receivedAt=Date.now();
                }
                repaint();
            },()=>{if(live&&paint.has(refresh)){host.error=true;repaint();}}));
        }
        const first=hosts.find(h=>h.enabled&&h.id===selected)||hosts.find(h=>h.enabled);
        if(!overviewAction){
            if(!initialized&&first){initialized=true;expanded.add(first.id);}
            for(const host of hosts)if(host.enabled&&expanded.has(host.id))host.expand();
        }
    },()=>{if(live){reset();failure='無法讀取主機清單，請確認連線及權限。';repaint();}});
    const events=['online','offline','pageshow'];
    events.forEach(key=>window.addEventListener(key,repaint));
    document.addEventListener('visibilitychange',visibility);
    if(document.hidden) visibility();
    // Only re-evaluate sample age. Firestore delivers data via onSnapshot.
    const timer=setInterval(repaint,30000);
    return ()=>{
        live=false;clearInterval(timer);stopCatalog();reset();root.replaceChildren();
        events.forEach(key=>window.removeEventListener(key,repaint));
        document.removeEventListener('visibilitychange',visibility);
        clearTimeout(idleTimer);
    };
}
