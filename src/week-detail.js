import { escapeHtml as esc } from './utils.js';
import { day } from './week-summary.js';

const date = value => day(value).replaceAll('-', '/');
const desc = (a, b) => b.sortDate.localeCompare(a.sortDate);
const lines = values => values.filter(Boolean).join('　');

export function logDetail(item, name, start, last) {
    const reported = date(item.Date_Reported);
    const resolved = date(item.Date_Resolved);
    const changed = [item.Updated_At, item.Created_At, item.Date_Resolved].map(day)
        .filter(d => d >= start && d <= last).sort().pop();
    const closed = item.Status === 'Closed';
    return {
        id: item.Log_ID, title: name || item.Instrument_ID || '未指定儀器',
        status: closed ? '已結案' : '未結案', closed,
        problem: item.Problem_Desc || '未填寫問題', solution: item.Solution,
        sortDate: changed || day(item.Date_Reported),
        meta: lines([reported && '回報 ' + reported,
            changed && date(changed) !== reported && date(changed) !== resolved && '更新 ' + date(changed),
            closed && resolved && '結案 ' + resolved])
    };
}

export function billDetail(item, payer, amount, repayment = false) {
    const when = repayment ? item.Payback_Date : item.Date || item.Created_At;
    return {
        id: item.Txn_ID, title: String(item.Description || '').replace(/^(?:🏧|💰)\s*/u, '') || '未命名項目',
        amount, sortDate: day(when),
        meta: lines([date(when), item.Payer === 'Fund' ? '公積金' : (repayment ? '還給 ' : '代墊 ') + payer])
    };
}

function renderRow(row) {
    const {id, title, meta, amount, status, closed, problem, solution} = row;
    const end = amount ? `<strong class="wd-amount">${esc(amount)}</strong>`
        : status ? `<span class="wd-state ${closed ? 'resolved' : ''}">${esc(status)}</span>` : '';
    const content = `<span class="wd-title">${esc(title)}</span>${end}
        ${problem ? `<span class="wd-problem">${esc(problem)}</span>` : ''}
        ${solution ? `<span class="wd-solution"><b>${closed ? '處理方式' : '進度'}</b>${esc(solution)}</span>` : ''}
        ${meta ? `<span class="wd-meta">${meta.split('　').map(part => '<span>' + esc(part) + '</span>').join('')}</span>` : ''}`;
    return id ? `<button class="wd-row" type="button" data-item="${esc(id)}">${content}<i class="ph ph-caret-right" aria-hidden="true"></i></button>`
        : `<div class="wd-row">${content}</div>`;
}

export function renderWeekGroups(groups) {
    const sections = Object.entries(groups).filter(([,rows]) => rows.length);
    if (!sections.length) return '';
    const history = label => ['目前未結案','目前待還'].includes(label);
    const quiet = sections.every(([label]) => history(label));
    return (quiet ? '<p class="wd-empty">這段期間沒有新增或異動。</p>' : '') +
        sections.map(([label,rows]) => {
            const title = `${esc(label)} <span>${rows.length}</span>`;
            const items = rows.map(row => Array.isArray(row) ? {id:row[0],title:row[1]} : row);
            if (items[0].sortDate !== undefined) items.sort(desc);
            const body = items.map(renderRow).join('');
            return history(label) ? `<details class="wd-group"><summary>${title}<i class="ph ph-caret-down" aria-hidden="true"></i></summary>${body}</details>`
                : `<section class="wd-group"><h4>${title}</h4>${body}</section>`;
        }).join('');
}
