/* ==========================================================================
   AEGIS-155: 3D Globe Visualizer — Cesium 1.119
   Maps local (X downrange, Y altitude, Z crossrange) coordinates along
   firingAzimuthDeg with cos(lat) longitude scaling and dynamic sectors.
   ========================================================================== */

import CONFIG from './config.js';

const SECTOR_METADATA = {
    PLAIN: {
        lat: 27.0500,
        lon: 71.7500,
        alt: 0,
        color: '#64748b',
        label: 'POKHRAN RANGE (PLAINS)\nSea-Level Reference Sector'
    },
    DESERT: {
        lat: 27.0500,
        lon: 71.7500,
        alt: 220,
        color: '#d4a96a',
        label: 'RAJASTHAN SECTOR\nPokhran Field Firing Range'
    },
    MOUNTAIN: {
        lat: 34.1526,
        lon: 77.5771,
        alt: 3500,
        color: '#94a3b8',
        label: 'LADAKH HIGH-ALT SECTOR\nMountain Ridge Test Corridor'
    },
    FOREST: {
        lat: 27.3000,
        lon: 93.8000,
        alt: 450,
        color: '#22c55e',
        label: 'NORTH-EAST CANOPY SECTOR\n22m Forest Clutter Range'
    },
    BORDER: {
        lat: 34.1526,
        lon: 77.5771,
        alt: 2800,
        color: '#f59e0b',
        label: 'NORTHERN BORDER SECTOR\nContested Ridge EW Zone'
    }
};

class AegisCesiumGlobe {
    constructor(containerId) {
        this.containerId = containerId;
        this.viewer = null;
        this.isInitialized = false;

        this.envType = 'PLAIN';
        this.originLat = 27.0500;
        this.originLon = 71.7500;
        this.originAlt = 0;
        this.firingAzimuthDeg = 45.0;
        this.targetDistanceM = 24000;
        this.targetAltM = 0;
        this.targetLon = this.originLon + 0.17;
        this.targetLat = this.originLat + 0.15;

        this.pathEntity1 = null;
        this.pathEntity2 = null;
        this.wallEntity1 = null;
        this.wallEntity2 = null;
        this.groundLineEntity = null;
        this.rangeTicks = [];
        this.shellEntity1 = null;
        this.shellEntity2 = null;
        this.sectorPolygonEntity = null;
        this.sectorLabelEntity = null;
        this.usingOfflineGrid = false;
        this.lastApexM = 0;
    }

    _toDeg(localX, localZ = 0) {
        const azRad = (this.firingAzimuthDeg * Math.PI) / 180;
        const dNorth = localX * Math.cos(azRad) - localZ * Math.sin(azRad);
        const dEast = localX * Math.sin(azRad) + localZ * Math.cos(azRad);
        const mPerDegLat = 111320.0;
        const mPerDegLon = Math.max(1e-3, 111320.0 * Math.cos((this.originLat * Math.PI) / 180));
        return {
            lon: this.originLon + dEast / mPerDegLon,
            lat: this.originLat + dNorth / mPerDegLat
        };
    }

    _updateHudBadge() {
        const containerEl = document.getElementById(this.containerId);
        if (!containerEl) return;
        let hud = containerEl.querySelector('.cesium-sector-hud');
        if (!hud) {
            hud = document.createElement('div');
            hud.className = 'cesium-sector-hud';
            containerEl.appendChild(hud);
        }
        const meta = SECTOR_METADATA[this.envType] || SECTOR_METADATA.PLAIN;
        const apexStr = this.lastApexM > 0 ? ` | Apex: ${(this.lastApexM / 1000).toFixed(2)}km` : '';
        hud.textContent = `${meta.label.split('\n')[0]} | Az: ${this.firingAzimuthDeg.toFixed(0)} deg | R: ${(this.targetDistanceM / 1000).toFixed(1)}km${apexStr}`;
    }

    setSector(envType) {
        const env = (envType || 'PLAIN').toUpperCase();
        this.envType = env;
        const meta = SECTOR_METADATA[env] || SECTOR_METADATA.PLAIN;
        this.originLat = meta.lat;
        this.originLon = meta.lon;
        this.originAlt = meta.alt;

        const tgt = this._toDeg(this.targetDistanceM, 0);
        this.targetLon = tgt.lon;
        this.targetLat = tgt.lat;

        if (this.viewer && this.isInitialized && typeof Cesium !== 'undefined') {
            if (this.originMarker) {
                this.originMarker.position = Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat, this.originAlt + 200);
            }
            if (this.targetMarker) {
                this.targetMarker.position = Cesium.Cartesian3.fromDegrees(this.targetLon, this.targetLat, this.originAlt + this.targetAltM + 120);
            }
            if (this.sectorPolygonEntity) {
                this.sectorPolygonEntity.polygon.hierarchy = Cesium.Cartesian3.fromDegreesArray([
                    this.originLon - 0.8, this.originLat - 0.7,
                    this.originLon + 0.9, this.originLat - 0.7,
                    this.originLon + 0.9, this.originLat + 0.8,
                    this.originLon - 0.8, this.originLat + 0.8
                ]);
                const c = Cesium.Color.fromCssColorString(meta.color);
                this.sectorPolygonEntity.polygon.material = c.withAlpha(0.18);
                this.sectorPolygonEntity.polygon.outlineColor = c.withAlpha(0.6);
            }
            if (this.sectorLabelEntity) {
                this.sectorLabelEntity.position = Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat + 0.55, this.originAlt + 1800);
                this.sectorLabelEntity.label.text = meta.label;
                this.sectorLabelEntity.label.fillColor = Cesium.Color.fromCssColorString(meta.color);
            }
            this._rebuildGroundAxis();
            this.viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat, 68000),
                orientation: { heading: Cesium.Math.toRadians(0), pitch: Cesium.Math.toRadians(-72), roll: 0 },
                duration: 1.0
            });
            this._updateHudBadge();
        }
    }

    setFiringGeometry(azimuthDeg, distanceM, altM = 0) {
        if (Number.isFinite(Number(azimuthDeg))) {
            this.firingAzimuthDeg = Number(azimuthDeg);
        }
        this.targetDistanceM = Number(distanceM) || 24000;
        this.targetAltM = Number(altM) || 0;

        const tgt = this._toDeg(this.targetDistanceM, 0);
        this.targetLon = tgt.lon;
        this.targetLat = tgt.lat;

        if (this.targetMarker && typeof Cesium !== 'undefined') {
            this.targetMarker.position = Cesium.Cartesian3.fromDegrees(
                this.targetLon,
                this.targetLat,
                this.originAlt + this.targetAltM + 120
            );
        }
        if (this.viewer && this.isInitialized) {
            this._rebuildGroundAxis();
            this._updateHudBadge();
        }
    }

    setTarget(distanceM, altM = 0) {
        this.setFiringGeometry(this.firingAzimuthDeg, distanceM, altM);
    }

    _rebuildGroundAxis() {
        if (!this.viewer || typeof Cesium === 'undefined') return;
        if (this.groundLineEntity) {
            this.viewer.entities.remove(this.groundLineEntity);
            this.groundLineEntity = null;
        }
        this.rangeTicks.forEach(t => this.viewer.entities.remove(t));
        this.rangeTicks = [];

        const p0 = this._toDeg(0, 0);
        const p1 = this._toDeg(this.targetDistanceM, 0);
        this.groundLineEntity = this.viewer.entities.add({
            polyline: {
                positions: [
                    Cesium.Cartesian3.fromDegrees(p0.lon, p0.lat, this.originAlt + 40),
                    Cesium.Cartesian3.fromDegrees(p1.lon, p1.lat, this.originAlt + this.targetAltM + 40)
                ],
                width: 2,
                material: new Cesium.PolylineDashMaterialProperty({
                    color: Cesium.Color.fromCssColorString('#94a3b8').withAlpha(0.65),
                    dashLength: 16.0
                })
            }
        });

        for (let km = 8; km * 1000 < this.targetDistanceM; km += 8) {
            const pt = this._toDeg(km * 1000, 0);
            const tick = this.viewer.entities.add({
                position: Cesium.Cartesian3.fromDegrees(pt.lon, pt.lat, this.originAlt + 60),
                point: {
                    pixelSize: 6,
                    color: Cesium.Color.fromCssColorString('#94a3b8'),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: `${km}km`,
                    font: '10px monospace',
                    fillColor: Cesium.Color.fromCssColorString('#cbd5e1'),
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 2,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    pixelOffset: new Cesium.Cartesian2(0, -12),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
            this.rangeTicks.push(tick);
        }
    }

    async init() {
        const container = document.getElementById(this.containerId);

        if (window.CESIUM_OFFLINE || typeof Cesium === 'undefined') {
            if (container) {
                container.style.display = 'flex';
                container.style.alignItems = 'center';
                container.style.justifyContent = 'center';
                container.style.flexDirection = 'column';
                container.style.background = '#0B0F18';
                container.style.border = '1px solid rgba(255,149,0,0.3)';
                container.style.borderRadius = '8px';
                container.innerHTML = `
                    <div style="text-align:center; padding: 2rem; max-width: 420px;">
                        <h3 style="color: #ff9500; font-family: 'Outfit', sans-serif; font-size: 1rem; letter-spacing: 0.1em; margin-bottom: 0.75rem;">SATELLITE IMAGERY UNAVAILABLE</h3>
                        <p style="color: #8899aa; font-size: 0.85rem; line-height: 1.6; margin-bottom: 1rem;">
                            External satellite tile streaming requires internet access. This system is operating in local offline mode.
                        </p>
                        <div style="background: rgba(0,229,255,0.08); border: 1px solid rgba(0,229,255,0.2); border-radius: 4px; padding: 0.75rem; font-size: 0.8rem; color: #00e5ff;">
                            Three.js 3D Trajectory Viewer - ACTIVE<br>
                            RK4 Simulation Engine - ACTIVE<br>
                            Cesium Satellite Globe - OFFLINE
                        </div>
                    </div>`;
            }
            return;
        }

        if (this.isInitialized) return;

        if (!CONFIG.CESIUM_ION_TOKEN || CONFIG.CESIUM_ION_TOKEN.trim() === '') {
            try {
                const res = await fetch('/api/config');
                const cfg = await res.json();
                if (cfg.cesium_token) {
                    CONFIG.CESIUM_ION_TOKEN = cfg.cesium_token;
                }
            } catch (e) { console.error('Could not fetch config', e); }
        }

        const hasToken = CONFIG.CESIUM_ION_TOKEN && CONFIG.CESIUM_ION_TOKEN.trim() !== '';
        Cesium.Ion.defaultAccessToken = hasToken ? CONFIG.CESIUM_ION_TOKEN : '';

        for (let i = 0; i < 60; i++) {
            if (container && container.offsetWidth > 0 && container.offsetHeight > 0) break;
            await new Promise(r => requestAnimationFrame(r));
        }

        let terrainProvider;
        try {
            if (hasToken) {
                terrainProvider = await Cesium.createWorldTerrainAsync();
            } else {
                throw new Error('no token');
            }
        } catch (_) {
            terrainProvider = new Cesium.EllipsoidTerrainProvider();
        }

        let baseLayer;
        if (hasToken) {
            baseLayer = undefined;
        } else if (navigator.onLine) {
            try {
                const provider = await Cesium.ArcGisMapServerImageryProvider.fromUrl(
                    'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
                    { enablePickFeatures: false }
                );
                baseLayer = new Cesium.ImageryLayer(provider);
            } catch (e) {
                console.error('[AEGIS-GIS] Failed to load ArcGIS Imagery Provider:', e);
            }
        }

        if (!hasToken && !baseLayer) {
            this.usingOfflineGrid = true;
            const provider = new Cesium.GridImageryProvider({
                cells: 8,
                color: new Cesium.Color(0.0, 0.9, 1.0, 0.1),
                glowColor: new Cesium.Color(0.0, 0.9, 1.0, 0.05),
                glowWidth: 6,
                tileWidth: 256,
                tileHeight: 256
            });
            baseLayer = new Cesium.ImageryLayer(provider);
        }

        this.viewer = new Cesium.Viewer(this.containerId, {
            requestRenderMode: true,
            maximumRenderTimeChange: 0.1,
            targetFrameRate: 30,
            terrainProvider,
            baseLayerPicker: false,
            baseLayer,
            animation: false,
            timeline: false,
            infoBox: false,
            homeButton: false,
            fullscreenButton: false,
            selectionIndicator: false,
            navigationHelpButton: false,
            geocoder: false,
            sceneModePicker: false
        });

        this.viewer.scene.globe.enableLighting = false;
        this.viewer.scene.globe.show = true;
        this.viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#4a3520');
        this.viewer.forceResize();

        if (this.viewer.scene.skyAtmosphere) {
            this.viewer.scene.skyAtmosphere.show = true;
        }

        const meta = SECTOR_METADATA[this.envType] || SECTOR_METADATA.PLAIN;
        const secColor = Cesium.Color.fromCssColorString(meta.color);
        this.sectorPolygonEntity = this.viewer.entities.add({
            polygon: {
                hierarchy: Cesium.Cartesian3.fromDegreesArray([
                    this.originLon - 0.8, this.originLat - 0.7,
                    this.originLon + 0.9, this.originLat - 0.7,
                    this.originLon + 0.9, this.originLat + 0.8,
                    this.originLon - 0.8, this.originLat + 0.8
                ]),
                material: secColor.withAlpha(0.18),
                outline: true,
                outlineColor: secColor.withAlpha(0.6),
                outlineWidth: 2,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
            }
        });
        this.sectorLabelEntity = this.viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat + 0.55, this.originAlt + 1800),
            label: {
                text: meta.label,
                font: 'bold 11px monospace',
                fillColor: secColor,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
                pixelOffset: new Cesium.Cartesian2(0, -16),
                scaleByDistance: new Cesium.NearFarScalar(1e4, 1.0, 5e5, 0.3)
            }
        });

        this.viewer.scene.screenSpaceCameraController.tiltEventTypes = [
            Cesium.CameraEventType.LEFT_DRAG, Cesium.CameraEventType.PINCH,
            { eventType: Cesium.CameraEventType.LEFT_DRAG, modifier: Cesium.KeyboardEventModifier.CTRL },
            { eventType: Cesium.CameraEventType.RIGHT_DRAG, modifier: Cesium.KeyboardEventModifier.CTRL }
        ];
        this.viewer.scene.screenSpaceCameraController.zoomEventTypes = [
            Cesium.CameraEventType.MIDDLE_DRAG, Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.PINCH
        ];
        this.viewer.scene.screenSpaceCameraController.rotateEventTypes = [
            Cesium.CameraEventType.RIGHT_DRAG
        ];

        this.viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat, 68000),
            orientation: { heading: Cesium.Math.toRadians(0), pitch: Cesium.Math.toRadians(-72), roll: 0 },
            duration: 1.5
        });

        this.buildMarkers();
        this.buildShellEntities();
        this._rebuildGroundAxis();
        this._updateHudBadge();
        if (this.usingOfflineGrid) {
            const containerEl = document.getElementById(this.containerId);
            if (containerEl && !containerEl.querySelector('.cesium-offline-pill')) {
                const pill = document.createElement('div');
                pill.className = 'cesium-offline-pill';
                pill.textContent = 'OFFLINE TERRAIN GRID - NO NETWORK SATELLITE TILES';
                containerEl.appendChild(pill);
            }
        }
        this.isInitialized = true;
    }

    buildMarkers() {
        const addMarker = (lon, lat, alt, text, color) => {
            return this.viewer.entities.add({
                position: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
                label: {
                    text,
                    font: 'bold 12px monospace',
                    fillColor: Cesium.Color.fromCssColorString(color),
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                    pixelOffset: new Cesium.Cartesian2(0, -10)
                },
                point: {
                    pixelSize: 12,
                    color: Cesium.Color.fromCssColorString(color),
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 2,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                }
            });
        };
        const tgt = this._toDeg(this.targetDistanceM, 0);
        this.targetLon = tgt.lon;
        this.targetLat = tgt.lat;
        this.originMarker = addMarker(this.originLon, this.originLat, this.originAlt + 200, 'Aegis-155 Battery', '#00e5ff');
        this.targetMarker = addMarker(this.targetLon, this.targetLat, this.originAlt + this.targetAltM + 120, 'Target Bunker', '#ff4455');
    }

    buildShellEntities() {
        const mkShell = color => this.viewer.entities.add({
            position: new Cesium.ConstantPositionProperty(
                Cesium.Cartesian3.fromDegrees(this.originLon, this.originLat, this.originAlt)
            ),
            orientation: Cesium.Quaternion.IDENTITY,
            ellipsoid: {
                radii: new Cesium.Cartesian3(25.0, 25.0, 100.0),
                material: Cesium.Color.fromCssColorString(color).withAlpha(0.9),
                outline: true,
                outlineColor: Cesium.Color.WHITE.withAlpha(0.3),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            point: {
                pixelSize: 12,
                color: Cesium.Color.fromCssColorString(color).withAlpha(0.8),
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            path: {
                resolution: 1,
                material: new Cesium.PolylineGlowMaterialProperty({
                    glowPower: 0.2,
                    taperPower: 0.5,
                    color: Cesium.Color.fromCssColorString(color)
                }),
                width: 10,
                leadTime: 0,
                trailTime: 2.0
            },
            show: false
        });
        this.shellEntity1 = mkShell('#00e5ff');
        this.shellEntity2 = mkShell('#ff8800');
    }

    flyToPreset(preset) {
        if (!this.viewer) return;
        const az = this.firingAzimuthDeg;
        const mid = this._toDeg(this.targetDistanceM * 0.5, -Math.max(8000, this.targetDistanceM * 0.55));
        const behind = this._toDeg(-4500, -1800);
        const tgtView = this._toDeg(this.targetDistanceM + 2600, 1200);

        const cfg = {
            GROUND: { lon: behind.lon, lat: behind.lat, alt: this.originAlt + 1800, hdg: az + 12, pitch: -14 },
            APEX:   { lon: mid.lon, lat: mid.lat, alt: this.originAlt + Math.max(16000, this.lastApexM * 2.2), hdg: az - 90, pitch: -34 },
            TARGET: { lon: tgtView.lon, lat: tgtView.lat, alt: this.originAlt + this.targetAltM + 2200, hdg: (az + 180) % 360, pitch: -24 }
        }[preset];

        if (cfg) {
            this.viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(cfg.lon, cfg.lat, cfg.alt),
                orientation: { heading: Cesium.Math.toRadians(cfg.hdg), pitch: Cesium.Math.toRadians(cfg.pitch), roll: 0 },
                duration: 1.5
            });
        }
    }

    resize() {
        if (this.viewer) {
            this.viewer.forceResize();
        }
    }

    drawTrajectory(coords, isGuided) {
        if (!this.viewer || !coords || coords.length === 0) return;

        let apexM = 0;
        const pathPositions = coords.map(pt => {
            if (pt[1] > apexM) apexM = pt[1];
            const deg = this._toDeg(pt[0], pt[2]);
            return Cesium.Cartesian3.fromDegrees(deg.lon, deg.lat, this.originAlt + pt[1]);
        });
        if (apexM > this.lastApexM) {
            this.lastApexM = apexM;
            this._updateHudBadge();
        }

        const e = isGuided ? this.pathEntity2 : this.pathEntity1;
        if (e) this.viewer.entities.remove(e);
        const wEnt = isGuided ? this.wallEntity2 : this.wallEntity1;
        if (wEnt) this.viewer.entities.remove(wEnt);

        const arcColor = Cesium.Color.fromCssColorString(isGuided ? '#00e5ff' : '#ff5a00');
        const pathEntity = this.viewer.entities.add({
            polyline: {
                positions: pathPositions,
                width: isGuided ? 4 : 2.5,
                material: new Cesium.PolylineGlowMaterialProperty({
                    glowPower: isGuided ? 0.25 : 0.15,
                    color: arcColor.withAlpha(isGuided ? 0.92 : 0.78)
                }),
                clampToGround: false
            }
        });

        let wallEntity = null;
        if (pathPositions.length >= 2) {
            const minHeights = coords.map(() => this.originAlt);
            const maxHeights = coords.map(pt => this.originAlt + Math.max(0, pt[1]));
            wallEntity = this.viewer.entities.add({
                wall: {
                    positions: pathPositions,
                    minimumHeights: minHeights,
                    maximumHeights: maxHeights,
                    material: arcColor.withAlpha(isGuided ? 0.14 : 0.08),
                    outline: false
                }
            });
        }

        const lastPt = coords[coords.length - 1];
        const shellEnt = isGuided ? this.shellEntity1 : this.shellEntity2;
        if (shellEnt && lastPt) {
            shellEnt.show = true;
            const deg = this._toDeg(lastPt[0], lastPt[2]);
            shellEnt.position = Cesium.Cartesian3.fromDegrees(deg.lon, deg.lat, this.originAlt + lastPt[1]);
        }

        if (isGuided) {
            this.pathEntity2 = pathEntity;
            this.wallEntity2 = wallEntity;
        } else {
            this.pathEntity1 = pathEntity;
            this.wallEntity1 = wallEntity;
        }
    }

    updateShellRealtime(pt, isGuided) {
        if (!this.viewer || !pt) return;
        const e = isGuided ? this.shellEntity2 : this.shellEntity1;
        if (!e) return;

        const deg = this._toDeg(pt.x, pt.z);
        const pos = Cesium.Cartesian3.fromDegrees(deg.lon, deg.lat, this.originAlt + pt.y);
        e.position = new Cesium.ConstantPositionProperty(pos);

        const heading = Math.atan2(pt.velZ || 0, pt.velX || 1);
        const pitch = Math.atan2(pt.velY || 0, Math.sqrt((pt.velX || 1) ** 2 + (pt.velZ || 0) ** 2));
        const hpr = new Cesium.HeadingPitchRoll(heading, pitch, 0);
        e.orientation = Cesium.Transforms.headingPitchRollQuaternion(pos, hpr);
        e.show = true;
    }

    reset() {
        this.lastApexM = 0;
        if (this.viewer) {
            if (this.pathEntity1) this.viewer.entities.remove(this.pathEntity1);
            if (this.pathEntity2) this.viewer.entities.remove(this.pathEntity2);
            if (this.wallEntity1) this.viewer.entities.remove(this.wallEntity1);
            if (this.wallEntity2) this.viewer.entities.remove(this.wallEntity2);
        }
        if (this.shellEntity1) this.shellEntity1.show = false;
        if (this.shellEntity2) this.shellEntity2.show = false;
        this.pathEntity1 = null;
        this.pathEntity2 = null;
        this.wallEntity1 = null;
        this.wallEntity2 = null;
        this._updateHudBadge();
    }
}

export default AegisCesiumGlobe;
