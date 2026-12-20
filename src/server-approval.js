// Non-exportable browser key. Provision only the public half on 177, out of band.
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
let key;
function device(){
    return key??=new Promise((resolve,reject)=>{
        const open=indexedDB.open('goodlab-multi177-v1',1);
        open.onupgradeneeded=()=>open.result.createObjectStore('keys');
        open.onerror=()=>reject(open.error);
        open.onsuccess=async()=>{
            const db=open.result;
            try{
                const candidate=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
                const tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');
                const read=store.get('admin');
                read.onsuccess=()=>{if(!read.result)store.add(candidate,'admin')};
                tx.oncomplete=()=>resolve(read.result||candidate);
                tx.onabort=()=>reject(tx.error);
            }catch(error){reject(error)}
            finally{db.close()}
        };
    });
}
export async function approvalPublicKey(){
    return 'GLMULTI.'+b64(await crypto.subtle.exportKey('raw',(await device()).publicKey));
}
export async function approve177(actor,uid,row,phase,nonce){
    const pair=await device();
    const issued=Math.floor(Date.now()/1000),prev=row.nonce;
    const parts=['GOODLAB-M1','177',actor,uid,row.student,row.account,row.cycle,phase,prev,nonce,issued];
    if(parts.some(x=>!x||String(x).includes('|')))throw Error('invalid approval');
    const bytes=new TextEncoder().encode(parts.join('|'));
    const sig=b64(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,bytes));
    return {actor,issued,prev,sig};
}
