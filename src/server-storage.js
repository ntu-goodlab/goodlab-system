export function diskUsage(raw,drive='all'){
    const {volumes,users,unassigned=0}=JSON.parse(raw);
    const bytes=n=>Number.isSafeInteger(n)&&n>=0;
    if(!Array.isArray(volumes)||!volumes.length||volumes.length>26||!Array.isArray(users)||users.length>1000||!bytes(unassigned))throw Error();
    const disks=new Set(),totals=new Map();
    for(const d of volumes){
        if(!/^[A-Z]:$/.test(d.drive)||disks.has(d.drive)||!bytes(d.total)||!d.total||!bytes(d.free)||d.free>d.total)throw Error();
        disks.add(d.drive);
    }
    if(drive!=='all'&&!disks.has(drive))throw Error();
    for(const entry of users){
        const {account,drive:vol,used,skipped,label}=entry;
        if(!disks.has(vol)||typeof account!=='string'||!account.trim()||account.length>64||/[\\/:\x00-\x1f]/.test(account)||!bytes(used)||!bytes(skipped))throw Error();
        if(drive!=='all'&&drive!==vol)continue;
        const key=account.toLowerCase();
        const u=totals.get(key)||{account:key,used:0,skipped:0,parts:new Map()};
        if(typeof label==='string'&&label.length<=48&&!/[\\/:\x00-\x1f]/.test(label))u.label=label;
        u.used+=used;u.skipped+=skipped;u.parts.set(vol,(u.parts.get(vol)||0)+used);
        if(!bytes(u.used)||!bytes(u.skipped))throw Error();
        totals.set(key,u);
    }
    return {volumes,unassigned,ranked:[...totals.values()].sort((a,b)=>b.used-a.used||a.account.localeCompare(b.account))};
}
export function diskSize(n){
    return n===0?'0 GiB':n<107374182?'＜0.1 GiB':(n/1073741824).toLocaleString('zh-TW',{minimumFractionDigits:1,maximumFractionDigits:1})+' GiB';
}
