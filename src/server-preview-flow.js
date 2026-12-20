// In-memory tab simulation only. No Firebase, credential or Windows operations.
import {validAccount} from './server-identity.js';
export const previewKey='goodlab-account-request-v1';
export function bookSlot(book,host,raw) {
    if(!['177','next'].includes(host)||book[host])throw Error('此主機已送出申請。');
    const name=raw.trim().toLowerCase();
    if(!validAccount(name)||['lab02','labtest177'].includes(name))throw Error('請換一個可用名稱。限 1–20 個英數字、底線、點或短橫線，不能使用保留名稱。');
    if(book.name && book.name!==name)throw Error('其他主機已使用不同名稱。');
    return {...book,name,[host]:'pending'};
}
export function reviewSlot(book,host,accept){
    if(!['177','next'].includes(host)||book[host]!=='pending'||!validAccount(book.name))throw Error('申請已變動，請重新整理。');
    const changed={...book};
    if(accept)changed[host]='linked';
    else delete changed[host];
    return changed['177']||changed.next?changed:{};
}
export function previewRequest(target,host,admin,initial){
    const read=()=>JSON.parse(sessionStorage.getItem(previewKey)||'{}');
    const book=read();
    if(admin && book[host]!=='pending'||!admin && book[host]==='linked')return;
    const panel=document.createElement('article');
    panel.className='overview-panel';
    panel.innerHTML='<div class="overview-panel-header"><div><h3></h3><p></p></div></div><form class="server-bind"></form><p role="status" class="server-note"></p>';
    target.append(panel);
    const form=panel.querySelector('form');
    const save=fn=>{
        try{
            sessionStorage.setItem(previewKey,JSON.stringify(fn(read())));
            const url=new URL(location.href);
            url.searchParams.set('host',host);
            history.replaceState(null,'',url.href);
            location.reload();
        }catch(error){panel.querySelector('[role=status]').textContent=error.message;}
    };
    const add=(label,callback)=>{
        const button=document.createElement('button');
        button.type='button';button.className='btn btn-primary';button.textContent=label;
        button.onclick=callback;form.append(button);
    };
    panel.querySelector('h3').textContent=admin?'待審核申請 · 模擬':book[host]?'等待審核 · 模擬':'申請一般帳號 · 模擬';
    const note=panel.querySelector('p');
    if(admin){
        note.textContent='林同學 · '+book.name+' · 一般遠端桌面權限。僅模擬開通，不會建立 Windows 帳號。';
        add('模擬核准並開通',()=>save(b=>reviewSlot(b,host,true)));
        add('退回',()=>save(b=>reviewSlot(b,host,false)));
    }else if(book[host]){
        note.textContent=book.name+' 已送出。請從同一分頁上方切換管理員，選擇同一台主機查看申請。';
        add('撤回申請',()=>save(b=>reviewSlot(b,host,false)));
    }else{
        note.textContent=book.name?'沿用第一次申請的帳號，每台主機的密碼分開設定。':'預設使用學號。送出前可修改，後續各台主機都會沿用此名稱。';
        const input=document.createElement('input');
        input.setAttribute('aria-label','申請 Windows 帳號');
        input.maxLength=20;input.value=book.name||initial.toLowerCase();input.readOnly=!!book.name;
        form.append(input);
        const send=()=>save(b=>bookSlot(b,host,input.value));
        form.onsubmit=ev=>{ev.preventDefault();send();};
        add('送出模擬申請',send);
    }
}
