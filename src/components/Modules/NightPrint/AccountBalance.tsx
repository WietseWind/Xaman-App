import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, TextStyle, View } from 'react-native';

import { TokenIcon } from '@components/Modules/TokenElement';
import { AppFonts, AppSizes } from '@theme';
import Localize from '@locale';

import RollingAmount from './RollingAmount';
import type { PrintOnCard } from './NightPrint';
import { balanceInk, CardShade } from './balanceInk';
import { printColors } from './colors';

const ICON = 14;
const GAP = 5;
const size = AppFonts.h5.size * 0.92;
const lineHeight = Math.ceil(size * 1.2);
const amount: TextStyle = { fontFamily: AppFonts.base.familyMonoBold, fontSize: size, color: printColors.amount };
const styles = StyleSheet.create({
    balance: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, marginLeft: 8 },
    icon: { tintColor: printColors.amount, resizeMode: 'contain' },
    iconContainer: { marginRight: GAP },
});

/**
 * The amount as short text: at most 8 digits, so a large amount has fewer decimals. Decimals are cut, not rounded
 * up: the text never shows more than the account holds.
 */
export function balanceText(value: number) {
    const whole = Math.trunc(Math.abs(value)).toString().length;
    return Localize.formatNumber(value, Math.max(0, Math.min(6, 8 - whole)));
}

type Props = {
    value?: number;
    discreet?: boolean;
    /** The print of the card and where the amount ends in it: one foreground for the symbol and digits. */
    shown?: PrintOnCard;
    inset?: { right: number; bottom: number };
    onShade?: (shade?: CardShade) => void;
};

/** The native asset of the current network and how much of it the account holds, from the stored account data. */
const AccountBalance = memo(({ value, discreet, shown, inset, onShade }: Props) => {
    const [width, setWidth] = useState(0);
    const known = typeof value === 'number' && Number.isFinite(value);
    const text = !known ? '' : discreet ? '••••' : balanceText(value);
    // One colour for the icon and the whole amount, by the colours behind them: white on dark artwork.
    const ink = useMemo(() => {
        if (!shown || !inset || !known || width <= 0) return undefined;
        // Exclude the empty leading above and below the Ubuntu Mono glyphs.
        const height = Math.max(AppSizes.scale(ICON), size * 0.84);
        const { light, shade } = balanceInk(shown, {
            left: shown.width - inset.right - width, top: shown.height - inset.bottom - (lineHeight + height) / 2,
            width, height,
        });
        const color = light ? printColors.light : printColors.amount;
        return { color, text: { ...amount, color }, shade };
    }, [shown, inset, known, width]);
    const tell = useRef(onShade);
    tell.current = onShade;
    // before the screen shows the new colour: the white amount and its shade come in the same frame
    useLayoutEffect(() => {
        tell.current?.(ink?.shade);
    }, [ink?.shade]);
    if (!known) return null;
    const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        if (Math.abs(layout.width - width) > 0.5) setWidth(layout.width);
    };
    return (
        // Always measured: the print of the card arrives after the first layout, and a view gets no new layout
        // event when it gets a listener later. Without the width the amount stays black on dark artwork.
        <View style={styles.balance} onLayout={onLayout}>
            <TokenIcon
                token="Native"
                size={ICON}
                containerStyle={styles.iconContainer}
                style={ink ? [styles.icon, { tintColor: ink.color }] : styles.icon}
            />
            <RollingAmount text={text} style={ink?.text || amount} lineHeight={lineHeight} />
        </View>
    );
});

export default AccountBalance;
