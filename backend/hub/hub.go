package hub

import (
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	// Time allowed to write a message to the peer.
	writeWait = 10 * time.Second
	// Time allowed to read the next pong message from the peer.
	pongWait = 60 * time.Second
	// Send pings to peer with this period. Must be less than pongWait.
	pingPeriod = (pongWait * 9) / 10
	// Maximum message size allowed from peer (SDP + ICE can be a few KB).
	maxMessageSize = 512 * 1024
	// Buffered outbound messages per client.
	sendBuffer = 32
)

// message types exchanged over the socket.
const (
	typeRole       = "role"
	typeReady      = "ready"
	typePeerJoined = "peer-joined"
	typePeerLeft   = "peer-left"
	typeSignal     = "signal"
	typeRoomFull   = "room-full"
)

// inbound is used only to inspect the message type before relaying verbatim.
type inbound struct {
	Type string `json:"type"`
}

// Client is a single websocket connection belonging to a room.
type Client struct {
	conn      *websocket.Conn
	room      *Room
	cid       string // stable per-tab id, used to replace a client's own stale connection
	role      string // "peer1" | "peer2"
	initiator bool
	send      chan []byte
}

// Room holds up to two clients sharing a session code.
type Room struct {
	code  string
	mu    sync.Mutex
	peer1 *Client
	peer2 *Client
}

// Hub owns all rooms keyed by session code.
type Hub struct {
	mu    sync.Mutex
	rooms map[string]*Room
}

// H is the process-wide hub instance.
var H = &Hub{rooms: make(map[string]*Room)}

func mustMarshal(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		// Static payloads only — should never fail.
		log.Printf("hub: marshal error: %v", err)
		return []byte(`{"type":"error"}`)
	}
	return b
}

// other returns the room's other client relative to c (may be nil).
func (r *Room) other(c *Client) *Client {
	if r.peer1 == c {
		return r.peer2
	}
	return r.peer1
}

// trySend pushes a message to a client without blocking the caller. If the
// client's buffer is full the message is dropped; such a client is either dead
// or stuck and will be reaped by the ping/pong deadline in its pumps. The send
// channel is intentionally never closed here — closing it from multiple
// goroutines would race with (and could double-close against) writePump.
func (c *Client) trySend(msg []byte) {
	if c == nil {
		return
	}
	select {
	case c.send <- msg:
	default:
	}
}

// Join registers a websocket connection under the given session code, assigns
// a role, and starts its read/write pumps. The cid is a stable per-tab id: if a
// client with the same cid is already occupying a slot (a stale "ghost" from a
// reload or a network drop the server hasn't reaped yet) it is evicted and the
// newcomer takes over the same slot/role, which makes reconnection deterministic.
func (h *Hub) Join(code, cid string, conn *websocket.Conn) {
	h.mu.Lock()
	room, ok := h.rooms[code]
	if !ok {
		room = &Room{code: code}
		h.rooms[code] = room
	}
	h.mu.Unlock()

	room.mu.Lock()

	var c *Client
	var evicted *Client
	switch {
	// Same tab reconnecting: replace its own stale connection, keep its slot/role.
	case cid != "" && room.peer1 != nil && room.peer1.cid == cid:
		evicted = room.peer1
		c = &Client{conn: conn, room: room, cid: cid, role: "peer1", initiator: true, send: make(chan []byte, sendBuffer)}
		room.peer1 = c
	case cid != "" && room.peer2 != nil && room.peer2.cid == cid:
		evicted = room.peer2
		c = &Client{conn: conn, room: room, cid: cid, role: "peer2", initiator: false, send: make(chan []byte, sendBuffer)}
		room.peer2 = c
	// First free slot wins. peer1 is always the initiator.
	case room.peer1 == nil:
		c = &Client{conn: conn, room: room, cid: cid, role: "peer1", initiator: true, send: make(chan []byte, sendBuffer)}
		room.peer1 = c
	case room.peer2 == nil:
		c = &Client{conn: conn, room: room, cid: cid, role: "peer2", initiator: false, send: make(chan []byte, sendBuffer)}
		room.peer2 = c
	default:
		room.mu.Unlock()
		// Room already has two distinct peers: reject this third connection.
		_ = conn.SetWriteDeadline(time.Now().Add(writeWait))
		_ = conn.WriteMessage(websocket.TextMessage, mustMarshal(map[string]any{"type": typeRoomFull}))
		_ = conn.Close()
		return
	}

	// Drop the evicted connection. Its pumps will exit; leave() becomes a no-op
	// because the slot no longer points at it.
	if evicted != nil {
		_ = evicted.conn.Close()
	}

	// Tell the client its role right away.
	c.trySend(mustMarshal(map[string]any{"type": typeRole, "role": c.role, "initiator": c.initiator}))

	// If the room is now whole, everyone (re)builds their peer.
	if room.peer1 != nil && room.peer2 != nil {
		ready := mustMarshal(map[string]any{"type": typeReady})
		joined := mustMarshal(map[string]any{"type": typePeerJoined})
		// Notify the pre-existing peer that someone joined, then tell both to build.
		room.other(c).trySend(joined)
		room.peer1.trySend(ready)
		room.peer2.trySend(ready)
	}
	room.mu.Unlock()

	go c.writePump()
	c.readPump()
}

// leave removes the client from its room, notifies the survivor, and frees the
// room when it becomes empty.
func (c *Client) leave() {
	room := c.room
	if room == nil {
		return
	}
	room.mu.Lock()
	// Only act if this client still owns its slot. An evicted client (replaced
	// by a newer connection with the same cid) no longer does — its cleanup must
	// not disturb the room.
	owned := false
	if room.peer1 == c {
		room.peer1 = nil
		owned = true
	} else if room.peer2 == c {
		room.peer2 = nil
		owned = true
	}
	if owned {
		if survivor := room.peer1; survivor != nil {
			survivor.trySend(mustMarshal(map[string]any{"type": typePeerLeft}))
		}
		if survivor := room.peer2; survivor != nil {
			survivor.trySend(mustMarshal(map[string]any{"type": typePeerLeft}))
		}
	}
	empty := owned && room.peer1 == nil && room.peer2 == nil
	room.mu.Unlock()

	if empty {
		H.mu.Lock()
		// Only delete if this is still the same room (not replaced by a fresh one).
		if H.rooms[room.code] == room {
			delete(H.rooms, room.code)
		}
		H.mu.Unlock()
	}
}

// relay forwards a signal message to the room's other peer.
func (c *Client) relay(msg []byte) {
	room := c.room
	room.mu.Lock()
	other := room.other(c)
	room.mu.Unlock()
	other.trySend(msg)
}

// readPump reads messages from the socket and relays signals to the other peer.
func (c *Client) readPump() {
	defer func() {
		c.leave()
		_ = c.conn.Close()
	}()

	c.conn.SetReadLimit(maxMessageSize)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		_, msg, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var in inbound
		if err := json.Unmarshal(msg, &in); err != nil {
			continue // ignore malformed frames
		}
		if in.Type == typeSignal {
			c.relay(msg)
		}
	}
}

// writePump drains the send channel to the socket and keeps the connection
// alive with periodic pings. gorilla forbids concurrent writers, so all writes
// happen here.
func (c *Client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		_ = c.conn.Close()
	}()

	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				// send channel closed — signal a clean close.
				_ = c.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""))
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}
