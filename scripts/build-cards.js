// Builds the SVG playing cards used by the game: node scripts/build-cards.js
// Output (public/images/cards): 52 faces like "KH.svg" (rank + suit), "back.svg" and "suit-H.svg" icons.
//
// Design notes
// - Every card is a 300 x 400 drawing (3:4, the shape the game layout uses) with its own dark outline,
//   a white face and coloured pips, so it stands out on the dark table / dark theme as well as on the
//   light theme (the page itself only needs a matching rounded corner: 6.67% / 5%).
// - The rank and the small suit sit in the top-left corner and are repeated upside down in the opposite
//   corner. They are kept in a narrow strip because cards overlap in a hand and only that strip is visible.

var fs = require("fs");
var path = require("path");

var OUT = path.join(__dirname, "..", "public", "images", "cards");
var W = 300;
var H = 400;
var RED = "#d4202f";
var BLACK = "#1b2433";
var GOLD = "#d9a520";
var GOLD_DARK = "#8f6a12";
var OUTLINE = "#222b3a";

var SUITS = ["S", "H", "C", "D"];
var RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

function suitColor(suit) {
  return suit === "H" || suit === "D" ? RED : BLACK;
}

//Suit shapes, all drawn inside a 100 x 100 box
function suitShape(suit) {
  if (suit === "H")
    return '<path d="M50 90 C14 62 4 44 4 29 C4 15 15 6 28 6 C38 6 46 12 50 21 C54 12 62 6 72 6 C85 6 96 15 96 29 C96 44 86 62 50 90Z"/>';
  if (suit === "D")
    return '<path d="M50 4 C58 26 76 40 92 50 C76 60 58 74 50 96 C42 74 24 60 8 50 C24 40 42 26 50 4Z"/>';
  if (suit === "S")
    return '<path d="M50 4 C50 4 6 36 6 62 C6 76 17 86 31 86 C39 86 45 82 48 76 C47 88 43 95 35 97 L35 98 L65 98 L65 97 C57 95 53 88 52 76 C55 82 61 86 69 86 C83 86 94 76 94 62 C94 36 50 4 50 4Z"/>';
  return (
    '<circle cx="50" cy="28" r="22"/><circle cx="27" cy="63" r="22"/><circle cx="73" cy="63" r="22"/>' +
    '<path d="M46 56 C46 78 42 90 33 97 L67 97 C58 90 54 78 54 56Z"/>'
  );
}

function suitSymbol(suit) {
  return '<symbol id="suit" viewBox="0 0 100 100" fill="' + suitColor(suit) + '">' + suitShape(suit) + "</symbol>";
}

//A suit shape centred on (cx, cy); `flip` turns it upside down like the lower pips of a real card
function pip(cx, cy, size, flip) {
  var use = '<use href="#suit" x="' + r(cx - size / 2) + '" y="' + r(cy - size / 2) + '" width="' + size + '" height="' + size + '"/>';
  return flip ? '<g transform="rotate(180 ' + r(cx) + " " + r(cy) + ')">' + use + "</g>" : use;
}

function r(n) {
  return Math.round(n * 10) / 10;
}

//Pip positions for 2 - 10: [column, row]
var L = 105, C = 150, R = 195;
var PIPS = {
  "2": [[C, 88], [C, 312]],
  "3": [[C, 88], [C, 200], [C, 312]],
  "4": [[L, 88], [R, 88], [L, 312], [R, 312]],
  "5": [[L, 88], [R, 88], [C, 200], [L, 312], [R, 312]],
  "6": [[L, 88], [R, 88], [L, 200], [R, 200], [L, 312], [R, 312]],
  "7": [[L, 88], [R, 88], [C, 144], [L, 200], [R, 200], [L, 312], [R, 312]],
  "8": [[L, 88], [R, 88], [C, 144], [L, 200], [R, 200], [C, 256], [L, 312], [R, 312]],
  "9": [[L, 88], [R, 88], [L, 155], [R, 155], [C, 200], [L, 245], [R, 245], [L, 312], [R, 312]],
  "10": [[L, 88], [R, 88], [C, 121.5], [L, 155], [R, 155], [L, 245], [R, 245], [C, 278.5], [L, 312], [R, 312]],
};

//Rank and small suit in the corner (top-left) and again upside down (bottom-right)
function corners(rank, suit) {
  var color = suitColor(suit);
  var len = rank === "10" ? ' textLength="46" lengthAdjust="spacingAndGlyphs"' : "";
  var one =
    '<text x="36" y="64" text-anchor="middle" font-family="Georgia, \'Times New Roman\', serif" font-weight="700" font-size="60" fill="' +
    color + '"' + len + ">" + rank + "</text>" +
    '<use href="#suit" x="17" y="74" width="38" height="38"/>';
  return one + '<g transform="rotate(180 150 200)">' + one + "</g>";
}

//Upper half of a court card (the lower half is the same drawing turned around)
function courtHalf(rank, suit) {
  var color = suitColor(suit);
  var parts = [];
  //small suit in the panel corner
  parts.push('<use href="#suit" x="86" y="56" width="26" height="26"/>');
  //shoulders and collar
  parts.push('<path d="M94 198 C94 166 120 156 150 156 C180 156 206 166 206 198 Z" fill="' + color + '"/>');
  parts.push('<path d="M118 160 L150 190 L182 160" fill="none" stroke="' + GOLD + '" stroke-width="5" stroke-linejoin="round"/>');
  parts.push('<circle cx="150" cy="196" r="3.5" fill="' + GOLD + '"/>');

  if (rank === "Q") {
    var hair = '<path d="M124 112 C106 128 106 162 124 180 L137 160 C130 148 130 130 135 118 Z" fill="#7a4b1f"/>';
    parts.push(hair);
    parts.push('<g transform="translate(300 0) scale(-1 1)">' + hair + "</g>");
  }
  if (rank === "J") {
    var side = '<path d="M125 112 L126 134 L135 124 Z" fill="#5b3a1c"/>';
    parts.push(side);
    parts.push('<g transform="translate(300 0) scale(-1 1)">' + side + "</g>");
  }

  //face
  parts.push('<circle cx="150" cy="128" r="26" fill="#f8dcc2" stroke="#3a2a1a" stroke-width="2"/>');
  if (rank === "K") {
    parts.push('<path d="M126 130 C126 164 174 164 174 130 C167 148 133 148 126 130 Z" fill="#6b5a4a"/>');
  }
  parts.push('<circle cx="141" cy="124" r="2.8" fill="#2b2b2b"/><circle cx="159" cy="124" r="2.8" fill="#2b2b2b"/>');
  parts.push('<path d="M143 138 Q150 143 157 138" fill="none" stroke="#8a2f2f" stroke-width="2.4" stroke-linecap="round"/>');

  //headwear
  if (rank === "K") {
    parts.push('<path d="M121 108 L123 76 L137 93 L150 70 L163 93 L177 76 L179 108 Z" fill="' + GOLD + '" stroke="' + GOLD_DARK + '" stroke-width="2.5" stroke-linejoin="round"/>');
    parts.push('<rect x="120" y="103" width="60" height="9" rx="3" fill="' + GOLD_DARK + '"/>');
    parts.push('<circle cx="150" cy="92" r="4.5" fill="' + RED + '"/><circle cx="131" cy="99" r="3" fill="#fff"/><circle cx="169" cy="99" r="3" fill="#fff"/>');
  } else if (rank === "Q") {
    parts.push('<path d="M126 108 L128 88 L138 100 L150 80 L162 100 L172 88 L174 108 Z" fill="' + GOLD + '" stroke="' + GOLD_DARK + '" stroke-width="2.5" stroke-linejoin="round"/>');
    parts.push('<circle cx="128" cy="86" r="4" fill="#fff" stroke="' + GOLD_DARK + '"/><circle cx="150" cy="78" r="4.5" fill="#fff" stroke="' + GOLD_DARK + '"/><circle cx="172" cy="86" r="4" fill="#fff" stroke="' + GOLD_DARK + '"/>');
    parts.push('<path d="M124 168 Q150 192 176 168" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="1 7" stroke-linecap="round"/>');
  } else {
    parts.push('<path d="M121 107 C118 74 182 74 179 107 Z" fill="#2f6b57"/>');
    parts.push('<ellipse cx="150" cy="107" rx="33" ry="7" fill="#24523f"/>');
    parts.push('<path d="M171 90 C202 60 216 86 191 106" fill="none" stroke="' + GOLD + '" stroke-width="5" stroke-linecap="round"/>');
  }
  return parts.join("");
}

function cardFace(rank, suit) {
  var color = suitColor(suit);
  var body = "";
  if (rank === "A") {
    body =
      '<circle cx="150" cy="200" r="88" fill="none" stroke="' + color + '" stroke-opacity="0.22" stroke-width="3"/>' +
      pip(150, 200, 124, false);
  } else if (rank === "J" || rank === "Q" || rank === "K") {
    var half =
      courtHalf(rank, suit)
        .replace('<use href="#suit" x="86" y="56" width="26" height="26"/>', "");
    half = '<g transform="translate(150 198) scale(1.12) translate(-150 -198)">' + half + "</g>";
    body =
      '<rect x="78" y="46" width="144" height="308" rx="12" fill="#fbf3de" stroke="' + GOLD + '" stroke-width="3.5"/>' +
      '<rect x="85" y="53" width="130" height="294" rx="8" fill="none" stroke="' + color + '" stroke-opacity="0.45" stroke-width="1.5"/>' +
      '<use href="#suit" x="86" y="56" width="26" height="26"/>' +
      '<g transform="rotate(180 150 200)"><use href="#suit" x="86" y="56" width="26" height="26"/></g>' +
      half +
      '<g transform="rotate(180 150 200)">' + half + "</g>" +
      '<path d="M86 200 L214 200" stroke="' + GOLD + '" stroke-width="2.5"/>' +
      '<path d="M150 190 L160 200 L150 210 L140 200 Z" fill="' + GOLD + '" stroke="' + GOLD_DARK + '" stroke-width="1.5"/>';
  } else {
    body = PIPS[rank].map(function (p) { return pip(p[0], p[1], 54, p[1] > 200); }).join("");
  }

  return (
    svgOpen("Card " + rank + suit) +
    "<defs>" + suitSymbol(suit) +
    '<linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#f3eee3"/></linearGradient>' +
    "</defs>" +
    '<rect x="2" y="2" width="296" height="396" rx="18" fill="url(#face)" stroke="' + OUTLINE + '" stroke-width="4"/>' +
    '<rect x="9" y="9" width="282" height="382" rx="12" fill="none" stroke="' + color + '" stroke-opacity="0.16" stroke-width="1.5"/>' +
    body + corners(rank, suit) +
    "</svg>\n"
  );
}

function svgOpen(title) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" width="' + W + '" height="' + H + '" role="img">' +
    "<title>" + title + "</title>"
  );
}

function cardBack() {
  return (
    svgOpen("Card back") +
    "<defs>" +
    '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a3243a"/><stop offset="1" stop-color="#5a0f1f"/></linearGradient>' +
    '<pattern id="lattice" width="30" height="40" patternUnits="userSpaceOnUse">' +
    '<path d="M15 4 L26 20 L15 36 L4 20 Z" fill="none" stroke="#f3d98b" stroke-opacity="0.45" stroke-width="2"/>' +
    '<circle cx="15" cy="20" r="2.6" fill="#f3d98b" fill-opacity="0.55"/>' +
    "</pattern>" +
    '<symbol id="suit" viewBox="0 0 100 100" fill="#5a0f1f">' + suitShape("S") + "</symbol>" +
    "</defs>" +
    '<rect x="2" y="2" width="296" height="396" rx="18" fill="#ffffff" stroke="' + OUTLINE + '" stroke-width="4"/>' +
    '<rect x="14" y="14" width="272" height="372" rx="10" fill="url(#bg)"/>' +
    '<rect x="14" y="14" width="272" height="372" rx="10" fill="url(#lattice)"/>' +
    '<rect x="14" y="14" width="272" height="372" rx="10" fill="none" stroke="#f3d98b" stroke-width="3"/>' +
    '<rect x="24" y="24" width="252" height="352" rx="6" fill="none" stroke="#f3d98b" stroke-opacity="0.6" stroke-width="1.5"/>' +
    '<circle cx="150" cy="200" r="52" fill="#f3d98b" stroke="#8f6a12" stroke-width="3"/>' +
    '<circle cx="150" cy="200" r="44" fill="none" stroke="#5a0f1f" stroke-width="1.5"/>' +
    '<use href="#suit" x="124" y="174" width="52" height="52"/>' +
    "</svg>\n"
  );
}

function suitIcon(suit) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img">' +
    "<title>" + { S: "Spades", H: "Hearts", C: "Clubs", D: "Diamonds" }[suit] + "</title>" +
    '<g fill="' + suitColor(suit) + '" transform="translate(10 10) scale(0.8)">' + suitShape(suit) + "</g>" +
    "</svg>\n"
  );
}

fs.mkdirSync(OUT, { recursive: true });
var count = 0;
SUITS.forEach(function (suit) {
  RANKS.forEach(function (rank) {
    fs.writeFileSync(path.join(OUT, rank + suit + ".svg"), cardFace(rank, suit));
    ++count;
  });
  fs.writeFileSync(path.join(OUT, "suit-" + suit + ".svg"), suitIcon(suit));
});
fs.writeFileSync(path.join(OUT, "back.svg"), cardBack());
console.log("Wrote " + count + " cards, 4 suit icons and the card back to " + OUT);
