import { defineConfig } from 'vite';
import legacy from './preview.config.mjs';
export default defineConfig({ ...legacy,
    define: { 'import.meta.env.VITE_ACCESS_MODEL': JSON.stringify('approved'),
        'import.meta.env.VITE_LOCAL_SERVER_FIXTURES': 'true' },
    server: { ...legacy.server, port: 8092 },
    plugins: [...legacy.plugins, { name: 'approved-preview-label',
        configureServer(server) {
            server.middlewares.use('/student-demo.json', async (_req,res)=>{
                const {readFile} = await import('node:fs/promises');
                try {
                    const demo = await readFile('dist/student-demo.json');
                    res.setHeader('Content-Type','application/json');
                    res.end(demo);
                } catch { res.statusCode=404; res.end('Run npm run build first'); }
            });
        },
        transformIndexHtml(html) {
        return html.replace('本地假資料預覽 · 儲存功能停用', '新版授權整合預覽 · 僅操作本機假資料')
            .replace(/<script src="https:\/\/unpkg.com\/[^"]+"><\/script>/g, '<link rel="stylesheet" href="/node_modules/@phosphor-icons/web/src/regular/style.css">')
            .replace('一般成員</a>', '一般成員</a>　<a href="/?role=guest">未開通帳號</a>　<a href="/?role=server-test#/servers">伺服器測試同學</a>');
    } }]
});
