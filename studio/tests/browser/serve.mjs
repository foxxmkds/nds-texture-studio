import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.txt': 'text/plain', '.svg': 'image/svg+xml' }

/** Serves dist/ under a folder, as GitHub Pages does, and records every request and socket. `answer` may reply in its place. */
export async function serve({ answer } = {}) {
  const root = path.resolve(import.meta.dirname, process.env.DIST ?? '../../dist')
  const requests = []
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    requests.push(`${req.method} ${pathname}`)
    if (answer?.(pathname, res)) return
    const file = path.join(root, pathname.replace(/^\/studio\//, '/').replace(/\/$/, '/index.html'))
    if (!pathname.startsWith('/studio/') || !file.startsWith(root + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    fs.createReadStream(file).pipe(res)
  })
  server.on('upgrade', (req, socket) => { requests.push(`SOCKET ${req.url}`); socket.destroy() })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}/studio/`,
    requests,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }),
  }
}
