/**
 * Which screen the "Add a token" button of Home opens (issues 831 and 832).
 *
 * There are two: the tokens xApp and the "Add a token" panel of the app. The xApp opens only on a network that
 * the backend lists for it: on each other network the xApp screen stops with "This xApp is not available on the
 * network you are connected with", and the user can not add a token there.
 *
 * Before, the button followed the swap switch of the network alone. On a network with that switch on and without
 * the xApp (XRPL Testnet, XRPL Devnet) the button ended on that stop. The same would come on each network that
 * gets the swap switch later.
 *
 * Now the xApp opens when both are true for the connected network: the backend has the swap switch on, and the
 * backend lists the network for the tokens xApp. Each other case opens the panel of the app: no switch, a
 * network that is not in the list, no answer, or an answer that comes too late.
 */
import { AppConfig } from '@common/constants';

import BackendService from '@services/BackendService';
import NetworkService from '@services/NetworkService';

/* Constants ==================================================================== */
// how long one answer of the backend counts
const NETWORKS_VALID_MS = 5 * 60 * 1000;
// the button does not wait longer than this for the answer
const ANSWER_LIMIT_MS = 3000;

/* State ==================================================================== */
let known: { networks: string[]; at: number } | undefined;
let pending: Promise<string[]> | undefined;

/* Functions ==================================================================== */
// one request at a time; only a list of network keys is kept
const askNetworks = (): Promise<string[]> => {
    if (!pending) {
        pending = BackendService.getXAppInfo(AppConfig.xappIdentifiers.tokens)
            .then((info) => {
                if (!Array.isArray(info?.networks)) {
                    return [];
                }
                const networks = info.networks.filter((key) => typeof key === 'string');
                known = { networks, at: Date.now() };
                return networks;
            })
            .finally(() => {
                pending = undefined;
            });
    }
    return pending;
};

/**
 * The network keys on which the tokens xApp can open. An empty list when the backend gives no answer in time.
 */
const tokensXAppNetworks = async (): Promise<string[]> => {
    if (known && Date.now() - known.at < NETWORKS_VALID_MS) {
        return known.networks;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            askNetworks(),
            new Promise<string[]>((resolve) => {
                timer = setTimeout(() => resolve([]), ANSWER_LIMIT_MS);
            }),
        ]);
    } catch {
        return [];
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }
};

/**
 * Does the "Add a token" button open the tokens xApp on the connected network? If not: the panel of the app.
 */
const opensTokensXApp = async (): Promise<boolean> => {
    const key = NetworkService.getNetwork()?.key;

    // no request for a network without the swap switch
    if (!key || !NetworkService.hasSwap()) {
        return false;
    }

    return (await tokensXAppNetworks()).includes(key);
};

// for tests: forget the answer of the backend
const forgetTokensXAppNetworks = () => {
    known = undefined;
    pending = undefined;
};

/* Export ==================================================================== */
export { opensTokensXApp, tokensXAppNetworks, forgetTokensXAppNetworks, NETWORKS_VALID_MS, ANSWER_LIMIT_MS };
