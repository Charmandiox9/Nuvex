import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { openQueue } from './queue';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queue = openQueue();

  async metrics() {
    const [workers, counts, completed, active] = await Promise.all([
      this.queue.getWorkersCount(),
      this.queue.getJobCounts('waiting', 'active', 'failed'),
      this.queue.getMetrics('completed', 0, 0),
      this.queue.getActive(0, 9),
    ]);
    const now = Date.now();
    return {
      workers, waiting: counts.waiting, active: counts.active, failed: counts.failed,
      completed: completed.meta.count,
      longestActiveSeconds: Math.floor(Math.max(0, ...active.map(job => now - (job.processedOn ?? now))) / 1000),
    };
  }


  onModuleDestroy() { return this.queue.close(); }

  getJob(id: string) { return this.queue.getJob(id); }

  async ping() {
    const client = await this.queue.client;
    await (client as unknown as { ping: () => Promise<string> }).ping();
  }

  enqueue(name: string, id: string, guestId?: string) {
    return this.queue.add(name, { id, guestId }, { jobId: [name, id, guestId].filter(Boolean).join('-') });
  }
}
