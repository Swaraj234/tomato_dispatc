import { Router } from "express";
import { Role } from "@prisma/client";
import {
  updateRiderLocation,
  updateRiderAvailability,
    acceptOffer,
    getRiderOffers,
} from "./rider.controller";
import {
  authenticate,
  authorize,

} from "../../middleware/auth.middleware";


const router = Router();

/**
 * @swagger
 * /api/riders/{id}/location:
 *   post:
 *     summary: Update rider location
 *     tags: [Riders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - latitude
 *               - longitude
 *             properties:
 *               latitude:
 *                 type: number
 *               longitude:
 *                 type: number
 *     responses:
 *       200:
 *         description: Rider location updated successfully
 */
router.post(
  "/:id/location",
  authenticate,
  authorize(Role.RIDER),
  updateRiderLocation
);

/**
 * @swagger
 * /api/riders/{id}/availability:
 *   patch:
 *     summary: Update rider availability
 *     tags: [Riders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - isAvailable
 *             properties:
 *               isAvailable:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Availability updated
 */

router.patch(
  "/:id/availability",
  authenticate,
  authorize(Role.RIDER),
  updateRiderAvailability
);



/**
 * @swagger
 * /api/riders/{id}/offers/{offerId}/accept:
 *   post:
 *     summary: Accept a rider offer
 *     description: Allows a rider to accept an offer within 30 seconds, provided the order is still unassigned and the rider has available capacity.
 *     tags: [Riders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Rider profile ID
 *       - in: path
 *         name: offerId
 *         required: true
 *         schema:
 *           type: string
 *         description: Rider offer ID
 *     responses:
 *       200:
 *         description: Offer accepted successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Offer does not belong to this rider
 *       404:
 *         description: Offer or rider not found
 *       409:
 *         description: Offer expired, already claimed, order assigned, or rider unavailable
 */
router.post(
  "/:id/offers/:offerId/accept",
  authenticate,
  authorize(Role.RIDER),
  acceptOffer
);



/**
 * @swagger
 * /api/riders/{id}/offers:
 *   get:
 *     summary: Get pending offers for a rider
 *     tags: [Riders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Rider profile ID
 *     responses:
 *       200:
 *         description: List of pending rider offers
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 offers:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       offer_id:
 *                         type: string
 *                       order_id:
 *                         type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.get(
  "/:id/offers",
  authenticate,
  authorize(Role.RIDER),
  getRiderOffers
);
export default router;