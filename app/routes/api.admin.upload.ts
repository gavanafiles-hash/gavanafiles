import type { ActionFunctionArgs } from "react-router";
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const S3_ACCOUNT_ID = "afaff4053b7022256d9c6a8374c0b45b";
const R2_BUCKET_NAME = "rebanova";
const PUBLIC_R2_URL = "https://media.rebanova.store";

const s3 = new S3Client({
  region: "auto",
  endpoint: `https://${S3_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: "0150e09e48cd7e955192d7f2d15ba841",
    secretAccessKey:
      "3a449a6bbc0f4194271ea923bc9c6d7f29dd8a3fe2310d186a81f1c1a6e9b367",
  },
});

function sanitizeSegment(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function sanitizeFileName(raw: string): string {
  const trimmed = String(raw || "video.mp4").trim();
  const lastDot = trimmed.lastIndexOf(".");
  const baseRaw = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  const extRaw =
    lastDot > 0 ? trimmed.slice(lastDot + 1).toLowerCase() : "mp4";

  const safeBase =
    baseRaw
      .replace(/[^a-zA-Z0-9 _-]+/g, "")
      .trim()
      .replace(/\s+/g, "_") || "video";
  const safeExt = extRaw.replace(/[^a-z0-9]+/g, "") || "mp4";

  return `${safeBase}.${safeExt}`;
}

function buildFolderPrefix(body: {
  folderPath?: string;
  mediaType?: string;
  year?: string;
  folderName?: string;
  translator?: string;
  subFolder?: string;
}): string {
  if (body.folderPath && body.folderPath.trim()) {
    const parts = body.folderPath
      .split("/")
      .map((p) => sanitizeSegment(p))
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join("/");
    }
  }

  const segments = [
    "files",
    sanitizeSegment(body.mediaType || ""),
    sanitizeSegment(body.year || ""),
    sanitizeSegment(body.folderName || ""),
    sanitizeSegment(body.translator || ""),
    sanitizeSegment(body.subFolder || ""),
  ].filter(Boolean);

  return segments.join("/");
}

function extractR2KeyFromUrlOrKey(urlOrKey?: string): string | null {
  const raw = String(urlOrKey || "").trim();
  if (!raw) return null;

  const cleanBase = PUBLIC_R2_URL.replace(/\/+$/, "");
  if (raw.startsWith(cleanBase + "/")) {
    return decodeURIComponent(raw.slice(cleanBase.length + 1));
  }

  try {
    const parsed = new URL(raw);
    const pathname = parsed.pathname.replace(/^\/+/, "");
    return pathname ? decodeURIComponent(pathname) : null;
  } catch {
    return decodeURIComponent(raw.replace(/^\/+/, ""));
  }
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST" && request.method !== "DELETE") {
    return Response.json(
      { success: false, error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as {
      intent?: string;
      fileName?: string;
      fileType?: string;
      folderPath?: string;
      mediaType?: string;
      year?: string;
      folderName?: string;
      translator?: string;
      subFolder?: string;
      url?: string;
      key?: string;
      urls?: string[];
    } | null;

    if (!body) {
      return Response.json(
        { success: false, error: "Invalid request body." },
        { status: 400 }
      );
    }

    // 1. GUSIBA AMAFAYILO KURI R2
    if (request.method === "DELETE" || body.intent === "delete") {
      const singleTarget = body.url ?? body.key;
      const targets: string[] = Array.isArray(body.urls)
        ? body.urls.filter((item): item is string => typeof item === "string")
        : typeof singleTarget === "string"
        ? [singleTarget]
        : [];

      const keys = targets
        .map((item) => extractR2KeyFromUrlOrKey(item))
        .filter((k): k is string => Boolean(k));

      if (keys.length === 0) {
        return Response.json(
          { success: false, error: "Nta URL cyangwa key yatanzwe yo gusiba." },
          { status: 400 }
        );
      }

      const deletedKeys: string[] = [];
      for (const key of keys) {
        await s3.send(
          new DeleteObjectCommand({
            Bucket: R2_BUCKET_NAME,
            Key: key,
          })
        );
        deletedKeys.push(key);
      }

      return Response.json({ success: true, ok: true, deletedKeys });
    }

    // 2. GUKORA PRESIGNED URL MU MAFOLDER WAHISEMO
    if (!body.fileName) {
      return Response.json(
        { success: false, error: "Nta filename yatanzwe." },
        { status: 400 }
      );
    }

    const safeName = sanitizeFileName(body.fileName);
    const prefix = buildFolderPrefix(body);
    const objectKey = prefix
      ? `${prefix}/${Date.now()}_${safeName}`
      : `media/${Date.now()}_${safeName}`;

    const command = new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: objectKey,
      ContentType: body.fileType || "video/mp4",
    });

    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 86400 });
    const publicUrl = `${PUBLIC_R2_URL}/${objectKey}`;

    return Response.json({
      success: true,
      uploadUrl,
      publicUrl,
      key: objectKey,
      folderPrefix: prefix,
    });
  } catch (err: any) {
    console.error("R2 Action Error:", err);
    return Response.json(
      {
        success: false,
        error: err?.message || "Failed to process R2 request",
      },
      { status: 500 }
    );
  }
}