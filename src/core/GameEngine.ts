import { ACESFilmicToneMapping, PCFShadowMap, Scene, Timer, Vector3, WebGLRenderer, type Object3D } from 'three';
import { AssetFactory } from '../assets/AssetFactory';
import { DemonEntity } from '../entities/DemonEntity';
import { HorsePlayer } from '../entities/HorsePlayer';
import { Projectiles } from '../entities/Projectiles';
import { RopeTether } from '../entities/RopeTether';
import type { CompassMark } from '../ui/Compass';
import { DELIVERY_LINES, Dialogues, FALL_LINES, OPENING_LINES } from '../ui/Dialogues';
import { HUD } from '../ui/HUD';
import { Menus } from '../ui/Menus';
import { el } from '../ui/dom';
import { TouchControls } from '../ui/TouchControls';
import { Altar } from '../world/Altar';
import { Atmosphere } from '../world/Atmosphere';
import { BeaconZone } from '../world/BeaconZone';
import { Birds } from '../world/Birds';
import { Boundary } from '../world/Boundary';
import { Foliage } from '../world/Foliage';
import { Obstacles } from '../world/Obstacles';
import { Particles } from '../world/Particles';
import { createWorldUniforms } from '../world/Shading';
import { Terrain } from '../world/Terrain';
import { AudioManager } from './AudioManager';
import { CameraRig } from './CameraRig';
import { BOW, HORSE, HUNTS, MAX_DT, PLAYER, QUALITY, TENSION_MAX, ZONES } from './Config';
import { CombatDirector } from './CombatDirector';
import { HuntDirector } from './HuntDirector';
import { InputManager } from './InputManager';
import { clamp, damp, smoothstep } from './MathUtils';
import { loadSettings, saveSettings, type SettingsData } from './Settings';
import { StateMachine, type GameState } from './StateMachine';

export class GameEngine {
  readonly state: StateMachine;
  readonly horse: HorsePlayer;
  readonly rope: RopeTether;
  readonly hunts: HuntDirector;
  readonly input: InputManager;
  readonly combat: CombatDirector;
  playTime = 0;

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly timer = new Timer();
  private readonly uniforms = createWorldUniforms();
  private readonly terrain: Terrain;
  private readonly atmosphere: Atmosphere;
  private readonly boundary: Boundary;
  private readonly foliage: Foliage;
  private readonly altar: Altar;
  private readonly zones: BeaconZone[];
  private readonly birds: Birds;
  private readonly entity: DemonEntity;
  private readonly dust = new Particles(420, false);
  private readonly sparks = new Particles(520, true);
  private readonly flames = new Particles(900, true);
  private readonly projectiles: Projectiles;
  private readonly fallScreen = el('div', 'fall');
  private readonly cameraRig: CameraRig;
  private readonly audio = new AudioManager();
  private readonly settings: SettingsData = loadSettings();
  private readonly hud = new HUD();
  private readonly dialogues = new Dialogues();
  private readonly menus: Menus;
  private readonly touch: TouchControls | null;
  private readonly resizeObserver: ResizeObserver;
  private readonly abort = new AbortController();

  private width = 1;
  private height = 1;
  private pausedAt = 0;
  private deliveryTime = 0;
  private deliveryLanded = false;
  private flare = 0;
  private ambientClock = 0;
  private rideHintTime = 0;
  private fallTime = 0;
  private falls = 0;
  private weakSmoke = 0;
  private readonly aim = new Vector3();
  private readonly view = new Vector3();
  private readonly eye = new Vector3();
  private readonly look = new Vector3();

  constructor(private readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.domElement.className = 'stage';
    this.renderer.domElement.tabIndex = -1;
    host.append(this.renderer.domElement);

    const assets = new AssetFactory(this.uniforms);
    const obstacles = new Obstacles();
    this.terrain = new Terrain(this.uniforms);
    this.atmosphere = new Atmosphere(this.uniforms);
    this.boundary = new Boundary(this.uniforms);
    this.altar = new Altar(assets, obstacles, this.uniforms);
    this.zones = ZONES.map((z, i) => new BeaconZone(i, z.x, z.z, this.terrain, obstacles, assets, this.uniforms));
    this.foliage = new Foliage(this.terrain, obstacles, assets, this.uniforms);
    this.birds = new Birds(this.uniforms);
    this.entity = new DemonEntity(this.uniforms);
    this.horse = new HorsePlayer(assets, this.terrain, obstacles, this.boundary, {
      onHoof: (strength, wet) => this.hoof(strength, wet),
      onImpact: (kind, speed) => {
        this.audio.impact(clamp(speed / 22, 0.35, 1));
        this.cameraRig.addShake(clamp(speed / 26, 0.25, 0.9));
        this.rope.jolt(kind, speed);
      },
      onJump: () => this.audio.jump(),
      onLand: () => {
        this.audio.land();
        this.cameraRig.addShake(0.16);
        for (let i = 0; i < 4; i++) this.puff(1);
      },
    });
    this.rope = new RopeTether(obstacles, this.uniforms, {
      onAttach: (c) => {
        this.audio.latch();
        this.audio.cry(c.stats.voicePitch, 1);
        this.cameraRig.addShake(0.35);
        this.spark(c.collar, 26, 7);
        this.hunts.setBeacon(false);
        this.hud.notify(`${c.stats.name} laçada`);
      },
      onSnap: (c, at) => {
        this.audio.snapRope();
        this.audio.cry(c.stats.voicePitch, 0.8);
        this.cameraRig.addShake(0.6);
        this.spark(at, 60, 12);
        this.hunts.setBeacon(true);
        this.hud.notify('A corda se rompeu');
      },
      onSnag: (at) => { if (Math.random() < 0.5) this.spark(at, 2, 5); },
    });
    this.hunts = new HuntDirector(this.scene, assets, this.terrain, this.zones, this.rope, this.altar.position);
    this.hunts.onLock = () => this.audio.lockOn();
    this.hunts.onStruggle = (pitch) => this.audio.cry(pitch, 0.7);
    this.cameraRig = new CameraRig(this.terrain);
    this.projectiles = new Projectiles(this.scene, assets, this.uniforms, this.terrain, obstacles, this.flames, this.dust, {
      onArrowHit: (at, damage) => {
        const c = this.hunts.creature;
        if (!c) return;
        this.audio.arrowHit();
        this.spark(at, 14, 6, 0xff8a4a);
        this.combat.strike(c, damage);
      },
      onExplosion: (at) => {
        const d = at.distanceTo(this.horse.position);
        this.audio.explosion(clamp(1.15 - d / 90, 0.15, 1));
        this.cameraRig.addShake(0.5 * (1 - smoothstep(4, 40, d)));
        if (this.state.is('PLAYING_RIDING') && this.combat.blast(at, this.horse)) this.horse.stagger(0.4, 0.6);
      },
    });
    this.combat = new CombatDirector(this.projectiles, {
      onDraw: () => this.audio.drawBow(),
      onRelease: (power) => this.audio.releaseBow(power),
      onInhale: (c) => {
        this.audio.inhale();
        this.audio.cry(c.stats.voicePitch * 0.8, 0.45);
      },
      onSpit: () => this.audio.spit(),
      onHurt: () => {
        this.audio.hurt();
        this.cameraRig.addShake(0.5);
      },
      onWeakened: (c) => {
        this.audio.weakened();
        this.audio.cry(c.stats.voicePitch * 0.75, 1);
        this.hud.notify('Ela cedeu. Troque o arco pelo laço');
      },
    });

    this.scene.add(
      this.atmosphere.group, this.terrain.group, this.boundary.group, this.foliage.group, this.altar.group,
      ...this.zones.map((z) => z.group), this.birds.mesh, this.entity.group, this.horse.rig.root, this.rope.group,
      this.dust.points, this.sparks.points, this.flames.points,
    );

    // ---- interface e entrada
    this.input = new InputManager(this.renderer.domElement);
    this.input.onPointerReleased = () => this.pause();
    this.menus = new Menus({
      onPlay: () => { this.audio.unlock(); this.audio.click(); this.state.go('INTRO'); },
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onIntroDone: () => this.startRiding(),
      onKeepRiding: () => { this.state.go('PLAYING_RIDING'); void this.input.lock(); },
      onSettings: (changed) => this.applySettings(changed),
    }, this.settings);
    this.touch = TouchControls.supported() ? new TouchControls(this.input, () => this.pause()) : null;
    this.hud.muteButton.addEventListener('click', () => {
      this.applySettings({ muted: !this.settings.muted });
      this.hud.muteButton.blur();
    });
    this.dialogues.onLine = (seconds) => this.audio.voice(seconds);
    host.append(this.fallScreen, this.hud.root, this.dialogues.root, this.menus.root, this.hud.muteButton);
    if (this.touch) {
      host.append(this.touch.root);
      host.classList.add('is-touch');
    }

    this.state = new StateMachine((next, previous) => this.enter(next, previous));
    this.applySettings({});
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); }, { signal: this.abort.signal });
    this.timer.connect(document);
    this.resetWorld();
    this.menus.show('title');
    this.titleCamera(100);
    this.warmUp();
  }

  /** Desenha uma vez tudo o que começa escondido, para o primeiro disparo não travar compilando shaders. */
  private warmUp(): void {
    const hidden: Object3D[] = [];
    for (const root of [this.projectiles.group, this.horse.rig.root, this.rope.group]) {
      root.traverse((o) => { if (!o.visible) hidden.push(o); });
    }
    const culled = hidden.filter((o) => o.frustumCulled);
    hidden.forEach((o) => { o.visible = true; o.traverse((c) => { if (c.frustumCulled) culled.push(c); }); });
    culled.forEach((o) => { o.frustumCulled = false; });
    this.render();
    hidden.forEach((o) => { o.visible = false; });
    culled.forEach((o) => { o.frustumCulled = true; });
  }

  start(): void {
    this.renderer.setAnimationLoop((time) => {
      this.timer.update(time);
      this.update(Math.min(this.timer.getDelta(), MAX_DT));
      this.render();
    });
  }

  /** Avança a simulação; separado do desenho para poder ser testado sem tela. */
  update(dt: number): void {
    if (this.input.consume('mute')) this.applySettings({ muted: !this.settings.muted });
    // O ESC que solta o ponteiro também pode chegar como tecla; não deixa ele despausar.
    if (this.input.consume('pause') && performance.now() - this.pausedAt > 300) {
      if (this.state.is('PAUSED')) this.resume();
      else this.pause();
    }
    if (dt <= 0 || this.state.is('PAUSED')) return;

    switch (this.state.current) {
      case 'TITLE':
        this.horse.coast(dt);
        this.titleCamera(dt);
        break;
      case 'INTRO':
        if (this.input.consume('confirm') || this.input.consume('jump')) this.menus.nextCard();
        else this.menus.updateIntro(dt);
        this.horse.coast(dt);
        this.titleCamera(dt);
        break;
      case 'PLAYING_RIDING': this.ride(dt); break;
      case 'FALLEN': this.fall(dt); break;
      case 'ALTAR_DELIVERY': this.deliver(dt); break;
      default:
        this.horse.coast(dt);
        this.orbitAltar(dt);
    }
    this.updateWorld(dt);
  }

  render(): void { this.renderer.render(this.scene, this.cameraRig.camera); }

  /** Dados do desenho do último quadro, para medir desempenho. */
  get stats(): { calls: number; triangles: number; geometries: number; textures: number; programs: number } {
    const { render, memory, programs } = this.renderer.info;
    return { calls: render.calls, triangles: render.triangles, geometries: memory.geometries, textures: memory.textures, programs: programs?.length ?? 0 };
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.timer.dispose();
    this.input.dispose();
    this.audio.dispose();
    this.hud.dispose();
    this.hunts.clearCreature();
    this.projectiles.dispose();
    for (const d of [this.flames, this.rope, this.horse, this.entity, this.birds, this.foliage, this.altar, this.boundary, this.atmosphere, this.terrain, this.dust, this.sparks, ...this.zones]) d.dispose();
    this.uniforms.uNoise.value.dispose();
    this.renderer.dispose();
    this.host.replaceChildren();
  }

  // ---------------------------------------------------------------- estados

  private enter(next: GameState, previous: GameState): void {
    const riding = next === 'PLAYING_RIDING';
    this.input.gameplay = riding;
    this.input.flush();
    this.hud.visible = riding || next === 'ALTAR_DELIVERY';
    if (this.touch) this.touch.visible = riding;
    this.menus.show(next === 'TITLE' ? 'title' : next === 'INTRO' ? 'intro' : next === 'PAUSED' ? 'pause' : next === 'CREDITS' ? 'chapter' : null, this.playTime);

    if (next === 'PAUSED') {
      this.pausedAt = performance.now();
      this.input.unlock();
      this.audio.suspend();
    } else if (previous === 'PAUSED') {
      this.audio.resume();
    }
    if (next === 'INTRO' && previous !== 'PAUSED') this.menus.startIntro();
    if (next === 'CREDITS') this.input.unlock();
    if (next === 'ALTAR_DELIVERY' && previous !== 'PAUSED') this.beginDelivery();
    if (next === 'FALLEN' && previous !== 'PAUSED') this.beginFall();
    this.fallScreen.classList.toggle('on', next === 'FALLEN' || (next === 'PAUSED' && previous === 'FALLEN'));
    if (riding && previous !== 'PAUSED') this.cameraRig.snap(this.horse);
  }

  private pause(): void {
    if (this.state.pause()) this.input.flush();
  }

  private resume(): void {
    this.audio.unlock();
    this.state.resume();
    if (this.state.is('PLAYING_RIDING')) void this.input.lock();
  }

  private startRiding(): void {
    if (!this.state.is('INTRO')) return;
    this.state.go('PLAYING_RIDING');
    this.dialogues.say(OPENING_LINES);
    void this.input.lock();
  }

  private restart(): void {
    this.audio.resume();
    this.state.reset();
    this.resetWorld();
    this.state.go('INTRO');
    this.menus.finishIntro();
  }

  private resetWorld(): void {
    this.rope.release();
    this.rope.cooldown = 0;
    this.horse.reset();
    this.combat.reset();
    this.hunts.restart();
    this.atmosphere.setStage(0, true);
    this.audio.stage = 0;
    this.dialogues.clear();
    this.dust.clear();
    this.sparks.clear();
    this.flames.clear();
    this.falls = 0;
    this.playTime = this.deliveryTime = this.flare = this.rideHintTime = 0;
  }

  private applySettings(changed: Partial<SettingsData>): void {
    Object.assign(this.settings, changed);
    const s = this.settings;
    const q = QUALITY[s.quality];
    this.renderer.shadowMap.enabled = q.shadowSize > 0;
    this.atmosphere.setShadowSize(q.shadowSize);
    this.foliage.setGrassCount(q.grass);
    this.input.usePointerLock = s.pointerLock;
    this.audio.setVolume(s.volume, s.muted);
    this.hud.setMuted(s.muted);
    this.menus.sync(s);
    this.resize();
    if (Object.keys(changed).length) saveSettings(s);
  }

  private resize(): void {
    this.width = Math.max(1, this.host.clientWidth);
    this.height = Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[this.settings.quality].pixelRatio));
    this.renderer.setSize(this.width, this.height);
    this.cameraRig.resize(this.width, this.height);
  }

  // ---------------------------------------------------------------- cavalgada

  private ride(dt: number): void {
    this.playTime += dt;
    const { horse, hunts, rope, input } = this;
    horse.update(dt, { throttle: input.throttle, steer: input.steer, sprint: input.sprint, jump: input.consume('jump') });
    if (Math.abs(horse.speed) > 6) this.rideHintTime += dt;

    const creature = hunts.creature;
    creature?.update(dt, horse.position, this.altar.position);
    horse.rig.root.updateMatrixWorld(true);
    creature?.rig.root.updateMatrixWorld(true);
    this.projectiles.update(dt, creature);
    rope.update(dt, horse, this.cameraRig.camera.position);

    const interest = creature && (rope.attached || creature.huntable) ? creature.position : null;
    const lookBack = input.lookAtCreature && rope.attached;
    this.cameraRig.follow(dt, horse, input.consumeLook(), rope.attached && !lookBack ? null : interest, lookBack, rope.attached);
    hunts.updateLock(dt, this.cameraRig.camera.position, this.cameraRig.forward, horse);

    const press = input.consume('lasso');
    const bow = hunts.mode === 'bow' && !hunts.finished && !rope.attached;
    // O arco só sai das costas quando há o que caçar por perto.
    const inReach = bow && creature !== null && creature.position.distanceTo(horse.position) < BOW.RANGE * 1.25;
    this.aim.copy(this.cameraRig.camera.position).addScaledVector(this.cameraRig.forward, hunts.lock !== 'none' && creature ? creature.position.distanceTo(this.cameraRig.camera.position) : 60);
    if (inReach) this.combat.updateBow(dt, input.primaryHeld, horse, creature, this.aim, hunts.lock === 'locked');
    else this.combat.lower(horse);
    this.combat.update(dt, horse, creature);
    if (creature) this.creatureEffects(dt, creature);

    if (press && !bow && rope.ready && !hunts.finished) {
      this.audio.throwLasso();
      if (hunts.lock === 'locked' && creature) rope.throwAt(creature);
      else rope.throwMiss(this.cameraRig.forward);
    }
    if (rope.state !== 'idle') {
      horse.armPose = 'aim';
      horse.aimPoint.copy(rope.tip);
    } else if (inReach) {
      horse.armPose = 'bow';
      horse.aimPoint.copy(hunts.lock === 'locked' ? creature.position : this.aim);
    } else {
      horse.armPose = hunts.lock === 'locked' ? 'ready' : 'reins';
      if (creature) horse.aimPoint.copy(creature.position);
    }
    if (this.touch) this.touch.label = bow ? 'Arco' : 'Laço';

    if (rope.attached && rope.tension > 72 && Math.random() < 0.4) this.spark(horse.hand, 1, 4);
    this.updateHud();
    if (this.combat.fallen) this.state.go('FALLEN');
    else if (hunts.canDeliver(horse)) this.state.go('ALTAR_DELIVERY');
  }

  /** Boca acesa antes do sopro e fumaça quando já não aguenta mais. */
  private creatureEffects(dt: number, c: NonNullable<HuntDirector['creature']>): void {
    if (c.fireGlow > 0) {
      const m = c.rig.jaw.getWorldPosition(this.view);
      this.flames.emit({
        x: m.x, y: m.y, z: m.z, vx: c.velocity.x, vy: c.velocity.y, vz: c.velocity.z,
        life: 0.16, size: 1.2 + 3.4 * c.fireGlow, grow: 0.7, alpha: 0.5 + 0.5 * c.fireGlow, color: 0xff8a2c,
      });
    }
    this.weakSmoke += dt;
    if (c.weak && c.state !== 'offered' && this.weakSmoke > 0.07) {
      this.weakSmoke = 0;
      this.dust.emit({
        x: c.position.x + (Math.random() - 0.5), y: c.position.y, z: c.position.z + (Math.random() - 0.5),
        vx: c.velocity.x * 0.2, vy: 0.8, vz: c.velocity.z * 0.2, life: 1.5, size: 0.9, grow: 3, alpha: 0.32, color: 0x3a3230, drag: 0.6,
      });
    }
  }

  // ---------------------------------------------------------------- queda e retorno

  private beginFall(): void {
    this.fallTime = 0;
    this.rope.release();
    this.horse.armPose = 'reins';
    this.combat.lower(this.horse);
    this.dialogues.clear();
    this.dialogues.say([FALL_LINES[this.falls % FALL_LINES.length]!]);
    this.falls++;
  }

  private fall(dt: number): void {
    this.fallTime += dt;
    this.horse.coast(dt);
    this.projectiles.update(dt, null);
    if (this.fallTime < PLAYER.FALL_TIME) return;
    const zone = ZONES[HUNTS[this.hunts.delivered]?.zone ?? 0]!;
    const { x, z } = PLAYER.RESPAWN;
    this.combat.reset();
    this.flames.clear();
    this.hunts.begin();
    this.horse.place(x, z, Math.atan2(zone.x - x, zone.z - z));
    this.state.go('PLAYING_RIDING');
  }

  private hint(): string {
    const { horse, hunts, rope } = this;
    const touch = this.touch !== null;
    if (horse.edge > 0.05) return 'As montanhas não deixam passar';
    if (rope.attached) {
      if (rope.snagTime > 0.15) return 'A corda enroscou! Contorne o tronco';
      if (rope.tension > 74) return 'A corda vai ceder! Alivie o galope';
      return 'Leve ao altar vermelho';
    }
    if (hunts.finished) return '';
    if (hunts.creature?.state === 'escaping') return 'Ela fugiu. Espere que volte ao farol verde';
    if (hunts.mode === 'bow' && hunts.creature) {
      if (this.combat.charge > 0) return 'Fogo! Mude de direção';
      if (hunts.lock === 'locked') return this.combat.draw >= 1 ? 'Solte!' : touch ? 'Segure Arco e solte' : 'Segure o clique e solte para atirar';
      if (hunts.lock === 'near') return 'Mire na criatura para enfraquecê-la';
    }
    if (hunts.lock === 'locked') return touch ? 'Toque em Laço' : 'Clique para laçar';
    if (hunts.lock === 'near') return 'Mire na criatura';
    if (hunts.creature?.catchable) return 'Ela está fraca. Chegue perto e lace';
    if (this.rideHintTime < 5) return touch ? 'Use o direcional para cavalgar' : 'W acelera, A e D viram, Shift dispara';
    if (hunts.delivered === 0) return 'Siga a luz verde';
    return '';
  }

  private updateHud(): void {
    const { horse, hunts, rope } = this;
    const f = this.cameraRig.forward;
    const from = horse.position;
    const mark = (to: Vector3, color: string, shape: CompassMark['shape'], showDistance = true): CompassMark => ({
      bearing: Math.atan2(to.x - from.x, from.z - to.z),
      distance: showDistance ? Math.hypot(to.x - from.x, to.z - from.z) : null,
      color, shape,
    });
    const marks: CompassMark[] = [mark(this.altar.position, '#ff5a44', 'altar')];
    const goal = hunts.objective;
    if (goal) marks.push(mark(goal, '#46f0a0', 'beacon'));
    if (rope.attached && hunts.creature) marks.push(mark(hunts.creature.position, '#f2c069', 'creature', false));

    let lockScreen: { x: number; y: number; size: number } | null = null;
    if (hunts.lock !== 'none' && hunts.creature) {
      const p = this.view.copy(hunts.creature.position).project(this.cameraRig.camera);
      if (p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1) {
        const distance = this.cameraRig.camera.position.distanceTo(hunts.creature.position);
        lockScreen = { x: (p.x * 0.5 + 0.5) * this.width, y: (0.5 - p.y * 0.5) * this.height, size: clamp((this.height * 7) / distance, 54, 260) };
      }
    }
    const c = hunts.creature;
    const { combat } = this;
    const fighting = c !== null && c.huntable && c.position.distanceTo(from) < 130;
    const wounded = 1 - smoothstep(0, 0.35, combat.health / PLAYER.HEALTH);
    this.hud.update({
      health: combat.health / PLAYER.HEALTH,
      pain: Math.max(1 - smoothstep(0, 0.9, combat.sinceHurt), wounded * 0.6),
      foe: fighting ? { name: c.stats.name, health: c.health / c.stats.health, weak: c.weak } : null,
      mode: hunts.mode,
      draw: combat.draw,
      bearing: Math.atan2(f.x, -f.z),
      marks,
      stamina: horse.stamina / HORSE.STAMINA_MAX,
      tension: rope.attached ? clamp(rope.tension / TENSION_MAX, 0, 1) : null,
      lock: hunts.lock,
      lockScreen,
      delivered: hunts.delivered,
      hint: this.state.is('PLAYING_RIDING') ? this.hint() : '',
    });
  }

  // ---------------------------------------------------------------- entrega no altar

  private beginDelivery(): void {
    this.deliveryTime = 0;
    this.combat.lower(this.horse);
    this.deliveryLanded = false;
    this.hunts.offer();
    this.hunts.lock = 'none';
    this.horse.armPose = 'reins';
    this.dialogues.clear();
    this.eye.copy(this.cameraRig.camera.position);
  }

  private deliver(dt: number): void {
    this.deliveryTime += dt;
    this.horse.coast(dt);
    const c = this.hunts.creature;
    if (c) {
      c.update(dt, this.horse.position, this.altar.position);
      if (Math.random() < 0.7) this.spark(c.position, 1, 3, 0xff6a4a);
      if (c.offering >= 1 && !this.deliveryLanded) this.landDelivery();
    }
    if (this.input.consume('confirm') || this.input.consume('jump') || this.input.consume('lasso')) this.dialogues.skip();
    this.orbitAltar(dt);
    this.updateHud();
    if (this.deliveryLanded && this.deliveryTime > 7 && !this.dialogues.busy) {
      this.state.go(this.hunts.finished ? 'CREDITS' : 'PLAYING_RIDING');
    }
  }

  private landDelivery(): void {
    this.deliveryLanded = true;
    this.spark(this.view.set(0, this.altar.position.y + 14, 0), 150, 16, 0xff7a55);
    this.projectiles.clear();
    this.combat.calm();
    this.hunts.complete();
    this.audio.stage = this.hunts.delivered;
    this.audio.deliver(this.hunts.delivered);
    this.cameraRig.addShake(0.8);
    this.flare = 1;
    this.atmosphere.setStage(this.hunts.delivered);
    this.hunts.begin();
    this.dialogues.say(DELIVERY_LINES[this.hunts.delivered - 1] ?? []);
  }

  // ---------------------------------------------------------------- câmeras de cena

  private titleCamera(dt: number): void {
    const t = this.uniforms.uTime.value * 0.09;
    const p = this.horse.position;
    const eye = this.eye.set(p.x + 6.5 + Math.sin(t) * 1.6, p.y + 3.1 + Math.sin(t * 0.7) * 0.3, p.z + 9.5 + Math.cos(t) * 1.1);
    this.cameraRig.cinematic(dt, eye, this.look.set(p.x - 2.6, p.y + 6.2, p.z - 40), 2, 46);
  }

  private orbitAltar(dt: number): void {
    const h = this.horse.position;
    const side = Math.abs(h.z) < 4 ? 1 : Math.sign(h.z);
    // Sempre de frente para o rosto, com o cavaleiro na base do quadro.
    this.eye.set(clamp(h.x, -12, 12) * 0.5 + 7, this.altar.position.y + 5.5, side * 39);
    this.cameraRig.cinematic(dt, this.eye, this.look.set(0, this.altar.position.y + 13, 0), 1.3, 54);
  }

  // ---------------------------------------------------------------- mundo e partículas

  private updateWorld(dt: number): void {
    this.dialogues.update(dt);
    this.flare = damp(this.flare, 0, 0.9, dt);
    const glow = this.atmosphere.altarGlow;
    this.altar.flare = this.entity.flare = this.flare;
    this.entity.speaking = this.dialogues.speaking;
    this.altar.update(dt, glow);
    const cam = this.cameraRig.camera.position;
    this.entity.update(dt, cam, glow);
    for (const z of this.zones) z.update(dt);
    this.uniforms.uPlayer.value.copy(this.horse.position);
    this.view.copy(this.horse.position);
    const creature = this.hunts.creature;
    if (creature && this.rope.attached) this.view.lerp(creature.position, 0.35).setY(this.horse.position.y);
    this.atmosphere.update(dt, cam, this.view);
    this.emitAmbient(dt);
    this.dust.update(dt, this.renderer.domElement.height);
    this.sparks.update(dt, this.renderer.domElement.height);
    this.flames.update(dt, this.renderer.domElement.height);
    this.audio.update(dt, this.horse.speed, this.rope.attached ? this.rope.tension : null);
  }

  private hoof(strength: number, wet: boolean): void {
    if (this.state.is('PLAYING_RIDING')) this.audio.hoof(strength, wet);
    if (wet) this.splash(strength);
    else if (this.horse.speed > 7) this.puff(strength);
  }

  private puff(strength: number): void {
    const p = this.horse.position;
    const f = this.horse.forward;
    for (let i = 0; i < 2; i++) {
      const back = 0.2 + Math.random() * 1.1;
      this.dust.emit({
        x: p.x - f.x * back + (Math.random() - 0.5) * 0.7, y: p.y + 0.12, z: p.z - f.z * back + (Math.random() - 0.5) * 0.7,
        vx: -f.x * 1.6 + (Math.random() - 0.5) * 1.6, vy: 0.7 + Math.random() * 1.1, vz: -f.z * 1.6 + (Math.random() - 0.5) * 1.6,
        life: 0.9 + Math.random() * 0.7, size: 0.55, grow: 4.2, alpha: 0.2 * strength, color: 0x9c8a6c, drag: 1.4, gravity: 0.3,
      });
    }
    if (strength > 0.8) {
      this.dust.emit({
        x: p.x - f.x * 0.9, y: p.y + 0.15, z: p.z - f.z * 0.9,
        vx: -f.x * 3 + (Math.random() - 0.5) * 4, vy: 2.5 + Math.random() * 2.4, vz: -f.z * 3 + (Math.random() - 0.5) * 4,
        life: 0.75, size: 0.1, alpha: 1.4, color: 0x33271b, gravity: 11,
      });
    }
  }

  private splash(strength: number): void {
    const p = this.horse.position;
    for (let i = 0; i < 5; i++) {
      this.dust.emit({
        x: p.x + (Math.random() - 0.5) * 1.2, y: p.y + 0.7, z: p.z + (Math.random() - 0.5) * 1.6,
        vx: (Math.random() - 0.5) * 4, vy: 2 + Math.random() * 3 * strength, vz: (Math.random() - 0.5) * 4,
        life: 0.6 + Math.random() * 0.3, size: 0.26, grow: 1.7, alpha: 0.6, color: 0xcfdcda, gravity: 10,
      });
    }
  }

  private spark(at: Vector3, count: number, speed: number, color = 0xffb457): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 2 - 1;
      const k = Math.sqrt(1 - e * e) * speed * (0.3 + Math.random() * 0.7);
      this.sparks.emit({
        x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * k, vy: e * speed * 0.7 + 1.5, vz: Math.sin(a) * k,
        life: 0.4 + Math.random() * 0.9, size: 0.22 + Math.random() * 0.2, grow: 0.2, alpha: 1.6, color, gravity: 6, drag: 1.6,
      });
    }
  }

  private emitAmbient(dt: number): void {
    this.ambientClock += dt;
    while (this.ambientClock > 0.09) {
      this.ambientClock -= 0.09;
      const near = 1 - smoothstep(60, 200, Math.hypot(this.horse.position.x, this.horse.position.z));
      const a = Math.random() * Math.PI * 2;
      if (Math.random() < near) {
        const r = 2 + Math.random() * 9;
        this.sparks.emit({
          x: Math.cos(a) * r, y: this.altar.position.y + 0.4, z: Math.sin(a) * r * 0.7,
          vx: -Math.cos(a) * 0.7, vy: 2 + Math.random() * 3, vz: -Math.sin(a) * 0.7,
          life: 3 + Math.random() * 2.5, size: 0.2, grow: 0.4, alpha: 0.9, color: 0xff5a38,
        });
      }
      const goal = this.hunts.objective;
      if (goal && goal.distanceTo(this.horse.position) < 170) {
        this.sparks.emit({
          x: goal.x + Math.cos(a) * 4, y: goal.y + 0.4, z: goal.z + Math.sin(a) * 4,
          vx: (Math.random() - 0.5) * 0.8, vy: 1.6 + Math.random() * 2.6, vz: (Math.random() - 0.5) * 0.8,
          life: 3 + Math.random() * 2, size: 0.2, grow: 0.4, alpha: 0.9, color: 0x4dffb0,
        });
      }
      // Sementes ao vento em volta do cavaleiro.
      const p = this.horse.position;
      const r = 6 + Math.random() * 26;
      this.dust.emit({
        x: p.x + Math.cos(a) * r, y: p.y + 0.8 + Math.random() * 5, z: p.z + Math.sin(a) * r,
        vx: 2.4 + Math.random() * 1.5, vy: (Math.random() - 0.4) * 0.6, vz: 1.7 + Math.random(),
        life: 4, size: 0.055, alpha: 0.9, color: 0xe9dfc0,
      });
    }
  }
}
