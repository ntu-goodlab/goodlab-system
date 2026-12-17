export function canDemo(app) {
    const s = app._approvedState;
    return s?.status === 'ready' && s.role === 'Admin'
        && app.currentRole === 'Admin' && !!s.uid && s.uid === app.currentUser?.uid
        && s.member?.Status === 'Active' && s.member.Role === 'Admin';
}

let owner, viewer;
export function syncDemoEntry(app) {
    if (import.meta.env.VITE_STUDENT_DEMO) return;
    if (!canDemo(app) || owner !== app.currentUser.uid) {
        document.getElementById('student-demo-entry')?.remove();
        viewer?.close();
        owner = null;
    }
    if (!canDemo(app) || owner) return;
    const footer = document.querySelector('#help-modal .modal-footer');
    if (!footer) return;
    owner = app.currentUser.uid;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'student-demo-entry';
    button.className = 'btn btn-secondary';
    button.textContent = '學生示範';
    button.onclick = async () => {
        if (!canDemo(app) || owner !== app.currentUser.uid || viewer) return;
        const dialog = viewer = document.createElement('dialog');
        dialog.style.cssText = 'margin:0;border:0;padding:0;width:100%;height:100%;max-width:none;max-height:none;overflow:hidden';
        dialog.setAttribute('aria-label','學生示範');
        const frame = document.createElement('iframe');
        frame.title = 'GOODLAB 學生示範';
        frame.style.cssText = 'width:100%;height:100%;border:0;display:block';
        frame.setAttribute('sandbox','allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox');
        const controller = new AbortController();
        const {signal} = controller;
        dialog.onclose = () => {
            controller.abort();
            dialog.remove();
            if (viewer === dialog) viewer = null;
        };
        app.closeModal('help-modal');
        dialog.innerHTML = '<button class="btn btn-secondary">取消載入示範</button>';
        dialog.firstChild.onclick = () => dialog.close();
        document.body.append(dialog);
        dialog.showModal();
        try {
            const res = await fetch(import.meta.env.BASE_URL+'student-demo.json',{cache:'no-cache',signal});
            if (!res.ok) throw Error();
            const {html} = await res.json();
            const marker = '/*demo-session*/{}';
            if (!html.includes(marker)) throw Error();
            function show(state) {
                if (!dialog.open || !canDemo(app) || owner !== app.currentUser.uid) return;
                const json = JSON.stringify(state).replaceAll('<','\\u003c');
                frame.srcdoc = html.replace(marker,()=>json);
            }
            window.addEventListener('message', e => {
                if (e.source !== frame.contentWindow || e.origin !== 'null') return;
                if (e.data?.type === 'demo-exit') dialog.close();
                if (e.data?.type === 'demo-restart') show(e.data.state);
            }, {signal});
            dialog.replaceChildren(frame);
            show({});
        } catch {
            if (!signal.aborted) {
                dialog.close();
                app.showNotification('示範版載入失敗，請重新整理後再試。','error');
            }
        }
    };
    footer.prepend(button);
}
