import type { AccountLinesTrustline } from '@common/libs/ledger/types/methods';
import { trustLineSide, ambiguousPeer } from './trustLineSide';

export { ambiguousPeer };

export const HOLDER_LIST_LIMIT = 100;

export type HolderGroup = { count: number; hasNoRipple?: boolean; lines: AccountLinesTrustline[] };
export type IssuerHolders = Map<string, HolderGroup>;

// The reserve filter used to store an account's own settings excludes ordinary peer-owned lines.
// Index the same ledger pages before that filter. Once the list closes, retain only the count.
export function addIssuerHolder(index: IssuerHolders, line: AccountLinesTrustline, defaultRipple?: boolean) {
    if (line.currency.startsWith('03') || trustLineSide(line) !== 'issuer' || ambiguousPeer(line, defaultRipple)) {
        return;
    }
    let group = index.get(line.currency);
    if (!group) {
        group = { count: 0, lines: [] };
        index.set(line.currency, group);
    }
    group.count++;
    if (line.no_ripple) group.hasNoRipple = true;
    if (group.count < HOLDER_LIST_LIMIT) group.lines.push(line);
    if (group.count === HOLDER_LIST_LIMIT) group.lines = [];
}
