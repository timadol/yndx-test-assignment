interface Provider {
  url: string;
  model: string;
  key?: string;
  tools: boolean;
}

export function configureModel() {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const dialog = $<HTMLDialogElement>('settings');
  const error = dialog.querySelector('[role=alert]')!;
  const storageKey = 'chatbot.provider';
  let current: Provider | null = null;
  let needsKey = false;
  let owner: string | null = null;

  function restore(user: string | null) {
    owner = user;
    if (current) {
      save(current, needsKey);
      return;
    }
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (!saved || saved.owner !== user) return;
    needsKey = saved.needsKey;
    apply(saved.provider);
  }

  function save(value: Provider | null, requireKey = false) {
    needsKey = requireKey;
    apply(value);
    if (!value) {
      sessionStorage.removeItem(storageKey);
      return;
    }
    const { url, model, tools } = value;
    sessionStorage.setItem(storageKey, JSON.stringify({
      owner, provider: { url, model, tools }, needsKey: requireKey || !!value.key
    }));
  }

  function apply(value: Provider | null) {
    current = value;
    $('model').textContent = (value?.model || 'Демо') + ' ▾';
    $('notice').textContent = value
      ? value.model + ' · ' + new URL(value.url).host + (needsKey ? ' · Введите API-ключ' : '')
      : 'Демоверсия · Чатбот отвечает готовыми фразами';
    $<HTMLInputElement>('key').value = '';
  }
  function changeMode() {
    const mock = $<HTMLSelectElement>('mode').value === 'mock';
    $<HTMLFieldSetElement>('custom').hidden = $<HTMLFieldSetElement>('custom').disabled = mock;
    $('demoHint').hidden = !mock;
    error.textContent = '';
  }
  $<HTMLSelectElement>('mode').onchange = changeMode;
  $('model').onclick = () => {
    $<HTMLSelectElement>('mode').value = current ? 'custom' : 'mock';
    $<HTMLInputElement>('endpoint').value = current?.url || '';
    $<HTMLInputElement>('modelId').value = current?.model || '';
    $<HTMLInputElement>('key').value = current?.key || '';
    $<HTMLInputElement>('useTools').checked = current?.tools ?? true;
    changeMode();
    dialog.showModal();
    if (needsKey) {
      error.textContent = 'Для продолжения введите API-ключ заново. Демо не включено.';
      $<HTMLInputElement>('key').focus();
    }
  };
  $<HTMLInputElement>('endpoint').oninput = () => { $<HTMLInputElement>('key').value = ''; };
  $('cancel').onclick = () => dialog.close();
  dialog.onclose = () => { $<HTMLInputElement>('key').value = ''; };
  $<HTMLFormElement>('provider').onsubmit = event => {
    event.preventDefault();
    let value = null;
    if ($<HTMLSelectElement>('mode').value === 'custom') {
      const url = new URL($<HTMLInputElement>('endpoint').value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        error.textContent = 'Введите HTTP(S) URL без параметров, имени пользователя и пароля.';
        return;
      }
      value = { url: url.href, model: $<HTMLInputElement>('modelId').value.trim(), key: $<HTMLInputElement>('key').value.trim(), tools: $<HTMLInputElement>('useTools').checked };
      if (!value.key && (url.origin === 'https://api.deepseek.com' || (needsKey && current?.url === url.href))) {
        error.textContent = 'Укажите API-ключ для выбранного сервера.';
        $<HTMLInputElement>('key').focus();
        return;
      }
      if (!value.model) {
        error.textContent = 'Введите имя модели.';
        return;
      }
    }
    save(value);
    dialog.close();
  };
  return {
    get current() { return current; },
    ready() {
      if (needsKey) $('model').click();
      return !needsKey;
    },
    restore,
    reset() {
      owner = null;
      save(null);
    }
  };
}
