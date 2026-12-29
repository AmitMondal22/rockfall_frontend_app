import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    Activity,
    AlertCircle,
    AlertTriangle,
    ArrowLeft,
    Battery,
    Box,
    Compass,
    Cpu,
    Eye,
    EyeOff,
    Grid,
    Layers,
    Link2,
    LoaderCircle,
    MapPin,
    MousePointer2,
    Move,
    Plus,
    Radio,
    RefreshCw,
    RotateCw,
    Ruler,
    Save,
    Shield,
    Signal,
    SlidersHorizontal,
    Trash2,
    Unlink,
    Wifi,
    WifiOff,
    Zap,
    ExternalLink,
    CheckCircle2,
    Maximize2,
    Minimize2,
    X
} from 'lucide-react';
import api from '../services/api';
import wsService from '../services/websocket';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../hooks/useAuth';
import Asset3DViewer from '../components/Asset3DViewer';
import {
    hasValue,
    battPct,
    csqPct,
    extractPacketFields,
    FLAG_DEFINITIONS
} from '../utils/telemetryFields';

const MODEL_TYPES = [
    { value: 'RMC_300A', label: 'RMC 300/A Barrier (HEA160 + Ring Net)' },
    { value: 'FENCING', label: 'Fencing (Catch Fence)' },
    { value: 'BARRIER', label: 'Barrier (Rigid + Guardrail)' },
    { value: 'DRAPERY_NET', label: 'Drapery Mesh / Net' },
    { value: 'ATTENUATOR', label: 'Attenuator System' },
    { value: 'ROCK_SHED', label: 'Protective Rock Shed' },
    { value: 'EMBANKMENT', label: 'Reinforced Embankment' }
];

const QUICK_PRESETS = [
    { name: 'RMC 300/A (3×10m, H=5m)', patch: { modelType: 'RMC_300A', lengthM: 30, heightM: 5.0, pillarCount: 4, dmM: 5.0, dvM: 1.5, dlM: 5.0, maxDropM: 0.5, slopeAngleDeg: 0, wireRows: 4, meshStyle: 'RING', foundationStyle: 'SOLID_ROCK', showSecondaryNet: true, showEnergyDissipators: true } },
    { name: 'RMC 300/A (3×10m, H=6m)', patch: { modelType: 'RMC_300A', lengthM: 30, heightM: 6.0, pillarCount: 4, dmM: 6.0, dvM: 2.0, dlM: 6.0, maxDropM: 0.5, slopeAngleDeg: 0, wireRows: 4, meshStyle: 'RING', foundationStyle: 'LOOSE_SOIL', showSecondaryNet: true, showEnergyDissipators: true } },
    { name: '30m Catch Fence', patch: { modelType: 'FENCING', lengthM: 30, heightM: 4.5, pillarCount: 6, slopeAngleDeg: 10, wireRows: 5, meshStyle: 'DIAMOND', foundationStyle: 'CONCRETE_PAD' } },
    { name: 'Drapery Slope', patch: { modelType: 'DRAPERY_NET', lengthM: 45, heightM: 8.0, pillarCount: 8, slopeAngleDeg: 28, wireRows: 6, meshStyle: 'RING', foundationStyle: 'MICROPILE' } },
    { name: 'Rock Shed Gallery', patch: { modelType: 'ROCK_SHED', lengthM: 36, heightM: 6.0, pillarCount: 7, slopeAngleDeg: 0, wireRows: 3, meshStyle: 'VERTICAL', foundationStyle: 'CONCRETE_PAD' } }
];

export default function Asset3DViewPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { resolvedTheme } = useTheme();
    const { isOrgAdmin } = useAuth();
    const isDark = resolvedTheme === 'dark';

    const [asset, setAsset] = useState(null);
    const [config, setConfig] = useState({
        modelType: 'RMC_300A',
        modelName: 'RMC 300/A',
        capacityKj: null,
        lengthM: 30,
        heightM: 5.0,
        spanM: 10,
        pillarCount: 4,
        dmM: 5.0,
        dvM: 1.5,
        dlM: 5.0,
        maxDropM: 0.5,
        slopeAngleDeg: 0,
        bearingDeg: null,
        facingDeg: null,
        startLat: null,
        startLng: null,
        endLat: null,
        endLng: null,
        wireRows: 4,
        meshStyle: 'RING',
        foundationStyle: 'SOLID_ROCK',
        postProfile: 'HEA160 (S275JR)',
        basePlateSpec: '400×550×15 mm (S235JR)',
        cableDiameterMm: 20,
        dissipatorCableMm: 22,
        dissipatorModel: 'A.A./700/04/X',
        mainNetType: 'ASM 3-4-350/300 (Ø350mm)',
        secondaryNetType: 'Hex 8×10 Ø2.20mm',
        shackleSpec: 'M20 U-Shackle',
        clampSpec: 'U-Bolt EN 13411-5',
        showSecondaryNet: true,
        showEnergyDissipators: true,
        showDownslopeAnchor: false,
        offsetAngleDeg: 0,
        terrainDepthM: 22
    });
    const [showValuesCard, setShowValuesCard] = useState(true);
    const [devices, setDevices] = useState([]);
    const [gateways, setGateways] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [wsConnected, setWsConnected] = useState(false);

    const [selectedItem, setSelectedItem] = useState(null);
    const [activeTab, setActiveTab] = useState('inspector'); // 'inspector' | 'generator' | 'gateways' | 'pillars'
    const [drawerOpen, setDrawerOpen] = useState(false); // Floating side drawer — starts closed for full-page 3D view
    const [showLayersMenu, setShowLayersMenu] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const rootRef = useRef(null);
    const [activeTool, setActiveTool] = useState('SELECT'); // 'SELECT' | 'ATTACH_PILLAR'
    const [pendingDeviceId, setPendingDeviceId] = useState('');
    const [cameraCommand, setCameraCommand] = useState(null);
    const [autoRotate, setAutoRotate] = useState(false);

    const [layers, setLayers] = useState({
        mesh: true,
        pillars: true,
        cables: true,
        sensors: true,
        gateways: true,
        links: true,
        unlinked: true,
        labels: true,
        grid: true,
        ruler: true
    });

    const [newGwForm, setNewGwForm] = useState({
        name: '',
        gateway_id: '',
        x: '0',
        y: '8',
        z: '-10',
        rangeM: '150'
    });

    const loadScene = useCallback(async ({ quiet = false } = {}) => {
        if (!id) return;
        if (!quiet) setLoading(true);
        setError('');
        try {
            const res = await api.assets.getScene3D(id);
            setAsset(res.asset);
            const s = res.scene3d || {};
            const sp = res.asset?.specifications || {};
            setConfig({
                modelType: s.modelType || 'RMC_300A',
                modelName: s.modelName || sp.modelName || 'RMC 300/A',
                capacityKj: hasValue(s.capacityKj ?? sp.capacityKj) ? Number(s.capacityKj ?? sp.capacityKj) : null,
                lengthM: Number(s.lengthM ?? sp.lengthM) || 30,
                heightM: Number(s.heightM ?? sp.heightM) || 5.0,
                spanM: Number(s.spanM ?? sp.spanM) || 10,
                pillarCount: Math.max(2, Math.round(Number(s.pillarCount ?? sp.pillarCount) || 4)),
                dmM: Number(s.dmM ?? sp.dmM) || 5.0,
                dvM: Number(s.dvM ?? sp.dvM) || 1.5,
                dlM: Number(s.dlM ?? sp.dlM) || 5.0,
                maxDropM: Number(s.maxDropM ?? sp.maxDropM) || 0.5,
                slopeAngleDeg: Number(s.slopeAngleDeg ?? sp.slopeAngleDeg) || 0,
                bearingDeg: hasValue(s.bearingDeg ?? sp.bearingDeg) ? Number(s.bearingDeg ?? sp.bearingDeg) : null,
                facingDeg: hasValue(s.facingDeg ?? sp.facingDeg) ? Number(s.facingDeg ?? sp.facingDeg) : null,
                startLat: s.startLat ?? sp.startLat ?? null,
                startLng: s.startLng ?? sp.startLng ?? null,
                endLat: s.endLat ?? sp.endLat ?? null,
                endLng: s.endLng ?? sp.endLng ?? null,
                wireRows: Number(s.wireRows ?? sp.wireRows) || 4,
                meshStyle: s.meshStyle || sp.meshStyle || 'RING',
                foundationStyle: s.foundationStyle || sp.foundationStyle || 'SOLID_ROCK',
                postProfile: s.postProfile || sp.postProfile || 'HEA160 (S275JR)',
                basePlateSpec: s.basePlateSpec || sp.basePlateSpec || '400×550×15 mm (S235JR)',
                cableDiameterMm: Number(s.cableDiameterMm ?? sp.cableDiameterMm) || 20,
                dissipatorCableMm: Number(s.dissipatorCableMm ?? sp.dissipatorCableMm) || 22,
                dissipatorModel: s.dissipatorModel || sp.dissipatorModel || 'A.A./700/04/X',
                mainNetType: s.mainNetType || sp.mainNetType || 'ASM 3-4-350/300 (Ø350mm)',
                secondaryNetType: s.secondaryNetType || sp.secondaryNetType || 'Hex 8×10 Ø2.20mm',
                shackleSpec: s.shackleSpec || sp.shackleSpec || 'M20 U-Shackle',
                clampSpec: s.clampSpec || sp.clampSpec || 'U-Bolt EN 13411-5',
                showSecondaryNet: (s.showSecondaryNet ?? sp.showSecondaryNet) !== false,
                showEnergyDissipators: (s.showEnergyDissipators ?? sp.showEnergyDissipators) !== false,
                showDownslopeAnchor: Boolean(s.showDownslopeAnchor ?? sp.showDownslopeAnchor),
                offsetAngleDeg: Number(s.offsetAngleDeg ?? sp.offsetAngleDeg) || 0,
                terrainDepthM: Number(s.terrainDepthM) || 22
            });
            setDevices(Array.isArray(res.devices) ? res.devices : []);
            setGateways(Array.isArray(res.gateways) ? res.gateways : []);
            setDirty(false);
        } catch (err) {
            setError(err.message || 'Failed to load 3D asset scene.');
        } finally {
            setLoading(false);
        }
    }, [id]);

    useEffect(() => {
        loadScene();
        wsService.connect('/ws/dashboard');
        const unsubStatus = wsService.on('ws_status', (s) => setWsConnected(Boolean(s.connected)));
        setWsConnected(wsService.connected);

        const unsubUpdate = wsService.on('device_update', (msg) => {
            const raw = msg.data || {};
            const parsed = extractPacketFields(raw);
            const devId = msg.deviceId || raw.device_id;
            if (!devId) return;
            const liveTs = parsed.timestamp || msg.timestamp || new Date().toISOString();

            setDevices((prev) => prev.map((d) => {
                if (d.id !== devId && d._id !== devId) return d;
                const nextGwId = parsed.gateway_id || d.gateway_id || d.connectedGatewayId;
                return {
                    ...d,
                    status: d.status === 'ALERT' ? 'ALERT' : 'ONLINE',
                    ...(hasValue(parsed.battery) ? { battery: parsed.battery } : {}),
                    ...(hasValue(parsed.battery_mv) ? { battery_mv: parsed.battery_mv } : {}),
                    ...(hasValue(parsed.csq) ? { csq: parsed.csq } : {}),
                    ...(hasValue(parsed.rssi) ? { rssi: parsed.rssi } : {}),
                    ...(hasValue(parsed.snr) ? { snr: parsed.snr } : {}),
                    ...(hasValue(parsed.f_port) ? { f_port: parsed.f_port } : {}),
                    ...(hasValue(parsed.f_cnt) ? { f_cnt: parsed.f_cnt } : {}),
                    ...(hasValue(parsed.x_g) ? { x_g: parsed.x_g } : {}),
                    ...(hasValue(parsed.y_g) ? { y_g: parsed.y_g } : {}),
                    ...(hasValue(parsed.z_g) ? { z_g: parsed.z_g } : {}),
                    ...(hasValue(parsed.roll_deg) ? { roll_deg: parsed.roll_deg } : {}),
                    ...(hasValue(parsed.pitch_deg) ? { pitch_deg: parsed.pitch_deg } : {}),
                    ...(hasValue(parsed.peak_g) ? { peak_g: parsed.peak_g } : {}),
                    ...(hasValue(parsed.energy_g2) ? { energy_g2: parsed.energy_g2 } : {}),
                    ...(hasValue(parsed.dropped_packets) ? { dropped_packets: parsed.dropped_packets } : {}),
                    ...(hasValue(parsed.packet_type) ? { lastPacketType: parsed.packet_type } : {}),
                    ...(hasValue(parsed.sequence) ? { lastSequence: parsed.sequence } : {}),
                    ...(nextGwId ? { gateway_id: nextGwId, connectedGatewayId: nextGwId, hasGateway: true } : {}),
                    lastSeen: liveTs,
                    latestTelemetry: raw
                };
            }));
        });

        return () => {
            unsubStatus();
            unsubUpdate();
        };
    }, [loadScene]);

    const pillarCount = Math.max(2, Math.round(Number(config.pillarCount) || 6));
    const pillarSpacing = (Number(config.lengthM) || 40) / Math.max(1, pillarCount - 1);

    const unlinkedDevices = useMemo(
        () => devices.filter((d) => !d.hasGateway || !d.connectedGatewayId),
        [devices]
    );

    const devicesByPillar = useMemo(() => {
        const map = new Map();
        for (let i = 0; i < pillarCount; i++) map.set(i, []);
        devices.forEach((d) => {
            const idx = Math.max(0, Math.min(pillarCount - 1, Number(d.mount?.pillarIndex ?? 0)));
            map.get(idx)?.push(d);
        });
        return map;
    }, [devices, pillarCount]);

    const selectedDevice = useMemo(() => {
        if (selectedItem?.kind !== 'device') return null;
        return devices.find((d) => d.id === selectedItem.id) || selectedItem.data || null;
    }, [selectedItem, devices]);

    const selectedGateway = useMemo(() => {
        if (selectedItem?.kind !== 'gateway') return null;
        return gateways.find((g) => String(g.id || g.gateway_id) === String(selectedItem.id)) || selectedItem.data || null;
    }, [selectedItem, gateways]);

    const updateConfig = (patch) => {
        setConfig((prev) => ({ ...prev, ...patch }));
        setDirty(true);
    };

    const toggleLayer = (key) => {
        setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const handleAttachDeviceToPillar = (deviceId, pillarIndex) => {
        const clamped = Math.max(0, Math.min(pillarCount - 1, Number(pillarIndex)));
        setDevices((prev) => prev.map((d) => d.id === deviceId ? {
            ...d,
            mount: {
                ...(d.mount || {}),
                pillarIndex: clamped,
                positionPct: Math.round((clamped / (pillarCount - 1)) * 100)
            }
        } : d));
        setDirty(true);
        setNotice(`Device ${deviceId} mounted on Pillar P${clamped + 1}. Click "Save 3D Layout" to persist.`);
    };

    const handleUpdateDeviceMount = (deviceId, patch) => {
        setDevices((prev) => prev.map((d) => d.id === deviceId ? {
            ...d,
            mount: { ...(d.mount || {}), ...patch }
        } : d));
        setDirty(true);
    };

    const handleLinkDeviceToGateway = (deviceId, gwIdOrEmpty) => {
        const gwId = gwIdOrEmpty || null;
        setDevices((prev) => prev.map((d) => d.id === deviceId ? {
            ...d,
            gateway_id: gwId,
            connectedGatewayId: gwId,
            hasGateway: Boolean(gwId)
        } : d));
        setGateways((prev) => prev.map((gw) => {
            const key = String(gw.gateway_id || gw.id);
            const filtered = (gw.connectedDeviceIds || []).filter((idItem) => idItem !== deviceId);
            if (gwId && key.toLowerCase() === String(gwId).toLowerCase()) {
                return { ...gw, connectedDeviceIds: [...filtered, deviceId] };
            }
            return { ...gw, connectedDeviceIds: filtered };
        }));
        setDirty(true);
    };

    const handleAddGateway = (e) => {
        e.preventDefault();
        const gwId = (newGwForm.gateway_id || `gw_${Date.now()}`).trim();
        const name = (newGwForm.name || `Gateway ${gwId.slice(-6).toUpperCase()}`).trim();
        if (gateways.some((g) => String(g.gateway_id || g.id).toLowerCase() === gwId.toLowerCase())) {
            setError(`Gateway ${gwId} already exists in this 3D scene.`);
            return;
        }
        const created = {
            id: gwId,
            gateway_id: gwId,
            name,
            x: Number(newGwForm.x) || 0,
            y: Math.max(3.5, Number(newGwForm.y) || 8),
            z: Number(newGwForm.z) || -10,
            rangeM: Number(newGwForm.rangeM) || 150,
            connectedDeviceIds: [],
            autoDetected: false
        };
        setGateways((prev) => [...prev, created]);
        setNewGwForm({ name: '', gateway_id: '', x: String((gateways.length + 1) * 10), y: '8', z: '-10', rangeM: '150' });
        setSelectedItem({ kind: 'gateway', id: created.id, data: created });
        setActiveTab('inspector');
        setDrawerOpen(true);
        setDirty(true);
        setNotice(`Gateway "${name}" added. Click "Save 3D Layout" to persist.`);
    };

    const handleUpdateGateway = (gwKey, patch) => {
        setGateways((prev) => prev.map((g) => (
            String(g.id || g.gateway_id) === String(gwKey) ? { ...g, ...patch } : g
        )));
        setDirty(true);
    };

    const handleDeleteGateway = (gwKey) => {
        const target = gateways.find((g) => String(g.id || g.gateway_id) === String(gwKey));
        if (!target) return;
        const targetId = target.gateway_id || target.id;
        setGateways((prev) => prev.filter((g) => String(g.id || g.gateway_id) !== String(gwKey)));
        setDevices((prev) => prev.map((d) => (
            String(d.connectedGatewayId || '').toLowerCase() === String(targetId).toLowerCase()
                ? { ...d, connectedGatewayId: null, hasGateway: false }
                : d
        )));
        if (selectedItem?.kind === 'gateway' && String(selectedItem.id) === String(gwKey)) {
            setSelectedItem(null);
        }
        setDirty(true);
    };

    const handleSaveScene = async () => {
        setSaving(true);
        setError('');
        try {
            const deviceMounts = {};
            devices.forEach((d) => {
                deviceMounts[d.id] = {
                    pillarIndex: Number(d.mount?.pillarIndex ?? 0),
                    heightM: Number(d.mount?.heightM ?? Number(config.heightM) * 0.65),
                    sideOffsetM: Number(d.mount?.sideOffsetM ?? 0.35),
                    gatewayId: d.connectedGatewayId || null
                };
            });

            await api.assets.saveScene3D(id, {
                ...config,
                deviceMounts,
                gateways,
                syncSpecifications: true
            });
            setDirty(false);
            setNotice('3D model, pillar attachments, and gateways saved successfully.');
        } catch (err) {
            setError(err.message || 'Failed to save 3D configuration.');
        } finally {
            setSaving(false);
        }
    };

    const sendCameraPreset = (preset) => {
        setCameraCommand({ preset, ts: Date.now() });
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

    const openDrawerTab = (tabId) => {
        if (drawerOpen && activeTab === tabId) {
            setDrawerOpen(false);
        } else {
            setActiveTab(tabId);
            setDrawerOpen(true);
        }
    };

    const designValueRows = useMemo(() => ([
        ['Model', config.modelName || config.modelType],
        hasValue(config.capacityKj) && ['Capacity', `${config.capacityKj} kJ`],
        ['Length × Height', `${config.lengthM} m × ${config.heightM} m`],
        ['Pillars / Spacing', `${pillarCount} (${pillarSpacing.toFixed(1)} m c/c)`],
        ['DM (Upslope)', `${config.dmM} m`],
        ['DV / DL', `${config.dvM} m / ${config.dlM} m`],
        ['Max Post Drop', `±${config.maxDropM} m`],
        ['Slope Angle', `${config.slopeAngleDeg}°`],
        hasValue(config.bearingDeg) && ['Line Bearing', `${Math.round(Number(config.bearingDeg))}°`],
        hasValue(config.facingDeg) && ['Facing Angle', `${Math.round(Number(config.facingDeg))}°`],
        ['Foundation', config.foundationStyle],
        ['Post Profile', config.postProfile],
        ['Base Plate', config.basePlateSpec],
        ['Cable Ø', `${config.cableDiameterMm} mm (Diss ${config.dissipatorCableMm} mm)`],
        ['Dissipator', config.dissipatorModel],
        ['Main Net', config.mainNetType],
        config.showSecondaryNet && ['Secondary Net', config.secondaryNetType],
        ['Shackles', config.shackleSpec],
        ['Clamps', config.clampSpec],
        (hasValue(config.startLat) && hasValue(config.startLng)) && ['Start GPS', `${Number(config.startLat).toFixed(5)}, ${Number(config.startLng).toFixed(5)}`],
        (hasValue(config.endLat) && hasValue(config.endLng)) && ['End GPS', `${Number(config.endLat).toFixed(5)}, ${Number(config.endLng).toFixed(5)}`]
    ].filter(Boolean)), [config, pillarCount, pillarSpacing]);

    if (loading && !asset) {
        return (
            <div className="flex min-h-[500px] items-center justify-center gap-3 rounded-3xl border border-border bg-surface text-sm text-text-muted">
                <LoaderCircle className="h-5 w-5 animate-spin text-indigo-400" /> Loading interactive 3D asset scene…
            </div>
        );
    }

    if (error && !asset) {
        return (
            <div className="mx-auto max-w-xl rounded-3xl border border-rose-500/30 bg-surface p-8 text-center">
                <AlertCircle className="mx-auto h-8 w-8 text-danger" />
                <h2 className="mt-3 text-lg font-semibold">3D View Unavailable</h2>
                <p className="mt-2 text-sm text-text-muted">{error}</p>
                <button type="button" onClick={() => navigate('/assets')} className="mt-5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
                    Back to Assets
                </button>
            </div>
        );
    }

    const inputCls = 'w-full rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-xs text-text focus:outline-none focus:border-indigo-500';
    const selectedFields = selectedDevice ? extractPacketFields(selectedDevice.latestTelemetry || {}, selectedDevice) : null;
    const glassCls = isDark
        ? 'bg-[#0b0f19]/88 border-white/10 text-white'
        : 'bg-white/92 border-slate-200 text-slate-900';

    return (
        <div
            ref={rootRef}
            className="relative w-full rounded-2xl overflow-hidden border border-border shadow-xl bg-surface text-text"
            style={{ height: isFullscreen ? '100vh' : 'calc(100vh - 76px)', minHeight: '580px' }}
        >
            {/* ===== FULL-PAGE 3D CANVAS ===== */}
            <div className="w-full h-full relative">
                <Asset3DViewer
                    config={config}
                    devices={devices}
                    gateways={gateways}
                    selectedItem={selectedItem}
                    onSelectItem={(item) => {
                        setSelectedItem(item);
                        if (item) {
                            setActiveTab('inspector');
                            setDrawerOpen(true);
                        }
                    }}
                    layers={layers}
                    cameraCommand={cameraCommand}
                    autoRotate={autoRotate}
                    isDark={isDark}
                    activeTool={activeTool}
                    pendingDeviceId={pendingDeviceId}
                    onPillarClick={(pillarIdx) => {
                        if (pendingDeviceId) {
                            handleAttachDeviceToPillar(pendingDeviceId, pillarIdx);
                        }
                    }}
                />
            </div>

            {/* ===== FLOATING TOP-LEFT: BACK + ASSET TITLE + INLINE STATS ===== */}
            <div className={`absolute top-3 left-3 z-[460] backdrop-blur-xl border rounded-2xl px-2.5 py-1.5 shadow-xl flex flex-wrap items-center gap-2 max-w-[calc(100%-360px)] ${glassCls}`}>
                <button
                    onClick={() => navigate(`/assets/${encodeURIComponent(id)}`)}
                    className="p-1.5 rounded-xl hover:bg-surface-2 transition"
                    title="Back to Asset Details"
                >
                    <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1.5 min-w-0">
                    <Box className="w-4 h-4 text-indigo-400 shrink-0" />
                    <span className="text-xs font-bold truncate max-w-[180px]">{asset?.name || id}</span>
                </div>
                <span className="hidden sm:inline px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    {config.modelType}
                </span>
                <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[9px] font-bold border ${wsConnected ? 'border-emerald-500/30 bg-emerald-500/10 text-success' : 'border-amber-500/30 bg-amber-500/10 text-warning'}`}>
                    {wsConnected ? <Wifi className="w-2.5 h-2.5" /> : <WifiOff className="w-2.5 h-2.5" />}
                    {wsConnected ? 'LIVE' : 'OFF'}
                </span>
                <div className="hidden lg:flex items-center gap-1.5 pl-1.5 border-l border-border/60 text-[10px] font-mono text-text-muted">
                    <span>{config.lengthM}m×{config.heightM}m</span>
                    <span>·</span>
                    <span>{pillarCount}P ({pillarSpacing.toFixed(1)}m)</span>
                    <span>·</span>
                    <span className="text-success font-bold">{devices.length}S</span>
                    <span className="text-cyan-400 font-bold">{gateways.length}GW</span>
                    {unlinkedDevices.length > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-warning font-bold">
                            {unlinkedDevices.length} NO GW
                        </span>
                    )}
                </div>
                {dirty && (
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/20 text-warning animate-pulse">
                        Unsaved
                    </span>
                )}
            </div>

            {/* ===== FLOATING TOP-RIGHT: TOOLS + DRAWER TABS + SAVE ===== */}
            <div className={`absolute top-3 right-3 z-[470] backdrop-blur-xl border rounded-2xl p-1.5 shadow-xl flex items-center gap-1 flex-wrap justify-end max-w-[calc(100%-24px)] ${glassCls}`}>
                {/* Inspect / Attach to Pillar Mode */}
                <button
                    onClick={() => setActiveTool('SELECT')}
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-semibold transition ${activeTool === 'SELECT' ? 'bg-indigo-600 text-white' : 'hover:bg-surface-2'}`}
                    title="Inspect tool (click sensor, gateway, or pillar)"
                >
                    <MousePointer2 className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">Inspect</span>
                </button>
                <button
                    onClick={() => {
                        setActiveTool((t) => (t === 'ATTACH_PILLAR' ? 'SELECT' : 'ATTACH_PILLAR'));
                        if (!pendingDeviceId && devices[0]) setPendingDeviceId(devices[0].id);
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-semibold transition ${activeTool === 'ATTACH_PILLAR' ? 'bg-amber-600 text-white' : 'hover:bg-surface-2 text-amber-400'}`}
                    title="Attach sensor to a pillar by clicking it in 3D"
                >
                    <Move className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">Attach</span>
                </button>

                <div className="h-5 w-px bg-border/60 mx-0.5 hidden sm:block" />

                {/* Slide-over Drawer Tab Buttons */}
                {[
                    { id: 'inspector', label: 'Inspect', icon: Compass },
                    { id: 'generator', label: '3D Gen', icon: SlidersHorizontal },
                    { id: 'gateways', label: 'GW', icon: Radio },
                    { id: 'pillars', label: 'Pillars', icon: Grid }
                ].map((t) => (
                    <button
                        key={t.id}
                        onClick={() => openDrawerTab(t.id)}
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-semibold transition ${drawerOpen && activeTab === t.id ? 'bg-indigo-600 text-white shadow' : 'hover:bg-surface-2'}`}
                        title={`Toggle ${t.label} drawer`}
                    >
                        <t.icon className="w-3.5 h-3.5" />
                        <span className="hidden md:inline">{t.label}</span>
                    </button>
                ))}

                <div className="h-5 w-px bg-border/60 mx-0.5 hidden sm:block" />

                <button
                    onClick={handleSaveScene}
                    disabled={saving}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-white shadow disabled:opacity-50 transition ${dirty ? 'bg-amber-600 hover:bg-amber-500' : 'bg-indigo-600 hover:bg-indigo-500'}`}
                    title="Save 3D layout, mounts & gateways"
                >
                    <Save className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{saving ? 'Saving…' : 'Save'}</span>
                </button>
                <button
                    onClick={() => loadScene({ quiet: true })}
                    className="p-1.5 rounded-xl hover:bg-surface-2 transition"
                    title="Refresh live scene"
                >
                    <RefreshCw className="w-3.5 h-3.5" />
                </button>
                {asset?.location_id && (
                    <button
                        onClick={() => navigate(`/locations/${encodeURIComponent(asset.location_id)}`)}
                        className="p-1.5 rounded-xl hover:bg-surface-2 text-emerald-400 transition"
                        title="Open Location Map"
                    >
                        <MapPin className="w-3.5 h-3.5" />
                    </button>
                )}
                <button
                    onClick={handleToggleFullscreen}
                    className="p-1.5 rounded-xl hover:bg-surface-2 transition"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen 3D View'}
                >
                    {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
            </div>

            {/* Active Attach-to-Pillar Floating Picker */}
            {activeTool === 'ATTACH_PILLAR' && (
                <div className={`absolute top-16 left-1/2 -translate-x-1/2 z-[465] backdrop-blur-xl border border-amber-500/40 rounded-full px-3.5 py-1.5 shadow-xl flex items-center gap-2 text-[11px] ${glassCls}`}>
                    <Move className="w-3.5 h-3.5 text-amber-400" />
                    <span className="font-semibold text-amber-400">Click pillar to mount:</span>
                    <select
                        value={pendingDeviceId}
                        onChange={(e) => setPendingDeviceId(e.target.value)}
                        className="rounded-lg border border-amber-500/40 bg-surface px-2 py-0.5 text-[11px] font-semibold focus:outline-none"
                    >
                        {devices.map((d) => (
                            <option key={d.id} value={d.id}>{d.name || d.id}</option>
                        ))}
                    </select>
                    <button onClick={() => setActiveTool('SELECT')} className="text-text-dim hover:text-text">
                        <X className="w-3.5 h-3.5" />
                    </button>
                </div>
            )}

            {/* Floating Notice / Error Toast */}
            {(notice || error) && (
                <div className="absolute top-16 left-3 z-[465] max-w-sm space-y-1.5">
                    {notice && (
                        <div className="backdrop-blur-xl flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-[11px] text-emerald-300 shadow-lg">
                            <span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {notice}</span>
                            <button onClick={() => setNotice('')} className="opacity-70 hover:opacity-100"><X className="w-3.5 h-3.5" /></button>
                        </div>
                    )}
                    {error && (
                        <div className="backdrop-blur-xl flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-300 shadow-lg">
                            <span className="flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {error}</span>
                            <button onClick={() => setError('')} className="opacity-70 hover:opacity-100"><X className="w-3.5 h-3.5" /></button>
                        </div>
                    )}
                </div>
            )}

            {/* ===== FLOATING BOTTOM-LEFT: CAMERA PRESETS + LAYERS POPOVER + LEGEND ===== */}
            <div className="absolute bottom-3 left-3 z-[460] flex flex-col items-start gap-2">
                {showLayersMenu && (
                    <div className={`backdrop-blur-xl border rounded-2xl p-2.5 shadow-2xl w-[230px] ${glassCls}`}>
                        <div className="flex items-center justify-between mb-1.5 px-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted">3D Layers</span>
                            <button onClick={() => setShowLayersMenu(false)} className="text-text-dim hover:text-text"><X className="w-3.5 h-3.5" /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                            {[
                                ['mesh', 'Mesh'],
                                ['pillars', 'Pillars'],
                                ['cables', 'Cables'],
                                ['sensors', 'Sensors'],
                                ['gateways', 'Gateways'],
                                ['links', 'Links'],
                                ['unlinked', 'No-GW'],
                                ['labels', 'Labels'],
                                ['grid', 'Grid'],
                                ['ruler', 'Ruler']
                            ].map(([key, label]) => (
                                <button
                                    key={key}
                                    onClick={() => toggleLayer(key)}
                                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-semibold border transition ${
                                        layers[key]
                                            ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
                                            : 'border-border/50 bg-surface/40 text-text-dim opacity-65'
                                    }`}
                                >
                                    {layers[key] ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className={`backdrop-blur-xl border rounded-2xl p-1.5 shadow-xl flex flex-wrap items-center gap-1 ${glassCls}`}>
                    {['iso', 'front', 'top', 'side', 'rear'].map((p) => (
                        <button
                            key={p}
                            onClick={() => sendCameraPreset(p)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold uppercase hover:bg-surface-2 text-text-muted hover:text-text transition"
                            title={`${p.toUpperCase()} camera view`}
                        >
                            {p}
                        </button>
                    ))}
                    <div className="h-4 w-px bg-border/60 mx-0.5" />
                    <button
                        onClick={() => setAutoRotate((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition ${autoRotate ? 'bg-indigo-600 text-white' : 'hover:bg-surface-2 text-indigo-400'}`}
                        title="Toggle camera orbit"
                    >
                        <RotateCw className={`w-3 h-3 ${autoRotate ? 'animate-spin' : ''}`} /> Orbit
                    </button>
                    <button
                        onClick={() => setShowLayersMenu((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition ${showLayersMenu ? 'bg-emerald-600 text-white' : 'hover:bg-surface-2 text-emerald-400'}`}
                        title="Toggle 3D layer visibility"
                    >
                        <Layers className="w-3 h-3" /> Layers
                    </button>
                    <div className="hidden md:flex items-center gap-2 pl-2 ml-1 border-l border-border/60 text-[10px] text-text-dim">
                        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> On</span>
                        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" /> Alert</span>
                        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full border border-dashed border-amber-400" /> No-GW</span>
                        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-sky-400" /> GW</span>
                    </div>
                </div>
            </div>

            {/* ===== FLOATING BOTTOM-RIGHT: LIVE 3D DESIGN VALUES HUD (visible when drawer closed) ===== */}
            {!drawerOpen && (
                <div className="absolute bottom-3 right-3 z-[460] flex flex-col items-end gap-1.5 max-w-[310px]">
                    {showValuesCard && (
                        <div className={`w-[290px] max-h-[250px] overflow-y-auto backdrop-blur-xl border rounded-2xl p-2.5 shadow-2xl ${glassCls}`}>
                            <div className="flex items-center justify-between mb-1.5 pb-1 border-b border-border/50">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
                                    3D Design Values
                                </span>
                                <button onClick={() => setShowValuesCard(false)} className="text-text-dim hover:text-text" title="Collapse">
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            </div>
                            <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10px]">
                                {designValueRows.map(([k, v]) => (
                                    <div key={k} className="min-w-0">
                                        <p className="text-[9px] text-text-dim truncate">{k}</p>
                                        <p className="font-mono font-bold truncate" title={String(v)}>{v}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {!showValuesCard && (
                        <button
                            onClick={() => setShowValuesCard(true)}
                            className={`backdrop-blur-xl border rounded-xl px-3 py-1.5 shadow-xl text-[10px] font-bold text-cyan-400 hover:border-cyan-500/50 transition ${glassCls}`}
                        >
                            3D Values ({designValueRows.length})
                        </button>
                    )}
                </div>
            )}

            {/* ===== FLOATING RIGHT SLIDE-OVER SIDE DRAWER (opens on object select or tab click!) ===== */}
            {drawerOpen && (
                <div className={`absolute top-16 right-3 bottom-3 w-[320px] sm:w-[355px] max-w-[calc(100%-24px)] z-[480] backdrop-blur-xl border rounded-2xl shadow-2xl flex flex-col overflow-hidden ${glassCls}`}>
                    {/* Tabs + Close */}
                    <div className="flex items-center gap-1 border-b border-border/60 bg-surface-2/40 p-1.5 shrink-0">
                        <div className="grid grid-cols-4 gap-1 flex-1">
                            {[
                                { id: 'inspector', label: 'Inspect', icon: Compass },
                                { id: 'generator', label: '3D Gen', icon: SlidersHorizontal },
                                { id: 'gateways', label: 'Gateways', icon: Radio },
                                { id: 'pillars', label: 'Pillars', icon: Grid }
                            ].map((t) => (
                                <button
                                    key={t.id}
                                    onClick={() => setActiveTab(t.id)}
                                    className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-semibold transition ${activeTab === t.id ? 'bg-indigo-600 text-white shadow' : 'text-text-muted hover:text-text hover:bg-surface-2'}`}
                                >
                                    <t.icon className="w-3 h-3" />
                                    <span className="hidden sm:inline">{t.label}</span>
                                </button>
                            ))}
                        </div>
                        <button
                            onClick={() => setDrawerOpen(false)}
                            className="p-1.5 rounded-lg hover:bg-surface-2 text-text-dim hover:text-text shrink-0"
                            title="Close drawer"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>

                    {/* Tab Body */}
                    <div className="p-4 overflow-y-auto flex-1 space-y-4">
                        {/* ===== INSPECTOR TAB ===== */}
                        {activeTab === 'inspector' && (
                            <>
                                {selectedDevice ? (
                                    <div className="space-y-4">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className={`w-2.5 h-2.5 rounded-full ${selectedDevice.status === 'ALERT' ? 'bg-red-500 animate-pulse' : selectedDevice.status === 'OFFLINE' ? 'bg-slate-400' : 'bg-emerald-500'}`} />
                                                    <h3 className="font-bold text-sm">{selectedDevice.name || selectedDevice.id}</h3>
                                                </div>
                                                <p className="text-[11px] font-mono text-text-dim mt-0.5">{selectedDevice.id}</p>
                                            </div>
                                            <button
                                                onClick={() => navigate(`/devices/${encodeURIComponent(selectedDevice.id)}`)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-500 transition shrink-0"
                                            >
                                                Dashboard <ExternalLink className="w-3 h-3" />
                                            </button>
                                        </div>

                                        {!selectedDevice.hasGateway && (
                                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-warning flex items-center gap-2">
                                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                                <span>No LoRaWAN gateway linked to this device. Assign one below.</span>
                                            </div>
                                        )}

                                        {/* Pillar & Gateway Mounting Controls */}
                                        <div className="rounded-xl border border-border bg-surface-2/60 p-3 space-y-2.5">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Mount Position & Gateway Link</p>
                                            <div>
                                                <label className="block text-[11px] text-text-dim mb-1">Attached Pillar</label>
                                                <select
                                                    value={selectedDevice.mount?.pillarIndex ?? 0}
                                                    onChange={(e) => handleAttachDeviceToPillar(selectedDevice.id, Number(e.target.value))}
                                                    className={inputCls}
                                                >
                                                    {Array.from({ length: pillarCount }).map((_, idx) => (
                                                        <option key={idx} value={idx}>Pillar P{idx + 1} ({Math.round((idx / (pillarCount - 1)) * 100)}%)</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="block text-[11px] text-text-dim mb-1">
                                                    Mount Height: <b className="font-mono text-text">{Number(selectedDevice.mount?.heightM ?? config.heightM * 0.65).toFixed(1)} m</b>
                                                </label>
                                                <input
                                                    type="range"
                                                    min="0.5"
                                                    max={Math.max(1.5, Number(config.heightM))}
                                                    step="0.1"
                                                    value={selectedDevice.mount?.heightM ?? config.heightM * 0.65}
                                                    onChange={(e) => handleUpdateDeviceMount(selectedDevice.id, { heightM: Number(e.target.value) })}
                                                    className="w-full accent-indigo-500"
                                                />
                                            </div>
                                            <div>
                                                <label className="block text-[11px] text-text-dim mb-1">Connected LoRaWAN Gateway</label>
                                                <select
                                                    value={selectedDevice.connectedGatewayId || ''}
                                                    onChange={(e) => handleLinkDeviceToGateway(selectedDevice.id, e.target.value)}
                                                    className={inputCls}
                                                >
                                                    <option value="">No Gateway (Unlinked)</option>
                                                    {gateways.map((gw) => (
                                                        <option key={gw.id || gw.gateway_id} value={gw.gateway_id || gw.id}>
                                                            {gw.name} ({gw.gateway_id || gw.id})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>

                                        {/* Live Device Telemetry (only shows available parameters!) */}
                                        <div className="space-y-2">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Live Device Data</p>
                                            <div className="grid grid-cols-2 gap-2">
                                                {[
                                                    (hasValue(selectedDevice.battery) || hasValue(selectedDevice.battery_mv)) && ['Battery', `${battPct(selectedDevice.battery, selectedDevice.battery_mv) || ''}${hasValue(selectedDevice.battery_mv) ? ` (${(Number(selectedDevice.battery_mv) / 1000).toFixed(3)}V)` : ''}`],
                                                    hasValue(selectedDevice.csq) && ['CSQ', csqPct(selectedDevice.csq)],
                                                    hasValue(selectedDevice.rssi) && ['RSSI', `${selectedDevice.rssi} dBm`],
                                                    hasValue(selectedDevice.snr) && ['SNR', `${Number(selectedDevice.snr).toFixed(1)} dB`],
                                                    hasValue(selectedFields?.peak_g) && ['Peak G', `${Number(selectedFields.peak_g).toFixed(3)} G`],
                                                    hasValue(selectedDevice.x_g) && ['X-Axis', `${Number(selectedDevice.x_g).toFixed(3)} g`],
                                                    hasValue(selectedDevice.y_g) && ['Y-Axis', `${Number(selectedDevice.y_g).toFixed(3)} g`],
                                                    hasValue(selectedDevice.z_g) && ['Z-Axis', `${Number(selectedDevice.z_g).toFixed(3)} g`],
                                                    hasValue(selectedDevice.roll_deg) && ['Roll', `${Number(selectedDevice.roll_deg).toFixed(2)}°`],
                                                    hasValue(selectedDevice.pitch_deg) && ['Pitch', `${Number(selectedDevice.pitch_deg).toFixed(2)}°`],
                                                    hasValue(selectedDevice.f_cnt) && ['FCnt', `#${selectedDevice.f_cnt}`],
                                                    hasValue(selectedDevice.f_port) && ['FPort', String(selectedDevice.f_port)],
                                                    hasValue(selectedDevice.spreading_factor) && ['SF / BW', `SF${selectedDevice.spreading_factor}${hasValue(selectedDevice.bandwidth) ? ` / ${selectedDevice.bandwidth}kHz` : ''}`],
                                                    hasValue(selectedDevice.dropped_packets) && ['Dropped', String(selectedDevice.dropped_packets)],
                                                    hasValue(selectedDevice.lastPacketType) && ['Last Type', selectedDevice.lastPacketType],
                                                    hasValue(selectedDevice.dev_addr) && ['DevAddr', selectedDevice.dev_addr]
                                                ].filter(Boolean).map(([k, v]) => (
                                                    <div key={k} className="rounded-lg border border-border bg-surface-2/40 px-2.5 py-2">
                                                        <p className="text-[10px] text-text-dim">{k}</p>
                                                        <p className="text-xs font-mono font-bold mt-0.5 truncate">{v}</p>
                                                    </div>
                                                ))}
                                            </div>
                                            {selectedDevice.lastSeen && (
                                                <p className="text-[10px] text-text-dim">
                                                    Last Seen: {new Date(selectedDevice.lastSeen).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                ) : selectedGateway ? (
                                    <div className="space-y-4">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <h3 className="font-bold text-sm flex items-center gap-2">
                                                    <Radio className="w-4 h-4 text-cyan-400" /> {selectedGateway.name}
                                                </h3>
                                                <p className="text-[11px] font-mono text-text-dim mt-0.5">{selectedGateway.gateway_id || selectedGateway.id}</p>
                                            </div>
                                            <button
                                                onClick={() => handleDeleteGateway(selectedGateway.id || selectedGateway.gateway_id)}
                                                className="p-1.5 rounded-lg border border-rose-500/20 text-danger hover:bg-rose-500/10"
                                                title="Remove gateway"
                                            >
                                                <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                        </div>

                                        <div className="rounded-xl border border-border bg-surface-2/60 p-3 space-y-2.5">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">3D Position</p>
                                            {[['x', 'X (Left/Right m)', -config.lengthM, config.lengthM], ['y', 'Height Y (m)', 3.5, 25], ['z', 'Depth Z (m)', -30, 30]].map(([axis, label, min, max]) => (
                                                <div key={axis}>
                                                    <div className="flex justify-between text-[11px] text-text-dim">
                                                        <span>{label}</span>
                                                        <span className="font-mono font-bold text-text">{Number(selectedGateway[axis] ?? 0).toFixed(1)} m</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min={min}
                                                        max={max}
                                                        step="0.5"
                                                        value={selectedGateway[axis] ?? 0}
                                                        onChange={(e) => handleUpdateGateway(selectedGateway.id || selectedGateway.gateway_id, { [axis]: Number(e.target.value) })}
                                                        className="w-full accent-cyan-500"
                                                    />
                                                </div>
                                            ))}
                                        </div>

                                        <div>
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted mb-2">
                                                Connected LoRaWAN Devices ({(selectedGateway.connectedDeviceIds || []).length})
                                            </p>
                                            <div className="space-y-1.5">
                                                {(selectedGateway.connectedDeviceIds || []).map((devId) => {
                                                    const d = devices.find((x) => x.id === devId);
                                                    return (
                                                        <div key={devId} className="flex items-center justify-between rounded-lg border border-border bg-surface-2/40 px-2.5 py-2 text-xs">
                                                            <button
                                                                onClick={() => d && setSelectedItem({ kind: 'device', id: d.id, data: d })}
                                                                className="font-semibold hover:text-indigo-400 truncate text-left"
                                                            >
                                                                {d?.name || devId}
                                                                {d && <span className="text-[10px] text-text-dim ml-1.5 font-mono">P{(d.mount?.pillarIndex ?? 0) + 1}</span>}
                                                            </button>
                                                            <button onClick={() => handleLinkDeviceToGateway(devId, '')} className="text-[10px] text-danger hover:underline">
                                                                Unlink
                                                            </button>
                                                        </div>
                                                    );
                                                })}
                                                {(!selectedGateway.connectedDeviceIds || selectedGateway.connectedDeviceIds.length === 0) && (
                                                    <p className="text-xs text-text-dim">No devices linked to this gateway yet.</p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ) : selectedItem?.kind === 'pillar' ? (
                                    <div className="space-y-3">
                                        <h3 className="font-bold text-sm">Pillar P{selectedItem.index + 1}</h3>
                                        <p className="text-xs text-text-dim">
                                            Position: {((selectedItem.index / Math.max(1, pillarCount - 1)) * 100).toFixed(0)}% along span ({((selectedItem.index / Math.max(1, pillarCount - 1)) * Number(config.lengthM)).toFixed(1)} m)
                                        </p>
                                        <div className="space-y-1.5">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Attached Sensors</p>
                                            {(devicesByPillar.get(selectedItem.index) || []).map((d) => (
                                                <button
                                                    key={d.id}
                                                    onClick={() => setSelectedItem({ kind: 'device', id: d.id, data: d })}
                                                    className="w-full flex items-center justify-between rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs hover:border-indigo-500/40 transition"
                                                >
                                                    <span className="font-semibold">{d.name || d.id}</span>
                                                    <span className="text-[10px] font-mono text-text-dim">{d.hasGateway ? 'Linked' : 'No GW'}</span>
                                                </button>
                                            ))}
                                            {(devicesByPillar.get(selectedItem.index) || []).length === 0 && (
                                                <p className="text-xs text-text-dim">No sensors mounted on Pillar P{selectedItem.index + 1}.</p>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-4">
                                        <p className="text-xs text-text-muted">
                                            Click any <b>Sensor</b>, <b>Gateway</b>, or <b>Pillar</b> in the 3D view to inspect live data and edit mounting.
                                        </p>
                                        <div className="rounded-xl border border-border bg-surface-2/50 p-3 space-y-2">
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
                                                All 3D Design Values
                                            </p>
                                            <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[10px]">
                                                {designValueRows.map(([k, v]) => (
                                                    <div key={k} className="min-w-0 border-b border-border/30 pb-1">
                                                        <p className="text-[9px] text-text-dim truncate">{k}</p>
                                                        <p className="font-mono font-bold truncate" title={String(v)}>{v}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                        {unlinkedDevices.length > 0 && (
                                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
                                                <p className="text-[11px] font-bold text-warning flex items-center gap-1.5">
                                                    <AlertTriangle className="w-3.5 h-3.5" /> Devices Without Gateway ({unlinkedDevices.length})
                                                </p>
                                                {unlinkedDevices.map((d) => (
                                                    <button
                                                        key={d.id}
                                                        onClick={() => setSelectedItem({ kind: 'device', id: d.id, data: d })}
                                                        className="w-full text-left flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-surface/80 text-xs hover:bg-surface transition"
                                                    >
                                                        <span className="font-semibold truncate">{d.name || d.id}</span>
                                                        <span className="text-[10px] font-mono text-amber-400">P{(d.mount?.pillarIndex ?? 0) + 1} · NO GW</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                        <div>
                                            <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted mb-2">All Sensors ({devices.length})</p>
                                            <div className="space-y-1.5">
                                                {devices.map((d) => (
                                                    <button
                                                        key={d.id}
                                                        onClick={() => setSelectedItem({ kind: 'device', id: d.id, data: d })}
                                                        className="w-full flex items-center justify-between rounded-lg border border-border bg-surface-2/50 px-3 py-2 text-xs hover:border-indigo-500/40 transition"
                                                    >
                                                        <span className="flex items-center gap-2 truncate">
                                                            <span className={`w-2 h-2 rounded-full ${d.status === 'ALERT' ? 'bg-red-500' : d.status === 'OFFLINE' ? 'bg-slate-400' : 'bg-emerald-500'}`} />
                                                            <span className="font-semibold truncate">{d.name || d.id}</span>
                                                        </span>
                                                        <span className="text-[10px] font-mono text-text-dim shrink-0">P{(d.mount?.pillarIndex ?? 0) + 1}{!d.hasGateway ? ' · No GW' : ''}</span>
                                                    </button>
                                                ))}
                                                {devices.length === 0 && (
                                                    <p className="text-xs text-text-dim">No sensors attached to this asset yet.</p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}

                        {/* ===== 3D AUTO-GENERATOR TAB ===== */}
                        {activeTab === 'generator' && (
                            <div className="space-y-3.5">
                                <p className="text-xs text-text-muted">Adjust inputs to auto-generate the 3D model instantly.</p>
                                <div className="flex flex-wrap gap-1.5">
                                    {QUICK_PRESETS.map((preset) => (
                                        <button
                                            key={preset.name}
                                            onClick={() => updateConfig(preset.patch)}
                                            className="px-2 py-1 rounded-lg border border-border bg-surface-2 text-[10px] font-semibold hover:border-indigo-500/50 transition"
                                        >
                                            {preset.name}
                                        </button>
                                    ))}
                                </div>

                                <div>
                                    <label className="block text-[11px] text-text-dim mb-1">3D Asset Type</label>
                                    <select value={config.modelType} onChange={(e) => updateConfig({ modelType: e.target.value })} className={inputCls}>
                                        {MODEL_TYPES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                                    </select>
                                </div>

                                <div className="grid grid-cols-2 gap-2.5">
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Length (m)</label>
                                        <input type="number" min="4" max="300" step="1" value={config.lengthM} onChange={(e) => updateConfig({ lengthM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Height (m)</label>
                                        <input type="number" min="1.5" max="25" step="0.5" value={config.heightM} onChange={(e) => updateConfig({ heightM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Pillar Count</label>
                                        <input type="number" min="2" max="40" step="1" value={config.pillarCount} onChange={(e) => updateConfig({ pillarCount: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Wire Rows</label>
                                        <input type="number" min="1" max="12" step="1" value={config.wireRows} onChange={(e) => updateConfig({ wireRows: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                </div>

                                <div>
                                    <div className="flex justify-between text-[11px] text-text-dim mb-1">
                                        <span>Slope / Lean Angle</span>
                                        <span className="font-mono font-bold text-text">{config.slopeAngleDeg}°</span>
                                    </div>
                                    <input type="range" min="-25" max="45" step="1" value={config.slopeAngleDeg} onChange={(e) => updateConfig({ slopeAngleDeg: Number(e.target.value) })} className="w-full accent-indigo-500" />
                                </div>

                                <div className="grid grid-cols-2 gap-2.5">
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">DM Upslope (m)</label>
                                        <input type="number" min="1" step="0.5" value={config.dmM ?? 5} onChange={(e) => updateConfig({ dmM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">DV Offset (m)</label>
                                        <input type="number" min="0.5" step="0.5" value={config.dvM ?? 1.5} onChange={(e) => updateConfig({ dvM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">DL Lateral (m)</label>
                                        <input type="number" min="1" step="0.5" value={config.dlM ?? 5} onChange={(e) => updateConfig({ dlM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Max Drop (±m)</label>
                                        <input type="number" min="0.1" step="0.1" value={config.maxDropM ?? 0.5} onChange={(e) => updateConfig({ maxDropM: Number(e.target.value) })} className={inputCls} />
                                    </div>
                                </div>

                                <div className="space-y-1.5 text-xs pt-1">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={config.showSecondaryNet !== false} onChange={(e) => updateConfig({ showSecondaryNet: e.target.checked })} className="accent-emerald-500" />
                                        Secondary Hex Net (8×10 Ø2.20mm)
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={config.showEnergyDissipators !== false} onChange={(e) => updateConfig({ showEnergyDissipators: e.target.checked })} className="accent-amber-500" />
                                        Energy Dissipators (A.A./700/04/X)
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={Boolean(config.showDownslopeAnchor)} onChange={(e) => updateConfig({ showDownslopeAnchor: e.target.checked })} className="accent-pink-500" />
                                        Downslope Offset Anchor (≥3m)
                                    </label>
                                </div>

                                <div className="grid grid-cols-2 gap-2.5">
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Mesh Style</label>
                                        <select value={config.meshStyle} onChange={(e) => updateConfig({ meshStyle: e.target.value })} className={inputCls}>
                                            <option value="RING">Ring Net (ASM 350)</option>
                                            <option value="DIAMOND">Diamond Mesh</option>
                                            <option value="VERTICAL">Vertical Cable</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-text-dim mb-1">Foundation</label>
                                        <select value={config.foundationStyle} onChange={(e) => updateConfig({ foundationStyle: e.target.value })} className={inputCls}>
                                            <option value="SOLID_ROCK">Solid Rock</option>
                                            <option value="LOOSE_SOIL">Loose Soil</option>
                                            <option value="CONCRETE_PAD">Concrete Pad</option>
                                            <option value="MICROPILE">Micropile</option>
                                        </select>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* ===== GATEWAYS TAB ===== */}
                        {activeTab === 'gateways' && (
                            <div className="space-y-4">
                                <form onSubmit={handleAddGateway} className="rounded-xl border border-border bg-surface-2/60 p-3 space-y-2.5">
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Add LoRaWAN Gateway</p>
                                    <input
                                        type="text"
                                        placeholder="Gateway Name (e.g. Ridge GW-01)"
                                        value={newGwForm.name}
                                        onChange={(e) => setNewGwForm((p) => ({ ...p, name: e.target.value }))}
                                        className={inputCls}
                                    />
                                    <input
                                        type="text"
                                        placeholder="Gateway EUI / ID (e.g. a84041ffff289198)"
                                        value={newGwForm.gateway_id}
                                        onChange={(e) => setNewGwForm((p) => ({ ...p, gateway_id: e.target.value }))}
                                        className={`${inputCls} font-mono`}
                                    />
                                    <div className="grid grid-cols-3 gap-2">
                                        <input type="number" step="0.5" placeholder="X" value={newGwForm.x} onChange={(e) => setNewGwForm((p) => ({ ...p, x: e.target.value }))} className={inputCls} />
                                        <input type="number" step="0.5" placeholder="Y" value={newGwForm.y} onChange={(e) => setNewGwForm((p) => ({ ...p, y: e.target.value }))} className={inputCls} />
                                        <input type="number" step="0.5" placeholder="Z" value={newGwForm.z} onChange={(e) => setNewGwForm((p) => ({ ...p, z: e.target.value }))} className={inputCls} />
                                    </div>
                                    <button type="submit" className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition">
                                        <Plus className="w-3.5 h-3.5" /> Place Gateway in 3D
                                    </button>
                                </form>

                                <div className="space-y-2">
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Active Gateways ({gateways.length})</p>
                                    {gateways.map((gw) => (
                                        <div key={gw.id || gw.gateway_id} className="rounded-xl border border-border bg-surface-2/40 p-2.5 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <button onClick={() => { setSelectedItem({ kind: 'gateway', id: gw.id || gw.gateway_id, data: gw }); setActiveTab('inspector'); }} className="text-xs font-bold text-cyan-400 hover:underline truncate">
                                                    {gw.name}
                                                </button>
                                                <div className="flex items-center gap-1">
                                                    {gw.autoDetected && <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-success font-bold">AUTO</span>}
                                                    <button onClick={() => handleDeleteGateway(gw.id || gw.gateway_id)} className="text-danger p-1"><Trash2 className="w-3 h-3" /></button>
                                                </div>
                                            </div>
                                            <p className="text-[10px] font-mono text-text-dim">{gw.gateway_id || gw.id} · ({gw.x}, {gw.y}, {gw.z})m</p>
                                            <p className="text-[10px] text-text-muted">{(gw.connectedDeviceIds || []).length} connected LoRaWAN device(s)</p>
                                        </div>
                                    ))}
                                </div>

                                {unlinkedDevices.length > 0 && (
                                    <div className="space-y-2">
                                        <p className="text-[10px] font-bold uppercase tracking-wider text-warning">Without Gateway ({unlinkedDevices.length})</p>
                                        {unlinkedDevices.map((d) => (
                                            <div key={d.id} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-1.5">
                                                <p className="text-xs font-semibold">{d.name || d.id} <span className="text-[10px] font-mono text-text-dim">P{(d.mount?.pillarIndex ?? 0) + 1}</span></p>
                                                <select
                                                    value=""
                                                    onChange={(e) => handleLinkDeviceToGateway(d.id, e.target.value)}
                                                    className={inputCls}
                                                >
                                                    <option value="">Assign a Gateway…</option>
                                                    {gateways.map((gw) => (
                                                        <option key={gw.id || gw.gateway_id} value={gw.gateway_id || gw.id}>{gw.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* ===== PILLARS TAB ===== */}
                        {activeTab === 'pillars' && (
                            <div className="space-y-2">
                                <p className="text-xs text-text-muted mb-2">Which pillar each sensor is attached to ({pillarCount} pillars, {pillarSpacing.toFixed(1)}m spacing):</p>
                                {Array.from({ length: pillarCount }).map((_, idx) => {
                                    const attached = devicesByPillar.get(idx) || [];
                                    return (
                                        <div key={idx} className="rounded-xl border border-border bg-surface-2/40 p-2.5 space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <button
                                                    onClick={() => { setSelectedItem({ kind: 'pillar', index: idx }); setActiveTab('inspector'); }}
                                                    className="text-xs font-bold font-mono text-indigo-400 hover:underline"
                                                >
                                                    Pillar P{idx + 1}
                                                </button>
                                                <span className="text-[10px] font-mono text-text-dim">
                                                    {(idx * pillarSpacing).toFixed(1)} m · {attached.length} sensor(s)
                                                </span>
                                            </div>
                                            {attached.map((d) => (
                                                <button
                                                    key={d.id}
                                                    onClick={() => { setSelectedItem({ kind: 'device', id: d.id, data: d }); setActiveTab('inspector'); }}
                                                    className="w-full flex items-center justify-between rounded-lg bg-surface px-2.5 py-1.5 text-[11px] hover:border-indigo-500/40 border border-border/50"
                                                >
                                                    <span className="font-semibold truncate">{d.name || d.id}</span>
                                                    <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${d.hasGateway ? 'bg-emerald-500/15 text-success' : 'bg-amber-500/15 text-warning'}`}>
                                                        {d.hasGateway ? 'GW OK' : 'NO GW'}
                                                    </span>
                                                </button>
                                            ))}
                                            {devices.length > 0 && (
                                                <select
                                                    value=""
                                                    onChange={(e) => e.target.value && handleAttachDeviceToPillar(e.target.value, idx)}
                                                    className="w-full rounded-lg border border-border bg-surface px-2 py-1 text-[10px] text-text-muted"
                                                >
                                                    <option value="">+ Mount sensor to P{idx + 1}…</option>
                                                    {devices.filter((d) => Number(d.mount?.pillarIndex) !== idx).map((d) => (
                                                        <option key={d.id} value={d.id}>{d.name || d.id} (from P{(d.mount?.pillarIndex ?? 0) + 1})</option>
                                                    ))}
                                                </select>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
