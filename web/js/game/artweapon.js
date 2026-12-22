import { buildPakd, buildPakdWithIds, parsePakd, parseXlce, view } from '../lib/pakd.js';
import { artPNG } from '../lib/artfiles.js';
import { decompressAshg, isAshg } from '../lib/ashg.js';
import { literalAshg, patchIndices, rebuildPakd } from '../lib/artrebuild.js';
import { actorNames, readImagePalette, readIndexSheet } from './unitsprites.js';
import { loadBattleBodyAction } from './battleactions.js';
import { parseActionSequence } from './sceneanimations.js';
import { readSpritePNG } from './spritepalette.js';
import { composeWeaponAction } from './weaponactions.js';
import { projectedAction } from '../ui/effectactors.js';

const expand = data => isAshg(data) ? decompressAshg(data) : data;

export function weaponArtProfile(pack, row) {
  const tables = pack.entries;
  const motions = parseXlce(tables[12].data);
  const group = row[0x66];
  const sprite = view(row).getUint16(0x6c, true);
  if (!sprite || group >= motions.count) return null;
  const bank = parsePakd(tables[1].data);
  const native = bank.entries[sprite]?.data;
  if (!native) throw new Error('The base weapon points to a missing battle sprite.');
  const imagePack = expand(native);
  const entry = parsePakd(imagePack).entries[0];
  const sheet = entry && readIndexSheet(entry.data);
  const palette = readImagePalette(bank.entries[0].data, row[0x72]);
  if (!sheet || !palette) throw new Error('The base weapon has an unsupported sprite layout or palette.');
  return { bank, native, imagePack, sheet, palette, action: motions.row(group)[0], sprite, raw: entry.data };
}

export function weaponSheetPNG(profile) {
  const { width, height, indices } = profile.sheet;
  return artPNG(width, height, indices.subarray(0, width * height), profile.palette);
}

export async function buildWeaponArt(pack, row, png, colourMode) {
  const profile = weaponArtProfile(pack, row);
  if (!profile) {
    if (png) throw new Error('Choose a base weapon or shield with a battle sprite.');
    return null;
  }
  if (!png) return { profile, image: profile.raw };
  const { width, height, bpp } = profile.sheet;
  const upload = await readSpritePNG(png, profile.palette, { width, height, bpp, colourMode, usedSlotsOnly: true });
  if (!upload.indices.some(Boolean)) throw new Error('The weapon sheet has no visible pixels.');
  const image = patchIndices(profile.raw, upload.indices, width, height);
  const next = rebuildPakd(profile.imagePack, new Map([[0, image]]));
  const native = isAshg(profile.native) ? literalAshg(next, profile.native) : next;
  const entries = profile.bank.entries;
  const index = entries.length;
  if (index >= 65535) throw new Error('The weapon sprite bank has no free slot.');
  const bank = entries.some(entry => entry.id) ?
    buildPakdWithIds([...entries, { id: Math.max(...entries.map(entry => entry.id)) + 1, data: native }]) :
    buildPakd([...entries.map(entry => entry.data), native]);
  const check = parsePakd(expand(parsePakd(bank).entries[index].data)).entries[0].data;
  const decoded = readIndexSheet(check);
  if (!decoded || upload.indices.some((pixel, i) => decoded.indices[i] !== pixel)) {
    throw new Error('The rebuilt weapon atlas did not verify.');
  }
  return { profile, image: check, index, bank, upload };
}

export async function previewWeaponArt(pack, art, bodyPalette) {
  if (!art) return null;
  const { profile, image } = art;
  const action = profile.action;
  const names = await actorNames();
  const actor = names.findIndex(name => name.toLowerCase() === 'skeleton') + 1;
  const body = actor && await loadBattleBodyAction(actor, action);
  if (!body) throw new Error('This base weapon has no decoded attack motion for the preview character.');
  const bank = parsePakd(pack.entries[0].data);
  const definition = parseActionSequence(bank.entries[10].data, { battle: true });
  const slots = definition.slots.slice(action * 4, action * 4 + 4)
    .map((slot, direction) => body.definition.slots[direction] ? slot : null);
  if (!slots.some(Boolean)) throw new Error('This base weapon has no shared body and weapon animation track.');
  const make = (image, key) => composeWeaponAction(body, {
    key, label: 'Weapon', image, palette: profile.palette, definition: { ...definition, slots },
  }, bodyPalette, projected => projectedAction(projected, 0, Math.PI / 4, Math.PI / 6));
  return {
    label: 'Weapon attack',
    directions: slots.map(Boolean),
    before: make(profile.raw, 'base-weapon'),
    after: make(image, 'new-weapon'),
  };
}
