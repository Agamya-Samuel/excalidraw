import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";

/**
 * Scene blobs at rest are base64 of the buffer produced by Excalidraw's
 * `compressData()` (see packages/excalidraw/data/encode.ts) with the board's
 * `room_key` as the encryption key. The client (excalidraw-app/cloud/docScene.ts)
 * is the only other writer, so this module must stay byte-compatible with it.
 *
 * Layout of the concatenated buffer (all integers big-endian):
 *   version(4) | for each chunk: length(4) + bytes
 *
 * Outer buffer:  [ encodingMetadata, iv(12), ciphertext+tag ]
 * Inner buffer:  [ contentsMetadata, sceneJson ]
 *
 * `encodingMetadata` is `{"version":2,"compression":"pako@1","encryption":"AES-GCM"}`.
 * `contentsMetadata` is `null` for scene writes.
 */

const CONCAT_VERSION = 1;
const VERSION_BYTES = 4;
const CHUNK_SIZE_BYTES = 4;
const IV_LENGTH_BYTES = 12;
const GCM_TAG_BYTES = 16;

const concatBuffers = (buffers: Buffer[]): Buffer => {
  const size =
    VERSION_BYTES +
    CHUNK_SIZE_BYTES * buffers.length +
    buffers.reduce((acc, buffer) => acc + buffer.length, 0);
  const out = Buffer.alloc(size);
  out.writeUInt32BE(CONCAT_VERSION, 0);
  let cursor = VERSION_BYTES;
  for (const buffer of buffers) {
    out.writeUInt32BE(buffer.length, cursor);
    cursor += CHUNK_SIZE_BYTES;
    buffer.copy(out, cursor);
    cursor += buffer.length;
  }
  return out;
};

const splitBuffers = (buffer: Buffer): Buffer[] => {
  if (buffer.length < VERSION_BYTES) {
    throw new Error("scene blob is truncated");
  }
  const version = buffer.readUInt32BE(0);
  if (version > CONCAT_VERSION) {
    throw new Error(`unsupported scene encoding version ${version}`);
  }
  const chunks: Buffer[] = [];
  let cursor = VERSION_BYTES;
  while (cursor < buffer.length) {
    if (cursor + CHUNK_SIZE_BYTES > buffer.length) {
      throw new Error("scene blob is truncated");
    }
    const size = buffer.readUInt32BE(cursor);
    cursor += CHUNK_SIZE_BYTES;
    if (cursor + size > buffer.length) {
      throw new Error("scene blob chunk exceeds buffer");
    }
    chunks.push(buffer.subarray(cursor, cursor + size));
    cursor += size;
  }
  return chunks;
};

const keyBytes = (roomKey: string): Buffer => {
  const key = Buffer.from(roomKey, "base64url");
  if (key.length !== 16) {
    throw new Error("invalid room key");
  }
  return key;
};

export type SceneElement = { id?: string; version?: number } & Record<
  string,
  unknown
>;

/** Sum of element versions, matching Excalidraw's `getSceneVersion()`. */
export const getSceneVersion = (elements: readonly SceneElement[]): number =>
  elements.reduce(
    (acc, element) =>
      acc + (typeof element.version === "number" ? element.version : 0),
    0,
  );

export const encryptScene = (
  roomKey: string,
  elements: readonly SceneElement[],
): string => {
  const encodingMetadata = Buffer.from(
    JSON.stringify({
      version: 2,
      compression: "pako@1",
      encryption: "AES-GCM",
    }),
  );
  const contentsMetadata = Buffer.from(JSON.stringify(null));
  const sceneBuffer = Buffer.from(JSON.stringify(elements));

  const deflated = deflateSync(concatBuffers([contentsMetadata, sceneBuffer]));

  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv("aes-128-gcm", keyBytes(roomKey), iv);
  const ciphertext = Buffer.concat([
    cipher.update(deflated),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return concatBuffers([encodingMetadata, iv, ciphertext]).toString("base64");
};

export const decryptScene = (
  roomKey: string,
  blob: string,
): SceneElement[] => {
  const [encodingMetadataBuffer, iv, ciphertext] = splitBuffers(
    Buffer.from(blob, "base64"),
  );
  if (!encodingMetadataBuffer || !iv || !ciphertext) {
    throw new Error("scene blob is malformed");
  }
  const encodingMetadata = JSON.parse(
    encodingMetadataBuffer.toString("utf8"),
  ) as { compression?: string | null; encryption?: string | null };

  if (ciphertext.length < GCM_TAG_BYTES) {
    throw new Error("scene blob ciphertext is truncated");
  }
  const tag = ciphertext.subarray(ciphertext.length - GCM_TAG_BYTES);
  const data = ciphertext.subarray(0, ciphertext.length - GCM_TAG_BYTES);

  const decipher = createDecipheriv("aes-128-gcm", keyBytes(roomKey), iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);

  const decompressed = encodingMetadata.compression
    ? inflateSync(decrypted)
    : decrypted;

  const [, sceneBuffer] = splitBuffers(decompressed);
  if (!sceneBuffer) {
    throw new Error("scene blob is missing scene data");
  }

  const parsed = JSON.parse(sceneBuffer.toString("utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error("scene blob did not contain an element array");
  }
  return parsed as SceneElement[];
};
