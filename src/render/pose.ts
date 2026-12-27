import * as THREE from 'three';
import type { Model } from './assets';

export interface PoseInput {
  x: number; y: number; z: number; facing: number; scale: number;
  /** Seconds, offset per entity so crowds do not move in step. */
  time: number;
  /** Distance walked so far, in model units; drives feet and wheels so they never slide. */
  walked: number;
  /** 0 standing .. 1 full speed. */
  gait: number;
  /** 1 at the moment of firing, falling to 0. */
  recoil: number;
  bank: number;
  /** Turret yaw relative to the body, for structures. */
  aim: number;
  /** 0..1 collapse. */
  dying: number;
  working: boolean;
}

const M = new THREE.Matrix4(), R = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
const pool: THREE.Matrix4[] = Array.from({ length: 24 }, () => new THREE.Matrix4());

/** World matrices for every part of a model. The returned array is reused by the next call. */
export function pose(model: Model, p: PoseInput): THREE.Matrix4[] {
  E.set(p.dying * 0.5, p.facing, p.dying * 0.35, 'YXZ');
  Q.setFromEuler(E);
  const k = p.scale * (1 - p.dying * 0.55);
  const lunge = p.recoil * 0.12 * k * (model.parts.some(part => part.name.startsWith('Limb')) ? 1 : 0);
  pool[0].compose(P.set(p.x + Math.sin(p.facing) * lunge, p.y - p.dying * 0.3, p.z + Math.cos(p.facing) * lunge), Q, S.set(k, k, k));
  const stride = p.walked * 2.6;
  for (let i = 1; i < model.parts.length; i++) {
    const part = model.parts[i], n = part.name;
    let rx = 0, ry = 0, rz = 0, dy = 0, dz = 0, orbit = false;
    if (n.startsWith('Hip')) rx = Math.sin(stride + (n.includes('-1') ? Math.PI : 0)) * 0.55 * p.gait;
    else if (n.startsWith('Knee')) rx = Math.max(0, Math.cos(stride + (n.includes('-1') ? Math.PI : 0))) * 0.75 * p.gait;
    else if (n.startsWith('Torso')) { dy = Math.abs(Math.sin(stride)) * 0.05 * p.gait + Math.sin(p.time * 1.7) * 0.012; ry = Math.sin(stride) * 0.09 * p.gait; rx = 0.08 * p.gait - p.recoil * 0.1; }
    else if (n.startsWith('Arm')) { rx = Math.sin(stride + (n.endsWith('L') ? 0 : Math.PI)) * 0.16 * p.gait; if (p.working) rx += Math.sin(p.time * 9 + (n.endsWith('L') ? 0 : 2)) * 0.22; }
    else if (n.startsWith('WeaponPivot')) { dz = -p.recoil * 0.2; if (p.aim) { ry = p.aim; orbit = true; } }
    else if (n.startsWith('Wheel')) rx = p.walked * 3.4;
    else if (n.startsWith('Scanner')) ry = p.time * 1.4;
    else if (n.startsWith('Carapace')) { dy = Math.sin(stride * 2) * 0.03 * p.gait + Math.sin(p.time * 2.1) * 0.015; dz = -p.recoil * 0.12; rx = -p.recoil * 0.12; }
    else if (n.startsWith('Limb')) {
      const side = n.includes('_-1_') ? -1 : 1, leg = +n.slice(-1), phase = stride * 1.35 + leg * 2.1 + (side > 0 ? Math.PI : 0);
      ry = Math.sin(phase) * 0.3 * p.gait * side; rz = Math.max(0, Math.cos(phase)) * 0.24 * p.gait * side;
    } else if (n.startsWith('FlightBody')) { dy = Math.sin(p.time * 1.9) * 0.05; rz = p.bank + Math.sin(p.time * 1.1) * 0.03; rx = 0.12 * p.gait; }
    else if (n.startsWith('DroneBody')) { dy = Math.sin(p.time * 2.4) * 0.06; ry = p.time * 0.5; rx = 0.16 * p.gait; }
    R.makeRotationFromEuler(E.set(rx, ry, rz, 'YXZ'));
    if (orbit) M.copy(R).multiply(part.rest); // turn around the structure's own axis
    else M.copy(part.rest).multiply(R);
    if (dy || dz) M.multiply(R.makeTranslation(0, dy, dz));
    pool[i].multiplyMatrices(pool[part.parent], M);
  }
  return pool;
}
