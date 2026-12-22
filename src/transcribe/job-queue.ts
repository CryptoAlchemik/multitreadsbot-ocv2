type PositionListener = (position: number, total: number) => void;

interface Waiter {
  readonly grant: (release: () => void) => void;
  readonly onPosition?: PositionListener;
  cancelled: boolean;
}

/** FIFO queue that admits one holder at a time and reports 1-based positions (1 = running). */
export class FifoSlotQueue {
  private running = false;
  private readonly waiters: Waiter[] = [];

  acquire(onPosition?: PositionListener, signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        grant: (release) => resolve(release),
        onPosition,
        cancelled: false,
      };
      if (!this.running) {
        this.running = true;
        resolve(this.createRelease());
        return;
      }
      this.waiters.push(waiter);
      signal?.addEventListener(
        "abort",
        () => {
          const index = this.waiters.indexOf(waiter);
          if (index === -1) return;
          this.waiters.splice(index, 1);
          waiter.cancelled = true;
          this.notify();
          reject(signal.reason);
        },
        { once: true },
      );
      this.notify();
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (!next) {
        this.running = false;
        return;
      }
      next.grant(this.createRelease());
      this.notify();
    };
  }

  private notify(): void {
    const total = this.waiters.length + 1;
    this.waiters.forEach((waiter, index) => waiter.onPosition?.(index + 2, total));
  }
}
