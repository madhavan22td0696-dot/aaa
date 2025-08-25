const http = require('http');
const fs = require('fs');
const path = require('path');

// Production configuration
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';

// Security headers
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()'
};

// Add CSP header in production
if (isProduction) {
  securityHeaders['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; connect-src 'self';";
}

// MIME types mapping
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm'
};

// Cache control for static assets
const getCacheControl = (filePath) => {
  const ext = path.extname(filePath).toLowerCase();
  if (['.html', '.js', '.css'].includes(ext)) {
    return isProduction ? 'public, max-age=3600' : 'no-cache';
  }
  if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico'].includes(ext)) {
    return 'public, max-age=86400'; // 24 hours for images
  }
  if (['.woff', '.woff2', '.ttf', '.otf'].includes(ext)) {
    return 'public, max-age=31536000'; // 1 year for fonts
  }
  return 'public, max-age=300'; // 5 minutes default
};

// Create HTTP server
const server = http.createServer((req, res) => {
  try {
    // Parse URL and handle query parameters
    const url = new URL(req.url, `http://${req.headers.host}`);
    const urlPath = decodeURI(url.pathname);
    
    // Security: Prevent directory traversal
    if (urlPath.includes('..') || urlPath.includes('//')) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Bad Request');
      return;
    }
    
    // Default to index.html for root path
    const safePath = urlPath === '/' ? '/index.html' : urlPath;
    const filePath = path.join(__dirname, safePath);
    
    // Get file extension and content type
    const extname = String(path.extname(filePath)).toLowerCase();
    const contentType = mimeTypes[extname] || 'application/octet-stream';
    
    // Read file
    fs.readFile(filePath, (error, content) => {
      if (error) {
        if (error.code === 'ENOENT') {
          // File not found - try 404.html
          const notFoundPath = path.join(__dirname, '404.html');
          fs.readFile(notFoundPath, (err404, html404) => {
            if (err404) {
              // No custom 404 page, send default
              res.writeHead(404, { 
                'Content-Type': 'text/html; charset=utf-8',
                ...securityHeaders
              });
              res.end(`
                <!DOCTYPE html>
                <html>
                <head><title>404 Not Found</title></head>
                <body>
                  <h1>404 - Page Not Found</h1>
                  <p>The requested page could not be found.</p>
                  <a href="/">Go Home</a>
                </body>
                </html>
              `);
            } else {
              res.writeHead(404, { 
                'Content-Type': 'text/html; charset=utf-8',
                ...securityHeaders
              });
              res.end(html404);
            }
          });
        } else {
          // Server error
          console.error(`Server error serving ${filePath}:`, error);
          res.writeHead(500, { 
            'Content-Type': 'text/plain',
            ...securityHeaders
          });
          res.end('Internal Server Error');
        }
      } else {
        // Success - serve file
        const headers = {
          'Content-Type': contentType,
          'Cache-Control': getCacheControl(filePath),
          ...securityHeaders
        };
        
        // Add compression headers for text files
        if (contentType.includes('text/') || contentType.includes('application/')) {
          headers['Content-Length'] = content.length;
        }
        
        res.writeHead(200, headers);
        res.end(content);
      }
    });
    
  } catch (error) {
    console.error('Server error:', error);
    res.writeHead(500, { 
      'Content-Type': 'text/plain',
      ...securityHeaders
    });
    res.end('Internal Server Error');
  }
});

// Error handling for server
server.on('error', (error) => {
  console.error('Server error:', error);
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Please try a different port.`);
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Start server
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 ImageOptimizer server running at http://0.0.0.0:${PORT}/`);
  console.log(`📱 Environment: ${NODE_ENV}`);
  console.log(`🔒 Security headers: ${Object.keys(securityHeaders).length} enabled`);
  console.log(`⏰ Started at: ${new Date().toISOString()}`);
});

module.exports = server;
