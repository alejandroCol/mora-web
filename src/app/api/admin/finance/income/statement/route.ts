import { jsonError, requirePermission } from "@/server/adminAuth";
import { previewStatement, readUpload } from "@/server/income";

/** Lee un extracto y devuelve los abonos, sin guardarlos. */
export async function POST(request: Request) {
  try {
    await requirePermission(request, "budget");
    const form = await request.formData();
    const { name, buffer } = await readUpload(form.get("file"));
    const rows = previewStatement(buffer, name);
    return Response.json({ ok: true, rows });
  } catch (error) {
    return jsonError(error);
  }
}
