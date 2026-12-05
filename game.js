(() => {
  "use strict";

  const GRID_SIZE = 20;
  const BEST_SCORE_KEY = "sky-snake-best-score";
  const SOUND_KEY = "sky-snake-sound-enabled";

  const SPEED_PRESETS = {
    gentle: { baseMs: 155, minMs: 95, stepReduction: 1.2 },
    breeze: { baseMs: 125, minMs: 72, stepReduction: 1.4 },
    gale: { baseMs: 94, minMs: 54, stepReduction: 1.5 },
  };

  const DIRS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };

  // DOM elements
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const stageWrap = document.getElementById("stageWrap");

  const scoreValueEl = document.getElementById("scoreValue");
  const bestValueEl = document.getElementById("bestValue");
  const phaseLabelEl = document.getElementById("phaseLabel");

  const startOverlay = document.getElementById("startOverlay");
  const pauseOverlay = document.getElementById("pauseOverlay");
  const endOverlay = document.getElementById("endOverlay");

  const endEmblemEl = document.getElementById("endEmblem");
  const endTitleEl = document.getElementById("endTitle");
  const newRecordBadgeEl = document.getElementById("newRecordBadge");
  const finalScoreEl = document.getElementById("finalScore");
  const starsCaughtEl = document.getElementById("starsCaught");

  const startBtn = document.getElementById("startBtn");
  const resumeBtn = document.getElementById("resumeBtn");
  const restartFromPauseBtn = document.getElementById("restartFromPauseBtn");
  const playAgainBtn = document.getElementById("playAgainBtn");
  const menuBtn = document.getElementById("menuBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const pauseIcon = document.getElementById("pauseIcon");
  const playIcon = document.getElementById("playIcon");
  const soundToggle = document.getElementById("soundToggle");
  const soundOnIcon = document.getElementById("soundOnIcon");
  const soundOffIcon = document.getElementById("soundOffIcon");

  const borderBtns = document.querySelectorAll("[data-border]");
  const speedBtns = document.querySelectorAll("[data-speed]");
  const dpadBtns = document.querySelectorAll("[data-dir]");

  // Storage helpers
  function loadStorage(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value !== null ? value : fallback;
    } catch {
      return fallback;
    }
  }

  function saveStorage(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  // Synthesized Web Audio sound effects (no external audio assets needed)
  class SoundFX {
    constructor() {
      this.ctx = null;
      this.enabled = loadStorage(SOUND_KEY, "true") !== "false";
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playTone(freq, duration, type = "sine", gainPeak = 0.12, delay = 0) {
      const audioCtx = this.ensureContext();
      if (!audioCtx) return;

      const startAt = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, startAt);

      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(startAt);
      osc.stop(startAt + duration + 0.02);
    }

    playEat() {
      this.playTone(587.33, 0.12, "triangle", 0.13, 0);
      this.playTone(880, 0.16, "sine", 0.11, 0.05);
    }

    playBonus() {
      this.playTone(659.25, 0.12, "triangle", 0.12, 0);
      this.playTone(880, 0.14, "triangle", 0.12, 0.06);
      this.playTone(1174.66, 0.22, "sine", 0.13, 0.12);
    }

    playStart() {
      this.playTone(440, 0.1, "sine", 0.09, 0);
      this.playTone(554.37, 0.14, "sine", 0.1, 0.06);
    }

    playGameOver() {
      this.playTone(349.23, 0.16, "triangle", 0.12, 0);
      this.playTone(261.63, 0.24, "sine", 0.11, 0.11);
    }

    playVictory() {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
        this.playTone(freq, 0.2, "triangle", 0.12, idx * 0.08);
      });
    }
  }

  const sfx = new SoundFX();

  // Game configuration & state
  const config = {
    borderMode: "walls", // 'walls' | 'wrap'
    speedMode: "breeze", // 'gentle' | 'breeze' | 'gale'
  };

  const state = {
    status: "idle", // 'idle' | 'playing' | 'paused' | 'ended'
    snake: [],
    prevSnake: [],
    dir: { ...DIRS.right },
    dirQueue: [],
    food: { x: 14, y: 10 },
    bonusFood: null, // { x, y, spawnedAt, duration }
    score: 0,
    bestScore: Number.parseInt(loadStorage(BEST_SCORE_KEY, "0"), 10) || 0,
    starsEaten: 0,
    stepMs: SPEED_PRESETS.breeze.baseMs,
    lastStepTime: 0,
    particles: [],
    popups: [],
    skyClouds: [],
    twinkles: [],
    canvasSize: 520,
    dpr: 1,
    touchStart: null,
  };

  // Ambient clouds & twilight stars rendered inside the playfield canvas
  function initCanvasAtmosphere() {
    state.skyClouds = [
      { x: 0.12, y: 0.18, scale: 0.9, speed: 0.014, alpha: 0.28 },
      { x: 0.58, y: 0.38, scale: 1.15, speed: 0.01, alpha: 0.22 },
      { x: 0.28, y: 0.72, scale: 1.0, speed: 0.017, alpha: 0.25 },
      { x: 0.78, y: 0.84, scale: 0.78, speed: 0.012, alpha: 0.2 },
    ];

    state.twinkles = Array.from({ length: 22 }, (_, i) => ({
      x: ((i * 73 + 19) % 97) / 100,
      y: ((i * 41 + 13) % 93) / 100,
      radius: (i % 3) * 0.65 + 0.9,
      phase: i * 0.85,
    }));
  }

  function resizeCanvas() {
    const rect = stageWrap.getBoundingClientRect();
    const cssSize = Math.max(240, Math.round(rect.width));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    state.canvasSize = cssSize;
    state.dpr = dpr;

    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getSkyPhase(score) {
    if (score >= 220) {
      return {
        label: "Starlit Twilight",
        top: "#2563eb",
        mid: "#4f46e5",
        bottom: "#60a5fa",
        starAlpha: 0.65,
        gridAlpha: 0.18,
      };
    }
    if (score >= 120) {
      return {
        label: "Golden Sunset",
        top: "#3b82f6",
        mid: "#7dd3fc",
        bottom: "#fde68a",
        starAlpha: 0.15,
        gridAlpha: 0.22,
      };
    }
    if (score >= 50) {
      return {
        label: "High Altitude",
        top: "#0ea5e9",
        mid: "#67c7ff",
        bottom: "#bae6fd",
        starAlpha: 0,
        gridAlpha: 0.24,
      };
    }
    return {
      label: "Morning Breeze",
      top: "#38bdf8",
      mid: "#7dd3fc",
      bottom: "#dbeafe",
      starAlpha: 0,
      gridAlpha: 0.24,
    };
  }

  function updateHud() {
    scoreValueEl.textContent = String(state.score);
    bestValueEl.textContent = String(state.bestScore);
    phaseLabelEl.textContent = getSkyPhase(state.score).label;

    const isPlayingOrPaused = state.status === "playing" || state.status === "paused";
    pauseBtn.disabled = !isPlayingOrPaused;
    pauseIcon.classList.toggle("hidden", state.status === "paused");
    playIcon.classList.toggle("hidden", state.status !== "paused");
  }

  function updateSoundButton() {
    soundOnIcon.classList.toggle("hidden", !sfx.enabled);
    soundOffIcon.classList.toggle("hidden", sfx.enabled);
    soundToggle.setAttribute(
      "aria-label",
      sfx.enabled ? "Mute sound effects" : "Enable sound effects"
    );
  }

  function cloneSegments(segments) {
    return segments.map((seg) => ({ x: seg.x, y: seg.y }));
  }

  function findFreeCell(excludeExtra = null) {
    const occupied = new Set(state.snake.map((s) => `${s.x},${s.y}`));
    if (excludeExtra) {
      occupied.add(`${excludeExtra.x},${excludeExtra.y}`);
    }

    const free = [];
    for (let y = 0; y < GRID_SIZE; y += 1) {
      for (let x = 0; x < GRID_SIZE; x += 1) {
        if (!occupied.has(`${x},${y}`)) {
          free.push({ x, y });
        }
      }
    }

    if (free.length === 0) return null;
    return free[Math.floor(Math.random() * free.length)];
  }

  function computeStepInterval() {
    const preset = SPEED_PRESETS[config.speedMode];
    const reduced = preset.baseMs - state.starsEaten * preset.stepReduction;
    return Math.max(preset.minMs, reduced);
  }

  function resetBoard() {
    const midY = Math.floor(GRID_SIZE / 2);
    state.snake = [
      { x: 6, y: midY },
      { x: 5, y: midY },
      { x: 4, y: midY },
    ];
    state.prevSnake = cloneSegments(state.snake);
    state.dir = { ...DIRS.right };
    state.dirQueue = [];
    state.score = 0;
    state.starsEaten = 0;
    state.bonusFood = null;
    state.particles = [];
    state.popups = [];
    state.stepMs = computeStepInterval();
    state.food = findFreeCell() || { x: 14, y: midY };
  }

  function showOverlay(target) {
    startOverlay.classList.toggle("hidden", target !== "start");
    pauseOverlay.classList.toggle("hidden", target !== "pause");
    endOverlay.classList.toggle("hidden", target !== "end");
  }

  function startGame() {
    resetBoard();
    state.status = "playing";
    state.lastStepTime = performance.now();
    showOverlay(null);
    updateHud();
    sfx.playStart();
  }

  function togglePause() {
    if (state.status === "playing") {
      state.status = "paused";
      showOverlay("pause");
      updateHud();
    } else if (state.status === "paused") {
      state.status = "playing";
      state.lastStepTime = performance.now();
      showOverlay(null);
      updateHud();
    }
  }

  function endGame(won = false) {
    state.status = "ended";
    const isNewRecord = state.score > state.bestScore;
    if (isNewRecord) {
      state.bestScore = state.score;
      saveStorage(BEST_SCORE_KEY, state.bestScore);
    }

    endEmblemEl.textContent = won ? "🏆" : isNewRecord ? "🌟" : "☁️";
    endTitleEl.textContent = won ? "Master of the Sky!" : "Flight Complete!";
    newRecordBadgeEl.classList.toggle("hidden", !isNewRecord || state.score === 0);
    finalScoreEl.textContent = String(state.score);
    starsCaughtEl.textContent = String(state.starsEaten);

    showOverlay("end");
    updateHud();
    if (won) {
      sfx.playVictory();
    } else {
      sfx.playGameOver();
    }
  }

  function queueDirection(nextDir) {
    if (state.status !== "playing") return;
    const reference =
      state.dirQueue.length > 0
        ? state.dirQueue[state.dirQueue.length - 1]
        : state.dir;

    const isSame = nextDir.x === reference.x && nextDir.y === reference.y;
    const isOpposite = nextDir.x + reference.x === 0 && nextDir.y + reference.y === 0;
    if (isSame || isOpposite) return;

    if (state.dirQueue.length < 2) {
      state.dirQueue.push({ ...nextDir });
    }
  }

  function spawnSparkles(gridX, gridY, colors, count = 12) {
    const cell = state.canvasSize / GRID_SIZE;
    const cx = (gridX + 0.5) * cell;
    const cy = (gridY + 0.5) * cell;

    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 42 + Math.random() * 68;
      state.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.2 + Math.random() * 2.6,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 0.42 + Math.random() * 0.25,
      });
    }
  }

  function spawnTailCloud(gridX, gridY) {
    const cell = state.canvasSize / GRID_SIZE;
    state.particles.push({
      x: (gridX + 0.5) * cell + (Math.random() - 0.5) * 4,
      y: (gridY + 0.5) * cell + (Math.random() - 0.5) * 4,
      vx: (Math.random() - 0.5) * 14,
      vy: -8 - Math.random() * 10,
      radius: 3 + Math.random() * 2.5,
      color: "rgba(255, 255, 255, 0.72)",
      life: 0,
      maxLife: 0.45,
    });
  }

  function spawnPopup(gridX, gridY, text, color) {
    const cell = state.canvasSize / GRID_SIZE;
    state.popups.push({
      x: (gridX + 0.5) * cell,
      y: (gridY + 0.25) * cell,
      text,
      color,
      life: 0,
      maxLife: 0.75,
    });
  }

  function stepGame(now) {
    if (state.bonusFood && now - state.bonusFood.spawnedAt >= state.bonusFood.duration) {
      state.bonusFood = null;
    }

    if (state.dirQueue.length > 0) {
      state.dir = state.dirQueue.shift();
    }

    state.prevSnake = cloneSegments(state.snake);

    const head = state.snake[0];
    let nextX = head.x + state.dir.x;
    let nextY = head.y + state.dir.y;

    if (config.borderMode === "wrap") {
      nextX = (nextX + GRID_SIZE) % GRID_SIZE;
      nextY = (nextY + GRID_SIZE) % GRID_SIZE;
    } else if (nextX < 0 || nextX >= GRID_SIZE || nextY < 0 || nextY >= GRID_SIZE) {
      spawnSparkles(head.x, head.y, ["#ffffff", "#bae6fd", "#fef08a"], 16);
      endGame(false);
      return;
    }

    const willEatFood = nextX === state.food.x && nextY === state.food.y;
    const willEatBonus =
      state.bonusFood !== null &&
      nextX === state.bonusFood.x &&
      nextY === state.bonusFood.y;
    const willGrow = willEatFood || willEatBonus;

    // Tail moves away unless snake is growing on this tick
    const bodyToCheck = willGrow
      ? state.snake
      : state.snake.slice(0, state.snake.length - 1);

    const hitSelf = bodyToCheck.some((seg) => seg.x === nextX && seg.y === nextY);
    if (hitSelf) {
      spawnSparkles(head.x, head.y, ["#ffffff", "#34d399", "#fde047"], 16);
      endGame(false);
      return;
    }

    const newHead = { x: nextX, y: nextY };
    state.snake.unshift(newHead);
    if (!willGrow) {
      const removedTail = state.snake.pop();
      if (Math.random() < 0.45) {
        spawnTailCloud(removedTail.x, removedTail.y);
      }
    }

    if (willEatFood) {
      state.score += 10;
      state.starsEaten += 1;
      state.stepMs = computeStepInterval();
      spawnSparkles(nextX, nextY, ["#fde047", "#f59e0b", "#ffffff"], 14);
      spawnPopup(nextX, nextY, "+10", "#fef9c3");
      sfx.playEat();

      const nextFood = findFreeCell(state.bonusFood);
      if (!nextFood) {
        updateHud();
        endGame(true);
        return;
      }
      state.food = nextFood;

      // Spawn a limited-time Rainbow Dewdrop every 5 stars
      if (state.starsEaten % 5 === 0 && !state.bonusFood) {
        const bonusPos = findFreeCell(state.food);
        if (bonusPos) {
          state.bonusFood = {
            x: bonusPos.x,
            y: bonusPos.y,
            spawnedAt: now,
            duration: 7000,
          };
        }
      }
    } else if (willEatBonus) {
      state.score += 30;
      state.bonusFood = null;
      spawnSparkles(nextX, nextY, ["#f472b6", "#fde047", "#38bdf8", "#ffffff"], 20);
      spawnPopup(nextX, nextY, "+30", "#ffffff");
      sfx.playBonus();
    }

    if (state.score > state.bestScore) {
      state.bestScore = state.score;
      saveStorage(BEST_SCORE_KEY, state.bestScore);
    }

    updateHud();
  }

  function updateEffects(dt, now) {
    for (const cloud of state.skyClouds) {
      cloud.x += cloud.speed * dt;
      if (cloud.x > 1.25) {
        cloud.x = -0.25;
      }
    }

    if (state.bonusFood && state.status === "playing") {
      if (now - state.bonusFood.spawnedAt >= state.bonusFood.duration) {
        state.bonusFood = null;
      }
    }

    state.particles = state.particles.filter((p) => {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      return p.life < p.maxLife;
    });

    state.popups = state.popups.filter((pop) => {
      pop.life += dt;
      pop.y -= 28 * dt;
      return pop.life < pop.maxLife;
    });
  }

  // Canvas drawing helpers
  function drawCloudShape(cx, cy, width, alpha) {
    ctx.save();
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    const r = width * 0.22;
    const puffs = [
      { x: cx - width * 0.24, y: cy + r * 0.2, radius: r * 0.85 },
      { x: cx, y: cy - r * 0.15, radius: r * 1.15 },
      { x: cx + width * 0.25, y: cy + r * 0.18, radius: r * 0.82 },
    ];

    ctx.beginPath();
    for (const puff of puffs) {
      ctx.moveTo(puff.x + puff.radius, puff.y);
      ctx.arc(puff.x, puff.y, puff.radius, 0, Math.PI * 2);
    }
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(cx - width * 0.36, cy + r * 0.1, width * 0.72, r * 0.95, r * 0.45);
    } else {
      ctx.rect(cx - width * 0.36, cy + r * 0.1, width * 0.72, r * 0.95);
    }
    ctx.fill();
    ctx.restore();
  }

  function drawSkyBackground(now) {
    const size = state.canvasSize;
    const phase = getSkyPhase(state.score);

    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, phase.top);
    grad.addColorStop(0.55, phase.mid);
    grad.addColorStop(1, phase.bottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Subtle twilight twinkle stars at higher altitudes
    if (phase.starAlpha > 0) {
      for (const star of state.twinkles) {
        const pulse = 0.45 + 0.55 * Math.sin(now * 0.0028 + star.phase);
        ctx.fillStyle = `rgba(255, 255, 255, ${phase.starAlpha * pulse})`;
        ctx.beginPath();
        ctx.arc(star.x * size, star.y * size, star.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Soft drifting sky clouds behind the grid
    for (const cloud of state.skyClouds) {
      drawCloudShape(cloud.x * size, cloud.y * size, 88 * cloud.scale, cloud.alpha);
    }

    // Crisp subtle dot grid so alignment is always effortless
    const cell = size / GRID_SIZE;
    ctx.fillStyle = `rgba(255, 255, 255, ${phase.gridAlpha})`;
    for (let y = 0; y < GRID_SIZE; y += 1) {
      for (let x = 0; x < GRID_SIZE; x += 1) {
        ctx.beginPath();
        ctx.arc((x + 0.5) * cell, (y + 0.5) * cell, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Visual cue around the border for Cloud Walls vs Open Sky
    if (config.borderMode === "walls") {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, size - 4, size - 4);
    } else {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 7]);
      ctx.strokeRect(3, 3, size - 6, size - 6);
      ctx.restore();
    }
  }

  function drawStarFood(now) {
    const cell = state.canvasSize / GRID_SIZE;
    const cx = (state.food.x + 0.5) * cell;
    const cy = (state.food.y + 0.5) * cell + Math.sin(now * 0.005) * 1.6;
    const outerR = cell * 0.42;
    const innerR = cell * 0.2;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(now * 0.0022) * 0.22);

    // Warm halo glow
    const halo = ctx.createRadialGradient(0, 0, outerR * 0.2, 0, 0, outerR * 1.6);
    halo.addColorStop(0, "rgba(254, 240, 138, 0.72)");
    halo.addColorStop(1, "rgba(254, 240, 138, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 1.6, 0, Math.PI * 2);
    ctx.fill();

    // 5-point star shape
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const px = Math.cos(angle) * r;
      const py = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.fillStyle = "#fde047";
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#f59e0b";
    ctx.stroke();

    // Specular highlight
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.beginPath();
    ctx.arc(-outerR * 0.16, -outerR * 0.16, outerR * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBonusFood(now) {
    if (!state.bonusFood) return;
    const cell = state.canvasSize / GRID_SIZE;
    const cx = (state.bonusFood.x + 0.5) * cell;
    const cy = (state.bonusFood.y + 0.5) * cell + Math.cos(now * 0.006) * 1.8;
    const radius = cell * 0.36;
    const remainingRatio = Math.max(
      0,
      1 - (now - state.bonusFood.spawnedAt) / state.bonusFood.duration
    );

    ctx.save();
    ctx.translate(cx, cy);

    // Countdown ring
    ctx.beginPath();
    ctx.arc(0, 0, radius + 4.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remainingRatio);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.stroke();

    // Radiant rainbow dewdrop orb
    const orbGrad = ctx.createLinearGradient(-radius, -radius, radius, radius);
    orbGrad.addColorStop(0, "#f472b6");
    orbGrad.addColorStop(0.5, "#fde047");
    orbGrad.addColorStop(1, "#38bdf8");
    ctx.fillStyle = orbGrad;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 1.8;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.beginPath();
    ctx.arc(-radius * 0.3, -radius * 0.3, radius * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function getInterpolatedSnake(now) {
    if (state.snake.length === 0) return [];
    const t =
      state.status === "playing"
        ? Math.min(1, Math.max(0, (now - state.lastStepTime) / state.stepMs))
        : 1;

    return state.snake.map((curr, idx) => {
      const prev =
        state.prevSnake[idx] ||
        state.prevSnake[state.prevSnake.length - 1] ||
        curr;

      // Avoid interpolating across the arena when wrapping around Open Sky edges
      if (Math.abs(curr.x - prev.x) > 1 || Math.abs(curr.y - prev.y) > 1) {
        return { x: curr.x, y: curr.y };
      }

      return {
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      };
    });
  }

  function strokeSegmentedSpine(points, cell, width, color) {
    if (points.length === 0) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const curr = points[i];
      const px = (curr.x + 0.5) * cell;
      const py = (curr.y + 0.5) * cell;
      const prev = points[i - 1];
      const jumped =
        prev && (Math.abs(curr.x - prev.x) > 1.5 || Math.abs(curr.y - prev.y) > 1.5);

      if (i === 0 || jumped) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSnake(now) {
    if (state.snake.length === 0) return;
    const cell = state.canvasSize / GRID_SIZE;
    const points = getInterpolatedSnake(now);

    // Floating shadow below the sky serpent
    ctx.save();
    ctx.translate(0, cell * 0.16);
    strokeSegmentedSpine(points, cell, cell * 0.72, "rgba(12, 45, 72, 0.16)");
    ctx.restore();

    // Soft outer border & vibrant emerald body
    strokeSegmentedSpine(points, cell, cell * 0.78, "rgba(255, 255, 255, 0.85)");
    strokeSegmentedSpine(points, cell, cell * 0.66, "#059669");
    strokeSegmentedSpine(points, cell, cell * 0.38, "#34d399");

    // Draw tapering tail tip highlight and rounded body nodes
    const tail = points[points.length - 1];
    ctx.fillStyle = "#059669";
    ctx.beginPath();
    ctx.arc((tail.x + 0.5) * cell, (tail.y + 0.5) * cell, cell * 0.24, 0, Math.PI * 2);
    ctx.fill();

    // Head + expressive eyes looking in current direction
    const head = points[0];
    const hx = (head.x + 0.5) * cell;
    const hy = (head.y + 0.5) * cell;
    const headRadius = cell * 0.42;

    ctx.save();
    ctx.translate(hx, hy);

    // Subtle sunlit crest
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(-state.dir.x * cell * 0.12, -state.dir.y * cell * 0.12, cell * 0.14, 0, Math.PI * 2);
    ctx.fill();

    // Head circle
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.arc(0, 0, headRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.stroke();

    // Eyes offset perpendicular to movement direction
    const perpX = -state.dir.y;
    const perpY = state.dir.x;
    const forward = cell * 0.12;
    const spread = cell * 0.18;
    const eyeRadius = cell * 0.115;
    const pupilRadius = cell * 0.058;

    [-1, 1].forEach((side) => {
      const ex = state.dir.x * forward + perpX * spread * side;
      const ey = state.dir.y * forward + perpY * spread * side;

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#0c2d48";
      ctx.beginPath();
      ctx.arc(
        ex + state.dir.x * cell * 0.032,
        ey + state.dir.y * cell * 0.032,
        pupilRadius,
        0,
        Math.PI * 2
      );
      ctx.fill();
    });

    ctx.restore();
  }

  function drawEffects() {
    for (const p of state.particles) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * (0.6 + 0.4 * alpha), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const pop of state.popups) {
      const alpha = Math.max(0, 1 - pop.life / pop.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = "800 14px ui-rounded, 'SF Pro Rounded', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(12, 45, 72, 0.45)";
      ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }
  }

  function render(now) {
    drawSkyBackground(now);
    drawStarFood(now);
    drawBonusFood(now);
    drawSnake(now);
    drawEffects();
  }

  let prevFrameTime = performance.now();
  function gameLoop(now) {
    const dt = Math.min(0.05, Math.max(0, (now - prevFrameTime) / 1000));
    prevFrameTime = now;

    if (state.status === "playing") {
      let steps = 0;
      while (
        state.status === "playing" &&
        now - state.lastStepTime >= state.stepMs &&
        steps < 3
      ) {
        state.lastStepTime += state.stepMs;
        stepGame(now);
        steps += 1;
      }
      if (steps >= 3) {
        state.lastStepTime = now;
      }
    }

    updateEffects(dt, now);
    render(now);
    requestAnimationFrame(gameLoop);
  }

  // Event bindings
  function bindSegmented(buttons, activeKey, onSelect) {
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        buttons.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onSelect(btn.dataset[activeKey]);
      });
    });
  }

  bindSegmented(borderBtns, "border", (mode) => {
    config.borderMode = mode;
  });

  bindSegmented(speedBtns, "speed", (speed) => {
    config.speedMode = speed;
  });

  startBtn.addEventListener("click", () => {
    startBtn.blur();
    startGame();
  });
  playAgainBtn.addEventListener("click", () => {
    playAgainBtn.blur();
    startGame();
  });
  restartFromPauseBtn.addEventListener("click", () => {
    restartFromPauseBtn.blur();
    startGame();
  });
  resumeBtn.addEventListener("click", () => {
    resumeBtn.blur();
    togglePause();
  });
  pauseBtn.addEventListener("click", () => {
    pauseBtn.blur();
    togglePause();
  });

  menuBtn.addEventListener("click", () => {
    menuBtn.blur();
    state.status = "idle";
    resetBoard();
    showOverlay("start");
    updateHud();
  });

  soundToggle.addEventListener("click", () => {
    soundToggle.blur();
    sfx.enabled = !sfx.enabled;
    saveStorage(SOUND_KEY, sfx.enabled);
    updateSoundButton();
    if (sfx.enabled) sfx.playStart();
  });

  dpadBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.blur();
      const dir = DIRS[btn.dataset.dir];
      if (dir) queueDirection(dir);
    });
  });

  document.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    const isButtonFocused = e.target && e.target.tagName === "BUTTON";

    if (["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
      e.preventDefault();
    }

    if (key === "arrowup" || key === "w") queueDirection(DIRS.up);
    else if (key === "arrowdown" || key === "s") queueDirection(DIRS.down);
    else if (key === "arrowleft" || key === "a") queueDirection(DIRS.left);
    else if (key === "arrowright" || key === "d") queueDirection(DIRS.right);
    else if (key === " " || key === "p") {
      if (key === " " && isButtonFocused && state.status !== "playing") {
        return;
      }
      e.preventDefault();
      if (state.status === "playing" || state.status === "paused") {
        togglePause();
      } else if (state.status === "idle" || state.status === "ended") {
        startGame();
      }
    } else if (key === "enter") {
      if (isButtonFocused) return;
      e.preventDefault();
      if (state.status === "idle" || state.status === "ended") {
        startGame();
      } else if (state.status === "paused") {
        togglePause();
      }
    }
  });

  // Swipe support on canvas
  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      state.touchStart = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (!state.touchStart || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - state.touchStart.x;
      const dy = e.touches[0].clientY - state.touchStart.y;
      const threshold = 24;

      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return;

      if (Math.abs(dx) > Math.abs(dy)) {
        queueDirection(dx > 0 ? DIRS.right : DIRS.left);
      } else {
        queueDirection(dy > 0 ? DIRS.down : DIRS.up);
      }

      // Reset touch anchor so continuous swiping feels responsive
      state.touchStart = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
    },
    { passive: true }
  );

  canvas.addEventListener("touchend", () => {
    state.touchStart = null;
  });

  // Auto-pause if user switches browser tab while playing
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.status === "playing") {
      togglePause();
    }
  });

  window.addEventListener("resize", resizeCanvas);

  // Initialize
  initCanvasAtmosphere();
  resizeCanvas();
  resetBoard();
  updateSoundButton();
  updateHud();
  showOverlay("start");
  requestAnimationFrame(gameLoop);
})();
