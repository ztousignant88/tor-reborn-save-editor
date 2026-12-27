// File access through the local editor server (serve.py).

const HEADERS = { 'X-TOR-Editor': '1' };
let readApi = '/api';

/** Use installed game assets for this page, independent of the open project. */
export function useInstalledGameData() {
  readApi = '/api/save-editor/data';
}

async function check(res) {
  if (res.ok) return res;
  let message = `${res.status} ${res.statusText}`;
  try { message = (await res.json()).error || message; } catch { /* not JSON */ }
  const changed = /^Project file changed(?: in (.+?))?: (.+)$/.exec(message);
  if (changed && await acceptChangedProjectFile(changed[1], changed[2])) {
    throw new Error(`Now using ${changed[2]} as it is on disk. Try that again.`);
  }
  throw new Error(message);
}

/**
 * A project file that differs from the checksum in project.json (copied in by hand, edited by
 * another tool, restored from a backup) can be accepted as it is instead of being a dead end.
 * One question per file, however many requests hit it at once.
 */
const acceptPrompts = new Map();
function acceptChangedProjectFile(project, path) {
  const key = `${project ?? ''}|${path}`;
  if (!acceptPrompts.has(key)) {
    acceptPrompts.set(key, (async () => {
      const where = project ? `the project "${project}"` : 'the open project';
      if (!confirm(`${path} in ${where} was changed outside the editor since the project last saved it.\n\nOK: use the file as it is now on disk.\nCancel: stop here and leave everything as it is.`)) return false;
      const res = await fetch('/api/project/accept-file', { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ project: project ?? null, path }) });
      return res.ok;
    })().finally(() => setTimeout(() => acceptPrompts.delete(key), 2000)));
  }
  return acceptPrompts.get(key);
}

const q = (params) => new URLSearchParams(params).toString();

/** GET with a few retries: a dropped connection should not silently lose a file. */
async function fetchRetry(url, options, attempts = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fetch(url, options);
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 150 * i));
    }
  }
}

export const source = {
  async info() {
    return (await check(await fetch(`${readApi}/info`, { headers: HEADERS }))).json();
  },
  async list(dir) {
    return (await (await check(await fetch(`${readApi}/list?${q({ dir })}`, { headers: HEADERS }))).json()).files;
  },
  /** Read a file relative to Data/. With `max`, only the first bytes are sent. */
  async read(path, max, track = false, { mapBanners = true } = {}) {
    const params = max ? { path, max } : { path };
    if (!mapBanners) params.mapBanners = 0;
    const headers = track ? {...HEADERS, 'X-TOR-Track-File': '1'} : HEADERS;
    const res = await check(await fetchRetry(`${readApi}/file?${q(params)}`, { headers }));
    return { bytes: new Uint8Array(await res.arrayBuffer()), size: Number(res.headers.get('X-File-Size')),
      scope: res.headers.get('X-TOR-File-Scope'), revision: res.headers.get('X-TOR-File-Revision'),
      view: res.headers.get('X-TOR-Content-View') };
  },
  /**
   * The game's own version of a file the open project changed, or null when the file read
   * normally is that version already (or its original can't be found).
   */
  async readBase(path) {
    if (readApi !== '/api') return null;
    try {
      const res = await fetchRetry(`${readApi}/file-base?${q({ path })}`, { headers: HEADERS });
      return res.status === 200 ? new Uint8Array(await res.arrayBuffer()) : null;
    } catch { return null; }
  },
  /** Paths (relative to Data/) of the files the project, or without one the game folder, has a changed copy of. */
  async changedPaths(project) {
    const paths = project ? (await this.projects()).projects.find((p) => p.name === project)?.files ?? []
      : (await this.backups()).map((f) => (typeof f === 'string' ? f : f.path ?? f.name));
    return paths.map((p) => String(p).replace(/\\/g, '/'));
  },
  async readBatch(dir, names) {
    const res = await check(await fetchRetry(`${readApi}/file-batch?${q({ dir, names: JSON.stringify(names) })}`, { headers: HEADERS }));
    const bytes = new Uint8Array(await res.arrayBuffer());
    const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
    const rows = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)));
    let offset = end;
    const files = new Map(rows.map(row => {
      const start = offset;
      offset += row.length;
      return [row.name, { ...row, bytes: bytes.subarray(start, offset) }];
    }));
    if (offset !== bytes.length) throw new Error('Incomplete startup file batch');
    return files;
  },
  async write(path, bytes, options) {
    const headers = {...HEADERS};
    if (options?.scope) {
      headers['X-TOR-File-Scope'] = options.scope;
      headers['X-TOR-Original-Size'] = String(options.originalSize);
      if (options.overwrite) headers['X-TOR-Overwrite'] = options.overwrite;
      if (options.revision) headers['X-TOR-File-Revision'] = options.revision;
    } else if (options?.view) {
      headers['X-TOR-Content-View'] = options.view;
    }
    let body=bytes;
    if(options?.visualNames){
      const info=new TextEncoder().encode(JSON.stringify(options.visualNames));
      headers['X-TOR-Visual-Info-Bytes']=String(info.length);
      body=new Blob([info,bytes]);
    }
    const res = await fetch(`/api/file?${q({ path })}`, { method: 'POST', headers, body });
    if (options && res.status === 409) {
      const conflict = await res.json();
      if (conflict.overwrite) return conflict;
      throw new Error(conflict.error);
    }
    return (await check(res)).json();
  },
  async checkSave(files) {
    const res = await fetch('/api/save/check', {method:'POST', headers:{...HEADERS,'Content-Type':'application/json'},
      body:JSON.stringify({files})});
    return (await check(res)).json();
  },
  // ---- map library (editor/maps): whole maps under their own names ----
  // ---- another project's characters and files (read-only) ----
  async projectCharacters(name) {
    return (await check(await fetch(`/api/project/characters?${q({ name })}`, { headers: HEADERS }))).json();
  },
  async readProjectFile(name, path) {
    return new Uint8Array(await (await check(await fetch(`/api/project/file?${q({ name, path })}`, { headers: HEADERS }))).arrayBuffer());
  },
  async savedMaps() {
    return (await (await check(await fetch('/api/maps', { headers: HEADERS }))).json()).maps;
  },
  async readSavedMap(name) {
    return new Uint8Array(await (await check(await fetch(`/api/map?${q({ name })}`, { headers: HEADERS }))).arrayBuffer());
  },
  async writeSavedMap(name, bytes, meta, replace = false) {
    return (await check(await fetch(`/api/map?${q({ name, ...meta, replace: replace ? 1 : 0 })}`, { method: 'POST', headers: HEADERS, body: bytes }))).json();
  },
  async deleteSavedMap(name) {
    return (await check(await fetch(`/api/map/delete?${q({ name })}`, { method: 'POST', headers: HEADERS }))).json();
  },
  async menuMods() {
    return (await check(await fetch('/api/menu-mods',{headers:HEADERS}))).json();
  },
  async mapBackdrops(update) {
    const options = update ? { method: 'POST', headers: {...HEADERS, 'Content-Type': 'application/json'},
      body: JSON.stringify(update) } : {headers: HEADERS};
    return (await check(await fetch('/api/map-backdrops', options))).json();
  },
  async exportClassChange(project) {
    return (await check(await fetch(`/api/project/export-class-change?${q({project})}`, {headers:HEADERS}))).blob();
  },
  async saveMenuMods(info,settings,definitions) {
    return (await check(await fetch('/api/menu-mods',{method:'POST',headers:{...HEADERS,'Content-Type':'application/json'},body:JSON.stringify({...definitions,project:info.project??null,dataRoot:info.dataRoot,settings})}))).json();
  },
  async restrictionGroups() {
    return (await check(await fetch('/api/restriction-groups', {headers:HEADERS}))).json();
  },
  async saveRestrictionGroups(info,settings) {
    return (await check(await fetch('/api/restriction-groups',{method:'POST',headers:{...HEADERS,'Content-Type':'application/json'},body:JSON.stringify({project:info.project??null,dataRoot:info.dataRoot,settings})}))).json();
  },
  async backups() {
    return (await (await check(await fetch('/api/backups', { headers: HEADERS }))).json()).files;
  },
  /** The editor's menu loader left in the game by an earlier editor install this folder has no record of. */
  async leftoverLoader() {
    return (await (await check(await fetch('/api/backups', { headers: HEADERS }))).json()).loader ?? [];
  },
  async restore() {
    return (await check(await fetch('/api/restore', { method: 'POST', headers: HEADERS }))).json();
  },
  /** { projects: [{ name, created, saved, files, size }], open, applied: { name, at, files } | null } */
  async projects() {
    return (await check(await fetch('/api/projects', { headers: HEADERS }))).json();
  },
  /** action: new, open, saveas, merge or apply (see serve.py). */
  async applyStatus(token) {
    const res = await fetch(`/api/project/apply-status?id=${encodeURIComponent(token)}`, { headers: HEADERS, cache: 'no-store' });
    return (await check(res)).json();
  },
  async project(action, body) {
    const res = await fetch(`/api/project/${action}`, { method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await check(res)).json();
  },
};

/** Batch the small startup reads. Fall back per file if a batch or individual entry is unavailable. */
export async function loadStartupFiles(dir, files, load) {
  const batches = [];
  for (let start = 0; start < files.length; start += 96) batches.push(files.slice(start, start + 96));
  const results = await mapLimit(batches, 2, async batch => {
    const loaded = await source.readBatch(dir, batch.map(f => f.name)).catch(() => new Map());
    return mapLimit(batch, 6, f => load(f, loaded.get(f.name)));
  });
  return results.flat();
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
