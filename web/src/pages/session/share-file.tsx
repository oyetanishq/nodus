import { useCallback, useEffect, useRef, useState, type MouseEvent, type DragEvent, type ChangeEvent } from "react";
import { useParams } from "react-router";
import { useSignaling } from "@/hooks/use-signaling";

import { type Instance } from "simple-peer";
import { ClipboardCopy, FileUp } from "lucide-react";
import { copyToClipboard } from "@/utils/copy";
import { saveFile } from "@/utils/download-file";

export default function ShareFile() {
    const inputRef = useRef<HTMLInputElement>(null);
    const fileRef = useRef<File>(null);
    const [file, setFile] = useState<File>();
    const [fileInfo, setFileInfo] = useState<{ name: string; type: string; size: number } | null>(null);
    const [fileChunks, setFileChunks] = useState<Uint8Array[]>([]);
    const [downloadReady, setDownloadReady] = useState(false);
    const [newSize, setNewSize] = useState(0);
    const params = useParams<{ code: string }>();

    useEffect(() => {
        (fileRef.current as any) = file;
    }, [file]);

    // Attach the file-transfer handlers appropriate to this peer's server-assigned
    // role each time a fresh peer is (re)built. The sender is the initiator.
    const onPeerCreated = useCallback((peer: Instance, initiator: boolean) => {
        if (initiator) {
            peer.on("data", async (data: Uint8Array) => {
                const msg = data.toString();
                if (msg === "request_file_info" && fileRef.current) {
                    const metadata = {
                        name: fileRef.current.name,
                        size: fileRef.current.size,
                        type: fileRef.current.type,
                    };
                    peer.send(JSON.stringify({ type: "file_info", metadata }));
                }

                if (msg === "start_file_transfer" && fileRef.current) {
                    const chunkSize = 16 * 1024; // 16KB
                    const reader = new FileReader();
                    let offset = 0;

                    const sendChunk = (buffer: Uint8Array) => {
                        // Wait until bufferedAmount drops below threshold
                        const waitForDrain = () => {
                            return new Promise<void>((resolve) => {
                                const check = () => {
                                    if ((peer as any)._channel.bufferedAmount < 8 * 1024 * 1024) resolve();
                                    else setTimeout(check, 50); // check every 50ms
                                };
                                check();
                            });
                        };

                        waitForDrain().then(() => {
                            peer.send(buffer);
                            offset += chunkSize;

                            if (offset < (fileRef.current as File).size) readSlice();
                            else peer.send("end_of_file");
                        });
                    };

                    reader.onload = () => sendChunk(new Uint8Array(reader.result as ArrayBuffer));

                    const readSlice = () => {
                        const slice = (fileRef.current as File).slice(offset, offset + chunkSize);
                        reader.readAsArrayBuffer(slice);
                    };

                    readSlice();
                }
            });
        } else {
            peer.on("data", (data: Uint8Array) => {
                const str = data.toString();

                try {
                    const parsed = JSON.parse(str);
                    if (parsed.type === "file_info") setFileInfo(parsed.metadata);
                } catch {
                    if (str === "end_of_file") {
                        setDownloadReady(true);
                        return;
                    }

                    // Receiving binary file chunks
                    setFileChunks((chunks) => {
                        const updated = [...chunks, data];
                        const size = updated.reduce((acc, chunk) => acc + chunk.length, 0);
                        setNewSize(size);

                        return updated;
                    });
                }
            });
        }
    }, []);

    const { peer, connected, status, initiator } = useSignaling({ code: params.code!, onPeerCreated });
    const isInitiator = initiator === true;

    // A drop mid-transfer restarts the download cleanly once reconnected.
    useEffect(() => {
        if (status === "waiting" || status === "reconnecting") {
            setFileChunks([]);
            setNewSize(0);
            setDownloadReady(false);
        }
    }, [status]);

    const downloadFile = () => {
        if (!peer) return;
        setFileChunks([]);
        setDownloadReady(false);
        peer.send("start_file_transfer");
    };

    const askFileInfo = () => peer && peer.send("request_file_info");

    /**
     * Handle new files update, triggered from either drag and drop or click
     */
    const handleFileChangeDragOrClick = (event: MouseEvent<HTMLDivElement> | DragEvent<HTMLDivElement>) => {
        event.preventDefault();

        if ("dataTransfer" in event && event.dataTransfer?.files?.length) setFile(event.dataTransfer.files[0]);
        else inputRef.current?.click();
    };

    /**
     * Handle new files update, triggered from click on input box, after image loaded
     */
    const handleFileChangeInput = (event: ChangeEvent<HTMLInputElement>) => {
        const target = event.target as HTMLInputElement;
        const file = target.files?.[0];

        if (file) setFile(file);
    };

    const statusText =
        status === "connected" ? "connected" : status === "reconnecting" ? "reconnecting…" : status === "connecting" ? "connecting…" : "waiting for peer";
    const progress = fileInfo ? Math.min(100, (newSize / fileInfo.size) * 100) : 0;

    return (
        <main className="flex flex-col flex-1 w-full items-center justify-center px-3 sm:px-5 md:px-8 pb-4 sm:pb-6 md:pb-8">
            <div className="w-full max-w-sm flex flex-col items-center gap-8">
                <div className="flex flex-col items-center gap-3 text-center">
                    <h2 className="text-2xl font-light tracking-tight text-ink">Share a file</h2>
                    <div className="flex items-center gap-2 text-sm text-muted">
                        <span className={`size-2 rounded-full ${connected ? "bg-secondary" : "bg-amber-400 animate-pulse"}`} />
                        <span>{statusText}</span>
                    </div>
                </div>

                {isInitiator ? (
                    <div className="w-full flex flex-col gap-4">
                        <input ref={inputRef} type="file" className="hidden" onChange={handleFileChangeInput} />
                        <div
                            className="w-full h-28 flex flex-col gap-2 justify-center items-center rounded-2xl border border-dashed border-line bg-surface text-muted transition hover:border-secondary/50 hover:text-ink cursor-pointer"
                            onClick={handleFileChangeDragOrClick}
                            onDrop={handleFileChangeDragOrClick}
                            onDragOver={(e) => e.preventDefault()}
                        >
                            <FileUp className="size-6" />
                            <span className="text-sm">Choose a file or drop it here</span>
                        </div>

                        {file && (
                            <p className="text-sm text-muted text-center truncate">
                                {file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB
                            </p>
                        )}

                        <button
                            type="button"
                            onClick={() => file && copyToClipboard(`${window.location.href.split("?")[0]}`)}
                            disabled={!file}
                            className="flex gap-2 justify-center items-center h-11 rounded-xl border border-line bg-surface text-ink transition hover:border-secondary/50 hover:shadow-sm active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                        >
                            <ClipboardCopy className="size-4 text-muted" />
                            <span className="text-sm">{file ? "Copy link" : "select a file to share"}</span>
                        </button>
                    </div>
                ) : (
                    <div className="w-full flex flex-col gap-4">
                        {!fileInfo && (
                            <button
                                onClick={askFileInfo}
                                disabled={!connected}
                                className="flex justify-center items-center h-11 rounded-xl border border-line bg-surface text-ink transition hover:border-secondary/50 hover:shadow-sm active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                            >
                                <span className="text-sm">Ask for file info</span>
                            </button>
                        )}

                        {fileInfo && (
                            <div className="w-full flex flex-col gap-5">
                                <div className="flex flex-col gap-1 text-center">
                                    <p className="text-sm text-ink truncate">{fileInfo.name}</p>
                                    <p className="text-xs text-muted">{(fileInfo.size / 1024 / 1024).toFixed(2)} MB</p>
                                </div>

                                <div className="w-full">
                                    <div className="w-full h-2 rounded-full bg-neutral-100 overflow-hidden">
                                        <div className="h-full bg-secondary transition-all duration-300 ease-in-out" style={{ width: `${progress}%` }} />
                                    </div>
                                    <p className="mt-2 text-center text-xs text-muted">
                                        {newSize > 0 ? `${progress.toFixed(0)}% · ${(newSize / 1024 / 1024).toFixed(2)} MB` : "0 MB"}
                                    </p>
                                </div>

                                <div className="flex justify-center gap-3">
                                    <button
                                        onClick={downloadFile}
                                        className="px-4 h-10 rounded-xl border border-line bg-surface text-ink text-sm transition hover:border-secondary/50 hover:shadow-sm active:scale-[0.99] cursor-pointer"
                                    >
                                        Download
                                    </button>

                                    {downloadReady && (
                                        <button
                                            onClick={() => saveFile(fileChunks, fileInfo.name, { type: fileInfo.type })}
                                            className="px-4 h-10 rounded-xl border border-secondary/40 bg-secondary/10 text-secondary text-sm transition hover:bg-secondary/20 active:scale-[0.99] cursor-pointer"
                                        >
                                            Save
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </main>
    );
}
