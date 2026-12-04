import asyncio
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel

from api.schemas import SimulationConfig
from physics import BallisticsEngine, apply_simulation_config

router = APIRouter(tags=["Analysis"])

@router.post("/analysis/sensitivity_contribution", summary="Calculate Sensitivity-Based Error Contribution")
async def sensitivity_contribution(params: SimulationConfig):
    """
    Runs controlled experiments to calculate the relative contribution
    of various uncertainties to the total CEP.

    This is a SENSITIVITY-BASED ERROR CONTRIBUTION analysis, not a formal
    error budget. Each source is isolated independently and the CEP delta
    is measured against a zero-uncertainty baseline.

    Muzzle velocity uncertainty is treated correctly: the nominal MV is
    first solved for range, then perturbed stochastically — the simulation
    does NOT re-solve MV to hit the target while uncertainty is active.
    """
    def _run_budget():
        results = {}
        factor_runs = min(max(getattr(params, "runs", 80), 20), 80)
        
        # Helper to run a simulation with specific uncertainty
        def run_sim(config_overrides: dict[str, Any], runs=factor_runs):
            engine = BallisticsEngine()
            apply_simulation_config(engine, params)

            engine.isUncertaintyActive = True
            
            # Start with all zero
            engine.uncWind = 0.0
            engine.uncAngle = 0.0
            engine.uncMuzzle = 0.0
            engine.uncGnss = 0.0
            engine.uncInsDrift = 0.0
            engine.uncSensor = 0.0
            engine.uncActuator = 0.0
            engine.uncTiming = 0.0
            
            # Apply overrides
            for k, v in config_overrides.items():
                setattr(engine, k, v)
                
            engine.random_seed = 428193 # Deterministic baseline
            
            stats = engine.run_monte_carlo_cep(numRounds=runs, guided=True)
            return stats['cepGuided50']
        
        # 1. Baseline (no uncertainty)
        # Note: 0 uncertainty might give 0 CEP if perfectly targeted
        cep_base = run_sim({}, runs=100)
        
        u = params.uncertainty
        
        # 2. Individual runs
        cep_nav = run_sim({'uncGnss': u.gnss_noise_m, 'uncInsDrift': u.ins_drift_mps})
        cep_wind = run_sim({'uncWind': u.wind_uncertainty_mps})
        cep_angle = run_sim({'uncAngle': u.angle_uncertainty_deg})
        cep_muzzle = run_sim({'uncMuzzle': u.muzzle_velocity_uncertainty_mps})
        cep_sensor = run_sim({'uncSensor': u.sensor_noise_m})
        cep_actuator = run_sim({'uncActuator': u.actuator_noise_deg})
        cep_timing = run_sim({'uncTiming': u.timing_jitter_ms})
        
        # Simple variance sum estimation for relative contributions
        var_nav = max(0, cep_nav**2 - cep_base**2)
        var_wind = max(0, cep_wind**2 - cep_base**2)
        var_angle = max(0, cep_angle**2 - cep_base**2)
        var_muzzle = max(0, cep_muzzle**2 - cep_base**2)
        var_sensor = max(0, cep_sensor**2 - cep_base**2)
        var_actuator = max(0, cep_actuator**2 - cep_base**2)
        var_timing = max(0, cep_timing**2 - cep_base**2)
        
        total_var = var_nav + var_wind + var_angle + var_muzzle + var_sensor + var_actuator + var_timing
        if total_var == 0:
            total_var = 1.0 # avoid div/0
            
        return {
            "status": "success",
            "method": "SENSITIVITY-BASED ERROR CONTRIBUTION",
            "disclaimer": "Each error source is isolated independently. This is not a formal RSS/CEP error budget decomposition.",
            "base_cep": round(cep_base, 2),
            "contributions": [
                {
                    "source": "Navigation (GNSS + INS)",
                    "effect_m": round(cep_nav, 2),
                    "relative_pct": round((var_nav / total_var) * 100, 1),
                    "scenario": "GNSS denied / Drift"
                },
                {
                    "source": "Wind & Atmosphere",
                    "effect_m": round(cep_wind, 2),
                    "relative_pct": round((var_wind / total_var) * 100, 1),
                    "scenario": "Meteorological"
                },
                {
                    "source": "Launch Angle",
                    "effect_m": round(cep_angle, 2),
                    "relative_pct": round((var_angle / total_var) * 100, 1),
                    "scenario": "Gun pointing error"
                },
                {
                    "source": "Muzzle Velocity",
                    "effect_m": round(cep_muzzle, 2),
                    "relative_pct": round((var_muzzle / total_var) * 100, 1),
                    "scenario": "Propellant charge variance"
                },
                {
                    "source": "Sensor Noise",
                    "effect_m": round(cep_sensor, 2),
                    "relative_pct": round((var_sensor / total_var) * 100, 1),
                    "scenario": "Altitude Sensor Noise (Proximity Fuze Altimeter)"
                },
                {
                    "source": "Actuator Deviation",
                    "effect_m": round(cep_actuator, 2),
                    "relative_pct": round((var_actuator / total_var) * 100, 1),
                    "scenario": "Canard Mechanical Slop"
                },
                {
                    "source": "Timing Jitter",
                    "effect_m": round(cep_timing, 2),
                    "relative_pct": round((var_timing / total_var) * 100, 1),
                    "scenario": "Fuze Delay Variation"
                }
            ]
        }
    return await asyncio.to_thread(_run_budget)


class SensitivityRequest(BaseModel):
    config: SimulationConfig
    parameter: str
    values: list[float]
    runs: int = 100

@router.post("/analysis/sensitivity", summary="Run Sensitivity Sweep")
async def sensitivity_sweep(req: SensitivityRequest):
    """
    Runs a parameter sweep to determine sensitivity.
    """
    def _run_sweep():
        results = []
        for val in req.values:
            engine = BallisticsEngine()
            apply_simulation_config(engine, req.config)
            engine.isWindShearEnabled = False # Simplify for sweep
            engine.isUncertaintyActive = True
            
            override_mv = None
            if req.parameter == "uncGnss":
                engine.uncGnss = val
            elif req.parameter == "uncWind":
                engine.uncWind = val
            elif req.parameter == "uncAngle":
                engine.uncAngle = val
            elif req.parameter == "uncMuzzle":
                engine.uncMuzzle = val
            elif req.parameter == "uncSensor":
                engine.uncSensor = val
            elif req.parameter == "uncActuator":
                engine.uncActuator = val
            elif req.parameter == "uncTiming":
                engine.uncTiming = val
            elif req.parameter == "muzzleVelocity":
                override_mv = val
            
            engine.random_seed = 1337 # Constant seed for sweep
            
            stats = engine.run_monte_carlo_cep(numRounds=req.runs, guided=True, override_nominal_mv=override_mv)
            results.append({
                "value": val,
                "cep50": round(stats['cepGuided50'], 2)
            })
            
        return {
            "status": "success",
            "parameter": req.parameter,
            "results": results
        }
    return await asyncio.to_thread(_run_sweep)

@router.get("/analysis/model_assumptions", summary="Get Model Assumptions")
def get_model_assumptions():
    return {
        "status": "success",
        "model_name": "3-DOF RK4 Reduced-Order Flight Dynamics Model with TPN Guidance and Terrain/Atmosphere Coupling",
        "projectile_model": {
            "reference": "155mm M795 HE projectile (reference geometry; no classified data)",
            "mass_kg": 43.5,
            "mass_note": "Constant throughout flight (no base-bleed mass loss modelled)"
        },
        "assumptions": [
            "3-DOF point-mass 4th-order Runge-Kutta (RK4) kinematics (0.04s single-shot / 0.10s Monte Carlo) with 3D Coriolis cross-product and simplified spin-proportional Magnus cross-drift.",
            "Site-adjusted ISA atmosphere scaling driven by Battery Altitude MSL (0-5000 m) and Ambient Temperature (-30 C to +55 C).",
            "Shared analytical terrain profile h(x, z) across PLAIN, DESERT, MOUNTAIN, FOREST, and BORDER modes enforcing ridge collisions and radar canopy reflection offsets.",
            "Continuous linear altitude-band wind shear interpolation across 0-4 km, 4-8 km, and 8+ km layers.",
            "Mach-dependent Cd modeled with cubic Hermite smoothstep spline across transonic Mach 0.8-1.2 and exponential decay above Mach 1.2."
        ]
    }

@router.get("/analysis/model_limitations", summary="Get Model Limitations")
def get_model_limitations():
    return {
        "status": "success",
        "limitations": [
            "Reduced-order 3-DOF kinematics only (no full 6-DOF rigid-body moment tensor, nutation, epicyclic swerve, or pitch/yaw damping moments).",
            "Does not model internal gun tube ballistics or barrel wear.",
            "Canard lift uses conceptual fin area (0.0095 m^2) and linear lift slope (3.8/rad) with +/-15 deg saturation and 60 deg/s slew limit; wind-tunnel validation pending.",
            "Proximity fuze altitude compares AGL against analytical terrain plus canopy_height_m with Gaussian sensor noise rather than full 24.15 GHz FMCW RF multipath simulation.",
            "Physical high-G shock (18,450g), 260 Hz spin rig, and thermal reserve battery live hardware tests remain pending."
        ]
    }
