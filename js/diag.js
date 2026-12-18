/* Отчёт о файле, который не открылся: что за файл и на каком шаге разбора не получилось.
 * Сайт работает только в браузере и ничего никуда не отправляет — отчёт можно скопировать кнопкой
 * и переслать разработчику. Последние отчёты хранятся в этом браузере (localStorage), чтобы их можно
 * было скопировать и позже, всем списком. */
(function (A) {
  'use strict';

  const KEY = 'almaz-diag', KEEP = 12;

  function create(section, version, file) {
    return { section: section, version: version, time: new Date().toISOString(),
      file: file ? { name: String(file.name || ''), size: file.size || 0, type: String(file.type || '') } : null, notes: [] };
  }

  function note(rep, key, value) { if (rep) rep.notes.push([key, value]); }

  /* Ошибка разбора: код, понятное сообщение и первая строка технической ошибки. */
  function fail(rep, code, message, err) {
    if (!rep) return;
    rep.code = code || 'error';
    rep.message = message || '';
    if (err && typeof err.code !== 'string') rep.error = String((err && (err.name + ': ' + err.message)) || err).slice(0, 300);
    rep.env = env();
    try {
      const list = all();
      list.unshift(rep);
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, KEEP)));
    } catch (e) { /* место в хранилище кончилось — отчёт всё равно можно скопировать сейчас */ }
  }

  function all() {
    try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }

  function env() {
    const ua = navigator.userAgent || '';
    const browser = (/Edg\/(\d+)/.exec(ua) && 'Edge ' + /Edg\/(\d+)/.exec(ua)[1]) || (/OPR\/(\d+)/.exec(ua) && 'Opera ' + /OPR\/(\d+)/.exec(ua)[1]) ||
      (/YaBrowser\/(\d+)/.exec(ua) && 'Yandex ' + /YaBrowser\/(\d+)/.exec(ua)[1]) || (/Firefox\/(\d+)/.exec(ua) && 'Firefox ' + /Firefox\/(\d+)/.exec(ua)[1]) ||
      (/Chrome\/(\d+)/.exec(ua) && 'Chrome ' + /Chrome\/(\d+)/.exec(ua)[1]) || (/Version\/(\d+).*Safari/.exec(ua) && 'Safari ' + /Version\/(\d+).*Safari/.exec(ua)[1]) || 'браузер ?';
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'ОС ?';
    return browser + ' · ' + os + (navigator.deviceMemory ? ' · память ' + navigator.deviceMemory + ' ГБ' : '') +
      ' · экран ' + (screen.width || '?') + '×' + (screen.height || '?') + ' · ' + (navigator.language || '');
  }

  function mb(n) { return (n / 1048576).toFixed(1).replace('.', ',') + ' МБ'; }
  function when(iso) { return String(iso || '').replace('T', ' ').slice(0, 16); }

  function text(rep) {
    const lines = ['Алмазна схема — отчёт для разработчика',
      'Раздел: ' + rep.section + ' · ' + rep.version + ' · ' + when(rep.time) + ' (UTC)'];
    if (rep.file) lines.push('Файл: ' + rep.file.name + ' · ' + mb(rep.file.size) + (rep.file.type ? ' · ' + rep.file.type : ''));
    lines.push('Итог: ' + (rep.code || '—') + (rep.message ? ' — ' + rep.message : ''));
    if (rep.error) lines.push('Ошибка: ' + rep.error);
    rep.notes.forEach(function (n) { lines.push(n[0] + ': ' + n[1]); });
    if (rep.env) lines.push('Браузер: ' + rep.env);
    const older = all().filter(function (o) { return o.time !== rep.time; }).slice(0, 5);
    if (older.length) {
      lines.push('Раньше в этом браузере:');
      older.forEach(function (o) { lines.push('  ' + when(o.time) + ' · ' + o.section + ' · ' + (o.file ? o.file.name + ' (' + mb(o.file.size) + ')' : '—') + ' · ' + o.code); });
    }
    return lines.join('\n');
  }

  /* В буфер обмена; если браузер не даёт — false (тогда показываем текст, чтобы скопировать руками). */
  async function copy(str) {
    try { await navigator.clipboard.writeText(str); return true; } catch (e) { /* старый способ ниже */ }
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  /* Кнопка «Скопировать отчёт» под строкой состояния (сообщение об ошибке остаётся на месте).
   * show(rep) — показать для этого отчёта, show(null) — спрятать. */
  function button(T) {
    const box = document.getElementById('diagBox'), btn = document.getElementById('diagCopy'), out = document.getElementById('diagText');
    const label = btn.textContent;
    let current = null, timer = 0;
    btn.addEventListener('click', async function () {
      if (!current) return;
      const str = text(current);
      clearTimeout(timer);
      if (await copy(str)) {
        out.hidden = true;
        btn.textContent = T('Отчёт скопирован — перешлите его разработчику вместе с файлом (документом)');
        timer = setTimeout(function () { btn.textContent = label; }, 6000);
      } else {
        out.hidden = false; out.value = str; out.focus(); out.select();
        btn.textContent = T('Скопировать не вышло — выделите текст ниже и скопируйте вручную');
      }
    });
    return function show(rep) { current = rep; box.hidden = !rep; out.hidden = true; clearTimeout(timer); btn.textContent = label; };
  }

  /* Что за файл, по первым байтам (хватает 256 КБ): PNG или какой JPEG и dpi. */
  function fileKind(top) {
    const P = A.pngEdit;
    if (P && P.isPng(top)) return 'PNG · dpi ' + (P.dpiOf(top) || 'не указан');
    if (top[0] === 0xff && top[1] === 0xd8) {
      let i = 2, sof = '';
      while (i + 9 < top.length && top[i] === 0xff) {
        const m = top[i + 1], len = (top[i + 2] << 8) | top[i + 3];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          sof = (m === 0xc2 ? 'прогрессивный' : m === 0xc0 || m === 0xc1 ? 'обычный' : 'SOF ' + m.toString(16)) + ' · составляющих ' + top[i + 9];
          break;
        }
        if (m === 0xda) break;
        i += 2 + len;
      }
      return 'JPEG ' + (sof || '?') + ' · dpi ' + ((A.jpegDpi && A.jpegDpi(top)) || 'не указан');
    }
    return 'не PNG и не JPEG (' + Array.from(top.subarray(0, 4)).map(function (v) { return v.toString(16); }).join(' ') + ')';
  }

  /* Что нашлось в сетке: клетки, шаг, доля клеток с видимыми линиями, края. */
  function gridNote(grid) {
    const r = function (v) { return Math.round(v * 100) / 100; };
    return grid.cols + ' × ' + grid.rows + ' клеток · шаг ' + r(grid.pitch || 0) + ' · лаги ' + (grid.lag || []).join('/') +
      ' · линии в ' + Math.round((grid.lines || 0) * 100) + '% клеток · края x ' + (grid.xs ? r(grid.xs[0]) + '–' + r(grid.xs[grid.cols]) : '?') +
      ', y ' + (grid.ys ? r(grid.ys[0]) + '–' + r(grid.ys[grid.rows]) : '?');
  }

  // ---------- что за файл на самом деле ----------
  /* Расширение и тип файла бывают любыми (Telegram, облака, «Сохранить как»), поэтому смотрим на первые
   * байты. Для картинок — ещё размер в точках (без раскодирования) и не оборван ли файл в конце. */
  const OPENS = { jpeg: 1, png: 1, webp: 1, gif: 1, bmp: 1, avif: 1, svg: 1 };
  const NAMES = { jpeg: 'JPG', png: 'PNG', webp: 'WebP', gif: 'GIF', bmp: 'BMP', avif: 'AVIF', svg: 'SVG', heic: 'HEIC', tiff: 'TIFF', psd: 'PSD', pdf: 'PDF' };

  function ascii(b, i, n) { let s = ''; for (let k = 0; k < n && i + k < b.length; k++) s += String.fromCharCode(b[i + k]); return s; }
  function u16be(b, i) { return (b[i] << 8) | b[i + 1]; }
  function u32be(b, i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }
  function u16le(b, i) { return b[i] | (b[i + 1] << 8); }
  function i32le(b, i) { return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); }

  function kindOf(b, name) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png';
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
    if (ascii(b, 0, 4) === 'GIF8') return 'gif';
    if (ascii(b, 0, 2) === 'BM' && b.length > 26) return 'bmp';
    if (ascii(b, 4, 4) === 'ftyp') {
      const brands = ascii(b, 8, Math.min(64, Math.max(0, u32be(b, 0) - 8)));
      if (/avi[fs]/.test(brands)) return 'avif';
      if (/hei[cxms]|hev[cxms]|mif1|msf1/.test(brands)) return 'heic';
      return 'video';
    }
    if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) return 'tiff';
    if (ascii(b, 0, 4) === '8BPS') return 'psd';
    if (ascii(b, 0, 5) === '%PDF-') return 'pdf';
    if (ascii(b, 0, 4) === 'Rar!' || (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf)) return 'archive';
    if (ascii(b, 0, 4) === 'PK\u0003\u0004') return /\.(docx?|xlsx?|pptx?|odt|ods)$/i.test(name) ? 'office' : 'archive';
    if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return 'office';
    const head = ascii(b, 0, 1024).replace(/^\uFEFF?[\s\u00ef\u00bb\u00bf]*/, '').toLowerCase();
    if (head.indexOf('<svg') >= 0 || (/^<\?xml/.test(head) && /svg/.test(head))) return 'svg';
    if (/^<!doctype html|^<html|^<head/.test(head)) return 'html';
    if (head.charAt(0) === '{') return 'json';
    return 'unknown';
  }

  /* Размер в точках по заголовку (0 — не знаем). */
  function sizeOf(kind, b) {
    if (kind === 'png' && b.length >= 24) return [u32be(b, 16), u32be(b, 20)];
    if (kind === 'gif' && b.length >= 10) return [u16le(b, 6), u16le(b, 8)];
    if (kind === 'bmp') return [Math.abs(i32le(b, 18)), Math.abs(i32le(b, 22))];
    if (kind === 'webp' && b.length >= 30) {
      const c = ascii(b, 12, 4);
      if (c === 'VP8 ') return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
      if (c === 'VP8L') return [1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6))];
      if (c === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
    }
    if (kind === 'jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16be(b, i + 7), u16be(b, i + 5)];
        if (m === 0xda || m === 0xd9) break;
        i += 2 + u16be(b, i + 2);
      }
    }
    return [0, 0];
  }

  function has(b, a0, a1) { for (let i = 0; i + 1 < b.length; i++) if (b[i] === a0 && b[i + 1] === a1) return true; return false; }

  async function sniff(file) {
    const info = { kind: 'unknown', name: '', opens: false, truncated: false, w: 0, h: 0, size: (file && file.size) || 0 };
    if (!file || !file.size) { info.kind = 'empty'; return info; }
    let b;
    try { b = new Uint8Array(await file.slice(0, 262144).arrayBuffer()); } catch (e) { info.kind = 'unreadable'; return info; }
    info.kind = kindOf(b, String(file.name || ''));
    info.name = NAMES[info.kind] || '';
    info.opens = !!OPENS[info.kind];
    const wh = sizeOf(info.kind, b);
    info.w = wh[0]; info.h = wh[1];
    try {
      if (info.kind === 'jpeg' || info.kind === 'png') {
        // оборванный при скачивании файл: в конце нет метки «конец картинки» (у JPEG её не бывает внутри данных)
        const from = Math.max(0, file.size - (info.kind === 'jpeg' ? 1048576 : 4096));
        const tail = from < b.length && file.size <= b.length ? b : new Uint8Array(await file.slice(from).arrayBuffer());
        info.truncated = info.kind === 'jpeg' ? !has(tail.subarray(file.size <= b.length ? 2 : 0), 0xff, 0xd9) : ascii(tail, 0, tail.length).indexOf('IEND') < 0;
      }
    } catch (e) { /* конец не прочитался — не страшно */ }
    return info;
  }

  /* Понятное сообщение для файла, который браузер не откроет как картинку ('' — откроет). */
  function kindMessage(info, T) {
    switch (info.kind) {
      case 'empty': return T('Файл пустой (0 байт) — скорее всего, он ещё не скачался из облака (OneDrive, Google Диск) или из мессенджера. Скачайте его заново и загрузите.');
      case 'unreadable': return T('Браузер не смог прочитать файл — возможно, он ещё не скачался из облака или его переместили. Скачайте его заново и загрузите.');
      case 'heic': return T('Это фото с iPhone в формате HEIC — этот браузер его не открывает. Сохраните фото как JPG (на iPhone: «Настройки» → «Камера» → «Форматы» → «Наиболее совместимый») и загрузите снова.');
      case 'tiff': return T('Это файл TIFF (или RAW с фотоаппарата) — браузер его не открывает. Сохраните его как JPG или PNG и загрузите снова.');
      case 'psd': return T('Это файл Photoshop (PSD). Сохраните его как JPG или PNG («Файл» → «Экспорт») и загрузите снова.');
      case 'pdf': return T('Это PDF, а не картинка. Сохраните нужную страницу как JPG или PNG и загрузите её.');
      case 'archive': return T('Это архив. Распакуйте его и загрузите файлы из него.');
      case 'office': return T('Это документ Word или Excel, а не картинка. Сохраните картинку из него отдельным файлом.');
      case 'html': return T('Это страница сайта, а не картинка. Откройте картинку на сайте и сохраните её саму: правой кнопкой → «Сохранить картинку как…».');
      case 'video': return T('Это видео, а не картинка. Сохраните кадр как JPG или PNG.');
      case 'json': return T('Это файл проекта или настроек, а не картинка.');
      case 'unknown': return T('Не удалось понять, что это за файл. Подойдут JPG, PNG, WebP.');
      default: return '';
    }
  }

  /* Картинка знакомого формата, а браузер её не раскодировал. */
  function decodeMessage(info, T) {
    if (info.kind === 'heic') return kindMessage(info, T);
    return T('Не удалось открыть картинку') + (info.name ? ' ' + info.name : '') + (info.w ? ' (' + info.w + ' × ' + info.h + ')' : '') +
      (info.truncated ? T(': файл скачан не до конца. Скачайте его заново и загрузите.') : T(': файл повреждён или браузеру не хватило памяти. Закройте другие вкладки или сохраните картинку заново как JPG.'));
  }

  function isMemory(e) {
    return !!e && (e.name === 'RangeError' || /memory|allocation|Array buffer|Invalid array length|out of memory|too large/i.test(String(e.message || e)));
  }

  function describe(info) {
    return (info.name || info.kind) + (info.w ? ' · ' + info.w + ' × ' + info.h + ' точек' : '') + (info.truncated ? ' · оборван в конце' : '');
  }

  // ---------- тяжёлая работа и упавшая вкладка ----------
  /* Перед тяжёлой работой (открыть большой файл, сохранить для типографии) ставим отметку, после — снимаем.
   * Если при следующем открытии отметка на месте — вкладка закрылась посреди работы: чаще всего браузеру
   * не хватило памяти и он показал «Опаньки…» / «Ой, щось пішло не так». */
  const BUSY = 'almaz-busy';
  function busy(section, version, what, file, extra) {
    try {
      localStorage.setItem(BUSY, JSON.stringify({ section: section, version: version, what: what, time: Date.now(),
        file: file ? { name: String(file.name || ''), size: file.size || 0, type: String(file.type || '') } : null, extra: extra || '' }));
    } catch (e) { /* хранилище недоступно */ }
  }
  function idle() { try { localStorage.removeItem(BUSY); } catch (e) { /* хранилище недоступно */ } }
  window.addEventListener('pagehide', idle); // закрыли или обновили сами — это не падение

  /* Вкладка упала в прошлый раз? Возвращает отчёт (и снимает отметку) или null. */
  function crashed() {
    let b = null;
    try { b = JSON.parse(localStorage.getItem(BUSY) || 'null'); } catch (e) { b = null; }
    idle();
    if (!b || typeof b !== 'object' || !(Date.now() - b.time < 12 * 3600e3)) return null;
    const rep = create(b.section, b.version, b.file);
    rep.time = new Date(b.time).toISOString();
    note(rep, 'Шаг', b.what);
    if (b.extra) note(rep, 'Подробности', b.extra);
    fail(rep, 'crash', 'страница закрылась посреди работы: «' + b.what + '»');
    rep.what = b.what;
    return rep;
  }
  function crashMessage(rep, T) {
    return T('Прошлый раз страница закрылась, не закончив: ') + T(rep.what || '') + (rep.file ? ' (' + rep.file.name + ', ' + mb(rep.file.size) + ')' : '') +
      T('. Если вкладка упала сама («Опаньки…», «Ой, щось пішло не так»), браузеру не хватило памяти: закройте другие вкладки и попробуйте ещё раз, а большой файл лучше открывать на компьютере. Если повторится — скопируйте отчёт для разработчика.');
  }

  // ---------- ошибки, которые никто не поймал ----------
  /* Раньше такие ошибки были видны только в консоли, а страница выглядела зависшей. Теперь — сообщение
   * в строке состояния и отчёт. opt: { section, version, status(text, kind), show(rep), T }. */
  function guard(opt) {
    const T = opt.T || function (s) { return s; };
    let last = 0;
    function report(err, where) {
      const msg = String((err && (err.message || err)) || '');
      if (!msg || /ResizeObserver loop|^Script error\.?$/.test(msg) || (err && err.stale)) return;
      idle();
      const now = Date.now();
      if (now - last < 4000) return;
      last = now;
      const rep = create(opt.section, opt.version, null);
      note(rep, 'Где', where || '?');
      if (err && err.stack) note(rep, 'Стек', String(err.stack).split('\n').slice(0, 6).map(function (l) { return l.trim(); }).join(' | ').slice(0, 700));
      const mem = isMemory(err);
      fail(rep, mem ? 'memory' : 'script', mem ? 'браузеру не хватило памяти' : 'ошибка в работе страницы', err);
      opt.status(mem ? T('Браузеру не хватило памяти. Закройте другие вкладки, уменьшите размер и попробуйте ещё раз.')
        : T('Что-то пошло не так: ') + msg.slice(0, 140) + T('. Скопируйте отчёт для разработчика кнопкой ниже. Если страница не отвечает — обновите её.'), 'error');
      opt.show(rep);
    }
    window.addEventListener('error', function (e) {
      if (e.filename && e.filename.indexOf(location.origin) !== 0) return; // расширения браузера и чужие скрипты
      report(e.error || e.message, String(e.filename || '').split('/').pop() + ':' + (e.lineno || '?'));
    });
    window.addEventListener('unhandledrejection', function (e) { report(e.reason, 'promise'); });
    return report;
  }

  A.diag = { create: create, note: note, fail: fail, text: text, all: all, copy: copy, button: button, fileKind: fileKind, gridNote: gridNote,
    sniff: sniff, kindMessage: kindMessage, decodeMessage: decodeMessage, describe: describe, isMemory: isMemory,
    busy: busy, idle: idle, crashed: crashed, crashMessage: crashMessage, guard: guard };
})(typeof window !== 'undefined' ? (window.ALMAZ = window.ALMAZ || {}) : module.exports);
