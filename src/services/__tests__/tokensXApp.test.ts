/**
 * Issues 831 and 832: which screen the "Add a token" button opens. The tokens xApp only when the backend has the
 * swap switch on for the connected network AND lists that network for the tokens xApp; else the panel of the app.
 */
import BackendService from '../BackendService';
import NetworkService from '../NetworkService';
import {
    opensTokensXApp,
    tokensXAppNetworks,
    forgetTokensXAppNetworks,
    NETWORKS_VALID_MS,
    ANSWER_LIMIT_MS,
} from '../tokensXApp';

jest.mock('@services/BackendService', () => ({ __esModule: true, default: { getXAppInfo: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({
    __esModule: true,
    default: { getNetwork: jest.fn(), hasSwap: jest.fn() },
}));

/* Helpers ==================================================================== */
const ALL_KEYS = ['MAINNET', 'TESTNET', 'DEVNET', 'XAHAU', 'XAHAUTESTNET', 'CUSTOM-1'];
// what the backend gives today: the tokens xApp is for the XRP Ledger only
const TODAY = ['MAINNET'];

let key: string | undefined;
let swapKeys: string[];

const connect = (network: string | undefined, swap: string[]) => {
    key = network;
    swapKeys = swap;
};
const backendLists = (networks: unknown) => {
    jest.mocked(BackendService.getXAppInfo).mockResolvedValue({ networks } as any);
};

beforeEach(() => {
    jest.clearAllMocks();
    forgetTokensXAppNetworks();
    connect('MAINNET', []);
    jest.mocked(NetworkService.getNetwork).mockImplementation(() => (key ? ({ key } as any) : undefined));
    jest.mocked(NetworkService.hasSwap).mockImplementation(() => !!key && swapKeys.includes(key));
    backendLists(TODAY);
});
afterEach(() => {
    jest.useRealTimers();
});

/* Tests ==================================================================== */
describe('the route of "Add a token" per network', () => {
    it.each(ALL_KEYS)('the swap switch is off on %s: the panel of the app, no backend request', async (network) => {
        connect(network, []);
        // also when the xApp could open there
        backendLists(ALL_KEYS);
        expect(await opensTokensXApp()).toBe(false);
        expect(BackendService.getXAppInfo).not.toHaveBeenCalled();
    });

    it.each(ALL_KEYS)('the swap switch is on on %s, the xApp is for the XRP Ledger only', async (network) => {
        connect(network, ALL_KEYS);
        expect(await opensTokensXApp()).toBe(network === 'MAINNET');
        expect(BackendService.getXAppInfo).toHaveBeenCalledWith('xaman.tokens');
    });

    it('XRPL Testnet and Devnet with the swap switch: the panel of the app, not the xApp stop screen', async () => {
        // the switch as the backend gives it today
        for (const network of ['TESTNET', 'DEVNET']) {
            connect(network, ['MAINNET', 'DEVNET', 'TESTNET']);
            expect(await opensTokensXApp()).toBe(false);
        }
    });

    it('Xahau with the swap switch: the panel of the app while the xApp is not for Xahau', async () => {
        for (const network of ['XAHAU', 'XAHAUTESTNET']) {
            connect(network, ['MAINNET', 'DEVNET', 'TESTNET', 'XAHAU', 'XAHAUTESTNET']);
            expect(await opensTokensXApp()).toBe(false);
        }
    });

    it.each(ALL_KEYS)('the xApp opens on %s when the backend lists it and has the swap switch on', async (network) => {
        connect(network, ALL_KEYS);
        backendLists(ALL_KEYS);
        expect(await opensTokensXApp()).toBe(true);
    });

    it('no connected network: the panel of the app', async () => {
        connect(undefined, ALL_KEYS);
        expect(await opensTokensXApp()).toBe(false);
        expect(BackendService.getXAppInfo).not.toHaveBeenCalled();
    });
});

describe('the answer of the backend', () => {
    beforeEach(() => connect('MAINNET', ['MAINNET']));

    it('no answer (an error): the panel of the app, and the next tap asks again', async () => {
        jest.mocked(BackendService.getXAppInfo).mockRejectedValueOnce(new Error('offline'));
        expect(await opensTokensXApp()).toBe(false);
        expect(await opensTokensXApp()).toBe(true);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['no list', undefined],
        ['a text', 'MAINNET'],
        ['an object', { MAINNET: true }],
        ['null', null],
    ])('an answer with %s for the networks: the panel of the app, not kept', async (_name, networks) => {
        backendLists(networks);
        expect(await opensTokensXApp()).toBe(false);
        backendLists(TODAY);
        expect(await opensTokensXApp()).toBe(true);
    });

    it('an answer without a body: the panel of the app', async () => {
        jest.mocked(BackendService.getXAppInfo).mockResolvedValueOnce(undefined as any);
        expect(await opensTokensXApp()).toBe(false);
    });

    it('values in the list that are not a text do not count', async () => {
        backendLists([null, 7, 'MAINNET', { key: 'XAHAU' }]);
        expect(await tokensXAppNetworks()).toEqual(['MAINNET']);
    });

    it('an answer that comes too late: the panel of the app for this tap; the answer counts for the next', async () => {
        jest.useFakeTimers();
        let answer!: (value: unknown) => void;
        jest.mocked(BackendService.getXAppInfo).mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }) as any,
        );

        const first = opensTokensXApp();
        await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
        let done = false;
        first.then(() => {
            done = true;
        });
        await Promise.resolve();
        expect(done).toBe(false);

        await jest.advanceTimersByTimeAsync(1);
        expect(await first).toBe(false);

        answer({ networks: TODAY });
        await jest.advanceTimersByTimeAsync(0);
        expect(await opensTokensXApp()).toBe(true);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(1);
    });

    it('a late error after the time limit is not an unhandled rejection', async () => {
        jest.useFakeTimers();
        let fail!: (error: Error) => void;
        jest.mocked(BackendService.getXAppInfo).mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                fail = reject;
            }) as any,
        );
        const first = opensTokensXApp();
        await jest.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
        expect(await first).toBe(false);
        fail(new Error('late'));
        await jest.advanceTimersByTimeAsync(0);
        expect(await opensTokensXApp()).toBe(true);
    });

    it('one request for taps at the same time, and none while the answer is still valid', async () => {
        const answers = await Promise.all([opensTokensXApp(), opensTokensXApp(), opensTokensXApp()]);
        expect(answers).toEqual([true, true, true]);
        expect(await opensTokensXApp()).toBe(true);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(1);
    });

    it('asks again when the answer is older than its time', async () => {
        const now = jest.spyOn(Date, 'now');
        now.mockReturnValue(1_000_000);
        expect(await opensTokensXApp()).toBe(true);

        now.mockReturnValue(1_000_000 + NETWORKS_VALID_MS - 1);
        expect(await opensTokensXApp()).toBe(true);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(1);

        // the backend took the network off the list of the xApp
        backendLists(['XAHAU']);
        now.mockReturnValue(1_000_000 + NETWORKS_VALID_MS);
        expect(await opensTokensXApp()).toBe(false);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(2);
        now.mockRestore();
    });

    it('the kept answer is for all networks: a network change needs no new request', async () => {
        backendLists(['MAINNET', 'XAHAU']);
        connect('MAINNET', ALL_KEYS);
        expect(await opensTokensXApp()).toBe(true);
        connect('XAHAU', ALL_KEYS);
        expect(await opensTokensXApp()).toBe(true);
        connect('XAHAUTESTNET', ALL_KEYS);
        expect(await opensTokensXApp()).toBe(false);
        expect(BackendService.getXAppInfo).toHaveBeenCalledTimes(1);
    });
});
