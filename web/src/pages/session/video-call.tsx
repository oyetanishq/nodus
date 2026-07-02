import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useParams } from "react-router";
import { useSignaling } from "@/hooks/use-signaling";

import { ClipboardCopy, Loader, Mic, MicOff, Video, VideoOff } from "lucide-react";

import { type Instance } from "simple-peer";
import { copyToClipboard } from "@/utils/copy";

export default function VideoCall() {
    const params = useParams<{ code: string }>();

    const [stream, setStream] = useState<MediaStream | null>(null);
    const [track, setTrack] = useState<{ audio: MediaStreamTrack; video: MediaStreamTrack } | null>(null);
    const [mute, setMute] = useState(false);
    const [videoOff, setVideoOff] = useState(false);

    const localVideoRef = useRef<HTMLVideoElement>(null);
    const remoteVideoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    // Draggable local ("your") video. Position is null until first dragged, so it
    // stays pinned bottom-right by default.
    const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
    const dragOffset = useRef<{ dx: number; dy: number } | null>(null);

    // Acquire the local camera/mic once, and stop the tracks on unmount so the
    // camera light does not stay on after leaving the call.
    useEffect(() => {
        let localStream: MediaStream | null = null;
        let cancelled = false;

        (async () => {
            try {
                const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                if (cancelled) {
                    s.getTracks().forEach((t) => t.stop());
                    return;
                }
                localStream = s;
                setStream(s);
                setTrack({ audio: s.getAudioTracks()[0], video: s.getVideoTracks()[0] });
                if (localVideoRef.current) localVideoRef.current.srcObject = s;
            } catch (error) {
                console.error((error as Error).message);
            }
        })();

        return () => {
            cancelled = true;
            localStream?.getTracks().forEach((t) => t.stop());
        };
    }, []);

    const onPeerCreated = useCallback((peer: Instance) => {
        peer.on("stream", (remoteStream) => {
            if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
        });
    }, []);

    const { connected, status } = useSignaling({ code: params.code!, stream, requireStream: true, onPeerCreated });

    const statusText =
        status === "connected" ? "connected" : status === "reconnecting" ? "reconnecting…" : status === "connecting" ? "connecting…" : "waiting for someone to join";

    const onPipPointerDown = (e: ReactPointerEvent<HTMLVideoElement>) => {
        const el = localVideoRef.current;
        if (!el) return;
        el.setPointerCapture(e.pointerId);
        const rect = el.getBoundingClientRect();
        dragOffset.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    };

    const onPipPointerMove = (e: ReactPointerEvent<HTMLVideoElement>) => {
        if (!dragOffset.current) return;
        const container = containerRef.current;
        const el = localVideoRef.current;
        if (!container || !el) return;

        const c = container.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const x = Math.max(0, Math.min(e.clientX - c.left - dragOffset.current.dx, c.width - r.width));
        const y = Math.max(0, Math.min(e.clientY - c.top - dragOffset.current.dy, c.height - r.height));
        setPipPos({ x, y });
    };

    const onPipPointerUp = (e: ReactPointerEvent<HTMLVideoElement>) => {
        dragOffset.current = null;
        localVideoRef.current?.releasePointerCapture(e.pointerId);
    };

    useEffect(() => {
        if (!track) return;

        track.audio.enabled = !mute;
        track.video.enabled = !videoOff;
    }, [mute, videoOff, track]);

    return (
        <main className="flex flex-col flex-1 w-full items-center justify-start px-3 sm:px-5 md:px-8 pt-4 sm:pt-6 md:pt-8 pb-8 sm:pb-10 md:pb-12">
            <div ref={containerRef} className="relative w-full flex-1 mb-8 sm:mb-10">
                {/* Fullscreen remote video */}
                <video ref={remoteVideoRef} autoPlay playsInline className="absolute inset-0 w-full h-full object-cover rounded-2xl border border-line bg-neutral-100 scale-x-[-1]" />

                {/* Connection status pill */}
                <div className="absolute top-3 left-3 z-10 flex items-center gap-2 rounded-full border border-line bg-surface/80 backdrop-blur px-3 py-1 text-xs text-muted">
                    <span className={`size-2 rounded-full ${connected ? "bg-secondary" : "bg-amber-400 animate-pulse"}`} />
                    <span>{statusText}</span>
                </div>

                {!connected && (
                    <div className="absolute inset-0 flex flex-col gap-3 justify-center items-center rounded-2xl border border-line bg-neutral-50/60 backdrop-blur-[1px]">
                        <Loader className="size-5 animate-spin text-muted" />
                        <span className="text-sm text-muted tracking-wide">{statusText}</span>
                    </div>
                )}

                {/* Small local ("your") video — draggable within the call area */}
                <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    onPointerDown={onPipPointerDown}
                    onPointerMove={onPipPointerMove}
                    onPointerUp={onPipPointerUp}
                    style={pipPos ? { left: pipPos.x, top: pipPos.y, right: "auto", bottom: "auto" } : undefined}
                    className={`absolute z-20 w-1/4 aspect-video object-cover rounded-xl border border-line shadow-sm scale-x-[-1] touch-none select-none cursor-grab active:cursor-grabbing ${pipPos ? "" : "bottom-4 right-4"}`}
                />
            </div>

            {/* audio and video controls */}
            <div className="flex justify-center items-center gap-2 rounded-full border border-line bg-surface px-2 py-2 shadow-sm">
                <button
                    type="button"
                    onClick={() => setMute((s) => !s)}
                    className={`flex items-center justify-center size-10 rounded-full transition cursor-pointer ${mute ? "bg-neutral-100 text-ink" : "text-muted hover:bg-neutral-100"}`}
                    aria-label={mute ? "Unmute" : "Mute"}
                >
                    {mute ? <MicOff className="size-5" /> : <Mic className="size-5" />}
                </button>
                <button
                    type="button"
                    onClick={() => setVideoOff((s) => !s)}
                    className={`flex items-center justify-center size-10 rounded-full transition cursor-pointer ${videoOff ? "bg-neutral-100 text-ink" : "text-muted hover:bg-neutral-100"}`}
                    aria-label={videoOff ? "Turn camera on" : "Turn camera off"}
                >
                    {videoOff ? <VideoOff className="size-5" /> : <Video className="size-5" />}
                </button>

                <span className="mx-1 h-6 w-px bg-line" />

                <button
                    type="button"
                    onClick={() => copyToClipboard(`${window.location.href.split("?")[0]}`)}
                    className="flex gap-2 justify-center items-center h-10 pl-3 pr-4 rounded-full text-muted hover:text-secondary hover:bg-neutral-100 transition cursor-pointer"
                >
                    <ClipboardCopy className="size-4" />
                    <span className="text-sm">Copy link</span>
                </button>
            </div>
        </main>
    );
}
