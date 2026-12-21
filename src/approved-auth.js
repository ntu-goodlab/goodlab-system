import { auth, db, doc, onSnapshot, onAuthStateChanged } from './firebase.js';
import { createApprovedSession } from './approved-session.js';
import { reviseRequest, requestApprovedMembership, approveMembershipRequest } from './approved-member-access.js';
import { escapeHtml } from './utils.js';
import { approvalState } from './approval-state.js';
import { syncDemoEntry } from './demo-entry.js';

export const approvedAuthModule = {
    approvedAccessEnabled: true,
    toggleMemberView() {
        if (!this.canPreviewMember() || !this.guardEmploymentNavigation("overview")) return;
        const leaving = this.memberPreview;
        const originalTab = this.activePage;
        this.memberPreview = !leaving;
        this.applyMemberView();
        if (leaving && this._adminTab) this.switchTab(this._adminTab);
        else this.routeFromHash();
        if (!leaving) {
            this._adminTab = this.getAllowedTabs().includes(originalTab) ? null : originalTab;
        }
    },
    canPreviewMember() {
        const s = this._sessionState;
        return !import.meta.env.VITE_STUDENT_DEMO && s?.status === 'ready' && s.role === 'Admin'
            && s.member?.Status === 'Active' && s.member.Role === 'Admin' && s.uid === this.currentUser?.uid;
    },
    applyMemberView() {
        const session = this._sessionState;
        const allowed = this.canPreviewMember();
        if (!allowed) this.memberPreview = false;
        const toggle = document.getElementById('member-view');
        toggle.classList.toggle('hidden', !allowed);
        toggle.setAttribute('aria-pressed', String(!!this.memberPreview));
        toggle.querySelector('span').textContent = this.memberPreview ? '回管理員' : '成員視角';
        toggle.setAttribute('aria-label', this.memberPreview ? '成員唯讀預覽中，返回管理員視角' : '預覽一般成員視角');
        toggle.title = this.memberPreview ? '返回管理員視角' : '預覽一般成員視角（唯讀）';
        document.body.classList.toggle('member-preview', !!this.memberPreview);
        // Use the member UI and subscriptions without changing the authenticated identity.
        const state = this.memberPreview ? { ...session, role: 'User', preview: true,
            member: { ...session.member, Role: 'User' }, entry: { ...session.entry, role: 'User' } } : session;
        const priorRole = this.currentRole;
        this._approvedState = state;
        this.currentMember = state.member;
        this.currentRole = state.role;
        if (priorRole === 'Admin' && state.role !== 'Admin' || state.role === 'Guest') {
            document.getElementById('week-detail')?.remove();
            this.resetEmploymentEditors();
            this._employmentSaveToken = null;
            document.querySelectorAll('.modal:not(#bind-modal)').forEach(modal => modal.classList.add('hidden'));
            for (const id of ['overview-content', 'duty-content', 'employment-content', 'access-requests-panel']) {
                const element = document.getElementById(id); if (element) element.replaceChildren();
            }
        }
        if (state.role === 'Guest') this.activePage = 'welcome';
        this.syncRealtimeListeners(state.role);
        this.syncDutyAssistance?.(state);
        if (state.role === 'Guest' || priorRole === 'Admin' && state.role !== 'Admin') {
            this.renderRoutine(); this.renderMembers(); this.renderLogs(); this.renderInstruments(); this.renderInventory();
            this.renderAccounting(); this.renderEmployment({ preserveDrafts: false });
        }
        this.checkUserRole();
    },
    setupAuthListener() {
        let identityEpoch = 0;
        this._approvedSession = createApprovedSession({
            watch: (path, next, error) => onSnapshot(doc(db, ...path.split('/')),
                { includeMetadataChanges: true }, next, error),
            onState: state => {
                this._sessionState = state;
                this.applyMemberView();
            }
        });
        onAuthStateChanged(auth, async user => {
            const current = ++identityEpoch;
            document.getElementById('week-detail')?.remove();
            this.memberPreview = false;
            this.currentUser = user;
            this._approvedSession.stop();
            this.syncRealtimeListeners('Anonymous');
            this.membersLoaded = false;
            this._ownRequestStop?.(); this._ownRequestStop = null;
            this._ownAccessRequest = null;
            this._editingRequest = false;
            document.getElementById('join-student-id')?.remove();
            if (!user) return;
            try {
                const token = await user.getIdTokenResult();
                if (current !== identityEpoch) return;
                this._approvedSession.start({ uid: user.uid, email: token.claims.email,
                    emailVerified: token.claims.email_verified === true,
                    signInProvider: token.signInProvider });
                if (token.signInProvider === 'google.com' && token.claims.email_verified === true) {
                    this._ownRequestStop = onSnapshot(doc(db, 'access_requests', user.uid), snapshot => {
                        if (current !== identityEpoch) return;
                        const incoming = snapshot.exists() ? snapshot.data() : null;
                        if (this._ownAccessRequest?.student_id !== incoming?.student_id ||
                            this._ownAccessRequest?.return_reason !== incoming?.return_reason) this._editingRequest = false;
                        this._ownAccessRequest = incoming;
                        this.renderJoinRequest();
                    }, () => { if (current === identityEpoch) this.renderJoinRequest(); });
                }
            } catch (error) {
                if (current !== identityEpoch) return;
                this._approvedState = { role: 'Guest', status: 'error', error: error.code };
                this.checkUserRole();
            }
        });
    },
    checkUserRole() {
        const state = this._approvedState || { status: 'checking', role: 'Guest' };
        syncDemoEntry(this);
        const loggedIn = Boolean(this.currentUser);
        document.getElementById('btn-login')?.classList.toggle('hidden', loggedIn);
        document.getElementById('btn-logout')?.classList.toggle('hidden', !loggedIn);
        const info = document.getElementById('user-info');
        if (info) info.textContent = !loggedIn ? '' : state.status === 'checking' ? '正在確認使用權限…'
            : this.currentMember ? `${this.currentMember.Name_Ch} · ${this.currentRole === 'Admin' ? '管理員' : '成員'}`
            : `${this.currentUser.email || 'Google 帳號'} · ${state.status === 'error' ? '無法確認授權' : '尚未開通'}`;
        this.updateSidebarUI();
        if (document.getElementById('page-servers')?.classList.contains('active') && this.currentMember) {
            this.switchTab('servers', true);
        }
        this.renderAccessRequests();
        const modal = document.getElementById('bind-modal');
        modal?.classList.toggle('hidden', !loggedIn || Boolean(this.currentMember) || state.status === 'checking');
        this.renderJoinRequest();
        if (!this.currentMember) this.switchTab('welcome', true);
        else {
            const active = document.querySelector('.page-section.active')?.id.replace('page-', '');
            if (!this.getAllowedTabs().includes(active)) this.routeFromHash();
            this.renderOverview();
        }
    },
    renderJoinRequest() {
        const host = document.querySelector('#bind-modal .modal-body');
        if (!host || !this.currentUser || this.currentRole !== 'Guest') return;
        const user = this.currentUser, req = this._ownAccessRequest;
        const canApply = this._approvedState?.status !== 'error' && !this._approvedState?.entry;
        const editing = !req || req.return_reason || this._editingRequest;
        const draft = document.getElementById('join-student-id')?.value ?? req?.student_id ?? '';
        const title = !canApply ? '無法確認會員資格，請重新登入或聯絡管理員。'
            : req?.return_reason ? '請更正後重新送出'
            : req && !editing ? '申請已送出，等待管理員核對。'
            : req ? '更正學號' : '請填寫學號，由管理員核對 Google 帳號後開通。';
        host.innerHTML = `<p role="status"><strong>${title}</strong></p>
            <p>目前登入帳號　${escapeHtml(user.email || '')}</p>
            ${canApply && req ? `<p>申請學號　${escapeHtml(req.student_id)}</p>` : ''}
            ${canApply && req?.return_reason ? `<p role="alert">管理員留言　${escapeHtml(req.return_reason)}</p>` : ''}
            ${canApply && editing ? `<div class="form-group"><label for="join-student-id">學號</label>
            <input id="join-student-id" maxlength="32" value="${escapeHtml(draft)}" autocomplete="off" autocapitalize="none" placeholder="例如 r15999001">
            <small>特殊身分或原帳號無法登入，請聯絡管理員。</small></div>
            <button class="btn btn-primary" id="join-submit" type="button">${req ? '更新申請' : '送出申請'}</button>`
            : canApply ? '<button class="btn btn-primary" id="join-edit" type="button">更正學號</button>' : ''}
            ${canApply && req ? '<button class="btn btn-secondary" id="join-withdraw" type="button">撤回申請</button>' : ''}
            <p role="alert" id="join-error"></p>`;
        const input = host.querySelector('#join-student-id'), send = host.querySelector('#join-submit');
        if (send) {
            const check = () => { send.disabled = !!this._requestBusy || (!!req && !req.return_reason && input.value.trim().toLowerCase() === req.student_id); };
            check();
            input.oninput = check;
            input.onkeydown = e => {
                if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send.click(); }
            };
            send.onclick = () => this.submitBinding();
        }
        host.querySelector('#join-edit')?.addEventListener('click', () => {
            this._editingRequest = true;
            this.renderJoinRequest();
            document.getElementById('join-student-id')?.focus();
        });
        host.querySelector('#join-withdraw')?.addEventListener('click', async () => {
            if (this._requestBusy || !confirm('撤回這筆網站會員申請？之後仍可重新申請。')) return;
            this._requestBusy = true;
            try { await reviseRequest(db, user.uid, req); }
            catch (e) { this.showNotification(e.message, 'error'); }
            finally { this._requestBusy = false; this.renderJoinRequest(); }
        });
    },
    async submitBinding() {
        const user = this.currentUser;
        const input = document.getElementById('join-student-id');
        const button = document.getElementById('join-submit');
        if (!input || !button || button.disabled || this._requestBusy) return;
        this._requestBusy = button.disabled = true;
        input.disabled = true;
        try {
            await requestApprovedMembership(db, user, input.value.trim().toLowerCase());
            this._editingRequest = false;
        } catch (error) {
            if (user.uid === this.currentUser?.uid) {
                const alert = document.getElementById('join-error');
                if (alert) alert.textContent = error.message;
                input.disabled = false;
                input.focus();
            }
        } finally {
            this._requestBusy = button.disabled = input.disabled = false;
            if (!button.isConnected && user.uid === this.currentUser?.uid) this.renderJoinRequest();
        }
    },
    openAccessRequests() {
        if (this.currentRole !== 'Admin') return;
        this.switchTab('members');
        const panel = document.getElementById('access-requests-panel');
        panel?.focus({ preventScroll: true });
        panel?.scrollIntoView({ block: 'start' });
    },
    renderAccessRequestNotice() {
        const count = this.currentUser && this.currentRole === 'Admin'
            && this._approvedState?.status === 'ready' && this.realtimeLoadState.access_requests === 'loaded'
            ? this.data.access_requests.filter(r => !r.return_reason).length : 0;
        document.querySelectorAll('.access-request-count').forEach(badge => badge.remove());
        let notice = document.getElementById('access-request-notice');
        if (!count) { notice?.remove(); return; }
        for (const entry of document.querySelectorAll('#nav-btn-members, [data-nav-tab="members"], #mobile-more-btn')) {
            const badge = document.createElement('span'); badge.className = 'access-request-count';
            badge.textContent = count > 99 ? '99+' : String(count);
            badge.setAttribute('aria-label', `${count} 筆待核准申請`); entry.append(badge);
        }
        if (this.activePage !== 'overview') { notice?.remove(); return; }
        if (!notice) {
            notice = document.createElement('section'); notice.id = 'access-request-notice';
            notice.className = 'access-request-notice';
            notice.setAttribute('aria-label', '網站會員審核');
            notice.innerHTML = '<i class="ph ph-user-plus" aria-hidden="true"></i><div><strong role="status"></strong><p>請核對新同學的學號與 Google 帳號，完成開通。</p></div><button type="button" class="btn btn-primary">審核網站會員</button>';
            notice.querySelector('button').addEventListener('click', () => this.openAccessRequests());
            document.querySelector('.page-container')?.prepend(notice);
        }
        const title = `${count} 筆網站會員申請待核准`;
        if (notice.querySelector('strong').textContent !== title) notice.querySelector('strong').textContent = title;
    },
    renderAccessRequests() {
        this.renderAccessRequestNotice();
        let panel = document.getElementById('access-requests-panel');
        if (this.currentRole !== 'Admin') { panel?.remove(); return; }
        if (!panel) {
            panel = document.createElement('section'); panel.id = 'access-requests-panel';
            panel.className = 'duty-card';
            panel.tabIndex = -1;
            document.getElementById('page-members')?.prepend(panel);
        }
        const requests = (this.data.access_requests || []).filter(r => !r.return_reason);
        if (!requests.length) { panel.remove(); return; }
        panel.classList.add('access-requests-pending');
        panel.innerHTML = '<h3>網站會員申請（'+requests.length+' 筆待核准）</h3><p>核對學號和 Google 帳號後，僅開通網站會員。Windows 帳號請到「伺服器」審核。</p>';
        for (const request of requests) {
            const member = this.data.members.find(m => m.Student_ID === request.student_id);
            const row = document.createElement('div'); row.className = 'access-request-row';
            const text = document.createElement('p');
            text.textContent = `${member?.Name_Ch || '查無成員'} · ${request.student_id} · ${request.email}（Google 顯示名稱：${request.display_name || '未提供'}）`;
            const button = document.createElement('button'); button.type = 'button'; button.className = 'btn btn-primary btn-sm';
            const state = approvalState(member, request);
            button.textContent = state.label;
            button.disabled = state.blocked;
            button.addEventListener('click', async () => {
                document.getElementById('approve-access-modal')?.remove();
                const modal = document.createElement('div'); modal.id = 'approve-access-modal'; modal.className = 'modal';
                modal.innerHTML = `<div class="modal-content"><div class="modal-header"><h3>確認開通網站會員</h3></div>
                    <div class="modal-body"><p>請確認已向本人核對以下資料：</p><p><strong>${escapeHtml(member.Name_Ch)}</strong>（${escapeHtml(request.student_id)}）</p>
                    <p>${escapeHtml(request.email)}</p><p>本次會開通一般成員權限。</p>
                    ${state.reactivate ? '<p>此成員目前為已離校。恢復後會改為在學／在職，清空目前離校日期並保留原日期於歷史。</p><label><input type="checkbox" data-reactivate>我已確認要恢復這位成員的在學／在職狀態與使用權限</label>' : ''}
                    <p class="form-error" role="alert"></p></div>
                    <div class="modal-footer"><button class="btn btn-secondary" type="button" data-cancel>取消</button><button class="btn btn-primary" type="button" data-approve>已核對，開通網站會員</button></div></div>`;
                modal.querySelector('[data-cancel]').addEventListener('click', () => modal.remove());
                if (state.reactivate) {
                    modal.querySelector('[data-approve]').disabled = true;
                    modal.querySelector('[data-reactivate]').addEventListener('change', event => {
                        modal.querySelector('[data-approve]').disabled = !event.target.checked;
                    });
                }
                modal.querySelector('[data-approve]').addEventListener('click', async event => {
                    event.target.disabled = true;
                    try {
                        await approveMembershipRequest(db, { uid: request._id, studentId: request.student_id,
                            expectedEmail: request.email, actorUid: this.currentUser?.uid,
                            expectedMemberStatus: member.Status,
                            reactivateInactive: modal.querySelector('[data-reactivate]')?.checked === true });
                        modal.remove(); this.showNotification('已開通一般成員權限。', 'success');
                    } catch (error) {
                        modal.querySelector('[role="alert"]').textContent = error.message;
                        event.target.disabled = false;
                    }
                });
                document.body.append(modal);
            });
            const back = document.createElement('button');
            back.type = 'button';
            back.className = 'btn btn-secondary btn-sm';
            back.textContent = '退回更正';
            back.onclick = async () => {
                const reason = prompt('請填寫學生會看到的更正原因（限 160 字）', '請確認學號及使用的 Google 帳號。')?.trim();
                if (!reason) return;
                if (reason.length > 160) return this.showNotification('原因請控制在 160 字內。','warning');
                back.disabled = true;
                try { await reviseRequest(db, request._id, request, reason); }
                catch (e) { this.showNotification(e.message, 'error'); back.disabled = false; }
            };
            const actions = document.createElement('div'); actions.className = 'request-actions';
            actions.append(button, back);
            row.append(text, actions); panel.append(row);
        }
    }
};
