import { useMemo } from 'react';
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    AreaChart,
    Area,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip as RechartsTooltip,
    Cell
} from 'recharts';
import {
    BarChart3,
    RefreshCw,
    Activity,
    Battery,
    Signal,
    AlertTriangle,
    Radio,
    ShieldCheck,
    Compass,
    Layers,
    CloudRain,
    Thermometer,
    Droplets,
    Wind,
    ExternalLink,
    Download
} from 'lucide-react';
import { hasValue, battPctValue } from '../utils/telemetryFields';

const SEVERITY_COLORS = {
    Minor: '#22c55e',
    Moderate: '#eab308',
    Major: '#f97316',
    Extreme: '#ef4444'
};

const PACKET_TYPE_COLORS = {
    IMPACT: '#ef4444',
    MOTION: '#f59e0b',
    OTHER_EVENT: '#eab308',
    PERIODIC_12H: '#06b6d4',
    BOOT_STATUS: '#8b5cf6',
    ROCKFALL: '#ef4444',
    HEARTBEAT: '#22c55e'
};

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

export default function MapAnalyticsPanel({
    devices = [],
    assets = [],
    alerts = [],
    analyticsData = null,
    packetStats = null,
    weatherInfo = null,
    analyticsWindow = '24h',
    onChangeWindow,
    loading = false,
    onRefresh,
    onExportCsv,
    onNavigate,
    isDark = true
}) {
    const fleet = useMemo(() => {
        let online = 0;
        let offline = 0;
        let alert = 0;
        let maintenance = 0;
        let gateways = 0;
        let sensors = 0;
        let battSum = 0;
        let battCount = 0;
        let rssiSum = 0;
        let rssiCount = 0;
        let maxPeakG = null;
        let droppedSum = 0;
        let droppedSeen = false;
        const connCounts = {};

        devices.forEach((d) => {
            const isGw = String(d.device_type || d.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY';
            if (isGw) gateways++;
            else sensors++;

            if (d.status === 'ONLINE') online++;
            else if (d.status === 'ALERT') alert++;
            else if (d.status === 'MAINTENANCE') maintenance++;
            else offline++;

            const b = battPctValue(d.battery, d.battery_mv);
            if (b != null) {
                battSum += b;
                battCount++;
            }
            if (hasValue(d.rssi)) {
                rssiSum += Number(d.rssi);
                rssiCount++;
            }
            if (hasValue(d.lastEvent?.peak_g)) {
                const g = Number(d.lastEvent.peak_g);
                if (maxPeakG === null || g > maxPeakG) maxPeakG = g;
            }
            if (hasValue(d.dropped_packets)) {
                droppedSum += Number(d.dropped_packets);
                droppedSeen = true;
            }
            const comm = String(d.communication_type || (isGw ? 'GATEWAY' : 'UNKNOWN')).toUpperCase();
            connCounts[comm] = (connCounts[comm] || 0) + 1;
        });

        const total = devices.length;
        const healthPct = total > 0 ? Math.round(((online + alert) / total) * 100) : null;

        return {
            total,
            online,
            offline,
            alert,
            maintenance,
            gateways,
            sensors,
            healthPct,
            avgBattery: battCount > 0 ? Math.round(battSum / battCount) : null,
            avgRssi: rssiCount > 0 ? Math.round(rssiSum / rssiCount) : null,
            maxPeakG,
            droppedSum: droppedSeen ? droppedSum : null,
            connMix: Object.entries(connCounts).sort((a, b) => b[1] - a[1])
        };
    }, [devices]);

    const severityChartData = useMemo(() => {
        const rc = analyticsData?.rockCounts;
        if (!rc) return [];
        return [
            { name: 'Minor', value: rc.minor ?? rc.small ?? 0 },
            { name: 'Moderate', value: rc.moderate ?? rc.medium ?? 0 },
            { name: 'Major', value: rc.major ?? rc.large ?? 0 },
            { name: 'Extreme', value: rc.extreme ?? 0 }
        ];
    }, [analyticsData]);

    const trendData = useMemo(() => {
        return Array.isArray(analyticsData?.frequencyTrends) ? analyticsData.frequencyTrends : [];
    }, [analyticsData]);

    const packetByType = useMemo(() => {
        const bt = packetStats?.by_type;
        if (!bt || typeof bt !== 'object') return [];
        return Object.entries(bt)
            .map(([type, count]) => ({ type, count: Number(count) || 0 }))
            .sort((a, b) => b.count - a.count);
    }, [packetStats]);

    const visibleAssetIds = useMemo(() => new Set(assets.map(a => String(a.id || a._id))), [assets]);

    const barrierLoads = useMemo(() => {
        const list = analyticsData?.barrierLoads || [];
        if (visibleAssetIds.size === 0) return list;
        const filtered = list.filter(b => visibleAssetIds.has(String(b.id)));
        return filtered.length > 0 ? filtered : list;
    }, [analyticsData, visibleAssetIds]);

    const activeFlagEntries = useMemo(() => {
        const flags = packetStats?.flags;
        if (!flags) return [];
        return [
            ['Sensor Error', flags.sensor_error, 'text-rose-400 bg-rose-500/15 border-rose-500/25'],
            ['FIFO Full', flags.fifo_full, 'text-amber-400 bg-amber-500/15 border-amber-500/25'],
            ['Clipped', flags.sensor_clipped, 'text-orange-400 bg-orange-500/15 border-orange-500/25'],
            ['Tilt Unstable', flags.tilt_unstable, 'text-yellow-400 bg-yellow-500/15 border-yellow-500/25'],
            ['Asleep', flags.sensor_asleep, 'text-sky-400 bg-sky-500/15 border-sky-500/25']
        ].filter(([, v]) => hasValue(v));
    }, [packetStats]);

    const tooltipStyle = {
        background: isDark ? '#0f172a' : '#ffffff',
        border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`,
        borderRadius: 8,
        fontSize: 11
    };
    const axisTick = { fill: isDark ? '#94a3b8' : '#475569', fontSize: 9 };
    const gridStroke = isDark ? '#1e293b' : '#e2e8f0';

    const cardCls = isDark
        ? 'bg-surface/70 border-border/50'
        : 'bg-slate-50/90 border-slate-200/80';

    return (
        <div className="space-y-3 text-xs">
            {/* Window selector & actions */}
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-surface border border-border/60 rounded-lg p-0.5">
                    {['24h', '7d', '30d'].map((w) => (
                        <button
                            key={w}
                            onClick={() => onChangeWindow?.(w)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                                analyticsWindow === w
                                    ? 'bg-indigo-600 text-white shadow'
                                    : 'text-text-dim hover:text-text'
                            }`}
                        >
                            {w.toUpperCase()}
                        </button>
                    ))}
                </div>
                <div className="flex items-center gap-1">
                    {onExportCsv && (
                        <button
                            onClick={onExportCsv}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border/60 hover:bg-surface-2 text-[10px] font-semibold"
                            title="Export visible devices telemetry CSV"
                        >
                            <Download className="w-3 h-3" /> CSV
                        </button>
                    )}
                    <button
                        onClick={onRefresh}
                        disabled={loading}
                        className="p-1.5 rounded-lg border border-border/60 hover:bg-surface-2 disabled:opacity-50"
                        title="Refresh analytics"
                    >
                        <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-indigo-400' : ''}`} />
                    </button>
                </div>
            </div>

            {/* Real-time Fleet KPIs */}
            <div className="grid grid-cols-2 gap-2">
                <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                    <p className="text-[10px] text-text-dim flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 text-emerald-400" /> Fleet Health
                    </p>
                    <p className="text-base font-bold font-mono mt-0.5 text-emerald-400">
                        {fleet.healthPct != null ? `${fleet.healthPct}%` : '—'}
                    </p>
                    <p className="text-[9px] text-text-dim">
                        {fleet.online} ON · {fleet.offline} OFF · {fleet.alert} ALT
                    </p>
                </div>
                <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                    <p className="text-[10px] text-text-dim flex items-center gap-1">
                        <Activity className="w-3 h-3 text-amber-400" /> Max Live Peak
                    </p>
                    <p className="text-base font-bold font-mono mt-0.5 text-amber-400">
                        {fleet.maxPeakG != null ? `${fleet.maxPeakG.toFixed(2)} G` : '—'}
                    </p>
                    <p className="text-[9px] text-text-dim">
                        {fleet.sensors} sensors · {fleet.gateways} GW
                    </p>
                </div>
                {fleet.avgBattery != null && (
                    <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                        <p className="text-[10px] text-text-dim flex items-center gap-1">
                            <Battery className="w-3 h-3 text-emerald-400" /> Avg Battery
                        </p>
                        <p className="text-base font-bold font-mono mt-0.5">{fleet.avgBattery}%</p>
                    </div>
                )}
                {fleet.avgRssi != null && (
                    <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                        <p className="text-[10px] text-text-dim flex items-center gap-1">
                            <Signal className="w-3 h-3 text-indigo-400" /> Avg RSSI
                        </p>
                        <p className="text-base font-bold font-mono mt-0.5">{fleet.avgRssi} dBm</p>
                    </div>
                )}
            </div>

            {/* Status Stacked Bar */}
            {fleet.total > 0 && (
                <div className={`rounded-xl border p-2.5 space-y-1.5 ${cardCls}`}>
                    <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold uppercase tracking-wider text-text-dim">Status Breakdown</span>
                        <span className="font-mono text-text-dim">{fleet.total} total</span>
                    </div>
                    <div className="h-2.5 rounded-full overflow-hidden flex bg-surface-2">
                        {fleet.online > 0 && <div style={{ width: `${(fleet.online / fleet.total) * 100}%`, background: '#22c55e' }} title={`Online: ${fleet.online}`} />}
                        {fleet.alert > 0 && <div style={{ width: `${(fleet.alert / fleet.total) * 100}%`, background: '#ef4444' }} title={`Alert: ${fleet.alert}`} />}
                        {fleet.maintenance > 0 && <div style={{ width: `${(fleet.maintenance / fleet.total) * 100}%`, background: '#f59e0b' }} title={`Maintenance: ${fleet.maintenance}`} />}
                        {fleet.offline > 0 && <div style={{ width: `${(fleet.offline / fleet.total) * 100}%`, background: '#64748b' }} title={`Offline: ${fleet.offline}`} />}
                    </div>
                    {fleet.connMix.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                            {fleet.connMix.map(([comm, cnt]) => (
                                <span key={comm} className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-mono text-[9px] font-bold">
                                    {comm}: {cnt}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Event Frequency Trend */}
            {trendData.length > 0 && (
                <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                    <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-text-dim flex items-center gap-1">
                            <BarChart3 className="w-3 h-3 text-indigo-400" /> Event Frequency ({analyticsWindow})
                        </span>
                        {hasValue(analyticsData?.rockCounts?.total) && (
                            <span className="font-mono text-[10px] font-bold text-indigo-400">
                                {analyticsData.rockCounts.total} events
                            </span>
                        )}
                    </div>
                    <div className="h-[115px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={trendData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                                <defs>
                                    <linearGradient id="evtGrad" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#6366f1" stopOpacity={0.45} />
                                        <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                                <XAxis dataKey="label" tick={axisTick} minTickGap={16} />
                                <YAxis tick={axisTick} allowDecimals={false} />
                                <RechartsTooltip contentStyle={tooltipStyle} />
                                <Area type="monotone" dataKey="count" name="Events" stroke="#6366f1" strokeWidth={2} fill="url(#evtGrad)" />
                            </AreaChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}

            {/* Impact Severity Distribution */}
            {severityChartData.some(d => d.value > 0) && (
                <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-dim mb-1.5 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-amber-400" /> Impact Severity
                    </p>
                    <div className="h-[105px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={severityChartData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                                <XAxis dataKey="name" tick={axisTick} />
                                <YAxis tick={axisTick} allowDecimals={false} />
                                <RechartsTooltip contentStyle={tooltipStyle} />
                                <Bar dataKey="value" name="Events" radius={[4, 4, 0, 0]}>
                                    {severityChartData.map((entry) => (
                                        <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name] || '#6366f1'} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            )}

            {/* v2 Packet Diagnostics & Flags */}
            {packetStats && (
                <div className={`rounded-xl border p-2.5 space-y-2 ${cardCls}`}>
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-text-dim flex items-center gap-1">
                            <Radio className="w-3 h-3 text-cyan-400" /> v2 Packet Health
                        </span>
                        <span className="text-[10px] font-mono text-cyan-400 font-bold">
                            {packetStats.total_packets ?? 0} pkts
                        </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
                        <div className="rounded-lg bg-surface border border-border/40 py-1.5 px-1">
                            <p className="text-[9px] text-text-dim">Max G</p>
                            <p className="text-[11px] font-bold text-amber-400">
                                {hasValue(packetStats.max_peak_g) ? Number(packetStats.max_peak_g).toFixed(2) : '—'}
                            </p>
                        </div>
                        <div className="rounded-lg bg-surface border border-border/40 py-1.5 px-1">
                            <p className="text-[9px] text-text-dim">Dropped</p>
                            <p className={`text-[11px] font-bold ${(packetStats.total_dropped_packets || 0) > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                                {packetStats.total_dropped_packets ?? 0}
                            </p>
                        </div>
                        <div className="rounded-lg bg-surface border border-border/40 py-1.5 px-1">
                            <p className="text-[9px] text-text-dim">Alerts</p>
                            <p className={`text-[11px] font-bold ${alerts.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                                {alerts.length}
                            </p>
                        </div>
                    </div>
                    {packetByType.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                            {packetByType.map(({ type, count }) => (
                                <span
                                    key={type}
                                    className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border"
                                    style={{
                                        borderColor: `${PACKET_TYPE_COLORS[type] || '#64748b'}44`,
                                        background: `${PACKET_TYPE_COLORS[type] || '#64748b'}18`,
                                        color: PACKET_TYPE_COLORS[type] || '#94a3b8'
                                    }}
                                >
                                    {type}: {count}
                                </span>
                            ))}
                        </div>
                    )}
                    {activeFlagEntries.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                            {activeFlagEntries.map(([label, val, cls]) => (
                                <span key={label} className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-semibold ${cls}`}>
                                    {label}: {val}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Barrier / Asset Structural Loads */}
            {barrierLoads.length > 0 && (
                <div className={`rounded-xl border p-2.5 space-y-2 ${cardCls}`}>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-dim flex items-center gap-1">
                        <Layers className="w-3 h-3 text-cyan-400" /> Barrier Structural Load
                    </p>
                    <div className="space-y-2">
                        {barrierLoads.slice(0, 6).map((b) => {
                            const pct = Number(b.loadPct) || 0;
                            const barColor = pct >= 85 ? '#ef4444' : pct >= 55 ? '#f59e0b' : '#22c55e';
                            return (
                                <div key={b.id} className="space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-[10px]">
                                        <button
                                            onClick={() => onNavigate?.(`/assets/${encodeURIComponent(b.id)}/3d`)}
                                            className="font-semibold truncate hover:text-cyan-400 flex items-center gap-1 text-left"
                                            title="Open 3D Asset View"
                                        >
                                            <span className="truncate">{b.name}</span>
                                            <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" />
                                        </button>
                                        <span className="font-mono shrink-0" style={{ color: barColor }}>
                                            {b.currentLoadKn}/{b.ratedLoadKn} kN ({pct}%)
                                        </span>
                                    </div>
                                    <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                                        <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, pct)}%`, background: barColor }} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Slope Descent Bearing */}
            {analyticsData?.direction?.label && (
                <div className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${cardCls}`}>
                    <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-dim flex items-center gap-1">
                            <Compass className="w-3 h-3 text-amber-400" /> Dominant Vector
                        </p>
                        <p className="text-[11px] font-mono mt-0.5 truncate">{analyticsData.direction.label}</p>
                    </div>
                    {hasValue(analyticsData.direction.degrees) && (
                        <span className="px-2 py-1 rounded-lg bg-amber-500/15 text-amber-400 font-mono font-bold text-xs shrink-0">
                            {analyticsData.direction.degrees}° {analyticsData.direction.primary}
                        </span>
                    )}
                </div>
            )}

            {/* Live Weather Snapshot */}
            {weatherInfo && (
                <div className={`rounded-xl border p-2.5 ${cardCls}`}>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-dim mb-1.5 flex items-center gap-1">
                        <CloudRain className="w-3 h-3 text-sky-400" /> Site Weather · {weatherLabel(weatherInfo.weather_code)}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
                        <span className="flex items-center gap-1"><Thermometer className="w-3 h-3 text-amber-400" /> {weatherInfo.temperature_2m}°C</span>
                        <span className="flex items-center gap-1"><Droplets className="w-3 h-3 text-sky-400" /> {weatherInfo.rain ?? weatherInfo.precipitation ?? 0} mm</span>
                        <span className="flex items-center gap-1"><Wind className="w-3 h-3 text-cyan-400" /> {weatherInfo.wind_speed_10m} km/h</span>
                        <span className="text-text-dim">{weatherInfo.relative_humidity_2m}% RH</span>
                    </div>
                </div>
            )}

            {/* Empty / Loading hint */}
            {!loading && !analyticsData && !packetStats && devices.length === 0 && (
                <div className="text-center py-6 text-text-dim text-xs">
                    No analytics data available yet.
                </div>
            )}

            <button
                onClick={() => onNavigate?.('/historical')}
                className="w-full py-2 rounded-xl border border-border/70 text-[11px] font-semibold hover:bg-surface-2 flex items-center justify-center gap-1.5"
            >
                Open Full Historical Analytics <ExternalLink className="w-3 h-3" />
            </button>
        </div>
    );
}
