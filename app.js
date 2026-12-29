(() => {
  const $ = (id) => document.getElementById(id);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const peers = new Map();
  const mediaCalls = new Map();
  const names = new Map();

  let peer = null;
  let hostConnection = null;
  let roomCode = '';
  let role = '';
  let nickname = 'Visitante';
  let screenStream = null;
  let toastTimer = null;

  const homeView = $('home-view');
  const roomView = $('room-view');
  const video = $('remote-video');
  const placeholder = $('video-placeholder');

  function makeCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
  }

  function hostId(code) {
    return `riviera-${code.toLowerCase()}`;
  }

  function getName() {
    const value = $('nickname').value.trim().replace(/[<>\n\r]/g, '').slice(0, 24);
    return value || 'Visitante';
  }

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function homeError(message = '') {
    $('home-error').textContent = message;
  }

  function status(message, type = '') {
    const el = $('connection-status');
    el.className = `status-pill ${type}`.trim();
    el.innerHTML = `<i></i> ${message}`;
  }

  function renderMembers(list) {
    const safeList = Array.isArray(list) ? list : [];
    $('participant-count').textContent = String(safeList.length);
    $('viewer-count').textContent = `${safeList.length} ${safeList.length === 1 ? 'participante' : 'participantes'}`;
    const container = $('participant-list');
    container.replaceChildren();
    safeList.forEach((member) => {
      const row = document.createElement('div');
      row.className = 'participant';
      const avatar = document.createElement('span');
      avatar.className = 'participant-avatar';
      avatar.textContent = (member.name || '?').trim().charAt(0).toUpperCase();
      const label = document.createElement('span');
      label.className = 'participant-name';
      label.textContent = member.name || 'Visitante';
      row.append(avatar, label);
      if (member.role === 'host') {
        const tag = document.createElement('span');
        tag.className = 'host-tag';
        tag.textContent = 'ANFITRIÃO';
        row.append(tag);
      }
      container.append(row);
    });
  }

  function enterRoom(code, nextRole) {
    roomCode = code;
    role = nextRole;
    homeView.classList.add('hidden');
    document.querySelector('.how-section').classList.add('hidden');
    roomView.classList.remove('hidden');
    $('room-code-display').textContent = `RIV-${code}`;
    $('room-title').textContent = role === 'host' ? 'Sua sala da Riviera' : 'Transmissão da Riviera';
    $('room-subtitle').textContent = role === 'host'
      ? 'Copie o convite e chame o pessoal para assistir.'
      : 'Você entrou na sala. Aguarde o anfitrião compartilhar a tela.';
    $('host-controls').classList.toggle('hidden', role !== 'host');
    $('viewer-controls').classList.toggle('hidden', role === 'host');
    $('placeholder-title').textContent = role === 'host' ? 'Sua sala está pronta' : 'Aguardando a transmissão';
    $('placeholder-copy').textContent = role === 'host'
      ? 'Clique em “Compartilhar tela” quando estiver pronto.'
      : 'Quando o anfitrião compartilhar a tela, ela aparecerá aqui.';
    $('streamer-name').textContent = nickname.toLocaleUpperCase('pt-BR');
    video.srcObject = null;
    video.muted = role === 'host';
    placeholder.classList.remove('hidden');
    $('video-label').classList.add('hidden');
    status('Conectado', 'connected');
    renderMembers(role === 'host' ? [{ id: 'host', name: nickname, role: 'host' }] : []);
  }

  function broadcastMembers() {
    const list = [{ id: 'host', name: nickname, role: 'host' }];
    for (const [id, name] of names.entries()) list.push({ id, name, role: 'viewer' });
    renderMembers(list);
    peers.forEach((conn) => {
      if (conn.open) conn.send({ type: 'members', members: list });
    });
  }

  function closeMediaCall(id) {
    const call = mediaCalls.get(id);
    if (call) call.close();
    mediaCalls.delete(id);
  }

  function callViewer(id) {
    if (role !== 'host' || !screenStream || !peer || !names.has(id)) return;
    closeMediaCall(id);
    const call = peer.call(id, screenStream, { metadata: { room: roomCode } });
    if (!call) return;
    mediaCalls.set(id, call);
    call.on('close', () => mediaCalls.delete(id));
    call.on('error', () => mediaCalls.delete(id));
  }

  function sendToViewers(data) {
    peers.forEach((conn) => {
      if (conn.open) conn.send(data);
    });
  }

  function handleViewerConnection(conn) {
    conn.on('open', () => {
      if (peers.size >= 8) {
        conn.send({ type: 'full' });
        setTimeout(() => conn.close(), 250);
        return;
      }
      peers.set(conn.peer, conn);
      conn.on('data', (message) => {
        if (message?.type === 'hello') {
          const safe = String(message.name || 'Visitante').replace(/[<>\n\r]/g, '').slice(0, 24) || 'Visitante';
          names.set(conn.peer, safe);
          conn.send({ type: 'stream-state', active: Boolean(screenStream) });
          broadcastMembers();
          if (screenStream) callViewer(conn.peer);
        } else if (message?.type === 'leave') {
          conn.close();
        }
      });
      conn.on('close', () => {
        peers.delete(conn.peer);
        names.delete(conn.peer);
        closeMediaCall(conn.peer);
        broadcastMembers();
      });
      conn.on('error', () => {
        peers.delete(conn.peer);
        names.delete(conn.peer);
        closeMediaCall(conn.peer);
        broadcastMembers();
      });
    });
  }

  function showPeerError(error, isHost = false) {
    if (error.type === 'peer-unavailable') {
      homeError('Não encontrei essa sala. Confira o código ou peça um convite novo.');
    } else if (error.type === 'unavailable-id') {
      homeError('Esse código já está em uso. Clique em “Criar minha sala” para gerar outro.');
    } else if (error.type === 'network' || error.type === 'socket-error' || error.type === 'server-error') {
      homeError('O serviço de conexão está indisponível. Tente novamente em instantes.');
    } else if (isHost) {
      homeError('Não foi possível abrir a sala. Tente novamente.');
    }
  }

  function closeEverything({ tellHost = false } = {}) {
    if (tellHost && hostConnection?.open) hostConnection.send({ type: 'leave' });
    if (screenStream) {
      screenStream.getTracks().forEach((track) => track.stop());
      screenStream = null;
    }
    for (const call of mediaCalls.values()) call.close();
    mediaCalls.clear();
    for (const conn of peers.values()) conn.close();
    peers.clear();
    names.clear();
    hostConnection?.close();
    hostConnection = null;
    if (peer && !peer.destroyed) peer.destroy();
    peer = null;
    video.srcObject = null;
  }

  function goHome(message = '') {
    closeEverything({ tellHost: role === 'viewer' });
    roomCode = '';
    role = '';
    $('share-screen').classList.remove('hidden');
    $('stop-screen').classList.add('hidden');
    $('host-status-text').textContent = 'Sua sala está pronta.';
    roomView.classList.add('hidden');
    homeView.classList.remove('hidden');
    document.querySelector('.how-section').classList.remove('hidden');
    renderMembers([]);
    homeError('');
    if (message) toast(message);
  }

  function finishViewer(message) {
    if (role === 'viewer') goHome(message);
  }

  function createRoomPeer(attempt = 0) {
    const code = makeCode();
    const candidate = new Peer(hostId(code));
    peer = candidate;
    candidate.on('open', () => {
      if (peer !== candidate) return;
      enterRoom(code, 'host');
    });
    candidate.on('connection', handleViewerConnection);
    candidate.on('call', (call) => call.close());
    candidate.on('error', (error) => {
      if (peer !== candidate) return;
      if (error.type === 'unavailable-id' && attempt < 4) {
        candidate.destroy();
        createRoomPeer(attempt + 1);
      } else {
        candidate.destroy();
        peer = null;
        $('create-room').disabled = false;
        showPeerError(error, true);
      }
    });
  }

  function createRoom() {
    homeError('');
    nickname = getName();
    if (typeof Peer === 'undefined') return homeError('A biblioteca de conexão não carregou. Atualize a página e tente novamente.');
    $('create-room').disabled = true;
    createRoomPeer();
    setTimeout(() => { if (homeView && !homeView.classList.contains('hidden')) $('create-room').disabled = false; }, 10000);
  }

  function joinRoom() {
    homeError('');
    nickname = getName();
    const code = $('room-code').value.toUpperCase().replace(/^RIV-/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (code.length !== 6) return homeError('Digite os seis caracteres do código da sala.');
    if (typeof Peer === 'undefined') return homeError('A biblioteca de conexão não carregou. Atualize a página e tente novamente.');
    $('join-form').querySelector('button[type="submit"]').disabled = true;
    const guestPeer = new Peer();
    peer = guestPeer;
    guestPeer.on('open', () => {
      if (peer !== guestPeer) return;
      const conn = guestPeer.connect(hostId(code), { reliable: true });
      hostConnection = conn;
      conn.on('open', () => {
        enterRoom(code, 'viewer');
        conn.send({ type: 'hello', name: nickname });
      });
      conn.on('data', (message) => {
        if (message?.type === 'members') renderMembers(message.members);
        if (message?.type === 'stream-state' && !message.active) {
          placeholder.classList.remove('hidden');
          $('video-label').classList.add('hidden');
          $('placeholder-title').textContent = 'Aguardando a transmissão';
          $('placeholder-copy').textContent = 'O anfitrião ainda não começou a compartilhar a tela.';
        }
        if (message?.type === 'stream-state' && message.active) {
          $('placeholder-title').textContent = 'Aguardando o vídeo';
          $('placeholder-copy').textContent = 'A transmissão começou. Conectando ao anfitrião…';
        }
        if (message?.type === 'full') {
          conn.close();
          goHome('A sala já está cheia.');
        }
        if (message?.type === 'room-closed') goHome('O anfitrião encerrou a sala.');
      });
      conn.on('close', () => finishViewer('A conexão com a sala foi encerrada.'));
      conn.on('error', (error) => {
        if (role !== 'viewer') {
          $('join-form').querySelector('button[type="submit"]').disabled = false;
          showPeerError(error);
        }
      });
    });
    guestPeer.on('call', (call) => {
      call.answer();
      call.on('stream', (stream) => {
        video.srcObject = stream;
        video.muted = false;
        video.play().catch(() => {});
        placeholder.classList.add('hidden');
        $('video-label').classList.remove('hidden');
      });
      call.on('close', () => {
        if (role === 'viewer') {
          video.srcObject = null;
          placeholder.classList.remove('hidden');
          $('video-label').classList.add('hidden');
        }
      });
    });
    guestPeer.on('error', (error) => {
      if (peer !== guestPeer) return;
      if (error.type === 'peer-unavailable') {
        guestPeer.destroy();
        peer = null;
        hostConnection = null;
        $('join-form').querySelector('button[type="submit"]').disabled = false;
        showPeerError(error);
      } else if (role !== 'viewer') {
        $('join-form').querySelector('button[type="submit"]').disabled = false;
        showPeerError(error);
      }
    });
    setTimeout(() => { if (role !== 'viewer') $('join-form').querySelector('button[type="submit"]').disabled = false; }, 10000);
  }

  function shareWith(id) {
    if (!screenStream || !peer) return;
    closeMediaCall(id);
    const call = peer.call(id, screenStream, { metadata: { room: roomCode } });
    if (!call) return;
    mediaCalls.set(id, call);
    call.on('close', () => mediaCalls.delete(id));
    call.on('error', () => mediaCalls.delete(id));
  }

  async function startSharing() {
    if (role !== 'host') return;
    if (!navigator.mediaDevices?.getDisplayMedia) return toast('Seu navegador não permite compartilhar a tela. Use uma versão atualizada do Chrome ou Edge.');
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 } }, audio: true });
      const track = screenStream.getVideoTracks()[0];
      if (track) track.addEventListener('ended', () => stopSharing(true), { once: true });
      video.srcObject = screenStream;
      video.muted = true;
      video.play().catch(() => {});
      placeholder.classList.add('hidden');
      $('video-label').classList.remove('hidden');
      $('share-screen').classList.add('hidden');
      $('stop-screen').classList.remove('hidden');
      $('host-status-text').textContent = 'Sua tela está sendo transmitida.';
      sendToViewers({ type: 'stream-state', active: true });
      for (const id of names.keys()) shareWith(id);
    } catch (error) {
      if (error.name !== 'NotAllowedError') toast('Não foi possível iniciar a transmissão. Tente novamente.');
    }
  }

  function stopSharing(fromBrowser = false) {
    if (!screenStream) return;
    const oldStream = screenStream;
    screenStream = null;
    oldStream.getTracks().forEach((track) => {
      if (!fromBrowser || track.readyState !== 'ended') track.stop();
    });
    for (const id of mediaCalls.keys()) closeMediaCall(id);
    sendToViewers({ type: 'stream-state', active: false });
    video.srcObject = null;
    placeholder.classList.remove('hidden');
    $('video-label').classList.add('hidden');
    $('share-screen').classList.remove('hidden');
    $('stop-screen').classList.add('hidden');
    $('host-status-text').textContent = 'Sua transmissão foi encerrada.';
  }

  function inviteUrl() {
    const url = new URL(location.href);
    url.searchParams.set('room', `RIV-${roomCode}`);
    return url.toString();
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl());
      toast('Convite copiado! Envie para quem vai assistir.');
    } catch (_error) {
      const input = document.createElement('textarea');
      input.value = inviteUrl();
      document.body.append(input);
      input.select();
      document.execCommand('copy');
      input.remove();
      toast('Convite copiado!');
    }
  }

  $('create-room').addEventListener('click', createRoom);
  $('join-form').addEventListener('submit', (event) => { event.preventDefault(); joinRoom(); });
  $('room-code').addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });
  $('share-screen').addEventListener('click', startSharing);
  $('stop-screen').addEventListener('click', () => stopSharing(false));
  $('copy-code').addEventListener('click', copyInvite);
  $('copy-link').addEventListener('click', copyInvite);
  $('fullscreen').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else $('video-stage').requestFullscreen?.();
  });
  $('end-room').addEventListener('click', () => {
    if (role === 'host') sendToViewers({ type: 'room-closed' });
    goHome('Você saiu da sala.');
  });
  $('leave-room').addEventListener('click', (event) => {
    event.preventDefault();
    if (role === 'host') sendToViewers({ type: 'room-closed' });
    goHome('Você saiu da sala.');
  });

  const roomFromUrl = new URLSearchParams(location.search).get('room');
  if (roomFromUrl) $('room-code').value = roomFromUrl.toUpperCase().replace(/^RIV-/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
})();
