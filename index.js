import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import { jwtVerify } from "jose";

const allowedOrigins = (process.env.ALLOWED_ORIGINS || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim());

// Same secret as SOCKET_TOKEN_SECRET in the Next.js app. Without it we
// cannot check tickets, so refuse to start instead of running unprotected.
if (!process.env.SOCKET_TOKEN_SECRET) {
  console.error("SOCKET_TOKEN_SECRET is not set. Refusing to start.");
  process.exit(1);
}
const secret = new TextEncoder().encode(process.env.SOCKET_TOKEN_SECRET);

const TASK_STATUSES = ["TODO", "IN_PROGRESS", "DONE"];

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  },
});
app.use(cors({ origin: allowedOrigins }));

app.get("/", (req, res) => {
  res.send("FlowBoard socket server is running");
});

// Guard at the door: runs once per connection attempt, before "connection".
// No valid ticket = no connection.
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("unauthorized"));
  }
  try {
    const { payload } = await jwtVerify(token, secret);
    if (typeof payload.sub !== "string" || typeof payload.projectId !== "string") {
      return next(new Error("unauthorized"));
    }
    // Store who this socket is. Later handlers read this, never the client's word.
    socket.data.userId = payload.sub;
    socket.data.projectId = payload.projectId;
    next();
  } catch {
    // Expired, tampered with, or signed with a different secret.
    next(new Error("unauthorized"));
  }
});

io.on("connection", (socket) => {
  // The room comes from the verified ticket, not from the browser.
  const room = `project:${socket.data.projectId}`;
  socket.join(room);
  console.log(`User ${socket.data.userId} joined ${room}`);

  socket.on("board-changed", () => {
    socket.to(room).emit("board-changed");
  });

  socket.on("task-moved", (data) => {
    // Forward only well-formed data, and only to this socket's own room.
    if (
      !data ||
      typeof data.taskId !== "string" ||
      !TASK_STATUSES.includes(data.newStatus)
    ) {
      return;
    }
    socket.to(room).emit("task-moved", {
      taskId: data.taskId,
      newStatus: data.newStatus,
    });
  });
});

const PORT = process.env.PORT || 4000;

server.listen(PORT, () => {
  console.log(`Socket.io server running on port ${PORT}`);
});