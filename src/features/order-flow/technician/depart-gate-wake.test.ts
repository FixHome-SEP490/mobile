import { AppState } from 'react-native';
import { departGateWake } from './depart-gate-wake';

describe('#391 departGateWake', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('wakes right after the opening time, not 30 s later or on a tap', () => {
    const wake = jest.fn();
    const stop = departGateWake(10_000 + 5_000, wake, () => 10_000);
    jest.advanceTimersByTime(5_000);
    expect(wake).not.toHaveBeenCalled();
    jest.advanceTimersByTime(300);
    expect(wake).toHaveBeenCalledTimes(1);
    stop();
  });

  it('wakes when the app comes back to the front and stops after cleanup', () => {
    let listener: ((state: string) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => { listener = fn; return { remove }; }) as never);
    const wake = jest.fn();
    const stop = departGateWake(Number.NaN, wake);
    listener?.('background');
    expect(wake).not.toHaveBeenCalled();
    listener?.('active');
    expect(wake).toHaveBeenCalledTimes(1);
    stop();
    expect(remove).toHaveBeenCalled();
  });

  it('sets no timer for a past or unknown opening time', () => {
    const wake = jest.fn();
    const stop = departGateWake(1_000, wake, () => 5_000);
    jest.advanceTimersByTime(60_000);
    expect(wake).not.toHaveBeenCalled();
    stop();
  });
});
