const title = document.querySelector('#title');
const status = document.querySelector('#status');
const button = document.querySelector('#prepare');
const save = document.querySelector('#save');

function fromLink(raw) {
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(`${normalized}=`), char => char.charCodeAt(0));
}

async function read(path, method) {
  const response = await fetch(path, {referrerPolicy: 'no-referrer'});
  if (!response.ok) throw new Error('Download unavailable');
  return response[method]();
}

async function start() {
  const [, id, rawKey] = location.hash.match(/^#([a-f])\.([\w-]{43})$/u) || [];
  if (!id) return;
  if (!window.crypto?.subtle) {
    status.textContent = 'Для скачивания откройте ссылку в актуальном браузере.';
    return;
  }
  const manifest = await read('manifest.json', 'json');
  const collection = manifest[id];
  if (!collection) return;

  title.textContent = collection.label;
  if (collection.gallery) {
    status.textContent = `${collection.count} фотографий · галерея фотографа`;
    button.textContent = 'Открыть галерею';
  } else {
    status.textContent = `50 фотографий · ZIP · ${Math.round(collection.size / 1000000)} МБ`;
  }
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = collection.gallery ? 'Открываем галерею…' : 'Загружаем архив…';
    try {
      const key = await crypto.subtle.importKey('raw', fromLink(rawKey), 'AES-GCM', false, ['decrypt']);
      const sealed = new Uint8Array(collection.size);
      let offset = 0;
      for (const part of collection.files) {
        const bytes = new Uint8Array(await read(part, 'arrayBuffer'));
        sealed.set(bytes, offset);
        offset += bytes.length;
        if (!collection.gallery) status.textContent = `Загружаем архив… ${Math.round(offset / sealed.length * 100)} %`;
      }
      if (offset !== sealed.length) throw new Error('Incomplete file');
      const program = {name: 'AES-GCM', iv: sealed.subarray(0, 12),
                       additionalData: new TextEncoder().encode(`photo-collections/v1/${id}`)};
      const contents = await crypto.subtle.decrypt(program, key, sealed.subarray(12));
      if (collection.gallery) {
        const address = new URL(new TextDecoder().decode(contents));
        if (address.origin !== 'https://tanyazhukova.ru' || !address.pathname.startsWith('/disk/')) {
          throw new Error('Unexpected gallery address');
        }
        location.assign(address.href);
        return;
      }
      save.href = URL.createObjectURL(new Blob([contents], {type: 'application/zip'}));
      save.download = `${collection.label}.zip`;
      save.hidden = false;
      button.hidden = true;
      status.textContent = 'Архив готов.';
      save.click();
    } catch (error) {
      status.textContent = error.name === 'OperationError' ? 'Проверьте, что ссылка скопирована целиком.' : 'Скачивание прервалось. Попробуйте ещё раз.';
      button.disabled = false;
    }
  });
}

start().catch(() => {
  status.textContent = 'Подборка временно недоступна. Попробуйте открыть ссылку ещё раз.';
});
