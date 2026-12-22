// battle/battle_data_release.dat, loaded once and shared: the Classes & items
// mode edits its tables, and Battles mode changes a stage's unit counts when
// characters are added to or taken out of a battle. Whoever saves writes the
// whole file, so both kinds of change go out together.
//
// Stage table 17 has separate deployment and formation counts for each team.
// Fixed and random units share their team's count. A random-pool candidate
// can be added without increasing the number of units on the field.

import { encodeDat, loadDat } from './datfile.js';
import { stageValue, treasureFields } from './stagefields.js';
import { buildPakd, isXlce, parsePakd, parseXlce } from '../lib/pakd.js';

export const BATTLE_DATA = 'battle/battle_data_release.dat';
const STAGES = 17, STAGE_ROW = 230;
export const ALLY_TEAM = 1;
export const STAGE_SIDES = [
  { team: 1, key: 'allies', label: 'allies', at: 0x11 },
  { team: 2, key: 'others', label: 'enemies', at: 0x12 },
  { team: 3, key: 'third', label: 'team 3 units', at: 0x13 },
];

let shared = null;
let countsTouched = false; // a stage count changed since the last save (cheap check for the Save button)

/** { dat, original }: the file as loaded and its bytes then (or at the last save). */
export function battleData() {
  shared ??= loadDat(BATTLE_DATA).then((dat) => ({ dat, original: dat.pack.slice() })).catch(error => {
    shared = null;
    throw error;
  });
  return shared;
}

/** True when the shared file differs from what is on disk. */
export async function battleDataChanged() {
  const { dat, original } = await battleData();
  if (dat.pack.length !== original.length) return true;
  for (let i = 0; i < original.length; i++) if (dat.pack[i] !== original[i]) return true;
  return false;
}

/** The file to write ({ path, bytes, originalSize }), or null if unchanged. */
export async function battleDataFile() {
  if (!(await battleDataChanged())) { countsTouched = false; return null; }
  const { dat } = await battleData();
  return { path: BATTLE_DATA, bytes: await encodeDat(dat.pack, dat.entryName), originalSize: dat.originalSize, dat };
}

/** After the file was written. */
export async function battleDataSaved(bytes, size = bytes.length) {
  const bd = await battleData();
  bd.dat.originalSize = size;
  bd.original = bd.dat.pack.slice();
  countsTouched = false;
}

/** True when a stage count was changed since the last save (it may have been changed back). */
export function countsChanged() { return countsTouched; }

function stageRow(dat, stage) {
  const e = dat.pakd.entries[STAGES];
  if (!e || !isXlce(e.data)) throw new Error('stage table not found');
  const t = parseXlce(e.data);
  if (t.rowSize !== STAGE_ROW || stage < 1 || stage >= t.count) throw new Error(`no stage ${stage}`);
  return t.row(stage);
}

/** Active buried treasure records on a battle stage. Loot set zero disables a spot. */
export async function stageTreasures(stage) {
  const row = stageRow((await battleData()).dat, stage);
  return treasureFields.flatMap((fields,index) => {
    const [x,y,covered,lootSet]=fields.map(field=>stageValue(row,field));
    return lootSet ? [{x,y,covered:!!covered,lootSet,slot:index+1}] : [];
  });
}

/** A stage's player deployment slots and preassigned unit counts. */
export async function stageCounts(stage) {
  const row = stageRow((await battleData()).dat, stage);
  const counts = { deployment: row[0x10] };
  for (const { key, at } of STAGE_SIDES) counts[key] = row[at];
  if (!counts.others) counts.others = Math.max(...row.subarray(0xca, 0xcf));
  return counts;
}

/** Add `delta` to a stage's count for `team`'s side (clamped to 0-255). */
export async function changeStageCount(stage, team, delta) {
  const row = stageRow((await battleData()).dat, stage);
  const side = STAGE_SIDES.find(side => side.team === team);
  if (!side) return;
  const at = side.at;
  const clamp = n => Math.max(0, Math.min(255, n + delta));
  const byProgress = row.subarray(0xca, 0xcf);
  if (team === 2 && !row[at] && byProgress.some(Boolean)) {
    for (let i = 0; i < byProgress.length; i++) byProgress[i] = clamp(byProgress[i]);
  } else {
    row[at] = clamp(row[at]);
  }
  countsTouched = true;
  return row[at];
}

/** Rebuild only replaced tables; other live edits travel with the shared pack. */
export async function replaceBattleTables(replacements) {
  const {dat}=await battleData();
  dat.pack=buildPakd(dat.pakd.entries.map((e,i)=>replacements.get(i)??e.data));
  dat.pakd=parsePakd(dat.pack);countsTouched=true;
}
export function touchBattleData(){countsTouched=true;}
