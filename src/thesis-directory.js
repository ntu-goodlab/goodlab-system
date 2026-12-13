import { escapeHtml as esc } from './utils.js';

// Presentation only. Never use bibliography matches to create or authorize accounts.
const pairs = new Map([['53749','77576'],['61482','19726'],['16059','67377']]);
const key = p => pairs.get(p.id) || p.id;

// The lab confirmed these two Chen records are different people.
const distinctAuthors = new Set(['84379','98686']);
function cardNote(group) {
    if (distinctAuthors.has(group[0].id)) return '同名不同人';
    if (group.length < 2) return '';
    return key(group[0]) === '19726' ? '碩博合列 · 推定' : '碩博合列';
}

export function candidatePapers(member, members, papers) {
    const name = member.Name_Ch?.trim();
    if (!name || member.Status !== 'Alumni') return [];
    const degree = { Master: '碩士', PhD: '博士' }[member.Degree];
    if (!degree) return [];
    const matches = papers.filter(p => p.author === name && !p.joint);
    const candidates = matches.filter(p => p.degree === degree);
    if (candidates.length !== 1) return [];
    const rows = matches.filter(p => key(p) === key(candidates[0]));
    const owners = members.filter(m => m.Status === 'Alumni' && m.Name_Ch?.trim() === name &&
        rows.some(p => p.degree === ({ Master: '碩士', PhD: '博士' })[m.Degree]));
    return owners.length === 1 ? rows : [];
}

export function matchDirectory(members, papers) {
    const matches = new Map(members.map(m => [m, candidatePapers(m, members, papers)]));
    const represented = new Set([...matches.values()].flat().map(p => p.id));
    return { matches, archive: papers.filter(p => !represented.has(p.id)) };
}

export const paperYear = p => p.year ? p.year + ' 學年度' : p.published + ' 出版';
const slim = p => 'https://ntu.primo.exlibrisgroup.com/nde/fulldisplay?vid=886NTU_INST:886NTU_INST_NDE&lang=zh-tw&docid=alma' + encodeURIComponent(p.alma) + '&context=L&adaptor=Local%20Search%20Engine';
const tdr = p => 'https://tdr.lib.ntu.edu.tw/jspui/handle/123456789/' + encodeURIComponent(p.id);
const source = p => p.source === 'TDR' ? tdr(p) : p.handle ? 'https://hdl.handle.net/11296/' + encodeURIComponent(p.handle) : slim(p);
const external = (p,label) => `<a target="_blank" rel="noopener noreferrer" href="${esc(source(p))}">${esc(label)} ↗</a>`;

function thesisLine(p) {
    return `<div class="thesis-line"><small>${p.degree} · ${p.graduated ? p.graduated + ' 年畢業' : paperYear(p)} · ${esc(p.dept)}</small>
        ${paperLink(p)}
        ${p.published || p.source === 'TDR' ? '' : `<small>${external(p,p.handle?'國圖書目':'臺大館藏')}</small>`}</div>`;
}

export function relatedPapers(member,members,papers) {
    const rows = candidatePapers(member,members,papers);
    if (!rows.length) return '';
    return `<div class="paper-candidate"><strong>畢業論文</strong>${rows.map(thesisLine).join('')}</div>`;
}

export function authorCards(papers, term, joint = false, memberCards = []) {
    const groups = new Map();
    for (const p of papers) {
        if (!p.author || Boolean(p.joint) !== joint) continue;
        const id = key(p);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(p);
    }
    const rows = [...groups.values()].filter(group => group.some(p =>
        [p.author,p.title,p.dept,p.degree,paperYear(p),p.graduated].join(' ').toLowerCase().includes(term)));
    if (!rows.length && !memberCards.length) return '';
    return `<section class="member-directory-group">
        <div class="member-directory-heading"><h3>${joint?'共同指導':'歷屆成員'}<span>${rows.length + memberCards.length} 筆</span></h3></div>
        <div class="member-directory-grid">${memberCards.join('')}${rows.map(group=>`<article class="member-directory-card author-card">
            <div><strong>${esc(group[0].author)}</strong>${cardNote(group) ? `<small>${cardNote(group)}</small>` : ''}</div>
            ${group.map(thesisLine).join('')}
        </article>`).join('')}</div></section>`;
}

export function paperLink(p) {
    if (p.published) return external(p,p.title);
    return `<a class="paper-title" target="_blank" rel="noopener noreferrer" href="${tdr(p)}">${esc(p.title)} <i class="ph ph-arrow-up-right" aria-hidden="true"></i></a>`;
}

export function paperList(papers, term, degree, year) {
    const results = papers.filter(p => (!degree || degree === p.degree) && (!year || String(p.year ?? p.published) === year)
        && [p.title,p.author,p.dept,paperYear(p),p.degree,p.author?"":"作者待查"].join(' ').toLowerCase().includes(term));
    return `<div class="papers"><div class="paper-intro"><strong>吳忠幟老師指導論文 · ${results.length} 篇</strong>
        <small>含共同指導。題名連至臺大典藏或館藏，作者連至書目來源。<a href="https://tw-labook.pages.dev/ntu/p/吳忠幟/" target="_blank" rel="noopener noreferrer">Labook</a> · <a href="https://data.gov.tw/dataset/14024" target="_blank" rel="noopener noreferrer">國家圖書館</a></small></div>
        ${results.map(p => `<article class="paper-row"><div><b>${paperYear(p)}</b> ${p.degree}</div>
        <div>${paperLink(p)}<small>${p.author ? external(p,p.author) : '作者待查'} · ${esc(p.dept)}${p.joint ? ' · 共同指導' : ''}</small></div></article>`).join('') || '<p class="empty-state">查無符合的論文</p>'}</div>`;
}
