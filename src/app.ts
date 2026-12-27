
import express from "express";
import cors from "cors";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import swaggerJsdoc from "swagger-jsdoc";

import authRoutes from "./modules/auth/auth.routes";
import orderRoutes from "./modules/orders/order.routes";
import healthRoutes from "./routes/health.routes";
import paymentRoutes from "./modules/payments/payment.routes";
import paymentWebhookRoutes from "./modules/payments/payment-webhook.routes";
import riderRoutes from "./modules/riders/rider.routes";
import evalRoutes from "./modules/eval/eval.routes";
import supportRoutes from "./modules/support/support.routes";
import {
  errorHandler,
  notFoundHandler,
} from "./middleware/error.middleware";

const app = express();


app.use(helmet());
app.use(cors());
app.use(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  paymentWebhookRoutes
);


app.use(express.json());


const swaggerOptions: swaggerJsdoc.Options = {
  definition: {
    openapi: "3.0.0",

    info: {
      title: "Tomato Dispatch API",
      version: "1.0.0",
      description: "Food delivery dispatch backend API",
    },

    servers: [
      {
        url: "http://localhost:5000",
        description: "Local development server",
      },
    ],

    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
    },
  },

  apis: ["./src/**/*.ts", "./dist/**/*.js"],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);

app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/support", supportRoutes); 
app.use("/api/eval", evalRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
