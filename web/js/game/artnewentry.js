import { decodeDat, encodeDat } from './datfile.js';
import { LocalizeFile } from './localize.js';
import { LANGUAGES } from './texts.js';
import { decodeForEdit, encodeFromEdit } from './textcodec.js';
import { source } from './source.js';
import { iconName, inventoryIcon, newIconPlan, writeCustomIcon } from './customicons.js';
import { buildWeaponArt, previewWeaponArt } from './artweapon.js';
import { spriteConversionNote } from './spritepalette.js';
import { sha256 } from '../lib/artfiles.js';
import { parseXlce, view } from '../lib/pakd.js';
import { rebuildPakd } from '../lib/artrebuild.js';

export const ENTRY_BATTLE = 'battle/battle_data_release.dat';
export const RELIC_PROFILE_ENTRY = 64;

export function relicProfiles(battle) {
  const entry = battle.entries[RELIC_PROFILE_ENTRY];
  const table = entry && parseXlce(entry.data);
  if (!table || table.rowSize !== 140) return new Map();
  return new Map(Array.from({ length: table.count }, (_, i) => table.row(i))
    .filter(row => get16(row,0)).map(row => [get16(row,0),row]));
}

const ITEM_START = 825; // 732–824 belong to Special Class Change even when it is off.
const RESERVED_SKILLS = new Set([230,263,283,288,289,293,321,322,327,346]);
const kinds = {
  effect: { entry:16, sizes:[180], prefix:'EFFECTTEXT_LC_EFFECT_', bank:'spell_icon', label:'spell' },
  skill: { entry:25, sizes:[102,166], prefix:'SKILLTEXT_LC_SKILL_', bank:'skill_icon', label:'skill' },
  commodity: { entry:13, sizes:[56], prefix:'COMMODITYTEXT_LC_COMMODITY_', bank:'itemicon', label:'item' },
  armament: { entry:11, sizes:[152], prefix:'ARMSTEXT_LC_ARMS_', bank:'itemicon', label:'equipment' },
};
const get16 = (row,offset) => view(row).getUint16(offset,true);
const set16 = (row,offset,number) => view(row).setUint16(offset,number,true);
const textKey = (kind,id,suffix) => kinds[kind].prefix + String(id).padStart(3,'0') + '_' + suffix;
const populated = (table,id) => Number.isInteger(id) && id > 0 && id < table.count && table.row(id)[2] !== 0;

export function canCreateFrom(kind,row,effects) {
  if (!row?.[2]) return false;
  if (kind === 'effect') return row[2] <= 13;
  if (kind === 'skill') return populated(effects,get16(row,4));
  return kind === 'armament' || kind === 'commodity' && row[2] !== 34;
}

function writeRow(original,id,row,gap=0) {
  const table = parseXlce(original);
  if (row.length !== table.rowSize) throw new Error('Incompatible game table layout.');
  if (id < table.count) {
    const data = original.slice();
    parseXlce(data).row(id).set(row);
    return data;
  }
  const header = view(original).getUint32(8,true);
  const end = header + table.count * table.rowSize;
  if (end > original.length || original.subarray(end).some(Boolean)) {
    throw new Error('This table has additional data after its rows.');
  }
  const length = header + (id + 1) * table.rowSize;
  const data = new Uint8Array((length + 16) & ~15);
  data.set(original.subarray(0,end));
  data.fill(gap,end,length);
  view(data).setUint32(4,id+1,true);
  data.set(row,header + id * table.rowSize);
  return data;
}

function freeId(kind,table,texts) {
  const limits = { effect:[Math.max(902,table.count),1000], skill:[346,299], commodity:[ITEM_START,1000], armament:[686,table.count] };
  const [first,last] = limits[kind];
  const step = kind === 'skill' ? -1 : 1;
  const names = new Set();
  if (kind === 'skill' || kind === 'armament') {
    const offsets = kind === 'skill' ? [90,92] : [134,98];
    for (let i=1; i<table.count; i++) if (table.row(i)[2]) {
      for (const offset of offsets) names.add(get16(table.row(i),offset));
    }
  }
  for (let id=first; step>0 ? id<last : id>last; id+=step) {
    if (id < table.count) {
      const row = table.row(id);
      if (row[2] || names.has(id) || kind === 'skill' && (RESERVED_SKILLS.has(id) || row.subarray(0,102).some(Boolean)) ||
          kind === 'commodity' && row.some(Boolean) ||
          kind === 'armament' && (get16(row,98) || get16(row,134) || row[0x66] || get16(row,0x6c))) continue;
    }
    if ((kind === 'effect' || kind === 'commodity') &&
        texts.some(({file}) => ['NAME','HELP'].some(suffix=>file.get(textKey(kind,id,suffix))?.length))) continue;
    return id;
  }
  throw new Error(`There are no unused ${kinds[kind].label} slots in this project.`);
}

function setTexts(file,link,name,description) {
  const {kind,id,formats} = link;
  for (const [i,suffix] of ['NAME','HELP'].entries()) {
    const exemplar = file.get(textKey(kind,formats[i],suffix)) ?? file.get(textKey(kind,1,suffix));
    const info = exemplar?.length ? decodeForEdit(exemplar).info :
      {lead:false,words:false,wordArgs:[1,1],newline:0};
    file.add(textKey(kind,id,suffix),encodeFromEdit(i ? description : name,info),kinds[kind].prefix);
  }
}

export function buildEntryDraft(battle,{kind,donor,name,description,book},texts,icon,weaponArt) {
  const spec = kinds[kind];
  const tableAt = entry => parseXlce(battle.entries[entry].data);
  const table = tableAt(spec.entry), effects = tableAt(16), commodities = tableAt(13);
  const original = populated(table,donor) ? table.row(donor) : null;
  if (!spec.sizes.includes(table.rowSize) || !canCreateFrom(kind,original,effects)) {
    throw new Error('Choose a compatible base entry.');
  }
  const id = freeId(kind,table,texts);
  const row = original.slice(), edits = new Map(), links = [];
  const put = (entry,rowId,data,gap) =>
    edits.set(entry,writeRow(edits.get(entry) ?? battle.entries[entry].data,rowId,data,gap));
  let effectId = null, bookId = null;
  if (kind === 'armament') {
    links.push({kind,id,formats:[get16(row,134),get16(row,98)]});
    for (const offset of [0x86,0x62,0x90]) set16(row,offset,id);
    const relic = relicProfiles(battle).get(donor)?.slice();
    if (relic) {
      set16(relic,0,id);
      put(RELIC_PROFILE_ENTRY,tableAt(RELIC_PROFILE_ENTRY).count,relic);
    }
    if (weaponArt?.bank) {
      edits.set(1,weaponArt.bank);
      set16(row,0x6c,weaponArt.index);
    }
  } else if (kind === 'commodity') {
    links.push({kind,id,formats:[donor,donor]});
    for (const offset of [0x0a,0x2a,0x30]) set16(row,offset,id+1000);
  } else {
    const baseEffect = kind === 'effect' ? donor : get16(row,4);
    const ability = kind === 'effect' ? row : effects.row(baseEffect).slice();
    effectId = kind === 'effect' ? id : freeId('effect',effects,texts);
    links.push({kind:'effect',id:effectId,formats:[get16(ability,0x94),get16(ability,0x16)]});
    set16(ability,0x94,effectId);
    set16(ability,0x16,effectId);
    if (get16(ability,0x90) === baseEffect) set16(ability,0x90,effectId);
    ability[0xac] = kind === 'skill' ? 2 : 1;
    if (!writeCustomIcon('effect',ability,spec.bank,icon.id)) throw new Error('Could not bind the icon to the new ability.');
    if (kind === 'skill') {
      links.push({kind,id,formats:[get16(row,90),get16(row,92)]});
      set16(row,4,effectId);
      for (const offset of [82,90,92]) set16(row,offset,id);
      put(16,effectId,ability);
    } else {
      const access = tableAt(51);
      if (access.rowSize !== 64 || baseEffect >= access.count) throw new Error('The base spell has no mapped class permissions.');
      put(51,effectId,access.row(baseEffect),255);
      if (book) {
        bookId = freeId('commodity',commodities,texts);
        const donors = Array.from({length:commodities.count},(_,i)=>i).filter(i=>commodities.row(i)[2]===34);
        const bookSource = donors.find(i=>get16(commodities.row(i),4)===baseEffect) ?? donors[0];
        if (bookSource === undefined) throw new Error('The project has no compatible spellbook template.');
        const copy = commodities.row(bookSource).slice();
        set16(copy,4,effectId);
        for (const offset of [0x0a,0x2a,0x30]) set16(copy,offset,bookId+1000);
        put(13,bookId,copy);
        links.push({kind:'commodity',id:bookId,formats:[bookSource,bookSource]});
      }
    }
  }
  if ((kind === 'armament' || kind === 'commodity') && !writeCustomIcon(kind,row,spec.bank,icon.id)) {
    throw new Error('Could not bind the inventory icon.');
  }
  put(spec.entry,id,row);
  for (const link of links) for (const {file} of texts) setTexts(file,link,name,description);
  return {id,effectId,bookId,edits};
}

function iconDonors(kind,donor,tables) {
  const bank = kinds[kind].bank;
  if (kind === 'armament' || kind === 'commodity') {
    const [id,palette] = inventoryIcon(kind,tables[kind].row(donor));
    const native = iconName(bank,id);
    return [native.replace(/00$/,String(palette).padStart(2,'0')),native];
  }
  if (kind === 'effect') return [iconName(bank,get16(tables.effect.row(donor),0xaa)),iconName(bank,donor)];
  const skill = tables.skill.row(donor), effect = tables.effect.row(get16(skill,4));
  const direct = get16(effect,0xaa);
  const stock = [iconName(bank,donor),iconName(bank,get16(skill,90))];
  return effect[0xac] === 2 && direct >= 2000 ? [iconName(bank,direct),...stock] : [...stock,iconName(bank,direct)];
}

export async function newEntryArtPlan(options,{
  read = path=>source.read(path).then(response=>response.bytes), progress=()=>{},
  buildIcon=newIconPlan, previewMotion=previewWeaponArt,
} = {}) {
  const {kind,donor,donorName,iconPNG,known,weaponPNG,colourMode,bodyPalette} = options;
  const spec = kinds[kind];
  const name = options.name.trim(), description = options.description.trim();
  if (!spec || !name || !description || name.length>80 || description.length>1000 ||
      [name,description].some(value=>/[\0\uF8FF]/u.test(value))) {
    throw new Error('Enter a name (up to 80 characters) and a description (up to 1,000 characters).');
  }
  const original = await read(ENTRY_BATTLE);
  const battle = await decodeDat(ENTRY_BATTLE,{bytes:original});
  const tables = Object.fromEntries(Object.entries(kinds).map(([k,{entry}])=>[k,parseXlce(battle.pakd.entries[entry].data)]));
  const donors = tables[kind];
  if (!populated(donors,donor) || !canCreateFrom(kind,donors.row(donor),tables.effect)) throw new Error('Choose a compatible base entry.');
  const art = kind === 'armament' ? await buildWeaponArt(battle.pakd,donors.row(donor),weaponPNG,colourMode) : null;
  const weaponMotion = art ? await previewMotion(battle.pakd,art,bodyPalette) : null;
  const iconPlan = await buildIcon({bank:spec.bank,label:name,png:iconPNG,donorNames:iconDonors(kind,donor,tables),known,tables,progress});
  const texts = [];
  for (const lang of LANGUAGES) {
    progress('Preparing game text in ' + lang + '…');
    const path = `localize/LocalizeText_${lang}.dat`, bytes = await read(path);
    texts.push({path,bytes,file:new LocalizeFile(await decodeDat(path,{bytes}),lang)});
  }
  const {id,effectId,bookId,edits} = buildEntryDraft(battle.pakd,{...options,name,description},texts,iconPlan.icon,art);
  const files = [{path:ENTRY_BATTLE,bytes:await encodeDat(rebuildPakd(battle.pack,edits),battle.entryName),expectedSHA256:await sha256(original)}];
  for (const {path,bytes,file} of texts) files.push({path,bytes:await file.encode(),expectedSHA256:await sha256(bytes)});
  const notes = [
    'The new entry has its own name, description, and icon.',
    kind === 'skill' ? 'Copies the base learning levels and linked effect. Review class access in Skill sets.' :
      kind === 'effect' ? 'Copies class access and cast visuals. Review permissions in Spell sets and visuals in Spells & Abilities.' :
      'Copies the base item rules. Set its shops, drops, or crafting recipe separately.',
  ];
  if (bookId !== null) notes.push(`Creates spellbook #${bookId+1000}. Add it to a shop, drop, or save to learn the spell.`);
  if (edits.has(RELIC_PROFILE_ENTRY)) notes.push('Copies the base relic’s upgrade rules to the new equipment. In the Save Editor, grant it as a relic copy.');
  if (art) notes.push(art.bank ? `Uses a new sprite slot with the ${donorName} attack timing and hand anchors.` : `Uses the ${donorName} sprite and attack animation.`);
  if (art?.upload?.originalRGBA) notes.push(spriteConversionNote(art.upload));
  return {...iconPlan,files,weaponMotion,subject:spec.label,title:`Create ${spec.label} · ${name}`,
    summary:`#${kind==='commodity' ? id+1000 : id} · Based on ${donorName}${kind==='skill' ? ` · Effect #${effectId}` : ''}`,notes};
}
