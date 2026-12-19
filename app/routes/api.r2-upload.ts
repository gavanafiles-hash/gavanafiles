import type { ActionFunctionArgs } from "react-router";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const R2_DEFAULTS = {
  accountId: "373f960429964ed148f87f6619e2cbc0",
  bucket: "files",
  publicBaseUrl: "https://pub-c387041a822e4664b8dc01bcae9910c7.r2.dev",
  accessKeyId: "7b98c5de94b07a1e8a795dd705a9b9d1",
  secretAccessKey:
    "d2efaa02792b0ffdf253986bd0a0de864e37f8cc0284e2f96959624274b1c6b9",
};

function getR2() {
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

function normalizePrefix(raw: string) {
  const cleaned = String(raw || "")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/+/g, "/");
  return cleaned ? `${cleaned}/` : "";
}

function sanitizeFileName(raw: string) {
  return String(raw || "file")
    .trim()
    .replace(/[\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "-");
}

function buildPublicUrl(publicBase: string, key: string) {
  return publicBase ? `${publicBase}/${key}` : key;
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    const r2 = getR2();
    if (!r2.ok) {
      return Response.json(
        { error: "R2 credentials ntizuzuye." },
        { status: 500 }
      );
    }

    const body = await request.json();
    const actionType = String(body.action || "sign");

    // 1. Gutangiza Multipart Upload (amadosiye manini nka 1GB+)
    if (actionType === "multipart-create") {
      const safeName = sanitizeFileName(body.fileName || "video.mp4");
      const contentType = String(body.fileType || "application/octet-stream");
      const folderPrefix = normalizePrefix(body.folderPrefix || "");
      const key = `${folderPrefix}${Date.now()}_${safeName}`;

      const created = await r2.client.send(
        new CreateMultipartUploadCommand({
          Bucket: r2.bucket,
          Key: key,
          ContentType: contentType,
        })
      );

      if (!created.UploadId) {
        return Response.json(
          { error: "Byanze gufata UploadId ya multipart." },
          { status: 500 }
        );
      }

      return Response.json({
        ok: true,
        key,
        uploadId: created.UploadId,
        publicUrl: buildPublicUrl(r2.publicBase, key),
      });
    }

    // 2. Gusaba presigned URL ya buri part (partNumber = 1..N)
    if (actionType === "multipart-part-url") {
      const key = String(body.key || "").replace(/^\/+/, "");
      const uploadId = String(body.uploadId || "");
      const partNumber = Number(body.partNumber || 0);

      if (!key || !uploadId || partNumber < 1) {
        return Response.json(
          { error: "key, uploadId cyangwa partNumber birabuze." },
          { status: 400 }
        );
      }

      const partUrl = await getSignedUrl(
        r2.client,
        new UploadPartCommand({
          Bucket: r2.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
        }),
        { expiresIn: 86400 }
      );

      return Response.json({ ok: true, partUrl });
    }

    // 3. Gusoza Multipart Upload igihe parts zose zirangiye
    if (actionType === "multipart-complete") {
      const key = String(body.key || "").replace(/^\/+/, "");
      const uploadId = String(body.uploadId || "");
      const parts = Array.isArray(body.parts) ? body.parts : [];

      if (!key || !uploadId || parts.length === 0) {
        return Response.json(
          { error: "parts ntizuzuye mu gusoza multipart upload." },
          { status: 400 }
        );
      }

      const sortedParts = [...parts]
        .map((p: any) => ({
          PartNumber: Number(p.PartNumber),
          ETag: String(p.ETag || "").replace(/^"+|"+$/g, ""),
        }))
        .filter((p) => p.PartNumber >= 1 && p.ETag)
        .sort((a, b) => a.PartNumber - b.PartNumber)
        .map((p) => ({
          PartNumber: p.PartNumber,
          ETag: `"${p.ETag}"`,
        }));

      await r2.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: r2.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: sortedParts },
        })
      );

      return Response.json({
        ok: true,
        key,
        publicUrl: buildPublicUrl(r2.publicBase, key),
      });
    }

    // 4. Guhagarika Multipart Upload niba ibaye abort
    if (actionType === "multipart-abort") {
      const key = String(body.key || "").replace(/^\/+/, "");
      const uploadId = String(body.uploadId || "");
      if (key && uploadId) {
        await r2.client.send(
          new AbortMultipartUploadCommand({
            Bucket: r2.bucket,
            Key: key,
            UploadId: uploadId,
          })
        );
      }
      return Response.json({ ok: true });
    }

    // 5. Default: Presigned PUT URL y'amadosiye mato (< 25MB)
    const safeName = sanitizeFileName(body.fileName || "file");
    const contentType = String(body.fileType || "application/octet-stream");
    const folderPrefix = normalizePrefix(body.folderPrefix || "");
    const key = `${folderPrefix}${Date.now()}_${safeName}`;

    const uploadUrl = await getSignedUrl(
      r2.client,
      new PutObjectCommand({
        Bucket: r2.bucket,
        Key: key,
        ContentType: contentType,
      }),
      { expiresIn: 86400 }
    );

    return Response.json({
      ok: true,
      key,
      uploadUrl,
      publicUrl: buildPublicUrl(r2.publicBase, key),
    });
  } catch (err: any) {
    return Response.json(
      { error: err?.message || "Byanze gutegura upload kuri R2." },
      { status: 500 }
    );
  }
}
