
import { Request, Response } from "express";
import { createHash } from "crypto";
import { Prisma, OrderStatus, Role } from "@prisma/client";

import { prisma } from "../../config/database";
import { AppError } from "../../utils/app-error";

import { calculateDistance, calculateETA } from "../../utils/eta";
import {
  redisPublisher,
  createTrackingSubscriber,
} from "../../config/redis";

import { enqueueDispatch } from "../../queues/dispatch.queue";

import {
  createOrderSchema,
  updateOrderStatusSchema,
} from "./order.schema";

// CREATE ORDER
export async function createOrder(
  req: Request,
  res: Response
) {
  const customerId = req.user!.id;

  const idempotencyKey =
    req.header("Idempotency-Key");

  if (
    !idempotencyKey ||
    idempotencyKey.length > 200 ||
    !idempotencyKey.trim()
  ) {
    throw new AppError(
      "A valid Idempotency-Key header is required",
      400,
      "IDEMPOTENCY_KEY_REQUIRED"
    );
  }

  const input = createOrderSchema.parse(req.body);

  // Hash normalized request data.
const requestHash = createHash("sha256")
  .update(JSON.stringify({
    restaurantId: input.restaurantId,
    deliveryLatitude: input.deliveryLatitude,
    deliveryLongitude: input.deliveryLongitude,
    items: [...input.items].sort((a, b) =>
      a.menuItemId.localeCompare(b.menuItemId)
    ),
  }))
  .digest("hex");

  // Check whether this request was already processed.
  const existingOrder = await prisma.order.findUnique({
    where: {
      customerId_idempotencyKey: {
        customerId,
        idempotencyKey,
      },
    },
    include: {
      items: true,
    },
  });

  if (existingOrder) {
    if (existingOrder.requestHash !== requestHash) {
      throw new AppError(
        "Idempotency key was already used with different data",
        409,
        "IDEMPOTENCY_KEY_CONFLICT"
      );
    }

    return res.status(200).json({
      success: true,
      message: "Existing order returned",
      data: existingOrder,
    });
  }

  // Combine duplicate menu item IDs.
  const quantities = new Map<string, number>();

  for (const item of input.items) {
    quantities.set(
      item.menuItemId,
      (quantities.get(item.menuItemId) || 0) +
        item.quantity
    );
  }

  const normalizedItems = Array.from(
    quantities,
    ([menuItemId, quantity]) => ({
      menuItemId,
      quantity,
    })
  );

  try {
    const order = await prisma.$transaction(
      async (tx) => {
        // Retrieve menu items from the database.
        const menuItems = await tx.menuItem.findMany({
          where: {
            id: {
              in: normalizedItems.map(
                (item) => item.menuItemId
              ),
            },
            restaurantId: input.restaurantId,
            isAvailable: true,
          },
        });

        if (menuItems.length !== normalizedItems.length) {
          throw new AppError(
            "One or more menu items are unavailable or invalid",
            400,
            "INVALID_MENU_ITEMS"
          );
        }

        // Calculate total using database prices.
        let total = new Prisma.Decimal(0);

        const orderItems = normalizedItems.map((item) => {
          const menuItem = menuItems.find(
            (menu) => menu.id === item.menuItemId
          )!;

          const unitPrice = menuItem.price;

          total = total.plus(
            unitPrice.mul(item.quantity)
          );

          return {
            menuItemId: menuItem.id,
            name: menuItem.name,
            quantity: item.quantity,
            unitPrice,
          };
        });

        // Create order and related records atomically.
        return tx.order.create({
          data: {
            customerId,
            restaurantId: input.restaurantId,
            deliveryLatitude: input.deliveryLatitude,
            deliveryLongitude: input.deliveryLongitude,
            idempotencyKey,
            requestHash,
            total,
            status: "PENDING_PAYMENT",

            items: {
              create: orderItems,
            },

            events: {
              create: {
                status: "PENDING_PAYMENT",
                note: "Order created; waiting for payment",
              },
            },
          },
          include: {
            items: true,
            events: true,
          },
        });
      }
    );

    return res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: order,
    });

  } catch (error) {
    // Handle concurrent requests using the same key.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await prisma.order.findUnique({
        where: {
          customerId_idempotencyKey: {
            customerId,
            idempotencyKey,
          },
        },
        include: {
          items: true,
        },
      });

      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new AppError(
            "Idempotency key conflict",
            409,
            "IDEMPOTENCY_KEY_CONFLICT"
          );
        }

        return res.status(200).json({
          success: true,
          message: "Existing order returned",
          data: existing,
        });
      }
    }

    throw error;
  }
}

// GET ORDER DETAILS
export async function getOrder(
  req: Request,
  res: Response
) {
  const id = req.params.id;

  if (typeof id !== "string") {
    throw new AppError(
      "Invalid order ID",
      400,
      "INVALID_ORDER_ID"
    );
  }

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      items: true,
      events: {
        orderBy: {
          createdAt: "asc",
        },
      },
      restaurant: {
        select: {
          id: true,
          name: true,
          latitude: true,
          longitude: true,
        },
      },
    },
  });

  if (!order) {
    throw new AppError(
      "Order not found",
      404,
      "ORDER_NOT_FOUND"
    );
  }

  // Customers can only view their own orders.
  if (
    req.user!.role === Role.CUSTOMER &&
    order.customerId !== req.user!.id
  ) {
    throw new AppError(
      "You cannot access this order",
      403,
      "FORBIDDEN"
    );
  }

  // Restaurant users can only view their own restaurant's orders.
  if (req.user!.role === Role.RESTAURANT) {
    const restaurant = await prisma.restaurant.findUnique({
      where: {
        ownerId: req.user!.id,
      },
    });

    if (!restaurant || restaurant.id !== order.restaurantId) {
      throw new AppError(
        "You cannot access this order",
        403,
        "FORBIDDEN"
      );
    }
  }

  return res.status(200).json({
    success: true,
    data: order,
  });


}


async function retrySerializable<T>(
  operation: () => Promise<T>,
  maxRetries = 3
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const err = error as {
        code?: string;
        message?: string;
        cause?: {
          originalCode?: string;
          kind?: string;
        };
      };

      const isConflict =
        err.code === "P2034" ||
        err.cause?.originalCode === "40001" ||
        err.cause?.kind === "TransactionWriteConflict" ||
        err.message?.includes("TransactionWriteConflict");

      if (!isConflict || attempt >= maxRetries) {
        throw error;
      }

      const delay = 100 * 2 ** attempt;

      console.warn(
        `Transaction conflict. Retrying (${attempt + 1}/${maxRetries}) in ${delay}ms`
      );

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}


// UPDATE ORDER STATUS
export async function updateOrderStatus(
  req: Request,
  res: Response
) {
  const id = req.params.id;

  if (typeof id !== "string") {
    throw new AppError(
      "Invalid order ID",
      400,
      "INVALID_ORDER_ID"
    );
  }

  const input = updateOrderStatusSchema.parse(req.body);

 const updatedOrder = await retrySerializable(() =>
  prisma.$transaction(
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id },
      });

      if (!order) {
        throw new AppError(
          "Order not found",
          404,
          "ORDER_NOT_FOUND"
        );
      }

          if (
              req.user!.role === Role.CUSTOMER &&
              order.customerId !== req.user!.id
          ) {
              throw new AppError(
                  "You cannot update another customer's order",
                  403,
                  "FORBIDDEN"
              );
          }
      // Determine permitted transitions.
      const allowedTransitions: Record<
        string,
        { next: OrderStatus[]; roles: Role[] }
      > = {
        PLACED: {
          next: ["ACCEPTED", "CANCELLED"],
          roles: [Role.RESTAURANT, Role.CUSTOMER, Role.ADMIN],
        },
        ACCEPTED: {
          next: ["READY", "CANCELLED"],
          roles: [Role.RESTAURANT, Role.ADMIN],
        },
        READY: {
          next: ["PICKED_UP", "CANCELLED"],
          roles: [Role.RIDER, Role.ADMIN],
        },
        PICKED_UP: {
          next: ["DELIVERED"],
          roles: [Role.RIDER, Role.ADMIN],
        },
      };

      const rule = allowedTransitions[order.status];

      if (
        !rule ||
        !rule.next.includes(input.status)
      ) {
        throw new AppError(
          `Cannot transition from ${order.status} to ${input.status}`,
          409,
          "INVALID_ORDER_TRANSITION"
        );
      }

      if (!rule.roles.includes(req.user!.role)) {
        throw new AppError(
          "You are not allowed to update this order",
          403,
          "FORBIDDEN"
        );
      }

      // Verify restaurant ownership.
      if (
        req.user!.role === Role.RESTAURANT
      ) {
        const restaurant = await tx.restaurant.findUnique({
          where: { ownerId: req.user!.id },
        });

        if (
          !restaurant ||
          restaurant.id !== order.restaurantId
        ) {
          throw new AppError(
            "You cannot update this order",
            403,
            "FORBIDDEN"
          );
        }
      }
      // Verify that the rider is assigned to this order.
if (req.user!.role === Role.RIDER) {
  const rider = await tx.rider.findUnique({
    where: {
      userId: req.user!.id,
    },
    select: {
      id: true,
    },
  });

  if (!rider) {
    throw new AppError(
      "Rider profile not found",
      404,
      "RIDER_NOT_FOUND"
    );
  }

  if (order.assignedRiderId !== rider.id) {
    throw new AppError(
      "You are not assigned to this order",
      403,
      "RIDER_NOT_ASSIGNED"
    );
  }
}

// Release rider capacity after delivery or cancellation.
// Because this runs inside the same transaction as the order
// update, the decrement happens only if the order update succeeds.
if (
  order.assignedRiderId &&
  (input.status === "DELIVERED" || input.status === "CANCELLED")
) {
  const releasedRider = await tx.rider.updateMany({
    where: {
      id: order.assignedRiderId,
      activeLoad: { gt: 0 },
    },
    data: {
      activeLoad: { decrement: 1 },
    },
  });

  if (releasedRider.count !== 1) {
    throw new AppError(
      "Could not release rider capacity",
      409,
      "RIDER_CAPACITY_RELEASE_FAILED"
    );
  }
}

      // Update status and save history.
      return tx.order.update({
        where: { id },
        data: {
          status: input.status,
          events: {
            create: {
              status: input.status,
              note: input.note,
            },
          },
        },
        include: {
          items: true,
          events: true,
        },
      });
    },
   {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
}
  )
);
  // Publish status updates after the database transaction commits.
await redisPublisher.publish(
  `order:${updatedOrder.id}:status`,
  JSON.stringify({
    orderId: updatedOrder.id,
    status: updatedOrder.status,
    note: input.note ?? null,
    timestamp: new Date().toISOString(),
  })
);

// Enqueue dispatch only after the database transaction commits.
if (input.status === "READY" && updatedOrder.status === "READY") {
  await enqueueDispatch(updatedOrder.id);
}
  
  return res.status(200).json({
    success: true,
    message: "Order status updated successfully",
    data: updatedOrder,
  });
}



export async function trackOrder(req: Request, res: Response) {
  const id = req.params.id;

  if (typeof id !== "string") {
    throw new AppError("Invalid order ID", 400, "INVALID_ORDER_ID");
  }

  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      id: true,
      customerId: true,
      assignedRiderId: true,
      status: true,
      deliveryLatitude: true,
      deliveryLongitude: true,
      assignedRider: {
        select: {
          latitude: true,
          longitude: true,
          lastSeenAt: true,
        },
      },
    },
  });

  if (!order) {
    throw new AppError("Order not found", 404, "ORDER_NOT_FOUND");
  }

  if (order.customerId !== req.user!.id) {
    throw new AppError("You cannot track this order", 403, "FORBIDDEN");
  }

  if (!order.assignedRiderId || !order.assignedRider) {
    throw new AppError(
      "No rider assigned to this order yet",
      409,
      "RIDER_NOT_ASSIGNED"
    );
  }

  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    throw new AppError(
      "Order tracking is no longer available",
      409,
      "TRACKING_ENDED"
    );
  }

  const locationChannel = `order:${order.id}:location`;
  const statusChannel = `order:${order.id}:status`;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  // Dedicated Redis connection for this customer.
  const subscriber = createTrackingSubscriber();

  const cleanup = async () => {
    if (closed) return;

    closed = true;

    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }

    if (subscriber.isOpen) {
      try {
        await subscriber.quit();
      } catch (error) {
        console.error("SSE Redis cleanup error:", error);
      }
    }
  };

  res.on("close", () => {
    void cleanup();
  });

  try {
    await subscriber.connect();

    // Listen for rider location updates.
    await subscriber.subscribe(locationChannel, (message) => {
      if (closed || res.writableEnded) return;

      try {
        const location = JSON.parse(message);

        if (
          typeof location.latitude !== "number" ||
          typeof location.longitude !== "number"
        ) {
          return;
        }

        let distanceKm: number | null = null;
        let etaMinutes: number | null = null;

        if (
          order.deliveryLatitude !== null &&
          order.deliveryLongitude !== null
        ) {
          distanceKm = calculateDistance(
            location.latitude,
            location.longitude,
            order.deliveryLatitude,
            order.deliveryLongitude
          );

          etaMinutes = calculateETA(distanceKm);
        }

        res.write(
          `event: location\ndata: ${JSON.stringify({
            ...location,
            distanceKm:
              distanceKm !== null
                ? Number(distanceKm.toFixed(2))
                : null,
            etaMinutes,
          })}\n\n`
        );
      } catch (error) {
        console.error("Location update error:", error);
      }
    });

    // Listen for order status updates.
    await subscriber.subscribe(statusChannel, (message) => {
      if (closed || res.writableEnded) return;

      try {
        const statusUpdate = JSON.parse(message);

        res.write(
          `event: status\ndata: ${JSON.stringify(statusUpdate)}\n\n`
        );

        // End tracking after delivery or cancellation.
        if (
          statusUpdate.status === "DELIVERED" ||
          statusUpdate.status === "CANCELLED"
        ) {
          void cleanup().finally(() => {
            if (!res.writableEnded) {
              res.end();
            }
          });
        }
      } catch (error) {
        console.error("Status update error:", error);
      }
    });

    if (closed) {
      await cleanup();
      return;
    }

    // Confirm connection.
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        orderId: order.id,
        status: order.status,
        message: "Connected to live order tracking",
      })}\n\n`
    );

    // Send initial location only if it is recent (within 60 seconds).
    const rider = order.assignedRider;

    const locationIsRecent =
      rider.lastSeenAt !== null &&
      Date.now() - rider.lastSeenAt.getTime() <= 60_000;

    if (
      locationIsRecent &&
      rider.latitude !== null &&
      rider.longitude !== null
    ) {
      let distanceKm: number | null = null;
      let etaMinutes: number | null = null;

      if (
        order.deliveryLatitude !== null &&
        order.deliveryLongitude !== null
      ) {
        distanceKm = calculateDistance(
          rider.latitude,
          rider.longitude,
          order.deliveryLatitude,
          order.deliveryLongitude
        );

        etaMinutes = calculateETA(distanceKm);
      }

      res.write(
        `event: initial_location\ndata: ${JSON.stringify({
          riderId: order.assignedRiderId,
          latitude: rider.latitude,
          longitude: rider.longitude,
          timestamp: rider.lastSeenAt,
          distanceKm:
            distanceKm !== null
              ? Number(distanceKm.toFixed(2))
              : null,
          etaMinutes,
        })}\n\n`
      );
    }

    // Keep the SSE connection alive.
    heartbeat = setInterval(() => {
      if (!closed && !res.writableEnded) {
        res.write(": heartbeat\n\n");
      }
    }, 15000);
  } catch (error) {
    console.error("SSE tracking error:", error);

    await cleanup();

    if (!res.writableEnded) {
      res.end();
    }
  }
}
