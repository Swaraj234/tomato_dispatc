
import { prisma } from "../../config/database";
import { AppError } from "../../utils/app-error";
import { findNearbyAvailableRiders } from "./rider-dispatch.service";
import { Prisma } from "@prisma/client";

const OFFER_EXPIRY_SECONDS = 30;

export async function createRiderOffer(orderId: string) {
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // 1. Lock dispatch operations for this specific order.
        // Other jobs for the same order must wait.
       await tx.$queryRaw`
  SELECT 1 FROM pg_advisory_xact_lock(hashtext(${orderId}))
`;

        // 2. Fetch the latest order information.
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            restaurant: true,
          },
        });

        if (!order) {
          throw new AppError(
            "Order not found",
            404,
            "ORDER_NOT_FOUND"
          );
        }

        // 3. Only READY orders can be dispatched.
        if (order.status !== "READY") {
          throw new AppError(
            "Only READY orders can be dispatched",
            409,
            "ORDER_NOT_READY"
          );
        }

        // 4. Do not dispatch an already assigned order.
        if (order.assignedRiderId) {
          throw new AppError(
            "Order is already assigned",
            409,
            "ORDER_ALREADY_ASSIGNED"
          );
        }

        const now = new Date();

        // 5. Check for an existing active offer.
        const existingOffer = await tx.riderOffer.findFirst({
          where: {
            orderId,
            status: "PENDING",
            expiresAt: {
              gt: now,
            },
          },
        });

        if (existingOffer) {
          throw new AppError(
            "An active offer already exists for this order",
            409,
            "ACTIVE_OFFER_EXISTS"
          );
        }

        // 6. Find nearby available riders.
        const nearbyRiders = await findNearbyAvailableRiders(
          order.restaurant.latitude,
          order.restaurant.longitude,
          5
        );

        // 7. Exclude riders who already received an active
        // or accepted offer for this order.
        const previousOffers = await tx.riderOffer.findMany({
          where: {
            orderId,
            status: {
              in: ["PENDING", "ACCEPTED"],
            },
            expiresAt: {
              gt: now,
            },
          },
          select: {
            riderId: true,
          },
        });

        const excludedRiderIds = new Set(
          previousOffers.map((offer) => offer.riderId)
        );

        const eligibleRiders = nearbyRiders.filter(
          (rider) => !excludedRiderIds.has(rider.id)
        );

        if (eligibleRiders.length === 0) {
          throw new AppError(
            "No new available riders found nearby",
            404,
            "NO_RIDERS_AVAILABLE"
          );
        }

        // 8. Select the nearest eligible rider.
        const nearestRider = eligibleRiders[0];

        // 9. Create the offer while still holding the lock.
        const expiresAt = new Date(
          Date.now() + OFFER_EXPIRY_SECONDS * 1000
        );

        const offer = await tx.riderOffer.create({
          data: {
            orderId,
            riderId: nearestRider.id,
            expiresAt,
          },
        });

        return {
          offer,
          rider: nearestRider,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return result;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new AppError(
        "Concurrent dispatch operation. Please try again.",
        409,
        "DISPATCH_CONFLICT"
      );
    }

    throw error;
  }
}

export async function acceptRiderOffer(
  riderId: string,
  offerId: string
) {
  const now = new Date();

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // 1. Find the offer.
        const offer = await tx.riderOffer.findUnique({
          where: { id: offerId },
        });

        if (!offer) {
          throw new AppError(
            "Offer not found",
            404,
            "OFFER_NOT_FOUND"
          );
        }

        // 2. Verify ownership.
        if (offer.riderId !== riderId) {
          throw new AppError(
            "This offer does not belong to you",
            403,
            "OFFER_NOT_YOURS"
          );
        }

        if (offer.status !== "PENDING") {
          throw new AppError(
            "This offer is no longer pending",
            409,
            "OFFER_NOT_PENDING"
          );
        }

        if (offer.expiresAt <= now) {
          throw new AppError(
            "Offer has expired",
            409,
            "OFFER_EXPIRED"
          );
        }

        // 3. Get rider capacity.
        const rider = await tx.rider.findUnique({
          where: { id: riderId },
        });

        if (!rider) {
          throw new AppError(
            "Rider not found",
            404,
            "RIDER_NOT_FOUND"
          );
        }

        // 4. Atomically claim the offer.
        const claimedOffer = await tx.riderOffer.updateMany({
          where: {
            id: offerId,
            status: "PENDING",
            expiresAt: { gt: now },
          },
          data: {
            status: "ACCEPTED",
            respondedAt: now,
          },
        });

        if (claimedOffer.count !== 1) {
          throw new AppError(
            "Offer has already been claimed or expired",
            409,
            "OFFER_ALREADY_CLAIMED"
          );
        }

        // 5. Assign the order only if it is still unassigned.
        const assignedOrder = await tx.order.updateMany({
          where: {
            id: offer.orderId,
            status: "READY",
            assignedRiderId: null,
          },
          data: {
            assignedRiderId: riderId,
          },
        });

        if (assignedOrder.count !== 1) {
          throw new AppError(
            "Order is already assigned or not ready",
            409,
            "ORDER_ALREADY_ASSIGNED"
          );
        }

        // 6. Increase rider load only if capacity allows it
        // and the rider has sent a recent location update.
        const cutoffTime = new Date(
          now.getTime() - 60 * 1000
        );

        const updatedRider = await tx.rider.updateMany({
          where: {
            id: riderId,
            isAvailable: true,
            lastSeenAt: { gte: cutoffTime },
            activeLoad: { lt: rider.capacity },
          },
         data: {
  activeLoad: { increment: 1 },
  isAvailable: rider.activeLoad + 1 < rider.capacity,
},
        });

        if (updatedRider.count !== 1) {
          throw new AppError(
            "Rider is offline or has reached capacity",
            409,
            "RIDER_NOT_AVAILABLE"
          );
        }

        return {
          offerId,
          orderId: offer.orderId,
          riderId,
          status: "ACCEPTED",
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return result;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new AppError(
        "Concurrent dispatch operation. Please try again.",
        409,
        "DISPATCH_CONFLICT"
      );
    }

    throw error;
  }
}
