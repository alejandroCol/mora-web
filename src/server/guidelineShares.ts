import { randomBytes } from "node:crypto";
import { COLLECTIONS } from "@/commerce/paths";
import { siteUrl } from "@/lib/site";
import { adminDb } from "@/lib/firebaseAdmin";

/** 180 días: la creadora vuelve a la guía mientras graba y edita. */
const TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** Sin 0, O, 1 ni I. Diez letras: nadie lo adivina probando. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 10;

function newCode() {
  const bytes = randomBytes(LENGTH);
  let code = "";
  for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
  return code;
}

function isShareCode(value: string) {
  return new RegExp(`^[${ALPHABET}]{${LENGTH}}$`).test(value);
}

function col() {
  return adminDb().collection(COLLECTIONS.guidelineShares);
}

export function guidelinesShareUrl(code: string) {
  return siteUrl(`/guidelines?k=${code}`);
}

export async function createGuidelinesShare(createdBy: string) {
  const now = Date.now();
  let code = newCode();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await col().doc(code).create({ createdAt: now, createdBy, expiresAt: now + TTL_MS });
      return { code, url: guidelinesShareUrl(code), expiresAt: now + TTL_MS };
    } catch (error) {
      const codeOf = error instanceof Error && "code" in error ? error.code : undefined;
      const clash = codeOf === 6 || codeOf === "already-exists";
      if (!clash || attempt === 3) throw error;
      code = newCode();
    }
  }
  throw new Error("No se pudo crear el enlace.");
}

export async function isGuidelinesShareValid(raw: string | undefined) {
  const code = (raw ?? "").trim().toUpperCase();
  if (!isShareCode(code)) return false;
  const snap = await col().doc(code).get();
  if (!snap.exists) return false;
  const expiresAt = snap.data()?.expiresAt;
  return typeof expiresAt !== "number" || expiresAt > Date.now();
}
