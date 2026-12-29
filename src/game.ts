import * as THREE from 'three';

const SAVE_KEY = 'open-world-prototype-save-v1';
const WORLD_HALF = 240;
const MISSION_ONE_POSITION = new THREE.Vector3(35, 0, -25);
const PASSENGER_POSITION = new THREE.Vector3(-55, 0, 35);
const DELIVERY_POSITION = new THREE.Vector3(70, 0, 55);
const ARTIFACT_POSITIONS = [
  new THREE.Vector3(-35, 0, -70),
  new THREE.Vector3(60, 0, 10),
  new THREE.Vector3(-75, 0, 55),
  new THREE.Vector3(20, 0, 70),
  new THREE.Vector3(65, 0, -55),
];

type GameState = 'menu' | 'playing' | 'paused';

interface Collider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface Artifact {
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  collected: boolean;
}

interface SaveData {
  player: { x: number; z: number };
  vehicle: { x: number; z: number; heading: number };
  cameraYaw: number;
  mission: number;
  artifacts: number[];
  passengerPickedUp: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

export class Game {
  onPauseRequest: (() => void) | null = null;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private canvas!: HTMLCanvasElement;
  private objectiveMarker!: THREE.Mesh;

  private player = new THREE.Group();
  private vehicle = new THREE.Group();
  private passenger = new THREE.Group();
  private artifacts: Artifact[] = [];
  private colliders: Collider[] = [];

  private playerPosition = new THREE.Vector3();
  private vehiclePosition = new THREE.Vector3();
  private vehicleHeading = 0;
  private cameraYaw = 0;
  private cameraPitch = 0.35;
  private keys = new Set<string>();
  private dragging = false;
  private driving = false;
  private speed = 0;
  private state: GameState = 'menu';
  private mission = 0;
  private passengerPickedUp = false;
  private lastTime = performance.now();
  private saveTimer = 0;
  private notificationTimer: number | undefined;

  private missionElement!: HTMLElement;
  private progressElement!: HTMLElement;
  private speedElement!: HTMLElement;
  private notificationElement!: HTMLElement;
  private controlsElement!: HTMLElement;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87b5d6);
    this.scene.fog = new THREE.Fog(0x87b5d6, 80, 260);

    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 600);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.canvas = this.renderer.domElement;
    container.appendChild(this.canvas);

    this.missionElement = byId('mission');
    this.progressElement = byId('progress');
    this.speedElement = byId('speed');
    this.notificationElement = byId('notification');
    this.controlsElement = byId('controls');

    this.setupWorld();
    this.setupInput();
    this.resetState();

    window.addEventListener('resize', () => this.onResize());
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  hasSave(): boolean {
    return localStorage.getItem(SAVE_KEY) !== null;
  }

  clearSave(): void {
    localStorage.removeItem(SAVE_KEY);
  }

  start(newGame: boolean): void {
    if (newGame) {
      this.clearSave();
      this.resetState();
    } else if (!this.load()) {
      this.resetState();
    }

    this.state = 'playing';
    this.lastTime = performance.now();
    this.updateHUD();
    this.notify(newGame ? 'Миссия 1: добраться до жёлтого маркера.' : 'Сохранение загружено.');
    this.requestPointerLock();
  }

  pause(): void {
    if (this.state !== 'playing') {
      return;
    }
    this.state = 'paused';
    this.keys.clear();
    this.save();
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
    this.onPauseRequest?.();
  }

  resume(): void {
    if (this.state !== 'paused') {
      return;
    }
    this.state = 'playing';
    this.lastTime = performance.now();
    this.requestPointerLock();
  }

  save(): void {
    if (this.state === 'menu') {
      return;
    }
    const data: SaveData = {
      player: { x: this.playerPosition.x, z: this.playerPosition.z },
      vehicle: {
        x: this.vehiclePosition.x,
        z: this.vehiclePosition.z,
        heading: this.vehicleHeading,
      },
      cameraYaw: this.cameraYaw,
      mission: this.mission,
      artifacts: this.artifacts
        .map((artifact, index) => (artifact.collected ? index : -1))
        .filter((index) => index >= 0),
      passengerPickedUp: this.passengerPickedUp,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  }

  private setupWorld(): void {
    const hemisphere = new THREE.HemisphereLight(0xffffff, 0x445566, 2);
    this.scene.add(hemisphere);

    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(50, 100, 30);
    this.scene.add(sun);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(500, 500),
      new THREE.MeshStandardMaterial({ color: 0x526b4f }),
    );
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    const grid = new THREE.GridHelper(500, 50, 0x718096, 0x4a5568);
    grid.position.y = 0.02;
    this.scene.add(grid);

    const roadMaterial = new THREE.MeshStandardMaterial({ color: 0x374151 });
    const horizontalRoad = new THREE.Mesh(new THREE.PlaneGeometry(500, 12), roadMaterial);
    horizontalRoad.rotation.x = -Math.PI / 2;
    horizontalRoad.position.y = 0.03;
    this.scene.add(horizontalRoad);

    const verticalRoad = new THREE.Mesh(new THREE.PlaneGeometry(12, 500), roadMaterial);
    verticalRoad.rotation.x = -Math.PI / 2;
    verticalRoad.position.y = 0.03;
    this.scene.add(verticalRoad);

    const buildings: Array<[number, number, number, number, number]> = [
      [-35, -35, 18, 14, 10],
      [35, -40, 20, 16, 14],
      [-40, 30, 16, 20, 12],
      [40, 35, 22, 18, 9],
      [-80, -60, 24, 20, 16],
      [80, -70, 20, 24, 12],
      [-90, 80, 26, 18, 10],
      [90, 90, 22, 22, 15],
      [-120, 20, 20, 20, 8],
      [120, -20, 24, 18, 11],
      [-20, 90, 18, 16, 7],
      [20, -100, 22, 18, 13],
      [-140, -100, 30, 24, 18],
      [140, 120, 28, 22, 16],
    ];
    buildings.forEach(([x, z, width, depth, height], index) => {
      const color = new THREE.Color().setHSL(0.58, 0.12, 0.42 + (index % 3) * 0.06);
      this.addBuilding(x, z, width, depth, height, color);
    });

    const playerBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 1.2, 12),
      new THREE.MeshStandardMaterial({ color: 0x3b82f6 }),
    );
    playerBody.position.y = 0.9;
    this.player.add(playerBody);

    const playerHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xf2c9a0 }),
    );
    playerHead.position.y = 1.8;
    this.player.add(playerHead);
    this.scene.add(this.player);

    const carBody = new THREE.Mesh(
      new THREE.BoxGeometry(2, 0.7, 4),
      new THREE.MeshStandardMaterial({ color: 0xdc2626 }),
    );
    carBody.position.y = 0.8;
    this.vehicle.add(carBody);

    const carCabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.7, 2),
      new THREE.MeshStandardMaterial({ color: 0x991b1b }),
    );
    carCabin.position.set(0, 1.45, 0.2);
    this.vehicle.add(carCabin);

    const wheelGeometry = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 16);
    const wheelMaterial = new THREE.MeshStandardMaterial({ color: 0x111827 });
    [-1, 1].forEach((x) => {
      [-1.3, 1.3].forEach((z) => {
        const wheel = new THREE.Mesh(wheelGeometry, wheelMaterial);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, 0.45, z);
        this.vehicle.add(wheel);
      });
    });
    this.scene.add(this.vehicle);

    const passengerBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 1.1, 12),
      new THREE.MeshStandardMaterial({ color: 0xa855f7 }),
    );
    passengerBody.position.y = 0.85;
    this.passenger.add(passengerBody);

    const passengerHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xf2c9a0 }),
    );
    passengerHead.position.y = 1.7;
    this.passenger.add(passengerHead);
    this.passenger.position.copy(PASSENGER_POSITION);
    this.scene.add(this.passenger);

    ARTIFACT_POSITIONS.forEach((position) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0e7490 }),
      );
      mesh.position.set(position.x, 1, position.z);
      this.scene.add(mesh);
      this.artifacts.push({ mesh, position, collected: false });
    });

    this.objectiveMarker = new THREE.Mesh(
      new THREE.TorusGeometry(2, 0.18, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0xfacc15 }),
    );
    this.objectiveMarker.rotation.x = Math.PI / 2;
    this.objectiveMarker.position.y = 0.2;
    this.scene.add(this.objectiveMarker);
  }

  private addBuilding(
    x: number,
    z: number,
    width: number,
    depth: number,
    height: number,
    color: THREE.Color,
  ): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth),
      new THREE.MeshStandardMaterial({ color }),
    );
    mesh.position.set(x, height / 2, z);
    this.scene.add(mesh);
    this.colliders.push({
      minX: x - width / 2,
      maxX: x + width / 2,
      minZ: z - depth / 2,
      maxZ: z + depth / 2,
    });
  }

  private setupInput(): void {
    window.addEventListener('keydown', (event) => {
      if (this.state !== 'playing') {
        return;
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space'].includes(event.code)) {
        event.preventDefault();
      }
      this.keys.add(event.code);
      if (event.code === 'KeyE' && !event.repeat) {
        this.toggleVehicle();
      }
      if (event.code === 'KeyP' && !event.repeat) {
        this.pause();
      }
    });

    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });

    this.canvas.addEventListener('mousedown', () => {
      this.dragging = true;
      if (this.state === 'playing') {
        this.requestPointerLock();
      }
    });

    window.addEventListener('mouseup', () => {
      this.dragging = false;
    });

    window.addEventListener('mousemove', (event) => {
      if (this.state !== 'playing') {
        return;
      }
      if (document.pointerLockElement === this.canvas || this.dragging) {
        this.cameraYaw -= event.movementX * 0.0025;
        this.cameraPitch = clamp(this.cameraPitch + event.movementY * 0.002, 0.12, 1);
      }
    });

    document.addEventListener('pointerlockchange', () => {
      if (this.state === 'playing' && document.pointerLockElement !== this.canvas) {
        this.pause();
      }
    });

    window.addEventListener('blur', () => this.pause());
    window.addEventListener('beforeunload', () => this.save());
  }

  private frame(time: number): void {
    const delta = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    if (this.state === 'playing') {
      this.update(delta);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private update(delta: number): void {
    if (this.driving) {
      this.updateVehicle(delta);
    } else {
      this.updatePlayer(delta);
    }
    this.syncMeshes();
    this.updateCamera(delta);
    this.updateMissions();
    this.objectiveMarker.rotation.z += delta;

    this.saveTimer += delta;
    if (this.saveTimer >= 10) {
      this.saveTimer = 0;
      this.save();
    }
    this.updateHUD();
  }

  private updatePlayer(delta: number): void {
    const forward = new THREE.Vector3(Math.sin(this.cameraYaw), 0, -Math.cos(this.cameraYaw));
    const right = new THREE.Vector3(Math.cos(this.cameraYaw), 0, Math.sin(this.cameraYaw));
    const movement = new THREE.Vector3();

    if (this.keys.has('KeyW')) movement.add(forward);
    if (this.keys.has('KeyS')) movement.sub(forward);
    if (this.keys.has('KeyD')) movement.add(right);
    if (this.keys.has('KeyA')) movement.sub(right);

    if (movement.lengthSq() === 0) {
      return;
    }

    movement.normalize();
    const running = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = running ? 9 : 5;
    this.playerPosition.addScaledVector(movement, speed * delta);
    this.resolveCollisions(this.playerPosition, 0.6);
    this.player.rotation.y = -Math.atan2(movement.x, -movement.z);
  }

  private updateVehicle(delta: number): void {
    const throttle = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    if (throttle !== 0) {
      this.speed += throttle * 10 * delta;
    } else {
      this.speed *= Math.exp(-2 * delta);
    }
    this.speed = clamp(this.speed, -8, 18);

    const steering = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    if (Math.abs(this.speed) > 0.3 && steering !== 0) {
      const direction = Math.sign(this.speed);
      const responsiveness = Math.min(Math.abs(this.speed) / 4, 1);
      this.vehicleHeading += steering * direction * responsiveness * 1.6 * delta;
    }

    const forward = new THREE.Vector3(
      Math.sin(this.vehicleHeading),
      0,
      -Math.cos(this.vehicleHeading),
    );
    const nextPosition = this.vehiclePosition.clone().addScaledVector(forward, this.speed * delta);
    const collided = this.resolveCollisions(nextPosition, 1.3);
    if (collided) {
      this.speed *= 0.4;
    }
    this.vehiclePosition.copy(nextPosition);
    this.playerPosition.copy(this.vehiclePosition);
  }

  private resolveCollisions(position: THREE.Vector3, radius: number): boolean {
    let collided = false;

    for (const box of this.colliders) {
      const inside =
        position.x > box.minX &&
        position.x < box.maxX &&
        position.z > box.minZ &&
        position.z < box.maxZ;

      if (inside) {
        collided = true;
        const left = position.x - box.minX;
        const right = box.maxX - position.x;
        const top = position.z - box.minZ;
        const bottom = box.maxZ - position.z;
        const nearest = Math.min(left, right, top, bottom);
        if (nearest === left) position.x = box.minX - radius;
        else if (nearest === right) position.x = box.maxX + radius;
        else if (nearest === top) position.z = box.minZ - radius;
        else position.z = box.maxZ + radius;
        continue;
      }

      const closestX = clamp(position.x, box.minX, box.maxX);
      const closestZ = clamp(position.z, box.minZ, box.maxZ);
      const dx = position.x - closestX;
      const dz = position.z - closestZ;
      const distanceSquared = dx * dx + dz * dz;

      if (distanceSquared < radius * radius) {
        collided = true;
        if (distanceSquared > 0.000001) {
          const distance = Math.sqrt(distanceSquared);
          const push = (radius - distance) / distance;
          position.x += dx * push;
          position.z += dz * push;
        } else {
          const left = Math.abs(position.x - box.minX);
          const right = Math.abs(box.maxX - position.x);
          const top = Math.abs(position.z - box.minZ);
          const bottom = Math.abs(box.maxZ - position.z);
          const nearest = Math.min(left, right, top, bottom);
          if (nearest === left) position.x = box.minX - radius;
          else if (nearest === right) position.x = box.maxX + radius;
          else if (nearest === top) position.z = box.minZ - radius;
          else position.z = box.maxZ + radius;
        }
      }
    }

    const boundedX = clamp(position.x, -WORLD_HALF, WORLD_HALF);
    const boundedZ = clamp(position.z, -WORLD_HALF, WORLD_HALF);
    if (boundedX !== position.x || boundedZ !== position.z) {
      collided = true;
    }
    position.x = boundedX;
    position.z = boundedZ;
    return collided;
  }

  private updateCamera(delta: number): void {
    const target = this.driving ? this.vehiclePosition : this.playerPosition;
    const distance = this.driving ? 11 : 7;
    const horizontal = Math.cos(this.cameraPitch) * distance;
    const desired = new THREE.Vector3(
      target.x - Math.sin(this.cameraYaw) * horizontal,
      target.y + Math.sin(this.cameraPitch) * distance + 2,
      target.z + Math.cos(this.cameraYaw) * horizontal,
    );
    this.camera.position.lerp(desired, 1 - Math.exp(-12 * delta));
    this.camera.lookAt(target.x, target.y + 1.5, target.z);
  }

  private updateMissions(): void {
    if (this.mission === 0 && this.playerPosition.distanceTo(MISSION_ONE_POSITION) < 3) {
      this.mission = 1;
      this.updateObjectiveMarker();
      this.notify('Миссия 1 завершена. Соберите 5 артефактов.');
      this.save();
    }

    if (this.mission === 1) {
      let changed = false;
      for (const artifact of this.artifacts) {
        if (!artifact.collected && this.playerPosition.distanceTo(artifact.position) < 2.5) {
          artifact.collected = true;
          artifact.mesh.visible = false;
          changed = true;
        }
      }
      if (changed) {
        const collected = this.artifacts.filter((artifact) => artifact.collected).length;
        if (collected === this.artifacts.length) {
          this.mission = 2;
          this.updateObjectiveMarker();
          this.notify('Все артефакты собраны. Найдите пассажира на маркере.');
        } else {
          this.notify(`Артефакты: ${collected}/${this.artifacts.length}.`);
        }
        this.save();
      }
    }

    if (this.mission === 3 && this.driving && this.vehiclePosition.distanceTo(DELIVERY_POSITION) < 6) {
      this.mission = 4;
      this.updateObjectiveMarker();
      this.notify('Все миссии завершены. Можно свободно исследовать карту.');
      this.save();
    }
  }

  private toggleVehicle(): void {
    if (!this.driving) {
      if (this.playerPosition.distanceTo(this.vehiclePosition) > 3.5) {
        this.notify('Подойдите к машине, чтобы сесть за руль.');
        return;
      }
      this.driving = true;
      this.player.visible = false;
      this.playerPosition.copy(this.vehiclePosition);
      this.cameraYaw = this.vehicleHeading;

      if (this.mission === 2 && this.vehiclePosition.distanceTo(PASSENGER_POSITION) < 8) {
        this.passengerPickedUp = true;
        this.passenger.visible = false;
        this.mission = 3;
        this.updateObjectiveMarker();
        this.save();
        this.notify('Пассажир в машине. Доставьте его на жёлтый маркер.');
      } else {
        this.notify(this.mission === 2 ? 'Подъедьте к пассажиру на маркере.' : 'Вы в машине. E — выйти.');
      }
    } else {
      this.driving = false;
      this.player.visible = true;
      const side = new THREE.Vector3(Math.cos(this.vehicleHeading), 0, Math.sin(this.vehicleHeading));
      this.playerPosition.copy(this.vehiclePosition).addScaledVector(side, 2);
      this.resolveCollisions(this.playerPosition, 0.6);
      this.notify('Вы вышли из машины.');
    }
    this.syncMeshes();
    this.updateHUD();
  }

  private updateObjectiveMarker(): void {
    if (this.mission === 0) {
      this.objectiveMarker.position.set(MISSION_ONE_POSITION.x, 0.2, MISSION_ONE_POSITION.z);
      this.objectiveMarker.visible = true;
    } else if (this.mission === 2 && !this.passengerPickedUp) {
      this.objectiveMarker.position.set(PASSENGER_POSITION.x, 0.2, PASSENGER_POSITION.z);
      this.objectiveMarker.visible = true;
    } else if (this.mission === 3) {
      this.objectiveMarker.position.set(DELIVERY_POSITION.x, 0.2, DELIVERY_POSITION.z);
      this.objectiveMarker.visible = true;
    } else {
      this.objectiveMarker.visible = false;
    }
  }

  private updateHUD(): void {
    const collected = this.artifacts.filter((artifact) => artifact.collected).length;

    if (this.mission === 0) {
      this.missionElement.textContent = 'Миссия 1/3: добраться до жёлтого маркера';
    } else if (this.mission === 1) {
      this.missionElement.textContent = 'Миссия 2/3: собрать артефакты';
    } else if (this.mission === 2) {
      this.missionElement.textContent = 'Миссия 3/3: найти пассажира';
    } else if (this.mission === 3) {
      this.missionElement.textContent = 'Миссия 3/3: доставить пассажира на машине';
    } else {
      this.missionElement.textContent = 'Прототип завершён';
    }

    if (this.mission === 1) {
      this.progressElement.textContent = `Артефакты: ${collected}/${this.artifacts.length}`;
    } else if (this.mission === 4) {
      this.progressElement.textContent = 'Свободное исследование';
    } else {
      const target =
        this.mission === 0
          ? MISSION_ONE_POSITION
          : this.mission === 2
            ? PASSENGER_POSITION
            : DELIVERY_POSITION;
      this.progressElement.textContent = `До цели: ${Math.round(this.playerPosition.distanceTo(target))} м`;
    }

    this.speedElement.classList.toggle('hidden', !this.driving);
    if (this.driving) {
      this.speedElement.textContent = `Скорость: ${Math.round(Math.abs(this.speed) * 3.6)} км/ч · E — выйти`;
      this.controlsElement.textContent = 'W/S — газ/тормоз · A/D — руль · Esc — пауза';
    } else {
      this.controlsElement.textContent = 'WASD — движение · Shift — бег · мышь — камера · E — машина · Esc — пауза';
    }
  }

  private notify(message: string): void {
    this.notificationElement.textContent = message;
    this.notificationElement.classList.remove('hidden');
    if (this.notificationTimer !== undefined) {
      window.clearTimeout(this.notificationTimer);
    }
    this.notificationTimer = window.setTimeout(() => {
      this.notificationElement.classList.add('hidden');
    }, 4000);
  }

  private syncMeshes(): void {
    this.player.position.copy(this.playerPosition);
    this.vehicle.position.copy(this.vehiclePosition);
    this.vehicle.rotation.y = -this.vehicleHeading;
    this.passenger.position.copy(PASSENGER_POSITION);
  }

  private resetState(): void {
    this.playerPosition.set(0, 0, 0);
    this.vehiclePosition.set(6, 0, 6);
    this.vehicleHeading = 0;
    this.cameraYaw = 0;
    this.cameraPitch = 0.35;
    this.driving = false;
    this.speed = 0;
    this.mission = 0;
    this.passengerPickedUp = false;
    this.player.visible = true;
    this.artifacts.forEach((artifact) => {
      artifact.collected = false;
      artifact.mesh.visible = true;
    });
    this.passenger.visible = true;
    this.syncMeshes();
    this.updateObjectiveMarker();
    this.updateCamera(1);
    this.updateHUD();
  }

  private load(): boolean {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      return false;
    }

    try {
      const data = JSON.parse(raw) as SaveData;
      if (
        !data.player ||
        !data.vehicle ||
        typeof data.mission !== 'number' ||
        !Number.isFinite(data.player.x) ||
        !Number.isFinite(data.player.z) ||
        !Number.isFinite(data.vehicle.x) ||
        !Number.isFinite(data.vehicle.z)
      ) {
        return false;
      }

      this.playerPosition.set(data.player.x, 0, data.player.z);
      this.vehiclePosition.set(data.vehicle.x, 0, data.vehicle.z);
      this.vehicleHeading = Number.isFinite(data.vehicle.heading) ? data.vehicle.heading : 0;
      this.cameraYaw = Number.isFinite(data.cameraYaw) ? data.cameraYaw : 0;
      this.mission = clamp(Math.floor(data.mission), 0, 4);
      this.passengerPickedUp = data.passengerPickedUp === true;
      this.driving = false;
      this.speed = 0;
      this.player.visible = true;

      const collected = Array.isArray(data.artifacts) ? data.artifacts : [];
      this.artifacts.forEach((artifact, index) => {
        artifact.collected = collected.includes(index);
        artifact.mesh.visible = !artifact.collected;
      });
      this.passenger.visible = !this.passengerPickedUp;

      this.syncMeshes();
      this.updateObjectiveMarker();
      this.updateCamera(1);
      return true;
    } catch {
      return false;
    }
  }

  private requestPointerLock(): void {
    if (document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock();
    }
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
