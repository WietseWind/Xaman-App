/**
 * An alert that is higher than its screen: the text scrolls, the buttons stay in view.
 *
 * Before, the card had no limit: on a small phone, with a large text size of the system or with a long
 * translation, a long alert was cut off at the top and at the bottom, and its buttons could be off the screen
 * (the alert has no other way out: the back button of Android is off while it shows).
 *
 *   it fits              nothing changes: no limit, no scroll
 *   it does not fit      the text gets the height that is left after the icon, the title and the buttons, and
 *                        scrolls; the card is then as high as the alert can be
 *   a text element       (a caller that gives its own element) is as before: it is not wrapped
 */
import AlertOverlay, { MAX_ALERT_HEIGHT_PART, MIN_ALERT_TEXT_HEIGHT } from '../AlertOverlay';

jest.mock('react-native', () => ({
    View: 'View', Text: 'Text', ScrollView: 'ScrollView',
    StyleSheet: { flatten: (style: any) => Object.assign({}, ...[].concat(style)) },
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
    Animated: { View: 'AnimatedView', Value: class { interpolate() { return 'value'; } } },
}));
jest.mock('@common/helpers/navigator', () => ({ Navigator: {} }));
jest.mock('@common/helpers/sideSafeArea', () => ({ SideSafeAreaFill: 'SideSafeAreaFill' }));
jest.mock('@common/constants', () => ({ AppScreens: { Overlay: { Alert: 'Alert' } } }));
jest.mock('@components/General', () => ({ Button: 'Button', Spacer: 'Spacer', Icon: 'Icon' }));
jest.mock('@components/General/AndroidPaneCard/AndroidPaneCard', () => ({ AnimatedAndroidPaneCard: 'PaneCard' }));
jest.mock('@services/StyleService', () => ({
    __esModule: true, default: { create: (styles: any) => styles, isDarkMode: () => false },
}));
jest.mock('@locale', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('@theme', () => ({
    AppStyles: {
        row: { flexDirection: 'row' }, flex1: { flex: 1 }, paddingRightSml: { paddingRight: 10 },
        paddingSml: { padding: 20 }, h5: {}, p: {},
    },
    AppSizes: { screen: { width: 400, height: 800 } },
}));

/* Helpers ==================================================================== */
const findAll = (node: any, type: string): any[] => {
    if (node == null || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap((child) => findAll(child, type));
    return [...(node.type === type ? [node] : []), ...findAll(node.props?.children, type)];
};
const flat = (style: any): any => Object.assign({}, ...[].concat(style).filter(Boolean));
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });

const BUTTONS = [{ text: 'Cancel', type: 'dismiss' }, { text: 'Proceed', testID: 'proceed' }];

/** The alert as a mounted component: its state changes at once, and the test counts the changes. */
const mount = (props: object = {}) => {
    const alert: any = new AlertOverlay({ type: 'warning', text: 'A long text', buttons: BUTTONS, ...props } as any);
    const changes: any[] = [];
    alert.setState = (change: any, done?: () => void) => {
        changes.push(change);
        alert.state = { ...alert.state, ...change };
        if (done) done();
    };
    const parts = () => {
        const tree = alert.render();
        const [scroll] = findAll(tree, 'ScrollView');
        const [card] = findAll(tree, 'PaneCard');
        return { tree, scroll, card };
    };
    /**
     * One layout of the screen: the room of the alert, the card, and the text in the card. The events come
     * one by one, in the order of `order`; the alert works with them when all are in.
     */
    const measure = (room: number, card: number, text: number, order = ['room', 'card', 'text']) => {
        const now = parts();
        const events: Record<string, () => void> = {
            room: () => now.tree.props.onLayout(layout(room)),
            card: () => now.card.props.onLayout(layout(card)),
            text: () => now.scroll.props.onLayout(layout(text)),
        };
        order.forEach((name) => events[name]());
        jest.runOnlyPendingTimers();
    };
    return { alert, changes, parts, measure };
};

beforeEach(() => {
    jest.useFakeTimers();
});
afterEach(() => {
    jest.useRealTimers();
});

/* Tests ==================================================================== */
describe('the text of an alert', () => {
    it('is in a scroll view that takes the full width of the card, with the buttons outside it', () => {
        const { parts } = mount();
        const { scroll, card } = parts();

        expect(scroll.props.testID).toBe('alert-text-scroll');
        expect(flat(scroll.props.style)).toEqual({ flexGrow: 0, alignSelf: 'stretch' });
        expect(findAll(scroll, 'Text')).toHaveLength(1);
        expect(findAll(scroll, 'Text')[0].props.children).toBe('A long text');
        // the buttons are in the card, not in the part that scrolls
        expect(findAll(scroll, 'Button')).toHaveLength(0);
        expect(findAll(card, 'Button')).toHaveLength(2);
    });

    it('an alert that fits: no limit, no scroll, no change of state', () => {
        const { changes, parts, measure } = mount();

        // a screen of 800 high: the alert can be 704 high, and it is 500
        measure(800, 500, 200);

        expect(changes).toEqual([]);
        const { scroll } = parts();
        expect(scroll.props.scrollEnabled).toBe(false);
        expect(flat(scroll.props.style).maxHeight).toBeUndefined();
    });

    it('an alert that is as high as it can be: still no limit', () => {
        const { changes, measure } = mount();
        measure(800, 800 * MAX_ALERT_HEIGHT_PART, 400);
        expect(changes).toEqual([]);
    });

    it('an alert higher than its screen: the text gets the height that is left, and scrolls', () => {
        const flash = jest.fn();
        const { alert, changes, parts, measure } = mount();
        alert.textScroll.current = { flashScrollIndicators: flash };

        // a small phone, 667 high: the alert can be 586 high. The card is 740: 500 of text, 240 of the rest
        // (icon, title, buttons, padding).
        measure(667, 740, 500);

        const most = 667 * MAX_ALERT_HEIGHT_PART;
        const textMaxHeight = Math.floor(most - 240);
        expect(changes).toEqual([{ textMaxHeight }]);
        const { scroll } = parts();
        expect(scroll.props.scrollEnabled).toBe(true);
        expect(flat(scroll.props.style)).toEqual({ flexGrow: 0, alignSelf: 'stretch', maxHeight: textMaxHeight });
        // the card is now not higher than the alert can be
        expect(textMaxHeight + 240).toBeLessThanOrEqual(most);
        // the user sees that there is more text
        expect(flash).toHaveBeenCalledTimes(1);
    });

    it('the layout after the limit gives the same limit: one change of state, no loop', () => {
        const { changes, measure } = mount();
        measure(667, 740, 500);
        const { textMaxHeight } = changes[0];

        // the card with the limited text, measured again (the layout that the limit itself causes)
        measure(667, 240 + textMaxHeight, textMaxHeight);
        measure(667, 240 + textMaxHeight, textMaxHeight);

        expect(changes).toHaveLength(1);
    });

    it('the screen gets higher or lower (a turn, a split): the limit follows', () => {
        const { changes, parts, measure } = mount();
        measure(667, 740, 500);
        const first = changes[0].textMaxHeight;

        // lower: 375 high, the card is still the card with the first limit
        measure(375, 240 + first, first);
        const lower = Math.max(MIN_ALERT_TEXT_HEIGHT, Math.floor(375 * MAX_ALERT_HEIGHT_PART - 240));
        expect(changes[1]).toEqual({ textMaxHeight: lower });
        expect(flat(parts().scroll.props.style).maxHeight).toBe(lower);

        // higher again: 900 high; the text has room for all of its 500
        measure(900, 240 + lower, lower);
        expect(changes[2]).toEqual({ textMaxHeight: Math.floor(900 * MAX_ALERT_HEIGHT_PART - 240) });
        expect(changes[2].textMaxHeight).toBeGreaterThan(500);
    });

    it('the text keeps a least height on a very low screen', () => {
        const { changes, measure } = mount();
        measure(300, 740, 500);
        expect(changes).toEqual([{ textMaxHeight: MIN_ALERT_TEXT_HEIGHT }]);
    });

    it('nothing is decided before the three heights are measured', () => {
        const { changes, parts } = mount();
        const { tree, card } = parts();
        tree.props.onLayout(layout(667));
        card.props.onLayout(layout(740));
        jest.runOnlyPendingTimers();
        expect(changes).toEqual([]);
    });

    it.each([
        [['text', 'card', 'room']],
        [['card', 'text', 'room']],
        [['room', 'text', 'card']],
    ])('the order of the layout events does not matter: %j', (order) => {
        const { changes, measure } = mount();
        measure(667, 740, 500, order);
        const { textMaxHeight } = changes[0];
        expect(textMaxHeight).toBe(Math.floor(667 * MAX_ALERT_HEIGHT_PART - 240));
        // the layout that the limit causes, in the same order: no second change
        measure(667, 240 + textMaxHeight, textMaxHeight, order);
        expect(changes).toHaveLength(1);
    });

    it('works the limit out one time for the events of one layout', () => {
        const { alert, parts } = mount();
        const fit = jest.spyOn(alert, 'fitText');
        const { tree, card, scroll } = parts();
        tree.props.onLayout(layout(667));
        card.props.onLayout(layout(740));
        scroll.props.onLayout(layout(500));
        expect(fit).not.toHaveBeenCalled();
        jest.runOnlyPendingTimers();
        expect(fit).toHaveBeenCalledTimes(1);
    });

    it('an alert that goes away does not work on a layout that is still to come', () => {
        const { alert, changes, parts } = mount();
        const { tree, card, scroll } = parts();
        tree.props.onLayout(layout(667));
        card.props.onLayout(layout(740));
        scroll.props.onLayout(layout(500));
        alert.componentWillUnmount();
        jest.runOnlyPendingTimers();
        expect(changes).toEqual([]);
    });

    it('a caller that gives its own text element: as before, not wrapped, never a limit', () => {
        const element = { type: 'CustomText', props: { children: 'own element' } };
        const { changes, parts } = mount({ text: element });
        const { tree, scroll, card } = parts();

        expect(scroll).toBeUndefined();
        expect(findAll(tree, 'CustomText')).toHaveLength(1);
        tree.props.onLayout(layout(667));
        card.props.onLayout(layout(900));
        expect(changes).toEqual([]);
    });
});
