import { CashFlowView } from "@/components/admin/finance/gastos/CashFlowView";

export default async function FlujoDeCajaPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const from = typeof params.from === "string" ? params.from : undefined;
  const to = typeof params.to === "string" ? params.to : undefined;
  return <CashFlowView initialFrom={from} initialTo={to} />;
}
