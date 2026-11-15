import type { ActionFunctionArgs } from "react-router";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const S3_ACCOUNT_ID = "afaff4053b7022256d9c6a8374c0b45b";
const R2_BUCKET_NAME = "rebanova";
const PUBLIC_R2_URL = "https://media.rebanova.store";

const s3 = new S3Client({
  region: "auto",
  endpoint: `https://afaff4053b7022256d9c6a8374c0b45b.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: "0150e09e48cd7e955192d7f2d15ba841",
    secretAccessKey: "3a449a6bbc0f4194271ea923bc9c6d7f29dd8a3fe2310d186a81f1c1a6e9b367",
  },
});

export async function action({ request }: ActionFunctionArgs) {
  try {
    const body = await request.json() as { fileName: string; fileType: string };
    
    if (!body.fileName) {
      return Response.json({ success: false, error: "Nta filename yatanzwe." }, { status: 400 });
    }

    const safeName = body.fileName.replace(/[^a-zA-Z0-9_.-]/g, "_");
    const objectKey = `media/${Date.now()}_${safeName}`;

    const command = new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: objectKey,
      ContentType: body.fileType || "video/mp4",
    });

    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 86400 });
    const publicUrl = `${PUBLIC_R2_URL}/${objectKey}`;

    return Response.json({ success: true, uploadUrl, publicUrl });
  } catch (err: any) {
    console.error("Presigned URL Error:", err);
    return Response.json({ success: false, error: err.message || "Failed to generate presigned URL" }, { status: 500 });
  }
}