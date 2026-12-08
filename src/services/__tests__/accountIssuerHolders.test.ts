/**
 * The holder index of the selected account (issue 726): AccountService counts the lines of the holders of each
 * token that the account issues from the same ledger pages as the stored lines (no extra request), and publishes
 * the index only when every page came in. The stored lines stay as they were.
 */
import AccountService from '../AccountService';
import LedgerService from '../LedgerService';
import BackendService from '../BackendService';
import NetworkService from '../NetworkService';
import { AccountRepository, CurrencyRepository } from '@store/repositories';

jest.mock('@services/LedgerService', () => ({ __esModule: true, default: {
    getAccountInfo: jest.fn(), getFilteredAccountLines: jest.fn(),
    getAccountObligations: jest.fn(), getAccountMPTFullDetails: jest.fn(),
} }));
jest.mock('@services/BackendService', () => ({ __esModule: true, default: {
    getAccountExtAssets: jest.fn(),
} }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getNetwork: jest.fn(), getNetworkId: jest.fn(),
} }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));
jest.mock('@store/repositories', () => ({
    AccountRepository: { updateDetails: jest.fn(), findOne: jest.fn() },
    CoreRepository: { getDefaultAccount: () => ({ address: 'rTheIssuingAccount' }) },
    CurrencyRepository: { upsert: jest.fn() },
}));

const ISSUER = 'rTheIssuingAccount';
const mainnet = { id: 'mainnet', key: 'MAINNET', networkId: 0, name: 'XRP Ledger' };
const testnet = { id: 'testnet', key: 'TESTNET', networkId: 1, name: 'XRPL Testnet' };

// the lines of the ledger pages: two holders of USD (one stored: the account froze it), one token it holds
const frozenHolder = { account: 'rH1', currency: 'USD', balance: '-7', limit: '0', limit_peer: '100', freeze: true };
const plainHolder = { account: 'rH2', currency: 'USD', balance: '-1', limit: '0', limit_peer: '100' };
const ownToken = { account: 'rGate', currency: 'EUR', balance: '5', limit: '100', limit_peer: '0' };
const stored = [frozenHolder, ownToken];

const pages = (complete: boolean) => async (
    _account: string, visit?: (line: any) => void, onComplete?: () => void,
) => {
    [frozenHolder, plainHolder, ownToken].forEach((line) => visit?.(line));
    if (complete) onComplete?.();
    return stored as any;
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(NetworkService.getNetwork).mockReturnValue(mainnet as any);
    jest.mocked(LedgerService.getAccountInfo).mockResolvedValue({
        account_data: { Balance: '1000000', Sequence: 1 }, account_flags: { defaultRipple: true },
    } as any);
    jest.mocked(LedgerService.getAccountObligations).mockResolvedValue([]);
    jest.mocked(LedgerService.getAccountMPTFullDetails).mockResolvedValue([]);
    jest.mocked(BackendService.getAccountExtAssets).mockResolvedValue([]);
    jest.mocked(AccountRepository.updateDetails).mockResolvedValue({} as any);
    jest.mocked(CurrencyRepository.upsert).mockImplementation(async (currency) => currency as any);
});

it('counts the holders per token from the same pages, keeps the stored lines, and tells the list', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(true));
    const updated = jest.fn();
    AccountService.on('issuerHoldersUpdated', updated);
    await AccountService.updateAccountInfo(ISSUER);
    AccountService.off('issuerHoldersUpdated', updated);

    const groups = AccountService.getIssuerHolders(ISSUER, mainnet as any);
    expect([...groups!.keys()]).toEqual(['USD']);
    expect(groups!.get('USD')!.count).toBe(2);
    expect(groups!.get('USD')!.lines.map((line) => line.account)).toEqual(['rH1', 'rH2']);
    expect(updated).toHaveBeenCalledWith(ISSUER);
    // one request for the lines, as before; the stored lines are the ones with the own reserve
    expect(LedgerService.getFilteredAccountLines).toHaveBeenCalledTimes(1);
    const { lines } = jest.mocked(AccountRepository.updateDetails).mock.calls[0][1] as any;
    expect(lines.map((line: any) => line.currency.id)).toEqual(['rH1.USD', 'rGate.EUR']);
    // the index is for this account on this network only
    expect(AccountService.getIssuerHolders(ISSUER, testnet as any)).toBeUndefined();
    expect(AccountService.getIssuerHolders('rSomeoneElse', mainnet as any)).toBeUndefined();
});

it('a page that did not come in: no index (the list shows every stored row, as before)', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(true));
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)).toBeDefined();

    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(pages(false));
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)).toBeUndefined();
});

it('an account that issues nothing: an empty index', async () => {
    jest.mocked(LedgerService.getFilteredAccountLines).mockImplementation(async (_account, visit, onComplete) => {
        visit?.(ownToken as any);
        onComplete?.();
        return [ownToken] as any;
    });
    await AccountService.updateAccountInfo(ISSUER);
    expect(AccountService.getIssuerHolders(ISSUER, mainnet as any)?.size).toBe(0);
});
