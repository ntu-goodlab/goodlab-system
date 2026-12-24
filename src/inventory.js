import { assetIndex, matchesAsset } from './asset-search.js';
import { loadSpreadsheet } from './spreadsheets.js';
/**
 * GOODLAB — 產編清點模組 (Inventory / Property Management)
 * Phase 4：從 script.js 抽出產編清點、Excel 匯入匯出、關聯作業等邏輯。
 * 所有方法透過 mixin 混入 app 物件，因此使用 this. 存取共享狀態。
 */
import { db, doc, updateDoc, runTransaction } from './firebase.js';
import { LOCATIONS } from './constants.js';
import { UI } from '../shared.js';
import { resultCount } from './record-list.js';
import { generateId, escapeHtml } from './utils.js';
import { parseInventoryRows } from './inventory-import.js';
import { writeInventoryImportChunk } from './inventory-import-access.js';

export const inventoryModule = {

    // ================= 產編篩選 =================

    setInvFilter: function(status) {
        this.invFilterStatus = status;
        document.getElementById('filter-inv-status').value = status;
        this.renderInventory();
    },

    // ================= Excel 兩階段匯入：階段一 (智慧預覽解析) =================

    previewExcel: function(event) {
        if (this.inventoryImportRunning) {
            this.showNotification('匯入仍在進行，請等待目前批次完成。', 'warning');
            return;
        }
        if (this.currentRole !== 'Admin' || this.realtimeLoadState.inventory !== 'loaded') {
            this.showNotification('請等財產資料載入完成後再匯入。', 'warning');
            return;
        }
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const XLSX = await loadSpreadsheet('XLSX');
                if (this.currentRole !== 'Admin') return;
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheet = workbook.Sheets[workbook.SheetNames[0]];

                // ★ 智慧偵測標題列：掃描前 20 行，尋找「財物編號」在哪一行
                const rawArray = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
                let headerIndex = 0;
                for (let i = 0; i < Math.min(rawArray.length, 20); i++) {
                    if (rawArray[i] && rawArray[i].includes('財物編號')) {
                        headerIndex = i;
                        break;
                    }
                }

                // 使用找到的正確標題列 (headerIndex) 開始解析為 JSON
                const rows = XLSX.utils.sheet_to_json(firstSheet, { range: headerIndex, defval: "" });

                this.tempImportPayloads = parseInventoryRows(rows, this.data.inventory);
                this.inventoryImportJob = null;
                if (!this.tempImportPayloads.length) throw new Error('找不到可匯入的資料，請確認標題列與必要欄位。');
                const added = this.tempImportPayloads.filter(item => item._isNew).length;
                const tbody = document.getElementById('import-preview-tbody');
                tbody.innerHTML = this.tempImportPayloads.map(payload => `<tr><td>${escapeHtml(payload.Property_ID)}</td><td>${escapeHtml(payload.Name)}</td><td>${escapeHtml(payload.Original_Location || '-')}</td><td>${payload._isNew ? '新增' : '更新學校資料'}</td></tr>`).join('');
                document.getElementById('preview-count').textContent = this.tempImportPayloads.length;
                document.getElementById('import-summary').textContent = `新增 ${added} 筆、更新 ${this.tempImportPayloads.length - added} 筆。既有位置、備註及盤點狀態會保留；不刪除其他財產。`;
                document.getElementById('import-progress').textContent = '';
                UI.openModal({ modalId: 'import-preview-modal', title: '匯入學校財產清冊' });
            } catch (error) {
                console.error("Excel 解析失敗:", error);
                this.showNotification("檔案格式不正確，請確認必要欄位、重複編號與金額。", 'error');
            } finally {
                event.target.value = ''; // 清空 input 檔案，讓下次選同一個檔案也能觸發
            }
        };
        reader.readAsArrayBuffer(file);
    },

    // ================= Excel 兩階段匯入：階段二 (全量同步寫入) =================

    confirmImport: async function() {
        if (this.inventoryImportRunning || this.currentRole !== 'Admin' || !this.checkInvEditPermission()) return;
        if (!this.tempImportPayloads || this.tempImportPayloads.length === 0) return;
        this.inventoryImportRunning = true;

        const btn = document.getElementById('btn-confirm-import');
        btn.innerText = "匯入中…";
        btn.disabled = true;

        const progress = document.getElementById('import-progress');
        const job = this.inventoryImportJob ||= { id: generateId('IMPORT'), completed: 0 };
        try {
            while (job.completed < this.tempImportPayloads.length) {
                const chunk = this.tempImportPayloads.slice(job.completed, job.completed + 100);
                await writeInventoryImportChunk(db, chunk, job.id);
                job.completed += chunk.length;
                progress.textContent = `已完成 ${job.completed} / ${this.tempImportPayloads.length} 筆`;
            }
            this.showNotification(`匯入完成：${job.completed} 筆。既有自訂資訊已保留。`, 'success');
            this.tempImportPayloads = [];
            this.inventoryImportJob = null;
            this.closeModal('import-preview-modal');
        } catch (error) {
            progress.textContent = `已完成 ${job.completed} 筆；其餘尚未確認完成。保留此視窗並按「繼續匯入」可重試，已完成部分不會撤回。備份批號：${job.id}`;
            this.showNotification('匯入中斷：' + error.message, 'error');
        } finally {
            this.inventoryImportRunning = false;
            btn.textContent = this.inventoryImportJob ? '繼續匯入' : '確認匯入';
            btn.disabled = false;
        }
    },

    // ================= 權限檢查 =================

    checkInvEditPermission: function() {
        if (this.memberPreview) return false;
        if (this.currentRole === 'Admin') return !this.data.inventory.find(i => i.Property_ID === '_SETTINGS_')?.resetId;
        if (this.currentRole !== 'User') return false; // Guest 絕對不行

        // 去資料庫找我們的全域設定檔 (如果找不到，預設為關閉)
        const settingsDoc = this.data.inventory.find(i => i.Property_ID === '_SETTINGS_');
        return settingsDoc ? settingsDoc.IsOpen : false;
    },

    // ================= 產編年度盤點：總開關引擎 =================

    toggleInventoryMode: async function(targetMode) {
        if (this.currentRole !== 'Admin') return;

        const isOpen = targetMode === 'open';
        if (this.resetRunning || this.inventoryImportRunning) return;
        const prior = this.data.inventory.find(i => i.Property_ID === '_SETTINGS_');
        const resume = isOpen && prior?.resetId;
        const shouldReset = resume || (isOpen && confirm('要重新盤點全部產編嗎？按確定會清除舊勾選，取消則保留。'));
        if (!confirm(resume ? '上次重設未完成，繼續處理剩餘產編？' : shouldReset ? '確定清除所有盤點勾選並重新開放？'
            : isOpen ? '保留目前紀錄並開放盤點？' : '確定關閉盤點？')) return;
        this.resetRunning = true;

        const btnOpen = document.getElementById('btn-inv-open');
        const btnClosed = document.getElementById('btn-inv-closed');
        if (isOpen) { btnOpen.innerText = "開放中..."; btnOpen.disabled = true; } 
        else { btnClosed.innerText = "關閉中..."; btnClosed.disabled = true; }

        try {
            const settings = doc(db, 'inventory', '_SETTINGS_');
            if (shouldReset) {
                if (this.realtimeLoadState.inventory !== 'loaded') throw Error('請等產編載入完成。');
                const ids = this.data.inventory.filter(i => i.Property_ID !== '_SETTINGS_' &&
                    (!resume || i.Status !== 'Pending' || i.Checked_By || i.Checked_By_Student_ID)).map(i => i.Property_ID);
                const resetId = resume || crypto.randomUUID();
                await runTransaction(db, async tx => {
                    const current = (await tx.get(settings)).data();
                    if ((current?.resetId || null) !== (prior?.resetId || null)) throw Error('盤點狀態已變更。');
                    tx.set(settings, { Property_ID: '_SETTINGS_', IsOpen: false, resetId }, { merge: true });
                });
                for (let i = 0; i < ids.length; i += 400) {
                    btnOpen.innerText = '剩餘 ' + (ids.length - i);
                    await runTransaction(db, async tx => {
                        if ((await tx.get(settings)).data()?.resetId !== resetId) throw Error('盤點設定已變更，重設已停止。');
                        for (const id of ids.slice(i, i + 400)) {
                            tx.update(doc(db, 'inventory', id), { Status: 'Pending', Checked_By: null, Checked_By_Student_ID: null });
                        }
                    });
                }
                await runTransaction(db, async tx => {
                    if ((await tx.get(settings)).data()?.resetId !== resetId) throw Error('盤點設定已變更，請重新確認。');
                    tx.update(settings, { IsOpen: true, resetId: null });
                });
            } else {
                await runTransaction(db, async tx => {
                    if ((await tx.get(settings)).data()?.resetId) throw Error('重設尚未完成，盤點維持關閉。');
                    tx.set(settings, { Property_ID: '_SETTINGS_', IsOpen: isOpen }, { merge: true });
                });
            }
            this.showNotification(isOpen ? "盤點已開放，User 已獲得編輯權限。" : "盤點已關閉，User 編輯權限已鎖定。", "success");
        } catch (e) {
            this.showNotification("操作失敗: " + e.message, "error");
        } finally {
            this.resetRunning = false;
            if (btnOpen) { btnOpen.textContent = '開放盤點'; btnOpen.disabled = false; }
            if (btnClosed) { btnClosed.textContent = '關閉盤點'; btnClosed.disabled = false; }
            this.renderInventory();
        }
    },

    // ================= 產編主畫面渲染 =================

    renderInventory: function() {
        const tbody = document.getElementById('inv-tbody');
        if (!tbody) return;

        if (!['Admin', 'User'].includes(this.currentRole)) {
            resultCount('inv', '');
            tbody.innerHTML = this.guestGuardHtml;
            return;
        }
        
        const isAdmin = this.currentRole === 'Admin';
        
        // ★ 核心：取得目前的「檔期權限」，決定畫面上要不要顯示鉛筆跟手指
        const canEdit = this.checkInvEditPermission(); 
        
        // 抓取目前的設定狀態，給頂部的切換器使用
        const settingsDoc = this.data.inventory.find(i => i.Property_ID === '_SETTINGS_');
        const isInventoryOpen = settingsDoc ? settingsDoc.IsOpen : false;

        const toggleContainer = document.getElementById('inv-mode-toggle');
        if (toggleContainer) {
            toggleContainer.style.display = isAdmin ? 'flex' : 'none'; 
            if (isAdmin) {
                const btnOpen = document.getElementById('btn-inv-open');
                const btnClosed = document.getElementById('btn-inv-closed');
                if (btnOpen && btnClosed) {
                    if (!this.resetRunning) btnOpen.innerText = settingsDoc?.resetId ? '繼續重設' : '開放盤點';
                    btnOpen.setAttribute('aria-pressed', String(isInventoryOpen));
                    btnClosed.setAttribute('aria-pressed', String(!isInventoryOpen));
                    if (isInventoryOpen) {
                        btnOpen.classList.add('active-success');
                        btnClosed.classList.remove('active-danger');
                    } else {
                        btnClosed.classList.add('active-danger');
                        btnOpen.classList.remove('active-success');
                    }
                }
            }
        }

        const term = document.getElementById('search-inv').value.trim().toLowerCase();
        const { owners: links } = assetIndex(this.data.inventory, this.data.instruments);
        const statusFilter = this.invFilterStatus || 'All';
        const locFilter = document.getElementById('filter-inv-location') ? document.getElementById('filter-inv-location').value : '';
        const standardLocs = ["多腔體區", "機房", "製程區", "黃光室", "量測區", "辦公區", "頂樓"];

        let filtered = this.data.inventory.filter(item => {
            if (item.Property_ID === '_SETTINGS_') return false; // 隱藏全域設定檔

            const matchText = matchesAsset(item, links.get(item.Property_ID) || [], term);
            const matchStatus = statusFilter === 'All' || (item.Status === 'Checked' ? 'Checked' : 'Pending') === statusFilter;
            let matchLoc = true;
            if (locFilter === '其他') matchLoc = item.Location && !standardLocs.includes(item.Location);
            else if (locFilter) matchLoc = item.Location === locFilter;
            
            return matchText && matchStatus && matchLoc;
        });

        const state = this.realtimeLoadState.inventory;
        const label = state === 'error' ? '產編讀取失敗，請在上方重試。' : state === 'loading' ? '載入產編中…'
            : `共 ${filtered.length} 筆 · 已盤點 ${filtered.filter(item => item.Status === 'Checked').length} 筆`;
        resultCount('inv', label, (term || locFilter || statusFilter !== 'All') && (() => {
            document.getElementById('search-inv').value = '';
            document.getElementById('filter-inv-location').value = '';
            this.setInvFilter('All');
        }));

        const sortKey = this.invSortState.key;
        const dir = this.invSortState.direction === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            let valA = a[sortKey] || ''; let valB = b[sortKey] || '';
            if (sortKey === 'Status') { valA = a.Status === 'Checked' ? 1 : 0; valB = b.Status === 'Checked' ? 1 : 0; }
            return valA > valB ? dir : (valA < valB ? -dir : 0);
        });

        UI.renderTable({
            containerId: 'inv-tbody',
            data: filtered,
            columns: [
                { 
                    width: '130px', align: 'center',
                    render: row => {
                        const isChecked = row.Status === 'Checked';
                        const titleText = isChecked ? '已盤點' : '未盤點';
                        
                        let checkerName = '';
                        if (isChecked && row.Checked_By) {
                            const checker = row.Checked_By_Student_ID
                                ? this.data.members.find(member => member.Student_ID === row.Checked_By_Student_ID)
                                : this.data.members.find(member => member.Google_UID === row.Checked_By);
                            checkerName = checker?.Name_Ch || '已盤點';
                        }
                        
                        const locked = isChecked && this.currentRole !== 'Admin' && (row.Checked_By !== this.currentUser?.uid ||
                            (row.Checked_By_Student_ID && row.Checked_By_Student_ID !== this.currentMember?.Student_ID));
                        return `<button type="button" class="inventory-check ${isChecked ? 'is-checked' : ''}" data-inv-status="${escapeHtml(row.Status)}" data-prop-id="${escapeHtml(row.Property_ID)}" ${canEdit && !locked ? '' : 'disabled'}><span>${titleText}</span><small>${locked ? '異動請找管理員' : canEdit ? (isChecked ? '撤銷盤點' : '標記已盤點') : '盤點已關閉'}</small>${checkerName ? `<small>${escapeHtml(checkerName)}</small>` : ''}</button>`;
                    }
                },
                { width: '150px', className: 'inventory-desktop-only', render: row => `<strong style="font-family: monospace;">${escapeHtml(row.Property_ID)}</strong>` },
                { 
                    render: row => {
                        const linkedInst = links.get(row.Property_ID)?.[0];
                        let html = `<div class="inventory-item-name">${escapeHtml(row.Name || '未命名')}</div>`;
                        html += `<div class="inventory-mobile-meta"><span><i class="ph ph-tag" aria-hidden="true"></i>${escapeHtml(row.Property_ID)}</span><span><i class="ph ph-map-pin" aria-hidden="true"></i>${escapeHtml(row.Location || '未填區域')}${row.Personal_Remark ? ' · ' + escapeHtml(row.Personal_Remark) : ''}</span></div>`;
                        if (row.Brand || row.Model) html += `<div class="inventory-item-model">${escapeHtml(row.Brand || '')} ${escapeHtml(row.Model || '')}</div>`;
                        for (const inst of links.get(row.Property_ID) || []) {
                            html += this.instrumentJump(inst);
                        }
                        if (!linkedInst) html += '<small class="asset-missing">尚未關聯儀器</small>';
                        if (canEdit) html += `<div class="inventory-mobile-actions"><button type="button" class="btn btn-sm btn-secondary" data-id="${escapeHtml(row.Property_ID)}" onclick="event.stopPropagation(); app.openInvLocationModal(this.dataset.id)"><i class="ph ph-map-pin" aria-hidden="true"></i>區域</button><button type="button" class="btn btn-sm btn-secondary" data-id="${escapeHtml(row.Property_ID)}" onclick="event.stopPropagation(); app.openInvRemarkModal(this.dataset.id)"><i class="ph ph-note-pencil" aria-hidden="true"></i>細項位置</button></div>`;
                        return html;
                    }
                },
                { 
                    width: '120px', 
                    className: 'inventory-desktop-only',
                    render: row => {
                        return `<div style="${canEdit ? 'cursor:pointer;' : 'cursor:default; opacity:0.6;'} display:flex; justify-content:space-between; align-items:center;" 
                                     data-id="${escapeHtml(row.Property_ID)}" onclick="${canEdit ? 'app.openInvLocationModal(this.dataset.id)' : ''}"
                                     title="${canEdit ? '點擊編輯區域' : '已鎖定'}">
                                    <span>${escapeHtml(row.Location || '-')}</span>
                                    ${canEdit ? '<i class="ph ph-pencil-simple" style="color: var(--primary); opacity: 0.3;"></i>' : ''}
                                </div>`;
                    }
                },
                { 
                    width: '200px', 
                    className: 'inventory-desktop-only',
                    render: row => {
                        const text = row.Personal_Remark
                            ? escapeHtml(row.Personal_Remark)
                            : `<span style="color:#aaa; font-style:italic;">${canEdit ? '點擊編輯...' : '-'}</span>`;
                        return `<div style="${canEdit ? 'cursor:pointer;' : 'cursor:default; opacity:0.6;'} display:flex; justify-content:space-between; align-items:center;" 
                                    data-id="${escapeHtml(row.Property_ID)}" onclick="${canEdit ? 'app.openInvRemarkModal(this.dataset.id)' : ''}"
                                    title="${canEdit ? '點擊編輯細項位置' : '已鎖定'}">
                                    <span>${text}</span>
                                    ${canEdit ? '<i class="ph ph-pencil-simple" style="color: var(--primary); opacity: 0.6;"></i>' : ''}
                                </div>`;
                    }
                },
                { 
                    width: '144px', align: 'center',
                    render: row => {
                        const related = links.get(row.Property_ID) || [];
                        const prop = escapeHtml(row.Property_ID);
                        const info = `<button type="button" class="btn btn-sm btn-secondary" data-id="${prop}" onclick="event.stopPropagation();app.openInvDetailsModal(this.dataset.id)">詳情</button>`;
                        const action = !isAdmin || !canEdit ? '' : related.length
                            ? related.map(i => `<button type="button" class="btn btn-sm btn-secondary" data-id="${prop}" data-inst="${escapeHtml(i.Instrument_ID)}" onclick="event.stopPropagation();app.unlinkProperty(this.dataset.id,this.dataset.inst)">解除${related.length > 1 ? ' ' + escapeHtml(i.Instrument_ID) : ''}</button>`).join('')
                            : `<button type="button" class="btn btn-sm btn-primary" data-id="${prop}" onclick="event.stopPropagation();app.openLinkModal(this.dataset.id)">關聯</button>`;
                        return `<div class="inventory-actions">${info}${action}</div>`;
                    }
                }
            ],
            emptyMessage: term || locFilter || statusFilter !== 'All' ? '查無符合條件的產編' : '目前沒有盤點資料',
            onRowClick: null
        });
        tbody.querySelectorAll('[data-prop-id][data-inv-status]').forEach(button => {
            button.addEventListener('click', () => this.toggleInvStatus(button.dataset.propId, button.dataset.invStatus));
        });
    }, 

    // ================= 狀態切換 (紅/綠燈自由反悔版) =================

    toggleInvStatus: async function(propId, currentStatus) {
        if (!this.checkInvEditPermission()) {
            this.showNotification("盤點已關閉，無法更改狀態", "warning");
            return;
        }
        const newStatus = currentStatus === 'Checked' ? 'Pending' : 'Checked';
        const previous = this.data.inventory.find(item => item.Property_ID === propId);
        if (!previous) return;
        const undo = newStatus === 'Pending';
        const override = undo && (previous.Checked_By !== this.currentUser.uid ||
            (previous.Checked_By_Student_ID && previous.Checked_By_Student_ID !== this.currentMember?.Student_ID));
        if (override && this.currentRole !== 'Admin') return;
        let reason = '';
        if (override) {
            reason = prompt(`撤銷 ${propId}（${this.getMemberName(previous.Checked_By_Student_ID) || '原盤點人不明'}）的盤點，請填寫原因`)?.trim();
            if (!reason || reason.length > 160) return this.showNotification('沒有撤銷。原因須為 1 至 160 字。','warning');
        } else if (undo && !confirm(`確定撤銷 ${propId} 的盤點？`)) return;
        const checkedBy = newStatus === 'Checked' ? this.currentUser.uid : null;
        const checkedByStudentId = newStatus === 'Checked' ? (this.currentMember?.Student_ID || '') : null;
        try {
            await runTransaction(db, async tx => {
                const settings = (await tx.get(doc(db, 'inventory', '_SETTINGS_'))).data();
                const ref = doc(db, 'inventory', propId);
                const row = await tx.get(ref);
                if (!settings?.IsOpen || settings.resetId || row.data()?.Status !== currentStatus ||
                    row.data()?.Checked_By !== previous.Checked_By || row.data()?.Checked_By_Student_ID !== previous.Checked_By_Student_ID ||
                    (undo && this.currentRole !== 'Admin' && (row.data().Checked_By !== this.currentUser.uid ||
                        (row.data().Checked_By_Student_ID && row.data().Checked_By_Student_ID !== this.currentMember?.Student_ID)))) throw Error('盤點狀態已變更，請重新確認。');
                tx.update(ref, {
                Status: newStatus,
                ...(override ? {Last_Admin_Undo:{reason, student: previous.Checked_By_Student_ID || '', by:this.currentUser.uid, at:new Date().toISOString()}} : {}),
                Checked_By: checkedBy,
                Checked_By_Student_ID: checkedByStudentId,
                Updated_By_UID: this.currentUser?.uid || '',
                Updated_By_Student_ID: this.currentMember?.Student_ID || '',
                Updated_At: new Date().toISOString()
                });
            });
        } catch (e) { this.showNotification("狀態更新失敗: " + e.message, 'error'); }
    },

    // ================= 區域編輯 =================

    openInvLocationModal: function(propId) {
        if (!this.checkInvEditPermission()) return;
        const item = this.data.inventory.find(i => i.Property_ID === propId);
        if (!item) return;
        document.getElementById('Loc_Prop_ID').value = propId;
        document.getElementById('Loc_Select_Value').value = item.Location || '其他';
        UI.openModal({ modalId: 'inv-loc-modal', title: '編輯實驗區域' });
    },

    saveInvLocation: async function() {
        if (!this.checkInvEditPermission()) return;
        const propId = document.getElementById('Loc_Prop_ID').value;
        const newLoc = document.getElementById('Loc_Select_Value').value;
        try {
            await updateDoc(doc(db, "inventory", propId), {
                Location: newLoc,
                Updated_By_UID: this.currentUser?.uid || '',
                Updated_By_Student_ID: this.currentMember?.Student_ID || '',
                Updated_At: new Date().toISOString()
            });
            app.closeModal('inv-loc-modal');
            this.showNotification("區域已更新", 'success');
            this.renderInventory(); 
        } catch (e) {
            this.showNotification("更新失敗: " + e.message, 'error');
        }
    },

    // ================= 備註編輯 =================

    openInvRemarkModal: function(propId) {
        if (!this.checkInvEditPermission()) return;
        const item = this.data.inventory.find(i => i.Property_ID === propId);
        if (!item) return;
        document.getElementById('Remark_Prop_ID').value = propId;
        document.getElementById('Remark_Text').value = item.Personal_Remark || '';
        UI.openModal({ modalId: 'remark-modal', title: '編輯細項位置' });
    },

    saveInvRemark: async function() {
        if (!this.checkInvEditPermission()) return;
        const propId = document.getElementById('Remark_Prop_ID').value;
        const text = document.getElementById('Remark_Text').value.trim();
        if (text.length > 500) {
            this.showNotification('細項位置請控制在 500 字以內', 'warning');
            return;
        }
        try {
            await updateDoc(doc(db, "inventory", propId), {
                Personal_Remark: text,
                Updated_By_UID: this.currentUser?.uid || '',
                Updated_By_Student_ID: this.currentMember?.Student_ID || '',
                Updated_At: new Date().toISOString()
            });
            app.closeModal('remark-modal');
            this.showNotification("備註已更新", 'success');
            this.renderInventory(); 
        } catch (e) {
            this.showNotification("更新失敗: " + e.message, 'error');
        }
    },

    // ================= 產編詳細資訊 Modal (唯讀，大家都能點) =================

    instrumentJump(inst) {
        return `<button class="asset-jump" data-id="${escapeHtml(inst.Instrument_ID)}" onclick="event.stopPropagation();app.showInstrument(this.dataset.id)">${escapeHtml(inst.Name)} · ${escapeHtml(inst.Instrument_ID)} <i class="ph ph-arrow-right" aria-hidden="true"></i></button>`;
    },

    showInstrument(id) {
        this.closeModal('inv-details-modal');
        document.getElementById('filter-inst-location').value = '';
        document.getElementById('search-inst').value = id;
        this.switchTab('instruments');
    },

    openInvDetailsModal: function(propId) {
        const item = this.data.inventory.find(i => i.Property_ID === propId);
        if (!item) return this.showNotification('找不到產編資料，請核對清冊。', 'warning');
        const linked = this.data.instruments.filter(i => i.Linked_Property_IDs?.includes(propId));

        const formatMoney = (num) => num ? new Intl.NumberFormat('zh-TW', { style: 'currency', currency: 'TWD', maximumFractionDigits: 0 }).format(num) : '無紀錄';
        const tbody = document.getElementById('inv-details-tbody');
        const labelStyle = "padding: 10px 8px; color: var(--text-muted); width: 100px; white-space: nowrap; vertical-align: top;";
        const valueStyle = "padding: 10px 8px; word-break: break-word; vertical-align: top;";

        tbody.innerHTML = `
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">財產編號</td><td style="${valueStyle} font-family: monospace; font-weight: bold;">${escapeHtml(item.Property_ID)}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">財物名稱</td><td style="${valueStyle} font-weight: bold;">${escapeHtml(item.Name || '-')}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">廠牌 / 型式</td><td style="${valueStyle}">${escapeHtml(item.Brand || '-')} / ${escapeHtml(item.Model || '-')}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">取得單價</td><td style="${valueStyle} color: var(--danger); font-weight: bold;">${formatMoney(item.Price)}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">取得日期</td><td style="${valueStyle}">${escapeHtml(item.Acquire_Date || '-')}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">使用年限</td><td style="${valueStyle}">${escapeHtml(item.Lifespan ? item.Lifespan + ' 年' : '-')}</td></tr>
            <tr style="border-bottom: 1px solid var(--border-color);"><td style="${labelStyle}">實驗區域</td><td style="${valueStyle} color: var(--primary); font-weight: 600;">${escapeHtml(item.Location || '-')}</td></tr>
            <tr><td style="${labelStyle}">關聯儀器</td><td>${linked.map(i => this.instrumentJump(i)).join('') || '尚未關聯'}</td></tr>
            <tr><td style="${labelStyle}">細項備註</td><td style="${valueStyle}">${escapeHtml(item.Personal_Remark || '-')}</td></tr>
        `;
        UI.openModal({ modalId: 'inv-details-modal', title: '產編詳細資訊' });
    },

    // ================= Excel 匯出 =================

    exportInventoryExcel: async function() {
        let XLSX;
        try { XLSX = await loadSpreadsheet('XLSX'); }
        catch (error) { return this.showNotification(error.message, 'error'); }
        if (this.currentRole !== 'Admin') return;
        if (this.data.inventory.length === 0) return;

        const exportData = this.data.inventory
            .filter(i => i.Property_ID !== '_SETTINGS_')
            .map(item => {
                const parts = (item.Property_ID || '').split('-');
                return {
                    '財物編號': parts[0] || '',
                    '校號': parts[1] || '',
                    '附件': parts[2] || '',
                    '財物名稱': item.Name || '',
                    '廠牌': item.Brand || '',
                    '型式': item.Model || '',
                    '單價': item.Price || '',
                    '增加單號': item.Add_No || '',
                    '取得日期': item.Acquire_Date || '',
                    '年限': item.Lifespan || '',
                    '管理人': item.Manager || '',
                    '存置地點': item.Original_Location || '',
                    '分類': item.Category || '',
                    '報銷狀態': item.Scrap_Status || '',
                    '保管組備註': item.System_Remark || '',
                    '個人備註': '', // 依要求留空或填入舊備註
                    '已盤得\n請打v': item.Status === 'Checked' ? 'v' : '',
                    '實驗區域': item.Location || '',      // 對齊 Location
                    '細項位置': item.Personal_Remark || '' // 對齊 Personal_Remark
                };
            });

        const worksheet = XLSX.utils.json_to_sheet(exportData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "盤點清冊");
        XLSX.writeFile(workbook, `實驗室全量同步清冊_${new Date().toISOString().split('T')[0]}.xlsx`);
    },

    // ================= 產編關聯作業 (綁定新舊儀器) =================

    openLinkModal: function(propId) {
        if (this.currentRole !== 'Admin') return;
        if (!this.checkInvEditPermission()) return;
        const item = this.data.inventory.find(i => i.Property_ID === propId);
        if (!item) return;

        document.getElementById('Link_Prop_ID').value = propId;
        document.getElementById('Link_Prop_Name').innerText = item.Name;
        document.getElementById('Link_Prop_Code').innerText = propId;
        document.getElementById('Link_New_Name').value = item.Name; 
        document.getElementById('link-search').value = '';
        document.getElementById('Link_Location').value = ''; 
        this.selectLinkMode('existing');
        UI.openModal({ modalId: 'link-modal', title: '產編關聯作業' });
    },

    selectLinkMode: function(mode) {
        document.getElementById('Link_Mode_Selected').value = mode;
        const btnExisting = document.getElementById('mode-btn-existing');
        const btnNew = document.getElementById('mode-btn-new');
        if (btnExisting) btnExisting.classList.toggle('active', mode === 'existing');
        if (btnNew) btnNew.classList.toggle('active', mode === 'new');

        if (mode === 'existing') {
            document.getElementById('link-existing-section').classList.remove('hidden');
            document.getElementById('link-new-section').classList.add('hidden');
            document.getElementById('btn-link-existing').classList.remove('hidden');
            document.getElementById('btn-link-new').classList.add('hidden');
            this.onLinkLocationChange();
        } else {
            document.getElementById('link-existing-section').classList.add('hidden');
            document.getElementById('link-new-section').classList.remove('hidden');
            document.getElementById('btn-link-existing').classList.add('hidden');
            document.getElementById('btn-link-new').classList.remove('hidden');
        }
    },

    onLinkLocationChange: function() {
        if (document.getElementById('Link_Mode_Selected').value !== 'existing') return;
        const loc = document.getElementById('Link_Location').value;
        const select = document.getElementById('Link_Select_Inst');
        
        const term = document.getElementById('link-search').value.trim().toLowerCase();
        const matches = this.data.instruments.filter(i => i.Is_Active && (!loc || i.Location === loc)
            && [i.Name, i.Instrument_ID].join(' ').toLowerCase().includes(term));
        select.replaceChildren(new Option(matches.length ? '選擇儀器' : '查無符合的儀器', ''));
        for (const i of matches) select.add(new Option([i.Name, i.Instrument_ID, i.Location].join(' · '), i.Instrument_ID));
    },

    submitLinkInst: async function() {
        if (this.currentRole !== 'Admin') return;
        if (!this.checkInvEditPermission()) {
            this.showNotification("盤點已關閉，無法操作", "warning");
            return;
        }
        const propId = document.getElementById('Link_Prop_ID').value;
        const mode = document.getElementById('Link_Mode_Selected').value;
        const loc = document.getElementById('Link_Location').value;
        
        if (mode === 'new' && !loc) { this.showNotification("請先選擇實驗室區域！" , "warning"); return; }

        if (mode === 'existing') {
            const instId = document.getElementById('Link_Select_Inst').value;
            if (!instId) { this.showNotification("請選擇要連結的儀器！", "warning"); return; }
            try {
                const inst = this.data.instruments.find(i => i.Instrument_ID === instId);
                if (!inst?.Is_Active) throw Error('請重新選擇使用中的儀器');
                await this.saveInstrumentLinks(instId, inst, { Linked_Property_IDs: [...new Set([...(inst.Linked_Property_IDs || []), propId])], Location: inst.Location || '' });
                this.showNotification("成功關聯！", 'success');
                app.closeModal('link-modal');
                this.renderInventory(); 
            } catch (e) { this.showNotification("錯誤: " + e.message, 'error'); }
        } else {
            const newName = document.getElementById('Link_New_Name').value.trim();
            if (!newName) { this.showNotification("請輸入名稱！", "warning"); return; }
            this.closeModal('link-modal');
            this.openInstModal();
            this.currentEditingInstTags = [propId];
            this.renderModalInstTags();
            document.querySelector('#inst-modal #Name').value = newName;
            document.querySelector('#inst-modal #Location').value = loc;
        }
    },

    // ================= 解除關聯 =================

    unlinkProperty: async function(propId, instId) {
        if (this.currentRole !== 'Admin') return;
        if (!this.checkInvEditPermission()) {
            this.showNotification("盤點已關閉，無法編輯", "warning");
            return;
        }
        if (!confirm(`確定要解除產編 [${propId}] 與儀器 [${instId}] 的關聯嗎？\n解除後保留現有位置。`)) return;

        try {
            const inst = this.data.instruments.find(i => i.Instrument_ID === instId);
            if (!inst) throw Error('找不到關聯儀器');
            await this.saveInstrumentLinks(instId, inst, { Linked_Property_IDs: (inst.Linked_Property_IDs || []).filter(pid => pid !== propId) });
            this.showNotification("已成功解除綁定", 'success');
            if (this.currentEditingInstTags && this.currentEditingInstTags.includes(propId)) {
                this.currentEditingInstTags = this.currentEditingInstTags.filter(id => id !== propId);
                this.renderModalInstTags();
            }
            this.renderInventory();
        } catch (e) { this.showNotification("解除綁定失敗: " + e.message, 'error'); }
    }
};
