// Evaluate JavaScript in the Debug app through Metro's inspector. Usage: CDP_PORT=8091 node cdp571.js '<expression>'
const path = require('path');
const WebSocket = require(path.join(process.env.NODE_PATH || '', 'ws'));
const http = require('http');
const PORT = process.env.CDP_PORT || 8091;
const PRELUDE = `
globalThis.M = ((name) => { const mods = __r.getModules(); const each = typeof mods.forEach === 'function' ? (fn) => mods.forEach((m, id) => fn(id, m)) : (fn) => Object.keys(mods).forEach((id) => fn(id, mods[id])); let hit; each((id, m) => { if (hit === undefined && m && m.verboseName && m.verboseName.replace(/\\.(tsx?|js)$/, '').endsWith(name)) hit = id; }); return hit === undefined ? undefined : __r(Number(hit)); });
`;
const expr = PRELUDE + process.argv[2];
http.get(`http://localhost:${PORT}/json/list`, (res) => {
    let body = '';
    res.on('data', (d) => (body += d));
    res.on('end', () => {
        const pages = JSON.parse(body);
        const page = pages.find((p) => /Hermes|React Native/.test(p.title + p.description) && !/Reanimated|synthetic/i.test(p.title)) || pages[0];
        if (!page) { console.log('no page'); process.exit(1); }
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        const timer = setTimeout(() => { console.log('timeout'); process.exit(1); }, 20000);
        ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })));
        ws.on('message', (m) => {
            const msg = JSON.parse(m);
            if (msg.id !== 1) return;
            clearTimeout(timer);
            const r = msg.result || msg;
            console.log(JSON.stringify(r.exceptionDetails ? r.exceptionDetails : r.result && r.result.value !== undefined ? r.result.value : r.result));
            ws.close(); process.exit(0);
        });
        ws.on('error', (e) => { console.log('ws error', e.message); process.exit(1); });
    });
}).on('error', (e) => { console.log('http error', e.message); process.exit(1); });
