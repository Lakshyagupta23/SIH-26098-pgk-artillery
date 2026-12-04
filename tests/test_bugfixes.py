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


def _make_disposable_session(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    import database
    import models
    from main import seed_database

    db_file = tmp_path / "disposable_audit.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    database.Base.metadata.create_all(bind=eng)
    LocalSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    db = LocalSession()
    seed_database(db)
    return eng, LocalSession, db, models


def test_disposable_db_validation_status_and_evidence_denominators(tmp_path):
    from database import get_db
    eng, LocalSession, db, models = _make_disposable_session(tmp_path)

    def override_get_db():
        s = LocalSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        # Verify freshly seeded denominators (#5): 25 linked, 0 validated out of 26 seeded evidence records
        sum_res = client.get("/api/validation/summary").json()["data"]
        assert sum_res["total_requirements"] == 25
        assert sum_res["reqs_with_evidence_link"] == 25
        assert sum_res["total_evidence_records"] >= 25
        assert sum_res["validated_evidence_count"] == 0
        assert sum_res["validated_requirements_count"] == 0

        # Add qualifying hardware evidence to critical REQ-011 and mark PASSED -> stored as VALIDATED (#2)
        r11 = db.query(models.Requirement).filter(models.Requirement.req_id == "REQ-011").first()
        db.add(models.RequirementEvidence(
            requirement=r11, reference_id="HW-SETTER-01", source_type="HARDWARE_MEASURED", evidence_status="VALIDATED"
        ))
        db.commit()

        upd = client.put("/api/requirements/REQ-011/status", json={"status": "PASSED"})
        assert upd.status_code == 200
        assert upd.json()["new_status"] == "VALIDATED"

        # Also test a requirement holding legacy "PASSED" spelling
        r16 = db.query(models.Requirement).filter(models.Requirement.req_id == "REQ-016").first()
        r16.status = "PASSED"
        db.commit()

        after = client.get("/api/validation/summary").json()["data"]
        assert after["status_counts"]["VALIDATED"] == 1
        assert after["status_counts"]["PASSED"] == 1
        assert after["validated_requirements_count"] == 2
        assert after["validated_evidence_count"] == 1
        unmet_ids = {u["req_id"] for u in after["unmet_critical"]}
        assert "REQ-011" not in unmet_ids
        assert "REQ-016" not in unmet_ids

        detail_11 = client.get("/api/requirements/REQ-011").json()["data"]
        assert detail_11["status"] == "VALIDATED"
    finally:
        app.dependency_overrides.clear()
        db.close()
        eng.dispose()


def test_disposable_db_awaiting_execution_migration(tmp_path):
    from database import get_db
    from main import seed_database
    eng, LocalSession, db, models = _make_disposable_session(tmp_path)

    # Simulate pre-existing legacy DB row that was SIMULATED + AWAITING_EXECUTION, plus a genuine execution row
    sim1 = db.query(models.TestRun).filter(models.TestRun.test_id == "SIM-001").first()
    sim1.status = "SIMULATED"
    db.add(models.TestRun(
        test_id="GENUINE-SIM-01",
        date="2026-10-01",
        objective="Genuine completed run",
        model_version="2.3.0",
        software_version="2.3.0",
        hardware_version="SIMULATED",
        config="Standard",
        expected="CEP50 < 30m",
        observed="CEP50=4.2m across 100 runs",
        status="SIMULATED",
        source_type="SIMULATION",
    ))
    db.commit()

    # Re-running seed_database must fix SIM-001 -> PENDING while keeping GENUINE-SIM-01 -> SIMULATED (#4)
    seed_database(db)

    def override_get_db():
        s = LocalSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        res = client.get("/api/test-runs")
        assert res.status_code == 200
        payload = res.json()
        rows = {r["id"]: r for r in payload["data"]}
        assert rows["SIM-001"]["status"] == "PENDING"
        assert rows["SIM-002"]["status"] == "PENDING"
        assert rows["GENUINE-SIM-01"]["status"] == "SIMULATED"
        assert payload["counts"]["executed_simulations"] == 2  # GENUINE-SIM-01 + HW-001 (which has observed='Demonstrated at 92Hz avg')
        assert payload["counts"]["pending_or_awaiting"] == 9   # SIM-001..007 + HW-002 + HW-003
    finally:
        app.dependency_overrides.clear()
        db.close()
        eng.dispose()


def test_disposable_db_test_run_id_collisions_and_update(tmp_path):
    from database import get_db
    eng, LocalSession, db, _ = _make_disposable_session(tmp_path)

    def override_get_db():
        s = LocalSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        body = {
            "objective": "Rapid repeat run",
            "status": "PASS",
            "model_version": "2.3.0",
            "software_version": "2.3.0",
            "hardware_version": "Inert",
            "config": "Bench",
            "expected": "OK",
            "observed": "OK",
            "source_type": "MANUAL",
        }
        r1 = client.post("/api/test-runs", json=body)
        r2 = client.post("/api/test-runs", json=body)
        assert r1.status_code == 200 and r2.status_code == 200
        id1, id2 = r1.json()["test_id"], r2.json()["test_id"]
        assert id1 != id2
        assert r1.json()["action"] == "created" and r2.json()["action"] == "created"

        upd = client.post("/api/test-runs", json={**body, "test_id": id1, "observed": "UPDATED_OBSERVATION"})
        assert upd.status_code == 200
        assert upd.json()["test_id"] == id1
        assert upd.json()["action"] == "updated"

        rows = {r["id"]: r for r in client.get("/api/test-runs").json()["data"]}
        assert rows[id1]["observed"] == "UPDATED_OBSERVATION"
        assert id2 in rows
    finally:
        app.dependency_overrides.clear()
        db.close()
        eng.dispose()


def test_somigliana_altitude_and_gravity_override():
    from physics import BallisticsEngine

    eq = BallisticsEngine()
    eq.latitudeDeg = 0.0
    eq.batteryAltitudeM = 0.0
    g_eq = eq.get_gravity(0.0)

    pole = BallisticsEngine()
    pole.latitudeDeg = 90.0
    pole.batteryAltitudeM = 0.0
    g_pole = pole.get_gravity(0.0)

    assert g_pole > g_eq
    assert abs(g_eq - 9.7803) < 0.01
    assert abs(g_pole - 9.8322) < 0.01

    high = BallisticsEngine()
    high.latitudeDeg = 21.5
    high.batteryAltitudeM = 3500.0
    assert high.get_gravity(4000.0) < high.get_gravity(0.0)

    high.gravityOverride = 6.0
    assert abs(high.get_gravity(0.0) - 6.0 * (6371000.0 / 6374500.0) ** 2) < 1e-4


def test_simulate_gravity_override_changes_flight():
    from fastapi.testclient import TestClient
    from main import app

    client = TestClient(app)
    base_req = {
        "launch_elevation_deg": 48.5,
        "target_distance": 24000.0,
        "is_pgk_enabled": False,
        "environment_type": "PLAIN",
    }
    res_std = client.post("/api/simulate", json=base_req)
    res_low_g = client.post("/api/simulate", json={**base_req, "gravity_mps2": 6.0})
    assert res_std.status_code == 200
    assert res_low_g.status_code == 200

    j_std = res_std.json()
    j_low = res_low_g.json()
    assert abs(j_low["environment"]["effective_gravity_mps2"] - 6.0) < 0.01
    assert j_std["environment"]["effective_gravity_mps2"] > 9.75
    assert (
        j_low["environment"]["solved_muzzle_velocity_mps"]
        < j_std["environment"]["solved_muzzle_velocity_mps"] - 80.0
    )
    apex_std = max(pt["y"] for pt in j_std["history"])
    apex_low = max(pt["y"] for pt in j_low["history"])
    assert abs(apex_std - apex_low) > 5.0 or j_low["environment"]["solved_muzzle_velocity_mps"] != j_std["environment"]["solved_muzzle_velocity_mps"]






