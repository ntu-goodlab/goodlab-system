/**
 * GOODLAB — 主應用程式協調器 (Phase 5)
 * 
 * 將所有功能模組混入 (mixin) 到單一 app 物件中，
 * 維持原有的 this.xxx 呼叫慣例，同時享有模組化帶來的可維護性。
 */

// === 基礎設施 ===
import { db, collection, onSnapshot, doc, deleteDoc, query, where } from './firebase.js';
import { showNotification, closeModal, populateLocationSelects, fillMemberSelect, fillPayerSelect, copyEmail } from './ui.js';
import { generateId, formatDateForInput, getMemberName, calculateGrade } from './utils.js';
import { LOCATIONS, LOCATIONS_WITH_OTHER } from './constants.js';

// === 功能模組 ===
import { authModule } from './auth.js';
import { deleteMemberAccess } from './member-access-routing.js';
import { approvedAccessEnabled } from './access-mode.js';
import { approvedAuthModule } from './approved-auth.js';
import { membersModule } from './members.js';
import { instrumentsModule } from './instruments.js';
import { logsModule } from './logs.js';
import { accountingModule } from './accounting.js';
import { inventoryModule } from './inventory.js';
import { dutyModule } from './duty.js';
import { approvedDutyModule } from './approved-duty.js';
import { dutyAssistanceModule } from './duty-assistance.js';
import { routineModule } from './routine.js';
import { employmentModule } from './employment.js';
import { readPlan, logScope, keepUntil } from './read-plan.js';
import { mountServers } from './servers.js';

import { dashboardModule } from './dashboard.js';

// === 主 App 物件 ===
const app = {
    // --- 共用狀態 ---
    data: {
        members: [], instruments: [], logs: [], accounting: [], inventory: [],
        duty_records: [], duty_state: null,
        routines: [], bulletins: [],
        projects: [], employments: [], access_requests: [], duty_assignments: [], duty_people: [], duty_events: [], duty_rotation: []
    },
    invSortState: { key: 'Property_ID', direction: 'asc' },

    currentEditingInstTags: [],
    currentInstIsActive: true,
    tempImportPayloads: [],
    sortState: { key: 'Location', direction: 'asc' },
    logSortState: { key: 'Date_Reported', direction: 'desc' },
    logFilterStatus: 'Open',
    accFilterStatus: 'All',
    invFilterStatus: 'All',
    currentUser: null,
    currentRole: 'Guest',
    currentMember: null, // Phase 5: 當前登入的 member 完整資料
    membersLoaded: false,
    realtimeUnsubscribers: new Map(),
    realtimeTokens: new Map(),
    deferredStops: new Map(),
    weekDetails: new Set(),
    activePage: 'welcome',
    realtimeLoadState: {},
    realtimeProfile: 'Anonymous',
    modalReturnFocus: new Map(),

    // --- 訪客遮罩 ---
    guestGuardHtml: `<tr><td colspan="10" style="text-align:center; padding: 50px 20px; background: #f8fafc;">
        <i class="ph-fill ph-lock-key" style="font-size: 3.5rem; color: #cbd5e1; margin-bottom: 15px; display: block;"></i>
        <div style="font-weight: 700; font-size: 1.2rem; color: var(--text-main);">權限不足，資料已鎖定</div>
        <div style="font-size: 0.95rem; color: var(--text-muted); margin-top: 6px;">請點擊右上角「Google 登入」。首次使用請聯絡管理員核對帳號。</div>
    </td></tr>`,

    // --- 頁面說明文案 ---
    helpDocs: {
        servers: '<p>在 177 檢視申請。請用已登記的管理員瀏覽器，核對姓名、學號及帳號後核准建帳。重設密碼要勾選兩項確認。既有帳號保留原設定，管理員看不到成員密碼。</p>',
        'members': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">實驗室成員與權限控制</h3>
            <p style="margin-bottom: 10px;">本模組負責管理實驗室成員資料、帳號綁定與系統操作權限。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li><strong>帳號綁定流程：</strong>目前暫停以學號自行開通。新成員請提供學號及登入用 Google 信箱給管理員核對；既有已綁定帳號仍可正常登入。學校通知信箱與 Google 登入信箱分開保存。</li>
                <li><strong>學號異動：</strong>逕博或重新入學時，請從成員編輯頁使用「變更學號」，系統會先預覽並一次轉移相關資料。</li>
                <li><strong>權限層級說明：</strong>
                    <ul>
                        <li><span style="color: var(--primary); font-weight: 600;">Admin：</span>具備全站最高權限，可進行資料增刪查改、產編匯入與公積金管理。</li>
                        <li><span style="color: var(--text-main); font-weight: 600;">User：</span>具備一般檢視權限，僅能回報維修紀錄及瀏覽公開資訊。</li>
                    </ul>
                </li>
            </ul>`,
        'instruments': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">儀器設備與資產管理</h3>
            <p style="margin-bottom: 10px;">本模組為實驗室硬體資產之核心資料庫，負責追蹤機台狀態與歷史履歷。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li><strong>跨系統關聯 (產編綁定)：</strong>編輯儀器時，右側可檢視並管理關聯之「學校財產編號」。一項儀器可包含多個產編（多對一架構）。</li>
                <li><strong>資料獨立性：</strong>解除產編綁定或刪除儀器時，產編原本的「物理位置 (實驗區域)」將被保留，不會被強制清空。</li>
                <li><strong>維修履歷整合：</strong>於列表中直接點擊任意儀器列，下方將即時展開該機台之歷史維修清單。</li>
            </ul>`,
        'logs': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">維修紀錄與除錯知識庫</h3>
            <p style="margin-bottom: 10px;">追蹤設備異常與維護進度，並作為未來交接之技術參考指南。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li>直接選擇儀器，或先依區域縮小範圍。一般報修不必調整優先順序，急件可另外標記。</li>
                <li>點待處理可補充進度。選結案日期或按「今天結案」，再按「儲存並結案」。</li>
                <li><strong>知識庫建立：</strong>結案時請詳實填寫「解決方案」，以便未來發生相同異常時可快速檢索處置方式。</li>
            </ul>`,
        'accounting': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">公積金報帳系統</h3>
            <p style="margin-bottom: 10px;">監控銀行帳戶餘額、實驗室現金水位與代墊款項核銷進度。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li><strong>帳務燈號警示：</strong>
                    <ul>
                        <li><span style="color: var(--danger); font-weight: 600;">紅燈 (待還款)：</span>成員代墊款項，實驗室尚未以現金或匯款償還。</li>
                        <li><span style="color: var(--warning); font-weight: 600;">黃燈 (待回沖)：</span>已送出報帳程序，等待學校經費撥入銀行帳戶。</li>
                    </ul>
                </li>
                <li><strong>自動化防呆：</strong>輸入金額時一律填寫「正數」。系統將依據交易類型 (如：報帳、提款) 自動判斷並計算正負值。</li>
            </ul>`,
        'inventory': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">產編</h3>
            <p style="margin-bottom: 10px;">輸入儀器名稱、編號或型號就能查產編。點儀器名稱回到設備頁，點「詳情」查看位置及備註。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li><strong>匯入 Excel 規範與必要欄位：</strong>
                    <br>請直接上傳學校提供之 Excel 原檔。系統會自動略過前 6 行表頭。</li>
                <li><strong>盤點流程：</strong>Admin 開放盤點後，User 可點擊列表左側的燈號來切換「已盤/未盤」。</li>
                <li><strong>匯出功能：</strong>盤點完成後可匯出完整的 Excel 清冊。</li>
            </ul>`,
        'duty': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">值日生工作</h3>
            <p style="margin-bottom: 10px;">碩班同學每週輪流值日，負責實驗室清潔與耗材清點。</p>
            <ul style="margin-top: 10px; padding-left: 20px; line-height: 1.6;">
                <li><strong>輪值規則：</strong>在學碩班同學（非 Admin）依成員名單的入學日期自動輪值。</li>
                <li><strong>自動輪值：</strong>完成後輪到下一位；未完成由原輪值者自動順延，不需要每週核准。代做只限邀請的該週。</li>
                <li><strong>請人代做：</strong>本週負責人指定已開通成員，對方親自接受後才交接。保留清單進度與交接紀錄，不交換未來輪值。</li>
                <li><strong>輪值對齊：</strong>切換自舊系統時，Admin 可將本週對齊到實際輪值者；Admin 手動指定下週則會優先於自動順延。</li>
                <li><strong>耗材狀態：</strong>每項耗材皆須選擇「足夠、已叫貨或待叫貨」；「待叫貨」只會暫存，完成叫貨並改為「已叫貨」後才能提交。點擊旁邊的 <i class="ph ph-info"></i> 可查看廠商電話。</li>
                <li><strong>完成交接：</strong>可在提交前填寫留言或交接事項；提交後系統會寄送耗材摘要與下週值日生資訊。</li>
            </ul>`,
        'duty-history': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">值日生執行紀錄</h3>
            <p>依週次查看已完成與未完成順延的值日紀錄。展開後只顯示叫貨內容與本週留言，不顯示一般清潔細項。</p>`,
        'routine': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">實驗室行事</h3>
            <p style="margin-bottom: 10px;">管理例行工作、活動與行政期限，可設定週期性或一次性日期。僅 Admin 可編輯。</p>`,
        'employment': `
            <h3 style="color: var(--primary); border-bottom: 2px solid var(--border-color); padding-bottom: 8px; margin-bottom: 12px;">學生聘僱管理</h3>
            <p style="margin-bottom: 10px;">管理各計畫的學生聘僱紀錄，包含甘特圖與 Excel 匯出。僅 Admin 可見。</p>`
    },

    // 一般成員看到的是任務導向說明，避免把 Admin 操作細節混在一起。
    userHelpDocs: {
        servers: '<p>在 177 選「申請帳號」，核准前可撤回。開通後以原 Google 帳號重新驗證即可查看密碼，同一分頁最多保留一小時。已有 Windows 帳號請照常登入。</p>',
        'logs': `<p>可搜尋並查看故障描述、處理方式與結案狀態。紀錄由管理員新增與修改；如有補充，請聯絡設備負責人。</p>`,
        'overview': `
            <p>這裡集中顯示本週值日、公告、Meeting、近期行事與實驗室狀況。</p>
            <ul><li>點選值日區塊可查看本週工作。</li><li>維修與行事摘要會隨資料更新，不必等每週信件。</li><li>公告若附有連結，可直接由公告開啟。</li></ul>`,
        'duty': `
            <p>所有成員都能看到本週輪值與順序；只有當週值日生及 Admin 能修改清單。</p>
            <ul><li>完成清潔，並確認每項耗材為「足夠」或「已叫貨」後才能提交；「待叫貨」可暫存，但不能提交。</li><li>本週負責人可請人代做；指定本人接受後才交接，不交換未來輪值。</li><li>完成後自動輪下一位；未完成由原輪值者自動順延，不需要每週核准。代做不自動延續。</li><li>留言可填寫異常或補充內容；邀請的私人交接事項僅雙方與管理員可見。</li></ul>`,
        'duty-history': `
            <p>可查看每週值日生、完成狀態、叫貨內容與留言。</p>
            <ul><li>未完成的週次會標示為未完成或已順延。</li><li>點開一筆紀錄即可查看本週叫貨與完整留言。</li></ul>`,
        'inventory': `
            <p>盤點開放時，一般成員可以更新盤點狀態、實驗區域與細項位置。</p>
            <ul><li>紅色代表未盤點，綠色代表已盤點。</li><li>關閉盤點期間仍可搜尋與查看資料，但不能修改。</li><li>儀器與產編的關聯由 Admin 管理。</li></ul>`,
        'instruments': `
            <p>可依產編、名稱或儀器編號搜尋，點產編查看財產資料。</p>
            <ul><li>綠點代表使用中，紅點代表停用。</li><li>發現設備異常時請直接通知 Admin。</li><li>維修紀錄與問題回報目前由 Admin 維護。</li></ul>`,
        'members': `
            <p>在「成員名冊」搜尋姓名或學號，切到「歷屆成員」可依學位篩選、按年份排序。</p>
            <ul><li>在「歷屆論文」搜尋作者或題名，選擇學位與學年度，點題名開啟書目。</li><li>名冊或論文有誤時，請聯絡管理員。</li></ul>`
    },

    // --- 工具函式（混入到 app 上，讓各模組可以透過 this. 呼叫）---
    generateId,
    formatDateForInput,
    calculateGrade,
    showNotification,
    closeModal,
    populateLocationSelects,
    fillMemberSelect: function(selectId, selectedId = '') {
        fillMemberSelect(selectId, this.data.members, selectedId);
    },
    fillPayerSelect: function(selectId, selectedId = '') {
        fillPayerSelect(selectId, this.data.members, selectedId);
    },
    getMemberName: function(id) {
        return getMemberName(this.data.members, id);
    },
    copyEmail,

    // --- 共用刪除邏輯 ---
    deleteRecord: async function(collectionName, id, modalId) {
        if (!confirm("確定要永久刪除這筆資料嗎？刪除後無法復原。")) return;
        
        const btn = document.getElementById(`btn-del-${modalId.charAt(0)}`);
        if (btn) { btn.innerText = "刪除中..."; btn.disabled = true; }

        try {
            if (collectionName === 'instruments') {
                await this.deleteUnlinkedInstrument(id);
            } else if (collectionName === 'members') {
                await deleteMemberAccess(db, id, this.currentUser?.uid);
            } else {
                await deleteDoc(doc(db, collectionName, id));
            }
            this.closeModal(modalId);
            this.showNotification("刪除成功", 'success');
        } catch (e) {
            this.showNotification("刪除失敗：" + e.message, 'error');
        } finally {
            if (btn) { btn.innerText = "刪除"; btn.disabled = false; }
        }
    },

    // --- 手機版「更多」選單 ---
    toggleMobileMore: function() {
        const drawer = document.getElementById('mobile-more-drawer');
        const trigger = document.getElementById('mobile-more-btn');
        if (!drawer) return;
        const willOpen = drawer.classList.contains('hidden');
        drawer.classList.toggle('hidden');
        if (trigger) trigger.setAttribute('aria-expanded', String(willOpen));
    },

    getAllowedTabs: function() {
        if (!this.currentUser) return ['welcome'];
        if (this.currentRole === 'Admin') {
            return ['overview', ...(approvedAccessEnabled ? ['servers'] : []), 'logs', 'routine', 'duty', 'duty-history', 'inventory', 'accounting', 'members', 'employment', 'instruments'];
        }
        if (this.currentRole === 'User') {
            return ['overview', ...(approvedAccessEnabled ? ['servers'] : []), 'logs', 'duty', 'duty-history', 'inventory', 'members', 'instruments'];
        }
        return ['welcome'];
    },

    switchTab: function(tabId, fromRoute = false) {
        if (!this.getAllowedTabs().includes(tabId)) return;
        if (!this.guardEmploymentNavigation(tabId, fromRoute)) return;
        const previousPage = this.activePage;
        const previouslyMounted = previousPage === tabId && this.stopServers && this.serverIdentity === this._approvedState;
        if (previouslyMounted) return;
        this.stopServers?.();
        this.stopServers = null;
        this.serverIdentity = this._approvedState;
        this.activePage = tabId;
        if (tabId !== 'members') this.migrationOpen = false;
        if (tabId !== 'overview') this.weekDetails.clear();
        if (this.approvedAccessEnabled) this.syncRealtimeListeners(this.currentRole);

        document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
        const targetPage = document.getElementById('page-' + tabId);
        if (targetPage) targetPage.classList.add('active');

        // 桌面版側邊欄 highlight
        const equipment = ['inventory', 'instruments'].includes(tabId);
        const modes = document.getElementById('equipment-modes');
        modes.classList.toggle('hidden', !equipment);
        modes.querySelectorAll('button').forEach((button, index) =>
            button.setAttribute('aria-pressed', String(tabId === ['instruments','inventory'][index])));
        const parentTabId = equipment ? 'instruments' : tabId === 'duty-history' ? 'duty' : tabId;
        document.querySelectorAll('.nav-item').forEach(btn => {
            const isMatch = btn.getAttribute('onclick') && btn.getAttribute('onclick').includes("'" + parentTabId + "'");
            btn.classList.toggle('active', isMatch);
            if (isMatch) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        });

        // 手機版底部欄 highlight
        document.querySelectorAll('.mobile-nav-item').forEach(btn => {
            if (btn.id === 'mobile-more-btn') {
                const direct = document.querySelector('.mobile-nav-item[data-nav-tab="' + parentTabId + '"]');
                btn.classList.toggle('active', direct?.style.display === 'none');
                return;
            }
            const isMatch = btn.getAttribute('onclick') && btn.getAttribute('onclick').includes("'" + parentTabId + "'");
            btn.classList.toggle('active', isMatch);
        });

        const titleMap = {
            'welcome': '歡迎',
            'overview': '實驗室總覽',
            'servers': '伺服器',
            'members': '實驗室成員',
            'instruments': '儀器與產編',
            'logs': '維修紀錄',
            'accounting': '公積金報帳',
            'inventory': '儀器與產編',
            'duty': '值日生工作',
            'duty-history': '值日生執行紀錄',
            'routine': '實驗室行事',
            'employment': '學生聘僱'
        };
        const titleEl = document.getElementById('current-page-title');
        if (titleEl) titleEl.innerText = titleMap[tabId] || '實驗室管理';

        // 切頁時觸發對應渲染
        const renderMap = {
            'overview': () => {
                this.renderOverview();
                if (approvedAccessEnabled) this.stopServers = mountServers(document.getElementById('server-overview'), this._approvedState, host => {
                    const url = new URL(location.href);
                    url.searchParams.set('host', host);
                    history.replaceState(history.state, '', url);
                    this.switchTab('servers');
                });
            },
            'servers': () => { this.stopServers = mountServers(targetPage, this._approvedState); },
            'inventory': () => this.renderInventory(),
            'instruments': () => this.renderInstruments(),
            'logs': () => this.renderLogs(),
            'accounting': () => this.renderAccounting(),
            'members': () => this.renderMembers(),
            'duty': () => this.renderDuty(),
            'duty-history': () => this.renderDutyHistory(),
            'routine': () => this.renderRoutine(),
            'employment': () => this.renderEmployment({ preserveDrafts: true })
        };
        if (renderMap[tabId]) renderMap[tabId]();
        if (this.approvedAccessEnabled) this.renderAccessRequestNotice();

        if (!fromRoute && window.location.hash !== `#/${tabId}`) {
            history.pushState({ tabId }, '', `#/${tabId}`);
        }

        const main = document.getElementById('main-content');
        if (main) main.focus({ preventScroll: true });
    },

    routeFromHash: function() {
        const requested = window.location.hash.replace(/^#\/?/, '') || (this.currentUser ? 'overview' : 'welcome');
        const fallback = this.currentUser ? 'overview' : 'welcome';
        const target = this.getAllowedTabs().includes(requested) ? requested : fallback;
        this.switchTab(target, target === requested);
    },

    // --- Firebase 即時連線 ---
    getRealtimeConfig: function() {
        const refreshNames = () => {
            this.renderDuty();
            this.renderOverview();
            // A route's data may arrive before its member directory.
            switch(this.activePage) {
                case 'duty-history': this.renderDutyHistory(); break;
                case 'inventory': this.renderInventory(); break;
                case 'instruments': this.renderInstruments(); break;
                case 'accounting': this.renderAccounting(); break;
                case 'employment': this.renderEmployment({preserveDrafts:true}); break;
                case 'logs': this.renderLogs(); break;
            }
        };
        return {
            members: { dataKey: 'members', withId: false, onData: () => {
                this.membersLoaded = this.realtimeLoadState.members === 'loaded';
                this.renderMembers();
                if (!this.approvedAccessEnabled) this.checkUserRole();
                else refreshNames();
            } },
            inventory_status: { dataKey: 'inventoryStatus', single: true,
                source: () => doc(db, 'inventory', '_SETTINGS_'), onData: () => this.renderOverview() },
            member_directory: { dataKey: 'members', withId: false, onData: () => { this.membersLoaded = this.realtimeLoadState.member_directory === 'loaded'; this.renderMembers(); refreshNames(); } },
            access_requests: { dataKey: 'access_requests', withId: true, onData: () => this.renderAccessRequests?.() },
            duty_assignments: { dataKey: 'duty_assignments', withId: true, onData: () => { this.renderDuty(); this.renderOverview(); } },
            duty_rotation: { dataKey: 'duty_rotation', withId: true, onData: () => { this.renderDuty(); this.renderOverview(); } },
            duty_directory: { collectionName: 'member_directory', dataKey: 'duty_people', withId: false, onData: () => this.renderDutyAssistance?.() },
            duty_events: { dataKey: 'duty_events', withId: true, onData: () => { this.renderDutyAssistance?.(); this.renderDutyHistory(); } },
            instruments: { dataKey: 'instruments', withId: false, onData: () => { this.renderInstruments(); this.renderInventory(); this.renderOverview(); if(this.activePage==='logs') this.renderLogs(); } },
            logs: { dataKey: 'logs', withId: false, onData: () => { this.renderLogs(); if (this.activePage === 'instruments') this.renderInstruments(); this.renderOverview(); } },
            inventory: { dataKey: 'inventory', withId: false, onData: () => { this.renderInventory(); this.renderInstruments(); this.renderOverview(); } },
            duty_records: { dataKey: 'duty_records', withId: true, onData: () => { this.renderDuty(); this.renderDutyHistory(); this.renderOverview(); } },
            accounting: { dataKey: 'accounting', withId: false, onData: () => { this.renderAccounting(); this.calcDashboard(); this.renderOverview(); } },
            routines: { dataKey: 'routines', withId: true, onData: () => { this.renderRoutine(); this.renderOverview(); } },
            public_routines: {
                collectionName: 'routines', userFacingName: '公開行事', dataKey: 'routines', withId: true,
                source: () => query(collection(db, 'routines'), where('visible_to_users', '==', true)),
                onData: () => this.renderOverview()
            },
            bulletins: { dataKey: 'bulletins', withId: true, onData: () => this.renderOverview() },
            public_bulletins: {
                collectionName: 'bulletins', userFacingName: '公開公告', dataKey: 'bulletins', withId: true,
                source: () => query(collection(db, 'bulletins'), where('published', '==', true)),
                onData: () => this.renderOverview()
            },
            projects: { dataKey: 'projects', withId: true, onData: () => this.renderEmployment({ preserveDrafts: true }) },
            employments: { dataKey: 'employments', withId: true, onData: () => this.renderEmployment({ preserveDrafts: true }) }
        };
    },

    syncRealtimeListeners: function(profile) {
        const allowedByProfile = {
            Anonymous: [],
            Guest: ['members'],
            User: ['members', 'instruments', 'logs', 'inventory', 'duty_records', 'public_routines', 'public_bulletins'],
            Admin: ['members', 'instruments', 'logs', 'inventory', 'duty_records', 'accounting', 'routines', 'bulletins', 'projects', 'employments']
        };
        const changed = this.realtimeProfile !== profile;
        if (changed) { this.weekDetails.clear(); this.migrationOpen = false; }
        const allowed = this.approvedAccessEnabled
            ? readPlan(profile, this.activePage, {week: this.weekDetails, migration: this.migrationOpen,
                invited: this.assistanceRows().some(r=>r.status==='pending' && r.to_student===this.currentMember?.Student_ID && r.week===this._getDutyWeekId())})
            : new Set(allowedByProfile[profile] || []);
        const config = this.getRealtimeConfig();
        const scope = this.approvedAccessEnabled ? logScope(this.activePage,this.logFilterStatus) : 'All';
        if (scope !== 'All') config.logs.source = () => query(collection(db,'logs'),where('Status','==',scope));
        const now = Date.now();
        clearTimeout(this.releaseTimer);

        for (const [name, unsubscribe] of this.realtimeUnsubscribers.entries()) {
            const retarget = name === 'logs' && allowed.has(name) && scope !== this.activeLogScope;
            if (!allowed.has(name) || retarget) {
                const deadline = keepUntil(name, changed || retarget || !this.approvedAccessEnabled, now, this.deferredStops.get(name));
                if (deadline > now) { this.deferredStops.set(name,deadline); continue; }
                this.deferredStops.delete(name);
                unsubscribe();
                this.realtimeUnsubscribers.delete(name);
                this.realtimeTokens?.delete(name);
                delete this.realtimeLoadState[name];
                this.data[config[name].dataKey] = [];
                if (config[name].dataKey === 'members') this.membersLoaded = false;
            } else this.deferredStops.delete(name);
        }
        if (this.deferredStops.size) this.releaseTimer = setTimeout(
            () => this.syncRealtimeListeners(this.realtimeProfile),
            Math.max(1,Math.min(...this.deferredStops.values()) - now)
        );

        allowed.forEach(name => {
            if (name === 'logs') this.activeLogScope = scope;
            if (this.realtimeUnsubscribers.has(name)) return;
            const item = config[name];
            const token = Symbol(name);
            this.realtimeTokens ??= new Map();
            this.realtimeTokens.set(name, token);
            const source = item.source ? item.source() : collection(db, item.collectionName || name);
            this.realtimeLoadState[name] = 'loading';
            const unsubscribe = onSnapshot(source, snapshot => {
                if (this.realtimeTokens.get(name) !== token) return;
                this.realtimeLoadState[name] = 'loaded';
                this.data[item.dataKey] = item.single ? (snapshot.exists() ? [snapshot.data()] : []) : snapshot.docs.map(document => item.withId ? ({ _id: document.id, ...document.data() }) : document.data());
                item.onData();
                if (['members', 'member_directory'].includes(name)) this.syncAutomaticDuty?.();
                if (name === 'members' && this.approvedAccessEnabled) this.renderAccessRequests();
                this.renderDataHealth();
                const migrationPanel = document.getElementById('member-id-migration');
                if (migrationPanel && !migrationPanel.classList.contains('hidden')) {
                    this.updateMemberIdMigrationPreview?.();
                }
            }, error => {
                if (this.realtimeTokens.get(name) !== token) return;
                this.realtimeLoadState[name] = 'error';
                document.getElementById('week-detail')?.remove();
                this.data[item.dataKey] = [];
                if (name === 'members') this.membersLoaded = false;
                console.warn(`[GOODLAB] ${name} listener unavailable: ${error.code || error.message}`);
                if (this.currentUser) {
                    const dataLabel = item.userFacingName || item.collectionName || name;
                    const permissionHelp = '請使用頁面上方的重試；若仍失敗，請聯絡管理員確認授權。';
                    this.showNotification(`無法載入${dataLabel}：${permissionHelp}`, 'error', 8000);
                }
                item.onData();
                this.renderDataHealth();
                const migrationPanel = document.getElementById('member-id-migration');
                if (migrationPanel && !migrationPanel.classList.contains('hidden')) {
                    this.updateMemberIdMigrationPreview?.();
                }
            });
            this.realtimeUnsubscribers.set(name, unsubscribe);
        });

        this.realtimeProfile = profile;
        if (this.activePage==='overview' && this.currentMember) this.renderOverview();
        this.renderDataHealth();
    },

    renderDataHealth: function() {
        let region = document.getElementById('data-health');
        if (!region) {
            region = document.createElement('div');
            region.id = 'data-health';
            region.className = 'data-health';
            region.setAttribute('role', 'status');
            document.querySelector('.page-container')?.prepend(region);
        }
        region.replaceChildren();
        const labels = { inventory_status: '盤點狀態', member_directory: '成員', members: '成員', inventory: '財產', duty_records: '值日', accounting: '帳務',
            instruments: '儀器', logs: '維修', routines: '行事', public_routines: '行事',
            bulletins: '公告', public_bulletins: '公告', projects: '計畫', employments: '聘僱' };
        for (const [name, state] of Object.entries(this.realtimeLoadState)) {
            if (state !== 'error') continue;
            const row = document.createElement('div');
            const message = document.createElement('span');
            message.textContent = `${labels[name] || name}資料載入失敗，目前顯示不完整。`;
            const retry = document.createElement('button');
            retry.type = 'button'; retry.className = 'btn btn-secondary btn-sm'; retry.textContent = '重試';
            retry.addEventListener('click', () => {
                this.realtimeUnsubscribers.get(name)?.();
                this.realtimeUnsubscribers.delete(name);
                this.realtimeTokens?.delete(name);
                this.deferredStops.delete(name);
                delete this.realtimeLoadState[name];
                this.syncRealtimeListeners(this.realtimeProfile);
            });
            row.append(message, retry); region.append(row);
        }
        region.hidden = !region.childElementCount;
    },

    setupRealtimeListeners: function() {
        this.syncRealtimeListeners(this.currentUser ? 'Guest' : 'Anonymous');
    },

    // --- Modal 事件 ---
    setupModalEvents: function() {
        const prepareModal = modal => {
            if (!modal || modal.dataset.a11yReady === 'true') return;
            modal.dataset.a11yReady = 'true';
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('aria-modal', 'true');

            const heading = modal.querySelector('.modal-header h3');
            if (heading) {
                if (!heading.id) heading.id = `${modal.id}-title`;
                modal.setAttribute('aria-labelledby', heading.id);
            }

            modal.querySelectorAll('.close').forEach(close => {
                close.setAttribute('role', 'button');
                close.setAttribute('tabindex', '0');
                close.setAttribute('aria-label', '關閉對話框');
                close.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        close.click();
                    }
                });
            });

            modal.querySelectorAll('.form-group').forEach(group => {
                const label = group.querySelector('label');
                const control = group.querySelector('input:not([type="hidden"]), select, textarea');
                if (label && control && control.id && !label.htmlFor) label.htmlFor = control.id;
            });

            const syncModalFocus = () => {
                const isOpen = !modal.classList.contains('hidden');
                if (isOpen && !this.modalReturnFocus.has(modal.id)) {
                    this.modalReturnFocus.set(modal.id, document.activeElement);
                    requestAnimationFrame(() => {
                        const target = modal.querySelector('[data-initial-focus]') || modal.querySelector('input:not([type="hidden"]):not([disabled]):not(#invoice-query), select:not([disabled]), textarea:not([disabled])')
                            || modal.querySelector('button:not([disabled]), [tabindex="0"]');
                        if (target) target.focus();
                    });
                } else if (!isOpen && this.modalReturnFocus.has(modal.id)) {
                    const trigger = this.modalReturnFocus.get(modal.id);
                    this.modalReturnFocus.delete(modal.id);
                    if (trigger && document.contains(trigger)) trigger.focus();
                }
            };
            const observer = new MutationObserver(syncModalFocus);
            observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
            syncModalFocus();
        };

        document.querySelectorAll('.modal').forEach(prepareModal);
        const dynamicModalObserver = new MutationObserver(records => {
            records.forEach(record => record.addedNodes.forEach(node => {
                if (!(node instanceof HTMLElement)) return;
                if (node.classList.contains('modal')) prepareModal(node);
                node.querySelectorAll?.('.modal').forEach(prepareModal);
            }));
        });
        dynamicModalObserver.observe(document.body, { childList: true, subtree: true });
    },

    // --- 初始化 ---
    init: function() {
        this.populateLocationSelects();
        document.querySelectorAll('th[onclick]').forEach(header => {
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'table-sort';
            button.textContent = header.textContent;
            button.setAttribute('onclick', header.getAttribute('onclick'));
            button.addEventListener('click', () => {
                const handler = button.getAttribute('onclick');
                const state = handler.includes('sortInventory') ? this.invSortState
                    : handler.includes('sortLogs') ? this.logSortState : this.sortState;
                const next = state.direction === 'asc' ? 'ascending' : 'descending';
                header.closest('table').querySelectorAll('th[aria-sort]').forEach(item => item.removeAttribute('aria-sort'));
                header.setAttribute('aria-sort', next);
            });
            header.removeAttribute('onclick'); header.replaceChildren(button);
        });
        this.setupModalEvents();
        this.updateFilterUI();
        this.updateAccFilterUI();
        this.setupAuthListener();
    }
};

// === 混入所有功能模組 ===
Object.assign(app, authModule);
if (approvedAccessEnabled) Object.assign(app, approvedAuthModule);
Object.assign(app, membersModule);
Object.assign(app, instrumentsModule);
Object.assign(app, logsModule);
Object.assign(app, accountingModule);
Object.assign(app, inventoryModule);
Object.assign(app, dutyModule);
if (approvedAccessEnabled) Object.assign(app, approvedDutyModule, dutyAssistanceModule);
Object.assign(app, routineModule);
Object.assign(app, employmentModule);
Object.assign(app, dashboardModule);

// === 全域 UX 監聽器 ===
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal:not(.hidden)').forEach(m => app.closeModal(m.id));
        // 也關閉手機更多選單
        const drawer = document.getElementById('mobile-more-drawer');
        if (drawer && !drawer.classList.contains('hidden')) drawer.classList.add('hidden');
    }

    if (e.key === 'Tab') {
        const modal = document.querySelector('.modal:not(.hidden)');
        if (!modal) return;
        const focusable = [...modal.querySelectorAll('button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')]
            .filter(element => element.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }
});

window.addEventListener('popstate', () => app.routeFromHash());
window.addEventListener('beforeunload', event => app.protectEmploymentUnload(event));

window.app = app;

document.addEventListener("DOMContentLoaded", () => app.init());
