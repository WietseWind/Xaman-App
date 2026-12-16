import React, { Component } from 'react';
import { FlatList, Text, View } from 'react-native';

import { AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';
import { Navigator } from '@common/helpers/navigator';
import { NormalizeCurrencyCode } from '@common/utils/monetary';
import { issuerLineBlocksTransfers } from '@common/utils/trustLineSide';
import { ActionPanel, Avatar, Button, SegmentButtons, TouchableDebounce } from '@components/General';
import { holderRows } from '@components/Modules/AssetsList/Tokens/holderRows';
import AccountService from '@services/AccountService';
import StyleService from '@services/StyleService';
import type { AccountModel, NetworkModel, TrustLineModel } from '@store/models';
import { AppFonts, AppStyles, AppSizes } from '@theme';
import Localize from '@locale';

export interface TokenHoldersProps {
    title: string;
    account: AccountModel;
    network?: NetworkModel;
    currency: string;
    discreetMode: boolean;
    onSend?: (address: string) => void;
    onManage?: (token: TrustLineModel) => void;
}

const styles = StyleService.create({
    // ActionPanel already pads for the safe area, but extends 40 points below its resting edge.
    filters: { flexShrink: 0 },
    listContent: { paddingBottom: 40 + AppSizes.paddingSml },
    row: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
    details: {
        flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
        marginLeft: 8, columnGap: 8, rowGap: 3, paddingVertical: 8,
    },
    address: {
        fontFamily: AppFonts.base.familyMono, fontSize: AppFonts.small.size,
        color: '$textPrimary', writingDirection: 'ltr',
    },
    recipient: { marginTop: 16, textAlign: 'center', fontSize: AppFonts.subtext.size },
    balance: {
        fontFamily: AppFonts.base.familyMonoBold, fontSize: AppFonts.subtext.size,
        color: '$textPrimary', marginLeft: 'auto', textAlign: 'right', writingDirection: 'ltr',
    },
    settings: { paddingHorizontal: 8, marginLeft: 6 },
});

export default class TokenHolders extends Component<TokenHoldersProps, { withBalance: boolean }> {
    static screenName = AppScreens.Overlay.TokenHolders;
    private panel = React.createRef<ActionPanel>();
    private afterClose?: () => void;

    constructor(props: TokenHoldersProps) {
        super(props);
        this.state = { withBalance: false };
    }

    componentDidMount() {
        AccountService.on('issuerHoldersUpdated', this.updateHolders);
    }

    componentWillUnmount() {
        AccountService.off('issuerHoldersUpdated', this.updateHolders);
    }

    updateHolders = (address: string) => {
        const { account, network, currency } = this.props;
        if (!account.isValid() || address !== account.address ||
            !AccountService.getIssuerHolders(address, network)?.get(currency)?.lines.length) this.close();
        else this.forceUpdate();
    };

    close = () => this.panel.current?.slideDown();

    dismiss = async () => {
        await Navigator.dismissOverlay(AppScreens.Overlay.TokenHolders);
        this.afterClose?.();
    };

    confirmSend = (address: string) => {
        const { title, currency, onSend } = this.props;
        if (!onSend) return;
        const code = NormalizeCurrencyCode(currency);
        const token = code === title ? title : `${title} (${code})`;
        Navigator.showAlertModal({
            testID: 'holder-send-alert',
            type: 'info',
            title: Localize.t('global.send'),
            text: Localize.t('asset.issueToHolder', { token }),
            textDetail: <Text style={[styles.address, styles.recipient]}>{address}</Text>,
            dismissOnBackdropPress: true,
            buttons: [
                { text: Localize.t('global.cancel'), light: true, testID: 'holder-cancel' },
                {
                    text: Localize.t('global.send'),
                    testID: 'holder-send',
                    onPress: () => {
                        this.afterClose = () => onSend(address);
                        this.close();
                    },
                },
            ],
        });
    };

    renderHolder = ({ item }: { item: TrustLineModel }) => {
        if (!item.isValid()) return null;
        const { discreetMode, onSend, onManage } = this.props;
        const { issuer: address, id } = item.currency;
        return (
            <View style={styles.row}>
                <TouchableDebounce
                    testID={id}
                    style={[AppStyles.flex1, styles.row]}
                    disabled={!onSend}
                    accessibilityRole={onSend ? 'button' : 'text'}
                    onPress={() => this.confirmSend(address)}
                >
                    <Avatar size={22} source={{ uri: `${WebLinks.AvatarURL}/${address}_180_50.png` }} />
                    <View style={styles.details}>
                        <Text style={styles.address}>{address}</Text>
                        <Text
                            style={[styles.balance, discreetMode && AppStyles.colorGrey]}
                            accessibilityLabel={discreetMode ? Localize.t('accessibility.amountHidden') : undefined}
                        >
                            {discreetMode ? '••••••••' : Localize.formatNumber(item.balance, 0, false)}
                        </Text>
                    </View>
                </TouchableDebounce>
                {/* Keep Unfreeze and Fix reachable on the lines where the issuer can use them. */}
                {onManage && (item.freeze || issuerLineBlocksTransfers(item)) && (
                    <Button
                        testID={`holder-settings-${id}`}
                        accessibilityLabel={`${Localize.t('global.settings')} · ${address}`}
                        icon="IconSettings"
                        iconSize={16}
                        light
                        roundedSmall
                        style={styles.settings}
                        onPress={() => {
                            this.afterClose = () => { if (item.isValid()) onManage(item); };
                            this.close();
                        }}
                    />
                )}
            </View>
        );
    };

    render() {
        const { account, network, currency, title } = this.props;
        const { withBalance } = this.state;
        const group = account.isValid() && AccountService.getIssuerHolders(account.address, network)?.get(currency);
        const holders = group ? holderRows(group, account.lines ?? [], account.address) : [];
        const visible = withBalance ? holders.filter(row => row.isValid() && Number(row.balance) !== 0) : holders;
        return (
            <ActionPanel
                ref={this.panel}
                testID="token-holders-overlay"
                onSlideDown={this.dismiss}
                height={AppSizes.heightPercentageToDP(75)}
            >
                <View style={[AppStyles.row, AppStyles.centerAligned]}>
                    <Text
                        testID={`holder-count-${holders.length}`}
                        accessibilityRole="header"
                        style={[AppStyles.flex1, AppStyles.h5]}
                    >
                        {Localize.t('asset.holders')} · {title}
                    </Text>
                    <Button
                        testID="holders-close" roundedSmall light onPress={this.close}
                        label={Localize.t('global.close')}
                    />
                </View>
                <SegmentButtons
                    containerStyle={styles.filters}
                    buttons={[
                        { label: Localize.t('asset.showAllHolders'), value: 'all', testID: 'holders-all' },
                        { label: Localize.t('asset.onlyWithBalance'), value: 'balance', testID: 'holders-balance' },
                    ]}
                    activeButton={withBalance ? 'balance' : 'all'}
                    onItemPress={({ value }) => this.setState({ withBalance: value === 'balance' })}
                />
                <FlatList
                    testID="token-holders-list"
                    contentContainerStyle={styles.listContent}
                    data={visible}
                    keyExtractor={row => row.id}
                    renderItem={this.renderHolder}
                    ListEmptyComponent={(
                        <Text style={[AppStyles.p, AppStyles.colorGrey]}>{Localize.t('global.noResultFound')}</Text>
                    )}
                />
            </ActionPanel>
        );
    }
}
