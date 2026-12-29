# Riviera RJ — Sala de transmissão (GitHub Pages)

Site estático da Riviera RJ. Não precisa instalar Node.js nem executar comandos no computador. O GitHub Pages hospeda os arquivos e o PeerJS Cloud ajuda os navegadores a se encontrarem; vídeo e áudio seguem entre os participantes por WebRTC.

## Publicar pelo navegador

1. No GitHub, abra o repositório e escolha **Add file → Upload files**.
2. Envie `index.html`, `styles.css`, `app.js`, `README.md` e a pasta `assets`.
3. Confirme em **Commit changes**.
4. Em **Settings → Pages**, deixe `main` e `/ (root)` como origem.
5. Aguarde a implantação e abra o endereço público do Pages.

## Usar uma sala

1. Digite seu nome e crie uma sala.
2. Copie e envie o código ou link para a comunidade.
3. Cada pessoa pode clicar em **Compartilhar tela**. O navegador pedirá autorização e cada tela aparecerá em um quadro separado.
4. Para parar, a pessoa que está transmitindo clica em **Parar minha transmissão** ou encerra o compartilhamento na barra do navegador.

## Limites desta versão

- Até oito convidados além do anfitrião.
- Várias pessoas podem compartilhar ao mesmo tempo. Como o vídeo vai diretamente de cada transmissor a todos os outros participantes, transmissões simultâneas exigem mais internet e processamento; o desempenho depende dos computadores e conexões de cada pessoa.
- A sala não tem login, senha nem moderação. Compartilhe o convite apenas com as pessoas que devem entrar.
- O PeerJS Cloud é um serviço externo de sinalização. Algumas redes restritivas podem impedir conexões WebRTC diretas; uma rede TURN seria necessária para melhorar a compatibilidade nesses casos.
- O site não grava nem armazena as transmissões.
