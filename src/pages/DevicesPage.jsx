import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap } from 'react-leaflet';
import api from '../services/api';
import wsService from '../services/websocket';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import {
    Plus,
    Search,
    Cpu,
    Battery,
    Signal,
    ChevronRight,
    LayoutGrid,
    List,
    Map as MapIcon,
    Edit3,
    X,
    Activity,
    Clock,
    Zap,
    Mountain,
    Move,
    Heart,
    MapPin,
    Radio,
    Maximize2,
    Compass,
    Layers,
    Filter,
    CheckCircle2,
    AlertTriangle,
    ShieldCheck,
    Navigation,
    Trash2
} from 'lucide-react';
import { PageListSkeleton } from '../components/Skeleton';
import FreeMapLayerControl from '../components/FreeMapLayerControl';
import {
    FREE_TILE_LAYERS,
    getDefaultFreeTile,
    createDeviceMarkerIcon,
    MapBoundsFitter,
    MapFlyTo,
    MapResizer,
    MapClickHandler
} from '../utils/mapUtils';

import {
    hasValue,
    battPctValue,
    csqPctValue,
    EVENT_COLORS as SHARED_EVENT_COLORS,
    EVENT_LABELS as SHARED_EVENT_LABELS,
    extractPacketFields
} from '../utils/telemetryFields';

const battPct = battPctValue;
const csqPct = (v) => {
    const pct = csqPctValue(v);
    return pct === null ? null : `${pct}%`;
};

const EVT_ICONS = {
    ROCKFALL: Mountain,
    IMPACT: Mountain,
    HUMAN_ACTIVITY: Activity,
    HUMAN: Activity,
    MOTION: Move,
    OTHER_EVENT: Activity,
    PERIODIC_12H: Clock,
    BOOT_STATUS: Zap,
    HEARTBEAT: Heart
};
const EVT_COLORS = SHARED_EVENT_COLORS;
const EVT_LABELS = SHARED_EVENT_LABELS;

export default function DevicesPage() {
    const [devices, setDevices] = useState([]);
    const [loading, setLoading] = useState(true);
    const [orgs, setOrgs] = useState([]);
    const [locs, setLocs] = useState([]);
    const [assets, setAssets] = useState([]);
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL');
    const [typeFilter, setTypeFilter] = useState('ALL'); // 'ALL' | 'SENSOR' | 'GATEWAY' | 'LORAWAN' | '4G'
    const [showForm, setShowForm] = useState(false);
    const [editDevice, setEditDevice] = useState(null);
    const [selectedMapDevice, setSelectedMapDevice] = useState(null);
    const [flyToCoords, setFlyToCoords] = useState(null);
    const [activeLayerId, setActiveLayerId] = useState('auto');
    const [mapPickingActive, setMapPickingActive] = useState(false);
    const [form, setForm] = useState({
        _id: '',
        name: '',
        device_type: 'SENSOR',
        dev_eui: '',
        communication_type: '4G',
        parent_gateway_id: '',
        gateway_id: '',
        gateway_region: 'IN865',
        gateway_backhaul: '4G',
        gateway_antenna_gain_dbi: '',
        gateway_range_m: '',
        organizationId: '',
        locationId: '',
        assetId: '',
        lat: '',
        lng: '',
        ratedLoadKn: '',
        description: ''
    });
    const [viewMode, setViewMode] = useState(() => localStorage.getItem('rf-device-view') || 'card');

    const { user, isOrgAdmin, canAddDevice, canRemoveDevice } = useAuth();
    const isSuperAdmin = user?.role === 'SUPER_ADMIN';
    const { resolvedTheme } = useTheme();
    const navigate = useNavigate();
    const isDark = resolvedTheme === 'dark';

    function loadDevices() {
        api.devices
            .getAll()
            .then((d) => {
                const normalized = (d.devices || []).map((item) => ({
                    ...item,
                    _id: item._id || item.id,
                    id: item.id || item._id,
                    organizationId: item.organizationId || item.org_id,
                    assetId: item.assetId || item.asset_id,
                    lat: item.lat != null && !isNaN(Number(item.lat)) ? Number(item.lat) : null,
                    lng: item.lng != null && !isNaN(Number(item.lng)) ? Number(item.lng) : null,
                    lastSeen: item.lastSeen || item.last_seen || item.lastEvent?.timestamp || item.ts || item.timestamp || null
                }));
                setDevices(normalized);
                setLoading(false);
            })
            .catch((e) => {
                console.error(e);
                setLoading(false);
            });
    }

    function loadOrgs() {
        api.organizations
            .getAll()
            .then((d) => {
                const normalized = (d.organizations || []).map((item) => ({
                    ...item,
                    _id: item._id || item.id,
                    id: item.id || item._id
                }));
                setOrgs(normalized);
            })
            .catch(() => { });
    }

    function loadLocs() {
        api.locations
            .getAll()
            .then((d) => {
                const normalized = (d.locations || []).map((item) => ({
                    ...item,
                    _id: item._id || item.id,
                    id: item.id || item._id,
                    organizationId: item.organizationId || item.org_id
                }));
                setLocs(normalized);
            })
            .catch(() => { });
    }

    function loadAssets() {
        api.assets
            .getInventory()
            .then((d) => {
                setAssets(d.assets || []);
            })
            .catch(() => { });
    }

    useEffect(() => {
        loadDevices();
        loadOrgs();
        loadLocs();
        loadAssets();

        wsService.connect('/ws/dashboard');
        const unsub = wsService.on('device_update', (msg) => {
            const raw = msg.data || {};
            const parsed = extractPacketFields(raw);
            const devId = msg.deviceId || raw.device_id || raw.uid;
            if (!devId) return;
            const liveTs = parsed.timestamp || msg.timestamp || new Date().toISOString();
            setDevices((prev) =>
                prev.map((dev) =>
                    dev._id === devId || dev.id === devId
                        ? {
                            ...dev,
                            status: dev.status === 'ALERT' ? 'ALERT' : 'ONLINE',
                            ...(hasValue(parsed.battery) ? { battery: parsed.battery } : {}),
                            ...(hasValue(parsed.csq) ? { csq: parsed.csq } : {}),
                            ...(hasValue(parsed.rssi) ? { rssi: parsed.rssi } : {}),
                            ...(hasValue(parsed.snr) ? { snr: parsed.snr } : {}),
                            ...(hasValue(parsed.f_port) ? { f_port: parsed.f_port } : {}),
                            ...(hasValue(parsed.x_g) ? { x_g: parsed.x_g } : {}),
                            ...(hasValue(parsed.y_g) ? { y_g: parsed.y_g } : {}),
                            ...(hasValue(parsed.z_g) ? { z_g: parsed.z_g } : {}),
                            ...(hasValue(parsed.roll_deg) ? { roll_deg: parsed.roll_deg } : {}),
                            ...(hasValue(parsed.pitch_deg) ? { pitch_deg: parsed.pitch_deg } : {}),
                            ...(hasValue(parsed.dropped_packets) ? { dropped_packets: parsed.dropped_packets } : {}),
                            ...(hasValue(parsed.packet_type) ? { lastPacketType: parsed.packet_type } : {}),
                            ...(hasValue(parsed.sequence) ? { lastSequence: parsed.sequence } : {}),
                            lastSeen: liveTs,
                            lastEvent: {
                                ...(dev.lastEvent || {}),
                                ...parsed,
                                type: parsed.packet_type || parsed.event_type || dev.lastEvent?.type,
                                timestamp: liveTs
                            }
                        }
                        : dev
                )
            );
        });

        return () => {
            unsub();
        };
    }, []);

    const toggleView = (mode) => {
        setViewMode(mode);
        localStorage.setItem('rf-device-view', mode);
    };

    const resetForm = () => {
        setForm({
            _id: '',
            name: '',
            device_type: 'SENSOR',
            dev_eui: '',
            communication_type: '4G',
            parent_gateway_id: '',
            gateway_id: '',
            gateway_region: 'IN865',
            gateway_backhaul: '4G',
            gateway_antenna_gain_dbi: '',
            gateway_range_m: '',
            organizationId: '',
            locationId: '',
            assetId: '',
            lat: '',
            lng: '',
            ratedLoadKn: '',
            description: ''
        });
        setMapPickingActive(false);
    };

    const closeForm = () => {
        setShowForm(false);
        setEditDevice(null);
        resetForm();
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        const isGateway = form.device_type === 'GATEWAY';
        const isLora = !isGateway && form.communication_type === 'LORAWAN';
        try {
            await api.devices.create({
                _id: form._id,
                id: form._id,
                name: form.name,
                device_type: isGateway ? 'GATEWAY' : 'SENSOR',
                communication_type: isGateway ? 'LORAWAN' : (form.communication_type || '4G'),
                dev_eui: isLora ? (form.dev_eui || null) : null,
                parent_gateway_id: isLora ? (form.parent_gateway_id || null) : null,
                gateway_id: isGateway
                    ? (form.gateway_id || form._id || null)
                    : (isLora ? (form.parent_gateway_id || null) : null),
                gateway_region: isGateway ? (form.gateway_region || null) : null,
                gateway_backhaul: isGateway ? (form.gateway_backhaul || null) : null,
                gateway_antenna_gain_dbi: isGateway && form.gateway_antenna_gain_dbi !== '' ? Number(form.gateway_antenna_gain_dbi) : null,
                gateway_range_m: isGateway && form.gateway_range_m !== '' ? Number(form.gateway_range_m) : null,
                organizationId: form.organizationId || null,
                locationId: form.locationId || null,
                asset_id: isGateway ? null : (form.assetId || null),
                assetId: isGateway ? null : (form.assetId || null),
                lat: form.lat !== '' ? parseFloat(form.lat) : null,
                lng: form.lng !== '' ? parseFloat(form.lng) : null,
                ratedLoadKn: isGateway || form.ratedLoadKn === '' ? null : Number(form.ratedLoadKn),
                description: form.description
            });
            closeForm();
            loadDevices();
        } catch (err) {
            alert(err.message);
        }
    };

    const handleEditClick = (d, e) => {
        if (e) e.stopPropagation();
        const devId = d._id || d.id;
        setEditDevice(devId);
        setShowForm(true);
        setForm({
            _id: devId,
            name: d.name,
            device_type: d.device_type || d.deviceType || 'SENSOR',
            dev_eui: d.dev_eui || d.devEui || '',
            communication_type: d.communication_type || d.communicationType || 'HYBRID',
            parent_gateway_id: d.parent_gateway_id || d.parentGatewayId || d.gateway_id || '',
            gateway_id: d.gateway_id || '',
            gateway_region: d.gateway_region || d.gatewayRegion || 'IN865',
            gateway_backhaul: d.gateway_backhaul || d.gatewayBackhaul || '4G',
            gateway_antenna_gain_dbi: d.gateway_antenna_gain_dbi ?? d.gatewayAntennaGainDbi ?? '',
            gateway_range_m: d.gateway_range_m ?? d.gatewayRangeM ?? '',
            organizationId: d.organizationId || d.org_id || '',
            locationId: d.locationId || d.location_id || '',
            assetId: d.assetId || d.asset_id || '',
            lat: d.lat ?? '',
            lng: d.lng ?? '',
            ratedLoadKn: d.ratedLoadKn ?? '',
            description: d.description || ''
        });
    };

    const handleUpdate = async (e) => {
        e.preventDefault();
        const isGateway = form.device_type === 'GATEWAY';
        const isLora = !isGateway && form.communication_type === 'LORAWAN';
        try {
            const {
                name, dev_eui, communication_type, parent_gateway_id,
                gateway_id, gateway_region, gateway_backhaul, gateway_antenna_gain_dbi, gateway_range_m,
                organizationId, locationId, assetId, lat, lng, ratedLoadKn, description
            } = form;
            await api.devices.update(editDevice, {
                name,
                device_type: isGateway ? 'GATEWAY' : 'SENSOR',
                communication_type: isGateway ? 'LORAWAN' : (communication_type || '4G'),
                dev_eui: isLora ? (dev_eui || null) : null,
                parent_gateway_id: isLora ? (parent_gateway_id || null) : null,
                gateway_id: isGateway
                    ? (gateway_id || editDevice || null)
                    : (isLora ? (parent_gateway_id || null) : null),
                gateway_region: isGateway ? (gateway_region || null) : null,
                gateway_backhaul: isGateway ? (gateway_backhaul || null) : null,
                gateway_antenna_gain_dbi: isGateway && gateway_antenna_gain_dbi !== '' ? Number(gateway_antenna_gain_dbi) : null,
                gateway_range_m: isGateway && gateway_range_m !== '' ? Number(gateway_range_m) : null,
                organizationId: organizationId || null,
                locationId: locationId || null,
                asset_id: isGateway ? null : (assetId || null),
                assetId: isGateway ? null : (assetId || null),
                lat: lat !== '' ? parseFloat(lat) : null,
                lng: lng !== '' ? parseFloat(lng) : null,
                ratedLoadKn: isGateway || ratedLoadKn === '' ? null : Number(ratedLoadKn),
                description
            });
            closeForm();
            loadDevices();
        } catch (err) {
            alert(err.message);
        }
    };

    const handleDelete = async (devId, e) => {
        if (e) e.stopPropagation();
        if (!isSuperAdmin) return;
        if (!confirm(`Are you sure you want to permanently delete device "${devId}"? This cannot be undone.`)) return;
        try {
            await api.devices.remove(devId);
            if (selectedMapDevice?._id === devId) setSelectedMapDevice(null);
            loadDevices();
        } catch (err) {
            alert(err.message);
        }
    };

    const availableGateways = useMemo(() => {
        return devices.filter((d) => String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY');
    }, [devices]);

    // Filtered devices based on search query, type filter, and status filter
    const filtered = useMemo(() => {
        return devices.filter((d) => {
            const idStr = String(d._id || d.id || '').toLowerCase();
            const devEuiStr = String(d.dev_eui || d.devEui || '').toLowerCase();
            const nameStr = String(d.name || '').toLowerCase();
            const locStr = String(d.location || d.locationId || '').toLowerCase();
            const searchStr = String(search || '').toLowerCase();
            const matchesSearch = idStr.includes(searchStr) || devEuiStr.includes(searchStr) || nameStr.includes(searchStr) || locStr.includes(searchStr);
            const matchesStatus = statusFilter === 'ALL' || d.status === statusFilter;
            const dType = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase();
            const comm = String(d.communication_type || d.communicationType || '').toUpperCase();
            const matchesType = typeFilter === 'ALL'
                || (typeFilter === 'GATEWAY' && dType === 'GATEWAY')
                || (typeFilter === 'SENSOR' && dType !== 'GATEWAY')
                || (typeFilter === 'LORAWAN' && comm === 'LORAWAN')
                || (typeFilter === '4G' && (comm === '4G' || comm === 'HTTP'));
            return matchesSearch && matchesStatus && matchesType;
        });
    }, [devices, search, statusFilter, typeFilter]);

    // Active Free Basemap Tile Layer
    const activeTileLayer = useMemo(() => {
        if (activeLayerId === 'auto') {
            return getDefaultFreeTile(isDark);
        }
        return FREE_TILE_LAYERS[activeLayerId] || getDefaultFreeTile(isDark);
    }, [activeLayerId, isDark]);

    // Devices with valid coordinates for map plotting
    const mappedDevices = useMemo(() => {
        return filtered.filter((d) => d.lat != null && d.lng != null && !isNaN(Number(d.lat)) && !isNaN(Number(d.lng)));
    }, [filtered]);

    // Map Center calculation
    const mapCenter = useMemo(() => {
        if (mappedDevices.length > 0) {
            const avgLat = mappedDevices.reduce((sum, d) => sum + Number(d.lat), 0) / mappedDevices.length;
            const avgLng = mappedDevices.reduce((sum, d) => sum + Number(d.lng), 0) / mappedDevices.length;
            return [avgLat, avgLng];
        }
        return [18.272, 83.078]; // Default site coordinates
    }, [mappedDevices]);

    if (loading) return <PageListSkeleton cardCount={6} />;

    const onlineCount = devices.filter((d) => d.status === 'ONLINE').length;
    const alertCount = devices.filter((d) => d.status === 'ALERT').length;

    const inputCls = `w-full px-3 py-2 bg-surface-2 border border-border rounded-xl text-xs focus:outline-none transition ${isDark ? 'text-white focus:border-white' : 'text-[#111] focus:border-[#111]'
        }`;

    return (
        <div className="space-y-6">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight">Devices & Sensors</h1>
                    <p className="text-text-muted text-sm mt-1">
                        {devices.length} IoT telemetry sensors & Asset load monitoring nodes
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    {canAddDevice && (
                        <button
                            onClick={() => {
                                setShowForm(!showForm);
                                setEditDevice(null);
                                resetForm();
                            }}
                            className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition shadow-sm ${isDark ? 'bg-white text-black hover:bg-[#ddd]' : 'bg-[#111] text-white hover:bg-[#333]'
                                }`}
                        >
                            <Plus className="w-4 h-4" /> Add Device
                        </button>
                    )}
                </div>
            </div>

            {/* Create / Edit Form Card (clean, dynamic inputs based on Device Type & Connectivity) */}
            {(showForm || editDevice) && (() => {
                const isGateway = form.device_type === 'GATEWAY';
                const isLora = !isGateway && form.communication_type === 'LORAWAN';
                const isLegacyComm = !isGateway && ['HTTP', 'MQTT', 'HYBRID'].includes(form.communication_type);

                return (
                    <form
                        onSubmit={editDevice ? handleUpdate : handleCreate}
                        className="bg-surface border border-border rounded-2xl p-4 md:p-6 shadow-md transition-all duration-300 space-y-5"
                    >
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className={`w-9 h-9 rounded-xl flex items-center justify-center border ${isGateway ? 'bg-cyan-500/10 border-cyan-500/30' : 'bg-indigo-500/10 border-indigo-500/20'}`}>
                                    {isGateway ? <Radio className="w-4 h-4 text-cyan-400" /> : <Cpu className="w-4 h-4 text-indigo-500" />}
                                </div>
                                <div>
                                    <h3 className="font-semibold text-sm">
                                        {editDevice
                                            ? (isGateway ? 'Edit LoRaWAN Gateway' : 'Edit IoT Sensor')
                                            : (isGateway ? 'Register New LoRaWAN Gateway' : 'Register New IoT Sensor')}
                                    </h3>
                                    <p className="text-[11px] text-text-dim">
                                        {isGateway
                                            ? 'Configure gateway EUI, frequency band, backhaul & placement'
                                            : (isLora ? 'Configure LoRaWAN sensor, DevEUI & linked gateway' : 'Configure 4G cellular sensor & site placement')}
                                    </p>
                                </div>
                            </div>
                            <button type="button" onClick={closeForm} className="p-1.5 hover:bg-surface-3 rounded-lg text-text-dim hover:text-text">
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        {/* Step 1: Device Type, ID & Name */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                            <div>
                                <label className="block text-xs font-semibold text-text-muted mb-1.5">Device Type</label>
                                <div className="grid grid-cols-2 gap-1.5 bg-surface-2 p-1 rounded-xl border border-border">
                                    <button
                                        type="button"
                                        onClick={() => setForm((p) => ({
                                            ...p,
                                            device_type: 'SENSOR',
                                            communication_type: p.communication_type || '4G'
                                        }))}
                                        className={`py-1.5 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 ${!isGateway ? 'bg-indigo-600 text-white shadow' : 'text-text-muted hover:text-text'}`}
                                    >
                                        <Cpu className="w-3.5 h-3.5" /> Sensor
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setForm((p) => ({
                                            ...p,
                                            device_type: 'GATEWAY',
                                            communication_type: 'LORAWAN',
                                            assetId: '',
                                            parent_gateway_id: '',
                                            ratedLoadKn: ''
                                        }))}
                                        className={`py-1.5 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 ${isGateway ? 'bg-cyan-600 text-white shadow' : 'text-text-muted hover:text-text'}`}
                                    >
                                        <Radio className="w-3.5 h-3.5" /> Gateway
                                    </button>
                                </div>
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-text-muted mb-1.5 flex items-center justify-between">
                                    <span>{isGateway ? 'Gateway ID' : 'Device / Hardware ID'}</span>
                                    <span className="text-[10px] text-amber-500 font-normal">Required</span>
                                </label>
                                <input
                                    type="text"
                                    placeholder={isGateway ? 'e.g. GW_SITE_01' : 'e.g. TECHA101, NODE_A1'}
                                    value={form._id}
                                    onChange={(e) => setForm((p) => ({ ...p, _id: e.target.value }))}
                                    required
                                    disabled={!!editDevice}
                                    className={`${inputCls} font-mono ${editDevice ? 'opacity-50 cursor-not-allowed' : ''}`}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-text-muted mb-1.5 flex items-center justify-between">
                                    <span>{isGateway ? 'Gateway Name' : 'Sensor Name'}</span>
                                    <span className="text-[10px] text-amber-500 font-normal">Required</span>
                                </label>
                                <input
                                    type="text"
                                    placeholder={isGateway ? 'e.g. Ridge LoRaWAN Gateway 01' : 'e.g. Catch Fence Sensor 01'}
                                    value={form.name}
                                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                                    required
                                    className={inputCls}
                                />
                            </div>
                        </div>

                        {/* Step 2: Connectivity-specific inputs ONLY */}
                        {!isGateway ? (
                            <div className="rounded-xl border border-border bg-surface-2/40 p-4 space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">Connectivity</span>
                                    <div className="flex items-center gap-1.5 bg-surface p-1 rounded-xl border border-border">
                                        <button
                                            type="button"
                                            onClick={() => setForm((p) => ({ ...p, communication_type: '4G', dev_eui: '', parent_gateway_id: '' }))}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${form.communication_type === '4G' || isLegacyComm ? 'bg-emerald-600 text-white shadow' : 'text-text-muted hover:text-text'}`}
                                        >
                                            4G Cellular
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setForm((p) => ({ ...p, communication_type: 'LORAWAN' }))}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${isLora ? 'bg-cyan-600 text-white shadow' : 'text-text-muted hover:text-text'}`}
                                        >
                                            <Radio className="w-3.5 h-3.5" /> LoRaWAN
                                        </button>
                                    </div>
                                </div>

                                {isLegacyComm && (
                                    <p className="text-[11px] text-text-dim">
                                        Legacy protocol active: <b className="text-text">{form.communication_type}</b> (will stay intact unless switched to 4G or LoRaWAN).
                                    </p>
                                )}

                                {isLora && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                                        <div>
                                            <label className="block text-xs text-text-muted mb-1.5">DevEUI (LoRaWAN)</label>
                                            <input
                                                type="text"
                                                placeholder="e.g. 0080e115051533cd"
                                                value={form.dev_eui}
                                                onChange={(e) => setForm((p) => ({ ...p, dev_eui: e.target.value }))}
                                                className={`${inputCls} font-mono`}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs text-text-muted mb-1.5 flex items-center justify-between">
                                                <span>Select LoRaWAN Gateway</span>
                                                <span className="text-[10px] text-cyan-400">Optional</span>
                                            </label>
                                            <select
                                                value={form.parent_gateway_id}
                                                onChange={(e) => setForm((p) => ({ ...p, parent_gateway_id: e.target.value }))}
                                                className={inputCls}
                                            >
                                                <option value="">No Gateway (Direct / Unlinked)</option>
                                                {availableGateways.map((gw) => {
                                                    const gwVal = gw.gateway_id || gw.dev_eui || gw._id || gw.id;
                                                    return (
                                                        <option key={gw._id || gw.id} value={gwVal}>
                                                            {gw.name} ({gwVal})
                                                        </option>
                                                    );
                                                })}
                                            </select>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-4 space-y-3">
                                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-1.5">
                                    <Radio className="w-3.5 h-3.5" /> Gateway Information
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                                    <div>
                                        <label className="block text-xs text-text-muted mb-1.5">Gateway EUI / ID</label>
                                        <input
                                            type="text"
                                            placeholder="e.g. a84041ffff289198"
                                            value={form.gateway_id}
                                            onChange={(e) => setForm((p) => ({ ...p, gateway_id: e.target.value }))}
                                            className={`${inputCls} font-mono`}
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs text-text-muted mb-1.5">Region / Band</label>
                                        <select
                                            value={form.gateway_region}
                                            onChange={(e) => setForm((p) => ({ ...p, gateway_region: e.target.value }))}
                                            className={inputCls}
                                        >
                                            {['IN865', 'EU868', 'US915', 'AS923', 'AU915', 'KR920'].map((r) => (
                                                <option key={r} value={r}>{r}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs text-text-muted mb-1.5">Backhaul</label>
                                        <select
                                            value={form.gateway_backhaul}
                                            onChange={(e) => setForm((p) => ({ ...p, gateway_backhaul: e.target.value }))}
                                            className={inputCls}
                                        >
                                            <option value="4G">4G / LTE</option>
                                            <option value="ETHERNET">Ethernet</option>
                                            <option value="WIFI">Wi-Fi</option>
                                            <option value="FIBER">Fiber</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs text-text-muted mb-1.5">Antenna Gain (dBi)</label>
                                        <input
                                            type="number"
                                            step="0.1"
                                            placeholder="e.g. 5.8"
                                            value={form.gateway_antenna_gain_dbi}
                                            onChange={(e) => setForm((p) => ({ ...p, gateway_antenna_gain_dbi: e.target.value }))}
                                            className={inputCls}
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs text-text-muted mb-1.5">Coverage Range (m)</label>
                                        <input
                                            type="number"
                                            step="10"
                                            placeholder="e.g. 1500"
                                            value={form.gateway_range_m}
                                            onChange={(e) => setForm((p) => ({ ...p, gateway_range_m: e.target.value }))}
                                            className={inputCls}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Step 3: Organization, Placement & Coordinates */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                            <div>
                                <label className="block text-xs font-semibold text-text-muted mb-1.5 flex items-center justify-between">
                                    <span>Organization</span>
                                    <span className="text-[10px] text-amber-500 font-normal">Required</span>
                                </label>
                                <select
                                    value={form.organizationId}
                                    onChange={(e) => setForm((p) => ({ ...p, organizationId: e.target.value, locationId: '' }))}
                                    required
                                    className={inputCls}
                                >
                                    <option value="">Select Organization</option>
                                    {orgs.map((o) => (
                                        <option key={o._id} value={o._id}>{o.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs text-text-muted mb-1.5">Location (Site)</label>
                                <select
                                    value={form.locationId}
                                    onChange={(e) => {
                                        const locId = e.target.value;
                                        const locObj = locs.find((l) => l._id === locId);
                                        setForm((p) => ({
                                            ...p,
                                            locationId: locId,
                                            lat: p.lat || (locObj?.lat ? String(locObj.lat) : ''),
                                            lng: p.lng || (locObj?.lng ? String(locObj.lng) : '')
                                        }));
                                    }}
                                    className={inputCls}
                                >
                                    <option value="">Select Location</option>
                                    {locs
                                        .filter((l) => !form.organizationId || l.organizationId === form.organizationId)
                                        .map((l) => (
                                            <option key={l._id} value={l._id}>{l.name}</option>
                                        ))}
                                </select>
                            </div>
                            {!isGateway && (
                                <div>
                                    <label className="block text-xs text-text-muted mb-1.5">Mounted Asset</label>
                                    <select
                                        value={form.assetId}
                                        onChange={(e) => {
                                            const aId = e.target.value;
                                            const matched = assets.find((a) => (a.id || a._id) === aId);
                                            setForm((p) => ({
                                                ...p,
                                                assetId: aId,
                                                locationId: matched?.location_id || matched?.locationId || p.locationId,
                                                organizationId: matched?.org_id || matched?.organizationId || p.organizationId
                                            }));
                                        }}
                                        className={inputCls}
                                    >
                                        <option value="">Standalone (No Asset)</option>
                                        {assets.map((a) => (
                                            <option key={a.id || a._id} value={a.id || a._id}>
                                                {a.name} ({a.asset_type || 'Barrier'})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                            <div>
                                <label className="block text-xs text-text-muted mb-1.5">Latitude</label>
                                <input
                                    type="number"
                                    step="any"
                                    placeholder="e.g. 23.4431"
                                    value={form.lat}
                                    onChange={(e) => setForm((p) => ({ ...p, lat: e.target.value }))}
                                    className={inputCls}
                                />
                            </div>
                            <div>
                                <label className="block text-xs text-text-muted mb-1.5">Longitude</label>
                                <input
                                    type="number"
                                    step="any"
                                    placeholder="e.g. 85.1221"
                                    value={form.lng}
                                    onChange={(e) => setForm((p) => ({ ...p, lng: e.target.value }))}
                                    className={inputCls}
                                />
                            </div>
                            {!isGateway && (
                                <div>
                                    <label className="block text-xs text-text-muted mb-1.5">Rated Load (kN)</label>
                                    <input
                                        type="number"
                                        step="any"
                                        placeholder="Optional (e.g. 500)"
                                        value={form.ratedLoadKn}
                                        onChange={(e) => setForm((p) => ({ ...p, ratedLoadKn: e.target.value }))}
                                        className={inputCls}
                                    />
                                </div>
                            )}
                            <div className={isGateway ? 'sm:col-span-2 md:col-span-3' : 'sm:col-span-2 md:col-span-3'}>
                                <label className="block text-xs text-text-muted mb-1.5">Description / Notes</label>
                                <input
                                    type="text"
                                    placeholder={isGateway ? 'Gateway mounting notes, tower height, SIM details…' : 'Sensor description / installation notes…'}
                                    value={form.description}
                                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                                    className={inputCls}
                                />
                            </div>
                        </div>

                        <div className="flex items-center justify-between pt-3 border-t border-border/50">
                            <span className="text-[11px] text-text-dim flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-indigo-400" />
                                Only fields needed for the selected type & connectivity are shown
                            </span>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={closeForm}
                                    className="px-4 py-2 border border-border rounded-xl text-xs font-semibold hover:bg-surface-3 transition"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className={`px-5 py-2 rounded-xl text-xs font-semibold transition ${
                                        isGateway
                                            ? 'bg-cyan-600 text-white hover:bg-cyan-500'
                                            : (isDark ? 'bg-white text-black hover:bg-[#ddd]' : 'bg-[#111] text-white hover:bg-[#333]')
                                    }`}
                                >
                                    {editDevice
                                        ? 'Save Changes'
                                        : (isGateway ? 'Create Gateway' : 'Create Sensor')}
                                </button>
                            </div>
                        </div>
                    </form>
                );
            })()}

            {/* Toolbar: Search, Status Filters, View Mode Switcher */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                <div className="flex flex-1 items-center gap-3">
                    <div className="relative flex-1 max-w-md">
                        <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-text-dim" />
                        <input
                            type="text"
                            placeholder="Search devices by name, ID, or site..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full pl-10 pr-4 py-2.5 bg-surface border border-border rounded-xl text-xs focus:outline-none focus:border-border transition"
                        />
                    </div>

                    {/* Type Filter Badges (Sensors / Gateways / 4G / LoRaWAN) */}
                    <div className="hidden lg:flex items-center gap-1 bg-surface border border-border rounded-xl p-1">
                        {[
                            ['ALL', 'All'],
                            ['SENSOR', 'Sensors'],
                            ['GATEWAY', 'Gateways'],
                            ['LORAWAN', 'LoRaWAN'],
                            ['4G', '4G']
                        ].map(([val, lbl]) => (
                            <button
                                key={val}
                                onClick={() => setTypeFilter(val)}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition ${typeFilter === val
                                    ? (val === 'GATEWAY' ? 'bg-cyan-600 text-white' : isDark ? 'bg-white/15 text-white' : 'bg-slate-900 text-white')
                                    : 'text-text-muted hover:text-text'
                                    }`}
                            >
                                {lbl}
                            </button>
                        ))}
                    </div>

                    {/* Status Filter Badges */}
                    <div className="hidden sm:flex items-center gap-1 bg-surface border border-border rounded-xl p-1">
                        {['ALL', 'ONLINE', 'OFFLINE', 'ALERT', 'MAINTENANCE'].map((st) => (
                            <button
                                key={st}
                                onClick={() => setStatusFilter(st)}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition ${statusFilter === st
                                    ? isDark
                                        ? 'bg-white/15 text-white'
                                        : 'bg-slate-900 text-white'
                                    : 'text-text-muted hover:text-text'
                                    }`}
                            >
                                {st}
                            </button>
                        ))}
                    </div>
                </div>

                {/* View Mode Switcher: Cards, Table, Map */}
                <div className="flex items-center bg-surface border border-border rounded-xl overflow-hidden self-end md:self-auto p-0.5 shadow-sm">
                    <button
                        onClick={() => toggleView('card')}
                        className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition ${viewMode === 'card'
                            ? isDark
                                ? 'bg-white text-black shadow-sm'
                                : 'bg-[#111] text-white shadow-sm'
                            : 'text-text-muted hover:text-text'
                            }`}
                        title="Card Grid View"
                    >
                        <LayoutGrid className="w-3.5 h-3.5" /> Cards
                    </button>
                    <button
                        onClick={() => toggleView('table')}
                        className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition ${viewMode === 'table'
                            ? isDark
                                ? 'bg-white text-black shadow-sm'
                                : 'bg-[#111] text-white shadow-sm'
                            : 'text-text-muted hover:text-text'
                            }`}
                        title="Detailed Table View"
                    >
                        <List className="w-3.5 h-3.5" /> Table
                    </button>
                    <button
                        onClick={() => toggleView('map')}
                        className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition ${viewMode === 'map'
                            ? isDark
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'bg-indigo-600 text-white shadow-sm'
                            : 'text-text-muted hover:text-text'
                            }`}
                        title="Interactive Free Map View"
                    >
                        <MapIcon className="w-3.5 h-3.5" /> Map View
                        <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    </button>
                </div>
            </div>

            {/* ===================== MAP VIEW ===================== */}
            {viewMode === 'map' && (
                <div className="bg-surface border border-border rounded-2xl overflow-hidden shadow-lg flex flex-col md:flex-row min-h-[620px] h-[720px] relative">
                    {/* Left Device Navigation List */}
                    <div className="w-full md:w-80 lg:w-96 border-b md:border-b-0 md:border-r border-border flex flex-col shrink-0 bg-surface-2/30">
                        <div className="p-3.5 border-b border-border flex items-center justify-between bg-surface">
                            <div className="flex items-center gap-2">
                                <Radio className="w-4 h-4 text-indigo-400" />
                                <span className="font-semibold text-xs">Sensors ({filtered.length})</span>
                            </div>
                            <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                                {mappedDevices.length} on Map
                            </span>
                        </div>

                        <div className="flex-1 overflow-y-auto divide-y divide-border/40 p-2 space-y-1">
                            {filtered.map((d) => {
                                const dId = d._id || d.id;
                                const isSelected = selectedMapDevice?._id === dId;
                                const bat = battPct(d.battery, d.battery_mv);
                                const sig = d.csq != null ? Math.round((d.csq / 31) * 100) : null;
                                const hasCoords = d.lat != null && d.lng != null && !isNaN(Number(d.lat)) && !isNaN(Number(d.lng));

                                return (
                                    <div
                                        key={dId}
                                        onClick={() => {
                                            setSelectedMapDevice(d);
                                            if (hasCoords) {
                                                setFlyToCoords({ lat: Number(d.lat), lng: Number(d.lng) });
                                            }
                                        }}
                                        className={`p-3 rounded-xl cursor-pointer transition-all ${isSelected
                                            ? isDark
                                                ? 'bg-indigo-600/20 border border-indigo-500/40'
                                                : 'bg-indigo-50 border border-indigo-200'
                                            : 'hover:bg-surface-2 border border-transparent'
                                            }`}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <span
                                                        className={`w-2 h-2 rounded-full ${d.status === 'ONLINE'
                                                            ? 'bg-emerald-500'
                                                            : d.status === 'ALERT'
                                                                ? 'bg-red-500 animate-pulse'
                                                                : d.status === 'MAINTENANCE'
                                                                    ? 'bg-amber-500'
                                                                    : 'bg-slate-400'
                                                            }`}
                                                    />
                                                    <p className="font-bold text-xs truncate">{d.name}</p>
                                                </div>
                                                <p className="text-[10px] font-mono text-text-dim truncate mt-0.5">{dId}</p>
                                            </div>
                                            {hasCoords ? (
                                                <span className="text-[10px] text-indigo-400 flex items-center gap-0.5 shrink-0">
                                                    <Navigation className="w-3 h-3" /> Pin
                                                </span>
                                            ) : (
                                                <span className="text-[10px] text-text-dim shrink-0">No GPS</span>
                                            )}
                                        </div>

                                        <div className="flex items-center justify-between text-[11px] text-text-muted mt-2 pt-2 border-t border-border/30 gap-2 flex-wrap">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                {bat != null && (
                                                    <span className="flex items-center gap-1">
                                                        <Battery className="w-3 h-3 text-text-dim" /> {bat}%
                                                    </span>
                                                )}
                                                {sig != null && (
                                                    <span className="flex items-center gap-1">
                                                        <Signal className="w-3 h-3 text-text-dim" /> {sig}%
                                                    </span>
                                                )}
                                                {hasValue(d.rssi) && (
                                                    <span className="flex items-center gap-1 font-mono text-[10px]">
                                                        <Radio className="w-3 h-3 text-indigo-400" /> {d.rssi} dBm
                                                    </span>
                                                )}
                                                {hasValue(d.lastEvent?.peak_g) && (
                                                    <span className="font-mono text-[10px] text-warning">{Number(d.lastEvent.peak_g).toFixed(2)} G</span>
                                                )}
                                            </div>
                                            {d.lastEvent?.type && (
                                                <span className="text-[10px] text-text-dim">{d.lastEvent.type}</span>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}

                            {filtered.length === 0 && (
                                <p className="text-center text-xs text-text-dim py-8">No matching sensors found</p>
                            )}
                        </div>

                        {/* Quick Map Controls Summary Footer */}
                        <div className="p-3 border-t border-border bg-surface text-[11px] flex items-center justify-between text-text-muted">
                            <span>Online: <b className="text-emerald-400">{onlineCount}</b></span>
                            <span>Alerts: <b className="text-danger">{alertCount}</b></span>
                            <button
                                type="button"
                                onClick={() => {
                                    if (mappedDevices.length > 0) {
                                        setFlyToCoords({ lat: mapCenter[0], lng: mapCenter[1], zoom: 12 });
                                    }
                                }}
                                className="text-indigo-400 hover:underline flex items-center gap-1"
                            >
                                <Compass className="w-3.5 h-3.5" /> Center Map
                            </button>
                        </div>
                    </div>

                    {/* Interactive Leaflet Map Container */}
                    <div className="flex-1 relative w-full h-full bg-surface-2 map-container-isolated">
                        {/* Free Map Tile Layer Selector */}
                        <FreeMapLayerControl
                            currentLayerId={activeLayerId}
                            onSelectLayer={setActiveLayerId}
                            isDark={isDark}
                            position="top-right"
                        />

                        {/* Map View */}
                        <MapContainer
                            key={`${resolvedTheme}-${activeLayerId}`}
                            center={mapCenter}
                            zoom={12}
                            style={{ height: '100%', width: '100%' }}
                            attributionControl={false}
                        >
                            <TileLayer
                                url={activeTileLayer.url}
                                attribution={activeTileLayer.attribution}
                                maxZoom={activeTileLayer.maxZoom || 19}
                                subdomains={activeTileLayer.subdomains || 'abc'}
                            />
                            <MapResizer />
                            {flyToCoords && (
                                <MapFlyTo lat={flyToCoords.lat} lng={flyToCoords.lng} zoom={flyToCoords.zoom || 15} />
                            )}
                            <MapBoundsFitter
                                points={mappedDevices.map((d) => ({ lat: d.lat, lng: d.lng }))}
                                maxZoom={15}
                            />

                            {/* Render Mapped Device Markers */}
                            {mappedDevices.map((d) => {
                                const dId = d._id || d.id;
                                const isSelected = selectedMapDevice?._id === dId;
                                const isAlert = d.status === 'ALERT';
                                const evtType = d.lastEvent?.type;
                                const icon = createDeviceMarkerIcon({
                                    status: d.status,
                                    isDark,
                                    eventType: evtType,
                                    selected: isSelected,
                                    size: isSelected ? 38 : 32
                                });

                                return (
                                    <Marker
                                        key={dId}
                                        position={[Number(d.lat), Number(d.lng)]}
                                        icon={icon}
                                        eventHandlers={{
                                            click: () => {
                                                setSelectedMapDevice(d);
                                            }
                                        }}
                                    >
                                        <Popup>
                                            <div className="p-1 min-w-[200px]" style={{ color: '#111' }}>
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="font-bold text-xs text-slate-900">{d.name}</span>
                                                    <span
                                                        className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${d.status === 'ONLINE'
                                                            ? 'bg-emerald-100 text-emerald-800'
                                                            : d.status === 'ALERT'
                                                                ? 'bg-red-100 text-red-800'
                                                                : 'bg-amber-100 text-amber-800'
                                                            }`}
                                                    >
                                                        {d.status}
                                                    </span>
                                                </div>
                                                <p className="text-[10px] font-mono text-slate-500 mt-0.5">{dId}</p>

                                                <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-slate-200 text-[11px] text-slate-700">
                                                    {battPct(d.battery, d.battery_mv) != null && <div>Battery: <b>{battPct(d.battery, d.battery_mv)}%</b></div>}
                                                    {csqPct(d.csq) != null && <div>Signal: <b>{csqPct(d.csq)}</b></div>}
                                                    {hasValue(d.rssi) && <div>RSSI: <b>{d.rssi} dBm</b></div>}
                                                    {hasValue(d.snr) && <div>SNR: <b>{Number(d.snr).toFixed(1)} dB</b></div>}
                                                    {d.lastEvent?.type && <div>Event: <b>{d.lastEvent.type}</b></div>}
                                                    {hasValue(d.lastEvent?.peak_g) && <div>Peak G: <b>{Number(d.lastEvent.peak_g).toFixed(3)}</b></div>}
                                                    {hasValue(d.roll_deg) && <div>Roll: <b>{Number(d.roll_deg).toFixed(1)}°</b></div>}
                                                    {hasValue(d.pitch_deg) && <div>Pitch: <b>{Number(d.pitch_deg).toFixed(1)}°</b></div>}
                                                </div>

                                                <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                                                    <button
                                                        onClick={() => navigate(`/devices/${encodeURIComponent(dId)}`)}
                                                        className="flex-1 py-1.5 bg-slate-900 text-white rounded-lg text-[10px] font-bold hover:bg-slate-800 transition text-center"
                                                    >
                                                        Full Telemetry →
                                                    </button>
                                                </div>
                                            </div>
                                        </Popup>
                                        {isAlert && (
                                            <Circle
                                                center={[Number(d.lat), Number(d.lng)]}
                                                radius={1200}
                                                pathOptions={{
                                                    color: '#ef4444',
                                                    fillColor: '#ef4444',
                                                    fillOpacity: 0.12,
                                                    weight: 1.5
                                                }}
                                            />
                                        )}
                                    </Marker>
                                );
                            })}
                        </MapContainer>

                        {/* Floating Selected Device Overlay Drawer */}
                        {selectedMapDevice && (
                            <div className="absolute bottom-4 left-4 right-4 md:right-auto md:w-80 z-[400] bg-surface/95 backdrop-blur-xl border border-border rounded-2xl p-4 shadow-2xl animate-in slide-in-from-bottom-4 duration-200">
                                <div className="flex items-start justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className="w-8 h-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center">
                                            <Cpu className="w-4 h-4 text-indigo-500" />
                                        </div>
                                        <div className="min-w-0">
                                            <h4 className="font-bold text-xs truncate">{selectedMapDevice.name}</h4>
                                            <p className="text-[10px] font-mono text-text-dim truncate">{selectedMapDevice._id}</p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => setSelectedMapDevice(null)}
                                        className="p-1 hover:bg-surface-3 rounded-lg text-text-dim hover:text-text"
                                    >
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                </div>

                                <div className="grid grid-cols-2 gap-2 mt-3 pt-2 border-t border-border/50 text-[11px]">
                                    {battPct(selectedMapDevice.battery, selectedMapDevice.battery_mv) != null && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Battery className="w-3.5 h-3.5 text-text-dim" />
                                            <span>Battery: <b className="text-text">{battPct(selectedMapDevice.battery, selectedMapDevice.battery_mv)}%</b></span>
                                        </div>
                                    )}
                                    {csqPct(selectedMapDevice.csq) != null && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Signal className="w-3.5 h-3.5 text-text-dim" />
                                            <span>Signal: <b className="text-text">{csqPct(selectedMapDevice.csq)}</b></span>
                                        </div>
                                    )}
                                    {hasValue(selectedMapDevice.rssi) && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Radio className="w-3.5 h-3.5 text-indigo-400" />
                                            <span>RSSI: <b className="text-text">{selectedMapDevice.rssi} dBm</b></span>
                                        </div>
                                    )}
                                    {hasValue(selectedMapDevice.snr) && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Signal className="w-3.5 h-3.5 text-cyan-400" />
                                            <span>SNR: <b className="text-text">{Number(selectedMapDevice.snr).toFixed(1)} dB</b></span>
                                        </div>
                                    )}
                                    {hasValue(selectedMapDevice.lastEvent?.peak_g) && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Activity className="w-3.5 h-3.5 text-text-dim" />
                                            <span>Peak: <b className="text-text">{Number(selectedMapDevice.lastEvent.peak_g).toFixed(3)} G</b></span>
                                        </div>
                                    )}
                                    {hasValue(selectedMapDevice.roll_deg) && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Compass className="w-3.5 h-3.5 text-amber-400" />
                                            <span>Roll: <b className="text-text">{Number(selectedMapDevice.roll_deg).toFixed(1)}°</b></span>
                                        </div>
                                    )}
                                    {hasValue(selectedMapDevice.pitch_deg) && (
                                        <div className="flex items-center gap-1.5 text-text-muted">
                                            <Compass className="w-3.5 h-3.5 text-purple-400" />
                                            <span>Pitch: <b className="text-text">{Number(selectedMapDevice.pitch_deg).toFixed(1)}°</b></span>
                                        </div>
                                    )}
                                    <div className="flex items-center gap-1.5 text-text-muted">
                                        <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                                        <span className="truncate">{selectedMapDevice.location || selectedMapDevice.organizationId || 'Active Node'}</span>
                                    </div>
                                </div>

                                <div className="flex gap-2 mt-3 pt-2">
                                    <button
                                        onClick={() => navigate(`/devices/${encodeURIComponent(selectedMapDevice._id)}`)}
                                        className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${isDark ? 'bg-white text-black hover:bg-[#ddd]' : 'bg-[#111] text-white hover:bg-[#333]'
                                            }`}
                                    >
                                        View Device Dashboard <ChevronRight className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                        onClick={(e) => handleEditClick(selectedMapDevice, e)}
                                        className="p-2 rounded-xl border border-border hover:bg-surface-3 text-text-muted hover:text-text transition"
                                        title="Edit Device"
                                    >
                                        <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    {isSuperAdmin && (
                                        <button
                                            onClick={(e) => handleDelete(selectedMapDevice._id, e)}
                                            className="p-2 rounded-xl border border-rose-500/30 hover:bg-rose-500/15 text-danger transition"
                                            title="Delete Device (Super Admin Only)"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ===================== CARD VIEW ===================== */}
            {viewMode === 'card' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {filtered.map((d, ci) => {
                        const bat = battPct(d.battery, d.battery_mv);
                        const sig = d.csq != null ? Math.round((d.csq / 31) * 100) : null;
                        const evtType = d.lastEvent?.type;
                        const EvtIcon = EVT_ICONS[evtType] || Zap;
                        const batC = bat != null && bat < 20 ? '#ef4444' : bat != null && bat < 50 ? '#f59e0b' : '#22c55e';
                        const R = 16,
                            C = 2 * Math.PI * R,
                            off = C - (C * (bat ?? 0)) / 100;

                        return (
                            <div
                                key={d._id}
                                onClick={() => navigate(`/devices/${encodeURIComponent(d._id)}`)}
                                className="relative bg-surface rounded-[20px] cursor-pointer group overflow-hidden flex flex-col border border-border hover:border-indigo-500/40 hover:shadow-lg transition-all duration-300"
                                style={{
                                    animation: `fadeSlideUp 0.4s ease-out ${ci * 0.05}s both`
                                }}
                            >
                                {/* Card body */}
                                <div className="p-5 pb-4 flex flex-col flex-1 gap-3.5">
                                    {/* Header row */}
                                    <div className="flex items-center gap-3">
                                        <div className={`w-[44px] h-[44px] rounded-[14px] flex items-center justify-center transition-transform duration-300 group-hover:scale-110 border shrink-0 ${(d.device_type || d.deviceType) === 'GATEWAY' ? 'bg-cyan-500/10 border-cyan-500/30' : 'bg-indigo-500/10 border-indigo-500/20'}`}>
                                            {(d.device_type || d.deviceType) === 'GATEWAY'
                                                ? <Radio className="w-[20px] h-[20px] text-cyan-400" />
                                                : <Cpu className="w-[20px] h-[20px] text-indigo-500" />}
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <h3 className="font-bold text-[15px] leading-tight truncate">{d.name}</h3>
                                                {(d.device_type || d.deviceType) === 'GATEWAY' && (
                                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 shrink-0">GW</span>
                                                )}
                                            </div>
                                            <p className="text-[11px] font-mono text-text-dim truncate mt-0.5">{d._id}</p>
                                        </div>
                                    </div>
                                    {(d.device_type || d.deviceType) === 'GATEWAY' && (
                                        <div className="flex items-center flex-wrap gap-1.5 text-[10px] font-mono">
                                            {d.gateway_region && <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400">{d.gateway_region}</span>}
                                            {d.gateway_backhaul && <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-border/60">{d.gateway_backhaul}</span>}
                                            {hasValue(d.gateway_range_m) && <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-border/60">{d.gateway_range_m}m</span>}
                                            {hasValue(d.connectedDeviceCount) && <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-success font-bold">{d.connectedDeviceCount} Node(s)</span>}
                                        </div>
                                    )}

                                    {/* Org / Site / Comm line */}
                                    <div className="flex items-center justify-between gap-2 -mt-1">
                                        <p className="text-text-muted text-[11px] truncate">
                                            {d.location || d.organizationId || '—'}
                                        </p>
                                        {hasValue(d.communication_type || d.communicationType) && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 shrink-0">
                                                {d.communication_type || d.communicationType}
                                            </span>
                                        )}
                                    </div>

                                    {/* Metrics strip (only render parameters that are actually available!) */}
                                    {(bat != null || sig != null || hasValue(d.rssi) || hasValue(d.snr) || hasValue(d.lastEvent?.peak_g) || evtType) && (
                                        <div className="flex items-stretch gap-2 mt-auto pt-3 border-t border-border/30 flex-wrap">
                                            {/* Battery */}
                                            {bat != null && (
                                                <div className="flex-1 min-w-[68px] flex flex-col items-center justify-center rounded-xl py-2 gap-0.5 bg-surface-2/60">
                                                    <div className="relative w-10 h-10">
                                                        <svg className="w-10 h-10 -rotate-90" viewBox="0 0 40 40">
                                                            <circle
                                                                cx="20"
                                                                cy="20"
                                                                r={R}
                                                                fill="none"
                                                                strokeWidth="2.5"
                                                                stroke={isDark ? '#262626' : '#e5e5e5'}
                                                            />
                                                            <circle
                                                                cx="20"
                                                                cy="20"
                                                                r={R}
                                                                fill="none"
                                                                stroke={batC}
                                                                strokeWidth="2.5"
                                                                strokeLinecap="round"
                                                                strokeDasharray={C}
                                                                strokeDashoffset={off}
                                                                style={{ transition: 'stroke-dashoffset 1s cubic-bezier(0.4,0,0.2,1)' }}
                                                            />
                                                        </svg>
                                                        <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold" style={{ color: batC }}>
                                                            {bat}%
                                                        </span>
                                                    </div>
                                                    <span className="text-[8px] text-text-dim font-semibold uppercase tracking-wider">Battery</span>
                                                </div>
                                            )}

                                            {/* Signal (CSQ) */}
                                            {sig != null && (
                                                <div className="flex-1 min-w-[68px] flex flex-col items-center justify-center rounded-xl py-2 gap-1 bg-surface-2/60">
                                                    <div className="flex items-end gap-[3px] h-[22px]">
                                                        {[1, 2, 3, 4, 5].map((i) => {
                                                            const lvl = Math.round((sig / 100) * 5);
                                                            const on = i <= lvl;
                                                            return (
                                                                <div
                                                                    key={i}
                                                                    className="rounded-[2px]"
                                                                    style={{
                                                                        width: 5,
                                                                        height: 3 + i * 3.6,
                                                                        background: on ? '#3b82f6' : isDark ? '#262626' : '#e0e0e0',
                                                                        transition: 'all 0.4s ease'
                                                                    }}
                                                                />
                                                            );
                                                        })}
                                                    </div>
                                                    <span className="text-[9px] font-bold text-info">{sig}%</span>
                                                    <span className="text-[8px] text-text-dim font-semibold uppercase tracking-wider">CSQ</span>
                                                </div>
                                            )}

                                            {/* LoRaWAN RSSI */}
                                            {hasValue(d.rssi) && (
                                                <div className="flex-1 min-w-[68px] flex flex-col items-center justify-center rounded-xl py-2 gap-0.5 bg-surface-2/60">
                                                    <Radio className="w-4 h-4 text-indigo-400" />
                                                    <span className="text-[10px] font-bold font-mono text-indigo-400">{d.rssi}</span>
                                                    <span className="text-[8px] text-text-dim font-semibold uppercase tracking-wider">dBm</span>
                                                </div>
                                            )}

                                            {/* Peak G */}
                                            {hasValue(d.lastEvent?.peak_g) && (
                                                <div className="flex-1 min-w-[68px] flex flex-col items-center justify-center rounded-xl py-2 gap-0.5 bg-surface-2/60">
                                                    <Zap className="w-4 h-4 text-warning" />
                                                    <span className="text-[10px] font-bold font-mono text-warning">{Number(d.lastEvent.peak_g).toFixed(2)}</span>
                                                    <span className="text-[8px] text-text-dim font-semibold uppercase tracking-wider">Peak G</span>
                                                </div>
                                            )}

                                            {/* Event */}
                                            {evtType && (
                                                <div className="flex-1 min-w-[68px] flex flex-col items-center justify-center rounded-xl py-2 gap-0.5 bg-surface-2/60">
                                                    <div
                                                        className="relative w-8 h-8 rounded-xl flex items-center justify-center"
                                                        style={{ background: `${EVT_COLORS[evtType] || '#3b82f6'}15` }}
                                                    >
                                                        <EvtIcon
                                                            className="w-4 h-4"
                                                            style={{ color: EVT_COLORS[evtType] || '#3b82f6' }}
                                                        />
                                                    </div>
                                                    <span
                                                        className="text-[8px] font-semibold uppercase tracking-wider truncate max-w-[70px]"
                                                        style={{ color: EVT_COLORS[evtType] || '#3b82f6' }}
                                                    >
                                                        {EVT_LABELS[evtType] || evtType}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Optional v2 compact chips (only rendered when available) */}
                                    {(hasValue(d.roll_deg) || hasValue(d.pitch_deg) || hasValue(d.snr) || hasValue(d.dropped_packets)) && (
                                        <div className="flex items-center flex-wrap gap-1.5 text-[10px] font-mono text-text-muted">
                                            {hasValue(d.roll_deg) && <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-border/50">R: {Number(d.roll_deg).toFixed(1)}°</span>}
                                            {hasValue(d.pitch_deg) && <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-border/50">P: {Number(d.pitch_deg).toFixed(1)}°</span>}
                                            {hasValue(d.snr) && <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-border/50">SNR: {Number(d.snr).toFixed(1)} dB</span>}
                                            {hasValue(d.dropped_packets) && d.dropped_packets > 0 && (
                                                <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-danger border border-rose-500/20">Drop: {d.dropped_packets}</span>
                                            )}
                                        </div>
                                    )}

                                    {/* Footer */}
                                    <div className="flex items-center justify-between pt-1">
                                        <div className="flex items-center gap-1.5 text-text-dim">
                                            <Clock className="w-3 h-3 opacity-50" />
                                            <span className="text-[10px]">
                                                {d.lastSeen
                                                    ? new Date(d.lastSeen).toLocaleString('en-IN', {
                                                        timeZone: 'Asia/Kolkata',
                                                        day: '2-digit',
                                                        month: 'short',
                                                        hour: '2-digit',
                                                        minute: '2-digit'
                                                    })
                                                    : 'Never seen'}
                                            </span>
                                        </div>
                                        <div className="w-6 h-6 rounded-full flex items-center justify-center transition-all duration-300 group-hover:scale-110 bg-surface-3">
                                            <ChevronRight className="w-3.5 h-3.5 text-text-dim group-hover:text-text" />
                                        </div>
                                    </div>
                                </div>

                                {/* Edit & Super Admin Delete buttons */}
                                <div className="absolute top-3 right-3 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-all duration-200 z-10">
                                    <button
                                        onClick={(e) => handleEditClick(d, e)}
                                        className="p-1.5 rounded-lg text-text-dim hover:text-text bg-surface-2 border border-border"
                                        title="Edit Device"
                                    >
                                        <Edit3 className="w-3 h-3" />
                                    </button>
                                    {isSuperAdmin && (
                                        <button
                                            onClick={(e) => handleDelete(d._id, e)}
                                            className="p-1.5 rounded-lg text-danger hover:bg-rose-500/15 bg-surface-2 border border-rose-500/30"
                                            title="Delete Device (Super Admin Only)"
                                        >
                                            <Trash2 className="w-3 h-3" />
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                    {filtered.length === 0 && <p className="text-center text-text-dim py-12 col-span-full">No devices found</p>}
                </div>
            )}

            {/* ===================== TABLE VIEW (Dynamic columns: only show available device parameters) ===================== */}
            {viewMode === 'table' && (() => {
                const tableCols = [
                    { key: 'id', label: 'Device ID', always: true },
                    { key: 'name', label: 'Name', always: true },
                    { key: 'dev_eui', label: 'DevEUI', show: filtered.some(d => hasValue(d.dev_eui || d.devEui)) },
                    { key: 'comm', label: 'Comm', show: filtered.some(d => hasValue(d.communication_type || d.communicationType)) },
                    { key: 'site', label: 'Organization / Site', always: true },
                    { key: 'battery', label: 'Battery', show: filtered.some(d => battPct(d.battery, d.battery_mv) != null) },
                    { key: 'csq', label: 'CSQ', show: filtered.some(d => csqPct(d.csq) != null) },
                    { key: 'rssi', label: 'RSSI', show: filtered.some(d => hasValue(d.rssi)) },
                    { key: 'snr', label: 'SNR', show: filtered.some(d => hasValue(d.snr)) },
                    { key: 'peak_g', label: 'Peak G', show: filtered.some(d => hasValue(d.lastEvent?.peak_g)) },
                    { key: 'tilt', label: 'Roll / Pitch', show: filtered.some(d => hasValue(d.roll_deg) || hasValue(d.pitch_deg)) },
                    { key: 'dropped', label: 'Dropped', show: filtered.some(d => hasValue(d.dropped_packets)) },
                    { key: 'event', label: 'Last Event', show: filtered.some(d => hasValue(d.lastEvent?.type)) },
                    { key: 'coords', label: 'Coordinates', show: filtered.some(d => hasValue(d.lat) && hasValue(d.lng)) },
                    { key: 'last_seen', label: 'Last Seen', always: true },
                    { key: 'actions', label: '', always: true }
                ].filter(c => c.always || c.show);

                return (
                    <div className="bg-surface border border-border rounded-2xl overflow-hidden shadow-sm">
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-text-muted text-xs border-b border-border bg-surface-2/40">
                                        {tableCols.map((c) => (
                                            <th key={c.key} className="px-4 py-3 text-left font-medium whitespace-nowrap">
                                                {c.label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {filtered.map((d) => (
                                        <tr
                                            key={d._id}
                                            onClick={() => navigate(`/devices/${encodeURIComponent(d._id)}`)}
                                            className="border-b border-border/30 hover:bg-surface-2 cursor-pointer transition"
                                        >
                                            {tableCols.map((c) => {
                                                switch (c.key) {
                                                    case 'id':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs font-semibold whitespace-nowrap">{d._id}</td>;
                                                    case 'name':
                                                        return <td key={c.key} className="px-4 py-3 font-medium whitespace-nowrap">{d.name}</td>;
                                                    case 'dev_eui':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs text-text-muted whitespace-nowrap">{d.dev_eui || d.devEui || ''}</td>;
                                                    case 'comm':
                                                        return <td key={c.key} className="px-4 py-3 text-xs whitespace-nowrap">{(d.communication_type || d.communicationType) ? <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 text-[10px] font-bold">{d.communication_type || d.communicationType}</span> : ''}</td>;
                                                    case 'site':
                                                        return <td key={c.key} className="px-4 py-3 text-text-muted text-xs whitespace-nowrap">{d.location || d.organizationId || ''}</td>;
                                                    case 'battery':
                                                        return <td key={c.key} className="px-4 py-3 whitespace-nowrap">{battPct(d.battery, d.battery_mv) != null ? <div className="flex items-center gap-1.5 text-xs"><Battery className="w-3.5 h-3.5 text-text-dim" />{battPct(d.battery, d.battery_mv)}%</div> : ''}</td>;
                                                    case 'csq':
                                                        return <td key={c.key} className="px-4 py-3 whitespace-nowrap">{csqPct(d.csq) != null ? <div className="flex items-center gap-1.5 text-xs"><Signal className="w-3.5 h-3.5 text-text-dim" />{csqPct(d.csq)}</div> : ''}</td>;
                                                    case 'rssi':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs whitespace-nowrap">{hasValue(d.rssi) ? `${d.rssi} dBm` : ''}</td>;
                                                    case 'snr':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs whitespace-nowrap">{hasValue(d.snr) ? `${Number(d.snr).toFixed(1)} dB` : ''}</td>;
                                                    case 'peak_g':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs text-warning whitespace-nowrap">{hasValue(d.lastEvent?.peak_g) ? `${Number(d.lastEvent.peak_g).toFixed(3)} G` : ''}</td>;
                                                    case 'tilt':
                                                        return <td key={c.key} className="px-4 py-3 font-mono text-xs whitespace-nowrap">{(hasValue(d.roll_deg) || hasValue(d.pitch_deg)) ? `${hasValue(d.roll_deg) ? `${Number(d.roll_deg).toFixed(1)}°` : ''}${hasValue(d.roll_deg) && hasValue(d.pitch_deg) ? ' / ' : ''}${hasValue(d.pitch_deg) ? `${Number(d.pitch_deg).toFixed(1)}°` : ''}` : ''}</td>;
                                                    case 'dropped':
                                                        return <td key={c.key} className={`px-4 py-3 font-mono text-xs whitespace-nowrap ${d.dropped_packets > 0 ? 'text-danger font-semibold' : ''}`}>{hasValue(d.dropped_packets) ? d.dropped_packets : ''}</td>;
                                                    case 'event':
                                                        return <td key={c.key} className="px-4 py-3 text-text-dim text-xs whitespace-nowrap">{d.lastEvent?.type || ''}</td>;
                                                    case 'coords':
                                                        return <td key={c.key} className="px-4 py-3 text-text-dim text-xs font-mono whitespace-nowrap">{d.lat != null && d.lng != null ? `${Number(d.lat).toFixed(4)}, ${Number(d.lng).toFixed(4)}` : ''}</td>;
                                                    case 'last_seen':
                                                        return <td key={c.key} className="px-4 py-3 text-text-dim text-xs whitespace-nowrap">{d.lastSeen ? new Date(d.lastSeen).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never'}</td>;
                                                    case 'actions':
                                                        return (
                                                            <td key={c.key} className="px-4 py-3 whitespace-nowrap">
                                                                <div className="flex items-center gap-1">
                                                                    <button onClick={(e) => handleEditClick(d, e)} className="p-1.5 rounded-lg hover:bg-surface-3 text-text-dim" title="Edit Device">
                                                                        <Edit3 className="w-3.5 h-3.5" />
                                                                    </button>
                                                                    {isSuperAdmin && (
                                                                        <button onClick={(e) => handleDelete(d._id, e)} className="p-1.5 rounded-lg hover:bg-rose-500/15 text-danger" title="Delete Device (Super Admin Only)">
                                                                            <Trash2 className="w-3.5 h-3.5" />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        );
                                                    default:
                                                        return null;
                                                }
                                            })}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {filtered.length === 0 && <p className="text-center text-text-dim py-12">No devices found</p>}
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}
