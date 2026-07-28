const api = window.api;
const $ = (id) => document.getElementById(id);

const FIELDS = ['baseURL', 'apiKey', 'model', 'webSearchToken', 'petScale'];
const TO_SETTING = {
  baseURL: 'apiBaseURL',
  apiKey: 'apiKey',
  model: 'model',
  webSearchToken: 'webSearchToken',
  petScale: 'petScale',
};

function collect() {
  const baseURL = $('baseURL').value.trim().replace(/\/chat\/completions\/?$/, '');
  $('baseURL').value = baseURL;
  return {
    apiBaseURL: baseURL,
    apiKey: $('apiKey').value.trim(),
    model: $('model').value.trim(),
    webSearchToken: $('webSearchToken').value.trim(),
    petScale: Math.max(1, Math.min(6, parseInt($('petScale').value, 10) || 3)),
  };
}

function flash(el, message, kind) {
  el.textContent = message;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

(async () => {
  const settings = await api.getSettings();
  for (const id of FIELDS) $(id).value = settings[TO_SETTING[id]] ?? '';

  $('saveBtn').addEventListener('click', async () => {
    const btn = $('saveBtn');
    btn.disabled = true;
    try {
      await api.saveSettings(collect());
      flash($('saveStatus'), '已保存', 'ok');
    } catch (err) {
      flash($('saveStatus'), '保存失败：' + err.message, 'err');
    }
    btn.disabled = false;
    setTimeout(() => flash($('saveStatus'), ''), 2500);
  });

  $('testBtn').addEventListener('click', async () => {
    const btn = $('testBtn');
    btn.disabled = true;
    flash($('testStatus'), '连接中…');
    const result = await api.llmTest(collect());
    if (result.ok) {
      flash($('testStatus'), `连接成功，模型回复：${result.reply || '(空)'}`, 'ok');
    } else {
      flash($('testStatus'), '连接失败：' + result.error, 'err');
    }
    btn.disabled = false;
  });

  $('resetBtn').addEventListener('click', async () => {
    // No native confirm() in a frameless-adjacent renderer flow; make the button
    // itself the confirmation step so a stray click cannot wipe the save.
    const btn = $('resetBtn');
    if (btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = '再点一次确认重置';
      flash($('resetStatus'), '这会删除当前数码宝贝和全部图鉴记录', 'err');
      setTimeout(() => {
        btn.dataset.armed = '0';
        btn.textContent = '重置存档，重新选蛋';
        flash($('resetStatus'), '');
      }, 5000);
      return;
    }
    await api.resetSave();
    btn.dataset.armed = '0';
    btn.textContent = '重置存档，重新选蛋';
    flash($('resetStatus'), '已重置，去控制台重新选一颗蛋', 'ok');
    api.openConsole('hatch');
  });

  for (const el of document.querySelectorAll('[data-url]')) {
    el.addEventListener('click', () => api.openExternal(el.dataset.url));
  }
})();
