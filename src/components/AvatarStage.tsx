import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  ZERO_MOUTH,
  type MouthWeights,
  type Presence,
} from '../types';

type MorphKey =
  | 'a'
  | 'i'
  | 'u'
  | 'e'
  | 'o'
  | 'blink_L'
  | 'blink_R'
  | 'happy'
  | 'joy';

interface MorphBinding {
  mesh: THREE.Mesh;
  indices: Partial<Record<MorphKey, number>>;
}

interface AvatarStageProps {
  getMouthWeights: () => Readonly<MouthWeights> | null;
  presence: Presence;
  ariaLabel: string;
  loadingLabel: string;
  errorLabel: string;
  retryLabel: string;
}

interface Flame {
  mesh: THREE.Mesh;
  baseScale: number;
  phase: number;
  speed: number;
}

const MORPH_KEYS: MorphKey[] = [
  'a',
  'i',
  'u',
  'e',
  'o',
  'blink_L',
  'blink_R',
  'happy',
  'joy',
];

function findMorph(
  dictionary: Record<string, number>,
  name: string,
): number | undefined {
  const target = name.toLowerCase();
  for (const [key, index] of Object.entries(dictionary)) {
    const lower = key.toLowerCase();
    if (
      lower === target ||
      lower.endsWith(`.${target}`) ||
      lower.endsWith(`_${target}`)
    ) {
      return index;
    }
  }
  return undefined;
}

function disposeScene(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;

    object.geometry?.dispose();
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (
          value &&
          typeof value === 'object' &&
          'isTexture' in value &&
          value.isTexture
        ) {
          (value as THREE.Texture).dispose();
        }
      }
      material.dispose();
    }
  });
}

/** A small seeded random helper keeps the procedural room textures stable. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  if (repeatX !== 1 || repeatY !== 1) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
  }
  return texture;
}

function addBox(
  parent: THREE.Object3D,
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  castShadow = false,
  receiveShadow = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    material,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

function buildHouse(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
): { fireLight: THREE.PointLight; flames: Flame[] } {
  const room = new THREE.Group();
  scene.add(room);

  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const woodDark = new THREE.MeshStandardMaterial({
    color: 0x754b33,
    roughness: 0.82,
  });
  const woodMantel = new THREE.MeshStandardMaterial({
    color: 0x6b4330,
    roughness: 0.8,
  });
  const trimCream = new THREE.MeshStandardMaterial({
    color: 0xf3e6d1,
    roughness: 0.86,
  });
  const plaster = new THREE.MeshStandardMaterial({
    color: 0xe9d3b4,
    roughness: 0.96,
  });

  // Back wall
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(11, 3.8), plaster);
  wall.position.set(0, 1.7, -2.2);
  wall.receiveShadow = true;
  room.add(wall);

  // Wooden floor
  const floorTexture = makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      const random = seededRandom(7);
      const rows = 6;
      const rowHeight = h / rows;
      const tones = ['#b47d50', '#bd8658', '#a97246', '#b98255', '#c18b5d'];

      for (let row = 0; row < rows; row += 1) {
        const y = row * rowHeight;
        ctx.fillStyle = tones[row % tones.length];
        ctx.fillRect(0, y, w, rowHeight);

        // Soft grain lines
        for (let line = 0; line < 14; line += 1) {
          const gy = y + random() * rowHeight;
          ctx.strokeStyle = `rgba(74, 42, 22, ${0.035 + random() * 0.055})`;
          ctx.lineWidth = 1 + random() * 1.4;
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.bezierCurveTo(
            w * 0.3,
            gy + (random() - 0.5) * 8,
            w * 0.7,
            gy + (random() - 0.5) * 8,
            w,
            gy + (random() - 0.5) * 5,
          );
          ctx.stroke();
        }

        // Plank seams
        ctx.fillStyle = 'rgba(70, 40, 22, 0.42)';
        ctx.fillRect(0, y, w, 2.2);
        ctx.fillStyle = 'rgba(255, 232, 202, 0.12)';
        ctx.fillRect(0, y + 2.2, w, 1.4);

        // Staggered end joints
        const joints = 2;
        for (let j = 0; j < joints; j += 1) {
          const jx = ((row * 0.37 + j / joints + random() * 0.18) % 1) * w;
          ctx.fillStyle = 'rgba(70, 40, 22, 0.34)';
          ctx.fillRect(jx, y, 2, rowHeight);
        }
      }
    },
    anisotropy,
    1.7,
    4.4,
  );
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 7.4),
    new THREE.MeshStandardMaterial({ map: floorTexture, roughness: 0.84 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -0.6);
  floor.receiveShadow = true;
  room.add(floor);

  // Sage beadboard wainscot
  const wainscotTexture = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      const gradient = ctx.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0, '#86a18d');
      gradient.addColorStop(1, '#789480');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);

      const boards = 4;
      const boardWidth = w / boards;
      for (let index = 0; index < boards; index += 1) {
        const x = index * boardWidth;
        ctx.fillStyle = 'rgba(38, 66, 52, 0.22)';
        ctx.fillRect(x, 0, 2.5, h);
        ctx.fillStyle = 'rgba(240, 250, 238, 0.16)';
        ctx.fillRect(x + 2.5, 0, 2, h);
        ctx.fillStyle = `rgba(255, 255, 255, ${index % 2 === 0 ? 0.035 : 0.01})`;
        ctx.fillRect(x, 0, boardWidth, h);
      }
      ctx.fillStyle = 'rgba(40, 66, 54, 0.14)';
      ctx.fillRect(0, h - 12, w, 12);
    },
    anisotropy,
    8,
    1,
  );
  const wainscot = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 0.68),
    new THREE.MeshStandardMaterial({ map: wainscotTexture, roughness: 0.92 }),
  );
  wainscot.position.set(0, 0.34, -2.175);
  wainscot.receiveShadow = true;
  room.add(wainscot);

  addBox(room, 11, 0.065, 0.085, 0, 0.7, -2.13, trimCream, true);
  addBox(room, 11, 0.11, 0.09, 0, 0.055, -2.13, trimCream);

  // Braided oval rug under Axi
  const rugTexture = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);
    const rings = [
      '#a85844',
      '#edd9b9',
      '#7e9a85',
      '#2f6460',
      '#d18467',
      '#f0dfc2',
      '#b7664c',
      '#ead3b0',
    ];
    for (let index = rings.length - 1; index >= 0; index -= 1) {
      const radius = (0.48 * w * (index + 1)) / rings.length;
      ctx.beginPath();
      ctx.ellipse(cx, cy, radius, radius * 0.94, 0, 0, Math.PI * 2);
      ctx.fillStyle = rings[index];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(55, 34, 22, 0.2)';
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(cx, cy, 0.06 * w, 0.06 * w, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f2e4cb';
    ctx.fill();
  }, anisotropy);
  const rug = new THREE.Mesh(
    new THREE.CircleGeometry(1, 72),
    new THREE.MeshStandardMaterial({ map: rugTexture, roughness: 1 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.scale.set(1.24, 0.72, 1);
  rug.position.set(0, 0.008, 0.12);
  rug.receiveShadow = true;
  room.add(rug);

  // ---- Window with a golden-hour garden view ----
  const windowGroup = new THREE.Group();
  windowGroup.position.set(-1.25, 1.07, -2.13);
  room.add(windowGroup);

  const windowWidth = 0.84;
  const windowHeight = 0.66;

  const skyTexture = makeCanvasTexture(256, 200, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#8cbdd6');
    sky.addColorStop(0.52, '#f1d8b3');
    sky.addColorStop(1, '#f7c792');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const sun = ctx.createRadialGradient(w * 0.7, h * 0.42, 4, w * 0.7, h * 0.42, 70);
    sun.addColorStop(0, 'rgba(255, 244, 205, 0.95)');
    sun.addColorStop(0.35, 'rgba(255, 223, 160, 0.55)');
    sun.addColorStop(1, 'rgba(255, 214, 150, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(255, 250, 240, 0.7)';
    const clouds = [
      [50, 52, 26],
      [78, 46, 20],
      [100, 56, 22],
      [190, 30, 20],
      [212, 36, 17],
    ];
    for (const [x, y, r] of clouds) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#91ab8f';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.76);
    ctx.quadraticCurveTo(w * 0.22, h * 0.58, w * 0.48, h * 0.75);
    ctx.quadraticCurveTo(w * 0.74, h * 0.63, w, h * 0.72);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#6d8a6c';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.85);
    ctx.quadraticCurveTo(w * 0.3, h * 0.72, w * 0.58, h * 0.85);
    ctx.quadraticCurveTo(w * 0.82, h * 0.76, w, h * 0.83);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // A tiny tree silhouette
    ctx.fillStyle = '#46634f';
    ctx.fillRect(w * 0.2, h * 0.7, 5, 30);
    ctx.beginPath();
    ctx.arc(w * 0.2 + 2.5, h * 0.66, 20, 0, Math.PI * 2);
    ctx.fill();
  }, anisotropy);

  const skyPane = new THREE.Mesh(
    new THREE.PlaneGeometry(windowWidth, windowHeight),
    new THREE.MeshBasicMaterial({ map: skyTexture, toneMapped: false }),
  );
  skyPane.position.z = 0.008;
  windowGroup.add(skyPane);

  const frameThickness = 0.065;
  const frameDepth = 0.085;
  addBox(windowGroup, windowWidth + frameThickness * 2, frameThickness, frameDepth, 0, windowHeight / 2 + frameThickness / 2, 0.035, woodDark, true);
  addBox(windowGroup, windowWidth + frameThickness * 2, frameThickness, frameDepth, 0, -windowHeight / 2 - frameThickness / 2, 0.035, woodDark, true);
  addBox(windowGroup, frameThickness, windowHeight + frameThickness * 2, frameDepth, -windowWidth / 2 - frameThickness / 2, 0, 0.035, woodDark, true);
  addBox(windowGroup, frameThickness, windowHeight + frameThickness * 2, frameDepth, windowWidth / 2 + frameThickness / 2, 0, 0.035, woodDark, true);
  addBox(windowGroup, 0.032, windowHeight, 0.055, 0, 0, 0.045, woodDark);
  addBox(windowGroup, windowWidth, 0.032, 0.055, 0, 0.02, 0.045, woodDark);

  // Sill + curtain rod
  addBox(windowGroup, windowWidth + 0.26, 0.06, 0.22, 0, -windowHeight / 2 - 0.075, 0.1, trimCream, true);
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, windowWidth + 0.55, 12),
    woodDark,
  );
  rod.rotation.z = Math.PI / 2;
  rod.position.set(0, windowHeight / 2 + 0.14, 0.11);
  rod.castShadow = true;
  windowGroup.add(rod);
  for (const side of [-1, 1]) {
    const finial = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 14, 12),
      woodDark,
    );
    finial.position.set(side * (windowWidth / 2 + 0.3), windowHeight / 2 + 0.14, 0.11);
    windowGroup.add(finial);
  }

  const curtainTexture = makeCanvasTexture(96, 192, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, '#d27d66');
    gradient.addColorStop(0.25, '#e59a82');
    gradient.addColorStop(0.5, '#c96f59');
    gradient.addColorStop(0.75, '#df8c74');
    gradient.addColorStop(1, '#bf6652');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(92, 36, 25, 0.18)';
    for (let x = 14; x < w; x += 22) ctx.fillRect(x, 0, 3, h);
  }, anisotropy);
  const curtainMaterial = new THREE.MeshStandardMaterial({
    map: curtainTexture,
    roughness: 0.95,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const curtain = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.86, 6, 1),
      curtainMaterial,
    );
    const positions = curtain.geometry.attributes.position;
    for (let index = 0; index < positions.count; index += 1) {
      const localX = positions.getX(index);
      positions.setZ(index, Math.sin((localX / 0.2) * Math.PI * 3) * 0.025);
    }
    positions.needsUpdate = true;
    curtain.geometry.computeVertexNormals();
    curtain.position.set(side * (windowWidth / 2 + 0.115), 0.035, 0.105);
    curtain.castShadow = true;
    windowGroup.add(curtain);
  }

  // Tiny potted plant on the sill
  const sillPlant = new THREE.Group();
  sillPlant.position.set(-0.32, -windowHeight / 2 - 0.005, 0.1);
  windowGroup.add(sillPlant);
  const sillPot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.046, 0.085, 18),
    new THREE.MeshStandardMaterial({ color: 0xb85f43, roughness: 0.82 }),
  );
  sillPot.position.y = 0.045;
  sillPot.castShadow = true;
  sillPlant.add(sillPot);
  const leafMaterial = new THREE.MeshStandardMaterial({
    color: 0x517d5b,
    roughness: 0.82,
  });
  const leafPositions: Array<[number, number, number, number]> = [
    [-0.035, 0.13, 0, 0.042],
    [0.03, 0.14, 0.01, 0.046],
    [0, 0.185, -0.005, 0.038],
    [0.055, 0.105, 0.015, 0.032],
  ];
  for (const [x, y, z, r] of leafPositions) {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMaterial);
    leaf.position.set(x, y, z);
    leaf.castShadow = true;
    sillPlant.add(leaf);
  }

  // ---- Fireplace on the right ----
  const fireplace = new THREE.Group();
  fireplace.position.set(1.3, 0, -2.13);
  room.add(fireplace);

  const stoneMaterial = new THREE.MeshStandardMaterial({
    color: 0xcbb39b,
    roughness: 0.95,
  });
  const chimney = addBox(fireplace, 1.04, 1.68, 0.16, 0, 0.84, 0, plaster, true, true);
  chimney.castShadow = false;

  addBox(fireplace, 0.16, 0.72, 0.11, -0.37, 0.36, 0.135, stoneMaterial, true);
  addBox(fireplace, 0.16, 0.72, 0.11, 0.37, 0.36, 0.135, stoneMaterial, true);
  addBox(fireplace, 0.9, 0.17, 0.11, 0, 0.8, 0.135, stoneMaterial, true);

  const firebox = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.62, 0.04),
    new THREE.MeshStandardMaterial({
      color: 0x24150f,
      roughness: 1,
      emissive: 0x3a1408,
      emissiveIntensity: 0.45,
    }),
  );
  firebox.position.set(0, 0.33, 0.105);
  fireplace.add(firebox);

  const embers = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.07, 0.035),
    new THREE.MeshBasicMaterial({ color: 0xff7b2e, toneMapped: false }),
  );
  embers.position.set(0, 0.105, 0.14);
  fireplace.add(embers);

  const logMaterial = new THREE.MeshStandardMaterial({
    color: 0x4b2d1e,
    roughness: 0.95,
  });
  for (const [x, y, tilt] of [
    [-0.08, 0.16, 0.25],
    [0.09, 0.17, -0.22],
    [0, 0.215, 0.04],
  ] as Array<[number, number, number]>) {
    const log = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 0.36, 12),
      logMaterial,
    );
    log.rotation.z = Math.PI / 2;
    log.rotation.x = tilt;
    log.position.set(x, y, 0.165);
    log.castShadow = true;
    fireplace.add(log);
  }

  const flames: Flame[] = [];
  const flameSpecs: Array<{
    x: number;
    y: number;
    radius: number;
    height: number;
    color: number;
    speed: number;
    phase: number;
  }> = [
    { x: 0, y: 0.32, radius: 0.1, height: 0.31, color: 0xff8c2f, speed: 6.2, phase: 0 },
    { x: -0.1, y: 0.28, radius: 0.065, height: 0.21, color: 0xffb347, speed: 8.4, phase: 1.3 },
    { x: 0.1, y: 0.29, radius: 0.06, height: 0.23, color: 0xffd166, speed: 7.4, phase: 2.5 },
    { x: 0.025, y: 0.25, radius: 0.042, height: 0.17, color: 0xfff0a8, speed: 9.2, phase: 0.7 },
  ];
  for (const spec of flameSpecs) {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(spec.radius, spec.height, 8),
      new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    flame.position.set(spec.x, spec.y, 0.17);
    flame.scale.z = 0.28;
    fireplace.add(flame);
    flames.push({
      mesh: flame,
      baseScale: 1,
      phase: spec.phase,
      speed: spec.speed,
    });
  }

  // Hearth slab
  addBox(
    fireplace,
    1.26,
    0.07,
    0.46,
    0,
    0.035,
    0.33,
    new THREE.MeshStandardMaterial({ color: 0xbca48c, roughness: 0.95 }),
    true,
    true,
  );
  // Mantel shelf
  addBox(fireplace, 1.18, 0.08, 0.32, 0, 0.94, 0.17, woodMantel, true, true);

  // Mantel decorations: two small candles and a trailing plant
  const candleMaterial = new THREE.MeshStandardMaterial({
    color: 0xf3e4c9,
    roughness: 0.8,
  });
  for (const [x, height] of [
    [-0.42, 0.15],
    [-0.31, 0.11],
  ] as Array<[number, number]>) {
    const candle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.03, height, 12),
      candleMaterial,
    );
    candle.position.set(x, 0.98 + height / 2, 0.16);
    candle.castShadow = true;
    fireplace.add(candle);
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, toneMapped: false }),
    );
    tip.scale.y = 1.6;
    tip.position.set(x, 0.98 + height + 0.03, 0.16);
    fireplace.add(tip);
  }
  const mantelPot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.062, 0.11, 16),
    new THREE.MeshStandardMaterial({ color: 0xc06b4e, roughness: 0.85 }),
  );
  mantelPot.position.set(0.37, 1.035, 0.17);
  mantelPot.castShadow = true;
  fireplace.add(mantelPot);
  const trailingLeafMaterial = new THREE.MeshStandardMaterial({
    color: 0x5c8763,
    roughness: 0.85,
  });
  for (let index = 0; index < 7; index += 1) {
    const leaf = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.052 - index * 0.003, 1),
      trailingLeafMaterial,
    );
    leaf.position.set(
      0.37 + (index % 2 === 0 ? 1 : -1) * (0.055 + index * 0.006),
      1.14 + index * 0.035,
      0.17,
    );
    leaf.castShadow = true;
    fireplace.add(leaf);
  }

  // Small framed picture above the mantel
  const mantelArtTexture = makeCanvasTexture(128, 96, (ctx, w, h) => {
    ctx.fillStyle = '#f4e6cf';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e69a77';
    ctx.beginPath();
    ctx.arc(w * 0.68, h * 0.36, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7d9a85';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.8);
    ctx.quadraticCurveTo(w * 0.3, h * 0.45, w * 0.58, h * 0.78);
    ctx.quadraticCurveTo(w * 0.8, h * 0.62, w, h * 0.75);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
  }, anisotropy);
  const mantelArt = new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.23),
    new THREE.MeshBasicMaterial({ map: mantelArtTexture, toneMapped: false }),
  );
  mantelArt.position.set(0.02, 1.27, 0.086);
  fireplace.add(mantelArt);
  addBox(fireplace, 0.36, 0.035, 0.04, 0.02, 1.402, 0.09, woodDark, true);
  addBox(fireplace, 0.36, 0.035, 0.04, 0.02, 1.138, 0.09, woodDark, true);
  addBox(fireplace, 0.035, 0.3, 0.04, -0.157, 1.27, 0.09, woodDark, true);
  addBox(fireplace, 0.035, 0.3, 0.04, 0.197, 1.27, 0.09, woodDark, true);

  // ---- Framed picture above Axi ----
  const pictureTexture = makeCanvasTexture(220, 180, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#f0d7b8');
    sky.addColorStop(0.65, '#f6bd97');
    sky.addColorStop(1, '#e7a17f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#d86952';
    ctx.beginPath();
    ctx.arc(w * 0.62, h * 0.38, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#6d8a79';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.8);
    ctx.lineTo(w * 0.28, h * 0.46);
    ctx.lineTo(w * 0.52, h * 0.76);
    ctx.lineTo(w * 0.74, h * 0.52);
    ctx.lineTo(w, h * 0.78);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#446860';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.9);
    ctx.quadraticCurveTo(w * 0.35, h * 0.74, w * 0.7, h * 0.88);
    ctx.quadraticCurveTo(w * 0.88, h * 0.82, w, h * 0.88);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
  }, anisotropy);
  const picture = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.28),
    new THREE.MeshBasicMaterial({ map: pictureTexture, toneMapped: false }),
  );
  picture.position.set(0.05, 1.19, -2.185);
  room.add(picture);
  addBox(room, 0.42, 0.04, 0.045, 0.05, 1.35, -2.17, woodDark, true);
  addBox(room, 0.42, 0.04, 0.045, 0.05, 1.03, -2.17, woodDark, true);
  addBox(room, 0.04, 0.36, 0.045, -0.14, 1.19, -2.17, woodDark, true);
  addBox(room, 0.04, 0.36, 0.045, 0.24, 1.19, -2.17, woodDark, true);

  // Floor plant beside the window
  const floorPlant = new THREE.Group();
  floorPlant.position.set(-1.98, 0, -1.62);
  floorPlant.scale.setScalar(0.86);
  room.add(floorPlant);
  const floorPot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.12, 0.25, 20),
    new THREE.MeshStandardMaterial({ color: 0xb56247, roughness: 0.86 }),
  );
  floorPot.position.y = 0.125;
  floorPot.castShadow = true;
  floorPlant.add(floorPot);
  const floorLeafMaterial = new THREE.MeshStandardMaterial({
    color: 0x4d7657,
    roughness: 0.88,
  });
  const floorLeaves: Array<[number, number, number, number]> = [
    [-0.1, 0.43, 0, 0.13],
    [0.08, 0.49, 0.02, 0.15],
    [0, 0.63, -0.01, 0.14],
    [0.15, 0.36, -0.03, 0.11],
    [-0.16, 0.32, 0.02, 0.1],
  ];
  for (const [x, y, z, r] of floorLeaves) {
    const leaf = new THREE.Mesh(
      new THREE.IcosahedronGeometry(r, 1),
      floorLeafMaterial,
    );
    leaf.position.set(x, y, z);
    leaf.castShadow = true;
    floorPlant.add(leaf);
  }

  // Warm fire light
  const fireLight = new THREE.PointLight(0xff8f4a, 5.2, 5, 2);
  fireLight.position.set(1.3, 0.55, -1.55);
  scene.add(fireLight);

  return { fireLight, flames };
}

export function AvatarStage({
  getMouthWeights,
  presence,
  ariaLabel,
  loadingLabel,
  errorLabel,
  retryLabel,
}: AvatarStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mouthRef = useRef(getMouthWeights);
  const presenceRef = useRef(presence);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [progress, setProgress] = useState<number | null>(null);

  mouthRef.current = getMouthWeights;
  presenceRef.current = presence;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frame = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let mixer: THREE.AnimationMixer | null = null;
    let character: THREE.Group | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const bindings: MorphBinding[] = [];
    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    setStatus('loading');
    setProgress(null);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1c130d);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      console.error('[avatar] WebGL is not available:', error);
      setStatus('error');
      return;
    }

    renderer.setClearColor(0x1c130d, 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = 'avatar-webgl';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xfff1dd, 0x77573f, 1.5));

    const keyLight = new THREE.DirectionalLight(0xfff0d6, 2.75);
    keyLight.position.set(-2.3, 3.6, 3.3);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2.4;
    keyLight.shadow.camera.right = 2.4;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -1;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.022;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffb58f, 1.25);
    rimLight.position.set(2.1, 2.0, -1.2);
    scene.add(rimLight);

    const windowFill = new THREE.PointLight(0xffe3ba, 2.6, 6, 2);
    windowFill.position.set(-1.2, 1.15, -1.2);
    scene.add(windowFill);

    const warmFill = new THREE.PointLight(0xffd0a1, 2.0, 5, 2);
    warmFill.position.set(0.7, 0.9, 1.9);
    scene.add(warmFill);

    const { fireLight, flames } = buildHouse(scene, renderer);

    // Soft contact shadow under Axi, on top of the rug
    const shadowCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(1.35, 64),
      new THREE.ShadowMaterial({ color: 0x2b1408, opacity: 0.34 }),
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.set(0, 0.014, 0.02);
    shadowCatcher.receiveShadow = true;
    scene.add(shadowCatcher);

    const resize = () => {
      if (!renderer) return;
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      renderer.setSize(width, height, false);

      const aspect = width / height;
      camera.aspect = aspect;
      const fit = Math.max(1, 0.52 / aspect);
      camera.position.set(0, 0.78, 3.55 * fit);
      camera.lookAt(0, 0.36, 0);
      camera.updateProjectionMatrix();
    };

    resize();
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    const loader = new GLTFLoader();
    loader.load(
      '/models/axolotl.glb',
      (gltf) => {
        if (disposed) {
          disposeScene(gltf.scene);
          return;
        }

        const root = gltf.scene;
        root.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(root);
        const center = new THREE.Vector3();
        box.getCenter(center);
        root.position.x -= center.x;
        root.position.z -= center.z;
        root.position.y -= box.min.y;

        const meshesWithMorphs: THREE.Mesh[] = [];

        root.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;

          object.castShadow = true;
          object.receiveShadow = false;
          object.frustumCulled = false;

          if (object.morphTargetDictionary && object.morphTargetInfluences) {
            meshesWithMorphs.push(object);
          }

          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          for (const material of materials) {
            if (material && 'envMapIntensity' in material) {
              (material as THREE.MeshStandardMaterial).envMapIntensity = 0.65;
            }
          }
        });

        for (const mesh of meshesWithMorphs) {
          const indices: Partial<Record<MorphKey, number>> = {};
          const dictionary = mesh.morphTargetDictionary ?? {};
          for (const key of MORPH_KEYS) {
            const index = findMorph(dictionary, key);
            if (index !== undefined) indices[key] = index;
          }
          bindings.push({ mesh, indices });
        }

        const holder = new THREE.Group();
        holder.add(root);
        scene.add(holder);
        character = holder;

        if (gltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(root);
          const idle =
            gltf.animations.find(
              (clip) => clip.name.toLowerCase() === 'idle',
            ) ?? gltf.animations[0];
          const action = mixer.clipAction(idle);
          action.reset().fadeIn(0.3).play();
        }

        if (bindings.length === 0) {
          console.warn('[avatar] No mouth morph targets were found on the model.');
        }

        setProgress(100);
        setStatus('ready');
      },
      (event) => {
        if (disposed) return;
        if (event.total > 0) {
          setProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
        }
      },
      (error) => {
        if (disposed) return;
        console.error('[avatar] Could not load /models/axolotl.glb:', error);
        setStatus('error');
      },
    );

    const clock = new THREE.Clock();
    const current = { a: 0, i: 0, u: 0, e: 0, o: 0 };
    let happy = 0.12;
    let joy = 0;
    let nextBlinkAt = 2.4;
    let blinkStart = -10;

    const animate = () => {
      frame = window.requestAnimationFrame(animate);

      const delta = Math.min(clock.getDelta(), 0.05);
      const time = clock.elapsedTime;
      if (!renderer) return;

      mixer?.update(delta);

      // Cozy fire flicker
      fireLight.intensity = reduceMotion
        ? 5.2
        : 5.2 + Math.sin(time * 7.5) * 0.35 + Math.sin(time * 13.1) * 0.2;
      for (const flame of flames) {
        if (reduceMotion) {
          flame.mesh.scale.y = flame.baseScale;
          continue;
        }
        const flicker =
          Math.sin(time * flame.speed + flame.phase) * 0.12 +
          Math.sin(time * flame.speed * 2.2 + flame.phase * 1.7) * 0.06;
        flame.mesh.scale.y = flame.baseScale * (1 + flicker);
        flame.mesh.rotation.z =
          Math.sin(time * flame.speed * 0.8 + flame.phase) * 0.09;
      }

      const currentPresence = presenceRef.current;

      if (character) {
        const bobAmplitude = reduceMotion
          ? 0.002
          : currentPresence === 'speaking'
            ? 0.016
            : currentPresence === 'listening'
              ? 0.004
              : 0.009;

        let targetY = Math.sin(time * 1.3) * bobAmplitude;
        if (currentPresence === 'listening') {
          targetY = 0.012 + Math.sin(time * 1.1) * bobAmplitude;
        } else if (currentPresence === 'speaking') {
          targetY += Math.abs(Math.sin(time * 2.2)) * 0.007;
        }
        character.position.y += (targetY - character.position.y) * Math.min(1, delta * 6);

        let targetTilt = Math.sin(time * 0.7) * 0.009;
        if (currentPresence === 'listening') targetTilt = 0.045;
        else if (currentPresence === 'thinking') targetTilt = -0.025;
        else if (currentPresence === 'speaking') targetTilt = Math.sin(time * 2.1) * 0.016;

        const tilt = reduceMotion ? 0 : targetTilt;
        character.rotation.z += (tilt - character.rotation.z) * Math.min(1, delta * 4);

        const targetNod = currentPresence === 'listening' ? 0.03 : 0;
        const nod = reduceMotion ? 0 : targetNod;
        character.rotation.x += (nod - character.rotation.x) * Math.min(1, delta * 4);
      }

      if (time > nextBlinkAt) {
        blinkStart = time;
        nextBlinkAt = time + 2.6 + Math.random() * 3.4;
      }
      const sinceBlink = time - blinkStart;
      let blink = 0;
      if (sinceBlink >= 0 && sinceBlink < 0.18) {
        blink = sinceBlink < 0.07 ? sinceBlink / 0.07 : Math.max(0, 1 - (sinceBlink - 0.07) / 0.11);
      }

      const mouth = mouthRef.current?.() ?? ZERO_MOUTH;
      for (const shape of ['a', 'i', 'u', 'e', 'o'] as const) {
        const target = Math.max(0, Math.min(1, mouth[shape] ?? 0));
        const speed = target > current[shape] ? 32 : 16;
        current[shape] += (target - current[shape]) * (1 - Math.exp(-delta * speed));
        if (current[shape] < 0.001) current[shape] = 0;
      }

      const happyTarget =
        currentPresence === 'speaking' ? 0.34 : currentPresence === 'listening' ? 0.22 : 0.12;
      const joyTarget = currentPresence === 'listening' ? 0.16 : 0;
      happy += (happyTarget - happy) * (1 - Math.exp(-delta * 5));
      joy += (joyTarget - joy) * (1 - Math.exp(-delta * 5));

      for (const binding of bindings) {
        const influences = binding.mesh.morphTargetInfluences;
        if (!influences) continue;

        const set = (key: MorphKey, value: number) => {
          const index = binding.indices[key];
          if (index !== undefined && index < influences.length) {
            influences[index] = value;
          }
        };

        set('a', current.a);
        set('i', current.i);
        set('u', current.u);
        set('e', current.e);
        set('o', current.o);
        set('blink_L', blink);
        set('blink_R', blink);
        set('happy', happy);
        set('joy', joy);
      }

      renderer.render(scene, camera);
    };

    frame = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mixer?.stopAllAction();
      disposeScene(scene);
      renderer?.dispose();
      if (renderer?.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [attempt]);

  return (
    <div className="avatar-viewport">
      <div
        className="avatar-canvas"
        ref={containerRef}
        role="img"
        aria-label={ariaLabel}
      />

      {status === 'loading' ? (
        <div className="avatar-loader" role="status">
          <span className="loader-ring" aria-hidden="true" />
          <span>
            {loadingLabel}
            {progress !== null ? ` · ${progress}%` : ' …'}
          </span>
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="avatar-error" role="alert">
          <p>{errorLabel}</p>
          <button
            type="button"
            className="avatar-retry"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {retryLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
