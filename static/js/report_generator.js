/**
 * AEGIS-155: SIH Phase P3 Report Generator
 * Async, backend-driven: fetches all data from APIs before generating the report.
 */

async function _fetchJSON(url) {
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.json();
    } catch { return null; }
}

export async function generateAndPrintReport() {
    const reportContainer = document.getElementById("report-container");
    if (!reportContainer) {
        console.error("Report container not found in DOM.");
        return;
    }

    reportContainer.innerHTML = `<div style="text-align:center;padding:3rem;color:#8899aa;font-family:monospace;">
        Fetching live data from database...
    </div>`;

    const [latestJob, bomData, powerData, reqData, testData, versionData, valSummary, hwConfig] = await Promise.all([
        _fetchJSON("/api/jobs/latest"),
        _fetchJSON("/api/bom"),
        _fetchJSON("/api/power"),
        _fetchJSON("/api/requirements"),
        _fetchJSON("/api/test-runs"),
        _fetchJSON("/api/version"),
        _fetchJSON("/api/validation/summary"),
        _fetchJSON("/api/config/hardware"),
    ]);

    const hasJob = latestJob && latestJob.status === "success";
    const mcCep50 = hasJob ? `${latestJob.cep_guided_50?.toFixed(1)} m (Simulated)` : "Not simulated";
    const mcCep90 = hasJob ? `${latestJob.cep_guided_90?.toFixed(1)} m` : "-";
    const unguidedCep50 = hasJob ? `${latestJob.cep_unguided_50?.toFixed(1)} m` : "-";
    const unguidedCep90 = hasJob ? `${latestJob.cep_unguided_90?.toFixed(1)} m` : "-";
    const mcRuns = hasJob ? latestJob.runs : "-";
    const mcSeed = hasJob ? latestJob.random_seed : "-";
    const mcHash = hasJob ? (latestJob.result_hash || "").slice(0, 16) : "-";
    const mcJobId = hasJob ? latestJob.job_id : "-";
    const physicsVer = hasJob ? latestJob.physics_version : "-";
    const mcTimestamp = hasJob && latestJob.completed_at
        ? new Date(latestJob.completed_at).toLocaleString("en-IN") : "-";
    const valData = valSummary?.data || {};
    const statusCounts = valData.status_counts || {};
    const hwMaxDefl = hwConfig?.actuator_max_deflection_deg ?? 15.0;
    const hwMaxSlew = hwConfig?.actuator_max_slew_rate_deg_s ?? 60.0;
    const hwNavGain = hwConfig?.nav_gain ?? 4.0;

    const bomItems = (bomData?.data || []);
    const totalCost = bomItems.reduce((s, b) => s + (b.unit_cost * b.quantity), 0);
    const totalMass = bomItems.reduce((s, b) => s + (b.mass_g * b.quantity), 0);
    const bomRows = bomItems.map(b => `<tr>
        <td>${b.component_id}</td><td>${b.category}</td><td>${b.representative_part}</td>
        <td>${b.supplier || "-"}</td><td style="text-align:center">${b.quantity}</td>
        <td style="text-align:right">$${b.unit_cost?.toFixed(0)}</td>
        <td style="text-align:right">${b.mass_g}g</td>
        <td style="text-align:center">${b.confidence}</td>
    </tr>`).join("");

    const powerItems = (powerData?.data || []);
    const totalNominal = powerItems.reduce((s, p) => s + (p.nominal_power_mw * (p.duty_cycle_pct / 100)), 0);
    const totalPeak = powerItems.reduce((s, p) => s + p.peak_power_mw, 0);
    const powerRows = powerItems.map(p => `<tr>
        <td>${p.name}</td>
        <td style="text-align:right">${p.nominal_power_mw?.toFixed(0)} mW</td>
        <td style="text-align:right">${p.peak_power_mw?.toFixed(0)} mW</td>
        <td style="text-align:right">${p.duty_cycle_pct}%</td>
        <td style="text-align:right">${(p.nominal_power_mw * p.duty_cycle_pct / 100)?.toFixed(0)} mW</td>
    </tr>`).join("");

    const reqItems = (reqData?.data || []);
    const statusIcon = {"SIMULATED":"checkmark","DESIGN ESTIMATE":"circle","PENDING":"pending"};
    const rtmRows = reqItems.map(r => `<tr>
        <td style="white-space:nowrap">${r.id}</td><td>${r.name}</td>
        <td>${r.threshold || "-"}</td>
        <td style="text-align:center">${r.verification_method || "-"}</td>
        <td style="text-align:center"><strong>${r.status}</strong></td>
        <td>${r.evidence?.map(e => e.reference_id).join(", ") || "-"}</td>
    </tr>`).join("");

    const testItems = (testData?.data || []);
    const testRows = testItems.map(t => `<tr>
        <td style="white-space:nowrap">${t.id}</td><td>${t.date}</td>
        <td>${t.objective}</td>
        <td style="text-align:center">${t.status}</td>
        <td>${t.observed || "-"}</td>
    </tr>`).join("");

    const sysVer = versionData?.data || {};
    const envState = window.ACTIVE_TERRAIN_STATE || {
        environmentType: "PLAIN",
        batteryAltitudeM: 0,
        ambientTempC: 15,
        canopyHeightM: 0,
        surfaceAirDensity: 1.225,
        targetAltitudeM: 0
    };
    const today = new Date().toLocaleDateString("en-IN", {year:"numeric",month:"long",day:"numeric"});

    const provenance = `<div style="border-top:1px solid #ccc;margin-top:20px;padding-top:10px;font-size:0.7rem;color:#888;font-family:monospace;">
        <strong>DATA PROVENANCE</strong> | Generated: ${new Date().toISOString()} | Physics: ${physicsVer} | Backend: ${sysVer.backend_version || "N/A"} | MC Seed: ${mcSeed} | Hash: ${mcHash} | Job: ${mcJobId}<br>
        All simulation results are Software-in-the-Loop (SIL). Physical validation pending.
    </div>`;

    const html = `
    <div class="report-cover page-break">
        <h1>AEGIS-155 PGK</h1>
        <h3>Precision Guidance Kit and Multi-Mode Electronic Fuze for 155mm Artillery</h3>
        <p style="margin-top:50px"><strong>Smart India Hackathon 2026</strong></p>
        <p>Problem Statement ID: #26098</p><p>Date: ${today}</p>
        <p style="font-size:0.8rem;color:#888">Physics: ${physicsVer} | Backend: ${sysVer.backend_version || "N/A"}</p>
    </div>

    <div class="page-break">
        <h2>1. Problem Statement</h2>
        <p>Modern artillery requires precision to minimize collateral damage. Standard unguided 155mm shells suffer CEP over 100m at 15km due to launch angle uncertainties, muzzle velocity variations, and meteorological effects.</p>

        <h2>2. Proposed Architecture</h2>
        <p>The AEGIS-155 is a drop-in PGK and Multi-Mode Electronic Fuze. It threads into the standard NATO 2-inch fuze well. A Canard Actuation Assembly (CAA) deploys post-launch providing aerodynamic steering to correct trajectory in real-time.</p>

        <h2>3. System Subsystems (Conceptual Architecture)</h2>
        <ul>
            <li><strong>GNSS Antenna:</strong> Multi-constellation patch antenna (NavIC + GPS).</li>
            <li><strong>GEU:</strong> STM32H7/TMS570-class MCU, tactical MEMS IMU, coupled EKF logic.</li>
            <li><strong>CAA:</strong> 4 independent servo-actuated canard fins on a bearing-decoupled nose collar, +/-${hwMaxDefl} deg deflection, ${hwMaxSlew} deg/s slew rate.</li>
            <li><strong>FMCW Radar:</strong> 24 GHz-class FMCW (BGT24M representative part) for Height-of-Burst proximity sensing.</li>
            <li><strong>ESAD:</strong> Dual-environment setback (>10,000g) + spin (>150 Hz) + safe-separation (>1.5s) interlocks enforcing safe dud impact if unarmed.</li>
            <li><strong>Multi-Mode Fuze:</strong> Proximity (HoB), Point Detonation (Impact), Delay (Penetration), and Time (Pre-programmed Flight Countdown).</li>
            <li><strong>Power:</strong> Setback-activated thermal reserve battery (~90s flight design target; physical battery qualification pending).</li>
        </ul>

        <div style="border:1px solid #d97706;background:#fffbeb;padding:10px;margin:12px 0;font-size:0.85rem;">
            <strong>ENGINEERING HONESTY &amp; ESTIMATION DISCLAIMER:</strong> All trajectory and CEP numbers below are <strong>Software-in-the-Loop (SIL) simulation outputs</strong> computed from the 3-DOF RK4 physics model. All BOM costs (~$${totalCost?.toFixed(0)} USD concept military BOM; ~$45 USD benchtop PoC; &lt;$1,500 USD volume production target), masses, and power figures are <strong>preliminary design estimates</strong>, not vendor-quoted or physically procured prototype costs. Physical high-G shock, spin-rig, wind-tunnel, and live-fire validation remain pending.
        </div>

        <h2>4. Navigation</h2>
        <p>Coupled EKF state estimator (X, Y, Z position + velocity) propagating IMU kinematics from launch (t=0) with barometric altitude constraint and GNSS measurement updates. Under GNSS denial, EKF isolates GNSS updates and falls back to baro-constrained INS dead-reckoning.</p>

        <h2>5. Control</h2>
        <p>True Proportional Navigation (TPN, gain N=${hwNavGain}) with closed-form gravity bias compensation. Commanded lateral accelerations map through dynamic pressure (q), fin area (0.0095 m^2), and lift slope (3.8/rad) into velocity-normal pitch/yaw canard deflections clamped to +/-${hwMaxDefl} deg and slew-rate limited to ${hwMaxSlew} deg/s.</p>
    </div>

    <div class="page-break">
        <h2>6. Simulation Assumptions &amp; Active Terrain Environment</h2>
        <ul>
            <li>Projectile: 155mm M795 equivalent (43.5 kg, per SIMULATION_CONFIG). Atmosphere: Site-adjusted ISA scaling from controllable Battery Altitude MSL (${Number(envState.batteryAltitudeM).toFixed(0)} m) and Ambient Temperature (${Number(envState.ambientTempC).toFixed(0)} C), giving surface air density ${Number(envState.surfaceAirDensity).toFixed(3)} kg/m3.</li>
            <li>Active Terrain Profile: <strong>${envState.environmentType}</strong> (analytical height map h(x, z) shared identically between backend physics and 2D/3D visualizers; Target relative elevation: ${Number(envState.targetAltitudeM) >= 0 ? "+" : ""}${Number(envState.targetAltitudeM).toFixed(0)} m; Forest Canopy Height: ${Number(envState.canopyHeightM).toFixed(0)} m).</li>
            <li>Integration: 4th-Order Runge-Kutta (RK4) kinematics (0.04s single-shot / 0.10s Monte Carlo) with Mach-dependent cubic Hermite transonic drag and real ridge collision / canopy proximity sensing.</li>
            <li>Coriolis &amp; Magnus: 3D Earth-rotation Coriolis cross-product plus simplified spin-proportional Magnus cross-drift. Wind Shear: 3-layer linear interpolation.</li>
            <li>ESAD &amp; Fuze Safety: Dual physical criteria (setback &gt;10,000g and spin &gt;150 Hz and t &gt;1.5s); unarmed rounds terminate as SAFE IMPACT (UNARMED DUD) without detonation.</li>
        </ul>

        <h2>7. Simulation Results</h2>
        <p>The 3-DOF RK4 reduced-order simulation demonstrates from fundamental flight dynamics that unguided 155mm rounds drift hundreds of meters under wind and Coriolis forces, while TPN canard steering reduces dispersion to single-digit/low-tens of meters in SIL. These findings are bounded by the mathematical model and do not constitute physical validation.</p>

        <h2>8. Monte Carlo Analysis</h2>
        <p>${mcRuns}-round Monte Carlo (Gaussian noise: launch velocity sigma=2m/s, angle sigma=0.1deg, GNSS sigma=4m, wind sigma=1.5m/s):</p>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;width:100%">
            <thead><tr style="background:#f5f5f5"><th>Metric</th><th>Unguided (Baseline)</th><th>Guided (AEGIS-155)</th></tr></thead>
            <tbody>
                <tr><td>CEP 50</td><td>${unguidedCep50}</td><td>${mcCep50}</td></tr>
                <tr><td>CEP 90</td><td>${unguidedCep90}</td><td>${mcCep90}</td></tr>
                <tr><td>Simulation Runs</td><td>${mcRuns}</td><td>${mcRuns}</td></tr>
                <tr><td>Completed</td><td colspan="2">${mcTimestamp}</td></tr>
            </tbody>
        </table>
        ${provenance}

        <h2>9. Error Budget</h2>
        <p>Dominant contributors: Navigation (GNSS noise + INS drift), Launch angle error, Wind estimation. GNSS quality is the primary CEP driver at nominal conditions.</p>

        <h2>10. Validation Status</h2>
        <p>Current status: Software-in-the-Loop (SIL) <strong>[SIMULATED]</strong>. Requirements breakdown: <strong>${statusCounts["SIMULATED"] || 0} SIMULATED</strong>, <strong>${statusCounts["DESIGN ESTIMATE"] || 0} DESIGN ESTIMATE</strong>, <strong>${statusCounts["PENDING"] || 0} PENDING</strong>, <strong>${statusCounts["PASSED"] || 0} PHYSICALLY VALIDATED</strong> (out of ${valData.total_requirements || reqItems.length}). High-G setback (18,450g), spin rig (260 Hz), wind tunnel, and live fire remain future milestones.</p>
    </div>

    <div class="page-break">
        <h2>11. Requirements Traceability Matrix (${reqItems.length} requirements)</h2>
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:0.75rem">
            <thead><tr style="background:#f5f5f5"><th>ID</th><th>Name</th><th>Threshold</th><th>Method</th><th>Status</th><th>Evidence</th></tr></thead>
            <tbody>${rtmRows}</tbody>
        </table>
    </div>

    <div class="page-break">
        <h2>12. Hardware Demonstrator</h2>
        <p>Benchtop inert demonstrator architecture: STM32 + MPU-6050 IMU intended to exercise the telemetry pipeline, state-machine logic, and timing instrumentation. Physical integrated validation remains pending. No energetic components.</p>

        <h2>13. Power Budget</h2>
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%">
            <thead><tr style="background:#f5f5f5"><th>Subsystem</th><th>Nominal</th><th>Peak</th><th>Duty Cycle</th><th>Effective Avg</th></tr></thead>
            <tbody>${powerRows}
                <tr style="font-weight:bold;background:#f5f5f5">
                    <td>TOTAL</td>
                    <td>${totalNominal?.toFixed(0)} mW</td>
                    <td>${(totalPeak/1000)?.toFixed(2)} W</td>
                    <td>-</td>
                    <td>${(totalNominal/1000)?.toFixed(2)} W</td>
                </tr>
            </tbody>
        </table>
        <p style="font-size:0.8rem;color:#555"><em>Note: Power subsystem averages reflect nominal operational integration across a 60s reference ballistic flight; the thermal battery primary cell (28V) is sized for a 90s operational endurance margin (DESIGN ESTIMATE).</em></p>

        <h2>14. SWaP-C Summary</h2>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;width:60%">
            <tr><th>Parameter</th><th>Value</th><th>Basis</th></tr>
            <tr><td>Size</td><td>NATO 2-inch fuze well (57mm OD)</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Weight (BOM sum)</td><td>${(totalMass/1000)?.toFixed(2)} kg</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Power Nominal</td><td>${(totalNominal/1000)?.toFixed(2)} W</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Power Peak</td><td>${(totalPeak/1000)?.toFixed(2)} W</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>BOM Cost (Concept Military Est.)</td><td>$${totalCost?.toFixed(0)} USD (Benchtop PoC ~$45; Volume target &lt;$1,500)</td><td>DESIGN ESTIMATE (Unverified)</td></tr>
        </table>
    </div>

    <div class="page-break">
        <h2>15. Bill of Materials (${bomItems.length} items)</h2>
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:0.75rem">
            <thead><tr style="background:#f5f5f5"><th>ID</th><th>Category</th><th>Part</th><th>Supplier</th><th>Qty</th><th>Cost</th><th>Mass</th><th>Confidence</th></tr></thead>
            <tbody>${bomRows}
                <tr style="font-weight:bold;background:#f5f5f5"><td colspan="5">TOTAL</td><td>$${totalCost?.toFixed(0)}</td><td>${totalMass?.toFixed(0)}g</td><td>-</td></tr>
            </tbody>
        </table>

        <h2>16. Test Log (${testItems.length} records)</h2>
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:0.75rem">
            <thead><tr style="background:#f5f5f5"><th>ID</th><th>Date</th><th>Objective</th><th>Status</th><th>Result</th></tr></thead>
            <tbody>${testRows}</tbody>
        </table>
    </div>

    <div class="page-break">
        <h2>17. Limitations</h2>
        <ul>
            <li>3-DOF RK4 reduced-order point-mass model (not full 6-DOF rigid-body moments, nutation, or epicyclic swerve; 3D Coriolis and simplified Magnus drift are modeled).</li>
            <li>Canard bearing decoupling and aerodynamic lift slope are conceptual; no wind-tunnel validation has been performed.</li>
            <li>High-G hardening of COTS components is assumed conceptually and has not been physically tested.</li>
            <li>All cost, mass, and power values are preliminary DESIGN ESTIMATES only, not actual researched procurement quotes or measured fabricated prototype costs.</li>
        </ul>

        <h2>18. Future Work</h2>
        <ul>
            <li>Full 6-DOF non-linear rigid-body simulation with aerodynamic moment tables and pitch/yaw damping.</li>
            <li>Wind-tunnel testing of Canard Actuation Assembly aerodynamics and transonic stall margins.</li>
            <li>High-G shock testing: 18,450g setback at 1ms duration.</li>
            <li>Spin validation at 260 Hz using spin rig and bearing collar thermal characterization.</li>
            <li>Thermal validation per MIL-STD-810 Method 501/502 and physical live-fire demonstration.</li>
        </ul>

        <h2>19. Conclusion</h2>
        <p>The AEGIS-155 project serves as a digital engineering demonstrator and reduced-order simulation platform exploring the algorithmic feasibility of retrofitting unguided 155mm artillery shells. Through ${mcRuns}-round Monte Carlo analysis (seed ${mcSeed}), the simulated system estimates a CEP50 of ${mcCep50} vs. unguided ${unguidedCep50}. This remains an inert/software demonstration and is not physically validated.</p>
        <p>All results are clearly labelled (SIMULATED / DESIGN ESTIMATE / PENDING) to maintain engineering honesty before physical validation is performed.</p>
        <p style="text-align:center;margin-top:40px;color:#666;">-- END OF REPORT --</p>
        ${provenance}
    </div>`;

    reportContainer.innerHTML = html;

    const previewModal = document.getElementById("report-preview-modal");
    const previewBody = document.getElementById("report-preview-body");
    const btnPrintPdf = document.getElementById("btn-print-report-pdf");
    const btnCloseModal = document.getElementById("btn-close-report-modal");

    if (previewModal && previewBody) {
        previewBody.innerHTML = html;
        previewModal.classList.add("is-open");

        if (btnPrintPdf && !btnPrintPdf.dataset.bound) {
            btnPrintPdf.dataset.bound = "true";
            btnPrintPdf.addEventListener("click", () => window.print());
        }
        if (btnCloseModal && !btnCloseModal.dataset.bound) {
            btnCloseModal.dataset.bound = "true";
            btnCloseModal.addEventListener("click", () => {
                previewModal.classList.remove("is-open");
            });
        }
        if (!previewModal.dataset.boundBackdrop) {
            previewModal.dataset.boundBackdrop = "true";
            previewModal.addEventListener("click", (e) => {
                if (e.target === previewModal) {
                    previewModal.classList.remove("is-open");
                }
            });
        }
    } else {
        setTimeout(() => { window.print(); }, 200);
    }
}
