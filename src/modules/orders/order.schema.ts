
import { z } from "zod";

export const createOrderSchema = z.object({
  restaurantId: z.string().uuid(),

  // Customer's delivery location
  deliveryLatitude: z.number().min(-90).max(90),
  deliveryLongitude: z.number().min(-180).max(180),

  items: z.array(
    z.object({
      menuItemId: z.string().uuid(),
      quantity: z.number().int().min(1).max(20),
    })
  ).min(1).max(30),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum([
    "ACCEPTED",
    "READY",
    "PICKED_UP",
    "DELIVERED",
    "CANCELLED",
  ]),
  note: z.string().max(500).optional(),
});

export type CreateOrderInput = z.infer<
  typeof createOrderSchema
>;

export type UpdateOrderStatusInput = z.infer<
  typeof updateOrderStatusSchema
>;
