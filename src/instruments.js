import { equipmentState } from './equipment-state.js';
import { assetIndex, matchesAsset } from './asset-search.js';
/**
 * GOODLAB — 儀器管理模組
 * Phase 4：從 script.js 抽出儀器管理相關邏輯。
 * 所有方法透過 mixin 混入 app 物件，因此使用 this. 存取共享狀態。
 */
import { db, doc, runTransaction } from './firebase.js';
import { LOCATIONS } from './constants.js';
import { generateId, formatDateForInput, escapeHtml } from './utils.js';
import { UI } from '../shared.js';

export const instrumentsModule = {

    assetLine(item, id, location = '', invoice = false) {
        const code = escapeHtml(id);
        const place = item?.Location && item.Location !== location ? ' · ' + escapeHtml(item.Location) : '';
        const name = escapeHtml(item?.Name || '未填登記名稱');
        return `<div class="asset-line" onclick="event.stopPropagation()">
            ${invoice ? `<strong>產編 ${code}</strong>` : `<button type="button" class="asset-jump" data-id="${code}" onclick="app.openInvDetailsModal(this.dataset.id)">產編 ${code}</button>`}
            <span>登記名稱　${name}${place}</span>
            ${item?.Name ? `<button type="button" class="asset-copy" data-id="${code}" onclick="app.copyAsset(this)">複製產編與名稱</button>` : ''}
        </div>`;
    },

    async copyAsset(button) {
        const item = this.data.inventory.find(i => i.Property_ID === button.dataset.id);
        if (!item?.Name || !['User','Admin'].includes(this.currentRole)) return;
        const text = item.Property_ID + ' ' + item.Name;
        try {
            await navigator.clipboard.writeText(text);
            this.showNotification('已複製產編與登記名稱', 'success');
        } catch {
            window.prompt('請手動複製產編與登記名稱', text);
        }
    },

    renderInvoiceAssets() {
        const target = document.querySelector('#invoice-assets > div');
        const query = document.getElementById('invoice-query').value.trim();
        target.replaceChildren();
        if (!query || this.currentRole !== 'Admin') return;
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

    // === 儀器排序切換 ===
    sortInstruments: function(key) {
        if (this.sortState.key === key) {
            this.sortState.direction = this.sortState.direction === 'asc' ? 'desc' : 'asc';
        } else {
            this.sortState.key = key;
            this.sortState.direction = 'asc';
        }
        this.renderInstruments();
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
            tbody.innerHTML = this.guestGuardHtml;
            return;
        }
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

        const sortKey = this.sortState.key;
        const dir = this.sortState.direction === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            let valA = a[sortKey] || ''; let valB = b[sortKey] || '';
            if (sortKey === 'Is_Active') { valA = a.Is_Active ? 1 : 0; valB = b.Is_Active ? 1 : 0; }
            return valA > valB ? dir : (valA < valB ? -dir : 0);
        });

        const columns = [
                { 
                    width: '80px', align: 'center', 
                    render: row => {
                        const title = equipmentState(row, this.data.logs, this.realtimeLoadState.logs === 'loaded' && (!this.approvedAccessEnabled || this.activeLogScope === 'All'));
                        const color = ['正常運作','可使用（追蹤中）'].includes(title) ? 'var(--success)' : 'var(--danger)';
                        return `<span class="instrument-status" style="color:${color}"><i class="ph-fill ph-circle" aria-hidden="true"></i>${title}</span>`;
                    } 
                },
                { 
                    render: row => {
                        let html = `<strong>${escapeHtml(row.Name)}</strong>`;
                        const manualUrl = /^https?:\/\/[^\s]+$/i.test(String(row.Manual_Link || '').trim()) ? String(row.Manual_Link).trim() : '';
                        if (manualUrl) html += `<a class="instrument-manual-link" href="${escapeHtml(manualUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()"><i class="ph ph-book-open" aria-hidden="true"></i>使用手冊<span class="sr-only">：${escapeHtml(row.Name)}，開啟新分頁</span></a>`;
                        html += `<details class="instrument-contact-mobile"><summary>負責人與聯絡資訊</summary><p>負責人：${escapeHtml(this.getMemberName(row.Manager_ID) || '尚未指定')}</p><p>廠商：${escapeHtml(row.Vendor_Info || '尚未填寫')}</p></details>`;
                        if (row.Linked_Property_IDs && row.Linked_Property_IDs.length > 0) {
                            for (const id of row.Linked_Property_IDs) {
                                const item = properties.get(id);
                                html += item ? this.assetLine(item, id, row.Location)
                                    : `<small class="asset-missing">產編 ${escapeHtml(id)} · 清冊無對應資料</small>`;
                            }
                        } else html += '<small class="asset-missing">尚未關聯產編</small>';
                        return html;
                    }
                },
                { width: '120px', render: row => escapeHtml(row.Location || '-') },
                { width: '150px', className: 'hide-mobile', render: row => escapeHtml(row.Vendor_Info || '-') },
                { width: '120px', className: 'hide-mobile', render: row => escapeHtml(this.getMemberName(row.Manager_ID)) }
        ];
        if (isAdmin) {
            columns.push({ width: '80px', align: 'center', render: row => `<button type="button" aria-label="編輯${escapeHtml(row.Name)}" onclick="event.stopPropagation(); app.openInstModal('${escapeHtml(row.Instrument_ID)}')" class="btn btn-sm btn-secondary"><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>` });
        }

        UI.renderTable({
            containerId: 'inst-tbody',
            data: filtered,
            columns,
            emptyMessage: unlinked.length ? "未找到儀器，下方有未關聯的產編。" : "查無符合的儀器資料",
            onRowClick: (rowData, tr) => this.toggleInstLogs(rowData, tr)
        });
    },

    // === 2. 點擊展開儀器維修歷史 (In-Memory Cache 實作) ===
    toggleInstLogs: function(instData, tr) {
        // 如果已經展開了，就關閉它
        const nextTr = tr.nextElementSibling;
        if (nextTr && nextTr.classList.contains('sub-row')) {
            nextTr.remove(); 
            return;
        }

        // 關閉其他已展開的面板 (保持畫面乾淨)
        document.querySelectorAll('.sub-row').forEach(el => el.remove());

        // 從記憶體中過濾該儀器的所有 logs (零延遲、不消耗 Firebase 讀取數)
        const logs = this.data.logs.filter(log => log.Instrument_ID === instData.Instrument_ID)
            .sort((a,b) => String(b.Date_Reported || '').localeCompare(String(a.Date_Reported || '')));
        
        // 組合子面板 HTML
        let logsHtml = `<div style="padding: 15px; background: var(--bg-hover); border-radius: var(--radius-sm); border-left: 4px solid var(--primary); margin: 5px 0;">`;
        
        logsHtml += `<p>發現異常請先停止使用，記下發生時間與現象，聯絡${escapeHtml(instData.Manager_ID ? this.getMemberName(instData.Manager_ID) : '管理員')}，由管理員登錄維修。</p>`;
        if (logs.length === 0) {
            logsHtml += `<div style="color: var(--text-muted); font-size: 0.9rem;"><i class="ph ph-info"></i> 此儀器目前無任何維修紀錄。</div>`;
        } else {
            logsHtml += `<strong style="display:block; margin-bottom:10px; font-size:0.95rem; color:var(--primary);"><i class="ph ph-clock-counter-clockwise"></i> 歷史維修紀錄 (${logs.length} 筆)</strong>`;
            
            // ★ 加入 table-layout: fixed，並為欄位分配精準比例
            logsHtml += `<table style="width:100%; font-size:0.9rem; margin:0; background: white; box-shadow: var(--shadow-sm); table-layout: fixed;">`;
            // ★ 修改表頭：給解決方案加上 hide-mobile
            logsHtml += `<tr style="background: #f1f5f9;">
                <th style="padding: 8px; width: 100px;">日期</th>
                <th style="padding: 8px; width: auto;">問題描述</th>
                <th style="padding: 8px; width: 30%;" class="hide-mobile">解決方案</th>
                <th style="padding: 8px; width: 80px; text-align: center;">狀態</th>
            </tr>`;
            
            logs.sort((a,b) => new Date(b.Date_Reported) - new Date(a.Date_Reported)).forEach(log => {
                const isClosed = log.Status === 'Closed';
                const color = isClosed ? 'var(--success)' : 'var(--danger)';
                const titleText = isClosed ? '已結案' : '待處理';
                const statusIcon = `<span style="color: ${color};" title="${titleText}"><i class="ph-fill ph-circle" style="font-size:1.2rem;"></i></span>`;
                
                const dateFormatted = log.Date_Reported ? log.Date_Reported.split('T')[0].split(' ')[0] : '-';

                // ★ 修改行資料：讓整行可點擊，加入 mobile-truncate 與 hide-mobile
                logsHtml += `<tr style="cursor: pointer;" data-log="${escapeHtml(log.Log_ID)}" onclick="app.openLogModal(this.dataset.log, true)" title="點擊檢視詳細紀錄">
                    <td style="padding: 8px; border-bottom: 1px solid var(--border-color);">${dateFormatted}</td>
                    <td style="padding: 8px; border-bottom: 1px solid var(--border-color);">
                        <div class="mobile-truncate" style="max-width: 150px;">${escapeHtml(log.Problem_Desc)}</div>
                    </td>
                    <td style="padding: 8px; border-bottom: 1px solid var(--border-color);" class="hide-mobile">${escapeHtml(log.Solution || '-')}</td>
                    <td style="padding: 8px; border-bottom: 1px solid var(--border-color); text-align: center;">${statusIcon}</td>
                </tr>`;
            });
            logsHtml += `</table>`;
        }
        logsHtml += `</div>`;

        // 插入子列到表格中
        const subTr = document.createElement('tr');
        subTr.className = 'sub-row';
        subTr.innerHTML = `<td colspan="6" style="padding: 0; border: none;">${logsHtml}</td>`;
        tr.after(subTr);
    },

    // === Modal 內的產編標籤系統 ===
    renderModalInstTags: function() {
        const container = document.getElementById('Modal_Linked_Tags');
        if (!container) return;

        if (this.currentEditingInstTags.length === 0) {
            container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.9rem; padding: 20px; text-align: center; border: 1px dashed var(--border-color); border-radius: 8px;">目前無關聯的產編</div>';
            return;
        }

        container.innerHTML = this.currentEditingInstTags.map(pid => {
            const invItem = this.data.inventory.find(inv => inv.Property_ID === pid);
            const propName = invItem ? invItem.Name : '未知財產名稱';

            return `
            <div class="inv-tag">
                <span class="inv-tag-name">${escapeHtml(propName)}</span>
                <span class="inv-tag-id">${escapeHtml(pid)}</span>
                <button type="button" aria-label="解除關聯" class="inv-tag-remove ph ph-x" data-id="${escapeHtml(pid)}" onclick="app.removeModalInstTag(this.dataset.id)"></button>
            </div>`;
        }).join('');
    },

    removeModalInstTag(pid) {
        this.currentEditingInstTags = this.currentEditingInstTags.filter(id => id !== pid);
        this.renderModalInstTags();
    },

    findPropertyTags(value) {
        const results = document.getElementById('property-results');
        results.replaceChildren();
        const term = value.trim().toLowerCase();
        if (!term) return;
        const linked = new Set(this.data.instruments.filter(i => i.Instrument_ID !== this.editingInstrument?.Instrument_ID).flatMap(i => i.Linked_Property_IDs || []));
        const matches = this.data.inventory.filter(item => item.Property_ID !== '_SETTINGS_' &&
            [item.Property_ID, item.Name, item.Model].join(' ').toLowerCase().includes(term));
        for (const item of matches.slice(0, 10)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'asset-jump';
            button.disabled = linked.has(item.Property_ID) || this.currentEditingInstTags.includes(item.Property_ID);
            button.textContent = [item.Property_ID, item.Name, item.Location, button.disabled ? '已關聯' : '加入'].filter(Boolean).join(' · ');
            button.onclick = () => {
                this.currentEditingInstTags.push(item.Property_ID);
                this.renderModalInstTags();
                document.getElementById('property-picker').value = '';
                results.replaceChildren();
            };
            results.append(button);
        }
        if (!matches.length) results.textContent = '找不到符合的產編';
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

    // === 儀器狀態專用控制函式 ===
    setInstActive: function(isActive) {
        this.currentInstIsActive = isActive; // ★ Phase 2：改用狀態變數，移除字串布林轉換
        const btnTrue = document.getElementById('btn-inst-active-true');
        const btnFalse = document.getElementById('btn-inst-active-false');
        
        if (isActive) {
            if(btnTrue) { 
                btnTrue.classList.add('active-success'); 
                btnTrue.innerHTML = '<i class="ph-fill ph-check-circle"></i> 正常運作'; 
            }
            if(btnFalse) { 
                btnFalse.classList.remove('active-danger'); 
                btnFalse.innerHTML = '<i class="ph ph-x-circle"></i> 報廢停用'; 
            }
        } else {
            if(btnFalse) { 
                btnFalse.classList.add('active-danger'); 
                btnFalse.innerHTML = '<i class="ph-fill ph-x-circle"></i> 報廢停用'; 
            }
            if(btnTrue) { 
                btnTrue.classList.remove('active-success'); 
                btnTrue.innerHTML = '<i class="ph ph-check-circle"></i> 正常運作'; 
            }
        }
    },

    // === 更新 openInstModal (確保打開時按鈕顏色正確) ===
    openInstModal: function(id = null) {
        if (this.currentRole !== 'Admin') return;
        const modal = document.getElementById('inst-modal');
        const btnDel = document.getElementById('btn-del-i');
        const inputs = document.querySelectorAll('#inst-modal input, #inst-modal select');
        const inst = id ? this.data.instruments.find(x => x.Instrument_ID === id) : null;

        if (id && !inst) {
            this.showNotification('找不到該筆儀器資料，請重新整理頁面。', 'error');
            return;
        }
        
        this.editingInstrument = inst;
        document.getElementById('property-results').replaceChildren();
        this.fillMemberSelect('Manager_ID', inst?.Manager_ID || '');
        const locSelect = modal.querySelector('#Location');
        // ★ Phase 2：改用 constants.js 的 LOCATIONS 常數，不再動態從資料建構
        locSelect.innerHTML = '<option value="">請選擇區域</option>' + LOCATIONS.map(loc => `<option value="${loc}">${loc}</option>`).join('');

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
            manual.focus();
            return;
        }
        
        const payload = {};
        // ★ 修復核心：強制手動將 ID 寫入，避免被過濾器漏掉
        payload.Instrument_ID = id;

        // 抓取其他表單內容，略過 Property_ID、Instrument_ID 和 Is_Active（Is_Active 改用狀態變數）
        document.querySelectorAll('#inst-modal input, #inst-modal select').forEach(el => {
            if (el.id && el.id !== 'property-picker' && el.id !== 'Property_ID' && el.id !== 'Instrument_ID' && el.id !== 'Is_Active') {
                payload[el.id] = el.value;
            }
        });
        // ★ Phase 2：直接使用狀態變數，寫入原生 Boolean（不再依賴 hidden input 字串）
        payload.Is_Active = this.currentInstIsActive;

        // 寫入我們編輯好的標籤陣列
        payload.Linked_Property_IDs = this.currentEditingInstTags;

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
