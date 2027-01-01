import { canDeliverLess, showMinimumReceiveFirst } from '../paymentAmountPresentation';

type Amounts = Parameters<typeof showMinimumReceiveFirst>[0];
const ISSUER = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
const amounts = (overrides: Partial<Amounts> = {}): Amounts => ({
    Flags: { tfPartialPayment: true },
    Amount: { currency: 'USD', issuer: ISSUER, value: '994673548.861546' },
    DeliverMin: { currency: 'USD', issuer: ISSUER, value: '1.27890052' },
    SendMax: { currency: 'XRP', value: '1' },
    ...overrides,
});

it('recognizes the large receive cap in issue #360', () => {
    expect(showMinimumReceiveFirst(amounts())).toBe(true);
});

it.each([
    ['below two times', '1.99', '1', false],
    ['exactly two times', '2', '1', false],
    ['above two times', '2.01', '1', true],
    ['large exact boundary', '9007199254740992', '4503599627370496', false],
    ['large one-unit difference', '9007199254740993', '4503599627370496', true],
    ['scientific exact boundary', '2e-80', '1e-80', false],
    ['scientific above boundary', '2.000000000000001e-80', '1e-80', true],
])('%s uses decimal precision', (_label, maximum, minimum, expected) => {
    expect(showMinimumReceiveFirst(amounts({
        Amount: { currency: 'USD', issuer: ISSUER, value: maximum as string },
        DeliverMin: { currency: 'USD', issuer: ISSUER, value: minimum as string },
    }))).toBe(expected);
});

it.each([
    ['missing flag', { Flags: {} }],
    ['explicit false flag', { Flags: { tfPartialPayment: false } }],
    ['missing Amount', { Amount: undefined }],
    ['missing SendMax', { SendMax: undefined }],
    ['missing DeliverMin', { DeliverMin: undefined }],
    ['different currency', { DeliverMin: { currency: 'EUR', issuer: ISSUER, value: '1' } }],
    ['different issuer', { DeliverMin: { currency: 'USD', issuer: 'rOtherIssuer', value: '1' } }],
    ['missing receive currency', { DeliverMin: { currency: '', issuer: ISSUER, value: '1' } }],
    ['case-sensitive standard currency', { DeliverMin: { currency: 'usd', issuer: ISSUER, value: '1' } }],
    ['MPT amount', { Amount: { mpt_issuance_id: 'A'.repeat(48), value: '1000' } }],
])('does not reorder %s', (_label, overrides) => {
    expect(showMinimumReceiveFirst(amounts(overrides as Partial<Amounts>))).toBe(false);
});

it.each([
    ['Amount', 'NaN'], ['Amount', 'Infinity'], ['Amount', ''], ['Amount', 'bad'],
    ['DeliverMin', 'NaN'], ['DeliverMin', 'Infinity'], ['DeliverMin', '0'], ['DeliverMin', '-1'],
    ['SendMax', 'NaN'], ['SendMax', 'Infinity'], ['SendMax', '0'], ['SendMax', '-1'],
])('does not promote invalid %s value %s', (field, value) => {
    const input = amounts();
    Object.assign(input, { [field]: { ...(input as any)[field], value } });
    expect(showMinimumReceiveFirst(input)).toBe(false);
});

it('compares hexadecimal currency codes as bytes without changing issuer identity', () => {
    const code = '524C555344'.padEnd(40, '0');
    expect(showMinimumReceiveFirst(amounts({
        Amount: { currency: code.toLowerCase(), issuer: ISSUER, value: '1000' },
        DeliverMin: { currency: code, issuer: ISSUER, value: '1' },
    }))).toBe(true);
});

it('supports a native receive asset paid for with an issued asset', () => {
    expect(showMinimumReceiveFirst(amounts({
        Amount: { currency: 'XRP', value: '1000' },
        DeliverMin: { currency: 'XRP', value: '1' },
        SendMax: { currency: 'USD', issuer: ISSUER, value: '2' },
    }))).toBe(true);
});

it('does not mutate frozen parsed payment fields', () => {
    const input = amounts();
    Object.values(input).forEach(value => Object.freeze(value));
    Object.freeze(input);
    expect(showMinimumReceiveFirst(input)).toBe(true);
});

// issue 905: a partial payment without DeliverMin can deliver less than its Amount
describe('canDeliverLess', () => {
    const minimum = { currency: 'USD', issuer: 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET', value: '1' };

    it.each([
        ['the flag by name', { tfPartialPayment: true }],
        ['the flag by name with other flags', { tfPartialPayment: true, tfNoRippleDirect: true }],
        ['the flag as a number', 0x00020000],
        ['the flag as a number with other bits', 0x80000000 + 0x00020000 + 0x00010000],
        ['the flag as a text of digits', '131072'],
    ])('true without DeliverMin: %s', (_name, Flags) => {
        expect(canDeliverLess({ Flags })).toBe(true);
        expect(canDeliverLess({ Flags, DeliverMin: undefined })).toBe(true);
        expect(canDeliverLess({ Flags, DeliverMin: null })).toBe(true);
    });

    it.each([
        ['a token minimum', minimum],
        ['a native minimum', '1'],
        ['an MPT minimum', { mpt_issuance_id: '00'.repeat(24), value: '1' }],
    ])('false with DeliverMin: %s', (_name, DeliverMin) => {
        expect(canDeliverLess({ Flags: { tfPartialPayment: true }, DeliverMin })).toBe(false);
        expect(canDeliverLess({ Flags: 0x00020000, DeliverMin })).toBe(false);
    });

    it.each([
        ['no flags', undefined],
        ['zero', 0],
        ['the flag by name is false', { tfPartialPayment: false }],
        ['other flags by name', { tfNoRippleDirect: true, tfLimitQuality: true }],
        ['other bits', 0x80000000 + 0x00010000 + 0x00040000],
        ['a text that is not a number', 'tfPartialPayment'],
        ['a fraction', 131072.5],
    ])('false without the partial payment flag: %s', (_name, Flags) => {
        expect(canDeliverLess({ Flags })).toBe(false);
    });
});
