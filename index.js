const express = require('express');
const http = require('http');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
app.use(cors());
app.use(express.json());

const DB_PATH = path.join(__dirname, 'db.json');
const defaultDb = () => ({
  users: {},       // username -> { username, hash, salt, friends: [], incoming: [], outgoing: [], playing: '' }
  messages: {}     // convKey ("u1__u2") -> [ { id, from, to, text, at } ]
});

function loadDb() {
  try {
    return { ...defaultDb(), ...JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) };
  } catch {
    return defaultDb();
  }
}

function saveDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, user) {
  const candidate = crypto.scryptSync(password, user.salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(user.hash, 'hex'));
}

const sessions = new Map(); // token -> username
const onlineSockets = new Map(); // username -> Set<WebSocket>

function convKey(a, b) {
  return [a.toLowerCase(), b.toLowerCase()].sort().join('__');
}

function pushToUser(username, payload) {
  const set = onlineSockets.get(username.toLowerCase());
  if (!set) return;
  const raw = JSON.stringify(payload);
  for (const ws of set) {
    if (ws.readyState === 1) ws.send(raw);
  }
}

function buildUserSnapshot(username, db) {
  const u = db.users[username.toLowerCase()];
  if (!u) return null;
  const friends = (u.friends || []).map(fName => {
    const f = db.users[fName.toLowerCase()];
    const isOnline = !!(onlineSockets.get(fName.toLowerCase())?.size);
    return {
      username: f?.username || fName,
      online: isOnline,
      playing: isOnline ? (f?.playing || '') : ''
    };
  });
  return {
    username: u.username,
    friends,
    incoming: u.incoming || [],
    outgoing: u.outgoing || []
  };
}

function authMiddleware(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const username = sessions.get(token);
  if (!username) return res.status(401).json({ error: 'Session expirée ou invalide' });
  req.username = username;
  next();
}

// Inscription
app.post('/api/register', (req, res) => {
  const pseudo = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[a-zA-Z0-9_-]{3,20}$/.test(pseudo)) {
    return res.status(400).json({ error: 'Pseudo : 3 à 20 caractères (lettres, chiffres, _ ou -)' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Mot de passe : 6 caractères minimum' });
  }

  const db = loadDb();
  const key = pseudo.toLowerCase();
  if (db.users[key]) {
    return res.status(409).json({ error: 'Ce pseudo est déjà pris' });
  }

  const { salt, hash } = hashPassword(password);
  db.users[key] = {
    username: pseudo,
    salt,
    hash,
    friends: [],
    incoming: [],
    outgoing: [],
    playing: ''
  };
  saveDb(db);

  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, pseudo);
  res.json({ token, profile: buildUserSnapshot(pseudo, db) });
});

// Connexion
app.post('/api/login', (req, res) => {
  const pseudo = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const db = loadDb();
  const u = db.users[pseudo.toLowerCase()];
  if (!u || !verifyPassword(password, u)) {
    return res.status(401).json({ error: 'Pseudo ou mot de passe incorrect' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, u.username);
  res.json({ token, profile: buildUserSnapshot(u.username, db) });
});

// Profil & amis
app.get('/api/me', authMiddleware, (req, res) => {
  const db = loadDb();
  res.json({ profile: buildUserSnapshot(req.username, db) });
});

// Mettre à jour le jeu en cours
app.post('/api/presence', authMiddleware, (req, res) => {
  const db = loadDb();
  const u = db.users[req.username.toLowerCase()];
  if (!u) return res.status(404).end();
  u.playing = String(req.body?.playing || '').trim();
  saveDb(db);
  for (const f of u.friends || []) {
    pushToUser(f, { type: 'friends_updated' });
  }
  res.json({ ok: true });
});

// Envoyer une demande d'ami
app.post('/api/friends/request', authMiddleware, (req, res) => {
  const targetName = String(req.body?.username || '').trim();
  if (!targetName) return res.status(400).json({ error: 'Pseudo requis' });
  if (targetName.toLowerCase() === req.username.toLowerCase()) {
    return res.status(400).json({ error: 'Vous ne pouvez pas vous ajouter vous-même' });
  }

  const db = loadDb();
  const me = db.users[req.username.toLowerCase()];
  const target = db.users[targetName.toLowerCase()];
  if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });

  if ((me.friends || []).some(x => x.toLowerCase() === target.username.toLowerCase())) {
    return res.status(409).json({ error: 'Déjà dans votre liste d’amis' });
  }
  if ((me.outgoing || []).some(x => x.toLowerCase() === target.username.toLowerCase())) {
    return res.status(409).json({ error: 'Demande déjà envoyée' });
  }

  me.outgoing = [...new Set([...(me.outgoing || []), target.username])];
  target.incoming = [...new Set([...(target.incoming || []), me.username])];
  saveDb(db);

  pushToUser(target.username, { type: 'friends_updated' });
  res.json({ ok: true, profile: buildUserSnapshot(me.username, db) });
});

// Accepter ou refuser une demande
app.post('/api/friends/respond', authMiddleware, (req, res) => {
  const requesterName = String(req.body?.username || '').trim();
  const accept = !!req.body?.accept;
  const db = loadDb();
  const me = db.users[req.username.toLowerCase()];
  const other = db.users[requesterName.toLowerCase()];
  if (!me || !other) return res.status(404).json({ error: 'Utilisateur introuvable' });

  me.incoming = (me.incoming || []).filter(x => x.toLowerCase() !== other.username.toLowerCase());
  other.outgoing = (other.outgoing || []).filter(x => x.toLowerCase() !== me.username.toLowerCase());

  if (accept) {
    me.friends = [...new Set([...(me.friends || []), other.username])];
    other.friends = [...new Set([...(other.friends || []), me.username])];
  }
  saveDb(db);

  pushToUser(other.username, { type: 'friends_updated' });
  res.json({ ok: true, profile: buildUserSnapshot(me.username, db) });
});

// Retirer un ami
app.post('/api/friends/remove', authMiddleware, (req, res) => {
  const friendName = String(req.body?.username || '').trim();
  const db = loadDb();
  const me = db.users[req.username.toLowerCase()];
  const other = db.users[friendName.toLowerCase()];
  if (!me) return res.status(404).end();

  me.friends = (me.friends || []).filter(x => x.toLowerCase() !== friendName.toLowerCase());
  if (other) {
    other.friends = (other.friends || []).filter(x => x.toLowerCase() !== me.username.toLowerCase());
  }
  saveDb(db);

  if (other) pushToUser(other.username, { type: 'friends_updated' });
  res.json({ ok: true, profile: buildUserSnapshot(me.username, db) });
});

// Historique chat avec un ami
app.get('/api/chat/:friend', authMiddleware, (req, res) => {
  const friend = String(req.params.friend || '').trim();
  const db = loadDb();
  const key = convKey(req.username, friend);
  res.json({ messages: (db.messages[key] || []).slice(-100) });
});

// Envoyer un message
app.post('/api/chat/:friend', authMiddleware, (req, res) => {
  const friend = String(req.params.friend || '').trim();
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Message vide' });
  if (text.length > 1000) return res.status(400).json({ error: 'Message trop long' });

  const db = loadDb();
  const me = db.users[req.username.toLowerCase()];
  const other = db.users[friend.toLowerCase()];
  if (!other || !(me.friends || []).some(x => x.toLowerCase() === other.username.toLowerCase())) {
    return res.status(403).json({ error: 'Vous devez être amis pour discuter' });
  }

  const msg = {
    id: crypto.randomUUID(),
    from: me.username,
    to: other.username,
    text,
    at: Date.now()
  };

  const key = convKey(me.username, other.username);
  db.messages[key] = [...(db.messages[key] || []).slice(-199), msg];
  saveDb(db);

  pushToUser(me.username, { type: 'chat_message', peer: other.username, message: msg });
  pushToUser(other.username, { type: 'chat_message', peer: me.username, message: msg });
  res.json({ ok: true, message: msg });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const token = url.searchParams.get('token') || '';
  const username = sessions.get(token);
  if (!username) {
    ws.close(4001, 'Unauthorized');
    return;
  }

  const key = username.toLowerCase();
  if (!onlineSockets.has(key)) onlineSockets.set(key, new Set());
  onlineSockets.get(key).add(ws);

  const db = loadDb();
  for (const f of db.users[key]?.friends || []) {
    pushToUser(f, { type: 'friends_updated' });
  }

  ws.on('close', () => {
    const set = onlineSockets.get(key);
    if (set) {
      set.delete(ws);
      if (!set.size) onlineSockets.delete(key);
    }
    const d2 = loadDb();
    for (const f of d2.users[key]?.friends || []) {
      pushToUser(f, { type: 'friends_updated' });
    }
  });
});

const PORT = process.env.PORT || 3840;
server.listen(PORT, () => console.log(`Serveur social Hangar actif sur http://localhost:${PORT}`));