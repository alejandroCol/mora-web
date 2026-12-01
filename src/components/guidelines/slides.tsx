"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { BRAND } from "@/brand";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { products, resolveFinish, type FinishId, type ModelId } from "@/lib/catalog";

export type SlideTone = "light" | "dark";

export type SlideDef = {
  id: string;
  label: string;
  tone: SlideTone;
  Render: () => ReactNode;
};

const d = (n: number) => ({ "--d": n }) as CSSProperties;

/* ── Piezas ─────────────────────────────────────────────── */

function Kicker({ n, children }: { n?: string; children: ReactNode }) {
  return (
    <p className="gl-kicker">
      {n ? <span className="gl-kicker-n">{n}</span> : null}
      {children}
    </p>
  );
}

function Wash({ variant = "soft" }: { variant?: "soft" | "cover" | "corner" }) {
  return (
    <div className={`gl-wash gl-wash-${variant}`} aria-hidden>
      <i className="gl-arc gl-arc-a" />
      <i className="gl-arc gl-arc-b" />
      <i className="gl-dot gl-dot-a" />
      <i className="gl-dot gl-dot-b" />
    </div>
  );
}

function Phone({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`gl-phone ${className}`}>
      <div className="gl-phone-screen">{children}</div>
      <span className="gl-phone-island" aria-hidden />
    </div>
  );
}

function Photo({
  src,
  className = "",
  position = "center",
  style,
}: {
  src: string;
  className?: string;
  position?: string;
  style?: CSSProperties;
}) {
  return (
    <figure className={`gl-photo ${className}`} style={style}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" draggable={false} style={{ objectPosition: position }} />
    </figure>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" strokeLinejoin="round" />
    </svg>
  );
}

function WaveIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M3 13c2.2 0 2.2-4 4.5-4s2.3 6 4.5 6 2.3-8 4.5-8 2.2 6 4.5 6" strokeLinecap="round" />
    </svg>
  );
}

function HeartIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path
        d="M12 20.2s-7.6-4.5-7.6-10.1A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7.6 2.5c0 5.6-7.6 10.1-7.6 10.1Z"
        fill="currentColor"
      />
    </svg>
  );
}

function PulseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M3 12h4l2.2-6 3.6 12 2.4-6H21" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="m6 12.5 4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CrossIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M7 7l10 10M17 7 7 17" strokeLinecap="round" />
    </svg>
  );
}

/* Barras de una nota de voz: alturas fijas para que el dibujo no cambie entre renders. */
const VOICE = [
  6, 10, 16, 9, 22, 28, 18, 12, 24, 32, 20, 14, 8, 18, 26, 30, 22, 12, 16, 24, 28, 18, 10, 14, 20, 26,
  16, 9, 12, 20, 14, 8, 12, 6,
];

function VoiceNote() {
  return (
    <div className="gl-voice">
      <span className="gl-voice-play" aria-hidden>
        <svg viewBox="0 0 24 24">
          <path d="M8 5.5v13l10.5-6.5L8 5.5Z" fill="currentColor" />
        </svg>
      </span>
      <span className="gl-voice-wave" aria-hidden>
        {VOICE.map((h, i) => (
          <i key={i} style={{ height: h, animationDelay: `${i * 0.04}s` }} />
        ))}
      </span>
      <span className="gl-voice-time">0:42</span>
    </div>
  );
}

/* Hipnograma de una noche: [fase, inicio, largo] sobre 400 de ancho. */
type Stage = "a" | "r" | "l" | "p";
const NIGHT: [Stage, number, number][] = [
  ["l", 0, 22], ["p", 22, 34], ["l", 56, 16], ["r", 72, 14], ["l", 86, 24], ["p", 110, 28],
  ["l", 138, 18], ["r", 156, 18], ["a", 174, 5], ["l", 179, 30], ["p", 209, 18], ["l", 227, 26],
  ["r", 253, 22], ["l", 275, 28], ["a", 303, 6], ["l", 309, 22], ["r", 331, 28], ["l", 359, 24],
  ["a", 383, 7], ["l", 390, 10],
];
const STAGE_Y: Record<Stage, number> = { a: 2, r: 30, l: 58, p: 86 };
const STAGE_FILL: Record<Stage, string> = {
  a: "#f6b48a",
  r: "#ff7aa8",
  l: "#a9a2f0",
  p: "#7b5cff",
};

function Hypnogram() {
  return (
    <svg className="gl-chart" viewBox="0 0 400 112" aria-hidden>
      {NIGHT.map(([stage, x, w], i) => (
        <rect
          key={i}
          className="gl-bar-in"
          x={x}
          y={STAGE_Y[stage]}
          width={Math.max(w - 1.5, 2)}
          height={24}
          rx={6}
          fill={STAGE_FILL[stage]}
          style={{ animationDelay: `${0.35 + i * 0.03}s` }}
        />
      ))}
    </svg>
  );
}

function StressChart() {
  return (
    <svg className="gl-chart" viewBox="0 0 400 120" aria-hidden>
      <line className="gl-grid" x1="0" x2="400" y1="30" y2="30" />
      <line className="gl-grid" x1="0" x2="400" y1="60" y2="60" />
      <line className="gl-grid" x1="0" x2="400" y1="90" y2="90" />
      <path
        className="gl-draw gl-glow-stress"
        pathLength={1}
        stroke="#b8a9ff"
        d="M0 94 C 30 90 50 82 80 86 S 130 74 160 76 S 196 64 210 46 S 222 16 230 14 S 246 40 262 58 S 330 86 400 88"
      />
      <circle className="gl-peak" cx="230" cy="14" r="6" />
    </svg>
  );
}

function PulseChart() {
  return (
    <svg className="gl-chart" viewBox="0 0 400 120" aria-hidden>
      <line className="gl-grid" x1="0" x2="400" y1="30" y2="30" />
      <line className="gl-grid" x1="0" x2="400" y1="60" y2="60" />
      <line className="gl-grid" x1="0" x2="400" y1="90" y2="90" />
      <path
        className="gl-draw gl-glow-pulse"
        pathLength={1}
        stroke="#ff8aa5"
        d="M0 92 C 20 90 34 96 52 92 S 84 86 104 88 S 132 94 150 90 S 172 48 190 52 S 212 80 232 76 S 270 64 290 68 S 330 86 352 84 S 386 80 400 82"
      />
    </svg>
  );
}

function SizerArt() {
  const rings = [
    { x: 70, n: "7" },
    { x: 140, n: "8" },
    { x: 210, n: "9" },
    { x: 280, n: "10" },
  ];
  return (
    <svg className="gl-art" viewBox="0 0 360 220" aria-hidden>
      <defs>
        <linearGradient id="gl-sizer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ddd8f0" />
        </linearGradient>
      </defs>
      <rect x="28" y="150" width="304" height="20" rx="10" fill="#efecf8" />
      {rings.map((ring, i) => (
        <g key={ring.n} className="gl-pop" style={{ animationDelay: `${0.3 + i * 0.08}s` }}>
          <ellipse cx={ring.x} cy="112" rx="30" ry="44" fill="url(#gl-sizer)" stroke="#c9c4e6" strokeWidth="1.5" />
          <ellipse cx={ring.x} cy="112" rx="17" ry="30" fill="#f7f6fb" stroke="#d8d3ec" strokeWidth="1.2" />
          <text x={ring.x} y="198" textAnchor="middle" className="gl-art-label">
            {ring.n}
          </text>
        </g>
      ))}
    </svg>
  );
}

function ChargerArt() {
  return (
    <svg className="gl-art" viewBox="0 0 360 220" aria-hidden>
      <defs>
        <linearGradient id="gl-dock" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e7e4f2" />
        </linearGradient>
        <linearGradient id="gl-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2f3f5" />
          <stop offset="0.5" stopColor="#c9ced2" />
          <stop offset="1" stopColor="#9aa0a6" />
        </linearGradient>
        <radialGradient id="gl-led">
          <stop offset="0" stopColor="#8f7cff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#8f7cff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M248 170 C 290 170 300 196 340 196" fill="none" stroke="#d8d3ec" strokeWidth="5" strokeLinecap="round" />
      <ellipse cx="180" cy="176" rx="86" ry="18" fill="#e1ddef" />
      <rect x="94" y="140" width="172" height="36" rx="18" fill="url(#gl-dock)" stroke="#d8d3ec" strokeWidth="1.2" />
      <ellipse cx="180" cy="140" rx="70" ry="10" fill="#f7f6fb" stroke="#e4e0f1" />
      <g className="gl-pop" style={{ animationDelay: "0.35s" }}>
        <ellipse cx="180" cy="92" rx="36" ry="50" fill="url(#gl-ring)" />
        <ellipse cx="180" cy="92" rx="24" ry="38" fill="#1b1a22" />
        <rect x="176" y="70" width="8" height="12" rx="2" fill="#3a3946" />
      </g>
      <circle className="gl-led" cx="180" cy="158" r="14" fill="url(#gl-led)" />
      <circle cx="180" cy="158" r="3" fill="#8f7cff" />
    </svg>
  );
}

function BoxArt({ open = false }: { open?: boolean }) {
  return (
    <svg className="gl-art" viewBox="0 0 200 200" aria-hidden>
      <rect x="40" y="52" width="120" height="120" rx="14" fill="#ffffff" stroke="#d8d3ec" strokeWidth="1.5" />
      {open ? (
        <>
          <rect
            x="58"
            y="22"
            width="120"
            height="120"
            rx="14"
            fill="#f7f6fb"
            stroke="#d8d3ec"
            strokeWidth="1.5"
            transform="rotate(-12 118 82)"
          />
          <ellipse cx="100" cy="126" rx="18" ry="24" fill="#c9ced2" />
          <ellipse cx="100" cy="126" rx="11" ry="17" fill="#1b1a22" />
        </>
      ) : (
        <circle cx="100" cy="112" r="16" fill="none" stroke="#c9c4e6" strokeWidth="5" />
      )}
    </svg>
  );
}

/* ── 1 · Portada ────────────────────────────────────────── */

function Cover() {
  return (
    <section className="gl-slide gl-light gl-cover">
      <Wash variant="cover" />
      <div className="gl-cover-copy">
        <BrandLogo variant="wordmark" className="gl-cover-logo gl-in" />
        <div className="gl-in" style={d(1)}>
          <Kicker>Guía para creadores · 2026</Kicker>
        </div>
        <h1 className="gl-title gl-cover-title gl-in" style={d(2)}>
          Cuéntalo
          <br />
          como lo <b>viviste.</b>
        </h1>
        <p className="gl-lead gl-cover-lead gl-in" style={d(3)}>
          Cómo grabar tu historia con Mora Ring. Sin guion de comercial, con lo que de verdad te pasó.
        </p>
        <ol className="gl-cover-index gl-in" style={d(4)}>
          {["Hook", "Historia", "Unboxing", "Lifestyle", "Edición"].map((item, i) => (
            <li key={item}>
              <span>0{i + 1}</span>
              {item}
            </li>
          ))}
        </ol>
      </div>
      <div className="gl-cover-art">
        <Photo src="/lifestyle/pro-01.jpg" className="gl-cover-photo gl-in" position="50% 30%" style={d(1)} />
        <Photo src="/lifestyle/pro-home.jpg" className="gl-cover-ring gl-in" position="58% 52%" style={d(3)} />
        <span className="gl-chip gl-cover-chip-a gl-in" style={d(5)}>
          <MoonIcon />
          Sueño profundo · 1 h 30 m
        </span>
        <span className="gl-chip gl-cover-chip-b gl-in" style={d(6)}>
          <WaveIcon />
          Estrés · pico a las 3:12 p. m.
        </span>
      </div>
    </section>
  );
}

/* ── 2 · La idea ────────────────────────────────────────── */

const PRINCIPLES = [
  {
    title: "Real antes que perfecto.",
    body: "Con tu celular, tu luz y tu casa. Si se te traba una palabra, déjala. Eso es lo que la hace creíble.",
  },
  {
    title: "Tu voz, no un guion.",
    body: "Aquí tienes el orden. Las palabras las pones tú, como se lo contarías a una amiga.",
  },
  {
    title: "Un hallazgo, no una lista.",
    body: "No recites funciones. Cuenta una cosa que descubriste de ti y qué hiciste con eso.",
  },
];

function Idea() {
  return (
    <section className="gl-slide gl-light gl-idea">
      <Wash variant="corner" />
      <div className="gl-idea-head">
        <div className="gl-in">
          <Kicker>Antes de grabar</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          No es un comercial.
          <br />
          Es <b>lo que te pasó.</b>
        </h2>
      </div>
      <div className="gl-idea-voice gl-in" style={d(3)}>
        <VoiceNote />
        <p>Que suene así: como una nota de voz a tu mejor amiga.</p>
      </div>
      <div className="gl-principles">
        {PRINCIPLES.map((item, i) => (
          <article key={item.title} className="gl-principle gl-in" style={d(3 + i)}>
            <span className="gl-num">0{i + 1}</span>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </article>
        ))}
      </div>
      <p className="gl-idea-rule gl-in" style={d(7)}>
        Si suena a anuncio, vuélvelo a grabar.
      </p>
    </section>
  );
}

/* ── 3 · Mapa del video ─────────────────────────────────── */

const MOMENTS = [
  { n: "01", name: "Hook", from: 0, to: 3, body: "Un dolor real y algo que tu Mora Ring te mostró." },
  { n: "02", name: "Historia", from: 3, to: 20, body: "Cómo lo descubriste y qué hiciste con eso." },
  { n: "03", name: "Unboxing", from: 20, to: 32, body: "El tallador, tu Mora Ring y el cargador." },
  { n: "04", name: "Lifestyle", from: 32, to: 45, body: "Tu Mora Ring con un outfit cool, listo para salir." },
];
const TOTAL = 45;

function VideoMap() {
  return (
    <section className="gl-slide gl-light gl-map">
      <Wash variant="soft" />
      <div className="gl-map-head">
        <div>
          <div className="gl-in">
            <Kicker>El video completo</Kicker>
          </div>
          <h2 className="gl-title gl-in" style={d(1)}>
            Un video, <b>cuatro momentos.</b>
          </h2>
        </div>
        <p className="gl-lead gl-in" style={d(2)}>
          Entre 30 y 45 segundos. Este orden es el que mejor engancha y el que más se ve completo.
        </p>
      </div>

      <div className="gl-timeline gl-in" style={d(3)}>
        <div className="gl-track">
          {MOMENTS.map((m, i) => (
            <span
              key={m.n}
              className={`gl-seg gl-seg-${i}`}
              style={{ left: `${(m.from / TOTAL) * 100}%`, width: `${((m.to - m.from) / TOTAL) * 100}%` }}
            />
          ))}
        </div>
        <div className="gl-ticks">
          {[0, 3, 20, 32, 45].map((t) => (
            <span key={t} style={{ left: `${(t / TOTAL) * 100}%` }}>
              {t} s
            </span>
          ))}
        </div>
      </div>

      <div className="gl-moments">
        {MOMENTS.map((m, i) => (
          <article key={m.n} className={`gl-moment gl-in gl-moment-${i}`} style={d(4 + i)}>
            <span className="gl-moment-n">{m.n}</span>
            <h3>{m.name}</h3>
            <p className="gl-moment-time">
              {m.from} a {m.to} s
            </p>
            <p>{m.body}</p>
          </article>
        ))}
      </div>

      <div className="gl-edit-span gl-in" style={d(8)}>
        <span className="gl-moment-n">05</span>
        <b>Edición</b>
        <i aria-hidden />
        <span>En todo el video: cortes cada 2 a 3 segundos, subtítulos siempre.</span>
      </div>
    </section>
  );
}

/* ── 4 · Hook ───────────────────────────────────────────── */

function Hook() {
  return (
    <section className="gl-slide gl-light gl-hook">
      <Wash variant="corner" />
      <span className="gl-hook-three" aria-hidden>
        3
      </span>
      <div className="gl-hook-copy">
        <div className="gl-in">
          <Kicker n="01">Hook</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Tienes <b>3 segundos.</b>
        </h2>
        <p className="gl-lead gl-in" style={d(2)}>
          Arranca con un dolor real. Engancha con algo que tu Mora Ring te mostró y no esperabas.
        </p>
        <div className="gl-formula">
          <div className="gl-formula-box gl-in" style={d(3)}>
            <small>Un dolor que se siente</small>
            <p>No duermo bien. Vivo estresada. Siento que algo no está bien.</p>
          </div>
          <span className="gl-formula-op gl-in" style={d(3)}>
            +
          </span>
          <div className="gl-formula-box gl-in" style={d(4)}>
            <small>Un dato que no esperabas</small>
            <p>Tus fases del sueño, un pico de estrés, tu pulso en reposo.</p>
          </div>
          <span className="gl-formula-op gl-in" style={d(5)}>
            =
          </span>
          <div className="gl-formula-box gl-formula-out gl-in" style={d(5)}>
            <small>Curiosidad</small>
            <p>Que se queden a ver qué pasó.</p>
          </div>
        </div>
        <ul className="gl-hook-rules gl-in" style={d(6)}>
          <li>Sin «hola, ¿cómo están?»</li>
          <li>Sin logo al inicio</li>
          <li>Texto en pantalla desde el primer cuadro</li>
        </ul>
      </div>

      <div className="gl-hook-phone gl-in" style={d(2)}>
        <Phone>
          <Photo src="/lifestyle/ultra-01.jpg" className="gl-fill" position="50% 22%" />
          <div className="gl-reel-veil" />
          <div className="gl-reel-bars">
            <i className="on" />
            <i />
            <i />
          </div>
          <div className="gl-reel-caption">
            <span>Dormía 8 horas</span>
            <span>y me levantaba cansada.</span>
            <em>hasta que vi esto</em>
          </div>
          <div className="gl-reel-card">
            <p>
              <MoonIcon />
              Sueño profundo
            </p>
            <b>
              38 <small>min</small>
            </b>
            <span className="gl-reel-meter">
              <i style={{ width: "22%" }} />
            </span>
          </div>
        </Phone>
        <span className="gl-note gl-note-a">
          <i />
          Dolor real
        </span>
        <span className="gl-note gl-note-b">
          <i />
          El dato de tu app
        </span>
        <span className="gl-time-chip">0:00 – 0:03</span>
      </div>
    </section>
  );
}

/* ── 5 · Banco de hooks ─────────────────────────────────── */

type HookTopic = "sleep" | "stress" | "pulse" | "feel";
const TOPIC: Record<HookTopic, { label: string; icon: ReactNode }> = {
  sleep: { label: "Sueño", icon: <MoonIcon /> },
  stress: { label: "Estrés", icon: <WaveIcon /> },
  pulse: { label: "Pulso", icon: <PulseIcon /> },
  feel: { label: "Sensación", icon: <EyeIcon /> },
};

const HOOKS: { topic: HookTopic; line: string; screen: string }[] = [
  {
    topic: "sleep",
    line: "Dormía ocho horas y me levantaba cansada. Esto fue lo que encontré.",
    screen: "Tu cara recién levantada. Corte a tu noche en la app.",
  },
  {
    topic: "stress",
    line: "Todos los días a las 3 de la tarde me pasaba algo. Mi Mora Ring lo vio antes que yo.",
    screen: "La curva del día, con el pico marcado.",
  },
  {
    topic: "pulse",
    line: "Mi corazón no bajaba ni cuando estaba quieta. No tenía idea.",
    screen: "Tu pulso en reposo, de cerca.",
  },
  {
    topic: "feel",
    line: "¿Te pasa que sientes que algo no está bien, pero no sabes qué es?",
    screen: "Mirada a cámara, plano cerrado, sin música todavía.",
  },
  {
    topic: "sleep",
    line: "Pensé que dormía bien. Mira cuánto sueño profundo tuve anoche.",
    screen: "Giras el celular hacia la cámara.",
  },
  {
    topic: "stress",
    line: "Dejé el café de las 5. Mira lo que pasó con mi noche.",
    screen: "La taza en la mano. Corte a dos noches lado a lado.",
  },
];

function HookBank() {
  return (
    <section className="gl-slide gl-light gl-bank">
      <Wash variant="soft" />
      <div className="gl-bank-head">
        <div>
          <div className="gl-in">
            <Kicker n="01">Hook</Kicker>
          </div>
          <h2 className="gl-title gl-in" style={d(1)}>
            Ideas para <b>arrancar.</b>
          </h2>
        </div>
        <p className="gl-lead gl-in" style={d(2)}>
          Tómalas como punto de partida. Cambia la hora, el hábito, las palabras. Si no te pasó, no lo digas.
        </p>
      </div>
      <div className="gl-bank-grid">
        {HOOKS.map((hook, i) => (
          <article key={hook.line} className={`gl-hook-card gl-topic-${hook.topic} gl-in`} style={d(3 + i * 0.6)}>
            <span className="gl-topic">
              {TOPIC[hook.topic].icon}
              {TOPIC[hook.topic].label}
            </span>
            <p className="gl-hook-line">«{hook.line}»</p>
            <p className="gl-hook-screen">
              <small>En pantalla</small>
              {hook.screen}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ── 6 · Historia ───────────────────────────────────────── */

const ARC = [
  {
    name: "Antes",
    body: "Cómo te sentías. Una escena concreta: la alarma, la tarde pesada, la noche dando vueltas.",
  },
  {
    name: "El hallazgo",
    body: "Lo que viste en la app. Un número, una curva, algo que se repetía varios días.",
  },
  {
    name: "El cambio",
    body: "Una cosa que hiciste distinto. Pequeña y real: el celular lejos a las 10, caminar, respirar antes de una reunión.",
  },
  {
    name: "Hoy",
    body: "Cómo te sientes ahora y qué sigues mirando en tu Mora Ring.",
  },
];

function Story() {
  return (
    <section className="gl-slide gl-light gl-story">
      <Wash variant="corner" />
      <div className="gl-story-copy">
        <div className="gl-in">
          <Kicker n="02">Historia</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Cómo lo <b>descubriste</b>
          <br />y qué hiciste con eso.
        </h2>
        <ol className="gl-arc-list">
          {ARC.map((step, i) => (
            <li key={step.name} className="gl-in" style={d(2 + i)}>
              <span className="gl-arc-dot" />
              <h3>{step.name}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
      <div className="gl-story-art">
        <Photo src="/descargas/sueno.jpg" className="gl-story-shot gl-in" position="50% 50%" style={d(2)} />
        <blockquote className="gl-script gl-in" style={d(5)}>
          <small>Así puede sonar</small>
          <p>
            Llevaba meses levantándome cansada. A la semana con mi Mora Ring vi que casi no tenía sueño profundo.
            Empecé a dejar el celular a las 10. No es magia, pero hoy me levanto distinta.
          </p>
        </blockquote>
      </div>
    </section>
  );
}

/* ── 7 · Datos ──────────────────────────────────────────── */

function Data() {
  return (
    <section className="gl-slide gl-dark gl-data">
      <div className="gl-data-glow" aria-hidden />
      <div className="gl-data-head">
        <div>
          <div className="gl-in">
            <Kicker n="02">Historia</Kicker>
          </div>
          <h2 className="gl-title gl-in" style={d(1)}>
            Tu Mora Ring <b>lo vio primero.</b>
          </h2>
        </div>
        <p className="gl-lead gl-in" style={d(2)}>
          Usa tus datos como prueba, no como discurso. Un dato bien mostrado convence más que cinco.
        </p>
      </div>

      <div className="gl-data-cards">
        <article className="gl-hero gl-hero-night gl-in" style={d(3)}>
          <p className="gl-hero-kicker">
            <MoonIcon />
            Noche
          </p>
          <p className="gl-hero-big">
            7 h 17 m <span>dormiste</span>
          </p>
          <Hypnogram />
          <dl className="gl-legend">
            <div>
              <dt>
                <i style={{ background: STAGE_FILL.p }} />
                Profundo
              </dt>
              <dd>1 h 30 m</dd>
            </div>
            <div>
              <dt>
                <i style={{ background: STAGE_FILL.r }} />
                REM
              </dt>
              <dd>1 h 37 m</dd>
            </div>
            <div>
              <dt>
                <i style={{ background: STAGE_FILL.l }} />
                Ligero
              </dt>
              <dd>4 h 10 m</dd>
            </div>
            <div>
              <dt>
                <i style={{ background: STAGE_FILL.a }} />
                Despierta
              </dt>
              <dd>26 m</dd>
            </div>
          </dl>
        </article>

        <article className="gl-hero gl-hero-stress gl-in" style={d(4)}>
          <p className="gl-hero-kicker">
            <WaveIcon />
            Estrés
          </p>
          <p className="gl-hero-big">
            3:12 <span>p. m. · tu pico del día</span>
          </p>
          <StressChart />
          <div className="gl-axis">
            <span>6 a. m.</span>
            <span>12 m.</span>
            <span>3 p. m.</span>
            <span>10 p. m.</span>
          </div>
        </article>

        <article className="gl-hero gl-hero-pulse gl-in" style={d(5)}>
          <p className="gl-hero-kicker">
            <PulseIcon />
            Pulso
          </p>
          <p className="gl-hero-big">
            58 <span>lpm en reposo</span>
          </p>
          <PulseChart />
          <div className="gl-axis">
            <span>Mín 58</span>
            <span>Media 67</span>
            <span>Máx 94</span>
          </div>
        </article>
      </div>

      <div className="gl-data-foot gl-in" style={d(6)}>
        <p className="gl-data-tip">
          <b>Cómo mostrarlo:</b> graba la pantalla del celular, no le tomes foto. Haz zoom al dato y déjalo quieto
          2 segundos.
        </p>
        <ul className="gl-data-more">
          <li>Movimiento</li>
          <li>Temperatura de la piel</li>
          <li>Oxígeno</li>
          <li>Ciclo</li>
        </ul>
      </div>
    </section>
  );
}

/* ── 8 · Unboxing ───────────────────────────────────────── */

function Unboxing() {
  return (
    <section className="gl-slide gl-light gl-unbox">
      <Wash variant="soft" />
      <div className="gl-unbox-head">
        <div>
          <div className="gl-in">
            <Kicker n="03">Unboxing</Kicker>
          </div>
          <h2 className="gl-title gl-in" style={d(1)}>
            Lo que <b>llega a tu puerta.</b>
          </h2>
        </div>
        <p className="gl-lead gl-in" style={d(2)}>
          Tres cosas. Muéstralas en este orden y deja que cada una se vea bien.
        </p>
      </div>
      <div className="gl-unbox-row">
        <article className="gl-item gl-in" style={d(3)}>
          <div className="gl-item-art">
            <SizerArt />
          </div>
          <span className="gl-item-n">1</span>
          <h3>El tallador</h3>
          <p>Primero la talla. Pruébalo en el dedo donde vas a usar tu Mora Ring y di cuál te quedó.</p>
        </article>
        <article className="gl-item gl-in" style={d(4)}>
          <div className="gl-item-art gl-item-photo">
            <Photo src="/lifestyle/ultra-home.jpg" className="gl-fill" position="44% 56%" />
          </div>
          <span className="gl-item-n">2</span>
          <h3>Tu Mora Ring</h3>
          <p>Sácalo despacio. Gíralo frente a la luz: que se vea el acabado por fuera y los sensores por dentro.</p>
        </article>
        <article className="gl-item gl-in" style={d(5)}>
          <div className="gl-item-art">
            <ChargerArt />
          </div>
          <span className="gl-item-n">3</span>
          <h3>El cargador</h3>
          <p>
            Muestra cómo encaja y cómo carga. Cuenta cuánto te dura: hasta {products.aero.battery} el Pro,{" "}
            {products.titan.battery} el Ultra.
          </p>
        </article>
      </div>
      <p className="gl-unbox-note gl-in" style={d(6)}>
        Luz de ventana, mesa despejada, uñas listas. Aquí la protagonista es tu mano.
      </p>
    </section>
  );
}

/* ── 9 · Unboxing en tomas ──────────────────────────────── */

const SHOTS: { kind: string; secs: number; text: string; art: ReactNode }[] = [
  { kind: "Cenital", secs: 2, text: "La caja cerrada sobre la mesa. Tu mano entra a cuadro.", art: <BoxArt /> },
  { kind: "Detalle", secs: 2, text: "Abres. Sin tijeras a la vista, sin cortar el ritmo.", art: <BoxArt open /> },
  {
    kind: "Medio",
    secs: 3,
    text: "El tallador en tu dedo: «soy talla 8».",
    art: <Photo src="/videos/medir-talla.jpg" className="gl-fill" position="40% 30%" />,
  },
  {
    kind: "Macro",
    secs: 2,
    text: "Tu Mora Ring en la palma. Giro lento a la luz.",
    art: <Photo src="/lifestyle/pro-home.jpg" className="gl-fill" position="56% 50%" />,
  },
  {
    kind: "Detalle",
    secs: 2,
    text: "Lo dejas en el cargador. Se prende la luz.",
    art: <ChargerArt />,
  },
  {
    kind: "Medio",
    secs: 2,
    text: "Te lo pones por primera vez.",
    art: <Photo src="/lifestyle/pro-02.jpg" className="gl-fill" position="78% 70%" />,
  },
];

function Shots() {
  const total = SHOTS.reduce((sum, shot) => sum + shot.secs, 0);
  return (
    <section className="gl-slide gl-light gl-shots">
      <Wash variant="corner" />
      <div className="gl-shots-head">
        <div className="gl-in">
          <Kicker n="03">Unboxing</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Seis tomas. <b>Unos {total} segundos.</b>
        </h2>
      </div>
      <ol className="gl-board">
        {SHOTS.map((shot, i) => (
          <li key={shot.text} className="gl-in" style={d(2 + i * 0.7)}>
            <div className="gl-frame-shot">
              {shot.art}
              <span className="gl-thirds" aria-hidden />
              <span className="gl-shot-n">{i + 1}</span>
              <span className="gl-shot-meta">
                {shot.kind} · {shot.secs} s
              </span>
            </div>
            <p>{shot.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ── 10 · Lifestyle ─────────────────────────────────────── */

const MOMENTS_OUT = [
  "El último vistazo al espejo antes de salir.",
  "La mano en el café, en el volante, en el pelo.",
  "Del gym a la oficina con el mismo anillo.",
  "De noche: otro outfit, la misma mano.",
];

function Lifestyle() {
  return (
    <section className="gl-slide gl-light gl-life">
      <Wash variant="soft" />
      <div className="gl-life-copy">
        <div className="gl-in">
          <Kicker n="04">Lifestyle</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Listo <b>para salir.</b>
        </h2>
        <p className="gl-lead gl-in" style={d(2)}>
          Tu Mora Ring con tu ropa, tu plan y tu día. Que se vea sin que tengas que señalarlo.
        </p>
        <ol className="gl-life-list">
          {MOMENTS_OUT.map((item, i) => (
            <li key={item} className="gl-in" style={d(3 + i)}>
              <span>0{i + 1}</span>
              {item}
            </li>
          ))}
        </ol>
      </div>
      <div className="gl-life-art">
        <Photo src="/lifestyle/pro-02.jpg" className="gl-life-a gl-in" position="50% 40%" style={d(1)} />
        <Photo src="/lifestyle/ultra-03.jpg" className="gl-life-b gl-in" position="50% 30%" style={d(2)} />
        <Photo src="/lifestyle/ultra-gold.jpg" className="gl-life-c gl-in" position="50% 50%" style={d(4)} />
        <span className="gl-chip gl-life-chip-a gl-in" style={d(5)}>
          Mora Pro · Cerámica
        </span>
        <span className="gl-chip gl-life-chip-b gl-in" style={d(6)}>
          Mora Ultra · Titanio
        </span>
      </div>
    </section>
  );
}

/* ── 11 · Acabados y outfit ─────────────────────────────── */

const PAIRING: Record<ModelId, Partial<Record<FinishId, string>>> = {
  aero: {
    lilac: "Lilas, rosa palo, crema y denim claro.",
    white: "Total white, lino, beige y dorado suave.",
    black: "Contraste con blanco, o un all black.",
  },
  titan: {
    silver: "Grises, azul marino, plata y denim.",
    black: "Streetwear, cuero, planes de noche.",
    gold: "Tierra, camel y blanco roto.",
  },
};

function FinishPanel({ model, photo, delay }: { model: ModelId; photo: string; delay: number }) {
  const product = products[model];
  return (
    <article className="gl-finish-panel gl-in" style={d(delay)}>
      <header>
        <Photo src={photo} className="gl-finish-photo" position="50% 52%" />
        <div>
          <p className="gl-finish-line">{product.line}</p>
          <h3>Mora {product.name}</h3>
          <p className="gl-finish-promise">{product.promise}</p>
        </div>
      </header>
      <ul>
        {product.finishes.map((id) => {
          const finish = resolveFinish(model, id);
          return (
            <li key={id}>
              <span className="gl-swatch" style={{ background: finish.swatch }} />
              <b>{finish.title}</b>
              <span>{PAIRING[model][id]}</span>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

function Finishes() {
  return (
    <section className="gl-slide gl-light gl-finishes">
      <Wash variant="corner" />
      <div className="gl-finishes-head">
        <div className="gl-in">
          <Kicker n="04">Lifestyle</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Combina el acabado <b>con tu look.</b>
        </h2>
      </div>
      <div className="gl-finish-row">
        <FinishPanel model="aero" photo="/lifestyle/pro-home.jpg" delay={2} />
        <FinishPanel model="titan" photo="/lifestyle/ultra-home.jpg" delay={3} />
      </div>
      <p className="gl-finishes-note gl-in" style={d(5)}>
        Nada de filtros que cambien el color del anillo. Que se vea como es.
      </p>
    </section>
  );
}

/* ── 12 · Edición ───────────────────────────────────────── */

const SPECS = [
  { k: "Formato", v: "Vertical 9:16 · 1080 × 1920" },
  { k: "Duración", v: "30 a 45 segundos" },
  { k: "Ritmo", v: "Un corte cada 2 a 3 s. Más rápido en el hook." },
  { k: "Subtítulos", v: "Siempre. Grandes, legibles, sin errores." },
  { k: "Audio", v: "Tu voz primero. Música suave por debajo." },
  { k: "Luz", v: "Natural y de frente. Nada de contraluz." },
  { k: "Primer cuadro", v: "Ya con texto. Sin negro, sin logo." },
  { k: "Color", v: "Sin filtros fuertes. Piel y anillo reales." },
];

/* Duración de cada toma en segundos: rápido en el hook, respira en la historia. */
const CUTS = [1, 1, 1, 2.5, 3, 2.5, 3, 2.5, 2.5, 2, 2, 3, 2, 2, 2, 2, 3, 2.5, 3, 2.5];

function Editing() {
  const total = CUTS.reduce((sum, c) => sum + c, 0);
  return (
    <section className="gl-slide gl-light gl-edit">
      <Wash variant="soft" />
      <div className="gl-edit-copy">
        <div className="gl-in">
          <Kicker n="05">Edición</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Dinámica, natural, <b>atractiva.</b>
        </h2>
        <dl className="gl-specs">
          {SPECS.map((spec, i) => (
            <div key={spec.k} className="gl-in" style={d(2 + i * 0.4)}>
              <dt>{spec.k}</dt>
              <dd>{spec.v}</dd>
            </div>
          ))}
        </dl>
        <div className="gl-cuts gl-in" style={d(6)}>
          <p>Así se ve un buen ritmo</p>
          <div className="gl-cuts-bar">
            {CUTS.map((c, i) => (
              <i
                key={i}
                style={{ flexGrow: c, animationDelay: `${0.9 + i * 0.03}s` }}
                className={i < 3 ? "fast" : ""}
              />
            ))}
          </div>
          <div className="gl-cuts-axis">
            <span>0 s</span>
            <span>Hook</span>
            <span>{Math.round(total)} s</span>
          </div>
        </div>
      </div>
      <div className="gl-edit-phone gl-in" style={d(3)}>
        <Phone>
          <Photo src="/lifestyle/ultra-02.jpg" className="gl-fill" position="40% 30%" />
          <div className="gl-safe">
            <span className="gl-safe-top">Zona de la app</span>
            <span className="gl-safe-side">Íconos</span>
            <span className="gl-safe-bottom">Descripción y botones</span>
            <span className="gl-safe-ok">Tu texto va aquí</span>
          </div>
        </Phone>
        <p className="gl-edit-caption">Deja libres los bordes: ahí van los botones de la app.</p>
      </div>
    </section>
  );
}

/* ── 13 · Sí y no ───────────────────────────────────────── */

const DOS = [
  "Empezar en medio de la acción.",
  "Hablar a cámara como en una nota de voz.",
  "Mostrar tus datos reales, de tu app.",
  "Contar lo que te costó, no solo lo bueno.",
  `Etiquetar a @${BRAND.contact.instagramHandle}.`,
];

const DONTS = [
  "«Hola chicos, hoy les traigo…»",
  "Leer un guion o sonar a anuncio.",
  "Usar capturas de otra persona o inventar datos.",
  "Música a todo volumen encima de tu voz.",
  "Hablar mal de otras marcas.",
];

function DosDonts() {
  return (
    <section className="gl-slide gl-light gl-dos">
      <Wash variant="corner" />
      <div className="gl-in">
        <Kicker>Lo que sí y lo que no</Kicker>
      </div>
      <h2 className="gl-title gl-in" style={d(1)}>
        Auténtico, <b>y con cuidado.</b>
      </h2>
      <div className="gl-dos-row">
        <article className="gl-dos-card gl-dos-yes gl-in" style={d(2)}>
          <h3>Sí</h3>
          <ul>
            {DOS.map((item) => (
              <li key={item}>
                <CheckIcon />
                {item}
              </li>
            ))}
          </ul>
        </article>
        <article className="gl-dos-card gl-dos-no gl-in" style={d(3)}>
          <h3>No</h3>
          <ul>
            {DONTS.map((item) => (
              <li key={item}>
                <CrossIcon />
                {item}
              </li>
            ))}
          </ul>
        </article>
      </div>
      <div className="gl-care gl-in" style={d(4)}>
        <b>Mora Ring es bienestar, no un dispositivo médico.</b>
        <span>
          Di «me mostró», «empecé a notar». Nunca «me diagnosticó», «me curó» o «reemplaza a mi médico».
        </span>
      </div>
    </section>
  );
}

/* ── 14 · Checklist ─────────────────────────────────────── */

const CHECKS = [
  "El hook se entiende sin sonido.",
  "Tu Mora Ring aparece antes del segundo 5.",
  "Hay un dato real de tu app en pantalla.",
  "Se ven el tallador, el anillo y el cargador.",
  "Hay una toma lifestyle con tu outfit.",
  "Subtítulos completos y sin errores.",
  "Ninguna promesa médica.",
  "Vertical, máxima calidad, sin marca de agua de otra app.",
];

const CHECK_KEY = "mora-guidelines-checks";

function readChecks(): boolean[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(CHECK_KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) return CHECKS.map((_, i) => raw[i] === true);
  } catch {}
  return CHECKS.map(() => false);
}

function Checklist() {
  const [done, setDone] = useState<boolean[]>(readChecks);
  const count = done.filter(Boolean).length;
  const ready = count === CHECKS.length;
  const circumference = 2 * Math.PI * 92;

  function toggle(i: number) {
    setDone((current) => {
      const next = current.map((value, j) => (j === i ? !value : value));
      window.localStorage.setItem(CHECK_KEY, JSON.stringify(next));
      return next;
    });
  }

  return (
    <section className="gl-slide gl-light gl-check">
      <Wash variant="soft" />
      <div className="gl-check-side">
        <div className="gl-in">
          <Kicker>Antes de enviar</Kicker>
        </div>
        <h2 className="gl-title gl-in" style={d(1)}>
          Revisa <b>esto.</b>
        </h2>
        <div className="gl-gauge gl-in" style={d(2)}>
          <svg viewBox="0 0 220 220" aria-hidden>
            <circle cx="110" cy="110" r="92" className="gl-gauge-track" />
            <circle
              cx="110"
              cy="110"
              r="92"
              className="gl-gauge-fill"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - count / CHECKS.length)}
            />
          </svg>
          <div className="gl-gauge-num">
            <b>{count}</b>
            <span>de {CHECKS.length}</span>
          </div>
        </div>
        <p className={`gl-check-status gl-in ${ready ? "is-ready" : ""}`} style={d(3)}>
          {ready ? "Listo para enviar." : `Te faltan ${CHECKS.length - count}.`}
        </p>
      </div>
      <ul className="gl-check-list">
        {CHECKS.map((item, i) => (
          <li key={item} className="gl-in" style={d(2 + i * 0.4)}>
            <button type="button" aria-pressed={done[i]} onClick={() => toggle(i)}>
              <span className="gl-box">
                <CheckIcon />
              </span>
              {item}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── 15 · Cierre ────────────────────────────────────────── */

function Closing() {
  return (
    <section className="gl-slide gl-light gl-close">
      <Wash variant="corner" />
      <Photo src="/lifestyle/ultra-01.jpg" className="gl-close-photo" position="50% 26%" />
      <div className="gl-close-copy">
        <div className="gl-in">
          <Kicker>Una última cosa</Kicker>
        </div>
        <h2 className="gl-title gl-close-title gl-in" style={d(1)}>
          Sé <b>tú.</b>
        </h2>
        <p className="gl-lead gl-in" style={d(2)}>
          Queremos tu historia, no un comercial.
        </p>
        <p className="gl-close-body gl-in" style={d(3)}>
          Si te da pena grabarlo, cuéntaselo primero a alguien. Después grábalo igual.
        </p>
        <div className="gl-close-sign gl-in" style={d(4)}>
          <span className="gl-heart">
            <HeartIcon />
          </span>
          <div>
            <b>@{BRAND.contact.instagramHandle}</b>
            <span>{BRAND.contact.email}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

export const SLIDES: SlideDef[] = [
  { id: "portada", label: "Portada", tone: "light", Render: Cover },
  { id: "idea", label: "La idea", tone: "light", Render: Idea },
  { id: "mapa", label: "El video", tone: "light", Render: VideoMap },
  { id: "hook", label: "Hook", tone: "light", Render: Hook },
  { id: "hooks", label: "Ideas de hook", tone: "light", Render: HookBank },
  { id: "historia", label: "Historia", tone: "light", Render: Story },
  { id: "datos", label: "Tus datos", tone: "dark", Render: Data },
  { id: "unboxing", label: "Unboxing", tone: "light", Render: Unboxing },
  { id: "tomas", label: "Tomas", tone: "light", Render: Shots },
  { id: "lifestyle", label: "Lifestyle", tone: "light", Render: Lifestyle },
  { id: "acabados", label: "Acabados", tone: "light", Render: Finishes },
  { id: "edicion", label: "Edición", tone: "light", Render: Editing },
  { id: "si-no", label: "Sí y no", tone: "light", Render: DosDonts },
  { id: "checklist", label: "Checklist", tone: "light", Render: Checklist },
  { id: "cierre", label: "Sé tú", tone: "light", Render: Closing },
];
