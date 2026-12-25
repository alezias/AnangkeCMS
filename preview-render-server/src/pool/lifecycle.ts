// Runs the worker lifecycle steps (load, warm, exit) one at a time. Two workers that loaded or
// warmed while another exited caused a native crash. An urgent step (the exit of a used worker, the load a
// render waits for) goes before the normal steps (a spare's load and warm) that are still queued; a step in progress is
// never interrupted.

/** `background`: after every other step that is queued. */
export type Priority = 'urgent' | 'normal' | 'background';

export interface Lifecycle {
  /** Runs `step` when no other step runs. Resolves or rejects as `step` does. */
  run<T>(step: () => Promise<T>, priority?: Priority): Promise<T>;
  /** No step runs or waits. */
  idle(): boolean;
}

export function createLifecycle(): Lifecycle {
  const queues: Record<Priority, Array<() => Promise<() => void>>> = {
    urgent: [],
    normal: [],
    background: [],
  };
  let busy = false;

  async function pump(): Promise<void> {
    if (busy) return;
    const task =
      queues.urgent.shift() ??
      queues.normal.shift() ??
      queues.background.shift();
    if (task === undefined) return;
    busy = true;
    // A task never rejects. Its caller hears the outcome after the step is over, so `idle` is true for it then.
    const settle = await task();
    busy = false;
    settle();
    void pump();
  }

  return {
    idle: () =>
      !busy && Object.values(queues).every((queue) => queue.length === 0),
    run(step, priority = 'normal') {
      return new Promise((resolve, reject) => {
        queues[priority].push(() =>
          Promise.resolve()
            .then(step)
            .then(
              (value) => () => resolve(value),
              (error: unknown) => () => reject(error),
            ),
        );
        void pump();
      });
    },
  };
}
