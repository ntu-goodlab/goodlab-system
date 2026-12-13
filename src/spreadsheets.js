const sources = {
    XLSX: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    ExcelJS: 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js'
};
const pending = new Map();

export function loadSpreadsheet(name) {
    if (window[name]) return Promise.resolve(window[name]);
    if (!pending.has(name)) {
        pending.set(name, new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = sources[name];
            script.onerror = () => {
                pending.delete(name);
                script.remove();
                reject(Error('無法載入 Excel 元件，請確認網路連線後重試。'));
            };
            script.onload = () => window[name] ? resolve(window[name]) : script.onerror();
            document.head.append(script);
        }));
    }
    return pending.get(name);
}
