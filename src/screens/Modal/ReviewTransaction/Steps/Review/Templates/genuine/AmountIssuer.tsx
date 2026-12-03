/**
 * Who issued an amount: shown under an issued amount in a review (issue 613).
 *
 * A currency code alone does not say which token an amount is: two issuers can both issue "USD", and those are
 * two different tokens. The signed transaction names the issuer of each amount, so the review shows it too:
 * the name that Xaman knows for the address (when there is one) and always the full address.
 *
 * A native amount and an MPT amount have no issuer field: nothing is shown for them.
 */
import React, { PureComponent } from 'react';
import { Text, View } from 'react-native';

import ResolverService from '@services/ResolverService';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

import Localize from '@locale';

import styles from '../styles';

/* Types ==================================================================== */
interface Props {
    issuer?: string;
    testID?: string;
}

interface State {
    // the address the name belongs to: a name is never shown with another address
    resolvedFor?: string;
    name?: string;
}

type IssuedAmount = { currency?: string; issuer?: string; mpt_issuance_id?: string } | undefined;

/* Helpers ==================================================================== */
/**
 * The currency codes (as the review shows them) that these amounts have from more than one issuer.
 * The amounts look the same by their code, but they are different tokens.
 */
export const currencyCodesWithMoreIssuers = (amounts: IssuedAmount[]): string[] => {
    const issuersByCode = new Map<string, Set<string>>();

    for (const amount of amounts) {
        if (!amount || amount.mpt_issuance_id || !amount.currency || !amount.issuer) {
            continue;
        }
        const code = NormalizeCurrencyCode(amount.currency);
        if (!issuersByCode.has(code)) {
            issuersByCode.set(code, new Set());
        }
        issuersByCode.get(code)!.add(amount.issuer);
    }

    return Array.from(issuersByCode.entries())
        .filter(([, issuers]) => issuers.size > 1)
        .map(([code]) => code);
};

/* Component ==================================================================== */
class AmountIssuer extends PureComponent<Props, State> {
    private mounted = false;

    constructor(props: Props) {
        super(props);

        this.state = {
            resolvedFor: undefined,
            name: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;
        this.resolveName();
    }

    componentDidUpdate(prevProps: Props) {
        const { issuer } = this.props;
        if (prevProps.issuer !== issuer) {
            this.resolveName();
        }
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    resolveName = () => {
        const { issuer } = this.props;

        if (!issuer) {
            return;
        }

        ResolverService.getAccountName(issuer)
            .then((resolved) => {
                const { issuer: current } = this.props;
                // the amount changed while the look-up ran: this name is of another address
                if (!this.mounted || current !== issuer) {
                    return;
                }
                this.setState({ resolvedFor: issuer, name: resolved?.name || undefined });
            })
            .catch(() => {
                // no name: the address alone is shown
            });
    };

    render() {
        const { issuer, testID } = this.props;
        const { resolvedFor, name } = this.state;

        if (!issuer) {
            return null;
        }

        const issuerName = resolvedFor === issuer ? name : undefined;

        return (
            <View testID={testID ?? `amount-issuer-${issuer}`} style={styles.amountIssuer}>
                <Text style={styles.amountIssuerLabel}>
                    {Localize.t('global.issuer')}
                    {issuerName ? ': ' : ''}
                    {issuerName ? (
                        <Text testID="amount-issuer-name" style={styles.amountIssuerName}>
                            {issuerName}
                        </Text>
                    ) : null}
                </Text>
                <Text testID="amount-issuer-address" selectable style={styles.amountIssuerAddress}>
                    {issuer}
                </Text>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default AmountIssuer;
