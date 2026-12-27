
require("dotenv").config();

const crypto = require("crypto");

const payload = {
  eventId: "evt_capacity_test_001",
  event: "payment.succeeded",
  orderId: "e39149e8-21b3-44ad-b302-f93191e13738",
  paymentId: "03998476-d435-47db-8646-efbc9529ae4b",
  providerPaymentId: "mock_pay_capacity_001",
  amount: "250.00",
  currency: "INR"
};

async function testWebhook() {
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);

  const signature = crypto
    .createHmac("sha256", process.env.WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");

  const response = await fetch(
    "http://localhost:5000/api/payments/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Signature": `t=${timestamp},v1=${signature}`
      },
      body: rawBody
    }
  );

  console.log("Status:", response.status);
  console.log("Response:", await response.text());
}

testWebhook().catch(console.error);
