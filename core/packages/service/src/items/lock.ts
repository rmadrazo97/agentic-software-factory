// One in-process queue for tracker item writes (ours). A door's `create` and its `putItemRef` run
// under it, and so does the poll: otherwise the poll could see the new issue between the two, read
// its author as the factory's App and gate a member's item for good. The service is one process
// (v0.1 §3), so a promise chain per context is enough; the database's unique `tracker_id` and
// `putItemRef`'s "already recorded: unchanged" keep a second process safe, if gated too eagerly.

const queues = new WeakMap<object, Promise<unknown>>();

/** Runs `fn` after every earlier `fn` queued on `owner` settled. */
export function serialItems<T>(owner: object, fn: () => Promise<T>): Promise<T> {
  const before = queues.get(owner) ?? Promise.resolve();
  const run = before.then(fn, fn);
  queues.set(
    owner,
    run.catch(() => undefined),
  );
  return run;
}
