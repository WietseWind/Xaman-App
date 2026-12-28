import React, { Component } from 'react';
import {
    BackHandler,
    Dimensions,
    Image,
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    Platform,
    SafeAreaView,
    ScrollView,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { get } from 'lodash';
import BigNumber from 'bignumber.js';
import { Navigation } from 'react-native-navigation';
import NetworkService from '@services/NetworkService';
import AppService, { AppStateStatus } from '@services/AppService';
import NavigationService from '@services/NavigationService';
import StyleService from '@services/StyleService';
import LoggerService from '@services/LoggerService';
import { AccountModel } from '@store/models';
import { AccountTypes } from '@store/types';
import { AccountRepository } from '@store/repositories';
import { AppScreens } from '@common/constants';
import { TangemBackupFlow, BackupState } from '@common/libs/tangemBackup/flow';
import { nativeBackupDependencies } from '@common/libs/tangemBackup/native';
import {
    backupCardSerial,
    savedBackupCard,
    TangemBackupAccount,
    TangemBackupErrorCode,
} from '@common/utils/tangemBackup';
import { registerTangemIdentifyExit } from '@common/utils/tangemIdentifyNavigation';
import { accountListLabel } from '@common/helpers/accountListLabel';
import { Navigator } from '@common/helpers/navigator';
import { Button } from '@components/General/Button';
import { Footer } from '@components/General/Footer';
import { Header } from '@components/General/Header';
import { Icon } from '@components/General/Icon';
import { InfoMessage } from '@components/General/InfoMessage';
import { LoadingIndicator } from '@components/General/LoadingIndicator';
import { Spacer } from '@components/General/Spacer';
import Localize from '@locale';
import AppSizes from '@theme/sizes';
import styles from './styles';

export interface Props {
    account: AccountModel;
    componentId?: string;
    removeKey?: string;
}
interface State extends BackupState {
    androidBottomInset: number;
    moreBelow: boolean;
}

const errorKey = (error: TangemBackupErrorCode) => {
    if (['sourceUnavailable', 'cardChanged', 'softwareAccount', 'invalidCard'].includes(error)) {
        return 'invalidCard';
    }
    if (['contextChanged', 'accountChanged'].includes(error)) return 'contextChanged';
    if (['unavailable', 'failed', 'expired'].includes(error)) return 'retry';
    return error;
};
// the text of an error: the node of the network gives details that do not match (no signature on that node)
const errorText = (error: TangemBackupErrorCode) =>
    error === 'nodeDefinitions'
        ? Localize.t('payload.nodeDefinitionsRejected')
        : Localize.t(`tangemBackup.${errorKey(error)}`);

class BackupTangemCardView extends Component<Props, State> {
    static screenName = AppScreens.Account.Edit.BackupTangemCard;
    static QUIET_AFTER_CARD_MS = 700;
    static options() {
        return {
            bottomTabs: { visible: false },
            popGesture: false,
            layout: { componentBackgroundColor: styles.container.backgroundColor },
            navigationBar: { backgroundColor: styles.container.backgroundColor },
        };
    }
    private mounted = false;
    private interrupted = false;
    private exiting = false;
    private exitPromise?: Promise<void>;
    private statusTimer?: ReturnType<typeof setTimeout>;
    private statusChecks = 0;
    private disposers: (() => void)[] = [];
    readonly flow: TangemBackupFlow;
    private readonly scroll = React.createRef<ScrollView>();
    private viewportHeight = 0;
    private contentHeight = 0;
    private scrollOffset = 0;
    // Touches count again from this moment. The NFC prompt of the Tangem SDK covers the lower half
    // of the screen; a tap that was meant for it, just after it closed, must not land on a button.
    private quietUntil = 0;
    // The account is not a card: it has its own key in the app, and signs the change with it (issue 884).
    private readonly ownKey: boolean;
    private readonly networkName: string;
    private warningOpen = false;

    constructor(props: Props) {
        super(props);
        this.ownKey = props.account.type !== AccountTypes.Tangem;
        this.networkName = NetworkService.getNetwork()?.name ?? '';
        const source = {
            address: props.account.address,
            label: props.account.label,
            card: this.ownKey ? {} : JSON.parse(JSON.stringify(savedBackupCard(props.account) || {})),
        };
        this.flow = new TangemBackupFlow(
            source,
            nativeBackupDependencies(
                props.account,
                () => this.mounted && !this.interrupted && !this.exiting,
                this.ownKey,
            ),
            (state) => {
                if (this.mounted && !this.exiting) this.setState(state);
            },
            props.removeKey,
            this.ownKey,
        );
        this.state = { ...this.flow.state, androidBottomInset: 0, moreBelow: false };
    }
    componentDidMount() {
        this.mounted = true;
        this.disposers.push(registerTangemIdentifyExit(this.requestExit));
        NetworkService.on('networkChange', this.interrupt);
        NavigationService.on('setRoot', this.interrupt);
        const commands = Navigation.events().registerCommandListener((name, params) => {
            if (
                name === 'setRoot' ||
                (name === 'showOverlay' &&
                    [
                        get(params, 'layout.id'),
                        get(params, 'layout.data.name'),
                        get(params, 'layout.component.id'),
                        get(params, 'layout.component.name'),
                    ].includes(AppScreens.Overlay.Lock))
            ) {
                this.interrupt();
            }
        });
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            const { busy, step } = this.state;
            // during a card operation the back key belongs to the NFC prompt
            if (busy && step !== 'checking') return true;
            if (this.canStepBack()) this.flow.back();
            else this.leave();
            return true;
        });
        this.disposers.push(
            () => commands.remove(),
            () => back.remove(),
        );
        const { removeKey } = this.props;
        if (removeKey) this.flow.start();
    }
    componentDidUpdate(_props: Props, previous: State) {
        const { step, busy, error } = this.state;
        if (previous.step !== step) {
            this.scrollOffset = 0;
            this.scroll.current?.scrollTo({ y: 0, animated: false });
            this.updateOverflow();
        }
        if (previous.step !== 'checking' && step === 'checking') this.statusChecks = 0;
        if (previous.busy && !busy) this.quietUntil = Date.now() + BackupTangemCardView.QUIET_AFTER_CARD_MS;
        if (previous.busy && !busy && error && !this.isConfirming() && !this.exiting) {
            this.showStepError();
        }
        if (step !== 'checking' || busy || this.exiting) {
            if (this.statusTimer) clearTimeout(this.statusTimer);
            this.statusTimer = undefined;
        } else if (!this.statusTimer && this.statusChecks < 30) {
            this.statusTimer = setTimeout(() => {
                this.statusTimer = undefined;
                if (!this.mounted || this.exiting || this.interrupted) return;
                this.statusChecks += 1;
                if (AppService.currentAppState === AppStateStatus.Active) this.flow.checkStatus();
                else this.forceUpdate();
            }, 2500);
        }
    }
    componentWillUnmount() {
        this.mounted = false;
        this.interrupted = true;
        if (this.statusTimer) clearTimeout(this.statusTimer);
        NetworkService.off('networkChange', this.interrupt);
        NavigationService.off('setRoot', this.interrupt);
        this.disposers.forEach((dispose) => dispose());
        this.flow.exit();
    }
    interrupt = () => {
        this.interrupted = true;
        this.leave();
    };
    requestExit = (): Promise<void> => {
        if (this.exitPromise) return this.exitPromise;
        this.exiting = true;
        if (this.statusTimer) clearTimeout(this.statusTimer);
        this.statusTimer = undefined;
        this.exitPromise = (async () => {
            await this.flow.exit();
            const { componentId } = this.props;
            if (this.mounted) await Navigation.pop(componentId || BackupTangemCardView.screenName);
        })().catch((error) => {
            this.exitPromise = undefined;
            throw error;
        });
        return this.exitPromise;
    };
    leave = () => {
        this.requestExit().catch((error) => LoggerService.recordError('Unable to close Tangem back-up', error));
    };
    /** A press counts when no card operation runs and the NFC prompt did not close a moment ago. */
    private pressed = (action?: () => unknown) => () => {
        const { busy, step } = this.state;
        if ((busy && step !== 'checking') || Date.now() < this.quietUntil) return;
        action?.();
    };
    /** One step back inside the flow exists (the review, and the summary before it). */
    canStepBack = () => {
        const { step, error } = this.state;
        const { removeKey } = this.props;
        const terminal = error === 'contextChanged' || error === 'accountChanged' || error === 'masterDisabled';
        return !removeKey && ['ready', 'review'].includes(step) && !terminal;
    };
    onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (Platform.OS !== 'android') return;
        const excluded = Math.max(0, Dimensions.get('screen').height - layout.height);
        const bottom = Math.max(0, AppSizes.safeAreaBottomInset - excluded);
        const { androidBottomInset } = this.state;
        if (bottom !== androidBottomInset) this.setState({ androidBottomInset: bottom });
    };
    updateOverflow = () => {
        const moreBelow = this.contentHeight - this.viewportHeight - this.scrollOffset > 8;
        const { moreBelow: previous } = this.state;
        if (this.mounted && moreBelow !== previous) this.setState({ moreBelow });
    };
    onScrollLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        this.viewportHeight = layout.height;
        this.updateOverflow();
    };
    onContentSizeChange = (_width: number, height: number) => {
        this.contentHeight = height;
        this.updateOverflow();
    };
    onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
        this.scrollOffset = nativeEvent.contentOffset.y;
        this.updateOverflow();
    };
    showMore = () => {
        this.scroll.current?.scrollTo({
            y: Math.min(this.contentHeight - this.viewportHeight, this.scrollOffset + this.viewportHeight * 0.75),
            animated: true,
        });
    };
    isConfirming = () => {
        const { step, busy, error } = this.state;
        return (
            step === 'checking' &&
            (busy || this.statusChecks < 30) &&
            !['contextChanged', 'accountChanged', 'masterDisabled'].includes(error || '')
        );
    };
    retryConfirmation = () => {
        this.statusChecks = 0;
        this.flow.checkStatus();
    };
    /**
     * The own key variant: the user confirms what the card does and does not do, before the first scan. A
     * warning with a confirmation, not a refusal.
     */
    confirmOwnKeyStart = () => {
        if (this.warningOpen) return;
        this.warningOpen = true;
        let confirmed = false;
        Navigator.showAlertModal({
            testID: 'backup-own-key-warning',
            type: 'warning',
            title: Localize.t('global.pleaseNote'),
            text: Localize.t('tangemBackup.keyWarning'),
            buttons: [
                { text: Localize.t('global.cancel'), testID: 'backup-own-key-cancel', type: 'dismiss', light: true },
                {
                    text: Localize.t('global.IUnderstand'),
                    testID: 'backup-own-key-confirm',
                    type: 'continue',
                    onPress: () => {
                        if (confirmed || !this.mounted || this.exiting || this.interrupted) return;
                        confirmed = true;
                        this.flow.start();
                    },
                },
            ],
            onDismissed: () => {
                this.warningOpen = false;
            },
        }).catch((failure) => {
            this.warningOpen = false;
            LoggerService.recordError('Unable to show Tangem back-up warning', failure);
        });
    };
    showStepError = () => {
        const { error } = this.state;
        // the user closed the signing overlay of the app: nothing to tell
        if (!error || error === 'dismissed') return;
        const name = this.flow.source.label?.trim();
        const ownKeyText: Partial<Record<TangemBackupErrorCode, string>> = {
            notActivated: 'tangemBackup.keyNotActivated',
            masterDisabled: 'tangemBackup.keyMasterDisabled',
            insufficientFee: 'tangemBackup.keyInsufficientFee',
        };
        const message =
            error === 'wrongSource'
                ? name
                    ? Localize.t('tangemBackup.wrongSource', { name })
                    : Localize.t('tangemBackup.sourceTitle')
                : error === 'cardNotRead'
                  ? Localize.t('account.tangemCardNotReadExplain')
                  : this.ownKey && ownKeyText[error]
                    ? Localize.t(ownKeyText[error]!)
                    : errorText(error);
        const warning = ['cancelled', 'feeChanged'].includes(error);
        Navigator.showAlertModal({
            testID: 'backup-error-alert',
            type: warning ? 'warning' : 'error',
            title: Localize.t(
                error === 'wrongSource'
                    ? 'account.tangemDifferentCard'
                    : error === 'cardNotRead'
                      ? 'account.tangemCardNotRead'
                      : warning
                        ? 'global.warning'
                        : 'global.error',
            ),
            text: message,
            buttons: [{ text: Localize.t('global.ok'), testID: 'backup-error-ok' }],
        }).catch((failure) => LoggerService.recordError('Unable to show Tangem back-up alert', failure));
    };
    renderCard = (account: TangemBackupAccount, heading: string, serial?: string, chip?: string) => (
        <View
            testID={account.address === this.flow.source.address ? 'backup-source-card' : 'backup-destination-card'}
            style={styles.accountSection}
        >
            <Text style={[styles.sectionLabel, styles.centeredSectionLabel]}>{heading}</Text>
            <Spacer size={6} />
            <View style={[styles.accountCard, styles.compactCard]}>
                <View style={styles.cardHeading}>
                    <Text style={[styles.accountName, styles.cardName]}>{accountListLabel(account)}</Text>
                    {!!chip && (
                        <Text style={[styles.chip, chip === Localize.t('tangemBackup.newCard') && styles.newChip]}>
                            {chip}
                        </Text>
                    )}
                </View>
                {!!account.address && (
                    <Text selectable style={styles.address}>
                        {account.address}
                    </Text>
                )}
                {!!serial && (
                    <View style={[styles.serialSection, styles.compactSerial]}>
                        <Text style={styles.serialLabel}>{Localize.t('account.cardId')}</Text>
                        <Text selectable style={styles.serial}>
                            {serial}
                        </Text>
                    </View>
                )}
            </View>
        </View>
    );
    renderArt = () => {
        const { step } = this.state;
        return (
            <View style={[styles.artwork, step !== 'intro' && styles.smallArtwork]} accessible={false}>
                {/* the original card: the own key variant has none */}
                {!this.ownKey && (
                    <Image
                        source={StyleService.getImage('ImageIdentifyTangem')}
                        resizeMode="contain"
                        style={[
                            styles.blueCard,
                            step !== 'intro' && styles.smallBlueCard,
                            step === 'source' && styles.front,
                            ['backup', 'ready'].includes(step) && styles.faded,
                        ]}
                    />
                )}
                <Image
                    source={StyleService.getImage('ImageBackupTangem')}
                    resizeMode="contain"
                    style={[
                        styles.goldCard,
                        step !== 'intro' && styles.smallGoldCard,
                        step === 'source' && styles.faded,
                        this.ownKey && (step === 'intro' ? styles.singleCard : styles.smallSingleCard),
                    ]}
                />
            </View>
        );
    };
    renderBody = () => {
        const { step, backup, sourceVerified } = this.state;
        const { removeKey } = this.props;
        const { ownKey, networkName: network } = this;
        const { account: sourceAccount } = this.props;
        const source = {
            type: ownKey ? sourceAccount.type : 'Tangem',
            address: this.flow.source.address,
            label: this.flow.source.label,
        };
        if (removeKey) {
            const known = AccountRepository.findOne({ address: removeKey });
            const card = known?.type === 'Tangem' ? savedBackupCard(known) : undefined;
            const phase = step === 'done' ? 'removeDone' : step === 'checking' ? 'removeChecking' : 'remove';
            return <>
                <Text testID="backup-step-title" accessibilityRole="header" style={[styles.title, styles.compactTitle]}>
                    {Localize.t(phase === 'remove' ? 'tangemBackup.remove' : `tangemBackup.${phase}Title`)}
                </Text>
                <Spacer size={8} />
                <Text style={styles.explain}>{Localize.t(`tangemBackup.${phase}Body`)}</Text>
                <Spacer size={16} />
                {this.renderCard(source, Localize.t('account.tangemSelectedAccount'))}
                {step !== 'done' && <>
                    <Spacer size={12} />
                    {this.renderCard(
                        { type: 'Tangem', address: removeKey, label: known?.label || Localize.t('tangemBackup.title') },
                        Localize.t('tangemBackup.title'),
                        backupCardSerial(card),
                    )}
                </>}
            </>;
        }
        const titleKey = {
            intro: 'introTitle',
            source: 'sourceTitle',
            backup: 'backupTitle',
            ready: 'readyTitle',
            review: 'reviewTitle',
            checking: 'checkingTitle',
            done: 'doneTitle',
        }[step];
        const bodyKey = {
            intro: 'introBody',
            source: 'sourceBody',
            backup: 'backupBody',
            ready: 'readyBody',
            review: 'reviewBody',
            checking: 'checkingBody',
            done: 'doneBody',
        }[step];
        // the texts of the own key variant, where they are not the texts of the two card flow
        const ownKeyTitle: Partial<Record<typeof step, string>> = { intro: 'keyIntroTitle', review: 'keyReviewTitle' };
        const ownKeyBody: Partial<Record<typeof step, string>> = {
            intro: 'keyIntroBody',
            backup: 'keyBackupBody',
            ready: 'keyReadyBody',
            review: 'keyReviewBody',
            checking: 'removeCheckingBody',
            done: 'keyDoneBody',
        };
        const title = (ownKey && ownKeyTitle[step]) || titleKey;
        const body = (ownKey && ownKeyBody[step]) || bodyKey;
        const number = ownKey
            ? step === 'backup' ? 1 : step === 'ready' ? 2 : 3
            : step === 'source' ? 1 : ['backup', 'ready'].includes(step) ? 2 : 3;
        const { transaction } = this.state;
        return (
            <>
                {!['intro', 'done'].includes(step) && (
                    <View
                        style={styles.progress}
                        accessible
                        accessibilityRole="progressbar"
                        accessibilityLabel={Localize.t('tangemBackup.step', { number })}
                        accessibilityValue={{ min: 0, max: 3, now: number }}
                    >
                        <Text style={styles.stepText}>{Localize.t('tangemBackup.step', { number })}</Text>
                        <View style={styles.progressSegments}>
                            {[1, 2, 3].map((part) => (
                                <View
                                    key={part}
                                    style={[styles.progressTrack, part <= number && styles.progressFill]}
                                />
                            ))}
                        </View>
                    </View>
                )}
                {step === 'done' ? (
                    <View style={[styles.resultSymbol, styles.resultGreen]}>
                        <Icon name="IconCheck" size={32} style={styles.iconGreen} />
                    </View>
                ) : !['review', 'checking'].includes(step) ? (
                    this.renderArt()
                ) : null}
                <Spacer size={8} />
                <Text
                    testID="backup-step-title"
                    accessibilityRole="header"
                    style={[styles.title, step !== 'intro' && styles.compactTitle]}
                >
                    {Localize.t(`tangemBackup.${title}`)}
                </Text>
                <Spacer size={6} />
                <Text testID="backup-step-body" style={styles.explain}>
                    {Localize.t(`tangemBackup.${body}`, { network })}
                </Text>
                {step === 'intro' && (
                    <Text style={styles.instruction}>
                        {Localize.t(ownKey ? 'tangemBackup.keySteps' : 'tangemBackup.steps')}
                    </Text>
                )}
                {/* the own key variant: the review says that this is a key change, with its network and fee */}
                {ownKey && step === 'review' && (
                    <View testID="backup-own-key-review" style={styles.ownKeyReview}>
                        <InfoMessage type="error">
                            <Text style={styles.dangerTitle}>{Localize.t('payload.dangerTypeTitle')}</Text>
                            <Text style={styles.dangerBody}>{Localize.t('payload.dangerTypeBody')}</Text>
                        </InfoMessage>
                        <Spacer size={10} />
                        <View style={styles.reviewRow}>
                            <Text style={styles.reviewLabel}>{Localize.t('global.network')}</Text>
                            <Text testID="backup-review-network" style={styles.reviewValue}>{network}</Text>
                        </View>
                        {!!transaction && (
                            <View style={styles.reviewRow}>
                                <Text style={styles.reviewLabel}>{Localize.t('global.fee')}</Text>
                                <Text testID="backup-review-fee" style={styles.reviewValue}>
                                    {`${new BigNumber(transaction.Fee).dividedBy(1e6).toFixed()} ${NetworkService.getNativeAsset()}`}
                                </Text>
                            </View>
                        )}
                    </View>
                )}
                <Spacer size={12} />
                {this.renderCard(
                    source,
                    Localize.t(ownKey ? 'account.tangemSelectedAccount' : 'tangemBackup.sourceLabel'),
                    backupCardSerial(this.flow.source.card),
                    sourceVerified && !ownKey ? Localize.t('tangemBackup.verified') : undefined,
                )}
                {!!backup && step !== 'intro' && step !== 'source' && (
                    <>
                        <Text style={styles.connector}>
                            {Localize.t(ownKey ? 'tangemBackup.keyConnector' : 'tangemBackup.connector')}
                        </Text>
                        {this.renderCard(
                            backup.account,
                            Localize.t('tangemBackup.title'),
                            backupCardSerial(backup.card),
                            backup.newlyAdded ? Localize.t('tangemBackup.newCard') : undefined,
                        )}
                    </>
                )}
            </>
        );
    };
    renderFooter = () => {
        const { step, busy, error } = this.state;
        const { removeKey } = this.props;
        const removing = !!removeKey;
        const terminal = error === 'contextChanged' || error === 'accountChanged' || error === 'masterDisabled';
        const label =
            step === 'intro'
                ? Localize.t('global.start')
                : step === 'source'
                  ? Localize.t('tangemBackup.scanOriginal')
                  : step === 'backup'
                    ? Localize.t('tangemBackup.scanBackup')
                    : step === 'ready'
                      ? Localize.t('global.continue')
                      : step === 'review'
                        ? Localize.t('global.confirm')
                        : step === 'checking'
                          ? Localize.t('global.tryAgain')
                          : Localize.t('global.done');
        const action = {
            intro: this.ownKey ? this.confirmOwnKeyStart : this.flow.start,
            source: this.flow.scanSource,
            backup: this.flow.scanBackup,
            ready: this.flow.review,
            review: this.flow.sign,
            checking: this.retryConfirmation,
            done: this.leave,
        }[step];
        return this.isConfirming() ? (
            <View testID="backup-confirming" accessibilityLiveRegion="polite" style={styles.confirming}>
                <LoadingIndicator />
                <Text style={styles.confirmingText}>
                    {Localize.t(removing ? 'tangemBackup.removeCheckingTitle' : 'tangemBackup.checkingTitle')}
                </Text>
            </View>
        ) : (
            <Button
                testID="backup-next"
                label={terminal ? Localize.t('global.close') : removing && step === 'review'
                    ? Localize.t('tangemBackup.scanOriginal') : label}
                icon={!terminal && (['source', 'backup'].includes(step) || (removing && step === 'review'))
                    ? 'IconScanCard' : undefined}
                iconStyle={styles.buttonIcon}
                onPress={this.pressed(terminal ? this.leave : action)}
                isLoading={busy}
                isDisabled={busy}
                style={styles.button}
                textStyle={styles.primaryButtonText}
                loadingIndicatorStyle="light"
            />
        );
    };
    render() {
        const { androidBottomInset, moreBelow, step } = this.state;
        const { removeKey } = this.props;
        const stepBack = this.canStepBack();
        return (
            <SafeAreaView
                testID="backup-tangem-card-screen"
                onLayout={this.onLayout}
                style={[
                    styles.container,
                    Platform.OS === 'android' && {
                        paddingTop: AppSizes.statusBarHeight,
                        paddingBottom: androidBottomInset,
                    },
                ]}
            >
                <Header
                    containerStyle={styles.header}
                    // The arrow goes back: one step inside the flow, or out of the screen before the
                    // flow started. The cross closes a flow that started. They are never at the same
                    // place, and nothing but the main button is in the part of the screen that the
                    // NFC prompt covers.
                    leftComponent={
                        stepBack || step === 'intro'
                            ? {
                                  testID: 'backup-back',
                                  icon: 'IconChevronLeft',
                                  iconSize: 20,
                                  iconStyle: styles.headerIcon,
                                  accessibilityLabel: Localize.t('global.back'),
                                  onPress: this.pressed(stepBack ? this.flow.back : this.leave),
                              }
                            : undefined
                    }
                    rightComponent={
                        step !== 'intro' && step !== 'done'
                            ? {
                                  testID: 'backup-close',
                                  icon: 'IconX',
                                  iconSize: 20,
                                  iconStyle: styles.headerIcon,
                                  accessibilityLabel: Localize.t('global.close'),
                                  onPress: this.pressed(this.leave),
                              }
                            : undefined
                    }
                    centerComponent={{
                        text: Localize.t(removeKey ? 'tangemBackup.remove' : 'tangemBackup.title'),
                        textStyle: styles.headerTitle,
                    }}
                />
                <View style={styles.scroll}>
                    <ScrollView
                        ref={this.scroll}
                        testID="backup-scroll"
                        style={styles.scroll}
                        contentContainerStyle={[styles.body, styles.compactBody]}
                        onLayout={this.onScrollLayout}
                        onContentSizeChange={this.onContentSizeChange}
                        onScroll={this.onScroll}
                        scrollEventThrottle={16}
                        bounces={false}
                    >
                        {this.renderBody()}
                    </ScrollView>
                    {moreBelow && (
                        <TouchableOpacity
                            testID="backup-more"
                            accessibilityRole="button"
                            accessibilityLabel={Localize.t('global.readMore')}
                            style={styles.moreCue}
                            onPress={this.showMore}
                        >
                            <Text style={styles.moreCueText}>{Localize.t('global.readMore')}</Text>
                            <Icon name="IconChevronDown" size={14} style={styles.moreCueIcon} />
                        </TouchableOpacity>
                    )}
                </View>
                <Footer style={styles.footer}>{this.renderFooter()}</Footer>
            </SafeAreaView>
        );
    }
}
export default BackupTangemCardView;
