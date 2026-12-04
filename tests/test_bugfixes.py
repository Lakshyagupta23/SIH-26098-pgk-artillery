from fastapi.testclient import TestClient

from api.security import audit_log
from database import SessionLocal
from main import app
from physics import BallisticsEngine

client = TestClient(app)


def test_sensitivity_analysis_runs_without_type_error():
    engine = BallisticsEngine()
    res = engine.run_sensitivity_analysis()
    assert "data" in res
    assert len(res["data"]) == 7
    assert all("muzzle_velocity" in row and "range_unguided" in row and "range_guided" in row for row in res["data"])


def test_bom_and_power_contract_fields():
    bom_res = client.get("/api/bom")
    assert bom_res.status_code == 200
    bom_json = bom_res.json()
    assert bom_json["status"] == "success"
    assert isinstance(bom_json["data"], list)
    assert len(bom_json["data"]) > 0
    first_bom = bom_json["data"][0]
    for field in ("component_id", "name", "category", "representative_part", "supplier", "quantity", "unit_cost", "mass_g", "power_mw", "source", "confidence"):
        assert field in first_bom

    power_res = client.get("/api/power")
    assert power_res.status_code == 200
    power_json = power_res.json()
    assert power_json["status"] == "success"
    assert isinstance(power_json["data"], list)
    assert len(power_json["data"]) > 0
    first_pwr = power_json["data"][0]
    for field in ("name", "nominal_power_mw", "peak_power_mw", "duty_cycle_pct", "conversion_efficiency", "source"):
        assert field in first_pwr


def test_audit_log_populates_entity_id_and_resource():
    db = SessionLocal()
    try:
        audit_log(db, None, "TEST_AUDIT_EVENT", "auth_resource", "unit test detail")
    finally:
        db.close()

    res = client.get("/api/audit")
    assert res.status_code == 200
    logs = res.json()["logs"]
    matching = [entry for entry in logs if entry["action"] == "TEST_AUDIT_EVENT"]
    assert len(matching) >= 1
    assert matching[0]["entity_id"] == "auth_resource"
    assert matching[0]["resource"] == "auth_resource"


def test_analysis_sensitivity_sweep_endpoint():
    payload = {
        "config": {
            "target_distance": 15000.0,
            "launch_elevation_deg": 45.0,
            "is_pgk_enabled": True,
            "random_seed": 42,
        },
        "parameter": "uncWind",
        "values": [1.0, 2.0],
        "runs": 10,
    }
    res = client.post("/api/analysis/sensitivity", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success"
    assert len(body["results"]) == 2


def test_esad_low_spin_failure_prevents_detonation_in_simulate():
    payload = {
        "target_distance": 15000.0,
        "launch_elevation_deg": 45.0,
        "fuze_mode": "PROXIMITY",
        "proximity_height": 12.0,
        "initial_setback_g": 18450.0,
        "initial_spin_hz": 80.0,
        "random_seed": 42,
    }
    res = client.post("/api/simulate", json=payload)
    assert res.status_code == 200
    final_state = res.json()["final_state"]
    assert final_state["isArmed"] is False
    assert final_state["detonated"] is False
    assert final_state["flightEnded"] is True
    assert "UNARMED DUD" in final_state["detonationMode"]


def test_esad_low_setback_failure_stays_safe():
    engine = BallisticsEngine()
    engine.initialSetbackG = 4000.0
    engine.initialSpinHz = 260.0
    engine.init_flight(customAngle=45.0, customWindX=0.0, customWindZ=0.0, customPgk=False)
    for _ in range(50):
        engine.step(0.1)
    assert engine.state.isArmed is False
    assert engine.state.esadState == "SAFE"


def test_ekf_denied_updates_baro_y_and_sets_gnss_lock_false():
    engine = BallisticsEngine()
    engine.navigationMode = "DENIED"
    engine.init_flight(customAngle=45.0, customWindX=0.0, customWindZ=0.0, customPgk=True)
    engine.state.y = 1000.0
    engine.state.vy = 0.0
    engine.state.ekfStateY = 980.0
    engine.step(0.1)
    assert engine.state.gnssLock is False
    assert engine.state.ekfStateY > 980.0


def test_analysis_sensitivity_contribution_endpoint():
    payload = {
        "target_distance": 15000.0,
        "launch_elevation_deg": 45.0,
        "is_pgk_enabled": True,
        "runs": 20,
        "random_seed": 42,
    }
    res = client.post("/api/analysis/sensitivity_contribution", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success"
    assert "base_cep" in body
    assert len(body["contributions"]) == 7


def test_real_physics_unguided_misses_and_guided_converges():
    import math
    for is_pgk in (False, True):
        res = client.post("/api/simulate", json={
            "target_distance": 24000.0,
            "launch_elevation_deg": 48.5,
            "wind_speed_x": 5.0,
            "wind_speed_z": 3.0,
            "latitude_deg": 21.5,
            "firing_azimuth_deg": 45.0,
            "is_pgk_enabled": is_pgk,
            "fuze_mode": "IMPACT",
            "uncertainty": {"is_active": False},
        })
        assert res.status_code == 200
        fs = res.json()["final_state"]
        miss = math.sqrt((fs["x"] - 24000.0) ** 2 + fs["z"] ** 2)
        if not is_pgk:
            assert miss > 300.0
        else:
            assert miss < 15.0
            assert fs["canardActuationsCount"] > 0


def test_monte_carlo_has_real_stochastic_dispersion_and_meets_cep_target():
    engine = BallisticsEngine()
    engine.targetDistance = 15000.0
    engine.launchElevationDeg = 45.0
    engine.windSpeedX = 5.0
    engine.windSpeedZ = 3.0
    engine.isUncertaintyActive = True
    engine.random_seed = 42
    res = engine.run_monte_carlo_cep(numRounds=20, guided=True)
    assert res["stdRadialError"] > 0.0
    assert res["cepGuided50"] < 30.0
    assert res["cepGuided50"] < res["cepUnguided50"]
    assert res["cepUnguided50"] != res["cepUnguided90"]


def test_real_terrain_and_atmosphere_modes():
    sea = BallisticsEngine()
    sea.environmentType = "PLAIN"
    sea.batteryAltitudeM = 0.0
    sea.ambientTempC = 15.0

    mtn = BallisticsEngine()
    mtn.environmentType = "MOUNTAIN"
    mtn.batteryAltitudeM = 3500.0
    mtn.ambientTempC = -5.0
    assert mtn.get_air_density(0.0) < sea.get_air_density(0.0) * 0.75

    # Low-angle flat trajectory should collide with mountain ridge before 20km target
    mtn.targetDistance = 20000.0
    mtn.launchElevationDeg = 14.0
    mtn.fuzeMode = "POINT_DETONATION"
    mtn.run_full_simulation(customPgk=True)
    assert mtn.history[0].x == 0.0
    assert "TERRAIN RIDGE IMPACT" in mtn.state.detonationMode
    assert mtn.state.x < 14000.0

    # Forest mode 22m canopy shifts radar proximity HoB upward above treetops
    forest = BallisticsEngine()
    forest.environmentType = "FOREST"
    forest.batteryAltitudeM = 450.0
    forest.ambientTempC = 22.0
    forest.canopyHeightM = 22.0
    forest.targetDistance = 20000.0
    forest.fuzeMode = "PROXIMITY"
    forest.proximityHeight = 12.0
    forest.run_full_simulation(customPgk=True)
    assert "CANOPY AIRBURST" in forest.state.detonationMode
    ground_at_det = forest.get_terrain_height(forest.state.x, forest.state.z)
    assert (forest.state.y - ground_at_det) > 25.0


def test_api_environments_and_desert_simulation():
    res_env = client.get("/api/environments")
    assert res_env.status_code == 200
    envs = res_env.json()["environments"]
    assert {"PLAIN", "DESERT", "MOUNTAIN", "FOREST", "BORDER"}.issubset(envs.keys())

    res_sim = client.post("/api/simulate", json={
        "target_distance": 20000.0,
        "launch_elevation_deg": 48.5,
        "wind_speed_x": 8.0,
        "wind_speed_z": 6.0,
        "latitude_deg": 26.9,
        "firing_azimuth_deg": 45.0,
        "is_pgk_enabled": True,
        "environment_type": "DESERT",
        "battery_altitude_m": 220.0,
        "ambient_temp_c": 45.0,
        "canopy_height_m": 0.0,
        "fuze_mode": "IMPACT",
        "uncertainty": {"is_active": False},
    })
    assert res_sim.status_code == 200
    data = res_sim.json()
    assert data["environment"]["environment_type"] == "DESERT"
    assert data["environment"]["surface_air_density_kg_m3"] < 1.15


def test_system_design_endpoints_are_synced_to_v230():
    import version

    ver_res = client.get("/api/version")
    assert ver_res.status_code == 200
    ver_data = ver_res.json()["data"]
    assert ver_data["physics_version"] == version.PHYSICS_VERSION == "2.3.0"
    assert ver_data["backend_version"] == version.BACKEND_VERSION == "2.3.0"
    assert ver_data["cad_revision"] == version.CAD_REVISION == "v3.1-Inert"

    assump_res = client.get("/api/analysis/model_assumptions")
    assert assump_res.status_code == 200
    assump = assump_res.json()
    assert "RK4" in assump["model_name"]
    joined_assump = " ".join(assump["assumptions"])
    assert "Battery Altitude" in joined_assump
    assert "canopy" in joined_assump

    lim_res = client.get("/api/analysis/model_limitations")
    assert lim_res.status_code == 200
    joined_lim = " ".join(lim_res.json()["limitations"])
    assert "60 deg/s" in joined_lim

    req_res = client.get("/api/requirements")
    assert req_res.status_code == 200
    reqs = {r["id"]: r for r in req_res.json()["data"]}
    assert "60 deg/s" in reqs["REQ-003"]["description"]
    assert "RK4" in reqs["REQ-022"]["description"]




