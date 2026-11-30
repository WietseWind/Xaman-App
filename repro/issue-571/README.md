# Issue 571: signing with old ledger data

Evidence and tools for https://github.com/WietseWind/Xaman-App/issues/571. Not part of the app; this branch is not
meant to be merged.

| File | What |
|---|---|
| `stale-node-proxy.js` | A test node: a proxy in front of a real node that can keep answering with a validated ledger that does not move (`stale`), keep the socket open and say nothing (`silent`), or be slow (`slow`) |
| `emulate.js` | The app's libraries (xrpl-client, xrpl-accountlib) and the app's way to fill in Sequence and LastLedgerSequence, against the test node on XRPL Testnet |
| `emulate-past-seq.log`, `emulate-max-ledger.log` | The two results: the same bytes again and again, `tefPAST_SEQ` and `tefMAX_LEDGER` |
| `margins.js`, `margins.log` | How far apart validated ledgers arrive: healthy, slow connection, short drops |
| `issue571.feature`, `issue571-steps.js`, `cdp571.js` | The same fault in the real app (Debug build, iOS simulator, Xahau Testnet) |
| `app-run.log` | What the app knew about its node, and what the node answered to the submit |
| `issue571-fixed.feature`, `app-run-fixed.log`, `fixed-*.png` | The same run with the fix: two nodes (the app goes to the next node), one node (not "Connected", a signature waits and is refused, then goes on when the node is healthy again) |
| the other `*.png` | The app during the run without the fix |
