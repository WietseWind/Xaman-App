import React from 'react';
import { View } from 'react-native';

import { BaseTransaction } from '@common/libs/ledger/transactions/common';
import { otherNodeDetailsText } from '@common/libs/ledger/utils/signedAsShown';
import { InfoMessage } from '@components/General';
import { AppStyles } from '@theme';

/**
 * At the top of the review: the node gives other network details than the built-in table has for a name
 * that this request uses (issue 627). The names only. The user confirms the same text before the signature.
 * A warning (the orange block), not the red block: red is for a danger that is there now.
 */
const NodeDetailsWarning = ({ transaction }: { transaction?: BaseTransaction }) => {
    const names = transaction?.namesWithOtherNodeDetails?.() ?? [];
    if (!names.length) return null;
    return (
        <View testID="node-details-warning" style={[AppStyles.paddingHorizontalSml, AppStyles.marginTopSml]}>
            <InfoMessage type="warning" label={otherNodeDetailsText(names)} />
        </View>
    );
};

export default NodeDetailsWarning;
