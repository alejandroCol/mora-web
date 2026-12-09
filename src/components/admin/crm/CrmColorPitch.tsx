"use client";

import { useEffect, useRef, useState } from "react";
import type { GalleryImage } from "@/commerce/types";
import { promoPriceOf } from "@/commerce/promos";
import { colorPitchAsk, colorPitchClose, colorShots } from "@/crm/colorPitch";
import { toJpeg } from "@/crm/jpeg";
import { useLivePromo, usePricing } from "@/components/sales/SalesProvider";
import { catalog, formatMoney, productTitle, type ModelId } from "@/lib/catalog";

type SendResult = boolean | void | Promise<boolean | void>;
type PitchMode = "price" | "plain";

async function galleryOf(modelId: ModelId) {
  const response = await fetch(`/api/gallery?model=${modelId}`);
  if (!response.ok) throw new Error("No se pudieron cargar las fotos.");
  const data = (await response.json()) as { images?: GalleryImage[] };
  return (data.images ?? []).map((image) => ({ ...image, modelId }));
}

async function jpegFile(src: string, name: string) {
  const response = await fetch(src);
  if (!response.ok) throw new Error("No se pudo traer la foto.");
  return toJpeg(await response.blob(), name);
}

export function useColorPitch({
  windowOpen,
  paused,
  onSend,
  onSendFile,
}: {
  windowOpen: boolean;
  paused: boolean;
  onSend: (text: string) => SendResult;
  onSendFile: (file: File, caption: string) => SendResult;
}) {
  const pricing = usePricing();
  const promo = useLivePromo();
  const [picked, setOpen] = useState<PitchMode | null>(null);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const plainChip = useRef<HTMLButtonElement>(null);

  const open = windowOpen ? picked : null;

  useEffect(() => {
    if (!open) return;
    function onDown(event: PointerEvent) {
      if (sending) return;
      const node = event.target as Node;
      if (box.current?.contains(node) || chip.current?.contains(node) || plainChip.current?.contains(node)) return;
      setOpen(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !sending) setOpen(null);
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, sending]);

  function quote(modelId: ModelId) {
    const list = pricing[modelId];
    return { now: promoPriceOf(list, promo), list };
  }

  async function send(modelId: ModelId, mode: PitchMode) {
    if (sending || paused || !windowOpen) return;
    setSending(true);
    setProblem("");
    let sent = 0;
    try {
      const shots = colorShots(modelId, await galleryOf(modelId));
      for (let index = 0; index < shots.length; index += 1) {
        const shot = shots[index];
        setStatus(`Enviando ${shot.label} · ${index + 1} de ${shots.length}`);
        const file = await jpegFile(shot.src, shot.fileName);
        const ok = await onSendFile(file, shot.label);
        if (ok === false) {
          setProblem(
            sent === 0
              ? `No salió ${shot.label}.`
              : `No salió ${shot.label}. Lo anterior sí se envió.`,
          );
          return;
        }
        sent += 1;
      }
      let ok: boolean | void;
      if (mode === "price") {
        setStatus("Enviando el precio…");
        const { now, list } = quote(modelId);
        ok = await onSend(colorPitchClose(modelId, now, now < list ? list : undefined));
      } else {
        setStatus("Enviando la pregunta…");
        ok = await onSend(colorPitchAsk(modelId));
      }
      if (ok === false) {
        setProblem(mode === "price" ? "Las fotos salieron. El precio no." : "Las fotos salieron. La pregunta no.");
        return;
      }
      setOpen(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo enviar.";
      setProblem(sent === 0 ? message : `${message} Lo anterior sí se envió.`);
    } finally {
      setSending(false);
      setStatus("");
    }
  }

  const locked = !windowOpen || paused || sending;
  const withPrice = open === "price";

  const panel = open ? (
    <div className="crm-pitch" ref={box} role="region" aria-label={withPrice ? "Colores y precio" : "Colores"}>
      <p className="crm-pitch-title">{withPrice ? "Colores y precio" : "Colores sin precio"}</p>
      <p>
        {withPrice
          ? "Una foto de alguien con el anillo, por color. El precio y Addi salen al final."
          : "Una foto de alguien con el anillo, por color. Al final pregunta cuál le gusta más."}
      </p>
      {sending ? <p className="crm-pitch-status">{status}</p> : null}
      {problem ? <p className="crm-pitch-problem">{problem}</p> : null}
      <div className="crm-pitch-actions">
        {catalog.map((item) => {
          const { now } = quote(item.id);
          return (
            <button key={item.id} type="button" disabled={locked} onClick={() => void send(item.id, open)}>
              <strong>{productTitle(item.id)}</strong>
              {withPrice ? <span>{formatMoney(now)}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  function toggle(mode: PitchMode) {
    setProblem("");
    setOpen(open === mode ? null : mode);
  }

  const trigger = (
    <>
      <button
        ref={chip}
        type="button"
        disabled={locked}
        aria-expanded={open === "price"}
        title="Una foto de alguien con el anillo, por color, y el precio al final"
        onClick={() => toggle("price")}
        className={`crm-sell ${open === "price" ? "is-on" : ""}`}
      >
        Colores $
      </button>
      <button
        ref={plainChip}
        type="button"
        disabled={locked}
        aria-expanded={open === "plain"}
        title="Una foto de alguien con el anillo, por color, sin precio"
        onClick={() => toggle("plain")}
        className={`crm-sell ${open === "plain" ? "is-on" : ""}`}
      >
        Colores
      </button>
    </>
  );

  return { busy: sending, panel, chip: trigger };
}
