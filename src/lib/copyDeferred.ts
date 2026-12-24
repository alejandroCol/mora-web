/**
 * Copia un texto que todavía se está pidiendo. Safari solo deja copiar dentro del toque, así que el
 * portapapeles recibe la promesa: hay que llamar a esto sin ningún `await` antes.
 */
export async function copyDeferred(value: Promise<string>) {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": value.then((text) => new Blob([text], { type: "text/plain" })) }),
      ]);
      return;
    }
  } catch {
    // Sin soporte para promesas en ClipboardItem: se intenta con el texto ya resuelto.
  }
  await navigator.clipboard.writeText(await value);
}
