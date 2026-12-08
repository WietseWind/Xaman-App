/**
 * The token of a review as a block: its icon, its currency code and its name (issue 804).
 *
 * The code is from the transaction and shows at once. The icon and the name are what Xaman knows for this
 * code of this issuer: first from the tokens the app has already, else from the token list of the backend.
 * A token that Xaman does not know shows the code and the icon for an unknown token. The name is never shown
 * in place of the code: the code is what the transaction has.
 */
import React, { PureComponent } from 'react';
import { InteractionManager, Text, View } from 'react-native';

import BackendService from '@services/BackendService';
import StyleService from '@services/StyleService';

import CurrencyRepository from '@store/repositories/currency';

import { NormalizeCurrencyCode } from '@common/utils/monetary';

import { Avatar } from '@components/General';

import styles from '../styles';

/* Types ==================================================================== */
interface Props {
    issuer: string;
    currency: string;
}

interface State {
    name?: string;
    avatar?: string;
}

/* Component ==================================================================== */
class TokenDetails extends PureComponent<Props, State> {
    private mounted = false;

    constructor(props: Props) {
        super(props);

        this.state = { name: undefined, avatar: undefined };
    }

    componentDidMount() {
        this.mounted = true;
        InteractionManager.runAfterInteractions(this.loadDetails);
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    // what the app has for this token already (a token of one of the accounts, or a token it showed before)
    fromStore = (): State | undefined => {
        const { issuer, currency } = this.props;
        try {
            const known = CurrencyRepository.findOne({ issuer, currencyCode: currency });
            if (known?.name || known?.avatarUrl) {
                return { name: known.name || undefined, avatar: known.avatarUrl || undefined };
            }
        } catch {
            // no answer from the store: ask the backend
        }
        return undefined;
    };

    // the token list of the backend, for this issuer. Only the entry with this code AND this issuer counts.
    fromBackend = async (): Promise<State | undefined> => {
        const { issuer, currency } = this.props;
        try {
            const { details } = await BackendService.getCuratedIOUs({ issuer });
            for (const party of Object.values(details ?? {})) {
                for (const [code, token] of Object.entries(party?.currencies ?? {})) {
                    if (token?.issuer === issuer && (code === currency || token?.currency === currency)) {
                        return { name: token.name || undefined, avatar: token.avatar || undefined };
                    }
                }
            }
        } catch {
            // no details: the code and the icon for an unknown token stay
        }
        return undefined;
    };

    loadDetails = async () => {
        const { issuer, currency } = this.props;

        if (!issuer || !currency) {
            return;
        }

        const found = this.fromStore() ?? (await this.fromBackend());

        if (found && this.mounted) {
            this.setState(found);
        }
    };

    render() {
        const { issuer, currency } = this.props;
        const { name, avatar } = this.state;

        const code = NormalizeCurrencyCode(currency);

        return (
            <View testID={`token-details-${issuer}-${currency}`} style={styles.tokenDetails}>
                <Avatar source={avatar ? { uri: avatar } : StyleService.getImage('ImageUnknownTrustLine')} border />
                <View style={styles.tokenDetailsText}>
                    {/* the code is what the transaction has: it is never cut, a long one goes on the next line */}
                    <Text testID="token-details-code" style={styles.tokenDetailsCode}>
                        {code}
                    </Text>
                    {!!name && name !== code && (
                        <Text testID="token-details-name" numberOfLines={1} style={styles.tokenDetailsName}>
                            {name}
                        </Text>
                    )}
                </View>
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default TokenDetails;
