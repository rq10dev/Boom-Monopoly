// Online play settings. Edit this file to use your own services; the defaults need no account.
//
// RELAY (TURN) servers. With at least one configured:
//   - players can tick "Hide my IP address": traffic then goes through the relay, so other players only ever
//     see the relay's address (the relay forwards encrypted WebRTC traffic and cannot read the game);
//   - players on strict networks (some offices, schools, mobile carriers) can connect.
// Without one, players connect directly and can see each other's IP addresses (normal for peer-to-peer games).
// Free options: Metered "Open Relay" (sign up, copy the credentials) or your own coturn server. Example:
//   export const RELAYS = [{ urls: ['turn:your.relay.example:443?transport=tcp'], username: 'user', credential: 'secret' }];
// Credentials placed here are visible to anyone who opens the site, so use a relay account with a usage cap.
export const RELAYS = [];

// Matchmaking (PeerJS signalling) server. null uses PeerJS's free public server (0.peerjs.com).
// To run your own (npm peer), set e.g. { host: 'peer.example.com', port: 443, path: '/', secure: true }
// and add https://peer.example.com and wss://peer.example.com to connect-src in index.html, vercel.json,
// _headers and security-headers.json.
export const PEER_SERVER = null;
