function handleMcpConnect(req, socket) {
  const requestPath = (req.url || '').split('?')[0];
  if (requestPath !== '/api/mcp') {
    socket.destroy();
    return;
  }

  socket.end([
    'HTTP/1.1 405 Method Not Allowed',
    'Allow: POST',
    'Content-Length: 0',
    'Connection: close',
    '',
    '',
  ].join('\r\n'));
}

module.exports = handleMcpConnect;
