const tg = window.Telegram?.WebApp;
let currentUser = null; // { id, telegram_id, name, telegram_handle, ... }
let currentCity = 'phangan';

// Where the Mini App lives. Used to build shareable links to one item.
const APP_LINK = 'https://t.me/alexakpg_BOT/swapph';
const SHARE_PREFIX = 'i_';
const SHARE_SEEN = 'swapph_shared_seen';

// A shared item link carries ?startapp=i_<listing id>.
function resolveSharedListing() {
  const param = tg?.initDataUnsafe?.start_param?.trim().toLowerCase();
  if (!param || !param.startsWith(SHARE_PREFIX)) return null;
  const id = param.slice(SHARE_PREFIX.length);
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

function resolveCity() {
  const startParam = tg?.initDataUnsafe?.start_param?.toLowerCase().trim();
  if (startParam && CITIES[startParam]) return startParam;
  const saved = localStorage.getItem('swapph_city');
  if (saved && CITIES[saved]) return saved;
  if (currentUser?.current_city && CITIES[currentUser.current_city]) return currentUser.current_city;
  return 'phangan';
}

function setCurrentCity(slug) {
  if (!CITIES[slug]) return;
  currentCity = slug;
  localStorage.setItem('swapph_city', slug);
  if (currentUser) updateUser(currentUser.id, { current_city: slug }).catch(() => {});
}

async function initApp() {
  // Desktop detection
  if (!tg || !tg.initData) {
    showDesktopScreen();
    return;
  }

  tg.ready();
  tg.expand();

  // Apply Telegram theme
  if (tg.colorScheme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }

  // Auth
  try {
    const stored = getStoredSession();
    if (stored) {
      setAccessToken(stored.access_token);
      currentUser = await getUser(stored.user_id);
    } else {
      const session = await authWithTelegram(tg.initData);
      storeSession(session);
      setAccessToken(session.access_token);
      currentUser = await getUser(session.user_id);
    }
  } catch (e) {
    // Clear bad session and retry once
    clearSession();
    try {
      const session = await authWithTelegram(tg.initData);
      storeSession(session);
      setAccessToken(session.access_token);
      currentUser = await getUser(session.user_id);
    } catch (e2) {
      showError(e2.message || t('error.generic'));
      return;
    }
  }

  // Someone opened a shared item. Send them straight to it, but only now:
  // before auth the listing page has no session and the database gives it
  // nothing.
  //
  // Telegram keeps start_param for the whole time the app stays open, so
  // this has to fire once and then let go. Without that, every way back to
  // the feed reads the parameter again and throws the person onto the same
  // item, and the app looks stuck on one card.
  const sharedId = resolveSharedListing();
  if (sharedId && sessionStorage.getItem(SHARE_SEEN) !== sharedId) {
    sessionStorage.setItem(SHARE_SEEN, sharedId);
    if (!location.pathname.endsWith('listing.html')) {
      location.replace(`listing.html?id=${sharedId}&from=share`);
      return;
    }
  }

  // Resolve city: startapp param > localStorage > DB > default
  currentCity = resolveCity();
  if (currentCity !== currentUser.current_city) {
    setCurrentCity(currentCity);
  }

  // Auto-detect language from Telegram if not stored
  if (!localStorage.getItem('swapph_lang')) {
    const tgLang = tg.initDataUnsafe?.user?.language_code;
    if (tgLang && tgLang !== 'ru') {
      setLang('en');
    }
  }

  applyI18n();
  onAppReady();
}

function getStoredSession() {
  try {
    const raw = localStorage.getItem('swapph_session');
    if (!raw) return null;
    const s = JSON.parse(raw);
    // basic expiry check (72h)
    if (Date.now() - s.stored_at > 259200000) {
      clearSession();
      return null;
    }
    return s;
  } catch { return null; }
}

function storeSession(session) {
  localStorage.setItem('swapph_session', JSON.stringify({
    ...session,
    stored_at: Date.now()
  }));
}

function clearSession() {
  localStorage.removeItem('swapph_session');
}

function showDesktopScreen() {
  document.body.innerHTML = `
    <div class="desktop-screen">
      <div class="desktop-content">
        <div class="logo">SwapPH</div>
        <h2 data-i18n="desktop.title">${t('desktop.title')}</h2>
        <p data-i18n="desktop.text">${t('desktop.text')}</p>
        <div class="desktop-icon">📱</div>
      </div>
    </div>
  `;
}

function showError(msg) {
  const el = document.getElementById('error-banner');
  if (el) {
    el.textContent = msg;
    el.style.display = 'block';
    el.style.fontSize = '11px';
    el.style.padding = '8px 12px';
    // не скрываем — нужно увидеть ошибку
  }
}

function setupNav(active) {
  document.querySelectorAll('.nav-item').forEach(item => {
    if (item.dataset.page === active) item.classList.add('active');
  });
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleDateString(currentLang === 'ru' ? 'ru-RU' : 'en-US', {
    day: 'numeric', month: 'short'
  });
}

function formatMemberSince(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleDateString(currentLang === 'ru' ? 'ru-RU' : 'en-US', {
    month: 'long', year: 'numeric'
  });
}

function getListingTypeLabel(type) {
  return t(`listing.${type}`);
}

function getCategoryLabel(cat) {
  return t(`category.${cat}`);
}

// Feed uses the thumbnail. Older photos have none, so they fall back to full size.
function getFirstPhoto(listing) {
  if (!listing.listing_photos?.length) return null;
  const sorted = [...listing.listing_photos].sort((a, b) => a.order_index - b.order_index);
  return sorted[0].thumb_url || sorted[0].url;
}

document.addEventListener('DOMContentLoaded', initApp);
