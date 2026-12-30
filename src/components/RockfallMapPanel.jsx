import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    MapContainer,
    TileLayer,
    Marker,
    Popup,
    Polyline,
    Polygon,
    Circle,
    CircleMarker,
    Tooltip as LeafletTooltip,
    useMap,
    useMapEvents
} from 'react-leaflet';
import L from 'leaflet';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip as RechartsTooltip,
    ResponsiveContainer,
    Legend
} from 'recharts';
import api from '../services/api';
import wsService from '../services/websocket';
import { useTheme } from '../hooks/useTheme';
import {
    Cpu,
    Battery,
    Signal,
    AlertTriangle,
    Activity,
    Clock,
    ChevronRight,
    ChevronUp,
    ChevronDown,
    Wifi,
    ShieldCheck,
    Zap,
    Radio,
    Compass,
    Box,
    Map as MapIcon,
    Pentagon,
    X,
    CheckSquare,
    Square,
    ExternalLink,
    RotateCcw,
    Trash2,
    List,
    Bell,
    CloudRain,
    Thermometer,
    Wind,
    Droplets,
    ZoomIn,
    ZoomOut,
    Crosshair,
    LocateFixed,
    Ruler,
    Maximize2,
    Minimize2,
    Undo2,
    BarChart3,
    CircleDot,
    Flame,
    Tag,
    Download,
    Check,
    Rotate3d,
    ShieldAlert,
    GitBranch,
    TrendingDown
} from 'lucide-react';
import {
    hasValue,
    battPctValue,
    csqPct as formatCsqPct,
    extractPacketFields
} from '../utils/telemetryFields';
import { DashboardSkeleton } from '../components/Skeleton';
import FreeMapLayerControl from '../components/FreeMapLayerControl';
import MapAsset3DOverlay from '../components/MapAsset3DOverlay';
import MapAnalyticsPanel from '../components/MapAnalyticsPanel';
import RainAnimationOverlay, { getRainProfile } from '../components/RainAnimationOverlay';
import { BARRIER_STYLES } from '../constants/barrierStyles';
import {
    FREE_TILE_LAYERS,
    WEATHER_OVERLAY_URLS,
    getDefaultFreeTile,
    createDeviceMarkerIcon,
    MapBoundsFitter,
    MapResizer
} from '../utils/mapUtils';

const weatherLabel = (code) => {
    if (code === 0) return 'Clear';
    if (code <= 3) return 'Cloudy';
    if (code >= 45 && code <= 48) return 'Fog';
    if (code >= 51 && code <= 57) return 'Drizzle';
    if (code >= 61 && code <= 67) return 'Rain';
    if (code >= 71 && code <= 77) return 'Snow';
    if (code >= 80 && code <= 82) return 'Showers';
    if (code >= 95) return 'Storm';
    return 'Weather';
};

const statusColors = { ONLINE: '#22c55e', OFFLINE: '#64748b', ALERT: '#ef4444', MAINTENANCE: '#f59e0b' };
const statusText = { ONLINE: 'text-success', OFFLINE: 'text-text-muted', ALERT: 'text-danger', MAINTENANCE: 'text-warning' };
const csqPct = formatCsqPct;
const battPct = battPctValue;

const timeAgo = (ts) => {
    if (!ts) return 'Never';
    const diff = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
    if (Number.isNaN(diff) || diff < 0) return 'Just now';
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
};

const pointInPolygon = (lat, lng, polygon) => {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].lat;
        const yi = polygon[i].lng;
        const xj = polygon[j].lat;
        const yj = polygon[j].lng;
        const intersect = ((yi > lng) !== (yj > lng)) &&
            (lat < ((xj - xi) * (lng - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
};

const createGatewayMarkerIcon = (selected = false) => {
    const size = selected ? 38 : 32;
    return L.divIcon({
        className: 'custom-gateway-marker',
        html: `<div style="
            width:${size}px;height:${size}px;border-radius:10px;
            background:#0891b2;border:${selected ? '3px solid #fff' : '2px solid #e0f2fe'};
            display:flex;align-items:center;justify-content:center;
            box-shadow:0 4px 12px rgba(8,145,178,0.55);color:#fff;font-size:10px;font-weight:800;
            font-family:ui-monospace,monospace;">GW</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
    });
};

function PolygonDrawHandler({ enabled, onAddVertex }) {
    useMapEvents({
        click(e) {
            if (!enabled) return;
            onAddVertex({ lat: e.latlng.lat, lng: e.latlng.lng });
        }
    });
    return null;
}

const haversineMeters = (a, b) => {
    const R = 6371000;
    const toRad = (d) => d * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
};

const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(1)} m`);

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const bearingToDir = (deg) => COMPASS_DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

const offsetLatLngMeters = (lat, lng, northM, eastM) => {
    const R = 6371000;
    const dLat = (northM / R) * (180 / Math.PI);
    const dLng = (eastM / (R * Math.cos((lat * Math.PI) / 180))) * (180 / Math.PI);
    return [lat + dLat, lng + dLng];
};

const getTiltMag = (d) => {
    const hasR = hasValue(d?.roll_deg);
    const hasP = hasValue(d?.pitch_deg);
    if (!hasR && !hasP) return null;
    return Math.hypot(hasR ? Number(d.roll_deg) : 0, hasP ? Number(d.pitch_deg) : 0);
};

const csvCell = (val) => {
    if (val === null || val === undefined) return '';
    const s = String(val);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const exportDevicesCsv = (list, filename = 'rockfall_map_devices.csv') => {
    const headers = [
        'id', 'name', 'device_type', 'communication_type', 'status',
        'lat', 'lng', 'battery_pct', 'battery_mv', 'csq', 'rssi_dbm', 'snr_db',
        'peak_g', 'roll_deg', 'pitch_deg', 'dropped_packets', 'gateway_id', 'last_seen'
    ];
    const rows = list.map((d) => [
        d._id || d.id,
        d.name,
        d.device_type || d.deviceType || 'SENSOR',
        d.communication_type,
        d.status,
        d.lat,
        d.lng,
        battPctValue(d.battery, d.battery_mv),
        d.battery_mv,
        d.csq,
        d.rssi,
        d.snr,
        d.lastEvent?.peak_g,
        d.roll_deg,
        d.pitch_deg,
        d.dropped_packets,
        d.gateway_id || d.parent_gateway_id,
        d.lastSeen
    ].map(csvCell).join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

function MapToolsBridge({ mapRef, measureMode, onAddMeasurePt, onCursorMove }) {
    const map = useMap();
    useEffect(() => {
        mapRef.current = map;
        return () => { mapRef.current = null; };
    }, [map, mapRef]);

    useMapEvents({
        mousemove(e) {
            onCursorMove?.({ lat: e.latlng.lat, lng: e.latlng.lng });
        },
        click(e) {
            if (measureMode) {
                onAddMeasurePt?.({ lat: e.latlng.lat, lng: e.latlng.lng });
            }
        }
    });
    return null;
}

export default function RockfallMapPanel({
    scopeType = 'global',          // 'global' | 'org' | 'asset' | 'location' | 'project'
    scopeOrgId = '',
    scopeAssetId = '',
    scopeLocationId = '',
    scopeProjectId = '',
    scopeLabel = '',
    height = 'calc(100vh - 76px)',
    minHeight = '580px',
    showLocationFilter = true,
    showAssetFilter = true
}) {
    const [devices, setDevices] = useState([]);
    const [locations, setLocations] = useState([]);
    const [assets, setAssets] = useState([]);
    const [alerts, setAlerts] = useState([]);
    const [selected, setSelected] = useState(null);
    const [wsConnected, setWsConnected] = useState(false);
    const [loading, setLoading] = useState(true);
    const [activeLayerId, setActiveLayerId] = useState('auto');

    // Inside-map filters & 3D Map Angle / 360° Rotation state
    const [selectedLocationId, setSelectedLocationId] = useState(scopeLocationId ? String(scopeLocationId) : '');
    const [selectedAssetId, setSelectedAssetId] = useState(scopeAssetId ? String(scopeAssetId) : '');

    // Keep internal filter synced if route param changes (e.g. /assets/2 -> /assets/3)
    useEffect(() => {
        if (scopeLocationId) setSelectedLocationId(String(scopeLocationId));
        else if (scopeType === 'global' || scopeType === 'project') setSelectedLocationId('');
    }, [scopeLocationId, scopeType]);

    useEffect(() => {
        if (scopeAssetId) setSelectedAssetId(String(scopeAssetId));
        else if (scopeType === 'global' || scopeType === 'project' || scopeType === 'location') setSelectedAssetId('');
    }, [scopeAssetId, scopeType]);
    const [show3DMode, setShow3DMode] = useState(true);
    const [mapPitch, setMapPitch] = useState(0); // 0° flat 2D .. 68° tilted 3D
    const [mapBearing, setMapBearing] = useState(0); // 0° .. 360° compass rotation
    const [orbitMode, setOrbitMode] = useState(false); // left-drag tilts & rotates 360°
    const [elevationScale, setElevationScale] = useState(1.3);
    const [show3DPanel, setShow3DPanel] = useState(false);
    const [isDragging3D, setIsDragging3D] = useState(false);
    const drag3DRef = useRef(null);

    // Map overlays (Weather / Rainfall Radar, 3D Hillshade, Labels)
    const [overlays, setOverlays] = useState({ rain: false, hillshade: false, labels: false });
    const [rainTileUrl, setRainTileUrl] = useState('');
    const [rainTime, setRainTime] = useState(null);
    const [rainOpacity, setRainOpacity] = useState(0.65);
    const [weatherInfo, setWeatherInfo] = useState(null);
    const [rainZones, setRainZones] = useState([]); // Geo-locked coordinates where actual rain is occurring

    // Floating side panel inside map: null | 'inspect' | 'devices' | 'alerts'
    const [panelTab, setPanelTab] = useState(null);

    // Polygon multi-device selection & footer comparison drawer
    const [polygonMode, setPolygonMode] = useState(false);
    const [polygonPoints, setPolygonPoints] = useState([]);
    const [selectedDeviceIds, setSelectedDeviceIds] = useState([]);
    const [drawerExpanded, setDrawerExpanded] = useState(true);
    const [drawerMetric, setDrawerMetric] = useState('peak_g');

    // Rockfall Monitoring Map Tools state
    const mapRef = useRef(null);
    const rootRef = useRef(null);
    const [measureMode, setMeasureMode] = useState(false); // Slope runout / drop distance ruler
    const [measurePoints, setMeasurePoints] = useState([]);
    const [showHazardZones, setShowHazardZones] = useState(false); // Barrier deflection & impact buffers
    const [showTiltVectors, setShowTiltVectors] = useState(false); // Live roll/pitch displacement arrows
    const [showTrajectory, setShowTrajectory] = useState(false); // Multi-sensor rockfall descent path
    const [showRangeRings, setShowRangeRings] = useState(false); // LoRaWAN gateway RF coverage
    const [showHeatmap, setShowHeatmap] = useState(false); // Risk / impact intensity heatmap
    const [showLabels, setShowLabels] = useState(false); // Sensor name + Peak G labels
    const [cursorCoords, setCursorCoords] = useState(null);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [deviceSearch, setDeviceSearch] = useState('');
    const [deviceFilter, setDeviceFilter] = useState('ALL');
    const [alertBusyId, setAlertBusyId] = useState(null);

    // Live Map Analytics state (fetched on demand when Analytics tab is open)
    const [analyticsWindow, setAnalyticsWindow] = useState('24h');
    const [analyticsData, setAnalyticsData] = useState(null);
    const [packetStats, setPacketStats] = useState(null);
    const [analyticsLoading, setAnalyticsLoading] = useState(false);

    const { resolvedTheme } = useTheme();
    const navigate = useNavigate();
    const isDark = resolvedTheme === 'dark';

    const activeTileLayer = useMemo(() => {
        if (activeLayerId === 'auto') return getDefaultFreeTile(isDark);
        return FREE_TILE_LAYERS[activeLayerId] || getDefaultFreeTile(isDark);
    }, [activeLayerId, isDark]);

    const fetchAll = useCallback(async () => {
        const [devRes, locRes, assetRes, alertRes] = await Promise.allSettled([
            api.devices.getAll(),
            api.locations.getAll(),
            api.assets.getInventory(),
            api.alerts.getLogs({ limit: '20' })
        ]);

        if (devRes.status === 'fulfilled') {
            const list = (devRes.value?.devices || []).map(dev => ({
                ...dev,
                _id: dev._id || dev.id,
                id: dev.id || dev._id
            }));
            setDevices(list);
            setSelected(prev => {
                if (!prev) return null;
                const prevId = prev._id || prev.id;
                return list.find(item => (item._id || item.id) === prevId) || null;
            });
        }
        if (locRes.status === 'fulfilled') {
            setLocations((locRes.value?.locations || []).map(l => ({ ...l, id: l.id || l._id })));
        }
        if (assetRes.status === 'fulfilled') {
            setAssets((assetRes.value?.assets || []).map(a => ({ ...a, id: a.id || a._id })));
        }
        if (alertRes.status === 'fulfilled') {
            setAlerts(alertRes.value?.alerts || []);
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchAll();
        const pollInterval = setInterval(fetchAll, 15000);

        wsService.connect('/ws/dashboard');
        const unsubStatus = wsService.on('ws_status', (s) => setWsConnected(Boolean(s.connected)));
        const unsub = wsService.on('device_update', (msg) => {
            const raw = msg.data || {};
            const parsed = extractPacketFields(raw);
            const liveTs = parsed.timestamp || msg.timestamp || new Date().toISOString();
            setDevices(prev => prev.map(dev => {
                const devId = dev._id || dev.id;
                return devId === msg.deviceId ? {
                    ...dev,
                    status: dev.status === 'ALERT' ? 'ALERT' : 'ONLINE',
                    ...(hasValue(parsed.battery) ? { battery: parsed.battery } : {}),
                    ...(hasValue(parsed.battery_mv) ? { battery_mv: parsed.battery_mv } : {}),
                    ...(hasValue(parsed.csq) ? { csq: parsed.csq } : {}),
                    ...(hasValue(parsed.rssi) ? { rssi: parsed.rssi } : {}),
                    ...(hasValue(parsed.snr) ? { snr: parsed.snr } : {}),
                    ...(hasValue(parsed.roll_deg) ? { roll_deg: parsed.roll_deg } : {}),
                    ...(hasValue(parsed.pitch_deg) ? { pitch_deg: parsed.pitch_deg } : {}),
                    ...(hasValue(parsed.dropped_packets) ? { dropped_packets: parsed.dropped_packets } : {}),
                    ...(hasValue(parsed.packet_type) ? { lastPacketType: parsed.packet_type } : {}),
                    ...(hasValue(parsed.sequence) ? { lastSequence: parsed.sequence } : {}),
                    ...(hasValue(parsed.gateway_id) ? { gateway_id: parsed.gateway_id } : {}),
                    lastSeen: liveTs,
                    lastEvent: {
                        ...(dev.lastEvent || {}),
                        ...parsed,
                        type: parsed.packet_type || parsed.event_type || dev.lastEvent?.type,
                        timestamp: liveTs
                    }
                } : dev;
            }));
        });

        return () => {
            clearInterval(pollInterval);
            unsubStatus();
            unsub();
            wsService.disconnect();
        };
    }, [fetchAll]);

    const projectLocationIds = useMemo(() => {
        if (!scopeProjectId) return null;
        return new Set(
            locations
                .filter(l => String(l.project_id || l.projectId || '') === String(scopeProjectId))
                .map(l => String(l.id || l._id))
        );
    }, [locations, scopeProjectId]);

    const scopedLocationOptions = useMemo(() => {
        if (scopeProjectId) return locations.filter(l => projectLocationIds?.has(String(l.id || l._id)));
        if (scopeOrgId) return locations.filter(l => String(l.org_id || l.organizationId || '') === String(scopeOrgId));
        return locations;
    }, [locations, scopeProjectId, scopeOrgId, projectLocationIds]);

    const scopedAssetsBase = useMemo(() => {
        if (scopeAssetId) {
            return assets.filter(a => String(a.id || a._id) === String(scopeAssetId));
        }
        if (scopeLocationId) {
            return assets.filter(a => String(a.location_id || a.locationId || '') === String(scopeLocationId));
        }
        if (scopeProjectId) {
            return assets.filter(a => {
                const aProj = String(a.project_id || a.projectId || '');
                const aLoc = String(a.location_id || a.locationId || '');
                return aProj === String(scopeProjectId) || (projectLocationIds && projectLocationIds.has(aLoc));
            });
        }
        if (scopeOrgId) {
            return assets.filter(a => String(a.org_id || a.organizationId || '') === String(scopeOrgId));
        }
        return assets;
    }, [assets, scopeAssetId, scopeLocationId, scopeProjectId, scopeOrgId, projectLocationIds]);

    const filteredAssetOptions = useMemo(() => {
        if (scopeAssetId) return scopedAssetsBase;
        if (!selectedLocationId) return scopedAssetsBase;
        return scopedAssetsBase.filter(a => String(a.location_id || a.locationId || '') === String(selectedLocationId));
    }, [scopedAssetsBase, selectedLocationId, scopeAssetId]);

    const visibleAssets = useMemo(() => {
        if (scopeAssetId) return scopedAssetsBase;
        if (selectedAssetId) return scopedAssetsBase.filter(a => String(a.id || a._id) === String(selectedAssetId));
        return filteredAssetOptions;
    }, [scopedAssetsBase, filteredAssetOptions, selectedAssetId, scopeAssetId]);

    const visibleAssetIdsSet = useMemo(
        () => new Set(visibleAssets.map(a => String(a.id || a._id))),
        [visibleAssets]
    );

    const visibleAssetDeviceIdsSet = useMemo(() => {
        const s = new Set();
        visibleAssets.forEach(a => {
            (a.devices || []).forEach(dv => {
                const idVal = typeof dv === 'object' ? (dv.id || dv._id) : dv;
                if (idVal != null) s.add(String(idVal));
            });
        });
        return s;
    }, [visibleAssets]);

    const visibleDevices = useMemo(() => {
        const effectiveAssetId = scopeAssetId ? String(scopeAssetId) : selectedAssetId;
        const effectiveLocId = scopeLocationId ? String(scopeLocationId) : selectedLocationId;

        const isGwFn = (d) => String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
        const matchSensorToScope = (d) => {
            if (isGwFn(d)) return false;
            const dId = String(d._id || d.id);
            const devLoc = String(d.locationId || d.location_id || '');
            const devAsset = String(d.assetId || d.asset_id || '');
            const devProj = String(d.projectId || d.project_id || '');

            if (effectiveAssetId) {
                return devAsset === String(effectiveAssetId) || visibleAssetDeviceIdsSet.has(dId);
            }
            if (effectiveLocId) {
                return devLoc === String(effectiveLocId) || visibleAssetIdsSet.has(devAsset) || visibleAssetDeviceIdsSet.has(dId);
            }
            if (scopeProjectId) {
                return (
                    devProj === String(scopeProjectId) ||
                    (projectLocationIds && projectLocationIds.has(devLoc)) ||
                    visibleAssetIdsSet.has(devAsset) ||
                    visibleAssetDeviceIdsSet.has(dId)
                );
            }
            if (scopeOrgId) {
                const devOrg = String(d.org_id || d.organizationId || '');
                return devOrg === String(scopeOrgId) || visibleAssetIdsSet.has(devAsset) || visibleAssetDeviceIdsSet.has(dId);
            }
            return true;
        };

        const scopedSensors = devices.filter(matchSensorToScope);
        const linkedGwRefs = new Set();
        scopedSensors.forEach(s => {
            if (s.parent_gateway_id) linkedGwRefs.add(String(s.parent_gateway_id).toLowerCase());
            if (s.gateway_id) linkedGwRefs.add(String(s.gateway_id).toLowerCase());
        });

        return devices.filter(d => {
            if (!isGwFn(d)) return matchSensorToScope(d);
            // Gateway inclusion
            if (!effectiveAssetId && !effectiveLocId && !scopeProjectId && !scopeOrgId) return true;
            const devLoc = String(d.locationId || d.location_id || '');
            const devProj = String(d.projectId || d.project_id || '');
            const devOrg = String(d.org_id || d.organizationId || '');
            const gwKeys = [String(d.id).toLowerCase(), String(d.gateway_id || '').toLowerCase(), String(d.dev_eui || '').toLowerCase()].filter(Boolean);
            const linkedToVisible = gwKeys.some(k => linkedGwRefs.has(k));
            if (effectiveAssetId) return linkedToVisible;
            if (effectiveLocId) return devLoc === String(effectiveLocId) || linkedToVisible;
            if (scopeProjectId) return devProj === String(scopeProjectId) || (projectLocationIds && projectLocationIds.has(devLoc)) || linkedToVisible;
            if (scopeOrgId) return devOrg === String(scopeOrgId) || linkedToVisible;
            return true;
        });
    }, [devices, scopeAssetId, scopeLocationId, scopeProjectId, scopeOrgId, selectedLocationId, selectedAssetId, visibleAssetIdsSet, visibleAssetDeviceIdsSet, projectLocationIds]);

    const visibleAlerts = useMemo(() => {
        if (scopeType === 'global' && !selectedLocationId && !selectedAssetId) return alerts;
        const devIdSet = new Set(visibleDevices.map(d => String(d._id || d.id)));
        return alerts.filter(a => devIdSet.has(String(a.device_id || a.deviceId || '')));
    }, [alerts, visibleDevices, scopeType, selectedLocationId, selectedAssetId]);

    const mappedDevices = useMemo(
        () => visibleDevices.filter(d => hasValue(d.lat) && hasValue(d.lng) && !Number.isNaN(Number(d.lat)) && !Number.isNaN(Number(d.lng))),
        [visibleDevices]
    );

    const visibleGateways = useMemo(
        () => mappedDevices.filter(d => String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY'),
        [mappedDevices]
    );

    const gatewayLinks = useMemo(() => {
        const gwByKey = new Map();
        visibleGateways.forEach(gw => {
            [gw.id, gw.gateway_id, gw.dev_eui].filter(Boolean).forEach(k => gwByKey.set(String(k).toLowerCase(), gw));
        });
        const links = [];
        mappedDevices.forEach(d => {
            if (String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY') return;
            const ref = d.parent_gateway_id || d.gateway_id;
            if (!ref) return;
            const gw = gwByKey.get(String(ref).toLowerCase());
            if (!gw) return;
            links.push({
                key: `${d.id}->${gw.id}`,
                from: [Number(d.lat), Number(d.lng)],
                to: [Number(gw.lat), Number(gw.lng)],
                rssi: d.rssi
            });
        });
        return links;
    }, [mappedDevices, visibleGateways]);

    const boundsPoints = useMemo(() => {
        const pts = mappedDevices.map(d => ({ lat: Number(d.lat), lng: Number(d.lng) }));
        visibleAssets.forEach(a => {
            (a.coordinates || []).forEach(c => {
                if (c && hasValue(c.lat ?? c.latitude) && hasValue(c.lng ?? c.longitude)) {
                    pts.push({ lat: Number(c.lat ?? c.latitude), lng: Number(c.lng ?? c.longitude) });
                }
            });
        });
        return pts;
    }, [mappedDevices, visibleAssets]);

    const center = useMemo(() => {
        if (boundsPoints.length > 0) {
            return [
                boundsPoints.reduce((s, p) => s + p.lat, 0) / boundsPoints.length,
                boundsPoints.reduce((s, p) => s + p.lng, 0) / boundsPoints.length
            ];
        }
        return [22.5726, 88.3639];
    }, [boundsPoints]);

    const handleToggleOverlay = useCallback((key) => {
        setOverlays(prev => ({ ...prev, [key]: !prev[key] }));
    }, []);

    // Unique ~4.5km grid sample points covering map center + all visible devices/assets
    const weatherSamplePoints = useMemo(() => {
        const seen = new Set();
        const pts = [];
        const addPt = (lat, lng, label) => {
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
            if (seen.has(key) || pts.length >= 20) return;
            seen.add(key);
            pts.push({ key, lat, lng, label });
        };
        if (center && center.length === 2) addPt(Number(center[0]), Number(center[1]), 'Site Center');
        mappedDevices.forEach(d => addPt(Number(d.lat), Number(d.lng), d.name || d.id));
        visibleAssets.forEach(a => {
            const c = a.coordinates?.[0];
            if (c) addPt(Number(c.lat ?? c.latitude), Number(c.lng ?? c.longitude), a.name || a.id);
        });
        return pts;
    }, [center[0].toFixed(2), center[1].toFixed(2), mappedDevices.length, visibleAssets.length]);

    const weatherSampleKey = useMemo(
        () => weatherSamplePoints.map(p => p.key).join('|'),
        [weatherSamplePoints]
    );

    // Fetch live RainViewer precipitation radar tiles (free, no API key) when radar layer ON or active rain detected
    useEffect(() => {
        if (!overlays.rain && rainZones.length === 0) return;
        let cancelled = false;
        const loadRadar = () => {
            fetch(WEATHER_OVERLAY_URLS.rainviewerApi)
                .then(r => r.json())
                .then(data => {
                    if (cancelled) return;
                    const past = data?.radar?.past || [];
                    const latest = past[past.length - 1];
                    if (latest?.path && data?.host) {
                        setRainTileUrl(`${data.host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`);
                        setRainTime(latest.time ? new Date(latest.time * 1000) : null);
                    }
                })
                .catch(() => {});
        };
        loadRadar();
        const timer = setInterval(loadRadar, 5 * 60 * 1000);
        return () => { cancelled = true; clearInterval(timer); };
    }, [overlays.rain, rainZones.length]);

    // Batch-fetch live Open-Meteo weather across ALL unique map locations (free, no API key)
    useEffect(() => {
        if (weatherSamplePoints.length === 0) return;
        let cancelled = false;
        const loadWeather = () => {
            const lats = weatherSamplePoints.map(p => p.lat.toFixed(4)).join(',');
            const lngs = weatherSamplePoints.map(p => p.lng.toFixed(4)).join(',');
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lngs}&current=temperature_2m,relative_humidity_2m,precipitation,rain,wind_speed_10m,weather_code`;
            fetch(url)
                .then(r => r.json())
                .then(payload => {
                    if (cancelled) return;
                    const rows = Array.isArray(payload) ? payload : [payload];
                    if (rows[0]?.current) setWeatherInfo(rows[0].current);
                    const active = [];
                    rows.forEach((row, idx) => {
                        const cur = row?.current;
                        const pt = weatherSamplePoints[idx];
                        if (!cur || !pt) return;
                        const rainMm = Number(cur.rain ?? cur.precipitation ?? 0);
                        const prof = getRainProfile(rainMm, cur.weather_code);
                        if (prof.dropCount > 0) {
                            active.push({
                                key: pt.key,
                                lat: pt.lat,
                                lng: pt.lng,
                                label: pt.label,
                                rainMmH: rainMm,
                                weatherCode: cur.weather_code,
                                windSpeedKmh: cur.wind_speed_10m ?? 8
                            });
                        }
                    });
                    setRainZones(active);
                })
                .catch(() => {});
        };
        loadWeather();
        const timer = setInterval(loadWeather, 5 * 60 * 1000);
        return () => { cancelled = true; clearInterval(timer); };
    }, [weatherSampleKey]);

    const selectedDevicesList = useMemo(() => {
        const set = new Set(selectedDeviceIds);
        return devices.filter(d => set.has(d._id || d.id));
    }, [devices, selectedDeviceIds]);

    const fetchAnalytics = useCallback(async (win = analyticsWindow) => {
        setAnalyticsLoading(true);
        const [sumRes, pktRes] = await Promise.allSettled([
            api.analytics.getSummary(win),
            api.packets.getStats()
        ]);
        if (sumRes.status === 'fulfilled' && sumRes.value?.success !== false) {
            setAnalyticsData(sumRes.value);
        }
        if (pktRes.status === 'fulfilled' && pktRes.value?.summary) {
            setPacketStats(pktRes.value.summary);
        }
        setAnalyticsLoading(false);
    }, [analyticsWindow]);

    useEffect(() => {
        if (panelTab !== 'analytics') return;
        fetchAnalytics(analyticsWindow);
        const t = setInterval(() => fetchAnalytics(analyticsWindow), 30000);
        return () => clearInterval(t);
    }, [panelTab, analyticsWindow, fetchAnalytics]);

    const handleStagePointerDown = (e) => {
        const wantsOrbit = orbitMode || e.button === 2 || e.shiftKey;
        if (!wantsOrbit) return;
        e.preventDefault();
        e.stopPropagation();
        setIsDragging3D(true);
        drag3DRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startPitch: mapPitch,
            startBearing: mapBearing
        };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };

    const handleStagePointerMove = (e) => {
        const st = drag3DRef.current;
        if (!st || st.pointerId !== e.pointerId) return;
        e.preventDefault();
        const dx = e.clientX - st.startX;
        const dy = e.clientY - st.startY;
        const nextBearing = ((st.startBearing - dx * 0.45) % 360 + 360) % 360;
        const nextPitch = Math.max(0, Math.min(68, st.startPitch - dy * 0.28));
        setMapBearing(nextBearing);
        setMapPitch(nextPitch);
        if (nextPitch > 8 && !show3DMode) setShow3DMode(true);
    };

    const handleStagePointerUp = (e) => {
        const st = drag3DRef.current;
        if (!st || st.pointerId !== e.pointerId) return;
        drag3DRef.current = null;
        setIsDragging3D(false);
        e.currentTarget.releasePointerCapture?.(e.pointerId);
    };

    const toggle3DMap = () => {
        if (!show3DMode || mapPitch === 0) {
            setShow3DMode(true);
            setMapPitch(48);
            setActiveLayerId((prev) => (prev === 'auto' || prev === 'esriDark' || prev === 'osm' ? 'esriSatellite' : prev));
            setOverlays(prev => ({ ...prev, hillshade: true, labels: true }));
        } else {
            setShow3DMode(false);
            setOrbitMode(false);
            setMapPitch(0);
            setMapBearing(0);
            setOverlays(prev => ({ ...prev, hillshade: false }));
        }
    };

    const rainProfile = useMemo(
        () => getRainProfile(weatherInfo?.rain ?? weatherInfo?.precipitation ?? 0, weatherInfo?.weather_code),
        [weatherInfo]
    );

    const drawerChartData = useMemo(() => {
        return selectedDevicesList.map(d => {
            const p = battPct(d.battery, d.battery_mv);
            const c = hasValue(d.csq) && Number(d.csq) >= 0 ? Math.min(100, Math.round((Number(d.csq) / 31) * 100)) : null;
            return {
                name: (d.name || d.id).slice(0, 14),
                peak_g: hasValue(d.lastEvent?.peak_g) ? Number(Number(d.lastEvent.peak_g).toFixed(3)) : null,
                battery: p,
                csq: c,
                rssi: hasValue(d.rssi) ? Number(d.rssi) : null,
                dropped: hasValue(d.dropped_packets) ? Number(d.dropped_packets) : null,
                roll_deg: hasValue(d.roll_deg) ? Number(Number(d.roll_deg).toFixed(2)) : null,
                pitch_deg: hasValue(d.pitch_deg) ? Number(Number(d.pitch_deg).toFixed(2)) : null
            };
        });
    }, [selectedDevicesList]);

    const drawerSummary = useMemo(() => {
        const keyMap = { peak_g: 'peak_g', battery: 'battery', signal: 'csq', rssi: 'rssi', dropped: 'dropped' };
        const key = keyMap[drawerMetric];
        if (!key) return null;
        const vals = drawerChartData.map(r => r[key]).filter(v => v !== null && v !== undefined && !Number.isNaN(Number(v))).map(Number);
        if (vals.length === 0) return null;
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        const max = Math.max(...vals);
        const unit = drawerMetric === 'peak_g' ? 'G' : (drawerMetric === 'battery' || drawerMetric === 'signal') ? '%' : drawerMetric === 'rssi' ? 'dBm' : 'pkts';
        return { avg: drawerMetric === 'peak_g' ? avg.toFixed(2) : Math.round(avg), max: drawerMetric === 'peak_g' ? max.toFixed(2) : Math.round(max), unit };
    }, [drawerChartData, drawerMetric]);

    // Chronological rockfall trajectory connecting sensors with recent impact/alert events
    const trajectoryPoints = useMemo(() => {
        const evts = mappedDevices
            .filter(d => {
                const isGw = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
                if (isGw) return false;
                const peak = hasValue(d.lastEvent?.peak_g) ? Number(d.lastEvent.peak_g) : 0;
                const ts = d.lastEvent?.timestamp || d.lastSeen;
                return ts && (d.status === 'ALERT' || peak >= 0.5);
            })
            .map(d => ({
                id: d._id || d.id,
                name: d.name || d.id,
                lat: Number(d.lat),
                lng: Number(d.lng),
                peakG: hasValue(d.lastEvent?.peak_g) ? Number(d.lastEvent.peak_g) : null,
                tsMs: new Date(d.lastEvent?.timestamp || d.lastSeen).getTime()
            }))
            .filter(p => !Number.isNaN(p.tsMs))
            .sort((a, b) => a.tsMs - b.tsMs);
        return evts.slice(-8);
    }, [mappedDevices]);

    // Real-time site rockfall risk classification
    const siteRisk = useMemo(() => {
        const hasAlert = visibleDevices.some(d => d.status === 'ALERT');
        const maxPeak = visibleDevices.reduce((m, d) => (hasValue(d.lastEvent?.peak_g) ? Math.max(m, Number(d.lastEvent.peak_g)) : m), 0);
        const maxTilt = visibleDevices.reduce((m, d) => {
            const t = getTiltMag(d);
            return t != null ? Math.max(m, t) : m;
        }, 0);
        const rainMm = Number(weatherInfo?.rain ?? weatherInfo?.precipitation ?? 0);
        if (hasAlert || maxPeak >= 4.0 || maxTilt >= 15) {
            return { level: 'CRITICAL', cls: 'bg-rose-600/20 text-rose-400 border-rose-500/40 animate-pulse', rainTrigger: rainMm >= 2 };
        }
        if (maxPeak >= 1.5 || maxTilt >= 5 || rainMm >= 2) {
            return { level: 'WATCH', cls: 'bg-amber-500/20 text-amber-400 border-amber-500/40', rainTrigger: rainMm >= 2 };
        }
        return { level: 'NORMAL', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', rainTrigger: false };
    }, [visibleDevices, weatherInfo]);

    const handleAlertAction = async (alertId, action) => {
        setAlertBusyId(alertId);
        try {
            if (action === 'ack') await api.alerts.acknowledge(alertId);
            else await api.alerts.resolve(alertId);
            await fetchAll();
        } catch (_) {}
        setAlertBusyId(null);
    };

    const deactivateClickModes = (except) => {
        if (except !== 'polygon') { setPolygonMode(false); setPolygonPoints([]); }
        if (except !== 'measure') setMeasureMode(false);
    };

    const handleToggleDeviceSelect = (devId) => {
        setSelectedDeviceIds(prev => (
            prev.includes(devId) ? prev.filter(idItem => idItem !== devId) : [...prev, devId]
        ));
        setDrawerExpanded(true);
    };

    const handleFinishPolygon = () => {
        if (polygonPoints.length < 3) return;
        const matched = mappedDevices
            .filter(d => pointInPolygon(Number(d.lat), Number(d.lng), polygonPoints))
            .map(d => d._id || d.id);
        setSelectedDeviceIds(prev => Array.from(new Set([...prev, ...matched])));
        setPolygonMode(false);
        setPolygonPoints([]);
        setDrawerExpanded(true);
    };

    const totalMeasuredM = useMemo(() => {
        if (measurePoints.length < 2) return 0;
        let sum = 0;
        for (let i = 1; i < measurePoints.length; i++) {
            sum += haversineMeters(measurePoints[i - 1], measurePoints[i]);
        }
        return sum;
    }, [measurePoints]);

    const handleFitAll = () => {
        const map = mapRef.current;
        if (!map || boundsPoints.length === 0) return;
        if (boundsPoints.length === 1) {
            map.flyTo([boundsPoints[0].lat, boundsPoints[0].lng], 15, { duration: 0.8 });
            return;
        }
        const bounds = L.latLngBounds(boundsPoints.map(p => [p.lat, p.lng]));
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [48, 48], maxZoom: 18, animate: true });
    };

    const handleLocateMe = () => {
        const map = mapRef.current;
        if (!map || !navigator.geolocation) return;
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                map.flyTo([pos.coords.latitude, pos.coords.longitude], 15, { duration: 0.9 });
            },
            () => {}
        );
    };

    const handleToggleFullscreen = () => {
        const el = rootRef.current;
        if (!el) return;
        if (!document.fullscreenElement) {
            el.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
        } else {
            document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
        }
    };

    if (loading) return <DashboardSkeleton />;

    const alertCount = visibleDevices.filter(d => d.status === 'ALERT').length;
    const onlineCount = visibleDevices.filter(d => d.status === 'ONLINE').length;
    const gwCount = visibleDevices.filter(d => String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY').length;
    const selectedId = selected ? (selected._id || selected.id) : null;
    const active3DAssetId = selectedAssetId || visibleAssets[0]?.id || null;

    const glassCls = isDark
        ? 'bg-[#0b0f19]/88 border-white/10 text-white'
        : 'bg-white/92 border-slate-200 text-slate-900';

    const is3DAngled = mapPitch > 0.2 || Math.abs(mapBearing % 360) > 0.2;
    const bearingNorm = ((mapBearing % 360) + 360) % 360;
    const stageScale = is3DAngled
        ? 1 + (mapPitch / 68) * 0.68 + Math.abs(Math.sin((bearingNorm * Math.PI) / 90)) * 0.34
        : 1;
    const stageTransform = is3DAngled
        ? `perspective(1150px) rotateX(${mapPitch.toFixed(2)}deg) rotateZ(${mapBearing.toFixed(2)}deg) scale(${stageScale.toFixed(3)})`
        : 'none';

    return (
        <div
            ref={rootRef}
            className="relative w-full rounded-2xl overflow-hidden border border-border shadow-xl bg-surface"
            style={{
                height: isFullscreen ? '100vh' : height,
                minHeight,
                background: is3DAngled
                    ? (isDark
                        ? 'linear-gradient(180deg, #060b16 0%, #0f1c33 38%, #101827 100%)'
                        : 'linear-gradient(180deg, #60a5fa 0%, #bfdbfe 35%, #e2e8f0 100%)')
                    : undefined
            }}
        >
            {/* ===== FULL-SIZE 3D TILT + 360° ROTATION STAGE ===== */}
            <div
                className="w-full h-full relative overflow-hidden"
                onContextMenu={(e) => { if (is3DAngled || orbitMode || e.shiftKey) e.preventDefault(); }}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                style={{ cursor: orbitMode ? (isDragging3D ? 'grabbing' : 'grab') : undefined }}
            >
                <div
                    className={`w-full h-full relative map-container-isolated map-3d-stage ${is3DAngled ? 'is-angled' : ''}`}
                    style={{
                        transform: stageTransform,
                        transformOrigin: 'center 56%',
                        transition: isDragging3D ? 'none' : 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
                        '--map-inv-bearing': `${(-mapBearing).toFixed(2)}deg`,
                        '--map-inv-pitch': `${(-Math.min(mapPitch * 0.72, 46)).toFixed(2)}deg`
                    }}
                >
                <MapContainer
                    center={center}
                    zoom={6}
                    style={{ height: '100%', width: '100%' }}
                    attributionControl={false}
                    zoomControl={false}
                >
                    <TileLayer
                        key={activeTileLayer.id}
                        url={activeTileLayer.url}
                        attribution={activeTileLayer.attribution}
                        maxNativeZoom={activeTileLayer.maxNativeZoom || activeTileLayer.maxZoom || 19}
                        maxZoom={19}
                        subdomains={activeTileLayer.subdomains || 'abc'}
                    />
                    {overlays.hillshade && (
                        <TileLayer
                            url={WEATHER_OVERLAY_URLS.hillshade}
                            opacity={0.45}
                            maxNativeZoom={13}
                            maxZoom={19}
                        />
                    )}
                    {overlays.labels && (
                        <TileLayer
                            url={WEATHER_OVERLAY_URLS.labels}
                            opacity={0.9}
                            maxZoom={19}
                        />
                    )}
                    {(overlays.rain || rainZones.length > 0) && rainTileUrl && (
                        <TileLayer
                            url={rainTileUrl}
                            opacity={rainOpacity}
                            maxNativeZoom={7}
                            maxZoom={19}
                        />
                    )}
                    <MapResizer />
                    <MapBoundsFitter
                        points={boundsPoints}
                        maxZoom={18}
                        fitKey={`${selectedLocationId}|${selectedAssetId}`}
                    />
                    <PolygonDrawHandler
                        enabled={polygonMode}
                        onAddVertex={(pt) => setPolygonPoints(prev => [...prev, pt])}
                    />
                    <MapToolsBridge
                        mapRef={mapRef}
                        measureMode={measureMode}
                        onAddMeasurePt={(pt) => setMeasurePoints(prev => [...prev, pt])}
                        onCursorMove={setCursorCoords}
                    />

                    {/* Rockfall Hazard / Runout & Barrier Deflection Zones */}
                    {showHazardZones && (
                        <>
                            {visibleAssets.map(asset => {
                                const coords = (asset.coordinates || [])
                                    .filter(c => c && hasValue(c.lat ?? c.latitude) && hasValue(c.lng ?? c.longitude))
                                    .map(c => ({ lat: Number(c.lat ?? c.latitude), lng: Number(c.lng ?? c.longitude) }));
                                if (coords.length === 0) return null;
                                const mid = coords[Math.floor(coords.length / 2)];
                                const specs = asset.specifications || {};
                                const scene = asset.metadata?.scene3d || {};
                                const heightM = Math.max(2, Number(scene.heightM ?? specs.heightM ?? 5));
                                const maxDropM = Math.max(heightM * 3, Number(scene.maxDropM ?? specs.maxDropM ?? heightM * 4));
                                const innerM = Math.max(15, heightM * 5);
                                const outerM = Math.max(40, maxDropM * 3);
                                const assetPeak = visibleDevices
                                    .filter(d => String(d.assetId || d.asset_id || '') === String(asset.id || asset._id))
                                    .reduce((m, d) => hasValue(d.lastEvent?.peak_g) ? Math.max(m, Number(d.lastEvent.peak_g)) : m, 0);
                                return (
                                    <Fragment key={`hz-${asset.id || asset._id}`}>
                                        <Circle
                                            center={[mid.lat, mid.lng]}
                                            radius={outerM}
                                            pathOptions={{ color: '#f59e0b', fillColor: '#f59e0b', fillOpacity: 0.08, weight: 1.5, dashArray: '6, 4' }}
                                        >
                                            <LeafletTooltip sticky>
                                                <span style={{ fontSize: 10, fontWeight: 700 }}>
                                                    {asset.name} — Runout Zone ({Math.round(outerM)}m){assetPeak > 0 ? ` · Max ${assetPeak.toFixed(2)}G` : ''}
                                                </span>
                                            </LeafletTooltip>
                                        </Circle>
                                        <Circle
                                            center={[mid.lat, mid.lng]}
                                            radius={innerM}
                                            pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.14, weight: 1.5 }}
                                        />
                                    </Fragment>
                                );
                            })}
                            {mappedDevices.filter(d => d.status === 'ALERT' || (hasValue(d.lastEvent?.peak_g) && Number(d.lastEvent.peak_g) >= 2)).map(d => {
                                const peak = hasValue(d.lastEvent?.peak_g) ? Number(d.lastEvent.peak_g) : 2;
                                const r = Math.min(180, 35 + peak * 18);
                                return (
                                    <Circle
                                        key={`hzs-${d._id || d.id}`}
                                        center={[Number(d.lat), Number(d.lng)]}
                                        radius={r}
                                        pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.22, weight: 2, dashArray: '4, 4' }}
                                    >
                                        <LeafletTooltip sticky>
                                            <span style={{ fontSize: 10, fontWeight: 700 }}>{d.name}: Impact Risk ({peak.toFixed(2)}G)</span>
                                        </LeafletTooltip>
                                    </Circle>
                                );
                            })}
                        </>
                    )}

                    {/* Live Slope Tilt & Post Shift Vector Arrows */}
                    {showTiltVectors && mappedDevices.map(d => {
                        const mag = getTiltMag(d);
                        if (mag == null || mag < 0.2) return null;
                        const lat = Number(d.lat);
                        const lng = Number(d.lng);
                        const roll = hasValue(d.roll_deg) ? Number(d.roll_deg) : 0;
                        const pitch = hasValue(d.pitch_deg) ? Number(d.pitch_deg) : 0;
                        const lenM = Math.min(220, 28 + mag * 10);
                        const ang = Math.atan2(roll, pitch);
                        const tip = offsetLatLngMeters(lat, lng, Math.cos(ang) * lenM, Math.sin(ang) * lenM);
                        const col = mag >= 15 ? '#ef4444' : mag >= 5 ? '#f59e0b' : '#22c55e';
                        return (
                            <Fragment key={`tv-${d._id || d.id}`}>
                                <Polyline positions={[[lat, lng], tip]} pathOptions={{ color: col, weight: 3.5, opacity: 0.95 }} />
                                <CircleMarker center={tip} radius={4} pathOptions={{ color: '#fff', fillColor: col, fillOpacity: 1, weight: 1.5 }}>
                                    <LeafletTooltip permanent direction="top" offset={[0, -4]}>
                                        <span style={{ fontSize: 9, fontWeight: 700, color: col }}>{mag.toFixed(1)}°</span>
                                    </LeafletTooltip>
                                </CircleMarker>
                            </Fragment>
                        );
                    })}

                    {/* Correlated Rockfall Descent Trajectory Trace */}
                    {showTrajectory && trajectoryPoints.length >= 2 && (
                        <>
                            <Polyline
                                positions={trajectoryPoints.map(p => [p.lat, p.lng])}
                                pathOptions={{ color: '#f97316', weight: 3, dashArray: '10, 6', opacity: 0.95 }}
                            />
                            {trajectoryPoints.map((pt, idx) => {
                                const dtS = idx > 0 ? Math.max(0, Math.round((pt.tsMs - trajectoryPoints[idx - 1].tsMs) / 1000)) : 0;
                                return (
                                    <CircleMarker
                                        key={`tr-${pt.id}-${idx}`}
                                        center={[pt.lat, pt.lng]}
                                        radius={6}
                                        pathOptions={{ color: '#fff', fillColor: '#f97316', fillOpacity: 1, weight: 2 }}
                                    >
                                        <LeafletTooltip permanent direction="right" offset={[6, 0]}>
                                            <span style={{ fontSize: 9, fontWeight: 800, color: '#ea580c' }}>
                                                #{idx + 1}{pt.peakG != null ? ` ${pt.peakG.toFixed(1)}G` : ''}{idx > 0 ? ` (+${dtS}s)` : ''}
                                            </span>
                                        </LeafletTooltip>
                                    </CircleMarker>
                                );
                            })}
                        </>
                    )}

                    {/* Gateway RF Coverage / Range Rings */}
                    {showRangeRings && visibleGateways.map(gw => {
                        const rangeM = hasValue(gw.gateway_range_m) && Number(gw.gateway_range_m) > 0
                            ? Number(gw.gateway_range_m)
                            : 500;
                        const lat = Number(gw.lat);
                        const lng = Number(gw.lng);
                        return (
                            <Fragment key={`rng-${gw.id}`}>
                                <Circle
                                    center={[lat, lng]}
                                    radius={rangeM}
                                    pathOptions={{ color: '#06b6d4', fillColor: '#06b6d4', fillOpacity: 0.08, weight: 1.5, dashArray: '6, 5' }}
                                >
                                    <LeafletTooltip sticky>
                                        <span style={{ fontSize: 10, fontWeight: 700 }}>{gw.name}: {formatDistance(rangeM)} RF Range</span>
                                    </LeafletTooltip>
                                </Circle>
                                <Circle
                                    center={[lat, lng]}
                                    radius={rangeM * 0.5}
                                    pathOptions={{ color: '#22d3ee', fillColor: '#22d3ee', fillOpacity: 0.06, weight: 1, dashArray: '3, 4' }}
                                />
                            </Fragment>
                        );
                    })}

                    {/* Live Risk / Impact Heatmap Circles */}
                    {showHeatmap && mappedDevices.map(d => {
                        const isGw = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
                        if (isGw) return null;
                        const peak = hasValue(d.lastEvent?.peak_g) ? Number(d.lastEvent.peak_g) : 0;
                        const tiltMag = Math.hypot(hasValue(d.roll_deg) ? Number(d.roll_deg) : 0, hasValue(d.pitch_deg) ? Number(d.pitch_deg) : 0);
                        const isAlert = d.status === 'ALERT';
                        const score = Math.min(1, isAlert ? 1 : Math.max(peak / 6, tiltMag / 25, d.status === 'ONLINE' ? 0.12 : 0.05));
                        const color = score >= 0.7 ? '#ef4444' : score >= 0.4 ? '#f59e0b' : score >= 0.2 ? '#eab308' : '#22c55e';
                        const radius = 90 + score * 210;
                        return (
                            <Fragment key={`hm-${d._id || d.id}`}>
                                <Circle center={[Number(d.lat), Number(d.lng)]} radius={radius} pathOptions={{ color: 'transparent', fillColor: color, fillOpacity: 0.16 + score * 0.18 }} />
                                <Circle center={[Number(d.lat), Number(d.lng)]} radius={radius * 0.45} pathOptions={{ color: 'transparent', fillColor: color, fillOpacity: 0.22 + score * 0.22 }} />
                            </Fragment>
                        );
                    })}

                    {/* Active Distance Measurement Ruler */}
                    {measurePoints.length >= 2 && (
                        <Polyline
                            positions={measurePoints.map(p => [p.lat, p.lng])}
                            pathOptions={{ color: '#22d3ee', weight: 3, dashArray: '8, 5', opacity: 0.95 }}
                        />
                    )}
                    {measurePoints.map((pt, idx) => {
                        const segM = idx > 0 ? haversineMeters(measurePoints[idx - 1], pt) : 0;
                        return (
                            <CircleMarker
                                key={`ms-${idx}`}
                                center={[pt.lat, pt.lng]}
                                radius={5}
                                pathOptions={{ color: '#fff', fillColor: '#06b6d4', fillOpacity: 1, weight: 2 }}
                            >
                                <LeafletTooltip permanent direction="top" offset={[0, -6]}>
                                    <span style={{ fontSize: 10, fontWeight: 700 }}>
                                        {idx === 0 ? 'Start' : formatDistance(segM)}
                                    </span>
                                </LeafletTooltip>
                            </CircleMarker>
                        );
                    })}

                    {/* Geo-locked 3D Barrier / Fence / Cables / Sensors / Gateways / LoRaWAN Arcs INSIDE the map (never remounts on data updates) */}
                    <MapAsset3DOverlay
                        assets={visibleAssets}
                        devices={mappedDevices}
                        gateways={visibleGateways}
                        enabled={show3DMode}
                        isDark={isDark}
                        elevationScale={elevationScale}
                        pitchDeg={mapPitch}
                        bearingDeg={mapBearing}
                    />

                    {/* Geo-locked Live Rainfall Animation — renders ONLY at actual raining coordinates */}
                    <RainAnimationOverlay
                        zones={rainZones}
                        pitchDeg={mapPitch}
                        bearingDeg={mapBearing}
                        isDark={isDark}
                    />

                    {/* 2D Asset Polylines (always clickable for popups & details) */}
                    {visibleAssets.map(asset => {
                        const coords = (asset.coordinates || [])
                            .filter(c => c && hasValue(c.lat ?? c.latitude) && hasValue(c.lng ?? c.longitude))
                            .map(c => [Number(c.lat ?? c.latitude), Number(c.lng ?? c.longitude)]);
                        if (coords.length < 2) return null;
                        const style = BARRIER_STYLES[asset.asset_type] || BARRIER_STYLES.FENCE_BARRIER;
                        const aId = asset.id || asset._id;
                        return (
                            <Fragment key={aId}>
                                {!show3DMode && (
                                    <Polyline positions={coords} pathOptions={{ color: '#0f172a', weight: style.weight + 4, opacity: 0.45 }} />
                                )}
                                <Polyline
                                    positions={coords}
                                    pathOptions={{
                                        color: style.lineColor,
                                        weight: show3DMode ? 12 : style.weight,
                                        dashArray: show3DMode ? undefined : (style.dashArray || undefined),
                                        opacity: show3DMode ? 0.01 : 0.95
                                    }}
                                >
                                    <Popup>
                                        <div style={{ color: '#111', fontSize: 12, minWidth: 170 }}>
                                            <strong>{asset.name}</strong>
                                            <p style={{ margin: '2px 0 6px', fontSize: 10, color: '#64748b' }}>{style.name} · {asset.devices?.length || 0} device(s)</p>
                                            <div style={{ display: 'flex', gap: 6 }}>
                                                <button onClick={() => navigate(`/assets/${encodeURIComponent(aId)}/3d`)} style={{ flex: 1, padding: '4px 8px', background: '#0891b2', color: '#fff', border: 'none', borderRadius: 6, fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>3D Editor</button>
                                                <button onClick={() => navigate(`/assets/${encodeURIComponent(aId)}`)} style={{ flex: 1, padding: '4px 8px', background: '#4f46e5', color: '#fff', border: 'none', borderRadius: 6, fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>Details</button>
                                            </div>
                                        </div>
                                    </Popup>
                                </Polyline>
                            </Fragment>
                        );
                    })}

                    {/* Flat 2D Gateway <-> Sensor Links (shown when 3D arcs are off) */}
                    {!show3DMode && gatewayLinks.map(link => (
                        <Polyline
                            key={link.key}
                            positions={[link.from, link.to]}
                            pathOptions={{
                                color: hasValue(link.rssi) ? (link.rssi >= -85 ? '#22c55e' : link.rssi >= -105 ? '#f59e0b' : '#ef4444') : '#38bdf8',
                                weight: 2,
                                dashArray: '6, 5',
                                opacity: 0.8
                            }}
                        />
                    ))}

                    {/* Drawing Polygon */}
                    {polygonPoints.length >= 2 && (
                        <Polygon positions={polygonPoints.map(p => [p.lat, p.lng])} pathOptions={{ color: '#f59e0b', fillColor: '#f59e0b', fillOpacity: 0.16, weight: 2, dashArray: '6, 4' }} />
                    )}
                    {polygonPoints.map((pt, i) => (
                        <CircleMarker key={`poly-${i}`} center={[pt.lat, pt.lng]} radius={5} pathOptions={{ color: '#fff', fillColor: '#f59e0b', fillOpacity: 1, weight: 2 }} />
                    ))}

                    {/* Device & Gateway Markers (always clickable at exact GPS location) */}
                    {mappedDevices.map(d => {
                        const dId = d._id || d.id;
                        const isSelected = selectedId === dId;
                        const isMulti = selectedDeviceIds.includes(dId);
                        const isGw = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
                        const icon = isGw
                            ? createGatewayMarkerIcon(isSelected || isMulti)
                            : createDeviceMarkerIcon({ status: d.status, isDark, eventType: d.lastEvent?.type, selected: isSelected || isMulti, size: isSelected || isMulti ? 36 : 30 });

                        return (
                            <Fragment key={dId}>
                                {isMulti && (
                                    <Circle center={[Number(d.lat), Number(d.lng)]} radius={110} pathOptions={{ color: '#6366f1', fillColor: '#6366f1', fillOpacity: 0.18, weight: 2 }} />
                                )}
                                <Marker
                                    position={[Number(d.lat), Number(d.lng)]}
                                    icon={icon}
                                    eventHandlers={{ click: () => { setSelected(d); setPanelTab('inspect'); } }}
                                >
                                    {showLabels && (
                                        <LeafletTooltip permanent direction="bottom" offset={[0, 14]}>
                                            <span style={{ fontSize: 9, fontWeight: 700, whiteSpace: 'nowrap' }}>
                                                {d.name}{hasValue(d.lastEvent?.peak_g) ? ` · ${Number(d.lastEvent.peak_g).toFixed(2)}G` : (isGw ? ' [GW]' : '')}
                                            </span>
                                        </LeafletTooltip>
                                    )}
                                    <Popup>
                                        <div className="text-sm p-1" style={{ color: '#111', minWidth: 180 }}>
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="font-bold text-[13px]">{d.name}</p>
                                                {isGw && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800">GW</span>}
                                            </div>
                                            <p className="text-[10px] font-mono text-gray-500">{dId}</p>
                                            <div className="grid grid-cols-2 gap-1 mt-2 pt-2 border-t border-slate-200 text-[11px] text-slate-700">
                                                {battPct(d.battery, d.battery_mv) != null && <div>Batt: <b>{battPct(d.battery, d.battery_mv)}%</b></div>}
                                                {csqPct(d.csq) != null && <div>CSQ: <b>{csqPct(d.csq)}</b></div>}
                                                {hasValue(d.rssi) && <div>RSSI: <b>{d.rssi} dBm</b></div>}
                                                {hasValue(d.lastEvent?.peak_g) && <div>Peak: <b>{Number(d.lastEvent.peak_g).toFixed(3)}G</b></div>}
                                            </div>
                                            <div className="mt-2 flex gap-1.5">
                                                <button onClick={() => handleToggleDeviceSelect(dId)} className="px-2 py-1 bg-indigo-100 text-indigo-800 rounded text-[10px] font-bold">
                                                    {isMulti ? 'Deselect' : '+ Compare'}
                                                </button>
                                                <button onClick={() => navigate(`/devices/${encodeURIComponent(dId)}`)} className="flex-1 py-1 bg-[#111] text-white rounded text-[10px] font-bold">
                                                    Dashboard →
                                                </button>
                                            </div>
                                        </div>
                                    </Popup>
                                </Marker>
                            </Fragment>
                        );
                    })}
                </MapContainer>
                </div>
                {/* Orbit gesture capture shield when Orbit mode is explicitly enabled */}
                {orbitMode && (
                    <div
                        className="absolute inset-0 z-[5]"
                        style={{ cursor: isDragging3D ? 'grabbing' : 'grab' }}
                        title="Drag to tilt angle & rotate 360°"
                    />
                )}
            </div>

            {/* Google Earth-style Atmospheric Sky & Horizon Fade when map is tilted in 3D */}
            {mapPitch > 8 && (
                <div
                    className="pointer-events-none absolute inset-x-0 top-0 z-[405]"
                    style={{
                        height: `${Math.min(44, 14 + mapPitch * 0.42)}%`,
                        background: isDark
                            ? `linear-gradient(180deg, rgba(4,10,24,${Math.min(0.88, 0.35 + mapPitch / 110)}) 0%, rgba(14,42,88,${Math.min(0.55, 0.18 + mapPitch / 160)}) 45%, rgba(14,42,88,0) 100%)`
                            : `linear-gradient(180deg, rgba(56,130,220,${Math.min(0.75, 0.25 + mapPitch / 110)}) 0%, rgba(186,220,255,${Math.min(0.45, 0.15 + mapPitch / 160)}) 50%, rgba(186,220,255,0) 100%)`
                    }}
                />
            )}

            {/* ===== FLOATING TOP-LEFT: LIVE STATUS + FILTERS + COUNTS ===== */}
            <div className={`absolute top-3 left-3 z-[500] backdrop-blur-xl border rounded-2xl p-2 shadow-xl flex flex-wrap items-center gap-2 max-w-[calc(100%-260px)] ${glassCls}`}>
                <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-bold ${wsConnected ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                    <Wifi className="w-3 h-3" /> {wsConnected ? 'LIVE' : 'POLL'}
                </span>

                {scopeLabel && (
                    <span className="px-2 py-1 rounded-lg bg-indigo-500/15 text-indigo-400 border border-indigo-500/25 text-[10px] font-bold truncate max-w-[160px]">
                        {scopeLabel}
                    </span>
                )}

                {showLocationFilter && !scopeLocationId && !scopeAssetId && (
                    <select
                        value={selectedLocationId}
                        onChange={(e) => { setSelectedLocationId(e.target.value); setSelectedAssetId(''); }}
                        className="px-2 py-1 rounded-lg border border-border bg-surface text-xs text-text focus:outline-none max-w-[155px]"
                    >
                        <option value="">All Locations</option>
                        {scopedLocationOptions.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                )}

                {showAssetFilter && !scopeAssetId && (
                    <select
                        value={selectedAssetId}
                        onChange={(e) => setSelectedAssetId(e.target.value)}
                        className="px-2 py-1 rounded-lg border border-border bg-surface text-xs text-text focus:outline-none max-w-[165px]"
                    >
                        <option value="">All Assets ({filteredAssetOptions.length})</option>
                        {filteredAssetOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                )}

                {((!scopeLocationId && selectedLocationId) || (!scopeAssetId && selectedAssetId)) && (
                    <button onClick={() => { if (!scopeLocationId) setSelectedLocationId(''); if (!scopeAssetId) setSelectedAssetId(''); }} className="p-1.5 rounded-lg border border-border hover:bg-surface-2" title="Reset filters">
                        <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                )}

                <div className="hidden md:flex items-center gap-1.5 pl-1 border-l border-border/60 text-[10px] font-mono">
                    <span className={`px-1.5 py-0.5 rounded border font-bold ${siteRisk.cls}`}>{siteRisk.level}</span>
                    {siteRisk.rainTrigger && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-400 border border-sky-500/30 font-bold" title="Rainfall ≥2mm increases rockfall risk">
                            RAIN RISK
                        </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-bold">{onlineCount}/{visibleDevices.length} ON</span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 font-bold">{gwCount} GW</span>
                    {alertCount > 0 && <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-danger font-bold animate-pulse">{alertCount} ALERT</span>}
                </div>
            </div>

            {/* ===== FLOATING TOP-RIGHT: ALL MAP TOOLS ===== */}
            <div className={`absolute top-3 right-3 z-[500] backdrop-blur-xl border rounded-2xl p-1.5 shadow-xl flex items-center gap-1 ${glassCls}`}>
                <button
                    onClick={() => {
                        const next = !polygonMode;
                        deactivateClickModes(next ? 'polygon' : null);
                        setPolygonMode(next);
                        setPolygonPoints([]);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${polygonMode ? 'bg-amber-600 text-white' : 'hover:bg-surface-2'}`}
                    title="Draw polygon to select multiple devices"
                >
                    <Pentagon className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{polygonMode ? 'Cancel' : 'Polygon'}</span>
                </button>
                {polygonMode && polygonPoints.length >= 3 && (
                    <button onClick={handleFinishPolygon} className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-emerald-600 text-white hover:bg-emerald-500">
                        Select ({polygonPoints.length})
                    </button>
                )}

                <button
                    onClick={() => setPanelTab(t => t === 'analytics' ? null : 'analytics')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${panelTab === 'analytics' ? 'bg-indigo-600 text-white shadow' : 'text-indigo-400 hover:bg-indigo-500/15'}`}
                    title="Open Live Map Analytics Drawer"
                >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Analytics</span>
                </button>

                <button
                    onClick={toggle3DMap}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${show3DMode && mapPitch > 0 ? 'bg-cyan-600 text-white shadow' : show3DMode ? 'bg-cyan-600/25 text-cyan-300 border border-cyan-500/40' : 'text-cyan-400 hover:bg-cyan-500/15'}`}
                    title="Toggle Google Earth 3D Satellite View, Hillshade & 3D Barrier Overlay"
                >
                    <Box className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{show3DMode && mapPitch > 0 ? `Earth ${Math.round(mapPitch)}°` : '3D Earth'}</span>
                </button>

                {active3DAssetId && (
                    <button
                        onClick={() => navigate(`/assets/${encodeURIComponent(active3DAssetId)}/3d`)}
                        className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-500 hidden sm:inline-flex"
                        title="Open full 3D editor"
                    >
                        3D Editor
                    </button>
                )}

                <button
                    onClick={() => setPanelTab(t => t === 'devices' ? null : 'devices')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${panelTab === 'devices' ? 'bg-indigo-600 text-white' : 'hover:bg-surface-2'}`}
                    title="Devices & Gateways list"
                >
                    <List className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{visibleDevices.length}</span>
                </button>

                <button
                    onClick={() => setPanelTab(t => t === 'alerts' ? null : 'alerts')}
                    className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition ${panelTab === 'alerts' ? 'bg-rose-600 text-white' : alertCount > 0 ? 'text-danger hover:bg-rose-500/15' : 'hover:bg-surface-2'}`}
                    title="Active alerts"
                >
                    <Bell className="w-3.5 h-3.5" />
                    {(alertCount + visibleAlerts.length) > 0 && <span className="text-[10px] font-bold">{alertCount || visibleAlerts.length}</span>}
                </button>
            </div>

            {/* ===== FLOATING RIGHT VERTICAL MAP CONTROLS RAIL (GIS + Overlays + Export) ===== */}
            {!panelTab && (
                <div className={`absolute top-16 right-3 z-[460] backdrop-blur-xl border rounded-2xl p-1.5 shadow-xl flex flex-col gap-1 max-h-[calc(100%-130px)] overflow-y-auto ${glassCls}`}>
                    <button onClick={() => mapRef.current?.zoomIn()} className="p-2 rounded-xl hover:bg-surface-2 transition" title="Zoom In">
                        <ZoomIn className="w-4 h-4" />
                    </button>
                    <button onClick={() => mapRef.current?.zoomOut()} className="p-2 rounded-xl hover:bg-surface-2 transition" title="Zoom Out">
                        <ZoomOut className="w-4 h-4" />
                    </button>
                    <div className="h-px bg-border/60 mx-1" />
                    <button onClick={handleFitAll} className="p-2 rounded-xl hover:bg-surface-2 transition" title="Fit All Devices & Assets">
                        <Crosshair className="w-4 h-4 text-indigo-400" />
                    </button>
                    <button onClick={handleLocateMe} className="p-2 rounded-xl hover:bg-surface-2 transition" title="Go to My GPS Location">
                        <LocateFixed className="w-4 h-4 text-emerald-400" />
                    </button>
                    <div className="h-px bg-border/60 mx-1" />
                    <button
                        onClick={() => {
                            const next = !measureMode;
                            deactivateClickModes(next ? 'measure' : null);
                            setMeasureMode(next);
                        }}
                        className={`p-2 rounded-xl transition ${measureMode ? 'bg-cyan-600 text-white shadow' : 'hover:bg-surface-2 text-cyan-400'}`}
                        title="Runout / Drop Distance Ruler"
                    >
                        <Ruler className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => setShowHazardZones(v => !v)}
                        className={`p-2 rounded-xl transition ${showHazardZones ? 'bg-rose-600 text-white shadow' : 'hover:bg-surface-2 text-rose-400'}`}
                        title="Toggle Rockfall Runout & Deflection Zones"
                    >
                        <ShieldAlert className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => setShowTiltVectors(v => !v)}
                        className={`p-2 rounded-xl transition ${showTiltVectors ? 'bg-amber-600 text-white shadow' : 'hover:bg-surface-2 text-amber-400'}`}
                        title="Toggle Live Slope Tilt & Shift Vectors"
                    >
                        <TrendingDown className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => setShowTrajectory(v => !v)}
                        className={`p-2 rounded-xl transition ${showTrajectory ? 'bg-orange-600 text-white shadow' : 'hover:bg-surface-2 text-orange-400'}`}
                        title="Toggle Rockfall Event Descent Trajectory"
                    >
                        <GitBranch className="w-4 h-4" />
                    </button>
                    <div className="h-px bg-border/60 mx-1" />
                    <button
                        onClick={() => setShowRangeRings(v => !v)}
                        className={`p-2 rounded-xl transition ${showRangeRings ? 'bg-cyan-600 text-white shadow' : 'hover:bg-surface-2 text-cyan-400'}`}
                        title="Toggle LoRaWAN Gateway RF Range Rings"
                    >
                        <CircleDot className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => setShowHeatmap(v => !v)}
                        className={`p-2 rounded-xl transition ${showHeatmap ? 'bg-orange-600 text-white shadow' : 'hover:bg-surface-2 text-orange-400'}`}
                        title="Toggle Rockfall Impact Risk Heatmap"
                    >
                        <Flame className="w-4 h-4" />
                    </button>
                    <button
                        onClick={() => setShowLabels(v => !v)}
                        className={`p-2 rounded-xl transition ${showLabels ? 'bg-emerald-600 text-white shadow' : 'hover:bg-surface-2 text-emerald-400'}`}
                        title="Toggle Sensor Peak-G Labels"
                    >
                        <Tag className="w-4 h-4" />
                    </button>
                    <div className="h-px bg-border/60 mx-1" />
                    <button
                        onClick={() => exportDevicesCsv(visibleDevices, 'rockfall_visible_devices.csv')}
                        className="p-2 rounded-xl hover:bg-surface-2 transition text-sky-400"
                        title="Export Telemetry CSV"
                    >
                        <Download className="w-4 h-4" />
                    </button>
                    <button onClick={handleToggleFullscreen} className="p-2 rounded-xl hover:bg-surface-2 transition" title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Map'}>
                        {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                    </button>
                </div>
            )}

            {/* Active Measure Tool Floating Bar */}
            {measureMode && (
                <div className={`absolute top-16 left-1/2 -translate-x-1/2 z-[465] backdrop-blur-xl border border-cyan-500/40 rounded-full px-3.5 py-1.5 shadow-xl flex items-center gap-2.5 text-[11px] ${glassCls}`}>
                    <Ruler className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="font-mono font-bold text-cyan-400">{formatDistance(totalMeasuredM)}</span>
                    <span className="text-text-dim">({measurePoints.length} pts)</span>
                    {measurePoints.length > 0 && (
                        <>
                            <button onClick={() => setMeasurePoints(p => p.slice(0, -1))} className="hover:text-cyan-400" title="Undo last point">
                                <Undo2 className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => setMeasurePoints([])} className="text-danger hover:underline font-semibold">Clear</button>
                        </>
                    )}
                    <button onClick={() => { setMeasureMode(false); setMeasurePoints([]); }} className="text-text-dim hover:text-text">
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            {/* Free Map Layer Switcher + Live Weather & Rainfall Legend inside bottom-left */}
            <div className={`absolute ${selectedDevicesList.length > 0 ? 'bottom-[68px]' : 'bottom-3'} left-3 z-[450] flex flex-col gap-2 items-start transition-all`}>
                {(overlays.rain || rainZones.length > 0) && (
                    <div className={`backdrop-blur-xl border rounded-xl px-3 py-2 shadow-xl text-[10px] space-y-1.5 ${glassCls}`}>
                        <div className="flex items-center justify-between gap-3">
                            <span className="font-bold text-sky-400 flex items-center gap-1">
                                <CloudRain className="w-3.5 h-3.5" />
                                {rainZones.length > 0
                                    ? `${rainZones.length} Raining Zone${rainZones.length > 1 ? 's' : ''}`
                                    : `${rainProfile.label} (${rainProfile.mm.toFixed(1)} mm/h)`}
                            </span>
                            {rainTime && (
                                <span className="font-mono text-text-dim">
                                    {rainTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5">
                            <span className="text-text-dim">Light</span>
                            <div className="h-2 w-24 rounded-full" style={{ background: 'linear-gradient(90deg,#38bdf8,#22c55e,#eab308,#f97316,#ef4444,#a855f7)' }} />
                            <span className="text-text-dim">Heavy</span>
                        </div>
                        {rainTileUrl && (
                            <div className="flex items-center gap-2">
                                <span className="text-text-dim">Radar</span>
                                <input type="range" min="0.2" max="1" step="0.05" value={rainOpacity} onChange={(e) => setRainOpacity(Number(e.target.value))} className="w-24 accent-sky-500" />
                            </div>
                        )}
                    </div>
                )}

                {weatherInfo && (
                    <div className={`backdrop-blur-xl border rounded-xl px-3 py-1.5 shadow-lg flex items-center flex-wrap gap-3 text-[11px] font-mono ${glassCls}`}>
                        <span className="inline-flex items-center gap-1 font-sans font-semibold text-sky-400">
                            <CloudRain className="w-3.5 h-3.5" /> {weatherLabel(weatherInfo.weather_code)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <Thermometer className="w-3 h-3 text-amber-400" /> {weatherInfo.temperature_2m}°C
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <Droplets className="w-3 h-3 text-sky-400" /> {weatherInfo.rain ?? weatherInfo.precipitation ?? 0} mm
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <Wind className="w-3 h-3 text-cyan-400" /> {weatherInfo.wind_speed_10m} km/h
                        </span>
                        <span className="text-text-dim">{weatherInfo.relative_humidity_2m}% RH</span>
                    </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                    <FreeMapLayerControl
                        currentLayerId={activeLayerId}
                        onSelectLayer={setActiveLayerId}
                        isDark={isDark}
                        position="bottom-left"
                        inline
                        overlays={overlays}
                        onToggleOverlay={handleToggleOverlay}
                    />
                    {cursorCoords && (
                        <button
                            onClick={() => navigator.clipboard?.writeText(`${cursorCoords.lat.toFixed(6)}, ${cursorCoords.lng.toFixed(6)}`).catch(() => {})}
                            className={`backdrop-blur-xl border rounded-xl px-2.5 py-1.5 shadow-lg text-[10px] font-mono hover:border-indigo-500/50 transition ${glassCls}`}
                            title="Click to copy cursor GPS coordinates"
                        >
                            {cursorCoords.lat.toFixed(5)}, {cursorCoords.lng.toFixed(5)}
                        </button>
                    )}
                </div>
            </div>

            {polygonMode && (
                <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[460] rounded-full bg-amber-600 text-white px-4 py-1 text-[11px] font-semibold shadow-lg">
                    Click map to draw polygon ({polygonPoints.length} points)
                </div>
            )}

            {/* ===== FLOATING BOTTOM-RIGHT: 3D ANGLE & 360° ROTATION COMPASS WIDGET ===== */}
            {!panelTab && (
                <div className={`absolute ${selectedDevicesList.length > 0 ? 'bottom-[68px]' : 'bottom-3'} right-3 z-[465] flex flex-col items-end gap-2 transition-all`}>
                    {show3DPanel && (
                        <div className={`w-[235px] backdrop-blur-xl border rounded-2xl p-3 shadow-2xl space-y-2.5 text-[11px] ${glassCls}`}>
                            <div className="flex items-center justify-between">
                                <span className="font-bold uppercase tracking-wider text-[10px] text-cyan-400 flex items-center gap-1">
                                    <Rotate3d className="w-3.5 h-3.5" /> 3D View & 360° Rotate
                                </span>
                                <button
                                    onClick={() => { setMapPitch(0); setMapBearing(0); setOrbitMode(false); }}
                                    className="text-[10px] text-text-dim hover:text-text font-semibold"
                                >
                                    Reset
                                </button>
                            </div>

                            {/* Tilt / Pitch Angle */}
                            <div className="space-y-1">
                                <div className="flex justify-between font-mono text-[10px]">
                                    <span className="text-text-dim">Tilt Angle</span>
                                    <span className="font-bold text-cyan-400">{Math.round(mapPitch)}°</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="68"
                                    step="1"
                                    value={mapPitch}
                                    onChange={(e) => {
                                        const v = Number(e.target.value);
                                        setMapPitch(v);
                                        if (v > 0 && !show3DMode) setShow3DMode(true);
                                    }}
                                    className="w-full accent-cyan-500"
                                />
                                <div className="grid grid-cols-3 gap-1">
                                    {[[0, '2D (0°)'], [45, '3D (45°)'], [62, 'Low (62°)']].map(([deg, lbl]) => (
                                        <button
                                            key={deg}
                                            onClick={() => {
                                                setMapPitch(deg);
                                                if (deg > 0) {
                                                    setShow3DMode(true);
                                                    setOverlays(p => ({ ...p, hillshade: true }));
                                                }
                                            }}
                                            className={`py-1 rounded-lg text-[10px] font-bold border transition ${Math.round(mapPitch) === deg ? 'bg-cyan-600 text-white border-cyan-500' : 'border-border/60 hover:bg-surface-2'}`}
                                        >
                                            {lbl}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* 360° Bearing Rotation */}
                            <div className="space-y-1">
                                <div className="flex justify-between font-mono text-[10px]">
                                    <span className="text-text-dim">Rotation (360°)</span>
                                    <span className="font-bold text-indigo-400">{Math.round(bearingNorm)}° {bearingToDir(bearingNorm)}</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="360"
                                    step="1"
                                    value={bearingNorm}
                                    onChange={(e) => {
                                        setMapBearing(Number(e.target.value));
                                    }}
                                    className="w-full accent-indigo-500"
                                />
                                <div className="grid grid-cols-4 gap-1">
                                    {[[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']].map(([deg, lbl]) => (
                                        <button
                                            key={deg}
                                            onClick={() => { setMapBearing(deg); }}
                                            className={`py-0.5 rounded-lg text-[10px] font-bold border transition ${Math.round(bearingNorm) === deg ? 'bg-indigo-600 text-white border-indigo-500' : 'border-border/60 hover:bg-surface-2'}`}
                                        >
                                            {lbl}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* 3D Barrier Height Scale */}
                            <div className="space-y-1">
                                <div className="flex justify-between font-mono text-[10px]">
                                    <span className="text-text-dim">3D Height Scale</span>
                                    <span className="font-bold">{elevationScale.toFixed(1)}×</span>
                                </div>
                                <input
                                    type="range"
                                    min="0.8"
                                    max="3"
                                    step="0.1"
                                    value={elevationScale}
                                    onChange={(e) => setElevationScale(Number(e.target.value))}
                                    className="w-full accent-amber-500"
                                />
                            </div>

                            <p className="text-[9px] text-text-dim leading-tight">
                                Tip: Toggle <b>Orbit</b>, hold <b>Shift + drag</b>, or <b>Right-drag</b> anywhere on the map to tilt & spin 360°.
                            </p>
                        </div>
                    )}

                    {/* Compact 360° Compass & Quick Controls Pill */}
                    <div className={`backdrop-blur-xl border rounded-2xl p-1.5 shadow-xl flex items-center gap-1 ${glassCls}`}>
                        <button
                            onClick={() => {
                                const next = !orbitMode;
                                setOrbitMode(next);
                                if (next) deactivateClickModes(null);
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[10px] font-bold transition ${orbitMode ? 'bg-cyan-600 text-white shadow' : 'text-cyan-400 hover:bg-cyan-500/15'}`}
                            title="Orbit Drag Mode: left-drag map to tilt angle & rotate 360°"
                        >
                            <Rotate3d className="w-3.5 h-3.5" />
                            <span>360°</span>
                        </button>
                        <button
                            onClick={() => setShow3DPanel(v => !v)}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-xl transition ${show3DPanel ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
                            title="Open 3D Angle, Rotation & Height Controls"
                        >
                            <span
                                className="w-5 h-5 rounded-full border border-border/80 flex items-center justify-center relative"
                                style={{ transform: `rotate(${-bearingNorm}deg)` }}
                            >
                                <span className="w-0 h-0 border-l-[3px] border-r-[3px] border-b-[7px] border-l-transparent border-r-transparent border-b-rose-500 -mt-1.5" />
                            </span>
                            <span className="font-mono text-[10px] font-bold">
                                {Math.round(bearingNorm)}° {bearingToDir(bearingNorm)} · {Math.round(mapPitch)}°
                            </span>
                        </button>
                    </div>
                </div>
            )}

            {/* ===== FLOATING RIGHT SLIDE-OVER PANEL (only open when toggled or marker clicked!) ===== */}
            {panelTab && (
                <div className={`absolute top-16 right-3 ${selectedDevicesList.length > 0 ? 'bottom-[62px]' : 'bottom-3'} ${panelTab === 'analytics' ? 'w-[370px] sm:w-[410px]' : 'w-[300px]'} max-w-[calc(100%-24px)] z-[500] backdrop-blur-xl border rounded-2xl shadow-2xl flex flex-col overflow-hidden ${glassCls}`}>
                    <div className="px-3.5 py-2.5 border-b border-border/60 flex items-center justify-between shrink-0">
                        <span className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                            {panelTab === 'analytics' && <BarChart3 className="w-3.5 h-3.5 text-indigo-400" />}
                            {panelTab === 'inspect' ? (selected?.name || 'Device') : panelTab === 'analytics' ? 'Live Map Analytics' : panelTab === 'alerts' ? 'Active Alerts' : `Devices & Gateways (${visibleDevices.length})`}
                        </span>
                        <button onClick={() => setPanelTab(null)} className="p-1 rounded-lg hover:bg-surface-2">
                            <X className="w-4 h-4" />
                        </button>
                    </div>

                    <div className="p-3 overflow-y-auto flex-1 space-y-2">
                        {panelTab === 'analytics' && (
                            <MapAnalyticsPanel
                                devices={visibleDevices}
                                assets={visibleAssets}
                                alerts={visibleAlerts}
                                analyticsData={analyticsData}
                                packetStats={packetStats}
                                weatherInfo={weatherInfo}
                                analyticsWindow={analyticsWindow}
                                onChangeWindow={setAnalyticsWindow}
                                loading={analyticsLoading}
                                onRefresh={() => fetchAnalytics(analyticsWindow)}
                                onExportCsv={() => exportDevicesCsv(visibleDevices, 'rockfall_analytics_devices.csv')}
                                onNavigate={navigate}
                                isDark={isDark}
                            />
                        )}
                        {panelTab === 'inspect' && selected && (
                            <>
                                <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/40">
                                    <span className="text-[11px] font-mono text-text-dim truncate">{selectedId}</span>
                                    <button
                                        onClick={() => handleToggleDeviceSelect(selectedId)}
                                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${selectedDeviceIds.includes(selectedId) ? 'bg-indigo-600 text-white border-indigo-500' : 'border-border'}`}
                                    >
                                        {selectedDeviceIds.includes(selectedId) ? 'Selected ✓' : '+ Compare'}
                                    </button>
                                </div>
                                {[
                                    hasValue(selected.status) && ['Status', selected.status, statusText[selected.status]],
                                    ['Type', (selected.device_type || selected.deviceType) === 'GATEWAY' ? 'LoRaWAN Gateway' : 'Sensor Node'],
                                    hasValue(selected.communication_type) && ['Connectivity', selected.communication_type],
                                    battPct(selected.battery, selected.battery_mv) != null && ['Battery', `${battPct(selected.battery, selected.battery_mv)}%`],
                                    csqPct(selected.csq) != null && ['CSQ', csqPct(selected.csq)],
                                    hasValue(selected.rssi) && ['RSSI', `${selected.rssi} dBm`],
                                    hasValue(selected.snr) && ['SNR', `${Number(selected.snr).toFixed(1)} dB`],
                                    hasValue(selected.lastEvent?.peak_g) && ['Peak G', `${Number(selected.lastEvent.peak_g).toFixed(3)} G`],
                                    hasValue(selected.roll_deg) && ['Roll', `${Number(selected.roll_deg).toFixed(2)}°`],
                                    hasValue(selected.pitch_deg) && ['Pitch', `${Number(selected.pitch_deg).toFixed(2)}°`],
                                    hasValue(selected.dropped_packets) && ['Dropped Pkts', selected.dropped_packets],
                                    hasValue(selected.lastPacketType) && ['Last Packet', selected.lastPacketType],
                                    hasValue(selected.act_min_mg) && ['Trig Threshold', `${selected.act_min_mg} mg`],
                                    hasValue(selected.act_min_time_ms) && ['Trig Duration', `${selected.act_min_time_ms} ms`],
                                    hasValue(selected.gateway_id || selected.parent_gateway_id) && ['Gateway', selected.gateway_id || selected.parent_gateway_id],
                                    hasValue(selected.lastSeen) && ['Last Seen', timeAgo(selected.lastSeen)]
                                ].filter(Boolean).map(([lbl, val, cls]) => (
                                    <div key={lbl} className="flex items-center justify-between py-1.5 border-b border-border/30 text-xs">
                                        <span className="text-text-dim">{lbl}</span>
                                        <span className={`font-mono font-semibold ${cls || ''}`}>{val}</span>
                                    </div>
                                ))}
                                <button
                                    onClick={() => navigate(`/devices/${encodeURIComponent(selectedId)}`)}
                                    className="w-full mt-2 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                                >
                                    Open Device Dashboard <ChevronRight className="w-4 h-4" />
                                </button>
                            </>
                        )}

                        {panelTab === 'devices' && (
                            <>
                                <input
                                    type="text"
                                    placeholder="Search device, gateway, ID…"
                                    value={deviceSearch}
                                    onChange={(e) => setDeviceSearch(e.target.value)}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-surface text-xs text-text focus:outline-none focus:border-indigo-500"
                                />
                                <div className="flex flex-wrap gap-1">
                                    {[
                                        ['ALL', 'All'],
                                        ['ALERT', 'Alert'],
                                        ['HIGH_G', 'High G'],
                                        ['TILT', 'Tilt >5°'],
                                        ['LOW_BATT', 'Low Batt'],
                                        ['NO_GW', 'No GW'],
                                        ['OFFLINE', 'OFF'],
                                        ['GATEWAY', 'GW']
                                    ].map(([k, lbl]) => (
                                        <button
                                            key={k}
                                            onClick={() => setDeviceFilter(k)}
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${deviceFilter === k ? 'bg-indigo-600 text-white border-indigo-500' : 'border-border/60 text-text-dim hover:text-text'}`}
                                        >
                                            {lbl}
                                        </button>
                                    ))}
                                </div>
                                {visibleDevices.length > 0 && (
                                    <button
                                        onClick={() => {
                                            const ids = visibleDevices.map(d => d._id || d.id);
                                            setSelectedDeviceIds(prev => prev.length === ids.length ? [] : ids);
                                            setDrawerExpanded(true);
                                        }}
                                        className="w-full py-1.5 rounded-lg bg-indigo-500/15 text-indigo-400 text-[11px] font-semibold hover:bg-indigo-500/25"
                                    >
                                        {selectedDeviceIds.length === visibleDevices.length ? 'Deselect All' : 'Select All for Comparison'}
                                    </button>
                                )}
                                {visibleDevices
                                    .filter(d => {
                                        const isGwItem = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
                                        const batt = battPct(d.battery, d.battery_mv);
                                        const tilt = getTiltMag(d);
                                        const isLoRa = String(d.communication_type || '').toUpperCase() === 'LORAWAN';
                                        if (deviceFilter === 'GATEWAY' && !isGwItem) return false;
                                        if (deviceFilter === 'ALERT' && d.status !== 'ALERT') return false;
                                        if (deviceFilter === 'OFFLINE' && d.status !== 'OFFLINE') return false;
                                        if (deviceFilter === 'HIGH_G' && !(hasValue(d.lastEvent?.peak_g) && Number(d.lastEvent.peak_g) >= 2)) return false;
                                        if (deviceFilter === 'TILT' && !(tilt != null && tilt > 5)) return false;
                                        if (deviceFilter === 'LOW_BATT' && !(batt != null && batt < 25)) return false;
                                        if (deviceFilter === 'NO_GW' && !(isLoRa && !isGwItem && !d.parent_gateway_id && !d.gateway_id)) return false;
                                        const q = deviceSearch.trim().toLowerCase();
                                        if (!q) return true;
                                        return String(d.name || '').toLowerCase().includes(q) || String(d.id || '').toLowerCase().includes(q);
                                    })
                                    .map(d => {
                                    const dId = d._id || d.id;
                                    const isMulti = selectedDeviceIds.includes(dId);
                                    const isGw = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
                                    return (
                                        <div key={dId} className="flex items-center gap-2 p-2 rounded-xl bg-surface/60 border border-border/40 hover:border-indigo-500/40">
                                            <button onClick={() => handleToggleDeviceSelect(dId)} className="shrink-0">
                                                {isMulti ? <CheckSquare className="w-4 h-4 text-indigo-400" /> : <Square className="w-4 h-4 text-text-dim" />}
                                            </button>
                                            <button
                                                onClick={() => {
                                                    setSelected(d);
                                                    setPanelTab('inspect');
                                                    if (hasValue(d.lat) && hasValue(d.lng)) {
                                                        mapRef.current?.flyTo([Number(d.lat), Number(d.lng)], 16, { duration: 0.7 });
                                                    }
                                                }}
                                                className="flex-1 min-w-0 text-left"
                                            >
                                                <p className="text-xs font-semibold truncate">{d.name}</p>
                                                <p className="text-[10px] font-mono text-text-dim truncate">{isGw ? 'GATEWAY · ' : ''}{dId}</p>
                                            </button>
                                            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: isGw ? '#06b6d4' : (statusColors[d.status] || '#64748b') }} />
                                            <button onClick={() => navigate(`/devices/${encodeURIComponent(dId)}`)} className="text-text-dim hover:text-text">
                                                <ExternalLink className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    );
                                })}
                            </>
                        )}

                        {panelTab === 'alerts' && (
                            <>
                                {visibleAlerts.map(a => {
                                    const aId = a.id || a._id;
                                    const dId = a.device_id || a.deviceId;
                                    const devMatch = devices.find(item => (item._id || item.id) === dId);
                                    const busy = alertBusyId === aId;
                                    return (
                                        <div
                                            key={aId}
                                            className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 space-y-1.5"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="text-xs font-bold text-danger truncate">{a.event_type || a.severity || 'ALERT'}</p>
                                                    <p className="text-[10px] text-text-muted truncate mt-0.5">{a.message || dId}</p>
                                                </div>
                                                {a.status && (
                                                    <span className="px-1.5 py-0.5 rounded bg-surface/80 text-[9px] font-mono uppercase shrink-0">
                                                        {a.status}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-1 pt-0.5">
                                                {devMatch && hasValue(devMatch.lat) && hasValue(devMatch.lng) && (
                                                    <button
                                                        onClick={() => {
                                                            setSelected(devMatch);
                                                            setPanelTab('inspect');
                                                            mapRef.current?.flyTo([Number(devMatch.lat), Number(devMatch.lng)], 16, { duration: 0.7 });
                                                        }}
                                                        className="px-2 py-0.5 rounded-md bg-surface/80 border border-border/50 text-[10px] font-semibold hover:bg-surface-2"
                                                    >
                                                        Locate
                                                    </button>
                                                )}
                                                {String(a.status || '').toUpperCase() !== 'ACKNOWLEDGED' && String(a.status || '').toUpperCase() !== 'RESOLVED' && (
                                                    <button
                                                        disabled={busy}
                                                        onClick={() => handleAlertAction(aId, 'ack')}
                                                        className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] font-semibold hover:bg-amber-500/30 disabled:opacity-50"
                                                    >
                                                        Ack
                                                    </button>
                                                )}
                                                {String(a.status || '').toUpperCase() !== 'RESOLVED' && (
                                                    <button
                                                        disabled={busy}
                                                        onClick={() => handleAlertAction(aId, 'resolve')}
                                                        className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-semibold hover:bg-emerald-500/30 disabled:opacity-50"
                                                    >
                                                        <Check className="w-2.5 h-2.5" /> Resolve
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                                {visibleAlerts.length === 0 && (
                                    <div className="text-center py-8 text-text-dim text-xs">
                                        <ShieldCheck className="w-7 h-7 mx-auto mb-1 text-emerald-400/50" />
                                        All clear — no active alerts
                                    </div>
                                )}
                                <button onClick={() => navigate('/alerts')} className="w-full py-2 rounded-xl border border-border text-xs font-semibold hover:bg-surface-2">
                                    Open Alerts Page →
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* ===== COLLAPSIBLE FOOTER MULTI-DEVICE DRAWER (INSIDE BOTTOM OF MAP) ===== */}
            {selectedDevicesList.length > 0 && (
                <div className={`absolute bottom-0 left-0 right-0 z-[520] border-t border-border/80 backdrop-blur-xl shadow-2xl transition-all ${glassCls}`}>
                    <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-border/40">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <button onClick={() => setDrawerExpanded(v => !v)} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-400">
                                {drawerExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                                Selected ({selectedDevicesList.length})
                            </button>
                            <div className="flex items-center gap-1 flex-wrap">
                                {selectedDevicesList.slice(0, 6).map(d => {
                                    const dId = d._id || d.id;
                                    return (
                                        <span key={dId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                            {d.name || dId}
                                            <button onClick={() => handleToggleDeviceSelect(dId)} title="Deselect"><X className="w-3 h-3" /></button>
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                            {drawerExpanded && drawerSummary && (
                                <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-surface border border-border/50 text-[10px] font-mono text-text-muted">
                                    Avg <b className="text-text">{drawerSummary.avg}{drawerSummary.unit}</b> · Max <b className="text-amber-400">{drawerSummary.max}{drawerSummary.unit}</b>
                                </span>
                            )}
                            {drawerExpanded && (
                                <select value={drawerMetric} onChange={(e) => setDrawerMetric(e.target.value)} className="px-2 py-1 rounded-lg border border-border bg-surface text-[11px] font-semibold">
                                    <option value="peak_g">Peak G</option>
                                    <option value="battery">Battery %</option>
                                    <option value="signal">CSQ %</option>
                                    <option value="rssi">RSSI dBm</option>
                                    <option value="dropped">Dropped Pkts</option>
                                    <option value="tilt">Roll / Pitch</option>
                                </select>
                            )}
                            <button
                                onClick={() => exportDevicesCsv(selectedDevicesList, 'rockfall_selected_devices.csv')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border/70 text-[10px] font-semibold hover:bg-surface-2"
                                title="Export selected devices CSV"
                            >
                                <Download className="w-3 h-3" /> CSV
                            </button>
                            <button onClick={() => setSelectedDeviceIds([])} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/30 text-danger text-[10px] font-semibold hover:bg-rose-500/10">
                                <Trash2 className="w-3 h-3" /> Clear
                            </button>
                        </div>
                    </div>

                    {drawerExpanded && (
                        <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 max-h-[220px] overflow-y-auto">
                            <div className="lg:col-span-5 h-[165px] bg-surface/70 border border-border/50 rounded-xl p-2">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={drawerChartData}>
                                        <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#1f2937' : '#e5e7eb'} />
                                        <XAxis dataKey="name" tick={{ fill: isDark ? '#94a3b8' : '#475569', fontSize: 10 }} />
                                        <YAxis tick={{ fill: isDark ? '#94a3b8' : '#475569', fontSize: 10 }} />
                                        <RechartsTooltip contentStyle={{ background: isDark ? '#0f172a' : '#fff', border: '1px solid #334155', borderRadius: 8, fontSize: 11 }} />
                                        <Legend wrapperStyle={{ fontSize: 10 }} />
                                        {drawerMetric === 'peak_g' && <Bar dataKey="peak_g" name="Peak G" fill="#f59e0b" radius={[4, 4, 0, 0]} />}
                                        {drawerMetric === 'battery' && <Bar dataKey="battery" name="Battery %" fill="#22c55e" radius={[4, 4, 0, 0]} />}
                                        {drawerMetric === 'signal' && <Bar dataKey="csq" name="CSQ %" fill="#3b82f6" radius={[4, 4, 0, 0]} />}
                                        {drawerMetric === 'rssi' && <Bar dataKey="rssi" name="RSSI (dBm)" fill="#6366f1" radius={[4, 4, 0, 0]} />}
                                        {drawerMetric === 'dropped' && <Bar dataKey="dropped" name="Dropped Pkts" fill="#ef4444" radius={[4, 4, 0, 0]} />}
                                        {drawerMetric === 'tilt' && (
                                            <>
                                                <Bar dataKey="roll_deg" name="Roll (°)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                                                <Bar dataKey="pitch_deg" name="Pitch (°)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                                            </>
                                        )}
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                                {selectedDevicesList.map(d => {
                                    const dId = d._id || d.id;
                                    return (
                                        <div key={dId} className="rounded-xl border border-border/60 bg-surface/80 p-2.5 flex flex-col gap-1">
                                            <div className="flex items-start justify-between gap-1">
                                                <button onClick={() => navigate(`/devices/${encodeURIComponent(dId)}`)} className="text-left min-w-0">
                                                    <p className="text-xs font-bold truncate hover:text-indigo-400">{d.name || dId}</p>
                                                    <p className="text-[10px] font-mono text-text-dim truncate">{dId}</p>
                                                </button>
                                                <button onClick={() => handleToggleDeviceSelect(dId)} className="text-text-dim hover:text-danger"><X className="w-3.5 h-3.5" /></button>
                                            </div>
                                            <div className="grid grid-cols-2 gap-1 text-[10px] font-mono text-text-muted">
                                                {battPct(d.battery, d.battery_mv) != null && <span>Batt: <b className="text-success">{battPct(d.battery, d.battery_mv)}%</b></span>}
                                                {csqPct(d.csq) != null && <span>CSQ: <b className="text-info">{csqPct(d.csq)}</b></span>}
                                                {hasValue(d.rssi) && <span>RSSI: <b className="text-indigo-400">{d.rssi}</b></span>}
                                                {hasValue(d.lastEvent?.peak_g) && <span>Peak: <b className="text-warning">{Number(d.lastEvent.peak_g).toFixed(2)}G</b></span>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
