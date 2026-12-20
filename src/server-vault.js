// Version 1. Two zero-padded ASCII slots, fixed length even during rotation.
const groups = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!#$%&*+-=?@_'];
const bytes = n => crypto.getRandomValues(new Uint8Array(n));
const encode = a => btoa(String.fromCharCode(...new Uint8Array(a)));
const decode = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
const utf8 = new TextEncoder();
export function generatePassword(size = 32) {
    if (![32,64].includes(size)) throw Error('length');
    const pool = groups.join('');
    for (;;) {
        const chars = [];
        while (chars.length < size) {
            const n = bytes(1)[0];
            if (n < 256 - (256 % pool.length)) chars.push(pool[n % pool.length]);
        }
        if (groups.every(g => chars.some(c => g.includes(c)))) return chars.join('');
    }
}
async function derive(phrase, salt) {
    if (phrase.trim().length < 16 || phrase.length > 256) throw Error('phrase');
    const base = await crypto.subtle.importKey('raw', utf8.encode(phrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name:'PBKDF2', hash:'SHA-256', salt, iterations:600000 },
        base, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
}
const params = (iv, {host, uid, student, account}) => {
    if (typeof host !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(host)) throw Error('host');
    return {name:'AES-GCM', iv, additionalData:utf8.encode(JSON.stringify(['GOODLAB',host,1,uid,student,account]))};
};
export async function seal(phrase, owner, slots) {
    const salt = bytes(16), iv = bytes(12), buf = new Uint8Array(128);
    try {
        for (const [i,s] of [slots.current, slots.pending].entries()) {
            if (!s) continue;
            if (![32,64].includes(s.length) || [...s].some(c=>!groups.join('').includes(c))) throw Error('password');
            buf.set(utf8.encode(s), 64*i);
        }
        const box = await crypto.subtle.encrypt(params(iv, owner), await derive(phrase, salt), buf);
        return {v:1, salt:encode(salt), iv:encode(iv), box:encode(box)};
    } finally { buf.fill(0); }
}
export async function unseal(phrase, owner, record) {
    if (record.v !== 1 || record.box.length !== 192) throw Error('format');
    const buf = new Uint8Array(await crypto.subtle.decrypt(params(decode(record.iv), owner),
        await derive(phrase, decode(record.salt)), decode(record.box)));
    const unpack = a => new TextDecoder().decode(a).replace(/\x00+$/, '');
    try { return {current:unpack(buf.subarray(0,64)), pending:unpack(buf.subarray(64))}; }
    finally { buf.fill(0); }
}
export function ageSeconds(stamp, now=Date.now()) {
    const ms = stamp?.toMillis?.() ?? Date.parse(stamp);
    return Number.isFinite(ms) && ms <= now+30000 ? Math.max(0,Math.floor((now-ms)/1000)) : Infinity;
}
