// Only the approved member site uses this plan. Auth and host reports have separate lifetimes.
export function readPlan(role, page, options = {}) {
    const admin = role === 'Admin';
    if (!admin && role !== 'User') return new Set();
    const member = admin ? 'members' : 'member_directory';
    const duty = [member, 'duty_records', 'duty_assignments', 'duty_rotation'];
    const pages = {
        overview: [...duty, ...(admin ? ['bulletins','routines'] : ['public_bulletins','public_routines','inventory_status'])],
        duty, 'duty-history': duty,
        members: [member],
        inventory: [member,'inventory','instruments'],
        instruments: [member,'inventory','instruments','logs'],
        logs: [member,'instruments','logs'],
        servers: []
    };
    const names = new Set(Object.hasOwn(pages,page) ? pages[page] : []);
    if (options.invited) names.add('duty_records').add(admin ? 'duty_directory' : member);
    if (admin) {
        names.add('access_requests'); // sidebar badge
        if (page === 'overview') names.add('logs').add('instruments').add('accounting');
        if (page === 'duty' || page === 'duty-history') names.add('duty_directory').add('duty_events');
        if (page === 'accounting') names.add(member).add('accounting');
        if (options.invoiceLookup && ['overview', 'accounting'].includes(page)) {
            names.add('instruments').add('inventory');
        }
        if (page === 'routine') names.add('routines').add('bulletins');
        if (page === 'employment') names.add(member).add('projects').add('employments');
        if (page === 'members' && options.migration) {
            for (const key of [...duty,'instruments','logs','accounting','employments','bulletins']) names.add(key);
        }
    }
    return names;
}

export function logScope(page, filter) {
    return page === 'logs' && ['Open','Closed'].includes(filter) ? filter : 'All';
}

// Avoid a second full query when briefly switching between tabs. Never hold across auth changes.
export function keepUntil(name, roleChanged, now, priorDeadline) {
    if (roleChanged || ['inventory_status','access_requests'].includes(name)) return 0;
    return priorDeadline ?? now + 90000;
}
