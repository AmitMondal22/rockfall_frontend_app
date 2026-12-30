import { useState, useEffect, useCallback, useMemo, Fragment } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Circle, Polyline } from 'react-leaflet';
import { AreaChart, Area, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import api from '../services/api';
import wsService from '../services/websocket';
import { OrgDashboardSkeleton } from '../components/Skeleton';
import { useTheme } from '../hooks/useTheme';
import { ArrowLeft, MapPin, Cpu, Users, Battery, Signal, AlertTriangle, Activity, Clock, Zap, ChevronRight, Mountain, Heart, Move, RefreshCw, AlertCircle, ShieldCheck, Camera } from 'lucide-react';
import FreeMapLayerControl from '../components/FreeMapLayerControl';
import RockfallMapPanel from '../components/RockfallMapPanel';
import { AssetImageLightbox } from '../components/AssetImagesGallery';
import { resolveAssetUrl } from '../utils/logoUtils';
import {
    FREE_TILE_LAYERS,
    getDefaultFreeTile,
    createDeviceMarkerIcon,
    MapBoundsFitter,
    MapResizer
} from '../utils/mapUtils';

const statusColors = { ONLINE: '#22c55e', ALERT: '#ef4444', MAINTENANCE: '#f59e0b', OFFLINE: '#94a3b8' };
const statusBadge = { ONLINE: 'bg-success/20 text-success', ALERT: 'bg-danger/20 text-danger', MAINTENANCE: 'bg-warning/20 text-warning', OFFLINE: 'bg-slate-500/20 text-slate-400' };
const csqPct = (v) => v != null && !isNaN(Number(v)) ? `${Math.min(Math.round((Number(v) / 31) * 100), 100)}%` : '--';
const battPct = (v) => v != null && !isNaN(Number(v)) ? `${Math.max(0, Math.min(Math.round((Number(v) / 13) * 100), 100))}%` : '--';
const eventColors = { ROCKFALL: '#ef4444', HUMAN_ACTIVITY: '#f59e0b', HUMAN: '#f59e0b', MOTION: '#3b82f6', HEARTBEAT: '#22c55e', OTHER: '#a855f7' };
const eventIcons = { ROCKFALL: Mountain, HUMAN_ACTIVITY: Users, HUMAN: Users, MOTION: Move, HEARTBEAT: Heart, OTHER: Activity };
const EVENT_LABELS = { ROCKFALL: 'Rockfall', HUMAN_ACTIVITY: 'Human', HUMAN: 'Human', MOTION: 'Motion', HEARTBEAT: 'Heartbeat', OTHER: 'Telemetry' };

export default function LocationDashboardPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { resolvedTheme } = useTheme();
    const [activeLayerId, setActiveLayerId] = useState('auto');
    const isDark = resolvedTheme === 'dark';

    const activeTileLayer = useMemo(() => {
        if (activeLayerId === 'auto') return getDefaultFreeTile(isDark);
        return FREE_TILE_LAYERS[activeLayerId] || getDefaultFreeTile(isDark);
    }, [activeLayerId, isDark]);

    const [loc, setLoc] = useState(null);
    const [devices, setDevices] = useState([]);
    const [locUsers, setLocUsers] = useState([]);
    const [events, setEvents] = useState([]);
    const [chartData, setChartData] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const [lightbox, setLightbox] = useState(null); // { images, index, title }

    const fetchLocData = useCallback(async (isQuiet = false) => {
        if (!isQuiet) setLoading(true);
        setError('');
        try {
            // 1. Fetch location details
            const locRes = await api.locations.getById(id);
            const locationData = locRes.location || locRes.data || locRes;
            if (!locationData) {
                throw new Error('Location not found or has been removed.');
            }
            setLoc(locationData);

            // 2. Fetch all devices to match by locationId, location_id, or location name
            let allDevices = [];
            try {
                const devRes = await api.devices.getAll();
                allDevices = (devRes.devices || []).map(dev => ({
                    ...dev,
                    _id: dev._id || dev.id,
                    id: dev.id || dev._id
                }));
            } catch (err) {
                console.warn('Devices fetch warning:', err.message);
            }

            // Extract location devices from response or allDevices
            const locName = locationData.name;
            const directLocDevices = (locationData.devices || []).map(dev => ({
                ...dev,
                _id: dev._id || dev.id,
                id: dev.id || dev._id
            }));

            let matchedDevices = allDevices.filter(dev =>
                String(dev.locationId || dev.location_id) === String(id) ||
                (locName && dev.location === locName) ||
                dev.location === id
            );

            if (matchedDevices.length === 0 && directLocDevices.length > 0) {
                matchedDevices = directLocDevices;
            }

            // 3. Fetch historical events for all matched devices
            const eventPromises = matchedDevices.map(dev => {
                const devId = dev._id || dev.id;
                return api.historical.getEvents(devId, { range: 'all', limit: '50' })
                    .then(r => (r.events || []).map(e => ({ ...e, deviceName: dev.name, deviceId: devId })))
                    .catch(() => []);
            });

            const results = await Promise.all(eventPromises);
            const allEvents = results.flat().sort((a, b) => {
                const timeA = new Date(a.timestamp || a.ts || a._time || a.createdAt || 0).getTime();
                const timeB = new Date(b.timestamp || b.ts || b._time || b.createdAt || 0).getTime();
                return timeB - timeA;
            });
            setEvents(allEvents);

            // Enrich devices with latest events and coordinates
            const enriched = matchedDevices.map((dev, idx) => {
                const devEvents = results[idx] || [];
                const latestEvt = devEvents.find(e => e.event_type && e.event_type !== 'HEARTBEAT');
                const hb = devEvents.find(e => e.event_type === 'HEARTBEAT');
                const lastEvt = latestEvt || hb;

                return {
                    ...dev,
                    lat: (dev.lat != null && !isNaN(Number(dev.lat))) ? Number(dev.lat) : (locationData.lat ? Number(locationData.lat) : 18.272),
                    lng: (dev.lng != null && !isNaN(Number(dev.lng))) ? Number(dev.lng) : (locationData.lng ? Number(locationData.lng) : 83.078),
                    lastEvent: dev.lastEvent?.type ? dev.lastEvent : (lastEvt ? {
                        type: lastEvt.event_type,
                        peak_g: lastEvt.peak_g,
                        duration_ms: lastEvt.duration_ms,
                        energy_g2: lastEvt.energy_g2,
                        timestamp: lastEvt.timestamp || lastEvt.ts || lastEvt._time || lastEvt.createdAt
                    } : null)
                };
            });
            setDevices(enriched);

            // Aggregate events for chart timeline
            const chartPoints = {};
            allEvents.slice(0, 60).forEach(e => {
                const timeVal = e.timestamp || e.ts || e._time || e.createdAt;
                if (!timeVal) return;
                const d = new Date(timeVal);
                if (isNaN(d.getTime())) return;
                const key = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
                if (!chartPoints[key]) chartPoints[key] = { time: key, rawTime: d.getTime(), peak_g: 0, events: 0, energy: 0 };
                chartPoints[key].events++;
                chartPoints[key].peak_g = Math.max(chartPoints[key].peak_g, parseFloat(e.peak_g || 0));
                chartPoints[key].energy = Math.max(chartPoints[key].energy, parseFloat(e.energy_g2 || 0));
            });
            setChartData(Object.values(chartPoints).sort((a, b) => a.rawTime - b.rawTime));

            // 4. Fetch assigned personnel
            try {
                const usersRes = await api.users.getAll();
                const users = (usersRes.users || []).filter(u =>
                    String(u.locationId || u.location_id) === String(id) ||
                    (u.assignedDevices && u.assignedDevices.some(ad => matchedDevices.some(md => md._id === ad)))
                );
                setLocUsers(users);
            } catch (err) {
                console.warn('Users fetch warning:', err.message);
            }

        } catch (err) {
            console.error('Location page load error:', err);
            setError(err.message || 'Failed to load location dashboard data.');
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        fetchLocData();
        const pollInterval = setInterval(() => fetchLocData(true), 15000);

        wsService.connect('/ws/dashboard');
        const unsub = wsService.on('device_update', (msg) => {
            const d = msg.data || {};
            setDevices(prev => prev.map(dev => {
                const devId = dev._id || dev.id;
                if (devId !== msg.deviceId) return dev;
                const liveTimestamp = d.ts || msg.timestamp || new Date().toISOString();
                return {
                    ...dev,
                    status: 'ONLINE',
                    battery: d.battery != null ? d.battery : dev.battery,
                    csq: d.csq ?? dev.csq,
                    lastSeen: liveTimestamp,
                    lastEvent: d.event_type && d.event_type !== 'HEARTBEAT' ? {
                        type: d.event_type,
                        peak_g: d.peak_g,
                        duration_ms: d.duration_ms,
                        energy_g2: d.energy_g2,
                        timestamp: liveTimestamp
                    } : dev.lastEvent
                };
            }));
        });

        return () => {
            clearInterval(pollInterval);
            unsub();
            wsService.disconnect();
        };
    }, [fetchLocData]);

    const handleRefresh = async () => {
        setRefreshing(true);
        await fetchLocData(true);
        setRefreshing(false);
    };

    if (loading && !loc) return <OrgDashboardSkeleton />;

    if (error && !loc) {
        return (
            <div className="grid min-h-[420px] place-items-center">
                <div className="max-w-md rounded-2xl border border-border bg-surface p-7 text-center shadow-lg">
                    <AlertCircle className="mx-auto h-8 w-8 text-danger" />
                    <h1 className="mt-3 text-lg font-semibold">Location unavailable</h1>
                    <p className="mt-2 text-sm text-text-muted">{error}</p>
                    <div className="mt-5 flex items-center justify-center gap-3">
                        <button type="button" onClick={() => navigate('/locations')} className="rounded-xl border border-border px-4 py-2 text-xs font-semibold hover:bg-surface-2">Back to Locations</button>
                        <button type="button" onClick={() => fetchLocData()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"><RefreshCw className="h-4 w-4" /> Retry</button>
                    </div>
                </div>
            </div>
        );
    }

    const onlineCount = devices.filter(d => d.status === 'ONLINE').length;
    const alertCount = devices.filter(d => d.status === 'ALERT').length;
    const alertDevices = devices.filter(d => d.status === 'ALERT');
    const alertEvents = events.filter(e => e.event_type === 'ROCKFALL' || e.severity === 'CRITICAL');

    // Safe Leaflet center coordinates
    const defaultLat = (loc && loc.lat != null && !isNaN(Number(loc.lat))) ? Number(loc.lat) : 18.272;
    const defaultLng = (loc && loc.lng != null && !isNaN(Number(loc.lng))) ? Number(loc.lng) : 83.078;
    const center = devices.length > 0 && devices[0].lat != null && !isNaN(Number(devices[0].lat))
        ? [Number(devices[0].lat), Number(devices[0].lng)]
        : [defaultLat, defaultLng];

    const chartColors = {
        grid: isDark ? '#222' : '#e0e0e0',
        line: isDark ? '#fff' : '#111',
        tooltip: isDark ? '#111' : '#fff',
        tooltipBorder: isDark ? '#333' : '#e0e0e0',
        tooltipText: isDark ? '#fff' : '#111'
    };

    return (
        <div className="space-y-4">
            {/* Compact Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                    <button onClick={() => navigate('/locations')} className="p-2 rounded-xl border border-border hover:bg-surface-3 transition shrink-0"><ArrowLeft className="w-4 h-4" /></button>
                    <MapPin className="w-4 h-4 text-indigo-400 shrink-0" />
                    <h1 className="text-base md:text-lg font-bold truncate">{loc?.name || 'Monitoring Site'}</h1>
                    <span className="hidden sm:inline text-[10px] px-2 py-0.5 rounded-full bg-surface-3 border border-border text-text-muted font-mono">{loc?.id || loc?._id || id}</span>
                </div>
                <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${alertCount > 0 ? 'bg-rose-500/15 text-danger' : 'bg-emerald-500/15 text-success'}`}>
                        {alertCount > 0 ? `${alertCount} ALERT` : 'NORMAL'}
                    </span>
                    <button
                        onClick={handleRefresh}
                        disabled={refreshing}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold hover:bg-surface-2 transition disabled:opacity-50"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </button>
                </div>
            </div>

            {error && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-danger">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                </div>
            )}

            {/* FULL-SCREEN INTERACTIVE LOCATION MAP (all live KPIs, alerts, devices, analytics & tools are inside the map) */}
            <RockfallMapPanel
                scopeType="location"
                scopeLocationId={id}
                scopeLabel={loc?.name || 'Location'}
                height="calc(100vh - 118px)"
                minHeight="600px"
                showLocationFilter={false}
                showAssetFilter
            />

            {/* Deployed Assets at this Location (quick access to Details, 3D View & Deploy) */}
            <div className="bg-surface border border-border rounded-2xl overflow-hidden shadow-sm">
                <div className="px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
                    <h2 className="font-semibold text-sm flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                        Deployed Assets ({loc?.assets?.length || 0})
                    </h2>
                    <button
                        onClick={() => navigate(`/assets/new?locationId=${encodeURIComponent(id)}&orgId=${encodeURIComponent(loc?.organizationId || loc?.org_id || '')}`)}
                        className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-semibold hover:bg-amber-500 transition shadow-sm"
                    >
                        + Deploy Asset
                    </button>
                </div>

                <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {(loc?.assets || []).map(asset => {
                        const aId = asset.id || asset._id;
                        const imgs = Array.isArray(asset?.metadata?.images) ? asset.metadata.images : [];
                        const coverSrc = imgs.length > 0 ? resolveAssetUrl(imgs[0]?.url || imgs[0]) : null;
                        return (
                            <div
                                key={aId}
                                onClick={() => navigate(`/assets/${aId}`)}
                                className="rounded-xl border border-border bg-surface-2 hover:bg-surface-3 hover:border-amber-500/40 transition cursor-pointer overflow-hidden flex flex-col"
                            >
                                {coverSrc && (
                                    <div
                                        className="relative h-40 w-full bg-surface overflow-hidden group"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setLightbox({ images: imgs, index: 0, title: asset.name || aId });
                                        }}
                                    >
                                        <img
                                            src={coverSrc}
                                            alt={imgs[0]?.caption || asset.name || aId}
                                            loading="lazy"
                                            className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                                        />
                                        <span className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-bold backdrop-blur">
                                            <Camera className="w-3 h-3" /> {imgs.length}
                                        </span>
                                    </div>
                                )}

                                {imgs.length > 1 && (
                                    <div className="flex items-center gap-1.5 px-3 pt-2.5 overflow-x-auto">
                                        {imgs.slice(0, 6).map((img, i) => {
                                            const thumb = resolveAssetUrl(img?.url || img);
                                            if (!thumb) return null;
                                            return (
                                                <button
                                                    key={img?.id || i}
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setLightbox({ images: imgs, index: i, title: asset.name || aId });
                                                    }}
                                                    className="w-11 h-8 rounded-md overflow-hidden border border-border/80 hover:border-cyan-400 shrink-0 transition"
                                                    title={img?.caption || `Photo ${i + 1}`}
                                                >
                                                    <img src={thumb} alt="" loading="lazy" className="w-full h-full object-cover" />
                                                </button>
                                            );
                                        })}
                                        {imgs.length > 6 && (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setLightbox({ images: imgs, index: 6, title: asset.name || aId });
                                                }}
                                                className="px-2 h-8 rounded-md bg-surface border border-border text-[10px] font-bold text-text-muted shrink-0"
                                            >
                                                +{imgs.length - 6}
                                            </button>
                                        )}
                                    </div>
                                )}

                                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                                    <div className="flex items-center justify-between gap-2">
                                        <h3 className="font-bold text-xs text-text truncate">{asset.name || aId}</h3>
                                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">
                                            {asset.asset_type || 'FENCE_BARRIER'}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between text-xs text-text-dim pt-2 border-t border-border/50">
                                        <span className="text-emerald-400 font-medium">{asset.status || 'OPERATIONAL'}</span>
                                        <span className="font-mono font-bold text-indigo-400 flex items-center gap-1">
                                            <Cpu className="w-3.5 h-3.5" /> {asset.devices?.length || 0} Sensors
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2 pt-1">
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); navigate(`/assets/${encodeURIComponent(aId)}/3d`); }}
                                            className="flex-1 py-1.5 rounded-lg bg-cyan-600/15 border border-cyan-500/30 text-cyan-400 text-[11px] font-semibold hover:bg-cyan-600 hover:text-white transition"
                                        >
                                            Open 3D View →
                                        </button>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); navigate(`/assets/${encodeURIComponent(aId)}`); }}
                                            className="px-3 py-1.5 rounded-lg border border-border bg-surface text-text-muted text-[11px] font-semibold hover:text-text transition"
                                        >
                                            Details
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                    {(!loc?.assets || loc.assets.length === 0) && (
                        <div className="col-span-full py-6 text-center text-xs text-text-dim">
                            No assets deployed at this location yet.
                        </div>
                    )}
                </div>
            </div>

            {lightbox && (
                <AssetImageLightbox
                    images={lightbox.images}
                    initialIndex={lightbox.index}
                    title={lightbox.title}
                    onClose={() => setLightbox(null)}
                />
            )}
        </div>
    );
}
