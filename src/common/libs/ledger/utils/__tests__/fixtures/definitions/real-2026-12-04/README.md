Real `server_definitions` answers of public nodes, read on 4 December 2026 (UTC). Each file holds the answer in `result` and, in `meta`, the node, the time, the server version and the validated ledger (sequence and hash) at that time.

| Fixture | Node | Server version | Validated ledger | Definitions hash |
|---|---|---|---|---|
| xrpl-mainnet.json | wss://xrplcluster.com | 3.4.1 | 108768842 | 1EA05B0FC11101F7C500BD0DAC794A8BC746A7FBA6250B75489603EB820E0FF5 |
| xrpl-testnet.json | wss://s.altnet.rippletest.net:51233 | 3.5.0-rc6 | 230488 | E4538EC5BCAC8A5811C7DB7311A426E108C6545E7481652DE8F2A8FDC7425191 |
| xrpl-devnet.json | wss://s.devnet.rippletest.net:51233 | 3.5.0-rc6 | 249694 | E4538EC5BCAC8A5811C7DB7311A426E108C6545E7481652DE8F2A8FDC7425191 |
| xahau-mainnet.json | wss://xahau.network | 2026.10.13-release+4119 | 27654953 | 518A09022535E0CB7018C4E1900B10F381FECF9DBFF097ED1B05E29BB0ED8F96 |
| xahau-testnet.json | wss://xahau-test.net | 2026.10.16-tmp-dev | 14639684 | B4ECDF4E5C79CD627E79715520AC91F923ECDB3EBABAEE39F24C052CAC96C2F4 |

Other nodes at the same time gave a table with the same hash as one of the files: wss://xrpl.link (XRPL Mainnet, 1EA05B0F…), wss://s2.ripple.com (XRPL Mainnet, E4538EC5…), wss://testnet.xrpl-labs.com (XRPL Testnet, E4538EC5…). So XRPL Mainnet is covered with both tables.

`checkDefinitions.test.ts` holds every file against the built-in table of its network family.
