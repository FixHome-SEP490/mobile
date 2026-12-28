// The assistant on the phone follows the web's rules (PO 18/10/2026).
import {
  AI_MAX_VIDEOS,
  BOOKING_MAX_VIDEOS,
  bookingMediaIds,
  chatMediaLeftOut,
  chatAttachmentSummary,
  nextPinnedService,
  photosByAppliance,
  showsManualBooking,
  manualBookingCarry,
  quickReplies,
  revealSteps,
  REVEAL_STEPS,
  videoDuration,
  videoMimeType,
  videoProblem,
} from './ai-chat-logic';

describe('quick replies', () => {
  it('offers Rồi/Chưa for a "chưa" question and Có/Không for a "không" question', () => {
    expect(quickReplies('Anh/chị đã thử rút điện cắm lại chưa?')).toEqual(['Rồi', 'Chưa', 'Không rõ']);
    expect(quickReplies('Máy có kêu to không ?')).toEqual(['Có', 'Không', 'Không rõ']);
  });

  it('offers nothing for an open question, a statement or no question', () => {
    expect(quickReplies('Máy lạnh nhà mình hiệu gì ạ?')).toEqual([]);
    expect(quickReplies('Em xem rồi, không sao đâu.')).toEqual([]);
    expect(quickReplies(undefined)).toEqual([]);
    expect(quickReplies(null)).toEqual([]);
  });
});

describe('writing a reply out', () => {
  it('grows by whole words and ends on the full text', () => {
    const text = 'Dạ khả năng là gioăng bị mòn ạ';
    const steps = revealSteps(text);
    expect(steps[steps.length - 1]).toBe(text);
    expect(steps.every((step) => text.startsWith(step))).toBe(true);
    expect(steps.every((step) => !step.endsWith(' '))).toBe(true);
  });

  it('keeps a long reply to a bounded number of steps and a single word to one', () => {
    const long = Array.from({ length: 400 }, (_, i) => `từ${i}`).join(' ');
    expect(revealSteps(long).length).toBeLessThanOrEqual(REVEAL_STEPS);
    expect(revealSteps('Dạ')).toEqual(['Dạ']);
  });
});

describe('the pinned service', () => {
  const specific = { serviceCode: 'SUA_VOI_NUOC', nameVi: 'Sửa vòi nước' };
  const fallback = { serviceCode: 'DICH_VU_KHAC', nameVi: 'Dịch vụ khác' };
  const other = { serviceCode: 'SUA_MAY_LANH', nameVi: 'Sửa máy lạnh' };

  it('keeps a specific service when the next reply only offers a catch-all', () => {
    expect(nextPinnedService(specific, fallback)).toBe(specific);
  });

  it('takes a new specific service, a first catch-all, and keeps the current one when nothing is offered', () => {
    expect(nextPinnedService(specific, other)).toBe(other);
    expect(nextPinnedService(null, fallback)).toBe(fallback);
    expect(nextPinnedService(specific, undefined)).toBe(specific);
  });
});

describe('videos for the technician', () => {
  it('accepts MP4, MOV and WebM up to 50 MB, two at most', () => {
    expect(videoProblem({ type: 'video/mp4', sizeBytes: 1024 }, 0)).toBeNull();
    expect(videoProblem({ type: 'video/quicktime', sizeBytes: null }, 1)).toBeNull();
    expect(videoProblem({ type: 'video/webm', sizeBytes: 50 * 1024 * 1024 }, 0)).toBeNull();
    expect(videoProblem({ type: 'video/mp4', sizeBytes: 1 }, AI_MAX_VIDEOS)).toBe('Gửi được tối đa 2 video.');
    expect(videoProblem({ type: 'video/x-msvideo', sizeBytes: 1 }, 0)).toBe('Chỉ gửi được video MP4, MOV hoặc WebM.');
    expect(videoProblem({ type: 'video/mp4', sizeBytes: 50 * 1024 * 1024 + 1 }, 0)).toBe('Video lớn hơn 50 MB, vui lòng quay ngắn hơn.');
  });

  it('works out the type when the picker reports none', () => {
    expect(videoMimeType('file:///clip.MOV', null)).toBe('video/quicktime');
    expect(videoMimeType('file:///clip.webm', '')).toBe('video/webm');
    expect(videoMimeType('file:///clip', undefined)).toBe('video/mp4');
    expect(videoMimeType('file:///clip.mov', 'video/x-m4v')).toBe('video/mp4');
    expect(videoMimeType('file:///clip.mp4', 'VIDEO/MP4')).toBe('video/mp4');
  });

  it('shows the length as m:ss and nothing when unknown', () => {
    expect(videoDuration(23_400)).toBe('0:23');
    expect(videoDuration(61_000)).toBe('1:01');
    expect(videoDuration(null)).toBe('');
    expect(videoDuration(0)).toBe('');
    expect(videoDuration(Number.NaN)).toBe('');
  });
});

describe('handing the chat over to the booking', () => {
  const chat = [
    { uploadId: 'chat-photo-1', kind: 'image' as const },
    { uploadId: 'chat-video-1', kind: 'video' as const },
    { uploadId: 'chat-photo-2', kind: 'image' as const },
    { uploadId: 'chat-video-2', kind: 'video' as const },
    { uploadId: 'chat-video-3', kind: 'video' as const },
  ];

  it('puts the booking photos first, then the chat photos while there is room, then two videos', () => {
    expect(bookingMediaIds(['own-1'], chat, 5)).toEqual(['own-1', 'chat-photo-1', 'chat-video-1', 'chat-photo-2', 'chat-video-2']);
    expect(BOOKING_MAX_VIDEOS).toBe(2);
  });

  it('drops chat photos past the five-photo limit but still sends the videos', () => {
    const own = ['own-1', 'own-2', 'own-3', 'own-4'];
    expect(bookingMediaIds(own, chat, 5)).toEqual([...own, 'chat-photo-1', 'chat-video-1', 'chat-video-2']);
  });

  it('never sends an id twice or an empty one', () => {
    expect(bookingMediaIds(['chat-photo-1'], [...chat.slice(0, 1), { uploadId: '', kind: 'image' }], 5)).toEqual(['chat-photo-1']);
    expect(bookingMediaIds([], [], 5)).toEqual([]);
  });

  it('says what goes along in plain words', () => {
    expect(chatAttachmentSummary(chat)).toBe('2 ảnh, 3 video');
    expect(chatAttachmentSummary(chat.filter((c) => c.kind === 'video'))).toBe('3 video');
    expect(chatAttachmentSummary([])).toBe('');
  });
});

describe('several appliances in one chat', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { bookableDevices, nextPinnedDevices } = require('./ai-chat-logic');
  const dev = (name: string, serviceId: string | null) => ({ deviceType: name, nameVi: name, service: serviceId ? { serviceCode: name, nameVi: name, serviceId } : null });
  it('keeps only devices with a service, at most five like the backend visit limit', () => {
    expect(bookableDevices({ devices: [dev('a', 's1'), dev('b', null), dev('c', 's3'), dev('d', 's4'), dev('e', 's5'), dev('f', 's6'), dev('g', 's7')] }).map((d: { nameVi: string }) => d.nameVi)).toEqual(['a', 'c', 'd', 'e', 'f']);
  });
  it('pins from two bookable devices, empties on fewer, and keeps the list when a reply has none', () => {
    const two = [dev('a', 's1'), dev('b', 's2')];
    expect(nextPinnedDevices([], { devices: two })).toHaveLength(2);
    expect(nextPinnedDevices(two, { devices: [dev('a', 's1')] })).toEqual([]);
    expect(nextPinnedDevices(two, {})).toBe(two);
  });
});

describe('photo labels, price breakdown and disagreement', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { photoLabel, priceBreakdown, wordsForDescription } = require('./ai-chat-logic');
  const sent = { sender: 'user', images: ['a', 'b'] };
  const reply = (photos: unknown[]) => ({ sender: 'bot', reply: { photos } });

  it('labels each photo from the first reply that reports its photos', () => {
    const messages = [sent, { sender: 'bot' }, reply([{ index: 0, nameVi: 'Tủ lạnh' }, { index: 1, nameVi: 'Máy giặt', uncertain: true }])];
    expect(photoLabel(messages, 0, 0)).toEqual({ text: 'Tủ lạnh', uncertain: false, correction: 'Ảnh 1 là ' });
    expect(photoLabel(messages, 0, 1)).toEqual({ text: 'Máy giặt?', uncertain: true, correction: 'Ảnh 2 là ' });
  });
  it('says "Chưa nhận ra" for an unread photo and nothing before a reply or past the next customer turn', () => {
    expect(photoLabel([sent, reply([{ index: 0, nameVi: null }])], 0, 0)?.text).toBe('Chưa nhận ra');
    expect(photoLabel([sent], 0, 0)).toBeNull();
    expect(photoLabel([sent, { sender: 'user' }, reply([{ index: 0, nameVi: 'X' }])], 0, 0)).toBeNull();
    expect(photoLabel([{ sender: 'user', images: ['a'] }, reply([])], 0, 0)).toBeNull();
    expect(photoLabel([{ sender: 'user', images: ['a'] }, reply([{ index: 0, nameVi: null }])], 0, 0)?.correction).toBe('Ảnh này là ');
  });
  it('explains a price made of labour and parts, and stays silent without parts', () => {
    expect(priceBreakdown({ priceEstimate: { min: 1, currency: 'VND', requiresAssessment: false, labourMin: 150000, labourMax: 250000, partsMax: 400000 } }))
      .toBe('Gồm tiền công dịch vụ 150.000\u00a0₫ – 250.000\u00a0₫. Linh kiện/vật tư (nếu có) thợ khai trong báo giá và tính vào tổng thanh toán.');
    expect(priceBreakdown({ priceEstimate: { min: 1, currency: 'VND', requiresAssessment: false, labourMin: 150000, partsMax: 0 } })).toBeNull();
    expect(priceBreakdown({})).toBeNull();
  });
  it('drops "sai rồi" from the description, and the whole turn when nothing else was said', () => {
    expect(wordsForDescription('sai rồi, tủ vẫn kêu', { customerDisagreed: { restVi: 'tủ vẫn kêu' } })).toBe('tủ vẫn kêu');
    expect(wordsForDescription('sai rồi', { customerDisagreed: { restVi: '' } })).toBe('');
    expect(wordsForDescription('tủ kêu', undefined)).toBe('tủ kêu');
  });
});

describe('photosByAppliance', () => {
  const uploaded = (id: string) => (id === 'u-bad' ? { uri: 'f', done: false } : { uploadId: `srv-${id}`, uri: `file-${id}`, done: true });
  const messages = [
    { sender: 'user', images: ['a', 'b', 'c'], imageUploads: ['u1', null, 'u-bad'] },
    { sender: 'bot', reply: { photos: [{ index: 0, deviceType: 'FRIDGE' }, { index: 1, deviceType: 'AC' }, { index: 2, deviceType: 'AC' }, { index: 3, deviceType: null }] } },
  ];

  it('gives each uploaded photo to the appliance it was read as, skipping handed-over and unfinished ones', () => {
    const found = photosByAppliance(messages, uploaded);
    expect(found.get('FRIDGE')).toEqual([{ uploadId: 'srv-u1', uri: 'file-u1', name: 'tro-ly.jpg', type: 'image/jpeg' }]);
    expect(found.has('AC')).toBe(false);
  });
});

describe('showsManualBooking', () => {
  it('offers manual booking after an outage but not when a retry helps or a service is pinned', () => {
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'service_unavailable' }, false)).toBe(true);
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'rate_limited' }, false)).toBe(false);
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'validation' }, false)).toBe(false);
    expect(showsManualBooking({ status: 'unavailable', failureReason: 'request_failed' }, true)).toBe(false);
    expect(showsManualBooking({ status: 'ok' }, false)).toBe(false);
  });
});

describe('manualBookingCarry (M-19)', () => {
  it('carries the typed description, session and uploaded photos to the service picked by hand', () => {
    expect(manualBookingCarry('  Máy lạnh chảy nước ', 'session-1', [{ uploadId: 'u1', kind: 'image' }]))
      .toEqual({ description: 'Máy lạnh chảy nước', aiSessionId: 'session-1', attachmentUploadIds: [{ uploadId: 'u1', kind: 'image' }] });
  });
  it('carries nothing it does not have', () => {
    expect(manualBookingCarry('', null, [])).toEqual({});
    expect(manualBookingCarry(undefined, undefined, undefined)).toEqual({});
  });
});

describe('chatMediaLeftOut (bug 418)', () => {
  const img = (id: string) => ({ uploadId: id, kind: 'image' as const });
  it('counts the chat photos that do not fit beside the booking photos, matching what is sent', () => {
    const chat = [img('a'), img('b'), img('c'), img('d'), img('e'), img('f')];
    expect(chatMediaLeftOut(0, chat, 5)).toEqual({ photos: 1, videos: 0 });
    expect(chatMediaLeftOut(3, chat, 5)).toEqual({ photos: 4, videos: 0 });
    expect(chatMediaLeftOut(0, [img('a'), img('a')], 5)).toEqual({ photos: 0, videos: 0 });
    expect(chatMediaLeftOut(0, [{ uploadId: 'v1', kind: 'video' }, { uploadId: 'v2', kind: 'video' }, { uploadId: 'v3', kind: 'video' }], 5)).toEqual({ photos: 0, videos: 1 });
  });
});
