import { ImageSourcePropType } from 'react-native';

/**
 * How a button of the sheet looks:
 * - `primary`: the main choice (filled, the colour of the app)
 * - `light`: another choice (light fill)
 * - `destructive`: a choice that takes something away (light fill, red text); never the main choice
 * - `text`: text only, for the way out with no change
 */
export type OptionsSheetButtonKind = 'primary' | 'light' | 'text' | 'destructive';

export interface OptionsSheetButton {
    label: string;
    /** One short line under the button: what the choice does. */
    explanation?: string;
    kind: OptionsSheetButtonKind;
    testID: string;
    /** Runs after the sheet is closed. With none, the button only closes the sheet (`onClose` runs). */
    onPress?: () => void;
}

export interface Props {
    testID?: string;
    image?: ImageSourcePropType;
    title: string;
    body?: string;
    buttons: OptionsSheetButton[];
    /** The sheet went away with no choice: backdrop, drag, Back, lock, or a button with no `onPress`. */
    onClose?: () => void;
}

export interface State {
    contentHeight: number;
    /** The content is too high for the screen with the image: no image. */
    compact: boolean;
}
