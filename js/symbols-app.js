/* Раздел «Готовые макеты»: загрузить готовый макет JPEG или PNG, заменить рисунки значков, сохранить в том же формате.
 * Цвета, количество и расположение клеток не меняются; блоки файла без изменений остаются байт в байт. */
(function (A) {
  'use strict';

  const T = A.T, J = A.jpegEdit, P = A.pngEdit, S = A.layoutScan, OCR = A.schemeOcr, D = A.diag;
  const VERSION = T('версия') + ' 41 · 18.12.2026';
  const $ = function (id) { return document.getElementById(id); };
  // больше браузер не удержит вместе со всеми расчётами; на телефоне и планшете памяти меньше.
  // JPEG при открытии читается сразу в точки, а при сохранении нужны все коэффициенты — около 2 байт на точку
  // каждой составляющей: лист 110×160 см при 300 dpi (245 млн точек) — около 1,5 ГБ. deviceMemory (примерная память
  // устройства в ГБ) сообщает только Chrome; PNG раскрывается браузером целиком, для него прежний предел.
  const PHONE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const MEM = navigator.deviceMemory;
  const MAX_JPEG = PHONE ? 60e6 : typeof MEM === 'number' && MEM < 8 ? 150e6 : 260e6;
  const MAX_PNG = PHONE ? 60e6 : 120e6;
  const PREVIEW_SIDE = 3200;
  const state = {
    bytes: null, name: '', scan: null, preview: null, base: null, k: 1, edits: new Map(), sel: -1, zoom: 1, busy: false,
    order: [], crops: [], rev: 0, saved: true, png: false, kit: null
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), use = document.createElementNS(NS, 'use');
    svg.setAttribute('class', 'ic'); svg.setAttribute('aria-hidden', 'true'); use.setAttribute('href', '#i-' + name); svg.appendChild(use);
    return svg;
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function setStatus(text, kind) {
    const s = $('status');
    s.textContent = text;
    s.classList.toggle('error', kind === 'error');
    s.classList.toggle('ok', kind === 'ok');
    s.classList.toggle('warn', kind === 'warn');
  }

  // ---------- цвет для экрана ----------
  /* Значения составляющих → примерный RGB для показа. Для CMYK — простое приближение (в файле профиль не задан). */
  function toRgb(dec, v) {
    const n = v.length, inv = dec.adobe;
    if (n === 1) return [v[0], v[0], v[0]];
    if (n === 4) {
      let c = v[0], m = v[1], y = v[2];
      if (dec.adobe && dec.adobe.transform === 2) { const r = ycc(v[0], v[1], v[2]); c = 255 - r[0]; m = 255 - r[1]; y = 255 - r[2]; } // YCCK: как в libjpeg
      const k = v[3];
      return [(c * k) / 255, (m * k) / 255, (y * k) / 255]; // Adobe хранит краски перевёрнутыми
    }
    if (inv && inv.transform === 0) return [v[0], v[1], v[2]];
    return ycc(v[0], v[1], v[2]);
  }
  function ycc(y, cb, cr) {
    return [clamp(y + 1.402 * (cr - 128), 0, 255), clamp(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128), 0, 255), clamp(y + 1.772 * (cb - 128), 0, 255)];
  }

  function buildPreview(dec) {
    const f = dec.frame, k = Math.min(1, PREVIEW_SIDE / Math.max(f.width, f.height));
    const w = Math.max(1, Math.round(f.width * k)), h = Math.max(1, Math.round(f.height * k));
    const cv = A.makeCanvas(w, h), x = cv.getContext('2d'), im = x.createImageData(w, h), d = im.data;
    const cs = f.comps, v = new Array(cs.length);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(f.height - 1, Math.floor(y / k));
      for (let xx = 0; xx < w; xx++) {
        const fx = Math.min(f.width - 1, Math.floor(xx / k));
        for (let i = 0; i < cs.length; i++) {
          const c = cs[i];
          v[i] = c.plane[Math.floor((fy * c.v) / f.vmax) * c.pw + Math.floor((fx * c.h) / f.hmax)];
        }
        const rgb = toRgb(dec, v), o = (y * w + xx) * 4;
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
      }
    }
    x.putImageData(im, 0, 0);
    return { canvas: cv, k: k, data: im };
  }

  // ---------- рисунок значка ----------
  const maskFor = A.symbolPicker.maskFor; // рисунок значка — общий с разделом «Макет из схемы»

  /* Нарисовать новые значки на картинке для экрана (те же правила, что и в файле). */
  function repaintPreview() {
    const p = state.preview, sc = state.scan, x = p.canvas.getContext('2d');
    x.putImageData(p.data, 0, 0);
    if (state.edits.size) paintEdits(x, p, sc);
    // контрастная сетка — те же отрезки, что и в файле, в масштабе просмотра
    if ($('gridContrast').checked) {
      const k = p.k;
      S.gridSegments(sc).forEach(function (s) {
        x.fillStyle = s.white ? '#ffffff' : '#000000';
        x.fillRect(s.x0 * k, s.y0 * k, Math.max(1, (s.x1 - s.x0 + 1) * k), Math.max(1, (s.y1 - s.y0 + 1) * k));
      });
    }
    drawSelection();
  }

  function paintEdits(x, p, sc) {
    const im = x.getImageData(0, 0, p.canvas.width, p.canvas.height), d = im.data, W = p.canvas.width, k = p.k;
    const size = +$('size').value / 100, grid = sc.grid, nb = sc.dec.frame.comps.length, cache = new Map();
    const paint = function (box, bgRgb, inkRgb, sym, frac) {
      const x0 = Math.round(box.x0 * k), y0 = Math.round(box.y0 * k), x1 = Math.round((box.x1 + 1) * k) - 1, y1 = Math.round((box.y1 + 1) * k) - 1;
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (w < 2 || h < 2) return;
      const key = w + 'x' + h + sym + frac.toFixed(3);
      let m = cache.get(key);
      if (!m) { m = maskFor(w, h, sym, frac); cache.set(key, m); }
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const a = m[yy * w + xx], o = ((y0 + yy) * W + x0 + xx) * 4;
        d[o] = bgRgb[0] + a * (inkRgb[0] - bgRgb[0]); d[o + 1] = bgRgb[1] + a * (inkRgb[1] - bgRgb[1]); d[o + 2] = bgRgb[2] + a * (inkRgb[2] - bgRgb[2]);
      }
    };
    state.edits.forEach(function (sym, cls) {
      const c = sc.classes[cls], ink = toRgb(sc.dec, c.ink);
      for (let i = 0; i < sc.cells.length; i++) {
        if (sc.cells[i] !== cls) continue;
        const box = S.cellBox(grid, i % grid.cols, Math.floor(i / grid.cols)), bg = [];
        for (let j = 0; j < nb; j++) bg.push(sc.cellBg[i * nb + j]);
        const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
        paint(box, toRgb(sc.dec, bg), ink, sym, Math.min(grid.pitch * size, Math.min(bw, bh) - 2) / Math.max(bw, bh)); // как в файле: не шире клетки
      }
      if ($('inLegend').checked && c.legend >= 0) {
        const r = sc.legend.rows[c.legend], lf = sc.legendFeats[c.legend], inset = Math.max(2, Math.round((r.x1 - r.x0) * 0.14));
        const box = { x0: r.x0 + inset, y0: r.y0 + inset, x1: r.x1 - inset, y1: r.y1 - inset };
        const lw = box.x1 - box.x0 + 1, lh = box.y1 - box.y0 + 1;
        paint(box, toRgb(sc.dec, lf.bg), toRgb(sc.dec, lf.ink), sym, Math.min((r.x1 - r.x0 + 1) * size, Math.min(lw, lh) - 2) / Math.max(lw, lh));
      }
    });
    x.putImageData(im, 0, 0);
  }

  /* Подсветка клеток выбранного значка — отдельным слоем поверх макета. */
  function drawSelection() {
    const ov = state.overlay;
    if (!ov) return;
    const x = ov.getContext('2d');
    x.clearRect(0, 0, ov.width, ov.height);
    if (state.sel < 0) return;
    const sc = state.scan, grid = sc.grid, k = state.preview.k;
    x.fillStyle = 'rgba(10,14,24,0.55)';
    x.fillRect(Math.floor(grid.xs[0] * k), Math.floor(grid.ys[0] * k), Math.ceil((grid.xs[grid.cols] - grid.xs[0]) * k), Math.ceil((grid.ys[grid.rows] - grid.ys[0]) * k));
    for (let i = 0; i < sc.cells.length; i++) {
      if (sc.cells[i] !== state.sel) continue;
      const cx = i % grid.cols, cy = Math.floor(i / grid.cols);
      x.clearRect(Math.floor(grid.xs[cx] * k), Math.floor(grid.ys[cy] * k), Math.ceil(grid.pitch * k) + 1, Math.ceil(grid.pitch * k) + 1);
    }
    const c = sc.classes[state.sel];
    if (c.legend >= 0) {
      const r = sc.legend.rows[c.legend];
      x.strokeStyle = '#ff3d7f';
      x.lineWidth = Math.max(2, 4 * k);
      x.strokeRect((r.x0 - 6) * k, (r.y0 - 6) * k, (r.x1 - r.x0 + 12) * k, (r.y1 - r.y0 + 12) * k);
    }
  }

  // ---------- список значков ----------
  function cropOf(box, pad) {
    const p = state.preview, k = p.k, sx = Math.max(0, Math.floor((box.x0 - pad) * k)), sy = Math.max(0, Math.floor((box.y0 - pad) * k));
    const sw = Math.min(p.canvas.width - sx, Math.ceil((box.x1 - box.x0 + 2 * pad) * k)), sh = Math.min(p.canvas.height - sy, Math.ceil((box.y1 - box.y0 + 2 * pad) * k));
    const H = 34, W = Math.max(1, Math.round((sw * H) / sh)), cv = A.makeCanvas(W, H), x = cv.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(p.canvas, sx, sy, sw, sh, 0, 0, W, H);
    const img = new Image();
    img.src = cv.toDataURL('image/png');
    img.alt = '';
    cv.width = cv.height = 0;
    return img;
  }

  function buildCrops() {
    // картинка-подпись для каждого значка: строка легенды (квадратик и номер) или пример клетки
    const p = state.preview, x = p.canvas.getContext('2d');
    x.putImageData(p.data, 0, 0);
    const sc = state.scan, grid = sc.grid;
    state.crops = sc.classes.map(function (c) {
      if (c.legend >= 0) {
        const r = sc.legend.rows[c.legend], h = r.y1 - r.y0;
        return cropOf({ x0: r.x0, y0: r.y0, x1: Math.min(r.rowX1, r.x0 + h * 4.2), y1: r.y1 }, 2);
      }
      const i = c.sample, cx = i % grid.cols, cy = Math.floor(i / grid.cols);
      return cropOf({ x0: grid.xs[cx], y0: grid.ys[cy], x1: grid.xs[cx + 1], y1: grid.ys[cy + 1] }, 0);
    });
  }

  function renderRows() {
    const list = $('symRows');
    list.textContent = '';
    state.order.forEach(function (k) {
      const c = state.scan.classes[k], li = el('li'), row = el('button', 'sym-row');
      row.type = 'button';
      row.setAttribute('aria-pressed', state.sel === k ? 'true' : 'false');
      const th = el('span', 'row-thumb');
      th.appendChild(state.crops[k].cloneNode());
      row.appendChild(th);
      const info = el('span', 'row-info');
      info.appendChild(el('b', '', fmt(c.count) + ' ' + T('клеток')));
      if (c.legend < 0) info.appendChild(el('small', 'warn-text', T('нет в легенде')));
      row.appendChild(info);
      const sym = state.edits.get(k), target = el('span', 'row-target' + (sym ? ' set' : ''), sym ? '→ ' + sym.replace(/︎/g, '') : '→ …');
      row.appendChild(target);
      row.addEventListener('click', function () { select(k); A.symbolPicker.open(k); });
      li.appendChild(row);
      if (sym) {
        const x = el('button', 'color-x');
        x.type = 'button';
        x.title = T('Вернуть, как было');
        x.setAttribute('aria-label', x.title);
        x.appendChild(icon('x'));
        x.addEventListener('click', function () { state.edits.delete(k); afterEdit(); });
        li.appendChild(x);
      }
      list.appendChild(li);
    });
    $('save').disabled = !(state.edits.size || $('gridContrast').checked) || state.busy;
    $('resetAll').hidden = !state.edits.size;
  }

  function select(k) {
    state.sel = state.sel === k ? -1 : k;
    renderRows();
    drawSelection();
  }

  function changed() { state.rev++; state.saved = false; }

  function afterEdit() {
    changed();
    renderRows();
    renderKit();
    repaintPreview();
    const n = state.edits.size;
    setStatus(n ? T('Заменено значков: ') + n + T('. Сохраните файл, когда всё готово.') : T('Выберите значок слева, чтобы заменить его.'));
  }

  // ---------- загрузка ----------
  async function load(file) {
    if (!file) return;
    if (state.busy) { setStatus(T('Подождите: предыдущий макет ещё обрабатывается.'), 'warn'); return; }
    // что за файл — по первым байтам: имя и расширение могут быть любыми
    const info = await D.sniff(file);
    if (info.kind !== 'png' && info.kind !== 'jpeg') {
      const msg = (D.kindMessage(info, T) || '') + (info.opens || !D.kindMessage(info, T) ? (info.opens ? ' ' : '') + T('Нужен макет в формате JPG или PNG.') : '');
      setStatus(msg.trim(), 'error');
      const r0 = D.create(T('Готовые макеты'), VERSION, file);
      D.note(r0, 'Формат', D.describe(info));
      D.fail(r0, 'format', msg.trim());
      showDiag(r0);
      return;
    }
    const lim = info.kind === 'png' ? MAX_PNG : MAX_JPEG;
    if (info.w * info.h > lim) { // огромный макет даже не читаем — вкладка могла бы упасть
      const msg = T('Макет слишком большой для браузера: ') + fmt(info.w) + ' × ' + fmt(info.h) + T(' точек, а здесь можно до ') + Math.round(lim / 1e6) + T(' млн точек.') + (PHONE ? T(' Откройте его на компьютере.') : '');
      setStatus(msg, 'error');
      const r0 = D.create(T('Готовые макеты'), VERSION, file);
      D.note(r0, 'Формат', D.describe(info));
      D.fail(r0, 'big', msg);
      showDiag(r0);
      return;
    }
    state.busy = true;
    $('save').disabled = true;
    showDiag(null);
    setStatus(T('Читаю макет…'));
    await wait(30);
    let isPng = false;
    const rep = D.create(T('Готовые макеты'), VERSION, file);
    D.busy(T('Готовые макеты'), VERSION, 'открыть макет', file, info.w + ' × ' + info.h);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()), png = isPng = P.isPng(bytes);
      D.note(rep, 'Формат', D.fileKind(bytes.subarray(0, 1 << 18)));
      // сразу в точки; коэффициенты JPEG тут не нужны — при сохранении файл читается заново
      const step = function (part) {
        if (part !== undefined) setStatus(T('Читаю макет…') + ' ' + Math.round(part * 100) + ' %');
        return wait(0);
      };
      const dec = png ? await P.decode(bytes, { maxPixels: MAX_PNG, onStep: step }) : await J.decode(bytes, { maxPixels: MAX_JPEG, planes: true, onStep: step }), f = dec.frame;
      D.note(rep, 'Размер', f.width + ' × ' + f.height + ' точек · составляющих ' + f.comps.length + ' (до ' + Math.round((png ? MAX_PNG : MAX_JPEG) / 1e6) + ' млн)');
      setStatus(T('Ищу сетку и легенду…'));
      await wait(20);
      const g = S.grayPlane(dec), grid = S.findGrid(g, f.width, f.height);
      D.note(rep, 'Сетка', D.gridNote(grid));
      // клетка меньше 8 точек или сетка не нашлась — это не макет для печати (фото, картинка)
      // у схемы линии сетки видны почти в каждой клетке (0,8–0,9), у фотографии — нет (0–0,1)
      if (grid.cols < 4 || grid.rows < 4 || !(grid.pitch >= 8) || grid.lines < 0.25) throw Object.assign(new Error('grid'), { code: 'grid' });
      let legend = S.findLegend(g, f.width, f.height, grid);
      D.note(rep, 'Легенда макета', legend ? 'строк ' + legend.rows.length : 'нет');
      if (!legend && A.schemeImport) { // схема прямо из программы: легенда строками справа, без белой плашки
        const rows = A.schemeImport.findLegend(g, f.width, f.height, grid);
        D.note(rep, 'Легенда программы', 'строк справа ' + A.schemeImport.tried.right + ', под схемой ' + A.schemeImport.tried.below);
        if (rows.length >= 2) legend = { box: null, rows: rows.map(function (r) { return { x0: r.sq.x0, y0: r.sq.y0, x1: r.sq.x1, y1: r.sq.y1, rowX1: r.code.x1, touched: !!r.touched }; }) };
      }
      setStatus(T('Раскладываю клетки по значкам…'));
      await wait(20);
      const cl = await S.classify(dec, g, f.width, grid, legend, function () { return wait(0); });
      const preview = buildPreview(dec);
      if (legend) { setStatus(T('Читаю номера цветов в легенде…')); await wait(20); }
      const kit = readKit(dec, grid, legend, cl, bytes, png);
      // дальше нужны только найденные клетки; сам файл перечитаем при сохранении
      f.comps.forEach(function (c) { c.plane = null; c.coefs = null; });
      dec.alpha = null;
      state.bytes = bytes; state.name = file.name; state.png = png;
      state.scan = Object.assign({ grid: grid, legend: legend, dec: { frame: f, adobe: dec.adobe } }, cl);
      state.preview = preview;
      state.kit = kit;
      state.edits = new Map();
      state.saved = true;
      state.sel = -1;
      // порядок: как в легенде, затем значки, которых в легенде нет
      state.order = cl.classes.map(function (c, k) { return k; }).sort(function (a, b) {
        const la = cl.classes[a].legend, lb = cl.classes[b].legend;
        return (la < 0 ? 1e6 + a : la) - (lb < 0 ? 1e6 + b : lb);
      });
      buildCrops();
      showLayout();
      const missing = cl.classes.filter(function (c) { return c.legend < 0; }).length;
      const mode = (png ? 'PNG · ' : 'JPG · ') + (f.comps.length === 4 ? 'CMYK' : f.comps.length === 3 ? 'RGB' : T('оттенки серого'));
      $('fileInfo').hidden = false;
      $('fileInfo').textContent = fmt(f.width) + ' × ' + fmt(f.height) + ' ' + T('точек') + ' · ' + mode + ' · ' + grid.cols + ' × ' + grid.rows + ' ' + T('клеток') + ' · ' + cl.classes.length + ' ' + T('значков');
      $('dropTitle').textContent = file.name;
      $('dropHint').textContent = T('нажмите, чтобы открыть другой макет');
      $('symbolsStep').hidden = false;
      $('article').value = $('title').value = '';
      $('kitStep').hidden = false;
      renderRows();
      renderKit();
      setStatus(!legend ? T('Легенда не найдена — значки заменятся только в схеме.') :
        missing ? T('Значков без строки в легенде: ') + missing + T('. Они в конце списка — замените их, если нужно.') :
          cl.doubtful ? T('Найдено значков: ') + cl.classes.length + T('. Есть клетки, похожие сразу на два значка: ') + cl.doubtful + T('. Проверьте подсветкой.') :
            T('Найдено значков: ') + cl.classes.length + T('. Выберите, какой заменить.'), legend ? '' : 'error');
      if (!legend) { D.note(rep, 'Значков', String(cl.classes.length)); D.fail(rep, 'no-legend', 'легенда не найдена, значки меняются только в схеме'); showDiag(rep); }
    } catch (e) {
      console.error(e);
      const code = typeof e.code === 'string' ? e.code : isMemory(e) ? 'memory' : ''; // у ошибок браузера code — число
      const msg = {
        progressive: T('Этот JPG сохранён как «прогрессивный» — такие пока не поддерживаются. Пересохраните его как обычный JPG.'),
        big: e.width ? T('Макет слишком большой для браузера: ') + fmt(e.width) + ' × ' + fmt(e.height) + T(' точек, а здесь можно до ') +
          Math.round((isPng ? MAX_PNG : MAX_JPEG) / 1e6) + T(' млн точек.') + (PHONE ? T(' Откройте его на компьютере.') : '') : T('Макет слишком большой для браузера.'),
        grid: T('Не удалось найти сетку схемы. Это точно готовый макет для печати?'),
        notjpeg: T('Это не JPG и не PNG.'),
        notpng: T('Это не JPG и не PNG.'),
        unsupported: T('Этот вид JPG не поддерживается. Пересохраните макет как обычный JPG.'),
        bits: T('Этот вид JPG не поддерживается. Пересохраните макет как обычный JPG.'),
        broken: T('Файл повреждён или скачан не полностью. Скачайте макет заново.'),
        memory: T('Браузеру не хватило памяти, чтобы открыть макет. Закройте другие вкладки и попробуйте ещё раз.') + (PHONE ? T(' Откройте его на компьютере.') : '')
      }[code] || T('Не удалось прочитать макет.');
      setStatus(msg, 'error');
      D.fail(rep, code || 'error', msg, e);
      showDiag(rep);
    }
    D.idle();
    if (info.truncated && state.name === file.name) setStatus(T('Внимание: файл скачан не до конца — низ макета может быть испорчен. Скачайте его заново.'), 'warn');
    state.busy = false;
    renderRowsSafe();
  }
  function renderRowsSafe() { if (state.scan) renderRows(); }

  // ---------- отчёт о файле, который не открылся ----------
  const showDiag = D.button(T);
  function isMemory(e) { return !!e && (e.name === 'RangeError' || /memory|allocation/i.test(String(e.message))); }

  function showLayout() {
    const holder = $('holder'), p = state.preview;
    holder.textContent = '';
    p.canvas.className = '';
    const ov = A.makeCanvas(p.canvas.width, p.canvas.height);
    ov.className = 'overlay';
    state.overlay = ov;
    holder.appendChild(p.canvas);
    holder.appendChild(ov);
    holder.hidden = false;
    $('empty').hidden = true;
    state.zoom = 1;
    applyZoom();
    repaintPreview(); // контрастная сетка, если включена
  }

  // ---------- вкладыш и этикетки ----------
  // значки в легенде готовых макетов: цифры, латиница и русские буквы (похожие на латинские читаются латиницей)
  const KIT_SYMBOLS = OCR ? OCR.SYMBOLS.concat('БГДЖЗИЙЛПУФЦЧШЩЬЫЭЮЯ'.split('')) : [];
  const DMC = new Map(String(A.DMC_RAW || '').trim().split(/\s+/).map(function (p) { const q = p.split(':'); return [q[0].toLowerCase(), q[1]]; }));

  /* dpi файла: PNG — pHYs, JPEG — разрешение Photoshop или JFIF. 0 — не указано. */
  function dpiOf(bytes, png) { return png ? P.dpiOf(bytes) : A.jpegDpi(bytes.subarray(0, 1 << 18)); }

  /* Кусок макета в RGB-холст (для чтения легенды и квадратиков). */
  function regionCanvas(dec, r) {
    const f = dec.frame, cs = f.comps, w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1, cv = A.makeCanvas(w, h), x = cv.getContext('2d');
    const im = x.createImageData(w, h), d = im.data, v = new Array(cs.length);
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        v[i] = c.plane[Math.floor(((r.y0 + y) * c.v) / f.vmax) * c.pw + Math.floor(((r.x0 + xx) * c.h) / f.hmax)];
      }
      const rgb = toRgb(dec, v), o = (y * w + xx) * 4;
      d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    return cv;
  }
  function cropCanvas(src, r) {
    const w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1, cv = A.makeCanvas(w, h);
    cv.getContext('2d').drawImage(src, r.x0, r.y0, w, h, 0, 0, w, h);
    return cv;
  }

  /* Номера и значки из легенды (их проверяет пользователь), квадратики легенды, размер холста. Читается,
   * пока точки файла ещё в памяти. Значки без строки в легенде — пустая строка: номер впишет пользователь. */
  function readKit(dec, grid, legend, cl, bytes, png) {
    const pitchMm = A.cellMm(grid.pitch, dpiOf(bytes, png));
    const kit = { pitchMm: pitchMm, wCm: Math.round((grid.cols * pitchMm) / 10), hCm: Math.round((grid.rows * pitchMm) / 10), items: [], sqCache: new Map() };
    let ocr = [], squares = [], thumbs = [];
    if (legend && OCR) {
      try {
        const rows = legend.rows, f = dec.frame;
        const hs = rows.map(function (r) { return r.y1 - r.y0 + 1; }).sort(function (a, b) { return a - b; }), pad = Math.round(hs[hs.length >> 1] * 0.2);
        const box = { x0: Math.max(0, Math.min.apply(null, rows.map(function (r) { return r.x0; })) - 4), y0: Math.max(0, Math.min.apply(null, rows.map(function (r) { return r.y0; })) - pad),
          x1: Math.min(f.width - 1, Math.max.apply(null, rows.map(function (r) { return r.rowX1; }))), y1: Math.min(f.height - 1, Math.max.apply(null, rows.map(function (r) { return r.y1; })) + pad) };
        const src = regionCanvas(dec, box), H = box.y1 - box.y0;
        const loc = rows.map(function (r) {
          return { sq: { x0: r.x0 - box.x0, y0: r.y0 - box.y0, x1: r.x1 - box.x0, y1: r.y1 - box.y0 },
            code: { x0: r.x1 + 3 - box.x0, y0: Math.max(0, r.y0 - pad - box.y0), x1: r.rowX1 - box.x0, y1: Math.min(H, r.y1 + pad - box.y0) } };
        });
        ocr = OCR.read(src, loc, { symbols: KIT_SYMBOLS, strict: true });
        rows.forEach(function (r, j) { if (r.touched && ocr[j]) ocr[j].symSure = false; }); // на квадратик залез заголовок легенды
        squares = loc.map(function (l) {
          const r = { x0: Math.max(0, l.sq.x0 - 1), y0: Math.max(0, l.sq.y0 - 1), x1: Math.min(src.width - 1, l.sq.x1 + 1), y1: Math.min(H, l.sq.y1 + 1) };
          const cv = cropCanvas(src, r);
          cv.ox = box.x0 + r.x0; cv.oy = box.y0 + r.y0; // где квадратик стоит в файле
          return cv;
        });
        // строка легенды в полном разрешении — сверять прочитанное (в превью мелкие значки сливаются)
        thumbs = loc.map(function (l) {
          const h = l.sq.y1 - l.sq.y0 + 1, r = { x0: Math.max(0, l.sq.x0 - 2), y0: Math.max(0, l.sq.y0 - 2), x1: Math.min(src.width - 1, l.code.x1, l.sq.x0 + Math.round(h * 4.2)), y1: Math.min(H, l.sq.y1 + 2) };
          const TH = 68, k = TH / (r.y1 - r.y0 + 1), cv = A.makeCanvas(Math.max(1, Math.round((r.x1 - r.x0 + 1) * k)), TH), x = cv.getContext('2d');
          x.imageSmoothingEnabled = true;
          x.imageSmoothingQuality = 'high';
          x.drawImage(src, r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1, 0, 0, cv.width, TH);
          const img = new Image();
          img.src = cv.toDataURL('image/png');
          img.alt = '';
          cv.width = cv.height = 0;
          return img;
        });
        src.width = src.height = 0;
      } catch (e) { console.error(e); ocr = []; squares = []; thumbs = []; }
    }
    cl.classes.forEach(function (c, k) {
      const o = c.legend >= 0 ? ocr[c.legend] : null, rgb = toRgb(dec, c.bg);
      kit.items.push({ k: k, code: o ? o.code : '', sure: !!(o && o.sure), symbol: o ? o.symbol : '', symSure: !!(o && o.symSure),
        sq: o ? squares[c.legend] : null, thumb: o ? thumbs[c.legend] : null, rgb: rgb.map(Math.round) });
    });
    // в порядке легенды, значки без строки — в конце (как в списке значков)
    kit.items.sort(function (a, b) {
      const la = cl.classes[a.k].legend, lb = cl.classes[b.k].legend;
      return (la < 0 ? 1e6 + a.k : la) - (lb < 0 ? 1e6 + b.k : lb);
    });
    return kit;
  }

  function renderKit() {
    const list = $('kitRows'), kit = state.kit;
    list.textContent = '';
    if (!kit || !state.scan) return;
    kit.items.forEach(function (it) {
      const li = el('li'), th = el('span', 'row-thumb');
      const img = it.thumb || state.crops[it.k];
      if (img) th.appendChild(img.cloneNode());
      li.appendChild(th);
      const code = el('input', it.sure ? '' : 'unsure');
      code.type = 'text';
      code.maxLength = 8;
      code.value = it.code;
      code.title = T('Номер цвета DMC');
      code.setAttribute('aria-label', code.title);
      code.addEventListener('input', function () { it.code = code.value.trim(); it.sure = true; code.className = ''; });
      li.appendChild(code);
      const fixed = state.edits.get(it.k);
      if (fixed) {
        const f = el('span', 'sym fixed', fixed.replace(/︎/g, ''));
        f.title = T('Новый значок');
        li.appendChild(f);
      } else {
        const sym = el('input', 'sym' + (it.symSure ? '' : ' unsure'));
        sym.type = 'text';
        sym.maxLength = 2;
        sym.value = it.symbol;
        sym.title = T('Значок на схеме');
        sym.setAttribute('aria-label', sym.title);
        sym.addEventListener('input', function () { it.symbol = sym.value.trim(); it.symSure = true; sym.className = 'sym'; });
        li.appendChild(sym);
      }
      list.appendChild(li);
    });
    $('insertSave').disabled = $('labelsSave').disabled = !kit.items.length;
  }

  /* Прочитанные значки: значок → позначка (их не стоит давать другому цвету). */
  function usedSymbols() {
    const m = new Map();
    if (state.kit) state.kit.items.forEach(function (it) { if (it.symbol) m.set(it.symbol, it.k); });
    return m;
  }

  function hex2(v) { v = clamp(Math.round(v), 0, 255); return (v < 16 ? '0' : '') + v.toString(16); }

  /* Цвета для вкладыша: номер, значок (новый или прочитанный), число страз, цвет (по таблице DMC, иначе из файла). */
  function kitColors() {
    const cls = state.scan.classes;
    return state.kit.items.map(function (it) {
      const dmc = DMC.get(String(it.code || '').toLowerCase());
      let r = it.rgb[0], g = it.rgb[1], b = it.rgb[2];
      if (dmc) { const n = parseInt(dmc.replace('#', ''), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
      const sym = state.edits.get(it.k);
      return { k: it.k, code: it.code || '?', symbol: sym || it.symbol || '?', count: cls[it.k].count, r: r, g: g, b: b,
        hex: '#' + hex2(r) + hex2(g) + hex2(b), dark: 0.299 * r + 0.587 * g + 0.114 * b < 128, symImage: sym ? editedSquare(it, sym) : it.sq };
    });
  }

  /* Квадратик легенды с новым значком — нарисован так же, как при сохранении макета (фон и краска значка из файла). */
  function editedSquare(it, sym) {
    const sc = state.scan, li = sc.classes[it.k].legend, lf = sc.legendFeats && sc.legendFeats[li];
    if (!it.sq || li < 0 || !lf) return null;
    const size = +$('size').value / 100, key = it.k + '|' + sym + '|' + size;
    if (state.kit.sqCache.has(key)) return state.kit.sqCache.get(key);
    const r = sc.legend.rows[li], inset = Math.max(2, Math.round((r.x1 - r.x0) * 0.14));
    const bx = r.x0 + inset - it.sq.ox, by = r.y0 + inset - it.sq.oy, w = r.x1 - r.x0 + 1 - 2 * inset, h = r.y1 - r.y0 + 1 - 2 * inset;
    if (bx < 0 || by < 0 || w < 2 || h < 2 || bx + w > it.sq.width || by + h > it.sq.height) return null;
    const cv = A.makeCanvas(it.sq.width, it.sq.height), x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(it.sq, 0, 0);
    const m = maskFor(w, h, sym, Math.min((r.x1 - r.x0 + 1) * size, Math.min(w, h) - 2) / Math.max(w, h));
    const bg = toRgb(sc.dec, lf.bg), ink = toRgb(sc.dec, lf.ink), im = x.getImageData(bx, by, w, h), d = im.data;
    for (let p = 0; p < m.length; p++) for (let i = 0; i < 3; i++) d[p * 4 + i] = Math.round(bg[i] + m[p] * (ink[i] - bg[i]));
    x.putImageData(im, bx, by);
    state.kit.sqCache.set(key, cv);
    return cv;
  }

  /* Миниатюра для вкладыша: клетка — точка своего цвета. */
  function cellsCanvas(colors) {
    const g = state.scan.grid, cv = A.makeCanvas(g.cols, g.rows), x = cv.getContext('2d'), im = x.createImageData(g.cols, g.rows), d = im.data;
    const byK = new Map(colors.map(function (c) { return [c.k, c]; }));
    state.scan.cells.forEach(function (k, i) {
      const c = byK.get(k), o = i * 4;
      d[o] = c ? c.r : 255; d[o + 1] = c ? c.g : 255; d[o + 2] = c ? c.b : 255; d[o + 3] = 255;
    });
    x.putImageData(im, 0, 0);
    return cv;
  }

  function readSettings() {
    try { const o = JSON.parse(localStorage.getItem('almaz-settings') || 'null'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }

  function baseName() {
    const clean = function (s) { return String(s || '').replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/^[\s.]+/, '').trim().slice(0, 80); };
    return clean([$('article').value.trim(), $('title').value.trim()].filter(Boolean).join(' ')) || clean(state.name.replace(/\.[^.]+$/, ''));
  }

  function download(parts, name, type) {
    const url = URL.createObjectURL(new Blob(parts, { type: type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function unsureCount() {
    return state.kit.items.filter(function (it) { return !it.sure || (!it.symSure && !state.edits.has(it.k)); }).length;
  }

  async function saveInsert() {
    if (!state.kit || state.busy) return;
    state.busy = true;
    let cv = null, cells = null;
    try {
      const colors = kitColors(), g = state.scan.grid, st = readSettings();
      cells = cellsCanvas(colors);
      const meta = { article: $('article').value.trim(), title: $('title').value.trim(), wCm: state.kit.wCm, hCm: state.kit.hCm, focusX: 0.5, focusY: 0.5,
        insertStyle: st.insertStyle === 'table' ? 'table' : 'list' }; // как выбрано в «Алмазной схеме»
      cv = A.renderInsert({ cols: g.cols, rows: g.rows, colors: colors }, meta, cells, 1);
      const blob = await new Promise(function (resolve) { cv.toBlob(resolve, 'image/png'); });
      if (!blob) throw new Error('png');
      const bytes = A.pngSetDpi(new Uint8Array(await blob.arrayBuffer()), A.INSERT_PX_PER_MM);
      const name = T('Вкладыш') + ' ' + baseName() + '.png';
      download([bytes], name, 'image/png');
      const u = unsureCount();
      setStatus(T('Сохранено: ') + name + (u ? ' · ' + T('проверьте строки, выделенные жёлтым: ') + u : ''), u ? '' : 'ok');
    } catch (e) {
      console.error(e);
      setStatus(T('Не получилось сохранить: браузеру не хватило памяти. Попробуйте на компьютере.'), 'error');
    } finally {
      if (cv) cv.width = cv.height = 0;
      if (cells) cells.width = cells.height = 0;
      state.busy = false;
    }
  }

  function saveLabels() {
    if (!state.kit || state.busy) return;
    const st = readSettings(), reserve = clamp(parseInt(st.reserve, 10) || 0, 0, 50), k = 1 + reserve / 100;
    const parts = A.labelsDocx({
      article: $('article').value.trim(), title: $('title').value.trim(), unit: T('шт'),
      rows: kitColors().map(function (c) { return { symbol: c.symbol, code: c.code, count: Math.ceil(c.count * k) }; })
    });
    const name = T('Этикетки') + ' ' + baseName() + '.docx';
    download(parts, name, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const u = unsureCount();
    setStatus(T('Сохранено: ') + name + (reserve ? ' · ' + T('с запасом ') + reserve + '%' : '') + (u ? ' · ' + T('проверьте строки, выделенные жёлтым: ') + u : ''), u ? '' : 'ok');
  }

  // ---------- сохранение ----------
  async function save() {
    const contrast = $('gridContrast').checked;
    if (!state.bytes || !(state.edits.size || contrast) || state.busy) return;
    state.busy = true;
    $('save').disabled = true;
    setStatus(T('Меняю значки в файле…'));
    await wait(30);
    D.busy(T('Готовые макеты'), VERSION, 'сохранить макет с новыми значками', { name: state.name, size: state.bytes.length }, '');
    const rev = state.rev; // правки берём сейчас; если поменяют во время сохранения, файл уже не последний
    const edits = [], opt = { size: +$('size').value / 100, legend: $('inLegend').checked };
    state.edits.forEach(function (sym, k) { edits.push({ k: k, symbol: sym }); });
    try {
      const sc = state.scan, png = state.png, step = function (part) {
        if (part !== undefined) setStatus(T('Меняю значки в файле…') + ' ' + Math.round(part * 100) + ' %');
        return wait(0);
      };
      const dec = png ? await P.decode(state.bytes, { onStep: step }) : await J.decode(state.bytes, { onStep: step });
      const scan = { grid: sc.grid, legend: sc.legend, classes: sc.classes, cells: sc.cells, cellBg: sc.cellBg, legendFeats: sc.legendFeats };
      if (contrast) S.recolorGrid(dec, scan); // сетка: чёрная на светлых клетках, белая на тёмных
      const r = edits.length ? S.applyEdits(dec, scan, edits, maskFor, opt) : { cells: 0 };
      await wait(20);
      const parts = png ? await P.encode(dec, state.bytes, step) : J.encode(dec);
      const url = URL.createObjectURL(new Blob(parts, { type: png ? 'image/png' : 'image/jpeg' }));
      const a = document.createElement('a');
      a.href = url; a.download = state.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      state.saved = state.rev === rev;
      setStatus(T('Сохранено: ') + state.name + (contrast ? T('. Сетка перекрашена') + (r.cells ? T(', перерисовано клеток: ') + fmt(r.cells) + '.' : T('; цвета и значки клеток не менялись.')) : T('. Перерисовано клеток: ') + fmt(r.cells) + T(', остальной файл не изменился.')), 'ok');
    } catch (e) {
      console.error(e);
      const msg = D.isMemory(e) ? T('Не получилось сохранить: браузеру не хватило памяти. Закройте другие вкладки и попробуйте ещё раз.') : T('Не получилось сохранить макет: ') + String((e && e.message) || e).slice(0, 120);
      setStatus(msg, 'error');
      const rep = D.create(T('Готовые макеты'), VERSION, { name: state.name, size: state.bytes.length });
      D.note(rep, 'Замен', String(state.edits.size));
      D.fail(rep, D.isMemory(e) ? 'memory' : 'save', msg, e);
      showDiag(rep);
    }
    D.idle();
    state.busy = false;
    renderRows();
  }

  // ---------- просмотр ----------
  function applyZoom() {
    const cv = $('holder').firstChild, stage = $('stage');
    if (!cv) return;
    const fit = Math.max(0.02, Math.min((stage.clientWidth - 40) / cv.width, (stage.clientHeight - 40) / cv.height)), s = fit * state.zoom;
    Array.prototype.forEach.call($('holder').children, function (n) {
      n.style.width = Math.round(cv.width * s) + 'px';
      n.style.height = Math.round(cv.height * s) + 'px';
    });
    $('zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
  }

  function setZoom(z, cx, cy) {
    const cv = $('holder').firstChild, stage = $('stage');
    if (!cv) return;
    z = clamp(z, 0.5, 24);
    const sr = stage.getBoundingClientRect(), px = cx === undefined ? sr.left + sr.width / 2 : cx, py = cy === undefined ? sr.top + sr.height / 2 : cy;
    const r0 = cv.getBoundingClientRect(), fx = (px - r0.left) / r0.width, fy = (py - r0.top) / r0.height;
    state.zoom = z;
    applyZoom();
    const r1 = cv.getBoundingClientRect();
    stage.scrollLeft += r1.left + fx * r1.width - px;
    stage.scrollTop += r1.top + fy * r1.height - py;
  }

  function cellAt(e) {
    const cv = $('holder').firstChild, sc = state.scan;
    if (!cv || !sc) return -1;
    const r = cv.getBoundingClientRect(), k = state.preview.k;
    const x = ((e.clientX - r.left) / r.width) * cv.width / k, y = ((e.clientY - r.top) / r.height) * cv.height / k, g = sc.grid;
    if (x < g.xs[0] || y < g.ys[0] || x >= g.xs[g.cols] || y >= g.ys[g.rows]) {
      // нажали на строку легенды?
      if (sc.legend) {
        const j = sc.legend.rows.findIndex(function (rr) { return y >= rr.y0 - 6 && y <= rr.y1 + 6 && x >= rr.x0 - 6 && x <= rr.rowX1; });
        if (j >= 0) return sc.classes.findIndex(function (c) { return c.legend === j; });
      }
      return -1;
    }
    const cx = Math.min(g.cols - 1, Math.floor((x - g.xs[0]) / g.pitch)), cy = Math.min(g.rows - 1, Math.floor((y - g.ys[0]) / g.pitch));
    return sc.cells[cy * g.cols + cx];
  }

  // ---------- подсказки по наведению ----------
  function setupHints() {
    const tip = $('tip');
    let shown = null;
    function hide() { if (shown) shown.setAttribute('aria-expanded', 'false'); shown = null; tip.hidden = true; }
    function show(btn) {
      if (shown === btn) return;
      hide();
      shown = btn;
      btn.setAttribute('aria-expanded', 'true');
      tip.textContent = btn.dataset.tip;
      tip.hidden = false;
      const r = btn.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      let top = r.bottom + 8;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 8);
      tip.style.left = Math.round(clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8)) + 'px';
      tip.style.top = Math.round(top) + 'px';
    }
    document.querySelectorAll('.hint:not(.keep), .lead').forEach(function (p) {
      if (p.id) return;
      const text = p.textContent.trim(), b = el('button', 'info', '!');
      b.type = 'button';
      b.dataset.tip = text;
      b.setAttribute('aria-label', text);
      b.setAttribute('aria-expanded', 'false');
      b.addEventListener('mouseenter', function () { show(b); });
      b.addEventListener('mouseleave', hide);
      b.addEventListener('focus', function () { show(b); });
      b.addEventListener('blur', hide);
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); show(b); });
      const target = p.previousElementSibling;
      if (target && target.tagName === 'LABEL') {
        const node = Array.prototype.find.call(target.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
        if (node) {
          const wrap = el('span', 'with-info');
          wrap.appendChild(document.createTextNode(node.nodeValue.trim()));
          wrap.appendChild(b);
          target.replaceChild(wrap, node);
        } else target.appendChild(b);
      } else if (target && /^H[23]$/.test(target.tagName)) target.appendChild(b);
      else p.parentElement.insertBefore(b, p);
      p.remove();
    });
    window.addEventListener('scroll', hide, true);
    document.addEventListener('click', function (e) { if (shown && !e.target.closest('.info')) hide(); });
  }

  // ---------- события ----------
  function init() {
    A.translateDom(document.body);
    setupHints();
    $('version').textContent = VERSION;
    document.querySelectorAll('[data-lang]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.lang === A.lang ? 'true' : 'false');
      b.addEventListener('click', function () { if (b.dataset.lang !== A.lang) { A.setLang(b.dataset.lang); location.reload(); } });
    });
    ['drop', 'emptyPick'].forEach(function (id) { $(id).addEventListener('click', function () { $('file').click(); }); });
    $('file').addEventListener('change', function (e) { load(e.target.files[0]); e.target.value = ''; });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files.length) load(e.dataTransfer.files[0]);
      else if (e.dataTransfer) setStatus(T('Перетащите сам файл из папки на компьютере. Файл из мессенджера или другой вкладки сначала сохраните на компьютер.'), 'warn');
    });
    D.guard({ section: T('Готовые макеты'), version: VERSION, status: setStatus, show: function (rep) { showDiag(rep); }, T: T });
    const crash = D.crashed();
    if (crash) { setStatus(D.crashMessage(crash, T), 'error'); showDiag(crash); }
    // ползунок шлёт десятки событий в секунду — перерисовываем не чаще кадра экрана
    let repaintQueued = false;
    function queueRepaint() {
      if (!state.scan) return;
      if (state.edits.size) changed();
      if (repaintQueued) return;
      repaintQueued = true;
      requestAnimationFrame(function () { repaintQueued = false; if (state.scan) repaintPreview(); });
    }
    $('size').addEventListener('input', function () { $('sizeOut').textContent = $('size').value + '%'; queueRepaint(); });
    $('inLegend').addEventListener('change', queueRepaint);
    $('gridContrast').addEventListener('change', function () { if (!state.scan) return; changed(); renderRows(); queueRepaint(); });
    $('resetAll').addEventListener('click', function () { state.edits.clear(); afterEdit(); });
    $('save').addEventListener('click', save);
    $('insertSave').addEventListener('click', saveInsert);
    $('labelsSave').addEventListener('click', saveLabels);
    A.symbolPicker.init(function () { return { scan: state.scan, edits: state.edits, crops: state.crops, size: +$('size').value / 100, used: usedSymbols() }; },
      function (k, sym) { if (sym) state.edits.set(k, sym); else state.edits.delete(k); afterEdit(); });
    $('panelToggle').addEventListener('click', function () {
      const hidden = document.body.classList.toggle('hide-panel');
      $('panelToggle').setAttribute('aria-pressed', hidden ? 'false' : 'true');
      applyZoom();
    });
    $('zoomIn').addEventListener('click', function () { setZoom(state.zoom * 1.5); });
    $('zoomOut').addEventListener('click', function () { setZoom(state.zoom / 1.5); });
    $('zoomFit').addEventListener('click', function () { state.zoom = 1; applyZoom(); });
    const stage = $('stage');
    stage.addEventListener('wheel', function (e) {
      if (!(e.ctrlKey || e.metaKey) || !state.scan) return;
      e.preventDefault();
      setZoom(state.zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    }, { passive: false });
    // перетаскивание двигает макет, короткое нажатие на клетку выбирает её значок
    let drag = null;
    stage.addEventListener('pointerdown', function (e) {
      if (!state.scan || e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop, moved: false };
      try { stage.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 5) drag.moved = true;
      if (drag.moved) { stage.scrollLeft = drag.l - (e.clientX - drag.x); stage.scrollTop = drag.t - (e.clientY - drag.y); }
    });
    stage.addEventListener('pointerup', function (e) {
      if (drag && !drag.moved) {
        const k = cellAt(e);
        if (k >= 0) { state.sel = -1; select(k); const li = $('symRows').children[state.order.indexOf(k)]; if (li) li.scrollIntoView({ block: 'nearest' }); }
      }
      drag = null;
    });
    stage.addEventListener('pointercancel', function () { drag = null; });
    window.addEventListener('resize', applyZoom);
    window.addEventListener('beforeunload', function (e) { if (state.edits.size && !state.saved) { e.preventDefault(); e.returnValue = ''; } });
  }

  A.symbolsApp = { state: state, load: load, save: save, maskFor: maskFor, setEdit: function (k, s) { state.edits.set(k, s); afterEdit(); }, select: select };
  init();
})(window.ALMAZ = window.ALMAZ || {});
