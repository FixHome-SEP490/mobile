// src/services/shrink-photo.ts
//
// Technician papers go straight from the phone to storage. A 12 MP camera photo is 3 to 8 MB, which is fine on
// Wi-Fi and a long, failure-prone upload on a phone hotspot. Backend and face match read at most 1600 px
// (FaceMatchService MAX_SIDE), so anything larger is bytes on the wire for nothing.

import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type { KycMimeType } from '../api/technician-verification.api';

const MAX_SIDE = 1600;
const QUALITY = 0.8;

export interface UploadPhoto { uri: string; mimeType: KycMimeType; fileSize: number }

/**
 * The photo as a JPEG with its longer side at most 1600 px. Never fails the upload: if the image cannot be
 * re-encoded the original is sent as it is. `width`/`height` come from the picker; without them the photo is
 * only re-encoded, not resized.
 */
export async function shrinkPhotoForUpload(photo: {
  uri: string; mimeType: KycMimeType; fileSize?: number | null; width?: number | null; height?: number | null;
}): Promise<UploadPhoto> {
  const original: UploadPhoto = { uri: photo.uri, mimeType: photo.mimeType, fileSize: photo.fileSize || 1 };
  try {
    const long = Math.max(photo.width ?? 0, photo.height ?? 0);
    const resize = long > MAX_SIDE ? [{ resize: (photo.width ?? 0) >= (photo.height ?? 0) ? { width: MAX_SIDE } : { height: MAX_SIDE } }] : [];
    const out = await manipulateAsync(photo.uri, resize, { compress: QUALITY, format: SaveFormat.JPEG });
    const size = (await (await fetch(out.uri)).blob()).size;
    // Never send more than the original (a small PNG can grow when re-encoded as a JPEG).
    if (!size || (photo.fileSize && size >= photo.fileSize)) return original;
    return { uri: out.uri, mimeType: 'image/jpeg', fileSize: size };
  } catch {
    return original;
  }
}
