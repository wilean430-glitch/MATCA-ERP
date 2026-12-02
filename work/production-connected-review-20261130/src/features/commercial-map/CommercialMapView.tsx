import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import type { LatLngBoundsExpression } from 'leaflet';
export function CommercialMapView({ bounds, reset, focus }: {
    bounds: LatLngBoundsExpression | null;
    reset: number;
    focus: {
        id: string;
        position: [
            number,
            number
        ];
        request: number;
    } | null;
}) {
    const map = useMap(), initial = useRef(true), signature = JSON.stringify(bounds);
    useEffect(() => {
        if (!bounds)
            return;
        if (!initial.current)
            map.fire('commercial-map-browse');
        initial.current = false;
        map.stop();
        map.fitBounds(bounds, { padding: [34, 34], maxZoom: 16, animate: false });
    }, [signature, map, reset]);
    useEffect(() => {
        if (!focus)
            return;
        map.fire('commercial-map-browse');
        map.stop();
        map.setView(focus.position, Math.max(map.getZoom(), 15), { animate: false });
    }, [focus, map]);
    return null;
}
