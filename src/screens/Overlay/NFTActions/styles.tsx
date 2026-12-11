import StyleService from '@services/StyleService';

import { AppSizes, AppFonts } from '@theme';

/* Sizes ==================================================================== */
const CARD_WIDTH = AppSizes.screen.width * 0.9;
// the picture is a square: as wide as the card allows, but it leaves room for the texts and the buttons
// on a low screen
const IMAGE_SIZE = Math.floor(Math.min(CARD_WIDTH - AppSizes.paddingSml * 2, AppSizes.screen.height * 0.3));

/* Styles ==================================================================== */
const styles = StyleService.create({
    root: {
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    },
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    visibleContent: {
        width: CARD_WIDTH,
        maxHeight: AppSizes.screen.height * 0.9,
        backgroundColor: '$tint',
        borderRadius: 20,
    },
    headerContainer: {
        backgroundColor: '$background',
        borderTopRightRadius: 20,
        borderTopLeftRadius: 20,
        flexDirection: 'row',
        alignItems: 'center',
        padding: AppSizes.paddingSml,
        borderColor: '$tint',
        borderWidth: 1,
    },
    headerTitle: {
        flex: 1,
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
    },
    contentContainer: {
        paddingHorizontal: AppSizes.paddingSml,
        paddingBottom: AppSizes.paddingSml,
        paddingTop: AppSizes.paddingMid,
    },
    imageContainer: {
        alignSelf: 'center',
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
        borderRadius: 15,
        overflow: 'hidden',
        backgroundColor: '$lightGrey',
    },
    image: {
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
    },
    name: {
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
        textAlign: 'center',
        marginTop: 12,
    },
    idContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 10,
        backgroundColor: '$background',
    },
    id: {
        flex: 1,
        fontFamily: AppFonts.base.familyMono,
        fontSize: AppFonts.subtext.size,
        color: '$textPrimary',
    },
    copyIcon: {
        tintColor: '$grey',
        marginLeft: 8,
    },
    // the open offer and its button are one block, as the id above it
    offerContainer: {
        marginTop: 8,
        paddingVertical: 10,
        paddingHorizontal: 10,
        borderRadius: 10,
        backgroundColor: '$background',
    },
    offerText: {
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        color: '$textPrimary',
    },
    offerCancel: {
        alignSelf: 'flex-start',
        marginTop: 8,
    },
    blockMessage: {
        marginTop: 12,
    },
    buttonRow: {
        flexDirection: 'row',
        marginTop: 12,
    },
    // the raised button only fades its label: fade the whole button when the action is not possible
    buttonRowBlocked: {
        opacity: 0.45,
    },
    viewerButton: { backgroundColor: '$white' },
    viewerButtonIcon: { tintColor: '$black' },
    viewerButtonText: { fontSize: AppFonts.subtext.size, color: '$black' },
    sendButton: { backgroundColor: '$blue' },
    sendButtonIcon: { tintColor: '$white', transform: [{ rotateY: '180deg' }] },
    sendButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },
    sellButton: { backgroundColor: StyleService.select({ dark: '$grey', light: '$darkBlue' }) },
    sellButtonIcon: { tintColor: '$white' },
    sellButtonText: { fontSize: AppFonts.subtext.size, color: '$white' },
});

export { IMAGE_SIZE };
export default styles;
