(() => {
  const $ = (id) => document.getElementById(id);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const dataPeers = new Map();
  const outgoingCalls = new Map();
  const outgoingRetryTimers = new Map();
  const outgoingAttempts = new Map();
  const outgoingStreamTimers = new Map();
  const incomingCalls = new Map();
  const names = new Map();
  const activeSharers = new Map();

  let peer = null;
  let hostConnection = null;
  let roomCode = '';
  let role = '';
  let nickname = 'Visitante';
  let screenStream = null;
  let roomMembers = [];
  let toastTimer = null;

  async function getPeerOptions() {
    const credentialsUrl = window.RIVIERA_TURN_CREDENTIALS_URL;
    if (!credentialsUrl) return {};
    try {
      const response = await fetch(credentialsUrl, { cache: 'no-store' });
      if (!response.ok) throw new Error('TURN credentials unavailable');
      const payload = await response.json();
      if (!Array.isArray(payload.iceServers) || !payload.iceServers.length) {
        throw new Error('Invalid TURN response');
      }
      return { config: { iceServers: payload.iceServers, iceTransportPolicy: 'all' } };
    } catch (_error) {
      toast('O relay de vídeo não respondeu. Tentando conexão direta; algumas redes podem bloquear a transmissão.');
      return {};
    }
  }

  const homeView = $('home-view');
  const roomView = $('room-view');
  const videoGrid = $('video-grid');
  const placeholder = $('video-placeholder');

  function makeCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
  }

  function hostId(code) { return `riviera-${code.toLowerCase()}`; }
  function realPeerId(id) { return id === 'host' ? hostId(roomCode) : id; }

  function getName() {
    const value = $('nickname').value.trim().replace(/[<>\n\r]/g, '').slice(0, 24);
    return value || 'Visitante';
  }

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function homeError(message = '') { $('home-error').textContent = message; }

  function status(message, type = '') {
    const el = $('connection-status');
    el.className = `status-pill ${type}`.trim();
    el.innerHTML = `<i></i> ${message}`;
  }

  function renderMembers(list) {
    roomMembers = Array.isArray(list) ? list : [];
    $('participant-count').textContent = String(roomMembers.length);
    $('viewer-count').textContent = `${roomMembers.length} ${roomMembers.length === 1 ? 'participante' : 'participantes'}`;
    const container = $('participant-list');
    container.replaceChildren();
    roomMembers.forEach((member) => {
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
      if (activeSharers.has(realPeerId(member.id))) {
        const tag = document.createElement('span');
        tag.className = 'share-tag';
        tag.textContent = 'TRANSMITE';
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
    $('city-showcase').classList.add('hidden');
    roomView.classList.remove('hidden');
    $('room-code-display').textContent = `RIV-${code}`;
    $('room-title').textContent = role === 'host' ? 'Sua sala da Riviera' : 'Transmissão da Riviera';
    $('room-subtitle').textContent = 'Cada participante pode compartilhar sua tela ao mesmo tempo.';
    $('placeholder-title').textContent = 'A sala está pronta';
    $('placeholder-copy').textContent = 'Clique em “Compartilhar tela” para transmitir. Mais pessoas também podem compartilhar.';
    $('streamer-name').textContent = nickname.toLocaleUpperCase('pt-BR');
    placeholder.classList.remove('hidden');
    status('Conectado', 'connected');
    $('share-note').textContent = 'Você e seus convidados podem transmitir ao mesmo tempo.';
    renderMembers(role === 'host' ? [{ id: 'host', name: nickname, role: 'host' }] : []);
  }

  function currentMembers() {
    if (role === 'host') {
      return [{ id: 'host', name: nickname, role: 'host' }, ...[...names.entries()].map(([id, name]) => ({ id, name, role: 'viewer' }))];
    }
    return roomMembers;
  }

  function cancelShareRetry(remoteId) {
    const timer = outgoingRetryTimers.get(remoteId);
    if (timer) clearTimeout(timer);
    outgoingRetryTimers.delete(remoteId);
    outgoingAttempts.delete(remoteId);
    const streamTimer = outgoingStreamTimers.get(remoteId);
    if (streamTimer) clearTimeout(streamTimer);
    outgoingStreamTimers.delete(remoteId);
  }

  function retryShare(remoteId) {
    if (!screenStream || !peer || peer.destroyed || remoteId === peer.id || outgoingRetryTimers.has(remoteId)) return;
    const attempt = outgoingAttempts.get(remoteId) || 0;
    const delay = Math.min(1000 * (2 ** Math.min(attempt, 3)), 8000);
    outgoingAttempts.set(remoteId, attempt + 1);
    const timer = setTimeout(() => {
      outgoingRetryTimers.delete(remoteId);
      if (!screenStream || !peer || peer.destroyed) return cancelShareRetry(remoteId);
      const stillInRoom = currentMembers().some((member) => realPeerId(member.id) === remoteId);
      if (!stillInRoom) return cancelShareRetry(remoteId);
      outgoingCalls.delete(remoteId);
      shareWith(remoteId);
    }, delay);
    outgoingRetryTimers.set(remoteId, timer);
  }

  function shareWith(id) {
    const remoteId = realPeerId(id);
    if (!screenStream || !peer || !peer.open || remoteId === peer.id) return;
    const previous = outgoingCalls.get(remoteId);
    const previousState = previous?.peerConnection?.connectionState || previous?.peerConnection?.iceConnectionState;
    if (previous && previousState !== 'failed' && previousState !== 'closed') return;
    if (previous) previous.close();
    cancelShareRetry(remoteId);
    const call = peer.call(remoteId, screenStream, { metadata: { room: roomCode, name: nickname } });
    if (!call) return retryShare(remoteId);
    outgoingCalls.set(remoteId, call);
    const forget = () => {
      if (outgoingCalls.get(remoteId) === call) outgoingCalls.delete(remoteId);
    };
    call.on('close', () => { forget(); retryShare(remoteId); });
    call.on('error', () => { forget(); retryShare(remoteId); });
    // Retry if the peer reports a connection but the receiver never gets video.
    const streamTimer = setTimeout(() => {
      if (outgoingCalls.get(remoteId) !== call) return;
      outgoingCalls.delete(remoteId);
      call.close();
      retryShare(remoteId);
    }, 10000);
    outgoingStreamTimers.set(remoteId, streamTimer);
    const connection = call.peerConnection;
    if (connection) {
      connection.addEventListener('connectionstatechange', () => {
        if (connection.connectionState === 'connected') outgoingAttempts.delete(remoteId);
        if (connection.connectionState === 'failed' || connection.connectionState === 'closed') {
          forget();
          retryShare(remoteId);
        }
      });
      connection.addEventListener('iceconnectionstatechange', () => {
        if (connection.iceConnectionState === 'connected' || connection.iceConnectionState === 'completed') outgoingAttempts.delete(remoteId);
        if (connection.iceConnectionState === 'failed' || connection.iceConnectionState === 'closed') {
          forget();
          retryShare(remoteId);
        }
      });
    }
  }

  function shareWithEveryone() {
    currentMembers().forEach((member) => shareWith(member.id));
  }

  function removeTile(id) {
    $(`share-${id}`)?.remove();
    activeSharers.delete(id);
    if (!videoGrid.children.length) placeholder.classList.remove('hidden');
    renderMembers(roomMembers);
  }

  function addTile(id, name, stream, isLocal = false) {
    const existing = $(`share-${id}`);
    if (existing) {
      const existingVideo = existing.querySelector('video');
      if (existingVideo.srcObject !== stream) existingVideo.srcObject = stream;
      return;
    }
    const tile = document.createElement('article');
    tile.className = 'share-tile';
    tile.id = `share-${id}`;
    const media = document.createElement('video');
    media.autoplay = true;
    media.playsInline = true;
    // Remote screen captures may include an audio track. Browsers can block
    // autoplay for an unmuted remote stream, leaving the tile looking blank.
    // Start muted so every screen renders; viewers can unmute from controls.
    media.muted = true;
    media.controls = !isLocal;
    media.srcObject = stream;
    media.play().catch(() => {});
    const badge = document.createElement('span');
    badge.className = 'share-tile-label';
    badge.innerHTML = '<i></i>';
    badge.append(document.createTextNode(`${isLocal ? 'VOCÊ · ' : ''}${name.toLocaleUpperCase('pt-BR')}`));
    tile.append(media, badge);
    videoGrid.append(tile);
    activeSharers.set(id, name);
    placeholder.classList.add('hidden');
    renderMembers(roomMembers);
  }

  function closeMediaForPeer(id) {
    cancelShareRetry(id);
    const out = outgoingCalls.get(id);
    if (out) out.close();
    outgoingCalls.delete(id);
    const incoming = incomingCalls.get(id);
    if (incoming) incoming.close();
    incomingCalls.delete(id);
    removeTile(id);
  }

  function handleIncomingCall(call) {
    const id = call.peer;
    const member = roomMembers.find((item) => realPeerId(item.id) === id);
    const name = call.metadata?.name || member?.name || names.get(id) || 'Visitante';
    const prior = incomingCalls.get(id);
    if (prior) prior.close();
    incomingCalls.set(id, call);
    call.on('stream', (stream) => {
      addTile(id, name, stream);
      if (hostConnection?.open && id === hostId(roomCode)) {
        hostConnection.send({ type: 'stream-ack' });
      }
    });
    call.on('close', () => {
      incomingCalls.delete(id);
      removeTile(id);
    });
    call.on('error', () => {
      incomingCalls.delete(id);
      removeTile(id);
    });
    call.answer();
  }

  function broadcastMembers() {
    const list = currentMembers();
    renderMembers(list);
    dataPeers.forEach((conn) => {
      if (conn.open) conn.send({ type: 'members', members: list });
    });
    if (screenStream) shareWithEveryone();
  }

  function handleViewerConnection(conn) {
    const id = conn.peer;
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      dataPeers.delete(id);
      names.delete(id);
      closeMediaForPeer(id);
      broadcastMembers();
    };

    // Listen before either side reports `open`: the guest can send its hello
    // immediately, and a late listener would miss that first message.
    conn.on('data', (message) => {
      if (message?.type === 'hello') {
        const safe = String(message.name || 'Visitante').replace(/[<>\n\r]/g, '').slice(0, 24) || 'Visitante';
        names.set(id, safe);
        if (dataPeers.has(id)) broadcastMembers();
      } else if (message?.type === 'stream-ack') {
        const timer = outgoingStreamTimers.get(id);
        if (timer) clearTimeout(timer);
        outgoingStreamTimers.delete(id);
        outgoingAttempts.delete(id);
      } else if (message?.type === 'leave') {
        conn.close();
      }
    });
    conn.on('close', cleanup);
    conn.on('error', cleanup);
    conn.on('open', () => {
      if (closed) return;
      const otherGuests = [...names.keys()].filter((peerId) => peerId !== id).length;
      if (otherGuests >= 8) {
        conn.send({ type: 'full' });
        setTimeout(() => conn.close(), 250);
        return;
      }
      dataPeers.set(id, conn);
      broadcastMembers();
    });
  }

  function showPeerError(error, isHost = false) {
    if (error.type === 'peer-unavailable') {
      homeError('Não encontrei o anfitrião conectado. Ele precisa manter a sala aberta. Peça para ele conferir se ainda está na sala e enviar o convite atual.');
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
    [...outgoingCalls.values(), ...incomingCalls.values()].forEach((call) => call.close());
    outgoingCalls.clear();
    for (const timer of outgoingRetryTimers.values()) clearTimeout(timer);
    outgoingRetryTimers.clear();
    for (const timer of outgoingStreamTimers.values()) clearTimeout(timer);
    outgoingStreamTimers.clear();
    outgoingAttempts.clear();
    incomingCalls.clear();
    dataPeers.forEach((conn) => conn.close());
    dataPeers.clear();
    names.clear();
    hostConnection?.close();
    hostConnection = null;
    if (peer && !peer.destroyed) peer.destroy();
    peer = null;
    roomMembers = [];
    activeSharers.clear();
    videoGrid.replaceChildren();
  }

  function goHome(message = '') {
    closeEverything({ tellHost: role === 'viewer' });
    roomCode = '';
    role = '';
    $('stop-screen').classList.add('hidden');
    $('share-screen').classList.remove('hidden');
    $('host-status-text').textContent = 'Todos podem transmitir ao mesmo tempo.';
    roomView.classList.add('hidden');
    homeView.classList.remove('hidden');
    document.querySelector('.how-section').classList.remove('hidden');
    $('city-showcase').classList.remove('hidden');
    placeholder.classList.remove('hidden');
    renderMembers([]);
    homeError('');
    if (message) toast(message);
  }

  function createRoomPeer(peerOptions, attempt = 0) {
    const code = makeCode();
    const candidate = new Peer(hostId(code), peerOptions);
    peer = candidate;
    candidate.on('open', () => {
      if (peer !== candidate) return;
      enterRoom(code, 'host');
    });
    candidate.on('connection', handleViewerConnection);
    candidate.on('call', handleIncomingCall);
    candidate.on('error', (error) => {
      if (peer !== candidate) return;
      if (error.type === 'unavailable-id' && attempt < 4) {
        candidate.destroy();
        createRoomPeer(peerOptions, attempt + 1);
      } else {
        candidate.destroy();
        peer = null;
        $('create-room').disabled = false;
        showPeerError(error, true);
      }
    });
  }

  async function createRoom() {
    homeError('');
    nickname = getName();
    if (typeof Peer === 'undefined') return homeError('A biblioteca de conexão não carregou. Atualize a página e tente novamente.');
    $('create-room').disabled = true;
    const peerOptions = await getPeerOptions();
    createRoomPeer(peerOptions);
    setTimeout(() => { if (homeView && !homeView.classList.contains('hidden')) $('create-room').disabled = false; }, 10000);
  }

  async function joinRoom() {
    homeError('');
    nickname = getName();
    const code = $('room-code').value.toUpperCase().replace(/^RIV-/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (code.length !== 6) return homeError('Digite os seis caracteres do código da sala.');
    if (typeof Peer === 'undefined') return homeError('A biblioteca de conexão não carregou. Atualize a página e tente novamente.');
    $('join-form').querySelector('button[type="submit"]').disabled = true;
    const peerOptions = await getPeerOptions();
    if (role === 'viewer') return;
    const guestPeer = new Peer(undefined, peerOptions);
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
        if (message?.type === 'members') {
          renderMembers(message.members);
          if (screenStream) {
            // Reconcile on every room snapshot. shareWith deduplicates active
            // calls, while allowing a previously failed call to be retried.
            shareWithEveryone();
          }
        }
        if (message?.type === 'full') {
          conn.close();
          goHome('A sala já está cheia.');
        }
        if (message?.type === 'room-closed') goHome('O anfitrião encerrou a sala.');
      });
      conn.on('close', () => { if (role === 'viewer') goHome('A conexão com a sala foi encerrada.'); });
      conn.on('error', (error) => {
        if (role !== 'viewer') {
          $('join-form').querySelector('button[type="submit"]').disabled = false;
          showPeerError(error);
        }
      });
    });
    guestPeer.on('call', handleIncomingCall);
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

  async function startSharing() {
    if (!roomCode || !peer) return;
    if (!navigator.mediaDevices?.getDisplayMedia) return toast('Seu navegador não permite compartilhar a tela. Use uma versão atualizada do Chrome ou Edge.');
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 20, max: 30 } }, audio: true });
      const track = screenStream.getVideoTracks()[0];
      if (track) track.addEventListener('ended', () => stopSharing(true), { once: true });
      addTile(peer.id, nickname, screenStream, true);
      $('share-screen').classList.add('hidden');
      $('stop-screen').classList.remove('hidden');
      $('host-status-text').textContent = 'Você está transmitindo. Outras pessoas também podem compartilhar.';
      shareWithEveryone();
      toast('Sua tela está sendo compartilhada com a sala.');
    } catch (error) {
      screenStream = null;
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
    for (const [id, call] of outgoingCalls.entries()) {
      call.close();
      outgoingCalls.delete(id);
      cancelShareRetry(id);
    }
    removeTile(peer?.id || '');
    $('share-screen').classList.remove('hidden');
    $('stop-screen').classList.add('hidden');
    $('host-status-text').textContent = 'Sua transmissão foi encerrada. Você pode iniciar outra quando quiser.';
  }

  async function copyInvite() {
    const url = new URL('https://sweliton2515-cmyk.github.io/RivieraRj/');
    url.searchParams.set('room', `RIV-${roomCode}`);
    try {
      await navigator.clipboard.writeText(url.toString());
      toast('Convite copiado! Envie para quem vai assistir.');
    } catch (_error) {
      const input = document.createElement('textarea');
      input.value = url.toString();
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
    if (role === 'host') dataPeers.forEach((conn) => { if (conn.open) conn.send({ type: 'room-closed' }); });
    goHome('Você saiu da sala.');
  });
  $('leave-room').addEventListener('click', (event) => {
    event.preventDefault();
    if (role === 'host') dataPeers.forEach((conn) => { if (conn.open) conn.send({ type: 'room-closed' }); });
    goHome('Você saiu da sala.');
  });

  const roomFromUrl = new URLSearchParams(location.search).get('room');
  if (roomFromUrl) {
    const invitedCode = roomFromUrl.toUpperCase().replace(/^RIV-/, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
    $('room-code').value = invitedCode;
    $('create-room').classList.add('hidden');
    $('join-card').querySelector('h2').textContent = 'Você recebeu um convite';
    $('join-card').querySelector('.card-heading p').textContent = `Entre na sala RIV-${invitedCode} para acompanhar o anfitrião.`;
    $('join-form button[type="submit"]').innerHTML = 'Entrar na sala <span>→</span>';
  }
})();
