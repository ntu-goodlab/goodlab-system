export function sameStudent(member,original) {
    return typeof original==='string' && !!original && (member?.Student_ID===original ||
        (Array.isArray(member?.Previous_Student_IDs) && member.Previous_Student_IDs.includes(original.toLowerCase())));
}
export function validAccount(value) {
    return typeof value==='string' && /^[a-z0-9_][a-z0-9_.-]{0,19}$/.test(value) &&
        !/(?:\.$|^(?:auo[0-9]*|administrator|guest|defaultaccount|system|wdagutilityaccount)$)/.test(value);
}
