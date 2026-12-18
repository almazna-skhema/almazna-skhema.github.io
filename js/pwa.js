/* Сайт как программа: сохраняется на компьютере для работы без интернета (sw.js)
 * и ставится отдельным окном с иконкой — кнопка #install внизу панели. */
(function (A) {
  'use strict';

  const T = A.T || function (s) { return s; };
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () { /* без работы офлайн, сайт работает как раньше */ });
  });

  /* Новая версия сайта. Открытая вкладка (или установленная программа) работает на том коде, с которым
   * открылась, пока её не обновить, — поэтому время от времени спрашиваем у сайта номер версии и,
   * если вышла новая, показываем плашку «Обновить». Сами не перезагружаем: может идти работа. */
  const MINE = (function () {
    const m = /[?&]v=(\d+)/.exec((document.currentScript && document.currentScript.src) || '');
    return m ? +m[1] : 0;
  })();
  let lastCheck = 0, later = 0, bar = null;

  function check() {
    if (!MINE || bar || Date.now() < later || navigator.onLine === false) return Promise.resolve();
    lastCheck = Date.now();
    return fetch('sw.js?check=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      const m = /const VERSION = (\d+)/.exec(t || '');
      if (m && +m[1] > MINE) showBar(+m[1]);
    }).catch(function () { /* нет сети — проверим позже */ });
  }

  function showBar(v) {
    if (bar) return;
    bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    const txt = document.createElement('span');
    txt.textContent = T('Вышла новая версия сервиса') + ' (' + v + ')' + T('. Обновите страницу, чтобы работать с ней.');
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = T('Обновить');
    go.addEventListener('click', function () {
      go.disabled = true;
      // страница успевает сохранить работу (если умеет), потом — новая версия
      const before = typeof A.beforeUpdate === 'function' ? A.beforeUpdate() : null;
      const reg = navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }).catch(function () {});
      Promise.all([Promise.resolve(before).catch(function () {}), Promise.race([reg, new Promise(function (r) { setTimeout(r, 2500); })])])
        .then(function () { location.reload(); });
    });
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'link';
    no.textContent = T('Позже');
    no.addEventListener('click', function () { bar.remove(); bar = null; later = Date.now() + 2 * 3600e3; });
    bar.appendChild(txt); bar.appendChild(go); bar.appendChild(no);
    document.body.appendChild(bar);
  }

  setTimeout(check, 15000);
  setInterval(check, 30 * 60e3);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - lastCheck > 10 * 60e3) check(); });
  A.checkUpdate = check; // для проверки

  const btn = document.getElementById('install');
  if (!btn) return;
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  let prompt = null;

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    if (standalone) return;
    prompt = e;
    btn.hidden = false;
  });

  btn.addEventListener('click', function () {
    if (!prompt) return;
    const p = prompt;
    prompt = null;
    p.prompt();
    btn.hidden = true; // окно установки показывается один раз; отказались — браузер позже предложит снова
  });

  window.addEventListener('appinstalled', function () {
    prompt = null;
    btn.hidden = true;
  });

  btn.title = T('Поставить сервис на компьютер отдельной программой со значком — будет работать и без интернета');
})(window.ALMAZ = window.ALMAZ || {});
