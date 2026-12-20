import { jsonError, requirePermission } from "@/server/adminAuth";
import { getDream, listDreams, moderateDream, type DreamStatus } from "@/server/suenos";

const STATUSES: DreamStatus[] = ["pending", "published", "rejected"];
const ACTIONS = ["publish", "reject", "unpublish"] as const;

export async function GET(request: Request) {
  try {
    await requirePermission(request, "suenos");
    const params = new URL(request.url).searchParams;
    const one = params.get("id")?.trim();
    if (one) {
      if (one.includes("/")) throw Object.assign(new Error("Faltan datos."), { status: 400 });
      return Response.json({ ok: true, dream: await getDream(one) });
    }
    const raw = params.get("status") ?? "pending";
    const status = STATUSES.find((value) => value === raw) ?? "pending";
    return Response.json({ ok: true, status, ...(await listDreams(status)) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requirePermission(request, "suenos");
    let body: {
      id?: unknown;
      action?: unknown;
      note?: unknown;
      title?: unknown;
      body?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      throw Object.assign(new Error("La solicitud no es válida."), { status: 400 });
    }
    if (!body || typeof body !== "object") {
      throw Object.assign(new Error("La solicitud no es válida."), { status: 400 });
    }
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const action = ACTIONS.find((value) => value === body.action);
    if (!id || id.includes("/") || !action) {
      throw Object.assign(new Error("Faltan datos para moderar."), { status: 400 });
    }
    const dream = await moderateDream({
      id,
      action,
      note: body.note,
      title: body.title,
      body: body.body,
      staffUid: staff.uid,
    });
    return Response.json({ ok: true, dream });
  } catch (error) {
    return jsonError(error);
  }
}
