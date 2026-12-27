
import { Request, Response } from "express";
import {
  createHmac,
  timingSafeEqual,
} from "crypto";
import {
  OrderStatus,
  PaymentStatus,
  Prisma,
} from "@prisma/client";

import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../../utils/app-error";

interface PaymentWebhookPayload {
  id: string;
  type: "payment.succeeded";
  data: {
    order_id: string;
    amount: number | string;
  };
}

const MAX_TIMESTAMP_AGE_SECONDS = 300;

function verifySignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): boolean {
  if (!signatureHeader) return false;

  const timestampMatch = signatureHeader.match(
    /(?:^|,)t=(\d+)/
  );

  const signatureMatch = signatureHeader.match(
    /(?:^|,)v1=([a-f0-9]{64})/
  );

  if (!timestampMatch || !signatureMatch) return false;

  const timestamp = Number(timestampMatch[1]);

  if (!Number.isSafeInteger(timestamp)) return false;

  const now = Math.floor(Date.now() / 1000);

  if (Math.abs(now - timestamp) > MAX_TIMESTAMP_AGE_SECONDS) {
    return false;
  }

  const expectedSignature = createHmac(
    "sha256",
    env.WEBHOOK_SECRET
  )
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");

  const received = Buffer.from(signatureMatch[1], "hex");
  const expected = Buffer.from(expectedSignature, "hex");

  if (received.length !== expected.length) return false;

  return timingSafeEqual(received, expected);
}

export async function handlePaymentWebhook(
  req: Request,
  res: Response
) {
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(
      "Raw request body is required",
      400,
      "INVALID_WEBHOOK_BODY"
    );
  }

  const rawBody = req.body as Buffer;

  if (
    !verifySignature(
      rawBody,
      req.header("X-Signature")
    )
  ) {
    throw new AppError(
      "Invalid or expired webhook signature",
      401,
      "INVALID_WEBHOOK_SIGNATURE"
    );
  }

  let payload: PaymentWebhookPayload;

  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(
      "Invalid webhook JSON",
      400,
      "INVALID_WEBHOOK_JSON"
    );
  }

  if (
    typeof payload.id !== "string" ||
    !payload.id.trim() ||
    payload.type !== "payment.succeeded" ||
    typeof payload.data?.order_id !== "string" ||
    !payload.data.order_id.trim() ||
    !["number", "string"].includes(typeof payload.data.amount)
  ) {
    throw new AppError(
      "Invalid webhook payload",
      400,
      "INVALID_WEBHOOK_PAYLOAD"
    );
  }

  let amount: Prisma.Decimal;

  try {
    amount = new Prisma.Decimal(payload.data.amount);

    if (!amount.isFinite() || amount.lessThan(0)) {
      throw new Error("Invalid amount");
    }
  } catch {
    throw new AppError(
      "Invalid payment amount",
      400,
      "INVALID_PAYMENT_AMOUNT"
    );
  }

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const duplicate = await tx.payment.findUnique({
          where: {
            webhookEventId: payload.id,
          },
        });

        if (duplicate) {
          return {
            duplicate: true,
            payment: duplicate,
          };
        }

        const payment = await tx.payment.findUnique({
          where: {
            orderId: payload.data.order_id,
          },
          include: {
            order: true,
          },
        });

        if (!payment) {
          throw new AppError(
            "Payment not found",
            404,
            "PAYMENT_NOT_FOUND"
          );
        }

        if (amount.comparedTo(payment.amount) !== 0) {
          throw new AppError(
            "Payment amount mismatch",
            400,
            "PAYMENT_MISMATCH"
          );
        }

        if (payment.status !== PaymentStatus.PENDING) {
          throw new AppError(
            "Payment already finalized",
            409,
            "PAYMENT_ALREADY_FINALIZED"
          );
        }

        if (
          payment.order.status !==
          OrderStatus.PENDING_PAYMENT
        ) {
          throw new AppError(
            "Order is not awaiting payment",
            409,
            "ORDER_NOT_PAYABLE"
          );
        }

        const updatedPayment = await tx.payment.update({
          where: {
            id: payment.id,
          },
          data: {
            status: PaymentStatus.SUCCEEDED,
            webhookEventId: payload.id,
          },
        });

        await tx.order.update({
          where: {
            id: payment.orderId,
          },
          data: {
            status: OrderStatus.PLACED,
            events: {
              create: {
                status: OrderStatus.PLACED,
                note: "Payment successfully verified",
              },
            },
          },
        });

        return {
          duplicate: false,
          payment: updatedPayment,
        };
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return res.status(200).json({
      success: true,
      message: result.duplicate
        ? "Webhook already processed"
        : "Webhook processed successfully",
      data: result.payment,
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return res.status(200).json({
        success: true,
        message: "Webhook already processed",
      });
    }

    throw error;
  }
}
