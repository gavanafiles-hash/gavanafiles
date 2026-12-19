import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const TRASH_PREFIX = ".trash/";
const FOLDER_MARKER = ".keep";

const R2_DEFAULTS = {
  accountId: "373f960429964ed148f87f6619e2cbc0",
  bucket: "files",
  publicBaseUrl: "https://pub-c387041a822e4664b8dc01bcae9910c7.r2.dev",
  accessKeyId: "7b98c5de94b07a1e8a795dd705a9b9d1",
};

function encodeCopySource(bucket: string, key: string) {
  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${bucket}/${encodedKey}`;
}

function getR2() {
  const accountId = (
    process.env.R2_ACCOUNT_ID ||
    process.env.CLOUDFLARE_ACCOUNT_ID ||
    R2_DEFAULTS.accountId
  ).trim();
  const accessKeyId = (
    process.env.R2_ACCESS_KEY_ID || R2_DEFAULTS.accessKeyId
  ).trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = (
    process.env.R2_BUCKET_NAME || R2_DEFAULTS.bucket
  ).trim();
  const publicBase = (
    process.env.R2_PUBLIC_BASE_URL || R2_DEFAULTS.publicBaseUrl
  )
    .trim()
    .replace(/\/+$/, "");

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
    accountId,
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

function sanitizeSegment(raw: string) {
  return String(raw || "")
    .trim()
    .replace(/[\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, "-");
}

function buildPublicUrl(publicBase: string, key: string) {
  return publicBase ? `${publicBase}/${key}` : key;
}

function formatErrorMessage(err: any, fallback: string) {
  const code = err?.Code || err?.code || err?.name || "";
  const msg = err?.message || "";
  if (code && msg && !msg.includes(code)) {
    return `${code}: ${msg}`;
  }
  return msg || code || fallback;
}

async function computeBucketUsage(client: S3Client, bucket: string) {
  let continuationToken: string | undefined;
  let totalBytes = 0;
  let totalFiles = 0;

  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: continuationToken,
      })
    );

    for (const obj of page.Contents || []) {
      const key = obj.Key || "";
      if (!key || key.endsWith(`/${FOLDER_MARKER}`) || key === FOLDER_MARKER) {
        continue;
      }
      totalBytes += Number(obj.Size || 0);
      if (!key.startsWith(TRASH_PREFIX)) {
        totalFiles += 1;
      }
    }

    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  return { totalBytes, totalFiles };
}

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    const r2 = getR2();
    if (!r2.ok) {
      return Response.json(
        { error: "R2 credentials ntizuzuye. Shyiramo R2_SECRET_ACCESS_KEY." },
        { status: 500 }
      );
    }

    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "drive";
    const usage = await computeBucketUsage(r2.client, r2.bucket);

    if (mode === "trash") {
      const res = await r2.client.send(
        new ListObjectsV2Command({
          Bucket: r2.bucket,
          Prefix: TRASH_PREFIX,
        })
      );

      const items = (res.Contents || [])
        .filter((obj) => obj.Key && !obj.Key.endsWith(FOLDER_MARKER))
        .map((obj) => {
          const trashKey = obj.Key!;
          const withoutTrash = trashKey.slice(TRASH_PREFIX.length);
          const parts = withoutTrash.split("/");
          const ts = parts[0] || "";
          const originalKey = parts.slice(1).join("/") || withoutTrash;
          const isFolder = originalKey.endsWith("/");
          const cleanName = isFolder
            ? originalKey.slice(0, -1).split("/").pop() || originalKey
            : originalKey.split("/").pop() || originalKey;

          return {
            key: trashKey,
            originalKey,
            name: cleanName,
            isFolder,
            size: Number(obj.Size || 0),
            lastModified: obj.LastModified ? obj.LastModified.toISOString() : "",
            url: buildPublicUrl(r2.publicBase, trashKey),
            deletedAt: ts,
          };
        });

      return Response.json({
        ok: true,
        items,
        totalStorageBytes: usage.totalBytes,
        totalFilesCount: usage.totalFiles,
      });
    }

    const prefix = normalizePrefix(url.searchParams.get("prefix") || "");
    const res = await r2.client.send(
      new ListObjectsV2Command({
        Bucket: r2.bucket,
        Prefix: prefix,
        Delimiter: "/",
      })
    );

    const folders = (res.CommonPrefixes || [])
      .map((cp) => cp.Prefix || "")
      .filter((p) => p && p !== TRASH_PREFIX)
      .map((p) => {
        const trimmed = p.replace(/\/+$/, "");
        const name = trimmed.split("/").pop() || trimmed;
        return { name, prefix: p };
      });

    const files = (res.Contents || [])
      .filter(
        (obj) =>
          obj.Key &&
          obj.Key !== prefix &&
          !obj.Key.endsWith("/") &&
          !obj.Key.endsWith(`/${FOLDER_MARKER}`) &&
          obj.Key !== FOLDER_MARKER
      )
      .map((obj) => {
        const key = obj.Key!;
        const name = key.split("/").pop() || key;
        return {
          key,
          name,
          prefix,
          size: Number(obj.Size || 0),
          lastModified: obj.LastModified ? obj.LastModified.toISOString() : "",
          url: buildPublicUrl(r2.publicBase, key),
        };
      });

    return Response.json({
      ok: true,
      prefix,
      folders,
      files,
      totalStorageBytes: usage.totalBytes,
      totalFilesCount: usage.totalFiles,
    });
  } catch (err: any) {
    return Response.json(
      { error: formatErrorMessage(err, "Byanze gusoma amadosiye kuri R2.") },
      { status: 500 }
    );
  }
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    const r2 = getR2();
    if (!r2.ok) {
      return Response.json(
        { error: "R2 credentials ntizuzuye. Shyiramo R2_SECRET_ACCESS_KEY." },
        { status: 500 }
      );
    }

    const body = await request.json();
    const intent = String(body.intent || "");

    if (intent === "download-url") {
      const key = String(body.key || "").replace(/^\/+/, "");
      if (!key) {
        return Response.json({ error: "Key irabuze." }, { status: 400 });
      }
      const url = await getSignedUrl(
        r2.client,
        new GetObjectCommand({ Bucket: r2.bucket, Key: key }),
        { expiresIn: 3600 }
      );
      return Response.json({ ok: true, downloadUrl: url });
    }

    if (intent === "create-folder") {
      const safeName = sanitizeSegment(body.folderName || "");
      if (!safeName) {
        return Response.json(
          { error: "Izina rya folder ntiryemewe." },
          { status: 400 }
        );
      }
      const parentPrefix = normalizePrefix(body.parentPrefix || "");
      const folderPrefix = `${parentPrefix}${safeName}/`;
      const markerKey = `${folderPrefix}${FOLDER_MARKER}`;

      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.bucket,
          Key: markerKey,
          Body: Buffer.from("", "utf-8"),
          ContentType: "application/x-empty",
        })
      );

      return Response.json({
        ok: true,
        folder: { name: safeName, prefix: folderPrefix },
      });
    }

    if (intent === "delete-folder") {
      const folderPrefix = normalizePrefix(body.prefix || "");
      if (!folderPrefix || folderPrefix === TRASH_PREFIX) {
        return Response.json(
          { error: "Folder prefix ntiryemewe." },
          { status: 400 }
        );
      }

      let continuationToken: string | undefined;
      let deletedCount = 0;

      do {
        const listed = await r2.client.send(
          new ListObjectsV2Command({
            Bucket: r2.bucket,
            Prefix: folderPrefix,
            ContinuationToken: continuationToken,
          })
        );

        const keys = (listed.Contents || [])
          .map((o) => o.Key)
          .filter((k): k is string => Boolean(k));

        if (keys.length > 0) {
          await r2.client.send(
            new DeleteObjectsCommand({
              Bucket: r2.bucket,
              Delete: {
                Objects: keys.map((Key) => ({ Key })),
                Quiet: true,
              },
            })
          );
          deletedCount += keys.length;
        }

        continuationToken = listed.IsTruncated
          ? listed.NextContinuationToken
          : undefined;
      } while (continuationToken);

      return Response.json({ ok: true, deletedCount });
    }

    if (intent === "move-to-trash") {
      const key = String(body.key || "").replace(/^\/+/, "");
      if (!key) {
        return Response.json({ error: "Key irabuze." }, { status: 400 });
      }
      const trashKey = `${TRASH_PREFIX}${Date.now()}_${key}`;
      await r2.client.send(
        new CopyObjectCommand({
          Bucket: r2.bucket,
          CopySource: encodeCopySource(r2.bucket, key),
          Key: trashKey,
        })
      );
      await r2.client.send(
        new DeleteObjectCommand({ Bucket: r2.bucket, Key: key })
      );
      return Response.json({ ok: true, trashKey });
    }

    if (intent === "restore-from-trash") {
      const trashKey = String(body.trashKey || "").replace(/^\/+/, "");
      if (!trashKey.startsWith(TRASH_PREFIX)) {
        return Response.json(
          { error: "Trash key ntibashije gusomwa." },
          { status: 400 }
        );
      }
      const withoutTrash = trashKey.slice(TRASH_PREFIX.length);
      const originalKey = withoutTrash.split("/").slice(1).join("/");
      if (!originalKey) {
        return Response.json(
          { error: "Inzira y'umwimerere yaburiwe." },
          { status: 400 }
        );
      }

      await r2.client.send(
        new CopyObjectCommand({
          Bucket: r2.bucket,
          CopySource: encodeCopySource(r2.bucket, trashKey),
          Key: originalKey,
        })
      );
      await r2.client.send(
        new DeleteObjectCommand({ Bucket: r2.bucket, Key: trashKey })
      );
      return Response.json({ ok: true, restoredKey: originalKey });
    }

    if (intent === "delete-permanent") {
      const key = String(body.key || "").replace(/^\/+/, "");
      if (!key) {
        return Response.json({ error: "Key irabuze." }, { status: 400 });
      }
      await r2.client.send(
        new DeleteObjectCommand({ Bucket: r2.bucket, Key: key })
      );
      return Response.json({ ok: true });
    }

    if (intent === "rename") {
      const oldKey = String(body.oldKey || "").replace(/^\/+/, "");
      const safeNewName = sanitizeSegment(body.newName || "");
      if (!oldKey || !safeNewName) {
        return Response.json(
          { error: "oldKey cyangwa newName birabuze." },
          { status: 400 }
        );
      }
      const parts = oldKey.split("/");
      parts[parts.length - 1] = safeNewName;
      const newKey = parts.join("/");

      await r2.client.send(
        new CopyObjectCommand({
          Bucket: r2.bucket,
          CopySource: encodeCopySource(r2.bucket, oldKey),
          Key: newKey,
        })
      );
      await r2.client.send(
        new DeleteObjectCommand({ Bucket: r2.bucket, Key: oldKey })
      );

      return Response.json({
        ok: true,
        newKey,
        url: buildPublicUrl(r2.publicBase, newKey),
      });
    }

    return Response.json({ error: "Intent ntizwi." }, { status: 400 });
  } catch (err: any) {
    return Response.json(
      { error: formatErrorMessage(err, "Byanze gukora igikorwa kuri R2.") },
      { status: 500 }
    );
  }
}
