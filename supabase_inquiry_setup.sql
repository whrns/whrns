-- ============================================================================
-- 굿타임코리아(GOOD TIME KOREA) 문의 게시판 Supabase 설정 SQL
-- Supabase Dashboard > SQL Editor 에 전체 내용을 붙여넣고 Run 을 클릭하세요.
-- ============================================================================

-- 1. 비밀번호 암호화를 위한 pgcrypto 확장 활성화
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 2. 관리자 설정 테이블 (직접 REST API 조회 차단)
CREATE TABLE IF NOT EXISTS public.board_config (
    key TEXT PRIMARY KEY,
    value_hash TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.board_config ENABLE ROW LEVEL SECURITY;

-- 기본 관리자 비밀번호: 'admin1234'
-- ※ 보안을 위해 아래 'admin1234' 를 원하는 비밀번호로 변경한 뒤 실행하거나,
--   실행 후 게시판 우측 상단 [관리자 로그인] > 비밀번호 변경 기능을 이용해 주세요.
INSERT INTO public.board_config (key, value_hash)
VALUES (
    'admin_password',
    extensions.crypt('admin1234', extensions.gen_salt('bf'))
)
ON CONFLICT (key) DO NOTHING;

-- 3. 문의 게시글 테이블 (직접 REST API 조회/수정 차단 -> RPC 함수로만 안전하게 접근)
CREATE TABLE IF NOT EXISTS public.inquiries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    category TEXT NOT NULL DEFAULT '일반 문의',
    title TEXT NOT NULL,
    author_name TEXT NOT NULL,
    contact TEXT,
    content TEXT NOT NULL,
    is_secret BOOLEAN NOT NULL DEFAULT FALSE,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'answered')),
    admin_reply TEXT,
    replied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON public.inquiries (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inquiries_category ON public.inquiries (category);

-- 4. 내부 헬퍼: 작성자 이름 마스킹 (예: 홍길동 -> 홍*동, 김철 -> 김*)
CREATE OR REPLACE FUNCTION public._mask_author(p_name TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_trimmed TEXT := TRIM(COALESCE(p_name, ''));
    v_len INT := CHAR_LENGTH(v_trimmed);
BEGIN
    IF v_len <= 1 THEN
        RETURN v_trimmed;
    ELSIF v_len = 2 THEN
        RETURN LEFT(v_trimmed, 1) || '*';
    ELSE
        RETURN LEFT(v_trimmed, 1) || REPEAT('*', v_len - 2) || RIGHT(v_trimmed, 1);
    END IF;
END;
$$;

-- 5. 내부 헬퍼: 관리자 비밀번호 검증
CREATE OR REPLACE FUNCTION public._is_admin(p_admin_password TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_hash TEXT;
BEGIN
    IF p_admin_password IS NULL OR LENGTH(p_admin_password) = 0 THEN
        RETURN FALSE;
    END IF;

    SELECT value_hash INTO v_hash
    FROM public.board_config
    WHERE key = 'admin_password';

    IF v_hash IS NULL THEN
        RETURN FALSE;
    END IF;

    RETURN extensions.crypt(p_admin_password, v_hash) = v_hash;
END;
$$;

-- 6. 게시글 목록 조회 RPC (비밀글 본문·연락처·비밀번호는 절대 반환하지 않음)
CREATE OR REPLACE FUNCTION public.get_inquiries_list(
    p_page INT DEFAULT 1,
    p_limit INT DEFAULT 10,
    p_category TEXT DEFAULT NULL,
    p_search TEXT DEFAULT NULL
)
RETURNS TABLE (
    id BIGINT,
    category TEXT,
    title TEXT,
    author_masked TEXT,
    is_secret BOOLEAN,
    status TEXT,
    created_at TIMESTAMPTZ,
    total_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_page INT := GREATEST(COALESCE(p_page, 1), 1);
    v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50);
    v_offset INT := (v_page - 1) * v_limit;
    v_category TEXT := NULLIF(TRIM(COALESCE(p_category, '')), '');
    v_search TEXT := NULLIF(TRIM(COALESCE(p_search, '')), '');
BEGIN
    RETURN QUERY
    SELECT
        i.id,
        i.category,
        i.title,
        public._mask_author(i.author_name) AS author_masked,
        i.is_secret,
        i.status,
        i.created_at,
        COUNT(*) OVER() AS total_count
    FROM public.inquiries i
    WHERE (v_category IS NULL OR v_category = '전체' OR i.category = v_category)
      AND (
          v_search IS NULL
          OR i.title ILIKE '%' || v_search || '%'
          OR i.category ILIKE '%' || v_search || '%'
      )
    ORDER BY i.id DESC
    LIMIT v_limit
    OFFSET v_offset;
END;
$$;

-- 7. 게시글 상세 조회 RPC (비밀글은 작성자 비밀번호 또는 관리자 비밀번호 필요)
CREATE OR REPLACE FUNCTION public.get_inquiry_detail(
    p_id BIGINT,
    p_password TEXT DEFAULT NULL,
    p_admin_password TEXT DEFAULT NULL
)
RETURNS TABLE (
    id BIGINT,
    category TEXT,
    title TEXT,
    author_name TEXT,
    contact TEXT,
    content TEXT,
    is_secret BOOLEAN,
    status TEXT,
    admin_reply TEXT,
    replied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_row public.inquiries%ROWTYPE;
    v_is_admin BOOLEAN;
    v_is_author BOOLEAN;
BEGIN
    SELECT * INTO v_row
    FROM public.inquiries
    WHERE public.inquiries.id = p_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND';
    END IF;

    v_is_admin := public._is_admin(p_admin_password);
    v_is_author := (
        p_password IS NOT NULL
        AND LENGTH(p_password) > 0
        AND extensions.crypt(p_password, v_row.password_hash) = v_row.password_hash
    );

    IF v_row.is_secret AND NOT v_is_admin AND NOT v_is_author THEN
        RAISE EXCEPTION 'INVALID_PASSWORD';
    END IF;

    RETURN QUERY
    SELECT
        v_row.id,
        v_row.category,
        v_row.title,
        CASE WHEN (v_is_admin OR v_is_author) THEN v_row.author_name ELSE public._mask_author(v_row.author_name) END,
        CASE WHEN (v_is_admin OR v_is_author) THEN v_row.contact ELSE NULL END,
        v_row.content,
        v_row.is_secret,
        v_row.status,
        v_row.admin_reply,
        v_row.replied_at,
        v_row.created_at;
END;
$$;

-- 8. 문의글 작성 RPC
CREATE OR REPLACE FUNCTION public.create_inquiry(
    p_category TEXT,
    p_title TEXT,
    p_author_name TEXT,
    p_contact TEXT,
    p_content TEXT,
    p_is_secret BOOLEAN,
    p_password TEXT
)
RETURNS TABLE (
    id BIGINT,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_category TEXT := COALESCE(NULLIF(TRIM(p_category), ''), '일반 문의');
    v_title TEXT := TRIM(COALESCE(p_title, ''));
    v_author TEXT := TRIM(COALESCE(p_author_name, ''));
    v_contact TEXT := NULLIF(TRIM(COALESCE(p_contact, '')), '');
    v_content TEXT := TRIM(COALESCE(p_content, ''));
    v_password TEXT := COALESCE(p_password, '');
BEGIN
    IF CHAR_LENGTH(v_title) < 2 OR CHAR_LENGTH(v_title) > 150 THEN
        RAISE EXCEPTION 'INVALID_TITLE';
    END IF;
    IF CHAR_LENGTH(v_author) < 1 OR CHAR_LENGTH(v_author) > 50 THEN
        RAISE EXCEPTION 'INVALID_AUTHOR';
    END IF;
    IF CHAR_LENGTH(v_content) < 5 OR CHAR_LENGTH(v_content) > 4000 THEN
        RAISE EXCEPTION 'INVALID_CONTENT';
    END IF;
    IF CHAR_LENGTH(v_password) < 4 OR CHAR_LENGTH(v_password) > 50 THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_FORMAT';
    END IF;

    RETURN QUERY
    INSERT INTO public.inquiries (
        category, title, author_name, contact, content, is_secret, password_hash
    )
    VALUES (
        v_category,
        v_title,
        v_author,
        v_contact,
        v_content,
        COALESCE(p_is_secret, FALSE),
        extensions.crypt(v_password, extensions.gen_salt('bf'))
    )
    RETURNING public.inquiries.id, public.inquiries.created_at;
END;
$$;

-- 9. 문의글 삭제 RPC (작성자 비밀번호 또는 관리자 비밀번호로 삭제)
CREATE OR REPLACE FUNCTION public.delete_inquiry(
    p_id BIGINT,
    p_password TEXT DEFAULT NULL,
    p_admin_password TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_row public.inquiries%ROWTYPE;
    v_is_admin BOOLEAN;
    v_is_author BOOLEAN;
BEGIN
    SELECT * INTO v_row
    FROM public.inquiries
    WHERE public.inquiries.id = p_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND';
    END IF;

    v_is_admin := public._is_admin(p_admin_password);
    v_is_author := (
        p_password IS NOT NULL
        AND LENGTH(p_password) > 0
        AND extensions.crypt(p_password, v_row.password_hash) = v_row.password_hash
    );

    IF NOT v_is_admin AND NOT v_is_author THEN
        RAISE EXCEPTION 'INVALID_PASSWORD';
    END IF;

    DELETE FROM public.inquiries WHERE public.inquiries.id = p_id;
    RETURN TRUE;
END;
$$;

-- 10. 관리자 비밀번호 확인 RPC
CREATE OR REPLACE FUNCTION public.verify_admin_password(p_admin_password TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
    RETURN public._is_admin(p_admin_password);
END;
$$;

-- 11. 관리자 답변 저장/수정 RPC
CREATE OR REPLACE FUNCTION public.save_admin_reply(
    p_id BIGINT,
    p_admin_password TEXT,
    p_admin_reply TEXT
)
RETURNS TABLE (
    status TEXT,
    admin_reply TEXT,
    replied_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_reply TEXT := TRIM(COALESCE(p_admin_reply, ''));
    v_status TEXT;
    v_saved_reply TEXT;
    v_replied_at TIMESTAMPTZ;
BEGIN
    IF NOT public._is_admin(p_admin_password) THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;

    IF LENGTH(v_reply) = 0 THEN
        UPDATE public.inquiries
        SET admin_reply = NULL,
            status = 'waiting',
            replied_at = NULL
        WHERE public.inquiries.id = p_id
        RETURNING public.inquiries.status, public.inquiries.admin_reply, public.inquiries.replied_at
        INTO v_status, v_saved_reply, v_replied_at;
    ELSE
        UPDATE public.inquiries
        SET admin_reply = v_reply,
            status = 'answered',
            replied_at = NOW()
        WHERE public.inquiries.id = p_id
        RETURNING public.inquiries.status, public.inquiries.admin_reply, public.inquiries.replied_at
        INTO v_status, v_saved_reply, v_replied_at;
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND';
    END IF;

    RETURN QUERY SELECT v_status, v_saved_reply, v_replied_at;
END;
$$;

-- 12. 관리자 비밀번호 변경 RPC
CREATE OR REPLACE FUNCTION public.change_admin_password(
    p_current_password TEXT,
    p_new_password TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
    IF NOT public._is_admin(p_current_password) THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;

    IF p_new_password IS NULL OR CHAR_LENGTH(TRIM(p_new_password)) < 4 THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_FORMAT';
    END IF;

    UPDATE public.board_config
    SET value_hash = extensions.crypt(TRIM(p_new_password), extensions.gen_salt('bf')),
        updated_at = NOW()
    WHERE key = 'admin_password';

    RETURN TRUE;
END;
$$;

-- 13. 권한 설정 (비로그인 방문자 anon 은 지정된 RPC만 실행 가능)
REVOKE ALL ON FUNCTION public._mask_author(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._is_admin(TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_inquiries_list(INT, INT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_inquiry_detail(BIGINT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_inquiry(TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_inquiry(BIGINT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_admin_password(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_admin_reply(BIGINT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_admin_password(TEXT, TEXT) TO anon, authenticated;

-- 14. 초기 안내용 샘플 게시글 (테이블이 비어 있을 때만 2건 추가)
INSERT INTO public.inquiries (category, title, author_name, contact, content, is_secret, password_hash, status, admin_reply, replied_at)
SELECT
    '공항 픽업/샌딩',
    '인천공항 입국 시 미팅 장소 및 대기 시간 안내 문의',
    '김민수',
    NULL,
    '인천공항 제1터미널 입국 예정인데, 항공편이 지연되더라도 기사님이 대기해 주시나요? 그리고 미팅 장소는 어디인가요?',
    FALSE,
    extensions.crypt('1234', extensions.gen_salt('bf')),
    'answered',
    '안녕하세요, 굿타임코리아입니다. 항공편 도착 정보를 사전에 공유해 주시면 실시간 운항 현황을 확인하여 연착 시에도 추가 요금 없이 대기해 드립니다. 입국장 출구 앞 고객명 피켓 미팅 또는 지정 게이트 픽업으로 진행되며, 예약 확정 시 담당 기사님 연락처를 안내해 드립니다.',
    NOW()
WHERE NOT EXISTS (SELECT 1 FROM public.inquiries);

INSERT INTO public.inquiries (category, title, author_name, contact, content, is_secret, password_hash, status, admin_reply, replied_at)
SELECT
    '차량/예약',
    '카니발 하이리무진 유아용 카시트 추가 가능 여부',
    '이서연',
    NULL,
    '가족 여행으로 카니발 하이리무진을 예약하려고 합니다. 3세 유아용 카시트 1개 사전 장착이 가능한가요?',
    FALSE,
    extensions.crypt('1234', extensions.gen_salt('bf')),
    'answered',
    '안녕하세요, 굿타임코리아입니다. 네, 유아용/주니어용 카시트 장착이 가능합니다. 서비스 신청서 작성 시 요청사항에 아이 연령(개월 수)과 필요 수량을 기재해 주시면 탑승 전 미리 안전하게 설치해 드립니다.',
    NOW()
WHERE (SELECT COUNT(*) FROM public.inquiries) = 1;
