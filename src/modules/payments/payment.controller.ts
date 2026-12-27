
import { Request, Response } from "express";
import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database";
import { AppError } from "../../utils/app-error";

// CREATE PAYMENT
export async function createPayment(
  req: Request,
  res: Response
) {
  const orderId = req.params.orderId;

  if (typeof orderId !== "string") {
    throw new AppError(
      "Invalid order ID",
      400,
      "INVALID_ORDER_ID"
    );
  }

  const customerId = req.user!.id;

  try {
    const payment = await prisma.$transaction(
      async (tx) => {
        // Find the order.
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            payment: true,
          },
        });

        if (!order) {
          throw new AppError(
            "Order not found",
            404,
            "ORDER_NOT_FOUND"
          );
        }

        // Only the order's customer can initiate payment.
        if (order.customerId !== customerId) {
          throw new AppError(
            "You cannot pay for another customer's order",
            403,
            "FORBIDDEN"
          );
        }

        // Payment can only be initiated for unpaid orders.
        if (order.status !== "PENDING_PAYMENT") {
          throw new AppError(
            "This order is not awaiting payment",
            409,
            "ORDER_NOT_PAYABLE"
          );
        }

        // Return an existing payment instead of creating a duplicate.
        if (order.payment) {
          return order.payment;
        }

        // Always use the order total from the database.
        return tx.payment.create({
          data: {
            orderId: order.id,
            amount: order.total,
            currency: "INR",
            status: "PENDING",
            provider: "MOCK",
          },
        });
      }
    );

    return res.status(201).json({
      success: true,
      message: "Payment initiated successfully",
      data: payment,
    });

  } catch (error) {
    // Handle two simultaneous requests trying to create payment.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existingPayment =
        await prisma.payment.findUnique({
          where: { orderId },
        });

      if (existingPayment) {
        return res.status(200).json({
          success: true,
          message: "Existing payment returned",
          data: existingPayment,
        });
      }
    }

    throw error;
  }
}
