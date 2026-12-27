import { Worker, Job } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env";
import { AppError } from "../utils/app-error";
import { prisma } from "../config/database";
import { createRiderOffer } from "../modules/riders/rider-offer.service";
import {
  enqueueDispatch,
  enqueueOfferExpiry,
} from "../queues/dispatch.queue";

const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export function startDispatchWorker() {
  const worker = new Worker(
    "order-dispatch",
    async (job: Job<{ orderId: string; offerId?: string }>) => {

      // JOB 1: Create a rider offer
      if (job.name === "dispatch-order") {
        const orderId = job.data.orderId;

        console.log(`[Dispatch] Processing order: ${orderId}`);

        let result: Awaited<ReturnType<typeof createRiderOffer>>;

        try {
          result = await createRiderOffer(orderId);
        } catch (error) {
          // These mean there is nothing left to do, so do not retry.
          if (
            error instanceof AppError &&
            [
              "ORDER_NOT_FOUND",
              "ORDER_NOT_READY",
              "ORDER_ALREADY_ASSIGNED",
              "ACTIVE_OFFER_EXISTS",
            ].includes(error.code)
          ) {
            return;
          }

          // Anything else (such as no free rider) is retried by BullMQ.
          throw error;
        }

        console.log(
          `[Dispatch] Offer ${result.offer.id} sent to rider ${result.rider.id}`
        );

        // Schedule expiry after the remaining offer time.
        const delay = Math.max(
          0,
          result.offer.expiresAt.getTime() - Date.now()
        );

        await enqueueOfferExpiry(
          orderId,
          result.offer.id,
          delay
        );

        return result;
      }

      // JOB 2: Expire an unanswered rider offer
      if (job.name === "expire-offer") {
        const { orderId, offerId } = job.data;

        if (!offerId) {
          throw new Error("Offer ID is missing");
        }

        console.log(`[Dispatch] Checking offer expiry: ${offerId}`);

        const expiredOffer = await prisma.riderOffer.updateMany({
          where: {
            id: offerId,
            status: "PENDING",
            expiresAt: { lte: new Date() },
          },
          data: {
            status: "EXPIRED",
          },
        });

        // If the offer was accepted or already expired, do nothing.
        if (expiredOffer.count === 0) {
          console.log(`[Dispatch] Offer ${offerId} is no longer pending`);
          return;
        }

        // Check whether the order still needs a rider.
        const order = await prisma.order.findUnique({
          where: { id: orderId },
          select: {
            status: true,
            assignedRiderId: true,
          },
        });

        if (
          !order ||
          order.status !== "READY" ||
          order.assignedRiderId
        ) {
          console.log(`[Dispatch] Order ${orderId} no longer needs dispatch`);
          return;
        }

        console.log(`[Dispatch] Retrying order: ${orderId}`);

        // Use the expired offer ID to create a unique retry job.
        await enqueueDispatch(orderId, offerId);
      }
    },
    {
      connection,
      concurrency: 10,
    }
  );

  worker.on("completed", (job) => {
    console.log(`[Dispatch] Job ${job.id} completed`);
  });

  worker.on("failed", (job, error) => {
    console.error(
      `[Dispatch] Job ${job?.id} failed:`,
      error.message
    );
  });

  console.log("[Dispatch] Worker started");

  return worker;
}