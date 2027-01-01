/**
 * A token of an issuer on the list of scam accounts: what the answer of the token list says, and the shown
 * name (issue 894).
 */
import {
    isBlacklistedIssuerAnswer, SCAM_ICON_URL, SCAM_SUFFIX, scamIconOf, scamTokenName, withoutScamSuffix,
    withScamSuffix,
} from '../scamToken';

jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { getNativeAsset: () => 'XRP' } }));

const ICON = 'https://cdn.xaman.app/currencies-tokens/SCAM.png';

describe('isBlacklistedIssuerAnswer', () => {
    it('is flagged when any entry of the answer has blacklisted: true', () => {
        expect(isBlacklistedIssuerAnswer({ Party: { blacklisted: true, avatar: ICON } })).toBe(true);
        expect(isBlacklistedIssuerAnswer({ A: {}, rIssuer: { blacklisted: true } })).toBe(true);
    });

    it('is not flagged without the key (an older backend, a normal issuer), or with another value', () => {
        expect(isBlacklistedIssuerAnswer({ Party: { avatar: ICON } })).toBe(false);
        expect(isBlacklistedIssuerAnswer({ Party: { blacklisted: 'true' } })).toBe(false);
        expect(isBlacklistedIssuerAnswer({ Party: { blacklisted: 1 } })).toBe(false);
        expect(isBlacklistedIssuerAnswer({ Party: { blacklisted: false } })).toBe(false);
        expect(isBlacklistedIssuerAnswer({ Party: null })).toBe(false);
        expect(isBlacklistedIssuerAnswer({})).toBe(false);
        expect(isBlacklistedIssuerAnswer(undefined)).toBe(false);
        expect(isBlacklistedIssuerAnswer(null)).toBe(false);
    });
});

describe('scamIconOf', () => {
    it('is the picture of the entry that flags the issuer', () => {
        expect(scamIconOf({ A: { avatar: 'https://example.test/a.png' }, B: { blacklisted: true, avatar: ICON } }))
            .toBe(ICON);
    });

    it('is the fixed scam icon when the entry has no https picture', () => {
        expect(scamIconOf({ B: { blacklisted: true } })).toBe(SCAM_ICON_URL);
        expect(scamIconOf({ B: { blacklisted: true, avatar: '' } })).toBe(SCAM_ICON_URL);
        expect(scamIconOf({ B: { blacklisted: true, avatar: 'http://example.test/x.png' } })).toBe(SCAM_ICON_URL);
        expect(scamIconOf({ B: { blacklisted: true, avatar: 5 } })).toBe(SCAM_ICON_URL);
    });
});

describe('the shown name', () => {
    it('gets the suffix one time', () => {
        expect(withScamSuffix('US Dollar')).toBe('US Dollar (SCAM)');
        expect(withScamSuffix('US Dollar (SCAM)')).toBe('US Dollar (SCAM)');
        expect(withScamSuffix(withScamSuffix('FAK'))).toBe('FAK (SCAM)');
        expect(withScamSuffix('')).toBe('(SCAM)');
        expect(SCAM_SUFFIX).toBe(' (SCAM)');
    });

    it('is the name of the list, else the code as the app shows it', () => {
        expect(scamTokenName('US Dollar (SCAM)', 'USD')).toBe('US Dollar (SCAM)');
        expect(scamTokenName('US Dollar', 'USD')).toBe('US Dollar (SCAM)');
        expect(scamTokenName('', 'FAK')).toBe('FAK (SCAM)');
        expect(scamTokenName(undefined, 'FAK')).toBe('FAK (SCAM)');
        // a code of 40 hex characters shows as its text
        expect(scamTokenName('', '5343414D4D455200000000000000000000000000')).toBe('SCAMMER (SCAM)');
    });

    it('gives the name without the suffix to compare it with the code', () => {
        expect(withoutScamSuffix('FAK (SCAM)')).toBe('FAK');
        expect(withoutScamSuffix('FAK')).toBe('FAK');
    });
});
