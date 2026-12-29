let io;

module.exports = {
  init: (server) => {
    io = require('socket.io')(server, {
      cors: {
        origin: ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000", "http://127.0.0.1:3000"],
        methods: ["GET", "POST"],
        credentials: true
      },
      pingTimeout: 60000,
      pingInterval: 25000
    });

    io.on('connection', (socket) => {
        const userId = socket.handshake.query.userId;
        if (userId) {
            socket.join(`user_${userId}`);
            console.log(`🔌 User connected to WS: ${userId}`);
        }

        socket.on('disconnect', () => {
            console.log('🔌 WS disconnected');
        });
    });

    return io;
  },
  getIO: () => {
    return io;
  },
  sendToUser: (userId, event, data) => {
    if (io) {
      io.to(`user_${userId}`).emit(event, data);
    }
  },
  broadcast: (event, data) => {
    if (io) {
      io.emit(event, data);
    }
  }
};
