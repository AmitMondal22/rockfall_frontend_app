import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { hasValue } from '../utils/telemetryFields';

const EARTH_R = 6371000;
const DEG = Math.PI / 180;

function haversineM(a, b) {
    const dLat = (b.lat - a.lat) * DEG;
    const dLng = (b.lng - a.lng) * DEG;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
    return EARTH_R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function samplePath(coords, count) {
    if (coords.length === 1) return Array.from({ length: count }, () => coords[0]);
    const segLens = coords.slice(1).map((p, i) => haversineM(coords[i], p));
    const total = segLens.reduce((a, b) => a + b, 0);
    if (total === 0) return Array.from({ length: count }, () => coords[0]);

    const out = [];
    for (let k = 0; k < count; k++) {
        const target = (k / Math.max(1, count - 1)) * total;
        let acc = 0;
        for (let i = 0; i < segLens.length; i++) {
            const next = acc + segLens[i];
            if (target <= next || i === segLens.length - 1) {
                const ratio = segLens[i] === 0 ? 0 : (target - acc) / segLens[i];
                out.push({
                    lat: coords[i].lat + (coords[i + 1].lat - coords[i].lat) * ratio,
                    lng: coords[i].lng + (coords[i + 1].lng - coords[i].lng) * ratio
                });
                break;
            }
            acc = next;
        }
    }
    return out;
}

function offsetLatLng(pt, northM, eastM) {
    const dLat = northM / EARTH_R / DEG;
    const dLng = eastM / (EARTH_R * Math.cos(pt.lat * DEG)) / DEG;
    return { lat: pt.lat + dLat, lng: pt.lng + dLng };
}

function rmcCode(i, n) {
    if (i === 0) return 'MES';
    if (i === n - 1) return 'MED';
    if (n === 4) return i === 1 ? 'MIS' : 'MID';
    return `M${i + 1}`;
}

/**
 * Renders an extruded 3D rockfall barrier / fence directly at its real GPS coordinates
 * INSIDE the Leaflet map (moves, zooms, and aligns with map tiles).
 */
export default function MapAsset3DOverlay({
    assets = [],
    devices = [],
    gateways = [],
    enabled = true,
    isDark = true,
    elevationScale = 1.0,
    pitchDeg = 0,
    bearingDeg = 0
}) {
    const map = useMap();
    const canvasRef = useRef(null);
    const dataRef = useRef({ assets, devices, gateways, enabled, isDark, elevationScale, pitchDeg, bearingDeg });

    // Keep latest live API / WebSocket data in ref so canvas updates smoothly without ever remounting
    useEffect(() => {
        dataRef.current = { assets, devices, gateways, enabled, isDark, elevationScale, pitchDeg, bearingDeg };
    }, [assets, devices, gateways, enabled, isDark, elevationScale, pitchDeg, bearingDeg]);

    useEffect(() => {
        if (!map) return;

        const container = map.getContainer();
        let canvas = canvasRef.current;
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.style.position = 'absolute';
            canvas.style.top = '0';
            canvas.style.left = '0';
            canvas.style.width = '100%';
            canvas.style.height = '100%';
            canvas.style.pointerEvents = 'none';
            canvas.style.zIndex = '410';
            container.appendChild(canvas);
            canvasRef.current = canvas;
        }

        const ctx = canvas.getContext('2d');
        let rafId = null;

        const draw = (timeMs) => {
            const {
                assets: curAssets,
                devices: curDevices,
                gateways: curGateways,
                enabled: curEnabled,
                isDark: curDark,
                elevationScale: curScale,
                pitchDeg: curPitch,
                bearingDeg: curBearing
            } = dataRef.current;

            const t = timeMs / 1000;
            const size = map.getSize();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            if (canvas.width !== Math.round(size.x * dpr) || canvas.height !== Math.round(size.y * dpr)) {
                canvas.width = Math.round(size.x * dpr);
                canvas.height = Math.round(size.y * dpr);
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, size.x, size.y);

            if (!curEnabled) {
                rafId = requestAnimationFrame(draw);
                return;
            }

            const zoom = map.getZoom();
            const centerLat = map.getCenter().lat;
            // Real pixels per meter at current latitude & zoom
            const metersPerPx = (156543.03392 * Math.cos(centerLat * DEG)) / Math.pow(2, zoom);
            const pxPerM = 1 / Math.max(0.05, metersPerPx);
            // Make 3D extrusion clearly visible across zoom levels and boost slightly for tilted pitch foreshortening
            const pitchRad = curPitch * DEG;
            const bearingRad = curBearing * DEG;
            const pitchBoost = curPitch > 0 ? 1 / Math.max(0.45, Math.cos(pitchRad)) * 0.85 : 1;
            const baseScale = Math.max(3.6, Math.min(22, pxPerM * 1.65));
            const extrudeScale = baseScale * curScale * pitchBoost;

            // Direction pointing straight UP on screen inside a map rotated by rotateZ(bearingDeg)
            const upX = -Math.sin(bearingRad) + (curPitch === 0 && curBearing === 0 ? 0.28 : 0);
            const upY = -Math.cos(bearingRad);

            const projectGround = (pt) => map.latLngToContainerPoint([pt.lat, pt.lng]);
            const project3D = (pt, heightM = 0) => {
                const g = projectGround(pt);
                return {
                    x: g.x + heightM * extrudeScale * upX,
                    y: g.y + heightM * extrudeScale * upY
                };
            };

            const drawUprightText = (text, x, y, drawFn) => {
                ctx.save();
                ctx.translate(x, y);
                if (curBearing !== 0) ctx.rotate(-bearingRad);
                drawFn(text);
                ctx.restore();
            };

            // Track rendered device positions for wireless 3D arcs
            const deviceScreenPos = new Map();
            const gwScreenPos = new Map();

            // 1. Render each Asset's 3D structure at its EXACT GPS polyline
            curAssets.forEach((asset) => {
                const rawCoords = (asset.coordinates || [])
                    .filter(c => c && hasValue(c.lat ?? c.latitude) && hasValue(c.lng ?? c.longitude))
                    .map(c => ({ lat: Number(c.lat ?? c.latitude), lng: Number(c.lng ?? c.longitude) }));
                if (rawCoords.length < 2) return;

                const specs = asset.specifications || {};
                const scene = (asset.metadata && asset.metadata.scene3d) || {};
                const aType = String(scene.modelType || asset.asset_type || 'RMC_300A').toUpperCase();
                const isRmc = aType.includes('RMC') || aType.includes('BARRIER') || aType.includes('FENCE');
                const isDrapery = aType.includes('DRAPERY');
                const isShed = aType.includes('SHED');
                const isEmbank = aType.includes('EMBANK');

                const heightM = Math.max(2, Number(scene.heightM ?? specs.heightM ?? 5.0));
                const dmM = Number(scene.dmM ?? specs.dmM ?? (heightM >= 5.75 ? 6.0 : heightM >= 5.25 ? 5.5 : 5.0));
                const pillarCount = Math.max(rawCoords.length, Math.min(20, Math.round(Number(scene.pillarCount ?? specs.pillarCount ?? 4))));
                const posts = samplePath(rawCoords, pillarCount);

                const panelColor = isDrapery ? '#10b981' : isShed ? '#94a3b8' : isEmbank ? '#ea580c' : isRmc ? '#0ea5e9' : '#f59e0b';
                const topCableColor = isRmc ? '#f97316' : '#f8fafc';
                const botCableColor = isRmc ? '#3b82f6' : panelColor;

                // Soft ground shadow under barrier
                ctx.save();
                ctx.beginPath();
                posts.forEach((p, idx) => {
                    const sp = projectGround(p);
                    if (idx === 0) ctx.moveTo(sp.x, sp.y);
                    else ctx.lineTo(sp.x, sp.y);
                });
                ctx.strokeStyle = 'rgba(0,0,0,0.42)';
                ctx.lineWidth = Math.max(6, Math.min(18, pxPerM * 1.4));
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                ctx.stroke();
                ctx.restore();

                // Upslope bracing cables (Cmont) + anchors at distance DM perpendicular to barrier
                if (isRmc && !isDrapery) {
                    posts.forEach((p, idx) => {
                        const prev = posts[Math.max(0, idx - 1)];
                        const next = posts[Math.min(posts.length - 1, idx + 1)];
                        const tx = (next.lng - prev.lng) * Math.cos(p.lat * DEG);
                        const ty = next.lat - prev.lat;
                        const len = Math.hypot(tx, ty) || 1;
                        // Perpendicular normal pointing "upslope"
                        const nx = -ty / len;
                        const ny = tx / len;
                        const anchor = offsetLatLng(p, ny * dmM, nx * dmM);
                        const aScr = projectGround(anchor);
                        const pTop = project3D(p, heightM);

                        ctx.save();
                        ctx.beginPath();
                        ctx.moveTo(pTop.x, pTop.y);
                        ctx.lineTo(aScr.x, aScr.y);
                        ctx.strokeStyle = 'rgba(34,197,94,0.85)';
                        ctx.lineWidth = 1.6;
                        ctx.setLineDash([4, 3]);
                        ctx.stroke();
                        ctx.restore();

                        // Anchor block
                        ctx.fillStyle = '#22c55e';
                        ctx.strokeStyle = '#052e16';
                        ctx.lineWidth = 1;
                        ctx.fillRect(aScr.x - 3.5, aScr.y - 3.5, 7, 7);
                        ctx.strokeRect(aScr.x - 3.5, aScr.y - 3.5, 7, 7);
                    });
                }

                // 3D Interception Net / Wall Panels between adjacent posts
                for (let i = 0; i < posts.length - 1; i++) {
                    const aBot = project3D(posts[i], 0);
                    const bBot = project3D(posts[i + 1], 0);
                    const aTop = project3D(posts[i], heightM);
                    const bTop = project3D(posts[i + 1], heightM);

                    ctx.beginPath();
                    ctx.moveTo(aBot.x, aBot.y);
                    ctx.lineTo(bBot.x, bBot.y);
                    ctx.lineTo(bTop.x, bTop.y);
                    ctx.lineTo(aTop.x, aTop.y);
                    ctx.closePath();
                    ctx.fillStyle = isEmbank
                        ? 'rgba(234,88,12,0.52)'
                        : isShed
                            ? 'rgba(148,163,184,0.48)'
                            : isDrapery
                                ? 'rgba(16,185,129,0.28)'
                                : 'rgba(14,165,233,0.28)';
                    ctx.fill();

                    // Steel mesh cross-hatching / ring lines
                    if (!isEmbank && !isShed) {
                        const segs = 5;
                        ctx.strokeStyle = isDrapery ? 'rgba(167,243,208,0.55)' : 'rgba(186,230,253,0.52)';
                        ctx.lineWidth = 0.85;
                        for (let s = 1; s < segs; s++) {
                            const f = s / segs;
                            ctx.beginPath();
                            ctx.moveTo(aBot.x + (bBot.x - aBot.x) * f, aBot.y + (bBot.y - aBot.y) * f);
                            ctx.lineTo(aTop.x + (bTop.x - aTop.x) * f, aTop.y + (bTop.y - aTop.y) * f);
                            ctx.stroke();
                        }
                        for (let r = 1; r <= 3; r++) {
                            const rf = r / 4;
                            ctx.beginPath();
                            ctx.moveTo(aBot.x + (aTop.x - aBot.x) * rf, aBot.y + (aTop.y - aBot.y) * rf);
                            ctx.lineTo(bBot.x + (bTop.x - bBot.x) * rf, bBot.y + (bTop.y - bBot.y) * rf);
                            ctx.stroke();
                        }
                    }

                    // Upper longitudinal cable (Lsup)
                    ctx.beginPath();
                    ctx.moveTo(aTop.x, aTop.y);
                    ctx.lineTo(bTop.x, bTop.y);
                    ctx.strokeStyle = topCableColor;
                    ctx.lineWidth = isRmc ? 2.8 : 2.2;
                    ctx.stroke();

                    // Lower longitudinal cable (Linf)
                    ctx.beginPath();
                    ctx.moveTo(aBot.x, aBot.y);
                    ctx.lineTo(bBot.x, bBot.y);
                    ctx.strokeStyle = botCableColor;
                    ctx.lineWidth = 2.2;
                    ctx.stroke();
                }

                // 3D HEA160 Steel Posts (MES / MIS / MID / MED) + Base plates
                posts.forEach((p, idx) => {
                    const pBot = project3D(p, 0);
                    const pTop = project3D(p, heightM);

                    // Base plate pad
                    ctx.fillStyle = '#334155';
                    ctx.strokeStyle = '#0f172a';
                    ctx.lineWidth = 1;
                    ctx.fillRect(pBot.x - 4.5, pBot.y - 2.5, 9, 5);
                    ctx.strokeRect(pBot.x - 4.5, pBot.y - 2.5, 9, 5);

                    // Extruded vertical post
                    ctx.beginPath();
                    ctx.moveTo(pBot.x, pBot.y);
                    ctx.lineTo(pTop.x, pTop.y);
                    ctx.strokeStyle = '#e2e8f0';
                    ctx.lineWidth = 3.8;
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.moveTo(pBot.x, pBot.y);
                    ctx.lineTo(pTop.x, pTop.y);
                    ctx.strokeStyle = '#475569';
                    ctx.lineWidth = 1.4;
                    ctx.stroke();

                    // Post label (MES / MIS / MID / MED) — kept upright across 360° rotation
                    if (zoom >= 12) {
                        const code = isRmc ? rmcCode(idx, posts.length) : `P${idx + 1}`;
                        drawUprightText(code, pTop.x + upX * 8, pTop.y + upY * 8, (txt) => {
                            ctx.font = '700 9px ui-monospace, monospace';
                            ctx.textAlign = 'center';
                            ctx.textBaseline = 'middle';
                            ctx.fillStyle = curDark ? '#f8fafc' : '#0f172a';
                            ctx.strokeStyle = curDark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.9)';
                            ctx.lineWidth = 3;
                            ctx.strokeText(txt, 0, 0);
                            ctx.fillText(txt, 0, 0);
                        });
                    }
                });

                // Asset title badge floating above midpoint — kept upright across 360° rotation
                const midIdx = Math.floor(posts.length / 2);
                const midTop = project3D(posts[midIdx], heightM + 1.6);
                drawUprightText(`${asset.name} (${heightM}m)`, midTop.x, midTop.y, (label) => {
                    ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
                    const tw = ctx.measureText(label).width;
                    ctx.fillStyle = 'rgba(15,23,42,0.9)';
                    ctx.strokeStyle = panelColor;
                    ctx.lineWidth = 1.2;
                    ctx.beginPath();
                    ctx.roundRect(-tw / 2 - 7, -9, tw + 14, 18, 6);
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = '#f8fafc';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(label, 0, 0);
                });
            });

            // 2. Render 3D elevated Gateways at exact GPS coordinates with pulsing RF wave
            curGateways.forEach((gw) => {
                if (!hasValue(gw.lat) || !hasValue(gw.lng)) return;
                const pt = { lat: Number(gw.lat), lng: Number(gw.lng) };
                const bot = project3D(pt, 0);
                const top = project3D(pt, 8.5);
                gwScreenPos.set(String(gw.id || gw.gateway_id).toLowerCase(), top);
                if (gw.gateway_id) gwScreenPos.set(String(gw.gateway_id).toLowerCase(), top);
                if (gw.dev_eui) gwScreenPos.set(String(gw.dev_eui).toLowerCase(), top);

                // Tower mast
                ctx.beginPath();
                ctx.moveTo(bot.x, bot.y);
                ctx.lineTo(top.x, top.y);
                ctx.strokeStyle = '#38bdf8';
                ctx.lineWidth = 3;
                ctx.stroke();

                // Animated RF wave ring
                const p = (t * 0.9) % 1;
                ctx.beginPath();
                ctx.arc(top.x, top.y, 6 + p * 28, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(56,189,248,${(1 - p) * 0.78})`;
                ctx.lineWidth = 2;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(top.x, top.y, 5, 0, Math.PI * 2);
                ctx.fillStyle = '#0ea5e9';
                ctx.fill();
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            });

            // 3. Render 3D elevated Sensors + animated LoRaWAN signal arcs to Gateways
            curDevices.forEach((dev, idx) => {
                if (String(dev.device_type || dev.deviceType || 'SENSOR').toUpperCase() === 'GATEWAY') return;
                if (!hasValue(dev.lat) || !hasValue(dev.lng)) return;
                const pt = { lat: Number(dev.lat), lng: Number(dev.lng) };
                const bot = project3D(pt, 0);
                const top = project3D(pt, 3.2);
                deviceScreenPos.set(dev.id, top);

                const col = dev.status === 'ALERT' ? '#ef4444' : dev.status === 'OFFLINE' ? '#94a3b8' : '#22c55e';
                const gwRef = dev.parent_gateway_id || dev.gateway_id;
                const gwTop = gwRef ? gwScreenPos.get(String(gwRef).toLowerCase()) : null;

                // Sensor vertical pole from ground to mounted height
                ctx.beginPath();
                ctx.moveTo(bot.x, bot.y);
                ctx.lineTo(top.x, top.y);
                ctx.strokeStyle = col;
                ctx.lineWidth = 1.8;
                ctx.stroke();

                // Dashed amber halo if NO gateway connected
                if (!gwTop) {
                    ctx.save();
                    ctx.setLineDash([3, 3]);
                    ctx.beginPath();
                    ctx.arc(top.x, top.y, 10, 0, Math.PI * 2);
                    ctx.strokeStyle = '#f59e0b';
                    ctx.lineWidth = 1.6;
                    ctx.stroke();
                    ctx.restore();
                } else {
                    // Curved 3D RF arc from Sensor -> Gateway with animated packet dot
                    const midX = (top.x + gwTop.x) / 2;
                    const midY = Math.min(top.y, gwTop.y) - 34;
                    const linkCol = hasValue(dev.rssi) ? (dev.rssi >= -85 ? '#22c55e' : dev.rssi >= -105 ? '#f59e0b' : '#ef4444') : '#38bdf8';

                    ctx.save();
                    ctx.setLineDash([5, 4]);
                    ctx.beginPath();
                    ctx.moveTo(top.x, top.y);
                    ctx.quadraticCurveTo(midX, midY, gwTop.x, gwTop.y);
                    ctx.strokeStyle = linkCol;
                    ctx.lineWidth = 1.8;
                    ctx.stroke();
                    ctx.restore();

                    const f = (t * 0.55 + idx * 0.23) % 1;
                    const u = 1 - f;
                    const px = u * u * top.x + 2 * u * f * midX + f * f * gwTop.x;
                    const py = u * u * top.y + 2 * u * f * midY + f * f * gwTop.y;
                    ctx.beginPath();
                    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
                    ctx.fillStyle = linkCol;
                    ctx.fill();
                    ctx.strokeStyle = '#fff';
                    ctx.lineWidth = 1;
                    ctx.stroke();
                }

                // Glowing sensor tip
                ctx.beginPath();
                ctx.arc(top.x, top.y, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = col;
                ctx.fill();
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 1.3;
                ctx.stroke();
            });

            rafId = requestAnimationFrame(draw);
        };

        rafId = requestAnimationFrame(draw);

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            if (canvas && canvas.parentNode) {
                canvas.parentNode.removeChild(canvas);
            }
            canvasRef.current = null;
        };
    }, [map]);

    return null;
}
