import papers from './theses.json';
import { missingThesis, parseThesisResult, degrees, readThesis, sortYear, combinedPapers, matchDirectory, authorCards, paperList, relatedPapers, paperYear } from './thesis-directory.js';
/**
 * GOODLAB — 人員管理模組
 * Phase 4：從 script.js 抽出人員管理相關邏輯。
 * 所有方法透過 mixin 混入 app 物件，因此使用 this. 存取共享狀態。
 */
import { db, doc, setDoc, deleteDoc, updateDoc, writeBatch, runTransaction } from './firebase.js';
import { formatDateForInput, calculateGrade } from './utils.js';
import { showNotification, closeModal } from './ui.js';
import {
    buildMigratedMember,
    createMemberIdMigrationPlan,
    normalizeStudentId,
    validateMemberIdMigration
} from './member-id-migration.js';
import { compareMembersForDirectory } from './member-directory.js';
import { saveMemberAccess, unbindMemberAccess, syncMemberAdminRegistry } from './member-access-routing.js';

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    })[character]);
}

function memberDegreeLabel(member) {
    if (member.Degree === 'PhD') return '博士班';
    if (member.Degree === 'Master') return '碩士班';
    if (member.Degree === 'Bachelor') return '大學生';
    return member.Degree || '未設定學位';
}

function memberEnglishName(member) {
    const givenOrFullName = String(member?.Name_En || '').trim();
    const legacySurname = String(member?.Surname_En || '').trim();
    if (!legacySurname) return givenOrFullName;
    const normalizedName = givenOrFullName.toLocaleLowerCase('en');
    const normalizedSurname = legacySurname.toLocaleLowerCase('en');
    return normalizedName.split(/\s+/).includes(normalizedSurname)
        ? givenOrFullName
        : [givenOrFullName, legacySurname].filter(Boolean).join(' ');
}

const MEMBER_MIGRATION_WRITE_LIMIT = 450;
const MEMBER_MIGRATION_REQUIRED_DATA = [
    { key: 'members', label: '人員' },
    { key: 'instruments', label: '儀器' },
    { key: 'logs', label: '維修' },
    { key: 'accounting', label: '帳務' },
    { key: 'duty_records', label: '值日' },
    { key: 'employments', label: '聘僱' },
    { key: 'bulletins', label: '公告' }
];

function setHidden(element, hidden) {
    if (!element) return;
    element.hidden = hidden;
    element.classList.toggle('hidden', hidden);
}

function migrationPlanSignature(plan) {
    return JSON.stringify((plan?.operations || []).map(operation => ({
        collection: operation.collection,
        documentId: operation.documentId,
        changes: operation.changes
    })));
}

export const membersModule = {

    memberIdMigrationPlan: null,

    // === 人員列表渲染 ===
    showPapers: function(open) {
        this.paperView = open;
        document.getElementById('people-tools').classList.toggle('hidden', open);
        document.getElementById('paper-tools').classList.toggle('hidden', !open);
        document.getElementById('directory-people').setAttribute('aria-pressed', String(!open));
        document.getElementById('directory-papers').setAttribute('aria-pressed', String(open));
        this.renderMembers();
        if (open) document.getElementById('directory-papers').scrollIntoView({block:'start'});
    },

    renderMembers: function() {
        const container = document.getElementById('member-list');
        if (!container) return;
        if (this.paperView) {
            const all = combinedPapers(this.data.members,papers);
            const years = document.getElementById('paper-year');
            const chosen = years.value;
            years.options.length = 1;
            for (const [y,label] of new Map(all.map(p=>[p.year ?? p.published,paperYear(p)]))) years.add(new Option(label,y));
            years.value = chosen;
            container.innerHTML = paperList(all, document.getElementById('paper-search').value.trim().toLowerCase(),
                document.getElementById('paper-degree').value, document.getElementById('paper-year').value);
            return;
        }
        const searchEl = document.getElementById('search-member');
        const term = searchEl ? searchEl.value.trim().toLowerCase() : '';
        const isAdmin = this.currentRole === 'Admin';
        
        const section = this.directorySection || 'active';
        const { matches, archive } = matchDirectory(this.data.members, papers);
        const filtered = this.data.members.filter(m => [
            m.Name_Ch, memberEnglishName(m), m.Student_ID, m.Department,
            ...(Array.isArray(m.Previous_Student_IDs) ? m.Previous_Student_IDs : []),
            ...matches.get(m).flatMap(p => [p.title,p.dept,paperYear(p),p.degree,p.graduated])
        ].filter(Boolean).join(' ').toLowerCase().includes(term)).sort(compareMembersForDirectory);
        const menu = `<div class="roster-tabs">${[['active','在學成員'],['alumni','歷屆成員'],['joint','共同指導']].map(([id,label]) =>
            `<button type="button" aria-pressed="${!term && section===id}" onclick="app.directorySection='${id}';document.getElementById('search-member').value='';app.renderMembers()">${label}</button>`).join('')}</div>`;
        const degree = this.alumniDegree || '';
        const missing = isAdmin && this.onlyMissingTheses;
        const order = this.alumniOrder || 'desc';
        const filters = section !== 'alumni' && !term ? '' : `<div class="alumni-tools">
            <select aria-label="歷屆成員學位" onchange="app.alumniDegree=this.value;app.renderMembers()">
            ${['','碩士','博士'].map(d=>`<option value="${d}" ${degree===d?'selected':''}>${d||'全部學位'}</option>`).join('')}</select>
            <select aria-label="歷屆成員排序" onchange="app.alumniOrder=this.value;app.renderMembers()">
            <option value="desc">年份由新到舊</option><option value="asc" ${order==='asc'?'selected':''}>年份由舊到新</option></select>
            ${isAdmin ? `<button type="button" class="btn ${missing?'btn-primary':'btn-secondary'}" aria-pressed="${!!missing}" onclick="app.onlyMissingTheses=!app.onlyMissingTheses;app.renderMembers()">待補論文</button>` : ''}
        </div>`;
        const directory = [{key:'active',label:'在學成員'},{key:'alumni',label:'歷屆成員'}].map(group => {
            if (!term && group.key !== section) return '';
            const members = filtered.filter(m => (m.Status === 'Alumni') === (group.key === 'alumni'));
            if (!members.length && group.key === 'active') return '';

            const cards = members.flatMap(member => {
                const theses = matches.get(member);
                if (missing && group.key === 'alumni' && !missingThesis(member,theses)) return [];
                const selected = theses.filter(p => !degree || p.degree === degree);
                if (group.key === 'alumni' && degree && !selected.length && degrees[member.Degree] !== degree) return [];

                const isAlumni = member.Status === 'Alumni';
                const previousIds = Array.isArray(member.Previous_Student_IDs)
                    ? member.Previous_Student_IDs.filter(Boolean)
                    : [];
                const grade = isAlumni
                    ? '已畢業'
                    : calculateGrade(member.Enrollment_Date, member.Degree);
                const adminBadge = member.Role === 'Admin'
                    ? '<span class="role-badge Admin">Admin</span>'
                    : '';
                const degreeLabel = memberDegreeLabel(member);
                const cardLabel = `${member.Name_Ch || member.Student_ID}，${degreeLabel}，${grade}`;
                const degreeClass = isAlumni ? 'is-alumni' : member.Degree === 'PhD' ? 'is-phd' : 'is-master';

                const html = `<article class="member-directory-card ${degreeClass}">
                    <button type="button" class="member-directory-card-button"
                        ${isAdmin ? `onclick="app.openMemberModal('${escapeHtml(member.Student_ID)}')"` : 'disabled'}
                        aria-label="${escapeHtml(cardLabel)}${isAdmin ? '，點擊編輯' : ''}">
                        <span class="member-card-topline">
                            <span class="member-degree-badge ${degreeClass}">${escapeHtml(degreeLabel)}</span>
                            <span class="member-card-status ${isAlumni ? 'is-alumni' : 'is-active'}">
                                <i class="ph ${isAlumni ? 'ph-graduation-cap' : 'ph-student'}" aria-hidden="true"></i>${escapeHtml(grade)}
                            </span>
                            ${adminBadge}
                        </span>
                        <span class="member-card-name">
                            <strong>${escapeHtml(member.Name_Ch || member.Student_ID)}</strong>
                            ${memberEnglishName(member) ? `<small>${escapeHtml(memberEnglishName(member))}</small>` : ''}
                        </span>
                        <span class="member-card-meta">
                            <span><i class="ph ph-identification-card" aria-hidden="true"></i>${escapeHtml(member.Student_ID)}</span>
                            ${!this.approvedAccessEnabled || isAdmin ? `<span><i class="ph ph-buildings" aria-hidden="true"></i>${escapeHtml(member.Department || '未填系所')}</span>` : ''}
                        </span>
                        ${previousIds.length ? `<span class="member-card-previous">曾用學號：${previousIds.map(escapeHtml).join('、')}</span>` : ''}
                        ${isAdmin ? '<span class="member-card-edit"><i class="ph ph-pencil-simple" aria-hidden="true"></i>編輯</span>' : ''}
                    </button>
                    ${relatedPapers(member,this.data.members,papers)}
                </article>`;
                if (!isAlumni) return html;
                return {html,year:selected.length ? Math.max(...selected.map(sortYear)) : undefined};
            });
            if (group.key === 'alumni') return authorCards(missing ? [] : archive, term, false, cards, degree, order);

            return `<section class="member-directory-group" aria-labelledby="member-group-${group.key}">
                <div class="member-directory-heading">
                    <h3 id="member-group-${group.key}">${group.label}<span>${members.length} 人</span></h3>
                </div>
                <div class="member-directory-grid">${cards.join('')}</div>
            </section>`;
        }).join('');
        const results = directory
            + (term || section === 'joint' ? authorCards(archive,term,true) : '');
        container.innerHTML = menu + filters + (results || '<div class="empty-state">查無符合的成員或論文</div>');
    },

    // === 人員狀態切換 UI ===
    setMemberStatus: function(status) {
        document.getElementById('Status').value = status;
        document.getElementById('thesis-editor')?.classList.toggle('hidden',status !== 'Alumni');
        const btnActive = document.getElementById('btn-status-active');
        const btnAlumni = document.getElementById('btn-status-alumni');
        
        if(status === 'Active') {
            if(btnActive) btnActive.classList.add('active-success');
            if(btnAlumni) btnAlumni.classList.remove('active-danger');
        } else {
            if(btnAlumni) btnAlumni.classList.add('active-danger');
            if(btnActive) btnActive.classList.remove('active-success');
        }
    },

    applyThesisResult: function(button) {
        if (this.currentRole !== 'Admin') return;
        const row = button.closest('details');
        try {
            const entry = parseThesisResult(row.querySelector('textarea').value,
                document.getElementById('Name_Ch').value, row.dataset.degree);
            const inputs = [...row.querySelectorAll('[data-field]')];
            if (inputs.some(input=>input.value) && !confirm('以這筆書目取代目前欄位？儲存後才會生效。')) return;
            for (const input of inputs) input.value = entry[input.dataset.field];
            row.querySelector('textarea').value = '';
            this.showNotification('已帶入，請核對題名、學年度與連結後再儲存。','success');
        } catch(error) { this.showNotification(error.message,'error'); }
    },

    // === 人員 Modal 開啟 ===
    openMemberModal: function(id = null) {
        if (this.currentRole !== 'Admin') return;
        const modal = document.getElementById('member-modal');
        const editor = document.getElementById('thesis-editor');
        editor.innerHTML = '<strong>補登畢業論文</strong><small>已有書目不必重填。尚未上架可留空，日後再補。儲存後核准成員可見。</small>' +
            Object.entries(degrees).map(([code,label])=>`<details data-degree="${code}"><summary>${label}論文</summary>
            <label>貼上 AI 查到的書目（選填）<textarea placeholder="貼上一筆 JSON，或直接填寫下方欄位"></textarea></label>
            <button type="button" class="btn btn-secondary btn-sm" onclick="app.applyThesisResult(this)">帶入書目</button>
            <label>論文題名<input type="text" maxlength="400" data-field="title"></label>
            <label>畢業學年度（民國）<input type="number" min="1" max="300" placeholder="114" data-field="year"></label>
            <label>永久書目連結<input type="url" placeholder="臺大 TDR 或國圖 Handle" data-field="url"></label>
            </details>`).join('');
        // ★ 修復：正確抓取所有 input
        const inputs = document.querySelectorAll('#member-modal input, #member-modal select');
        const btnDel = document.getElementById('btn-del-m');
        const btnMigration = document.getElementById('btn-open-member-id-migration');
        const migrationEntry = document.getElementById('member-id-change-entry');
        const previousGroup = document.getElementById('member-previous-ids-group');
        const previousText = document.getElementById('member-previous-ids');
        
        inputs.forEach(el => el.value = '');
        document.querySelectorAll('#member-id-migration input[type="checkbox"]').forEach(el => { el.checked = false; });
        document.querySelector('#member-modal .paper-candidate')?.remove();
        this._setMemberIdMigrationMode(false, false);

        if (id) {
            document.getElementById('m-modal-title').innerText = "編輯成員";
            if (btnDel) btnDel.classList.remove('hidden'); 
            
            const m = this.data.members.find(x => x.Student_ID === id);
            if (!m) {
                this.showNotification('找不到該成員資料，請重新整理頁面。', 'error');
                return;
            }
            document.querySelector('#member-modal .member-form-grid').insertAdjacentHTML('afterbegin', relatedPapers(m,this.data.members,papers));
            inputs.forEach(el => {
                if (el.closest('#member-id-migration')) return;
                if(el.id && m[el.id] !== undefined) { 
                    let val = m[el.id];
                    if (val && val !== "-") {
                        if (el.type === 'date') el.value = this.formatDateForInput(val);
                        else if (el.id === 'Student_ID' || el.id === 'Email') el.value = val.toLowerCase();
                        else el.value = val;
                    }
                }
            });
            // 舊資料曾把姓氏與名字分欄；開啟後合併到單一完整姓名欄位，下一次儲存即完成清理。
            document.getElementById('Name_En').value = memberEnglishName(m);
            document.getElementById('Surname_En').value = '';
            document.getElementById('Student_ID').disabled = true;
            for (const row of editor.querySelectorAll('details')) {
                const entry = m.Theses?.[row.dataset.degree];
                if (!entry) continue;
                row.open = true;
                for (const input of row.querySelectorAll('input')) input.value = entry[input.dataset.field];
            }
            this.setMemberStatus(m.Status || 'Active');
            const previousIds = Array.isArray(m.Previous_Student_IDs) ? m.Previous_Student_IDs.filter(Boolean) : [];
            if (previousText) previousText.textContent = previousIds.length ? previousIds.join('、') : '無';
            if (previousGroup) previousGroup.hidden = false;
            if (btnMigration) btnMigration.classList.remove('hidden');
            if (migrationEntry) migrationEntry.classList.remove('hidden');

            if (m.Google_UID) {
                document.getElementById('Bind_Status').value = "已綁定";
                document.getElementById('Google_Display_Name').value = m.Google_Display_Name || '尚未記錄（本人下次登入後自動補上）';
                document.getElementById('Google_Email').value = m.Google_Email || '尚未記錄（本人下次登入後自動補上）';
                document.getElementById('btn-unbind').classList.remove('hidden');
            } else {
                document.getElementById('Bind_Status').value = "未綁定";
                document.getElementById('Google_Display_Name').value = '';
                document.getElementById('Google_Email').value = '';
                document.getElementById('btn-unbind').classList.add('hidden');
            }
        } else {
            document.getElementById('m-modal-title').innerText = "新增成員";
            if (btnDel) btnDel.classList.add('hidden'); 
            document.getElementById('Student_ID').disabled = false;
            document.getElementById('Bind_Status').value = "未綁定";
            document.getElementById('Google_Display_Name').value = '';
            document.getElementById('Google_Email').value = '';
            document.getElementById('btn-unbind').classList.add('hidden');
            if (previousGroup) previousGroup.hidden = true;
            if (btnMigration) btnMigration.classList.add('hidden');
            if (migrationEntry) migrationEntry.classList.add('hidden');
            this.setMemberStatus('Active');
            document.getElementById('Role').value = 'User';
        }
        if (modal) modal.classList.remove('hidden');
    },

    _setMemberIdMigrationMode: function(open, restoreFocus = true) {
        const section = document.getElementById('member-id-migration');
        const saveButton = document.getElementById('btn-save-m');
        const deleteButton = document.getElementById('btn-del-m');
        setHidden(section, !open);
        if (saveButton) saveButton.disabled = open;
        if (deleteButton) deleteButton.disabled = open;
        if (!open) {
            this.memberIdMigrationPlan = null;
            if (restoreFocus) document.getElementById('btn-open-member-id-migration')?.focus();
        }
    },

    openMemberIdMigration: function() {
        const oldId = normalizeStudentId(document.getElementById('Student_ID')?.value);
        const member = this.data.members.find(item => normalizeStudentId(item.Student_ID) === oldId);
        if (!member) {
            this.showNotification('找不到要異動的成員資料。', 'error');
            return;
        }

        if (this.approvedAccessEnabled && this.currentRole === 'Admin') {
            this.migrationOpen = true;
            this.syncRealtimeListeners('Admin');
        }
        this._setMemberIdMigrationMode(true, false);
        document.getElementById('migration-old-id').value = oldId;
        document.getElementById('migration-new-id').value = '';
        document.getElementById('migration-new-email').value = '';
        document.getElementById('migration-new-email').dataset.edited = 'false';
        document.getElementById('migration-new-degree').value = member.Degree || 'Master';
        document.getElementById('migration-new-enrollment-date').value = this.formatDateForInput(member.Enrollment_Date);
        document.getElementById('migration-preserve-binding').checked = Boolean(member.Google_UID);
        document.getElementById('migration-confirm').checked = false;
        const executeButton = document.getElementById('btn-execute-member-id-migration');
        if (executeButton) {
            executeButton.innerHTML = '<i class="ph ph-arrows-left-right" aria-hidden="true"></i> 確認並執行轉移';
        }
        this.updateMemberIdMigrationPreview();
        document.getElementById('migration-new-id').focus();
        document.getElementById('member-id-migration').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },

    cancelMemberIdMigration: function() {
        this._setMemberIdMigrationMode(false);
    },

    handleMemberMigrationNewIdInput: function() {
        const newId = normalizeStudentId(document.getElementById('migration-new-id')?.value);
        const emailInput = document.getElementById('migration-new-email');
        const confirmCheckbox = document.getElementById('migration-confirm');
        if (confirmCheckbox) confirmCheckbox.checked = false;
        if (emailInput && emailInput.dataset.edited !== 'true') {
            emailInput.value = newId ? `${newId}@ntu.edu.tw` : '';
        }
        this.updateMemberIdMigrationPreview();
    },

    markMemberMigrationEmailEdited: function() {
        const emailInput = document.getElementById('migration-new-email');
        const confirmCheckbox = document.getElementById('migration-confirm');
        if (emailInput) emailInput.dataset.edited = 'true';
        if (confirmCheckbox) confirmCheckbox.checked = false;
        this.updateMemberIdMigrationPreview();
    },

    handleMemberMigrationOptionChange: function() {
        const confirmCheckbox = document.getElementById('migration-confirm');
        if (confirmCheckbox) confirmCheckbox.checked = false;
        this.updateMemberIdMigrationPreview();
    },

    updateMemberIdMigrationPreview: function() {
        const oldId = normalizeStudentId(document.getElementById('migration-old-id')?.value);
        const newId = normalizeStudentId(document.getElementById('migration-new-id')?.value);
        const email = document.getElementById('migration-new-email')?.value || '';
        const errorElement = document.getElementById('migration-error');
        const preview = document.getElementById('migration-impact');
        const confirmText = document.getElementById('migration-confirm-text');
        const confirmCheckbox = document.getElementById('migration-confirm');
        const executeButton = document.getElementById('btn-execute-member-id-migration');
        const newIdInput = document.getElementById('migration-new-id');
        const previousPlanSignature = migrationPlanSignature(this.memberIdMigrationPlan);

        if (confirmText) {
            confirmText.textContent = newId
                ? `我確認將 ${oldId} 變更為 ${newId}，並轉移上述資料。`
                : '輸入新學號後才能確認轉移。';
        }

        const validation = validateMemberIdMigration(this.data.members, oldId, newId, email);
        const plan = newId ? createMemberIdMigrationPlan(this.data, oldId, newId) : null;
        const unavailableData = MEMBER_MIGRATION_REQUIRED_DATA.filter(item =>
            this.realtimeLoadState?.[item.key] !== 'loaded'
        );
        if (this.approvedAccessEnabled && this.realtimeLoadState?.duty_assignments !== 'loaded') {
            unavailableData.push({ label: '核准值日指派' });
        }
        const errors = newId
            ? [...validation.errors, ...(plan?.issues || [])]
            : [];
        if (newId && unavailableData.length) {
            errors.push(`資料尚未完整載入：${unavailableData.map(item => item.label).join('、')}。請稍候或重新整理。`);
        }
        if (plan && plan.totalWrites > MEMBER_MIGRATION_WRITE_LIMIT) {
            errors.push(`本次需要 ${plan.totalWrites} 次寫入，超過網站安全上限，尚未執行。`);
        }

        if (errorElement) errorElement.textContent = errors.join(' ');
        if (newIdInput) {
            newIdInput.setAttribute('aria-invalid', errors.length ? 'true' : 'false');
        }

        if (preview) {
            preview.textContent = '';
            const intro = document.createElement('p');
            if (!newId) {
                intro.textContent = '輸入新學號後，這裡會列出實際受影響的資料。';
                preview.appendChild(intro);
            } else if (!errors.length) {
                intro.innerHTML = `<strong>${oldId}</strong> 將改為 <strong>${newId}</strong>，共更新 ${plan.affectedDocuments} 筆關聯資料。`;
                preview.appendChild(intro);

                const affectedGroups = plan.groups.filter(group => group.count > 0);
                if (affectedGroups.length) {
                    const list = document.createElement('ul');
                    affectedGroups.forEach(group => {
                        const item = document.createElement('li');
                        item.textContent = `${group.label}：${group.count} 筆`;
                        list.appendChild(item);
                    });
                    preview.appendChild(list);
                } else {
                    const empty = document.createElement('p');
                    empty.textContent = '目前沒有其他資料引用原學號，只會轉移成員帳號。';
                    preview.appendChild(empty);
                }
                const note = document.createElement('p');
                note.className = 'member-migration-note';
                note.textContent = '聘僱紀錄會改用新學號並保留原始申報學號；新成員狀態會設為在校。';
                preview.appendChild(note);
            } else {
                intro.textContent = '修正上方問題後才會顯示可執行的轉移內容。';
                preview.appendChild(intro);
            }
        }

        const nextPlan = !errors.length ? plan : null;
        const nextPlanSignature = migrationPlanSignature(nextPlan);
        if (confirmCheckbox?.checked && previousPlanSignature && previousPlanSignature !== nextPlanSignature) {
            confirmCheckbox.checked = false;
        }
        this.memberIdMigrationPlan = nextPlan;
        if (confirmCheckbox) confirmCheckbox.disabled = !this.memberIdMigrationPlan;
        if (executeButton) {
            executeButton.disabled = !this.memberIdMigrationPlan || !confirmCheckbox?.checked;
        }
    },

    executeMemberIdMigration: async function() {
        if (this.currentRole !== 'Admin') return;
        const oldId = normalizeStudentId(document.getElementById('migration-old-id')?.value);
        const newId = normalizeStudentId(document.getElementById('migration-new-id')?.value);
        const newEmail = document.getElementById('migration-new-email')?.value || '';
        const validation = validateMemberIdMigration(this.data.members, oldId, newId, newEmail);
        const plan = createMemberIdMigrationPlan(this.data, oldId, newId);
        const sourceMember = this.data.members.find(member => normalizeStudentId(member.Student_ID) === oldId);
        const confirmed = Boolean(document.getElementById('migration-confirm')?.checked);
        const dataReady = MEMBER_MIGRATION_REQUIRED_DATA.every(item =>
            this.realtimeLoadState?.[item.key] === 'loaded'
        ) && (!this.approvedAccessEnabled || this.realtimeLoadState?.duty_assignments === 'loaded');
        const previewIsCurrent = migrationPlanSignature(this.memberIdMigrationPlan) === migrationPlanSignature(plan);

        if (!validation.valid || plan.issues.length || plan.totalWrites > MEMBER_MIGRATION_WRITE_LIMIT || !sourceMember || !confirmed || !dataReady || !previewIsCurrent) {
            const confirmCheckbox = document.getElementById('migration-confirm');
            if (confirmCheckbox) confirmCheckbox.checked = false;
            this.updateMemberIdMigrationPreview();
            this.showNotification(
                previewIsCurrent
                    ? '尚未符合學號異動條件，未修改任何資料。'
                    : '資料在確認後有更新，請重新檢查影響預覽。',
                'warning'
            );
            return;
        }

        const button = document.getElementById('btn-execute-member-id-migration');
        const changedAt = new Date().toISOString();
        const changedBy = this.currentMember?.Student_ID || this.currentUser?.uid || '';
        const migrationOptions = {
            newId,
            newEmail,
            newDegree: document.getElementById('migration-new-degree')?.value,
            newEnrollmentDate: document.getElementById('migration-new-enrollment-date')?.value,
            preserveGoogleBinding: Boolean(document.getElementById('migration-preserve-binding')?.checked),
            changedAt,
            changedBy
        };

        if (button) {
            button.disabled = true;
            button.innerHTML = '<i class="ph ph-spinner ph-spin" aria-hidden="true"></i> 轉移中…';
        }

        try {
            await runTransaction(db, async transaction => {
                const oldMemberRef = doc(db, 'members', oldId);
                const newMemberRef = doc(db, 'members', newId);
                const oldMemberSnapshot = await transaction.get(oldMemberRef);
                const newMemberSnapshot = await transaction.get(newMemberRef);

                // 關聯資料也加入交易讀取集合，防止覆寫確認後別人改過的歸屬。
                for (const operation of plan.operations) {
                    const related = await transaction.get(doc(db, operation.collection, operation.documentId));
                    if (!related.exists()) throw new Error('關聯資料已變更，請重新確認轉移預覽。');
                    for (const field of Object.keys(operation.changes)) {
                        if (field === 'original_student_id') continue;
                        if (normalizeStudentId(related.data()[field]) !== oldId) {
                            throw new Error('關聯資料已變更，請重新確認轉移預覽。');
                        }
                    }
                }

                if (!oldMemberSnapshot.exists()) {
                    throw new Error('原成員資料已不存在，請重新整理。');
                }
                if (newMemberSnapshot.exists()) {
                    throw new Error('新學號已存在，未執行轉移。');
                }

                const before = oldMemberSnapshot.data();
                const migrated = buildMigratedMember(before, migrationOptions);
                if (!migrationOptions.preserveGoogleBinding) migrated.Role = 'User';
                if (before.Google_UID === this.currentUser?.uid && !migrationOptions.preserveGoogleBinding) {
                    throw new Error('不能在學號異動時解除自己的管理員綁定，請由另一位管理員操作。');
                }
                await syncMemberAdminRegistry(transaction, db, before, migrated, changedAt, this.currentUser?.uid);
                transaction.set(newMemberRef, migrated);
                plan.operations.forEach(operation => {
                    transaction.update(
                        doc(db, operation.collection, operation.documentId),
                        operation.changes
                    );
                });
                transaction.delete(oldMemberRef);
            });

            this.closeModal('member-modal');
            this.showNotification(`學號已由 ${oldId} 變更為 ${newId}，共轉移 ${plan.affectedDocuments} 筆資料。`, 'success', 6000);
        } catch (error) {
            this.showNotification('學號異動失敗，所有資料均未變更：' + error.message, 'error', 7000);
            if (button) {
                button.disabled = false;
                button.innerHTML = '<i class="ph ph-arrows-left-right" aria-hidden="true"></i> 確認並執行轉移';
            }
        }
    },

    // === 解除 Google 綁定 ===
    unbindMember: async function() {
        if (this.currentRole !== 'Admin') return;
        const id = document.getElementById('Student_ID').value;
        if (!confirm("確定要解除這位成員的 Google 綁定嗎？\n管理權限也會撤銷，重新綁定後須由管理員再次授權。")) return;
        
        try {
            await unbindMemberAccess(db, id, this.currentUser?.uid);
            document.getElementById('Role').value = 'User';
            document.getElementById('Bind_Status').value = "未綁定";
            document.getElementById('Google_Display_Name').value = '';
            document.getElementById('Google_Email').value = '';
            document.getElementById('btn-unbind').classList.add('hidden');
            this.showNotification("已成功解除綁定");
        } catch (e) {
            this.showNotification("解除失敗：" + e.message, 'error');
        }
    },

    // === 儲存人員資料 ===
    saveMember: async function() {
        if (this.currentRole !== 'Admin') return;
        const idInput = document.getElementById('Student_ID');
        const id = idInput.value.trim().toLowerCase();
        if (!id) { alert("請輸入學號"); return; }
        const isEditingExisting = idInput.disabled;
        const existingMember = this.data.members.find(member => normalizeStudentId(member.Student_ID) === id) || null;
        const conflict = this.data.members.find(member => {
            const memberId = normalizeStudentId(member.Student_ID);
            if (isEditingExisting && memberId === id) return false;
            return memberId === id
                || (member.Previous_Student_IDs || []).some(previous => normalizeStudentId(previous) === id);
        });
        if (conflict) {
            this.showNotification('此學號已被其他成員使用或列為曾用學號。', 'error');
            return;
        }
        
        const payload = {};
        document.querySelectorAll('#member-modal input, #member-modal select').forEach(el => {
            if (el.closest('#member-id-migration, #thesis-editor') || ['Bind_Status', 'Google_UID', 'Google_Email', 'Google_Display_Name'].includes(el.id)) return;
            let val = el.value.trim();
            if (el.id === 'Email' || el.id === 'Student_ID') val = val.toLowerCase();
            payload[el.id] = val;
        });
        payload['Student_ID'] = id;
        if (payload.Status === 'Alumni') {
            if ([...document.querySelectorAll('#thesis-editor textarea')].some(el=>el.value.trim())) {
                this.showNotification('請先按「帶入書目」或清空貼上的文字。','error');
                return;
            }
            const entries = {};
            for (const row of document.querySelectorAll('#thesis-editor details')) {
                try {
                    const entry = readThesis(Object.fromEntries([...row.querySelectorAll('input')].map(el=>[el.dataset.field,el.value])));
                    if (!entry) continue;
                    if (Object.values(entries).some(t=>t.url===entry.url)) throw new Error('碩博士論文不能使用相同連結。');
                    const existing = papers.find(p=>entry.url === 'https://tdr.lib.ntu.edu.tw/jspui/handle/123456789/'+p.id ||
                        (p.handle && entry.url === 'https://hdl.handle.net/11296/'+p.handle));
                    if (existing) throw new Error('這篇論文已收錄，請先在歷屆論文查看，不必重填。');
                    const others = this.data.members.filter(m=>m.Student_ID!==id);
                    if (others.some(m=>Object.values(m.Theses||{}).some(t=>t.url===entry.url)))
                        throw new Error('這個連結已登錄在其他成員名下。');
                    entries[row.dataset.degree] = entry;
                } catch(error) {
                    row.open = true;
                    this.showNotification(error.message,'error');
                    return;
                }
            }
            if (existingMember?.Theses && Object.keys(existingMember.Theses).some(code=>!entries[code])
                && !confirm('已清空原本的論文欄位，確定移除這筆補登資料？')) return;
            if (Object.keys(entries).length || existingMember?.Theses) payload.Theses = entries;
        }

        const btn = document.getElementById('btn-save-m');
        btn.innerText = "儲存中...";
        btn.disabled = true;

        try {
            if (payload.Role === 'Admin'
                && !confirm(`請確認此成員的 Google 綁定帳號確實屬於本人：\n${existingMember?.Google_Email || '尚無信箱紀錄，請先核對 Google UID'}\n\n確定授予／保留管理權限？`)) return;
            const result = await saveMemberAccess(db, payload.Student_ID, payload, this.currentUser?.uid);
            this.closeModal('member-modal');
            this.showNotification(result?.approved === false
                ? '成員資料已儲存，帳號仍未開通。請本人登入送出申請，再由管理員核准。'
                : '成員資料與管理權限已一併儲存。');
        } catch (e) {
            this.showNotification("發生錯誤：" + e.message, 'error');
        } finally {
            btn.innerText = "儲存";
            btn.disabled = false;
        }
    }
};
