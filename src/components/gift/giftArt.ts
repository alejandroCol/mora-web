import { BULB_GLASS, BULB_COLORS, garland } from "./garland";

export type GiftOrientation = "vertical" | "horizontal";

export type GiftArtAssets = { ring: HTMLImageElement; logo: HTMLImageElement };

type GiftArtInput = GiftArtAssets & { ringName: string; delivered: boolean };

export const GIFT_SERIF = '"Didot", "Bodoni 72", "Playfair Display", "Noto Serif Display", Georgia, serif';
export const GIFT_SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", "Segoe UI", Roboto, sans-serif';
export const PENDING_NOTE = "Tu Mora Ring llegará pronto.";

/** Azar con semilla: la misma imagen sale igual cada vez. */
function seeded(seed: number) {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}

function drawGarland(
  ctx: CanvasRenderingContext2D,
  opts: Parameters<typeof garland>[0],
  scale: number,
  alpha: number,
) {
  const { path, bulbs } = garland(opts);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = "#3f6b5c";
  ctx.lineWidth = 2.6 * scale;
  ctx.stroke(new Path2D(path));
  const glass = new Path2D(BULB_GLASS);
  for (const bulb of bulbs) {
    ctx.save();
    ctx.translate(bulb.x, bulb.y);
    ctx.rotate((bulb.angle * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha * 0.5;
    glow(ctx, 0, 18, 46, bulb.color);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    ctx.fillStyle = bulb.color;
    ctx.fill(glass);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.ellipse(-3, 15, 2, 4.5, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c9a45c";
    ctx.fillRect(-4.5, -1, 9, 9);
    ctx.restore();
  }
  ctx.restore();
}

/** Texto centrado que se encoge si no cabe en `maxWidth`. */
function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  opts: { size: number; maxWidth: number; family: string; style?: string; color: string | CanvasGradient; shadow?: string },
) {
  const font = (size: number) => `${opts.style ?? "400"} ${size}px ${opts.family}`;
  ctx.font = font(opts.size);
  const width = ctx.measureText(value).width;
  if (width > opts.maxWidth) ctx.font = font((opts.size * opts.maxWidth) / width);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = opts.color;
  if (opts.shadow) {
    ctx.shadowColor = opts.shadow;
    ctx.shadowBlur = opts.size * 0.3;
  }
  ctx.fillText(value, x, y);
  ctx.restore();
}

export function drawGiftArt(canvas: HTMLCanvasElement, W: number, H: number, input: GiftArtInput) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No pudimos crear la imagen.");
  const wide = W > H;
  const u = Math.min(W, H) / 1080;
  const rand = seeded(2412);

  const textX = wide ? W * 0.31 : W / 2;
  const textMax = wide ? W * 0.48 : W * 0.83;
  const ringX = wide ? W * 0.735 : W / 2;
  const ringY = wide ? H * 0.575 : H * 0.6;
  const ringH = wide ? H * 0.66 : H * 0.375;
  const at = wide
    ? { logo: 0.275, kicker: 0.375, line1: 0.475, line2: 0.595, name: 0.715, note: 0.785, foot: 0.905 }
    : { logo: 0.15, kicker: 0.212, line1: 0.278, line2: 0.355, name: 0.828, note: 0.872, foot: 0.937 };

  // Noche
  const night = ctx.createLinearGradient(0, 0, 0, H);
  night.addColorStop(0, "#0b0620");
  night.addColorStop(0.55, "#22144a");
  night.addColorStop(1, "#0e0826");
  ctx.fillStyle = night;
  ctx.fillRect(0, 0, W, H);
  glow(ctx, ringX, ringY, ringH * 1.15, "rgba(139,108,240,0.55)");
  glow(ctx, textX, H * at.line2, W * 0.45, "rgba(111,97,184,0.28)");

  // Rayos suaves detrás del anillo
  ctx.save();
  ctx.translate(ringX, ringY);
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 18; i += 1) {
    ctx.rotate((Math.PI * 2) / 18);
    const ray = ctx.createLinearGradient(0, 0, ringH * 0.9, 0);
    ray.addColorStop(0, "rgba(255,226,170,0.13)");
    ray.addColorStop(1, "rgba(255,226,170,0)");
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ringH * 0.9, -ringH * 0.055);
    ctx.lineTo(ringH * 0.9, ringH * 0.055);
    ctx.fill();
  }
  ctx.restore();

  // Nieve
  for (let i = 0; i < 240; i += 1) {
    ctx.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.55})`;
    ctx.beginPath();
    ctx.arc(rand() * W, rand() * H, (0.8 + rand() * rand() * 4.5) * u, 0, Math.PI * 2);
    ctx.fill();
  }

  // Colinas nevadas
  const hill = (base: number, lift: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, H - base);
    ctx.bezierCurveTo(W * 0.25, H - base - lift, W * 0.45, H - base + lift * 0.7, W * 0.65, H - base);
    ctx.bezierCurveTo(W * 0.82, H - base - lift * 0.6, W * 0.92, H - base - lift * 0.2, W, H - base - lift * 0.5);
    ctx.lineTo(W, H);
    ctx.fill();
  };
  hill(120 * u, 70 * u, "rgba(185,166,255,0.14)");
  hill(62 * u, 46 * u, "rgba(226,218,255,0.16)");

  // Confeti en los bordes, sin tapar el texto ni el anillo
  for (let i = 0; i < 150; i += 1) {
    const side = rand() < 0.5;
    const x = side ? rand() * rand() * W * 0.24 : W - rand() * rand() * W * 0.24;
    const y = H * 0.12 + rand() * H * 0.78;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI * 2);
    ctx.fillStyle = BULB_COLORS[Math.floor(rand() * BULB_COLORS.length)];
    ctx.globalAlpha = 0.55 + rand() * 0.4;
    if (rand() < 0.25) {
      ctx.beginPath();
      ctx.arc(0, 0, 5 * u, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(-9 * u, -3.5 * u, 18 * u, 7 * u);
    }
    ctx.restore();
  }

  // Marco dorado fino
  ctx.strokeStyle = "rgba(255,214,140,0.42)";
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(30 * u, 30 * u, W - 60 * u, H - 60 * u, 36 * u);
  else ctx.rect(30 * u, 30 * u, W - 60 * u, H - 60 * u);
  ctx.stroke();

  // Guirnaldas
  drawGarland(ctx, { width: W, top: -30 * u, sag: 70 * u, swags: wide ? 5 : 3, perSwag: 8, colorOffset: 3 }, u, 0.6);
  drawGarland(ctx, { width: W, top: 8 * u, sag: (wide ? 80 : 105) * u, swags: wide ? 3 : 2, perSwag: wide ? 9 : 8 }, 1.55 * u, 1);

  // Logo
  const logoW = 230 * u;
  const logoH = (logoW * input.logo.naturalHeight) / input.logo.naturalWidth;
  ctx.drawImage(input.logo, textX - logoW / 2, H * at.logo - logoH / 2, logoW, logoH);

  const gold = ctx.createLinearGradient(textX - textMax / 2, 0, textX + textMax / 2, 0);
  gold.addColorStop(0, "#ffd58a");
  gold.addColorStop(0.5, "#fff6dc");
  gold.addColorStop(1, "#ffd58a");

  text(ctx, "✦   F E L I Z   N A V I D A D   ✦", textX, H * at.kicker, {
    size: 27 * u, maxWidth: textMax, family: GIFT_SANS, style: "500", color: "#ffd995",
  });
  text(ctx, "¡Te regalaron", textX, H * at.line1, {
    size: 116 * u, maxWidth: textMax, family: GIFT_SERIF, style: "italic 400", color: "#ffffff",
    shadow: "rgba(185,166,255,0.8)",
  });
  text(ctx, "un Mora Ring!", textX, H * at.line2, {
    size: 144 * u, maxWidth: textMax, family: GIFT_SERIF, style: "700", color: gold,
    shadow: "rgba(255,196,110,0.6)",
  });

  // Anillo: halo, órbita, sombra, foto y destellos
  glow(ctx, ringX, ringY, ringH * 0.66, "rgba(226,214,255,0.62)");
  ctx.strokeStyle = "rgba(255,218,150,0.5)";
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.ellipse(ringX, ringY + ringH * 0.04, ringH * 0.6, ringH * 0.17, -0.22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.translate(ringX, ringY + ringH * 0.47);
  ctx.scale(1, 0.14);
  glow(ctx, 0, 0, ringH * 0.4, "rgba(0,0,0,0.6)");
  ctx.restore();
  const ringW = (ringH * input.ring.naturalWidth) / input.ring.naturalHeight;
  ctx.drawImage(input.ring, ringX - ringW / 2, ringY - ringH / 2, ringW, ringH);
  const stars: [number, number, number][] = [
    [-0.46, -0.3, 30], [0.44, -0.36, 20], [0.5, 0.18, 26], [-0.4, 0.3, 16], [0.3, 0.44, 12], [-0.22, -0.48, 13],
  ];
  for (const [dx, dy, r] of stars) {
    glow(ctx, ringX + dx * ringH, ringY + dy * ringH, r * 2 * u, "rgba(255,236,190,0.5)");
    sparkle(ctx, ringX + dx * ringH, ringY + dy * ringH, r * u, "#fff7e2");
  }

  text(ctx, input.ringName, textX, H * at.name, {
    size: 40 * u, maxWidth: textMax, family: GIFT_SANS, style: "500", color: "#ffffff",
  });
  if (!input.delivered) {
    text(ctx, PENDING_NOTE, textX, H * at.note, {
      size: 27 * u, maxWidth: textMax, family: GIFT_SANS, color: "#c9bfee",
    });
  }
  text(ctx, "moraring.com", textX, H * at.foot, {
    size: 24 * u, maxWidth: textMax, family: GIFT_SANS, color: "rgba(255,217,149,0.85)",
  });
}
