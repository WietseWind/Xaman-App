/**
 * The review shows the issuer of each issued amount (issue 613).
 *
 * Two issuers can issue the same currency code. Before this change a Payment that spends "110 USD" of issuer A
 * and one that spends "110 USD" of issuer B gave the same review, while the signed transactions differ.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';

import ResolverService from '@services/ResolverService';
import { InfoMessage } from '@components/General';
import { OfferCreate, Payment } from '@common/libs/ledger/transactions';
import Localize from '@locale';

import PaymentTemplate from '../Payment';
import OfferCreateTemplate from '../OfferCreate';
import AmountIssuer, { currencyCodesWithMoreIssuers } from '../AmountIssuer';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: {},
}));
jest.mock('@services/NetworkService');
jest.mock('@services/ResolverService', () => ({ __esModule: true, default: { getAccountName: jest.fn() } }));
jest.mock('@components/General', () => ({
    AmountText: () => null,
    AmountInput: () => null,
    Button: () => null,
    InfoMessage: () => null,
}));
jest.mock('@components/Modules', () => ({
    AccountElement: () => null,
    MPTWidget: () => null,
    PaymentOptionsPicker: () => null,
}));
jest.mock('@store/repositories', () => ({}));
jest.mock('@common/utils/balance', () => ({ CalculateAvailableBalance: () => 100 }));
jest.mock('@screens/Send/Steps/Summary/styles', () => ({}));
jest.mock('../../styles', () => ({}));
jest.mock('@theme', () => ({ AppStyles: {} }));

const OWNER = 'rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY';
const DESTINATION = 'rUwaiErsYE5kibUUtaPczXZVVd73VNy4R9';
const ISSUER_A = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';
const ISSUER_B = 'rhpHaFggC92ELty3n3yDEtuFgWxXWkUFET';
const USD_HEX = '5553440000000000000000000000000000000000';
const MPT_ID = '00000001'.padEnd(48, 'A');

const getAccountName = ResolverService.getAccountName as jest.Mock;

const payment = {
    TransactionType: 'Payment',
    Account: OWNER,
    Destination: DESTINATION,
    Amount: { currency: 'USD', issuer: ISSUER_B, value: '100' },
    SendMax: { currency: 'USD', issuer: ISSUER_A, value: '110' },
    Fee: '12',
    Sequence: 7,
};

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

const reviewOf = (changes: Record<string, unknown> = {}) => {
    const transaction = new Payment({ ...payment, ...changes } as any);
    const signed = JSON.stringify(transaction.JsonForSigning);
    const view = new PaymentTemplate({
        source: { address: OWNER, balance: 100, lines: [] },
        transaction,
        payload: { isPathFinding: () => false },
    } as any);
    Object.assign(view.state, { account: OWNER });
    const tree = elements(view.render());
    // the review is display only: what is signed does not change
    expect(JSON.stringify(transaction.JsonForSigning)).toBe(signed);
    return {
        signed,
        issuers: tree.filter((el) => el.type === AmountIssuer).map((el) => el.props.issuer),
        warnings: tree
            .filter((el) => el.type === InfoMessage && el.props.type === 'warning')
            .map((el) => el.props.label),
    };
};

beforeEach(() => {
    getAccountName.mockReset();
    getAccountName.mockResolvedValue({});
});

describe('currencyCodesWithMoreIssuers', () => {
    it('names a code that two issuers have', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: 'USD', issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toEqual(['USD']);
    });

    it('takes the code as the review shows it: a 40 character code and its short form are the same', () => {
        expect(
            currencyCodesWithMoreIssuers([
                { currency: USD_HEX, issuer: ISSUER_A },
                { currency: 'USD', issuer: ISSUER_B },
            ]),
        ).toEqual(['USD']);
    });

    it.each([
        ['one issuer', [{ currency: 'USD', issuer: ISSUER_A }, { currency: 'USD', issuer: ISSUER_A }]],
        ['different codes', [{ currency: 'USD', issuer: ISSUER_A }, { currency: 'EUR', issuer: ISSUER_B }]],
        ['a native amount', [{ currency: 'XRP' }, { currency: 'USD', issuer: ISSUER_B }]],
        ['an MPT amount', [{ mpt_issuance_id: MPT_ID }, { currency: 'USD', issuer: ISSUER_B }]],
        ['no amounts', [undefined, undefined]],
    ])('names nothing for %s', (_name, amounts) => {
        expect(currencyCodesWithMoreIssuers(amounts as any)).toEqual([]);
    });
});

describe('Payment review', () => {
    it('shows the issuer of the delivered amount and of the Send Max', () => {
        const { issuers } = reviewOf();
        expect(issuers).toEqual([ISSUER_B, ISSUER_A]);
    });

    it('gives another review when only the issuer of the Send Max differs (the case of the report)', () => {
        const first = reviewOf({ SendMax: { currency: 'USD', issuer: ISSUER_A, value: '110' } });
        const second = reviewOf({ SendMax: { currency: 'USD', issuer: OWNER, value: '110' } });
        // two different signed transactions ...
        expect(first.signed).not.toBe(second.signed);
        // ... and now two different reviews
        expect(first.issuers).not.toEqual(second.issuers);
        expect(first.issuers).toContain(ISSUER_A);
        expect(second.issuers).toContain(OWNER);
    });

    it('warns when the same currency code comes from two issuers', () => {
        const { warnings } = reviewOf();
        expect(warnings).toEqual([Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency: 'USD' })]);
        expect(warnings[0]).toContain('USD');
    });

    it.each([
        ['one issuer for both amounts', { SendMax: { currency: 'USD', issuer: ISSUER_B, value: '110' } }],
        ['two currency codes', { SendMax: { currency: 'EUR', issuer: ISSUER_A, value: '110' } }],
        ['a native Send Max', { SendMax: '110000000' }],
        ['no Send Max', { SendMax: undefined }],
    ])('does not warn for %s', (_name, changes) => {
        expect(reviewOf(changes).warnings).toEqual([]);
    });

    it('shows the issuer of a minimum amount', () => {
        const { issuers } = reviewOf({
            Flags: 131072,
            DeliverMin: { currency: 'USD', issuer: ISSUER_B, value: '90' },
        });
        expect(issuers).toEqual([ISSUER_B, ISSUER_A, ISSUER_B]);
    });

    it('shows no issuer line for a native amount', () => {
        const { issuers } = reviewOf({ Amount: '1000000', SendMax: undefined });
        expect(issuers).toEqual([undefined]);
    });
});

describe('Offer review', () => {
    it('shows the issuer of both sides and warns for one code from two issuers', () => {
        const transaction = new OfferCreate({
            TransactionType: 'OfferCreate',
            Account: OWNER,
            TakerGets: { currency: 'USD', issuer: ISSUER_A, value: '110' },
            TakerPays: { currency: 'USD', issuer: ISSUER_B, value: '100' },
            Fee: '12',
            Sequence: 8,
        } as any);
        const view = new OfferCreateTemplate({
            source: { address: OWNER, balance: 100, lines: [] },
            transaction,
            payload: { isPathFinding: () => false },
        } as any);
        const tree = elements(view.render());
        expect(tree.filter((el) => el.type === AmountIssuer).map((el) => el.props.issuer)).toEqual([
            ISSUER_A,
            ISSUER_B,
        ]);
        expect(
            tree.filter((el) => el.type === InfoMessage && el.props.type === 'warning').map((el) => el.props.label),
        ).toEqual([Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency: 'USD' })]);
    });
});

describe('AmountIssuer', () => {
    const texts = (view: renderer.ReactTestRenderer) =>
        view.root.findAllByType(Text).map((node) =>
            node.props.children instanceof Array
                ? node.props.children.filter((child: any) => typeof child === 'string').join('')
                : String(node.props.children),
        );
    const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

    it('shows nothing without an issuer', async () => {
        const view = renderer.create(<AmountIssuer />);
        await settle();
        expect(view.toJSON()).toBeNull();
        expect(getAccountName).not.toHaveBeenCalled();
    });

    it('always shows the full address, also when no name is known', async () => {
        const view = renderer.create(<AmountIssuer issuer={ISSUER_A} />);
        await settle();
        expect(view.root.findByProps({ testID: 'amount-issuer-address' }).props.children).toBe(ISSUER_A);
        expect(view.root.findAllByProps({ testID: 'amount-issuer-name' })).toHaveLength(0);
        expect(texts(view).join(' ')).toContain(Localize.t('global.issuer'));
    });

    it('shows the name with the address when the name is known', async () => {
        getAccountName.mockResolvedValue({ name: 'Issuer A Ltd' });
        const view = renderer.create(<AmountIssuer issuer={ISSUER_A} />);
        await settle();
        expect(view.root.findAllByProps({ testID: 'amount-issuer-name' })[0].props.children).toBe('Issuer A Ltd');
        expect(view.root.findByProps({ testID: 'amount-issuer-address' }).props.children).toBe(ISSUER_A);
    });

    it('still shows the address when the name look-up fails', async () => {
        getAccountName.mockRejectedValue(new Error('offline'));
        const view = renderer.create(<AmountIssuer issuer={ISSUER_A} />);
        await settle();
        expect(view.root.findByProps({ testID: 'amount-issuer-address' }).props.children).toBe(ISSUER_A);
    });

    it('never shows the name of an earlier issuer with a new address', async () => {
        let answerFirst: (value: any) => void = () => {};
        getAccountName.mockImplementation((address: string) =>
            address === ISSUER_A
                ? new Promise((resolve) => { answerFirst = resolve; })
                : Promise.resolve({}),
        );
        const view = renderer.create(<AmountIssuer issuer={ISSUER_A} />);
        await act(async () => { view.update(<AmountIssuer issuer={ISSUER_B} />); });
        await settle();
        // the slow answer for the first address arrives after the change
        await act(async () => { answerFirst({ name: 'Issuer A Ltd' }); });
        await settle();
        expect(view.root.findByProps({ testID: 'amount-issuer-address' }).props.children).toBe(ISSUER_B);
        expect(view.root.findAllByProps({ testID: 'amount-issuer-name' })).toHaveLength(0);
    });
});
