import { Platform } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type { EvidenceUploadImage } from '../../../api/orders.api';

/** Resizes a camera shot to a 1600px JPEG; keeps the original when the image manipulator is unavailable. */
export async function normalizeShot(asset: EvidenceUploadImage, base: string): Promise<EvidenceUploadImage> {
  if (Platform.OS === 'web') return asset;
  try {
    const normalized = await manipulateAsync(asset.uri, [{ resize: { width: 1600 } }], { compress: 0.85, format: SaveFormat.JPEG });
    if (normalized?.uri) return { uri: normalized.uri, name: `${asset.name.replace(/\.[^.]+$/, '') || base}.jpg`, type: 'image/jpeg' };
  } catch { /* keep the original */ }
  return asset;
}
