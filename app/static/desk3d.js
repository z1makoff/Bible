// 3D-стол программы на компьютере (Three.js + локальные PBR-текстуры из app/static/textures).
// На сайт для телефона не копируется: там работает лёгкий 2.5D-стол из desk.js.
import * as THREE from "./vendor/three.module.min.js";

const GEEZ = "ቃለ፡ በረከት፡ ዘሄኖክ፡";
const HEBREW = "בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃ וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל־פְּנֵי תְהוֹם";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const clamp01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeIn = (t) => t * t * t;
const easeInQuad = (t) => t * t;

function cubicBezier(out, p0, p1, p2, p3, t) {
  const u = 1 - t, uu = u * u, tt = t * t;
  const w0 = uu * u, w1 = 3 * uu * t, w2 = 3 * u * tt, w3 = tt * t;
  out.set(
    w0 * p0.x + w1 * p1.x + w2 * p2.x + w3 * p3.x,
    w0 * p0.y + w1 * p1.y + w2 * p2.y + w3 * p3.y,
    w0 * p0.z + w1 * p1.z + w2 * p2.z + w3 * p3.z,
  );
  return out;
}

let desk = null;
let assetsPromise = null;

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function loadAssets() {
  assetsPromise ??= Promise.all([
    loadImage("./textures/wood_oak.jpg"),
    loadImage("./textures/leather_cover.jpg"),
    loadImage("./textures/parchment_aged.jpg"),
    loadImage("./textures/brass_aged.jpg"),
  ]).then(([wood, leather, parchment, brass]) => ({ wood, leather, parchment, brass }));
  return assetsPromise;
}

export function mount(el, tracts, opts) {
  loadAssets().then((assets) => {
    if (!opts.live()) return;
    desk ??= new Desk3D(assets);
    desk.attach(el, tracts, opts);
  });
}

export function unmount() {
  if (desk) desk.detach();
}

// ---------- PBR-карты (Sobel normalMap, roughnessMap, тиснение, каллиграфия) ----------

function canvas(w, h, paint) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d"), w, h);
  return c;
}

function noise(g, w, h, n, light, dark) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = Math.random() < 0.5 ? light : dark;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

// Строит настоящую tangent-space normalMap (фильтр Собеля) и калиброванную roughnessMap из фото-текстуры.
function deriveNormalAndRoughness(source, { size = 512, strength = 2.6, rMin = 0.42, rMax = 0.86, invertRough = true } = {}) {
  const src = canvas(size, size, (g) => {
    if (source) g.drawImage(source, 0, 0, size, size);
    else { g.fillStyle = "#808080"; g.fillRect(0, 0, size, size); }
  });
  const data = src.getContext("2d").getImageData(0, 0, size, size).data;
  const lum = new Float32Array(size * size);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
  }

  const normCanvas = document.createElement("canvas");
  normCanvas.width = size;
  normCanvas.height = size;
  const ng = normCanvas.getContext("2d");
  const nImg = ng.createImageData(size, size);
  const nd = nImg.data;

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rg = roughCanvas.getContext("2d");
  const rImg = rg.createImageData(size, size);
  const rd = rImg.data;

  const at = (x, y) => lum[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1), tc = at(x, y - 1), tr = at(x + 1, y - 1);
      const ml = at(x - 1, y),                        mr = at(x + 1, y);
      const bl = at(x - 1, y + 1), bc = at(x, y + 1), br = at(x + 1, y + 1);
      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const p = (y * size + x) * 4;
      nd[p] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nd[p + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nd[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nd[p + 3] = 255;

      const l = lum[y * size + x];
      const rv = Math.round(lerp(rMin, rMax, invertRough ? 1 - l : l) * 255);
      rd[p] = rd[p + 1] = rd[p + 2] = rv;
      rd[p + 3] = 255;
    }
  }
  ng.putImageData(nImg, 0, 0);
  rg.putImageData(rImg, 0, 0);
  return { normCanvas, roughCanvas };
}

function paintOrnateTooling(g, w, h, title, sub, strokeCol, fillCol, subtle) {
  // внешняя двойная рамка
  g.strokeStyle = strokeCol;
  g.lineWidth = 6;
  g.strokeRect(42, 42, w - 84, h - 84);
  g.lineWidth = 2;
  g.strokeRect(58, 58, w - 116, h - 116);
  g.lineWidth = 1.5;
  g.strokeRect(72, 72, w - 144, h - 144);

  // угловые геометрические орнаменты и ромбы
  const corners = [[72, 72, 1, 1], [w - 72, 72, -1, 1], [72, h - 72, 1, -1], [w - 72, h - 72, -1, -1]];
  for (const [cx, cy, sx, sy] of corners) {
    g.beginPath();
    g.moveTo(cx, cy + sy * 44);
    g.lineTo(cx + sx * 16, cy + sy * 16);
    g.lineTo(cx + sx * 44, cy);
    g.lineWidth = 2.5;
    g.stroke();
    g.beginPath();
    g.arc(cx + sx * 22, cy + sy * 22, 4.5, 0, Math.PI * 2);
    g.fillStyle = fillCol;
    g.fill();
  }

  // центральный картуш-медальон вокруг заголовка
  const mx = w / 2, my = h * 0.45;
  g.beginPath();
  g.moveTo(mx, my - 150);
  g.quadraticCurveTo(mx + 200, my - 140, mx + 210, my);
  g.quadraticCurveTo(mx + 200, my + 140, mx, my + 150);
  g.quadraticCurveTo(mx - 200, my + 140, mx - 210, my);
  g.quadraticCurveTo(mx - 200, my - 140, mx, my - 150);
  g.closePath();
  g.lineWidth = 2.2;
  g.stroke();

  // маленькие звёздчатые акценты сверху и снизу картуша
  for (const dy of [-174, 174]) {
    g.beginPath();
    g.moveTo(mx, my + dy - 12);
    g.lineTo(mx + 8, my + dy);
    g.lineTo(mx, my + dy + 12);
    g.lineTo(mx - 8, my + dy);
    g.closePath();
    g.fillStyle = fillCol;
    g.fill();
  }

  // типографика тиснением
  g.fillStyle = fillCol;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `600 ${Math.round(w * 0.108)}px Georgia, Cambria, serif`;
  g.letterSpacing = `${Math.round(w * 0.022)}px`;
  g.fillText(title.toUpperCase(), mx, my - 22);
  g.letterSpacing = "0px";
  g.font = `italic ${Math.round(w * 0.05)}px Georgia, serif`;
  g.fillText(sub, mx, my + 44);

  // тонкая разделительная черта с ромбом
  g.beginPath();
  g.moveTo(mx - 85, my + 12);
  g.lineTo(mx + 85, my + 12);
  g.lineWidth = 1.8;
  g.stroke();

  if (!subtle) {
    // лёгкая потёртость сусального золота от времени
    g.globalCompositeOperation = "source-atop";
    noise(g, w, h, 3500, "rgba(0,0,0,.09)", "rgba(50,30,10,.14)");
    g.globalCompositeOperation = "source-over";
  }
}

function makeCoverPBR(leatherImg, tintHex, title, sub, muted = false) {
  const w = 768, h = 1024;
  const map = canvas(w, h, (g) => {
    if (leatherImg) {
      g.drawImage(leatherImg, 0, 0, w, h);
      g.fillStyle = tintHex;
      g.globalCompositeOperation = "multiply";
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = "source-over";
    } else {
      g.fillStyle = tintHex;
      g.fillRect(0, 0, w, h);
      noise(g, w, h, 14000, "rgba(255,255,255,.04)", "rgba(0,0,0,.1)");
    }
    // глубокое состаривание по краям и корешку
    const rad = g.createRadialGradient(w * 0.52, h * 0.48, w * 0.14, w * 0.5, h * 0.5, w * 0.82);
    rad.addColorStop(0, "rgba(255,220,175,.07)");
    rad.addColorStop(0.68, "rgba(0,0,0,.12)");
    rad.addColorStop(1, "rgba(0,0,0,.52)");
    g.fillStyle = rad;
    g.fillRect(0, 0, w, h);

    // вдавленная тень под тиснением для чёткости при боковом свете
    g.save();
    g.translate(3, 4);
    paintOrnateTooling(g, w, h, title, sub, "rgba(0,0,0,.78)", "rgba(0,0,0,.78)", true);
    g.restore();

    const goldStroke = muted ? "rgba(182,158,108,.55)" : "rgba(232,192,108,.96)";
    const goldFill = muted ? "rgba(190,168,122,.6)" : "#f3d180";
    paintOrnateTooling(g, w, h, title, sub, goldStroke, goldFill, false);
  });

  // карта высоты для тиснения + фактуры кожи -> Sobel normalMap
  const height = canvas(w, h, (g) => {
    if (leatherImg) g.drawImage(leatherImg, 0, 0, w, h);
    else { g.fillStyle = "#888"; g.fillRect(0, 0, w, h); }
    paintOrnateTooling(g, w, h, title, sub, "#262626", "#2e2e2e", true);
  });
  const { normCanvas } = deriveNormalAndRoughness(height, { size: 512, strength: 2.8 });

  // roughnessMap: кожа матовая (~0.74), золото глянцевое (~0.24)
  const rough = canvas(w, h, (g) => {
    g.fillStyle = "#c0c0c0";
    g.fillRect(0, 0, w, h);
    if (leatherImg) {
      g.globalAlpha = 0.28;
      g.drawImage(leatherImg, 0, 0, w, h);
      g.globalAlpha = 1;
    }
    paintOrnateTooling(g, w, h, title, sub, muted ? "#777777" : "#3a3a3a", muted ? "#777777" : "#383838", true);
  });

  // metalnessMap: кожа диэлектрик (0), золото — настоящий металл (0.88)
  const metal = canvas(w, h, (g) => {
    g.fillStyle = "#000000";
    g.fillRect(0, 0, w, h);
    paintOrnateTooling(g, w, h, title, sub, muted ? "#707070" : "#e2e2e2", muted ? "#707070" : "#e8e8e8", true);
  });

  return { map, normCanvas, rough, metal };
}

function paintParchmentBase(g, w, h, img) {
  if (img) {
    g.drawImage(img, 0, 0, w, h);
  } else {
    g.fillStyle = "#e8d8b6";
    g.fillRect(0, 0, w, h);
    noise(g, w, h, (w * h) / 90, "rgba(255,255,255,.08)", "rgba(120,90,50,.065)");
  }
  const rad = g.createRadialGradient(w * 0.5, h * 0.5, w * 0.25, w * 0.5, h * 0.5, w * 0.78);
  rad.addColorStop(0, "rgba(255,248,230,.08)");
  rad.addColorStop(1, "rgba(85,54,22,.22)");
  g.fillStyle = rad;
  g.fillRect(0, 0, w, h);
}

function paintPage(g, w, h, parchmentImg, faint = false) {
  paintParchmentBase(g, w, h, parchmentImg);
  // глубокая тень перегиба у корешка
  const gutter = g.createLinearGradient(0, 0, w * 0.16, 0);
  gutter.addColorStop(0, "rgba(38,22,8,.42)");
  gutter.addColorStop(0.45, "rgba(55,34,14,.14)");
  gutter.addColorStop(1, "rgba(55,34,14,0)");
  g.fillStyle = gutter;
  g.fillRect(0, 0, w * 0.16, h);

  // тонкая разметка полей рукописи
  g.strokeStyle = "rgba(110,74,40,.14)";
  g.lineWidth = 1.5;
  g.strokeRect(w * 0.11, h * 0.08, w * 0.8, h * 0.84);

  g.fillStyle = faint ? "rgba(58,38,22,.34)" : "#352214";
  g.direction = "rtl";
  g.textAlign = "right";
  g.font = `${Math.round(w * 0.052)}px "Times New Roman", "SBL Hebrew", serif`;
  let line = "", y = h * 0.15;
  const words = HEBREW.split(" ");
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const t = line ? `${line} ${word}` : word;
    if (g.measureText(t).width > w * 0.72) {
      g.fillText(line, w * 0.88, y);
      line = word;
      y += w * 0.078;
    } else line = t;
  }
  g.fillText(line, w * 0.88, y);

  // рукописные строки ниже
  g.fillStyle = faint ? "rgba(65,44,26,.14)" : "rgba(58,38,22,.24)";
  for (let i = 0; i < 12; i++) {
    const len = w * 0.72 * (i % 6 === 5 ? 0.48 : 0.86 + Math.random() * 0.13);
    g.fillRect(w * 0.88 - len, y + w * 0.075 + i * w * 0.064, len, w * 0.017);
  }
}

function paintEdge(g, w, h) {
  g.fillStyle = "#dfd0ae";
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 2) {
    g.fillStyle = `rgba(75,48,20,${0.08 + Math.random() * 0.18})`;
    g.fillRect(0, y, w, 1);
  }
  // состаренный срез по верхнему и нижнему краю блока
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "rgba(45,25,8,.35)");
  grad.addColorStop(0.18, "rgba(0,0,0,0)");
  grad.addColorStop(0.82, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(45,25,8,.35)");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

function paintScrollCap(g, w, h) {
  const cx = w / 2, cy = h / 2, rMax = w * 0.49;
  g.fillStyle = "#d8c59e";
  g.fillRect(0, 0, w, h);
  // концентрические витки свёрнутого пергамента
  for (let r = rMax; r > 12; r -= 4.5) {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.strokeStyle = `rgba(68,44,18,${0.28 + (r / rMax) * 0.25})`;
    g.lineWidth = 1.6;
    g.stroke();
  }
  const rad = g.createRadialGradient(cx, cy, rMax * 0.15, cx, cy, rMax);
  rad.addColorStop(0, "rgba(35,20,8,.5)");
  rad.addColorStop(0.3, "rgba(0,0,0,0)");
  rad.addColorStop(1, "rgba(40,22,8,.38)");
  g.fillStyle = rad;
  g.fillRect(0, 0, w, h);
}

function paintScroll(g, w, h, parchmentImg) {
  paintParchmentBase(g, w, h, parchmentImg);
  // тёмный старый обрез по верхнему и нижнему краям свитка
  const edge = g.createLinearGradient(0, 0, 0, h);
  edge.addColorStop(0, "rgba(62,36,12,.38)");
  edge.addColorStop(0.06, "rgba(0,0,0,0)");
  edge.addColorStop(0.94, "rgba(0,0,0,0)");
  edge.addColorStop(1, "rgba(62,36,12,.38)");
  g.fillStyle = edge;
  g.fillRect(0, 0, w, h);

  const cols = 3, pad = w * 0.06, cw = (w - pad * (cols + 1)) / cols;
  for (let c = 0; c < cols; c++) {
    const x0 = pad + c * (cw + pad);
    g.strokeStyle = "rgba(110,72,36,.13)";
    g.lineWidth = 2;
    g.strokeRect(x0 - 12, h * 0.08, cw + 24, h * 0.84);
    if (c === 1) {
      // рубрикация красными чернилами — как в древних эфиопских рукописях
      g.fillStyle = "#8c1e16";
      g.textAlign = "left";
      g.font = `${Math.round(h * 0.058)}px Ebrima, Nyala, "Abyssinica SIL", serif`;
      g.fillText(GEEZ, x0, h * 0.15);
      g.direction = "ltr";
    }
    g.fillStyle = "rgba(48,30,16,.26)";
    for (let i = c === 1 ? 2 : 0; i < 15; i++) {
      const len = cw * (i % 6 === 5 ? 0.5 : 0.88 + Math.random() * 0.12);
      g.fillRect(x0, h * 0.11 + i * h * 0.053, len, h * 0.015);
    }
  }
}

function paintFeather(g, w, h) {
  g.clearRect(0, 0, w, h);
  const cx = w * 0.48;
  for (let i = 0; i < 170; i++) {
    const t = i / 170;
    const y = h * (0.04 + t * 0.72);
    const env = Math.sin(Math.pow(t, 0.76) * Math.PI);
    const leftW = env * w * 0.34;
    const rightW = env * w * 0.45;
    const notch = (i === 40 || i === 92 || i === 128) ? 0.62 : 1;
    const shade = Math.round(228 + Math.sin(t * 9) * 10);
    g.strokeStyle = `rgba(${shade}, ${shade - 9}, ${shade - 22}, ${0.75 + env * 0.24})`;
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(cx, y);
    g.quadraticCurveTo(cx - leftW * 0.5, y - 5, cx - leftW * notch, y - 14);
    g.moveTo(cx, y);
    g.quadraticCurveTo(cx + rightW * 0.5, y - 6, cx + rightW * notch, y - 16);
    g.stroke();
  }
  g.strokeStyle = "#d8ccb6";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(cx, h * 0.05);
  g.lineTo(cx, h * 0.96);
  g.stroke();
}

function paintSoftGlow(g, w, h, inner, outer) {
  const rad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  rad.addColorStop(0, inner);
  rad.addColorStop(0.45, outer);
  rad.addColorStop(1, "rgba(255,210,140,0)");
  g.fillStyle = rad;
  g.fillRect(0, 0, w, h);
}

function paintContactShadow(g, w, h) {
  const rad = g.createRadialGradient(w / 2, h / 2, w * 0.08, w / 2, h / 2, w * 0.5);
  rad.addColorStop(0, "rgba(0,0,0,.72)");
  rad.addColorStop(0.58, "rgba(0,0,0,.38)");
  rad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = rad;
  g.fillRect(0, 0, w, h);
}

// ---------- геометрия: фаски, гнущиеся листы, объёмный свет и пламя свечи ----------

function roundedRectShape(x, y, w, h, r) {
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function makeBeveledBoard(w, thick, d, radius = 0.06) {
  const bevel = 0.012;
  const shape = roundedRectShape(bevel, -d / 2 + bevel, w - bevel * 2, d - bevel * 2, radius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, thick - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  // нормализуем UV под [0..1] сверху вниз по обложке
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const u = clamp01(pos.getX(i) / w);
    const v = clamp01(1 - (pos.getZ(i) + d / 2) / d);
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function makeCornerBoss(size, thick, mat) {
  const s = new THREE.Shape();
  const arm = size, band = size * 0.34;
  s.moveTo(0, 0);
  s.lineTo(arm, 0);
  s.lineTo(arm, band);
  s.lineTo(band, band);
  s.lineTo(band, arm);
  s.lineTo(0, arm);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 2 });
  geo.rotateX(-Math.PI / 2);
  const g = new THREE.Group();
  const plate = new THREE.Mesh(geo, mat);
  plate.castShadow = true;
  plate.receiveShadow = true;
  g.add(plate);
  // три маленькие латунные заклёпки
  const rivetGeo = new THREE.SphereGeometry(0.016, 10, 8);
  for (const [rx, rz] of [[band * 0.5, -band * 0.5], [arm * 0.78, -band * 0.5], [band * 0.5, -arm * 0.78]]) {
    const rv = new THREE.Mesh(rivetGeo, mat);
    rv.position.set(rx, thick + 0.006, rz);
    g.add(rv);
  }
  return g;
}

function makeFlexibleSheet(pageW, pageD, segs, mat) {
  const geo = new THREE.PlaneGeometry(pageW, pageD, segs, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  deformSheet(geo, pageW, pageD, segs, 0, 0);
  return mesh;
}

function deformSheet(geo, pageW, pageD, segs, angle, liftY) {
  const pos = geo.attributes.position;
  const ds = pageW / segs;
  const halfD = pageD / 2;
  const sinA = Math.sin(angle);
  let px = 0, py = liftY;
  for (let ix = 0; ix <= segs; ix++) {
    const u = ix / segs;
    const topIdx = ix;
    const botIdx = (segs + 1) + ix;
    pos.setXYZ(topIdx, px, py, -halfD);
    pos.setXYZ(botIdx, px, py, halfD);
    if (ix < segs) {
      const lag = sinA * 0.48 * Math.pow(u, 1.35);
      const gutter = Math.sin(u * Math.PI) * 0.042 * (angle > 0.05 ? Math.min(1, angle / 0.6) : 0);
      const a = Math.max(0, Math.min(Math.PI * 0.985, angle - lag + gutter));
      px += Math.cos(a) * ds;
      py += Math.sin(a) * ds;
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

function deformScrollSheet(geo, L, segs, g, gMax) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const halfL = L / 2;
  const rep = Math.max(0.005, g / gMax);
  const uOff = (1 - rep) / 2;
  const waveAmp = Math.min(1, g / 1.2);
  for (let ix = 0; ix <= segs; ix++) {
    const u = ix / segs;
    const x = (u - 0.5) * Math.max(g, 0.002);
    const arch = Math.sin(u * Math.PI) * 0.026 * waveAmp;
    const ripple = Math.sin(u * Math.PI * 3) * 0.005 * waveAmp;
    const y = 0.014 + arch + ripple;
    const topIdx = ix;
    const botIdx = (segs + 1) + ix;
    pos.setXYZ(topIdx, x, y, -halfL);
    pos.setXYZ(botIdx, x, y, halfL);
    uv.setXY(topIdx, uOff + u * rep, 1);
    uv.setXY(botIdx, uOff + u * rep, 0);
  }
  pos.needsUpdate = true;
  uv.needsUpdate = true;
  geo.computeVertexNormals();
}

function makeVolumetricBeam(color, opacity) {
  // открытый конус с мягким Френель-затуханием без жёстких границ
  const geo = new THREE.ConeGeometry(2.85, 5.4, 48, 1, true);
  geo.translate(0, -2.7, 0);
  geo.rotateX(Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 1.85);
        float topFade = smoothstep(1.0, 0.84, vUv.y);
        float botFade = smoothstep(0.0, 0.72, vUv.y);
        float drift = 0.92 + 0.08 * sin(vUv.y * 12.0 - uTime * 0.7 + vUv.x * 6.283);
        float alpha = fresnel * topFade * botFade * drift * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function makeFlameMesh() {
  const geo = new THREE.SphereGeometry(0.052, 16, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = clamp01((y + 0.052) / 0.104);
    // вытягиваем каплю пламени вверх и заостряем кончик
    const pinch = Math.pow(1 - t * 0.78, 0.7);
    pos.setXYZ(i, x * pinch * 0.85, y * 2.4 + 0.085, z * pinch * 0.85);
  }
  pos.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uMul: { value: 1 } },
    vertexShader: `
      uniform float uTime;
      varying float vH;
      void main() {
        vH = clamp(position.y / 0.21, 0.0, 1.0);
        vec3 p = position;
        float sway = sin(uTime * 7.2 + vH * 4.0) * 0.012 + cos(uTime * 11.3) * 0.006;
        p.x += sway * vH * vH;
        p.z += cos(uTime * 6.1 + vH * 3.0) * 0.008 * vH * vH;
        p.y *= 1.0 + sin(uTime * 13.0) * 0.05 * vH;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uMul;
      varying float vH;
      void main() {
        vec3 core = vec3(1.0, 0.98, 0.86);
        vec3 mid  = vec3(1.0, 0.64, 0.16);
        vec3 tip  = vec3(0.85, 0.22, 0.04);
        vec3 col = mix(core, mid, smoothstep(0.15, 0.62, vH));
        col = mix(col, tip, smoothstep(0.58, 1.0, vH));
        float alpha = smoothstep(0.0, 0.18, vH) * (1.0 - smoothstep(0.7, 1.0, vH)) * 0.95 * uMul;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// ---------- сцена ----------

class Desk3D {
  constructor(assets) {
    this.assets = assets;
    this.dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }));
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = this.dark ? 1.12 : 1.08;
    this.aniso = r.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    const bg = new THREE.Color(this.dark ? "#0d0a08" : "#c9beac");
    this.scene.background = bg;
    this.scene.fog = new THREE.FogExp2(bg, this.dark ? 0.052 : 0.036);

    // IBL-отражения среды: тёплая лампа слева, свеча и прохладное окно справа-сзади
    this.buildEnvironment();

    // более кинематографичный низкий угол и 35° теле-объектив
    this.baseFov = 35;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.1, 60);
    this.base = { pos: new THREE.Vector3(0.28, 4.65, 8.15), look: new THREE.Vector3(0.42, 0.14, 0.25) };
    this.home = { pos: this.base.pos.clone(), look: this.base.look.clone() };
    this.cam = { pos: this.home.pos.clone(), look: this.home.look.clone(), par: 1, fov: this.baseFov };
    this.mouse = new THREE.Vector2(0, 0);
    this.smoothMouse = new THREE.Vector2(0, 0);
    this.ray = new THREE.Raycaster();
    this.anim = null;
    this.objs = {};
    this.hover = null;
    this.spotBase = this.dark ? 78 : 34;
    this.candleBase = this.dark ? 9.5 : 4.2;
    this.lightMul = 1;

    this.prepareSharedMaterials();
    this.build();
    this.loop = this.loop.bind(this);
    const cv = r.domElement;
    cv.addEventListener("pointermove", (e) => this.pointer(e));
    cv.addEventListener("pointerleave", () => { this.hover = null; this.mouse.set(0, 0); });
    cv.addEventListener("click", () => { if (this.hover) this.open(this.hover, this.tract(this.hover).href); });
    this.resizer = new ResizeObserver(() => this.resize());
  }

  buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = new THREE.Scene();
    env.background = new THREE.Color(this.dark ? "#0b0908" : "#4b433a");

    const panel = (w, h, col, pos, look) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
      m.position.set(...pos);
      m.lookAt(...look);
      env.add(m);
    };
    // тёплое янтарное пятно лампы слева
    panel(6, 6, new THREE.Color("#ffb65c").multiplyScalar(this.dark ? 4.2 : 3.2), [-6, 4, -3], [0, 0, 0]);
    // живой отблеск свечи справа-сзади
    panel(3.5, 3.5, new THREE.Color("#ff8a36").multiplyScalar(3.2), [5, 2.2, -4], [0, 0, 0]);
    // прохладный «оконный / лунный» контровой блик справа-сверху для благородного контраста на металле и коже
    panel(8, 5, new THREE.Color("#7ba2dc").multiplyScalar(this.dark ? 1.5 : 2.1), [8, 6, -6], [0, 0, 0]);
    // мягкий верхний свод и тёплый отскок от дубового стола
    panel(12, 12, new THREE.Color(this.dark ? "#241910" : "#806b55"), [0, -6, 0], [0, 0, 0]);
    panel(10, 10, new THREE.Color(this.dark ? "#161a24" : "#8a857c"), [0, 9, 2], [0, 0, 0]);

    this.scene.environment = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
  }

  texFromCanvas(c, srgb = true, repeat = null) {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.aniso;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    return t;
  }

  texFromImage(img, srgb = true, repeat = null) {
    if (!img) return null;
    const t = new THREE.Texture(img);
    t.needsUpdate = true;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.aniso;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    return t;
  }

  tex(w, h, paint, srgb = true) {
    return this.texFromCanvas(canvas(w, h, paint), srgb);
  }

  mesh(geo, mat, shadow = true) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    return m;
  }

  contactShadow(w, d, opacity = 0.72) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, opacity, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.003;
    return m;
  }

  prepareSharedMaterials() {
    this.shadowTex = this.tex(128, 128, paintContactShadow);

    // состаренная латунь с настоящими normal + roughness картами
    const brassDerived = deriveNormalAndRoughness(this.assets.brass, { size: 512, strength: 1.8, rMin: 0.24, rMax: 0.56 });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: "#d4b072",
      map: this.texFromImage(this.assets.brass, true, [2, 2]),
      normalMap: this.texFromCanvas(brassDerived.normCanvas, false, [2, 2]),
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: this.texFromCanvas(brassDerived.roughCanvas, false, [2, 2]),
      roughness: 1.0,
      metalness: 0.86,
      envMapIntensity: 1.15,
    });

    // благородный древний пергамент с волокнистой normalMap
    const parchDerived = deriveNormalAndRoughness(this.assets.parchment, { size: 512, strength: 1.1, rMin: 0.72, rMax: 0.94 });
    this.parchmentNormal = this.texFromCanvas(parchDerived.normCanvas, false);
    this.parchmentRough = this.texFromCanvas(parchDerived.roughCanvas, false);
    this.parchmentMat = new THREE.MeshStandardMaterial({
      map: this.tex(512, 512, (g, w, h) => paintParchmentBase(g, w, h, this.assets.parchment)),
      normalMap: this.parchmentNormal,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughnessMap: this.parchmentRough,
      roughness: 1.0,
    });
  }

  build() {
    const s = this.scene, dark = this.dark;

    // 1. Драматический трёхточечный свет (хиароскуро)
    s.add(new THREE.HemisphereLight(dark ? "#40332a" : "#f5ead8", dark ? "#0e0906" : "#5a4938", dark ? 0.34 : 0.78));

    // Ключевой тёплый пучок настольной лампы
    const lamp = new THREE.Vector3(-2.95, 1.98, -2.05);
    const aim = new THREE.Vector3(-0.35, 0, 0.65);
    const spot = (this.spot = new THREE.SpotLight("#ffc074", this.spotBase, 18, 0.78, 0.72, 1.85));
    spot.position.copy(lamp);
    spot.target.position.copy(aim);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.bias = -0.00035;
    spot.shadow.normalBias = 0.018;
    spot.shadow.camera.near = 0.9;
    spot.shadow.camera.far = 15;
    s.add(spot, spot.target);

    // мягкий отражённый свет прямо под абажуром
    const warmFill = (this.warmFill = new THREE.PointLight("#ffbe6e", dark ? 2.6 : 1.1, 6.2, 2));
    warmFill.position.copy(lamp).add(new THREE.Vector3(0.28, -0.35, 0.28));
    s.add(warmFill);

    // Прохладный «лунный / оконный» контровой свет справа-сзади — вырезает силуэты из тьмы
    const rim = new THREE.DirectionalLight(dark ? "#7da4df" : "#c8d9f0", dark ? 0.65 : 0.55);
    rim.position.set(6.5, 4.2, -5.5);
    s.add(rim);

    if (!dark) {
      const sun = new THREE.DirectionalLight("#fff1d8", 1.25);
      sun.position.set(4.5, 8.5, 5.5);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 6, bottom: -6, near: 1, far: 25 });
      sun.shadow.bias = -0.0004;
      s.add(sun);
    }

    // 2. Столешница из старого дуба (реальный PBR albedo + Sobel normalMap + roughnessMap)
    const woodRepeat = [2.1, 1.35];
    const woodDerived = deriveNormalAndRoughness(this.assets.wood, { size: 512, strength: 2.4, rMin: 0.34, rMax: 0.78 });
    const woodMat = new THREE.MeshStandardMaterial({
      color: dark ? "#c9b8a5" : "#e8d6c0",
      map: this.texFromImage(this.assets.wood, true, woodRepeat),
      normalMap: this.texFromCanvas(woodDerived.normCanvas, false, woodRepeat),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: this.texFromCanvas(woodDerived.roughCanvas, false, woodRepeat),
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.8,
    });
    const top = this.mesh(new THREE.BoxGeometry(15.5, 0.52, 9.6), woodMat, false);
    top.position.set(0, -0.26, 0.9);
    // профилированная кромка переднего края стола
    const trimMat = new THREE.MeshStandardMaterial({ color: dark ? "#2a190e" : "#563820", roughness: 0.42, metalness: 0.08 });
    const trimUpper = this.mesh(new THREE.BoxGeometry(15.6, 0.1, 0.12), trimMat, false);
    trimUpper.position.set(0, -0.05, 5.74);
    const trimLower = this.mesh(new THREE.BoxGeometry(15.56, 0.16, 0.08), trimMat, false);
    trimLower.position.set(0, -0.18, 5.72);
    s.add(top, trimUpper, trimLower);

    // 3. Точёная настольная лампа (LatheGeometry + изогнутый кронштейн + объёмный луч света)
    this.buildLamp(lamp, aim);

    // 4. Подсвечник с горящей свечой (живой тёплый драматизм справа-сзади)
    this.buildCandle(new THREE.Vector3(2.62, 0, -1.95));

    // 5. Гранёная стеклянная чернильница с латунной крышкой и изогнутым пером
    this.buildInkwellAndQuill(new THREE.Vector3(3.88, 0, -1.05));

    // 6. Старинная латунная лупа исследователя на заднем плане
    this.buildMagnifier(new THREE.Vector3(-0.35, 0, -1.95));

    // 7. Пылинки, плавающие в свете лампы и свечи
    const dustCount = 72;
    const dustPos = new Float32Array(dustCount * 3);
    this.dustSeed = [];
    for (let i = 0; i < dustCount; i++) {
      const x = -3.8 + Math.random() * 8.2;
      const y = 0.2 + Math.random() * 2.5;
      const z = -2.4 + Math.random() * 4.6;
      dustPos[i * 3] = x;
      dustPos[i * 3 + 1] = y;
      dustPos[i * 3 + 2] = z;
      this.dustSeed.push({ x, y, z, ph: Math.random() * 6.28, sp: 0.2 + Math.random() * 0.42, r: 0.08 + Math.random() * 0.16 });
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
    const dustTex = this.tex(32, 32, (g, w, h) => paintSoftGlow(g, w, h, "rgba(255,236,195,.95)", "rgba(255,195,120,.32)"));
    this.dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      map: dustTex, size: dark ? 0.068 : 0.048, transparent: true, opacity: dark ? 0.34 : 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    s.add(this.dust);
  }

  buildLamp(lampPos, aimPos) {
    const s = this.scene, dark = this.dark;
    const foot = new THREE.Vector3(-3.82, 0, -2.55);

    // точёное ступенчатое основание из состаренной латуни
    const baseProfile = [
      [0.01, 0.0], [0.64, 0.0], [0.63, 0.04], [0.56, 0.08], [0.52, 0.11],
      [0.42, 0.15], [0.35, 0.21], [0.16, 0.25], [0.11, 0.32], [0.075, 0.36],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const base = this.mesh(new THREE.LatheGeometry(baseProfile, 40), this.brassMat);
    base.position.copy(foot);
    const baseAO = this.contactShadow(1.65, 1.65, 0.78);
    baseAO.position.set(foot.x, 0.003, foot.z);
    s.add(base, baseAO);

    // изящный гнутый латунный кронштейн (лебединая шея)
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(foot.x, 0.34, foot.z),
      new THREE.Vector3(foot.x - 0.05, 1.32, foot.z - 0.06),
      new THREE.Vector3(foot.x + 0.08, 2.15, foot.z + 0.05),
      new THREE.Vector3(lampPos.x - 0.2, lampPos.y + 0.4, lampPos.z - 0.14),
      new THREE.Vector3(lampPos.x, lampPos.y + 0.24, lampPos.z),
    ]);
    const arm = this.mesh(new THREE.TubeGeometry(armCurve, 32, 0.044, 14, false), this.brassMat);
    const collar = this.mesh(new THREE.TorusGeometry(0.065, 0.02, 12, 24), this.brassMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(foot.x - 0.02, 1.15, foot.z - 0.04);
    s.add(arm, collar);

    // колоколообразный эмалированный абажур: точки снизу вверх для корректных внешних нормалей,
    // rotateX(-PI/2) направляет широкий раструб (+Z) точно в сторону стола (aimPos)
    const shadeProfile = [
      [0.68, -0.30], [0.65, -0.24], [0.52, -0.02], [0.36, 0.16], [0.23, 0.29], [0.15, 0.37], [0.06, 0.41],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const shadeGeo = new THREE.LatheGeometry(shadeProfile, 48);
    shadeGeo.rotateX(-Math.PI / 2);

    const enamelMat = new THREE.MeshPhysicalMaterial({
      color: "#1b3a2d", roughness: 0.24, metalness: 0.18, clearcoat: 0.72, clearcoatRoughness: 0.2, envMapIntensity: 1.2,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: "#f0cc84", emissive: "#e39b3b", emissiveIntensity: dark ? 0.72 : 0.32, roughness: 0.45, metalness: 0.25, side: THREE.BackSide,
    });
    const shadeGroup = new THREE.Group();
    const shadeOut = this.mesh(shadeGeo, enamelMat, false);
    const shadeIn = new THREE.Mesh(shadeGeo.clone().scale(0.975, 0.975, 0.975), innerMat);
    const lip = this.mesh(new THREE.TorusGeometry(0.678, 0.019, 12, 48), this.brassMat, false);
    lip.position.z = 0.30;
    const crown = this.mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.16, 24), this.brassMat, false);
    crown.rotation.x = Math.PI / 2;
    crown.position.z = -0.43;
    shadeGroup.add(shadeOut, shadeIn, lip, crown);
    shadeGroup.position.copy(lampPos);
    shadeGroup.lookAt(aimPos);
    shadeGroup.translateZ(-0.18);

    // стеклянная лампа Эдисона и мягкий ореол
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), new THREE.MeshBasicMaterial({ color: "#fff2c6" }));
    bulb.position.copy(lampPos);
    const glowTex = this.tex(128, 128, (g, w, h) => paintSoftGlow(g, w, h, "rgba(255,235,180,.72)", "rgba(255,180,90,.24)"));
    const glow = (this.bulbGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: dark ? 0.95 : 0.42,
    })));
    glow.position.copy(lampPos).add(new THREE.Vector3(0.08, -0.06, 0.08));
    glow.scale.setScalar(1.55);

    // мягкий объёмный конус света из-под абажура
    const beam = (this.beam = makeVolumetricBeam("#ffca80", dark ? 0.115 : 0.04));
    beam.position.copy(lampPos).add(new THREE.Vector3(0.05, -0.04, 0.05));
    beam.lookAt(aimPos);
    s.add(shadeGroup, bulb, glow, beam);
  }

  buildCandle(pos) {
    const s = this.scene, dark = this.dark;
    const g = new THREE.Group();

    // антикварный латунный подсвечник-блюдце с ручкой-кольцом
    const holderProfile = [
      [0.01, 0.0], [0.46, 0.0], [0.54, 0.05], [0.56, 0.09], [0.51, 0.11],
      [0.32, 0.05], [0.16, 0.07], [0.15, 0.22], [0.22, 0.26], [0.20, 0.30], [0.14, 0.28],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const holder = this.mesh(new THREE.LatheGeometry(holderProfile, 36), this.brassMat);
    const ring = this.mesh(new THREE.TorusGeometry(0.11, 0.02, 10, 22), this.brassMat);
    ring.position.set(0.55, 0.12, 0);
    g.add(holder, ring);

    // слегка оплывшая восковая свеча с тёплым полупрозрачным свечением у верха
    const waxProfile = [
      [0.135, 0.22], [0.14, 0.45], [0.132, 0.72], [0.138, 0.96], [0.126, 1.12], [0.09, 1.15], [0.02, 1.09],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const waxMat = new THREE.MeshStandardMaterial({
      color: "#ede0c4", emissive: "#b85c14", emissiveIntensity: dark ? 0.28 : 0.1, roughness: 0.58,
    });
    const wax = this.mesh(new THREE.LatheGeometry(waxProfile, 28), waxMat);
    const wick = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.07, 8), new THREE.MeshBasicMaterial({ color: "#1c1410" }));
    wick.position.y = 1.14;

    const flame = (this.flame = makeFlameMesh());
    flame.position.y = 1.14;
    const flameGlowTex = this.tex(128, 128, (ctx, w, h) => paintSoftGlow(ctx, w, h, "rgba(255,220,145,.82)", "rgba(255,140,45,.26)"));
    const flameGlow = (this.flameGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flameGlowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: dark ? 0.82 : 0.35,
    })));
    flameGlow.position.set(0, 1.24, 0);
    flameGlow.scale.setScalar(0.95);

    const candleLight = (this.candleLight = new THREE.PointLight("#ff9842", this.candleBase, 9.5, 1.8));
    candleLight.position.set(0, 1.32, 0);
    g.add(wax, wick, flame, flameGlow, candleLight);
    g.position.copy(pos);
    g.rotation.y = -0.5;

    const ao = this.contactShadow(1.3, 1.3, 0.76);
    ao.position.set(pos.x, 0.003, pos.z);
    s.add(g, ao);
  }

  buildInkwellAndQuill(pos) {
    const s = this.scene;
    const g = new THREE.Group();

    // восьмигранная тяжёлая стеклянная чернильница
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: "#101620", roughness: 0.08, metalness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.5,
    });
    const body = this.mesh(new THREE.CylinderGeometry(0.27, 0.36, 0.38, 8), glassMat);
    body.position.y = 0.19;
    const shoulder = this.mesh(new THREE.CylinderGeometry(0.16, 0.27, 0.09, 8), glassMat);
    shoulder.position.y = 0.425;
    const neck = this.mesh(new THREE.CylinderGeometry(0.145, 0.165, 0.11, 24), this.brassMat);
    neck.position.y = 0.50;
    const rim = this.mesh(new THREE.TorusGeometry(0.145, 0.018, 10, 24), this.brassMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.555;
    // откинутая латунная крышечка на шарнире
    const lid = this.mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.028, 24), this.brassMat);
    lid.position.set(-0.22, 0.64, -0.04);
    lid.rotation.z = 1.25;

    // изогнутое перо
    const quill = new THREE.Group();
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.12, 0.52, -0.08),
      new THREE.Vector3(0.32, 1.12, -0.22),
      new THREE.Vector3(0.56, 1.66, -0.34),
    ]);
    const shaft = this.mesh(new THREE.TubeGeometry(curve, 20, 0.013, 8, false), new THREE.MeshStandardMaterial({ color: "#e6dbc6", roughness: 0.46 }));
    const vaneTex = this.tex(128, 384, paintFeather);
    const vaneGeo = new THREE.PlaneGeometry(0.4, 1.32, 2, 12);
    const vp = vaneGeo.attributes.position;
    for (let i = 0; i < vp.count; i++) {
      const y = vp.getY(i);
      const t = clamp01((y + 0.66) / 1.32);
      vp.setX(i, vp.getX(i) + Math.pow(t, 1.6) * 0.16);
      vp.setZ(i, Math.sin(t * Math.PI) * 0.05);
    }
    vp.needsUpdate = true;
    vaneGeo.computeVertexNormals();
    vaneGeo.computeBoundingSphere();
    const vane = new THREE.Mesh(vaneGeo, new THREE.MeshStandardMaterial({
      map: vaneTex, transparent: true, alphaTest: 0.12, roughness: 0.76, side: THREE.DoubleSide,
    }));
    vane.position.set(0.31, 1.12, -0.2);
    vane.rotation.set(-0.22, -0.45, -0.3);
    quill.add(shaft, vane);
    quill.position.set(0, 0.46, 0);

    g.add(body, shoulder, neck, rim, lid, quill);
    g.position.copy(pos);
    const ao = this.contactShadow(0.95, 0.95, 0.74);
    ao.position.set(pos.x, 0.003, pos.z);
    s.add(g, ao);
  }

  buildMagnifier(pos) {
    const s = this.scene;
    const g = new THREE.Group();
    const rim = this.mesh(new THREE.TorusGeometry(0.44, 0.036, 14, 36), this.brassMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.04;
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: "#d9e6ec", roughness: 0.05, metalness: 0.08, transparent: true, opacity: 0.34,
      clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.8,
    });
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.02, 32), lensMat);
    lens.position.y = 0.04;
    const ferrule = this.mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.14, 16), this.brassMat);
    ferrule.rotation.z = Math.PI / 2;
    ferrule.position.set(0.51, 0.04, 0);
    const handleMat = new THREE.MeshStandardMaterial({ color: "#2b190f", roughness: 0.36, metalness: 0.06, envMapIntensity: 0.9 });
    const handleProfile = [
      [0.01, 0.0], [0.048, 0.02], [0.056, 0.25], [0.066, 0.65], [0.052, 0.85], [0.01, 0.9],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const handle = this.mesh(new THREE.LatheGeometry(handleProfile, 20), handleMat);
    handle.rotation.z = -Math.PI / 2;
    handle.position.set(0.57, 0.045, 0);
    g.add(rim, lens, ferrule, handle);
    g.position.copy(pos);
    g.rotation.y = 0.48;
    const ao = this.contactShadow(1.4, 0.95, 0.42);
    ao.position.set(pos.x + 0.22, 0.003, pos.z - 0.12);
    ao.rotation.z = 0.48;
    s.add(g, ao);
  }

  codex(t, x, z, rot, scale, tintHex, muted = false) {
    const W = 1.72, D = 2.34, T = 0.44;
    const cov = makeCoverPBR(this.assets.leather, tintHex, t.title, t.sub, muted);
    const leatherDerived = deriveNormalAndRoughness(this.assets.leather, { size: 512, strength: 2.3, rMin: 0.56, rMax: 0.86 });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: tintHex,
      map: this.texFromImage(this.assets.leather, true),
      normalMap: this.texFromCanvas(leatherDerived.normCanvas, false),
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: this.texFromCanvas(leatherDerived.roughCanvas, false),
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.85,
    });
    const coverMat = new THREE.MeshStandardMaterial({
      map: this.texFromCanvas(cov.map, true),
      normalMap: this.texFromCanvas(cov.normCanvas, false),
      normalScale: new THREE.Vector2(0.62, 0.62),
      roughnessMap: this.texFromCanvas(cov.rough, false),
      metalnessMap: this.texFromCanvas(cov.metal, false),
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 1.15,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      map: this.tex(64, 256, paintEdge), roughness: 0.88, normalMap: this.parchmentNormal, normalScale: new THREE.Vector2(0.3, 0.3),
    });
    const pageMat = new THREE.MeshStandardMaterial({
      map: this.tex(768, 1024, (g, w, h) => paintPage(g, w, h, this.assets.parchment, false)),
      normalMap: this.parchmentNormal, normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: this.parchmentRough, roughness: 1.0,
    });
    const turnMat = new THREE.MeshStandardMaterial({
      map: this.tex(512, 680, (g, w, h) => paintPage(g, w, h, this.assets.parchment, true)),
      normalMap: this.parchmentNormal, normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.9, side: THREE.DoubleSide,
    });

    const group = new THREE.Group();

    // нижняя переплётная крышка с фаской
    const backGeo = makeBeveledBoard(W, 0.056, D, 0.055);
    const back = this.mesh(backGeo, leatherMat);
    back.position.set(-W / 2, 0, 0);

    // книжный блок
    const block = this.mesh(new THREE.BoxGeometry(W - 0.14, T - 0.11, D - 0.14), [edgeMat, leatherMat, pageMat, edgeMat, edgeMat, edgeMat]);
    block.position.set(0.01, 0.055 + (T - 0.11) / 2, 0);

    // скруглённый полуцилиндрический корешок + 5 выпуклых бинтов + капталы
    const spineGeo = new THREE.CylinderGeometry(T / 2, T / 2, D, 20, 1, false, Math.PI, Math.PI);
    spineGeo.rotateX(Math.PI / 2);
    spineGeo.scale(0.42, 1, 1);
    const spine = this.mesh(spineGeo, leatherMat);
    spine.position.set(-W / 2 + 0.02, T / 2, 0);
    group.add(back, block, spine);

    for (const sz of [-0.82, -0.41, 0, 0.41, 0.82]) {
      const bandGeo = new THREE.CylinderGeometry(T / 2 + 0.016, T / 2 + 0.016, 0.048, 18, 1, false, Math.PI, Math.PI);
      bandGeo.rotateX(Math.PI / 2);
      bandGeo.scale(0.36, 1, 1);
      const band = this.mesh(bandGeo, leatherMat, false);
      band.position.set(-W / 2 - 0.004, T / 2, sz);
      group.add(band);
    }
    // тканевый каптал на торцах корешка
    const headbandMat = new THREE.MeshStandardMaterial({ color: "#7a1d1f", roughness: 0.75 });
    for (const side of [-1, 1]) {
      const hb = this.mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.14, 10), headbandMat, false);
      hb.position.set(-W / 2 + 0.08, T / 2, side * (D / 2 - 0.065));
      group.add(hb);
    }

    // верхняя крышка с фаской, тиснением, латунными уголками и застёжкой
    const pivot = new THREE.Group();
    pivot.position.set(-W / 2, T - 0.056, 0);
    const lidGeo = makeBeveledBoard(W, 0.056, D, 0.055);
    const lid = this.mesh(lidGeo, coverMat);
    pivot.add(lid);

    // внутренний пергаментный форзац на нижней стороне крышки
    const endpaper = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.14, D - 0.16), this.parchmentMat);
    endpaper.rotation.x = Math.PI / 2;
    endpaper.position.set(W / 2, -0.002, 0);
    pivot.add(endpaper);

    // латунные уголки и застёжка на активном фолианте
    if (!muted) {
      const cornerSize = 0.24;
      const c1 = makeCornerBoss(cornerSize, 0.014, this.brassMat);
      c1.position.set(W - 0.012, 0.048, -D / 2 + 0.012);
      c1.rotation.y = Math.PI;
      const c2 = makeCornerBoss(cornerSize, 0.014, this.brassMat);
      c2.position.set(W - 0.012, 0.048, D / 2 - 0.012);
      c2.rotation.y = Math.PI / 2;
      pivot.add(c1, c2);

      // латунная застёжка на обрезе
      const claspTop = this.mesh(new THREE.BoxGeometry(0.18, 0.02, 0.16), this.brassMat, false);
      claspTop.position.set(W - 0.04, 0.056, 0);
      const claspLip = this.mesh(new THREE.BoxGeometry(0.025, 0.16, 0.14), this.brassMat, false);
      claspLip.position.set(W + 0.025, -0.02, 0);
      pivot.add(claspTop, claspLip);
    }
    group.add(pivot);

    // 3 гибких перелистывающихся листа
    const pageW = W - 0.16, pageD = D - 0.18, SEGS = 16;
    const sheets = [turnMat, turnMat, pageMat].map((mat) => {
      const sh = makeFlexibleSheet(pageW, pageD, SEGS, mat);
      sh.position.set(-W / 2 + 0.08, T - 0.054, 0);
      sh.visible = false;
      group.add(sh);
      return sh;
    });

    // изогнутая шёлковая лента-закладка
    let ribbonPivot = null;
    if (t.cont) {
      ribbonPivot = new THREE.Group();
      ribbonPivot.position.set(0.36, T * 0.42, D / 2 - 0.04);
      const rCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.02, -0.10, 0.14),
        new THREE.Vector3(0.06, -0.175, 0.34),
        new THREE.Vector3(0.14, -0.182, 0.58),
      ]);
      const rGeo = new THREE.TubeGeometry(rCurve, 16, 0.026, 6, false);
      rGeo.scale(1.6, 0.16, 1);
      const ribbon = this.mesh(rGeo, new THREE.MeshStandardMaterial({ color: "#8c1b20", roughness: 0.62 }));
      ribbonPivot.add(ribbon);
      group.add(ribbonPivot);
    }

    // мягкая контактная тень прямо под книгой на столе
    const shadow = this.contactShadow(W * scale * 1.24, D * scale * 1.18, 0.78);
    shadow.position.set(x, 0.003, z);
    shadow.rotation.z = -rot;
    this.scene.add(shadow);

    group.scale.setScalar(scale);
    group.position.set(x, 0, z);
    group.rotation.y = rot;
    this.scene.add(group);

    let lastK = -1;
    const unfold = (k) => {
      if (Math.abs(k - lastK) < 1e-4) return;
      lastK = k;
      const kCover = easeInOut(seg(k, 0, 0.88));
      pivot.rotation.z = kCover * Math.PI * 0.985;
      const showTurn = k > 0.06;
      const showBreeze = k > 0.12 && k < 0.92;
      const angles = [
        easeInOut(seg(k, 0.09, 0.85)) * Math.PI * 0.968,
        easeInOut(seg(k, 0.20, 0.95)) * Math.PI * 0.952,
        Math.sin(seg(k, 0.12, 0.92) * Math.PI) * 0.13,
      ];
      sheets[0].visible = showTurn;
      sheets[1].visible = showTurn;
      sheets[2].visible = showBreeze;
      if (showTurn) {
        deformSheet(sheets[0].geometry, pageW, pageD, SEGS, angles[0], 0.002);
        deformSheet(sheets[1].geometry, pageW, pageD, SEGS, angles[1], 0.005);
      }
      if (showBreeze) deformSheet(sheets[2].geometry, pageW, pageD, SEGS, angles[2], 0.004);
      if (ribbonPivot) ribbonPivot.rotation.x = k * 0.24;
    };
    unfold(0);

    return {
      group, shadow, kind: "codex", base: { x, z, rot }, center: (-W / 2) * scale, anchor: (D / 2) * scale + 0.26,
      unfold,
    };
  }

  scroll(t, x, z, rot) {
    const L = 1.78, rr = 0.21, GMAX = 2.95, SEGS = 24;
    const sheetTex = this.tex(2400, 1400, (g, w, h) => paintScroll(g, w, h, this.assets.parchment));
    const rollSideMat = new THREE.MeshStandardMaterial({
      map: this.tex(512, 512, (g, w, h) => paintParchmentBase(g, w, h, this.assets.parchment)),
      normalMap: this.parchmentNormal, normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: this.parchmentRough, roughness: 1.0,
    });
    const capMat = new THREE.MeshStandardMaterial({ map: this.tex(256, 256, paintScrollCap), roughness: 0.9 });
    const darkWoodMat = new THREE.MeshStandardMaterial({
      color: "#4d2e17", map: this.texFromImage(this.assets.wood, true), roughness: 0.42, metalness: 0.05, envMapIntensity: 0.9,
    });

    // точёный резной профиль деревянных ручек свитка (LatheGeometry)
    const handleProfile = [
      [0.01, 0.0], [0.22, 0.0], [0.235, 0.025], [0.215, 0.05], [0.095, 0.075],
      [0.068, 0.12], [0.052, 0.22], [0.078, 0.29], [0.095, 0.34], [0.085, 0.39], [0.042, 0.43], [0.01, 0.45],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const handleGeo = new THREE.LatheGeometry(handleProfile, 28);

    const group = new THREE.Group();
    const roller = () => {
      const r = new THREE.Group();
      const paper = this.mesh(new THREE.CylinderGeometry(rr, rr, L, 44), [rollSideMat, capMat, capMat]);
      paper.rotation.x = Math.PI / 2;
      r.add(paper);
      for (const side of [-1, 1]) {
        const hMesh = this.mesh(handleGeo, darkWoodMat);
        hMesh.rotation.x = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        hMesh.position.z = side * (L / 2 - 0.005);
        // латунное декоративное кольцо у фланца и навершие
        const collar = this.mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.036, 22), this.brassMat);
        collar.rotation.x = Math.PI / 2;
        collar.position.z = side * (L / 2 + 0.095);
        const tip = this.mesh(new THREE.SphereGeometry(0.035, 14, 10), this.brassMat);
        tip.position.z = side * (L / 2 + 0.45);
        r.add(hMesh, collar, tip);
      }
      r.userData.paper = paper;
      r.position.y = rr;
      group.add(r);
      return r;
    };
    const left = roller(), right = roller();
    const sheetL = L - 0.04;
    const sheetGeo = new THREE.PlaneGeometry(1, sheetL, SEGS, 1);
    const sheet = this.mesh(sheetGeo, new THREE.MeshStandardMaterial({
      map: sheetTex, normalMap: this.parchmentNormal, normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: this.parchmentRough, roughness: 1.0, side: THREE.DoubleSide,
    }), false);
    group.add(sheet);

    const shadow = this.contactShadow(1.35, L * 1.25, 0.72);
    shadow.position.set(x, 0.003, z);
    shadow.rotation.z = -rot;
    this.scene.add(shadow);

    let lastK = -1;
    const gap = (g) => {
      left.position.x = -(g / 2 + rr);
      right.position.x = g / 2 + rr;
      left.rotation.z = g / 2 / rr;
      right.rotation.z = -g / 2 / rr;
      const shrink = 1 - 0.3 * (g / GMAX);
      for (const r of [left, right]) r.userData.paper.scale.set(shrink, 1, shrink);
      deformScrollSheet(sheetGeo, sheetL, SEGS, g, GMAX);
    };
    const unfold = (k) => {
      if (Math.abs(k - lastK) < 1e-4) return;
      lastK = k;
      gap(0.02 + k * (GMAX - 0.02));
    };
    unfold(0);
    group.position.set(x, 0, z);
    group.rotation.y = rot;
    this.scene.add(group);
    return { group, shadow, kind: "scroll", base: { x, z, rot }, center: 0, anchor: L / 2 + 0.56, unfold };
  }

  setup(tracts) {
    if (this.objs.ot) return;
    const [ot, enoch, jub] = tracts;
    if (ot) this.objs.ot = this.codex(ot, -1.62, 0.56, 0.15, 1.0, "#572115", false);
    if (enoch) this.objs.enoch = this.scroll(enoch, 1.48, 0.50, -0.13);
    if (jub) this.objs.jub = this.codex(jub, 3.68, 1.02, -0.38, 0.66, "#3b3733", true);
    for (const [id, o] of Object.entries(this.objs)) {
      o.hoverT = 0;
      o.y = 0;
      o.k = 0;
      o.group.traverse((m) => { m.userData.tract = id; });
    }
  }

  // ---------- подключение к странице ----------

  attach(el, tracts, opts) {
    this.el = el;
    this.tracts = tracts;
    this.opts = opts;
    this.reduce = opts.reduce;
    this.setup(tracts);
    this.reset();
    const later = (t) => (t.later ? " dim" : "");
    el.innerHTML = `<div class="d3-vignette"></div><div class="d3-ui"><div class="desk-head"><h1>Читалка</h1><p>Выберите трактат</p></div>
      ${tracts.map((t) => `<div class="d3-label${later(t)}" data-id="${t.id}">
        <button class="t-open"${t.later ? " disabled" : ""}><span class="t-label"><b>${esc(t.title)}</b><small>${esc(t.info)}</small></span></button>
        ${t.cont ? `<button class="t-cont">${esc(t.cont.label)}</button>` : ""}</div>`).join("")}</div>
      <div class="desk-veil"></div>`;
    el.prepend(this.renderer.domElement);
    this.ui = el.querySelector(".d3-ui");
    this.veil = el.querySelector(".desk-veil");
    this.labels = {};
    for (const t of tracts) {
      const lab = el.querySelector(`.d3-label[data-id="${t.id}"]`);
      this.labels[t.id] = lab;
      if (t.later) continue;
      lab.querySelector(".t-open").onclick = () => this.open(t.id, t.href);
      lab.addEventListener("mouseenter", () => { this.hover = t.id; });
      lab.addEventListener("mouseleave", () => { this.hover = null; });
      const cont = lab.querySelector(".t-cont");
      if (cont) cont.onclick = () => this.open(t.id, t.cont.href);
    }
    this.resizer.observe(el);
    this.resize();
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
    if (this.objs[opts.from]) {
      this.close(opts.from);
    } else {
      this.render();
      this.updateLabels();
    }
  }

  detach() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.anim = null;
    this.renderer.domElement.remove();
  }

  reset() {
    this.busy = false;
    this.hover = null;
    this.anim = null;
    this.lightMul = 1;
    for (const o of Object.values(this.objs)) {
      o.k = 0;
      o.unfold(0);
      o.y = 0;
      o.hoverT = 0;
      o.group.position.set(o.base.x, 0, o.base.z);
      o.group.rotation.set(0, o.base.rot, 0);
      if (o.shadow) o.shadow.material.opacity = o.kind === "codex" ? 0.78 : 0.72;
    }
    this.cam.pos.copy(this.home.pos);
    this.cam.look.copy(this.home.look);
    this.cam.par = 1;
    this.cam.fov = this.baseFov;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
  }

  tract(id) {
    return this.tracts.find((t) => t.id === id);
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const fit = Math.max(1, 1.66 / this.camera.aspect);
    this.home.pos.copy(this.base.look).add(new THREE.Vector3().subVectors(this.base.pos, this.base.look).multiplyScalar(fit));
    if (!this.busy) {
      this.cam.pos.copy(this.home.pos);
      this.updateLabels();
    }
  }

  pointer(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    if (this.busy) return;
    this.ray.setFromCamera(this.mouse, this.camera);
    const hit = this.ray.intersectObjects(Object.values(this.objs).map((o) => o.group), true)[0];
    const id = hit?.object.userData.tract;
    this.hover = id && !this.tract(id)?.later ? id : null;
    this.renderer.domElement.style.cursor = this.hover ? "pointer" : "";
  }

  // ---------- единый непрерывный таймлайн открытия / закрытия ----------

  runTimeline(ms, step) {
    if (this.reduce) {
      step(1);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.anim = { t0: performance.now(), ms, step, resolve };
    });
  }

  trajectory(id) {
    const o = this.objs[id];
    const liftY = 0.54;
    const closedCenter = new THREE.Vector3(o.base.x, liftY, o.base.z);
    const openCenter = new THREE.Vector3(o.base.x + o.center, liftY, o.base.z);
    const camMid = openCenter.clone().add(new THREE.Vector3(0, 3.85, 1.78));
    const camDive = openCenter.clone().add(new THREE.Vector3(0, 1.08, 0.22));
    return { liftY, closedCenter, openCenter, camMid, camDive };
  }

  async open(id, href) {
    if (this.busy) return;
    this.busy = true;
    this.hover = null;
    this.renderer.domElement.style.cursor = "";
    this.ui.classList.add("gone");

    const o = this.objs[id], c = this.cam;
    const tr = this.trajectory(id);
    const p0 = this.camera.position.clone();
    const p1 = p0.clone().lerp(tr.camMid, 0.55).add(new THREE.Vector3(0, 0.85, 0));
    const l0 = c.look.clone();
    const y0 = o.group.position.y;
    const rx0 = o.group.rotation.x;
    const ry0 = o.group.rotation.y;
    const u0 = o.k || 0;
    const sh0 = o.shadow ? o.shadow.material.opacity : 0;
    c.par = 0;

    const others = Object.entries(this.objs).filter(([k]) => k !== id).map(([, x]) => x);
    const targetLook = new THREE.Vector3();

    await this.runTimeline(1520, (t) => {
      const uLift = easeOut(seg(t, 0.0, 0.48));
      const uTiltSettle = easeInOut(seg(t, 0.55, 1.0));
      o.y = lerp(y0, tr.liftY, uLift);
      o.group.position.y = o.y;
      o.group.rotation.y = lerp(ry0, 0, uLift);
      o.group.rotation.x = lerp(lerp(rx0, 0.16, uLift), 0.11, uTiltSettle);
      if (o.shadow) o.shadow.material.opacity = lerp(sh0, 0.18, uLift);

      const uOpen = easeInOut(seg(t, 0.18, 0.78));
      o.k = lerp(u0, 1, uOpen);
      o.unfold(o.k);

      const s = 0.58 * easeInOut(seg(t, 0.0, 0.68)) + 0.42 * easeInQuad(seg(t, 0.46, 1.0));
      cubicBezier(c.pos, p0, p1, tr.camMid, tr.camDive, s);

      targetLook.lerpVectors(tr.closedCenter, tr.openCenter, uOpen);
      c.look.lerpVectors(l0, targetLook, easeInOut(seg(t, 0.0, 0.48)));

      c.fov = lerp(this.baseFov, 30.5, easeInOut(seg(t, 0.48, 1.0)));

      const v = easeIn(seg(t, 0.66, 1.0));
      this.veil.style.opacity = String(v);
      this.lightMul = this.dark ? lerp(1, 0.35, v) : 1;

      for (const other of others) {
        other.hoverT *= 0.88;
        this.applyRestPose(other);
      }
    });

    if (this.running && this.opts.live()) this.opts.onOpen(href);
  }

  async close(id) {
    this.busy = true;
    this.hover = null;
    this.ui.classList.add("gone");

    const o = this.objs[id], c = this.cam;
    const tr = this.trajectory(id);
    const homePos = this.home.pos.clone();
    const homeLook = this.home.look.clone();
    const p1 = homePos.clone().lerp(tr.camMid, 0.55).add(new THREE.Vector3(0, 0.85, 0));
    const targetLook = new THREE.Vector3();
    const baseSh = o.kind === "codex" ? 0.78 : 0.72;

    c.pos.copy(tr.camDive);
    c.look.copy(tr.openCenter);
    c.par = 0;
    c.fov = 30.5;
    o.y = tr.liftY;
    o.group.position.y = tr.liftY;
    o.group.rotation.set(0.11, 0, 0);
    o.k = 1;
    o.unfold(1);
    if (o.shadow) o.shadow.material.opacity = 0.18;
    this.veil.style.opacity = "1";
    this.lightMul = this.dark ? 0.35 : 1;

    let uiShown = false;

    await this.runTimeline(1280, (t) => {
      const v = 1 - easeOut(seg(t, 0.0, 0.34));
      this.veil.style.opacity = String(v);
      this.lightMul = this.dark ? lerp(1, 0.35, v) : 1;

      const uOpen = 1 - easeInOut(seg(t, 0.16, 0.72));
      o.k = uOpen;
      o.unfold(o.k);

      const uDrop = easeInOut(seg(t, 0.42, 1.0));
      o.y = lerp(tr.liftY, 0, uDrop);
      o.group.position.y = o.y;
      o.group.rotation.y = lerp(0, o.base.rot, uDrop);
      o.group.rotation.x = lerp(lerp(0.11, 0.15, easeOut(seg(t, 0.0, 0.42))), 0, uDrop);
      if (o.shadow) o.shadow.material.opacity = lerp(0.18, baseSh, uDrop);

      const s = 1 - (0.44 * easeOut(seg(t, 0.0, 0.52)) + 0.56 * easeInOut(seg(t, 0.32, 1.0)));
      cubicBezier(c.pos, homePos, p1, tr.camMid, tr.camDive, clamp01(s));

      targetLook.lerpVectors(tr.closedCenter, tr.openCenter, uOpen);
      c.look.lerpVectors(targetLook, homeLook, easeInOut(seg(t, 0.46, 1.0)));
      c.fov = lerp(30.5, this.baseFov, easeOut(seg(t, 0.0, 0.52)));
      c.par = easeInOut(seg(t, 0.72, 1.0));

      if (!uiShown && t >= 0.7) {
        uiShown = true;
        this.render();
        this.updateLabels();
        this.ui.classList.remove("gone");
      }
    });

    this.veil.style.opacity = "0";
    this.lightMul = 1;
    c.par = 1;
    c.fov = this.baseFov;
    o.hoverT = 0;
    this.busy = false;
    this.render();
    this.updateLabels();
  }

  applyRestPose(o) {
    const h = o.hoverT;
    o.group.position.y = o.y + h * (o.kind === "codex" ? 0.08 : 0.065);
    o.group.rotation.x = h * (o.kind === "codex" ? 0.075 : 0.05);
    o.group.rotation.y = o.base.rot;
    if (o.shadow) o.shadow.material.opacity = lerp(o.kind === "codex" ? 0.78 : 0.72, 0.52, h);
    const peek = h * (o.kind === "codex" ? 0.045 : 0.035);
    o.k = peek;
    o.unfold(peek);
  }

  // ---------- кадр ----------

  loop(now) {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    const damp = 1 - Math.exp(-dt * 6.5);
    this.smoothMouse.x += (this.mouse.x - this.smoothMouse.x) * damp;
    this.smoothMouse.y += (this.mouse.y - this.smoothMouse.y) * damp;

    if (this.anim) {
      const a = this.anim;
      const t = Math.min(1, (now - a.t0) / a.ms);
      a.step(t);
      if (t >= 1) {
        this.anim = null;
        a.resolve();
      }
    } else {
      const hoverDamp = 1 - Math.exp(-dt * 9.0);
      for (const [id, o] of Object.entries(this.objs)) {
        const target = this.hover === id ? 1 : 0;
        if (Math.abs(target - o.hoverT) > 1e-4 || target > 0) {
          o.hoverT += (target - o.hoverT) * hoverDamp;
          this.applyRestPose(o);
        }
      }
    }

    // живой свет лампы, мерцание свечи, объёмный луч и пылинки
    const sec = now * 0.001;
    this.idleBreath = this.reduce ? 0 : Math.sin(sec * 0.55) * 0.045;
    if (!this.reduce) {
      const lampBreath = 1 + Math.sin(sec * 1.8) * 0.015 + Math.sin(sec * 4.5) * 0.007;
      this.spot.intensity = this.spotBase * this.lightMul * lampBreath;
      this.warmFill.intensity = (this.dark ? 2.6 : 1.1) * this.lightMul * lampBreath;
      this.bulbGlow.material.opacity = (this.dark ? 0.95 : 0.42) * this.lightMul * lampBreath;
      this.beam.material.uniforms.uTime.value = sec;
      this.beam.material.uniforms.uOpacity.value = (this.dark ? 0.115 : 0.04) * this.lightMul * lampBreath;

      const flicker = 1 + Math.sin(sec * 6.4) * 0.07 + Math.sin(sec * 14.2) * 0.045 + Math.cos(sec * 23.1) * 0.025;
      this.candleLight.intensity = this.candleBase * this.lightMul * flicker;
      this.flame.material.uniforms.uTime.value = sec;
      this.flame.material.uniforms.uMul.value = this.lightMul;
      this.flameGlow.material.opacity = (this.dark ? 0.82 : 0.35) * this.lightMul * flicker;

      const dp = this.dust.geometry.attributes.position;
      for (let i = 0; i < this.dustSeed.length; i++) {
        const p = this.dustSeed[i];
        dp.setXYZ(
          i,
          p.x + Math.sin(sec * p.sp + p.ph) * p.r,
          p.y + Math.cos(sec * p.sp * 0.7 + p.ph) * p.r * 0.7,
          p.z + Math.sin(sec * p.sp * 0.5 + p.ph * 1.3) * p.r,
        );
      }
      dp.needsUpdate = true;
    }

    this.render();
    if (this.ui && !this.ui.classList.contains("gone")) this.updateLabels();
  }

  render() {
    const c = this.cam;
    if (Math.abs(this.camera.fov - c.fov) > 1e-3) {
      this.camera.fov = c.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(
      c.pos.x + this.smoothMouse.x * 0.46 * c.par,
      c.pos.y + this.smoothMouse.y * 0.24 * c.par + (this.idleBreath || 0) * c.par,
      c.pos.z,
    );
    this.camera.lookAt(c.look);
    this.renderer.render(this.scene, this.camera);
  }

  updateLabels() {
    if (!this.el || !this.labels) return;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    const v = new THREE.Vector3();
    for (const [id, o] of Object.entries(this.objs)) {
      const lab = this.labels[id];
      if (!lab) continue;
      v.set(0, 0, o.anchor).applyAxisAngle(new THREE.Vector3(0, 1, 0), o.group.rotation.y).add(o.group.position).project(this.camera);
      lab.style.left = `${((v.x + 1) / 2) * w}px`;
      lab.style.top = `${((1 - v.y) / 2) * h}px`;
      lab.classList.toggle("hot", this.hover === id);
    }
  }
}
