/* ==========================================================================
   AEGIS-155: Offline Demo Mode — Phase 21 (SIH Offline-First)

   Contains:
   1. Connectivity monitor — polls /api/health and updates status banner
   2. Consistent pre-seeded offline fixture datasets for static-only demo fallback
   ========================================================================== */

const CONNECTIVITY_POLL_MS = 5000;
let lastConnectivityState = null;
let failedAttempts = 0;

export async function checkConnectivity() {
    if (typeof document === 'undefined' || typeof fetch === 'undefined') return;
    const banner = document.getElementById('offline-status-banner');
    const icon   = document.getElementById('offline-status-icon');
    const text   = document.getElementById('offline-status-text');
    if (!banner) return;

    const cesiumOffline = window.CESIUM_OFFLINE || typeof window.Cesium === 'undefined';

    try {
        const res = await fetch('/api/health', { signal: AbortSignal.timeout(2500) });
        if (res.ok) {
            const wasOffline = lastConnectivityState === 'OFFLINE';
            failedAttempts = 0;
            if (cesiumOffline) {
                if (lastConnectivityState !== 'PARTIAL') {
                    lastConnectivityState = 'PARTIAL';
                    banner.style.display = 'block';
                    banner.style.background = 'rgba(255,149,0,0.85)';
                    banner.style.color = '#000';
                    if (icon) icon.textContent = 'PARTIAL';
                    if (text) text.textContent = 'PARTIAL OFFLINE - Backend connected | External Cesium imagery/Mermaid unavailable (Local 3D WebGL active)';
                }
            } else {
                if (lastConnectivityState !== 'ONLINE') {
                    lastConnectivityState = 'ONLINE';
                    banner.style.display = 'none';
                }
            }
            if (wasOffline) {
                window.dispatchEvent(new CustomEvent('aegis-online-restored'));
            }
        } else {
            throw new Error('Backend returned non-OK');
        }
    } catch {
        failedAttempts++;
        if (failedAttempts >= 12) { // 60 seconds grace period
            if (lastConnectivityState !== 'OFFLINE') {
                lastConnectivityState = 'OFFLINE';
                banner.style.display = 'block';
                banner.style.background = 'rgba(220,38,38,0.9)';
                banner.style.color = '#fff';
                if (icon) icon.textContent = 'OFFLINE';
                if (text) text.textContent = 'OFFLINE DEMO MODE - Backend unreachable | Showing clearly labeled 100-run static fixture (not live backend data)';

                activateDemoMode();
            }
        }
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        checkConnectivity();
        setInterval(checkConnectivity, CONNECTIVITY_POLL_MS);
    });
}

function seededRandom(seed) {
    let s = seed;
    return function() {
        s = (s * 1664525 + 1013904223) & 0xffffffff;
        return (s >>> 0) / 0xffffffff;
    };
}

function generateDemoImpacts(n, cep, type) {
    const rng = seededRandom(type === 'guided' ? 428193 : 99217);
    const pts = [];
    const sigma = cep / 1.1774; // Rayleigh CEP50 to sigma
    for (let i = 0; i < n; i++) {
        const u1 = Math.max(1e-10, rng());
        const u2 = rng();
        const mag = sigma * Math.sqrt(-2 * Math.log(u1));
        const x = mag * Math.cos(2 * Math.PI * u2);
        const z = mag * Math.sin(2 * Math.PI * u2);
        pts.push({ x, y: 0, z, distErr: Math.sqrt(x * x + z * z) });
    }
    return pts;
}

function summarizeImpacts(pts) {
    const sorted = [...pts.map(p => p.distErr)].sort((a, b) => a - b);
    const n = sorted.length;
    const pct = (q) => sorted[Math.min(n - 1, Math.floor(q * (n - 1)))];
    const mean = sorted.reduce((a, b) => a + b, 0) / n;
    const variance = sorted.reduce((a, b) => a + (b - mean) * (b - mean), 0) / n;
    return {
        cep50: Number(pct(0.50).toFixed(2)),
        cep90: Number(pct(0.90).toFixed(2)),
        mean: Number(mean.toFixed(2)),
        max: Number(sorted[n - 1].toFixed(2)),
        std: Number(Math.sqrt(variance).toFixed(2))
    };
}

function generateDemoTrajectory(targetX, elevDeg) {
    const history = [];
    const dt = 0.4;
    const v0 = 827;
    const vx0 = v0 * Math.cos(elevDeg * Math.PI / 180);
    const vy0 = v0 * Math.sin(elevDeg * Math.PI / 180);
    let x = 0, y = 0, vx = vx0, vy = vy0, t = 0;
    const g = 9.81;
    while (y >= 0 || t < 0.1) {
        history.push({ t, x, y, z: 0, vx, vy, vz: 0 });
        const drag = 0.00004 * (vx * vx + vy * vy);
        const speed = Math.sqrt(vx * vx + vy * vy);
        vx -= (drag * vx / speed) * dt;
        vy -= (g + drag * vy / speed) * dt;
        x += vx * dt;
        y += vy * dt;
        t += dt;
        if (y < 0 || t > 200) break;
    }
    return history;
}

const OFFLINE_RUN_COUNT = 100;
const _guidedFixture = generateDemoImpacts(OFFLINE_RUN_COUNT, 4.5, 'guided');
const _unguidedFixture = generateDemoImpacts(OFFLINE_RUN_COUNT, 145.0, 'unguided');
const _guidedStats = summarizeImpacts(_guidedFixture);
const _unguidedStats = summarizeImpacts(_unguidedFixture);

export const DEMO_MONTE_CARLO = {
    is_offline_fixture: true,
    metadata: {
        run_id: "DEMO-SIH-2026-001",
        random_seed: 428193,
        runs: OFFLINE_RUN_COUNT,
        physics_version: "2.3.0",
        frontend_version: "2.3.0",
        backend_version: "OFFLINE_FIXTURE",
        configuration_hash: "offline-fixture",
        result_hash: "offline-100-seed428193",
        label: "[OFFLINE FIXTURE - 100-run pre-seeded demo, not live backend]"
    },
    cep_guided_50: _guidedStats.cep50,
    cep_guided_90: _guidedStats.cep90,
    cep_unguided_50: _unguidedStats.cep50,
    cep_unguided_90: _unguidedStats.cep90,
    mean_radial_error: _guidedStats.mean,
    max_radial_error: _guidedStats.max,
    std_radial_error: _guidedStats.std,
    runs: OFFLINE_RUN_COUNT,
    guided_impacts: _guidedFixture,
    unguided_impacts: _unguidedFixture,
};

export const DEMO_TRAJECTORY = {
    is_offline_fixture: true,
    label: "[OFFLINE FIXTURE - Static demo trajectory, not live backend]",
    status: "offline_fixture",
    final_state: {
        t: 47.2,
        x: 14820.0,
        y: 1.2,
        z: 3.8,
        detonated: true,
        detonationMode: "PROXIMITY",
        isArmed: true,
        pgkActive: true,
        gnssLock: false,
    },
    history: generateDemoTrajectory(14820, 45.0),
};

export function activateDemoMode() {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('aegis-demo-mode', {
        detail: {
            monteCarlo: DEMO_MONTE_CARLO,
            trajectory: DEMO_TRAJECTORY,
        }
    }));
    console.warn('[AEGIS-155] Offline fixture mode activated (100-run static demo dataset).');
}
