/**
 * Common base transaction
 */

import { TransactionType, AccountID, Amount, UInt32, Hash256, STArray, Blob } from '@common/libs/ledger/parser/fields';
import { Flags, Signers, Memos, HookParameters } from '@common/libs/ledger/parser/fields/codec';

/* Types ==================================================================== */
import { FieldConfig, FieldReturnType } from '@common/libs/ledger/parser/fields/types';
import { TransactionJson, TransactionMetadata } from '@common/libs/ledger/types/transaction';
import { createPropertyConfig } from '@common/libs/ledger/parser/fields/factory';
import { InstanceTypes } from '@common/libs/ledger/types/enums';
import { binary, XrplDefinitions } from 'xrpl-accountlib';
import NetworkService from '@services/NetworkService';
import LoggerService from '@services/LoggerService';
import Localize from '@locale';
import {
    definitionExtraFields,
    definitionJson,
    ExtraField,
    unsupportedDefinitionFields,
} from '@common/libs/ledger/utils/definitionFields';
import {
    compareWithBytes, notSignedAsShownText, shortList, UnknownRequestNames,
} from '@common/libs/ledger/utils/signedAsShown';

export abstract class BaseTransaction {
    InstanceType!: InstanceTypes;

    protected _tx!: TransactionJson | Record<string, never>;
    protected _meta!: TransactionMetadata | Record<string, never>;

    public _txFilter?: Function;
    private signingDefinitions?: XrplDefinitions;
    private signingNetworkId?: number;
    private signingNetworkKey?: string;

    get SigningDefinitions(): XrplDefinitions {
        if (!this.signingDefinitions) {
            this.signingDefinitions = NetworkService.getNetworkDefinitions() ||
                new XrplDefinitions(binary.DEFAULT_DEFINITIONS);
            try {
                this.signingNetworkId = NetworkService.getNetworkId();
                this.signingNetworkKey = NetworkService.getNetwork()?.id?.toString();
            } catch {
                // Ledger history can be read before a network is initialized.
                // Actual signing still requires a connected network below.
            }
        }
        return this.signingDefinitions;
    }

    inheritSigningContext(transaction: BaseTransaction): void {
        this.signingDefinitions = transaction.SigningDefinitions;
        this.signingNetworkId = transaction.signingNetworkId;
        this.signingNetworkKey = transaction.signingNetworkKey;
    }

    assertSigningContext(): void {
        // no signature on a node whose definitions do not agree with the built-in table (issue 627)
        if (NetworkService.hasRejectedDefinitions?.()) {
            throw new Error(Localize.t('payload.nodeDefinitionsRejected'));
        }
        const definitions = this.SigningDefinitions;
        const current = NetworkService.getNetworkDefinitions();
        if (this.signingNetworkId !== NetworkService.getNetworkId() ||
            this.signingNetworkKey !== NetworkService.getNetwork()?.id?.toString() ||
            (current && definitions.getHash?.() !== current.getHash?.())) {
            throw new Error(Localize.t('payload.definitionsChanged'));
        }
    }

    protected get DeclaredFields(): string[] {
        const model = this.constructor as typeof BaseTransaction;
        return Object.keys({ ...model.CommonFields, ...model.Fields });
    }

    protected definitionJson(json: Record<string, any>): TransactionJson {
        return definitionJson(json, this.SigningDefinitions, this.DeclaredFields) as TransactionJson;
    }

    get ExtraFields(): ExtraField[] {
        return definitionExtraFields(this.JsonForSigning, this.SigningDefinitions, this.DeclaredFields);
    }

    unsignableFields(): string[] {
        return unsupportedDefinitionFields(this.JsonForSigning, this.SigningDefinitions);
    }

    /**
     * The JSON for signing, with all that the request has inside its objects and lists. The review reads those
     * from the request (the memos, the signers, the inner transactions of a Batch), so a name inside them that
     * the bytes would not carry has to be found. The bytes of this JSON are the bytes of the JSON for signing.
     */
    protected get JsonAsShown(): Record<string, any> {
        const request = (this._tx ?? {}) as Record<string, any>;
        return Object.fromEntries(Object.entries(this.JsonForSigning).map(([name, value]) => [
            name,
            value && typeof value === 'object' && request[name] && typeof request[name] === 'object'
                ? request[name] : value,
        ]));
    }

    // the names at the top of the request that are not in the JSON for signing and that the definitions do not
    // have: no table knows them, and the review does not show them
    protected get NamesNotKnown(): string[] {
        const request = (this._tx ?? {}) as Record<string, any>;
        const signing = this.JsonForSigning as Record<string, any>;
        const fields = this.SigningDefinitions?.field as unknown as Record<string, { isSerialized?: boolean }>;
        return Object.keys(request).filter((name) =>
            request[name] !== undefined && !Object.prototype.hasOwnProperty.call(signing, name) &&
            !(fields && Object.prototype.hasOwnProperty.call(fields, name)) && name !== 'hash');
    }

    /**
     * The transaction that is shown is the transaction that is signed: every name of the JSON for signing, at
     * every depth, is in the bytes with its value (issue 627). Called before each signature.
     * @param atReview where the review is prepared: a JSON that the codec can not make into bytes yet is left
     * to the check before the signature
     */
    assertSigningFields(atReview = false): void {
        const unsupported = this.unsignableFields();
        if (unsupported.length) {
            if (atReview) return; // the review says so itself, and the signature is refused
            throw new Error(`Xaman cannot sign this transaction yet: it carries ${unsupported.join(', ')}.`);
        }
        let result: ReturnType<typeof compareWithBytes>;
        try {
            result = compareWithBytes(this.JsonAsShown, this.SigningDefinitions);
        } catch (error) {
            if (atReview) return;
            throw error;
        }
        // Names of the request that no table knows and that the review does not show: at the top the
        // transaction class leaves them out, inside an object the codec does. As before, with a log line.
        const notKnown = [...this.NamesNotKnown, ...result.notKnown];
        if (notKnown.length && !atReview) {
            LoggerService.createLogger('Signing')
                .warn(`Names of the request that are not signed (no table knows them): ${shortList(notKnown)}`);
        }
        const fields = UnknownRequestNames.mode === 'refuse' ? [...result.notAsShown, ...notKnown] : result.notAsShown;
        if (fields.length) throw new Error(notSignedAsShownText(fields));
    }

    public static Fields: { [key: string]: FieldConfig } = {};
    public static CommonFields: { [key: string]: FieldConfig } = {
        hash: { required: true, type: Hash256 },
        TransactionType: { required: true, type: TransactionType },
        Account: { required: true, type: AccountID },
        Sequence: { required: true, type: UInt32 },
        LastLedgerSequence: { required: true, type: UInt32 },

        SourceTag: { type: UInt32 },
        Memos: { type: STArray, codec: Memos },
        Flags: { type: UInt32, codec: Flags },
        Signers: { type: STArray, codec: Signers },
        Fee: { type: Amount },
        TicketSequence: { type: UInt32 },
        NetworkID: { type: UInt32 },
        FirstLedgerSequence: { type: UInt32 },
        OperationLimit: { type: UInt32 },
        SigningPubKey: { type: Blob },
        TxnSignature: { type: Blob },
        HookParameters: { type: STArray, codec: HookParameters },
        AccountTxnID: { type: Hash256 },
        PreviousTxnID: { type: Hash256 },
    };

    protected constructor(tx?: TransactionJson, meta?: TransactionMetadata, txFilter?: Function) {
        this._tx = tx ?? {};
        this._meta = meta ?? {};
        this._txFilter = txFilter;

        const fields = {
            ...(this.constructor as typeof BaseTransaction).Fields,
            ...BaseTransaction.CommonFields,
        };

        for (const property of Object.keys(fields)) {
            // get the property config
            const fieldConfig = createPropertyConfig(property, fields[property], this._tx);
            // define the property
            Object.defineProperty(this, property, fieldConfig);
        }
    }

    declare hash: FieldReturnType<typeof Hash256>;
    declare TransactionType: FieldReturnType<typeof TransactionType>;
    declare Account: FieldReturnType<typeof AccountID>;
    declare Sequence: FieldReturnType<typeof UInt32>;
    declare LastLedgerSequence: FieldReturnType<typeof UInt32>;

    declare SourceTag?: FieldReturnType<typeof UInt32>;
    declare Signers?: FieldReturnType<typeof STArray>;
    declare Memos?: FieldReturnType<typeof STArray, typeof Memos>;
    declare Flags?: FieldReturnType<typeof UInt32, typeof Flags>;
    declare Fee?: FieldReturnType<typeof Amount>;
    declare TicketSequence?: FieldReturnType<typeof UInt32>;
    declare NetworkID?: FieldReturnType<typeof UInt32>;
    declare FirstLedgerSequence?: FieldReturnType<typeof UInt32>;
    declare OperationLimit?: FieldReturnType<typeof UInt32>;
    declare SigningPubKey?: FieldReturnType<typeof Blob>;
    declare TxnSignature?: FieldReturnType<typeof Blob>;
    declare HookParameters?: FieldReturnType<typeof STArray, typeof HookParameters>;
    declare AccountTxnID?: FieldReturnType<typeof Hash256>;
    declare PreviousTxnID?: FieldReturnType<typeof Hash256>;

    get JsonForSigning(): TransactionJson {
        throw new Error('Method JsonForSigning not implemented.');
    }

    get JsonRaw(): TransactionJson {
        throw new Error('Method JsonRaw not implemented.');
    }

    get MetaData(): TransactionMetadata | Record<string, never> {
        throw new Error('Method MetaData not implemented.');
    }
}
