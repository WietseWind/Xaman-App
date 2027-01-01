import StyleService from '@services/StyleService';

import { AppFonts } from '@theme';

/* Styles ==================================================================== */
const styles = StyleService.create({
    scroll: { flex: 1 },
    content: { paddingHorizontal: 10 },
    image: { alignSelf: 'center', width: 150, height: 84, maxWidth: '100%', marginBottom: 12 },
    title: {
        fontFamily: AppFonts.base.familyExtraBold,
        fontSize: AppFonts.h5.size,
        color: '$textPrimary',
        textAlign: 'center',
    },
    body: {
        marginTop: 8,
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.subtext.size,
        lineHeight: AppFonts.subtext.size * 1.45,
        color: '$textSecondary',
        textAlign: 'center',
    },
    buttons: { marginTop: 8 },
    row: { marginTop: 14 },
    button: {
        minHeight: 48,
        borderRadius: 15,
        paddingHorizontal: 18,
        paddingVertical: 10,
        alignSelf: 'stretch',
        alignItems: 'center',
        justifyContent: 'center',
    },
    primary: { backgroundColor: '$blue' },
    light: { backgroundColor: '$tint' },
    text: { backgroundColor: '$transparent', minHeight: 40 },
    label: {
        fontFamily: AppFonts.base.familyBold,
        fontSize: AppFonts.base.size * 1.1,
        textAlign: 'center',
    },
    primaryLabel: { color: '$white' },
    lightLabel: { color: '$textPrimary' },
    destructiveLabel: { color: '$red' },
    textLabel: { color: '$textSecondary' },
    explanation: {
        marginTop: 6,
        paddingHorizontal: 8,
        fontFamily: AppFonts.base.family,
        fontSize: AppFonts.small.size,
        lineHeight: AppFonts.small.size * 1.4,
        color: '$textSecondary',
        textAlign: 'center',
    },
});

export default styles;
