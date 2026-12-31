'use strict';
const $ = (s, r) => (r || document).querySelector(s),
  $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const wv = chrome.webview,
  html = document.documentElement,
  art = $('#doc'),
  sc = $('#scroll'),
  tree = $('#tree'),
  hits = $('#hits'),
  toc = $('#toc');
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const icon = (c) => el('i', '', c);

// ── Talking to the host program ──
const why = (e) => {
  const [k, name] = e.split('|');
  return L.err[k]?.(name) ?? e;
}; // the host answers with a code; the wording lives in i18n.js
let seq = 0;
const waits = new Map(),
  on = {};
const tell = (t, a) => wv.postMessage({ t, ...a });
const call = (t, a, files) =>
  new Promise((ok, no) => {
    const id = ++seq;
    waits.set(id, [ok, no]);
    const m = { id, t, ...a };
    files ? wv.postMessageWithAdditionalObjects(m, files) : wv.postMessage(m);
  });
wv.addEventListener('message', ({ data: m }) => {
  if (!m.id) return on[m.t]?.(m);
  const w = waits.get(m.id);
  waits.delete(m.id);
  m.err ? w[1](new Error(why(m.err))) : w[0](m.r);
});

// ── What is remembered ──
let L = TEXT.en,
  windowsLang = 'en';
const S = {
  lang: 'auto',
  roots: [],
  loose: [],
  open: {},
  last: [],
  pos: {},
  side: 272,
  sideOpen: true,
  theme: 'auto',
  fs: 16,
  measure: 'm',
  face: 'sans',
};
let saving;
const save = () => {
  clearTimeout(saving);
  saving = setTimeout(() => {
    const k = Object.keys(S.pos);
    k.slice(0, Math.max(0, k.length - 400)).forEach((x) => delete S.pos[x]);
    tell('save', { json: JSON.stringify({ ...S, roots: S.roots.map((r) => ({ path: r.path })) }) });
  }, 350);
};

// ── Paths ──
const base = (p) => p.slice(p.lastIndexOf('\\') + 1),
  dirOf = (p) => p.slice(0, p.lastIndexOf('\\')),
  nice = (p) => base(p).replace(/\.(md|markdown)$/i, '');
const has = (a, p) => a.some((x) => x.toLowerCase() === p.toLowerCase());
const abs = (r, f) => r.path.replace(/\\$/, '') + '\\' + f.replaceAll('/', '\\');
const under = (r, p) => (p.toLowerCase() + '\\').startsWith(r.path.toLowerCase().replace(/\\$/, '') + '\\');
function trail(p) {
  const r = S.roots.filter((x) => under(x, p)).sort((a, b) => b.path.length - a.path.length)[0];
  return r
    ? [base(r.path) || r.path, ...p.slice(r.path.length).split('\\').filter(Boolean).slice(0, -1)]
    : dirOf(p).split('\\').slice(-2);
}
function resolve(from, rel) {
  const a = /^[a-z]:[\\/]/i.test(rel) ? [] : dirOf(from).split('\\');
  for (const x of rel.split(/[\\/]/)) {
    if (x === '..') a.pop();
    else if (x && x !== '.') a.push(x);
  }
  return a.join('\\');
}

// ── Markdown to HTML ──
const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF\uD840-\uD8BF]/;
function parser(plain) {
  const md = markdownit({ html: false, breaks: true, linkify: true }),
    esc = md.utils.escapeHtml;
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  const under = md.block.ruler.__rules__.find((r) => r.name === 'lheading').fn; // three dashes under a line of text are a rule, not a heading; only "=" or four and more dashes make one
  md.block.ruler.at('lheading', (st, from, to, silent) => {
    for (let i = from + 1; i < to && !st.isEmpty(i); i++) {
      const l = st.src.slice(st.bMarks[i] + st.tShift[i], st.eMarks[i]).trim();
      if (/^(=+|-{4,})$/.test(l)) return under(st, from, to, silent);
      if (l === '---') return false;
    }
    return false;
  });
  md.block.ruler.before(
    'heading',
    'tight',
    (st, from, to, silent) => {
      // "##標題" without a space after the hashes is a heading too
      const m = /^(#{1,6})([^\s#].*?)\s*#*\s*$/.exec(st.src.slice(st.bMarks[from] + st.tShift[from], st.eMarks[from]));
      if (!m || st.sCount[from] - st.blkIndent > 3 || !(m[1].length > 1 || CJK.test(m[2][0]))) return false;
      if (silent) return true;
      const h = 'h' + m[1].length;
      st.line = from + 1;
      st.push('heading_open', h, 1).map = [from, st.line];
      Object.assign(st.push('inline', '', 0), { content: m[2], map: [from, st.line], children: [] });
      st.push('heading_close', h, -1);
      return true;
    },
    { alt: ['paragraph', 'reference', 'blockquote'] },
  );
  const ref = md.block.ruler.__rules__.find((r) => r.name === 'reference').fn; // "[見出し]: 本文" is shown as written unless what follows looks like an address
  md.block.ruler.at(
    'reference',
    (st, from, to, silent) =>
      /^\[[^\]]+\]:\s*<?(https?:|mailto:|\.{0,2}\/|#|\S+\.(md|txt|html?|png|jpe?g|svg|pdf)\b)/i.test(
        st.src.slice(st.bMarks[from] + st.tShift[from], st.eMarks[from]),
      ) && ref(st, from, to, silent),
  );
  if (plain) md.disable(['code', 'lheading']); // .txt: indentation and underlines are not formatting
  const scan = md.inline.State.prototype.scanDelims; // emphasis right next to Japanese or Chinese text, as in 「**「強調」**は」; CommonMark wants a space or punctuation there
  md.inline.State = class extends md.inline.State {
    scanDelims(at, split) {
      const r = scan.call(this, at, split),
        a = this.src[at - 1] || ' ',
        b = this.src[at + r.length] || ' ';
      if (split && (CJK.test(a) || CJK.test(b))) {
        r.can_open ||= !/\s/.test(b);
        r.can_close ||= !/\s/.test(a);
      }
      return r;
    }
  };
  md.inline.ruler.before('escape', 'var', (st, silent) => {
    const m = /^\{\{[^{}\n]{1,80}\}\}/.exec(st.src.slice(st.pos, st.pos + 90));
    if (!m) return false;
    if (!silent) st.push('var', '', 0).content = m[0];
    st.pos += m[0].length;
    return true;
  });
  md.renderer.rules.var = (t, i) => `<span class="var">${esc(t[i].content)}</span>`;
  md.inline.ruler.before('autolink', 'tag', (st, silent) => {
    const m = /^<(\/?)(br|sub|sup|kbd|u|mark|b|i|s|del|ins|small)\s*\/?>/i.exec(st.src.slice(st.pos, st.pos + 12));
    if (!m) return false;
    if (!silent) st.push('tag', '', 0).content = `<${m[1]}${m[2].toLowerCase()}>`;
    st.pos += m[0].length;
    return true;
  }); // any other angle brackets are shown as written
  md.renderer.rules.tag = (t, i) => t[i].content;
  md.core.ruler.push('lines', (st) => {
    const up = [];
    for (const t of st.tokens) {
      if (t.map && t.nesting >= 0) t.attrSet('data-l', String(t.map[0]));
      if (/_list_open$/.test(t.type)) {
        up.push([]);
        if (t.markup === ')') t.attrJoin('class', 'paren');
      } else if (t.type === 'list_item_open' && t.info) up.at(-1).push(t);
      else if (/_list_close$/.test(t.type)) {
        const a = up.pop();
        if (new Set(a.map((x) => x.info)).size > 1) a.forEach((x) => x.attrSet('value', x.info));
      } // list numbers as written; only a list of all "1." counts by itself
    }
  });
  return md;
}
const MD = parser(false),
  TXT = parser(true);
function toHtml(text, path) {
  let fm = '';
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (m && /^[\w-]+[ \t]*:/.test(m[1])) {
    fm = `<div class="fm">${MD.utils.escapeHtml(m[1])}</div>`;
    text = '\n'.repeat(m[0].split('\n').length - 1) + text.slice(m[0].length);
  }
  return fm + (/\.txt$/i.test(path) ? TXT : MD).render(text);
}

const WIDE = '\\u2190-\\u2BFF\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u{20000}-\\u{3FFFF}',
  UNIT = new RegExp(`(?!\\u3000)[${WIDE}]|[^\\s${WIDE}]+`, 'gu'); // one Chinese or Japanese character, or one run of anything else: an English word, a number
const tally = (shown) =>
  (
    shown
      .replace(/<(br|\/div)>/g, ' ')
      .replace(/<[^>]*>/g, '')
      .match(UNIT) || []
  ).length; // of the text as shown, without the Markdown signs

// ── The page ──
let cur = [],
  hist = [],
  hi = -1,
  raw = false,
  heads = [];
const dots = new Set();
const partOf = (p) => $$('.part', art).find((s) => s.path.toLowerCase() === p.toLowerCase());
function part(g, named) {
  const s = el('section', 'part');
  s.path = g.path;
  s.text = g.text;
  const shown = toHtml(g.text, g.path);
  s.count = tally(shown);
  if (raw) s.append(el('pre', 'rawtext', g.text));
  else s.innerHTML = shown;
  for (const t of $$('table', s)) {
    const w = el('div', 'tb');
    t.replaceWith(w);
    w.append(t);
  }
  for (const p of $$('pre:not(.rawtext)', s)) {
    const w = el('div', 'fence'),
      b = el('button', '', L.copy);
    p.replaceWith(w);
    w.append(p, b);
    b.onclick = () =>
      copy(p.textContent, () => {
        b.textContent = L.copied;
        setTimeout(() => (b.textContent = L.copy), 1200);
      });
  }
  for (const li of $$('li', s)) {
    const n = li.firstElementChild?.tagName === 'P' ? li.firstElementChild.firstChild : li.firstChild,
      m = n?.nodeType === 3 && /^\[([ xX])\]\s/.exec(n.data);
    if (m) {
      n.data = n.data.slice(m[0].length);
      const b = el('span', 'box' + (m[1] === ' ' ? '' : ' done'), m[1] === ' ' ? '' : '\uE73E');
      n.before(b);
      li.classList.add('task');
    }
  }
  for (const i of $$('img', s)) {
    const u = i.getAttribute('src');
    if (!/^(https?:|data:)/i.test(u))
      i.src = 'https://doc.example/i?p=' + encodeURIComponent(resolve(g.path, decodeURIComponent(u)));
  }
  if (named) {
    const h = el('p', 'part-name');
    h.append(
      trail(g.path)
        .slice(1)
        .map((x) => x + ' / ')
        .join(''),
      el('b', '', nice(g.path)),
    );
    s.prepend(h);
  }
  return s;
}
const posKey = () => cur.join('|').toLowerCase();
const keep = () => {
  if (cur.length) S.pos[posKey()] = Math.round(sc.scrollTop);
};
async function show(paths, o = {}) {
  const got = (
    await Promise.all(paths.map((path) => call('read', { path, look: 1 }).catch((e) => toast(e.message))))
  ).filter(Boolean);
  if (!got.length) return false;
  keep();
  cur = got.map((g) => g.path);
  S.last = cur;
  for (const p of cur) dots.delete(p.toLowerCase());
  if (!o.hist) {
    hist.length = hi + 1;
    hist.push(cur);
    hi = hist.length - 1;
  }
  const ps = got.map((g) => Object.assign(part(g, got.length > 1), { base: g.old ?? g.text }));
  art.replaceChildren(...ps);
  const was = { add: [], gone: 0 };
  let first;
  if (!raw)
    for (const s of ps)
      if (s.base !== s.text) {
        const d = diff(s.base, s),
          f = redline(d.add);
        first ||= f[0];
        was.add.push(...f);
        was.gone += d.gone;
      }
  lay();
  placeLines();
  art.classList.remove('in');
  void art.offsetWidth;
  art.classList.add('in');
  $('#toast').hidden = true;
  if (was.add.length || was.gone) say(L.since, was, first);
  sc.scrollTop = o.line == null ? S.pos[posKey()] || 0 : 0;
  if (o.q) {
    $('#fq').value = o.q;
    findbar(true, false);
  }
  if (o.line != null) {
    const t = $$('[data-l]', art)
      .filter((e) => +e.dataset.l <= o.line)
      .at(-1);
    if (o.q) seekFrom(t);
    else t?.scrollIntoView({ block: 'center' });
  }
  watch();
  draw();
  reveal();
  save();
  return true;
}
function lay() {
  // what follows from the text: its language, the outline, the path and the length on top
  const ps = $$('.part', art),
    t = ps.map((g) => g.text).join(''),
    many = (re) => (t.match(re) || []).length * 40 > t.length;
  art.lang = many(/[\u3041-\u30FA]/g) ? 'ja' : many(/[\u4E00-\u9FFF]/g) ? 'zh-CN' : 'en';
  document.body.classList.toggle('nodoc', !cur.length);
  $('#empty').hidden = !!cur.length;
  $('#bBack').disabled = hi < 1;
  $('#bFwd').disabled = hi >= hist.length - 1;
  const c = $('#crumb');
  c.replaceChildren();
  if (cur.length === 1) {
    const s = el('span'),
      b = el('bdi', '', trail(cur[0]).join('　/　') + '　/');
    s.append(b);
    c.append(s, el('b', '', base(cur[0])));
    c.title = cur[0];
  } else if (cur.length) {
    c.append(el('b', '', L.many(cur.length)));
    c.title = '';
  }
  if (cur.length) c.append(el('small', '', L.length(ps.reduce((n, g) => n + g.count, 0))));
  tell('title', { name: cur.length === 1 ? base(cur[0]) : cur.length ? L.many(cur.length) : '' });
  heads = raw ? [] : $$(cur.length > 1 ? '.part-name,h1,h2,h3' : 'h1,h2,h3,h4', art);
  if (heads.length > 260) heads = heads.filter((h) => !/H[34]/.test(h.tagName));
  const lv = (h) => (h.tagName === 'P' ? 0 : +h.tagName[1]),
    low = Math.min(...heads.map(lv));
  let up = [];
  toc.replaceChildren(
    ...heads.map((h) => {
      const a = el('a', '', h.tagName === 'P' ? $('b', h).textContent : h.textContent);
      while (up.length && up.at(-1) >= lv(h)) up.pop();
      a.style.setProperty('--d', Math.min(up.length, 3));
      up.push(lv(h));
      a.onclick = () => jump(h);
      return a;
    }),
  );
  html.classList.toggle('hastoc', heads.length > 1);
  spy();
  if (!$('#findbar').hidden) find(false);
}
const jump = (e) =>
  sc.scrollTo({
    top: sc.scrollTop + e.getBoundingClientRect().top - sc.getBoundingClientRect().top - 28,
    behavior: 'smooth',
  });
function spy() {
  const y = sc.getBoundingClientRect().top + 96;
  let k = -1;
  heads.forEach((h, i) => {
    if (h.getBoundingClientRect().top <= y) k = i;
  });
  if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) k = Math.max(k, 0);
  const a = toc.children[Math.max(k, 0)];
  if (a && !a.classList.contains('on')) {
    $('.on', toc)?.classList.remove('on');
    a.classList.add('on');
    const r = a.getBoundingClientRect(),
      b = toc.getBoundingClientRect();
    if (r.top < b.top) toc.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) toc.scrollTop += r.bottom - b.bottom;
  }
} // scrolls the outline by hand: scrollIntoView would stop the smooth scrolling of the page
let tick;
sc.addEventListener('scroll', () => {
  tick ||= requestAnimationFrame(() => {
    tick = 0;
    spy();
    keep();
    save();
  });
});
const go = (n) => {
  if (hist[hi + n]) {
    hi += n;
    show(hist[hi], { hist: true });
  }
};
art.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  e.preventDefault();
  const u = a.getAttribute('href'),
    s = a.closest('.part');
  if (/^(https?:|mailto:)/i.test(u)) return tell('external', { url: u });
  const [p, frag] = decodeURIComponent(u).split('#'),
    slug = (x) =>
      x
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s+/g, '-');
  if (!p) {
    const h = $$('h1,h2,h3,h4,h5,h6', s).find((x) => slug(x.textContent) === slug(frag));
    return h && jump(h);
  }
  const f = resolve(s.path, p.replace(/:\d+(-\d+)?$/, ''));
  /\.(md|markdown|txt)$/i.test(f) ? show([f]) : tell('reveal', { path: f });
});

// ── Files changed elsewhere: swap in the new text, draw a line beside what changed, put a dot on files changed since they were last read ──
const LEAF = 'p,h1,h2,h3,h4,h5,h6,li,tr,pre,.fm',
  kids = (e) => [...e.childNodes].filter((n) => !/^(UL|OL|P|DIV)$/.test(n.nodeName));
const own = (e) =>
    (e.tagName === 'LI'
      ? kids(e)
          .map((n) => n.textContent)
          .join('')
      : e.textContent
    ).trim(),
  keyOf = (e) => e.tagName + '\u0001' + own(e);
function diff(text, s) {
  // paragraphs of s that are not in text, and how many are gone
  const m = new Map();
  let gone = 0;
  for (const e of $$(LEAF, part({ path: s.path, text }))) m.set(keyOf(e), (m.get(keyOf(e)) || 0) + 1);
  const add = $$(LEAF, s).filter((e) => {
    const k = keyOf(e),
      n = m.get(k);
    if (n) m.set(k, n - 1);
    return own(e) && !n;
  });
  m.forEach((n, k) => {
    if (!k.endsWith('\u0001')) gone += n;
  });
  return { add, gone };
}
function redline(add) {
  return add.map((e) => {
    if (e.tagName === 'LI') {
      const w = $(':scope>.own', e) || el('span', 'own');
      if (!w.parentElement) {
        const k = kids(e);
        k[0]?.before(w);
        w.append(...k);
      }
      e = w;
    } else if (e.parentElement.className === 'fence') e = e.parentElement;
    e.classList.add('fresh');
    return e;
  });
}
function placeLines() {
  const left = art.getBoundingClientRect().left;
  for (const e of $$('.fresh', art)) e.style.setProperty('--dx', e.getBoundingClientRect().left - left + 20 + 'px');
}
const say = (w, d, f) =>
  toast(
    d.add.length ? w.add(d.add.length) : d.gone ? w.gone(d.gone) : w.other,
    f && (() => f.scrollIntoView({ block: 'center', behavior: 'smooth' })),
    9000,
  );
async function refresh(path) {
  const s = partOf(path);
  if (!s) return;
  let g;
  try {
    g = await call('read', { path, look: 1 });
  } catch {
    return setTimeout(
      () =>
        call('read', { path }).then(
          () => refresh(path),
          () => toast(L.moved(base(path)), null, 9000),
        ),
      800,
    );
  }
  if (g.text === s.text || !s.isConnected) return;
  const top = sc.getBoundingClientRect().top,
    a = $$('[data-l]', art).find((e) => e.getBoundingClientRect().bottom > top + 8),
    mark = a && { k: keyOf(a), y: a.getBoundingClientRect().top };
  const n = part(g, cur.length > 1);
  n.base = s.base;
  s.replaceWith(n);
  const just = raw ? { add: [], gone: 0 } : diff(s.text, n),
    all = raw ? just : diff(n.base, n),
    f = redline(just.add)[0];
  redline(all.add);
  lay();
  const b =
    mark &&
    $$('[data-l]', n)
      .filter((e) => keyOf(e) === mark.k)
      .sort(
        (x, y) => Math.abs(x.getBoundingClientRect().top - mark.y) - Math.abs(y.getBoundingClientRect().top - mark.y),
      )[0];
  if (b) sc.scrollTop += b.getBoundingClientRect().top - mark.y;
  placeLines();
  say(L.just, just, f);
}
const setDots = (all, news) => {
  for (const p of all) dots.delete(p.toLowerCase());
  for (const p of news) if (!has(cur, p)) dots.add(p.toLowerCase());
};
on.changed = async (m) => {
  setDots(m.paths, m.news);
  await Promise.all(m.paths.filter((p) => has(cur, p)).map(refresh));
  if (m.tree) await load();
  draw();
};
const watch = () =>
  tell('watch', { dirs: S.roots.map((r) => r.path), file: cur.find((p) => !S.roots.some((r) => under(r, p))) || '' });
let toastT;
function toast(text, act, ms = 4000) {
  const t = $('#toast');
  t.hidden = true;
  void t.offsetWidth;
  t.textContent = text;
  t.onclick = () => {
    t.hidden = true;
    act?.();
  };
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), ms);
}
const copy = (text, ok) => call('copy', { text }).then(ok || (() => toast(L.copied)), () => toast(L.copyFail));
const menu = (items, x, y) => {
  const m = $('#menu');
  m.replaceChildren(
    ...items.map(([i, t, f]) => {
      const b = el('button');
      b.append(icon(i), t);
      b.onclick = () => {
        m.hidePopover();
        f();
      };
      return b;
    }),
  );
  m.showPopover();
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
};
art.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const g = getSelection(),
    text = String(g).trim(),
    a = e.target.closest('a[href]'),
    it = [];
  if (text) {
    const n = g.getRangeAt(0).startContainer,
      from = n.nodeType === 1 ? n : n.parentElement,
      s = from.closest('.part'),
      l = from.closest('[data-l]');
    it.push(['\uE8C8', L.copy, () => copy(String(g))]);
    if (s)
      it.push([
        '\uE8EC',
        L.cite,
        () => copy(L.source([...trail(s.path), base(s.path)].join('/'), l ? +l.dataset.l + 1 : 0) + '\n' + text),
      ]);
  }
  if (a) it.push(['\uE71B', L.copyLink, () => copy(a.getAttribute('href'))]);
  it.push(['\uE8B3', L.selectAll, () => g.selectAllChildren(art)]);
  menu(it, e.clientX, e.clientY);
});

// ── The file list ──
let coll;
let sel = new Set(),
  lastSel = null,
  rowAt = null;
async function load() {
  await listAll();
  const kana = S.roots.some((r) => (r.files || []).some((f) => /[\u3041-\u30FA]/.test(f)));
  coll = new Intl.Collator(kana ? 'ja' : L.locale, { numeric: true, sensitivity: 'base' });
}
async function listAll() {
  await Promise.all(
    S.roots.map(async (r) => {
      try {
        const g = await call('list', { root: r.path });
        r.path = g.root;
        r.files = g.files;
        r.bad = '';
        r.more = g.more;
      } catch (e) {
        r.files = [];
        r.bad = e.message;
      }
      r.tree = { d: new Map(), f: [] };
      for (const f of r.files) {
        const a = f.split('/');
        let n = r.tree;
        for (const x of a.slice(0, -1)) {
          if (!n.d.has(x)) n.d.set(x, { d: new Map(), f: [] });
          n = n.d.get(x);
        }
        n.f.push(a.at(-1));
      }
    }),
  );
}
const dotted = (dir) => [...dots].some((k) => k.startsWith(dir.toLowerCase() + '\\'));
function fileRow(p) {
  const r = el(
    'div',
    'r file' + (has(cur, p) ? ' on' : '') + (sel.has(p) ? ' sel' : '') + (dots.has(p.toLowerCase()) ? ' new' : ''),
  );
  r.path = p;
  r.title = p;
  r.append(el('span', '', nice(p)));
  if (/\.txt$/i.test(p)) {
    $('span', r).textContent = base(p).slice(0, -4);
    r.append(el('small', '', 'txt'));
  }
  return r;
}
function branch(r, n, rel) {
  const out = [];
  for (const [name, c] of [...n.d].sort((a, b) => coll.compare(a[0], b[0]))) {
    const k = rel ? rel + '/' + name : name,
      dir = abs(r, k),
      op = !!S.open[dir];
    const d = el('div', 'r dir' + (op ? ' open' : '') + (!op && dotted(dir) ? ' new file' : ''));
    d.folder = dir;
    d.node = [r, c, k];
    d.append(icon('\uE76C'), el('span', '', name));
    out.push(d);
    if (op) {
      const w = el('div', 'kids');
      w.append(...branch(r, c, k));
      out.push(w);
    }
  }
  return out.concat([...n.f].sort((a, b) => coll.compare(a, b)).map((f) => fileRow(abs(r, rel ? rel + '/' + f : f))));
}
function draw() {
  const y = tree.scrollTop,
    out = [];
  const head = (name, key, title, x) => {
    const h = el('div', 'r root' + (S.open[key] === false ? '' : ' open'));
    h.folder = key;
    h.root = true;
    h.title = title;
    const b = el('button', 'x', '\uE711');
    b.style.fontFamily = 'var(--icon)';
    b.title = L.removeRoot;
    b.onclick = (e) => {
      e.stopPropagation();
      x();
    };
    h.append(icon('\uE76C'), el('span', '', name), b);
    out.push(h);
    return S.open[key] !== false;
  };
  if (
    S.loose.length &&
    head(L.loose, '*', '', () => {
      S.loose = [];
      draw();
      save();
    })
  ) {
    const w = el('div', 'kids');
    w.append(...S.loose.map(fileRow));
    out.push(w);
  }
  for (const r of S.roots)
    if (
      head(base(r.path) || r.path, r.path, r.path, () => {
        S.roots = S.roots.filter((x) => x !== r);
        watch();
        draw();
        save();
      })
    ) {
      const w = el('div', 'kids');
      if (r.bad) w.append(el('div', 'note', r.bad));
      else if (r.tree)
        w.append(
          ...(r.files.length ? branch(r, r.tree, '') : [el('div', 'note', L.emptyDir)]),
          ...(r.more ? [el('div', 'note', L.more(r.files.length))] : []),
        );
      out.push(w);
    }
  if (!out.length) out.push(el('div', 'note', L.keepNote));
  tree.replaceChildren(...out);
  tree.scrollTop = y;
  picked();
}
function reveal() {
  if (cur.length !== 1) return;
  const p = cur[0],
    r = S.roots.find((x) => under(x, p));
  let add = false;
  if (r) {
    let d = r.path.replace(/\\$/, '');
    for (const x of p
      .slice(d.length + 1)
      .split('\\')
      .slice(0, -1)) {
      d += '\\' + x;
      if (!S.open[d]) {
        S.open[d] = true;
        add = true;
      }
    }
  }
  if (add) draw();
  $('.file.on', tree)?.scrollIntoView({ block: 'nearest' });
}
const rows = () => $$('.r.file:not(.dir)', tree);
tree.addEventListener('click', (e) => {
  const r = e.target.closest('.r');
  if (!r) return;
  rowAt = r.path || r.folder;
  if (!r.path) {
    S.open[r.folder] = r.root ? S.open[r.folder] === false : !S.open[r.folder];
    draw();
    return save();
  }
  if (e.shiftKey && lastSel) {
    const a = rows().map((x) => x.path),
      i = a.indexOf(lastSel),
      j = a.indexOf(r.path);
    if (i >= 0) sel = new Set(a.slice(Math.min(i, j), Math.max(i, j) + 1));
    return draw();
  }
  if (e.ctrlKey) {
    if (
      !sel.size &&
      cur.length === 1 &&
      has(
        rows().map((x) => x.path),
        cur[0],
      ) &&
      cur[0] !== r.path
    )
      sel.add(cur[0]);
    sel.has(r.path) ? sel.delete(r.path) : sel.add(r.path);
    lastSel = r.path;
    return draw();
  }
  sel.clear();
  lastSel = r.path;
  show([r.path]);
});
const picked = () => {
  $('#picked').hidden = sel.size < 2;
  $('#picked span').textContent = L.selected(sel.size);
};
const inOrder = (set) => {
  const a = rows()
    .map((x) => x.path)
    .filter((p) => set.has(p));
  return a.length === set.size ? a : [...set];
};
const together = (ps) => {
  if (ps.length > 300) return toast(L.tooMany(ps.length));
  sel.clear();
  show(ps);
};
async function copyAll(ps) {
  const g = await Promise.all(ps.map((path) => call('read', { path }).catch(() => null))),
    ok = g.filter(Boolean);
  copy(ok.length === 1 ? ok[0].text : ok.map((x) => `${L.source(x.path)}\n${x.text.trim()}`).join('\n\n'), () =>
    toast(L.copiedFiles(ok.length)),
  );
}
$('#picked').onclick = (e) => {
  const a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'together') together(inOrder(sel));
  if (a === 'copy') copyAll(inOrder(sel));
  if (a === 'clear') {
    sel.clear();
    draw();
  }
};
const allIn = (r, n, rel) =>
  [...n.d]
    .sort((a, b) => coll.compare(a[0], b[0]))
    .flatMap(([k, c]) => allIn(r, c, rel ? rel + '/' + k : k))
    .concat([...n.f].sort((a, b) => coll.compare(a, b)).map((f) => abs(r, rel ? rel + '/' + f : f)));
tree.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const r = e.target.closest('.r');
  if (!r) return;
  const root = r.root && S.roots.find((x) => x.path === r.folder);
  const ps = r.path
      ? sel.has(r.path) && sel.size > 1
        ? inOrder(sel)
        : [r.path]
      : r.node
        ? allIn(...r.node)
        : root
          ? allIn(root, root.tree, '')
          : [...S.loose],
    one = r.path || (r.folder !== '*' && r.folder),
    it = [];
  if (ps.length > 1) it.push(['\uE736', L.togetherN(ps.length), () => together(ps)]);
  else if (r.path) it.push(['\uE8A5', L.open, () => show(ps)]);
  if (ps.length) it.push(['\uE8C8', L.copyText, () => copyAll(ps)]);
  it.push(['\uE71B', L.copyPath, () => copy(r.path && ps.length > 1 ? ps.join('\n') : one || ps.join('\n'))]);
  if (one) it.push(['\uE838', L.reveal, () => tell('reveal', { path: one })]);
  if (r.path && has(S.loose, r.path))
    it.push([
      '\uE711',
      L.remove,
      () => {
        S.loose = S.loose.filter((x) => x !== r.path);
        draw();
        save();
      },
    ]);
  menu(it, e.clientX, e.clientY);
});
tree.addEventListener('keydown', (e) => {
  if (!/^Arrow/.test(e.key) || e.altKey) return;
  e.preventDefault();
  const a = $$('.r', tree);
  let i = a.findIndex((r) => (r.path || r.folder) === rowAt);
  if (i < 0) i = a.findIndex((r) => r.classList.contains('on'));
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const r = a[i];
    if (r?.folder) {
      S.open[r.folder] = e.key === 'ArrowRight';
      draw();
      save();
    }
    return;
  }
  const r = a[Math.max(0, Math.min(a.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
  if (!r) return;
  rowAt = r.path || r.folder;
  r.scrollIntoView({ block: 'nearest' });
  if (r.path) show([r.path]);
});
async function addDirs(ds) {
  for (const d of ds) if (!S.roots.some((r) => r.path.toLowerCase() === d.toLowerCase())) S.roots.push({ path: d });
  await load();
  watch();
  draw();
  save();
}
async function openAll(ds, fs) {
  if (ds.length) await addDirs(ds);
  fs = fs.filter((p) => /\.(md|markdown|txt)$/i.test(p) || fs.length === 1);
  for (const p of fs) if (!has(S.loose, p) && !S.roots.some((r) => under(r, p))) S.loose.push(p);
  if (fs.length) {
    await show([fs[0]]);
    if (fs.length > 1) {
      sel = new Set(fs);
      draw();
    }
  } else if (ds.length && !cur.length) {
    const r = S.roots.find((x) => x.path.toLowerCase() === ds[0].toLowerCase()),
      a = r?.tree ? allIn(r, r.tree, '') : [];
    if (a.length) show([a[0]]);
  }
}
let opened = false;
on.open = (m) => (opened = true) && openAll(m.dir ? [m.path] : [], m.dir ? [] : [m.path]);
const pickDir = async () => {
    const p = await call('pickFolder');
    if (p) openAll([p], []);
  },
  pickFile = async () => {
    const p = await call('pickFile');
    if (p.length) openAll([], p);
  };

// ── Searching names and text ──
const q = $('#q');
let qT;
function paint(e, text, k) {
  const low = text.toLowerCase(),
    w = k.toLowerCase();
  let i = 0;
  for (let j; (j = low.indexOf(w, i)) >= 0; i = j + w.length)
    e.append(text.slice(i, j), el('mark', '', text.slice(j, j + w.length)));
  e.append(text.slice(i));
  return e;
}
const tidy = (s, k) =>
  /[*#`|]/.test(k) ? s : s.replace(/\*\*|`/g, '').replace(/^(…?)\s*(?:#{1,6}\s+|[-*+]\s+|\|\s*)/, '$1');
function hit(p, k, count) {
  const h = el('div', 'hit'),
    t = el('div', 't');
  h.path = p;
  h.title = p;
  t.append(paint(el('b'), nice(p), k), el('span', '', trail(p).slice(1).join(' / ')));
  if (count) t.append(el('em', '', count));
  h.append(t);
  return h;
}
q.oninput = () => {
  const k = q.value.trim();
  $('#qx').hidden = !k;
  tree.hidden = !!k;
  hits.hidden = !k;
  clearTimeout(qT);
  if (!k) return hits.replaceChildren();
  const all = [...S.loose, ...S.roots.flatMap((r) => (r.files || []).map((f) => abs(r, f)))].filter(
      (p, i, a) => a.indexOf(p) === i,
    ),
    names = all.filter((p) => nice(p).toLowerCase().includes(k.toLowerCase())).slice(0, 30),
    out = [];
  if (names.length) out.push(el('div', 'gh', L.names), ...names.map((p) => hit(p, k)));
  const wait = el('div', 'gh', L.searching);
  hits.replaceChildren(...out, wait);
  hits.scrollTop = 0;
  qT = setTimeout(async () => {
    const r = await call('search', { q: k, files: all });
    if (!r || q.value.trim() !== k) return;
    wait.textContent = r.files ? L.inText(r.files, r.hits.length) : names.length ? L.noText : L.none;
    hits.append(
      ...r.hits.map((x) => {
        const h = hit(x.path, k, x.count);
        for (const l of x.lines) {
          const d = paint(el('div', 'ln'), tidy(l.s, k), k);
          d.line = l.n;
          h.append(d);
        }
        return h;
      }),
    );
  }, 160);
};
hits.onclick = (e) => {
  const h = e.target.closest('.hit');
  if (!h) return;
  $('.sel', hits)?.classList.remove('sel');
  h.classList.add('sel');
  const l = e.target.closest('.ln'),
    k = q.value.trim(),
    inText = $('.ln', h);
  show([h.path], inText ? { line: (l || inText).line, q: k } : {});
};
q.onkeydown = (e) => {
  if (e.key === 'Escape') {
    q.value = '';
    q.oninput();
    q.blur();
  }
  if (/^(Enter|ArrowDown|ArrowUp)$/.test(e.key)) {
    e.preventDefault();
    const a = $$('.hit', hits);
    if (!a.length) return;
    const i = a.findIndex((x) => x.classList.contains('sel')),
      n = a[Math.max(0, Math.min(a.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1)))];
    n.scrollIntoView({ block: 'nearest' });
    n.click();
    q.focus();
  }
};
$('#qx').onclick = () => {
  q.value = '';
  q.oninput();
  q.focus();
};

// ── Finding in the page ──
let found = [],
  at = 0;
function find(move) {
  const k = $('#fq').value.toLowerCase();
  found = [];
  CSS.highlights.delete('hit');
  CSS.highlights.delete('cur');
  if (k) {
    const w = document.createTreeWalker(art, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('button') ? 2 : 1)),
      ns = [];
    let s = '',
      last;
    for (let n; (n = w.nextNode());) {
      const b = n.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,.fm');
      if (b !== last) {
        s += '\0';
        last = b;
      }
      ns.push([s.length, n]);
      s += n.data;
    }
    const low = s.toLowerCase(),
      spot = (i) => {
        let a = 0,
          b = ns.length - 1;
        while (a < b) {
          const m = (a + b + 1) >> 1;
          if (ns[m][0] <= i) a = m;
          else b = m - 1;
        }
        return [ns[a][1], Math.min(i - ns[a][0], ns[a][1].length)];
      };
    for (let i = low.indexOf(k); i >= 0 && found.length < 5000; i = low.indexOf(k, i + k.length)) {
      const r = new Range(),
        a = spot(i),
        b = spot(i + k.length - 1);
      r.setStart(...a);
      r.setEnd(b[0], b[1] + 1);
      found.push(r);
    }
    if (found.length) CSS.highlights.set('hit', new Highlight(...found));
  }
  if (move) {
    const y = sc.getBoundingClientRect().top;
    at = Math.max(
      0,
      found.findIndex((r) => r.getBoundingClientRect().bottom > y),
    );
    step(0);
  } else step(0, true);
}
function step(n, still) {
  $('#fn').textContent = found.length
    ? `${(at = (at + n + found.length) % found.length) + 1} / ${found.length}`
    : $('#fq').value
      ? L.zero
      : '';
  if (!found.length) return;
  const r = found[at],
    h = new Highlight(r);
  h.priority = 1;
  CSS.highlights.set('cur', h);
  if (still) return;
  const b = r.getBoundingClientRect(),
    p = sc.getBoundingClientRect();
  if (b.top < p.top + 60 || b.bottom > p.bottom - 40) sc.scrollTop += b.top - p.top - p.height * 0.38;
}
function seekFrom(e) {
  if (!found.length) return e?.scrollIntoView({ block: 'center' });
  const i = found.findIndex(
    (r) => e && (e.contains(r.startContainer) || e.compareDocumentPosition(r.startContainer) & 4),
  );
  at = Math.max(0, i);
  step(0);
}
function findbar(open, focus = true) {
  $('#findbar').hidden = !open;
  if (open) {
    const t = String(getSelection()).trim();
    if (focus && t && t.length < 80 && !t.includes('\n')) $('#fq').value = t;
    if (focus) {
      $('#fq').focus();
      $('#fq').select();
    }
    find(false);
  } else {
    CSS.highlights.delete('hit');
    CSS.highlights.delete('cur');
    found = [];
  }
}
$('#fq').oninput = () => find(true);
$('#findbar').onsubmit = (e) => {
  e.preventDefault();
  step(1);
};
$('#fPrev').onclick = () => step(-1);
$('#fx').onclick = () => findbar(false);
$('#bFind').onclick = () => findbar($('#findbar').hidden);

// ── Language ──
function speak() {
  // fills the fixed words by their data-* names and hands the host the ones for its title and dialogs
  L = TEXT[S.lang] || TEXT[langOf(windowsLang)];
  html.lang = L.locale;
  for (const e of $$('[data-t]')) e.textContent = L[e.dataset.t];
  for (const e of $$('[data-ph]')) e.placeholder = L[e.dataset.ph];
  for (const e of $$('[data-al]')) e.ariaLabel = L[e.dataset.al];
  for (const e of $$('[data-ti]')) {
    e.ariaLabel = L[e.dataset.ti];
    e.title = L[e.dataset.ti] + (e.dataset.key ? '\u2003' + e.dataset.key : '');
  }
  const { app, pickFiles, docs, all, openDir, docType, about } = L;
  tell('words', { app, pickFiles, docs, all, openDir, docType, about });
}
async function switchLang() {
  speak();
  $('#toast').hidden = true;
  if (cur.length) rebuild();
  else lay();
  await load();
  draw();
  if (q.value.trim()) q.oninput();
}

// ── Appearance ──
const night = matchMedia('(prefers-color-scheme: dark)');
function look() {
  const dark = S.theme === 'dark' || (S.theme === 'auto' && night.matches);
  Object.assign(html.dataset, { theme: dark ? 'dark' : 'light', measure: S.measure, face: S.face });
  html.style.setProperty('--fs', S.fs + 'px');
  html.style.setProperty('--side', S.side + 'px');
  document.body.classList.toggle('noside', !S.sideOpen);
  $('#fsv').value = S.fs;
  for (const g of $$('.seg'))
    for (const b of $$('button', g)) b.setAttribute('aria-pressed', S[g.dataset.key] === b.dataset.v);
  tell('theme', { dark, frame: getComputedStyle(html).getPropertyValue('--frame').trim() });
}
const size = (n) => {
  S.fs = Math.max(12, Math.min(26, n));
  look();
  placeLines();
  save();
};
night.onchange = look;
$('#pop').onclick = (e) => {
  const b = e.target.closest('button'),
    g = b?.closest('.seg');
  if (b?.dataset.fs) size(S.fs + +b.dataset.fs);
  if (g) {
    S[g.dataset.key] = b.dataset.v;
    look();
    if (g.dataset.key === 'lang') switchLang();
    save();
  }
};
$('#reg').onclick = () => {
  $('#pop').hidePopover();
  tell('register');
};
$('#bAa').onclick = () => $('#pop').togglePopover();
$('#bSide').onclick = () => {
  S.sideOpen = !S.sideOpen;
  look();
  save();
};
$('#bBack').onclick = () => go(-1);
$('#bFwd').onclick = () => go(1);
$('#bReveal').onclick = () => cur[0] && tell('reveal', { path: cur[0] });
$('#bRaw').onclick = () => {
  raw = !raw;
  $('#bRaw').setAttribute('aria-pressed', raw);
  rebuild();
};
function rebuild() {
  const gs = $$('.part', art);
  art.replaceChildren(
    ...gs.map((g) => {
      const n = Object.assign(part(g, gs.length > 1), { base: g.base });
      if (!raw && n.base !== n.text) redline(diff(n.base, n).add);
      return n;
    }),
  );
  lay();
  placeLines();
}
$('#addDir').onclick = pickDir;
$('#addFile').onclick = pickFile;
$('#empty').onclick = (e) => {
  const d = e.target.dataset.do;
  if (d) (d === 'dir' ? pickDir : pickFile)();
};
for (const [id, t] of [
  ['#wMin', 'min'],
  ['#wMax', 'max'],
  ['#wClose', 'close'],
])
  $(id).onclick = () => tell(t);
on.win = (m) => ($('#wMax i').textContent = m.max ? '\uE923' : '\uE922');
$('#grip').onpointerdown = (e) => {
  e.target.setPointerCapture(e.pointerId);
  document.body.classList.add('drag-side');
  e.target.onpointermove = (m) => {
    S.side = Math.max(200, Math.min(520, m.clientX));
    html.style.setProperty('--side', S.side + 'px');
  };
  e.target.onpointerup = () => {
    e.target.onpointermove = null;
    document.body.classList.remove('drag-side');
    save();
  };
};
addEventListener('blur', () => document.body.classList.add('blur'));
addEventListener('focus', () => document.body.classList.remove('blur'));
addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      size(S.fs - Math.sign(e.deltaY));
    }
  },
  { passive: false },
);
addEventListener('mouseup', (e) => {
  if (e.button === 3) go(-1);
  if (e.button === 4) go(1);
});
let deep = 0;
addEventListener('dragenter', (e) => {
  e.preventDefault();
  deep++;
  document.body.classList.add('dropping');
});
addEventListener('dragleave', () => {
  if (--deep <= 0) {
    deep = 0;
    document.body.classList.remove('dropping');
  }
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  deep = 0;
  document.body.classList.remove('dropping');
  if (!e.dataTransfer.files.length) return;
  const l = await call('drop', {}, e.dataTransfer.files);
  openAll(
    l.filter((x) => x.dir).map((x) => x.path),
    l.filter((x) => !x.dir).map((x) => x.path),
  );
});
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase(),
    c = e.ctrlKey && !e.altKey,
    done = (f) => {
      e.preventDefault();
      f();
    };
  if (c && (k === 'k' || k === 'p'))
    done(() => {
      S.sideOpen = true;
      look();
      q.focus();
      q.select();
    });
  else if (c && k === 'f') done(() => cur.length && findbar(true));
  else if (c && k === 'b') done(() => $('#bSide').click());
  else if (c && k === 'o') done(e.shiftKey ? pickDir : pickFile);
  else if (c && (k === '=' || k === '+' || k === ';')) done(() => size(S.fs + 1));
  else if (c && k === '-') done(() => size(S.fs - 1));
  else if (c && k === '0') done(() => size(16));
  else if (c && k === 'w') done(() => tell('close'));
  else if (e.altKey && k === 'arrowleft') done(() => go(-1));
  else if (e.altKey && k === 'arrowright') done(() => go(1));
  else if (k === 'f3') done(() => step(e.shiftKey ? -1 : 1));
  else if (k === 'enter' && e.shiftKey && e.target.id === 'fq') done(() => step(-1));
  else if (k === 'escape') {
    if (!$('#findbar').hidden) findbar(false);
    else if (sel.size) {
      sel.clear();
      draw();
    }
  } else if (e.target.tagName !== 'INPUT' && document.activeElement !== sc) {
    const h = sc.clientHeight * 0.88,
      by = {
        pagedown: h,
        pageup: -h,
        ' ': e.target.tagName === 'BUTTON' ? 0 : e.shiftKey ? -h : h,
        home: -1e7,
        end: 1e7,
        arrowdown: e.target === tree ? 0 : 64,
        arrowup: e.target === tree ? 0 : -64,
      }[k];
    if (by && !e.ctrlKey && !e.altKey)
      done(() => sc.scrollBy({ top: by, behavior: Math.abs(by) > 1e6 ? 'auto' : 'smooth' }));
  }
});

(async () => {
  const r = await call('init');
  try {
    Object.assign(S, JSON.parse(r.state || '{}'));
  } catch {}
  windowsLang = r.lang;
  on.win(r);
  speak();
  look();
  lay();
  draw();
  await load();
  draw();
  watch();
  if (!opened && S.last?.length) await show(S.last);
  document.body.classList.add('ready');
  const n = await call('news');
  setDots([], n);
  if (n.length) draw();
})();
