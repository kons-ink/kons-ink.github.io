// The live page: libkons, compiled to WebAssembly, draws a book into a canvas. Nothing loads
// until the reader asks for a page. A book the reader opens stays in the browser.
const base = new URL('.', import.meta.url);
const bytes = async name => {
  const r = await fetch(new URL(name, base));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};
const OPTIONS = [[8, 1], [9, 1], [10, 0], [11, 1], [12, 1], [13, 0], [14, 75]]; // Kons's policy, see kons.h; no dithering on screens
const ASPECT = 1448 / 1072;
const LIMIT = 200e6; // the largest file we try to open

/** libkons and its fonts, for one page size. */
class Engine {
  static async load() {
    const [code, regular, italic, display, css, bar, en] = await Promise.all(
      ['libkons.wasm', 'ebgaramond-regular.ttf', 'ebgaramond-italic.ttf', 'archivo-black.ttf', 'theme.css', 'bar.svg', 'hyph-en-us.txt'].map(bytes));
    const e = new Engine();
    e.module = await WebAssembly.compile(code);
    e.assets = { regular, italic, display, css, bar, en, bold: null };
    await e.start();
    return e;
  }

  // A fresh instance: also how we recover after a book libkons cannot survive.
  async start() {
    const bad = () => 8; // EBADF: libkons does no input or output
    const wasi = new Proxy({}, { get: (_, n) => n === 'proc_exit' ? () => { throw new Error('exit'); } : bad, has: () => true });
    const imports = {};
    for (const i of WebAssembly.Module.imports(this.module)) (imports[i.module] ??= {})[i.name] = wasi[i.name];
    this.k = (await WebAssembly.instantiate(this.module, imports)).exports;
    this.k._initialize?.();
    const a = this.assets;
    this.fonts = {};
    for (const f of ['regular', 'italic', 'bold', 'display', 'css', 'bar', 'en']) if (a[f]) this.fonts[f] = this.put(a[f]);
    this.engine = 0; this.doc = 0; this.chapter = 0; this.pixels = 0; this.book = null;
  }

  put(data) {
    if (typeof data === 'string') data = new TextEncoder().encode(data);
    const p = this.k.wasm_alloc(data.length || 1);
    if (!p) throw new Error('out of memory');
    new Uint8Array(this.k.memory.buffer, p, data.length).set(data);
    return [p, data.length];
  }
  // Calls fn with strings copied in, and frees them again.
  with(fn, ...strings) {
    const s = strings.map(x => this.put(x));
    const r = fn(...s.flat());
    s.forEach(([p]) => this.k.wasm_free(p));
    return r;
  }

  close() {
    const k = this.k;
    if (this.chapter) k.kons_chapter_free(this.chapter);
    if (this.doc) k.kons_doc_close(this.doc);
    if (this.engine) k.kons_engine_free(this.engine);
    if (this.pixels) k.wasm_free(this.pixels);
    this.chapter = this.doc = this.engine = this.pixels = 0;
  }

  /** Opens the current book for a page of w x h pixels with text of `body` pixels. */
  open(w, h, body) {
    const k = this.k, f = this.fonts;
    this.close();
    this.w = w; this.h = h;
    const e = this.engine = k.kons_engine_new(w, h, body);
    if (!e) throw new Error('engine');
    k.kons_engine_set_layout(e, body, Math.round(w * 60 / 1072), Math.round(w * 130 / 1072), Math.round(w * 100 / 1072), 145);
    for (const [key, v] of OPTIONS) k.kons_engine_set_option(e, key, v);
    ['regular', 'italic', 'bold', null, 'display'].forEach((n, face) => f[n] && k.kons_fonts_add(e, face, ...f[n]));
    k.kons_theme_load(e, ...f.css);
    this.with((n, nl) => k.kons_theme_add_image(e, n, nl, ...f.bar), 'bar.svg');
    this.with((n, nl) => k.kons_hyph_add(e, n, nl, ...f.en, 2, 3), 'en');
    this.doc = k.kons_doc_open(e, ...this.book);
    if (!this.doc) throw new Error('not a book');
    this.set('title', this.meta(1)); this.set('author', this.meta(2));
    this.pixels = k.wasm_alloc(w * h);
    this.count = k.kons_doc_chapter_count(this.doc);
    this.index = -1;
  }
  set(name, value) { this.with((a, b, c, d) => this.k.kons_engine_set_string(this.engine, a, b, c, d), name, value); }
  meta(key) {
    const k = this.k, out = k.wasm_alloc(8);
    const ok = k.kons_doc_get_meta(this.doc, key, out) === 0;
    const [p, n] = new Uint32Array(k.memory.buffer, out, 2);
    const s = ok ? new TextDecoder().decode(new Uint8Array(k.memory.buffer, p, n)) : '';
    k.wasm_free(out);
    return s;
  }

  /** Lays out chapter i; returns false when it cannot be read. */
  go(i) {
    if (i === this.index) return true;
    if (this.chapter) this.k.kons_chapter_free(this.chapter);
    this.chapter = this.k.kons_chapter_layout(this.doc, i);
    this.index = this.chapter ? i : -1;
    return !!this.chapter;
  }
  pages() { return this.k.kons_chapter_page_count(this.chapter); }
  offset(page) { return this.k.kons_page_offset(this.chapter, page); }
  pageFor(offset) { return this.k.kons_chapter_page_for_offset(this.chapter, offset); }
  render(page, folio) {
    this.set('folio', String(folio));
    if (this.k.kons_page_render(this.doc, this.chapter, page, this.pixels, this.w) !== 0) throw new Error('render');
    return new Uint8Array(this.k.memory.buffer, this.pixels, this.w * this.h);
  }
}

class Live {
  constructor(root) {
    this.root = root;
    this.sheet = root.closest('.sheet');
    this.picture = this.sheet.querySelector('img');
    this.say = this.sheet.querySelector('[data-say]');
    this.t = root.dataset; // the words, in the page's language
    this.note = this.say.innerHTML; // what the line under the book says when nothing is happening
    this.at = { chapter: 0, page: 0 }; this.lengths = [];
    this.buttons = {};
    for (const [what, by] of [['back', -1], ['next', 1]]) {
      const b = this.buttons[what] = root.querySelector(`[data-do=${what}]`);
      b.addEventListener('click', () => { if (b.getAttribute('aria-disabled') !== 'true') this.run(() => this.turn(by)); });
    }
    this.ends(true, false); // the picture is the first page
    this.file = root.querySelector('input[type=file]');
    this.sheet.querySelector('[data-do=open]').addEventListener('click', () => this.file.click());
    this.file.addEventListener('change', () => { const f = this.file.files[0]; this.file.value = ''; if (f) { this.sheet.scrollIntoView({ block: 'start' }); this.run(() => this.own(f)); } });
    // The invitation at the foot of the page opens the same picker.
    for (const a of document.querySelectorAll('[data-own]')) a.addEventListener('click', e => { e.preventDefault(); this.file.click(); });
    this.page = document.createElement('div');
    this.page.className = 'page'; this.page.tabIndex = 0; this.page.setAttribute('role', 'group'); this.page.setAttribute('aria-label', this.t.label);
    this.picture.replaceWith(this.page); this.page.append(this.picture);
    // A swipe turns the page; up and down stays with the browser (touch-action in style.css).
    let from = null, swiped = false;
    this.page.addEventListener('pointerdown', e => { swiped = false; from = e.isPrimary && e.pointerType !== 'mouse' ? [e.clientX, e.clientY] : null; });
    this.page.addEventListener('pointercancel', () => { from = null; });
    this.page.addEventListener('pointerup', e => {
      if (!from || !e.isPrimary) return;
      const dx = e.clientX - from[0], dy = e.clientY - from[1];
      from = null;
      if (Math.abs(dx) < 30 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
      swiped = true; // no tap after a swipe
      this.run(() => this.turn(dx < 0 ? 1 : -1));
    });
    this.page.addEventListener('click', e => { if (swiped) { swiped = false; return; } const r = this.page.getBoundingClientRect(); this.run(() => this.turn(e.clientX - r.left < r.width / 3 ? -1 : 1)); });
    this.page.addEventListener('keydown', e => {
      const by = { ArrowRight: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, PageUp: -1 }[e.key];
      if (by && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); this.run(() => this.turn(by)); }
    });
    this.sheet.addEventListener('dragover', e => e.preventDefault());
    this.sheet.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) this.run(() => this.own(f)); });
    let width = innerWidth, wait;
    addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; clearTimeout(wait); wait = setTimeout(() => this.canvas && this.page.clientWidth && this.run(() => this.resize()), 200); });
    root.hidden = false; this.sheet.querySelector('.invite').hidden = false;
  }

  // One thing at a time: a second press while loading is ignored.
  async run(fn) {
    if (this.busy) return;
    this.busy = true;
    try { await fn(); } catch (e) { console.error(e); await this.fail(); } finally { this.busy = false; }
  }
  async fail() {
    this.say.textContent = this.canvas || this.lib ? this.t.bad : this.t.offline;
    if (!this.lib) return;
    await this.lib.start(); // the old instance may be in any state
    if (this.good) { this.lib.book = this.lib.put(this.good); this.lengths = []; this.setup(); this.show(false); }
  }

  size() {
    const css = this.page.clientWidth, dpr = Math.min(devicePixelRatio || 1, 3);
    const w = Math.max(240, Math.min(1600, Math.round(css * dpr)));
    // The inkBOOK's proportions, but never under 16 px on a phone.
    return [w, Math.round(w * ASPECT), Math.round(Math.max(w * 41 / 1072, 16 * w / css))];
  }
  setup() { this.lib.open(...this.size()); this.lengths = []; }

  async ready() {
    if (this.lib) return;
    this.say.textContent = this.t.loading;
    const [lib, book] = await Promise.all([Engine.load(), bytes(this.t.book)]);
    this.lib = lib; this.good = book;
    lib.book = lib.put(book);
    this.setup();
  }

  // Pages before chapter i, so the page number counts through the book.
  before(i) {
    let n = 0;
    for (let c = 0; c < i; c++) {
      if (this.lengths[c] === undefined) this.lengths[c] = this.lib.go(c) ? this.lib.pages() : 0;
      n += this.lengths[c];
    }
    return n;
  }
  // Back rests on the first page and Next on the last; they keep the focus, so not `disabled`.
  ends(first, last) {
    this.buttons.back.setAttribute('aria-disabled', first);
    this.buttons.next.setAttribute('aria-disabled', last);
  }
  linear(i) { return this.lib.k.kons_doc_chapter_linear(this.lib.doc, i) !== 0; }

  async turn(by) {
    await this.ready();
    const lib = this.lib;
    let { chapter, page } = this.at;
    if (!lib.go(chapter)) throw new Error('chapter');
    page += by;
    if (page < 0 || page >= lib.pages()) {
      let c = chapter + by;
      while (c >= 0 && c < lib.count && !(this.linear(c) && lib.go(c))) c += by;
      if (c < 0 || c >= lib.count) { page = this.at.page; lib.go(chapter); this.say.textContent = by < 0 ? this.t.first : this.t.last; if (this.canvas) return; } // the first press still swaps the picture for the live page
      else { chapter = c; page = by < 0 ? lib.pages() - 1 : 0; }
    }
    this.at = { chapter, page }; this.place = null;
    this.show();
  }

  // A new width: lay the book out again and stay at the same place.
  async resize() {
    await this.ready();
    this.lib.go(this.at.chapter);
    const place = this.place ??= this.lib.offset(this.at.page); // kept through several resizes, so it doesn't drift
    this.setup();
    if (!this.lib.go(this.at.chapter)) throw new Error('chapter');
    this.at.page = this.lib.pageFor(place);
    this.show();
  }

  async own(file) {
    if (file.size > LIMIT) { this.say.textContent = this.t.bad; return; }
    await this.ready();
    const lib = this.lib, data = new Uint8Array(await file.arrayBuffer());
    if (!lib.assets.bold) { lib.assets.bold = await bytes('ebgaramond-bold.ttf'); lib.fonts.bold = lib.put(lib.assets.bold); }
    const old = lib.book, at = this.at;
    lib.close();
    lib.book = lib.put(data);
    try {
      this.setup();
      let c = 0;
      while (c < lib.count && !(this.linear(c) && lib.go(c))) c++;
      if (c >= lib.count) throw new Error('empty');
      this.at = { chapter: c, page: 0 }; this.place = null;
      this.show();
    } catch (e) { this.at = at; throw e; } // fail() puts the previous book back
    this.good = data;
    lib.k.wasm_free(old[0]);
  }

  show(speak = true) {
    const lib = this.lib, { chapter, page } = this.at;
    const folio = this.before(chapter) + page + 1;
    lib.go(chapter);
    const gray = lib.render(page, folio);
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.setAttribute('role', 'img');
      this.picture.replaceWith(this.canvas);
    }
    const { w, h } = lib;
    this.canvas.width = w; this.canvas.height = h;
    const cx = this.canvas.getContext('2d'), image = cx.createImageData(w, h), out = new Uint32Array(image.data.buffer);
    for (let i = 0; i < out.length; i++) out[i] = 0xff000000 | gray[i] * 0x010101;
    cx.putImageData(image, 0, 0);
    this.canvas.setAttribute('aria-label', `${lib.meta(1)}, ${this.t.page} ${folio}`);
    let first = page === 0, last = page === lib.pages() - 1;
    for (let c = 0; first && c < chapter; c++) if (this.linear(c)) first = false;
    for (let c = chapter + 1; last && c < lib.count; c++) if (this.linear(c)) last = false;
    this.ends(first, last);
    if (speak) { this.say.innerHTML = this.note; this.root.querySelector('[data-at]').textContent = `${this.t.page} ${folio}`; }
  }
}

if (typeof WebAssembly === 'object') for (const root of document.querySelectorAll('.live')) new Live(root);
