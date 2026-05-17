"use strict";

const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server);

const players = new Map();

app.use(express.static(__dirname));

function assignedPlayers() {
  return new Set([...players.values()].filter((id) => id === 1 || id === 2));
}

function nextPlayerId() {
  const assigned = assignedPlayers();
  if (!assigned.has(1)) return 1;
  if (!assigned.has(2)) return 2;
  return 0;
}

io.on("connection", (socket) => {
  const playerId = nextPlayerId();
  players.set(socket.id, playerId);

  socket.emit("assignment", {
    playerId,
    isHost: playerId === 1
  });
  io.emit("players", {
    connected: [...assignedPlayers()]
  });

  socket.on("command", (command) => {
    socket.broadcast.emit("command", command);
  });

  socket.on("state", (state) => {
    socket.broadcast.emit("state", state);
  });

  socket.on("disconnect", () => {
    players.delete(socket.id);
    io.emit("players", {
      connected: [...assignedPlayers()]
    });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Ant Colony RTS server running at http://localhost:${PORT}`);
  console.log("For another laptop on the same Wi-Fi, open http://YOUR-IP:3000");
});
