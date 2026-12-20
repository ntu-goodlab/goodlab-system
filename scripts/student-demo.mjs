// The site receives inert JSON for the sandbox. Without --site build a portable file.
import {build} from 'vite';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import preview from './preview-approved.config.mjs';
const read=p=>readFileSync(p,'utf8');
const data=p=>readFileSync(p).toString('base64');
const icons='node_modules/@phosphor-icons/web';
const site=process.argv.includes('--site');
const replace=(s,from,to)=>{
    if(!s.includes(from))throw Error('Recheck demo adapter: '+from);
    return s.replace(from,()=>to);
};
const adapter={name:'student-only',enforce:'pre',
    transform(code,id){
        if(id.replaceAll("\\","/").endsWith('/src/constants.js')){
            return code.replace(/display: '[^']*', dial: '[^']*'/g,"display: '示範電話', dial: ''")
                .replace(/https:\/\/docs\.google\.com\/[^']+/g,'https://example.invalid/');
        }
        if(id.replaceAll("\\","/").endsWith('/scripts/preview-firebase.js')){
            let s=code.replaceAll('\r\n','\n').replaceAll(/\bpreview-a\b(?!-)/g,'r15999001').replaceAll('preview-user@example.test','lin@example.test')
                .replace('http://127.0.0.1:8091/scripts/preview-manual.html','');
            s=replace(s,"new URLSearchParams(location.search).get('role') === 'admin'","demoRole === 'admin'");
            s=replace(s,"const uid = multiStudent ||", "const uid = demoRole === 'helper' ? 'preview-second' : demoRole !== 'admin' ? 'preview-user' :");
            s=replace(s,'const user = {', "const user = demoRole==='out'?null:{");
            s=s.replaceAll('`\${uid}@example.test`',"(isAdmin?'preview-admin@example.test':'lin@example.test')").replace("displayName: '預覽成員'","displayName: '林同學'");
            s=s.replaceAll("isAdmin?'preview-admin@example.test':'lin@example.test'","isAdmin?'preview-admin@example.test':demoRole==='helper'?'preview-second@example.test':'lin@example.test'");
            s=replace(s,'export const db =',read('scripts/student-controls.js')+'\nexport const db =');
            s=replace(s,'export const signInWithPopup = denyWrite, signOut = denyWrite;', "export const signInWithPopup = () => showLogin(), signOut = () => go('out','welcome');");
            s=replace(s,'shared?.postMessage({ kind: \'state\', fixtures });\n    queueMicrotask', "persistDemo();\n    queueMicrotask");
            s=replace(s,"const previewSession = new URLSearchParams(location.search).get('session');","const previewSession = null;");
            s=replace(s,'refreshers.add(refresh);',"refresh.demoLive=['server_summary','server_usage','server_private'].includes(fixturePath(source)[0]);refreshers.add(refresh);");
            return "const demoRole=sessionStorage.getItem('gd-role')||'out';\n"+s;
        }
        if(id.replaceAll("\\","/").endsWith('/src/server-preview-flow.js')){
            code=replace(code,"'goodlab-account-request-v1'","'gd-server'");
            return replace(code,"history.replaceState(null,'',url.href);","sessionStorage.setItem('gd-host',host);");
        }
        if(id.replaceAll("\\","/").endsWith('/src/servers.js')){
            code=replace(code,"new URLSearchParams(location.search).get('host')","sessionStorage.getItem('gd-host')");
            return code.replaceAll('navigator.onLine','true');
        }
        if(id.replaceAll("\\","/").endsWith('/src/app.js'))return replace(code.replaceAll('window.location.hash','location.hash'),"history.replaceState(history.state, '', url);","sessionStorage.setItem('gd-host',host);");
    }};
const result=await build({...preview,define:{...preview.define,'import.meta.env.VITE_STUDENT_DEMO':'true'},plugins:[adapter,...preview.plugins],configFile:false,publicDir:false,logLevel:'error',
    build:{write:false,cssCodeSplit:false,rollupOptions:{input:'src/app.js',output:{format:'iife'}}}});
const chunk=result.output.find(f=>f.type==='chunk');
if(Object.keys(chunk.modules).some(k=>/node_modules\/(?:@firebase|firebase)\/|\/src\/firebase.js/.test(k.replaceAll("\\","/"))) ||
   !chunk.code.includes('gd-role')||/googleapis\.com|firebaseapp\.com|<\/script/i.test(chunk.code))throw Error('Demo isolation check failed');
const symbol='data:image/svg+xml;base64,'+data('public/icons/favicon.svg');
let html=read('index.html').replace(/<link [^>]+>/g,'').replace(/<script [^>]*src="https:[^>]+><\/script>/g,'')
    .replaceAll('/icons/favicon.svg',symbol).replace('<title>','<title>示範版 · ')
    .replace('<head>',`<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><link rel="icon" href="${symbol}">`);
let css='/* '+read(icons+'/LICENSE')+' */\n';
for(const style of ['regular','bold','fill','light']){
    const dir=icons+'/src/'+style+'/';
    css+=read(dir+'style.css').replace(/src:[^;]+;/,s=>"src:url(data:font/woff2;base64,"+data(dir+s.match(/([\w-]+\.woff2)/)[1])+") format('woff2');");
}
css+=read('style.css')+result.output.filter(f=>f.fileName.endsWith('.css')).map(f=>f.source).join('\n')+read('scripts/student-controls.css');
html=replace(html,'</head>','<style>'+css+'</style></head>');
const wrapper=site?`(function(){
    const state=/*demo-session*/{};
    const sessionStorage={getItem:k=>state[k]??null,setItem:(k,v)=>state[k]=String(v),removeItem:k=>delete state[k]};
    const location={search:'',pathname:'/',href:'https://demo.invalid/',hash:state.route||'',
        reload:()=>parent.postMessage({type:'demo-restart',state},'*')};
    function navigate(_,__,hash){location.hash=state.route=hash;}
    const history={pushState:navigate,replaceState:navigate};
    ${chunk.code}
})();` : chunk.code;
html=replace(html,'<script type="module" src="./src/app.js"></script>','<script>'+wrapper+'</script>');
if(/<script [^>]*src=|<link[^>]+href="https:|preview-user@example.test|<iframe|docs\.google\.com\/spreadsheets|\+886\d{8}/i.test(html))throw Error('Check offline assets');
if(site)writeFileSync('dist/student-demo.json',JSON.stringify({html}));
else {
    mkdirSync('.local-tools/student-demo',{recursive:true});
    writeFileSync('.local-tools/student-demo/GOODLAB-Demo.html',html);
}


