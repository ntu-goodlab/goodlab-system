/**
 * GOODLAB — 維修紀錄管理模組
 * Phase 4：從 script.js 抽出維修紀錄 (logs) 相關邏輯。
 * 所有方法透過 mixin 混入 app 物件，因此使用 this. 存取共享狀態。
 */
import { useLabels, equipmentState } from './equipment-state.js';
import { db, doc, runTransaction } from './firebase.js';
import { LOCATIONS_WITH_OTHER } from './constants.js';
import { UI } from '../shared.js';
import { generateId, escapeHtml, taipeiDay } from './utils.js';
import { clearList, filterButtons, pagedRows } from './record-list.js';
import { fillInstrumentSelect } from './ui.js';

export const logsModule = {

    // === 篩選器設定 ===
    setLogFilter: function(status) {
        this.logFilterStatus = status;
        if (this.approvedAccessEnabled && this.activePage === 'logs') this.syncRealtimeListeners(this.currentRole);
        this.updateFilterUI();
        this.renderLogs();
    },

    // === 篩選器 UI 更新 ===
    updateFilterUI: function() {
        filterButtons('#page-logs .filter-chip', this.logFilterStatus);
    },

    // === 維修紀錄排序 ===
    sortLogs: function(key) {
        if (this.logSortState.key === key) {
            this.logSortState.direction = this.logSortState.direction === 'asc' ? 'desc' : 'asc';
        } else {
            this.logSortState.key = key;
            this.logSortState.direction = 'asc'; // 預設升冪
        }
        this.renderLogs();
    },

    // === 維修紀錄渲染 ===
    renderLogs: function() {
        const tbody = document.getElementById('log-tbody');
        if (!tbody) return;

        // 維修紀錄僅提供管理員與已登入成員查看。
        if (!['Admin', 'User'].includes(this.currentRole)) {
            clearList('log');
            tbody.innerHTML = this.guestGuardHtml;
            return;
        }
        const status = this.realtimeLoadState.logs;
        if (status !== 'loaded') {
            clearList('log', status === 'error' ? '維修紀錄讀取失敗，請在上方重試。' : '載入維修紀錄中…');
            tbody.replaceChildren();
            return;
        }
        const searchEl = document.getElementById('search-log');
        const term = searchEl ? searchEl.value.trim().toLowerCase() : '';
        const statusFilter = this.logFilterStatus;
        const isAdmin = this.currentRole === 'Admin';
        const words = term.split(/\s+/);

        let filtered = this.data.logs.filter(log => {
            const inst = this.data.instruments.find(i => i.Instrument_ID === log.Instrument_ID);
            const instName = inst ? inst.Name : log.Instrument_ID;
            const ownerName = this.getMemberName(log.Owner_ID || log.Reporter_ID || log.Reporter || '');
            const text = [
                log.Problem_Desc,
                log.Solution,
                instName,
                log.Instrument_ID,
                log.Log_ID,
                taipeiDay(log.Date_Reported),
                ownerName
            ].filter(Boolean).join(' ').toLowerCase();
            const matchText = words.every(word => text.includes(word));
            const matchStatus = statusFilter === 'All' ? true : log.Status === statusFilter;
            
            return matchText && matchStatus;
        });

        // 排序邏輯
        const sortKey = this.logSortState.key;
        const dir = this.logSortState.direction === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            let valA = a[sortKey] || '';
            let valB = b[sortKey] || '';
            
            if (sortKey === 'Date_Reported') {
                return taipeiDay(valA).localeCompare(taipeiDay(valB)) * dir
                    || String(b.Log_ID || '').localeCompare(String(a.Log_ID || ''));
            }
            return valA > valB ? dir : (valA < valB ? -dir : 0);
        });

        const page = pagedRows('log', filtered, {
            query: [term, statusFilter, sortKey, dir],
            label: { All: '全部紀錄', Open: '待處理', Closed: '已結案' }[statusFilter],
            clear: (term || statusFilter !== 'All') && (() => {
                searchEl.value = '';
                this.setLogFilter('All');
            }),
            cached: this.listCache?.logs,
            render: () => this.renderLogs()
        });
        const actionId = row => escapeHtml(JSON.stringify(String(row.Log_ID || row.id || '')));

        UI.renderTable({
            containerId: 'log-tbody',
            data: page,
            columns: [
                { 
                    className: 'log-status-cell',
                    render: row => {
                        const isClosed = row.Status === 'Closed';
                        const titleText = isClosed ? '已結案' : '待處理';
                        const content = `<span class="log-status-dot" aria-hidden="true"></span>${titleText}`;
                        const className = `log-status ${isClosed ? 'is-closed' : 'is-open'}`;
                        return isAdmin
                            ? `<button type="button" class="${className}" onclick="event.stopPropagation(); app.quickResolve(${actionId(row)})" aria-label="${isClosed ? '編輯結案紀錄' : '處理維修紀錄'}：${escapeHtml(row.Problem_Desc)}">${content}</button>`
                            : `<span class="${className}">${content}</span>`;
                    }
                },
                { className: 'log-urgency-cell', render: row => row.Urgency >= 4
                    ? '<span class="log-urgency is-high"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="currentColor"><path d="M3 18V2h14l-3 5 3 5H5v6Z"/></svg>急件</span>' : '<span class="log-urgency">一般</span>' },
                { className: 'log-report-cell', render: row => `<span class="log-report-date">${escapeHtml(taipeiDay(row.Date_Reported) || '—')}</span><span class="log-reporter">${escapeHtml(this.getMemberName(row.Owner_ID || row.Reporter_ID || row.Reporter))}</span>` },
                { className: 'log-instrument-cell', render: row => {
                    const inst = this.data.instruments.find(i => i.Instrument_ID === row.Instrument_ID);
                    return escapeHtml(inst ? inst.Name : (row.Instrument_ID || '未指定儀器'));
                }},
                { className: 'log-problem-cell', render: row => `<span class="log-mobile-label">問題描述</span><div class="log-description">${escapeHtml(row.Problem_Desc || '未填寫問題描述')}</div>` },
                { className: 'log-solution-cell', render: row => `<span class="log-mobile-label">處理進度／解決方案</span><div class="log-description ${row.Solution ? '' : 'log-unfilled'}">${escapeHtml(row.Solution || '尚未填寫')}</div>` },
                { className: 'log-actions-cell', render: row => `<button type="button" onclick="event.stopPropagation(); app.openLogModal(${actionId(row)})" class="btn btn-sm btn-secondary log-edit-button" aria-label="${isAdmin ? '編輯' : '查看'}維修紀錄：${escapeHtml(row.Problem_Desc)}">${isAdmin ? '編輯' : '查看'}</button>` }
            ],
            emptyMessage: "目前沒有任何符合的維修紀錄"
        });
    },

    quickResolve(id) {
        if (this.currentRole !== 'Admin') return;
        this.openLogModal(id, true);
    },

    // === 開啟維修紀錄 Modal ===
    openLogModal: function(inputData = null, progress = false) {
        const modalId = 'log-modal';
        const isAdmin = this.currentRole === 'Admin';

        if (!isAdmin) {
            if (this.currentRole === 'User' && typeof inputData === 'string') {
                this.openLogDetails(inputData);
                return;
            }
            this.showNotification('設備問題回報目前僅由 Admin 建立。', 'warning');
            return;
        }
        
        // 1. 強制識別資料來源
        let data = null;
        if (typeof inputData === 'string') {
            // 如果傳入的是 ID 字串，加強比對邏輯 (同時比對 Log_ID 與 Firestore id)
            data = this.data.logs.find(l => (l.Log_ID === inputData || l.id === inputData));
            if (!data) {
                console.error("找不到對應的維修紀錄 ID:", inputData);
                this.showNotification("找不到該筆紀錄，請重新整理頁面。", "error");
                return;
            }
        } else if (inputData && typeof inputData === 'object') {
            data = inputData;
        }

        this.editingLog = data;
        const title = data ? '編輯維修紀錄' : '回報維修問題';

        // 2. 初始化所有下拉選單 (人員、區域)
        this.fillMemberSelect('Owner_ID', data?.Owner_ID || '');
        
        const locSelect = document.getElementById('Log_Location_Filter');
        // ★ Phase 2：改用 constants.js 的 LOCATIONS_WITH_OTHER，移除硬編碼陣列
        locSelect.innerHTML = '<option value="">全部區域</option>' +
            LOCATIONS_WITH_OTHER.map(a => `<option value="${a}">${a}</option>`).join('');

        // 3. 根據有無資料進行填值 (Data Binding)
        if (data) {
            // === 編輯模式 ===
            document.getElementById('Log_ID').value = data.Log_ID || data.id || '';
            document.getElementById('Problem_Desc').value = data.Problem_Desc || '';
            document.getElementById('Solution').value = data.Solution || '';
            document.getElementById('Date_Reported').value = taipeiDay(data.Date_Reported);
            document.getElementById('Date_Resolved').value = taipeiDay(data.Date_Resolved);
            
            // 下拉選單填值 (回報人)
            const ownerSelect = document.getElementById('Owner_ID');
            ownerSelect.value = data.Owner_ID || '';

            // 重要：反查儀器地點並載入儀器選單
            let instLoc = '';
            const inst = this.data.instruments.find(i => i.Instrument_ID === data.Instrument_ID);
            if (inst) instLoc = inst.Location;
            
            locSelect.value = instLoc;
            this.filterLogInstruments(instLoc, data.Instrument_ID);

        } else {
            // === 新增模式 ===
            document.getElementById('Log_ID').value = this.generateId('LOG');
            document.getElementById('Problem_Desc').value = '';
            document.getElementById('Solution').value = '';
            document.getElementById('Date_Reported').value = this.formatDateForInput(new Date());
            document.getElementById('Date_Resolved').value = '';
            
            // 自動帶入當前登入者
            const currentMember = this.data.members.find(m => m.Google_UID === this.currentUser?.uid);
            document.getElementById('Owner_ID').value = currentMember ? currentMember.Student_ID : '';
            
            locSelect.value = '';
            this.filterLogInstruments('', '');
        }

        const use = document.getElementById('Log_Use_State');
        const choices = use.parentElement.querySelectorAll('[data-use]');
        const selectUse = value => {
            use.value = value;
            for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.use === value));
            document.getElementById('usage-hint').textContent = value === 'unknown'
                ? '尚未確認，使用前請先詢問負責人。'
                : '再點一次可取消選取。結案只解除本案限制。';
        };
        for (const choice of choices) choice.onclick = () =>
            selectUse(use.value === choice.dataset.use ? 'unknown' : choice.dataset.use);
        selectUse(data?.Use_State || 'unknown');
        const selector = document.getElementById('Log_Instrument_ID');
        selector.onchange = () => {
            use.closest('.form-group').hidden = !this.data.instruments.some(i => i.Instrument_ID === selector.value);
        };
        selector.onchange();
        this.originalUrgency = Number(data?.Urgency) || 3;
        this.setUrgency(this.originalUrgency);
        const resolved = document.getElementById('Date_Resolved');
        resolved.max = this.formatDateForInput(new Date());
        if (data?.Status === 'Closed' && !resolved.value) {
            // 舊紀錄未填結案日，不自動補上今天。
            this.keepUndatedClosure = true;
        } else {
            this.keepUndatedClosure = false;
        }
        this.syncLogAction();
        document.getElementById('btn-del-l').classList.toggle('hidden', !data);
        document.getElementById('Solution').toggleAttribute('data-initial-focus', progress);
        document.getElementById('Log_Instrument_ID').toggleAttribute('data-initial-focus', !progress);
        UI.openModal({ modalId, title });
        document.querySelector('#log-modal .modal-body').scrollTop = 0;
    },

    openLogDetails: function(id) {
        if (!['Admin', 'User'].includes(this.currentRole)) return;
        const record = this.data.logs.find(item => item.Log_ID === id || item.id === id);
        if (!record) return;
        const instrument = this.data.instruments.find(item => item.Instrument_ID === record.Instrument_ID);
        document.getElementById('log-details-modal')?.remove();
        const modal = document.createElement('div');
        modal.id = 'log-details-modal';
        modal.className = 'modal';
        const rows = [
            ['儀器', instrument?.Name || record.Instrument_ID || '未指定'],
            ['狀態', record.Status === 'Closed' ? '已結案' : '待處理'],
            ['優先程度', record.Urgency >= 4 ? '急件' : '一般'],
            ['回報日期', taipeiDay(record.Date_Reported) || '未填寫'],
            ['問題描述', record.Problem_Desc || '未填寫'],
            ['處理方式', record.Solution || '尚未填寫處理方式'],
            ...(instrument ? [
                ['設備負責人', instrument.Manager_ID ? this.getMemberName(instrument.Manager_ID) : '請聯絡管理員'],
                ['本案使用限制', record.Status === 'Closed' ? '已解除' : useLabels[record.Use_State] || '待確認'],
                ['目前設備狀態', equipmentState(instrument, this.data.logs, this.activeLogScope !== 'Closed' && this.realtimeLoadState.logs === 'loaded')]
            ] : []),
            ['回報人', this.getMemberName(record.Owner_ID || record.Reporter_ID || record.Reporter) || '未指定'],
            ['結案日期', taipeiDay(record.Date_Resolved) || (record.Status === 'Closed' ? '未填日期' : '尚未結案')]
        ];
        modal.innerHTML = `<div class="modal-content record-details-dialog"><div class="modal-header"><h3>維修紀錄</h3><button type="button" class="close" aria-label="關閉維修紀錄" onclick="app.closeModal('log-details-modal')">&times;</button></div><div class="modal-body"><p class="form-help">發現異常請先停止使用，將問題描述及發生時間傳給設備負責人或管理員，由管理員登錄。</p><dl class="record-details">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl></div><div class="modal-footer"><button type="button" class="btn btn-secondary" onclick="app.closeModal('log-details-modal')">關閉</button><button type="button" class="btn btn-primary" data-copy-report>複製故障描述</button></div></div>`;
        modal.querySelector('[data-copy-report]').onclick = async () => {
            const message = [instrument?.Name || record.Instrument_ID, record.Problem_Desc, taipeiDay(record.Date_Reported)].filter(Boolean).join(' · ');
            try { await navigator.clipboard.writeText(message); this.showNotification('已複製，請補充發生時間後傳給負責人。','success'); }
            catch { prompt('請手動複製故障描述', message); }
        };
        document.body.appendChild(modal);
    },

    // === 依區域篩選儀器下拉選單 ===
    filterLogInstruments: function(targetArea = null, targetInstId = null) {
        const locSelect = document.getElementById('Log_Location_Filter');

        // 如果有傳入 targetArea (開窗時)，優先使用；否則抓畫面上的值 (onchange 時)
        const loc = targetArea !== null ? targetArea : locSelect.value;
        
        fillInstrumentSelect(
            'Log_Instrument_ID',
            this.data.instruments,
            loc,
            targetInstId || ''
        );
        document.getElementById('Log_Instrument_ID').onchange?.();
    },

    toggleResolutionDate() {
        const date = document.getElementById('Date_Resolved');
        date.value = date.value || this.keepUndatedClosure ? '' : this.formatDateForInput(new Date());
        this.keepUndatedClosure = false;
        this.syncLogAction();
    },

    syncLogAction() {
        const date = document.getElementById('Date_Resolved').value;
        if (date) this.keepUndatedClosure = false;
        const closed = Boolean(date || this.keepUndatedClosure);
        const wasClosed = this.editingLog?.Status === 'Closed';
        document.getElementById('resolve-today').textContent = closed ? '改為待處理' : '今天結案';
        document.getElementById('btn-save-l').textContent = closed
            ? (wasClosed ? '儲存已結案' : '儲存並結案')
            : (wasClosed ? '重新開案' : this.editingLog ? '儲存進度' : '送出回報');
        document.querySelector('#log-modal label[for="Date_Resolved"] span').textContent =
            this.keepUndatedClosure ? '已結案，原紀錄無日期' : closed ? '儲存後為已結案' : '留空為待處理';
    },

    // === 儲存維修紀錄 ===
    saveLog: async function() {
        if (this.currentRole !== 'Admin') {
            this.showNotification('設備問題回報目前僅由 Admin 建立。', 'warning');
            return;
        }
        const payload = {};
        document.querySelectorAll('#log-modal input, #log-modal select, #log-modal textarea').forEach(el => {
            // ★ Phase 1 修復：先排除輔助欄位，再做 replace，避免 'Log_Location_Filter' 變成 'Location_Filter' 後判斷失效
            if (el.id === 'Log_Location_Filter') return;
            let key = el.id;
            if (key.startsWith('Log_') && key !== 'Log_ID') {
                key = key.replace('Log_', '');
            }
            payload[key] = el.value;
        });

        const original = this.editingLog;
        if (document.getElementById('Date_Resolved').validity?.badInput) { alert('請完整填寫結案日期或清空日期'); return; }
        if (original && Number(original.Urgency) === Number(payload.Urgency)) payload.Urgency = original.Urgency;
        payload.Status = payload.Date_Resolved || this.keepUndatedClosure ? 'Closed' : 'Open';
        if (!payload.Date_Reported) { alert('請填寫回報日期'); return; }
        if (payload.Date_Resolved && (payload.Date_Resolved < payload.Date_Reported ||
            payload.Date_Resolved > this.formatDateForInput(new Date()))) {
            alert('結案日期須在回報日至今天之間');
            return;
        }
        if (original?.Status === 'Open' && original.Date_Resolved && payload.Date_Resolved &&
            !confirm('這筆待處理紀錄原本已有結案日期。確定依日期結案？')) return;
        if (original?.Status === 'Closed' && payload.Status === 'Open' && !confirm('要將這筆維修重新開案嗎？')) return;
        if (!this.data.instruments.some(i => i.Instrument_ID === payload.Instrument_ID)) payload.Use_State = 'unknown';
        if (!payload.Instrument_ID) { alert("請選擇儀器"); return; }
        payload.Problem_Desc = String(payload.Problem_Desc || '').trim();
        payload.Solution = String(payload.Solution || '').trim();
        if (!payload.Problem_Desc) { alert("請填寫問題描述"); return; }
        if (payload.Problem_Desc.length > 2000) { alert("問題描述請控制在 2000 字以內"); return; }
        if (payload.Solution.length > 3000) { alert("解決方案請控制在 3000 字以內"); return; }

        payload.Updated_At = new Date().toISOString();
        if (!original) payload.Created_At = payload.Updated_At;

        if (payload.Status === 'Closed' && original?.Status !== 'Closed' &&
            [payload.Use_State,original?.Use_State].some(s => ['limited','stopped'].includes(s)) &&
            !confirm('已確認本案的使用限制可以解除？其他未結案限制仍會保留。')) return;
        const btn = document.getElementById('btn-save-l');
        btn.innerText = "儲存中...";
        btn.disabled = true;

        try {
            await runTransaction(db, async tx => {
                const ref = doc(db, 'logs', payload.Log_ID);
                const current = await tx.get(ref);
                if (current.exists() !== Boolean(original) || (original && ['Updated_At','Status','Date_Resolved','Solution','Use_State','Instrument_ID']
                    .some(key => current.data()[key] !== original[key]))) throw Error('紀錄已變更，請重新開啟核對。');
                tx.set(ref, payload, { merge: true });
            });
            this.closeModal('log-modal');
            if (this.logFilterStatus !== 'All' && this.logFilterStatus !== payload.Status && !original) {
                this.setLogFilter(payload.Status);
            }
            this.showNotification(payload.Status === 'Closed' ? '已儲存至已結案' : '已儲存至待處理', 'success');
            // 若有需要，可以在此補上 this.renderLogs(); 讓畫面自動更新
        } catch (e) {
            this.showNotification("發生錯誤：" + e.message, 'error');
        } finally {
            this.syncLogAction();
            btn.disabled = false;
        }
    },

    toggleLogUrgency() {
        const urgent = document.getElementById('Urgency').value >= 4;
        this.setUrgency(urgent ? (this.originalUrgency < 4 ? this.originalUrgency : 3)
            : (this.originalUrgency >= 4 ? this.originalUrgency : 5));
    },

    setUrgency(level) {
        document.getElementById('Urgency').value = level;
        const urgent = level >= 4;
        const button = document.getElementById('urgent-toggle');
        button.setAttribute('aria-pressed', String(urgent));
    }
};
