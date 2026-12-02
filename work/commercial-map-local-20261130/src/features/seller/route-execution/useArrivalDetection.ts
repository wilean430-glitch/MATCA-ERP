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
  const onArrivedRef = useRef(onArrived);
  onArrivedRef.current = onArrived;
  const latitude = target?.latitude;
  const longitude = target?.longitude;

  useEffect(() => {
    let active = true;
    arrivedRef.current = false;
    enteredAtRef.current = null;
    setSecondsInside(0);
    setDistanceMeters(null);
    setError(null);

    if (!enabled || latitude === undefined || longitude === undefined) return;

    if (!navigator.geolocation) {
      setError('GPS no disponible en este dispositivo');
      return;
    }

    const watcherId = navigator.geolocation.watchPosition(
      (position) => {
        if (!active) return;
        setError(null);
        const distance = getDistanceMeters(
          {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
          { latitude, longitude },
        );

        setDistanceMeters(Math.round(distance));

        if (distance > radiusMeters) {
          enteredAtRef.current = null;
          setSecondsInside(0);
          return;
        }

        if (enteredAtRef.current === null) {
          enteredAtRef.current = Date.now();
        }

        const elapsedSeconds = Math.floor((Date.now() - enteredAtRef.current) / 1000);
        setSecondsInside(elapsedSeconds);

        if (elapsedSeconds >= minSeconds && !arrivedRef.current) {
          arrivedRef.current = true;
          onArrivedRef.current();
        }
      },
      () => {
        if (!active) return;
        setError('No fue posible leer la ubicacion actual');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 12000,
      },
    );

    return () => {
      active = false;
      navigator.geolocation.clearWatch(watcherId);
    };
  }, [enabled, latitude, longitude, minSeconds, radiusMeters]);

  return {
    distanceMeters,
    secondsInside,
    error,
  };
}
