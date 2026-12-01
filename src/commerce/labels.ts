import type { OrderChannel, OrderStatus, PaymentMethod, PaymentStatus } from "./types";

export const ORDER_CHANNEL_LABEL: Record<OrderChannel, string> = {
  online: "Web",
  manual: "Manual",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: "Esperando pago",
  paid: "Pedido pagado",
  sizer_transit: "Medidor en camino",
  in_transit: "Pedido en camino",
  delivered: "Pedido entregado",
  cancelled: "Pedido cancelado",
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  bold: "Pago en línea",
  wompi: "Pago en línea",
  addi: "Addi",
  sistecredito: "Sistecrédito",
  transferencia: "Transferencia",
  efectivo: "Efectivo",
  datafono: "Datáfono",
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobado",
  declined: "Rechazado",
  voided: "Anulado",
  error: "Error",
};

export const DOCUMENT_TYPES = [
  { value: "CC", label: "Cédula" },
  { value: "CE", label: "Cédula de extranjería" },
  { value: "PA", label: "Pasaporte" },
  { value: "NIT", label: "NIT" },
] as const;
