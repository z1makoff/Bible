// Стол — стартовый экран: на нём лежат трактаты (Танах, Книга Еноха, …).
// Выбранный трактат единым плавным движением выезжает, раскрывается и переходит в страницу чтения;
// при возврате на стол та же анимация идёт обратно.
// На сайте и телефоне стол двумерный с перспективой (CSS), в программе на компьютере — 3D (desk3d.js, Three.js);
// без WebGL программа тоже показывает двумерный стол.
"use strict";

const Desk = (() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const TOTAL = 1160;
  const GEEZ = "ቃለ፡ በረከት፡ ዘሄኖክ፡";
  const HEBREW = "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ";
  let token = 0;  // каждый показ или уход со стола отменяет незаконченную анимацию
  let d3 = null;  // модуль desk3d.js, если загружен

  const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function webgl() {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch { return false; }
  }

  function show(main, tracts, opts) {
    const my = ++token;
    if (!opts.local && webgl()) {
      main.innerHTML = `<div class="desk"></div>`;
      import("./desk3d.js")
        .then((m) => {
          if (my !== token) return;
          d3 = m;
          m.mount(main.firstChild, tracts, { ...opts, live: () => my === token, reduce: reduce.matches });
        })
        .catch((e) => {
          console.warn("3D-стол недоступен, показан обычный:", e);
          if (my === token) show2d(main, tracts, opts, my);
        });
      return;
    }
    show2d(main, tracts, opts, my);
  }

  function hide() {
    token++;
    if (d3) d3.unmount();
  }

  // ---------- 2.5D ----------

  function item(t) {
    const obj = t.kind === "scroll"
      ? `<div class="obj scroll" style="--rz:4deg"><div class="roller"></div><div class="paper"><span>${GEEZ}</span></div><div class="roller"></div></div>`
      : `<div class="obj codex${t.later ? " small" : ""}" style="--rz:${t.later ? 9 : -5}deg"><div class="pages">${HEBREW}</div>
         <div class="cover"><div class="c-front"><b>${h(t.title)}</b><small>${h(t.sub)}</small></div><div class="c-back"></div></div>${t.cont ? `<div class="ribbon"></div>` : ""}</div>`;
    return `<div class="tract-item" data-id="${t.id}">
      <button class="t-open"${t.later ? " disabled" : ""} aria-label="${h(t.later ? `${t.title} — позже` : `Открыть: ${t.title}`)}">
        ${obj}<span class="t-label"><b>${h(t.title)}</b><small>${h(t.info)}</small></span></button>
      ${t.cont ? `<button class="t-cont">${h(t.cont.label)}</button>` : ""}</div>`;
  }

  function show2d(main, tracts, opts, my) {
    main.innerHTML = `<div class="desk"><div class="desk-top"></div>
      <div class="desk-head"><h1>Читалка</h1><p>Выберите трактат</p></div>
      <div class="desk-items">${tracts.map(item).join("")}</div><div class="desk-veil"></div></div>`;
    const desk = main.firstChild;
    let busy = false;
    const open = async (t, href) => {
      if (busy) return;
      busy = true;
      const ok = await run(plan(desk, t), my, false);
      if (ok) opts.onOpen(href);
    };
    for (const t of tracts) {
      const el = desk.querySelector(`[data-id="${t.id}"]`);
      el.querySelector(".t-open").onclick = () => { if (!t.later) open(t, t.href); };
      const cont = el.querySelector(".t-cont");
      if (cont) cont.onclick = () => open(t, t.cont.href);
    }
    const from = tracts.find((t) => t.id === opts.from);
    if (from) close(desk, from, my);
  }

  // Единый перекрывающийся таймлайн: все дорожки идут параллельно с задержками, без пауз между шагами.
  function plan(desk, t) {
    const el = desk.querySelector(`[data-id="${t.id}"]`);
    const obj = el.querySelector(".obj");
    const rest = getComputedStyle(obj).transform;
    obj.style.transition = "none";
    obj.style.transform = "none";
    const r = obj.getBoundingClientRect();
    obj.style.transform = "";
    void obj.offsetWidth;
    obj.style.transition = "";
    const s = desk.getBoundingClientRect();
    const dx = s.left + s.width / 2 - (r.left + r.width / 2);
    const dy = s.top + s.height / 2 - (r.top + r.height / 2);
    const k = Math.min((s.height * 0.5) / r.height, (s.width * 0.8) / r.width, 2.4);
    const spreadShift = t.kind === "codex" ? r.width * k * 0.16 : 0;
    const mid = `translate(${dx + spreadShift}px, ${dy}px) rotateX(6deg) rotateZ(0deg) scale(${k})`;
    const near = `translate(${dx + spreadShift}px, ${dy}px) rotateX(0deg) rotateZ(0deg) scale(${k * 2.45})`;

    const tracks = [];
    const others = [...desk.querySelectorAll(".tract-item, .desk-head")].filter((e) => e !== el)
      .concat([...el.querySelectorAll(".t-label, .t-cont")]);
    for (const e of others) {
      tracks.push({ el: e, frames: [{ opacity: getComputedStyle(e).opacity }, { opacity: 0 }], delay: 0, duration: 260, easing: "cubic-bezier(.4,0,.2,1)" });
    }

    // Непрерывное движение предмета: выезд -> плавное ускорение в страницу без остановки посередине
    tracks.push({
      el: obj,
      frames: [
        { transform: rest, offset: 0, easing: "cubic-bezier(.22,.68,.24,1)" },
        { transform: mid, offset: 0.56, easing: "cubic-bezier(.42,.08,.6,1)" },
        { transform: near, offset: 1 },
      ],
      delay: 0,
      duration: TOTAL,
      easing: "linear",
    });

    if (t.kind === "scroll") {
      const w = Math.max(60, Math.min((s.width * 0.88) / k - 52, 460));
      tracks.push(
        { el: el.querySelector(".paper"), frames: [{ width: "8px" }, { width: `${w}px` }], delay: 190, duration: 640, easing: "cubic-bezier(.25,.72,.2,1)" },
        { el: el.querySelector(".paper span"), frames: [{ opacity: 0 }, { opacity: 1 }], delay: 290, duration: 500, easing: "ease-out" },
      );
    } else {
      tracks.push({
        el: el.querySelector(".cover"),
        frames: [{ transform: "translateZ(4px) rotateY(0deg)" }, { transform: "translateZ(4px) rotateY(-165deg)" }],
        delay: 180,
        duration: 640,
        easing: "cubic-bezier(.25,.72,.2,1)",
      });
    }

    tracks.push({
      el: desk.querySelector(".desk-veil"),
      frames: [{ opacity: 0 }, { opacity: 1 }],
      delay: 760,
      duration: 400,
      easing: "cubic-bezier(.4,0,1,1)",
    });
    return tracks;
  }

  async function run(tracks, my, reverse) {
    const scale = reverse ? 0.9 : 1;
    const anims = tracks.map(({ el, frames, delay, duration, easing }) => {
      const d = reverse ? Math.max(0, TOTAL - (delay + duration)) : delay;
      return el.animate(frames, {
        duration: reduce.matches ? 1 : Math.round(duration * scale),
        delay: reduce.matches ? 0 : Math.round(d * scale),
        easing,
        direction: reverse ? "reverse" : "normal",
        fill: "both",
      }).finished;
    });
    await Promise.all(anims);
    return my === token;
  }

  // Возврат на стол: та же единая кривая в обратном направлении.
  async function close(desk, t, my) {
    const tracks = plan(desk, t);
    if (!(await run(tracks, my, true))) return;
    for (const el of desk.querySelectorAll("*")) for (const a of el.getAnimations()) a.cancel();
  }

  return { show, hide };
})();
