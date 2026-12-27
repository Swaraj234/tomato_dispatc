
import { Router } from "express";
import { Role } from "@prisma/client";
import { authenticate, authorize } from "../../middleware/auth.middleware";
import { askAI } from "./support.controller";

const router = Router();

/**
 * @swagger
 * /api/support/ask:
 *   post:
 *     summary: Ask AI Support about an order
 *     description: Uses real order information to answer customer questions.
 *     tags: [AI Support]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - orderId
 *               - question
 *             properties:
 *               orderId:
 *                 type: string
 *                 format: uuid
 *                 example: "e39149e8-21b3-44ad-b302-f93191e13738"
 *               question:
 *                 type: string
 *                 example: "Where is my order?"
 *     responses:
 *       200:
 *         description: AI-generated answer
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Order not found
 */


router.post(
  "/ask",
  authenticate,
  authorize(Role.CUSTOMER),
  askAI
);

export default router;
