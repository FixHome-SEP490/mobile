/**
 * Wraps an async action so a second tap while it is still running is ignored (logout, a send...).
 * `onBusyChange` lets a screen disable its button for the duration.
 */
export function singleFlight<A extends unknown[]>(
  action: (...args: A) => Promise<void>,
  onBusyChange?: (busy: boolean) => void,
): (...args: A) => Promise<void> {
  let running = false;
  return async (...args: A) => {
    if (running) return;
    running = true;
    onBusyChange?.(true);
    try {
      await action(...args);
    } finally {
      running = false;
      onBusyChange?.(false);
    }
  };
}
