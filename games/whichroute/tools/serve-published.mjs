// Serves the built game the way the site will: dist/ at /games/whichroute/, and the site's fonts at
// /fonts when the app has them on disk. No map archives: a build made with VITE_REMOTE_TILES=1 must
// fetch those from tiles.spoorsny.app.
//   VITE_REMOTE_TILES=1 npm run build && node tools/serve-published.mjs
//   GAME_URL=http://localhost:5199/games/whichroute/ node tools/smoke.mjs
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const game = sirv(path('../dist')), fontsDir = path('../../../app/static/fonts');
const fonts = existsSync(fontsDir) ? sirv(fontsDir) : (_req, _res, next) => next();
const AT = '/games/whichroute';
createServer((req, res) => {
  const miss = () => { res.statusCode = 404; res.end('Not found'); };
  if (req.url.startsWith('/fonts/')) { req.url = req.url.slice('/fonts'.length); return fonts(req, res, miss); }
  if (req.url === AT) { res.statusCode = 301; res.setHeader('Location', AT + '/'); return res.end(); }
  if (req.url.startsWith(AT + '/')) { req.url = req.url.slice(AT.length); return game(req, res, miss); }
  miss();
}).listen(5199, () => console.log(`http://localhost:5199${AT}/`));
