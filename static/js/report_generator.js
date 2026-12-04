/**
 * AEGIS-155: SIH Phase P3 Report Generator
 * Async, backend-driven: fetches all data from APIs before generating the report.
 * Distinguishes failed requests, empty datasets, and genuine zero values, and
 * binds run parameters strictly to the selected saved job snapshot.
 */

async function _fetchJSON(url) {
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    }
}

function _computeIsaDensity(altM, tempC) {
    if (!Number.isFinite(altM) || !Number.isFinite(tempC)) return null;
    const tK = Math.max(216.65, 288.15 - 0.0065 * altM);
    const pPa = 101325.0 * Math.pow(tK / 288.15, 5.2561);
    return pPa / (287.05 * (tempC + 273.15));
}

function _fmtNum(val, digits = 0, suffix = "") {
    return typeof val === "number" && Number.isFinite(val)
        ? `${val.toFixed(digits)}${suffix}`
        : "Unavailable";
}

export function buildReportHtml({
    latestJob = null,
    bomData = null,
    powerData = null,
    reqData = null,
    testData = null,
    versionData = null,
    valSummary = null,
    hwConfig = null,
    generatedAtIso = null
} = {}) {
    const genIso = generatedAtIso || new Date().toISOString();
    const today = new Date(genIso).toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" });

    const jobFetchOk = !!(latestJob && typeof latestJob === "object" && !latestJob.detail);
    const hasJob = !!(jobFetchOk && latestJob.status === "success" && latestJob.job_id);

    const mcCep50 = hasJob ? `${_fmtNum(latestJob.cep_guided_50, 1, " m")} (Simulated)` : (latestJob ? "Not simulated" : "Unavailable (Job fetch failed)");
    const mcCep90 = hasJob ? _fmtNum(latestJob.cep_guided_90, 1, " m") : "-";
    const unguidedCep50 = hasJob ? _fmtNum(latestJob.cep_unguided_50, 1, " m") : "-";
    const unguidedCep90 = hasJob ? _fmtNum(latestJob.cep_unguided_90, 1, " m") : "-";
    const mcRuns = hasJob && latestJob.runs != null ? latestJob.runs : "Unavailable";
    const mcSeed = hasJob && latestJob.random_seed != null ? latestJob.random_seed : "Unavailable";
    const mcHash = hasJob && latestJob.result_hash ? String(latestJob.result_hash).slice(0, 16) : "Unavailable";
    const mcJobId = hasJob ? latestJob.job_id : "Unavailable";
    const physicsVer = hasJob && latestJob.physics_version ? latestJob.physics_version : "Unavailable";
    const mcTimestamp = hasJob && latestJob.completed_at
        ? new Date(latestJob.completed_at).toLocaleString("en-IN")
        : "Unavailable";

    // Saved job snapshot strictly (never mix live browser sliders into a saved job record)
    const simParams = hasJob ? (latestJob.configuration_snapshot?.simulation_parameters || null) : null;
    const savedEnvType = simParams?.environment_type ?? null;
    const savedBattAlt = typeof simParams?.battery_altitude_m === "number" ? simParams.battery_altitude_m : null;
    const savedTempC = typeof simParams?.ambient_temp_c === "number" ? simParams.ambient_temp_c : null;
    const savedCanopyM = typeof simParams?.canopy_height_m === "number" ? simParams.canopy_height_m : null;
    const savedElevDeg = typeof simParams?.launch_elevation_deg === "number" ? simParams.launch_elevation_deg : null;
    const savedDistM = typeof simParams?.target_distance === "number" ? simParams.target_distance : null;
    const savedSurfaceRho = _computeIsaDensity(savedBattAlt, savedTempC);

    const snapBlockHtml = !hasJob
        ? `<li>Saved Job Environment: <strong>Unavailable</strong> (${latestJob === null ? "job API fetch failed" : "no saved job selected"}).</li>`
        : `
            <li>Saved Job Snapshot ID: <strong>${mcJobId}</strong> (Config Hash: ${(latestJob.config_hash || "Unavailable").slice(0, 16)}). Parameters below come solely from this saved snapshot, independent of current UI slider positions.</li>
            <li>Target Distance / Launch Elevation: <strong>${savedDistM !== null ? `${savedDistM.toFixed(0)} m` : "Unavailable in legacy snapshot"}</strong> / <strong>${savedElevDeg !== null ? `${savedElevDeg.toFixed(1)} deg` : "Unavailable in legacy snapshot"}</strong>.</li>
            <li>Atmosphere: Battery Altitude MSL <strong>${savedBattAlt !== null ? `${savedBattAlt.toFixed(0)} m` : "Unavailable in legacy snapshot"}</strong>, Ambient Temperature <strong>${savedTempC !== null ? `${savedTempC.toFixed(0)} C` : "Unavailable in legacy snapshot"}</strong>, Computed ISA Density <strong>${savedSurfaceRho !== null ? `${savedSurfaceRho.toFixed(3)} kg/m3` : "Unavailable in legacy snapshot"}</strong>.</li>
            <li>Terrain Profile: <strong>${savedEnvType || "Unavailable in legacy snapshot"}</strong> (Forest Canopy Height: <strong>${savedCanopyM !== null ? `${savedCanopyM.toFixed(0)} m` : "Unavailable in legacy snapshot"}</strong>).</li>
        `;

    // Hardware config strictly
    const hwOk = !!(hwConfig && typeof hwConfig === "object" && !hwConfig.detail);
    const hwMaxDeflText = hwOk && typeof hwConfig.actuator_max_deflection_deg === "number" ? `+/-${hwConfig.actuator_max_deflection_deg} deg` : "Unavailable (config fetch failed)";
    const hwMaxSlewText = hwOk && typeof hwConfig.actuator_max_slew_rate_deg_s === "number" ? `${hwConfig.actuator_max_slew_rate_deg_s} deg/s` : "Unavailable";
    const hwNavGainText = hwOk && typeof hwConfig.nav_gain === "number" ? `${hwConfig.nav_gain}` : "Unavailable";

    // Version manifest
    const versionOk = !!(versionData && versionData.status === "success" && versionData.data);
    const sysVer = versionOk ? versionData.data : null;
    const backendVerText = sysVer?.backend_version || "Unavailable";
    const coverPhysicsVer = sysVer?.physics_version || physicsVer;

    // BOM strictly distinguishing failed fetch vs empty dataset vs zero total
    const bomOk = !!(bomData && bomData.status === "success" && Array.isArray(bomData.data));
    const bomItems = bomOk ? bomData.data : [];
    const totalCost = bomOk ? bomItems.reduce((s, b) => s + ((Number(b.unit_cost) || 0) * (Number(b.quantity) || 0)), 0) : null;
    const totalMass = bomOk ? bomItems.reduce((s, b) => s + ((Number(b.mass_g) || 0) * (Number(b.quantity) || 0)), 0) : null;
    const bomCostDisplay = !bomOk ? "UNAVAILABLE (BOM fetch failed)" : `$${totalCost.toFixed(0)} USD${bomItems.length === 0 ? " (0 items returned)" : ""}`;
    const bomMassDisplay = !bomOk ? "UNAVAILABLE (BOM fetch failed)" : `${(totalMass / 1000).toFixed(2)} kg`;
    const bomSummaryRowCost = !bomOk ? "UNAVAILABLE" : `$${totalCost.toFixed(0)}`;
    const bomSummaryRowMass = !bomOk ? "UNAVAILABLE" : `${totalMass.toFixed(0)}g`;
    const bomRows = !bomOk
        ? `<tr><td colspan="8" style="color:#b91c1c;font-weight:bold;">BOM data unavailable: /api/bom request failed.</td></tr>`
        : bomItems.length === 0
            ? `<tr><td colspan="8" style="color:#666;">Valid empty BOM response (0 items).</td></tr>`
            : bomItems.map(b => `<tr>
                <td>${b.component_id}</td><td>${b.category}</td><td>${b.representative_part}</td>
                <td>${b.supplier || "-"}</td><td style="text-align:center">${b.quantity}</td>
                <td style="text-align:right">$${(Number(b.unit_cost) || 0).toFixed(0)}</td>
                <td style="text-align:right">${Number(b.mass_g) || 0}g</td>
                <td style="text-align:center">${b.confidence}</td>
            </tr>`).join("");

    // Power strictly distinguishing failed fetch vs empty dataset vs zero total
    const powerOk = !!(powerData && powerData.status === "success" && Array.isArray(powerData.data));
    const powerItems = powerOk ? powerData.data : [];
    const totalNominal = powerOk ? powerItems.reduce((s, p) => s + ((Number(p.nominal_power_mw) || 0) * ((Number(p.duty_cycle_pct) || 0) / 100)), 0) : null;
    const totalPeak = powerOk ? powerItems.reduce((s, p) => s + (Number(p.peak_power_mw) || 0), 0) : null;
    const powerNominalMwText = !powerOk ? "UNAVAILABLE" : `${totalNominal.toFixed(0)} mW`;
    const powerNominalWText = !powerOk ? "UNAVAILABLE (Power fetch failed)" : `${(totalNominal / 1000).toFixed(2)} W`;
    const powerPeakWText = !powerOk ? "UNAVAILABLE (Power fetch failed)" : `${(totalPeak / 1000).toFixed(2)} W`;
    const powerRows = !powerOk
        ? `<tr><td colspan="5" style="color:#b91c1c;font-weight:bold;">Power budget unavailable: /api/power request failed.</td></tr>`
        : powerItems.length === 0
            ? `<tr><td colspan="5" style="color:#666;">Valid empty Power response (0 subsystems).</td></tr>`
            : powerItems.map(p => `<tr>
                <td>${p.name}</td>
                <td style="text-align:right">${(Number(p.nominal_power_mw) || 0).toFixed(0)} mW</td>
                <td style="text-align:right">${(Number(p.peak_power_mw) || 0).toFixed(0)} mW</td>
                <td style="text-align:right">${Number(p.duty_cycle_pct) || 0}%</td>
                <td style="text-align:right">${(((Number(p.nominal_power_mw) || 0) * (Number(p.duty_cycle_pct) || 0)) / 100).toFixed(0)} mW</td>
            </tr>`).join("");

    // Requirements & Validation summary strictly
    const reqOk = !!(reqData && reqData.status === "success" && Array.isArray(reqData.data));
    const reqItems = reqOk ? reqData.data : [];
    const rtmRows = !reqOk
        ? `<tr><td colspan="6" style="color:#b91c1c;font-weight:bold;">Requirements unavailable: /api/requirements request failed.</td></tr>`
        : reqItems.map(r => `<tr>
            <td style="white-space:nowrap">${r.id}</td><td>${r.name}</td>
            <td>${r.threshold || "-"}</td>
            <td style="text-align:center">${r.verification_method || "-"}</td>
            <td style="text-align:center"><strong>${r.status}</strong></td>
            <td>${r.evidence?.map(e => `${e.reference_id} (${e.status})`).join(", ") || "-"}</td>
        </tr>`).join("");

    const valOk = !!(valSummary && valSummary.status === "success" && valSummary.data);
    const valData = valOk ? valSummary.data : null;
    const statusCounts = valData?.status_counts || {};
    const totalReqs = valData?.total_requirements ?? reqItems.length;
    const validatedReqCount = valData ? (valData.validated_requirements_count ?? ((statusCounts["VALIDATED"] || 0) + (statusCounts["PASSED"] || 0))) : null;
    const linkedReqsCount = valData ? (valData.reqs_with_evidence_link ?? valData.reqs_with_evidence ?? 0) : null;
    const validatedEvidenceCount = valData?.validated_evidence_count ?? null;
    const totalEvidenceRecords = valData?.total_evidence_records ?? null;

    const validationSummaryHtml = !valOk
        ? `<p style="color:#b91c1c;"><strong>Validation summary unavailable:</strong> /api/validation/summary request failed.</p>`
        : `<p>Current status: Software-in-the-Loop (SIL) <strong>[SIMULATED]</strong>. Breakdown across ${totalReqs} requirements:
            <strong>${statusCounts["SIMULATED"] || 0} / ${totalReqs} SIMULATED</strong>,
            <strong>${statusCounts["DESIGN ESTIMATE"] || 0} / ${totalReqs} DESIGN ESTIMATE</strong>,
            <strong>${statusCounts["PENDING"] || 0} / ${totalReqs} PENDING</strong>,
            <strong>${validatedReqCount} / ${totalReqs} PHYSICALLY VALIDATED</strong>.
            Evidence-link completeness: <strong>${linkedReqsCount} / ${totalReqs} requirements linked</strong>
            (${validatedEvidenceCount !== null && totalEvidenceRecords !== null ? `${validatedEvidenceCount} / ${totalEvidenceRecords} evidence records validated` : "0 evidence records physically validated"}).
            High-G setback (18,450g), spin rig (260 Hz), wind tunnel, and live fire remain future milestones.</p>`;

    // Test runs strictly separating executed vs awaiting execution / pending
    const testOk = !!(testData && testData.status === "success" && Array.isArray(testData.data));
    const testItems = testOk ? testData.data : [];
    const executedTestCount = testOk
        ? testItems.filter(t => t.observed !== "AWAITING_EXECUTION" && t.observed !== "PENDING" && t.status !== "PENDING").length
        : 0;
    const plannedTestCount = testOk ? (testItems.length - executedTestCount) : 0;
    const testRows = !testOk
        ? `<tr><td colspan="5" style="color:#b91c1c;font-weight:bold;">Test log unavailable: /api/test-runs request failed.</td></tr>`
        : testItems.map(t => `<tr>
            <td style="white-space:nowrap">${t.id}</td><td>${t.date}</td>
            <td>${t.objective}</td>
            <td style="text-align:center">${t.status}</td>
            <td>${t.observed || "-"}</td>
        </tr>`).join("");

    const provenance = `<div style="border-top:1px solid #ccc;margin-top:20px;padding-top:10px;font-size:0.7rem;color:#888;font-family:monospace;">
        <strong>DATA PROVENANCE</strong> | Generated: ${genIso} | Physics: ${physicsVer} | Backend: ${backendVerText} | MC Seed: ${mcSeed} | Hash: ${mcHash} | Job: ${mcJobId}<br>
        All simulation results are Software-in-the-Loop (SIL). Physical validation pending.
    </div>`;

    const disclaimerCostText = !bomOk ? "UNAVAILABLE (BOM fetch failed)" : `$${totalCost.toFixed(0)} USD`;

    return `
    <div class="report-cover page-break">
        <h1>AEGIS-155 PGK</h1>
        <h3>Precision Guidance Kit and Multi-Mode Electronic Fuze for 155mm Artillery</h3>
        <p style="margin-top:50px"><strong>Smart India Hackathon 2026</strong></p>
        <p>Problem Statement ID: #26098</p><p>Date: ${today}</p>
        <p style="font-size:0.8rem;color:#888">Physics: ${coverPhysicsVer} | Backend: ${backendVerText}</p>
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
            <li><strong>CAA:</strong> 4 independent servo-actuated canard fins on a bearing-decoupled nose collar, ${hwMaxDeflText} deflection, ${hwMaxSlewText} slew rate.</li>
            <li><strong>FMCW Radar:</strong> 24 GHz-class FMCW (BGT24M representative part) for Height-of-Burst proximity sensing.</li>
            <li><strong>ESAD:</strong> Dual-environment setback (>10,000g) + spin (>150 Hz) + safe-separation (>1.5s) interlocks enforcing safe dud impact if unarmed.</li>
            <li><strong>Multi-Mode Fuze:</strong> Proximity (HoB), Point Detonation (Impact), Delay (Penetration), and Time (Pre-programmed Flight Countdown).</li>
            <li><strong>Power:</strong> Setback-activated thermal reserve battery (~90s flight design target; physical battery qualification pending).</li>
        </ul>

        <div style="border:1px solid #d97706;background:#fffbeb;padding:10px;margin:12px 0;font-size:0.85rem;">
            <strong>ENGINEERING HONESTY &amp; ESTIMATION DISCLAIMER:</strong> All trajectory and CEP numbers below are <strong>Software-in-the-Loop (SIL) simulation outputs</strong> computed from the 3-DOF RK4 physics model. Concept military BOM sum (${disclaimerCostText}; benchtop PoC target ~$45 USD; volume target &lt;$1,500 USD), masses, and power figures are <strong>preliminary design estimates</strong>, not vendor-quoted or physically procured prototype costs. Physical high-G shock, spin-rig, wind-tunnel, and live-fire validation remain pending.
        </div>

        <h2>4. Navigation</h2>
        <p>Coupled EKF state estimator (X, Y, Z position + velocity) propagating IMU kinematics from launch (t=0) with barometric altitude constraint and GNSS measurement updates. Under GNSS denial, EKF isolates GNSS updates and falls back to baro-constrained INS dead-reckoning.</p>

        <h2>5. Control</h2>
        <p>True Proportional Navigation (TPN, gain N=${hwNavGainText}) with closed-form gravity bias compensation. Commanded lateral accelerations map through dynamic pressure (q), fin area (0.0095 m^2), and lift slope (3.8/rad) into velocity-normal pitch/yaw canard deflections clamped to ${hwMaxDeflText} and slew-rate limited to ${hwMaxSlewText}.</p>
    </div>

    <div class="page-break">
        <h2>6. Simulation Assumptions &amp; Saved Job Configuration</h2>
        <ul>
            ${snapBlockHtml}
            <li>Projectile: 155mm M795 equivalent (43.5 kg, per SIMULATION_CONFIG).</li>
            <li>Integration: 4th-Order Runge-Kutta (RK4) kinematics (0.04s single-shot / 0.10s Monte Carlo) with Mach-dependent cubic Hermite transonic drag and real ridge collision / canopy proximity sensing.</li>
            <li>Coriolis &amp; Magnus: 3D Earth-rotation Coriolis cross-product plus simplified spin-proportional Magnus cross-drift. Wind Shear: 3-layer linear interpolation.</li>
            <li>ESAD &amp; Fuze Safety: Dual physical criteria (setback &gt;10,000g and spin &gt;150 Hz and t &gt;1.5s); unarmed rounds terminate as SAFE IMPACT (UNARMED DUD) without detonation.</li>
        </ul>

        <h2>7. Simulation Results</h2>
        <p>The 3-DOF RK4 reduced-order simulation demonstrates from fundamental flight dynamics that unguided 155mm rounds drift hundreds of meters under wind and Coriolis forces, while TPN canard steering reduces dispersion in SIL. These findings are bounded by the mathematical model and do not constitute physical validation.</p>

        <h2>8. Monte Carlo Analysis</h2>
        <p>${mcRuns}-round Monte Carlo run (snapshot below comes directly from saved job <code>${mcJobId}</code>):</p>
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
        ${validationSummaryHtml}
    </div>

    <div class="page-break">
        <h2>11. Requirements Traceability Matrix (${reqOk ? reqItems.length : "Unavailable"} requirements)</h2>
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
                    <td>${powerNominalMwText}</td>
                    <td>${powerPeakWText}</td>
                    <td>-</td>
                    <td>${powerNominalWText}</td>
                </tr>
            </tbody>
        </table>
        <p style="font-size:0.8rem;color:#555"><em>Note: Power subsystem averages reflect nominal operational integration across a 60s reference ballistic flight; the thermal battery primary cell (28V) is sized for a 90s operational endurance margin (DESIGN ESTIMATE).</em></p>

        <h2>14. SWaP-C Summary</h2>
        <table border="1" cellpadding="5" cellspacing="0" style="border-collapse:collapse;width:60%">
            <tr><th>Parameter</th><th>Value</th><th>Basis</th></tr>
            <tr><td>Size</td><td>NATO 2-inch fuze well (57mm OD)</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Weight (BOM sum)</td><td>${bomMassDisplay}</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Power Nominal</td><td>${powerNominalWText}</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>Power Peak</td><td>${powerPeakWText}</td><td>DESIGN ESTIMATE</td></tr>
            <tr><td>BOM Cost (Concept Military Est.)</td><td>${bomCostDisplay} (Benchtop PoC ~$45; Volume target &lt;$1,500)</td><td>DESIGN ESTIMATE (Unverified)</td></tr>
        </table>
    </div>

    <div class="page-break">
        <h2>15. Bill of Materials (${bomOk ? bomItems.length : "Unavailable"} items)</h2>
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:0.75rem">
            <thead><tr style="background:#f5f5f5"><th>ID</th><th>Category</th><th>Part</th><th>Supplier</th><th>Qty</th><th>Cost</th><th>Mass</th><th>Confidence</th></tr></thead>
            <tbody>${bomRows}
                <tr style="font-weight:bold;background:#f5f5f5"><td colspan="5">TOTAL</td><td>${bomSummaryRowCost}</td><td>${bomSummaryRowMass}</td><td>-</td></tr>
            </tbody>
        </table>

        <h2>16. Test Log (${testOk ? `${testItems.length} records: ${executedTestCount} executed, ${plannedTestCount} planned / awaiting execution` : "Unavailable"})</h2>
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
}

export async function generateAndPrintReport(options = {}) {
    const fetchFn = options.fetchJSON || _fetchJSON;
    const reportContainer = document.getElementById("report-container");
    if (!reportContainer) {
        console.error("Report container not found in DOM.");
        return;
    }

    reportContainer.innerHTML = `<div style="text-align:center;padding:3rem;color:#8899aa;font-family:monospace;">
        Fetching live data from database...
    </div>`;

    const jobUrl = options.jobId ? `/api/jobs/${encodeURIComponent(options.jobId)}` : "/api/jobs/latest";
    const [latestJob, bomData, powerData, reqData, testData, versionData, valSummary, hwConfig] = await Promise.all([
        fetchFn(jobUrl),
        fetchFn("/api/bom"),
        fetchFn("/api/power"),
        fetchFn("/api/requirements"),
        fetchFn("/api/test-runs"),
        fetchFn("/api/version"),
        fetchFn("/api/validation/summary"),
        fetchFn("/api/config/hardware"),
    ]);

    const html = buildReportHtml({
        latestJob,
        bomData,
        powerData,
        reqData,
        testData,
        versionData,
        valSummary,
        hwConfig,
    });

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
