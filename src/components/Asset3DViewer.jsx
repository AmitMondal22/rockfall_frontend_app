import { useEffect, useRef, useState } from 'react';
import { hasValue } from '../utils/telemetryFields';

const DEG = Math.PI / 180;

const CAMERA_PRESETS = {
    iso: { yaw: 0.62, pitch: 0.42, distance: null },
    front: { yaw: 0.0, pitch: 0.14, distance: null },
    top: { yaw: 0.0, pitch: 1.38, distance: null },
    side: { yaw: Math.PI / 2, pitch: 0.22, distance: null },
    rear: { yaw: Math.PI, pitch: 0.34, distance: null }
};

function parseColor(hex) {
    const clean = hex.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeColor(hex, factor, alpha = 1) {
    const [r, g, b] = parseColor(hex);
    const rr = Math.max(0, Math.min(255, Math.round(r * factor)));
    const gg = Math.max(0, Math.min(255, Math.round(g * factor)));
    const bb = Math.max(0, Math.min(255, Math.round(b * factor)));
    return alpha < 1 ? `rgba(${rr},${gg},${bb},${alpha})` : `rgb(${rr},${gg},${bb})`;
}

function signalColor(rssi) {
    if (!hasValue(rssi)) return '#38bdf8';
    const n = Number(rssi);
    if (n >= -85) return '#22c55e';
    if (n >= -105) return '#f59e0b';
    return '#ef4444';
}

function sub3(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]
    ];
}

function norm3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
}

function dot3(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function dist3(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function makeBox(cx, cy, cz, sx, sy, sz, color, strokeColor = null, alpha = 1) {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const v = [
        [cx - hx, cy - hy, cz - hz],
        [cx + hx, cy - hy, cz - hz],
        [cx + hx, cy + hy, cz - hz],
        [cx - hx, cy + hy, cz - hz],
        [cx - hx, cy - hy, cz + hz],
        [cx + hx, cy - hy, cz + hz],
        [cx + hx, cy + hy, cz + hz],
        [cx - hx, cy + hy, cz + hz]
    ];
    return [
        { pts: [v[0], v[1], v[2], v[3]], color, strokeColor, alpha }, // back
        { pts: [v[5], v[4], v[7], v[6]], color, strokeColor, alpha }, // front
        { pts: [v[4], v[0], v[3], v[7]], color, strokeColor, alpha }, // left
        { pts: [v[1], v[5], v[6], v[2]], color, strokeColor, alpha }, // right
        { pts: [v[3], v[2], v[6], v[7]], color, strokeColor, alpha }, // top
        { pts: [v[4], v[5], v[1], v[0]], color, strokeColor, alpha }  // bottom
    ];
}

function makeSlantedPost(bx, by, bz, tx, ty, tz, rx, rz, color, strokeColor = null) {
    const bot = [
        [bx - rx, by, bz - rz],
        [bx + rx, by, bz - rz],
        [bx + rx, by, bz + rz],
        [bx - rx, by, bz + rz]
    ];
    const top = [
        [tx - rx, ty, tz - rz],
        [tx + rx, ty, tz - rz],
        [tx + rx, ty, tz + rz],
        [tx - rx, ty, tz + rz]
    ];
    return [
        { pts: [bot[0], bot[1], top[1], top[0]], color, strokeColor },
        { pts: [bot[1], bot[2], top[2], top[1]], color, strokeColor },
        { pts: [bot[2], bot[3], top[3], top[2]], color, strokeColor },
        { pts: [bot[3], bot[0], top[0], top[3]], color, strokeColor },
        { pts: [top[0], top[1], top[2], top[3]], color, strokeColor }
    ];
}

/**
 * Compute world 3D position of a pillar base and top, and any sensor mounted on it.
 */
export function rmcPostCode(idx, total) {
    if (idx === 0) return 'MES';
    if (idx === total - 1) return 'MED';
    if (total === 4) return idx === 1 ? 'MIS' : 'MID';
    return `M${idx + 1}`;
}

export function computePillarCoords(config, pillarIndex) {
    const lengthM = Math.max(4, Number(config.lengthM) || 30);
    const heightM = Math.max(1.5, Number(config.heightM) || 5.0);
    const pillarCount = Math.max(2, Math.round(Number(config.pillarCount) || 4));
    const slopeRad = (Number(config.slopeAngleDeg) || 0) * DEG;
    const t = pillarCount === 1 ? 0.5 : pillarIndex / (pillarCount - 1);
    const x = -lengthM / 2 + t * lengthM;
    const dropArr = Array.isArray(config.postDrops) ? config.postDrops : [];
    const baseY = Number(dropArr[pillarIndex]) || 0;
    const leanZ = Math.sin(slopeRad) * heightM;
    const topY = baseY + Math.cos(slopeRad) * heightM;
    return {
        index: pillarIndex,
        code: rmcPostCode(pillarIndex, pillarCount),
        base: [x, baseY, 0],
        top: [x, topY, leanZ],
        x,
        baseY,
        heightM: topY - baseY,
        topY,
        leanZ
    };
}

export function computeDevicePosition(config, device) {
    const pillarCount = Math.max(2, Math.round(Number(config.pillarCount) || 4));
    const idx = Math.max(0, Math.min(pillarCount - 1, Number(device?.mount?.pillarIndex ?? 0)));
    const p = computePillarCoords(config, idx);
    const maxH = Math.max(1, p.heightM);
    const h = Math.max(0.4, Math.min(maxH, Number(device?.mount?.heightM ?? maxH * 0.65)));
    const ratio = p.heightM > 0 ? h / p.heightM : 0.65;
    const sideOffset = Number(device?.mount?.sideOffsetM ?? 0.35);
    return [
        p.x,
        p.baseY + h,
        p.leanZ * ratio + sideOffset
    ];
}

export default function Asset3DViewer({
    config,
    devices = [],
    gateways = [],
    selectedItem = null,
    onSelectItem,
    layers = {},
    cameraCommand = null,
    autoRotate = false,
    isDark = true,
    activeTool = 'SELECT', // 'SELECT' | 'ATTACH_PILLAR' | 'MOVE_GATEWAY'
    pendingDeviceId = null,
    onPillarClick,
    className = ''
}) {
    const canvasRef = useRef(null);
    const hitTargetsRef = useRef([]);
    const hoveredRef = useRef(null);
    const [hoveredLabel, setHoveredLabel] = useState(null);

    const camRef = useRef({
        yaw: CAMERA_PRESETS.iso.yaw,
        pitch: CAMERA_PRESETS.iso.pitch,
        distance: Math.max(24, (Number(config.lengthM) || 40) * 1.15),
        target: [0, (Number(config.heightM) || 4.5) * 0.45, 0]
    });

    const dragRef = useRef({
        active: false,
        moved: false,
        mode: 'orbit', // 'orbit' | 'pan'
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0
    });

    // Apply camera presets from toolbar
    useEffect(() => {
        if (!cameraCommand) return;
        const preset = CAMERA_PRESETS[cameraCommand.preset];
        if (!preset) return;
        const defaultDist = Math.max(24, (Number(config.lengthM) || 40) * 1.15);
        camRef.current = {
            yaw: preset.yaw,
            pitch: preset.pitch,
            distance: cameraCommand.preset === 'top' ? defaultDist * 1.15 : defaultDist,
            target: [0, (Number(config.heightM) || 4.5) * 0.45, 0]
        };
    }, [cameraCommand, config.lengthM, config.heightM]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        let rafId = null;

        const showGrid = layers.grid !== false;
        const showPillars = layers.pillars !== false;
        const showMesh = layers.mesh !== false;
        const showCables = layers.cables !== false;
        const showSensors = layers.sensors !== false;
        const showGateways = layers.gateways !== false;
        const showLinks = layers.links !== false;
        const showUnlinked = layers.unlinked !== false;
        const showLabels = layers.labels !== false;
        const showRuler = layers.ruler !== false;

        const sunDir = norm3([0.55, 0.85, 0.42]);

        const render = (timeMs) => {
            const t = timeMs / 1000;
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const width = Math.max(100, Math.round(rect.width));
            const height = Math.max(100, Math.round(rect.height));

            if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
                canvas.width = Math.round(width * dpr);
                canvas.height = Math.round(height * dpr);
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            if (autoRotate && !dragRef.current.active) {
                camRef.current.yaw += 0.004;
            }

            const cam = camRef.current;
            const cp = Math.cos(cam.pitch);
            const sp = Math.sin(cam.pitch);
            const cy = Math.cos(cam.yaw);
            const sy = Math.sin(cam.yaw);

            const eye = [
                cam.target[0] + cam.distance * cp * sy,
                cam.target[1] + cam.distance * sp,
                cam.target[2] + cam.distance * cp * cy
            ];

            const forward = norm3(sub3(cam.target, eye));
            const worldUp = [0, 1, 0];
            let right = cross3(forward, worldUp);
            if (Math.hypot(right[0], right[1], right[2]) < 1e-4) right = [1, 0, 0];
            right = norm3(right);
            const up = cross3(right, forward);

            const fov = 560 * (Math.min(width, height) / 560);

            const project = (pt) => {
                const rel = sub3(pt, eye);
                const cz = dot3(rel, forward);
                if (cz <= 0.2) return null;
                const cx = dot3(rel, right);
                const cyv = dot3(rel, up);
                const scale = fov / cz;
                return {
                    x: width / 2 + cx * scale,
                    y: height / 2 - cyv * scale,
                    z: cz,
                    scale
                };
            };

            // Background gradient
            const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
            if (isDark) {
                bgGrad.addColorStop(0, '#090d16');
                bgGrad.addColorStop(0.55, '#0f172a');
                bgGrad.addColorStop(1, '#111827');
            } else {
                bgGrad.addColorStop(0, '#dbeafe');
                bgGrad.addColorStop(0.55, '#f1f5f9');
                bgGrad.addColorStop(1, '#e2e8f0');
            }
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, width, height);

            const lengthM = Math.max(4, Number(config.lengthM) || 40);
            const heightM = Math.max(1.5, Number(config.heightM) || 4.5);
            const pillarCount = Math.max(2, Math.round(Number(config.pillarCount) || 6));
            const wireRows = Math.max(1, Math.min(12, Math.round(Number(config.wireRows) || 5)));
            const terrainHalfW = Math.max(lengthM * 0.72, 24);
            const terrainHalfD = Math.max(Number(config.terrainDepthM) || 18, 16);
            const modelType = String(config.modelType || 'RMC_300A').toUpperCase();
            const isRmc = modelType === 'RMC_300A' || modelType === 'BARRIER';
            const dmM = Number(config.dmM) > 0 ? Number(config.dmM) : (heightM >= 5.75 ? 6.0 : heightM >= 5.25 ? 5.5 : 5.0);
            const dvM = Number(config.dvM) > 0 ? Number(config.dvM) : (heightM >= 5.25 ? 2.0 : 1.5);
            const dlM = Number(config.dlM) > 0 ? Number(config.dlM) : (heightM >= 5.75 ? 6.0 : heightM >= 5.25 ? 5.5 : 5.0);
            const showSecondaryNet = config.showSecondaryNet !== false;
            const showDissipators = config.showEnergyDissipators !== false;
            const showDownslopeAnchor = Boolean(config.showDownslopeAnchor);
            const maxDropM = Number(config.maxDropM) > 0 ? Number(config.maxDropM) : 0.5;
            const meshStyle = String(config.meshStyle || 'RING').toUpperCase();
            const foundationStyle = String(config.foundationStyle || 'SOLID_ROCK').toUpperCase();

            const drawQueue = [];
            const pushFace = (face) => {
                const proj = face.pts.map(project);
                if (proj.some(p => p === null)) return;
                const avgZ = proj.reduce((s, p) => s + p.z, 0) / proj.length;
                const e1 = sub3(face.pts[1], face.pts[0]);
                const e2 = sub3(face.pts[2], face.pts[0]);
                const n = norm3(cross3(e1, e2));
                const ndl = Math.abs(dot3(n, sunDir));
                const light = 0.58 + ndl * 0.48;
                drawQueue.push({
                    type: 'poly',
                    z: avgZ,
                    proj,
                    fill: shadeColor(face.color, light, face.alpha ?? 1),
                    stroke: face.strokeColor || null,
                    lineWidth: face.lineWidth || 0.8
                });
            };

            const pushLine = (a, b, color, lineWidth = 1.5, dash = null, alpha = 1) => {
                const pa = project(a);
                const pb = project(b);
                if (!pa || !pb) return;
                drawQueue.push({
                    type: 'line',
                    z: (pa.z + pb.z) / 2,
                    pa,
                    pb,
                    color,
                    lineWidth,
                    dash,
                    alpha
                });
            };

            // 1. Ground terrain grid
            if (showGrid) {
                const step = Math.max(2, Math.round(terrainHalfW / 10));
                const gridColor = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(71,85,105,0.18)';
                const majorColor = isDark ? 'rgba(148,163,184,0.28)' : 'rgba(71,85,105,0.34)';
                for (let x = -terrainHalfW; x <= terrainHalfW; x += step) {
                    const isMajor = Math.abs(Math.round(x)) % (step * 2) === 0;
                    pushLine([x, 0, -terrainHalfD], [x, 0, terrainHalfD], isMajor ? majorColor : gridColor, isMajor ? 1.1 : 0.7);
                }
                for (let z = -terrainHalfD; z <= terrainHalfD; z += step) {
                    const isMajor = Math.abs(Math.round(z)) % (step * 2) === 0;
                    pushLine([-terrainHalfW, 0, z], [terrainHalfW, 0, z], isMajor ? majorColor : gridColor, isMajor ? 1.1 : 0.7);
                }
            }

            // Compute pillar geometry
            const pillars = [];
            for (let i = 0; i < pillarCount; i++) {
                pillars.push(computePillarCoords(config, i));
            }

            const hits = [];

            // 2. Asset structural 3D model
            if (modelType === 'ROCK_SHED') {
                // Concrete gallery deck & columns
                const depth = 6.5;
                const roofFaces = makeBox(0, heightM, 0, lengthM, 0.55, depth, '#94a3b8', isDark ? '#475569' : '#64748b');
                roofFaces.forEach(pushFace);
                // Retaining back wall
                makeBox(0, heightM / 2, -depth / 2 + 0.35, lengthM, heightM, 0.7, '#64748b', '#334155').forEach(pushFace);
                // Shock absorbing gravel cushion on roof
                makeBox(0, heightM + 0.42, 0, lengthM - 0.6, 0.32, depth - 0.6, '#78716c', '#57534e').forEach(pushFace);
                if (showPillars) {
                    pillars.forEach((p, idx) => {
                        const isSel = selectedItem?.kind === 'pillar' && selectedItem.index === idx;
                        const col = isSel ? '#38bdf8' : '#cbd5e1';
                        makeBox(p.x, heightM / 2, depth / 2 - 0.5, 0.65, heightM, 0.65, col, '#334155').forEach(pushFace);
                        if (foundationStyle === 'CONCRETE_PAD') {
                            makeBox(p.x, 0.16, depth / 2 - 0.5, 1.4, 0.32, 1.4, '#475569', '#1e293b').forEach(pushFace);
                        }
                    });
                }
            } else if (modelType === 'EMBANKMENT') {
                // Trapezoidal rockfall earth/gabion embankment
                const baseW = 4.2;
                const topW = 1.4;
                const hw = lengthM / 2;
                const v = [
                    [-hw, 0, -baseW / 2], [hw, 0, -baseW / 2], [hw, 0, baseW / 2], [-hw, 0, baseW / 2],
                    [-hw, heightM, -topW / 2], [hw, heightM, -topW / 2], [hw, heightM, topW / 2], [-hw, heightM, topW / 2]
                ];
                [
                    { pts: [v[3], v[2], v[6], v[7]], color: '#c2410c', strokeColor: '#7c2d12' },
                    { pts: [v[0], v[1], v[5], v[4]], color: '#9a3412', strokeColor: '#7c2d12' },
                    { pts: [v[4], v[5], v[6], v[7]], color: '#ea580c', strokeColor: '#9a3412' },
                    { pts: [v[0], v[3], v[7], v[4]], color: '#b45309', strokeColor: '#7c2d12' },
                    { pts: [v[1], v[2], v[6], v[5]], color: '#b45309', strokeColor: '#7c2d12' }
                ].forEach(pushFace);
                // Structural gabion segment lines
                for (let i = 1; i < pillarCount - 1; i++) {
                    const px = pillars[i].x;
                    pushLine([px, 0, baseW / 2 + 0.02], [px, heightM, topW / 2 + 0.02], 'rgba(255,255,255,0.22)', 1);
                }
            } else {
                // RMC 300/A engineered rockfall barrier, FENCING, DRAPERY_NET, ATTENUATOR
                const isDrapery = modelType === 'DRAPERY_NET';
                const isAttenuator = modelType === 'ATTENUATOR';
                const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

                // Draw energy dissipating aluminium pipe element A.A./700/04/X along cable A->B
                const pushDissipator = (a, b, f = 0.5, scale = 1.0, col = '#e2e8f0') => {
                    const p1 = lerp3(a, b, Math.max(0.05, f - 0.08 * scale));
                    const p2 = lerp3(a, b, Math.min(0.95, f + 0.08 * scale));
                    const mid = lerp3(p1, p2, 0.5);
                    pushLine(p1, p2, col, 6.2 * scale, null, 0.96);
                    pushLine(p1, p2, '#475569', 8.0 * scale, null, 0.25);
                    makeBox(p1[0], p1[1], p1[2], 0.2, 0.2, 0.2, '#334155', '#0f172a').forEach(pushFace);
                    makeBox(p2[0], p2[1], p2[2], 0.2, 0.2, 0.2, '#334155', '#0f172a').forEach(pushFace);
                    makeBox(mid[0], mid[1], mid[2], 0.16, 0.16, 0.16, '#94a3b8', '#0f172a').forEach(pushFace);
                };

                // Mesh panels, steel ring net (ASM 3-4-350/300), secondary hex mesh (8x10), Lsup/Linf cables & M20 shackles
                if (showMesh) {
                    const panelColor = isDrapery ? '#10b981' : isAttenuator ? '#6366f1' : isRmc ? '#0ea5e9' : '#eab308';
                    const secondaryCol = '#10b981';

                    for (let i = 0; i < pillars.length - 1; i++) {
                        const a = pillars[i];
                        const b = pillars[i + 1];
                        const panelBotA = [a.base[0], a.baseY + (isRmc ? 0.12 : 0), 0];
                        const panelBotB = [b.base[0], b.baseY + (isRmc ? 0.12 : 0), 0];

                        // Main interception net panel surface
                        drawQueue.push((() => {
                            const proj = [panelBotA, panelBotB, b.top, a.top].map(project);
                            if (proj.some(p => p === null)) return null;
                            const avgZ = proj.reduce((s, p) => s + p.z, 0) / 4;
                            return {
                                type: 'poly',
                                z: avgZ,
                                proj,
                                fill: shadeColor(panelColor, 1, isRmc ? 0.16 : 0.2),
                                stroke: shadeColor(panelColor, 0.9, 0.52),
                                lineWidth: 1
                            };
                        })());

                        // Steel Ring Net (ASM 3-4-350/300) OR Diamond / Vertical mesh
                        const cols = isRmc || meshStyle === 'RING' ? 8 : 5;
                        const rows = isRmc || meshStyle === 'RING' ? 4 : 4;
                        if (isRmc || meshStyle === 'RING') {
                            for (let r = 0; r < rows; r++) {
                                const rf = (r + 0.5) / rows;
                                const yA = panelBotA[1] + (a.top[1] - panelBotA[1]) * rf;
                                const yB = panelBotB[1] + (b.top[1] - panelBotB[1]) * rf;
                                const zA = a.top[2] * rf;
                                const zB = b.top[2] * rf;
                                for (let c = 0; c < cols; c++) {
                                    const cf = (c + 0.5) / cols;
                                    const cx = a.x + (b.x - a.x) * cf;
                                    const cy = yA + (yB - yA) * cf;
                                    const cz = zA + (zB - zA) * cf;
                                    const cp = project([cx, cy, cz]);
                                    if (cp) {
                                        const rad = Math.max(2.5, Math.min(8, 12 * (cp.scale / 30)));
                                        drawQueue.push({
                                            type: 'ring',
                                            z: cp.z - 0.05,
                                            x: cp.x,
                                            y: cp.y,
                                            radius: rad,
                                            stroke: isDark ? 'rgba(186,230,253,0.48)' : 'rgba(14,116,144,0.52)'
                                        });
                                    }
                                }
                            }
                        } else {
                            for (let s = 1; s < cols; s++) {
                                const f = s / cols;
                                const botX = panelBotA[0] + (panelBotB[0] - panelBotA[0]) * f;
                                const topX = a.top[0] + (b.top[0] - a.top[0]) * f;
                                if (meshStyle === 'DIAMOND') {
                                    pushLine([botX, panelBotA[1], 0], [b.top[0], b.top[1], b.top[2]], shadeColor(panelColor, 1.05, 0.35), 0.8);
                                    pushLine([botX, panelBotA[1], 0], [a.top[0], a.top[1], a.top[2]], shadeColor(panelColor, 1.05, 0.35), 0.8);
                                } else {
                                    pushLine([botX, panelBotA[1], 0], [topX, a.top[1], a.top[2]], shadeColor(panelColor, 1.05, 0.4), 0.85);
                                }
                            }
                        }

                        // Secondary interception net (hex 8x10 wire Ø 2.20 mm on upslope side -z)
                        if (isRmc && showSecondaryNet) {
                            const offZ = -0.22;
                            const sBotA = [panelBotA[0], panelBotA[1], offZ];
                            const sBotB = [panelBotB[0], panelBotB[1], offZ];
                            const sTopA = [a.top[0], a.top[1], a.top[2] + offZ];
                            const sTopB = [b.top[0], b.top[1], b.top[2] + offZ];
                            for (let s = 1; s <= 5; s++) {
                                const f = s / 6;
                                pushLine(lerp3(sBotA, sBotB, f), lerp3(sTopA, sTopB, f), shadeColor(secondaryCol, 1, 0.25), 0.7, [2, 2]);
                            }
                        }

                        // Upper & lower longitudinal steel cables (Lsup & Linf Ø 20 mm)
                        const lsupColor = isRmc ? '#f97316' : '#e2e8f0';
                        const linfColor = isRmc ? '#3b82f6' : shadeColor(panelColor, 1.15, 0.8);
                        pushLine(a.top, b.top, lsupColor, isRmc ? 3.0 : 2.2);
                        pushLine([a.top[0], a.top[1] - 0.14, a.top[2]], [b.top[0], b.top[1] - 0.14, b.top[2]], lsupColor, 1.6);
                        pushLine(panelBotA, panelBotB, linfColor, isRmc ? 2.6 : 1.6);
                        pushLine([panelBotA[0], panelBotA[1] + 0.14, panelBotA[2]], [panelBotB[0], panelBotB[1] + 0.14, panelBotB[2]], linfColor, 1.3);

                        // M20 U-shaped shackles connecting ring panel to Lsup / Linf
                        if (isRmc) {
                            for (let sh = 0; sh <= 4; sh++) {
                                const f = sh / 4;
                                const ptTop = lerp3(a.top, b.top, f);
                                const ptBot = lerp3(panelBotA, panelBotB, f);
                                makeBox(ptTop[0], ptTop[1] - 0.05, ptTop[2], 0.14, 0.14, 0.14, '#e2e8f0', '#334155').forEach(pushFace);
                                makeBox(ptBot[0], ptBot[1] + 0.05, ptBot[2], 0.12, 0.12, 0.12, '#e2e8f0', '#334155').forEach(pushFace);
                            }
                        }

                        // Optional intermediate wire rows
                        for (let r = 1; r < wireRows; r++) {
                            const rf = r / wireRows;
                            pushLine(lerp3(panelBotA, a.top, rf), lerp3(panelBotB, b.top, rf), shadeColor(panelColor, 1.1, 0.52), 0.9);
                        }

                        // Energy dissipating devices TYPE 2 (cables Ø 22 mm, L=1500mm) on outer Lsup/Linf ends
                        if (isRmc && showDissipators && (i === 0 || i === pillars.length - 2)) {
                            const frac = i === 0 ? 0.18 : 0.82;
                            pushDissipator(a.top, b.top, frac, 1.25, '#fbbf24');
                            pushDissipator(panelBotA, panelBotB, frac, 1.25, '#fbbf24');
                        }
                    }
                }

                // HEA160 Posts (MES, MIS, MID, MED), Base plates (400x550x15mm) & Cmont / Clat / Coll cables
                if (showPillars) {
                    pillars.forEach((p, idx) => {
                        const isLateral = idx === 0 || idx === pillars.length - 1;
                        const isSel = selectedItem?.kind === 'pillar' && selectedItem.index === idx;
                        const isHovered = hoveredRef.current?.kind === 'pillar' && hoveredRef.current.index === idx;
                        const isDropWarn = idx > 0 && Math.abs(p.baseY - pillars[idx - 1].baseY) > maxDropM;
                        const postCol = isSel ? '#38bdf8' : isDropWarn ? '#ef4444' : isHovered && activeTool === 'ATTACH_PILLAR' ? '#fbbf24' : (isRmc ? (isLateral ? '#e2e8f0' : '#cbd5e1') : '#cbd5e1');

                        // Base plate 400 x 550 x 15 mm + Micropile foundation
                        if (isRmc || foundationStyle === 'SOLID_ROCK' || foundationStyle === 'CONCRETE_PAD') {
                            makeBox(p.x, p.baseY + 0.08, 0, 0.85, 0.16, 1.1, '#475569', '#0f172a').forEach(pushFace);
                            // Micropile / rock anchor rods
                            const pileColor = foundationStyle === 'LOOSE_SOIL' ? '#78716c' : '#334155';
                            makeBox(p.x - 0.25, p.baseY - 0.22, -0.32, 0.14, 0.45, 0.14, pileColor).forEach(pushFace);
                            makeBox(p.x + 0.25, p.baseY - 0.22, 0.32, 0.14, 0.45, 0.14, pileColor).forEach(pushFace);
                        }

                        // HEA160 steel I-beam post (flanges + web illusion)
                        makeSlantedPost(p.base[0], p.base[1], p.base[2], p.top[0], p.top[1], p.top[2], isRmc ? 0.19 : 0.17, isRmc ? 0.22 : 0.17, postCol, isSel ? '#e0f2fe' : '#334155').forEach(pushFace);
                        if (isRmc) {
                            // Top cap & hinged base pin
                            makeBox(p.top[0], p.top[1] + 0.08, p.top[2], 0.42, 0.16, 0.44, '#64748b', '#0f172a').forEach(pushFace);
                            makeBox(p.x, p.baseY + 0.22, 0, 0.46, 0.16, 0.56, '#94a3b8', '#0f172a').forEach(pushFace);
                        }

                        // RMC 300/A Upslope bracing cables (Cmont1..n) - V-pair to anchors at distance DM
                        if (showCables && !isDrapery) {
                            const upslopeZ = -dmM;
                            const spreadX = isRmc ? Math.max(1.4, (lengthM / Math.max(1, pillarCount - 1)) * 0.24) : 0;
                            if (isRmc) {
                                const anchorL = [p.x - spreadX, p.baseY, upslopeZ];
                                const anchorR = [p.x + spreadX, p.baseY, upslopeZ];
                                pushLine(p.top, anchorL, '#22c55e', 1.7);
                                pushLine(p.top, anchorR, '#22c55e', 1.7);
                                makeBox(anchorL[0], anchorL[1] + 0.1, anchorL[2], 0.42, 0.2, 0.42, '#22c55e', '#0f172a').forEach(pushFace);
                                makeBox(anchorR[0], anchorR[1] + 0.1, anchorR[2], 0.42, 0.2, 0.42, '#22c55e', '#0f172a').forEach(pushFace);
                                if (showDissipators) {
                                    pushDissipator(p.top, anchorL, 0.42, 0.85, '#cbd5e1');
                                    pushDissipator(p.top, anchorR, 0.42, 0.85, '#cbd5e1');
                                }
                            } else {
                                pushLine(p.top, [p.x, p.baseY, -Math.max(3.2, heightM * 0.85)], isDark ? 'rgba(203,213,225,0.55)' : 'rgba(51,65,85,0.6)', 1.2, [4, 3]);
                                makeBox(p.x, p.baseY + 0.08, -Math.max(3.2, heightM * 0.85), 0.42, 0.16, 0.42, '#64748b', '#0f172a').forEach(pushFace);
                            }

                            // Lateral bracing (ClatS / ClatD) & lateral junction cables (CollS / CollD) on MES / MED
                            if (isRmc && isLateral) {
                                const dir = idx === 0 ? -1 : 1;
                                const latAnchorA = [p.x + dir * dlM, p.baseY, -dvM]; // Lateral Anchor A (Clat)
                                const latAnchorB = [p.x + dir * dlM, p.baseY, dvM];  // Lateral Anchor B (Coll)
                                pushLine(p.top, latAnchorA, '#38bdf8', 2.0);
                                pushLine(p.top, latAnchorB, '#f59e0b', 2.0);
                                pushLine([p.base[0], p.baseY + 0.25, 0], latAnchorB, '#f59e0b', 1.4, [4, 3]);
                                makeBox(latAnchorA[0], latAnchorA[1] + 0.12, latAnchorA[2], 0.5, 0.24, 0.5, '#38bdf8', '#0f172a').forEach(pushFace);
                                makeBox(latAnchorB[0], latAnchorB[1] + 0.12, latAnchorB[2], 0.5, 0.24, 0.5, '#f59e0b', '#0f172a').forEach(pushFace);
                                if (showDissipators) {
                                    pushDissipator(p.top, latAnchorA, 0.35, 1.0, '#e2e8f0');
                                    pushDissipator(p.top, latAnchorB, 0.35, 1.0, '#e2e8f0');
                                }
                            }

                            // Optional downslope anchor (>= 3 m) for alignment offset angle
                            if (isRmc && showDownslopeAnchor) {
                                const dsAnchor = [p.x, p.baseY, 3.5];
                                pushLine(p.top, dsAnchor, '#ec4899', 1.4, [5, 3]);
                                makeBox(dsAnchor[0], dsAnchor[1] + 0.1, dsAnchor[2], 0.4, 0.2, 0.4, '#ec4899', '#0f172a').forEach(pushFace);
                            }
                        }
                    });
                }

                // Upslope / Downslope orientation labels on ground
                if (showLabels && isRmc) {
                    const upPt = project([0, 0.2, -(dmM + 2.2)]);
                    const dnPt = project([0, 0.2, 4.8]);
                    if (upPt) drawQueue.push({ type: 'pill', z: upPt.z, x: upPt.x, y: upPt.y, text: `▲ UPSLOPE (DM ${dmM}m)`, bg: 'rgba(15,23,42,0.72)', border: '#22c55e', fg: '#86efac' });
                    if (dnPt) drawQueue.push({ type: 'pill', z: dnPt.z, x: dnPt.x, y: dnPt.y, text: `▼ DOWNSLOPE`, bg: 'rgba(15,23,42,0.72)', border: '#f97316', fg: '#fdba74' });
                }
            }

            // Record pillar hit targets (projected top & mid)
            pillars.forEach((p, idx) => {
                const pm = project([p.x, p.heightM * 0.5, p.leanZ * 0.5]);
                const pt = project(p.top);
                if (pm) {
                    hits.push({
                        kind: 'pillar',
                        index: idx,
                        label: `Pillar P${idx + 1}`,
                        x: pm.x,
                        y: pm.y,
                        radius: Math.max(12, Math.min(24, 16 * (pm.scale / 20)))
                    });
                }
                if (pt) {
                    hits.push({
                        kind: 'pillar',
                        index: idx,
                        label: `Pillar P${idx + 1}`,
                        x: pt.x,
                        y: pt.y,
                        radius: 12
                    });
                }
            });

            // 3. LoRaWAN Gateways
            const gwPosMap = new Map();
            if (showGateways) {
                gateways.forEach((gw) => {
                    const gx = Number(gw.x) || 0;
                    const gy = Math.max(3.5, Number(gw.y) || 7.5);
                    const gz = Number(gw.z) || -10;
                    gwPosMap.set(String(gw.gateway_id || gw.id).toLowerCase(), [gx, gy, gz]);

                    const isSel = selectedItem?.kind === 'gateway' && String(selectedItem.id) === String(gw.id || gw.gateway_id);
                    // Tower mast & enclosure
                    makeBox(gx, 0.2, gz, 1.3, 0.4, 1.3, '#475569', '#0f172a').forEach(pushFace);
                    makeSlantedPost(gx, 0.4, gz, gx, gy, gz, 0.14, 0.14, isSel ? '#38bdf8' : '#94a3b8', '#1e293b').forEach(pushFace);
                    // Gateway box
                    makeBox(gx, gy - 0.5, gz + 0.15, 0.9, 1.0, 0.5, isSel ? '#0284c7' : '#0ea5e9', '#e0f2fe').forEach(pushFace);
                    // Dual LoRa antennas
                    pushLine([gx - 0.25, gy, gz + 0.15], [gx - 0.25, gy + 1.8, gz + 0.15], '#e2e8f0', 2.4);
                    pushLine([gx + 0.25, gy, gz + 0.15], [gx + 0.25, gy + 1.4, gz + 0.15], '#94a3b8', 2.0);
                });
            }

            // 4. Mounted IoT Devices + Wireless Links + Unlinked Device handling
            const devicePosMap = new Map();
            devices.forEach((dev) => {
                const dPos = computeDevicePosition(config, dev);
                devicePosMap.set(dev.id, dPos);

                const hasGw = Boolean(dev.hasGateway && dev.connectedGatewayId);
                if (!showSensors) return;
                if (!hasGw && !showUnlinked) return;

                const isSel = selectedItem?.kind === 'device' && selectedItem.id === dev.id;
                const statusCol = dev.status === 'ALERT' ? '#ef4444' : dev.status === 'OFFLINE' ? '#64748b' : '#22c55e';
                const boxCol = isSel ? '#f8fafc' : statusCol;

                // Bracket arm connecting sensor to pillar
                const p = computePillarCoords(config, Math.max(0, Math.min(pillarCount - 1, Number(dev.mount?.pillarIndex ?? 0))));
                const ratio = p.heightM > 0 ? dPos[1] / p.heightM : 0.65;
                pushLine([p.x, dPos[1], p.leanZ * ratio], dPos, '#94a3b8', 2.2);

                // Sensor enclosure & antenna
                makeBox(dPos[0], dPos[1], dPos[2], 0.55, 0.7, 0.36, boxCol, '#0f172a').forEach(pushFace);
                pushLine([dPos[0], dPos[1] + 0.35, dPos[2]], [dPos[0], dPos[1] + 1.05, dPos[2]], isDark ? '#e2e8f0' : '#1e293b', 1.8);

                // Wireless link arc to connected gateway
                if (showLinks && hasGw) {
                    const gwPos = gwPosMap.get(String(dev.connectedGatewayId).toLowerCase());
                    if (gwPos) {
                        const mid = [
                            (dPos[0] + gwPos[0]) / 2,
                            Math.max(dPos[1], gwPos[1]) + 3.2,
                            (dPos[2] + gwPos[2]) / 2
                        ];
                        const lCol = signalColor(dev.rssi);
                        const segs = 18;
                        let prevPt = dPos;
                        for (let s = 1; s <= segs; s++) {
                            const f = s / segs;
                            const u = 1 - f;
                            const pt = [
                                u * u * dPos[0] + 2 * u * f * mid[0] + f * f * gwPos[0],
                                u * u * dPos[1] + 2 * u * f * mid[1] + f * f * gwPos[1],
                                u * u * dPos[2] + 2 * u * f * mid[2] + f * f * gwPos[2]
                            ];
                            pushLine(prevPt, pt, lCol, isSel ? 2.8 : 1.7, [5, 4], isSel ? 0.98 : 0.75);
                            prevPt = pt;
                        }
                    }
                }
            });

            // 5. Measurement ruler (Span & Height)
            if (showRuler) {
                const rulerZ = 2.8;
                pushLine([-lengthM / 2, 0.05, rulerZ], [lengthM / 2, 0.05, rulerZ], '#38bdf8', 1.6);
                pushLine([-lengthM / 2, 0.05, 0], [-lengthM / 2, 0.05, rulerZ + 0.5], '#38bdf8', 1.1, [3, 3]);
                pushLine([lengthM / 2, 0.05, 0], [lengthM / 2, 0.05, rulerZ + 0.5], '#38bdf8', 1.1, [3, 3]);
            }

            // Sort back-to-front (painter's algorithm)
            const cleanQueue = drawQueue.filter(Boolean).sort((a, b) => b.z - a.z);

            for (const item of cleanQueue) {
                if (item.type === 'poly') {
                    ctx.beginPath();
                    ctx.moveTo(item.proj[0].x, item.proj[0].y);
                    for (let i = 1; i < item.proj.length; i++) ctx.lineTo(item.proj[i].x, item.proj[i].y);
                    ctx.closePath();
                    ctx.fillStyle = item.fill;
                    ctx.fill();
                    if (item.stroke) {
                        ctx.strokeStyle = item.stroke;
                        ctx.lineWidth = item.lineWidth;
                        ctx.stroke();
                    }
                } else if (item.type === 'line') {
                    ctx.save();
                    ctx.globalAlpha = item.alpha;
                    if (item.dash) ctx.setLineDash(item.dash);
                    ctx.beginPath();
                    ctx.moveTo(item.pa.x, item.pa.y);
                    ctx.lineTo(item.pb.x, item.pb.y);
                    ctx.strokeStyle = item.color;
                    ctx.lineWidth = item.lineWidth;
                    ctx.stroke();
                    ctx.restore();
                } else if (item.type === 'ring') {
                    ctx.beginPath();
                    ctx.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
                    ctx.strokeStyle = item.stroke;
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                } else if (item.type === 'pill') {
                    drawPill(ctx, item.x, item.y, item.text, item.bg, item.border, item.fg);
                }
            }

            // 6. Animated traveling packets on LoRaWAN link arcs + Gateway pulse rings
            if (showGateways) {
                gateways.forEach((gw) => {
                    const key = String(gw.gateway_id || gw.id).toLowerCase();
                    const gPos = gwPosMap.get(key);
                    if (!gPos) return;
                    const tip = project([gPos[0], gPos[1] + 1.8, gPos[2] + 0.15]);
                    if (tip) {
                        const pulse = (t * 0.9) % 1;
                        ctx.save();
                        ctx.beginPath();
                        ctx.arc(tip.x, tip.y, 6 + pulse * 26, 0, Math.PI * 2);
                        ctx.strokeStyle = `rgba(56,189,248,${(1 - pulse) * 0.7})`;
                        ctx.lineWidth = 2;
                        ctx.stroke();
                        ctx.restore();

                        const isSel = selectedItem?.kind === 'gateway' && String(selectedItem.id) === String(gw.id || gw.gateway_id);
                        hits.push({
                            kind: 'gateway',
                            id: gw.id || gw.gateway_id,
                            data: gw,
                            label: `${gw.name} (${(gw.connectedDeviceIds || []).length} dev)`,
                            x: tip.x,
                            y: tip.y + 16,
                            radius: 22
                        });

                        if (showLabels || isSel) {
                            drawPill(ctx, tip.x, tip.y - 16, `GW: ${gw.name}`, isSel ? '#0284c7' : '#0f172a', '#38bdf8', '#e0f2fe');
                        }
                    }
                });
            }

            if (showSensors) {
                devices.forEach((dev, idx) => {
                    const hasGw = Boolean(dev.hasGateway && dev.connectedGatewayId);
                    if (!hasGw && !showUnlinked) return;
                    const dPos = devicePosMap.get(dev.id);
                    if (!dPos) return;
                    const sp = project(dPos);
                    if (!sp) return;

                    const isAlert = dev.status === 'ALERT';
                    const isSel = selectedItem?.kind === 'device' && selectedItem.id === dev.id;
                    const statusCol = isAlert ? '#ef4444' : dev.status === 'OFFLINE' ? '#94a3b8' : '#22c55e';

                    // Animated pulse ring for ALERT or selected or no-gateway indicator
                    if (isAlert || isSel) {
                        const p = (t * 1.6) % 1;
                        ctx.beginPath();
                        ctx.arc(sp.x, sp.y, 8 + p * 20, 0, Math.PI * 2);
                        ctx.strokeStyle = isAlert ? `rgba(239,68,68,${(1 - p) * 0.9})` : `rgba(255,255,255,${(1 - p) * 0.8})`;
                        ctx.lineWidth = 2.2;
                        ctx.stroke();
                    }

                    // Dashed halo for devices WITHOUT a gateway so they are always clearly visible
                    if (!hasGw) {
                        ctx.save();
                        ctx.setLineDash([4, 3]);
                        ctx.beginPath();
                        ctx.arc(sp.x, sp.y, 14, 0, Math.PI * 2);
                        ctx.strokeStyle = '#f59e0b';
                        ctx.lineWidth = 2;
                        ctx.stroke();
                        ctx.restore();
                    }

                    // Glowing dot
                    ctx.beginPath();
                    ctx.arc(sp.x, sp.y, isSel ? 7 : 5.5, 0, Math.PI * 2);
                    ctx.fillStyle = statusCol;
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();

                    // Traveling packet animation along active LoRaWAN link
                    if (showLinks && hasGw) {
                        const gwPos = gwPosMap.get(String(dev.connectedGatewayId).toLowerCase());
                        if (gwPos) {
                            const mid = [
                                (dPos[0] + gwPos[0]) / 2,
                                Math.max(dPos[1], gwPos[1]) + 3.2,
                                (dPos[2] + gwPos[2]) / 2
                            ];
                            const f = (t * 0.45 + idx * 0.27) % 1;
                            const u = 1 - f;
                            const pkt = project([
                                u * u * dPos[0] + 2 * u * f * mid[0] + f * f * gwPos[0],
                                u * u * dPos[1] + 2 * u * f * mid[1] + f * f * gwPos[1],
                                u * u * dPos[2] + 2 * u * f * mid[2] + f * f * gwPos[2]
                            ]);
                            if (pkt) {
                                ctx.beginPath();
                                ctx.arc(pkt.x, pkt.y, 3.6, 0, Math.PI * 2);
                                ctx.fillStyle = signalColor(dev.rssi);
                                ctx.fill();
                                ctx.strokeStyle = '#fff';
                                ctx.lineWidth = 1;
                                ctx.stroke();
                            }

                            if (showRuler && isSel) {
                                const mp = project(mid);
                                if (mp) {
                                    const d3m = dist3(dPos, gwPos).toFixed(1);
                                    const txt = hasValue(dev.rssi) ? `${d3m}m · ${dev.rssi} dBm` : `${d3m}m`;
                                    drawPill(ctx, mp.x, mp.y, txt, '#0f172a', signalColor(dev.rssi), '#f8fafc');
                                }
                            }
                        }
                    }

                    if (showLabels || isSel) {
                        const liveParts = [];
                        if (hasValue(dev.peak_g)) liveParts.push(`${Number(dev.peak_g).toFixed(1)}G`);
                        const bVal = hasValue(dev.battery_mv)
                            ? `${Math.max(0, Math.min(100, Math.round(((Number(dev.battery_mv) - 3000) / 1200) * 100)))}%`
                            : (hasValue(dev.battery) && Number(dev.battery) <= 13 ? `${Math.max(0, Math.min(100, Math.round((Number(dev.battery) / 13) * 100)))}%` : null);
                        if (bVal) liveParts.push(bVal);
                        if (hasValue(dev.rssi)) liveParts.push(`${dev.rssi}dBm`);
                        if (!hasGw) liveParts.push('NO GW');
                        const tag = liveParts.length > 0 ? `${dev.name || dev.id} · ${liveParts.join(' · ')}` : (dev.name || dev.id);
                        drawPill(
                            ctx,
                            sp.x,
                            sp.y - 20,
                            tag,
                            isSel ? '#4f46e5' : (isDark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)'),
                            !hasGw ? '#f59e0b' : statusCol,
                            isSel || isDark ? '#f8fafc' : '#0f172a'
                        );
                    }

                    hits.push({
                        kind: 'device',
                        id: dev.id,
                        data: dev,
                        label: `${dev.name || dev.id} (P${(dev.mount?.pillarIndex ?? 0) + 1}${!hasGw ? ' · No Gateway' : ''})`,
                        x: sp.x,
                        y: sp.y,
                        radius: 18
                    });
                });
            }

            // 7. Pillar Labels & Ruler Text
            if (showLabels && showPillars && modelType !== 'EMBANKMENT') {
                pillars.forEach((p, idx) => {
                    const pt = project([p.x, p.topY + 0.6, p.leanZ]);
                    if (!pt) return;
                    const isSel = selectedItem?.kind === 'pillar' && selectedItem.index === idx;
                    const labelColor = isSel ? '#38bdf8' : (isDark ? '#cbd5e1' : '#334155');
                    ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
                    ctx.textAlign = 'center';
                    ctx.fillStyle = labelColor;
                    ctx.fillText(isRmc ? p.code : `P${idx + 1}`, pt.x, pt.y);
                });
            }

            if (showRuler) {
                const spacing = (lengthM / Math.max(1, pillarCount - 1)).toFixed(1);
                const rulerParts = [
                    config.modelName || modelType,
                    hasValue(config.capacityKj) ? `${config.capacityKj} kJ` : null,
                    `L ${lengthM}m`,
                    `H ${heightM}m`,
                    `${pillarCount}P (${spacing}m c/c)`,
                    isRmc ? `DM ${dmM}m · DV ${dvM}m · DL ${dlM}m` : null,
                    hasValue(config.bearingDeg) ? `Line ${Math.round(Number(config.bearingDeg))}°` : null,
                    hasValue(config.facingDeg) ? `Face ${Math.round(Number(config.facingDeg))}°` : null
                ].filter(Boolean);

                const midRuler = project([0, 0.2, 3.6]);
                if (midRuler) {
                    drawPill(ctx, midRuler.x, midRuler.y, rulerParts.join(' · '), 'rgba(15,23,42,0.86)', '#38bdf8', '#e0f2fe');
                }

                // Height (H) callout beside first post (MES)
                if (pillars[0]) {
                    const hPt = project([pillars[0].x - 1.4, heightM * 0.52, pillars[0].leanZ * 0.5]);
                    if (hPt) drawPill(ctx, hPt.x, hPt.y, `H=${heightM}m`, 'rgba(15,23,42,0.82)', '#f59e0b', '#fef3c7');
                }
                // Upslope DM anchor distance callout
                if (isRmc && pillars[Math.floor(pillars.length / 2)]) {
                    const mp = pillars[Math.floor(pillars.length / 2)];
                    const dmPt = project([mp.x, 0.4, -dmM * 0.55]);
                    if (dmPt) drawPill(ctx, dmPt.x, dmPt.y, `DM=${dmM}m`, 'rgba(15,23,42,0.82)', '#22c55e', '#dcfce7');
                }
            }

            // 8. Axis Orientation Gizmo (kept clear above floating bottom-left camera bar)
            const gzX = 48;
            const gzY = height - 92;
            const axisLen = 28;
            const axes = [
                { dir: [1, 0, 0], label: 'X', col: '#ef4444' },
                { dir: [0, 1, 0], label: 'Y', col: '#22c55e' },
                { dir: [0, 0, 1], label: 'Z', col: '#3b82f6' }
            ];
            axes.forEach(a => {
                const sx = dot3(a.dir, right) * axisLen;
                const syv = -dot3(a.dir, up) * axisLen;
                ctx.beginPath();
                ctx.moveTo(gzX, gzY);
                ctx.lineTo(gzX + sx, gzY + syv);
                ctx.strokeStyle = a.col;
                ctx.lineWidth = 2.2;
                ctx.stroke();
                ctx.font = '700 10px sans-serif';
                ctx.fillStyle = a.col;
                ctx.textAlign = 'center';
                ctx.fillText(a.label, gzX + sx * 1.32, gzY + syv * 1.32 + 3);
            });

            hitTargetsRef.current = hits;
            rafId = requestAnimationFrame(render);
        };

        rafId = requestAnimationFrame(render);
        return () => cancelAnimationFrame(rafId);
    }, [config, devices, gateways, selectedItem, layers, autoRotate, isDark, activeTool]);

    const findHit = (clientX, clientY) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return null;
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const priority = activeTool === 'ATTACH_PILLAR'
            ? { pillar: 0, device: 1, gateway: 2 }
            : { device: 0, gateway: 1, pillar: 2 };

        let best = null;
        let bestScore = Infinity;
        for (const h of hitTargetsRef.current) {
            const d = Math.hypot(mx - h.x, my - h.y);
            if (d <= h.radius) {
                const score = priority[h.kind] * 100 + d;
                if (score < bestScore) {
                    bestScore = score;
                    best = h;
                }
            }
        }
        return best;
    };

    const handlePointerDown = (e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragRef.current = {
            active: true,
            moved: false,
            mode: e.shiftKey || e.button === 2 ? 'pan' : 'orbit',
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY
        };
    };

    const handlePointerMove = (e) => {
        const drag = dragRef.current;
        if (drag.active) {
            const dx = e.clientX - drag.lastX;
            const dy = e.clientY - drag.lastY;
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) {
                drag.moved = true;
            }
            if (drag.mode === 'orbit') {
                camRef.current.yaw -= dx * 0.008;
                camRef.current.pitch = Math.max(-0.08, Math.min(1.48, camRef.current.pitch + dy * 0.007));
            } else {
                const panScale = camRef.current.distance * 0.002;
                const cy = Math.cos(camRef.current.yaw);
                const sy = Math.sin(camRef.current.yaw);
                camRef.current.target[0] -= (dx * cy) * panScale;
                camRef.current.target[2] += (dx * sy) * panScale;
                camRef.current.target[1] += dy * panScale;
            }
            return;
        }

        const hit = findHit(e.clientX, e.clientY);
        hoveredRef.current = hit;
        setHoveredLabel(hit ? hit.label : null);
    };

    const handlePointerUp = (e) => {
        const wasMoved = dragRef.current.moved;
        dragRef.current.active = false;
        if (wasMoved) return;

        const hit = findHit(e.clientX, e.clientY);
        if (!hit) {
            onSelectItem?.(null);
            return;
        }
        if (activeTool === 'ATTACH_PILLAR' && hit.kind === 'pillar' && pendingDeviceId) {
            onPillarClick?.(hit.index);
            return;
        }
        if (hit.kind === 'device') {
            onSelectItem?.({ kind: 'device', id: hit.id, data: hit.data });
        } else if (hit.kind === 'gateway') {
            onSelectItem?.({ kind: 'gateway', id: hit.id, data: hit.data });
        } else if (hit.kind === 'pillar') {
            onSelectItem?.({ kind: 'pillar', index: hit.index });
        }
    };

    const handleWheel = (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.1 : 0.91;
        camRef.current.distance = Math.max(8, Math.min(220, camRef.current.distance * factor));
    };

    return (
        <div className={`relative w-full h-full select-none ${className}`}>
            <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={() => { dragRef.current.active = false; hoveredRef.current = null; setHoveredLabel(null); }}
                onWheel={handleWheel}
                onContextMenu={(e) => e.preventDefault()}
                className={`w-full h-full block touch-none ${
                    activeTool === 'ATTACH_PILLAR'
                        ? 'cursor-crosshair'
                        : hoveredLabel
                            ? 'cursor-pointer'
                            : 'cursor-grab active:cursor-grabbing'
                }`}
            />
            {hoveredLabel && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/90 border border-sky-500/40 px-3 py-1 text-[11px] font-semibold text-white shadow-lg">
                    {activeTool === 'ATTACH_PILLAR' && pendingDeviceId
                        ? `Click to mount device on ${hoveredLabel}`
                        : hoveredLabel}
                </div>
            )}
            <div className="pointer-events-none absolute bottom-3 right-3 rounded-lg bg-slate-900/70 backdrop-blur px-2.5 py-1 text-[10px] text-slate-300 border border-slate-700/60">
                Drag: Orbit · Shift+Drag: Pan · Scroll: Zoom · Click: Inspect
            </div>
        </div>
    );
}

function drawPill(ctx, x, y, text, bg, border, fg) {
    ctx.save();
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const pw = tw + 12;
    const ph = 18;
    const rx = x - pw / 2;
    const ry = y - ph / 2;
    const r = 6;

    ctx.beginPath();
    ctx.moveTo(rx + r, ry);
    ctx.lineTo(rx + pw - r, ry);
    ctx.quadraticCurveTo(rx + pw, ry, rx + pw, ry + r);
    ctx.lineTo(rx + pw, ry + ph - r);
    ctx.quadraticCurveTo(rx + pw, ry + ph, rx + pw - r, ry + ph);
    ctx.lineTo(rx + r, ry + ph);
    ctx.quadraticCurveTo(rx, ry + ph, rx, ry + ph - r);
    ctx.lineTo(rx, ry + r);
    ctx.quadraticCurveTo(rx, ry, rx + r, ry);
    ctx.closePath();

    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
}
