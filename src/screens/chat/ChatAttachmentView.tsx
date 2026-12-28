// src/screens/chat/ChatAttachmentView.tsx
//
// The photo or video inside a chat bubble (PO 18/10/2026). A photo loads with the bearer token (no public link
// exists); a video streams through a short-lived link, only after it is tapped, and "Thử lại" asks for a new link.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { messagingApi, type ChatAttachment } from '../../api/messaging.api';
import { apiUrl, type VideoLink } from '../../api/media.api';

function Player({ uri, onError }: { uri: string; onError: () => void }) {
  const player = useVideoPlayer(uri, (p) => { p.play(); });
  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => { if (status === 'error') onError(); });
    return () => sub.remove();
  }, [player, onError]);
  return <VideoView player={player} nativeControls contentFit="contain" style={styles.fill} />;
}

export default function ChatAttachmentView({
  messageId, attachment, localUri, textColor, photoSource,
}: {
  messageId: string;
  attachment: Pick<ChatAttachment, 'kind'>;
  localUri?: string;
  textColor: string;
  /** Where the photo is read from; the order chat's own route when left out. Must keep the same identity between renders. */
  photoSource?: (messageId: string, attempt: number) => Promise<{ uri: string; headers?: Record<string, string> }>;
}) {
  const isVideo = attachment.kind === 'video';
  const [photo, setPhoto] = useState<{ uri: string; headers?: Record<string, string> } | null>(localUri && !isVideo ? { uri: localUri } : null);
  const [failed, setFailed] = useState(false);
  const [link, setLink] = useState<VideoLink | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [viewing, setViewing] = useState(false);
  // Each new photo attempt re-reads the token (renewed when expired); one silent retry, then "Chạm để thử lại".
  const [attempt, setAttempt] = useState(0);
  const autoRetried = useRef(false);

  useEffect(() => {
    if (isVideo || localUri || messageId.startsWith('local-')) return;
    let live = true;
    (photoSource ? photoSource(messageId, attempt) : messagingApi.getAttachmentPhotoSource(messageId, attempt)).then((s) => { if (live) setPhoto(s); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [messageId, isVideo, localUri, attempt, photoSource]);

  const onPhotoError = useCallback(() => {
    if (localUri) { setFailed(true); return; }
    if (!autoRetried.current) { autoRetried.current = true; setAttempt((n) => n + 1); return; }
    setFailed(true);
  }, [localUri]);
  const retryPhoto = useCallback(() => {
    setFailed(false);
    setPhoto(null);
    setAttempt((n) => n + 1);
  }, []);

  const open = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      setLink(await messagingApi.getAttachmentVideoLink(messageId));
      setPlaying(true);
      setViewing(true);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [messageId]);
  const onPlayerError = useCallback(() => { setPlaying(false); setFailed(true); }, []);

  return (
    <View style={styles.tile} testID={`chat-attachment-${messageId}`}>
      {isVideo ? (
        (
          <TouchableOpacity
            style={styles.fill}
            disabled={loading || messageId.startsWith('local-')}
            onPress={open}
            accessibilityRole="button"
            accessibilityLabel={failed ? 'Thử lại phát video' : 'Phát video'}
          >
            {link ? <Image source={{ uri: apiUrl(link.posterUrl) }} style={styles.fill} /> : null}
            <View style={styles.center}>
              {loading ? <ActivityIndicator color={textColor} /> : failed ? (
                <Text style={[styles.note, { color: textColor }]}>Chưa phát được video. Chạm để thử lại.</Text>
              ) : <Ionicons name="play-circle-outline" size={44} color={textColor} />}
            </View>
          </TouchableOpacity>
        )
      ) : photo && !failed ? (
        <TouchableOpacity style={styles.fill} activeOpacity={0.9} onPress={() => setViewing(true)} accessibilityRole="imagebutton" accessibilityLabel="Xem ảnh lớn">
          <Image source={photo} style={styles.fill} resizeMode="cover" onError={onPhotoError} accessibilityLabel="Ảnh trong cuộc trò chuyện" />
        </TouchableOpacity>
      ) : failed && !localUri && !messageId.startsWith('local-') ? (
        <TouchableOpacity style={styles.center} onPress={retryPhoto} accessibilityRole="button" accessibilityLabel="Tải lại ảnh">
          <Text style={[styles.note, { color: textColor }]}>Chưa tải được ảnh. Chạm để thử lại.</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.center}>
          {failed ? <Text style={[styles.note, { color: textColor }]}>Chưa tải được ảnh.</Text> : <ActivityIndicator color={textColor} />}
        </View>
      )}
      <Modal visible={viewing} transparent animationType="fade" onRequestClose={() => { setViewing(false); setPlaying(false); }}>
        <View style={styles.viewer}>
          {isVideo ? (playing && link ? <Player uri={apiUrl(link.url)} onError={onPlayerError} /> : null)
            : photo ? <Image source={photo} style={styles.fill} resizeMode="contain" /> : null}
          <TouchableOpacity
            style={styles.close}
            onPress={() => { setViewing(false); setPlaying(false); }}
            accessibilityRole="button"
            accessibilityLabel="Đóng"
          >
            <Ionicons name="close" size={28} color="#fff" />
          </TouchableOpacity>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { width: 220, height: 165, borderRadius: 12, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.08)', marginBottom: 6 },
  fill: { width: '100%', height: '100%' },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 8 },
  viewer: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  close: { position: 'absolute', top: 48, right: 16, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  note: { fontSize: 12, textAlign: 'center' },
});
