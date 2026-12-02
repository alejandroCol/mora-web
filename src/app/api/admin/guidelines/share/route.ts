import { isPrivilegedRole } from "@/commerce/roles";
import { jsonError, requireStaff } from "@/server/adminAuth";
import { createGuidelinesShare } from "@/server/guidelineShares";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const staff = await requireStaff(request);
    if (!isPrivilegedRole(staff.role)) {
      throw Object.assign(new Error("Solo un super admin puede compartir la guía."), { status: 403 });
    }
    const share = await createGuidelinesShare(staff.uid);
    return Response.json({ ok: true, ...share }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
