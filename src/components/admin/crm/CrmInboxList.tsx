"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CrmChannel, WhatsAppConversation } from "@/growth/types";
import { CHANNEL_LABEL, channelOf, conversationTitle } from "@/crm/channel";
import { DESK_LABEL, INTEREST_LABEL, PIPELINE_LABEL, SUPPORT_STATUS_LABEL, followUpLabel, formatWhen, isSnoozed, needsReply } from "@/crm/labels";
import { cameFromAd, referralKindLabel, referralTitle } from "@/crm/referral";

type Filter = "all" | "mine" | "unassigned" | "unread" | "today" | "waiting" | "resolved" | "reply" | "snoozed";
export type ChannelFilter = "all" | CrmChannel;

const CHANNEL_FILTERS: { id: ChannelFilter; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "whatsapp", label: CHANNEL_LABEL.whatsapp },
  { id: "instagram", label: CHANNEL_LABEL.instagram },
];

export function CrmInboxList({
  conversations,
  loading,
  pageKey,
  activeId,
  query,
  filter,
  filters,
  channel,
  showChannels,
  hidden,
  searching,
  searchAll,
  snippets,
  serverHasMore,
  loadingMore,
  onLoadMore,
  onRefresh,
  refreshing,
  notice,
  onQuery,
  onFilter,
  onChannel,
  onOpen,
  onClaim,
  onIgnore,
}: {
  conversations: WhatsAppConversation[];
  loading: boolean;
  /** Cambia con filtro, canal o búsqueda: la paginación vuelve a la primera página. */
  pageKey: string;
  activeId: string | null;
  query: string;
  filter: Filter;
  filters: { id: Filter; label: string }[];
  channel: ChannelFilter;
  /** Solo cuando ya hay chats de los dos canales: con uno solo el selector sobra. */
  showChannels: boolean;
  hidden?: boolean;
  /** La búsqueda en todos los chats va en camino. */
  searching?: boolean;
  /** Buscando: la lista junta todas las mesas, cada fila dice la suya. */
  searchAll?: boolean;
  /** Trozo del mensaje que coincide con la búsqueda, por chat. */
  snippets?: Record<string, string>;
  /** Hay chats más viejos que los cargados. */
  serverHasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** Refresco forzado de todo (botón ↻ y tirar hacia abajo en la lista). */
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  /** Estado de la conexión en vivo cuando no está bien («Sin conexión…»). */
  notice?: string;
  onQuery: (value: string) => void;
  onFilter: (value: Filter) => void;
  onChannel: (value: ChannelFilter) => void;
  onOpen: (id: string) => void;
  onClaim: (id: string) => void;
  onIgnore: (id: string) => void;
}) {
  // Estable: los gestos táctiles de la lista se cuelgan de esta función. El doble disparo lo frena el padre.
  const refresh = useCallback(() => {
    void onRefresh?.();
  }, [onRefresh]);

  return (
    <aside className={`crm-list ${hidden ? "" : "is-open"}`}>
      <div className="crm-list-head">
        <div className="crm-search-row">
          <input
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder={showChannels ? "Buscar en todos: nombre, teléfono, @usuario o mensaje" : "Buscar en todos: nombre, teléfono o mensaje"}
            className="crm-search"
          />
          {onRefresh ? (
            <button
              type="button"
              className={`crm-refresh ${refreshing ? "is-busy" : ""}`}
              aria-label={refreshing ? "Actualizando" : "Actualizar todo"}
              title="Actualizar todo"
              disabled={refreshing}
              onClick={refresh}
            >
              <RefreshGlyph />
            </button>
          ) : null}
        </div>
        {notice ? (
          <p className="crm-live-notice" role="status">
            {notice}
          </p>
        ) : null}
        <div className="crm-filters">
          {filters.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onFilter(item.id)}
              className={`crm-filter ${filter === item.id ? "is-on" : ""}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        {showChannels ? (
          <div className="crm-channels" role="group" aria-label="Canal">
            {CHANNEL_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onChannel(item.id)}
                className={`crm-channel-tab ${channel === item.id ? "is-on" : ""}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {loading ? (
        <ul className="min-h-0 flex-1 overflow-hidden" aria-busy="true" aria-label="Cargando chats">
          {Array.from({ length: 8 }, (_, i) => (
            <li key={i} className="crm-skeleton-row">
              <span className="crm-skeleton" style={{ width: `${48 + ((i * 17) % 30)}%` }} />
              <span className="crm-skeleton" style={{ width: `${70 + ((i * 11) % 22)}%` }} />
              <span className="crm-skeleton is-short" />
            </li>
          ))}
        </ul>
      ) : (
        <CrmInboxRows
          key={pageKey}
          conversations={conversations}
          activeId={activeId}
          searching={Boolean(searching)}
          searchAll={Boolean(searchAll)}
          snippets={snippets}
          serverHasMore={Boolean(serverHasMore)}
          loadingMore={Boolean(loadingMore)}
          onLoadMore={onLoadMore}
          onRefresh={onRefresh ? refresh : undefined}
          refreshing={Boolean(refreshing)}
          onOpen={onOpen}
          onClaim={onClaim}
          onIgnore={onIgnore}
        />
      )}
    </aside>
  );
}

const PAGE = 40;
/** Tirar hacia abajo: desde aquí se suelta y se actualiza. */
const PULL_THRESHOLD = 64;
const PULL_MAX = 110;
/** Alto del indicador mientras se actualiza. */
const PULL_HOLD = 48;

function CrmInboxRows({
  conversations,
  activeId,
  searching,
  searchAll,
  snippets,
  serverHasMore,
  loadingMore,
  onLoadMore,
  onRefresh,
  refreshing,
  onOpen,
  onClaim,
  onIgnore,
}: {
  conversations: WhatsAppConversation[];
  activeId: string | null;
  searching: boolean;
  searchAll: boolean;
  snippets?: Record<string, string>;
  serverHasMore: boolean;
  loadingMore: boolean;
  onLoadMore?: () => void;
  onRefresh?: () => void;
  refreshing: boolean;
  onOpen: (id: string) => void;
  onClaim: (id: string) => void;
  onIgnore: (id: string) => void;
}) {
  const [limit, setLimit] = useState(PAGE);
  const more = useRef<HTMLLIElement>(null);
  const hasMore = conversations.length > limit;
  const scroller = useRef<HTMLUListElement>(null);
  // Tirar para actualizar (táctil). Solo arranca con la lista arriba del todo.
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const pullRef = useRef(0);
  const startY = useRef<number | null>(null);
  const refreshingRef = useRef(refreshing);
  useEffect(() => {
    refreshingRef.current = refreshing;
  }, [refreshing]);

  useEffect(() => {
    const node = scroller.current;
    if (!node || !onRefresh) return;
    const reset = () => {
      startY.current = null;
      pullRef.current = 0;
      setDragging(false);
      setPull(0);
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || node.scrollTop > 0 || refreshingRef.current) {
        startY.current = null;
        return;
      }
      startY.current = event.touches[0].clientY;
      pullRef.current = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (startY.current === null) return;
      const dy = event.touches[0].clientY - startY.current;
      if (dy <= 0 && pullRef.current === 0) {
        // Está subiendo (scroll normal): no es un tirón.
        startY.current = null;
        return;
      }
      if (node.scrollTop > 0) {
        reset();
        return;
      }
      if (event.cancelable) event.preventDefault();
      const eased = Math.max(0, Math.min(PULL_MAX, dy * 0.5));
      pullRef.current = eased;
      setDragging(true);
      setPull(eased);
    };
    const onEnd = () => {
      if (startY.current === null) return;
      const release = pullRef.current;
      startY.current = null;
      pullRef.current = 0;
      setDragging(false);
      if (release >= PULL_THRESHOLD) {
        setPull(PULL_HOLD);
        onRefresh();
      } else {
        setPull(0);
      }
    };
    node.addEventListener("touchstart", onStart, { passive: true });
    node.addEventListener("touchmove", onMove, { passive: false });
    node.addEventListener("touchend", onEnd);
    node.addEventListener("touchcancel", onEnd);
    return () => {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
      node.removeEventListener("touchcancel", onEnd);
    };
  }, [onRefresh]);

  // Al terminar de actualizar, el indicador se recoge.
  useEffect(() => {
    if (!refreshing && startY.current === null) setPull(0);
  }, [refreshing]);

  const pullLabel = refreshing
    ? "Actualizando…"
    : pull >= PULL_THRESHOLD
      ? "Suelta para actualizar"
      : "Desliza para actualizar";

  useEffect(() => {
    const node = more.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((current) => current + PAGE);
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, limit]);

  return (
      <ul ref={scroller} className="crm-rows min-h-0 flex-1 overflow-y-auto">
        {onRefresh ? (
          <li
            className={`crm-pull ${pull >= PULL_THRESHOLD || refreshing ? "is-armed" : ""}`}
            style={{ height: refreshing && pull > 0 ? PULL_HOLD : pull, transition: dragging ? "none" : undefined }}
            aria-hidden={pull === 0}
          >
            <span>{pullLabel}</span>
          </li>
        ) : null}
        {searching ? (
          <li className="px-5 py-3 text-[12px] text-white/35">Buscando en todos los chats…</li>
        ) : null}
        {conversations.length === 0 ? (
          searching ? null : (
            <li className="px-5 py-8 text-[13px] text-white/35">
              {searchAll ? "Ningún chat con eso." : "Nada en este filtro."}
            </li>
          )
        ) : (
          conversations.slice(0, limit).map((item) => {
            const on = item.id === activeId;
            const stage =
              (item.desk ?? "sales") === "support"
                ? SUPPORT_STATUS_LABEL[item.supportStatus ?? "open"]
                : PIPELINE_LABEL[item.status];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpen(item.id)}
                  className={`crm-row flex w-full flex-col items-start gap-1 px-5 py-3 text-left ${
                    on ? "is-on" : ""
                  } ${needsReply(item) ? "needs-you" : ""}`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      {item.pinned ? <span className="crm-pin">✦</span> : null}
                      <span className="truncate text-[14px]">{conversationTitle(item)}</span>
                      {channelOf(item) === "instagram" ? (
                        <span className="crm-channel-badge" title="Chat de Instagram">
                          IG
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[10px] text-white/30">
                      {formatWhen(item.lastAt)}
                    </span>
                  </span>
                  <span className="truncate text-[12px] text-white/40">{snippets?.[item.id] ?? item.lastMessage}</span>
                  <span className="flex w-full flex-wrap items-center gap-1.5 text-[10px] text-white/30">
                    {item.unread > 0 ? (
                      <span className="rounded-full bg-[#1d1d1f] px-1.5 text-white">{item.unread}</span>
                    ) : null}
                    {searchAll ? <span className="crm-desk-tag">{DESK_LABEL[item.desk ?? "sales"]}</span> : null}
                    {needsReply(item) ? <span className="crm-dot">Te toca</span> : null}
                    {needsReply(item) ? (
                      <span
                        role="presentation"
                        onClick={(event) => {
                          event.stopPropagation();
                          onIgnore(item.id);
                        }}
                        className="crm-claim"
                      >
                        Ignorar
                      </span>
                    ) : null}
                    {isSnoozed(item.snoozedUntil) ? <span>Dormido</span> : null}
                    {cameFromAd(item) ? (
                      <span className="crm-ad-badge" title={item.referral ? referralTitle(item.referral) : "Entró por anuncio"}>
                        {referralKindLabel(item.referral)}
                      </span>
                    ) : null}
                    {item.interest && item.interest !== "unknown" ? (
                      <span>{INTEREST_LABEL[item.interest]}</span>
                    ) : null}
                    <span>· {stage}</span>
                    {item.assignedName ? <span>· {item.assignedName}</span> : (
                      <span
                        role="presentation"
                        onClick={(event) => {
                          event.stopPropagation();
                          onClaim(item.id);
                        }}
                        className="crm-claim"
                      >
                        Tomar
                      </span>
                    )}
                    {(item.nextFollowUpAt ?? 0) > 0 ? (
                      <span>· {followUpLabel(item.nextFollowUpAt!)}</span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })
        )}
        {hasMore ? (
          <li ref={more} className="px-5 py-4 text-center text-[11px] text-white/30">
            {conversations.length - limit} más
          </li>
        ) : null}
        {!hasMore && serverHasMore && onLoadMore ? (
          <li className="px-5 py-4 text-center">
            <button type="button" className="crm-claim text-[12px]" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? "Cargando chats…" : "Ver chats anteriores"}
            </button>
          </li>
        ) : null}
      </ul>
  );
}

function RefreshGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" strokeLinecap="round" />
      <path d="M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
