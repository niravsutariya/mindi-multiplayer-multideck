//Required files call up
var express = require("express");
var path = require("path");
var fs = require("fs");
var socket = require("socket.io");
var app = express();
const bodyParser = require("body-parser");
const http = require("http");
//Settingup the environment variables
app.use(express.static(path.join(__dirname, "public")));
app.use(bodyParser.urlencoded({ extended: false }));
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");
app.use(bodyParser.json());
const server = http.createServer(app);
const io = socket(server);

//Game settings
var MIN_PLAYERS = 4;
var MAX_PLAYERS = 12;
var MIN_DECKS = 1;
var MAX_DECKS = 8;
//Trump (hukam) modes: "katte" = first cut sets the trump, "hide" = hidden face-down card
var MODES = ["katte", "hide"];
var AUTO_START_SECONDS = 10; //game starts by itself this long after the room is full
var RECONNECT_SECONDS = Math.max(5, parseInt(process.env.RECONNECT_SECONDS, 10) || 60);
var ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000; //saved rooms expire after 30 days unused

//---------------------------------------------------------------------------
//Saved rooms (plain text/JSON file, so a room can be joined again any time)
//---------------------------------------------------------------------------
var DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
var ROOMS_FILE = path.join(DATA_DIR, "rooms.json");

//rooms["123456"] = { maxPlayers, decks, mode, createdAt, lastUsed }
var rooms = loadRooms();
purgeExpiredRooms();

function loadRooms() {
  try {
    var data = JSON.parse(fs.readFileSync(ROOMS_FILE, "utf8"));
    return data && typeof data === "object" ? data : {};
  } catch (e) {
    return {}; //no file yet (or unreadable) - start fresh
  }
}

function saveRooms() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    var tmp = ROOMS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(rooms, null, 2));
    fs.renameSync(tmp, ROOMS_FILE);
  } catch (e) {
    console.log("Could not save rooms:", e.message);
  }
}

function cloneState(value) {
  return JSON.parse(JSON.stringify(value));
}

var persistTimer = null;

function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(function () {
    persistTimer = null;
    persistRooms();
  }, 250);
}

function persistRooms() {
  Object.keys(rooms).forEach(captureRoom);
  saveRooms();
}

function purgeExpiredRooms() {
  var now = Date.now();
  var changed = false;
  Object.keys(rooms).forEach(function (code) {
    if (now - (rooms[code].lastUsed || rooms[code].createdAt || 0) > ROOM_TTL_MS) {
      delete rooms[code];
      changed = true;
    }
  });
  if (changed) saveRooms();
}

//Live (not saved) state
var playerName = []; //{ player, roomCode, socketId } of everyone connected
var audience = []; //{ name, roomCode, socketId } watchers: table and score only, never a seat
var MAX_WATCHERS = 20;
var live = {}; //live[room] = { timer, started, hidden }

//Score per team: m = mindis (10s) won, h = hands won
function newScore() {
  return { A: { m: 0, h: 0 }, B: { m: 0, h: 0 } };
}

function liveState(room) {
  if (!live[room])
    live[room] = {
      timer: null,
      started: false,
      hidden: null,
      current: null, //{ name } the player who plays first in the running game
      prev: null, //{ name, winner } how the last finished game of this room ended
      trick: [],
      trickStart: 0,
      locked: false,
      score: newScore(),
      hands: {},
      perPlayer: 0,
      table: [],
      turn: "",
      pendingWinner: "",
      trickSeq: 0,
      trickTimer: null,
      hukam: "",
      mindiCollected: { S: 0, D: 0, C: 0, H: 0 },
      adminName: null,
      waitTick: null,
      botTimer: null,
      botOffer: null,
    };
  return live[room];
}

//Rooms saved before modes existed were all Katte
function modeOf(room) {
  return room && room.mode === "hide" ? "hide" : "katte";
}

//The players of one room in seat order (including anyone we are waiting to reconnect).
function playersOf(room) {
  return playerName.filter(function (p) {
    return p.roomCode == room;
  });
}

function seatedOf(room) {
  return playersOf(room);
}

function connectedOf(room) {
  return seatedOf(room).filter(function (p) {
    return !p.away;
  });
}

function awayOf(room) {
  return seatedOf(room).filter(function (p) {
    return p.away;
  });
}

function humansOf(room) {
  return seatedOf(room).filter(function (p) {
    return !p.bot && !p.away;
  });
}

function socketsIn(room) {
  return connectedOf(room).map(function (p) {
    return p.socketId;
  });
}

function watchersOf(room) {
  return audience.filter(function (w) {
    return w.roomCode == room;
  });
}

function captureRoom(code) {
  var settings = rooms[code];
  if (!settings) return;
  var seated = seatedOf(code);
  settings.players = seated.map(function (p) {
    return {
      player: p.player,
      bot: !!p.bot,
      away: !!p.away,
      offered: !!p.offered,
    };
  });
  settings.watchers = watchersOf(code).map(function (w) {
    return w.name;
  });
  var l = live[code];
  if (!l) {
    settings.started = false;
    if (!settings.score) settings.score = newScore();
    settings.live = null;
    return;
  }
  settings.started = !!l.started;
  settings.adminName = l.adminName || null;
  settings.score = cloneState(l.score || newScore());
  settings.live = cloneState({
    started: !!l.started,
    adminName: l.adminName || null,
    score: l.score || newScore(),
    hands: l.hands || {},
    table: l.table || [],
    turn: l.turn || "",
    hukam: l.hukam || "",
    hidden: l.hidden
      ? {
          suit: l.hidden.suit,
          card: l.hidden.card,
          holderName: l.hidden.holderName || "",
          revealed: !!l.hidden.revealed,
        }
      : null,
    current: l.current || null,
    prev: l.prev || null,
    trick: l.trick || [],
    trickStart: l.trickStart || 0,
    locked: !!l.locked,
    pendingWinner: l.pendingWinner || "",
    trickSeq: l.trickSeq || 0,
    perPlayer: l.perPlayer || 0,
    mindiCollected: l.mindiCollected || { S: 0, D: 0, C: 0, H: 0 },
    botOffer: l.botOffer || null,
  });
  if (seated.length || l.started) settings.lastUsed = Date.now();
}

function emitWatchers(room) {
  io.in(room).emit(
    "watchers",
    watchersOf(room).map(function (w) {
      return w.name;
    }),
  );
}

function socketById(id) {
  if (!id || !io.sockets) return null;
  if (io.sockets.connected) return io.sockets.connected[id] || null;
  var socks = io.sockets.sockets;
  if (!socks) return null;
  if (typeof socks.get === "function") return socks.get(id) || null;
  return socks[id] || null;
}

//A refresh opens a new socket while the old one is still listed. Drop the old one
//without running disconnect-as-player, so the seat (or watcher row) stays put.
function releaseSocket(oldId, newId) {
  if (!oldId || oldId === newId) return;
  var old = socketById(oldId);
  if (!old) return;
  old.roomCode = null;
  old.name = null;
  old.watching = false;
  try {
    old.disconnect(true);
  } catch (e) {}
}

function isSeatedSocket(socket) {
  return !!(
    socket &&
    socket.roomCode &&
    !socket.watching &&
    playerName.some(function (p) {
      return p.socketId === socket.id;
    })
  );
}

function canSitNewPlayer(code) {
  var room = rooms[code];
  var l = live[code];
  if (!room) return false;
  if (l && l.started) return false;
  return seatedOf(code).length < room.maxPlayers;
}

function seatNewPlayer(socket, code, name) {
  var room = rooms[code];
  var seated = seatedOf(code);
  var liveJoin = liveState(code);
  socket.join(code);
  socket.watching = false;
  socket.name = name;
  socket.roomCode = code;
  socket.emit("nameAccepted", name, { watching: false });
  if (!seated.length) liveJoin.adminName = name;
  socket.emit("adminStatus", liveJoin.adminName === name);
  socket.emit("teamScore", liveJoin.score);
  playerName.push({
    player: name,
    roomCode: code,
    socketId: socket.id,
    away: false,
    awayUntil: 0,
    bot: false,
    offered: false,
  });
  persistRooms();
  io.in(code).emit("player", playersOf(code));
  emitWatchers(code);
  if (connectedOf(code).length === room.maxPlayers) beginCountdown(code);
}

function joinAsWatcher(socket, code, name) {
  var watchers = watchersOf(code);
  var existingW = watchers.find(function (w) {
    return String(w.name).toLowerCase() === String(name).toLowerCase();
  });
  if (!existingW && watchers.length >= MAX_WATCHERS) {
    socket.emit("watchFull");
    return;
  }
  if (existingW) {
    releaseSocket(existingW.socketId, socket.id);
    existingW.socketId = socket.id;
  } else {
    audience.push({ name: name, roomCode: code, socketId: socket.id });
  }
  socket.join(code);
  socket.name = existingW ? existingW.name : name;
  socket.roomCode = code;
  socket.watching = true;
  socket.emit("nameAccepted", socket.name, { watching: true });
  socket.emit("adminStatus", false);
  var l = liveState(code);
  socket.emit("teamScore", l.score);
  socket.emit("player", seatedOf(code));
  emitWatchers(code);
  if (l.started) {
    var snap = gameSnapshot(code, "");
    snap.admin = false;
    snap.hiddenHeld = false;
    snap.watching = true;
    socket.emit("resume", snap);
  }
  persistSoon();
}

//A saved room can be opened when it is not full, or when a seated player is away and may rejoin
function roomHasSpace(code) {
  var room = rooms[code];
  if (!room) return false;
  var seated = seatedOf(code);
  if (seated.length < room.maxPlayers) return true;
  return seated.some(function (p) {
    return p.away;
  });
}

function stopWait(room) {
  var l = liveState(room);
  if (l.waitTick) {
    clearInterval(l.waitTick);
    l.waitTick = null;
  }
}

function waitingAway(room) {
  return awayOf(room).filter(function (p) {
    return !p.offered;
  });
}

function waitLeft(room) {
  var aways = waitingAway(room);
  if (!aways.length) return 0;
  var until = Math.min.apply(
    null,
    aways.map(function (p) {
      return p.awayUntil || 0;
    }),
  );
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

function syncBotOffer(room) {
  var l = liveState(room);
  if (!l.botOffer) return;
  l.botOffer.names = (l.botOffer.names || []).filter(function (n) {
    var p = seatedOf(room).find(function (s) {
      return s.player === n;
    });
    return p && p.away;
  });
  if (!l.botOffer.names.length) l.botOffer = null;
}

function broadcastWait(room) {
  var aways = awayOf(room);
  var l = liveState(room);
  if (!aways.length) {
    io.in(room).emit("reconnectWait", null);
    return;
  }
  io.in(room).emit("reconnectWait", {
    names: aways.map(function (p) {
      return p.player;
    }),
    left: waitLeft(room),
    botOffer: !!(l.botOffer && l.botOffer.names && l.botOffer.names.length),
  });
}

function beginWait(room) {
  stopWait(room);
  syncBotOffer(room);
  if (!awayOf(room).length) {
    io.in(room).emit("reconnectWait", null);
    var l = liveState(room);
    if (l.started && l.turn) io.in(room).emit("msg", l.turn, true);
    maybePlayBots(room);
    return;
  }
  if (!waitingAway(room).length) {
    broadcastWait(room);
    return;
  }
  var waiting = liveState(room);
  if (waiting.botTimer) {
    clearTimeout(waiting.botTimer);
    waiting.botTimer = null;
  }
  broadcastWait(room);
  liveState(room).waitTick = setInterval(function () {
    if (!awayOf(room).length) {
      beginWait(room);
      return;
    }
    if (!waitingAway(room).length) {
      stopWait(room);
      broadcastWait(room);
      return;
    }
    if (waitLeft(room) <= 0) {
      stopWait(room);
      offerBotsOrAbandon(room);
      return;
    }
    broadcastWait(room);
  }, 1000);
}

function resetLiveBoard(room) {
  var l = liveState(room);
  l.started = false;
  l.hidden = null;
  l.trick = [];
  l.locked = false;
  l.hands = {};
  l.table = [];
  l.turn = "";
  l.pendingWinner = "";
  l.trickSeq = 0;
  if (l.trickTimer) {
    clearTimeout(l.trickTimer);
    l.trickTimer = null;
  }
  l.hukam = "";
  l.perPlayer = 0;
  l.mindiCollected = { S: 0, D: 0, C: 0, H: 0 };
  l.current = null;
  l.botOffer = null;
  if (l.botTimer) {
    clearTimeout(l.botTimer);
    l.botTimer = null;
  }
}

function abandonGame(room) {
  playerName = playerName.filter(function (p) {
    return !(p.roomCode === room && p.away);
  });
  if (!humansOf(room).length) {
    playerName = playerName.filter(function (p) {
      return !(p.roomCode === room && p.bot);
    });
  }
  stopWait(room);
  resetLiveBoard(room);
  ensureAdmin(room);
  io.in(room).emit("player", seatedOf(room));
  io.in(room).emit("reconnectWait", null);
  io.in(room).emit("clearEverything");
  persistRooms();
}

function ensureAdmin(room) {
  var l = liveState(room);
  var seated = seatedOf(room);
  if (!seated.length) {
    l.adminName = null;
    return;
  }
  var stillHere = seated.some(function (p) {
    return p.player === l.adminName && !p.away && !p.bot;
  });
  if (stillHere) return;
  var next = seated.find(function (p) {
    return !p.away && !p.bot;
  });
  l.adminName = next ? next.player : null;
  if (next) io.to(next.socketId).emit("adminStatus", true);
}

function cardFile(src) {
  return String(src || "").split("/").pop().split("?")[0];
}

function takeFromHand(l, name, src) {
  var file = cardFile(src);
  var hand = l.hands[name] || [];
  var i = hand.findIndex(function (c) {
    return c.name === file;
  });
  if (i === -1) return false;
  hand.splice(i, 1);
  return true;
}

function parsePlayed(src) {
  var body = cardFile(src).replace(/\.svg$/i, "");
  var suit = body.slice(-1);
  var rank = body.slice(0, -1);
  var w = rank === "A" ? 14 : rank === "K" ? 13 : rank === "Q" ? 12 : rank === "J" ? 11 : parseInt(rank, 10);
  return { suit: suit, weight: w };
}

//Who won the cards on the table: highest trump if anyone cut, otherwise highest of the led suit.
//An equal card played later wins (several decks).
function trickWinner(table, hukam) {
  if (!table || !table.length) return "";
  var lead = parsePlayed(table[0].src);
  var best = 0;
  var bestHukam = !!(hukam && lead.suit === hukam);
  var bestW = lead.weight;
  for (var i = 1; i < table.length; i++) {
    var c = parsePlayed(table[i].src);
    var isH = !!(hukam && c.suit === hukam);
    if (isH && !bestHukam) {
      best = i;
      bestHukam = true;
      bestW = c.weight;
    } else if (isH === bestHukam && c.suit === (bestHukam ? hukam : lead.suit) && c.weight >= bestW) {
      best = i;
      bestW = c.weight;
    }
  }
  return table[best].username;
}

function expectedSeat(l, seats) {
  if (l.trick.length) return (l.trickStart + l.trick.length) % seats.length;
  if (l.turn) {
    var i = seats.findIndex(function (p) { return p.player === l.turn; });
    if (i !== -1) return i;
  }
  return -1;
}

//One trick is finished: put the winner in to lead, then empty the table.
//seq stops a late "clear" from a slow browser wiping the next trick.
function finishTrick(room, seq) {
  var l = liveState(room);
  if (!l.locked || !l.started) return;
  if (seq !== l.trickSeq) return;
  if (l.trickTimer) {
    clearTimeout(l.trickTimer);
    l.trickTimer = null;
  }
  l.locked = false;
  l.table = [];
  if (l.pendingWinner) {
    l.turn = l.pendingWinner;
    l.pendingWinner = "";
    io.in(room).emit("msg", l.turn, true);
  }
  io.in(room).emit("clearBoard");
  persistSoon();
  maybePlayBots(room);
}

var BOT_NAMES = [
  "Bot Mira", "Bot Kabir", "Bot Anaya", "Bot Rohan", "Bot Zara", "Bot Dev",
  "Bot Kiara", "Bot Arjun", "Bot Neel", "Bot Diya", "Bot Veer", "Bot Sara",
];

function takenNames(room) {
  return seatedOf(room).map(function (p) {
    return p.player.toLowerCase();
  });
}

function uniqueBotName(room) {
  var taken = takenNames(room);
  for (var i = 0; i < BOT_NAMES.length; i++) {
    if (taken.indexOf(BOT_NAMES[i].toLowerCase()) === -1) return BOT_NAMES[i];
  }
  var n = 2;
  while (taken.indexOf("bot " + n) !== -1) n++;
  return "Bot " + n;
}

function renameSeat(room, from, to) {
  var l = liveState(room);
  if (l.hands[from]) {
    l.hands[to] = l.hands[from];
    delete l.hands[from];
  }
  if (l.turn === from) l.turn = to;
  if (l.pendingWinner === from) l.pendingWinner = to;
  if (l.current && l.current.name === from) l.current.name = to;
  if (l.hidden && l.hidden.holderName === from) l.hidden.holderName = to;
  l.trick = (l.trick || []).map(function (n) {
    return n === from ? to : n;
  });
  (l.table || []).forEach(function (c) {
    if (c.username === from) c.username = to;
  });
}

function fillSeatWithBot(room, human) {
  var oldId = human.socketId;
  var oldName = human.player;
  var newName = uniqueBotName(room);
  renameSeat(room, oldName, newName);
  human.player = newName;
  human.bot = true;
  human.away = false;
  human.awayUntil = 0;
  human.offered = false;
  human.socketId = "bot:" + newName;
  var l = liveState(room);
  if (l.hidden && (l.hidden.holderName === newName || l.hidden.socketId === oldId)) {
    l.hidden.socketId = human.socketId;
  }
}

function offerBotsOrAbandon(room) {
  var l = liveState(room);
  var expired = awayOf(room).filter(function (p) {
    return !p.offered && (p.awayUntil || 0) <= Date.now();
  });
  if (!expired.length) {
    beginWait(room);
    return;
  }
  if (!humansOf(room).length) {
    abandonGame(room);
    return;
  }
  ensureAdmin(room);
  expired.forEach(function (p) {
    p.offered = true;
  });
  l.botOffer = {
    names: awayOf(room)
      .filter(function (p) {
        return p.offered;
      })
      .map(function (p) {
        return p.player;
      }),
  };
  var admin = seatedOf(room).find(function (p) {
    return p.player === l.adminName && !p.away && !p.bot;
  });
  if (!admin) {
    abandonGame(room);
    return;
  }
  broadcastWait(room);
  io.to(admin.socketId).emit("botOffer", { names: l.botOffer.names });
  persistSoon();
  beginWait(room);
}

function emitResumeAll(room) {
  seatedOf(room).forEach(function (p) {
    if (p.bot || p.away) return;
    var sock = socketById(p.socketId);
    if (sock) sock.emit("resume", gameSnapshot(room, p.player));
  });
  watchersOf(room).forEach(function (w) {
    var sock = socketById(w.socketId);
    if (!sock) return;
    var snap = gameSnapshot(room, "");
    snap.admin = false;
    snap.hiddenHeld = false;
    snap.watching = true;
    sock.emit("resume", snap);
  });
}

function leadSuitOf(l) {
  if (!l.table || !l.table.length) return "";
  return parsePlayed(l.table[0].src).suit;
}

function isMindiCard(c) {
  return !!c && c.weight === 10;
}

function byLow(a, b) {
  return a.weight - b.weight;
}

function lowestCard(cards, allowMindi) {
  if (!cards || !cards.length) return null;
  var pool = allowMindi
    ? cards.slice()
    : cards.filter(function (c) {
        return !isMindiCard(c);
      });
  if (!pool.length) pool = cards.slice();
  pool.sort(byLow);
  return pool[0];
}

function mindiIn(cards) {
  return (cards || []).filter(isMindiCard);
}

function longestOffSuit(hand, led) {
  var map = {};
  (hand || []).forEach(function (c) {
    if (c.suit === led) return;
    if (!map[c.suit]) map[c.suit] = [];
    map[c.suit].push(c);
  });
  var best = [];
  Object.keys(map).forEach(function (s) {
    if (map[s].length > best.length) best = map[s];
  });
  return best;
}

//Cards already played this trick, plus who is winning them right now.
function readTable(l, seats, mySeat) {
  var played = (l.table || []).map(function (t) {
    var c = parsePlayed(t.src);
    c.username = t.username;
    return c;
  });
  var led = played.length ? played[0].suit : "";
  var hukam = l.hukam || "";
  var mindis = played.filter(function (c) {
    return c.weight === 10;
  }).length;
  var winnerName = played.length ? trickWinner(l.table, hukam) : "";
  var winSeat = seats.findIndex(function (p) {
    return p.player === winnerName;
  });
  var winCard = null;
  for (var i = played.length - 1; i >= 0; i--) {
    if (played[i].username === winnerName) {
      winCard = played[i];
      break;
    }
  }
  return {
    played: played,
    led: led,
    mindis: mindis,
    winCard: winCard,
    winIsTrump: !!(winCard && hukam && winCard.suit === hukam),
    partnerWinning: winSeat >= 0 && mySeat >= 0 && winSeat % 2 === mySeat % 2,
    last: played.length === seats.length - 1,
  };
}

function lowestThatBeats(cards, winCard, hukam, allowMindi) {
  if (!winCard) return lowestCard(cards, allowMindi);
  var beat = (cards || []).filter(function (c) {
    if (!allowMindi && isMindiCard(c)) return false;
    if (hukam && winCard.suit === hukam) return c.suit === hukam && c.weight >= winCard.weight;
    if (hukam && c.suit === hukam && winCard.suit !== hukam) return true;
    return c.suit === winCard.suit && c.weight >= winCard.weight;
  });
  beat.sort(byLow);
  return beat[0] || null;
}

//Look at the table first, then pick: follow suit, beat the winning table card
//when we should take the trick, duck under it otherwise, cut if a 10 is there.
function pickBotCard(l, name, seats) {
  var hand = l.hands[name] || [];
  if (!hand.length) return null;
  var mySeat = seats.findIndex(function (p) {
    return p.player === name;
  });
  var table = readTable(l, seats, mySeat);
  var hukam = l.hukam || "";
  var follow = table.led
    ? hand.filter(function (c) {
        return c.suit === table.led;
      })
    : [];
  var trumps = hukam
    ? hand.filter(function (c) {
        return c.suit === hukam;
      })
    : [];
  var side = hand.filter(function (c) {
    return c.suit !== table.led && c.suit !== hukam;
  });
  var take = table.mindis > 0 || table.last;

  if (!table.led) {
    var safeLead = hukam
      ? hand.filter(function (c) {
          return c.suit !== hukam;
        })
      : hand;
    return lowestCard(safeLead, false) || lowestCard(hand, true);
  }

  if (follow.length) {
    if (table.partnerWinning) {
      if (table.last) return mindiIn(follow)[0] || lowestCard(follow, true);
      return lowestCard(follow, false);
    }
    if (table.winIsTrump && table.led !== hukam) return lowestCard(follow, false);
    var beat = lowestThatBeats(follow, table.winCard, hukam, take);
    if (beat) return beat;
    return lowestCard(follow, false);
  }

  if (!hukam) {
    var cut = longestOffSuit(hand, table.led);
    if (!cut.length) return lowestCard(hand, false);
    if (table.partnerWinning) return lowestCard(cut, false);
    if (take && mindiIn(cut).length) return mindiIn(cut)[0];
    return lowestCard(cut, false);
  }

  if (table.partnerWinning) {
    return lowestCard(side, false) || lowestCard(trumps, false) || lowestCard(hand, true);
  }
  if (trumps.length && take) {
    var over = lowestThatBeats(trumps, table.winCard, hukam, take);
    if (over) return over;
  }
  return lowestCard(side, false) || lowestCard(trumps, false) || lowestCard(hand, true);
}

function revealHiddenTrump(room) {
  var l = liveState(room);
  if (!l.hidden || l.hidden.revealed) return;
  l.hidden.revealed = true;
  var holderName = l.hidden.holderName || "";
  var holder = playerName.find(function (p) {
    return p.socketId === l.hidden.socketId;
  });
  if (!holderName && holder) holderName = holder.player;
  l.hukam = l.hidden.suit;
  if (holderName && l.hands[holderName]) l.hands[holderName].push(l.hidden.card);
  io.in(room).emit("hiddenReveal", {
    name: l.hidden.card.name,
    suit: l.hidden.suit,
    holder: holderName,
  });
  io.in(room).emit("hukamShow", l.hidden.suit);
  if (l.hidden.socketId) io.to(l.hidden.socketId).emit("hukamReturn", l.hidden.card);
  persistSoon();
}

function applyPlayedCard(room, seat, src) {
  var l = liveState(room);
  var seats = seatedOf(room);
  var pname = seats[seat].player;
  if (!l.trick.length) l.trickStart = seat;
  l.trick.push(pname);
  l.table.push({ username: pname, src: "/images/cards/" + cardFile(src) });
  var complete = l.trick.length >= seats.length;
  if (complete) {
    l.trickSeq = (l.trickSeq || 0) + 1;
    l.pendingWinner = trickWinner(l.table, l.hukam);
    l.trick = [];
    l.locked = true;
    l.turn = "";
  }
  io.in(room).emit("cardMsg", {
    username: pname,
    data: src,
    maxCount: seats.length,
    trickSeq: complete ? l.trickSeq : 0,
  });
  if (complete) {
    if (l.trickTimer) clearTimeout(l.trickTimer);
    var seq = l.trickSeq;
    l.trickTimer = setTimeout(function () {
      finishTrick(room, seq);
    }, 2000);
  } else {
    l.turn = seats[(l.trickStart + l.trick.length) % seats.length].player;
    io.in(room).emit("msg", l.turn, false);
  }
  persistSoon();
}

function playAsBot(room, name) {
  var l = liveState(room);
  if (!l.started || l.locked || awayOf(room).length) return;
  var seats = seatedOf(room);
  var seat = seats.findIndex(function (p) {
    return p.player === name && p.bot;
  });
  if (seat === -1) return;
  if (expectedSeat(l, seats) !== seat) return;
  var led = leadSuitOf(l);
  var card = pickBotCard(l, name, seats);
  if (!card) return;
  if (led && card.suit !== led) {
    if (!l.hukam) {
      var settings = rooms[room];
      if (modeOf(settings) === "hide" && l.hidden && !l.hidden.revealed) {
        revealHiddenTrump(room);
        card = pickBotCard(l, name, seats);
        if (!card) return;
      } else {
        l.hukam = card.suit;
        io.in(room).emit("hukamShow", card.suit);
      }
    }
  }
  if (!takeFromHand(l, name, card.name)) return;
  applyPlayedCard(room, seat, "/images/cards/" + card.name);
  maybePlayBots(room);
}

function maybePlayBots(room) {
  var l = liveState(room);
  if (!l.started || l.locked || awayOf(room).length) return;
  var seats = seatedOf(room);
  var expected = expectedSeat(l, seats);
  if (expected < 0) return;
  var p = seats[expected];
  if (!p || !p.bot) return;
  if (l.botTimer) clearTimeout(l.botTimer);
  l.botTimer = setTimeout(function () {
    l.botTimer = null;
    playAsBot(room, p.player);
  }, 900);
}

function gameSnapshot(room, name) {
  var l = liveState(room);
  var seated = seatedOf(room);
  var names = seated.map(function (p) {
    return p.player;
  });
  var hiddenHolder = "";
  if (l.hidden && !l.hidden.revealed) {
    hiddenHolder = l.hidden.holderName || "";
  }
  var handLeft = {};
  names.forEach(function (n) {
    handLeft[n] = (l.hands[n] || []).length;
  });
  return {
    names: names,
    away: seated.filter(function (p) { return p.away; }).map(function (p) { return p.player; }),
    waitLeft: waitLeft(room),
    botOffer: !!(l.botOffer && l.botOffer.names && l.botOffer.names.length),
    hand: l.hands[name] || [],
    perPlayer: l.perPlayer || 0,
    table: l.table || [],
    turn: l.turn || "",
    hukam: l.hukam || "",
    score: l.score,
    hiddenFrom: hiddenHolder,
    hiddenHeld: !!(l.hidden && !l.hidden.revealed && hiddenHolder === name),
    mindiCollected: l.mindiCollected || { S: 0, D: 0, C: 0, H: 0 },
    admin: l.adminName === name,
    locked: !!l.locked,
    trickSeq: l.trickSeq || 0,
    handLeft: handLeft,
    started: !!l.started,
    bots: seated.filter(function (p) {
      return p.bot;
    }).map(function (p) {
      return p.player;
    }),
  };
}

//---------------------------------------------------------------------------
//Pages
//---------------------------------------------------------------------------

//Main page render
app.get("/", (req, res) => {
  renderMain(res);
});

//Renders the main page with sensible defaults
function renderMain(res, opts) {
  res.render(
    "main",
    Object.assign(
      { error: "", tab: "create", code: "", players: 4, decks: 1, mode: "katte" },
      opts,
    ),
  );
}

//Room codes are 6 digit numbers (never starting with 0)
function generateRoomCode() {
  var code;
  do {
    code = String(100000 + Math.floor(Math.random() * 900000));
  } while (rooms[code]);
  return code;
}

//Handle join room request (asks for room code on main page)
app.post("/joinroom", (req, res) => {
  var code = String(req.body.code || "").replace(/\D/g, "");
  if (code.length !== 6)
    return renderMain(res, {
      error: "Room code is 6 digits.",
      tab: "join",
      code: code,
    });
  if (!rooms[code])
    return renderMain(res, {
      error: "Room not found. Check the code and try again.",
      tab: "join",
      code: code,
    });
  res.redirect("/" + code);
});

//Handle create room request (Mindi only)
app.post("/joingame", (req, res) => {
  var players = parseInt(req.body.player, 10);
  var decks = parseInt(req.body.decks, 10);
  var mode = MODES.includes(req.body.mode) ? req.body.mode : "katte";
  var error = "";
  if (
    !(players >= MIN_PLAYERS && players <= MAX_PLAYERS) ||
    players % 2 !== 0
  )
    error =
      "Players must be an even number between " +
      MIN_PLAYERS +
      " and " +
      MAX_PLAYERS +
      " (two equal teams).";
  else if (!(decks >= MIN_DECKS && decks <= MAX_DECKS))
    error = "Decks must be between " + MIN_DECKS + " and " + MAX_DECKS + ".";
  if (error)
    return renderMain(res, {
      error: error,
      players: players || 4,
      decks: decks || 1,
      mode: mode,
    });

  purgeExpiredRooms();
  var room = generateRoomCode();
  rooms[room] = {
    maxPlayers: players,
    decks: decks,
    mode: mode,
    createdAt: Date.now(),
    lastUsed: Date.now(),
    players: [],
    watchers: [],
    adminName: null,
    started: false,
    score: newScore(),
    live: null,
  };
  persistRooms();
  res.redirect("/" + room);
});

//Cards declaration
var suits = ["C", "D", "H", "S"];
var cardNumber = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
var weight = [14, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

//Builds a shuffled-ready pile made of `decks` decks. Only ranks above 6 are served
//(7, 8, 9, 10, J, Q, K, A = 32 cards per deck). 2 to 6 stay in the box.
function buildDeck(decks) {
  var deck = [];
  for (var d = 0; d < decks; ++d) {
    for (var s = 0; s < 4; ++s) {
      for (var n = 0; n < 13; ++n) {
        if (weight[n] < 7) continue;
        deck.push({
          cardNumber: cardNumber[n],
          suit: suits[s],
          weight: weight[n],
          name: cardNumber[n] + suits[s] + ".svg",
        });
      }
    }
  }
  return deck;
}

//When 32 × decks does not split equally, drop that many cards so everyone holds the same number.
//Sevens go first; if there are not enough 7s, eights (then nines) follow. Mindis (10s) are never dropped.
function dropUneven(deck, nPlayers) {
  var leftover = deck.length % nPlayers;
  if (!leftover) return;
  deck.sort(function (a, b) {
    return a.weight - b.weight;
  });
  deck.splice(0, leftover);
}

//Opens a saved room. The first player in an empty room is the owner (admin)
app.get("/:id(\\d{6})", (req, res) => {
  var id = req.params.id;
  var room = rooms[id];
  if (room) {
    res.render("mindi", {
      roomCode: id,
      admin: connectedOf(id).length == 0,
      maxPlayers: room.maxPlayers,
      decks: room.decks,
      mode: modeOf(room),
      autoStartSeconds: AUTO_START_SECONDS,
      reconnectSeconds: RECONNECT_SECONDS,
    });
  } else res.status(404).render("notfound");
});

//---------------------------------------------------------------------------
//Starting a game
//---------------------------------------------------------------------------

//Stops the "game starts in N seconds" timer of a room
function cancelCountdown(room) {
  var l = liveState(room);
  if (l.timer) {
    clearInterval(l.timer);
    l.timer = null;
    io.in(room).emit("countdownCancel");
  }
}

//When the room is full the game starts by itself after a few seconds
function beginCountdown(room) {
  var l = liveState(room);
  if (l.timer || l.started) return;
  var left = AUTO_START_SECONDS;
  io.in(room).emit("countdown", left);
  l.timer = setInterval(function () {
    left--;
    if (left <= 0) startGame(room);
    else io.in(room).emit("countdown", left);
  }, 1000);
}

//Winning team of a game: more mindis wins, equal mindis are decided by hands (0 = Team A, 1 = Team B, -1 = tie)
function winnerOf(score) {
  if (score.A.m !== score.B.m) return score.A.m > score.B.m ? 0 : 1;
  if (score.A.h !== score.B.h) return score.A.h > score.B.h ? 0 : 1;
  return -1;
}

function totalMindisOf(room) {
  var settings = rooms[room];
  return settings ? 4 * settings.decks : 0;
}

//All 10s have been taken and the teams are not level: stop, leftover cards do not matter.
function mindisDecided(room) {
  var l = live[room];
  if (!l || !l.started) return false;
  var total = totalMindisOf(room);
  if (!total) return false;
  if (l.score.A.m + l.score.B.m < total) return false;
  return l.score.A.m !== l.score.B.m;
}

function endRunningGame(room) {
  var l = liveState(room);
  if (!l.started && !l.current) return;
  if (l.current) {
    var played = l.score.A.h + l.score.B.h > 0;
    l.prev = { name: l.current.name, winner: played ? winnerOf(l.score) : -1 };
    l.current = null;
  }
  stopWait(room);
  if (l.trickTimer) {
    clearTimeout(l.trickTimer);
    l.trickTimer = null;
  }
  if (l.botTimer) {
    clearTimeout(l.botTimer);
    l.botTimer = null;
  }
  l.trick = [];
  l.locked = false;
  l.hands = {};
  l.table = [];
  l.turn = "";
  l.pendingWinner = "";
  l.trickSeq = 0;
  l.hukam = "";
  l.hidden = null;
  l.perPlayer = 0;
  l.mindiCollected = { S: 0, D: 0, C: 0, H: 0 };
  l.started = false;
  l.botOffer = null;
  io.in(room).emit("clearEverything");
  persistRooms();
}

//Looks at the top n cards of the shuffled pile (one per seat, in seat order, nothing is removed).
//The highest card wins (Ace high). If the highest value is shared, the pile is shuffled again.
function drawFirstSeat(deck, n) {
  var best = 0;
  for (var tries = 0; tries < 1000; ++tries) {
    var bestWeight = -1;
    var tied = false;
    for (var i = 0; i < n; ++i) {
      if (deck[i].weight > bestWeight) {
        bestWeight = deck[i].weight;
        best = i;
        tied = false;
      } else if (deck[i].weight === bestWeight) tied = true;
    }
    if (!tied) return best;
    shuffle(deck);
  }
  return best;
}

//Deals a new game. Only works when the room is full.
function startGame(room) {
  var settings = rooms[room];
  var seated = seatedOf(room);
  if (!settings || seated.length !== settings.maxPlayers) return false;
  if (seated.some(function (p) { return p.away; })) return false;
  if (!humansOf(room).length) return false;
  var sockets = seated.map(function (p) { return p.socketId; });

  var l = liveState(room);
  if (l.timer) {
    clearInterval(l.timer);
    l.timer = null;
  }
  l.started = true;
  l.hidden = null; //no hidden trump card yet in this game
  l.trick = [];
  l.locked = false;
  l.hands = {};
  l.table = [];
  l.turn = "";
  l.pendingWinner = "";
  l.trickSeq = 0;
  if (l.trickTimer) {
    clearTimeout(l.trickTimer);
    l.trickTimer = null;
  }
  l.hukam = "";
  l.mindiCollected = { S: 0, D: 0, C: 0, H: 0 };
  l.score = newScore(); //every new game starts from zero
  io.in(room).emit("teamScore", l.score);
  io.in(room).emit("getUI");

  var deck = buildDeck(settings.decks);
  for (var k = 0; k < 5; ++k) shuffle(deck);
  dropUneven(deck, sockets.length); //7s first, so the remaining pile deals evenly
  for (var k = 0; k < 5; ++k) shuffle(deck);

  //Who plays (and is dealt) first. Seats are in joining order, seat s is in Team A when s is even.
  var names = seated.map(function (p) { return p.player; });
  var n = sockets.length;
  names.forEach(function (nm) {
    l.hands[nm] = [];
  });
  var firstSeat, reason;
  var drawn = null;
  //The result of the last game of this room (a game that was cut short counts as "no change")
  var prev = l.prev || (l.current ? { name: l.current.name, winner: -1 } : null);
  l.prev = null;
  var prevSeat = prev ? names.indexOf(prev.name) : -1;
  if (prevSeat === -1) {
    //First game of the room: every player gets one card from the top of the shuffled pile,
    //the highest card starts
    firstSeat = drawFirstSeat(deck, n);
    reason = "draw";
    drawn = [];
    for (var i = 0; i < n; ++i) drawn.push({ player: names[i], name: deck[i].name });
  } else if (prev.winner === -1 || prev.winner === prevSeat % 2) {
    firstSeat = prevSeat; //the same player's team won (or it was a tie): same player starts again
    reason = prev.winner === -1 ? "keep-tie" : "keep";
  } else {
    firstSeat = (prevSeat + 1) % n; //their team lost: the next player gets the chance
    reason = "next";
  }
  l.current = { name: names[firstSeat] };
  l.turn = names[firstSeat];
  io.in(room).emit("firstTurn", {
    first: firstSeat,
    name: names[firstSeat],
    team: firstSeat % 2,
    reason: reason,
    previous: prev ? prev.name : "",
    draw: drawn,
  });

  var perPlayer = Math.floor(deck.length / sockets.length);
  l.perPlayer = perPlayer;
  for (var k = 0; k < 5; ++k) shuffle(deck);

  //Hide mode: the system secretly keeps one random card of the player who plays first face down.
  //Nobody sees which one; that player just has one card less until it is revealed.
  //Dealing starts with the first player and goes round the table, so the first player
  //owns the cards at 0, n, 2n ... and the player k seats after them the cards at k, k + n ...
  var dealt = perPlayer * n;
  var hiddenAt =
    modeOf(settings) === "hide" ? n * Math.floor(Math.random() * perPlayer) : -1;
  if (hiddenAt !== -1) {
    l.hidden = {
      suit: deck[hiddenAt].suit,
      card: deck[hiddenAt],
      socketId: sockets[firstSeat],
      holderName: names[firstSeat],
      revealed: false,
    };
    io.to(l.hidden.socketId).emit("hiddenHeld");
  }
  for (var c = 0; c < dealt; ++c) {
    if (c === hiddenAt) continue;
    var seat = (firstSeat + c) % n;
    l.hands[names[seat]].push(deck[c]);
    io.to(sockets[seat]).emit("sendData", deck[c], perPlayer);
  }
  if (hiddenAt !== -1) {
    //everybody is told whose hand the face-down card was taken from (never which card it is)
    var from = playerName.find((p) => p.socketId === l.hidden.socketId);
    io.in(room).emit("hukamHidden", from ? from.player : "");
  }
  maybePlayBots(room);
  persistRooms();
  return true;
}

//---------------------------------------------------------------------------
//Socket Operation
//---------------------------------------------------------------------------
io.on("connection", (socket) => {
  console.log("Connected");

  socket.on("name", (msg) => {
    var code = msg.roomCode;
    var room = rooms[code];
    if (!room) return;
    //Already joined with this connection
    if (playerName.some((p) => p.socketId === socket.id)) return;
    if (audience.some((w) => w.socketId === socket.id)) return;
    //Names are used to know whose turn it is, so two players can't share one
    msg.name = String(msg.name || "").trim().slice(0, 20);
    if (!msg.name) return;
    var seated = seatedOf(code);
    var existing = seated.find(function (p) {
      return String(p.player).toLowerCase() === msg.name.toLowerCase();
    });
    //Same player name: sit in that seat again (refresh, reconnect, or the away window).
    //A bot seat stays a bot — that name is not a real player coming back.
    if (existing && existing.bot) {
      joinAsWatcher(socket, code, msg.name);
      return;
    }
    if (existing) {
      existing.offered = false;
      releaseSocket(existing.socketId, socket.id);
      existing.away = false;
      existing.awayUntil = 0;
      existing.socketId = socket.id;
      socket.watching = false;
      socket.join(code);
      socket.name = existing.player;
      socket.roomCode = code;
      var liveNow = liveState(code);
      if (liveNow.hidden && liveNow.hidden.holderName === existing.player)
        liveNow.hidden.socketId = socket.id;
      socket.emit("nameAccepted", existing.player, { watching: false });
      socket.emit("adminStatus", liveNow.adminName === existing.player);
      socket.emit("teamScore", liveNow.score);
      io.in(code).emit("player", seatedOf(code));
      emitWatchers(code);
      if (liveNow.started) socket.emit("resume", gameSnapshot(code, existing.player));
      persistSoon();
      if (liveNow.started) beginWait(code);
      return;
    }
    var existingWatch = watchersOf(code).find(function (w) {
      return String(w.name).toLowerCase() === msg.name.toLowerCase();
    });
    //Empty seats sit as players. Only a full room (or a game already running) watches.
    if (existingWatch) {
      if (canSitNewPlayer(code)) {
        var wIndex = audience.findIndex(function (w) {
          return w.socketId === existingWatch.socketId;
        });
        if (wIndex !== -1) audience.splice(wIndex, 1);
        seatNewPlayer(socket, code, existingWatch.name);
        return;
      }
      joinAsWatcher(socket, code, existingWatch.name);
      return;
    }
    if (canSitNewPlayer(code)) {
      seatNewPlayer(socket, code, msg.name);
      return;
    }
    joinAsWatcher(socket, code, msg.name);
  });

  //Owner moves someone from the audience into an empty seat. Never during a running game.
  socket.on("seatWatcher", (name) => {
    if (!isSeatedSocket(socket)) return;
    var room = socket.roomCode;
    var settings = rooms[room];
    var l = liveState(room);
    if (!settings || !l || l.adminName !== socket.name) return;
    if (l.started) return;
    var seated = seatedOf(room);
    if (seated.length >= settings.maxPlayers) return;
    name = String(name || "").trim().slice(0, 20);
    if (!name) return;
    var wIndex = audience.findIndex(function (w) {
      return w.roomCode == room && String(w.name).toLowerCase() === name.toLowerCase();
    });
    if (wIndex === -1) return;
    var w = audience[wIndex];
    audience.splice(wIndex, 1);
    playerName.push({
      player: w.name,
      roomCode: room,
      socketId: w.socketId,
      away: false,
      awayUntil: 0,
      bot: false,
      offered: false,
    });
    var seatedSock = socketById(w.socketId);
    if (seatedSock) {
      seatedSock.watching = false;
      seatedSock.name = w.name;
      seatedSock.roomCode = room;
      seatedSock.emit("nameAccepted", w.name, { watching: false });
      seatedSock.emit("adminStatus", l.adminName === w.name);
      seatedSock.emit("teamScore", l.score);
    }
    io.in(room).emit("player", seatedOf(room));
    emitWatchers(room);
    persistSoon();
    if (connectedOf(room).length === settings.maxPlayers) beginCountdown(room);
  });

  //Owner drops a bot after a round so a real player can take that seat.
  socket.on("removeBot", (name) => {
    if (!isSeatedSocket(socket)) return;
    var room = socket.roomCode;
    var l = liveState(room);
    if (!l || l.adminName !== socket.name) return;
    if (l.started) return;
    name = String(name || "").trim().slice(0, 20);
    if (!name) return;
    var index = playerName.findIndex(function (p) {
      return p.roomCode == room && p.bot && p.player === name;
    });
    if (index === -1) return;
    playerName.splice(index, 1);
    cancelCountdown(room);
    io.in(room).emit("player", seatedOf(room));
    persistRooms();
  });

  //Owner pressed the start button (works during the countdown too)
  socket.on("start", () => {
    if (!isSeatedSocket(socket)) return;
    startGame(socket.roomCode);
  });

  socket.on("turn", (data, toast) => {
    if (!isSeatedSocket(socket)) return;
    if (!socket.roomCode) return;
    var l = liveState(socket.roomCode);
    //Clients may only announce the player the server already chose (toast / highlight).
    //They cannot move the turn: that happens when a card is accepted, or when a hand is cleared.
    if (data && data === l.turn) io.in(socket.roomCode).emit("msg", data, toast);
  });

  //One card per player per hand, in seat order. Anything else is sent back.
  socket.on("card", (data, username) => {
    var room = socket.roomCode;
    var l = liveState(room);
    var seats = seatedOf(room);
    var seat = seats.findIndex((p) => p.socketId === socket.id);
    if (seat === -1) return;
    var pname = seats[seat].player;

    if (awayOf(room).length) {
      socket.emit("cardRejected");
      if (l.turn) io.in(room).emit("msg", l.turn, false);
      return;
    }

    var expected = expectedSeat(l, seats);
    if (l.locked || l.trick.indexOf(pname) !== -1 || expected === -1 || seat !== expected) {
      socket.emit("cardRejected");
      if (l.turn) io.in(room).emit("msg", l.turn, false);
      else if (expected !== -1) io.in(room).emit("msg", seats[expected].player, false);
      return;
    }

    if (l.hands[pname] && !takeFromHand(l, pname, data)) {
      socket.emit("cardRejected");
      if (l.turn) io.in(room).emit("msg", l.turn, false);
      return;
    }

    applyPlayedCard(room, seat, data);
    persistSoon();
    maybePlayBots(room);
  });

  socket.on("clear", (seq) => {
    if (!isSeatedSocket(socket)) return;
    if (!socket.roomCode) return;
    finishTrick(socket.roomCode, seq);
  });

  socket.on("showUI", () => {
    if (!isSeatedSocket(socket)) return;
    io.in(socket.roomCode).emit("getUI");
  });

  //Katte: the suit of the first cut is the trump and is shown to everyone
  socket.on("hukam", (data) => {
    if (!isSeatedSocket(socket)) return;
    liveState(socket.roomCode).hukam = data;
    io.in(socket.roomCode).emit("hukamShow", data);
    persistSoon();
  });

  //Hide: someone can't follow suit (or it's the last hand) so the trump is revealed
  //and the face-down card goes back to the hand it was taken from
  socket.on("revealTrump", () => {
    if (!isSeatedSocket(socket)) return;
    revealHiddenTrump(socket.roomCode);
  });

  //Owner said yes/no to seating a bot after the reconnect wait ran out
  socket.on("botOfferReply", (accept) => {
    if (!isSeatedSocket(socket)) return;
    var room = socket.roomCode;
    var l = liveState(room);
    if (!l.botOffer || l.adminName !== socket.name) return;
    var names = (l.botOffer.names || []).slice();
    l.botOffer = null;
    if (!accept) {
      abandonGame(room);
      return;
    }
    if (!humansOf(room).length) {
      abandonGame(room);
      return;
    }
    names.forEach(function (oldName) {
      var p = seatedOf(room).find(function (s) {
        return s.player === oldName && s.away && !s.bot;
      });
      if (p) fillSeatWithBot(room, p);
    });
    ensureAdmin(room);
    io.in(room).emit("player", seatedOf(room));
    if (l.started) emitResumeAll(room);
    persistRooms();
    beginWait(room);
  });

  //The owner's screen works out who won each hand; the score is kept per team here
  socket.on("handResult", (data) => {
    if (!isSeatedSocket(socket)) return;
    var room = socket.roomCode;
    var l = liveState(room);
    if (!data || !room) return;
    var team = data.team === 1 ? "B" : "A";
    l.score[team].h += 1;
    l.score[team].m += Math.max(0, Math.min(parseInt(data.mindis, 10) || 0, 40));
    io.in(room).emit("teamScore", l.score);
    persistSoon();
    if (mindisDecided(room)) endRunningGame(room);
  });

  socket.on("mindiHighlight", (data) => {
    if (!isSeatedSocket(socket)) return;
    var l = liveState(socket.roomCode);
    (data || []).forEach(function (suit) {
      if (l.mindiCollected[suit] == null) l.mindiCollected[suit] = 0;
      l.mindiCollected[suit] += 1;
    });
    io.in(socket.roomCode).emit("mindiAccepted", data);
    persistSoon();
  });

  socket.on("clearAll", () => {
    if (!isSeatedSocket(socket)) return;
    endRunningGame(socket.roomCode);
  });

  socket.on("myScore", (data) => {
    if (!isSeatedSocket(socket)) return;
    io.in(socket.roomCode).emit("declarePoints", data);
  });

  socket.on("declare", (data) => {
    if (!isSeatedSocket(socket)) return;
    io.in(socket.roomCode).emit("recDeclareOffer", data);
  });

  socket.on("toggle", () => {
    if (!isSeatedSocket(socket)) return;
    io.in(socket.roomCode).emit("toggleDeclare");
  });

  socket.on("disconnect", () => {
    console.log("user disconnected");
    var room = socket.roomCode;
    if (!room) return; //never entered a name
    var watchIndex = audience.findIndex((w) => w.socketId == socket.id);
    if (watchIndex !== -1) {
      audience.splice(watchIndex, 1);
      emitWatchers(room);
      persistSoon();
      return;
    }
    var index = playerName.findIndex((p) => p.socketId == socket.id);
    if (index === -1) return;
    if (playerName[index].bot) return;
    var l = liveState(room);

    //Before the game starts a leaving player just frees their seat
    if (!l.started) {
      playerName.splice(index, 1);
      cancelCountdown(room);
      ensureAdmin(room);
      io.in(room).emit("player", playersOf(room));
      persistSoon();
      return;
    }

    //Mid-game: keep their seat and cards for RECONNECT_SECONDS so they can rejoin the same turn
    var p = playerName[index];
    p.away = true;
    p.awayUntil = Date.now() + RECONNECT_SECONDS * 1000;
    io.in(room).emit("player", playersOf(room));
    persistSoon();
    beginWait(room);
  });
});

//Anything else is a 404
app.use((req, res) => {
  res.status(404).render("notfound");
});

//Shuffle the cards
function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

function restoreSavedState() {
  Object.keys(rooms).forEach(function (code) {
    var saved = rooms[code];
    if (!saved) return;
    var started = !!(saved.started || (saved.live && saved.live.started));
    (saved.players || []).forEach(function (p) {
      if (!p || !p.player) return;
      var bot = !!p.bot;
      //Lobby seats are not restored: the next joiners sit themselves until the room is full.
      if (!started && !bot) return;
      playerName.push({
        player: p.player,
        roomCode: code,
        socketId: bot ? "bot:" + p.player : "saved:" + code + ":" + p.player,
        away: !bot,
        awayUntil: bot ? 0 : Date.now() + RECONNECT_SECONDS * 1000,
        bot: bot,
        offered: false,
      });
    });
    if (!saved.live && !saved.score && !saved.adminName) return;
    var l = liveState(code);
    if (saved.adminName) l.adminName = saved.adminName;
    if (saved.score) l.score = cloneState(saved.score);
    var blob = saved.live;
    if (!blob) return;
    l.started = !!blob.started;
    l.adminName = blob.adminName || l.adminName;
    l.score = cloneState(blob.score || l.score || newScore());
    l.hands = cloneState(blob.hands || {});
    l.table = cloneState(blob.table || []);
    l.turn = blob.turn || "";
    l.hukam = blob.hukam || "";
    l.current = blob.current || null;
    l.prev = blob.prev || null;
    l.trick = blob.trick || [];
    l.trickStart = blob.trickStart || 0;
    l.locked = !!blob.locked;
    l.pendingWinner = blob.pendingWinner || "";
    l.trickSeq = blob.trickSeq || 0;
    l.perPlayer = blob.perPlayer || 0;
    l.mindiCollected = cloneState(blob.mindiCollected || { S: 0, D: 0, C: 0, H: 0 });
    l.botOffer = null;
    if (blob.hidden) {
      l.hidden = {
        suit: blob.hidden.suit,
        card: blob.hidden.card,
        holderName: blob.hidden.holderName || "",
        revealed: !!blob.hidden.revealed,
        socketId: "",
      };
      var holder = seatedOf(code).find(function (s) {
        return s.player === l.hidden.holderName;
      });
      if (holder) l.hidden.socketId = holder.socketId;
    }
  });
}

function resumePersistedRooms() {
  Object.keys(rooms).forEach(function (code) {
    var l = live[code];
    if (!l || !l.started) return;
    if (l.locked) {
      var seq = l.trickSeq;
      if (l.trickTimer) clearTimeout(l.trickTimer);
      l.trickTimer = setTimeout(function () {
        finishTrick(code, seq);
      }, 2000);
    }
    beginWait(code);
  });
}

function flushAndExit() {
  try {
    persistRooms();
  } catch (e) {}
  process.exit(0);
}

restoreSavedState();
process.on("SIGINT", flushAndExit);
process.on("SIGTERM", flushAndExit);

//Server Start
let PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  resumePersistedRooms();
  console.log(
    `Server is running in ${process.env.NODE_ENV} mode on port ${PORT}...`,
  );
});
