/**
 * AEGIS-155: SIH Phase 24 Model Credibility
 * Renders the dedicated Model Credibility cards to explicitly state
 * validation boundaries for judges.
 */

const CREDIBILITY_MODELS = [
    {
        id: 'flight-dynamics',
        modelName: 'Flight Dynamics Engine (3-DOF RK4 Reduced-Order)',
        purpose: 'Simulate the ballistic trajectory of a 155mm M795 equivalent shell from launch to impact across configurable terrain elevation and site atmospheric profiles.',
        inputs: 'Launch Elevation, Muzzle Velocity, Wind Shear (3 bands), Battery Altitude MSL, Ambient Temp, Latitude/Azimuth (Coriolis), Terrain Profile h(x,z).',
        outputs: 'Time-series telemetry: Position (X, Y, Z), AGL, Air Density (rho), Mach Drag, Velocity vectors, Spin Rate (estimated).',
        assumptions: 'Point-mass 3-DOF 4th-Order Runge-Kutta (RK4) trajectory with site-adjusted ISA density, 3D Coriolis, and simplified Magnus cross-drift. Rigid-body 6-DOF nutation/precession is excluded.',
        status: 'Software-in-the-Loop',
        statusClass: 'cred-status-sil',
        limitations: 'Does not model full 6-DOF aerodynamic moment tensors, base-bleed mass loss, or live wind-tunnel aero tables.',
        evidence: 'See Flight Simulator tab (Unguided vs PGK Guided Dual Fire).'
    },
    {
        id: 'navigation-filter',
        modelName: 'Navigation Filter (Coupled GNSS/Baro/INS EKF)',
        purpose: 'Estimate projectile position and velocity continuously from launch (t=0) by fusing GNSS updates, IMU kinematics, and barometric altitude constraints.',
        inputs: 'Simulated GNSS fixes (NORMAL/DEGRADED/DENIED noise), IMU dead-reckoning drift (0.05 m/s random walk), Barometric altitude noise (0.5 m).',
        outputs: 'Estimated Position (ekfState X/Y/Z), Estimated Velocity, Filter Covariance, GNSS Lock State.',
        assumptions: 'Gaussian and Irwin-Hall noise models with random-walk INS velocity drift bounded by barometric altitude.',
        status: 'Software-in-the-Loop',
        statusClass: 'cred-status-sil',
        limitations: 'Post-18,450g setback MEMS accelerometer bias hysteresis and active GNSS spoofing attacks are not hardware-calibrated.',
        evidence: 'See Simulator Navigation Mode (NORMAL / DEGRADED / DENIED) & Telemetry Dashboard.'
    },
    {
        id: 'canard-actuation',
        modelName: 'Canard Aerodynamic Steering (TPN + Slew Limiter)',
        purpose: 'Convert True Proportional Navigation (N=4) lateral acceleration commands with gravity compensation into velocity-normal aerodynamic lift forces.',
        inputs: 'EKF Line-of-Sight pitch/yaw rates, Closing Velocity (Vc), Local Dynamic Pressure (q), Canard Area (0.0095 m^2), Lift Slope (3.8/rad).',
        outputs: 'Deflection angles (+/-15 deg saturation, 60 deg/s slew-rate limit), Applied velocity-normal pitch/yaw acceleration.',
        assumptions: 'Slew-rate limited deflection up to +/-15 deg; linear lift slope against dynamic pressure q without induced steering drag or stall blanking.',
        status: 'Mathematical Model',
        statusClass: 'cred-status-math',
        limitations: 'Wind-tunnel validation of the specific canard foil shape and transonic stall margins remain pending.',
        evidence: 'See Simulator (PGK Active trajectory deflection & canard telemetry).'
    },
    {
        id: 'esad-fuze',
        modelName: 'ESAD & Multi-Mode Fuze State Machine',
        purpose: 'Enforce dual-environment mechanical/electronic safety until muzzle separation and execute PROXIMITY / IMPACT / DELAY / TIME events.',
        inputs: 'Setback acceleration (>10,000g), Spin rate (>150 Hz / 9,000 RPM), Safe separation timer (>1.5s), Terrain + Canopy Height of Burst.',
        outputs: 'Arming State (SAFE -> SETBACK_DETECTED -> SPIN_DETECTED -> ARMED) or SAFE IMPACT (UNARMED DUD) lock.',
        assumptions: 'Deterministic state transitions evaluated sequentially per physics step without RTOS jitter or pyro-bridge latency failures.',
        status: 'Software-in-the-Loop (State Machine)',
        statusClass: 'cred-status-sil',
        limitations: 'Verified through unit tests and SIL fault scenarios (LOW_SPIN, LOW_SETBACK); no live energetic pyro or physical air-gun hardware integration.',
        evidence: 'See Electronic Fuze Console & ESAD Verification selector.'
    },
    {
        id: 'monte-carlo',
        modelName: 'Monte Carlo Statistical Framework',
        purpose: 'Statistically quantify the Circular Error Probable (CEP) by running thousands of dispersed simulations.',
        inputs: 'Standard deviations for Muzzle Velocity, Elevation Angle, Wind, and GNSS accuracy.',
        outputs: 'Scatter plot of impact points, CEP50, CEP90.',
        assumptions: 'Error sources are normally distributed and independent.',
        status: 'Software-in-the-Loop',
        statusClass: 'cred-status-sil',
        limitations: 'Only samples the modeled parameter space; unknown unknowns in live fire are not captured.',
        evidence: 'See Monte Carlo CEP tab.'
    },
    {
        id: 'hardware-swapc',
        modelName: 'Hardware SWaP-C & Survivability',
        purpose: 'Determine the Size, Weight, Power, and Cost feasibility of retrofitting standard 155mm shells.',
        inputs: 'COTS component datasheets, volume constraints of the NATO 2-inch fuze well.',
        outputs: 'Power Budget, Mass Estimate, Preliminary BOM Cost.',
        assumptions: 'Standard commercial electronic components can survive 18,450g setback forces via epoxy potting (based on industry literature).',
        status: 'Not Validated',
        statusClass: 'cred-status-none',
        limitations: 'No air-gun setback shock testing or spin testing (>200Hz) has been physically performed on the assembled prototype.',
        evidence: 'See BOM & SWaP-C tab.'
    }
];

export function renderCredibilityCards() {
    const grid = document.getElementById('credibility-grid');
    if (!grid) return;

    let html = '';

    CREDIBILITY_MODELS.forEach(model => {
        html += `
            <div class="cred-card">
                <div class="cred-card-header">
                    <div class="cred-card-title">${model.modelName}</div>
                    <div class="cred-status-badge ${model.statusClass}">${model.status}</div>
                </div>
                <div class="cred-card-body">
                    <div class="cred-row">
                        <div class="cred-label">Purpose</div>
                        <div class="cred-value highlight">${model.purpose}</div>
                    </div>
                    <div class="cred-row">
                        <div class="cred-label">Inputs</div>
                        <div class="cred-value">${model.inputs}</div>
                    </div>
                    <div class="cred-row">
                        <div class="cred-label">Outputs</div>
                        <div class="cred-value">${model.outputs}</div>
                    </div>
                    <div class="cred-row">
                        <div class="cred-label">Assumptions</div>
                        <div class="cred-value">${model.assumptions}</div>
                    </div>
                    <div class="cred-row">
                        <div class="cred-label">Limitations</div>
                        <div class="cred-value" style="color: #ef4444;">${model.limitations}</div>
                    </div>
                    <div class="cred-row">
                        <div class="cred-label">Evidence</div>
                        <div class="cred-value" style="color: #3b82f6;">${model.evidence}</div>
                    </div>
                </div>
            </div>
        `;
    });

    grid.innerHTML = html;
}
