
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";

import { prisma } from "../src/config/database";
import { redis } from "../src/config/redis";

import {
  acceptRiderOffer,
  createRiderOffer,
} from "../src/modules/riders/rider-offer.service";

describe("Dispatch concurrency tests", () => {
  let customerId: string;
  let ownerId: string;
  let riderUserId: string;
  let restaurantId: string;
  let riderId: string;
  let orderId: string;
  let offerId: string;

  beforeAll(async () => {
    const unique = randomUUID();

    // Create customer
    const customer = await prisma.user.create({
      data: {
        email: `test-customer-${unique}@test.com`,
        passwordHash: "test-hash",
        role: "CUSTOMER",
      },
    });
    customerId = customer.id;

    // Create restaurant owner
    const owner = await prisma.user.create({
      data: {
        email: `test-owner-${unique}@test.com`,
        passwordHash: "test-hash",
        role: "RESTAURANT",
      },
    });
    ownerId = owner.id;

    // Create rider user
    const riderUser = await prisma.user.create({
      data: {
        email: `test-rider-${unique}@test.com`,
        passwordHash: "test-hash",
        role: "RIDER",
      },
    });
    riderUserId = riderUser.id;

    // Create restaurant
    const restaurant = await prisma.restaurant.create({
      data: {
        name: "Concurrency Test Restaurant",
        latitude: 18.525,
        longitude: 73.862,
        ownerId,
      },
    });
    restaurantId = restaurant.id;

    // Create available rider
    const rider = await prisma.rider.create({
      data: {
        userId: riderUserId,
        capacity: 2,
        activeLoad: 0,
        isAvailable: true,
        latitude: 18.525,
        longitude: 73.862,
        lastSeenAt: new Date(),
      },
    });
    riderId = rider.id;
  });

  afterAll(async () => {
    if (orderId) {
      await prisma.order.deleteMany({
        where: { id: orderId },
      });
    }

    if (riderId) {
      await prisma.rider.deleteMany({
        where: { id: riderId },
      });
    }

    if (restaurantId) {
      await prisma.restaurant.deleteMany({
        where: { id: restaurantId },
      });
    }

    const userIds = [customerId, ownerId, riderUserId].filter(Boolean);

    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }

    if (redis.isOpen) {
      await redis.zRem("riders:locations", riderId);
      await redis.quit();
    }

    await prisma.$disconnect();
  });

  // TEST 1: Prevent duplicate acceptance of the same offer
  it("should prevent two simultaneous acceptances of one offer", async () => {
    const unique = randomUUID();

    const order = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "250.00",
        idempotencyKey: `test-${unique}`,
        requestHash: unique,
      },
    });
    orderId = order.id;

    const offer = await prisma.riderOffer.create({
      data: {
        orderId,
        riderId,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    offerId = offer.id;

    const results = await Promise.allSettled([
      acceptRiderOffer(riderId, offerId),
      acceptRiderOffer(riderId, offerId),
    ]);

    const successfulRequests = results.filter(
      (result) => result.status === "fulfilled"
    );

    expect(successfulRequests).toHaveLength(1);

    const updatedOrder = await prisma.order.findUnique({
      where: { id: orderId },
    });

    const updatedRider = await prisma.rider.findUnique({
      where: { id: riderId },
    });

    const updatedOffer = await prisma.riderOffer.findUnique({
      where: { id: offerId },
    });

    expect(updatedOrder?.assignedRiderId).toBe(riderId);
    expect(updatedRider?.activeLoad).toBe(1);
    expect(updatedOffer?.status).toBe("ACCEPTED");
  });

  // TEST 2: Prevent rider from exceeding capacity
  it("should prevent a rider from exceeding capacity", async () => {
    await prisma.rider.update({
      where: { id: riderId },
      data: {
        activeLoad: 2,
        capacity: 2,
      },
    });

    const unique = randomUUID();

    const secondOrder = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "300.00",
        idempotencyKey: `capacity-${unique}`,
        requestHash: unique,
      },
    });

    try {
      const secondOffer = await prisma.riderOffer.create({
        data: {
          orderId: secondOrder.id,
          riderId,
          status: "PENDING",
          expiresAt: new Date(Date.now() + 60000),
        },
      });

      await expect(
        acceptRiderOffer(riderId, secondOffer.id)
      ).rejects.toThrow(
        "Rider is offline or has reached capacity"
      );

      const updatedRider = await prisma.rider.findUnique({
        where: { id: riderId },
      });

      const updatedOrder = await prisma.order.findUnique({
        where: { id: secondOrder.id },
      });

      expect(updatedRider?.activeLoad).toBe(2);
      expect(updatedOrder?.assignedRiderId).toBeNull();
    } finally {
      await prisma.order.delete({
        where: { id: secondOrder.id },
      });
    }
  });

  // TEST 3: Two different orders compete for one rider
  it("should prevent two different orders from exceeding rider capacity", async () => {
    await prisma.rider.update({
      where: { id: riderId },
      data: {
        capacity: 1,
        activeLoad: 0,
      },
    });

    const unique = randomUUID();

    const order1 = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "250.00",
        idempotencyKey: `race-order-1-${unique}`,
        requestHash: `race-hash-1-${unique}`,
      },
    });

    const order2 = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "300.00",
        idempotencyKey: `race-order-2-${unique}`,
        requestHash: `race-hash-2-${unique}`,
      },
    });

    try {
      const offer1 = await prisma.riderOffer.create({
        data: {
          orderId: order1.id,
          riderId,
          status: "PENDING",
          expiresAt: new Date(Date.now() + 60000),
        },
      });

      const offer2 = await prisma.riderOffer.create({
        data: {
          orderId: order2.id,
          riderId,
          status: "PENDING",
          expiresAt: new Date(Date.now() + 60000),
        },
      });

      const results = await Promise.allSettled([
        acceptRiderOffer(riderId, offer1.id),
        acceptRiderOffer(riderId, offer2.id),
      ]);

      const successfulRequests = results.filter(
        (result) => result.status === "fulfilled"
      );

      expect(successfulRequests).toHaveLength(1);

      const updatedRider = await prisma.rider.findUnique({
        where: { id: riderId },
      });

      const updatedOrder1 = await prisma.order.findUnique({
        where: { id: order1.id },
      });

      const updatedOrder2 = await prisma.order.findUnique({
        where: { id: order2.id },
      });

      expect(updatedRider?.activeLoad).toBe(1);

      const assignedOrders = [
        updatedOrder1,
        updatedOrder2,
      ].filter((order) => order?.assignedRiderId === riderId);

      expect(assignedOrders).toHaveLength(1);
    } finally {
      await prisma.order.deleteMany({
        where: {
          id: { in: [order1.id, order2.id] },
        },
      });
    }
  });

  // TEST 4: Prevent duplicate offers for the same order
  it("should prevent duplicate offers for the same order", async () => {
    // Connect Redis
    if (!redis.isOpen) {
      await redis.connect();
    }

    // Make rider available
    await prisma.rider.update({
      where: { id: riderId },
      data: {
        capacity: 2,
        activeLoad: 0,
        isAvailable: true,
        latitude: 18.525,
        longitude: 73.862,
        lastSeenAt: new Date(),
      },
    });

    // Add rider to Redis GEO
    await redis.geoAdd("riders:locations", {
      longitude: 73.862,
      latitude: 18.525,
      member: riderId,
    });

    const unique = randomUUID();

    const testOrder = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "400.00",
        idempotencyKey: `duplicate-offer-${unique}`,
        requestHash: unique,
      },
    });

    try {
      // Dispatch the same order twice simultaneously
      const results = await Promise.allSettled([
        createRiderOffer(testOrder.id),
        createRiderOffer(testOrder.id),
      ]);

      // Diagnostic output
      console.log(
        "Dispatch results:",
        results.map((result) =>
          result.status === "fulfilled"
            ? {
                status: "fulfilled",
                value: result.value,
              }
            : {
                status: "rejected",
                error: String(result.reason),
              }
        )
      );

      const successfulRequests = results.filter(
        (result) => result.status === "fulfilled"
      );

      console.log(
        "Successful requests:",
        successfulRequests.length
      );

      // Only one request should create an offer
      expect(successfulRequests).toHaveLength(1);

      const pendingOffers = await prisma.riderOffer.count({
        where: {
          orderId: testOrder.id,
          status: "PENDING",
          expiresAt: { gt: new Date() },
        },
      });

      expect(pendingOffers).toBe(1);
    } finally {
      await prisma.order.delete({
        where: { id: testOrder.id },
      });

      await redis.zRem("riders:locations", riderId);
    }
  });
});
