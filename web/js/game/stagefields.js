// Battle data entry 17. Offsets are relative to one 230-byte stage record.
// Only the fields changed by the user are written, including in repeated records.
export const stageFieldGroups = [
  { title: 'Units on the field', fields: [
    { at: 0x11, label: 'Allied units' }, { at: 0x12, label: 'Enemies' }, { at: 0x13, label: 'Team 3 units' },
    { at: 0x14, label: 'Enemy reinforcements and summons', help: 'Total replacements allowed during the battle. Reinforcements and Summon Darkness share this limit.' },
    { at: 0x15, label: 'Team 3 reinforcements' },
  ] },
  { title: 'Battle level and Doppelganger', fields: [
    { at: 0x2d, label: 'Enemy level', help: '255 uses the party level plus the scaling bonus.' },
    { at: 0xd7, label: 'Scaling level bonus', signed: true },
    { at: 0xe4, label: 'Doppelganger copies carry no items', options: [[0, 'No'], [1, 'Yes']] },
    { at: 0xe5, label: 'Doppelganger copy level bonus', signed: true },
  ] },
  { title: 'Third army', fields: [
    { at: 0x1b, label: 'Third army allegiance', options: [
      [0, 'Default (hostile to both sides)'], [1, 'Hostile to both sides'], [2, 'Fights enemies until attacked by player'],
      [3, 'Fights player until attacked by enemies'], [4, 'Neutral until attacked'], [5, 'Reacts to harm and healing'],
    ] },
  ] },
  { title: 'Used in PSP version', help: 'Stock Reborn does not use these values. Mods restoring PSP behavior can read them here.', fields: [
    { at: 0x17, label: 'Stage setting +17' }, { at: 0x18, label: 'Stage setting +18' },
    { at: 0x19, label: 'Story-scaled value +19' }, { at: 0x1a, label: 'Story-scaled value +1A' },
    { at: 0x25, label: 'Repeatable battle setting +25 (likely)' }, { at: 0x26, label: 'Repeatable battle setting +26 (likely)' },
  ] },
  { title: 'Battle conditions', fields: [
    { at: 0x2a, size: 2, label: 'Victory experience (hundreds)', help: 'Added to defeated-enemy experience, then shared among participating units.' },
    { at: 0x24, label: 'Require Denam', options: [[0, 'No'], [1, 'Yes']] },
    { at: 0x23, label: 'Fixed weather (Likely)', options: [[0, 'No'], [1, 'Yes']] },
    { at: 0xc8, label: 'Turns the enemy boss holds position (Likely)' },
    { at: 0xd4, label: 'Minimum reinforcement wait (turns)' },
    { at: 0xd5, label: 'Maximum reinforcement wait (turns)' },
    { at: 0xd6, label: 'Allow AI to enter poison or lava', options: [[0, 'No'], [1, 'Yes']] },
    { at: 0xd9, label: 'Alternate roster chance (%)', max: 100 },
    { at: 0xda, label: 'Alternate roster file number', size: 2 },
  ] },
  { title: 'Enemy counts by story progress (Likely)', help: 'Used when Enemies is zero.', fields:
    Array.from({ length: 5 }, (_, i) => ({ at: 0xca + i, label: 'Progress ' + (i + 1) })) },
];

export const reinforcementFields = Array.from({ length: 6 }, (_, i) => {
  const at = 0x3c + i * 3;
  return [{ at, label: 'X' }, { at: at + 1, label: 'Y' },
    { at: at + 2, label: 'Facing', options: [[0, 'East'], [1, 'South'], [2, 'West'], [3, 'North']] }];
});

export const treasureFields = Array.from({ length: 6 }, (_, i) => {
  const at = 0x54 + i * 6;
  return [{ at, label: 'X' }, { at: at + 1, label: 'Y' },
    { at: at + 2, label: 'Covered', options: [[0, 'No'], [1, 'Yes']] }, { at: at + 3, label: 'Loot set' }];
});

const fields = new Map([...stageFieldGroups.flatMap(group => group.fields), ...reinforcementFields.flat(), ...treasureFields.flat()]
  .map(field => [field.at, field]));

export function stageValue(row, field) {
  if (field.size === 2) return row[field.at] | (row[field.at + 1] << 8);
  const raw = row[field.at];
  return field.signed && raw >= 128 ? raw - 256 : raw;
}

function formationSize(row) {
  let peak = 0;
  for (let phase = 0; phase < 5; phase++) {
    const player = row[0x10] || row[0xc2 + phase];
    const enemies = row[0x12] || row[0xca + phase];
    peak = Math.max(peak, player + enemies);
  }
  return peak + row[0x11] + row[0x13];
}

export function writeStageFields(destination, changes, battleLimit) {
  if (!changes.size) return;
  const originalSize = formationSize(destination);
  const row = destination.slice();
  for (const [at, value] of changes) {
    const field = fields.get(at);
    if (!field) throw new Error('Unknown battle stage field.');
    const min = field.signed ? -128 : 0, max = field.max ?? (field.size === 2 ? 65535 : field.signed ? 127 : 255);
    if (!Number.isInteger(value) || value < min || value > max)
      throw new Error(field.label + ' must be a whole number between ' + min + ' and ' + max + '.');
    row[at] = value & 255;
    if (field.size === 2) row[at + 1] = value >>> 8;
  }
  if ((changes.has(0xd4) || changes.has(0xd5)) && row[0xd4] > row[0xd5])
    throw new Error('Minimum reinforcement wait exceeds the maximum.');
  const total = formationSize(row);
  if (total > originalSize && total > battleLimit) {
    throw new Error('This stage would require ' + total + ' unit slots. The active battle limit is ' + battleLimit + '.');
  }
  destination.set(row);
}
