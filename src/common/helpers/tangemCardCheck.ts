/**
 * What the app shows for a Tangem card that did not pass the card check (see utils/tangemCardCheck.ts), and
 * the way to Xaman Support from that message.
 */
import { Linking } from 'react-native';
import { OptionsModalPresentationStyle, OptionsModalTransitionStyle } from 'react-native-navigation';

import { AppConfig, AppScreens } from '@common/constants';
import { WebLinks } from '@common/constants/endpoints';
import { XAppOrigin } from '@common/libs/payload/types';
import { GetHelpLink } from '@common/utils/helpLink';

import BackendService from '@services/BackendService';
import LoggerService from '@services/LoggerService';

import Localize from '@locale';

import type { XAppBrowserModalProps } from '@screens/Modal/XAppBrowser';

import { Navigator } from './navigator';

// the longest time from the start of the question "is the Support xApp there?" to the answer in use
export const SUPPORT_CHECK_MS = 3000;

export type SupportWay = 'xapp' | 'link';

/**
 * Starts the question to the backend if the Support xApp is there for this user (the same answer as for the
 * other buttons that open an xApp). Call it when the message shows. The function that it gives opens Support:
 * the xApp when it is there, else the help centre link. An answer that does not come in a short time counts as
 * "not there", so the button always opens something.
 */
export const prepareSupport = (): (() => Promise<SupportWay>) => {
    const identifier = AppConfig.xappIdentifiers.support;
    const started = Date.now();
    let stop: (() => void) | undefined;
    const answer = new Promise<boolean>((resolve) => {
        if (BackendService.isXAppAvailable(identifier)) {
            resolve(true);
            return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const off = BackendService.onXApp(() => {
            if (BackendService.isXAppAvailable(identifier)) stop?.();
        });
        stop = () => {
            off?.();
            if (timer) clearTimeout(timer);
            stop = undefined;
            resolve(BackendService.isXAppAvailable(identifier));
        };
        timer = setTimeout(() => stop?.(), SUPPORT_CHECK_MS);
        BackendService.needXApp(identifier);
    });

    let opened: Promise<SupportWay> | undefined;
    return () => {
        if (opened) return opened;
        // the time limit is from the moment the message showed, but the user never waits longer than it
        const left = Math.max(0, SUPPORT_CHECK_MS - (Date.now() - started));
        const limit = new Promise<boolean>((resolve) => {
            setTimeout(() => resolve(BackendService.isXAppAvailable(identifier)), left);
        });
        opened = Promise.race([answer, limit]).then((available): SupportWay => {
            stop?.();
            if (available) {
                Navigator.showModal<XAppBrowserModalProps>(
                    AppScreens.Modal.XAppBrowser,
                    { identifier, origin: XAppOrigin.XUMM },
                    {
                        modalTransitionStyle: OptionsModalTransitionStyle.coverVertical,
                        modalPresentationStyle: OptionsModalPresentationStyle.overFullScreen,
                    },
                );
                return 'xapp';
            }
            Linking.openURL(GetHelpLink(WebLinks.HelpCenterURL)).catch((error) => {
                LoggerService.recordError('Unable to open the help centre link', error);
            });
            return 'link';
        });
        return opened;
    };
};

/**
 * The message for a card that the app does not take: a new card (Add account), or a card for the role of
 * back-up card. Buttons: Contact support, Close. The alert is closed before Support opens.
 */
export const showTangemCardCheckFailed = (use: 'new' | 'backup'): Promise<string | boolean> => {
    const openSupport = prepareSupport();
    return Navigator.showAlertModal({
        testID: 'tangem-card-check-failed',
        type: 'error',
        title: Localize.t('tangemImportMsgs.checkFailedTitle'),
        text: Localize.t(
            use === 'backup' ? 'tangemImportMsgs.checkFailedBackupBody' : 'tangemImportMsgs.checkFailedBody',
        ),
        stackedButtons: true,
        buttons: [
            {
                text: Localize.t('tangemImportMsgs.existingButtonSupport'),
                testID: 'tangem-card-check-support',
                onPress: () => {
                    openSupport();
                },
            },
            { text: Localize.t('global.close'), testID: 'tangem-card-check-close', type: 'dismiss', light: true },
        ],
    });
};
