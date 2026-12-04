#!/usr/bin/env node
/**
 * The list behind Settings > Open Source Licenses (issue 645).
 *
 *   node scripts/oss-licenses.js generate [--only js,ios,android] [--maps <dir>] [--classpath <file>] [--online]
 *   node scripts/oss-licenses.js check [--strict] [--maps <dir>] [--classpath <file>] [--online]
 *   node scripts/oss-licenses.js report
 *
 * generate  makes the data file of the app and the state file from what is installed:
 *             js       the npm packages that Metro puts in the iOS and the Android bundle (it makes both bundles)
 *             ios      the pods of ios/Podfile.lock (needs ios/Pods)
 *             android  the release runtime classpath (needs Gradle and the Android SDK)
 *           and from the hand-kept file scripts/oss-licenses/manual.json (always).
 *           With --only, the other sources stay as they are in the state file.
 * check     fails (exit 1) when the committed files are not what generate gives, when a component that ships has no
 *           entry or no licence text, or when the hand-kept file names something that is no longer there.
 *           Without --strict it needs only node_modules: it makes the npm and the hand-kept part again, and for the
 *           bundle list, the pods and the Android libraries it checks that their inputs did not change (lock files,
 *           Gradle files, patches, the packages that src/ imports). The pre-commit hook and the unit tests run it.
 *           With --strict it makes everything again (Metro, ios/Pods, Gradle) and compares: for a pull request
 *           that changes a dependency, and before a store build.
 * report    prints the numbers and the lists for a pull request.
 *
 * --maps <dir>        use <dir>/ios.map and <dir>/android.map (Metro source maps) and do not make the bundles
 * --classpath <file>  use this output of classpath.init.gradle and do not start Gradle
 * --online            let Gradle use the network (default: --offline)
 *
 * Files:
 *   scripts/oss-licenses/manual.json                         hand-kept: vendored code, fonts, data, missing texts
 *   scripts/oss-licenses/texts/                              licence texts for manual.json
 *   scripts/oss-licenses/state.json                          made by generate: what was found, and the input marks
 *   src/screens/Settings/OpenSourceLicenses/licenses.json    made by generate: what the app shows
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const { hashText } = require('./oss-licenses/text');
const collect = require('./oss-licenses/collect');
const { buildData, serialize, textOf } = require('./oss-licenses/build');

const ROOT = path.join(__dirname, '..');
const FILES = {
    manual: 'scripts/oss-licenses/manual.json',
    state: 'scripts/oss-licenses/state.json',
    data: 'src/screens/Settings/OpenSourceLicenses/licenses.json',
};
const SOURCES = ['js', 'ios', 'android'];

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
const shaFile = (root, file) =>
    fs.existsSync(path.join(root, file)) ? sha(fs.readFileSync(path.join(root, file))) : 'none';
const readJson = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

/* input marks ==================================================================== */

/** Every package of package-lock.json that is not only for development: `path@version`. */
const productionClosure = (root) => {
    const lock = readJson(root, 'package-lock.json');
    return Object.keys(lock.packages)
        .filter((name) => name !== '' && !lock.packages[name].dev && !lock.packages[name].link)
        .map((name) => `${name}@${lock.packages[name].version}`)
        .sort();
};

const patchMarks = (root) => {
    const dir = path.join(root, 'patches');
    const marks = {};
    if (fs.existsSync(dir)) {
        fs.readdirSync(dir)
            .filter((file) => file.endsWith('.patch'))
            .sort()
            .forEach((file) => {
                marks[file] = shaFile(root, `patches/${file}`);
            });
    }
    return marks;
};

const walk = (dir, visit) => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === '__tests__' || entry.name === '__mocks__' || entry.name === 'node_modules') return;
            walk(full, visit);
        } else if (/\.(?:tsx?|jsx?)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
            visit(full);
        }
    });
};

const IMPORT = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*|^\s*import\s+)['"]([^'"./][^'"]*)['"]/gm;

/** The names of the packages that the app code imports (the first part of every import that is not a path). */
const importedPackages = (root) => {
    const names = new Set();
    const read = (file) => {
        const source = fs.readFileSync(file, 'utf8');
        [...source.matchAll(IMPORT)].forEach((hit) => {
            const parts = hit[1].split('/');
            names.add(parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
        });
    };
    walk(path.join(root, 'src'), read);
    ['index.js', 'global.ts', 'debug.ts'].forEach((file) => {
        if (fs.existsSync(path.join(root, file))) read(path.join(root, file));
    });
    return [...names].sort();
};

/**
 * What decides the result of a source, as short marks. When a mark changes, that source must be made again.
 * js: Metro picks the bundle packages from the installed production packages, the patches, the Metro / Babel
 * configuration, and from what the app code imports.
 */
const inputMarks = (root) => {
    const closure = sha(JSON.stringify(productionClosure(root)));
    const patches = sha(JSON.stringify(patchMarks(root)));
    return {
        js: {
            packages: closure,
            patches,
            config: sha(
                ['metro.config.js', 'babel.config.js', 'index.js'].map((file) => shaFile(root, file)).join(' '),
            ),
            imports: sha(JSON.stringify(importedPackages(root))),
        },
        ios: { podfileLock: shaFile(root, 'ios/Podfile.lock'), packages: closure },
        android: {
            gradle: sha(
                [
                    'android/build.gradle',
                    'android/app/build.gradle',
                    'android/settings.gradle',
                    'android/gradle.properties',
                ]
                    .map((file) => shaFile(root, file))
                    .join(' '),
            ),
            packages: closure,
            patches,
        },
    };
};

const MARK_HINTS = {
    'js.packages': 'package-lock.json has other production packages',
    'js.patches': 'patches/ changed',
    'js.config': 'metro.config.js, babel.config.js or index.js changed',
    'js.imports': 'the app code imports another set of packages',
    'ios.podfileLock': 'ios/Podfile.lock changed',
    'ios.packages': 'package-lock.json has other production packages (local pods take their licence from them)',
    'android.gradle': 'a Gradle file in android/ changed',
    'android.packages': 'package-lock.json has other production packages (they bring Android libraries)',
    'android.patches': 'patches/ changed (a patch can change the Gradle file of a package)',
};

/* the tools that give the inputs ==================================================================== */

const bundledPackages = (root, options) => {
    let dir = options.maps;
    let temporary = null;
    if (!dir) {
        temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-oss-maps-'));
        dir = temporary;
        ['ios', 'android'].forEach((platform) => {
            process.stderr.write(`oss-licenses: making the ${platform} bundle to read its module list…\n`);
            execFileSync(
                process.execPath,
                [
                    path.join(root, 'node_modules/@expo/cli/build/bin/cli'),
                    'export:embed',
                    '--platform',
                    platform,
                    '--dev',
                    'false',
                    '--entry-file',
                    'index.js',
                    '--bundle-output',
                    path.join(dir, `${platform}.jsbundle`),
                    '--sourcemap-output',
                    path.join(dir, `${platform}.map`),
                    '--assets-dest',
                    path.join(dir, `assets-${platform}`),
                ],
                { cwd: root, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'ignore', 'inherit'] },
            );
        });
    }
    const bundled = {};
    ['ios', 'android'].forEach((platform) => {
        const map = JSON.parse(fs.readFileSync(path.join(dir, `${platform}.map`), 'utf8'));
        collect.packagesOfSourceMap(map).forEach((packagePath) => {
            bundled[packagePath] = bundled[packagePath] && bundled[packagePath] !== platform ? 'both' : platform;
        });
    });
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
    return bundled;
};

const androidClasspath = (root, options) => {
    if (options.classpath) return JSON.parse(fs.readFileSync(options.classpath, 'utf8'));
    const output = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xaman-oss-gradle-')), 'classpath.json');
    process.stderr.write('oss-licenses: asking Gradle for the release runtime classpath…\n');
    const args = [
        '--init-script',
        path.join(root, 'scripts/oss-licenses/classpath.init.gradle'),
        ':app:xamanOssClasspath',
        `-PxamanOssOutput=${output}`,
        '--quiet',
    ];
    if (!options.online) args.unshift('--offline');
    execFileSync('./gradlew', args, { cwd: path.join(root, 'android'), stdio: ['ignore', 'ignore', 'inherit'] });
    const classpath = JSON.parse(fs.readFileSync(output, 'utf8'));
    fs.rmSync(path.dirname(output), { recursive: true, force: true });
    return classpath;
};

/* state ==================================================================== */

const NOTICES = '!third_party_licenses.txt';

/**
 * A record without its texts: the state file keeps where a text came from and its hash.
 * The notices inside the Google libraries are many: each one is a short line,
 * { b: [library, version, name, hash] }.
 */
const slim = (record) => {
    const { texts, ...rest } = record;
    if (record.kind === 'bundled') {
        const from = texts[0].from.slice(0, -NOTICES.length);
        const line = [record.inside, from.slice(record.inside.length + 1), record.name, hashText(texts[0].text)];
        // a fixed licence text that goes with the notice: [file, hash]
        texts.slice(1).forEach((entry) => line.push([entry.from, hashText(entry.text)]));
        return { b: line };
    }
    const out = { ...rest };
    Object.keys(out).forEach((key) => {
        if (out[key] === null || out[key] === undefined) {
            delete out[key];
        }
    });
    if (texts) {
        out.texts = texts.map((entry) => ({ from: entry.from, hash: hashText(entry.text) }));
    }
    return out;
};

const unslim = (record) => {
    if (!record.b) {
        return record;
    }
    const [inside, version, name, hash, ...more] = record.b;
    return {
        id: `maven:${inside}#${name}`,
        name,
        version: '',
        declared: null,
        texts: [
            { from: `${inside}:${version}${NOTICES}`, hash },
            ...more.map(([from, extraHash]) => ({ from, hash: extraHash })),
        ],
        kind: 'bundled',
        platform: 'android',
        inside,
    };
};

/** Records of the state file get their texts back from the data file (by hash). */
const fatten = (records, textByHash, problems) =>
    records.map(unslim).map((record) => {
        if (!record.texts) {
            return record;
        }
        const texts = [];
        record.texts.forEach((entry) => {
            if (!textByHash.has(entry.hash)) {
                problems.push({
                    id: record.id,
                    message: `${record.name}: its licence text (${entry.from}) is not in ${FILES.data}`,
                });
                return;
            }
            texts.push({ from: entry.from, text: textByHash.get(entry.hash) });
        });
        return { ...record, texts };
    });

const textsOfData = (data) => {
    const byHash = new Map();
    data.texts.forEach((_, index) => {
        const text = textOf(data, index);
        byHash.set(hashText(text), text);
    });
    return byHash;
};

/** One package and one record on a line: a change of one component is a change of one line. */
const serializeState = (state) => {
    const lines = (items) => items.map((item) => `  ${JSON.stringify(item)}`).join(',\n');
    return [
        '{',
        `"marks": ${JSON.stringify(state.marks)},`,
        `"android": ${JSON.stringify(state.android)},`,
        '"bundle": [',
        lines(
            Object.keys(state.bundle)
                .sort()
                .map((packagePath) => [packagePath, state.bundle[packagePath]]),
        ),
        '],',
        '"ios": [',
        lines(state.records.ios),
        '],',
        '"androidRecords": [',
        lines(state.records.android),
        ']',
        '}',
        '',
    ].join('\n');
};

const readState = (root) => {
    const raw = readJson(root, FILES.state);
    return {
        marks: raw.marks,
        android: raw.android,
        bundle: Object.fromEntries(raw.bundle),
        records: { ios: raw.ios, android: raw.androidRecords },
    };
};

/* the checks on the hand-kept file ==================================================================== */

const FONT_FOLDERS = ['ios/Xaman', 'android/app/src/main'];
const FONT_FILE = /\.(?:otf|ttf|ttc|woff2?)$/i;

/** Every font file that goes into an app: repository paths, sorted. */
const fontFiles = (root) => {
    const found = [];
    const visit = (dir) => {
        fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                visit(full);
            } else if (FONT_FILE.test(entry.name)) {
                found.push(path.relative(root, full).split(path.sep).join('/'));
            }
        });
    };
    FONT_FOLDERS.forEach((folder) => {
        if (fs.existsSync(path.join(root, folder))) {
            visit(path.join(root, folder));
        }
    });
    return found.sort();
};

/**
 * (c) of issue 645: an entry of the hand-kept file must still be about something that is there.
 * `present` of a component: paths of this repository, or `text:<file>::<words>` (the file has these words).
 */
const checkManual = (root, manual, records, classpath, problems) => {
    (manual.components || []).forEach((entry) => {
        if (!Array.isArray(entry.present) || entry.present.length === 0) {
            problems.push({
                id: `manual:${entry.name}`,
                message: `${entry.name}: manual.json must say in "present" where this component is in the repository`,
            });
            return;
        }
        entry.present.forEach((mark) => {
            if (mark.startsWith('text:')) {
                const [file, words] = mark.slice('text:'.length).split('::');
                const full = path.join(root, file);
                if (!fs.existsSync(full) || !fs.readFileSync(full, 'utf8').includes(words)) {
                    problems.push({
                        id: `manual:${entry.name}`,
                        message: `${entry.name} is in manual.json, and ${file} no longer has "${words}". Remove the entry or correct it`,
                    });
                }
            } else if (!fs.existsSync(path.join(root, mark))) {
                problems.push({
                    id: `manual:${entry.name}`,
                    message: `${entry.name} is in manual.json, and ${mark} is no longer there. Remove the entry or correct it`,
                });
            }
        });
    });

    const ids = records.map((record) => record.id);
    const names = { npm: new Set(), pod: new Set(), maven: new Set() };
    records.forEach((record) => {
        const [kind, rest] = record.id.split(/:(.*)/);
        if (names[kind]) names[kind].add(rest.split('#')[0]);
    });
    const stale = (table, kind, label) => {
        Object.keys(table || {}).forEach((pattern) => {
            if (![...names[kind]].some((name) => collect.matches(pattern, name))) {
                problems.push({
                    id: `${kind}:${pattern}`,
                    message: `manual.json ("${label}") names ${pattern}, and no such component ships. Remove the entry`,
                });
            }
        });
    };
    // a font file has no lock file: each one must be a font of a component ("fonts": file names, a name can end
    // with *) or be under notListed as font:<file name>
    const fonts = fontFiles(root);
    const fontPatterns = (manual.components || []).flatMap((entry) => entry.fonts || []);
    fonts.forEach((file) => {
        const name = path.basename(file);
        ids.push(`font:${name}`);
        const listed = fontPatterns.some((pattern) => collect.matches(pattern, name));
        if (!listed && !collect.notListed(manual, `font:${name}`)) {
            problems.push({
                id: `font:${name}`,
                message: `the font file ${file} ships and is not in the licence list: name it in "fonts" of a component of manual.json (with its licence text), or under "notListed"`,
            });
        }
    });
    fontPatterns.forEach((pattern) => {
        if (!fonts.some((file) => collect.matches(pattern, path.basename(file)))) {
            problems.push({
                id: `font:${pattern}`,
                message: `manual.json names the font ${pattern} ("fonts"), and no such font file ships. Remove it`,
            });
        }
    });

    stale(manual.npm, 'npm', 'npm');
    stale(manual.pods, 'pod', 'pods');
    stale(manual.maven, 'maven', 'maven');
    (manual.notListed || []).forEach((entry) => {
        if (!ids.some((id) => collect.matches(entry.match, id.split('#')[0]))) {
            problems.push({
                id: entry.match,
                message: `manual.json ("notListed") names ${entry.match}, and no such component ships. Remove the entry`,
            });
        }
    });

    // a prebuilt file on the classpath has no POM: the hand-kept file must say what is inside
    const covered = (manual.components || []).flatMap((entry) => entry.covers || []);
    ((classpath && classpath.files) || []).forEach((file) => {
        const name = path.basename(file);
        if (!covered.includes(name)) {
            problems.push({
                id: `file:${name}`,
                message: `the prebuilt file ${name} is on the Android classpath, and no component of manual.json covers it ("covers")`,
            });
        }
    });
};

/* generate / check ==================================================================== */

const parseArgs = (argv) => {
    const options = {
        command: argv[0],
        only: null,
        strict: false,
        online: false,
        maps: null,
        classpath: null,
        root: ROOT,
    };
    for (let i = 1; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--strict') options.strict = true;
        else if (arg === '--online') options.online = true;
        else if (arg === '--only') options.only = argv[++i].split(',');
        else if (arg === '--maps') options.maps = path.resolve(argv[++i]);
        else if (arg === '--classpath') options.classpath = path.resolve(argv[++i]);
        else if (arg === '--root') options.root = path.resolve(argv[++i]);
        else throw new Error(`unknown option ${arg}`);
    }
    if (options.only && options.only.some((source) => !SOURCES.includes(source))) {
        throw new Error(`--only takes ${SOURCES.join(', ')}`);
    }
    return options;
};

/**
 * Makes everything in memory. `fresh` names the sources to collect from the installed files; the other sources
 * come from the committed state file and data file.
 * Returns { dataText, stateText, state, report, problems }.
 */
const make = (options, fresh) => {
    const { root } = options;
    const problems = [];
    const manual = readJson(root, FILES.manual);
    const hasState = fs.existsSync(path.join(root, FILES.state));
    const oldState = hasState
        ? readState(root)
        : { marks: {}, bundle: {}, android: { files: [] }, records: { ios: [], android: [] } };
    const textByHash = fs.existsSync(path.join(root, FILES.data)) ? textsOfData(readJson(root, FILES.data)) : new Map();
    const marks = inputMarks(root);

    const state = { marks: {}, bundle: oldState.bundle, android: oldState.android, records: {} };

    // npm packages of the JS bundles: the list comes from Metro, the texts always from node_modules
    if (fresh.includes('js')) {
        state.bundle = bundledPackages(root, options);
        state.marks.js = marks.js;
    } else {
        state.marks.js = oldState.marks.js;
    }
    const npm = collect.collectNpm(root, state.bundle, manual, problems);

    let ios;
    if (fresh.includes('ios')) {
        const manifest = path.join(root, 'ios/Pods/Manifest.lock');
        if (
            !fs.existsSync(manifest) ||
            fs.readFileSync(manifest, 'utf8') !== fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8')
        ) {
            throw new Error(
                'ios/Pods is not there or is not the Pods of ios/Podfile.lock: run pod install (needs CocoaPods)',
            );
        }
        ios = collect.collectPods(root, manual, problems);
        state.marks.ios = marks.ios;
    } else {
        ios = fatten(oldState.records.ios, textByHash, problems);
        state.marks.ios = oldState.marks.ios;
    }

    let android;
    let classpath = null;
    if (fresh.includes('android')) {
        classpath = androidClasspath(root, options);
        android = collect.collectAndroid(root, classpath, manual, problems);
        state.android = { files: classpath.files.map((file) => path.basename(file)).sort() };
        state.marks.android = marks.android;
    } else {
        android = fatten(oldState.records.android, textByHash, problems);
        state.marks.android = oldState.marks.android;
    }

    const hand = collect.collectManual(root, manual, problems);
    state.records = { ios: ios.map(slim), android: android.map(slim) };

    const records = [...npm, ...ios, ...android, ...hand];
    checkManual(root, manual, records, { files: state.android.files }, problems);

    const built = buildData(records);
    problems.push(...built.problems);

    return {
        dataText: serialize(built.data),
        stateText: serializeState(state),
        state,
        data: built.data,
        report: { ...built.report, npm: npm.length, ios: ios.length, android: android.length, hand: hand.length },
        problems,
        marks,
    };
};

const printProblems = (problems) => {
    problems.forEach((problem) => process.stderr.write(`  - ${problem.message}\n`));
};

const generate = (options) => {
    const fresh = options.only || SOURCES;
    const made = make(options, fresh);
    if (made.problems.length > 0) {
        process.stderr.write(`oss-licenses: ${made.problems.length} problem(s), nothing was written:\n`);
        printProblems(made.problems);
        return 1;
    }
    fs.mkdirSync(path.dirname(path.join(options.root, FILES.data)), { recursive: true });
    fs.writeFileSync(path.join(options.root, FILES.data), made.dataText);
    fs.writeFileSync(path.join(options.root, FILES.state), made.stateText);
    process.stdout.write(
        `oss-licenses: ${made.data.components.length} components, ${made.data.texts.length} texts, ${Buffer.byteLength(made.dataText)} bytes -> ${FILES.data}\n`,
    );
    return 0;
};

const firstDifference = (a, b) => {
    const left = a.split('\n');
    const right = b.split('\n');
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (left[i] !== right[i]) {
            const cut = (line) => (line === undefined ? '(no line)' : line.slice(0, 160));
            return `line ${i + 1}:\n      committed: ${cut(left[i])}\n      generator: ${cut(right[i])}`;
        }
    }
    return 'no difference';
};

const check = (options) => {
    const { root } = options;
    const problems = [];
    [FILES.manual, FILES.state, FILES.data].forEach((file) => {
        if (!fs.existsSync(path.join(root, file))) {
            problems.push({ message: `${file} is not there: run node scripts/oss-licenses.js generate` });
        }
    });
    if (problems.length > 0) {
        process.stderr.write('oss-licenses: check failed:\n');
        printProblems(problems);
        return 1;
    }

    const made = make(options, options.strict ? SOURCES : []);
    problems.push(...made.problems);

    if (!options.strict) {
        // the inputs of the parts that were not made again must be the inputs of the committed files
        const committed = readState(root).marks;
        const stale = [];
        SOURCES.forEach((source) => {
            Object.keys(made.marks[source]).forEach((key) => {
                if ((committed[source] || {})[key] !== made.marks[source][key]) {
                    if (!stale.includes(source)) {
                        stale.push(source);
                    }
                    problems.push({
                        message: `${MARK_HINTS[`${source}.${key}`]}: the ${source} part of the licence list must be made again`,
                    });
                }
            });
        });
        if (stale.length > 0) {
            const only = stale.length === SOURCES.length ? '' : ` --only ${stale.join(',')}`;
            problems.push({
                message: `Run: node scripts/oss-licenses.js generate${only}   (docs/open-source-licenses.md)`,
            });
        }

        // every pod of the lock file has an entry (also when it is not shown: notListed)
        const lock = collect.parsePodfileLock(fs.readFileSync(path.join(root, 'ios/Podfile.lock'), 'utf8'));
        const pods = new Map(made.state.records.ios.map((record) => [record.name, record.version]));
        lock.names.forEach((name) => {
            if (!pods.has(name)) {
                problems.push({ message: `the pod ${name} of ios/Podfile.lock has no entry in the licence list` });
            } else if (pods.get(name) !== (lock.pods[name] || '')) {
                problems.push({
                    message: `the pod ${name} is ${lock.pods[name]} in ios/Podfile.lock and ${pods.get(name)} in the licence list`,
                });
            }
        });
    }

    const committedData = fs.readFileSync(path.join(root, FILES.data), 'utf8');
    if (committedData !== made.dataText) {
        problems.push({
            message: `${FILES.data} is not what the generator gives, first at ${firstDifference(committedData, made.dataText)}\n    Run: node scripts/oss-licenses.js generate${options.strict ? '' : ' --only js'}`,
        });
    }
    const committedState = fs.readFileSync(path.join(root, FILES.state), 'utf8');
    if (committedState !== made.stateText) {
        problems.push({
            message: `${FILES.state} is not what the generator gives, first at ${firstDifference(committedState, made.stateText)}`,
        });
    }

    if (problems.length > 0) {
        process.stderr.write(`oss-licenses: check failed (${problems.length}):\n`);
        printProblems(problems);
        return 1;
    }
    if (options.strict) {
        process.stdout.write('oss-licenses: the committed list is what the generator gives (all sources made again)\n');
    }
    return 0;
};

const report = (options) => {
    const made = make(options, []);
    const lines = [];
    const { data } = made;
    lines.push(
        `components in the list: ${data.components.length} (texts: ${data.texts.length}, paragraphs: ${data.chunks.length})`,
    );
    lines.push(`data file: ${Buffer.byteLength(made.dataText)} bytes`);
    ['ios', 'android'].forEach((platform) => {
        lines.push(
            `shown on ${platform}: ${data.components.filter((component) => component.p === platform || component.p === 'both').length}`,
        );
    });
    lines.push('', 'by kind and platform:');
    Object.keys(made.report.counts)
        .sort()
        .forEach((key) => lines.push(`  ${key}: ${made.report.counts[key]}`));
    const licences = {};
    data.components.forEach((component) => {
        licences[component.l] = (licences[component.l] || 0) + 1;
    });
    lines.push('', 'by licence:');
    Object.keys(licences)
        .sort((a, b) => licences[b] - licences[a] || a.localeCompare(b))
        .forEach((key) => lines.push(`  ${licences[key]}  ${key}`));
    lines.push('', `text written or named by hand (${made.report.byHand.length}):`);
    made.report.byHand.forEach((entry) =>
        lines.push(`  ${entry.id} ${entry.version}: ${entry.why} [${entry.from.join(', ')}]`),
    );
    lines.push('', `declared licence is not the licence of the text (${made.report.mismatches.length}):`);
    made.report.mismatches.forEach((entry) =>
        lines.push(`  ${entry.id} ${entry.version}: declared ${entry.declared}, text and list: ${entry.shown}`),
    );
    lines.push('', `not listed (${made.report.notListed.length}):`);
    made.report.notListed.forEach((entry) => lines.push(`  ${entry.id} ${entry.version}`));
    if (made.problems.length > 0) {
        lines.push('', `problems (${made.problems.length}):`);
        made.problems.forEach((problem) => lines.push(`  ${problem.message}`));
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
};

const main = (argv) => {
    const options = parseArgs(argv);
    if (options.command === 'generate') return generate(options);
    if (options.command === 'check') return check(options);
    if (options.command === 'report') return report(options);
    process.stderr.write(
        'usage: node scripts/oss-licenses.js generate | check [--strict] | report   (see the head of the file)\n',
    );
    return 2;
};

if (require.main === module) {
    try {
        process.exit(main(process.argv.slice(2)));
    } catch (error) {
        process.stderr.write(`oss-licenses: ${error.message}\n`);
        process.exit(1);
    }
}

module.exports = { main, make, inputMarks, importedPackages, productionClosure, checkManual, FILES };
