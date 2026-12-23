const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const vm = require('node:vm');
const buildWikiLinks = require('./graph-links');

let app;
let server;
let origin;
let helpers;
let githubLogin = 'snghee';
let originalFetch;
let ownerSessionCookie;
const githubApiCalls = [];

before(async () => {
    process.env.NODE_ENV = 'test';
    const port = await new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const { port: availablePort } = probe.address();
            probe.close(error => error ? reject(error) : resolve(availablePort));
        });
    });
    process.env.PORT = String(port);
    process.env.APP_ORIGIN = `http://127.0.0.1:${port}`;
    process.env.GITHUB_OAUTH_CLIENT_ID = 'test-client-id';
    process.env.GITHUB_OAUTH_CLIENT_SECRET = 'test-client-secret';
    process.env.GITHUB_TOKEN = 'test-service-token';
    originalFetch = global.fetch;
    global.fetch = async (input, options) => {
        const url = new URL(input);
        if (url.hostname === '127.0.0.1') return originalFetch(input, options);
        if (url.hostname === 'github.com') {
            return Response.json({ access_token: 'test-oauth-token' });
        }
        if (url.hostname === 'api.github.com' && url.pathname === '/user') {
            return Response.json({ login: githubLogin });
        }
        if (url.hostname === 'api.github.com' && url.pathname.startsWith('/repos/')) {
            githubApiCalls.push({ url, options });
            if (url.pathname === '/repos/snghee/private_vault/git/trees/main') {
                return Response.json({ tree: [
                    { path: 'my_token/note.md', type: 'blob' },
                    { path: 'outside.md', type: 'blob' },
                    { path: 'my_token/folder', type: 'tree' },
                ] });
            }
            if (url.pathname === '/repos/snghee/private_vault/contents/my_token/note.md') {
                return Response.json({
                    encoding: 'base64',
                    content: Buffer.from('private note').toString('base64'),
                });
            }
            if (url.pathname === '/repos/snghee/Obsidian/contents/new-note.md' && options?.method !== 'PUT') {
                return Response.json({ message: 'Not Found' }, { status: 404 });
            }
            if (url.pathname.startsWith('/repos/snghee/Obsidian/contents/') && options?.method === 'PUT') {
                return Response.json({ content: { sha: 'saved-sha' } }, { status: 201 });
            }
            if (url.pathname.startsWith('/repos/snghee/Obsidian/contents/') && options?.method === 'DELETE') {
                return Response.json({ commit: { sha: 'deleted-sha' } });
            }
            if (url.pathname.startsWith('/repos/snghee/Obsidian/contents/')) {
                return Response.json({ sha: 'existing-sha' });
            }
        }
        throw new Error(`Unexpected test fetch: ${url}`);
    };
    ({ app, ...helpers } = require('./server'));
    server = await new Promise(resolve => {
        const instance = app.listen(port, '127.0.0.1', () => resolve(instance));
    });
    origin = `http://127.0.0.1:${port}`;
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (originalFetch) global.fetch = originalFetch;
});

async function request(path, options = {}) {
    return fetch(`${origin}${path}`, {
        ...options,
        headers: options.headers || {},
    });
}

test('HTML escaping neutralizes quotes in user-controlled text', () => {
    const appScript = fs.readFileSync(require.resolve('./app.js'), 'utf8');
    const match = appScript.match(/function escHtml\(str\) \{[\s\S]*?\n\}/);
    assert.ok(match);
    const context = vm.createContext({});
    vm.runInContext(`${match[0]}; globalThis.escapeHtml = escHtml;`, context);
    assert.equal(
        context.escapeHtml(`<img src="x" onerror='alert(1)'>`),
        '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;'
    );
});

test('collects browser Obsidian drafts for the file menu', () => {
    const appScript = fs.readFileSync(require.resolve('./app.js'), 'utf8');
    const match = appScript.match(/function getObsidianDraftFiles\(\) \{[\s\S]*?\n\}/);
    assert.ok(match);
    const values = new Map([
        ['obsidian_draft:새문서.md', '# 새 문서'],
        ['obsidian_draft:Notes/회의.md', '# 회의'],
        ['other:draft.md', 'ignored'],
    ]);
    const context = vm.createContext({
        localStorage: {
            length: values.size,
            key(index) { return [...values.keys()][index] ?? null; },
        },
    });
    vm.runInContext(`${match[0]}; globalThis.getDraftFiles = getObsidianDraftFiles;`, context);
    assert.deepEqual(JSON.parse(JSON.stringify([...context.getDraftFiles()])), [
        { name: '새문서.md', path: '새문서.md', folder: '루트', draft: true },
        { name: '회의.md', path: 'Notes/회의.md', folder: 'Notes', draft: true },
    ]);
});

test('merges browser drafts into Obsidian file lists without duplicating remote files', () => {
    const appScript = fs.readFileSync(require.resolve('./app.js'), 'utf8');
    const draftFunction = appScript.match(/function getObsidianDraftFiles\(\) \{[\s\S]*?\n\}/);
    const filesFunction = appScript.match(/function getObsidianFiles\(tree\) \{[\s\S]*?\n\}/);
    assert.ok(draftFunction);
    assert.ok(filesFunction);
    const values = new Map([
        ['obsidian_draft:Notes/draft.md', '# draft'],
        ['obsidian_draft:Notes/remote.md', '# old draft'],
    ]);
    const context = vm.createContext({
        localStorage: {
            length: values.size,
            key(index) { return [...values.keys()][index] ?? null; },
        },
    });
    vm.runInContext(
        `${draftFunction[0]}; const _obsPendingFiles = new Set(); ${filesFunction[0]}; globalThis.getFiles = getObsidianFiles;`,
        context
    );
    const files = JSON.parse(JSON.stringify(context.getFiles([
        { type: 'blob', path: 'Notes/remote.md', sha: 'remote-sha' },
        { type: 'blob', path: 'Notes/archive.txt', sha: 'text-sha' },
    ])));
    assert.deepEqual(files.map(({ name, path, isDraft }) => ({ name, path, isDraft })), [
        { name: 'remote.md', path: 'Notes/remote.md', isDraft: false },
        { name: 'draft.md', path: 'Notes/draft.md', isDraft: true },
    ]);
});

test('opening load and delete dialogs leaves the current page unchanged', async () => {
    const appScript = fs.readFileSync(require.resolve('./app.js'), 'utf8');
    const match = appScript.match(/async function loadFile\(filePath, itemName, folder\) \{[\s\S]*?\n\}/);
    assert.ok(match);
    const actions = [];
    const context = vm.createContext({
        contentEl: { innerHTML: 'current page', className: 'content' },
        document: {
            querySelectorAll() { actions.push('hide-graph-controls'); return []; },
            getElementById() { actions.push('hide-dashboard'); return null; },
        },
        openLocalDocument() { actions.push('load-dialog'); },
        showDeleteDialog() { actions.push('delete-dialog'); },
    });
    vm.runInContext(`${match[0]}; globalThis.loadFileForTest = loadFile;`, context);

    await context.loadFileForTest('LOAD_DOC', '불러오기', '파일');
    await context.loadFileForTest('DELETE_FILE', '삭제', '파일');

    assert.deepEqual(actions, ['load-dialog', 'delete-dialog']);
    assert.equal(context.contentEl.innerHTML, 'current page');
});

test('builds graph edges from real Obsidian wikilinks', () => {
    const nodes = [
        { id: 'notes/start', path: 'Notes/Start.md' },
        { id: 'notes/target', path: 'Notes/Target.md' },
        { id: 'archive/target', path: 'Archive/Target.md' },
        { id: 'root', path: 'Root.md' },
    ];
    const contents = new Map([
        ['Notes/Start.md', [
            '---',
            'tags: [design]',
            '---',
            '[[Target#Overview|Friendly name]]',
            '![[../Root]]',
            '[[Archive/Target]]',
            '```md',
            '[[Missing note]]',
            '```',
            '`[[Also missing]]`',
        ].join('\n')],
        ['Notes/Target.md', '[[Start]]'],
        ['Archive/Target.md', ''],
        ['Root.md', ''],
    ]);

    assert.deepEqual(buildWikiLinks(nodes, contents), [
        { source: 'notes/start', target: 'notes/target', type: 'wiki' },
        { source: 'notes/start', target: 'root', type: 'wiki' },
        { source: 'notes/start', target: 'archive/target', type: 'wiki' },
    ]);
});

test('resolves duplicate note names relative to the source folder', () => {
    const nodes = [
        { id: 'notes/home', path: 'Notes/Home.md' },
        { id: 'notes/topic', path: 'Notes/Topic.md' },
        { id: 'archive/topic', path: 'Archive/Topic.md' },
    ];
    const contents = new Map([
        ['Notes/Home.md', '[[Topic]] [[Archive/Topic]]'],
        ['Notes/Topic.md', ''],
        ['Archive/Topic.md', ''],
    ]);

    assert.deepEqual(buildWikiLinks(nodes, contents), [
        { source: 'notes/home', target: 'notes/topic', type: 'wiki' },
        { source: 'notes/home', target: 'archive/topic', type: 'wiki' },
    ]);
});

test('refuses an insecure public origin in production', () => {
    const result = spawnSync(process.execPath, ['-e', "require('./server')"], {
        cwd: __dirname,
        env: {
            ...process.env,
            APP_ORIGIN: 'http://portal.example.com',
            NODE_ENV: 'production',
        },
        encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /APP_ORIGIN must use HTTPS in production/);
});

test('refuses to start in production without GitHub credentials', () => {
    const env = {
        ...process.env,
        APP_ORIGIN: 'https://portal.example.com',
        NODE_ENV: 'production',
    };
    delete env.GITHUB_OAUTH_CLIENT_ID;
    delete env.GITHUB_OAUTH_CLIENT_SECRET;
    delete env.GITHUB_TOKEN;
    const result = spawnSync(process.execPath, ['-e', "require('./server')"], {
        cwd: __dirname,
        env,
        encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /GitHub OAuth credentials and GITHUB_TOKEN are required in production/);
});

test('rejects unauthenticated access to the private GitHub proxy', async () => {
    const response = await request('/api/github/private-vault/tree');
    assert.equal(response.status, 401);
});

test('rejects state-changing requests from an untrusted origin', async () => {
    const response = await request('/api/github/obsidian/contents', {
        method: 'PUT',
        headers: {
            Origin: 'https://attacker.example',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: 'note.md', content: 'text' }),
    });
    assert.equal(response.status, 403);
});

test('rejects hostile origins before parsing oversized request bodies', async () => {
    const response = await request('/api/github/obsidian/contents', {
        method: 'PUT',
        headers: {
            Origin: 'https://attacker.example',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: 'note.md', content: 'x'.repeat(1_050_000) }),
    });
    assert.equal(response.status, 403);
});

test('serves frontend assets without exposing server source files', async () => {
    const styles = await request('/styles.css');
    assert.equal(styles.status, 200);
    assert.match(styles.headers.get('content-type'), /text\/css/);
    assert.match(await styles.text(), /\.hero-graph/);

    const script = await request('/app.js');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.match(await script.text(), /function escHtml/);

    const graphLinks = await request('/graph-links.js');
    assert.equal(graphLinks.status, 200);
    assert.match(await graphLinks.text(), /function buildWikiLinks/);

    const response = await request('/server.js');
    assert.equal(response.status, 404);
});

test('prevents the portal from being embedded in a frame', async () => {
    const response = await request('/');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('strict-transport-security'), null);
    assert.equal(
        response.headers.get('content-security-policy'),
        "base-uri 'self'; object-src 'none'; frame-ancestors 'none'"
    );
    await response.arrayBuffer();
});

test('creates an owner-only session through GitHub OAuth', async () => {
      githubLogin = 'snghee';
      const start = await request('/auth/github', { redirect: 'manual' });
      assert.equal(start.status, 302);
      const authorizeUrl = new URL(start.headers.get('location'));
      assert.equal(authorizeUrl.hostname, 'github.com');
      const state = authorizeUrl.searchParams.get('state');
      const stateCookie = start.headers.getSetCookie()
          .find(cookie => cookie.startsWith('sbj_oauth_state='))
          .split(';')[0];

      const callback = await request(`/auth/github/callback?code=fake-code&state=${state}`, {
          headers: { Cookie: stateCookie },
          redirect: 'manual',
      });
      assert.equal(callback.status, 302);
      const sessionCookie = callback.headers.getSetCookie()
          .find(cookie => cookie.startsWith('sbj_session='))
          .split(';')[0];
      ownerSessionCookie = sessionCookie;
      const me = await request('/api/auth/me', { headers: { Cookie: sessionCookie } });
      assert.equal(me.status, 200);
      assert.deepEqual(await me.json(), { login: 'snghee' });
});

test('marks authenticated local-vault responses as non-cacheable', async () => {
    const response = await request('/api/obsidian-files', {
        headers: { Cookie: ownerSessionCookie },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.json();
});

test('refuses GitHub OAuth sessions for accounts outside the owner allowlist', async () => {
      githubLogin = 'another-user';
      const start = await request('/auth/github', { redirect: 'manual' });
      const authorizeUrl = new URL(start.headers.get('location'));
      const state = authorizeUrl.searchParams.get('state');
      const stateCookie = start.headers.getSetCookie()
          .find(cookie => cookie.startsWith('sbj_oauth_state='))
          .split(';')[0];

      const callback = await request(`/auth/github/callback?code=fake-code&state=${state}`, {
          headers: { Cookie: stateCookie },
          redirect: 'manual',
      });
      assert.equal(callback.status, 403);
      assert.equal(callback.headers.getSetCookie().some(cookie => cookie.startsWith('sbj_session=')), false);
});

test('limits private-vault reads to the private folder', async () => {
    const headers = { Cookie: ownerSessionCookie, 'Sec-Fetch-Site': 'same-origin' };
    const treeResponse = await request('/api/github/private-vault/tree', { headers });
    assert.equal(treeResponse.status, 200);
    assert.deepEqual(await treeResponse.json(), [{ path: 'my_token/note.md' }]);

    const fileResponse = await request('/api/github/private-vault/file?path=my_token%2Fnote.md', { headers });
    assert.equal(fileResponse.status, 200);
    assert.equal(await fileResponse.text(), 'private note');

    const callsBeforeInvalidPath = githubApiCalls.length;
    const invalidResponse = await request('/api/github/private-vault/file?path=my_token%2F..%2Fsecret.md', {
        headers,
    });
    assert.equal(invalidResponse.status, 400);
    assert.equal(githubApiCalls.length, callsBeforeInvalidPath);
});

test('rejects cross-origin protected reads', async () => {
    const response = await request('/api/github/private-vault/tree', {
        headers: { Cookie: ownerSessionCookie, 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(response.status, 403);
});

test('saves and deletes Markdown through the fixed GitHub repository', async () => {
    const headers = {
        Cookie: ownerSessionCookie,
        Origin: origin,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
    };
    const saveResponse = await request('/api/github/obsidian/contents', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ path: 'new-note.md', content: 'hello' }),
    });
    assert.equal(saveResponse.status, 200);
    assert.deepEqual(await saveResponse.json(), { path: 'new-note.md', sha: 'saved-sha' });
    const putCall = githubApiCalls.find(call => call.options?.method === 'PUT');
    assert.ok(putCall);
    assert.equal(putCall.options.headers.Authorization, 'Bearer test-service-token');
    assert.equal(JSON.parse(putCall.options.body).branch, 'main');

    const deleteResponse = await request('/api/github/obsidian/contents', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ path: 'old-note.md' }),
    });
    assert.equal(deleteResponse.status, 200);
    assert.deepEqual(await deleteResponse.json(), { deleted: 'old-note.md' });
});

test('keeps vault paths within the intended directory and private folder', () => {
    assert.equal(helpers.isWithinDirectory('/vault', '/vault/notes/file.md'), true);
    assert.equal(helpers.isWithinDirectory('/vault', '/vault-other/file.md'), false);
    assert.deepEqual(helpers.safeRepoPath('my_token/notes/file.md', 'my_token', null), [
        'my_token',
        'notes',
        'file.md',
    ]);
    assert.equal(helpers.safeRepoPath('my_token/../secret.md', 'my_token', null), null);
    assert.equal(helpers.safeRepoPath('my_token\\secret.md', 'my_token', null), null);
    assert.equal(helpers.safeRepoPath('another_repo/secret.md', 'my_token', null), null);
});
