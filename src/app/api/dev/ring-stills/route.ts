import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { DETAIL_STILL } from "@/components/ring/pose";

const NAME = /^[a-z]+(-[a-z]+)?$/;

/** Solo en `next dev`: recibe el PNG de `/dev/ring-stills` y deja AVIF + WebP en `public/ring/`. */
export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") return new NextResponse(null, { status: 404 });

  const name = new URL(request.url).searchParams.get("name") ?? "";
  if (!NAME.test(name)) return NextResponse.json({ error: "name" }, { status: 400 });

  const { default: sharp } = await import("sharp");
  const png = Buffer.from(await request.arrayBuffer());
  const { width, height, outHeight, crop } = DETAIL_STILL;
  const outWidth = Math.round((outHeight * width) / height);
  const cropWidth = Math.round(outWidth * crop.width);
  const cropHeight = Math.round(outHeight * crop.height);
  const frame = sharp(png)
    .resize({ width: outWidth, height: outHeight })
    .extract({
      left: Math.round((outWidth - cropWidth) / 2),
      top: Math.round((outHeight - cropHeight) / 2),
      width: cropWidth,
      height: cropHeight,
    });
  const [avif, webp] = await Promise.all([
    frame.clone().avif({ quality: 64, effort: 7 }).toBuffer(),
    frame.clone().webp({ quality: 86, alphaQuality: 90, effort: 6 }).toBuffer(),
  ]);

  const dir = path.join(process.cwd(), "public", "ring");
  await mkdir(dir, { recursive: true });
  await Promise.all([
    writeFile(path.join(dir, `${name}.avif`), avif),
    writeFile(path.join(dir, `${name}.webp`), webp),
  ]);

  return NextResponse.json({ avif: avif.length, webp: webp.length });
}
