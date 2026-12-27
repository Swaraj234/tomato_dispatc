import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "crypto";
import request from "supertest";
import jwt from "jsonwebtoken";

import app from "../src/app";
import { prisma } from "../src/config/database";
import { redis, connectRedis, disconnectRedis } from "../src/config/redis";
import {
  acceptRiderOffer,
  createRiderOffer,
} from "../src/modules/riders/rider-offer.service";
import { checkOfflineRiders } from "../src/workers/rider-presence.worker";

// Far from the other test file, so the two never see each other's riders.
const HERE = { latitude: 12.9716, longitude: 77.5946 };

describe("Rider availability and dispatch", () => {
  const userIds: string[] = [];
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  let restaurantId: string;
  let customerId: string;

  async function makeUser(role: "CUSTOMER" | "RESTAURANT" | "RIDER") {
    const user = await prisma.user.create({
      data: { email: `t-${randomUUID()}@test.com`, passwordHash: "x", role },
    });
    userIds.push(user.id);
    return user;
  }

  async function makeRider(data: Record<string, unknown> = {}) {
    const user = await makeUser("RIDER");
    const rider = await prisma.rider.create({
      data: {
        userId: user.id,
        isAvailable: false,
        lastSeenAt: new Date(0),
        ...data,
      },
    });
    riderIds.push(rider.id);
    const token = jwt.sign(
      { sub: user.id, role: "RIDER" },
      process.env.JWT_SECRET!
    );
    return { id: rider.id, token };
  }

  type TestRider = Awaited<ReturnType<typeof makeRider>>;

  const ping = (rider: TestRider) =>
    request(app)
      .post(`/api/riders/${rider.id}/location`)
      .set("Authorization", `Bearer ${rider.token}`)
      .send(HERE)
      .expect(200);

  const setAvailability = (rider: TestRider, isAvailable: boolean) =>
    request(app)
      .patch(`/api/riders/${rider.id}/availability`)
      .set("Authorization", `Bearer ${rider.token}`)
      .send({ isAvailable });

  const load = (id: string) =>
    prisma.rider.findUniqueOrThrow({ where: { id } });

  async function makeOrder() {
    const order = await prisma.order.create({
      data: {
        customerId,
        restaurantId,
        status: "READY",
        total: "100.00",
        idempotencyKey: randomUUID(),
        requestHash: "x",
      },
    });
    orderIds.push(order.id);
    return order.id;
  }

  const makeOffer = (orderId: string, riderId: string) =>
    prisma.riderOffer.create({
      data: { orderId, riderId, expiresAt: new Date(Date.now() + 60_000) },
    });

  beforeAll(async () => {
    await connectRedis();
    customerId = (await makeUser("CUSTOMER")).id;
    const owner = await makeUser("RESTAURANT");
    restaurantId = (
      await prisma.restaurant.create({
        data: { name: "Availability Test", ownerId: owner.id, ...HERE },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.rider.deleteMany({ where: { id: { in: riderIds } } });
    await prisma.restaurant.deleteMany({ where: { id: restaurantId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (riderIds.length) await redis.zRem("riders:locations", riderIds);
    await disconnectRedis();
    await prisma.$disconnect();
  });

  it("restores 100 riders with capacity after concurrent pings", async () => {
    const riders: TestRider[] = [];
    for (let i = 0; i < 100; i++) riders.push(await makeRider());

    await Promise.all(riders.map(ping));

    const available = await prisma.rider.count({
      where: { id: { in: riders.map((r) => r.id) }, isAvailable: true },
    });
    expect(available).toBe(100);

    // Remove them so they do not take offers in later tests.
    await redis.zRem("riders:locations", riders.map((r) => r.id));
  });

  it("keeps a full rider unavailable after ping and PATCH", async () => {
    const rider = await makeRider({ capacity: 2, activeLoad: 2 });
    await ping(rider);
    await setAvailability(rider, true).expect(409);
    expect((await load(rider.id)).isAvailable).toBe(false);
  });

  it("does not override a rider who went off duty", async () => {
    const rider = await makeRider();
    await ping(rider);
    await setAvailability(rider, false).expect(200);
    await ping(rider);
    expect((await load(rider.id)).isAvailable).toBe(false);

    await setAvailability(rider, true).expect(200);
    expect((await load(rider.id)).isAvailable).toBe(true);
  });

  it("marks only stale riders offline, even while pings arrive", async () => {
    const stale = await makeRider({ isAvailable: true });
    const active = await makeRider({ isAvailable: true });

    await Promise.all([checkOfflineRiders(), ping(active)]);

    expect((await load(stale.id)).isAvailable).toBe(false);
    expect((await load(active.id)).isAvailable).toBe(true);
  });

  it("accepts while pings arrive, without reopening a full rider", async () => {
    const rider = await makeRider({ capacity: 1 });
    await ping(rider);
    const offer = await makeOffer(await makeOrder(), rider.id);

    await Promise.all([
      acceptRiderOffer(rider.id, offer.id),
      ...Array.from({ length: 5 }, () => ping(rider)),
    ]);
    await ping(rider);

    const after = await load(rider.id);
    expect(after.activeLoad).toBe(1);
    expect(after.isAvailable).toBe(false);
  });

  it("gives one order to only one of two riders", async () => {
    const a = await makeRider();
    const b = await makeRider();
    await Promise.all([ping(a), ping(b)]);
    const orderId = await makeOrder();
    const offerA = await makeOffer(orderId, a.id);
    const offerB = await makeOffer(orderId, b.id);

    const results = await Promise.allSettled([
      acceptRiderOffer(a.id, offerA.id),
      acceptRiderOffer(b.id, offerB.id),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const total = (await load(a.id)).activeLoad + (await load(b.id)).activeLoad;
    expect(total).toBe(1);
    await redis.zRem("riders:locations", [a.id, b.id]);
  });

  it("dispatches 20 orders at once without timing out", async () => {
    await redis.zRem("riders:locations", riderIds);
    const rider = await makeRider({ capacity: 100 });
    await ping(rider);
    const orders: string[] = [];
    for (let i = 0; i < 20; i++) orders.push(await makeOrder());

    const results = await Promise.allSettled(orders.map(createRiderOffer));

    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
  });
});
