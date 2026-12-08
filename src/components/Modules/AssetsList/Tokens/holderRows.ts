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

/**
 * Does a stored row of a holder leave the main token list? Only when there is a way to it: the list of
 * holders of its token has it (fewer than 100 holders). With 100 or more holders there is no list; a line
 * that the account itself froze then stays in the main list, so that its "Unfreeze" stays reachable.
 * A row that the holder index does not know (another rule, an older index) stays where it is.
 */
function leavesHome(row: TrustLine, groups: IssuerHolders, listed: Map<HolderGroup, Set<string>>): boolean {
    if (!row.isIssuerSide() || row.hasAmbiguousPeer()) return false;
    const group = groups.get(row.currency.currencyCode);
    if (!group) return false;
    if (group.count >= HOLDER_LIST_LIMIT) return !row.freeze;
    let peers = listed.get(group);
    if (!peers) {
        peers = new Set(group.lines.map(line => line.account));
        listed.set(group, peers);
    }
    return peers.has(row.currency.issuer);
}

export function homeTokenRows(stored: Iterable<TrustLine>, account: string, groups?: IssuerHolders): TrustLine[] {
    const rows = Array.from(stored);
    // Cold offline start: the stored subset cannot establish a holder count.
    if (!groups) return rows;
    const totals = new Set<string>();
    const listed = new Map<HolderGroup, Set<string>>();
    const visible = rows.filter(row => {
        if (row.obligation) totals.add(row.currency.currencyCode);
        return !leavesHome(row, groups, listed);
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
    // No hidden row (each account that only holds tokens): the position in the list, as before.
    if (reserved.size === 0) {
        return sorted.flatMap((row, order) => (persisted.has(row.id) ? [{ id: row.id, order }] : []));
    }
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
