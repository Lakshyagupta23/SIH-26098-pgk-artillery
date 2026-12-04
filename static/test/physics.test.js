import test from 'node:test';
import assert from 'node:assert/strict';

import BallisticsEngine from '../js/physics.js';
import { buildReportHtml } from '../js/report_generator.js';
import { DEMO_MONTE_CARLO } from '../js/offline_demo.js';

function makeValidBundle(overrides = {}) {
    return {
        latestJob: {
            status: 'success',
            job_id: 'JOB-TEST-001',
            runs: 50,
            random_seed: 1337,
            physics_version: '2.3.0',
            config_hash: 'cfg1234567890abcdef',
            result_hash: 'res1234567890abcdef',
            cep_guided_50: 4.1,
            cep_guided_90: 7.2,
            cep_unguided_50: 148.0,
            cep_unguided_90: 210.0,
            completed_at: '2026-12-04T10:00:00Z',
            configuration_snapshot: {
                simulation_parameters: {
                    target_distance: 20000,
                    launch_elevation_deg: 48.5,
                    environment_type: 'MOUNTAIN',
                    battery_altitude_m: 3500,
                    ambient_temp_c: -5,
                    canopy_height_m: 0,
                }
            }
        },
        bomData: {
            status: 'success',
            data: [
                { component_id: 'BOM-1', category: 'GNC', representative_part: 'MCU', supplier: 'ST', quantity: 1, unit_cost: 500, mass_g: 100, confidence: 'EST' }
            ]
        },
        powerData: {
            status: 'success',
            data: [
                { name: 'Flight Computer', nominal_power_mw: 1000, peak_power_mw: 2000, duty_cycle_pct: 50 }
            ]
        },
        reqData: {
            status: 'success',
            data: [
                { id: 'REQ-001', name: 'Arch', threshold: '51mm', verification_method: 'INSPECTION', status: 'DESIGN ESTIMATE', evidence: [{ reference_id: 'EV-1', status: 'NOT_VALIDATED' }] }
            ]
        },
        testData: {
            status: 'success',
            data: [
                { id: 'SIM-001', date: '2026-09-20', objective: 'Unrun', status: 'PENDING', observed: 'AWAITING_EXECUTION' }
            ]
        },
        versionData: { status: 'success', data: { physics_version: '2.3.0', backend_version: '2.3.0' } },
        valSummary: {
            status: 'success',
            data: {
                total_requirements: 25,
                status_counts: { SIMULATED: 8, 'DESIGN ESTIMATE': 12, PENDING: 5, PASSED: 0, VALIDATED: 0 },
                validated_requirements_count: 0,
                reqs_with_evidence_link: 25,
                total_evidence_records: 32,
                validated_evidence_count: 0
            }
        },
        hwConfig: { actuator_max_deflection_deg: 15, actuator_max_slew_rate_deg_s: 60, nav_gain: 4 },
        generatedAtIso: '2026-12-04T10:30:00.000Z',
        ...overrides,
    };
}

test('Issue #1: failed BOM fetch shows UNAVAILABLE while keeping Power intact', () => {
    const html = buildReportHtml(makeValidBundle({ bomData: null }));
    assert.match(html, /UNAVAILABLE \(BOM fetch failed\)/);
    assert.doesNotMatch(html, /\$0 USD/);
    assert.match(html, /0\.50 W/);
});

test('Issue #1: failed Power fetch shows UNAVAILABLE while keeping BOM intact', () => {
    const html = buildReportHtml(makeValidBundle({ powerData: null }));
    assert.match(html, /UNAVAILABLE \(Power fetch failed\)/);
    assert.match(html, /\$500 USD/);
});

test('Issue #1: valid zero-valued BOM & Power fixtures render $0 and 0.00 W honestly', () => {
    const html = buildReportHtml(makeValidBundle({
        bomData: { status: 'success', data: [{ component_id: 'Z1', category: 'Zero', representative_part: 'NullPart', supplier: '-', quantity: 1, unit_cost: 0, mass_g: 0, confidence: 'TEST' }] },
        powerData: { status: 'success', data: [{ name: 'Passive', nominal_power_mw: 0, peak_power_mw: 0, duty_cycle_pct: 100 }] }
    }));
    assert.match(html, /\$0 USD/);
    assert.match(html, /0\.00 W/);
    assert.doesNotMatch(html, /UNAVAILABLE/);
});

test('Issue #3: saved job configuration stays independent of window.ACTIVE_TERRAIN_STATE and flags missing legacy fields', () => {
    globalThis.window = {
        ACTIVE_TERRAIN_STATE: { environmentType: 'FOREST', batteryAltitudeM: 999, ambientTempC: 44, canopyHeightM: 33 }
    };
    const html = buildReportHtml(makeValidBundle());
    assert.match(html, /MOUNTAIN/);
    assert.match(html, /3500 m/);
    assert.doesNotMatch(html, /999 m/);
    assert.doesNotMatch(html, /FOREST/);

    const legacyHtml = buildReportHtml(makeValidBundle({
        latestJob: { status: 'success', job_id: 'LEGACY-1', runs: 10, random_seed: 1, physics_version: '2.0.0', cep_guided_50: 5, cep_guided_90: 8, cep_unguided_50: 140, cep_unguided_90: 200, configuration_snapshot: { simulation_parameters: {} } }
    }));
    assert.match(legacyHtml, /Unavailable in legacy snapshot/);
    delete globalThis.window;
});

test('Issue #4 & #5: export reports executed vs planned test counts and links vs validated denominators', () => {
    const html = buildReportHtml(makeValidBundle());
    assert.match(html, /1 records: 0 executed, 1 planned \/ awaiting execution/);
    assert.match(html, /25 \/ 25 requirements linked/);
    assert.match(html, /0 \/ 32 evidence records validated/);
});

test('Issue #6: offline demo Monte Carlo fixture counts and impact arrays match consistently', () => {
    assert.equal(DEMO_MONTE_CARLO.is_offline_fixture, true);
    assert.equal(DEMO_MONTE_CARLO.runs, DEMO_MONTE_CARLO.metadata.runs);
    assert.equal(DEMO_MONTE_CARLO.guided_impacts.length, DEMO_MONTE_CARLO.runs);
    assert.equal(DEMO_MONTE_CARLO.unguided_impacts.length, DEMO_MONTE_CARLO.runs);
    assert.ok(DEMO_MONTE_CARLO.cep_guided_50 > 0);
    assert.ok(DEMO_MONTE_CARLO.cep_unguided_50 > DEMO_MONTE_CARLO.cep_guided_50);
});

test('Frontend BallisticsEngine models MOUNTAIN terrain height, ISA air density, and initial flight state', () => {
    const sea = new BallisticsEngine();
    sea.environmentType = 'PLAIN';
    sea.batteryAltitudeM = 0;
    sea.ambientTempC = 15;

    const mtn = new BallisticsEngine();
    mtn.environmentType = 'MOUNTAIN';
    mtn.batteryAltitudeM = 3500;
    mtn.ambientTempC = -5;
    mtn.targetDistance = 20000;
    mtn.launchElevationDeg = 48.5;
    mtn.initFlight();

    assert.ok(mtn.getSurfaceAirDensity() < sea.getSurfaceAirDensity() * 0.75);
    assert.ok(mtn.getTerrainHeight(15000, 0) > sea.getTerrainHeight(15000, 0));
    assert.equal(mtn.state.isArmed, false);
    assert.equal(mtn.history.length, 1);
});
