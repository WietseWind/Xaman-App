/**
 * A button that opens an xApp (Buy, Teleport) shows only while that xApp is in the xApp list of the user on the
 * current network. The service keeps the identifiers of the last full list per network.
 */
import BackendService from '../BackendService';
import ApiService from '../ApiService';
import NetworkService from '../NetworkService';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getConnectionDetails: jest.fn(), getNetwork: jest.fn(), on: jest.fn(), off: jest.fn(),
} }));
jest.mock('@services/LedgerService', () => ({ __esModule: true, default: { on: jest.fn(), off: jest.fn() } }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));

const apps = (...identifiers: string[]) => ({ categories: { all: identifiers.map((identifier) => ({ identifier })) } });
const onNetwork = (key: string) => jest.mocked(NetworkService.getNetwork).mockReturnValue({ key } as any);
const settle = () => new Promise((resolve) => { setImmediate(resolve); });
let now = 1_000_000;

beforeEach(() => {
    jest.clearAllMocks();
    now += 24 * 60 * 60 * 1000;
    // the timer of a retry runs only when a test moves the time
    jest.useFakeTimers({ doNotFake: ['Date', 'setImmediate'] });
    jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
});
const pass = (ms: number) => {
    now += ms;
    jest.advanceTimersByTime(ms);
    return settle();
};

it('knows an xApp as listed only after a list of the current network has it', async () => {
    onNetwork('NET-A');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);

    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xahau.teleport', 'xaman.swap'));
    BackendService.needXAppList();
    expect(ApiService.fetch).toHaveBeenCalledWith(expect.anything(), 'GET', { category: 'all' });
    await settle();
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);
    expect(BackendService.isXAppListed('xumm.buysellxrp')).toBe(false);

    // another network has its own list
    onNetwork('NET-B');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);
    onNetwork('NET-A');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);
});

it('takes the xApp away when a later list does not have it, and tells the listeners only about a change', async () => {
    onNetwork('NET-C');
    const listener = jest.fn();
    const stop = BackendService.onXAppList(listener);
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xumm.buysellxrp'));
    await BackendService.getXAppStoreListings('message,featured,popular,recent,all');
    expect(BackendService.isXAppListed('xumm.buysellxrp')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // the same list again: nothing to tell
    await BackendService.getXAppStoreListings('all');
    expect(listener).toHaveBeenCalledTimes(1);

    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xaman.swap'));
    await BackendService.getXAppStoreListings('all');
    expect(BackendService.isXAppListed('xumm.buysellxrp')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xumm.buysellxrp'));
    await BackendService.getXAppStoreListings('all');
    expect(listener).toHaveBeenCalledTimes(2);
});

it('keeps a list for the session, and asks again after a request that failed only after 30 seconds', async () => {
    onNetwork('NET-D');
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.needXAppList();
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);

    now += 29_000;
    BackendService.needXAppList();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    now += 2_000;
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xahau.teleport'));
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);

    // the list is known: no new request in this session, also hours later
    now += 6 * 60 * 60 * 1000;
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);
});

it.each([
    ['MAINNET', true, 1],
    ['XAHAU', true, 1],
    // no button to an xApp on these networks, or the app is not set up yet: no request at the start
    ['TESTNET', true, 0],
    ['XAHAUTESTNET', true, 0],
    ['MAINNET', false, 0],
])('asks for the list at the app start on %s (app set up: %s): %i request', async (key, initialized, requests) => {
    onNetwork(key);
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xumm.buysellxrp', 'xahau.teleport'));
    await BackendService.initialize({ initialized } as any);
    expect(ApiService.fetch).toHaveBeenCalledTimes(requests);
    if (requests) expect(ApiService.fetch).toHaveBeenCalledWith(expect.anything(), 'GET', { category: 'all' });
    await settle();
    if (requests) expect(BackendService.isXAppListed('xumm.buysellxrp')).toBe(true);
});

it('starts the app also when the list at the start gives a fault', async () => {
    jest.mocked(NetworkService.getNetwork).mockImplementation(() => { throw new Error('no network yet'); });
    await expect(BackendService.initialize({ initialized: true } as any)).resolves.toBeUndefined();
    onNetwork('NET-J');
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    await expect(BackendService.initialize({ initialized: true } as any)).resolves.toBeUndefined();
});

it('does not keep a list that arrives after a network change, or an answer without the full list', async () => {
    onNetwork('NET-E');
    let answer: (value: unknown) => void = () => {};
    jest.mocked(ApiService.fetch).mockReturnValue(new Promise((resolve) => { answer = resolve; }) as any);
    BackendService.needXAppList();
    onNetwork('NET-F');
    answer(apps('xahau.teleport'));
    await settle();
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);
    onNetwork('NET-E');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);

    jest.mocked(ApiService.fetch).mockResolvedValue({ categories: { featured: [{ identifier: 'xahau.teleport' }] } });
    await BackendService.getXAppStoreListings('featured');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);
});

it('asks again by itself after a request that failed, while a button waits for the list', async () => {
    // a good answer first: the time to the first retry is 30 seconds again
    onNetwork('NET-G0');
    jest.mocked(ApiService.fetch).mockResolvedValue(apps());
    BackendService.needXAppList();
    await settle();
    jest.mocked(ApiService.fetch).mockClear();

    onNetwork('NET-G');
    const stop = BackendService.onXAppList(jest.fn());
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);

    // 31 seconds later, with no update of the screen: the second request. It fails too: the next one is later.
    await pass(31_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    await pass(31_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xahau.teleport'));
    await pass(30_000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(3);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);

    // with a list there is no request without a reason
    await pass(20 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(3);

    // nothing waits for the list, or the network changed: no request by itself
    stop();
    onNetwork('NET-H');
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(4);
    await pass(20 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(4);

    const stopOther = BackendService.onXAppList(jest.fn());
    now += 60_000;
    BackendService.needXAppList();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(5);
    onNetwork('NET-I');
    await pass(20 * 60 * 1000);
    expect(ApiService.fetch).toHaveBeenCalledTimes(5);
    stopOther();
});
