"use client";

import { useEffect, useRef, useState } from "react";
import { BULB_COLORS, BULB_GLASS, garland } from "./garland";

/** Luces de cable colgando. Se miden contra el ancho real para que los bombillos no se deformen. */
export function GiftGarland() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const small = width < 700;
  const layers = [
    { key: "back", scale: small ? 0.6 : 0.8, ...garland({ width, top: -14, sag: small ? 36 : 46, swags: small ? 3 : 6, perSwag: 7, colorOffset: 3 }) },
    { key: "front", scale: small ? 0.9 : 1.15, ...garland({ width, top: 4, sag: small ? 56 : 70, swags: small ? 2 : 4, perSwag: 8 }) },
  ];

  return (
    <div ref={ref} className="gift-garland" aria-hidden>
      {width > 0 ? (
        <svg width={width} height={160}>
          {/* Halo en degradado: un desenfoque real por bombillo tumba los fotogramas en el celular. */}
          <defs>
            {BULB_COLORS.map((color, i) => (
              <radialGradient key={color} id={`gift-glow-${i}`}>
                <stop offset="0" stopColor={color} stopOpacity={0.55} />
                <stop offset="1" stopColor={color} stopOpacity={0} />
              </radialGradient>
            ))}
          </defs>
          {layers.map((layer) => (
            <g key={layer.key} className={`gift-garland-${layer.key}`}>
              <path d={layer.path} fill="none" stroke="#3f6b5c" strokeWidth={2} />
              {layer.bulbs.map((bulb, i) => (
                <g key={i} transform={`translate(${bulb.x} ${bulb.y}) rotate(${bulb.angle}) scale(${layer.scale})`}>
                  <g className="gift-bulb" style={{ color: bulb.color, animationDelay: `${-((i * 7) % 11) / 4}s` }}>
                    <circle cy={18} r={34} fill={`url(#gift-glow-${BULB_COLORS.indexOf(bulb.color)})`} />
                    <path d={BULB_GLASS} fill="currentColor" />
                    <ellipse cx={-3} cy={15} rx={2} ry={4.5} fill="#fff" opacity={0.75} />
                  </g>
                  <rect x={-4.5} y={-1} width={9} height={9} rx={1.5} fill="#c9a45c" />
                </g>
              ))}
            </g>
          ))}
        </svg>
      ) : null}
    </div>
  );
}
