
import { Router, Request, Response } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";

import { prisma } from "../../config/database";
import { redis } from "../../config/redis";
import { env } from "../../config/env";

const router = Router();

const actorsSchema = z.object({
  riders: z.number().int().min(0).max(500),
  restaurants: z.number().int().min(0).max(500),
  customers: z.number().int().min(0).max(500),
  near: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  rider_capacity: z.number().int().min(1).max(10),
});

router.post("/actors", async (req: Request, res: Response) => {
  if (env.ENABLE_EVAL_ENDPOINTS !== "true") {
    return res.status(404).json({
      success: false,
      message: "Not found",
    });
  }

  const parsed = actorsSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request data",
        details: parsed.error.flatten().fieldErrors,
      },
    });
  }

  const { riders: riderCount, restaurants: restaurantCount,
    customers: customerCount, near, rider_capacity } = parsed.data;

  const passwordHash = await bcrypt.hash(
    randomUUID(),
    12
  );

  const result = await prisma.$transaction(async (tx) => {
    const riders: Array<{ id: string; token: string; capacity: number }> = [];
    const restaurants: Array<{ id: string; token: string }> = [];
    const customers: Array<{ id: string; token: string }> = [];

    for (let i = 0; i < riderCount; i++) {
      const user = await tx.user.create({
        data: {
          email: `eval-rider-${randomUUID()}@tomato.local`,
          passwordHash,
          role: "RIDER",
          rider: {
            create: {
              capacity: rider_capacity,
              activeLoad: 0,
              isAvailable: true,
              latitude: near.lat,
              longitude: near.lng,
              lastSeenAt: new Date(),
            },
          },
        },
        include: { rider: true },
      });

      if (!user.rider) {
        throw new Error("Rider creation failed");
      }

      riders.push({
        id: user.rider.id,
        capacity: user.rider.capacity,
        token: jwt.sign(
          { sub: user.id, role: user.role },
          env.JWT_SECRET,
          { expiresIn: "1d" }
        ),
      });
    }

    for (let i = 0; i < restaurantCount; i++) {
      const user = await tx.user.create({
        data: {
          email: `eval-restaurant-${randomUUID()}@tomato.local`,
          passwordHash,
          role: "RESTAURANT",
          restaurant: {
            create: {
              name: `Evaluation Restaurant ${i + 1}`,
              latitude: near.lat,
              longitude: near.lng,
              menuItems: {
                create: {
                  name: "Evaluation Meal",
                  price: 250,
                  isAvailable: true,
                },
              },
            },
          },
        },
        include: { restaurant: true },
      });

      if (!user.restaurant) {
        throw new Error("Restaurant creation failed");
      }

      restaurants.push({
        id: user.restaurant.id,
        token: jwt.sign(
          { sub: user.id, role: user.role },
          env.JWT_SECRET,
          { expiresIn: "1d" }
        ),
      });
    }

    for (let i = 0; i < customerCount; i++) {
      const user = await tx.user.create({
        data: {
          email: `eval-customer-${randomUUID()}@tomato.local`,
          passwordHash,
          role: "CUSTOMER",
        },
      });

      customers.push({
        id: user.id,
        token: jwt.sign(
          { sub: user.id, role: user.role },
          env.JWT_SECRET,
          { expiresIn: "1d" }
        ),
      });
    }

    return { riders, restaurants, customers };
  });

  // Register riders in Redis GEO so dispatch can discover them.
  await Promise.all(
    result.riders.map((rider) =>
      redis.geoAdd("riders:locations", {
        longitude: near.lng,
        latitude: near.lat,
        member: rider.id,
      })
    )
  );

  return res.status(201).json(result);
});

export default router;
