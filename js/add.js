let selectedFiles = [];

function onAppReady() {
  setupNav('add');
  renderForm();

  tg.BackButton.show();
  tg.BackButton.onClick(() => history.back());

  tg.MainButton.setText(t('add.publish'));
  tg.MainButton.show();
  tg.MainButton.onClick(submitListing);
}

function renderForm() {
  applyI18n();
  document.getElementById('price-row').style.display = 'none';

  document.getElementById('type-select').addEventListener('change', e => {
    document.getElementById('price-row').style.display =
      e.target.value === 'sale' ? 'block' : 'none';
  });

  document.getElementById('photo-input').addEventListener('change', handlePhotoSelect);
}

function handlePhotoSelect(e) {
  const files = Array.from(e.target.files);
  const remaining = 5 - selectedFiles.length;
  const toAdd = files.slice(0, remaining);
  selectedFiles = [...selectedFiles, ...toAdd];
  renderPhotoPreview();
  e.target.value = '';
}

function renderPhotoPreview() {
  const container = document.getElementById('photo-preview');
  container.innerHTML = '';

  selectedFiles.forEach((f, i) => {
    const thumb = document.createElement('div');
    thumb.className = 'photo-thumb';

    const img = document.createElement('img');
    img.alt = '';
    const reader = new FileReader();
    reader.onload = e => { img.src = e.target.result; };
    reader.readAsDataURL(f);

    const btn = document.createElement('button');
    btn.className = 'photo-remove';
    btn.textContent = '×';
    btn.addEventListener('click', () => {
      selectedFiles.splice(i, 1);
      renderPhotoPreview();
    });

    thumb.appendChild(img);
    thumb.appendChild(btn);
    container.appendChild(thumb);
  });

  document.getElementById('photo-add-btn').style.display =
    selectedFiles.length >= 5 ? 'none' : 'flex';
}

// Resize into a blob. Returns null if the browser can't produce the format.
function resizeImage(file, maxWidth, mime, quality) {
  return new Promise(resolve => {
    const img = new Image();
    const reader = new FileReader();
    reader.onload = e => { img.src = e.target.result; };
    img.onload = () => {
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => resolve(blob || null), mime, quality);
    };
    img.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

async function submitListing() {
  if (selectedFiles.length === 0) {
    showError(t('add.photos'));
    return;
  }

  const title = document.getElementById('title-input').value.trim();
  if (!title) { showError(t('add.name')); return; }

  const category = document.getElementById('category-select').value;
  const type = document.getElementById('type-select').value;
  if (!category) { showError(t('add.category')); return; }
  if (!type) { showError(t('add.type')); return; }

  tg.MainButton.setText(t('add.uploading'));
  tg.MainButton.disable();
  const submitBtn = document.getElementById('submit-btn');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = t('add.uploading'); }

  try {
    const listing = {
      user_id: currentUser.id,
      title,
      description: document.getElementById('description-input').value.trim() || null,
      category,
      type,
      price: type === 'sale' ? Number(document.getElementById('price-input').value) || null : null,
      size: document.getElementById('size-select').value || null,
      condition: document.getElementById('condition-select').value || null,
      location: document.getElementById('location-input').value.trim() || null,
      city: currentCity,
      available_from: document.getElementById('from-input').value || null,
      available_until: document.getElementById('until-input').value || null,
      language: document.getElementById('lang-select').value || 'ru',
    };

    // The database decides visibility: newcomers are queued, trusted users
    // publish straight away (trigger listings_visibility).
    const { id: listingId, is_hidden: needsReview } = await createListing(listing);

    const photos = [];
    for (let i = 0; i < selectedFiles.length; i++) {
      const source = selectedFiles[i];

      // Full size — shown when a listing is opened
      const full = await resizeImage(source, 1200, 'image/jpeg', 0.8) || source;
      const url = await uploadPhoto(listingId, full, i, 'jpg');

      // Thumbnail — shown in the feed. Skipped if the browser has no WebP.
      const thumb = await resizeImage(source, 400, 'image/webp', 0.75);
      const thumbUrl = thumb && thumb.type === 'image/webp'
        ? await uploadPhoto(listingId, thumb, i, 'webp', 'thumb')
        : null;

      photos.push({ url, thumb_url: thumbUrl });
    }
    await savePhotos(listingId, photos);
    if (needsReview) await requestModeration(listingId);

    tg.MainButton.hide();
    const note = needsReview ? t('add.pending') : t('add.published');
    if (tg.showAlert) {
      tg.showAlert(note, () => { location.href = 'index.html'; });
    } else {
      location.href = 'index.html';
    }
  } catch (e) {
    tg.MainButton.setText(t('add.publish'));
    tg.MainButton.enable();
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = t('add.publish'); }
    showError(e.message || t('error.generic'));
  }
}
