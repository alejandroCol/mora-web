import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  type DocumentData,
  type DocumentSnapshot,
  type FirestoreError,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { COLLECTIONS } from "@/commerce/paths";
import type { WhatsAppConversation, WhatsAppMessage } from "@/growth/types";
import { getFirebaseDb } from "@/lib/firebase";

/**
 * El CRM escucha Firestore en vivo desde el navegador en vez de preguntar cada pocos
 * segundos. Firestore avisa de cada documento que cambia (mensaje nuevo, asignación,
 * estado, leído), sin depender de horas ni relojes: un mensaje que Meta entrega tarde
 * llega igual. Si se corta la red, el SDK reconecta solo y entrega lo que faltó.
 *
 * Las reglas (`firestore.rules`, `isCrmStaff`) limitan la lectura al equipo activo con
 * permiso de WhatsApp. Aquí nunca se escribe: todo cambio sigue pasando por la API.
 */

/** Chats en la ventana en vivo. Igual que `CONVERSATION_PAGE` del servidor. */
export const LIVE_CONVERSATIONS = 200;

export type LiveStatus = "connecting" | "live" | "offline" | "error";

export type LivePage<T> = {
  items: T[];
  hasMore: boolean;
  /** Viene de la memoria del SDK (sin servidor): la red está caída o volviendo. */
  fromCache: boolean;
};

export type LiveDoc<T> = {
  item: T | null;
  fromCache: boolean;
};

function row<T>(snap: QueryDocumentSnapshot<DocumentData> | DocumentSnapshot<DocumentData>): T {
  return { id: snap.id, ...(snap.data() as Omit<T, "id">) } as T;
}

function conversationsCol() {
  return collection(getFirebaseDb(), COLLECTIONS.whatsappConversations);
}

/** Los `pageSize` chats más recientes, en vivo. Pide uno más para saber si hay anteriores. */
export function listenConversations(
  pageSize: number,
  onData: (page: LivePage<WhatsAppConversation>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  const q = query(conversationsCol(), orderBy("lastAt", "desc"), limit(pageSize + 1));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      onData({
        items: snap.docs.slice(0, pageSize).map((item) => row<WhatsAppConversation>(item)),
        hasMore: snap.docs.length > pageSize,
        fromCache: snap.metadata.fromCache,
      });
    },
    onError,
  );
}

/** Un chat concreto, en vivo: el abierto puede no estar entre los 200 más recientes. */
export function listenConversation(
  conversationId: string,
  onData: (value: LiveDoc<WhatsAppConversation>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  return onSnapshot(
    doc(conversationsCol(), conversationId),
    { includeMetadataChanges: true },
    (snap) => {
      onData({
        item: snap.exists() ? row<WhatsAppConversation>(snap) : null,
        fromCache: snap.metadata.fromCache,
      });
    },
    onError,
  );
}

/** La página más reciente del hilo, en orden cronológico (como la API). */
export function listenMessages(
  conversationId: string,
  pageSize: number,
  onData: (page: LivePage<WhatsAppMessage>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  const q = query(
    collection(doc(conversationsCol(), conversationId), "messages"),
    orderBy("at", "desc"),
    limit(pageSize + 1),
  );
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      onData({
        items: snap.docs
          .slice(0, pageSize)
          .map((item) => row<WhatsAppMessage>(item))
          .reverse(),
        hasMore: snap.docs.length > pageSize,
        fromCache: snap.metadata.fromCache,
      });
    },
    onError,
  );
}

/** Mensaje para el equipo según por qué se cayó la escucha. */
export function liveFailureMessage(error: FirestoreError | null) {
  if (!error) return "";
  if (error.code === "permission-denied") {
    return "Tu acceso al CRM cambió. Cierra sesión y vuelve a entrar.";
  }
  if (error.code === "unauthenticated") {
    return "Tu sesión caducó. Vuelve a entrar.";
  }
  return "Sin conexión en vivo. Reintentando…";
}
