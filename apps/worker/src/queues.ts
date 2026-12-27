import { HEARTBEAT_QUEUE, type IORedis, KEEP_FINISHED, Queue, Worker } from '@commerce/queue'

export { createConnection, HEARTBEAT_QUEUE } from '@commerce/queue'

/**
 * The heartbeat queue and its worker. `runHere: false` (the heartbeat is on `RUST_WORKER_JOBS`)
 * creates the worker without starting it, so the Rust worker (apps/worker-rs) takes the jobs;
 * the scheduler stays here either way.
 */
export function createHeartbeat(connection: IORedis, opts: { runHere?: boolean } = {}) {
  const queue = new Queue(HEARTBEAT_QUEUE, { connection })
  const worker = new Worker(
    HEARTBEAT_QUEUE,
    async () => {
      // Nothing to do: the job's wide event (`logWorkerJobs`) is the heartbeat.
    },
    { connection, autorun: opts.runHere ?? true, ...KEEP_FINISHED },
  )
  return { queue, worker }
}
