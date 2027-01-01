/**
 * Options sheet overlay
 *
 * One bottom sheet for a question with a few choices. All content comes from the caller: an image (optional), a
 * title, a body text and a list of buttons, each with a line of explanation (optional). The sheet has no logic of
 * a feature in it.
 *
 * - A button with `onPress`: the sheet closes, then `onPress` runs.
 * - Every other way out (backdrop, drag, the Back key, the lock screen, a button with no `onPress`): `onClose`
 *   runs. Exactly one of the two runs, one time.
 */
import { get } from 'lodash';

import React, { Component } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { EventSubscription, Navigation } from 'react-native-navigation';

import { Navigator } from '@common/helpers/navigator';

import { AppScreens } from '@common/constants';

// components
import { ActionPanel, TouchableDebounce } from '@components/General';

// style
import { AppSizes } from '@theme';
import styles from './styles';

/* types ==================================================================== */
import { OptionsSheetButton, Props, State } from './types';

/* Constants ==================================================================== */
// the height of the sheet before its content is measured
const FIRST_HEIGHT = 420;
// the most of the screen that the sheet takes; longer content scrolls
const MOST_OF_SCREEN = 0.9;
// The body of the panel goes on below the end of the screen (the room for its spring). The content ends above it.
const BELOW_SCREEN = 40;
// from the measured content to the `height` that ActionPanel asks for (handle, borders)
const PANEL_ROOM = 13;
// room after the last button
const END_ROOM = 12;

/* Component ==================================================================== */
class OptionsSheetOverlay extends Component<Props, State> {
    static screenName = AppScreens.Overlay.OptionsSheet;

    private readonly actionPanel: React.RefObject<ActionPanel>;
    private chosen?: () => void;
    private closing = false;
    private settled = false;
    private lockListener?: EventSubscription;

    constructor(props: Props) {
        super(props);

        this.state = { contentHeight: 0, compact: false };
        this.actionPanel = React.createRef();
    }

    static options() {
        return {
            statusBar: {
                visible: true,
                style: 'light',
            },
            topBar: {
                visible: false,
            },
        };
    }

    componentDidMount() {
        // the lock screen comes: the sheet goes, with no choice
        this.lockListener = Navigation.events().registerCommandListener((name, params) => {
            if (name === 'showOverlay' && [
                get(params, 'layout.id'), get(params, 'layout.data.name'),
                get(params, 'layout.component.id'), get(params, 'layout.component.name'),
            ].includes(AppScreens.Overlay.Lock)) {
                this.chosen = undefined;
                this.closing = true;
                this.dismiss();
            }
        });
    }

    componentWillUnmount() {
        this.lockListener?.remove();
        // the Back key (Android) takes the overlay away with no call to the sheet
        this.settle();
    }

    /** The one answer of the sheet: the action of the chosen button, else `onClose`. */
    private settle = () => {
        if (this.settled) return;
        this.settled = true;
        const { onClose } = this.props;
        const action = this.chosen ?? onClose;
        if (typeof action === 'function') action();
    };

    private dismiss = async () => {
        try {
            await Navigator.dismissOverlay(AppScreens.Overlay.OptionsSheet);
        } catch {
            // the overlay is gone already
        }
        this.settle();
    };

    private onButtonPress = (button: OptionsSheetButton) => {
        if (this.closing) return;
        this.closing = true;
        this.chosen = button.onPress;
        this.actionPanel.current?.slideDown();
    };

    private onCloseRequest = () => {
        this.closing = true;
    };

    private onContentSizeChange = (_width: number, height: number) => {
        const { image } = this.props;
        const { contentHeight, compact } = this.state;
        if (!height || Math.abs(height - contentHeight) < 1) return;
        // a small screen: the content does not fit with the image, so the image goes and stays away
        const tooHigh = height + PANEL_ROOM > AppSizes.screen.height * MOST_OF_SCREEN;
        this.setState({ contentHeight: height, compact: compact || (!!image && tooHigh) }, () => {
            // the sheet is open at its first height: it goes to the height of its content
            if (!this.closing) this.actionPanel.current?.snapTo(1);
        });
    };

    private renderButton = (button: OptionsSheetButton) => {
        const { label, explanation, kind, testID } = button;
        return (
            <View key={testID} style={styles.row}>
                <TouchableDebounce
                    testID={testID}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityHint={explanation}
                    activeOpacity={0.6}
                    style={[
                        styles.button,
                        kind === 'primary' && styles.primary,
                        (kind === 'light' || kind === 'destructive') && styles.light,
                        kind === 'text' && styles.text,
                    ]}
                    onPress={() => this.onButtonPress(button)}
                >
                    <Text
                        style={[
                            styles.label,
                            kind === 'primary' && styles.primaryLabel,
                            kind === 'light' && styles.lightLabel,
                            kind === 'destructive' && styles.destructiveLabel,
                            kind === 'text' && styles.textLabel,
                        ]}
                    >
                        {label}
                    </Text>
                </TouchableDebounce>
                {!!explanation && (
                    // a screen reader reads this line as the hint of the button
                    <Text
                        testID={`${testID}-explanation`}
                        style={styles.explanation}
                        accessible={false}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                    >
                        {explanation}
                    </Text>
                )}
            </View>
        );
    };

    render() {
        const { testID, image, title, body, buttons } = this.props;
        const { contentHeight, compact } = this.state;

        const wanted = contentHeight ? contentHeight + PANEL_ROOM : AppSizes.moderateScale(FIRST_HEIGHT);
        const height = Math.min(AppSizes.screen.height * MOST_OF_SCREEN, wanted);

        return (
            <ActionPanel
                ref={this.actionPanel}
                testID={testID}
                height={height}
                onCloseRequest={this.onCloseRequest}
                onSlideDown={this.dismiss}
                extraBottomInset
            >
                <ScrollView
                    style={styles.scroll}
                    contentContainerStyle={[styles.content, { paddingBottom: BELOW_SCREEN + END_ROOM }]}
                    onContentSizeChange={this.onContentSizeChange}
                    showsVerticalScrollIndicator={false}
                    bounces={false}
                >
                    {!!image && !compact && (
                        <Image source={image} resizeMode="contain" style={styles.image} accessible={false} />
                    )}
                    <Text style={styles.title} accessibilityRole="header">{title}</Text>
                    {!!body && <Text style={styles.body}>{body}</Text>}
                    <View style={styles.buttons}>{buttons.map(this.renderButton)}</View>
                </ScrollView>
            </ActionPanel>
        );
    }
}

/* Export Component ==================================================================== */
export default OptionsSheetOverlay;
