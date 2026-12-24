import { ABILITIES } from '../data/abilities';
import { BALANCE, DAMAGE_TABLE, DT, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import type { ArmorClass, DamageType, WeaponDef } from '../data/types';
import { UNITS } from '../data/units';
import { immuneTo, study, throughLearning } from './learning';
import type { Building, EntityId, Unit, Zone } from './state';
import { SEIZED, type World } from './world';

type Combatant = Unit | Building;

export const armorClass = (e: Combatant): ArmorClass => (e.kind === 'unit' ? UNITS[e.def].armorClass : 'structure');
export const isFlying = (e: Combatant): boolean => e.kind === 'unit' && UNITS[e.def].flying;
export const weaponOf = (e: Combatant): WeaponDef | undefined => (e.kind === 'unit' ? UNITS[e.def].weapon : BUILDINGS[e.def].weapon);

export function canHit(wp: WeaponDef, t: Combatant): boolean { return isFlying(t) ? wp.air : wp.ground; }

const inZone = (z: Zone, e: { x: number; z: number }): boolean => (z.x - e.x) ** 2 + (z.z - e.z) ** 2 <= z.r * z.r;

// ---------------------------------------------------------------------- damage
export function applyDamage(w: World, t: Combatant, amount: number, type: DamageType, bonus: WeaponDef['bonusVs'], source: EntityId, owner: number): void {
  if (t.hp <= 0 || (t.kind === 'building' && t.tag === SEIZED)) return;
  if (w.state.mode.flags.masked === t.id || (w.state.mode.flags.boss === t.id && immuneTo(w) === type)) { w.emit({ type: 'absorbed', x: t.x, z: t.z, by: 'barrier' }); alertAttack(w, t); return; }
  const cls = armorClass(t);
  let dmg = amount * DAMAGE_TABLE[type][cls] * (bonus?.[cls] ?? 1);
  if (t.kind === 'unit') {
    if (t.tracedUntil > w.tick) dmg *= ABILITIES.trace.power;
    if (t.wardUntil > w.tick) dmg *= 0.5;
    if (UNITS[t.def].traits.includes('adaptive') && !w.state.mode.flags.patched) {
      const halved = owner >= 0 && w.hasTech(owner, 'polymorphic_detection') ? 0.5 : 1;
      dmg *= 1 - (t.adapt[type] ?? 0) * halved;
      t.adapt[type] = Math.min(BALANCE.adaptCap, (t.adapt[type] ?? 0) + BALANCE.adaptPerHit);
    }
  } else if (t.built && w.encryptionCover(t)) dmg *= 1 - BUILDINGS.encryption_node.aura!.damageReduction;
  const against = owner >= 0 && w.hostile(owner, t.owner);
  if (against) dmg *= throughLearning(w, owner, type);
  const armor = t.kind === 'unit' ? UNITS[t.def].armor : BUILDINGS[t.def].armor;
  dmg = Math.max(dmg - armor, dmg * 0.25);

  for (const z of w.state.zones) {
    if (z.type !== 'barrier' || z.pool <= 0 || w.hostile(z.owner, t.owner) || !inZone(z, t)) continue;
    const soaked = Math.min(z.pool, dmg);
    z.pool -= soaked; dmg -= soaked;
    w.emit({ type: 'absorbed', x: t.x, z: t.z, by: 'barrier' });
    if (dmg <= 0) break;
  }
  t.lastHit = w.tick;
  if (t.kind === 'unit') t.lastHitBy = source;
  const soaked = Math.min(t.shield, dmg);
  t.shield -= soaked; dmg -= soaked;
  t.hp -= dmg;
  if (owner === 0 && against) study(w, t, type, dmg);
  alertAttack(w, t);
  if (t.hp <= 0) {
    if (owner >= 0) {
      const s = w.state.players[owner].stats;
      if (t.kind === 'unit') s.kills++; else s.buildingsRazed++;
    }
  }
}

function alertAttack(w: World, t: Combatant): void {
  const p = w.state.players[t.owner], kind = t.kind === 'building' ? 'base_attacked' : 'under_attack';
  if (w.tick < (p.lastAlert[kind] ?? -1e6) + secs(12)) return;
  p.lastAlert[kind] = w.tick;
  w.emit({ type: 'alert', owner: t.owner, kind, x: t.x, z: t.z });
}

export function splashDamage(w: World, x: number, z: number, r: number, amount: number, type: DamageType, bonus: WeaponDef['bonusVs'], source: EntityId, owner: number, ground: boolean, air: boolean, skip: EntityId = 0): void {
  w.spatial.near(x, z, r + 1, (u) => {
    if (u.id === skip || !w.hostile(owner, u.owner) || !(UNITS[u.def].flying ? air : ground)) return;
    const d = w.edgeDistance(x, z, u);
    if (d <= r) applyDamage(w, u, amount * (1 - 0.5 * (d / r)), type, bonus, source, owner);
  });
  if (ground) for (const b of w.state.buildings.values()) {
    if (b.id === skip || !w.hostile(owner, b.owner)) continue;
    const d = w.edgeDistance(x, z, b);
    if (d <= r) applyDamage(w, b, amount * (1 - 0.5 * (d / r)), type, bonus, source, owner);
  }
}

// ---------------------------------------------------------------------- targeting
/** Best automatic target within `radius`, honoring fog, detection and disguise. */
export function acquire(w: World, e: Combatant, radius: number): Combatant | null {
  const wp = weaponOf(e);
  if (!wp) return null;
  const smart = w.hasTech(e.owner, 'ai_threat_prediction');
  if (smart) radius *= 1.15;
  let best: Combatant | null = null, bestScore = Infinity;
  const consider = (t: Combatant): void => {
    if (t.hp <= 0 || !w.hostile(e.owner, t.owner) || !canHit(wp, t)) return;
    const d = w.edgeDistance(e.x, e.z, t);
    if (d > radius || (wp.minRange && d < wp.minRange)) return;
    if (!w.canTarget(e.owner, t)) return;
    let score = d;
    if (t.kind === 'building') score += BUILDINGS[t.def].weapon && t.built ? 1 : 7;
    else {
      if (!UNITS[t.def].weapon) score += 2.5;
      if (t.target === e.id) score -= 1.5;
    }
    if (smart) {
      const cls = armorClass(t), eff = DAMAGE_TABLE[wp.type][cls] * (wp.bonusVs?.[cls] ?? 1);
      score += 3 * (t.hp + t.shield) / t.maxHp - 3 * eff;
    }
    if (score < bestScore) { bestScore = score; best = t; }
  };
  w.spatial.near(e.x, e.z, radius + 1, consider);
  for (const b of w.state.buildings.values()) consider(b);
  return best;
}

export function inRange(w: World, e: Combatant, t: Combatant): boolean {
  const wp = weaponOf(e)!, own = e.kind === 'unit' ? UNITS[e.def].radius : e.size / 2;
  const d = w.edgeDistance(e.x, e.z, t) - own;
  return d <= w.range(e, wp) && (!wp.minRange || d >= wp.minRange - own);
}

/** Fires if the weapon has recharged. The caller has already checked range. */
export function tryFire(w: World, e: Combatant, t: Combatant): boolean {
  if (e.readyAt > w.tick) return false;
  const wp = weaponOf(e)!;
  let cd = wp.cooldown, dmg = wp.damage;
  if (e.kind === 'unit') {
    e.facing = Math.atan2(t.x - e.x, t.z - e.z);
    if (e.overclockUntil > w.tick) cd /= ABILITIES.overclock.power;
    if (UNITS[e.def].traits.some((x) => x === 'cloak' || x === 'disguise') || e.shroudUntil > w.tick) e.revealedUntil = w.tick + secs(BALANCE.revealAfterAttack);
    // Sandbox fields blunt hostile weapons inside them.
    if (w.state.zones.some((z) => z.type === 'sandbox' && w.hostile(z.owner, e.owner) && inZone(z, e))) dmg *= 0.75;
  } else {
    if (e.level > 1) dmg *= BUILDINGS[e.def].upgrade!.damage;
    if (w.hasTech(e.owner, 'autonomous_response')) cd /= 1.25;
  }
  e.readyAt = w.tick + secs(cd);
  w.emit({ type: 'fire', source: e.id, def: e.def, sound: wp.sound, x: e.x, z: e.z, tx: t.x, tz: t.z, target: t.id, instant: !wp.projectileSpeed });
  if (wp.projectileSpeed) {
    w.state.projectiles.push({
      id: w.newId(), owner: e.owner, source: e.id, def: e.def, x: e.x, z: e.z, target: t.id, tx: t.x, tz: t.z, speed: wp.projectileSpeed,
      damage: dmg, type: wp.type, splash: wp.splash ?? 0, ballistic: wp.ballistic ?? false, ground: wp.ground, air: wp.air, sound: wp.sound,
    });
  } else land(w, wp, dmg, t.x, t.z, t, e.id, e.owner);
  if (wp.suicide && e.kind === 'unit') e.hp = 0;
  return true;
}

function land(w: World, wp: Pick<WeaponDef, 'type' | 'bonusVs' | 'splash' | 'ground' | 'air' | 'sound'>, dmg: number, x: number, z: number, t: Combatant | undefined, source: EntityId, owner: number): void {
  if (t) applyDamage(w, t, dmg, wp.type, wp.bonusVs, source, owner);
  if (wp.splash) splashDamage(w, x, z, wp.splash, t ? dmg * 0.6 : dmg, wp.type, wp.bonusVs, source, owner, wp.ground, wp.air, t?.id);
  w.emit({ type: 'impact', x, z, sound: wp.sound, splash: wp.splash ?? 0, target: t?.id ?? 0 });
}

export function updateProjectiles(w: World): void {
  const sinks = w.state.zones.filter((z) => z.type === 'sinkhole');
  w.state.projectiles = w.state.projectiles.filter((p) => {
    const t = w.combatant(p.target);
    if (!p.ballistic && t) { p.tx = t.x; p.tz = t.z; }
    const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.sqrt(dx * dx + dz * dz), step = p.speed * DT;
    for (const s of sinks) {
      if (s.pool <= 0 || !w.hostile(s.owner, p.owner) || !inZone(s, p)) continue;
      s.pool--;
      w.emit({ type: 'absorbed', x: p.x, z: p.z, by: 'sinkhole' });
      return false;
    }
    const hitR = !p.ballistic && t ? (t.kind === 'unit' ? UNITS[t.def].radius : t.size / 2) : 0;
    if (d > step + hitR) { p.x += (dx / d) * step; p.z += (dz / d) * step; return true; }
    const bonusVs = (p.def in UNITS ? UNITS[p.def as keyof typeof UNITS].weapon : BUILDINGS[p.def as keyof typeof BUILDINGS].weapon)?.bonusVs;
    land(w, { ...p, bonusVs }, p.damage, p.tx, p.tz, p.ballistic ? undefined : t, p.source, p.owner);
    return false;
  });
}

// ---------------------------------------------------------------------- structures
export function updateDefenses(w: World): void {
  for (const b of w.state.buildings.values()) {
    const wp = BUILDINGS[b.def].weapon;
    if (!wp || !b.built || b.hp <= 0) continue;
    if (b.lockedUntil > w.tick) { b.target = 0; continue; }
    let t = b.target ? w.combatant(b.target) : undefined;
    if (!t || t.hp <= 0 || !w.canTarget(b.owner, t) || !inRange(w, b, t)) {
      t = undefined;
      b.target = 0;
      if ((w.tick + b.id) % 4 === 0) {
        t = acquire(w, b, w.range(b, wp) + b.size / 2) ?? undefined;
        if (t && !inRange(w, b, t)) t = undefined;
        b.target = t?.id ?? 0;
      }
    }
    if (t) tryFire(w, b, t);
  }
}

// ---------------------------------------------------------------------- abilities
export function abilityCooldown(w: World, u: Unit): number {
  const a = ABILITIES[UNITS[u.def].ability!];
  return secs(a.cooldown * (w.hasTech(u.owner, 'autonomous_response') ? 0.8 : 1));
}

const trust = (w: World, owner: number): boolean => w.hasTech(owner, 'zero_trust_architecture');

/** Applies an ability, or starts its channel. The caller has checked range, readiness and target validity. */
export function castAbility(w: World, u: Unit, target: Combatant | undefined, x: number, z: number): void {
  const a = ABILITIES[UNITS[u.def].ability!];
  if (a.channel && target) {
    const time = a.channel * (trust(w, target.owner) ? 2 : 1);
    u.channel = { ability: a.id, target: target.id, endsAt: w.tick + secs(time) };
    u.moving = false;
    u.revealedUntil = Math.max(u.revealedUntil, w.tick + secs(time));
    w.emit({ type: 'telegraph', ability: a.id, caster: u.id, target: target.id, owner: target.owner, seconds: time });
    return;
  }
  u.abilityReadyAt = w.tick + abilityCooldown(w, u);
  const until = w.tick + secs(a.duration);
  const allies = (r: number, fn: (o: Unit) => void): void => w.spatial.near(u.x, u.z, r, (o) => {
    if (!w.hostile(u.owner, o.owner) && o.hp > 0 && (o.x - u.x) ** 2 + (o.z - u.z) ** 2 <= r * r) fn(o);
  });
  const enemies = (cx: number, cz: number, r: number, fn: (o: Unit) => void): void => w.spatial.near(cx, cz, r, (o) => {
    if (w.hostile(u.owner, o.owner) && o.hp > 0 && (o.x - cx) ** 2 + (o.z - cz) ** 2 <= r * r) fn(o);
  });
  const slow = (o: Unit, by: number, t: number): void => { o.slowBy = o.slowUntil > w.tick ? Math.min(o.slowBy, by) : by; o.slowUntil = Math.max(o.slowUntil, t); };
  const zone = (type: Zone['type'], zx: number, zz: number, pool: number, extra = 1): void => {
    w.state.zones.push({ id: w.newId(), type, owner: u.owner, x: zx, z: zz, r: a.radius, until: w.tick + secs(a.duration * extra), pool });
  };
  switch (a.id) {
    case 'overclock': u.overclockUntil = until; break;
    case 'barrier': zone('barrier', u.x, u.z, a.power); break;
    case 'deep_scan': zone('scan', x, z, 0, w.hasTech(u.owner, 'behavioral_analysis') ? 1.5 : 1); break;
    case 'afterburner': u.hasteUntil = until; u.hasteBy = a.power; break;
    case 'phase_dash': u.hasteUntil = until; u.hasteBy = a.power; u.wardUntil = until; break;
    case 'containment':
      if (target?.kind === 'unit') {
        if (target.rootImmuneUntil <= w.tick) {
          target.rootedUntil = until; target.rootImmuneUntil = until + secs(6);
          target.channel = null;
        }
        enemies(target.x, target.z, a.radius, (o) => slow(o, a.power, until));
      }
      break;
    case 'patch_pulse':
      allies(a.radius, (o) => { o.hp = Math.min(o.maxHp, o.hp + a.power); });
      for (const b of w.state.buildings.values()) {
        if (b.owner !== u.owner || !b.built || w.edgeDistance(u.x, u.z, b) > a.radius) continue;
        b.hp = Math.min(b.maxHp, b.hp + a.power);
        b.lockedUntil = 0;
      }
      break;
    case 'trace': if (target?.kind === 'unit') target.tracedUntil = until; break;
    case 'sandbox_field': zone('sandbox', x, z, 0); break;
    case 'sinkhole': zone('sinkhole', u.x, u.z, a.power); break;
    case 'purge':
      if (target?.kind === 'building') { applyDamage(w, target, a.power, 'siege', undefined, u.id, u.owner); lock(w, target, a.duration); }
      break;
    case 'infest': infest(w, u.x, u.z, a.radius); break;
    case 'shroud': allies(a.radius, (o) => { o.shroudUntil = until; }); break;
    case 'stomp':
      enemies(u.x, u.z, a.radius, (o) => {
        if (UNITS[o.def].flying) return;
        slow(o, 0.6, until);
        applyDamage(w, o, a.power, 'siege', undefined, u.id, u.owner);
      });
      break;
    case 'encrypt': case 'sabotage': break; // channelled: see updateChannel
  }
  w.emit({ type: 'ability', ability: a.id, caster: u.id, x: u.x, z: u.z, tx: x, tz: z, radius: a.radius });
}

function lock(w: World, b: Building, seconds: number): void {
  const s = seconds * (trust(w, b.owner) ? 0.5 : 1);
  b.lockedUntil = Math.max(b.lockedUntil, w.tick + secs(s));
  w.emit({ type: 'locked', id: b.id, seconds: s });
}

/** Returns true while the unit is busy channelling. */
export function updateChannel(w: World, u: Unit): boolean {
  const c = u.channel;
  if (!c) return false;
  const a = ABILITIES[c.ability], t = w.state.buildings.get(c.target);
  if (!t || t.hp <= 0 || u.rootedUntil > w.tick || w.gap(u, t) > a.range + 1) {
    u.channel = null;
    u.abilityReadyAt = w.tick + Math.round(abilityCooldown(w, u) / 2);
    return false;
  }
  if (w.tick < c.endsAt) return true;
  u.channel = null;
  u.abilityReadyAt = w.tick + abilityCooldown(w, u);
  lock(w, t, a.duration);
  if (a.power) applyDamage(w, t, a.power, 'corrupt', undefined, u.id, u.owner);
  w.emit({ type: 'ability', ability: a.id, caster: u.id, x: u.x, z: u.z, tx: t.x, tz: t.z, radius: a.radius });
  return false;
}

/** Decides whether an autocasting unit should use its ability now. Returns true if it cast. */
export function autocast(w: World, u: Unit): boolean {
  const id = UNITS[u.def].ability;
  if (!id || !u.autocast || u.abilityReadyAt > w.tick || u.channel) return false;
  const a = ABILITIES[id];
  const foe = u.target ? w.combatant(u.target) : undefined;
  const fighting = foe !== undefined && foe.hp > 0;
  let enemiesNear = 0, hurtAllies = 0, alliesNear = 0;
  w.spatial.near(u.x, u.z, 7, (o) => {
    const d2 = (o.x - u.x) ** 2 + (o.z - u.z) ** 2;
    if (d2 > 49) return;
    if (w.hostile(u.owner, o.owner)) { if (d2 <= (a.radius || 6) ** 2 && w.canTarget(u.owner, o) && !UNITS[o.def].flying) enemiesNear++; }
    else if (d2 <= (a.radius || 6) ** 2) { alliesNear++; if (o.hp < o.maxHp * 0.7) hurtAllies++; }
  });
  const cast = (t?: Combatant, x = u.x, z = u.z): true => { castAbility(w, u, t, x, z); return true; };
  switch (id) {
    case 'overclock': case 'infest': return fighting && cast();
    case 'afterburner': return fighting && w.gap(u, foe) > 6 && cast();
    case 'phase_dash': return (fighting || w.tick - u.lastHit < secs(1)) && cast();
    case 'barrier': return fighting && w.tick - u.lastHit < secs(1.5) && cast();
    case 'sinkhole': return w.tick - u.lastHit < secs(1.5) && cast();
    case 'patch_pulse': return hurtAllies >= 2 && cast();
    case 'stomp': return enemiesNear >= 2 && cast();
    case 'shroud': return fighting && alliesNear >= 3 && cast();
    case 'sandbox_field': return fighting && foe.kind === 'unit' && enemiesNear >= 2 && w.gap(u, foe) <= a.range && cast(undefined, foe.x, foe.z);
    case 'deep_scan': return false; // scouting is a decision for a commander
    case 'trace': case 'containment':
      return fighting && foe.kind === 'unit' && foe.maxHp >= 120 && foe.rootImmuneUntil <= w.tick && w.gap(u, foe) <= a.range && cast(foe);
    case 'purge': return fighting && foe.kind === 'building' && w.gap(u, foe) <= a.range && cast(foe);
    case 'encrypt': case 'sabotage': {
      let best: Building | undefined, bestD = a.range + (id === 'sabotage' ? 4 : 2);
      for (const b of w.state.buildings.values()) {
        if (!b.built || b.lockedUntil > w.tick || !w.canTarget(u.owner, b)) continue;
        const d = BUILDINGS[b.def];
        if (!d.weapon && !b.queue.length && !b.research.length) continue;
        const g = w.gap(u, b);
        if (g < bestD) { bestD = g; best = b; }
      }
      if (!best) return false;
      if (bestD <= a.range) return cast(best, best.x, best.z);
      u.orders.unshift({ type: 'ability', ability: id, target: best.id, x: best.x, z: best.z });
      return true;
    }
  }
}

// ---------------------------------------------------------------------- upkeep
export function infest(w: World, x: number, z: number, r: number): void {
  const S = w.map.size;
  for (let cz = Math.max(0, Math.floor(z - r)); cz <= Math.min(S - 1, z + r); cz++) for (let cx = Math.max(0, Math.floor(x - r)); cx <= Math.min(S - 1, x + r); cx++) {
    if ((cx + 0.5 - x) ** 2 + (cz + 0.5 - z) ** 2 <= r * r) w.state.corruption[cz * S + cx] = 1;
  }
}

export function updateZones(w: World): void {
  for (const z of w.state.zones) {
    if (z.type !== 'sandbox') continue;
    w.spatial.near(z.x, z.z, z.r, (u) => {
      if (!w.hostile(z.owner, u.owner) || !inZone(z, u)) return;
      u.slowBy = u.slowUntil > w.tick ? Math.min(u.slowBy, ABILITIES.sandbox_field.power) : ABILITIES.sandbox_field.power;
      u.slowUntil = Math.max(u.slowUntil, w.tick + 2);
    });
  }
  w.state.zones = w.state.zones.filter((z) => z.until > w.tick && (z.pool > 0 || (z.type !== 'barrier' && z.type !== 'sinkhole')));
}

/** Shields, corruption healing and adaptation decay. Runs once per second. */
export function upkeep(w: World): void {
  const regen = (e: Combatant): void => {
    const max = w.maxShield(e);
    if (e.shield > max) e.shield = max;
    else if (e.shield < max && w.tick - e.lastHit > secs(BALANCE.shieldDelay)) e.shield = Math.min(max, e.shield + BALANCE.shieldRegen);
  };
  for (const u of w.state.units.values()) {
    regen(u);
    if (w.state.players[u.owner].faction === 'virulence' && u.hp > 0 && u.hp < u.maxHp && w.state.corruption[w.cellAt(u.x, u.z)] > 0.5) u.hp = Math.min(u.maxHp, u.hp + BALANCE.corruptionRegen);
    for (const k of Object.keys(u.adapt) as DamageType[]) {
      const v = u.adapt[k]! - BALANCE.adaptDecay;
      if (v <= 0) delete u.adapt[k]; else u.adapt[k] = v;
    }
  }
  for (const b of w.state.buildings.values()) regen(b);
}

/** Corruption grows from Virulence structures, is burned off by Firewall Arrays, and fades elsewhere. Once per second. */
export function updateCorruption(w: World): void {
  const S = w.map.size, c = w.state.corruption;
  let any = false;
  for (let i = 0; i < c.length; i++) if (c[i] > 0) { c[i] = Math.max(0, c[i] - 0.02); any = true; }
  const stamp = (x: number, z: number, r: number, fn: (i: number, d: number) => void): void => {
    for (let cz = Math.max(0, Math.floor(z - r)); cz <= Math.min(S - 1, z + r); cz++) for (let cx = Math.max(0, Math.floor(x - r)); cx <= Math.min(S - 1, x + r); cx++) {
      const d = Math.sqrt((cx + 0.5 - x) ** 2 + (cz + 0.5 - z) ** 2);
      if (d <= r) fn(cz * S + cx, d);
    }
  };
  for (const b of w.state.buildings.values()) {
    if (!b.built || w.state.players[b.owner].faction !== 'virulence') continue;
    any = true;
    const r = BUILDINGS[b.def].core ? BALANCE.corruptionCoreRadius : BALANCE.corruptionBuildingRadius;
    // Closer ground fills first, so the stain visibly creeps outward.
    stamp(b.x, b.z, r, (i, d) => { if (!w.map.blocked[i]) c[i] = Math.min(1, c[i] + 0.02 + 0.08 * (1 - d / (r + 1))); });
  }
  if (!any) return;
  for (const b of w.state.buildings.values()) {
    if (b.def === 'firewall_array' && b.built && b.lockedUntil <= w.tick && w.state.players[b.owner].faction !== 'virulence') stamp(b.x, b.z, 6, (i) => { c[i] = Math.max(0, c[i] - 0.25); });
  }
}

export function removeDead(w: World): void {
  for (const u of w.state.units.values()) {
    if (u.hp > 0) continue;
    w.state.units.delete(u.id);
    w.state.players[u.owner].stats.unitsLost++;
    if (UNITS[u.def].traits.includes('corruptor')) infest(w, u.x, u.z, 1.2);
    w.emit({ type: 'death', id: u.id, def: u.def, owner: u.owner, x: u.x, z: u.z, building: false });
  }
  for (const b of w.state.buildings.values()) {
    if (b.hp > 0) continue;
    w.removeBuilding(b);
    w.state.players[b.owner].stats.buildingsLost++;
    w.emit({ type: 'death', id: b.id, def: b.def, owner: b.owner, x: b.x, z: b.z, building: true });
  }
}
