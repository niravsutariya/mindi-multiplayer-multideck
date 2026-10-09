//End of game screen: fireworks and a fanfare for the winners, the middle finger and a sad trombone
//for the losers. Needs getAudio() and soundOn from mindi.js. Sounds are made with the Web Audio API.

var endScreen = null;       //{ root, stop } while the screen is open

//---------------- sounds ----------------
function endTone(ctx, dest, type, freq, start, length, volume, glideTo){
  var osc = ctx.createOscillator();
  var gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if(glideTo) osc.frequency.linearRampToValueAtTime(glideTo, start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(start);
  osc.stop(start + length + 0.05);
  return osc;
}

//Short rising fanfare
function playWinSound(ctx){
  var master = ctx.createGain();
  master.gain.value = 0.3;
  master.connect(ctx.destination);
  var t = ctx.currentTime + 0.05;
  [[523,0],[659,0.14],[784,0.28],[1047,0.42]].forEach(function(n){
    endTone(ctx, master, 'triangle', n[0], t + n[1], 0.3, 0.7);
    endTone(ctx, master, 'square', n[0]/2, t + n[1], 0.3, 0.12);
  });
  [523,659,784,1047].forEach(function(f){ endTone(ctx, master, 'triangle', f, t + 0.7, 1.4, 0.45); });
}

//One firecracker: a burst of filtered noise with a quick decay
function playPop(ctx, volume){
  var length = 0.25;
  var buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * length), ctx.sampleRate);
  var data = buffer.getChannelData(0);
  for(var k = 0; k < data.length; ++k)
    data[k] = (Math.random()*2 - 1) * Math.pow(1 - k/data.length, 3);
  var src = ctx.createBufferSource();
  src.buffer = buffer;
  var filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 600 + Math.random()*900;
  var gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start();
}

//"Wah wah wah waaah": a sad trombone
function playLoseSound(ctx){
  var master = ctx.createGain();
  master.gain.value = 0.28;
  var filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 900;
  master.connect(filter);
  filter.connect(ctx.destination);
  var t = ctx.currentTime + 0.05;
  [[311,0,0.45],[294,0.5,0.45],[277,1.0,0.45],[262,1.5,1.3]].forEach(function(n, i){
    var osc = endTone(ctx, master, 'sawtooth', n[0], t + n[1], n[2], 0.8, i == 3 ? n[0]*0.82 : n[0]*0.96);
    if(i == 3){                                   //last note wobbles
      var lfo = ctx.createOscillator();
      var depth = ctx.createGain();
      lfo.frequency.value = 6;
      depth.gain.value = 9;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      lfo.start(t + n[1]);
      lfo.stop(t + n[1] + n[2] + 0.05);
    }
  });
}

//---------------- fireworks ----------------
function startFireworks(canvas, onBang){
  var ctx2d = canvas.getContext('2d');
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = 0, H = 0;
  function resize(){
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W*dpr); canvas.height = Math.round(H*dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener('resize', resize);

  var rockets = [], sparks = [], running = true, last = performance.now(), nextLaunch = 0;

  function launch(){
    rockets.push({
      x: W*(0.12 + Math.random()*0.76), y: H + 10,
      vx: (Math.random()-0.5)*40, vy: -(H*0.75 + Math.random()*H*0.35),
      hue: Math.floor(Math.random()*360), targetY: H*(0.12 + Math.random()*0.35)
    });
  }
  function burst(x, y, hue){
    var n = 46 + Math.floor(Math.random()*30);
    for(var k = 0; k < n; ++k){
      var angle = Math.random()*Math.PI*2, speed = 40 + Math.random()*190;
      sparks.push({
        x: x, y: y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed,
        life: 1, decay: 0.45 + Math.random()*0.5,
        hue: hue + (Math.random()-0.5)*40, size: 1.6 + Math.random()*1.8
      });
    }
    if(onBang) onBang();
  }

  function frame(now){
    if(!running) return;
    var dt = Math.min((now - last)/1000, 0.05);
    last = now;
    ctx2d.globalCompositeOperation = 'destination-out';      //fade the old frame: trails
    ctx2d.fillStyle = 'rgba(0,0,0,0.22)';
    ctx2d.fillRect(0, 0, W, H);
    ctx2d.globalCompositeOperation = 'lighter';

    nextLaunch -= dt;
    if(nextLaunch <= 0){ launch(); if(Math.random() < 0.4) launch(); nextLaunch = 0.35 + Math.random()*0.5; }

    for(var r = rockets.length-1; r >= 0; --r){
      var rk = rockets[r];
      rk.x += rk.vx*dt; rk.y += rk.vy*dt; rk.vy += 160*dt;
      ctx2d.fillStyle = 'hsl('+rk.hue+',100%,75%)';
      ctx2d.beginPath(); ctx2d.arc(rk.x, rk.y, 2.4, 0, Math.PI*2); ctx2d.fill();
      if(rk.y <= rk.targetY || rk.vy >= -20){ burst(rk.x, rk.y, rk.hue); rockets.splice(r, 1); }
    }
    for(var s = sparks.length-1; s >= 0; --s){
      var sp = sparks[s];
      sp.vy += 120*dt; sp.vx *= 0.985; sp.vy *= 0.985;
      sp.x += sp.vx*dt; sp.y += sp.vy*dt; sp.life -= sp.decay*dt;
      if(sp.life <= 0){ sparks.splice(s, 1); continue; }
      ctx2d.fillStyle = 'hsla('+sp.hue+',100%,'+(55 + sp.life*20)+'%,'+sp.life+')';
      ctx2d.beginPath(); ctx2d.arc(sp.x, sp.y, sp.size*sp.life + 0.4, 0, Math.PI*2); ctx2d.fill();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  launch(); launch();

  return function stop(){
    running = false;
    window.removeEventListener('resize', resize);
  };
}

//---------------- the screen ----------------
function closeEndScreen(){
  if(!endScreen) return;
  endScreen.stop();
  if(endScreen.root.parentNode) endScreen.root.parentNode.removeChild(endScreen.root);
  endScreen = null;
}

function el(tag, className, text){
  var node = document.createElement(tag);
  if(className) node.className = className;
  if(text !== undefined) node.textContent = text;
  return node;
}

//opts: { outcome: 'win' | 'lose' | 'tie', winnerLine, why, totals }
function showEndScreen(opts){
  closeEndScreen();
  var root = el('div', 'end-screen end-' + opts.outcome);
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-live', 'polite');
  var stops = [];

  if(opts.outcome == 'win'){
    var canvas = el('canvas', 'end-fireworks');
    root.appendChild(canvas);
  }

  var card = el('div', 'end-card');
  var icon = el('div', 'end-icon');
  var title = el('h2', 'end-title');
  if(opts.outcome == 'win'){
    icon.textContent = '\uD83C\uDFC6';                       //trophy
    title.textContent = 'You win!';
  }
  else if(opts.outcome == 'lose'){
    icon.textContent = '\uD83D\uDD95';                       //middle finger
    icon.classList.add('finger');
    title.textContent = 'You lose!';
  }
  else{
    icon.textContent = '\uD83E\uDD1D';                       //handshake
    title.textContent = opts.winnerLine;
  }
  card.appendChild(icon);
  card.appendChild(title);
  if(opts.outcome != 'tie') card.appendChild(el('p', 'end-sub', opts.winnerLine));
  if(opts.why) card.appendChild(el('p', 'end-why', opts.why));

  var t = opts.totals;
  var table = el('div', 'end-table');
  table.appendChild(el('span', ''));
  table.appendChild(el('b', '', 'Mindi'));
  table.appendChild(el('b', '', 'Hands'));
  [['Team A', t.mindiA, t.handsA],['Team B', t.mindiB, t.handsB]].forEach(function(row){
    table.appendChild(el('span', 'end-team', row[0]));
    table.appendChild(el('span', 'end-num', String(row[1])));
    table.appendChild(el('span', 'end-num', String(row[2])));
  });
  card.appendChild(table);

  var close = el('button', 'btn gold end-close', 'Close');
  close.type = 'button';
  close.addEventListener('click', closeEndScreen);
  card.appendChild(close);
  root.appendChild(card);

  //losers get a few small ones raining down as well
  if(opts.outcome == 'lose'){
    for(var k = 0; k < 14; ++k){
      var drop = el('span', 'end-drop', '\uD83D\uDD95');
      drop.style.left = (4 + Math.random()*92) + '%';
      drop.style.fontSize = (20 + Math.random()*26) + 'px';
      drop.style.animationDelay = (Math.random()*4) + 's';
      drop.style.animationDuration = (3.5 + Math.random()*3) + 's';
      root.appendChild(drop);
    }
  }

  document.body.appendChild(root);

  var ctx = (typeof soundOn !== 'undefined' && soundOn) ? getAudio() : null;
  var canPlay = ctx && ctx.state === 'running';
  if(opts.outcome == 'win'){
    var lastPop = 0;
    stops.push(startFireworks(root.querySelector('canvas'), function(){
      if(!canPlay) return;
      var now = performance.now();
      if(now - lastPop < 120) return;
      lastPop = now;
      playPop(ctx, 0.25);
    }));
    if(canPlay) playWinSound(ctx);
    if(navigator.vibrate) navigator.vibrate([120, 60, 120, 60, 240]);
  }
  else if(opts.outcome == 'lose'){
    if(canPlay) playLoseSound(ctx);
    if(navigator.vibrate) navigator.vibrate([300, 100, 300]);
  }

  endScreen = {
    root: root,
    stop: function(){ stops.forEach(function(stop){ stop(); }); }
  };
}

//a new game starts: the screen is not needed any more
if(typeof socket !== 'undefined'){
  socket.on('getUI', closeEndScreen);
}
