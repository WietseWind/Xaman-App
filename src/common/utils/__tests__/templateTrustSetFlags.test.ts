/**
 * issue 905: the flags of a TrustSet from a scanned QR code or a link, for the account that signs.
 */
import { templateTrustSetFlags } from '../trustLineSide';

const SET = 0x00020000;
const CLEAR = 0x00040000;
const SET_AUTH = 0x00010000;
const SET_FREEZE = 0x00100000;
const CLEAR_FREEZE = 0x00200000;
const SET_DEEP_FREEZE = 0x00400000;
const CANONICAL = 0x80000000;

const holder = { defaultRipple: false };

describe('templateTrustSetFlags', () => {
    it.each([
        ['no flags field', undefined, SET],
        ['null', null, SET],
        ['zero', 0, SET],
        ['zero as text', '0', SET],
        ['tfClearNoRipple', CLEAR, SET],
        ['both No Ripple flags', SET + CLEAR, SET],
        ['the canonical signature bit', CANONICAL, CANONICAL + SET],
        ['tfSetfAuth', SET_AUTH, SET_AUTH + SET],
        ['tfSetFreeze and tfSetDeepFreeze', SET_FREEZE + SET_DEEP_FREEZE, SET_FREEZE + SET_DEEP_FREEZE + SET],
        ['tfClearFreeze with tfClearNoRipple', CLEAR_FREEZE + CLEAR, CLEAR_FREEZE + SET],
        ['a bit without a name', 0x00000008, 0x00000008 + SET],
        ['all bits', 0xffffffff, 0xffffffff - CLEAR],
    ])('a holder account: %s gets No Ripple, each other bit stays', (_name, flags, expected) => {
        expect(templateTrustSetFlags(flags, holder)).toEqual({ flags: expected, changed: true });
        // a new line, a line with a balance and a line with a zero balance: the same
        expect(templateTrustSetFlags(flags, { ...holder, balance: '12.5' }).flags).toBe(expected);
        expect(templateTrustSetFlags(flags, { ...holder, balance: '0' }).flags).toBe(expected);
    });

    it.each([
        ['tfSetNoRipple', SET],
        ['tfSetNoRipple as text', String(SET)],
        ['tfSetNoRipple with other flags', CANONICAL + SET + CLEAR_FREEZE],
    ])('not changed: the request already says it (%s)', (_name, flags) => {
        expect(templateTrustSetFlags(flags, holder)).toEqual({ flags, changed: false });
    });

    it.each([undefined, 0, CLEAR, SET + CLEAR, SET])('not changed: the account has DefaultRipple (%s)', (flags) => {
        expect(templateTrustSetFlags(flags, { defaultRipple: true })).toEqual({ flags, changed: false });
    });

    it.each([undefined, 0, CLEAR])('not changed: the flags of the account are not known (%s)', (flags) => {
        expect(templateTrustSetFlags(flags, {})).toEqual({ flags, changed: false });
        expect(templateTrustSetFlags(flags, { defaultRipple: undefined, balance: '5' }))
            .toEqual({ flags, changed: false });
    });

    it.each(['-1', -0.5, '-1000000000'])('not changed: the account issued a balance on the line (%s)', (balance) => {
        expect(templateTrustSetFlags(0, { ...holder, balance })).toEqual({ flags: 0, changed: false });
        expect(templateTrustSetFlags(CLEAR, { ...holder, balance })).toEqual({ flags: CLEAR, changed: false });
    });

    it.each([
        ['names', { tfClearNoRipple: true }],
        ['a text that is not a number', 'tfSetNoRipple'],
        ['a fraction', 1.5],
        ['below zero', -1],
        ['more than 32 bits', 0x100000000],
        ['a list', [SET]],
    ])('not changed: flags that are not a whole number of 32 bits (%s)', (_name, flags) => {
        expect(templateTrustSetFlags(flags, holder)).toEqual({ flags, changed: false });
    });
});
