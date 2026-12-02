import { memo, useMemo } from 'react';
import L from 'leaflet';
import { Marker, Popup } from 'react-leaflet';
import type { CommercialMapStore } from '@/domain/stores/storeDuplicateDetection';
import type { StoreKind } from './mapModel';
const icons = new Map<string, L.DivIcon>();
const colors = { own: '#2563eb', matca: '#16a34a', partner: '#f97316', missingGps: '#64748b' };
const labels = { own: 'P', matca: 'M', partner: 'S', missingGps: 'G' };
export function storeIcon(kind: StoreKind, selected: boolean) {
    const key = kind + ':' + selected;
    if (!icons.has(key)) {
        const size = selected ? 38 : 30;
        icons.set(key, L.divIcon({ className: 'commercial-store-marker', iconSize: [size, size], iconAnchor: [size / 2, size], popupAnchor: [0, -size],
            html: `<div class="commercial-store-pin${selected ? ' selected' : ''}" style="--pin-color:${colors[kind]}"><span>${labels[kind]}</span></div>` }));
    }
    return icons.get(key)!;
}
const StoreMarker = memo(function StoreMarker({ store, selected, kind, onSelect }: {
    store: CommercialMapStore;
    selected: boolean;
    kind: StoreKind;
    onSelect: (id: string) => void;
}) {
    const events = useMemo(() => ({ click: () => onSelect(store.store_id) }), [onSelect, store.store_id]);
    const position = useMemo(() => [store.latitude!, store.longitude!] as [
        number,
        number
    ], [store.latitude, store.longitude]);
    return <Marker title={store.store_name} position={position} icon={storeIcon(kind, selected)} eventHandlers={events}/>;
});
export const CommercialStoreMarkers = memo(function CommercialStoreMarkers({ stores, selectedId, onSelect }: {
    stores: CommercialMapStore[];
    selectedId: string | null;
    onSelect: (id: string) => void;
}) {
    return <>{stores.map(store => <StoreMarker key={store.store_id} store={store} selected={selectedId === store.store_id} kind={store.is_own_store ? 'own' : store.owner_operator_code === 'MATCA' || store.owner_operator_type === 'OWNER' ? 'matca' : 'partner'} onSelect={onSelect}/>)}</>;
});
export function CommercialStorePopup({ store }: {
    store: CommercialMapStore;
}) {
    return <Popup position={[store.latitude!, store.longitude!]} autoPan={false}><strong>{store.store_name}</strong><br />{store.owner_operator_name}<br />{store.is_own_store ? 'Tienda propia' : store.owner_operator_code === 'MATCA' || store.owner_operator_type === 'OWNER' ? 'Tienda MATCA' : 'Tienda de Socio'}</Popup>;
}
