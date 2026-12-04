/**
 * Which shipped components the Open Source Licenses screen shows (issue 678).
 *
 * Every record of the collectors (collect.js) gets one scope:
 *   direct      something this app adds for its own functions: what we declare ourselves, or code in this
 *               repository. The screen shows these.
 *   base        the React Native platform base that every React Native app has (scope.json "base"). Not shown.
 *   transitive  what a dependency brings with it (a dependency of a dependency, a notice inside a library).
 *               Not shown.
 *
 * "We declare it ourselves" is read from the files where we declare it:
 *   npm      package.json "dependencies". Only the copy at the top of node_modules: another copy deeper in the tree
 *            is there for a dependency. A package that the app code imports and package.json does not name (the
 *            polyfills of node-libs-browser, xrpl-client of xrpl-accountlib) is the dependency of a dependency.
 *   pods     the DEPENDENCIES of ios/Podfile.lock (the Podfile and the autolinked native modules), not the pods of
 *            scope.json "declaredForBuildSettings". A pod inside an npm package has the scope of that package.
 *   Android  the first-level dependencies of :app on the release runtime classpath (android/app/build.gradle), and
 *            the Maven modules whose POM is in this repository (vendor/). Not: the lines that stand in for the POM
 *            of the local React Native AAR (base), and the lines that only set the version of a module that a
 *            dependency brings (scope.json "declaredForBuildSettings"). A Gradle project has the scope of its npm
 *            package.
 *   manual   a component of manual.json is direct, unless it says "scope" (code inside a binary of another party).
 *
 * The tie rule: what the base brings is base, also when we declare it too. It ships without our line.
 *
 * Then the licence: a direct component whose licence asks for no notice in a compiled app (scope.json
 * "noticeNotNeeded") is not shown either (build.js, noticeNeeded).
 */
const fs = require('node:fs');
const path = require('node:path');

const SCOPES = ['direct', 'base', 'transitive'];

const compareText = (a, b) => {
    if (a < b) return -1;
    return a > b ? 1 : 0;
};

/** `lodash/get` → `lodash`, `@scope/name/file` → `@scope/name` */
const packageNameOf = (specifier) => {
    const parts = specifier.split('/');
    return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

/* npm ==================================================================== */

/** Where Node finds package `name` from the package at `from` (both paths of package-lock.json). */
const resolveLockPackage = (lock, from, name) => {
    let base = from;
    for (;;) {
        const candidate = `${base ? `${base}/` : ''}node_modules/${name}`;
        if (lock[candidate]) return candidate;
        if (!base) return null;
        const cut = base.lastIndexOf('/node_modules/');
        base = cut < 0 ? '' : base.slice(0, cut);
    }
};

/** The packages that `roots` (paths) need at run time, with themselves: dependencies, optional and peer. */
const lockClosure = (lock, roots) => {
    const seen = new Set();
    const todo = roots.filter((root) => lock[root]);
    while (todo.length > 0) {
        const current = todo.pop();
        if (!seen.has(current)) {
            seen.add(current);
            const entry = lock[current];
            const names = Object.keys({
                ...(entry.dependencies || {}),
                ...(entry.optionalDependencies || {}),
                ...(entry.peerDependencies || {}),
            });
            names.forEach((name) => {
                const found = resolveLockPackage(lock, current, name);
                if (found && !seen.has(found)) todo.push(found);
            });
        }
    }
    return seen;
};

/**
 * The npm side. `declared` is the list of package names that we name ourselves.
 * Returns (packagePath) → scope.
 */
const npmScopes = ({ lock, scope, declared }) => {
    const base = lockClosure(
        lock,
        scope.base.npm.roots.map((name) => `node_modules/${name}`),
    );
    const ours = new Set(declared);
    return (packagePath) => {
        if (base.has(packagePath)) return 'base';
        const name = packagePath.slice('node_modules/'.length);
        if (packagePath.startsWith('node_modules/') && !name.includes('/node_modules/') && ours.has(name)) {
            return 'direct';
        }
        return 'transitive';
    };
};

/** The names that we name ourselves on the npm side: package.json "dependencies". */
const declaredNpmNames = ({ packageJson }) => Object.keys(packageJson.dependencies || {}).sort(compareText);

/* pods ==================================================================== */

/**
 * ios/Podfile.lock: the edges between pods ({ pod: [pods] }) and the names of DEPENDENCIES.
 * A subspec (`React-Core/RCTWebSocket`) counts as its pod.
 */
const podGraph = (content) => {
    const edges = {};
    const declared = new Set();
    let section = null;
    let current = null;
    content.split('\n').forEach((line) => {
        const head = line.match(/^([A-Z][A-Z ]+):\s*$/);
        if (head) {
            [, section] = head;
            return;
        }
        if (section === 'PODS') {
            const pod = line.match(/^ {2}- "?([^\s"(]+)/);
            if (pod) {
                [current] = pod[1].split('/');
                edges[current] = edges[current] || [];
                return;
            }
            const needs = line.match(/^ {4}- "?([^\s"(]+)/);
            if (needs && current) {
                const [name] = needs[1].split('/');
                if (name !== current && !edges[current].includes(name)) edges[current].push(name);
            }
        } else if (section === 'DEPENDENCIES') {
            const pod = line.match(/^ {2}- "?([^\s"(]+)/);
            if (pod) declared.add(pod[1].split('/')[0]);
        }
    });
    Object.keys(edges).forEach((name) => edges[name].sort(compareText));
    return { edges, declared: [...declared].sort(compareText) };
};

const closure = (edges, roots) => {
    const seen = new Set();
    const todo = [...roots];
    while (todo.length > 0) {
        const current = todo.pop();
        if (!seen.has(current)) {
            seen.add(current);
            (edges[current] || []).forEach((next) => {
                if (!seen.has(next)) todo.push(next);
            });
        }
    }
    return seen;
};

/**
 * The pod side. `packageOfPod` gives the npm package path of a local pod (or null), `npmScope` the scope of an npm
 * package path. Returns (podName) → scope.
 */
const podScopes = ({ graph, scope, packageOfPod, npmScope }) => {
    const basePackages = scope.base.pods.npmPackages.map((name) => `node_modules/${name}`);
    const roots = Object.keys(graph.edges).filter(
        (name) => scope.base.pods.names.includes(name) || basePackages.includes(packageOfPod(name)),
    );
    const base = closure(graph.edges, roots);
    const onlySettings = new Set(scope.declaredForBuildSettings.pods);
    const declared = new Set(graph.declared);
    return (name) => {
        if (base.has(name)) return 'base';
        const packagePath = packageOfPod(name);
        if (packagePath) return npmScope(packagePath);
        return declared.has(name) && !onlySettings.has(name) ? 'direct' : 'transitive';
    };
};

/* Android ==================================================================== */

/** `group:name` of the Maven modules whose POM is in this repository (vendor/). */
const repositoryMavenModules = (root) => {
    const found = [];
    const visit = (dir) => {
        if (!fs.existsSync(dir)) return;
        fs.readdirSync(dir, { withFileTypes: true })
            .sort((a, b) => compareText(a.name, b.name))
            .forEach((entry) => {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    visit(full);
                } else if (entry.name.endsWith('.pom')) {
                    const xml = fs
                        .readFileSync(full, 'utf8')
                        .replace(/<!--[\s\S]*?-->/g, '')
                        .replace(/<dependencies>[\s\S]*?<\/dependencies>/g, '')
                        .replace(/<dependencyManagement>[\s\S]*?<\/dependencyManagement>/g, '');
                    const own = xml.replace(/<parent>[\s\S]*?<\/parent>/, '');
                    const tag = (text, name) => {
                        const hit = text.match(new RegExp(`<${name}>([^<]*)</${name}>`));
                        return hit ? hit[1].trim() : null;
                    };
                    const parent = (xml.match(/<parent>([\s\S]*?)<\/parent>/) || [])[1] || '';
                    const group = tag(own, 'groupId') || tag(parent, 'groupId');
                    const name = tag(own, 'artifactId');
                    if (group && name) found.push(`${group}:${name}`);
                }
            });
    };
    visit(path.join(root, 'vendor'));
    return [...new Set(found)].sort(compareText);
};

/**
 * The Android side. `graph` is { direct: [keys], edges: { key: [keys] } } of classpath.init.gradle, where a key is
 * `group:name` or `project:<path>`. Returns (group:name) → scope.
 */
const mavenScopes = ({ graph, scope, repositoryModules }) => {
    const base = closure(graph.edges, [...scope.base.maven.roots, ...scope.base.maven.inPlaceOfTheAar.modules]);
    const onlySettings = new Set(scope.declaredForBuildSettings.maven);
    const declared = new Set([
        ...graph.direct.filter((coordinate) => !onlySettings.has(coordinate)),
        ...repositoryModules,
    ]);
    return (coordinate) => {
        if (base.has(coordinate)) return 'base';
        return declared.has(coordinate) ? 'direct' : 'transitive';
    };
};

/* the upstream mark ==================================================================== */

/** The mark of the React Native files that "base.maven.roots" was read from. */
const upstreamMark = (root, files, sha) =>
    sha(
        files
            .map((file) =>
                fs.existsSync(path.join(root, file)) ? sha(fs.readFileSync(path.join(root, file))) : 'none',
            )
            .join(' '),
    );

/* the notice duty ==================================================================== */

/**
 * Does a component with this licence need a notice in a compiled app? `table` is scope.json "noticeNotNeeded".
 * 'A OR B': no notice when one choice needs none. 'A AND B': no notice only when no part needs one. A name that is
 * not a licence id ("See the text") needs one: nothing is dropped on a guess.
 */
const noticeNeeded = (licence, table) => {
    const free = new Set(Object.keys((table && table.licences) || {}));
    const choices = String(licence || '')
        .replace(/^\((.*)\)$/, '$1')
        .split(' OR ')
        .map((choice) => choice.replace(/^\((.*)\)$/, '$1').split(' AND '));
    return !choices.some((parts) => parts.length > 0 && parts.every((part) => free.has(part.trim())));
};

/* all records ==================================================================== */

/**
 * Gives every record its scope. `inputs`: { root, scope, lock (packages of package-lock.json), packageJson,
 * podLock (text of ios/Podfile.lock), podPackages ({ pod: npm package path }), androidGraph }.
 * Returns the records with `scope`, and the problems of the scope file.
 */
const classify = (records, inputs) => {
    const { scope } = inputs;
    const problems = [];
    const npmScope = npmScopes({
        lock: inputs.lock,
        scope,
        declared: declaredNpmNames(inputs),
    });
    const podScope = podScopes({
        graph: podGraph(inputs.podLock),
        scope,
        packageOfPod: (name) => (inputs.podPackages || {})[name] || null,
        npmScope,
    });
    const mavenScope = mavenScopes({
        graph: inputs.androidGraph,
        scope,
        repositoryModules: repositoryMavenModules(inputs.root),
    });

    const out = records.map((record) => {
        let value;
        if (record.kind === 'npm') {
            value = npmScope(record.path);
        } else if (record.kind === 'pod') {
            value = podScope(record.name);
        } else if (record.kind === 'maven') {
            value = mavenScope(record.name);
        } else if (record.kind === 'bundled') {
            // a notice of other software inside a library
            value = 'transitive';
        } else {
            value = record.scope || 'direct';
            if (!SCOPES.includes(value)) {
                problems.push({
                    id: record.id,
                    message: `${record.name}: "scope" in manual.json must be ${SCOPES.join(', ')}`,
                });
            }
        }
        return { ...record, scope: value };
    });
    return { records: out, problems };
};

module.exports = {
    SCOPES,
    packageNameOf,
    resolveLockPackage,
    lockClosure,
    npmScopes,
    declaredNpmNames,
    podGraph,
    podScopes,
    repositoryMavenModules,
    mavenScopes,
    upstreamMark,
    noticeNeeded,
    classify,
};
