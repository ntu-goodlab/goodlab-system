import { ageSeconds } from './server-vault.js';

// Only server-confirmed summaries get a receipt time. Count elapsed time from
// receipt when this browser trails Firestore by up to one minute.
export function reportAgeSeconds(host, stamp, now = Date.now()) {
    const at = host.summary?.at;
    const ahead = (at?.toMillis?.() ?? Date.parse(at)) - host.receivedAt;
    const offset = ahead > 0 && ahead <= 60000 ? ahead : 0;
    return ageSeconds(stamp, now + offset);
}

export function ramMetrics(mib, totalMiB) {
    if (!Number.isFinite(mib) || mib < 0) return {percent:'—',size:'—'};
    const size = mib > 0 && mib < 102.4 ? mib + ' MiB' : (mib / 1024).toFixed(1) + ' GiB';
    if (!Number.isFinite(totalMiB) || totalMiB <= 0) return {percent:'—',size};
    const share = 100 * mib / totalMiB;
    const percent = share > 0 && share < 0.1 ? '<0.1' : share.toFixed(1);
    return {percent:percent+'%',size,share};
}

export function ramUsage(mib, totalMiB) {
    const {percent,size}=ramMetrics(mib,totalMiB);
    return 'RAM '+(percent==='—'?size:percent+'（'+size+'）');
}

export const PREVIOUS_SAMPLE_SECONDS = 10 * 60;
export const MISSING_REPORT_SECONDS = 30 * 60;

// A missing sample says nothing about AC power or RDP reachability.
export function reportHealth(host, online = true, now = Date.now()) {
    if(!host.enabled)return {kind:'disabled',title:'已停用',note:'暫停提供服務'};
    if(!online)return {kind:'unknown',title:'本機離線',note:'裝置恢復連線後會重新確認主機狀態'};
    if(host.cached)return {kind:'waiting',title:'同步中',note:'等待網站確認最新回報'};
    if(host.error)return {kind:'unknown',title:'讀取失敗',note:'請確認監控服務連線與權限'};
    if(!host.summary)return {kind:'waiting',title:'等待回報',note:'尚未收到主機資料'};
    const age=reportAgeSeconds(host,host.summary.at,now);
    if(!Number.isFinite(age))return {kind:'unknown',title:'時間異常',note:'請檢查裝置時間或回報格式'};
    if(age>=MISSING_REPORT_SECONDS)return {kind:'missing',title:'回報異常',note:'已 '+Math.floor(age/60)+' 分鐘未收到回報，主機狀態待確認',age};
    if(age>=PREVIOUS_SAMPLE_SECONDS)return {kind:'previous',title:'上次取樣',note:'',age,display:true};
    return {kind:'recent',title:'回報正常',note:'',age,display:true};
}
