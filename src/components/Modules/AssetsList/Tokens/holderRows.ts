import type { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { HOLDER_LIST_LIMIT, type HolderGroup, type IssuerHolders } from '@common/utils/issuerHolders';
import TrustLine from '@store/models/objects/trustLine';

const displayRows = new WeakSet<TrustLine>();
export const isDisplayRow = (row: TrustLine) => displayRows.has(row);

// Only standard issued currencies reach this adapter. Reuse the model's formatting and side
// rules for the token sheet without inserting a peer-owned line or a zero obligation in Realm.
function displayRow(account: string, currency: string, peer: string, line?: AccountLinesTrustline): TrustLine {
    const currencyId = `${peer}.${currency}`;
    const row: TrustLine = Object.assign(Object.create(TrustLine.prototype), {
        balance: '0', limit: '0', limit_peer: '0', ...line,
        id: `display.${account}.${currencyId}`,
        currency: { id: currencyId, issuer: peer, currencyCode: currency },
        obligation: !line,
        isValid: () => true,
    });
    displayRows.add(row);
    return row;
}

export function homeTokenRows(stored: Iterable<TrustLine>, account: string, groups?: IssuerHolders): TrustLine[] {
    const rows = Array.from(stored);
    // Cold offline start: the stored subset cannot establish a holder count.
    if (!groups) return rows;
    const totals = new Set<string>();
    const visible = rows.filter(row => {
        if (row.obligation) totals.add(row.currency.currencyCode);
        return !row.isIssuerSide() || row.hasAmbiguousPeer();
    });
    for (const [currency, group] of groups) {
        if (group.count < HOLDER_LIST_LIMIT && !totals.has(currency)) {
            visible.push(displayRow(account, currency, account));
        }
    }
    return visible;
}

export function holderRows(group: HolderGroup, stored: Iterable<TrustLine>, account: string): TrustLine[] {
    const byCurrencyId = new Map(Array.from(stored, row => [row.currency.id, row]));
    return group.lines.map(line => byCurrencyId.get(`${line.account}.${line.currency}`) ??
        displayRow(account, line.currency, line.account, line));
}

// Assign only positions of visible rows. Hidden rows keep their stored order, including gaps.
export function reorderedPositions(stored: TrustLine[], sorted: TrustLine[]) {
    const visible = new Set(sorted.filter(row => !isDisplayRow(row)).map(row => row.id));
    const reserved = new Set(stored.filter(row => !visible.has(row.id)).map(row => row.order));
    const persisted = new Set(stored.map(row => row.id));
    const slots: number[] = [];
    let next = 0;
    for (const row of stored) {
        if (!visible.has(row.id)) continue;
        next = Math.max(next, row.order ?? 0);
        while (reserved.has(next)) next++;
        slots.push(next++);
    }
    return sorted.filter(row => persisted.has(row.id)).map((row, i) => ({ id: row.id, order: slots[i] }));
}
