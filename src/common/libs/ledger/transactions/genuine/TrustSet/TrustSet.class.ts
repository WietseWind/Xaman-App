import BaseGenuineTransaction from '@common/libs/ledger/transactions/genuine/base';

import { Amount, UInt32 } from '@common/libs/ledger/parser/fields';

/* Types ==================================================================== */
import { AmountType } from '@common/libs/ledger/parser/types';
import { TransactionJson, TransactionMetadata } from '@common/libs/ledger/types/transaction';
import { TransactionTypes } from '@common/libs/ledger/types/enums';
import { FieldConfig, FieldReturnType } from '@common/libs/ledger/parser/fields/types';

/* Class ==================================================================== */
class TrustSet extends BaseGenuineTransaction {
    public static Type = TransactionTypes.TrustSet as const;
    public readonly Type = TrustSet.Type;

    public static Fields: { [key: string]: FieldConfig } = {
        LimitAmount: { required: true, type: Amount },
        QualityIn: { type: UInt32 },
        QualityOut: { type: UInt32 },
    };

    declare LimitAmount: FieldReturnType<typeof Amount>;
    declare QualityIn: FieldReturnType<typeof UInt32>;
    declare QualityOut: FieldReturnType<typeof UInt32>;

    constructor(tx?: TransactionJson, meta?: TransactionMetadata) {
        super(tx, meta);

        // set transaction type
        this.TransactionType = TrustSet.Type;
    }

    /**
     * Sets the flags as the value that is signed (issue 905). The `Flags` setter takes names and makes a new
     * number from them; here each bit stays exactly what the caller gives. `undefined` takes the field away.
     */
    setFlagBits(value: number | string | undefined) {
        if (value === undefined) {
            delete this._tx.Flags;
            return;
        }
        const bits = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
        if (typeof bits !== 'number' || !Number.isInteger(bits) || bits < 0 || bits > 0xffffffff) {
            throw new Error('Flags must be a whole number of 32 bits');
        }
        this._tx.Flags = value as number;
    }

    get Currency(): string {
        return (this._tx?.LimitAmount as AmountType).currency;
    }

    get Issuer(): string {
        return (this._tx?.LimitAmount as AmountType).issuer!;
    }

    get Limit(): number {
        return Number((this._tx?.LimitAmount as AmountType).value);
    }
}

/* Export ==================================================================== */
export default TrustSet;
