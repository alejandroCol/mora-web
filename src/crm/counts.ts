import type { CrmCounts, WhatsAppConversation } from "@/growth/types";
import { endOfDay, needsReply } from "./labels";

export const EMPTY_CRM_COUNTS: CrmCounts = {
  unread: 0,
  unassigned: 0,
  followUpDue: 0,
  supportOpen: 0,
  mine: 0,
  waitingOnUs: 0,
};

/** Contadores de la cabecera del CRM. Los calcula el navegador sobre la lista en vivo. */
export function crmCounts(conversations: WhatsAppConversation[], uid?: string): CrmCounts {
  const due = endOfDay();
  return {
    unread: conversations.filter((item) => item.unread > 0).length,
    unassigned: conversations.filter((item) => !item.assignedTo).length,
    followUpDue: conversations.filter(
      (item) => (item.nextFollowUpAt ?? 0) > 0 && (item.nextFollowUpAt ?? 0) <= due,
    ).length,
    supportOpen: conversations.filter(
      (item) =>
        (item.desk ?? "sales") === "support" && (item.supportStatus ?? "open") !== "resolved",
    ).length,
    mine: uid ? conversations.filter((item) => item.assignedTo === uid).length : 0,
    waitingOnUs: conversations.filter((item) => (item.desk ?? "sales") === "sales" && needsReply(item)).length,
  };
}
