import Link from "next/link";
import { adminOrderPath } from "@/commerce/manualSale";
import type { MoritaOrderCard as Order } from "@/commerce/morita";
import { formatMoney } from "@/lib/catalog";

const day = new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeZone: "America/Bogota" });

/** Detalle de una venta encontrada por Morita, con acceso directo a ella en Ventas. */
export function MoritaOrderCard({ order }: { order: Order }) {
  const noContact = !order.document && !order.phone && !order.address;
  const customer = [
    order.name,
    order.document,
    order.phone,
    [order.address, order.city].filter(Boolean).join(", "),
  ].filter(Boolean);

  return (
    <article className="w-full max-w-md self-start break-words rounded-2xl border border-black/10 p-4 text-[13px] leading-5">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">{order.number}</p>
          <p className="text-[var(--admin-muted)]">{day.format(order.createdAt)}</p>
        </div>
        <span className="rounded-full bg-black/[0.06] px-2.5 py-1 text-right text-[12px]">{order.status}</span>
      </header>

      <div className="mt-3 border-t border-black/10 pt-3">
        {order.pieces.map((piece, i) => (
          <p key={i}>{piece}</p>
        ))}
        <p className="mt-1 font-semibold">{formatMoney(order.total)}</p>
      </div>

      <div className="mt-3 border-t border-black/10 pt-3">
        {customer.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
        {noContact ? <p className="text-[var(--admin-muted)]">Datos de contacto en la venta.</p> : null}
      </div>

      {order.guides.length ? (
        <div className="mt-3 border-t border-black/10 pt-3 text-[var(--admin-muted)]">
          {order.guides.map((guide) => (
            <p key={guide.title}>
              {guide.title}: <span className="text-black">{guide.number}</span>
              {guide.carrier ? ` · ${guide.carrier}` : ""}
            </p>
          ))}
        </div>
      ) : null}

      <Link
        href={adminOrderPath(order.id)}
        className="mt-3 grid h-10 place-items-center rounded-full bg-black text-[14px] font-medium text-white"
      >
        Ir a la venta
      </Link>
    </article>
  );
}
