"use client";

import { useEffect, useImperativeHandle, useRef, type Ref, type RefObject } from "react";

export type GiftEffectsHandle = { burst: (x: number, y: number) => void };

type Piece = {
  x: number; y: number; vx: number; vy: number;
  rot: number; spin: number; flip: number; size: number;
  color: string; round: boolean;
};

const CONFETTI = ["#3d1859", "#7d57b8", "#a98ad8", "#cbb4ee", "#e6b453", "#f08fbd", "#8fc7e8"];
const MAX_PIECES = 600;

/** Nieve lila detrás del contenido y confeti por delante. Con «reducir movimiento» no se anima nada. */
export function GiftEffects({ ref, origin }: { ref: Ref<GiftEffectsHandle>; origin: RefObject<HTMLElement | null> }) {
  const snowRef = useRef<HTMLCanvasElement>(null);
  const confettiRef = useRef<HTMLCanvasElement>(null);
  const pieces = useRef<Piece[]>([]);
  const still = useRef(false);

  function burst(x: number, y: number, count = 80, angle = -Math.PI / 2, spread = Math.PI * 2, power = 11) {
    if (still.current) return;
    for (let i = 0; i < count && pieces.current.length < MAX_PIECES; i += 1) {
      const direction = angle + (Math.random() - 0.5) * spread;
      const speed = power * (0.35 + Math.random() * 0.75);
      pieces.current.push({
        x,
        y,
        vx: Math.cos(direction) * speed,
        vy: Math.sin(direction) * speed - 2,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.3,
        flip: Math.random() * Math.PI * 2,
        size: 7 + Math.random() * 7,
        color: CONFETTI[Math.floor(Math.random() * CONFETTI.length)],
        round: Math.random() < 0.2,
      });
    }
  }

  useImperativeHandle(ref, () => ({ burst: (x, y) => burst(x, y, 60) }));

  useEffect(() => {
    still.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const snow = snowRef.current;
    const confetti = confettiRef.current;
    const snowCtx = snow?.getContext("2d");
    const confettiCtx = confetti?.getContext("2d");
    if (still.current || !snow || !confetti || !snowCtx || !confettiCtx) return;

    let width = 0;
    let height = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      for (const [canvas, ctx] of [[snow, snowCtx], [confetti, confettiCtx]] as const) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    resize();
    window.addEventListener("resize", resize);

    const flakes = Array.from({ length: width < 700 ? 70 : 140 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.6 + Math.random() * Math.random() * 2.8,
      phase: Math.random() * Math.PI * 2,
    }));

    // Estalla desde el anillo y desde los lados; el texto va en una capa por encima.
    const fromPhoto = () => {
      const box = origin.current?.getBoundingClientRect();
      if (box) burst(box.left + box.width / 2, box.top + box.height / 2, 110, -Math.PI / 2, Math.PI * 2, 12);
    };
    const entrance = [
      window.setTimeout(() => {
        burst(-10, height * 0.8, 80, -Math.PI / 3, 0.9, 17);
        burst(width + 10, height * 0.8, 80, (-Math.PI * 2) / 3, 0.9, 17);
      }, 250),
      window.setTimeout(fromPhoto, 650),
    ];

    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 16.7, 3);
      last = now;

      snowCtx.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        flake.y = (flake.y + (dt * (0.25 + flake.r * 0.22)) / height) % 1;
        const x = flake.x * width + Math.sin(now / 1400 + flake.phase) * 14;
        snowCtx.fillStyle = `rgba(150,122,196,${0.14 + flake.r * 0.1})`;
        snowCtx.beginPath();
        snowCtx.arc(x, flake.y * height, flake.r, 0, Math.PI * 2);
        snowCtx.fill();
      }

      confettiCtx.clearRect(0, 0, width, height);
      pieces.current = pieces.current.filter((p) => p.y < height + 40);
      for (const p of pieces.current) {
        p.vx *= 0.985 ** dt;
        p.vy = Math.min(p.vy * 0.985 ** dt + 0.22 * dt, 3.4);
        p.x += (p.vx + Math.sin(p.flip) * 0.7) * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        p.flip += 0.14 * dt;
        confettiCtx.save();
        confettiCtx.translate(p.x, p.y);
        confettiCtx.rotate(p.rot);
        confettiCtx.scale(1, Math.abs(Math.cos(p.flip)) * 0.85 + 0.15);
        confettiCtx.fillStyle = p.color;
        if (p.round) {
          confettiCtx.beginPath();
          confettiCtx.arc(0, 0, p.size * 0.35, 0, Math.PI * 2);
          confettiCtx.fill();
        } else {
          confettiCtx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        }
        confettiCtx.restore();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      entrance.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("resize", resize);
      pieces.current = [];
    };
  }, [origin]);

  return (
    <>
      <canvas ref={snowRef} className="gift-snow" aria-hidden />
      <canvas ref={confettiRef} className="gift-confetti" aria-hidden />
    </>
  );
}
