import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  ListObjectsV2Command,
  paginateListObjectsV2,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encryptBackup, decryptBackup } from './backup-crypto.mjs';
import { loadLocalEnv } from './local-env.mjs';

function storage() {
  const { env, s3Endpoint, s3Bucket } = loadLocalEnv();
  const client = new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? s3Endpoint,
    region: process.env.S3_REGION ?? env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? env.S3_ACCESS_KEY,
      secretAccessKey: process.env.S3_SECRET_KEY ?? env.S3_SECRET_KEY,
    },
  });
  return { client, Bucket: process.env.S3_BUCKET ?? s3Bucket };
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function archiveObjects(directory, key) {
  const { client, Bucket } = storage();
  const manifest = [];
  mkdirSync(directory, { mode: 0o700 });
  function store(name, body) {
    writeFileSync(join(directory, name), key ? encryptBackup(body, key) : body, {
      mode: 0o600,
      flag: 'wx',
    });
  }
  try {
    for await (const page of paginateListObjectsV2({ client }, { Bucket })) {
      for (const item of page.Contents ?? []) {
        const object = await client.send(
          new GetObjectCommand({ Bucket, Key: item.Key, IfMatch: item.ETag }),
        );
        const body = Buffer.from(await object.Body.transformToByteArray());
        store(String(manifest.length), body);
        manifest.push({ key: item.Key, type: object.ContentType, hash: digest(body) });
      }
    }
    store('manifest', Buffer.from(JSON.stringify(manifest)));
    console.warn(`${manifest.length} objets archivés`);
  } finally {
    client.destroy();
  }
}
export async function verifyObjects(directory, key, destination) {
  const read = (name) => {
    const bytes = readFileSync(join(directory, name));
    return key ? decryptBackup(bytes, key) : bytes;
  };
  const manifest = JSON.parse(read('manifest').toString());
  const { client, Bucket } = storage();
  try {
    if (destination) {
      if (destination === Bucket) throw new Error('Choisissez un bucket distinct.');
      const page = await client.send(new ListObjectsV2Command({ Bucket: destination, MaxKeys: 1 }));
      if (page.Contents?.length) throw new Error('Le bucket de restauration doit être vide.');
    }
    for (const [index, item] of manifest.entries()) {
      const body = read(String(index));
      if (digest(body) !== item.hash) throw new Error('Objet incohérent dans la sauvegarde');
      if (destination)
        await client.send(
          new PutObjectCommand({
            Bucket: destination,
            Key: item.key,
            ContentType: item.type,
            Body: body,
            IfNoneMatch: '*',
          }),
        );
    }
    console.warn(`${manifest.length} objets vérifiés`);
  } finally {
    client.destroy();
  }
}
