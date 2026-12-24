# MindWeave 내부 자료 포털

Obsidian Markdown 문서를 그래프로 탐색하고 브라우저에서 읽고 편집하기 위한 포털입니다. 정적 프런트엔드는 공개 `snghee/Obsidian` 저장소를 조회하고, Express 서버는 GitHub OAuth, 비공개 저장소 접근, 문서 변경 및 선택적 로컬 Vault API를 담당합니다.

> GitHub Pages는 정적 화면만 제공합니다. OAuth 로그인, 비공개 파일 읽기, 문서 저장·삭제, 로컬 Vault API를 사용하려면 이 프로젝트의 Express 서버를 Node.js 호스팅에 배포해야 합니다.

## 주요 기능

- Obsidian 노트를 은하수·포스 그래프·버블 차트·지구본 형태로 탐색
- 공개 `snghee/Obsidian` 저장소의 Markdown 노트 열람
- 브라우저 기반 Markdown 편집, 미리보기, 저장 및 삭제
- GitHub OAuth를 통한 허용 계정 확인
- `snghee/private_vault` 저장소의 `my_token/` 경로 아래 파일 읽기
- `OBSIDIAN_VAULT`로 지정한 로컬 Vault의 Markdown 목록·내용 조회 및 다운로드
- Google Drive 연동 UI (Google OAuth Client ID 별도 설정 필요)

GitHub 로그인이 필요한 기능은 비공개 Vault 조회, GitHub 저장·삭제, 로컬 Vault API입니다. 공개 Obsidian 그래프 조회는 브라우저에서 GitHub 공개 API를 사용하므로 서버 토큰이 필요하지 않습니다.

## 프로그램 구조

```text
브라우저
└── index.html
    ├── styles.css: 메뉴, 대시보드, 그래프 및 반응형 스타일
    ├── graph-links.js: Markdown Obsidian 위키링크를 그래프 연결로 변환
    └── app.js: 메뉴, D3 지식 그래프, 문서 편집 및 API 연동
         │
         ▼
Node.js / Express
└── server.js
    ├── GitHub OAuth 및 메모리 세션
    ├── 비공개 저장소 읽기 프록시
    ├── Obsidian 저장소 Markdown 저장·삭제
    └── 선택적 로컬 Vault API
         │
         ├── GitHub REST API
         └── OBSIDIAN_VAULT 경로 (선택)
```

### 주요 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 페이지 구조와 외부 라이브러리 및 정적 자산 연결 |
| `styles.css` | 페이지 전체 스타일, 그래프 대시보드 및 반응형 레이아웃 |
| `app.js` | 메뉴, D3 그래프, Markdown 편집기, 로그인 및 브라우저 측 GitHub/Google 연동 |
| `graph-links.js` | Markdown의 `[[위키링크]]`를 해석해 그래프의 실제 노트 간 연결 생성 |
| `server.js` | Express 앱, 보안 헤더·요청 검사, OAuth, 세션, GitHub API 프록시 및 로컬 파일 API |
| `server.test.js` | Node 내장 테스트 러너를 이용한 서버·인증·경로·요청 검증 테스트 |
| `package.json` | Node 버전 조건, 시작·테스트 명령 및 의존성 정의 |
| `package-lock.json` | 의존성 버전 잠금 파일 |
| `.env.example` | 배포 환경 변수 이름과 예시 값 |
| `DEPLOYMENT.md` | Node 호스팅, OAuth 및 GitHub 권한 설정 안내 |
| `404.html` | GitHub Pages에서 서버 기능을 요청했을 때 표시하는 안내 페이지 |

### 서버 API

| 경로 | 기능 | 로그인 |
| --- | --- | --- |
| `GET /` | 포털 화면 제공 | 아니요 |
| `GET /auth/github` | GitHub OAuth 로그인 시작 | 아니요 |
| `GET /auth/github/callback` | OAuth 콜백 및 허용 계정 확인 | 아니요 |
| `GET /api/auth/me` | 현재 로그인 계정 확인 | 필요 |
| `POST /auth/logout` | 세션 로그아웃 | 세션 쿠키 |
| `GET /api/github/private-vault/tree` | 비공개 Vault의 허용 경로 파일 목록 | 필요 |
| `GET /api/github/private-vault/file` | 비공개 Vault 파일 읽기 (`my_token/` 범위) | 필요 |
| `PUT /api/github/obsidian/contents` | Obsidian 저장소 Markdown 생성·수정 | 필요 |
| `DELETE /api/github/obsidian/contents` | Obsidian 저장소 Markdown 삭제 | 필요 |
| `GET /api/obsidian-files` | 로컬 Vault Markdown 파일 목록 | 필요 |
| `GET /api/obsidian-file?path=...` | 로컬 Vault Markdown 파일 읽기 | 필요 |
| `GET /api/download?path=...` | 로컬 Vault 파일 다운로드 | 필요 |

인증 세션은 메모리에 최대 8시간 저장되며 서버 재시작 시 사라집니다. GitHub OAuth로 확인된 계정 중 `GITHUB_ALLOWED_USER`와 일치하는 계정만 보호 API를 이용할 수 있습니다.

## 요구사항

- Node.js 20 이상
- npm
- 테스트 실행에는 외부 서비스 계정이 필요하지 않음
- 보호 API와 GitHub 저장 기능에는 GitHub OAuth 설정 및 서버 전용 fine-grained token 필요

## 로컬 설치 및 실행

저장소 루트에서 의존성을 설치하고 테스트한 다음 서버를 시작합니다.

```bash
npm ci
npm test
npm start
```

기본 주소는 [http://127.0.0.1:3000](http://127.0.0.1:3000)입니다. `npm start`는 `node server.js`를 실행합니다. 서버는 기본적으로 `127.0.0.1`에 바인딩합니다.

### 보호 기능을 로컬에서 사용하기

OAuth 로그인 및 보호 API를 시험하려면 먼저 GitHub OAuth App을 만들고 로컬 콜백 주소를 설정합니다.

```text
http://localhost:3000/auth/github/callback
```

실행 환경에 다음 변수를 설정합니다. 실제 값은 셸 환경이나 비밀 저장소에 입력하고 저장소에 커밋하지 마세요.

| 변수 | 설명 |
| --- | --- |
| `GITHUB_OAUTH_CLIENT_ID` | GitHub OAuth App Client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App Client Secret |
| `GITHUB_TOKEN` | 서버 전용 fine-grained token |
| `GITHUB_ALLOWED_USER` | 허용할 GitHub 로그인 이름. 기본값은 `snghee` |
| `OBSIDIAN_VAULT` | 로컬 Markdown API에서 사용할 Vault 절대 경로 |
| `HOST` | 바인딩 주소. 로컬 기본값 `127.0.0.1` |
| `PORT` | 포트. 기본값 `3000` |
| `APP_ORIGIN` | 공개 앱 origin. 로컬 기본값은 `http://localhost:<PORT>` |
| `NODE_ENV` | 운영 배포에서는 `production`으로 설정 |

예를 들어 Linux/macOS 셸에서 환경 변수를 설정한 뒤 실행할 수 있습니다.

```bash
export GITHUB_OAUTH_CLIENT_ID="your-client-id"
export GITHUB_OAUTH_CLIENT_SECRET="your-client-secret"
export GITHUB_TOKEN="your-fine-grained-token"
export GITHUB_ALLOWED_USER="snghee"
export OBSIDIAN_VAULT="/absolute/path/to/your/vault"
npm start
```

`npm start`는 `.env` 파일을 자동으로 읽지 않습니다. `.env.example`은 변수 이름 참고용이며 실제 비밀 값은 호스팅 제공자의 환경 변수/비밀 설정에 등록하세요. OAuth와 서버 API는 Node 서버가 있어야 작동합니다. Google Drive 연결은 별도 Google OAuth Client ID 설정을 사용합니다.

## GitHub 권한 및 보안 경계

서버 토큰에는 필요한 저장소 권한만 부여하세요.

- `snghee/Obsidian`: **Contents: Read and write**
- `snghee/private_vault`: **Contents: Read-only**
- 비공개 저장소 API는 `my_token/` 아래 파일로 제한
- Obsidian 변경 API는 `.md` 파일 경로와 700 KB 이하 내용만 허용

운영 모드에서는 HTTPS `APP_ORIGIN`, OAuth Client ID/Secret 및 `GITHUB_TOKEN`이 없으면 서버가 시작되지 않습니다. OAuth 세션 쿠키는 운영 HTTPS에서 `Secure`로 설정됩니다. 요청 출처·Host 검증, CSRF 방어, API 캐시 방지 및 보안 응답 헤더도 서버에서 적용합니다.

## 테스트

```bash
npm test
```

테스트는 `node --test`로 실행되며 OAuth/GitHub API 응답은 테스트에서 모의 처리합니다. 외부 GitHub 계정이나 운영 토큰을 사용하지 않습니다.

## 배포

GitHub Pages 주소는 정적 UI 미리보기용입니다. Express API 라우트는 Pages에서 실행되지 않으므로 OAuth 로그인과 서버 기능을 사용하려면 Node.js 웹 서비스로 배포해야 합니다. 운영 환경 변수, OAuth callback, 토큰 권한 및 시작 절차는 [DEPLOYMENT.md](DEPLOYMENT.md)를 참고하세요.
