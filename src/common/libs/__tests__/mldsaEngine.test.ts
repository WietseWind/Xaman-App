/* eslint-disable max-len */

/**
 * The ML-DSA engine of the native crypto module (docs/crypto-module.md, "ML-DSA"): checks of the files that
 * need no device.
 *
 * - scripts/crypto-vectors/vectors-mldsa.json (the file that the iOS and the Android tests read) has the cases
 *   of every parameter set, operation and option: a file that lost cases fails here.
 * - The vendored library is the one of the hash list (a changed vendored file fails here).
 * - No test function of the engine can be in a shipped build: the functions that take random bytes of the
 *   caller, or that give an expanded secret key, are inside the test-only parts of the sources, and nothing
 *   in the build files of the app turns those parts on.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const CRYPTO_DIR = path.join(ROOT, 'ios', 'Xaman', 'Libs', 'Security', 'Crypto');
const read = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const exists = (...parts: string[]) => fs.existsSync(path.join(ROOT, ...parts));

type VectorCase = { id: string; p: Record<string, any>; x: string; r?: any; rh?: string; e?: string | null; rnd?: string; skh?: string };
type VectorGroup = { source: string; op: string; common: Record<string, any>; cases: VectorCase[] };

const HASH_BYTES: Record<string, number> = {
    sha224: 28,
    sha256: 32,
    sha384: 48,
    sha512: 64,
    'sha512-224': 28,
    'sha512-256': 32,
    'sha3-224': 28,
    'sha3-256': 32,
    'sha3-384': 48,
    'sha3-512': 64,
    shake128: 32,
    shake256: 64,
};
const SIZES: Record<number, { publicKey: number; secretKey: number }> = {
    44: { publicKey: 1312, secretKey: 2560 },
    65: { publicKey: 1952, secretKey: 4032 },
    87: { publicKey: 2592, secretKey: 4896 },
};

describe('ML-DSA vector file', () => {
    const { groups }: { groups: VectorGroup[] } = JSON.parse(read('scripts', 'crypto-vectors', 'vectors-mldsa.json'));
    const all = groups.flatMap((group) => group.cases.map((entry) => ({ group, entry, params: { ...group.common, ...entry.p } })));

    it('has the cases of every parameter set, operation and option', () => {
        const count = (filter: (item: (typeof all)[number]) => boolean) => all.filter(filter).length;
        expect(all.length).toBeGreaterThanOrEqual(480);
        for (const set of [44, 65, 87]) {
            const ofSet = (op: string) => (item: (typeof all)[number]) => item.group.op === op && item.params.parameterSet === set;
            expect(count(ofSet('mldsaPublicKey'))).toBeGreaterThanOrEqual(25);
            expect(count(ofSet('mldsaSign'))).toBeGreaterThanOrEqual(60);
            expect(count(ofSet('mldsaVerify'))).toBeGreaterThanOrEqual(30);
            const sign = all.filter(ofSet('mldsaSign'));
            // deterministic and hedged (with the random bytes of the case), seed and expanded key
            expect(sign.filter((item) => item.params.deterministic === true && item.entry.rh).length).toBeGreaterThanOrEqual(30);
            expect(sign.filter((item) => item.params.deterministic === false && item.entry.rnd).length).toBeGreaterThanOrEqual(20);
            expect(sign.filter((item) => item.params.seed).length).toBeGreaterThanOrEqual(40);
            expect(sign.filter((item) => item.params.secretKey).length).toBeGreaterThanOrEqual(15);
            // the options, for sign and for verify
            for (const op of ['mldsaSign', 'mldsaVerify']) {
                const list = all.filter(ofSet(op));
                expect(list.filter((item) => item.params.preHash).length).toBeGreaterThanOrEqual(6);
                expect(list.filter((item) => item.params.externalMu).length).toBeGreaterThanOrEqual(10);
                expect(list.filter((item) => item.params.context).length).toBeGreaterThanOrEqual(10);
                expect(list.filter((item) => item.entry.x === 'invalid').length).toBeGreaterThanOrEqual(2);
            }
            expect(all.filter(ofSet('mldsaVerify')).filter((item) => item.entry.x === 'valid').length).toBeGreaterThanOrEqual(10);
        }
        // the official sources
        const sources: Record<string, number> = {
            'acvp ML-DSA-keyGen-FIPS204': 75,
            'acvp ML-DSA-sigGen-FIPS204': 24,
            'acvp ML-DSA-sigGen-FIPS204-tr1': 160,
            'acvp ML-DSA-sigVer-FIPS204': 70,
        };
        for (const [source, least] of Object.entries(sources)) {
            expect(`${source}: ${count((item) => item.group.source === source) >= least}`).toBe(`${source}: true`);
        }
        expect(count((item) => item.group.source.startsWith('wycheproof'))).toBeGreaterThanOrEqual(90);
        // every pre-hash function of FIPS 204 has a case
        const hashes = new Set(all.map((item) => item.params.preHash).filter(Boolean));
        expect([...hashes].sort()).toEqual(Object.keys(HASH_BYTES).sort());
    });

    it('has unique names, and cases of the form that the tests read', () => {
        const names = new Set<string>();
        for (const { group, entry, params } of all) {
            const name = `${group.source} | ${group.op} | ${entry.id}`;
            expect(names.has(name)).toBe(false);
            names.add(name);
            expect(['mldsaPublicKey', 'mldsaSign', 'mldsaVerify']).toContain(group.op);
            expect(['valid', 'invalid']).toContain(entry.x);
            expect([44, 65, 87]).toContain(params.parameterSet);
            if (params.preHash && entry.x === 'valid') expect(params.data.length).toBe(HASH_BYTES[params.preHash] * 2);
            if (params.externalMu && entry.x === 'valid') expect(params.data.length).toBe(128);
            if (group.op === 'mldsaPublicKey') {
                expect(entry.r.length).toBe(SIZES[params.parameterSet].publicKey * 2);
                expect(entry.skh).toMatch(/^[0-9a-f]{64}$/);
            }
            if (group.op === 'mldsaSign' && entry.x === 'valid') {
                expect(entry.rh).toMatch(/^[0-9a-f]{64}$/);
                expect(Boolean(entry.rnd)).toBe(params.deterministic === false);
            }
            if (group.op === 'mldsaSign' && entry.x === 'invalid') expect(['INVALID_INPUT', 'INVALID_KEY']).toContain(entry.e);
            if (group.op === 'mldsaVerify' && entry.x === 'valid') expect(entry.r).toBe(true);
        }
    });
});

describe('ML-DSA engine: the vendored library', () => {
    const readme = fs.readFileSync(path.join(CRYPTO_DIR, 'vendor', 'README.md'), 'utf8');
    const listed = new Map<string, string>();
    for (const match of readme.matchAll(/^([0-9a-f]{64}) {2}(mldsa-native\/\S+)$/gm)) listed.set(match[2], match[1]);

    const files: string[] = [];
    const walk = (directory: string) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            if (entry.isDirectory()) walk(full);
            else files.push(path.relative(path.join(CRYPTO_DIR, 'vendor'), full).split(path.sep).join('/'));
        }
    };
    walk(path.join(CRYPTO_DIR, 'vendor', 'mldsa-native'));

    it('is the set of files of the hash list, unchanged', () => {
        expect(files.length).toBeGreaterThanOrEqual(36);
        expect([...listed.keys()].sort()).toEqual([...files].sort());
        for (const file of files) {
            const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(CRYPTO_DIR, 'vendor', file))).digest('hex');
            expect(`${file} ${hash}`).toBe(`${file} ${listed.get(file)}`);
        }
        expect(readme).toMatch(/pq-code-package\/mldsa-native, commit `[0-9a-f]{40}`/);
    });

    it('is built with every function static, without its own random bytes, in portable C', () => {
        const config = fs.readFileSync(path.join(CRYPTO_DIR, 'MldsaConfig.h'), 'utf8');
        const defines = [...config.matchAll(/^#define (\S+)(?: (.*))?$/gm)].map((match) => `${match[1]}=${match[2] ?? ''}`);
        expect(defines.sort()).toEqual(
            [
                'XAMAN_MLDSA_CONFIG_H=',
                'MLD_CONFIG_MULTILEVEL_BUILD=',
                'MLD_CONFIG_NAMESPACE_PREFIX=xaman_mldsa',
                'MLD_CONFIG_INTERNAL_API_QUALIFIER=static',
                'MLD_CONFIG_EXTERNAL_API_QUALIFIER=static',
                'MLD_CONFIG_NO_RANDOMIZED_API=',
            ].sort(),
        );
    });
});

describe('ML-DSA engine: no test function in a shipped build', () => {
    // the text of a C or Swift source without the parts that only a test build compiles
    const withoutTestParts = (source: string, open: RegExp) => {
        const lines = source.split('\n');
        const kept: string[] = [];
        let depth = 0;
        let removed = 0;
        for (const line of lines) {
            if (depth === 0 && open.test(line)) {
                depth = 1;
                removed += 1;
            } else if (depth > 0) {
                if (/^\s*#if/.test(line)) depth += 1;
                else if (/^\s*#endif/.test(line)) depth -= 1;
            } else {
                kept.push(line);
            }
        }
        expect(depth).toBe(0);
        return { text: kept.join('\n'), removed };
    };
    const TEST_NAMES = /ForTests|testRandom|test_marker|TEST_HOOKS_PRESENT/;

    it('Mldsa.c and Mldsa.h have their test functions only inside XAMAN_MLDSA_TEST_HOOKS', () => {
        for (const file of ['Mldsa.c', 'Mldsa.h']) {
            const source = fs.readFileSync(path.join(CRYPTO_DIR, file), 'utf8');
            // the test: the source has test functions, and the rest of the file has no trace of them
            expect(source).toMatch(TEST_NAMES);
            const { text, removed } = withoutTestParts(source, /^#if defined\(XAMAN_MLDSA_TEST_HOOKS\)$/);
            expect(removed).toBeGreaterThanOrEqual(1);
            expect(text.replace(/\/\/.*$/gm, '')).not.toMatch(TEST_NAMES);
        }
        // the functions of the app take no random bytes: the declaration of XamanMldsaSign has no such parameter
        const header = fs.readFileSync(path.join(CRYPTO_DIR, 'Mldsa.h'), 'utf8');
        const declaration = /int XamanMldsaSign\(([^;]*)\);/.exec(header)![1];
        expect(declaration).not.toMatch(/rnd|random/i);
        // only a DEBUG build of the iOS app turns the test functions on by itself
        expect(header).toContain('#if !defined(XAMAN_MLDSA_TEST_HOOKS) && defined(__APPLE__) && defined(DEBUG) && DEBUG');
        expect(header.match(/#define XAMAN_MLDSA_TEST_HOOKS/g)).toHaveLength(1);
    });

    it('the iOS module has its test functions only inside #if DEBUG', () => {
        const source = read('ios', 'Xaman', 'Libs', 'Security', 'Crypto', 'CryptoPrimitives.swift');
        expect(source).toMatch(/ForTests/);
        const { text, removed } = withoutTestParts(source, /^\s*#if DEBUG$/);
        expect(removed).toBeGreaterThanOrEqual(1);
        expect(text).not.toMatch(/ForTests/);
        // no method of the React Native module is a test function
        expect(read('ios', 'Xaman', 'Libs', 'Security', 'Crypto', 'Crypto.m')).not.toMatch(/ForTests|rnd/);
    });

    it('no build file of the app turns the test functions on', () => {
        const buildFiles = [
            ['ios', 'Xaman.xcodeproj', 'project.pbxproj'],
            ['ios', 'Podfile'],
            ['android', 'app', 'build.gradle'],
            ['android', 'build.gradle'],
            ['android', 'app', 'src', 'main', 'cpp', 'CMakeLists.txt'],
        ];
        let checked = 0;
        for (const parts of buildFiles) {
            if (!exists(...parts)) continue;
            checked += 1;
            // the Android unit tests build the engine for the build machine with the test functions: that
            // is the one place, in a task of its own (see android/app/build.gradle), never in the app library
            const text = read(...parts).replace(/\/\/ mldsa-host-library-begin[\s\S]*?\/\/ mldsa-host-library-end/g, '');
            expect(`${parts.join('/')}: ${/XAMAN_MLDSA_TEST_HOOKS/.test(text)}`).toBe(`${parts.join('/')}: false`);
        }
        expect(checked).toBeGreaterThanOrEqual(3);
    });

    it('the JS layer has no parameter for random bytes or for a test', () => {
        const source = read('src', 'common', 'libs', 'cryptoPrimitives.ts');
        const start = source.indexOf('type MldsaKey');
        const end = source.indexOf('/* Errors');
        expect(start).toBeGreaterThan(0);
        expect(end).toBeGreaterThan(start);
        expect(source.slice(start, end).replace(/\/\/.*$/gm, '')).not.toMatch(/rnd|random|ForTests/i);
    });
});
