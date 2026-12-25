# 메이플 모먼트 공개 서버 운영

## 최초 배포

이미 Render에 서버가 있다면 새로 만들지 않습니다. 새 환경에서만 [Render 배포 설정](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fgksrjsgml03-create%2Fmaple-moments)을 열고 Singapore, Free 웹 서비스 한 개를 확인합니다. 기본 주소는 Render에서 발급합니다.

- 첫 배포에는 비밀값이 필요 없습니다. /healthz의 status가 preview이면 소개 화면만 열리고 검색 요청은 503으로 거절됩니다.
- [넥슨 개발자 센터](https://openapi.nexon.com/ko/guide/prepare-in-advance/)에서 메이플스토리 서비스용 애플리케이션을 등록합니다. 공개 주소와 대표 이미지, 실제 서비스 설명을 준비합니다.
- 소개 예시 — 닉네임으로 캐릭터의 레벨, 경험치, 보스 전투력과 장비 변화를 날짜별로 비교하는 성장 기록 서비스입니다.
- 개발 환경은 Node.js와 PostgreSQL입니다. 검색 결과 캐시와 보스 장비 기록 보관이 이용 정책에 맞는지 공개 전에 확인합니다.

## 검색 활성화

1. [Neon](https://console.neon.tech/)에서 무료 PostgreSQL 프로젝트를 만들고 가능하면 Singapore를 선택합니다. Connect에서 SSL을 사용하는 연결 문자열을 복사합니다.
2. Render의 해당 서비스 → Environment → Edit에서 DATABASE_URL에 운영 DB 연결 문자열을, NEXON_API_KEY에 서비스 키를 각각 넣습니다. 로컬 .env, 개발 키, 관리자 비밀번호, 개인 캐시와 테스트 자료는 업로드하지 않습니다.
3. 두 항목을 함께 저장하고 배포합니다. /healthz가 ok인지 확인한 뒤 실제 닉네임으로 검색해 봅니다. 상태 확인만으로 넥슨 키의 유효성을 검증할 수 없습니다.
4. 문제가 생기면 서비스 키 환경 변수를 제거하고 다시 배포해 소개 화면으로 돌릴 수 있습니다. 로컬 관리자 서버는 공개하지 않습니다. 운영 사이트의 /admin은 별도 관리자 검증값과 운영 DB가 모두 설정된 경우에만 열립니다.

## 유지 관리

자동 배포를 꺼 두었습니다. 테스트와 공개 파일 검사를 거쳐 main에 올린 뒤 Manual Deploy → Deploy latest commit으로 갱신합니다. Render의 Usage와 Neon의 Storage를 정기적으로 확인합니다. [Render 무료 제한](https://render.com/docs/free)과 [Neon 한도](https://neon.com/pricing)는 변경될 수 있습니다.
