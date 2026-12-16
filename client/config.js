/*
 * 오목당 클라이언트 설정
 *
 * Render 배포가 끝나면 아래 SERVER_URL 한 줄만 바꾸면 됩니다.
 *   SERVER_URL: 'https://omok-online.onrender.com'
 * 비워 두면 "지금 페이지를 내려준 서버"를 그대로 씁니다(서버가 client/를 함께 서빙할 때).
 * http:// → ws://, https:// → wss:// 로 자동 변환됩니다.
 * 테스트용으로는 주소 뒤에 ?server=http://localhost:8765 를 붙여 덮어쓸 수 있습니다.
 */
window.OMOK_CONFIG = {
  SERVER_URL: '',
  LOCAL_SERVER_URL: 'http://localhost:8080',
  WS_PATH: '/ws',
  ROOM_COUNT: 3,
  CONNECT_HINT_MS: 6000
};
