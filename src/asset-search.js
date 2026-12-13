export function assetIndex(inventory, instruments) {
    const properties = new Map();
    const owners = new Map();
    for (const item of inventory) {
        if (item.Property_ID && item.Property_ID !== '_SETTINGS_') properties.set(item.Property_ID, item);
    }
    for (const instrument of instruments) {
        for (const id of instrument.Linked_Property_IDs || []) {
            if (!owners.has(id)) owners.set(id, []);
            owners.get(id).push(instrument);
        }
    }
    return { properties, owners };
}

export function matchesAsset(item, instruments, query) {
    const text = [item?.Property_ID, item?.Name, item?.Brand, item?.Model, item?.Location, item?.Personal_Remark,
        ...instruments.flatMap(i => [i.Name, i.Instrument_ID, i.Location])].join(' ').toLowerCase();
    return query.trim().toLowerCase().split(/\s+/).every(word => text.includes(word));
}
