import { singleFlight } from './single-flight';

describe('singleFlight (bug 416: logout double tap)', () => {
  it('ignores a second call while the first is running, then allows a new one', async () => {
    let release!: () => void;
    const action = jest.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    const busy = jest.fn();
    const run = singleFlight(action, busy);

    const first = run();
    const second = run();
    expect(action).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    expect(busy.mock.calls).toEqual([[true], [false]]);

    const third = run();
    release();
    await third;
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('releases the lock when the action fails', async () => {
    const action = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(undefined);
    const run = singleFlight(action);
    await expect(run()).rejects.toThrow('x');
    await run();
    expect(action).toHaveBeenCalledTimes(2);
  });
});
