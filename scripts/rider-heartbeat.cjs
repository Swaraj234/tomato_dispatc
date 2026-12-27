
const RIDER_ID = "5131ecff-a9b3-40f3-9209-bb9e78f4edbe";

// Set these in PowerShell before running the script.
const API_URL = process.env.API_URL || "http://localhost:5000";
const RIDER_TOKEN = process.env.RIDER_TOKEN;

if (!RIDER_TOKEN) {
  console.error("Missing RIDER_TOKEN environment variable");
  process.exit(1);
}

async function sendLocation() {
  try {
    const response = await fetch(
      `${API_URL}/api/riders/${RIDER_ID}/location`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${RIDER_TOKEN}`,
        },
        body: JSON.stringify({
          latitude: 18.525,
          longitude: 73.862,
        }),
      }
    );

    const data = await response.json();
    console.log(new Date().toISOString(), data);
  } catch (error) {
    console.error("Location update failed:", error.message);
  }
}

sendLocation();
setInterval(sendLocation, 5000);
