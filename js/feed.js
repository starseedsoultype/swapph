let feedFilters = { category: 'all', type: 'all' };
let feedData = [];
let feedOffset = 0;
const FEED_PAGE_SIZE = 20;

function onAppReady() {
  renderCitySwitcher();
  renderFilters();
  loadFeed();
  setupNav('feed');
}

function renderCitySwitcher(open = false) {
  const container = document.getElementById('city-switcher');
  if (!container) return;
  const city = CITIES[currentCity];

  container.innerHTML = `
    <button class="city-pill" id="city-pill-btn">
      <span>${city.emoji}</span>
      <span>${city.name}</span>
      <span class="city-pill-arrow">${open ? '▴' : '▾'}</span>
    </button>
    ${open ? `
    <div class="city-dropdown">
      ${Object.entries(CITIES).map(([slug, c]) => `
        <div class="city-option${slug === currentCity ? ' active' : ''}" data-city="${slug}">
          <span>${c.emoji} ${c.name}</span>
          ${slug === currentCity ? '<span class="city-check">✓</span>' : ''}
        </div>
      `).join('')}
    </div>` : ''}
  `;

  document.getElementById('city-pill-btn').addEventListener('click', () => {
    renderCitySwitcher(!open);
  });

  if (open) {
    container.querySelectorAll('.city-option').forEach(opt => {
      opt.addEventListener('click', () => {
        setCurrentCity(opt.dataset.city);
        renderCitySwitcher(false);
        loadFeed();
      });
    });
  }
}

function renderFilters() {
  const categoryEl = document.getElementById('filter-category');
  const typeEl = document.getElementById('filter-type');

  const categories = ['all', 'clothes', 'shoes', 'accessories', 'swimwear', 'kids', 'home', 'books', 'other'];
  categoryEl.innerHTML = categories.map(c => `
    <button class="filter-btn ${c === feedFilters.category ? 'active' : ''}"
            data-filter="category" data-value="${c}">
      ${c === 'all' ? t('feed.filter.all') : t(`category.${c}`)}
    </button>
  `).join('');

  const types = ['all', 'swap', 'sale', 'free'];
  typeEl.innerHTML = types.map(tp => `
    <button class="filter-btn ${tp === feedFilters.type ? 'active' : ''}"
            data-filter="type" data-value="${tp}">
      ${tp === 'all' ? t('feed.filter.all') : t(`feed.filter.${tp}`)}
    </button>
  `).join('');

  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.filter;
      const value = btn.dataset.value;
      feedFilters[filter] = value;
      document.querySelectorAll(`[data-filter="${filter}"]`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      loadFeed();
    });
  });
}

async function loadFeed() {
  const grid = document.getElementById('feed-grid');
  grid.innerHTML = `<div class="skeleton-grid">${Array(4).fill('<div class="skeleton-card"></div>').join('')}</div>`;

  try {
    const filters = { city: currentCity };
    if (feedFilters.category !== 'all') filters.category = feedFilters.category;
    if (feedFilters.type !== 'all') filters.type = feedFilters.type;

    const [listings, usersCount] = await Promise.all([
      getListings(filters),
      getUsersCount()
    ]);

    feedData = shuffleArray(listings);
    renderFeed();
    renderFeedStats(usersCount, feedData.length);
  } catch (e) {
    grid.innerHTML = `<p class="feed-empty">${t('error.generic')}</p>`;
  }
}

function renderFeedStats(users, listings) {
  const el = document.getElementById('feed-stats');
  if (!el || !users) return;
  el.textContent = `${users} ${t('stats.members')} · ${listings} ${t('stats.listings')}`;
}

function renderCardHTML(item, i) {
  const photo = getFirstPhoto(item);
  const typeLabel = getListingTypeLabel(item.type);
  const daysLeft = item.available_until ? getDaysLeft(item.available_until) : null;
  return `
    <div class="card" data-id="${item.id}" style="animation-delay:${i * 50}ms">
      <div class="card-photo">
        ${photo
          ? `<img src="${photo}" alt="${item.title}" loading="lazy">`
          : `<div class="card-no-photo"></div>`
        }
        <span class="badge badge-${item.type}">${typeLabel}</span>
        ${isPromoted(item) ? `<span class="card-promoted">${t('listing.promoted')}</span>` : ''}
        ${item.type === 'sale' && item.price ? `<span class="card-price">${item.price} ฿</span>` : ''}
      </div>
      <div class="card-body">
        <h3 class="card-title">${item.title}</h3>
        <div class="card-meta">
          ${item.size ? `<span class="card-size">${item.size}</span>` : ''}
          ${item.location ? `<span class="card-location">${item.location}</span>` : ''}
        </div>
        ${daysLeft !== null && daysLeft <= 7
          ? `<p class="card-expires">${t('listing.available')} ${formatDate(item.available_until)}</p>`
          : ''
        }
      </div>
    </div>
  `;
}

function attachCardListeners(grid) {
  grid.querySelectorAll('.card').forEach(card => {
    card.addEventListener('click', () => {
      window.location.href = `listing.html?id=${card.dataset.id}`;
    });
  });
}

function renderFeed() {
  feedOffset = 0;
  const grid = document.getElementById('feed-grid');

  if (!feedData.length) {
    grid.innerHTML = `<p class="feed-empty">${t('feed.empty')}</p>`;
    return;
  }

  const batch = feedData.slice(0, FEED_PAGE_SIZE);
  grid.innerHTML = batch.map((item, i) => renderCardHTML(item, i)).join('');
  attachCardListeners(grid);

  if (feedData.length > FEED_PAGE_SIZE) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary btn-load-more';
    btn.textContent = `${t('feed.load_more') || 'Показать ещё'} (${feedData.length - FEED_PAGE_SIZE})`;
    btn.addEventListener('click', renderMoreFeed);
    grid.appendChild(btn);
  }
}

function renderMoreFeed() {
  feedOffset += FEED_PAGE_SIZE;
  const grid = document.getElementById('feed-grid');
  document.querySelector('.btn-load-more')?.remove();

  const batch = feedData.slice(feedOffset, feedOffset + FEED_PAGE_SIZE);
  batch.forEach((item, i) => {
    const temp = document.createElement('div');
    temp.innerHTML = renderCardHTML(item, i);
    const card = temp.firstElementChild;
    card.addEventListener('click', () => {
      window.location.href = `listing.html?id=${card.dataset.id}`;
    });
    grid.appendChild(card);
  });

  if (feedOffset + FEED_PAGE_SIZE < feedData.length) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary btn-load-more';
    btn.textContent = `${t('feed.load_more') || 'Показать ещё'} (${feedData.length - feedOffset - FEED_PAGE_SIZE})`;
    btn.addEventListener('click', renderMoreFeed);
    grid.appendChild(btn);
  }
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isPromoted(l) {
  return l.promoted_until && new Date(l.promoted_until) > new Date();
}

// Paid boosts sit on top, then fresh items, then the rest. Each block is
// shuffled so nobody keeps the same slot forever.
function shuffleArray(arr) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const promoted = arr.filter(isPromoted);
  const rest = arr.filter(l => !isPromoted(l));
  const fresh = rest.filter(l => l.created_at >= weekAgo);
  const older = rest.filter(l => l.created_at < weekAgo);
  return [...shuffle(promoted), ...shuffle(fresh), ...shuffle(older)];
}

function getDaysLeft(dateStr) {
  const until = new Date(dateStr);
  const now = new Date();
  return Math.ceil((until - now) / 86400000);
}

function setupNav(active) {
  document.querySelectorAll('.nav-item').forEach(item => {
    if (item.dataset.page === active) item.classList.add('active');
  });
}
