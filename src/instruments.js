import { equipmentState } from './equipment-state.js';
import { assetIndex, matchesAsset } from './asset-search.js';
/**
 * GOODLAB — 儀器管理模組
 * Phase 4：從 script.js 抽出儀器管理相關邏輯。
 * 所有方法透過 mixin 混入 app 物件，因此使用 this. 存取共享狀態。
 */
import { db, doc, runTransaction } from './firebase.js';
import { LOCATIONS } from './constants.js';
import { escapeHtml, taipeiDay } from './utils.js';
import { resultCount } from './record-list.js';
import { UI } from '../shared.js';

export const instrumentsModule = {

    assetLine(item, id, location = '', invoice = false) {
        const code = escapeHtml(id);
        const place = item?.Location && item.Location !== location ? ' · ' + escapeHtml(item.Location) : '';
        const name = escapeHtml(item ? item.Name || '未填登記名稱' : '清冊無對應資料');
        const number = invoice || !item ? `<strong>${code}</strong>`
            : `<button type="button" class="asset-jump" data-id="${code}" aria-label="查看產編 ${code}" onclick="app.openInvDetailsModal(this.dataset.id)">${code}</button>`;
        return `<div class="asset-line" onclick="event.stopPropagation()">
            <div class="asset-info">${number}<span>${name}${place}</span></div>
            ${item?.Name ? `<button type="button" class="asset-copy" data-id="${code}" title="複製產編與名稱" aria-label="複製產編與名稱，${code} ${name}" onclick="app.copyAsset(this)"><i class="ph ph-copy" aria-hidden="true"></i></button>` : ''}
        </div>`;
    },

    instrumentAssets(row, properties, term) {
        const ids = row.Linked_Property_IDs || [];
        if (!ids.length) return '<small class="asset-missing">尚未關聯產編</small>';
        const line = id => this.assetLine(properties.get(id), id, row.Location);
        if (ids.length === 1) return line(ids[0]);

        // Only expand a search that needs the property details to explain the match.
        const searchAssets = term && !matchesAsset(null, [row], term);
        const hits = [], rest = [];
        for (const id of ids) {
            const match = searchAssets && matchesAsset(properties.get(id) || { Property_ID: id }, [row], term);
            (match ? hits : rest).push(id);
        }
        return `<details class="inst-assets" onclick="event.stopPropagation()" ${hits.length ? 'open' : ''}>
            <summary><i class="ph ph-tag" aria-hidden="true"></i>產編 ${ids.length} 筆${hits.length ? `<small>符合 ${hits.length} 筆</small>` : ''}<i class="ph ph-caret-down" aria-hidden="true"></i></summary>
            ${hits.length ? `<div class="asset-hits">${hits.map(line).join('')}</div>` : ''}${rest.map(line).join('')}
        </details>`;
    },

    async copyAsset(button) {
        const item = this.data.inventory.find(i => i.Property_ID === button.dataset.id);
        if (!item?.Name || !['User','Admin'].includes(this.currentRole)) return;
        const text = item.Property_ID + ' ' + item.Name;
        try {
            await navigator.clipboard.writeText(text);
            if (!button.isConnected) return;
            const icon = button.querySelector('i');
            const label = button.getAttribute('aria-label');
            icon.className = 'ph ph-check';
            button.disabled = true;
            button.setAttribute('aria-label', '已複製');
            setTimeout(() => {
                icon.className = 'ph ph-copy';
                button.disabled = false;
                button.setAttribute('aria-label', label);
            }, 1500);
        } catch {
            window.prompt('請手動複製產編與登記名稱', text);
        }
    },

    updateInvoiceLookup() {
        const active = this.currentRole === 'Admin' && document.getElementById('invoice-assets').open
            && !!document.getElementById('invoice-query').value.trim();
        if (this.approvedAccessEnabled && active !== !!this.invoiceLookup) {
            this.invoiceLookup = active;
            this.syncRealtimeListeners(this.currentRole);
        }
        this.renderInvoiceAssets();
    },

    renderInvoiceAssets() {
        const target = document.querySelector('#invoice-assets > div');
        const query = document.getElementById('invoice-query').value.trim();
        target.replaceChildren();
        if (!query || this.currentRole !== 'Admin' || !document.getElementById('invoice-assets').open) return;
        const states = [this.realtimeLoadState.inventory, this.realtimeLoadState.instruments];
        if (!states.every(state => state === 'loaded')) {
            target.textContent = states.includes('error') ? '設備或產編讀取失敗，請重試。' : '載入中…';
            return;
        }
        const { properties, owners } = assetIndex(this.data.inventory, this.data.instruments);
        const rows = [];
        for (const [id, item] of properties) {
            const linked = owners.get(id) || [];
            if (!matchesAsset(item, linked, query)) continue;
            const aliases = linked.map(i => i.Name).join('、');
            rows.push(`<div>${escapeHtml(aliases || '未關聯儀器')}${this.assetLine(item, id, '', true)}</div>`);
        }
        target.innerHTML = rows.join('') || '查無產編，請改用登記名稱、型號或位置查詢。';
    },

    instrumentState(row) {
        const loaded = this.realtimeLoadState.logs === 'loaded' && (!this.approvedAccessEnabled || this.activeLogScope === 'All');
        return equipmentState(row, this.data.logs, loaded);
    },

    instrumentStatus(title) {
        const tone = title === '正常運作' ? 'recent' : title === '暫停使用' ? 'missing'
            : title === '報廢停用' ? 'inactive' : title === '可使用（追蹤中）' ? 'tracking' : 'previous';
        return `<span class="instrument-status ${tone}" title="${title}"><span${tone === 'recent' ? ' class="sr-only"' : ''}>${title}</span></span>`;
    },

    // === 1. 儀器渲染 ===
    renderInstruments: function() {
        const tbody = document.getElementById('inst-tbody');
        if (!tbody) return;

        const extra = document.getElementById('unlinked-assets');
        extra.hidden = true;
        extra.querySelector('div').replaceChildren();
        this.renderInvoiceAssets();
        if (!['Admin', 'User'].includes(this.currentRole)) {
            resultCount('inst', '');
            tbody.innerHTML = this.guestGuardHtml;
            return;
        }
        if (!document.getElementById('inst-modal').classList.contains('hidden')) this.updateInstUseNote();
        const term = document.getElementById('search-inst').value.trim().toLowerCase();
        const { properties, owners } = assetIndex(this.data.inventory, this.data.instruments);
        const locFilter = document.getElementById('filter-inst-location').value;
        const isAdmin = this.currentRole === 'Admin';
        const actionHeader = document.querySelector('.inst-actions-header');
        if (actionHeader) actionHeader.style.display = isAdmin ? '' : 'none';

        const unlinked = [...properties.values()].filter(item => !owners.has(item.Property_ID)
            && (!locFilter || item.Location === locFilter) && matchesAsset(item, [], term));
        if (unlinked.length) {
            extra.hidden = false;
            if (extra.dataset.term !== term) extra.open = Boolean(term);
            extra.dataset.term = term;
            extra.querySelector('summary').textContent = '尚未關聯儀器的產編（' + unlinked.length + '）';
            extra.querySelector('div').innerHTML = unlinked.map(item => this.assetLine(item, item.Property_ID)).join('');
        }
        const filtered = this.data.instruments.filter(inst => {
            const ids = inst.Linked_Property_IDs || [];
            return (!locFilter || inst.Location === locFilter) && (matchesAsset(null, [inst], term) ||
                ids.some(id => matchesAsset(properties.get(id) || {Property_ID:id}, [inst], term)));
        });

        const scope = [this.realtimeLoadState.instruments, this.realtimeLoadState.inventory];
        const summary = scope.includes('error') ? '設備或產編讀取失敗，請在上方重試。'
            : scope.includes('loading') ? '載入儀器與產編中…'
            : `儀器 ${filtered.length} 台` + (unlinked.length ? ` · 未關聯產編 ${unlinked.length} 筆` : '');
        resultCount('inst', summary, (term || locFilter) && (() => {
            document.getElementById('search-inst').value = '';
            document.getElementById('filter-inst-location').value = '';
            this.renderInstruments();
        }));

        const states = new Map(filtered.map(row => [row, this.instrumentState(row)]));
        const sortKey = this.sortState.key;
        const dir = this.sortState.direction === 'asc' ? 1 : -1;
        const order = ['暫停使用', '維修中，請先確認', '狀態待確認', '限制使用', '可使用（追蹤中）', '正常運作', '報廢停用'];
        filtered.sort((a, b) => {
            if (sortKey === 'Is_Active') return dir * (order.indexOf(states.get(a)) - order.indexOf(states.get(b)));
            const valA = a[sortKey] || '', valB = b[sortKey] || '';
            return valA > valB ? dir : (valA < valB ? -dir : 0);
        });

        const columns = [
            { className: 'inst-state', render: row => this.instrumentStatus(states.get(row)) },
            { className: 'inst-identity', render: row => {
                const manual = String(row.Manual_Link || '').trim();
                const name = escapeHtml(row.Name);
                return `<strong>${name}</strong>
                    <details class="instrument-contact-mobile" onclick="event.stopPropagation()">
                        <summary>${escapeHtml(row.Location || '未填區域')} · ${escapeHtml(this.getMemberName(row.Manager_ID) || '未指定負責人')}<i class="ph ph-caret-down" aria-hidden="true"></i></summary>
                        <p>廠商：${escapeHtml(row.Vendor_Info || '尚未填寫')}</p>
                    </details>
                    <div class="inst-links">
                        <button type="button" class="instrument-manual-link inst-history-toggle" aria-expanded="false"><i class="ph ph-wrench" aria-hidden="true"></i>維修紀錄</button>
                        ${/^https?:\/\/[^\s]+$/i.test(manual) ? `<a class="instrument-manual-link" href="${escapeHtml(manual)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()"><i class="ph ph-book-open" aria-hidden="true"></i>使用手冊<span class="sr-only">：${name}，開啟新分頁</span></a>` : ''}
                    </div>`;
            } },
            { className: 'inst-properties', render: row => this.instrumentAssets(row, properties, term) },
            { className: 'hide-mobile', render: row => escapeHtml(row.Location || '-') },
            { className: 'hide-mobile', render: row => escapeHtml(row.Vendor_Info || '-') },
            { className: 'hide-mobile', render: row => escapeHtml(this.getMemberName(row.Manager_ID)) }
        ];
        if (isAdmin) {
            columns.push({ className: 'inst-edit', render: row => `<button type="button" aria-label="編輯${escapeHtml(row.Name)}" data-id="${escapeHtml(row.Instrument_ID)}" onclick="event.stopPropagation(); app.openInstModal(this.dataset.id)" class="btn btn-sm btn-secondary"><i class="ph ph-pencil-simple" aria-hidden="true"></i>編輯</button>` });
        }

        UI.renderTable({
            containerId: 'inst-tbody',
            data: filtered,
            columns,
            emptyMessage: unlinked.length ? "未找到儀器，下方有未關聯的產編。" : "查無符合的儀器資料",
            onRowClick: (rowData, tr) => this.toggleInstLogs(rowData, tr)
        });
        document.querySelectorAll('#inst-tbody .inst-history-toggle').forEach(button => {
            const tr = button.closest('tr');
            button.onclick = () => this.toggleInstLogs(filtered[tr.dataset.index], tr);
        });
    },

    // === 2. 點擊展開儀器維修歷史 (In-Memory Cache 實作) ===
    toggleInstLogs: function(instData, tr) {
        const button = tr.querySelector('.inst-history-toggle');
        const expanded = button.getAttribute('aria-expanded') === 'true';
        const tbody = tr.parentElement;
        tbody.querySelector('.sub-row')?.remove();
        tbody.querySelector('.inst-history-toggle[aria-expanded=true]')?.setAttribute('aria-expanded', 'false');
        if (expanded) return;
        button.setAttribute('aria-expanded', 'true');

        // 從記憶體中過濾該儀器的所有 logs (零延遲、不消耗 Firebase 讀取數)
        const logs = this.data.logs.filter(log => log.Instrument_ID === instData.Instrument_ID)
            .sort((a, b) => taipeiDay(b.Date_Reported).localeCompare(taipeiDay(a.Date_Reported)));
        const loaded = this.realtimeLoadState.logs === 'loaded' && (!this.approvedAccessEnabled || this.activeLogScope === 'All');
        const subTr = document.createElement('tr');
        subTr.className = 'sub-row';
        const history = loaded ? logs.map(log => `
            <button type="button" data-log="${escapeHtml(log.Log_ID)}" onclick="app.openLogModal(this.dataset.log, true)">
                <span>${taipeiDay(log.Date_Reported) || '日期待確認'}</span>
                <strong>${escapeHtml(log.Problem_Desc || '未填寫問題描述')}</strong>
                <span class="${log.Status === 'Closed' ? 'is-closed' : 'is-open'}">${log.Status === 'Closed' ? '已結案' : '待處理'}</span>
                ${log.Solution ? `<small>${escapeHtml(log.Solution)}</small>` : ''}
            </button>`).join('') : '';
        const empty = loaded ? '目前沒有維修紀錄' : this.realtimeLoadState.logs === 'error' ? '維修紀錄讀取失敗' : '載入維修紀錄中…';
        subTr.innerHTML = `<td colspan="${tr.cells.length}"><div class="inst-history">
            <p>發現異常請先停止使用，記下發生時間與現象，聯絡${escapeHtml(instData.Manager_ID ? this.getMemberName(instData.Manager_ID) : '管理員')}，由管理員登錄維修。</p>
            <strong>${history ? '歷史維修紀錄 · ' + logs.length + ' 筆' : empty}</strong>
            ${history}
        </div></td>`;
        tr.after(subTr);
    },

    // Mobile shows one section at a time. Both share the same draft on desktop.
    showInstSection(id) {
        const modal = document.getElementById('inst-modal');
        modal.querySelectorAll('.inst-sections button').forEach(button => {
            const active = button.getAttribute('aria-controls') === id;
            button.setAttribute('aria-pressed', String(active));
            document.getElementById(button.getAttribute('aria-controls')).classList.toggle('selected', active);
        });
        modal.querySelector('.modal-body').scrollTop = 0;
    },

    renderModalInstTags() {
        const container = document.getElementById('Modal_Linked_Tags');
        const selected = new Set(this.currentEditingInstTags);
        const saved = this.editingInstrument?.Linked_Property_IDs || [];
        const ids = [...new Set([...saved, ...selected])];
        // Restoring a link should keep the saved order, including after a new search.
        this.currentEditingInstTags = ids.filter(id => selected.has(id));
        document.querySelectorAll('#inst-modal .inst-count').forEach(el => el.textContent = selected.size);
        const { properties } = assetIndex(this.data.inventory, []);
        container.innerHTML = ids.map(pid => {
            const item = properties.get(pid);
            const removed = !selected.has(pid);
            const action = removed ? '復原關聯' : '解除關聯';
            const name = item ? item.Name || '未填登記名稱' : '清冊無對應資料';
            const code = escapeHtml(pid);
            return `<div class="inv-tag${removed ? ' removed' : ''}">
                <div><strong>${escapeHtml(name)}</strong><small>${code}</small></div>
                <button type="button" title="${action}" aria-label="${action}，${code}" class="inv-tag-remove" data-id="${code}" onclick="app.toggleInstTag(this)">
                    ${removed ? '復原' : '<i class="ph ph-minus-circle" aria-hidden="true"></i>'}
                </button>
            </div>`;
        }).join('') || '<p class="inst-no-matches">尚未關聯產編</p>';
        const picker = document.getElementById('property-picker');
        this.findPropertyTags(picker.value);
    },

    toggleInstTag(button) {
        const id = button.dataset.id;
        const selected = this.currentEditingInstTags;
        const remove = selected.includes(id);
        const container = document.getElementById('Modal_Linked_Tags');
        const index = [...container.querySelectorAll('button')].indexOf(button);
        if (remove) this.currentEditingInstTags = selected.filter(pid => pid !== id);
        else selected.push(id);
        this.renderModalInstTags();
        document.getElementById('inst-link-notice').textContent = `${id} ${remove ? '已移除' : '已復原'}，儲存後生效`;
        const buttons = container.querySelectorAll('button');
        (buttons[index] || buttons[buttons.length - 1] || document.getElementById('property-picker')).focus({preventScroll:true});
    },

    findPropertyTags(value) {
        const results = document.getElementById('property-results');
        results.replaceChildren();
        const term = value.trim();
        if (!term) return;
        const editing = this.editingInstrument?.Instrument_ID;
        const { properties, owners } = assetIndex(this.data.inventory, this.data.instruments);
        const selected = new Set(this.currentEditingInstTags);
        const matches = [];
        for (const [id, item] of properties) {
            if (!matchesAsset(item, [], term)) continue;
            const linked = (item.Linked_Instrument_ID && item.Linked_Instrument_ID !== editing)
                || owners.get(id)?.some(i => i.Instrument_ID !== editing);
            const reason = selected.has(id) ? '已加入' : linked ? '已關聯其他儀器' : '';
            matches.push({ item, reason });
        }
        matches.sort((a, b) => Boolean(a.reason) - Boolean(b.reason));
        for (const { item, reason } of matches) {
            const id = item.Property_ID;
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = Boolean(reason);
            button.innerHTML = `<span>${escapeHtml(item.Name || '未填登記名稱')}<small>${escapeHtml([id, item.Location].filter(Boolean).join(' · '))}</small></span>
                <span>${reason || '加入'}</span>`;
            button.onclick = () => {
                if (this.currentEditingInstTags.includes(id)) return;
                this.currentEditingInstTags.push(id);
                const picker = document.getElementById('property-picker');
                picker.value = '';
                this.renderModalInstTags();
                document.getElementById('inst-link-notice').textContent = id + ' 已加入，儲存後生效';
                picker.focus();
            };
            results.append(button);
        }
        if (!matches.length) results.innerHTML = '<p class="inst-no-matches">找不到符合的產編</p>';
        results.scrollTop = 0;
    },

    async deleteUnlinkedInstrument(id) {
        await runTransaction(db, async tx => {
            const ref = doc(db, 'instruments', id);
            const snapshot = await tx.get(ref);
            if (snapshot.data()?.Linked_Property_IDs?.length) throw Error('請先解除產編關聯並儲存，或將儀器設為停用。');
            tx.delete(ref);
        });
    },

    async saveInstrumentLinks(id, original, payload) {
        const before = original?.Linked_Property_IDs || [];
        const after = payload.Linked_Property_IDs;
        const added = after.filter(pid => !before.includes(pid));
        const removed = before.filter(pid => !after.includes(pid));
        if (added.some(pid => this.data.instruments.some(i => i.Instrument_ID !== id && i.Linked_Property_IDs?.includes(pid)))) {
            throw Error('產編已關聯其他儀器，請先解除原關聯。');
        }
        await runTransaction(db, async tx => {
            const ref = doc(db, 'instruments', id);
            const current = await tx.get(ref);
            const saved = current.data();
            if (current.exists() !== Boolean(original) || JSON.stringify(saved?.Linked_Property_IDs || []) !== JSON.stringify(before)
                || saved?.Location !== original?.Location) throw Error('儀器或關聯已變更，請重新開啟。');
            const updates = [];
            for (const pid of [...added, ...removed]) {
                const property = doc(db, 'inventory', pid);
                const row = await tx.get(property);
                if (!row.exists() && removed.includes(pid)) continue;
                if (!row.exists()) throw Error('查無產編 ' + pid);
                const owner = row.data().Linked_Instrument_ID;
                if (owner && owner !== id) {
                    if (removed.includes(pid)) continue;
                    throw Error('產編已由其他儀器使用，請重新查詢。');
                }
                const link = added.includes(pid);
                const change = { Linked_Instrument_ID: link ? id : null };
                if (link && !row.data().Location && payload.Location) change.Location = payload.Location;
                updates.push([property, change]);
            }
            for (const [property, change] of updates) tx.update(property, change);
            tx.set(ref, payload, { merge: true });
        });
    },

    setInstActive(isActive) {
        this.currentInstIsActive = isActive;
        for (const active of [true, false]) {
            document.getElementById('btn-inst-active-' + active).setAttribute('aria-pressed', String(active === isActive));
        }
        this.updateInstUseNote();
    },

    updateInstUseNote() {
        const note = document.getElementById('inst-use-note');
        const state = this.editingInstrument && this.currentInstIsActive
            ? this.instrumentState({ ...this.editingInstrument, Is_Active: true }) : '';
        note.textContent = state && state !== '正常運作' ? `使用狀態：${state}。使用限制依維修紀錄判定。` : '';
    },

    openInstModal: function(id = null) {
        if (this.currentRole !== 'Admin') return;
        const modal = document.getElementById('inst-modal');
        const btnDel = document.getElementById('btn-del-i');
        const inputs = modal.querySelectorAll('#inst-fields input, #inst-fields select');
        const inst = id ? this.data.instruments.find(x => x.Instrument_ID === id) : null;

        if (id && !inst) {
            this.showNotification('找不到該筆儀器資料，請重新整理頁面。', 'error');
            return;
        }
        
        this.editingInstrument = inst;
        this.showInstSection('inst-fields');
        document.getElementById('property-picker').value = '';
        document.getElementById('inst-link-notice').textContent = '';
        this.fillMemberSelect('Manager_ID', inst?.Manager_ID || '');
        const locSelect = modal.querySelector('#Location');
        // ★ Phase 2：改用 constants.js 的 LOCATIONS 常數，不再動態從資料建構
        locSelect.innerHTML = '<option value="">請選擇區域</option>' + LOCATIONS.map(loc => `<option value="${loc}">${loc}</option>`).join('');

        if (inst?.Location && !LOCATIONS.includes(inst.Location)) locSelect.add(new Option(inst.Location, inst.Location));
        inputs.forEach(el => el.value = '');
        
        if (id) {
            document.getElementById('i-modal-title').innerText = "編輯儀器";
            if (btnDel) btnDel.classList.remove('hidden');
            this.currentEditingInstTags = inst.Linked_Property_IDs ? [...inst.Linked_Property_IDs] : [];

            inputs.forEach(el => {
                if (el.id && inst[el.id] !== undefined) el.value = inst[el.id];
            });
            // ★ 強制寫入 ID
            document.getElementById('Instrument_ID').value = id;
            this.setInstActive(inst.Is_Active);
        } else {
            document.getElementById('i-modal-title').innerText = "新增儀器";
            if (btnDel) btnDel.classList.add('hidden');
            this.currentEditingInstTags = []; 
            document.getElementById('Instrument_ID').value = this.generateId('INST');
            this.setInstActive(true);
        }
        
        this.renderModalInstTags();
        modal.classList.remove('hidden');
    },

    saveInstrument: async function() {
        if (this.currentRole !== 'Admin') return;
        const id = document.getElementById('Instrument_ID').value;
        if (!id) { alert("請輸入儀器 ID"); return; }
        const manual = document.getElementById('Manual_Link');
        if (manual?.value.trim() && !/^https?:\/\/[^\s]+$/i.test(manual.value.trim())) {
            this.showNotification('手冊網址請使用完整的 https:// 或 http:// 連結。', 'error');
            this.showInstSection('inst-fields');
            manual.focus();
            return;
        }
        
        const payload = {};
        // ★ 修復核心：強制手動將 ID 寫入，避免被過濾器漏掉
        payload.Instrument_ID = id;

        document.querySelectorAll('#inst-fields input:not([type="hidden"]), #inst-fields select').forEach(el => {
            payload[el.id] = el.value;
        });
        payload.Is_Active = this.currentInstIsActive;

        // 寫入我們編輯好的標籤陣列
        payload.Linked_Property_IDs = [...this.currentEditingInstTags];

        const btn = document.getElementById('btn-save-i');
        btn.innerText = "儲存中...";
        btn.disabled = true;

        try {
            await this.saveInstrumentLinks(id, this.editingInstrument, payload);
            this.currentEditingInstTags = [];
            
            this.closeModal('inst-modal');
            this.showNotification("儀器儲存成功", "success");
            if (typeof this.renderInstruments === 'function') this.renderInstruments();
            this.renderInventory();
        } catch (e) {
            this.showNotification("發生錯誤: " + e.message, 'error');
        } finally {
            btn.innerText = "儲存";
            btn.disabled = false;
        }
    }
};
