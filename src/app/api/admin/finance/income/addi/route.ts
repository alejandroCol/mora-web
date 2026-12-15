import { jsonError, requirePermission } from "@/server/adminAuth";
import { commitAddi, previewAddi, readUpload } from "@/server/income";

/** `commit=1` registra el reporte. Sin eso, solo muestra lo que trae. */
export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "budget");
    const form = await request.formData();
    const { name, buffer } = await readUpload(form.get("file"));
    if (form.get("commit") === "1") {
      const result = await commitAddi(buffer, name, actor.uid);
      return Response.json({ ok: true, ...result });
    }
    const preview = await previewAddi(buffer, name);
    return Response.json({ ok: true, ...preview });
  } catch (error) {
    return jsonError(error);
  }
}
