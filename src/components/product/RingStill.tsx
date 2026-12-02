import type { CSSProperties } from "react";
import { DETAIL_CAMERA, DETAIL_POSE, DETAIL_STILL } from "@/components/ring/pose";
import { products, type FinishId, type ModelId } from "@/lib/catalog";

const [cx, cy, cz] = DETAIL_CAMERA.position;
const viewHeight = 2 * Math.hypot(cx, cy, cz) * Math.tan((DETAIL_CAMERA.fov * Math.PI) / 360);
const { crop } = DETAIL_STILL;

const frameStyle = {
  "--ring-still-h": `${crop.height * 100}%`,
  "--ring-still-aspect": `${(crop.width * DETAIL_STILL.width) / (crop.height * DETAIL_STILL.height)}`,
  "--ring-still-desktop": `${DETAIL_STILL.desktopScale / DETAIL_STILL.scale}`,
  "--ring-float": `${((DETAIL_POSE.float / viewHeight / crop.height) * 100).toFixed(2)}%`,
  "--ring-float-half": `${(Math.PI / DETAIL_POSE.floatSpeed).toFixed(2)}s`,
} as CSSProperties;

function Still({
  name,
  alt,
  className,
  priority = false,
  onError,
}: {
  name: string;
  alt: string;
  className: string;
  priority?: boolean;
  onError?: () => void;
}) {
  return (
    <picture>
      <source type="image/avif" srcSet={`/ring/${name}.avif`} />
      <img
        src={`/ring/${name}.webp`}
        alt={alt}
        aria-hidden={alt ? undefined : true}
        className={className}
        draggable={false}
        decoding="async"
        fetchPriority={priority ? "high" : "low"}
        onError={onError}
      />
    </picture>
  );
}

/**
 * El anillo de la ficha: la escena 3D de detalle guardada en imágenes, una por acabado.
 * El anillo flota con CSS y la sombra se queda quieta, como en el lienzo.
 */
export function RingStill({
  modelId,
  finishId,
  alt,
  onFail,
}: {
  modelId: ModelId;
  finishId: FinishId;
  alt: string;
  onFail?: () => void;
}) {
  return (
    <div className="ring-still" style={frameStyle}>
      <div className="ring-still-crop">
        <Still name="shadow" alt="" className="ring-still-layer" />
        <div className="ring-still-float">
          {products[modelId].finishes.map((id) => (
            <Still
              key={id}
              name={`${modelId}-${id}`}
              alt={id === finishId ? alt : ""}
              className={`ring-still-layer${id === finishId ? " on" : ""}`}
              priority={id === finishId}
              onError={id === finishId ? onFail : undefined}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
