export type GpsPosition = {
  latitude: number;
  longitude: number;
  accuracy?: number;
};

export function getCurrentPosition(): Promise<GpsPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }),
      reject,
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
}
