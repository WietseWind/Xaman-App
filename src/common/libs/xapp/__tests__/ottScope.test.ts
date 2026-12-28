import {
    isOwnXappHost,
    sameXappSite,
    stripOttUserAgent,
    xappDocumentMayPin,
    XappOttScope,
    xappSiteRoot,
} from '../ottScope';

const realFs = jest.requireActual('fs') as {
    readFileSync: (file: string, encoding: 'utf8') => string;
};
const realPath = jest.requireActual('path') as {
    join: (...parts: string[]) => string;
};

describe('xApp OTT host scope', () => {
    it('treats sandbox domains and their subdomains as own hosts', () => {
        expect(isOwnXappHost('xaman.app')).toBe(true);
        expect(isOwnXappHost('www.xaman.app')).toBe(true);
        expect(isOwnXappHost('Xumm.APP')).toBe(true);
        expect(isOwnXappHost('a.b.xrpl-labs.com.')).toBe(true);
        expect(isOwnXappHost('notxaman.app')).toBe(false);
        expect(isOwnXappHost('xaman.app.evil.com')).toBe(false);
        expect(isOwnXappHost('evil-xrpl-labs.com')).toBe(false);
        expect(isOwnXappHost(null)).toBe(false);
    });

    it('removes only the ott marker from the user agent', () => {
        expect(stripOttUserAgent('xumm/xapp:310 (ott:secret-value)')).toBe('xumm/xapp:310');
        expect(stripOttUserAgent('xumm/xapp:310')).toBe('xumm/xapp:310');
        expect(stripOttUserAgent('xumm/xapp:310 (ott:a) (ott:b)')).toBe('xumm/xapp:310');
        expect(stripOttUserAgent(null)).toBe('');
    });

    it('keeps the token on the sandbox and on the xApp host, not on a CDN', () => {
        const scope = new XappOttScope();

        expect(scope.observe({ host: 'xaman.app', document: true, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'xumm.app', document: true, redirect: true })).toBe(true);
        expect(scope.observe({ host: 'fonts.googleapis.com', document: false, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'xapp.example.com', document: true, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'xapp.example.com', document: false, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'cdn.jsdelivr.net', document: false, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'xumm.app', document: false, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'ads.network', document: true, redirect: false })).toBe(false);
    });

    it('follows direct redirects of the first xApp document and then stops', () => {
        const scope = new XappOttScope();

        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(scope.observe({ host: 'hop.example', document: true, redirect: true })).toBe(true);
        expect(scope.observe({ host: 'fonts.gstatic.com', document: false, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'real.example', document: true, redirect: true })).toBe(true);
        expect(scope.keeps('hop.example')).toBe(true);
        expect(scope.keeps('real.example')).toBe(true);
        expect(scope.observe({ host: 'real.example', document: false, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'later.example', document: true, redirect: true })).toBe(false);
    });

    it('keeps a same-task redirect target and drops it after the next launch', () => {
        const scope = new XappOttScope();

        scope.setToken('xumm/xapp:310 (ott:first)');
        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        scope.noteRedirect('xaman.app', 'app.example.com', true);
        expect(scope.keeps('app.example.com')).toBe(true);
        expect(scope.keeps('cdn.example.com')).toBe(true);
        scope.noteRedirect('app.example.com', 'cdn.jsdelivr.net', false);
        expect(scope.keeps('cdn.jsdelivr.net')).toBe(false);
        scope.noteDocumentStatus(200);
        expect(scope.keeps('app.example.com')).toBe(true);

        // the app sets a new token: a new launch
        scope.setToken('xumm/xapp:310 (ott:second)');
        expect(scope.keeps('app.example.com')).toBe(false);
        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(scope.observe({ host: 'second.example', document: true, redirect: true })).toBe(true);
        expect(scope.keeps('second.example')).toBe(true);
    });

    it('adds a redirect target only for the first document and its chain', () => {
        // own host -> 301 -> app host -> login host -> app host: all part of the first site
        const scope = new XappOttScope();
        scope.setToken('xumm/xapp:310 (ott:first)');
        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        scope.noteRedirect('xaman.app', 'app.example.com', true);
        scope.noteRedirect('app.example.com', 'login.example.org', true);
        scope.noteDocumentStatus(200);
        expect(scope.keeps('app.example.com')).toBe(true);
        expect(scope.keeps('login.example.org')).toBe(true);

        // later: a redirect from the xApp site to another site adds nothing
        scope.observe({ host: 'app.example.com', document: true, redirect: false });
        scope.noteRedirect('app.example.com', 'other.example.net', true);
        expect(scope.keeps('other.example.net')).toBe(false);
        // later: the launch address again, with a 301, adds nothing
        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        scope.noteRedirect('xaman.app', 'second.example.net', true);
        expect(scope.keeps('second.example.net')).toBe(false);
        expect(scope.observe({ host: 'second.example.net', document: true, redirect: false })).toBe(false);
        expect(scope.keeps('app.example.com')).toBe(true);

        // a framed first document that redirects keeps its chain
        const framed = new XappOttScope();
        framed.setToken('xumm/xapp:310 (ott:first)');
        framed.observe({ host: 'xaman.app', document: true, redirect: false });
        framed.noteDocumentStatus(200);
        expect(framed.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        framed.noteRedirect('app.example.com', 'login.example.org', true);
        framed.noteDocumentStatus(200);
        expect(framed.keeps('login.example.org')).toBe(true);
        framed.noteRedirect('login.example.org', 'other.example.net', true);
        expect(framed.keeps('other.example.net')).toBe(false);

        // a redirect from a host that is not ours is not a first site
        const unknown = new XappOttScope();
        unknown.noteRedirect('page.example.net', 'app.example.com', true);
        expect(unknown.keeps('app.example.com')).toBe(false);
    });

    it('does not start again for an own-host document that a page loads later', () => {
        const scope = new XappOttScope();

        scope.setToken('xumm/xapp:310 (ott:first)');
        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(scope.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        scope.noteDocumentStatus(200);
        expect(scope.observe({ host: 'app.example.com', document: false, redirect: false })).toBe(true);

        // the launch address again, in the same view, with the same token
        expect(scope.observe({ host: 'xaman.app', document: true, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'xumm.app', document: true, redirect: true })).toBe(true);
        expect(scope.keeps('app.example.com')).toBe(true);
        expect(scope.observe({ host: 'other.example.net', document: true, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'other.example.net', document: true, redirect: true })).toBe(false);

        // the same token again is not a new launch
        scope.setToken('xumm/xapp:310 (ott:first)');
        expect(scope.keeps('app.example.com')).toBe(true);
        expect(scope.observe({ host: 'other.example.net', document: true, redirect: false })).toBe(false);
    });

    it('starts again when the app sets another token, also when it takes the token away', () => {
        const scope = new XappOttScope();

        scope.setToken('xumm/xapp:310 (ott:first)');
        expect(scope.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        scope.setToken(null);
        expect(scope.keeps('app.example.com')).toBe(false);
        scope.setToken('xumm/xapp:310 (ott:second)');
        expect(scope.observe({ host: 'next.example.org', document: true, redirect: false })).toBe(true);
        expect(scope.keeps('app.example.com')).toBe(false);
    });

    it('lets a frame document become the xApp site only on a page of an own host', () => {
        expect(xappDocumentMayPin('main')).toBe(true);
        expect(xappDocumentMayPin('main', 'app.example.com')).toBe(true);
        expect(xappDocumentMayPin('frame', 'xaman.app')).toBe(true);
        expect(xappDocumentMayPin('frame', 'www.xumm.app')).toBe(true);
        expect(xappDocumentMayPin('frame', 'app.example.com')).toBe(false);
        expect(xappDocumentMayPin('frame', 'xaman.app.example.com')).toBe(false);
        expect(xappDocumentMayPin('frame', null)).toBe(false);
        expect(xappDocumentMayPin('frame')).toBe(false);
        expect(xappDocumentMayPin('unknown', 'xaman.app')).toBe(false);

        // our page shows the xApp in a frame: the frame document is the first site
        const framed = new XappOttScope();
        framed.setToken('xumm/xapp:310 (ott:first)');
        framed.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(
            framed.observe({
                host: 'app.example.com',
                document: xappDocumentMayPin('frame', 'xaman.app'),
                redirect: false,
            }),
        ).toBe(true);
        expect(framed.keeps('api.example.com')).toBe(true);

        // a frame inside another site does not become the first site and gets no token for its address
        const inside = new XappOttScope();
        inside.setToken('xumm/xapp:310 (ott:first)');
        inside.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(
            inside.observe({
                host: 'frame.example.org',
                document: xappDocumentMayPin('frame', 'page.example.net'),
                redirect: false,
            }),
        ).toBe(false);
        expect(inside.keeps('frame.example.org')).toBe(false);
        expect(inside.pinnedHost).toBe(null);
        // the main document after it is still the first site
        expect(inside.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        // a frame of the xApp site keeps the token because of the site, not because of the frame
        expect(
            inside.observe({
                host: 'api.example.com',
                document: xappDocumentMayPin('frame', 'app.example.com'),
                redirect: false,
            }),
        ).toBe(true);
    });

    it('keeps every later call on that domain and its subdomains', () => {
        const scope = new XappOttScope();

        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        expect(scope.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'app.example.com', document: false, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'app.example.com', document: true, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'api.example.com', document: false, redirect: false })).toBe(true);
        expect(scope.observe({ host: 'www.example.com', document: true, redirect: false })).toBe(true);
        expect(scope.keeps('example.com')).toBe(true);
        expect(scope.observe({ host: 'fonts.googleapis.com', document: false, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'other.example.net', document: true, redirect: false })).toBe(false);
    });

    it('does not treat a neighbour on a shared suffix as the same site', () => {
        expect(xappSiteRoot('app.example.co.uk')).toBe('example.co.uk');
        expect(xappSiteRoot('mine.github.io')).toBe('mine.github.io');
        expect(sameXappSite('mine.github.io', 'other.github.io')).toBe(false);
        expect(sameXappSite('api.mine.github.io', 'mine.github.io')).toBe(true);
        expect(sameXappSite('notexample.com', 'example.com')).toBe(false);
        expect(sameXappSite('example.com.evil.com', 'example.com')).toBe(false);
    });

    it('does not let a CDN request close the redirect chain', () => {
        const scope = new XappOttScope();

        scope.observe({ host: 'xaman.app', document: true, redirect: false });
        scope.noteRedirect('xaman.app', 'app.example.com', true);
        expect(scope.observe({ host: 'fonts.googleapis.com', document: false, redirect: false })).toBe(false);
        expect(scope.observe({ host: 'www.example.com', document: true, redirect: false })).toBe(true);
        expect(scope.keeps('www.example.com')).toBe(true);
    });

    it('ships the same own-host list and token pattern in the native webview code', () => {
        const root = realPath.join(__dirname, '../../../../..');
        const javaPath = realPath.join(
            root,
            'node_modules/react-native-webview/android/src/main/java',
            'com/reactnativecommunity/webview/XamanOttScope.java',
        );
        const java = realFs.readFileSync(javaPath, 'utf8');
        const objc = realFs.readFileSync(
            realPath.join(root, 'node_modules/react-native-webview/apple/XamanOttSchemeHandler.m'),
            'utf8',
        );

        for (const source of [java, objc]) {
            expect(source).toContain('xaman.app');
            expect(source).toContain('xumm.app');
            expect(source).toContain('xrpl-labs.com');
            expect(source).toContain('(ott:');
            // no address starts the scope again: the native code has no launch address rule
            expect(source).not.toContain('/detect/xapp');
            expect(source).toContain('setToken');
            expect(source).toContain('github.io');
            expect(source).toContain('co.uk');
        }
    });
});

describe('full public suffix scope', () => {
    it.each([
        ['app.wallet.co.in', 'collector.unrelated.co.in'],
        ['wallet.onrender.com', 'unrelated.onrender.com'],
        ['wallet.com.cn', 'unrelated.com.cn'],
        ['a.foo.ck', 'b.foo.ck'],
        ['app.a.公司.cn', 'collector.b.公司.cn'],
        ['app.a.xn--55qx5d.cn', 'collector.b.xn--55qx5d.cn'],
    ])('isolates %s from %s', (app, collector) => {
        const scope = new XappOttScope();
        scope.observe({ host: app, document: true, redirect: false });
        expect(scope.keeps(collector)).toBe(false);
    });
    it('supports wildcard exceptions without splitting a single registrable site', () => {
        expect(xappSiteRoot('a.www.ck')).toBe('www.ck');
        expect(sameXappSite('a.www.ck', 'b.www.ck')).toBe(true);
        expect(sameXappSite('api.wallet.co.in', 'app.wallet.co.in')).toBe(true);
    });
});
