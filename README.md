# Riviera RJ — Sala de transmissão (GitHub Pages)

Esta versão é estática: não precisa instalar Node.js nem rodar comandos no computador. O GitHub Pages hospeda o site, e o PeerJS Cloud gratuito faz a sinalização necessária para os navegadores encontrarem a sala. A transmissão de vídeo e áudio é feita diretamente entre os navegadores com WebRTC.

## Publicar pelo navegador

1. No GitHub, crie um repositório novo, por exemplo `riviera-transmissao`.
2. Abra o repositório, use **Add file → Upload files** e envie os arquivos desta pasta: `index.html`, `styles.css`, `app.js` e este `README.md`.
3. Abra **Settings → Pages**.
4. Em **Build and deployment**, escolha **Deploy from a branch**. Selecione `main` e `/ (root)`, depois salve.
5. Aguarde o GitHub publicar e abra o endereço mostrado em **Settings → Pages**.

Não precisa instalar nenhum programa. Para uma sala: crie a sala, clique em **Compartilhar tela** e envie o convite gerado aos participantes. Cada participante precisa abrir o link e autorizar o compartilhamento/visualização no próprio navegador.

## Limites desta versão

- Uma pessoa transmite por sala; até oito pessoas podem assistir.
- Salas não têm login ou senha. Compartilhe o convite apenas com as pessoas que devem assistir.
- O PeerJS Cloud é um serviço externo compartilhado que faz a sinalização; o vídeo vai por WebRTC entre os navegadores. Algumas redes restritivas podem impedir uma conexão direta. Nesses casos, um TURN externo seria necessário.
- Não há gravação nem armazenamento de vídeo.
