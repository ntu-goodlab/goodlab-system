import { escapeHtml as esc } from './utils.js';
import { buildBoard, boardToday } from './overview-board.js';

export function publicationSwitch(id, checked) {
    return `<button type="button" class="field-toggle publication-toggle" id="${id}" aria-pressed="${Boolean(checked)}"
        onclick="this.setAttribute('aria-pressed', this.getAttribute('aria-pressed') !== 'true')">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8">
            <path d="M1.5 10Q10-3 18.5 10Q10 23 1.5 10Z"/><circle cx="10" cy="10" r="3"/>
        </svg>顯示於一般成員總覽<span aria-hidden="true"></span>
    </button>`;
}

export function isPublished(id) {
    return document.getElementById(id)?.getAttribute('aria-pressed') === 'true';
}

const icon = name => `<i class="ph ph-${name}" aria-hidden="true"></i>`;
function editButton(type, id, name, archive = false) {
    const action = {行事: 'openRoutineEditModal(this.dataset.id)', 公告: 'editOverviewNotice(this.dataset.id)', Meeting:'editMeetingInfo()'}[type];
    const label = esc(`編輯${type} · ${name || ''}`);
    return `<button type="button" class="${archive ? 'btn btn-sm btn-secondary' : 'board-edit'}" data-id="${esc(id)}" aria-label="${label}" title="${label}" onclick="app.${action}">${archive ? '編輯' : icon('pencil-simple')}</button>`;
}

function link(url, label) {
    const href = String(url || '').trim();
    return /^https?:\/\//i.test(href)
        ? `<a class="overview-inline-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon('arrow-square-out')}${esc(label || '相關連結')}</a>` : '';
}

function marker(date, meeting, today) {
    if (!date) return `<span class="board-icon">${icon(meeting ? 'calendar-dots' : 'megaphone')}</span>`;
    const d = new Date(date + 'T00:00:00Z');
    const weekday = date === today ? '今天' : '週' + '日一二三四五六'[d.getUTCDay()];
    const context = date.slice(0, 4) === today.slice(0, 4) ? weekday : date.slice(0, 4);
    return `<time datetime="${date}" aria-label="${date} ${weekday}"><b>${d.getUTCMonth()+1}/${d.getUTCDate()}</b>${context}</time>`;
}

function renderEntry({ routine, meeting, notices, date }, admin, today) {
    const title = routine ? routine.name : notices[0].title;
    const item = routine || notices[0];
    const edit = admin ? editButton(routine ? '行事' : meeting ? 'Meeting' : '公告', item._id, title) : '';
    const meta = meeting ? `<div class="overview-meeting-meta">
        ${item.schedule ? `<span>${icon('clock')}${esc(item.schedule)}</span>` : ''}
        ${item.location ? `<span>${icon('map-pin')}${esc(item.location)}</span>` : ''}
    </div>` : '';
    const details = notices.map(n => {
        const sub = routine && n.title !== title ? `<strong>${esc(n.title)}</strong>` : '';
        return `<div class="board-description">${sub}
            ${n.content ? `<p>${esc(n.content)}</p>` : ''}
            ${link(n.link_url, n.link_label)}
        </div>`;
    }).join('');
    const important = notices.some(n => n.priority === 'important');
    return `<article class="board-entry${meeting ? ' board-meeting' : ''}">
        ${marker(date, meeting, today)}
        <div class="board-copy">
            <div class="board-title"><strong>${esc(title || '未命名')}</strong>
                ${important ? '<small class="board-important">重要</small>' : ''}
                ${!meeting && notices.some(n => n.pinned) ? '<small>置頂</small>' : ''}
                ${routine && !routine.visible_to_users ? '<small>僅管理員</small>' : ''}
            </div>
            ${meta}${routine?.description ? `<p>${esc(routine.description)}</p>` : ''}${details}
            ${routine && !notices.some(n => n.link_url === routine.url) ? link(routine.url) : ''}
        </div>${edit}
    </article>`;
}

export function renderBoard(data, states, admin, today = boardToday()) {
    const prefix = admin ? '' : 'public_';
    const messages = [];
    const loaded = {};
    for (const [key, label] of [['bulletins', '公告'], ['routines', '行事']]) {
        const state = states[prefix + key];
        if (state === 'loaded') loaded[key] = data[key];
        else messages.push(label + (state === 'error' ? '讀取失敗' : '載入中…'));
    }
    const { entries } = buildBoard(loaded, admin, today);
    const actions = admin && !messages.length ? `<div class="board-actions">
        <button type="button" onclick="app.openOverviewNoticeComposer()">${icon('plus')}新增公告</button>
        <button type="button" onclick="app.openRoutineEditModal()">${icon('plus')}新增行事</button>
    </div>` : '';
    if (!entries.length && !messages.length) messages.push('目前沒有公告或近期行事。');
    return `<section class="overview-panel board" aria-labelledby="board-heading">
        <header><h3 id="board-heading">公告與行事</h3>${actions}</header>
        ${entries.map(row => renderEntry(row, admin, today)).join('')}
        ${messages.length ? `<div class="overview-empty-compact" role="status">${messages.join('、')}</div>` : ''}
    </section>`;
}

export function renderArchive(data, states) {
    if (states.bulletins !== 'loaded' || states.routines !== 'loaded') {
        return [states.bulletins, states.routines].includes('error') ? '公告或行事讀取失敗' : '載入中…';
    }
    const { archive } = buildBoard(data, true);
    if (!archive.some(row => row.meeting)) archive.unshift({ item: { _id:'meeting', title:'本學期 Meeting' }, meeting:true, status:'尚未設定' });
    archive.sort((a,b) => Number(b.meeting) - Number(a.meeting)
        || String(b.item.updated_at || '').localeCompare(String(a.item.updated_at || '')));
    return `<div class="list-results"><span role="status">共 ${archive.length} 筆（含固定 Meeting）</span></div>
        <div class="overview-panel board">${archive.map(({item, meeting, date, status}) =>
        `<article class="board-entry">
            <span class="board-icon">${icon(meeting ? 'calendar-dots' : 'megaphone')}</span>
            <div class="board-copy"><strong>${esc(item.title)}</strong>
                <p>${status}${date ? ' · ' + esc(date) : ''}${item.routine_id ? ' · 沿用行事日期' : ''}${item.expires_on && item.expires_on !== date ? ' · 顯示至 ' + esc(item.expires_on) : ''}</p>
            </div>${editButton(meeting ? 'Meeting' : '公告', item._id, item.title, true)}
        </article>`).join('')}</div>`;
}
