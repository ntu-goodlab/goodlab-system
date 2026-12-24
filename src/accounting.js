/**
 * GOODLAB — 公積金管理模組 (Accounting)
 * Phase 4：從 script.js 抽出所有公積金報帳相關邏輯。
 */
import { db, doc, runTransaction } from './firebase.js';
import { escapeHtml, generateId, taipeiDay, getMemberName } from './utils.js';
import { UI } from '../shared.js';
import { clearList, filterButtons, pagedRows } from './record-list.js';
import { ledgerRows, findLedgerRows, cleanDescription } from './ledger.js';
import { showNotification, closeModal, fillPayerSelect } from './ui.js';
import {
    calculateAccountingSummary,
    getPaybackMethod,
    normalizeAccountingSource
} from './accounting-calculations.js';

function updateYearOptions(select, rows) {
    const current = select.value;
    const years = new Set(rows.map(row => row.year));
    if (current) years.add(current); // keep an active filter if its last matching row was edited
    const sorted = [...years].sort().reverse().filter(year => year !== 'unknown');
    if (years.has('unknown')) sorted.push('unknown');
    const key = sorted.join(',');
    if (select.dataset.years === key) return;
    select.replaceChildren(new Option('全部年份', ''), ...sorted.map(year =>
        new Option(year === 'unknown' ? '日期待確認' : year + ' 年', year)));
    select.value = current;
    select.dataset.years = key;
}

function accountingColumns() {
    const placeholder = '<span class="list-muted">—</span>';
    return [
        { className: 'acc-date', render: row => row.date || '日期待確認' },
        { className: 'acc-item', render: row =>
            `<strong>${escapeHtml(row.description || '未填項目')}</strong><small>${escapeHtml(row.type)}</small>` },
        { className: 'acc-amount', render: row => escapeHtml(row.amount) },
        { className: 'acc-payer', render: row => escapeHtml(row.payer || '未指定') },
        { className: 'acc-recharge', render: ({ item, waiting }) => item.Type !== 'School'
            ? placeholder : waiting ? '<span class="acc-wait">未回沖</span>' : taipeiDay(item.Recharge_Date) || '日期待確認' },
        { className: 'acc-payback', render: ({ item, debt }) => {
            if (debt) return '<span class="acc-debt">未還款</span>';
            if (item.Payer === 'Fund' || !item.Payback_Date) return placeholder;
            const method = getPaybackMethod(item) === 'Cash' ? '現金' : '戶頭';
            return `<span class="accounting-payback-display">${taipeiDay(item.Payback_Date) || '日期待確認'}<small>${method}</small></span>`;
        }},
        { className: 'acc-edit', render: ({ item, description }) =>
            `<button type="button" class="btn btn-sm btn-secondary" data-id="${escapeHtml(item.Txn_ID)}"
                onclick="app.openAccModal(this.dataset.id)" aria-label="編輯帳務 · ${escapeHtml(description)}">編輯</button>` }
    ];
}

export const accountingModule = {

    getAccountingSummary: function() {
        return calculateAccountingSummary(this.data.accounting);
    },

    getDebtSummary: function() {
        const debts = new Map();
        this.data.accounting.forEach(acc => {
            const isDebt = acc.Payer !== 'Fund'
                && !acc.Payback_Date
                && (acc.Type === 'School' || acc.Type === 'Lab');
            if (!isDebt) return;
            const name = getMemberName(this.data.members, acc.Payer);
            debts.set(name, (debts.get(name) || 0) + Math.abs(parseFloat(acc.Amount) || 0));
        });
        return [...debts.entries()]
            .map(([name, amount]) => ({ name, amount }))
            .sort((a, b) => b.amount - a.amount);
    },

    // === 篩選控制 ===
    setAccFilter: function(status) {
        this.accFilterStatus = status;
        this.updateAccFilterUI();
        this.renderAccounting();
    },

    updateAccFilterUI: function() {
        filterButtons('#page-accounting [data-acc-val]', this.accFilterStatus, 'accVal');
    },

    // === 計算儀表板數字 (相容舊資料版) ===
    calcDashboard: function() {
        const summary = this.getAccountingSummary();
        const setCurrency = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.innerText = "$" + value.toLocaleString('zh-TW');
        };
        setCurrency('val-balance', summary.totalBalance);
        setCurrency('val-bank', summary.bankBalance);
        setCurrency('val-cash', summary.cashBalance);
        setCurrency('val-payable', summary.payable);
        setCurrency('val-receivable', summary.receivable);
    },

    // 顯示欠款明細（持久對話框）
    showDebtsDetail: function() {
        const rows = this.getDebtSummary();
        const tbody = document.getElementById('debt-detail-tbody');
        const total = document.getElementById('debt-detail-total');
        const modal = document.getElementById('debt-detail-modal');
        if (!tbody || !total || !modal) return;

        const escapeText = value => String(value ?? '').replace(/[&<>'"]/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[character]);
        tbody.innerHTML = rows.length
            ? rows.map(item => `<tr><td>${escapeText(item.name)}</td><td class="debt-amount">$${item.amount.toLocaleString('zh-TW')}</td></tr>`).join('')
            : '<tr><td colspan="2" class="empty">目前沒有待還款紀錄</td></tr>';
        total.textContent = `$${rows.reduce((sum, item) => sum + item.amount, 0).toLocaleString('zh-TW')}`;
        modal.classList.remove('hidden');
    },

    showDebtTransactions: function() {
        this.closeModal('debt-detail-modal');
        delete document.getElementById('acc-results').dataset.query;
        this.resetAccountingFilters('Debt');
        document.getElementById('acc-results').scrollIntoView({ block: 'start' });
    },

    resetAccountingFilters(status = 'All') {
        document.getElementById('search-acc').value = '';
        document.getElementById('acc-year').value = '';
        this.setAccFilter(status);
    },

    renderAccounting: function() {
        const tbody = document.getElementById('acc-tbody');
        if (!tbody) return;
        const dashboard = document.querySelector('#page-accounting .dashboard-cards');
        const year = document.getElementById('acc-year');
        const search = document.getElementById('search-acc');
        const status = this.realtimeLoadState.accounting;
        dashboard.hidden = this.currentRole !== 'Admin' || status !== 'loaded';
        if (this.currentRole !== 'Admin') {
            clearList('acc');
            search.value = '';
            year.value = '';
            updateYearOptions(year, []);
            this.accFilterStatus = 'All';
            this.updateAccFilterUI();
            tbody.innerHTML = this.guestGuardHtml;
            return;
        }
        if (status !== 'loaded') {
            clearList('acc', status === 'error' ? '帳務讀取失敗，請在上方重試。' : '載入帳務中…');
            tbody.replaceChildren();
            return;
        }
        const rows = ledgerRows(this.data.accounting, this.data.members);
        updateYearOptions(year, rows);
        const filter = this.accFilterStatus;
        const term = search.value.trim();
        const filtered = findLedgerRows(rows, term, year.value, filter);
        const active = term || year.value || filter !== 'All';
        const page = pagedRows('acc', filtered, {
            query: [term, year.value, filter],
            label: active ? '篩選結果' : '全部收支',
            clear: active && (() => this.resetAccountingFilters()),
            cached: this.listCache?.accounting,
            render: () => this.renderAccounting()
        });
        UI.renderTable({
            containerId: 'acc-tbody', data: page, columns: accountingColumns(),
            emptyMessage: active ? '查無符合條件的收支' : '尚無收支紀錄',
            onRowClick: row => this.openAccModal(String(row.item.Txn_ID || ''))
        });
    },

    openAccModal: function(id = null) {
        if (this.currentRole !== 'Admin') return;
        const modal = document.getElementById('acc-modal');
        const btnDel = document.getElementById('btn-del-a');
        const inputs = document.querySelectorAll('#acc-modal input, #acc-modal select, #acc-modal textarea');
        const acc = id ? this.data.accounting.find(x => String(x.Txn_ID) === id) : null;

        if (id !== null && !acc) {
            showNotification('找不到該筆帳務紀錄，請重新整理頁面。', 'error');
            return;
        }
        
        document.getElementById('invoice-assets').open = false;
        document.querySelector('#invoice-assets > div').replaceChildren();
        this.editingAccount = acc;
        fillPayerSelect('Acc_Payer', this.data.members, acc?.Payer || 'Fund');
        inputs.forEach(el => el.value = '');

        if (id) {
            document.getElementById('a-modal-title').innerText = "編輯帳務";
            if (btnDel) btnDel.classList.remove('hidden');
            
            document.getElementById('Txn_ID').value = acc.Txn_ID;
            document.getElementById('Acc_Type').value = acc.Type === 'Deposit' ? 'Income'
                : acc.Type === 'Withdrawal' ? 'Withdraw' : acc.Type;
            document.getElementById('Acc_Date').value = taipeiDay(acc.Date);
            document.getElementById('Acc_Description').value = cleanDescription(acc.Description);
            document.getElementById('Acc_Amount').value = acc.Amount;
            document.getElementById('Acc_Payer').value = acc.Payer;
            document.getElementById('Recharge_Date').value = taipeiDay(acc.Recharge_Date);
            document.getElementById('Payback_Date').value = taipeiDay(acc.Payback_Date);
            document.getElementById('Invoice_Link').value = acc.Invoice_Link || '';
            document.getElementById('Acc_Remark').value = acc.Remark || '';
            this.setFundSource(normalizeAccountingSource(acc.Fund_Source));
            this.setPaybackMethod(getPaybackMethod(acc));
        } else {
            document.getElementById('a-modal-title').innerText = "新增帳務";
            if (btnDel) btnDel.classList.add('hidden');
            document.getElementById('Txn_ID').value = generateId('ACC');
            document.getElementById('Acc_Date').value = taipeiDay(new Date());
            document.getElementById('Acc_Type').value = 'School';
            document.getElementById('Acc_Payer').value = 'Fund';
            this.setFundSource('Bank');
            this.setPaybackMethod('Bank');
        }
        
        this.handleAccTypeChange(Boolean(acc));
        if (modal) modal.classList.remove('hidden');
    },

    // 控制扣款來源按鈕的 UI 與取值
    setFundSource: function(source) {
        const fsInput = document.getElementById('Fund_Source');
        if (fsInput) fsInput.value = source;
        
        const btnBank = document.getElementById('btn-fs-bank');
        const btnCash = document.getElementById('btn-fs-cash');
        if (btnBank) {
            if(source === 'Bank') btnBank.classList.add('active'); else btnBank.classList.remove('active');
        }
        if (btnCash) {
            if(source === 'Cash') btnCash.classList.add('active-success'); else btnCash.classList.remove('active-success');
        }
        btnBank?.setAttribute('aria-pressed', String(source === 'Bank'));
        btnCash?.setAttribute('aria-pressed', String(source === 'Cash'));
    },

    setPaybackMethod: function(method) {
        const normalized = normalizeAccountingSource(method);
        const input = document.getElementById('Payback_Method');
        if (input) input.value = normalized;

        const bankButton = document.getElementById('btn-pm-bank');
        const cashButton = document.getElementById('btn-pm-cash');
        bankButton?.classList.toggle('active', normalized === 'Bank');
        cashButton?.classList.toggle('active-success', normalized === 'Cash');
        bankButton?.setAttribute('aria-pressed', String(normalized === 'Bank'));
        cashButton?.setAttribute('aria-pressed', String(normalized === 'Cash'));
    },

    // === UI 連動：類型改變時 ===
    handleAccTypeChange: function(openingExisting = false) {
        const type = document.getElementById('Acc_Type').value;
        const divRecharge = document.getElementById('grp-recharge');
        const payerSelect = document.getElementById('Acc_Payer');
        const descInput = document.getElementById('Acc_Description');
        
        // 只有 School 需要回沖日期
        divRecharge.hidden = type !== 'School';

        // Preserve original descriptions when opening a historical transaction.
        if (!openingExisting) {
            if (type === 'Withdraw') descInput.value = '銀行提款';
            else if (type === 'Income') descInput.value = '匯入公積金';
            else if (['銀行提款', '匯入公積金'].includes(cleanDescription(descInput.value))) descInput.value = '';
        }
        if (type === 'Withdraw') this.setFundSource('Bank');

        // ★ 核心修復：提款或匯入，強制 Payer 鎖定為 Fund (公積金)
        if (type === 'Withdraw' || type === 'Income') {
            payerSelect.value = 'Fund';
            payerSelect.disabled = true;
        } else {
            payerSelect.disabled = false;
        }
        
        this.handleAccPayerChange(); 
    },

    // === UI 連動：代墊人改變時 ===
    handleAccPayerChange: function() {
        const payer = document.getElementById('Acc_Payer').value;
        const type = document.getElementById('Acc_Type').value;
        const divPayback = document.getElementById('grp-payback');
        const divFundSource = document.getElementById('grp-fund-source');

        // 還款日期：只有在代墊人不是 Fund 且「不是匯入/提款」時才顯示
        if (payer === 'Fund' || type === 'Income' || type === 'Withdraw') {
            divPayback.style.display = 'none';
        } else {
            divPayback.style.display = 'grid';
        }

        // 資金來源 (戶頭/現金) 顯示邏輯：
        if (type === 'Withdraw') {
            // 提款固定是 Bank -> Cash，不需要給 User 選
            divFundSource.style.display = 'none';
        } else if (type === 'Income' || payer === 'Fund') {
            // 匯入(Income)，或由公積金直接扣款時，必須顯示讓 User 選 Bank 或 Cash
            divFundSource.style.display = 'flex';
        } else {
            divFundSource.style.display = 'none'; 
        }
    },

    saveAccounting: async function() {
        let rawAmount = parseFloat(document.getElementById('Acc_Amount').value);
        const type = document.getElementById('Acc_Type').value;

        if (isNaN(rawAmount)) rawAmount = 0;

        // 自動正負號邏輯
        if (type === 'School' || type === 'Lab') {
            rawAmount = -Math.abs(rawAmount); 
        } else {
            rawAmount = Math.abs(rawAmount);  
        }

        const fundSourceVal = document.getElementById('Fund_Source').value || 'Bank';
        const paybackMethodVal = document.getElementById('Payback_Method').value || 'Bank';
        
        // ★ 強制防呆：如果是匯入或提款，直接從後端將代墊人鎖定為公積金 (Fund)
        let finalPayer = document.getElementById('Acc_Payer').value;
        if (type === 'Income' || type === 'Withdraw') {
            finalPayer = 'Fund';
        }

        const txnId = document.getElementById('Txn_ID').value;
        const original = this.editingAccount;
        const isNew = !original;
        const now = new Date().toISOString();

        const payload = {
            Txn_ID: txnId,
            Type: type,
            Date: document.getElementById('Acc_Date').value,
            Description: document.getElementById('Acc_Description').value,
            Amount: rawAmount,
            Payer: finalPayer,
            Recharge_Date: document.getElementById('Recharge_Date').value,
            Payback_Date: document.getElementById('Payback_Date').value,
            Payback_Method: paybackMethodVal,
            Invoice_Link: document.getElementById('Invoice_Link').value,
            Remark: document.getElementById('Acc_Remark').value,
            Fund_Source: fundSourceVal,
            // ★ Phase 3：稽核時間戳
            Updated_At: now
        };
        if (isNew) payload.Created_At = now;

        if (!payload.Description || !payload.Amount) { showNotification("請填寫項目和金額", 'error'); return; }

        const btn = document.getElementById('btn-save-a');
        btn.innerText = "儲存中...";
        btn.disabled = true;

        try {
            const ref = doc(db, "accounting", payload.Txn_ID);
            await runTransaction(db, async tx => {
                const row = await tx.get(ref);
                if (row.exists() === isNew || (!isNew && (original.Txn_ID !== txnId ||
                    row.data().Updated_At !== original.Updated_At || row.data().Payback_Date !== original.Payback_Date))) {
                    throw Error('帳目已由其他人修改或刪除，請重新開啟核對。');
                }
                if (isNew) tx.set(ref, payload);
                else tx.update(ref, payload);
            });
            closeModal('acc-modal');
        } catch (e) {
            showNotification("發生錯誤：" + e.message, 'error');
        } finally {
            btn.innerText = "儲存";
            btn.disabled = false;
        }
    }
};
