/**
 * 굿타임코리아(GOOD TIME KOREA) 문의 게시판 모듈
 * - Supabase RPC(SECURITY DEFINER) 기반 안전한 Q&A 게시판 (비밀글·관리자 답변·삭제 지원)
 * - Supabase 키 미입력 시 자동으로 로컬 데모 모드로 동작하여 화면 및 흐름을 미리 테스트할 수 있습니다.
 */
(function () {
    'use strict';

    // =========================================================================
    // [설정] 아래 두 값에 Supabase Project URL 과 anon public key 를 입력하세요.
    // Supabase Dashboard > Project Settings > API 에서 확인할 수 있습니다.
    // =========================================================================
    const SUPABASE_CONFIG = {
        url: 'https://owrzdnqjitlbsdmzptkr.supabase.co',
        anonKey: 'sb_publishable_qRVBVoaz7Cl8si_yyn60Og_kDofXhlQ'
    };

    const PAGE_SIZE = 10;
    const ADMIN_SESSION_KEY = 'gtk_board_admin_pw';
    const DEMO_STORAGE_KEY = 'gtk_inquiry_demo_posts';
    const DEMO_ADMIN_PW_KEY = 'gtk_inquiry_demo_admin_pw';

    const state = {
        page: 1,
        category: '전체',
        search: '',
        totalCount: 0,
        currentPostId: null,
        currentAuthorPassword: null,
        isDemoMode: false,
        client: null
    };

    // -------------------------------------------------------------------------
    // 유틸리티
    // -------------------------------------------------------------------------
    const isConfigured = () => {
        return (
            SUPABASE_CONFIG.url &&
            SUPABASE_CONFIG.anonKey &&
            !SUPABASE_CONFIG.url.includes('YOUR_PROJECT_ID') &&
            !SUPABASE_CONFIG.anonKey.includes('YOUR_SUPABASE_ANON_KEY')
        );
    };

    const escapeHtml = (str) => {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    const formatDate = (isoStr, includeTime = false) => {
        if (!isoStr) return '';
        const d = new Date(isoStr);
        if (Number.isNaN(d.getTime())) return '';
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        if (!includeTime) return `${yyyy}.${mm}.${dd}`;
        const hh = String(d.getHours()).padStart(2, '0');
        const min = String(d.getMinutes()).padStart(2, '0');
        return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
    };

    const maskAuthor = (name) => {
        const t = String(name || '').trim();
        if (t.length <= 1) return t;
        if (t.length === 2) return t[0] + '*';
        return t[0] + '*'.repeat(t.length - 2) + t[t.length - 1];
    };

    const getAdminPw = () => {
        try {
            return sessionStorage.getItem(ADMIN_SESSION_KEY) || '';
        } catch {
            return '';
        }
    };

    const setAdminPw = (pw) => {
        try {
            if (pw) sessionStorage.setItem(ADMIN_SESSION_KEY, pw);
            else sessionStorage.removeItem(ADMIN_SESSION_KEY);
        } catch {
            // ignore storage restrictions
        }
    };

    const showToast = (message, type = 'info') => {
        const toast = document.getElementById('board-toast');
        if (!toast) return;
        const colors = {
            success: 'bg-emerald-600 text-white',
            error: 'bg-red-600 text-white',
            info: 'bg-slate-900 text-white'
        };
        toast.className = `fixed bottom-6 left-1/2 -translate-x-1/2 z-[3000] px-5 py-3 rounded-xl shadow-xl text-sm font-semibold transition-all duration-300 ${colors[type] || colors.info}`;
        toast.textContent = message;
        toast.classList.remove('hidden', 'opacity-0');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => {
            toast.classList.add('opacity-0');
            setTimeout(() => toast.classList.add('hidden'), 300);
        }, 3000);
    };

    const mapRpcError = (err) => {
        const msg = (err && (err.message || err.details || err.hint)) || '';
        if (msg.includes('INVALID_PASSWORD')) return '비밀번호가 일치하지 않습니다.';
        if (msg.includes('UNAUTHORIZED')) return '관리자 인증이 필요합니다.';
        if (msg.includes('NOT_FOUND')) return '해당 게시글을 찾을 수 없습니다.';
        if (msg.includes('INVALID_TITLE')) return '제목은 2자 이상 150자 이하로 입력해 주세요.';
        if (msg.includes('INVALID_AUTHOR')) return '작성자 이름을 입력해 주세요.';
        if (msg.includes('INVALID_CONTENT')) return '문의 내용은 5자 이상 입력해 주세요.';
        if (msg.includes('INVALID_PASSWORD_FORMAT')) return '비밀번호는 4자 이상 입력해 주세요.';
        return '요청을 처리하는 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
    };

    // -------------------------------------------------------------------------
    // 로컬 데모 저장소 (Supabase 미설정 시 자동 활성화)
    // -------------------------------------------------------------------------
    const demoStore = {
        init() {
            if (!localStorage.getItem(DEMO_ADMIN_PW_KEY)) {
                localStorage.setItem(DEMO_ADMIN_PW_KEY, 'admin1234');
            }
            if (!localStorage.getItem(DEMO_STORAGE_KEY)) {
                const now = Date.now();
                const seed = [
                    {
                        id: 2,
                        category: '차량/예약',
                        title: '카니발 하이리무진 유아용 카시트 추가 가능 여부',
                        author_name: '이서연',
                        contact: '',
                        content: '가족 여행으로 카니발 하이리무진을 예약하려고 합니다. 3세 유아용 카시트 1개 사전 장착이 가능한가요?',
                        is_secret: false,
                        password: '1234',
                        status: 'answered',
                        admin_reply: '안녕하세요, 굿타임코리아입니다. 네, 유아용/주니어용 카시트 장착이 가능합니다. 서비스 신청서 작성 시 요청사항에 아이 연령(개월 수)과 필요 수량을 기재해 주시면 탑승 전 미리 안전하게 설치해 드립니다.',
                        replied_at: new Date(now - 3600 * 1000 * 18).toISOString(),
                        created_at: new Date(now - 3600 * 1000 * 24).toISOString()
                    },
                    {
                        id: 1,
                        category: '공항 픽업/샌딩',
                        title: '인천공항 입국 시 미팅 장소 및 대기 시간 안내 문의',
                        author_name: '김민수',
                        contact: '',
                        content: '인천공항 제1터미널 입국 예정인데, 항공편이 지연되더라도 기사님이 대기해 주시나요? 그리고 미팅 장소는 어디인가요?',
                        is_secret: false,
                        password: '1234',
                        status: 'answered',
                        admin_reply: '안녕하세요, 굿타임코리아입니다. 항공편 도착 정보를 사전에 공유해 주시면 실시간 운항 현황을 확인하여 연착 시에도 추가 요금 없이 대기해 드립니다. 입국장 출구 앞 고객명 피켓 미팅으로 진행되며, 예약 확정 시 담당 기사님 연락처를 안내해 드립니다.',
                        replied_at: new Date(now - 3600 * 1000 * 40).toISOString(),
                        created_at: new Date(now - 3600 * 1000 * 48).toISOString()
                    }
                ];
                localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seed));
            }
        },
        readAll() {
            this.init();
            try {
                return JSON.parse(localStorage.getItem(DEMO_STORAGE_KEY) || '[]');
            } catch {
                return [];
            }
        },
        writeAll(rows) {
            localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(rows));
        },
        getAdminPw() {
            this.init();
            return localStorage.getItem(DEMO_ADMIN_PW_KEY) || 'admin1234';
        }
    };

    // -------------------------------------------------------------------------
    // 데이터 API 추상화 (Supabase RPC / Demo Store)
    // -------------------------------------------------------------------------
    const api = {
        async list({ page, limit, category, search }) {
            if (state.isDemoMode) {
                let rows = demoStore.readAll();
                if (category && category !== '전체') {
                    rows = rows.filter((r) => r.category === category);
                }
                if (search) {
                    const q = search.toLowerCase();
                    rows = rows.filter(
                        (r) =>
                            r.title.toLowerCase().includes(q) ||
                            r.category.toLowerCase().includes(q)
                    );
                }
                rows.sort((a, b) => b.id - a.id);
                const total = rows.length;
                const start = (page - 1) * limit;
                return rows.slice(start, start + limit).map((r) => ({
                    id: r.id,
                    category: r.category,
                    title: r.title,
                    author_masked: maskAuthor(r.author_name),
                    is_secret: r.is_secret,
                    status: r.status,
                    created_at: r.created_at,
                    total_count: total
                }));
            }

            const { data, error } = await state.client.rpc('get_inquiries_list', {
                p_page: page,
                p_limit: limit,
                p_category: category === '전체' ? null : category,
                p_search: search || null
            });
            if (error) throw error;
            return data || [];
        },

        async detail(id, password, adminPassword) {
            if (state.isDemoMode) {
                const rows = demoStore.readAll();
                const row = rows.find((r) => r.id === Number(id));
                if (!row) throw new Error('NOT_FOUND');
                const isAdmin = Boolean(adminPassword && adminPassword === demoStore.getAdminPw());
                const isAuthor = Boolean(password && password === row.password);
                if (row.is_secret && !isAdmin && !isAuthor) {
                    throw new Error('INVALID_PASSWORD');
                }
                return {
                    id: row.id,
                    category: row.category,
                    title: row.title,
                    author_name: isAdmin || isAuthor ? row.author_name : maskAuthor(row.author_name),
                    contact: isAdmin || isAuthor ? row.contact : null,
                    content: row.content,
                    is_secret: row.is_secret,
                    status: row.status,
                    admin_reply: row.admin_reply,
                    replied_at: row.replied_at,
                    created_at: row.created_at
                };
            }

            const { data, error } = await state.client.rpc('get_inquiry_detail', {
                p_id: Number(id),
                p_password: password || null,
                p_admin_password: adminPassword || null
            });
            if (error) throw error;
            if (!data || data.length === 0) throw new Error('NOT_FOUND');
            return data[0];
        },

        async create(payload) {
            if (state.isDemoMode) {
                const title = payload.title.trim();
                const author = payload.author_name.trim();
                const content = payload.content.trim();
                if (title.length < 2) throw new Error('INVALID_TITLE');
                if (author.length < 1) throw new Error('INVALID_AUTHOR');
                if (content.length < 5) throw new Error('INVALID_CONTENT');
                if (!payload.password || payload.password.length < 4) throw new Error('INVALID_PASSWORD_FORMAT');

                const rows = demoStore.readAll();
                const nextId = rows.reduce((max, r) => Math.max(max, r.id), 0) + 1;
                const newRow = {
                    id: nextId,
                    category: payload.category || '일반 문의',
                    title,
                    author_name: author,
                    contact: payload.contact ? payload.contact.trim() : '',
                    content,
                    is_secret: Boolean(payload.is_secret),
                    password: payload.password,
                    status: 'waiting',
                    admin_reply: null,
                    replied_at: null,
                    created_at: new Date().toISOString()
                };
                rows.push(newRow);
                demoStore.writeAll(rows);
                return { id: newRow.id, created_at: newRow.created_at };
            }

            const { data, error } = await state.client.rpc('create_inquiry', {
                p_category: payload.category,
                p_title: payload.title,
                p_author_name: payload.author_name,
                p_contact: payload.contact || null,
                p_content: payload.content,
                p_is_secret: Boolean(payload.is_secret),
                p_password: payload.password
            });
            if (error) throw error;
            return data && data[0];
        },

        async remove(id, password, adminPassword) {
            if (state.isDemoMode) {
                const rows = demoStore.readAll();
                const idx = rows.findIndex((r) => r.id === Number(id));
                if (idx === -1) throw new Error('NOT_FOUND');
                const isAdmin = Boolean(adminPassword && adminPassword === demoStore.getAdminPw());
                const isAuthor = Boolean(password && password === rows[idx].password);
                if (!isAdmin && !isAuthor) throw new Error('INVALID_PASSWORD');
                rows.splice(idx, 1);
                demoStore.writeAll(rows);
                return true;
            }

            const { data, error } = await state.client.rpc('delete_inquiry', {
                p_id: Number(id),
                p_password: password || null,
                p_admin_password: adminPassword || null
            });
            if (error) throw error;
            return data;
        },

        async verifyAdmin(adminPassword) {
            if (state.isDemoMode) {
                return adminPassword === demoStore.getAdminPw();
            }
            const { data, error } = await state.client.rpc('verify_admin_password', {
                p_admin_password: adminPassword
            });
            if (error) throw error;
            return Boolean(data);
        },

        async saveReply(id, adminPassword, replyText) {
            if (state.isDemoMode) {
                if (adminPassword !== demoStore.getAdminPw()) throw new Error('UNAUTHORIZED');
                const rows = demoStore.readAll();
                const row = rows.find((r) => r.id === Number(id));
                if (!row) throw new Error('NOT_FOUND');
                const trimmed = (replyText || '').trim();
                row.admin_reply = trimmed || null;
                row.status = trimmed ? 'answered' : 'waiting';
                row.replied_at = trimmed ? new Date().toISOString() : null;
                demoStore.writeAll(rows);
                return { status: row.status, admin_reply: row.admin_reply, replied_at: row.replied_at };
            }

            const { data, error } = await state.client.rpc('save_admin_reply', {
                p_id: Number(id),
                p_admin_password: adminPassword,
                p_admin_reply: replyText
            });
            if (error) throw error;
            return data && data[0];
        },

        async changeAdminPassword(currentPassword, newPassword) {
            if (state.isDemoMode) {
                if (currentPassword !== demoStore.getAdminPw()) throw new Error('UNAUTHORIZED');
                if (!newPassword || newPassword.trim().length < 4) throw new Error('INVALID_PASSWORD_FORMAT');
                localStorage.setItem(DEMO_ADMIN_PW_KEY, newPassword.trim());
                return true;
            }

            const { data, error } = await state.client.rpc('change_admin_password', {
                p_current_password: currentPassword,
                p_new_password: newPassword
            });
            if (error) throw error;
            return Boolean(data);
        }
    };

    // -------------------------------------------------------------------------
    // 모달 제어 헬퍼
    // -------------------------------------------------------------------------
    const openModal = (id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('hidden');
        document.body.classList.add('overflow-hidden');
    };

    const closeModal = (id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.add('hidden');
        const anyOpen = document.querySelectorAll('.board-modal:not(.hidden)').length > 0;
        if (!anyOpen) document.body.classList.remove('overflow-hidden');
    };

    // -------------------------------------------------------------------------
    // 렌더링 함수
    // -------------------------------------------------------------------------
    const getStatusBadge = (status) => {
        if (status === 'answered') {
            return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"><i class="fa-solid fa-check text-[10px]"></i>답변완료</span>';
        }
        return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200"><i class="fa-regular fa-clock text-[10px]"></i>답변대기</span>';
    };

    const renderList = (rows) => {
        const tbody = document.getElementById('inquiry-table-body');
        const mobileList = document.getElementById('inquiry-mobile-list');
        const emptyEl = document.getElementById('inquiry-empty');
        const totalEl = document.getElementById('inquiry-total-count');

        if (!tbody || !mobileList || !emptyEl) return;

        const total = rows.length > 0 ? Number(rows[0].total_count || rows.length) : 0;
        state.totalCount = total;
        if (totalEl) totalEl.textContent = String(total);

        if (rows.length === 0) {
            tbody.innerHTML = '';
            mobileList.innerHTML = '';
            emptyEl.classList.remove('hidden');
            renderPagination();
            return;
        }

        emptyEl.classList.add('hidden');

        tbody.innerHTML = rows
            .map((row) => {
                const lockHtml = row.is_secret
                    ? '<i class="fa-solid fa-lock text-slate-400 text-xs mr-1.5" title="비밀글"></i>'
                    : '';
                return `
                    <tr class="hover:bg-blue-50/40 transition-colors cursor-pointer border-b border-slate-100" data-post-id="${row.id}" data-is-secret="${row.is_secret}">
                        <td class="py-4 px-4 text-center text-sm text-slate-400 font-medium">${row.id}</td>
                        <td class="py-4 px-3 text-center">
                            <span class="inline-block px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 text-xs font-semibold whitespace-nowrap">${escapeHtml(row.category)}</span>
                        </td>
                        <td class="py-4 px-4">
                            <div class="flex items-center text-slate-800 font-semibold text-sm md:text-[15px] hover:text-blue-700">
                                ${lockHtml}
                                <span class="truncate max-w-[420px]">${escapeHtml(row.title)}</span>
                            </div>
                        </td>
                        <td class="py-4 px-3 text-center text-sm text-slate-600">${escapeHtml(row.author_masked)}</td>
                        <td class="py-4 px-3 text-center text-sm text-slate-400 font-eng">${formatDate(row.created_at)}</td>
                        <td class="py-4 px-4 text-center">${getStatusBadge(row.status)}</td>
                    </tr>
                `;
            })
            .join('');

        mobileList.innerHTML = rows
            .map((row) => {
                const lockHtml = row.is_secret
                    ? '<i class="fa-solid fa-lock text-slate-400 text-xs mr-1.5"></i>'
                    : '';
                return `
                    <div class="p-4 border-b border-slate-100 hover:bg-blue-50/30 transition-colors cursor-pointer" data-post-id="${row.id}" data-is-secret="${row.is_secret}">
                        <div class="flex items-center justify-between gap-2 mb-2">
                            <span class="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-xs font-semibold">${escapeHtml(row.category)}</span>
                            ${getStatusBadge(row.status)}
                        </div>
                        <div class="font-bold text-slate-800 text-[15px] mb-2 flex items-center">
                            ${lockHtml}
                            <span class="line-clamp-2">${escapeHtml(row.title)}</span>
                        </div>
                        <div class="flex items-center justify-between text-xs text-slate-400">
                            <span>작성자: ${escapeHtml(row.author_masked)}</span>
                            <span class="font-eng">${formatDate(row.created_at)}</span>
                        </div>
                    </div>
                `;
            })
            .join('');

        document.querySelectorAll('[data-post-id]').forEach((el) => {
            el.addEventListener('click', () => {
                const postId = Number(el.getAttribute('data-post-id'));
                const isSecret = el.getAttribute('data-is-secret') === 'true';
                handleOpenPost(postId, isSecret);
            });
        });

        renderPagination();
    };

    const renderPagination = () => {
        const container = document.getElementById('inquiry-pagination');
        if (!container) return;

        const totalPages = Math.max(1, Math.ceil(state.totalCount / PAGE_SIZE));
        if (totalPages <= 1 && state.totalCount === 0) {
            container.innerHTML = '';
            return;
        }

        const startPage = Math.max(1, state.page - 2);
        const endPage = Math.min(totalPages, startPage + 4);

        let html = `
            <button type="button" data-page="${Math.max(1, state.page - 1)}" ${state.page === 1 ? 'disabled' : ''}
                class="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none transition-colors">
                <i class="fa-solid fa-chevron-left text-xs"></i>
            </button>
        `;

        for (let p = startPage; p <= endPage; p++) {
            const active = p === state.page;
            html += `
                <button type="button" data-page="${p}"
                    class="w-9 h-9 rounded-lg text-sm font-bold transition-colors ${active ? 'bg-blue-600 text-white shadow-sm' : 'border border-slate-200 text-slate-600 hover:bg-slate-100'}">
                    ${p}
                </button>
            `;
        }

        html += `
            <button type="button" data-page="${Math.min(totalPages, state.page + 1)}" ${state.page === totalPages ? 'disabled' : ''}
                class="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none transition-colors">
                <i class="fa-solid fa-chevron-right text-xs"></i>
            </button>
        `;

        container.innerHTML = html;
        container.querySelectorAll('[data-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetPage = Number(btn.getAttribute('data-page'));
                if (targetPage && targetPage !== state.page) {
                    state.page = targetPage;
                    loadPosts();
                }
            });
        });
    };

    const updateAdminUI = () => {
        const isAdmin = Boolean(getAdminPw());
        const loginBtn = document.getElementById('btn-admin-login');
        const activeBadge = document.getElementById('admin-active-badge');
        if (loginBtn && activeBadge) {
            loginBtn.classList.toggle('hidden', isAdmin);
            activeBadge.classList.toggle('hidden', !isAdmin);
        }
    };

    // -------------------------------------------------------------------------
    // 주요 동작 핸들러
    // -------------------------------------------------------------------------
    const loadPosts = async () => {
        const loadingEl = document.getElementById('inquiry-loading');
        if (loadingEl) loadingEl.classList.remove('hidden');

        try {
            const rows = await api.list({
                page: state.page,
                limit: PAGE_SIZE,
                category: state.category,
                search: state.search
            });
            renderList(rows);
        } catch (err) {
            console.error('loadPosts error:', err);
            showToast(mapRpcError(err), 'error');
        } finally {
            if (loadingEl) loadingEl.classList.add('hidden');
        }
    };

    const handleOpenPost = async (postId, isSecret) => {
        const adminPw = getAdminPw();
        if (isSecret && !adminPw) {
            openPasswordModal('view', postId);
            return;
        }
        await fetchAndShowDetail(postId, null, adminPw);
    };

    const fetchAndShowDetail = async (postId, authorPw, adminPw) => {
        try {
            const post = await api.detail(postId, authorPw, adminPw);
            state.currentPostId = post.id;
            state.currentAuthorPassword = authorPw || null;

            document.getElementById('detail-category').textContent = post.category;
            document.getElementById('detail-status').innerHTML = getStatusBadge(post.status);
            document.getElementById('detail-secret-badge').classList.toggle('hidden', !post.is_secret);
            document.getElementById('detail-title').textContent = post.title;
            document.getElementById('detail-author').textContent = post.author_name;
            document.getElementById('detail-date').textContent = formatDate(post.created_at, true);

            const contactWrap = document.getElementById('detail-contact-wrap');
            const contactEl = document.getElementById('detail-contact');
            if (post.contact) {
                contactEl.textContent = post.contact;
                contactWrap.classList.remove('hidden');
            } else {
                contactWrap.classList.add('hidden');
            }

            document.getElementById('detail-content').textContent = post.content;

            // 관리자 답변 표시
            const replyBox = document.getElementById('detail-reply-box');
            const noReplyBox = document.getElementById('detail-no-reply');
            if (post.admin_reply) {
                document.getElementById('detail-reply-content').textContent = post.admin_reply;
                document.getElementById('detail-reply-date').textContent = post.replied_at
                    ? formatDate(post.replied_at, true)
                    : '';
                replyBox.classList.remove('hidden');
                noReplyBox.classList.add('hidden');
            } else {
                replyBox.classList.add('hidden');
                noReplyBox.classList.remove('hidden');
            }

            // 관리자 답변 입력 폼 (관리자 로그인 시 노출)
            const adminReplyForm = document.getElementById('admin-reply-form');
            const adminReplyInput = document.getElementById('admin-reply-input');
            if (getAdminPw()) {
                adminReplyInput.value = post.admin_reply || '';
                adminReplyForm.classList.remove('hidden');
            } else {
                adminReplyForm.classList.add('hidden');
            }

            closeModal('password-modal');
            openModal('detail-modal');
        } catch (err) {
            showToast(mapRpcError(err), 'error');
        }
    };

    const openPasswordModal = (mode, postId) => {
        const form = document.getElementById('password-modal-form');
        const input = document.getElementById('modal-password-input');
        const desc = document.getElementById('password-modal-desc');
        form.dataset.mode = mode;
        form.dataset.postId = String(postId);
        input.value = '';
        desc.textContent =
            mode === 'delete'
                ? '게시글을 삭제하려면 작성 시 입력한 비밀번호를 입력해 주세요.'
                : '비밀글입니다. 작성 시 입력한 비밀번호를 입력해 주세요.';
        openModal('password-modal');
        setTimeout(() => input.focus(), 50);
    };

    // -------------------------------------------------------------------------
    // 이벤트 바인딩 및 초기화
    // -------------------------------------------------------------------------
    document.addEventListener('DOMContentLoaded', () => {
        // 1. Supabase 클라이언트 또는 데모 모드 초기화
        if (isConfigured() && window.supabase && typeof window.supabase.createClient === 'function') {
            state.isDemoMode = false;
            state.client = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
        } else {
            state.isDemoMode = true;
            const demoBanner = document.getElementById('demo-mode-banner');
            if (demoBanner) demoBanner.classList.remove('hidden');
        }

        updateAdminUI();
        loadPosts();

        // 2. FAQ 아코디언
        document.querySelectorAll('.faq-toggle').forEach((btn) => {
            btn.addEventListener('click', () => {
                const item = btn.closest('.faq-item');
                const panel = item.querySelector('.faq-panel');
                const icon = btn.querySelector('.faq-icon');
                const isOpen = !panel.classList.contains('hidden');

                document.querySelectorAll('.faq-item').forEach((other) => {
                    other.querySelector('.faq-panel').classList.add('hidden');
                    other.querySelector('.faq-icon').classList.remove('rotate-180');
                });

                if (!isOpen) {
                    panel.classList.remove('hidden');
                    icon.classList.add('rotate-180');
                }
            });
        });

        // 3. 카테고리 탭 필터
        document.querySelectorAll('.category-tab').forEach((tab) => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.category-tab').forEach((t) => {
                    t.classList.remove('bg-blue-600', 'text-white', 'border-blue-600', 'shadow-sm');
                    t.classList.add('bg-white', 'text-slate-600', 'border-slate-200');
                });
                tab.classList.remove('bg-white', 'text-slate-600', 'border-slate-200');
                tab.classList.add('bg-blue-600', 'text-white', 'border-blue-600', 'shadow-sm');

                state.category = tab.getAttribute('data-category') || '전체';
                state.page = 1;
                loadPosts();
            });
        });

        // 4. 검색 폼
        const searchForm = document.getElementById('inquiry-search-form');
        if (searchForm) {
            searchForm.addEventListener('submit', (e) => {
                e.preventDefault();
                state.search = (document.getElementById('inquiry-search-input').value || '').trim();
                state.page = 1;
                loadPosts();
            });
        }

        // 5. 글쓰기 모달 열기/제출
        const btnWrite = document.getElementById('btn-open-write');
        if (btnWrite) {
            btnWrite.addEventListener('click', () => {
                document.getElementById('write-inquiry-form').reset();
                openModal('write-modal');
            });
        }

        const writeForm = document.getElementById('write-inquiry-form');
        if (writeForm) {
            writeForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const submitBtn = document.getElementById('btn-submit-inquiry');
                submitBtn.disabled = true;

                try {
                    await api.create({
                        category: document.getElementById('write-category').value,
                        author_name: document.getElementById('write-author').value,
                        contact: document.getElementById('write-contact').value,
                        title: document.getElementById('write-title').value,
                        content: document.getElementById('write-content').value,
                        password: document.getElementById('write-password').value,
                        is_secret: document.getElementById('write-secret').checked
                    });
                    closeModal('write-modal');
                    state.page = 1;
                    state.category = '전체';
                    state.search = '';
                    document.getElementById('inquiry-search-input').value = '';
                    await loadPosts();
                    showToast('문의글이 등록되었습니다.', 'success');
                } catch (err) {
                    showToast(mapRpcError(err), 'error');
                } finally {
                    submitBtn.disabled = false;
                }
            });
        }

        // 6. 비밀번호 확인 모달 (비밀글 열람 / 글 삭제)
        const pwForm = document.getElementById('password-modal-form');
        if (pwForm) {
            pwForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const mode = pwForm.dataset.mode;
                const postId = Number(pwForm.dataset.postId);
                const pw = document.getElementById('modal-password-input').value;

                if (mode === 'delete') {
                    try {
                        await api.remove(postId, pw, getAdminPw());
                        closeModal('password-modal');
                        closeModal('detail-modal');
                        await loadPosts();
                        showToast('게시글이 삭제되었습니다.', 'success');
                    } catch (err) {
                        showToast(mapRpcError(err), 'error');
                    }
                } else {
                    await fetchAndShowDetail(postId, pw, getAdminPw());
                }
            });
        }

        // 7. 상세 모달 내 삭제 버튼
        const btnDeletePost = document.getElementById('btn-delete-post');
        if (btnDeletePost) {
            btnDeletePost.addEventListener('click', async () => {
                const postId = state.currentPostId;
                if (!postId) return;

                const adminPw = getAdminPw();
                if (adminPw || state.currentAuthorPassword) {
                    if (!window.confirm('이 문의글을 정말 삭제하시겠습니까?')) return;
                    try {
                        await api.remove(postId, state.currentAuthorPassword, adminPw);
                        closeModal('detail-modal');
                        await loadPosts();
                        showToast('게시글이 삭제되었습니다.', 'success');
                    } catch (err) {
                        showToast(mapRpcError(err), 'error');
                    }
                } else {
                    openPasswordModal('delete', postId);
                }
            });
        }

        // 8. 관리자 답변 저장
        const replyForm = document.getElementById('admin-reply-form');
        if (replyForm) {
            replyForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const adminPw = getAdminPw();
                if (!adminPw || !state.currentPostId) return;

                const replyText = document.getElementById('admin-reply-input').value;
                try {
                    const updated = await api.saveReply(state.currentPostId, adminPw, replyText);
                    await fetchAndShowDetail(state.currentPostId, state.currentAuthorPassword, adminPw);
                    await loadPosts();
                    showToast(
                        updated && updated.status === 'answered'
                            ? '관리자 답변이 저장되었습니다.'
                            : '답변이 삭제되어 답변대기 상태로 변경되었습니다.',
                        'success'
                    );
                } catch (err) {
                    showToast(mapRpcError(err), 'error');
                }
            });
        }

        // 9. 관리자 로그인 / 로그아웃 / 비밀번호 변경
        const btnAdminLogin = document.getElementById('btn-admin-login');
        if (btnAdminLogin) {
            btnAdminLogin.addEventListener('click', () => {
                document.getElementById('admin-login-form').reset();
                openModal('admin-modal');
            });
        }

        const btnAdminLogout = document.getElementById('btn-admin-logout');
        if (btnAdminLogout) {
            btnAdminLogout.addEventListener('click', () => {
                setAdminPw('');
                updateAdminUI();
                closeModal('detail-modal');
                showToast('관리자 로그아웃 되었습니다.', 'info');
            });
        }

        const btnOpenAdminSettings = document.getElementById('btn-admin-settings');
        if (btnOpenAdminSettings) {
            btnOpenAdminSettings.addEventListener('click', () => {
                document.getElementById('admin-pw-change-form').reset();
                openModal('admin-pw-modal');
            });
        }

        const adminLoginForm = document.getElementById('admin-login-form');
        if (adminLoginForm) {
            adminLoginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const pw = document.getElementById('admin-password-input').value;
                try {
                    const ok = await api.verifyAdmin(pw);
                    if (!ok) {
                        showToast('관리자 비밀번호가 올바르지 않습니다.', 'error');
                        return;
                    }
                    setAdminPw(pw);
                    updateAdminUI();
                    closeModal('admin-modal');
                    showToast('관리자 모드로 로그인되었습니다.', 'success');
                } catch (err) {
                    showToast(mapRpcError(err), 'error');
                }
            });
        }

        const adminPwChangeForm = document.getElementById('admin-pw-change-form');
        if (adminPwChangeForm) {
            adminPwChangeForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const currentPw = getAdminPw();
                const newPw = document.getElementById('admin-new-password').value;
                const confirmPw = document.getElementById('admin-new-password-confirm').value;
                if (newPw !== confirmPw) {
                    showToast('새 비밀번호가 서로 일치하지 않습니다.', 'error');
                    return;
                }
                try {
                    await api.changeAdminPassword(currentPw, newPw);
                    setAdminPw(newPw.trim());
                    closeModal('admin-pw-modal');
                    showToast('관리자 비밀번호가 변경되었습니다.', 'success');
                } catch (err) {
                    showToast(mapRpcError(err), 'error');
                }
            });
        }

        // 10. 공통 모달 닫기 버튼 및 배경 클릭 닫기
        document.querySelectorAll('[data-close-modal]').forEach((btn) => {
            btn.addEventListener('click', () => {
                closeModal(btn.getAttribute('data-close-modal'));
            });
        });

        document.querySelectorAll('.board-modal').forEach((modal) => {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeModal(modal.id);
            });
        });
    });
})();
