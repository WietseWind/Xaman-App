import { Card } from 'tangem-sdk-react-native';

import { AccountModel, CoreModel } from '@store/models';

import { SignableTransaction } from '@common/libs/ledger/transactions/types';
import { SignedObjectType } from '@common/libs/ledger/types';

export enum AuthMethods {
    PIN = 'PIN',
    BIOMETRIC = 'BIOMETRIC',
    PASSPHRASE = 'PASSPHRASE',
    TANGEM = 'TANGEM',
    OTHER = 'OTHER',
}

export interface SignOptions {
    encryptionKey?: string;
    tangemCard?: Card;
}

export enum Steps {
    SelectSigner = 'SelectSigner',
    Authentication = 'Authentication',
}

export interface Props {
    account: AccountModel;
    transaction: SignableTransaction;
    multiSign?: boolean;
    // Only the own key of the account signs: the regular key of the account in the app is not offered. For a
    // change that the own key must sign (the back-up card of an account with its own key).
    ownKeyOnly?: boolean;
    onDismissed: () => void;
    onSign: (signedObject: SignedObjectType, signedServiceFeeObject?: SignedObjectType) => void;
}

export interface State {
    step?: Steps;
    signer?: AccountModel;
    signerDelegate?: AccountModel;
    preferredSigner?: AccountModel;
    coreSettings: CoreModel;
    isSigning: boolean;
}

export interface ContextProps extends State {
    sign: (method: AuthMethods, options: SignOptions) => void;
    onPreferredSignerSelect: (signer: AccountModel) => void;
    onInvalidAuth: (method: AuthMethods, reFocusInput?: () => void) => void;
    dismiss: () => void;
}
