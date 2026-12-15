import { NativeModules, Platform } from 'react-native';

import { ApiUrl, Endpoints } from '@common/constants/endpoints';
import Preferences from '@common/libs/preferences';
import ProfileRepository from '@store/repositories/profile';
import ApiService from '@services/ApiService';

type Offer = XamanBackend.PingResponse['deviceAttestation'];
type Proof = { proof: string; keyId?: string };

let attempted: string | undefined;

// Only the authenticated API can confirm enrollment. This local marker merely avoids repeat requests.
const enroll = async (offer: Offer, device: string) => {
    const native = NativeModules.DeviceAttestationModule;
    const platform = Platform.OS;
    if (!device || !native || !offer) return;
    if (platform === 'ios') {
        if (!native.supported || !offer.ios || native.environment !== offer.ios) return;
    } else if (platform !== 'android' || offer.android !== true) {
        return;
    }

    const marker = [ApiUrl, device, platform, platform === 'ios' ? offer.ios : 'play'].join('/');
    if (attempted === marker) return;
    attempted = marker;
    if ((await Preferences.get(Preferences.keys.DEVICE_ATTESTATION)) === marker) return;

    const current = () => ProfileRepository.getProfile()?.deviceUUID === device;
    const ping = async (body: object) => {
        if (!current()) return undefined;
        const response = await ApiService.fetch(Endpoints.Ping, 'POST', null, {
            deviceAttestation: { platform, ...body },
        });
        return response?.deviceAttestation;
    };

    let result = await ping({ action: 'challenge' });
    if (result?.registered !== true) {
        const challenge = result?.challenge;
        if (!current() || typeof challenge !== 'string' || !/^xaman-v1\.[A-Za-z0-9_-]{43}$/.test(challenge)) return;

        let proof: Proof;
        if (platform === 'ios') {
            proof = await native.appAttest(challenge, device);
        } else {
            const project = result.cloudProjectNumber;
            if (typeof project !== 'string' || !/^[1-9][0-9]{0,17}$/.test(project)) return;
            proof = { proof: await native.playIntegrity(challenge, project) };
        }
        result = await ping({ action: 'register', challenge, ...proof });
    }

    if (result?.registered === true && current()) {
        await Preferences.set(Preferences.keys.DEVICE_ATTESTATION, marker);
    }
};

// One attempt per process and device. An unsupported phone, a network failure or a missing native
// module (older binary running an OTA update) must never interrupt unlock or leak proof data to logs.
export const startDeviceAttestation = (offer: Offer, device: string) => {
    enroll(offer, device).catch(() => undefined);
};
