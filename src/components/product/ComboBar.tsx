"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { IconClose } from "@/components/icons/NavIcons";
import { PromoPrice } from "@/components/promo/PromoPrice";
import { useComboStock, usePricing } from "@/components/sales/SalesProvider";
import { track } from "@/growth/track";
import { insightComboOffer, insightProductCart } from "@/insights/client";
import { COMBO_PIECES, COMBO_PRODUCT, comboTitle, type ComboPiece } from "@/lib/combo";
import { useComboInCart, useMoraStore } from "@/lib/store";

/**
 * Franja del Combo Regalo sobre la foto del anillo, debajo del encabezado; se desvanece antes de
 * las pills de la derecha. Un toque abre la hoja con lo que trae; ahí se agrega o se quita.
 * El combo no se vende solo: sin anillo en el carrito la hoja pide elegir el anillo primero.
 */
export function ComboBar() {
  const inStock = useComboStock();
  const price = usePricing().combo;
  const inCart = useComboInCart();
  const addCombo = useMoraStore((state) => state.addCombo);
  const removeCombo = useMoraStore((state) => state.removeCombo);
  const [open, setOpen] = useState(false);
  const mounted = useSyncExternalStore(noop, onClient, onServer);
  const added = inCart > 0;
  const visible = inStock === true;

  useEffect(() => {
    if (visible) insightComboOffer("shown");
  }, [visible]);

  function openSheet() {
    setOpen(true);
    insightComboOffer("open");
  }

  /** `false` si no hay anillo en el carrito: la hoja muestra el aviso. */
  function add() {
    if (added) return true;
    if (!addCombo()) {
      insightComboOffer("no_ring");
      return false;
    }
    insightComboOffer("add");
    track("AddToCart", {
      content_ids: [COMBO_PRODUCT.id],
      content_name: comboTitle(),
      content_type: "product",
      value: price,
      currency: "COP",
      num_items: 1,
    });
    insightProductCart(COMBO_PRODUCT.id, COMBO_PRODUCT.name);
    bumpCart();
    return true;
  }

  function remove() {
    removeCombo();
    insightComboOffer("remove");
  }

  if (!visible) return null;

  return (
    <>
      <button
        type="button"
        className="gift-bar"
        data-added={added || undefined}
        onClick={openSheet}
        aria-haspopup="dialog"
      >
        <span className="gift-bar-thumb">
          <Image src={COMBO_BOX.src} alt="" width={COMBO_BOX.width} height={COMBO_BOX.height} sizes="40px" />
        </span>
        <span className="gift-bar-copy">
          <span className="gift-bar-title">
            {added ? (
              <>
                <svg viewBox="0 0 20 20" className="gift-check" aria-hidden>
                  <path
                    d="M4.5 10.5l3.6 3.5L15.5 6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Combo <b>Regalo</b> agregado
              </>
            ) : (
              <>
                Agregar combo <b>Regalo</b>
              </>
            )}
          </span>
          <span className="gift-bar-meta">
            <PromoPrice value={price} />
          </span>
        </span>
      </button>
      {mounted
        ? createPortal(
            <ComboSheet
              open={open}
              onClose={() => setOpen(false)}
              added={added}
              price={price}
              onAdd={add}
              onRemove={remove}
            />,
            document.body,
          )
        : null}
    </>
  );
}

const COMBO_BOX = COMBO_PIECES.find((piece) => piece.id === "caja")!;

const noop = () => () => {};
const onClient = () => true;
const onServer = () => false;

function bumpCart() {
  const button = document.querySelector<HTMLElement>("[data-cart-button]");
  if (!button) return;
  button.classList.remove("cart-bump");
  void button.offsetWidth;
  button.classList.add("cart-bump");
}

function AddButton({
  added,
  onAdd,
  onRemove,
}: {
  added: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  return (
    <button
      type="button"
      onClick={added ? onRemove : onAdd}
      className="gift-add"
      data-added={added || undefined}
      aria-label={added ? "Quitar Combo Regalo" : "Agregar Combo Regalo"}
    >
      <span className="gift-add-label">Agregar al pedido</span>
      <span className="gift-add-done" aria-hidden>
        <svg viewBox="0 0 20 20" className="gift-check">
          <path
            d="M4.5 10.5l3.6 3.5L15.5 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Agregado
        <span className="gift-add-undo">Quitar</span>
      </span>
    </button>
  );
}

function ComboSheet({
  open,
  onClose,
  added,
  price,
  onAdd,
  onRemove,
}: {
  open: boolean;
  onClose: () => void;
  added: boolean;
  price: number;
  onAdd: () => boolean;
  onRemove: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<ComboPiece | null>(null);
  const [zoom, setZoom] = useState(false);
  const [needRing, setNeedRing] = useState(false);
  const shot = seen
    ? { src: seen.src, alt: seen.title, width: seen.width, height: seen.height }
    : COMBO_PRODUCT.hero;

  function close() {
    onClose();
    setSeen(null);
    setZoom(false);
    setNeedRing(false);
  }

  function view(piece: ComboPiece) {
    const next = seen?.id === piece.id ? null : piece;
    setSeen(next);
    if (next) insightComboOffer("piece");
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function enlarge() {
    setZoom(true);
    insightComboOffer("zoom");
  }

  function tryAdd() {
    if (!onAdd()) setNeedRing(true);
  }

  function pickRing() {
    close();
    window.setTimeout(() => {
      document
        .querySelector("[data-size-pick]")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 380);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (needRing) {
        setNeedRing(false);
        return;
      }
      if (zoom) {
        setZoom(false);
        return;
      }
      onClose();
      setSeen(null);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [needRing, onClose, open, zoom]);

  return (
    <div className="gift-sheet" data-open={open || undefined} aria-hidden={!open}>
      <button
        type="button"
        className="gift-sheet-scrim"
        onClick={close}
        aria-label="Cerrar"
        tabIndex={open ? 0 : -1}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={COMBO_PRODUCT.name}
        tabIndex={-1}
        className="gift-sheet-panel"
      >
        <span className="gift-sheet-grabber" aria-hidden />
        <button
          type="button"
          onClick={close}
          className="gift-sheet-close"
          aria-label="Cerrar"
          tabIndex={open ? 0 : -1}
        >
          <IconClose className="h-3 w-3" />
        </button>

        <div ref={scrollRef} className="gift-sheet-scroll hide-scroll">
          <div className="gift-sheet-hero" data-piece={seen ? true : undefined}>
            <button
              key={seen?.id ?? "set"}
              type="button"
              className="gift-sheet-shot"
              onClick={enlarge}
              aria-label={`Ampliar ${shot.alt}`}
              tabIndex={open ? 0 : -1}
            >
              <Image
                src={shot.src}
                alt={shot.alt}
                width={shot.width}
                height={shot.height}
                sizes="(min-width: 640px) 24rem, 92vw"
              />
            </button>
            {seen ? (
              <>
                <span className="gift-sheet-caption">{seen.title}</span>
                <button
                  type="button"
                  className="gift-sheet-back"
                  onClick={() => setSeen(null)}
                  tabIndex={open ? 0 : -1}
                >
                  Caja completa
                </button>
              </>
            ) : null}
            <span className="gift-sheet-zoom-hint" aria-hidden>
              <svg viewBox="0 0 20 20">
                <path
                  d="M12 3h5v5M8 17H3v-5M17 3l-6 6M3 17l6-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </div>

          <div className="gift-sheet-head">
            <h2 className="gift-sheet-title">{COMBO_PRODUCT.name}</h2>
            <p className="gift-sheet-price">
              <PromoPrice value={price} />
            </p>
          </div>
          <p className="gift-sheet-lede">Va con tu Mora Ring. Llega listo para entregar.</p>

          <p className="gift-sheet-label">Qué trae · toca para ver</p>
          <ul className="gift-sheet-list">
            {COMBO_PIECES.map((piece) => (
              <li key={piece.id}>
                <button
                  type="button"
                  className="gift-sheet-item"
                  onClick={() => view(piece)}
                  aria-pressed={seen?.id === piece.id}
                  tabIndex={open ? 0 : -1}
                >
                  <span className="gift-sheet-thumb">
                    <Image src={piece.src} alt="" width={96} height={96} sizes="44px" />
                  </span>
                  <span className="gift-sheet-item-body">
                    <span className="gift-sheet-item-title">{piece.title}</span>
                    <span className="gift-sheet-item-whisper">{piece.whisper}</span>
                  </span>
                  <svg viewBox="0 0 20 20" className="gift-sheet-chev" aria-hidden>
                    <path
                      d="M8 5l5 5-5 5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
          <p className="gift-sheet-fine">Uno por anillo. Sin precio dentro de la caja.</p>
        </div>

        <div className="gift-sheet-foot">
          <AddButton added={added} onAdd={tryAdd} onRemove={onRemove} />
          {added ? <p className="gift-sheet-note">Ya está en tu carrito.</p> : null}
        </div>
      </div>

      <div className="gift-zoom" data-open={(open && zoom) || undefined} aria-hidden={!zoom}>
        <button
          type="button"
          className="gift-zoom-stage"
          onClick={() => setZoom(false)}
          aria-label="Cerrar foto"
          tabIndex={zoom ? 0 : -1}
        >
          {zoom ? (
            <Image
              key={shot.src}
              src={shot.src}
              alt={shot.alt}
              width={shot.width}
              height={shot.height}
              sizes="100vw"
              className="gift-zoom-img"
            />
          ) : null}
        </button>
        <span className="gift-zoom-close" aria-hidden>
          <IconClose className="h-3.5 w-3.5" />
        </span>
        {seen ? <span className="gift-zoom-caption">{seen.title}</span> : null}
      </div>

      <div className="gift-alert" data-open={(open && needRing) || undefined} aria-hidden={!needRing}>
        <button
          type="button"
          className="gift-alert-scrim"
          onClick={() => setNeedRing(false)}
          aria-label="Cerrar aviso"
          tabIndex={needRing ? 0 : -1}
        />
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="gift-alert-title"
          aria-describedby="gift-alert-body"
          className="gift-alert-card"
        >
          <span className="gift-alert-art" aria-hidden>
            <Image src={COMBO_BOX.src} alt="" width={COMBO_BOX.width} height={COMBO_BOX.height} sizes="64px" />
          </span>
          <h3 id="gift-alert-title" className="gift-alert-title">
            Primero, tu Mora Ring
          </h3>
          <p id="gift-alert-body" className="gift-alert-body">
            El Combo Regalo va con un anillo. Elige tu talla, añádelo al carrito y vuelve por tu
            regalo.
          </p>
          <button
            type="button"
            className="gift-alert-primary"
            onClick={pickRing}
            tabIndex={needRing ? 0 : -1}
          >
            Elegir mi Mora Ring
          </button>
          <button
            type="button"
            className="gift-alert-secondary"
            onClick={() => setNeedRing(false)}
            tabIndex={needRing ? 0 : -1}
          >
            Ahora no
          </button>
        </div>
      </div>
    </div>
  );
}
