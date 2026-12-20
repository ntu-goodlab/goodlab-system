import {initializeApp,deleteApp} from 'firebase/app';
import {GoogleAuthProvider,initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,signInWithPopup} from 'firebase/auth';
import {getFirestore,doc,setDoc,runTransaction,onSnapshot,serverTimestamp} from 'firebase/firestore';

// Keep the new credential separate from the main page's snapshot listeners.
// Use this same auth instance for every read/write after the Google prompt.
export async function verifyGoogle(auth,db,id){
 const uid=auth.currentUser.uid;
 const app=initializeApp(auth.app.options,'view-'+id);
 const release=()=>deleteApp(app).catch(()=>{});
 try{
   const session=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
   const provider=new GoogleAuthProvider();
   provider.setCustomParameters({prompt:'select_account'});
   const {user}=await signInWithPopup(session,provider);
   if(user.uid!==uid||!user.emailVerified||auth.currentUser?.uid!==uid)throw Error('identity');
   const token=await user.getIdTokenResult();
   if(token.signInProvider!=='google.com'||!Number.isSafeInteger(token.claims.auth_time))throw Error('identity');
   return {db:getFirestore(app),verified:token.claims.auth_time,release};
 }catch(error){await release();throw error}
}
function waitForReply(ref,id,signal){
 return new Promise((resolve,reject)=>{
   let off;
   const stop=()=>{clearTimeout(timer);off?.();signal.removeEventListener('abort',cancel)};
   const cancel=()=>{stop();reject(Error('changed'))};
   const timer=setTimeout(()=>{stop();reject(Error('timeout'))},119000);
   if(signal.aborted)return cancel();
   signal.addEventListener('abort',cancel,{once:true});
   off=onSnapshot(ref,{includeMetadataChanges:true},snap=>{
     if(snap.metadata.hasPendingWrites||snap.metadata.fromCache)return;
     const d=snap.data();
     if(d?.id!==id)return cancel();
     if(d.stage==='sealed'){stop();resolve(d)}
   },e=>{stop();reject(e)});
 });
}
export async function requestSecret({auth,db,d,id,signal,verify=verifyGoogle,progress,path,view,writes={setDoc,runTransaction}}){
 if(!path||!view)throw Error('missing credential target');
 const cycle=d.cycle,nonce=d.nonce;
 const matches=s=>s?.cycle===cycle&&s.nonce===nonce;
 const check=()=>{if(signal.aborted||d.expires?.toMillis()<=Date.now())throw Error('changed')};
 check();
 // Start the popup in the click handler. Firestore records a challenge before accepting a fresh token.
 let step='Google 驗證';
 let session;
 try{
 const started=writes.setDoc(doc(db,view),{cycle,nonce,id,stage:'challenge',at:serverTimestamp()}).then(()=>null,e=>e);
 session=await verify(auth,db,id);
 step='建立驗證請求';
 const failure=await started;if(failure)throw failure;
 const {db:verifiedDb,verified}=session;
 step='送出取密碼請求';
 check();
 const ref=doc(verifiedDb,view);
 const keys=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:3072,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);
 const key=(await crypto.subtle.exportKey('jwk',keys.publicKey)).n;
 await writes.runTransaction(verifiedDb,async tx=>{
   const q=(await tx.get(ref)).data();
   check();
   if(!matches(q)||q.id!==id||q.stage!=='challenge')throw Error('changed');
   if(verified*1000<=q.at.toMillis())throw Error('fresh');
   tx.update(ref,{stage:'requested',key,verified,at:serverTimestamp()});
 });
 step='等待 177 回覆';progress();
 const response=await waitForReply(ref,id,signal);
 check();
 if(!matches(response)||response.key!==key||response.verified!==verified)throw Error('changed');
 step='解開回覆';
 const raw=new Uint8Array(await crypto.subtle.decrypt('RSA-OAEP',keys.privateKey,Uint8Array.from(atob(response.box),c=>c.charCodeAt(0))));
 try{
   if(raw.length!==32)throw Error('length');
   step='確認密碼版本';
   await writes.runTransaction(verifiedDb,async tx=>{
     const q=(await tx.get(ref)).data(),s=(await tx.get(doc(verifiedDb,path))).data();
     check();
     if(!matches(s)||s.phase!=='active'||!matches(q)||q.id!==id||q.box!==response.box||q.stage!=='sealed')throw Error('changed');
     tx.delete(ref);
   });
   check();
   return new TextDecoder().decode(raw);
 }finally{raw.fill(0)}
 }catch(e){throw Object.assign(new Error(e.message),{step,code:e.code})}
 finally{if(session?.release)await session.release()}
}
