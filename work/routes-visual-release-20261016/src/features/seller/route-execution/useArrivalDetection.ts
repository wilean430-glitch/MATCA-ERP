import { useEffect, useRef, useState } from 'react';
import { getDistanceMeters } from '@/lib/gps/distance';

type UseArrivalDetectionOptions = {
  target: {
    latitude: number;
    longitude: number;
  } | null;
  enabled: boolean;
  radiusMeters: number;
  minSeconds: number;
  onArrived: () => void;
};

export function useArrivalDetection({ target, enabled, radiusMeters, minSeconds, onArrived }: UseArrivalDetectionOptions) {
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [secondsInside, setSecondsInside] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const arrivedRef = useRef(false);
  const enteredAtRef = useRef<number | null>(null);

  useEffect(() => {
    arrivedRef.current = false;
    enteredAtRef.current = null;
    setSecondsInside(0);
    setDistanceMeters(null);
    setError(null);

    if (!enabled || !target) return;

    if (!navigator.geolocation) {
      setError('GPS no disponible en este dispositivo');
      return;
    }

    const watcherId = navigator.geolocation.watchPosition(
      (position) => {
        const distance = getDistanceMeters(
          {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          target,
        );

        setDistanceMeters(Math.round(distance));

        if (distance > radiusMeters) {
          enteredAtRef.current = null;
          setSecondsInside(0);
          return;
        }

        if (!enteredAtRef.current) {
          enteredAtRef.current = Date.now();
        }

        const elapsedSeconds = Math.floor((Date.now() - enteredAtRef.current) / 1000);
        setSecondsInside(elapsedSeconds);

        if (elapsedSeconds >= minSeconds && !arrivedRef.current) {
          arrivedRef.current = true;
          onArrived();
        }
      },
      () => {
        setError('No fue posible leer la ubicacion actual');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 12000,
      },
    );

    return () => navigator.geolocation.clearWatch(watcherId);
  }, [enabled, minSeconds, onArrived, radiusMeters, target]);

  return {
    distanceMeters,
    secondsInside,
    error,
  };
}
