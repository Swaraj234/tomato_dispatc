# Tomato Dispatch Backend

A real-time food delivery dispatch backend built with **Node.js, TypeScript, Express, PostgreSQL, Redis, and BullMQ**. It manages orders, payments, rider availability, automated rider assignment, and live order tracking.

## Live Deployment

- **Live API:** https://tomato-dispatch-a8mh.onrender.com
- **Swagger API Documentation:** https://tomato-dispatch-a8mh.onrender.com/docs/
- **Health Check:** https://tomato-dispatch-a8mh.onrender.com/api/health
- **GitHub Repository:** https://github.com/Swaraj234/tomato_dispatc

## Project Overview

Tomato Dispatch is a backend system designed to coordinate food delivery operations.

When an order becomes ready, the dispatch system finds an available rider based on location and capacity. Rider offers are processed asynchronously through a job queue to avoid blocking HTTP requests.

The system also supports payment verification, rider location updates, and real-time customer tracking using Server-Sent Events (SSE).

## Key Features

- **Authentication and Authorization:** JWT-based authentication with Customer, Restaurant, Rider, and Admin roles.
- **Order Management:** Create orders, retrieve order details, and manage order status transitions.
- **Idempotency:** Prevents duplicate order creation using the `Idempotency-Key` header.
- **Asynchronous Dispatch:** BullMQ processes rider assignment jobs through Redis.
- **Nearest Rider Assignment:** Finds available riders using Redis GEO location data.
- **Rider Capacity Management:** Prevents riders from accepting orders beyond their capacity.
- **Offer Expiration:** Rider offers have a 30-second acceptance window.
- **Location Tracking:** Stores rider location updates and detects inactive riders.
- **Real-Time Tracking:** SSE provides order status and rider location updates.
- **Payment Webhooks:** Verifies payment webhook signatures using HMAC-SHA256 and supports idempotent processing.
- **AI Customer Support:** Uses Gemini to generate responses grounded in actual order information retrieved from the database.
- **API Documentation:** Swagger UI provides interactive API documentation.

## Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | Runtime |
| TypeScript | Type safety |
| Express.js | REST API |
| PostgreSQL | Primary database |
| Prisma ORM | Database access and migrations |
| Redis | Location indexing and queue storage |
| BullMQ | Background dispatch processing |
| JWT | Authentication |
| Zod | Request validation |
| Server-Sent Events | Real-time order tracking |
| Google Gemini API | AI customer support |
| Vitest | Automated testing |
| Render | Deployment |

## Architecture

The backend follows a modular architecture.

```text
                  Client Applications
                          |
                          v
                   Express REST API
                          |
             +------------+------------+
             |            |            |
             v            v            v
         Auth Module  Order Module  Rider Module
             |            |            |
             +------------+------------+
                          |
                          v
                     PostgreSQL
                          |
                          |
                    Redis / BullMQ
                          |
                          v
                   Dispatch Worker
                          |
                          v
                  Rider Assignment
                          |
                          v
                   SSE Tracking
                          |
                          v
                       Customer
```

### Dispatch Workflow

1. Customer creates an order.
2. Order is stored in PostgreSQL.
3. When the restaurant marks the order as ready, a dispatch job is queued.
4. BullMQ processes the dispatch job asynchronously.
5. Redis GEO helps identify nearby available riders.
6. The system creates a rider offer.
7. The rider can accept the offer within 30 seconds.
8. Database transactions and concurrency controls protect against duplicate assignments and capacity violations.
9. Customers can track order status and rider location through SSE.

## API Endpoints

Base URL:

```text
https://tomato-dispatch-a8mh.onrender.com
```

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Get authenticated user |

### Orders

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/orders` | Create an order |
| GET | `/api/orders/:id` | Get order details |
| POST | `/api/orders/:id/status` | Update order status |
| GET | `/api/orders/:id/track` | Track order using SSE |

Order creation requires an `Idempotency-Key` header.

### Riders

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/riders/:id/location` | Update rider location |
| PATCH | `/api/riders/:id/availability` | Update rider availability |
| GET | `/api/riders/:id/offers` | Get pending offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept rider offer |

### Payments

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/payments/:orderId` | Initiate payment |
| POST | `/api/payments/webhook` | Process signed payment webhook |

### AI Support

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/support/ask` | Ask AI support about an order |

### Evaluation

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/eval/actors` | Generate test customers, restaurants, and riders |

The evaluation endpoint is controlled by the `ENABLE_EVAL_ENDPOINTS` environment variable.

For request schemas, authentication requirements, and response examples, visit the [Swagger documentation](https://tomato-dispatch-a8mh.onrender.com/docs/).

## Order Lifecycle

Orders follow these status transitions:

```text
PLACED
   |
   v
ACCEPTED
   |
   v
READY
   |
   v
PICKED_UP
   |
   v
DELIVERED
```

Cancellation is handled according to the application's state transition rules.

## Project Structure

```text
tomato-dispatch/
│
├── src/
│   ├── config/
│   │   ├── database.ts
│   │   ├── env.ts
│   │   └── redis.ts
│   │
│   ├── middleware/
│   │   ├── auth.middleware.ts
│   │   └── error.middleware.ts
│   │
│   ├── modules/
│   │   ├── auth/
│   │   ├── orders/
│   │   ├── payments/
│   │   ├── riders/
│   │   ├── support/
│   │   └── eval/
│   │
│   ├── queues/
│   │   └── dispatch.queue.ts
│   │
│   ├── routes/
│   │   └── health.routes.ts
│   │
│   ├── workers/
│   │   ├── dispatch.worker.ts
│   │   └── rider-presence.worker.ts
│   │
│   ├── utils/
│   ├── app.ts
│   └── server.ts
│
├── prisma/
│   └── schema.prisma
│
├── scripts/
│   ├── load-simulator.ts
│   ├── create-load-orders.ts
│   └── check-load-orders.ts
│
├── tests/
│   ├── setup.ts
│   ├── dispatch-concurrency.test.ts
│   └── rider-availability.test.ts
│
├── ARCHITECTURE.md
├── README.md
├── .env.example
├── package.json
└── tsconfig.json
```

## Getting Started

### Prerequisites

- Node.js
- npm
- PostgreSQL
- Redis
- Git
- Google Gemini API key

### 1. Clone the Repository

```bash
git clone https://github.com/Swaraj234/tomato_dispatc.git

cd tomato_dispatc
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the project root using `.env.example` as a reference.

```env
NODE_ENV=development
PORT=5000

DATABASE_URL=your_postgresql_connection_url
REDIS_URL=your_redis_connection_url

JWT_SECRET=your_jwt_secret
WEBHOOK_SECRET=your_webhook_secret

ENABLE_EVAL_ENDPOINTS=true

GEMINI_API_KEY=your_gemini_api_key
```

Never commit your actual `.env` file, database passwords, JWT secrets, or API keys.

### 4. Generate Prisma Client

```bash
npx prisma generate
```

### 5. Run Database Migrations

For an existing migration history:

```bash
npx prisma migrate deploy
```

### 6. Start the Development Server

```bash
npm run dev
```

The API will run at:

```text
http://localhost:5000
```

Swagger documentation:

```text
http://localhost:5000/docs
```

## Testing

Run automated tests:

```bash
npm test
```

Build the project:

```bash
npm run build
```

Run the load simulator:

```bash
npx tsx scripts/load-simulator.ts
```

### Verified Local Test Results

| Test | Result |
|---|---|
| Dispatch concurrency tests | 4 passed |
| Rider availability tests | 7 passed |
| Total automated tests | 11 passed |
| TypeScript production build | Passed |
| 200-order load simulation | Passed |

### Load Simulation Results

The local simulation tested 200 orders and 100 riders.

| Metric | Result |
|---|---:|
| Orders prepared | 200 |
| Orders assigned | 200 |
| Unassigned orders | 0 |
| Accepted offers | 200 |
| Orders with multiple accepted offers | 0 |
| Riders used | 100 |
| Maximum rider active load | 2 |
| Rider capacity violations | 0 |

**Simulation result: PASSED**

These results are from local testing and do not represent a production test at 50,000 orders per day.

## Deployment

The backend is deployed using Render.

The deployment includes:

- Render Web Service for the Express API and background workers.
- Render PostgreSQL for persistent application data.
- Render Key Value for Redis-compatible queue and location storage.
- Environment variables for database connections, authentication, payment verification, and Gemini API access.

The server starts the database connection, Redis connection, dispatch worker, rider presence worker, and Express application.

## AI Usage Log

Google Gemini API is used in the AI customer support module.

The support workflow:

1. Receives a customer's question about an order.
2. Retrieves relevant order information from PostgreSQL.
3. Supplies the retrieved order information to Gemini as context.
4. Generates a response grounded in the available order data.
5. Uses the support logic to avoid inventing order statuses or delivery information.

AI is used for customer support responses, not for making authoritative order or payment state changes.

## Documentation

- [Live Swagger API Documentation](https://tomato-dispatch-a8mh.onrender.com/docs/)
- [GitHub Repository](https://github.com/Swaraj234/tomato_dispatc)
- [Architecture Documentation](./ARCHITECTURE.md)

## Future Improvements

- Add production-scale load testing for larger order volumes.
- Improve ETA calculation using route and traffic information.
- Add more comprehensive production integration tests.
- Add operational monitoring and queue dashboards.
- Improve dispatch optimization and batching.

## Security

- Passwords are hashed before storage.
- Protected endpoints use JWT authentication.
- Request data is validated.
- Payment webhooks use HMAC-SHA256 signature verification.
- Sensitive configuration is stored in environment variables.
- Database operations use transactions for concurrency-sensitive operations.

## Author

**Swaraj Deshmukh**

GitHub: https://github.com/Swaraj234

---

*Tomato Dispatch — Backend system for asynchronous food delivery dispatch and real-time order tracking.*