import asyncio
import hashlib
import json
import random

from fastapi import APIRouter

from api.schemas import SimulationConfig
from physics import ENVIRONMENT_PRESETS, BallisticsEngine, apply_simulation_config
from version import CONFIG_VERSION, PHYSICS_VERSION

router = APIRouter(tags=["Simulation"])


@router.get("/environments", summary="Get Terrain & Environment Presets")
async def get_environment_presets():
    """Returns canonical terrain/atmosphere presets shared with the physics engine."""
    return {"status": "success", "environments": ENVIRONMENT_PRESETS}

@router.post("/simulate", summary="Run Synchronous Simulation")
async def simulate(params: SimulationConfig):
    """
    Executes a single synchronous trajectory simulation.

    Uses the same BallisticsEngine and uncertainty model as the Monte Carlo
    endpoint (/api/jobs). Results are reproducible when random_seed is set.

    Navigation modes:
    - NORMAL: Full GNSS + INS
    - DEGRADED: GNSS noise x5
    - DENIED: INS-only (no GNSS corrections)
    """
    def _run_sim():
        # --- Seed RNG for reproducibility (P1-04) ---
        seed = params.random_seed
        if seed is not None:
            random.seed(seed)
            deterministic = True
        else:
            deterministic = False

        # --- Build engine using same parameter flow as MC (P1-02 / P1-03) ---
        engine = BallisticsEngine()
        apply_simulation_config(engine, params)

        engine.init_flight()

        dt = 0.04
        while engine.state.time < 180 and not getattr(engine.state, 'detonated', False) and not getattr(engine.state, 'flightEnded', False):
            engine.step(dt)

        history_data = []
        for i, pt in enumerate(engine.history):
            if i % 10 != 0 and i != len(engine.history) - 1:
                continue
            d = pt.__dict__.copy()
            d['t'] = d.get('time', 0.0)
            history_data.append(d)

        final_state_data = engine.state.__dict__.copy()
        final_state_data['t'] = final_state_data.get('time', 0.0)

        # --- Provenance / reproducibility fields (P1-04) ---
        params_dict = params.model_dump()
        config_hash = hashlib.sha256(
            json.dumps(params_dict, sort_keys=True, default=str).encode()
        ).hexdigest()
        result_payload = json.dumps(final_state_data, sort_keys=True, default=str).encode()
        result_hash = hashlib.sha256(result_payload).hexdigest()

        return {
            "status": "success",
            "history": history_data,
            "final_state": final_state_data,
            "environment": {
                "environment_type": engine.environmentType,
                "battery_altitude_m": engine.batteryAltitudeM,
                "ambient_temp_c": engine.ambientTempC,
                "canopy_height_m": engine.canopyHeightM,
                "target_altitude_m": round(engine.targetAltitude, 2),
                "surface_air_density_kg_m3": round(engine.get_air_density(0.0), 4),
                "effective_gravity_mps2": round(engine.get_gravity(0.0), 4),
                "solved_muzzle_velocity_mps": round(engine.muzzleVelocity, 2),
            },
            "provenance": {
                "model_version": PHYSICS_VERSION,
                "config_version": CONFIG_VERSION,
                "config_hash": config_hash,
                "result_hash": result_hash,
                "random_seed": seed,
                "deterministic": deterministic,
                "navigation_mode": params.navigation_mode,
                "simulation_type": "SINGLE_RUN_DETERMINISTIC" if deterministic else "SINGLE_RUN"
            }
        }
    return await asyncio.to_thread(_run_sim)
