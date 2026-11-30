export type InvoiceStatus = "pending" | "success" | "failed" | "skipped";

export type InvoiceSnapshot = {
  status: InvoiceStatus;
  prefix?: string;
  documentNumber?: string;
  resolutionNumber?: string;
  cufe?: string;
  /** Fecha del documento ante la DIAN (Bogotá, AAAA-MM-DD). La pide la nota crédito. */
  issuedOn?: string;
  pdfUrl?: string;
  error?: string;
  skippedReason?: string;
  attemptedAt?: number;
  finalizedAt?: number;
};

export type InvoiceEmitResult = {
  attempted: boolean;
  snapshot: InvoiceSnapshot;
};
