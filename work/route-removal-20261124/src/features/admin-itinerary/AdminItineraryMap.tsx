import { useEffect } from 'react';
import { MapContainer, TileLayer, Polyline, CircleMarker, Tooltip, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './admin-itinerary.css';
import type { AdminItinerary } from './model';
function Fit({ positions }: { positions: [number, number][] }) {
  const map = useMap();
  useEffect(() => { let active = true; map.fitBounds(positions, { padding: [24, 24], maxZoom: 15, animate: false }); const observer = new ResizeObserver(() => { if (active && map.getContainer().isConnected) map.invalidateSize({ animate: false }); }); observer.observe(map.getContainer()); return () => { active = false; observer.disconnect(); }; }, [map, positions]);
  return null;
}
export default function AdminItineraryMap({ plan, completed }: { plan: AdminItinerary; completed: Set<string> }) {
  const positions = plan.payload.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
  return <div><MapContainer center={positions[0]} zoom={13} scrollWheelZoom={false} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} className="admin-trip-map" aria-label="Recorrido aprobado por calles">
    <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' />
    <Fit positions={positions} /><Polyline positions={positions} pathOptions={{ color: '#087f70', weight: 4 }} />
    <CircleMarker center={[plan.payload.origin.lat, plan.payload.origin.lon]} radius={7} pathOptions={{ color: '#193651', fillOpacity: 1 }}><Tooltip>Salida y regreso aproximados</Tooltip></CircleMarker>
    {plan.payload.stops.map(s => <CircleMarker key={s.store_id} center={[s.lat, s.lon]} radius={13} pathOptions={{ color: '#fff', weight: 2, fillColor: completed.has(s.store_id) ? '#64748b' : '#087f70', fillOpacity: 1 }}>
      <Tooltip permanent direction="center" className="admin-trip-marker">{s.number}</Tooltip><Popup>{s.number}. {s.name}<br />{completed.has(s.store_id) ? 'Visitada' : 'Pendiente'}</Popup>
    </CircleMarker>)}
  </MapContainer><p className="admin-trip-muted">Trazado aprobado · OSRM/FOSSGIS · Datos OpenStreetMap · Sin tráfico en vivo</p></div>;
}
