export type PaymentPolicy = {
  /** true = Bold, Addi y Sistecrédito cobran en producción. */
  live: boolean;
  /** true = el checkout ofrece Sistecrédito (si tiene llaves). Apagado por defecto. */
  sistecredito: boolean;
  updatedAt: number;
};

export const DEFAULT_PAYMENT_POLICY: PaymentPolicy = {
  live: true,
  sistecredito: false,
  updatedAt: 0,
};
