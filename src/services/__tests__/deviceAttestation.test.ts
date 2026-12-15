import { NativeModules, Platform } from 'react-native';
import { ApiUrl, Endpoints } from '@common/constants/endpoints';
import Preferences from '@common/libs/preferences';
import ProfileRepository from '@store/repositories/profile';
import ApiService from '@services/ApiService';
import { startDeviceAttestation } from '../deviceAttestation';

jest.mock('@services/ApiService', () => ({ __esModule: true, default: { fetch: jest.fn() } }));
jest.mock('@store/repositories/profile', () => ({ __esModule: true, default: { getProfile: jest.fn() } }));

const fetch = jest.mocked(ApiService.fetch);
const prefs = NativeModules.SharedPreferencesModule;
const challenge = `xaman-v1.${'A'.repeat(43)}`;
const offer = { ios: 'production' as const, android: true };
const finish = () =>
    new Promise<void>((resolve) => {
        setImmediate(resolve);
    });
const originalOS = Platform.OS;
let device = '';
let serial = 0;

beforeEach(() => {
    jest.resetAllMocks();
    serial += 1;
    device = `device-${serial}`;
    Platform.OS = 'ios';
    NativeModules.DeviceAttestationModule = {
        environment: 'production',
        supported: true,
        appAttest: jest.fn().mockResolvedValue({ keyId: 'key', proof: 'object' }),
        playIntegrity: jest.fn().mockResolvedValue('token'),
    };
    jest.mocked(ProfileRepository.getProfile).mockImplementation(() => ({ deviceUUID: device }) as any);
    prefs.get.mockResolvedValue(null);
    prefs.set.mockResolvedValue(true);
    fetch.mockResolvedValueOnce({ deviceAttestation: { challenge, cloudProjectNumber: '123456789' } });
    fetch.mockResolvedValue({ deviceAttestation: { registered: true } });
});

afterAll(() => {
    Platform.OS = originalOS;
    delete NativeModules.DeviceAttestationModule;
});

it.each(['ios', 'android'] as const)(
    'submits one isolated proof on %s and remembers only a server success',
    async (os) => {
        Platform.OS = os;
        const native = NativeModules.DeviceAttestationModule;
        startDeviceAttestation(offer, device);
        startDeviceAttestation(offer, device);
        await finish();
        expect(fetch.mock.calls).toEqual([
            [Endpoints.Ping, 'POST', null, { deviceAttestation: { action: 'challenge', platform: os } }],
            [
                Endpoints.Ping,
                'POST',
                null,
                {
                    deviceAttestation: {
                        action: 'register',
                        platform: os,
                        challenge,
                        ...(os === 'ios' ? { keyId: 'key', proof: 'object' } : { proof: 'token' }),
                    },
                },
            ],
        ]);
        if (os === 'ios') expect(native.appAttest).toHaveBeenCalledWith(challenge, device);
        else expect(native.playIntegrity).toHaveBeenCalledWith(challenge, '123456789');
        expect(prefs.set).toHaveBeenCalledWith(Preferences.keys.DEVICE_ATTESTATION, expect.stringContaining(device));
    },
);

it('skips previous enrollments, absent offers, older binaries, unsupported phones and sandbox mismatches', async () => {
    const native = NativeModules.DeviceAttestationModule;
    startDeviceAttestation(undefined, device);
    startDeviceAttestation({ ios: 'development' }, device);
    native.supported = false;
    startDeviceAttestation(offer, device);
    delete NativeModules.DeviceAttestationModule;
    startDeviceAttestation(offer, device);
    NativeModules.DeviceAttestationModule = { ...native, supported: true };
    expect(prefs.get).not.toHaveBeenCalled();
    prefs.get.mockResolvedValue(`${ApiUrl}/${device}/ios/production`);
    startDeviceAttestation(offer, device);
    await finish();
    expect(fetch).not.toHaveBeenCalled();
});

it('recovers a lost success reply without generating a second key', async () => {
    fetch.mockReset().mockResolvedValue({ deviceAttestation: { registered: true } });
    startDeviceAttestation(offer, device);
    await finish();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(NativeModules.DeviceAttestationModule.appAttest).not.toHaveBeenCalled();
    expect(prefs.set).toHaveBeenCalledTimes(1);
});

it.each(['network', 'native', 'malformed', 'refused', 'changed device'])(
    'does not remember %s failures',
    async (kind) => {
        if (kind === 'network') fetch.mockReset().mockRejectedValue(new Error('offline'));
        if (kind === 'native') NativeModules.DeviceAttestationModule.appAttest.mockRejectedValue(new Error('SDK'));
        if (kind === 'malformed') fetch.mockReset().mockResolvedValue({ deviceAttestation: { challenge: 'bad' } });
        if (kind === 'refused') fetch.mockResolvedValue({ deviceAttestation: { registered: false } });
        if (kind === 'changed device') {
            NativeModules.DeviceAttestationModule.appAttest.mockImplementation(async () => {
                device = 'another';
                return { proof: 'object', keyId: 'key' };
            });
        }
        startDeviceAttestation(offer, device);
        await finish();
        expect(fetch).toHaveBeenCalledTimes(kind === 'refused' ? 2 : 1);
        expect(prefs.set).not.toHaveBeenCalled();
    },
);
