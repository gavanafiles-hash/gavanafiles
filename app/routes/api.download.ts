import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const R2_DEFAULTS = {
  accountId: "373f960429964ed148f87f6619e2cbc0",
  bucket: "files",
  publicBaseUrl: "https://pub-c387041a822e4664b8dc01bcae9910c7.r2.dev",
  accessKeyId: "7b98c5de94b07a1e8a795dd705a9b9d1",
  secretAccessKey:
    "d2efaa02792b0ffdf253986bd0a0de864e37f8cc0284e2f96959624274b1c6b9",
};

function getR2Client() {
  const accountId = process.env.R2_ACCOUNT_ID || R2_DEFAULTS.accountId;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || R2_DEFAULTS.accessKeyId;
  const secretAccessKey =
    process.env.R2_SECRET_ACCESS_KEY || R2_DEFAULTS.secretAccessKey;
  const bucket = process.env.R2_BUCKET_NAME || R2_DEFAULTS.bucket;
  const publicBase = (
    process.env.R2_PUBLIC_BASE_URL || R2_DEFAULTS.publicBaseUrl
  ).replace(/\/+$/, "");

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return {
    ok: Boolean(accountId && accessKeyId && secretAccessKey && bucket),
    bucket,
    publicBase,
    client,
  };
}

function extractKeyFromInput(rawInput: string, publicBase: string): {
  objectKey: string;
  directUrl: string;
} {
  const cleaned = String(rawInput || "").trim();
  if (!cleaned) return { objectKey: "", directUrl: "" };

  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    decoded = cleaned;
  }

  if (/^https?:\/\//i.test(decoded)) {
    try {
      const parsed = new URL(decoded);
      const pathKey = parsed.pathname.replace(/^\/+/, "");
      return { objectKey: pathKey, directUrl: decoded };
    } catch {
      return { objectKey: "", directUrl: decoded };
    }
  }

  const normalizedKey = decoded.replace(/^\/+/, "");
  return {
    objectKey: normalizedKey,
    directUrl: publicBase ? `${publicBase}/${normalizedKey}` : normalizedKey,
  };
}

function sanitizeDownloadName(rawName: string) {
  const base =
    String(rawName || "video.mp4")
      .split("/")
      .pop() || "video.mp4";
  const withoutTimestamp = base.replace(/^\d+_/, "") || base;
  return withoutTimestamp.replace(/["\\\r\n]/g, "_") || "video.mp4";
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const rawParam =
    url.searchParams.get("key") ||
    url.searchParams.get("v") ||
    url.searchParams.get("url") ||
    "";
  const customName = url.searchParams.get("filename") || "";

  const r2 = getR2Client();
  const { objectKey, directUrl } = extractKeyFromInput(rawParam, r2.publicBase);

  if (!objectKey) {
    if (directUrl && /^https?:\/\//i.test(directUrl)) {
      return Response.redirect(directUrl, 302);
    }
    return Response.json(
      { error: "key cyangwa v birabuze mu query string." },
      { status: 400 }
    );
  }

  if (!r2.ok) {
    if (directUrl && /^https?:\/\//i.test(directUrl)) {
      return Response.redirect(directUrl, 302);
    }
    return Response.json(
      { error: "R2 credentials ntizuzuye." },
      { status: 500 }
    );
  }

  try {
    const fileName = sanitizeDownloadName(customName || objectKey);
    const signedUrl = await getSignedUrl(
      r2.client,
      new GetObjectCommand({
        Bucket: r2.bucket,
        Key: objectKey,
        ResponseContentDisposition: `attachment; filename="${fileName}"`,
      }),
      { expiresIn: 3600 }
    );

    return Response.redirect(signedUrl, 302);
  } catch {
    if (directUrl && /^https?:\/\//i.test(directUrl)) {
      return Response.redirect(directUrl, 302);
    }
    return Response.json(
      { error: "Byanze gutegura download link." },
      { status: 500 }
    );
  }
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = await request.json();
    const rawParam = String(body.key || body.v || body.url || "").trim();
    const customName = String(body.filename || "").trim();
    const r2 = getR2Client();
    const { objectKey, directUrl } = extractKeyFromInput(rawParam, r2.publicBase);

    if (!objectKey) {
      return Response.json(
        { ok: true, downloadUrl: directUrl },
        { status: 200 }
      );
    }

    const fileName = sanitizeDownloadName(customName || objectKey);
    const signedUrl = await getSignedUrl(
      r2.client,
      new GetObjectCommand({
        Bucket: r2.bucket,
        Key: objectKey,
        ResponseContentDisposition: `attachment; filename="${fileName}"`,
      }),
      { expiresIn: 3600 }
    );

    return Response.json({
      ok: true,
      key: objectKey,
      downloadUrl: signedUrl,
    });
  } catch (err: any) {
    return Response.json(
      { error: err?.message || "Byanze gutegura download link." },
      { status: 500 }
    );
  }
}
