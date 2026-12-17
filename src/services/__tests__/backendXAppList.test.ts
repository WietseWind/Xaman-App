/**
 * A button that opens an xApp (Buy, Teleport) shows only while that xApp is in the xApp list of the user on the
 * current network. The service keeps the identifiers of the last full list per network.
 */
import BackendService from '../BackendService';
import ApiService from '../ApiService';
import NetworkService from '../NetworkService';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getConnectionDetails: jest.fn(), getNetwork: jest.fn(),
} }));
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
    jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => jest.restoreAllMocks());

it('knows an xApp as listed only after a list of the current network has it', async () => {
    onNetwork('NET-A');
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);

    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xahau.teleport', 'xaman.swap'));
    BackendService.keepXAppListFresh();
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

it('asks again only after 5 minutes, and after a request that failed only after 30 seconds', async () => {
    onNetwork('NET-D');
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.keepXAppListFresh();
    BackendService.keepXAppListFresh();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(false);

    now += 29_000;
    BackendService.keepXAppListFresh();
    expect(ApiService.fetch).toHaveBeenCalledTimes(1);
    now += 2_000;
    jest.mocked(ApiService.fetch).mockResolvedValue(apps('xahau.teleport'));
    BackendService.keepXAppListFresh();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);

    now += 4 * 60 * 1000;
    BackendService.keepXAppListFresh();
    expect(ApiService.fetch).toHaveBeenCalledTimes(2);
    now += 61 * 1000;
    // the request fails: the last known list stays in use
    jest.mocked(ApiService.fetch).mockRejectedValue(new Error('no connection'));
    BackendService.keepXAppListFresh();
    await settle();
    expect(ApiService.fetch).toHaveBeenCalledTimes(3);
    expect(BackendService.isXAppListed('xahau.teleport')).toBe(true);
});

it('does not keep a list that arrives after a network change, or an answer without the full list', async () => {
    onNetwork('NET-E');
    let answer: (value: unknown) => void = () => {};
    jest.mocked(ApiService.fetch).mockReturnValue(new Promise((resolve) => { answer = resolve; }) as any);
    BackendService.keepXAppListFresh();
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
