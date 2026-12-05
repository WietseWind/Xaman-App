import React from 'react';
import renderer from 'react-test-renderer';

import { InfoMessage } from '@components/General';

import NodeDetailsWarning from '../NodeDetailsWarning';

const transactionWith = (names: string[]) => ({ namesWithOtherNodeDetails: () => names }) as any;

describe('the warning at the top of the review for names with other details of the node', () => {
    it('is the warning block of the review (orange, not the red block), with the names only', () => {
        const transaction = transactionWith(['Payment', 'DestinationTag']);
        const tree = renderer.create(<NodeDetailsWarning transaction={transaction} />);
        expect(tree.root.findAllByProps({ testID: 'node-details-warning' }).length).toBeGreaterThan(0);
        const [block] = tree.root.findAllByType(InfoMessage);
        expect(block.props.type).toBe('warning');
        expect(block.props.label).toBe(
            'This node gives other network details than Xaman knows for: Payment, DestinationTag. ' +
            'The signed transaction can differ from what you see here. Sign only if you know why.',
        );
    });

    it('has a short list for many names', () => {
        const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
        const tree = renderer.create(<NodeDetailsWarning transaction={transactionWith(names)} />);
        expect(tree.root.findByType(InfoMessage).props.label).toContain('One, Two, Three, Four, Five (+2).');
    });

    it('is not there for a request without such a name, or for a transaction that has no such list', () => {
        expect(renderer.create(<NodeDetailsWarning transaction={transactionWith([])} />).toJSON()).toBeNull();
        expect(renderer.create(<NodeDetailsWarning transaction={{} as any} />).toJSON()).toBeNull();
        expect(renderer.create(<NodeDetailsWarning />).toJSON()).toBeNull();
    });
});
