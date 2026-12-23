
/* XSS 방지 - 최상단 정의 (renderMenu 등에서 사용) */
function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

/* ════════════════════════════════════════════════════════
   ★ Google OAuth 직접 로그인 방식
   - API Key / Client ID / Folder ID 를 HTML에 내장
   - 사용자는 "Google 로그인" 버튼만 클릭하면 됩니다
   - Client ID와 Folder ID는 아래 GOOGLE_CONFIG에서 관리자가 설정
   ════════════════════════════════════════════════════════ */

const GOOGLE_CONFIG = {
  /* ▼▼▼ 관리자 설정 영역 (1회만 수정) ▼▼▼ */
  CLIENT_ID: localStorage.getItem('g_client_id') || '',
  /* ▲▲▲ 관리자 설정 영역 끝 ▲▲▲ */
  SCOPE: 'https://www.googleapis.com/auth/drive.readonly',
  WRITE_SCOPE: 'https://www.googleapis.com/auth/drive',
};

/* 현재 로그인 상태 */
let _driveToken    = null;
let _driveTokenExp = 0;
let _driveScopes   = new Set();
let _driveUserInfo = null;  // { name, email, picture }

function getClientId()        { return GOOGLE_CONFIG.CLIENT_ID || localStorage.getItem('g_client_id') || null; }
/* 로그인한 계정의 My Drive root = 'root' (폴더 ID 불필요) */
function getServiceFolderId() { return 'root'; }
function getGoogleApiKey()    { return null; }

/** 설정 저장 — Client ID만 */
function saveGoogleSettings(apiKey, clientId, folderId) {
  if (clientId) { localStorage.setItem('g_client_id', clientId.trim()); GOOGLE_CONFIG.CLIENT_ID = clientId.trim(); }
  driveInit = false;
}

/** 설정 초기화 */
function clearGoogleSettings() {
  localStorage.removeItem('g_client_id');
  localStorage.removeItem('g_folder_id');
  GOOGLE_CONFIG.CLIENT_ID = '';
  _driveToken = null; _driveTokenExp = 0; _driveScopes.clear(); _driveUserInfo = null;
  driveInit = false;
  updateNavbarLoginBtn();
}

/* ── GIS 로드 ── */
function loadGIS() {
  return new Promise((res) => {
    if (window.google?.accounts?.oauth2) { res(); return; }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = res; s.onerror = res;
    document.head.appendChild(s);
  });
}

/* ── Google 로그인 (팝업) → access_token 획득 ── */
function getDriveToken(requiredScope = GOOGLE_CONFIG.SCOPE) {
  return new Promise(async (res, rej) => {
    const hasRequiredScope = _driveScopes.has(requiredScope)
      || (requiredScope === GOOGLE_CONFIG.SCOPE && _driveScopes.has(GOOGLE_CONFIG.WRITE_SCOPE));
    if (_driveToken && Date.now() < _driveTokenExp && hasRequiredScope) { res(_driveToken); return; }
    await loadGIS();
    if (!window.google?.accounts?.oauth2) { rej(new Error('Google GIS 로드 실패')); return; }
    const cid = getClientId();
    if (!cid) { showGoogleSettingsDialog(null); rej(new Error('Client ID 미설정')); return; }
    const client = google.accounts.oauth2.initTokenClient({
      client_id: cid,
      scope: requiredScope,
      callback: async (resp) => {
        if (resp.error) { rej(new Error('Google 로그인 실패: ' + resp.error)); return; }
        _driveToken    = resp.access_token;
        _driveTokenExp = Date.now() + (resp.expires_in - 60) * 1000;
        _driveScopes = new Set((resp.scope || requiredScope).split(/\s+/).filter(Boolean));
        /* 사용자 정보 가져오기 */
        try {
          const ui = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: 'Bearer ' + _driveToken }
          });
          _driveUserInfo = await ui.json();
        } catch(_) {}
        updateNavbarLoginBtn();
        res(_driveToken);
      },
    });
    client.requestAccessToken({ prompt: requiredScope === GOOGLE_CONFIG.WRITE_SCOPE ? 'consent' : '' });
  });
}

/* ── Google 로그아웃 ── */
function googleSignOut() {
  if (_driveToken && window.google?.accounts?.oauth2) {
    google.accounts.oauth2.revoke(_driveToken);
  }
  _driveToken = null; _driveTokenExp = 0; _driveScopes.clear(); _driveUserInfo = null;
  driveInit = false;
  updateNavbarLoginBtn();
  showToast('👋 로그아웃되었습니다.');
}

/* ── 네브바 로그인 버튼 업데이트 ── */
function isGitHubPagesDeployment() {
  return window.location.hostname.endsWith('.github.io');
}

function showGitHubHostingNotice() {
  alert('GitHub Pages에서는 로그인 서버가 실행되지 않습니다.\nExpress 서버를 Node 호스팅에 배포한 뒤 해당 주소에서 GitHub 로그인하세요.');
}

async function updateGithubAuthButton() {
  const btn = document.getElementById('github-login-btn');
  if (!btn) return;
  btn.innerHTML = '<span class="login-label">GitHub 로그인</span>';
  btn.title = 'GitHub 계정으로 로그인';
  if (isGitHubPagesDeployment()) {
    btn.title = 'Node 호스팅 배포가 필요한 GitHub 로그인';
    btn.onclick = showGitHubHostingNotice;
    return;
  }
  btn.onclick = () => window.location.assign('/auth/github');

  try {
    const response = await fetch('/api/auth/me', { cache: 'no-store' });
    if (response.status === 401) return;
    if (!response.ok) throw new Error(`인증 상태 조회 실패 (${response.status})`);
    const { login } = await response.json();
    btn.innerHTML = `<span class="login-label">GitHub: ${escHtml(login)}</span>`;
    btn.title = 'GitHub 로그아웃';
    btn.onclick = async () => {
      if (!confirm('GitHub에서 로그아웃하시겠습니까?')) return;
      const logoutResponse = await fetch('/auth/logout', { method: 'POST' });
      if (!logoutResponse.ok) {
        showToast('❌ GitHub 로그아웃 실패', true);
        return;
      }
      await updateGithubAuthButton();
    };
  } catch (error) {
    btn.title = `GitHub 인증 서버 연결 실패: ${error.message}`;
  }
}

function createGoogleProfileImage(pictureUrl, size) {
  if (!pictureUrl) return null;
  try {
    const url = new URL(pictureUrl);
    if (url.protocol !== 'https:' ||
        (url.hostname !== 'googleusercontent.com' && !url.hostname.endsWith('.googleusercontent.com'))) {
      return null;
    }

    const image = document.createElement('img');
    image.src = url.href;
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;`;
    image.addEventListener('error', () => image.remove(), { once: true });
    return image;
  } catch {
    return null;
  }
}

function updateNavbarLoginBtn() {
  const btn = document.getElementById('google-login-btn');
  if (!btn) return;
  btn.replaceChildren();
  if (_driveUserInfo) {
    const image = createGoogleProfileImage(_driveUserInfo.picture, 22);
    if (image) { image.style.marginRight = '6px'; image.style.verticalAlign = 'middle'; btn.appendChild(image); }
    const label = document.createElement('span');
    label.className = 'login-label';
    label.style.fontSize = '13px';
    label.textContent = _driveUserInfo.name || _driveUserInfo.email || '로그인됨';
    btn.appendChild(label);
    btn.title = _driveUserInfo.email || '';
    btn.onclick = () => {
      if (confirm('Google 계정에서 로그아웃하시겠습니까?')) googleSignOut();
    };
  } else {
    const label = document.createElement('span');
    label.className = 'login-label';
    label.style.fontSize = '13px';
    label.textContent = '🔑 Google 로그인';
    btn.appendChild(label);
    btn.title = 'Google 계정으로 Drive에 접속';
    btn.onclick = async () => {
      try { await getDriveToken(); showToast('✅ Google Drive 연결됨'); }
      catch(e) { showToast('❌ ' + e.message, true); }
    };
  }
}

// GitHub 설정 (Public 저장소 - 토큰 불필요)
const GITHUB_OWNER  = 'snghee';
const GITHUB_REPO   = 'Obsidian';
const GITHUB_BRANCH = 'main';
const GITHUB_API    = 'https://api.github.com';

localStorage.removeItem('gh_write_token');
sessionStorage.removeItem('gh_write_token');

async function githubProxyRequest(url, options = {}) {
  if (isGitHubPagesDeployment()) {
    throw new Error('GitHub Pages에서는 서버 저장을 사용할 수 없습니다. Express/Node 호스트에서 열어 저장하세요.');
  }
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 401) {
      throw new Error('GitHub 로그인 버튼으로 인증한 뒤 다시 시도해 주세요.');
    }
    if (response.status === 405) {
      throw new Error('GitHub 저장 프록시를 사용할 수 없습니다. Express 서버 또는 배포된 Node 호스트에서 저장해야 합니다.');
    }
    throw new Error(error.error || `GitHub 요청 실패 (${response.status})`);
  }
  return response;
}

/** private_vault의 my_token 폴더 파일 목록 */
async function pvGetTree() {
  const response = await githubProxyRequest('/api/github/private-vault/tree');
  return response.json();
}

/** private_vault 파일 raw 내용 읽기 */
async function pvGetRawFile(path) {
  const response = await githubProxyRequest(`/api/github/private-vault/file?path=${encodeURIComponent(path)}`);
  return response.text();
}

// GitHub API 헬퍼
async function ghGetTree() {
  const r = await fetch(
    `${GITHUB_API}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/trees/${GITHUB_BRANCH}?recursive=1&t=${Date.now()}`,
    { cache: 'no-store' }
  );
  if (!r.ok) throw new Error('GitHub 트리 로드 실패');
  const data = await r.json();
  return data.tree.filter(f => f.type === 'blob' && f.path.endsWith('.md'));
}

async function ghGetRawFile(path, bustCache=false) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/${encodedPath}`
    + (bustCache ? `?t=${Date.now()}` : '');
  const r = await fetch(url, bustCache ? {cache:'no-store'} : {});
  if (!r.ok) throw new Error(`파일 로드 실패: ${path}`);
  return await r.text();
}

function getObsidianDraftFiles() {
  const drafts = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith('obsidian_draft:')) continue;
    const path = key.slice('obsidian_draft:'.length);
    if (!path.toLowerCase().endsWith('.md')) continue;
    const parts = path.split('/');
    drafts.push({
      name: parts.at(-1).replace(/\.md$/i, ''),
      path,
      folder: parts.length > 1 ? parts.slice(0, -1).join('/') : '루트',
      draft: true,
    });
  }
  return drafts;
}

const menuData = {
  "소개":              { "회사 개요":"company-overview.md", "미션 & 비전":"mission-vision.md", "팀 소개":"team-intro.md", "📊 접속 통계":"INTRO_STATS" },
  "구글드라이브": null,
  "옵시디안":    null,
  "파일":              { "새 문서 작성":"NEW_DOC", "불러오기":"LOAD_DOC", "삭제":"DELETE_FILE", "사용 설명서":"user-manual.md", "FAQ":"faq.md", "기술 가이드":"tech-guide.md", "📊 다운로드 통계":"STATS" }
};

const contentEl = document.getElementById('content');
let driveInit=false, driveLoaded=false, obsLoaded=false;
let _obsNeedsReload = false; // 삭제/저장 후 옵시디안 메뉴 강제 재로드 플래그
const _obsPendingFiles = new Set();

/* ── Google Drive - gapi 불필요, fetch + OAuth 토큰 방식 ── */
async function initGapi() {
  /* fetch 방식으로 전환되어 gapi 초기화 불필요 */
  driveInit = true;
}
async function fetchDriveFiles(folderId) {
  /* OAuth 토큰으로 직접 fetch (gapi 불필요) */
  const token = await getDriveToken();

  async function listFolder(pid, pathPrefix) {
    const url = `https://www.googleapis.com/drive/v3/files?` +
      `q=${encodeURIComponent("'" + pid + "' in parents and trashed=false")}` +
      `&pageSize=200&fields=files(id,name,mimeType)&orderBy=folder,name`;
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Drive API 오류 ' + r.status);
    }
    const data = await r.json();
    const items = data.files || [];
    const result = [];
    for (const f of items) {
      if (!f || !f.id || !f.name) continue; // null 방어
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        try {
          const sub = await listFolder(f.id, pathPrefix ? pathPrefix + '/' + f.name : f.name);
          result.push(...sub);
        } catch(_) {} // 하위 폴더 실패해도 계속
      } else {
        result.push({ ...f, name: pathPrefix ? pathPrefix + '/' + f.name : f.name });
      }
    }
    return result;
  }
  return listFolder(folderId, '');
}

/* ── 드롭다운 관리 (테스트 파일과 동일한 패턴) ── */
let openId = null;

function closeAll() {
  if (openId === null) return;
  const dd  = document.getElementById('dd-'  + openId);
  const btn = document.getElementById('btn-' + openId);
  if (dd)  dd.classList.remove('open');
  if (btn) btn.classList.remove('open');
  openId = null;
}

document.addEventListener('click', function(e) {
  if (!e.target.closest('.nav-item')) closeAll();
});

// navbar hover 시 화면 유지 (아무 동작 없음)

function showDashboard() {
  document.querySelectorAll('.graph-controls').forEach(el=>el.classList.add('visible'));
  contentEl.className = 'content markdown-body';
  contentEl.innerHTML = `
  <div id="dashboard">
    <div class="hero-graph" id="graph-wrap">
      <div class="graph-overlay-label">
        <div class="hero-copy">
          <div class="hero-eyebrow">SBJ DNX · KNOWLEDGE SPACE</div>
          <h1 class="hero-title">생각이 연결되는<br>나만의 지식 공간</h1>
          <p class="hero-description">노트와 아이디어가 이어지는 모습을 둘러보세요. 그래프의 노드를 선택하면 해당 문서를 열 수 있습니다.</p>
        </div>
      </div>
      <aside class="graph-status-card" aria-label="지식 그래프 현황">
        <div class="graph-status-header">
          <span>KNOWLEDGE MAP</span>
          <span class="graph-sync-status" id="graph-sync-status">SYNCING</span>
        </div>
        <div class="graph-status-stats">
          <div><strong id="graph-note-count">—</strong><span>노트</span></div>
          <div><strong id="graph-wiki-count">—</strong><span>위키링크</span></div>
          <div><strong id="graph-tag-count">—</strong><span>태그 연결</span></div>
        </div>
        <div class="graph-legend">
          <span><i class="graph-legend-dot graph-legend-wiki"></i>실제 노트 링크</span>
          <span><i class="graph-legend-dot graph-legend-tag"></i>공통 태그</span>
        </div>
      </aside>
      <svg id="obs-graph"></svg>
      <div class="graph-tooltip" id="graph-tooltip"></div>
      <div class="hero-hint"><span class="hero-hint-icon">↗</span> 노드를 클릭해 문서를 열고, 드래그해 그래프를 탐색하세요</div>
      <div class="graph-controls visible">
        <button class="graph-btn" id="graph-style-btn" onclick="cycleGraphStyle()" title="3D지구본">🌍</button>
        <button class="graph-btn" onclick="zoomIn()" title="확대">＋</button>
        <button class="graph-btn" onclick="zoomOut()" title="축소">－</button>
        <button class="graph-btn" onclick="resetZoom()" title="초기화">⟳</button>
      </div>
    </div>
  </div>`;
  initObsidianGraph();
}

/* ── 메뉴 생성 ── */
function renderMenu() {
  const nav    = document.getElementById('navbar-menu');
  const drawer = document.getElementById('mobile-drawer-content');
  let idx = 0;

  for (const [folder, items] of Object.entries(menuData)) {
    const id = idx++;

    const btn = document.createElement('button');
    btn.id = 'btn-' + id;
    btn.className = 'nav-btn';
    btn.innerHTML = `${escHtml(folder)} <span class="arrow">▾</span>`;

    const dd = document.createElement('div');
    dd.id = 'dd-' + id;
    dd.className = 'dropdown';

    btn.addEventListener('click', (function(capturedId, capturedFolder, capturedDd) {
      return async function(e) {
        e.stopPropagation();
        const isOpen = capturedDd.classList.contains('open');
        document.querySelectorAll('.dropdown').forEach(d => d.classList.remove('open'));
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('open'));
        openId = null;
        if (!isOpen) {
          // position:fixed 이므로 버튼 위치 계산
          const btnRect = document.getElementById('btn-' + capturedId).getBoundingClientRect();
          const gap = 4;
          const viewportWidth = window.innerWidth;
          const viewportHeight = window.innerHeight;
          const dropdownWidth = Math.min(320, viewportWidth - 16);
          const left = Math.max(8, Math.min(btnRect.left, viewportWidth - dropdownWidth - 8));
          const availableBelow = viewportHeight - btnRect.bottom - gap - 8;
          const top = availableBelow >= 220
            ? btnRect.bottom + gap
            : Math.max(8, btnRect.top - 220);
          capturedDd.style.width = dropdownWidth + 'px';
          capturedDd.style.top  = top + 'px';
          capturedDd.style.left = left + 'px';
          capturedDd.classList.add('open');
          document.getElementById('btn-' + capturedId).classList.add('open');
          openId = capturedId;
          if (capturedFolder === '구글드라이브') {
            /* 토큰 만료/미로그인 이거나 아직 비어있으면 항상 재로드 */
            const needReload = capturedDd.childElementCount === 0
              || !_driveToken || Date.now() >= _driveTokenExp;
            if (needReload) { capturedDd.innerHTML = ''; await populateServiceMenu(capturedDd); }
          }
          if (capturedFolder === '옵시디안'     && (capturedDd.childElementCount === 0 || _obsNeedsReload)) { _obsNeedsReload = false; await populateObsidianMenu(capturedDd); }
        }
      };
    })(id, folder, dd));

    /* 정적 아이템 */
    if (items) {
      for (const [name, path] of Object.entries(items)) {
        const item = makeDdItem(name, () => {
          closeAll();
          document.querySelectorAll('.dd-item').forEach(i=>i.classList.remove('active'));
          item.classList.add('active');
          loadFile(path, name, folder);
        });
        dd.appendChild(item);
      }
    }

    const ni = document.createElement('div');
    ni.className = 'nav-item';
    ni.appendChild(btn);
    ni.appendChild(dd);
    nav.appendChild(ni);

    /* 모바일 드로어 */
    const sec = document.createElement('div');
    sec.className = 'drawer-section';
    const t = document.createElement('div');
    t.className = 'drawer-section-title';
    t.textContent = folder;
    sec.appendChild(t);
    if (items) {
      for (const [name, path] of Object.entries(items)) {
        const di = document.createElement('div');
        di.className = 'drawer-item';
        di.textContent = name;
        di.addEventListener('click', () => { closeDrawer(); loadFile(path, name, folder); });
        sec.appendChild(di);
      }
    } else {
      // 동적 메뉴 (구글드라이브 / 옵시디안) - 드로어 안에서 직접 로드
      const loadBtn = document.createElement('div');
      loadBtn.className = 'drawer-folder';
      loadBtn.innerHTML = '<span>📂</span><span>탭하여 펼치기</span><span style="margin-left:auto">▸</span>';
      const subList = document.createElement('div');
      subList.className = 'drawer-folder-list';
      let loaded = false;
      loadBtn.addEventListener('click', async () => {
        const isOpen = subList.style.display === 'block';
        if (isOpen) {
          subList.style.display = 'none';
          loadBtn.querySelector('span:last-child').textContent = '▸';
          return;
        }
        subList.style.display = 'block';
        loadBtn.querySelector('span:last-child').textContent = '▾';
        if (!loaded || _obsNeedsReload) {
          if (_obsNeedsReload) _obsNeedsReload = false;
          loaded = true;
          subList.innerHTML = '<div class="drawer-loading">⏳ 불러오는 중...</div>';
          try {
            if (folder === '구글드라이브') {
              await populateServiceMenu(dd);
              subList.innerHTML = '';
              dd.querySelectorAll('.dd-item, .dd-folder').forEach(el => {
                const item = document.createElement('div');
                item.className = 'drawer-item';
                item.textContent = el.textContent;
                item.addEventListener('click', () => { closeDrawer(); el.click(); });
                subList.appendChild(item);
              });
            } else if (folder === '옵시디안') {
              const tree = await ghGetTree();
              const files = tree.filter(f => !f.path.startsWith('.')).map(f => {
                const parts = f.path.split('/');
                return { name: parts[parts.length-1].replace(/\.md$/, ''), path: f.path, folder: parts.length>1?parts.slice(0,-1).join('/'):'루트' };
              });
              const remotePaths = new Set(files.map(f => f.path));
              const drafts = getObsidianDraftFiles();
              files.push(...drafts.filter(f => !remotePaths.has(f.path)));
              _obsPendingFiles.forEach(path => {
                if (remotePaths.has(path)) { _obsPendingFiles.delete(path); return; }
                const parts = path.split('/');
                files.push({ name: parts.at(-1).replace(/\.md$/i, ''), path, folder: parts.length > 1 ? parts.slice(0,-1).join('/') : '루트' });
              });
              subList.innerHTML = '';
              // 폴더별 그룹핑
              const grouped = {};
              files.forEach(f => { if(!grouped[f.folder]) grouped[f.folder]=[]; grouped[f.folder].push(f); });
              Object.keys(grouped).sort().forEach(fol => {
                const folBtn = document.createElement('div');
                folBtn.className = 'drawer-folder';
                folBtn.style.paddingLeft = '32px';
                const folList = document.createElement('div');
                folList.className = 'drawer-folder-list';
                folBtn.innerHTML = `<span>📁</span><span>${escHtml(fol)}</span><span style="margin-left:auto">▸</span>`;
                folBtn.addEventListener('click', () => {
                  const open = folList.style.display === 'block';
                  folList.style.display = open ? 'none' : 'block';
                  folBtn.querySelector('span:last-child').textContent = open ? '▸' : '▾';
                });
                grouped[fol].forEach(f => {
                  const fi = document.createElement('div');
                  fi.className = 'drawer-item';
                  fi.style.paddingLeft = '52px';
                  fi.textContent = '📄 ' + f.name;
                  fi.addEventListener('click', (e) => {
                    e.stopPropagation();
                    closeDrawer();
                    loadObsidianFileByPath(f.path, f.name, fol);
                  });
                  folList.appendChild(fi);
                });
                subList.appendChild(folBtn);
                subList.appendChild(folList);
              });
            }
          } catch(e) {
            subList.innerHTML = `<div class="drawer-loading">❌ ${escHtml(e.message)}</div>`;
          }
        }
      });
      sec.appendChild(loadBtn);
      sec.appendChild(subList);
    }
    drawer.appendChild(sec);
  }
}

function makeDdItem(text, onClick) {
  const d = document.createElement('div');
  d.className = 'dd-item';
  d.textContent = text;
  d.addEventListener('click', (e) => { e.stopPropagation(); onClick(e); });
  return d;
}

/** 폴더 행 DOM 생성 (folDiv.innerHTML + fol 직접 삽입 대체) */
function makeFolderRow(folName, cls='dd-folder') {
  const div = document.createElement('div');
  div.className = cls;
  const arrow = document.createElement('span');
  arrow.className = 'folder-arrow';
  arrow.style.cssText = 'display:inline-flex;align-items:center;margin-right:6px;';
  arrow.innerHTML = '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M6 4l5 4-5 4V4z"/></svg>';
  const icon = document.createTextNode('📁 ');
  const label = document.createElement('span');
  label.textContent = folName;
  div.appendChild(arrow);
  div.appendChild(icon);
  div.appendChild(label);
  return div;
}

/* ── 구글드라이브 메뉴 (전면 개편) ── */
async function populateServiceMenu(dd) {
  /* Client ID 미설정 시 → 설정 안내 */
  if (!getClientId()) {
    dd.innerHTML = '';
    const setupBox = document.createElement('div');
    setupBox.style.cssText = 'padding:20px 16px;text-align:center;';
    setupBox.innerHTML = `
      <div style="font-size:28px;margin-bottom:8px;">⚙️</div>
      <div style="color:white;font-size:13px;font-weight:600;margin-bottom:4px;">OAuth Client ID 설정 필요</div>
      <div style="color:rgba(255,255,255,0.45);font-size:11px;margin-bottom:14px;">Client ID만 1회 입력하면<br>로그인 후 본인 Drive가 자동으로 표시됩니다.</div>
    `;
    const setupBtn = document.createElement('button');
    setupBtn.textContent = '⚙️ 설정 열기';
    setupBtn.style.cssText = 'width:100%;padding:9px;border:1px solid rgba(52,152,219,0.5);border-radius:8px;background:rgba(52,152,219,0.15);color:#64b5f6;font-size:13px;font-weight:600;cursor:pointer;';
    setupBtn.onclick = (e) => { e.stopPropagation(); showGoogleSettingsDialog(dd); };
    setupBox.appendChild(setupBtn);
    dd.appendChild(setupBox);
    setTimeout(() => showGoogleSettingsDialog(dd), 100);
    return;
  }
  /* 로그인 안 된 경우 → 로그인 유도 */
  if (!_driveToken || Date.now() >= _driveTokenExp) {
    dd.innerHTML = '';
    const loginBox = document.createElement('div');
    loginBox.style.cssText = 'padding:24px 16px;text-align:center;';
    loginBox.innerHTML = `
      <div style="font-size:32px;margin-bottom:10px;">🔑</div>
      <div style="color:white;font-size:14px;font-weight:600;margin-bottom:6px;">Google 로그인이 필요합니다</div>
      <div style="color:rgba(255,255,255,0.45);font-size:12px;margin-bottom:16px;">Drive 파일에 접근하려면<br>Google 계정으로 로그인하세요.</div>
    `;
    const loginBtn = document.createElement('button');
    loginBtn.innerHTML = '🔑 Google 로그인';
    loginBtn.style.cssText = 'width:100%;padding:10px;border:none;border-radius:8px;background:linear-gradient(135deg,#4285f4,#34a853);color:white;font-size:14px;font-weight:700;cursor:pointer;';
    loginBtn.onclick = async (e) => {
      e.stopPropagation();
      try {
        await getDriveToken();
        driveInit = false; // 새 토큰으로 gapi 재초기화
        dd.innerHTML = '';
        await populateServiceMenu(dd);
      } catch(err) { showToast('❌ ' + err.message, true); }
    };
    loginBox.appendChild(loginBtn);
    dd.appendChild(loginBox);
    return;
  }

  /* 로딩 상태 */
  dd.innerHTML = '';
  const loadingEl = document.createElement('div');
  loadingEl.style.cssText = 'padding:20px;text-align:center;';
  loadingEl.innerHTML = '<div style="border:3px solid rgba(255,255,255,0.1);border-top:3px solid #3498db;border-radius:50%;width:28px;height:28px;animation:spin 1s linear infinite;margin:0 auto 10px;"></div><div style="font-size:12px;color:rgba(255,255,255,0.4);">Drive 불러오는 중...</div>';
  dd.appendChild(loadingEl);

  try {
    const files = await fetchDriveFiles(getServiceFolderId());
    dd.innerHTML = '';

    /* ── 헤더 (로그인 계정 + 파일 수) ── */
    const driveHeader = document.createElement('div');
    driveHeader.style.cssText = 'padding:10px 14px 8px;background:rgba(52,152,219,0.1);border-bottom:1px solid rgba(52,152,219,0.2);';
    driveHeader.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:7px;">
          <span style="font-size:16px;">☁️</span>
          <span style="font-size:12px;font-weight:700;color:#64b5f6;">My Google Drive</span>
        </div>
        <span style="font-size:11px;background:rgba(52,152,219,0.25);color:#90caf9;padding:2px 8px;border-radius:10px;">${files.length}개 항목</span>
      </div>
      `;
    if (_driveUserInfo) {
      const userRow = document.createElement('div');
      userRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:4px;';
      const image = createGoogleProfileImage(_driveUserInfo.picture, 18);
      if (image) userRow.appendChild(image);
      const email = document.createElement('span');
      email.style.cssText = 'font-size:11px;color:rgba(255,255,255,0.5);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      email.textContent = _driveUserInfo.email || '';
      userRow.appendChild(email);
      driveHeader.appendChild(userRow);
    }
    dd.appendChild(driveHeader);

    if (!files.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:24px;text-align:center;color:rgba(255,255,255,0.3);font-size:13px;';
      empty.innerHTML = '<div style="font-size:28px;margin-bottom:8px;">📂</div>폴더가 비어 있습니다.';
      dd.appendChild(empty);
    } else {
      /* ── 검색창 ── */
      const searchWrap = document.createElement('div');
      searchWrap.style.cssText = 'padding:8px 10px;border-bottom:1px solid rgba(255,255,255,0.06);position:sticky;top:0;background:#2c3e50;z-index:10;';
      const searchInp = document.createElement('input');
      searchInp.type = 'text';
      searchInp.placeholder = '🔍 파일 검색...';
      searchInp.style.cssText = 'width:100%;padding:7px 12px;border:1px solid rgba(255,255,255,0.12);border-radius:8px;background:rgba(0,0,0,0.3);color:white;font-size:12px;outline:none;box-sizing:border-box;';
      searchInp.onfocus = () => searchInp.style.borderColor = '#3498db';
      searchInp.onblur  = () => searchInp.style.borderColor = 'rgba(255,255,255,0.12)';
      searchWrap.appendChild(searchInp);
      dd.appendChild(searchWrap);

      /* ── 전체 확장/축소 컨트롤바 ── */
      const ctrlBar = document.createElement('div');
      ctrlBar.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 10px;background:rgba(0,0,0,0.2);border-bottom:1px solid rgba(255,255,255,0.06);';

      const mkCtrlBtn = (icon, title, onClick) => {
        const btn = document.createElement('button');
        btn.innerHTML = icon; btn.title = title;
        btn.style.cssText = 'display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.15);color:rgba(255,255,255,0.7);padding:4px 10px;border-radius:5px;cursor:pointer;font-size:11px;gap:4px;';
        btn.onmouseover = () => btn.style.background = 'rgba(255,255,255,0.15)';
        btn.onmouseout  = () => btn.style.background = 'rgba(255,255,255,0.08)';
        btn.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
        return btn;
      };

      const btnExpand   = mkCtrlBtn(
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
        '모두 펼치기', () => {
          dd.querySelectorAll('.folder-list').forEach(l => l.style.display = 'block');
          dd.querySelectorAll('.folder-arrow').forEach(a => a.textContent = '▾');
        });
      const btnCollapse = mkCtrlBtn(
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/></svg>',
        '모두 접기', () => {
          dd.querySelectorAll('.folder-list').forEach(l => l.style.display = 'none');
          dd.querySelectorAll('.folder-arrow').forEach(a => a.textContent = '▸');
        });

      ctrlBar.appendChild(btnExpand);
      ctrlBar.appendChild(btnCollapse);
      dd.appendChild(ctrlBar);

      /* ── 파일 아이콘 결정 ── */
      const getFileIcon = (name, mime) => {
        if (mime === 'application/vnd.google-apps.folder') return '📁';
        if (name.endsWith('.md'))   return '📝';
        if (name.endsWith('.pdf'))  return '📕';
        if (name.endsWith('.xlsx') || name.endsWith('.csv')) return '📊';
        if (name.endsWith('.docx') || name.endsWith('.doc')) return '📄';
        if (name.endsWith('.pptx')) return '📊';
        if (name.endsWith('.jpg') || name.endsWith('.png') || name.endsWith('.gif')) return '🖼️';
        if (name.endsWith('.js') || name.endsWith('.py') || name.endsWith('.html')) return '💻';
        if (name.endsWith('.zip') || name.endsWith('.tar')) return '🗜️';
        return '📄';
      };

      /* ── 파일 목록 컨테이너 ── */
      const listContainer = document.createElement('div');
      listContainer.id = 'drive-list-container';

      /* ── 파일 항목 생성 함수 ── */
      const makeFileItem = (f) => {
        const item = document.createElement('div');
        item.className = 'dd-item drive-file-item';
        item.dataset.name = f.displayName || f.name;
        item.style.cssText = 'display:flex;align-items:center;gap:8px;padding:9px 14px 9px 28px;';
        item.innerHTML = `
          <span style="flex-shrink:0;font-size:14px;">${getFileIcon(f.displayName||f.name, f.mimeType)}</span>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;">${escHtml(f.displayName||f.name)}</span>
          <span style="flex-shrink:0;font-size:10px;opacity:0.35;" title="다운로드">⬇</span>`;
        item.addEventListener('click', async (e) => {
          e.stopPropagation();
          closeAll();
          const displayPath = f.name || '파일';
          const fileId = encodeURIComponent(f.id);
          contentEl.innerHTML = `<div class="file-inner"><div class="breadcrumb">구글드라이브 > ${escHtml(displayPath)}</div><div class="loading"><div class="loading-spinner"></div></div></div>`;
          try {
            const tok = await getDriveToken();
            const fname = (f.displayName || f.name || '').toLowerCase();
            const mime  = f.mimeType || '';

            /* ── 파일 형식별 뷰어 ── */

            /* Google Docs/Sheets/Slides/Forms → embed iframe */
            const googleEmbedMap = {
              'application/vnd.google-apps.document':     'https://docs.google.com/document/d/{id}/preview',
              'application/vnd.google-apps.spreadsheet':  'https://docs.google.com/spreadsheets/d/{id}/preview',
              'application/vnd.google-apps.presentation': 'https://docs.google.com/presentation/d/{id}/preview',
              'application/vnd.google-apps.form':         'https://docs.google.com/forms/d/{id}/viewform?embedded=true',
            };

            if (googleEmbedMap[mime]) {
              const embedUrl = googleEmbedMap[mime].replace('{id}', fileId);
              const openUrl  = `https://drive.google.com/file/d/${fileId}/view`;
              recordDownload(f.name, f.id);
              const typeLabel = {
                'application/vnd.google-apps.document':     '📝 Google 문서',
                'application/vnd.google-apps.spreadsheet':  '📊 Google 스프레드시트',
                'application/vnd.google-apps.presentation': '📊 Google 슬라이드',
                'application/vnd.google-apps.form':         '📋 Google 설문',
              }[mime] || '📄 Google 파일';
              contentEl.className = 'content markdown-body';
              contentEl.innerHTML = `<div style="display:flex;flex-direction:column;height:100%;min-height:0;">
                <div style="padding:12px 24px;background:#f8fafc;border-bottom:1px solid #e8edf2;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
                  <div>
                    <div style="font-size:11px;color:#999;margin-bottom:2px;">구글드라이브 > ${escHtml(displayPath)}</div>
                    <div style="font-size:15px;font-weight:600;color:#1e293b;">${typeLabel} · ${escHtml(f.displayName||f.name)}</div>
                  </div>
                  <a href="${openUrl}" target="_blank"
                    style="display:inline-flex;align-items:center;gap:6px;padding:7px 14px;background:#4285f4;color:white;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;flex-shrink:0;">
                    ↗ Drive에서 열기
                  </a>
                </div>
                <iframe src="${embedUrl}"
                  style="flex:1;width:100%;border:none;min-height:0;"
                  allow="autoplay"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups">
                </iframe>
              </div>`;
              return;
            }

            /* PDF → iframe 뷰어 */
            if (fname.endsWith('.pdf')) {
              const pdfUrl = `https://drive.google.com/file/d/${fileId}/preview`;
              recordDownload(f.name, f.id);
              contentEl.className = 'content markdown-body';
              contentEl.innerHTML = `<div style="display:flex;flex-direction:column;height:100%;min-height:0;">
                <div style="padding:12px 24px;background:#f8fafc;border-bottom:1px solid #e8edf2;display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
                  <div>
                    <div style="font-size:11px;color:#999;margin-bottom:2px;">구글드라이브 > ${escHtml(displayPath)}</div>
                    <div style="font-size:15px;font-weight:600;color:#1e293b;">📕 ${escHtml(f.displayName||f.name)}</div>
                  </div>
                  <a href="https://drive.google.com/uc?export=download&id=${encodeURIComponent(f.id)}" target="_blank"
                    style="display:inline-flex;align-items:center;gap:6px;padding:7px 14px;background:#e74c3c;color:white;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;flex-shrink:0;">
                    ⬇ 다운로드
                  </a>
                </div>
                <iframe src="${pdfUrl}"
                  style="flex:1;width:100%;border:none;min-height:0;"
                  allow="autoplay">
                </iframe>
              </div>`;
              return;
            }

            /* 이미지 → img 태그 */
            if (fname.match(/\.(jpg|jpeg|png|gif|webp|svg)$/)) {
              const imgUrl = `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`;
              recordDownload(f.name, f.id);
              contentEl.className = 'content markdown-body';
              contentEl.innerHTML = `<div class="file-inner">
                <div class="breadcrumb">구글드라이브 > ${escHtml(displayPath)}</div>
                <h2 style="margin-bottom:16px">🖼️ ${escHtml(f.displayName||f.name)}</h2>
                <img src="${imgUrl}" style="max-width:100%;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,0.1);">
              </div>`;
              return;
            }

            /* 그 외 텍스트 파일 → fetch로 읽기 */
            const r = await fetch(
              `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
              { headers: { Authorization: 'Bearer ' + tok } }
            );
            if (!r.ok) throw new Error('파일 읽기 실패: ' + r.status);
            const text = await r.text();
            const html = fname.endsWith('.md') ? mdToHtml(text) : `<pre style="white-space:pre-wrap;font-size:13px;">${escHtml(text)}</pre>`;
            recordDownload(f.name, f.id);
            contentEl.className = 'content markdown-body';
            contentEl.innerHTML = `<div class="file-inner">
              <div class="breadcrumb">구글드라이브 > ${escHtml(displayPath)}</div>
              <h2 style="margin-bottom:16px">${escHtml(f.displayName||f.name)}</h2>
              <a href="https://drive.google.com/uc?export=download&id=${encodeURIComponent(f.id)}" target="_blank"
                style="display:inline-block;padding:8px 16px;background:#3498db;color:white;border-radius:4px;text-decoration:none;margin-bottom:20px">
                ⬇ 다운로드
              </a>
              ${html}
            </div>`;
          } catch(err) {
            contentEl.innerHTML = `<div class="file-inner"><div class="err">❌ ${escHtml(err.message)}</div></div>`;
          }
        });
        return item;
      };

      /* ── 폴더별 그룹핑 ── */
      const grouped = {};
      files.forEach(f => {
        const parts = f.name.split('/');
        const fol = parts.length > 1 ? parts[0] : '📄 루트 파일';
        const displayName = parts[parts.length - 1];
        if (!grouped[fol]) grouped[fol] = [];
        grouped[fol].push({ ...f, displayName });
      });

      /* ── 루트 파일 먼저 (폴더 없이) ── */
      const rootFiles = grouped['📄 루트 파일'] || [];
      rootFiles.forEach(f => {
        const item = makeFileItem(f);
        item.style.paddingLeft = '14px';
        listContainer.appendChild(item);
      });

      /* ── 폴더 그룹 ── */
      Object.keys(grouped).sort().filter(fol => fol !== '📄 루트 파일').forEach(fol => {
        const folDiv = document.createElement('div');
        folDiv.className = 'dd-folder drive-folder-row';
        folDiv.style.cssText = 'display:flex;align-items:center;gap:8px;padding:9px 14px;cursor:pointer;user-select:none;';
        const arrow = document.createElement('span');
        arrow.className = 'folder-arrow';
        arrow.textContent = '▸';
        arrow.style.cssText = 'font-size:10px;color:rgba(255,255,255,0.4);flex-shrink:0;';
        const folIcon = document.createElement('span');
        folIcon.textContent = '📁';
        folIcon.style.flexShrink = '0';
        const folLabel = document.createElement('span');
        folLabel.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;';
        folLabel.textContent = fol;
        const folCount = document.createElement('span');
        folCount.textContent = grouped[fol].length;
        folCount.style.cssText = 'font-size:10px;background:rgba(255,255,255,0.1);padding:1px 6px;border-radius:8px;color:rgba(255,255,255,0.45);flex-shrink:0;';
        folDiv.appendChild(arrow); folDiv.appendChild(folIcon); folDiv.appendChild(folLabel); folDiv.appendChild(folCount);

        const list = document.createElement('div');
        list.className = 'folder-list';
        list.style.display = 'none';

        folDiv.addEventListener('click', (e) => {
          e.stopPropagation();
          const isOpen = list.style.display !== 'none';
          list.style.display = isOpen ? 'none' : 'block';
          arrow.textContent = isOpen ? '▸' : '▾';
          folDiv.style.background = isOpen ? '' : 'rgba(52,152,219,0.08)';
        });

        grouped[fol].forEach(f => list.appendChild(makeFileItem(f)));
        listContainer.appendChild(folDiv);
        listContainer.appendChild(list);
      });

      dd.appendChild(listContainer);

      /* ── 검색 기능 연결 ── */
      searchInp.addEventListener('input', (e) => {
        e.stopPropagation();
        const q = searchInp.value.trim().toLowerCase();
        if (!q) {
          dd.querySelectorAll('.drive-file-item, .drive-folder-row, .folder-list').forEach(el => el.style.display = '');
          dd.querySelectorAll('.folder-list').forEach(l => l.style.display = 'none');
          return;
        }
        dd.querySelectorAll('.drive-folder-row').forEach(row => row.style.display = 'none');
        dd.querySelectorAll('.folder-list').forEach(l => l.style.display = 'block');
        dd.querySelectorAll('.drive-file-item').forEach(item => {
          const match = item.dataset.name?.toLowerCase().includes(q);
          item.style.display = match ? '' : 'none';
        });
      });
      searchInp.addEventListener('click', e => e.stopPropagation());
      searchInp.addEventListener('keydown', e => e.stopPropagation());
    }

    /* ── 하단 설정 변경 ── */
    const settingsItem = document.createElement('div');
    settingsItem.className = 'dd-item';
    settingsItem.style.cssText = 'color:rgba(255,255,255,0.35);font-size:11px;border-top:1px solid rgba(255,255,255,0.06);padding:10px 14px;display:flex;align-items:center;gap:6px;';
    settingsItem.innerHTML = '⚙️ Google 연동 설정 변경';
    settingsItem.addEventListener('click', () => { closeAll(); showGoogleSettingsDialog(null); });
    dd.appendChild(settingsItem);

  } catch(e) {
    dd.innerHTML = '';
    const errEl = document.createElement('div');
    errEl.style.cssText = 'padding:16px 14px;';

    /* 에러 원인별 안내 메시지 */
    let hint = '';
    const msg = (e.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('404')) {
      hint = '⚠️ <b>Folder ID를 확인하세요.</b><br>Drive 폴더 URL의 <code>folders/</code> 뒷부분을 정확히 복사했는지 확인하세요.';
    } else if (msg.includes('403') || msg.includes('forbidden') || msg.includes('permission')) {
      hint = '⚠️ <b>접근 권한이 없습니다.</b><br>로그인한 Google 계정이 해당 폴더에 접근 권한이 있는지 확인하세요.';
    } else if (msg.includes('401') || msg.includes('unauthorized') || msg.includes('invalid')) {
      hint = '⚠️ <b>인증이 만료되었습니다.</b><br>Google 로그아웃 후 다시 로그인하세요.';
    } else if (msg.includes('client id') || msg.includes('client_id')) {
      hint = '⚠️ <b>OAuth Client ID가 올바르지 않습니다.</b><br>Google Cloud Console에서 Client ID를 다시 확인하세요.';
    }

    errEl.innerHTML = `
      <div style="color:#f87171;font-size:13px;font-weight:600;margin-bottom:8px;">❌ Drive 연결 오류</div>
      <div style="color:rgba(255,255,255,0.5);font-size:11px;background:rgba(0,0,0,0.25);padding:8px 10px;border-radius:6px;word-break:break-all;margin-bottom:${hint?'10px':'0'}">${escHtml(e.message)}</div>
      ${hint ? `<div style="color:#fbbf24;font-size:11px;line-height:1.7;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.2);padding:8px 10px;border-radius:6px;">${hint}</div>` : ''}
    `;
    dd.appendChild(errEl);
    const btnWrap = document.createElement('div');
    btnWrap.style.cssText = 'display:flex;gap:8px;padding:8px 14px 14px;';

    const retryBtn = document.createElement('button');
    retryBtn.textContent = '🔄 다시 시도';
    retryBtn.style.cssText = 'flex:1;padding:8px;border:1px solid rgba(52,152,219,0.4);border-radius:6px;background:rgba(52,152,219,0.1);color:#64b5f6;font-size:12px;cursor:pointer;';
    retryBtn.onclick = async (ev) => { ev.stopPropagation(); dd.innerHTML=''; await populateServiceMenu(dd); };

    const settingBtn = document.createElement('button');
    settingBtn.textContent = '⚙️ 설정 변경';
    settingBtn.style.cssText = 'flex:1;padding:8px;border:1px solid rgba(255,255,255,0.15);border-radius:6px;background:rgba(255,255,255,0.05);color:rgba(255,255,255,0.6);font-size:12px;cursor:pointer;';
    settingBtn.onclick = (ev) => { ev.stopPropagation(); showGoogleSettingsDialog(dd); };

    btnWrap.appendChild(retryBtn);
    btnWrap.appendChild(settingBtn);
    dd.appendChild(btnWrap);
  }
}

/* ── 옵시디안 메뉴 ── */
async function populateObsidianMenu(dd) {
  dd.innerHTML = '<div class="dd-item">⏳ GitHub에서 불러오는 중...</div>';
  try {
    const tree = await ghGetTree();
    const files = tree
      .filter(f => !f.path.startsWith('.'))
      .map(f => {
        const parts = f.path.split('/');
        const name = parts[parts.length-1].replace(/\.md$/, '');
        const folder = parts.length > 1 ? parts.slice(0,-1).join('/') : '루트';
        return { name, path: f.path, folder };
      });
    const remotePaths = new Set(files.map(f => f.path));
    files.push(...getObsidianDraftFiles().filter(f => !remotePaths.has(f.path)));
    _obsPendingFiles.forEach(path => {
      if (remotePaths.has(path)) { _obsPendingFiles.delete(path); return; }
      const parts = path.split('/');
      files.push({ name: parts.at(-1).replace(/\.md$/i, ''), path, folder: parts.length > 1 ? parts.slice(0,-1).join('/') : '루트' });
    });
    dd.innerHTML = '';
    if (!files.length) { dd.innerHTML='<div class="dd-item">(파일 없음)</div>'; return; }
    const grouped = {};
    files.forEach(f => { const fol=f.folder||'루트'; if(!grouped[fol]) grouped[fol]=[]; grouped[fol].push(f); });

    // 전체 확장/축소 버튼
    const ctrlBar = document.createElement('div');
    ctrlBar.style.cssText = 'display:flex;gap:6px;padding:6px 12px;background:rgba(0,0,0,0.2);border-bottom:1px solid rgba(255,255,255,0.08);';
    const btnExpand = document.createElement('button');
    btnExpand.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    btnExpand.title = '전체 펼치기';
    btnExpand.style.cssText = 'display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:white;padding:4px 8px;border-radius:4px;cursor:pointer;';
    btnExpand.addEventListener('click', (e) => { e.stopPropagation(); dd.querySelectorAll('.folder-list').forEach(l=>l.style.display='block'); dd.querySelectorAll('.folder-arrow').forEach(a=>a.innerHTML='<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 5 4-5H4z"/></svg>'); });
    const btnCollapse = document.createElement('button');
    btnCollapse.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/></svg>';
    btnCollapse.title = '전체 접기';
    btnCollapse.style.cssText = 'display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:white;padding:4px 8px;border-radius:4px;cursor:pointer;';
    btnCollapse.addEventListener('click', (e) => { e.stopPropagation(); dd.querySelectorAll('.folder-list').forEach(l=>l.style.display='none'); dd.querySelectorAll('.folder-arrow').forEach(a=>a.innerHTML='<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M6 4l5 4-5 4V4z"/></svg>'); });
    ctrlBar.appendChild(btnExpand);
    ctrlBar.appendChild(btnCollapse);
    dd.appendChild(ctrlBar);

    // 루트 파일 먼저 표시 (폴더 없이)
    if (grouped['루트']) {
      grouped['루트'].forEach(f => {
        const item = makeDdItem('📄 '+f.name, () => {
          closeAll();
          loadObsidianFileByPath(f.path, f.name, '루트');
        });
        dd.appendChild(item);
      });
    }

    // 하위 폴더 표시
    Object.keys(grouped).sort().filter(fol => fol !== '루트').forEach(fol => {
      const folDiv = makeFolderRow(fol);
      const list = document.createElement('div');
      list.className = 'folder-list';
      list.style.display = 'none';
      folDiv.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = list.style.display !== 'none';
        list.style.display = open ? 'none' : 'block';
        const arrow = folDiv.querySelector('.folder-arrow');
        if (arrow) arrow.innerHTML = open ? '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M6 4l5 4-5 4V4z"/></svg>' : '<svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 5 4-5H4z"/></svg>';
      });
      dd.appendChild(folDiv);
      dd.appendChild(list);
      grouped[fol].forEach(f => {
        const item = makeDdItem('📄 '+f.name, () => {
          closeAll();
          loadObsidianFileByPath(f.path, f.name, fol);
        });
        item.style.paddingLeft='28px';
        list.appendChild(item);
      });
    });
    /* ── 🔒 private_vault / my_token 섹션 ── */
    const pvSep = document.createElement('div');
    pvSep.style.cssText = 'padding:7px 14px 5px;font-size:10px;color:rgba(255,255,255,0.3);letter-spacing:1px;text-transform:uppercase;border-top:1px solid rgba(255,255,255,0.08);margin-top:4px;display:flex;align-items:center;gap:6px;';
    pvSep.innerHTML = '🔒 Private Vault · my_token';
    dd.appendChild(pvSep);

    /* 로딩 표시 */
    const pvLoading = document.createElement('div');
    pvLoading.className = 'dd-item';
    pvLoading.style.cssText = 'color:rgba(255,255,255,0.35);font-size:12px;padding:6px 16px;';
    pvLoading.textContent = '⏳ 불러오는 중...';
    dd.appendChild(pvLoading);

    try {
      const pvFiles = await pvGetTree();
      pvLoading.remove();

      if (!pvFiles.length) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'dd-item';
        emptyEl.style.cssText = 'color:rgba(255,255,255,0.3);font-size:12px;padding:6px 16px;';
        emptyEl.textContent = '(my_token 폴더가 비어 있음)';
        dd.appendChild(emptyEl);
      } else {
        pvFiles.forEach(f => {
          const parts = f.path.split('/');
          const fname = parts[parts.length - 1].replace(/\.md$/, '');
          const item = makeDdItem('🔑 ' + fname, async () => {
            closeAll();
            /* 대시보드 숨기기 */
            const dash = document.getElementById('dashboard');
            if (dash) dash.style.display = 'none';
            document.querySelectorAll('.graph-controls').forEach(el => el.classList.remove('visible'));
            contentEl.innerHTML = `<div class="file-inner"><div class="breadcrumb">private_vault > my_token > ${escHtml(fname)}</div><div class="loading"><div class="loading-spinner"></div></div></div>`;
            try {
              const raw = await pvGetRawFile(f.path);
              contentEl.className = 'content markdown-body';
              contentEl.innerHTML = `<div class="file-inner">
                <div class="breadcrumb">🔒 private_vault > my_token > ${escHtml(fname)}</div>
                <h2 style="margin-bottom:16px;display:flex;align-items:center;gap:8px;">
                  <span style="font-size:14px;background:#fef3c7;color:#92400e;padding:3px 8px;border-radius:4px;font-size:11px;font-weight:700;">PRIVATE</span>
                  🔑 ${escHtml(fname)}
                </h2>
                ${f.path.endsWith('.md') ? mdToHtml(raw) : `<pre style="white-space:pre-wrap;font-size:13px;">${escHtml(raw)}</pre>`}
              </div>`;
            } catch(err) {
              contentEl.innerHTML = `<div class="file-inner"><div class="err">❌ ${escHtml(err.message)}</div></div>`;
            }
          });
          item.style.cssText += ';color:rgba(255,220,100,0.85);font-size:13px;';
          dd.appendChild(item);
        });
      }
    } catch(pvErr) {
      pvLoading.remove();
      const errEl = document.createElement('div');
      errEl.style.cssText = 'padding:6px 16px;font-size:11px;color:#f87171;';
      errEl.textContent = '❌ ' + pvErr.message;
      dd.appendChild(errEl);
      if (pvErr.message.includes('GitHub 로그인')) {
        const loginBtn = makeDdItem('🔐 GitHub 로그인', () => {
          closeAll();
          if (isGitHubPagesDeployment()) {
            showGitHubHostingNotice();
          } else {
            window.location.assign('/auth/github');
          }
        });
        loginBtn.style.cssText += ';color:#64b5f6;font-size:12px;';
        dd.appendChild(loginBtn);
      }
    }

  } catch(e) { dd.innerHTML=`<div class="dd-item" style="color:#e74c3c">⚠️ GitHub 로드 실패: ${escHtml(e.message)}</div>`; }
}

async function downloadObsidianFile(filePath, name) {
  try {
    if (!filePath) {
      showToast('다운로드하려면 먼저 저장 위치를 선택해 주세요.', true);
      return;
    }
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const r = await fetch(
      `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_BRANCH}/${encodedPath}`
    );
    if (!r.ok) throw new Error('다운로드 실패');
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href=url; a.download=name+'.md';
    document.body.appendChild(a); a.click(); URL.revokeObjectURL(url); a.remove();
    recordDownload(name, filePath);
  } catch(e) { showToast('❌ ' + escHtml(e.message), true); }
}

/* ── 파일 로드 ── */
async function loadFile(filePath, itemName, folder) {
  document.querySelectorAll('.graph-controls').forEach(el=>el.classList.remove('visible'));
  // 대시보드 숨기고 파일 모드로 전환
  const dash = document.getElementById('dashboard');
  if (dash) dash.style.display = 'none';
  contentEl.innerHTML=`<div class="file-inner"><div class="breadcrumb">${escHtml(folder)} > ${escHtml(itemName)}</div><div class="loading"><div class="loading-spinner"></div></div></div>`;
  if (filePath==='STATS')       { renderStats(folder,itemName); return; }
  if (filePath==='INTRO_STATS') { renderIntroStats(); return; }
  if (filePath==='NEW_DOC')     { renderNewDoc(); return; }
  if (filePath==='LOAD_DOC')    { openLocalDocument(); return; }
  if (filePath==='DELETE_FILE') { showDeleteDialog(); return; }
  try {
    const r = await fetch(filePath);
    if (!r.ok) throw new Error(`파일 없음: ${escHtml(filePath)}`);
    const md = await r.text();
    contentEl.className='content markdown-body';
    contentEl.innerHTML=`<div class="file-inner"><div class="breadcrumb">${escHtml(folder)} > ${escHtml(itemName)}</div>${mdToHtml(md)}</div>`;
  } catch(e) {
    contentEl.innerHTML=`<div class="file-inner"><div class="breadcrumb">${escHtml(folder)} > ${escHtml(itemName)}</div><div class="err">❌ ${escHtml(e.message)}</div></div>`;
  }
}

function renderNewDoc() {
  _editorMode = 'live';
  _currentFilePath = null;
  _currentFileSha = null;
  _currentRawContent = '';
  _currentFileName = '새문서.md';
  _currentFileFolder = '루트';
  renderEditor(_currentFileName, _currentFileFolder);
}

function openLocalDocument() {
  document.getElementById('vault-load-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'vault-load-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:99999;display:flex;align-items:center;justify-content:center;';

  const box = document.createElement('div');
  box.style.cssText = 'background:white;border-radius:14px;width:480px;max-width:93vw;max-height:82vh;display:flex;flex-direction:column;box-shadow:0 24px 64px rgba(0,0,0,.45);overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'padding:16px 20px 0;flex-shrink:0;';
  const title = document.createElement('div');
  title.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-size:16px;font-weight:700;color:#1e293b;margin-bottom:12px;';
  title.textContent = '📥 파일 불러오기';
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:none;border:none;font-size:18px;cursor:pointer;color:#94a3b8;padding:0 4px;';
  closeBtn.onclick = () => overlay.remove();
  title.appendChild(closeBtn);
  header.appendChild(title);

  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;border-bottom:2px solid #e2e8f0;';
  const mkTab = (label, key) => {
    const tab = document.createElement('button');
    tab.dataset.tabKey = key;
    tab.textContent = label;
    tab.style.cssText = 'padding:8px 18px;border:none;background:none;cursor:pointer;font-size:13px;font-weight:600;color:#94a3b8;border-bottom:2px solid transparent;margin-bottom:-2px;';
    tab.onclick = () => switchTab(key);
    return tab;
  };
  const tabObs = mkTab('📂 옵시디안 (GitHub)', 'obs');
  const tabDrive = mkTab('📁 구글드라이브', 'drive');
  tabBar.appendChild(tabObs);
  tabBar.appendChild(tabDrive);
  header.appendChild(tabBar);
  box.appendChild(header);

  const treeWrap = document.createElement('div');
  treeWrap.style.cssText = 'flex:1;overflow-y:auto;padding:10px 12px;min-height:200px;';
  box.appendChild(treeWrap);



  overlay.appendChild(box);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);


  function highlightRow(row) {
    treeWrap.querySelectorAll('[data-sel]').forEach(el => {
      el.removeAttribute('data-sel');
      el.style.background = '';
      el.style.color = '';
    });
    row.dataset.sel = '1';
    row.style.background = '#eff6ff';
    row.style.color = '#2563eb';
  }

  async function switchTab(key) {
    [tabObs, tabDrive].forEach(tab => {
      const active = tab.dataset.tabKey === key;
      tab.style.color = active ? '#2563eb' : '#94a3b8';
      tab.style.borderBottomColor = active ? '#2563eb' : 'transparent';
    });
    if (key === 'obs') await renderObsTree();
    else await renderDriveTree();
  }

  async function renderObsTree() {
    treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;font-size:13px;">⏳ 옵시디안 목록 불러오는 중...</div>';
    try {
      const tree = await ghGetTree();
      const files = tree.filter(f => !f.path.startsWith('.') && /\.md$/i.test(f.path)).map(f => {
        const parts = f.path.split('/');
        return { name: parts.pop(), path: f.path, folder: parts.length ? parts.join('/') : '루트', sha: f.sha, source: 'obs' };
      });
      const grouped = {};
      files.forEach(file => (grouped[file.folder] = grouped[file.folder] || []).push(file));
      treeWrap.innerHTML = '';

      const mkFileRow = (file, indent = 10) => {
        const row = document.createElement('div');
        row.style.cssText = `display:flex;align-items:center;padding:6px ${indent}px;border-radius:6px;cursor:pointer;font-size:13px;color:#334155;gap:7px;`;
        row.innerHTML = '<span style="opacity:.6;font-size:12px">📄</span><span>' + escHtml(file.name) + '</span>';
        row.onclick = () => { highlightRow(row); };
        row.ondblclick = () => { highlightRow(row); loadSelectedDocument(file); };
        return row;
      };

      if (grouped['루트']) grouped['루트'].forEach(file => treeWrap.appendChild(mkFileRow(file)));
      Object.keys(grouped).sort().filter(folder => folder !== '루트').forEach(folder => {
        const folderRow = document.createElement('div');
        folderRow.style.cssText = 'display:flex;align-items:center;gap:5px;padding:6px 10px;font-size:12px;color:#64748b;font-weight:700;cursor:pointer;user-select:none;border-radius:6px;';
        folderRow.innerHTML = '<span>▸</span><span>📁 ' + escHtml(folder) + '</span>';
        const subList = document.createElement('div');
        subList.style.display = 'none';
        folderRow.onclick = () => {
          const open = subList.style.display !== 'none';
          subList.style.display = open ? 'none' : 'block';
          folderRow.querySelector('span').textContent = open ? '▸' : '▾';
        };
        grouped[folder].forEach(file => subList.appendChild(mkFileRow(file, 28)));
        treeWrap.appendChild(folderRow);
        treeWrap.appendChild(subList);
      });
    } catch (error) {
      treeWrap.innerHTML = `<div style="color:#dc2626;padding:16px;">❌ 목록 로드 실패: ${escHtml(error.message)}</div>`;
    }
  }

  async function renderDriveTree() {
    treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;font-size:13px;">⏳ Drive 목록 불러오는 중...</div>';
    try {
      const tok = await getDriveToken();
      const listFolder = async (folderId, pathPrefix) => {
        const url = 'https://www.googleapis.com/drive/v3/files?' +
          `q=${encodeURIComponent("'" + folderId + "' in parents and trashed=false")}` +
          '&pageSize=200&fields=files(id,name,mimeType)&orderBy=folder,name';
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
        if (!r.ok) throw new Error('Drive 목록 오류 ' + r.status);
        const data = await r.json();
        return (data.files || []).filter(file => file.id && file.name).map(file => ({
          ...file,
          isFolder: file.mimeType === 'application/vnd.google-apps.folder',
          path: pathPrefix ? pathPrefix + '/' + file.name : file.name,
          source: 'drive'
        }));
      };
      const items = await listFolder('root', '');
      treeWrap.innerHTML = '';
      if (!items.length) {
        treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;">📂 파일이 없습니다.</div>';
        return;
      }

      const mkDriveRow = (file, indent = 10) => {
        const row = document.createElement('div');
        row.style.cssText = `display:flex;align-items:center;padding:7px ${indent}px;border-radius:6px;cursor:pointer;font-size:13px;color:#334155;gap:7px;`;
        row.innerHTML = `<span style="opacity:.7;font-size:12px">${file.isFolder ? '📁' : '📄'}</span><span>${escHtml(file.name)}</span>`;
        row.onclick = () => { highlightRow(row); };
        row.ondblclick = () => { highlightRow(row); loadSelectedDocument(file); };
        return row;
      };
      const mkFolderRow = (folder, container, indent = 10) => {
        const row = document.createElement('div');
        row.style.cssText = `display:flex;align-items:center;gap:5px;padding:7px ${indent}px;font-size:13px;color:#334155;cursor:pointer;border-radius:6px;`;
        row.innerHTML = '<span>▸</span><span>📁 ' + escHtml(folder.name) + '</span>';
        const subList = document.createElement('div');
        subList.style.display = 'none';
        let loaded = false;
        row.onclick = async () => {
          const open = subList.style.display !== 'none';
          subList.style.display = open ? 'none' : 'block';
          row.querySelector('span').textContent = open ? '▸' : '▾';
          if (!loaded) {
            loaded = true;
            try {
              const children = await listFolder(folder.id, folder.path);
              children.forEach(child => {
                if (child.isFolder) mkFolderRow(child, subList, indent + 18);
                else subList.appendChild(mkDriveRow(child, indent + 18));
              });
            } catch (error) {
              subList.innerHTML = `<div style="padding:8px 28px;color:#dc2626;font-size:12px;">${escHtml(error.message)}</div>`;
            }
          }
        };
        container.appendChild(row);
        container.appendChild(subList);
      };
      items.forEach(item => {
        if (item.isFolder) mkFolderRow(item, treeWrap);
        else treeWrap.appendChild(mkDriveRow(item));
      });
    } catch (error) {
      treeWrap.innerHTML = `<div style="color:#dc2626;padding:16px;">❌ ${escHtml(error.message)}</div>`;
    }
  }

  async function loadSelectedDocument(selectedFile) {
    try {
      let text = '';
      let name = selectedFile.name;
      let folder = selectedFile.folder || '루트';
      if (selectedFile.source === 'obs') {
        const meta = await ghGetFileMeta(selectedFile.path);
        text = atob(meta.content.replace(/\n/g, ''));
        try { text = decodeURIComponent(escape(text)); } catch (_) {}
        _currentFilePath = selectedFile.path;
        _currentFileSha = meta.sha;
      } else {
        const tok = await getDriveToken();
        const isGoogleDoc = selectedFile.mimeType && selectedFile.mimeType.startsWith('application/vnd.google-apps.');
        const url = isGoogleDoc
          ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(selectedFile.id)}/export?mimeType=text/plain`
          : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(selectedFile.id)}?alt=media`;
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
        if (!r.ok) throw new Error('Drive 파일 읽기 실패 ' + r.status);
        text = await r.text();
        if (selectedFile.path.includes('/')) folder = selectedFile.path.split('/').slice(0, -1).join('/');
        _currentFilePath = null;
        _currentFileSha = null;
      }
      overlay.remove();
      _editorMode = 'live';
      _currentRawContent = text;
      _currentFileName = name;
      _currentFileFolder = folder;
      renderEditor(name, folder);
      showToast(`✅ "${name}" 불러오기 완료`);
    } catch (error) {
      showToast('❌ ' + error.message, true);
    }
  }

  switchTab('obs');
}

let _ndMode = 'live';

function getLiveLineIndex(ta) {
  if (!ta) return 0;
  return ta.value.slice(0, ta.selectionStart).split(/\r\n|\r|\n/).length - 1;
}

function inlineMarkdownToHtml(source) {
  let text = escHtml(String(source));
  text = text.replace(/`([^`]+)`/g,'<code class="live-inline-code">$1</code>');
  text = text.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g,'<strong>$1</strong>');
  text = text.replace(/~~([^~]+)~~/g,'<s>$1</s>');
  text = text.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g,'<em>$1</em>');
  text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g,'<span class="wiki-link" data-wiki-target="$1">$2</span>');
  text = text.replace(/\[\[([^\]]+)\]\]/g,'<span class="wiki-link" data-wiki-target="$1">$1</span>');
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return text;
}

function renderLiveMarkdownLine(line, active) {
  if (active) return `<div class="live-source-line">${escHtml(line) || '&nbsp;'}</div>`;
  if (!line.trim()) return '<div class="live-source-line">&nbsp;</div>';
  let rendered = line;

  const heading = rendered.match(/^(#{1,6})\s+(.+)$/);
  if (heading) {
    const level = heading[1].length;
    rendered = `<span class="live-heading live-h${level}">${inlineMarkdownToHtml(heading[2])}</span>`;
  } else if (/^[-*]\s+\[[ xX]\]\s+/.test(rendered)) {
    const checked = /^[-*]\s+\[([xX])\]\s+/.test(rendered);
    const text = rendered.replace(/^[-*]\s+\[[ xX]\]\s+/, '');
    rendered = `<span class="live-task">${checked?'☑':'☐'}</span> ${inlineMarkdownToHtml(text)}`;
  } else if (/^([-*]|\d+\.)\s+/.test(rendered)) {
    const marker = rendered.match(/^([-*]|\d+\.)\s+/)?.[1] || '-';
    const text = rendered.replace(/^([-*]|\d+\.)\s+/, '');
    rendered = `<span class="live-list-marker">${escHtml(marker)}</span> ${inlineMarkdownToHtml(text)}`;
  } else if (/^>\s*\[!/.test(rendered)) {
    rendered = `<span class="live-callout">${inlineMarkdownToHtml(rendered.replace(/^>\s*\[![^]]+\]\s*/, '').replace(/^>\s*/, ''))}</span>`;
  } else if (/^>\s*/.test(rendered)) {
    rendered = `<span class="live-quote">${inlineMarkdownToHtml(rendered.replace(/^>\s*/, ''))}</span>`;
  } else {
    rendered = inlineMarkdownToHtml(rendered);
  }

  return `<div class="live-source-line live-rendered-line">${rendered}</div>`;
}

function ndSyncEditorScroll() {
  const ta = document.getElementById('nd-textarea');
  const backdrop = document.getElementById('nd-live-backdrop');
  if (ta && backdrop) backdrop.scrollTop = ta.scrollTop;
}

function ndSyncEnter(event) {
  if (event.key !== 'Enter') return;
  if (event.isComposing) return;
  event.preventDefault();
  const ta = document.getElementById('nd-textarea');
  if (!ta) return;
  const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos);
  const after = ta.value.slice(ta.selectionEnd);
  const lineStart = before.lastIndexOf('\n') + 1;
  const currentLine = before.slice(lineStart);
  const listMatch = currentLine.match(/^(\s*)([-*+] |\d+\.\s)(.*)$/);
  const prefix = listMatch
    ? listMatch[1] + (listMatch[2].includes('.') ? `${parseInt(listMatch[2],10)+1}. ` : listMatch[2])
    : '';
  ta.value = before + '\n' + prefix + after;
  const nextPos = pos + 1 + prefix.length;
  ta.setSelectionRange(nextPos, nextPos);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ndSyncPreview();
  requestAnimationFrame(() => {
    ndSyncPreview();
    requestAnimationFrame(ndSyncPreview);
  });
}

function ndSyncPreview() {
  const ta = document.getElementById('nd-textarea');
  const backdrop = document.getElementById('nd-live-backdrop');
  if (!ta || !backdrop) return;
  const active = getLiveLineIndex(ta);
  backdrop.innerHTML = ta.value.split(/\r\n|\r|\n/).map((line,index)=>renderLiveMarkdownLine(line,index===active)).join('');
  backdrop.querySelectorAll('.wiki-link').forEach(link=>link.addEventListener('click',()=>openWikiTarget(link.dataset.wikiTarget||'')));
  backdrop.scrollTop = ta.scrollTop;
}

async function saveNewDoc() {
  // _ndMode 기준으로 textarea 선택
  let body = document.getElementById('nd-textarea')?.value || '';

  // 둘 다 비어있으면 fallback
  if (!body.trim()) {
    body = document.getElementById('nd-textarea')?.value || '';
  }

  if (!body.trim()) { showToast('❌ 내용을 입력하세요', true); return; }

  _currentRawContent = body;
  _currentFilePath = null;
  _currentFileSha  = null;
  showSaveDialog('새문서.md', '루트');
}



function readLocalArray(key) {
  const stored = localStorage.getItem(key);
  if (stored === null) return [];
  try {
    const value = JSON.parse(stored);
    if (Array.isArray(value)) return value;
  } catch (error) {
    console.warn(`Ignoring invalid local data for ${key}.`, error);
    return [];
  }
  console.warn(`Ignoring invalid local data for ${key}: expected an array.`);
  return [];
}

function readDownloadStats() {
  return readLocalArray('downloadStats')
    .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry))
    .map(entry => ({
      ...entry,
      count: Number.isSafeInteger(entry.count) && entry.count >= 0 ? entry.count : 0,
    }));
}

function renderStats(folder, itemName) {
  const dlStats = readDownloadStats();
  const visits  = readLocalArray('visitLog')
    .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry));
  dlStats.sort((a,b)=>new Date(b.lastDownload)-new Date(a.lastDownload));

  let dlRows = dlStats.length
    ? dlStats.map(s=>`<tr style="border-bottom:1px solid #f0f4f8"><td style="padding:10px 14px">${escHtml(s.fileName)}</td><td style="padding:10px 14px;text-align:center;color:#3498db;font-weight:700">${s.count}회</td><td style="padding:10px 14px;font-size:12px;color:#94a3b8">${escHtml(s.lastDownload)}</td></tr>`).join('')
    : '<tr><td colspan="3" style="padding:20px;text-align:center;color:#94a3b8">기록 없음</td></tr>';

  let visitRows = visits.slice(0,20).length
    ? visits.slice(0,20).map(v=>`<tr style="border-bottom:1px solid #f0f4f8"><td style="padding:10px 14px;font-size:12px">${escHtml(v.time||'')}</td></tr>`).join('')
    : '<tr><td style="padding:20px;text-align:center;color:#94a3b8">기록 없음</td></tr>';

  contentEl.className='content markdown-body';
  contentEl.innerHTML=`<div class="file-inner">
    <div class="breadcrumb">${escHtml(folder)} > ${escHtml(itemName)}</div>
    <div class="stats-panel">
      <div class="stats-panel-title">📊 사용 통계</div>
      <div class="stats-grid">
        <div class="stats-card"><div class="stats-card-num">${visits.length}</div><div class="stats-card-label">총 접속</div></div>
        <div class="stats-card"><div class="stats-card-num">${dlStats.reduce((a,s)=>a+s.count,0)}</div><div class="stats-card-label">총 다운로드</div></div>
        <div class="stats-card"><div class="stats-card-num">${dlStats.length}</div><div class="stats-card-label">파일 종류</div></div>
      </div>
      <div class="stats-log-wrap">
        <div class="stats-log-title">다운로드 통계 <button class="stats-reset-btn" onclick="resetAllStats()">🗑️ 초기화</button></div>
        <table style="width:100%;border-collapse:collapse">
          <tr style="background:#f8fafc;font-size:12px;color:#64748b"><th style="padding:8px 14px;text-align:left">파일명</th><th style="padding:8px 14px;text-align:center">횟수</th><th style="padding:8px 14px;text-align:left">마지막</th></tr>
          ${dlRows}
        </table>
      </div>
      <div class="stats-log-wrap" style="margin-top:12px">
        <div class="stats-log-title">👁️ 최근 접속 기록</div>
        <table style="width:100%;border-collapse:collapse">
          <tr style="background:#f8fafc;font-size:12px;color:#64748b"><th style="padding:8px 14px;text-align:left">시간</th></tr>
          ${visitRows}
        </table>
      </div>
    </div>
  </div>`;
}

/* ── 마크다운 → HTML ── */
function mdToHtml(md) {
  if (!md) return '';
  if (typeof DOMPurify === 'undefined') return `<pre>${escHtml(md)}</pre>`;

  let renderedMd = String(md).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (match, target, alias) => {
    const label = alias || target;
    return `<span class="wiki-link" data-wiki-target="${escHtml(target.trim())}">${escHtml(label.trim())}</span>`;
  });

  const sanitizeHtml = (html) => {
    const clean = DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'form', 'button', 'iframe', 'object', 'embed', 'script'],
      FORBID_ATTR: ['style', 'srcdoc'],
    });
    const template = document.createElement('template');
    template.innerHTML = clean;
    template.content.querySelectorAll('input[type="checkbox"]').forEach(input => {
      input.disabled = true;
      input.setAttribute('aria-disabled', 'true');
    });
    template.content.querySelectorAll('a').forEach(link => {
      link.setAttribute('rel', 'noopener noreferrer');
      if (link.getAttribute('target') === '_blank') {
        link.setAttribute('rel', 'noopener noreferrer');
      }
    });
    return template.innerHTML;
  };

  if (typeof marked !== 'undefined') {
    // marked.js 설정
    marked.setOptions({
      breaks: true,       // 단일 줄바꿈 → <br>
      gfm: true,          // GitHub Flavored Markdown (표, 체크박스 등)
      highlight: function(code, lang) {
        if (typeof hljs !== 'undefined' && lang && hljs.getLanguage(lang)) {
          return hljs.highlight(code, { language: lang }).value;
        }
        return typeof hljs !== 'undefined' ? hljs.highlightAuto(code).value : code;
      }
    });
    return sanitizeHtml(marked.parse(renderedMd));
  }
  // fallback: marked 로드 전
  const escaped = escHtml(md);
  return sanitizeHtml('<p>' + escaped
    .replace(/^### (.+)$/gm,'<h3>$1</h3>')
    .replace(/^## (.+)$/gm,'<h2>$1</h2>')
    .replace(/^# (.+)$/gm,'<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
    .replace(/\*(.+?)\*/g,'<em>$1</em>')
    .replace(/\[(.+?)\]\((.+?)\)/g,'<a href="$2" target="_blank">$1</a>')
    .replace(/`(.+?)`/g,'<code>$1</code>')
    .replace(/^- (.+)$/gm,'<li>$1</li>')
    .replace(/\n\n/g,'</p><p>')
    .replace(/\n/g,'<br>') + '</p>');
}

/* ── 통계 ── */
function recordDownload(name, id) {
  const s = readDownloadStats();
  const now = new Date().toLocaleString('ko-KR');
  const ex = s.find(x=>x.fileId===id);
  if (ex) { ex.count++; ex.lastDownload=now; }
  else s.push({ fileId:id, fileName:name, count:1, firstDownload:now, lastDownload:now });
  localStorage.setItem('downloadStats', JSON.stringify(s));
}

async function recordVisit() {
  let v = readLocalArray('visitLog')
    .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry));
  v = v.map(entry => ({ time: entry.time })).filter(entry => entry.time);
  v.unshift({ time:new Date().toLocaleString('ko-KR') });
  if (v.length>50) v=v.slice(0,50);
  localStorage.setItem('visitLog', JSON.stringify(v));
  showDashboard();
}

function resetAllStats() {
  if (!confirm('통계를 초기화하시겠습니까?')) return;
  localStorage.removeItem('visitLog'); localStorage.removeItem('downloadStats');
  showDashboard();
}


function renderIntroStats() {
  const visits = readLocalArray('visitLog')
    .filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry));
  const dl     = readDownloadStats();
  const total  = dl.reduce((s,d)=>s+d.count, 0);

  const visitRows = visits.slice(0,10).map((v,i)=>
    `<tr><td style="color:#bbb;padding:8px 12px">${i+1}</td>
     <td style="padding:8px 12px;text-align:right;color:#64748b;font-size:12px">${escHtml(v.time||'-')}</td></tr>`
  ).join('');

  const dlRows = [...dl].sort((a,b)=>b.count-a.count).slice(0,10).map(s=>
    `<tr><td style="padding:8px 12px">${escHtml(s.fileName)}</td>
     <td style="padding:8px 12px;text-align:center;font-weight:700;color:#3498db">${s.count}회</td>
     <td style="padding:8px 12px;text-align:right;color:#64748b;font-size:12px">${escHtml(s.lastDownload||'')}</td></tr>`
  ).join('');

  contentEl.className = 'content markdown-body';
  contentEl.innerHTML = `
  <div class="file-inner">
    <div class="breadcrumb">소개 > 접속 통계</div>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:24px">
      <h2 style="margin:0">📊 접속 통계</h2>
      <button onclick="resetAllStats()" style="background:none;border:1px solid #e2e8f0;border-radius:4px;padding:5px 12px;font-size:12px;color:#94a3b8;cursor:pointer;">🗑️ 초기화</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:28px">
      <div style="background:#f0f7ff;border:1px solid #bfdbfe;border-radius:10px;padding:20px;text-align:center">
        <div style="font-size:36px;font-weight:800;color:#3498db">${visits.length}</div>
        <div style="font-size:12px;color:#64748b;margin-top:4px">👁️ 총 접속</div>
      </div>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:20px;text-align:center">
        <div style="font-size:36px;font-weight:800;color:#22c55e">${total}</div>
        <div style="font-size:12px;color:#64748b;margin-top:4px">⬇️ 총 다운로드</div>
      </div>
      <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:20px;text-align:center">
        <div style="font-size:36px;font-weight:800;color:#f97316">${dl.length}</div>
        <div style="font-size:12px;color:#64748b;margin-top:4px">📄 파일 종류</div>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
      <div>
        <div style="font-size:13px;font-weight:700;color:#64748b;margin-bottom:10px;letter-spacing:.5px">최근 접속 기록</div>
        <div style="border:1px solid #e8edf2;border-radius:8px;overflow:hidden">
          ${visits.length
            ? '<table style="width:100%;border-collapse:collapse">'
              + '<thead><tr style="background:#f8fafc"><th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8">#</th><th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8">시간</th></tr></thead>'
              + '<tbody>' + visitRows + '</tbody></table>'
            : '<div style="padding:20px;text-align:center;color:#94a3b8;font-size:13px">기록 없음</div>'}
        </div>
      </div>
      <div>
        <div style="font-size:13px;font-weight:700;color:#64748b;margin-bottom:10px;letter-spacing:.5px">다운로드 통계</div>
        <div style="border:1px solid #e8edf2;border-radius:8px;overflow:hidden">
          ${dl.length
            ? '<table style="width:100%;border-collapse:collapse">'
              + '<thead><tr style="background:#f8fafc"><th style="padding:8px 12px;text-align:left;font-size:11px;color:#94a3b8">파일명</th><th style="padding:8px 12px;text-align:center;font-size:11px;color:#94a3b8">횟수</th><th style="padding:8px 12px;text-align:right;font-size:11px;color:#94a3b8">마지막</th></tr></thead>'
              + '<tbody>' + dlRows + '</tbody></table>'
            : '<div style="padding:20px;text-align:center;color:#94a3b8;font-size:13px">기록 없음</div>'}
        </div>
      </div>
    </div>
  </div>`;
}

/* ── 모바일 ── */
function toggleDrawer() {
  const drawer = document.getElementById('mobileDrawer');
  const overlay = document.getElementById('mobileOverlay');
  const isOpen = drawer.classList.toggle('open');
  overlay.classList.toggle('show', isOpen);
  document.querySelector('.hamburger')?.setAttribute('aria-expanded', String(isOpen));
}
function closeDrawer() {
  document.getElementById('mobileDrawer').classList.remove('open');
  document.getElementById('mobileOverlay').classList.remove('show');
  document.querySelector('.hamburger')?.setAttribute('aria-expanded', 'false');
}

// showDashboard: 위에서 정의됨

function showGraph() { /* 화면 유지 */ }
function hideGraph() { /* 화면 유지 */ }

/* ── 초기화 ── */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    renderMenu();
    recordVisit();
    initObsidianGraph();
    updateGithubAuthButton();
    updateNavbarLoginBtn();
  });
} else {
  renderMenu();
  recordVisit();
  initObsidianGraph();
  updateGithubAuthButton();
  updateNavbarLoginBtn();
}

// navbar hover 이벤트 - 함수 정의 후 등록
document.getElementById('navbar').addEventListener('mouseenter', showGraph);
document.getElementById('navbar').addEventListener('mouseleave', hideGraph);

/* ── 옵시디안 그래프 ── */
let graphZoom = null, graphSvg = null, graphSim = null, graphPaused = false;

async function initObsidianGraph() {
  // DOM 렌더링 완료 후 실행 (offsetWidth 보장)
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  const wrap = document.getElementById('graph-wrap');
  const svg  = document.getElementById('obs-graph');
  if (!svg || !wrap) return;
  const syncStatus = document.getElementById('graph-sync-status');
  if (syncStatus) syncStatus.textContent = 'SYNCING';

  // wrap 크기가 0이면 잠깐 기다리기
  if (wrap.offsetWidth === 0) {
    await new Promise(r => setTimeout(r, 100));
  }

  // 로딩 표시
  svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="#666" font-size="13" dy=".3em">⏳ 그래프 로딩 중...</text>';

  try {
    // GitHub 트리에서 노드 생성
    const tree = await ghGetTree();
    // Load note contents with bounded concurrency so static hosting can build real wiki links.
    const rawNodes = tree
      .filter(f => !f.path.startsWith('.'))
      .map(f => {
        const parts = f.path.split('/');
        const name   = parts[parts.length-1].replace(/\.md$/, '');
        const folder = parts.length > 1 ? parts.slice(0,-1).join('/') : '루트';
        return { id: f.path.replace(/\.md$/, ''), name, path: f.path, folder, tags: [] };
      });

    const noteContents = new Map();
    const failedNotePaths = [];
    let nextNoteIndex = 0;
    const workerCount = Math.min(8, rawNodes.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (nextNoteIndex < rawNodes.length) {
        const note = rawNodes[nextNoteIndex++];
        try {
          const raw = await ghGetRawFile(note.path);
          noteContents.set(note.path, raw);
          const fm = raw.match(/^---[\s\S]*?---/);
          if (fm) {
            const fmText = fm[0];
            // [tag1, tag2] 인라인 배열 형식
            const inlineArr = fmText.match(/^tags:\s*\[([^\]]+)\]/im);
            if (inlineArr) {
              note.tags = inlineArr[1].split(',').map(t=>t.trim().replace(/^['"]|['"]$/g,'')).filter(Boolean);
            } else {
              // block 리스트 형식 (- tag)
              const blockM = fmText.match(/^tags:\s*\n((?:[ \t]*-[ \t]*[^\n]+\n?)+)/im);
              if (blockM) {
                note.tags = [...blockM[1].matchAll(/^[ \t]*-[ \t]*(.+)/gm)].map(m=>m[1].trim());
              } else {
                // 공백/쉼표 구분 인라인
                const plainM = fmText.match(/^tags:\s*([^\n\[{]+)/im);
                if (plainM) note.tags = plainM[1].split(/[,\s]+/).map(t=>t.trim()).filter(Boolean);
              }
            }
          }
        } catch (error) {
          failedNotePaths.push(note.path);
        }
      }
    }));

    const nodes = rawNodes.map(n => ({ ...n, isTag: false }));

    if (!nodes.length) {
      svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="#aaa" font-size="13" dy=".3em">노트가 없습니다</text>';
      return;
    }

    // ── 태그 독립 노드 생성 ──
    const allTags = new Set();
    nodes.forEach(n => (n.tags||[]).forEach(t => allTags.add(t)));
    const tagNodes = [...allTags].map(t => ({
      id: '__tag__' + t, name: t, path: null, folder: '__tag__', tags: [], isTag: true
    }));
    const allNodes = [...nodes, ...tagNodes];

    // Build note-to-note links from actual Obsidian wikilinks, then add tag relationships.
    const links = buildWikiLinks(nodes, noteContents);
    const linkSet = new Set(
      links.map(link => `${[link.source, link.target].sort().join('||')}|${link.type}`)
    );
    const addLink = (a, b, type) => {
      const key = [a,b].sort().join('||') + '|' + type;
      if (!linkSet.has(key)) { linkSet.add(key); links.push({ source: a, target: b, type }); }
    };
    // 파일 → 태그 노드 연결
    nodes.forEach(n => {
      (n.tags||[]).forEach(t => {
        addLink(n.id, '__tag__' + t, 'tag');
      });
    });

    const wikiLinkCount = links.filter(link => link.type === 'wiki').length;
    const tagLinkCount = links.filter(link => link.type === 'tag').length;
    document.getElementById('graph-note-count').textContent = nodes.length.toLocaleString();
    document.getElementById('graph-wiki-count').textContent = wikiLinkCount.toLocaleString();
    document.getElementById('graph-tag-count').textContent = tagLinkCount.toLocaleString();
    if (syncStatus) syncStatus.textContent = failedNotePaths.length ? 'PARTIAL' : 'LIVE';

    drawGraph(svg, allNodes, links);
    document.getElementById('graph-wrap').classList.add('loaded');
    if (failedNotePaths.length) {
      console.warn(`Could not load ${failedNotePaths.length} Markdown files for graph links.`);
      showToast(`${failedNotePaths.length}개 노트 내용을 읽지 못해 연결 일부가 생략되었습니다.`, true);
    }
    // 버튼 아이콘 현재 스타일로 동기화
    const sb = document.getElementById('graph-style-btn');
    if (sb) { sb.textContent = _graphStyles[_graphStyle]; sb.title = _graphLabels[_graphStyle]; }
  } catch(e) {
    if (syncStatus) syncStatus.textContent = 'ERROR';
    svg.innerHTML = `<text x="50%" y="50%" text-anchor="middle" fill="#e74c3c" font-size="12" dy=".3em">⚠️ GitHub 연결 실패: ${escHtml(e.message)}</text>`;
  }
}

/* ── 그래프 스타일 관리 ── */
let _graphStyle = 3; // 0=은하수 1=포스 2=버블 3=지구본
const _graphStyles = ['🌌','🕸','🔵','🌍'];
const _graphLabels = ['은하수','포스그래프','버블차트','3D지구본'];
let _graphNodes = null, _graphLinks = null;

function cycleGraphStyle() {
  _graphStyle = (_graphStyle + 1) % 4;
  const btn = document.getElementById('graph-style-btn');
  if (btn) {
    btn.textContent = _graphStyles[_graphStyle];
    btn.title = _graphLabels[_graphStyle];
  }
  const svgEl = document.getElementById('obs-graph');
  if (svgEl && _graphNodes) drawGraph(svgEl, _graphNodes, _graphLinks);
}

function drawGraph(svgEl, nodes, links) {
  // 노드/링크 저장 (스타일 전환용)
  _graphNodes = nodes; _graphLinks = links;

  if (_graphStyle === 0) drawGalaxy(svgEl, nodes, links);
  else if (_graphStyle === 1) drawForce(svgEl, nodes, links);
  else if (_graphStyle === 2) drawBubble(svgEl, nodes, links);
  else drawGlobe(svgEl, nodes, links);
}

/* ════════════════════════════════
   🌌 은하수 스타일
════════════════════════════════ */
function drawGalaxy(svgEl, nodes, links) {
  if(window._globeRAF){cancelAnimationFrame(window._globeRAF);window._globeRAF=null;}
  if(window._kaTimer){clearTimeout(window._kaTimer);window._kaTimer=null;}
  graphPaused=false; graphSim=null;

  const wrap=svgEl.parentElement;
  const W=wrap.offsetWidth||900, H=wrap.offsetHeight||600;
  const tooltip=document.getElementById('graph-tooltip');

  const PALETTE=['#7eb8f7','#fbbf67','#f9a8d4','#a78bfa','#67e8f9','#86efac','#fca5a5','#6ee7b7','#fdba74','#c4b5fd'];
  const TAG_CLR='#4ade80';
  const fileFolders=[...new Set(nodes.filter(n=>!n.isTag).map(n=>n.folder))];
  const folderColor=d3.scaleOrdinal(PALETTE).domain(fileFolders);
  const nodeColor=d=>d.isTag?TAG_CLR:folderColor(d.folder);

  const svg=d3.select(svgEl).attr('width',W).attr('height',H);
  svg.selectAll('*').remove();
  const defs=svg.append('defs');

  // 고정 배경색
  const bgGr=defs.append('radialGradient').attr('id','gx-bg').attr('cx','50%').attr('cy','50%');
  bgGr.append('stop').attr('offset','0%').attr('stop-color','#0a0f2e');
  bgGr.append('stop').attr('offset','100%').attr('stop-color','#020408');
  svg.append('rect').attr('width',W).attr('height',H).attr('fill','url(#gx-bg)');

  // 은하 중심 글로우 그라디언트
  const cGr=defs.append('radialGradient').attr('id','gx-core').attr('cx','50%').attr('cy','50%');
  cGr.append('stop').attr('offset','0%').attr('stop-color','rgba(160,120,255,0.3)');
  cGr.append('stop').attr('offset','100%').attr('stop-color','rgba(0,0,0,0)');

  const mkGlow=(id,blur)=>{
    const f=defs.append('filter').attr('id',id).attr('x','-80%').attr('y','-80%').attr('width','260%').attr('height','260%');
    f.append('feGaussianBlur').attr('in','SourceGraphic').attr('stdDeviation',blur).attr('result','blur');
    const m=f.append('feMerge');m.append('feMergeNode').attr('in','blur');m.append('feMergeNode').attr('in','SourceGraphic');
  };
  mkGlow('gx-nf',2.5);mkGlow('gx-nt',4.5);mkGlow('gx-arm',8);

  // 줌 레이어 (배경+별+콘텐츠 전부 여기 안에)
  const g=svg.append('g');
  const zoom=d3.zoom().scaleExtent([0.2,8]).on('zoom',e=>g.attr('transform',e.transform));
  svg.call(zoom); graphZoom=zoom; graphSvg=svg;

  // 배경 별 (줌과 함께 움직임)
  g.append('rect').attr('x',-W).attr('y',-H).attr('width',W*3).attr('height',H*3).attr('fill','url(#gx-bg)').attr('pointer-events','none');
  for(let i=0;i<280;i++){
    g.append('circle')
      .attr('cx',(Math.sin(i*127.1)*0.5+0.5)*W*1.5-W*0.25)
      .attr('cy',(Math.sin(i*311.7)*0.5+0.5)*H*1.5-H*0.25)
      .attr('r',(Math.sin(i*57.3)*0.5+0.5)*1.3+0.15)
      .attr('fill','white').attr('opacity',(Math.sin(i*93.1)*0.5+0.5)*0.55+0.06)
      .attr('pointer-events','none');
  }
  // 은하 중심 글로우
  g.append('ellipse').attr('cx',W/2).attr('cy',H/2).attr('rx',W*0.35).attr('ry',H*0.22).attr('fill','url(#gx-core)').attr('pointer-events','none');

  const CX=W/2, CY=H/2, MAX_R=Math.min(W,H)*0.44;
  const numArms=Math.max(fileFolders.length,1);

  // 나선팔 노드 배치
  const folderCnt={},folderIdx2={};
  nodes.filter(n=>!n.isTag).forEach(n=>{folderCnt[n.folder]=(folderCnt[n.folder]||0)+1;});
  nodes.forEach(n=>{
    if(n.isTag)return;
    const ai=fileFolders.indexOf(n.folder);
    folderIdx2[n.folder]=folderIdx2[n.folder]||0;
    const idx=folderIdx2[n.folder]++,total=folderCnt[n.folder];
    const armOffset=(2*Math.PI*ai)/numArms;
    const t=0.35+(idx/Math.max(total-1,1))*0.6;
    const r=MAX_R*t,theta=armOffset+t*2.8+(idx%3-1)*0.18;
    const spread=MAX_R*0.045*(1+t),perpAngle=theta+Math.PI/2;
    const scatter=(((idx*7+ai*13)%17)/17-0.5)*spread;
    n._px=CX+r*Math.cos(theta)+scatter*Math.cos(perpAngle);
    n._py=CY+r*Math.sin(theta)*0.55+scatter*Math.sin(perpAngle)*0.55;
  });
  const tagNodes=nodes.filter(n=>n.isTag);
  tagNodes.forEach((n,i)=>{
    const angle=(2*Math.PI*i)/Math.max(tagNodes.length,1)-Math.PI/2;
    n._px=CX+MAX_R*0.18*Math.cos(angle);n._py=CY+MAX_R*0.18*Math.sin(angle)*0.55;
  });

  // 나선팔 배경선 (줌 레이어 안)
  fileFolders.forEach((fol,ai)=>{
    const pts=[];
    for(let t=0;t<=1;t+=0.02){
      const ao=(2*Math.PI*ai)/numArms,th=ao+(0.3+t*0.65)*2.8,r=MAX_R*(0.3+t*0.65);
      pts.push([CX+r*Math.cos(th),CY+r*Math.sin(th)*0.55]);
    }
    const lg=d3.line().x(d=>d[0]).y(d=>d[1]).curve(d3.curveCatmullRom);
    g.append('path').attr('d',lg(pts)).attr('fill','none').attr('stroke',folderColor(fol)).attr('stroke-width',18).attr('stroke-opacity',0.12).attr('filter','url(#gx-arm)').attr('pointer-events','none');
    g.append('path').attr('d',lg(pts)).attr('fill','none').attr('stroke',folderColor(fol)).attr('stroke-width',1.5).attr('stroke-opacity',0.35).attr('pointer-events','none');
  });

  const lc={}; nodes.forEach(n=>{lc[n.id]=0;});
  links.forEach(l=>{const s=typeof l.source==='object'?l.source.id:l.source,t=typeof l.target==='object'?l.target.id:l.target;if(lc[s]!=null)lc[s]++;if(lc[t]!=null)lc[t]++;});
  const nodeR=d=>d.isTag?Math.max(5,Math.min(5+(lc[d.id]||0)*2.5,20)):Math.max(4,Math.min(4+(lc[d.id]||0)*1.2,15));

  const nodeById={}; nodes.forEach(n=>{nodeById[n.id]=n;});
  const linkData=links.map(l=>({src:nodeById[typeof l.source==='object'?l.source.id:l.source],tgt:nodeById[typeof l.target==='object'?l.target.id:l.target],type:l.type})).filter(l=>l.src&&l.tgt);

  const linkLayer=g.append('g');
  const linkEls=linkData.map(l=>linkLayer.append('line').attr('stroke',l.type==='tag'?'rgba(74,222,128,0.4)':'rgba(160,190,255,0.12)').attr('stroke-width',l.type==='tag'?1:0.6).attr('stroke-dasharray',l.type==='tag'?'4,3':'none').attr('x1',l.src._px).attr('y1',l.src._py).attr('x2',l.tgt._px).attr('y2',l.tgt._py));

  const nodeLayer=g.append('g');
  nodes.forEach(n=>{
    const ng=nodeLayer.append('g').attr('transform',`translate(${n._px},${n._py})`).style('cursor',n.isTag?'default':'pointer');
    ng.append('circle').attr('class','nhalo').attr('r',nodeR(n)+(n.isTag?7:4)).attr('fill','none').attr('stroke',nodeColor(n)).attr('stroke-width',n.isTag?1.5:0.8).attr('stroke-opacity',n.isTag?0.45:0.2);
    ng.append('circle').attr('class','nbody').datum(n).attr('r',nodeR(n)).attr('fill',nodeColor(n)).attr('fill-opacity',n.isTag?0.95:0.88).attr('filter',`url(#${n.isTag?'gx-nt':'gx-nf'})`);
    if(n.isTag){const r2=nodeR(n)*0.5;ng.append('polygon').attr('points',`0,${-r2} ${r2},0 0,${r2} ${-r2},0`).attr('fill','#56d364').attr('fill-opacity',0.65).attr('pointer-events','none');}
    ng.append('text').attr('x',nodeR(n)+5).attr('dy','0.35em').attr('font-size',n.isTag?'9.5px':'10px').attr('fill',n.isTag?'rgba(74,222,128,0.92)':'rgba(210,225,255,0.85)').attr('pointer-events','none').text(n.name.length>16?n.name.slice(0,16)+'…':n.name);
    _attachNodeEvents(ng,n,nodeR,nodeColor,lc,links,linkData,linkEls,nodeLayer,tooltip,nodeById);
  });
  svg.on('click',()=>{tooltip.style.display='none';});
}

/* ════════════════════════════════
   🕸 포스 그래프
════════════════════════════════ */
function drawForce(svgEl, nodes, links) {
  if(window._globeRAF){cancelAnimationFrame(window._globeRAF);window._globeRAF=null;}
  if(window._kaTimer){clearTimeout(window._kaTimer);window._kaTimer=null;}
  graphPaused=false;

  const wrap=svgEl.parentElement;
  const W=wrap.offsetWidth||900, H=wrap.offsetHeight||600;
  const tooltip=document.getElementById('graph-tooltip');

  const PALETTE=['#7eb8f7','#fbbf67','#f9a8d4','#a78bfa','#67e8f9','#86efac','#fca5a5','#6ee7b7','#fdba74','#c4b5fd'];
  const TAG_CLR='#4ade80';
  const fileFolders=[...new Set(nodes.filter(n=>!n.isTag).map(n=>n.folder))];
  const folderColor=d3.scaleOrdinal(PALETTE).domain(fileFolders);
  const nodeColor=d=>d.isTag?TAG_CLR:folderColor(d.folder);

  const svg=d3.select(svgEl).attr('width',W).attr('height',H);
  svg.selectAll('*').remove();
  const defs=svg.append('defs');
  svg.append('rect').attr('width',W).attr('height',H).attr('fill','#07111f');
  const mkGlow=(id,blur)=>{const f=defs.append('filter').attr('id',id).attr('x','-80%').attr('y','-80%').attr('width','260%').attr('height','260%');f.append('feGaussianBlur').attr('in','SourceGraphic').attr('stdDeviation',blur).attr('result','blur');const m=f.append('feMerge');m.append('feMergeNode').attr('in','blur');m.append('feMergeNode').attr('in','SourceGraphic');};
  mkGlow('ff-nf',2.5);mkGlow('ff-nt',4.5);mkGlow('ff-af',18);

  const lc={}; nodes.forEach(n=>{lc[n.id]=0;});
  links.forEach(l=>{const s=typeof l.source==='object'?l.source.id:l.source,t=typeof l.target==='object'?l.target.id:l.target;if(lc[s]!=null)lc[s]++;if(lc[t]!=null)lc[t]++;});
  const nodeR=d=>d.isTag?Math.max(5,Math.min(5+(lc[d.id]||0)*2.5,20)):Math.max(5,Math.min(5+(lc[d.id]||0)*1.3,18));

  const clusterR=Math.min(W,H)*0.30;
  const clusterCenter={};
  fileFolders.forEach((fol,i)=>{
    const angle=(2*Math.PI*i)/fileFolders.length-Math.PI/2;
    clusterCenter[fol]={x:W/2+clusterR*Math.cos(angle),y:H/2+clusterR*Math.sin(angle)};
  });

  const sim=d3.forceSimulation(nodes)
    .force('link',d3.forceLink(links).id(d=>d.id).distance(l=>l.type==='tag'?55:45).strength(l=>l.type==='tag'?0.3:0.7))
    .force('charge',d3.forceManyBody().strength(d=>d.isTag?-80:-160).distanceMax(300))
    .force('center',d3.forceCenter(W/2,H/2).strength(0.015))
    .force('collision',d3.forceCollide(d=>nodeR(d)+12).strength(0.85))
    .force('cluster-x',d3.forceX(d=>d.isTag?W/2:(clusterCenter[d.folder]?.x??W/2)).strength(d=>d.isTag?0.03:0.22))
    .force('cluster-y',d3.forceY(d=>d.isTag?H/2:(clusterCenter[d.folder]?.y??H/2)).strength(d=>d.isTag?0.03:0.22))
    .alphaMin(0.002).alphaDecay(0.008).velocityDecay(0.38);
  graphSim=sim;

  function keepAlive(){if(graphPaused)return;if(sim.alpha()<0.012)sim.alpha(0.05).restart();window._kaTimer=setTimeout(keepAlive,2500);}
  keepAlive();

  const g=svg.append('g');
  const zoom=d3.zoom().scaleExtent([0.15,10]).on('zoom',e=>g.attr('transform',e.transform));
  svg.call(zoom); graphZoom=zoom; graphSvg=svg;

  // 클러스터 영역 원
  const areaCircles={};
  fileFolders.forEach(fol=>{
    const ci=g.append('circle').attr('r',60).attr('fill',folderColor(fol)).attr('fill-opacity',0.04).attr('stroke',folderColor(fol)).attr('stroke-width',1.5).attr('stroke-opacity',0.2).attr('stroke-dasharray','6,4').attr('filter','url(#ff-af)');
    areaCircles[fol]=ci;
    areaCircles[fol+'_lbl']=g.append('text').attr('text-anchor','middle').attr('font-size','11px').attr('font-weight','700').attr('fill',folderColor(fol)).attr('fill-opacity',0.55).attr('pointer-events','none').text(fol);
  });

  const nodeById={}; nodes.forEach(n=>{nodeById[n.id]=n;});
  const linkData=links.map(l=>({src:nodeById[typeof l.source==='object'?l.source.id:l.source],tgt:nodeById[typeof l.target==='object'?l.target.id:l.target],type:l.type})).filter(l=>l.src&&l.tgt);

  const linkLayer=g.append('g');
  const linkEls=linkData.map(l=>linkLayer.append('line').attr('stroke',l.type==='tag'?'rgba(74,222,128,0.4)':'rgba(160,195,255,0.14)').attr('stroke-width',l.type==='tag'?1:0.6).attr('stroke-dasharray',l.type==='tag'?'4,3':'none').attr('stroke-linecap','round'));

  const nodeLayer=g.append('g');
  nodes.forEach(n=>{
    const ng=nodeLayer.append('g').style('cursor',n.isTag?'default':'pointer')
      .call(d3.drag().on('start',(e,d)=>{if(!e.active)sim.alphaTarget(0.25).restart();d.fx=d.x;d.fy=d.y;}).on('drag',(e,d)=>{d.fx=e.x;d.fy=e.y;}).on('end',(e,d)=>{if(!e.active)sim.alphaTarget(0);d.fx=null;d.fy=null;}));
    ng.append('circle').attr('class','nhalo').attr('r',nodeR(n)+(n.isTag?7:5)).attr('fill','none').attr('stroke',nodeColor(n)).attr('stroke-width',n.isTag?1.5:0.9).attr('stroke-opacity',n.isTag?0.45:0.2);
    ng.append('circle').attr('class','nbody').datum(n).attr('r',nodeR(n)).attr('fill',nodeColor(n)).attr('fill-opacity',n.isTag?0.95:0.88).attr('filter',`url(#${n.isTag?'ff-nt':'ff-nf'})`);
    if(n.isTag){const r2=nodeR(n)*0.5;ng.append('polygon').attr('points',`0,${-r2} ${r2},0 0,${r2} ${-r2},0`).attr('fill','#56d364').attr('fill-opacity',0.65).attr('pointer-events','none');}
    ng.append('text').attr('x',nodeR(n)+5).attr('dy','0.35em').attr('font-size',n.isTag?'9.5px':'10px').attr('fill',n.isTag?'rgba(74,222,128,0.92)':'rgba(210,225,255,0.85)').attr('pointer-events','none').text(n.name.length>16?n.name.slice(0,16)+'…':n.name);
    _attachNodeEvents(ng,n,nodeR,nodeColor,lc,links,linkData,linkEls,nodeLayer,tooltip,nodeById);
  });

  sim.on('tick',()=>{
    linkEls.forEach((line,i)=>{const l=linkData[i];line.attr('x1',l.src.x).attr('y1',l.src.y).attr('x2',l.tgt.x).attr('y2',l.tgt.y);});
    let ni=0; nodeLayer.selectAll('g').each(function(){if(nodes[ni])d3.select(this).attr('transform',`translate(${nodes[ni].x||0},${nodes[ni].y||0})`);ni++;});
    fileFolders.forEach(fol=>{
      const fn=nodes.filter(n=>!n.isTag&&n.folder===fol&&n.x&&n.y);
      if(!fn.length)return;
      const mx=d3.mean(fn,d=>d.x),my=d3.mean(fn,d=>d.y);
      const r=Math.max(40,(d3.max(fn,d=>Math.hypot(d.x-mx,d.y-my))||0)+30);
      areaCircles[fol].attr('cx',mx).attr('cy',my).attr('r',r);
      areaCircles[fol+'_lbl']?.attr('x',mx).attr('y',my-r-8);
    });
  });
  svg.on('click',()=>{tooltip.style.display='none';});
}

/* ════════════════════════════════
   🔵 버블 차트
════════════════════════════════ */
function drawBubble(svgEl, nodes, links) {
  if(window._globeRAF){cancelAnimationFrame(window._globeRAF);window._globeRAF=null;}
  if(window._kaTimer){clearTimeout(window._kaTimer);window._kaTimer=null;}
  graphPaused=false;

  const wrap=svgEl.parentElement;
  const W=wrap.offsetWidth||900, H=wrap.offsetHeight||600;
  const tooltip=document.getElementById('graph-tooltip');

  const PALETTE=['#7eb8f7','#fbbf67','#f9a8d4','#a78bfa','#67e8f9','#86efac','#fca5a5','#6ee7b7','#fdba74','#c4b5fd'];
  const TAG_CLR='#4ade80';
  const fileFolders=[...new Set(nodes.filter(n=>!n.isTag).map(n=>n.folder))];
  const folderColor=d3.scaleOrdinal(PALETTE).domain(fileFolders);
  const nodeColor=d=>d.isTag?TAG_CLR:folderColor(d.folder);

  const svg=d3.select(svgEl).attr('width',W).attr('height',H);
  svg.selectAll('*').remove();
  const defs=svg.append('defs');
  const bgGr=defs.append('radialGradient').attr('id','bb-bg').attr('cx','50%').attr('cy','50%');
  bgGr.append('stop').attr('offset','0%').attr('stop-color','#0a1120');
  bgGr.append('stop').attr('offset','100%').attr('stop-color','#04080f');
  svg.append('rect').attr('width',W).attr('height',H).attr('fill','url(#bb-bg)');
  const mkGlow=(id,blur)=>{const f=defs.append('filter').attr('id',id).attr('x','-80%').attr('y','-80%').attr('width','260%').attr('height','260%');f.append('feGaussianBlur').attr('in','SourceGraphic').attr('stdDeviation',blur).attr('result','blur');const m=f.append('feMerge');m.append('feMergeNode').attr('in','blur');m.append('feMergeNode').attr('in','SourceGraphic');};
  mkGlow('bb-nf',2.5);mkGlow('bb-nt',5);mkGlow('bb-bf',22);

  const lc={}; nodes.forEach(n=>{lc[n.id]=0;});
  links.forEach(l=>{const s=typeof l.source==='object'?l.source.id:l.source,t=typeof l.target==='object'?l.target.id:l.target;if(lc[s]!=null)lc[s]++;if(lc[t]!=null)lc[t]++;});
  const nodeR=d=>d.isTag?Math.max(5,Math.min(5+(lc[d.id]||0)*2.5,20)):Math.max(5,Math.min(5+(lc[d.id]||0)*1.3,18));

  const folderNodeCnt={};
  fileFolders.forEach(f=>{folderNodeCnt[f]=nodes.filter(n=>!n.isTag&&n.folder===f).length;});

  // D3 pack
  const packRoot=d3.hierarchy({id:'root',children:fileFolders.map(fol=>({id:fol,value:folderNodeCnt[fol]||1}))}).sum(d=>d.value||0);
  d3.pack().size([W*0.9,H*0.88]).padding(18)(packRoot);
  const bubblePos={};
  (packRoot.children||[]).forEach(c=>{bubblePos[c.data.id]={x:c.x+W*0.05,y:c.y+H*0.06,r:c.r};});

  // 버블 그리기
  const bubbleG=svg.append('g');
  fileFolders.forEach(fol=>{
    const bp=bubblePos[fol]; if(!bp)return;
    const ci=folderColor(fol);
    const gid='bb-gr-'+fol.replace(/[^a-z0-9]/gi,'_');
    const gr=defs.append('radialGradient').attr('id',gid).attr('cx','38%').attr('cy','35%');
    gr.append('stop').attr('offset','0%').attr('stop-color',ci).attr('stop-opacity','0.16');
    gr.append('stop').attr('offset','100%').attr('stop-color',ci).attr('stop-opacity','0.04');
    bubbleG.append('circle').attr('cx',bp.x).attr('cy',bp.y).attr('r',bp.r+10).attr('fill','none').attr('stroke',ci).attr('stroke-width',1).attr('stroke-opacity',0.15).attr('filter','url(#bb-bf)');
    bubbleG.append('circle').attr('cx',bp.x).attr('cy',bp.y).attr('r',bp.r).attr('fill',`url(#${gid})`).attr('stroke',ci).attr('stroke-width',1.2).attr('stroke-opacity',0.35);
    bubbleG.append('text').attr('x',bp.x).attr('y',bp.y-bp.r+18).attr('text-anchor','middle').attr('font-size','12px').attr('font-weight','700').attr('fill',ci).attr('fill-opacity',0.75).attr('pointer-events','none').text(fol.length>16?fol.slice(0,16)+'…':fol);
    bubbleG.append('text').attr('x',bp.x).attr('y',bp.y+bp.r-10).attr('text-anchor','middle').attr('font-size','10px').attr('fill',ci).attr('fill-opacity',0.4).attr('pointer-events','none').text(folderNodeCnt[fol]+'개');
  });

  // 노드 배치
  const folderI2={};
  nodes.forEach(n=>{
    if(n.isTag){const ti=nodes.filter(x=>x.isTag).indexOf(n);const tagR=Math.min(50,nodes.filter(x=>x.isTag).length*8);const angle=(2*Math.PI*ti)/Math.max(nodes.filter(x=>x.isTag).length,1)-Math.PI/2;n._px=W/2+tagR*Math.cos(angle);n._py=H/2+tagR*Math.sin(angle);return;}
    const bp=bubblePos[n.folder]; if(!bp){n._px=W/2;n._py=H/2;return;}
    const total=folderNodeCnt[n.folder];
    folderI2[n.folder]=folderI2[n.folder]||0;
    const idx=folderI2[n.folder]++;
    if(total===1){n._px=bp.x;n._py=bp.y;return;}
    const rings=Math.ceil(Math.sqrt(total/Math.PI));
    let placed=0,found=false;
    for(let ring=1;ring<=rings+2&&!found;ring++){
      const perRing=Math.round(2*Math.PI*ring*2.2);
      for(let j=0;j<perRing&&placed<total&&!found;j++,placed++){
        if(placed===idx){const angle=(2*Math.PI*j)/perRing,rr=(ring/(rings+1))*(bp.r*0.78);n._px=bp.x+rr*Math.cos(angle);n._py=bp.y+rr*Math.sin(angle);found=true;}
      }
    }
    if(!found){n._px=bp.x;n._py=bp.y;}
  });

  const sim=d3.forceSimulation(nodes)
    .force('link',d3.forceLink(links).id(d=>d.id).distance(l=>l.type==='tag'?60:30).strength(l=>l.type==='tag'?0.2:0.5))
    .force('charge',d3.forceManyBody().strength(d=>d.isTag?-50:-90).distanceMax(200))
    .force('collision',d3.forceCollide(d=>nodeR(d)+8).strength(0.9))
    .force('bubble-x',d3.forceX(d=>d.isTag?W/2:(bubblePos[d.folder]?.x??W/2)).strength(d=>d.isTag?0.05:0.35))
    .force('bubble-y',d3.forceY(d=>d.isTag?H/2:(bubblePos[d.folder]?.y??H/2)).strength(d=>d.isTag?0.05:0.35))
    .alphaMin(0.002).alphaDecay(0.012).velocityDecay(0.45);
  graphSim=sim;

  const g=svg.append('g');
  const zoom=d3.zoom().scaleExtent([0.2,10]).on('zoom',e=>{bubbleG.attr('transform',e.transform);g.attr('transform',e.transform);});
  svg.call(zoom); graphZoom=zoom; graphSvg=svg;

  const nodeById={}; nodes.forEach(n=>{nodeById[n.id]=n;});
  const linkData=links.map(l=>({src:nodeById[typeof l.source==='object'?l.source.id:l.source],tgt:nodeById[typeof l.target==='object'?l.target.id:l.target],type:l.type})).filter(l=>l.src&&l.tgt);
  const linkLayer=g.append('g');
  const linkEls=linkData.map(l=>linkLayer.append('line').attr('stroke',l.type==='tag'?'rgba(74,222,128,0.45)':'rgba(160,195,255,0.15)').attr('stroke-width',l.type==='tag'?1:0.6).attr('stroke-dasharray',l.type==='tag'?'4,3':'none').attr('stroke-linecap','round'));

  const nodeLayer=g.append('g');
  nodes.forEach(n=>{
    const ng=nodeLayer.append('g').style('cursor',n.isTag?'default':'pointer')
      .call(d3.drag().on('start',(e,d)=>{if(!e.active)sim.alphaTarget(0.2).restart();d.fx=d.x;d.fy=d.y;}).on('drag',(e,d)=>{d.fx=e.x;d.fy=e.y;}).on('end',(e,d)=>{if(!e.active)sim.alphaTarget(0);d.fx=null;d.fy=null;}));
    ng.append('circle').attr('class','nhalo').attr('r',nodeR(n)+(n.isTag?7:4)).attr('fill','none').attr('stroke',nodeColor(n)).attr('stroke-width',n.isTag?1.5:0.8).attr('stroke-opacity',n.isTag?0.5:0.2);
    ng.append('circle').attr('class','nbody').datum(n).attr('r',nodeR(n)).attr('fill',nodeColor(n)).attr('fill-opacity',n.isTag?0.95:0.88).attr('filter',`url(#${n.isTag?'bb-nt':'bb-nf'})`);
    if(n.isTag){const r2=nodeR(n)*0.5;ng.append('polygon').attr('points',`0,${-r2} ${r2},0 0,${r2} ${-r2},0`).attr('fill','#56d364').attr('fill-opacity',0.65).attr('pointer-events','none');}
    ng.append('text').attr('x',nodeR(n)+5).attr('dy','0.35em').attr('font-size',n.isTag?'9.5px':'10px').attr('fill',n.isTag?'rgba(74,222,128,0.92)':'rgba(210,225,255,0.88)').attr('pointer-events','none').text(n.name.length>16?n.name.slice(0,16)+'…':n.name);
    _attachNodeEvents(ng,n,nodeR,nodeColor,lc,links,linkData,linkEls,nodeLayer,tooltip,nodeById);
  });

  sim.on('tick',()=>{
    linkEls.forEach((line,i)=>{const l=linkData[i];line.attr('x1',l.src.x).attr('y1',l.src.y).attr('x2',l.tgt.x).attr('y2',l.tgt.y);});
    let ni=0;nodeLayer.selectAll('g').each(function(){if(nodes[ni])d3.select(this).attr('transform',`translate(${nodes[ni].x||0},${nodes[ni].y||0})`);ni++;});
  });
  svg.on('click',()=>{tooltip.style.display='none';});
}

/* ════════════════════════════════
   🌍 3D 지구본
════════════════════════════════ */
function drawGlobe(svgEl, nodes, links) {
  if(window._globeRAF){cancelAnimationFrame(window._globeRAF);window._globeRAF=null;}
  if(window._kaTimer){clearTimeout(window._kaTimer);window._kaTimer=null;}
  if(window._globeResizeHandler){window.removeEventListener('resize',window._globeResizeHandler);}
  let resizeTimer=null;
  window._globeResizeHandler=()=>{
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{
      if(_graphStyle===3&&document.getElementById('obs-graph')===svgEl)drawGlobe(svgEl,nodes,links);
    },120);
  };
  window.addEventListener('resize',window._globeResizeHandler);
  graphPaused=false; graphSim=null;
  const pauseBtn=document.getElementById('pause-btn');
  if(pauseBtn){pauseBtn.textContent='⏸ 멈춤';pauseBtn.classList.remove('paused');}

  const wrap=svgEl.parentElement;
  const W=wrap.offsetWidth||900, H=wrap.offsetHeight||600;
  const isMobile=W<=768;
  const maxRByHeight=isMobile?H*0.32:Math.max(120,(H-48)/2);
  const CX=isMobile?W/2:W*0.64;
  const CY=isMobile?H*0.55:H*0.50;
  const R=Math.min(
    isMobile?W*0.3:W*0.29,
    maxRByHeight,
    H*0.36
  );
  const tooltip=document.getElementById('graph-tooltip');

  const PALETTE=['#7eb8f7','#fbbf67','#f9a8d4','#a78bfa','#67e8f9','#86efac','#fca5a5','#6ee7b7','#fdba74','#c4b5fd'];
  const TAG_CLR='#4ade80';
  const fileFolders=[...new Set(nodes.filter(n=>!n.isTag).map(n=>n.folder))];
  const folderColor=d3.scaleOrdinal(PALETTE).domain(fileFolders);
  const nodeColor=d=>d.isTag?TAG_CLR:folderColor(d.folder);

  const svg=d3.select(svgEl).attr('width',W).attr('height',H);
  svg.selectAll('*').remove();
  const defs=svg.append('defs');

  const bgGr=defs.append('radialGradient').attr('id','gb-bg').attr('cx','42%').attr('cy','38%');
  bgGr.append('stop').attr('offset','0%').attr('stop-color','#090f22');
  bgGr.append('stop').attr('offset','100%').attr('stop-color','#020408');
  svg.append('rect').attr('width',W).attr('height',H).attr('fill','url(#gb-bg)');

  for(let i=0;i<280;i++){
    const sx=(Math.sin(i*127.1)*0.5+0.5)*W;
    const sy=(Math.sin(i*311.7)*0.5+0.5)*H;
    const sr=(Math.sin(i*57.3)*0.5+0.5)*1.15+0.18;
    svg.append('circle').attr('cx',sx).attr('cy',sy).attr('r',sr).attr('fill','#dbeafe').attr('opacity',(Math.sin(i*93.1)*0.5+0.5)*0.5+0.05);
  }

  const globeGr=defs.append('radialGradient').attr('id','gb-globe').attr('cx','35%').attr('cy','32%');
  globeGr.append('stop').attr('offset','0%').attr('stop-color','#12305a');
  globeGr.append('stop').attr('offset','60%').attr('stop-color','#0a1e3d');
  globeGr.append('stop').attr('offset','100%').attr('stop-color','#04101f');
  const hlGr=defs.append('radialGradient').attr('id','gb-hl').attr('cx','32%').attr('cy','28%');
  hlGr.append('stop').attr('offset','0%').attr('stop-color','rgba(150,200,255,0.22)');
  hlGr.append('stop').attr('offset','100%').attr('stop-color','rgba(0,0,0,0)');

  const mkGlow=(id,blur)=>{const f=defs.append('filter').attr('id',id).attr('x','-80%').attr('y','-80%').attr('width','260%').attr('height','260%');f.append('feGaussianBlur').attr('in','SourceGraphic').attr('stdDeviation',blur).attr('result','blur');const m=f.append('feMerge');m.append('feMergeNode').attr('in','blur');m.append('feMergeNode').attr('in','SourceGraphic');};
  mkGlow('gb-nf',2.5);mkGlow('gb-nt',5);mkGlow('gb-halo',12);mkGlow('gb-link-glow',1.8);

  svg.append('ellipse').attr('cx',CX).attr('cy',CY).attr('rx',R*1.28).attr('ry',R*0.72).attr('transform',`rotate(-18 ${CX} ${CY})`).attr('fill','none').attr('stroke','rgba(94,165,255,0.12)').attr('stroke-width',1).attr('stroke-dasharray','2 9');
  svg.append('ellipse').attr('cx',CX).attr('cy',CY).attr('rx',R*1.12).attr('ry',R*1.12).attr('fill','none').attr('stroke','rgba(125,211,252,0.08)').attr('stroke-width',1).attr('stroke-dasharray','1 13');
  svg.append('circle').attr('cx',CX).attr('cy',CY).attr('r',R+22).attr('fill','none').attr('stroke','rgba(80,140,255,0.07)').attr('stroke-width',28).attr('filter','url(#gb-halo)');
  svg.append('circle').attr('cx',CX).attr('cy',CY).attr('r',R+9).attr('fill','none').attr('stroke','rgba(125,211,252,0.14)').attr('stroke-width',2);
  svg.append('circle').attr('cx',CX).attr('cy',CY).attr('r',R+4).attr('fill','none').attr('stroke','rgba(147,197,253,0.08)').attr('stroke-width',5);
  svg.append('circle').attr('cx',CX).attr('cy',CY).attr('r',R).attr('fill','url(#gb-globe)').attr('stroke','rgba(80,150,255,0.3)').attr('stroke-width',1.5);
  svg.append('circle').attr('cx',CX).attr('cy',CY).attr('r',R).attr('fill','url(#gb-hl)').attr('pointer-events','none');
  defs.append('clipPath').attr('id','gb-clip').append('circle').attr('cx',CX).attr('cy',CY).attr('r',R-1);

  const mapRegions=[
    {lat:48,lng:-105,rx:38,ry:17,n:150},
    {lat:18,lng:-82,rx:18,ry:22,n:75},
    {lat:-16,lng:-58,rx:26,ry:30,n:110},
    {lat:55,lng:58,rx:52,ry:19,n:190},
    {lat:20,lng:78,rx:35,ry:24,n:150},
    {lat:8,lng:18,rx:34,ry:34,n:165},
    {lat:-25,lng:134,rx:24,ry:15,n:80},
  ];
  const mapDots=[];
  mapRegions.forEach((region,regionIndex)=>{
    for(let i=0;i<region.n;i++){
      const a=(i*137.508+regionIndex*19.1)*Math.PI/180;
      const radial=Math.sqrt(((i*47.13)%1000)/1000);
      const lng=region.lng+Math.cos(a)*region.rx*radial;
      const lat=region.lat+Math.sin(a)*region.ry*radial;
      mapDots.push({lat:lat*Math.PI/180,lng:lng*Math.PI/180,r:(i%7===0?1.05:0.72)});
    }
  });

  const bandStep=Math.PI/(fileFolders.length+1);
  const folderBand={};
  fileFolders.forEach((fol,i)=>{folderBand[fol]=-Math.PI/2+bandStep*(i+1);});
  const folderCnt={},folderIdx={};
  nodes.filter(n=>!n.isTag).forEach(n=>{folderCnt[n.folder]=(folderCnt[n.folder]||0)+1;});
  nodes.forEach(n=>{
    if(n.isTag)return;
    folderIdx[n.folder]=folderIdx[n.folder]||0;
    const total=folderCnt[n.folder],idx=folderIdx[n.folder]++;
    n._lat=folderBand[n.folder]; n._lng=(2*Math.PI*idx)/total-Math.PI+0.05;
  });
  const tagNodes=nodes.filter(n=>n.isTag);
  tagNodes.forEach((n,i)=>{n._lat=Math.PI/2-0.28;n._lng=(2*Math.PI*i)/Math.max(tagNodes.length,1)-Math.PI;});

  const lc={}; nodes.forEach(n=>{lc[n.id]=0;});
  links.forEach(l=>{const s=typeof l.source==='object'?l.source.id:l.source,t=typeof l.target==='object'?l.target.id:l.target;if(lc[s]!=null)lc[s]++;if(lc[t]!=null)lc[t]++;});
  const nodeR=d=>d.isTag?Math.max(6,Math.min(6+(lc[d.id]||0)*2.8,22)):Math.max(4,Math.min(4+(lc[d.id]||0)*1.3,16));

  let rotY=0,rotX=0.28;

  function project(lat,lng){
    const cosLat=Math.cos(lat),sinLat=Math.sin(lat);
    const cosLng=Math.cos(lng+rotY),sinLng=Math.sin(lng+rotY);
    const cosRX=Math.cos(rotX),sinRX=Math.sin(rotX);
    const x3=cosLat*sinLng,y3=sinLat*cosRX-cosLat*cosLng*sinRX,z3=sinLat*sinRX+cosLat*cosLng*cosRX;
    return{x:CX+R*x3,y:CY-R*y3,z:z3};
  }

  const gridG=svg.append('g').attr('clip-path','url(#gb-clip)');
  const mapG=svg.append('g').attr('clip-path','url(#gb-clip)').attr('pointer-events','none');
  const contentG=svg.append('g').attr('clip-path','url(#gb-clip)');
  const linkLayer=contentG.append('g');
  const nodeLayer=contentG.append('g');

  const nodeById={}; nodes.forEach(n=>{nodeById[n.id]=n;});
  const linkData=links.map(l=>({src:nodeById[typeof l.source==='object'?l.source.id:l.source],tgt:nodeById[typeof l.target==='object'?l.target.id:l.target],type:l.type})).filter(l=>l.src&&l.tgt);
  const linkEls=linkData.map(l=>linkLayer.append('line')
    .attr('stroke',l.type==='tag'?'#6ee7b7':'#7dd3fc')
    .attr('stroke-width',l.type==='tag'?1.35:1.55)
    .attr('stroke-dasharray',l.type==='tag'?'3,5':'none')
    .attr('stroke-linecap','round')
    .attr('filter','url(#gb-link-glow)'));

  const nodeGroups=[];
  nodes.forEach(n=>{
    const ng=nodeLayer.append('g').style('cursor',n.isTag?'default':'pointer');
    ng.append('circle').attr('class','nhalo').attr('r',nodeR(n)+(n.isTag?7:5)).attr('fill','none').attr('stroke',nodeColor(n)).attr('stroke-width',n.isTag?1.5:0.9).attr('stroke-opacity',n.isTag?0.5:0.22);
    ng.append('circle').attr('class','nbody').datum(n).attr('r',nodeR(n)).attr('fill',nodeColor(n)).attr('fill-opacity',n.isTag?0.95:0.88).attr('filter',`url(#${n.isTag?'gb-nt':'gb-nf'})`);
    if(n.isTag){const r2=nodeR(n)*0.5;ng.append('polygon').attr('points',`0,${-r2} ${r2},0 0,${r2} ${-r2},0`).attr('fill','#56d364').attr('fill-opacity',0.65).attr('pointer-events','none');}
    ng.append('text').attr('x',nodeR(n)+5).attr('dy','0.35em').attr('font-size',n.isTag?'9.5px':'10px').attr('fill',n.isTag?'rgba(74,222,128,0.92)':'rgba(210,225,255,0.88)').attr('pointer-events','none').text(n.name.length>16?n.name.slice(0,16)+'…':n.name);
    _attachNodeEvents(ng,n,nodeR,nodeColor,lc,links,linkData,linkEls,nodeLayer,tooltip,nodeById);
    nodeGroups.push({n,ng});
  });

  const mapEls=mapG.selectAll('circle').data(mapDots).join('circle')
    .attr('r',d=>d.r)
    .attr('fill','#79a8c8')
    .attr('fill-opacity',0.22);

  function render(){
    mapEls.each(function(d){
      const p=project(d.lat,d.lng);
      d3.select(this)
        .attr('cx',p.x).attr('cy',p.y)
        .attr('opacity',p.z>0.05?Math.min(0.62,(p.z-0.05)*2.8):0)
        .style('display',p.z>0.05?'block':'none');
    });
    gridG.selectAll('*').remove();
    for(let lat=-60;lat<=60;lat+=30){
      const latR=lat*Math.PI/180,pts=[];
      for(let lng=-180;lng<=180;lng+=5){const p=project(latR,lng*Math.PI/180);if(p.z>-0.1)pts.push([p.x,p.y]);else if(pts.length>1){gridG.append('polyline').attr('points',pts.map(p=>p.join(',')).join(' ')).attr('fill','none').attr('stroke','rgba(100,170,255,0.12)').attr('stroke-width',0.5);pts.length=0;}}
      if(pts.length>1)gridG.append('polyline').attr('points',pts.map(p=>p.join(',')).join(' ')).attr('fill','none').attr('stroke','rgba(100,170,255,0.12)').attr('stroke-width',0.5);
    }
    for(let lng=-180;lng<180;lng+=30){
      const lngR=lng*Math.PI/180,pts=[];
      for(let lat=-85;lat<=85;lat+=4){const p=project(lat*Math.PI/180,lngR);if(p.z>-0.1)pts.push([p.x,p.y]);else if(pts.length>1){gridG.append('polyline').attr('points',pts.map(p=>p.join(',')).join(' ')).attr('fill','none').attr('stroke','rgba(100,170,255,0.10)').attr('stroke-width',0.5);pts.length=0;}}
      if(pts.length>1)gridG.append('polyline').attr('points',pts.map(p=>p.join(',')).join(' ')).attr('fill','none').attr('stroke','rgba(100,170,255,0.10)').attr('stroke-width',0.5);
    }
    const eqPts=[];for(let lng=-180;lng<=180;lng+=3){const p=project(0,lng*Math.PI/180);if(p.z>-0.05)eqPts.push([p.x,p.y]);}
    if(eqPts.length>1)gridG.append('polyline').attr('points',eqPts.map(p=>p.join(',')).join(' ')).attr('fill','none').attr('stroke','rgba(100,200,255,0.22)').attr('stroke-width',1);

    nodeGroups.forEach(({n,ng})=>{
      const p=project(n._lat,n._lng);
      const vis=p.z>-0.05,op=vis?Math.max(0,Math.min(1,(p.z+0.1)*1.8)):0,sc=vis?0.55+p.z*0.5:0;
      ng.attr('transform',`translate(${p.x},${p.y}) scale(${Math.max(0,sc)})`).attr('opacity',op).style('display',op<0.02?'none':null);
      n._px=p.x;n._py=p.y;n._pz=p.z;n._vis=vis;
    });
    linkEls.forEach((line,i)=>{
      const l=linkData[i];
      if(!l.src._vis&&!l.tgt._vis){line.style('display','none');return;}
      const depth=Math.min(l.src._pz,l.tgt._pz);
      line.style('display',null).attr('x1',l.src._px).attr('y1',l.src._py).attr('x2',l.tgt._px).attr('y2',l.tgt._py).attr('opacity',Math.max(0,Math.min(0.92,(depth+0.05)*1.25)));
    });
  }

  function animate(){if(!graphPaused)rotY+=0.004;render();window._globeRAF=requestAnimationFrame(animate);}
  animate();

  // 드래그 + 클릭 토글
  let isDragging=false,dragMoved=false,dragX0=0,dragY0=0,rotY0=0,rotX0=0;
  svg.style('touch-action','none');
  svg.on('pointerdown',(e)=>{
    if(e.target.closest&&e.target.closest('g[style*="cursor"]'))return;
    isDragging=true;dragMoved=false;dragX0=e.clientX;dragY0=e.clientY;rotY0=rotY;rotX0=rotX;
    if(svgEl.setPointerCapture)svgEl.setPointerCapture(e.pointerId);
  });
  svg.on('pointermove',(e)=>{
    if(!isDragging)return;
    const dx=e.clientX-dragX0,dy=e.clientY-dragY0;
    if(Math.abs(dx)>3||Math.abs(dy)>3)dragMoved=true;
    rotY=rotY0+dx*0.007;
    rotX=Math.max(-Math.PI/2.5,Math.min(Math.PI/2.5,rotX0-dy*0.007));
  });
  svg.on('pointerup',(e)=>{
    if(isDragging&&!dragMoved)toggleSimulation();
    isDragging=false;
    if(svgEl.releasePointerCapture&&svgEl.hasPointerCapture&&svgEl.hasPointerCapture(e.pointerId))svgEl.releasePointerCapture(e.pointerId);
  });
  svg.on('pointerleave',()=>{isDragging=false;});

  graphSvg=svg; graphZoom=null;
  svg.on('click',()=>{tooltip.style.display='none';});
}

/* ── 공통 노드 이벤트 ── */
function _attachNodeEvents(ng, n, nodeR, nodeColor, lc, links, linkData, linkEls, nodeLayer, tooltip, nodeById) {
  ng.on('mouseover',(e)=>{
      tooltip.style.display='block';
      if(n.isTag){
        tooltip.innerHTML=`<span style="color:#4ade80;font-weight:700">#${escHtml(n.name)}</span>&nbsp;<span style="opacity:.7">${lc[n.id]||0}개 노트</span>`;
      } else {
        const tagHtml=n.tags&&n.tags.length?n.tags.map(t=>`<span style="display:inline-block;padding:1px 6px;margin:1px 2px;background:rgba(74,222,128,0.18);border:1px solid rgba(74,222,128,0.45);border-radius:10px;color:#4ade80;font-size:10px">#${escHtml(t)}</span>`).join(''):'<span style="opacity:.45;font-size:10px">태그 없음</span>';
        tooltip.innerHTML=`<div style="font-weight:600;margin-bottom:4px;color:rgba(220,235,255,0.95)">${escHtml(n.name)}</div><div>${tagHtml}</div>`;
      }
      const conn=new Set([n.id]);
      links.forEach(l=>{const s=l.source?.id||l.source,t2=l.target?.id||l.target;if(s===n.id)conn.add(t2);if(t2===n.id)conn.add(s);});
      linkEls.forEach((line,i)=>{const l=linkData[i],hit=l.src.id===n.id||l.tgt.id===n.id;line.attr('stroke',hit?(l.type==='tag'?'#6ee7b7':'#e0f2fe'):(l.type==='tag'?'rgba(110,231,183,0.04)':'rgba(125,211,252,0.04)')).attr('stroke-width',hit?2.5:0.25);});
      nodeLayer.selectAll('circle.nbody').attr('fill-opacity',0.07);
      conn.forEach(id=>{nodeLayer.selectAll('circle.nbody').filter(function(d2){return d2&&d2.id===id;}).attr('fill-opacity',0.95);});
      ng.select('circle.nbody').attr('fill-opacity',1);
      ng.select('circle.nhalo').attr('stroke-opacity',0.9).attr('r',nodeR(n)+11);
    })
    .on('mousemove',e=>{tooltip.style.left=(e.clientX+16)+'px';tooltip.style.top=(e.clientY-38)+'px';})
    .on('mouseout',()=>{
      tooltip.style.display='none';
      linkEls.forEach((line,i)=>{const l=linkData[i];line.attr('stroke',l.type==='tag'?'#6ee7b7':'#7dd3fc').attr('stroke-width',l.type==='tag'?1.35:1.55);});
      nodeLayer.selectAll('circle.nbody').attr('fill-opacity',function(d2){return d2?.isTag?0.95:0.88;});
      ng.select('circle.nhalo').attr('stroke-opacity',n.isTag?0.5:0.22).attr('r',nodeR(n)+(n.isTag?7:5));
    })
    .on('click',(e)=>{
      e.stopPropagation();
      if(!n.isTag){loadObsidianFileByPath(n.path,n.name,n.folder);}
      else{
        const wrap=document.getElementById('graph-wrap');
        if(wrap)showTagPopup(n,e,nodeById,links,wrap);
      }
    });
}



/* ── 옵시디안 에디터 상태 ── */
let _editorMode = 'live';
let _currentFilePath = null;
let _currentFileSha  = null;
let _currentRawContent = '';
let _currentFileName = '';
let _currentFileFolder = '';

async function loadObsidianFileByPath(filePath, name, folder) {
  // 전역 상태 먼저 설정
  _currentFileName   = name;
  _currentFileFolder = folder;
  _currentFilePath   = filePath;
  _editorMode        = 'live';

  // 로딩 표시
  contentEl.className = 'content markdown-body';
  contentEl.innerHTML = `<div class="file-inner"><div class="breadcrumb">옵시디안 > ${escHtml(folder)} > ${escHtml(name)}</div><div class="loading"><div class="loading-spinner"></div></div></div>`;

  try {
    const draftKey = `obsidian_draft:${filePath}`;
    const draftContent = localStorage.getItem(draftKey);
    if (draftContent !== null) {
      _currentFileSha = null;
      _currentRawContent = draftContent;
      renderEditor(name, folder);
      return;
    }
    const meta = await ghGetFileMeta(filePath);
    _currentFileSha    = meta.sha;
    _currentRawContent = atob(meta.content.replace(/\n/g,''));
    try { _currentRawContent = decodeURIComponent(escape(_currentRawContent)); } catch(e2){}
    renderEditor(name, folder);
  } catch(e) {
    contentEl.innerHTML = `<div class="file-inner"><div class="err">❌ ${escHtml(e.message)}</div></div>`;
  }
}

async function ghGetFileMeta(path) {
  const r = await fetch(
    `${GITHUB_API}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/${encodeURIComponent(path)}?ref=${GITHUB_BRANCH}&t=${Date.now()}`,
    { cache: 'no-store' }
  );
  if (!r.ok) throw new Error(`파일 메타 로드 실패: ${path}`);
  return await r.json();
}

function renderEditor(name, folder) {
  document.querySelectorAll('.graph-controls').forEach(el=>el.classList.remove('visible'));
  const isLive   = _editorMode === 'live';
  const isSource = _editorMode === 'source';

  /* ── 헤더 1행 ── */
  const headerEl = document.createElement('div');
  headerEl.className = 'editor-header';

  /* 제목 영역 */
  const titleWrap = document.createElement('div');
  titleWrap.className = 'editor-title-wrap';
  const bc = document.createElement('div');
  bc.className = 'editor-breadcrumb';
  bc.textContent = '옵시디안' + (folder && folder!=='루트' ? ' › ' + folder : '');
  const titleDiv = document.createElement('div');
  titleDiv.className = 'editor-title';
  titleDiv.textContent = name.replace(/\.md$/i, '');
  titleDiv.title = name;
  titleWrap.appendChild(bc);
  titleWrap.appendChild(titleDiv);
  headerEl.appendChild(titleWrap);

  /* 버튼 헬퍼 */
  function mkB(html, cls, handler, extra) {
    const b = document.createElement('button');
    b.className = cls; b.innerHTML = html;
    b.style.cssText = 'padding:3px 9px;font-size:11px;white-space:nowrap;flex-shrink:0;' + (extra||'');
    if (handler) b.addEventListener('click', handler);
    return b;
  }
  function mkSep() {
    const d = document.createElement('div');
    d.style.cssText = 'width:1px;height:16px;background:#e2e8f0;flex-shrink:0;';
    return d;
  }

  /* 단일 라이브 편집 화면 */
  headerEl.appendChild(mkB('라이브 편집', 'editor-mode-btn active'));
  headerEl.appendChild(mkSep());
  if (isLive || isSource) {
    headerEl.appendChild(mkB('↶', 'editor-toolbar-btn', ()=>document.execCommand('undo'), 'padding:3px 8px;'));
    headerEl.appendChild(mkB('↷', 'editor-toolbar-btn', ()=>document.execCommand('redo'), 'padding:3px 8px;'));
  }
  headerEl.appendChild(mkB('찾기', 'editor-toolbar-btn', ()=>toggleEditorFindDialog()));

  /* 저장/다운로드 */
  const saveBtn = mkB('저장', 'editor-save-btn', ()=>saveToGithub(_currentFileName, _currentFileFolder));
  saveBtn.id = 'save-btn';
  headerEl.appendChild(saveBtn);
  headerEl.appendChild(mkB('⬇', 'editor-toolbar-btn', ()=>downloadObsidianFile(_currentFilePath, name), 'padding:3px 8px;'));

  /* 서식 토글 버튼 */
  let fmtBarEl = null;
  if (isLive || isSource) {
    headerEl.appendChild(mkSep());
    const fmtBtn = mkB('✏ 서식', 'editor-toolbar-btn', null);
    headerEl.appendChild(fmtBtn);

    fmtBarEl = document.createElement('div');
    fmtBarEl.className = 'editor-format-bar';

    function wrapSel(before, after, ph) {
      const ta = document.getElementById('editor-textarea'); if (!ta) return;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const sel = ta.value.slice(s, e) || (ph||'텍스트');
      ta.setRangeText(before+sel+after, s, e, 'select');
      ta.selectionStart = s+before.length;
      ta.selectionEnd   = s+before.length+sel.length;
      ta.focus(); ta.dispatchEvent(new Event('input'));
    }
    function prependLine(prefix) {
      const ta = document.getElementById('editor-textarea'); if (!ta) return;
      const s = ta.selectionStart, val = ta.value;
      const ls = val.lastIndexOf('\n', s-1)+1;
      const le = val.indexOf('\n', s);
      const end = le===-1 ? val.length : le;
      const line = val.slice(ls, end);
      ta.setRangeText(line.startsWith(prefix)?line.slice(prefix.length):prefix+line, ls, end, 'end');
      ta.focus(); ta.dispatchEvent(new Event('input'));
    }
    function insertLine(text) {
      const ta = document.getElementById('editor-textarea'); if (!ta) return;
      const s = ta.selectionStart;
      ta.setRangeText('\n'+text+'\n', s, s, 'end');
      ta.focus(); ta.dispatchEvent(new Event('input'));
    }

    [['<b>B</b>','굵게',    ()=>wrapSel('**','**','굵은')],
     ['<i>I</i>','기울임',  ()=>wrapSel('*','*','기울임')],
     ['<s>S</s>','취소선',  ()=>wrapSel('~~','~~','취소선')],
     ['`',       '코드',    ()=>wrapSel('`','`','코드')],
     ['H1',      '제목1',   ()=>prependLine('# ')],
     ['H2',      '제목2',   ()=>prependLine('## ')],
     ['H3',      '제목3',   ()=>prependLine('### ')],
     ['❝',       '인용',    ()=>prependLine('> ')],
     ['—',       '구분선',  ()=>insertLine('---')],
     ['☑',       '체크박스',()=>prependLine('- [ ] ')],
     ['🔗',      '링크',    ()=>wrapSel('[','](https://)','링크')],
     ['[[ ]]',   '위키링크', ()=>wrapSel('[[',']]','노트')],
     ['!',       '콜아웃',  ()=>prependLine('> [!info] ')],
     ['1.',      '번호목록',()=>prependLine('1. ')],
     ['⌥',       '코드블록',()=>wrapSel('\n```\n','\n```\n','코드')],
     ['▤',       '표',      ()=>insertLine('| 헤더1 | 헤더2 |\n| --- | --- |\n| 셀1 | 셀2 |')],
    ].forEach(([icon, title, fn]) => {
      const b = document.createElement('button');
      b.className = 'editor-toolbar-btn fmt-btn';
      b.title = title; b.innerHTML = icon;
      b.style.cssText = 'padding:2px 6px;font-size:11px;min-width:24px;';
      b.addEventListener('click', fn);
      fmtBarEl.appendChild(b);
    });

    let fmtOpen = false;
    fmtBtn.addEventListener('click', () => {
      fmtOpen = !fmtOpen;
      fmtBarEl.style.display = fmtOpen ? 'flex' : 'none';
      fmtBtn.style.background = fmtOpen ? '#e2e8f0' : '';
    });

    setTimeout(() => {
      const ta = document.getElementById('editor-textarea'); if (!ta) return;
      ta.addEventListener('keydown', e => {
        if (e.key==='Enter' && !e.isComposing) {
          e.preventDefault();
          const pos=ta.selectionStart;
          const before=ta.value.slice(0,pos);
          const after=ta.value.slice(ta.selectionEnd);
          const lineStart=before.lastIndexOf('\n')+1;
          const current=before.slice(lineStart);
          const match=current.match(/^(\s*)([-*+] |\d+\.\s)(.*)$/);
          let prefix='';
          if(match){
            prefix=match[1]+(match[2].includes('. ') ? `${parseInt(match[2],10)+1}. ` : match[2]);
          }
          ta.value=before+'\n'+prefix+after;
          const nextPos=pos+1+prefix.length;
          ta.setSelectionRange(nextPos,nextPos);
          ta.dispatchEvent(new Event('input',{bubbles:true}));
          syncExistingLiveEditor();
          requestAnimationFrame(()=>syncExistingLiveEditor());
          return;
        }
        if ((e.ctrlKey||e.metaKey) && e.key==='b') { e.preventDefault(); wrapSel('**','**','굵은'); }
        if ((e.ctrlKey||e.metaKey) && e.key==='i') { e.preventDefault(); wrapSel('*','*','기울임'); }
        if ((e.ctrlKey||e.metaKey) && e.key==='k') { e.preventDefault(); wrapSel('[','](https://)','링크'); }
        if ((e.ctrlKey||e.metaKey) && e.key==='f') { e.preventDefault(); toggleEditorFindDialog(); }
        if ((e.ctrlKey||e.metaKey) && e.key==='s') { e.preventDefault(); saveToGithub(_currentFileName,_currentFileFolder); }
        if (e.key==='Tab') { e.preventDefault(); const s=ta.selectionStart; ta.setRangeText('  ',s,s,'end'); ta.dispatchEvent(new Event('input')); }
        const pairs=new Map([['{','}'],['[',']'],['(',')'],['`','`'],['"', '"'],["'", "'"]]);
        const closingPair=pairs.get(e.key);
        if(closingPair && !e.ctrlKey && !e.metaKey){
          const s=ta.selectionStart,e=ta.selectionEnd;
          if(s!==e){
            e.preventDefault();
            ta.setRangeText(e.key + ta.value.slice(s,e) + closingPair,s,e,'select');
          } else {
            e.preventDefault();
            ta.setRangeText(e.key+closingPair,s,e,'end');
            ta.setSelectionRange(s+1,s+1);
          }
        }
      });
    }, 50);
  }

  /* ── 본문 ── */
  let bodyEl;
  bodyEl = document.createElement('div');
  bodyEl.className = 'obsidian-live-editor';
  const backdrop = document.createElement('div');
  backdrop.className = 'obsidian-live-backdrop';
  backdrop.id = 'editor-live-backdrop';
  const editorTextarea = document.createElement('textarea');
  editorTextarea.className = 'editor-pane';
  editorTextarea.id = 'editor-textarea';
  editorTextarea.value = _currentRawContent;
  editorTextarea.spellcheck = false;
  editorTextarea.addEventListener('scroll',()=>{backdrop.scrollTop=editorTextarea.scrollTop;});
  editorTextarea.addEventListener('keydown',e=>{
    if(e.key==='Enter'){
      requestAnimationFrame(()=>{
        syncExistingLiveEditor();
        requestAnimationFrame(syncExistingLiveEditor);
      });
    }
  });
  editorTextarea.addEventListener('input',()=>syncExistingLiveEditor());
  editorTextarea.addEventListener('keyup',()=>syncExistingLiveEditor());
  editorTextarea.addEventListener('click',()=>syncExistingLiveEditor());
  bodyEl.appendChild(backdrop);
  bodyEl.appendChild(editorTextarea);

  /* ── 조립 ── */
  const inner = document.createElement('div');
  inner.className = 'editor-shell';
  inner.appendChild(headerEl);
  if (fmtBarEl) inner.appendChild(fmtBarEl);
  inner.appendChild(bodyEl);
  const statusBar = document.createElement('div');
  statusBar.className = 'editor-statusbar';
  statusBar.id = 'editor-statusbar';
  statusBar.innerHTML = '<span id="editor-save-state" class="clean">✓ 저장됨</span><span id="editor-line-count"></span><span id="editor-word-count"></span><span id="editor-char-count"></span>';
  inner.appendChild(statusBar);

  contentEl.className = 'content markdown-body';
  contentEl.innerHTML = '';
  contentEl.appendChild(inner);

  const ta = document.getElementById('editor-textarea');
  if (ta) { ta.addEventListener('input', onEditorInput); ta.focus(); updateEditorStatus(ta); syncExistingLiveEditor(); }
  else {
    const text=_currentRawContent;
    const lineEl=document.getElementById('editor-line-count');
    const wordEl=document.getElementById('editor-word-count');
    const charEl=document.getElementById('editor-char-count');
    if(lineEl)lineEl.textContent=`${text?text.split(/\r\n|\r|\n/).length:0} 줄`;
    if(wordEl)wordEl.textContent=`${text.trim()?text.trim().split(/\s+/).length:0} 단어`;
    if(charEl)charEl.textContent=`${text.length} 글자`;
  }
}

function setEditorMode(mode, name, folder) {
  const ta = document.getElementById('editor-textarea');
  if (ta) _currentRawContent = ta.value;
  _editorMode = mode;
  renderEditor(name, folder);
}

function onEditorInput() {
  const ta = document.getElementById('editor-textarea');
  if (!ta) return;
  _currentRawContent = ta.value;
  syncExistingLiveEditor();
  updateEditorStatus(ta);
}

function syncExistingLiveEditor() {
  const ta = document.getElementById('editor-textarea');
  const backdrop = document.getElementById('editor-live-backdrop');
  if (!ta || !backdrop) return;
  const active = getLiveLineIndex(ta);
  backdrop.innerHTML = ta.value.split(/\r\n|\r|\n/).map((line,index)=>renderLiveMarkdownLine(line,index===active)).join('');
  backdrop.querySelectorAll('.wiki-link').forEach(link=>link.addEventListener('click',()=>openWikiTarget(link.dataset.wikiTarget||'')));
  backdrop.scrollTop = ta.scrollTop;
}

function updateEditorStatus(ta) {
  if (!ta) ta = document.getElementById('editor-textarea');
  if (!ta) return;
  const text = ta.value;
  const lines = text ? text.split(/\r\n|\r|\n/).length : 0;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const lineEl = document.getElementById('editor-line-count');
  const wordEl = document.getElementById('editor-word-count');
  const charEl = document.getElementById('editor-char-count');
  const stateEl = document.getElementById('editor-save-state');
  if (lineEl) lineEl.textContent = `${lines} 줄`;
  if (wordEl) wordEl.textContent = `${words} 단어`;
  if (charEl) charEl.textContent = `${text.length} 글자`;
  if (stateEl) {
    stateEl.textContent = '● 변경됨';
    stateEl.className = 'dirty';
  }
}

function attachWikiLinkEvents(container) {
  if (!container) container = document.querySelector('.preview-pane');
  if (!container) return;
  container.querySelectorAll('.wiki-link').forEach(link => {
    link.addEventListener('click', e => {
      e.preventStopPropagation?.();
      e.stopPropagation();
      openWikiTarget(link.dataset.wikiTarget || '');
    });
  });
}

async function openWikiTarget(target) {
  const clean = String(target).split('#')[0].trim().replace(/\.md$/i, '');
  if (!clean) return;
  try {
    const tree = await ghGetTree();
    const match = tree.find(file => {
      const path = file.path.replace(/\.md$/i, '');
      return path.toLocaleLowerCase() === clean.toLocaleLowerCase()
        || path.split('/').pop().toLocaleLowerCase() === clean.toLocaleLowerCase();
    });
    if (match) loadObsidianFileByPath(match.path, match.path.split('/').pop().replace(/\.md$/i, ''), match.path.includes('/') ? match.path.split('/').slice(0,-1).join('/') : '루트');
    else showToast(`노트를 찾을 수 없습니다: ${clean}`, true);
  } catch(error) {
    showToast(error.message, true);
  }
}

function toggleEditorFindDialog() {
  const existing = document.getElementById('editor-find-dialog');
  if (existing) { existing.remove(); document.getElementById('editor-textarea')?.focus(); return; }
  const ta = document.getElementById('editor-textarea');
  if (!ta) { showToast('편집 모드에서 사용할 수 있습니다.', true); return; }

  const dialog = document.createElement('div');
  dialog.id = 'editor-find-dialog';
  dialog.className = 'editor-find-dialog';
  dialog.innerHTML = `
    <input id="editor-find-input" placeholder="찾기" autocomplete="off">
    <input id="editor-replace-input" placeholder="바꾸기" autocomplete="off">
    <button id="editor-find-next">다음</button>
    <button id="editor-replace-one">바꾸기</button>
    <button id="editor-find-close" title="닫기">×</button>`;
  const inner = ta.closest('[style*="position"]') || ta.parentElement;
  inner.appendChild(dialog);
  const findInput = dialog.querySelector('#editor-find-input');
  findInput.focus();
  const findNext = () => {
    const query = findInput.value;
    if (!query) return;
    const haystack = ta.value;
    let start = ta.selectionEnd;
    let index = haystack.toLocaleLowerCase().indexOf(query.toLocaleLowerCase(), start);
    if (index < 0) index = haystack.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
    if (index >= 0) {
      ta.focus();
      ta.setSelectionRange(index,index+query.length);
      ta.scrollTop = Math.max(0,(ta.value.slice(0,index).split('\n').length-8)*18);
    }
  };
  dialog.querySelector('#editor-find-next').addEventListener('click',findNext);
  findInput.addEventListener('keydown',e=>{ if(e.key==='Enter') findNext(); });
  dialog.querySelector('#editor-replace-one').addEventListener('click',()=>{
    const query=findInput.value, replace=dialog.querySelector('#editor-replace-input').value;
    if(!query)return;
    const start=ta.selectionStart,end=ta.selectionEnd;
    if(start!==end && ta.value.slice(start,end).toLocaleLowerCase()===query.toLocaleLowerCase()){
      ta.setRangeText(replace,start,end,'end');
      ta.dispatchEvent(new Event('input'));
    } else findNext();
  });
  dialog.querySelector('#editor-find-close').addEventListener('click',()=>dialog.remove());
}


// ── 저장 다이얼로그 ──
async function saveToGithub(name, folder) {
  // textarea 최신 내용 먼저 저장
  const ta = document.getElementById('editor-textarea');
  if (ta) _currentRawContent = ta.value;

  // 저장 다이얼로그 열기
  showSaveDialog(name, folder);
}

async function showDeleteDialog(initialTab) {
  document.getElementById('delete-dialog-overlay')?.remove();

  // ── 다이얼로그 골격 ──
  const overlay = document.createElement('div');
  overlay.id = 'delete-dialog-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:99999;display:flex;align-items:center;justify-content:center;';

  const box = document.createElement('div');
  box.style.cssText = 'background:white;border-radius:14px;width:480px;max-width:93vw;max-height:82vh;display:flex;flex-direction:column;box-shadow:0 24px 64px rgba(0,0,0,.45);overflow:hidden;';

  // 헤더
  const header = document.createElement('div');
  header.style.cssText = 'padding:16px 20px 0;flex-shrink:0;';
  const htitle = document.createElement('div');
  htitle.style.cssText = 'font-size:16px;font-weight:700;color:#1e293b;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;';
  htitle.innerHTML = '<span>🗑 파일 삭제</span>';
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:none;border:none;font-size:18px;cursor:pointer;color:#94a3b8;padding:0 4px;';
  closeBtn.onclick = () => overlay.remove();
  htitle.appendChild(closeBtn);
  header.appendChild(htitle);

  // 탭
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;border-bottom:2px solid #e2e8f0;';
  const mkTab = (label, key) => {
    const t = document.createElement('button');
    t.dataset.tabKey = key;
    t.textContent = label;
    t.style.cssText = 'padding:8px 18px;border:none;background:none;cursor:pointer;font-size:13px;font-weight:600;color:#94a3b8;border-bottom:2px solid transparent;margin-bottom:-2px;transition:all .15s;';
    t.onclick = () => switchTab(key);
    return t;
  };
  const tabObs   = mkTab('📂 옵시디안 (GitHub)', 'obs');
  const tabDrive = mkTab('📁 구글드라이브', 'drive');
  tabBar.appendChild(tabObs);
  tabBar.appendChild(tabDrive);
  header.appendChild(tabBar);
  box.appendChild(header);

  // 트리 영역
  const treeWrap = document.createElement('div');
  treeWrap.style.cssText = 'flex:1;overflow-y:auto;padding:10px 12px;min-height:200px;';
  box.appendChild(treeWrap);

  // 선택된 항목 표시 바
  const selBar = document.createElement('div');
  selBar.style.cssText = 'padding:8px 20px;background:#fef2f2;font-size:12px;color:#dc2626;min-height:34px;flex-shrink:0;display:none;border-top:1px solid #fee2e2;';
  box.appendChild(selBar);

  // 푸터
  const footer = document.createElement('div');
  footer.style.cssText = 'padding:12px 20px;border-top:1px solid #e2e8f0;display:flex;gap:10px;justify-content:flex-end;flex-shrink:0;';
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '취소';
  cancelBtn.style.cssText = 'padding:8px 18px;border:1px solid #e2e8f0;border-radius:7px;background:white;cursor:pointer;font-size:14px;';
  cancelBtn.onclick = () => overlay.remove();
  const delBtn = document.createElement('button');
  delBtn.textContent = '삭제';
  delBtn.disabled = true;
  delBtn.style.cssText = 'padding:8px 20px;border:1px solid #e2e8f0;border-radius:7px;background:#f1f5f9;color:#94a3b8;cursor:not-allowed;font-size:14px;font-weight:600;transition:all .15s;';
  footer.appendChild(cancelBtn);
  footer.appendChild(delBtn);
  box.appendChild(footer);

  overlay.appendChild(box);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);

  // ── 상태 ──
  let selectedFile = null; // { name, path, sha, source:'obs'|'drive', id? }

  // ── 초기 탭 ──
  switchTab(initialTab === 'drive' ? 'drive' : 'obs');

  function setSelected(f) {
    selectedFile = f;
    if (f) {
      selBar.style.display = 'block';
      selBar.textContent = `선택: ${f.path || f.name}`;
      delBtn.disabled = false;
      delBtn.style.cssText = 'padding:8px 20px;border:1px solid #dc2626;border-radius:7px;background:#dc2626;color:white;cursor:pointer;font-size:14px;font-weight:600;transition:all .15s;';
    } else {
      selBar.style.display = 'none';
      delBtn.disabled = true;
      delBtn.style.cssText = 'padding:8px 20px;border:1px solid #e2e8f0;border-radius:7px;background:#f1f5f9;color:#94a3b8;cursor:not-allowed;font-size:14px;font-weight:600;transition:all .15s;';
    }
  }

  function highlightRow(row) {
    treeWrap.querySelectorAll('[data-sel]').forEach(el => {
      el.removeAttribute('data-sel');
      el.style.background = '';
      el.style.color = '';
    });
    row.dataset.sel = '1';
    row.style.background = '#fee2e2';
    row.style.color = '#dc2626';
  }

  // ── 탭 전환 ──
  let currentTab = 'obs';
  async function switchTab(key) {
    currentTab = key;
    setSelected(null);
    treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;font-size:13px;">⏳ 불러오는 중...</div>';

    // 탭 스타일
    [tabObs, tabDrive].forEach(t => {
      const active = t.dataset.tabKey === key;
      t.style.color = active ? '#2563eb' : '#94a3b8';
      t.style.borderBottomColor = active ? '#2563eb' : 'transparent';
    });

    if (key === 'obs') await renderObsTree();
    else await renderDriveTree();
  }

  // ── 옵시디안 (GitHub) 트리 ──
  async function renderObsTree() {
    let tree = [];
    try { tree = await ghGetTree(); }
    catch(e) { treeWrap.innerHTML = `<div style="color:#dc2626;padding:16px;font-size:13px;">❌ 목록 로드 실패: ${escHtml(e.message)}</div>`; return; }

    const files = tree.filter(f => !f.path.startsWith('.')).map(f => {
      const parts = f.path.split('/');
      return { name: parts[parts.length-1], path: f.path, folder: parts.length > 1 ? parts.slice(0,-1).join('/') : '루트', sha: f.sha, source: 'obs' };
    });
    const grouped = {};
    files.forEach(f => { (grouped[f.folder] = grouped[f.folder]||[]).push(f); });

    treeWrap.innerHTML = '';

    const mkFileRow = (f, indent=10) => {
      const row = document.createElement('div');
      row.style.cssText = `display:flex;align-items:center;padding:6px ${indent}px;border-radius:6px;cursor:pointer;font-size:13px;color:#334155;gap:7px;`;
      row.innerHTML = `<span style="opacity:.6;font-size:12px">📄</span><span>${escHtml(f.name)}</span>`;
      row.onclick = () => { highlightRow(row); setSelected(f); };
      return row;
    };

    if (grouped['루트']) grouped['루트'].forEach(f => treeWrap.appendChild(mkFileRow(f)));
    Object.keys(grouped).sort().filter(fol => fol !== '루트').forEach(fol => {
      const folRow = document.createElement('div');
      folRow.style.cssText = 'display:flex;align-items:center;gap:5px;padding:6px 10px;font-size:12px;color:#64748b;font-weight:700;cursor:pointer;user-select:none;border-radius:6px;';
      const arrow = document.createElement('span');
      arrow.textContent = '▾'; arrow.style.cssText = 'font-size:11px;transition:transform .15s;';
      folRow.appendChild(arrow);
      folRow.appendChild(document.createTextNode('📁 ' + fol));
      folRow.onmouseover = () => { folRow.style.background='#f8fafc'; };
      folRow.onmouseout  = () => { folRow.style.background=''; };
      const folFiles = document.createElement('div');
      folRow.onclick = () => {
        const open = folFiles.style.display !== 'none';
        folFiles.style.display = open ? 'none' : 'block';
        arrow.style.transform = open ? 'rotate(-90deg)' : '';
      };
      grouped[fol].forEach(f => folFiles.appendChild(mkFileRow(f, 28)));
      treeWrap.appendChild(folRow);
      treeWrap.appendChild(folFiles);
    });
  }

  // ── 구글드라이브 트리 ──
  async function renderDriveTree() {
    treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;font-size:13px;">⏳ Drive 목록 불러오는 중...</div>';
    try {
      const tok = await getDriveToken();

      /* 한 폴더의 파일/폴더 목록 fetch */
      async function listFolder(pid, pathPrefix) {
        const url = `https://www.googleapis.com/drive/v3/files?` +
          `q=${encodeURIComponent("'" + pid + "' in parents and trashed=false")}` +
          `&pageSize=200&fields=files(id,name,mimeType)&orderBy=folder,name`;
        const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
        if (!r.ok) throw new Error('Drive 목록 오류 ' + r.status);
        const data = await r.json();
        const items = data.files || [];
        const result = [];
        for (const f of items) {
          if (!f || !f.id || !f.name) continue;
          if (f.mimeType === 'application/vnd.google-apps.folder') {
            result.push({ ...f, isFolder: true, path: pathPrefix ? pathPrefix + '/' + f.name : f.name, source: 'drive' });
          } else {
            result.push({ ...f, isFolder: false, path: pathPrefix ? pathPrefix + '/' + f.name : f.name, source: 'drive' });
          }
        }
        return result;
      }

      const items = await listFolder('root', '');
      treeWrap.innerHTML = '';

      if (!items.length) {
        treeWrap.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;font-size:13px;">📂 파일이 없습니다.</div>';
        return;
      }

      /* 파일/폴더 행 생성 */
      const mkDriveRow = (f, indent=10) => {
        const row = document.createElement('div');
        row.style.cssText = `display:flex;align-items:center;padding:7px ${indent}px;border-radius:6px;cursor:pointer;font-size:13px;color:#334155;gap:7px;transition:background .1s;`;
        const icon = f.isFolder ? '📁' : '📄';
        row.innerHTML = `<span style="opacity:.7;font-size:12px">${icon}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(f.name)}</span>`;
        row.onmouseover = () => { if (!row.dataset.sel) row.style.background = '#f8fafc'; };
        row.onmouseout  = () => { if (!row.dataset.sel) row.style.background = ''; };
        row.onclick = () => { highlightRow(row); setSelected(f); };
        return row;
      };

      /* 폴더는 클릭 시 하위 목록 lazy load */
      const mkFolderRow = (f, indent=10) => {
        const row = document.createElement('div');
        row.style.cssText = `display:flex;align-items:center;gap:5px;padding:7px ${indent}px;font-size:13px;color:#334155;cursor:pointer;border-radius:6px;transition:background .1s;`;
        const arrow = document.createElement('span');
        arrow.textContent = '▸'; arrow.style.cssText = 'font-size:10px;color:#94a3b8;flex-shrink:0;transition:transform .15s;';
        const label = document.createElement('span');
        label.style.cssText = 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        label.textContent = '📁 ' + f.name;
        row.appendChild(arrow); row.appendChild(label);
        row.onmouseover = () => { if (!row.dataset.sel) row.style.background = '#f8fafc'; };
        row.onmouseout  = () => { if (!row.dataset.sel) row.style.background = ''; };

        const subList = document.createElement('div');
        subList.style.display = 'none';
        let loaded = false;

        row.onclick = async () => {
          /* 폴더 자체도 선택 가능 (폴더 삭제) */
          highlightRow(row); setSelected(f);
          const isOpen = subList.style.display !== 'none';
          subList.style.display = isOpen ? 'none' : 'block';
          arrow.textContent = isOpen ? '▸' : '▾';
          if (!loaded && !isOpen) {
            loaded = true;
            subList.innerHTML = `<div style="padding:6px ${indent+18}px;font-size:11px;color:#94a3b8;">⏳ 불러오는 중...</div>`;
            try {
              const sub = await listFolder(f.id, f.path);
              subList.innerHTML = '';
              sub.forEach(sf => {
                if (sf.isFolder) {
                  const { row: sr, subList: sl } = mkFolderRow(sf, indent + 18);
                  subList.appendChild(sr); subList.appendChild(sl);
                } else {
                  subList.appendChild(mkDriveRow(sf, indent + 18));
                }
              });
              if (!sub.length) subList.innerHTML = `<div style="padding:6px ${indent+18}px;font-size:11px;color:#94a3b8;">(비어 있음)</div>`;
            } catch(e) {
              subList.innerHTML = `<div style="padding:6px ${indent+18}px;font-size:11px;color:#dc2626;">❌ ${escHtml(e.message)}</div>`;
            }
          }
        };
        return { row, subList };
      };

      items.forEach(f => {
        if (f.isFolder) {
          const { row, subList } = mkFolderRow(f);
          treeWrap.appendChild(row);
          treeWrap.appendChild(subList);
        } else {
          treeWrap.appendChild(mkDriveRow(f));
        }
      });

    } catch(e) {
      treeWrap.innerHTML = `<div style="padding:16px;color:#dc2626;font-size:13px;">❌ ${escHtml(e.message)}</div>`;
    }
  }

  // ── 삭제 실행 ──
  delBtn.onclick = async () => {
    if (!selectedFile) return;
    const isFolder = selectedFile.isFolder;
    const typeStr  = isFolder ? '폴더(및 하위 파일 전체)' : '파일';
    if (!confirm(`"${selectedFile.name}" ${typeStr}을 삭제하시겠습니까?\n${selectedFile.source === 'drive' ? '구글드라이브 휴지통으로 이동됩니다. Google Drive 쓰기 권한 동의가 필요할 수 있습니다.' : 'GitHub에서 영구 삭제됩니다.'}`)) return;
    delBtn.disabled = true;
    delBtn.textContent = '삭제 중...';

    try {
      if (selectedFile.source === 'obs') {
        await githubProxyRequest('/api/github/obsidian/contents', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: selectedFile.path, message: `Delete ${selectedFile.name}` }),
        });
        _obsPendingFiles.delete(selectedFile.path);
        const deletedName = selectedFile.name;
        /* 상단 드롭다운 메뉴 즉시 갱신 */
        const obsDD = document.getElementById('dd-2');
        if (obsDD) { obsDD.innerHTML = ''; await populateObsidianMenu(obsDD); }
        _currentFilePath = null; _currentFileSha = null; _currentRawContent = '';
        setSelected(null);
        overlay.remove();
        showToast(`🗑 "${deletedName}" 삭제 완료`);
        showDeleteDialog('obs');
        return;

      } else {
        // 구글드라이브 삭제 — 휴지통으로 이동 (Drive API PATCH trashed=true)
        const tok = await getDriveToken(GOOGLE_CONFIG.WRITE_SCOPE);
        const r = await fetch(
          `https://www.googleapis.com/drive/v3/files/${selectedFile.id}`,
          {
            method: 'PATCH',
            headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
            body: JSON.stringify({ trashed: true })
          }
        );
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error?.message || 'Drive 삭제 실패 ' + r.status);
        }
        const deletedName = selectedFile.name;
        /* Drive 메뉴 갱신 */
        const driveDD = document.getElementById('dd-1');
        if (driveDD) { driveDD.innerHTML = ''; await populateServiceMenu(driveDD); }
        setSelected(null);
        overlay.remove();
        showToast(`🗑 "${deletedName}" 휴지통으로 이동됨`);
        showDeleteDialog('drive');
        return;
      }

      overlay.remove();
    } catch(e) {
      showToast('❌ ' + e.message, true);
      delBtn.disabled = false;
      delBtn.textContent = '삭제';
      delBtn.style.background = '#dc2626';
    }
  };

}

async function showSaveDialog(name, folder) {
  document.getElementById('save-dialog-overlay')?.remove();

  // 폴더 목록 로드
  let folders = [];
  try {
    const tree = await ghGetTree();
    const folderSet = new Set();
    tree.forEach(f => {
      if (f.path.includes('/')) folderSet.add(f.path.split('/')[0]);
    });
    folders = ['루트', ...Array.from(folderSet).sort()];
  } catch(e) {
    folders = ['루트'];
  }

  // 다이얼로그 생성
  const overlay = document.createElement('div');
  overlay.id = 'save-dialog-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center;';

  const box = document.createElement('div');
  box.style.cssText = 'background:white;border-radius:12px;width:420px;max-width:90vw;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.4);';

  // 제목
  const title = document.createElement('h3');
  title.textContent = '저장 위치 선택';
  title.style.cssText = 'margin-bottom:20px;font-size:18px;color:#1e293b;';
  box.appendChild(title);

  // 폴더 선택
  const folLabel = document.createElement('div');
  folLabel.textContent = '📁 폴더';
  folLabel.style.cssText = 'font-size:13px;font-weight:600;color:#475569;margin-bottom:6px;';
  box.appendChild(folLabel);

  const folSelect = document.createElement('select');
  folSelect.style.cssText = 'width:100%;padding:10px;border:1px solid #e2e8f0;border-radius:8px;font-size:15px;margin-bottom:16px;outline:none;box-sizing:border-box;';
  folders.forEach(f => {
    const opt = document.createElement('option');
    opt.value = f;
    opt.textContent = f;
    if (f === folder || (f === '루트' && !folder)) opt.selected = true;
    folSelect.appendChild(opt);
  });
  box.appendChild(folSelect);

  // 파일명
  const fileLabel = document.createElement('div');
  fileLabel.textContent = '📄 파일명';
  fileLabel.style.cssText = 'font-size:13px;font-weight:600;color:#475569;margin-bottom:6px;';
  box.appendChild(fileLabel);

  const fileInput = document.createElement('input');
  fileInput.type = 'text';
  fileInput.value = name.endsWith('.md') ? name : name + '.md';
  fileInput.placeholder = '파일명.md';
  fileInput.style.cssText = 'width:100%;padding:10px;border:1px solid #e2e8f0;border-radius:8px;font-size:15px;margin-bottom:20px;outline:none;box-sizing:border-box;';
  box.appendChild(fileInput);

  // 버튼
  const footer = document.createElement('div');
  footer.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;';

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '취소';
  cancelBtn.style.cssText = 'padding:10px 20px;border:1px solid #e2e8f0;border-radius:8px;background:white;cursor:pointer;font-size:14px;';
  cancelBtn.onclick = () => overlay.remove();

  const confirmBtn = document.createElement('button');
  confirmBtn.textContent = '저장';
  confirmBtn.style.cssText = 'padding:10px 20px;border:none;border-radius:8px;background:#22c55e;color:white;cursor:pointer;font-size:14px;font-weight:600;';
  confirmBtn.onclick = async () => {
    const selFolder = folSelect.value;
    const filename  = fileInput.value.trim();
    if (!filename) { showToast('❌ 파일명을 입력해주세요.', true); return; }

    const isRoot    = selFolder === '루트' || !selFolder;
    const targetPath = isRoot ? filename : `${selFolder}/${filename}`;
    overlay.remove();
    const btn = document.getElementById('save-btn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 저장 중...'; }

    try {
      const ta = document.getElementById('editor-textarea');
      if (ta) _currentRawContent = ta.value;
      if (isGitHubPagesDeployment()) {
        const draftKey = `obsidian_draft:${targetPath}`;
        localStorage.setItem(draftKey, _currentRawContent);
        localStorage.setItem('obsidian_last_draft', JSON.stringify({
          path: targetPath,
          content: _currentRawContent,
          savedAt: new Date().toISOString(),
        }));
        _currentFilePath = targetPath;
        _currentFileName = filename;
        _currentFileFolder = isRoot ? '루트' : selFolder;
        if (btn) { btn.disabled = false; btn.innerHTML = '저장'; }
        const saveState=document.getElementById('editor-save-state');
        if (saveState) {
          saveState.textContent='✓ 브라우저 초안 저장';
          saveState.className='clean';
        }
        showToast('✅ GitHub Pages 초안이 브라우저에 저장되었습니다.');
        _obsNeedsReload = true;
        const obsDDDraft = document.getElementById('dd-2');
        if (obsDDDraft) { obsDDDraft.innerHTML = ''; await populateObsidianMenu(obsDDDraft); }
        renderEditor(_currentFileName, _currentFileFolder);
        return;
      }
      const result = await githubProxyRequest('/api/github/obsidian/contents', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: targetPath,
          content: _currentRawContent,
          message: `Update ${targetPath}`,
        }),
      }).then(response => response.json());
      _currentFilePath   = targetPath;
      _currentFileSha    = result.sha;
      _currentFileName   = filename;
      _currentFileFolder = isRoot ? '루트' : selFolder;
      localStorage.removeItem(`obsidian_draft:${targetPath}`);
      _obsPendingFiles.add(targetPath);

      if (btn) { btn.disabled = false; btn.innerHTML = '저장'; }
      showToast('✅ 저장 완료!');
      const saveState=document.getElementById('editor-save-state');
      if(saveState){saveState.textContent='✓ 저장됨';saveState.className='clean';}
      /* 메뉴 즉시 갱신 */
      _obsNeedsReload = false;
      const obsDD2 = document.getElementById('dd-2');
      if (obsDD2) { obsDD2.innerHTML = ''; await populateObsidianMenu(obsDD2); }
      renderEditor(_currentFileName, _currentFileFolder);
    } catch(e) {
      showToast('❌ ' + e.message, true);
      if (btn) { btn.disabled = false; btn.innerHTML = '저장'; }
    }
  };

  footer.appendChild(cancelBtn);
  footer.appendChild(confirmBtn);
  box.appendChild(footer);
  overlay.appendChild(box);
  overlay.addEventListener('click', e => { if(e.target===overlay) overlay.remove(); });
  document.body.appendChild(overlay);
  fileInput.focus();
  fileInput.select();
}


/* ── Google 설정 다이얼로그 (전면 개편) ── */
function showGoogleSettingsDialog(ddToReload) {
  document.getElementById('google-settings-overlay')?.remove();

  const hasSaved = !!getClientId();

  const overlay = document.createElement('div');
  overlay.id = 'google-settings-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:999999;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px);';

  const box = document.createElement('div');
  box.style.cssText = 'background:#0f172a;border:1px solid rgba(52,152,219,0.4);border-radius:16px;width:520px;max-width:94vw;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,.7);';

  /* ── 헤더 ── */
  const header = document.createElement('div');
  header.style.cssText = 'background:linear-gradient(135deg,#1e3a5f,#16213e);padding:20px 24px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid rgba(52,152,219,0.2);';
  const headerLeft = document.createElement('div');
  headerLeft.innerHTML = '<div style="display:flex;align-items:center;gap:10px"><span style="font-size:22px">⚙️</span><div><div style="color:white;font-size:16px;font-weight:700">관리자 설정 (1회만 입력)</div><div style="color:#64b5f6;font-size:11px;margin-top:2px">저장 후 Google 로그인 버튼만 사용하면 됩니다</div></div></div>';
  const xBtn = document.createElement('button');
  xBtn.innerHTML = '✕';
  xBtn.style.cssText = 'background:rgba(255,255,255,0.1);border:none;color:rgba(255,255,255,0.7);font-size:16px;cursor:pointer;padding:6px 10px;border-radius:6px;line-height:1;';
  xBtn.onmouseover = () => xBtn.style.background = 'rgba(255,255,255,0.2)';
  xBtn.onmouseout  = () => xBtn.style.background = 'rgba(255,255,255,0.1)';
  xBtn.onclick = () => overlay.remove();
  header.appendChild(headerLeft); header.appendChild(xBtn);
  box.appendChild(header);

  /* ── 상태 배지 ── */
  if (hasSaved) {
    const badge = document.createElement('div');
    badge.style.cssText = 'background:rgba(34,197,94,0.1);border-bottom:1px solid rgba(34,197,94,0.2);padding:10px 24px;display:flex;align-items:center;gap:8px;';
    badge.innerHTML = '<span style="color:#4ade80;font-size:13px">✅ 연동 설정이 저장되어 있습니다. 변경하려면 아래에서 수정하세요.</span>';
    box.appendChild(badge);
  }

  /* ── 바디 ── */
  const body = document.createElement('div');
  body.style.cssText = 'padding:24px;';

  const mkField = (label, key, placeholder, hint) => {
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '18px';
    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    lbl.style.cssText = 'font-size:12px;font-weight:700;color:#94a3b8;letter-spacing:.5px;text-transform:uppercase;';
    topRow.appendChild(lbl);
    if (hint) {
      const hintEl = document.createElement('span');
      hintEl.textContent = hint;
      hintEl.style.cssText = 'font-size:10px;color:#475569;';
      topRow.appendChild(hintEl);
    }
    const inpWrap = document.createElement('div');
    inpWrap.style.cssText = 'position:relative;';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = placeholder;
    inp.value = localStorage.getItem(key) || '';
    inp.dataset.key = key;
    inp.autocomplete = 'off';
    inp.style.cssText = 'width:100%;padding:11px 40px 11px 14px;border:1px solid rgba(255,255,255,0.1);border-radius:10px;font-size:13px;outline:none;box-sizing:border-box;font-family:monospace;background:#1e293b;color:#e2e8f0;transition:border-color .2s;';
    inp.onfocus = () => inp.style.borderColor = '#3498db';
    inp.onblur  = () => inp.style.borderColor = inp.value ? 'rgba(52,152,219,0.4)' : 'rgba(255,255,255,0.1)';
    if (inp.value) inp.style.borderColor = 'rgba(52,152,219,0.4)';
    /* 복사 버튼 */
    const copyBtn = document.createElement('button');
    copyBtn.innerHTML = '📋';
    copyBtn.title = '복사';
    copyBtn.style.cssText = 'position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:14px;opacity:0.5;';
    copyBtn.onmouseover = () => copyBtn.style.opacity = '1';
    copyBtn.onmouseout  = () => copyBtn.style.opacity = '0.5';
    copyBtn.onclick = (e) => { e.preventDefault(); navigator.clipboard?.writeText(inp.value); showToast('📋 복사됨'); };
    inpWrap.appendChild(inp); inpWrap.appendChild(copyBtn);
    wrap.appendChild(topRow); wrap.appendChild(inpWrap);
    body.appendChild(wrap);
    return inp;
  };

  const inpClientId = mkField('OAuth 2.0 Client ID',   'g_client_id', '000000000000-xxxx.apps.googleusercontent.com', 'Google Cloud Console');

  /* ── 도움말 박스 ── */
  const helpBox = document.createElement('div');
  helpBox.style.cssText = 'background:#1e293b;border:1px solid rgba(255,255,255,0.06);border-radius:10px;padding:12px 14px;margin-bottom:20px;';
  helpBox.innerHTML = '<div style="font-size:11px;color:#64748b;line-height:1.9;">' +
    '<b style="color:#94a3b8">📌 설정 방법 (최초 1회):</b><br>' +
    '① <a href="https://console.cloud.google.com/" target="_blank" style="color:#60a5fa">Google Cloud Console</a> → OAuth 2.0 클라이언트 ID 생성<br>' +
    '② Client ID 붙여넣기 후 저장<br>' +
    '③ 네브바의 <b style="color:#4ade80">🔑 Google 로그인</b> 클릭 → 본인 Drive 자동 표시' +
    '</div>';
  body.appendChild(helpBox);

  box.appendChild(body);

  /* ── 푸터 ── */
  const footer = document.createElement('div');
  footer.style.cssText = 'display:flex;gap:10px;justify-content:space-between;align-items:center;padding:16px 24px;border-top:1px solid rgba(255,255,255,0.06);background:#0a1120;';

  /* 초기화 버튼 */
  const clearBtn = document.createElement('button');
  clearBtn.textContent = '🗑 설정 초기화';
  clearBtn.style.cssText = 'padding:9px 16px;border:1px solid rgba(239,68,68,0.3);border-radius:8px;background:transparent;color:#f87171;cursor:pointer;font-size:13px;';
  clearBtn.onmouseover = () => clearBtn.style.background = 'rgba(239,68,68,0.1)';
  clearBtn.onmouseout  = () => clearBtn.style.background = 'transparent';
  clearBtn.onclick = () => {
    if (confirm('Google 연동 설정을 모두 초기화하시겠습니까?')) {
      clearGoogleSettings();
      overlay.remove();
      showToast('🗑 설정이 초기화되었습니다.');
    }
  };

  const rightBtns = document.createElement('div');
  rightBtns.style.cssText = 'display:flex;gap:10px;';

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = '취소';
  cancelBtn.style.cssText = 'padding:10px 20px;border:1px solid rgba(255,255,255,0.1);border-radius:8px;background:transparent;color:#94a3b8;cursor:pointer;font-size:14px;';
  cancelBtn.onclick = () => overlay.remove();

  const saveBtn = document.createElement('button');
  saveBtn.innerHTML = '💾 저장 후 연결';
  saveBtn.style.cssText = 'padding:10px 22px;border:none;border-radius:8px;background:linear-gradient(135deg,#3498db,#2980b9);color:white;cursor:pointer;font-size:14px;font-weight:700;box-shadow:0 4px 14px rgba(52,152,219,0.4);';
  saveBtn.onmouseover = () => saveBtn.style.opacity = '0.9';
  saveBtn.onmouseout  = () => saveBtn.style.opacity = '1';
  saveBtn.onclick = async () => {
    const clientId = inpClientId.value.trim();
    if (!clientId) {
      showToast('❌ Client ID를 입력해주세요.', true); return;
    }
    saveGoogleSettings(null, clientId, null);
    overlay.remove();
    showToast('✅ Google Drive 연동 설정이 저장되었습니다.');
    if (ddToReload) {
      ddToReload.innerHTML = '';
      await populateServiceMenu(ddToReload);
    }
  };

  rightBtns.appendChild(cancelBtn); rightBtns.appendChild(saveBtn);
  footer.appendChild(clearBtn); footer.appendChild(rightBtns);
  box.appendChild(footer);
  overlay.appendChild(box);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
  inpClientId.focus();
}

function showToast(msg, isError=false) {
  document.querySelectorAll('.save-toast').forEach(t => t.remove());
  const el = document.createElement('div');
  el.className = 'save-toast';
  el.style.background = isError ? '#dc2626' : '#1e293b';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

/* ── 태그 클릭 팝업 ── */
function showTagPopup(tagNode, event, nodeById, links, container) {
  document.getElementById('tag-popup')?.remove();

  /* 연결된 파일 수집 */
  const files = [];
  links.forEach(l => {
    const sid = l.source?.id||l.source, tid = l.target?.id||l.target;
    const oid = sid===tagNode.id ? tid : (tid===tagNode.id ? sid : null);
    if (oid) {
      const nd = nodeById[oid];
      if (nd && !nd.isTag) files.push(nd);
    }
  });

  const popup = document.createElement('div');
  popup.id = 'tag-popup';
  popup.style.cssText = `
    position:fixed; z-index:99998;
    background:rgba(8,14,28,0.97);
    border:1px solid rgba(74,222,128,0.4);
    border-radius:12px; padding:14px 16px;
    min-width:210px; max-width:280px;
    box-shadow:0 8px 32px rgba(0,0,0,0.6);
    animation:fadeUp .18s ease;
    left:${Math.min(event.clientX+12, window.innerWidth-295)}px;
    top:${Math.min(event.clientY+12, window.innerHeight-320)}px;
  `;
  /* 헤더 */
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px';
  const tagLabel = document.createElement('div');
  tagLabel.style.cssText = 'color:#4ade80;font-weight:700;font-size:13px';
  tagLabel.textContent = '🏷 #' + tagNode.name;
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:none;border:none;color:#64748b;cursor:pointer;font-size:16px;line-height:1;padding:0 2px';
  closeBtn.addEventListener('click', () => popup.remove());
  header.appendChild(tagLabel);
  header.appendChild(closeBtn);
  popup.appendChild(header);

  /* 사용 수 */
  const countEl = document.createElement('div');
  countEl.style.cssText = 'font-size:11px;color:#64748b;margin-bottom:8px';
  countEl.textContent = files.length + '개 노트에서 사용';
  popup.appendChild(countEl);

  /* 파일 목록 — DOM으로 구성해 XSS 방지 */
  const listEl = document.createElement('div');
  listEl.style.cssText = 'display:flex;flex-direction:column;gap:3px;max-height:200px;overflow-y:auto';
  files.forEach(f => {
    const row = document.createElement('div');
    row.style.cssText = 'padding:6px 10px;background:rgba(255,255,255,0.04);border-radius:6px;cursor:pointer;font-size:12px;color:#c8d8f0;display:flex;align-items:center;gap:7px;border:1px solid transparent;transition:all .12s';
    row.addEventListener('mouseover', () => { row.style.background='rgba(74,222,128,0.1)'; row.style.borderColor='rgba(74,222,128,0.25)'; });
    row.addEventListener('mouseout',  () => { row.style.background='rgba(255,255,255,0.04)'; row.style.borderColor='transparent'; });
    row.addEventListener('click', () => { popup.remove(); loadObsidianFileByPath(f.path, f.name, f.folder); });
    const icon = document.createElement('span');
    icon.style.cssText = 'opacity:.55;font-size:11px';
    icon.textContent = '📄';
    const nameSpan = document.createElement('span');
    nameSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    nameSpan.textContent = f.name.replace(/\.md$/i, '');
    const folderSpan = document.createElement('span');
    folderSpan.style.cssText = 'margin-left:auto;font-size:10px;color:#475569;white-space:nowrap';
    folderSpan.textContent = f.folder !== '루트' ? f.folder : '';
    row.appendChild(icon); row.appendChild(nameSpan); row.appendChild(folderSpan);
    listEl.appendChild(row);
  });
  popup.appendChild(listEl);

  document.body.appendChild(popup);

  /* 바깥 클릭 시 닫기 */
  setTimeout(() => {
    const close = (e) => {
      if (!popup.contains(e.target)) { popup.remove(); document.removeEventListener('click', close); }
    };
    document.addEventListener('click', close);
  }, 50);
}

function toggleSimulation() {
  const btn = document.getElementById('pause-btn');
  graphPaused = !graphPaused;
  if (graphPaused) {
    if (btn) { btn.textContent = '▶ 재생'; btn.classList.add('paused'); }
  } else {
    if (btn) { btn.textContent = '⏸ 멈춤'; btn.classList.remove('paused'); }
  }
}

function zoomIn()    { if(graphZoom&&graphSvg) graphSvg.transition().duration(300).call(graphZoom.scaleBy, 1.4); }
function zoomOut()   { if(graphZoom&&graphSvg) graphSvg.transition().duration(300).call(graphZoom.scaleBy, 0.7); }
function resetZoom() { if(graphZoom&&graphSvg) graphSvg.transition().duration(500).call(graphZoom.transform, d3.zoomIdentity); }
