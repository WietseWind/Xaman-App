/* eslint-disable max-len */
/**
 * Licence texts: read them, name them, find the copyright lines (issue 645).
 *
 * Pure functions, no file access: the collectors and the unit tests use them.
 */
const crypto = require('node:crypto');

/** One form for every text: LF line ends, no BOM, no spaces at a line end, no empty lines at the start or the end. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const FORM_FEED = String.fromCharCode(12);

const normalizeText = (text) => {
    const raw = String(text);
    return (raw.startsWith(BYTE_ORDER_MARK) ? raw.slice(1) : raw)
        .replace(/\r\n?/g, '\n')
        .split(FORM_FEED)
        .join('\n')
        .replace(/[ \t]+$/gm, '')
        .replace(/^\n+/, '')
        .replace(/\n+$/, '');
};

const hashText = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

/** File names that hold a licence text or a notice that must go with the software. */
const LICENCE_FILE =
    /^(?:licen[cs]e|copying|copyright|notice|unlicense|third[-_ ]?party[-_ ]?(?:notices?|licen[cs]es?))(?:$|[-_. ])/i;
const isLicenceFileName = (name) => LICENCE_FILE.test(name) && !/\.(?:js|ts|json|class|png|gif|html?)$/i.test(name);

/**
 * The licences that a text holds, by the fixed sentences of each licence.
 * A text can hold more than one (a notice file with the licences of the parts).
 */
const SIGNATURES = [
    ['Apache-2.0', /Apache License,?\s+Version 2\.0, January 2004/],
    ['MPL-2.0', /Mozilla Public License Version 2\.0\s+=+\s+1\. Definitions/],
    [
        'MIT',
        /Permission is hereby granted, free of charge, to any person obtaining a copy of this (?:software|source file)/i,
    ],
    [
        'ISC',
        /Permission to use, copy, modify, and(?:\/or)? distribute this software for any\s+purpose with or without fee is hereby granted, provided/,
    ],
    [
        '0BSD',
        /Permission to use, copy, modify, and(?:\/or)? distribute this software for any\s+purpose with or without fee is hereby granted\.\s/,
    ],
    ['BSD', /Redistribution and use in source and binary forms, with or without\s+modification, are permitted/],
    ['BSL-1.0', /Boost Software License - Version 1\.0/],
    ['Unlicense', /This is free and unencumbered software released into the public domain/],
    ['CC0-1.0', /CC0 1\.0 Universal/],
    [
        'Unicode-DFS-2016',
        /UNICODE,? INC\. LICENSE AGREEMENT - DATA FILES AND SOFTWARE|obtaining a copy of the Unicode data files/,
    ],
    ['Zlib', /This software is provided 'as-is', without any express or implied\s+warranty/],
    ['EPL-1.0', /Eclipse Public License - v 1\.0/],
    ['CDDL-1.1', /COMMON DEVELOPMENT AND DISTRIBUTION LICENSE \(CDDL\)\s*Version 1\.1/],
    ['CDDL-1.0', /COMMON DEVELOPMENT AND DISTRIBUTION LICENSE \(CDDL\)\s*Version 1\.0/],
    ['UFL-1.0', /UBUNTU FONT LICENCE Version 1\.0/],
    ['OpenSSL', /OpenSSL License\s/],
];

const detectLicences = (text) => {
    const flat = String(text).replace(/[ \t]*\n[ \t>*#/]*/g, ' ');
    const found = [];
    SIGNATURES.forEach(([id, pattern]) => {
        if (!pattern.test(flat)) return;
        if (id === 'BSD') {
            const three =
                /Neither the names? of|may not be used to endorse or promote|may be used to endorse or promote/i.test(
                    flat,
                );
            found.push(three ? 'BSD-3-Clause' : 'BSD-2-Clause');
            return;
        }
        found.push(id);
    });
    return found;
};

/**
 * A notice can name a licence and not hold its text ("Licensed under the Apache License, Version 2.0").
 * That gives the name of the licence. It is not the licence text: the text must still be added.
 */
const REFERENCES = [
    ['Apache-2.0', /Licensed under the Apache License, Version 2\.0/],
    ['MPL-2.0', /subject to the terms of the Mozilla Public License, v\. 2\.0/],
];

const referencedLicences = (text) => {
    const flat = String(text).replace(/[ \t]*\n[ \t>*#/]*/g, ' ');
    return REFERENCES.filter(([, pattern]) => pattern.test(flat)).map(([id]) => id);
};

/** The many ways to write a licence name in a package.json, a podspec or a POM, as one id. `null`: not known. */
const NAMES = [
    [/^apache(?:[- ]2(?:\.0)?| license,? (?:version |v)2(?:\.0)?| software license,? version 2\.0)?$/i, 'Apache-2.0'],
    [/^the apache (?:software )?license,? version 2\.0$/i, 'Apache-2.0'],
    [/^apache 2\.0$/i, 'Apache-2.0'],
    [/^(?:the )?mit(?: license)?(?: \(.*\))?$/i, 'MIT'],
    [/^(?:new bsd license|bsd[- ]3[- ]clause|bsd 3-clause "new" or "revised" license)$/i, 'BSD-3-Clause'],
    [/^bsd[- ]2[- ]clause$/i, 'BSD-2-Clause'],
    [/^isc$/i, 'ISC'],
    [/^0bsd$/i, '0BSD'],
    [/^(?:boost software license|bsl-1\.0)$/i, 'BSL-1.0'],
    [/^zlib$/i, 'Zlib'],
    [/^(?:the )?unlicense$/i, 'Unlicense'],
    [/^(?:cc0 1\.0 universal|cc0-1\.0)$/i, 'CC0-1.0'],
    [/^(?:eclipse public license 1\.0|epl-1\.0)$/i, 'EPL-1.0'],
    [/^(?:mozilla public license 2\.0|mpl-2\.0)$/i, 'MPL-2.0'],
    [/^unicode-dfs-2016$/i, 'Unicode-DFS-2016'],
    [/^public domain$/i, 'Public Domain'],
    [/^cddl \+ gplv2 with classpath exception$/i, 'CDDL-1.1 OR GPL-2.0-only WITH Classpath-exception-2.0'],
];

const canonicalLicenceName = (name) => {
    if (!name) return null;
    const clean = String(name).trim().replace(/\s+/g, ' ');
    const hit = NAMES.find(([pattern]) => pattern.test(clean));
    return hit ? hit[1] : null;
};

/**
 * The licence id to show for a component.
 * The text wins over the declared name when the text is one known licence and the declared name is one other
 * known licence (a package that declares ISC and ships the Apache-2.0 text is shown as Apache-2.0).
 * Returns { licence, mismatch } where mismatch is the declared name when the text won.
 */
const chooseLicence = (declared, texts) => {
    const detected = [];
    texts.forEach((text) => {
        detectLicences(text).forEach((id) => {
            if (!detected.includes(id)) detected.push(id);
        });
    });
    const clean = declared ? String(declared).trim().replace(/\s+/g, ' ') : null;
    if (!clean) {
        // no name and no licence text: a licence that the text names
        const named = detected.length > 0 ? detected : texts.flatMap(referencedLicences);
        const unique = named.filter((id, index) => named.indexOf(id) === index);
        return { licence: unique.length > 0 ? unique.join(' AND ') : null, mismatch: null };
    }

    // a name with AND / OR in it is kept as it is, with each known part in its one form
    if (/ (?:AND|OR) /.test(clean)) {
        const bsd = detected.filter((id) => id.startsWith('BSD-'));
        const parts = clean
            .replace(/^\((.*)\)$/, '$1')
            .split(/ (AND|OR) /)
            .map((part) => {
                if (part === 'AND' || part === 'OR') return part;
                if (/^bsd(?: license)?$/i.test(part) && bsd.length === 1) return bsd[0];
                return canonicalLicenceName(part) || part;
            });
        return { licence: parts.join(' '), mismatch: null };
    }

    const known = canonicalLicenceName(clean);
    if (detected.length === 1 && detected[0] !== known) {
        // a known name that is not the licence of the text is a mismatch; a name that is not a licence id
        // ("BSD", "Google", a sentence) only gives way to the text
        return { licence: detected[0], mismatch: known && !/^BSD/.test(known) ? known : null };
    }
    return { licence: known || clean, mismatch: null };
};

const COPYRIGHT_LINE =
    /^(?:(?:Portions|Parts|Some parts)\s+(?:of this software are\s+)?)?(?:Copyright|\(c\)|©)\s*(?:\(c\)|©|[0-9]{4}|[A-Z])/i;
const NOT_A_HOLDER =
    /\[yyyy\]|\{yyyy\}|<year>|\[year\]|<owner>|\[name of copyright owner\]|\{name of copyright owner\}|<copyright holders?>|copyright (?:notice|holders?|owners?|license|licence|law|statement|and other proprietary|interest|treaty|rights?)\b|^copyright:?$|^copyright \(c\) <|copyright ownership|copyrighted|copyright and related rights/i;

/** The copyright lines of a licence text, as written, without the comment marks in front of them. */
const extractCopyright = (text) => {
    const lines = [];
    String(text)
        .split('\n')
        .forEach((raw) => {
            const line = raw
                .replace(/^[\s>*#/;|-]+/, '')
                .replace(/\s+/g, ' ')
                .replace(/[\s*/]+$/, '')
                .trim();
            if (line.length < 12 || line.length > 300) return;
            if (!COPYRIGHT_LINE.test(line) || NOT_A_HOLDER.test(line)) return;
            if (!lines.includes(line)) lines.push(line);
        });
    return lines;
};

module.exports = {
    normalizeText,
    hashText,
    isLicenceFileName,
    detectLicences,
    referencedLicences,
    canonicalLicenceName,
    chooseLicence,
    extractCopyright,
};
