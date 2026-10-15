//Global Methods Declaration
const roomCode = document.getElementById('roomCode').innerHTML
var isAdmin = false;
var playCorner = document.getElementById('playCorner');
//Room settings chosen while creating the room
const maxPlayers = parseInt(document.getElementById('maxPlayers').innerHTML,10);
const decks = parseInt(document.getElementById('decks').innerHTML,10);
const totalMindis = 4*decks;            //every deck has four 10s
const mode = document.getElementById('mode').innerHTML;   //'katte' (cut) or 'hide' (hidden trump card)
const reconnectSeconds = parseInt((document.getElementById('reconnectSeconds')||{}).innerHTML,10) || 60;
//Hide mode: the system secretly keeps one dealt card face down (nobody knows which). Its suit is the trump.
var heldBack = false;                   //true while one of my cards is the hidden trump card
var paused = false;                     //true while we wait for a dropped player to reconnect
var named = false;                      //true after the server accepts our name (so a socket reconnect can rejoin)
var watching = false;                   //true when we are only watching (no seat, no hand)
setSeatsVisibility('hidden');

//Shows/hides every seat around the table
function setSeatsVisibility(value){
  for(var s=1;s<=maxPlayers;++s)
    document.getElementById('player'+s+'detail').style.visibility = value;
}

//Teams sit alternately: seats 1,3,5.. are Team A and seats 2,4,6.. are Team B.
//The score is kept per team: mindis (10s) won and hands won.
var teamScore = {A:{m:0,h:0},B:{m:0,h:0}};
function teamTotals(){
  return {mindiA:teamScore.A.m, mindiB:teamScore.B.m, handsA:teamScore.A.h, handsB:teamScore.B.h};
}

function teamNames(team){
  return playerNames.filter(function(_,k){ return k%2==team; }).join(', ');
}

function setBotNames(names){
  botNames = {};
  (names || []).forEach(function(n){ botNames[n] = true; });
}

function isBotName(name){
  return !!botNames[name];
}

//Glabal Variables
var turn,username,myrank,count = 0,totalCards=0,cardsCount = 0,unique = 0,expectedCards,hukam='',currentMax={},mindisuit=[],lastTrickSeq=0;
var player1,player2,mindi=false;
var playerNames = [];
var botNames = {};
var botOfferOpen = false;
var gameOn = false;
var lastPlayerList = [];
var counterSuit = [];
var handDealt = false;   //true once all my cards have arrived
var lastPlay = null;   //the card I just played, so it can be given back if the server refuses it
var mindiCollected = {S:0,D:0,C:0,H:0};
counterSuit['S'] = 0;
counterSuit['D'] = 0;
counterSuit['C'] = 0;
counterSuit['H'] = 0;
cards = {
  'S':[],
  'D':[],
  'C':[],
  'H':[]
}

//Connecting to server's socketS
var socket = io.connect();

//Ask Name to user
async function askName(note){
  const { value: name } = await Swal.fire({
    title: 'Enter your name',
    text: note || '',
    input: 'text',
    inputValue: readLocal('mindiName') || '',   //remembered from last time
    allowOutsideClick: false,
    inputPlaceholder: 'Please enter your name',
    inputValidator: (value) => {
      if (!value || !value.trim()) {
        return 'You need to enter name!'
      }
    }
  })
  username = name.trim();
  socket.emit('name',{name:username,roomCode:roomCode})
}

function joinWithSavedName(){
  var saved = readLocal('mindiName');
  if (saved && readLocal('mindiLastRoom') === roomCode) {
    username = saved.trim();
    socket.emit('name',{name:username,roomCode:roomCode});
    return;
  }
  askName('Use the same name to sit again if you were a player. A new name watches until the owner adds you.');
}

var joinSent = false;
function tryJoin(){
  if (named && username) {
    socket.emit('name',{name:username,roomCode:roomCode});
    return;
  }
  if (!named && !joinSent) {
    joinSent = true;
    joinWithSavedName();
  }
}
socket.on('connect', tryJoin);
if (socket.connected) tryJoin();

//Every player needs their own name (it decides whose turn it is)
socket.on('nameTaken',()=>{
  named = false;
  askName('This name is already used in this room. Please choose a different name.');
})
socket.on('roomFull',()=>{
  named = false;
  askName('This game is already in progress. Enter the same name you used to rejoin, or a new name to watch.');
})
socket.on('watchFull',()=>{
  named = false;
  askName('Too many people are watching this room. Try again in a moment.');
})
//Remember name and room in this browser so it is quick to come back
socket.on('nameAccepted',(name, info)=>{
  named = true;
  username = name;
  setWatching(!!(info && info.watching));
  writeLocal('mindiName', name);
  writeLocal('mindiLastRoom', roomCode);
})
socket.on('adminStatus', function(on){
  if (watching) applyAdmin(false);
  else applyAdmin(on);
})

//The server only allows one card per turn: if it refused mine, I get the card back
socket.on('cardRejected',()=>{
  if(!lastPlay || !lastPlay.elem) return;
  if(lastPlay.ghost && lastPlay.ghost.parentNode) lastPlay.ghost.parentNode.removeChild(lastPlay.ghost);
  lastPlay.elem.style.visibility='visible';
  counterSuit[lastPlay.suit]++;
  lastPlay = null;
  updatePlayable();
  //whose turn it is comes back from the server as a `msg` (the client must not guess)
})

//localStorage can be blocked (private mode), so never let it break the game
function readLocal(key){
  try{ return window.localStorage.getItem(key); }catch(e){ return null; }
}
function writeLocal(key,value){
  try{ window.localStorage.setItem(key,value); }catch(e){}
}

//Owner start button text / countdown banner
var countdownBox = document.getElementById('countdown');
function showCountdown(seconds){
  countdownBox.innerHTML = 'All players have joined!<br>Game starts in <b>'+seconds+'</b>'+
    (isAdmin ? '<br><small>or press Start Now</small>' : '');
  countdownBox.style.display = 'block';
  if(isAdmin) document.getElementById('start').innerHTML = 'Start Now';
}
function hideCountdown(){
  countdownBox.style.display = 'none';
  if(isAdmin) document.getElementById('start').innerHTML = 'Start New Game';
}
socket.on('countdown',showCountdown);
socket.on('countdownCancel',hideCountdown);


function drawPlayers(playerList){
  if (playerList) lastPlayerList = playerList;
  playerNames = [];
  botNames = {};
  var roomPlayers = lastPlayerList.filter(function(p){ return p.roomCode == roomCode; });
  if(isAdmin){
    var startBtn = document.getElementById('start');
    if (startBtn) startBtn.disabled = roomPlayers.length != maxPlayers;
  }
  var lists = [document.getElementById("teamAList"), document.getElementById("teamBList")];
  lists.forEach(function(list){
    while (list.hasChildNodes())
      list.removeChild(list.firstChild);
  });
  var canRemoveBot = isAdmin && !watching && !gameOn;
  for(i=0; i<lastPlayerList.length; i++){
    if(lastPlayerList[i].roomCode == roomCode){
      var node = document.createElement("LI");
      var team = playerNames.length%2;
      var pname = lastPlayerList[i].player;
      playerNames.push(pname)
      if(!watching && pname == username)
        myrank = playerNames.length-1;
      node.className = team==0 ? 'teamA' : 'teamB';
      if (lastPlayerList[i].away) node.classList.add('away');
      if (lastPlayerList[i].bot) {
        botNames[pname] = true;
        node.classList.add('bot');
      }
      node.setAttribute("id", pname);
      if (canRemoveBot && lastPlayerList[i].bot) {
        node.classList.add('owner-row');
        var label = document.createElement('span');
        label.textContent = pname;
        node.appendChild(label);
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'seat-btn danger';
        btn.textContent = 'Remove';
        btn.title = 'Remove this bot so a real player can sit';
        btn.addEventListener('click', function(n){
          return function(){ socket.emit('removeBot', n); };
        }(pname));
        node.appendChild(btn);
      } else {
        node.appendChild(document.createTextNode(pname));
      }
      lists[team].appendChild(node);
    }
  }
  if (watching) myrank = -1;
  layoutSeats();
  markAwaySeats(roomPlayers);
  renderWatchers();
}

socket.on('player', drawPlayers);

//Team scoreboard: the server keeps the score, everybody just shows it
socket.on('teamScore',data=>{
  teamScore = data;
  ['A','B'].forEach(function(t){
    document.getElementById('mindi'+t).innerHTML = data[t].m;
    document.getElementById('hands'+t).innerHTML = data[t].h;
  });
})


//Start fuction (only for admin) to start the game
function start(){
  if(watching) return;
  //Server checks the room is full, shows the table ('getUI') and deals from the room's decks
  socket.emit('start');
}

//Overlaps the cards of my hand so they fit the screen (more overlap for big multi-deck hands).
//Also runs whenever the screen size changes, e.g. when the phone is rotated.
function layoutHand(){
  var imgStack = document.getElementById('imgStack');
  if(!imgStack) return;
  var imgs = imgStack.getElementsByTagName('img');
  if(imgs.length == 0) return;
  var cardW = imgs[0].getBoundingClientRect().width || 120;
  var handWidth = Math.min(imgStack.parentElement.clientWidth - 24, 1000);
  //while the cards are still being dealt the spacing already counts the cards to come; later only what is left
  var n = handDealt ? imgs.length : Math.max(imgs.length, expectedCards || 0);
  var step = Math.max(18, Math.min(cardW*0.5, Math.floor((handWidth - cardW)/Math.max(n-1,1))));
  for(var k=0;k<imgs.length;++k)
    imgs[k].style.marginLeft = (k==0 ? 0 : -(cardW - step))+"px";
  layoutPlayed();
}

//Each played card sits on the felt in front of the player who played it (same oval as the seats).
function layoutPlayed(){
  var played = playCorner.getElementsByTagName('img');
  if(played.length == 0) return;
  var n = playerNames.length || maxPlayers;
  var ring = n >= 10 ? 0.64 : (n >= 8 ? 0.58 : 0.52);
  for(var k=0;k<played.length;++k){
    var card = played[k];
    var who = card.getAttribute('data-player');
    var pos = seatPercent(who);
    var left = 50, top = 50;
    if(pos){
      left = 50 + (pos.left - 50) * ring;
      top = 50 + (pos.top - 50) * ring;
    }
    card.style.left = left.toFixed(2) + '%';
    card.style.top = top.toFixed(2) + '%';
    card.style.setProperty('--rot', ((left - 50) * 0.35).toFixed(1) + 'deg');
    card.style.zIndex = String(2 + k);
    card.classList.toggle('lead', card.id === 'play0');
  }
}

function seatPercent(who){
  if(!who) return null;
  for(var s=1;s<=maxPlayers;++s){
    var nameEl = document.getElementById('player'+s);
    var seat = document.getElementById('player'+s+'detail');
    if(nameEl && seat && nameEl.textContent == who && seat.style.visibility != 'hidden'){
      return { left: parseFloat(seat.style.left) || 50, top: parseFloat(seat.style.top) || 50 };
    }
  }
  return null;
}

//---------------- bell sound for my turn ----------------
var soundOn = true;
try { soundOn = window.localStorage.getItem('mindiSound') !== 'off'; } catch(e) {}
var audioCtx = null;

function getAudio(){
  if(!audioCtx){
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if(!Ctx) return null;
    audioCtx = new Ctx();
  }
  if(audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

//Browsers only allow sound after a tap, so the first tap or key press unlocks it
['pointerdown','touchstart','keydown'].forEach(function(evt){
  document.addEventListener(evt, function unlock(){
    getAudio();
    document.removeEventListener(evt, unlock);
  }, {passive:true});
});

//Two soft bell strikes made with the Web Audio API (no sound file needed)
function ringBell(){
  if(!soundOn) return;
  var ctx = getAudio();
  if(!ctx || ctx.state !== 'running') return;
  var master = ctx.createGain();
  master.gain.value = 0.35;
  master.connect(ctx.destination);
  [[0, 988],[0.2, 1319]].forEach(function(strike){
    var start = ctx.currentTime + strike[0];
    [[1,0.6,1.5],[2.76,0.25,0.9],[5.4,0.1,0.5]].forEach(function(part){
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = strike[1]*part[0];
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(part[1], start+0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start+part[2]);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start+part[2]+0.05);
    });
  });
  if(navigator.vibrate) navigator.vibrate(150);
}

//Icon button in the top bar: sound on / off
(function(){
  var btn = document.getElementById('soundToggle');
  if(!btn) return;
  function paint(){
    btn.classList.toggle('off', !soundOn);
    var label = soundOn ? 'Turn bell sound off' : 'Turn bell sound on';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }
  paint();
  btn.addEventListener('click', function(){
    soundOn = !soundOn;
    try { window.localStorage.setItem('mindiSound', soundOn ? 'on' : 'off'); } catch(e) {}
    paint();
    if(soundOn) ringBell();                 //short preview
  });
})();

var layoutTimer = null;
function layoutHandSoon(){
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(layoutHand, 120);
}
window.addEventListener('resize', layoutHandSoon);
window.addEventListener('orientationchange', function(){
  layoutHandSoon();
  setTimeout(layoutHand, 500);      //some phones report the new size late
});
if(window.ResizeObserver){
  new ResizeObserver(layoutHandSoon).observe(document.getElementById('imgStack').parentElement);
}

//This method will be called whenever cards are received.
socket.on('sendData',(data,e)=>{
  if(watching) return;
  expectedCards = e;
  if(!Object.keys(handLeft).length){      //first card of a new deal: everybody holds e cards
    playerNames.forEach(function(name){ handLeft[name] = e; });
    renderHandCounts();
  }

  counterSuit[data.suit]++;
  cards[data.suit].push(data);
  addCardToHand(data, false);
  ++totalCards;
  if(totalCards == expectedCards){
    setCards();
    handDealt = true;
    layoutHand();
  }
  cardsCount = totalCards;
})

//On my turn: highlights the cards I am allowed to play and dims the others.
//Leading a hand: every card. Otherwise I must follow the led suit if I still have it.
function updatePlayable(){
  var imgs = document.getElementById('imgStack').getElementsByTagName('img');
  var myTurn = (turn == username) && !paused;
  //Hide mode: my hidden card came back but is still "flying" into my hand. It is my turn, so it must
  //be playable now (it may be the card I have to follow suit with): let it land at once.
  if(myTurn){
    var arriving = document.querySelector('#imgStack img[data-incoming]');
    if(arriving){
      arriving.removeAttribute('data-incoming');
      arriving.style.visibility = 'visible';
    }
  }
  var ledSuit = null;
  var led = document.getElementById('play0');
  if(myTurn && count>0 && led){
    var ledName = led.src.split("/").pop().split(".")[0];
    ledSuit = ledName[ledName.length-1];
  }
  var mustFollow = ledSuit && counterSuit[ledSuit] > 0;
  for(var k=0;k<imgs.length;++k){
    var card = imgs[k];
    var ok = false;
    if(myTurn && card.style.visibility != 'hidden'){
      var nm = card.src.split("/").pop().split(".")[0];
      ok = !mustFollow || nm[nm.length-1] == ledSuit;
    }
    card.classList.toggle('playable', ok);
    card.classList.toggle('blocked', myTurn && !ok && card.style.visibility != 'hidden');
  }
}

//Puts a card in my hand. `sorted` places it next to the cards of its suit (used when the hidden card comes back).
function addCardToHand(data, sorted){
  var imgStack = document.getElementById('imgStack');
  var elem = document.createElement("img");
  elem.src = '/images/cards/'+data.name;
  elem.setAttribute("height", "200");
  elem.setAttribute("width", "150");
  elem.setAttribute('id',unique);

  var before = null, lastSame = null;
  if(sorted){
    var imgs = imgStack.getElementsByTagName('img');
    for(var k=0;k<imgs.length;++k){
      var other = imgs[k].src.split("/").pop().split(".")[0];
      if(other[other.length-1] != data.suit) continue;
      lastSame = imgs[k];
      if(!before && getWeight(other) > data.weight) before = imgs[k];
    }
    if(!before && lastSame) before = lastSame.nextSibling;
  }
  imgStack.insertBefore(elem, before);   //null = at the end
  layoutHand();
  addedCard = elem;

  elem.addEventListener('click', function(){
      if(turn == username && !paused){
        let suit = elem.src.split("/").pop().split(".")[0];
        var suitIndex = suit.length - 1
        if(count>0){
          var ledEl = document.getElementById('play0');
          if(!ledEl){
            count = 0;
          } else {
          let check = ledEl.src;
          check = check.split("/").pop().split(".")[0];

          var checkIndex = check.length - 1
          if(check[checkIndex]!=suit[suitIndex] ){
            if(counterSuit[check[checkIndex]] != 0){
              return;
            }else{
              if(hukam==''){
                if(mode=='hide'){
                  socket.emit('revealTrump');            //I can't follow suit: the hidden trump is shown before my card
                  if(heldBack) return;                   //the hidden card is mine and comes back first: it may be the suit I must follow
                }
                else
                  socket.emit('hukam',suit[suitIndex]);  //Katte: this cut sets the trump
              }
            }
          }
          }
        }
        counterSuit[suit[suitIndex]]--;

        elem.style.visibility='hidden'
        var rect = elem.getBoundingClientRect();     //where the card flies from
        lastPlay = {elem: elem, suit: suit[suitIndex], rect: rect, ghost: null};
        if(!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)){
          //a copy stays where the card was until the server confirms the play, then it flies to the table
          var ghost = document.createElement('img');
          ghost.className = 'fly-card';
          ghost.src = elem.src;
          ghost.style.left = rect.left+'px';
          ghost.style.top = rect.top+'px';
          ghost.style.width = rect.width+'px';
          ghost.style.height = rect.height+'px';
          document.body.appendChild(ghost);
          lastPlay.ghost = ghost;
          setTimeout(function(){ if(ghost.parentNode) ghost.parentNode.removeChild(ghost); }, 4000);   //never leave it behind
        }
        turn = playerNames[(myrank+1)%(playerNames.length)];
        updatePlayable();                    //it is not my turn any more; the server confirms whose turn follows
        socket.emit('card',elem.src,username);
      }
  });
  ++unique;
}

function setCards(){
  var index = 0;
  var dummy = cards['S'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/cards/'+dummy[i].name;
    ++index;
  }
  dummy = cards['D'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/cards/'+dummy[i].name;
    ++index;
  }
  dummy = cards['C'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/cards/'+dummy[i].name;
    ++index;
  }
  dummy = cards['H'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/cards/'+dummy[i].name;
    ++index;
  }
}

//Highlight player with the turn
socket.on('msg',(data,toast)=>{
  if(isAdmin){
    //Once every mindi is collected and the teams are not level, the game is decided
    var t = teamTotals();
    if(t.mindiA+t.mindiB == totalMindis && t.mindiA != t.mindiB && totalCards>0){
      document.getElementById('end').click();return;
    }
  }
  turn = data;
  if(!turn) return;
  if(toast){
    var bar = document.getElementById('snackbar');
    if(bar) bar.innerHTML = turn +'\'s Turn';
    showToast();
  }
  var name = document.getElementById(turn);
  for(i=0;i<playerNames.length;++i){
    var el = document.getElementById(playerNames[i]);
    if(el) el.classList.remove('turn');
    var det = document.getElementById('player'+(i+1)+'detail');
    var pn = document.getElementById('player'+(i+1));
    if(det && pn) det.classList.toggle('turn', pn.textContent == turn);
  }
  if(name) name.classList.add('turn');
  updatePlayable();
  if(turn == username) ringBell();      //it is my turn to play
})

//Hide mode: if it is my turn and I have no card of the led suit, the hidden trump card is revealed
//right away, before I play. Only checked when a card lands on the table: the "turn" message of the
//next player arrives just BEFORE the card that was played, so the table count is not up to date then.
function checkAutoReveal(){
  if(mode!='hide' || hukam!='' || turn!=username || count==0 || totalCards<=0) return;
  var led = document.getElementById('play0');
  if(!led) return;
  var ledName = led.src.split("/").pop().split(".")[0];
  if(counterSuit[ledName[ledName.length-1]] > 0) return;      //I can follow suit
  socket.emit('revealTrump');
}

//A played card travels to its place on the table: from my hand if it is mine,
//otherwise from the avatar of the player who played it
function flyPlayedCard(target, who){
  if(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var to = target.getBoundingClientRect();
  var from = null;
  if(who == username && lastPlay && lastPlay.rect){
    from = lastPlay.rect;
  }
  else{
    for(var s=1;s<=maxPlayers;++s){
      if(document.getElementById('player'+s).textContent == who){
        var a = document.getElementById('player'+s+'img').getBoundingClientRect();
        var w = a.width, h = Math.round(w*1.333);       //starts as a small card on the avatar
        from = {left: a.left, top: a.top + a.height/2 - h/2, width: w, height: h};
        break;
      }
    }
  }
  if(!from || !from.width || !to.width) return;

  var fly = (who == username && lastPlay && lastPlay.ghost) ? lastPlay.ghost : null;   //my card is already waiting in place
  if(!fly){
    fly = document.createElement('img');
    fly.className = 'fly-card';
    fly.src = target.src;
    fly.style.left = from.left+'px';
    fly.style.top = from.top+'px';
    fly.style.width = from.width+'px';
    fly.style.height = from.height+'px';
    document.body.appendChild(fly);
  }
  if(who == username && lastPlay) lastPlay.ghost = null;
  target.style.animation = 'none';
  fly.getBoundingClientRect();                   //start position is painted before it moves
  fly.style.left = to.left+'px';
  fly.style.top = to.top+'px';
  fly.style.width = to.width+'px';
  fly.style.height = to.height+'px';
  setTimeout(function(){
    if(fly.parentNode) fly.parentNode.removeChild(fly);
  }, 450);
}

//This will called when player played some card
socket.on('cardMsg',data=>{
  var elem = document.createElement("img");
  elem.src = data.data;
  elem.setAttribute('id','play'+count);
  elem.setAttribute('data-player', data.username);
  elem.setAttribute('title', data.username);
  elem.alt = data.username;
  playCorner.appendChild(elem);
  layoutPlayed();
  ++count;
  flyPlayedCard(elem, data.username);
  if(data.username in handLeft){
    handLeft[data.username] = Math.max(0, handLeft[data.username]-1);
    renderHandCounts();
  }
  //my card is on the table for everybody now: take it out of my hand so the rest closes up and stays centred
  if(data.username == username && lastPlay && lastPlay.elem && lastPlay.elem.parentNode){
    lastPlay.elem.parentNode.removeChild(lastPlay.elem);
    lastPlay.elem = null;
    layoutHand();
  }
  if(isAdmin){
    let suit = (data.data).split("/").pop().split(".")[0];
    let suitindex = suit.length -1;
    if(suit.length==3){
      mindi = true;
      mindisuit.push(suit[suitindex]);
    }
    if(count==1){
      currentMax["player"] = data.username;
      currentMax["cardSuit"] = suit[suitindex];
      currentMax["card"] = getWeight(suit);
      currentMax["hukam"] =  (currentMax["cardSuit"]==hukam) ? true : false;
    }
    else{
      currentMax["hukam"] = (currentMax["cardSuit"]==hukam);   //the trump may have been revealed after the first card
      if(currentMax["hukam"] == true && suit[suitindex]==hukam && currentMax["card"]<=getWeight(suit)){   //<= : with several decks an identical card played later beats the earlier one
        currentMax["player"] = data.username;
        currentMax["cardSuit"] = suit[suitindex];
        currentMax["card"] = getWeight(suit);
        currentMax["hukam"] =  true;
      }
      else if(currentMax["hukam"] == false && suit[suitindex]==hukam){
        currentMax["player"] = data.username;
        currentMax["cardSuit"] = suit[suitindex];
        currentMax["card"] = getWeight(suit);
        currentMax["hukam"] =  true;
      }
      else if(currentMax["hukam"] == false && suit[suitindex]!=hukam && currentMax["card"]<=getWeight(suit) && suit[suitindex]==currentMax["cardSuit"]){   //<= : identical card played later wins
        currentMax["player"] = data.username;
        currentMax["cardSuit"] = suit[suitindex];
        currentMax["card"] = getWeight(suit);
        currentMax["hukam"] =  false;
      }

    }
  }
  if(count == data.maxCount){
    lastTrickSeq = data.trickSeq || lastTrickSeq;
    count = 0;
    turn = "";
    for(i=0;i<playerNames.length;++i){
      var nameEl = document.getElementById(playerNames[i]);
      if(nameEl) nameEl.classList.remove('turn');
      var det = document.getElementById('player'+(i+1)+'detail');
      if(det) det.classList.remove('turn');
    }
    if(watching){
      mindi=false;
      mindisuit = [];
      currentMax = {};
    } else {
    var seq = lastTrickSeq;
    var maxCopy = { player: currentMax.player };
    var mindiCopy = mindisuit.slice();
    var hadMindi = mindi;
    --totalCards;
    var remaining = totalCards;
    mindi=false;
    mindisuit = [];
    currentMax = {};
    setTimeout(function(){
      finishLocalTrick(seq, remaining, maxCopy, hadMindi, mindiCopy);
    }, 2000);
    }
  } else if(playerNames.length){
    var playedIdx = playerNames.indexOf(data.username);
    if(playedIdx>=0) turn = playerNames[(playedIdx+1)%playerNames.length];
  }
  updatePlayable();
  checkAutoReveal();
})

function getWeight(suit){
  if(suit.length==3)
    return 10;
  else if(suit[0]=='A')
    return 14;
  else if(suit[0]=='K')
    return 13;
  else if(suit[0]=='Q')
    return 12;
  else if(suit[0]=='J')
    return 11;
  else
    return parseInt(suit[0]);
}

//Clears the table
socket.on('clearBoard',()=>{
  count = 0;
  while (playCorner.hasChildNodes())
    playCorner.removeChild(playCorner.firstChild);
  updatePlayable();
})

//One trick is over: score it, then ask the server to empty the table.
//seq is captured when the last card lands, so a late timer cannot wipe the next trick.
function finishLocalTrick(seq, remaining, maxCopy, hadMindi, mindiCopy){
  if(watching) return;
  if(mode=='hide' && heldBack && remaining==1)
    socket.emit('revealTrump');
  if(isAdmin && maxCopy && maxCopy.player){
    if(hadMindi)
      socket.emit('mindiHighlight', mindiCopy);
    socket.emit('handResult',{team: playerNames.indexOf(maxCopy.player)%2, mindis: hadMindi ? mindiCopy.length : 0});
  }
  if(remaining == 0){
    socket.emit('clearAll');
    return;
  }
  socket.emit('clear', seq);
}

//Clear all boards - initialising to base values
function clearEverything(){
  while (playCorner.hasChildNodes())
    playCorner.removeChild(playCorner.firstChild);
  while (imgStack.hasChildNodes())
    imgStack.removeChild(imgStack.firstChild);
  for(i=0;i<playerNames.length;++i){
    document.getElementById(playerNames[i]).classList.remove('turn');
  }
  counterSuit['S'] = 0;
  counterSuit['D'] = 0;
  counterSuit['C'] = 0;
  counterSuit['H'] = 0;

  count = 0;
  lastTrickSeq = 0;
  totalCards = 0;
  handDealt = false;
  lastPlay = null;
  hiddenFrom = '';
  turn = "";
  unique = 0;
  hukam ='';
  heldBack = false;
  var flying = document.querySelectorAll('.reveal-card, .fly-card');
  for(var f=0;f<flying.length;++f) flying[f].parentNode.removeChild(flying[f]);
  cards = {
    'S':[],
    'D':[],
    'C':[],
    'H':[]
  }
  layoutSeats();
  handLeft = {};
  renderHandCounts();
  ['S','H','C','D'].forEach(function(suit){
    document.getElementById(suit+'10').style.opacity = 0.5;
    document.getElementById(suit+'10').style.border = "2px solid transparent";
    mindiCollected[suit] = 0;
    var caption = document.getElementById('mcount'+suit);
    if(caption) caption.innerHTML = '0/'+decks;
  });
  document.getElementById('hukam').src = '/images/NA.png';
  setHukamFrom('');
  setHukamBox(false);
  gameOn = false;
  drawPlayers();

  if(isAdmin){
    var startBtn = document.getElementById('start');
    var endBtn = document.getElementById('end');
    if (startBtn) {
      startBtn.style.visibility = 'visible';
      startBtn.disabled = playerNames.length != maxPlayers;
    }
    if (endBtn) endBtn.style.visibility = 'hidden';
  }
  if(playerNames.length==maxPlayers){
    showResult();
  }
}

//Decides and shows the winning team: more mindi wins, equal mindi is decided by hands
function showResult(){
  var t = teamTotals();
  if(t.handsA + t.handsB == 0) return;       //nothing was played (e.g. a player left before the game started)
  var winner = -1;
  var why = '';
  if(t.mindiA != t.mindiB){
    winner = t.mindiA > t.mindiB ? 0 : 1;
    var won = winner==0 ? t.mindiA : t.mindiB;
    why = (won == totalMindis)
      ? "Bingo !!!! Team "+(winner==0?'A':'B')+" has scored all "+totalMindis+" mindi against the opponent team<br>"
      : "";
  }
  else if(t.handsA != t.handsB){
    winner = t.handsA > t.handsB ? 0 : 1;
    why = "Oh that was close. Both teams have the same mindi!<br>";
  }

  //Full screen result: fireworks for the winners, the middle finger for the losers
  var mine = playerNames.indexOf(username);
  var outcome = (winner == -1 || mine == -1) ? 'tie' : ((mine%2 == winner) ? 'win' : 'lose');
  var names = winner == -1 ? '' : teamNames(winner);
  showEndScreen({
    outcome: outcome,
    winnerLine: winner == -1 ? "It's a tie!" :
      'Team '+(winner==0?'A':'B')+' ('+names+') win'+(names.indexOf(',')==-1 ? 's' : '')+'!',
    why: why.replace(/<br>/g,' ').trim(),
    totals: t
  });
}

socket.on('clearEverything',()=>{
  clearEverything();
})

//UI only: the Hukam box is hidden while it would just show "NA" (no trump yet)
function setHukamBox(show){
  var box = document.querySelector('.hukam-box');
  if(box) box.classList.toggle('show', show);
}

function setHukamSuit(suit){
  hukam = suit;
  setHukamFrom('');         //the trump is known now, no card is hidden any more
  var s = 'NA.png';
  if(hukam=='H') s = 'suit-H.svg';
  if(hukam=='S') s = 'suit-S.svg';
  if(hukam=='C') s = 'suit-C.svg';
  if(hukam=='D') s = 'suit-D.svg';
  document.getElementById('hukam').src = '/images/cards/'+s;
  setHukamBox(true);   //trump is final now
}

socket.on('hukamShow',(data)=>{
  setHukamSuit(data);
})

//Hide mode: the system hid a card face down, nobody knows its suit until it is revealed
var hiddenFrom = '';      //whose hand the face-down card was taken from (until it is revealed)
socket.on('hukamHidden',(holder)=>{
  //the face-down card is not in that player's hand, so their card count is one less until it is revealed
  hiddenFrom = holder || '';
  if(hiddenFrom in handLeft){
    handLeft[hiddenFrom] = Math.max(0, handLeft[hiddenFrom]-1);
    renderHandCounts();
  }
  document.getElementById('hukam').src = '/images/cards/back.svg';
  setHukamBox(true);
  setHukamFrom(holder ? holder+"'s card" : '');
  var bar = document.getElementById('snackbar');
  bar.textContent = (holder ? holder+"'s hand has a hidden card" : 'A card is hidden')+' as the trump. It shows when a player can\'t follow suit.';
  showToast();
})

//Small label under the Hukam box: which player's card is hidden (empty when nothing is hidden)
function setHukamFrom(text){
  var label = document.getElementById('hukamFrom');
  if(!label) return;
  label.textContent = text;
  label.title = text;
}

//Hide mode: the hidden card is revealed. It flies from the Hukam box to the middle of the table,
//turns face up, stays a few seconds and then disappears.
socket.on('hiddenReveal',(card)=>{
  //the card goes back to its owner's hand: their count is up by one again
  if(hiddenFrom && hiddenFrom in handLeft){
    handLeft[hiddenFrom] += 1;
    renderHandCounts();
  }
  hiddenFrom = '';
  showRevealedTrump(card);
})

//After its stay in the middle the card flies to whoever held it: into my hand if it is mine,
//otherwise to that player's seat
function flyRevealedHome(box, holder){
  var target = null;
  var incoming = holder == username ? document.querySelector('#imgStack img[data-incoming]') : null;
  if(incoming){
    target = incoming.getBoundingClientRect();
  }
  else if(holder){
    for(var s=1;s<=maxPlayers;++s){
      if(document.getElementById('player'+s).textContent == holder){
        target = document.getElementById('player'+s+'img').getBoundingClientRect();
        break;
      }
    }
  }
  if(target && target.width){
    box.style.left = Math.round(target.left)+'px';
    box.style.top = Math.round(target.top)+'px';
    box.style.width = Math.round(target.width)+'px';
    box.style.height = Math.round(target.height)+'px';
    if(!incoming) box.classList.add('out');          //fades out while it lands on the seat
  }
  else
    box.classList.add('out');
  setTimeout(function(){
    if(box.parentNode) box.parentNode.removeChild(box);
    if(incoming && incoming.parentNode){             //it has arrived: now it is a normal card of my hand
      incoming.removeAttribute('data-incoming');
      incoming.style.visibility = 'visible';
      updatePlayable();
    }
  }, 800);
}

function showRevealedTrump(card){
  var felt = document.querySelector('.felt').getBoundingClientRect();
  var from = document.getElementById('hukam').getBoundingClientRect();
  if(!from.width)                                  //Hukam box not visible: start from the table corner
    from = {left: felt.left, top: felt.top, width: 36, height: 36};
  var trickW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--trick-w')) || 70;
  var w = Math.round(trickW*1.5), h = Math.round(w*1.333);
  var startW = Math.max(from.width, 24), startH = Math.round(startW*1.333);

  var box = document.createElement('div');
  box.className = 'reveal-card';
  box.innerHTML = '<div class="flip"><img class="back" src="/images/cards/back.svg" alt="">'+
                  '<img class="front" src="/images/cards/'+card.name+'" alt="Hidden trump card"></div>';
  box.style.left = from.left+'px';
  box.style.top = from.top+'px';
  box.style.width = startW+'px';
  box.style.height = startH+'px';
  document.body.appendChild(box);
  box.getBoundingClientRect();                     //start position is painted before it moves

  box.style.left = Math.round(felt.left + felt.width/2 - w/2)+'px';
  box.style.top = Math.round(felt.top + felt.height/2 - h/2)+'px';
  box.style.width = w+'px';
  box.style.height = h+'px';

  setTimeout(function(){ box.firstChild.classList.add('turned'); }, 750);   //turns face up
  setTimeout(function(){ flyRevealedHome(box, card.holder); }, 750+600+2400);   //a few seconds in the middle, then home
}

//Hide mode: the system kept one of MY dealt cards face down. It counts as part of my hand.
socket.on('hiddenHeld',()=>{
  if(watching) return;
  heldBack = true;
  ++totalCards;
})

//Hide mode: trump revealed, my hidden card comes back to my hand
socket.on('hukamReturn',(card)=>{
  if(watching) return;
  if(!heldBack || !card) return;
  heldBack = false;
  counterSuit[card.suit]++;
  cards[card.suit].push(card);
  addCardToHand(card, true);
  //The card stays out of sight (and can't be played) until the reveal animation has flown it into my hand
  addedCard.style.visibility = 'hidden';
  addedCard.setAttribute('data-incoming', '1');
  updatePlayable();
})
var addedCard = null;     //the img element addCardToHand created last

function endGame(){
  if(watching) return;
  socket.emit('clearAll');
}

function showToast(){
  var x = document.getElementById('snackbar');
  x.className = "show";
  setTimeout(function(){
    x.className = x.className.replace('show','');
  },3000);
}

//Sent by the server whenever a game starts (owner button or automatic start)
socket.on('getUI',()=>{
  hideCountdown();
  paused = false;
  gameOn = true;
  drawPlayers();
  if(isAdmin){
    document.getElementById('start').style.visibility = 'hidden';
    document.getElementById('end').style.visibility = 'visible';
  }
  layoutSeats();
  handLeft = {};          //card counts show once the cards are dealt
  renderHandCounts();
})

//Small number on every seat: how many cards that player still holds
var handLeft = {};
function renderHandCounts(){
  for(var s=1;s<=maxPlayers;++s){
    var label = document.getElementById('player'+s+'cnt');
    if(!label) continue;
    var name = document.getElementById('player'+s).textContent;
    label.textContent = (name in handLeft) ? handLeft[name] : '';
  }
}

socket.on('mindiAccepted',data=>{
  for(i=0;i<data.length;++i){
    mindiCollected[data[i]]++;
    document.getElementById(data[i]+'10').style.opacity = 1;
    document.getElementById(data[i]+'10').style.border = "thick solid green";
    var caption = document.getElementById('mcount'+data[i]);
    if(caption) caption.innerHTML = mindiCollected[data[i]]+'/'+decks;
  }
})

function escapeHtml(text){
  return String(text).replace(/[&<>"']/g,function(ch){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
  });
}

//Who plays first. First game of a room: every player gets one card from the top of the shuffled pile
//and the highest card starts. Later games: the same player starts again if their team won the last
//game, otherwise the next player. d = {first, name, team, reason, previous, draw}
socket.on('firstTurn',(d)=>{
  turn = d.name;
  var who = escapeHtml(d.name);
  var team = 'Team '+(d.team==0?'A':'B');
  var html, title = who+' will start the game';

  if(d.draw){
    //smaller cards when many players are drawing
    var w = d.draw.length > 8 ? 56 : (d.draw.length > 4 ? 70 : 90);
    html = "<p style='margin:0 0 10px'>Each player drew a card from the top of the shuffled pile. The highest card starts.</p>"+
           "<div style='display:flex;flex-wrap:wrap;justify-content:center;gap:10px'>";
    d.draw.forEach(function(p,i){
      var win = (i == d.first);
      html += "<div style='width:"+(w+8)+"px;font-size:12px'>"+
              "<img src='/images/cards/"+p.name+"' style='width:"+w+"px;border-radius:6.67%/5%;"+
              (win ? "box-shadow:0 0 0 3px #f6d365,0 0 14px #f6d365;" : "opacity:.85;")+"'>"+
              "<br><b"+(win ? " style='color:#d9a520'" : "")+">"+escapeHtml(p.player)+"</b>"+
              "<br>"+(i%2==0?'Team A':'Team B')+"</div>";
    });
    html += "</div>";
  }
  else{
    var before = escapeHtml(d.previous);
    if(d.reason == 'next')
      html = before+"'s team lost the last game, so the next player starts: <b>"+who+"</b> ("+team+").";
    else if(d.reason == 'keep-tie')
      html = "The last game was a tie, so <b>"+who+"</b> ("+team+") starts again.";
    else
      html = before+"'s team won the last game, so <b>"+who+"</b> ("+team+") starts again.";
    html = "<p style='margin:0'>"+html+"</p>";
  }

  swal.fire({
    title: title,
    html: html,
  });
  if(isAdmin && !watching)
    socket.emit('turn',turn,true)
})

function setWatching(on){
  watching = !!on;
  document.body.classList.toggle('watching', watching);
  var chip = document.getElementById('watchChip');
  if (chip) chip.style.display = watching ? '' : 'none';
  var bar = document.getElementById('watchBar');
  if (bar) bar.style.display = watching ? '' : 'none';
  if (watching) applyAdmin(false);
  else renderWatchers();
}

var watcherNames = [];
function renderWatchers(){
  var box = document.getElementById('watchBox');
  var list = document.getElementById('watchList');
  if (!box || !list) return;
  while (list.firstChild) list.removeChild(list.firstChild);
  var canSeat = isAdmin && !watching && playerNames.length != maxPlayers;
  watcherNames.forEach(function(n){
    var li = document.createElement('LI');
    li.className = 'watcher-row';
    var label = document.createElement('span');
    label.textContent = n;
    li.appendChild(label);
    if (canSeat) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seat-btn';
      btn.textContent = 'Add';
      btn.title = 'Seat this person as a player';
      btn.addEventListener('click', function(){ socket.emit('seatWatcher', n); });
      li.appendChild(btn);
    }
    list.appendChild(li);
  });
  box.style.display = watcherNames.length ? '' : 'none';
}

socket.on('watchers', function(names){
  watcherNames = names || [];
  renderWatchers();
})

function applyAdmin(on){
  isAdmin = watching ? false : !!on;
  var box = document.getElementById('adminControls');
  if (box) box.style.display = isAdmin ? '' : 'none';
  var startBtn = document.getElementById('start');
  if (isAdmin && startBtn) startBtn.disabled = playerNames.length != maxPlayers;
  if (lastPlayerList.length) drawPlayers();
  else renderWatchers();
}

function markAwaySeats(list){
  var awayNames = {};
  (list || []).forEach(function(p){ if (p.away) awayNames[p.player] = true; });
  for (var s = 1; s <= maxPlayers; s++) {
    var el = document.getElementById('player'+s+'detail');
    var nm = document.getElementById('player'+s);
    if (el && nm) el.classList.toggle('away', !!awayNames[nm.textContent]);
  }
}

function layoutSeats(){
  if (!playerNames.length) {
    setSeatsVisibility('hidden');
    return;
  }
  var i;
  for (i = 0; i < playerNames.length; ++i) {
    if (playerNames[i] == username) break;
  }
  if (i >= playerNames.length) i = 0;
  for (var j = 1; j <= playerNames.length; ++j) {
    var seat = document.getElementById('player'+j+'detail');
    document.getElementById('player'+j).textContent = playerNames[i];
    seat.style.visibility = 'visible';
    seat.className = 'seat ' + (i%2==0 ? 'teamA' : 'teamB');
    if (isBotName(playerNames[i])) seat.classList.add('bot');
    if (turn && playerNames[i] == turn) seat.classList.add('turn');
    i = (++i) % playerNames.length;
  }
  layoutPlayed();
  for (var s = playerNames.length + 1; s <= maxPlayers; ++s) {
    document.getElementById('player'+s+'detail').style.visibility = 'hidden';
    document.getElementById('player'+s+'detail').classList.remove('turn', 'away', 'bot');
    document.getElementById('player'+s).textContent = 'Player '+s;
  }
}

function wipeBoardKeepScore(){
  while (playCorner.hasChildNodes()) playCorner.removeChild(playCorner.firstChild);
  var imgStack = document.getElementById('imgStack');
  while (imgStack.hasChildNodes()) imgStack.removeChild(imgStack.firstChild);
  counterSuit['S'] = 0;
  counterSuit['D'] = 0;
  counterSuit['C'] = 0;
  counterSuit['H'] = 0;
  cards = {S:[], D:[], C:[], H:[]};
  count = 0;
  lastTrickSeq = 0;
  totalCards = 0;
  handDealt = false;
  lastPlay = null;
  hiddenFrom = '';
  hukam = '';
  heldBack = false;
  unique = 0;
  mindi = false;
  mindisuit = [];
  currentMax = {};
  var flying = document.querySelectorAll('.reveal-card, .fly-card');
  for (var f = 0; f < flying.length; ++f) flying[f].parentNode.removeChild(flying[f]);
}

function rebuildMaxFromTable(table){
  currentMax = {};
  mindi = false;
  mindisuit = [];
  (table || []).forEach(function(item){
    var suit = String(item.src || '').split('/').pop().split('.')[0];
    var suitindex = suit.length - 1;
    if (suit.length == 3) {
      mindi = true;
      mindisuit.push(suit[suitindex]);
    }
    var w = getWeight(suit);
    if (!currentMax.player) {
      currentMax.player = item.username;
      currentMax.cardSuit = suit[suitindex];
      currentMax.card = w;
      currentMax.hukam = currentMax.cardSuit == hukam;
      return;
    }
    currentMax.hukam = (currentMax.cardSuit == hukam);
    if (currentMax.hukam == true && suit[suitindex] == hukam && currentMax.card <= w) {
      currentMax.player = item.username;
      currentMax.cardSuit = suit[suitindex];
      currentMax.card = w;
      currentMax.hukam = true;
    } else if (currentMax.hukam == false && suit[suitindex] == hukam) {
      currentMax.player = item.username;
      currentMax.cardSuit = suit[suitindex];
      currentMax.card = w;
      currentMax.hukam = true;
    } else if (currentMax.hukam == false && suit[suitindex] != hukam && currentMax.card <= w && suit[suitindex] == currentMax.cardSuit) {
      currentMax.player = item.username;
      currentMax.cardSuit = suit[suitindex];
      currentMax.card = w;
      currentMax.hukam = false;
    }
  });
}

function showReconnectWait(info){
  paused = true;
  updatePlayable();
  var who = (info.names || []).map(escapeHtml).join(', ');
  if (info.botOffer) {
    countdownBox.innerHTML = 'Waiting for the owner to add a bot for <b>'+who+'</b><br><small>The game continues in the same seats if a bot is added</small>';
  } else {
    countdownBox.innerHTML = 'Waiting for <b>'+who+'</b> to reconnect<br><b>'+info.left+'</b><br><small>Same game and turn if they are back within '+reconnectSeconds+'s</small>';
  }
  countdownBox.style.display = 'block';
}

socket.on('reconnectWait', function(info){
  if (!info) {
    paused = false;
    hideCountdown();
    updatePlayable();
    if (botOfferOpen && window.Swal) Swal.close();
    return;
  }
  showReconnectWait(info);
});

socket.on('botOffer', function(info){
  if (!isAdmin || watching) return;
  botOfferOpen = true;
  Swal.fire({
    title: 'Add a bot?',
    html: '<p style="margin:0"><b>'+escapeHtml((info.names || []).join(', '))+'</b> did not reconnect. Seat a bot so the game can continue?</p>',
    showCancelButton: true,
    confirmButtonText: 'Add bot',
    cancelButtonText: 'End game',
    allowOutsideClick: false,
    allowEscapeKey: false,
  }).then(function(res){
    botOfferOpen = false;
    socket.emit('botOfferReply', !!res.value);
  });
});

socket.on('resume', function(snap){
  if (!snap || !snap.started) return;
  if (snap.watching) setWatching(true);
  gameOn = !!snap.started;
  playerNames = snap.names || [];
  setBotNames(snap.bots);
  myrank = watching ? -1 : playerNames.indexOf(username);
  applyAdmin(snap.admin);
  hideCountdown();
  wipeBoardKeepScore();
  layoutSeats();
  if (isAdmin) {
    document.getElementById('start').style.visibility = 'hidden';
    document.getElementById('end').style.visibility = 'visible';
  }
  if (snap.score) {
    teamScore = snap.score;
    ['A','B'].forEach(function(t){
      document.getElementById('mindi'+t).innerHTML = teamScore[t].m;
      document.getElementById('hands'+t).innerHTML = teamScore[t].h;
    });
  }
  expectedCards = snap.perPlayer;
  (snap.hand || []).forEach(function(c){
    counterSuit[c.suit]++;
    cards[c.suit].push(c);
    addCardToHand(c, false);
  });
  totalCards = (snap.hand || []).length + (snap.hiddenHeld ? 1 : 0);
  cardsCount = totalCards;
  heldBack = !!snap.hiddenHeld;
  handDealt = true;
  if (document.getElementById('imgStack').children.length) {
    setCards();
    layoutHand();
  }
  handLeft = snap.handLeft || {};
  renderHandCounts();
  (snap.table || []).forEach(function(item, idx){
    var elem = document.createElement('img');
    elem.src = item.src;
    elem.setAttribute('id', 'play'+idx);
    if (item.username) {
      elem.setAttribute('data-player', item.username);
      elem.setAttribute('title', item.username);
      elem.alt = item.username;
    }
    playCorner.appendChild(elem);
  });
  count = (snap.table || []).length;
  lastTrickSeq = snap.trickSeq || 0;
  layoutPlayed();
  mindiCollected = {S:0,D:0,C:0,H:0};
  ['S','H','C','D'].forEach(function(suit){
    var n = (snap.mindiCollected && snap.mindiCollected[suit]) || 0;
    mindiCollected[suit] = n;
    document.getElementById(suit+'10').style.opacity = n ? 1 : 0.5;
    document.getElementById(suit+'10').style.border = n ? 'thick solid green' : '2px solid transparent';
    var caption = document.getElementById('mcount'+suit);
    if (caption) caption.innerHTML = n+'/'+decks;
  });
  if (snap.hukam) setHukamSuit(snap.hukam);
  else if (snap.hiddenFrom) {
    hiddenFrom = snap.hiddenFrom;
    document.getElementById('hukam').src = '/images/cards/back.svg';
    setHukamBox(true);
    setHukamFrom(snap.hiddenFrom+"'s card");
  }
  if (isAdmin) rebuildMaxFromTable(snap.table || []);
  turn = snap.turn;
  paused = !!(snap.away && snap.away.length);
  if (turn) {
    var nameEl = document.getElementById(turn);
    for (var i = 0; i < playerNames.length; ++i) {
      document.getElementById(playerNames[i]).classList.remove('turn');
      document.getElementById('player'+(i+1)+'detail').classList.toggle('turn', document.getElementById('player'+(i+1)).textContent == turn);
    }
    if (nameEl) nameEl.classList.add('turn');
  }
  markAwaySeats((snap.names || []).map(function(n){
    return { player: n, away: (snap.away || []).indexOf(n) !== -1 };
  }));
  updatePlayable();
  if (paused) showReconnectWait({ names: snap.away, left: snap.waitLeft || 0, botOffer: snap.botOffer });
});