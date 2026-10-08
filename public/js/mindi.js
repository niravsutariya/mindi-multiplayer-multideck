//Global Methods Declaration
const roomCode = document.getElementById('roomCode').innerHTML
const admin = document.getElementById('admin').innerHTML
var playCorner = document.getElementById('playCorner');
//Room settings chosen while creating the room
const maxPlayers = parseInt(document.getElementById('maxPlayers').innerHTML,10);
const decks = parseInt(document.getElementById('decks').innerHTML,10);
const totalMindis = 4*decks;            //every deck has four 10s
const MINDI_UNIT = 100;                 //score = hands + MINDI_UNIT * mindis
const mode = document.getElementById('mode').innerHTML;   //'katte' (cut) or 'hide' (hidden trump card)
//Hide mode: the leader puts one card face down, its suit is the secret trump
var needHide = false;                   //true while I still have to choose the hidden card
var hiddenSuit = null, hiddenEl = null; //my own face-down card (only I know it)
if(admin=='true'){
  document.getElementById('start').disabled = true;
  document.getElementById('end').style.visibility = 'hidden';
}
setSeatsVisibility('hidden');

//Shows/hides every seat around the table
function setSeatsVisibility(value){
  for(var s=1;s<=maxPlayers;++s)
    document.getElementById('player'+s+'detail').style.visibility = value;
}

//Score is stored as one number: hands + 100 * mindis
function formatScore(value){
  value = parseInt(value) || 0;
  return Math.floor(value/MINDI_UNIT) + 'M ' + (value%MINDI_UNIT) + 'H';
}

//Teams sit alternately: seats 1,3,5.. are Team A and seats 2,4,6.. are Team B
function teamTotals(){
  var t = {mindiA:0,mindiB:0,handsA:0,handsB:0};
  for(var k=0;k<playerNames.length;++k){
    var value = parseInt(score[playerNames[k]]) || 0;
    var m = Math.floor(value/MINDI_UNIT), h = value%MINDI_UNIT;
    if(k%2==0){ t.mindiA += m; t.handsA += h; }
    else{ t.mindiB += m; t.handsB += h; }
  }
  return t;
}

function teamNames(team){
  return playerNames.filter(function(_,k){ return k%2==team; }).join(', ');
}

//Glabal Variables
var turn,username,myrank,count = 0,totalCards=0,cardsCount = 0,unique = 0,expectedCards,hukam='',currentMax={},mindisuit=[];
var player1,player2,mindi=false;
var playerNames = [];
var counterSuit = [];
var score = {};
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
(async () => {
const { value: name } = await Swal.fire({
  title: 'Enter your name',
  input: 'text',
  inputValue: readLocal('mindiName') || '',   //remembered from last time
  allowOutsideClick: false,
  inputPlaceholder: 'Please enter your name',
  inputValidator: (value) => {
    if (!value) {
      return 'You need to enter name!'
    }
  }
})
//Remember name and room in this browser so it is quick to come back
writeLocal('mindiName', name);
writeLocal('mindiLastRoom', roomCode);
socket.emit('name',{name:name,roomCode:roomCode})
username = name;
})()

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
    (admin=='true' ? '<br><small>or press Start Now</small>' : '');
  countdownBox.style.display = 'block';
  if(admin=='true') document.getElementById('start').innerHTML = 'Start Now';
}
function hideCountdown(){
  countdownBox.style.display = 'none';
  if(admin=='true') document.getElementById('start').innerHTML = 'Start New Game';
}
socket.on('countdown',showCountdown);
socket.on('countdownCancel',hideCountdown);


//Whenever new player is added
socket.on('player',playerList =>{
  playerNames = [];
  var roomPlayers = playerList.filter(function(p){ return p.roomCode == roomCode; });
  if(admin=='true'){
    //Game can start only when the room is full
    document.getElementById('start').disabled = roomPlayers.length != maxPlayers;
  }
  var list = document.getElementById("livedata");
  var list2 = document.getElementById("players");
  var list3 = document.getElementById("score");
  if(admin == 'true')
    var scoreManage = document.getElementById('scoreManage');
  while (list.hasChildNodes())
    list.removeChild(list.firstChild);
  while (list2.hasChildNodes())
    list2.removeChild(list2.firstChild);
  while (list3.hasChildNodes())
    list3.removeChild(list3.firstChild);
  if(admin=='true'){
    while (scoreManage.hasChildNodes())
      scoreManage.removeChild(scoreManage.firstChild);
  }
  for(i=0; i<playerList.length; i++){
    if(playerList[i].roomCode == roomCode){
      var node = document.createElement("LI");
      var node2 = document.createElement("LI");
      var node3 = document.createElement("LI");
      if(admin == 'true'){
        var x = document.createElement("INPUT");
        x.setAttribute("type", "number");
        x.setAttribute('id',"add"+playerList[i].player)
        x.setAttribute('placeholder','+');
        x.setAttribute('inputmode','numeric');
        document.getElementById('scoreManage').appendChild(x);
      }
      var teamClass = (playerNames.length%2==0) ? 'teamA' : 'teamB';   //seats alternate between the teams
      playerNames.push(playerList[i].player)
      if(playerList[i].player == username)
        myrank = i;
      node.appendChild(document.createTextNode(playerList[i].player));
      node.className = teamClass;
      score[playerList[i].player] = 0;
      node2.appendChild(document.createTextNode(playerList[i].player));
      node2.className = teamClass;
      node3.appendChild(document.createTextNode(formatScore(score[playerList[i].player])));
      node.setAttribute("id",playerList[i].player);
      node3.setAttribute("id","score"+playerList[i].player);
      document.getElementById("livedata").appendChild(node);
      document.getElementById("players").appendChild(node2);
      document.getElementById("score").appendChild(node3);
    }
  }
})


//Start fuction (only for admin) to start the game
function start(){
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
  var n = Math.max(imgs.length, expectedCards || 0);
  var step = Math.max(18, Math.min(cardW*0.5, Math.floor((handWidth - cardW)/Math.max(n-1,1))));
  for(var k=0;k<imgs.length;++k)
    imgs[k].style.marginLeft = (k==0 ? 0 : -(cardW - step))+"px";
}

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
  expectedCards = e;

  var imgStack = document.getElementById('imgStack');

  counterSuit[data.suit]++;
  cards[data.suit].push(data);
  var elem = document.createElement("img");
  elem.src = '/images/'+data.name;
  elem.setAttribute("height", "200");
  elem.setAttribute("width", "150");
  elem.setAttribute('id',unique);
  imgStack.appendChild(elem);
  layoutHand();
  td = document.getElementById(unique);
  if (typeof window.addEventListener === 'function'){
    (function (_td) {
      td.addEventListener('click', function(){
          if(turn == username){
            let suit = _td.src.split("/").pop().split(".")[0];
            var suitIndex = suit.length - 1
            //Hide mode: the leader first picks the face-down trump card
            if(needHide){
              Swal.fire({
                title: 'Hide this card as trump?',
                text: 'It goes face down. Nobody sees it until a player cannot follow suit.',
                imageUrl: _td.src,
                imageHeight: 200,
                showCancelButton: true,
                confirmButtonText: 'Yes, hide it'
              }).then(function(result){
                if(result.value && needHide){
                  needHide = false;
                  hiddenSuit = suit[suitIndex];
                  hiddenEl = _td;
                  counterSuit[hiddenSuit]--;        //this card is not in my playable hand now
                  _td.style.visibility = 'hidden';
                  socket.emit('hideTrump',hiddenSuit);
                }
              });
              return;
            }
            if(count>0){
              let check = document.getElementById('play0').src;
              check = check.split("/").pop().split(".")[0];

              var checkIndex = check.length - 1
              if(check[checkIndex]!=suit[suitIndex] ){
                if(counterSuit[check[checkIndex]] != 0){
                  return;
                }else{
                  if(hukam==''){
                    if(mode=='hide')
                      socket.emit('revealTrump');            //hidden trump is shown
                    else
                      socket.emit('hukam',suit[suitIndex]);  //Katte: this cut sets the trump
                  }
                }
              }
            }
            counterSuit[suit[suitIndex]]--;

            _td.style.visibility='hidden'
            turn = playerNames[(myrank+1)%(playerNames.length)];
            socket.emit('turn',turn,false);
            socket.emit('card',_td.src,username);
          }
      });
    })(td);
  }
  ++unique;
  ++totalCards;
  if(totalCards == expectedCards)
    setCards();
  cardsCount = totalCards;
})

function setCards(){
  var index = 0;
  var dummy = cards['S'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/'+dummy[i].name;
    ++index;
  }
  dummy = cards['D'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/'+dummy[i].name;
    ++index;
  }
  dummy = cards['C'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/'+dummy[i].name;
    ++index;
  }
  dummy = cards['H'];
  dummy.sort((a,b) => (a.weight > b.weight) ? 1 : ((b.weight > a.weight) ? -1 : 0));
  for(i=0;i<dummy.length;++i){
    document.getElementById(index).src = '/images/'+dummy[i].name;
    ++index;
  }
}

//Highlight player with the turn
socket.on('msg',(data,toast)=>{
  if(admin=='true'){
    //Once every mindi is collected and the teams are not level, the game is decided
    var t = teamTotals();
    if(t.mindiA+t.mindiB == totalMindis && t.mindiA != t.mindiB && totalCards>0){
      document.getElementById('end').click();return;
    }
  }
  turn = data;
  if(toast){
    document.getElementById('snackbar').innerHTML = turn +'\'s Turn';
    showToast();
  }
  var name = document.getElementById(turn);
  for(i=0;i<playerNames.length;++i){
    document.getElementById(playerNames[i]).classList.remove('turn');
    document.getElementById('player'+(i+1)+'detail').classList.toggle('turn', document.getElementById('player'+(i+1)).innerHTML == turn);
  }
  name.classList.add('turn');
  

})

//This will called when player played some card
socket.on('cardMsg',data=>{
  var elem = document.createElement("img");
  elem.src = data.data;
  playCorner.appendChild(elem);
  elem.setAttribute('id','play'+count);
  ++count;
  if(admin=='true'){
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
    count = 0;
    turn = "";
    for(i=0;i<playerNames.length;++i){
      document.getElementById(playerNames[i]).classList.remove('turn');
      document.getElementById('player'+(i+1)+'detail').classList.remove('turn');
    }

    setTimeout(doit,2000);
  }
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
  while (playCorner.hasChildNodes())
    playCorner.removeChild(playCorner.firstChild);
})

//Asking user for next turn
function doit(){
  --totalCards;
  count = 0;
  //Hide mode: if the trump was never revealed, the face-down card comes back for the last hand
  if(mode=='hide' && hiddenSuit && totalCards==1)
    socket.emit('revealTrump');
  if(admin=='true'){
    if(mindi){
      document.getElementById('add'+currentMax.player).value = 1 + MINDI_UNIT*mindisuit.length;
      socket.emit('mindiHighlight',mindisuit);
    }
    else
      document.getElementById('add'+currentMax.player).value = 1;
    send();
    document.getElementById('add'+currentMax.player).value = '';
  }
  
  
  
  if(totalCards == 0){
    socket.emit('clearAll');
    return;
  }
  socket.emit('clear');
  
  mindi=false;
  mindisuit = [];
  if(admin == "true")
    checkTurn();
  currentMax = {};
}

function checkTurn(){
  turn = currentMax.player;
  socket.emit('turn',turn,true)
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
  totalCards = 0;
  turn = "";
  unique = 0;
  hukam ='';
  needHide = false;
  hiddenSuit = null;
  hiddenEl = null;
  cards = {
    'S':[],
    'D':[],
    'C':[],
    'H':[]
  }
  setSeatsVisibility('hidden');
  ['S','H','C','D'].forEach(function(suit){
    document.getElementById(suit+'10').style.opacity = 0.5;
    document.getElementById(suit+'10').style.border = "1px solid black";
    mindiCollected[suit] = 0;
    var caption = document.getElementById('mcount'+suit);
    if(caption) caption.innerHTML = '0/'+decks;
  });
  document.getElementById('hukam').src = '/images/NA.png';
  setHukamBox(false);


  if(admin=='true'){
    document.getElementById('start').style.visibility = 'visible'
    document.getElementById('end').style.visibility = 'hidden';
  }
  if(playerNames.length==maxPlayers){
    showResult();
  }
}

//Decides and shows the winning team: more mindi wins, equal mindi is decided by hands
function showResult(){
  var t = teamTotals();
  var scoreLines = "Mindi - Team A: "+t.mindiA+", Team B: "+t.mindiB+"<br>"+
                   "Hands - Team A: "+t.handsA+", Team B: "+t.handsB+"<br>";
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

  if(winner == -1){
    Swal.fire({ title: 'Scores!', html: scoreLines + "Game is Tie!" });
    return;
  }
  Swal.fire({
    title: teamNames(winner) + ' win' + (teamNames(winner).indexOf(',')==-1 ? 's' : '') + '!',
    html: why + scoreLines,
  });
}

//Send scoreboard
function send(){
  for(i =0 ;i<playerNames.length;++i)
  {
    if(document.getElementById('add'+playerNames[i]).value)
      score[playerNames[i]] = parseInt(score[playerNames[i]]) + parseInt(document.getElementById('add'+playerNames[i]).value);
  }
  socket.emit('sendScore',score);
}

//rec Scoreboard
socket.on('recScore',data=>{
  for(i=0;i<playerNames.length;++i){
    score[playerNames[i]] = data[playerNames[i]];
    document.getElementById('score'+playerNames[i]).innerHTML = formatScore(data[playerNames[i]]);
  }
})

//Clear Scoreboard
function clearScoreboard(){
  for(i=0;i<playerNames.length;++i)
    score[playerNames[i]] = 0;
  socket.emit('sendScore',score);
  start();
}

socket.on('clearEverything',()=>{
  clearEverything();
})

//UI only: the Hukam box is hidden while it would just show "NA" (no trump yet)
function setHukamBox(show){
  var box = document.querySelector('.hukam-box');
  if(box) box.classList.toggle('show', show);
}

socket.on('hukamShow',(data)=>{
  hukam = data;
  var s;
  if(hukam=='H')
    s = 'hearts.png'
  if(hukam=='S')
    s = 'spades.png'
  if(hukam=='C')
    s = 'club.png'
  if(hukam=='D')
    s = 'diamond.png'
  document.getElementById('hukam').src = '/images/'+s;
  setHukamBox(true);   //trump is final now
})

//Hide mode: somebody placed the face-down card, nobody (except them) knows the suit
socket.on('hukamHidden',(who)=>{
  document.getElementById('hukam').src = '/images/red_back.png';
  setHukamBox(true);   //Hide mode: show the face-down card, as before
  document.getElementById('snackbar').innerHTML = who + ' placed the hidden trump';
  showToast();
})

//Hide mode: trump revealed, my face-down card comes back to my hand
socket.on('hukamReturn',()=>{
  if(hiddenEl){
    hiddenEl.style.visibility = 'visible';
    counterSuit[hiddenSuit]++;
  }
  hiddenSuit = null;
  hiddenEl = null;
})

function endGame(){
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
  if(admin=='true'){
    document.getElementById('start').style.visibility = 'hidden';
    document.getElementById('end').style.visibility = 'visible';
  }
  for(i=0;i<playerNames.length;++i){
    if(playerNames[i]==username)
      break;
  }
  for(j=1;j<=playerNames.length;++j){
    document.getElementById('player'+j).innerHTML = playerNames[i];
    document.getElementById('player'+j+'detail').style.visibility = 'visible';
    document.getElementById('player'+j+'detail').className = 'seat ' + (i%2==0 ? 'teamA' : 'teamB');
    i= (++i)%playerNames.length;
  }
})

socket.on('mindiAccepted',data=>{
  for(i=0;i<data.length;++i){
    mindiCollected[data[i]]++;
    document.getElementById(data[i]+'10').style.opacity = 1;
    document.getElementById(data[i]+'10').style.border = "thick solid green";
    var caption = document.getElementById('mcount'+data[i]);
    if(caption) caption.innerHTML = mindiCollected[data[i]]+'/'+decks;
  }
})

socket.on('firstTurn',(card1,card2,index)=>{
  var s;
  if(card1.weight>card2.weight){
    s = "Team A will start the game"
    turn = playerNames[0];
  }
  else{
    turn = playerNames[1];
    s = "TeamB will start the game"
  }
  //Hide mode: the player who leads chooses the face-down trump card first
  needHide = (mode=='hide' && turn==username);
  swal.fire({
    title: s,
    html:"<div style='display:flex;justify-content:center;gap:16px'>"+
         "<div><img src='/images/"+card1.name+"' style='width:100px;max-width:38vw;border-radius:8px'><br><b>Team A</b></div>"+
         "<div><img src='/images/"+card2.name+"' style='width:100px;max-width:38vw;border-radius:8px'><br><b>Team B</b></div></div>",
  }).then(function(){
    if(needHide){
      Swal.fire({
        title: 'You lead the first hand',
        text: 'Click one card from your hand to place it face down. Its suit is the hidden trump.'
      });
    }
  });
  if(admin=='true')
    socket.emit('turn',turn,true)
})