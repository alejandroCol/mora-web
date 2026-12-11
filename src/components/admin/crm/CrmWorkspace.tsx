"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { GiftRecord } from "@/commerce/gifts";
import type {
  AbandonedCart,
  MoraOrder,
} from "@/commerce/types";
import type {
  CrmChannel,
  CrmCounts,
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
import { DESK_LABEL, isCrmDesk, isSnoozed, needsReply } from "@/crm/labels";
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
  const { authorizedFetch, me, can } = useAdminAuth();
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
  const [counts, setCounts] = useState<CrmCounts>({
    unread: 0,
    unassigned: 0,
    followUpDue: 0,
    supportOpen: 0,
    mine: 0,
    waitingOnUs: 0,
  });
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

  const showMessages = useCallback((next: WhatsAppMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const addMessages = useCallback(
    (sent: WhatsAppMessage[]) => showMessages(mergeMessages(messagesRef.current, sent)),
    [showMessages],
  );

  const loadWorkspace = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/crm");
    const data = (await res.json()) as {
      ok?: boolean;
      conversations?: WhatsAppConversation[];
      hasMore?: boolean;
      sellers?: CrmSeller[];
      settings?: CrmSettings;
      counts?: CrmCounts;
      connection?: Connection;
      instagram?: InstagramConnection;
    };
    if (!data.ok) return;
    setLoaded(true);
    const list = data.conversations ?? [];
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
      setServerHasMore(Boolean(data.hasMore));
    }
    setSellers(data.sellers ?? []);
    setSettings(data.settings ?? null);
    if (data.counts) setCounts(data.counts);
    if (data.connection) setConnection(data.connection);
    if (data.instagram) setInstagram(data.instagram);
  }, [authorizedFetch]);

  // El costo del mes lee hilos enteros: va aparte y sin el ritmo de 8 s del inbox.
  const loadUsage = useCallback(async () => {
    const res = await authorizedFetch("/api/admin/crm/usage");
    const data = (await res.json()) as { ok?: boolean; usage?: WhatsAppUsageReport };
    if (data.ok && data.usage) setUsage(data.usage);
  }, [authorizedFetch]);

  useEffect(() => {
    const start = window.setTimeout(() => void loadUsage(), 0);
    const timer = window.setInterval(() => void loadUsage(), 120_000);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
  }, [loadUsage]);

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

  /**
   * Trae solo la página más reciente y la une a lo que hay en pantalla; las
   * páginas viejas que ya se cargaron se quedan. La ficha se pide al abrir y
   * cuando el chat se mueve (ventana de 24 h, pedidos), no en cada refresco.
   */
  const loadThread = useCallback(
    async (id: string, withContact = false) => {
      const opening = loadedFor.current !== id;
      const [threadRes] = await Promise.all([
        authorizedFetch(`/api/admin/whatsapp/${id}?limit=${THREAD_PAGE}`),
        opening || withContact ? loadContact(id) : undefined,
      ]);
      const thread = (await threadRes.json()) as {
        ok?: boolean;
        conversation?: WhatsAppConversation;
        messages?: WhatsAppMessage[];
        hasMore?: boolean;
      };
      if (!thread.ok || activeRef.current !== id) return;
      const page = thread.messages ?? [];
      const more = Boolean(thread.hasMore);
      if (opening || leavesGap(messagesRef.current, page, more)) {
        loadedFor.current = id;
        showMessages(page);
        setHasOlder(more);
      } else {
        showMessages(mergeMessages(messagesRef.current, page));
      }
      const lastAt = thread.conversation?.lastAt ?? 0;
      if (opening || withContact) {
        contactAt.current = lastAt;
      } else if (lastAt !== contactAt.current) {
        contactAt.current = lastAt;
        void loadContact(id);
      }
      if (thread.conversation) {
        setConversations((current) =>
          current.map((item) => (item.id === id ? thread.conversation! : item)),
        );
      }
      if ((thread.conversation?.unread ?? 0) > 0) {
        await authorizedFetch(`/api/admin/whatsapp/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ unread: 0 }),
        });
      }
    },
    [authorizedFetch, loadContact, showMessages],
  );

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
    const start = window.setTimeout(() => void loadWorkspace(), 0);
    const timer = window.setInterval(() => void loadWorkspace(), 8000);
    const unlock = () => unlockMoraChime();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [loadWorkspace]);

  useEffect(() => {
    activeRef.current = activeId;
    loadedFor.current = null;
    showMessages([]);
    setHasOlder(false);
    setContact(null);
    if (!activeId) return;
    // Con la pestaña oculta el hilo no se refresca; al volver se pone al día enseguida.
    const refresh = () => {
      if (!document.hidden) void loadThread(activeId);
    };
    const start = window.setTimeout(() => void loadThread(activeId), 0);
    const timer = window.setInterval(refresh, 6000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [activeId, loadThread, showMessages]);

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

  function openSale() {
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
    await loadWorkspace();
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
    await loadWorkspace();
    await loadThread(activeId);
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
    void loadWorkspace();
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
      await loadWorkspace();
      if (activeRef.current === chatId) await loadThread(chatId);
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
    await loadWorkspace();
    await loadThread(activeId);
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
    await loadWorkspace();
    await loadThread(activeId);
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
    await loadWorkspace();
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
      await loadWorkspace();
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
                  onSale={openSale}
                  order={chatOrder}
                  onUseInSale={sale ? fillSale : undefined}
                  authorizedFetch={authorizedFetch}
                />
                {sale && salePeek ? (
                  <button type="button" className="sale-return" onClick={() => setSalePeek(false)}>
                    <span>Venta en curso</span>
                    Volver a la venta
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
            onSale={openSale}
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
          key={active.id}
          ref={saleForm}
          docked
          peeking={salePeek}
          onPeek={() => setSalePeek(true)}
          chatData={chatData}
          onSendChat={sendFromSale}
          authorizedFetch={authorizedFetch}
          onClose={closeSale}
          onCreated={() => {
            void loadWorkspace();
            if (activeId) void loadThread(activeId, true);
          }}
          initial={{
            firstName: active.name,
            phone: active.phone,
            email: active.email || contact?.lead?.email,
            notes: active.referral?.headline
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
            if (activeId) void loadThread(activeId, true);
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

