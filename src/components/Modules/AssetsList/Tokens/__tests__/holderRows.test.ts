import type { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { addIssuerHolder, type IssuerHolders } from '@common/utils/issuerHolders';
import TrustLine from '@store/models/objects/trustLine';
import { holderRows, homeTokenRows, isDisplayRow, reorderedPositions } from '../holderRows';

jest.mock('@services/NetworkService', () => ({ __esModule: true, default: { getNativeAsset: () => 'XAH' } }));

const owner = 'rIssuer';
const raw = (i: number, currency = 'USD'): AccountLinesTrustline => ({
    account: `rHolder${i}`, currency, balance: '0', limit: '0', limit_peer: '100',
    no_ripple: false, quality_in: 0, quality_out: 0,
});
function stored(peer: string, currency: string, fields: Partial<TrustLine> = {}): TrustLine {
    return Object.assign(Object.create(TrustLine.prototype), {
        id: peer + currency, currency: { id: `${peer}.${currency}`, issuer: peer, currencyCode: currency },
        limit: '10', limit_peer: '0', balance: '1', ...fields,
    });
}
const index = (count: number, currency = 'USD', groups: IssuerHolders = new Map()) => {
    for (let i = 0; i < count; i++) addIssuerHolder(groups, raw(i, currency), true);
    return groups;
};

it.each([0, 1, 99, 100, 101, 2000])('keeps only the total on Home for %i holders', count => {
    const groups = index(count);
    const total = stored(owner, 'USD', { obligation: true, balance: '-1' });
    const cached = Array.from({ length: count }, (_, i) =>
        stored(`rHolder${i}`, 'USD', { balance: '-1', limit: '0', limit_peer: '100' }));
    const all = [total, ...cached];
    expect(homeTokenRows(all, owner, groups)).toEqual([total]);
    expect(all.length).toBe(count + 1);
    expect(groups.get('USD')?.count ?? 0).toBe(count);
    expect(groups.get('USD')?.lines.length ?? 0).toBe(count < 100 ? count : 0);
    const zero = homeTokenRows(cached, owner, groups);
    if (count > 0 && count < 100) {
        expect(zero).toHaveLength(1);
        expect(zero[0]).toMatchObject({ obligation: true, balance: '0' });
        expect(zero[0].getFormattedCurrency()).toBe('USD');
        expect(isDisplayRow(zero[0])).toBe(true);
        expect(holderRows(groups.get('USD')!, cached, owner)).toEqual(cached);
    } else {
        expect(zero).toHaveLength(0);
    }
});

it('counts two currencies independently and keeps the holding, ambiguous and special rows', () => {
    const groups = index(99, 'EUR', index(101));
    const own = stored('rOther', 'USD');
    const bilateral = stored('rBoth', 'EUR', { balance: '0', limit: '1', limit_peer: '2' });
    const freeze = stored('rFrozen', 'EUR', { balance: '0', limit: '0', limit_peer: '2', freeze: true });
    const mpt = stored('rOther', 'A'.repeat(48), { balance: '-3' });
    const lp = stored('rOther', `03${'1'.repeat(38)}`, { balance: '-1' });
    const escrow = stored('rEscrow', 'USD', { balance: '0', limit: '10' });
    const visible = [own, bilateral, freeze, mpt, lp, escrow];
    const rows = homeTokenRows(visible, owner, groups);
    expect(rows.slice(0, -1)).toEqual(visible);
    expect(rows[rows.length - 1].currency.currencyCode).toBe('EUR');
    const onlyOnLedger = holderRows(groups.get('EUR')!, [], owner)[0];
    expect(onlyOnLedger.getFormattedIssuer()).toContain('Holder');
    expect(onlyOnLedger.isIssuerSide()).toBe(true);
    expect(isDisplayRow(onlyOnLedger)).toBe(true);
    expect(homeTokenRows(visible, owner)).toEqual(visible);
});

it('preserves hidden order slots and omits synthetic and concurrently deleted rows on save', () => {
    const a = stored('rA', 'EUR', { order: 0 });
    const hidden = stored('rHidden', 'USD', { balance: '-2', order: 1 });
    const b = stored('rB', 'EUR', { order: 4 });
    const deleted = stored('rGone', 'CHF', { order: 3 });
    const extra = homeTokenRows([], owner, index(1))[0];
    expect(reorderedPositions([a, hidden, b], [extra, b, deleted, a])).toEqual([
        { id: b.id, order: 0 }, { id: a.id, order: 4 },
    ]);
    const storedRows = [a, hidden, b];
    expect(homeTokenRows(storedRows, owner, index(100))).toEqual([a, b]);
    expect(homeTokenRows(storedRows, owner, index(99))).toHaveLength(3);
    expect(storedRows.map(row => row.order)).toEqual([0, 1, 4]);
});
