/**
 * @swagger
 * /api/payments/{orderId}:
 *   post:
 *     summary: Initiate payment for an order
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: orderId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       201:
 *         description: Payment initiated
 *       403:
 *         description: Not authorized to pay for this order
 *       404:
 *         description: Order not found
 *       409:
 *         description: Order is not awaiting payment
 */
import { Router } from "express";

import { createPayment } from "./payment.controller";
import {
  authenticate,
  authorize,
} from "../../middleware/auth.middleware";

const router = Router();

// Create payment: customer only
router.post(
  "/:orderId",
  authenticate,
  authorize("CUSTOMER"),
  createPayment
);

export default router;
