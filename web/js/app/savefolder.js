// Where the editor reads saves from: automatic (Documents\My Games\Tactics Ogre Reborn),
// a folder chosen here, or --saves. Shared by the ⚙ Settings menu and the save editor page.

const ENDPOINT = '/api/save-editor/folder';

async function call(body) {
  const res = await fetch(ENDPOINT, body === undefined ? { headers: { 'X-TOR-Editor': '1' } } : {
    method: 'POST', headers: { 'X-TOR-Editor': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(child => child != null && child !== false));
  return node;
}

/**
 * The save folder setting as a block of controls. onChange(info) runs after the folder changes.
 * Returns the element; call element.refresh() to read the current setting again.
 */
export function saveFolderControl({ onChange = () => {} } = {}) {
  const root = el('div', { class: 'save-folder' });
  const state = el('div', { class: 'save-folder-state' });
  const message = el('p', { class: 'save-folder-message', role: 'status' });
  const browse = el('button', { type: 'button', title: 'Open a Windows folder window on this PC' }, 'Browse…');
  const automatic = el('button', { type: 'button', title: 'Look in Documents\\My Games\\Tactics Ogre Reborn again' }, 'Use automatic');
  const input = el('input', { type: 'text', spellcheck: 'false', placeholder: 'Paste a folder path', 'aria-label': 'Save folder path' });
  const use = el('button', { type: 'submit' }, 'Use');
  const paste = el('form', { class: 'save-folder-paste' }, input, use);
  root.append(state, el('div', { class: 'save-folder-actions' }, browse, automatic), paste, message);

  let busy = false;
  const say = (text, error = false) => { message.textContent = text; message.classList.toggle('error', error); };
  const setBusy = (on, info) => {
    busy = on;
    const locked = on || !!info?.startOption;
    for (const control of [browse, automatic, input, use]) control.disabled = locked;
    if (info && !on) automatic.disabled = !info.chosen;
  };

  function show(info) {
    const code = text => el('code', {}, text);
    const lines = [];
    if (info.startOption) {
      lines.push(el('p', {}, 'Set when the editor was started (--saves): ', code(info.startOption)));
      lines.push(el('p', { class: 'muted' }, 'Restart the editor without --saves to choose a folder here.'));
    } else if (info.chosen) {
      lines.push(el('p', {}, 'Chosen folder: ', code(info.chosen)));
      if (info.chosenMissing) lines.push(el('p', { class: 'error' }, 'This folder is missing. Choose it again or use automatic.'));
      if (info.found.length) lines.push(el('p', { class: 'muted' }, `Also found automatically: ${info.found.length} profile${info.found.length > 1 ? 's' : ''}.`));
    } else {
      lines.push(el('p', {}, 'Automatic: ', info.found.length
        ? `${info.found.length} profile${info.found.length > 1 ? 's' : ''} with saves found.`
        : 'no saves found.'));
      for (const found of info.found) lines.push(el('p', { class: 'muted' }, code(found.folder), ` · ${found.saves} save${found.saves === 1 ? '' : 's'}`));
      if (!info.found.length) lines.push(el('p', { class: 'muted' }, 'Looked in ', ...info.searched.flatMap((path, i) => [i ? ' and ' : '', code(path)]), '.'));
    }
    state.replaceChildren(...lines);
    if (!input.value && info.chosen) input.value = info.chosen;
    setBusy(false, info);
  }

  async function run(body, working) {
    if (busy) return;
    setBusy(true);
    say(working);
    try {
      const info = await call(body);
      show(info);
      if (info.cancelled) { say('No folder chosen.'); return; }
      say(info.chosen ? 'Saves are read from the chosen folder.' : 'Saves are found automatically.');
      onChange(info);
    } catch (error) {
      say(error.message, true);
      root.refresh();
    }
  }

  browse.addEventListener('click', () => run({ browse: true }, 'Choose the folder in the window that opened. If you cannot see it, click "Choose your save folder" on the taskbar.'));
  automatic.addEventListener('click', () => { input.value = ''; run({ path: null }, 'Switching to automatic…'); });
  paste.addEventListener('submit', event => { event.preventDefault(); run({ path: input.value }, 'Checking the folder…'); });
  root.refresh = async () => {
    try { show(await call()); } catch (error) { say(error.message, true); }
  };
  root.refresh();
  return root;
}
