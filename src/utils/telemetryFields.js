/**
 * Shared parameter availability & formatting utilities for Rockfall IoT devices.
 * Core rule: show a device/telemetry parameter ONLY when it is actually available
 * (non-null, non-undefined, non-empty, non-NaN). Numeric 0 and boolean false ARE valid.
 */

export const hasValue = (val) => {
    if (val === null || val === undefined || val === '') return false;
    if (typeof val === 'number' && Number.isNaN(val)) return false;
    return true;
};

export const pickAvailable = (...values) => {
    for (const v of values) {
        if (hasValue(v)) return v;
    }
    return null;
};

export const toNumberOrNull = (val) => {
    if (!hasValue(val)) return null;
    const n = Number(val);
    return Number.isNaN(n) ? null : n;
};

export const battPctValue = (v, batteryMv = null) => {
    const mv = toNumberOrNull(batteryMv);
    if (mv !== null) {
        // 3.7V Li-ion/LiPo cell range: 3000 mV (0%) to 4200 mV (100%)
        return Math.max(0, Math.min(100, Math.round(((mv - 3000) / 1200) * 100)));
    }
    const n = toNumberOrNull(v);
    if (n === null) return null;
    return Math.max(0, Math.min(100, Math.round((n / 13) * 100)));
};

export const battPct = (v, batteryMv = null) => {
    const pct = battPctValue(v, batteryMv);
    return pct === null ? null : `${pct}%`;
};

export const csqPctValue = (v) => {
    const n = toNumberOrNull(v);
    if (n === null || n < 0) return null;
    return Math.min(Math.round((n / 31) * 100), 100);
};

export const csqPct = (v) => {
    const pct = csqPctValue(v);
    return pct === null ? null : `${pct}%`;
};

export const energyKJValue = (g2) => {
    const n = toNumberOrNull(g2);
    if (n === null) return null;
    return (n * 9.81 * 9.81) / 1000;
};

export const energyKJ = (g2) => {
    const kj = energyKJValue(g2);
    return kj === null ? null : kj.toFixed(4);
};

export const formatFixed = (v, decimals = 3, unit = '') => {
    const n = toNumberOrNull(v);
    if (n === null) return null;
    return `${n.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;
};

export const formatFlagsHex = (flagsByte) => {
    const n = toNumberOrNull(flagsByte);
    if (n === null) return null;
    return `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
};

export const FLAG_DEFINITIONS = [
    { key: 'fifo_full', label: 'FIFO Full', severity: 'warning', description: 'Accelerometer FIFO buffer overflowed' },
    { key: 'sensor_error', label: 'Sensor Error', severity: 'danger', description: 'Accelerometer read/health error' },
    { key: 'sensor_clipped', label: 'Sensor Clipped', severity: 'warning', description: 'Acceleration exceeded full-scale range' },
    { key: 'reference_or_angle_invalid', label: 'Angle Invalid', severity: 'warning', description: 'Reference or tilt angle is invalid' },
    { key: 'auto_sleep_enabled', label: 'Auto Sleep', severity: 'info', description: 'Automatic sleep mode enabled' },
    { key: 'sensor_asleep', label: 'Sensor Asleep', severity: 'muted', description: 'Sensor is currently in sleep mode' },
    { key: 'tilt_unstable', label: 'Tilt Unstable', severity: 'warning', description: 'Tilt reading is unstable' },
    { key: 'extended_window', label: 'Extended Window', severity: 'info', description: 'Event capture window was extended' }
];

export const PACKET_TYPES = [
    'IMPACT',
    'MOTION',
    'OTHER_EVENT',
    'PERIODIC_12H',
    'BOOT_STATUS',
    'ROCKFALL',
    'HUMAN_ACTIVITY',
    'HUMAN',
    'HEARTBEAT',
    'OTHER'
];

export const EVENT_COLORS = {
    ROCKFALL: '#ef4444',
    IMPACT: '#ef4444',
    HUMAN_ACTIVITY: '#f59e0b',
    HUMAN: '#f59e0b',
    MOTION: '#3b82f6',
    OTHER_EVENT: '#8b5cf6',
    PERIODIC_12H: '#06b6d4',
    BOOT_STATUS: '#14b8a6',
    HEARTBEAT: '#10b981',
    OTHER: '#64748b'
};

export const EVENT_TEXT_CLASSES = {
    ROCKFALL: 'text-danger',
    IMPACT: 'text-danger',
    HUMAN_ACTIVITY: 'text-warning',
    HUMAN: 'text-warning',
    MOTION: 'text-info',
    OTHER_EVENT: 'text-purple-500',
    PERIODIC_12H: 'text-cyan-500',
    BOOT_STATUS: 'text-teal-500',
    HEARTBEAT: 'text-success',
    OTHER: 'text-text-muted'
};

export const EVENT_LABELS = {
    ROCKFALL: 'Rockfall',
    IMPACT: 'Impact',
    HUMAN_ACTIVITY: 'Human',
    HUMAN: 'Human',
    MOTION: 'Motion',
    OTHER_EVENT: 'Other Event',
    PERIODIC_12H: 'Periodic 12h',
    BOOT_STATUS: 'Boot Status',
    HEARTBEAT: 'Heartbeat',
    OTHER: 'Other'
};

/**
 * Extract all normalized parameters from a telemetry event, device, or raw_payload
 * without fabricating defaults for missing values.
 */
export const extractPacketFields = (record = {}, fallbackRaw = null) => {
    const r = record || {};
    const rp = (r.raw_payload && typeof r.raw_payload === 'object')
        ? r.raw_payload
        : ((fallbackRaw && typeof fallbackRaw === 'object') ? fallbackRaw : {});
    const nestedFlags = (r.flags && typeof r.flags === 'object')
        ? r.flags
        : ((rp.flags && typeof rp.flags === 'object') ? rp.flags : {});

    const flags = {};
    let hasAnyFlag = false;
    for (const def of FLAG_DEFINITIONS) {
        const val = pickAvailable(r[def.key], nestedFlags[def.key], rp[def.key]);
        if (typeof val === 'boolean') {
            flags[def.key] = val;
            hasAnyFlag = true;
        }
    }

    const packetType = pickAvailable(r.packet_type, rp.packet_type, r.event_type, r.type);
    const eventType = pickAvailable(r.event_type, r.type, r.packet_type, rp.packet_type);
    const durationMs = toNumberOrNull(pickAvailable(r.duration_ms, r.motion_duration_ms, rp.motion_duration_ms));
    const motionDurationMs = toNumberOrNull(pickAvailable(r.motion_duration_ms, rp.motion_duration_ms));
    const peaks = toNumberOrNull(pickAvailable(r.peaks, r.peak_crossings, rp.peak_crossings));
    const peakCrossings = toNumberOrNull(pickAvailable(r.peak_crossings, rp.peak_crossings));

    return {
        version: toNumberOrNull(pickAvailable(r.version, rp.version)),
        packet_type: packetType,
        packet_type_code: toNumberOrNull(pickAvailable(r.packet_type_code, rp.packet_type_code)),
        event_type: eventType,
        source: pickAvailable(r.source),
        sequence: toNumberOrNull(pickAvailable(r.sequence, rp.sequence)),
        peak_g: toNumberOrNull(pickAvailable(r.peak_g, rp.peak_g)),
        x_g: toNumberOrNull(pickAvailable(r.x_g, rp.x_g)),
        y_g: toNumberOrNull(pickAvailable(r.y_g, rp.y_g)),
        z_g: toNumberOrNull(pickAvailable(r.z_g, rp.z_g)),
        roll_deg: toNumberOrNull(pickAvailable(r.roll_deg, rp.roll_deg)),
        pitch_deg: toNumberOrNull(pickAvailable(r.pitch_deg, rp.pitch_deg)),
        duration_ms: durationMs,
        motion_duration_ms: motionDurationMs,
        peaks,
        peak_crossings: peakCrossings,
        sample_count: toNumberOrNull(pickAvailable(r.sample_count, rp.sample_count)),
        event_count: toNumberOrNull(pickAvailable(r.event_count, rp.event_count)),
        valid_captures: toNumberOrNull(pickAvailable(r.valid_captures, rp.valid_captures)),
        invalid_captures: toNumberOrNull(pickAvailable(r.invalid_captures, rp.invalid_captures)),
        dropped_packets: toNumberOrNull(pickAvailable(r.dropped_packets, rp.dropped_packets)),
        energy_g2: toNumberOrNull(pickAvailable(r.energy_g2, rp.energy_g2)),
        mean_g: toNumberOrNull(pickAvailable(r.mean_g, rp.mean_g)),
        battery: toNumberOrNull(pickAvailable(r.battery, rp.battery_v, rp.battery)),
        battery_mv: toNumberOrNull(pickAvailable(r.battery_mv, rp.battery_mv)),
        csq: toNumberOrNull(pickAvailable(r.csq)),
        rssi: toNumberOrNull(pickAvailable(r.rssi, rp.rssi)),
        snr: toNumberOrNull(pickAvailable(r.snr, rp.snr)),
        f_port: toNumberOrNull(pickAvailable(r.f_port, rp.f_port)),
        f_cnt: toNumberOrNull(pickAvailable(r.f_cnt, rp.f_cnt)),
        dr: toNumberOrNull(pickAvailable(r.dr, rp.dr)),
        frequency: toNumberOrNull(pickAvailable(r.frequency, rp.frequency)),
        spreading_factor: toNumberOrNull(pickAvailable(r.spreading_factor, rp.spreading_factor)),
        bandwidth: toNumberOrNull(pickAvailable(r.bandwidth, rp.bandwidth)),
        gateway_id: pickAvailable(r.gateway_id, rp.gateway_id),
        dev_addr: pickAvailable(r.dev_addr, rp.dev_addr),
        packet_length: toNumberOrNull(pickAvailable(r.packet_length, rp.packet_length)),
        flags_byte: toNumberOrNull(pickAvailable(r.flags_byte, rp.flags_byte)),
        raw_hex: pickAvailable(r.raw_hex, rp.raw_hex),
        raw_base64: pickAvailable(r.raw_base64, rp.raw_base64),
        flags: hasAnyFlag ? flags : null,
        hasFlags: hasAnyFlag,
        timestamp: pickAvailable(r.timestamp, r.ts, r._time, r.createdAt)
    };
};

/**
 * Determine which columns actually contain at least one available value across rows.
 */
export const detectAvailableColumns = (rows = []) => {
    const available = new Set();
    for (const row of rows) {
        const f = extractPacketFields(row);
        if (hasValue(f.event_type) || hasValue(f.packet_type)) available.add('type');
        if (hasValue(f.source)) available.add('source');
        if (hasValue(f.sequence)) available.add('sequence');
        if (hasValue(f.peak_g)) available.add('peak_g');
        if (hasValue(f.x_g)) available.add('x_g');
        if (hasValue(f.y_g)) available.add('y_g');
        if (hasValue(f.z_g)) available.add('z_g');
        if (hasValue(f.roll_deg)) available.add('roll_deg');
        if (hasValue(f.pitch_deg)) available.add('pitch_deg');
        if (hasValue(f.motion_duration_ms) || hasValue(f.duration_ms)) available.add('duration_ms');
        if (hasValue(f.peak_crossings) || hasValue(f.peaks)) available.add('peaks');
        if (hasValue(f.sample_count)) available.add('sample_count');
        if (hasValue(f.event_count)) available.add('event_count');
        if (hasValue(f.valid_captures)) available.add('valid_captures');
        if (hasValue(f.invalid_captures)) available.add('invalid_captures');
        if (hasValue(f.dropped_packets)) available.add('dropped_packets');
        if (hasValue(f.energy_g2)) available.add('energy_g2');
        if (hasValue(f.mean_g)) available.add('mean_g');
        if (hasValue(f.battery) || hasValue(f.battery_mv)) available.add('battery');
        if (hasValue(f.csq)) available.add('csq');
        if (hasValue(f.rssi)) available.add('rssi');
        if (hasValue(f.snr)) available.add('snr');
        if (hasValue(f.f_port)) available.add('f_port');
        if (hasValue(f.f_cnt)) available.add('f_cnt');
        if (f.hasFlags) available.add('flags');
    }
    return available;
};
