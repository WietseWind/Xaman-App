/**
 * Alert Modal
 */

import React, { Component } from 'react';
import { AnimatedAndroidPaneCard } from '@components/General/AndroidPaneCard/AndroidPaneCard';
import {
    View,
    Animated,
    Text,
    ScrollView,
    StyleSheet,
    BackHandler,
    LayoutChangeEvent,
    NativeEventSubscription,
} from 'react-native';

import { Navigator } from '@common/helpers/navigator';
import { SideSafeAreaFill } from '@common/helpers/sideSafeArea';
import { AppScreens } from '@common/constants';

// components
import { Button, Spacer, Icon } from '@components/General';
import Localize from '@locale';

// style
import { AppStyles } from '@theme';
import styles from './styles';

/* types ==================================================================== */
import { Props, State } from './types';

/* Constants ==================================================================== */
// The part of the height of its screen that an alert can take: it stays clear of the edges of the screen.
export const MAX_ALERT_HEIGHT_PART = 0.88;
// The text of an alert always keeps this height, also on a very low screen.
export const MIN_ALERT_TEXT_HEIGHT = 80;

/* Component ==================================================================== */
class AlertOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.Alert;

    private backHandler?: NativeEventSubscription;
    private animateScale: Animated.Value;
    private animatedColor: Animated.Value;
    private animatedOpacity: Animated.Value;
    private dismissed = false;
    private textScroll = React.createRef<ScrollView>();
    // the measured heights: the room for the alert, the card, and the text in the card
    private roomHeight = 0;
    private cardHeight = 0;
    private textHeight = 0;
    private fitTimer?: ReturnType<typeof setTimeout>;

    static options() {
        return {
            topBar: {
                visible: false,
            },
        };
    }

    constructor(props: Props) {
        super(props);

        this.animateScale = new Animated.Value(0);
        this.animatedColor = new Animated.Value(0);
        this.animatedOpacity = new Animated.Value(1);

        this.state = { textMaxHeight: undefined };
    }

    componentDidMount() {
        // prevent from hardware back in android devices
        this.backHandler = BackHandler.addEventListener('hardwareBackPress', () => true);

        Animated.parallel([
            Animated.spring(this.animateScale, {
                toValue: 1,
                velocity: 0,
                tension: 65,
                friction: 7,
                useNativeDriver: true,
            }),

            Animated.timing(this.animatedColor, {
                toValue: 150,
                duration: 350,
                useNativeDriver: false,
            }),
        ]).start();
    }

    componentWillUnmount() {
        if (this.backHandler) {
            this.backHandler.remove();
        }
        if (this.fitTimer) {
            clearTimeout(this.fitTimer);
            this.fitTimer = undefined;
        }
    }

    onRoomLayout = (event: LayoutChangeEvent) => {
        this.roomHeight = event.nativeEvent.layout.height;
        this.fitTextSoon();
    };

    onCardLayout = (event: LayoutChangeEvent) => {
        this.cardHeight = event.nativeEvent.layout.height;
        this.fitTextSoon();
    };

    onTextLayout = (event: LayoutChangeEvent) => {
        this.textHeight = event.nativeEvent.layout.height;
        this.fitTextSoon();
    };

    /**
     * One layout gives its heights as separate events (the text, the card, the room). The limit is worked out
     * after all of them are in: from the height of the card of one layout and the height of the text of
     * another, the result would be wrong.
     */
    fitTextSoon = () => {
        if (this.fitTimer) {
            return;
        }
        this.fitTimer = setTimeout(() => {
            this.fitTimer = undefined;
            this.fitText();
        }, 0);
    };

    /**
     * An alert with a long text can be higher than its screen (a small phone, a large text size of the system,
     * a long translation): its buttons were then off the screen, and the alert has no other way out. So the
     * card gets a most height, and the text scrolls inside it; the icon, the title and the buttons stay in view.
     *
     * From measured heights, not from a table of screens: the room of the alert, the card, and the text in it.
     * An alert that fits is not changed at all.
     */
    fitText = () => {
        const { textMaxHeight } = this.state;

        if (!this.roomHeight || !this.cardHeight || !this.textHeight) {
            return;
        }

        const most = this.roomHeight * MAX_ALERT_HEIGHT_PART;

        // it fits, and it has no limit: as it always was
        if (textMaxHeight === undefined && this.cardHeight <= most) {
            return;
        }

        // all of the card that is not the text: the icon, the title, the buttons, the padding
        const rest = this.cardHeight - this.textHeight;
        const next = Math.max(MIN_ALERT_TEXT_HEIGHT, Math.floor(most - rest));

        // the same limit again (a layout after the limit was set): nothing to do
        if (textMaxHeight !== undefined && Math.abs(next - textMaxHeight) <= 1) {
            return;
        }

        this.setState({ textMaxHeight: next }, () => {
            // show that there is more text
            this.textScroll.current?.flashScrollIndicators?.();
        });
    };

    dismiss = (callback?: () => void) => {
        const { onDismissed } = this.props;
        // one time: a second tap while the alert goes away must not close what comes after it
        if (this.dismissed) return;
        this.dismissed = true;

        Animated.parallel([
            Animated.timing(this.animatedOpacity, {
                toValue: 0,
                duration: 200,
                useNativeDriver: true,
            }),
            Animated.timing(this.animatedColor, {
                toValue: 0,
                duration: 200,
                useNativeDriver: false,
            }),
        ]).start(() => {
            Navigator.dismissOverlay(AppScreens.Overlay.Alert);

            if (typeof onDismissed === 'function') {
                onDismissed();
            }

            if (typeof callback === 'function') {
                callback();
            }
        });
    };

    renderIcon = () => {
        const { type } = this.props;

        switch (type) {
            case 'error':
                return <Icon style={styles.iconError} name="IconInfo" size={60} />;
            case 'info':
                return <Icon style={styles.iconInfo} name="IconInfo" size={60} />;
            case 'warning':
                return <Icon style={styles.iconWarning} name="IconInfo" size={60} />;
            case 'success':
                return <Icon style={styles.iconSuccess} name="IconCheck" size={60} />;
            default:
                return <Icon style={styles.iconSuccess} name="IconCheck" size={60} />;
        }
    };

    renderTitle = () => {
        const { type, title } = this.props;

        let style;
        let text;

        switch (type) {
            case 'error':
                style = StyleSheet.flatten([styles.title, styles.titleError]);
                text = Localize.t('global.error');
                break;
            case 'info':
                style = StyleSheet.flatten([styles.title, styles.titleInfo]);
                text = Localize.t('global.info');
                break;
            case 'warning':
                style = StyleSheet.flatten([styles.title, styles.titleWarning]);
                text = Localize.t('global.warning');
                break;
            case 'success':
                style = StyleSheet.flatten([styles.title, styles.titleSuccess]);
                text = Localize.t('global.success');
                break;
            default:
                style = StyleSheet.flatten([styles.title, styles.titleSuccess]);
                text = Localize.t('global.success');
                break;
        }

        return <Text style={style}>{title || text}</Text>;
    };

    renderButtons = () => {
        const { buttons } = this.props;

        if (!buttons) {
            return (
                <>
                    <Spacer size={30} />
                    <Button testID="back-button" onPress={this.dismiss} light label={Localize.t('global.back')} />
                </>
            );
        }

        const totalTextLength = buttons.reduce((acc, cur) => acc + cur.text.length, 0);
        const maxLengthForSideBySide = 15;

        return (
            <>
                <Spacer size={totalTextLength >= maxLengthForSideBySide ? 15 : 30} />
                <View style={[
                    totalTextLength < maxLengthForSideBySide && AppStyles.row,
                    // AppStyles.borderGreen,
                ]}>
                    {buttons.map((b: any, index: number) => {
                        return (
                            <View
                                key={`${index}`}
                                style={[
                                    totalTextLength >= maxLengthForSideBySide && styles.marginTop,
                                    totalTextLength < maxLengthForSideBySide && AppStyles.flex1,
                                    index === 0 &&
                                        buttons.length > 1 &&
                                        totalTextLength < maxLengthForSideBySide &&
                                        AppStyles.paddingRightSml,
                                ]}
                            >
                                <Button
                                    testID={b.testID}
                                    onPress={() => {
                                        this.dismiss(b.onPress);
                                    }}
                                    light={b.light}
                                    textStyle={b.destructive ? styles.destructiveButtonText : undefined}
                                    label={b.text}
                                />
                            </View>
                        );
                    })}
                </View>
            </>
        );
    };

    render() {
        const { testID, text } = this.props;
        const { textMaxHeight } = this.state;
        const transform = [
            {
                scale: this.animateScale.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, 1],
                }),
            },
        ];

        const interpolateColor = this.animatedColor.interpolate({
            inputRange: [0, 150],
            outputRange: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.7)'],
        });

        // check if text is a react element
        const textIsReactElement = !!(typeof text === 'object' && (text as any)?.type);

        return (
            <Animated.View
                testID={testID}
                onStartShouldSetResponder={() => true}
                onLayout={this.onRoomLayout}
                style={[styles.container, { backgroundColor: interpolateColor }]}
            >
                <SideSafeAreaFill style={{ backgroundColor: interpolateColor }} />
                <AnimatedAndroidPaneCard
                    onLayout={this.onCardLayout}
                    style={[styles.visibleContent, { transform, opacity: this.animatedOpacity }]}
                >
                    {this.renderIcon()}
                    {this.renderTitle()}
                    <Spacer size={20} />
                    {textIsReactElement ? (
                        text
                    ) : (
                        <ScrollView
                            ref={this.textScroll}
                            testID="alert-text-scroll"
                            style={[
                                styles.textScroll,
                                textMaxHeight !== undefined ? { maxHeight: textMaxHeight } : undefined,
                            ]}
                            scrollEnabled={textMaxHeight !== undefined}
                            bounces={false}
                            overScrollMode="never"
                            persistentScrollbar
                            nestedScrollEnabled
                            onLayout={this.onTextLayout}
                        >
                            <Text style={styles.subTitle}>{text}</Text>
                        </ScrollView>
                    )}
                    <View style={[
                        styles.fullWidth,
                    ]}>
                        {this.renderButtons()}
                    </View>
                </AnimatedAndroidPaneCard>
            </Animated.View>
        );
    }
}

/* Export Component ==================================================================== */
export default AlertOverlay;
