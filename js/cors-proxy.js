// Simple local CORS proxy - no dependencies
// Usage: `node js/cors-proxy.js`
// Requires Node 18+ (for global fetch). Listens on port 8080 by default.

import http from 'http';
import { URL } from 'url';

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(obj))
}

const server = http.createServer(async (req, res) => {
  // Basic CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    })
    res.end()
    return
  }

    try {
      const urlObj = new URL(req.url, `http://localhost:${PORT}`)

      // Save endpoint was previously used to persist scraped values to
      // `resource/grow.json`. This behavior is disabled now to avoid
      // writing crawl results to repository files. If callers still POST
      // here, respond with a 501 (Not Implemented) and a friendly message.
      if (urlObj.pathname === '/save' && req.method === 'POST') {
        // consume body (to avoid hanging clients)
        let body = ''
        for await (const chunk of req) body += chunk
        sendJSON(res, 501, { error: 'Saving crawled data to JSON is disabled on this proxy' })
        return
      }

      // NVIDIA AI Chat Proxy Endpoint
      if (urlObj.pathname === '/nvidia/chat' && req.method === 'POST') {
        let body = ''
        for await (const chunk of req) body += chunk

        const rawKey = (req.headers['authorization'] || process.env.NVIDIA_API_KEY || '').trim()
        if (!rawKey) {
          sendJSON(res, 500, { error: 'NVIDIA_API_KEY environment variable is not set on local proxy.' })
          return
        }
        const authHeader = rawKey.startsWith('Bearer ') ? rawKey : `Bearer ${rawKey}`

        try {
          const nvidiaRes = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': authHeader,
              'User-Agent': 'EquityLabs/1.0'
            },
            body: body
          })

          const data = await nvidiaRes.json()
          sendJSON(res, nvidiaRes.status, data)
        } catch (err) {
          sendJSON(res, 500, { error: err.message || 'NVIDIA proxy forwarding failed' })
        }
        return
      }

      if (urlObj.pathname !== '/proxy') {
        sendJSON(res, 404, { error: 'Use /proxy?url=<target>, POST /nvidia/chat or POST /save' })
        return
      }

      const target = urlObj.searchParams.get('url')
      if (!target) {
        sendJSON(res, 400, { error: 'Missing url parameter' })
        return
      }

      // Fetch target server-side and stream response back
      const fetchRes = await fetch(target, { 
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          'Connection': 'keep-alive',
          'Upgrade-Insecure-Requests': '1'
        }
      })
      
      if (!fetchRes.ok) {
        console.error(`[CORS Proxy] Failed to fetch ${target}: ${fetchRes.status} ${fetchRes.statusText}`)
        sendJSON(res, fetchRes.status, { error: `Upstream returned ${fetchRes.status}: ${fetchRes.statusText}` })
        return
      }
      
      const contentType = fetchRes.headers.get('content-type') || 'text/html'

      res.writeHead(200, {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      })

      const body = await fetchRes.arrayBuffer()
      res.end(Buffer.from(body))

    } catch (err) {
      console.error('cors-proxy error', err && err.stack ? err.stack : err)
      sendJSON(res, 500, { error: String(err) })
    }
})

import { log } from './utils.js';

log('info', `Local CORS proxy running on http://localhost:${PORT}/proxy?url=<target>`)

server.listen(PORT, () => {
  console.log(`Local CORS proxy running on http://localhost:${PORT}/proxy?url=<target>`)
})
