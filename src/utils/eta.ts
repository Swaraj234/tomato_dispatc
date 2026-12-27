
const EARTH_RADIUS_KM = 6371;

// Calculate distance between two GPS coordinates
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRadians = (degrees: number) =>
    (degrees * Math.PI) / 180;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  const c = 2 * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );

  return EARTH_RADIUS_KM * c;
}

// Estimate travel time
export function calculateETA(distanceKm: number): number {
  const AVERAGE_SPEED_KMH = 25;

  // Approximate road distance as 1.3 times straight-line distance
  const estimatedRoadDistance = distanceKm * 1.3;

  const hours = estimatedRoadDistance / AVERAGE_SPEED_KMH;

  return Math.max(1, Math.ceil(hours * 60));
}
