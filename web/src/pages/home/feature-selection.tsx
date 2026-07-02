import { useState } from "react";
import { Loader, Video, FileUp } from "lucide-react";
import { useNavigate } from "react-router";

export default function FeatureSelection() {
    const [creating, setCreating] = useState<"video-call" | "share-file" | "none">("none");
    const navigate = useNavigate();

    const handleCreatingRoom = async (type: "video-call" | "share-file") => {
        try {
            setCreating(type);

            await fetch(`${import.meta.env.VITE_API_URL}/session/unique`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ feature_type: type }),
            })
                .then(async (response) => {
                    return { success: response.status === 201, data: await response.json() };
                })
                .then(({ success, data }) => {
                    if (success) navigate(`/session/${type}/${data.id}`);
                    else alert(data.error);
                });
        } catch (error) {
            console.log((error as Error).message);
        } finally {
            setCreating("none");
        }
    };

    const busy = creating !== "none";

    return (
        <div className="flex flex-col items-center justify-center gap-10">
            <div className="flex flex-col items-center gap-2 text-center">
                <h1 className="text-2xl font-light tracking-tight text-ink">Start a session</h1>
                <p className="text-sm text-muted">peer-to-peer · no sign-up</p>
            </div>

            <div className="flex gap-4">
                <button
                    type="button"
                    onClick={() => handleCreatingRoom("video-call")}
                    disabled={busy}
                    className="group flex flex-col items-center justify-center gap-3 w-40 h-36 rounded-2xl border border-line bg-surface transition duration-200 hover:border-secondary/50 hover:shadow-sm active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                    {creating === "video-call" ? (
                        <Loader className="size-6 animate-spin text-muted" />
                    ) : (
                        <Video className="size-7 text-muted transition-colors group-hover:text-secondary" />
                    )}
                    <span className="text-sm text-ink">Video call</span>
                </button>

                <button
                    type="button"
                    onClick={() => handleCreatingRoom("share-file")}
                    disabled={busy}
                    className="group flex flex-col items-center justify-center gap-3 w-40 h-36 rounded-2xl border border-line bg-surface transition duration-200 hover:border-secondary/50 hover:shadow-sm active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                    {creating === "share-file" ? (
                        <Loader className="size-6 animate-spin text-muted" />
                    ) : (
                        <FileUp className="size-7 text-muted transition-colors group-hover:text-secondary" />
                    )}
                    <span className="text-sm text-ink">Share a file</span>
                </button>
            </div>
        </div>
    );
}
