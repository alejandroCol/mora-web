"use client";

import { useEffect, useMemo, useState } from "react";
import { ridesWithParent } from "@/commerce/addonSale";
import { BACKORDER_LABEL, canManageBackorders, NO_STOCK_CODE, noStockQuestion } from "@/commerce/backorder";
import { isCourtesyOrder } from "@/commerce/courtesy";
import { isSplitPackage } from "@/commerce/splitPackage";
import { CASE_COLOR_LIST, CASE_PRODUCT, caseLineKey, type CaseColorId } from "@/lib/cases";
import { COMBO_PRODUCT, comboLineKey } from "@/lib/combo";
import {
  BONUS_MAX_PER_LINE,
  RINGS_FLOW_TARGETS,
  samePiece,
  SIZER_FLOW_TARGETS,
  type OrderEditRequest,
  type ShipFlowRequest,
} from "@/commerce/orderEdit";
import { canSwapToSizer, legFromShipping, ringsTrackingNumber } from "@/commerce/shipments";
import { voidSizerGuideAdvice, voidsSizerGuide } from "@/commerce/shipReclass";
import { isAccessoryLine, lineSwatch, lineUnitPrice } from "@/commerce/lines";
import { commerceLineLabel, isSizePending, orderHasSizer, PENDING_SIZE } from "@/commerce/sizing";
import { availableUnits, cartLineKey, stockSku } from "@/commerce/sku";
import type { CartLine, InventoryDoc, MoraOrder, OrderItem } from "@/commerce/types";
import {
  catalog,
  finishLabel,
  finishes,
  formatMoney,
  productTitle,
  products,
  type FinishId,
  type ModelId,
} from "@/lib/catalog";
import { AddonSaleSection } from "./AddonSaleSection";
import { useAdminAuth } from "./AdminAuth";

type ProductPick = ModelId | "case" | "combo";
type Fetcher = (input: RequestInfo, init?: RequestInit) => Promise<Response>;

const LOW_STOCK = 3;

/** Estados en los que se puede corregir cómo salió el envío. */
const SHIP_FLOW_STATUSES: MoraOrder["status"][] = ["paid", "sizer_transit", "in_transit"];

type FlowTargetOption = { id: ShipFlowRequest["target"]; label: string };

/** Etiquetas por objetivo; los que valen para cada dirección salen de `SIZER_FLOW_TARGETS` / `RINGS_FLOW_TARGETS`. */
const TARGET_LABELS: Record<ShipFlowRequest["target"], string> = {
  paid: "Por enviar",
  sizer_transit: "Medidor en camino",
  sizer_delivered: "Medidor entregado, falta el anillo",
  in_transit: "En camino",
  delivered: "Entregado",
};
const SIZER_TARGETS: FlowTargetOption[] = SIZER_FLOW_TARGETS.map((id) => ({ id, label: TARGET_LABELS[id] }));
const RINGS_TARGETS: FlowTargetOption[] = RINGS_FLOW_TARGETS.map((id) => ({ id, label: TARGET_LABELS[id] }));

/** El mismo anillo (modelo y acabado), sin talla: primero va el medidor. */
function sizerLine(item: OrderItem): CartLine {
  const modelId = item.modelId as ModelId;
  const finishId = item.finishId as FinishId;
  return {
    key: cartLineKey(modelId, finishId, PENDING_SIZE, "kit"),
    kind: "ring",
    modelId,
    finishId,
    size: PENDING_SIZE,
    sizing: "kit",
    qty: 1,
  };
}

/** Aviso cuando «Corregir el envío» reutiliza la guía de un tramo para el otro. */
function ReuseGuideNote({ tracking }: { tracking: string }) {
  return (
    <p className="sale-note oe-ship-warn">
      Se reutiliza la guía{tracking ? ` ${tracking}` : ""}. Queda para este envío.
    </p>
  );
}

function legHasGuide(leg: { hekaGuideId?: string; trackingNumber?: string } | undefined) {
  return Boolean(leg?.hekaGuideId?.trim() || leg?.trackingNumber?.trim());
}

function skuOf(line: { kind?: string; modelId: string; finishId: string; size: number; sizing?: CartLine["sizing"] }) {
  return stockSku(line) ?? "";
}

/**
 * Editar una venta pagada: cambiar una pieza por otra (la nueva sale del inventario y la
 * anterior vuelve) y añadir obsequios que van en el paquete sin sumar al total.
 */
export function OrderEditDialog({
  order,
  authorizedFetch,
  onClose,
  onSaved,
  onAddonCreated,
}: {
  order: MoraOrder;
  authorizedFetch: Fetcher;
  onClose: () => void;
  onSaved: (order: MoraOrder) => void;
  /** Se creó una venta hija: la lista se recarga y el editor sigue abierto. */
  onAddonCreated: () => void;
}) {
  const [stock, setStock] = useState<Record<string, number> | null>(null);
  const [stockError, setStockError] = useState("");
  const [reload, setReload] = useState(0);
  /** Índice del ítem → pieza nueva. */
  const [swaps, setSwaps] = useState<Record<number, CartLine>>({});
  const [removing, setRemoving] = useState<number[]>([]);
  const [bonus, setBonus] = useState<CartLine[]>([]);
  /** Qué selector está abierto: un ítem que se cambia o el de obsequios. */
  const [picking, setPicking] = useState<number | "bonus" | null>(null);
  const [busy, setBusy] = useState(false);
  const [addonBusy, setAddonBusy] = useState(false);
  /** El formulario de «Añadir artículo» está abierto con datos: guardar cerraría y se perdería. */
  const [addonDirty, setAddonDirty] = useState(false);
  const [error, setError] = useState("");
  const { me } = useAdminAuth();
  /** Founder: el servidor respondió sin stock. `key` es el borrador preguntado. */
  const [reserveAsk, setReserveAsk] = useState<{ key: string; title: string } | null>(null);
  /** Corregir el envío: qué se envió en realidad, hacia dónde queda el pedido, tallas y guía. */
  const [flow, setFlow] = useState<ShipFlowRequest["to"] | null>(null);
  const [flowTarget, setFlowTarget] = useState<ShipFlowRequest["target"] | null>(null);
  const [flowSizes, setFlowSizes] = useState<Record<number, number>>({});
  const [flowTracking, setFlowTracking] = useState("");
  /** Envío repartido en dos paquetes: el servidor no cambia piezas ni envío; solo se añaden artículos. */
  const split = isSplitPackage(order);

  useEffect(() => {
    let alive = true;
    authorizedFetch("/api/admin/inventory")
      .then((res) => res.json())
      .then((data: { ok?: boolean; inventory?: InventoryDoc[]; error?: string }) => {
        if (!alive) return;
        if (!data.ok || !data.inventory) {
          setStockError(data.error || "No pudimos leer el inventario.");
          return;
        }
        const map: Record<string, number> = {};
        for (const row of data.inventory) map[row.sku] = availableUnits(row.units ?? 0, row.reserved ?? 0);
        setStock(map);
        setStockError("");
      })
      .catch(() => {
        if (alive) setStockError("No pudimos leer el inventario.");
      });
    return () => {
      alive = false;
    };
  }, [authorizedFetch, reload]);

  const flowRings = useMemo(
    () => order.items.flatMap((item, index) => (isAccessoryLine(item) ? [] : [{ item, index }])),
    [order.items],
  );
  /** El borrador pasa algún anillo con talla a medidor: no se combina con «Corregir el envío». */
  const swapsToSizer = Object.entries(swaps).some(
    ([raw, line]) => isSizePending(line) && canSwapToSizer(order, order.items[Number(raw)]),
  );
  const offersSizerSwap = order.items.some((item) => canSwapToSizer(order, item));
  const ringUnits = flowRings.reduce((sum, { item }) => sum + item.qty, 0);
  const flowStatusOk =
    SHIP_FLOW_STATUSES.includes(order.status) && flowRings.length > 0 && !ridesWithParent(order);
  const hasSizer = orderHasSizer(order.items);
  const sizerLeg = order.shipments?.sizer;
  const ringsLeg = order.shipments?.rings;
  const allSized = flowRings.every(({ item }) => item.size > 0);
  // Reabrir «Salió el medidor»: el pedido va con «medidor en camino», la guía es del medidor, los
  // anillos no tienen la suya y el medidor no ha llegado. Se reutiliza esa guía del medidor.
  const reopenSizer =
    flowStatusOk &&
    allSized &&
    order.status === "sizer_transit" &&
    hasSizer &&
    legHasGuide(sizerLeg) &&
    !legHasGuide(ringsLeg) &&
    sizerLeg?.status !== "delivered";
  // La venta tenía talla y no hay guía de medidor: se puede decir que salió con medidor.
  const canSizerFlow = flowStatusOk && allSized && (!(hasSizer && legHasGuide(sizerLeg)) || reopenSizer);
  /** «Por enviar» no aplica si el pedido ya va con los anillos o el medidor ya figura entregado. */
  const sizerTargets = SIZER_TARGETS.filter((option) => {
    if (option.id === "paid") return order.status !== "in_transit" && sizerLeg?.status !== "delivered";
    // Reabriendo desde «medidor en camino» ya está en ese estado: solo «Por enviar» o «entregado».
    if (reopenSizer && option.id === "sizer_transit") return false;
    return true;
  });
  // Solo si ya salió (o hay guía de) el medidor. Si solo falta la talla, se pone en la venta.
  const sizerPackageOut =
    order.status === "sizer_transit" ||
    order.status === "in_transit" ||
    legHasGuide(sizerLeg) ||
    Boolean(sizerLeg?.trackingNumber?.trim());
  const canRingsFlow = flowStatusOk && hasSizer && sizerPackageOut;
  /** Guía que se reutiliza: la del tramo de origen (la talla ya trae la de anillos; el medidor, la suya). */
  const originLeg =
    flow === "sizer"
      ? reopenSizer
        ? sizerLeg
        : ringsLeg ?? (hasSizer ? undefined : legFromShipping(order, "rings", "pending"))
      : flow === "rings"
        ? sizerLeg ?? legFromShipping(order, "sizer", "pending")
        : undefined;
  const reuseTracking =
    flow === "sizer"
      ? reopenSizer
        ? sizerLeg?.trackingNumber?.trim() || ""
        : (ringsLeg?.trackingNumber?.trim() || (hasSizer ? "" : ringsTrackingNumber(order))) || ""
      : flow === "rings"
        ? originLeg?.trackingNumber?.trim() || ""
        : "";
  const reuseGuide = legHasGuide(originLeg);
  const flowTargets = flow === "sizer" ? sizerTargets : RINGS_TARGETS;
  // Por defecto: con el pedido pagado y una guía que reutilizar, «Por enviar»; con el medidor ya en camino, el siguiente paso.
  const defaultTarget: ShipFlowRequest["target"] | null =
    flow === "sizer"
      ? reopenSizer || (order.status === "paid" && reuseGuide && sizerTargets.some((option) => option.id === "paid"))
        ? "paid"
        : "sizer_transit"
      : flow === "rings"
        ? order.status === "paid"
          ? "paid"
          : "in_transit"
        : null;
  // Se valida contra la lista del flujo, no por el prefijo del nombre.
  const effectiveTarget: ShipFlowRequest["target"] | null =
    flow === null
      ? null
      : flowTarget && flowTargets.some((option) => option.id === flowTarget)
        ? flowTarget
        : defaultTarget;
  const trackingNeeded =
    flow === "sizer"
      ? !reuseTracking && !(effectiveTarget === "paid" && reuseGuide)
      : flow === "rings" && effectiveTarget !== "paid" && !reuseTracking;
  /** El cambio de pieza de este borrador pone talla y la guía del medidor se descarta. */
  const swapVoidsGuide = useMemo(() => {
    if (flow !== null) return false;
    const entries = Object.entries(swaps).filter(([raw]) => !removing.includes(Number(raw)));
    const sizedNow = entries.some(([raw, line]) => {
      const current = order.items[Number(raw)];
      return Boolean(current) && !isAccessoryLine(line) && line.size > 0 && isSizePending(current);
    });
    const nextItems = order.items.flatMap((item, index) => {
      if (removing.includes(index)) return [];
      const line = swaps[index];
      return [line ? { ...item, size: line.size, sizing: line.sizing } : item];
    });
    return voidsSizerGuide(order, nextItems, sizedNow);
  }, [flow, order, removing, swaps]);
  /** Anillos que aún no tienen talla (contando los cambios de pieza del borrador). */
  const flowUnsized =
    flow === "rings"
      ? flowRings.flatMap(({ item, index }) => {
          const swap = swaps[index];
          const line = swap ?? item;
          if (line.size) return [];
          return [{ item: { ...item, ...line, qty: item.qty }, index }];
        })
      : [];
  const flowReady =
    flow === null ||
    (flowUnsized.every(({ index }) => (flowSizes[index] ?? 0) > 0) &&
      (!trackingNeeded || flowTracking.trim().length > 0));

  /** Lo que este borrador saca (+) o devuelve (−) del inventario, por referencia. */
  const pending = useMemo(() => {
    const net: Record<string, number> = {};
    const bump = (sku: string, qty: number) => {
      if (sku) net[sku] = (net[sku] ?? 0) + qty;
    };
    for (const [raw, line] of Object.entries(swaps)) {
      const item = order.items[Number(raw)];
      if (!item) continue;
      bump(skuOf(line), item.qty);
      // Lo reservado nunca salió del inventario: no vuelve.
      if (!item.backorder) bump(item.sku, -item.qty);
    }
    for (const index of removing) {
      const item = order.items[index];
      if (item && !item.backorder) bump(item.sku, -item.qty);
    }
    for (const line of bonus) bump(skuOf(line), line.qty);
    // «Ese paquete lleva el anillo»: cada talla elegida sale del inventario.
    if (flow === "rings") {
      for (const [raw, size] of Object.entries(flowSizes)) {
        const item = order.items[Number(raw)];
        const swap = swaps[Number(raw)];
        if (item && size > 0 && !swap?.size) {
          bump(skuOf({ ...(swap ?? item), size, sizing: "self" }), item.qty);
        }
      }
    }
    return net;
  }, [bonus, flow, flowSizes, order.items, removing, swaps]);

  /** Libres para elegir ahora, contando lo que ya va en el borrador. */
  function left(sku: string) {
    if (!sku || !stock) return 0;
    return Math.max(0, (stock[sku] ?? 0) - (pending[sku] ?? 0));
  }

  /** El founder puede elegir tallas sin stock en un pedido pagado que sigue por despachar. */
  const canReserve =
    Boolean(me && canManageBackorders(me.role)) &&
    (order.status === "paid" || order.status === "sizer_transit") &&
    !order.meta?.oversold &&
    effectiveTarget !== "in_transit" &&
    effectiveTarget !== "delivered";
  const wantedCount = Object.values(pending).reduce((sum, qty) => sum + Math.max(0, qty), 0);
  /** Lo que no hay en stock no sale: quedaría reservado. */
  const shortCount = canReserve
    ? Object.entries(pending).reduce((sum, [sku, qty]) => sum + Math.max(0, qty - (stock?.[sku] ?? 0)), 0)
    : 0;
  const outCount = wantedCount - shortCount;
  const backCount = Object.values(pending).reduce((sum, qty) => sum + Math.max(0, -qty), 0);
  const changes = Object.keys(swaps).length + removing.length + bonus.length + (flow ? 1 : 0);
  const bonusValue = bonus.reduce((sum, line) => sum + lineUnitPrice(line) * line.qty, 0);

  function addBonus(line: CartLine) {
    setBonus((current) =>
      current.some((item) => item.key === line.key)
        ? current.map((item) =>
            item.key === line.key ? { ...item, qty: Math.min(BONUS_MAX_PER_LINE, item.qty + 1) } : item,
          )
        : [...current, { ...line, qty: 1 }],
    );
    setError("");
  }

  function bonusQty(key: string, delta: number) {
    setBonus((current) =>
      current
        .map((item) => (item.key === key ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0),
    );
  }

  function swapPiece(index: number, line: CartLine) {
    setSwaps((current) => ({ ...current, [index]: line }));
    if (isSizePending(line) && canSwapToSizer(order, order.items[index])) pickFlow(null);
    setPicking(null);
    setError("");
  }

  function pickFlow(next: ShipFlowRequest["to"] | null) {
    setFlow((current) => (current === next ? null : next));
    setFlowTarget(null);
    setFlowSizes({});
    setFlowTracking("");
    setError("");
  }

  function editBody(): OrderEditRequest {
    return {
      swaps: Object.entries(swaps).map(([index, line]) => ({ index: Number(index), line })),
      addBonus: bonus,
      removeBonus: removing,
      ...(flow && effectiveTarget
        ? {
            shipFlow: {
              to: flow,
              target: effectiveTarget,
              sizes: flowUnsized.map(({ index }) => ({ index, size: flowSizes[index] })),
              ...(trackingNeeded || (flow === "rings" && !reuseTracking && flowTracking.trim())
                ? { trackingNumber: flowTracking.trim() }
                : {}),
            },
          }
        : {}),
    };
  }

  /** La talla que no alcanza, por si el mensaje del servidor no la trae. */
  function shortSize() {
    const lines = [...Object.values(swaps), ...flowUnsized.map(({ item, index }) => ({ ...item, size: flowSizes[index] }))];
    return lines.find((line) => line.size > 0 && left(skuOf(line)) === 0)?.size ?? lines[0]?.size ?? 0;
  }

  const draftKey = JSON.stringify(editBody());

  async function save(allowBackorder = false) {
    if (busy || changes === 0 || !flowReady) return;
    setBusy(true);
    setError("");
    setReserveAsk(null);
    const body: OrderEditRequest = { ...editBody(), ...(allowBackorder ? { allowBackorder } : {}) };
    try {
      const res = await authorizedFetch(`/api/admin/orders/${order.id}/items`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; code?: string; order?: MoraOrder };
      if (!data.ok && data.code === NO_STOCK_CODE && !allowBackorder && canReserve) {
        setReserveAsk({ key: draftKey, title: noStockQuestion(data.error, shortSize()) });
        setReload((n) => n + 1);
        return;
      }
      if (!data.ok || !data.order) throw new Error(data.error || "No se pudo guardar la venta.");
      onSaved(data.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la venta.");
      // Otro pudo llevarse la pieza: volver a leer el stock.
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sale-backdrop" role="dialog" aria-modal="true" aria-label={`${split ? "Añadir artículo a" : "Editar venta"} ${order.orderNumber}`}>
      <div className="sale-sheet">
        <header className="sale-head">
          <div>
            <p className="oe-kicker">{split ? "Añadir artículo" : "Editar venta"}</p>
            <h2>{order.orderNumber}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={busy || addonBusy} className="sale-close">
            Cerrar
          </button>
        </header>

        <div className="sale-body">
          {stockError ? (
            <p className="sale-error" role="alert">
              {stockError}{" "}
              <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>
                Reintentar
              </button>
            </p>
          ) : null}

          {split ? (
            <p className="sale-note">
              Este pedido se repartió en dos paquetes: no se cambian piezas, obsequios ni el envío. Si ninguno tiene
              guía, vuelve a juntarlos desde la venta.
            </p>
          ) : null}

          {split ? null : (
            <section className="sale-step">
              <h3>
                <span aria-hidden>1</span>
                Piezas de la venta
              </h3>
              <p className="sale-hint">
                Al cambiar una pieza, la nueva sale del inventario y la anterior vuelve. El precio cobrado no cambia.
              </p>
              <ul className="oe-items">
                {order.items.map((item, index) => {
                  const swap = swaps[index];
                  const gone = removing.includes(index);
                  return (
                    <li key={`${item.key}-${index}`} className={`oe-item ${swap ? "is-changed" : ""} ${gone ? "is-gone" : ""}`}>
                      <div className="oe-item-row">
                        <span className="sale-dot" style={{ background: lineSwatch(item) }} aria-hidden />
                        <span className="oe-item-name">
                          <span className={swap ? "oe-old" : ""}>{commerceLineLabel(item)}</span>
                          {swap ? (
                            <span className="oe-new">
                              <span aria-hidden>→</span> {commerceLineLabel({ ...swap, qty: item.qty })}
                            </span>
                          ) : null}
                          <small>
                            {item.bonus ? (
                              <span className="oe-gift-tag">Obsequio</span>
                            ) : (
                              formatMoney(item.unitPrice * item.qty)
                            )}
                            {gone ? " · vuelve al inventario" : swap ? " · se cambia al guardar" : ""}
                          </small>
                          {item.backorder ? <small className="text-amber-800">{BACKORDER_LABEL}</small> : null}
                        </span>
                        <span className="oe-item-actions">
                          {swap || gone ? (
                            <button
                              type="button"
                              className="oe-link"
                              onClick={() => {
                                setSwaps((current) => {
                                  const rest = { ...current };
                                  delete rest[index];
                                  return rest;
                                });
                                setRemoving((list) => list.filter((value) => value !== index));
                              }}
                            >
                              Deshacer
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="oe-link"
                                aria-expanded={picking === index}
                                onClick={() => setPicking(picking === index ? null : index)}
                              >
                                Cambiar
                              </button>
                              {canSwapToSizer(order, item) ? (
                                <button
                                  type="button"
                                  className="oe-link"
                                  onClick={() => swapPiece(index, sizerLine(item))}
                                >
                                  Cambiar talla por medidor
                                </button>
                              ) : null}
                              {item.bonus ? (
                                <button
                                  type="button"
                                  className="oe-link is-danger"
                                  onClick={() => {
                                    setRemoving((list) => [...list, index]);
                                    if (picking === index) setPicking(null);
                                  }}
                                >
                                  Quitar
                                </button>
                              ) : null}
                            </>
                          )}
                        </span>
                      </div>
                      {picking === index && !swap ? (
                        <PiecePicker
                          initial={item}
                          allowPending={isSizePending(item) || canSwapToSizer(order, item)}
                          stockReady={Boolean(stock)}
                          canReserve={canReserve && !item.bonus && !isAccessoryLine(item)}
                          left={left}
                          actionLabel={(line) => `Cambiar por ${commerceLineLabel({ ...line, qty: 1 })}`}
                          current={item}
                          need={item.qty}
                          onPick={(line) => swapPiece(index, line)}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {swapsToSizer ? (
                <p className="sale-note oe-ship-warn" role="status">
                  Primero se envía el medidor y la talla queda pendiente: el pedido la pedirá como en una compra con
                  medidor.{" "}
                  {order.items.some((item, index) => swaps[index] && item.backorder)
                    ? "La talla reservada no vuelve al inventario (no había salido)"
                    : "Lo que se cambia vuelve al inventario"}{" "}
                  y el precio no cambia.
                  {ringUnits > 1 ? " Todo el pedido espera esa talla." : ""}
                  {order.alistar || order.enCurso ? " Se quitan Alistado y Sigue en curso." : ""}
                </p>
              ) : null}
              {swapVoidsGuide ? (
                <p className="sale-note oe-ship-warn" role="status">
                  Con esta talla, {voidSizerGuideAdvice(order)}.
                </p>
              ) : null}
            </section>
          )}

          {split ? null : (
            <section className="sale-step">
              <h3>
                <span aria-hidden>2</span>
                Obsequios
              </h3>
              <p className="sale-hint">
                Un case, un Combo Regalo o lo que quieras regalar. Va en el paquete, sale del inventario y no suma al total.
              </p>
              {bonus.length > 0 ? (
                <ul className="sale-lines">
                  {bonus.map((line) => {
                    const more = left(skuOf(line));
                    return (
                      <li key={line.key}>
                        <span className="sale-dot" style={{ background: lineSwatch(line) }} aria-hidden />
                        <span className="sale-line-name">
                          {commerceLineLabel({ ...line, qty: 1 })}
                          <small>
                            <span className="oe-gift-tag">Obsequio</span> · valor {formatMoney(lineUnitPrice(line) * line.qty)}
                          </small>
                        </span>
                        <span className="sale-qty">
                          <button type="button" onClick={() => bonusQty(line.key, -1)} aria-label="Quitar uno">
                            −
                          </button>
                          <output>{line.qty}</output>
                          <button
                            type="button"
                            onClick={() => bonusQty(line.key, 1)}
                            disabled={more < 1 || line.qty >= BONUS_MAX_PER_LINE}
                            aria-label="Añadir uno"
                          >
                            +
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {picking === "bonus" ? (
                <PiecePicker
                  initialProduct="case"
                  stockReady={Boolean(stock)}
                  left={left}
                  actionLabel={(line) => `Añadir obsequio · ${commerceLineLabel({ ...line, qty: 1 })}`}
                  need={1}
                  onPick={(line) => {
                    addBonus(line);
                    setPicking(null);
                  }}
                />
              ) : (
                <button type="button" className="sale-add" onClick={() => setPicking("bonus")}>
                  + Añadir obsequio
                </button>
              )}
            </section>
          )}

          {!split && !swapsToSizer && (canSizerFlow || canRingsFlow) ? (
            <section className="sale-step">
              <h3>
                <span aria-hidden>3</span>
                Corregir el envío
              </h3>
              <p className="sale-hint">
                Úsalo si el paquete, enviado o por enviar, lleva otra cosa que la venta. Si solo te dieron la talla y todavía no hay guía, ponla en la venta.
                {offersSizerSwap
                  ? " Si no ha salido ni tiene guía y primero va el medidor, usa «Cambiar talla por medidor» en la pieza."
                  : ""}
              </p>
              <div className="oe-ship-choices">
                {canSizerFlow ? (
                  <button
                    type="button"
                    className={`sale-add ${flow === "sizer" ? "is-on" : ""}`}
                    aria-pressed={flow === "sizer"}
                    onClick={() => pickFlow("sizer")}
                  >
                    Va el medidor, no el anillo
                  </button>
                ) : null}
                {canRingsFlow ? (
                  <button
                    type="button"
                    className={`sale-add ${flow === "rings" ? "is-on" : ""}`}
                    aria-pressed={flow === "rings"}
                    onClick={() => pickFlow("rings")}
                  >
                    Va el anillo, no el medidor
                  </button>
                ) : null}
              </div>

              {canRingsFlow && order.status === "paid" && allSized && legHasGuide(sizerLeg) && !legHasGuide(ringsLeg) ? (
                <p className="sale-hint">
                  La talla ya está, pero la guía sigue en el medidor. Toca «Va el anillo, no el medidor» para
                  que esa guía sea la del anillo.
                </p>
              ) : null}
              {flow === "sizer" && effectiveTarget === "paid" ? (
                <p className="sale-hint">
                  La guía queda del medidor y lo siguiente es marcarlo en camino. Cuando llegue, se marca
                  entregado y sigue el anillo. La talla se conserva y el inventario no cambia.
                  {order.status === "sizer_transit" ? " El medidor vuelve a por enviar." : ""}
                  {order.alistar || order.enCurso
                    ? " Se quitan Alistado y Sigue en curso. La transportadora se conserva."
                    : " La transportadora se conserva."}
                </p>
              ) : null}
              {flow === "sizer" && effectiveTarget !== "paid" ? (
                <p className="sale-hint">
                  La talla se conserva y el inventario no cambia.{" "}
                  {effectiveTarget === "sizer_transit"
                    ? "Cuando llegue el medidor, márcalo entregado y después sigue el anillo."
                    : "Lo siguiente es enviar el anillo."}
                  {order.alistar || order.enCurso
                    ? " Se quitan Alistado y Sigue en curso. La transportadora se conserva."
                    : " La transportadora se conserva."}
                </p>
              ) : null}
              {flow === "rings" ? (
                <p className="sale-hint">
                  El pedido deja de llevar medidor.
                  {flowUnsized.length > 0 ? " La talla que elijas sale del inventario." : ""} La
                  transportadora se conserva. La guía queda de los anillos y después se marcan en camino.
                </p>
              ) : null}

              {flow && effectiveTarget ? (
                <div className="oe-picker">
                  <div className="sale-seg" role="tablist" aria-label="Cómo queda el envío">
                    {flowTargets.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={effectiveTarget === item.id}
                        className={effectiveTarget === item.id ? "is-on" : ""}
                        onClick={() => setFlowTarget(item.id)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>

                  {flowUnsized.map(({ item, index }) => {
                    const product = products[item.modelId as ModelId];
                    const picked = flowSizes[index] ?? 0;
                    return (
                      <div key={`${item.key}-${index}`}>
                        <p className="sale-label">
                          Talla · <strong>{commerceLineLabel({ ...item, size: 0, sizing: "kit", qty: item.qty })}</strong>
                        </p>
                        <div className="sale-sizes">
                          {(product?.sizes ?? []).map((size) => {
                            const sku = skuOf({ ...item, size, sizing: "self" });
                            const free = left(sku) + (picked === size ? item.qty : 0);
                            const reservable = canReserve && !item.bonus;
                            return (
                              <button
                                key={size}
                                type="button"
                                disabled={free < item.qty && !reservable}
                                onClick={() => setFlowSizes((current) => ({ ...current, [index]: size }))}
                                className={`sale-size ${picked === size ? "is-on" : ""}`}
                                aria-pressed={picked === size}
                                title={stock && free < item.qty ? "Agotada" : undefined}
                              >
                                {size}
                                {stock && free < item.qty ? <small>{reservable ? "sin stock" : "agotada"}</small> : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {reuseGuide ? <ReuseGuideNote tracking={reuseTracking} /> : null}
                  {originLeg?.status === "delivered" &&
                  (effectiveTarget === "in_transit" || effectiveTarget === "sizer_transit") ? (
                    <p className="sale-note oe-ship-warn">
                      Esa guía ya figura entregada. Al actualizar el rastreo, el pedido puede pasar a entregado.
                    </p>
                  ) : null}

                  {trackingNeeded || (flow === "rings" && !reuseTracking) ? (
                    <div className="sale-card">
                      <label className="sale-field">
                        <span>
                          {flow === "sizer"
                            ? "Guía del medidor"
                            : trackingNeeded
                              ? "Guía del anillo"
                              : "Guía del anillo (opcional)"}
                        </span>
                        <input
                          value={flowTracking}
                          onChange={(event) => setFlowTracking(event.target.value)}
                          placeholder="Número de guía"
                          inputMode="text"
                          autoComplete="off"
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}

          {!isCourtesyOrder(order) ? (
            <AddonSaleSection
              order={order}
              authorizedFetch={authorizedFetch}
              disabled={busy}
              stockReady={Boolean(stock)}
              onBusy={setAddonBusy}
              onDirty={setAddonDirty}
              onRefresh={() => {
                setReload((n) => n + 1);
                onAddonCreated();
              }}
              left={left}
              picker={(onPick, free) => (
                <PiecePicker
                  initialProduct="aero"
                  hideCombo
                  stockReady={Boolean(stock)}
                  left={free}
                  actionLabel={(line) => `Añadir · ${commerceLineLabel({ ...line, qty: 1 })}`}
                  need={1}
                  onPick={onPick}
                />
              )}
            />
          ) : null}
        </div>

        {split ? null : (
          <footer className="sale-foot">
            <dl className="sale-totals">
              <div>
                <dt>Sale del inventario</dt>
                <dd>{outCount}</dd>
              </div>
              <div>
                <dt>Vuelve al inventario</dt>
                <dd>{backCount}</dd>
              </div>
              <div>
                <dt>Total cobrado</dt>
                <dd>{formatMoney(order.totals.total)}</dd>
              </div>
            </dl>
            {bonusValue > 0 ? (
              <p className="oe-foot-note">Obsequios por {formatMoney(bonusValue)} en valor comercial, sin cobro.</p>
            ) : null}
            {shortCount > 0 ? (
              <p className="oe-foot-note">
                {shortCount === 1 ? "Una talla no tiene stock" : `${shortCount} tallas no tienen stock`}: al guardar te
                preguntamos si queda reservada.
              </p>
            ) : null}
            {error ? (
              <p className="sale-error" role="alert">
                {error}
              </p>
            ) : null}
            {reserveAsk && reserveAsk.key === draftKey ? (
              <div className="rounded-2xl bg-amber-50 p-4 text-amber-900" role="alertdialog" aria-label={reserveAsk.title}>
                <p className="text-[14px] font-medium">{reserveAsk.title}</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void save(true)} className="admin-cta h-11 flex-1">
                    Sí, dejar reservada
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReserveAsk(null)}
                    className="h-11 rounded-full bg-white px-5 text-[13px] text-[#1d1d1f]"
                  >
                    No
                  </button>
                </div>
              </div>
            ) : null}
            <button
              type="button"
              disabled={busy || addonBusy || addonDirty || changes === 0 || !stock || !flowReady}
              onClick={() => void save()}
              className="admin-cta sale-cta"
            >
              {busy ? <span className="btn-spin" aria-hidden /> : null}
              {busy
                ? "Guardando…"
                : changes === 0
                  ? "Sin cambios"
                  : !flowReady
                    ? flowUnsized.some(({ index }) => !(flowSizes[index] > 0))
                      ? "Falta la talla"
                      : "Falta la guía"
                    : addonDirty
                      ? "Termina o descarta el artículo"
                      : "Guardar cambios"}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}

function PiecePicker({
  initial,
  initialProduct,
  allowPending = false,
  hideCombo = false,
  stockReady,
  left,
  actionLabel,
  current,
  need,
  canReserve = false,
  onPick,
}: {
  initial?: OrderItem;
  initialProduct?: ProductPick;
  /** La pieza original esperaba el medidor: el anillo nuevo puede seguir sin talla. */
  allowPending?: boolean;
  /** «Añadir artículo» solo vende anillos y cases. */
  hideCombo?: boolean;
  stockReady: boolean;
  left: (sku: string) => number;
  actionLabel: (line: CartLine) => string;
  /** La pieza que ya tiene: no se ofrece como cambio. */
  current?: OrderItem;
  need: number;
  /** Founder: las tallas sin stock se pueden elegir y quedan reservadas. */
  canReserve?: boolean;
  onPick: (line: CartLine) => void;
}) {
  const start: ProductPick =
    initialProduct ??
    (initial ? (isAccessoryLine(initial) ? (initial.modelId as "case" | "combo") : (initial.modelId as ModelId)) : "aero");
  const [product, setProduct] = useState<ProductPick>(start);
  const [finishId, setFinishId] = useState<FinishId>(() => {
    const model = start === "case" || start === "combo" ? products.aero : products[start];
    const wanted = initial?.finishId as FinishId | undefined;
    return wanted && model.finishes.includes(wanted) ? wanted : model.finishes[0];
  });
  const [caseColorId, setCaseColorId] = useState<CaseColorId>(() =>
    initial && start === "case" && CASE_PRODUCT.colors.includes(initial.finishId as CaseColorId)
      ? (initial.finishId as CaseColorId)
      : CASE_PRODUCT.colors[0],
  );
  const [size, setSize] = useState<number | null>(null);

  const isCase = product === "case";
  const isCombo = product === "combo";
  const model = isCase || isCombo ? null : products[product];

  const draft: CartLine | null = isCase
    ? { key: caseLineKey(caseColorId), kind: "case", modelId: "case", finishId: caseColorId, size: 0, sizing: "self", qty: 1 }
    : isCombo
      ? { key: comboLineKey(), kind: "combo", modelId: "combo", finishId: COMBO_PRODUCT.variant, size: 0, sizing: "self", qty: 1 }
      : size === null
        ? null
        : size === PENDING_SIZE
          ? {
              key: cartLineKey(product as ModelId, finishId, PENDING_SIZE, "kit"),
              kind: "ring",
              modelId: product as ModelId,
              finishId,
              size: PENDING_SIZE,
              sizing: "kit",
              qty: 1,
            }
          : {
              key: cartLineKey(product as ModelId, finishId, size),
              kind: "ring",
              modelId: product as ModelId,
              finishId,
              size,
              sizing: "self",
              qty: 1,
            };
  const draftSku = draft ? skuOf(draft) : "";
  const same = Boolean(draft && current && samePiece(current, { ...draft, sku: draftSku }));
  const short = Boolean(draft && draftSku && left(draftSku) < need);
  const reservable = canReserve && draft?.kind === "ring";
  const enough = Boolean(draft) && (!short || reservable);

  return (
    <div className="oe-picker">
      <div className="sale-seg" role="tablist" aria-label="Producto">
        {catalog.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={product === item.id}
            className={product === item.id ? "is-on" : ""}
            onClick={() => {
              setProduct(item.id);
              setFinishId(products[item.id].finishes[0]);
              setSize(null);
            }}
          >
            {productTitle(item.id)}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={isCase} className={isCase ? "is-on" : ""} onClick={() => setProduct("case")}>
          Mora Case
        </button>
        {hideCombo ? null : (
          <button type="button" role="tab" aria-selected={isCombo} className={isCombo ? "is-on" : ""} onClick={() => setProduct("combo")}>
            Combo Regalo
          </button>
        )}
      </div>

      {isCombo ? (
        <p className="sale-label">
          Una sola referencia · <strong>{COMBO_PRODUCT.contents}</strong>
          {stockReady ? <> · quedan {left(skuOf({ kind: "combo", modelId: "combo", finishId: COMBO_PRODUCT.variant, size: 0 }))}</> : null}
        </p>
      ) : (
        <>
          <p className="sale-label">
            Color ·{" "}
            <strong>
              {isCase
                ? CASE_COLOR_LIST.find((item) => item.id === caseColorId)?.title
                : finishLabel(product as ModelId, finishId)}
            </strong>
          </p>
          <div className="sale-swatches">
            {isCase
              ? CASE_COLOR_LIST.map((item) => {
                  const free = left(`case__${item.id}`);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCaseColorId(item.id)}
                      className={`sale-swatch ${caseColorId === item.id ? "is-on" : ""} ${stockReady && free < 1 ? "is-out" : ""}`}
                      aria-pressed={caseColorId === item.id}
                      title={stockReady && free < 1 ? `${item.title} · agotado` : item.title}
                    >
                      <span style={{ background: item.swatch }} aria-hidden />
                      {item.title}
                    </button>
                  );
                })
              : (model?.finishes ?? []).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setFinishId(id);
                      setSize(null);
                    }}
                    className={`sale-swatch ${finishId === id ? "is-on" : ""}`}
                    aria-pressed={finishId === id}
                  >
                    <span style={{ background: finishes[id].swatch }} aria-hidden />
                    {finishLabel(product as ModelId, id)}
                  </button>
                ))}
          </div>
        </>
      )}

      {model ? (
        <>
          <p className="sale-label">Talla</p>
          <div className="sale-sizes">
            {model.sizes.map((item) => {
              const free = left(`${product}__${finishId}__${item}`);
              return (
                <button
                  key={item}
                  type="button"
                  disabled={free < need && !canReserve}
                  onClick={() => setSize(item)}
                  className={`sale-size ${size === item ? "is-on" : ""}`}
                  aria-pressed={size === item}
                  title={stockReady && free < need ? "Agotada" : undefined}
                >
                  {item}
                  {free >= need && free <= LOW_STOCK ? <small>quedan {free}</small> : null}
                  {stockReady && free < need ? <small>{canReserve ? "sin stock" : "agotada"}</small> : null}
                </button>
              );
            })}
            {allowPending ? (
              <button
                type="button"
                onClick={() => setSize(PENDING_SIZE)}
                className={`sale-size ${size === PENDING_SIZE ? "is-on" : ""}`}
                aria-pressed={size === PENDING_SIZE}
              >
                Medidor
                <small>sin talla aún</small>
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      <button
        type="button"
        className="sale-add"
        disabled={!draft || same || !enough || !stockReady}
        onClick={() => draft && onPick(draft)}
      >
        {!stockReady
          ? "Leyendo inventario…"
          : !draft
            ? allowPending
              ? "Elige la talla o Medidor"
              : "Elige la talla"
            : same
              ? "Es la misma pieza"
              : !enough
                ? "Sin stock"
                : actionLabel(draft)}
      </button>
    </div>
  );
}
