/**
 * A token of an issuer on the list of scam accounts (issue 894): the token list flags the issuer, the app gives
 * each token of that issuer the scam icon and " (SCAM)" after its name, and never sees it as a vetted token.
 */
import BackendService from '../BackendService';
import ApiService from '../ApiService';
import CurrencyRepository from '@store/repositories/currency';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@services/NetworkService', () => ({ __esModule: true, default: {
    getConnectionDetails: jest.fn(), getNetwork: jest.fn(), getNativeAsset: () => 'XRP',
} }));
jest.mock('@services/LoggerService', () => ({ __esModule: true, default: {
    createLogger: () => ({ debug: jest.fn(), warn: jest.fn(), error: jest.fn() }),
} }));
jest.mock('@store/repositories/currency', () => ({ __esModule: true, default: {
    findBy: jest.fn(), update: jest.fn(), updateCurrencyDetails: jest.fn(),
} }));

const Issuer = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const ICON = 'https://cdn.xaman.app/currencies-tokens/SCAM.png';

const stored = (currencyCode: string, more: Record<string, unknown> = {}) => ({
    id: `${Issuer}.${currencyCode}`, issuer: Issuer, currencyCode,
    name: '', avatarUrl: '', issuerAvatarUrl: '', issuerName: '', shortlist: false, xappIdentifier: '', ...more,
});

const inStore = (rows: object[]) => {
    jest.mocked(CurrencyRepository.findBy).mockReturnValue({
        isEmpty: () => rows.length === 0, [Symbol.iterator]: rows[Symbol.iterator].bind(rows),
    } as any);
};

const answer = (details: object) => jest.mocked(ApiService.fetch).mockResolvedValue({ details });

const written = () =>
    Object.fromEntries(
        jest.mocked(CurrencyRepository.updateCurrencyDetails).mock.calls.map(([details]) => [details.id, details]),
    );

// (a) a listed token of a flagged issuer
const listedFlagged = {
    Party: {
        id: 7, name: 'Party', domain: 'example.test', avatar: ICON, shortlist: 0, blacklisted: true,
        currencies: {
            USD: { issuer: Issuer, currency: 'USD', name: 'US Dollar (SCAM)', avatar: ICON, shortlist: 0,
                blacklisted: true, xapp_identifier: null },
        },
    },
};
// (b) a flagged issuer with no listed token
const unlistedFlagged = {
    [Issuer]: {
        id: 0, name: '', domain: '', avatar: ICON, shortlist: 0,
        info_source: { type: 'external', source: 'blacklist' }, blacklisted: true, currencies: {},
    },
};
// (c) a normal issuer
const normal = {
    Party: {
        id: 7, name: 'Party', domain: 'example.test', avatar: 'https://example.test/party.png', shortlist: 1,
        currencies: {
            USD: { issuer: Issuer, currency: 'USD', name: 'US Dollar', avatar: 'https://example.test/usd.png',
                shortlist: 1, xapp_identifier: 'some.xapp' },
        },
    },
};

describe('BackendService.syncTokensDetails, flagged issuer', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        inStore([stored('USD'), stored('FAK')]);
    });

    it('a listed token of a flagged issuer: scam icon, the name of the list with the suffix one time', async () => {
        answer(listedFlagged);
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.USD`]).toEqual(expect.objectContaining({
            name: 'US Dollar (SCAM)', avatarUrl: ICON, issuerAvatarUrl: ICON, shortlist: false, xappIdentifier: '',
        }));
    });

    it('each other code of that issuer in the store gets the icon and the name too', async () => {
        answer(listedFlagged);
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.FAK`]).toEqual(expect.objectContaining({
            name: 'FAK (SCAM)', avatarUrl: ICON, issuerAvatarUrl: ICON,
        }));
    });

    it('a flagged issuer with no listed token (empty currencies): each code of the store', async () => {
        answer(unlistedFlagged);
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.USD`]).toEqual(expect.objectContaining({ name: 'USD (SCAM)', avatarUrl: ICON }));
        expect(written()[`${Issuer}.FAK`]).toEqual(expect.objectContaining({ name: 'FAK (SCAM)', avatarUrl: ICON }));
    });

    it('a code with an empty name in the answer gets the code with the suffix', async () => {
        answer({ [Issuer]: { ...unlistedFlagged[Issuer], currencies: {
            FAK: { issuer: Issuer, currency: 'FAK', name: '', avatar: ICON, blacklisted: true },
        } } });
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.FAK`]).toEqual(expect.objectContaining({ name: 'FAK (SCAM)', avatarUrl: ICON }));
    });

    it('does not write again when the store has the flagged values already (no doubled suffix)', async () => {
        inStore([stored('FAK', { name: 'FAK (SCAM)', avatarUrl: ICON, issuerAvatarUrl: ICON })]);
        answer(unlistedFlagged);
        await BackendService.syncTokensDetails(Issuer);
        expect(CurrencyRepository.updateCurrencyDetails).not.toHaveBeenCalled();
        expect(CurrencyRepository.update).toHaveBeenCalledWith(expect.objectContaining({ id: `${Issuer}.FAK` }));
    });

    it('a normal issuer and an older backend (no key): the values of today', async () => {
        answer(normal);
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.USD`]).toEqual(expect.objectContaining({
            name: 'US Dollar', avatarUrl: 'https://example.test/usd.png',
            issuerAvatarUrl: 'https://example.test/party.png', shortlist: true, xappIdentifier: 'some.xapp',
        }));
        expect(written()[`${Issuer}.FAK`]).toEqual(expect.objectContaining({ name: '', avatarUrl: '' }));
    });

    it('an issuer that is no longer flagged: the stored scam name and icon go away', async () => {
        inStore([
            stored('USD', { name: 'US Dollar (SCAM)', avatarUrl: ICON, issuerAvatarUrl: ICON }),
            stored('FAK', { name: 'FAK (SCAM)', avatarUrl: ICON, issuerAvatarUrl: ICON }),
        ]);
        answer(normal);
        await BackendService.syncTokensDetails(Issuer);
        expect(written()[`${Issuer}.USD`]).toEqual(expect.objectContaining({
            name: 'US Dollar', avatarUrl: 'https://example.test/usd.png',
        }));
        expect(written()[`${Issuer}.FAK`]).toEqual(expect.objectContaining({
            name: '', avatarUrl: '', issuerAvatarUrl: 'https://example.test/party.png',
        }));
    });
});

describe('BackendService.isVettedCurrency, flagged issuer', () => {
    beforeEach(() => jest.clearAllMocks());

    it('a listed token with a name is vetted (as today)', async () => {
        answer(normal);
        await expect(BackendService.isVettedCurrency(Issuer, 'USD')).resolves.toBe(true);
        await expect(BackendService.isVettedCurrency(Issuer, 'FAK')).resolves.toBe(false);
    });

    it('a token of a flagged issuer is never vetted, also with a name in the answer', async () => {
        answer(listedFlagged);
        await expect(BackendService.isVettedCurrency(Issuer, 'USD')).resolves.toBe(false);
        answer(unlistedFlagged);
        await expect(BackendService.isVettedCurrency(Issuer, 'USD')).resolves.toBe(false);
    });
});
