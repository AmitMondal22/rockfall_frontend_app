import { useEffect, useRef } from 'react';

const PRESET_MM = {
    light: 1.2,
    moderate: 5.0,
    heavy: 14.0,
    storm: 28.0
};

export function getRainProfile(rainMmH = 0, weatherCode = null, intensityOverride = 'auto') {
    let mm = Number(rainMmH);
    if (!Number.isFinite(mm) || mm < 0) mm = 0;

    if (intensityOverride && intensityOverride !== 'auto' && PRESET_MM[intensityOverride] != null) {
        mm = PRESET_MM[intensityOverride];
    } else if (mm === 0 && weatherCode != null) {
        // Fallback softly from WMO weather code when Open-Meteo rain rate is 0 between readings
        const code = Number(weatherCode);
        if (code >= 95) mm = 22.0;
        else if (code === 65 || code === 82) mm = 12.0;
        else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 81)) mm = 4.5;
        else if (code >= 51 && code <= 57) mm = 1.0;
    }

    if (mm <= 0.01) {
        return { level: 'DRY', label: 'Dry', mm: 0, dropCount: 0, minSpeed: 0, maxSpeed: 0, minLen: 0, maxLen: 0, alpha: 0, splashRate: 0, storm: false };
    }

    // Continuous scaling: low rainfall -> slow & sparse; heavy rainfall -> very fast & dense
    const norm = Math.min(1, mm / 25);
    const dropCount = Math.round(45 + Math.pow(norm, 0.85) * 490);
    const minSpeed = 4.2 + norm * 17.5;
    const maxSpeed = 7.0 + norm * 24.0;
    const minLen = 10 + norm * 16;
    const maxLen = 16 + norm * 28;
    const alpha = 0.28 + norm * 0.48;
    const splashRate = norm > 0.12 ? 0.08 + norm * 0.45 : 0;

    let level = 'LIGHT';
    let label = 'Light Rain';
    if (mm >= 20) { level = 'STORM'; label = 'Extreme Storm'; }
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
 * Pure Canvas 2D animated rainfall overlay synced to live precipitation rate & wind speed.
 * Low rainfall -> slow speed & sparse drops; Heavy rainfall -> fast speed & dense streaks + splashes.
 */
export default function RainAnimationOverlay({
    enabled = false,
    rainMmH = 0,
    windSpeedKmh = 8,
    weatherCode = null,
    intensityOverride = 'auto',
    isDark = true
}) {
    const canvasRef = useRef(null);
    const configRef = useRef({ enabled, rainMmH, windSpeedKmh, weatherCode, intensityOverride, isDark });

    useEffect(() => {
        configRef.current = { enabled, rainMmH, windSpeedKmh, weatherCode, intensityOverride, isDark };
    }, [enabled, rainMmH, windSpeedKmh, weatherCode, intensityOverride, isDark]);

    useEffect(() => {
        if (!enabled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        let width = Math.max(100, canvas.clientWidth || window.innerWidth);
        let height = Math.max(100, canvas.clientHeight || window.innerHeight);
        let dpr = Math.min(window.devicePixelRatio || 1, 2);

        const resize = () => {
            const rect = canvas.getBoundingClientRect();
            width = Math.max(100, Math.round(rect.width));
            height = Math.max(100, Math.round(rect.height));
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
        };
        resize();

        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(resize);
            ro.observe(canvas);
        } else {
            window.addEventListener('resize', resize);
        }

        const drops = [];
        const splashes = [];
        let flashAlpha = 0;
        let nextFlashTs = performance.now() + 4000 + Math.random() * 6000;
        let rafId = null;

        const spawnDrop = (prof, randomY = false) => {
            const speed = prof.minSpeed + Math.random() * (prof.maxSpeed - prof.minSpeed);
            const len = prof.minLen + Math.random() * (prof.maxLen - prof.minLen);
            return {
                x: Math.random() * (width + 180) - 90,
                y: randomY ? Math.random() * height : -len - Math.random() * 80,
                speed,
                len,
                opacity: prof.alpha * (0.55 + Math.random() * 0.45),
                width: prof.level === 'STORM' ? (1.2 + Math.random() * 1.1) : prof.level === 'HEAVY' ? (1.0 + Math.random() * 0.7) : 0.9
            };
        };

        const render = (now) => {
            const cfg = configRef.current;
            const prof = getRainProfile(cfg.rainMmH, cfg.weatherCode, cfg.intensityOverride);
            const windFactor = Math.max(0.06, Math.min(0.42, ((Number(cfg.windSpeedKmh) || 6) / 60) + (prof.storm ? 0.14 : 0)));

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);

            if (prof.dropCount > 0) {
                // Subtle overcast / storm atmosphere tint scaling with rainfall density
                const tintAlpha = prof.storm ? 0.22 : prof.level === 'HEAVY' ? 0.13 : prof.level === 'MODERATE' ? 0.06 : 0.025;
                ctx.fillStyle = cfg.isDark
                    ? `rgba(8, 22, 46, ${tintAlpha})`
                    : `rgba(30, 58, 95, ${tintAlpha * 0.9})`;
                ctx.fillRect(0, 0, width, height);

                // Match active drop pool smoothly to density target
                while (drops.length < prof.dropCount) {
                    drops.push(spawnDrop(prof, true));
                }
                if (drops.length > prof.dropCount) {
                    drops.length = prof.dropCount;
                }

                // Draw falling rain streaks
                ctx.lineCap = 'round';
                const strokeBase = cfg.isDark ? '186, 230, 253' : '224, 242, 254';
                for (let i = 0; i < drops.length; i++) {
                    const d = drops[i];
                    // Smoothly adapt speed if user switches intensity preset live
                    const targetSpeed = Math.max(prof.minSpeed, Math.min(prof.maxSpeed, d.speed));
                    d.speed += (targetSpeed - d.speed) * 0.15;

                    const dx = d.speed * windFactor;
                    const dy = d.speed;

                    ctx.beginPath();
                    ctx.moveTo(d.x, d.y);
                    ctx.lineTo(d.x + dx * (d.len / dy), d.y + d.len);
                    ctx.strokeStyle = `rgba(${strokeBase}, ${d.opacity.toFixed(2)})`;
                    ctx.lineWidth = d.width;
                    ctx.stroke();

                    d.x += dx;
                    d.y += dy;

                    if (d.y > height + 10 || d.x > width + 100 || d.x < -100) {
                        // Spawn occasional ground splash ripple for moderate/heavy/storm
                        if (prof.splashRate > 0 && d.y > height - 4 && splashes.length < 48 && Math.random() < prof.splashRate) {
                            splashes.push({
                                x: Math.max(0, Math.min(width, d.x)),
                                y: height - 6 - Math.random() * Math.min(height * 0.55, 280),
                                r: 1.5,
                                maxR: 7 + Math.random() * 10,
                                life: 1
                            });
                        }
                        const fresh = spawnDrop(prof, false);
                        drops[i] = fresh;
                    }
                }

                // Draw ground splash ripples
                for (let i = splashes.length - 1; i >= 0; i--) {
                    const s = splashes[i];
                    ctx.beginPath();
                    ctx.ellipse(s.x, s.y, s.r * 1.9, s.r * 0.6, 0, 0, Math.PI * 2);
                    ctx.strokeStyle = `rgba(${strokeBase}, ${(s.life * 0.45).toFixed(2)})`;
                    ctx.lineWidth = 1;
                    ctx.stroke();

                    s.r += 0.45;
                    s.life -= 0.045;
                    if (s.life <= 0 || s.r > s.maxR) splashes.splice(i, 1);
                }

                // Subtle distant lightning flash during extreme storm only
                if (prof.storm) {
                    if (now >= nextFlashTs) {
                        flashAlpha = 0.24;
                        nextFlashTs = now + 4500 + Math.random() * 8000;
                    }
                    if (flashAlpha > 0.005) {
                        ctx.fillStyle = `rgba(224, 242, 254, ${flashAlpha.toFixed(3)})`;
                        ctx.fillRect(0, 0, width, height);
                        flashAlpha *= 0.84;
                    }
                }
            } else {
                drops.length = 0;
                splashes.length = 0;
            }

            rafId = requestAnimationFrame(render);
        };

        rafId = requestAnimationFrame(render);

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            if (ro) ro.disconnect();
            else window.removeEventListener('resize', resize);
        };
    }, [enabled]);

    if (!enabled) return null;

    return (
        <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 w-full h-full z-[420]"
            aria-hidden="true"
        />
    );
}
