import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Circle, CircleMarker, MapContainer, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { LocateFixed, MapPinOff } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import type { FieldLocation } from './locationTypes';
import { describeLocation, indexLatestLocations } from './locationTypes';
import type { MonitorWorker } from './operationalMonitor';

type Point = { worker: MonitorWorker; location: FieldLocation; fresh: boolean };
function MapViewport({ points }: { points: Point[] }) {
  const map = useMap();
  const ids = points.map(point => point.worker.id).join(':');
  const fit = () => {
    if (points.length) map.fitBounds(points.map(point => [point.location.latitude!, point.location.longitude!]), { padding: [45, 45], maxZoom: 16, animate: false });
    map.invalidateSize();
  };
  // New GPS samples move markers without taking the camera away from the user.
  useEffect(fit, [map, ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const observer = new ResizeObserver(() => map.invalidateSize()); observer.observe(map.getContainer()); return () => observer.disconnect(); }, [map]);
  return <div className="monitor-map-locate"><button type="button" className="monitor-icon-button" title="Centrar ubicaciones" aria-label="Centrar ubicaciones" onClick={fit}><LocateFixed size={20} /></button></div>;
}
export function TeamLocationMap({ workers, locations, serverNow, elapsed }: { workers: MonitorWorker[]; locations: FieldLocation[]; serverNow: string; elapsed: number }) {
  const [tileError, setTileError] = useState(false);
  const latest = useMemo(() => indexLatestLocations(locations), [locations]);
  const points: Point[] = workers.flatMap(worker => {
    const location = latest.get(worker.id);
    return location?.state === 'active' && location.latitude !== null && location.longitude !== null
      ? [{ worker, location, fresh: describeLocation(location, serverNow, elapsed).fresh }] : [];
  });
  return <div className="monitor-map-tool">
    <MapContainer center={[20.9674, -89.5926]} zoom={12} scrollWheelZoom={false} className="monitor-leaflet-map" aria-label="Mapa de ubicaciones del equipo">
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        eventHandlers={{ tileerror: () => setTileError(true), tileload: () => setTileError(false) }} />
      <MapViewport points={points} />
      {points.map(({ worker, location, fresh }) => <Circle key={worker.id + ':accuracy'} center={[location.latitude!, location.longitude!]} radius={location.accuracy_m ?? 0}
        pathOptions={{ color: fresh ? '#2563eb' : '#64748b', weight: 1, fillOpacity: .08, interactive: false }} />)}
      {points.map(({ worker, location, fresh }) => <CircleMarker key={worker.id} center={[location.latitude!, location.longitude!]} radius={9}
        pathOptions={{ color: '#ffffff', weight: 3, fillColor: fresh ? '#2563eb' : '#6b7280', fillOpacity: 1 }}>
        <Tooltip direction="top" offset={[0, -9]} permanent={points.length === 1}>{worker.name}</Tooltip>
        <Popup><strong>{worker.name}</strong><p>{describeLocation(location, serverNow, elapsed).label}<br />Precision: ±{Math.round(location.accuracy_m ?? 0)} m<br />
          {new Date(location.located_at!).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}</p><Link to={`/monitoreo/${worker.id}`}>Ver actividad</Link></Popup>
      </CircleMarker>)}
    </MapContainer>
    {!points.length ? <div className="monitor-map-empty"><MapPinOff size={20} /><span>Sin ubicaciones compartidas</span></div> : null}
    {tileError ? <div className="monitor-map-error" role="status">Mapa sin conexion. Los reportes conservan su fecha.</div> : null}
    <div className="monitor-map-legend"><span className="monitor-dot blue" /> Reciente <span className="monitor-dot gray" /> Atrasada <span>Circulo: precision GPS</span></div>
  </div>;
}
