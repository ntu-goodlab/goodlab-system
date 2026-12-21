import {db,auth} from './firebase.js';
import {collection,doc,onSnapshot,runTransaction,serverTimestamp} from 'firebase/firestore';
import {validAccount,sameStudent} from './server-identity.js';
import {requestSecret} from './server-credential.js';
import {approvalPublicKey,approve177} from './server-approval.js';
import './server-accounts.css';

// The isolated localhost pilot is the only build with this definition.
const pilot=import.meta.env.VITE_PILOT177===true?__PILOT_CONFIG__:null;
const phases={pending:'待審核',withdrawn:'已撤回',rejected:'已退回',Create:'建帳中',active:'已開通',Reset:'密碼更新中',review:'待核對'};
const random=()=>crypto.randomUUID().replaceAll('-','');
const el=(tag,text='',className='')=>{
    const node=document.createElement(tag);
    node.textContent=text;
    node.className=className;
    return node;
};
function button(label,act,primary=false){
    const b=el('button',label,'btn btn-sm '+(primary?'btn-primary':'btn-secondary'));
    b.type='button'; b.onclick=act;
    return b;
}

function icon(name){
    const node=el('i','','ph ph-'+name);
    node.setAttribute('aria-hidden','true');
    return node;
}
function setIcon(action,name,label){
    action.title=label;
    action.setAttribute('aria-label',label);
    action.replaceChildren(icon(name));
}
function setVisible(field,show,visible){
    field.type=visible?'text':'password';
    setIcon(show,visible?'eye-slash':'eye',visible?'隱藏密碼':'顯示密碼');
}

export function mountServerAccounts(panel,state,host){
    const {uid,role,member}=state,admin=role==='Admin';
    if(host!=='177'||state.status!=='ready'||!['User','Admin'].includes(role)||auth.currentUser?.uid!==uid)
        throw Error('identity');
    const base='server_hosts/'+host+'/',path=base+(pilot?'enrollments':'memberEnrollments');
    const enrollment=id=>doc(db,path,id);
    let closed=false,busy=false,rows=null,legacy,ready=admin||!!pilot,pending,expiry,timer,dialog;
    let signingKey,gate,denied=false,linkFailed=false,gateTimer;
    const signerReady=()=>!!pilot||(gate?.enabled===true&&gate.admin===uid&&gate.mode==='members'&&
        gate.starts?.toMillis()<=Date.now()&&gate.expires?.toMillis()>Date.now()&&
        !!signingKey&&(gate.publicKey===signingKey||
            (import.meta.env.VITE_MULTI177===true&&import.meta.env.VITE_MULTI177_INTERACTIVE===true)));
    const active=()=>!closed&&auth.currentUser?.uid===uid&&navigator.onLine;
    const top=el('header'),title=el('h3',admin?'伺服器 177 帳號管理':'我的遠端桌面'),summary=el('span');
    const body=el('div'),notice=el('p','','ma-notice');
    panel.classList.add('multi-account');
    top.append(title,summary); notice.setAttribute('role','status');
    if(admin){
        const pairing=el('details'),pub=el('code','讀取中…');
        pub.style.overflowWrap='anywhere';
        pairing.append(el('summary','177 管理員裝置公鑰'),pub);
        panel.replaceChildren(top,body,notice,pairing);
        const copy=button('複製公鑰',async()=>{
            if(!signingKey)return;
            try{await navigator.clipboard.writeText(signingKey);copy.textContent='已複製'}
            catch{copy.textContent='請手動複製公鑰'}
        });
        copy.disabled=true;pairing.append(copy);
        approvalPublicKey().then(value=>{
            if(closed)return;
            pub.textContent=signingKey=value;copy.disabled=false;render();
        }).catch(()=>{pub.textContent='無法讀取裝置金鑰'});
    }
    else{
        const layout=el('div','','ma-personal');
        top.prepend(icon('desktop'));
        layout.append(top,body,notice);
        panel.replaceChildren(layout);
    }

    function clear(){
        pending?.abort();pending=null;clearTimeout(timer);expiry=0;
        const secret=body.querySelector('input');
        if(secret)secret.value='';
        const target=dialog?.targetRow;
        if(target&&(!active()||!signerReady()||!rows?.some(r=>r.id===target.id&&r.nonce===target.nonce&&r.phase===target.phase))){
            dialog.close();dialog.remove();dialog=null;
        }
    }
    function confirm(row,command,label){
        if(dialog||busy||!active()||!signerReady())return;
        const reset=command==='Reset';
        const modal=dialog=el('dialog','','ma-confirm');
        modal.targetRow=row;
        const heading=el('h3',label);
        modal.setAttribute('aria-label',label);
        modal.append(heading,el('p','177　／　'+row.name+'　'+row.account));
        const checks=[];
        if(reset){
            for(const t of ['已核對主機、學生與 Windows 帳號','確認讓舊密碼失效，下次登入須用新密碼']){
                const field=el('label'),box=el('input');box.type='checkbox';
                field.append(box,t);checks.push(box);modal.append(field);
            }
            modal.append(el('p','不用登出 Windows，現有遠端工作階段會保留。'));
        }
        const footer=el('footer'),apply=button('確認'+label,()=>{
            if(!modal.open||checks.some(c=>!c.checked))return;
            modal.close();change(row,command);
        },true);
        apply.disabled=reset;
        modal.onchange=()=>{apply.disabled=checks.some(c=>!c.checked)};
        modal.onclose=()=>{modal.remove();if(dialog===modal)dialog=null};
        footer.append(button('取消',()=>modal.close()),apply);modal.append(footer);
        panel.append(modal);modal.showModal();
    }
    async function change(row,command){
        if(!active()||busy||(admin&&!signerReady()))return;
        busy=true;notice.textContent='正在送出…';
        const ref=enrollment(row.id),nonce=random();
        try{
            await runTransaction(db,async tx=>{
                const previous=(await tx.get(ref)).data();
                if(!active()||previous?.nonce!==row.nonce||previous?.phase!==row.phase||
                    (previous&&(previous.account!==row.account||previous.name!==row.name||previous.student!==row.student)))throw Error('changed');
                const at=serverTimestamp();
                if(command==='pending'){
                    const {Student_ID:student,Name_Ch:name}=member;
                    const account=pilot?.account??student.toLowerCase();
                    if(admin||row.id!==uid||!validAccount(account)||legacy||(!pilot&&!/^[a-z][0-9]{2}[a-z0-9]{6}$/.test(account)))throw Error('invalid');
                    tx.set(ref,{student,name,account,cycle:nonce,nonce,phase:command,at});return;
                }
                if(pilot&&(previous.account!==pilot.account||previous.student!=='r15999001'))throw Error('changed');
                if(!pilot&&command==='Create'){
                    const {student,account}=previous;
                    const nameRef=doc(db,'server_names',row.id);
                    const link=doc(db,base+'links',row.id),alias=doc(db,base+'aliases',account);
                    for(const target of [nameRef,link,alias]){
                        if((await tx.get(target)).exists())throw Error('existing');
                    }
                    tx.set(nameRef,{account}); tx.set(link,{student,account}); tx.set(alias,{uid:row.id});
                }
                if(!active())throw Error('changed');
                const patch={phase:command,nonce:command==='withdrawn'||(pilot&&command==='rejected')?row.nonce:nonce,at};
                if(command==='Create'||command==='Reset'){
                    patch.grant=await approve177(uid,row.id,previous,command,nonce);
                    if(!active()||!signerReady())throw Error('changed');
                }
                tx.update(ref,patch);
            });
            if(!closed)notice.textContent='';
        }catch(e){
            if(!closed)notice.textContent=e.message==='existing'?'已有帳號或對照，請先核對。':'資料或權限已變更，請確認帳號狀態。';
        }finally{busy=false}
    }
    async function reveal(row,tools){
        if(pending||busy||!active())return;
        const task=pending=new AbortController(),id=random(),target=enrollment(uid).path;
        notice.textContent=import.meta.env.VITE_MULTI177===true?'模擬本人重新驗證中…':'請重新驗證原 Google 帳號。';
        try{
            const secret=await requestSecret({auth,db,d:row,id,path:target,view:target+'/views/'+id,
                signal:task.signal,progress:()=>{if(task===pending)notice.textContent='等候主機回覆…'}});
            if(!active()||pending!==task||task.signal.aborted)return;
            const field=el('input');field.type='password';field.readOnly=true;field.autocomplete='off';
            field.setAttribute('aria-label','遠端桌面密碼');field.value=secret;
            expiry=Math.min(Date.now()+3600000,pilot?.end??Infinity);
            const until=new Date(expiry).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
            const hint='本分頁可查看至 '+until+'，重設後需重新驗證。';
            const show=button('',()=>{
                if(!active()||Date.now()>=expiry)return render();
                setVisible(field,show,field.type==='password');
            });
            const copy=button('',async()=>{
                if(!active()||Date.now()>=expiry)return render();
                try{
                    await navigator.clipboard.writeText(field.value);
                    if(!field.isConnected)return;
                    setVisible(field,show,false);
                    setIcon(copy,'check','已複製');
                    notice.textContent='密碼已複製';
                    copy.disabled=true;
                    setTimeout(()=>{
                        if(!field.isConnected)return;
                        setIcon(copy,'copy','複製密碼');
                        copy.disabled=false;
                        notice.textContent=hint;
                    },1600);
                }catch{
                    if(!field.isConnected)return;
                    field.select();notice.textContent='請手動複製密碼。';
                }
            });
            show.className='ma-icon';
            copy.className='ma-icon ma-copy';
            setVisible(field,show,false);
            setIcon(copy,'copy','複製密碼');
            tools.classList.add('ma-secret');
            tools.replaceChildren(field,show,copy);
            notice.textContent=hint;
            const access=tools.parentElement;
            if(access.getBoundingClientRect().bottom>window.innerHeight-80)access.scrollIntoView({block:'nearest'});
            timer=setTimeout(render,Math.max(0,expiry-Date.now()));
        }catch(e){if(pending===task)notice.textContent='無法取得密碼，請重新驗證或聯絡管理員。'}
        finally{if(pending===task)pending=null}
    }
    function render(){
        clear();
        if(!admin)body.after(notice);
        body.replaceChildren();summary.textContent='';notice.textContent='';
        if(!active()){notice.textContent='目前離線，帳號操作已暫停。';return}
        if(linkFailed){notice.textContent='無法確認帳號對照，請重新整理。';return}
        if(!admin&&ready&&legacy&&(!rows?.length||['pending','withdrawn','rejected'].includes(rows[0].phase))){
            const account=sameStudent(member,legacy.student)&&validAccount(legacy.account)?legacy.account:null;
            body.append(el('p',account?'已綁定 '+account+'，保留原帳號，請照常登入。':'已有帳號對照，請聯絡管理員核對。'));return
        }
        if(denied){notice.textContent=admin?'尚未開放管理。請核對 177 的授權名單及裝置公鑰。':'這個帳號尚未開放申請。如已有 Windows 帳號，請照常登入。';return}
        if(!rows||!ready){notice.textContent='正在確認身分與連線…';return}
        if(!admin&&!pilot&&rows[0]?.phase==='active'&&(legacy?.account!==rows[0].account||legacy?.student!==rows[0].student)){
            notice.textContent='請聯絡管理員核對帳號對照。';return;
        }
        if(admin){
            if(!signerReady()){
                notice.textContent=gate?.enabled?'請使用已在 177 登記的管理員瀏覽器，或核對開放期限。':'帳號管理尚未開放。';
            }
            summary.textContent=rows.filter(r=>r.phase==='pending').length+' 筆待審核';
            if(!rows.length)body.append(el('p','目前沒有申請。'));
        }
        const items=rows.length||admin?rows:[{id:uid,account:pilot?.account??member.Student_ID.toLowerCase(),name:member.Name_Ch}];
        for(const row of items){
            const item=el('section','','ma-row'),person=el('div'),tools=el('div','','ma-actions');
            const status=el('span',phases[row.phase]||'尚未申請','ma-status');
            status.dataset.phase=row.phase||'idle';item.setAttribute('aria-label',row.name);
            const name=el('strong',row.name);
            person.append(name,el('code',row.account));
            if(admin)item.append(person,status,tools);
            else{
                const actions=el('div','','ma-access');
                name.append(status);
                actions.append(tools,notice);
                item.append(person,actions);
            }
            body.append(item);
            if(state.preview) continue;
            const ask=(command,label,primary=false)=>tools.append(button(label,()=>confirm(row,command,label),primary));
            if(row.phase==='review')item.append(el('p','請由管理員核對主機上的帳號與執行紀錄。','ma-help'));
            if(admin){
                if(!signerReady())continue;
                if(!pilot&&gate.allowed?.[row.id]!==row.student){tools.append(el('span','未開放'));continue}
                if(row.phase==='pending'){ask('rejected','退回');ask('Create','核准建帳',true)}
                if(row.phase==='active')ask('Reset','重設密碼');
            }else if(!row.phase||['rejected','withdrawn'].includes(row.phase)){
                if(!pilot&&!/^[a-z][0-9]{2}[a-z0-9]{6}$/.test(row.account)){
                    notice.textContent='此學號需由管理員核對。';continue
                }
                tools.append(button('申請帳號',()=>change(row,'pending'),true));
            }else if(row.phase==='pending')tools.append(button('撤回申請',()=>change(row,'withdrawn')));
            else if(row.phase==='active')tools.append(button('查看密碼',()=>reveal(row,tools),true));
        }
    }
    const options={includeMetadataChanges:true};
    const fail=()=>{if(!closed){rows=null;denied=true;render()}};
    const stopGate=admin&&!pilot?onSnapshot(doc(db,'server_config','multi177'),options,snap=>{
        if(closed)return;
        clearTimeout(gateTimer);
        gate=snap.metadata.fromCache||snap.metadata.hasPendingWrites?null:snap.data();
        const timing=()=>{
            const left=gate?.expires?.toMillis()-Date.now();
            if(left>0)gateTimer=setTimeout(timing,Math.min(2147483647,left));
            render();
        };
        timing();
    },()=>{if(!closed){gate=null;render()}}):null;
    const listing=admin&&!pilot;
    const watch=onSnapshot(listing?collection(db,path):enrollment(pilot?.student??uid),options,snap=>{
        if(closed)return;
        const list=listing?snap.docs:snap.exists()?[snap]:[];
        rows=snap.metadata.fromCache||snap.metadata.hasPendingWrites?null:list.map(x=>({...x.data(),id:x.id}))
            .sort((a,b)=>Number(b.phase==='pending')-Number(a.phase==='pending')||a.account.localeCompare(b.account));
        render();
    },fail);
    const stopLink=admin||pilot?null:onSnapshot(doc(db,base+'links',uid),options,snap=>{
        if(closed)return;
        ready=!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites;legacy=ready?snap.data():null;render();
    },()=>{if(!closed){linkFailed=true;render()}});
    const mask=()=>{if(expiry&&Date.now()>=expiry)return render();const field=body.querySelector('input');
        if(field)setVisible(field,field.nextElementSibling,false)};
    window.addEventListener('pagehide',render);
    window.addEventListener('offline',render);window.addEventListener('online',render);document.addEventListener('visibilitychange',mask);
    return ()=>{closed=true;watch();stopLink?.();stopGate?.();clearTimeout(gateTimer);clear();body.replaceChildren();
        window.removeEventListener('pagehide',render);
        window.removeEventListener('offline',render);window.removeEventListener('online',render);document.removeEventListener('visibilitychange',mask)};
}
