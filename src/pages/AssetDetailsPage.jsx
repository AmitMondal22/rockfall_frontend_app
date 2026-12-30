import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Battery,
  Box,
  Building2,
  CheckCircle2,
  Cpu,
  Edit3,
  Gauge,
  Link2,
  LoaderCircle,
  MapPin,
  Mountain,
  Package,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Ruler,
  ShieldCheck,
  Signal,
  Unlink,
  Waves,
  X,
  Zap,
  Lock,
  Shield
} from 'lucide-react';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { wsService } from '../services/websocket';
import { BARRIER_STYLES } from '../constants/barrierStyles';
import FreeMapLayerControl from '../components/FreeMapLayerControl';
import RockfallMapPanel from '../components/RockfallMapPanel';
import AssetImagesGallery from '../components/AssetImagesGallery';
import {
  FREE_TILE_LAYERS,
  getDefaultFreeTile
} from '../utils/mapUtils';

const NUMBER_FORMAT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const LOAD_FRESH_MS = 15 * 60 * 1000;

const finiteNumber = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const pointFrom = (value) => {
  if (!value) return null;
  const lat = finiteNumber(value.lat ?? value.latitude);
  const lng = finiteNumber(value.lng ?? value.longitude);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
};

const segmentDistance = (a, b) => {
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(b.lng - a.lng);
  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

const pointAlongPath = (points, positionPct) => {
  if (!points.length) return null;
  if (points.length === 1) return points[0];
  const pct = Math.max(0, Math.min(100, finiteNumber(positionPct) ?? 0));
  const lengths = points.slice(1).map((point, index) => segmentDistance(points[index], point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) return points[0];
  const target = total * pct / 100;
  let traversed = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const next = traversed + lengths[index];
    if (target <= next || index === lengths.length - 1) {
      const ratio = lengths[index] === 0 ? 0 : (target - traversed) / lengths[index];
      return {
        lat: points[index].lat + (points[index + 1].lat - points[index].lat) * ratio,
        lng: points[index].lng + (points[index + 1].lng - points[index].lng) * ratio,
      };
    }
    traversed = next;
  }
  return points.at(-1);
};

const projectPointOnSegment = (p1, p2, click) => {
  const dx = p2.lng - p1.lng;
  const dy = p2.lat - p1.lat;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { point: p1, t: 0 };
  const t = Math.max(0, Math.min(1, ((click.lng - p1.lng) * dx + (click.lat - p1.lat) * dy) / lenSq));
  return {
    point: {
      lat: Number((p1.lat + t * dy).toFixed(6)),
      lng: Number((p1.lng + t * dx).toFixed(6))
    },
    t
  };
};

const findPositionFromClick = (points, clickLat, clickLng) => {
  if (!points || !points.length) return { pct: 50, lat: clickLat, lng: clickLng };
  if (points.length === 1) return { pct: 0, lat: points[0].lat, lng: points[0].lng };

  const lengths = points.slice(1).map((p, i) => segmentDistance(points[i], p));
  const totalLen = lengths.reduce((sum, l) => sum + l, 0);

  let bestDist = Infinity;
  let bestPct = 0;
  let bestPoint = points[0];

  let traversed = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const segLen = lengths[i];
    const { point, t } = projectPointOnSegment(p1, p2, { lat: clickLat, lng: clickLng });
    const d = segmentDistance({ lat: clickLat, lng: clickLng }, point);
    if (d < bestDist) {
      bestDist = d;
      bestPoint = point;
      const distToPt = traversed + t * segLen;
      bestPct = totalLen === 0 ? 0 : Math.round((distToPt / totalLen) * 100);
    }
    traversed += segLen;
  }

  return { pct: Math.max(0, Math.min(100, bestPct)), lat: bestPoint.lat, lng: bestPoint.lng };
};

const isFreshTimestamp = (value, maxAgeMs) => {
  if (!value) return false;
  const timestamp = new Date(value).getTime();
  return !Number.isNaN(timestamp) && Date.now() - timestamp <= maxAgeMs;
};

const formatNumber = (value, suffix = '') => {
  const number = finiteNumber(value);
  return number === null ? '—' : `${NUMBER_FORMAT.format(number)}${suffix}`;
};

const statusTone = (status) => {
  if (status === 'ONLINE' || status === 'ACTIVE' || status === 'OPERATIONAL') return 'border-emerald-500/30 bg-emerald-500/10 text-success';
  if (status === 'ALERT' || status === 'TAMPERED') return 'border-rose-500/30 bg-rose-500/10 text-danger';
  return 'border-amber-500/30 bg-amber-500/10 text-warning';
};

function MapClickHandler({ onClick }) {
  useMapEvents({
    click(e) {
      onClick(e.latlng.lat, e.latlng.lng);
    }
  });
  return null;
}

function MapResizer() {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
}

function FitMapBounds({ points, maxZoom = 17 }) {
  const map = useMap();

  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) {
      map.setView([points[0].lat, points[0].lng], Math.min(maxZoom, 15));
      return;
    }
    map.fitBounds(points.map((point) => [point.lat, point.lng]), {
      padding: [36, 36],
      maxZoom,
    });
  }, [map, maxZoom, points]);

  return null;
}

function MetricTile({ icon: Icon, label, value, detail, tone = 'text-info' }) {
  const TileIcon = Icon;
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.15em] text-text-muted">{label}</span>
        <TileIcon className={`h-4 w-4 ${tone}`} />
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight text-text">{value}</p>
      <p className="mt-1 min-h-4 text-[11px] text-text-muted">{detail}</p>
    </div>
  );
}

export default function AssetDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, isOrgAdmin, isSuperAdmin, isProjectUser, canRemoveDevice, canAddDevice } = useAuth();
  const { resolvedTheme } = useTheme();

  const [asset, setAsset] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [liveSnapshots, setLiveSnapshots] = useState({});

  // Attach Device Modal State
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [availableDevices, setAvailableDevices] = useState([]);
  const [attachDeviceId, setAttachDeviceId] = useState('');
  const [attachPositionPct, setAttachPositionPct] = useState(50);
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState('');

  const [activeLayerId, setActiveLayerId] = useState('auto');
  const isDark = resolvedTheme === 'dark';

  const activeTileLayer = useMemo(() => {
    if (activeLayerId === 'auto') return getDefaultFreeTile(isDark);
    return FREE_TILE_LAYERS[activeLayerId] || getDefaultFreeTile(isDark);
  }, [activeLayerId, isDark]);

  const loadData = useCallback(async ({ quiet = false } = {}) => {
    if (!id) return;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const [assetRes, analysisRes] = await Promise.allSettled([
        api.assets.getById(id),
        api.assets.getAnalysis(id, '24h')
      ]);

      if (assetRes.status === 'rejected') throw assetRes.reason;
      const assetData = assetRes.value?.asset || assetRes.value?.data || assetRes.value;
      if (!assetData) throw new Error('Asset record not found');
      setAsset(assetData);

      if (analysisRes.status === 'fulfilled') {
        setAnalysis(analysisRes.value?.analysis || analysisRes.value);
      }
    } catch (err) {
      setError(err.message || 'Failed to load Asset details.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
    const interval = setInterval(() => loadData({ quiet: true }), 20000);
    return () => clearInterval(interval);
  }, [loadData]);

  // WebSocket Live Telemetry
  useEffect(() => {
    wsService.connect('/ws/dashboard');
    const unsub = wsService.on('device_update', (msg) => {
      setWsConnected(true);
      if (msg.deviceId) {
        setLiveSnapshots(prev => ({
          ...prev,
          [msg.deviceId]: {
            ...msg.data,
            timestamp: msg.timestamp || new Date().toISOString()
          }
        }));
      }
    });

    return () => {
      unsub();
      wsService.disconnect();
    };
  }, []);

  const points = useMemo(() => {
    const raw = asset?.coordinates || [];
    return raw.map(pointFrom).filter(Boolean);
  }, [asset]);

  const bType = asset?.asset_type || asset?.specifications?.barrierType || 'FENCE_BARRIER';
  const barrierStyle = BARRIER_STYLES[bType] || BARRIER_STYLES.FENCE_BARRIER;
  const specs = asset?.specifications || {};

  const devices = useMemo(() => {
    const devs = Array.isArray(asset?.devices) ? asset.devices : [];
    return devs.map((dev, idx) => {
      const devId = dev._id || dev.id;
      const posPct = dev.asset_position_pct ?? dev.assetPositionPct ?? dev.positionPct ?? ((idx + 1) / (devs.length + 1) * 100);
      const point = pointAlongPath(points, posPct);
      return {
        ...dev,
        _id: devId,
        id: devId,
        posPct,
        point
      };
    });
  }, [asset, points]);

  // Handle Attach Device Flow
  const openAttachModal = async () => {
    setAttachError('');
    setAttachDeviceId('');
    setAttachPositionPct(50);
    setAttachModalOpen(true);
    try {
      const devRes = await api.devices.getAll();
      const allDevs = Array.isArray(devRes.devices) ? devRes.devices : [];
      // Eligible devices not already mounted
      const currentDevIds = new Set(devices.map(d => String(d._id)));
      const filtered = allDevs.filter(d => !currentDevIds.has(String(d._id || d.id)));
      setAvailableDevices(filtered);
    } catch (err) {
      setAttachError('Unable to load eligible devices.');
    }
  };

  const currentMountPoint = useMemo(() => {
    return pointAlongPath(points, attachPositionPct) || { lat: 0, lng: 0 };
  }, [points, attachPositionPct]);

  const handleMapPick = (clickLat, clickLng) => {
    const { pct } = findPositionFromClick(points, clickLat, clickLng);
    setAttachPositionPct(pct);
  };

  const handleCoordinateChange = (latVal, lngVal) => {
    const l = parseFloat(latVal);
    const g = parseFloat(lngVal);
    if (!Number.isNaN(l) && !Number.isNaN(g)) {
      const { pct } = findPositionFromClick(points, l, g);
      setAttachPositionPct(pct);
    }
  };

  const handleAttachSubmit = async (e) => {
    e.preventDefault();
    if (!attachDeviceId) return;
    setAttaching(true);
    setAttachError('');
    try {
      await api.assets.attachDevice(id, attachDeviceId, attachPositionPct, {
        lat: currentMountPoint.lat,
        lng: currentMountPoint.lng
      });
      setAttachModalOpen(false);
      loadData();
    } catch (err) {
      setAttachError(err.message || 'Failed to attach device to barrier.');
    } finally {
      setAttaching(false);
    }
  };

  const handleDetachDevice = async (deviceId) => {
    if (!window.confirm(`Are you sure you want to unmount device ${deviceId} from this barrier?`)) return;
    try {
      await api.assets.detachDevice(id, deviceId);
      loadData();
    } catch (err) {
      alert(err.message || 'Failed to unmount device.');
    }
  };

  if (loading && !asset) {
    return (
      <div className="flex min-h-[400px] items-center justify-center gap-3 rounded-3xl border border-border bg-surface text-sm text-text-muted">
        <LoaderCircle className="h-5 w-5 animate-spin text-info" /> Loading Asset and live analysis…
      </div>
    );
  }

  if (error && !asset) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-rose-500/30 bg-surface p-8 text-center shadow-lg">
        <AlertCircle className="mx-auto h-8 w-8 text-danger" />
        <h2 className="mt-3 text-lg font-semibold">Asset Not Found</h2>
        <p className="mt-2 text-sm text-text-muted">{error}</p>
        <button
          type="button"
          onClick={() => navigate('/assets')}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Assets List
        </button>
      </div>
    );
  }

  const structuralLoad = analysis?.structuralLoad || {};
  const structuralAvailable = structuralLoad.available && finiteNumber(structuralLoad.totalLoadKn) !== null;

  return (
    <div className="space-y-4 text-text">
      {/* Compact Single-Line Header */}
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/assets')}
            className="p-2 rounded-xl border border-border hover:bg-surface-2 transition shrink-0"
            title="Back to All Assets"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="text-base md:text-lg font-bold tracking-tight truncate">{asset?.name || id}</h1>
          <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-400 shrink-0">
            {barrierStyle.name}
          </span>
          <span className={`hidden md:inline rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase shrink-0 ${statusTone(asset?.status)}`}>
            {asset?.status || 'OPERATIONAL'}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => navigate(`/assets/${encodeURIComponent(id)}/3d`)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-cyan-500 transition"
          >
            <Box className="h-3.5 w-3.5" /> 3D Model
          </button>
          {isOrgAdmin && (
            <>
              <button
                type="button"
                onClick={() => navigate(`/assets/${encodeURIComponent(id)}/edit`)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-amber-500 transition"
              >
                <Edit3 className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                type="button"
                onClick={openAttachModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-indigo-500 transition"
              >
                <Link2 className="h-3.5 w-3.5" /> Mount
              </button>
            </>
          )}
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text hover:bg-surface-2 transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* FULL-SCREEN INTERACTIVE ASSET MAP (all live KPIs, alerts, analytics, 3D overlay & tools inside the map) */}
      <RockfallMapPanel
        scopeType="asset"
        scopeAssetId={id}
        scopeLabel={asset?.name || id}
        height="calc(100vh - 118px)"
        minHeight="600px"
        showLocationFilter={false}
        showAssetFilter={false}
      />

      {/* Compact Engineering Specs Strip (only available values) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {[
          ['Capacity', specs.capacityKj != null ? formatNumber(specs.capacityKj, ' kJ') : null],
          ['Span Length', specs.lengthM != null ? formatNumber(specs.lengthM, ' m') : null],
          ['Height', specs.heightM != null ? formatNumber(specs.heightM, ' m') : null],
          ['Anchors', points.length > 0 ? `${points.length} pts` : null],
          ['Site', asset?.locationName || asset?.location_id || null]
        ].filter(([, v]) => v !== null).map(([label, val]) => (
          <div key={label} className="rounded-xl border border-border bg-surface px-3.5 py-2.5">
            <p className="text-[10px] uppercase tracking-wider text-text-dim">{label}</p>
            <p className="text-xs font-bold font-mono text-text mt-0.5 truncate">{val}</p>
          </div>
        ))}
      </div>

      {/* Asset Multi-Image Gallery & Uploader */}
      <AssetImagesGallery
        assetId={id}
        assetName={asset?.name || id}
        images={Array.isArray(asset?.metadata?.images) ? asset.metadata.images : []}
        canEdit={canAddDevice}
        onImagesChange={(nextImages) => setAsset((prev) => prev ? {
          ...prev,
          metadata: { ...(prev.metadata || {}), images: nextImages }
        } : prev)}
      />

      {/* Mounted Sensor Nodes Table (for mount / unmount management) */}
      <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
        <div className="px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-400" />
            Mounted Sensors ({devices.length})
          </h2>
          {canAddDevice && (
            <button
              type="button"
              onClick={openAttachModal}
              className="px-3 py-1.5 bg-indigo-600 text-white rounded-xl text-xs font-semibold hover:bg-indigo-500 transition shadow-sm flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Mount Sensor
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-2/60 border-b border-border text-xs text-text-muted">
              <tr>
                <th className="px-4 py-3 text-left font-medium">Sensor Name</th>
                <th className="px-4 py-3 text-left font-medium">ID</th>
                <th className="px-4 py-3 text-left font-medium">Position</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Battery</th>
                <th className="px-4 py-3 text-left font-medium">Signal</th>
                <th className="px-4 py-3 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((dev) => {
                const live = liveSnapshots[dev._id] || {};
                const status = live.status || dev.status || 'ONLINE';

                return (
                  <tr key={dev._id} className="border-b border-border/30 hover:bg-surface-2 transition">
                    <td className="px-4 py-3 font-semibold text-text">{dev.name || dev._id}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-muted">{dev._id}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-bold text-xs text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded border border-indigo-500/20">
                        {Math.round(dev.posPct)}%
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusTone(status)}`}>
                        {status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-mono">{dev.battery != null ? `${dev.battery} V` : '—'}</td>
                    <td className="px-4 py-3 text-xs font-mono">{dev.csq != null && Number(dev.csq) >= 0 ? `${dev.csq}/31` : '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => navigate(`/devices/${encodeURIComponent(dev._id)}`)}
                          className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-500 transition"
                        >
                          Dashboard
                        </button>
                        {canRemoveDevice ? (
                          <button
                            type="button"
                            onClick={() => handleDetachDevice(dev._id)}
                            className="p-1 text-text-dim hover:text-danger rounded-lg transition"
                            title="Unmount device from barrier"
                          >
                            <Unlink className="w-4 h-4" />
                          </button>
                        ) : (
                          <span
                            title="Device removal restricted to Project/Org/Super Admin"
                            className="p-1 text-text-dim/40 cursor-not-allowed inline-flex items-center"
                          >
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {devices.length === 0 && (
            <p className="text-center text-text-dim py-6 text-xs">No sensor nodes mounted on this barrier.</p>
          )}
        </div>
      </div>

      {/* Attach Device Modal */}
      {attachModalOpen && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md overflow-y-auto">
          <div className="relative w-full max-w-lg rounded-3xl border border-border bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[92vh] my-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 border-b border-border bg-surface p-5 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-text">Mount Sensor Node to {asset?.name}</h3>
                <p className="mt-0.5 text-xs text-text-muted">Select an unattached device and its percentage position along the line span.</p>
              </div>
              <button
                type="button"
                onClick={() => setAttachModalOpen(false)}
                className="rounded-xl border border-border p-1.5 text-text-muted hover:bg-surface-2 hover:text-text transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {attachError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-danger">
                  {attachError}
                </div>
              )}

              {!availableDevices.length && !attachError ? (
                <div className="rounded-2xl border border-border bg-surface-2 p-6 text-center text-xs text-text-muted">
                  No unattached registered devices are currently available for this organization.
                </div>
              ) : (
                <form id="mount-sensor-form" onSubmit={handleAttachSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="modal-attach-device" className="mb-1.5 block text-xs font-medium text-text-muted">Select Hardware Device</label>
                    <select
                      id="modal-attach-device"
                      required
                      value={attachDeviceId}
                      onChange={(e) => setAttachDeviceId(e.target.value)}
                      className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-xs text-text outline-none focus:border-indigo-500"
                    >
                      <option value="">Choose a registered sensor</option>
                      {availableDevices.map((d) => (
                        <option key={d._id || d.id} value={d._id || d.id}>
                          {d.name || d._id || d.id} ({d._id || d.id})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Position Percentage & Coordinates Controls */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="modal-attach-pos" className="font-semibold text-text">
                        Placement Along Asset Span: <span className="font-mono text-indigo-400 font-bold">{attachPositionPct}%</span>
                      </label>
                      <span className="text-[11px] text-text-muted">Drag slider or click Asset on map</span>
                    </div>

                    <input
                      id="modal-attach-pos"
                      type="range"
                      min="0"
                      max="100"
                      step="1"
                      value={attachPositionPct}
                      onChange={(e) => setAttachPositionPct(Number(e.target.value))}
                      className="w-full accent-indigo-500 cursor-pointer"
                    />

                    {/* Live Lat / Long Coordinate Readout & Input */}
                    <div className="grid grid-cols-2 gap-3 p-3 rounded-2xl border border-border bg-surface-2/60">
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          Latitude (°N)
                        </label>
                        <input
                          type="number"
                          step="0.000001"
                          value={currentMountPoint.lat ? Number(currentMountPoint.lat.toFixed(6)) : ''}
                          onChange={(e) => handleCoordinateChange(e.target.value, currentMountPoint.lng)}
                          placeholder="Latitude"
                          className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          Longitude (°E)
                        </label>
                        <input
                          type="number"
                          step="0.000001"
                          value={currentMountPoint.lng ? Number(currentMountPoint.lng.toFixed(6)) : ''}
                          onChange={(e) => handleCoordinateChange(currentMountPoint.lat, e.target.value)}
                          placeholder="Longitude"
                          className="w-full rounded-xl border border-border bg-surface px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Live Modal Mini-Map Preview with Click-To-Pick */}
                    {points.length >= 2 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-text-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                            <b>Interactive Map Placement:</b> Click along the line to pick
                          </span>
                          <span className="font-mono text-indigo-400 font-bold">
                            {currentMountPoint.lat ? `${currentMountPoint.lat.toFixed(5)}, ${currentMountPoint.lng.toFixed(5)}` : ''}
                          </span>
                        </div>

                        <div className="h-48 w-full rounded-2xl overflow-hidden border border-border bg-surface-2 relative shadow-inner isolate cursor-crosshair">
                          <MapContainer
                            key={`modal-map-${resolvedTheme}-${points.length}`}
                            center={[points[0].lat, points[0].lng]}
                            zoom={15}
                            style={{ height: '100%', width: '100%', borderRadius: '1rem' }}
                            scrollWheelZoom={false}
                            attributionControl={false}
                          >
                            <TileLayer
                              url={isDark
                                ? 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
                                : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'}
                            />
                            <MapResizer />
                            <FitMapBounds points={points} />
                            <MapClickHandler onClick={handleMapPick} />

                            <Polyline
                              positions={points.map(p => [p.lat, p.lng])}
                              pathOptions={{ color: barrierStyle.lineColor || '#f59e0b', weight: 8, opacity: 0.95 }}
                              eventHandlers={{
                                click: (e) => handleMapPick(e.latlng.lat, e.latlng.lng)
                              }}
                            />

                            {points[0] && (
                              <CircleMarker
                                center={[points[0].lat, points[0].lng]}
                                radius={6}
                                pathOptions={{ color: '#ffffff', fillColor: '#10b981', fillOpacity: 1, weight: 2 }}
                              >
                                <Tooltip direction="top">Start (0%)</Tooltip>
                              </CircleMarker>
                            )}

                            {points.length >= 2 && (
                              <CircleMarker
                                center={[points.at(-1).lat, points.at(-1).lng]}
                                radius={6}
                                pathOptions={{ color: '#ffffff', fillColor: '#f97316', fillOpacity: 1, weight: 2 }}
                              >
                                <Tooltip direction="top">End (100%)</Tooltip>
                              </CircleMarker>
                            )}

                            {/* Current moving preview marker */}
                            {currentMountPoint.lat && (
                              <CircleMarker
                                center={[currentMountPoint.lat, currentMountPoint.lng]}
                                radius={10}
                                pathOptions={{ color: '#ffffff', fillColor: '#8b5cf6', fillOpacity: 1, weight: 3 }}
                              >
                                <Tooltip permanent direction="top" offset={[0, -8]}>
                                  <span style={{ fontSize: 10, fontWeight: 700 }}>
                                    Sensor Node ({attachPositionPct}%)
                                  </span>
                                </Tooltip>
                              </CircleMarker>
                            )}
                          </MapContainer>
                        </div>
                      </div>
                    )}
                  </div>
                </form>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-3 border-t border-border bg-surface-2/60 p-4 shrink-0">
              <button
                type="button"
                onClick={() => setAttachModalOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-text-muted hover:bg-surface-2 hover:text-text transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="mount-sensor-form"
                disabled={attaching || !availableDevices.length}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-md hover:bg-indigo-500 transition disabled:opacity-60"
              >
                {attaching && <LoaderCircle className="h-4 w-4 animate-spin" />} Mount Sensor Node
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
