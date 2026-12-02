"use client";

import { Suspense, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { products, type FinishId, type ModelId } from "@/lib/catalog";
import { ConfigureScene } from "./ConfigureScene";
import { DETAIL_CAMERA, DETAIL_STILL } from "./pose";

type Job = { name: string; modelId: ModelId; finishId: FinishId; layer: "ring" | "shadow" };

const JOBS: Job[] = [
  ...(["aero", "titan"] as const).flatMap((modelId) =>
    products[modelId].finishes.map((finishId) => ({
      name: `${modelId}-${finishId}`,
      modelId,
      finishId,
      layer: "ring" as const,
    })),
  ),
  // La sombra no depende del acabado: una sola para los dos modelos (misma malla y escala).
  { name: "shadow", modelId: "aero", finishId: "white", layer: "shadow" },
];

/** Espera a que la luz y las texturas asienten y toma el cuadro. */
function Shot({ onShot }: { onShot: (png: Blob) => void }) {
  const gl = useThree((state) => state.gl);
  const frames = useRef(0);
  const taken = useRef(false);

  useFrame(() => {
    frames.current += 1;
    if (taken.current || frames.current < 45) return;
    taken.current = true;
    gl.domElement.toBlob((blob) => {
      if (blob) onShot(blob);
    }, "image/png");
  });

  return null;
}

export function RingStillCapture() {
  const [index, setIndex] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const job = JOBS[index];

  const save = async (png: Blob) => {
    const res = await fetch(`/api/dev/ring-stills?name=${job.name}`, { method: "POST", body: png });
    const out = (await res.json()) as Record<string, unknown>;
    setLog((lines) => [...lines, `${job.name} ${JSON.stringify(out)}`]);
    setIndex((value) => value + 1);
  };

  return (
    <main className="p-6 font-mono text-xs">
      <p data-ring-stills={job ? "running" : "done"}>
        {job ? `Capturando ${job.name} (${index + 1}/${JOBS.length})` : "Listo"}
      </p>
      <pre className="my-3 whitespace-pre-wrap">{log.join("\n")}</pre>
      {job ? (
        <div
          className="outline outline-1 outline-neutral-300"
          style={{ width: DETAIL_STILL.width, height: DETAIL_STILL.height }}
        >
          <Canvas
            key={job.name}
            dpr={DETAIL_STILL.dpr}
            camera={DETAIL_CAMERA}
            gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
            style={{ background: "transparent" }}
          >
            <Suspense fallback={null}>
              <ConfigureScene
                finishId={job.finishId}
                modelId={job.modelId}
                scale={DETAIL_STILL.scale}
                floatOnly
                still={job.layer}
              />
              <Shot onShot={save} />
            </Suspense>
          </Canvas>
        </div>
      ) : null}
    </main>
  );
}
