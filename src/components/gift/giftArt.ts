import {
  ARRIVAL_NOTE,
  DEEP,
  GIFT_ASSETS,
  ICONS,
  PILL_TEXT,
  PURPLE,
  SPARKLE,
  THANKS_LINES,
  type GiftAssetName,
} from "./giftStyle";

export type GiftOrientation = "vertical" | "horizontal";

export type GiftArtAssets = Record<GiftAssetName, HTMLImageElement> & { family: string };

type Ctx = CanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };

async function loadImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

export async function loadGiftAssets(): Promise<GiftArtAssets> {
  const names = Object.keys(GIFT_ASSETS) as GiftAssetName[];
  const family = getComputedStyle(document.documentElement).getPropertyValue("--font-roboto").trim() || "sans-serif";
  const [images] = await Promise.all([
    Promise.all(names.map((name) => loadImage(GIFT_ASSETS[name]))),
    Promise.all([400, 500, 700].map((weight) => document.fonts.load(`${weight} 80px ${family}`).catch(() => []))),
  ]);
  return { ...(Object.fromEntries(names.map((name, i) => [name, images[i]])) as Record<GiftAssetName, HTMLImageElement>), family };
}

function roundBox(ctx: Ctx, { x, y, w, h }: Box, r: number) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

/** Dibuja la imagen cubriendo la caja, centrada en el foco (en píxeles de la imagen). */
function cover(ctx: Ctx, image: HTMLImageElement, box: Box, focus?: { x: number; y: number; width: number; minHeight: number }) {
  const iw = image.naturalWidth;
  const ih = image.naturalHeight;
  const ratio = box.w / box.h;
  let sw = focus ? Math.max(focus.width, focus.minHeight * ratio) : Math.min(iw, ih * ratio);
  sw = Math.min(sw, iw, ih * ratio);
  const sh = sw / ratio;
  const sx = Math.max(0, Math.min(iw - sw, (focus?.x ?? iw / 2) - sw / 2));
  const sy = Math.max(0, Math.min(ih - sh, (focus?.y ?? ih / 2) - sh / 2));
  ctx.drawImage(image, sx, sy, sw, sh, box.x, box.y, box.w, box.h);
}

function icon(ctx: Ctx, name: keyof typeof ICONS, cx: number, cy: number, width: number, stroke: number, color: string) {
  const { paths, width: w, height: h } = ICONS[name];
  const scale = width / w;
  ctx.save();
  ctx.translate(cx - width / 2, cy - (h * scale) / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.lineWidth = stroke / scale;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const d of paths) ctx.stroke(new Path2D(d));
  ctx.restore();
}

function sparkle(ctx: Ctx, x: number, y: number, r: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r / 20, r / 20);
  ctx.fillStyle = "rgba(160,124,210,0.7)";
  ctx.fill(new Path2D(SPARKLE));
  ctx.restore();
}

type TextStyle = { size: number; maxWidth: number; family: string; weight?: number; italic?: boolean; color: string; thick?: number };

function font(ctx: Ctx, size: number, { family, weight = 400, italic }: TextStyle) {
  ctx.font = `${italic ? "italic " : ""}${weight} ${size}px ${family}`;
}

/** Tamaño que hace caber la línea más ancha en `maxWidth`. */
function fit(ctx: Ctx, lines: readonly string[], style: TextStyle) {
  font(ctx, style.size, style);
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
  return widest > style.maxWidth ? (style.size * style.maxWidth) / widest : style.size;
}

/** `thick` engorda y redondea las letras con un contorno del mismo color. */
function text(ctx: Ctx, value: string, x: number, y: number, style: TextStyle, size = fit(ctx, [value], style)) {
  ctx.save();
  font(ctx, size, style);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = style.color;
  if (style.thick) {
    ctx.strokeStyle = style.color;
    ctx.lineWidth = size * style.thick;
    ctx.lineJoin = "round";
    ctx.strokeText(value, x, y);
  }
  ctx.fillText(value, x, y);
  ctx.restore();
}

/** Fondo: la foto desenfocada, aclarada hasta parecer luz de estudio. */
function backdrop(ctx: Ctx, assets: GiftArtAssets, W: number, H: number) {
  cover(ctx, assets.backdrop, { x: 0, y: 0, w: W, h: H });
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, "rgba(250,248,252,0.8)");
  wash.addColorStop(0.55, "rgba(236,228,247,0.52)");
  wash.addColorStop(1, "rgba(214,198,238,0.45)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
}

function paper(ctx: Ctx, card: Box) {
  ctx.save();
  ctx.shadowColor = "rgba(61,24,89,0.28)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = "#fcfafd";
  roundBox(ctx, card, 10);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundBox(ctx, card, 10);
  ctx.clip();
  // Luz moteada, como la sombra de las ramas sobre el papel
  const spots: [number, number, number, number][] = [
    [0.08, 0.14, 260, 0.1], [0.24, 0.07, 190, 0.08], [0.05, 0.42, 230, 0.07], [0.92, 0.55, 300, 0.05],
  ];
  for (const [fx, fy, r, alpha] of spots) {
    const x = card.x + card.w * fx;
    const y = card.y + card.h * fy;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, `rgba(120,100,150,${alpha})`);
    gradient.addColorStop(1, "rgba(120,100,150,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Círculos lilas de la esquina
  const right = card.x + card.w;
  const bottom = card.y + card.h;
  const circle = (x: number, y: number, r: number, fill?: string) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    } else ctx.stroke();
  };
  // En el A4 apaisado la columna de texto es angosta: los círculos se recogen para no cruzarla.
  const narrow = card.w > card.h && card.w < 1500;
  const k = narrow ? 0.72 : 1;
  circle(right + 40 * k, bottom + 60 * k, 250 * k, "rgba(186,156,224,0.5)");
  circle(right - 120 * k, bottom + 130 * k, 235 * k, "rgba(160,124,210,0.4)");
  if (!narrow) {
    ctx.strokeStyle = "rgba(125,87,184,0.7)";
    ctx.lineWidth = 2;
    circle(right - 140, bottom + 150, 290);
  }
  ctx.restore();
}

/** Foto nítida con marco blanco: el anillo grande y centrado. */
function photo(ctx: Ctx, image: HTMLImageElement, box: Box) {
  ctx.save();
  ctx.shadowColor = "rgba(61,24,89,0.25)";
  ctx.shadowBlur = 34;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = "#fff";
  roundBox(ctx, { x: box.x - 14, y: box.y - 14, w: box.w + 28, h: box.h + 28 }, 44);
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundBox(ctx, box, 32);
  ctx.clip();
  cover(ctx, image, box, { x: 575, y: 1140, width: 700, minHeight: 500 });
  ctx.restore();
}

function corners(ctx: Ctx, assets: GiftArtAssets, W: number, H: number) {
  // Los recortes vienen al doble de su tamaño original.
  const place = (image: HTMLImageElement, right: boolean, bottom: boolean, scale: number) => {
    const w = (image.naturalWidth / 2) * scale;
    const h = (image.naturalHeight / 2) * scale;
    ctx.drawImage(image, right ? W - w : 0, bottom ? H - h : 0, w, h);
  };
  place(assets.ribbonTop, true, false, 1);
  // En el A4 apaisado las gracias quedan cerca de la esquina: esa cinta va más pequeña.
  place(assets.ribbonBottom, true, true, W > H && W < 1600 ? 0.75 : 1);
  place(assets.pine, false, false, 1);
  place(assets.bauble, false, true, 0.9);
}

function logo(ctx: Ctx, image: HTMLImageElement, cx: number, top: number, width: number) {
  const height = (width * image.naturalHeight) / image.naturalWidth;
  // El logo viene en negro: se tiñe del morado de la tarjeta.
  const tint = document.createElement("canvas");
  tint.width = image.naturalWidth;
  tint.height = image.naturalHeight;
  const tintCtx = tint.getContext("2d");
  if (!tintCtx) return;
  tintCtx.drawImage(image, 0, 0);
  tintCtx.globalCompositeOperation = "source-in";
  tintCtx.fillStyle = DEEP;
  tintCtx.fillRect(0, 0, tint.width, tint.height);
  ctx.drawImage(tint, cx - width / 2, top, width, height);
}

function pill(ctx: Ctx, family: string, cx: number, cy: number, maxWidth: number) {
  const style: TextStyle = { size: 56, maxWidth: maxWidth - 170, family, weight: 700, color: DEEP, thick: 0.02 };
  const size = fit(ctx, [PILL_TEXT], style);
  font(ctx, size, style);
  const label = ctx.measureText(PILL_TEXT).width;
  const truck = 92;
  const width = label + truck + 110;
  ctx.fillStyle = "#e0d0f4";
  roundBox(ctx, { x: cx - width / 2, y: cy - 48, w: width, h: 96 }, 36);
  ctx.fill();
  const left = cx - (label + 26 + truck) / 2;
  text(ctx, PILL_TEXT, left + label / 2, cy + 2, style, size);
  icon(ctx, "truck", left + label + 26 + truck / 2, cy, truck, 4, DEEP);
}

/**
 * Columna de texto. `title` es la línea base de «¡Te regalaron»; debajo van la píldora, la nota,
 * el lazo y las gracias. Devuelve el alto que ocupa desde `top`.
 */
const BELOW = { pending: 196, common: 150 };

function heading(ctx: Ctx, assets: GiftArtAssets, cx: number, top: number, maxWidth: number) {
  logo(ctx, assets.logo, cx, top, 300);
  icon(ctx, "gift", cx, top + 172, 240, 5, PURPLE);
  const style: TextStyle = { size: 104, maxWidth, family: assets.family, weight: 700, color: DEEP, thick: 0.035 };
  const lines = ["¡Te regalaron", "un Mora Ring!"] as const;
  const size = fit(ctx, lines, style);
  lines.forEach((line, i) => text(ctx, line, cx, top + 316 + i * 112, style, size));
}
const HEADING_HEIGHT = 490;

function closing(ctx: Ctx, assets: GiftArtAssets, cx: number, top: number, maxWidth: number, delivered: boolean) {
  const { family } = assets;
  let y = top;
  if (!delivered) {
    pill(ctx, family, cx, y + 48, maxWidth);
    text(ctx, ARRIVAL_NOTE, cx, y + 140, { size: 31, maxWidth, family, color: DEEP });
    y += BELOW.pending;
  }
  ctx.strokeStyle = "rgba(125,87,184,0.75)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx - 250, y + 24);
  ctx.lineTo(cx - 55, y + 24);
  ctx.moveTo(cx + 55, y + 24);
  ctx.lineTo(cx + 250, y + 24);
  ctx.stroke();
  icon(ctx, "bow", cx, y + 28, 62, 3.5, PURPLE);
  THANKS_LINES.forEach((line, i) =>
    text(ctx, line, cx, y + 88 + i * 44, { size: 34, maxWidth, family, italic: true, color: DEEP }),
  );
}
const closingHeight = (delivered: boolean) => BELOW.common + (delivered ? 0 : BELOW.pending);

export function drawGiftArt(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  assets: GiftArtAssets,
  delivered: boolean,
) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No pudimos crear la imagen.");
  ctx.imageSmoothingQuality = "high";
  // Se compone sobre un lienzo cuyo lado corto mide 1080.
  const u = Math.min(width, height) / 1080;
  ctx.scale(u, u);
  const W = width / u;
  const H = height / u;

  backdrop(ctx, assets, W, H);

  if (W > H) {
    const card: Box = { x: 64, y: 52, w: W - 164, h: H - 104 };
    paper(ctx, card);
    const frame: Box = { x: 132, y: 120, w: Math.min(800, W * 0.42), h: H - 240 };
    photo(ctx, assets.photo, frame);
    const left = frame.x + frame.w + 14;
    const cx = (left + card.x + card.w) / 2;
    const maxWidth = Math.min(760, card.x + card.w - left - 90);
    const gap = 40;
    const total = HEADING_HEIGHT + gap + closingHeight(delivered);
    const top = card.y + (card.h - total) / 2;
    heading(ctx, assets, cx, top, maxWidth);
    closing(ctx, assets, cx, top + HEADING_HEIGHT + gap, maxWidth, delivered);
    sparkle(ctx, card.x + card.w - 100, top + 150, 40);
    sparkle(ctx, card.x + card.w - 62, top + 208, 17);
    sparkle(ctx, left + 62, card.y + card.h - 120, 22);
  } else {
    const card: Box = { x: 70, y: 56, w: W - 170, h: H - 112 };
    const cx = card.x + card.w / 2;
    paper(ctx, card);
    const top = card.y + 56;
    const frameTop = top + HEADING_HEIGHT + 24;
    const closingTop = card.y + card.h - closingHeight(delivered) - 46;
    heading(ctx, assets, cx, top, card.w - 110);
    photo(ctx, assets.photo, { x: cx - 370, y: frameTop, w: 740, h: closingTop - frameTop - 52 });
    closing(ctx, assets, cx, closingTop, card.w - 120, delivered);
    sparkle(ctx, card.x + card.w - 105, top + 150, 44);
    sparkle(ctx, card.x + card.w - 66, top + 215, 18);
    sparkle(ctx, card.x + 90, closingTop + closingHeight(delivered) - 118, 22);
  }

  corners(ctx, assets, W, H);
}
