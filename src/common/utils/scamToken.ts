/**
 * A token of an issuer that Xaman has on its list of scam accounts (issue 894).
 *
 * The token list of the backend says so in its answer for an issuer: one entry of `details` has
 * `blacklisted: true`. Such an entry has the scam icon of Xaman as its picture. The app then shows each token
 * of that issuer with that icon and with " (SCAM)" after its name, and never sees such a token as a vetted one.
 *
 * The app keeps no flag of its own for this: it stores the name and the icon that it shows, as for each other
 * token, and the next read of the token list writes the normal values again when the issuer is no longer on
 * the list. So there is no new field in the data store.
 */
import { NormalizeCurrencyCode } from '@common/utils/monetary';

// after the shown name of a token of a flagged issuer. A fixed text: it is the same in each language.
export const SCAM_SUFFIX = ' (SCAM)';

// the scam icon of Xaman, for an answer that flags the issuer and names no picture
export const SCAM_ICON_URL = 'https://cdn.xaman.app/currencies-tokens/SCAM.png';

type Details = Record<string, { blacklisted?: unknown; avatar?: unknown } | null | undefined> | null | undefined;

// the entry of the answer that flags the issuer
const flaggedParty = (details: Details) => {
    if (!details || typeof details !== 'object') {
        return undefined;
    }
    return Object.values(details).find((party) => party?.blacklisted === true) ?? undefined;
};

/**
 * Is the issuer of this answer flagged? The answer is the one for one issuer: any entry with
 * `blacklisted: true` flags it. An answer without the key (an older backend, a normal issuer) does not.
 */
export const isBlacklistedIssuerAnswer = (details: Details): boolean => !!flaggedParty(details);

/** The scam icon for a flagged answer: the picture of the entry that flags the issuer, else the fixed one. */
export const scamIconOf = (details: Details): string => {
    const avatar = flaggedParty(details)?.avatar;
    return typeof avatar === 'string' && /^https:\/\//.test(avatar) ? avatar : SCAM_ICON_URL;
};

/** A name with the suffix, one time. */
export const withScamSuffix = (name: string): string => {
    const base = name.trim();
    if (!base) {
        return SCAM_SUFFIX.trim();
    }
    return base.endsWith(SCAM_SUFFIX) ? base : `${base}${SCAM_SUFFIX}`;
};

/**
 * The shown name of a token of a flagged issuer: the name of the token list, else the currency code as the app
 * shows it, with the suffix one time.
 */
export const scamTokenName = (listName: unknown, currencyCode: string): string =>
    withScamSuffix(typeof listName === 'string' && listName.trim() ? listName : NormalizeCurrencyCode(currencyCode));

/** A name without the suffix (to compare a name with the code). */
export const withoutScamSuffix = (name: string): string =>
    (name.endsWith(SCAM_SUFFIX) ? name.slice(0, -SCAM_SUFFIX.length) : name);
