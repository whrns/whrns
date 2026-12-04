# 굿타임코리아 문의 게시판(Supabase) 연결 가이드

깃허브 페이지(정적 웹사이트)에서 별도 서버 없이 **공개/비밀글·관리자 답변·검색·삭제**가 동작하는 문의 게시판을 연결하는 방법입니다.

> **참고:** Supabase 키를 입력하기 전에도 [inquiry.html](inquiry.html)을 열면 **로컬 데모 모드**로 모든 기능(글 작성, 비밀글, 관리자 답변, 삭제)을 바로 테스트해 볼 수 있습니다.

---

## 1단계. Supabase 무료 프로젝트 만들기
1. [Supabase](https://supabase.com) 에 접속해 로그인(GitHub 계정 로그인 가능)합니다.
2. **New project** 를 클릭합니다.
   - **Name**: `goodtimekorea-board` (원하는 이름)
   - **Database Password**: 안전한 비밀번호 입력 후 메모
   - **Region**: `Northeast Asia (Seoul)` 선택 권장
3. 프로젝트 생성이 완료될 때까지 약 1~2분 기다립니다.

---

## 2단계. 데이터베이스 테이블 및 보안 함수 생성
1. 왼쪽 메뉴에서 **SQL Editor** → **New query** 를 클릭합니다.
2. 현재 폴더의 [supabase_inquiry_setup.sql](supabase_inquiry_setup.sql) 파일 내용을 **전체 복사해서 붙여넣습니다**.
3. 우측 하단의 **Run** 버튼을 클릭합니다.
4. `Success. No rows returned` (또는 완료 메시지)가 표시되면 정상입니다.

> **보안 구조 안내:**
> 일반 방문자(`anon`)가 테이블을 직접 조회하지 못하도록 RLS가 잠겨 있으며, 지정된 RPC 함수를 통해서만 안전하게 접근합니다. 따라서 비밀글 본문, 작성자 연락처, 비밀번호 해시가 외부에 노출되지 않습니다.

---

## 3단계. 홈페이지(`js/inquiry-board.js`)에 키 연결하기
1. Supabase 왼쪽 메뉴 하단의 **Project Settings (톱니바퀴)** → **API** (또는 **Data API / API Keys**) 로 이동합니다.
2. 아래 두 값을 복사합니다:
   - **Project URL**: `https://xxxxxxxxxxxx.supabase.co` 형태
   - **anon public key** (Publishable key): `eyJ...` 로 시작하는 공개용 키 (`service_role` 비밀키는 절대 넣지 마세요!)
3. [js/inquiry-board.js](js/inquiry-board.js) 파일을 열고 상단의 `SUPABASE_CONFIG` 값을 수정합니다:

```javascript
const SUPABASE_CONFIG = {
    url: 'https://여기에_본인_프로젝트_URL.supabase.co',
    anonKey: '여기에_본인_anon_public_key'
};
```

---

## 4단계. GitHub에 업로드 & 관리자 비밀번호 변경
1. 수정된 파일들을 GitHub 리포지토리에 업로드(커밋 & 푸시)합니다.
   - 새로 추가된 파일: `inquiry.html`, `js/inquiry-board.js`, `supabase_inquiry_setup.sql`, `SUPABASE_INQUIRY_GUIDE.md`
   - 메뉴가 연결된 기존 파일: `index.html`, `pricing.html`, `car_info.html`, `tour_seoul.html`, `payment.html`, `apply.html`, `checkout.html`, `privacy.html`, `provision.html`, `refund.html`
   - *(참고: `supabase_inquiry_setup.sql` 과 이 가이드 파일은 참고용이므로 GitHub에 올려도 무방하며, 원치 않으면 제외하셔도 됩니다.)*
2. 배포된 홈페이지 상단 메뉴에서 **문의 게시판**으로 이동합니다.
3. 게시판 우측 상단 **[관리자]** 버튼을 클릭하고 초기 비밀번호 `admin1234` 로 로그인합니다.
4. 로그인 후 나타나는 **열쇠(🔑) 아이콘**을 눌러 관리자 비밀번호를 꼭 변경해 주세요.
