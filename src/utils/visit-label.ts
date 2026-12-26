import { useEffect, useState } from 'react';

/**
 * #445(2): the title of a multi-device visit. One name is not enough: "Sửa điều hòa" for a visit of an air conditioner and a fridge
 * reads as if only the first device were booked. Two named devices read "Sửa điều hòa + Sửa tủ lạnh"; otherwise the first name and
 * how many more ("Sửa điều hòa + 2 thiết bị").
 */
export function visitServiceTitle(names: readonly (string | null | undefined)[], fallback = 'Yêu cầu dịch vụ'): string {
  const clean = names.map((name) => (typeof name === 'string' ? name.trim() : ''));
  const first = clean[0] || clean.find(Boolean) || fallback;
  if (clean.length <= 1) return first;
  if (clean.length === 2 && clean[0] && clean[1]) return `${clean[0]} + ${clean[1]}`;
  return `${first} + ${clean.length - 1} thiết bị`;
}


/**
 * Reads the device names of a visit once (no polling: the devices of a visit do not change). Null until read, or when there is no
 * visit or the read failed: the caller then keeps its single-device wording.
 */
export function useVisitDeviceNames(
  groupId: string | null | undefined,
  read: (groupId: string) => Promise<readonly (string | null | undefined)[]>,
): (string | null | undefined)[] | null {
  const [names, setNames] = useState<{ groupId: string; names: (string | null | undefined)[] } | null>(null);
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    read(groupId).then((next) => { if (live) setNames({ groupId, names: [...next] }); }).catch(() => undefined);
    return () => { live = false; };
    // `read` is a module-level loader; the visit id alone decides when to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);
  return groupId && names?.groupId === groupId && names.names.length > 0 ? names.names : null;
}
