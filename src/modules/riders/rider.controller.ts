
import { Request, Response } from "express";
import { z } from "zod";

import { prisma } from "../../config/database";
import { redis, redisPublisher } from "../../config/redis";
import { AppError } from "../../utils/app-error";
import { acceptRiderOffer } from "./rider-offer.service";

// Validate rider location
const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

// Validate rider availability
const availabilitySchema = z.object({
  isAvailable: z.boolean(),
});

// Update rider location
export async function updateRiderLocation(
  req: Request,
  res: Response
) {
  const riderId = req.params.id;

  if (typeof riderId !== "string") {
    throw new AppError(
      "Invalid rider ID",
      400,
      "INVALID_RIDER_ID"
    );
  }

  // Validate request body
  const result = locationSchema.safeParse(req.body);

  if (!result.success) {
    throw new AppError(
      "Invalid latitude or longitude",
      400,
      "INVALID_LOCATION"
    );
  }

  const { latitude, longitude } = result.data;

  // Find rider
  const rider = await prisma.rider.findUnique({
    where: { id: riderId },
  });

  if (!rider) {
    throw new AppError(
      "Rider not found",
      404,
      "RIDER_NOT_FOUND"
    );
  }

  // Check rider ownership
  if (req.user!.id !== rider.userId) {
    throw new AppError(
      "You cannot update another rider's location",
      403,
      "FORBIDDEN"
    );
  }

  // Update location in PostgreSQL.
  // Do not update isAvailable here using a previously fetched activeLoad.
  const updatedRider = await prisma.rider.update({
    where: { id: riderId },
    data: {
      latitude,
      longitude,
      lastSeenAt: new Date(),
    },
    select: {
      id: true,
      latitude: true,
      longitude: true,
      lastSeenAt: true,
    },
  });

  // Update location in Redis GEO
  await redis.geoAdd("riders:locations", {
    longitude,
    latitude,
    member: riderId,
  });

  // A fresh ping restores availability, but only if the rider is on duty
  // and has spare capacity. The database checks the conditions and writes
  // in one statement, so no stale activeLoad value can be used.
  await prisma.rider.updateMany({
    where: {
      id: riderId,
      isOnDuty: true,
      isAvailable: false,
      lastSeenAt: { gte: new Date(Date.now() - 60_000) },
      activeLoad: { lt: prisma.rider.fields.capacity },
    },
    data: { isAvailable: true },
  });

  // Find active orders assigned to this rider
  const activeOrders = await prisma.order.findMany({
    where: {
      assignedRiderId: riderId,
      status: {
        in: ["READY", "PICKED_UP"],
      },
    },
    select: {
      id: true,
    },
  });

  // Publish location updates for each active order
  const locationUpdate = JSON.stringify({
    riderId,
    latitude,
    longitude,
    timestamp: new Date().toISOString(),
  });

  await Promise.all(
    activeOrders.map((order) =>
      redisPublisher.publish(
        `order:${order.id}:location`,
        locationUpdate
      )
    )
  );

  return res.status(200).json({
    success: true,
    message: "Rider location updated successfully",
    data: updatedRider,
  });
}

// Update rider availability
export async function updateRiderAvailability(
  req: Request,
  res: Response
) {
  const riderId = req.params.id;

  if (typeof riderId !== "string") {
    throw new AppError(
      "Invalid rider ID",
      400,
      "INVALID_RIDER_ID"
    );
  }

  // Validate request body
  const result = availabilitySchema.safeParse(req.body);

  if (!result.success) {
    throw new AppError(
      "isAvailable must be true or false",
      400,
      "INVALID_AVAILABILITY"
    );
  }

  // Find rider
  const rider = await prisma.rider.findUnique({
    where: { id: riderId },
  });

  if (!rider) {
    throw new AppError(
      "Rider not found",
      404,
      "RIDER_NOT_FOUND"
    );
  }

  // Check rider ownership
  if (req.user!.id !== rider.userId) {
    throw new AppError(
      "You cannot update another rider's availability",
      403,
      "FORBIDDEN"
    );
  }

  if (result.data.isAvailable) {
    // Require a recent location and spare capacity, checked atomically.
    const { count } = await prisma.rider.updateMany({
      where: {
        id: riderId,
        lastSeenAt: { gte: new Date(Date.now() - 60_000) },
        activeLoad: { lt: prisma.rider.fields.capacity },
      },
      data: { isOnDuty: true, isAvailable: true },
    });

    if (count === 0) {
      const isOnline =
        rider.lastSeenAt !== null &&
        Date.now() - rider.lastSeenAt.getTime() <= 60_000;

      if (!isOnline) {
        throw new AppError(
          "Send your current location before becoming available",
          409,
          "RIDER_OFFLINE"
        );
      }

      throw new AppError(
        "Rider has reached maximum capacity",
        409,
        "RIDER_CAPACITY_REACHED"
      );
    }
  } else {
    // The rider chose to stop. Location pings must not undo this.
    await prisma.rider.update({
      where: { id: riderId },
      data: { isOnDuty: false, isAvailable: false },
    });
  }

  const updatedRider = await prisma.rider.findUniqueOrThrow({
    where: { id: riderId },
    select: { id: true, isAvailable: true, lastSeenAt: true },
  });

  return res.status(200).json({
    success: true,
    message: "Rider availability updated successfully",
    data: updatedRider,
  });
}

// Accept rider offer
export async function acceptOffer(
  req: Request,
  res: Response
) {
  const riderId = String(req.params.id);
  const offerId = String(req.params.offerId);

  const rider = await prisma.rider.findUnique({
    where: { id: riderId },
    select: { userId: true },
  });

  if (!rider) {
    throw new AppError(
      "Rider not found",
      404,
      "RIDER_NOT_FOUND"
    );
  }

  if (req.user!.id !== rider.userId) {
    throw new AppError(
      "You cannot accept offers for another rider",
      403,
      "FORBIDDEN"
    );
  }

  const result = await acceptRiderOffer(riderId, offerId);

  return res.status(200).json({
    success: true,
    message: "Rider offer accepted successfully",
    data: result,
  });
}

// Get rider pending offers
export async function getRiderOffers(
  req: Request,
  res: Response
) {
  const riderId = String(req.params.id);

  const rider = await prisma.rider.findUnique({
    where: { id: riderId },
    select: { userId: true },
  });

  if (!rider) {
    throw new AppError(
      "Rider not found",
      404,
      "RIDER_NOT_FOUND"
    );
  }

  if (req.user!.id !== rider.userId) {
    throw new AppError(
      "You cannot view another rider's offers",
      403,
      "FORBIDDEN"
    );
  }

  const offers = await prisma.riderOffer.findMany({
    where: {
      riderId,
      status: "PENDING",
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      orderId: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  return res.status(200).json({
    offers: offers.map((offer) => ({
      offer_id: offer.id,
      order_id: offer.orderId,
    })),
  });
}
