
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env";

// Dedicated Redis connection for BullMQ.
const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

// Create the order dispatch queue.
export const dispatchQueue = new Queue("order-dispatch", {
  connection,
  defaultJobOptions: {
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
});

// Add an order to the dispatch queue.
export async function enqueueDispatch(
  orderId: string,
  attemptId?: string
) {
  return dispatchQueue.add(
    "dispatch-order",
    { orderId },
    {
      jobId: attemptId
        ? `dispatch-${orderId}-${attemptId}`
        : `dispatch-${orderId}`,
      // Keep trying while no rider is free (100 tries, 5 seconds apart).
      attempts: 100,
      backoff: { type: "fixed", delay: 5000 },
    }
  );
}

// Schedule automatic expiry of a rider offer.
export async function enqueueOfferExpiry(
  orderId: string,
  offerId: string,
  delay: number
) {
  return dispatchQueue.add(
    "expire-offer",
    { orderId, offerId },
    {
      jobId: `expire-${offerId}`,
      delay,
    }
  );
}
