import { InMemoryEventBus } from './in-memory-event-bus';
import { InMemoryJobQueue } from './in-memory-job-queue';
import { JOBS, TOPICS } from '../messaging.types';

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Mensageria em memória', () => {
  it('cada grupo de consumidores recebe o evento', async () => {
    const bus = new InMemoryEventBus();
    const a = jest.fn().mockResolvedValue(undefined);
    const b = jest.fn().mockResolvedValue(undefined);
    await bus.subscribe(TOPICS.AUDIT, 'grupo-a', a);
    await bus.subscribe(TOPICS.AUDIT, 'grupo-b', b);

    await bus.publish(TOPICS.AUDIT, { id: 'e1', payload: { ok: true } });
    await flush();

    expect(a).toHaveBeenCalledWith({ ok: true }, { id: 'e1', topic: TOPICS.AUDIT });
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('tarefa agendada só roda depois do atraso', async () => {
    jest.useFakeTimers();
    const queue = new InMemoryJobQueue();
    const handler = jest.fn().mockResolvedValue(undefined);
    await queue.process(JOBS.DISPATCH_ACCEPT_TIMEOUT, handler);

    await queue.enqueue(JOBS.DISPATCH_ACCEPT_TIMEOUT, { assignmentId: 'x' }, { delayMs: 60_000 });
    jest.advanceTimersByTime(59_999);
    expect(handler).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(handler).toHaveBeenCalledWith({ assignmentId: 'x' });

    queue.onModuleDestroy();
    jest.useRealTimers();
  });
});
