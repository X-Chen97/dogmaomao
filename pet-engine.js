/**
 * Small, dependency-free canvas companion. Artwork and timing live in the
 * sprite manifest so new in-between frames can replace the current assets.
 */
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const random = (min, max) => min + Math.random() * (max - min);
const moving = state => /^(walk|run)_/.test(state);
const LABELS = {
  sit: '安静陪着你', happy: '喜欢你摸摸头', stand: '看看周围',
  walk_right: '慢悠悠散步', walk_left: '慢悠悠散步',
  run_right: '开心小跑中', run_left: '开心小跑中',
  eat: '谢谢你的好吃的', jump: '开心得跳起来', held: '轻轻抱起我',
  stretch_right: '舒舒服服伸个懒腰', stretch_left: '舒舒服服伸个懒腰',
  lie: '找个舒服的位置', sleep: '呼噜呼噜，睡个好觉'
};

export class PetEngine {
  constructor(canvas, { onState, onInteraction, onReady, onError } = {}) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new TypeError('PetEngine needs a canvas element.');
    }
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    if (!this.context) throw new Error('这个浏览器暂时无法显示小狗，请换一个现代浏览器试试。');
    this.callbacks = { onState, onInteraction, onReady, onError };
    this.images = new Map();
    this.animations = {};
    this.state = 'sit';
    this.stateTime = 0;
    this.remaining = 12;
    this.auto = true;
    this.follow = false;
    this.restingState = 'sit';
    this.facing = 1;
    this.x = null;
    this.lift = 0;
    this.fallVelocity = 0;
    this.velocity = 0;
    this.gaitCycle = 0;
    this.breathClock = 0;
    this.lastMotionState = 'walk_right';
    this.particles = [];
    this.queue = [];
    this.size = 'medium';
    this._loaded = false;
    this._paused = false;
    this._reducedMotion = false;
    this._destroyed = false;
    this._hidden = document.hidden;
    this._lastTime = 0;
    this._raf = null;
    this._followHold = 0;
    this._pointer = null;
    this._followTarget = null;
    this._tapTimer = null;
    this._lastTap = null;
    this._currentKey = '';
    this._currentSprite = null;
    this._previousSprite = null;
    this._blendRemaining = 0;
    this._renderedState = 'sit';
    this._listeners = [];
    this._originalTouchAction = canvas.style.touchAction;
    this._originalCursor = canvas.style.cursor;
    canvas.style.touchAction = 'none';
    this._bindEvents();
    this.resize();
  }

  get loaded() { return this._loaded; }
  get paused() { return this._paused; }
  get reducedMotion() { return this._reducedMotion; }
  get mode() { return this.follow ? 'follow' : this.auto ? 'auto' : 'manual'; }

  async load() {
    if (this._loadPromise) return this._loadPromise;
    this._loadPromise = this._load();
    return this._loadPromise;
  }

  async _load() {
    try {
      const manifestURL = new URL('./assets/sprites/manifest.json', import.meta.url);
      const response = await fetch(manifestURL);
      if (!response.ok) throw new Error(`素材清单读取失败 (${response.status})`);
      const manifest = await response.json();
      if (manifest.version !== 1 || !manifest.animations || !manifest.canvasSize) {
        throw new Error('小狗素材清单格式不正确');
      }
      this.manifest = manifest;
      this.animations = manifest.animations;
      const required = ['sit', 'happy', 'stand', 'walk_right', 'walk_left', 'run_right', 'run_left',
        'eat', 'jump', 'held', 'stretch_right', 'stretch_left', 'lie', 'sleep'];
      const sources = new Map();
      for (const name of required) {
        const animation = this.animations[name];
        if (!animation || !Array.isArray(animation.frames) || !animation.frames.length) {
          throw new Error(`缺少动作素材：${name}`);
        }
        for (const file of animation.frames) {
          if (typeof file !== 'string' || !/^[a-zA-Z0-9_-]+\.png$/.test(file)) {
            throw new Error('素材名称不正确');
          }
          const key = `${file}:${animation.scale || 1}`;
          if (!sources.has(key)) sources.set(key, { file, scale: animation.scale || 1 });
        }
      }
      await Promise.all([...sources].map(async ([key, source]) => {
        const image = await this._loadImage(new URL(source.file, manifestURL));
        if (!this._destroyed) this.images.set(key, this._normalize(image, source.scale));
      }));
      if (this._destroyed) return this;
      this._loaded = true;
      this._setVisual(0);
      this._draw();
      this._notifyState();
      this._call('onReady', { spriteCount: sources.size });
      this._schedule();
      return this;
    } catch (cause) {
      const error = new Error(`小狗还没准备好：${cause.message || '素材载入失败'}。请刷新页面重试。`);
      error.cause = cause;
      if (!this._destroyed) this._call('onError', error);
      throw error;
    }
  }

  _loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`图片读取失败：${url.pathname.split('/').pop()}`));
      image.src = url.href;
    });
  }

  _normalize(image, poseScale) {
    const source = document.createElement('canvas');
    source.width = image.naturalWidth;
    source.height = image.naturalHeight;
    const context = source.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, source.width, source.height);
    let left = source.width, top = source.height, right = -1, bottom = -1;
    const threshold = this.manifest.alphaThreshold ?? 30;
    for (let y = 0; y < source.height; y++) {
      for (let x = 0; x < source.width; x++) {
        if (data[(y * source.width + x) * 4 + 3] > threshold) {
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
      }
    }
    if (right < left || bottom < top) throw new Error('有一张小狗图片是空的');
    const size = this.manifest.canvasSize;
    const scale = poseScale * size / source.width;
    const width = (right - left + 1) * scale;
    const height = (bottom - top + 1) * scale;
    const x = (size - source.width * scale) / 2 + left * scale;
    const y = size - this.manifest.feetInset - height;
    const normalized = document.createElement('canvas');
    normalized.width = normalized.height = size;
    const target = normalized.getContext('2d');
    target.imageSmoothingEnabled = true;
    target.imageSmoothingQuality = 'high';
    target.drawImage(source, left, top, right - left + 1, bottom - top + 1, x, y, width, height);
    return { canvas: normalized, bounds: { x, y, width, height } };
  }

  action(name) {
    if (!this._loaded || this._destroyed || this._pointer?.dragging) return false;
    const known = ['pet', 'feed', 'walk', 'run', 'sit', 'sleep', 'stretch', 'jump', 'auto'];
    if (!known.includes(name)) return false;
    clearTimeout(this._tapTimer);
    this._tapTimer = null;
    this._lastTap = null;
    this.queue = [];
    const direction = this.facing > 0 ? 'right' : 'left';
    this._followHold = 5;
    if (name === 'auto') {
      this.auto = true;
      this.follow = false;
      this.restingState = 'sit';
      this._enter('sit', random(5, 8));
    } else if (name === 'sit') {
      this.auto = false;
      this.follow = false;
      this.restingState = 'sit';
      this._enter('sit', Infinity);
    } else if (name === 'sleep') {
      this.auto = false;
      this.follow = false;
      this.restingState = 'sleep';
      this._sequence([['lie', 2.4], ['sleep', Infinity]]);
    } else if (name === 'walk' || name === 'run') {
      this.auto = false;
      this.follow = false;
      this.restingState = 'sit';
      this._enter(`${name}_${direction}`, name === 'walk' ? 7 : 3.8);
    } else if (name === 'pet') {
      this._enter('happy', 2.8);
      this._hearts(3);
    } else if (name === 'feed') {
      this._enter('eat', 4.8);
      this._hearts(2);
    } else if (name === 'stretch') {
      this._enter(`stretch_${direction}`, 3.5);
    } else if (name === 'jump') {
      this._enter('jump', 1.7);
      this._hearts(2);
    }
    this._call('onInteraction', { type: name, label: LABELS[this.state] });
    this._setVisual(0);
    this._draw();
    return true;
  }

  setPaused(value) {
    this._paused = Boolean(value);
    if (this._paused) this._cancelFrame();
    else this._schedule();
    this._notifyState();
  }

  setSize(value) {
    if (!['small', 'medium', 'large'].includes(value)) return;
    this.size = value;
    this.resize();
  }

  setFollow(value) {
    this.follow = Boolean(value);
    this._followTarget = null;
    this._followHold = 0;
    this.queue = [];
    if (this.follow) {
      this._enter('sit', Infinity);
    } else {
      this._enter(this.restingState, this.auto ? 10 : Infinity);
    }
    this._notifyState();
  }

  setReducedMotion(value) {
    this._reducedMotion = Boolean(value);
    if (this._reducedMotion) {
      this.velocity = 0;
      this.particles = [];
      this.lift = 0;
      if (this.auto && moving(this.state)) this._enter('sit', 14);
    }
    this._setVisual(0);
    this._draw();
  }

  resize() {
    if (this._destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, rect.width || this.canvas.clientWidth || 640);
    this.height = Math.max(1, rect.height || this.canvas.clientHeight || 460);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    const factor = { small: 0.76, medium: 1, large: 1.24 }[this.size];
    this.petSize = Math.min((this.width < 540 ? 180 : 220) * factor, this.width * 0.72, this.height * 0.68);
    this.ground = this.height * 0.81;
    this.x = this.x === null ? this.width * 0.5 : clamp(this.x, this._minX(), this._maxX());
    this.lift = Math.min(this.lift, Math.max(0, this.ground - this.petSize * 0.55));
    this._draw();
  }

  _minX() { return this.petSize * 0.43 + 12; }
  _maxX() { return Math.max(this._minX(), this.width - this.petSize * 0.43 - 12); }

  _enter(state, duration) {
    this.state = state;
    this.stateTime = 0;
    this.remaining = duration;
    if (state.endsWith('_left')) this.facing = -1;
    if (state.endsWith('_right')) this.facing = 1;
    this._notifyState();
  }

  _sequence(steps) {
    this.queue = steps.slice();
    const step = this.queue.shift();
    if (step) this._enter(...step);
  }

  _finish() {
    const next = this.queue.shift();
    if (next) return this._enter(...next);
    if (this.follow) return this._enter('sit', Infinity);
    if (!this.auto) {
      if (this.restingState === 'sleep' && this.state !== 'sleep') {
        this._sequence([['lie', 2.2], ['sleep', Infinity]]);
      } else this._enter(this.restingState, Infinity);
      return;
    }
    if (['happy', 'eat', 'jump'].includes(this.state) || this.state.startsWith('stretch')) {
      return this._enter('sit', random(9, 15));
    }
    if (this.state === 'sleep') return this._sequence([['lie', 3], ['sit', 12]]);
    this._pickNext();
  }

  _pickNext() {
    const chance = Math.random();
    const direction = this.facing > 0 ? 'right' : 'left';
    if (!this._reducedMotion && chance < 0.30) {
      this._enter(`walk_${direction}`, random(6, 9));
    } else if (!this._reducedMotion && chance < 0.34) {
      this._enter(`run_${direction}`, random(2.4, 3.2));
    } else if (chance < 0.65) {
      this._enter('sit', random(14, 24));
    } else if (chance < 0.80) {
      this._enter('stand', random(7, 12));
    } else if (chance < 0.88) {
      this._sequence([[`stretch_${direction}`, 3.5], ['sit', 14]]);
    } else {
      this._sequence([['lie', random(5, 9)], ['sleep', random(35, 60)], ['lie', 3], ['sit', 12]]);
    }
  }

  /** One bounded simulation step; exposed for deterministic local checks. */
  advance(elapsed) {
    if (!this._loaded || this._destroyed || this._paused || this._hidden) return;
    const dt = clamp(Number(elapsed) || 0, 0, 0.05);
    this.breathClock += dt;
    this._blendRemaining = Math.max(0, this._blendRemaining - dt);
    this._followHold = Math.max(0, this._followHold - dt);
    this._stepParticles(dt);
    if (this._pointer?.dragging) {
      this._setVisual(dt);
      this._draw();
      return;
    }
    this.stateTime += dt;
    if (this.lift > 0) {
      this.fallVelocity += 900 * dt;
      this.lift = Math.max(0, this.lift - this.fallVelocity * dt);
      if (!this.lift) this.fallVelocity = 0;
    }
    if (this.follow && this._followTarget !== null && this._followHold <= 0 && !this._reducedMotion) {
      const distance = this._followTarget - this.x;
      const threshold = this.petSize * (moving(this.state) ? 0.26 : 0.65);
      if (Math.abs(distance) > threshold) {
        const gait = Math.abs(distance) > this.petSize * 2 ? 'run' : 'walk';
        const state = `${gait}_${distance > 0 ? 'right' : 'left'}`;
        if (this.state !== state) this._enter(state, Infinity);
      } else if (moving(this.state)) this._enter('sit', Infinity);
    }
    const animation = this.animations[this.state];
    const locomotion = moving(this.state);
    const speedRatio = this.petSize / 150;
    const target = locomotion && !this._reducedMotion ? animation.speed * speedRatio * this.facing : 0;
    const decay = Math.exp(-dt / 0.23);
    const distance = target * dt + (this.velocity - target) * 0.23 * (1 - decay);
    this.velocity = target + (this.velocity - target) * decay;
    this.x += distance;
    if (locomotion) this.lastMotionState = this.state;
    if (this.x < this._minX() || this.x > this._maxX()) {
      const atRight = this.x > this._maxX();
      this.x = clamp(this.x, this._minX(), this._maxX());
      this.velocity = 0;
      if (locomotion && !this.follow) {
        this.facing = atRight ? -1 : 1;
        const direction = this.facing > 0 ? 'right' : 'left';
        const remaining = Math.max(0, this.remaining - dt);
        if (remaining > 0.9) this._sequence([['stand', 0.7], [`walk_${direction}`, remaining - 0.7]]);
        else this._enter('stand', 0.7);
      }
    }
    let displayed = this.state;
    if (Math.abs(this.velocity) > 3) {
      const gait = this.lastMotionState.startsWith('run_') ? 'run' : 'walk';
      displayed = `${gait}_${this.velocity > 0 ? 'right' : 'left'}`;
    }
    if (moving(displayed)) {
      const gait = this.animations[displayed];
      this.gaitCycle += Math.abs(distance) / (gait.speed * speedRatio * gait.cycleSeconds);
    }
    this._displayState = displayed;
    this.remaining -= dt;
    if (this.remaining <= 0) this._finish();
    this._setVisual(dt);
    this._draw();
  }

  _setVisual() {
    if (!this._loaded) return;
    const state = this._pointer?.dragging ? 'held' :
      Math.abs(this.velocity) > 3 ? this._displayState || this.lastMotionState : this.state;
    const animation = this.animations[state];
    if (!animation) return;
    let index = 0;
    if (moving(state)) index = Math.floor(this.gaitCycle * animation.frames.length);
    else if (state === 'happy') {
      // One slow tilt, one hold, then return. Never oscillates on hover.
      const count = animation.frames.length;
      const tilt = this.stateTime < 0.75 ? clamp((this.stateTime - 0.2) / 0.55, 0, 1) :
        this.stateTime < 1.65 ? 1 : 1 - clamp((this.stateTime - 1.65) / 0.55, 0, 1);
      index = Math.round(tilt * (count - 1));
    } else if (state === 'eat') {
      index = Math.floor(this.stateTime / animation.cycleSeconds * animation.frames.length);
    } else if (animation.frames.length > 1 && animation.cycleSeconds) {
      index = Math.min(animation.frames.length - 1,
        Math.floor(this.stateTime / animation.cycleSeconds * animation.frames.length));
    }
    const file = animation.frames[index % animation.frames.length];
    const key = `${file}:${animation.scale || 1}`;
    const sprite = this.images.get(key);
    if (key !== this._currentKey && sprite) {
      const canBlend = !this._reducedMotion && !moving(state) && !moving(this._renderedState) &&
        state !== 'held' && this._renderedState !== 'held' && state !== 'eat';
      this._previousSprite = canBlend ? this._currentSprite : null;
      this._blendRemaining = this._previousSprite ? 0.18 : 0;
      this._currentSprite = sprite;
      this._currentKey = key;
    }
    this._renderedState = state;
  }

  _draw() {
    const ctx = this.context;
    ctx.setTransform(this.dpr || 1, 0, 0, this.dpr || 1, 0, 0);
    ctx.clearRect(0, 0, this.width || 1, this.height || 1);
    if (!this._loaded || !this._currentSprite) return;
    let bob = 0, scaleX = 1, scaleY = 1;
    const state = this._renderedState;
    if (!this._reducedMotion) {
      if (moving(state)) {
        const gait = this.animations[state];
        const activity = Math.min(1, Math.abs(this.velocity) / (gait.speed * this.petSize / 150));
        bob = (state.startsWith('run') ? 1.9 : 0.6) * this.petSize / 150 * activity *
          (1 - Math.cos(this.gaitCycle * Math.PI * 4)) / 2;
      } else if (state === 'jump') {
        const progress = clamp((this.stateTime - 0.15) / 0.75, 0, 1);
        bob = Math.sin(progress * Math.PI) * this.petSize * 0.18;
      } else if (state.startsWith('stretch')) {
        const amount = Math.sin(clamp(this.stateTime / 3.5, 0, 1) * Math.PI) * 0.012;
        scaleX += amount; scaleY -= amount * 0.4;
      } else if (state !== 'held') {
        scaleY += Math.sin(this.breathClock * Math.PI * 2 / (state === 'sleep' ? 5 : 4.5)) * 0.0035;
      }
    }
    const elevation = this.lift + bob;
    const shadowFactor = clamp(1 - elevation / Math.max(this.petSize, 1), 0.45, 1);
    ctx.save();
    ctx.globalAlpha = 0.10 * shadowFactor;
    ctx.fillStyle = '#6b674d';
    ctx.filter = 'blur(3px)';
    ctx.beginPath();
    ctx.ellipse(this.x, this.ground + 2, this.petSize * 0.25 * shadowFactor, this.petSize * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const canvasSize = this.manifest.canvasSize;
    const anchor = (canvasSize - this.manifest.feetInset) / canvasSize;
    const width = this.petSize * scaleX;
    const height = this.petSize * scaleY;
    const x = this.x - width / 2;
    const y = this.ground - elevation - height * anchor;
    this._drawBounds = { x, y, width, height };
    const previousAlpha = this._previousSprite ? this._blendRemaining / 0.18 : 0;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (previousAlpha > 0) {
      ctx.globalAlpha = previousAlpha;
      ctx.drawImage(this._previousSprite.canvas, x, y, width, height);
    }
    ctx.globalAlpha = 1 - previousAlpha;
    ctx.drawImage(this._currentSprite.canvas, x, y, width, height);
    ctx.globalAlpha = 1;
    for (const particle of this.particles) this._drawHeart(particle);
  }

  _hearts(count) {
    if (this._reducedMotion) return;
    for (let i = 0; i < count; i++) {
      this.particles.push({ x: this.x + random(-this.petSize * 0.2, this.petSize * 0.2),
        y: this.ground - this.petSize * random(0.65, 0.85), vx: random(-9, 9), vy: random(15, 24),
        age: -i * 0.11, life: random(1.4, 1.9), size: random(9, 13) });
    }
    this.particles = this.particles.slice(-12);
  }

  _stepParticles(dt) {
    this.particles = this.particles.filter(p => {
      p.age += dt;
      if (p.age >= 0) { p.x += p.vx * dt; p.y -= p.vy * dt; }
      return p.age < p.life;
    });
  }

  _drawHeart(p) {
    if (p.age < 0) return;
    const ctx = this.context;
    const alpha = Math.sin(Math.PI * clamp(p.age / p.life, 0, 1));
    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    ctx.translate(p.x, p.y);
    ctx.scale(p.size / 20, p.size / 20);
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.bezierCurveTo(-18, -4, -10, -15, 0, -6);
    ctx.bezierCurveTo(10, -15, 18, -4, 0, 7);
    ctx.fillStyle = '#d7737b';
    ctx.fill();
    ctx.restore();
  }

  _point(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  _hit(point) {
    if (!this._drawBounds || !this._currentSprite) return false;
    const draw = this._drawBounds;
    const bounds = this._currentSprite.bounds;
    const ratio = draw.width / this.manifest.canvasSize;
    const verticalRatio = draw.height / this.manifest.canvasSize;
    const pad = 10;
    return point.x >= draw.x + bounds.x * ratio - pad &&
      point.x <= draw.x + (bounds.x + bounds.width) * ratio + pad &&
      point.y >= draw.y + bounds.y * verticalRatio - pad &&
      point.y <= draw.y + (bounds.y + bounds.height) * verticalRatio + pad;
  }

  _bindEvents() {
    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      this._listeners.push(() => target.removeEventListener(type, handler, options));
    };
    listen(this.canvas, 'pointerdown', event => {
      if (!this._loaded || this._paused || this._pointer || event.button !== 0) return;
      const point = this._point(event);
      if (!this._hit(point)) return;
      event.preventDefault();
      this._pointer = { id: event.pointerId, start: point, x: this.x, lift: this.lift,
        dragging: false, time: performance.now() };
      this.canvas.setPointerCapture(event.pointerId);
      this.canvas.style.cursor = 'grabbing';
    });
    listen(this.canvas, 'pointermove', event => {
      const point = this._point(event);
      if (event.pointerType === 'mouse') {
        this._followTarget = clamp(point.x, this._minX(), this._maxX());
      }
      const pointer = this._pointer;
      if (!pointer || pointer.id !== event.pointerId) {
        this.canvas.style.cursor = this._hit(point) ? 'grab' : 'default';
        return;
      }
      const dx = point.x - pointer.start.x, dy = point.y - pointer.start.y;
      if (!pointer.dragging && Math.hypot(dx, dy) > 6) {
        pointer.dragging = true;
        clearTimeout(this._tapTimer);
        this._tapTimer = null;
        this._lastTap = null;
        this.velocity = 0;
        this.fallVelocity = 0;
        this.queue = [];
        this._enter('held', Infinity);
        this._call('onInteraction', { type: 'drag', label: LABELS.held });
      }
      if (pointer.dragging) {
        this.x = clamp(pointer.x + dx, this._minX(), this._maxX());
        this.lift = clamp(pointer.lift - dy, 0, Math.max(0, this.ground - this.petSize * 0.55));
        this._setVisual(0);
        this._draw();
      }
    });
    const release = (event, cancelled = false) => {
      const pointer = this._pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      this._pointer = null;
      if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
      this.canvas.style.cursor = 'grab';
      if (pointer.dragging) {
        this.fallVelocity = 0;
        this._followHold = 4;
        if (this._reducedMotion) this.lift = 0;
        this._enter('sit', 3.5);
        this._setVisual(0);
        this._draw();
        this._call('onInteraction', { type: 'drop', label: '轻轻放下，继续陪你' });
        return;
      }
      if (cancelled || performance.now() - pointer.time > 800) return;
      const now = performance.now();
      const point = this._point(event);
      if (this._lastTap && now - this._lastTap.time < 320 &&
          Math.hypot(point.x - this._lastTap.x, point.y - this._lastTap.y) < 32) {
        this.action('jump');
      } else {
        this._lastTap = { ...point, time: now };
        clearTimeout(this._tapTimer);
        this._tapTimer = setTimeout(() => this.action('pet'), 325);
      }
    };
    listen(this.canvas, 'pointerup', event => release(event));
    listen(this.canvas, 'pointercancel', event => release(event, true));
    listen(this.canvas, 'lostpointercapture', event => {
      if (this._pointer?.id === event.pointerId) release(event, true);
    });
    listen(this.canvas, 'pointerleave', () => {
      if (!this._pointer) {
        this.canvas.style.cursor = 'default';
        this._followTarget = null;
        if (this.follow && moving(this.state)) this._enter('sit', Infinity);
      }
    });
    listen(document, 'visibilitychange', () => {
      this._hidden = document.hidden;
      if (this._hidden) this._cancelFrame();
      else this._schedule();
    });
    listen(window, 'resize', () => this.resize());
    if (typeof ResizeObserver !== 'undefined') {
      this._observer = new ResizeObserver(() => this.resize());
      this._observer.observe(this.canvas);
    }
  }

  _schedule() {
    if (this._raf !== null || !this._loaded || this._paused || this._hidden || this._destroyed) return;
    this._lastTime = 0;
    const frame = timestamp => {
      this._raf = null;
      if (this._paused || this._hidden || this._destroyed) return;
      const dt = this._lastTime ? (timestamp - this._lastTime) / 1000 : 0;
      this._lastTime = timestamp;
      this.advance(dt);
      this._raf = requestAnimationFrame(frame);
    };
    this._raf = requestAnimationFrame(frame);
  }

  _cancelFrame() {
    if (this._raf !== null) cancelAnimationFrame(this._raf);
    this._raf = null;
    this._lastTime = 0;
  }

  _notifyState() {
    this._call('onState', { state: this.state, label: this._paused ? '休息一下，等你回来' : LABELS[this.state] || '陪在你身边',
      mode: this.mode, paused: this._paused });
  }

  _call(name, value) {
    if (typeof this.callbacks[name] === 'function') this.callbacks[name](value);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cancelFrame();
    clearTimeout(this._tapTimer);
    this._observer?.disconnect();
    for (const remove of this._listeners) remove();
    this._listeners = [];
    this._pointer = null;
    this.images.clear();
    this.particles = [];
    this.canvas.style.touchAction = this._originalTouchAction;
    this.canvas.style.cursor = this._originalCursor;
  }
}

export default PetEngine;
