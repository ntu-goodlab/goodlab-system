// Work on the whole filtered, sorted snapshot. Navigation never starts another listener.
export function listPage(rows, requested, size = 25) {
    const total = rows.length;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, requested || 1));
    const start = (page - 1) * size;
    return { page, pages, total, start, rows: rows.slice(start, start + size) };
}

export function setupTableSort(selector, state, render) {
    const headers = document.querySelectorAll(selector + ' th[data-sort]');
    const update = () => headers.forEach(header => {
        const active = state.key === header.dataset.sort;
        const ascending = state.direction === 'asc';
        if (active) header.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
        else header.removeAttribute('aria-sort');
        const icon = !active ? 'caret-up-down' : ascending ? 'arrow-up' : 'arrow-down';
        header.querySelector('i').className = 'ph ph-' + icon;
    });
    headers.forEach(header => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'table-sort';
        button.textContent = header.textContent.trim();
        const icon = document.createElement('i');
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
        button.onclick = () => {
            const key = header.dataset.sort;
            state.direction = state.key === key && state.direction === 'asc' ? 'desc' : 'asc';
            state.key = key;
            update();
            render();
        };
        header.replaceChildren(button);
    });
    update();
}

export function filterButtons(selector, value, key = 'val') {
    document.querySelectorAll(selector).forEach(button => {
        const active = button.dataset[key] === value;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
}

export function resultCount(id, label, clear) {
    const area = document.getElementById(id + '-results');
    area.querySelector('[role="status"]').textContent = label;
    const button = area.querySelector('.list-clear');
    button.hidden = !clear;
    button.onclick = clear || null;
}

export function clearList(id, message = '') {
    resultCount(id, message);
    const area = document.getElementById(id + '-results');
    delete area.dataset.query;
    delete area.dataset.page;
    area.querySelector('nav')?.replaceChildren();
    document.getElementById(id + '-footer')?.replaceChildren();
}

export function pagedRows(id, rows, { query, label, clear, render, cached }) {
    const area = document.getElementById(id + '-results');
    const key = JSON.stringify(query);
    const current = listPage(rows, area.dataset.query === key ? Number(area.dataset.page) : 1);
    const { start, page, total, pages } = current;
    area.dataset.query = key;
    area.dataset.page = page;
    const range = pages > 1 ? `${start + 1}–${start + current.rows.length} / ` : `${label} · 共 `;
    resultCount(id, `${range}${total} 筆${cached ? '（快取可能不完整）' : ''}`, clear);

    function move(next) {
        area.dataset.page = next;
        render();
        area.focus({ preventScroll: true });
        area.scrollIntoView({ block: 'start' });
    }
    for (const nav of [area.querySelector('nav'), document.getElementById(id + '-footer')]) {
        nav.replaceChildren();
        if (pages === 1) continue;
        nav.innerHTML = `<button type="button" aria-label="上一頁" ${page === 1 ? 'disabled' : ''}><i class="ph ph-caret-left" aria-hidden="true"></i><span>上一頁</span></button>
            <select aria-label="跳至頁碼">${Array.from({ length: pages }, (_, i) =>
                `<option value="${i + 1}" ${page === i + 1 ? 'selected' : ''}>${i + 1} / ${pages}</option>`).join('')}</select>
            <button type="button" aria-label="下一頁" ${page === pages ? 'disabled' : ''}><span>下一頁</span><i class="ph ph-caret-right" aria-hidden="true"></i></button>`;
        nav.firstElementChild.onclick = () => move(page - 1);
        nav.lastElementChild.onclick = () => move(page + 1);
        nav.querySelector('select').onchange = event => move(Number(event.target.value));
    }
    return current.rows;
}
