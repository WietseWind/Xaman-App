/**
 * The accounts that a Tangem card is the back-up card of.
 *
 * A back-up card is the regular key of the account it backs up: the account of an original card, or an account
 * with its own key in the app (issue 884). So a card is the back-up card of every such account in the app whose
 * regular key is the address of that card. Only accounts that are in the app on this device can be found this way.
 */
type Candidate = {
    address?: string | null;
    regularKey?: string | null;
    type?: string | null;
    accessLevel?: string | null;
};

const TANGEM_TYPE = 'Tangem';
const REGULAR_TYPE = 'Regular';
const FULL_ACCESS = 'Full';

export const accountsBackedUpBy = <T extends Candidate>(
    card: { address?: string | null } | undefined,
    accounts: Iterable<T> | ArrayLike<T> | undefined | null,
): T[] => {
    const address = card?.address;
    if (!address || !accounts) {
        return [];
    }
    return Array.from(accounts).filter(
        (account) =>
            !!account &&
            (account.type === TANGEM_TYPE ||
                (account.type === REGULAR_TYPE && account.accessLevel === FULL_ACCESS)) &&
            account.regularKey === address &&
            account.address !== address,
    );
};
