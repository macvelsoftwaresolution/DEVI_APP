import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static pages in public/ that live in a folder (public/<name>/index.html). The live server finds
// their index.html itself (NGINX try_files $uri/); the Vite dev server does not, so without this
// /privacy/ would open the React app, which sends unknown paths away.
// "/" is the public landing page (public/landing/index.html), as on the live site (NGINX "location = /").
const STATIC_FOLDERS = ['terms', 'privacy', 'delete-account', 'guardian', 'landing'];

const staticPages = () => {
  const rewrite = (req, res, next) => {
    const [path, query] = req.url.split('?');
    const q = query ? `?${query}` : '';
    if (path === '/' || path === '/index.html') {
      req.url = `/landing/index.html${q}`;
    } else {
      const name = STATIC_FOLDERS.find((n) => path === `/${n}` || path === `/${n}/`);
      if (name && path === `/${name}`) {
        // Same as NGINX: /privacy → /privacy/ so the page's relative links (delete.js) resolve
        res.statusCode = 301;
        res.setHeader('Location', `/${name}/${q}`);
        return res.end();
      }
      if (name) req.url = `/${name}/index.html${q}`;
      // Blog (built into dist/blog/ by scripts/build-blog.mjs): /blog/ and /blog/<slug>/ → their index.html
      else if (/^\/blog\/([a-z0-9-]+\/)?$/.test(path)) req.url = `${path}index.html${q}`;
    }
    next();
  };
  return {
    name: 'devi-static-pages',
    configureServer(server) { server.middlewares.use(rewrite); },
    configurePreviewServer(server) { server.middlewares.use(rewrite); },
  };
};

export default defineConfig({
  plugins: [staticPages(), react()],
  server: {
    port: 3000,
    host: true,
  },
  preview: {
    port: 3000,
    host: true,
  },
});
