const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const configuredAppOrigin = process.env.APP_ORIGIN || `http://localhost:${PORT}`;
const appUrl = new URL(configuredAppOrigin);
if (appUrl.protocol !== 'http:' && appUrl.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must use HTTP or HTTPS.');
}
if (process.env.NODE_ENV === 'production' && appUrl.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must use HTTPS in production.');
}
if (appUrl.pathname !== '/' || appUrl.search || appUrl.hash) {
    throw new Error('APP_ORIGIN must be an origin without a path, query, or fragment.');
}
const APP_ORIGIN = appUrl.origin;
const ALLOWED_USER = (process.env.GITHUB_ALLOWED_USER || 'snghee').toLowerCase();
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
if (process.env.NODE_ENV === 'production' &&
    (!process.env.GITHUB_OAUTH_CLIENT_ID || !process.env.GITHUB_OAUTH_CLIENT_SECRET || !GITHUB_TOKEN)) {
    throw new Error('GitHub OAuth credentials and GITHUB_TOKEN are required in production.');
}
const GITHUB_OWNER = 'snghee';
const GITHUB_REPO = 'Obsidian';
const GITHUB_BRANCH = 'main';
const PRIVATE_REPO = 'private_vault';
const PRIVATE_FOLDER = 'my_token';
const SESSION_COOKIE = 'sbj_session';
const STATE_COOKIE = 'sbj_oauth_state';
const COOKIE_SECURE = appUrl.protocol === 'https:';
const sessions = new Map();
const allowedHosts = new Set([appUrl.host.toLowerCase()]);
const allowedOrigins = new Set([APP_ORIGIN]);

if (!process.env.APP_ORIGIN) {
    allowedHosts.add(`127.0.0.1:${PORT}`);
    allowedOrigins.add(`http://127.0.0.1:${PORT}`);
}

const OBSIDIAN_VAULT = path.resolve(
    process.env.OBSIDIAN_VAULT || 'C:/Users/DAD/옵시디안_정승희/흑요석_정승희'
);

app.disable('x-powered-by');
app.use((req, res, next) => {
    const requestHost = req.get('host')?.toLowerCase();
    if (!requestHost || !allowedHosts.has(requestHost)) {
        return res.status(403).json({ error: '요청 호스트가 허용되지 않습니다.' });
    }
    if (req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
        (req.path.startsWith('/api/') || req.path === '/auth/logout') &&
        !allowedOrigins.has(req.get('origin'))) {
        return res.status(403).json({ error: '요청 출처가 허용되지 않습니다.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (appUrl.protocol === 'https:') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    res.setHeader('Content-Security-Policy', "base-uri 'self'; object-src 'none'; frame-ancestors 'none'");
    next();
});
app.use(express.json({ limit: '1mb' }));

function parseCookies(header = '') {
    return Object.fromEntries(header.split(';').map(part => {
        const separator = part.indexOf('=');
        if (separator < 0) return ['', ''];
        return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    }).filter(([name]) => name));
}

function setCookie(res, name, value, maxAge, cookiePath = '/') {
    const cookie = `${name}=${value}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
        (COOKIE_SECURE ? '; Secure' : '');
    res.append('Set-Cookie', cookie);
}

function clearCookie(res, name, cookiePath = '/') {
    setCookie(res, name, '', 0, cookiePath);
}

function getSession(req) {
    const sessionId = parseCookies(req.get('cookie'))[SESSION_COOKIE];
    if (!sessionId) return null;
    const session = sessions.get(sessionId);
    if (!session || session.expiresAt <= Date.now()) {
        sessions.delete(sessionId);
        return null;
    }
    return session;
}

function requireOwner(req, res, next) {
    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    }
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'GitHub 로그인 후 다시 시도해 주세요.' });
    req.githubLogin = session.login;
    next();
}

function getGitHubOAuthConfig() {
    const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        return { error: 'GitHub OAuth 환경변수가 설정되지 않았습니다.' };
    }
    return {
        clientId,
        clientSecret,
        redirectUri: new URL('/auth/github/callback', APP_ORIGIN).toString(),
    };
}

function safeRepoPath(value, requiredPrefix = '', extension = '.md') {
    if (typeof value !== 'string' || !value || value.includes('\\')) return null;
    const parts = value.split('/');
    if (parts.some(part => !part || part === '.' || part === '..')) return null;
    if (requiredPrefix && parts[0] !== requiredPrefix) return null;
    if (extension && !value.toLowerCase().endsWith(extension)) return null;
    return parts;
}

async function githubApiRequest(apiPath, options = {}) {
    if (!GITHUB_TOKEN) {
        return { status: 503, data: { message: 'GITHUB_TOKEN is not configured.' } };
    }
    const response = await fetch(`https://api.github.com${apiPath}`, {
        ...options,
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${GITHUB_TOKEN}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'MindWeave-Portal',
            ...(options.headers || {}),
        },
    });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
}

function sendGitHubError(res, result, fallback) {
    const status = result.status >= 400 && result.status < 600 ? result.status : 502;
    res.status(status).json({ error: result.data.message || fallback });
}

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/styles.css', (req, res) => {
    res.sendFile(path.join(__dirname, 'styles.css'));
});

app.get('/graph-links.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'graph-links.js'));
});

app.get('/app.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'app.js'));
});

app.get('/auth/github', (req, res) => {
    const config = getGitHubOAuthConfig();
    if (config.error) return res.status(503).send(config.error);

    const state = crypto.randomBytes(32).toString('hex');
    setCookie(res, STATE_COOKIE, state, 600, '/auth/github/callback');
    const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
    authorizeUrl.searchParams.set('client_id', config.clientId);
    authorizeUrl.searchParams.set('redirect_uri', config.redirectUri);
    authorizeUrl.searchParams.set('scope', 'read:user');
    authorizeUrl.searchParams.set('state', state);
    res.redirect(authorizeUrl.toString());
});

app.get('/auth/github/callback', async (req, res) => {
    const cookies = parseCookies(req.get('cookie'));
    const expectedState = cookies[STATE_COOKIE] || '';
    const receivedState = typeof req.query.state === 'string' ? req.query.state : '';
    clearCookie(res, STATE_COOKIE, '/auth/github/callback');
    if (!expectedState || !receivedState ||
        expectedState.length !== receivedState.length ||
        !crypto.timingSafeEqual(Buffer.from(expectedState), Buffer.from(receivedState))) {
        return res.status(400).send('GitHub OAuth state validation failed.');
    }

    const config = getGitHubOAuthConfig();
    if (config.error) return res.status(503).send(config.error);
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return res.status(400).send('GitHub OAuth code is missing.');

    try {
        const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: config.clientId,
                client_secret: config.clientSecret,
                code,
                redirect_uri: config.redirectUri,
            }),
        });
        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) {
            return res.status(502).send('GitHub OAuth token exchange failed.');
        }

        const userResponse = await fetch('https://api.github.com/user', {
            headers: {
                Accept: 'application/vnd.github+json',
                Authorization: `Bearer ${tokenData.access_token}`,
                'X-GitHub-Api-Version': '2022-11-28',
                'User-Agent': 'MindWeave-Portal',
            },
        });
        const userData = await userResponse.json();
        if (!userResponse.ok || typeof userData.login !== 'string') {
            return res.status(502).send('Could not verify the GitHub account.');
        }
        if (userData.login.toLowerCase() !== ALLOWED_USER) {
            return res.status(403).send('This GitHub account is not authorized to use the portal.');
        }

        const now = Date.now();
        for (const [id, session] of sessions) {
            if (session.expiresAt <= now) sessions.delete(id);
        }
        const sessionId = crypto.randomBytes(32).toString('base64url');
        sessions.set(sessionId, { login: userData.login, expiresAt: now + 8 * 60 * 60 * 1000 });
        setCookie(res, SESSION_COOKIE, sessionId, 8 * 60 * 60, '/');
        res.redirect('/');
    } catch (error) {
        console.error('GitHub OAuth callback failed:', error);
        res.status(502).send('GitHub sign-in failed. Please try again.');
    }
});

app.get('/api/auth/me', (req, res) => {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'GitHub login required.' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ login: session.login });
});

app.post('/auth/logout', (req, res) => {
    const sessionId = parseCookies(req.get('cookie'))[SESSION_COOKIE];
    if (sessionId) sessions.delete(sessionId);
    clearCookie(res, SESSION_COOKIE);
    res.status(204).end();
});

app.get('/api/github/private-vault/tree', requireOwner, async (req, res) => {
    const result = await githubApiRequest(
        `/repos/${GITHUB_OWNER}/${PRIVATE_REPO}/git/trees/main?recursive=1`
    );
    if (result.status !== 200) return sendGitHubError(res, result, 'Private vault request failed.');
    const files = (result.data.tree || [])
        .filter(file => file.type === 'blob' && file.path.startsWith(`${PRIVATE_FOLDER}/`))
        .map(file => ({ path: file.path }));
    res.setHeader('Cache-Control', 'no-store');
    res.json(files);
});

app.get('/api/github/private-vault/file', requireOwner, async (req, res) => {
    const parts = safeRepoPath(req.query.path, PRIVATE_FOLDER, null);
    if (!parts) return res.status(400).json({ error: 'Invalid private vault file path.' });
    const apiPath = `/repos/${GITHUB_OWNER}/${PRIVATE_REPO}/contents/${parts.map(encodeURIComponent).join('/')}?ref=main`;
    const result = await githubApiRequest(apiPath);
    if (result.status !== 200) return sendGitHubError(res, result, 'Private vault file request failed.');
    if (result.data.encoding !== 'base64' || typeof result.data.content !== 'string') {
        return res.status(502).json({ error: 'GitHub returned an unsupported file format.' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain').send(Buffer.from(result.data.content.replace(/\n/g, ''), 'base64').toString('utf8'));
});

app.put('/api/github/obsidian/contents', requireOwner, async (req, res) => {
    const body = req.body || {};
    const parts = safeRepoPath(body.path);
    const content = body.content;
    if (!parts || typeof content !== 'string') {
        return res.status(400).json({ error: 'A valid Markdown path and string content are required.' });
    }
    if (Buffer.byteLength(content, 'utf8') > 700_000) {
        return res.status(413).json({ error: 'Markdown content exceeds the 700 KB limit.' });
    }

    const encodedPath = parts.map(encodeURIComponent).join('/');
    const apiPath = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodedPath}`;
    const existing = await githubApiRequest(`${apiPath}?ref=${GITHUB_BRANCH}`);
    if (existing.status !== 200 && existing.status !== 404) {
        return sendGitHubError(res, existing, 'Could not check the existing file.');
    }
    const message = typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 200)
        : `Update ${parts.at(-1)}`;
    const githubBody = {
        message,
        content: Buffer.from(content, 'utf8').toString('base64'),
        branch: GITHUB_BRANCH,
        ...(existing.status === 200 ? { sha: existing.data.sha } : {}),
    };
    const result = await githubApiRequest(apiPath, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(githubBody),
    });
    if (result.status !== 200 && result.status !== 201) {
        return sendGitHubError(res, result, 'Could not save the Markdown file.');
    }
    res.json({ path: parts.join('/'), sha: result.data.content?.sha });
});

app.delete('/api/github/obsidian/contents', requireOwner, async (req, res) => {
    const body = req.body || {};
    const parts = safeRepoPath(body.path);
    if (!parts) return res.status(400).json({ error: 'Invalid Markdown file path.' });
    const encodedPath = parts.map(encodeURIComponent).join('/');
    const apiPath = `/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodedPath}`;
    const existing = await githubApiRequest(`${apiPath}?ref=${GITHUB_BRANCH}`);
    if (existing.status !== 200) return sendGitHubError(res, existing, 'Could not find the Markdown file.');

    const message = typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 200)
        : `Delete ${parts.at(-1)}`;
    const result = await githubApiRequest(apiPath, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, sha: existing.data.sha, branch: GITHUB_BRANCH }),
    });
    if (result.status !== 200) return sendGitHubError(res, result, 'Could not delete the Markdown file.');
    res.json({ deleted: parts.join('/') });
});
function isWithinDirectory(baseDir, targetPath) {
    const relativePath = path.relative(baseDir, targetPath);
    return relativePath !== '' &&
        relativePath !== '..' &&
        !relativePath.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relativePath);
}

function resolveVaultFile(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) return null;

    const rootPath = path.resolve(OBSIDIAN_VAULT);
    const candidatePath = path.resolve(rootPath, relativePath);
    if (!isWithinDirectory(rootPath, candidatePath)) return null;

    try {
        const realRootPath = fs.realpathSync(rootPath);
        const realFilePath = fs.realpathSync(candidatePath);
        return isWithinDirectory(realRootPath, realFilePath) ? realFilePath : null;
    } catch {
        return null;
    }
}

/**
 * 재귀적으로 .md 파일 목록 가져오기
 */
function getMdFiles(dir, baseDir) {
    let results = [];
    if (!fs.existsSync(dir)) return results;

    const list = fs.readdirSync(dir);
    list.forEach(file => {
        if (file.startsWith('.')) return; // 숨김 폴더 제외
        
        const fullPath = path.join(dir, file);
        const stat = fs.lstatSync(fullPath);
        if (stat.isSymbolicLink()) return;
        
        if (stat.isDirectory()) {
            results = results.concat(getMdFiles(fullPath, baseDir));
        } else if (file.endsWith('.md') && stat.size > 0) {
            const relativePath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
            const folder = path.relative(baseDir, dir).replace(/\\/g, '/') || '루트';
            
            results.push({
                name: file,
                path: relativePath, // 보안을 위해 상대경로만 노출 권장
                folder: folder
            });
        }
    });
    return results;
}

// [API] .md 파일 목록 반환
app.get('/api/obsidian-files', requireOwner, (req, res) => {
    try {
        const files = getMdFiles(OBSIDIAN_VAULT, OBSIDIAN_VAULT);
        res.json(files);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// [API] 파일 내용 읽기 (상대경로 파라미터 방식)
app.get('/api/obsidian-file', requireOwner, (req, res) => {
    try {
        const relPath = req.query.path;
        if (typeof relPath !== 'string' || !relPath.trim()) {
            return res.status(400).json({ error: '경로가 필요합니다.' });
        }

        const fullPath = resolveVaultFile(relPath);
        if (!fullPath) {
            return res.status(403).json({ error: '접근 권한이 없습니다.' });
        }
        if (path.extname(fullPath).toLowerCase() !== '.md') {
            return res.status(403).json({ error: 'Markdown 파일만 읽을 수 있습니다.' });
        }

        const content = fs.readFileSync(fullPath, 'utf-8');
        res.json({ content });
    } catch (err) {
        res.status(404).json({ error: '파일을 읽을 수 없습니다: ' + err.message });
    }
});

// [API] 다운로드
app.get('/api/download', requireOwner, (req, res) => {
    try {
        const relPath = req.query.path;
        if (typeof relPath !== 'string' || !relPath.trim()) {
            return res.status(400).json({ error: '경로가 필요합니다.' });
        }

        const fullPath = resolveVaultFile(relPath);
        if (!fullPath) {
            return res.status(404).json({ error: '파일이 존재하지 않습니다.' });
        }

        const fileName = path.basename(fullPath);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
        res.download(fullPath); // Express의 download 메소드 사용
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

if (require.main === module) {
    app.listen(PORT, HOST, () => {
        console.log(`🚀 서버 실행 중: http://${HOST}:${PORT}`);
        console.log(`📂 감시 중인 폴더: ${OBSIDIAN_VAULT}`);
    });
}

module.exports = { app, isWithinDirectory, resolveVaultFile, safeRepoPath };
