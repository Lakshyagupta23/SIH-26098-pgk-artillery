/**
 * Aegis-155 Ballistics & Canard Actuation Config Container
 * SIH Problem Statement ID: 26098
 * 
 * NOTE: This file now acts purely as a configuration/state container for the UI.
 * SOURCE OF TRUTH: All actual computational physics, aerodynamics, Monte Carlo 
 * logic, and EKF filtering have been moved to `physics.py` on the backend.
 * Do not add mathematical logic here to avoid UI/Backend drift.
 */

export const ENVIRONMENT_PRESETS = {
    PLAIN: {
        batteryAltitudeM: 0.0,
        ambientTempC: 15.0,
        canopyHeightM: 0.0,
        windSpeedX: 5.0,
        windSpeedZ: 3.0,
        latitudeDeg: 21.5,
        label: 'PLAIN (FLAT REF)',
        description: 'Sea-level flat plains reference (0 m MSL, 15 C, rho0 = 1.225 kg/m3)'
    },
    DESERT: {
        batteryAltitudeM: 220.0,
        ambientTempC: 45.0,
        canopyHeightM: 0.0,
        windSpeedX: 8.0,
        windSpeedZ: 6.0,
        latitudeDeg: 26.9,
        label: 'DESERT (ARID DUNES)',
        description: 'Hot desert dunes (220 m MSL, 45 C, thinner air, Pokhran sector)'
    },
    MOUNTAIN: {
        batteryAltitudeM: 3500.0,
        ambientTempC: -5.0,
        canopyHeightM: 0.0,
        windSpeedX: 12.0,
        windSpeedZ: 9.0,
        latitudeDeg: 34.2,
        label: 'MOUNTAIN (HIGH ALT)',
        description: 'High-altitude ridges (3500 m MSL, -5 C, thin air & ridge occlusion)'
    },
    FOREST: {
        batteryAltitudeM: 450.0,
        ambientTempC: 22.0,
        canopyHeightM: 22.0,
        windSpeedX: 4.0,
        windSpeedZ: 3.0,
        latitudeDeg: 27.5,
        label: 'FOREST (CANOPY 22M)',
        description: 'Woodland hills with 22 m canopy clutter for radar proximity fuzes'
    },
    BORDER: {
        batteryAltitudeM: 2800.0,
        ambientTempC: 2.0,
        canopyHeightM: 0.0,
        windSpeedX: 14.0,
        windSpeedZ: 10.0,
        latitudeDeg: 34.0,
        label: 'BORDER (EW RIDGE)',
        description: 'Contested border ridge (2800 m MSL, wind shear & EW degradation)'
    }
};

export function computeTerrainHeight(x, z = 0.0, environmentType = 'PLAIN') {
    const env = (environmentType || 'PLAIN').toUpperCase();
    if (env === 'PLAIN' || x <= 0) return 0.0;

    const smoothstep = (edge0, edge1, val) => {
        const t = Math.max(0, Math.min(1, (val - edge0) / (edge1 - edge0)));
        return t * t * (3 - 2 * t);
    };

    const u = Math.max(0, x);
    const blend = smoothstep(0, 1200, u);

    if (env === 'DESERT') {
        return blend * (
            35.0 * Math.sin(u / 1800.0) * Math.cos(z / 1600.0)
            + 18.0 * Math.sin(u / 650.0 + 0.5)
        );
    }
    if (env === 'MOUNTAIN') {
        const rise = 650.0 * Math.min(1.0, u / 18000.0);
        const ridge1 = 1850.0
            * Math.exp(-((u - 10500.0) ** 2) / (2.0 * (2300.0 ** 2)))
            * (0.65 + 0.35 * Math.cos(z / 2500.0));
        const ridge2 = 420.0 * Math.sin(u / 2100.0) * Math.cos(z / 2400.0) * smoothstep(0, 2000, u);
        return blend * (rise + ridge1 + ridge2);
    }
    if (env === 'FOREST') {
        return blend * (
            90.0 * Math.sin(u / 2400.0) * Math.cos(z / 2200.0)
            + 40.0 * Math.cos(u / 900.0 + z / 1100.0)
        );
    }
    if (env === 'BORDER') {
        const borderSlope = 500.0 * Math.min(1.0, u / 20000.0);
        const ridgeMid = 1650.0
            * Math.exp(-((u - 11000.0) ** 2) / (2.0 * (2400.0 ** 2)))
            * (0.70 + 0.30 * Math.sin(z / 2000.0));
        const crags = 260.0 * Math.sin(u / 1400.0) * Math.cos(z / 1700.0);
        return blend * (borderSlope + ridgeMid + crags);
    }
    return 0.0;
}

class BallisticsEngine {
    constructor() {
        // Physical Constants (for reference)
        this.g0 = 9.80665;             // m/s^2 standard gravity
        this.rho0 = 1.225;             // kg/m^3 sea level air density
        this.R_air = 287.05;           // J/(kg*K) specific gas constant
        this.gamma = 1.4;              // adiabatic index

        // 155mm Shell Parameters (Standard ATAGS / Dhanush / NATO M107 standard)
        this.caliber = 0.155;          // meters (155 mm)
        this.area = Math.PI * Math.pow(this.caliber / 2, 2); // 0.01887 m^2 reference area
        this.mass = 43.5;              // kg
        this.muzzleVelocity = 827;     // m/s (Charge 8 Super / 52 cal)
        this.standardCd = 0.22;        // baseline supersonic drag coefficient

        // Default Environment & Coriolis Settings
        this.windSpeedX = 5.0;         // m/s constant headwind
        this.windSpeedZ = 3.0;         // m/s constant crosswind
        this.isWindShearEnabled = false;
        
        // Coriolis parameters
        this.latitudeDeg = 21.5;       // Latitude (degrees, typical Pokhran Field Firing Range)
        this.firingAzimuthDeg = 45.0;  // Firing azimuth direction relative to True North (degrees)
        this.omegaEarth = 7.292115e-5; // rad/s Earth rotation rate
        
        // Wind Shear layers (Low: 0-4km, Med: 4-8km, High: 8km+)
        this.windLowX = 3.0;
        this.windLowZ = 2.0;
        this.windMedX = 8.0;
        this.windMedZ = 5.0;
        this.windHighX = 15.0;
        this.windHighZ = 10.0;

        this.targetDistance = 24000;   // meters (24 km)
        this.environmentType = 'PLAIN';
        this.batteryAltitudeM = 0.0;
        this.ambientTempC = 15.0;
        this.canopyHeightM = 0.0;
        this.gravityOverride = null;
        this.targetAltitude = 0;       // meters relative to battery
        this.launchElevationDeg = 48.5;// degrees angle of fire

        // PGK Settings
        this.isPGKEnabled = true;
        this.isGNSSJammed = false;
        this.canardMaxDeflection = 15; // degrees max deflection
        this.navGain = 4.0;            // Proportional Navigation Constant N'
        
        // Fuze Settings
        this.fuzeMode = 'PROXIMITY';   // 'POINT_DETONATION', 'DELAY', 'PROXIMITY', 'TIME'
        this.proximityHeight = 12.0;   // meters Height of Burst (HoB)
        this.fuzeDelayMs = 25;         // ms delay after impact for bunkered targets
        this.programmedFlightTime = 60.0; // seconds for TIME mode

        // Flight Telemetry State
        this.state = null;
        this.history = [];
        this.monteCarloResults = null;
    }

    getTerrainHeight(x, z = 0.0) {
        return computeTerrainHeight(x, z, this.environmentType);
    }

    getSurfaceAirDensity() {
        const batAlt = Math.max(0, this.batteryAltitudeM || 0);
        const tIsaBat = Math.max(216.65, 288.15 - 0.0065 * batAlt);
        const pSurf = 101325.0 * Math.pow(tIsaBat / 288.15, 5.2561);
        const tSurfK = Math.max(216.65, (this.ambientTempC ?? 15.0) + 273.15);
        return pSurf / (this.R_air * tSurfK);
    }

    getSurfaceGravity() {
        const R_earth = 6371000.0;
        const batAlt = Math.max(0, this.batteryAltitudeM || 0);
        const altScale = Math.pow(R_earth / (R_earth + batAlt), 2);
        if (this.gravityOverride !== null && this.gravityOverride !== undefined && Number.isFinite(this.gravityOverride)) {
            return this.gravityOverride * altScale;
        }
        const latRad = ((this.latitudeDeg ?? 21.5) * Math.PI) / 180;
        const sLat = Math.sin(latRad);
        const s2Lat = Math.sin(2 * latRad);
        const gSurf = 9.780327 * (1 + 0.0053024 * sLat * sLat - 0.0000058 * s2Lat * s2Lat);
        return gSurf * altScale;
    }

    // Initialize single shot flight state (UI reset only)
    initFlight(customAngle = null, customWindX = null, customWindZ = null, customPgk = null) {
        this.targetAltitude = this.getTerrainHeight(this.targetDistance, 0);
        const startGroundY = this.getTerrainHeight(0, 0);
        const angle = customAngle !== null ? customAngle : this.launchElevationDeg;
        const elevationRad = (angle * Math.PI) / 180;
        
        // Assume muzzle velocity is standard for UI initial state (recalculated correctly on backend)
        const v0 = 827;

        const windX = customWindX !== null ? customWindX : this.windSpeedX;
        const windZ = customWindZ !== null ? customWindZ : this.windSpeedZ;
        const pgkOn = customPgk !== null ? customPgk : this.isPGKEnabled;

        this.state = {
            time: 0,
            x: 0,                           
            y: startGroundY + 5.0,                         
            z: 0,                           
            vx: v0 * Math.cos(elevationRad),
            vy: v0 * Math.sin(elevationRad),
            vz: 0,                          
            speed: v0,                      
            pitch: angle,                   
            yaw: 0,                         
            spinRateHz: 260,                
            canardPitchDeg: 0,
            canardYawDeg: 0,
            canardRollDeg: 0,
            gForceAxial: 18450,             
            gnssLock: true,
            ekfStateX: 0, 
            ekfStateZ: 0,
            ekfCov: 10.0,                   
            insDriftErrorX: 0,
            insDriftErrorZ: 0,
            isArmed: false,
            detonated: false,
            detonationMode: null,
            detonationPoint: null,
            canardActuationsCount: 0,
            pgkActive: pgkOn
        };

        this.history = [{ ...this.state }];
    }
}
export default BallisticsEngine;
