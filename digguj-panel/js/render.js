// Silnik rysujący slajdy na <canvas>.
// Funkcje NIE czytają niczego z DOM – dostają:
//   cfg    – ustawienia posta (te same klucze co pola formularza, patrz DEFAULTS),
//   assets – { coverImg, logoImg, diggujImg } (obiekty Image albo null),
//   slide  – { text, imgObj, panX, panY, zoom, rotation }.

/** Wersja plików panelu (musi się zgadzać z js/editor.js, js/export.js i pages/editor.html). */
export const BUILD = 10;

export const W = 1080;

export const DEFAULTS = {
  postMode: 'album',
  postFormat: 'carousel',
  coverDuration: '3',
  slideDuration: '4',
  transType: 'flip',
  coverBlurAmt: '15',
  coverDimAmt: '50',
  szArtist: '42',
  colArtist: '#f0e040',
  szTitle: '90',
  colTitle: '#ffffff',
  szYear: '26',
  colYear: '#a6a6a6',
  szSlideHeader: '106',
  colSlideArtist: '#f0e040',
  colSlideTitle: '#ffffff',
  albumArtist: '',
  albumTitle: '',
  albumYear: '',
  albumLabel: '',
  calDate: '',
  calEvents: '',
  // Slajd końcowy z wezwaniem do akcji (CTA)
  ctaEnabled: '1',
  ctaStyle: 'card',
  ctaLabel: 'JEŚLI PODOBA CI SIĘ TO, CO ROBIMY',
  ctaTitle: 'UDOSTĘPNIJ I ZREPOSTUJ',
  ctaText: 'Każde udostępnienie pomaga nam dotrzeć do kolejnych fanów muzyki. Dzięki, że jesteś z nami!',
  ctaHandle: '',
  // Nagłówek slajdów: 'stacked' – wykonawca nad tytułem, 'inline' – w jednej linii z kropką
  slideHeaderLayout: 'stacked',
  // Animowany 1. slajd (MP4 dodawany do ZIP-a karuzeli) – domyślnie wyłączony
  coverAnim: '0',
  coverAnimStyle: 'wave',
  coverAnimHint: '1',
};

/** Pola CTA – można je zapisać jako domyślne dla nowych postów. */
export const CTA_FIELDS = ['ctaEnabled', 'ctaStyle', 'ctaLabel', 'ctaTitle', 'ctaText', 'ctaHandle'];

/** Style slajdu CTA: szklana karta, karta z logo w medalionie, sam tekst na rozmytym tle. */
export const CTA_STYLES = ['card', 'medallion', 'plain'];

const int = (v, fallback) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};

export const isTallFormat = (format) => format === 'reel' || format === 'video';

/** Slajdy, które faktycznie trafią do posta (mają tekst albo zdjęcie). */
export function getActiveSlides(slides) {
  return slides
    .map((s, index) => ({ ...s, index, text: (s.text || '').trim() }))
    .filter((s) => s.text !== '' || s.imgObj);
}

function countContentSlides(mode, slides) {
  const active = getActiveSlides(slides).length;
  return mode === 'album' ? active + 1 : active;
}

/** Czy na końcu posta dokleić slajd CTA – tylko karuzele 4:5 (bez rolek, wideo i kalendarium). */
export function hasCtaSlide(cfg, slides) {
  return cfg.postMode !== 'calendar' && cfg.postFormat === 'carousel' && cfg.ctaEnabled === '1'
    && countContentSlides(cfg.postMode, slides) > 0;
}

/** Liczba canvasów w podglądzie (okładka + ciekawostki + ewentualnie CTA). */
export function countCanvases(cfg, slides) {
  if (cfg.postMode === 'calendar') return 1;
  return countContentSlides(cfg.postMode, slides) + (hasCtaSlide(cfg, slides) ? 1 : 0);
}

/** Indeks slajdu (w tablicy slides) dla danego canvasa podglądu albo -1 (okładka / kalendarium). */
export function slideIndexForCanvas(mode, slides, canvasIndex) {
  if (mode === 'calendar') return -1;
  const active = getActiveSlides(slides);
  const sIndex = mode === 'album' ? canvasIndex - 1 : canvasIndex;
  return sIndex >= 0 && active[sIndex] ? active[sIndex].index : -1;
}

export function recommendedSlideSeconds(slides) {
  let maxWords = 0;
  for (const s of slides) {
    const text = (s.text || '').trim();
    if (text) maxWords = Math.max(maxWords, text.split(/\s+/).length);
  }
  return maxWords > 0 ? Math.max(3, Math.ceil(maxWords / 3) + 2) : 4;
}

function prepareCanvas(canvas, H, scale) {
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);
  return ctx;
}

/** Rozmiar zdjęcia wypełniającego ramkę w×h (bez pustych pól) przy danym przybliżeniu. */
function coverSize(img, w, h, zoom = 1) {
  const imgRatio = img.width / img.height;
  const size = imgRatio > w / h ? { w: h * imgRatio, h } : { w, h: w / imgRatio };
  return { w: size.w * zoom, h: size.h * zoom };
}

/**
 * Geometria zdjęcia obróconego o `rotation` stopni w ramce w×h: skala, przy której ramka jest
 * w całości wypełniona (bez pustych rogów), razy `zoom`, oraz zakres przesunięcia w osiach zdjęcia.
 */
function rotatedFit(img, w, h, zoom, rotation) {
  const rad = (rotation * Math.PI) / 180;
  const quarter = Math.round(rotation / 90);
  const fine = rad - (quarter * Math.PI) / 2; // obrót „dokładny”, −45°…45°
  const odd = Math.abs(quarter) % 2 === 1;   // obrót o 90°/270° zamienia boki zdjęcia
  const iw = odd ? img.height : img.width;
  const ih = odd ? img.width : img.height;
  const c = Math.abs(Math.cos(fine));
  const sn = Math.abs(Math.sin(fine));
  const ex = (w * c + h * sn) / 2; // połowa ramki widziana w osiach zdjęcia
  const ey = (w * sn + h * c) / 2;
  const scale = Math.max((2 * ex) / iw, (2 * ey) / ih) * zoom;
  return { rad, fine, scale, limX: (iw * scale) / 2 - ex, limY: (ih * scale) / 2 - ey };
}

/** Przesunięcie ograniczone tak, żeby (obrócone, przybliżone) zdjęcie zawsze wypełniało ramkę w×h. */
export function clampPhotoPan(img, w, h, panX, panY, zoom = 1, rotation = 0) {
  const { fine, limX, limY } = rotatedFit(img, w, h, zoom, rotation);
  const cos = Math.cos(fine), sin = Math.sin(fine);
  // w osiach zdjęcia (obrót o −fine), ograniczenie, z powrotem do osi ramki
  const u = Math.max(-limX, Math.min(limX, panX * cos + panY * sin));
  const v = Math.max(-limY, Math.min(limY, -panX * sin + panY * cos));
  return { x: u * cos - v * sin, y: u * sin + v * cos };
}

/**
 * Zdjęcie wypełniające ramkę. panX/panY – przesunięcie kadru (px 1080p), zoom – przybliżenie
 * (1 = całe zdjęcie dopasowane do ramki), rotation – obrót w stopniach.
 * Przesunięcie jest ograniczane, żeby nie było pustych pól.
 */
export function drawImageProp(ctx, img, x, y, w, h, panX = 0, panY = 0, zoom = 1, rotation = 0) {
  if (rotation) {
    const { rad, scale } = rotatedFit(img, w, h, zoom, rotation);
    const pan = clampPhotoPan(img, w, h, panX, panY, zoom, rotation);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.clip();
    ctx.translate(x + w / 2 + pan.x, y + h / 2 + pan.y);
    ctx.rotate(rad);
    ctx.drawImage(img, -dw / 2 - 1, -dh / 2 - 1, dw + 2, dh + 2);
    ctx.restore();
    return;
  }
  const { w: renderW, h: renderH } = coverSize(img, w, h, zoom);
  const limX = (renderW - w) / 2;
  const limY = (renderH - h) / 2;
  const offsetX = (w - renderW) / 2 + Math.max(-limX, Math.min(limX, panX));
  const offsetY = (h - renderH) / 2 + Math.max(-limY, Math.min(limY, panY));
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.clip();
  ctx.drawImage(img, x + offsetX - 1, y + offsetY - 1, renderW + 2, renderH + 2);
  ctx.restore();
}

/** Kadr zdjęcia slajdu (ramka 980×640) ograniczony tak, żeby ramka była zawsze wypełniona. */
export function clampSlidePan(img, panX, panY, zoom = 1, rotation = 0) {
  return clampPhotoPan(img, W - 100, 640, panX, panY, zoom, rotation);
}

/** Skala zdjęcia slajdu przy danym przybliżeniu i obrocie (do obracania wokół środka ramki). */
export function slidePhotoScale(img, zoom = 1, rotation = 0) {
  return rotatedFit(img, W - 100, 640, zoom, rotation).scale;
}

/** Przybliżenie zdjęcia na slajdzie: od 100% (całe zdjęcie w ramce) do 300%. */
export const SLIDE_ZOOM = { min: 1, max: 3 };

/** Położenie ramki ze zdjęciem na slajdzie (w pikselach 1080p) – do obsługi myszy w edytorze. */
export function slidePhotoFrame(format) {
  return { x: 50, y: isTallFormat(format) ? 420 : 210, w: W - 100, h: 640 };
}

export function getLines(ctx, text, maxW) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const testLine = line + (line === '' ? '' : ' ') + word;
    if (ctx.measureText(testLine).width > maxW && line !== '') {
      lines.push(line);
      line = word;
    } else line = testLine;
  }
  if (line !== '') lines.push(line);
  return lines;
}

// ─────────────────────────────── CZYTELNE ŁAMANIE TEKSTU ───────────────────────────────
const DASH_RE = /^[–—-]+$/;               // samodzielny myślnik / półpauza
const SHORT_WORD_RE = /^[aiouwzAIOUWZ]$/; // jednoliterowe spójniki i przyimki
const NUMBER_RE = /^\d+(?:[.,:/]\d+)*%?$/; // liczby, daty, godziny ("60", "1991", "3,5") – bez kończącej interpunkcji
// skróty i inicjały, które nie powinny zostać na końcu linii ("np.", "tzw.", "dr", "J.", "Sgt.")
const ABBREV_RE = /^[„"(]?(?:np|tzw|m\.in|ok|ul|św|dr|nr|im|tj|godz|ang|ks|prof|mgr|inż|pt|wyd|t|s|r|[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]{0,2})\.?$/;
const isAbbrev = (w) => w.length <= 6 && ABBREV_RE.test(w) && (/\.$/.test(w) || /^(?:dr|nr|ks|prof|mgr|inż)$/i.test(w));
const BREAK_AFTER_RE = /[.,;:!?…–—)»”"]$/; // naturalne miejsce na koniec linii

const OPEN_QUOTE_RE = /^[„"“«(]/;
const CLOSE_QUOTE_RE = /[”"»)][”"»)]*[.,;:!?…]*$/;
const STARTS_UPPER_RE = /^[„"“«(]?[A-ZĄĆĘŁŃÓŚŹŻ]/;
const ENDS_CLAUSE_RE = /[.,;:!?…–—]$/;
const ORDINAL_RE = /^\d+\.$/; // liczebnik porządkowy ("1. miejscu")

/** Słowa akapitu; myślnik dokleja się do poprzedniego słowa, żeby nigdy nie zaczynał linii. */
function textWords(paragraph) {
  const words = [];
  for (const word of paragraph.split(' ')) {
    if (DASH_RE.test(word) && words.length) words[words.length - 1] += ' ' + word;
    else words.push(word);
  }
  return words;
}

/**
 * Kara za złamanie linii po słowie `i` (0 = obojętnie, ujemna = dobre miejsce):
 * nie zostawiamy na końcu linii jednoliterowych słów, liczb i skrótów, nie rozdzielamy
 * tytułów w cudzysłowie („Brand New Day”) ani nazw własnych (Los Angeles, Paul McCartney).
 */
function breakPenalties(words, maxW) {
  const glue = (maxW * 0.45) ** 2;
  const keep = (maxW * 0.35) ** 2;
  const bonus = (maxW * 0.12) ** 2;
  const lastWord = (w) => w.slice(w.lastIndexOf(' ') + 1);
  const pen = new Array(words.length).fill(0);
  let inQuote = false;
  for (let i = 0; i < words.length - 1; i++) {
    const w = words[i];
    const next = words[i + 1];
    if (!inQuote && OPEN_QUOTE_RE.test(w) && !CLOSE_QUOTE_RE.test(w.slice(1))) inQuote = true;
    else if (inQuote && CLOSE_QUOTE_RE.test(w)) inQuote = false;
    if (SHORT_WORD_RE.test(w) || NUMBER_RE.test(w) || isAbbrev(w) || (ORDINAL_RE.test(w) && /^[a-ząćęłńóśźż]/.test(next))) pen[i] += glue;
    else if (ORDINAL_RE.test(next) && i + 2 < words.length && /^[a-ząćęłńóśźż]/.test(words[i + 2])) pen[i] += keep;
    else if (inQuote) pen[i] += keep;
    else if (!ENDS_CLAUSE_RE.test(w) && STARTS_UPPER_RE.test(lastWord(w)) && STARTS_UPPER_RE.test(next)) pen[i] += keep;
    else if (BREAK_AFTER_RE.test(w)) pen[i] -= bonus;
  }
  return pen;
}

/** Szerokości słów i odstępu oraz limit szerokości dla linii o danym numerze. */
function measureWords(ctx, words, maxW, firstW) {
  return {
    widths: words.map((w) => ctx.measureText(w).width),
    space: ctx.measureText(' ').width,
    limit: (line) => (line === 0 ? firstW : maxW),
  };
}

/** Najmniejsza liczba linii (zwykłe łamanie zachłanne). 0 = jakieś słowo się nie mieści. */
function greedyCount({ widths, space, limit }) {
  let count = 1;
  let current = widths[0];
  if (current > limit(0)) return 0;
  for (let k = 1; k < widths.length; k++) {
    if (current + space + widths[k] <= limit(count - 1)) current += space + widths[k];
    else {
      if (widths[k] > limit(count)) return 0;
      count++;
      current = widths[k];
    }
  }
  return count;
}

/**
 * Łamie słowa na dokładnie `count` linii. Domyślnie wyrównuje długość linii (minimalna suma
 * kwadratów wolnego miejsca); `fill` – wypełnia linie do pełnej szerokości, a krótsza może być
 * tylko ostatnia (byle nie z jednym słowem). Do tego kary za złe miejsca łamania.
 * Zwraca null, gdy się nie da; `lines.bad` = liczba złamań w miejscach, których chcieliśmy uniknąć.
 */
function balanceWords(ctx, words, m, count, fill) {
  const n = words.length;
  if (count === 1) return Object.assign([words.join(' ')], { bad: 0 });
  if (n < count) return null;
  const { widths, space, limit } = m;
  const maxW = limit(1);
  const pen = breakPenalties(words, maxW);
  const shortLast = maxW * 0.3;
  const cost = Array.from({ length: count + 1 }, () => new Array(n + 1).fill(Infinity));
  const prev = Array.from({ length: count + 1 }, () => new Array(n + 1).fill(-1));
  cost[0][0] = 0;
  for (let l = 1; l <= count; l++) {
    const lineW = limit(l - 1);
    for (let j = 1; j <= n; j++) {
      let w = -space;
      for (let i = j - 1; i >= 0; i--) {
        w += widths[i] + space;
        if (w > lineW) break;
        if (cost[l - 1][i] === Infinity) continue;
        let c = cost[l - 1][i];
        if (j < n) c += (lineW - w) ** 2 + pen[j - 1];
        else c += fill ? 4 * Math.max(0, shortLast - w) ** 2 : (lineW - w) ** 2;
        if (c < cost[l][j]) { cost[l][j] = c; prev[l][j] = i; }
      }
    }
  }
  if (cost[count][n] === Infinity) return null;
  const lines = [];
  lines.bad = 0;
  for (let l = count, j = n; l > 0; l--) {
    const i = prev[l][j];
    lines.unshift(words.slice(i, j).join(' '));
    if (j < n && pen[j - 1] > 0) lines.bad++;
    j = i;
  }
  return lines.every((line, k) => ctx.measureText(line).width <= limit(k)) ? lines : null;
}

/**
 * Czytelne łamanie tekstu (slajdy, rolki, kalendarium): Enter wymusza nową linię, myślniki nie
 * zaczynają linii, krótkie słowa, liczby i skróty nie wiszą na końcu, tytuły w cudzysłowie
 * i nazwy własne w miarę możliwości nie są rozdzielane, a linie mają wyrównaną długość.
 * Liczba linii zostaje taka jak przy zwykłym łamaniu, więc wielkość czcionki się nie zmienia.
 * Opcje (kalendarium):
 *  - extraLine – pozwala na jedną linię więcej, jeśli tylko tak da się uniknąć złego złamania,
 *  - fill – linie wypełnione do pełnej szerokości zamiast wyrównanych,
 *  - firstW – inna szerokość pierwszej linii (np. miejsce na plakietkę z rokiem).
 */
export function getReadableLines(ctx, text, maxW, { extraLine = false, fill = false, firstW = maxW } = {}) {
  const out = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const trimmed = paragraph.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const lineW = out.length ? maxW : firstW;
    const words = textWords(trimmed);
    const m = measureWords(ctx, words, maxW, lineW);
    const count = greedyCount(measureWords(ctx, trimmed.split(' '), maxW, lineW));
    let lines = count ? balanceWords(ctx, words, m, count, fill) : null;
    if (extraLine && count && !lines) lines = balanceWords(ctx, words, m, count + 1, fill);
    if (extraLine && lines && lines.bad > 0) {
      const more = balanceWords(ctx, words, m, count + 1, fill);
      if (more && more.bad < lines.bad) lines = more;
    }
    out.push(...(lines || getLines(ctx, trimmed, lineW)));
  }
  return out;
}

function logoElements(assets) {
  const elements = [];
  if (assets.logoImg) elements.push({ img: assets.logoImg, w: 55, h: 55 });
  if (assets.diggujImg && assets.diggujImg.width > 0) {
    const w = 150;
    elements.push({ img: assets.diggujImg, w, h: assets.diggujImg.height * (w / assets.diggujImg.width) });
  }
  return elements;
}

function drawBlurredBackground(ctx, img, H, cfg) {
  const blurPx = int(cfg.coverBlurAmt, 15);
  const dimAlpha = int(cfg.coverDimAmt, 50) / 100;
  if (img) {
    ctx.save();
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight) * 1.1;
    ctx.filter = `blur(${blurPx}px) saturate(110%)`;
    ctx.drawImage(img, (W - img.naturalWidth * scale) / 2, (H - img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.restore();
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#222');
    grad.addColorStop(1, '#050505');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.fillStyle = `rgba(0,0,0,${dimAlpha})`;
  ctx.fillRect(0, 0, W, H);
}

/** Logotypy w prawym górnym rogu. W wideo timerProgress < 1 "odlicza" czas slajdu wycinkiem koła. */
export function drawLogosTopRight(ctx, assets, format, offsetY = 0, timerProgress = 1) {
  const logoMarginTop = 35 + offsetY;
  const elements = logoElements(assets);
  if (elements.length === 0) return;

  const totalW = elements.reduce((sum, el, idx) => sum + el.w + (idx < elements.length - 1 ? 20 : 0), 0);
  const startX = W - 35 - totalW;
  const maxH = Math.max(...elements.map((e) => e.h));

  ctx.save();
  if (isTallFormat(format) && timerProgress < 1) {
    if (timerProgress <= 0) { ctx.restore(); return; }
    const cx = startX + totalW / 2;
    const cy = logoMarginTop + maxH / 2;
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle - timerProgress * 2 * Math.PI;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, totalW, startAngle, endAngle, true);
    ctx.closePath();
    ctx.clip();
  }
  let drawX = startX;
  elements.forEach((el) => {
    ctx.drawImage(el.img, drawX, logoMarginTop + (maxH - el.h) / 2, el.w, el.h);
    drawX += el.w + 20;
  });
  ctx.restore();
}

function hexToRgb(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return [240, 224, 64];
  return [1, 3, 5].map((i) => parseInt(hex.substring(i, i + 2), 16));
}

// ─────────────────────────────── KALENDARIUM ───────────────────────────────
export function drawCalendarSlide(canvas, cfg, assets, renderScale = 2, hideLogo = false) {
  const H = 1920;
  const ctx = prepareCanvas(canvas, H, renderScale);

  // 1. Tło
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1c1c1c');
  grad.addColorStop(1, '#050505');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 2. Poświata w kolorze akcentu
  const accentColor = cfg.colSlideArtist || '#f0e040';
  const [r, g, b] = hexToRgb(accentColor);
  const radGrad = ctx.createRadialGradient(W / 2, H / 2 - 100, 50, W / 2, H / 2 - 100, 900);
  radGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.12)`);
  radGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, W, H);

  // 3. Logotypy wyśrodkowane
  const elements = logoElements(assets);
  let topSectionY = 140;
  if (elements.length > 0 && !hideLogo) {
    const totalW = elements.reduce((sum, el, idx) => sum + el.w + (idx < elements.length - 1 ? 20 : 0), 0);
    const maxH = Math.max(...elements.map((e) => e.h));
    let startX = (W - totalW) / 2;
    elements.forEach((el) => {
      ctx.drawImage(el.img, startX, topSectionY + (maxH - el.h) / 2, el.w, el.h);
      startX += el.w + 20;
    });
    topSectionY += maxH + 80;
  } else {
    topSectionY += 100;
  }

  // 4. Nagłówek i data
  const dateTxt = (cfg.calDate || '').trim();
  const eventsTxt = (cfg.calEvents || '').trim();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = accentColor;
  ctx.font = '800 36px "Montserrat"';
  ctx.fillText('TEGO DNIA W MUZYCE', W / 2, topSectionY);
  topSectionY += 60;

  // Data: 120 px, a gdy się nie mieści (np. "30 PAŹDZIERNIKA") – zmniejszona tak, żeby po obu
  // stronach zostało po 60 px (jak przy kafelkach wydarzeń); pionowo wyśrodkowana w tym samym miejscu
  const dateMaxW = W - 60 * 2;
  ctx.font = '900 120px "Montserrat"';
  const dm = ctx.measureText(dateTxt);
  const dateInkW = (dm.actualBoundingBoxLeft ?? 0) + (dm.actualBoundingBoxRight ?? 0) || dm.width;
  const dateSize = dateInkW > dateMaxW ? Math.floor(120 * dateMaxW / dateInkW) : 120;
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${dateSize}px "Montserrat"`;
  ctx.fillText(dateTxt, W / 2, topSectionY + (120 - dateSize) / 2);
  topSectionY += 180;

  // 5. Wydarzenia – dopasowanie wielkości fontu do dostępnego miejsca
  const margin = 100;
  const maxTextW = W - margin * 2;
  const eventTextW = maxTextW; // tekst od lewego marginesu do ~50 px przed prawą krawędzią kafelka
  const eventLines = eventsTxt.split('\n').filter((l) => l.trim() !== '');
  const availableH = H - topSectionY - 100;
  let fontSize = 44;
  let computedEvents = [];
  let totalH = 0;

  for (;;) {
    ctx.font = `500 ${fontSize}px "DM Sans"`;
    const lineHeight = Math.round(fontSize * 1.4);
    const paddingY = Math.round(fontSize * 0.8);
    const spaceBetween = Math.round(fontSize * 0.9);
    // Najpierw z dodatkową linią tam, gdzie poprawia czytelność; jeśli się nie mieści – bez niej
    for (const extraLine of [true, false]) {
      totalH = 0;
      computedEvents = eventLines.map((ev) => {
        // Plakietka z rokiem jest szersza niż sam tekst roku – pierwsza linia ma mniej miejsca
        const year = ev.trim().match(/^(\d{4}[.:-]?)\s/);
        let firstW = eventTextW;
        if (year) {
          const plain = ctx.measureText(year[1] + ' ').width;
          ctx.font = `800 ${fontSize}px "DM Sans"`;
          firstW -= ctx.measureText(year[1]).width + 12 * 2 + 16 - plain;
          ctx.font = `500 ${fontSize}px "DM Sans"`;
        }
        const lines = getReadableLines(ctx, ev, eventTextW, { extraLine, fill: true, firstW });
        const boxH = lines.length * lineHeight + paddingY * 2;
        totalH += boxH + spaceBetween;
        return { lines, boxH, lineHeight, paddingY, spaceBetween };
      });
      if (computedEvents.length > 0) totalH -= spaceBetween;
      if (totalH <= availableH) break;
    }
    if (totalH <= availableH || fontSize <= 18) break;
    fontSize -= 2;
  }

  let currentY = topSectionY + (totalH < availableH ? (availableH - totalH) / 2 : 0);

  // 6. Kafelki wydarzeń
  ctx.textAlign = 'left';
  computedEvents.forEach((ev) => {
    ctx.fillStyle = 'rgba(20, 20, 20, 0.6)';
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 10;
    ctx.fillRect(margin - 50, currentY, maxTextW + 100, ev.boxH);

    ctx.shadowColor = 'transparent';
    ctx.fillStyle = accentColor;
    ctx.fillRect(margin - 50, currentY, 10, ev.boxH);

    let lineY = currentY + ev.paddingY;
    ev.lines.forEach((line, lineIdx) => {
      // Pierwsza linia: rok ("1991:", "1991 -", "1991") jako biała plakietka
      const match = lineIdx === 0 ? line.match(/^(\d{4}[.:-]?)\s+(.*)/) : null;
      if (match) {
        const [, yearPart, restPart] = match;
        ctx.font = `800 ${fontSize}px "DM Sans"`;
        const padX = 12, padY = 6;
        const badgeW = ctx.measureText(yearPart).width + padX * 2;
        const badgeH = fontSize + padY * 2;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(margin, lineY - padY, badgeW, badgeH, 6);
        else ctx.rect(margin, lineY - padY, badgeW, badgeH);
        ctx.fill();

        ctx.fillStyle = '#0a0a0a';
        ctx.fillText(yearPart, margin + padX, lineY);

        ctx.fillStyle = '#ffffff';
        ctx.font = `500 ${fontSize}px "DM Sans"`;
        ctx.fillText(restPart, margin + badgeW + 16, lineY);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.font = `500 ${fontSize}px "DM Sans"`;
        ctx.fillText(line, margin, lineY);
      }
      lineY += ev.lineHeight;
    });
    currentY += ev.boxH + ev.spaceBetween;
  });
}

// ─────────────────────────────── OKŁADKA ALBUMU ───────────────────────────────
function fitLines(ctx, text, weight, startSize, minSize, step, maxW) {
  let size = startSize;
  ctx.font = `${weight} ${size}px "Montserrat"`;
  let lines = getLines(ctx, text, maxW);
  while ((lines.length > 2 || lines.some((l) => ctx.measureText(l).width > maxW)) && size > minSize) {
    size -= step;
    ctx.font = `${weight} ${size}px "Montserrat"`;
    lines = getLines(ctx, text, maxW);
  }
  return { size, lines };
}

export function drawCoverSlide(canvas, cfg, assets, format, isReelCoverForGrid = false, renderScale = 2, hideLogo = false) {
  const tall = isTallFormat(format);
  const H = tall || isReelCoverForGrid ? 1920 : 1350;
  const ctx = prepareCanvas(canvas, H, renderScale);
  ctx.clearRect(0, 0, W, H);

  const bg = assets.coverImg;
  drawBlurredBackground(ctx, bg, H, cfg);

  const offsetY = isReelCoverForGrid ? 285 : 0;
  const coverSize = 660;
  const coverY = isReelCoverForGrid ? 190 + offsetY : (tall ? 450 : 190);

  if (bg) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 20;
    ctx.fillStyle = '#000000';
    ctx.fillRect((W - coverSize) / 2, coverY, coverSize, coverSize);
    ctx.restore();
    drawImageProp(ctx, bg, (W - coverSize) / 2, coverY, coverSize, coverSize);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1;
    ctx.strokeRect((W - coverSize) / 2, coverY, coverSize, coverSize);
  }

  if (!hideLogo) drawLogosTopRight(ctx, assets, format, offsetY, 1);
  drawCoverTexts(ctx, cfg, coverY + coverSize + 85, true);
}

/**
 * Wykonawca, tytuł oraz rok i wytwórnia pod okładką.
 * shadow=false – sam kształt tekstu (maska do efektów animacji);
 * letterDy(i) – przesunięcie pionowe i-tej litery wykonawcy+tytułu (animacja „Litery”).
 */
function drawCoverTexts(ctx, cfg, startY, shadow, letterDy = null) {
  const artist = (cfg.albumArtist || '').trim();
  const title = (cfg.albumTitle || '').trim();
  const year = (cfg.albumYear || '').trim();
  const label = (cfg.albumLabel || '').trim();
  const maxW = W - 120;

  let textY = startY;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if (shadow) { ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4; }
  const counter = { n: 0 };

  if (artist) {
    ctx.fillStyle = cfg.colArtist;
    const { size, lines } = fitLines(ctx, artist.toUpperCase(), 800, int(cfg.szArtist, 42), 20, 2, maxW);
    lines.forEach((line) => { fillLetters(ctx, line, textY, counter, letterDy); textY += size * 1.2; });
    textY += 15;
  }
  if (title) {
    ctx.fillStyle = cfg.colTitle;
    const { size, lines } = fitLines(ctx, title.toUpperCase(), 900, int(cfg.szTitle, 90), 28, 4, maxW);
    lines.forEach((line) => { fillLetters(ctx, line, textY, counter, letterDy); textY += size * 1.1; });
    textY += 25;
  }
  const yearAndLabel = year && label ? `${year}  •  ${label.toUpperCase()}` : (year || label.toUpperCase());
  if (yearAndLabel) {
    ctx.fillStyle = cfg.colYear;
    const { size, lines } = fitLines(ctx, yearAndLabel, 500, int(cfg.szYear, 26), 14, 2, maxW);
    lines.forEach((line) => { ctx.fillText(line, W / 2, textY); textY += size * 1.5; });
  }
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
}

/** Linia wyśrodkowana; litery z niezerowym przesunięciem rysowane osobno, reszta w ciągłych fragmentach (z kerningiem). */
function fillLetters(ctx, line, y, counter, letterDy) {
  const chars = [...line];
  const offsets = letterDy ? chars.map((_, i) => letterDy(counter.n + i)) : null;
  counter.n += chars.length;
  if (!offsets || offsets.every((d) => d === 0)) { ctx.fillText(line, W / 2, y); return; }
  const startX = W / 2 - ctx.measureText(line).width / 2;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length;) {
    let j = i + 1;
    if (offsets[i] === 0) while (j < chars.length && offsets[j] === 0) j++;
    ctx.fillText(chars.slice(i, j).join(''), startX + ctx.measureText(chars.slice(0, i).join('')).width, y + offsets[i]);
    i = j;
  }
  ctx.textAlign = 'center';
}

/** Liczba liter wykonawcy i tytułu (do rozłożenia animacji „Litery” w czasie). */
function coverLetterCount(cfg) {
  return [...(cfg.albumArtist || '').trim()].length + [...(cfg.albumTitle || '').trim()].length;
}

// ─────────────────────────────── SLAJD Z CIEKAWOSTKĄ ───────────────────────────────
function measureHeader(ctx, size, textArtist, textTitle, separator) {
  ctx.font = `800 ${size}px "Montserrat"`;
  const wArtist = textArtist ? ctx.measureText(textArtist).width : 0;
  ctx.font = `600 ${size}px "Montserrat"`;
  const wTitle = textTitle ? ctx.measureText(textTitle).width : 0;
  const wSep = separator ? ctx.measureText(separator).width : 0;
  return { wArtist, wTitle, wSep, totalW: wArtist + wSep + wTitle };
}

/** Wielkość nagłówka „jedno pod drugim” względem suwaka (domyślne 106 → ok. 42 px). */
const STACKED_HEADER_RATIO = 0.4;

/**
 * Nagłówek „jedno pod drugim”: wykonawca (kolor akcentu) nad tytułem, ta sama wielkość.
 * Rozmiar z suwaka, ograniczony miejscem nad zdjęciem i szerokością do logo; gdy blok
 * wyśrodkowany się nie mieści, przesuwa się w lewo (jak nagłówek w jednej linii).
 */
function drawStackedHeader(ctx, cfg, assets, { headerBaseY, imgTop, offsetY }) {
  const margin = 50;
  const textArtist = cfg.albumArtist.trim().toUpperCase();
  const textTitle = cfg.albumTitle.trim().toUpperCase();
  const logos = logoElements(assets);
  const logoTop = 35 + offsetY;
  const logoBottom = logoTop + Math.max(0, ...logos.map((e) => e.h));
  const logoLeft = W - 35 - logos.reduce((sum, el, idx) => sum + el.w + (idx ? 20 : 0), 0);
  const pitch = (size) => size * 1.2;
  const top = (size) => headerBaseY - pitch(size) / 2 - size * 0.4;
  const bottom = (size) => headerBaseY + pitch(size) / 2 + size * 0.4;
  const rightLimit = (size) => (logos.length && top(size) < logoBottom && bottom(size) > logoTop ? logoLeft - 30 : W - margin);
  const blockWidth = (size) => {
    ctx.font = `800 ${size}px "Montserrat"`;
    const wa = ctx.measureText(textArtist).width;
    ctx.font = `600 ${size}px "Montserrat"`;
    return Math.max(wa, ctx.measureText(textTitle).width);
  };

  let size = Math.max(10, Math.round(int(cfg.szSlideHeader, 106) * STACKED_HEADER_RATIO));
  while (size > 10 && (bottom(size) > imgTop - 15 || top(size) < 20 + offsetY || blockWidth(size) > rightLimit(size) - margin)) size--;
  const bw = blockWidth(size);
  const cx = Math.max(margin + bw / 2, Math.min(W / 2, rightLimit(size) - bw / 2));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = cfg.colSlideArtist;
  ctx.font = `800 ${size}px "Montserrat"`;
  ctx.fillText(textArtist, cx, headerBaseY - pitch(size) / 2);
  ctx.fillStyle = cfg.colSlideTitle;
  ctx.font = `600 ${size}px "Montserrat"`;
  ctx.fillText(textTitle, cx, headerBaseY + pitch(size) / 2);
}

export function drawSlide(canvas, cfg, assets, slide, format, isReelCoverForGrid = false, renderScale = 2, hideLogo = false) {
  const tall = isTallFormat(format);
  const H = tall || isReelCoverForGrid ? 1920 : 1350;
  const ctx = prepareCanvas(canvas, H, renderScale);
  ctx.clearRect(0, 0, W, H);
  drawBlurredBackground(ctx, assets.coverImg, H, cfg);

  const offsetY = isReelCoverForGrid ? 285 : 0;
  const margin = 50;

  if (cfg.postMode === 'album' && cfg.slideHeaderLayout === 'stacked' && (cfg.albumArtist || '').trim() && (cfg.albumTitle || '').trim()) {
    drawStackedHeader(ctx, cfg, assets, {
      headerBaseY: isReelCoverForGrid ? 130 + offsetY : (tall ? 320 : 130),
      imgTop: isReelCoverForGrid ? 210 + offsetY : (tall ? 420 : 210),
      offsetY,
    });
  } else if (cfg.postMode === 'album') {
    const headerBaseY = isReelCoverForGrid ? 130 + offsetY : (tall ? 320 : 130);
    const artist = (cfg.albumArtist || '').trim();
    const title = (cfg.albumTitle || '').trim();
    const textArtist = artist.toUpperCase();
    const textTitle = title.toUpperCase();
    const separator = artist && title ? '  •  ' : '';
    const baseRefSize = 106;
    ctx.textBaseline = 'middle';

    // Dobór rozmiaru tak, żeby nagłówek nie wchodził pod logotypy
    let testFontSize = baseRefSize;
    let fits = false;
    while (!fits && testFontSize >= 16) {
      const { totalW } = measureHeader(ctx, testFontSize, textArtist, textTitle, separator);
      if (W / 2 + totalW / 2 < 740) fits = true; else testFontSize -= 1;
    }
    if (!fits) {
      testFontSize = Math.floor(baseRefSize * 0.77);
      while (testFontSize >= 12) {
        const { totalW } = measureHeader(ctx, testFontSize, textArtist, textTitle, separator);
        if (margin + totalW < 740) break;
        testFontSize -= 1;
      }
    }
    let headerFontSize = Math.max(10, Math.floor(int(cfg.szSlideHeader, 106) * (testFontSize / baseRefSize)));

    // Większy suwak: nagłówek rośnie, dopóki mieści się między lewym marginesem a logo
    // (i nad zdjęciem); gdy wyśrodkowany już się nie mieści – przesuwa się w lewo.
    const imgTop = isReelCoverForGrid ? 210 + offsetY : (tall ? 420 : 210);
    const maxByHeight = Math.floor((2 * (imgTop - 15 - headerBaseY)) / 0.75);
    const logos = logoElements(assets);
    const logoTop = 35 + offsetY;
    const logoBottom = logoTop + Math.max(0, ...logos.map((e) => e.h));
    const logoLeft = W - 35 - logos.reduce((sum, el, idx) => sum + el.w + (idx ? 20 : 0), 0);
    const rightLimitFor = (size) => (logos.length && headerBaseY - size * 0.375 < logoBottom && headerBaseY + size * 0.375 > logoTop ? logoLeft - 30 : W - margin);
    headerFontSize = Math.min(headerFontSize, maxByHeight);
    while (headerFontSize > 10 && measureHeader(ctx, headerFontSize, textArtist, textTitle, separator).totalW > rightLimitFor(headerFontSize) - margin) headerFontSize--;
    const { wArtist, wSep, totalW } = measureHeader(ctx, headerFontSize, textArtist, textTitle, separator);

    let currentX = Math.max(margin, Math.min((W - totalW) / 2, rightLimitFor(headerFontSize) - totalW));
    ctx.textAlign = 'left';
    if (artist) {
      ctx.fillStyle = cfg.colSlideArtist;
      ctx.font = `800 ${headerFontSize}px "Montserrat"`;
      ctx.fillText(textArtist, currentX, headerBaseY);
      currentX += wArtist;
    }
    if (separator) {
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = cfg.colSlideTitle;
      ctx.font = `600 ${headerFontSize}px "Montserrat"`;
      ctx.fillText(separator, currentX, headerBaseY);
      ctx.restore();
      currentX += wSep;
    }
    if (title) {
      ctx.fillStyle = cfg.colSlideTitle;
      ctx.font = `600 ${headerFontSize}px "Montserrat"`;
      ctx.fillText(textTitle, currentX, headerBaseY);
    }
  }

  const imgY = isReelCoverForGrid ? 210 + offsetY : (tall ? 420 : 210);
  const imgH = 640;
  const imgW = W - margin * 2;

  if (slide.imgObj) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 15;
    ctx.fillStyle = '#000000';
    ctx.fillRect(margin, imgY, imgW, imgH);
    ctx.restore();
    drawImageProp(ctx, slide.imgObj, margin, imgY, imgW, imgH, slide.panX || 0, slide.panY || 0, slide.zoom || 1, slide.rotation || 0);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1;
    ctx.strokeRect(margin, imgY, imgW, imgH);
  }

  const textW = imgW;
  const textY = imgY + imgH;
  const textH = isReelCoverForGrid ? 1350 - 210 - imgH - margin : H - textY - (tall ? 300 : margin);

  ctx.fillStyle = 'rgba(20, 20, 20, 0.85)';
  ctx.fillRect(margin, textY, textW, textH);

  const text = (slide.text || '').trim();
  if (text) {
    const padding = 50;
    const maxTextW = textW - padding * 2;
    let fontSize = 42;
    let lineHeight = fontSize * 1.4;
    let lines = [];
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (;;) {
      ctx.font = `500 ${fontSize}px "DM Sans"`;
      lineHeight = fontSize * 1.4;
      lines = getReadableLines(ctx, text, maxTextW);
      const tooBig = lines.length * lineHeight > textH - padding * 1.5 || lines.some((l) => ctx.measureText(l).width > maxTextW);
      if (!tooBig || fontSize <= 14) break;
      fontSize -= 1.5;
    }
    let currentY = textY + textH / 2 - (lines.length * lineHeight) / 2 + lineHeight / 2 - fontSize * 0.1;
    lines.forEach((line) => { ctx.fillText(line, margin + textW / 2, currentY); currentY += lineHeight; });
  }

  if (!hideLogo) drawLogosTopRight(ctx, assets, format, offsetY, 1);
}

// ─────────────────────────────── SLAJD KOŃCOWY (CTA) ───────────────────────────────
const ICONS = {
  send: ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z'],
  repeat: ['M17 1l4 4-4 4', 'M3 11V9a4 4 0 0 1 4-4h14', 'M7 23l-4-4 4-4', 'M21 13v2a4 4 0 0 1-4 4H3'],
};

/** Ikona w stylu Feather (siatka 24×24) wyśrodkowana w punkcie (cx, cy). */
function drawIcon(ctx, name, cx, cy, size, color, lineWidth = 2) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ICONS[name].forEach((d) => ctx.stroke(new Path2D(d)));
  ctx.restore();
}

function drawPill(ctx, x, y, w, h, { fill, color, text, iconName, outline = false, fontSize = 34 }) {
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, h / 2); else ctx.rect(x, y, w, h);
  if (outline) { ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke(); } else { ctx.fillStyle = fill; ctx.fill(); }
  ctx.font = `900 ${fontSize}px "Montserrat"`;
  const tw = ctx.measureText(text).width;
  const iconSize = Math.round(fontSize * 1.12), gap = Math.round(fontSize * 0.55);
  const sx = x + (w - tw - gap - iconSize) / 2;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, sx, y + h / 2 + 2);
  drawIcon(ctx, iconName, sx + tw + gap + iconSize / 2, y + h / 2, iconSize, color, 2.4);
  ctx.restore();
}

function ctaTexts(cfg) {
  return {
    label: (cfg.ctaLabel || '').trim().toUpperCase(),
    title: (cfg.ctaTitle || '').trim().toUpperCase(),
    body: (cfg.ctaText || '').trim(),
    handle: (cfg.ctaHandle || '').trim(),
  };
}

/**
 * Treść CTA (nadtytuł, tytuł, [kreska], tekst, przyciski, [profil]) wyśrodkowana w poziomie od wysokości y.
 * Przy draw=false tylko mierzy. Zwraca wysokość bloku.
 */
function ctaBlock(ctx, cfg, o) {
  const T = ctaTexts(cfg);
  let y = o.y;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if (o.draw && o.shadow) { ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4; }

  if (T.label) {
    let size = o.labelSize;
    ctx.font = `800 ${size}px "Montserrat"`;
    while (ctx.measureText(T.label).width > o.maxW + 60 && size > 20) { size -= 2; ctx.font = `800 ${size}px "Montserrat"`; }
    if (o.draw) { ctx.fillStyle = o.accent; ctx.fillText(T.label, W / 2, y); }
    y += o.labelSize + (o.divider ? 40 : 44);
  }
  if (T.title) {
    ctx.font = `900 ${o.titleSize}px "Montserrat"`;
    const lh = Math.round(o.titleSize * 1.04);
    getReadableLines(ctx, T.title, o.maxW).forEach((line) => { if (o.draw) { ctx.fillStyle = '#ffffff'; ctx.fillText(line, W / 2, y); } y += lh; });
    y += o.divider ? 28 : 26;
  }
  if (o.divider) {
    if (o.draw) { ctx.fillStyle = o.accent; ctx.fillRect(W / 2 - 40, y, 80, 6); }
    y += 6 + 34;
  }
  if (T.body) {
    ctx.font = `500 ${o.bodySize}px "DM Sans"`;
    const lh = Math.round(o.bodySize * 1.42);
    getReadableLines(ctx, T.body, o.maxW - (o.shadow ? 80 : 0)).forEach((line) => {
      if (o.draw) { ctx.fillStyle = o.shadow ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.82)'; ctx.fillText(line, W / 2, y); }
      y += lh;
    });
  }
  y += o.compact ? 50 : 60;
  ctx.restore();

  const bw = o.compact ? 340 : 400, bh = o.compact ? 88 : 96, gap = o.compact ? 20 : 24;
  if (o.draw) {
    drawPill(ctx, W / 2 - bw - gap / 2, y, bw, bh, { fill: o.accent, color: '#0a0a0a', text: 'UDOSTĘPNIJ', iconName: 'send', fontSize: o.compact ? 30 : 34 });
    drawPill(ctx, W / 2 + gap / 2, y, bw, bh, { color: '#ffffff', text: 'REPOSTUJ', iconName: 'repeat', outline: true, fontSize: o.compact ? 30 : 34 });
  }
  y += bh;

  if (T.handle) {
    y += 30;
    if (o.draw) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      if (o.shadow) { ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4; }
      ctx.font = '800 28px "DM Sans"';
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fillText(`OBSERWUJ ${T.handle}`, W / 2, y);
      ctx.restore();
    }
    y += 28;
  }
  return y - o.y;
}

/** Dobiera rozmiary fontów tak, żeby blok CTA zmieścił się w maxH (tytuł maks. 3 linie). */
function fitCtaBlock(ctx, cfg, o) {
  let titleSize = o.titleStart, bodySize = o.bodyStart;
  for (;;) {
    const opts = { ...o, titleSize, bodySize, draw: false, y: 0 };
    const height = ctaBlock(ctx, cfg, opts);
    ctx.font = `900 ${titleSize}px "Montserrat"`;
    const titleLines = getReadableLines(ctx, ctaTexts(cfg).title, o.maxW).length;
    if ((height <= o.maxH && titleLines <= 3) || titleSize <= 52) return { ...opts, height };
    titleSize -= 4;
    if (bodySize > 26) bodySize -= 1;
  }
}

/** "Szkło": to, co pod spodem, mocniej rozmyte i przyciemnione, z delikatną ramką i cieniem. */
function drawGlassRect(canvas, ctx, H, scale, x, y, w, h) {
  const snap = document.createElement('canvas');
  snap.width = canvas.width;
  snap.height = canvas.height;
  snap.getContext('2d').drawImage(canvas, 0, 0);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 20;
  ctx.fillStyle = '#000';
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  // filtr blur działa w pikselach canvasa – przy renderze 2× trzeba go podwoić
  ctx.filter = `blur(${28 * scale}px) saturate(120%)`;
  ctx.drawImage(snap, 0, 0, W, H);
  ctx.filter = 'none';
  ctx.fillStyle = 'rgba(12,12,12,0.55)';
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
}

function drawLogoMedallion(canvas, ctx, H, scale, cx, cy, r, logo, accent) {
  const snap = document.createElement('canvas');
  snap.width = canvas.width;
  snap.height = canvas.height;
  snap.getContext('2d').drawImage(canvas, 0, 0);

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 40;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.filter = `blur(${20 * scale}px)`;
  ctx.drawImage(snap, 0, 0, W, H);
  ctx.filter = 'none';
  ctx.fillStyle = 'rgba(12,12,12,0.7)';
  ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  ctx.restore();

  ctx.beginPath(); ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
  ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke();
  // Logo dopasowane do okręgu po widocznej części (bez przezroczystych marginesów pliku)
  const box = visibleBounds(logo);
  const fit = (r * 2 * 0.72) / Math.max(box.w, box.h);
  const dw = box.w * fit, dh = box.h * fit;
  ctx.drawImage(logo, box.x, box.y, box.w, box.h, cx - dw / 2, cy - dh / 2, dw, dh);
}

const boundsCache = new WeakMap();

/** Prostokąt nieprzezroczystych pikseli obrazka (np. logo PNG z marginesami). */
function visibleBounds(img) {
  if (boundsCache.has(img)) return boundsCache.get(img);
  let box = { x: 0, y: 0, w: img.width, h: img.height };
  try {
    const scale = Math.min(1, 400 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const cx = c.getContext('2d');
    cx.drawImage(img, 0, 0, c.width, c.height);
    const d = cx.getImageData(0, 0, c.width, c.height).data;
    let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        if (d[(y * c.width + x) * 4 + 3] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX) {
      box = { x: minX / scale, y: minY / scale, w: (maxX - minX + 1) / scale, h: (maxY - minY + 1) / scale };
    }
  } catch { /* np. obrazek z innej domeny – rysujemy cały */ }
  boundsCache.set(img, box);
  return box;
}

/**
 * Slajd końcowy (tylko karuzela 4:5). Tło jak na 1. slajdzie (rozmyta okładka z tymi samymi ustawieniami),
 * treść wyśrodkowana – w zależności od stylu na szklanej karcie, karcie z medalionem albo wprost na tle.
 */
export function drawCtaSlide(canvas, cfg, assets, format, renderScale = 2, hideLogo = false) {
  const H = isTallFormat(format) ? 1920 : 1350;
  const ctx = prepareCanvas(canvas, H, renderScale);
  ctx.clearRect(0, 0, W, H);
  drawBlurredBackground(ctx, assets.coverImg, H, cfg);

  const accent = cfg.colSlideArtist || '#f0e040';
  const style = CTA_STYLES.includes(cfg.ctaStyle) ? cfg.ctaStyle : 'card';
  const medallion = style === 'medallion' && assets.diggujImg;

  if (style === 'plain') {
    const fit = fitCtaBlock(ctx, cfg, { maxW: W - 180, maxH: H - 380, titleStart: 96, bodyStart: 34, labelSize: 32, accent, shadow: true });
    ctaBlock(ctx, cfg, { ...fit, y: (H - fit.height) / 2 + 20, draw: true });
  } else {
    const cardW = medallion ? 880 : 900;
    const pad = medallion ? 64 : 70;
    const r = 105; // promień medalionu
    const top = medallion ? r + 40 : pad;
    const fit = fitCtaBlock(ctx, cfg, {
      maxW: cardW - pad * 2, maxH: H - 280 - top - pad - (medallion ? r : 0),
      titleStart: medallion ? 84 : 88, bodyStart: 32, labelSize: 30, accent, divider: !medallion, compact: true,
    });
    const cardH = top + fit.height + pad;
    const x = (W - cardW) / 2;
    const y = (H - cardH) / 2 + (medallion ? r / 2 : 0) + 10;
    drawGlassRect(canvas, ctx, H, renderScale, x, y, cardW, cardH);
    if (medallion) drawLogoMedallion(canvas, ctx, H, renderScale, W / 2, y, r, assets.diggujImg, accent);
    ctaBlock(ctx, cfg, { ...fit, y: y + top, draw: true });
  }

  // W stylu z medalionem logo jest na środku, więc nie powtarzamy go w rogu
  if (!hideLogo && !medallion) drawLogosTopRight(ctx, assets, format, 0, 1);
}

/** Rysuje wszystkie canvasy podglądu (canvases – tablica elementów <canvas>). */
export function renderPreview(canvases, cfg, assets, slides, scale = 2) {
  const mode = cfg.postMode;
  const format = cfg.postFormat;
  if (mode === 'calendar') {
    if (canvases[0]) drawCalendarSlide(canvases[0], cfg, assets, scale, false);
    return;
  }
  const active = getActiveSlides(slides);
  let i = 0;
  if (mode === 'album') drawCoverSlide(canvases[i++], cfg, assets, format, false, scale);
  active.forEach((slide) => drawSlide(canvases[i++], cfg, assets, slide, format, false, scale));
  if (hasCtaSlide(cfg, slides) && canvases[i]) drawCtaSlide(canvases[i], cfg, assets, format, scale);
}

/** Okładka rolki do siatki profilu (4:5 wycięte z 9:16). */
export function drawReelGridCover(canvas, cfg, assets, slides) {
  if (cfg.postMode === 'calendar') return drawCalendarSlide(canvas, cfg, assets, 2, false);
  if (cfg.postMode === 'album') return drawCoverSlide(canvas, cfg, assets, 'carousel', true, 2, false);
  const first = getActiveSlides(slides)[0];
  if (first) drawSlide(canvas, cfg, assets, first, 'carousel', true, 2, false);
}

// ─────────────────────────────── WIDEO ───────────────────────────────
/** Pre-renderuje slajdy do wideo (bez logotypów – te są rysowane na każdej klatce z timerem). */
export function buildVideoSlides(cfg, assets, slides, scale = 1) {
  const H = 1920;
  const bg = document.createElement('canvas');
  const bgCtx = prepareCanvas(bg, H, scale);
  drawBlurredBackground(bgCtx, assets.coverImg, H, cfg);

  const out = [];
  if (cfg.postMode === 'calendar') {
    const c = document.createElement('canvas');
    drawCalendarSlide(c, cfg, assets, scale, true);
    out.push(c);
    return { slides: out, bg };
  }
  if (cfg.postMode === 'album') {
    const c = document.createElement('canvas');
    drawCoverSlide(c, cfg, assets, 'video', false, scale, true);
    out.push(c);
  }
  for (const slide of getActiveSlides(slides)) {
    const c = document.createElement('canvas');
    drawSlide(c, cfg, assets, slide, 'video', false, scale, true);
    out.push(c);
  }
  return { slides: out, bg };
}

export function videoTiming(cfg, slideCount, fps = 30) {
  const coverFrames = fps * (int(cfg.coverDuration, 3) || 3);
  const regularFrames = fps * (int(cfg.slideDuration, 4) || 4);
  const transFrames = cfg.transType === 'none' ? 0 : Math.floor(fps * 0.6);
  let totalFrames;
  if (cfg.postMode === 'calendar') totalFrames = regularFrames;
  else if (cfg.postMode === 'album') totalFrames = coverFrames + (slideCount - 1) * regularFrames;
  else totalFrames = slideCount * regularFrames;
  return { fps, coverFrames, regularFrames, transFrames, totalFrames };
}

/** Który slajd, która klatka w nim i postęp przejścia dla numeru klatki. */
export function frameState(frame, cfg, timing, slideCount) {
  const { coverFrames, regularFrames, transFrames } = timing;
  let sIdx, f, slideFrames;
  if (cfg.postMode === 'calendar') {
    sIdx = 0; f = frame % regularFrames; slideFrames = regularFrames;
  } else if (cfg.postMode === 'album' && frame < coverFrames) {
    sIdx = 0; f = frame; slideFrames = coverFrames;
  } else {
    const rel = cfg.postMode === 'album' ? frame - coverFrames : frame;
    sIdx = (cfg.postMode === 'album' ? 1 : 0) + Math.floor(rel / regularFrames);
    f = rel % regularFrames;
    slideFrames = regularFrames;
  }
  const hasNext = sIdx < slideCount - 1;
  const transProgress = hasNext && transFrames > 0 && f >= slideFrames - transFrames
    ? (f - (slideFrames - transFrames)) / transFrames
    : 0;
  return { sIdx, hasNext, transProgress, timerProgress: 1 - f / slideFrames };
}

export function renderVideoFrame(ctx, Wpx, Hpx, slideA, slideB, cfg, assets, state, bgCanvas) {
  const { transProgress, timerProgress } = state;
  const transType = cfg.transType;
  ctx.clearRect(0, 0, Wpx, Hpx);
  ctx.save();

  if (transProgress <= 0 || !slideB || transType === 'none') {
    ctx.drawImage(slideA, 0, 0, Wpx, Hpx);
  } else if (transType === 'fade') {
    ctx.globalAlpha = 1 - transProgress; ctx.drawImage(slideA, 0, 0, Wpx, Hpx);
    ctx.globalAlpha = transProgress; ctx.drawImage(slideB, 0, 0, Wpx, Hpx);
  } else if (transType === 'slideLeft') {
    ctx.drawImage(slideA, -Wpx * transProgress, 0, Wpx, Hpx);
    ctx.drawImage(slideB, Wpx - Wpx * transProgress, 0, Wpx, Hpx);
  } else if (transType === 'slideUp') {
    ctx.drawImage(slideA, 0, -Hpx * transProgress, Wpx, Hpx);
    ctx.drawImage(slideB, 0, Hpx - Hpx * transProgress, Wpx, Hpx);
  } else if (transType === 'zoom') {
    ctx.globalAlpha = 1 - transProgress;
    const scaleA = 1 + 0.15 * transProgress;
    ctx.translate(Wpx / 2, Hpx / 2); ctx.scale(scaleA, scaleA); ctx.drawImage(slideA, -Wpx / 2, -Hpx / 2, Wpx, Hpx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = transProgress;
    const scaleB = 0.85 + 0.15 * transProgress;
    ctx.translate(Wpx / 2, Hpx / 2); ctx.scale(scaleB, scaleB); ctx.drawImage(slideB, -Wpx / 2, -Hpx / 2, Wpx, Hpx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else if (transType === 'flip') {
    const k = Wpx / 1080;
    const cx = 50 * k, cy = 420 * k, cw = 980 * k, ch = 1200 * k;
    const topH = 390 * k;
    const bottomY = 1700 * k;

    ctx.drawImage(bgCanvas, 0, 0, Wpx, Hpx);
    ctx.drawImage(slideB, 0, 0, Wpx, topH, 0, 0, Wpx, topH);
    ctx.drawImage(slideB, 0, bottomY, Wpx, Hpx - bottomY, 0, bottomY, Wpx, Hpx - bottomY);

    ctx.translate(cx + cw / 2, 0);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 60;
    ctx.shadowOffsetY = 15;
    if (transProgress < 0.5) {
      ctx.scale(Math.cos(transProgress * Math.PI), 1);
      ctx.drawImage(slideA, cx, cy, cw, ch, -cw / 2, cy, cw, ch);
    } else {
      ctx.scale(Math.sin((transProgress - 0.5) * Math.PI), 1);
      ctx.drawImage(slideB, cx, cy, cw, ch, -cw / 2, cy, cw, ch);
    }
  }
  ctx.restore();

  if (cfg.postMode !== 'calendar') drawLogosTopRight(ctx, assets, 'video', 0, timerProgress);
}

// ─────────────────────────────── ANIMOWANY 1. SLAJD (MP4) ───────────────────────────────
// Opcjonalny dodatek do karuzeli albumu: 6-sekundowa pętla 1080×1350 w jednym z 5 trybów.
// Każdy tryb zaczyna się i kończy dokładnie na klasycznym slajdzie – ta klatka trafia do siatki
// profilu, więc miniatura się nie zmienia, a pętla jest niewidoczna.
export const COVER_ANIM = { fps: 30, seconds: 6, width: W, height: 1350 };

export const COVER_ANIM_STYLES = {
  wave: 'Fala – okładka faluje jak materiał, potem błysk',
  shine: 'Połysk – okładka „oddycha”, błysk po kopercie i tytule',
  vinyl: 'Winyl – spod okładki wysuwa się kręcąca płyta',
  letters: 'Litery – wykonawca i tytuł podskakują falą',
  tilt: 'Przechył 3D – okładka obraca się w przestrzeni',
};

export const hasCoverAnimation = (cfg) => cfg.postMode === 'album' && cfg.postFormat === 'carousel' && cfg.coverAnim === '1';

const segment = (f, from, to) => Math.min(1, Math.max(0, (f - from) / (to - from)));
const smooth = (p) => p * p * (3 - 2 * p);

/** Przygotowuje warstwy raz; zwraca { frames, fps, width, height, render(ctx, frame) } do podglądu i eksportu MP4. */
export function buildCoverAnimation(cfg, assets) {
  const { fps, seconds, height: H } = COVER_ANIM;
  const frames = fps * seconds;
  const style = COVER_ANIM_STYLES[cfg.coverAnimStyle] ? cfg.coverAnimStyle : 'wave';
  const hint = cfg.coverAnimHint !== '0';
  const size = 660;
  const coverX = (W - size) / 2;
  const coverY = 190;
  const textStartY = coverY + size + 85;
  const textTop = coverY + size + 40;
  const img = assets.coverImg;

  // Klatka spoczynkowa = dokładnie klasyczny slajd
  const classic = document.createElement('canvas');
  drawCoverSlide(classic, cfg, assets, 'carousel', false, 1, false);

  // Tło + cień okładki (sam cień, bez prostokąta) + logo
  const base = document.createElement('canvas');
  const bctx = prepareCanvas(base, H, 1);
  drawBlurredBackground(bctx, img, H, cfg);
  let art = null;
  if (img) {
    bctx.save();
    bctx.shadowColor = 'rgba(0,0,0,0.6)'; bctx.shadowBlur = 60; bctx.shadowOffsetX = 10000; bctx.shadowOffsetY = 20;
    bctx.fillStyle = '#000000';
    bctx.fillRect(coverX - 10000, coverY, size, size);
    bctx.restore();
    // Okładka w 2× rozdzielczości – przekształcenia są tak samo ostre jak klasyczny slajd
    art = document.createElement('canvas');
    art.width = art.height = size * 2;
    const actx = art.getContext('2d');
    actx.imageSmoothingQuality = 'high';
    actx.scale(2, 2);
    drawImageProp(actx, img, 0, 0, size, size);
  }
  drawLogosTopRight(bctx, assets, 'carousel', 0, 1);

  const texts = document.createElement('canvas');
  drawCoverTexts(prepareCanvas(texts, H, 1), cfg, textStartY, true);
  const textMask = document.createElement('canvas');
  drawCoverTexts(prepareCanvas(textMask, H, 1), cfg, textStartY, false);
  const work = document.createElement('canvas');
  work.width = W; work.height = H;
  const wctx = work.getContext('2d');

  const rectPath = new Path2D();
  rectPath.rect(coverX, coverY, size, size);

  // ── Wspólne elementy ──
  /** Okładka bez przekształceń – identycznie jak na klasycznym slajdzie. */
  function coverStill(ctx) {
    if (!img) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(coverX, coverY, size, size);
    drawImageProp(ctx, img, coverX, coverY, size, size);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1;
    ctx.strokeRect(coverX, coverY, size, size);
  }

  /** Ukośny błysk światła po okładce (p: 0→1 przejście), przycięty do kształtu okładki. */
  function coverSheen(ctx, p, outline = rectPath, strength = 0.32) {
    if (!img || p <= 0 || p >= 1) return;
    const c = -0.35 + 1.7 * smooth(p);
    const g = ctx.createLinearGradient(coverX, coverY, coverX + size, coverY + size);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    for (const [o, a] of [[-0.16, 0], [-0.05, 0.7], [0, 1], [0.05, 0.7], [0.16, 0]]) {
      if (c + o > 0 && c + o < 1) g.addColorStop(c + o, `rgba(255,255,255,${a * strength})`);
    }
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.clip(outline);
    ctx.fillStyle = g;
    ctx.fillRect(coverX - 60, coverY - 60, size + 120, size + 120);
    ctx.restore();
  }

  /** Błysk przechodzący przez wykonawcę i tytuł. */
  function textGlint(ctx, p) {
    if (p <= 0 || p >= 1) return;
    const cx = -300 + (W + 600) * smooth(p);
    wctx.globalCompositeOperation = 'source-over';
    wctx.clearRect(0, 0, W, H);
    wctx.drawImage(textMask, 0, 0);
    wctx.globalCompositeOperation = 'source-atop';
    const g = wctx.createLinearGradient(cx - 160, textTop, cx + 160, H);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    wctx.fillStyle = g;
    wctx.fillRect(0, textTop, W, H - textTop);
    ctx.drawImage(work, 0, 0);
  }

  /** Strzałki „przesuń” przy prawej krawędzi (opcjonalne). */
  function swipeHint(ctx, p) {
    if (!hint || p <= 0 || p >= 1) return;
    const fade = Math.sin(Math.PI * p);
    const cy = coverY + size / 2;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 5;
    ctx.strokeStyle = cfg.colArtist || '#f0e040';
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 12;
    for (let i = 0; i < 3; i++) {
      const pulse = Math.max(0, Math.sin(2 * Math.PI * (p * 2.2) - i * 0.9));
      ctx.globalAlpha = fade * (0.25 + 0.75 * pulse);
      const x = 922 + i * 30 + 6 * smooth(p);
      ctx.beginPath();
      ctx.moveTo(x - 9, cy - 18); ctx.lineTo(x + 9, cy); ctx.lineTo(x - 9, cy + 18);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Okładka z paskami pionowymi: column(x) → { x, y, h, shade } dla krawędzi każdego paska. */
  function coverColumns(ctx, column, sheenP, sheenStrength = 0.32) {
    const STRIP = 3;
    const cols = [];
    for (let u = 0; u < size; u += STRIP) cols.push(column(u));
    cols.push(column(size));
    const outline = new Path2D();
    cols.forEach((c, i) => (i ? outline.lineTo(c.x, c.y) : outline.moveTo(c.x, c.y)));
    for (let i = cols.length - 1; i >= 0; i--) outline.lineTo(cols[i].x, cols[i].y + cols[i].h);
    outline.closePath();
    ctx.fillStyle = '#000000';
    ctx.fill(outline);
    for (let i = 0; i < cols.length - 1; i++) {
      const a = cols[i];
      const u = i * STRIP;
      const su = Math.min(STRIP, size - u);
      const w = cols[i + 1].x - a.x;
      const overlap = i < cols.length - 2 ? 0.6 : 0; // bez szczelin między paskami
      ctx.drawImage(art, u * 2, 0, su * 2, size * 2, a.x, a.y, w + overlap, a.h);
      if (Math.abs(a.shade) > 0.02) {
        ctx.fillStyle = a.shade > 0 ? `rgba(255,255,255,${0.1 * a.shade})` : `rgba(0,0,0,${0.16 * -a.shade})`;
        ctx.fillRect(a.x, a.y, w + overlap, a.h);
      }
    }
    coverSheen(ctx, sheenP, outline, sheenStrength);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1;
    ctx.stroke(outline);
  }

  // ── Tryby ──
  const STYLES = {
    // Fala: lewa krawędź prawie nieruchoma, fala narasta w prawo i wygasa; potem błyski
    wave(ctx, f) {
      const wp = segment(f, 15, 105);
      const env = Math.sin(Math.PI * wp) ** 2;
      const sheenP = segment(f, 70, 118);
      if (img && env > 0.001) {
        const phase = 2 * Math.PI * 2 * wp;
        coverColumns(ctx, (u) => {
          const k = env * (0.3 + 0.7 * (u / size));
          const a = (2 * Math.PI * u) / 480 - phase;
          return { x: coverX + u, y: coverY + 16 * k * Math.sin(a), h: size, shade: k * Math.cos(a) };
        }, sheenP);
      } else {
        coverStill(ctx);
        coverSheen(ctx, sheenP);
      }
      ctx.drawImage(texts, 0, 0);
      textGlint(ctx, segment(f, 108, 140));
      swipeHint(ctx, segment(f, 128, 172));
    },

    // Połysk: delikatny zoom wewnątrz ramki („oddychanie”) + błysk po okładce i tytule
    shine(ctx, f) {
      const zp = segment(f, 15, 165);
      const z = 1 + 0.06 * Math.sin(Math.PI * zp) ** 2;
      if (img && z > 1.0005) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(coverX, coverY, size, size);
        ctx.save();
        ctx.clip(rectPath);
        const s2 = size * z;
        ctx.drawImage(art, coverX - (s2 - size) / 2, coverY - (s2 - size) / 2 - 8 * (z - 1) / 0.06, s2, s2);
        ctx.restore();
        ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1;
        ctx.strokeRect(coverX, coverY, size, size);
      } else coverStill(ctx);
      coverSheen(ctx, segment(f, 40, 92), rectPath, 0.36);
      ctx.drawImage(texts, 0, 0);
      textGlint(ctx, segment(f, 96, 130));
      swipeHint(ctx, segment(f, 128, 172));
    },

    // Winyl: płyta wysuwa się zza okładki w prawo, kręci (33⅓ obr./min) i chowa
    vinyl(ctx, f) {
      const out = smooth(segment(f, 15, 55)) * (1 - smooth(segment(f, 100, 135)));
      if (img && out > 0.001) {
        const r = 300;
        const cx = coverX + size / 2 + 320 * out;
        const cy = coverY + size / 2;
        const angle = 2 * Math.PI * 0.55 * ((f - 15) / fps);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, '#1c1c1c'); g.addColorStop(1, '#060606');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
        for (let rr = 118; rr < r - 8; rr += 7) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke(); }
        // Odbicie światła (nieruchome – kręci się płyta, nie lampa)
        if (ctx.createConicGradient) {
          const cg = ctx.createConicGradient(-Math.PI / 4, cx, cy);
          cg.addColorStop(0, 'rgba(255,255,255,0)'); cg.addColorStop(0.06, 'rgba(255,255,255,0.10)'); cg.addColorStop(0.12, 'rgba(255,255,255,0)');
          cg.addColorStop(0.5, 'rgba(255,255,255,0)'); cg.addColorStop(0.56, 'rgba(255,255,255,0.10)'); cg.addColorStop(0.62, 'rgba(255,255,255,0)');
          cg.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = cg;
          ctx.beginPath(); ctx.arc(cx, cy, r - 4, 0, Math.PI * 2); ctx.arc(cx, cy, 106, 0, Math.PI * 2, true); ctx.fill();
        }
        // Naklejka z okładką – obraca się razem z płytą
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.beginPath(); ctx.arc(0, 0, 100, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(art, -100, -100, 200, 200);
        ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(-100, -100, 200, 200);
        ctx.fillStyle = '#0a0a0a';
        ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      coverStill(ctx);
      ctx.drawImage(texts, 0, 0);
      textGlint(ctx, segment(f, 60, 95));
      swipeHint(ctx, segment(f, 135, 172));
    },

    // Litery: fala podskoków przechodzi przez wykonawcę i tytuł; potem błysk po okładce
    letters(ctx, f) {
      coverStill(ctx);
      coverSheen(ctx, segment(f, 105, 150));
      const n = Math.max(1, coverLetterCount(cfg));
      const t = segment(f, 15, 105);
      const jump = 0.28; // część czasu, przez którą skacze jedna litera
      const stagger = (1 - jump) / Math.max(1, n - 1);
      const dy = (i) => {
        const q = (t - i * stagger) / jump;
        return q > 0 && q < 1 ? -Math.round(18 * Math.sin(Math.PI * q) * 10) / 10 : 0;
      };
      if (t > 0 && t < 1) drawCoverTexts(ctx, cfg, textStartY, true, dy);
      else ctx.drawImage(texts, 0, 0);
      swipeHint(ctx, segment(f, 128, 172));
    },

    // Przechył 3D: obrót wokół osi pionowej w prawo i w lewo, z perspektywą i odbiciem światła
    tilt(ctx, f) {
      const tp = segment(f, 15, 128);
      const theta = 0.2 * Math.sin(2 * Math.PI * tp) * Math.sin(Math.PI * tp);
      if (img && Math.abs(theta) > 0.0005) {
        const D = 1500;
        const cxm = coverX + size / 2;
        const cym = coverY + size / 2;
        const light = -Math.sin(theta) / Math.sin(0.2);
        coverColumns(ctx, (u) => {
          const lu = u - size / 2;
          const z = lu * Math.sin(theta);
          const k = D / (D + z);
          const h = size * k;
          // Cała okładka jaśnieje lub ciemnieje z kątem, bliższa krawędź trochę mocniej
          return { x: cxm + lu * Math.cos(theta) * k, y: cym - h / 2, h, shade: 0.8 * light * (0.6 + 0.4 * (lu / (size / 2)) * Math.sign(theta)) };
        }, 0.5 + 0.45 * Math.sin(theta) / 0.2, 0.32 * Math.min(1, Math.abs(theta) / 0.12));
      } else coverStill(ctx);
      ctx.drawImage(texts, 0, 0);
      textGlint(ctx, segment(f, 122, 152));
      swipeHint(ctx, segment(f, 128, 172));
    },
  };

  function render(ctx, frame) {
    const f = ((frame % frames) + frames) % frames;
    // Pierwsze 0,5 s i końcówka: klasyczny slajd (miniatura w siatce + płynna pętla)
    if (f < 15 || f >= 172) { ctx.drawImage(classic, 0, 0); return; }
    ctx.drawImage(base, 0, 0);
    STYLES[style](ctx, f);
  }

  return { frames, fps, width: W, height: H, render };
}
