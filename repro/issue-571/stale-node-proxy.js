/*
 * A node that misbehaves, for tests (issue 571). It stands between a client and a real node, and can
 *   live    pass everything on;
 *   stale   keep answering, but with a validated ledger that does not move any more: no ledgerClosed
 *           messages, `validated` means the frozen ledger, server_info says the frozen ledger. A submit still
 *           goes to the real node (as on a cluster where another node handles the submit);
 *   silent  keep the socket open and say nothing (a stalling websocket);
 *   slow    pass everything on with a delay (a bad connection), SLOW_MS each way.
 * Control: GET http://127.0.0.1:<CONTROL_PORT>/mode/<mode>, /state
 * Use: UPSTREAM=wss://s.altnet.rippletest.net:51233 WS_PORT=6006 CONTROL_PORT=6007 node stale-node-proxy.js
 */
const http = require('http');
const WebSocket = require('ws');

const UPSTREAM = process.env.UPSTREAM || 'wss://s.altnet.rippletest.net:51233';
const WS_PORT = Number(process.env.WS_PORT || 6006);
const CONTROL_PORT = Number(process.env.CONTROL_PORT || 6007);
const SLOW_MS = Number(process.env.SLOW_MS || 1500);

let mode = 'live';
let lastClosed = 0; // the last validated ledger the real node told about
let frozen = 0; // the validated ledger of the stale node
let frozenAt = 0;
let connections = 0;
const counts = {};

const stamp = () => new Date().toISOString().slice(11, 23);
const log = (...args) => console.log(stamp(), ...args);
const count = (key) => { counts[key] = (counts[key] || 0) + 1; };

const later = (fn) => (mode === 'slow' ? setTimeout(fn, SLOW_MS) : fn());

const staleServerInfo = (info) => {
    if (typeof info.complete_ledgers === 'string' && info.complete_ledgers.length > 0) {
        info.complete_ledgers = info.complete_ledgers.replace(/(\d+)$/, String(frozen));
    }
    if (info.validated_ledger) {
        info.validated_ledger.seq = frozen;
        info.validated_ledger.age = Number(info.validated_ledger.age || 0) + Math.round((Date.now() - frozenAt) / 1000);
    }
};

const server = new WebSocket.Server({ port: WS_PORT, host: '0.0.0.0' });
server.on('connection', (client) => {
    connections += 1;
    const id = connections;
    log(`client ${id} connected (mode ${mode})`);
    const upstream = new WebSocket(UPSTREAM);
    const waiting = [];
    upstream.on('open', () => waiting.splice(0).forEach((text) => upstream.send(text)));
    upstream.on('error', (error) => log(`client ${id}: upstream error ${error.message}`));

    client.on('message', (data) => {
        if (mode === 'silent') { count('dropped-request'); return; }
        let text = data.toString();
        try {
            const json = JSON.parse(text);
            count(`request:${json.command}`);
            if (mode === 'stale' && json.ledger_index === 'validated') {
                json.ledger_index = frozen;
                text = JSON.stringify(json);
            }
            if (json.command === 'submit') log(`client ${id}: submit goes to the real node`);
        } catch (e) { /* pass on as it is */ }
        later(() => (upstream.readyState === WebSocket.OPEN ? upstream.send(text) : waiting.push(text)));
    });

    upstream.on('message', (data) => {
        if (mode === 'silent') { count('dropped-message'); return; }
        let text = data.toString();
        try {
            const json = JSON.parse(text);
            if (json.result && json.result.engine_result) {
                const tx = json.result.tx_json || {};
                log(`client ${id}: submit result ${json.result.engine_result} (${tx.TransactionType}, Sequence ${tx.Sequence},`
                    + ` LastLedgerSequence ${tx.LastLedgerSequence}, real validated ledger ${lastClosed}, hash ${String(tx.hash).slice(0, 16)})`);
            }
            if (json.type === 'ledgerClosed') {
                lastClosed = json.ledger_index;
                if (mode === 'stale') { count('dropped-ledgerClosed'); return; }
            }
            if (mode === 'stale') {
                if (json.result && json.result.info) staleServerInfo(json.result.info);
                if (json.result && typeof json.result.validated_ledgers === 'string') {
                    json.result.validated_ledgers = json.result.validated_ledgers.replace(/(\d+)$/, String(frozen));
                    if (json.result.ledger_index) json.result.ledger_index = frozen;
                }
                text = JSON.stringify(json);
            }
        } catch (e) { /* pass on as it is */ }
        later(() => client.readyState === WebSocket.OPEN && client.send(text));
    });

    client.on('close', () => { log(`client ${id} closed`); try { upstream.close(); } catch (e) { /* gone */ } });
    upstream.on('close', () => { try { client.close(); } catch (e) { /* gone */ } });
    client.on('error', () => undefined);
});

http.createServer((request, response) => {
    const match = /^\/mode\/(live|stale|silent|slow)$/.exec(request.url || '');
    if (match) {
        const next = match[1];
        if (next === 'stale') {
            if (!lastClosed) { response.writeHead(409); response.end('no ledger seen yet\n'); return; }
            frozen = lastClosed;
            frozenAt = Date.now();
        }
        mode = next;
        log(`MODE ${mode}${mode === 'stale' ? ` (validated ledger stays ${frozen})` : ''}`);
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(`${JSON.stringify({ mode, lastClosed, frozen, connections, counts })}\n`);
}).listen(CONTROL_PORT, '127.0.0.1');

log(`stale node proxy: ws://0.0.0.0:${WS_PORT} -> ${UPSTREAM}, control http://127.0.0.1:${CONTROL_PORT}`);
