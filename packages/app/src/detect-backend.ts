import type { StorageBackend } from "./storage";
import { ApiBackend } from "./api-backend";
import { LocalStorageBackend } from "./local-storage-backend";
import { RemoteBackend } from "./remote-backend";

interface StatusPayload {
  backend?: string;
  projectDir?: string;
  stateless?: boolean;
  capabilities?: { remoteDocuments?: boolean };
}

export async function detectBackend(): Promise<StorageBackend> {
  if (import.meta.env.VITE_PREVIEW_WEB === "1") {
    return new LocalStorageBackend();
  }

  const sessionId = readSessionIdFromUrl();
  const token = readToken();

  let statusPayload: StatusPayload | null = null;

  try {
    // Send the token on the bootstrap status call: when the server is bound to
    // the LAN behind a token, /api/status is gated like every other endpoint,
    // so without this the backend could never be detected.
    const res = await fetch(
      "/api/status",
      token.length > 0
        ? { headers: { Authorization: `Bearer ${token}` } }
        : undefined,
    );
    if (res.ok) {
      statusPayload = (await res.json()) as StatusPayload;
    }
  } catch {
    // network error — no server available
  }

  if (statusPayload) {
    if (sessionId && statusPayload.capabilities?.remoteDocuments) {
      try {
        return await RemoteBackend.create(sessionId, token);
      } catch (error) {
        console.error("Could not initialize remote backend:", error);
        throw error;
      }
    }

    if (statusPayload.backend === "local-files") {
      return new ApiBackend(
        {
          kind: "local-files",
          label: "Local files",
          detail: statusPayload.stateless
            ? "Open a markdown file"
            : "Markdown file on disk",
          projectPath: statusPayload.projectDir,
        },
        token,
      );
    }
  }

  return new LocalStorageBackend();
}

function readSessionIdFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const session = params.get("session")?.trim();
  return session && session.length > 0 ? session : null;
}

const TOKEN_STORAGE_KEY = "roughdraft.token";

/**
 * Resolve the access token, preferring the URL's ?token= (the share link) and
 * persisting it to sessionStorage. In-app navigations that drop the query
 * string then fall back to the stored value so the session stays authorized.
 */
export function readToken(): string {
  if (typeof window === "undefined") return "";

  const fromUrl =
    new URLSearchParams(window.location.search).get("token")?.trim() ?? "";

  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }

  if (fromUrl.length > 0) {
    try {
      storage?.setItem(TOKEN_STORAGE_KEY, fromUrl);
    } catch {
      // sessionStorage unavailable (private mode / disabled) — token still
      // works for this page load via the URL.
    }
    return fromUrl;
  }

  try {
    return storage?.getItem(TOKEN_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}
