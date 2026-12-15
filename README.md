# SBJ DNX 내부 자료 포털

Express 기반 Node.js 포털로 옵시디안 문서를 조회하고 GitHub 저장소를 통해 Markdown을 저장·삭제합니다.

## 주요 기능

- GitHub OAuth로 소유자 계정만 로그인
- 로컬 옵시디안 Vault의 Markdown 파일 목록 및 내용 조회
- `my_token/` 아래의 비공개 Vault 읽기
- `snghee/Obsidian` 저장소의 Markdown 생성·수정·삭제
- 문서 그래프와 로컬 브라우저 편집기 제공

## 실행

```bash
npm ci
npm test
npm start
```

기본 주소는 `http://127.0.0.1:3000`입니다. 운영 환경 설정과 배포 절차는 [DEPLOYMENT.md](DEPLOYMENT.md)를 참고하세요.

GitHub Pages는 정적 HTML만 제공하므로 `/auth/github`과 `/api/*` 라우트를 실행할 수 없습니다. GitHub 로그인과 비공개 파일 기능은 Express 서버를 Node 호스팅에 배포해야 사용할 수 있습니다.