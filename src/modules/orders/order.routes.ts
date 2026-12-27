
import { Router } from "express";
import { Role } from "@prisma/client";

import {
  createOrder,
  getOrder,
  updateOrderStatus,
  trackOrder,
} from "./order.controller";

import {
  authenticate,
  authorize,
} from "../../middleware/auth.middleware";

const router = Router();

// ==========================================
// CREATE ORDER
// ==========================================

/**
 * @swagger
 * /api/orders:
 *   post:
 *     summary: Create a customer order
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: header
 *         name: Idempotency-Key
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique key to prevent duplicate orders
 *     responses:
 *       201:
 *         description: Order created successfully
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       409:
 *         description: Idempotency conflict
 */

router.post(
  "/",
  authenticate,
  authorize(Role.CUSTOMER),
  createOrder
);

// ==========================================
// GET ORDER DETAILS
// ==========================================

/**
 * @swagger
 * /api/orders/{id}:
 *   get:
 *     summary: Get order details
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *     responses:
 *       200:
 *         description: Order details retrieved successfully
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Order not found
 */

router.get(
  "/:id",
  authenticate,
  getOrder
);

// ==========================================
// REAL-TIME ORDER TRACKING (SSE)
// ==========================================

/**
 * @swagger
 * /api/orders/{id}/track:
 *   get:
 *     summary: Track rider location in real time
 *     description: Streams live rider location updates using Server-Sent Events.
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *     responses:
 *       200:
 *         description: SSE location stream
 *         content:
 *           text/event-stream:
 *             schema:
 *               type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Order not found
 */

router.get(
  "/:id/track",
  authenticate,
  authorize(Role.CUSTOMER),
  trackOrder
);

// ==========================================
// UPDATE ORDER STATUS
// ==========================================

/**
 * @swagger
 * /api/orders/{id}/status:
 *   post:
 *     summary: Update order status
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Order ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 example: ACCEPTED
 *               note:
 *                 type: string
 *                 example: Order is ready
 *     responses:
 *       200:
 *         description: Order status updated successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Order not found
 *       409:
 *         description: Invalid state transition
 */

router.post(
  "/:id/status",
  authenticate,
  authorize(
    Role.CUSTOMER,
    Role.RESTAURANT,
    Role.RIDER,
    Role.ADMIN
  ),
  updateOrderStatus
);

export default router;
