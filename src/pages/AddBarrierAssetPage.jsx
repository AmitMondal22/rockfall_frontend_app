import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  LocateFixed,
  LoaderCircle,
  MapPin,
  Mountain,
  RefreshCw,
  Route,
  Ruler,
  Save,
  ShieldCheck,
  Trash2,
  Plus,
  Cpu,
  Layers,
  Edit3,
  Shield,
  Grid,
  Zap,
  Boxes,
  Radio,
  RotateCcw,
  X,
  Compass,
  Navigation
} from 'lucide-react';
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { BARRIER_STYLES } from '../constants/barrierStyles';

const rmcLayoutForHeight = (h) => {
  const num = Number(h) || 5.0;
  if (num >= 5.75) return { dmM: '6.0', dvM: '2.0', dlM: '6.0' };
  if (num >= 5.25) return { dmM: '5.5', dvM: '2.0', dlM: '5.5' };
  return { dmM: '5.0', dvM: '1.5', dlM: '5.0' };
};

const COMPASS_POINTS = [
  { label: 'N', deg: 0 },
  { label: 'NE', deg: 45 },
  { label: 'E', deg: 90 },
  { label: 'SE', deg: 135 },
  { label: 'S', deg: 180 },
  { label: 'SW', deg: 225 },
  { label: 'W', deg: 270 },
  { label: 'NW', deg: 315 }
];

const normDeg = (deg) => ((Number(deg) || 0) % 360 + 360) % 360;

const compassLabel = (deg) => {
  const n = normDeg(deg);
  return COMPASS_POINTS[Math.round(n / 45) % 8].label;
};

const EARTH_RADIUS_M = 6371000;

const offsetByBearing = (start, bearingDeg, distanceM) => {
  if (!start || !Number.isFinite(distanceM)) return start;
  const brng = (normDeg(bearingDeg) * Math.PI) / 180;
  const dLat = ((Math.cos(brng) * distanceM) / EARTH_RADIUS_M) * (180 / Math.PI);
  const cosLat = Math.cos((start.lat * Math.PI) / 180) || 1e-6;
  const dLng = ((Math.sin(brng) * distanceM) / (EARTH_RADIUS_M * cosLat)) * (180 / Math.PI);
  return {
    lat: Number((start.lat + dLat).toFixed(6)),
    lng: Number((start.lng + dLng).toFixed(6))
  };
};

const computeBearingDeg = (start, end) => {
  if (!start || !end) return 90;
  const lat1 = (start.lat * Math.PI) / 180;
  const lat2 = (end.lat * Math.PI) / 180;
  const dLng = ((end.lng - start.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.round(normDeg((Math.atan2(y, x) * 180) / Math.PI));
};

const generateBarrierPoints = (start, bearingDeg, lengthM, pillarCount) => {
  if (!start) return [];
  const len = Math.max(1, Number(lengthM) || 30);
  const n = Math.max(2, Math.min(40, Math.round(Number(pillarCount) || 4)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const dist = (len * i) / (n - 1);
    out.push(offsetByBearing(start, bearingDeg, dist));
  }
  return out;
};

const rmcPostCode = (idx, total) => {
  if (idx === 0) return 'MES';
  if (idx === total - 1) return 'MED';
  if (total === 4) return idx === 1 ? 'MIS' : 'MID';
  return `P${idx + 1}`;
};

const blankForm = (organizationId = '') => ({
  id: '',
  name: '',
  organizationId,
  locationId: '',
  barrierType: 'RMC_300A',
  modelName: 'RMC 300/A',
  capacityKj: '3000',
  lengthM: '30',
  heightM: '5.0',
  spanM: '10',
  pillarCount: '4',
  startLat: '',
  startLng: '',
  bearingDeg: '90',
  facingDeg: '0',
  dmM: '5.0',
  dvM: '1.5',
  dlM: '5.0',
  maxDropM: '0.5',
  slopeAngleDeg: '0',
  foundationStyle: 'SOLID_ROCK',
  postProfile: 'HEA160 (S275JR)',
  basePlateSpec: '400×550×15 mm (S235JR)',
  cableDiameterMm: '20',
  dissipatorCableMm: '22',
  dissipatorModel: 'A.A./700/04/X',
  mainNetType: 'ASM 3-4-350/300 (Ø350mm)',
  secondaryNetType: 'Hex 8×10 Ø2.20mm',
  shackleSpec: 'M20 U-Shackle',
  clampSpec: 'U-Bolt EN 13411-5',
  showSecondaryNet: true,
  showEnergyDissipators: true,
  showDownslopeAnchor: false,
  offsetAngleDeg: '0',
  description: '',
});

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

const distanceMetres = (start, end) => {
  if (!start || !end) return 0;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const lat1 = toRadians(start.lat);
  const lat2 = toRadians(end.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(end.lng - start.lng);
  const value = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
};

const totalPolylineLength = (points) => {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += distanceMetres(points[i], points[i + 1]);
  }
  return total;
};

const pointAlongPath = (points, positionPct) => {
  if (!points.length) return null;
  if (points.length === 1) return points[0];
  const pct = Math.max(0, Math.min(100, finiteNumber(positionPct) ?? 0));
  const lengths = points.slice(1).map((point, index) => distanceMetres(points[index], point));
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

function MapViewport({ points, anchorPoints = [], locationPoint }) {
  const map = useMap();

  useEffect(() => {
    const allPts = [...points, ...anchorPoints].filter(Boolean);
    if (allPts.length >= 2) {
      map.fitBounds(allPts.map((point) => [point.lat, point.lng]), {
        padding: [48, 48],
        maxZoom: 19,
        animate: true,
      });
      return;
    }
    if (allPts.length === 1) {
      map.setView([allPts[0].lat, allPts[0].lng], 17);
      return;
    }
    if (locationPoint) map.setView([locationPoint.lat, locationPoint.lng], 15);
  }, [points, anchorPoints, locationPoint, map]);

  return null;
}

function MapClickHandler({ onSetStartPoint }) {
  useMapEvents({
    click(event) {
      onSetStartPoint({
        lat: Number(event.latlng.lat.toFixed(6)),
        lng: Number(event.latlng.lng.toFixed(6)),
      });
    },
  });
  return null;
}

function BarrierGeometryMap({
  points = [],
  anchorPoints = [],
  bearingDeg = 90,
  facingDeg = 0,
  devices = [],
  barrierType = 'RMC_300A',
  locationPoint,
  locationName,
  onSetStartPoint,
  theme
}) {
  const isDark = theme === 'dark';
  const tile = isDark
    ? {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
      maxNativeZoom: 16,
      maxZoom: 19
    }
    : {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      maxNativeZoom: 19,
      maxZoom: 19
    };

  const currentStyle = BARRIER_STYLES[barrierType] || BARRIER_STYLES.RMC_300A || BARRIER_STYLES.FENCE_BARRIER;
  const midPt = points.length > 0 ? points[Math.floor(points.length / 2)] : null;
  const faceTip = midPt ? offsetByBearing(midPt, facingDeg, 8) : null;
  const downTip = midPt ? offsetByBearing(midPt, normDeg(facingDeg + 180), 6) : null;

  return (
    <MapContainer
      key={theme}
      center={points[0] ? [points[0].lat, points[0].lng] : (locationPoint ? [locationPoint.lat, locationPoint.lng] : [18.272, 83.078])}
      zoom={17}
      style={{ height: '100%', width: '100%' }}
      scrollWheelZoom
    >
      <TileLayer attribution={tile.attribution} url={tile.url} maxNativeZoom={tile.maxNativeZoom} maxZoom={tile.maxZoom} />
      <MapResizer />
      <MapViewport points={points} anchorPoints={anchorPoints} locationPoint={locationPoint} />
      <MapClickHandler onSetStartPoint={onSetStartPoint} />

      {locationPoint && (
        <CircleMarker
          center={[locationPoint.lat, locationPoint.lng]}
          radius={6}
          pathOptions={{ color: '#38bdf8', fillColor: '#38bdf8', fillOpacity: 0.2, weight: 2 }}
        >
          <Popup>{locationName || 'Selected location'} site reference</Popup>
        </CircleMarker>
      )}

      {/* Upslope bracing cables (Cmont) + DM anchor blocks */}
      {points.map((pt, idx) => {
        const anchor = anchorPoints[idx];
        if (!anchor) return null;
        return (
          <Polyline
            key={`cmont-${idx}`}
            positions={[[pt.lat, pt.lng], [anchor.lat, anchor.lng]]}
            pathOptions={{ color: '#22c55e', weight: 1.8, dashArray: '4, 3', opacity: 0.9 }}
          />
        );
      })}
      {anchorPoints.map((anchor, idx) => anchor && (
        <CircleMarker
          key={`dm-${idx}`}
          center={[anchor.lat, anchor.lng]}
          radius={3.5}
          pathOptions={{ color: '#052e16', fillColor: '#22c55e', fillOpacity: 1, weight: 1 }}
        />
      ))}

      {/* Facing direction arrow (Upslope / Anchor side) */}
      {midPt && faceTip && (
        <>
          <Polyline positions={[[midPt.lat, midPt.lng], [faceTip.lat, faceTip.lng]]} pathOptions={{ color: '#06b6d4', weight: 2.5 }} />
          <CircleMarker center={[faceTip.lat, faceTip.lng]} radius={4} pathOptions={{ color: '#fff', fillColor: '#06b6d4', fillOpacity: 1, weight: 1.5 }}>
            <Tooltip permanent direction="top" offset={[0, -4]}>
              <span style={{ fontSize: 9, fontWeight: 700, color: '#0e7490' }}>
                FACE {Math.round(normDeg(facingDeg))}° {compassLabel(facingDeg)}
              </span>
            </Tooltip>
          </CircleMarker>
        </>
      )}
      {midPt && downTip && (
        <Polyline positions={[[midPt.lat, midPt.lng], [downTip.lat, downTip.lng]]} pathOptions={{ color: '#f43f5e', weight: 2, dashArray: '3, 3' }} />
      )}

      {/* Outer contrast line */}
      {points.length >= 2 && (
        <Polyline
          positions={points.map((point) => [point.lat, point.lng])}
          pathOptions={{
            color: isDark ? '#0f172a' : '#312e81',
            weight: (currentStyle.weight || 6) + 4,
            opacity: 0.55
          }}
        />
      )}

      {/* Auto-generated Asset Line */}
      {points.length >= 2 && (
        <Polyline
          positions={points.map((point) => [point.lat, point.lng])}
          pathOptions={{
            color: currentStyle.lineColor,
            weight: currentStyle.weight,
            dashArray: currentStyle.dashArray || undefined,
            opacity: 0.95
          }}
        />
      )}

      {/* Auto-generated Pillar Post Markers (MES, MIS, MID, MED) */}
      {points.map((point, index) => {
        const isStart = index === 0;
        const isEnd = index === points.length - 1 && points.length > 1;
        const color = isStart ? '#10b981' : (isEnd ? '#f97316' : currentStyle.lineColor);
        const code = rmcPostCode(index, points.length);
        const label = isStart ? `Start (${code})` : (isEnd ? `End (${code})` : code);

        return (
          <CircleMarker
            key={`post-${index}`}
            center={[point.lat, point.lng]}
            radius={isStart || isEnd ? 9 : 6}
            pathOptions={{ color: '#ffffff', fillColor: color, fillOpacity: 1, weight: 2.5 }}
          >
            <Tooltip permanent direction="top" offset={[0, -7]}>
              <span style={{ fontSize: 9, fontWeight: 700 }}>{label}</span>
            </Tooltip>
            <Popup>
              <div style={{ color: '#111', fontSize: 12 }}>
                <strong>{label}</strong>
                <p style={{ margin: '4px 0 0', fontFamily: 'monospace', fontSize: 11 }}>
                  {point.lat.toFixed(6)}, {point.lng.toFixed(6)}
                </p>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}

      {/* Attached Device Markers along auto-generated line */}
      {points.length >= 2 && devices.map((dev, idx) => {
        const posPct = dev.asset_position_pct ?? dev.assetPositionPct ?? dev.positionPct ?? ((idx + 1) / (devices.length + 1) * 100);
        const devPt = pointAlongPath(points, posPct);
        if (!devPt) return null;

        return (
          <CircleMarker
            key={`dev-${dev.id || dev._id || idx}`}
            center={[devPt.lat, devPt.lng]}
            radius={8}
            pathOptions={{ color: '#ffffff', fillColor: '#8b5cf6', fillOpacity: 1, weight: 2.5 }}
          >
            <Tooltip permanent direction="bottom" offset={[0, 7]}>
              <span style={{ fontSize: 9, fontWeight: 700, background: '#8b5cf6', color: '#fff', padding: '1px 5px', borderRadius: 4, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Radio style={{ width: 9, height: 9 }} /> {dev.name || dev.id}
              </span>
            </Tooltip>
          </CircleMarker>
        );
      })}

      <div className="leaflet-bottom leaflet-left">
        <div className="leaflet-control rounded-xl border border-border bg-surface/95 px-3 py-1.5 text-[11px] font-medium text-text shadow-lg flex items-center gap-2">
          <Compass className="w-3.5 h-3.5 text-cyan-400" />
          <span className="font-mono font-bold">
            Line {Math.round(normDeg(bearingDeg))}° {compassLabel(bearingDeg)} · Facing {Math.round(normDeg(facingDeg))}° {compassLabel(facingDeg)}
          </span>
          <span className="text-text-dim">({points.length} posts)</span>
        </div>
      </div>
    </MapContainer>
  );
}

function FieldLabel({ htmlFor, children, required = false }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-text-muted">
      {children}{required && <span className="ml-1 text-danger" aria-hidden="true">*</span>}
    </label>
  );
}

const inputClass = 'w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-text outline-none transition placeholder:text-text-dim focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 disabled:cursor-not-allowed disabled:opacity-65';
const DISTANCE_FORMAT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

export default function AddBarrierAssetPage() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const { user, isAdmin, isSuperAdmin, isOrgAdmin, isProjectUser, isLocationUser } = useAuth();
  const canManageBarrier = isSuperAdmin || isAdmin || isOrgAdmin || isProjectUser || isLocationUser;
  const { resolvedTheme } = useTheme();

  const [form, setForm] = useState(() => blankForm(isAdmin ? '' : String(user?.organizationId || '')));
  const [organizations, setOrganizations] = useState([]);
  const [locations, setLocations] = useState([]);
  const [attachedDevices, setAttachedDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (isAdmin || !user?.organizationId || isEdit) return;
    setForm((current) => ({ ...current, organizationId: String(user.organizationId) }));
  }, [isAdmin, user?.organizationId, isEdit]);

  useEffect(() => {
    if (!canManageBarrier && !loading) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    const loadData = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const organizationRequest = isAdmin
          ? api.organizations.getAll()
          : (user?.organizationId ? api.organizations.getById(user.organizationId) : api.organizations.getAll());
        const [organizationResponse, locationResponse] = await Promise.all([
          organizationRequest,
          api.locations.getAll(isAdmin ? undefined : user?.organizationId),
        ]);
        if (!active) return;

        const rawOrgs = Array.isArray(organizationResponse.organizations)
          ? organizationResponse.organizations
          : organizationResponse.organization ? [organizationResponse.organization] : [];
        const loadedOrganizations = rawOrgs.map(o => ({
          ...o,
          _id: o._id || o.id,
          id: o.id || o._id,
          name: o.name || o._id || o.id
        }));

        const rawLocs = Array.isArray(locationResponse.locations)
          ? locationResponse.locations
          : locationResponse.location ? [locationResponse.location] : [];
        const loadedLocations = rawLocs.map(l => ({
          ...l,
          _id: l._id || l.id,
          id: l.id || l._id,
          organizationId: l.organizationId || l.org_id,
          org_id: l.org_id || l.organizationId,
          name: l.name || l._id || l.id
        }));

        setOrganizations(loadedOrganizations);
        setLocations(loadedLocations);

        // If in Edit Mode, fetch existing asset data
        if (isEdit) {
          const assetRes = await api.assets.getById(id);
          const assetData = assetRes.asset || assetRes.data || assetRes;
          if (assetData) {
            let rawCoords = assetData.coordinates || [];
            if (typeof rawCoords === 'string') {
              try { rawCoords = JSON.parse(rawCoords); } catch (e) { rawCoords = []; }
            }
            if (!Array.isArray(rawCoords)) rawCoords = [];

            const specs = typeof assetData.specifications === 'string'
              ? (() => { try { return JSON.parse(assetData.specifications); } catch (e) { return {}; } })()
              : (assetData.specifications || {});

            const hVal = String(specs.heightM ?? '5.0');
            const autoLayout = rmcLayoutForHeight(hVal);
            const parsedPts = rawCoords
              .map((c) => Array.isArray(c) ? pointFrom({ lat: c[0], lng: c[1] }) : pointFrom(c))
              .filter(Boolean);
            const firstPt = parsedPts[0] || pointFrom({ lat: specs.startLat, lng: specs.startLng });
            const lastPt = parsedPts.length >= 2 ? parsedPts[parsedPts.length - 1] : null;
            const inferredBearing = finiteNumber(specs.bearingDeg) !== null
              ? Math.round(normDeg(specs.bearingDeg))
              : (firstPt && lastPt ? computeBearingDeg(firstPt, lastPt) : 90);
            const inferredFacing = finiteNumber(specs.facingDeg) !== null
              ? Math.round(normDeg(specs.facingDeg))
              : Math.round(normDeg(inferredBearing + 270));
            const inferredLength = specs.lengthM ?? (parsedPts.length >= 2 ? totalPolylineLength(parsedPts).toFixed(1) : '30');

            setAttachedDevices(Array.isArray(assetData.devices) ? assetData.devices : []);
            setForm({
              id: String(assetData.id || assetData._id || id),
              name: assetData.name || '',
              organizationId: String(assetData.org_id || assetData.organizationId || ''),
              locationId: String(assetData.location_id || assetData.locationId || ''),
              barrierType: assetData.asset_type || specs.barrierType || 'RMC_300A',
              modelName: specs.modelName || 'RMC 300/A',
              capacityKj: String(specs.capacityKj ?? '3000'),
              lengthM: String(inferredLength),
              heightM: hVal,
              spanM: String(specs.spanM ?? '10'),
              pillarCount: String(specs.pillarCount ?? Math.max(2, parsedPts.length || 4)),
              startLat: firstPt ? String(firstPt.lat) : '',
              startLng: firstPt ? String(firstPt.lng) : '',
              bearingDeg: String(inferredBearing),
              facingDeg: String(inferredFacing),
              dmM: String(specs.dmM ?? autoLayout.dmM),
              dvM: String(specs.dvM ?? autoLayout.dvM),
              dlM: String(specs.dlM ?? autoLayout.dlM),
              maxDropM: String(specs.maxDropM ?? '0.5'),
              slopeAngleDeg: String(specs.slopeAngleDeg ?? '0'),
              foundationStyle: specs.foundationStyle || 'SOLID_ROCK',
              postProfile: specs.postProfile || 'HEA160 (S275JR)',
              basePlateSpec: specs.basePlateSpec || '400×550×15 mm (S235JR)',
              cableDiameterMm: String(specs.cableDiameterMm ?? '20'),
              dissipatorCableMm: String(specs.dissipatorCableMm ?? '22'),
              dissipatorModel: specs.dissipatorModel || 'A.A./700/04/X',
              mainNetType: specs.mainNetType || 'ASM 3-4-350/300 (Ø350mm)',
              secondaryNetType: specs.secondaryNetType || 'Hex 8×10 Ø2.20mm',
              shackleSpec: specs.shackleSpec || 'M20 U-Shackle',
              clampSpec: specs.clampSpec || 'U-Bolt EN 13411-5',
              showSecondaryNet: specs.showSecondaryNet !== false,
              showEnergyDissipators: specs.showEnergyDissipators !== false,
              showDownslopeAnchor: Boolean(specs.showDownslopeAnchor),
              offsetAngleDeg: String(specs.offsetAngleDeg ?? '0'),
              description: assetData.description || specs.description || '',
            });
          }
        } else if (!form.organizationId && loadedOrganizations.length === 1) {
          const singleOrgId = loadedOrganizations[0]._id || loadedOrganizations[0].id;
          const orgLocs = loadedLocations.filter(l => String(l.organizationId || l.org_id) === singleOrgId);
          setForm(current => ({
            ...current,
            organizationId: singleOrgId,
            locationId: orgLocs.length === 1 ? (orgLocs[0]._id || orgLocs[0].id) : current.locationId
          }));
        }
      } catch (error) {
        if (active) setLoadError(error.message || 'Unable to load Asset data.');
      } finally {
        if (active) setLoading(false);
      }
    };

    loadData();
    return () => { active = false; };
  }, [id, isEdit, isAdmin, canManageBarrier, loadAttempt, user?.organizationId]);

  const organizationOptions = useMemo(() => {
    const values = [...organizations];
    const userOrganizationId = String(user?.organizationId || user?.org_id || '');
    if (userOrganizationId && !values.some((organization) => String(organization._id || organization.id) === userOrganizationId)) {
      values.push({ _id: userOrganizationId, id: userOrganizationId, name: user?.organizationName || userOrganizationId });
    }
    return values;
  }, [organizations, user]);

  const filteredLocations = useMemo(() => {
    if (!form.organizationId) return locations;
    return locations.filter((location) => {
      const locOrg = String(location.organizationId || location.org_id || '');
      return !locOrg || locOrg === String(form.organizationId);
    });
  }, [form.organizationId, locations]);

  const selectedLocation = useMemo(() => {
    return locations.find((location) => (
      String(location._id || location.id) === String(form.locationId)
    )) || null;
  }, [locations, form.locationId]);

  const locationPoint = useMemo(() => pointFrom(selectedLocation), [selectedLocation]);

  // Seed Start Point automatically from selected Location when blank on new asset
  useEffect(() => {
    if (isEdit || !locationPoint) return;
    setForm((prev) => {
      if (prev.startLat !== '' && prev.startLng !== '') return prev;
      return { ...prev, startLat: String(locationPoint.lat), startLng: String(locationPoint.lng) };
    });
  }, [isEdit, locationPoint]);

  const startPoint = useMemo(() => pointFrom({ lat: form.startLat, lng: form.startLng }), [form.startLat, form.startLng]);
  const bearingNum = normDeg(finiteNumber(form.bearingDeg) ?? 90);
  const facingNum = normDeg(finiteNumber(form.facingDeg) ?? normDeg(bearingNum + 270));
  const lengthNum = Math.max(1, finiteNumber(form.lengthM) ?? 30);
  const pillarCountNum = Math.max(2, Math.min(40, Math.round(finiteNumber(form.pillarCount) ?? 4)));
  const dmNum = Math.max(1, finiteNumber(form.dmM) ?? 5.0);

  const generatedPoints = useMemo(
    () => generateBarrierPoints(startPoint, bearingNum, lengthNum, pillarCountNum),
    [startPoint, bearingNum, lengthNum, pillarCountNum]
  );

  const anchorPoints = useMemo(
    () => generatedPoints.map((pt) => offsetByBearing(pt, facingNum, dmNum)),
    [generatedPoints, facingNum, dmNum]
  );

  const endPoint = generatedPoints.length >= 2 ? generatedPoints[generatedPoints.length - 1] : null;
  const computedTotalLength = useMemo(() => totalPolylineLength(generatedPoints), [generatedPoints]);

  const setField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (submitError) setSubmitError('');
  };

  const handleSetStartPoint = useCallback((point) => {
    setForm((current) => ({
      ...current,
      startLat: String(point.lat),
      startLng: String(point.lng),
    }));
    setSubmitError('');
  }, []);

  const handleUseMyGps = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handleSetStartPoint({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6))
        });
      },
      () => setSubmitError('Could not read GPS location from browser.')
    );
  };

  const handleSetBearing = (deg) => {
    const b = Math.round(normDeg(deg));
    setForm((cur) => ({
      ...cur,
      bearingDeg: String(b),
      facingDeg: String(Math.round(normDeg(b + 270)))
    }));
    setSubmitError('');
  };

  const submitAsset = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitError('');

    const assetId = form.id.trim() || `asset_${Date.now()}`;
    const name = form.name.trim();
    const barrierType = form.barrierType.trim();

    if (name.length < 2) {
      setSubmitError('Asset name must contain at least 2 characters.');
      return;
    }
    if (!form.organizationId || !form.locationId) {
      setSubmitError('Select the organization and location that own this barrier.');
      return;
    }

    if (!startPoint || generatedPoints.length < 2) {
      setSubmitError('Enter valid Start Latitude & Longitude (or click once on the map) so the barrier line can be auto-generated.');
      return;
    }

    const coordinates = generatedPoints;
    const capacityKj = finiteNumber(form.capacityKj);
    const lengthM = lengthNum;
    const heightM = finiteNumber(form.heightM);

    setSubmitting(true);
    try {
      const specifications = {
        barrierType,
        modelName: form.modelName.trim() || 'RMC 300/A',
        capacityKj,
        lengthM,
        heightM,
        spanM: Number((lengthM / Math.max(1, pillarCountNum - 1)).toFixed(2)),
        pillarCount: pillarCountNum,
        startLat: startPoint.lat,
        startLng: startPoint.lng,
        endLat: endPoint?.lat,
        endLng: endPoint?.lng,
        bearingDeg: Math.round(bearingNum),
        facingDeg: Math.round(facingNum),
        dmM: finiteNumber(form.dmM) || 5.0,
        dvM: finiteNumber(form.dvM) || 1.5,
        dlM: finiteNumber(form.dlM) || 5.0,
        maxDropM: finiteNumber(form.maxDropM) || 0.5,
        slopeAngleDeg: finiteNumber(form.slopeAngleDeg) || 0,
        foundationStyle: form.foundationStyle || 'SOLID_ROCK',
        postProfile: form.postProfile.trim() || 'HEA160 (S275JR)',
        basePlateSpec: form.basePlateSpec.trim() || '400×550×15 mm (S235JR)',
        cableDiameterMm: finiteNumber(form.cableDiameterMm) || 20,
        dissipatorCableMm: finiteNumber(form.dissipatorCableMm) || 22,
        dissipatorModel: form.dissipatorModel.trim() || 'A.A./700/04/X',
        mainNetType: form.mainNetType.trim() || 'ASM 3-4-350/300 (Ø350mm)',
        secondaryNetType: form.secondaryNetType.trim() || 'Hex 8×10 Ø2.20mm',
        shackleSpec: form.shackleSpec.trim() || 'M20 U-Shackle',
        clampSpec: form.clampSpec.trim() || 'U-Bolt EN 13411-5',
        showSecondaryNet: Boolean(form.showSecondaryNet),
        showEnergyDissipators: Boolean(form.showEnergyDissipators),
        showDownslopeAnchor: Boolean(form.showDownslopeAnchor),
        offsetAngleDeg: finiteNumber(form.offsetAngleDeg) || 0
      };

      const payload = {
        _id: assetId,
        id: assetId,
        name,
        locationId: form.locationId,
        location_id: form.locationId,
        organizationId: form.organizationId,
        org_id: form.organizationId,
        asset_type: barrierType,
        description: form.description.trim() || undefined,
        specifications,
        coordinates,
        metadata: {
          scene3d: {
            modelType: barrierType === 'FENCE_BARRIER' ? 'FENCING' : barrierType,
            ...specifications
          }
        }
      };

      if (isEdit) {
        await api.assets.update(id, payload);
      } else {
        await api.assets.create(payload);
      }

      navigate('/assets', {
        replace: true,
        state: { createdAssetId: assetId },
      });
    } catch (error) {
      setSubmitError(error.message || `Unable to ${isEdit ? 'update' : 'create'} asset.`);
    } finally {
      setSubmitting(false);
    }
  };

  if (!canManageBarrier) {
    return (
      <div className="mx-auto max-w-3xl text-text">
        <button type="button" onClick={() => navigate('/assets')} className="mb-5 inline-flex items-center gap-2 text-sm text-text-muted transition hover:text-text">
          <ArrowLeft className="h-4 w-4" /> Back to assets
        </button>
        <section className="rounded-3xl border border-border bg-surface p-8 text-center shadow-sm">
          <ShieldCheck className="mx-auto h-10 w-10 text-text-muted" />
          <h1 className="mt-4 text-xl font-semibold">Asset management requires administrator access</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm text-text-muted">Administrators and authorized project engineers can register and configure physical barriers.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-text">
      <header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <button type="button" onClick={() => navigate('/assets')} className="mb-4 inline-flex items-center gap-2 text-sm text-text-muted transition hover:text-text">
            <ArrowLeft className="h-4 w-4" /> Back to assets
          </button>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-info">
            <Mountain className="h-4 w-4" /> {isEdit ? 'Edit Asset Geometry' : 'Physical Asset registry'}
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
            {isEdit ? `Edit Barrier: ${form.name || id}` : 'Add Asset'}
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-text-muted">
            Enter engineering specs, start GPS coordinate, span length, and compass bearing / facing degree (N, E, S, W) — the barrier line, posts, and anchors auto-generate directly on the map.
          </p>
        </div>
      </header>

      {loading && (
        <div className="flex min-h-64 items-center justify-center gap-3 rounded-3xl border border-border bg-surface text-sm text-text-muted">
          <LoaderCircle className="h-5 w-5 animate-spin text-info" /> Loading asset and geometry data…
        </div>
      )}

      {!loading && loadError && (
        <div className="rounded-3xl border border-rose-500/30 bg-surface p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">Data could not be loaded</h2>
              <p className="mt-1 text-sm text-text-muted">{loadError}</p>
            </div>
            <button type="button" onClick={() => setLoadAttempt((value) => value + 1)} className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2 text-xs font-semibold transition hover:border-indigo-500">
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          </div>
        </div>
      )}

      {!loading && !loadError && (
        <form onSubmit={submitAsset} className="space-y-6">
          {submitError && (
            <div role="alert" aria-live="assertive" className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Section 1: Identity & Ownership */}
          <section className="overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
            <div className="border-b border-border bg-gradient-to-r from-indigo-500/10 via-transparent to-transparent px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-info"><Building2 className="h-4.5 w-4.5" /></span>
                <div><h2 className="font-semibold">Identity and Site Ownership</h2><p className="text-xs text-text-muted">Link this Asset to its managing organization and site location.</p></div>
              </div>
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
              <div>
                <FieldLabel htmlFor="asset-id">Asset ID (Auto-generated)</FieldLabel>
                <input id="asset-id" autoComplete="off" value={form.id} onChange={(event) => setField('id', event.target.value)} disabled={isEdit} className={`${inputClass} font-mono ${isEdit ? 'opacity-60 cursor-not-allowed' : ''}`} placeholder="Leave blank to auto-generate" />
              </div>
              <div>
                <FieldLabel htmlFor="asset-name" required>Asset Name</FieldLabel>
                <input id="asset-name" required minLength="2" value={form.name} onChange={(event) => setField('name', event.target.value)} className={inputClass} placeholder="e.g. Catch Fence Sector 04" />
              </div>
              <div>
                <FieldLabel htmlFor="asset-organization" required>Organization</FieldLabel>
                <select
                  id="asset-organization"
                  required
                  disabled={!isAdmin}
                  value={form.organizationId}
                  onChange={(event) => {
                    const orgId = event.target.value;
                    const locsForOrg = locations.filter(l => !orgId || String(l.organizationId || l.org_id) === orgId);
                    const nextLocId = locsForOrg.length === 1 ? (locsForOrg[0]._id || locsForOrg[0].id) : '';
                    setForm((current) => ({ ...current, organizationId: orgId, locationId: nextLocId }));
                  }}
                  className={inputClass}
                >
                  <option value="">Select organization</option>
                  {organizationOptions.map((organization) => (
                    <option key={organization._id || organization.id} value={organization._id || organization.id}>
                      {organization.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="asset-location" required>Location (Site)</FieldLabel>
                <select
                  id="asset-location"
                  required
                  disabled={!form.organizationId && organizationOptions.length > 1}
                  value={form.locationId}
                  onChange={(event) => setField('locationId', event.target.value)}
                  className={inputClass}
                >
                  <option value="">Select location</option>
                  {filteredLocations.map((location) => (
                    <option key={location._id || location.id} value={location._id || location.id}>
                      {location.name}
                    </option>
                  ))}
                </select>
                {form.organizationId && !filteredLocations.length && (
                  <p className="mt-1.5 text-[11px] text-warning">No active locations are registered for this organization.</p>
                )}
              </div>
              {selectedLocation && (
                <div className="flex items-start gap-3 rounded-2xl border border-border bg-surface-2 p-4 sm:col-span-2 lg:col-span-4">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-info" />
                  <div><p className="text-sm font-semibold">{selectedLocation.name}</p><p className="mt-0.5 text-xs text-text-muted">{selectedLocation.address || 'No address has been recorded for this location.'}{locationPoint ? ` · ${locationPoint.lat.toFixed(6)}, ${locationPoint.lng.toFixed(6)}` : ' · No reference coordinates recorded.'}</p></div>
                </div>
              )}
            </div>
          </section>

          {/* Section 2: Technical Specifications */}
          <section className="overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
            <div className="border-b border-border bg-gradient-to-r from-emerald-500/10 via-transparent to-transparent px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 text-success"><Ruler className="h-4.5 w-4.5" /></span>
                <div><h2 className="font-semibold">Asset Engineering Specifications</h2><p className="text-xs text-text-muted">Record the rated kinetic energy dissipation and Asset dimensions.</p></div>
              </div>
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
              <div>
                <FieldLabel htmlFor="barrier-type" required>Asset Type</FieldLabel>
                <select id="barrier-type" required value={form.barrierType} onChange={(event) => setField('barrierType', event.target.value)} className={inputClass}>
                  <option value="RMC_300A">Rockfall Barrier — RMC 300/A (HEA160 + Ring Net)</option>
                  <option value="FENCE_BARRIER">Flexible Catch Fence</option>
                  <option value="DRAPERY_NET">Drapery Mesh / Wire Net</option>
                  <option value="ROCK_SHED">Protective Rock Shed</option>
                  <option value="ATTENUATOR">Attenuator System</option>
                  <option value="EMBANKMENT">Reinforced Embankment</option>
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="capacity-kj" required>Rated Capacity (kJ)</FieldLabel>
                <input id="capacity-kj" required type="number" min="1" step="any" value={form.capacityKj} onChange={(event) => setField('capacityKj', event.target.value)} className={inputClass} placeholder="e.g. 3000" />
              </div>
              <div>
                <FieldLabel htmlFor="length-m" required>Total Span Length (m)</FieldLabel>
                <input id="length-m" required type="number" min="1" step="any" value={form.lengthM} onChange={(event) => setField('lengthM', event.target.value)} className={inputClass} placeholder="e.g. 30" />
              </div>
              <div>
                <FieldLabel htmlFor="height-m" required>Barrier Height H (m)</FieldLabel>
                <input
                  id="height-m"
                  required
                  type="number"
                  min="0.5"
                  step="0.5"
                  value={form.heightM}
                  onChange={(event) => {
                    const h = event.target.value;
                    const layout = rmcLayoutForHeight(h);
                    setForm((cur) => ({ ...cur, heightM: h, ...layout }));
                  }}
                  className={inputClass}
                  placeholder="5.0 / 5.5 / 6.0"
                />
              </div>

              {/* RMC 300/A Geometric & Structural Parameters */}
              <div>
                <FieldLabel htmlFor="model-name">Model / Drawing Ref</FieldLabel>
                <input id="model-name" value={form.modelName} onChange={(e) => setField('modelName', e.target.value)} className={inputClass} placeholder="RMC 300/A" />
              </div>
              <div>
                <FieldLabel htmlFor="span-m">Post-to-Post Span (m)</FieldLabel>
                <input id="span-m" type="number" min="2" step="0.5" value={form.spanM} onChange={(e) => setField('spanM', e.target.value)} className={inputClass} placeholder="10" />
              </div>
              <div>
                <FieldLabel htmlFor="pillar-count">Posts / Pillars (MES..MED)</FieldLabel>
                <input id="pillar-count" type="number" min="2" max="40" value={form.pillarCount} onChange={(e) => setField('pillarCount', e.target.value)} className={inputClass} placeholder="4" />
              </div>
              <div>
                <FieldLabel htmlFor="foundation-style">Foundation Type</FieldLabel>
                <select id="foundation-style" value={form.foundationStyle} onChange={(e) => setField('foundationStyle', e.target.value)} className={inputClass}>
                  <option value="SOLID_ROCK">Solid Rock (Micropile + Grout)</option>
                  <option value="LOOSE_SOIL">Loose Soil (Tubular Clutch)</option>
                  <option value="CONCRETE_PAD">Concrete Pad</option>
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="dm-m">DM — Upslope Anchor (m)</FieldLabel>
                <input id="dm-m" type="number" min="1" step="0.5" value={form.dmM} onChange={(e) => setField('dmM', e.target.value)} className={inputClass} placeholder="5.0 / 5.5 / 6.0" />
              </div>
              <div>
                <FieldLabel htmlFor="dv-m">DV — Lateral Offset (m)</FieldLabel>
                <input id="dv-m" type="number" min="0.5" step="0.5" value={form.dvM} onChange={(e) => setField('dvM', e.target.value)} className={inputClass} placeholder="1.5 / 2.0" />
              </div>
              <div>
                <FieldLabel htmlFor="dl-m">DL — Lateral Span (m)</FieldLabel>
                <input id="dl-m" type="number" min="1" step="0.5" value={form.dlM} onChange={(e) => setField('dlM', e.target.value)} className={inputClass} placeholder="5.0 / 5.5 / 6.0" />
              </div>
              <div>
                <FieldLabel htmlFor="max-drop-m">Max Post Drop (± m)</FieldLabel>
                <input id="max-drop-m" type="number" min="0.1" step="0.1" value={form.maxDropM} onChange={(e) => setField('maxDropM', e.target.value)} className={inputClass} placeholder="0.5" />
              </div>
              <div>
                <FieldLabel htmlFor="post-profile">Post Steel Profile</FieldLabel>
                <input id="post-profile" value={form.postProfile} onChange={(e) => setField('postProfile', e.target.value)} className={inputClass} />
              </div>
              <div>
                <FieldLabel htmlFor="base-plate">Base Plate Spec</FieldLabel>
                <input id="base-plate" value={form.basePlateSpec} onChange={(e) => setField('basePlateSpec', e.target.value)} className={inputClass} />
              </div>
              <div>
                <FieldLabel htmlFor="cable-mm">Steel Cable Ø (mm)</FieldLabel>
                <input id="cable-mm" type="number" value={form.cableDiameterMm} onChange={(e) => setField('cableDiameterMm', e.target.value)} className={inputClass} />
              </div>
              <div>
                <FieldLabel htmlFor="dissipator-model">Energy Dissipator</FieldLabel>
                <input id="dissipator-model" value={form.dissipatorModel} onChange={(e) => setField('dissipatorModel', e.target.value)} className={inputClass} />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel htmlFor="main-net">Main Interception Net</FieldLabel>
                <input id="main-net" value={form.mainNetType} onChange={(e) => setField('mainNetType', e.target.value)} className={inputClass} />
              </div>
              <div className="sm:col-span-2">
                <FieldLabel htmlFor="secondary-net">Secondary Interception Net</FieldLabel>
                <input id="secondary-net" value={form.secondaryNetType} onChange={(e) => setField('secondaryNetType', e.target.value)} className={inputClass} />
              </div>
              <div>
                <FieldLabel htmlFor="shackle-spec">Shackles</FieldLabel>
                <input id="shackle-spec" value={form.shackleSpec} onChange={(e) => setField('shackleSpec', e.target.value)} className={inputClass} />
              </div>
              <div>
                <FieldLabel htmlFor="clamp-spec">Wire Rope Grips / Clamps</FieldLabel>
                <input id="clamp-spec" value={form.clampSpec} onChange={(e) => setField('clampSpec', e.target.value)} className={inputClass} />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-5 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.showSecondaryNet} onChange={(e) => setField('showSecondaryNet', e.target.checked)} className="accent-emerald-500" />
                  Secondary Hex Mesh (8×10)
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.showEnergyDissipators} onChange={(e) => setField('showEnergyDissipators', e.target.checked)} className="accent-amber-500" />
                  Energy Dissipators (Type 1 & 2)
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.showDownslopeAnchor} onChange={(e) => setField('showDownslopeAnchor', e.target.checked)} className="accent-pink-500" />
                  Downslope Offset Anchor (≥3m)
                </label>
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <FieldLabel htmlFor="description">Engineering Notes & Description</FieldLabel>
                <input id="description" value={form.description} onChange={(event) => setField('description', event.target.value)} className={inputClass} placeholder="e.g. High-tensile steel mesh Asset installed on upper mountain slope." />
              </div>
            </div>
          </section>

          {/* Section 3: Auto-Generated Placement, Bearing & Facing Compass */}
          <section className="overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
            <div className="border-b border-border bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent px-5 py-4 sm:px-6 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400"><Compass className="h-4.5 w-4.5" /></span>
                <div>
                  <h2 className="font-semibold">Auto-Generate Barrier Position & Facing Direction</h2>
                  <p className="text-xs text-text-muted">Set Start GPS, Length, Line Direction & Facing Degree (N / E / S / W). Click anywhere on the map to move the Start Anchor.</p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {locationPoint && (
                  <button
                    type="button"
                    onClick={() => handleSetStartPoint(locationPoint)}
                    className="px-3 py-1.5 rounded-xl border border-border bg-surface-2 text-xs font-semibold hover:bg-surface-3 transition"
                  >
                    <MapPin className="w-3.5 h-3.5 inline mr-1 text-indigo-400" /> Use Site GPS
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleUseMyGps}
                  className="px-3 py-1.5 rounded-xl border border-emerald-500/30 text-emerald-400 bg-emerald-500/10 text-xs font-semibold hover:bg-emerald-500/20 transition"
                >
                  <LocateFixed className="w-3.5 h-3.5 inline mr-1" /> My GPS
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-0">
              {/* Left Parametric Controls */}
              <div className="lg:col-span-5 p-5 space-y-4 border-b lg:border-b-0 lg:border-r border-border bg-surface-2/30">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <FieldLabel htmlFor="start-lat" required>Start Latitude</FieldLabel>
                    <input
                      id="start-lat"
                      type="number"
                      step="any"
                      value={form.startLat}
                      onChange={(e) => setField('startLat', e.target.value)}
                      className={`${inputClass} font-mono`}
                      placeholder="e.g. 23.443089"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="start-lng" required>Start Longitude</FieldLabel>
                    <input
                      id="start-lng"
                      type="number"
                      step="any"
                      value={form.startLng}
                      onChange={(e) => setField('startLng', e.target.value)}
                      className={`${inputClass} font-mono`}
                      placeholder="e.g. 85.122139"
                    />
                  </div>
                </div>

                {/* Line Direction (Start -> End Bearing 0-360) */}
                <div className="rounded-2xl border border-border bg-surface p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-text flex items-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5 text-indigo-400" />
                      Start → End Direction
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        max="360"
                        value={Math.round(bearingNum)}
                        onChange={(e) => handleSetBearing(e.target.value)}
                        className="w-16 rounded-lg border border-border bg-surface-2 px-2 py-1 text-xs font-mono font-bold text-right"
                      />
                      <span className="text-xs font-mono font-bold text-indigo-400 w-7">° {compassLabel(bearingNum)}</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="360"
                    step="1"
                    value={bearingNum}
                    onChange={(e) => handleSetBearing(e.target.value)}
                    className="w-full accent-indigo-500"
                  />
                  <div className="grid grid-cols-8 gap-1">
                    {COMPASS_POINTS.map((cp) => (
                      <button
                        key={`br-${cp.label}`}
                        type="button"
                        onClick={() => handleSetBearing(cp.deg)}
                        className={`py-1 rounded-lg text-[10px] font-bold border transition ${Math.round(bearingNum) === cp.deg ? 'bg-indigo-600 text-white border-indigo-500' : 'border-border/60 bg-surface-2 hover:bg-surface-3 text-text-muted'}`}
                      >
                        {cp.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Barrier Facing / Upslope Anchor Angle (0-360) */}
                <div className="rounded-2xl border border-border bg-surface p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-text flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-cyan-400" />
                      Facing / Upslope Angle
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        max="360"
                        value={Math.round(facingNum)}
                        onChange={(e) => setField('facingDeg', String(Math.round(normDeg(e.target.value))))}
                        className="w-16 rounded-lg border border-border bg-surface-2 px-2 py-1 text-xs font-mono font-bold text-right"
                      />
                      <span className="text-xs font-mono font-bold text-cyan-400 w-7">° {compassLabel(facingNum)}</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="360"
                    step="1"
                    value={facingNum}
                    onChange={(e) => setField('facingDeg', String(Math.round(normDeg(e.target.value))))}
                    className="w-full accent-cyan-500"
                  />
                  <div className="grid grid-cols-8 gap-1">
                    {COMPASS_POINTS.map((cp) => (
                      <button
                        key={`fc-${cp.label}`}
                        type="button"
                        onClick={() => setField('facingDeg', String(cp.deg))}
                        className={`py-1 rounded-lg text-[10px] font-bold border transition ${Math.round(facingNum) === cp.deg ? 'bg-cyan-600 text-white border-cyan-500' : 'border-border/60 bg-surface-2 hover:bg-surface-3 text-text-muted'}`}
                      >
                        {cp.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setField('facingDeg', String(Math.round(normDeg(bearingNum - 90))))}
                      className="py-1 rounded-lg border border-border text-[10px] font-semibold hover:bg-surface-2"
                    >
                      ↺ Left of Line (-90°)
                    </button>
                    <button
                      type="button"
                      onClick={() => setField('facingDeg', String(Math.round(normDeg(bearingNum + 90))))}
                      className="py-1 rounded-lg border border-border text-[10px] font-semibold hover:bg-surface-2"
                    >
                      ↻ Right of Line (+90°)
                    </button>
                  </div>
                </div>

                {/* Auto-Calculated End Point & Summary */}
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 text-xs space-y-1.5 font-mono">
                  <div className="flex justify-between">
                    <span className="text-text-muted">Auto End (MED):</span>
                    <span className="font-bold text-emerald-400">
                      {endPoint ? `${endPoint.lat.toFixed(6)}, ${endPoint.lng.toFixed(6)}` : 'Set Start GPS'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Span / Posts:</span>
                    <span className="font-bold">{DISTANCE_FORMAT.format(computedTotalLength)} m · {pillarCountNum} posts ({(lengthNum / Math.max(1, pillarCountNum - 1)).toFixed(1)}m c/c)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Upslope Anchors (DM):</span>
                    <span className="font-bold text-cyan-400">{dmNum.toFixed(1)} m → {Math.round(facingNum)}° {compassLabel(facingNum)}</span>
                  </div>
                </div>

                {attachedDevices.length > 0 && (
                  <div className="pt-2 border-t border-border/60">
                    <span className="text-[11px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-1.5">
                      <Cpu className="w-3.5 h-3.5 text-indigo-400" />
                      {attachedDevices.length} Attached Sensors
                    </span>
                    <div className="mt-2 space-y-1">
                      {attachedDevices.map((d, i) => (
                        <div key={d.id || d._id || i} className="p-2 rounded-lg bg-surface border border-border/50 text-[11px] flex items-center justify-between">
                          <span className="font-semibold truncate">{d.name || d.id}</span>
                          <span className="font-mono text-indigo-400 font-bold">{Math.round(d.asset_position_pct ?? 50)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Live Auto-Preview Map */}
              <div className="lg:col-span-7 relative min-h-[460px] h-[540px] bg-surface-2">
                <BarrierGeometryMap
                  points={generatedPoints}
                  anchorPoints={anchorPoints}
                  bearingDeg={bearingNum}
                  facingDeg={facingNum}
                  devices={attachedDevices}
                  barrierType={form.barrierType}
                  locationPoint={locationPoint}
                  locationName={selectedLocation?.name}
                  onSetStartPoint={handleSetStartPoint}
                  theme={resolvedTheme}
                />
              </div>
            </div>
          </section>

          {/* Submit Button Bar */}
          <div className="flex items-center justify-between gap-4 pt-2">
            <button
              type="button"
              onClick={() => navigate('/assets')}
              className="px-5 py-2.5 rounded-xl border border-border bg-surface text-sm font-semibold text-text hover:bg-surface-2 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition shadow-md disabled:opacity-50"
            >
              {submitting ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{isEdit ? 'Save Asset Updates' : 'Deploy Asset'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
