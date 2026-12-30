import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';

const DEG = Math.PI / 180;

export function getRainProfile(rainMmH = 0, weatherCode = null) {
    let mm = Number(rainMmH);
    if (!Number.isFinite(mm) || mm < 0) mm = 0;

    if (mm === 0 && weatherCode != null) {
        const code = Number(weatherCode);
        if (code >= 95) mm = 22.0;
        else if (code === 65 || code === 82) mm = 12.0;
        else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 81)) mm = 4.5;
        else if (code >= 51 && code <= 57) mm = 1.0;
    }

    if (mm <= 0.01) {
        return {
            level: 'DRY',
            label: 'Dry',
            mm: 0,
            dropCount: 0,
            minSpeed: 0,
            maxSpeed: 0,
            minLen: 0,
            maxLen: 0,
            alpha: 0,
            splashRate: 0,
            storm: false
        };
    }

    // Continuous scaling per raining location:
    // Light rain -> slow & sparse drops; Heavy/storm -> fast & dense streaks + splashes
    const norm = Math.min(1, mm / 25);
    const dropCount = Math.round(28 + Math.pow(norm, 0.85) * 140); // per raining location cell
    const minSpeed = 3.2 + norm * 14.5;
    const maxSpeed = 5.4 + norm * 20.5;
    const minLen = 8 + norm * 13;
    const maxLen = 13 + norm * 22;
    const alpha = 0.42 + norm * 0.45;
    const splashRate = 0.14 + norm * 0.45;

    let level = 'LIGHT';
    let label = 'Light Rain';
    if (mm >= 20) { level = 'STORM'; label = 'Storm'; }
    else if (mm >= 7) { level = 'HEAVY'; label = 'Heavy Rain'; }
    else if (mm >= 2) { level = 'MODERATE'; label = 'Moderate Rain'; }

    return {
        level,
        label,
        mm,
        dropCount,
        minSpeed,
        maxSpeed,
        minLen,
        maxLen,
        alpha,
        splashRate,
        storm: mm >= 20
    };
}

/**
 * Geo-locked per-location animated rainfall overlay rendered INSIDE Leaflet <MapContainer>.
 * Draws animated rain streaks, cloud halo & ground splashes ONLY at actual raining (lat, lng) locations.
 * Stays upright across 3D map tilt & 360° rotation. Never remounts on data updates.
 */
export default function RainAnimationOverlay({
    zones = [],
    pitchDeg = 0,
    bearingDeg = 0,
    isDark = true
}) {
    const map = useMap();
    const canvasRef = useRef(null);
    const stateRef = useRef({ zones, pitchDeg, bearingDeg, isDark });

    useEffect(() => {
        stateRef.current = { zones, pitchDeg, bearingDeg, isDark };
    }, [zones, pitchDeg, bearingDeg, isDark]);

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
            canvas.style.zIndex = '420';
            container.appendChild(canvas);
            canvasRef.current = canvas;
        }

        const ctx = canvas.getContext('2d');
        const zoneParticles = new Map(); // key -> { drops: [], splashes: [], nextFlash: number, flashAlpha: number }
        let rafId = null;

        const spawnDrop = (prof, rx, shaftH, randomPos = false) => {
            const speed = prof.minSpeed + Math.random() * (prof.maxSpeed - prof.minSpeed);
            const len = prof.minLen + Math.random() * (prof.maxLen - prof.minLen);
            // Local coordinates: u in [-rx, rx], v in [0, shaftH] (0 = cloud top, shaftH = ground)
            return {
                u: (Math.random() * 2 - 1) * rx * 0.9,
                v: randomPos ? Math.random() * shaftH : -Math.random() * 20,
                speed,
                len,
                opacity: prof.alpha * (0.6 + Math.random() * 0.4),
                width: prof.level === 'STORM' ? 1.8 : prof.level === 'HEAVY' ? 1.45 : prof.level === 'MODERATE' ? 1.2 : 1.0
            };
        };

        const render = (now) => {
            const { zones: curZones, pitchDeg: curPitch, bearingDeg: curBearing, isDark: curDark } = stateRef.current;
            const size = map.getSize();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);

            if (canvas.width !== Math.round(size.x * dpr) || canvas.height !== Math.round(size.y * dpr)) {
                canvas.width = Math.round(size.x * dpr);
                canvas.height = Math.round(size.y * dpr);
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, size.x, size.y);

            const zoom = map.getZoom();
            const activeKeys = new Set();
            const bearingRad = curBearing * DEG;
            const pitchBoost = curPitch > 0 ? 1 / Math.max(0.55, Math.cos(curPitch * DEG)) * 0.85 : 1;

            // Screen-up & screen-right basis inside a CSS-rotated map container
            const upX = -Math.sin(bearingRad);
            const upY = -Math.cos(bearingRad);
            const rightX = Math.cos(bearingRad);
            const rightY = -Math.sin(bearingRad);

            const activeZones = (curZones || []).filter((z) => z && Number.isFinite(Number(z.lat)) && Number.isFinite(Number(z.lng)));

            for (let zi = 0; zi < activeZones.length; zi++) {
                const z = activeZones[zi];
                const prof = getRainProfile(z.rainMmH, z.weatherCode);
                if (prof.dropCount <= 0) continue;

                const g = map.latLngToContainerPoint([Number(z.lat), Number(z.lng)]);
                // Radius scales smoothly with zoom so rain cell clearly wraps the raining site
                const rx = Math.max(44, Math.min(138, 34 + (zoom - 5) * 9.5 + Math.min(28, prof.mm * 1.4)));
                const ry = rx * 0.56;
                const shaftH = Math.max(66, Math.min(165, rx * 1.25)) * pitchBoost;

                // Quick viewport cull
                if (g.x + rx + 40 < 0 || g.x - rx - 40 > size.x || g.y + shaftH + 40 < 0 || g.y - shaftH - 60 > size.y) {
                    continue;
                }

                const key = z.key || `${Number(z.lat).toFixed(2)},${Number(z.lng).toFixed(2)}`;
                activeKeys.add(key);

                let store = zoneParticles.get(key);
                if (!store) {
                    store = { drops: [], splashes: [], nextFlash: now + 3000 + Math.random() * 5000, flashAlpha: 0 };
                    zoneParticles.set(key, store);
                }

                while (store.drops.length < prof.dropCount) {
                    store.drops.push(spawnDrop(prof, rx, shaftH, true));
                }
                if (store.drops.length > prof.dropCount) {
                    store.drops.length = prof.dropCount;
                }

                // Transform into upright local frame anchored at exact GPS ground point (g.x, g.y)
                ctx.save();
                ctx.translate(g.x, g.y);
                ctx.transform(rightX, rightY, -upX, -upY, 0, 0);
                // Now in local coords: (0, 0) = ground center, -Y = straight UP into sky, +X = screen right

                // 1. Ground wetness / radar footprint ellipse ONLY at the raining location
                const groundGrad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
                if (prof.storm) {
                    groundGrad.addColorStop(0, 'rgba(125,211,252,0.28)');
                    groundGrad.addColorStop(0.55, 'rgba(56,189,248,0.16)');
                    groundGrad.addColorStop(1, 'rgba(56,189,248,0)');
                } else if (prof.level === 'HEAVY') {
                    groundGrad.addColorStop(0, 'rgba(56,189,248,0.24)');
                    groundGrad.addColorStop(0.65, 'rgba(14,165,233,0.11)');
                    groundGrad.addColorStop(1, 'rgba(14,165,233,0)');
                } else {
                    groundGrad.addColorStop(0, 'rgba(56,189,248,0.18)');
                    groundGrad.addColorStop(0.7, 'rgba(56,189,248,0.07)');
                    groundGrad.addColorStop(1, 'rgba(56,189,248,0)');
                }
                ctx.save();
                ctx.scale(1, ry / rx);
                ctx.beginPath();
                ctx.arc(0, 0, rx, 0, Math.PI * 2);
                ctx.fillStyle = groundGrad;
                ctx.fill();
                ctx.restore();

                // 2. Storm lightning pulse inside storm cell only
                if (prof.storm) {
                    if (now >= store.nextFlash) {
                        store.flashAlpha = 0.32;
                        store.nextFlash = now + 3500 + Math.random() * 6500;
                    }
                    if (store.flashAlpha > 0.01) {
                        const lg = ctx.createRadialGradient(0, -shaftH * 0.55, 6, 0, -shaftH * 0.55, rx * 1.15);
                        lg.addColorStop(0, `rgba(224,242,254,${store.flashAlpha.toFixed(2)})`);
                        lg.addColorStop(1, 'rgba(224,242,254,0)');
                        ctx.fillStyle = lg;
                        ctx.fillRect(-rx * 1.2, -shaftH * 1.35, rx * 2.4, shaftH * 1.5);
                        store.flashAlpha *= 0.85;
                    }
                }

                // 3. Animated falling rain streaks STRICTLY inside this location's shaft
                const windSlant = Math.max(0.05, Math.min(0.35, ((Number(z.windSpeedKmh) || 6) / 70) + (prof.storm ? 0.12 : 0)));
                const streakRgb = curDark ? '186,230,253' : '14,116,144';
                ctx.lineCap = 'round';
                for (let i = 0; i < store.drops.length; i++) {
                    const d = store.drops[i];
                    const targetSpeed = Math.max(prof.minSpeed, Math.min(prof.maxSpeed, d.speed));
                    d.speed += (targetSpeed - d.speed) * 0.14;

                    const sx = d.u;
                    const sy = -shaftH + d.v;
                    const dx = d.len * windSlant;
                    const dy = d.len;

                    // Fade smoothly near cloud top & ground edge
                    const edgeFade = d.v < 14 ? (d.v / 14) : d.v > shaftH - 12 ? Math.max(0, (shaftH - d.v) / 12) : 1;
                    const op = Math.max(0, d.opacity * edgeFade);
                    if (op > 0.02) {
                        ctx.beginPath();
                        ctx.moveTo(sx, sy);
                        ctx.lineTo(sx + dx, sy + dy);
                        ctx.strokeStyle = `rgba(${streakRgb},${op.toFixed(2)})`;
                        ctx.lineWidth = d.width;
                        ctx.stroke();
                    }

                    d.v += d.speed * 0.65;
                    d.u += d.speed * windSlant * 0.65;

                    if (d.v >= shaftH || Math.abs(d.u) > rx * 1.02) {
                        if (prof.splashRate > 0 && d.v >= shaftH - 2 && store.splashes.length < 18 && Math.random() < prof.splashRate) {
                            store.splashes.push({
                                x: Math.max(-rx * 0.8, Math.min(rx * 0.8, d.u)),
                                y: (Math.random() - 0.5) * ry * 0.8,
                                r: 1.5,
                                maxR: 6 + Math.random() * 8,
                                life: 1
                            });
                        }
                        store.drops[i] = spawnDrop(prof, rx, shaftH, false);
                    }
                }

                // 4. Ground splash ripples strictly inside this raining location ellipse
                for (let i = store.splashes.length - 1; i >= 0; i--) {
                    const s = store.splashes[i];
                    ctx.beginPath();
                    ctx.ellipse(s.x, s.y, s.r * 1.8, s.r * 0.55, 0, 0, Math.PI * 2);
                    ctx.strokeStyle = `rgba(${streakRgb},${(s.life * 0.6).toFixed(2)})`;
                    ctx.lineWidth = 1.1;
                    ctx.stroke();
                    s.r += 0.35;
                    s.life -= 0.045;
                    if (s.life <= 0 || s.r > s.maxR) store.splashes.splice(i, 1);
                }

                // 5. Soft hovering rain cloud cap above the raining location
                const cloudY = -shaftH;
                const cloudCol = prof.storm
                    ? 'rgba(30,41,59,0.72)'
                    : prof.level === 'HEAVY'
                        ? 'rgba(51,65,85,0.62)'
                        : 'rgba(148,163,184,0.48)';
                ctx.fillStyle = cloudCol;
                [
                    [-rx * 0.34, 4, rx * 0.28],
                    [0, -4, rx * 0.34],
                    [rx * 0.32, 4, rx * 0.26]
                ].forEach(([cx, cy, cr]) => {
                    ctx.beginPath();
                    ctx.arc(cx, cloudY + cy, cr, 0, Math.PI * 2);
                    ctx.fill();
                });

                // 6. Compact upright live rainfall badge above the cloud
                const badgeText = `${prof.label} · ${prof.mm.toFixed(1)} mm/h`;
                ctx.font = '700 9.5px ui-monospace, SFMono-Regular, monospace';
                const tw = ctx.measureText(badgeText).width;
                const by = cloudY - rx * 0.36 - 10;
                ctx.fillStyle = 'rgba(15,23,42,0.86)';
                ctx.strokeStyle = prof.storm ? '#a855f7' : prof.level === 'HEAVY' ? '#f97316' : '#38bdf8';
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.roundRect(-tw / 2 - 7, by - 8, tw + 14, 16, 6);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#e0f2fe';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(badgeText, 0, by);

                ctx.restore();
            }

            // Cleanup particle state for locations where rain stopped
            for (const key of zoneParticles.keys()) {
                if (!activeKeys.has(key)) zoneParticles.delete(key);
            }

            rafId = requestAnimationFrame(render);
        };

        rafId = requestAnimationFrame(render);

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
