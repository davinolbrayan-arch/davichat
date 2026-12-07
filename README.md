# DaviChat

A small real-time chat app with rooms, presence, typing indicators, and recent-message history. The server uses Node.js and WebSockets (`ws`); the browser client is served by the same server.

## Requirements

- Node.js 18 or newer
- npm

## Run locally

```sh
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000), choose a display name and room, and start chatting. Set `PORT` to use a different port.

## Notes

- Room messages are kept in memory (up to 50 per room) and disappear when the server restarts.
- Names are unique among users currently in the same room.
- This starter app does not include user accounts, persistent storage, or end-to-end encryption.
