/**
 * The data behind Settings > Open Source Licenses (issue 645).
 *
 * licenses.json is made by scripts/oss-licenses.js from the lock files and the hand-kept list; it is never edited
 * by hand. It holds every component for both platforms; a phone shows the components of its own platform.
 * A licence text is stored as a list of paragraphs ("chunks"), and a paragraph that many texts share is in the
 * file once.
 */
import { Platform } from 'react-native';

/* Types ==================================================================== */
export interface LicenseComponent {
    /** name */
    n: string;
    /** version, can be empty */
    v: string;
    /** licence name */
    l: string;
    /** copyright lines */
    c: string[];
    /** numbers of its licence texts */
    t: number[];
    /** the platform that ships it */
    p: 'ios' | 'android' | 'both';
    /** where it comes from: npm, pod, maven, bundled, vendored, prebuilt, font, data, icons */
    k: string;
    /** the libraries that hold it (a component inside another library) */
    i?: string[];
}

export interface LicensesData {
    format: number;
    chunks: string[];
    texts: number[][];
    components: LicenseComponent[];
}

/* Data ==================================================================== */
let cached: LicensesData | undefined;

/** The file is large: it is read the first time the screen opens, not when the app starts. */
export const getLicensesData = (): LicensesData => {
    if (!cached) {
        // eslint-disable-next-line global-require
        cached = require('./licenses.json') as LicensesData;
    }
    return cached;
};

export const componentsForPlatform = (data: LicensesData, platform: string = Platform.OS): LicenseComponent[] => {
    return data.components.filter((component) => component.p === 'both' || component.p === platform);
};

/**
 * A paragraph as the screen shows it.
 * Licence files have fixed line ends for a wide page. On a phone such a paragraph breaks at two places in each
 * line. A paragraph of plain sentences (no line starts with a space, no list, no short lines before the last one)
 * is shown as one flowing paragraph: the same words in the same order. Every other paragraph is shown as it is.
 */
export const paragraphForDisplay = (chunk: string): string => {
    const text = chunk.replace(/\n+$/, '');
    const lines = text.split('\n');
    if (lines.length < 2) {
        return text;
    }
    const plain = lines.every((line, index) => {
        if (/^\s/.test(line) || /^(?:[-*•+]|\(?[0-9a-zA-Z]{1,3}[.)])\s/.test(line)) {
            return false;
        }
        return index === lines.length - 1 || line.length >= 40;
    });
    return plain ? lines.join(' ') : text;
};

/** The paragraphs of all licence texts of a component, in order. A new text starts with `first: true`. */
export const paragraphsOf = (data: LicensesData, component: LicenseComponent): { text: string; first: boolean }[] => {
    const out: { text: string; first: boolean }[] = [];
    component.t.forEach((textIndex) => {
        data.texts[textIndex].forEach((chunkIndex, position) => {
            const text = paragraphForDisplay(data.chunks[chunkIndex]);
            if (text.trim().length > 0) {
                out.push({ text, first: position === 0 });
            }
        });
    });
    return out;
};

/** The whole licence text number `textIndex`, as it is in the licence file. */
export const fullText = (data: LicensesData, textIndex: number): string => {
    return data.texts[textIndex].map((chunkIndex) => data.chunks[chunkIndex]).join('');
};
