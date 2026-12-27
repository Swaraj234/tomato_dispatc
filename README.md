
# Tomato Dispatch – Real-Time Food Delivery Backend

A real-time food delivery backend built using Node.js, TypeScript, Express, PostgreSQL, Prisma, Redis, and BullMQ.

Tomato Dispatch manages food delivery orders, discovers nearby riders, handles concurrent rider assignments, enforces rider capacity, and provides real-time order tracking.

The system is designed around the requirements of a food delivery platform handling approximately 50,000 orders per day in a city.

---

## 1. Features

### Authentication and Authorization
- JWT-based authentication.
- Role-based access control.
- Supported roles:
  - CUSTOMER
  - RESTAURANT
  - RIDER
  - ADMIN
- Password hashing.
- Request validation using Zod.

### Order Management
- Create customer orders.
- Idempotent order creation using `Idempotency-Key`.
- Order status management.
- Order history and event tracking.
- Validation of legal order state transitions.
- Rider dispatch triggered when an order becomes READY.

### Rider Management
- Rider GPS location updates.
- Rider availability management.
- Rider capacity management.
- Automatic offline detection for inactive riders.
- Active delivery workload tracking.

### Intelligent Rider Dispatch
- Redis GEO-based nearby rider discovery.
- Nearest eligible rider selection.
- Rider offers with 30-second expiration.
- Automatic dispatch retry after offer expiration.
- Prevention of duplicate order assignments.
- Prevention of rider capacity violations.
- Background dispatch processing using BullMQ.
- PostgreSQL transactions for concurrency safety.

### Real-Time Order Tracking
- Server-Sent Events (SSE).
- Live rider location updates.
- Order status updates.
- Estimated delivery time calculation.
- Tracking connection cleanup after order completion.

### Payment Processing
- Mock payment provider.
- HMAC-SHA256 webhook signature verification.
- Idempotent webhook event processing.
- Payment status management.

### AI Customer Support
- Google Gemini API integration.
- Answers customer questions using actual order information.
- Retrieves order status and delivery information.
- Provides estimated delivery time.
- Identifies potential delivery delays.

### Evaluation and Load Simulation
- Evaluation actor creation endpoint.
- 200-order and 100-rider load simulation.
- Automated dispatch concurrency tests.
- Rider availability and capacity tests.

---

## 2. Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | Backend runtime |
| TypeScript | Type-safe development |
| Express.js | REST API framework |
| PostgreSQL | Relational database |
| Prisma ORM | Database management |
| Redis | Geospatial rider discovery |
| BullMQ | Background job processing |
| JWT | Authentication |
| Zod | Request validation |
| Vitest | Automated testing |
| Google Gemini API | AI customer support |

---

## 3. Project Structure

```text
tomato-dispatch/
│
├── prisma/
│   ├── migrations/
│   └── schema.prisma
│
├── scripts/
│   ├── load-simulator.ts
│   ├── create-load-orders.ts
│   └── check-load-orders.ts
│
├── src/
│   ├── config/
│   │
│   ├── middleware/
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
│   │
│   ├── routes/
│   │
│   ├── utils/
│   │
│   ├── workers/
│   │
│   ├── app.ts
│   └── server.ts
│
├── tests/
│   ├── setup.ts
│   ├── dispatch-concurrency.test.ts
│   └── rider-availability.test.ts
│
├── .env.example
├── .gitignore
├── ARCHITECTURE.md
├── README.md
├── package.json
├── prisma.config.ts
└── vitest.config.ts
```

---

## 4. Getting Started

### Prerequisites

Install the following:

- Node.js 20.19+ or a compatible newer version.
- PostgreSQL.
- Redis.
- npm.

### Step 1: Clone the repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL

cd tomato-dispatch
```

### Step 2: Install dependencies

```bash
npm install
```

### Step 3: Configure environment variables

Create a `.env` file in the project root.

Use `.env.example` as a reference.

Example:

```env
NODE_ENV=development
PORT=5000

DATABASE_URL=postgresql://USER:PASSWORD@localhost:5433/tomato_dispatch

REDIS_URL=redis://localhost:6379

JWT_SECRET=your_jwt_secret

WEBHOOK_SECRET=your_webhook_secret

ENABLE_EVAL_ENDPOINTS=true

GEMINI_API_KEY=your_gemini_api_key
```

Replace the example values with your actual local configuration.

**Important:** Never commit `.env`, database passwords, JWT secrets, webhook secrets, or API keys to GitHub.

### Step 4: Start PostgreSQL and Redis

Ensure PostgreSQL and Redis are running before starting the application.

### Step 5: Apply database migrations

```bash
npx prisma migrate deploy
```

### Step 6: Generate Prisma Client

```bash
npx prisma generate
```

### Step 7: Start the development server

```bash
npm run dev
```

The backend will run at:

```text
http://localhost:5000
```

---

## 5. API Documentation

Swagger documentation:

```text
http://localhost:5000/docs
```

### Authentication APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Authenticate a user |
| GET | `/api/auth/me` | Get current authenticated user |

### Order APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/orders` | Create an order |
| POST | `/api/orders/:id/status` | Update order status |
| GET | `/api/orders/:id` | Get order details |
| GET | `/api/orders/:id/track` | Track an order using SSE |

### Rider APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/riders/:id/location` | Update rider location |
| GET | `/api/riders/:id/offers` | Get rider offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept an offer |

### Payment APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/payments/webhook` | Process payment webhook |

### AI Support APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/support/ask` | Ask an order-related question |

### Evaluation APIs

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/eval/actors` | Generate evaluation actors |

The evaluation endpoint is controlled by:

```env
ENABLE_EVAL_ENDPOINTS=true
```

Keep evaluation endpoints disabled in production unless required by the evaluator.

---

## 6. Order Lifecycle

The order lifecycle is:

```text
PENDING_PAYMENT
       |
       | Payment successful
       v
    PLACED
       |
       v
   ACCEPTED
       |
       v
     READY
       |
       | Rider dispatch
       v
   PICKED_UP
       |
       v
   DELIVERED
```

Orders may also be cancelled where permitted by the implemented order state machine.

---

## 7. Rider Dispatch Workflow

When a restaurant marks an order READY:

1. A dispatch job is added to BullMQ.
2. The dispatch worker receives the job.
3. Redis GEO searches for nearby riders.
4. PostgreSQL validates rider availability and capacity.
5. The nearest eligible rider is selected.
6. A rider offer is created.
7. The rider has 30 seconds to accept.
8. If accepted, the order is assigned atomically.
9. If the offer expires, the system searches for another eligible rider.

### Concurrency Safety

The system uses PostgreSQL transactions and conditional updates to protect against:

- Duplicate order assignments.
- Multiple riders accepting the same offer.
- Riders exceeding their delivery capacity.
- Duplicate active offers for the same order.

The rider capacity condition is:

```text
activeLoad <= capacity
```

---

## 8. Real-Time Tracking

The backend provides live order tracking using Server-Sent Events.

Endpoint:

```http
GET /api/orders/:id/track
```

Customers can receive:

- Initial rider location.
- Live location updates.
- Order status updates.
- Estimated delivery time.
- Heartbeat events.

Redis Pub/Sub is used to distribute tracking events.

---

## 9. ETA Calculation

The current ETA implementation uses:

- Haversine distance calculation.
- Road-distance multiplier of 1.3.
- Assumed average speed of 25 km/h.

Calculation:

```text
Estimated Road Distance =
    Straight-line Distance × 1.3

ETA in Minutes =
    (Estimated Road Distance / Average Speed) × 60
```

ETA is an approximation and does not currently include real-time traffic information.

---

## 10. AI Customer Support

Endpoint:

```http
POST /api/support/ask
```

The AI support module retrieves real order information from PostgreSQL before sending relevant context to Google Gemini.

It can answer questions about:

- Current order status.
- Estimated delivery time.
- Rider availability.
- Potential delivery delays.
- Order progress.

The AI is instructed not to invent order status, rider location, or ETA.

Delay explanations are estimates based on order events and elapsed time, not independently confirmed operational causes.

---

## 11. Testing

The project uses Vitest for automated testing.

### Run all automated tests

```bash
npm test
```

### Run TypeScript build verification

```bash
npm run build
```

### Dispatch Concurrency Tests

File:

`tests/dispatch-concurrency.test.ts`

The test suite verifies:

1. Prevents two simultaneous acceptances of the same rider offer.
2. Prevents two different orders from exceeding rider capacity.
3. Prevents duplicate offers for the same order.
4. Prevents duplicate order assignment when multiple dispatch requests compete.

### Rider Availability Tests

File:

`tests/rider-availability.test.ts`

The test suite verifies:

1. Rider availability restoration after concurrent location pings.
2. A full rider remains unavailable after a location ping and availability update.
3. Stale riders are marked offline.
4. Active riders are not incorrectly marked offline while location pings arrive.
5. A full rider cannot become available during concurrent pings and offer acceptance.
6. Only one rider receives an order when two riders compete.
7. Rider availability and capacity behavior under concurrent operations.

### Latest Verified Automated Test Results

| Test Suite | Tests Passed |
|---|---:|
| Dispatch concurrency | 4 |
| Rider availability | 7 |
| **Total** | **11** |

Latest test output:

```text
Test Files: 2 passed
Tests:      11 passed
```

---

## 12. Load Simulation Results

A separate load simulation was successfully executed.

### Simulation Configuration

| Component | Count |
|---|---:|
| Orders | 200 |
| Riders | 100 |
| Customers | 200 |
| Restaurants | 1 |

The simulation includes rider location updates, order preparation, dispatch processing, and concurrent offer acceptance.

### Verified Results

| Metric | Result |
|---|---:|
| Total orders | 200 |
| Assigned orders | 200 |
| Unassigned orders | 0 |
| Accepted offers | 200 |
| Orders with multiple accepted offers | 0 |
| Riders used | 100 |
| Maximum rider active load | 2 |
| Rider capacity violations | 0 |

### Simulation Status

**PASSED**

```text
Orders prepared: 200
Orders assigned: 200
Total orders: 200
Unassigned orders: 0
Accepted offers: 200
Orders with multiple accepted offers: 0
Riders used: 100/100
Maximum rider active load: 2
Rider capacity violations: 0

SIMULATION PASSED
```

---

## 13. Architecture Documentation

For a detailed explanation of the backend architecture, database relationships, dispatch workflow, concurrency handling, Redis GEO, BullMQ, SSE tracking, and AI support, see:

`ARCHITECTURE.md`

---

## 14. Deployment

Backend URL:

```text
ADD_YOUR_DEPLOYED_BACKEND_URL_HERE
```

Swagger documentation:

```text
ADD_YOUR_DEPLOYED_BACKEND_URL_HERE/docs
```

Configure the following environment variables in your deployment platform:

- DATABASE_URL
- REDIS_URL
- JWT_SECRET
- WEBHOOK_SECRET
- GEMINI_API_KEY
- ENABLE_EVAL_ENDPOINTS

Do not expose credentials in source code or public repositories.

---

## 15. Future Improvements

Potential improvements include:

- Traffic-aware ETA calculation.
- Rider batching and route optimization.
- PostGIS-based geospatial queries.
- Transactional outbox for reliable event publishing.
- Structured logging and monitoring.
- Distributed tracing.
- Rate limiting.
- Dead-letter queue handling.
- Additional integration and failure-recovery tests.

---

## 16. Author

Tomato Dispatch is a backend engineering project demonstrating:

- REST API development.
- Database design.
- Geospatial rider discovery.
- Concurrent order assignment.
- Background job processing.
- Real-time communication.
- Payment webhook verification.
- AI-powered customer support.
