/**
 * Which hosts still receive the xApp one-time token in the User-Agent.
 *
 * Android (XamanOttScope.java) and iOS (XamanOttSchemeHandler.m) implement
 * this same policy. Change all three together.
 *
 * Own hosts (the sandbox and the detect redirect) always keep the token.
 * The first document on any other host becomes the xApp site. Every later
 * request to that domain and its subdomains keeps the token, including
 * reloads and navigations to other pages. Direct redirects of that first
 * document are part of the same allowance. Every other domain has it removed.
 *
 * The scope starts again only when the app sets another token (setToken): a
 * new launch. An address that a page loads never starts it again.
 * A document that can become the xApp site is a main document, or a frame
 * document when the top document is on an own host (our page shows the xApp
 * in a frame). A frame inside another site never becomes it. Android counts
 * main documents only: its frames use the token-free transport.
 * Android attaches it through its scoped bodyless transport; body-bearing requests
 * and native fallbacks use a token-free Chromium user agent.
 */

// Snapshot includes ICANN/private rules, wildcards and exceptions (MPL-2.0).
import publicSuffixes from './publicSuffixRules.json';

export const XAPP_OTT_OWN_SUFFIXES = ['xaman.app', 'xumm.app', 'xrpl-labs.com'] as const;

const suffixRules = new Set(publicSuffixes.rules);

const OTT_PATTERN = /\s*\(ott:[^)]*\)/g;

export type OttObservation = {
    host: string | null;
    /** A document that may become the xApp site: see xappDocumentMayPin. */
    document: boolean;
    redirect: boolean;
};

export type XappDocumentKind = 'main' | 'frame' | 'unknown';

export function normalizeHost(host: string | null | undefined): string | null {
    if (!host) {
        return null;
    }
    let value = host.trim().toLowerCase();
    if (value.endsWith('.')) {
        value = value.slice(0, -1);
    }
    const colon = value.lastIndexOf(':');
    if (colon > -1 && value.indexOf(':') === colon && /^\d+$/.test(value.slice(colon + 1))) {
        value = value.slice(0, colon);
    }
    return value || null;
}

export function isOwnXappHost(host: string | null | undefined): boolean {
    const normalized = normalizeHost(host);
    if (!normalized) {
        return false;
    }
    return XAPP_OTT_OWN_SUFFIXES.some((suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`));
}

/**
 * Which document may become the xApp site. A frame document counts only when
 * the top document is on an own host. A document of unknown kind never counts.
 */
export function xappDocumentMayPin(kind: XappDocumentKind, topHost?: string | null): boolean {
    if (kind === 'main') {
        return true;
    }
    return kind === 'frame' && isOwnXappHost(topHost);
}

function isIpHost(host: string): boolean {
    return host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

/** Registrable site: example.com, example.co.uk, or tenant.github.io. */
export function xappSiteRoot(host: string | null | undefined): string | null {
    const normalized = normalizeHost(host);
    if (!normalized) {
        return null;
    }
    if (isIpHost(normalized) || !normalized.includes('.')) {
        return normalized;
    }
    const labels = normalized.split('.');
    let suffixLength = 1;
    for (let i = 0; i < labels.length; i += 1) {
        const candidate = labels.slice(i).join('.');
        if (suffixRules.has(`!${candidate}`)) {
            suffixLength = labels.length - i - 1;
            break;
        }
        if (suffixRules.has(candidate)) suffixLength = Math.max(suffixLength, labels.length - i);
        if (i > 0 && suffixRules.has(`*.${candidate}`)) {
            suffixLength = Math.max(suffixLength, labels.length - i + 1);
        }
    }
    return labels.slice(-Math.min(labels.length, suffixLength + 1)).join('.');
}

export function sameXappSite(host: string | null | undefined, allowedHost: string | null | undefined): boolean {
    const left = xappSiteRoot(host);
    const right = xappSiteRoot(allowedHost);
    return !!left && left === right;
}

export function stripOttUserAgent(userAgent: string | null | undefined): string {
    if (!userAgent) {
        return '';
    }
    return userAgent.replace(OTT_PATTERN, '');
}

export class XappOttScope {
    pinnedHost: string | null = null;

    readonly allowedHosts = new Set<string>();

    chainOpen = false;

    expectingRedirect = false;

    private token: string | null = null;

    /** The app set the token-bearing User-Agent. Another value is a new launch: start again. */
    setToken(userAgent: string | null | undefined): void {
        const next = userAgent ?? null;
        if (next === this.token) {
            return;
        }
        this.token = next;
        this.reset();
    }

    reset(): void {
        this.pinnedHost = null;
        this.allowedHosts.clear();
        this.chainOpen = false;
        this.expectingRedirect = false;
    }

    keeps(host: string | null | undefined): boolean {
        const normalized = normalizeHost(host);
        if (!normalized) {
            return true;
        }
        return isOwnXappHost(normalized) || this.matchesAllowed(normalized);
    }

    private matchesAllowed(host: string): boolean {
        for (const allowed of this.allowedHosts) {
            if (sameXappSite(host, allowed)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Same-task redirect (iOS scheme handler). The next request is not a new
     * observation, so the target host is recorded here. The target becomes part
     * of the xApp site only as the first site (nothing kept yet, from an own
     * host) or while the chain of the first document is open. Later redirects
     * add nothing.
     */
    noteRedirect(fromHost: string | null | undefined, toHost: string | null | undefined, document: boolean): void {
        if (!document) {
            return;
        }
        const to = normalizeHost(toHost);
        if (!to || isOwnXappHost(to)) {
            return;
        }
        const from = normalizeHost(fromHost);
        const first = this.pinnedHost == null && this.allowedHosts.size === 0 && !!from && isOwnXappHost(from);
        if (!first && !this.chainOpen) {
            return;
        }
        this.allowedHosts.add(to);
        this.pinnedHost = to;
        this.chainOpen = true;
        this.expectingRedirect = true;
    }

    noteDocumentStatus(status: number): void {
        if (status >= 300 && status < 400) {
            this.expectingRedirect = true;
            return;
        }
        this.chainOpen = false;
        this.expectingRedirect = false;
    }

    /** True when this request must still carry the token. */
    observe(input: OttObservation): boolean {
        const host = normalizeHost(input.host);
        if (!host) {
            return true;
        }

        if (isOwnXappHost(host)) {
            return true;
        }

        if (this.matchesAllowed(host)) {
            // A subresource from the xApp host means that document has started.
            if (!input.document && this.chainOpen && !this.expectingRedirect) {
                this.chainOpen = false;
            }
            return true;
        }

        if (input.document) {
            const first = this.pinnedHost == null && this.allowedHosts.size === 0;
            const follow = this.chainOpen && (input.redirect || this.expectingRedirect);
            if (first || follow) {
                this.allowedHosts.add(host);
                this.pinnedHost = host;
                this.chainOpen = true;
                this.expectingRedirect = false;
                return true;
            }
            return false;
        }

        return false;
    }
}
