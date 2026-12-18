/**
 * Accounts List Screen
 */

import Realm from 'realm';

import BackendService from '@services/BackendService';

import React, { Component } from 'react';
import { View, Text, Image, ImageBackground } from 'react-native';

import { EventSubscription, Navigation } from 'react-native-navigation';

import Vault from '@common/libs/vault';

import { AppScreens } from '@common/constants';

import NightPrint from '@components/Modules/NightPrint/NightPrint';
import { accountListDetails } from '@common/helpers/accountListDetails';
import { accountListLabel } from '@common/helpers/accountListLabel';
import { Navigator } from '@common/helpers/navigator';
import { Images } from '@common/helpers/images';

import { AccountRepository } from '@store/repositories';
import { AccountModel } from '@store/models';
import { AccessLevels, EncryptionLevels } from '@store/types';

import StyleService from '@services/StyleService';

import { Button, Icon, Header, Spacer } from '@components/General';

import Localize from '@locale';

import { AccountAddViewProps } from '@screens/Account/Add';
import { CipherMigrationViewProps } from '@screens/Account/Migration/CipherMigration';
import { AccountSettingsViewProps } from '@screens/Account/Edit';

import { AppStyles } from '@theme';
import styles from './styles';
import ReorderableAccountList from './ReorderableAccountList';

/* types ==================================================================== */

export interface Props {}

export interface State {
    accounts: Realm.Results<AccountModel>;
    dataSource: AccountModel[];
    reorderEnabled: boolean;
    isMigrationRequired: boolean;
    nativeAccountInfo?: XamanBackend.MultiAddressNativeInfoResponse;
    accountDetails: ReturnType<typeof accountListDetails>;
}

// All of this data is local. Mount the first rows during the push transition so
// they can use the prints prepared by Settings before the screen is visible.
function listData() {
    const accounts = AccountRepository.getAccounts().sorted([['order', false]]);
    const dataSource = Array.from(accounts).filter(account => account?.isValid());
    const latest = Vault.getLatestCipherVersion();
    const isMigrationRequired = dataSource.some(account =>
        [EncryptionLevels.Passcode, EncryptionLevels.Passphrase].includes(account.encryptionLevel) &&
        account.encryptionVersion < latest,
    );
    return {
        accounts,
        dataSource,
        isMigrationRequired,
        accountDetails: accountListDetails(dataSource, AccountRepository.getSignableAccounts()),
    };
}

/* Component ==================================================================== */
class AccountListView extends Component<Props, State> {
    static screenName = AppScreens.Account.List;

    private navigationListener?: EventSubscription;
    private appeared = false;

    static options() {
        return {
            topBar: { visible: false },
            bottomTabs: { visible: false },
        };
    }

    constructor(props: Props) {
        super(props);

        this.state = { ...listData(), reorderEnabled: false };
    }

    componentDidMount() {
        const { dataSource } = this.state;
        this.navigationListener = Navigation.events().bindComponent(this);

        BackendService.getMultiAddressNativeInfo(dataSource.map((a) => a.address)).then((nativeAccountInfo) => {
            this.setState({ nativeAccountInfo });
        });
    }

    componentWillUnmount() {
        if (this.navigationListener) {
            this.navigationListener.remove();
        }
    }

    componentDidAppear() {
        if (this.appeared) this.setState(listData());
        this.appeared = true;
    }

    onItemPress = (account: AccountModel) => {
        const { reorderEnabled, nativeAccountInfo } = this.state;

        if (!account?.isValid()) {
            return;
        }

        if (!reorderEnabled) {
            Navigator.push<AccountSettingsViewProps>(AppScreens.Account.Edit.Settings, {
                account,
                nativeAccountInfo: nativeAccountInfo && nativeAccountInfo?.[account.address],
            });
        }
    };

    onAccountReorder = (data: Array<AccountModel>) => {
        this.setState({
            dataSource: data,
        });

        for (let i = 0; i < data.length; i++) {
            if (data[i].address) {
                AccountRepository.update({
                    address: data[i].address,
                    order: i,
                });
            }
        }
    };

    toggleReorder = () => {
        const { reorderEnabled } = this.state;

        this.setState({
            reorderEnabled: !reorderEnabled,
        });
    };

    itemKeyExtractor = (item: AccountModel, index: number) => {
        return item?.isValid() ? `account-${item.address}` : `account-${index}`;
    };

    renderItem = ({ item }: { item: AccountModel }) => {
        const { reorderEnabled, accountDetails } = this.state;

        if (!item?.isValid()) return null;

        // default full access
        let accessLevelLabel = Localize.t('account.fullAccess');
        let accessLevelIcon = 'IconCornerLeftUp' as Extract<keyof typeof Images, string>;

        const signable = accountDetails?.[item.address]?.isSignable;

        if (!signable) {
            // if master key is disabled then show it in the label
            if (item.flags?.disableMasterKey) {
                accessLevelLabel = `${Localize.t('account.readOnly')} (${Localize.t('account.masterKeyDisabled')}) `;
            } else {
                accessLevelLabel = Localize.t('account.readOnly');
            }

            accessLevelIcon = 'IconLock';
        }

        // promoted by regular key
        if (item.accessLevel === AccessLevels.Readonly && signable) {
            accessLevelIcon = 'IconKey';
        }

        const regularKeyFor = accountDetails?.[item.address]?.isRegularKeyFor;

        if (regularKeyFor) {
            accessLevelLabel = `${Localize.t('account.regularKeyFor')} ${regularKeyFor}`;
            accessLevelIcon = 'IconKey';
        }

        return (
            <View style={styles.rowContainer}>
                <NightPrint address={item.address} variant="settings" />
                <View style={AppStyles.row}>
                    <View style={styles.accountHeading}>
                        <Text style={styles.accountLabel}>
                            {accountListLabel(item)}
                        </Text>
                        <View style={styles.accessLevelContainer}>
                            <View style={styles.trait} testID={`account-trait-access-${item.address}`}>
                                <Icon size={13} name={accessLevelIcon} style={styles.statusIcon} />
                                <Text style={styles.accessLevelLabel}>{accessLevelLabel}</Text>
                            </View>
                            {item.hidden && (
                                <View style={styles.trait} testID={`account-trait-hidden-${item.address}`}>
                                    <Icon size={13} name="IconEyeOff" style={styles.statusIcon} />
                                    <Text style={styles.accessLevelLabel}>{Localize.t('global.hidden')}</Text>
                                </View>
                            )}
                        </View>
                        <Text
                            selectable={!reorderEnabled}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            style={styles.address}
                        >
                            {item.address}
                        </Text>
                    </View>
                    <View style={styles.editContainer}>
                        {reorderEnabled ? (
                            <View style={styles.reorderHandle}>
                                <Icon size={20} name="IconReorderHandle" style={styles.statusIcon} />
                            </View>
                        ) : (
                            <Button
                                roundedMini
                                light
                                allowFontScaling
                                hitSlop={{ top: 7, bottom: 7 }}
                                style={styles.editButton}
                                icon="IconEdit"
                                iconSize={15}
                                iconStyle={styles.statusIcon}
                                textStyle={styles.buttonEditText}
                                label={Localize.t('global.edit')}
                                testID={`account-${item.address}`}
                                onPress={() => {
                                    this.onItemPress(item);
                                }}
                            />
                        )}
                    </View>
                </View>
            </View>
        );
    };

    render() {
        const { accounts, dataSource, reorderEnabled, isMigrationRequired } = this.state;

        return (
            <View testID="accounts-list-screen" style={AppStyles.container}>
                <Header
                    centerComponent={{ text: Localize.t('global.accounts') }}
                    leftComponent={{
                        icon: 'IconChevronLeft',
                        testID: 'back-button',
                        onPress: Navigator.pop,
                    }}
                    rightComponent={
                        accounts.isEmpty()
                            ? {
                                  icon: 'IconPlus',
                                  testID: 'add-account-button',
                                  onPress: () => {
                                      Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
                                  },
                              }
                            : {
                                  icon: reorderEnabled ? 'IconCheck' : 'IconReorder',
                                  iconSize: reorderEnabled ? 26 : 30,
                                  testID: 'reorder-toggle-button',
                                  onPress: this.toggleReorder,
                              }
                    }
                />

                {accounts.isEmpty() ? (
                    <ImageBackground
                        resizeMode="cover"
                        source={StyleService.getImageIfLightModeIfDarkMode(
                            'BackgroundShapesLight',
                            'BackgroundShapes',
                        )}
                        style={[
                            AppStyles.contentContainer,
                            AppStyles.paddingHorizontal,
                            AppStyles.paddingBottom,
                        ]}
                    >
                        <Image
                            style={AppStyles.emptyIcon}
                            source={StyleService.getImage('ImageFirstAccount')}
                        />
                        <Spacer size={10} />
                        <Text style={[AppStyles.emptyText, AppStyles.p]}>
                            {Localize.t('home.emptyAccountAddFirstAccount')}
                        </Text>
                        <Button
                            label={Localize.t('home.addAccount')}
                            icon="IconPlus"
                            iconStyle={AppStyles.imgColorWhite}
                            nonBlock
                            style={[AppStyles.marginBottom]}
                            onPress={() => {
                                Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
                            }}
                        />
                    </ImageBackground>
                ) : (
                    <View style={styles.list}>
                        {isMigrationRequired && !reorderEnabled ? (
                            <View style={styles.rowMigrationContainer}>
                                <Text style={[AppStyles.subtext, AppStyles.bold]}>
                                    {Localize.t('account.newEncryptionMethodAvailable')}
                                </Text>
                                <Spacer />
                                <Text style={AppStyles.subtext}>
                                    {Localize.t('account.checkWhichAccountsNeedBetterEncryption')}
                                </Text>
                                <Spacer size={20} />
                                <Button
                                    testID="update-encryption-button"
                                    label={Localize.t('account.updateEncryption')}
                                    icon="IconChevronRight"
                                    iconPosition="right"
                                    roundedSmall
                                    onPress={() => {
                                        Navigator.push<CipherMigrationViewProps>(
                                            AppScreens.Account.Migration.CipherMigration,
                                            {},
                                        );
                                    }}
                                />
                            </View>
                        ) : null}
                        {reorderEnabled ? (
                            <View style={styles.rowAddContainer}>
                                <View style={AppStyles.paddingHorizontalSml}>
                                    <Text
                                        style={[
                                            AppStyles.subtext,
                                            AppStyles.bold,
                                            AppStyles.textCenterAligned,
                                        ]}
                                    >
                                        {Localize.t('account.tapAndHoldToReorder')}
                                    </Text>
                                </View>
                            </View>
                        ) : (
                            !isMigrationRequired && (
                                <View style={styles.rowAddContainer}>
                                    <Button
                                        testID="add-account-button"
                                        label={Localize.t('home.addAccount')}
                                        icon="IconPlus"
                                        roundedSmall
                                        style={styles.addButton}
                                        allowFontScaling
                                        onPress={() => {
                                            Navigator.push<AccountAddViewProps>(AppScreens.Account.Add, {});
                                        }}
                                    />
                                </View>
                            )
                        )}

                        <ReorderableAccountList
                            data={dataSource.filter(item => item?.isValid())}
                            sortable={reorderEnabled}
                            keyExtractor={(item) => item.address}
                            renderItem={(item) => this.renderItem({ item })}
                            onPress={this.onItemPress}
                            onReorder={this.onAccountReorder}
                        />
                    </View>
                )}
            </View>
        );
    }
}

/* Export Component ==================================================================== */
export default AccountListView;
