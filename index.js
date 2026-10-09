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
    };
  return live[room];
}

//Rooms saved before modes existed were all Katte
function modeOf(room) {
  return room && room.mode === "hide" ? "hide" : "katte";
}

//The players of one room in seat order. Only this list is sent to the clients (never other rooms' players).
function playersOf(room) {
  return playerName.filter(function (p) {
    return p.roomCode == room;
  });
}

function socketsIn(room) {
  return playerName
    .filter(function (p) {
      return p.roomCode == room;
    })
    .map(function (p) {
      return p.socketId;
    });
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
  if (socketsIn(code).length >= rooms[code].maxPlayers)
    return renderMain(res, {
      error: "This room is already full.",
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
  };
  saveRooms();
  res.redirect("/" + room);
});

//Cards declaration
var suits = ["C", "D", "H", "S"];
var cardNumber = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
var weight = [14, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

//Builds a shuffled-ready pile made of `decks` full 52 card decks
function buildDeck(decks) {
  var deck = [];
  for (var d = 0; d < decks; ++d) {
    for (var s = 0; s < 4; ++s) {
      for (var n = 0; n < 13; ++n) {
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

//Opens a saved room. The first player in an empty room is the owner (admin)
app.get("/:id(\\d{6})", (req, res) => {
  var id = req.params.id;
  var room = rooms[id];
  var inRoom = socketsIn(id).length;
  if (room && inRoom < room.maxPlayers) {
    res.render("mindi", {
      roomCode: id,
      admin: inRoom == 0,
      maxPlayers: room.maxPlayers,
      decks: room.decks,
      mode: modeOf(room),
      autoStartSeconds: AUTO_START_SECONDS,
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
  var sockets = socketsIn(room);
  if (!settings || sockets.length !== settings.maxPlayers) return false;

  var l = liveState(room);
  if (l.timer) {
    clearInterval(l.timer);
    l.timer = null;
  }
  l.started = true;
  l.hidden = null; //no hidden trump card yet in this game
  l.trick = [];
  l.locked = false;
  l.score = newScore(); //every new game starts from zero
  io.in(room).emit("teamScore", l.score);
  io.in(room).emit("getUI");

  var deck = buildDeck(settings.decks);
  for (var k = 0; k < 5; ++k) shuffle(deck);

  //Who plays (and is dealt) first. Seats are in joining order, seat s is in Team A when s is even.
  var names = playerName.filter((p) => p.roomCode === room).map((p) => p.player);
  var n = sockets.length;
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
  io.in(room).emit("firstTurn", {
    first: firstSeat,
    name: names[firstSeat],
    team: firstSeat % 2,
    reason: reason,
    previous: prev ? prev.name : "",
    draw: drawn,
  });

  //Cards that can't be dealt equally are dropped (lowest cards first, never a mindi)
  var perPlayer = Math.floor(deck.length / sockets.length);
  var leftover = deck.length - perPlayer * sockets.length;
  if (leftover > 0) {
    deck.sort((a, b) => a.weight - b.weight);
    deck.splice(0, leftover);
  }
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
      revealed: false,
    };
    io.to(l.hidden.socketId).emit("hiddenHeld");
  }
  for (var c = 0; c < dealt; ++c) {
    if (c === hiddenAt) continue;
    io.to(sockets[(firstSeat + c) % n]).emit("sendData", deck[c], perPlayer);
  }
  if (hiddenAt !== -1) {
    //everybody is told whose hand the face-down card was taken from (never which card it is)
    var from = playerName.find((p) => p.socketId === l.hidden.socketId);
    io.in(room).emit("hukamHidden", from ? from.player : "");
  }
  return true;
}

//---------------------------------------------------------------------------
//Socket Operation
//---------------------------------------------------------------------------
io.on("connection", (socket) => {
  console.log("Connected");

  socket.on("name", (msg) => {
    var room = rooms[msg.roomCode];
    if (!room || socketsIn(msg.roomCode).length >= room.maxPlayers) return;
    //Already joined with this connection
    if (playerName.some((p) => p.socketId === socket.id)) return;
    //Names are used to know whose turn it is, so two players can't share one
    msg.name = String(msg.name || "").trim().slice(0, 20);
    if (!msg.name) return;
    var taken = playerName.some(
      (p) =>
        p.roomCode === msg.roomCode &&
        String(p.player).toLowerCase() === msg.name.toLowerCase()
    );
    if (taken) {
      socket.emit("nameTaken");
      return;
    }
    socket.join(msg.roomCode);
    socket.emit("nameAccepted", msg.name);
    socket.emit("teamScore", liveState(msg.roomCode).score);
    socket.name = msg.name;
    socket.roomCode = msg.roomCode;
    playerName.push({
      player: msg.name,
      roomCode: msg.roomCode,
      socketId: socket.id,
    });
    room.lastUsed = Date.now();
    saveRooms();
    io.in(msg.roomCode).emit("player", playersOf(msg.roomCode));
    if (socketsIn(msg.roomCode).length === room.maxPlayers)
      beginCountdown(msg.roomCode);
  });

  //Owner pressed the start button (works during the countdown too)
  socket.on("start", () => {
    startGame(socket.roomCode);
  });

  socket.on("turn", (data, toast) => {
    io.in(socket.roomCode).emit("msg", data, toast);
  });

  //One card per player per hand, in seat order. Anything else is sent back.
  socket.on("card", (data, username) => {
    var room = socket.roomCode;
    var l = liveState(room);
    var seats = playerName.filter((p) => p.roomCode === room);
    var seat = seats.findIndex((p) => p.socketId === socket.id);
    if (seat === -1) return;

    var expected = l.trick.length ? (l.trickStart + l.trick.length) % seats.length : seat;
    if (l.locked || l.trick.indexOf(socket.id) !== -1 || seat !== expected) {
      socket.emit("cardRejected");
      //put everyone's "whose turn" back to the right player
      if (!l.locked && l.trick.length) io.in(room).emit("msg", seats[expected].player, false);
      return;
    }

    if (!l.trick.length) l.trickStart = seat;
    l.trick.push(socket.id);
    io.in(room).emit("cardMsg", {
      username: username,
      data: data,
      maxCount: socketsIn(room).length,
    });
    //Hand is complete: no more cards until the table is cleared
    if (l.trick.length >= seats.length) {
      l.trick = [];
      l.locked = true;
    }
  });

  socket.on("clear", () => {
    //Every player sends this; only the first one after a full hand matters
    liveState(socket.roomCode).locked = false;
    io.in(socket.roomCode).emit("clearBoard");
  });

  socket.on("showUI", () => {
    io.in(socket.roomCode).emit("getUI");
  });

  //Katte: the suit of the first cut is the trump and is shown to everyone
  socket.on("hukam", (data) => {
    io.in(socket.roomCode).emit("hukamShow", data);
  });

  //Hide: someone can't follow suit (or it's the last hand) so the trump is revealed
  //and the face-down card goes back to the hand it was taken from
  socket.on("revealTrump", () => {
    var room = socket.roomCode;
    var l = liveState(room);
    if (!l.hidden || l.hidden.revealed) return;
    l.hidden.revealed = true;
    //everyone sees the hidden card fly out of the Hukam box before the suit is shown
    var holder = playerName.find((p) => p.socketId === l.hidden.socketId);
    io.in(room).emit("hiddenReveal", {
      name: l.hidden.card.name,
      suit: l.hidden.suit,
      holder: holder ? holder.player : "",
    });
    io.in(room).emit("hukamShow", l.hidden.suit);
    io.to(l.hidden.socketId).emit("hukamReturn", l.hidden.card);
  });

  //The owner's screen works out who won each hand; the score is kept per team here
  socket.on("handResult", (data) => {
    var room = socket.roomCode;
    var l = liveState(room);
    if (!data || !room) return;
    var team = data.team === 1 ? "B" : "A";
    l.score[team].h += 1;
    l.score[team].m += Math.max(0, Math.min(parseInt(data.mindis, 10) || 0, 40));
    io.in(room).emit("teamScore", l.score);
  });

  socket.on("mindiHighlight", (data) => {
    io.in(socket.roomCode).emit("mindiAccepted", data);
  });

  socket.on("clearAll", () => {
    var l = liveState(socket.roomCode);
    //The game is over: remember who played first and which team won, for the next game
    if (l.current) {
      var played = l.score.A.h + l.score.B.h > 0;
      l.prev = { name: l.current.name, winner: played ? winnerOf(l.score) : -1 };
      l.current = null;
    }
    l.trick = [];
    l.locked = false;
    io.in(socket.roomCode).emit("clearEverything");
  });

  socket.on("myScore", (data) => {
    io.in(socket.roomCode).emit("declarePoints", data);
  });

  socket.on("declare", (data) => {
    io.in(socket.roomCode).emit("recDeclareOffer", data);
  });

  socket.on("toggle", () => {
    io.in(socket.roomCode).emit("toggleDeclare");
  });

  socket.on("disconnect", () => {
    console.log("user disconnected");
    var room = socket.roomCode;
    if (!room) return; //never entered a name
    var index = playerName.findIndex((p) => p.socketId == socket.id);
    if (index !== -1) playerName.splice(index, 1);

    //The room stays saved; the game just resets until everyone is back
    cancelCountdown(room);
    liveState(room).started = false;
    liveState(room).hidden = null;
    liveState(room).trick = [];
    liveState(room).locked = false;
    io.in(room).emit("player", playersOf(room));
    io.in(room).emit("clearEverything");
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

//Server Start
let PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(
    `Server is running in ${process.env.NODE_ENV} mode on port ${PORT}...`,
  );
});
