//Required files call up
var express = require("express");
var path = require("path");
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

//Defining global variables
var roomCode = [];
var playerName = [];
var gameType = [];
var maxCount = [];
var deckCount = [];
var playerCount = [];

//Main page render
app.get("/", (req, res) => {
  renderMain(res);
});

//Generates a short, easy to type room code (no confusing chars like 0/O, 1/I)
function generateRoomCode() {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var code;
  do {
    code = "";
    for (var k = 0; k < 6; ++k)
      code += chars[Math.floor(Math.random() * chars.length)];
  } while (roomCode.indexOf(code) !== -1);
  return code;
}

//Renders the main page with sensible defaults
function renderMain(res, opts) {
  res.render(
    "main",
    Object.assign(
      { error: "", tab: "create", code: "", players: 4, decks: 1 },
      opts,
    ),
  );
}

//Handle join room request (asks for room code on main page)
app.post("/joinroom", (req, res) => {
  var code = String(req.body.code || "")
    .trim()
    .toUpperCase();
  if (!roomCode.includes(code))
    return renderMain(res, {
      error: "Room not found. Check the code and try again.",
      tab: "join",
      code: code,
    });
  if (playerCount[code] >= maxCount[code])
    return renderMain(res, {
      error: "This room is already full.",
      tab: "join",
      code: code,
    });
  res.redirect("/" + code);
});

//Limits for creating a room
var MIN_PLAYERS = 4;
var MAX_PLAYERS = 10;
var MIN_DECKS = 1;
var MAX_DECKS = 4;

//Handle create room request (Mindi only)
app.post("/joingame", (req, res) => {
  var players = parseInt(req.body.player, 10);
  var decks = parseInt(req.body.decks, 10);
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
    });

  var room = generateRoomCode();
  roomCode.push(room);
  maxCount[room] = players;
  deckCount[room] = decks;
  playerCount[room] = 0;
  gameType[room] = "MindiCoat";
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
          name: cardNumber[n] + suits[s] + ".png",
        });
      }
    }
  }
  return deck;
}

//Creates the room
app.get("/:id", (req, res) => {
  var id = String(req.params.id).toUpperCase();
  var found = roomCode.find((e) => e == id);
  if (found && playerCount[id] < maxCount[id]) {
    var admin;
    if (playerCount[id] == 0) admin = true;
    else admin = false;
    if (gameType[id] == "MindiCoat")
      res.render("mindi", {
        roomCode: id,
        admin: admin,
        maxPlayers: maxCount[id],
        decks: deckCount[id],
      });
    else if (gameType[id] == "Judgement")
      res.render("play", {
        roomCode: id,
        admin: admin,
        gameType: gameType[id],
      });
    else res.render("declare", { roomCode: id, admin: admin });
  } else res.render("notfound");
});

//Socket Operation
io.on("connection", (socket) => {
  console.log("Connected");

  socket.on("name", (msg) => {
    socket.join(msg.roomCode);
    socket.name = msg.name;
    socket.roomCode = msg.roomCode;
    playerCount[msg.roomCode]++;
    playerName.push({
      player: msg.name,
      roomCode: msg.roomCode,
      socketId: socket.id,
    });
    io.in(msg.roomCode).emit("player", playerName);
  });

  socket.on("start", () => {
    var room = socket.roomCode;
    var sockets = [];
    for (var p = 0; p < playerName.length; ++p) {
      if (playerName[p].roomCode == room) sockets.push(playerName[p].socketId);
    }
    if (sockets.length === 0) return;

    var deck = buildDeck(deckCount[room] || 1);
    for (var k = 0; k < 5; ++k) shuffle(deck);
    while (deck[0].weight == deck[1].weight) shuffle(deck);

    var index = Math.floor(Math.random() * sockets.length);
    io.in(room).emit("firstTurn", deck[0], deck[1], index);

    //Cards that can't be dealt equally are dropped (lowest cards first, never a mindi)
    var perPlayer = Math.floor(deck.length / sockets.length);
    var leftover = deck.length - perPlayer * sockets.length;
    if (leftover > 0) {
      deck.sort((a, b) => a.weight - b.weight);
      deck.splice(0, leftover);
    }
    for (var k = 0; k < 5; ++k) shuffle(deck);
    for (var c = 0; c < perPlayer * sockets.length; ++c) {
      io.to(sockets[c % sockets.length]).emit("sendData", deck[c], perPlayer);
    }
  });

  socket.on("turn", (data, toast) => {
    io.in(socket.roomCode).emit("msg", data, toast);
  });

  socket.on("card", (data, username) => {
    io.in(socket.roomCode).emit("cardMsg", {
      username: username,
      data: data,
      maxCount: playerCount[socket.roomCode],
    });
  });

  socket.on("clear", () => {
    io.in(socket.roomCode).emit("clearBoard");
  });

  socket.on("showUI", () => {
    io.in(socket.roomCode).emit("getUI");
  });

  socket.on("hukam", (data) => {
    io.in(socket.roomCode).emit("hukamShow", data);
  });

  socket.on("sendScore", (data) => {
    io.in(socket.roomCode).emit("recScore", data);
  });

  socket.on("mindiHighlight", (data) => {
    io.in(socket.roomCode).emit("mindiAccepted", data);
  });

  socket.on("clearAll", () => {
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
    var index;
    for (index = 0; index < playerName.length; ++index) {
      if (playerName[index].player == socket.name) break;
    }
    playerName.splice(index, 1);
    playerCount[socket.roomCode]--;
    if (playerCount[socket.roomCode] == 0)
      roomCode.splice(roomCode.indexOf(socket.roomCode), 1);
    io.in(socket.roomCode).emit("player", playerName);
    io.in(socket.roomCode).emit("clearEverything");
  });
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
