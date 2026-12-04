const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');

const isWin = process.platform === 'win32';
const run = (cmd, args) =>
  new Promise(resolve =>
    execFile(cmd, args, { maxBuffer: 1e7, windowsHide: true }, (err, stdout) =>
      resolve(err ? '' : stdout)
    )
  );

const metaFile = () => path.join(app.getPath('userData'), 'hangar.json');
const backupDir = () => path.join(app.getPath('userData'), 'backups');
const defaultMeta = () => ({
  fav: {},
  pinned: {},
  last: {},
  manual: [],
  play: {},
  hidden: [],
  custom: {},
  collections: [],
  settings: {}
});

function readMeta() {
  const d = defaultMeta();
  try {
    const raw = JSON.parse(fs.readFileSync(metaFile(), 'utf8'));
    const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
    return {
      ...d,
      ...raw,
      fav: isObj(raw.fav) ? raw.fav : {},
      pinned: isObj(raw.pinned) ? raw.pinned : {},
      last: isObj(raw.last) ? raw.last : {},
      manual: Array.isArray(raw.manual) ? raw.manual : [],
      play: isObj(raw.play) ? raw.play : {},
      hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
      custom: isObj(raw.custom) ? raw.custom : {},
      collections: Array.isArray(raw.collections) ? raw.collections : [],
      settings: isObj(raw.settings) ? raw.settings : {}
    };
  } catch {
    return d;
  }
}

function writeMeta(meta) {
  const file = metaFile();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function runAutoBackup(reason = 'auto') {
  try {
    const src = metaFile();
    if (!fs.existsSync(src)) return null;
    const dir = backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const out = path.join(dir, `hangar-${reason}-${stamp}.json`);
    fs.copyFileSync(src, out);
    const files = fs
      .readdirSync(dir)
      .filter(f => f.startsWith('hangar-') && f.endsWith('.json'))
      .sort();
    for (const old of files.slice(0, Math.max(0, files.length - 15))) {
      try { fs.unlinkSync(path.join(dir, old)); } catch {}
    }
    return out;
  } catch {
    return null;
  }
}

function findMainExe(dir) {
  if (!dir || !fs.existsSync(dir)) return '';
  try {
    const files = fs
      .readdirSync(dir)
      .filter(f => f.toLowerCase().endsWith('.exe') && !/unins|setup|redist|crash|launcher|helper/i.test(f))
      .map(f => ({ full: path.join(dir, f), size: fs.statSync(path.join(dir, f)).size }))
      .sort((a, b) => b.size - a.size);
    return files[0]?.full || '';
  } catch {
    return '';
  }
}

function parseArgsString(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const matches = raw.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  return matches.map(s => s.replace(/^"|"$/g, ''));
}

function checkGameExists(g) {
  if (!g) return true;
  if (g.exe) {
    const abs = path.isAbsolute(g.exe) ? g.exe : path.join(g.cwd || '', g.exe);
    if (!fs.existsSync(abs)) return false;
  }
  if (g.cwd && !g.uri && !fs.existsSync(g.cwd)) return false;
  return true;
}

function readSteamPlaytimes(steamRoots) {
  const times = {};
  for (const r of steamRoots) {
    const ud = path.join(r, 'userdata');
    let users = [];
    try { users = fs.readdirSync(ud); } catch { continue; }
    for (const u of users) {
      const cfg = path.join(ud, u, 'config', 'localconfig.vdf');
      if (!fs.existsSync(cfg)) continue;
      try {
        const txt = fs.readFileSync(cfg, 'utf8');
        for (const m of txt.matchAll(/"(\d+)"\s*\{[^{}]*?"Playtime"\s*"(\d+)"/gi)) {
          const mins = parseInt(m[2], 10) || 0;
          if (mins > 0) {
            times['steam:' + m[1]] = Math.max(times['steam:' + m[1]] || 0, mins * 60);
          }
        }
      } catch {}
    }
  }
  return times;
}

async function scanSteam() {
  const roots = [];
  if (isWin) {
    const o = await run('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']);
    const m = o.match(/SteamPath\s+REG_SZ\s+(.+)/);
    if (m) roots.push(m[1].trim());
    roots.push('C:\\Program Files (x86)\\Steam');
  } else {
    roots.push(
      path.join(os.homedir(), 'Library/Application Support/Steam'),
      path.join(os.homedir(), '.steam/steam'),
      path.join(os.homedir(), '.local/share/Steam')
    );
  }

  const libs = new Map();
  const validRoots = [];
  for (const r of roots) {
    if (!fs.existsSync(path.join(r, 'steamapps'))) continue;
    const resolved = path.resolve(r);
    validRoots.push(resolved);
    libs.set(resolved.toLowerCase(), resolved);
    try {
      const v = fs.readFileSync(path.join(r, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of v.matchAll(/"path"\s+"([^"]+)"/g)) {
        const p = path.resolve(m[1].replace(/\\\\/g, '\\'));
        libs.set(p.toLowerCase(), p);
      }
    } catch {}
  }

  const steamPlay = readSteamPlaytimes(validRoots);
  const out = [];

  for (const l of libs.values()) {
    const d = path.join(l, 'steamapps');
    let fl = [];
    try { fl = fs.readdirSync(d); } catch { continue; }
    for (const f of fl) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      let t = '';
      try { t = fs.readFileSync(path.join(d, f), 'utf8'); } catch { continue; }
      const g = k => (t.match(new RegExp('"' + k + '"\\s+"([^"]*)"')) || [])[1];
      const id = g('appid');
      const name = g('name');
      const installDir = g('installdir');
      if (!id || !name || /Steamworks|Proton|Steam Linux Runtime/i.test(name)) continue;
      out.push({
        id: 'steam:' + id,
        store: 'Steam',
        name,
        cwd: installDir ? path.join(d, 'common', installDir) : '',
        detectedPlay: steamPlay['steam:' + id] || 0,
        uri: 'steam://rungameid/' + id,
        cover: `https://cdn.akamai.steamstatic.com/steam/apps/${id}/library_600x900.jpg`,
        fallbackCovers: [
          `https://cdn.akamai.steamstatic.com/steam/apps/${id}/library_hero.jpg`,
          `https://cdn.akamai.steamstatic.com/steam/apps/${id}/header.jpg`
        ]
      });
    }
  }
  return out;
}

async function scanEpic() {
  const d = isWin
    ? 'C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests'
    : path.join(os.homedir(), 'Library/Application Support/Epic/EpicGamesLauncher/Data/Manifests');
  let fl = [];
  try { fl = fs.readdirSync(d); } catch { return []; }
  const out = [];
  for (const f of fl) {
    if (!f.endsWith('.item')) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
      if (!j.DisplayName || (j.AppCategories && !j.AppCategories.includes('games'))) continue;
      out.push({
        id: 'epic:' + j.AppName,
        store: 'Epic',
        name: j.DisplayName,
        cwd: j.InstallLocation || '',
        exeHint: j.LaunchExecutable ? path.basename(j.LaunchExecutable) : '',
        uri: `com.epicgames.launcher://apps/${j.CatalogNamespace}%3A${j.CatalogItemId}%3A${j.AppName}?action=launch&silent=true`
      });
    } catch {}
  }
  return out;
}

async function scanGog() {
  if (!isWin) return [];
  const o = await run('reg', ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', '/s']);
  const out = [];
  for (const b of o.split(/\r?\n(?=HKEY)/)) {
    const v = k => ((b.match(new RegExp('^\\s*' + k + '\\s+REG_SZ\\s+(.+)', 'm')) || [])[1] || '').trim();
    const id = v('gameID'), name = v('gameName'), exe = v('exe');
    if (id && name && exe) out.push({ id: 'gog:' + id, store: 'GOG', name, exe, cwd: v('path') });
  }
  return out;
}

async function scanXbox() {
  if (!isWin) return [];
  const o = await run('powershell', [
    '-NoProfile',
    '-Command',
    "Get-AppxPackage | Where-Object {$_.InstallLocation -like '*XboxGames*'} | Select-Object PackageFamilyName,InstallLocation | ConvertTo-Json"
  ]);
  let a;
  try { a = JSON.parse(o); } catch { return []; }
  if (!a) return [];
  if (!Array.isArray(a)) a = [a];
  return a
    .filter(p => p && p.PackageFamilyName && p.InstallLocation)
    .map(p => {
      let appId = 'Game';
      try {
        const x = fs.readFileSync(path.join(p.InstallLocation, 'appxmanifest.xml'), 'utf8');
        appId = (x.match(/<Application[^>]*\sId="([^"]+)"/) || [])[1] || 'Game';
      } catch {}
      const name = ((p.InstallLocation.match(/XboxGames[\\/]([^\\/]+)/) || [])[1] || p.PackageFamilyName).replace(/_/g, ' ');
      return {
        id: 'xbox:' + p.PackageFamilyName,
        store: 'Xbox',
        name,
        cwd: p.InstallLocation,
        xbox: `shell:AppsFolder\\${p.PackageFamilyName}!${appId}`
      };
    });
}

async function scanUbisoft() {
  if (!isWin) return [];
  const o = await run('reg', ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', '/s']);
  const out = [];
  for (const b of o.split(/\r?\n(?=HKEY)/)) {
    const idMatch = b.match(/Installs\\(\d+)/i);
    if (!idMatch) continue;
    const id = idMatch[1];
    const dirMatch = b.match(/InstallDir\s+REG_SZ\s+(.+)/i);
    const dir = dirMatch ? dirMatch[1].trim().replace(/\//g, '\\') : '';
    if (!dir || !fs.existsSync(dir)) continue;
    const name = path.basename(dir.replace(/[\\/]+$/, '')) || `Ubisoft #${id}`;
    out.push({ id: 'ubisoft:' + id, store: 'Ubisoft', name, cwd: dir, uri: `uplay://launch/${id}/0` });
  }
  return out;
}

async function scanEa() {
  if (!isWin) return [];
  const base = 'C:\\ProgramData\\EA Desktop';
  const out = [];
  const walk = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.mfst')) {
        try {
          const params = new URLSearchParams(fs.readFileSync(full, 'utf8').replace(/^\?/, ''));
          const dip = params.get('dipinstallpath') || '';
          const id = params.get('id') || path.basename(ent.name, '.mfst');
          if (!dip || !fs.existsSync(dip)) continue;
          const name = path.basename(dip.replace(/[\\/]+$/, ''));
          out.push({
            id: 'ea:' + id,
            store: 'EA App',
            name,
            cwd: dip,
            uri: `origin2://game/launch?offerIds=${encodeURIComponent(id)}`
          });
        } catch {}
      }
    }
  };
  walk(base);
  return out;
}

async function scanBattlenet() {
  if (!isWin) return [];
  const CODES = {
    'World of Warcraft': 'WoW',
    'Diablo IV': 'Fen',
    'Diablo III': 'D3',
    'Diablo II: Resurrected': 'OSI',
    'Overwatch 2': 'Pro',
    'Overwatch': 'Pro',
    'Hearthstone': 'WTCG',
    'StarCraft II': 'S2',
    'StarCraft': 'S1',
    'Heroes of the Storm': 'Hero',
    'Warcraft III': 'W3',
    'Call of Duty': 'AUKS'
  };
  const o = await run('reg', ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s']);
  const out = [];
  for (const b of o.split(/\r?\n(?=HKEY)/)) {
    const v = k => ((b.match(new RegExp('^\\s*' + k + '\\s+REG_SZ\\s+(.+)', 'm')) || [])[1] || '').trim();
    const pub = v('Publisher'), name = v('DisplayName'), loc = v('InstallLocation');
    if (!/Blizzard|Activision/i.test(pub) || !name || /Battle\.net/i.test(name)) continue;
    const code = Object.entries(CODES).find(([k]) => name.toLowerCase().includes(k.toLowerCase()))?.[1];
    out.push({
      id: 'bnet:' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      store: 'Battle.net',
      name,
      cwd: loc,
      uri: code ? `battlenet://${code}` : '',
      exe: !code && loc ? findMainExe(loc) : ''
    });
  }
  return out;
}

async function scanRiot() {
  const cfgPath = isWin
    ? 'C:\\ProgramData\\Riot Games\\RiotClientInstalls.json'
    : path.join(os.homedir(), 'Library/Application Support/Riot Games/RiotClientInstalls.json');
  if (!fs.existsSync(cfgPath)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const client = j.rc_default || j.rc_live;
    if (!client || !fs.existsSync(client)) return [];
    const riotRoot = path.dirname(path.dirname(client));
    const products = [
      { id: 'valorant', name: 'VALORANT', folder: 'VALORANT' },
      { id: 'league_of_legends', name: 'League of Legends', folder: 'League of Legends' },
      { id: 'bacon', name: 'Legends of Runeterra', folder: 'LoR' }
    ];
    return products
      .filter(p => fs.existsSync(path.join(riotRoot, p.folder)))
      .map(p => ({
        id: 'riot:' + p.id,
        store: 'Riot',
        name: p.name,
        cwd: path.join(riotRoot, p.folder),
        exe: client,
        args: [`--launch-product=${p.id}`, '--launch-patchline=live']
      }));
  } catch {
    return [];
  }
}

async function scanAmazonAndItch() {
  const out = [];
  if (isWin) {
    const o = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s']);
    for (const b of o.split(/\r?\n(?=HKEY)/)) {
      const v = k => ((b.match(new RegExp('^\\s*' + k + '\\s+REG_SZ\\s+(.+)', 'm')) || [])[1] || '').trim();
      const pub = v('Publisher'), name = v('DisplayName'), loc = v('InstallLocation');
      if (/Amazon/i.test(pub) && name && loc && !/Amazon Games/i.test(name)) {
        const exe = findMainExe(loc);
        if (exe) out.push({ id: 'amazon:' + name, store: 'Amazon', name, cwd: loc, exe });
      }
    }
  }
  const itchApps = isWin
    ? path.join(process.env.APPDATA || '', 'itch', 'apps')
    : path.join(os.homedir(), 'Library/Application Support/itch/apps');
  if (fs.existsSync(itchApps)) {
    try {
      for (const dirName of fs.readdirSync(itchApps)) {
        const full = path.join(itchApps, dirName);
        if (!fs.statSync(full).isDirectory()) continue;
        const exe = findMainExe(full);
        if (exe) out.push({ id: 'itch:' + dirName, store: 'Itch.io', name: dirName.replace(/[-_]+/g, ' '), cwd: full, exe });
      }
    } catch {}
  }
  return out;
}

let mainWin;
const runningGames = new Map();

function emitGameState(id, running) {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('gameState', {
      id,
      running,
      runningIds: [...runningGames.keys()]
    });
  }
}

function setGameRunning(gameId, running, startedAt = Date.now(), pid = null, game = null, graceMs = 25000) {
  if (running) {
    const prev = runningGames.get(gameId);
    runningGames.set(gameId, {
      startedAt: prev?.startedAt || startedAt,
      graceUntil: prev?.graceUntil || (Date.now() + graceMs),
      pid: pid ?? prev?.pid ?? null,
      game: game || prev?.game || null
    });
  } else {
    runningGames.delete(gameId);
  }
  emitGameState(gameId, running);
}

function recordSession(gameId, startedAt) {
  const info = runningGames.get(gameId);
  const tStart = info?.startedAt || startedAt;
  setGameRunning(gameId, false);

  const meta = readMeta();
  if (meta.settings.restoreOnExit && mainWin && !mainWin.isDestroyed() && mainWin.isMinimized()) {
    mainWin.restore();
  }

  const elapsed = Math.max(0, Math.round((Date.now() - tStart) / 1000));
  if (elapsed < 3) return;
  meta.play[gameId] = (Number(meta.play[gameId]) || 0) + elapsed;
  writeMeta(meta);

  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('playUpdated', { id: gameId, added: elapsed, total: meta.play[gameId] });
  }
}

async function isGameProcessRunning(game) {
  if (!isWin || !game) return false;
  const targetDir = (game.cwd || (game.exe ? path.dirname(game.exe) : '')).toLowerCase();
  const exeHint = (game.exeHint || (game.exe ? path.basename(game.exe) : '')).toLowerCase();
  if (!targetDir && !exeHint) return false;

  const ps = targetDir
    ? `Get-Process | Where-Object { $_.Path -and $_.Path.ToLower().StartsWith('${targetDir.replace(/'/g, "''")}') } | Select-Object -First 1 -ExpandProperty Id`
    : `Get-Process | Where-Object { $_.ProcessName -eq '${exeHint.replace(/\.exe$/i, '').replace(/'/g, "''")}' } | Select-Object -First 1 -ExpandProperty Id`;
  const out = await run('powershell', ['-NoProfile', '-Command', ps]);
  return out.trim().length > 0;
}

async function trackExternalGame(game) {
  if (!isWin) {
    setTimeout(() => {
      if (runningGames.has(game.id)) setGameRunning(game.id, false);
    }, 30000);
    return;
  }

  let seen = false;
  let startedAt = Date.now();
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 3000));
    if (!runningGames.has(game.id)) return;
    if (await isGameProcessRunning(game)) {
      seen = true;
      startedAt = Date.now();
      setGameRunning(game.id, true, startedAt, null, game, 0);
      break;
    }
  }

  if (!seen) {
    setGameRunning(game.id, false);
    return;
  }

  const timer = setInterval(async () => {
    if (!runningGames.has(game.id)) {
      clearInterval(timer);
      return;
    }
    if (!(await isGameProcessRunning(game))) {
      clearInterval(timer);
      recordSession(game.id, startedAt);
    }
  }, 5000);
}

ipcMain.handle('scan', async () => {
  const m = readMeta();
  const scanners = [
    scanSteam, scanEpic, scanGog, scanXbox,
    scanUbisoft, scanEa, scanBattlenet, scanRiot, scanAmazonAndItch
  ];
  const detected = (await Promise.all(scanners.map(fn => fn().catch(() => [])))).flat();
  const combined = detected.concat(m.manual.map(g => ({ ...g, store: 'Manuel' })));

  const seen = new Set();
  const games = combined
    .filter(g => g && g.id && g.name && !seen.has(g.id) && seen.add(g.id))
    .map(g => {
      const c = m.custom[g.id] || {};
      const basePlay = Number(m.play[g.id]) || 0;
      const detectedPlay = Number(g.detectedPlay) || 0;
      const item = {
        ...g,
        originalName: g.name,
        name: c.name || g.name,
        cover: c.cover !== undefined ? c.cover : g.cover,
        args: c.args || g.args || '',
        tags: Array.isArray(c.tags) ? c.tags : [],
        collections: Array.isArray(c.collections) ? c.collections : [],
        gamepad: !!c.gamepad,
        note: typeof c.note === 'string' ? c.note : '',
        status: typeof c.status === 'string' ? c.status : '',
        rating: Number(c.rating) || 0,
        fav: !!m.fav[g.id],
        pinned: !!m.pinned[g.id],
        last: Number(m.last[g.id]) || 0,
        play: Math.max(basePlay, detectedPlay),
        hidden: m.hidden.includes(g.id)
      };
      item.missing = !checkGameExists(item);
      return item;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  const now = Date.now();
  for (const [activeId, info] of [...runningGames.entries()]) {
    if (info?.graceUntil && now < info.graceUntil) continue;
    const found = games.find(x => x.id === activeId);
    if (!found) {
      runningGames.delete(activeId);
    } else if (isWin && (found.cwd || found.exe) && !(await isGameProcessRunning(found))) {
      runningGames.delete(activeId);
    }
  }

  return {
    games,
    settings: m.settings,
    collections: m.collections,
    runningIds: [...runningGames.keys()]
  };
});

ipcMain.handle('launch', async (_, g) => {
  if (!g || typeof g !== 'object' || !g.id) return { ok: false };
  const t0 = Date.now();
  setGameRunning(g.id, true, t0, null, g, 25000);

  const detach = (cmd, args, opts = {}, trackExit = false) => {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', ...opts });
    if (p.pid) setGameRunning(g.id, true, t0, p.pid, g, 25000);
    p.on('error', () => setGameRunning(g.id, false));
    if (trackExit) p.on('exit', () => recordSession(g.id, t0));
    p.unref();
  };

  if (typeof g.uri === 'string' && g.uri) {
    await shell.openExternal(g.uri);
    trackExternalGame(g);
  } else if (typeof g.xbox === 'string' && g.xbox) {
    detach('explorer.exe', [g.xbox]);
    trackExternalGame(g);
  } else if (typeof g.exe === 'string' && g.exe) {
    const exe = path.isAbsolute(g.exe) ? g.exe : path.join(g.cwd || '', g.exe);
    const args = Array.isArray(g.args) ? g.args : parseArgsString(g.args);
    detach(exe, args, { cwd: g.cwd || path.dirname(exe) }, true);
  } else {
    setTimeout(() => {
      if (runningGames.has(g.id)) setGameRunning(g.id, false);
    }, 25000);
  }

  const m = readMeta();
  m.last[g.id] = Date.now();
  writeMeta(m);
  if (m.settings.minimize && mainWin && !mainWin.isDestroyed()) mainWin.minimize();
  return { ok: true };
});

ipcMain.handle('stopGame', async (_, g) => {
  const id = typeof g === 'string' ? g : g?.id;
  if (!id) return false;

  const active = runningGames.get(id);
  const startedAt = active?.startedAt || Date.now();
  const game = typeof g === 'object' && g ? g : active?.game || { id };

  runningGames.delete(id);

  if (isWin) {
    const targetDir = (game.cwd || (game.exe ? path.dirname(game.exe) : '')).toLowerCase();
    const exeHint = (game.exeHint || (game.exe ? path.basename(game.exe) : '')).toLowerCase();

    if (targetDir) {
      await run('powershell', [
        '-NoProfile',
        '-Command',
        `Get-Process | Where-Object { $_.Path -and $_.Path.ToLower().StartsWith('${targetDir.replace(/'/g, "''")}') } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }`
      ]);
    }
    if (exeHint) {
      const procName = exeHint.replace(/\.exe$/i, '').replace(/'/g, "''");
      await run('powershell', [
        '-NoProfile',
        '-Command',
        `Get-Process -Name '${procName}' -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }`
      ]);
    }
    if (active?.pid) {
      await run('powershell', [
        '-NoProfile',
        '-Command',
        `Stop-Process -Id ${Number(active.pid)} -Force -ErrorAction SilentlyContinue`
      ]);
    }
  } else if (active?.pid) {
    try { process.kill(active.pid, 'SIGTERM'); } catch {}
  }

  emitGameState(id, false);

  const m = readMeta();
  if (m.settings.restoreOnExit && mainWin && !mainWin.isDestroyed() && mainWin.isMinimized()) {
    mainWin.restore();
  }
  const elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  if (elapsed >= 3) {
    m.play[id] = (Number(m.play[id]) || 0) + elapsed;
    writeMeta(m);
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('playUpdated', { id, added: elapsed, total: m.play[id] });
    }
  }
  return true;
});

ipcMain.handle('setFullscreen', (_, flag) => {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.setFullScreen(!!flag);
  }
});

ipcMain.handle('fav', (_, id) => {
  if (typeof id !== 'string' || !id) return;
  const m = readMeta();
  m.fav[id] = !m.fav[id];
  writeMeta(m);
});

ipcMain.handle('pin', (_, id) => {
  if (typeof id !== 'string' || !id) return;
  const m = readMeta();
  m.pinned[id] = !m.pinned[id];
  writeMeta(m);
});

ipcMain.handle('hide', (_, id, on) => {
  if (typeof id !== 'string' || !id) return;
  const m = readMeta();
  m.hidden = m.hidden.filter(x => x !== id);
  if (on) m.hidden.push(id);
  writeMeta(m);
});

ipcMain.handle('updateGame', (_, id, patch) => {
  if (typeof id !== 'string' || !id || !patch || typeof patch !== 'object') return;
  const m = readMeta();
  if (patch.play !== undefined) {
    m.play[id] = Math.max(0, Math.round(Number(patch.play) || 0));
  }
  const next = { ...(m.custom[id] || {}) };
  for (const key of ['name', 'cover', 'args', 'note', 'status']) {
    if (key in patch) {
      const val = typeof patch[key] === 'string' ? patch[key].trim() : '';
      if (val) next[key] = val;
      else delete next[key];
    }
  }
  if ('gamepad' in patch) {
    if (patch.gamepad) next.gamepad = true;
    else delete next.gamepad;
  }
  if ('rating' in patch) {
    const r = Math.min(5, Math.max(0, Math.round(Number(patch.rating) || 0)));
    if (r > 0) next.rating = r;
    else delete next.rating;
  }
  if ('tags' in patch) {
    const tags = Array.isArray(patch.tags)
      ? [...new Set(patch.tags.map(t => String(t).trim()).filter(Boolean))]
      : [];
    if (tags.length) next.tags = tags;
    else delete next.tags;
  }
  if ('collections' in patch) {
    const cols = Array.isArray(patch.collections)
      ? [...new Set(patch.collections.map(c => String(c).trim()).filter(Boolean))]
      : [];
    if (cols.length) next.collections = cols;
    else delete next.collections;
  }
  if (Object.keys(next).length) m.custom[id] = next;
  else delete m.custom[id];
  writeMeta(m);
});

ipcMain.handle('pickCover', async () => {
  const r = await dialog.showOpenDialog(mainWin, {
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
  });
  if (r.canceled || !r.filePaths?.length) return '';
  const buf = fs.readFileSync(r.filePaths[0]);
  const ext = path.extname(r.filePaths[0]).slice(1).toLowerCase() || 'png';
  const mime = ext === 'jpg' ? 'jpeg' : ext;
  return `data:image/${mime};base64,${buf.toString('base64')}`;
});

ipcMain.handle('saveSettings', (_, s) => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return;
  const m = readMeta();
  if (Array.isArray(s.collections)) {
    m.collections = [...new Set(s.collections.map(c => String(c).trim()).filter(Boolean))];
  }
  const { collections: _ignored, ...rest } = s;
  m.settings = { ...m.settings, ...rest };
  writeMeta(m);
});

ipcMain.handle('addManual', async () => {
  const r = await dialog.showOpenDialog(mainWin, {
    properties: ['openFile', 'multiSelections'],
    filters: isWin ? [{ name: 'Programmes', extensions: ['exe', 'lnk', 'bat'] }] : []
  });
  if (r.canceled || !r.filePaths?.length) return 0;
  const m = readMeta();
  let added = 0;
  for (const p of r.filePaths) {
    if (!m.manual.some(g => g.exe === p)) {
      m.manual.push({ id: 'manual:' + p, name: path.basename(p, path.extname(p)), exe: p });
      added++;
    }
  }
  if (added) writeMeta(m);
  return added;
});

ipcMain.handle('addFolder', async () => {
  const r = await dialog.showOpenDialog(mainWin, { properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths?.length) return 0;
  const root = r.filePaths[0];
  const m = readMeta();
  let added = 0;
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(root, entry.name);
      const exe = findMainExe(sub);
      if (exe && !m.manual.some(g => g.exe === exe)) {
        m.manual.push({ id: 'manual:' + exe, name: entry.name, exe, cwd: sub });
        added++;
      }
    }
  } catch {}
  if (added) writeMeta(m);
  return added;
});

ipcMain.handle('cloneGame', (_, g) => {
  if (!g || typeof g !== 'object' || !g.id) return false;
  const m = readMeta();
  m.manual.push({
    id: `manual:clone:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    name: `${g.name} (Copie)`,
    exe: g.exe || '',
    uri: g.uri || '',
    xbox: g.xbox || '',
    cwd: g.cwd || '',
    cover: g.cover || '',
    args: g.args || ''
  });
  writeMeta(m);
  return true;
});

ipcMain.handle('remove', (_, id) => {
  if (typeof id !== 'string' || !id) return;
  const m = readMeta();
  m.manual = m.manual.filter(g => g.id !== id);
  writeMeta(m);
});

ipcMain.handle('openFolder', async (_, g) => {
  if (!g || typeof g !== 'object') return false;
  let target = '';
  if (typeof g.cwd === 'string' && g.cwd && fs.existsSync(g.cwd)) {
    target = g.cwd;
  } else if (typeof g.exe === 'string' && g.exe) {
    const abs = path.isAbsolute(g.exe) ? g.exe : path.join(g.cwd || '', g.exe);
    if (fs.existsSync(abs)) target = path.dirname(abs);
  }
  if (!target) return false;
  await shell.openPath(target);
  return true;
});

ipcMain.handle('exportMeta', async () => {
  const r = await dialog.showSaveDialog(mainWin, {
    defaultPath: 'hangar-sauvegarde.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(readMeta(), null, 2), 'utf8');
  return true;
});

ipcMain.handle('importMeta', async () => {
  const r = await dialog.showOpenDialog(mainWin, {
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (r.canceled || !r.filePaths?.length) return false;
  try {
    runAutoBackup('pre-import');
    const data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    writeMeta({ ...defaultMeta(), ...data });
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('autoBackup', (_, reason) => !!runAutoBackup(reason || 'manual'));

setInterval(() => runAutoBackup('periodic'), 30 * 60 * 1000);

app.whenReady().then(() => {
  runAutoBackup('startup');
  mainWin = new BrowserWindow({
    width: 1280,
    height: 820,
    backgroundColor: '#0c0f17',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWin.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => app.quit());