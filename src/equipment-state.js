export const useLabels = { available:'可使用', limited:'限制使用', stopped:'暫停使用', unknown:'待確認' };
export function equipmentState(instrument, logs, loaded = true) {
    if (!instrument.Is_Active) return '報廢停用';
    if (!loaded) return '狀態待確認';
    const open = logs.filter(l => l.Instrument_ID === instrument.Instrument_ID && l.Status !== 'Closed');
    if (open.some(l => l.Use_State === 'stopped')) return useLabels.stopped;
    if (open.some(l => !['available','limited'].includes(l.Use_State))) return '維修中，請先確認';
    if (open.some(l => l.Use_State === 'limited')) return useLabels.limited;
    return open.length ? '可使用（追蹤中）' : '正常運作';
}
