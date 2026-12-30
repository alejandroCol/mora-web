import { FieldValue } from "firebase-admin/firestore";
import { ridesWithParent } from "@/commerce/addonSale";
import {
  addressStamp,
  formatAddress,
  guideProviderLabel,
  guideRefs,
  planAddressChange,
  type AddressChangeRequest,
} from "@/commerce/addressChange";
import { COLLECTIONS } from "@/commerce/paths";
import { hasRingsGuide } from "@/commerce/splitPackage";
import type { DiscardedGuide, MoraOrder, ShippingSnapshot } from "@/commerce/types";
import { codigoDaneEnviaCiudad } from "@/lib/colombiaGeo";
import { adminDb } from "@/lib/firebaseAdmin";
import { serializeOrder } from "./orders";

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}

function text(raw: unknown, max: number, label: string) {
  const value = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (value.length > max) fail(`${label} es demasiado larga (máximo ${max} caracteres).`);
  return value;
}

/**
 * Cambia el destino en una transacción. Las ventas hijas que van en el mismo paquete reciben el
 * mismo destino. No recalcula totales ni cambia el estado del pedido.
 */
export async function changeOrderAddress(input: {
  orderId: string;
  actor: { uid: string; name?: string };
  body: AddressChangeRequest;
}): Promise<{ order: MoraOrder; warnings: string[] }> {
  const body = input.body ?? ({} as AddressChangeRequest);
  const address = {
    departamento: text(body.departamento, 80, "El departamento"),
    ciudad: text(body.ciudad, 80, "La ciudad"),
    direccion: text(body.direccion, 200, "La dirección"),
    referencia: text(body.referencia, 200, "La referencia"),
  };
  if (!codigoDaneEnviaCiudad(address.departamento, address.ciudad)) fail("Elige el departamento y la ciudad.");
  if (!address.direccion) fail("Escribe la dirección de entrega.");

  const db = adminDb();
  const orders = db.collection(COLLECTIONS.orders);
  const ref = orders.doc(input.orderId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("Pedido no encontrado.", 404);
    const order = serializeOrder(snap.id, snap.data()!);
    const now = Date.now();
    if ((order.guideLock?.until ?? 0) > now) {
      fail("Se está creando la guía de esta venta. Espera un momento y vuelve a intentar.", 409);
    }
    const plan = planAddressChange(order, { ...address, discard: body.discard === true });
    if (plan.blocker) fail(plan.blocker, 409);
    if (body.expectedGuide !== addressStamp(order)) {
      fail("La guía o el estado de la venta cambiaron. Cierra, revisa y vuelve a intentar.", 409);
    }
    if (body.discard === true && plan.discard === "blocked") fail(plan.discardNote, 409);
    if (plan.willDiscard && body.notShipped !== true) fail("Confirma que el paquete no ha salido.");
    if (!plan.changed && !plan.willDiscard) fail("El destino es el mismo.");

    // Las lecturas van antes de cualquier escritura.
    const children: MoraOrder[] = [];
    for (const id of order.meta?.addonOrderIds ?? []) {
      const childSnap = await tx.get(orders.doc(id));
      if (!childSnap.exists) continue;
      const child = serializeOrder(childSnap.id, childSnap.data()!);
      if (child.status === "cancelled" || child.status === "delivered") continue;
      if (ridesWithParent(child) && child.meta?.addonOf?.orderId === order.id) children.push(child);
    }

    // Paquetes aparte: los que no tienen guía cambian con este; de los demás se avisa.
    const siblings: MoraOrder[] = [];
    const warnings: string[] = [];
    for (const part of order.meta?.splitOut ?? []) {
      const siblingSnap = await tx.get(orders.doc(part.childId));
      if (!siblingSnap.exists) continue;
      const sibling = serializeOrder(siblingSnap.id, siblingSnap.data()!);
      if (sibling.status === "cancelled" || sibling.status === "delivered") continue;
      if ((sibling.guideLock?.until ?? 0) > now) {
        fail(`Se está creando la guía de ${sibling.orderNumber}. Espera un momento y vuelve a intentar.`, 409);
      }
      if (sibling.status !== "paid" || hasRingsGuide(sibling)) {
        warnings.push(`${sibling.orderNumber} ya tiene guía o salió: sigue con la dirección anterior. Revísalo.`);
      } else {
        siblings.push(sibling);
      }
    }

    const del = FieldValue.delete();
    const destination = (shipping: ShippingSnapshot) => ({
      "shipping.departamento": address.departamento,
      "shipping.ciudad": address.ciudad,
      "shipping.direccion": address.direccion,
      "shipping.referencia": address.referencia || del,
      // Cambió el destino original: la clienta deja de ver la guía extra.
      customerGuideId: del,
      ...(plan.cityChanged && !plan.departed && shipping.deliveryEstimate !== undefined
        ? { "shipping.deliveryEstimate": del }
        : {}),
    });

    const discarded: DiscardedGuide | null = plan.discarded
      ? {
          ...plan.discarded,
          at: now,
          by: input.actor.uid,
          ...(input.actor.name ? { byName: input.actor.name } : {}),
        }
      : null;
    const discardNote =
      discarded && plan.live
        ? plan.live.provider === "mora"
          ? ` Guía descartada: bota el ${guideRefs(plan.live)}.`
          : ` Guía descartada: anula ${guideRefs(plan.live)} en ${guideProviderLabel(plan.live.provider)}.`
        : plan.live && plan.discard !== "none"
          ? " La guía vigente no cambia."
          : "";
    const timeline = [
      ...order.timeline,
      {
        status: order.status,
        at: now,
        by: input.actor.uid,
        note: `${`Destino editado${input.actor.name ? ` por ${input.actor.name}` : ""}: ${formatAddress(
          order.shipping,
        )} → ${formatAddress(plan.shipping)}`.replace(/\.+$/, "")}.${discardNote}${warnings.map((row) => ` ${row}`).join("")}`.slice(0, 600),
      },
    ];

    const patch: Record<string, unknown> = { ...destination(order.shipping), timeline, updatedAt: now };
    for (const field of plan.removedShippingFields) patch[`shipping.${field}`] = del;
    const next: MoraOrder = { ...order, shipping: plan.shipping, timeline, updatedAt: now };
    delete next.customerGuideId;

    if (discarded) {
      const counter = plan.leg === "sizer" ? "sizerGuidesVoided" : "ringsGuidesVoided";
      if (plan.shipments) patch[`shipments.${plan.leg}`] = del;
      else patch.shipments = del;
      for (const key of plan.emailKeys) patch[`emails.${key}`] = del;
      patch[`meta.${counter}`] = FieldValue.increment(1);
      patch["meta.shipCorrected"] = del;
      patch.discardedGuides = [...(order.discardedGuides ?? []), discarded];
      patch.alistar = del;
      patch.enCurso = del;

      next.shipments = plan.shipments;
      next.emails = { ...order.emails };
      for (const key of plan.emailKeys) delete next.emails[key];
      next.meta = { ...order.meta, [counter]: (order.meta?.[counter] ?? 0) + 1 };
      delete next.meta.shipCorrected;
      next.discardedGuides = patch.discardedGuides as DiscardedGuide[];
      delete next.alistar;
      delete next.enCurso;
    }

    tx.update(ref, patch);
    for (const child of children) {
      tx.update(orders.doc(child.id), {
        ...destination(child.shipping),
        updatedAt: now,
        timeline: [
          ...child.timeline,
          { status: child.status, at: now, by: input.actor.uid, note: `Destino editado en ${order.orderNumber}` },
        ],
      });
    }
    for (const sibling of siblings) {
      tx.update(orders.doc(sibling.id), {
        ...destination(sibling.shipping),
        updatedAt: now,
        timeline: [
          ...sibling.timeline,
          { status: sibling.status, at: now, by: input.actor.uid, note: `Destino editado en ${order.orderNumber}` },
        ],
      });
    }
    return { order: next, warnings };
  });
}
