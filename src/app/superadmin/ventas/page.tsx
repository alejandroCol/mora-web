import { Suspense } from "react";
import { VentasBoard } from "@/components/admin/VentasBoard";
import { BrandLoader } from "@/components/brand/BrandLoader";

export default function VentasPage() {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-[50vh] place-items-center">
          <BrandLoader label="Ventas" />
        </div>
      }
    >
      <VentasBoard />
    </Suspense>
  );
}
