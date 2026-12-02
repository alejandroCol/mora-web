"use client";

import {
  Component,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { Canvas } from "@react-three/fiber";
import { gaException } from "@/insights/ga";
import type { FinishId, ModelId } from "@/lib/catalog";
import { DETAIL_CAMERA } from "./pose";
import { RingIntro } from "./RingIntro";

let webgl: boolean | null = null;

/**
 * R3F crea el contexto dentro de un `async` sin `catch`: sin WebGL el error no llega a ninguna guarda y
 * el lienzo queda en blanco. Por eso se pregunta antes de montar.
 */
function hasWebGL() {
  if (webgl == null) {
    try {
      const probe = document.createElement("canvas");
      webgl = Boolean(probe.getContext("webgl2") ?? probe.getContext("webgl"));
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

const noSubscribe = () => () => {};

/**
 * Sin el modelo o el HDR, la escena lanza dentro del lienzo. Sin esta guarda el error sube a
 * `app/error.tsx` y tumba la portada o la ficha entera; con ella solo falta el anillo.
 */
class RingGuard extends Component<
  { children: ReactNode; onFail?: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("[ring 3d]", error);
    gaException("ring3d", error);
    this.props.onFail?.();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const ConfigureScene = dynamic(
  () => import("./ConfigureScene").then((mod) => mod.ConfigureScene),
  { ssr: false },
);
const RingScene = dynamic(
  () => import("./RingScene").then((mod) => mod.RingScene),
  { ssr: false },
);

type RingCanvasProps = {
  finishId?: FinishId;
  original?: boolean;
  className?: string;
  paused?: boolean;
  scale?: number;
  intro?: boolean;
  configure?: boolean;
  floatOnly?: boolean;
  modelId?: ModelId;
  /** El 3D no pudo dibujarse; quien lo muestra decide qué poner en su lugar. */
  onFail?: () => void;
};

export function RingCanvas({
  finishId,
  original = false,
  className = "",
  paused = false,
  scale,
  intro = false,
  configure = false,
  floatOnly = false,
  modelId,
  onFail,
}: RingCanvasProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const canDraw = useSyncExternalStore(noSubscribe, hasWebGL, () => true);

  useEffect(() => {
    if (canDraw) return;
    gaException("ring3d", new Error("sin WebGL"));
    onFail?.();
  }, [canDraw, onFail]);

  // Fuera de pantalla el anillo no se dibuja: deja la GPU libre para el scroll.
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const seen = new IntersectionObserver(
      ([entry]) => setOnScreen(entry.isIntersecting),
      { rootMargin: "120px 0px" },
    );
    seen.observe(node);
    return () => seen.disconnect();
  }, []);

  if (!canDraw) return <div ref={frame} className={`relative ${className}`} />;

  return (
    <div ref={frame} className={`relative ${className}`}>
      <RingGuard onFail={onFail}>
        <Canvas
          frameloop={onScreen ? "always" : "never"}
          camera={floatOnly ? DETAIL_CAMERA : { position: [0, 0.12, 3.55], fov: 28 }}
          dpr={[1, 1.8]}
          gl={{ antialias: true, alpha: true }}
          style={{ background: "transparent" }}
        >
          <Suspense fallback={null}>
            {intro ? (
              <RingIntro scale={scale ?? 0.756} />
            ) : configure && finishId ? (
              <ConfigureScene
                finishId={finishId}
                modelId={modelId}
                scale={scale ?? 0.9}
                floatOnly={floatOnly}
              />
            ) : (
              <RingScene
                finishId={finishId}
                original={original}
                paused={paused}
                scale={scale}
              />
            )}
          </Suspense>
        </Canvas>
      </RingGuard>
    </div>
  );
}
