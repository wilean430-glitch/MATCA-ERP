import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Circle, CircleMarker, Tooltip, useMap } from 'react-leaflet';
import { LocateFixed } from 'lucide-react';
import { readLocalFix, type LocalFix } from './mapModel';
type Status = 'idle' | 'locating' | 'active' | 'paused' | 'denied' | 'unavailable' | 'timeout';
// Local display only. No imports from tracking, Supabase, storage or sync.
export function CommercialMapLocation() {
    const map = useMap(), [fix, setFix] = useState<LocalFix | null>(null), [status, setStatus] = useState<Status>('idle');
    const [following, setFollowing] = useState(false), [now, setNow] = useState(Date.now());
    const fixRef = useRef<LocalFix | null>(null), watch = useRef<number | null>(null), alive = useRef(false), enabled = useRef(false);
    const follow = useRef(false), centerNext = useRef(false), programmatic = useRef(false), generation = useRef(0), browsed = useRef(false);
    const renderer = useMemo(() => L.canvas({ padding: .2 }), []);
    const clear = useCallback(() => { generation.current++; if (watch.current !== null) {
        navigator.geolocation?.clearWatch(watch.current);
        watch.current = null;
    } }, []);
    const move = useCallback((p: LocalFix, explicit = false) => {
        if (!follow.current)
            return;
        const point = L.latLng(p.latitude, p.longitude);
        if (explicit || !map.getBounds().pad(-.3).contains(point)) {
            programmatic.current = true;
            try {
                map.stop();
                if (explicit)
                    map.setView(point, Math.max(map.getZoom(), 16), { animate: false });
                else
                    map.panTo(point, { animate: false });
            }
            finally {
                programmatic.current = false;
            }
        }
    }, [map]);
    const start = useCallback((explicit = false) => {
        if (!alive.current || document.visibilityState === 'hidden')
            return;
        if (!navigator.geolocation || !window.isSecureContext) {
            setStatus('unavailable');
            return;
        }
        enabled.current = true;
        if (explicit) {
            follow.current = true;
            setFollowing(true);
            centerNext.current = true;
        }
        if (watch.current !== null) {
            if (explicit && fixRef.current && Date.now() - fixRef.current.timestamp < 30000) {
                move(fixRef.current, true);
                centerNext.current = false;
            }
            return;
        }
        setStatus('locating');
        const token = ++generation.current;
        const id = navigator.geolocation.watchPosition(position => {
            if (!alive.current || token !== generation.current || document.visibilityState === 'hidden')
                return;
            const next = readLocalFix(position);
            if (!next) {
                clear();
                setStatus('unavailable');
                return;
            }
            const previous = fixRef.current;
            if (previous && next.timestamp < previous.timestamp)
                return;
            const fresh = Date.now() - next.timestamp < 30000;
            // Ignore sub-metre stationary noise; only the local layer renders on GPS ticks.
            if (!previous || L.latLng(previous.latitude, previous.longitude).distanceTo([next.latitude, next.longitude]) >= 1
                || Math.abs(previous.accuracy - next.accuracy) >= 1 || next.timestamp - previous.timestamp >= 5000) {
                fixRef.current = next;
                setFix(next);
            }
            setNow(Date.now());
            setStatus('active');
            if (fresh) {
                move(next, centerNext.current);
                centerNext.current = false;
            }
        }, error => {
            if (!alive.current || token !== generation.current)
                return;
            if (error.code === 1) {
                enabled.current = false;
                clear();
                setStatus('denied');
                follow.current = false;
                setFollowing(false);
            }
            else {
                clear();
                setStatus(error.code === 3 ? 'timeout' : 'unavailable');
            }
        }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
        if (token === generation.current)
            watch.current = id;
        else
            navigator.geolocation.clearWatch(id);
    }, [clear, move]);
    useEffect(() => {
        alive.current = true;
        let permission: PermissionStatus | undefined, cancelled = false;
        const browse = () => { if (programmatic.current)
            return; browsed.current = true; follow.current = false; centerNext.current = false; setFollowing(false); };
        const visible = () => { if (document.visibilityState === 'hidden') {
            clear();
            setStatus(s => enabled.current ? 'paused' : s);
        }
        else if (enabled.current)
            start(false); };
        const allowed = () => {
            if (!alive.current)
                return;
            if (permission?.state === 'granted') {
                if (!enabled.current && !browsed.current) {
                    follow.current = true;
                    setFollowing(true);
                    centerNext.current = true;
                }
                start(false);
            }
            else if (permission?.state === 'denied') {
                enabled.current = false;
                clear();
                follow.current = false;
                setFollowing(false);
                setStatus('denied');
            }
        };
        map.on('dragstart zoomstart commercial-map-browse', browse);
        document.addEventListener('visibilitychange', visible);
        if (navigator.permissions?.query)
            void navigator.permissions.query({ name: 'geolocation' }).then(value => { if (cancelled || !alive.current)
                return; permission = value; permission.addEventListener('change', allowed); allowed(); }).catch(() => { });
        const timer = window.setInterval(() => { if (document.visibilityState === 'visible' && fixRef.current)
            setNow(Date.now()); }, 10000);
        return () => {
            cancelled = true;
            alive.current = false;
            enabled.current = false;
            clear();
            window.clearInterval(timer);
            permission?.removeEventListener('change', allowed);
            map.off('dragstart zoomstart commercial-map-browse', browse);
            document.removeEventListener('visibilitychange', visible);
        };
    }, [map, clear, start]);
    const stale = Boolean(fix && (now - fix.timestamp >= 30000 || status !== 'active'));
    const labels: Record<Status, string> = { idle: 'Pulsa para ver dónde estás', locating: 'Buscando tu ubicación…', active: fix ? (stale ? 'Última ubicación conocida' : `Ubicación activa · precisión aprox. ±${Math.round(fix.accuracy)} m`) : 'Buscando tu ubicación…', paused: 'Ubicación pausada · última posición', denied: 'Permiso denegado. Habilita la ubicación de MATCA en el navegador.', unavailable: 'No se pudo obtener tu ubicación. Puedes volver a intentar.', timeout: 'El GPS tardó en responder. Puedes volver a intentar.' };
    return <>
  <div className="commercial-map-gps-control" onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
   <button type="button" onClick={() => start(true)} aria-pressed={following} aria-label="Mi ubicación" disabled={status === 'locating'}><LocateFixed size={18}/>Mi ubicación</button>
  </div>
  <div className="commercial-map-gps-status" role="status">{labels[status]}</div>
  {fix && <>
   <Circle center={[fix.latitude, fix.longitude]} radius={fix.accuracy} renderer={renderer} interactive={false} pathOptions={{ color: stale ? '#64748b' : '#2563eb', weight: 1, fillColor: '#3b82f6', fillOpacity: stale ? 0.04 : 0.1 }}/>
   <CircleMarker center={[fix.latitude, fix.longitude]} radius={8} renderer={renderer} pathOptions={{ color: '#fff', weight: 3, fillColor: stale ? '#64748b' : '#2563eb', fillOpacity: 1 }}>
    <Tooltip direction="top" permanent>{stale ? 'Última ubicación' : 'Tú estás aquí'}</Tooltip>
   </CircleMarker>
  </>}
 </>;
}
