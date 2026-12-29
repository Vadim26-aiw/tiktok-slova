const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { TikTokLiveConnection, WebcastEvent } = require('tiktok-live-connector');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const LEVELS = [
  { letters: ['С', 'Л', 'О', 'В', 'О'], words: ['СЛОВО', 'СОЛО', 'ВОЛ'] },
  { letters: ['М', 'О', 'Р', 'Е', 'К'], words: ['МОРЕ', 'КРЕМ', 'РОК', 'КОМ'] },
  { letters: ['С', 'О', 'Н', 'Ц', 'Е'], words: ['СОНЦЕ', 'СОН', 'НОС'] },
  { letters: ['К', 'Р', 'А', 'Ї', 'Н', 'А'], words: ['КРАЇНА', 'КРАН', 'РАНА', 'РАК', 'АРКА'] },
  { letters: ['З', 'І', 'Р', 'К', 'А'], words: ['ЗІРКА', 'РІКА', 'ЗІР', 'РАК'] },
  { letters: ['В', 'І', 'Т', 'Е', 'Р'], words: ['ВІТЕР', 'ТВІР', 'ВІР', 'РІВ'] },
  { letters: ['К', 'Н', 'И', 'Г', 'А'], words: ['КНИГА', 'ГИН', 'ГАК'] },
  { letters: ['М', 'І', 'С', 'Т', 'О'], words: ['МІСТО', 'МІСТ', 'СІМ', 'ТОМ'] },
  { letters: ['В', 'Е', 'С', 'Н', 'А'], words: ['ВЕСНА', 'СЕНА', 'САН', 'СВАН'] },
  { letters: ['П', 'О', 'Л', 'Е', 'Т'], words: ['ПОЛЕТ', 'ПОЛЕ', 'ПЛОТ', 'ЛОТ'] },
  { letters: ['Ш', 'К', 'О', 'Л', 'А'], words: ['ШКОЛА', 'КОЛА', 'ШОК', 'ЛАК'] },
  { letters: ['Б', 'Е', 'Р', 'Е', 'Г'], words: ['БЕРЕГ', 'ГЕРБ', 'БЕГ'] },
  { letters: ['С', 'В', 'І', 'Т', 'Л', 'О'], words: ['СВІТЛО', 'СВІТ', 'ЛІТО', 'СТІЛ', 'ЛІС'] },
  { letters: ['Д', 'О', 'Р', 'О', 'Г', 'А'], words: ['ДОРОГА', 'ГОРА', 'РОГА', 'РОД', 'ДАР'] },
  { letters: ['К', 'В', 'І', 'Т', 'К', 'А'], words: ['КВІТКА', 'КВІТ', 'ВІК', 'КІТ', 'АКТ'] }
];

let currentLevelIndex = 0;
let revealedWords = {};
let revealedHints = {};
let leaderboard = {};
let tiktokConnection = null;
let currentUsername = 'gift_power';
let isConnected = false;

function getTop5() {
  return Object.values(leaderboard)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

function getLevelState() {
  const lvl = LEVELS[currentLevelIndex];
  return {
    levelNumber: currentLevelIndex + 1,
    totalLevels: LEVELS.length,
    letters: lvl.letters,
    words: lvl.words.map(w => ({
      word: w,
      length: w.length,
      solved: Boolean(revealedWords[w]),
      solver: revealedWords[w] || null,
      hints: revealedHints[w] || []
    })),
    leaderboard: getTop5(),
    username: currentUsername,
    isConnected
  };
}

function nextLevel() {
  currentLevelIndex = (currentLevelIndex + 1) % LEVELS.length;
  revealedWords = {};
  revealedHints = {};
  io.emit('state_update', getLevelState());
}

function revealHintLetters(count, donorName) {
  const lvl = LEVELS[currentLevelIndex];
  let opened = 0;

  for (let i = 0; i < count; i++) {
    const candidates = [];
    for (const w of lvl.words) {
      if (revealedWords[w]) continue;
      const hints = revealedHints[w] || [];
      for (let idx = 0; idx < w.length; idx++) {
        if (!hints.includes(idx)) {
          candidates.push({ word: w, index: idx });
        }
      }
    }

    if (candidates.length === 0) break;

    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    if (!revealedHints[pick.word]) revealedHints[pick.word] = [];
    revealedHints[pick.word].push(pick.index);
    opened++;

    if (revealedHints[pick.word].length === pick.word.length) {
      revealedWords[pick.word] = { nickname: donorName, avatar: '' };
    }
  }

  if (opened > 0) {
    io.emit('hint_event', { donorName: donorName, opened: opened });
    io.emit('state_update', getLevelState());

    if (lvl.words.every(w => revealedWords[w])) {
      setTimeout(nextLevel, 3000);
    }
  }
}

function checkChatWord(text, userInfo) {
  if (!text) return;
  const clean = text.trim().toUpperCase().replace(/[^А-ЯІЇЄҐ]/g, '');
  if (!clean) return;

  const lvl = LEVELS[currentLevelIndex];
  if (lvl.words.includes(clean) && !revealedWords[clean]) {
    const uid = userInfo.uniqueId || 'unknown';
    const nick = userInfo.nickname || uid;
    const avatar = userInfo.profilePictureUrl || '';
revealedWords[clean] = {
      nickname: nick,
      avatar: avatar
    };

    if (!leaderboard[uid]) {
      leaderboard[uid] = {
        nickname: nick,
        avatar: avatar,
        score: 0
      };
    }
    leaderboard[uid].score += 1;
    leaderboard[uid].nickname = nick;
    if (avatar) leaderboard[uid].avatar = avatar;

    io.emit('state_update', getLevelState());

    if (lvl.words.every(w => revealedWords[w])) {
      setTimeout(nextLevel, 3000);
    }
  }
}

function connectToTikTok(username) {
  if (tiktokConnection) {
    try {
      tiktokConnection.disconnect();
    } catch (e) {}
  }

  currentUsername = String(username || 'gift_power').replace('@', '').trim();
  isConnected = false;
  io.emit('status', { connected: false, msg: 'Підключення до @' + currentUsername + '...' });

  tiktokConnection = new TikTokLiveConnection(currentUsername, {
    processInitialData: false
  });

  tiktokConnection.connect()
    .then(() => {
      isConnected = true;
      io.emit('status', { connected: true, msg: '@' + currentUsername });
      io.emit('state_update', getLevelState());
    })
    .catch(err => {
      isConnected = false;
      io.emit('status', { connected: false, msg: 'Офлайн або помилка' });
      io.emit('state_update', getLevelState());
    });

  tiktokConnection.on(WebcastEvent.CHAT, data => {
    const u = data.user || data;
    checkChatWord(data.comment, {
      uniqueId: u.uniqueId,
      nickname: u.nickname,
      profilePictureUrl: u.profilePictureUrl
    });
  });

  tiktokConnection.on(WebcastEvent.GIFT, data => {
    if (data.giftType === 1 && !data.repeatEnd) return;
    const u = data.user || data;
    const giftDetails = data.giftDetails || data;
    const coins = (giftDetails.diamondCount  data.diamondCount  1) * (data.repeatCount || 1);
    const donor = u.nickname  u.uniqueId  'Глядач';
    revealHintLetters(coins, donor);
  });

  tiktokConnection.on(WebcastEvent.DISCONNECTED, () => {
    isConnected = false;
    io.emit('status', { connected: false, msg: 'З’єднання втрачено' });
    io.emit('state_update', getLevelState());
  });
}

io.on('connection', socket => {
  socket.emit('state_update', getLevelState());

  socket.on('connect_tiktok', username => {
    connectToTikTok(username || currentUsername);
  });

  socket.on('manual_hint', () => {
    revealHintLetters(1, 'Підказка');
  });

  socket.on('skip_level', () => {
    nextLevel();
  });

  socket.on('reset_top', () => {
    leaderboard = {};
    io.emit('state_update', getLevelState());
  });
});

connectToTikTok(currentUsername);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Server running on port ' + PORT);
});
