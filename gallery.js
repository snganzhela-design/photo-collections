async function openPhotoGallery(id, collection, key) {
  const folder = `g/${id}/`;
  const get = name => document.getElementById(name);
  const readMedia = async file => {
    if (!file.startsWith(folder) || !/^(?:index|p\d{3}|t\d{2})\.bin$/.test(file.slice(folder.length))) {
      throw new Error('Invalid media file');
    }
    const sealed = new Uint8Array(await read(file, 'arrayBuffer'));
    const options = {name: 'AES-GCM', iv: sealed.subarray(0, 12),
                     additionalData: new TextEncoder().encode(`photo-gallery/v1/${file}`)};
    return new Uint8Array(await crypto.subtle.decrypt(options, key, sealed.subarray(12)));
  };

  const index = JSON.parse(new TextDecoder().decode(await readMedia(collection.index)));
  if (index.version !== 1 || index.photos.length !== collection.count || !index.pages.length) {
    throw new Error('Incomplete album');
  }
  const {photos, pages} = index;
  const thumbnails = new Map();
  const grid = get('photo-grid');
  const footer = get('gallery-footer');
  const more = get('load-more');
  const progress = get('gallery-progress');
  const viewer = get('viewer');
  const frame = get('viewer-frame');
  const image = get('viewer-image');
  const feedback = get('viewer-status');
  const download = get('viewer-save');
  const previous = get('viewer-previous');
  const next = get('viewer-next');
  let pageIndex = 0;
  let busy = false;
  let current = 0;
  let revision = 0;
  let photoURL;

  document.title = collection.label;
  get('gallery-title').textContent = collection.label;
  get('gallery-count').textContent = `${photos.length} фото`;
  get('gallery').hidden = false;
  get('archive').hidden = true;
  document.body.classList.add('gallery-open');

  function updateImage(url) {
    image.hidden = !url;
    if (url) image.src = url;
    else image.removeAttribute('src');
  }

  function releasePhoto() {
    if (photoURL) URL.revokeObjectURL(photoURL);
    photoURL = undefined;
  }

  async function showPhoto(position) {
    if (position < 0 || position >= photos.length) return;
    current = position;
    const selected = ++revision;
    const photo = photos[position];
    releasePhoto();
    const preview = thumbnails.get(position);
    updateImage(preview);
    image.alt = `Фотография ${position + 1}`;
    download.hidden = true;
    feedback.hidden = Boolean(preview);
    feedback.textContent = 'Загружаем фотографию…';
    get('viewer-count').textContent = `${position + 1} из ${photos.length}`;
    previous.disabled = position === 0;
    next.disabled = position === photos.length - 1;
    if (!viewer.open) viewer.showModal();

    try {
      const contents = await readMedia(photo.file);
      if (selected !== revision) return;
      if (contents.byteLength !== photo.size) throw new Error('Image size changed');
      photoURL = URL.createObjectURL(new Blob([contents], {type: 'image/jpeg'}));
      updateImage(photoURL);
      feedback.hidden = true;
      download.href = photoURL;
      download.download = photo.name;
      download.hidden = false;
    } catch (error) {
      if (selected !== revision) return;
      updateImage();
      feedback.textContent = 'Фото временно недоступно. Закройте просмотр и попробуйте ещё раз.';
      feedback.hidden = false;
    }
  }

  get('viewer-close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => {
    revision++;
    updateImage();
    releasePhoto();
  });
  previous.addEventListener('click', () => showPhoto(current - 1));
  next.addEventListener('click', () => showPhoto(current + 1));
  viewer.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      showPhoto(current + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  let touchStart;
  frame.addEventListener('touchstart', event => { touchStart = event.changedTouches[0]; }, {passive: true});
  frame.addEventListener('touchend', event => {
    if (!touchStart) return;
    const end = event.changedTouches[0];
    const shift = end.clientX - touchStart.clientX;
    if (Math.abs(shift) > 65 && Math.abs(shift) > Math.abs(end.clientY - touchStart.clientY)) {
      showPhoto(current + (shift < 0 ? 1 : -1));
    }
    touchStart = undefined;
  }, {passive: true});

  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) loadNextPage();
  }, {rootMargin: '340px'});

  async function loadNextPage() {
    if (busy || pageIndex === pages.length) return;
    busy = true;
    more.disabled = true;
    progress.textContent = 'Загружаем фотографии…';
    try {
      const page = pages[pageIndex];
      const pack = await readMedia(page.file);
      const fragment = document.createDocumentFragment();
      for (let position = page.start; position < page.end; position++) {
        const photo = photos[position];
        const thumb = pack.subarray(photo.offset, photo.offset + photo.thumbSize);
        if (thumb.byteLength !== photo.thumbSize) throw new Error('Truncated thumbnail pack');
        const url = URL.createObjectURL(new Blob([thumb], {type: 'image/webp'}));
        thumbnails.set(position, url);
        const tile = document.createElement('button');
        tile.className = 'photo-tile';
        tile.type = 'button';
        tile.setAttribute('aria-label', `Открыть фото ${position + 1}`);
        const small = document.createElement('img');
        small.src = url;
        small.alt = '';
        small.decoding = 'async';
        tile.append(small);
        tile.addEventListener('click', () => showPhoto(position));
        fragment.append(tile);
      }
      grid.append(fragment);
      pageIndex++;
      progress.textContent = `Показано ${page.end} из ${photos.length}`;
      more.textContent = 'Показать ещё';
      more.hidden = pageIndex === pages.length;
      if (more.hidden) observer.disconnect();
      else observer.observe(footer);
    } catch (error) {
      observer.disconnect();
      progress.textContent = 'Фотографии не загрузились.';
      more.textContent = 'Повторить';
    } finally {
      busy = false;
      more.disabled = false;
    }
  }

  more.addEventListener('click', loadNextPage);
  enableBulkDownloads(collection.label, photos, readMedia);
  await loadNextPage();
}


function enableBulkDownloads(label, photos, readMedia) {
  const partsNode = document.getElementById('bulk-parts');
  const statusNode = document.getElementById('bulk-status');
  const save = document.getElementById('bulk-save');
  const maxPartSize = 36 * 1024 * 1024;
  const sections = [];
  let start = 0;
  let total = 0;
  for (const [index, photo] of photos.entries()) {
    if (total + photo.size > maxPartSize) {
      sections.push([start, index]);
      start = index;
      total = 0;
    }
    total += photo.size;
  }
  sections.push([start, photos.length]);

  for (const [index, [first, end]] of sections.entries()) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = `Часть ${index + 1} · фото ${first + 1}–${end}`;
    control.addEventListener('click', async () => {
      const controls = Array.from(partsNode.querySelectorAll('button'));
      controls.forEach(button => { button.disabled = true; });
      if (save.href) URL.revokeObjectURL(save.href);
      save.hidden = true;
      statusNode.hidden = false;
      statusNode.textContent = `Готовим часть ${index + 1}…`;
      try {
        const files = [];
        for (let cursor = first; cursor < end; cursor += 6) {
          const batch = photos.slice(cursor, Math.min(cursor + 6, end));
          files.push(...await Promise.all(batch.map(async photo => {
            const bytes = await readMedia(photo.file);
            if (bytes.byteLength !== photo.size) throw new Error('Image size changed');
            return {photo, bytes};
          })));
          statusNode.textContent = `Загружено ${files.length} из ${end - first}`;
        }
        save.href = URL.createObjectURL(makePhotoZip(files));
        save.download = `${label} — часть ${index + 1}.zip`;
        save.hidden = false;
        statusNode.textContent = 'Архив готов.';
        save.click();
      } catch (error) {
        statusNode.textContent = 'Скачивание прервалось. Попробуйте ещё раз.';
      } finally {
        controls.forEach(button => { button.disabled = false; });
      }
    });
    partsNode.append(control);
  }
}
