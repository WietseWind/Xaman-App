/**
 * The issuer row of a Payment review shows real issuers, not words about "any issuer" (issue 894).
 *
 * The ledger format writes "no fixed issuer" as an issuer value: the destination in an Amount, the sender in a
 * SendMax. The review shows the issuers that the value stands for, from the lines of the signing account, and
 * one plain sentence only where the app does not know them.
 */
import React from 'react';
import { Text } from 'react-native';
import renderer from 'react-test-renderer';
import { libraries } from 'xrpl-accountlib';

import { InfoMessage } from '@components/General';
import { AccountElement } from '@components/Modules';
import { Payment } from '@common/libs/ledger/transactions';
import { flaggedReturnPayment } from '@common/utils/flaggedTokenRemoval';
import Localize from '@locale';

import PaymentTemplate from '../Payment';
import AmountIssuer, {
    destinationIssuersForAccount, isDirectReturnToIssuer, MAX_ISSUER_BLOCKS, sendMaxSourceOfSender,
} from '../AmountIssuer';
import { availableWithAmountPrecision } from '../paymentAmountPresentation';

jest.mock('@services', () => ({
    NetworkService: { getNativeAsset: () => 'XRP' },
    LedgerService: {},
    BackendService: {},
    StyleService: {},
}));
jest.mock('@services/NetworkService');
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

const { rippleAddressCodec } = libraries;
const hexOf = (address: string) =>
    Buffer.from(rippleAddressCodec.decodeAccountID(address)).toString('hex').toUpperCase();
const xOf = (address: string) => rippleAddressCodec.classicAddressToXAddress(address, false, false);

const line = (issuer: string, balance: string, more: Record<string, unknown> = {}, currencyCode = 'USD') => ({
    currency: { currencyCode, issuer },
    balance,
    limit: '1000',
    limit_peer: '0',
    getFormattedCurrency: () => currencyCode,
    ...more,
});

const elements = (node: any): any[] =>
    React.Children.toArray(node).flatMap((child: any) =>
        React.isValidElement(child) ? [child, ...elements((child.props as any).children)] : [],
    );

const reviewOf = (
    fields: Record<string, unknown>,
    lines: any[] | undefined,
    options: { payload?: Record<string, unknown>; source?: string } = {},
) => {
    const transaction = new Payment({
        TransactionType: 'Payment', Account: OWNER, Destination: DESTINATION, Fee: '12', Sequence: 7, ...fields,
    } as any);
    const signed = JSON.stringify(transaction.JsonForSigning);
    const view = new PaymentTemplate({
        source: { address: options.source ?? OWNER, balance: 100, lines },
        transaction,
        payload: { isPathFinding: () => false, ...options.payload },
    } as any);
    Object.assign(view.state, { account: OWNER });
    const tree = elements(view.render());
    // the review is display only: what is signed does not change
    expect(JSON.stringify(transaction.JsonForSigning)).toBe(signed);
    const rows = Object.fromEntries(
        tree.filter((el) => el.type === AmountIssuer).map((el) => [el.props.row, el.props]),
    );
    return {
        rows,
        warnings: tree
            .filter((el) => el.type === InfoMessage && el.props.type === 'warning')
            .map((el) => el.props.label),
    };
};

describe('isDirectReturnToIssuer', () => {
    const direct = {
        Account: OWNER, Destination: ISSUER_A, Amount: { currency: 'USD', issuer: ISSUER_A, value: '10' },
    };

    it('is a return for a plain payment to the issuer of the amount', () => {
        expect(isDirectReturnToIssuer(direct)).toBe(true);
        expect(isDirectReturnToIssuer({ ...direct, partialPayment: false })).toBe(true);
    });

    it.each([
        ['a Send Max', { SendMax: { currency: 'USD', issuer: OWNER, value: '11' } }],
        ['a native Send Max', { SendMax: '1000000' }],
        ['paths', { Paths: [[{ account: ISSUER_B }]] }],
        ['empty paths', { Paths: [] }],
        ['a minimum', { DeliverMin: { currency: 'USD', issuer: ISSUER_A, value: '1' } }],
        ['the partial payment flag', { partialPayment: true }],
    ])('is no return with %s: the ledger can deliver another way', (_, more) => {
        expect(isDirectReturnToIssuer({ ...direct, ...more })).toBe(false);
    });

    it('is no return when the destination is not the issuer, or the sender is the issuer', () => {
        expect(isDirectReturnToIssuer({ ...direct, Destination: DESTINATION })).toBe(false);
        expect(isDirectReturnToIssuer({ ...direct, Account: ISSUER_A })).toBe(false);
        expect(isDirectReturnToIssuer({ ...direct, Account: undefined })).toBe(false);
    });

    it('is no return for a native amount, an MPT amount, or an issuer that is no address', () => {
        expect(isDirectReturnToIssuer({ ...direct, Amount: '1000000' })).toBe(false);
        expect(isDirectReturnToIssuer({ ...direct, Amount: undefined })).toBe(false);
        expect(isDirectReturnToIssuer({ ...direct, Amount: { mpt_issuance_id: 'AA', value: '1' } })).toBe(false);
        expect(isDirectReturnToIssuer({ ...direct, Amount: { currency: 'USD', issuer: 'x', value: '1' } })).toBe(false);
    });

    it('compares the accounts in one form: hex and X-address', () => {
        expect(
            isDirectReturnToIssuer({ ...direct, Amount: { currency: 'USD', issuer: hexOf(ISSUER_A), value: '10' } }),
        ).toBe(true);
        expect(isDirectReturnToIssuer({ ...direct, Destination: xOf(ISSUER_A) })).toBe(true);
        expect(isDirectReturnToIssuer({ ...direct, Account: xOf(ISSUER_A) })).toBe(false);
    });

    it('with the line: no return when the issuer trusts the sender and the amount is more than it holds', () => {
        // the rest would be issued by the sender
        expect(isDirectReturnToIssuer(direct, { balance: '5', limit_peer: '100' })).toBe(false);
        expect(isDirectReturnToIssuer(direct, { balance: '10', limit_peer: '100' })).toBe(true);
        expect(isDirectReturnToIssuer(direct, { balance: '5', limit_peer: '0' })).toBe(true);
        expect(isDirectReturnToIssuer(direct, { balance: '5' })).toBe(true);
        expect(isDirectReturnToIssuer(direct, null)).toBe(true);
    });
});

describe('sendMaxSourceOfSender', () => {
    it('one issuer: the account holds the code from one issuer', () => {
        expect(sendMaxSourceOfSender('USD', [line(ISSUER_A, '5')])).toEqual({ kind: 'issuers', issuers: [ISSUER_A] });
    });

    it('more than one issuer, each one time', () => {
        expect(
            sendMaxSourceOfSender('USD', [line(ISSUER_A, '5'), line(ISSUER_B, '0.1'), line(hexOf(ISSUER_A), '1')]),
        ).toEqual({ kind: 'issuers', issuers: [ISSUER_A, ISSUER_B] });
    });

    it('a line with a balance of zero is no token that the account holds', () => {
        expect(sendMaxSourceOfSender('USD', [line(ISSUER_A, '5'), line(ISSUER_B, '0')])).toEqual({
            kind: 'issuers', issuers: [ISSUER_A],
        });
        expect(sendMaxSourceOfSender('USD', [line(ISSUER_B, '0')])).toEqual({ kind: 'unknown' });
    });

    it('takes the code as the review shows it: hex form, and not another code', () => {
        expect(sendMaxSourceOfSender(USD_HEX, [line(ISSUER_A, '5'), line(ISSUER_B, '5', {}, 'EUR')])).toEqual({
            kind: 'issuers', issuers: [ISSUER_A],
        });
    });

    it('its own token: a line below zero, or the Amount is its own token', () => {
        expect(sendMaxSourceOfSender('USD', [line(DESTINATION, '-5')])).toEqual({ kind: 'own' });
        expect(sendMaxSourceOfSender('USD', [], true)).toEqual({ kind: 'own' });
    });

    it('its own token and a held token: no single answer', () => {
        expect(sendMaxSourceOfSender('USD', [line(DESTINATION, '-5'), line(ISSUER_A, '5')])).toEqual({
            kind: 'unknown',
        });
    });

    it('not known: no lines, no code, a balance that is no number, an issuer that is no address', () => {
        expect(sendMaxSourceOfSender('USD', undefined)).toEqual({ kind: 'unknown' });
        expect(sendMaxSourceOfSender('USD', [])).toEqual({ kind: 'unknown' });
        expect(sendMaxSourceOfSender(undefined, [line(ISSUER_A, '5')])).toEqual({ kind: 'unknown' });
        expect(sendMaxSourceOfSender('USD', [line(ISSUER_A, 'x')])).toEqual({ kind: 'unknown' });
        expect(sendMaxSourceOfSender('USD', [line('nobody', '5')])).toEqual({ kind: 'unknown' });
    });
});

describe('destinationIssuersForAccount', () => {
    const self = { currency: 'USD', destination: OWNER, account: OWNER };

    it('a payment to the account itself: the issuers of its lines with the code, a zero balance counts', () => {
        expect(destinationIssuersForAccount({ ...self, lines: [line(ISSUER_A, '0')] })).toEqual([ISSUER_A]);
        expect(
            destinationIssuersForAccount({ ...self, lines: [line(ISSUER_A, '0'), line(ISSUER_B, '3')] }),
        ).toEqual([ISSUER_A, ISSUER_B]);
        expect(destinationIssuersForAccount({ ...self, destination: xOf(OWNER), lines: [line(ISSUER_A, '1')] }))
            .toEqual([ISSUER_A]);
    });

    it('does not count a line that the account issued on, or a zero line without a limit of the account', () => {
        expect(
            destinationIssuersForAccount({
                ...self,
                lines: [line(DESTINATION, '-5'), line(ISSUER_B, '0', { limit: '0' }), line(ISSUER_A, '0')],
            }),
        ).toEqual([ISSUER_A]);
        expect(destinationIssuersForAccount({ ...self, lines: [line(DESTINATION, '-5')] })).toBeUndefined();
    });

    it('another destination: that account when the signing account holds its token with this code', () => {
        const other = { currency: 'USD', destination: ISSUER_A, account: OWNER };
        expect(destinationIssuersForAccount({ ...other, lines: [line(ISSUER_A, '5')] })).toEqual([ISSUER_A]);
        expect(destinationIssuersForAccount({ ...other, lines: [line(ISSUER_A, '0')] })).toBeUndefined();
        expect(destinationIssuersForAccount({ ...other, lines: [line(ISSUER_B, '5')] })).toBeUndefined();
        expect(destinationIssuersForAccount({ ...other, lines: [line(ISSUER_A, '5', {}, 'EUR')] })).toBeUndefined();
    });

    it('is not known without lines or accounts', () => {
        expect(destinationIssuersForAccount({ ...self, lines: undefined })).toBeUndefined();
        expect(destinationIssuersForAccount({ ...self, lines: [] })).toBeUndefined();
        expect(destinationIssuersForAccount({ ...self, account: undefined, lines: [line(ISSUER_A, '1')] }))
            .toBeUndefined();
    });
});

describe('availableWithAmountPrecision', () => {
    it('shows at least 8 decimals, cut and not rounded up', () => {
        expect(availableWithAmountPrecision('1.123456789', '5')).toBe('1.12345678');
        expect(availableWithAmountPrecision('500', '5')).toBe('500');
        expect(availableWithAmountPrecision(0.5, '5')).toBe('0.5');
    });

    it('shows as many decimals as the amount of the row has', () => {
        expect(availableWithAmountPrecision('1234567.890123456', '1234567.890123456')).toBe('1234567.890123456');
        expect(availableWithAmountPrecision('1234567.890123456', '1.1234567891')).toBe('1234567.890123456');
        expect(availableWithAmountPrecision('0.123456789019', '0.1234567891')).toBe('0.123456789');
    });

    it('is zero for no balance or a value that is no number', () => {
        expect(availableWithAmountPrecision(undefined, '1')).toBe('0');
        expect(availableWithAmountPrecision('x', '1')).toBe('0');
        expect(availableWithAmountPrecision('2.5', undefined)).toBe('2.5');
    });
});

describe('Payment review: the issuer row', () => {
    const toIssuer = { Destination: ISSUER_A, Amount: { currency: 'USD', issuer: ISSUER_A, value: '10' } };

    it('a payment direct to the issuer: the block of the issuer and the line that the tokens are destroyed', () => {
        const { rows } = reviewOf(toIssuer, [line(ISSUER_A, '25')]);
        expect(rows.amount.issuer).toBe(ISSUER_A);
        expect(rows.amount.anyIssuerOf).toBeUndefined();
        expect(rows.amount.returnsToIssuer).toBe(true);
    });

    it('step 1 of "Remove token": the block of the issuer, and the line is not there a second time', () => {
        const json = flaggedReturnPayment({ account: OWNER, currency: 'USD', issuer: ISSUER_A, value: '10' });
        const { rows } = reviewOf(json as any, [line(ISSUER_A, '10')], {
            payload: { tokenRemoval: 'return', isGenerated: () => true },
        });
        expect(rows.amount.issuer).toBe(ISSUER_A);
        expect(rows.amount.anyIssuerOf).toBeUndefined();
        expect(rows.amount.returnsToIssuer).toBe(false);
    });

    it('the marker of step 1 on a request that the app did not make changes nothing', () => {
        const json = flaggedReturnPayment({ account: OWNER, currency: 'USD', issuer: ISSUER_A, value: '10' });
        const { rows } = reviewOf(json as any, [line(ISSUER_A, '10')], {
            payload: { tokenRemoval: 'return', isGenerated: () => false },
        });
        expect(rows.amount.returnsToIssuer).toBe(true);
    });

    it('a payment to an issuer with a Send Max: the block of that issuer when the account holds its token', () => {
        const { rows } = reviewOf({ ...toIssuer, SendMax: '1000000' }, [line(ISSUER_A, '25')]);
        expect(rows.amount.anyIssuerOf).toBe('destination');
        expect(rows.amount.resolvedIssuers).toEqual([ISSUER_A]);
        expect(rows.amount.returnsToIssuer).toBe(false);
    });

    it('a payment with a Send Max to an account whose token the account does not hold: one plain sentence', () => {
        const { rows } = reviewOf({ ...toIssuer, SendMax: '1000000' }, [line(ISSUER_B, '25')]);
        expect(rows.amount.anyIssuerOf).toBe('destination');
        expect(rows.amount.resolvedIssuers).toBeUndefined();
    });

    it('a Send Max of the sender, one issuer held: the block of that issuer, no sentence', () => {
        const { rows, warnings } = reviewOf(
            { Amount: '1000000', SendMax: { currency: 'USD', issuer: OWNER, value: '11' } },
            [line(ISSUER_A, '25'), line(ISSUER_B, '0')],
        );
        expect(rows.sendmax.resolvedIssuers).toEqual([ISSUER_A]);
        expect(warnings).toEqual([]);
    });

    it('a Send Max of the sender, more than one issuer held: each of them, and one message for the one fact', () => {
        const { rows, warnings } = reviewOf(
            { Amount: '1000000', SendMax: { currency: 'USD', issuer: OWNER, value: '11' } },
            [line(ISSUER_A, '25'), line(ISSUER_B, '3')],
        );
        expect(rows.sendmax.anyIssuerOf).toBe('sender');
        expect(rows.sendmax.resolvedIssuers).toEqual([ISSUER_A, ISSUER_B]);
        // the row says it: no second warning about one code from two issuers
        expect(warnings).toEqual([]);
    });

    it('a Send Max of an account that pays with its own token: its own block', () => {
        const { rows } = reviewOf(
            { Amount: '1000000', SendMax: { currency: 'USD', issuer: OWNER, value: '11' } },
            [line(DESTINATION, '-40')],
        );
        expect(rows.sendmax.issuer).toBe(OWNER);
        expect(rows.sendmax.anyIssuerOf).toBeUndefined();
        expect(rows.sendmax.resolvedIssuers).toBeUndefined();
    });

    it('a Send Max of the sender when the lines are not those of the sender: one plain sentence', () => {
        const unknown = reviewOf(
            { Amount: '1000000', SendMax: { currency: 'USD', issuer: OWNER, value: '11' } }, undefined,
        );
        expect(unknown.rows.sendmax.anyIssuerOf).toBe('sender');
        expect(unknown.rows.sendmax.resolvedIssuers).toBeUndefined();
        // another account signs (multi sign): its lines say nothing about the sender
        const other = reviewOf(
            { Amount: '1000000', SendMax: { currency: 'USD', issuer: OWNER, value: '11' } },
            [line(ISSUER_A, '25')],
            { source: DESTINATION },
        );
        expect(other.rows.sendmax.anyIssuerOf).toBe('sender');
        expect(other.rows.sendmax.resolvedIssuers).toBeUndefined();
    });

    it('a payment to the account itself (a swap): the issuers of its own lines for the amount', () => {
        const swap = {
            Destination: OWNER, Amount: { currency: 'USD', issuer: OWNER, value: '10' }, SendMax: '1000000',
        };
        expect(reviewOf(swap, [line(ISSUER_A, '0')]).rows.amount.resolvedIssuers).toEqual([ISSUER_A]);
        const two = reviewOf(swap, [line(ISSUER_A, '0'), line(ISSUER_B, '2')]);
        expect(two.rows.amount.resolvedIssuers).toEqual([ISSUER_A, ISSUER_B]);
        expect(two.rows.amount.anyIssuerOf).toBe('destination');
        expect(two.warnings).toEqual([]);
    });

    it('one known issuer counts for the warning of one code from two issuers', () => {
        const { warnings } = reviewOf(
            {
                Amount: { currency: 'USD', issuer: ISSUER_B, value: '10' },
                SendMax: { currency: 'USD', issuer: OWNER, value: '11' },
            },
            [line(ISSUER_A, '25')],
        );
        expect(warnings).toEqual([Localize.t('payload.sameCurrencyCodeDifferentIssuers', { currency: 'USD' })]);
    });
});

describe('AmountIssuer: the issuers that a value stands for', () => {
    const textsOf = (view: renderer.ReactTestRenderer) =>
        view.root.findAllByType(Text).map((node) => String(node.props.children));

    it('one issuer: its regular block, and no sentence', () => {
        const view = renderer.create(
            <AmountIssuer
                row="sendmax" issuer={OWNER} currency="USD" anyIssuerOf="sender" resolvedIssuers={[ISSUER_A]}
            />,
        );
        expect(view.root.findAllByType(AccountElement).map((el) => el.props.address)).toEqual([ISSUER_A]);
        expect(view.root.findAllByProps({ testID: `amount-issuer-sendmax-${ISSUER_A}` }).length).toBeGreaterThan(0);
        expect(textsOf(view)).toEqual([Localize.t('global.issuer')]);
    });

    it.each([
        ['sender', 'payload.amountIssuerSenderMore'],
        ['destination', 'payload.amountIssuerReceiveMore'],
    ])('more than one issuer (%s): one message and a block for each', (whose, key) => {
        const view = renderer.create(
            <AmountIssuer
                row="amount" issuer={OWNER} currency="USD" anyIssuerOf={whose as any}
                resolvedIssuers={[ISSUER_A, ISSUER_B]}
            />,
        );
        expect(view.root.findAllByType(AccountElement).map((el) => el.props.address)).toEqual([ISSUER_A, ISSUER_B]);
        expect(textsOf(view)).toContain(Localize.t(key, { currency: 'USD' }));
        expect(Localize.t(key, { currency: 'USD' })).toContain('USD');
        expect(view.root.findAllByProps({ testID: 'amount-issuers-rest-amount' })).toHaveLength(0);
    });

    it(`shows ${MAX_ISSUER_BLOCKS} blocks at most, and a count for the rest`, () => {
        const many = Array.from({ length: MAX_ISSUER_BLOCKS + 2 }, (_, index) =>
            rippleAddressCodec.encodeAccountID(Buffer.alloc(20, index + 1)),
        );
        const view = renderer.create(
            <AmountIssuer row="sendmax" issuer={OWNER} currency="USD" anyIssuerOf="sender" resolvedIssuers={many} />,
        );
        expect(view.root.findAllByType(AccountElement)).toHaveLength(MAX_ISSUER_BLOCKS);
        expect(textsOf(view)).toContain(Localize.t('payload.amountIssuerMoreCount', { count: 2 }));
    });

    it('a return to the issuer: the block and the line that the tokens are destroyed', () => {
        const view = renderer.create(
            <AmountIssuer row="amount" issuer={ISSUER_A} currency="USD" returnsToIssuer />,
        );
        expect(view.root.findAllByType(AccountElement).map((el) => el.props.address)).toEqual([ISSUER_A]);
        expect(textsOf(view)).toContain(Localize.t('payload.amountIssuerReturn', { currency: 'USD' }));
    });

    it('the texts have no "Any issuer" label', () => {
        for (const key of [
            'amountIssuerAnySender', 'amountIssuerAnyDestination', 'amountIssuerSenderMore',
            'amountIssuerReceiveMore', 'amountIssuerReturn',
        ]) {
            expect(Localize.t(`payload.${key}`, { currency: 'USD' })).not.toMatch(/any issuer/i);
        }
    });
});
