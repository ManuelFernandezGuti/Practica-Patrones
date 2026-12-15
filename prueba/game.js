/**
 * Arkanoid — Motor de juego en HTML5 Canvas
 * Sin dependencias externas. Soporta teclado, ratón y control táctil.
 */
(() => {
  'use strict';

  // Dimensiones lógicas internas (escaladas automáticamente a cualquier pantalla/DPR)
  const WORLD_W = 800;
  const WORLD_H = 550;

  const BRICK_TYPES = {
    1: { color: '#ef6445', shade: '#c4482d', points: 50, hits: 1 },  // Coral
    2: { color: '#f2a32c', shade: '#c78016', points: 70, hits: 1 },  // Ámbar
    3: { color: '#2ab3a3', shade: '#1c8578', points: 80, hits: 1 },  // Turquesa
    4: { color: '#4d96db', shade: '#3371ad', points: 90, hits: 1 },  // Azul acero
    5: { color: '#9aa5b8', shade: '#6b7587', points: 140, hits: 2 }, // Blindado (2 golpes)
    6: { color: '#f5cb5c', shade: '#c9a034', points: 200, hits: 2 }  // Oro (2 golpes)
  };

  const POWERUP_TYPES = [
    { id: 'WIDE', label: 'W', color: '#2ab3a3' },
    { id: 'MULTI', label: 'M', color: '#f2a32c' },
    { id: 'LIFE', label: '+1', color: '#ef6445' }
  ];

  // 3 niveles diseñados a mano (10 columnas)
  const LEVELS = [
    [
      [5, 5, 6, 5, 5, 5, 5, 6, 5, 5],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
      [3, 3, 3, 3, 3, 3, 3, 3, 3, 3],
      [4, 4, 4, 4, 4, 4, 4, 4, 4, 4]
    ],
    [
      [0, 0, 6, 5, 5, 5, 5, 6, 0, 0],
      [0, 1, 1, 2, 2, 2, 2, 1, 1, 0],
      [3, 3, 2, 4, 6, 6, 4, 2, 3, 3],
      [0, 3, 3, 2, 4, 4, 2, 3, 3, 0],
      [0, 0, 5, 1, 1, 1, 1, 5, 0, 0],
      [0, 0, 0, 5, 5, 5, 5, 0, 0, 0]
    ],
    [
      [6, 5, 1, 0, 0, 0, 0, 1, 5, 6],
      [5, 2, 2, 1, 0, 0, 1, 2, 2, 5],
      [5, 3, 3, 2, 6, 6, 2, 3, 3, 5],
      [5, 4, 4, 3, 5, 5, 3, 4, 4, 5],
      [1, 1, 5, 4, 4, 4, 4, 5, 1, 1],
      [2, 2, 2, 5, 5, 5, 5, 2, 2, 2]
    ]
  ];

  // Sintetizador ligero con Web Audio API (sin archivos externos)
  class SoundEffects {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    ensureContext() {
      if (!this.enabled) return false;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return Boolean(this.ctx);
    }

    tone(freq, duration = 0.07, type = 'triangle', gainVal = 0.09) {
      if (!this.ensureContext()) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    paddleHit() { this.tone(330, 0.06, 'triangle', 0.1); }
    wallHit() { this.tone(240, 0.04, 'sine', 0.07); }
    brickHit(destroyed) {
      this.tone(destroyed ? 540 : 390, destroyed ? 0.08 : 0.05, 'square', 0.06);
    }
    powerUp() {
      this.tone(523, 0.07, 'triangle', 0.1);
      setTimeout(() => this.tone(659, 0.1, 'triangle', 0.1), 65);
    }
    loseLife() {
      this.tone(190, 0.18, 'sawtooth', 0.08);
    }
    winLevel() {
      [523, 659, 784].forEach((f, idx) => {
        setTimeout(() => this.tone(f, 0.11, 'triangle', 0.1), idx * 80);
      });
    }
  }

  // Referencias al DOM
  const canvas = document.getElementById('arkanoid-canvas');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score-value');
  const highScoreEl = document.getElementById('highscore-value');
  const livesEl = document.getElementById('lives-value');
  const levelEl = document.getElementById('level-indicator');
  const overlayEl = document.getElementById('game-overlay');
  const overlayTitleEl = document.getElementById('overlay-title');
  const overlaySubtitleEl = document.getElementById('overlay-subtitle');
  const startBtn = document.getElementById('start-game-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const restartBtn = document.getElementById('restart-btn');
  const soundBtn = document.getElementById('sound-toggle-btn');

  const sfx = new SoundEffects();
  const STORAGE_KEY = 'arkanoid_highscore_v1';

  const state = {
    mode: 'MENU', // MENU | PLAYING | PAUSED | GAMEOVER | VICTORY
    score: 0,
    highScore: Number(localStorage.getItem(STORAGE_KEY) || 0),
    lives: 3,
    levelIndex: 0,
    wideTimer: 0,
    keys: { left: false, right: false },
    paddle: {
      x: WORLD_W / 2 - 58,
      y: WORLD_H - 36,
      baseWidth: 116,
      width: 116,
      height: 14,
      speed: 560
    },
    balls: [],
    bricks: [],
    particles: [],
    powerUps: []
  };

  highScoreEl.textContent = String(state.highScore);

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  }

  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function createAttachedBall() {
    return {
      x: state.paddle.x + state.paddle.width / 2,
      y: state.paddle.y - 9,
      vx: 0,
      vy: 0,
      radius: 7.5,
      speed: 390 + state.levelIndex * 28,
      attached: true
    };
  }

  function launchAttachedBalls() {
    let launched = false;
    for (const ball of state.balls) {
      if (ball.attached) {
        const angle = -Math.PI / 2 + (Math.random() * 0.44 - 0.22);
        ball.vx = Math.cos(angle) * ball.speed;
        ball.vy = Math.sin(angle) * ball.speed;
        ball.attached = false;
        launched = true;
      }
    }
    if (launched) sfx.paddleHit();
  }

  function buildLevel(index) {
    const layout = LEVELS[index % LEVELS.length];
    const cols = 10;
    const padX = 44;
    const topOffset = 58;
    const gap = 6;
    const brickW = (WORLD_W - padX * 2 - gap * (cols - 1)) / cols;
    const brickH = 24;

    state.bricks = [];
    for (let r = 0; r < layout.length; r++) {
      for (let c = 0; c < cols; c++) {
        const typeId = layout[r][c];
        if (!typeId) continue;
        const spec = BRICK_TYPES[typeId];
        state.bricks.push({
          x: padX + c * (brickW + gap),
          y: topOffset + r * (brickH + gap),
          w: brickW,
          h: brickH,
          color: spec.color,
          shade: spec.shade,
          points: spec.points,
          maxHits: spec.hits,
          hitsLeft: spec.hits
        });
      }
    }
  }

  function resetPaddleAndBall() {
    state.wideTimer = 0;
    state.paddle.width = state.paddle.baseWidth;
    state.paddle.x = (WORLD_W - state.paddle.width) / 2;
    state.balls = [createAttachedBall()];
    state.powerUps = [];
  }

  function updateHUD() {
    scoreEl.textContent = String(state.score);
    highScoreEl.textContent = String(state.highScore);
    livesEl.textContent = String(state.lives);
    levelEl.textContent = `Nivel ${state.levelIndex + 1}`;
  }

  function showOverlay(title, subtitle, buttonLabel) {
    overlayTitleEl.textContent = title;
    overlaySubtitleEl.textContent = subtitle;
    startBtn.textContent = buttonLabel;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  function startNewGame() {
    sfx.ensureContext();
    state.score = 0;
    state.lives = 3;
    state.levelIndex = 0;
    state.particles = [];
    buildLevel(0);
    resetPaddleAndBall();
    state.mode = 'PLAYING';
    pauseBtn.textContent = 'Pausa';
    updateHUD();
    hideOverlay();
  }

  function togglePause() {
    if (state.mode === 'PLAYING') {
      state.mode = 'PAUSED';
      pauseBtn.textContent = 'Reanudar';
      showOverlay('Juego en pausa', 'Pulsa Espacio o el botón inferior para continuar la partida.', 'Continuar');
    } else if (state.mode === 'PAUSED') {
      state.mode = 'PLAYING';
      pauseBtn.textContent = 'Pausa';
      hideOverlay();
    }
  }

  function spawnParticles(x, y, color) {
    for (let i = 0; i < 10; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 50 + Math.random() * 160;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.42 + Math.random() * 0.2,
        maxLife: 0.62,
        size: 2.5 + Math.random() * 2.5,
        color
      });
    }
  }

  function maybeSpawnPowerUp(brick) {
    if (Math.random() > 0.2) return;
    const spec = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    state.powerUps.push({
      x: brick.x + brick.w / 2,
      y: brick.y + brick.h / 2,
      w: 34,
      h: 17,
      vy: 155,
      id: spec.id,
      label: spec.label,
      color: spec.color
    });
  }

  function applyPowerUp(typeId) {
    sfx.powerUp();
    if (typeId === 'WIDE') {
      state.wideTimer = 12;
      const center = state.paddle.x + state.paddle.width / 2;
      state.paddle.width = Math.round(state.paddle.baseWidth * 1.48);
      state.paddle.x = Math.max(12, Math.min(WORLD_W - state.paddle.width - 12, center - state.paddle.width / 2));
    } else if (typeId === 'MULTI') {
      launchAttachedBalls();
      const source = state.balls[0];
      if (source) {
        const offsets = [-0.34, 0.34];
        for (const offset of offsets) {
          if (state.balls.length >= 6) break;
          const baseAngle = Math.atan2(source.vy, source.vx) + offset;
          state.balls.push({
            x: source.x,
            y: source.y,
            vx: Math.cos(baseAngle) * source.speed,
            vy: -Math.abs(Math.sin(baseAngle) * source.speed) || -source.speed * 0.8,
            radius: source.radius,
            speed: source.speed,
            attached: false
          });
        }
      }
    } else if (typeId === 'LIFE') {
      state.lives = Math.min(6, state.lives + 1);
      updateHUD();
    }
  }

  function addScore(pts) {
    state.score += pts;
    if (state.score > state.highScore) {
      state.highScore = state.score;
      localStorage.setItem(STORAGE_KEY, String(state.highScore));
    }
    updateHUD();
  }

  function clampPaddle() {
    const margin = 10;
    if (state.paddle.x < margin) state.paddle.x = margin;
    if (state.paddle.x + state.paddle.width > WORLD_W - margin) {
      state.paddle.x = WORLD_W - margin - state.paddle.width;
    }
  }

  function update(dt) {
    if (state.mode !== 'PLAYING') return;

    // Temporizador de pala ancha
    if (state.wideTimer > 0) {
      state.wideTimer -= dt;
      if (state.wideTimer <= 0) {
        const center = state.paddle.x + state.paddle.width / 2;
        state.paddle.width = state.paddle.baseWidth;
        state.paddle.x = center - state.paddle.width / 2;
        clampPaddle();
      }
    }

    // Movimiento por teclado
    const dir = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);
    if (dir !== 0) {
      state.paddle.x += dir * state.paddle.speed * dt;
      clampPaddle();
    }

    // Actualizar bolas
    for (let i = state.balls.length - 1; i >= 0; i--) {
      const ball = state.balls[i];
      if (ball.attached) {
        ball.x = state.paddle.x + state.paddle.width / 2;
        ball.y = state.paddle.y - ball.radius - 1.5;
        continue;
      }

      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;

      // Rebote paredes laterales y techo
      if (ball.x - ball.radius < 8) {
        ball.x = 8 + ball.radius;
        ball.vx = Math.abs(ball.vx);
        sfx.wallHit();
      } else if (ball.x + ball.radius > WORLD_W - 8) {
        ball.x = WORLD_W - 8 - ball.radius;
        ball.vx = -Math.abs(ball.vx);
        sfx.wallHit();
      }

      if (ball.y - ball.radius < 8) {
        ball.y = 8 + ball.radius;
        ball.vy = Math.abs(ball.vy);
        sfx.wallHit();
      }

      // Colisión con la pala
      const p = state.paddle;
      if (
        ball.vy > 0 &&
        ball.x + ball.radius >= p.x &&
        ball.x - ball.radius <= p.x + p.width &&
        ball.y + ball.radius >= p.y &&
        ball.y - ball.radius <= p.y + p.height
      ) {
        const hitNorm = ((ball.x - (p.x + p.width / 2)) / (p.width / 2));
        const clamped = Math.max(-0.92, Math.min(0.92, hitNorm));
        const bounceAngle = clamped * (Math.PI * 0.36); // Máximo ~65 grados
        ball.vx = Math.sin(bounceAngle) * ball.speed;
        ball.vy = -Math.cos(bounceAngle) * ball.speed;
        ball.y = p.y - ball.radius - 0.5;
        sfx.paddleHit();
      }

      // Colisión con ladrillos
      for (let bIdx = state.bricks.length - 1; bIdx >= 0; bIdx--) {
        const brick = state.bricks[bIdx];
        const closestX = Math.max(brick.x, Math.min(ball.x, brick.x + brick.w));
        const closestY = Math.max(brick.y, Math.min(ball.y, brick.y + brick.h));
        const dx = ball.x - closestX;
        const dy = ball.y - closestY;

        if (dx * dx + dy * dy <= ball.radius * ball.radius) {
          // Determinar eje de rebote
          const overlapLeft = (ball.x + ball.radius) - brick.x;
          const overlapRight = (brick.x + brick.w) - (ball.x - ball.radius);
          const overlapTop = (ball.y + ball.radius) - brick.y;
          const overlapBottom = (brick.y + brick.h) - (ball.y - ball.radius);
          const minOverlapX = Math.min(overlapLeft, overlapRight);
          const minOverlapY = Math.min(overlapTop, overlapBottom);

          if (minOverlapX < minOverlapY) {
            ball.vx = -ball.vx;
          } else {
            ball.vy = -ball.vy;
          }

          brick.hitsLeft -= 1;
          if (brick.hitsLeft <= 0) {
            state.bricks.splice(bIdx, 1);
            addScore(brick.points);
            spawnParticles(brick.x + brick.w / 2, brick.y + brick.h / 2, brick.color);
            maybeSpawnPowerUp(brick);
            sfx.brickHit(true);
          } else {
            addScore(15);
            sfx.brickHit(false);
          }
          break; // Solo un ladrillo por frame por bola
        }
      }

      // Bola perdida por debajo
      if (ball.y - ball.radius > WORLD_H + 12) {
        state.balls.splice(i, 1);
      }
    }

    // Si no quedan bolas en pantalla
    if (state.balls.length === 0) {
      state.lives -= 1;
      sfx.loseLife();
      updateHUD();
      if (state.lives <= 0) {
        state.mode = 'GAMEOVER';
        showOverlay(
          'Fin de la partida',
          `Puntuación final: ${state.score} puntos. ¿Quieres intentarlo de nuevo?`,
          'Jugar otra vez'
        );
        return;
      }
      resetPaddleAndBall();
    }

    // Actualizar cápsulas de potenciadores
    const p = state.paddle;
    for (let i = state.powerUps.length - 1; i >= 0; i--) {
      const item = state.powerUps[i];
      item.y += item.vy * dt;

      if (
        item.x + item.w / 2 >= p.x &&
        item.x - item.w / 2 <= p.x + p.width &&
        item.y + item.h / 2 >= p.y &&
        item.y - item.h / 2 <= p.y + p.height
      ) {
        applyPowerUp(item.id);
        state.powerUps.splice(i, 1);
        continue;
      }

      if (item.y - item.h > WORLD_H) {
        state.powerUps.splice(i, 1);
      }
    }

    // Actualizar partículas
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) {
        state.particles.splice(i, 1);
      }
    }

    // Comprobar si se completó el nivel
    if (state.bricks.length === 0) {
      sfx.winLevel();
      if (state.levelIndex + 1 < LEVELS.length) {
        state.levelIndex += 1;
        buildLevel(state.levelIndex);
        resetPaddleAndBall();
        updateHUD();
      } else {
        state.mode = 'VICTORY';
        showOverlay(
          '¡Victoria completada!',
          `Has superado los ${LEVELS.length} niveles con ${state.score} puntos.`,
          'Jugar de nuevo'
        );
      }
    }
  }

  function roundRect(context, x, y, w, h, r) {
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + w, y, x + w, y + h, r);
    context.arcTo(x + w, y + h, x, y + h, r);
    context.arcTo(x, y + h, x, y, r);
    context.arcTo(x, y, x + w, y, r);
    context.closePath();
  }

  function render() {
    const scaleX = canvas.width / WORLD_W;
    const scaleY = canvas.height / WORLD_H;

    ctx.save();
    ctx.scale(scaleX, scaleY);

    // Fondo limpio con viñeta sutil
    const bgGrad = ctx.createRadialGradient(WORLD_W / 2, WORLD_H * 0.35, 60, WORLD_W / 2, WORLD_H / 2, WORLD_W * 0.75);
    bgGrad.addColorStop(0, '#141923');
    bgGrad.addColorStop(1, '#0c0f16');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // Ladrillos
    for (const brick of state.bricks) {
      roundRect(ctx, brick.x, brick.y, brick.w, brick.h, 4);
      ctx.fillStyle = brick.color;
      ctx.fill();

      // Bisel inferior para volumen táctil
      ctx.fillStyle = brick.shade;
      ctx.fillRect(brick.x + 2, brick.y + brick.h - 4, brick.w - 4, 3);

      // Marca visual si es un bloque blindado dañado
      if (brick.maxHits > 1 && brick.hitsLeft === 1) {
        ctx.strokeStyle = 'rgba(12, 15, 22, 0.65)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(brick.x + brick.w * 0.28, brick.y + 4);
        ctx.lineTo(brick.x + brick.w * 0.48, brick.y + brick.h * 0.55);
        ctx.lineTo(brick.x + brick.w * 0.68, brick.y + brick.h - 4);
        ctx.stroke();
      }
    }

    // Potenciadores en caída
    ctx.font = '700 11px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const item of state.powerUps) {
      roundRect(ctx, item.x - item.w / 2, item.y - item.h / 2, item.w, item.h, 8);
      ctx.fillStyle = item.color;
      ctx.fill();
      ctx.fillStyle = '#0d1017';
      ctx.fillText(item.label, item.x, item.y + 0.5);
    }

    // Pala
    const p = state.paddle;
    roundRect(ctx, p.x, p.y, p.width, p.height, 7);
    ctx.fillStyle = state.wideTimer > 0 ? '#2ab3a3' : '#e8ecf2';
    ctx.fill();

    // Núcleo central de la pala
    roundRect(ctx, p.x + p.width * 0.3, p.y + 3, p.width * 0.4, p.height - 6, 3);
    ctx.fillStyle = '#f2a32c';
    ctx.fill();

    // Bolas
    for (const ball of state.balls) {
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
      ctx.fillStyle = '#fdf8ee';
      ctx.fill();

      if (ball.attached && state.mode === 'PLAYING') {
        ctx.font = '600 12px Inter, sans-serif';
        ctx.fillStyle = 'rgba(235, 238, 245, 0.62)';
        ctx.textAlign = 'center';
        ctx.fillText('Haz clic o pulsa Espacio para lanzar', WORLD_W / 2, WORLD_H - 72);
      }
    }

    // Partículas
    for (const pt of state.particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  // Controles de ratón y táctiles
  function movePaddleToClientX(clientX) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * WORLD_W;
    state.paddle.x = relX - state.paddle.width / 2;
    clampPaddle();
  }

  canvas.addEventListener('mousemove', (e) => {
    if (state.mode === 'PLAYING') {
      movePaddleToClientX(e.clientX);
    }
  });

  canvas.addEventListener('click', () => {
    if (state.mode === 'PLAYING') {
      sfx.ensureContext();
      launchAttachedBalls();
    }
  });

  canvas.addEventListener('touchmove', (e) => {
    if (state.mode === 'PLAYING' && e.touches.length > 0) {
      e.preventDefault();
      movePaddleToClientX(e.touches[0].clientX);
    }
  }, { passive: false });

  canvas.addEventListener('touchstart', (e) => {
    if (state.mode === 'PLAYING' && e.touches.length > 0) {
      sfx.ensureContext();
      movePaddleToClientX(e.touches[0].clientX);
      launchAttachedBalls();
    }
  }, { passive: true });

  // Teclado
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      state.keys.left = true;
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      state.keys.right = true;
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (state.mode === 'MENU' || state.mode === 'GAMEOVER' || state.mode === 'VICTORY') {
        startNewGame();
      } else if (state.mode === 'PLAYING') {
        const hasAttached = state.balls.some((b) => b.attached);
        if (hasAttached) {
          launchAttachedBalls();
        } else {
          togglePause();
        }
      } else if (state.mode === 'PAUSED') {
        togglePause();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      state.keys.left = false;
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      state.keys.right = false;
    }
  });

  // Botones UI
  startBtn.addEventListener('click', () => {
    if (state.mode === 'PAUSED') {
      togglePause();
    } else {
      startNewGame();
    }
  });

  pauseBtn.addEventListener('click', () => {
    togglePause();
  });

  restartBtn.addEventListener('click', () => {
    startNewGame();
  });

  soundBtn.addEventListener('click', () => {
    sfx.enabled = !sfx.enabled;
    soundBtn.textContent = `Sonido: ${sfx.enabled ? 'ON' : 'OFF'}`;
  });

  // Inicialización de escena de fondo para el menú
  buildLevel(0);
  resetPaddleAndBall();
  updateHUD();

  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.033, (now - lastTime) / 1000);
    lastTime = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
