import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    AreaChart, Area, ScatterChart, Scatter, ZAxis, Cell, Legend
} from 'recharts';
import api from '../services/api';
import wsService from '../services/websocket';
import { DeviceDetailsSkeleton } from '../components/Skeleton';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../hooks/useAuth';
import {
    ArrowLeft, Battery, Signal, Activity, Clock, Save, RotateCcw, Zap,
    Mountain, User as UserIcon, Move, Heart, AlertCircle, RefreshCw,
    Calendar, Filter, X, Radio, Compass, ShieldAlert, Hash, Layers,
    CheckCircle2, AlertTriangle, Code2
} from 'lucide-react';
import {
    hasValue,
    battPct,
    csqPct,
    energyKJ,
    formatFixed,
    formatFlagsHex,
    FLAG_DEFINITIONS,
    EVENT_COLORS,
    EVENT_TEXT_CLASSES,
    extractPacketFields,
    detectAvailableColumns,
    toNumberOrNull
} from '../utils/telemetryFields';

const formatLastSeen = (ts) => {
    if (!ts) return null;
    const d = new Date(ts);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
};

const formatLastRestart = (ts) => {
    if (!ts) return null;
    const d = new Date(ts);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
    });
};

const EVENT_ICONS = {
    ROCKFALL: Mountain,
    IMPACT: Mountain,
    HUMAN_ACTIVITY: UserIcon,
    HUMAN: UserIcon,
    MOTION: Move,
    OTHER_EVENT: Activity,
    PERIODIC_12H: Clock,
    BOOT_STATUS: RefreshCw,
    HEARTBEAT: Heart,
    OTHER: Activity
};

const TIME_RANGES = [
    { label: '24 Hours', value: '24h' },
    { label: '7 Days', value: '7d' },
    { label: '30 Days', value: '30d' },
    { label: 'All Recorded', value: 'all' },
    { label: 'Custom Range', value: 'custom' }
];

const THRESHOLD_LIMITS = {
    MOTION_G: { min: 0.005, max: 1.0, step: 0.001 },
    PEAK_G: { min: 0.05, max: 10.0, step: 0.01 },
    ROCK_PEAK_G: { min: 0.2, max: 20.0, step: 0.01 },
    ROCK_DUR_MS: { min: 10, max: 5000, step: 1 },
    HUMAN_PEAK_MAX_G: { min: 0.2, max: 20.0, step: 0.01 },
    HUMAN_DUR_MS: { min: 10, max: 20000, step: 1 },
    HUMAN_PEAKS: { min: 1, max: 50, step: 1 },
    ACT_MIN_MG: { min: 1, max: 10000, step: 1 },
    ACT_MIN_TIME_MS: { min: 1, max: 5000, step: 1 }
};

export default function DeviceDetailsPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { resolvedTheme } = useTheme();
    const { isOrgAdmin } = useAuth();
    const isDark = resolvedTheme === 'dark';

    const [device, setDevice] = useState(null);
    const [liveData, setLiveData] = useState(null);
    const [threshold, setThreshold] = useState({});
    const [thresholdDirty, setThresholdDirty] = useState(false);
    const [timeRange, setTimeRange] = useState('all');
    const [fromDate, setFromDate] = useState('');
    const [toDate, setToDate] = useState('');
    const [appliedCustomDates, setAppliedCustomDates] = useState({ from: '', to: '' });
    const [stats, setStats] = useState({});
    const [saving, setSaving] = useState(false);
    const [events, setEvents] = useState([]);
    const [deviceLoading, setDeviceLoading] = useState(true);
    const [deviceError, setDeviceError] = useState('');
    const [historyError, setHistoryError] = useState('');
    const fetchDebounceRef = useRef(null);
    const deviceRequestRef = useRef(0);
    const historyRequestRef = useRef(0);

    const fetchDeviceInfo = useCallback(async (updateThreshold = false) => {
        const requestId = ++deviceRequestRef.current;
        setDeviceError('');
        try {
            const d = await api.devices.getById(id);
            if (requestId !== deviceRequestRef.current) return;
            setDevice(d.device);
            const apiThreshold = d.device?.thresholdConfig || {};
            if (updateThreshold) {
                setThreshold(apiThreshold);
                setThresholdDirty(false);
            }
        } catch (error) {
            if (requestId === deviceRequestRef.current) setDeviceError(error.message || 'Device data could not be loaded.');
        } finally {
            if (requestId === deviceRequestRef.current) setDeviceLoading(false);
        }
    }, [id]);

    const fetchHistoricalData = useCallback(async (range = timeRange, customFrom = appliedCustomDates.from, customTo = appliedCustomDates.to) => {
        const requestId = ++historyRequestRef.current;
        const statsParams = {
            range,
            window: range === '24h' ? '1h' : range === '7d' ? '6h' : '1d'
        };
        const eventsParams = {
            range,
            limit: '200'
        };

        if (range === 'custom' || customFrom || customTo) {
            if (customFrom) {
                statsParams.fromDate = customFrom;
                eventsParams.fromDate = customFrom;
            }
            if (customTo) {
                statsParams.toDate = customTo;
                eventsParams.toDate = customTo;
            }
            statsParams.range = 'custom';
            eventsParams.range = 'custom';
            statsParams.window = '6h';
        }

        const [statsResult, eventsResult] = await Promise.allSettled([
            api.historical.getStats(id, statsParams),
            api.historical.getEvents(id, eventsParams)
        ]);

        if (requestId !== historyRequestRef.current) return;
        if (statsResult.status === 'fulfilled') setStats(statsResult.value || {});
        if (eventsResult.status === 'fulfilled') setEvents(eventsResult.value.events || []);
        const failures = [statsResult, eventsResult].filter(result => result.status === 'rejected');
        setHistoryError(failures.length ? failures[0].reason?.message || 'Some historical data could not be loaded.' : '');
    }, [id, timeRange, appliedCustomDates]);

    const debouncedFetchHistorical = useCallback(() => {
        if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
        fetchDebounceRef.current = setTimeout(() => {
            fetchHistoricalData();
            fetchDebounceRef.current = null;
        }, 2000);
    }, [fetchHistoricalData]);

    useEffect(() => {
        fetchDeviceInfo(true);
        fetchHistoricalData();

        const unsub = wsService.on('device_update', (msg) => {
            if (msg.deviceId !== id) return;
            const raw = msg.data || {};
            const parsed = extractPacketFields(raw);
            const liveTimestamp = parsed.timestamp || msg.timestamp || new Date().toISOString();

            const liveEventObj = {
                ...raw,
                id: raw.id || `live_${Date.now()}`,
                _id: raw.id || `live_${Date.now()}`,
                uid: id,
                timestamp: liveTimestamp,
                ts: liveTimestamp,
                _time: liveTimestamp,
                event_type: parsed.event_type || raw.event_type || 'OTHER',
                type: parsed.packet_type || parsed.event_type || raw.event_type || 'OTHER',
                source: msg.source || parsed.source || raw.source
            };

            setLiveData(prev => ({
                ...(prev || {}),
                ...parsed,
                ts: liveTimestamp,
                source: msg.source || parsed.source || prev?.source
            }));

            setEvents(prev => [liveEventObj, ...prev.slice(0, 199)]);

            setDevice(prev => prev ? {
                ...prev,
                status: prev.status === 'ALERT' ? 'ALERT' : 'ONLINE',
                ...(hasValue(parsed.battery) ? { battery: parsed.battery } : {}),
                ...(hasValue(parsed.csq) ? { csq: parsed.csq } : {}),
                ...(hasValue(parsed.rssi) ? { rssi: parsed.rssi } : {}),
                ...(hasValue(parsed.snr) ? { snr: parsed.snr } : {}),
                ...(hasValue(parsed.f_port) ? { f_port: parsed.f_port } : {}),
                ...(hasValue(parsed.packet_type) ? { lastPacketType: parsed.packet_type, last_packet_type: parsed.packet_type } : {}),
                ...(hasValue(parsed.sequence) ? { lastSequence: parsed.sequence, last_sequence: parsed.sequence } : {}),
                ...(hasValue(parsed.x_g) ? { x_g: parsed.x_g } : {}),
                ...(hasValue(parsed.y_g) ? { y_g: parsed.y_g } : {}),
                ...(hasValue(parsed.z_g) ? { z_g: parsed.z_g } : {}),
                ...(hasValue(parsed.roll_deg) ? { roll_deg: parsed.roll_deg } : {}),
                ...(hasValue(parsed.pitch_deg) ? { pitch_deg: parsed.pitch_deg } : {}),
                ...(hasValue(parsed.dropped_packets) ? { dropped_packets: parsed.dropped_packets } : {}),
                lastSeen: liveTimestamp,
                lastEvent: liveEventObj
            } : prev);

            debouncedFetchHistorical();
        });
        wsService.connect(`/ws/device/${id}`);
        const refreshTimer = window.setInterval(() => {
            fetchDeviceInfo(false);
        }, 30000);

        return () => {
            window.clearInterval(refreshTimer);
            unsub();
            wsService.disconnect();
            if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
            deviceRequestRef.current += 1;
            historyRequestRef.current += 1;
        };
    }, [id, fetchDeviceInfo, fetchHistoricalData, debouncedFetchHistorical]);

    const handleRangeChange = (range) => {
        setTimeRange(range);
        if (range !== 'custom') {
            setAppliedCustomDates({ from: '', to: '' });
            fetchHistoricalData(range, '', '');
        }
    };

    const handleApplyCustomDates = (e) => {
        if (e) e.preventDefault();
        if (!fromDate && !toDate) return;
        setTimeRange('custom');
        setAppliedCustomDates({ from: fromDate, to: toDate });
        fetchHistoricalData('custom', fromDate, toDate);
    };

    const handleResetCustomDates = () => {
        setFromDate('');
        setToDate('');
        setAppliedCustomDates({ from: '', to: '' });
        setTimeRange('all');
        fetchHistoricalData('all', '', '');
    };

    const formatTimeAxis = useCallback((timeStr) => {
        if (!timeStr) return '--';
        const d = new Date(timeStr);
        if (isNaN(d.getTime())) return '--';
        return d.toLocaleDateString('en-IN', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }, []);

    // Normalize all event rows once
    const normalizedEvents = useMemo(
        () => events.map((e, idx) => ({ raw: e, fields: extractPacketFields(e), key: e.id || e._id || idx })),
        [events]
    );

    const availableColumns = useMemo(() => detectAvailableColumns(events), [events]);

    // Extract latest available parameters (merge liveData > latest event > device.lastEvent > device)
    const latestFromEvent = useMemo(() => (normalizedEvents[0]?.fields || {}), [normalizedEvents]);
    const latestFromDevice = useMemo(() => extractPacketFields(device?.lastEvent || device?.last_event || {}), [device]);

    const latest = useMemo(() => {
        const pick = (key, deviceVal = null) => {
            if (liveData && hasValue(liveData[key])) return liveData[key];
            if (hasValue(latestFromEvent[key])) return latestFromEvent[key];
            if (hasValue(latestFromDevice[key])) return latestFromDevice[key];
            if (hasValue(deviceVal)) return deviceVal;
            return null;
        };

        const mergedFlags = liveData?.flags || latestFromEvent.flags || latestFromDevice.flags || null;

        return {
            battery: pick('battery', device?.battery),
            battery_mv: pick('battery_mv', device?.battery_mv),
            csq: pick('csq', device?.csq),
            rssi: pick('rssi', device?.rssi),
            snr: pick('snr', device?.snr),
            f_port: pick('f_port', device?.f_port),
            f_cnt: pick('f_cnt', device?.f_cnt),
            dr: pick('dr', device?.dr),
            frequency: pick('frequency', device?.frequency),
            spreading_factor: pick('spreading_factor', device?.spreading_factor),
            bandwidth: pick('bandwidth', device?.bandwidth),
            gateway_id: pick('gateway_id', device?.gateway_id),
            dev_addr: pick('dev_addr', device?.dev_addr),
            packet_length: pick('packet_length', device?.packet_length),
            version: pick('version'),
            packet_type: pick('packet_type', device?.lastPacketType || device?.last_packet_type),
            packet_type_code: pick('packet_type_code'),
            event_type: pick('event_type', device?.lastPacketType || device?.last_packet_type),
            source: pick('source'),
            sequence: pick('sequence', device?.lastSequence || device?.last_sequence),
            peak_g: pick('peak_g'),
            x_g: pick('x_g', device?.x_g),
            y_g: pick('y_g', device?.y_g),
            z_g: pick('z_g', device?.z_g),
            roll_deg: pick('roll_deg', device?.roll_deg),
            pitch_deg: pick('pitch_deg', device?.pitch_deg),
            duration_ms: pick('duration_ms'),
            motion_duration_ms: pick('motion_duration_ms'),
            peaks: pick('peaks'),
            peak_crossings: pick('peak_crossings'),
            sample_count: pick('sample_count'),
            event_count: pick('event_count'),
            valid_captures: pick('valid_captures'),
            invalid_captures: pick('invalid_captures'),
            dropped_packets: pick('dropped_packets', device?.dropped_packets),
            energy_g2: pick('energy_g2'),
            mean_g: pick('mean_g'),
            flags_byte: pick('flags_byte'),
            raw_hex: pick('raw_hex'),
            raw_base64: pick('raw_base64'),
            flags: mergedFlags,
            timestamp: liveData?.ts || device?.lastSeen || latestFromEvent.timestamp || latestFromDevice.timestamp || null
        };
    }, [liveData, latestFromEvent, latestFromDevice, device]);

    // Build chart series only from real available values
    const historicalPeakG = useMemo(() => {
        if (stats.peakG && stats.peakG.length > 0) {
            return stats.peakG.map(p => ({
                time: formatTimeAxis(p._time || p.time || p.timestamp),
                rawTime: new Date(p._time || p.time || p.timestamp).getTime(),
                value: parseFloat(p._value ?? p.value)
            })).filter(p => !Number.isNaN(p.value) && !Number.isNaN(p.rawTime)).sort((a, b) => a.rawTime - b.rawTime);
        }
        return normalizedEvents
            .filter(e => hasValue(e.fields.peak_g) && hasValue(e.fields.timestamp))
            .sort((a, b) => new Date(a.fields.timestamp) - new Date(b.fields.timestamp))
            .slice(-60)
            .map(e => ({
                time: formatTimeAxis(e.fields.timestamp),
                rawTime: new Date(e.fields.timestamp).getTime(),
                value: e.fields.peak_g
            }));
    }, [stats.peakG, normalizedEvents, formatTimeAxis]);

    const energyTrend = useMemo(() => {
        if (stats.energy && stats.energy.length > 0) {
            return stats.energy.map(p => ({
                time: formatTimeAxis(p._time || p.time || p.timestamp),
                rawTime: new Date(p._time || p.time || p.timestamp).getTime(),
                value: parseFloat(p._value ?? p.value)
            })).filter(p => !Number.isNaN(p.value) && !Number.isNaN(p.rawTime)).sort((a, b) => a.rawTime - b.rawTime);
        }
        return normalizedEvents
            .filter(e => hasValue(e.fields.energy_g2) && hasValue(e.fields.timestamp))
            .sort((a, b) => new Date(a.fields.timestamp) - new Date(b.fields.timestamp))
            .slice(-60)
            .map(e => ({
                time: formatTimeAxis(e.fields.timestamp),
                rawTime: new Date(e.fields.timestamp).getTime(),
                value: e.fields.energy_g2
            }));
    }, [stats.energy, normalizedEvents, formatTimeAxis]);

    const axisTrend = useMemo(() => {
        const sorted = normalizedEvents
            .filter(e => hasValue(e.fields.timestamp) && (hasValue(e.fields.x_g) || hasValue(e.fields.y_g) || hasValue(e.fields.z_g)))
            .sort((a, b) => new Date(a.fields.timestamp) - new Date(b.fields.timestamp))
            .slice(-80);
        return sorted.map(e => ({
            time: formatTimeAxis(e.fields.timestamp),
            x_g: e.fields.x_g,
            y_g: e.fields.y_g,
            z_g: e.fields.z_g
        }));
    }, [normalizedEvents, formatTimeAxis]);

    const tiltTrend = useMemo(() => {
        const sorted = normalizedEvents
            .filter(e => hasValue(e.fields.timestamp) && (hasValue(e.fields.roll_deg) || hasValue(e.fields.pitch_deg)))
            .sort((a, b) => new Date(a.fields.timestamp) - new Date(b.fields.timestamp))
            .slice(-80);
        return sorted.map(e => ({
            time: formatTimeAxis(e.fields.timestamp),
            roll_deg: e.fields.roll_deg,
            pitch_deg: e.fields.pitch_deg
        }));
    }, [normalizedEvents, formatTimeAxis]);

    const radioTrend = useMemo(() => {
        const sorted = normalizedEvents
            .filter(e => hasValue(e.fields.timestamp) && (hasValue(e.fields.rssi) || hasValue(e.fields.snr)))
            .sort((a, b) => new Date(a.fields.timestamp) - new Date(b.fields.timestamp))
            .slice(-80);
        return sorted.map(e => ({
            time: formatTimeAxis(e.fields.timestamp),
            rssi: e.fields.rssi,
            snr: e.fields.snr
        }));
    }, [normalizedEvents, formatTimeAxis]);

    const scatterData = useMemo(() => {
        return normalizedEvents
            .filter(e => hasValue(e.fields.peak_g) && hasValue(e.fields.duration_ms))
            .map((e) => {
                const evtType = (e.fields.packet_type || e.fields.event_type || 'OTHER').toUpperCase();
                const color = EVENT_COLORS[evtType] || '#10b981';
                return {
                    id: e.key,
                    duration: Number(e.fields.duration_ms),
                    peakG: Number(e.fields.peak_g.toFixed(3)),
                    energy: hasValue(e.fields.energy_g2) ? Number(e.fields.energy_g2.toFixed(2)) : null,
                    peaks: e.fields.peaks,
                    sampleCount: e.fields.sample_count,
                    eventType: evtType,
                    color,
                    time: formatTimeAxis(e.fields.timestamp)
                };
            });
    }, [normalizedEvents, formatTimeAxis]);

    if (deviceLoading && !device) return <DeviceDetailsSkeleton />;
    if (!device) {
        return (
            <div className="grid min-h-[420px] place-items-center">
                <div className="max-w-md rounded-2xl border border-border bg-surface p-7 text-center">
                    <AlertCircle className="mx-auto h-8 w-8 text-danger" />
                    <h1 className="mt-3 text-lg font-semibold">Device unavailable</h1>
                    <p className="mt-2 text-sm text-text-muted">{deviceError || 'The device record could not be loaded.'}</p>
                    <button type="button" onClick={() => fetchDeviceInfo(true)} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white"><RefreshCw className="h-4 w-4" /> Retry</button>
                </div>
            </div>
        );
    }

    const handleSaveThreshold = async () => {
        setSaving(true);
        try {
            const clamped = {};
            Object.keys(THRESHOLD_LIMITS).forEach(key => {
                const lim = THRESHOLD_LIMITS[key];
                const rawVal = threshold[key];
                if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
                    let val = Number(rawVal);
                    if (isNaN(val)) val = lim.min;
                    if (val < lim.min) val = lim.min;
                    if (val > lim.max) val = lim.max;
                    clamped[key] = val;
                }
            });
            setThreshold(clamped);
            const res = await api.devices.updateThreshold(id, { thresholdConfig: clamped });
            setDevice(res.device);
            const updatedThreshold = res.device?.thresholdConfig || clamped;
            setThreshold(updatedThreshold);
            setThresholdDirty(false);
            alert('Threshold updated & pushed!');
        } catch (err) { alert(err.message); } finally { setSaving(false); }
    };

    const restoreDefaults = () => {
        setThreshold({
            MOTION_G: 0.05,
            PEAK_G: 0.20,
            ROCK_PEAK_G: 1.50,
            ROCK_DUR_MS: 200,
            HUMAN_PEAK_MAX_G: 1.60,
            HUMAN_DUR_MS: 500,
            HUMAN_PEAKS: 3,
            ACT_MIN_MG: 600,
            ACT_MIN_TIME_MS: 20
        });
        setThresholdDirty(true);
    };

    const chartColors = {
        line: isDark ? '#fff' : '#111',
        grid: isDark ? '#222' : '#e0e0e0',
        tooltip: isDark ? '#111' : '#fff',
        tooltipBorder: isDark ? '#333' : '#e0e0e0',
        tooltipText: isDark ? '#fff' : '#111'
    };

    const CustomScatterTooltip = ({ active, payload }) => {
        if (active && payload && payload.length) {
            const data = payload[0].payload;
            return (
                <div className={`p-3 rounded-xl border shadow-xl ${isDark ? 'bg-[#111] border-[#333] text-white' : 'bg-white border-gray-200 text-black'}`}>
                    <div className="flex items-center gap-2 mb-1.5">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: data.color }} />
                        <span className="font-bold text-xs">{data.eventType}</span>
                        <span className="text-[10px] text-text-dim ml-auto">{data.time}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs mt-2 pt-2 border-t border-border/40">
                        <div><span className="text-text-dim text-[11px]">Peak G:</span> <strong className="font-mono">{data.peakG} G</strong></div>
                        <div><span className="text-text-dim text-[11px]">Duration:</span> <strong className="font-mono">{data.duration} ms</strong></div>
                        {hasValue(data.energy) && (
                            <div><span className="text-text-dim text-[11px]">Energy:</span> <strong className="font-mono text-amber-500">{data.energy} g²</strong></div>
                        )}
                        {hasValue(data.peaks) && (
                            <div><span className="text-text-dim text-[11px]">Peaks:</span> <strong className="font-mono">{data.peaks}</strong></div>
                        )}
                        {hasValue(data.sampleCount) && (
                            <div><span className="text-text-dim text-[11px]">Samples:</span> <strong className="font-mono">{data.sampleCount}</strong></div>
                        )}
                    </div>
                </div>
            );
        }
        return null;
    };

    const maxRecordedPeakG = historicalPeakG.length > 0 ? Math.max(...historicalPeakG.map(p => p.value)) : null;
    const maxRecordedEnergy = energyTrend.length > 0 ? Math.max(...energyTrend.map(p => p.value)) : null;

    const latestEventType = latest.packet_type || latest.event_type;
    const statusDotClass = {
        ONLINE: 'bg-emerald-500',
        OFFLINE: 'bg-slate-400',
        ALERT: 'bg-red-500 animate-pulse',
        MAINTENANCE: 'bg-amber-500'
    }[device.status] || 'bg-slate-400';

    const statusBadgeClass = {
        ONLINE: 'bg-emerald-500/10 text-success border-emerald-500/20',
        OFFLINE: 'bg-slate-500/10 text-text-muted border-border',
        ALERT: 'bg-rose-500/10 text-danger border-rose-500/20',
        MAINTENANCE: 'bg-amber-500/10 text-warning border-amber-500/20'
    }[device.status] || 'bg-surface-2 text-text-muted border-border';

    // Dynamic Primary KPI Cards (ONLY shown when available!)
    const primaryCards = [
        (hasValue(latest.battery) || hasValue(latest.battery_mv)) && {
            label: 'Battery',
            value: battPct(latest.battery, latest.battery_mv),
            sub: hasValue(latest.battery_mv)
                ? `${(Number(latest.battery_mv) / 1000).toFixed(3)} V (${latest.battery_mv} mV)`
                : `${Number(latest.battery).toFixed(2)} V`,
            icon: Battery,
            color: 'text-success'
        },
        hasValue(latest.csq) && {
            label: 'Signal (CSQ)',
            value: csqPct(latest.csq),
            sub: `CSQ ${latest.csq}/31`,
            icon: Signal,
            color: 'text-info'
        },
        hasValue(latest.rssi) && {
            label: 'RSSI',
            value: `${latest.rssi} dBm`,
            icon: Radio,
            color: 'text-indigo-400'
        },
        hasValue(latest.snr) && {
            label: 'SNR',
            value: `${Number(latest.snr).toFixed(1)} dB`,
            icon: Signal,
            color: 'text-cyan-400'
        },
        hasValue(latest.peak_g) && {
            label: 'Peak G',
            value: `${Number(latest.peak_g).toFixed(3)} G`,
            icon: Zap,
            color: 'text-warning'
        },
        hasValue(latest.motion_duration_ms ?? latest.duration_ms) && {
            label: hasValue(latest.motion_duration_ms) ? 'Motion Duration' : 'Duration',
            value: `${latest.motion_duration_ms ?? latest.duration_ms} ms`,
            icon: Clock,
            color: 'text-text-muted'
        },
        hasValue(latestEventType) && {
            label: 'Packet / Event',
            value: latestEventType,
            icon: EVENT_ICONS[String(latestEventType).toUpperCase()] || Activity,
            color: EVENT_TEXT_CLASSES[String(latestEventType).toUpperCase()] || 'text-text-muted'
        },
        hasValue(latest.peak_crossings ?? latest.peaks) && {
            label: hasValue(latest.peak_crossings) ? 'Peak Crossings' : 'Peaks',
            value: latest.peak_crossings ?? latest.peaks,
            icon: Activity,
            color: 'text-accent'
        },
        hasValue(latest.dropped_packets) && {
            label: 'Dropped Packets',
            value: latest.dropped_packets,
            icon: AlertTriangle,
            color: latest.dropped_packets > 0 ? 'text-danger' : 'text-success'
        }
    ].filter(Boolean);

    // Dynamic Secondary Metrics (ONLY shown when available!)
    const secondaryMetrics = [
        hasValue(latest.energy_g2) && { label: 'Energy (g²)', value: Number(latest.energy_g2).toFixed(3) },
        hasValue(latest.energy_g2) && { label: 'Energy (kJ)', value: energyKJ(latest.energy_g2) },
        hasValue(latest.mean_g) && { label: 'Mean G', value: Number(latest.mean_g).toFixed(3) },
        hasValue(latest.sample_count) && { label: 'Sample Count', value: latest.sample_count },
        hasValue(latest.event_count) && { label: 'Event Count', value: latest.event_count },
        hasValue(latest.valid_captures) && { label: 'Valid Captures', value: latest.valid_captures },
        hasValue(latest.invalid_captures) && { label: 'Invalid Captures', value: latest.invalid_captures },
        hasValue(latest.sequence) && { label: 'Sequence', value: `#${latest.sequence}` },
        hasValue(latest.f_port) && { label: 'LoRaWAN FPort', value: latest.f_port },
        hasValue(latest.timestamp) && formatLastSeen(latest.timestamp) && { label: 'Last Seen', value: formatLastSeen(latest.timestamp) },
        hasValue(device.lastRestartAt || device.last_restart_at) && formatLastRestart(device.lastRestartAt || device.last_restart_at) && {
            label: 'Last Restart',
            value: formatLastRestart(device.lastRestartAt || device.last_restart_at)
        }
    ].filter(Boolean);

    // 3-Axis & Tilt Orientation cards (ONLY show section if at least one exists)
    const orientationCards = [
        hasValue(latest.x_g) && { label: 'X-Axis', value: formatFixed(latest.x_g, 3, 'g'), color: 'text-rose-500' },
        hasValue(latest.y_g) && { label: 'Y-Axis', value: formatFixed(latest.y_g, 3, 'g'), color: 'text-emerald-500' },
        hasValue(latest.z_g) && { label: 'Z-Axis', value: formatFixed(latest.z_g, 3, 'g'), color: 'text-blue-500' },
        hasValue(latest.roll_deg) && { label: 'Roll Angle', value: formatFixed(latest.roll_deg, 2, '°'), color: 'text-amber-500' },
        hasValue(latest.pitch_deg) && { label: 'Pitch Angle', value: formatFixed(latest.pitch_deg, 2, '°'), color: 'text-purple-500' }
    ].filter(Boolean);

    // Packet Metadata inspector rows (ONLY show section if at least one exists)
    const packetMetaRows = [
        hasValue(latest.version) && ['Protocol Version', `v${latest.version}`],
        hasValue(latest.packet_type_code) && ['Packet Type Code', String(latest.packet_type_code)],
        hasValue(latest.packet_type) && ['Packet Type', latest.packet_type],
        hasValue(latest.packet_length) && ['Packet Length', `${latest.packet_length} bytes`],
        hasValue(latest.source) && ['Source', latest.source],
        hasValue(latest.sequence) && ['Sequence #', String(latest.sequence)],
        hasValue(latest.f_cnt) && ['Frame Counter (FCnt)', String(latest.f_cnt)],
        hasValue(latest.f_port) && ['FPort', String(latest.f_port)],
        hasValue(latest.dr) && ['Data Rate (DR)', `DR${latest.dr}`],
        hasValue(latest.frequency) && ['Frequency', `${(Number(latest.frequency) / 1e6).toFixed(3)} MHz`],
        hasValue(latest.spreading_factor) && ['Spreading Factor', `SF${latest.spreading_factor}`],
        hasValue(latest.bandwidth) && ['Bandwidth', `${latest.bandwidth} kHz`],
        hasValue(latest.rssi) && ['RSSI', `${latest.rssi} dBm`],
        hasValue(latest.snr) && ['SNR', `${Number(latest.snr).toFixed(1)} dB`],
        hasValue(latest.gateway_id) && ['Gateway ID', latest.gateway_id],
        hasValue(latest.dev_addr) && ['DevAddr', latest.dev_addr],
        hasValue(latest.battery_mv) && ['Battery (mV)', `${latest.battery_mv} mV (${(Number(latest.battery_mv) / 1000).toFixed(3)} V)`],
        hasValue(latest.flags_byte) && ['Flags Byte', `${formatFlagsHex(latest.flags_byte)} (${latest.flags_byte})`],
        hasValue(latest.raw_hex) && ['Raw Hex', latest.raw_hex],
        hasValue(latest.raw_base64) && ['Raw Base64', latest.raw_base64]
    ].filter(Boolean);

    // Dynamic Recent Events Table Columns (ONLY show columns with at least 1 real value!)
    const eventColumns = [
        { key: 'time', label: 'Time', always: true },
        { key: 'type', label: 'Type' },
        { key: 'source', label: 'Source' },
        { key: 'sequence', label: 'Seq' },
        { key: 'peak_g', label: 'Peak G' },
        { key: 'x_g', label: 'X (g)' },
        { key: 'y_g', label: 'Y (g)' },
        { key: 'z_g', label: 'Z (g)' },
        { key: 'roll_deg', label: 'Roll (°)' },
        { key: 'pitch_deg', label: 'Pitch (°)' },
        { key: 'duration_ms', label: 'Duration' },
        { key: 'peaks', label: 'Peaks' },
        { key: 'sample_count', label: 'Samples' },
        { key: 'event_count', label: 'Events' },
        { key: 'valid_captures', label: 'Valid' },
        { key: 'invalid_captures', label: 'Invalid' },
        { key: 'dropped_packets', label: 'Dropped' },
        { key: 'energy_g2', label: 'Energy (g²)' },
        { key: 'energy_kj', label: 'Energy (kJ)', dependsOn: 'energy_g2' },
        { key: 'mean_g', label: 'Mean G' },
        { key: 'battery', label: 'Battery' },
        { key: 'csq', label: 'CSQ' },
        { key: 'rssi', label: 'RSSI' },
        { key: 'snr', label: 'SNR' },
        { key: 'f_port', label: 'FPort' },
        { key: 'flags', label: 'Active Flags' }
    ].filter(col => col.always || availableColumns.has(col.dependsOn || col.key));

    // Device Information rows (hide optional rows that aren't available!)
    const deviceInfoRows = [
        ['Device ID', device._id || device.id],
        ['Sensor Name', device.name],
        hasValue(device.dev_eui || device.devEui) && ['DevEUI', device.dev_eui || device.devEui],
        hasValue(device.communication_type || device.communicationType) && ['Communication Type', device.communication_type || device.communicationType],
        hasValue(device.status) && ['Status', device.status],
        ['Mounted Asset', device.asset?.name || device.asset_id || device.assetId || null],
        hasValue(device.assetPositionPct ?? device.asset_position_pct) && ['Asset Position', `${device.assetPositionPct ?? device.asset_position_pct}%`],
        hasValue(device.ratedLoadKn ?? device.rated_load_kn) && ['Rated Load', `${device.ratedLoadKn ?? device.rated_load_kn} kN`],
        hasValue(device.location || device.locationRef?.name) && ['Location (Site)', device.location || device.locationRef?.name],
        hasValue(device.project?.name) && ['Parent Project', device.project?.name],
        hasValue(device.organization?.name || device.organizationId || device.org_id) && ['Organization', device.organization?.name || device.organizationId || device.org_id],
        hasValue(device.lat) && ['Latitude', String(device.lat)],
        hasValue(device.lng) && ['Longitude', String(device.lng)],
        hasValue(device.thresholdVersion ?? device.threshold_version) && ['Threshold Version', `v${device.thresholdVersion ?? device.threshold_version}`],
        hasValue(latest.packet_type) && ['Last Packet Type', latest.packet_type],
        hasValue(latest.sequence) && ['Last Sequence', `#${latest.sequence}`],
        hasValue(device.description) && ['Description', device.description],
        hasValue(device.createdAt || device.created_at) && ['Created', new Date(device.createdAt || device.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })]
    ].filter(Boolean);

    const pageWarnings = [deviceError, historyError].filter(Boolean);
    const inputCls = `px-3 py-2 bg-surface-2 border border-border rounded-xl text-xs focus:outline-none transition ${isDark ? 'text-white focus:border-white' : 'text-[#111] focus:border-[#111]'}`;

    const renderCellValue = (colKey, f) => {
        switch (colKey) {
            case 'time':
                return f.timestamp ? new Date(f.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: 'short', year: 'numeric' }) : '';
            case 'type': {
                const evtType = f.packet_type || f.event_type;
                if (!hasValue(evtType)) return null;
                const Icon = EVENT_ICONS[String(evtType).toUpperCase()] || Activity;
                return (
                    <span className={`flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${EVENT_TEXT_CLASSES[String(evtType).toUpperCase()] || ''}`}>
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        {evtType}
                    </span>
                );
            }
            case 'source':
                return hasValue(f.source) ? <span className="px-2 py-0.5 rounded-md bg-surface-2 border border-border text-[10px] font-semibold">{f.source}</span> : null;
            case 'sequence':
                return hasValue(f.sequence) ? <span className="font-mono text-xs">#{f.sequence}</span> : null;
            case 'peak_g':
                return hasValue(f.peak_g) ? <span className="font-mono font-medium">{Number(f.peak_g).toFixed(3)}</span> : null;
            case 'x_g':
                return hasValue(f.x_g) ? <span className="font-mono text-xs">{Number(f.x_g).toFixed(3)}</span> : null;
            case 'y_g':
                return hasValue(f.y_g) ? <span className="font-mono text-xs">{Number(f.y_g).toFixed(3)}</span> : null;
            case 'z_g':
                return hasValue(f.z_g) ? <span className="font-mono text-xs">{Number(f.z_g).toFixed(3)}</span> : null;
            case 'roll_deg':
                return hasValue(f.roll_deg) ? <span className="font-mono text-xs">{Number(f.roll_deg).toFixed(2)}°</span> : null;
            case 'pitch_deg':
                return hasValue(f.pitch_deg) ? <span className="font-mono text-xs">{Number(f.pitch_deg).toFixed(2)}°</span> : null;
            case 'duration_ms':
                return hasValue(f.motion_duration_ms ?? f.duration_ms) ? `${f.motion_duration_ms ?? f.duration_ms} ms` : null;
            case 'peaks':
                return hasValue(f.peak_crossings ?? f.peaks) ? (f.peak_crossings ?? f.peaks) : null;
            case 'sample_count':
                return hasValue(f.sample_count) ? f.sample_count : null;
            case 'event_count':
                return hasValue(f.event_count) ? f.event_count : null;
            case 'valid_captures':
                return hasValue(f.valid_captures) ? f.valid_captures : null;
            case 'invalid_captures':
                return hasValue(f.invalid_captures) ? f.invalid_captures : null;
            case 'dropped_packets':
                return hasValue(f.dropped_packets) ? (
                    <span className={`font-mono text-xs ${f.dropped_packets > 0 ? 'text-danger font-semibold' : ''}`}>{f.dropped_packets}</span>
                ) : null;
            case 'energy_g2':
                return hasValue(f.energy_g2) ? <span className="font-mono text-amber-500">{Number(f.energy_g2).toFixed(2)}</span> : null;
            case 'energy_kj':
                return hasValue(f.energy_g2) ? <span className="font-mono">{energyKJ(f.energy_g2)}</span> : null;
            case 'mean_g':
                return hasValue(f.mean_g) ? <span className="font-mono">{Number(f.mean_g).toFixed(3)}</span> : null;
            case 'battery':
                return (hasValue(f.battery) || hasValue(f.battery_mv))
                    ? (hasValue(f.battery_mv) ? `${(Number(f.battery_mv) / 1000).toFixed(3)} V` : battPct(f.battery))
                    : null;
            case 'csq':
                return hasValue(f.csq) ? csqPct(f.csq) : null;
            case 'rssi':
                return hasValue(f.rssi) ? <span className="font-mono text-xs">{f.rssi} dBm</span> : null;
            case 'snr':
                return hasValue(f.snr) ? <span className="font-mono text-xs">{Number(f.snr).toFixed(1)} dB</span> : null;
            case 'f_port':
                return hasValue(f.f_port) ? <span className="font-mono text-xs">{f.f_port}</span> : null;
            case 'flags': {
                if (!f.flags) return null;
                const activeFlags = FLAG_DEFINITIONS.filter(def => f.flags[def.key] === true);
                if (activeFlags.length === 0) {
                    return <span className="text-[10px] text-success font-semibold">OK</span>;
                }
                return (
                    <div className="flex flex-wrap gap-1">
                        {activeFlags.map(def => (
                            <span
                                key={def.key}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                                    def.severity === 'danger'
                                        ? 'bg-rose-500/15 text-danger'
                                        : def.severity === 'warning'
                                            ? 'bg-amber-500/15 text-warning'
                                            : 'bg-sky-500/15 text-info'
                                }`}
                            >
                                {def.label}
                            </span>
                        ))}
                    </div>
                );
            }
            default:
                return null;
        }
    };

    const flagCountInfo = latest.flags ? FLAG_DEFINITIONS.filter(def => typeof latest.flags[def.key] === 'boolean') : [];
    const activeFlagsCount = flagCountInfo.filter(def => latest.flags[def.key] === true).length;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <button onClick={() => navigate(-1)} className="p-2.5 rounded-xl border border-border hover:bg-surface-3 transition"><ArrowLeft className="w-5 h-5" /></button>
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h1 className="text-2xl font-bold">{device.name}</h1>
                            {hasValue(device.status) && (
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusBadgeClass}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass}`} />
                                    {device.status}
                                </span>
                            )}
                            {hasValue(device.communication_type || device.communicationType) && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                                    {device.communication_type || device.communicationType}
                                </span>
                            )}
                        </div>
                        <p className="text-text-muted text-sm mt-0.5 font-mono">
                            {device._id || device.id}
                            {hasValue(device.dev_eui || device.devEui) ? ` • DevEUI: ${device.dev_eui || device.devEui}` : ''}
                            {hasValue(device.organization?.name || device.organizationId || device.org_id) ? ` • ${device.organization?.name || device.organizationId || device.org_id}` : ''}
                        </p>
                    </div>
                </div>

                {/* Time Range Selector */}
                <div className="flex flex-wrap items-center gap-1 bg-surface border border-border p-1 rounded-xl">
                    <Calendar className="w-4 h-4 ml-2 mr-1 text-text-dim" />
                    {TIME_RANGES.map(r => (
                        <button
                            key={r.value}
                            onClick={() => handleRangeChange(r.value)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${timeRange === r.value ? (isDark ? 'bg-white text-black shadow' : 'bg-black text-white shadow-sm') : 'text-text-muted hover:text-text'}`}
                        >
                            {r.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Custom Date Range Picker Toolbar */}
            {timeRange === 'custom' && (
                <form onSubmit={handleApplyCustomDates} className="flex flex-wrap items-center gap-3 bg-surface border border-border rounded-2xl p-4 transition-all duration-300">
                    <div className="flex items-center gap-2">
                        <Filter className="w-4 h-4 text-warning" />
                        <span className="text-xs font-semibold text-text-muted">Custom Date Filter:</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <label className="text-xs text-text-muted">From:</label>
                        <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className={inputCls} required />
                    </div>
                    <div className="flex items-center gap-2">
                        <label className="text-xs text-text-muted">To:</label>
                        <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} className={inputCls} required />
                    </div>
                    <button type="submit" className="px-4 py-2 bg-warning text-black rounded-xl text-xs font-semibold hover:bg-warning/90 transition shadow-sm">Apply Range</button>
                    {(appliedCustomDates.from || appliedCustomDates.to) && (
                        <button type="button" onClick={handleResetCustomDates} className="flex items-center gap-1 px-3 py-2 border border-border rounded-xl text-xs text-text-muted hover:text-text transition">
                            <X className="w-3.5 h-3.5" /> Clear
                        </button>
                    )}
                    {appliedCustomDates.from && appliedCustomDates.to && (
                        <span className="text-xs text-text-dim ml-auto">
                            Showing records between <strong className="text-text">{appliedCustomDates.from}</strong> and <strong className="text-text">{appliedCustomDates.to}</strong> ({events.length} records found)
                        </span>
                    )}
                </form>
            )}

            {pageWarnings.length > 0 && (
                <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-warning sm:flex-row sm:items-center">
                    <span className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{pageWarnings.join(' ')}</span>
                    <button type="button" onClick={() => { fetchDeviceInfo(false); fetchHistoricalData(); }} className="self-start font-semibold underline underline-offset-4 sm:self-auto">Retry</button>
                </div>
            )}

            {/* TOP DYNAMIC METRICS ROW (only shows parameters available on this device) */}
            {primaryCards.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                    {primaryCards.map(m => {
                        const Icon = m.icon;
                        return (
                            <div key={m.label} className="bg-surface border border-border rounded-2xl p-4 shadow-sm">
                                <div className="flex items-center gap-2 text-text-dim text-xs mb-2">
                                    <Icon className={`w-3.5 h-3.5 ${m.color}`} />
                                    <span className="truncate">{m.label}</span>
                                </div>
                                <p className="text-xl font-bold text-text truncate">{m.value}</p>
                                {m.sub && <p className="text-[10px] text-text-dim mt-0.5 font-mono">{m.sub}</p>}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* SECONDARY DYNAMIC METRICS ROW */}
            {secondaryMetrics.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {secondaryMetrics.map(m => (
                        <div key={m.label} className="bg-surface border border-border rounded-2xl p-3.5 flex justify-between items-center gap-2 shadow-sm">
                            <span className="text-text-dim text-xs truncate">{m.label}</span>
                            <span className="text-sm font-bold text-text font-mono truncate">{m.value}</span>
                        </div>
                    ))}
                </div>
            )}

            {/* 3-AXIS ACCELERATION & TILT ANGLES (shown ONLY when available) */}
            {orientationCards.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                    <div className="flex items-center gap-2 mb-4">
                        <Compass className="w-4 h-4 text-indigo-400" />
                        <h2 className="font-semibold text-sm">3-Axis Acceleration & Tilt Orientation</h2>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                        {orientationCards.map(c => (
                            <div key={c.label} className="bg-surface-2/60 border border-border/50 rounded-xl p-3.5">
                                <p className="text-[11px] text-text-dim uppercase tracking-wider">{c.label}</p>
                                <p className={`text-xl font-bold font-mono mt-1 ${c.color}`}>{c.value}</p>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* SENSOR STATUS & DIAGNOSTIC FLAGS (shown ONLY when flag data exists) */}
            {flagCountInfo.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                    <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
                        <div className="flex items-center gap-2">
                            <ShieldAlert className={`w-4 h-4 ${activeFlagsCount > 0 ? 'text-warning' : 'text-success'}`} />
                            <h2 className="font-semibold text-sm">Sensor Diagnostic Flags</h2>
                            {hasValue(latest.flags_byte) && (
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-surface-2 border border-border text-text-muted">
                                    {formatFlagsHex(latest.flags_byte)}
                                </span>
                            )}
                        </div>
                        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${activeFlagsCount > 0 ? 'bg-amber-500/15 text-warning' : 'bg-emerald-500/15 text-success'}`}>
                            {activeFlagsCount > 0 ? `${activeFlagsCount} Active` : 'All Clear'}
                        </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {flagCountInfo.map(def => {
                            const active = latest.flags[def.key] === true;
                            const activeClasses = def.severity === 'danger'
                                ? 'border-rose-500/40 bg-rose-500/10 text-danger'
                                : def.severity === 'warning'
                                    ? 'border-amber-500/40 bg-amber-500/10 text-warning'
                                    : 'border-sky-500/40 bg-sky-500/10 text-info';
                            return (
                                <div
                                    key={def.key}
                                    title={def.description}
                                    className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${active ? activeClasses : 'border-border/60 bg-surface-2/40 text-text-muted'}`}
                                >
                                    <span className="font-medium truncate">{def.label}</span>
                                    {active ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0 opacity-40" />}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* HISTORICAL CHARTS (Each chart is rendered ONLY when real data exists!) */}
            {(historicalPeakG.length > 0 || energyTrend.length > 0) && (
                <div className={`grid grid-cols-1 ${historicalPeakG.length > 0 && energyTrend.length > 0 ? 'md:grid-cols-2' : ''} gap-4 md:gap-6`}>
                    {historicalPeakG.length > 0 && (
                        <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                            <div className="flex items-center justify-between mb-4">
                                <div>
                                    <h2 className="font-semibold text-sm">Peak G Impact History</h2>
                                    <p className="text-xs text-text-dim mt-0.5">Peak force recorded over time ({historicalPeakG.length} data points)</p>
                                </div>
                                {hasValue(maxRecordedPeakG) && (
                                    <span className="text-xs font-semibold px-2 py-1 bg-warning/10 text-warning rounded-md">
                                        Max: {maxRecordedPeakG.toFixed(3)} G
                                    </span>
                                )}
                            </div>
                            <ResponsiveContainer width="100%" height={220}>
                                <LineChart data={historicalPeakG}>
                                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                                    <XAxis dataKey="time" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} interval="preserveStartEnd" />
                                    <YAxis tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} domain={['auto', 'auto']} />
                                    <Tooltip contentStyle={{ background: chartColors.tooltip, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.tooltipText }} />
                                    <Line type="monotone" dataKey="value" stroke={chartColors.line} strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 5 }} name="Peak G" />
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                    )}

                    {energyTrend.length > 0 && (
                        <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                            <div className="flex items-center justify-between mb-4">
                                <div>
                                    <h2 className="font-semibold text-sm">Signal Energy (g²) Trend</h2>
                                    <p className="text-xs text-text-dim mt-0.5">Vibrational kinetic energy ({energyTrend.length} data points)</p>
                                </div>
                                {hasValue(maxRecordedEnergy) && (
                                    <span className="text-xs font-semibold px-2 py-1 bg-amber-500/10 text-amber-500 rounded-md">
                                        Max: {maxRecordedEnergy.toFixed(2)} g²
                                    </span>
                                )}
                            </div>
                            <ResponsiveContainer width="100%" height={220}>
                                <AreaChart data={energyTrend}>
                                    <defs>
                                        <linearGradient id="energyFill" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.35} />
                                            <stop offset="100%" stopColor="#f59e0b" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                                    <XAxis dataKey="time" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} interval="preserveStartEnd" />
                                    <YAxis tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} domain={['auto', 'auto']} />
                                    <Tooltip contentStyle={{ background: chartColors.tooltip, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.tooltipText }} />
                                    <Area type="monotone" dataKey="value" stroke="#f59e0b" strokeWidth={2} fill="url(#energyFill)" dot={{ r: 2 }} activeDot={{ r: 5 }} name="Signal energy (g²)" />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    )}
                </div>
            )}

            {/* 3-AXIS & TILT CHARTS (shown ONLY when data exists!) */}
            {(axisTrend.length > 0 || tiltTrend.length > 0) && (
                <div className={`grid grid-cols-1 ${axisTrend.length > 0 && tiltTrend.length > 0 ? 'md:grid-cols-2' : ''} gap-4 md:gap-6`}>
                    {axisTrend.length > 0 && (
                        <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                            <div className="mb-4">
                                <h2 className="font-semibold text-sm">3-Axis Acceleration (g) Trend</h2>
                                <p className="text-xs text-text-dim mt-0.5">X, Y, Z acceleration components ({axisTrend.length} points)</p>
                            </div>
                            <ResponsiveContainer width="100%" height={220}>
                                <LineChart data={axisTrend}>
                                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                                    <XAxis dataKey="time" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} interval="preserveStartEnd" />
                                    <YAxis tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} domain={['auto', 'auto']} />
                                    <Tooltip contentStyle={{ background: chartColors.tooltip, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.tooltipText }} />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    {axisTrend.some(p => hasValue(p.x_g)) && <Line type="monotone" dataKey="x_g" stroke="#ef4444" strokeWidth={2} dot={false} connectNulls name="X (g)" />}
                                    {axisTrend.some(p => hasValue(p.y_g)) && <Line type="monotone" dataKey="y_g" stroke="#10b981" strokeWidth={2} dot={false} connectNulls name="Y (g)" />}
                                    {axisTrend.some(p => hasValue(p.z_g)) && <Line type="monotone" dataKey="z_g" stroke="#3b82f6" strokeWidth={2} dot={false} connectNulls name="Z (g)" />}
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                    )}

                    {tiltTrend.length > 0 && (
                        <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                            <div className="mb-4">
                                <h2 className="font-semibold text-sm">Tilt Angle (Roll & Pitch) Trend</h2>
                                <p className="text-xs text-text-dim mt-0.5">Orientation angles in degrees ({tiltTrend.length} points)</p>
                            </div>
                            <ResponsiveContainer width="100%" height={220}>
                                <LineChart data={tiltTrend}>
                                    <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                                    <XAxis dataKey="time" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} interval="preserveStartEnd" />
                                    <YAxis tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} unit="°" domain={['auto', 'auto']} />
                                    <Tooltip contentStyle={{ background: chartColors.tooltip, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.tooltipText }} />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    {tiltTrend.some(p => hasValue(p.roll_deg)) && <Line type="monotone" dataKey="roll_deg" stroke="#f59e0b" strokeWidth={2} dot={false} connectNulls name="Roll (°)" />}
                                    {tiltTrend.some(p => hasValue(p.pitch_deg)) && <Line type="monotone" dataKey="pitch_deg" stroke="#8b5cf6" strokeWidth={2} dot={false} connectNulls name="Pitch (°)" />}
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                    )}
                </div>
            )}

            {/* LORAWAN RADIO TREND (RSSI / SNR) */}
            {radioTrend.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                    <div className="mb-4">
                        <h2 className="font-semibold text-sm">LoRaWAN Radio Signal (RSSI / SNR) Trend</h2>
                        <p className="text-xs text-text-dim mt-0.5">Link quality across recent uplinks ({radioTrend.length} points)</p>
                    </div>
                    <ResponsiveContainer width="100%" height={220}>
                        <LineChart data={radioTrend}>
                            <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                            <XAxis dataKey="time" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} interval="preserveStartEnd" />
                            {radioTrend.some(p => hasValue(p.rssi)) && (
                                <YAxis yAxisId="rssi" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} unit=" dBm" domain={['auto', 'auto']} />
                            )}
                            {radioTrend.some(p => hasValue(p.snr)) && (
                                <YAxis yAxisId="snr" orientation="right" tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }} unit=" dB" domain={['auto', 'auto']} />
                            )}
                            <Tooltip contentStyle={{ background: chartColors.tooltip, border: `1px solid ${chartColors.tooltipBorder}`, borderRadius: 8, color: chartColors.tooltipText }} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            {radioTrend.some(p => hasValue(p.rssi)) && <Line yAxisId="rssi" type="monotone" dataKey="rssi" stroke="#6366f1" strokeWidth={2} dot={{ r: 2 }} connectNulls name="RSSI (dBm)" />}
                            {radioTrend.some(p => hasValue(p.snr)) && <Line yAxisId="snr" type="monotone" dataKey="snr" stroke="#06b6d4" strokeWidth={2} dot={{ r: 2 }} connectNulls name="SNR (dB)" />}
                        </LineChart>
                    </ResponsiveContainer>
                </div>
            )}

            {/* LIVE DATA SCATTER CHART (only when both Peak G and Duration exist) */}
            {scatterData.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl p-5 shadow-sm">
                    <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="font-semibold text-sm">Live Impact Classification (Duration vs Peak G)</h2>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 animate-pulse">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                    LIVE SCATTER
                                </span>
                            </div>
                            <p className="text-xs text-text-dim mt-0.5">Distribution of impact force vs duration ({scatterData.length} events)</p>
                        </div>
                        <div className="flex items-center gap-3 text-xs flex-wrap">
                            <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#ef4444]" /><span className="text-text-muted text-[11px]">Rockfall / Impact</span></div>
                            <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]" /><span className="text-text-muted text-[11px]">Human</span></div>
                            <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" /><span className="text-text-muted text-[11px]">Motion</span></div>
                            <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#8b5cf6]" /><span className="text-text-muted text-[11px]">Other Event</span></div>
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={260}>
                        <ScatterChart margin={{ top: 10, right: 20, bottom: 20, left: 10 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} />
                            <XAxis
                                type="number"
                                dataKey="duration"
                                name="Duration"
                                unit="ms"
                                tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }}
                                label={{ value: 'Duration (ms)', position: 'insideBottom', offset: -10, fill: isDark ? '#777' : '#999', fontSize: 11 }}
                            />
                            <YAxis
                                type="number"
                                dataKey="peakG"
                                name="Peak G"
                                unit="G"
                                tick={{ fill: isDark ? '#777' : '#999', fontSize: 10 }}
                                label={{ value: 'Peak Acceleration (G)', angle: -90, position: 'insideLeft', fill: isDark ? '#777' : '#999', fontSize: 11 }}
                            />
                            <ZAxis type="number" dataKey="peakG" range={[50, 220]} name="Peak G" />
                            <Tooltip content={<CustomScatterTooltip />} cursor={{ strokeDasharray: '3 3' }} />
                            <Scatter name="Impact Events" data={scatterData}>
                                {scatterData.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.color} fillOpacity={0.85} stroke={entry.color} strokeWidth={1} />
                                ))}
                            </Scatter>
                        </ScatterChart>
                    </ResponsiveContainer>
                </div>
            )}

            {/* RECENT EVENTS TABLE (DYNAMIC COLUMNS: only shows columns with real data!) */}
            <div className="bg-surface border border-border rounded-2xl overflow-hidden shadow-sm">
                <div className="px-5 py-4 border-b border-border flex items-center justify-between flex-wrap gap-2">
                    <div>
                        <h2 className="font-semibold">Recent Events</h2>
                        <p className="text-xs text-text-dim mt-0.5">Recorded telemetry & packets for {device.name} (only available parameters shown)</p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-2 border border-border text-text-muted">
                        {events.length} events recorded
                    </span>
                </div>
                <div className="overflow-x-auto max-h-96">
                    <table className="w-full text-sm">
                        <thead className="bg-surface-2/60 sticky top-0 backdrop-blur-sm z-10">
                            <tr className="text-text-muted text-xs border-b border-border">
                                {eventColumns.map(col => (
                                    <th key={col.key} className="px-4 py-2.5 text-left font-medium whitespace-nowrap">{col.label}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {normalizedEvents.slice(0, 100).map(({ fields, key }) => (
                                <tr key={key} className="border-b border-border/30 hover:bg-surface-2 transition">
                                    {eventColumns.map(col => (
                                        <td key={col.key} className="px-4 py-2.5 text-xs whitespace-nowrap">
                                            {renderCellValue(col.key, fields)}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {events.length === 0 && <p className="text-center text-text-dim py-8">No events recorded for this device in the selected date range</p>}
                </div>
            </div>

            {/* PACKET METADATA INSPECTOR (shown ONLY when v2/radio packet metadata exists) */}
            {packetMetaRows.length > 0 && (
                <div className="bg-surface border border-border rounded-2xl p-6 shadow-sm">
                    <div className="flex items-center gap-2 mb-4">
                        <Code2 className="w-4 h-4 text-indigo-400" />
                        <h2 className="font-semibold">Latest Packet Metadata</h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {packetMetaRows.map(([label, value]) => (
                            <div key={label} className="py-2 border-b border-border/30">
                                <p className="text-[11px] text-text-dim uppercase tracking-wider">{label}</p>
                                <p className="text-xs font-mono font-medium mt-1 break-all">{value}</p>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* THRESHOLD CONFIGURATION */}
            {isOrgAdmin && (
                <div className="bg-surface border border-border rounded-2xl p-6 shadow-sm">
                    <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
                        <div>
                            <div className="flex items-center gap-3">
                                <h2 className="font-semibold">Threshold Configuration</h2>
                                {thresholdDirty && <span className="text-xs font-medium text-warning bg-warning/10 px-2 py-0.5 rounded-full animate-pulse">Unsaved changes</span>}
                            </div>
                            <p className="text-text-dim text-xs mt-1">
                                Version v{device.thresholdVersion ?? device.threshold_version ?? 1}
                                {hasValue(device.lastThresholdUpdate || device.last_threshold_update)
                                    ? ` • Last pushed: ${new Date(device.lastThresholdUpdate || device.last_threshold_update).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
                                    : ''}
                            </p>
                        </div>
                        <div className="flex gap-3">
                            <button onClick={restoreDefaults} className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl text-sm text-text-muted hover:bg-surface-3 transition"><RotateCcw className="w-4 h-4" /> Default</button>
                            <button onClick={handleSaveThreshold} disabled={saving} className={`flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold transition disabled:opacity-50 ${isDark ? 'bg-white text-black hover:bg-[#ddd]' : 'bg-[#111] text-white hover:bg-[#333]'}`}><Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save & Push'}</button>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
                        {[
                            { title: 'Motion Detection', fields: ['MOTION_G', 'PEAK_G'] },
                            { title: 'Rockfall Detection', fields: ['ROCK_PEAK_G', 'ROCK_DUR_MS'] },
                            { title: 'Human Detection', fields: ['HUMAN_PEAK_MAX_G', 'HUMAN_DUR_MS', 'HUMAN_PEAKS'] },
                            { title: 'Activity Detection', fields: ['ACT_MIN_MG', 'ACT_MIN_TIME_MS'] }
                        ].map(section => (
                            <div key={section.title}>
                                <h3 className="text-sm font-medium text-text-muted mb-3 uppercase tracking-wider">{section.title}</h3>
                                <div className="space-y-3">
                                    {section.fields.map(key => {
                                        const lim = THRESHOLD_LIMITS[key];
                                        return (
                                            <div key={key}>
                                                <label className="block text-xs text-text-dim mb-1">{key} <span className="text-text-dim/50">({lim.min} – {lim.max})</span></label>
                                                <input type="number" step={lim.step} min={lim.min} max={lim.max}
                                                    value={threshold[key] ?? ''}
                                                    onChange={e => {
                                                        const raw = e.target.value;
                                                        setThresholdDirty(true);
                                                        if (raw === '') { setThreshold(p => ({ ...p, [key]: '' })); return; }
                                                        const val = lim.step === 1 ? parseInt(raw, 10) : parseFloat(raw);
                                                        if (!isNaN(val)) setThreshold(p => ({ ...p, [key]: val }));
                                                    }}
                                                    onBlur={() => {
                                                        setThreshold(p => {
                                                            let val = toNumberOrNull(p[key]);
                                                            if (val === null) return p;
                                                            if (val < lim.min) val = lim.min;
                                                            if (val > lim.max) val = lim.max;
                                                            return { ...p, [key]: val };
                                                        });
                                                    }}
                                                    className={`w-full px-3 py-2.5 bg-surface-2 border border-border rounded-xl text-sm focus:outline-none transition ${isDark ? 'text-white focus:border-white' : 'text-[#111] focus:border-[#111]'}`} />
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* DEVICE INFORMATION (only shows available attributes) */}
            <div className="bg-surface border border-border rounded-2xl p-6 shadow-sm">
                <h2 className="font-semibold mb-4">Device & Structural Placement Information</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                    {deviceInfoRows.map(([label, value]) => (
                        <div key={label} className="py-2 border-b border-border/30">
                            <p className="text-xs text-text-dim uppercase tracking-wider">{label}</p>
                            <p className="text-sm font-medium mt-1 break-words">{value}</p>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
