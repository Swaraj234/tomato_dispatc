
import { Router } from "express";
import {
  handlePaymentWebhook,
} from "./payment-webhook.controller";

const router = Router();

router.post("/", handlePaymentWebhook);

export default router;
