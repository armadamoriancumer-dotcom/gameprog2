"use strict";

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const phaseLabel = document.getElementById("phaseLabel");
const phaseName = document.getElementById("phaseName");
const phaseTimer = document.getElementById("phaseTimer");
const stageHint = document.getElementById("stageHint");
const pauseButton = document.getElementById("pauseButton");
const skipButton = document.getElementById("skipButton");
const restartButton = document.getElementById("restartButton");
const panels = [
  document.getElementById("player1Panel"),
  document.getElementById("player2Panel")
];

const WORLD_W = 1280;
const WORLD_H = 720;
const GATHER_DURATION = 300;
const FORMATION_DURATION = 180;
const BUILD_TIME = 5;
const WORKER_COST = 10;
const SOLDIER_COST = 18;
const QUEEN_COST = 500;
const DEFENSE_COST = 80;
const MAX_DEFENSES = 4;
const WORKER_RATE = 0.75;
const SOLDIER_HP = 48;
const SOLDIER_DAMAGE = 8;
const SOLDIER_RANGE = 20;
const SOLDIER_SPEED = 58;
const QUEEN_HP = 240;
const QUEEN_DAMAGE = 18;
const QUEEN_RANGE = 34;
const QUEEN_SPEED = 38;
const AUTO_ATTACK_RANGE = 58;
const DEFENSE_HP = 150;
const DEFENSE_DAMAGE = 11;
const DEFENSE_RANGE = 165;
const HILL_MAX_HP = 520;
const ANCHOR_MIN_X = 145;
const ANCHOR_MAX_X = WORLD_W - 145;
const ANCHOR_MIN_Y = 125;
const ANCHOR_MAX_Y = WORLD_H - 125;

let state;
let lastTime = performance.now();
let uiAccumulator = 0;
let selectedCommander = 1;
let placementTool = "formation";
let selectedUnitIds = new Set();
let selectionDrag = null;
let suppressFormationClick = false;
const socket = typeof io === "function" ? io() : null;
const multiplayer = {
  enabled: false,
  connected: false,
  playerId: null,
  isHost: true,
  lastSnapshotAt: 0,
  connectedPlayers: []
};

function makePlayer(id, name, color, darkColor, side) {
  const anchorX = side === "left" ? 250 : WORLD_W - 250;
  return {
    id,
    name,
    color,
    darkColor,
    side,
    ready: false,
    food: 35,
    workers: 2,
    soldiers: 0,
    queen: false,
    defensesStock: 0,
    defenses: [],
    queues: {
      worker: [],
      soldier: [],
      queen: []
    },
    formation: "line",
    anchor: { x: anchorX, y: WORLD_H / 2 },
    anthillHP: HILL_MAX_HP,
    spent: 0
  };
}

function resetGame() {
  state = {
    phase: "lobby",
    phaseTime: 0,
    paused: false,
    winner: null,
    units: [],
    particles: [],
    players: [
      makePlayer(1, "Player 1", "#5f82c9", "#263c70", "left"),
      makePlayer(2, "Player 2", "#c75d4f", "#743126", "right")
    ]
  };
  selectedCommander = 1;
  placementTool = "formation";
  selectedUnitIds = new Set();
  selectionDrag = null;
  suppressFormationClick = false;
  updateUI(true);
}

function canControlPlayer(playerId) {
  return !multiplayer.enabled || multiplayer.playerId === playerId;
}

function canControlMatch() {
  return !multiplayer.enabled || multiplayer.isHost;
}

function issueCommand(command) {
  if (!multiplayer.enabled) {
    applyCommand(command);
    return;
  }

  if (command.playerId && !canControlPlayer(command.playerId)) return;

  if (multiplayer.isHost) {
    applyCommand(command);
    sendStateSnapshot(true);
  } else {
    socket.emit("command", command);
  }
}

function applyCommand(command) {
  const player = command.playerId ? playerById(command.playerId) : null;
  if (command.playerId && !player) return;

  if (command.type === "ready") setPlayerReady(player);
  if (command.type === "rename") setPlayerName(player, command.name);
  if (command.type === "build") enqueueAnt(player, command.antType);
  if (command.type === "buyDefense") buyDefense(player);
  if (command.type === "formation") applyFormationCommand(player, command.formation, command.unitIds || []);
  if (command.type === "placeDefense") placeDefense(player, command.x, command.y);
  if (command.type === "anchorFormation") moveFormationAnchor(player, command.x, command.y);
  if (command.type === "unitCommand") commandUnits(command.playerId, command.unitIds || [], command.x, command.y);
  if (command.type === "skip") skipPhase();
  if (command.type === "pause") {
    state.paused = !state.paused;
    updateUI(true);
  }
  if (command.type === "restart") resetGame();
}

function applyFormationCommand(player, formation, unitIds) {
  if (state.phase !== "formation") return;
  player.formation = formation;
  selectedCommander = player.id;
  placementTool = "formation";
  const selectedGroup = unitsByIds(player.id, unitIds);
  arrangePlayerFormation(player, selectedGroup.length ? selectedGroup : null);
  updateUI(true);
}

function moveFormationAnchor(player, x, y) {
  if (state.phase !== "formation") return;
  player.anchor.x = clamp(x, ANCHOR_MIN_X, ANCHOR_MAX_X);
  player.anchor.y = clamp(y, ANCHOR_MIN_Y, ANCHOR_MAX_Y);
  arrangePlayerFormation(player);
  burst(player.anchor.x, player.anchor.y, player.color, 18);
}

function unitsByIds(playerId, unitIds) {
  const ids = new Set(unitIds);
  return state.units.filter((unit) => unit.owner === playerId && ids.has(unit.id));
}

function sendStateSnapshot(force = false) {
  if (!multiplayer.enabled || !multiplayer.isHost || !socket) return;
  const now = performance.now();
  if (!force && now - multiplayer.lastSnapshotAt < 100) return;
  multiplayer.lastSnapshotAt = now;
  socket.emit("state", state);
}

function setPlayerReady(player) {
  if (state.phase !== "lobby") return;
  player.ready = !player.ready;
  burst(player.side === "left" ? 180 : WORLD_W - 180, WORLD_H / 2, player.color, 12);
  if (state.players.every((readyPlayer) => readyPlayer.ready)) {
    startGather();
    return;
  }
  updateUI(true);
}

function setPlayerName(player, name) {
  if (state.phase !== "lobby" || player.ready) return;
  const cleaned = String(name || "").trim().slice(0, 18);
  player.name = cleaned || `Player ${player.id}`;
  updateUI(true);
}

function startGather() {
  state.phase = "gather";
  state.phaseTime = GATHER_DURATION;
  state.players.forEach((player) => {
    player.ready = false;
  });
  updateUI(true);
}

function playerById(id) {
  return state.players[id - 1];
}

function enemyOf(ownerId) {
  return ownerId === 1 ? state.players[1] : state.players[0];
}

function formatTime(seconds) {
  const clamped = Math.max(0, Math.ceil(seconds));
  const m = String(Math.floor(clamped / 60)).padStart(2, "0");
  const s = String(clamped % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function money(value) {
  return Math.floor(value);
}

function queueTypes() {
  return ["worker", "soldier", "queen"];
}

function buildQueue(player, type) {
  return player.queues[type];
}

function hasQueued(player, type) {
  return buildQueue(player, type).length > 0;
}

function totalQueued(player) {
  return queueTypes().reduce((sum, type) => sum + buildQueue(player, type).length, 0);
}

function queueProgress(player, type) {
  const queue = buildQueue(player, type);
  return queue.length
    ? Math.round(((BUILD_TIME - queue[0].remaining) / BUILD_TIME) * 100)
    : 0;
}

function queueText(player, type) {
  const queue = buildQueue(player, type);
  return queue.length ? `${queue.length} queued` : "0 queued";
}

function clearBuildQueues(player) {
  queueTypes().forEach((type) => {
    buildQueue(player, type).length = 0;
  });
}

function enqueueAnt(player, type) {
  if (state.phase !== "gather") return;
  if (type === "queen" && (player.queen || hasQueued(player, "queen"))) return;
  const costs = {
    worker: WORKER_COST,
    soldier: SOLDIER_COST,
    queen: QUEEN_COST
  };
  const cost = costs[type];
  if (player.food < cost) return;

  player.food -= cost;
  player.spent += cost;
  buildQueue(player, type).push({ remaining: BUILD_TIME });
  burst(player.side === "left" ? 160 : WORLD_W - 160, 360, player.color, 8);
  updateUI(true);
}

function buyDefense(player) {
  if (state.phase !== "gather") return;
  if (player.defensesStock + player.defenses.length >= MAX_DEFENSES) return;
  if (player.food < DEFENSE_COST) return;
  player.food -= DEFENSE_COST;
  player.defensesStock += 1;
  burst(player.side === "left" ? 125 : WORLD_W - 125, WORLD_H / 2, player.color, 10);
  updateUI(true);
}

function setFormation(player, formation) {
  if (state.phase !== "formation") return;
  player.formation = formation;
  selectedCommander = player.id;
  placementTool = "formation";
  const selectedGroup = selectedUnitsForPlayer(player.id);
  arrangePlayerFormation(player, selectedGroup.length ? selectedGroup : null);
  updateUI(true);
}

function setPlacementTool(player, tool) {
  if (state.phase !== "formation") return;
  selectedCommander = player.id;
  placementTool = tool;
  updateUI(true);
}

function updateGather(dt) {
  state.phaseTime -= dt;
  state.players.forEach((player) => {
    player.food += player.workers * WORKER_RATE * dt;
    queueTypes().forEach((type) => {
      const queue = buildQueue(player, type);
      if (!queue.length) return;
      const current = queue[0];
      current.remaining -= dt;
      if (current.remaining <= 0) {
        if (type === "worker") player.workers += 1;
        if (type === "soldier") player.soldiers += 1;
        if (type === "queen") player.queen = true;
        queue.shift();
        const x = player.side === "left" ? 225 : WORLD_W - 225;
        const y = 220 + Math.random() * 280;
        burst(x, y, player.color, 15);
      }
    });
  });

  if (state.phaseTime <= 0) startFormation();
}

function startFormation() {
  state.phase = "formation";
  state.phaseTime = FORMATION_DURATION;
  state.units = [];
  state.players.forEach((player) => {
    clearBuildQueues(player);
    player.anchor = {
      x: player.side === "left" ? 275 : WORLD_W - 275,
      y: WORLD_H / 2
    };
    addPlayerArmyUnits(player);
  });
  selectedCommander = 1;
  placementTool = "formation";
  selectedUnitIds = new Set();
  selectionDrag = null;
  updateUI(true);
}

function updateFormation(dt) {
  state.phaseTime -= dt;
  updateCommandedUnits(dt, false);
  pruneSelectedUnits();
  if (state.phaseTime <= 0) startBattle();
}

function startBattle() {
  state.phase = "battle";
  state.phaseTime = 0;
  placementTool = "formation";
  selectionDrag = null;
  state.players.forEach((player) => {
    player.anthillHP = HILL_MAX_HP;
    placeStoredDefenses(player);
  });
  updateUI(true);
}

function addPlayerArmyUnits(player) {
  const slots = getFormationSlots(player, player.soldiers);
  slots.forEach((slot, index) => {
    state.units.push({
      id: `${player.id}-${index}`,
      owner: player.id,
      x: slot.x,
      y: slot.y,
      vx: 0,
      vy: 0,
      hp: SOLDIER_HP,
      maxHp: SOLDIER_HP,
      damage: SOLDIER_DAMAGE,
      range: SOLDIER_RANGE,
      speed: SOLDIER_SPEED + Math.random() * 8,
      cooldown: Math.random() * 0.45,
      radius: 8
    });
  });
  if (player.queen) {
    const direction = player.side === "left" ? -1 : 1;
    state.units.push({
      id: `${player.id}-queen`,
      owner: player.id,
      type: "queen",
      x: clamp(player.anchor.x + direction * 48, 95, WORLD_W - 95),
      y: player.anchor.y,
      vx: 0,
      vy: 0,
      hp: QUEEN_HP,
      maxHp: QUEEN_HP,
      damage: QUEEN_DAMAGE,
      range: QUEEN_RANGE,
      speed: QUEEN_SPEED,
      cooldown: 0.2,
      radius: 14
    });
  }
}

function arrangePlayerFormation(player, units = null) {
  const group = units || state.units.filter((unit) => unit.owner === player.id);
  if (!group.length) return;
  const center = units ? groupCenter(group) : player.anchor;
  const slots = getFormationSlotsAt(player, group.length, center);

  group.forEach((unit, index) => {
    const slot = slots[index];
    unit.x = slot.x;
    unit.y = slot.y;
    unit.vx = 0;
    unit.vy = 0;
    delete unit.moveCommand;
    delete unit.attackCommand;
  });
}

function placeDefense(player, x, y) {
  if (state.phase !== "formation" || player.defensesStock <= 0) return;
  const direction = player.side === "left" ? 1 : -1;
  const minX = player.side === "left" ? 95 : WORLD_W / 2 + 35;
  const maxX = player.side === "left" ? WORLD_W / 2 - 35 : WORLD_W - 95;
  player.defenses.push({
    id: `${player.id}-defense-${player.defenses.length}`,
    owner: player.id,
    x: clamp(x, minX, maxX),
    y: clamp(y, 100, WORLD_H - 100),
    hp: DEFENSE_HP,
    maxHp: DEFENSE_HP,
    damage: DEFENSE_DAMAGE,
    range: DEFENSE_RANGE,
    cooldown: 0,
    facing: direction
  });
  player.defensesStock -= 1;
  burst(x, y, player.color, 18);
  if (player.defensesStock <= 0) placementTool = "formation";
  updateUI(true);
}

function placeStoredDefenses(player) {
  while (player.defensesStock > 0) {
    const index = player.defenses.length;
    const hill = hillPosition(player);
    const direction = player.side === "left" ? 1 : -1;
    const offsetY = (index % 2 === 0 ? -1 : 1) * (72 + Math.floor(index / 2) * 48);
    player.defenses.push({
      id: `${player.id}-defense-${index}`,
      owner: player.id,
      x: hill.x + direction * (105 + index * 12),
      y: clamp(hill.y + offsetY, 110, WORLD_H - 110),
      hp: DEFENSE_HP,
      maxHp: DEFENSE_HP,
      damage: DEFENSE_DAMAGE,
      range: DEFENSE_RANGE,
      cooldown: 0.25,
      facing: direction
    });
    player.defensesStock -= 1;
  }
}

function updateBattle(dt) {
  if (state.winner) return;

  updateDefenses(dt);
  updateCommandedUnits(dt, true);

  state.units = state.units.filter((unit) => unit.hp > 0);
  pruneSelectedUnits();
  state.players.forEach((player) => {
    player.defenses = player.defenses.filter((defense) => defense.hp > 0);
  });

  const p1 = state.players[0];
  const p2 = state.players[1];
  if (p1.anthillHP <= 0 && p2.anthillHP <= 0) {
    state.winner = p1.anthillHP > p2.anthillHP ? p1 : p2;
  } else if (p1.anthillHP <= 0) {
    state.winner = p2;
  } else if (p2.anthillHP <= 0) {
    state.winner = p1;
  }

  if (!state.winner) {
    const p1Alive = state.units.some((unit) => unit.owner === 1);
    const p2Alive = state.units.some((unit) => unit.owner === 2);
    if (!p1Alive && !p2Alive) {
      state.winner = p1.anthillHP >= p2.anthillHP ? p1 : p2;
    }
  }

  if (state.winner) state.phase = "result";
}

function updateCommandedUnits(dt, canAttack) {
  state.units.forEach((unit) => {
    if (unit.hp <= 0) return;
    unit.cooldown = Math.max(0, unit.cooldown - dt);

    const attackTarget = canAttack ? resolveAttackTarget(unit.attackCommand) : null;
    if (unit.attackCommand && !attackTarget) delete unit.attackCommand;

    if (attackTarget) {
      updateAttackCommand(unit, attackTarget, dt);
      return;
    }

    const closeTarget = canAttack ? nearestAutoAttackTarget(unit) : null;
    if (closeTarget) {
      updateAttackCommand(unit, closeTarget, dt);
      return;
    }

    if (unit.moveCommand) {
      updateMoveCommand(unit, unit.moveCommand, dt);
      return;
    }

    unit.vx *= 0.72;
    unit.vy *= 0.72;
  });
}

function nearestAutoAttackTarget(unit) {
  let best = null;
  let bestDistance = Infinity;
  const searchRange = Math.max(AUTO_ATTACK_RANGE, unit.range + 18);

  for (const other of state.units) {
    if (other.owner === unit.owner || other.hp <= 0) continue;
    const distance = Math.hypot(other.x - unit.x, other.y - unit.y);
    if (distance < bestDistance && distance <= searchRange) {
      best = { kind: "unit", ref: other, x: other.x, y: other.y };
      bestDistance = distance;
    }
  }

  return best;
}

function updateMoveCommand(unit, target, dt) {
  const dx = target.x - unit.x;
  const dy = target.y - unit.y;
  const dist = Math.hypot(dx, dy) || 1;
  if (dist <= 13) {
    delete unit.moveCommand;
    unit.vx *= 0.25;
    unit.vy *= 0.25;
    return;
  }

  moveUnitToward(unit, dx, dy, dist, dt);
}

function updateAttackCommand(unit, target, dt) {
  const dx = target.x - unit.x;
  const dy = target.y - unit.y;
  const dist = Math.hypot(dx, dy) || 1;
  const attackRange = target.kind === "hill" ? 46 : unit.range;

  if (dist <= attackRange) {
    unit.vx *= 0.5;
    unit.vy *= 0.5;
    if (unit.cooldown <= 0) {
      unit.cooldown = 0.78;
      damageAttackTarget(unit, target);
    }
    return;
  }

  moveUnitToward(unit, dx, dy, dist, dt);
}

function moveUnitToward(unit, dx, dy, dist, dt) {
  const steer = separationFor(unit);
  const nx = dx / dist;
  const ny = dy / dist;
  unit.vx = nx * unit.speed + steer.x;
  unit.vy = ny * unit.speed + steer.y;
  unit.x += unit.vx * dt;
  unit.y += unit.vy * dt;
  const bounds = commandBounds(unit.owner);
  unit.x = clamp(unit.x, bounds.minX, bounds.maxX);
  unit.y = clamp(unit.y, 70, WORLD_H - 70);
}

function damageAttackTarget(unit, target) {
  const attacker = playerById(unit.owner);
  if (target.kind === "unit") {
    target.ref.hp -= unit.damage;
    burst(target.ref.x, target.ref.y, attacker.color, 3);
  } else if (target.kind === "defense") {
    target.ref.hp -= unit.damage;
    burst(target.ref.x, target.ref.y, attacker.color, 4);
  } else if (target.kind === "hill") {
    target.player.anthillHP -= unit.damage;
    burst(target.x, target.y, attacker.color, 5);
  }
}

function updateDefenses(dt) {
  state.players.forEach((player) => {
    player.defenses.forEach((defense) => {
      defense.cooldown = Math.max(0, defense.cooldown - dt);
      const target = nearestEnemyForDefense(defense);
      if (!target || defense.cooldown > 0) return;
      defense.cooldown = 0.95;
      target.hp -= defense.damage;
      burst(target.x, target.y, player.color, 4);
    });
  });
}

function nearestEnemyForDefense(defense) {
  let best = null;
  let bestDistance = Infinity;
  for (const unit of state.units) {
    if (unit.owner === defense.owner || unit.hp <= 0) continue;
    const distance = Math.hypot(unit.x - defense.x, unit.y - defense.y);
    if (distance < bestDistance && distance <= defense.range) {
      best = unit;
      bestDistance = distance;
    }
  }
  return best;
}

function nearestEnemyUnit(unit, searchRange = 170) {
  let best = null;
  let bestDistance = Infinity;
  for (const other of state.units) {
    if (other.owner === unit.owner || other.hp <= 0) continue;
    const distance = Math.hypot(other.x - unit.x, other.y - unit.y);
    if (distance < bestDistance && distance < searchRange) {
      best = other;
      bestDistance = distance;
    }
  }
  return best;
}

function nearestEnemyDefense(unit) {
  let best = null;
  let bestDistance = Infinity;
  const enemy = enemyOf(unit.owner);
  for (const defense of enemy.defenses) {
    if (defense.hp <= 0) continue;
    const distance = Math.hypot(defense.x - unit.x, defense.y - unit.y);
    if (distance < bestDistance && distance < 145) {
      best = defense;
      bestDistance = distance;
    }
  }
  return best;
}

function separationFor(unit) {
  let x = 0;
  let y = 0;
  for (const other of state.units) {
    if (other === unit || other.owner !== unit.owner) continue;
    const dx = unit.x - other.x;
    const dy = unit.y - other.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0 && dist < 22) {
      const force = (22 - dist) * 2.2;
      x += (dx / dist) * force;
      y += (dy / dist) * force;
    }
  }
  return { x, y };
}

function hillPosition(player) {
  return {
    x: player.side === "left" ? 72 : WORLD_W - 72,
    y: WORLD_H / 2
  };
}

function getFormationSlots(player, count) {
  return getFormationSlotsAt(player, count, player.anchor);
}

function getFormationSlotsAt(player, count, anchor) {
  const slots = [];
  const direction = player.side === "left" ? 1 : -1;
  const spacing = 22;
  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / 8);
    const col = i % 8;
    let x = anchor.x;
    let y = anchor.y;

    if (player.formation === "line") {
      x += direction * row * spacing;
      y += (col - 3.5) * spacing;
    } else if (player.formation === "wedge") {
      const wing = col - 3.5;
      x += direction * (Math.abs(wing) * 13 + row * spacing);
      y += wing * spacing + (row % 2) * 7;
    } else if (player.formation === "flank") {
      const sideBand = col < 4 ? -1 : 1;
      x += direction * row * spacing;
      y += sideBand * (62 + (col % 4) * 16);
    } else {
      x += direction * (row * 15 + col * 2);
      y += (i - (count - 1) / 2) * 13;
    }

    slots.push({
      x: clamp(x, 90, WORLD_W - 90),
      y: clamp(y, 88, WORLD_H - 88)
    });
  }
  return slots;
}

function selectedUnitsForPlayer(playerId) {
  return state.units.filter((unit) => unit.owner === playerId && selectedUnitIds.has(unit.id));
}

function groupCenter(units) {
  const total = units.reduce((sum, unit) => {
    sum.x += unit.x;
    sum.y += unit.y;
    return sum;
  }, { x: 0, y: 0 });
  return {
    x: total.x / units.length,
    y: total.y / units.length
  };
}

function updateParticles(dt) {
  for (const particle of state.particles) {
    particle.life -= dt;
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vy += 24 * dt;
  }
  state.particles = state.particles.filter((particle) => particle.life > 0);
}

function burst(x, y, color, count) {
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 20 + Math.random() * 60;
    state.particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.35 + Math.random() * 0.4,
      maxLife: 0.75,
      color
    });
  }
}

function tick(now) {
  const rawDt = (now - lastTime) / 1000;
  const dt = Math.min(rawDt, 0.08);
  lastTime = now;

  const shouldSimulate = !multiplayer.enabled || multiplayer.isHost;
  if (shouldSimulate && !state.paused) {
    if (state.phase === "gather") updateGather(dt);
    if (state.phase === "formation") updateFormation(dt);
    if (state.phase === "battle") updateBattle(dt);
    updateParticles(dt);
  }
  if (shouldSimulate) sendStateSnapshot(false);

  uiAccumulator += dt;
  if (uiAccumulator > 0.2) {
    updateUI(false);
    uiAccumulator = 0;
  }

  render();
  requestAnimationFrame(tick);
}

function updateUI(force) {
  const phaseCopy = {
    lobby: {
      name: "Lobby",
      label: "Both players must click Ready before the colony phase starts.",
      hint: "Ready phase: Player 1 and Player 2 click Ready. The 5-minute gathering timer starts only after both are ready."
    },
    gather: {
      name: "Gather",
      label: "Build workers, soldiers, one queen, and defenses for the coming attack.",
      hint: "Gathering phase: workers generate food. Ants hatch in 5 seconds. A queen costs 500 food, and each defense costs 80 food."
    },
    formation: {
      name: "Formation",
      label: "You have 3 minutes to place formations and defenses before the attack.",
      hint: "Preparation phase: choose a commander, click or drag-select soldiers and queens, then move them into groups before battle."
    },
    battle: {
      name: "Battle",
      label: "Command your ants manually. They move and attack only when ordered.",
      hint: "Battle phase: select units, click ground to move, or click an enemy ant, defense, or anthill to attack it."
    },
    result: {
      name: "Result",
      label: state.winner ? `${state.winner.name} destroyed the rival anthill.` : "Battle finished.",
      hint: "Restart to try another build order."
    }
  }[state.phase];

  phaseName.textContent = phaseCopy.name;
  phaseLabel.textContent = `${phaseCopy.label}${multiplayerStatusText()}`;
  stageHint.textContent = phaseCopy.hint;
  phaseTimer.textContent = state.phase === "lobby" || state.phase === "battle" || state.phase === "result"
    ? "--:--"
    : formatTime(state.phaseTime);
  pauseButton.textContent = state.paused ? "Resume" : "Pause";
  pauseButton.disabled = !canControlMatch();
  restartButton.disabled = !canControlMatch();
  skipButton.disabled = !canControlMatch() || state.phase === "lobby" || state.phase === "battle" || state.phase === "result";

  if (force) {
    panels.forEach((panel, index) => {
      panel.innerHTML = playerPanelMarkup(state.players[index]);
    });
  } else {
    panels.forEach((panel, index) => {
      refreshPlayerPanel(panel, state.players[index]);
    });
  }
}

function multiplayerStatusText() {
  if (!multiplayer.enabled) return "";
  if (!multiplayer.connected) return " Multiplayer connecting...";
  if (multiplayer.playerId === 0) return " Spectator mode.";
  return ` You are Player ${multiplayer.playerId}.`;
}

function refreshPlayerPanel(panel, player) {
  const alive = state.units.filter((unit) => unit.owner === player.id).length;
  const controlsLocked = multiplayer.enabled && multiplayer.playerId !== player.id;
  const values = {
    ready: player.ready ? "Ready" : "Not ready",
    food: money(player.food),
    hp: Math.max(0, Math.ceil(player.anthillHP)),
    workers: player.workers,
    soldiers: state.phase === "battle" || state.phase === "result" ? alive : player.soldiers,
    queen: player.queen ? "Ready" : hasQueued(player, "queen") ? "Queued" : "No",
    defenses: `${player.defenses.length}/${player.defenses.length + player.defensesStock}`,
    "worker-queue": queueText(player, "worker"),
    "soldier-queue": queueText(player, "soldier"),
    "queen-queue": queueText(player, "queen")
  };

  Object.entries(values).forEach(([key, value]) => {
    const node = panel.querySelector(`[data-live='${key}']`);
    if (node) node.textContent = value;
  });

  queueTypes().forEach((type) => {
    const queueFill = panel.querySelector(`[data-live='${type}-progress']`);
    if (queueFill) queueFill.style.width = `${queueProgress(player, type)}%`;
  });

  const workerButton = panel.querySelector("[data-action='worker']");
  const soldierButton = panel.querySelector("[data-action='soldier']");
  const queenButton = panel.querySelector("[data-action='queen']");
  const defenseButton = panel.querySelector("[data-action='buy-defense']");
  const placeDefenseButton = panel.querySelector("[data-action='place-defense']");
  const readyButton = panel.querySelector("[data-action='ready']");
  if (readyButton) {
    readyButton.textContent = player.ready ? "Ready" : "Click Ready";
    readyButton.classList.toggle("selected-button", player.ready);
    readyButton.disabled = state.phase !== "lobby" || controlsLocked;
  }
  if (workerButton) workerButton.disabled = controlsLocked || state.phase !== "gather" || player.food < WORKER_COST;
  if (soldierButton) soldierButton.disabled = controlsLocked || state.phase !== "gather" || player.food < SOLDIER_COST;
  if (queenButton) {
    queenButton.disabled = controlsLocked
      || state.phase !== "gather"
      || player.food < QUEEN_COST
      || player.queen
      || hasQueued(player, "queen");
  }
  if (defenseButton) {
    defenseButton.disabled = controlsLocked
      || state.phase !== "gather"
      || player.food < DEFENSE_COST
      || player.defensesStock + player.defenses.length >= MAX_DEFENSES;
  }
  if (placeDefenseButton) placeDefenseButton.disabled = controlsLocked || state.phase !== "formation" || player.defensesStock <= 0;
}

function playerPanelMarkup(player) {
  const canBuildWorker = state.phase === "gather" && player.food >= WORKER_COST;
  const canBuildSoldier = state.phase === "gather" && player.food >= SOLDIER_COST;
  const canBuildQueen = state.phase === "gather"
    && player.food >= QUEEN_COST
    && !player.queen
    && !hasQueued(player, "queen");
  const canBuyDefense = state.phase === "gather"
    && player.food >= DEFENSE_COST
    && player.defensesStock + player.defenses.length < MAX_DEFENSES;
  const alive = state.units.filter((unit) => unit.owner === player.id).length;
  const commandEnabled = state.phase === "formation" || state.phase === "battle";
  const isSelected = selectedCommander === player.id && commandEnabled;
  const isPlacingDefense = isSelected && placementTool === "defense";
  const formationDisabled = state.phase !== "formation";
  const isLobby = state.phase === "lobby";
  const controlsLocked = multiplayer.enabled && multiplayer.playerId !== player.id;
  const nameSection = isLobby && !controlsLocked ? `
    <label class="name-field">
      <span>Colony Name</span>
      <input type="text" data-action="name" data-player="${player.id}" value="${escapeHtml(player.name)}" maxlength="18" ${player.ready ? "disabled" : ""}>
    </label>
  ` : "";
  const readySection = isLobby && !controlsLocked ? `
    <div class="button-grid">
      <button type="button" data-action="ready" data-player="${player.id}" class="${player.ready ? "selected-button" : ""}">${player.ready ? "Ready" : "Click Ready"}</button>
    </div>
    <p class="section-label" data-live="ready">${player.ready ? "Ready" : "Not ready"}</p>
  ` : "";
  const queueSection = state.phase === "gather" && !controlsLocked
    ? queueControlsMarkup(player, {
      canBuildWorker,
      canBuildSoldier,
      canBuildQueen,
      canBuyDefense,
      controlsLocked
    })
    : "";
  const commandSection = state.phase === "formation" && !controlsLocked
    ? formationControlsMarkup(player, {
      isSelected,
      isPlacingDefense,
      formationDisabled,
      controlsLocked
    })
    : state.phase === "battle" && !controlsLocked
      ? battleControlsMarkup(player, isSelected, controlsLocked)
      : "";

  return `
    <h2><span>${player.name}</span><span class="player-chip" style="background:${player.color}"></span></h2>
    ${nameSection}
    ${readySection}
    <div class="stat-grid">
      <div class="stat"><span>Food</span><strong data-live="food">${money(player.food)}</strong></div>
      <div class="stat"><span>Anthill HP</span><strong data-live="hp">${Math.max(0, Math.ceil(player.anthillHP))}</strong></div>
      <div class="stat"><span>Workers</span><strong data-live="workers">${player.workers}</strong></div>
      <div class="stat"><span>Soldiers</span><strong data-live="soldiers">${state.phase === "battle" || state.phase === "result" ? alive : player.soldiers}</strong></div>
      <div class="stat"><span>Queen</span><strong data-live="queen">${player.queen ? "Ready" : hasQueued(player, "queen") ? "Queued" : "No"}</strong></div>
      <div class="stat"><span>Defenses</span><strong data-live="defenses">${player.defenses.length}/${player.defenses.length + player.defensesStock}</strong></div>
    </div>
    ${queueSection}
    ${commandSection}
  `;
}

function formationButton(player, key, label, disabled) {
  const selected = player.formation === key && state.phase === "formation";
  return `<button type="button" data-action="formation" data-formation="${key}" data-player="${player.id}" class="${selected ? "selected-button" : ""}" ${disabled ? "disabled" : ""}>${label}</button>`;
}

function queueControlsMarkup(player, options) {
  return `
    <div class="section-label">Colony Queue</div>
    <div class="button-grid">
      <button type="button" data-action="worker" data-player="${player.id}" ${options.canBuildWorker && !options.controlsLocked ? "" : "disabled"}>Worker - ${WORKER_COST} food</button>
      <button type="button" data-action="soldier" data-player="${player.id}" ${options.canBuildSoldier && !options.controlsLocked ? "" : "disabled"}>Soldier - ${SOLDIER_COST} food</button>
      <button type="button" data-action="queen" data-player="${player.id}" ${options.canBuildQueen && !options.controlsLocked ? "" : "disabled"}>Queen - ${QUEEN_COST} food</button>
      <button type="button" data-action="buy-defense" data-player="${player.id}" ${options.canBuyDefense && !options.controlsLocked ? "" : "disabled"}>Defense - ${DEFENSE_COST} food</button>
    </div>
    ${queueMarkup(player, "worker", "Worker Queue")}
    ${queueMarkup(player, "soldier", "Soldier Queue")}
    ${queueMarkup(player, "queen", "Queen Queue")}
  `;
}

function formationControlsMarkup(player, options) {
  return `
    <div class="section-label">Formation</div>
    <div class="button-grid">
      <button type="button" data-action="select" data-player="${player.id}" class="${options.isSelected ? "selected-button" : ""}" ${options.controlsLocked ? "disabled" : ""}>Command ${player.name}</button>
      <button type="button" data-action="place-defense" data-player="${player.id}" class="${options.isPlacingDefense ? "selected-button" : ""}" ${options.controlsLocked || options.formationDisabled || player.defensesStock <= 0 ? "disabled" : ""}>Place Defense</button>
      ${formationButton(player, "line", "Line", options.formationDisabled || options.controlsLocked)}
      ${formationButton(player, "wedge", "Wedge", options.formationDisabled || options.controlsLocked)}
      ${formationButton(player, "flank", "Flank", options.formationDisabled || options.controlsLocked)}
      ${formationButton(player, "column", "Column", options.formationDisabled || options.controlsLocked)}
    </div>
  `;
}

function battleControlsMarkup(player, isSelected, controlsLocked) {
  return `
    <div class="section-label">Command</div>
    <div class="button-grid">
      <button type="button" data-action="select" data-player="${player.id}" class="${isSelected ? "selected-button" : ""}" ${controlsLocked ? "disabled" : ""}>Command ${player.name}</button>
    </div>
  `;
}

function queueMarkup(player, type, label) {
  return `
    <p class="section-label">${label}: <span data-live="${type}-queue">${queueText(player, type)}</span></p>
    <div class="queue" aria-label="${label} progress"><div class="queue-fill" data-live="${type}-progress" style="width:${queueProgress(player, type)}%"></div></div>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

panels.forEach((panel) => {
  panel.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const player = playerById(Number(button.dataset.player));
    if (!canControlPlayer(player.id)) return;
    if (button.dataset.action === "ready") issueCommand({ type: "ready", playerId: player.id });
    if (button.dataset.action === "worker") issueCommand({ type: "build", playerId: player.id, antType: "worker" });
    if (button.dataset.action === "soldier") issueCommand({ type: "build", playerId: player.id, antType: "soldier" });
    if (button.dataset.action === "queen") issueCommand({ type: "build", playerId: player.id, antType: "queen" });
    if (button.dataset.action === "buy-defense") issueCommand({ type: "buyDefense", playerId: player.id });
    if (button.dataset.action === "select") {
      selectedCommander = player.id;
      placementTool = "formation";
      selectedUnitIds = new Set();
      updateUI(true);
    }
    if (button.dataset.action === "place-defense") {
      setPlacementTool(player, "defense");
    }
    if (button.dataset.action === "formation") {
      issueCommand({
        type: "formation",
        playerId: player.id,
        formation: button.dataset.formation,
        unitIds: [...selectedUnitIds]
      });
    }
  });

  panel.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-action='name']");
    if (!input) return;
    const player = playerById(Number(input.dataset.player));
    if (!canControlPlayer(player.id)) return;
    issueCommand({ type: "rename", playerId: player.id, name: input.value });
  });
});

canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
});

canvas.addEventListener("mousedown", (event) => {
  if (!isCommandPhase() || state.winner) return;
  if (state.phase === "formation" && placementTool === "defense") return;
  if (event.button !== 0 && event.button !== 2) return;
  const point = canvasPoint(event);

  if (event.button === 2) {
    commandSelectedUnits(point.x, point.y);
    suppressFormationClick = state.phase === "formation";
    return;
  }

  selectionDrag = {
    start: point,
    current: point,
    moved: false
  };
});

canvas.addEventListener("mousemove", (event) => {
  if (!selectionDrag || !isCommandPhase()) return;
  const point = canvasPoint(event);
  selectionDrag.current = point;
  selectionDrag.moved = selectionDrag.moved
    || Math.hypot(point.x - selectionDrag.start.x, point.y - selectionDrag.start.y) > 8;
});

canvas.addEventListener("mouseup", (event) => {
  if (!isCommandPhase() || !selectionDrag || event.button !== 0) return;
  const point = canvasPoint(event);
  selectionDrag.current = point;

  if (selectionDrag.moved) {
    selectUnitsInBox(selectionDrag.start, selectionDrag.current);
    suppressFormationClick = state.phase === "formation";
  } else {
    const unit = unitAtPoint(point.x, point.y);
    if (unit) {
      selectedUnitIds = new Set([unit.id]);
      suppressFormationClick = state.phase === "formation";
    } else if (selectedUnitIds.size > 0) {
      commandSelectedUnits(point.x, point.y);
      suppressFormationClick = state.phase === "formation";
    } else {
      selectedUnitIds = new Set();
    }
  }

  selectionDrag = null;
});

canvas.addEventListener("click", (event) => {
  if (state.phase !== "formation") return;
  if (suppressFormationClick) {
    suppressFormationClick = false;
    return;
  }
  const point = canvasPoint(event);
  const player = playerById(selectedCommander);
  if (!canControlPlayer(player.id)) return;
  const isLeftHalf = point.x < WORLD_W / 2;
  if ((player.side === "left" && !isLeftHalf) || (player.side === "right" && isLeftHalf)) return;
  if (placementTool === "defense") {
    issueCommand({ type: "placeDefense", playerId: player.id, x: point.x, y: point.y });
    return;
  }
  issueCommand({ type: "anchorFormation", playerId: player.id, x: point.x, y: point.y });
});

pauseButton.addEventListener("click", () => {
  if (!canControlMatch()) return;
  issueCommand({ type: "pause" });
});

skipButton.addEventListener("click", () => {
  if (!canControlMatch()) return;
  issueCommand({ type: "skip" });
});
restartButton.addEventListener("click", () => {
  if (!canControlMatch()) return;
  issueCommand({ type: "restart" });
});

window.addEventListener("keydown", (event) => {
  if (event.code === "Space") {
    event.preventDefault();
    if (canControlMatch()) issueCommand({ type: "pause" });
  }
  if (event.key.toLowerCase() === "n" && canControlMatch()) issueCommand({ type: "skip" });
});

function skipPhase() {
  if (state.phase === "lobby") return;
  if (state.phase === "gather") startFormation();
  else if (state.phase === "formation") startBattle();
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * WORLD_W,
    y: ((event.clientY - rect.top) / rect.height) * WORLD_H
  };
}

function isCommandPhase() {
  return state.phase === "formation" || state.phase === "battle";
}

function unitAtPoint(x, y) {
  for (let i = state.units.length - 1; i >= 0; i -= 1) {
    const unit = state.units[i];
    if (unit.owner !== selectedCommander || unit.hp <= 0) continue;
    const hitRadius = unit.type === "queen" ? 24 : 16;
    if (Math.hypot(unit.x - x, unit.y - y) <= hitRadius) return unit;
  }
  return null;
}

function selectUnitsInBox(start, end) {
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  const selected = state.units
    .filter((unit) => unit.owner === selectedCommander
      && unit.hp > 0
      && unit.x >= minX
      && unit.x <= maxX
      && unit.y >= minY
      && unit.y <= maxY)
    .map((unit) => unit.id);
  selectedUnitIds = new Set(selected);
}

function commandSelectedUnits(x, y) {
  const unitIds = [...selectedUnitIds];
  if (!unitIds.length || !canControlPlayer(selectedCommander)) return;
  issueCommand({
    type: "unitCommand",
    playerId: selectedCommander,
    unitIds,
    x,
    y
  });
}

function commandUnits(playerId, unitIds, x, y) {
  const units = state.units.filter((unit) => unitIds.includes(unit.id) && unit.owner === playerId);
  if (!units.length) return;
  const previousCommander = selectedCommander;
  selectedCommander = playerId;
  const attackTarget = state.phase === "battle" ? commandTargetAtPoint(x, y) : null;
  selectedCommander = previousCommander;

  if (attackTarget) {
    units.forEach((unit) => {
      unit.attackCommand = attackTarget;
      delete unit.moveCommand;
    });
    burst(x, y, playerById(playerId).color, 14);
    return;
  }

  const columns = Math.ceil(Math.sqrt(units.length));
  const spacing = 24;
  const rows = Math.ceil(units.length / columns);

  units.forEach((unit, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const bounds = commandBounds(unit.owner);
    unit.moveCommand = {
      x: clamp(x + (col - (columns - 1) / 2) * spacing, bounds.minX, bounds.maxX),
      y: clamp(y + (row - (rows - 1) / 2) * spacing, 80, WORLD_H - 80)
    };
    delete unit.attackCommand;
  });
  burst(x, y, playerById(playerId).color, 10);
}

function commandBounds(owner) {
  if (state.phase !== "formation") return { minX: 65, maxX: WORLD_W - 65 };
  return owner === 1
    ? { minX: 90, maxX: WORLD_W / 2 - 38 }
    : { minX: WORLD_W / 2 + 38, maxX: WORLD_W - 90 };
}

function commandTargetAtPoint(x, y) {
  const unit = enemyUnitAtPoint(x, y);
  if (unit) return { kind: "unit", id: unit.id };

  const defense = enemyDefenseAtPoint(x, y);
  if (defense) return { kind: "defense", owner: defense.owner, id: defense.id };

  const hillPlayer = enemyHillAtPoint(x, y);
  if (hillPlayer) return { kind: "hill", owner: hillPlayer.id };

  return null;
}

function enemyUnitAtPoint(x, y) {
  for (let i = state.units.length - 1; i >= 0; i -= 1) {
    const unit = state.units[i];
    if (unit.owner === selectedCommander || unit.hp <= 0) continue;
    const hitRadius = unit.type === "queen" ? 26 : 17;
    if (Math.hypot(unit.x - x, unit.y - y) <= hitRadius) return unit;
  }
  return null;
}

function enemyDefenseAtPoint(x, y) {
  for (const player of state.players) {
    if (player.id === selectedCommander) continue;
    for (const defense of player.defenses) {
      if (defense.hp > 0 && Math.hypot(defense.x - x, defense.y - y) <= 28) return defense;
    }
  }
  return null;
}

function enemyHillAtPoint(x, y) {
  const enemy = enemyOf(selectedCommander);
  const hill = hillPosition(enemy);
  return Math.hypot(hill.x - x, hill.y - y) <= 78 ? enemy : null;
}

function resolveAttackTarget(command) {
  if (!command) return null;
  if (command.kind === "unit") {
    const ref = state.units.find((unit) => unit.id === command.id && unit.hp > 0);
    return ref ? { kind: "unit", ref, x: ref.x, y: ref.y } : null;
  }
  if (command.kind === "defense") {
    const player = playerById(command.owner);
    const ref = player.defenses.find((defense) => defense.id === command.id && defense.hp > 0);
    return ref ? { kind: "defense", ref, x: ref.x, y: ref.y } : null;
  }
  if (command.kind === "hill") {
    const player = playerById(command.owner);
    if (!player || player.anthillHP <= 0) return null;
    const hill = hillPosition(player);
    return { kind: "hill", player, x: hill.x, y: hill.y };
  }
  return null;
}

function pruneSelectedUnits() {
  const aliveIds = new Set(state.units.map((unit) => unit.id));
  selectedUnitIds = new Set([...selectedUnitIds].filter((id) => aliveIds.has(id)));
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(canvas.width / WORLD_W, canvas.height / WORLD_H);

  if (state.phase === "lobby" || state.phase === "gather") drawColony();
  else drawBattlefield();

  if (state.phase === "formation") drawFormationPreview();
  if (state.phase === "formation" || state.phase === "battle" || state.phase === "result") drawBattle();
  if (isCommandPhase()) drawSelectionDrag();
  drawParticles();
  if (state.paused) drawOverlay("Paused");
  if (state.phase === "result" && state.winner) drawOverlay(`${state.winner.name} wins`);

  ctx.restore();
}

function drawColony() {
  const gradient = ctx.createLinearGradient(0, 0, 0, WORLD_H);
  gradient.addColorStop(0, "#39291d");
  gradient.addColorStop(0.48, "#5b3c26");
  gradient.addColorStop(1, "#231914");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  drawSoilTexture();
  drawTunnel(70, 360, 370, 125);
  drawTunnel(WORLD_W - 70, 360, 370, 125);
  drawTunnel(WORLD_W / 2, 360, 320, 92);
  drawTunnel(WORLD_W / 2, 185, 230, 70);
  drawTunnel(WORLD_W / 2, 535, 230, 70);

  state.players.forEach((player) => {
    const baseX = player.side === "left" ? 180 : WORLD_W - 180;
    const direction = player.side === "left" ? 1 : -1;
    const sourceX = baseX + direction * 170;
    const storageX = baseX - direction * 78;
    drawChamber(baseX, 360, 150, player.color);
    drawForagingLane(baseX, sourceX, storageX, player);
    drawFoodPile(sourceX, 240, 22, 1);
    drawStoredFood(storageX, 435, player.food);
    drawGatherAnts(player, baseX, sourceX, storageX);
    drawSoldierNursery(player, baseX);
  });

  drawCenterDivider();
}

function drawBattlefield() {
  const gradient = ctx.createLinearGradient(0, 0, WORLD_W, WORLD_H);
  gradient.addColorStop(0, "#355f3a");
  gradient.addColorStop(0.45, "#477844");
  gradient.addColorStop(1, "#7a8a50");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  ctx.globalAlpha = 0.28;
  for (let i = 0; i < 95; i += 1) {
    const x = (i * 137) % WORLD_W;
    const y = (i * 89) % WORLD_H;
    ctx.strokeStyle = i % 3 === 0 ? "#b7c77c" : "#224d31";
    ctx.lineWidth = 1 + (i % 4);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 16 + (i % 11), y - 18);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  drawAnthill(state.players[0]);
  drawAnthill(state.players[1]);

  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.moveTo(WORLD_W / 2, 70);
  ctx.lineTo(WORLD_W / 2, WORLD_H - 70);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawFormationPreview() {
  state.players.forEach((player) => {
    ctx.globalAlpha = selectedCommander === player.id ? 1 : 0.58;
    ctx.strokeStyle = player.color;
    ctx.lineWidth = selectedCommander === player.id ? 3 : 1;
    ctx.beginPath();
    ctx.arc(player.anchor.x, player.anchor.y, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  });
}

function drawBattle() {
  state.players.forEach((player) => {
    player.defenses.forEach((defense) => drawDefense(defense, player, state.phase === "formation"));
  });
  state.units.forEach((unit) => {
    const player = playerById(unit.owner);
    const angle = unit.vx || unit.vy ? Math.atan2(unit.vy, unit.vx) : (player.side === "left" ? 0 : Math.PI);
    if (unit.moveCommand && selectedUnitIds.has(unit.id)) drawMoveMarker(unit.moveCommand, player);
    if (unit.attackCommand && selectedUnitIds.has(unit.id)) {
      const target = resolveAttackTarget(unit.attackCommand);
      if (target) drawAttackMarker(target, player);
    }
    if (selectedUnitIds.has(unit.id)) drawSelectionRing(unit, player);
    if (unit.type === "queen") {
      drawQueen(unit.x, unit.y, player, angle, unit.hp / unit.maxHp, 1);
    } else {
      drawAnt(unit.x, unit.y, player, angle, unit.hp / unit.maxHp, 1);
    }
  });
}

function drawAttackMarker(target, player) {
  ctx.save();
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.arc(target.x, target.y, target.kind === "hill" ? 34 : 18, 0, Math.PI * 2);
  ctx.moveTo(target.x - 10, target.y - 10);
  ctx.lineTo(target.x + 10, target.y + 10);
  ctx.moveTo(target.x + 10, target.y - 10);
  ctx.lineTo(target.x - 10, target.y + 10);
  ctx.stroke();
  ctx.restore();
}

function drawSelectionRing(unit, player) {
  ctx.save();
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.ellipse(unit.x, unit.y + 3, unit.type === "queen" ? 24 : 16, unit.type === "queen" ? 14 : 10, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawMoveMarker(point, player) {
  ctx.save();
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.64;
  ctx.beginPath();
  ctx.moveTo(point.x - 8, point.y);
  ctx.lineTo(point.x + 8, point.y);
  ctx.moveTo(point.x, point.y - 8);
  ctx.lineTo(point.x, point.y + 8);
  ctx.stroke();
  ctx.restore();
}

function drawSelectionDrag() {
  if (!selectionDrag || !selectionDrag.moved) return;
  const x = Math.min(selectionDrag.start.x, selectionDrag.current.x);
  const y = Math.min(selectionDrag.start.y, selectionDrag.current.y);
  const width = Math.abs(selectionDrag.current.x - selectionDrag.start.x);
  const height = Math.abs(selectionDrag.current.y - selectionDrag.start.y);
  const player = playerById(selectedCommander);

  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = player.color;
  ctx.fillRect(x, y, width, height);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(x, y, width, height);
  ctx.restore();
}

function drawSoilTexture() {
  ctx.globalAlpha = 0.22;
  for (let i = 0; i < 240; i += 1) {
    const x = (i * 73) % WORLD_W;
    const y = (i * 151) % WORLD_H;
    ctx.fillStyle = i % 2 ? "#8a6846" : "#201510";
    ctx.beginPath();
    ctx.arc(x, y, 1.5 + (i % 5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawTunnel(x, y, w, h) {
  ctx.fillStyle = "#2b2018";
  ctx.strokeStyle = "rgba(255, 223, 174, 0.16)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawChamber(x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 25, x, y, radius);
  gradient.addColorStop(0, "rgba(255, 230, 166, 0.25)");
  gradient.addColorStop(0.65, "rgba(82, 52, 32, 0.55)");
  gradient.addColorStop(1, "rgba(23, 15, 11, 0.92)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius * 0.78, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.stroke();
}

function drawForagingLane(baseX, sourceX, storageX, player) {
  const direction = player.side === "left" ? 1 : -1;
  ctx.save();
  ctx.strokeStyle = "rgba(238, 196, 111, 0.18)";
  ctx.lineWidth = 13;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(sourceX, 252);
  ctx.quadraticCurveTo(baseX + direction * 75, 308, baseX + direction * 20, 360);
  ctx.quadraticCurveTo(baseX - direction * 30, 405, storageX, 435);
  ctx.stroke();

  ctx.strokeStyle = player.color;
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 12]);
  ctx.stroke();
  ctx.restore();
}

function drawFoodPile(x, y, amount = 18, scale = 1) {
  ctx.fillStyle = "#d6aa42";
  for (let i = 0; i < amount; i += 1) {
    ctx.beginPath();
    ctx.arc(x + (i % 6) * 8 * scale - 20 * scale, y + Math.floor(i / 6) * 7 * scale, 5 * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStoredFood(x, y, food) {
  const amount = clamp(Math.floor(food / 7), 5, 34);
  ctx.save();
  ctx.fillStyle = "rgba(22, 15, 10, 0.7)";
  ctx.beginPath();
  ctx.ellipse(x + 10, y + 12, 54, 24, 0, 0, Math.PI * 2);
  ctx.fill();
  drawFoodPile(x, y, amount, 0.92);
  ctx.restore();
}

function drawGatherAnts(player, baseX, sourceX, storageX) {
  const workerCount = Math.min(player.workers, 24);
  const direction = player.side === "left" ? 1 : -1;
  const now = performance.now() / 3200;
  const path = [
    { x: sourceX, y: 252 },
    { x: baseX + direction * 68, y: 308 },
    { x: baseX + direction * 14, y: 360 },
    { x: baseX - direction * 34, y: 404 },
    { x: storageX, y: 435 }
  ];

  for (let i = 0; i < workerCount; i += 1) {
    const laneOffset = (i % 3 - 1) * 8;
    const progress = (now + i / Math.max(workerCount, 1)) % 1;
    const carrying = progress < 0.5;
    const travel = carrying ? progress / 0.5 : (1 - progress) / 0.5;
    const point = samplePath(path, travel);
    const next = samplePath(path, clamp(travel + 0.015, 0, 1));
    const x = point.x;
    const y = point.y + laneOffset;
    const angle = Math.atan2(next.y - point.y, next.x - point.x) + (carrying ? 0 : Math.PI);
    drawAnt(x, y, player, angle, 1, 0.9);
    if (carrying) drawFoodLoad(x, y - 8);
  }
}

function drawSoldierNursery(player, baseX) {
  const direction = player.side === "left" ? 1 : -1;
  const count = Math.min(player.soldiers, 16);
  if (player.queen) {
    drawQueen(baseX, 360, player, player.side === "left" ? 0 : Math.PI, 1, 0.95);
  }
  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / 4);
    const col = i % 4;
    const x = baseX - direction * (15 + row * 18);
    const y = 295 + col * 28;
    drawAnt(x, y, player, player.side === "left" ? 0 : Math.PI, 1, 1);
  }
}

function drawFoodLoad(x, y) {
  ctx.fillStyle = "#f0c15a";
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function samplePath(points, progress) {
  const totalSegments = points.length - 1;
  const scaled = clamp(progress, 0, 1) * totalSegments;
  const index = Math.min(Math.floor(scaled), totalSegments - 1);
  const local = scaled - index;
  const a = points[index];
  const b = points[index + 1];
  return {
    x: a.x + (b.x - a.x) * local,
    y: a.y + (b.y - a.y) * local
  };
}

function drawCenterDivider() {
  ctx.fillStyle = "rgba(255,255,255,0.06)";
  ctx.fillRect(WORLD_W / 2 - 2, 80, 4, WORLD_H - 160);
}

function drawAnthill(player) {
  const hill = hillPosition(player);
  const gradient = ctx.createRadialGradient(hill.x, hill.y - 18, 12, hill.x, hill.y, 80);
  gradient.addColorStop(0, "#af8c60");
  gradient.addColorStop(1, "#5a402c");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.ellipse(hill.x, hill.y, 70, 95, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#1d1510";
  ctx.beginPath();
  ctx.ellipse(hill.x, hill.y + 12, 32, 23, 0, 0, Math.PI * 2);
  ctx.fill();

  drawHealthBar(hill.x - 55, hill.y - 125, 110, 12, player.anthillHP / HILL_MAX_HP, player.color);
}

function drawAnt(x, y, player, angle, health, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = player.darkColor;
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.ellipse(-8, 0, 8, 6, 0, 0, Math.PI * 2);
  ctx.ellipse(1, 0, 7, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(10, 0, 7, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = "rgba(8, 8, 7, 0.72)";
  ctx.lineWidth = 1.5;
  for (let i = -1; i <= 1; i += 1) {
    const lx = i * 6;
    ctx.beginPath();
    ctx.moveTo(lx, -4);
    ctx.lineTo(lx - 8, -13);
    ctx.moveTo(lx, 4);
    ctx.lineTo(lx - 8, 13);
    ctx.stroke();
  }
  ctx.restore();

  if (health < 1) drawHealthBar(x - 13, y - 18, 26, 4, health, player.color);
}

function drawQueen(x, y, player, angle, health, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = player.darkColor;
  ctx.strokeStyle = "#f0c15a";
  ctx.lineWidth = 3;

  ctx.beginPath();
  ctx.ellipse(-16, 0, 16, 10, 0, 0, Math.PI * 2);
  ctx.ellipse(0, 0, 12, 8, 0, 0, Math.PI * 2);
  ctx.ellipse(15, 0, 10, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = player.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(12, -8);
  ctx.lineTo(18, -18);
  ctx.moveTo(12, 8);
  ctx.lineTo(18, 18);
  ctx.stroke();

  ctx.fillStyle = "#f0c15a";
  ctx.beginPath();
  ctx.arc(16, -8, 3, 0, Math.PI * 2);
  ctx.arc(16, 8, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (health < 1) drawHealthBar(x - 20, y - 25, 40, 5, health, player.color);
}

function drawDefense(defense, player, preview) {
  ctx.save();
  ctx.globalAlpha = preview ? 0.78 : 1;
  ctx.translate(defense.x, defense.y);

  ctx.fillStyle = "rgba(12, 14, 12, 0.42)";
  ctx.beginPath();
  ctx.ellipse(0, 13, 25, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#6f5a3a";
  ctx.strokeStyle = player.color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-18, 14);
  ctx.lineTo(0, -24);
  ctx.lineTo(18, 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#2a1c15";
  ctx.beginPath();
  ctx.arc(0, -4, 8, 0, Math.PI * 2);
  ctx.fill();

  if (preview || state.phase === "battle") {
    ctx.strokeStyle = "rgba(245, 243, 233, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, defense.range, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  if (!preview && defense.hp < defense.maxHp) {
    drawHealthBar(defense.x - 22, defense.y - 34, 44, 5, defense.hp / defense.maxHp, player.color);
  }
}

function drawHealthBar(x, y, width, height, ratio, color) {
  ctx.fillStyle = "rgba(0,0,0,0.4)";
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = ratio > 0.35 ? color : "#d9b34c";
  ctx.fillRect(x, y, width * clamp(ratio, 0, 1), height);
  ctx.strokeStyle = "rgba(255,255,255,0.32)";
  ctx.strokeRect(x, y, width, height);
}

function drawParticles() {
  state.particles.forEach((particle) => {
    ctx.globalAlpha = clamp(particle.life / particle.maxLife, 0, 1);
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

function drawOverlay(text) {
  ctx.fillStyle = "rgba(8, 10, 9, 0.58)";
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  ctx.fillStyle = "#f5f3e9";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "700 54px system-ui, sans-serif";
  ctx.fillText(text, WORLD_W / 2, WORLD_H / 2);
  ctx.font = "500 20px system-ui, sans-serif";
  ctx.fillText("Press Restart for a new match.", WORLD_W / 2, WORLD_H / 2 + 48);
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function setupMultiplayer() {
  if (!socket) return;

  multiplayer.enabled = true;
  multiplayer.isHost = false;

  socket.on("connect", () => {
    multiplayer.connected = true;
    updateUI(true);
  });

  socket.on("disconnect", () => {
    multiplayer.connected = false;
    updateUI(true);
  });

  socket.on("assignment", ({ playerId, isHost }) => {
    multiplayer.playerId = playerId;
    multiplayer.isHost = Boolean(isHost);
    selectedCommander = playerId || 1;
    selectedUnitIds = new Set();
    updateUI(true);
  });

  socket.on("players", ({ connected }) => {
    multiplayer.connectedPlayers = connected || [];
    updateUI(false);
  });

  socket.on("command", (command) => {
    if (!multiplayer.isHost) return;
    applyCommand(command);
    sendStateSnapshot(true);
  });

  socket.on("state", (snapshot) => {
    if (multiplayer.isHost) return;
    const previousPhase = state ? state.phase : null;
    state = snapshot;
    pruneSelectedUnits();
    updateUI(previousPhase !== state.phase);
  });
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();
resetGame();
setupMultiplayer();
requestAnimationFrame(tick);
