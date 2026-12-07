/**
 * Cosmic Carnival — 3D Arcade Zone
 * Includes:
 *   1. Galactic Swarm (Hardcore 3D Space Shooter with inertial flight & insectoid formations)
 *   2. Cosmic Ping Pong (3D Neon Table Tennis with gravity, spin/Magnus curve & smash physics)
 *
 * Uses Three.js (r149) + procedural Web Audio API.
 * Cross-platform browser game (works on Linux & Windows over file:// or http://).
 */
(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Safe Storage Helpers (works even if file:// blocks localStorage)
  // ---------------------------------------------------------------------------
  const SHOOTER_STORAGE_KEY = "cosmic_carnival_high_score_v1";
  const PONG_STORAGE_KEY = "cosmic_carnival_pong_best_v1";
  const TACTICS_STORAGE_KEY = "cosmic_carnival_pong_tactics_v1";

  function loadHighScore(key) {
    try {
      const val = parseInt(window.localStorage.getItem(key), 10);
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch (_) {
      return 0;
    }
  }

  function saveHighScore(key, score) {
    try {
      window.localStorage.setItem(key, String(Math.floor(score)));
    } catch (_) {
      // Ignore storage restriction errors in sandboxed/file contexts.
    }
  }

  function clearStoredHighScores() {
    try {
      window.localStorage.removeItem(SHOOTER_STORAGE_KEY);
      window.localStorage.removeItem(PONG_STORAGE_KEY);
      window.localStorage.removeItem(TACTICS_STORAGE_KEY);
    } catch (_) {
      // Ignore storage restriction errors in sandboxed/file contexts.
    }
  }

  function createDefaultBotMemory() {
    return {
      shotsObserved: 0,
      targetXMean: 0,
      crossCourtRate: 0.5,
      smashRate: 0.2,
      avgDepthZ: 8.8,
      recoveryXMean: 0,
      leftMisses: 0,
      rightMisses: 0,
      dropMisses: 0,
      lastBotZone: "center",
      lastBotShotType: "drive",
      pendingRecoveryTimer: 0,
      activeTactic: "SCANNING STYLE",
    };
  }

  function loadBotMemory() {
    const def = createDefaultBotMemory();
    try {
      const raw = window.localStorage.getItem(TACTICS_STORAGE_KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return Object.assign(def, parsed, { pendingRecoveryTimer: 0 });
      }
    } catch (_) {
      // Ignore storage/parse errors.
    }
    return def;
  }

  function saveBotMemory(mem) {
    try {
      const copy = {
        shotsObserved: mem.shotsObserved,
        targetXMean: Number(mem.targetXMean.toFixed(2)),
        crossCourtRate: Number(mem.crossCourtRate.toFixed(2)),
        smashRate: Number(mem.smashRate.toFixed(2)),
        avgDepthZ: Number(mem.avgDepthZ.toFixed(2)),
        recoveryXMean: Number(mem.recoveryXMean.toFixed(2)),
        leftMisses: mem.leftMisses,
        rightMisses: mem.rightMisses,
        dropMisses: mem.dropMisses,
        activeTactic: mem.activeTactic,
      };
      window.localStorage.setItem(TACTICS_STORAGE_KEY, JSON.stringify(copy));
    } catch (_) {
      // Ignore storage restriction errors.
    }
  }

  // ---------------------------------------------------------------------------
  // Procedural Glow Textures (Nebula & Exhaust Glows) with Headless Fallback
  // ---------------------------------------------------------------------------
  function createRadialGlowTexture(stops, size = 128) {
    const canvas = document.createElement("canvas");
    if (!canvas || typeof canvas.getContext !== "function") return null;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    for (const [offset, color] of stops) {
      grad.addColorStop(offset, color);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  // ---------------------------------------------------------------------------
  // Reusable Timer Node (Enemy Spawn Delays, Dive Attacks, Cooldowns)
  // ---------------------------------------------------------------------------
  class Timer {
    constructor(duration, callback, loop = true) {
      this.duration = Math.max(0.01, duration);
      this.callback = callback || null;
      this.loop = loop;
      this.elapsed = 0;
      this.active = true;
    }

    setDuration(duration) {
      this.duration = Math.max(0.01, duration);
    }

    reset(startActive = true) {
      this.elapsed = 0;
      this.active = startActive;
    }

    stop() {
      this.active = false;
    }

    update(dt) {
      if (!this.active) return false;
      this.elapsed += dt;
      if (this.elapsed >= this.duration) {
        if (this.loop) {
          this.elapsed %= this.duration;
        } else {
          this.elapsed = this.duration;
          this.active = false;
        }
        if (this.callback) this.callback();
        return true;
      }
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Procedural Arcade Sound Synthesizer (Web Audio API)
  // ---------------------------------------------------------------------------
  class SoundFX {
    constructor() {
      this.ctx = null;
      this.muted = false;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    tone(freqStart, freqEnd, duration, type = "square", gainPeak = 0.1, delay = 0) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(30, freqStart), now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    laser(isRapid) {
      this.tone(isRapid ? 980 : 780, 260, 0.075, "sawtooth", 0.042);
    }

    missile() {
      this.tone(420, 920, 0.16, "triangle", 0.055);
    }

    hit() {
      this.tone(380, 160, 0.055, "triangle", 0.06);
    }

    explode(isBig = false) {
      if (isBig) {
        this.tone(180, 38, 0.45, "sawtooth", 0.16);
        this.tone(110, 32, 0.52, "square", 0.11, 0.04);
      } else {
        this.tone(250, 56, 0.2, "sawtooth", 0.1);
      }
    }

    playerHit() {
      this.tone(190, 55, 0.28, "sawtooth", 0.16);
      this.tone(130, 48, 0.24, "square", 0.1, 0.03);
    }

    shieldBlock() {
      this.tone(540, 980, 0.14, "sine", 0.12);
      this.tone(840, 420, 0.12, "triangle", 0.08, 0.04);
    }

    powerup() {
      this.tone(523.25, 659.25, 0.09, "triangle", 0.1, 0.0);
      this.tone(659.25, 783.99, 0.09, "triangle", 0.1, 0.07);
      this.tone(783.99, 1046.5, 0.14, "triangle", 0.12, 0.14);
    }

    levelUp() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => this.tone(n, n * 1.02, 0.14, "triangle", 0.11, i * 0.08));
    }

    bossWarning() {
      for (let i = 0; i < 3; i++) {
        this.tone(220, 150, 0.18, "sawtooth", 0.14, i * 0.24);
      }
    }

    pongPaddle(isSmash = false) {
      this.tone(isSmash ? 720 : 480, isSmash ? 320 : 280, isSmash ? 0.11 : 0.07, "triangle", isSmash ? 0.15 : 0.11);
    }

    pongTable() {
      this.tone(820, 620, 0.045, "sine", 0.08);
    }

    pongNet() {
      this.tone(240, 120, 0.09, "square", 0.07);
    }

    pongPoint(playerWon) {
      if (playerWon) {
        this.tone(523.25, 783.99, 0.16, "triangle", 0.12);
      } else {
        this.tone(280, 160, 0.22, "sawtooth", 0.11);
      }
    }

    gameOver() {
      const notes = [392, 349.23, 311.13, 261.63];
      notes.forEach((n, i) => this.tone(n, n * 0.92, 0.22, "sawtooth", 0.12, i * 0.15));
    }
  }

  // ---------------------------------------------------------------------------
  // DOM References
  // ---------------------------------------------------------------------------
  const container = document.getElementById("game-container");
  const hudEl = document.getElementById("hud");
  const scoreEl = document.getElementById("score");
  const comboEl = document.getElementById("combo");
  const levelEl = document.getElementById("level");
  const waveInfoEl = document.getElementById("wave-info");
  const highEl = document.getElementById("high");
  const hpWrapEl = document.getElementById("hp-wrap");
  const hpFillEl = document.getElementById("hp-fill");
  const hpTextEl = document.getElementById("hp-text");
  const weaponBoxEl = document.getElementById("weapon");
  const weaponNameEl = document.getElementById("weapon-name");
  const bossHudEl = document.getElementById("boss-hud");
  const bossNameEl = document.getElementById("boss-name");
  const bossHpFillEl = document.getElementById("boss-hp-fill");
  const pongHudEl = document.getElementById("pong-hud");
  const pongPlayerPtsEl = document.getElementById("pong-player-pts");
  const pongBotPtsEl = document.getElementById("pong-bot-pts");
  const pongDiffBadgeEl = document.getElementById("pong-diff-badge");
  const pongRallyEl = document.getElementById("pong-rally");
  const muteBtn = document.getElementById("mute-btn");
  const damageFlashEl = document.getElementById("damage-flash");
  const popupsEl = document.getElementById("popups");
  const bannerEl = document.getElementById("banner");

  const startScreen = document.getElementById("start-screen");
  const pauseScreen = document.getElementById("pause-screen");
  const gameOverScreen = document.getElementById("game-over-screen");
  const gameoverTitleEl = document.getElementById("gameover-title");
  const startBtn = document.getElementById("start-btn");
  const startPongBtn = document.getElementById("start-pong-btn");
  const pongDiffBtn = document.getElementById("pong-diff-btn");
  const menuHighscoresEl = document.getElementById("menu-highscores");
  const resetScoreBtn = document.getElementById("reset-score-btn");
  const resumeBtn = document.getElementById("resume-btn");
  const pauseRestartBtn = document.getElementById("pause-restart-btn");
  const pauseHubBtn = document.getElementById("pause-hub-btn");
  const restartBtn = document.getElementById("restart-btn");
  const gameoverHubBtn = document.getElementById("gameover-hub-btn");
  const gameoverResetBtn = document.getElementById("gameover-reset-btn");
  const finalScoreEl = document.getElementById("final-score");
  const finalLevelEl = document.getElementById("final-level");
  const finalBestEl = document.getElementById("final-best");

  // ---------------------------------------------------------------------------
  // Arena Constants & Strategic Spawn Points
  // ---------------------------------------------------------------------------
  const ARENA_X = 11.2;
  const PLAYER_Z_MIN = 2.0;
  const PLAYER_Z_MAX = 12.6;
  const PLAYER_MAX_HP = 100;

  const SPAWN_POINTS = [
    { id: "topLeft", x: -12.5, y: 4.0, z: -22 },
    { id: "midTopLeft", x: -6.2, y: 5.0, z: -24 },
    { id: "topCenter", x: 0.0, y: 5.5, z: -25 },
    { id: "midTopRight", x: 6.2, y: 5.0, z: -24 },
    { id: "topRight", x: 12.5, y: 4.0, z: -22 },
    { id: "flankLeft", x: -16.5, y: 2.5, z: -12 },
    { id: "flankRight", x: 16.5, y: 2.5, z: -12 },
  ];

  const POWERUP_META = {
    spread: { label: "SPREAD", color: 0x7dff5a, hex: "#7dff5a" },
    rapid: { label: "RAPID", color: 0xff6666, hex: "#ff6666" },
    shield: { label: "SHIELD", color: 0x66ccff, hex: "#66ccff" },
    repair: { label: "REPAIR", color: 0xffe066, hex: "#ffe066" },
  };

  // ---------------------------------------------------------------------------
  // Three.js Scene, Camera & Renderer Setup
  // ---------------------------------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060012);
  scene.fog = new THREE.FogExp2(0x09001a, 0.008);

  const camera = new THREE.PerspectiveCamera(
    52,
    window.innerWidth / window.innerHeight,
    0.1,
    180
  );
  camera.position.set(0, 31, 9.5);
  camera.lookAt(0, 0, -2.2);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
  } catch (err) {
    if (container) {
      container.innerHTML =
        '<div style="color:#ffd76a;padding:32px;text-align:center;font-family:sans-serif"><h2>WebGL Unavailable</h2><p>Please enable hardware acceleration or use a WebGL-capable browser (Chrome, Edge, Firefox).</p></div>';
    }
    throw err;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);

  const ambientLight = new THREE.AmbientLight(0xa07ce6, 1.05);
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(0xfff0cc, 1.45);
  keyLight.position.set(6, 28, 12);
  scene.add(keyLight);

  const magentaRim = new THREE.DirectionalLight(0xff44ee, 0.95);
  magentaRim.position.set(-16, 14, -20);
  scene.add(magentaRim);

  const goldUnder = new THREE.PointLight(0xffb833, 0.9, 50);
  goldUnder.position.set(0, 5, 10);
  scene.add(goldUnder);

  // Scene sub-groups so Shooter & Ping Pong switch cleanly
  const shooterGroup = new THREE.Group();
  const pongGroup = new THREE.Group();
  pongGroup.visible = false;
  scene.add(shooterGroup, pongGroup);

  // Shared Geometries & Materials
  const pinkGlowTex = createRadialGlowTexture(
    [
      [0, "rgba(255, 240, 255, 1)"],
      [0.35, "rgba(255, 80, 210, 0.85)"],
      [1, "rgba(180, 20, 140, 0)"],
    ],
    128
  );

  const GEO = {
    goldenBolt: new THREE.CylinderGeometry(0.11, 0.15, 1.85, 8),
    goldenBeam: new THREE.CylinderGeometry(0.14, 0.14, 3.2, 8),
    enemyBolt: new THREE.SphereGeometry(0.28, 10, 10),
    enemyBoltHalo: new THREE.SphereGeometry(0.44, 8, 8),
    missileBody: new THREE.ConeGeometry(0.22, 1.05, 8),
    particle: new THREE.OctahedronGeometry(0.2, 0),
    ring: new THREE.RingGeometry(0.35, 0.55, 24),
    powerupCore: new THREE.OctahedronGeometry(0.55, 0),
    powerupRing: new THREE.TorusGeometry(0.85, 0.07, 8, 24),
  };
  GEO.goldenBolt.rotateX(Math.PI / 2);
  GEO.goldenBeam.rotateX(Math.PI / 2);
  GEO.missileBody.rotateX(-Math.PI / 2);

  const MAT = {
    boltGold: new THREE.MeshBasicMaterial({ color: 0xffd24d }),
    boltSpread: new THREE.MeshBasicMaterial({ color: 0xffaa22 }),
    beamCore: new THREE.MeshBasicMaterial({
      color: 0xffdd66,
      transparent: true,
      opacity: 0.9,
    }),
    enemyBolt: new THREE.MeshBasicMaterial({ color: 0xff4455 }),
    enemyBoltMagenta: new THREE.MeshBasicMaterial({ color: 0xff44ee }),
    enemyBoltHalo: new THREE.MeshBasicMaterial({
      color: 0xff9933,
      transparent: true,
      opacity: 0.35,
    }),
    missilePink: new THREE.MeshBasicMaterial({ color: 0xff66cc }),
    missileTip: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };

  // ---------------------------------------------------------------------------
  // Deep Purple-Magenta Cosmic Nebula & Crescent Planet Backdrop (Shared)
  // ---------------------------------------------------------------------------
  const backdrop = {
    stars: null,
    starPositions: null,
    starCount: 750,
    nebulaPlanes: [],
    topPlanet: null,
    sideMoon: null,
  };

  function buildCosmicBackdrop() {
    const starGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(backdrop.starCount * 3);
    const colors = new Float32Array(backdrop.starCount * 3);
    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xffd8ff),
      new THREE.Color(0xffe7a8),
      new THREE.Color(0xc084fc),
    ];

    for (let i = 0; i < backdrop.starCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 68;
      positions[i * 3 + 1] = -8 - Math.random() * 24;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 60;
      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
    });
    backdrop.stars = new THREE.Points(starGeo, starMat);
    backdrop.starPositions = positions;
    scene.add(backdrop.stars);

    const nebulaTexA = createRadialGlowTexture(
      [
        [0, "rgba(190, 45, 220, 0.38)"],
        [0.45, "rgba(110, 20, 165, 0.2)"],
        [1, "rgba(20, 0, 40, 0)"],
      ],
      256
    );
    const nebulaTexB = createRadialGlowTexture(
      [
        [0, "rgba(235, 75, 195, 0.34)"],
        [0.5, "rgba(120, 25, 175, 0.15)"],
        [1, "rgba(15, 0, 35, 0)"],
      ],
      256
    );

    const cloudConfigs = [
      { x: 5, y: -14, z: -12, scale: 36, tex: nebulaTexB },
      { x: -8, y: -16, z: 6, scale: 32, tex: nebulaTexA },
      { x: 6, y: -15, z: 12, scale: 28, tex: nebulaTexA },
    ];
    for (const cfg of cloudConfigs) {
      const matOpts = {
        color: cfg.tex ? 0xffffff : 0x5b189a,
        transparent: true,
        opacity: cfg.tex ? 0.9 : 0.2,
        depthWrite: false,
      };
      if (cfg.tex) matOpts.map = cfg.tex;
      const mat = new THREE.MeshBasicMaterial(matOpts);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(cfg.scale, cfg.scale), mat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(cfg.x, cfg.y, cfg.z);
      scene.add(plane);
      backdrop.nebulaPlanes.push(plane);
    }

    const topPlanet = new THREE.Group();
    const planetSphere = new THREE.Mesh(
      new THREE.SphereGeometry(11.5, 32, 32),
      new THREE.MeshPhongMaterial({
        color: 0x260847,
        emissive: 0x16032b,
        shininess: 30,
      })
    );
    const planetRim = new THREE.Mesh(
      new THREE.RingGeometry(11.3, 12.1, 48),
      new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    planetRim.rotation.x = -Math.PI / 2.2;
    topPlanet.add(planetSphere, planetRim);
    topPlanet.position.set(-1.5, -18, -14);
    scene.add(topPlanet);
    backdrop.topPlanet = topPlanet;

    const sideMoon = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 20, 20),
      new THREE.MeshPhongMaterial({
        color: 0x7e22ce,
        emissive: 0x2a0845,
        shininess: 50,
      })
    );
    sideMoon.position.set(-13.5, -9, 2.5);
    scene.add(sideMoon);
    backdrop.sideMoon = sideMoon;

    // Classic 90s low-poly wireframe deep-space grid floor
    const retroGrid = new THREE.GridHelper(70, 26, 0x3b1f75, 0x160a33);
    retroGrid.position.set(0, -11.5, -2);
    scene.add(retroGrid);
  }

  function updateCosmicBackdrop(dt, speedBoost = 1) {
    const pos = backdrop.starPositions;
    const speed = (6.8 + state.level * 0.6) * speedBoost;
    for (let i = 0; i < backdrop.starCount; i++) {
      const idx = i * 3 + 2;
      pos[idx] += speed * dt;
      if (pos[idx] > 28) {
        pos[idx] = -28;
        pos[i * 3] = (Math.random() - 0.5) * 68;
      }
    }
    backdrop.stars.geometry.attributes.position.needsUpdate = true;

    if (backdrop.topPlanet) backdrop.topPlanet.rotation.y += 0.04 * dt;
    if (backdrop.sideMoon) backdrop.sideMoon.rotation.y += 0.12 * dt;
  }

  // ---------------------------------------------------------------------------
  // 3D Player Fighter & Enemy Meshes
  // ---------------------------------------------------------------------------
  function buildPlayerShip() {
    const root = new THREE.Group();

    const whiteMat = new THREE.MeshPhongMaterial({
      color: 0xf8fafc,
      emissive: 0x221c2c,
      shininess: 90,
      flatShading: true,
    });
    const orangeMat = new THREE.MeshPhongMaterial({
      color: 0xff8c1a,
      emissive: 0x4d1f00,
      shininess: 75,
      flatShading: true,
    });
    const redMat = new THREE.MeshPhongMaterial({
      color: 0xff3322,
      emissive: 0x550800,
      shininess: 90,
      flatShading: true,
    });
    const darkMetal = new THREE.MeshPhongMaterial({
      color: 0x475569,
      emissive: 0x0f172a,
      shininess: 60,
      flatShading: true,
    });

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.46, 2.1, 10), whiteMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -0.65;
    root.add(nose);

    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.48, 1.75), whiteMat);
    fuselage.position.z = 0.45;
    root.add(fuselage);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), darkMetal);
    tip.position.z = -1.62;
    root.add(tip);

    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), redMat);
    canopy.scale.set(0.85, 0.75, 1.55);
    canopy.position.set(0, 0.3, 0.15);
    root.add(canopy);

    const leftWing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 1.05), orangeMat);
    leftWing.position.set(-1.12, -0.02, 0.48);
    leftWing.rotation.y = 0.34;
    const rightWing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 1.05), orangeMat);
    rightWing.position.set(1.12, -0.02, 0.48);
    rightWing.rotation.y = -0.34;
    root.add(leftWing, rightWing);

    const leftFin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.72), orangeMat);
    leftFin.position.set(-0.9, 0.06, 1.08);
    leftFin.rotation.y = -0.25;
    const rightFin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.72), orangeMat);
    rightFin.position.set(0.9, 0.06, 1.08);
    rightFin.rotation.y = 0.25;
    root.add(leftFin, rightFin);

    const podGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.9, 8);
    podGeo.rotateX(Math.PI / 2);
    const leftPod = new THREE.Mesh(podGeo, darkMetal);
    leftPod.position.set(-1.05, 0.12, 0.15);
    const rightPod = new THREE.Mesh(podGeo, darkMetal);
    rightPod.position.set(1.05, 0.12, 0.15);
    root.add(leftPod, rightPod);

    const flameGeo = new THREE.ConeGeometry(0.22, 0.95, 8);
    flameGeo.rotateX(Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xffaa33 });
    const leftFlame = new THREE.Mesh(flameGeo, flameMat);
    leftFlame.position.set(-0.32, 0, 1.65);
    const rightFlame = new THREE.Mesh(flameGeo, flameMat);
    rightFlame.position.set(0.32, 0, 1.65);
    root.add(leftFlame, rightFlame);

    const shieldMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.95, 1),
      new THREE.MeshBasicMaterial({
        color: 0x66ccff,
        wireframe: true,
        transparent: true,
        opacity: 0.75,
      })
    );
    shieldMesh.visible = false;
    root.add(shieldMesh);

    return { root, leftFlame, rightFlame, shieldMesh };
  }

  function buildEnemyMesh(type) {
    const group = new THREE.Group();
    const materialsToFlash = [];

    const makeMat = (color, emissive = 0x111111, shininess = 80) => {
      const m = new THREE.MeshPhongMaterial({
        color,
        emissive,
        shininess,
        flatShading: true,
      });
      materialsToFlash.push({ mat: m, baseEmissive: emissive });
      return m;
    };

    if (type === "moth") {
      const thorax = new THREE.Mesh(
        new THREE.SphereGeometry(0.48, 12, 10),
        makeMat(0xa855f7, 0x3b0764)
      );
      thorax.scale.set(0.9, 0.65, 1.35);

      const coreGlow = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xf0abfc })
      );
      coreGlow.position.set(0, 0.16, 0.05);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 8, 8),
        makeMat(0xc4b5fd, 0x2e1065)
      );
      head.position.set(0, 0.06, 0.58);

      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff5522 });
      const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), eyeMat);
      leftEye.position.set(-0.14, 0.14, 0.74);
      const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), eyeMat);
      rightEye.position.set(0.14, 0.14, 0.74);

      const wingMat = makeMat(0xe2e8f0, 0x312e81, 100);
      const leftWingPivot = new THREE.Group();
      const lw = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.62), wingMat);
      lw.position.set(-0.55, 0.05, -0.05);
      lw.rotation.y = 0.28;
      leftWingPivot.add(lw);

      const rightWingPivot = new THREE.Group();
      const rw = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.62), wingMat);
      rw.position.set(0.55, 0.05, -0.05);
      rw.rotation.y = -0.28;
      rightWingPivot.add(rw);

      group.add(thorax, coreGlow, head, leftEye, rightEye, leftWingPivot, rightWingPivot);
      group.userData.wings = [leftWingPivot, rightWingPivot];
    } else if (type === "scarab") {
      const goldMat = makeMat(0xfacc15, 0x713f12, 120);
      const wingGoldMat = makeMat(0xfde047, 0x854d0e, 110);

      const shell = new THREE.Mesh(new THREE.SphereGeometry(0.68, 14, 12), goldMat);
      shell.scale.set(1.05, 0.65, 1.2);

      const ruby = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 0),
        new THREE.MeshBasicMaterial({ color: 0xff1e38 })
      );
      ruby.position.set(0, 0.42, -0.05);

      const leftPlate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 1.0), wingGoldMat);
      leftPlate.position.set(-0.68, 0.05, -0.05);
      leftPlate.rotation.y = 0.22;
      const rightPlate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 1.0), wingGoldMat);
      rightPlate.position.set(0.68, 0.05, -0.05);
      rightPlate.rotation.y = -0.22;

      const crownGroup = new THREE.Group();
      crownGroup.position.set(0, 0.25, 0.62);
      const crownMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
      for (const cx of [-0.22, 0, 0.22]) {
        const prong = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 6), crownMat);
        prong.rotation.x = Math.PI / 2;
        prong.position.set(cx, 0, 0.12);
        crownGroup.add(prong);
      }

      group.add(shell, ruby, leftPlate, rightPlate, crownGroup);
      group.userData.ruby = ruby;
    } else if (type === "bomber") {
      const body = new THREE.Mesh(
        new THREE.ConeGeometry(0.65, 1.9, 8),
        makeMat(0xf43f5e, 0x4c0519)
      );
      body.rotation.x = Math.PI / 2;
      const fins = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 0.14, 0.7),
        makeMat(0xfb923c, 0x431407)
      );
      const strobe = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe066 })
      );
      strobe.position.set(0, 0.2, 0.65);
      group.add(body, fins, strobe);
      group.userData.strobe = strobe;
    } else if (type === "cruiser") {
      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(2.5, 0.8, 2.1),
        makeMat(0x7c3aed, 0x2e1065)
      );
      const armor = new THREE.Mesh(
        new THREE.BoxGeometry(3.0, 0.35, 1.25),
        makeMat(0xf59e0b, 0x451a03)
      );
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xff3366 })
      );
      core.position.set(0, 0.45, 0.2);
      group.add(chassis, armor, core);
    } else if (type === "boss") {
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(2.1, 1),
        makeMat(0xfacc15, 0x713f12, 110)
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(3.6, 0.34, 10, 32),
        makeMat(0xa855f7, 0x3b0764)
      );
      ring.rotation.x = Math.PI / 2;

      const leftWing = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.22, 2.2),
        makeMat(0xe11d48, 0x4c0519)
      );
      leftWing.position.set(-3.7, 0, -0.2);
      leftWing.rotation.y = 0.25;

      const rightWing = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 0.22, 2.2),
        makeMat(0xe11d48, 0x4c0519)
      );
      rightWing.position.set(3.7, 0, -0.2);
      rightWing.rotation.y = -0.25;

      const rubyEye = new THREE.Mesh(
        new THREE.SphereGeometry(0.95, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0xff1e4d })
      );
      rubyEye.position.set(0, 0.85, 1.3);

      const bulbGeo = new THREE.SphereGeometry(0.28, 8, 8);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const b = new THREE.Mesh(
          bulbGeo,
          new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xffd76a : 0xff66ee })
        );
        b.position.set(Math.cos(a) * 3.6, 0, Math.sin(a) * 3.6);
        ring.add(b);
      }

      group.add(core, ring, leftWing, rightWing, rubyEye);
      group.userData.bossRing = ring;
    }

    return { group, materialsToFlash };
  }

  // ---------------------------------------------------------------------------
  // Formation Blueprints
  // ---------------------------------------------------------------------------
  function generateFormationSlots(levelNum) {
    const slots = [];
    const pattern = (levelNum - 1) % 4;

    if (levelNum === 1) {
      const outer = [
        [-4.2, -13.0], [4.2, -13.0],
        [-7.2, -11.4], [-1.8, -11.4], [1.8, -11.4], [7.2, -11.4],
        [-8.0, -8.8], [8.0, -8.8],
        [-6.0, -6.2], [6.0, -6.2],
        [-3.2, -4.0], [3.2, -4.0],
        [0.0, -2.5],
      ];
      const inner = [
        [-2.8, -9.2], [2.8, -9.2],
        [0.0, -6.8],
      ];
      outer.forEach(([x, z]) => slots.push({ type: "moth", tx: x, tz: z }));
      inner.forEach(([x, z]) => slots.push({ type: "scarab", tx: x, tz: z }));
      return slots;
    }

    if (pattern === 1 || levelNum === 2) {
      const outerMoths = [
        [-3.6, -13.8], [3.6, -13.8],
        [-6.6, -12.4], [0.0, -12.4], [6.6, -12.4],
        [-8.8, -10.2], [8.8, -10.2],
        [-7.8, -7.6], [7.8, -7.6],
        [-5.6, -5.2], [5.6, -5.2],
        [-2.8, -3.2], [2.8, -3.2],
        [0.0, -1.6],
      ];
      const innerScarabs = [
        [-4.0, -9.8], [0.0, -10.2], [4.0, -9.8],
        [-2.2, -7.4], [2.2, -7.4],
        [0.0, -5.0],
      ];
      outerMoths.forEach(([x, z]) => slots.push({ type: "moth", tx: x, tz: z }));
      innerScarabs.forEach(([x, z]) => slots.push({ type: "scarab", tx: x, tz: z }));
      return slots;
    }

    if (pattern === 2) {
      const moths = [
        [0, -14.2],
        [-3.2, -12.0], [3.2, -12.0],
        [-6.4, -9.8], [6.4, -9.8],
        [-6.4, -5.6], [6.4, -5.6],
        [-3.2, -3.4], [3.2, -3.4],
        [0, -1.8],
      ];
      const scarabs = [
        [0, -9.8], [-2.8, -7.6], [2.8, -7.6], [0, -5.4],
      ];
      const bombers = [[-9.2, -8.0], [9.2, -8.0]];
      moths.forEach(([x, z]) => slots.push({ type: "moth", tx: x, tz: z }));
      scarabs.forEach(([x, z]) => slots.push({ type: "scarab", tx: x, tz: z }));
      bombers.forEach(([x, z]) => slots.push({ type: "bomber", tx: x, tz: z }));
      return slots;
    }

    if (pattern === 3) {
      const moths = [
        [-7.6, -13.0], [-4.0, -11.5], [0, -13.2], [4.0, -11.5], [7.6, -13.0],
        [-8.4, -8.5], [8.4, -8.5],
        [-5.6, -4.4], [5.6, -4.4],
      ];
      const scarabs = [
        [-3.6, -8.4], [0, -8.4], [3.6, -8.4],
        [-2.0, -5.4], [2.0, -5.4],
      ];
      const heavy = [
        { type: "cruiser", tx: 0, tz: -10.8 },
        { type: "bomber", tx: -9.2, tz: -5.5 },
        { type: "bomber", tx: 9.2, tz: -5.5 },
      ];
      moths.forEach(([x, z]) => slots.push({ type: "moth", tx: x, tz: z }));
      scarabs.forEach(([x, z]) => slots.push({ type: "scarab", tx: x, tz: z }));
      heavy.forEach((h) => slots.push(h));
      return slots;
    }

    for (let row = 0; row < 3; row++) {
      for (let col = -3; col <= 3; col++) {
        if (Math.abs(col) === 0 && row === 2) continue;
        const type =
          row === 1 && Math.abs(col) <= 1
            ? "scarab"
            : row === 0 && Math.abs(col) === 3
            ? "bomber"
            : "moth";
        slots.push({ type, tx: col * 2.6, tz: -13.2 + row * 3.2 });
      }
    }
    slots.push({ type: "cruiser", tx: -4.5, tz: -14.2 });
    slots.push({ type: "cruiser", tx: 4.5, tz: -14.2 });
    return slots;
  }

  // ---------------------------------------------------------------------------
  // 3D Cosmic Ping Pong Setup & Physics State
  // ---------------------------------------------------------------------------
  const PONG = {
    halfW: 7.0,
    halfL: 11.0,
    netHeight: 0.85,
    ballRadius: 0.34,
    gravity: -30.0,
    winPoints: 7,
  };

  const PONG_DIFFICULTIES = [
    { name: "EASY", maxSpeed: 12.5, accel: 42, roundSpeed: 1.3, power: 15.8, spinScale: 0.45, smashRate: 0.25, adaptWeight: 0.3 },
    { name: "NORMAL", maxSpeed: 16.0, accel: 64, roundSpeed: 1.7, power: 17.4, spinScale: 0.75, smashRate: 0.6, adaptWeight: 0.65 },
    { name: "HARD", maxSpeed: 19.2, accel: 86, roundSpeed: 2.2, power: 18.8, spinScale: 1.0, smashRate: 1.0, adaptWeight: 0.9 },
    { name: "PRO 94", maxSpeed: 24.0, accel: 118, roundSpeed: 2.7, power: 21.0, spinScale: 1.25, smashRate: 1.0, adaptWeight: 1.0 },
  ];

  const pongVisual = {
    playerPaddle: null,
    botPaddle: null,
    ball: null,
    shadow: null,
    net: null,
  };

  const pongState = {
    difficultyIdx: 2, // Default: HARD
    playerPts: 0,
    botPts: 0,
    round: 1,
    rally: 0,
    serveTimer: 0,
    serveTo: "player",
    botMemory: loadBotMemory(),
    player: {
      x: 0,
      z: 9.8,
      vx: 0,
      vz: 0,
      smashTimer: 0,
      smashCooldown: 0,
      tiltZ: 0,
      tiltX: 0,
    },
    bot: {
      x: 0,
      z: -9.8,
      vx: 0,
      vz: 0,
      smashTimer: 0,
      tiltZ: 0,
    },
    ball: {
      x: 0,
      y: 2.2,
      z: -5.5,
      vx: 0,
      vy: 0,
      vz: 0,
      spinX: 0,
      spinZ: 0,
      lastHitter: null,
      bouncedOpponentHalf: false,
      bouncedPlayerHalfCount: 0,
      bouncedBotHalfCount: 0,
      trailTimer: 0,
    },
  };

  function buildPingPongArena() {
    // Table surface
    const tableBase = new THREE.Mesh(
      new THREE.BoxGeometry(PONG.halfW * 2, 0.45, PONG.halfL * 2),
      new THREE.MeshPhongMaterial({
        color: 0x1e1042,
        emissive: 0x0e0624,
        shininess: 85,
      })
    );
    tableBase.position.y = -0.24;
    pongGroup.add(tableBase);

    // Neon court border rails
    const railMatCyan = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const railMatPink = new THREE.MeshBasicMaterial({ color: 0xff44ee });
    const sideRailGeo = new THREE.BoxGeometry(0.18, 0.25, PONG.halfL * 2 + 0.3);
    const endRailGeo = new THREE.BoxGeometry(PONG.halfW * 2 + 0.3, 0.25, 0.18);

    const leftRail = new THREE.Mesh(sideRailGeo, railMatCyan);
    leftRail.position.set(-PONG.halfW, 0.08, 0);
    const rightRail = new THREE.Mesh(sideRailGeo, railMatCyan);
    rightRail.position.set(PONG.halfW, 0.08, 0);
    const topRail = new THREE.Mesh(endRailGeo, railMatPink);
    topRail.position.set(0, 0.08, -PONG.halfL);
    const botRail = new THREE.Mesh(endRailGeo, railMatPink);
    botRail.position.set(0, 0.08, PONG.halfL);
    const centerLine = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.04, PONG.halfL * 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })
    );
    centerLine.position.y = 0.01;
    // Crisp retro white court sidelines & service box markers
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.38 });
    const midCrossLine = new THREE.Mesh(new THREE.BoxGeometry(PONG.halfW * 2, 0.04, 0.08), lineMat);
    midCrossLine.position.set(0, 0.01, -5.5);
    const playerCrossLine = new THREE.Mesh(new THREE.BoxGeometry(PONG.halfW * 2, 0.04, 0.08), lineMat);
    playerCrossLine.position.set(0, 0.01, 5.5);
    pongGroup.add(leftRail, rightRail, topRail, botRail, centerLine, midCrossLine, playerCrossLine);

    // Translucent 3D Center Net
    const netMesh = new THREE.Mesh(
      new THREE.BoxGeometry(PONG.halfW * 2 + 0.5, PONG.netHeight, 0.1),
      new THREE.MeshBasicMaterial({
        color: 0x66e0ff,
        transparent: true,
        opacity: 0.42,
      })
    );
    netMesh.position.set(0, PONG.netHeight * 0.5, 0);
    const netTopCord = new THREE.Mesh(
      new THREE.BoxGeometry(PONG.halfW * 2 + 0.6, 0.1, 0.14),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
    );
    netTopCord.position.set(0, PONG.netHeight, 0);
    pongGroup.add(netMesh, netTopCord);
    pongVisual.net = netMesh;

    // Player & Bot 3D Paddles
    function makePaddle(colorHex, emissiveHex) {
      const pGroup = new THREE.Group();
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 0.36, 0.42),
        new THREE.MeshPhongMaterial({
          color: colorHex,
          emissive: emissiveHex,
          shininess: 110,
        })
      );
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(2.75, 0.14, 0.46),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      pGroup.add(blade, trim);
      return pGroup;
    }

    pongVisual.playerPaddle = makePaddle(0x22d3ee, 0x0e7490);
    pongVisual.playerPaddle.position.set(0, 0.55, 9.8);

    pongVisual.botPaddle = makePaddle(0xff3377, 0x700a30);
    pongVisual.botPaddle.position.set(0, 0.55, -9.8);

    // Ball & Table Shadow
    pongVisual.ball = new THREE.Mesh(
      new THREE.SphereGeometry(PONG.ballRadius, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xffe066 })
    );
    pongVisual.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(PONG.ballRadius * 1.15, 16),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.52,
      })
    );
    pongVisual.shadow.rotation.x = -Math.PI / 2;
    pongVisual.shadow.position.y = 0.03;

    pongGroup.add(
      pongVisual.playerPaddle,
      pongVisual.botPaddle,
      pongVisual.ball,
      pongVisual.shadow
    );
  }

  function solvePongShot(b, targetX, targetZ, speedZ, spinX, spinZ, minNetClearance = 0.55) {
    const dirZ = targetZ > b.z ? 1 : -1;
    const vz = dirZ * speedZ;
    const flightT = Math.max(0.28, Math.abs(targetZ - b.z) / (speedZ * 0.96));
    const effG = PONG.gravity + spinZ * 0.65;
    const vx = (targetX - b.x) / flightT - 0.5 * spinX * vz * flightT;
    let vy = (PONG.ballRadius - b.y - 0.5 * effG * flightT * flightT) / flightT;

    // Guarantee the ball arc clears the net height cleanly
    if (b.z * dirZ < 0) {
      const tNet = Math.max(0.06, Math.abs(0 - b.z) / (speedZ * 0.96));
      const yNet = b.y + vy * tNet + 0.5 * effG * tNet * tNet;
      const minNetY = PONG.netHeight + PONG.ballRadius + minNetClearance;
      if (yNet < minNetY) {
        vy += (minNetY - yNet) / tNet;
      }
    }

    b.vx = Math.max(-14.5, Math.min(14.5, vx));
    b.vy = Math.max(4.5, Math.min(22.0, vy));
    b.vz = vz;
    b.spinX = spinX;
    b.spinZ = spinZ;
  }

  function resetPongBall(serveTo = "player") {
    const b = pongState.ball;
    pongState.rally = 0;
    pongState.serveTimer = 0.75;
    pongState.serveTo = serveTo;

    b.x = (Math.random() - 0.5) * 3.0;
    b.y = 2.0;
    b.z = serveTo === "player" ? -8.5 : 8.5;
    const serveTargetX = (Math.random() - 0.5) * 6.5;
    const serveTargetZ = serveTo === "player" ? 5.8 : -5.8;
    const serveSpeed = 14.5 + pongState.round * 1.1;
    const serveSpinX = (Math.random() - 0.5) * 3.0;
    solvePongShot(b, serveTargetX, serveTargetZ, serveSpeed, serveSpinX, -1.5, 0.7);
    b.lastHitter = serveTo === "player" ? "bot" : "player";
    b.bouncedOpponentHalf = false;
    b.bouncedPlayerHalfCount = 0;
    b.bouncedBotHalfCount = 0;
    pongVisual.ball.material.color.setHex(0xffe066);
  }

  function awardPongPoint(winner, reasonText) {
    const mem = pongState.botMemory;
    if (winner === "player") {
      pongState.playerPts += 1;
      addScore(150 + pongState.rally * 35);
      sound.pongPoint(true);
      spawnScreenPopup(pongVisual.ball.position, `POINT! ${reasonText}`, "#7dff5a");
    } else {
      pongState.botPts += 1;
      // Reinforce whichever zone or shot type broke the player's defense
      if (mem.lastBotZone === "left") mem.leftMisses += 1;
      else if (mem.lastBotZone === "right") mem.rightMisses += 1;
      if (mem.lastBotShotType === "drop") mem.dropMisses += 1;
      sound.pongPoint(false);
      spawnScreenPopup(pongVisual.ball.position, `BOT POINT! ${reasonText}`, "#ff6699");
    }
    saveBotMemory(mem);

    updateHUD();

    const p = pongState.playerPts;
    const bot = pongState.botPts;
    const winDiff = Math.abs(p - bot) >= 2;
    if ((p >= PONG.winPoints || bot >= PONG.winPoints) && winDiff) {
      if (p > bot) {
        const roundBonus = 500 * pongState.round;
        addScore(roundBonus);
        pongState.round += 1;
        state.level = pongState.round;
        pongState.playerPts = 0;
        pongState.botPts = 0;
        sound.levelUp();
        showBanner(`ROUND CLEAR! +${roundBonus} • ROUND ${pongState.round}`);
        resetPongBall("player");
        updateHUD();
      } else {
        triggerGameOver("MATCH LOST");
      }
      return;
    }

    resetPongBall(winner === "player" ? "bot" : "player");
  }

  function updatePong(dt) {
    const pp = pongState.player;
    const bp = pongState.bot;
    const b = pongState.ball;

    // 1. Player Paddle Inertial Movement + Smash Action
    let moveX = 0;
    let moveZ = 0;
    if (keys["KeyA"] || keys["ArrowLeft"]) moveX -= 1;
    if (keys["KeyD"] || keys["ArrowRight"]) moveX += 1;
    if (keys["KeyW"] || keys["ArrowUp"]) moveZ -= 1;
    if (keys["KeyS"] || keys["ArrowDown"]) moveZ += 1;

    if (pointerActiveInPong) {
      // Smooth pointer tracking toward cursor world X/Z
      const dx = pointerWorldX - pp.x;
      const dz = pointerWorldZ - pp.z;
      pp.vx += (dx * 16 - pp.vx) * Math.min(1, dt * 16);
      pp.vz += (dz * 14 - pp.vz) * Math.min(1, dt * 14);
    } else {
      const accel = 115;
      const drag = 7.2;
      pp.vx += (moveX * accel - pp.vx * drag) * dt;
      pp.vz += (moveZ * accel - pp.vz * drag) * dt;
    }

    if (pp.smashCooldown > 0) pp.smashCooldown = Math.max(0, pp.smashCooldown - dt);
    if (pp.smashTimer > 0) pp.smashTimer = Math.max(0, pp.smashTimer - dt);

    if ((keys["Space"] || mouseFiring) && pp.smashCooldown <= 0) {
      pp.smashTimer = 0.22;
      pp.smashCooldown = 0.45;
      pp.vz -= 14; // Forward lunge into shot!
    }

    pp.x = Math.max(-PONG.halfW + 0.8, Math.min(PONG.halfW - 0.8, pp.x + pp.vx * dt));
    pp.z = Math.max(2.2, Math.min(PONG.halfL + 0.8, pp.z + pp.vz * dt));

    pp.tiltZ += (-pp.vx * 0.032 - pp.tiltZ) * Math.min(1, dt * 14);
    pp.tiltX += (pp.smashTimer > 0 ? -0.45 : pp.vz * 0.02 - pp.tiltX) * Math.min(1, dt * 14);

    pongVisual.playerPaddle.position.set(pp.x, pp.smashTimer > 0 ? 0.72 : 0.55, pp.z);
    pongVisual.playerPaddle.rotation.set(pp.tiltX, 0, pp.tiltZ);

    // 2. Pro Predictive AI Bot Paddle (Full Trajectory + Magnus Spin + Smash)
    function predictBallAtBot() {
      let sx = b.x;
      let sy = b.y;
      let sz = b.z;
      let svx = b.vx;
      let svy = b.vy;
      let svz = b.vz;
      const h = 0.025;
      for (let step = 0; step < 52; step++) {
        svx += b.spinX * svz * 0.045 * h;
        svy += (PONG.gravity + b.spinZ * 0.65) * h;
        const d = Math.pow(0.996, h * 60);
        svx *= d;
        svz *= d;
        sx += svx * h;
        sy += svy * h;
        sz += svz * h;
        if (Math.abs(sx) <= PONG.halfW + 0.15 && Math.abs(sz) <= PONG.halfL + 0.15 && sy <= PONG.ballRadius && svy < 0) {
          sy = PONG.ballRadius;
          svy = Math.max(6.2, -svy * 0.84);
          svx += b.spinX * 0.35;
        }
        if (sz <= -7.8 && sy > 1.25 && svz < 0) {
          return { x: sx, z: Math.max(-9.6, sz), canSmash: true };
        }
        if (sz <= -9.6) {
          return { x: sx, z: -9.8, canSmash: sy > 1.1 };
        }
      }
      return { x: sx, z: -9.8, canSmash: false };
    }

    const diff = PONG_DIFFICULTIES[pongState.difficultyIdx];
    const mem = pongState.botMemory;

    // Track where the player recovers shortly after striking the ball
    if (mem.pendingRecoveryTimer > 0) {
      mem.pendingRecoveryTimer -= dt;
      if (mem.pendingRecoveryTimer <= 0) {
        mem.recoveryXMean = mem.recoveryXMean * 0.72 + pp.x * 0.28;
      }
    }

    const adaptFactor = Math.min(1, mem.shotsObserved / 6) * diff.adaptWeight;
    const botMaxSpeed = diff.maxSpeed + pongState.round * diff.roundSpeed;
    const botAccel = diff.accel + pongState.round * 10;

    // Anticipate return lane from player's learned cross-court & side biases
    let anticipatedX = pp.x * 0.18;
    if (adaptFactor > 0.1) {
      const crossTarget = -pp.x * 0.65;
      const lineTarget = pp.x * 0.65;
      const patternX =
        crossTarget * mem.crossCourtRate + lineTarget * (1 - mem.crossCourtRate);
      anticipatedX = (patternX * 0.65 + mem.targetXMean * 0.35) * adaptFactor;
    }

    let targetBotX = Math.max(-4.5, Math.min(4.5, anticipatedX));
    let targetBotZ = mem.smashRate > 0.45 && adaptFactor > 0.4 ? -10.3 : -9.8;
    let botWantsSmash = false;

    if (b.vz < 0) {
      const pred = predictBallAtBot();
      targetBotX = Math.max(-PONG.halfW + 0.85, Math.min(PONG.halfW - 0.85, pred.x));
      targetBotZ = pred.z;
      botWantsSmash = pred.canSmash && Math.random() <= diff.smashRate;
    }

    const botDx = targetBotX - bp.x;
    const botDz = targetBotZ - bp.z;
    const desiredBotVx = Math.max(-botMaxSpeed, Math.min(botMaxSpeed, botDx * 11.5));
    const desiredBotVz = Math.max(-13, Math.min(13, botDz * 8.5));
    bp.vx += (desiredBotVx - bp.vx) * Math.min(1, (botAccel / botMaxSpeed) * dt);
    bp.vz += (desiredBotVz - bp.vz) * Math.min(1, dt * 8.5);
    bp.x = Math.max(-PONG.halfW + 0.85, Math.min(PONG.halfW - 0.85, bp.x + bp.vx * dt));
    bp.z = Math.max(-PONG.halfL - 0.4, Math.min(-2.5, bp.z + bp.vz * dt));
    bp.tiltZ += (-bp.vx * 0.032 - bp.tiltZ) * Math.min(1, dt * 13);
    const botTiltX = botWantsSmash && b.z < -4 ? 0.36 : bp.vz * 0.018;
    pongVisual.botPaddle.position.set(bp.x, botWantsSmash && b.z < -5 ? 0.68 : 0.55, bp.z);
    pongVisual.botPaddle.rotation.set(botTiltX, 0, bp.tiltZ);

    // 3. Ball Serve Delay
    if (pongState.serveTimer > 0) {
      pongState.serveTimer -= dt;
      pongVisual.ball.position.set(b.x, b.y, b.z);
      pongVisual.shadow.position.set(b.x, 0.03, b.z);
      return;
    }

    // 4. Ball Kinematics: Gravity + Magnus Curve Spin + Air Drag
    const prevZ = b.z;
    b.vx += b.spinX * b.vz * 0.045 * dt;
    b.vy += (PONG.gravity + b.spinZ * 0.65) * dt;
    const airDrag = Math.pow(0.996, dt * 60);
    b.vx *= airDrag;
    b.vz *= airDrag;

    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;

    // Spin-colored trail particles
    b.trailTimer += dt;
    if (b.trailTimer >= 0.025) {
      b.trailTimer = 0;
      const spd = Math.hypot(b.vx, b.vz);
      const trailColor = spd > 22 ? 0xff44ee : 0xffe066;
      const mat = new THREE.MeshBasicMaterial({
        color: trailColor,
        transparent: true,
        opacity: 0.7,
      });
      const dot = new THREE.Mesh(GEO.particle, mat);
      dot.position.set(b.x, b.y, b.z);
      dot.scale.setScalar(0.5);
      scene.add(dot);
      entities.particles.push({
        mesh: dot,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0.18,
        maxLife: 0.18,
      });
    }

    // Net Collision Check (crossing z = 0 below net height)
    if ((prevZ < 0 && b.z >= 0) || (prevZ > 0 && b.z <= 0)) {
      if (b.y < PONG.netHeight + PONG.ballRadius * 0.7 && Math.abs(b.x) <= PONG.halfW + 0.3) {
        sound.pongNet();
        spawnBurst(new THREE.Vector3(b.x, b.y, 0), 0x66e0ff, 8, 6, 0.6);
        b.vz = -b.vz * 0.32;
        b.vx *= 0.5;
        b.vy = Math.abs(b.vy) * 0.4 + 2.5;
        b.z = prevZ < 0 ? -0.25 : 0.25;
      }
    }

    // Table Surface Bounce
    const overTable =
      Math.abs(b.x) <= PONG.halfW + 0.15 && Math.abs(b.z) <= PONG.halfL + 0.15;
    if (overTable && b.y <= PONG.ballRadius && b.vy < 0) {
      b.y = PONG.ballRadius;
      b.vy = Math.max(6.2, -b.vy * 0.84);
      b.vx += b.spinX * 0.35;
      sound.pongTable();
      spawnShockwave(new THREE.Vector3(b.x, 0.04, b.z), 0x66e0ff, 1.4);

      if (b.z > 0) {
        b.bouncedPlayerHalfCount += 1;
        if (b.lastHitter === "bot") b.bouncedOpponentHalf = true;
        if (b.bouncedPlayerHalfCount >= 2) {
          awardPongPoint("bot", "DOUBLE BOUNCE");
          return;
        }
      } else {
        b.bouncedBotHalfCount += 1;
        if (b.lastHitter === "player") b.bouncedOpponentHalf = true;
        if (b.bouncedBotHalfCount >= 2) {
          awardPongPoint("player", "ACE!");
          return;
        }
      }
    }

    // Player Paddle Hit Check
    if (
      b.vz > 0 &&
      Math.abs(b.z - pp.z) < 0.78 &&
      Math.abs(b.x - pp.x) < 1.6 &&
      b.y < 2.5 &&
      b.y > -0.2
    ) {
      const isSmash = pp.smashTimer > 0;
      const offset = (b.x - pp.x) / 1.4;
      const baseSpeed = (isSmash ? 24.5 : 18.0) + Math.min(8, pongState.rally * 0.45);
      const targetX = Math.max(-6.4, Math.min(6.4, b.x + offset * 7.5 + pp.vx * 0.25));
      const targetZ = isSmash ? -6.2 : -7.4;
      const spinX = -pp.vx * 0.4 - offset * 2.5;
      const spinZ = isSmash ? -8.5 : -2.6;
      b.z = pp.z - 0.78;
      solvePongShot(b, targetX, targetZ, baseSpeed, spinX, spinZ, isSmash ? 0.35 : 0.6);

      // Observe player's shot tactics so the Bot learns & adapts
      const m = pongState.botMemory;
      const alpha = m.shotsObserved < 4 ? 0.38 : 0.22;
      m.shotsObserved += 1;
      m.targetXMean = m.targetXMean * (1 - alpha) + targetX * alpha;
      const isCrossCourt = b.x * targetX < -1.5 ? 1 : 0;
      m.crossCourtRate = m.crossCourtRate * (1 - alpha) + isCrossCourt * alpha;
      m.smashRate = m.smashRate * (1 - alpha) + (isSmash ? 1 : 0) * alpha;
      m.avgDepthZ = m.avgDepthZ * (1 - alpha) + pp.z * alpha;
      m.pendingRecoveryTimer = 0.35;

      b.lastHitter = "player";
      b.bouncedOpponentHalf = false;
      b.bouncedPlayerHalfCount = 0;
      b.bouncedBotHalfCount = 0;
      pongState.rally += 1;
      pongVisual.ball.material.color.setHex(isSmash ? 0xff55ee : 0xffe066);

      sound.pongPaddle(isSmash);
      spawnBurst(
        new THREE.Vector3(b.x, b.y, b.z),
        isSmash ? 0xff44ee : 0x22d3ee,
        isSmash ? 14 : 8,
        10,
        0.75
      );
      if (isSmash) {
        state.shakeTimer = 0.14;
        state.shakeIntensity = 0.25;
        spawnScreenPopup(pongVisual.ball.position, "SMASH!", "#ff66ee");
      }
      updateHUD();
    }

    // Bot Paddle Hit Check (Adaptive Tactical Counter + Guaranteed Net Clearance)
    if (
      b.vz < 0 &&
      Math.abs(b.z - bp.z) < 0.82 &&
      Math.abs(b.x - bp.x) < 1.65 &&
      b.y < 2.5 &&
      b.y > -0.2
    ) {
      const diff = PONG_DIFFICULTIES[pongState.difficultyIdx];
      const mem = pongState.botMemory;
      const adapt = Math.min(1, mem.shotsObserved / 5) * diff.adaptWeight;

      const isBotSmash = b.y > 1.18 && b.z > -9.2 && Math.random() <= diff.smashRate;

      // Predict where player will be at impact + factor in weak side & depth habits
      const predPlayerX = Math.max(
        -PONG.halfW,
        Math.min(PONG.halfW, pp.x + pp.vx * 0.32 * adapt + mem.recoveryXMean * 0.25 * adapt)
      );
      const leftScore =
        Math.abs(-4.8 - predPlayerX) + mem.leftMisses * 1.4 * adapt;
      const rightScore =
        Math.abs(4.8 - predPlayerX) + mem.rightMisses * 1.4 * adapt;
      const openSide =
        leftScore > rightScore + 0.4
          ? -1
          : rightScore > leftScore + 0.4
          ? 1
          : pp.x > 0
          ? -1
          : 1;

      // Tactical depth counter: drop shot vs deep camper, deep drive vs net rusher
      let shotType = "drive";
      let aimZ = isBotSmash ? 6.4 : 7.4;
      let botPower =
        (isBotSmash ? diff.power + 4.5 : diff.power) +
        pongState.round * 1.35 +
        Math.min(7, pongState.rally * 0.42);
      let tacticLabel = openSide < 0 ? "TARGETING LEFT" : "TARGETING RIGHT";

      if (!isBotSmash && adapt > 0.45 && mem.avgDepthZ > 9.35 && Math.random() < 0.38 * adapt + mem.dropMisses * 0.08) {
        shotType = "drop";
        aimZ = 4.2;
        botPower = Math.max(13.5, diff.power * 0.82);
        tacticLabel = "DROP VS DEEP CAMP";
      } else if (adapt > 0.45 && mem.avgDepthZ < 7.0) {
        shotType = "deep";
        aimZ = 8.9;
        botPower += 1.6;
        tacticLabel = "DEEP DRIVE VS RUSH";
      } else if (adapt > 0.5 && mem.crossCourtRate > 0.65) {
        tacticLabel = "READING CROSS-COURT";
      } else if (adapt > 0.5 && mem.smashRate > 0.5) {
        tacticLabel = "ANTI-SMASH DEFENSE";
      }

      const prevTactic = mem.activeTactic;
      mem.activeTactic = tacticLabel;
      mem.lastBotZone = openSide < 0 ? "left" : "right";
      mem.lastBotShotType = shotType;

      const aimX = openSide * (2.9 + Math.random() * 2.5);
      const chosenSpinX = openSide * -(2.2 + pongState.round * 0.45) * diff.spinScale;
      const chosenSpinZ =
        (isBotSmash ? -7.8 : shotType === "drop" ? -1.4 : -3.4 - pongState.round * 0.45) *
        diff.spinScale;

      b.z = bp.z + 0.78;
      solvePongShot(b, aimX, aimZ, botPower, chosenSpinX, chosenSpinZ, 0.72);
      b.lastHitter = "bot";
      b.bouncedOpponentHalf = false;
      b.bouncedPlayerHalfCount = 0;
      b.bouncedBotHalfCount = 0;
      pongState.rally += 1;
      pongVisual.ball.material.color.setHex(
        isBotSmash ? 0xff4477 : shotType === "drop" ? 0x66e0ff : 0xffe066
      );

      sound.pongPaddle(isBotSmash);
      spawnBurst(new THREE.Vector3(b.x, b.y, b.z), 0xff3377, isBotSmash ? 12 : 8, 9, 0.7);
      if (isBotSmash) {
        spawnScreenPopup(pongVisual.ball.position, "BOT SMASH!", "#ff5588");
      } else if (tacticLabel !== prevTactic && mem.shotsObserved >= 4) {
        spawnScreenPopup(pongVisual.ball.position, `ADAPT: ${tacticLabel}`, "#33e6ff");
      }
      updateHUD();
    }

    // Out-of-bounds Check
    if (b.y < -3.5 || Math.abs(b.z) > PONG.halfL + 4.5 || Math.abs(b.x) > PONG.halfW + 4.5) {
      if (b.lastHitter === "player") {
        if (b.bouncedOpponentHalf) {
          awardPongPoint("player", "WINNER!");
        } else {
          awardPongPoint("bot", "OUT!");
        }
      } else {
        if (b.bouncedOpponentHalf) {
          awardPongPoint("bot", "BOT WINNER");
        } else {
          awardPongPoint("player", "BOT OUT!");
        }
      }
      return;
    }

    pongVisual.ball.position.set(b.x, Math.max(0.1, b.y), b.z);
    pongVisual.shadow.visible = overTable && b.y > 0;
    pongVisual.shadow.position.set(b.x, 0.03, b.z);
    const shadowScale = Math.max(0.45, 1.15 - b.y * 0.12);
    pongVisual.shadow.scale.setScalar(shadowScale);
  }

  // ---------------------------------------------------------------------------
  // Game State & Player Object (Shooter)
  // ---------------------------------------------------------------------------
  const sound = new SoundFX();

  const state = {
    activeGame: "shooter", // "shooter" | "pong"
    mode: "start", // "start" | "playing" | "paused" | "gameover"
    score: 0,
    highScoreShooter: loadHighScore(SHOOTER_STORAGE_KEY),
    highScorePong: loadHighScore(PONG_STORAGE_KEY),
    level: 1,
    comboCount: 0,
    comboTimer: 0,
    shakeTimer: 0,
    shakeIntensity: 0,
    flashTimer: 0,
    bannerTimeout: null,
  };

  const playerVisual = buildPlayerShip();
  shooterGroup.add(playerVisual.root);

  const player = {
    x: 0,
    y: 0,
    z: 9.0,
    vx: 0,
    vz: 0,
    accel: 102,
    drag: 5.6,
    radius: 1.05,
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    invulnTimer: 0,
    fireCooldown: 0,
    missileCooldown: 0,
    spreadTimer: 0,
    rapidTimer: 0,
    shieldTimer: 0,
    shieldHits: 0,
    bankAngle: 0,
    pitchAngle: 0,
    yawAngle: 0,
    recoilZ: 0,
  };

  const entities = {
    playerBullets: [],
    homingMissiles: [],
    enemyBullets: [],
    enemies: [],
    powerups: [],
    particles: [],
    rings: [],
  };

  const wave = {
    formationQueue: [],
    totalToSpawn: 0,
    spawned: 0,
    killed: 0,
    bossActive: false,
    waitingNextLevel: false,
    betweenLevelTimer: 0,
    lastSpawnPointIdx: -1,
    swayTime: 0,
    spawnTimer: new Timer(0.22, null, true),
    diveTimer: new Timer(1.75, null, true),
  };

  const keys = Object.create(null);
  let mouseFiring = false;
  let pointerActiveInPong = false;
  let pointerWorldX = 0;
  let pointerWorldZ = 9.8;

  // ---------------------------------------------------------------------------
  // UI & Visual Feedback Helpers
  // ---------------------------------------------------------------------------
  function showBanner(text) {
    bannerEl.textContent = text;
    bannerEl.classList.remove("hidden", "show");
    void bannerEl.offsetWidth;
    bannerEl.classList.add("show");
    if (state.bannerTimeout) clearTimeout(state.bannerTimeout);
    state.bannerTimeout = setTimeout(() => {
      bannerEl.classList.add("hidden");
      bannerEl.classList.remove("show");
    }, 2200);
  }

  function spawnScreenPopup(worldPos, text, color = "#ffd76a") {
    const v = worldPos.clone().project(camera);
    if (v.z > 1) return;
    while (popupsEl.children.length >= 8) {
      popupsEl.removeChild(popupsEl.children[0]);
    }
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    const el = document.createElement("div");
    el.className = "popup-msg";
    el.textContent = text;
    el.style.left = `${Math.max(40, Math.min(window.innerWidth - 40, x))}px`;
    el.style.top = `${Math.max(50, Math.min(window.innerHeight - 50, y))}px`;
    el.style.color = color;
    popupsEl.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 750);
  }

  function currentBestScore() {
    return state.activeGame === "pong" ? state.highScorePong : state.highScoreShooter;
  }

  function updateDifficultyUI() {
    const diffName = PONG_DIFFICULTIES[pongState.difficultyIdx].name;
    if (pongDiffBtn) pongDiffBtn.textContent = `${diffName} [F]`;
    if (pongDiffBadgeEl) pongDiffBadgeEl.textContent = diffName;
  }

  function updateMenuHighScoresUI() {
    if (menuHighscoresEl) {
      menuHighscoresEl.textContent = `HI-SCORE — SWARM: ${state.highScoreShooter} | PONG: ${state.highScorePong}`;
    }
  }

  function cyclePongDifficulty() {
    pongState.difficultyIdx = (pongState.difficultyIdx + 1) % PONG_DIFFICULTIES.length;
    const diffName = PONG_DIFFICULTIES[pongState.difficultyIdx].name;
    updateDifficultyUI();
    sound.unlock();
    sound.powerup();
    if (state.mode === "playing" && state.activeGame === "pong") {
      showBanner(`CPU DIFFICULTY: ${diffName}`);
      updateHUD();
    }
  }

  function resetHighScores() {
    clearStoredHighScores();
    state.highScoreShooter = 0;
    state.highScorePong = 0;
    pongState.botMemory = createDefaultBotMemory();
    highEl.textContent = "0";
    finalBestEl.textContent = "0";
    updateMenuHighScoresUI();
    sound.unlock();
    sound.shieldBlock();
    if (state.mode === "playing" || state.mode === "gameover") {
      showBanner("HI-SCORES & BOT MEMORY CLEARED!");
    }
  }

  function updateHUD() {
    scoreEl.textContent = String(state.score);
    levelEl.textContent = String(state.level);
    highEl.textContent = String(currentBestScore());

    if (state.activeGame === "pong") {
      hpWrapEl.classList.add("hidden");
      weaponBoxEl.classList.add("hidden");
      bossHudEl.classList.add("hidden");
      pongHudEl.classList.remove("hidden");
      comboEl.classList.add("hidden");
      waveInfoEl.textContent = `• ROUND ${pongState.round}`;
      pongPlayerPtsEl.textContent = String(pongState.playerPts);
      pongBotPtsEl.textContent = String(pongState.botPts);
      updateDifficultyUI();
      const tactic = pongState.botMemory.shotsObserved >= 3
        ? `BOT: ${pongState.botMemory.activeTactic}`
        : "BOT: LEARNING YOUR STYLE";
      pongRallyEl.textContent =
        pongState.rally > 1
          ? `RALLY x${pongState.rally} • ${tactic} • F: DIFF`
          : `FIRST TO ${PONG.winPoints} • ${tactic} • F: DIFF`;
      return;
    }

    pongHudEl.classList.add("hidden");
    hpWrapEl.classList.remove("hidden");
    weaponBoxEl.classList.remove("hidden");

    const pct = Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100));
    hpFillEl.style.width = `${pct.toFixed(1)}%`;
    hpTextEl.textContent = `${Math.ceil(player.hp)}/${player.maxHp}`;

    if (state.comboCount >= 2 && state.comboTimer > 0) {
      const mult = Math.min(4, 1 + Math.floor(state.comboCount / 3));
      comboEl.textContent = `x${mult} (${state.comboCount})`;
      comboEl.classList.remove("hidden");
    } else {
      comboEl.classList.add("hidden");
    }

    if (wave.bossActive) {
      waveInfoEl.textContent = "BOSS";
    } else {
      const remaining = Math.max(0, wave.totalToSpawn - wave.killed);
      waveInfoEl.textContent = `• ${remaining} LEFT`;
    }

    const parts = [];
    if (player.spreadTimer > 0) parts.push(`SPREAD (${Math.ceil(player.spreadTimer)}s)`);
    if (player.rapidTimer > 0) parts.push(`RAPID (${Math.ceil(player.rapidTimer)}s)`);
    if (player.shieldTimer > 0 && player.shieldHits > 0) {
      parts.push(`SHIELD [${player.shieldHits}]`);
    }
    weaponNameEl.textContent = parts.length ? parts.join(" + ") : "HYPER GOLD";
  }

  function updateBossHUD(boss) {
    if (!boss || !boss.alive) {
      bossHudEl.classList.add("hidden");
      return;
    }
    bossHudEl.classList.remove("hidden");
    bossNameEl.textContent = `HIVE QUEEN DREADNOUGHT LV.${state.level}`;
    const pct = Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100));
    bossHpFillEl.style.width = `${pct.toFixed(1)}%`;
  }

  // ---------------------------------------------------------------------------
  // Particle & Shockwave Effects (with realistic angular spin & air drag)
  // ---------------------------------------------------------------------------
  function spawnBurst(pos, color, count = 14, speed = 11, scale = 1) {
    const cappedCount = Math.min(count, Math.max(2, 140 - entities.particles.length));
    for (let i = 0; i < cappedCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(GEO.particle, mat);
      mesh.position.copy(pos);
      mesh.scale.setScalar(scale * (0.6 + Math.random() * 0.9));
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI;
      const spd = speed * (0.4 + Math.random() * 0.85);
      scene.add(mesh);
      entities.particles.push({
        mesh,
        mat,
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd,
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        rx: (Math.random() - 0.5) * 12,
        ry: (Math.random() - 0.5) * 12,
        life: 0.3 + Math.random() * 0.38,
        maxLife: 0.68,
      });
    }
  }

  function spawnShockwave(pos, color, maxScale = 4.2) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(GEO.ring, mat);
    mesh.position.copy(pos);
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh);
    entities.rings.push({
      mesh,
      mat,
      age: 0,
      duration: 0.36,
      maxScale,
    });
  }

  // ---------------------------------------------------------------------------
  // Enemy Spawning System (Hardcore Scaling + Curved Flight Paths)
  // ---------------------------------------------------------------------------
  function pickSpawnPointForTarget(tx) {
    let candidates = [2];
    if (tx < -4) candidates = [0, 1, 5];
    else if (tx > 4) candidates = [3, 4, 6];
    else candidates = [1, 2, 3];

    let idx = candidates[Math.floor(Math.random() * candidates.length)];
    if (candidates.length > 1 && idx === wave.lastSpawnPointIdx) {
      idx = candidates[(candidates.indexOf(idx) + 1) % candidates.length];
    }
    wave.lastSpawnPointIdx = idx;
    return SPAWN_POINTS[idx];
  }

  function createEnemy(type, spawnPoint, targetX = 0, targetZ = -8) {
    const lvl = state.level;
    const { group, materialsToFlash } = buildEnemyMesh(type);

    group.position.set(spawnPoint.x, spawnPoint.y || 0, spawnPoint.z);
    shooterGroup.add(group);

    let hp = 3;
    let speed = 14;
    let radius = 1.05;
    let score = 120;
    let fireInterval = 2.1;
    let collisionDamage = 28;

    if (type === "moth") {
      hp = 4 + Math.floor(lvl * 0.7);
      speed = 15.5;
      radius = 0.98;
      score = 140;
      fireInterval = Math.max(0.95, 1.9 - lvl * 0.12);
    } else if (type === "scarab") {
      hp = 8 + Math.floor(lvl * 1.1);
      speed = 13.5;
      radius = 1.15;
      score = 290;
      fireInterval = Math.max(0.85, 1.6 - lvl * 0.1);
      collisionDamage = 35;
    } else if (type === "bomber") {
      hp = 5 + Math.floor(lvl * 0.8);
      speed = 16.0;
      radius = 1.1;
      score = 260;
      fireInterval = Math.max(0.95, 1.75 - lvl * 0.1);
      collisionDamage = 38;
    } else if (type === "cruiser") {
      hp = 16 + Math.floor(lvl * 1.6);
      speed = 10.5;
      radius = 1.7;
      score = 450;
      fireInterval = Math.max(0.85, 1.5 - lvl * 0.08);
      collisionDamage = 44;
    } else if (type === "boss") {
      const bossTier = Math.max(1, Math.floor(lvl / 5));
      hp = 160 + (bossTier - 1) * 90;
      speed = 7.4 + bossTier * 0.8;
      radius = 3.9;
      score = 2400 + lvl * 350;
      fireInterval = Math.max(0.52, 0.98 - bossTier * 0.1);
      collisionDamage = 50;
    }

    // Bezier control point for smooth curved swoop entry
    const ctrlX = (spawnPoint.x + targetX) * 0.5 + (spawnPoint.x < 0 ? -4.5 : 4.5);
    const ctrlZ = (spawnPoint.z + targetZ) * 0.5 + 3.0;

    const enemy = {
      id: Math.random(),
      type,
      isBoss: type === "boss",
      isMinion: false,
      alive: true,
      mesh: group,
      materialsToFlash,
      hitFlash: 0,
      hp,
      maxHp: hp,
      speed,
      radius,
      score,
      collisionDamage,
      behavior: type === "boss" ? "boss" : "entering",
      spawnX: spawnPoint.x,
      spawnY: spawnPoint.y || 0,
      spawnZ: spawnPoint.z,
      ctrlX,
      ctrlZ,
      enterT: 0,
      enterDuration: 1.05 + Math.random() * 0.35,
      slotX: targetX,
      slotZ: targetZ,
      recoilX: 0,
      recoilZ: 0,
      age: 0,
      phaseOffset: Math.random() * Math.PI * 2,
      fireTimer: new Timer(fireInterval, null, true),
      diveVx: 0,
      diveVz: 0,
      divePhase: 0,
      diveShotFired: false,
      bossPhase: 0,
      bossSweepDir: 1,
      minionTimer: new Timer(4.4, null, true),
    };

    enemy.fireTimer.elapsed = Math.random() * fireInterval * 0.7;
    entities.enemies.push(enemy);
    if (enemy.isBoss) updateBossHUD(enemy);
    return enemy;
  }

  function spawnWaveTick() {
    if (state.mode !== "playing" || state.activeGame !== "shooter" || wave.bossActive) return;
    if (wave.formationQueue.length === 0) return;

    const batch = Math.min(2, wave.formationQueue.length);
    for (let i = 0; i < batch; i++) {
      const slot = wave.formationQueue.shift();
      const sp = pickSpawnPointForTarget(slot.tx);
      createEnemy(slot.type, sp, slot.tx, slot.tz);
      wave.spawned += 1;
    }
  }

  function triggerDiveAttack() {
    if (state.mode !== "playing" || state.activeGame !== "shooter" || wave.bossActive) return;
    const candidates = entities.enemies.filter(
      (e) => e.alive && e.behavior === "formation" && !e.isBoss
    );
    if (candidates.length === 0) return;

    const diveCount = Math.min(
      candidates.length,
      state.level >= 4 ? 3 : state.level >= 2 ? 2 : 1
    );
    for (let i = 0; i < diveCount; i++) {
      const idx = Math.floor(Math.random() * candidates.length);
      const diver = candidates.splice(idx, 1)[0];
      if (!diver) break;
      diver.behavior = "diving";
      diver.divePhase = 0;
      diver.diveShotFired = false;

      // Predict player's lateral velocity for aggressive dive intercept!
      const leadX = Math.max(-ARENA_X, Math.min(ARENA_X, player.x + player.vx * 0.32));
      const dx = leadX - diver.mesh.position.x;
      const dz = Math.max(6, player.z - diver.mesh.position.z);
      const len = Math.hypot(dx, dz) || 1;
      const diveSpeed =
        (diver.type === "bomber" ? 23 : 17.5) + Math.min(7, state.level * 0.55);
      diver.diveVx = (dx / len) * diveSpeed;
      diver.diveVz = (dz / len) * diveSpeed;
    }
  }

  function setupLevel(levelNum) {
    state.level = levelNum;
    wave.killed = 0;
    wave.spawned = 0;
    wave.waitingNextLevel = false;
    wave.betweenLevelTimer = 0;
    wave.swayTime = 0;

    const isBossLevel = levelNum % 5 === 0;
    wave.bossActive = isBossLevel;

    if (isBossLevel) {
      wave.formationQueue = [];
      wave.totalToSpawn = 1;
      wave.spawnTimer.stop();
      wave.diveTimer.stop();
      createEnemy("boss", SPAWN_POINTS[2], 0, -10.5);
      wave.spawned = 1;
      sound.bossWarning();
      showBanner(`LEVEL ${levelNum} — HIVE QUEEN!`);
    } else {
      wave.formationQueue = generateFormationSlots(levelNum);
      wave.totalToSpawn = wave.formationQueue.length;
      const spawnDelay = Math.max(0.11, 0.24 - levelNum * 0.015);
      wave.spawnTimer.setDuration(spawnDelay);
      wave.spawnTimer.reset(true);
      wave.spawnTimer.elapsed = spawnDelay;

      const diveDelay = Math.max(0.75, 1.5 - levelNum * 0.12);
      wave.diveTimer.setDuration(diveDelay);
      wave.diveTimer.reset(true);

      bossHudEl.classList.add("hidden");
      showBanner(`LEVEL ${levelNum}`);
    }

    updateHUD();
  }

  // ---------------------------------------------------------------------------
  // Golden Multi-Stream Beams, Bolts & Curving Pink Homing Missiles
  // ---------------------------------------------------------------------------
  function spawnPlayerBolt(x, z, vx = 0, isBeam = false, isSpread = false) {
    const geo = isBeam ? GEO.goldenBeam : GEO.goldenBolt;
    const mat = isBeam ? MAT.beamCore : isSpread ? MAT.boltSpread : MAT.boltGold;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 0, z);
    if (vx !== 0) {
      mesh.rotation.y = Math.atan2(-vx, 58);
    }
    shooterGroup.add(mesh);
    entities.playerBullets.push({
      mesh,
      vx,
      vz: -58,
      damage: isBeam ? 0.72 : 0.58,
      radius: isBeam ? 0.44 : 0.35,
      alive: true,
    });
  }

  function spawnHomingMissile(side) {
    const startX = player.x + side * 1.1;
    const startZ = player.z - 0.1;
    const group = new THREE.Group();

    const body = new THREE.Mesh(GEO.missileBody, MAT.missilePink);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), MAT.missileTip);
    tip.position.z = -0.35;
    group.add(body, tip);

    if (pinkGlowTex) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: pinkGlowTex,
          color: 0xff99ee,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
        })
      );
      sprite.scale.set(1.5, 1.5, 1);
      sprite.position.z = 0.45;
      group.add(sprite);
    }

    group.position.set(startX, 0, startZ);
    shooterGroup.add(group);

    entities.homingMissiles.push({
      mesh: group,
      vx: side * 11.5 + player.vx * 0.25,
      vz: -12.0,
      speed: 18,
      maxSpeed: 33,
      damage: 2.0,
      radius: 0.58,
      age: 0,
      trailTimer: 0,
      alive: true,
    });
  }

  function firePlayerWeapons() {
    const isRapid = player.rapidTimer > 0;
    const isSpread = player.spreadTimer > 0;
    player.fireCooldown = isRapid ? 0.075 : 0.135;
    player.recoilZ = Math.min(0.24, player.recoilZ + 0.07);

    spawnPlayerBolt(player.x - 0.22, player.z - 1.5, player.vx * 0.06, true, false);
    spawnPlayerBolt(player.x + 0.22, player.z - 1.5, player.vx * 0.06, true, false);
    spawnPlayerBolt(player.x - 0.72, player.z - 0.9, player.vx * 0.08, false, false);
    spawnPlayerBolt(player.x + 0.72, player.z - 0.9, player.vx * 0.08, false, false);

    if (isSpread) {
      spawnPlayerBolt(player.x - 1.15, player.z - 0.6, -7.5, false, true);
      spawnPlayerBolt(player.x + 1.15, player.z - 0.6, 7.5, false, true);
      spawnPlayerBolt(player.x - 1.45, player.z - 0.4, -15.0, false, true);
      spawnPlayerBolt(player.x + 1.45, player.z - 0.4, 15.0, false, true);
    }

    sound.laser(isRapid);

    if (player.missileCooldown <= 0) {
      player.missileCooldown = isRapid ? 0.46 : 0.78;
      spawnHomingMissile(-1);
      spawnHomingMissile(1);
      sound.missile();
    }
  }

  function spawnEnemyBolt(x, z, vx, vz, damage = 18, magenta = false) {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      GEO.enemyBolt,
      magenta ? MAT.enemyBoltMagenta : MAT.enemyBolt
    );
    const halo = new THREE.Mesh(GEO.enemyBoltHalo, MAT.enemyBoltHalo);
    group.add(core, halo);
    group.position.set(x, 0, z);
    shooterGroup.add(group);
    entities.enemyBullets.push({
      mesh: group,
      vx,
      vz,
      damage,
      radius: 0.44,
      alive: true,
    });
  }

  function spawnPowerUp(pos, forcedType = null) {
    const types = ["spread", "rapid", "shield", "repair"];
    const type =
      forcedType ||
      (player.hp < 45 && Math.random() < 0.3
        ? "repair"
        : types[Math.floor(Math.random() * types.length)]);
    const meta = POWERUP_META[type];

    const group = new THREE.Group();
    const core = new THREE.Mesh(
      GEO.powerupCore,
      new THREE.MeshBasicMaterial({ color: meta.color })
    );
    const ring = new THREE.Mesh(
      GEO.powerupRing,
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    ring.rotation.x = Math.PI / 2;
    group.add(core, ring);
    group.position.set(
      Math.max(-ARENA_X + 0.8, Math.min(ARENA_X - 0.8, pos.x)),
      0,
      pos.z
    );
    shooterGroup.add(group);

    entities.powerups.push({
      type,
      mesh: group,
      core,
      ring,
      vz: 7.4,
      radius: 1.05,
      alive: true,
    });
  }

  function collectPowerUp(p) {
    if (!p.alive) return;
    p.alive = false;
    shooterGroup.remove(p.mesh);

    const meta = POWERUP_META[p.type];
    sound.powerup();
    spawnBurst(p.mesh.position, meta.color, 16, 9, 0.9);
    spawnScreenPopup(p.mesh.position, `${meta.label}!`, meta.hex);

    if (p.type === "spread") {
      player.spreadTimer = Math.max(player.spreadTimer, 10);
    } else if (p.type === "rapid") {
      player.rapidTimer = Math.max(player.rapidTimer, 8.5);
    } else if (p.type === "shield") {
      player.shieldTimer = 10;
      player.shieldHits = 2;
    } else if (p.type === "repair") {
      player.hp = Math.min(player.maxHp, player.hp + 28);
    }

    addScore(75);
    updateHUD();
  }

  // ---------------------------------------------------------------------------
  // Robust Damage Mechanics (Player & Enemies)
  // ---------------------------------------------------------------------------
  function addScore(points) {
    state.score += Math.round(points);
    if (state.activeGame === "pong") {
      if (state.score > state.highScorePong) {
        state.highScorePong = state.score;
        saveHighScore(PONG_STORAGE_KEY, state.highScorePong);
      }
    } else {
      if (state.score > state.highScoreShooter) {
        state.highScoreShooter = state.score;
        saveHighScore(SHOOTER_STORAGE_KEY, state.highScoreShooter);
      }
    }
  }

  function damagePlayer(rawAmount) {
    if (state.mode !== "playing" || state.activeGame !== "shooter" || player.hp <= 0) {
      return false;
    }
    if (player.invulnTimer > 0) return false;

    const amount = Math.max(0, Number(rawAmount) || 0);
    if (amount <= 0) return false;

    if (player.shieldTimer > 0 && player.shieldHits > 0) {
      player.shieldHits -= 1;
      player.invulnTimer = 0.45;
      sound.shieldBlock();
      spawnBurst(playerVisual.root.position, 0x66ccff, 18, 11, 1.0);
      spawnShockwave(playerVisual.root.position, 0x66ccff, 3.6);
      spawnScreenPopup(playerVisual.root.position, "SHIELD BLOCK!", "#66ccff");
      if (player.shieldHits <= 0) {
        player.shieldTimer = 0;
      }
      updateHUD();
      return false;
    }

    player.hp = Math.max(0, player.hp - amount);
    player.invulnTimer = 0.55;
    state.comboCount = 0;
    state.comboTimer = 0;
    state.shakeTimer = 0.3;
    state.shakeIntensity = 0.55;
    state.flashTimer = 0.22;

    damageFlashEl.classList.add("active");
    sound.playerHit();
    spawnBurst(playerVisual.root.position, 0xff4466, 16, 11, 1.0);
    spawnScreenPopup(playerVisual.root.position, `-${amount} HULL`, "#ff5577");

    if (player.hp <= 0) {
      triggerGameOver("GAME OVER");
    } else {
      updateHUD();
    }
    return true;
  }

  function damageEnemy(enemy, rawAmount, hitPos, knockVx = 0, knockVz = -0.35) {
    if (!enemy || !enemy.alive) return false;
    const amount = Math.max(0, Number(rawAmount) || 0);
    if (amount <= 0) return false;

    enemy.hp = Math.max(0, enemy.hp - amount);
    enemy.hitFlash = 0.08;
    for (const entry of enemy.materialsToFlash) {
      entry.mat.emissive.setHex(0xffffff);
    }

    // Spring-damped hit recoil on non-boss enemies
    if (!enemy.isBoss) {
      enemy.recoilX += knockVx * 0.08;
      enemy.recoilZ += knockVz;
    } else {
      updateBossHUD(enemy);
    }

    if (hitPos) {
      spawnBurst(hitPos, 0xffee55, 5, 8, 0.7);
    }

    if (enemy.hp <= 0) {
      killEnemy(enemy);
    } else {
      sound.hit();
    }
    return true;
  }

  function killEnemy(enemy) {
    if (!enemy || !enemy.alive) return;
    enemy.alive = false;
    shooterGroup.remove(enemy.mesh);

    const pos = enemy.mesh.position.clone();
    const isBig = enemy.isBoss || enemy.type === "cruiser" || enemy.type === "scarab";
    sound.explode(enemy.isBoss || enemy.type === "cruiser");

    const explosionColor = enemy.isBoss
      ? 0xffd76a
      : enemy.type === "scarab"
      ? 0xfacc15
      : enemy.type === "moth"
      ? 0xd946ef
      : 0xff5533;

    spawnBurst(
      pos,
      explosionColor,
      enemy.isBoss ? 50 : isBig ? 22 : 14,
      enemy.isBoss ? 16 : 11,
      enemy.isBoss ? 1.4 : 1.0
    );
    spawnShockwave(pos, explosionColor, enemy.isBoss ? 10 : isBig ? 4.5 : 3.2);

    if (enemy.isBoss) {
      state.shakeTimer = 0.65;
      state.shakeIntensity = 0.75;
      wave.bossActive = false;
      updateBossHUD(null);
      spawnPowerUp(new THREE.Vector3(pos.x - 1.6, 0, pos.z), "spread");
      spawnPowerUp(new THREE.Vector3(pos.x + 1.6, 0, pos.z), "shield");
      player.hp = Math.min(player.maxHp, player.hp + 15);
    } else {
      const dropChance =
        enemy.type === "cruiser" ? 0.34 : enemy.type === "scarab" ? 0.18 : 0.09;
      if (Math.random() < dropChance) {
        spawnPowerUp(pos);
      }
    }

    state.comboCount += 1;
    state.comboTimer = 2.6;
    const mult = Math.min(4, 1 + Math.floor(state.comboCount / 3));
    const pts = enemy.score * mult;
    addScore(pts);

    const popupText = mult > 1 ? `+${pts} x${mult}!` : `+${pts}`;
    spawnScreenPopup(pos, popupText, mult > 1 ? "#ff9df5" : "#ffd76a");

    if (!enemy.isMinion) {
      wave.killed += 1;
    }

    updateHUD();
    checkWaveCompletion();
  }

  function checkWaveCompletion() {
    if (state.mode !== "playing" || state.activeGame !== "shooter" || wave.waitingNextLevel) return;
    if (wave.bossActive) return;

    const activeEnemies = entities.enemies.some((e) => e.alive);
    if (wave.formationQueue.length === 0 && !activeEnemies) {
      wave.waitingNextLevel = true;
      wave.betweenLevelTimer = 2.0;
      const clearBonus = 300 + state.level * 120;
      addScore(clearBonus);
      player.hp = Math.min(player.maxHp, player.hp + 5);
      sound.levelUp();
      showBanner(`LEVEL ${state.level} CLEAR! +${clearBonus}`);
      updateHUD();
    }
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: Start Shooter, Start Ping Pong, Pause, Resume, Arcade Hub
  // ---------------------------------------------------------------------------
  function clearDynamicEntities() {
    for (const b of entities.playerBullets) shooterGroup.remove(b.mesh);
    for (const m of entities.homingMissiles) shooterGroup.remove(m.mesh);
    for (const b of entities.enemyBullets) shooterGroup.remove(b.mesh);
    for (const e of entities.enemies) shooterGroup.remove(e.mesh);
    for (const p of entities.powerups) shooterGroup.remove(p.mesh);
    for (const p of entities.particles) scene.remove(p.mesh);
    for (const r of entities.rings) scene.remove(r.mesh);

    entities.playerBullets.length = 0;
    entities.homingMissiles.length = 0;
    entities.enemyBullets.length = 0;
    entities.enemies.length = 0;
    entities.powerups.length = 0;
    entities.particles.length = 0;
    entities.rings.length = 0;
    popupsEl.innerHTML = "";
  }

  function startGame() {
    sound.unlock();
    clearDynamicEntities();

    state.activeGame = "shooter";
    state.mode = "playing";
    state.score = 0;
    state.comboCount = 0;
    state.comboTimer = 0;
    state.shakeTimer = 0;
    state.flashTimer = 0;
    damageFlashEl.classList.remove("active");

    shooterGroup.visible = true;
    pongGroup.visible = false;

    player.x = 0;
    player.y = 0;
    player.z = 9.0;
    player.vx = 0;
    player.vz = 0;
    player.hp = PLAYER_MAX_HP;
    player.invulnTimer = 0;
    player.fireCooldown = 0;
    player.missileCooldown = 0;
    player.spreadTimer = 0;
    player.rapidTimer = 0;
    player.shieldTimer = 0;
    player.shieldHits = 0;
    player.bankAngle = 0;
    player.pitchAngle = 0;
    player.yawAngle = 0;
    player.recoilZ = 0;

    playerVisual.root.visible = true;
    playerVisual.root.position.set(player.x, 0, player.z);
    playerVisual.root.rotation.set(0, 0, 0);

    startScreen.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    gameOverScreen.classList.add("hidden");
    hudEl.classList.remove("hidden");

    setupLevel(1);
    updateHUD();
  }

  function startPongGame() {
    sound.unlock();
    clearDynamicEntities();

    state.activeGame = "pong";
    state.mode = "playing";
    state.score = 0;
    state.level = 1;
    state.shakeTimer = 0;
    state.flashTimer = 0;
    damageFlashEl.classList.remove("active");

    shooterGroup.visible = false;
    pongGroup.visible = true;

    pongState.playerPts = 0;
    pongState.botPts = 0;
    pongState.round = 1;
    pongState.rally = 0;
    pongState.player.x = 0;
    pongState.player.z = 9.8;
    pongState.player.vx = 0;
    pongState.player.vz = 0;
    pongState.player.smashTimer = 0;
    pongState.player.smashCooldown = 0;
    pongState.bot.x = 0;
    pongState.bot.z = -9.8;
    pongState.bot.vx = 0;
    pongState.bot.vz = 0;

    startScreen.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    gameOverScreen.classList.add("hidden");
    hudEl.classList.remove("hidden");

    resetPongBall("player");
    showBanner("COSMIC PONG 94 — ROUND 1");
    updateHUD();
  }

  function returnToArcadeHub() {
    clearDynamicEntities();
    state.mode = "start";
    state.activeGame = "shooter";
    shooterGroup.visible = true;
    pongGroup.visible = false;
    playerVisual.root.visible = true;
    bossHudEl.classList.add("hidden");
    pongHudEl.classList.add("hidden");
    hudEl.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    gameOverScreen.classList.add("hidden");
    updateMenuHighScoresUI();
    updateDifficultyUI();
    startScreen.classList.remove("hidden");
  }

  function pauseGame() {
    if (state.mode !== "playing") return;
    state.mode = "paused";
    pauseScreen.classList.remove("hidden");
  }

  function resumeGame() {
    if (state.mode !== "paused") return;
    state.mode = "playing";
    pauseScreen.classList.add("hidden");
  }

  function triggerGameOver(titleText = "GAME OVER") {
    if (state.mode === "gameover") return;
    state.mode = "gameover";
    damageFlashEl.classList.remove("active");
    bossHudEl.classList.add("hidden");
    pongHudEl.classList.add("hidden");

    if (state.activeGame === "shooter") {
      playerVisual.root.visible = false;
      spawnBurst(playerVisual.root.position, 0xffd76a, 36, 15, 1.3);
      spawnShockwave(playerVisual.root.position, 0xff3355, 7);
    }
    sound.gameOver();

    gameoverTitleEl.textContent = titleText;
    finalScoreEl.textContent = String(state.score);
    finalLevelEl.textContent = String(state.level);
    finalBestEl.textContent = String(currentBestScore());

    hudEl.classList.add("hidden");
    pauseScreen.classList.add("hidden");
    gameOverScreen.classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Main Shooter Simulation Step (Realistic Inertia, Banking & Curved Flight)
  // ---------------------------------------------------------------------------
  function updatePlayer(dt, elapsedTime) {
    let moveX = 0;
    let moveZ = 0;
    if (keys["KeyA"] || keys["ArrowLeft"]) moveX -= 1;
    if (keys["KeyD"] || keys["ArrowRight"]) moveX += 1;
    if (keys["KeyW"] || keys["ArrowUp"]) moveZ -= 1;
    if (keys["KeyS"] || keys["ArrowDown"]) moveZ += 1;

    if (moveX !== 0 && moveZ !== 0) {
      const inv = 1 / Math.SQRT2;
      moveX *= inv;
      moveZ *= inv;
    }

    // Inertial thrust & aerodynamic damping
    player.vx += (moveX * player.accel - player.vx * player.drag) * dt;
    player.vz += (moveZ * player.accel - player.vz * player.drag) * dt;

    player.x += player.vx * dt;
    player.z += player.vz * dt;

    // Elastic rail cushion at arena edges
    if (player.x < -ARENA_X) {
      player.x = -ARENA_X;
      player.vx = Math.max(0, -player.vx * 0.25);
    } else if (player.x > ARENA_X) {
      player.x = ARENA_X;
      player.vx = Math.min(0, -player.vx * 0.25);
    }

    if (player.z < PLAYER_Z_MIN) {
      player.z = PLAYER_Z_MIN;
      player.vz = Math.max(0, -player.vz * 0.25);
    } else if (player.z > PLAYER_Z_MAX) {
      player.z = PLAYER_Z_MAX;
      player.vz = Math.min(0, -player.vz * 0.25);
    }

    // Realistic 3D attitude: bank roll, pitch, yaw lead & firing recoil recovery
    player.recoilZ = Math.max(0, player.recoilZ - dt * 1.4);
    const targetBank = Math.max(-0.55, Math.min(0.55, -player.vx * 0.036));
    const targetPitch = Math.max(-0.24, Math.min(0.24, -player.vz * 0.014 + player.recoilZ * 0.35));
    const targetYaw = Math.max(-0.18, Math.min(0.18, -player.vx * 0.011));

    player.bankAngle += (targetBank - player.bankAngle) * Math.min(1, dt * 11);
    player.pitchAngle += (targetPitch - player.pitchAngle) * Math.min(1, dt * 10);
    player.yawAngle += (targetYaw - player.yawAngle) * Math.min(1, dt * 10);

    const hoverY = Math.sin(elapsedTime * 5.2) * 0.08;
    playerVisual.root.position.set(player.x, hoverY, player.z + player.recoilZ);
    playerVisual.root.rotation.set(player.pitchAngle, player.yawAngle, player.bankAngle);

    // Thruster flame scales dynamically with forward/lateral thrust
    const thrustBoost = moveZ < 0 ? 1.45 : moveZ > 0 ? 0.65 : 1.0;
    const flicker = (0.85 + Math.sin(elapsedTime * 42) * 0.22) * thrustBoost;
    playerVisual.leftFlame.scale.set(1, 1, flicker);
    playerVisual.rightFlame.scale.set(1, 1, flicker);

    let hudDirty = false;
    if (player.spreadTimer > 0) {
      const prev = Math.ceil(player.spreadTimer);
      player.spreadTimer = Math.max(0, player.spreadTimer - dt);
      if (Math.ceil(player.spreadTimer) !== prev) hudDirty = true;
    }
    if (player.rapidTimer > 0) {
      const prev = Math.ceil(player.rapidTimer);
      player.rapidTimer = Math.max(0, player.rapidTimer - dt);
      if (Math.ceil(player.rapidTimer) !== prev) hudDirty = true;
    }
    if (player.shieldTimer > 0) {
      player.shieldTimer = Math.max(0, player.shieldTimer - dt);
      if (player.shieldTimer <= 0) {
        player.shieldHits = 0;
        hudDirty = true;
      }
    }

    const shieldUp = player.shieldTimer > 0 && player.shieldHits > 0;
    playerVisual.shieldMesh.visible = shieldUp;
    if (shieldUp) {
      playerVisual.shieldMesh.rotation.y += 1.6 * dt;
      playerVisual.shieldMesh.rotation.x += 0.9 * dt;
    }

    if (player.invulnTimer > 0) {
      player.invulnTimer = Math.max(0, player.invulnTimer - dt);
      playerVisual.root.visible = Math.floor(player.invulnTimer * 22) % 2 === 0;
    } else {
      playerVisual.root.visible = true;
    }

    if (player.fireCooldown > 0) player.fireCooldown = Math.max(0, player.fireCooldown - dt);
    if (player.missileCooldown > 0) player.missileCooldown = Math.max(0, player.missileCooldown - dt);

    if ((keys["Space"] || mouseFiring) && player.fireCooldown <= 0) {
      firePlayerWeapons();
    }

    if (hudDirty) updateHUD();
  }

  function updateEnemies(dt) {
    wave.swayTime += dt;
    const swayX = Math.sin(wave.swayTime * 1.25) * 1.9;
    const swayZ = Math.cos(wave.swayTime * 2.0) * 0.4;

    for (let i = entities.enemies.length - 1; i >= 0; i--) {
      const e = entities.enemies[i];
      if (!e.alive) {
        entities.enemies.splice(i, 1);
        continue;
      }

      e.age += dt;
      e.recoilX *= Math.pow(0.82, dt * 60);
      e.recoilZ *= Math.pow(0.82, dt * 60);

      if (e.mesh.userData.wings) {
        const flap = Math.sin(e.age * 24 + e.phaseOffset) * 0.46;
        e.mesh.userData.wings[0].rotation.z = flap;
        e.mesh.userData.wings[1].rotation.z = -flap;
      }
      if (e.mesh.userData.ruby) {
        e.mesh.userData.ruby.rotation.y += 2.6 * dt;
      }
      if (e.mesh.userData.strobe) {
        e.mesh.userData.strobe.scale.setScalar(1 + Math.sin(e.age * 26) * 0.35);
      }

      if (e.hitFlash > 0) {
        e.hitFlash -= dt;
        if (e.hitFlash <= 0) {
          for (const entry of e.materialsToFlash) {
            entry.mat.emissive.setHex(entry.baseEmissive);
          }
        }
      }

      if (e.behavior === "entering") {
        // Quadratic Bezier curved entry path with velocity-aligned banking
        e.enterT = Math.min(1, e.enterT + dt / e.enterDuration);
        const t = e.enterT;
        const u = 1 - t;
        const targetX = e.slotX + swayX;
        const targetZ = e.slotZ + swayZ;

        const nextX = u * u * e.spawnX + 2 * u * t * e.ctrlX + t * t * targetX;
        const nextY = u * u * e.spawnY + 2 * u * t * (e.spawnY * 0.45) + t * t * 0;
        const nextZ = u * u * e.spawnZ + 2 * u * t * e.ctrlZ + t * t * targetZ;

        const vx = (nextX - e.mesh.position.x) / Math.max(0.001, dt);
        e.mesh.position.set(nextX, nextY, nextZ);
        e.mesh.rotation.z += (-vx * 0.032 - e.mesh.rotation.z) * Math.min(1, dt * 10);

        if (e.enterT >= 1) {
          e.behavior = "formation";
        }
      } else if (e.behavior === "formation") {
        const targetX = e.slotX + swayX + e.recoilX;
        const targetZ = e.slotZ + swayZ + e.recoilZ;
        const prevX = e.mesh.position.x;
        e.mesh.position.x += (targetX - e.mesh.position.x) * Math.min(1, dt * 8);
        e.mesh.position.z += (targetZ - e.mesh.position.z) * Math.min(1, dt * 8);
        e.mesh.position.y = Math.sin(e.age * 4 + e.phaseOffset) * 0.14;

        const vx = (e.mesh.position.x - prevX) / Math.max(0.001, dt);
        e.mesh.rotation.z += (-vx * 0.04 - e.mesh.rotation.z) * Math.min(1, dt * 8);
        e.mesh.rotation.y += (0 - e.mesh.rotation.y) * Math.min(1, dt * 8);

        if (e.fireTimer.update(dt)) {
          const spd = 16.5 + Math.min(8, state.level * 0.65);
          // Predictive lead-aiming toward moving player
          const leadX = player.x + player.vx * 0.25;
          const dx = leadX - e.mesh.position.x;
          const dz = player.z - e.mesh.position.z;
          const len = Math.hypot(dx, dz) || 1;

          if (e.type === "cruiser") {
            spawnEnemyBolt(e.mesh.position.x, e.mesh.position.z + 1.0, 0, spd, 20);
            spawnEnemyBolt(e.mesh.position.x - 0.8, e.mesh.position.z + 0.9, -4.5, spd * 0.95, 18);
            spawnEnemyBolt(e.mesh.position.x + 0.8, e.mesh.position.z + 0.9, 4.5, spd * 0.95, 18);
          } else if (e.type === "scarab" || e.type === "bomber") {
            spawnEnemyBolt(
              e.mesh.position.x,
              e.mesh.position.z + 0.8,
              (dx / len) * spd,
              (dz / len) * spd,
              18,
              true
            );
          } else {
            spawnEnemyBolt(
              e.mesh.position.x,
              e.mesh.position.z + 0.8,
              (dx / len) * spd * 0.45,
              spd,
              15,
              false
            );
          }
        }
      } else if (e.behavior === "diving") {
        e.divePhase += dt;
        const curveAx = Math.cos(e.divePhase * 5.2) * 7.5;
        const stepVx = e.diveVx + curveAx;
        e.mesh.position.x += stepVx * dt;
        e.mesh.position.z += e.diveVz * dt;
        e.mesh.rotation.z += (-stepVx * 0.035 - e.mesh.rotation.z) * Math.min(1, dt * 10);
        e.mesh.rotation.y = Math.atan2(stepVx, e.diveVz) * 0.4;

        // Mid-dive aimed shot!
        if (!e.diveShotFired && e.mesh.position.z > -1.5) {
          e.diveShotFired = true;
          const dx = player.x - e.mesh.position.x;
          const dz = Math.max(4, player.z - e.mesh.position.z);
          const len = Math.hypot(dx, dz) || 1;
          const spd = 20 + state.level * 0.5;
          spawnEnemyBolt(
            e.mesh.position.x,
            e.mesh.position.z + 0.7,
            (dx / len) * spd,
            (dz / len) * spd,
            18,
            true
          );
        }

        if (e.mesh.position.z > 16) {
          e.spawnX = e.slotX;
          e.spawnY = 4.0;
          e.spawnZ = -22;
          e.ctrlX = e.slotX + (Math.random() - 0.5) * 6;
          e.ctrlZ = -16;
          e.enterT = 0;
          e.mesh.position.set(e.spawnX, e.spawnY, e.spawnZ);
          e.behavior = "entering";
        }
      } else if (e.behavior === "boss") {
        const enraged = e.hp < e.maxHp * 0.45;
        if (e.mesh.position.z < -10.0) {
          e.mesh.position.y = Math.max(0, e.mesh.position.y - 4 * dt);
          e.mesh.position.z += 7.5 * dt;
        } else {
          const sweepSpeed = e.speed * (enraged ? 1.55 : 1.0);
          e.mesh.position.x += e.bossSweepDir * sweepSpeed * dt;
          e.mesh.rotation.z = -e.bossSweepDir * 0.14;
          if (e.mesh.position.x > 7.6) {
            e.mesh.position.x = 7.6;
            e.bossSweepDir = -1;
          } else if (e.mesh.position.x < -7.6) {
            e.mesh.position.x = -7.6;
            e.bossSweepDir = 1;
          }
        }

        if (e.mesh.userData.bossRing) {
          e.mesh.userData.bossRing.rotation.z += (enraged ? 3.5 : 1.7) * dt;
        }

        if (e.fireTimer.update(dt)) {
          e.bossPhase = (e.bossPhase + 1) % 3;
          const spd = (enraged ? 21 : 17.5) + state.level * 0.35;
          if (e.bossPhase === 0) {
            const fanCount = enraged ? 9 : 7;
            const half = Math.floor(fanCount / 2);
            for (let k = -half; k <= half; k++) {
              spawnEnemyBolt(e.mesh.position.x, e.mesh.position.z + 2.0, k * 3.8, spd, 18, true);
            }
          } else {
            for (const offset of [-3.6, 0, 3.6]) {
              const sx = e.mesh.position.x + offset;
              const sz = e.mesh.position.z + 1.5;
              const dx = player.x + player.vx * 0.25 - sx;
              const dz = player.z - sz;
              const len = Math.hypot(dx, dz) || 1;
              spawnEnemyBolt(sx, sz, (dx / len) * spd, (dz / len) * spd, 20, offset === 0);
            }
          }
        }

        if (e.minionTimer.update(dt)) {
          const activeMinions = entities.enemies.filter((x) => x.alive && !x.isBoss).length;
          if (activeMinions < 5) {
            const m1 = createEnemy("moth", { x: e.mesh.position.x - 4, y: 2.5, z: e.mesh.position.z }, -6.5, -5.5);
            const m2 = createEnemy("scarab", { x: e.mesh.position.x + 4, y: 2.5, z: e.mesh.position.z }, 6.5, -5.5);
            m1.isMinion = true;
            m2.isMinion = true;
          }
        }
      }

      if (e.mesh.position.y < 2.2) {
        const dx = e.mesh.position.x - player.x;
        const dz = e.mesh.position.z - player.z;
        const hitDist = e.radius + player.radius;
        if (dx * dx + dz * dz < hitDist * hitDist) {
          damagePlayer(e.collisionDamage);
          if (state.mode !== "playing") return;
          if (!e.isBoss) {
            killEnemy(e);
            entities.enemies.splice(i, 1);
            continue;
          }
        }
      }
    }
  }

  function findNearestEnemy(x, z) {
    let best = null;
    let bestDistSq = Infinity;
    for (const e of entities.enemies) {
      if (!e.alive || e.mesh.position.y > 2.5) continue;
      const dx = e.mesh.position.x - x;
      const dz = e.mesh.position.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = e;
      }
    }
    return best;
  }

  function updateProjectiles(dt) {
    for (let i = entities.playerBullets.length - 1; i >= 0; i--) {
      const b = entities.playerBullets[i];
      if (!b.alive) {
        entities.playerBullets.splice(i, 1);
        continue;
      }
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.z += b.vz * dt;

      if (b.mesh.position.z < -26 || Math.abs(b.mesh.position.x) > 20) {
        b.alive = false;
        shooterGroup.remove(b.mesh);
        entities.playerBullets.splice(i, 1);
        continue;
      }

      for (let j = 0; j < entities.enemies.length; j++) {
        const e = entities.enemies[j];
        if (!e.alive || e.mesh.position.y > 2.6) continue;
        const dx = b.mesh.position.x - e.mesh.position.x;
        const dz = b.mesh.position.z - e.mesh.position.z;
        const hitDist = b.radius + e.radius;
        if (dx * dx + dz * dz <= hitDist * hitDist) {
          b.alive = false;
          shooterGroup.remove(b.mesh);
          damageEnemy(e, b.damage, b.mesh.position, b.vx * 0.05, -0.25);
          entities.playerBullets.splice(i, 1);
          break;
        }
      }
    }

    for (let i = entities.homingMissiles.length - 1; i >= 0; i--) {
      const m = entities.homingMissiles[i];
      if (!m.alive) {
        entities.homingMissiles.splice(i, 1);
        continue;
      }
      m.age += dt;
      m.trailTimer += dt;
      m.speed = Math.min(m.maxSpeed, m.speed + 26 * dt);

      const target = findNearestEnemy(m.mesh.position.x, m.mesh.position.z);
      if (target && m.age > 0.12) {
        const dx = target.mesh.position.x - m.mesh.position.x;
        const dz = target.mesh.position.z - m.mesh.position.z;
        const len = Math.hypot(dx, dz) || 1;
        const desiredVx = (dx / len) * m.speed;
        const desiredVz = (dz / len) * m.speed;
        const turnRate = Math.min(1, dt * 5.2);
        m.vx += (desiredVx - m.vx) * turnRate;
        m.vz += (desiredVz - m.vz) * turnRate;
      }

      m.mesh.position.x += m.vx * dt;
      m.mesh.position.z += m.vz * dt;
      m.mesh.rotation.y = Math.atan2(-m.vx, -m.vz);

      if (m.trailTimer >= 0.03) {
        m.trailTimer = 0;
        const mat = new THREE.MeshBasicMaterial({
          color: 0xff77dd,
          transparent: true,
          opacity: 0.75,
        });
        const dot = new THREE.Mesh(GEO.particle, mat);
        dot.position.copy(m.mesh.position);
        dot.scale.setScalar(0.55);
        scene.add(dot);
        entities.particles.push({
          mesh: dot,
          mat,
          vx: 0,
          vy: 0,
          vz: 1.5,
          rx: 0,
          ry: 0,
          life: 0.24,
          maxLife: 0.24,
        });
      }

      if (m.mesh.position.z < -28 || m.mesh.position.z > 20 || Math.abs(m.mesh.position.x) > 22) {
        m.alive = false;
        shooterGroup.remove(m.mesh);
        entities.homingMissiles.splice(i, 1);
        continue;
      }

      for (let j = 0; j < entities.enemies.length; j++) {
        const e = entities.enemies[j];
        if (!e.alive || e.mesh.position.y > 2.6) continue;
        const dx = m.mesh.position.x - e.mesh.position.x;
        const dz = m.mesh.position.z - e.mesh.position.z;
        const hitDist = m.radius + e.radius;
        if (dx * dx + dz * dz <= hitDist * hitDist) {
          m.alive = false;
          shooterGroup.remove(m.mesh);
          spawnBurst(m.mesh.position, 0xff66dd, 10, 9, 0.8);
          damageEnemy(e, m.damage, m.mesh.position, m.vx * 0.08, -0.45);
          entities.homingMissiles.splice(i, 1);
          break;
        }
      }
    }

    for (let i = entities.enemyBullets.length - 1; i >= 0; i--) {
      const b = entities.enemyBullets[i];
      if (!b.alive) {
        entities.enemyBullets.splice(i, 1);
        continue;
      }
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.z += b.vz * dt;

      if (
        b.mesh.position.z > 18 ||
        b.mesh.position.z < -30 ||
        Math.abs(b.mesh.position.x) > 22
      ) {
        b.alive = false;
        shooterGroup.remove(b.mesh);
        entities.enemyBullets.splice(i, 1);
        continue;
      }

      const dx = b.mesh.position.x - player.x;
      const dz = b.mesh.position.z - player.z;
      const hitDist = b.radius + player.radius * 0.85;
      if (dx * dx + dz * dz <= hitDist * hitDist) {
        b.alive = false;
        shooterGroup.remove(b.mesh);
        entities.enemyBullets.splice(i, 1);
        damagePlayer(b.damage);
        if (state.mode !== "playing") return;
      }
    }
  }

  function updatePowerUps(dt) {
    for (let i = entities.powerups.length - 1; i >= 0; i--) {
      const p = entities.powerups[i];
      if (!p.alive) {
        entities.powerups.splice(i, 1);
        continue;
      }
      p.mesh.position.z += p.vz * dt;
      p.core.rotation.y += 2.8 * dt;
      p.core.rotation.x += 1.6 * dt;
      p.ring.rotation.z += 2.2 * dt;

      const dx = p.mesh.position.x - player.x;
      const dz = p.mesh.position.z - player.z;
      const grabDist = p.radius + player.radius;
      if (dx * dx + dz * dz <= grabDist * grabDist) {
        collectPowerUp(p);
        entities.powerups.splice(i, 1);
        continue;
      }

      if (p.mesh.position.z > 17) {
        p.alive = false;
        shooterGroup.remove(p.mesh);
        entities.powerups.splice(i, 1);
      }
    }
  }

  function updateEffects(dt) {
    const drag = Math.pow(0.96, dt * 60);
    for (let i = entities.particles.length - 1; i >= 0; i--) {
      const p = entities.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        scene.remove(p.mesh);
        p.mat.dispose();
        entities.particles.splice(i, 1);
        continue;
      }
      p.vx *= drag;
      p.vy *= drag;
      p.vz *= drag;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += (p.rx || 6) * dt;
      p.mesh.rotation.y += (p.ry || 6) * dt;
      p.mat.opacity = Math.max(0, p.life / p.maxLife);
    }

    for (let i = entities.rings.length - 1; i >= 0; i--) {
      const r = entities.rings[i];
      r.age += dt;
      if (r.age >= r.duration) {
        scene.remove(r.mesh);
        r.mat.dispose();
        entities.rings.splice(i, 1);
        continue;
      }
      const t = r.age / r.duration;
      r.mesh.scale.setScalar(1 + t * r.maxScale);
      r.mat.opacity = (1 - t) * 0.85;
    }

    if (state.flashTimer > 0) {
      state.flashTimer -= dt;
      if (state.flashTimer <= 0) {
        damageFlashEl.classList.remove("active");
      }
    }
  }

  function updateCamera(dt) {
    let targetX = 0;
    let baseCamY = 31;
    let baseCamZ = 9.5;
    let lookZ = -2.2;

    if (state.activeGame === "pong") {
      targetX = pongState.player.x * 0.25;
      baseCamY = 14.5;
      baseCamZ = 18.8;
      lookZ = -1.2;
    } else {
      targetX = player.x * 0.18;
    }

    let shakeX = 0;
    let shakeY = 0;
    if (state.shakeTimer > 0) {
      state.shakeTimer = Math.max(0, state.shakeTimer - dt);
      const s = state.shakeIntensity * (state.shakeTimer / 0.3);
      shakeX = (Math.random() - 0.5) * s;
      shakeY = (Math.random() - 0.5) * s;
    }

    camera.position.x += (targetX - camera.position.x) * Math.min(1, dt * 6);
    camera.position.y += (baseCamY + shakeY - camera.position.y) * Math.min(1, dt * 8);
    camera.position.z += (baseCamZ - camera.position.z) * Math.min(1, dt * 8);
    camera.position.x += shakeX;
    camera.lookAt(targetX * 0.5, 0, lookZ);
  }

  // ---------------------------------------------------------------------------
  // Main Animation Loop
  // ---------------------------------------------------------------------------
  let lastFrameTime = performance.now();
  let totalElapsed = 0;

  function animate(now) {
    requestAnimationFrame(animate);

    const rawDt = (now - lastFrameTime) / 1000;
    lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0, rawDt));

    if (state.mode === "playing") {
      totalElapsed += dt;

      if (state.activeGame === "pong") {
        updateCosmicBackdrop(dt, 0.55);
        updatePong(dt);
        updateEffects(dt);
        updateCamera(dt);
      } else {
        updateCosmicBackdrop(dt, wave.waitingNextLevel ? 2.5 : 1.0);
        updatePlayer(dt, totalElapsed);

        if (state.comboTimer > 0) {
          state.comboTimer -= dt;
          if (state.comboTimer <= 0) {
            state.comboCount = 0;
            updateHUD();
          }
        }

        if (wave.waitingNextLevel) {
          wave.betweenLevelTimer -= dt;
          if (wave.betweenLevelTimer <= 0) {
            setupLevel(state.level + 1);
          }
        } else {
          if (wave.spawnTimer.update(dt)) spawnWaveTick();
          if (wave.diveTimer.update(dt)) triggerDiveAttack();
        }

        updateEnemies(dt);
        updateProjectiles(dt);
        updatePowerUps(dt);
        updateEffects(dt);
        updateCamera(dt);
      }
    } else if (state.mode === "start" || state.mode === "gameover") {
      totalElapsed += dt;
      updateCosmicBackdrop(dt, 0.7);
      if (state.mode === "start") {
        playerVisual.root.position.set(
          Math.sin(totalElapsed * 1.1) * 3.5,
          Math.sin(totalElapsed * 3) * 0.15,
          8.5
        );
        playerVisual.root.rotation.z = -Math.cos(totalElapsed * 1.1) * 0.25;
      }
      updateEffects(dt);
      updateCamera(dt);
    }

    renderer.render(scene, camera);
  }

  // ---------------------------------------------------------------------------
  // Input & Window Event Listeners
  // ---------------------------------------------------------------------------
  function handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / Math.max(1, h);
    camera.aspect = aspect;
    camera.fov = aspect < 1.1 ? 66 : 52;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  window.addEventListener("resize", handleResize);

  window.addEventListener("keydown", (e) => {
    sound.unlock();
    keys[e.code] = true;

    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
      e.preventDefault();
    }

    if (
      state.activeGame === "pong" &&
      ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)
    ) {
      pointerActiveInPong = false;
    }

    if (e.code === "KeyM" && !e.repeat) {
      const muted = sound.toggleMute();
      muteBtn.textContent = muted ? "SFX OFF" : "SFX ON";
    }

    if (e.code === "KeyF" && !e.repeat) {
      if (state.mode === "start" || state.activeGame === "pong") {
        cyclePongDifficulty();
      }
    }

    if ((e.code === "KeyP" || e.code === "Escape") && !e.repeat) {
      if (state.mode === "playing") pauseGame();
      else if (state.mode === "paused") resumeGame();
    }

    if (e.code === "KeyR" && !e.repeat && state.mode === "gameover") {
      if (state.activeGame === "pong") startPongGame();
      else startGame();
    }

    if (!e.repeat && state.mode === "start") {
      if (e.code === "Enter" || e.code === "Digit1") startGame();
      else if (e.code === "Digit2") startPongGame();
    }
  });

  window.addEventListener("keyup", (e) => {
    keys[e.code] = false;
  });

  window.addEventListener("blur", () => {
    for (const k in keys) keys[k] = false;
    mouseFiring = false;
    pointerActiveInPong = false;
    if (state.mode === "playing") {
      pauseGame();
    }
  });

  renderer.domElement.addEventListener("pointermove", (e) => {
    if (state.activeGame !== "pong" || state.mode !== "playing") return;
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    pointerActiveInPong = true;
    pointerWorldX = Math.max(-PONG.halfW + 0.8, Math.min(PONG.halfW - 0.8, nx * 8.5));
    pointerWorldZ = Math.max(2.4, Math.min(PONG.halfL + 0.5, 7.2 - ny * 5.0));
  });

  renderer.domElement.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && state.mode === "playing") {
      sound.unlock();
      mouseFiring = true;
    }
  });

  window.addEventListener("pointerup", () => {
    mouseFiring = false;
  });

  muteBtn.addEventListener("click", () => {
    sound.unlock();
    const muted = sound.toggleMute();
    muteBtn.textContent = muted ? "SFX OFF" : "SFX ON";
  });

  startBtn.addEventListener("click", startGame);
  startPongBtn.addEventListener("click", startPongGame);
  if (pongDiffBtn) pongDiffBtn.addEventListener("click", cyclePongDifficulty);
  if (resetScoreBtn) resetScoreBtn.addEventListener("click", resetHighScores);
  resumeBtn.addEventListener("click", resumeGame);
  pauseRestartBtn.addEventListener("click", () => {
    if (state.activeGame === "pong") startPongGame();
    else startGame();
  });
  pauseHubBtn.addEventListener("click", returnToArcadeHub);
  restartBtn.addEventListener("click", () => {
    if (state.activeGame === "pong") startPongGame();
    else startGame();
  });
  gameoverHubBtn.addEventListener("click", returnToArcadeHub);
  if (gameoverResetBtn) gameoverResetBtn.addEventListener("click", resetHighScores);

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  buildCosmicBackdrop();
  buildPingPongArena();
  handleResize();
  highEl.textContent = String(state.highScoreShooter);
  updateDifficultyUI();
  updateMenuHighScoresUI();
  requestAnimationFrame(animate);
})();
