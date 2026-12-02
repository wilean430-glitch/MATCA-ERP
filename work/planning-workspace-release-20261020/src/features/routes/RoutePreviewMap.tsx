import { useEffect, useState } from 'react';
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { LocateFixed, MapPinOff, WifiOff } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { routeMapSegments, type RouteMapStop } from './routeMapModel';

function Viewport({ stops }: { stops: RouteMapStop[] }) {
  const map = useMap();
  const positions = stops.flatMap(stop => stop.position ? [stop.position] : []);
  const signature = JSON.stringify(positions);
  const fit = () => { if (positions.length) map.fitBounds(positions, { padding: [36, 36], maxZoom: 16, animate: false }); };
  useEffect(fit, [map, signature]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return <button type="button" className="route-map-center route-icon" title="Centrar paradas" aria-label="Centrar paradas" onClick={fit}><LocateFixed size={18} /></button>;
}

export default function RoutePreviewMap({ stops,origin=null }: { stops: RouteMapStop[];origin?:[number,number]|null }) {
  const [tileError, setTileError] = useState(false);
  const points = stops.filter(stop => stop.position);
  const missing = stops.length - points.length;
  const pathStops=origin?[{id:'origin',name:'Salida',number:0,code:null,position:origin},...stops]:stops;
  if (!points.length) return <div className="route-map-empty"><MapPinOff size={26} /><strong>{stops.length ? 'Tiendas sin ubicacion GPS' : 'Sin paradas asignadas'}</strong></div>;
  return <div className="route-map-frame">
    <MapContainer center={points[0].position!} zoom={13} scrollWheelZoom={false} className="route-preview-map" aria-label="Mapa de paradas de la ruta">
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        eventHandlers={{ loading: () => setTileError(false), tileerror: () => setTileError(true) }} />
      <Viewport stops={pathStops} />
      {origin&&<CircleMarker center={origin} radius={7} pathOptions={{color:'#fff',weight:2,fillColor:'#2868b2',fillOpacity:1}}><Tooltip direction="top" permanent>Salida</Tooltip></CircleMarker>}
      {routeMapSegments(pathStops).map((positions, index) => <Polyline key={index} positions={positions} pathOptions={{ color: '#078574', weight: 3, opacity: .8, dashArray: '6 7' }} />)}
      {points.map(stop => <CircleMarker key={stop.id} center={stop.position!} radius={14} pathOptions={{ color: '#fff', weight: 3, fillColor: '#087f70', fillOpacity: 1 }}>
        <Tooltip permanent direction="center" className="route-stop-number" interactive={false}>{stop.number}</Tooltip>
        <Popup><strong>{stop.number}. {stop.name}</strong><br />{stop.code ?? 'Sin codigo'}</Popup>
      </CircleMarker>)}
    </MapContainer>
    {tileError && <div className="route-map-notice" role="status"><WifiOff size={14} /> Mapa base no disponible</div>}
    <div className="route-map-caption"><span><i /> Orden de paradas</span><span>{missing ? `${missing} sin GPS` : `${points.length} con GPS`} · Trazo orientativo</span></div>
  </div>;
}
