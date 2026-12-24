"use client";

import { getAnalytics, isSupported } from "firebase/analytics";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { getFirebaseApp } from "@/lib/firebase";

export function FirebaseAnalytics() {
  // El enlace de un regalo lleva un token privado: no se reporta a Analytics.
  const isGiftReceipt = usePathname().startsWith("/regalo");

  useEffect(() => {
    if (isGiftReceipt) return;
    void isSupported().then((supported) => {
      if (supported) {
        getAnalytics(getFirebaseApp());
      }
    });
  }, [isGiftReceipt]);

  return null;
}
