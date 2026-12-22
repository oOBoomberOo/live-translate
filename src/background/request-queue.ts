/**
 * Paces API calls. Work over the limit waits its turn instead of failing, and
 * urgent work (an image on screen) overtakes work done ahead of time.
 */
export class RequestQueue {
  private waiting: Array<{ urgent: boolean; start: () => void }> = [];
  private running = 0;
  private recentStarts: number[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private limits: { concurrency: number; perSecond: number }) {}

  run<T>(task: () => Promise<T>, urgent = true): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        void task()
          .then(resolve, reject)
          .finally(() => {
            this.running -= 1;
            this.pump();
          });
      };
      const firstRelaxed = urgent ? this.waiting.findIndex((job) => !job.urgent) : -1;
      this.waiting.splice(firstRelaxed === -1 ? this.waiting.length : firstRelaxed, 0, { urgent, start });
      this.pump();
    });
  }

  private pump(): void {
    while (this.waiting.length > 0 && this.running < this.limits.concurrency) {
      const now = Date.now();
      this.recentStarts = this.recentStarts.filter((at) => now - at < 1000);
      if (this.recentStarts.length >= this.limits.perSecond) {
        this.timer ??= setTimeout(
          () => {
            this.timer = null;
            this.pump();
          },
          1000 - (now - this.recentStarts[0]),
        );
        return;
      }
      this.recentStarts.push(now);
      this.running += 1;
      this.waiting.shift()!.start();
    }
  }
}
