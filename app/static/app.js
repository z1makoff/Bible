"use strict";

const SECTIONS = [
  ["Пятикнижие", ["Gen", "Exod", "Lev", "Num", "Deut"]],
  ["Исторические книги", ["Josh", "Judg", "Ruth", "1Sam", "2Sam", "1Kgs", "2Kgs", "1Chr", "2Chr", "Ezra", "Neh", "Esth"]],
  ["Учительные книги", ["Job", "Ps", "Prov", "Eccl", "Song"]],
  ["Пророки", ["Isa", "Jer", "Lam", "Ezek", "Dan", "Hos", "Joel", "Amos", "Obad", "Jonah", "Mic", "Nah", "Hab", "Zeph", "Hag", "Zech", "Mal"]],
];
const STATUS = { draft: "черновик", ready: "подготовлена", reviewed: "проверена вами" };
const KIND = { word: "слово", name: "имя собственное", divine: "имя или титул божества", function: "служебное слово",
  keep: "не переводится нигде" };
const NO_SPACE_BEFORE = new Set([".", ",", ";", ":", "!", "?", "»", "“", "›", ")", "…"]);
const NO_SPACE_AFTER = new Set(["«", "„", "‹", "("]);

// Книги, целиком дошедшие только на геэзе: свой трактат на столе, свой адрес, слой геэза вместо еврейского.
const GEEZ_BOOKS = {
  "1En": { route: "enoch", tract: "enoch", title: "Книга Еноха", build: "build_enoch.py" },
  Jub: { route: "jubilees", tract: "jub", title: "Книга Юбилеев", build: "build_jubilees.py",
    base: "текст на геэзе по критическому изданию VanderKam 1989 (набор Ran HaCohen, Beta maṣāḥǝft)" },
};

const state = { books: [], byId: {}, prepared: {}, progress: {}, settings: {}, chapter: null, selected: null, returnTo: null };
const $ = (sel) => document.querySelector(sel);

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// На сайте без сервера (телефон) те же запросы обслуживает local.js.
const LOCAL = typeof LocalApi !== "undefined";

async function api(path, body) {
  if (LOCAL) return LocalApi.call(path, body);
  const res = await fetch(path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "ошибка сервера");
  return data;
}

function times(n) {
  const d = n % 10, h = n % 100;
  return `${n} ${d >= 2 && d <= 4 && (h < 12 || h > 14) ? "раза" : "раз"}`;
}

function refLabel(ref) {
  const [b, c, v] = ref.split(".");
  const name = state.byId[b]?.name || b;
  if (c === "0" && state.byId[b]?.prologue) return v ? `${name}, вступление ${v}` : `${name}, вступление`;
  return v ? `${name} ${c}:${v}` : `${name} ${c}`;
}

function hashBook(book) {
  return GEEZ_BOOKS[book]?.route || book;
}

// Номер первой главы: 0, если у книги есть вступление (Юбилеи).
function firstChapter(book) {
  return state.byId[book]?.prologue ? 0 : 1;
}

function chapterLabel(book, c) {
  return c === 0 && state.byId[book]?.prologue ? "Вступление" : String(c);
}

function refLink(ref) {
  const [b, c, v] = ref.split(".");
  return `<a href="#/${hashBook(b)}/${c}/${v}">${esc(refLabel(ref))}</a>`;
}

function evidenceHtml(ev) {
  return /^[1-3]?[A-Za-z]+\.\d+\.\d+$/.test(ev) ? refLink(ev) : esc(ev);
}

// Номера подготовленных глав одной строкой: 1–3, 5.
function preparedSpan(book) {
  const nums = Object.keys(state.prepared[book] || {}).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!nums.length) return "";
  const parts = [];
  let start = nums[0], prev = nums[0];
  for (const n of nums.slice(1)) {
    if (n === prev + 1) { prev = n; continue; }
    parts.push(start === prev ? String(start) : `${start}–${prev}`);
    start = prev = n;
  }
  parts.push(start === prev ? String(start) : `${start}–${prev}`);
  return parts.join(", ");
}

// ---------- стол ----------

// Трактаты на столе. Открытый трактат помнится в state.tract: возвращаясь на стол,
// он анимацией закрывается.
function deskTracts() {
  const done = Object.entries(state.prepared).reduce((n, [id, chs]) => n + (GEEZ_BOOKS[id] ? 0 : Object.keys(chs).length), 0);
  const read = Object.keys(state.progress).length;
  const last = state.settings.last;
  let cont = null;
  if (last) {
    const [b, c, v] = last.split(".");
    cont = { label: `Продолжить: ${refLabel(last)}`, href: `#/${hashBook(b)}/${c}${v ? "/" + v : ""}` };
  }
  const enochSpan = preparedSpan("1En");
  const jubSpan = preparedSpan("Jub");
  return [
    { id: "ot", title: "Танах", sub: "Ветхий Завет", kind: "codex", href: "#/ot",
      info: [`подготовлено глав: ${done}`, read ? `прочитано: ${read}` : ""].filter(Boolean).join(" · "), cont },
    { id: "enoch", title: "Книга Еноха", sub: "1 Енох", kind: "scroll", href: "#/enoch",
      info: enochSpan ? `главы ${enochSpan}` : "перевод не начат" },
    { id: "jub", title: "Юбилеи", sub: "Книга Юбилеев", kind: "codex", href: "#/jubilees",
      info: jubSpan ? `главы ${jubSpan}` : "перевод не начат" },
  ];
}

function animateMain(cls) {
  const m = $("#main");
  m.classList.remove("from-desk", "view-fade", "turn-next", "turn-prev");
  if (!cls) return;
  void m.offsetWidth;
  m.classList.add(cls);
}

function renderDesk() {
  document.body.classList.remove("leaving-to-desk");
  $("#where").hidden = true;
  $("#toggles").hidden = true;
  $("#tractLink").hidden = true;
  closeCard();
  animateMain(null);
  document.body.classList.add("on-desk");
  const from = state.tract;
  state.tract = null;
  document.title = "Читалка";
  Desk.show($("#main"), deskTracts(), { from, local: LOCAL, onOpen: (href) => { location.hash = href; } });
}

// Уход со стола в трактат: стол убирается, шапка и страница трактата плавно проявляются.
function enterTract(tract, showLink) {
  document.body.classList.remove("leaving-to-desk");
  const fromDesk = document.body.classList.contains("on-desk");
  if (fromDesk) {
    Desk.hide();
    document.body.classList.remove("on-desk");
    const bar = $(".bar");
    bar.classList.remove("from-desk");
    void bar.offsetWidth;
    bar.classList.add("from-desk");
    animateMain("from-desk");
  }
  state.tract = tract;
  const link = $("#tractLink");
  const geez = Object.values(GEEZ_BOOKS).find((g) => g.tract === tract);
  link.href = geez ? `#/${geez.route}` : "#/ot";
  link.textContent = geez ? geez.title : "Ветхий Завет";
  link.hidden = !showLink;
  return fromDesk;
}

function layerLabel(id, visible) {
  const label = document.getElementById(id)?.closest("label");
  if (label) label.hidden = !visible;
}

function showLayers(geez, hasSmirnov, hasGreek) {
  layerLabel("showHebrew", !geez);
  layerLabel("showSynodal", !geez);
  layerLabel("showGeez", geez);
  layerLabel("showSmirnov", geez && hasSmirnov);
  layerLabel("showGreek", geez && hasGreek);
  layerLabel("showSources", geez);
}

function renderGeezMissing(book) {
  const g = GEEZ_BOOKS[book];
  enterTract(g.tract, false);
  $("#where").hidden = true;
  $("#toggles").hidden = true;
  closeCard();
  $("#main").innerHTML = `<section class="library"><h1>${esc(g.title)}</h1>
    <p class="hint">Корпус ещё не собран. Сначала python tools/${esc(g.build)}.</p></section>`;
  document.title = g.title;
}

// ---------- библиотека ----------

function renderLibrary() {
  const fromDesk = enterTract("ot", false);
  $("#where").hidden = true;
  $("#toggles").hidden = true;
  closeCard();
  if (!fromDesk) animateMain("view-fade");
  const last = state.settings.last;
  let html = `<section class="library"><h1>Ветхий Завет</h1>`;
  if (last) {
    const [b, c, v] = last.split(".");
    html += `<p><a class="continue" href="#/${b}/${c}${v ? "/" + v : ""}">Продолжить: ${esc(refLabel(last))}</a></p>`;
  }
  for (const [title, ids] of SECTIONS) {
    html += `<h2>${title}</h2><div class="books">`;
    for (const id of ids) {
      const b = state.byId[id];
      const done = Object.keys(state.prepared[id] || {}).length;
      const read = readCount(id);
      const info = [done ? `подготовлено ${done} из ${b.chapters}` : `${b.chapters} гл.`, read ? `прочитано ${read}` : ""];
      html += `<a class="book${done ? " has" : ""}" href="#/${id}">${esc(b.name)}
        <small>${info.filter(Boolean).join(" · ")}</small></a>`;
    }
    html += `</div>`;
  }
  html += `<h2>Ваши данные</h2><p class="hint">${LOCAL
    ? "Заметки, решения, место чтения и отметки хранятся только в этом браузере. Чтобы перенести их на компьютер или на другой телефон, сохраните файл и загрузите его там."
    : "Чтобы перенести заметки, решения, место чтения и отметки на телефон (или вернуть их оттуда), сохраните файл и загрузите его на другом устройстве."}
    При загрузке ничего не стирается: из двух версий одной записи остаётся более новая.</p>
    <p class="data-actions"><button id="exportData">Сохранить в файл</button>
    <button id="importData">Загрузить из файла</button><input type="file" id="importFile" accept=".json,application/json" hidden></p>
    <p class="hint" id="dataResult"></p>`;
  $("#main").innerHTML = html + `</section>`;
  $("#exportData").onclick = exportData;
  $("#importData").onclick = () => $("#importFile").click();
  $("#importFile").onchange = (e) => importData(e.target.files[0]);
  document.title = "Читалка";
}

async function exportData() {
  const data = await api("/api/export");
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `chitalka-${data.exported.slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  $("#dataResult").textContent = `Файл ${a.download} сохранён в загрузки.`;
}

async function importData(f) {
  if (!f) return;
  let msg;
  try {
    const c = (await api("/api/import", JSON.parse(await f.text()))).counts;
    msg = `Загружено: заметок ${c.notes}, решений ${c.decisions}, отметок о прочтении ${c.progress}.`;
    const fresh = await api("/api/books");
    state.settings = fresh.state || {};
    state.progress = fresh.progress || {};
    state.returnTo = state.settings.returnTo || null;
    renderReturnButton();
    renderLibrary();
  } catch (e) {
    msg = `Не получилось: ${e instanceof SyntaxError ? "файл повреждён" : e.message}.`;
  }
  $("#dataResult").textContent = msg;
}

function renderBook(id) {
  const b = state.byId[id];
  const geez = GEEZ_BOOKS[id];
  const fromDesk = enterTract(geez ? geez.tract : "ot", !geez);
  $("#where").hidden = true;
  $("#toggles").hidden = true;
  closeCard();
  if (!fromDesk) animateMain("view-fade");
  const title = geez ? geez.title : b.name;
  const route = hashBook(id);
  let html = `<section class="library"><h1>${esc(title)}</h1><div class="chapters">`;
  for (let c = firstChapter(id); c <= b.chapters; c++) {
    const st = (state.prepared[id] || {})[c];
    const rd = state.progress[`${id}.${c}`];
    const hint = [st ? STATUS[st] : "не подготовлена", rd ? `прочитана ${dateRu(rd.date)}` : ""].filter(Boolean).join(", ");
    html += `<a class="ch${c === 0 ? " prologue" : ""}${st ? " has" : ""}${rd ? " read" : ""}" href="#/${route}/${c}" title="${hint}">${esc(chapterLabel(id, c))}</a>`;
  }
  $("#main").innerHTML = html + `</div><p class="hint">Выделены подготовленные главы; ✓ — прочитанные вами.</p></section>`;
  document.title = title;
}

// ---------- глава ----------

async function openChapter(book, chapter, verse, lookup = false) {
  const b = state.byId[book];
  const geez = GEEZ_BOOKS[book];
  if (!b || chapter < firstChapter(book) || chapter > b.chapters) return geez ? renderBook(book) : renderLibrary();
  const prevCh = state.chapter;
  const data = await api(`/api/chapter/${book}/${chapter}`);
  state.chapter = data;
  const fromDesk = enterTract(geez ? geez.tract : "ot", true);
  if (!fromDesk) {
    const dir = state.navDir || (prevCh && prevCh.book === book && prevCh.chapter !== chapter ? (chapter > prevCh.chapter ? "turn-next" : "turn-prev") : "view-fade");
    animateMain(dir);
  }
  state.navDir = null;
  $("#where").hidden = false;
  $("#toggles").hidden = false;
  $("#bookName").innerHTML = `<a href="#/${hashBook(book)}">${esc(b.name)}</a>`;
  const sel = $("#chapterSelect");
  const first = firstChapter(book);
  sel.innerHTML = Array.from({ length: b.chapters - first + 1 }, (_, i) => i + first).map((c) =>
    `<option value="${c}"${c === chapter ? " selected" : ""}>${esc(chapterLabel(book, c))}</option>`).join("");
  document.title = chapter === 0 ? refLabel(`${book}.0`) : `${b.name} ${chapter}`;
  renderChapter();
  if (verse) {
    const el = document.getElementById(`v${verse}`);
    if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); }
  } else {
    window.scrollTo(0, 0);
  }
  if (!lookup) saveState({ last: `${book}.${chapter}${verse ? "." + verse : ""}` });
  reopenPendingCard();
}

function translatedVerses() {
  const tr = state.chapter.translation;
  const out = {};
  for (const v of tr?.verses || []) out[v.n] = v;
  return out;
}

function userDecision(ref, wid) {
  return state.chapter.userDecisions[`${ref}:${wid}`];
}

function renderRussian(v, tv) {
  const parts = [];
  let prevNoSpace = true;
  const overridden = new Set();
  const kq = new Set();  // слова с кетивом и кере: написано одно, читать велено другое
  for (const w of v.words) if (w.ketiv) [w, ...(w.qere || [])].forEach((x) => kq.add(x.id));
  for (const sp of tv.spans) {
    const k = sp.k || "tr";
    const ids = sp.w || [];
    let text = sp.t;
    let cls = `sp sp-${k}`;
    const owner = ids.find((wid) => k !== "fn" && userDecision(v.ref, wid) && !overridden.has(wid));
    if (owner) {
      overridden.add(owner);
      text = userDecision(v.ref, owner).text;
      cls += " user";
    }
    const space = prevNoSpace || (k === "p" && NO_SPACE_BEFORE.has(sp.t)) ? "" : " ";
    prevNoSpace = k === "p" && NO_SPACE_AFTER.has(sp.t);
    let mark = sp.g ? `<sup class="gmark" title="Грамматический выбор">◇</sup>` : "";
    if (sp.v) mark += `<sup class="vmark" title="У слова есть другие значения">○</sup>`;
    if (k !== "p" && ids.some((wid) => kq.has(wid))) mark += `<sup class="ketiv" title="Кетив и кере: написано одно, масореты велят читать другое (подробности — в карточке)">к</sup>`;
    const attrs = ids.length ? ` data-w="${esc(ids.join(" "))}" tabindex="0"` : "";
    parts.push(`${space}<span class="${cls}"${attrs}>${esc(text)}${mark}</span>`);
  }
  return `<p class="ru">${parts.join("")}</p>`;
}

function renderHebrew(v) {
  const words = v.words.map((w) => {
    const ket = w.ketiv ? `<sup class="ketiv" title="Кетив: так написано; масореты велят читать иначе">к</sup>` : "";
    return `<span class="hw" data-w="${esc(w.id)}" tabindex="0">${esc(w.text)}${ket}</span>${w.maqqef ? "־" : " "}`;
  }).join("");
  return `<p class="he" dir="rtl" lang="he">${words}</p>`;
}

const GRC_EDITION = { flemming1901: "Флемминг 1901", swete1905: "Суит 1905" };

function renderGeez(v) {
  // joined «eA+eB»: в скане 1851 одно слово, в TEI два токена — показываем слитно, без пробела
  const words = v.words.map((w, i) => {
    const title = w.joined ? ` title="В издании 1851 одно слово (в TEI разорвано на два)"` : "";
    const glue = w.joined && v.words[i + 1]?.joined === w.joined;
    return `<span class="hw" data-w="${esc(w.id)}" tabindex="0"${title}>${esc(w.text)}</span>${glue ? "" : " "}`;
  }).join("").trimEnd();
  return `<p class="gez" lang="gez">${words}</p>`;
}

function renderSmirnov(v) {
  const rows = v.smirnov || [];
  if (!rows.length) return `<p class="syn empty">У Смирнова этого стиха нет.</p>`;
  return rows.map((s) => `<p class="syn">${esc(s.text)}</p>`).join("");
}

function renderGreek(v) {
  const rows = v.grc || [];
  if (!rows.length) return `<p class="syn empty">Греческого текста этого стиха нет.</p>`;
  return rows.map((s) => {
    const name = GRC_EDITION[s.edition] || s.edition || "";
    return `<p class="syn grc"><span class="synref">${esc(name)}</span> ${esc(s.text)}</p>`;
  }).join("");
}

// ---------- первоисточник (решение пользователя 06.12.2026) ----------
// Текст Еноха и Юбилеев целиком дошёл только на геэзе (перевод с перевода). Кнопка «Первоисточник»
// выделяет стихи, для которых сохранился более древний текст: orig — на языке подлинника
// (кумранский арамейский или еврейский), older — перевод старше эфиопского (греческий, латинский).
// Поля стиха: grc, arc (1 Енох), heb / lat (Юбилеи; build_jubilees.py, 06.12.2026).
const SRC_LEVEL = { orig: "текст на языке подлинника", older: "перевод старше эфиопского" };

function verseWitnesses(v) {
  const out = [];
  if ((v.arc || []).length) out.push({ level: "orig", name: "арамейский подлинник (Кумран)" });
  if ((v.heb || []).length) out.push({ level: "orig", name: "еврейский подлинник (Кумран)" });
  if ((v.grc || []).some((r) => /[Ͱ-Ͽἀ-῿]/.test(r.text))) out.push({ level: "older", name: "греческий перевод" });
  if ((v.lat || []).length) out.push({ level: "older", name: "латинский перевод" });
  return out;
}

// Строки Кумрана: arc — арамейский (1 Енох), heb — еврейский (Юбилеи); [ ] — восстановлено издателем, серым.
function renderQumran(v) {
  return [["arc", "arc"], ["heb", "he"]].flatMap(([field, lang]) => (v[field] || []).map((a) => {
    const text = esc(a.text).replace(/^[^\[\]]*\]|\[[^\[\]]*\]?/g, (m) => `<span class="rec" title="Восстановлено издателем, на коже этого нет">${m}</span>`);
    return `<p class="syn qumran"><span class="synref">${esc(`${a.scroll} ${String(a.fragment).replace(/^f/, "")} ${a.line}`)} · привязка ${esc(a.confidence)}</span> <span lang="${lang}" dir="rtl">${text}</span></p>`;
  })).join("");
}

// Латинский перевод стиха (Юбилеи): строка или {text}. Текст — как у Charles 1895, знаки издателя (* [ ] …) не сверены.
function renderLatin(v) {
  return (v.lat || []).map((r) => `<p class="syn lat"><span class="synref">Латинский перевод (Charles 1895); знаки издателя не сверены</span> <span lang="la">${esc(typeof r === "string" ? r : r.text)}</span></p>`).join("");
}

function verseRanges(ns) {
  const out = [];
  for (const n of ns) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

function sourcesSummary(ch) {
  const by = new Map();
  for (const v of ch.verses) {
    for (const w of verseWitnesses(v)) {
      if (!by.has(w.name)) by.set(w.name, { level: w.level, ns: [] });
      by.get(w.name).ns.push(v.n);
    }
  }
  const pending = GEEZ_BOOKS[ch.book]?.sourcesPending;
  if (!by.size) return `<p class="srcsum">${esc(pending || "Древнее эфиопского у этой главы ничего не сохранилось.")}</p>`;
  const parts = [...by].sort((a, b) => (a[1].level === b[1].level ? 0 : a[1].level === "orig" ? -1 : 1))
    .map(([name, x]) => `<span class="srcmark src-${x.level}"></span>${esc(name)} — ${x.ns.length === ch.verses.length ? "вся глава" : "стихи " + verseRanges(x.ns)}`);
  const covered = new Set([...by.values()].flatMap((x) => x.ns)).size;
  const rest = covered < ch.verses.length ? " Остальные стихи — только эфиопский текст." : "";
  return `<p class="srcsum">Сохранилось древнее эфиопского: ${parts.join("; ")}.${rest}</p>`;
}

function synText(text) {
  return esc(text).replace(/\[[^\[\]]*\]/g, (m) =>
    `<span class="synadd" title="Добавлено к еврейскому тексту, обычно из греческого перевода">${m}</span>`);
}

function renderSynodal(v) {
  if (!v.syn.length) return `<p class="syn empty">В Синодальном (по этому источнику) этого текста нет.</p>`;
  const [book, ch, n] = v.ref.split(".");
  return v.syn.map((s) => {
    const same = s.exact && String(s.c) === ch && String(s.v) === n;
    const label = same ? "" : `<span class="synref" title="${s.exact ? "Другой номер стиха" : "Границы стихов не совпадают"}">${s.exact ? "" : "≈ "}${s.c}:${s.v}</span> `;
    return `<p class="syn">${label}${synText(s.text)}</p>`;
  }).join("");
}

function renderSynOnly(v) {
  if (!v.synOnly.length) return "";
  const first = v.synOnly[0], last = v.synOnly[v.synOnly.length - 1];
  const range = first === last ? `${first.c}:${first.v}` : `${first.c}:${first.v} – ${last.c}:${last.v}`;
  const body = v.synOnly.map((s) => `<p class="syn"><span class="synref">${s.c}:${s.v}</span> ${esc(s.text)}</p>`).join("");
  return `<details class="synonly"><summary>Только в Синодальном (${range}): этого текста нет в еврейском, он взят из греческого перевода</summary>${body}</details>`;
}

function renderChapter() {
  const ch = state.chapter;
  const b = state.byId[ch.book];
  const geez = GEEZ_BOOKS[ch.book];
  const tr = ch.translation;
  const tvs = translatedVerses();
  const hasSmirnov = !!geez && ch.verses.some((v) => (v.smirnov || []).length);
  const hasGreek = !!geez && ch.verses.some((v) => (v.grc || []).length);
  const showHe = !geez && (state.settings.showHebrew || !tr);
  const showSyn = !geez && (state.settings.showSynodal || !tr);
  const showGe = geez && (state.settings.showGeez || !tr);
  const showSm = hasSmirnov && (state.settings.showSmirnov || !tr);
  const showGr = hasGreek && (state.settings.showGreek || !tr);
  const showSrc = geez && !!state.settings.showSources;
  showLayers(!!geez, hasSmirnov, hasGreek);
  if (geez) {
    $("#showGeez").checked = !!state.settings.showGeez;
    $("#showSmirnov").checked = !!state.settings.showSmirnov;
    $("#showGreek").checked = !!state.settings.showGreek;
    $("#showSources").checked = !!state.settings.showSources;
  } else {
    $("#showHebrew").checked = !!state.settings.showHebrew;
    $("#showSynodal").checked = !!state.settings.showSynodal;
  }
  const route = hashBook(ch.book);
  const heading = ch.chapter === 0 ? refLabel(`${ch.book}.0`) : `${b.name} ${ch.chapter}`;
  let html = `<article class="chapter"><h1>${esc(heading)}</h1>`;
  if (!tr && geez?.base && !preparedSpan(ch.book)) {
    html += `<p class="status">Русского перевода этой книги ещё нет. Показан ${esc(geez.base)}; слова геэза можно нажимать.</p>`;
  } else if (!tr) {
    const shown = ["геэз", hasSmirnov && "Смирнов", hasGreek && "греческий"].filter(Boolean);
    html += geez
      ? `<p class="status">Глава ещё не подготовлена. Показан${shown.length > 1 ? "ы" : ""} ${shown.join(" и ")}; слова геэза можно нажимать.</p>`
      : `<p class="status">Глава ещё не подготовлена. Показаны еврейский текст и Синодальный; слова в еврейском можно нажимать.</p>`;
  } else {
    html += `<p class="status">${esc(STATUS[tr.status] || tr.status)} · правила ${esc(tr.rules)}</p>`;
  }
  if (showSrc) html += sourcesSummary(ch);
  html += readButton(ch);
  for (const v of ch.verses) {
    const tv = tvs[v.n];
    const wit = showSrc ? verseWitnesses(v) : [];
    const srcCls = wit.length ? ` src-${wit.some((w) => w.level === "orig") ? "orig" : "older"}` : "";
    const srcTitle = wit.length ? ` title="${esc("Сохранилось: " + wit.map((w) => `${w.name} — ${SRC_LEVEL[w.level]}`).join("; "))}"` : "";
    html += `<section class="verse${v.break ? " brk-" + v.break : ""}${srcCls}" id="v${v.n}"${srcTitle}>`;
    html += `<a class="vn" href="#/${route}/${ch.chapter}/${v.n}" title="Запомнить место">${v.n}</a>`;
    html += `<div class="vt">`;
    if (tv) html += renderRussian(v, tv);
    else if (tr) html += `<p class="ru pending">Стих ещё не подготовлен.</p>`;
    if (geez) {
      if (showGe || (tr && !tv)) html += renderGeez(v);
      if (showSm || (hasSmirnov && tr && !tv)) html += renderSmirnov(v);
      if (showGr || (hasGreek && tr && !tv)) html += renderGreek(v);
      if (showSrc) html += renderQumran(v) + renderLatin(v);
    } else {
      if (showHe || (tr && !tv)) html += renderHebrew(v);
      if (showSyn || (tr && !tv)) html += renderSynodal(v);
      html += renderSynOnly(v);
    }
    html += `</div></section>`;
  }
  const n = ch.chapter;
  const navLabel = (c) => (chapterLabel(ch.book, c) === String(c) ? `Глава ${c}` : chapterLabel(ch.book, c));
  html += `<div class="read-end">${readButton(ch)}</div>`;
  html += `<nav class="bottom">${n > firstChapter(ch.book) ? `<a href="#/${route}/${n - 1}">‹ ${navLabel(n - 1)}</a>` : "<span></span>"}`;
  html += n < b.chapters ? `<a href="#/${route}/${n + 1}">${navLabel(n + 1)} ›</a>` : "<span></span>";
  $("#main").innerHTML = html + `</nav></article>`;
  if (state.selected) highlight(state.selected.wid);
}

function dateRu(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

function readCount(book) {
  return Object.keys(state.progress).filter((k) => k.startsWith(book + ".")).length;
}

function readButton(ch) {
  const rd = state.progress[`${ch.book}.${ch.chapter}`];
  return rd
    ? `<button class="readmark done" title="Снять отметку">✓ Прочитано ${dateRu(rd.date)}</button>`
    : `<button class="readmark" title="Отметить главу прочитанной">Отметить главу прочитанной</button>`;
}

async function toggleRead() {
  const ch = state.chapter;
  const key = `${ch.book}.${ch.chapter}`;
  const res = await api("/api/progress", { chapter: key, read: !state.progress[key] });
  if (res.progress) state.progress[key] = res.progress; else delete state.progress[key];
  document.querySelectorAll(".readmark").forEach((b) => { b.outerHTML = readButton(ch); });
}

// ---------- карточка слова ----------

function findWord(wid) {
  for (const v of state.chapter.verses) {
    for (const w of v.words) {
      if (w.id === wid) return { v, w };
      for (const q of w.qere || []) if (q.id === wid) return { v, w: q, ketiv: w };
    }
  }
  return null;
}

function contentLemmas(w) {
  return (w.segs || []).filter((s) => s.lemma).map((s) => s.lemma);
}

function highlight(wid) {
  document.querySelectorAll(".sel").forEach((el) => el.classList.remove("sel"));
  document.querySelectorAll("[data-w]").forEach((el) => {
    if (el.dataset.w.split(" ").includes(wid)) el.classList.add("sel");
  });
}

function closeCard() {
  $("#card").hidden = true;
  document.body.classList.remove("with-card");
  state.selected = null;
  document.querySelectorAll(".sel").forEach((el) => el.classList.remove("sel"));
}

function placeExplanation(v, w, lex) {
  const tv = translatedVerses()[v.n];
  if (!state.chapter.translation) return `<p class="muted">Глава ещё не подготовлена: решения для этого места нет.</p>`;
  if (!tv) return `<p class="muted">Стих ещё не подготовлен.</p>`;
  const spans = tv.spans.filter((s) => (s.w || []).includes(w.id));
  const place = (tv.places || {})[w.id];
  let html = "";
  const main = spans.find((s) => s.k !== "fn") || spans[0];
  if (tv.omit && tv.omit[w.id]) {
    html += `<p>Отдельным русским словом не передаётся: ${esc(tv.omit[w.id] === "et" ? "это метка прямого дополнения" : tv.omit[w.id])}.</p>`;
  } else if (main && main.k === "lat") {
    html += `<p><b>Не переведено</b> — оставлено как <i>${esc(main.t)}</i>.</p>`;
    if (main.x) html += `<p><b>Исключение:</b> ${esc(main.x)}</p>`;
  } else if (main) {
    const sid = typeof main.s === "object" ? main.s?.[w.id] : main.s;
    const sense = lex?.decision?.senses?.find((s) => s.id === sid);
    html += `<p><b>Переведено:</b> «${esc(main.t)}»${sense ? ` — значение «${esc(sense.ru)}»` : ""}.</p>`;
    if (main.x) html += `<p><b>Исключение из словаря решений:</b> ${esc(main.x)}</p>`;
  }
  if (main?.g) html += `<p><span class="gmark">◇</span> <b>Грамматический выбор:</b> ${esc(main.g)}</p>`;
  if (main?.v) html += `<p><span class="vmark">○</span> <b>Другие значения слова:</b> ${esc(main.v)}</p>`;
  if (place) {
    if (place.fits?.length) {
      const names = place.fits.map((f) => lex?.decision?.senses?.find((s) => s.id === f)?.ru || f);
      html += `<p>Подходят здесь: ${names.map((n) => `«${esc(n)}»`).join(", ")}.</p>`;
    }
    html += `<p>${esc(place.why)}</p>`;
  }
  return html;
}

// Кто работал над статьёй словаря (поле history). Решение пользователя 06.12.2026 (З8):
// статьи не утверждаются человеком по одной; читатель видит, что статью составили модели.
const AUTHORS = { claude: "Claude", opus: "Claude Opus", "opus-делегат": "Claude Opus", sonnet: "Claude Sonnet",
  grok: "Grok", gemini: "Gemini", qwen: "Qwen", deepseek: "DeepSeek", opencode: "OpenCode" };
function provenanceHtml(d) {
  const hist = d.history || [];
  const models = [...new Set(hist.filter((h) => h.by && h.by !== "user").map((h) => AUTHORS[h.by] || h.by))];
  const byUser = d.status === "approved" || hist.some((h) => h.by === "user");
  const last = hist.map((h) => h.date).filter(Boolean).sort().pop();
  if (!models.length && !byUser) return "";
  let s = models.length ? `Статью составили и правили модели: ${esc(models.join(", "))}` : "";
  if (last) s += `${s ? "; " : ""}последняя правка ${esc(last)}`;
  s += byUser ? ". Есть решение пользователя." : ". Человеком не проверено.";
  return `<p class="muted"><small>${s}</small></p>`;
}

function decisionBlock(lex) {
  const d = lex.decision;
  if (!d) return `<p class="muted">Решения в словаре пока нет.</p>`;
  let html = `<p>${esc(KIND[d.kind] || d.kind)} · в тексте: <i>${esc(d.display)}</i>${d.status === "approved" ? " · подтверждено вами" : " · черновик"}</p>`;
  html += provenanceHtml(d);
  if (d.notes) html += `<p>${esc(d.notes)}</p>`;
  if (d.senses?.length) {
    html += `<ul class="senses">` + d.senses.map((s) =>
      `<li><b>«${esc(s.ru)}»</b>${s.gloss ? ` — ${esc(s.gloss)}` : ""}<br><small>Видно в: ${(s.evidence || []).map(evidenceHtml).join(", ")}</small></li>`).join("") + `</ul>`;
  }
  return html;
}

function interpretationsBlock(lex, ref) {
  if (!lex.interpretations.length) return "";
  // трактовка слова относится к своим местам; остальные — свёрнуты, с указанием мест
  const isHere = (it) => !it.lemmas?.length || !it.places?.length || it.places.includes(ref);
  const here = lex.interpretations.filter(isHere);
  const elsewhere = lex.interpretations.filter((it) => !isHere(it));
  let html = here.length ? `<h3>Трактовки этого места</h3>${here.map(interpretationHtml).join("")}` : "";
  if (elsewhere.length) {
    html += `<details class="interp-elsewhere"><summary>Трактовки этого слова в других местах <small>${elsewhere.length}</small></summary>
      ${elsewhere.map((it) => `<p class="src">К месту: ${it.places.map(refLink).join(", ")}</p>${interpretationHtml(it)}`).join("")}</details>`;
  }
  return html;
}

function interpretationHtml(it) {
  const src = it.source || {};
  const where = [src.chapter && `глава «${esc(src.chapter)}»`, src.section && esc(src.section), src.page && `с. ${esc(src.page)}`, src.time && esc(src.time),
    src.url && `<a href="${esc(src.url)}" target="_blank" rel="noopener">ссылка</a>`].filter(Boolean).join(", ");
  const quote = src.quote ? `<blockquote class="quote">«${esc(src.quote)}»${src.quoteRu ? `<br><small>${esc(src.quoteRu)}</small>` : ""}</blockquote>` : "";
  return `<div class="interp"><p><b>${esc(it.tradition)}:</b> ${esc(it.claim)}</p>
    <ul>${(it.support || []).map((s) => `<li><span class="grade">${esc(s.gradeRu)}</span> — ${esc(s.claim)}
      ${s.for?.length ? `<br><small>за: ${s.for.map(refLink).join(", ")}</small>` : ""}
      ${s.against?.length ? `<br><small>против: ${s.against.map(refLink).join(", ")}</small>` : ""}
      ${s.note ? `<br><small>${esc(s.note)}</small>` : ""}</li>`).join("")}</ul>
    <p class="src">Источник: <i>${esc(src.title)}</i>${src.edition ? `, ${esc(src.edition)}` : ""}${where ? `, ${where}` : ""}</p>${quote}</div>`;
}

function occurrencesBlock(lex) {
  const books = lex.occurrences.map((o) =>
    `<details><summary>${esc(state.byId[o.book]?.name || o.book)} <small>${o.refs.length}</small></summary>
      <p class="refs">${o.refs.map(refLink).join(" · ")}</p></details>`).join("");
  return `<h3>Где ещё встречается <small>${times(lex.count)}</small></h3>${books}`;
}

function dillmannBlock(info) {
  const senses = (info.senses || []).map((s) => `<p class="dillmann-text">${esc(s.text)}</p>`).join("");
  const english = (info.en || []).filter((t) => String(t).trim());
  let html = `<details class="dicts" open><summary>Дильман${info.n ? `, статья ${esc(info.n)}` : ""} (подсказка, не доказательство)</summary>`;
  html += senses || `<p class="muted">Латинского текста в статье нет.</p>`;
  if (english.length) {
    html += `<p class="muted">Английский слой</p>` + english.map((t) => `<p class="dillmann-text">${esc(t)}</p>`).join("");
  }
  return html + `</details>`;
}

function nameArticleBlock(info) {
  const forms = (info.forms || []).map((f) => `<span lang="gez">${esc(f)}</span>`).join(", ");
  return `<details class="dicts" open><summary>Словарь Дильмана</summary>
    <p class="muted">У Дильмана статьи нет: имя засвидетельствовано только в тексте 1 Еноха.</p>
    ${forms ? `<p>Формы в тексте: ${forms}</p>` : ""}</details>`;
}

function dictionariesBlock(info) {
  if (info?.nameCard) return nameArticleBlock(info);
  if (info?.geez) return dillmannBlock(info);
  const parts = [];
  if (info.bdb) parts.push(`<p><b>BDB:</b> ${info.bdb.senses ? info.bdb.senses.map(esc).join("; ") : esc(info.bdb.text)}</p>`);
  if (info.strong?.meaning) parts.push(`<p><b>Strong:</b> ${esc(info.strong.meaning)}</p>`);
  if (info.step) parts.push(`<p><b>STEPBible:</b> ${esc(info.step.gloss)}${info.step.meaning ? ` — ${esc(info.step.meaning)}` : ""}</p>`);
  if (!parts.length) return "";
  return `<details class="dicts"><summary>Что пишут словари (подсказка, не доказательство)</summary>${parts.join("")}</details>`;
}

async function openCard(wid) {
  const found = findWord(wid);
  if (!found) return;
  const { v, w, ketiv } = found;
  state.selected = { wid, ref: v.ref };
  highlight(wid);
  const card = $("#card");
  card.hidden = false;
  document.body.classList.add("with-card");
  const sel = document.querySelector("#main .sel");
  if (sel && matchMedia("(max-width: 600px)").matches) {  // на телефоне карточка снизу: слово — над ней
    window.scrollBy(0, sel.getBoundingClientRect().top - $(".bar").offsetHeight - 16);
  }
  const geez = !!GEEZ_BOOKS[state.chapter.book];  // 1 Енох, Юбилеи
  const grammar = geez
    ? `<li>${esc(w.gram || "разбор не записан")}</li>`
    : w.segs.map((s) => `<li><span class="he-inline" lang="he">${esc(s.t.replace(/[֑-֯]/g, ""))}</span> — ${esc(MORPH.segment(s.morph, w.lang))}</li>`).join("");
  const keys = contentLemmas(w);
  const lexes = await Promise.all(keys.map((k) => api(`/api/lexeme/${k}?ref=${encodeURIComponent(v.ref)}`).catch(() => null)));
  const alts = geez && w.alts?.length
    ? await Promise.all(w.alts.map((k) => api(`/api/lexeme/${k}?ref=${encodeURIComponent(v.ref)}`).catch(() => null)))
    : [];
  let html = `<button class="close" title="Закрыть (Esc)" aria-label="Закрыть">×</button>
    <p class="word${geez ? " gez" : ""}" ${geez ? 'lang="gez"' : 'lang="he" dir="rtl"'}>${esc(w.text)}</p><p class="tr">${esc(w.tr)}</p>
    <p class="ref">${esc(refLabel(v.ref))}${w.lang === "A" ? " · арамейский" : ""}</p>`;
  if (geez && w.status && w.status !== "checked") {
    html += `<p class="note">Разметка этого слова: ${esc(w.status)}. Пока разбор не checked, перевод по нему — черновик.</p>`;
  }
  if (w.ketiv) {
    const q = (w.qere || []).map((x) => esc(x.text)).join(" ");
    html += `<p class="note">Так <b>написано</b> (кетив). Масореты велят <b>читать</b>: <span lang="he">${q || "— (не читать)"}</span>.</p>`;
  }
  if (ketiv) html += `<p class="note">Это <b>чтение</b> (кере) к написанному <span lang="he">${esc(ketiv.text)}</span>.</p>`;
  html += `<h3>Грамматика</h3><ul class="grammar">${grammar}</ul>`;
  if (geez && w.note) html += `<details><summary>Заметка к разметке</summary><p>${esc(w.note)}</p></details>`;
  if (alts.length) {
    const items = w.alts.map((k, i) => {
      const head = alts[i]?.info?.lemma || k;
      const n = alts[i]?.info?.n ? ` n=${alts[i].info.n}` : "";
      return `<span lang="gez">${esc(head)}</span>${esc(n)}`;
    });
    html += `<p class="muted">Другие статьи: ${items.join("; ")}</p>`;
  }
  const tv = translatedVerses()[v.n];
  const mainSpan = (tv?.spans || []).filter((s) => (s.w || []).includes(w.id)).find((s) => s.k !== "fn");
  const sid = mainSpan && (typeof mainSpan.s === "object" ? mainSpan.s?.[w.id] : mainSpan.s);
  const lex = (sid && lexes.find((lx) => lx?.decision?.senses?.some((s) => s.id === sid))) || lexes.find(Boolean);
  html += `<h3>Почему здесь так</h3>${placeExplanation(v, w, lex)}`;
  const ud = userDecision(v.ref, w.id);
  html += `<h3>Ваше решение для этого места</h3>
    <form class="decision"><input name="text" placeholder="Как передать здесь" value="${esc(ud?.text || "")}">
    <input name="reason" placeholder="Почему (по желанию)" value="${esc(ud?.reason || "")}">
    <button>Сохранить</button>${ud ? `<small>сохранено ${esc(ud.date.replace("T", " "))}; Claude сначала обсудит его с вами: применить везде или только здесь</small>` : ""}</form>`;
  for (const lx of lexes) {
    if (!lx) continue;
    const headLang = lx.info.geez ? "gez" : "he";
    const articleNo = lx.info.geez && lx.info.n ? ` <small>n=${esc(lx.info.n)}</small>` : "";
    html += `<section class="lexeme"><h2><span lang="${headLang}">${esc(lx.info.lemma || "")}</span> <i>${esc(lx.info.xlit || lx.key)}</i>${articleNo}</h2>`;
    html += decisionBlock(lx) + interpretationsBlock(lx, v.ref) + occurrencesBlock(lx) + dictionariesBlock(lx.info);
    html += `<h3>Ваша заметка к слову</h3><form class="note-form" data-target="lexeme:${esc(lx.key)}">
      <textarea name="text" rows="3" placeholder="Мысли, наблюдения, вопросы">${esc(lx.note?.text || "")}</textarea>
      <button>Сохранить</button></form></section>`;
  }
  if (!keys.length) html += `<p class="muted">У этого слова нет словарной формы в разметке.</p>`;
  card.innerHTML = html;
  card.scrollTop = 0;
  card.querySelector(".close").onclick = closeCard;
  card.querySelector(".decision").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const res = await api("/api/decision", { place: `${v.ref}:${w.id}`, text: f.text.value, reason: f.reason.value });
    const key = `${v.ref}:${w.id}`;
    if (res.decision) state.chapter.userDecisions[key] = res.decision; else delete state.chapter.userDecisions[key];
    renderChapter();
    openCard(wid);
  };
  card.querySelectorAll(".note-form").forEach((f) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      await api("/api/note", { target: f.dataset.target, text: f.text.value });
      f.querySelector("button").textContent = "Сохранено";
      setTimeout(() => { f.querySelector("button").textContent = "Сохранить"; }, 1500);
    };
  });
}

// ---------- состояние и навигация ----------

function saveState(patch) {
  Object.assign(state.settings, patch);
  api("/api/state", patch).catch(() => {});
}

// Переход по ссылке из карточки — это справка, а не чтение: место чтения не меняется,
// а в шапке появляется кнопка возврата к слову, с которого начались переходы.
function rememberReturn() {
  if (!state.returnTo && state.selected) {
    state.returnTo = { ref: state.selected.ref, wid: state.selected.wid };
    saveState({ returnTo: state.returnTo });
  }
  state.lookup = true;
  renderReturnButton();
}

function renderReturnButton() {
  const btn = $("#backToReading");
  btn.hidden = !state.returnTo;
  if (state.returnTo) btn.textContent = `← Вернуться: ${refLabel(state.returnTo.ref)}`;
}

function goBack() {
  const r = state.returnTo;
  if (!r) return;
  state.returnTo = null;
  saveState({ returnTo: null });
  state.pendingCard = r.wid;
  renderReturnButton();
  const [b, c, v] = r.ref.split(".");
  const target = `#/${hashBook(b)}/${c}/${v}`;
  if (location.hash === target) route(); else location.hash = target;
}

function reopenPendingCard() {
  const wid = state.pendingCard;
  state.pendingCard = null;
  if (wid) openCard(wid);
}

function route() {
  const lookup = state.lookup;
  state.lookup = false;
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (!parts.length) return renderDesk();
  if (parts[0] === "ot") return renderLibrary();
  const book = Object.keys(GEEZ_BOOKS).find((id) => GEEZ_BOOKS[id].route === parts[0]) || parts[0];
  if (GEEZ_BOOKS[book] && !state.byId[book]) return renderGeezMissing(book);
  const ch = parts[1], v = parts[2];
  if (!state.byId[book]) return renderDesk();
  if (!ch) return renderBook(book);
  const sameChapter = state.chapter && state.chapter.book === book && state.chapter.chapter === +ch && $("#where").hidden === false;
  if (sameChapter && v) {
    const el = document.getElementById(`v${v}`);
    if (el) { el.scrollIntoView({ block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
    if (!lookup) saveState({ last: `${book}.${ch}.${v}` });
    reopenPendingCard();
    return;
  }
  openChapter(book, +ch, v ? +v : null, lookup).catch((e) => { $("#main").innerHTML = `<p class="error">${esc(e.message)}</p>`; });
}

function step(delta) {
  const ch = state.chapter;
  if (!ch || $("#where").hidden) return;
  const n = ch.chapter + delta;
  if (n >= firstChapter(ch.book) && n <= state.byId[ch.book].chapters) {
    state.navDir = delta > 0 ? "turn-next" : "turn-prev";
    location.hash = `#/${hashBook(ch.book)}/${n}`;
  }
}

// Плавный возврат на стол: страница коротко затухает в тон фона перед обратной анимацией книги.
$(".bar .home").addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  if (document.body.classList.contains("on-desk") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  e.preventDefault();
  if (document.body.classList.contains("leaving-to-desk")) return;
  document.body.classList.add("leaving-to-desk");
  setTimeout(() => { location.hash = "#/"; }, 150);
});

document.addEventListener("click", (e) => {
  const link = e.target.closest('#card a[href^="#/"]');
  if (link && link.getAttribute("href") !== location.hash) rememberReturn();
  if (e.target.closest(".readmark")) toggleRead();
  const w = e.target.closest("[data-w]");
  if (w && $("#main").contains(w)) openCard(w.dataset.w.split(" ")[0]);
});
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, select")) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;  // Alt+← — «назад» браузера, не листание глав
  if (e.key === "Backspace" && state.returnTo) { e.preventDefault(); goBack(); }
  if (e.key === "Escape") closeCard();
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
  if (e.key === "Enter" && e.target.dataset?.w) openCard(e.target.dataset.w.split(" ")[0]);
});
$("#backToReading").onclick = goBack;
$("#prev").onclick = () => step(-1);
$("#next").onclick = () => step(1);
$("#chapterSelect").onchange = (e) => { location.hash = `#/${hashBook(state.chapter.book)}/${e.target.value}`; };
$("#showHebrew").onchange = (e) => { saveState({ showHebrew: e.target.checked }); renderChapter(); };
$("#showSynodal").onchange = (e) => { saveState({ showSynodal: e.target.checked }); renderChapter(); };
$("#showGeez").onchange = (e) => { saveState({ showGeez: e.target.checked }); renderChapter(); };
$("#showSmirnov").onchange = (e) => { saveState({ showSmirnov: e.target.checked }); renderChapter(); };
$("#showGreek").onchange = (e) => { saveState({ showGreek: e.target.checked }); renderChapter(); };
$("#showSources").onchange = (e) => { saveState({ showSources: e.target.checked }); renderChapter(); };
window.addEventListener("hashchange", route);

(async function start() {
  const data = await api("/api/books");
  state.books = data.books;
  state.byId = Object.fromEntries([...data.books, ...(data.enoch || []), ...(data.jubilees || [])].map((b) => [b.id, b]));
  state.prepared = data.prepared;
  state.settings = data.state || {};
  state.progress = data.progress || {};
  state.returnTo = state.settings.returnTo || null;
  renderReturnButton();
  route();
})();
