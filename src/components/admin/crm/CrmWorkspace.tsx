"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { FirestoreError, Unsubscribe } from "firebase/firestore";
import type { GiftRecord } from "@/commerce/gifts";
import type {
  AbandonedCart,
  MoraOrder,
} from "@/commerce/types";
import type {
  CrmChannel,
  CrmDesk,
  CrmNote,
  CrmSeller,
  CrmSettings,
  MoraLead,
  WhatsAppConversation,
  WhatsAppMessage,
  WhatsAppUsageReport,
} from "@/growth/types";
import { CHANNEL_LABEL, channelOf, conversationHandle, conversationTitle } from "@/crm/channel";
import { playMoraChime, unlockMoraChime } from "@/crm/chime";
import { crmCounts } from "@/crm/counts";
import { DESK_LABEL, isCrmDesk, isSnoozed, needsReply } from "@/crm/labels";
import {
  LIVE_CONVERSATIONS,
  listenConversation,
  listenConversations,
  listenMessages,
  type LiveDoc,
  type LivePage,
  type LiveStatus,
} from "@/crm/live";
import { documentMimeOf, WHATSAPP_CAPTION_MAX } from "@/crm/media";
import { orderDataFromChat, type OrderData } from "@/crm/orderData";
import { referralKindLabel } from "@/crm/referral";
import { CRM_SEARCH_MIN, foldSearch } from "@/crm/search";
import { leavesGap, mergeMessages, THREAD_OLDER_PAGE, THREAD_PAGE } from "@/crm/thread";
import { looksLikeVideo } from "@/crm/jpeg";
import { uploadReplyMedia } from "@/crm/uploadReplyMedia";
import { uploadDocument, uploadVideo, videoNeedsServer, type VideoUploadProgress } from "@/crm/videoUpload";
import { useAdminAuth } from "../AdminAuth";
import { GiftForm } from "../GiftForm";
import { ManualSaleForm, type ManualSaleHandle } from "../ManualSaleForm";
import { CrmBoard } from "./CrmBoard";
import { CrmComposer } from "./CrmComposer";
import { CrmContactPanel } from "./CrmContactPanel";
import { CrmInboxList, type ChannelFilter } from "./CrmInboxList";
import { CrmNewChat } from "./CrmNewChat";
import { CrmSettingsPanel } from "./CrmSettings";
import { CrmThread } from "./CrmThread";
import { CrmUsagePanel } from "./CrmUsagePanel";
import { useLiveSource } from "./useCrmLive";

type Connection = {
  ready: boolean;
  displayNumber: string;
  webhook: string;
  welcome: boolean;
  welcomeText?: string;
  twoStep?: boolean;
  twoStepSetAt?: number;
  webhookDebug?: {
    lastPostAt: number;
    lastIngestAt: number;
    lastMessageCount: number;
    lastFrom: string;
    lastError: string;
    signatureProvenFor?: string;
  };
};

type InstagramConnection = {
  ready: boolean;
  username: string;
  humanAgent: boolean;
};

/** Respuesta de `/api/admin/crm` (con `?meta=1` llega sin chats). */
type WorkspacePayload = {
  ok?: boolean;
  conversations?: WhatsAppConversation[];
  hasMore?: boolean;
  sellers?: CrmSeller[];
  settings?: CrmSettings;
  connection?: Connection;
  instagram?: InstagramConnection;
};

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

function readOnline() {
  return navigator.onLine;
}

function subscribeList(
  _key: string,
  onData: (page: LivePage<WhatsAppConversation>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  return listenConversations(LIVE_CONVERSATIONS, onData, onError);
}

function subscribeConversation(
  key: string,
  onData: (value: LiveDoc<WhatsAppConversation>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  return listenConversation(key, onData, onError);
}

function subscribeMessages(
  key: string,
  onData: (page: LivePage<WhatsAppMessage>) => void,
  onError: (error: FirestoreError) => void,
): Unsubscribe {
  return listenMessages(key, THREAD_PAGE, onData, onError);
}

/** Si en este tiempo no llegó la lista en vivo, se trae por API para no dejar la pantalla vacía. */
const LIVE_FIRST_SNAPSHOT_MS = 10_000;
/** Con la escucha caída, la lista se pide por API cada tanto hasta que vuelva. */
const FALLBACK_POLL_MS = 30_000;
/** Con la escucha del chat abierto caída, su hilo se pide por API con este ritmo. */
const THREAD_FALLBACK_POLL_MS = 10_000;
/** Sonda barata (1 chat por API) que comprueba que lo en vivo va al día. */
const PROBE_EVERY_MS = 5 * 60_000;
/** Tras esta ausencia de la pestaña, al volver se pasa la sonda. */
const PROBE_AFTER_HIDDEN_MS = 30_000;
/** Tirar para actualizar: cuánto se espera la foto fresca en vivo antes de ir por API. */
const REFRESH_WAIT_MS = 8000;
/** El costo del mes se cachea 15 min en el servidor: pedirlo más seguido no cambia nada. */
const USAGE_EVERY_MS = 15 * 60_000;

type Filter = "all" | "mine" | "unassigned" | "unread" | "today" | "waiting" | "resolved" | "reply" | "snoozed";
type View = "inbox" | "board";
type Pane = "list" | "thread" | "ficha";

export type CrmContactState = {
  conversation: WhatsAppConversation | null;
  lead: MoraLead | null;
  orders: MoraOrder[];
  carts: AbandonedCart[];
  notes: CrmNote[];
  /** Piezas regaladas a esta persona desde este chat. */
  gifts: GiftRecord[];
  /** La misma persona en el otro canal (mismo celular). */
  otherChat: { id: string; channel: CrmChannel } | null;
  windowOpen: boolean;
  windowClosesAt: number | null;
};

/** Suma los chats que aún no están; los que ya están se quedan como van (el refresco los pone al día). */
function addMissing(current: WhatsAppConversation[], more: WhatsAppConversation[]) {
  const have = new Set(current.map((item) => item.id));
  const fresh = more.filter((item) => !have.has(item.id));
  return fresh.length ? [...current, ...fresh] : current;
}

function matchesQuery(item: WhatsAppConversation, folded: string) {
  const handle = folded.replace(/^@/, "");
  const digits = folded.replace(/\D/g, "");
  return (
    foldSearch(item.name ?? "").includes(folded) ||
    (digits.length >= 3 && (item.phone ?? "").includes(digits)) ||
    (handle !== "" && foldSearch(item.igUsername ?? "").includes(handle)) ||
    foldSearch(item.lastMessage ?? "").includes(folded) ||
    foldSearch(item.assignedName ?? "").includes(folded)
  );
}

const SALES_FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "reply", label: "Te toca" },
  { id: "today", label: "Hoy" },
  { id: "snoozed", label: "Dormidos" },
  { id: "mine", label: "Míos" },
  { id: "unassigned", label: "Libres" },
];

const SUPPORT_FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Abiertos" },
  { id: "waiting", label: "Esperando" },
  { id: "resolved", label: "Resueltos" },
  { id: "mine", label: "Míos" },
  { id: "unassigned", label: "Sin dueño" },
];

export function CrmWorkspace() {
  const { authorizedFetch, me, can, user } = useAdminAuth();
  const router = useRouter();
  const search = useSearchParams();
  const [desk, setDesk] = useState<CrmDesk>(() => {
    const wanted = search.get("desk");
    return isCrmDesk(wanted) ? wanted : "sales";
  });
  const [view, setView] = useState<View>("inbox");
  const [filter, setFilter] = useState<Filter>("all");
  const [channel, setChannel] = useState<ChannelFilter>("all");
  const [query, setQuery] = useState("");
  const [pane, setPane] = useState<Pane>(search.get("c") ? "thread" : "list");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sale, setSale] = useState(false);
  const [saleGift, setSaleGift] = useState(false);
  // Celular: la venta se esconde para leer el chat sin perder lo escrito.
  const [salePeek, setSalePeek] = useState(false);
  const saleForm = useRef<ManualSaleHandle>(null);
  const [gift, setGift] = useState(false);
  // `?nuevo=<celular>&nombre=<nombre>` (p. ej. desde Creadores) abre «Nuevo chat» ya lleno.
  const [newChat, setNewChat] = useState<{ phone: string; name: string } | null>(() =>
    search.get("nuevo") !== null ? { phone: search.get("nuevo") ?? "", name: search.get("nombre") ?? "" } : null,
  );
  const [newChatBusy, setNewChatBusy] = useState(false);
  const [newChatError, setNewChatError] = useState("");
  const [conversations, setConversations] = useState<WhatsAppConversation[]>([]);
  const [loaded, setLoaded] = useState(false);
  // El inbox refresca los 200 más recientes; los chats más viejos llegan por página o por búsqueda.
  const [serverHasMore, setServerHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [found, setFound] = useState<{ q: string; ids: string[]; snippets: Record<string, string> } | null>(null);
  const extraIds = useRef(new Set<string>());
  const pageCursor = useRef<string | null>(null);
  const pagedOlder = useRef(false);
  const moreBusy = useRef(false);
  const [sellers, setSellers] = useState<CrmSeller[]>([]);
  const [settings, setSettings] = useState<CrmSettings | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [instagram, setInstagram] = useState<InstagramConnection | null>(null);
  const [usage, setUsage] = useState<WhatsAppUsageReport | null>(null);
  const [activeId, setActiveId] = useState<string | null>(search.get("c"));
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [contact, setContact] = useState<CrmContactState | null>(null);
  const [error, setError] = useState("");
  const heard = useRef<Map<string, number> | null>(null);
  // Las respuestas llegan tarde: se descartan si ya se cambió de chat.
  const activeRef = useRef<string | null>(activeId);
  const messagesRef = useRef<WhatsAppMessage[]>([]);
  const loadedFor = useRef<string | null>(null);
  const contactAt = useRef(-1);
  const olderBusy = useRef(false);
  // Lista en vivo: estado, refresco forzado y sonda de integridad.
  const [liveEpoch, setLiveEpoch] = useState(0);
  const liveEpochRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const refreshWaiter = useRef<{ epoch: number; resolve: () => void } | null>(null);
  const conversationsRef = useRef<WhatsAppConversation[]>([]);
  const loadedRef = useRef(false);
  const listStatusRef = useRef<LiveStatus>("connecting");
  const markReadBusy = useRef<string | null>(null);
  const probeBusy = useRef(false);
  const hiddenSince = useRef<number | null>(null);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  const showMessages = useCallback((next: WhatsAppMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const addMessages = useCallback(
    (sent: WhatsAppMessage[]) => showMessages(mergeMessages(messagesRef.current, sent)),
    [showMessages],
  );

  /** Lo que el equipo puede escuchar en vivo (las reglas de Firestore exigen lo mismo). */
  const liveOn = Boolean(user) && can("whatsapp");

  /**
   * Pone en pantalla la ventana de los 200 chats más recientes, venga en vivo o por API.
   * Los que ya no están en la ventana se quedan solo si llegaron por página o búsqueda.
   */
  const applyList = useCallback((list: WhatsAppConversation[], hasMore: boolean) => {
    loadedRef.current = true;
    setLoaded(true);
    if (heard.current) {
      const prev = heard.current;
      if (
        list.some(
          (item) => item.lastDirection === "in" && item.lastAt > (prev.get(item.id) ?? 0),
        )
      ) {
        playMoraChime();
      }
    }
    heard.current = new Map(list.map((item) => [item.id, item.lastAt]));
    setConversations((current) => {
      const fresh = new Set(list.map((item) => item.id));
      return [...list, ...current.filter((item) => !fresh.has(item.id) && extraIds.current.has(item.id))];
    });
    if (!pagedOlder.current) {
      pageCursor.current = list.at(-1)?.id ?? null;
      setServerHasMore(hasMore);
    }
  }, []);

  const applyMeta = useCallback((data: WorkspacePayload) => {
    setSellers(data.sellers ?? []);
    setSettings(data.settings ?? null);
    if (data.connection) setConnection(data.connection);
    if (data.instagram) setInstagram(data.instagram);
  }, []);

  /** Vendedores, ajustes y conexión. Barato: no lee los chats. */
  const loadMeta = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/crm?meta=1").catch(() => null);
    const data = (await res?.json().catch(() => null)) as WorkspacePayload | null;
    if (!data?.ok) return false;
    applyMeta(data);
    return true;
  }, [applyMeta, authorizedFetch]);

  /** Todo por API (200 chats + meta). Es el respaldo cuando lo en vivo no responde. */
  const loadWorkspace = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/crm").catch(() => null);
    const data = (await res?.json().catch(() => null)) as WorkspacePayload | null;
    if (!data?.ok) return false;
    applyList(data.conversations ?? [], Boolean(data.hasMore));
    applyMeta(data);
    return true;
  }, [applyList, applyMeta, authorizedFetch]);

  /** Tras una acción propia lo en vivo refleja el cambio solo; si está caído, se pide por API. */
  const settle = useCallback(() => {
    if (listStatusRef.current !== "live") void loadWorkspace();
  }, [loadWorkspace]);

  // El costo del mes lo calcula el servidor y lo cachea 15 min para todo el equipo.
  const loadUsage = useCallback(
    async (fresh = false) => {
      const res = await authorizedFetch(`/api/admin/crm/usage${fresh ? "?fresh=1" : ""}`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as { ok?: boolean; usage?: WhatsAppUsageReport } | null;
      if (data?.ok && data.usage) setUsage(data.usage);
    },
    [authorizedFetch],
  );

  useEffect(() => {
    const start = window.setTimeout(() => void loadUsage(), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadUsage();
    }, USAGE_EVERY_MS);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [loadUsage]);

  /** Lista de chats en vivo. Cualquier cambio en un chat llega por aquí, sin relojes de por medio. */
  const listHealth = useLiveSource<LivePage<WhatsAppConversation>>({
    key: liveOn ? "conversations" : null,
    epoch: liveEpoch,
    subscribe: subscribeList,
    onData: (page, context) => {
      // Sin red y sin nada en memoria: mejor el esqueleto que «no hay chats».
      if (page.fromCache && page.items.length === 0 && !loadedRef.current) return;
      applyList(page.items, page.hasMore);
      const waiter = refreshWaiter.current;
      if (!page.fromCache && waiter && waiter.epoch === context.epoch) {
        refreshWaiter.current = null;
        waiter.resolve();
      }
    },
  });
  useEffect(() => {
    listStatusRef.current = listHealth.status;
  }, [listHealth.status]);

  // Al abrir: meta por API (barato) y, si lo en vivo tarda, la lista por API para no esperar en blanco.
  useEffect(() => {
    if (!liveOn) return;
    const start = window.setTimeout(() => void loadMeta(), 0);
    const fallback = window.setTimeout(() => {
      if (!loadedRef.current) void loadWorkspace();
    }, LIVE_FIRST_SNAPSHOT_MS);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(fallback);
    };
  }, [liveOn, loadMeta, loadWorkspace]);

  // Escucha caída (permisos, sesión, red rara): la lista sigue llegando por API mientras reintenta.
  useEffect(() => {
    if (listHealth.status !== "error") return;
    const start = window.setTimeout(() => void loadWorkspace(), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadWorkspace();
    }, FALLBACK_POLL_MS);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [listHealth.status, loadWorkspace]);

  // Los ajustes muestran el estado del webhook: se refrescan al abrirlos, no cada pocos segundos.
  useEffect(() => {
    if (!settingsOpen) return;
    const start = window.setTimeout(() => void loadMeta(), 0);
    return () => window.clearTimeout(start);
  }, [settingsOpen, loadMeta]);

  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true);

  /**
   * Sonda de integridad: pide por API el chat más reciente (1 lectura) y lo compara con
   * lo que ve la escucha. Si lo en vivo va atrás y sigue atrás tras unos segundos, se
   * vuelve a suscribir desde cero. Corre cada 5 min, al volver a la pestaña y al volver la red.
   */
  const probe = useCallback(async () => {
    if (probeBusy.current || listStatusRef.current !== "live") return;
    probeBusy.current = true;
    try {
      const res = await authorizedFetch("/api/admin/crm/conversations?limit=1").catch(() => null);
      const data = (await res?.json().catch(() => null)) as { ok?: boolean; conversations?: WhatsAppConversation[] } | null;
      const top = data?.ok ? data.conversations?.[0] : undefined;
      if (!top) return;
      const behind = () => {
        const local = conversationsRef.current.find((item) => item.id === top.id);
        return (
          !local ||
          (local.lastAt ?? 0) < (top.lastAt ?? 0) ||
          local.lastMessage !== top.lastMessage ||
          local.lastDirection !== top.lastDirection
        );
      };
      if (!behind()) return;
      // Lo en vivo puede venir unos milisegundos detrás de la API: se le da un respiro.
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      if (behind() && listStatusRef.current === "live") {
        console.warn("[crm live] la lista iba atrasada; se vuelve a suscribir");
        liveEpochRef.current += 1;
        setLiveEpoch(liveEpochRef.current);
      }
    } finally {
      probeBusy.current = false;
    }
  }, [authorizedFetch]);

  /** Marca leído el chat abierto. Lo en vivo trae el `unread` en 0 y no se vuelve a pedir. */
  const markRead = useCallback(
    async (id: string) => {
      if (markReadBusy.current === id) return;
      markReadBusy.current = id;
      try {
        await authorizedFetch(`/api/admin/whatsapp/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ unread: 0 }),
        });
      } finally {
        markReadBusy.current = null;
      }
    },
    [authorizedFetch],
  );

  useEffect(() => {
    if (!liveOn) return;
    const every = window.setInterval(() => {
      if (document.hidden) return;
      void probe();
      // Plantillas, respuestas, vendedores y conexión los puede cambiar otra persona o Meta.
      void loadMeta();
    }, PROBE_EVERY_MS);
    const onVisibility = () => {
      if (document.hidden) {
        hiddenSince.current = Date.now();
        return;
      }
      const away = hiddenSince.current ? Date.now() - hiddenSince.current : 0;
      hiddenSince.current = null;
      if (away >= PROBE_AFTER_HIDDEN_MS) {
        void probe();
        void loadMeta();
      }
      // Lo que entró al chat abierto mientras la pestaña estaba oculta se marca leído al volver.
      const open = conversationsRef.current.find((item) => item.id === activeRef.current);
      if (open && open.unread > 0) void markRead(open.id);
    };
    const onOnline = () => void probe();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [liveOn, loadMeta, markRead, probe]);

  const loadContact = useCallback(
    async (id: string) => {
      const res = await authorizedFetch(`/api/admin/crm/contacts/${id}`);
      const dossier = (await res.json()) as { ok?: boolean } & Partial<CrmContactState>;
      if (!dossier.ok || activeRef.current !== id) return;
      setContact({
        conversation: dossier.conversation ?? null,
        lead: dossier.lead ?? null,
        orders: dossier.orders ?? [],
        carts: dossier.carts ?? [],
        notes: dossier.notes ?? [],
        gifts: dossier.gifts ?? [],
        otherChat: dossier.otherChat ?? null,
        windowOpen: Boolean(dossier.windowOpen),
        windowClosesAt: dossier.windowClosesAt ?? null,
      });
    },
    [authorizedFetch],
  );

  const threadKey = liveOn && activeId ? activeId : null;

  /**
   * El chat abierto, en vivo y por su cuenta: puede no estar entre los 200 más recientes
   * (abierto desde búsqueda, página anterior o enlace). La ficha se pide al abrir y cuando
   * el chat se mueve (ventana de 24 h, pedidos), no en cada aviso.
   */
  const threadDocHealth = useLiveSource<LiveDoc<WhatsAppConversation>>({
    key: threadKey,
    epoch: liveEpoch,
    subscribe: subscribeConversation,
    onData: (value, context) => {
      if (context.key !== activeRef.current) return;
      const conversation = value.item;
      if (!conversation) return;
      extraIds.current.add(conversation.id);
      setConversations((current) =>
        current.some((item) => item.id === conversation.id)
          ? current.map((item) => (item.id === conversation.id ? conversation : item))
          : [...current, conversation],
      );
      setContact((current) =>
        current && current.conversation?.id === conversation.id ? { ...current, conversation } : current,
      );
      const lastAt = conversation.lastAt ?? 0;
      if (contactAt.current !== lastAt) {
        contactAt.current = lastAt;
        void loadContact(conversation.id);
      }
      if ((conversation.unread ?? 0) > 0 && !value.fromCache && !document.hidden) {
        void markRead(conversation.id);
      }
    },
  });

  /**
   * Página reciente del hilo en vivo; se une a lo que hay en pantalla (las páginas viejas
   * que ya se cargaron se quedan). Estados (entregado, leído) y reacciones llegan como cambios.
   */
  const threadMessagesHealth = useLiveSource<LivePage<WhatsAppMessage>>({
    key: threadKey,
    epoch: liveEpoch,
    subscribe: subscribeMessages,
    onData: (page, context) => {
      if (context.key !== activeRef.current) return;
      const opening = loadedFor.current !== context.key;
      // Sin red y sin nada en memoria al abrir: se espera al servidor en vez de mostrar vacío.
      if (opening && page.fromCache && page.items.length === 0) return;
      if (opening || leavesGap(messagesRef.current, page.items, page.hasMore)) {
        loadedFor.current = context.key;
        showMessages(page.items);
        setHasOlder(page.hasMore);
      } else {
        showMessages(mergeMessages(messagesRef.current, page.items));
      }
    },
  });

  /**
   * Tirar para actualizar: cierra y vuelve a abrir todas las escuchas (foto fresca del
   * servidor), y pide de nuevo meta, ficha y costo. Si lo en vivo no contesta a tiempo,
   * la lista se trae por API. Nunca deja la pantalla a medias.
   */
  const hardRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const id = activeRef.current;
      if (!liveOn) {
        await Promise.all([loadWorkspace(), loadUsage(true), id ? loadContact(id) : undefined]);
        return;
      }
      liveEpochRef.current += 1;
      const epoch = liveEpochRef.current;
      const fresh = new Promise<boolean>((resolve) => {
        refreshWaiter.current = { epoch, resolve: () => resolve(true) };
        window.setTimeout(() => resolve(false), REFRESH_WAIT_MS);
      });
      setLiveEpoch(epoch);
      const [gotLive] = await Promise.all([fresh, loadMeta(), loadUsage(true), id ? loadContact(id) : undefined]);
      if (!gotLive) await loadWorkspace();
    } finally {
      if (refreshWaiter.current && refreshWaiter.current.epoch <= liveEpochRef.current) refreshWaiter.current = null;
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [liveOn, loadContact, loadMeta, loadUsage, loadWorkspace]);

  /**
   * Respaldo del hilo abierto por API: la página reciente se une a lo que hay en pantalla,
   * igual que en vivo. Solo corre mientras la escucha del chat está caída.
   */
  const loadThreadFallback = useCallback(
    async (id: string) => {
      const res = await authorizedFetch(`/api/admin/whatsapp/${id}?limit=${THREAD_PAGE}`).catch(() => null);
      const thread = (await res?.json().catch(() => null)) as {
        ok?: boolean;
        conversation?: WhatsAppConversation;
        messages?: WhatsAppMessage[];
        hasMore?: boolean;
      } | null;
      if (!thread?.ok || activeRef.current !== id) return;
      const page = thread.messages ?? [];
      const more = Boolean(thread.hasMore);
      if (loadedFor.current !== id || leavesGap(messagesRef.current, page, more)) {
        loadedFor.current = id;
        showMessages(page);
        setHasOlder(more);
      } else {
        showMessages(mergeMessages(messagesRef.current, page));
      }
      const conversation = thread.conversation;
      if (!conversation) return;
      setConversations((current) => current.map((item) => (item.id === id ? conversation : item)));
      if (contactAt.current !== (conversation.lastAt ?? 0)) {
        contactAt.current = conversation.lastAt ?? 0;
        void loadContact(id);
      }
      if ((conversation.unread ?? 0) > 0 && !document.hidden) void markRead(id);
    },
    [authorizedFetch, loadContact, markRead, showMessages],
  );

  const threadDown = Boolean(threadKey) && (threadDocHealth.status === "error" || threadMessagesHealth.status === "error");

  // Escucha del chat caída: el hilo se sigue trayendo por API mientras reintenta, para no perder mensajes en pantalla.
  useEffect(() => {
    if (!threadDown || !threadKey) return;
    const id = threadKey;
    const start = window.setTimeout(() => void loadThreadFallback(id), 0);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadThreadFallback(id);
    }, THREAD_FALLBACK_POLL_MS);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [threadDown, threadKey, loadThreadFallback]);

  const liveNotice = useMemo(() => {
    if (!online) return "Sin conexión · mostrando lo último recibido";
    if (listHealth.status === "error") return listHealth.failure || "Sin conexión en vivo. Reintentando…";
    if (listHealth.status === "offline") return "Sin conexión · mostrando lo último recibido";
    if (threadKey && (threadDocHealth.status === "offline" || threadMessagesHealth.status === "offline")) {
      return "Sin conexión · mostrando lo último recibido";
    }
    if (threadKey && (threadDocHealth.status === "error" || threadMessagesHealth.status === "error")) {
      return threadDocHealth.failure || threadMessagesHealth.failure || "El chat abierto no se actualiza en vivo. Reintentando…";
    }
    return "";
  }, [listHealth, online, threadDocHealth, threadKey, threadMessagesHealth]);

  const loadOlder = useCallback(async () => {
    const id = activeRef.current;
    const oldest = messagesRef.current[0];
    if (!id || !oldest || olderBusy.current) return;
    olderBusy.current = true;
    setLoadingOlder(true);
    try {
      const res = await authorizedFetch(
        `/api/admin/whatsapp/${id}?before=${encodeURIComponent(oldest.id)}&limit=${THREAD_OLDER_PAGE}`,
      );
      const data = (await res.json()) as { ok?: boolean; messages?: WhatsAppMessage[]; hasMore?: boolean };
      if (!data.ok || activeRef.current !== id) return;
      showMessages(mergeMessages(messagesRef.current, data.messages ?? []));
      setHasOlder(Boolean(data.hasMore));
    } finally {
      olderBusy.current = false;
      setLoadingOlder(false);
    }
  }, [authorizedFetch, showMessages]);

  const loadMoreChats = useCallback(async () => {
    const before = pageCursor.current;
    if (!before || moreBusy.current) return;
    moreBusy.current = true;
    setLoadingMore(true);
    try {
      const res = await authorizedFetch(`/api/admin/crm/conversations?before=${encodeURIComponent(before)}`);
      const data = (await res.json()) as { ok?: boolean; conversations?: WhatsAppConversation[]; hasMore?: boolean };
      if (!data.ok) return;
      const page = data.conversations ?? [];
      pagedOlder.current = true;
      pageCursor.current = page.at(-1)?.id ?? before;
      for (const item of page) extraIds.current.add(item.id);
      setConversations((current) => addMissing(current, page));
      setServerHasMore(Boolean(data.hasMore) && page.length > 0);
    } finally {
      moreBusy.current = false;
      setLoadingMore(false);
    }
  }, [authorizedFetch]);

  // Busca en todos los chats del servidor (también los que no están cargados y el texto de los mensajes).
  const searchText = query.trim();
  const searchActive = foldSearch(searchText).length >= CRM_SEARCH_MIN;
  useEffect(() => {
    if (!searchActive) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const res = await authorizedFetch(`/api/admin/crm/search?q=${encodeURIComponent(searchText)}`).catch(() => null);
      const data = (await res?.json().catch(() => null)) as {
        ok?: boolean;
        conversations?: WhatsAppConversation[];
        snippets?: Record<string, string>;
      } | null;
      if (cancelled) return;
      const list = data?.ok ? (data.conversations ?? []) : [];
      for (const item of list) extraIds.current.add(item.id);
      setConversations((current) => addMissing(current, list));
      setFound({ q: searchText, ids: list.map((item) => item.id), snippets: data?.snippets ?? {} });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authorizedFetch, searchActive, searchText]);
  const searchDone = searchActive && found?.q === searchText;

  useEffect(() => {
    const unlock = () => unlockMoraChime();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Al cambiar de chat se limpia el hilo; las escuchas en vivo (`threadKey`) traen el nuevo.
  useEffect(() => {
    activeRef.current = activeId;
    loadedFor.current = null;
    contactAt.current = -1;
    showMessages([]);
    setHasOlder(false);
    setContact(null);
  }, [activeId, showMessages]);

  const counts = useMemo(() => crmCounts(conversations, me?.uid), [conversations, me?.uid]);

  const filtered = useMemo(() => {
    const q = foldSearch(searchText);
    if (searchActive) {
      const hits = searchDone ? new Set(found?.ids) : null;
      return conversations
        .filter((item) => channel === "all" || channelOf(item) === channel)
        .filter((item) => hits?.has(item.id) || matchesQuery(item, q))
        .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
    }
    const due = new Date();
    due.setHours(23, 59, 59, 999);
    const now = Date.now();
    return conversations
      .filter((item) => {
      const itemDesk = item.desk ?? "sales";
      if (itemDesk !== desk) return false;
      if (channel !== "all" && channelOf(item) !== channel) return false;
      const asleep = isSnoozed(item.snoozedUntil, now);
      if (desk === "support") {
        const support = item.supportStatus ?? "open";
        if (filter === "all" && support === "resolved") return false;
        if (filter === "waiting" && support !== "waiting") return false;
        if (filter === "resolved" && support !== "resolved") return false;
      }
      if (desk !== "support" && filter !== "snoozed" && asleep) return false;
      if (filter === "snoozed" && !asleep) return false;
      if (filter === "reply" && !needsReply(item)) return false;
      if (filter === "mine" && item.assignedTo !== me?.uid) return false;
      if (filter === "unassigned" && item.assignedTo) return false;
      if (filter === "unread" && item.unread < 1) return false;
      if (filter === "today" && (!(item.nextFollowUpAt ?? 0) || (item.nextFollowUpAt ?? 0) > due.getTime())) {
        return false;
      }
      return !q || matchesQuery(item, q);
    })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (needsReply(a) !== needsReply(b)) return needsReply(a) ? -1 : 1;
        return (b.lastAt ?? 0) - (a.lastAt ?? 0);
      });
  }, [channel, conversations, desk, filter, found, me?.uid, searchActive, searchDone, searchText]);

  const creatorsWaiting = useMemo(
    () => conversations.filter((item) => item.desk === "creators" && needsReply(item)).length,
    [conversations],
  );

  const active = conversations.find((item) => item.id === activeId) ?? contact?.conversation ?? null;
  const chatData = useMemo(() => orderDataFromChat(messages), [messages]);
  const canSales = can("sales");
  // La venta viva del chat; si todas se cancelaron, la última.
  const chatOrder = canSales
    ? (contact?.orders.find((order) => order.status !== "cancelled") ?? contact?.orders[0] ?? null)
    : null;

  /** `asGift`: regalo con envío (botón del hilo de creadoras). La ficha abre la venta normal. */
  function openSale(asGift = false) {
    setSaleGift(asGift);
    setSale(true);
    setSalePeek(false);
  }

  function closeSale() {
    setSale(false);
    setSalePeek(false);
  }

  function fillSale(data: OrderData) {
    saleForm.current?.fill(data);
    setSalePeek(false);
  }
  const activeChannel: CrmChannel = active ? channelOf(active) : "whatsapp";
  // El selector de canal solo aparece cuando de verdad hay dos canales con chats.
  const hasInstagramChats = useMemo(
    () => conversations.some((item) => channelOf(item) === "instagram"),
    [conversations],
  );

  function openChat(id: string) {
    // Al saltar al chat de la misma persona en el otro canal puede estar en la otra mesa.
    const target = conversations.find((item) => item.id === id);
    const nextDesk = target ? (target.desk ?? "sales") : desk;
    if (nextDesk !== desk) {
      setDesk(nextDesk);
      setFilter("all");
    }
    if (target && channel !== "all" && channelOf(target) !== channel) setChannel("all");
    if (id !== activeId) closeSale();
    setActiveId(id);
    setPane("thread");
    setView("inbox");
    router.replace(`/superadmin/crm?c=${id}&desk=${nextDesk}`, { scroll: false });
  }

  function switchDesk(next: CrmDesk) {
    setDesk(next);
    setFilter("all");
    router.replace(activeId ? `/superadmin/crm?c=${activeId}&desk=${next}` : `/superadmin/crm?desk=${next}`, {
      scroll: false,
    });
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setError("");
    const res = await authorizedFetch(`/api/admin/whatsapp/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      conversation?: WhatsAppConversation;
    };
    if (!data.ok) {
      setError(data.error ?? "No se pudo guardar.");
      return;
    }
    if (data.conversation) {
      setConversations((current) =>
        current.map((item) => (item.id === id ? data.conversation! : item)),
      );
      setContact((current) =>
        current ? { ...current, conversation: data.conversation! } : current,
      );
    }
    settle();
  }

  async function send(text: string) {
    if (!activeId) return false;
    setError("");
    const res = await authorizedFetch(`/api/admin/whatsapp/${activeId}`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; message?: WhatsAppMessage };
    if (!data.ok) {
      setError(data.error ?? "No se pudo enviar.");
      return false;
    }
    if (data.message) addMessages([data.message]);
    settle();
    return true;
  }

  /** Desde la venta: el error vuelve a la venta en vez de quedar en el compositor. */
  async function sendFromSale(text: string) {
    if (!activeId) return "No hay chat abierto.";
    const res = await authorizedFetch(`/api/admin/whatsapp/${activeId}`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: WhatsAppMessage };
    if (!data.ok) return data.error ?? "No se pudo enviar.";
    if (data.message) addMessages([data.message]);
    settle();
    return "";
  }

  async function sendFile(file: File, caption: string, onProgress?: (progress: VideoUploadProgress) => void) {
    if (!activeId) return false;
    const chatId = activeId;
    setError("");
    // Un pie más largo que el tope de WhatsApp sale como mensaje aparte, después del archivo.
    const longText = caption.length > WHATSAPP_CAPTION_MAX ? caption : "";
    const isVideo = looksLikeVideo(file);
    const documentMime = isVideo ? "" : documentMimeOf(file.name, file.type);
    if ((isVideo && videoNeedsServer(file)) || documentMime) {
      const extra = { caption: longText ? "" : caption };
      const progress = onProgress ?? (() => undefined);
      try {
        const { message } = documentMime
          ? await uploadDocument<{ message: WhatsAppMessage }>(
              authorizedFetch,
              file,
              documentMime,
              `/api/admin/whatsapp/${chatId}/media/document`,
              extra,
              progress,
            )
          : await uploadVideo<{ message: WhatsAppMessage }>(
              authorizedFetch,
              file,
              `/api/admin/whatsapp/${chatId}/media/video`,
              extra,
              progress,
            );
        if (activeRef.current === chatId) addMessages([message]);
      } catch (problem) {
        setError(
          problem instanceof Error ? problem.message : documentMime ? "No se pudo enviar el archivo." : "No se pudo enviar el video.",
        );
        return false;
      }
      if (longText) return send(longText);
      settle();
      return true;
    }
    const form = new FormData();
    form.set("file", file, file.name);
    if (caption && !longText) form.set("caption", caption);
    const res = await authorizedFetch(`/api/admin/whatsapp/${activeId}/media`, {
      method: "POST",
      body: form,
    });
    const data = (await res.json().catch(() => ({ ok: false, error: "El archivo es demasiado grande." }))) as {
      ok?: boolean;
      error?: string;
      message?: WhatsAppMessage;
    };
    if (!data.ok) {
      setError(data.error ?? "No se pudo enviar el archivo.");
      return false;
    }
    if (data.message) addMessages([data.message]);
    if (longText) return send(longText);
    settle();
    return true;
  }

  async function sendReply(replyId: string, text: string) {
    if (!activeId) return false;
    setError("");
    const res = await authorizedFetch(`/api/admin/whatsapp/${activeId}/reply`, {
      method: "POST",
      body: JSON.stringify({ replyId, text }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; messages?: WhatsAppMessage[] };
    if (!data.ok) {
      setError(data.error ?? "No se pudo enviar la respuesta.");
      return false;
    }
    if (data.messages?.length) addMessages(data.messages);
    settle();
    return true;
  }

  async function surveyMessage() {
    const chatId = activeId;
    if (!chatId) throw new Error("Abre un chat primero.");
    const res = await authorizedFetch("/api/admin/surveys/invite", {
      method: "POST",
      body: JSON.stringify({ conversationId: chatId }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; text?: string };
    if (!data.ok || !data.text) throw new Error(data.error ?? "No se pudo crear el enlace.");
    // El enlace lleva el nombre y el cupón de ese cliente: no puede caer en el borrador de otro chat.
    if (activeRef.current !== chatId) throw new Error("Cambiaste de chat. Toca «Encuesta» otra vez.");
    return data.text;
  }

  async function sendTemplate(templateId: string) {
    if (!activeId) return;
    setError("");
    const first = active?.name?.split(" ")[0] ?? "";
    const res = await authorizedFetch(`/api/admin/whatsapp/${activeId}`, {
      method: "POST",
      body: JSON.stringify({ templateId, params: first ? [first] : [] }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; message?: WhatsAppMessage };
    if (!data.ok) {
      setError(data.error ?? "WhatsApp no aceptó la plantilla.");
      return;
    }
    if (data.message) addMessages([data.message]);
    settle();
  }

  async function startChat(input: { phone: string; name: string; templateId: string; desk: CrmDesk }) {
    setNewChatBusy(true);
    setNewChatError("");
    try {
      const res = await authorizedFetch("/api/admin/whatsapp", {
        method: "POST",
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; id?: string };
      if (!data.ok || !data.id) {
        setNewChatError(data.error ?? "WhatsApp no aceptó la plantilla.");
        return;
      }
      setNewChat(null);
      closeSale();
      settle();
      setDesk(input.desk);
      setFilter("all");
      setActiveId(data.id);
      setPane("thread");
      setView("inbox");
      router.replace(`/superadmin/crm?c=${data.id}&desk=${input.desk}`, { scroll: false });
    } finally {
      setNewChatBusy(false);
    }
  }

  async function addNote(text: string) {
    if (!activeId) return;
    const res = await authorizedFetch("/api/admin/crm/notes", {
      method: "POST",
      body: JSON.stringify({ phone: activeId, text }),
    });
    const data = (await res.json()) as { ok?: boolean; note?: CrmNote };
    if (data.ok && data.note) {
      setContact((current) =>
        current ? { ...current, notes: [data.note!, ...current.notes] } : current,
      );
    }
  }

  const filters = desk === "support" ? SUPPORT_FILTERS : SALES_FILTERS;
  const chatting = view === "inbox" && pane !== "list";

  return (
    <div
      className={`crm-app ${chatting ? "is-chat" : ""} ${view === "board" ? "is-board" : ""} ${
        sale && active ? "has-sale" : ""
      }`}
    >
      <header className="crm-chrome">
        <div className="crm-toolbar">
          <button
            type="button"
            className="admin-icon-btn crm-menu lg:hidden"
            aria-label="Abrir menú"
            onClick={() => window.dispatchEvent(new Event("mora-admin-menu"))}
          >
            <MenuGlyph />
          </button>
          <div className="crm-desks">
            {(Object.keys(DESK_LABEL) as CrmDesk[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => switchDesk(item)}
                className={`crm-desk ${desk === item ? "is-on" : ""}`}
              >
                {DESK_LABEL[item]}
                {item === "support" && counts.supportOpen > 0 ? ` ${counts.supportOpen}` : ""}
                {item === "sales" && counts.waitingOnUs > 0 ? ` ${counts.waitingOnUs}` : ""}
                {item === "creators" && creatorsWaiting > 0 ? ` ${creatorsWaiting}` : ""}
              </button>
            ))}
          </div>
          <div className="crm-toolbar-extra">
            {connection?.ready ? (
              <button
                type="button"
                onClick={() => {
                  setNewChatError("");
                  setNewChat({ phone: "", name: "" });
                }}
                className="crm-ghost crm-new"
              >
                Nuevo chat
              </button>
            ) : null}
            <button type="button" onClick={() => setView(view === "inbox" ? "board" : "inbox")} className="crm-ghost">
              {view === "inbox" ? "Tablero" : "Inbox"}
            </button>
            <button type="button" onClick={() => setSettingsOpen(true)} className="crm-ghost">
              Ajustes
            </button>
          </div>
        </div>
        <p className="crm-pulse">
          {counts.waitingOnUs ? <span>{counts.waitingOnUs} te toca</span> : null}
          {counts.waitingOnUs ? <span>·</span> : null}
          <span>{counts.unassigned} libres</span>
          {counts.followUpDue ? (
            <>
              <span>·</span>
              <span>{counts.followUpDue} hoy</span>
            </>
          ) : null}
          {connection && !connection.ready ? (
            <>
              <span>·</span>
              <button type="button" className="underline" onClick={() => setSettingsOpen(true)}>
                Conecta WhatsApp
              </button>
            </>
          ) : null}
        </p>
        {connection?.ready ? (
          <div className="crm-usage">
            <CrmUsagePanel usage={usage} />
          </div>
        ) : null}
      </header>

      {view === "board" ? (
        <CrmBoard desk={desk} conversations={filtered} onOpen={openChat} />
      ) : (
        <div className={`crm-frame ${pane === "list" ? "is-browsing" : "is-open"}`}>
          {pane === "list" && activeId ? (
            <button
              type="button"
              className="crm-list-scrim"
              aria-label="Cerrar lista de chats"
              onClick={() => setPane("thread")}
            />
          ) : null}
          <CrmInboxList
            conversations={filtered}
            loading={!loaded}
            pageKey={`${desk}|${filter}|${channel}|${query}`}
            activeId={activeId}
            query={query}
            filter={filter}
            filters={filters}
            channel={hasInstagramChats ? channel : "all"}
            showChannels={hasInstagramChats}
            hidden={pane !== "list"}
            searching={searchActive && !searchDone}
            searchAll={searchActive}
            snippets={searchDone ? found?.snippets : undefined}
            serverHasMore={!searchActive && serverHasMore}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMoreChats()}
            onRefresh={hardRefresh}
            refreshing={refreshing}
            notice={liveNotice}
            onQuery={setQuery}
            onFilter={(value) => setFilter(value)}
            onChannel={setChannel}
            onOpen={openChat}
            onClaim={(id) => void patch(id, { assignedTo: me?.uid })}
            onIgnore={(id) => {
              const item = conversations.find((chat) => chat.id === id);
              if (!item) return;
              const replyIgnoredAt = item.lastInboundAt || item.lastAt || Date.now();
              setConversations((current) =>
                current.map((chat) => (chat.id === id ? { ...chat, replyIgnoredAt } : chat)),
              );
              void patch(id, { replyIgnoredAt });
            }}
          />
          <section className="crm-thread">
            {active ? (
              <>
                <CrmThread
                  conversation={active}
                  messages={messages}
                  hasOlder={hasOlder}
                  loadingOlder={loadingOlder}
                  onLoadOlder={() => void loadOlder()}
                  sellers={sellers}
                  meUid={me?.uid}
                  onBack={() => {
                    closeSale();
                    setPane("list");
                    setActiveId(null);
                    router.replace(`/superadmin/crm?desk=${desk}`, { scroll: false });
                  }}
                  onFicha={() => setPane(pane === "ficha" ? "thread" : "ficha")}
                  onPatch={(body) => void patch(active.id, body)}
                  onSale={() => openSale(active.desk === "creators")}
                  order={chatOrder}
                  onUseInSale={sale ? fillSale : undefined}
                  useInLabel={saleGift ? "Usar en entrega" : "Usar en venta"}
                  authorizedFetch={authorizedFetch}
                />
                {sale && salePeek ? (
                  <button type="button" className="sale-return" onClick={() => setSalePeek(false)}>
                    <span>{saleGift ? "Regalo en curso" : "Venta en curso"}</span>
                    {saleGift ? "Volver al regalo" : "Volver a la venta"}
                  </button>
                ) : null}
                <CrmComposer
                  desk={desk}
                  channel={activeChannel}
                  whatsappNumber={connection?.ready ? connection.displayNumber : ""}
                  longWindow={Boolean(instagram?.humanAgent)}
                  settings={settings}
                  windowOpen={contact?.windowOpen ?? false}
                  windowClosesAt={contact?.windowClosesAt ?? null}
                  error={error}
                  onSend={(text) => send(text)}
                  onSendFile={(file, caption, onProgress) => sendFile(file, caption, onProgress)}
                  onSendReply={(replyId, text) => sendReply(replyId, text)}
                  onTemplate={(id) => void sendTemplate(id)}
                  onSurvey={surveyMessage}
                />
              </>
            ) : (
              <div className="grid flex-1 place-items-center px-8 text-center text-[14px] text-white/35">
                {connection && !connection.ready && !instagram?.ready
                  ? "Conecta la Cloud API en Ajustes. Los chats de anuncio llegan aquí."
                  : desk === "support"
                    ? "Elige un caso. Foto, pedido y guía viven en la ficha."
                    : desk === "creators"
                      ? "Chats con creadoras. Escríbele a una nueva con «Nuevo chat»."
                      : "Elige un chat. Tómalo, escribe y registra la venta sin salir."}
              </div>
            )}
          </section>
          <CrmContactPanel
            open={pane === "ficha"}
            conversation={active}
            contact={contact}
            sellers={sellers}
            canSales={canSales}
            hidden={!active}
            onClose={() => setPane("thread")}
            onPatch={(body) => (active ? void patch(active.id, body) : undefined)}
            onNote={(text) => void addNote(text)}
            onSale={() => openSale(false)}
            onGift={() => setGift(true)}
            onOpenChat={openChat}
          />
        </div>
      )}

      {settingsOpen ? (
        <CrmSettingsPanel
          settings={settings}
          connection={connection}
          instagram={instagram}
          onClose={() => setSettingsOpen(false)}
          onSave={async (next, welcome) => {
            const res = await authorizedFetch("/api/admin/crm/settings", {
              method: "PUT",
              body: JSON.stringify({ ...next, welcome }),
            });
            const data = (await res.json()) as { ok?: boolean; settings?: CrmSettings };
            if (data.settings) setSettings(data.settings);
            setConnection((current) =>
              current
                ? { ...current, welcome: Boolean(welcome.trim()), welcomeText: welcome }
                : current,
            );
          }}
          onSetPin={async (pin) => {
            const res = await authorizedFetch("/api/admin/whatsapp/security", {
              method: "POST",
              body: JSON.stringify({ pin }),
            });
            const data = (await res.json()) as {
              ok?: boolean;
              error?: string;
              twoStep?: boolean;
              twoStepSetAt?: number;
            };
            if (!data.ok) throw new Error(data.error ?? "Meta no aceptó el PIN.");
            setConnection((current) =>
              current
                ? { ...current, twoStep: Boolean(data.twoStep), twoStepSetAt: data.twoStepSetAt }
                : current,
            );
          }}
          onUploadMedia={(file, onProgress) => uploadReplyMedia(authorizedFetch, file, onProgress)}
          onDiscardMedia={async (path) => {
            await authorizedFetch(`/api/admin/crm/replies/media?path=${encodeURIComponent(path)}`, {
              method: "DELETE",
            }).catch(() => undefined);
          }}
        />
      ) : null}

      {newChat ? (
        <CrmNewChat
          templates={settings?.templates ?? []}
          desk={desk}
          initial={newChat}
          busy={newChatBusy}
          error={newChatError}
          onSubmit={(input) => void startChat(input)}
          onClose={() => {
            setNewChat(null);
            if (search.get("nuevo") !== null) router.replace(`/superadmin/crm?desk=${desk}`, { scroll: false });
          }}
        />
      ) : null}

      {sale && active ? (
        <ManualSaleForm
          key={`${active.id}:${saleGift ? "gift" : "sale"}`}
          ref={saleForm}
          gift={saleGift}
          docked
          peeking={salePeek}
          onPeek={() => setSalePeek(true)}
          chatData={chatData}
          onSendChat={sendFromSale}
          authorizedFetch={authorizedFetch}
          onClose={closeSale}
          onCreated={() => {
            settle();
            if (activeId) void loadContact(activeId);
          }}
          initial={{
            firstName: active.name,
            phone: active.phone,
            email: active.email || contact?.lead?.email,
            notes: saleGift
              ? "Regalo con envío"
              : active.referral?.headline
              ? `${CHANNEL_LABEL[activeChannel]} / ${referralKindLabel(active.referral).toLowerCase()}: ${active.referral.headline}`
              : desk === "support"
                ? "Pedido desde soporte"
                : `Venta ${CHANNEL_LABEL[activeChannel]}`,
            conversationId: active.id,
            channel: activeChannel,
          }}
        />
      ) : null}

      {gift && active ? (
        <GiftForm
          authorizedFetch={authorizedFetch}
          onClose={() => setGift(false)}
          onCreated={() => {
            if (activeId) void loadContact(activeId);
          }}
          chat={{
            id: active.id,
            title: conversationTitle(active),
            handle: conversationHandle(active),
            channel: activeChannel,
          }}
        />
      ) : null}
    </div>
  );
}

function MenuGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
    </svg>
  );
}

