import { useEffect, useRef, useState } from "react";
import { iceServers } from "@/config/ice-servers";

// @ts-ignore
import Peer from "simple-peer/simplepeer.min.js";
import { type Instance } from "simple-peer";

export type SignalingStatus = "connecting" | "waiting" | "connected" | "reconnecting";

interface UseSignalingOptions {
    /** Six-character session code from the URL. */
    code: string;
    /** Local media stream to send (video-call). Omit for data-only (share-file). */
    stream?: MediaStream | null;
    /** When true, the socket is not opened until `stream` is available. */
    requireStream?: boolean;
    /** Attach page-specific handlers (stream / data) each time a fresh peer is built.
     * `initiator` is the server-assigned role for this peer (the file sender in share-file). */
    onPeerCreated?: (peer: Instance, initiator: boolean) => void;
}

interface UseSignalingResult {
    peer: Instance | null;
    connected: boolean;
    status: SignalingStatus;
    /** Server-assigned role: true for the initiator (peer1 / file sender). Null until known. */
    initiator: boolean | null;
}

/** Stable per-tab id so the backend can replace this tab's own stale connection
 * (on reload or a network drop) instead of treating it as a new peer. */
function clientId(): string {
    const key = "nodus-cid";
    let cid = sessionStorage.getItem(key);
    if (!cid) {
        cid = crypto.randomUUID();
        sessionStorage.setItem(key, cid);
    }
    return cid;
}

function wsUrl(code: string): string {
    const url = new URL(import.meta.env.VITE_API_URL as string);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return `${url.protocol}//${url.host}/ws/${code}?cid=${encodeURIComponent(clientId())}`;
}

/**
 * Manages the WebSocket signaling channel and the simple-peer lifecycle.
 *
 * The server assigns roles and emits a `ready` message whenever both peers are
 * present; `ready` is the single trigger to (re)build the peer, so a dropped
 * connection re-handshakes automatically on the same session code — no new
 * session needed. Enables trickle ICE and auto-reconnects the socket with backoff.
 */
export function useSignaling({ code, stream, requireStream = false, onPeerCreated }: UseSignalingOptions): UseSignalingResult {
    const [peer, setPeer] = useState<Instance | null>(null);
    const [connected, setConnected] = useState(false);
    const [status, setStatus] = useState<SignalingStatus>("connecting");
    const [initiator, setInitiator] = useState<boolean | null>(null);

    const streamRef = useRef<MediaStream | null | undefined>(stream);
    const onPeerCreatedRef = useRef(onPeerCreated);
    const peerRef = useRef<Instance | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const initiatorRef = useRef(false);
    const closingRef = useRef(false);
    const attemptRef = useRef(0);
    const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Keep the latest stream / callback available without re-running the effect.
    streamRef.current = stream;
    onPeerCreatedRef.current = onPeerCreated;

    const canConnect = !!code && (requireStream ? !!stream : true);

    useEffect(() => {
        if (!canConnect) return;
        closingRef.current = false;

        const destroyPeer = () => {
            if (peerRef.current) {
                try {
                    peerRef.current.destroy();
                } catch {
                    /* already destroyed */
                }
                peerRef.current = null;
                setPeer(null);
            }
        };

        const buildPeer = () => {
            destroyPeer();
            const p = new Peer({
                initiator: initiatorRef.current,
                trickle: true,
                config: { iceServers },
                stream: streamRef.current ?? undefined,
            }) as Instance;
            peerRef.current = p;
            (window as any).peer = p;

            p.on("signal", (data: unknown) => {
                const ws = wsRef.current;
                if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "signal", data }));
            });
            p.on("connect", () => {
                setConnected(true);
                setStatus("connected");
            });
            p.on("close", () => setConnected(false));
            p.on("error", () => setConnected(false));

            onPeerCreatedRef.current?.(p, initiatorRef.current);
            setPeer(p);
        };

        const connect = () => {
            setStatus(attemptRef.current === 0 ? "connecting" : "reconnecting");
            const ws = new WebSocket(wsUrl(code));
            wsRef.current = ws;

            ws.onopen = () => {
                attemptRef.current = 0;
                setStatus("waiting");
            };

            ws.onmessage = (event) => {
                let msg: any;
                try {
                    msg = JSON.parse(event.data);
                } catch {
                    return;
                }
                switch (msg.type) {
                    case "role":
                        initiatorRef.current = !!msg.initiator;
                        setInitiator(initiatorRef.current);
                        break;
                    case "ready":
                        buildPeer();
                        break;
                    case "peer-left":
                        destroyPeer();
                        setConnected(false);
                        setStatus("waiting");
                        break;
                    case "signal":
                        if (peerRef.current && msg.data) {
                            try {
                                peerRef.current.signal(msg.data);
                            } catch {
                                /* stale signal for a torn-down peer */
                            }
                        }
                        break;
                    case "room-full":
                        // A third tab — do not fight over the slot.
                        closingRef.current = true;
                        setStatus("reconnecting");
                        break;
                }
            };

            ws.onerror = () => ws.close();

            ws.onclose = () => {
                if (closingRef.current) return;
                destroyPeer();
                setConnected(false);
                setStatus("reconnecting");
                const delay = Math.min(30000, 1000 * 2 ** attemptRef.current) + Math.random() * 1000;
                attemptRef.current += 1;
                reconnectTimerRef.current = setTimeout(connect, delay);
            };
        };

        connect();

        return () => {
            closingRef.current = true;
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            if (wsRef.current) {
                wsRef.current.close();
                wsRef.current = null;
            }
            destroyPeer();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [code, canConnect]);

    return { peer, connected, status, initiator };
}
