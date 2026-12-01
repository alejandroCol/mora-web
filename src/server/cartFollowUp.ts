import { CART_FOLLOW_UP_GAP_MS, CART_FOLLOW_UP_TEMPLATE } from "@/commerce/cartFollowUp";
import { getAbandonedCart, markCartFollowUp } from "./abandonedCarts";
import { addCrmNote, loadCrmSettings } from "./crm";
import {
  conversationIdFromPhone,
  getConversation,
  sendWhatsAppTemplate,
  updateConversation,
} from "./whatsapp";

/**
 * Manda la plantilla de acompañamiento desde el número del CRM y deja el
 * carrito en seguimiento. Si la persona responde, el chat sigue en Ventas.
 */
export async function sendCartFollowUp(sessionId: string, staff: { uid: string; name: string }) {
  const cart = await getAbandonedCart(sessionId);
  if (!cart) throw Object.assign(new Error("Carrito no encontrado."), { status: 404 });
  if (cart.status === "recovered") throw new Error("Ese carrito ya se convirtió en pedido.");
  if (cart.status === "dismissed") throw new Error("Ese carrito está archivado.");
  const digits = (cart.customer.phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) throw new Error("Este carrito no tiene un WhatsApp válido.");
  if (cart.followUp && Date.now() - cart.followUp.sentAt < CART_FOLLOW_UP_GAP_MS) {
    throw new Error("Ya le enviaste el acompañamiento hace poco. Espera al menos 12 horas.");
  }

  const phone = conversationIdFromPhone(digits);
  const settings = await loadCrmSettings();
  const registered = settings.templates.find((item) => item.name === CART_FOLLOW_UP_TEMPLATE.name);
  const name = `${cart.customer.firstName ?? ""} ${cart.customer.lastName ?? ""}`.trim().replace(/\s+/g, " ");
  const first = name.split(" ")[0] || "—";
  const variables = registered?.variables ?? CART_FOLLOW_UP_TEMPLATE.variables;
  const existing = await getConversation(phone);

  try {
    await sendWhatsAppTemplate({
      phone,
      name: CART_FOLLOW_UP_TEMPLATE.name,
      language: registered?.language || CART_FOLLOW_UP_TEMPLATE.language,
      params: Array.from({ length: variables }, () => first),
      preview: registered?.body || CART_FOLLOW_UP_TEMPLATE.body,
      billingCategory: registered?.billingCategory ?? CART_FOLLOW_UP_TEMPLATE.billingCategory,
      by: staff.uid,
      byName: staff.name,
      claim: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    throw Object.assign(
      new Error(
        `WhatsApp no envió el acompañamiento${message ? `: ${message}` : "."} Revisa que la plantilla «${CART_FOLLOW_UP_TEMPLATE.name}» esté aprobada en Meta.`,
      ),
      { status: 400 },
    );
  }

  if (!existing) {
    await updateConversation(phone, { name: name || phone, desk: "sales", status: "new", source: "site" });
  } else if (name && (!existing.name || existing.name === existing.phone)) {
    await updateConversation(phone, { name });
  }
  await addCrmNote({
    phone,
    text: `${staff.name} envió el acompañamiento del carrito abandonado.`,
    by: staff.uid,
    byName: staff.name,
    kind: "system",
  }).catch(() => undefined);

  const next = await markCartFollowUp(cart.id, staff.uid);
  return { cart: next, conversationId: phone };
}
