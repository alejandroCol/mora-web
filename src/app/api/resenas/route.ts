import { listPublishedReviews } from "@/server/surveys";

export const dynamic = "force-dynamic";

export async function GET() {
  const reviews = await listPublishedReviews().catch((error) => {
    console.error("[resenas]", error);
    return [];
  });
  return Response.json(
    { ok: true, reviews },
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=300" } },
  );
}
