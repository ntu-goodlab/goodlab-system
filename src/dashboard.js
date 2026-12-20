import { billDetail, logDetail, renderWeekGroups } from './week-detail.js';
import { day, weeklyData } from './week-summary.js';
/**
 * GOODLAB — 總覽與公告模組
 *
 * bulletins/meeting：本學期 Meeting 固定資訊
 * bulletins/{id}：一般公告
 */
import { db, doc, setDoc, deleteDoc } from './firebase.js';
import { DUTY_CLEANING_TASKS, DUTY_SUPPLY_ITEMS, DUTY_NOTES } from './constants.js';
import { formatDutyHistoryRange } from './duty-history.js';
import { isDutySupplyReadyForSubmit } from './duty-supplies.js';
import { captureFormDrafts, restoreFormDrafts } from './form-draft.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
})[character]);

const safeUrl = value => {
    const url = String(value || '').trim();
    return /^https?:\/\//i.test(url) ? escapeHtml(url) : '';
};

const localDateString = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const displayDate = value => {
    if (!value) return '';
    const date = new Date(`${value}T00:00:00`);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return date.toLocaleDateString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' });
};

const formatMoney = value => {
    const amount = Number(value) || 0;
    return `${amount < 0 ? '-' : ''}$${Math.abs(amount).toLocaleString('zh-TW')}`;
};

export const dashboardModule = {
    previousWeek: new URLSearchParams(location.search).get('week') === weeklyData({}, true).start,
    overviewEditorOpen: false,
    overviewMeetingEditorOpen: false,
    overviewNoticeEditId: null,

    _getVisibleBulletins: function() {
        const today = localDateString();
        return [...(this.data.bulletins || [])]
            .filter(item => item.published === true && (!item.expires_on || item.expires_on >= today))
            .sort((a, b) => {
                if (a.kind !== b.kind) return a.kind === 'meeting' ? -1 : 1;
                if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
                if (a.priority !== b.priority) return a.priority === 'important' ? -1 : 1;
                return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
            });
    },

    _getLatestDutyHandoff: function() {
        return [...this.data.duty_records]
            .filter(record => record.submitted && String(record.note || '').trim())
            .sort((a, b) => String(b.submitted_at || b._id || '').localeCompare(String(a.submitted_at || a._id || '')))[0] || null;
    },

    _getOverviewDutyData: function() {
        const result = typeof this._getCurrentDutyPerson === 'function' ? this._getCurrentDutyPerson() : null;
        const record = result?.record || null;
        const assignedTo = result?.assignedTo || record?.assigned_to || record?.scheduled_to || '';
        const isCurrentUser = Boolean(this.currentMember?.Student_ID && this.currentMember.Student_ID === assignedTo);
        const completedCount = record
            ? [...DUTY_CLEANING_TASKS.filter(t => t.id !== 'supply_check').map(task => Boolean(record.cleaning?.[task.id])),
               ...DUTY_SUPPLY_ITEMS.map(item => isDutySupplyReadyForSubmit(record.supplies?.[item.id]))].filter(Boolean).length
            : 0;
        const totalCount = DUTY_CLEANING_TASKS.filter(t => t.id !== 'supply_check').length + DUTY_SUPPLY_ITEMS.length;
        const weekId = record?._id || record?.week_start || this._getDutyWeekId();
        const nextDate = new Date();
        nextDate.setDate(nextDate.getDate() + 7);
        const nextWeekId = this._getDutyWeekId(nextDate);

        let nextMember = null;
        let nextLabel = '完成後下一位';
        if (result?.roster?.length) {
            const nextRecord = this.data.duty_records.find(item => item._id === nextWeekId);
            const nextId = nextRecord?.assigned_to || nextRecord?.scheduled_to;
            if (nextId && ['admin', 'manual'].includes(nextRecord?.assignment_source)) {
                nextMember = result.roster.find(member => member.Student_ID === nextId) || null;
                nextLabel = '下週已指定';
            } else if (!record?.submitted) {
                // 尚未提交時不預告換人，因為實際規則是原值日生順延。
                nextMember = this.approvedAccessEnabled ? result.scheduledMember
                    : result.member || result.roster.find(member => member.Student_ID === assignedTo) || null;
                nextLabel = '未完成將順延';
            } else {
                nextMember = nextId
                    ? result.roster.find(member => member.Student_ID === nextId)
                    : this._getNextDutyMember(result.roster, result.scheduledTo || assignedTo);
            }
        }

        return {
            result,
            record,
            assignedTo,
            isCurrentUser,
            completedCount,
            totalCount,
            weekId,
            nextWeekId,
            nextMember,
            nextLabel,
            submitted: Boolean(record?.submitted)
        };
    },

    _getOverviewTasks: function(dutyData) {
        const tasks = [];
        if (dutyData.isCurrentUser && !dutyData.submitted) tasks.push({
            icon: 'ph-broom', title: '本週輪到你值日',
            detail: `已完成 ${dutyData.completedCount} / ${dutyData.totalCount} 項`,
            action: "app.switchTab('duty')", label: '繼續填寫', tone: 'warning'
        });
        const settings = this.approvedAccessEnabled ? this.data.inventoryStatus?.[0]
            : this.data.inventory.find(item => item.Property_ID === '_SETTINGS_');
        const inventoryOpen = Boolean(settings?.IsOpen);

        if (inventoryOpen) {
            const pendingCount = this.data.inventory.filter(item =>
                item.Property_ID !== '_SETTINGS_' && item.Status !== 'Checked'
            ).length;
            tasks.push({
                icon: 'ph-list-checks',
                title: '財產盤點目前開放中',
                detail: this.approvedAccessEnabled && this.realtimeLoadState.inventory !== 'loaded' ? '前往盤點頁查看未完成項目' : pendingCount ? `尚有 ${pendingCount} 筆未完成` : '目前項目皆已完成',
                action: "app.switchTab('inventory')",
                label: '前往清點',
                tone: pendingCount || (this.approvedAccessEnabled && this.realtimeLoadState.inventory !== 'loaded') ? 'warning' : 'success'
            });
        }

        return tasks;
    },

    _renderOverviewTasks: function(tasks) {
        if (!tasks.length) return '';

        const rows = tasks.map(task => `<div class="overview-task overview-task-${task.tone}">
                <span class="overview-task-icon"><i class="ph ${task.icon}" aria-hidden="true"></i></span>
                <span class="overview-task-copy"><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(task.detail)}</span></span>
                <button type="button" class="btn btn-secondary btn-sm" onclick="${task.action}">${escapeHtml(task.label)}</button>
            </div>`).join('');

        return `<section class="overview-panel" aria-labelledby="overview-task-heading">
            <div class="overview-panel-header"><div><h3 id="overview-task-heading">待處理事項</h3><p>需要成員確認或操作的項目</p></div></div>
            <div class="overview-task-list">${rows}</div>
        </section>`;
    },

    _renderBulletins: function(isAdmin) {
        const visibleBulletins = this._getVisibleBulletins();
        const source = isAdmin && this.showAllNotices ? [...(this.data.bulletins || [])] : visibleBulletins;
        const meeting = source.find(item => item._id === 'meeting' || item.kind === 'meeting')
            || (isAdmin && this.showAllNotices ? { _id: 'meeting', kind: 'meeting', title: '本學期 Meeting', published: false } : null);
        const notices = source
            .filter(item => item.kind !== 'meeting' && item._id !== 'meeting')
            .sort((a, b) => {
                if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
                if (a.priority !== b.priority) return a.priority === 'important' ? -1 : 1;
                return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
            });
        const today = localDateString();

        const meetingStatus = isAdmin && meeting?.published === false
            ? '<span class="status-badge">未顯示</span>'
            : '<span class="status-badge status-badge-info">固定資訊</span>';
        const meetingHtml = meeting ? `<article class="overview-meeting">
            <span class="overview-bulletin-icon"><i class="ph ph-calendar-dots" aria-hidden="true"></i></span>
            <div class="overview-bulletin-copy">
                <div class="overview-bulletin-title"><strong>${escapeHtml(meeting.title || '本學期 Meeting')}</strong>${meetingStatus}</div>
                <div class="overview-meeting-meta">
                    ${meeting.schedule ? `<span><i class="ph ph-clock" aria-hidden="true"></i>${escapeHtml(meeting.schedule)}</span>` : ''}
                    ${meeting.location ? `<span><i class="ph ph-map-pin" aria-hidden="true"></i>${escapeHtml(meeting.location)}</span>` : ''}
                </div>
                ${meeting.content ? `<p>${escapeHtml(meeting.content).replace(/\n/g, '<br>')}</p>` : ''}
                ${safeUrl(meeting.link_url) ? `<a class="overview-inline-link" href="${safeUrl(meeting.link_url)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-arrow-square-out" aria-hidden="true"></i>${escapeHtml(meeting.link_label || '開啟 Meeting 連結')}</a>` : ''}
            </div>
            ${isAdmin ? '<div class="overview-bulletin-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="app.editMeetingInfo()"><i class="ph ph-pencil-simple" aria-hidden="true"></i>編輯 Meeting</button></div>' : ''}
        </article>` : '';

        const noticeHtml = notices.map(item => {
            const visibilityBadges = isAdmin
                ? `${item.published === false ? '<span class="status-badge">未發布</span>' : ''}${item.expires_on && item.expires_on < today ? '<span class="status-badge">已下架</span>' : ''}`
                : '';
            return `<article class="overview-notice ${item.priority === 'important' ? 'is-important' : ''}">
            <span class="overview-bulletin-icon"><i class="ph ${item.priority === 'important' ? 'ph-warning-circle' : 'ph-megaphone'}" aria-hidden="true"></i></span>
            <div class="overview-bulletin-copy">
                <div class="overview-bulletin-title"><strong>${escapeHtml(item.title)}</strong>${item.priority === 'important' ? '<span class="status-badge status-badge-warning">重要</span>' : ''}${visibilityBadges}</div>
                ${item.content ? `<p>${escapeHtml(item.content).replace(/\n/g, '<br>')}</p>` : ''}
                <div class="overview-notice-meta">
                    ${item.expires_on ? `<span>顯示至 ${displayDate(item.expires_on)}</span>` : ''}
                    ${this._renderLinkedRoutine(item, isAdmin)}
                    ${safeUrl(item.link_url) ? `<a class="overview-inline-link" href="${safeUrl(item.link_url)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-arrow-square-out" aria-hidden="true"></i>${escapeHtml(item.link_label || '開啟相關連結')}</a>` : ''}
                </div>
            </div>
            ${isAdmin ? `<div class="overview-bulletin-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="app.editOverviewNotice('${escapeHtml(item._id)}')"><i class="ph ph-pencil-simple" aria-hidden="true"></i>編輯公告</button></div>` : ''}
        </article>`;
        }).join('');

        const emptyHtml = !meetingHtml && !noticeHtml
            ? '<div class="overview-empty-compact">目前沒有公告。</div>'
            : '';

        return `<section class="overview-panel" aria-labelledby="overview-bulletin-heading">
            <div class="overview-panel-header">
                <div><h3 id="overview-bulletin-heading">實驗室公告</h3><p>包含本學期 Meeting 與近期通知</p></div>
                ${isAdmin ? '<div class="toolbar-actions"><button class="btn btn-secondary btn-sm" onclick="app.showAllNotices=!app.showAllNotices;app.renderOverview()">' + (this.showAllNotices ? '只看有效公告' : '全部公告') + '</button><button type="button" class="btn btn-secondary btn-sm" onclick="app.switchTab(&quot;routine&quot;)">管理行事</button><button type="button" class="btn btn-primary btn-sm" onclick="app.openOverviewNoticeComposer()"><i class="ph ph-plus" aria-hidden="true"></i>新增公告</button></div>' : ''}
            </div>

            <div class="overview-bulletin-list">${meetingHtml}${noticeHtml}${emptyHtml}</div>
        </section>`;
    },

    _renderLinkedRoutine: function(item, canOpenRoutine = false) {
        if (!item.routine_id) return '';
        const routine = (this.data.routines || []).find(entry => entry._id === item.routine_id);
        if (!routine) return '';
        const detail = [routine.category, routine.next_due].filter(Boolean).join(' · ');
        const label = escapeHtml(detail || routine.name || '相關行事');
        return canOpenRoutine
            ? `<button type="button" class="overview-linked-routine" onclick="app.switchTab('routine')"><i class="ph ph-calendar-check" aria-hidden="true"></i>${label}</button>`
            : `<span class="overview-linked-routine is-static"><i class="ph ph-calendar-check" aria-hidden="true"></i>${label}</span>`;
    },

    _renderStatusStrip: function(dutyData, isAdmin, accounting = null, openLogs = 0) {
        const currentName = dutyData.result?.member?.Name_Ch || '尚未排定';
        const statusLabel = dutyData.submitted ? '本週已完成' : '尚未提交';
        const statusClass = dutyData.submitted ? 'status-badge-success' : 'status-badge-warning';
        const handoff = this._getLatestDutyHandoff();
        const handoffName = handoff ? this.getMemberName(handoff.assigned_to || handoff.scheduled_to) : '';
        const handoffText = handoff
            ? `<span class="overview-duty-handoff"><i class="ph ph-note" aria-hidden="true"></i>${escapeHtml(handoff.note)}<small>${escapeHtml(handoffName)}</small></span>`
            : '';

        return `<section class="overview-status-strip${isAdmin ? '' : ' is-user'}" aria-label="本週值日與實驗室摘要">
            <button type="button" class="overview-duty-primary" onclick="app.switchTab('duty')">
                <span class="overview-duty-icon"><i class="ph ph-broom" aria-hidden="true"></i></span>
                <span class="overview-duty-main">
                    <span class="overview-duty-label">本週值日生 · ${escapeHtml(formatDutyHistoryRange(dutyData.weekId))}</span>
                    <span class="overview-duty-name-row"><strong>${escapeHtml(currentName)}</strong><span class="status-badge ${statusClass}">${statusLabel}</span></span>
                    <span class="overview-duty-progress">已完成 ${dutyData.completedCount}/${dutyData.totalCount} 項 · ${escapeHtml(dutyData.nextLabel)} ${escapeHtml(dutyData.nextMember?.Name_Ch || '尚未排定')}</span>
                    ${handoffText}
                </span>
                <span class="overview-duty-action">查看值日工作<i class="ph ph-arrow-right" aria-hidden="true"></i></span>
            </button>
            ${isAdmin ? `<div class="overview-mini-stats">
                <button type="button" onclick="app.switchTab('accounting')">
                    <span><i class="ph ph-wallet" aria-hidden="true"></i>帳務可用餘額</span>
                    <strong>${formatMoney(accounting?.totalBalance || 0)}</strong>
                    <small>戶頭與現金合計</small>
                </button>
                <button type="button" onclick="app.switchTab('logs')">
                    <span><i class="ph ph-wrench" aria-hidden="true"></i>待處理維修</span>
                    <strong>${openLogs} <small>筆</small></strong>
                    <small>查看目前狀態</small>
                </button>
            </div>` : ''}
        </section>`;
    },

    _weekCards() {
        const w = weeklyData(this.data, this.previousWeek);
        const live = this._getOverviewDutyData();
        const duty = w.duty || (!this.previousWeek && live.record);
        const member = id => this.data.members.find(m => m.Student_ID === id)?.Name_Ch || id || '未指定';
        const assigned = member(duty?.assigned_to || (!this.previousWeek ? live.assignedTo : ''));
        const ordered = DUTY_SUPPLY_ITEMS.filter(i => duty?.supplies?.[i.id] === 'ordered').map(i => i.name);
        const pending = w.pending.reduce((sum, x) => sum + Math.abs(Number(x.Amount) || 0), 0);
        const log = x => logDetail(x, this.data.instruments.find(i => i.Instrument_ID === x.Instrument_ID)?.Name, w.start, w.last);
        const bill = x => billDetail(x, member(x.Payer), formatMoney(x.Amount));
        const repayment = x => billDetail(x, member(x.Payer), formatMoney(Math.abs(x.Amount)), true);
        const task = x => ({id:x._id, title:x.name, meta:day(x.next_due)});
        const cards = {
            duty: { title:'值日生', sources:['members','duty_records'], icon:'broom',
                main: duty ? assigned : '尚無紀錄',
                sub: duty?.submitted ? '已提交' : duty ? (this.previousWeek ? '未提交' : `已完成 ${live.completedCount} / ${live.totalCount} 項`) : '',
                groups: duty ? { '排班與進度': [[null, `原排 ${member(duty.scheduled_to)} · 實際 ${assigned} · ${duty.submitted ? '已提交' : '未提交'}`]],
                    '已叫貨': ordered.map(name => [null,name]), '交接留言': duty.note ? [[null,duty.note]] : [],
                    ...(!this.previousWeek && live.nextMember ? { '下週安排': [[null,live.nextLabel + ' · ' + member(live.nextMember.Student_ID)]] } : {}) } : {} },
            logs: { title:'維修紀錄', sources:['logs','instruments'], icon:'wrench',
                main: `新增 ${w.created.length} · 更新 ${w.updated.length}`, sub: `目前未結案 ${w.open.length} 件`,
                groups: { '新增回報': w.created.map(log), '舊案更新': w.updated.map(log), '目前未結案': w.open.map(log) } },
            accounting: { title:'公積金', sources:['accounting','members'], icon:'wallet',
                main: formatMoney(this.getAccountingSummary().totalBalance), sub: `新增 ${w.entries.length} · 還款 ${w.repayments.length} · 待還 ${formatMoney(pending)}`,
                groups: { '新增帳目': w.entries.map(bill), '期間還款': w.repayments.map(repayment), '目前待還': w.pending.map(bill) } },
            routine: { title:'行事', sources:['routines'], icon:'calendar-dots',
                main: `完成 ${w.done.length} · 逾期 ${w.overdue.length}`, sub: `${w.reference} 起七天內 ${w.soon.length} 件`,
                groups: { '期間完成': w.done.map(r => ({id:r._id, title:r.name, meta:day(r.last_done || r.completed_at)})), '逾期': w.overdue.map(task), '七天內到期': w.soon.map(task) } }
        };
        for (const [key,c] of Object.entries(cards)) {
            if (this.approvedAccessEnabled && ['accounting','logs'].includes(key) && !this.weekDetails.has(key)
                && (c.sources.some(k=>this.realtimeLoadState[k] !== 'loaded') || (key==='logs' && this.activeLogScope!=='All'))) {
                c.main = '查看統計';
                c.sub = '點選載入本週與上週資料';
                c.groups = {};
                c.deferred = true;
                continue;
            }
            const states = c.sources.map(k => this.realtimeLoadState[k]);
            if (!states.every(s => s === 'loaded')) {
                c.main = states.includes('error') ? '讀取失敗' : '載入中…';
                c.groups = {};
                c.sub = '';
            }
        }
        return { cards, period: w.start + ' – ' + w.last + (this.previousWeek ? ' · 依目前資料重算' : '') };
    },

    _renderOperationsOverview() {
        const { cards, period } = this._weekCards();
        return `<section class="weekly"><div class="week-top"><div class="week-tabs">
            ${['本週總覽','上週總覽'].map((label,i) => `<button aria-pressed="${Boolean(i) === Boolean(this.previousWeek)}" onclick="app.previousWeek=${Boolean(i)};app.renderOverview()">${label}</button>`).join('')}
            </div><small>${period}</small></div><div class="week-grid">
            ${Object.entries(cards).map(([key,c]) => `<button class="week-card" onclick="app.openWeekDetail('${key}')">
            <span><i class="ph ph-${c.icon}"></i> ${c.title}<i class="ph ph-caret-right"></i></span>
            <strong>${escapeHtml(c.main)}</strong><small>${escapeHtml(c.sub)}</small></button>`).join('')}</div></section>`;
    },

    openWeekDetail(key) {
        if (this.currentRole !== 'Admin') return;
        const { cards, period } = this._weekCards();
        const c = cards[key];
        if (c.deferred) {
            this.weekDetails.add(key);
            this.syncRealtimeListeners('Admin');
            this.renderOverview();
            return;
        }
        if (!c.sources.every(k => this.realtimeLoadState[k] === 'loaded')) return;
        const dialog = document.createElement('dialog');
        dialog.id = 'week-detail';
        dialog.setAttribute('aria-labelledby', 'week-heading');
        const accounting = key === 'accounting' && c.sub;
        const headline = accounting ? '目前餘額 ' + c.main : c.main;
        const destination = key === 'duty' && this.previousWeek ? '執行紀錄' : c.title;
        dialog.innerHTML = `<header><div><h3 id="week-heading">${c.title}</h3><small>${escapeHtml(period)}</small></div>
            <button class="btn btn-secondary" autofocus>關閉</button></header>
            <div class="wd-body"><div class="wd-overview"><strong>${escapeHtml(headline)}</strong><small>${escapeHtml(c.sub)}</small></div>
            ${renderWeekGroups(c.groups)}</div>
            <footer><button class="btn btn-secondary" data-page>前往${destination} <i class="ph ph-arrow-right" aria-hidden="true"></i></button></footer>`;
        dialog.onclick = event => {
            const button = event.target.closest('button');
            if (!button) return;
            dialog.close();
            if (this.currentRole !== 'Admin') return;
            if (button.hasAttribute('data-page')) this.switchTab(key === 'duty' && this.previousWeek ? 'duty-history' : key);
            if (button.dataset.item) {
                const method = {logs:'openLogModal', accounting:'openAccModal', routine:'openRoutineEditModal'}[key];
                this[method](button.dataset.item);
            }
        };
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        dialog.showModal();
    },

    _renderRoutineSummary: function(isAdmin) {
        const routines = typeof this.getUpcomingRoutines === 'function'
            ? this.getUpcomingRoutines(isAdmin ? 6 : 5)
            : [];
        const today = localDateString();
        const rows = routines.map(routine => {
            let stateClass = 'routine-status-ok';
            let stateText = routine.next_due || '未設定日期';
            if (routine.next_due && routine.next_due < today) {
                stateClass = 'routine-status-overdue';
                stateText = `${routine.next_due} · 已逾期`;
            } else if (routine.next_due === today) {
                stateClass = 'routine-status-warn';
                stateText = `${routine.next_due} · 今天`;
            }

            const body = `<span>${escapeHtml(routine.name)}</span><span class="${stateClass}">${escapeHtml(stateText)}</span>`;
            if (isAdmin) return `<button type="button" class="overview-routine-row" onclick="app.switchTab('routine')">${body}</button>`;
            const url = safeUrl(routine.url);
            return url
                ? `<a class="overview-routine-row" href="${url}" target="_blank" rel="noopener noreferrer">${body}</a>`
                : `<div class="overview-routine-row is-static">${body}</div>`;
        }).join('');

        return `<section class="overview-panel" aria-labelledby="overview-routine-heading">
            <div class="overview-panel-header">
                <div><h3 id="overview-routine-heading">${isAdmin ? '近期實驗室行事' : '近期行事'}</h3><p>依日期排序</p></div>
                ${isAdmin ? '<button class="btn btn-secondary btn-sm" onclick="app.switchTab(\'routine\')">查看全部</button>' : ''}
            </div>
            <div class="overview-routine-list">${rows || '<div class="overview-empty-compact">目前沒有近期事項。</div>'}</div>
        </section>`;
    },

    _renderQuickLinks: function() {
        const vendorResource = DUTY_NOTES.find(note => note.link)?.link;
        return `<section class="overview-panel" aria-labelledby="overview-links-heading">
            <div class="overview-panel-header"><div><h3 id="overview-links-heading">常用入口</h3><p>快速進入常用工作與資料</p></div></div>
            <div class="overview-shortcuts">
                <button type="button" onclick="app.switchTab('duty')"><i class="ph ph-broom" aria-hidden="true"></i><span><strong>值日生工作</strong><small>清潔與耗材清點</small></span></button>
                <button type="button" onclick="app.switchTab('logs')"><i class="ph ph-wrench" aria-hidden="true"></i><span><strong>維修紀錄</strong><small>查看故障與處理進度</small></span></button>
                <button type="button" onclick="app.switchTab('instruments')"><i class="ph ph-microscope" aria-hidden="true"></i><span><strong>儀器與產編</strong><small>查詢設備或年度盤點</small></span></button>
                ${vendorResource ? `<a href="${safeUrl(vendorResource.url)}" target="_blank" rel="noopener noreferrer"><i class="ph ph-address-book" aria-hidden="true"></i><span><strong>廠商聯絡資料</strong><small>${escapeHtml(vendorResource.label)}</small></span></a>` : ''}
            </div>
        </section>`;
    },

    _renderMeetingEditor: function(meeting) {
        return `<section class="overview-inline-editor" data-draft-key="meeting" aria-labelledby="meeting-editor-heading">
            <div class="overview-editor-heading"><div><h4 id="meeting-editor-heading">編輯本學期 Meeting</h4><p>變更會直接顯示在這張資訊卡。</p></div></div>
            <div class="overview-editor-grid">
                <div class="form-group"><label for="meeting-title">標題</label><input id="meeting-title" type="text" value="${escapeHtml(meeting.title || '本學期 Meeting')}"></div>
                <div class="form-group"><label for="meeting-schedule">時間</label><input id="meeting-schedule" type="text" value="${escapeHtml(meeting.schedule || '')}" placeholder="例如：每週三 14:00–16:00"></div>
                <div class="form-group"><label for="meeting-location">地點</label><input id="meeting-location" type="text" value="${escapeHtml(meeting.location || '')}" placeholder="例如：電機二館 301"></div>
                <div class="form-group"><label for="meeting-link-url">相關連結（選填）</label><input id="meeting-link-url" type="url" value="${escapeHtml(meeting.link_url || '')}"></div>
                <div class="form-group overview-editor-wide"><label for="meeting-content">補充說明（選填）</label><textarea id="meeting-content" rows="3">${escapeHtml(meeting.content || '')}</textarea></div>
                <label class="overview-check overview-editor-wide"><input id="meeting-published" type="checkbox" ${meeting.published !== false ? 'checked' : ''}>顯示於一般成員總覽</label>
            </div>
            <div class="overview-editor-actions"><button type="button" class="btn btn-secondary" onclick="app.cancelMeetingInfoEdit()">取消</button><button type="button" class="btn btn-primary" id="btn-save-meeting" onclick="app.saveMeetingInfo()">儲存 Meeting</button></div>
        </section>`;
    },

    _renderNoticeEditor: function(editing = {}) {
        const isEditing = Boolean(this.overviewNoticeEditId);
        const routineOptions = [...(this.data.routines || [])]
            .sort((a, b) => String(a.next_due || '9999').localeCompare(String(b.next_due || '9999')))
            .map(routine => `<option value="${escapeHtml(routine._id)}" ${editing.routine_id === routine._id ? 'selected' : ''}>${escapeHtml(routine.name || '未命名行事')}${routine.next_due ? `｜${escapeHtml(routine.next_due)}` : ''}</option>`)
            .join('');

        return `<section class="overview-inline-editor ${isEditing ? 'is-editing' : 'is-new'}" data-draft-key="notice-${escapeHtml(editing._id || 'new')}" aria-labelledby="notice-editor-heading">
            <div class="overview-editor-heading" hidden><div><h4 id="notice-editor-heading">${isEditing ? '編輯公告' : '新增公告'}</h4></div></div>
            <div class="overview-editor-grid">
                <div class="form-group overview-editor-wide"><label for="notice-title">標題</label><input id="notice-title" type="text" value="${escapeHtml(editing.title || '')}"></div>
                <div class="form-group overview-editor-wide"><label for="notice-content">內容</label><textarea id="notice-content" rows="4">${escapeHtml(editing.content || '')}</textarea></div>
            </div><label class="overview-check"><input id="notice-published" type="checkbox" ${editing.published !== false ? 'checked' : ''}>向一般成員顯示</label>
            <details class="editor-options"><summary>進階設定（連結、置頂、下架）</summary><div class="overview-editor-grid">
                <div class="form-group"><label for="notice-priority">重要程度</label><select id="notice-priority"><option value="normal" ${editing.priority !== 'important' ? 'selected' : ''}>一般</option><option value="important" ${editing.priority === 'important' ? 'selected' : ''}>重要</option></select></div>
                <div class="form-group"><label for="notice-expires">下架日期（選填）</label><input id="notice-expires" type="date" value="${escapeHtml(editing.expires_on || '')}"></div>
                <div class="form-group overview-editor-wide"><label for="notice-routine">連結實驗室行事（選填）</label><select id="notice-routine"><option value="">不連結行事</option>${routineOptions}</select><small>行事日期變更時，公告會同步更新。</small></div>
                <div class="form-group"><label for="notice-link-label">連結文字（選填）</label><input id="notice-link-label" type="text" value="${escapeHtml(editing.link_label || '')}"></div>
                <div class="form-group"><label for="notice-link-url">連結網址（選填）</label><input id="notice-link-url" type="url" value="${escapeHtml(editing.link_url || '')}"></div>
                <label class="overview-check"><input id="notice-pinned" type="checkbox" ${editing.pinned ? 'checked' : ''}>置頂顯示</label>
            </div>
            </details><div id="overview-notice-error" class="form-error" role="alert"></div>
            <div class="overview-editor-actions">
                ${isEditing ? `<button type="button" class="btn btn-secondary btn-icon-danger overview-delete-action" onclick="app.deleteOverviewNotice('${escapeHtml(editing._id)}')"><i class="ph ph-trash" aria-hidden="true"></i>刪除公告</button>` : ''}
                <span class="overview-editor-action-spacer"></span>
                <button type="button" class="btn btn-secondary" onclick="app.cancelOverviewNoticeEdit()">取消</button>
                <button type="button" class="btn btn-primary" id="btn-save-notice" onclick="app.saveOverviewNotice()">${isEditing ? '儲存變更' : '新增公告'}</button>
            </div>
        </section>`;
    },

    renderOverview: function() {
        const container = document.getElementById('overview-content');
        if (!container || !this.currentMember) return;
        const drafts = captureFormDrafts(container);

        const isAdmin = this.currentRole === 'Admin';
        const dutyData = this._getOverviewDutyData();
        const tasks = this._getOverviewTasks(dutyData);
        const updates = `<button type="button" class="release-note" onclick="app.directorySection='alumni';document.getElementById('search-member').value='';app.switchTab('members');app.showPapers(false);document.getElementById('member-list').scrollIntoView({block:'start'})">
            <i class="ph ph-megaphone-simple" aria-hidden="true"></i><span>名冊更新 · 歷屆成員可依學位及年份查詢</span><i class="ph ph-caret-right" aria-hidden="true"></i></button>`;

        if (isAdmin) {
            container.innerHTML = `
                ${updates}
                ${this._renderOperationsOverview()}
                ${this.dutyAccessWarning?.(dutyData) || ''}
                ${this.realtimeLoadState.bulletins === 'loaded' ? this._renderBulletins(true) :
                    (this.realtimeLoadState.bulletins === 'error' ? '公告讀取失敗' : '公告載入中…')}`;
            restoreFormDrafts(container, drafts);
            return;
        }

        container.innerHTML = `
            ${updates}
            ${this._renderOverviewTasks(tasks)}
            ${dutyData.isCurrentUser && !dutyData.submitted ? '' : this._renderStatusStrip(dutyData, false)}
            ${this._renderBulletins(false)}
            ${this._renderRoutineSummary(false)}
            ${this._renderQuickLinks()}`;
    },

    toggleOverviewEditor: function() {
        this.openOverviewNoticeComposer();
    },

    openOverviewNoticeComposer: function() {
        if (this.currentRole !== 'Admin') return;
        this.overviewEditorOpen = true;
        this.overviewMeetingEditorOpen = false;
        this.overviewNoticeEditId = null;
        this._showOverviewEditor('新增公告', this._renderNoticeEditor({}), 'cancelOverviewNoticeEdit');
    },

    editMeetingInfo: function() {
        if (this.currentRole !== 'Admin') return;
        this.overviewMeetingEditorOpen = true;
        this.overviewEditorOpen = false;
        this.overviewNoticeEditId = null;
        const meeting = this.data.bulletins.find(item => item._id === 'meeting') || {};
        this._showOverviewEditor('編輯 Meeting', this._renderMeetingEditor(meeting), 'cancelMeetingInfoEdit');
    },

    _showOverviewEditor: function(title, content, cancelAction) {
        document.getElementById('bulletin-editor-modal')?.remove();
        const modal = document.createElement('div');
        modal.id = 'bulletin-editor-modal';
        modal.className = 'modal';
        modal.innerHTML = `<div class="modal-content bulletin-editor-dialog"><div class="modal-header"><h3>${title}</h3><button type="button" class="close" aria-label="關閉編輯" onclick="app.${cancelAction}()">&times;</button></div><div class="modal-body">${content}</div></div>`;
        document.body.appendChild(modal);
    },

    cancelMeetingInfoEdit: function() {
        this.closeModal('bulletin-editor-modal');
        this.overviewMeetingEditorOpen = false;
        this.renderOverview();
    },

    editOverviewNotice: function(id) {
        if (this.currentRole !== 'Admin') return;
        this.overviewNoticeEditId = id;
        this.overviewEditorOpen = false;
        this.overviewMeetingEditorOpen = false;
        const notice = this.data.bulletins.find(item => item._id === id);
        if (notice) this._showOverviewEditor('編輯公告', this._renderNoticeEditor(notice), 'cancelOverviewNoticeEdit');
    },

    cancelOverviewNoticeEdit: function() {
        this.closeModal('bulletin-editor-modal');
        this.overviewNoticeEditId = null;
        this.overviewEditorOpen = false;
        this.renderOverview();
    },

    saveMeetingInfo: async function() {
        if (this.currentRole !== 'Admin') return;
        const button = document.getElementById('btn-save-meeting');
        const payload = {
            kind: 'meeting',
            title: document.getElementById('meeting-title')?.value.trim() || '本學期 Meeting',
            schedule: document.getElementById('meeting-schedule')?.value.trim() || '',
            location: document.getElementById('meeting-location')?.value.trim() || '',
            content: document.getElementById('meeting-content')?.value.trim() || '',
            link_url: document.getElementById('meeting-link-url')?.value.trim() || '',
            link_label: '開啟 Meeting 連結',
            published: Boolean(document.getElementById('meeting-published')?.checked),
            pinned: true,
            priority: 'normal',
            updated_at: new Date().toISOString(),
            updated_by: this.currentMember.Student_ID
        };

        if (button) { button.disabled = true; button.textContent = '儲存中…'; }
        try {
            await setDoc(doc(db, 'bulletins', 'meeting'), payload, { merge: true });
            this.overviewMeetingEditorOpen = false;
            this.closeModal('bulletin-editor-modal');
            this.renderOverview();
            this.showNotification('Meeting 資訊已儲存', 'success');
        } catch (error) {
            this.showNotification('Meeting 儲存失敗：' + error.message, 'error');
        } finally {
            if (button) { button.disabled = false; button.textContent = '儲存 Meeting'; }
        }
    },

    saveOverviewNotice: async function() {
        if (this.currentRole !== 'Admin') return;
        const title = document.getElementById('notice-title')?.value.trim() || '';
        const content = document.getElementById('notice-content')?.value.trim() || '';
        const errorElement = document.getElementById('overview-notice-error');
        if (!title || !content) {
            if (errorElement) errorElement.textContent = '請填寫公告標題與內容。';
            (!title ? document.getElementById('notice-title') : document.getElementById('notice-content'))?.focus();
            return;
        }

        const existing = this.overviewNoticeEditId
            ? this.data.bulletins.find(item => item._id === this.overviewNoticeEditId)
            : null;
        const id = this.overviewNoticeEditId || this.generateId('NTC');
        const button = document.getElementById('btn-save-notice');
        const payload = {
            kind: 'announcement',
            title,
            content,
            priority: document.getElementById('notice-priority')?.value || 'normal',
            expires_on: document.getElementById('notice-expires')?.value || null,
            link_label: document.getElementById('notice-link-label')?.value.trim() || '',
            link_url: document.getElementById('notice-link-url')?.value.trim() || '',
            routine_id: document.getElementById('notice-routine')?.value || null,
            pinned: Boolean(document.getElementById('notice-pinned')?.checked),
            published: Boolean(document.getElementById('notice-published')?.checked),
            created_at: existing?.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
            updated_by: this.currentMember.Student_ID
        };

        if (button) { button.disabled = true; button.textContent = '儲存中…'; }
        try {
            await setDoc(doc(db, 'bulletins', id), payload, { merge: true });
            this.overviewNoticeEditId = null;
            this.overviewEditorOpen = false;
            this.closeModal('bulletin-editor-modal');
            this.renderOverview();
            this.showNotification(existing ? '公告已更新' : '公告已新增', 'success');
        } catch (error) {
            this.showNotification('公告儲存失敗：' + error.message, 'error');
        } finally {
            if (button) { button.disabled = false; button.textContent = existing ? '更新公告' : '新增公告'; }
        }
    },

    deleteOverviewNotice: async function(id) {
        if (this.currentRole !== 'Admin' || !confirm('確定要刪除這則公告？')) return;
        try {
            await deleteDoc(doc(db, 'bulletins', id));
            if (this.overviewNoticeEditId === id) this.overviewNoticeEditId = null;
            this.overviewEditorOpen = false;
            this.closeModal('bulletin-editor-modal');
            this.renderOverview();
            this.showNotification('公告已刪除', 'success');
        } catch (error) {
            this.showNotification('公告刪除失敗：' + error.message, 'error');
        }
    }
};
