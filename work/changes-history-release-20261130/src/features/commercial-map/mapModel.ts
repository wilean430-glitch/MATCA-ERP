export type StoreKind = 'own' | 'matca' | 'partner' | 'missingGps';
export function validCoordinates(latitude: unknown, longitude: unknown) {
    return typeof latitude === 'number' && typeof longitude === 'number' && Number.isFinite(latitude) && Number.isFinite(longitude)
        && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}
export type LocalFix = {
    latitude: number;
    longitude: number;
    accuracy: number;
    timestamp: number;
};
export function readLocalFix(position: GeolocationPosition, now = Date.now()): LocalFix | null {
    const c = position.coords;
    if (!validCoordinates(c.latitude, c.longitude) || !Number.isFinite(c.accuracy) || c.accuracy < 0
        || !Number.isFinite(position.timestamp) || position.timestamp <= 0 || position.timestamp > now + 300000)
        return null;
    return { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy, timestamp: position.timestamp };
}
