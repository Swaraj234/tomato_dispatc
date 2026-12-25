
import { Request, Response } from "express";
import { createHash } from "crypto";
import { Prisma, OrderStatus, Role } from "@prisma/client";

import { prisma } from "../../config/database";
import { AppError } from "../../utils/app-error";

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

  const updatedOrder = await prisma.$transaction(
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
        next: ["CANCELLED"],
        roles: [Role.ADMIN],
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
  );

  return res.status(200).json({
    success: true,
    message: "Order status updated successfully",
    data: updatedOrder,
  });
}
