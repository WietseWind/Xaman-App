/**
 * Update needed
 *
 * The first and only screen when the datastore on this device is of a newer version of the app than the code
 * that runs (Storage: DatastoreNewerThanCodeError): an over-the-air update with a newer datastore went away, or
 * an older build came over it. Nothing is opened, changed or deleted. The screen asks for the newest update,
 * the app restarts into it when there is one, and the user can ask again.
 *
 * The datastore is closed while this screen is up: nothing here (or in what it imports) may read settings,
 * accounts or any other repository. There is no way out of this screen but an update, on purpose: no reset, no wipe.
 * The app turns font scaling off for all text when it configures itself; that step does not run in this state,
 * so each text here says it.
 */

import React, { Component } from 'react';
import { Text, ImageBackground, Image, InteractionManager, SafeAreaView, View } from 'react-native';

import StyleService from '@services/StyleService';
import UpdateService, { RequiredUpdateResult } from '@services/UpdateService';

import { AppScreens } from '@common/constants';
import { HideLaunchSplash } from '@common/helpers/device';

import { Button } from '@components/General/Button';
import { Footer } from '@components/General/Footer';

import Localize from '@locale';

import { AppStyles } from '@theme';
import styles from './styles';

/* types ==================================================================== */
export interface Props {
    // schema version of the datastore file and the highest one this code knows: for support, shown as numbers
    fileSchemaVersion?: number;
    codeSchemaVersion?: number;
}

export interface State {
    isChecking: boolean;
    result?: RequiredUpdateResult;
}

/* Component ==================================================================== */
class UpdateRequiredView extends Component<Props, State> {
    static screenName = AppScreens.Global.UpdateRequired;

    private mounted = false;
    private looking = false;

    static options() {
        return { topBar: { visible: false } };
    }

    constructor(props: Props) {
        super(props);

        this.state = {
            isChecking: true,
            result: undefined,
        };
    }

    componentDidMount() {
        this.mounted = true;

        // Android keeps its launch image over the app until the navigation service sees the first screen. That
        // service does not start in this state (it is one of the services that need the datastore), so this
        // screen takes the image away itself, as that service does: after the first paint.
        InteractionManager.runAfterInteractions(() => {
            HideLaunchSplash();
        });

        // the state starts as "looking": no setState is needed for the first look
        this.lookForUpdate();
    }

    componentWillUnmount() {
        this.mounted = false;
    }

    lookForUpdate = async () => {
        // one look at a time
        if (this.looking) {
            return;
        }
        this.looking = true;

        if (this.mounted) {
            this.setState({ isChecking: true });
        }

        // never throws
        const result = await UpdateService.fetchRequiredUpdate();

        this.looking = false;
        if (this.mounted) {
            this.setState({ isChecking: false, result });
        }
    };

    getStatusText = (): string => {
        const { isChecking, result } = this.state;

        if (isChecking) {
            return Localize.t('global.updateNeededChecking');
        }

        switch (result) {
            case RequiredUpdateResult.Restarting:
                return Localize.t('global.updateNeededRestarting');
            case RequiredUpdateResult.Failed:
                return Localize.t('global.updateNeededCheckFailed');
            case RequiredUpdateResult.Disabled:
                return Localize.t('global.updateNeededInstallNewest');
            default:
                return Localize.t('global.updateNeededNotAvailable');
        }
    };

    render() {
        const { fileSchemaVersion, codeSchemaVersion } = this.props;
        const { isChecking, result } = this.state;

        // a build without over-the-air updates has nothing to ask for; a restart is on its way
        const canRetry = result !== RequiredUpdateResult.Disabled && result !== RequiredUpdateResult.Restarting;

        return (
            <ImageBackground
                testID="update-required-screen"
                resizeMode="cover"
                source={StyleService.getImageIfLightModeIfDarkMode('BackgroundPatternLight', 'BackgroundPattern')}
                style={styles.backgroundImageStyle}
                imageStyle={styles.backgroundImageStyle}
            >
                <SafeAreaView
                    style={[AppStyles.flex1, AppStyles.centerAligned, AppStyles.padding, AppStyles.androidSystemBarTop]}
                >
                    <Image
                        style={styles.logo}
                        source={StyleService.getImageIfLightModeIfDarkMode('XamanLogo', 'XamanLogoLight')}
                    />
                    <View style={[AppStyles.flex1, AppStyles.centerAligned, AppStyles.paddingHorizontal]}>
                        <Text
                            testID="update-required-title"
                            allowFontScaling={false}
                            style={[
                                AppStyles.h5,
                                AppStyles.textCenterAligned,
                                AppStyles.strong,
                                AppStyles.marginBottomSml,
                            ]}
                        >
                            {Localize.t('global.updateNeededTitle')}
                        </Text>
                        <Text allowFontScaling={false} style={[AppStyles.p, AppStyles.textCenterAligned]}>
                            {Localize.t('global.updateNeededExplain')}
                        </Text>
                        <View style={styles.statusContainer}>
                            <Text
                                testID="update-required-status"
                                allowFontScaling={false}
                                style={[AppStyles.subtext, AppStyles.bold, AppStyles.textCenterAligned]}
                            >
                                {this.getStatusText()}
                            </Text>
                        </View>
                        <Text
                            testID="update-required-version"
                            allowFontScaling={false}
                            style={[AppStyles.smalltext, AppStyles.textCenterAligned, styles.versionText]}
                        >
                            {`${UpdateService.getAppFullVersion()} · v${codeSchemaVersion ?? '?'} < v${
                                fileSchemaVersion ?? '?'
                            }`}
                        </Text>
                    </View>
                </SafeAreaView>

                <Footer style={[AppStyles.paddingBottom, AppStyles.androidSystemBarBottom]}>
                    {canRetry && (
                        <Button
                            numberOfLines={1}
                            testID="update-required-retry-button"
                            isLoading={isChecking}
                            isDisabled={isChecking}
                            onPress={this.lookForUpdate}
                            label={Localize.t('global.tryAgain')}
                        />
                    )}
                </Footer>
            </ImageBackground>
        );
    }
}

/* Export Component ==================================================================== */
export default UpdateRequiredView;
