/**
 * From the records of the collectors to the data file of the app (issue 645).
 *
 * The data file (src/screens/Settings/OpenSourceLicenses/licenses.json):
 *   chunks      : paragraphs of licence texts, each one stored once
 *   texts       : a licence text = a list of chunk numbers (the text is the chunks put together, nothing is lost)
 *   components  : { n: name, v: version, l: licence, c: [copyright lines], t: [text numbers], p: ios | android | both,
 *                   k: kind, i: [libraries that hold it] }
 *
 * Many components have the same licence text, and many texts differ only in the copyright line: with chunks the
 * same paragraph is in the file once.
 */
const { hashText, chooseLicence, extractCopyright } = require('./text');

const FORMAT = 1;
const SEE_TEXT = 'See the text';

const compare = (a, b) => {
    if (a < b) return -1;
    return a > b ? 1 : 0;
};

/** Pieces of a text that give the text again when put together: a paragraph with the empty lines after it. */
const chunksOf = (text) => text.match(/[^\n][\s\S]*?(?:\n{2,}|$)|\n+/g) || [];

const mergePlatform = (a, b) => (a === b ? a : 'both');

/**
 * Records (see collect.js) → { data, report, problems }.
 * Records with `notListed` are not in the data: they are in the report.
 */
const buildData = (records) => {
    const problems = [];
    const merged = new Map();
    const report = { mismatches: [], byHand: [], notListed: [], counts: {} };

    records.forEach((record) => {
        if (record.notListed) {
            report.notListed.push({
                id: record.id,
                name: record.name,
                version: record.version,
                reason: record.notListed,
            });
            return;
        }
        const texts = record.texts.map((entry) => entry.text);
        if (texts.length === 0) {
            // the collector gave the problem already
            return;
        }
        const chosen = chooseLicence(record.declared, texts);
        const { mismatch } = chosen;
        // a notice inside a Google library has a name and a text, and no licence name: the text says it
        const licence = chosen.licence || (record.kind === 'bundled' ? SEE_TEXT : null);
        if (!licence) {
            problems.push({
                id: record.id,
                message: `${record.name} ${record.version}: the licence has no name (no declared licence, and the text is not a known licence)`,
            });
            return;
        }
        if (mismatch) {
            report.mismatches.push({
                id: record.id,
                name: record.name,
                version: record.version,
                declared: mismatch,
                shown: licence,
            });
        }
        if (record.byHand) {
            report.byHand.push({
                id: record.id,
                name: record.name,
                version: record.version,
                why: record.byHand,
                from: record.texts.map((entry) => entry.from),
            });
        }

        const copyright = [];
        (record.copyright || texts.flatMap((text) => extractCopyright(text))).forEach((line) => {
            if (!copyright.includes(line)) copyright.push(line);
        });

        const hashes = texts.map(hashText);
        const key = [record.name, record.version, licence, hashes.join('+')].join('\u0000');
        const existing = merged.get(key);
        if (existing) {
            existing.platform = mergePlatform(existing.platform, record.platform);
            if (record.inside && !existing.inside.includes(record.inside)) existing.inside.push(record.inside);
            // a package of the JS bundle that is also a native module stays an npm package
            if (existing.kind !== 'npm' && record.kind === 'npm') existing.kind = 'npm';
            return;
        }
        merged.set(key, {
            name: record.name,
            version: record.version,
            licence,
            copyright,
            texts,
            platform: record.platform,
            kind: record.kind,
            inside: record.inside ? [record.inside] : [],
        });
    });

    const components = [...merged.values()].sort(
        (a, b) =>
            compare(a.name.toLowerCase(), b.name.toLowerCase()) ||
            compare(a.name, b.name) ||
            compare(a.version, b.version) ||
            compare(a.licence, b.licence) ||
            compare(a.texts.map(hashText).join('+'), b.texts.map(hashText).join('+')),
    );

    const chunks = [];
    const chunkIndex = new Map();
    const texts = [];
    const textIndex = new Map();

    const addText = (text) => {
        if (textIndex.has(text)) return textIndex.get(text);
        const parts = chunksOf(text);
        if (parts.join('') !== text) {
            throw new Error('a licence text does not come back from its chunks');
        }
        const numbers = parts.map((part) => {
            if (!chunkIndex.has(part)) {
                chunkIndex.set(part, chunks.length);
                chunks.push(part);
            }
            return chunkIndex.get(part);
        });
        textIndex.set(text, texts.length);
        texts.push(numbers);
        return texts.length - 1;
    };

    const data = {
        format: FORMAT,
        chunks,
        texts,
        components: components.map((component) => {
            const out = {
                n: component.name,
                v: component.version,
                l: component.licence,
                c: component.copyright,
                t: component.texts.map(addText),
                p: component.platform,
                k: component.kind,
            };
            if (component.inside.length > 0) out.i = component.inside.sort();
            return out;
        }),
    };

    components.forEach((component) => {
        ['ios', 'android'].forEach((platform) => {
            if (component.platform !== platform && component.platform !== 'both') return;
            const key = `${component.kind} ${platform}`;
            report.counts[key] = (report.counts[key] || 0) + 1;
        });
    });

    return { data, report, problems };
};

/** One item on a line: a change of one component is a change of one line. */
const serialize = (data) => {
    const list = (items) => items.map((item) => JSON.stringify(item)).join(',\n');
    return [
        '{',
        `"format": ${JSON.stringify(data.format)},`,
        '"chunks": [',
        `${list(data.chunks)}`,
        '],',
        '"texts": [',
        `${list(data.texts)}`,
        '],',
        '"components": [',
        `${list(data.components)}`,
        ']',
        '}',
        '',
    ].join('\n');
};

/** The whole text of text number `index` of a data file. */
const textOf = (data, index) => data.texts[index].map((chunk) => data.chunks[chunk]).join('');

module.exports = { FORMAT, chunksOf, buildData, serialize, textOf };
