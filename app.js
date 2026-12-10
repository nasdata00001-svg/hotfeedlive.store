// HOTFEED LIVE Application Logic

let trendData = null;
let searchQuery = '';
let remainingSeconds = 3600;
let timerInterval = null;
let isRefreshing = false;
let searchAnalyticsTimer = null;
let lastRenderedPlatforms = 0;

function sanitizeAnalyticsParams(params = {}) {
  const clean = {};
  Object.entries(params).forEach(([key, val]) => {
    if (val === undefined || val === null || val === '') return;
    if (typeof val === 'number') {
      if (Number.isFinite(val)) clean[key] = val;
    } else if (typeof val === 'boolean') {
      clean[key] = val;
    } else {
      clean[key] = String(val).slice(0, 100);
    }
  });
  return clean;
}

function trackEvent(eventName, params = {}) {
  if (!eventName) return;
  const cleanParams = sanitizeAnalyticsParams(params);
  if (typeof window.trackAnalyticsEvent === 'function') {
    window.trackAnalyticsEvent(eventName, cleanParams);
    return;
  }
  window.__pendingAnalyticsEvents = window.__pendingAnalyticsEvents || [];
  if (window.__pendingAnalyticsEvents.length < 50) {
    window.__pendingAnalyticsEvents.push({ name: eventName, params: cleanParams });
  }
}

const timerDisplay = document.getElementById('timerDisplay');
const btnRefresh = document.getElementById('btnRefresh');
const btnRefreshText = document.getElementById('btnRefreshText');
const lastUpdatedText = document.getElementById('lastUpdatedText');
const totalPlatformsVal = document.getElementById('totalPlatformsVal');
const totalKeywordsVal = document.getElementById('totalKeywordsVal');
const trendsGrid = document.getElementById('trendsGrid');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const toast = document.getElementById('toast');
const toastIcon = document.getElementById('toastIcon');
const toastMsg = document.getElementById('toastMsg');

const IS_LOCAL_SERVER = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const ALERT_STORAGE_KEY = 'hotfeed_alert_keywords';
const LIKE_STORAGE_KEY = 'hotfeed_likes';
const LAST_NOTIFIED_KEY = 'hotfeed_last_notified_at';
const HIDE_ADS_STORAGE_KEY = 'hotfeed_hide_ads';

const btnAdFilter = document.getElementById('btnAdFilter');
const adFilterLabel = document.getElementById('adFilterLabel');
const adCountBadge = document.getElementById('adCountBadge');
const btnAlertToggle = document.getElementById('btnAlertToggle');

let hideSuspectedAds = localStorage.getItem(HIDE_ADS_STORAGE_KEY) === 'true';

const AD_STRONG_RE = /(?:광고|협찬|유료광고|할인|특가|세일|쿠폰|프로모션|사은품|무료증정|선착순|사전예약|사전등록|공동구매|공구|최저가|추천인|초대코드|리워드|앱테크|에어드랍|리딩방|급등주|카지노|바카라|토토|배팅|먹튀|분양|모델하우스|톡딜|쇼핑라이브|원데이딜|내돈내산|체험단)/i;
const AD_MEDIUM_WORDS = ['이벤트', '출시', '런칭', '신제품', '신상', '한정판', '굿즈', '콜라보', '오픈런', '팝업스토어', '토큰', '코인', '프레스티지', '해피밀', '당첨', '응모', '적립금', '캐시백', '브랜드', '기념', '포인트', '구독', '렌탈', '후기', '추천템', '신분', '안경', '스마트', '실버니아', '실바니안'];
const AD_MONEY_RE = /(?:\d+\s*(?:억|만원|원|%)|무료)/i;
const AD_NEWS_GUARD_RE = /(?:\[속보\]|속보|국회|경찰|검찰|구속|체포|사망|화재|폭발|법원|대법|탄핵|후보자|장관|정부|기준금리|금리|파업|수사|재판|의원|국정원|피격|대통령|지지율|방사선사|선고|징역|송치)/;

function isSuspectedAd(item, platformKey) {
  const text = `${item && item.keyword ? item.keyword : ''}`.trim();
  if (!text) return false;

  let score = 0;
  if (AD_STRONG_RE.test(text)) score += 2;

  const lower = text.toLowerCase();
  let medHits = 0;
  AD_MEDIUM_WORDS.forEach((w) => {
    if (lower.includes(w)) medHits += 1;
  });
  score += Math.min(2, medHits);

  if (medHits >= 1 && AD_MONEY_RE.test(text)) {
    score += 1;
  }

  if (platformKey === 'twitter' && text.startsWith('#')) {
    const isFandomBirthday = /(?:생일|축하|최애|데이$)/.test(text);
    if (!isFandomBirthday && medHits >= 1) {
      score += 1;
    }
  }

  if (AD_NEWS_GUARD_RE.test(text)) {
    score -= 2;
  }

  return score >= 2;
}
const alertCountBadge = document.getElementById('alertCountBadge');
const alertPanel = document.getElementById('alertPanel');
const btnEnablePush = document.getElementById('btnEnablePush');
const alertKeywordInput = document.getElementById('alertKeywordInput');
const btnAddAlert = document.getElementById('btnAddAlert');
const alertTags = document.getElementById('alertTags');

function readJsonStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') || fallback;
  } catch {
    return fallback;
  }
}

function getAlertKeywords() {
  const list = readJsonStorage(ALERT_STORAGE_KEY, []);
  return Array.isArray(list) ? list : [];
}

function getLikesMap() {
  const map = readJsonStorage(LIKE_STORAGE_KEY, {});
  return map && typeof map === 'object' ? map : {};
}

// Initialize
let pendingScrollPlatform = '';

document.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  const initialQuery = (urlParams.get('q') || '').trim();
  pendingScrollPlatform = (urlParams.get('platform') || '').trim();

  if (initialQuery) {
    searchInput.value = initialQuery;
    searchQuery = initialQuery.toLowerCase();
    updateSearchClearState();
  }

  setupAdFilter();
  setupAlertSystem();
  startCountdown();
  setupEventListeners();

  if (window.location.protocol === 'file:') {
    const s = document.createElement('script');
    s.src = 'trends_data.js';
    s.onload = () => {
      if (window.INITIAL_TRENDS) applyTrendData(window.INITIAL_TRENDS);
    };
    document.head.appendChild(s);
  } else {
    fetchTrends(false);
  }
});

function setupEventListeners() {
  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    updateSearchClearState();
    renderGrid();

    clearTimeout(searchAnalyticsTimer);
    if (searchQuery.length > 0) {
      const capturedQuery = searchQuery;
      searchAnalyticsTimer = setTimeout(() => {
        if (searchQuery === capturedQuery) {
          trackEvent('search', {
            search_term: capturedQuery,
            result_platforms: lastRenderedPlatforms,
          });
        }
      }, 800);
    }
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) {
      clearSearch();
    }
  });

  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', clearSearch);
  }

  btnRefresh.addEventListener('click', () => {
    triggerRefresh();
  });

  // Delegated click handler for action buttons and trend links
  trendsGrid.addEventListener('click', (e) => {
    const likeBtn = e.target.closest('.like-btn');
    if (likeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const keyword = likeBtn.dataset.keyword || '';
      const platform = likeBtn.dataset.platform || '';
      if (keyword) {
        toggleLike(keyword, platform, likeBtn);
      }
      return;
    }

    const topicLink = e.target.closest('.topic-btn');
    if (topicLink) {
      trackEvent('select_topic_detail', {
        keyword: topicLink.dataset.keyword || '',
        platform: topicLink.dataset.platform || '',
      });
      return;
    }

    const copyBtn = e.target.closest('.copy-btn');
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      const keyword = copyBtn.dataset.keyword || '';
      const platform = copyBtn.dataset.platform || '';
      if (keyword) {
        copyKeyword(keyword, platform);
      }
      return;
    }

    const trendLink = e.target.closest('.trend-item');
    if (trendLink) {
      const keyword = trendLink.dataset.keyword || '';
      const platform = trendLink.dataset.platform || '';
      const rankNum = Number(trendLink.dataset.rank);
      trackEvent('select_content', {
        content_type: 'trend_keyword',
        item_id: keyword,
        platform,
        rank: Number.isFinite(rankNum) ? rankNum : undefined,
      });

      // Normal left-click: show login-free embed media modal first instead of leaving immediately
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.button === 0) {
        e.preventDefault();
        openMediaPreviewModal({
          keyword,
          platform,
          rank: Number.isFinite(rankNum) ? rankNum : null,
          url: trendLink.href,
        });
      }
    }
  });

  setupMediaModal();

  const mediaGrid = document.querySelector('.media-grid');
  if (mediaGrid) {
    mediaGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.link-card');
      if (!card) return;
      const titleEl = card.querySelector('h4');
      trackEvent('select_media_hub', {
        media_name: titleEl ? titleEl.textContent.trim() : '',
        link_url: card.href,
      });
    });
  }

  setupTranslation();
}

function clearSearch() {
  searchInput.value = '';
  searchQuery = '';
  updateSearchClearState();
  renderGrid();
  searchInput.focus();
}

function updateSearchClearState() {
  if (!clearSearchBtn) return;
  if (searchInput.value.trim().length > 0) {
    clearSearchBtn.classList.add('visible');
  } else {
    clearSearchBtn.classList.remove('visible');
  }
}

function getActiveGoogTransLang() {
  const match = document.cookie.match(/(?:^|;\s*)googtrans=([^;]+)/);
  if (!match) return 'ko';
  const parts = decodeURIComponent(match[1]).split('/');
  return parts.length >= 3 && parts[2] ? parts[2] : 'ko';
}

let googleTranslateLoadPromise = null;

function loadGoogleTranslate() {
  if (document.querySelector('.goog-te-combo')) {
    return Promise.resolve(true);
  }
  if (googleTranslateLoadPromise) {
    return googleTranslateLoadPromise;
  }

  googleTranslateLoadPromise = new Promise((resolve) => {
    const waitForCombo = (tries = 0) => {
      if (document.querySelector('.goog-te-combo')) {
        resolve(true);
        return;
      }
      if (tries > 80) {
        resolve(false);
        return;
      }
      setTimeout(() => waitForCombo(tries + 1), 50);
    };

    const existing = document.querySelector('script[src*="translate_a/element.js"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
      s.async = true;
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    }
    waitForCombo();
  });
  return googleTranslateLoadPromise;
}

function setupTranslation() {
  const langBtn = document.getElementById('langBtn');
  const langDropdown = document.getElementById('langDropdown');
  const currentLangLabel = document.getElementById('currentLangLabel');
  const extTranslateLink = document.getElementById('extTranslateLink');
  const options = document.querySelectorAll('.lang-option');

  if (!langBtn || !langDropdown) return;

  const setExpanded = (expanded) => {
    langBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    langDropdown.classList.toggle('open', expanded);
  };

  langBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    loadGoogleTranslate();
    setExpanded(!langDropdown.classList.contains('open'));
  });

  document.addEventListener('click', (e) => {
    if (!langDropdown.contains(e.target) && !langBtn.contains(e.target)) {
      setExpanded(false);
    }
  });

  // Restore active state and lazy-load Google Translate only when non-Korean is active
  const activeLang = getActiveGoogTransLang();
  if (activeLang !== 'ko') {
    loadGoogleTranslate();
  }
  const activeOption = Array.from(options).find((o) => o.dataset.lang === activeLang);
  if (activeOption) {
    options.forEach((o) => o.classList.remove('active'));
    activeOption.classList.add('active');
    currentLangLabel.textContent = activeOption.dataset.name;
  }

  const updateExternalLink = (targetLang) => {
    const safeTarget = targetLang && targetLang !== 'ko' ? targetLang : 'en';
    const pageUrl = encodeURIComponent(window.location.href);
    extTranslateLink.href = `https://translate.google.com/translate?sl=ko&tl=${encodeURIComponent(safeTarget)}&u=${pageUrl}`;
  };

  updateExternalLink(activeLang);

  options.forEach((opt) => {
    opt.addEventListener('click', () => {
      const targetLang = opt.dataset.lang;
      const langName = opt.dataset.name;

      options.forEach((o) => o.classList.remove('active'));
      opt.classList.add('active');
      currentLangLabel.textContent = langName;
      setExpanded(false);

      updateExternalLink(targetLang);
      trackEvent('change_language', {
        language: targetLang,
        language_name: langName,
      });
      translatePageTo(targetLang);
      showToast(`🌐 ${langName} 번역이 적용되었습니다.`, '🌐');
    });
  });
}

function clearGoogTransCookies() {
  const expire = 'expires=Thu, 01 Jan 1970 00:00:00 UTC; Max-Age=0;';
  const paths = Array.from(new Set(['/', window.location.pathname || '/']));
  const host = window.location.hostname;
  const domains = [null];

  if (host) {
    const parts = host.split('.');
    for (let i = 0; i < parts.length; i++) {
      const sub = parts.slice(i).join('.');
      if (sub.includes('.') || i === 0) {
        domains.push(sub, `.${sub}`);
      }
    }
  }

  paths.forEach((p) => {
    domains.forEach((d) => {
      const domainAttr = d ? ` domain=${d};` : '';
      document.cookie = `googtrans=; ${expire} path=${p};${domainAttr}`;
    });
  });
}

function resetGoogleTranslateToOriginal() {
  try {
    const frames = document.querySelectorAll('iframe.goog-te-banner-frame, iframe.VIpgJd-ZVi9od-ORHb-OEVmcd');
    frames.forEach((frame) => {
      try {
        const doc = frame.contentDocument || frame.contentWindow?.document;
        const restoreBtn = doc?.querySelector('#\\:1\\.restore, button[id*="restore"], a[id*="restore"]');
        if (restoreBtn) restoreBtn.click();
      } catch {}
    });
  } catch {}

  const googleSelect = document.querySelector('.goog-te-combo');
  if (googleSelect) {
    googleSelect.value = '';
    googleSelect.dispatchEvent(new Event('change'));
  }
}

function translatePageTo(langCode) {
  if (langCode === 'ko') {
    clearGoogTransCookies();
    resetGoogleTranslateToOriginal();
    if (window.location.hash && window.location.hash.includes('googtrans')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setTimeout(() => {
      clearGoogTransCookies();
      window.location.replace(window.location.pathname + window.location.search);
    }, 80);
    return;
  }

  clearGoogTransCookies();
  const cookieValue = `/ko/${langCode}`;
  document.cookie = `googtrans=${cookieValue}; path=/;`;
  const host = window.location.hostname;
  if (host && host.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const rootParts = host.split('.');
    const rootDomain = rootParts.length >= 2 ? rootParts.slice(-2).join('.') : host;
    document.cookie = `googtrans=${cookieValue}; path=/; domain=.${rootDomain};`;
  }

  const googleSelect = document.querySelector('.goog-te-combo');
  if (googleSelect) {
    googleSelect.value = langCode;
    googleSelect.dispatchEvent(new Event('change'));
  } else {
    loadGoogleTranslate().then((ready) => {
      const sel = document.querySelector('.goog-te-combo');
      if (ready && sel) {
        sel.value = langCode;
        sel.dispatchEvent(new Event('change'));
      } else {
        window.location.reload();
      }
    });
  }
}

function parseUpdatedTimestamp(data) {
  if (!data) return null;
  if (data.updated_at_iso) {
    const t = Date.parse(data.updated_at_iso);
    if (!Number.isNaN(t)) return t;
  }
  if (data.updated_at) {
    // Legacy format without timezone: treat as KST (+09:00)
    const isoCandidate = String(data.updated_at).trim().replace(' ', 'T') + '+09:00';
    const t = Date.parse(isoCandidate);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

function formatKstDateTime(timestampMs, fallbackText) {
  if (!timestampMs) return fallbackText || '방금 전';
  try {
    const fmt = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    return `${fmt.format(new Date(timestampMs))} KST`;
  } catch {
    return `${fallbackText} (KST)`;
  }
}

function formatRelativeAge(elapsedSec) {
  if (elapsedSec < 60) return '방금 전';
  const mins = Math.floor(elapsedSec / 60);
  if (mins < 60) return `${mins}분 전`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

function startCountdown() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    if (remainingSeconds > 0) {
      remainingSeconds--;
    } else {
      remainingSeconds = 3600;
      fetchTrends();
    }
    updateTimerDisplay();
  }, 1000);
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const m = Math.floor(remainingSeconds / 60);
  const s = remainingSeconds % 60;
  timerDisplay.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function fetchTrends(forceBypass = false) {
  try {
    let res = null;
    if (IS_LOCAL_SERVER) {
      try {
        res = await fetch(`/api/trends?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) res = null;
      } catch {
        res = null;
      }
    }

    if (!res) {
      const url = forceBypass ? `trends.json?t=${Date.now()}` : 'trends.json';
      res = await fetch(url, forceBypass ? { cache: 'no-store' } : { cache: 'no-cache' });
    }

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    applyTrendData(data);
    return true;
  } catch (err) {
    console.warn('Trend fetch notice:', err);
    if (trendData && trendData.platforms) {
      return false;
    }
    trendsGrid.innerHTML = `
      <div class="grid-placeholder" style="color: var(--color-up);">
        ⚠️ 데이터를 불러오는데 실패했습니다.<br>
        <span style="font-size:13px;color:var(--text-muted);display:inline-block;margin-top:6px;">
          네트워크 연결을 확인한 뒤 다시 시도해 주세요.
        </span>
      </div>
    `;
    return false;
  }
}

function applyTrendData(data) {
  trendData = data;

  const updatedTime = parseUpdatedTimestamp(data);
  if (updatedTime !== null) {
    const elapsed = Math.max(0, Math.floor((Date.now() - updatedTime) / 1000));
    const rem = 3600 - (elapsed % 3600);
    remainingSeconds = rem > 0 ? rem : 3600;
  } else {
    remainingSeconds = 3600;
  }

  updateTimerDisplay();
  renderUI();
  checkKeywordAlerts(data);

  if (pendingScrollPlatform) {
    const cardEl = document.getElementById(`platform-${pendingScrollPlatform}`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      pendingScrollPlatform = '';
    }
  }
}

function setupAdFilter() {
  if (!btnAdFilter) return;

  const syncAdFilterBtn = () => {
    btnAdFilter.classList.toggle('active', hideSuspectedAds);
    btnAdFilter.setAttribute('aria-pressed', hideSuspectedAds ? 'true' : 'false');
    if (adFilterLabel) {
      adFilterLabel.textContent = hideSuspectedAds ? '광고의심 숨김 ON' : '광고의심 숨기기';
    }
  };

  btnAdFilter.addEventListener('click', () => {
    hideSuspectedAds = !hideSuspectedAds;
    localStorage.setItem(HIDE_ADS_STORAGE_KEY, hideSuspectedAds ? 'true' : 'false');
    syncAdFilterBtn();
    renderGrid();
    const adCount = adCountBadge ? Number(adCountBadge.textContent) || 0 : 0;
    trackEvent('toggle_ad_filter', { hide_ads: hideSuspectedAds, ad_count: adCount });
    showToast(
      hideSuspectedAds ? '🟡 광고의심 글을 목록에서 숨겼습니다.' : '🟡 광고의심 글을 다시 표시합니다.',
      '🟡'
    );
  });

  syncAdFilterBtn();
}

function setupAlertSystem() {
  if (!btnAlertToggle || !alertPanel) return;

  const updatePushStatusBtn = () => {
    if (!btnEnablePush) return;
    if (!('Notification' in window)) {
      btnEnablePush.textContent = '알림 미지원 브라우저';
      btnEnablePush.disabled = true;
      return;
    }
    if (Notification.permission === 'granted') {
      btnEnablePush.textContent = '✅ 브라우저 알림 켜짐';
      btnEnablePush.classList.add('granted');
    } else if (Notification.permission === 'denied') {
      btnEnablePush.textContent = '브라우저 알림 차단됨';
    } else {
      btnEnablePush.textContent = '브라우저 알림 허용';
      btnEnablePush.classList.remove('granted');
    }
  };

  const renderAlertTags = () => {
    const list = getAlertKeywords();
    if (alertCountBadge) {
      alertCountBadge.textContent = list.length;
      alertCountBadge.classList.toggle('has-items', list.length > 0);
    }
    if (!alertTags) return;
    if (list.length === 0) {
      alertTags.innerHTML = '<span style="font-size:12px;color:var(--text-dim);">등록된 관심 키워드가 없습니다.</span>';
      return;
    }
    alertTags.innerHTML = list
      .map(
        (kw, idx) =>
          `<span class="alert-tag"># ${escapeHtml(kw)} <button type="button" data-alert-idx="${idx}" aria-label="${escapeHtml(kw)} 삭제">✕</button></span>`
      )
      .join('');
  };

  const addAlertKeyword = () => {
    const kw = (alertKeywordInput?.value || '').trim();
    if (!kw) return;
    const list = getAlertKeywords();
    if (list.some((x) => x.toLowerCase() === kw.toLowerCase())) {
      showToast('이미 등록된 키워드입니다.', '🔔');
      return;
    }
    list.push(kw);
    localStorage.setItem(ALERT_STORAGE_KEY, JSON.stringify(list));
    alertKeywordInput.value = '';
    renderAlertTags();
    renderGrid();
    trackEvent('subscribe_keyword_alert', { keyword: kw });
    showToast(`🔔 "${kw}" 알림 키워드가 등록되었습니다!`, '🔔');
    checkKeywordAlerts(trendData, true);

    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then(updatePushStatusBtn).catch(() => {});
    }
  };

  btnAlertToggle.addEventListener('click', () => {
    const isHidden = alertPanel.hidden;
    alertPanel.hidden = !isHidden;
    btnAlertToggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
    updatePushStatusBtn();
  });

  if (btnEnablePush) {
    btnEnablePush.addEventListener('click', async () => {
      if (!('Notification' in window)) return;
      const perm = await Notification.requestPermission().catch(() => 'default');
      updatePushStatusBtn();
      if (perm === 'granted') {
        showToast('✅ 브라우저 알림이 활성화되었습니다!', '🔔');
      } else {
        showToast('브라우저 설정에서 알림을 허용해 주세요.', '⚠️');
      }
    });
  }

  if (btnAddAlert) {
    btnAddAlert.addEventListener('click', addAlertKeyword);
  }

  if (alertKeywordInput) {
    alertKeywordInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addAlertKeyword();
      }
    });
  }

  if (alertTags) {
    alertTags.addEventListener('click', (e) => {
      const rmBtn = e.target.closest('button[data-alert-idx]');
      if (!rmBtn) return;
      const idx = Number(rmBtn.dataset.alertIdx);
      const list = getAlertKeywords();
      if (Number.isInteger(idx) && idx >= 0 && idx < list.length) {
        list.splice(idx, 1);
        localStorage.setItem(ALERT_STORAGE_KEY, JSON.stringify(list));
        renderAlertTags();
        renderGrid();
      }
    });
  }

  updatePushStatusBtn();
  renderAlertTags();
}

function checkKeywordAlerts(data, forceToastOnly = false) {
  if (!data || !data.platforms) return;
  const alerts = getAlertKeywords();
  if (alerts.length === 0) return;

  const stamp = data.updated_at || '';
  if (!forceToastOnly && stamp && localStorage.getItem(LAST_NOTIFIED_KEY) === stamp) {
    return;
  }

  const hits = [];
  Object.entries(data.platforms).forEach(([key, pinfo]) => {
    if (key === 'all' || !pinfo) return;
    (pinfo.items || []).forEach((it) => {
      const kw = it.keyword || '';
      const matched = alerts.find((a) => kw.toLowerCase().includes(a.toLowerCase()));
      if (matched) {
        hits.push(`${pinfo.name} ${it.rank}위: ${kw}`);
      }
    });
  });

  if (hits.length === 0) return;
  if (!forceToastOnly && stamp) {
    localStorage.setItem(LAST_NOTIFIED_KEY, stamp);
  }

  showToast(`🔔 관심 키워드 ${hits.length}건 포착! (${hits[0]})`, '🔔');
  if (!forceToastOnly && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('HOTFEED LIVE 관심 키워드 포착!', {
        body: hits.slice(0, 3).join('\n'),
        icon: 'https://hotfeedlive.store/og-image.png',
      });
    } catch {}
  }
}

function toggleLike(keyword, platform, btnEl) {
  const likes = getLikesMap();
  const cur = likes[keyword] || { liked: false, count: 0 };
  const nextLiked = !cur.liked;
  const nextCount = Math.max(0, (cur.count || 0) + (nextLiked ? 1 : -1));
  likes[keyword] = { liked: nextLiked, count: nextCount };
  localStorage.setItem(LIKE_STORAGE_KEY, JSON.stringify(likes));

  btnEl.classList.toggle('liked', nextLiked);
  btnEl.setAttribute('aria-pressed', nextLiked ? 'true' : 'false');
  const countSpan = btnEl.querySelector('.like-count');
  if (countSpan) {
    countSpan.textContent = nextCount > 0 ? String(nextCount) : '';
  }
  trackEvent('like_keyword', { keyword, platform, liked: nextLiked });
}

let mediaCacheData = null;
let mediaCachePromise = null;

async function getMediaCache() {
  if (mediaCacheData) return mediaCacheData;
  if (mediaCachePromise) return mediaCachePromise;
  mediaCachePromise = fetch('media.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : { items: {} }))
    .then((json) => {
      mediaCacheData = json && json.items ? json.items : {};
      return mediaCacheData;
    })
    .catch(() => {
      mediaCacheData = {};
      return mediaCacheData;
    });
  return mediaCachePromise;
}

function closeMediaModal() {
  const modal = document.getElementById('mediaModal');
  const body = document.getElementById('mediaModalBody');
  if (!modal) return;
  modal.hidden = true;
  if (body) body.innerHTML = '';
  document.body.style.overflow = '';
}

function setupMediaModal() {
  const closeBtn = document.getElementById('mediaModalClose');
  const backdrop = document.getElementById('mediaModalBackdrop');
  if (closeBtn) closeBtn.addEventListener('click', closeMediaModal);
  if (backdrop) backdrop.addEventListener('click', closeMediaModal);
  document.addEventListener('keydown', (e) => {
    const modal = document.getElementById('mediaModal');
    if (e.key === 'Escape' && modal && !modal.hidden) {
      closeMediaModal();
    }
  });
}

function findTrendItemContext(platformKey, keyword) {
  if (!trendData || !trendData.platforms) return null;
  const pinfo = trendData.platforms[platformKey];
  if (!pinfo) return null;
  const found = (pinfo.items || []).find((it) => it.keyword === keyword);
  return { platformName: pinfo.name || platformKey, item: found || null };
}

async function openMediaPreviewModal({ keyword, platform, rank, url }) {
  const modal = document.getElementById('mediaModal');
  const badgeEl = document.getElementById('mediaModalBadge');
  const titleEl = document.getElementById('mediaModalTitle');
  const bodyEl = document.getElementById('mediaModalBody');
  const footerEl = document.getElementById('mediaModalFooter');
  if (!modal || !bodyEl || !footerEl) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }

  const ctx = findTrendItemContext(platform, keyword);
  const pLabel = ctx ? ctx.platformName : platform;
  const suspectedAd = isSuspectedAd(ctx && ctx.item ? ctx.item : { keyword }, platform);
  badgeEl.textContent = `${rank ? `${pLabel} · ${rank}위` : pLabel}${suspectedAd ? ' · 🟡 광고의심' : ''}`;

  const safeTargetUrl = safeUrl(url);
  const safeHref = escapeHtml(safeTargetUrl);
  titleEl.textContent = keyword;
  titleEl.href = safeTargetUrl;
  titleEl.title = `"${keyword}" 원본 링크로 바로가기`;
  bodyEl.innerHTML = '<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13.5px;">🎬 로그인 없이 볼 수 있는 임베드 영상·이미지를 불러오고 있습니다...</div>';

  const shortTitle = keyword.length > 18 ? `${keyword.slice(0, 18)}...` : keyword;
  const goBtnLabel = escapeHtml(`"${shortTitle}" 내용으로 바로가기 ↗`);
  const topicHref = `topic.html?k=${encodeURIComponent(keyword)}`;
  const googleXSearch = `https://www.google.com/search?q=${encodeURIComponent(`site:x.com "${keyword}"`)}`;
  const naverImgSearch = `https://search.naver.com/search.naver?where=image&query=${encodeURIComponent(keyword)}`;
  const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}`;

  footerEl.innerHTML = `
    <a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="modal-cta primary" title="${escapeHtml(keyword)}">${goBtnLabel}</a>
    ${platform === 'twitter' ? `<a href="${googleXSearch}" target="_blank" rel="noopener noreferrer" class="modal-cta">🔍 X 글 구글 검색(비로그인)</a>` : ''}
    <a href="${naverImgSearch}" target="_blank" rel="noopener noreferrer" class="modal-cta">🖼️ 이미지 더보기</a>
    <a href="${ytSearchUrl}" target="_blank" rel="noopener noreferrer" class="modal-cta">▶ 유튜브 검색</a>
    <a href="${topicHref}" class="modal-cta">📊 순위 그래프</a>
  `;

  modal.hidden = false;
  document.body.style.overflow = 'hidden';

  const allMedia = await getMediaCache();
  if (modal.hidden) return;

  const entry = allMedia[keyword] || { videos: [], images: [] };
  const videos = Array.isArray(entry.videos) ? entry.videos : [];
  const images = Array.isArray(entry.images) ? entry.images : [];

  let htmlParts = [];
  if (platform === 'twitter') {
    htmlParts.push('<div class="media-modal-note">𝕏 트위터(X)는 비로그인 시 로그인 창이 뜨므로, 로그인 없이 바로 볼 수 있는 관련 영상과 이미지를 먼저 보여드립니다.</div>');
  }

  if (videos.length > 0) {
    const firstId = escapeHtml(videos[0].id);
    const tabs = videos.length > 1
      ? `<div class="media-video-tabs">${videos.map((v, idx) =>
          `<button type="button" class="media-video-tab${idx === 0 ? ' active' : ''}" data-vid="${escapeHtml(v.id)}">▶ 영상 ${idx + 1}: ${escapeHtml((v.title || '').slice(0, 26))}</button>`
        ).join('')}</div>`
      : '';
    htmlParts.push(`
      <div>
        <div class="media-section-label">🎬 로그인 없는 유튜브 임베드 영상</div>
        ${tabs}
        <div class="media-video-box" style="margin-top:8px;">
          <iframe id="modalYtFrame" src="https://www.youtube-nocookie.com/embed/${firstId}?rel=0" title="${escapeHtml(keyword)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
        </div>
      </div>
    `);
  }

  if (images.length > 0) {
    const imgsHtml = images.map((imgUrl) => {
      const safeImg = escapeHtml(safeUrl(imgUrl));
      return `<a href="${safeImg}" target="_blank" rel="noopener noreferrer" class="media-img-link"><img src="${safeImg}" alt="${escapeHtml(keyword)}" referrerpolicy="no-referrer" loading="lazy" onerror="this.closest('a').style.display='none'"></a>`;
    }).join('');
    htmlParts.push(`
      <div>
        <div class="media-section-label">🖼️ 관련 이미지 미리보기 (클릭 시 크게 보기)</div>
        <div class="media-img-grid">${imgsHtml}</div>
      </div>
    `);
  }

  const news = ctx && ctx.item && Array.isArray(ctx.item.news) ? ctx.item.news : [];
  if (news.length > 0) {
    const newsHtml = news.map((n) =>
      `<a href="${escapeHtml(safeUrl(n.url))}" target="_blank" rel="noopener noreferrer" class="modal-cta" style="width:100%;justify-content:flex-start;">📰 ${escapeHtml(n.title)}</a>`
    ).join('');
    htmlParts.push(`<div><div class="media-section-label">📰 관련 뉴스</div><div style="display:flex;flex-direction:column;gap:6px;">${newsHtml}</div></div>`);
  }

  if (htmlParts.length === 0 || (videos.length === 0 && images.length === 0)) {
    htmlParts.push('<div class="media-modal-note">현재 이 키워드의 임베드 미디어 캐시가 없습니다. 아래 <strong>이미지 더보기 / 유튜브 검색 / 원문 바로 열기</strong> 버튼을 이용해 주세요.</div>');
  }

  bodyEl.innerHTML = htmlParts.join('');

  bodyEl.querySelectorAll('.media-video-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vid = btn.dataset.vid;
      const frame = document.getElementById('modalYtFrame');
      if (frame && vid) {
        frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?rel=0`;
      }
      bodyEl.querySelectorAll('.media-video-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

async function triggerRefresh() {
  if (isRefreshing) return;
  isRefreshing = true;
  btnRefresh.disabled = true;
  btnRefresh.classList.add('loading');
  btnRefreshText.textContent = '갱신 중...';

  const prevTimestamp = trendData ? trendData.updated_at : null;

  try {
    if (IS_LOCAL_SERVER) {
      await fetch('/api/refresh', { method: 'POST' }).catch(() => {});
    }
    const ok = await fetchTrends(true);
    if (!ok) {
      trackEvent('refresh_trends', { status: 'error' });
      showToast('⚠️ 서버 연결 상태를 확인해 주세요.', '⚠️');
    } else if (prevTimestamp && trendData && trendData.updated_at === prevTimestamp && !IS_LOCAL_SERVER) {
      trackEvent('refresh_trends', { status: 'up_to_date' });
      showToast('✅ 현재 최신 수집 데이터로 동기화되어 있습니다.', '✅');
    } else {
      trackEvent('refresh_trends', { status: 'updated' });
      showToast('🚀 최신 실시간 검색어가 갱신되었습니다!', '🚀');
    }
  } catch {
    trackEvent('refresh_trends', { status: 'error' });
    showToast('⚠️ 갱신 중 오류가 발생했습니다.', '⚠️');
  } finally {
    setTimeout(() => {
      btnRefresh.classList.remove('loading');
      btnRefresh.disabled = false;
      btnRefreshText.textContent = '지금 갱신';
      isRefreshing = false;
    }, 500);
  }
}

function renderUI() {
  if (!trendData || !trendData.platforms) return;

  const updatedTime = parseUpdatedTimestamp(trendData);
  const kstText = formatKstDateTime(updatedTime, trendData.updated_at);
  if (updatedTime !== null) {
    const elapsed = Math.max(0, Math.floor((Date.now() - updatedTime) / 1000));
    lastUpdatedText.textContent = `마지막 동기화: ${kstText} (${formatRelativeAge(elapsed)})`;
  } else {
    lastUpdatedText.textContent = `마지막 동기화: ${kstText}`;
  }

  const platformKeys = Object.keys(trendData.platforms).filter((k) => k !== 'all');
  totalPlatformsVal.textContent = platformKeys.length;

  let totalKeywords = 0;
  platformKeys.forEach((k) => {
    totalKeywords += (trendData.platforms[k].items || []).length;
  });
  totalKeywordsVal.textContent = `${totalKeywords}개`;

  renderGrid();
}

function renderGrid() {
  if (!trendData || !trendData.platforms) return;

  const platforms = trendData.platforms;
  trendsGrid.innerHTML = '';

  const targets = Object.keys(platforms).filter((k) => k !== 'all');
  let totalRendered = 0;
  let totalAdCount = 0;

  targets.forEach((key) => {
    const pInfo = platforms[key];
    if (!pInfo) return;

    let items = pInfo.items || [];
    if (searchQuery) {
      items = items.filter((item) => {
        const kw = (item.keyword || '').toLowerCase();
        const tr = (item.traffic || '').toLowerCase();
        const newsMatch = Array.isArray(item.news)
          ? item.news.some((n) => (n.title || '').toLowerCase().includes(searchQuery))
          : false;
        return kw.includes(searchQuery) || tr.includes(searchQuery) || newsMatch;
      });
    }

    let hiddenHere = 0;
    const classified = items.map((item) => {
      const ad = isSuspectedAd(item, key);
      if (ad) totalAdCount += 1;
      return { item, ad };
    });

    const visibleEntries = hideSuspectedAds
      ? classified.filter((entry) => {
          if (entry.ad) {
            hiddenHere += 1;
            return false;
          }
          return true;
        })
      : classified;

    if (visibleEntries.length === 0 && searchQuery) {
      return;
    }

    totalRendered++;

    const card = document.createElement('section');
    card.className = 'platform-card';
    card.id = `platform-${key}`;

    const alerts = getAlertKeywords();
    const likes = getLikesMap();

    const listHtml = visibleEntries
      .map(({ item, ad }) => {
        const stateBadge = getStateBadge(item.change);
        const adBadge = ad ? '<span class="state-badge state-ad notranslate">광고의심</span>' : '';
        const trafficPill = item.traffic
          ? `<span class="traffic-pill">${escapeHtml(item.traffic)}</span>`
          : '';
        const href = escapeHtml(safeUrl(item.url));
        const kwRaw = item.keyword || '';
        const kwEscaped = escapeHtml(kwRaw);
        const kwUrl = encodeURIComponent(kwRaw);
        const keyEscaped = escapeHtml(key);
        const rankEscaped = escapeHtml(item.rank);
        const isHit = alerts.some((a) => kwRaw.toLowerCase().includes(a.toLowerCase()));
        const likeInfo = likes[kwRaw] || { liked: false, count: 0 };

        return `
          <li class="trend-row${isHit ? ' alert-hit' : ''}${ad ? ' ad-suspected' : ''}">
            <a href="${href}" target="_blank" rel="noopener noreferrer" class="trend-item" data-platform="${keyEscaped}" data-keyword="${kwEscaped}" data-rank="${rankEscaped}" title="${kwEscaped}">
              <div class="trend-item-left">
                <span class="rank-badge notranslate">${rankEscaped}</span>
                <span class="trend-keyword">${kwEscaped}</span>
              </div>
              <div class="trend-item-right">
                ${adBadge}
                ${trafficPill}
                ${stateBadge}
              </div>
            </a>
            <div class="trend-actions">
              <a href="topic.html?k=${kwUrl}" class="topic-btn notranslate" data-platform="${keyEscaped}" data-keyword="${kwEscaped}" title="이슈 분석 · 순위 변동" aria-label="${kwEscaped} 이슈 분석">📊</a>
              <button type="button" class="like-btn notranslate${likeInfo.liked ? ' liked' : ''}" data-platform="${keyEscaped}" data-keyword="${kwEscaped}" aria-pressed="${likeInfo.liked ? 'true' : 'false'}" title="관심 있어요" aria-label="${kwEscaped} 관심">❤️<span class="like-count">${likeInfo.count > 0 ? likeInfo.count : ''}</span></button>
              <button type="button" class="copy-btn notranslate" data-platform="${keyEscaped}" data-keyword="${kwEscaped}" title="키워드 복사" aria-label="${kwEscaped} 복사">📋</button>
            </div>
          </li>
        `;
      })
      .join('');

    const emptyNotice = hiddenHere > 0
      ? `<li style="color:var(--text-dim);font-size:13px;padding:12px;">광고의심 ${hiddenHere}건이 필터링되어 숨겨졌습니다.</li>`
      : '<li style="color:var(--text-dim);font-size:13px;padding:12px;">표시할 키워드가 없습니다.</li>';

    card.innerHTML = `
      <div class="card-header">
        <div class="platform-title">
          <span class="platform-icon notranslate" aria-hidden="true">${escapeHtml(pInfo.icon || '📌')}</span>
          <div>
            <h3>${escapeHtml(pInfo.name)}</h3>
            ${pInfo.description ? `<p class="platform-desc">${escapeHtml(pInfo.description)}</p>` : ''}
          </div>
        </div>
        <span class="platform-tag notranslate">${visibleEntries.length}개</span>
      </div>
      <ul class="trend-list">
        ${listHtml || emptyNotice}
      </ul>
    `;

    trendsGrid.appendChild(card);
  });

  if (adCountBadge) {
    adCountBadge.textContent = String(totalAdCount);
  }

  lastRenderedPlatforms = totalRendered;

  if (totalRendered === 0) {
    trendsGrid.innerHTML = `
      <div class="grid-placeholder">
        🔍 "<strong>${escapeHtml(searchQuery)}</strong>" 검색어와 일치하는 실시간 이슈가 없습니다.
      </div>
    `;
  }
}

function getStateBadge(change) {
  if (!change) return '';
  const c = String(change).trim().toLowerCase();

  if (c === '+' || c === 'up') {
    return '<span class="state-badge state-up notranslate">▲ 상승</span>';
  }
  if (c === '-' || c === 'down') {
    return '<span class="state-badge state-down notranslate">▼ 하강</span>';
  }
  if (c === 'new' || c === 'n') {
    return '<span class="state-badge state-new notranslate">NEW</span>';
  }
  if (c === 'hot') {
    return '<span class="state-badge state-hot notranslate">HOT</span>';
  }
  if (c === 'same' || c === 's') {
    return '<span class="state-badge state-same notranslate">-</span>';
  }
  return `<span class="state-badge state-same notranslate">${escapeHtml(c)}</span>`;
}

function copyKeyword(kw, platform = '') {
  const onCopied = () => {
    trackEvent('copy_keyword', { keyword: kw, platform });
    showToast(`"${kw}" 키워드가 복사되었습니다!`, '📋');
  };

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard
      .writeText(kw)
      .then(onCopied)
      .catch(() => fallbackCopyText(kw, platform));
  } else {
    fallbackCopyText(kw, platform);
  }
}

function fallbackCopyText(text, platform = '') {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    if (ok) {
      trackEvent('copy_keyword', { keyword: text, platform });
    }
    showToast(ok ? `"${text}" 키워드가 복사되었습니다!` : '복사에 실패했습니다.', ok ? '📋' : '⚠️');
  } catch {
    showToast('복사에 실패했습니다.', '⚠️');
  }
}

function showToast(msg, icon = '📋') {
  if (toastIcon) toastIcon.textContent = icon;
  toastMsg.textContent = msg;
  toast.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2400);
}

function safeUrl(url) {
  if (!url) return '#';
  const trimmed = String(url).trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return '#';
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
