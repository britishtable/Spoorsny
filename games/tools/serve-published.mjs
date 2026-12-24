// Serves the built game the way the site will: dist/ at /games/contourgolf/, and the site's
// fonts at /fonts. No map archives: a build made with VITE_REMOTE_TILES=1 must fetch those
// from tiles.spoorsny.app, and this is how the smoke test proves it does.
//   VITE_REMOTE_TILES=1 npm run build && node tools/serve-published.mjs
//   GAME_URL=http://localhost:5189/games/contourgolf/ node tools/smoke.mjs
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';

const game = sirv(fileURLToPath(new URL('../dist', import.meta.url)));
const fonts = sirv(fileURLToPath(new URL('../../app/static/fonts', import.meta.url)));
const AT = '/games/contourgolf';
createServer((req, res) => {
  const miss = () => { res.statusCode = 404; res.end('Not found'); };
  if (req.url.startsWith('/fonts/')) { req.url = req.url.slice('/fonts'.length); return fonts(req, res, miss); }
  if (req.url === AT) { res.statusCode = 301; res.setHeader('Location', AT + '/'); return res.end(); }
  if (req.url.startsWith(AT + '/')) { req.url = req.url.slice(AT.length); return game(req, res, miss); }
  miss();
}).listen(5189, () => console.log(`http://localhost:5189${AT}/`));
